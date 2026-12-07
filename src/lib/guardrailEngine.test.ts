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
