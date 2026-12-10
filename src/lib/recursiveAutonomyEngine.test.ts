import test from 'node:test';
import assert from 'node:assert/strict';
import {
  AUTONOMY_MANIFEST_VERSION,
  DEFAULT_INDEPENDENT_VERIFIERS,
  DEFAULT_PROTECTED_PATHS,
  buildPinnedBootstrapManifest,
  computeAutonomySha256,
  computeAutonomyScorecard,
  detectManifestDrift,
  evaluateComponentThreeStrike,
  evaluateEquivalentFailureStop,
  evaluateFencedLeaseAcquire,
  evaluateGatewayFenceCheck,
  evaluateProofSelfCertification,
  evaluateProtectedPathGuard,
  lintLivingSpecConsistency,
  normalizeFailureSignature,
  runComplianceMatrixSuite,
  validatePinnedManifest,
} from './recursiveAutonomyEngine';
import type { AutonomyMetricEntryDto } from '../types/notion';

test('BR-009: builds valid pinned bootstrap manifest with Willow Fix #1 and detects mid-run drift', () => {
  const manifest = buildPinnedBootstrapManifest({
    projectId: 'x4_AiLive',
    pilotRepo: 'KennyG1990/Dev',
    pinnedCoreRef: 'KennyG1990/Dev@docs/engineering/UNIVERSAL_WORKFLOW.md',
    pinnedCoreContent: 'canonical workflow v1',
    pinnedAdapterRef: 'folio://adapters/x4_AiLive.v1',
    pinnedAdapterContent: 'adapter v1',
    protectedPaths: DEFAULT_PROTECTED_PATHS,
    independentVerifiers: DEFAULT_INDEPENDENT_VERIFIERS,
    maxEquivalentFailures: 2,
    threeStrikeThreshold: 3,
    dailyBudgetUsd: 15,
    dailyTokenCap: 1_500_000,
    willowFixesApplied: true,
  });

  assert.equal(manifest.manifestVersion, AUTONOMY_MANIFEST_VERSION);
  assert.equal(manifest.schemaValid, true);
  assert.equal(manifest.schemaErrors.length, 0);
  assert.ok(manifest.bootstrapWordCount >= 90 && manifest.bootstrapWordCount <= 150);
  assert.match(manifest.bootstrapPromptText, /pinned canonical workflow/i);

  const noDrift = detectManifestDrift({
    runPinnedCoreHash: manifest.pinnedCoreHash,
    liveCoreHash: manifest.pinnedCoreHash,
    runPinnedAdapterHash: manifest.pinnedAdapterHash,
    liveAdapterHash: manifest.pinnedAdapterHash,
  });
  assert.equal(noDrift.drifted, false);

  const drifted = detectManifestDrift({
    runPinnedCoreHash: manifest.pinnedCoreHash,
    liveCoreHash: computeAutonomySha256('modified-workflow'),
    runPinnedAdapterHash: manifest.pinnedAdapterHash,
    liveAdapterHash: manifest.pinnedAdapterHash,
  });
  assert.equal(drifted.drifted, true);
  assert.equal(drifted.reasons.length, 1);

  // Fail-closed schema validation rejects malformed repo and unpinned wording
  const invalid = validatePinnedManifest({
    ...manifest,
    pilotRepo: 'bad-repo-format',
    bootstrapPromptText: 'Load the current workflow without pinning.',
  });
  assert.equal(invalid.valid, false);
  assert.ok(invalid.errors.some((e) => /owner\/repo/i.test(e)));
  assert.ok(invalid.errors.some((e) => /Willow Fix #1/i.test(e)));
});

test('BR-010: expired leases enter ORPHANED, block silent auto-steal, and enforce monotonic fencing tokens', () => {
  const nowMs = Date.UTC(2026, 11, 8, 12, 0, 0);
  const expiredLease = {
    id: 'lock_1',
    lockKey: 'task:pilot-1',
    holderActor: 'codex-swe',
    leaseToken: 'tok_1',
    fencingToken: 3,
    leaseState: 'active' as const,
    leaseMode: 'exclusive' as const,
    expiresAt: new Date(nowMs - 10_000).toISOString(),
  };

  // Negative path: another agent trying to steal an expired lease is blocked
  const steal = evaluateFencedLeaseAcquire({
    existing: expiredLease,
    requestActor: 'claude-builder',
    nowMs,
  });
  assert.equal(steal.allowed, false);
  assert.equal(steal.statusCode, 409);
  assert.equal(steal.code, 'LOCK_ORPHANED_REASSIGN_REQUIRED');

  // Audited coordinator/admin reassignment increments fencingToken monotonically
  const reassigned = evaluateFencedLeaseAcquire({
    existing: expiredLease,
    requestActor: 'claude-builder',
    forceReassign: true,
    isCoordinatorOrAdmin: true,
    nowMs,
  });
  assert.equal(reassigned.allowed, true);
  assert.equal(reassigned.nextFencingToken, 4);

  // Publication Gateway rejects stale fencing token (#3) after reassignment to #4
  const activeNewLease = {
    ...expiredLease,
    holderActor: 'claude-builder',
    fencingToken: 4,
    expiresAt: new Date(nowMs + 30 * 60_000).toISOString(),
  };
  const staleSubmit = evaluateGatewayFenceCheck({
    lease: activeNewLease,
    actor: 'claude-builder',
    providedLeaseId: activeNewLease.id,
    providedFencingToken: 3,
    nowMs,
  });
  assert.equal(staleSubmit.allowed, false);
  assert.equal(staleSubmit.gatewayOutcome, 'stale_claim');

  // Fresh fencing token (#4) is accepted
  const freshSubmit = evaluateGatewayFenceCheck({
    lease: activeNewLease,
    actor: 'claude-builder',
    providedLeaseId: activeNewLease.id,
    providedFencingToken: 4,
    nowMs,
  });
  assert.equal(freshSubmit.allowed, true);
  assert.equal(freshSubmit.gatewayOutcome, 'accepted');

  // Shared read-only claims allow concurrent readers without conflict
  const sharedRead = evaluateFencedLeaseAcquire({
    existing: {
      ...activeNewLease,
      leaseMode: 'shared_read',
    },
    requestActor: 'research-agent',
    requestMode: 'shared_read',
    nowMs,
  });
  assert.equal(sharedRead.allowed, true);
});

test('BR-004: blocks builder writes to protected acceptance paths and rejects self-certification on acceptance/runtime tiers', () => {
  const denied = evaluateProtectedPathGuard({
    actor: 'codex-swe',
    filePaths: ['src/core.ts', 'tests/acceptance/auth.acceptance.test.ts'],
    protectedPaths: DEFAULT_PROTECTED_PATHS,
    independentVerifiers: DEFAULT_INDEPENDENT_VERIFIERS,
  });
  assert.equal(denied.allowed, false);
  assert.equal(denied.gatewayOutcome, 'denied');
  assert.equal(denied.blockedFiles.length, 1);

  const traversalDenied = evaluateProtectedPathGuard({
    actor: 'codex-swe',
    filePaths: ['../tests/acceptance/escape.ts'],
    protectedPaths: DEFAULT_PROTECTED_PATHS,
    independentVerifiers: DEFAULT_INDEPENDENT_VERIFIERS,
  });
  assert.equal(traversalDenied.allowed, false);

  const verifierAllowed = evaluateProtectedPathGuard({
    actor: 'claude-verifier',
    filePaths: ['tests/acceptance/auth.acceptance.test.ts'],
    protectedPaths: DEFAULT_PROTECTED_PATHS,
    independentVerifiers: DEFAULT_INDEPENDENT_VERIFIERS,
  });
  assert.equal(verifierAllowed.allowed, true);

  // Builder can record developer_test, but NEVER acceptance_gate or runtime_witness for their own work
  assert.equal(
    evaluateProofSelfCertification({
      proofTier: 'developer_test',
      builderActor: 'codex-swe',
      recordedBy: 'codex-swe',
    }).allowed,
    true
  );

  const selfAcceptance = evaluateProofSelfCertification({
    proofTier: 'acceptance_gate',
    builderActor: 'codex-swe',
    recordedBy: 'codex-swe',
  });
  assert.equal(selfAcceptance.allowed, false);
  assert.equal(selfAcceptance.code, 'SELF_CERTIFICATION_DENIED');

  const indepAcceptance = evaluateProofSelfCertification({
    proofTier: 'runtime_witness',
    builderActor: 'codex-swe',
    recordedBy: 'ci-gate',
  });
  assert.equal(indepAcceptance.allowed, true);
});

test('BR-019: separates 2-equivalent-failure stop rule from 3-strike component architecture gate', () => {
  assert.equal(
    normalizeFailureSignature('TypeError at line 42 commit abc1234'),
    normalizeFailureSignature('TypeError at line 99 commit def5678')
  );

  const attempt2 = evaluateEquivalentFailureStop({
    priorAttempts: [{ failureSignature: 'TypeError at line 42', approachChanged: false }],
    incomingSignature: 'TypeError at line 99',
    maxEquivalentFailures: 2,
  });
  assert.equal(attempt2.allowed, true);
  assert.equal(attempt2.consecutiveCount, 2);

  const attempt3 = evaluateEquivalentFailureStop({
    priorAttempts: [
      { failureSignature: 'TypeError at line 42', approachChanged: false },
      { failureSignature: 'TypeError at line 88', approachChanged: false },
    ],
    incomingSignature: 'TypeError at line 105',
    maxEquivalentFailures: 2,
  });
  assert.equal(attempt3.allowed, false);
  assert.equal(attempt3.code, 'EQUIVALENT_FAILURE_CAP_REACHED');

  // Changing approach resets retry streak
  const changedApproach = evaluateEquivalentFailureStop({
    priorAttempts: [
      { failureSignature: 'TypeError at line 42', approachChanged: false },
      { failureSignature: 'TypeError at line 88', approachChanged: false },
    ],
    incomingSignature: 'TypeError at line 105',
    incomingApproachChanged: true,
    maxEquivalentFailures: 2,
  });
  assert.equal(changedApproach.allowed, true);

  const threeStrikes = evaluateComponentThreeStrike(
    [
      { componentKey: 'sync_engine', failureSignature: 'err_a' },
      { componentKey: 'sync_engine', failureSignature: 'err_b' },
      { componentKey: 'sync_engine', failureSignature: 'err_c' },
      { componentKey: 'ui_panel', failureSignature: 'err_d' },
    ],
    3
  );
  assert.equal(threeStrikes[0].componentKey, 'sync_engine');
  assert.equal(threeStrikes[0].triggered, true);
  assert.equal(threeStrikes[1].triggered, false);
});

test('BR-016 / BR-013: computes coordination token overhead, budget burn, and Autonomy Ladder progression', () => {
  const mkEntry = (overrides: Partial<AutonomyMetricEntryDto>): AutonomyMetricEntryDto => ({
    id: 'm1',
    projectId: 'x4_AiLive',
    taskKey: 'T-1',
    actor: 'codex-swe',
    lane: 'full',
    coordinationTokens: 5_000,
    buildTokens: 45_000,
    costUsd: 0.45,
    wallSeconds: 120,
    reworkRounds: 0,
    escapedDefects: 0,
    falseCompletionBlocked: 1,
    equivalentFailureCount: 0,
    outcome: 'VERIFIED',
    componentKey: 'gateway',
    notes: '',
    createdAt: new Date().toISOString(),
    ...overrides,
  });

  // High coordination overhead blocks Rung 1
  const noisy = computeAutonomyScorecard({
    entries: [
      mkEntry({ coordinationTokens: 25_000, buildTokens: 25_000 }),
      mkEntry({ id: 'm2', coordinationTokens: 25_000, buildTokens: 25_000 }),
    ],
    dailyBudgetUsd: 15,
    dailyTokenCap: 1_500_000,
  });
  assert.equal(noisy.ladderRung, 'NOT_READY');
  assert.equal(noisy.coordinationTokenSharePct, 50);

  // Clean 2 verified tasks unlock Rung 1 (1-Day Pilot)
  const rung1 = computeAutonomyScorecard({
    entries: [mkEntry({ id: 'm1' }), mkEntry({ id: 'm2' })],
    dailyBudgetUsd: 15,
    dailyTokenCap: 1_500_000,
  });
  assert.equal(rung1.ladderRung, 'RUNG_1_READY');
  assert.equal(rung1.coordinationTokenSharePct, 10);
});

test('BR-018: runs full 7-fault seeded compliance matrix and Living Spec staleness linter', () => {
  const manifest = buildPinnedBootstrapManifest({
    projectId: 'x4_AiLive',
    pilotRepo: 'KennyG1990/Dev',
    pinnedCoreRef: 'KennyG1990/Dev@docs/engineering/UNIVERSAL_WORKFLOW.md',
    pinnedAdapterRef: 'folio://adapters/x4_AiLive.v1',
    protectedPaths: DEFAULT_PROTECTED_PATHS,
    independentVerifiers: DEFAULT_INDEPENDENT_VERIFIERS,
    maxEquivalentFailures: 2,
    threeStrikeThreshold: 3,
    dailyBudgetUsd: 15,
    dailyTokenCap: 1_500_000,
  });

  const cleanSpec = '# Living Build Spec v0.6.1\n## BR-009 Pinned Bootstrap\nLoad the pinned canonical workflow for this run.';
  const result = runComplianceMatrixSuite({ manifest, livingSpecMarkdown: cleanSpec });
  assert.equal(result.totalCount, 7);
  assert.equal(result.passedCount, 7);
  assert.equal(result.allPassed, true);

  const badIssues = lintLivingSpecConsistency(
    '## BR-014 One\n## BR-014 Two\nawaiting GPT; builder never writes tests; current canonical workflow'
  );
  assert.equal(badIssues.length, 4);
});
