import test from 'node:test';
import assert from 'node:assert/strict';
import {
  MAX_BRIEF_INVARIANTS,
  compileBoundedInvariants,
  evaluateEnforcementRules,
  validateIncidentStatusTransition,
  type EnforcementRuleSpec,
} from './guardrailEngine';

const NOW = new Date('2026-11-28T20:00:00.000Z');

test('wip_cap blocks new matching items when ceiling is reached and allows when under cap', () => {
  const rule: EnforcementRuleSpec = {
    id: 'rule_wip',
    projectId: 'proj_alpha',
    name: 'Max 2 READY items',
    description: 'Prevent untested work pileup',
    ruleType: 'wip_cap',
    enforcementPlane: 'folio_mcp',
    targetActions: ['create_handoff_thread', 'update_handoff_thread'],
    config: { maxCount: 2, matchTag: 'READY' },
    severity: 'block',
    enabled: true,
  };

  const activeThreads = [
    {
      id: 't1',
      title: 'Item 1',
      status: 'open',
      verdict: 'PENDING',
      priority: 'high',
      tags: ['READY'],
      updatedAt: NOW.toISOString(),
      archivedAt: null,
    },
    {
      id: 't2',
      title: 'Item 2',
      status: 'open',
      verdict: 'PENDING',
      priority: 'high',
      tags: ['READY'],
      updatedAt: NOW.toISOString(),
      archivedAt: null,
    },
  ];

  const blocked = evaluateEnforcementRules([rule], {
    plane: 'folio_mcp',
    projectId: 'proj_alpha',
    action: 'create_handoff_thread',
    actor: 'Gemini',
    payload: { title: 'Item 3', tags: ['READY'] },
    now: NOW,
    activeLocks: [],
    recentProofs: [],
    activeThreads,
  });
  assert.equal(blocked.allowed, false);
  assert.equal(blocked.statusCode, 409);
  assert.equal(blocked.blockingViolations[0].code, 'WIP_CAP_REACHED');

  // Updating an existing item already in the bucket is NOT double-counted
  const allowedExisting = evaluateEnforcementRules([rule], {
    plane: 'folio_mcp',
    projectId: 'proj_alpha',
    action: 'update_handoff_thread',
    actor: 'Gemini',
    payload: { threadId: 't1', tags: ['READY'] },
    now: NOW,
    activeLocks: [],
    recentProofs: [],
    activeThreads,
    targetThread: activeThreads[0],
  });
  assert.equal(allowedExisting.allowed, true);
});

test('require_lock blocks when lock is missing, expired, or held by another actor, and allows holder', () => {
  const rule: EnforcementRuleSpec = {
    id: 'rule_lock',
    projectId: 'global',
    name: 'Require Deploy Lease',
    description: 'Single writer for deploy',
    ruleType: 'require_lock',
    enforcementPlane: 'external_hook',
    targetActions: ['deploy'],
    config: { lockKey: 'deploy-lock', requireHolderMatch: true },
    severity: 'block',
    enabled: true,
  };

  // Expired lock fails
  const expiredRes = evaluateEnforcementRules([rule], {
    plane: 'external_hook',
    projectId: 'proj_alpha',
    action: 'deploy',
    actor: 'Codex',
    now: NOW,
    activeLocks: [
      {
        projectId: 'global',
        lockKey: 'deploy-lock',
        holderActor: 'Codex',
        purpose: 'Old deploy',
        expiresAt: '2026-11-28T19:59:00.000Z',
      },
    ],
    recentProofs: [],
    activeThreads: [],
  });
  assert.equal(expiredRes.allowed, false);
  assert.equal(expiredRes.blockingViolations[0].code, 'LOCK_NOT_HELD');

  // Lock held by Claude blocks Codex
  const otherRes = evaluateEnforcementRules([rule], {
    plane: 'external_hook',
    projectId: 'proj_alpha',
    action: 'deploy',
    actor: 'Codex',
    now: NOW,
    activeLocks: [
      {
        projectId: 'global',
        lockKey: 'deploy-lock',
        holderActor: 'Claude',
        purpose: 'Active deploy',
        expiresAt: '2026-11-28T20:30:00.000Z',
      },
    ],
    recentProofs: [],
    activeThreads: [],
  });
  assert.equal(otherRes.allowed, false);
  assert.equal(otherRes.blockingViolations[0].code, 'LOCK_HELD_BY_OTHER');

  // Lock held by Codex passes
  const holderRes = evaluateEnforcementRules([rule], {
    plane: 'external_hook',
    projectId: 'proj_alpha',
    action: 'deploy',
    actor: 'Codex',
    now: NOW,
    activeLocks: [
      {
        projectId: 'global',
        lockKey: 'deploy-lock',
        holderActor: 'Codex',
        purpose: 'Active deploy',
        expiresAt: '2026-11-28T20:30:00.000Z',
      },
    ],
    recentProofs: [],
    activeThreads: [],
  });
  assert.equal(holderRes.allowed, true);
});

test('require_proof blocks missing/stale/failed proofs and allows fresh passing proof for matching commit', () => {
  const rule: EnforcementRuleSpec = {
    id: 'rule_proof',
    projectId: 'proj_alpha',
    name: 'Require Full Test Suite Proof',
    description: 'No partial gate approvals',
    ruleType: 'require_proof',
    enforcementPlane: 'both',
    targetActions: ['deploy', 'update_handoff_thread'],
    config: {
      proofKind: 'full_test_suite',
      maxAgeMinutes: 60,
      requireSubjectMatch: true,
      triggerVerdicts: ['VERIFIED'],
    },
    severity: 'block',
    enabled: true,
  };

  // Failed proof blocks
  const failed = evaluateEnforcementRules([rule], {
    plane: 'folio_mcp',
    projectId: 'proj_alpha',
    action: 'update_handoff_thread',
    actor: 'Claude',
    payload: { verdict: 'VERIFIED', lastCommitSha: 'abc1234' },
    now: NOW,
    activeLocks: [],
    recentProofs: [
      {
        id: 'p1',
        projectId: 'proj_alpha',
        proofKind: 'full_test_suite',
        subjectRef: 'abc1234',
        status: 'failed',
        source: 'ci',
        summary: '2 tests failed',
        createdAt: '2026-11-28T19:55:00.000Z',
      },
    ],
    activeThreads: [],
  });
  assert.equal(failed.allowed, false);
  assert.equal(failed.blockingViolations[0].code, 'PROOF_MISSING_OR_STALE');

  // Fresh passing proof passes
  const passed = evaluateEnforcementRules([rule], {
    plane: 'folio_mcp',
    projectId: 'proj_alpha',
    action: 'update_handoff_thread',
    actor: 'Claude',
    payload: { verdict: 'VERIFIED', lastCommitSha: 'abc1234' },
    now: NOW,
    activeLocks: [],
    recentProofs: [
      {
        id: 'p2',
        projectId: 'proj_alpha',
        proofKind: 'full_test_suite',
        subjectRef: 'abc1234',
        status: 'passed',
        source: 'ci',
        summary: 'All 42 tests passed',
        createdAt: '2026-11-28T19:45:00.000Z',
      },
    ],
    activeThreads: [],
  });
  assert.equal(passed.allowed, true);
});

test('optimistic_concurrency blocks blind and stale writes and permits matching timestamp', () => {
  const rule: EnforcementRuleSpec = {
    id: 'rule_occ',
    projectId: 'global',
    name: 'No Blind Overwrites',
    description: 'Require expectedUpdatedAt',
    ruleType: 'optimistic_concurrency',
    enforcementPlane: 'folio_mcp',
    targetActions: ['update_handoff_thread'],
    config: {},
    severity: 'block',
    enabled: true,
  };

  const target = {
    id: 't1',
    title: 'Deploy Coordination',
    status: 'open',
    verdict: 'PENDING',
    priority: 'high',
    tags: [],
    updatedAt: '2026-11-28T19:50:00.000Z',
    archivedAt: null,
  };

  const blind = evaluateEnforcementRules([rule], {
    plane: 'folio_mcp',
    projectId: 'global',
    action: 'update_handoff_thread',
    actor: 'Claude',
    payload: { threadId: 't1', summary: 'Blind overwrite' },
    now: NOW,
    activeLocks: [],
    recentProofs: [],
    activeThreads: [target],
    targetThread: target,
  });
  assert.equal(blind.allowed, false);
  assert.equal(blind.blockingViolations[0].code, 'EXPECTED_VERSION_REQUIRED');

  const stale = evaluateEnforcementRules([rule], {
    plane: 'folio_mcp',
    projectId: 'global',
    action: 'update_handoff_thread',
    actor: 'Claude',
    payload: { threadId: 't1', expectedUpdatedAt: '2026-11-28T18:00:00.000Z' },
    now: NOW,
    activeLocks: [],
    recentProofs: [],
    activeThreads: [target],
    targetThread: target,
  });
  assert.equal(stale.allowed, false);
  assert.equal(stale.blockingViolations[0].code, 'STALE_VERSION_CONFLICT');

  const exact = evaluateEnforcementRules([rule], {
    plane: 'folio_mcp',
    projectId: 'global',
    action: 'update_handoff_thread',
    actor: 'Claude',
    payload: { threadId: 't1', expectedUpdatedAt: '2026-11-28T19:50:00.000Z' },
    now: NOW,
    activeLocks: [],
    recentProofs: [],
    activeThreads: [target],
    targetThread: target,
  });
  assert.equal(exact.allowed, true);
});

test('require_fields checks mandatory payload keys and maxFieldLengths', () => {
  const rule: EnforcementRuleSpec = {
    id: 'rule_fields',
    projectId: 'global',
    name: 'Compact Handoff Summary',
    description: 'Require summary <= 100 chars',
    ruleType: 'require_fields',
    enforcementPlane: 'folio_mcp',
    targetActions: ['create_handoff_thread'],
    config: { requiredFields: ['summary', 'toAgent'], maxFieldLengths: { summary: 100 } },
    severity: 'block',
    enabled: true,
  };

  const tooLong = evaluateEnforcementRules([rule], {
    plane: 'folio_mcp',
    projectId: 'global',
    action: 'create_handoff_thread',
    actor: 'Codex',
    payload: { toAgent: 'Claude', summary: 'x'.repeat(120) },
    now: NOW,
    activeLocks: [],
    recentProofs: [],
    activeThreads: [],
  });
  assert.equal(tooLong.allowed, false);
  assert.equal(tooLong.blockingViolations[0].code, 'PAYLOAD_CONTRACT_VIOLATION');
});

test('compileBoundedInvariants enforces strict max invariant count to prevent prompt bloat', () => {
  const rules: EnforcementRuleSpec[] = Array.from({ length: MAX_BRIEF_INVARIANTS + 3 }, (_, i) => ({
    id: `inv_${i}`,
    projectId: 'global',
    name: `Invariant ${i + 1}`,
    description: `Keep rule ${i + 1} tight.`,
    ruleType: 'brief_invariant',
    enforcementPlane: 'brief_only',
    targetActions: [],
    config: { invariantText: `Short behavioral rule #${i + 1}.` },
    severity: 'warn',
    enabled: true,
  }));

  const compiled = compileBoundedInvariants(rules, 'proj_alpha');
  assert.equal(compiled.invariants.length, MAX_BRIEF_INVARIANTS);
  assert.equal(compiled.droppedCount, 3);
  assert.match(compiled.markdownBlock, /Active Guardrail Invariants/);
});

test('validateIncidentStatusTransition blocks marking enforced without an active linked rule', () => {
  const noRule = validateIncidentStatusTransition({ nextStatus: 'enforced', linkedRuleId: null });
  assert.equal(noRule.ok, false);

  const disabledRule = validateIncidentStatusTransition({
    nextStatus: 'enforced',
    linkedRuleId: 'rule_1',
    linkedRuleEnabled: false,
  });
  assert.equal(disabledRule.ok, false);

  const valid = validateIncidentStatusTransition({
    nextStatus: 'enforced',
    linkedRuleId: 'rule_1',
    linkedRuleEnabled: true,
  });
  assert.equal(valid.ok, true);
});

test('require_session_awareness blocks unbootstrapped or stale-digest agents and allows bootstrapped agents (plus exempts bootstrap_agent_session)', () => {
  const rule: EnforcementRuleSpec = {
    id: 'rule_awareness',
    projectId: 'x4_AiLive',
    name: 'Forced Session Awareness',
    description: 'Require turn-0 Mission Control bootstrap',
    ruleType: 'require_session_awareness',
    enforcementPlane: 'both',
    targetActions: ['*'],
    config: { maxAgeMinutes: 240, requireCurrentDigest: true },
    severity: 'block',
    enabled: true,
  };

  // 1. Bootstrap action itself is always exempt
  const bootstrapExempt = evaluateEnforcementRules([rule], {
    plane: 'folio_mcp',
    projectId: 'x4_AiLive',
    action: 'bootstrap_agent_session',
    actor: 'codex-swe',
    expectedAwarenessToken: 'aw_112233445566',
    now: NOW,
    activeLocks: [],
    recentProofs: [],
    activeThreads: [],
  });
  assert.equal(bootstrapExempt.allowed, true);

  // 2. Unbootstrapped write is blocked with SESSION_AWARENESS_REQUIRED
  const unbootstrapped = evaluateEnforcementRules([rule], {
    plane: 'folio_mcp',
    projectId: 'x4_AiLive',
    action: 'append_page_markdown',
    actor: 'codex-swe',
    expectedAwarenessToken: 'aw_112233445566',
    now: NOW,
    activeLocks: [],
    recentProofs: [],
    activeThreads: [],
  });
  assert.equal(unbootstrapped.allowed, false);
  assert.equal(unbootstrapped.blockingViolations[0].code, 'SESSION_AWARENESS_REQUIRED');

  // 3. Stale lease token blocks when governance digest rotated
  const staleLease = evaluateEnforcementRules([rule], {
    plane: 'folio_mcp',
    projectId: 'x4_AiLive',
    action: 'append_page_markdown',
    actor: 'codex-swe',
    expectedAwarenessToken: 'aw_newdigest999',
    now: NOW,
    activeLocks: [
      {
        projectId: 'x4_AiLive',
        lockKey: 'session_awareness:codex-swe',
        holderActor: 'codex-swe',
        purpose: 'Session bootstrap',
        leaseToken: 'aw_112233445566',
        expiresAt: '2026-11-28T22:00:00.000Z',
      },
    ],
    recentProofs: [],
    activeThreads: [],
  });
  assert.equal(staleLease.allowed, false);
  assert.equal(staleLease.blockingViolations[0].code, 'SESSION_AWARENESS_REQUIRED');

  // 4. Current awareness lease passes
  const freshLease = evaluateEnforcementRules([rule], {
    plane: 'folio_mcp',
    projectId: 'x4_AiLive',
    action: 'append_page_markdown',
    actor: 'codex-swe',
    expectedAwarenessToken: 'aw_112233445566',
    now: NOW,
    activeLocks: [
      {
        projectId: 'x4_AiLive',
        lockKey: 'session_awareness:codex-swe',
        holderActor: 'codex-swe',
        purpose: 'Session bootstrap',
        leaseToken: 'aw_112233445566',
        expiresAt: '2026-11-28T22:00:00.000Z',
      },
    ],
    recentProofs: [],
    activeThreads: [],
  });
  assert.equal(freshLease.allowed, true);
});

test('anti_monolith_drift blocks monolithic SESSION_HANDOFF.md writes and exempts ingest_and_shard_monolith', () => {
  const rule: EnforcementRuleSpec = {
    id: 'rule_monolith',
    projectId: 'global',
    name: 'Anti-500KB Local Monolith Firewall',
    description: 'Block monolithic handoff/roadmap dumps',
    ruleType: 'anti_monolith_drift',
    enforcementPlane: 'both',
    targetActions: ['*'],
    config: { maxLiveStateChars: 12000, hardMaxMarkdownChars: 48000 },
    severity: 'block',
    enabled: true,
  };

  const blocked = evaluateEnforcementRules([rule], {
    plane: 'folio_mcp',
    projectId: 'x4_AiLive',
    action: 'append_page_markdown',
    actor: 'claude-architect',
    payload: {
      title: 'SESSION_HANDOFF.md',
      markdownPayload: 'x'.repeat(18_000),
    },
    now: NOW,
    activeLocks: [],
    recentProofs: [],
    activeThreads: [],
  });
  assert.equal(blocked.allowed, false);
  assert.equal(blocked.blockingViolations[0].code, 'MONOLITH_DRIFT_BLOCKED');

  const sharderAllowed = evaluateEnforcementRules([rule], {
    plane: 'folio_mcp',
    projectId: 'x4_AiLive',
    action: 'ingest_and_shard_monolith',
    actor: 'claude-architect',
    payload: {
      sourceTitle: 'SESSION_HANDOFF.md',
      rawMarkdown: 'x'.repeat(200_000),
    },
    now: NOW,
    activeLocks: [],
    recentProofs: [],
    activeThreads: [],
  });
  assert.equal(sharderAllowed.allowed, true);
});

test('recursive_handoff_contract enforces baton discipline on handoff actions without false-firing on non-handoff page writes', () => {
  const rule: EnforcementRuleSpec = {
    id: 'rule_handoff',
    projectId: 'global',
    name: 'Recursive Human-Free R&D Handoff Contract',
    description: 'Require awaitingActor, evidence tags, and VERIFIED proof',
    ruleType: 'recursive_handoff_contract',
    enforcementPlane: 'folio_mcp',
    targetActions: ['*'],
    config: { maxSummaryChars: 1200 },
    severity: 'block',
    enabled: true,
  };

  // Non-handoff page write is not falsely blocked by wildcard targetActions
  const pageWrite = evaluateEnforcementRules([rule], {
    plane: 'folio_mcp',
    projectId: 'x4_AiLive',
    action: 'append_page_markdown',
    actor: 'codex-swe',
    payload: { pageId: 'page_1', markdownPayload: 'Short clean note.' },
    now: NOW,
    activeLocks: [],
    recentProofs: [],
    activeThreads: [],
  });
  assert.equal(pageWrite.allowed, true);

  // Handoff missing awaitingActor & [REPRODUCED]/[HYPOTHESIS] is blocked
  const badHandoff = evaluateEnforcementRules([rule], {
    plane: 'folio_mcp',
    projectId: 'x4_AiLive',
    action: 'create_handoff_thread',
    actor: 'codex-swe',
    payload: {
      kind: 'blocker',
      status: 'blocked',
      awaitingActor: 'any',
      summary: 'Sync failed mysteriously',
    },
    now: NOW,
    activeLocks: [],
    recentProofs: [],
    activeThreads: [],
  });
  assert.equal(badHandoff.allowed, false);
  assert.equal(badHandoff.blockingViolations[0].code, 'RECURSIVE_HANDOFF_VIOLATION');
});

