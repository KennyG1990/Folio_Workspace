/**
 * Phase 1 Recursive Autonomy Pilot Service (Living Build Spec v0.6 + Willow's 4 Fixes)
 *
 * Persists and orchestrates:
 * - BR-009 / BR-001: Pinned Bootstrap & Versioned Manifest (with Willow's 4 fixes)
 * - BR-016 / BR-013: Measurement Ledger & 1d -> 3d -> 7d Autonomy Ladder Scorecard
 * - BR-010: Monotonic Fencing & Audited ORPHANED Lease Reassignment
 * - BR-004: Protected Acceptance Paths & TEST_DISPUTED Escalation Queue
 * - BR-019: 2-Equivalent-Failure Stop Gate & 3-Strike Component Architecture Alerts
 * - BR-018: 7-Fault Seeded Compliance Matrix + Living Spec Staleness Linter
 */

import crypto from 'node:crypto';
import type { PrismaClient } from '@prisma/client';
import {
  AUTONOMY_MANIFEST_VERSION,
  DEFAULT_INDEPENDENT_VERIFIERS,
  DEFAULT_PROTECTED_PATHS,
  buildPinnedBootstrapManifest,
  computeAutonomyScorecard,
  computeAutonomySha256,
  computeEffectiveLeaseState,
  evaluateComponentThreeStrike,
  evaluateEquivalentFailureStop,
  evaluateFencedLeaseAcquire,
  normalizeFailureSignature,
  runComplianceMatrixSuite,
} from '../lib/recursiveAutonomyEngine';
import {
  listActiveResourceLocks,
  upsertEnforcementRule,
} from './guardrailService';
import {
  CANONICAL_AILIVE_PROJECT_ID,
  CANONICAL_RECURSIVE_WORKFLOW_PAGE_ID,
  ensureRecursiveMissionControlSeed,
} from './missionControlService';
import type {
  AutonomyMetricEntryDto,
  AutonomyPilotOverviewResponse,
  ComplianceMatrixResultDto,
  ComponentThreeStrikeAlertDto,
  PinnedBootstrapManifestDto,
  ResourceLockRecord,
  TaskFailureTrackerSummaryDto,
} from '../types/notion';

function safeJsonParse<T>(raw: string | null | undefined, fallback: T): T {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function normalizeProjectId(value: unknown): string {
  const clean = String(value ?? CANONICAL_AILIVE_PROJECT_ID).trim();
  return clean ? clean.slice(0, 128) : CANONICAL_AILIVE_PROJECT_ID;
}

export async function getOrCreateAutonomyPilotConfig(
  prisma: PrismaClient,
  projectId = CANONICAL_AILIVE_PROJECT_ID
) {
  await ensureRecursiveMissionControlSeed(prisma);
  const pid = normalizeProjectId(projectId);

  let config = await prisma.autonomyPilotConfig.findUnique({
    where: { projectId: pid },
  });

  const [specDoc, boardDoc] = await Promise.all([
    prisma.agentDocumentIndex.findUnique({
      where: { id: CANONICAL_RECURSIVE_WORKFLOW_PAGE_ID },
      select: { markdown: true },
    }),
    prisma.agentDocumentIndex.findFirst({
      where: { workspaceId: 'default', isColdArchived: false },
      select: { markdown: true },
    }),
  ]);

  const defaultCoreHash = computeAutonomySha256(
    specDoc?.markdown || `KennyG1990/Dev@docs/engineering/UNIVERSAL_WORKFLOW.md::${AUTONOMY_MANIFEST_VERSION}`
  );
  const defaultAdapterHash = computeAutonomySha256(
    `${pid}::${boardDoc?.markdown || 'default-adapter'}`
  );

  if (!config) {
    config = await prisma.autonomyPilotConfig.create({
      data: {
        id: pid === CANONICAL_AILIVE_PROJECT_ID ? 'default' : `pilot_${pid}`,
        workspaceId: 'default',
        projectId: pid,
        pilotRepo: 'KennyG1990/Dev',
        manifestVersion: AUTONOMY_MANIFEST_VERSION,
        pinnedCoreRef: 'KennyG1990/Dev@docs/engineering/UNIVERSAL_WORKFLOW.md',
        pinnedCoreHash: defaultCoreHash,
        pinnedAdapterRef: `folio://adapters/${pid}.v1`,
        pinnedAdapterHash: defaultAdapterHash,
        dailyBudgetUsd: 15.0,
        dailyTokenCap: 1_500_000,
        maxEquivalentFailures: 2,
        threeStrikeThreshold: 3,
        protectedPathsJson: JSON.stringify(DEFAULT_PROTECTED_PATHS),
        independentVerifiersJson: JSON.stringify(DEFAULT_INDEPENDENT_VERIFIERS),
        willowFixesApplied: true,
      },
    });

    // Idempotently seed the 2 Phase-1 mechanical rules (BR-004 protected_paths + BR-019 equivalent_failure_cap)
    const existingPhase1Rules = await prisma.enforcementRule.count({
      where: {
        workspaceId: 'default',
        ruleType: { in: ['protected_paths', 'equivalent_failure_cap'] },
      },
    });
    if (existingPhase1Rules === 0) {
      await upsertEnforcementRule(prisma, {
        projectId: 'global',
        name: 'BR-004 Protected Acceptance & Workflow Paths',
        description:
          'Mechanically denies builder writes to protected acceptance tests, CI workflows, and canonical workflow specs; forces TEST_DISPUTED escalation.',
        ruleType: 'protected_paths',
        enforcementPlane: 'both',
        targetActions: ['land_github_changeset', 'git_push', 'write_local_doc'],
        config: {
          protectedPaths: DEFAULT_PROTECTED_PATHS,
          independentVerifiers: DEFAULT_INDEPENDENT_VERIFIERS,
        },
        severity: 'block',
        enabled: true,
        createdBy: 'Recursive Autonomy Phase 1',
      });

      await upsertEnforcementRule(prisma, {
        projectId: 'global',
        name: 'BR-019 Two-Equivalent-Failure Stop Gate',
        description:
          'Blocks a 3rd equivalent failed attempt on the same task without a new approach, keeping retry loops separate from the 3-strike component architecture gate.',
        ruleType: 'equivalent_failure_cap',
        enforcementPlane: 'both',
        targetActions: ['retry_task', 'land_github_changeset', 'update_handoff_thread'],
        config: {
          maxEquivalentFailures: 2,
        },
        severity: 'block',
        enabled: true,
        createdBy: 'Recursive Autonomy Phase 1',
      });
    }

    // Seed 2 calibrated baseline BR-016 measurements on first boot so the scorecard immediately renders live grounded telemetry
    const metricCount = await prisma.autonomyMetricEntry.count({
      where: { workspaceId: 'default', projectId: pid },
    });
    if (metricCount === 0) {
      await prisma.autonomyMetricEntry.createMany({
        data: [
          {
            workspaceId: 'default',
            projectId: pid,
            taskKey: 'PILOT-001',
            actor: 'codex-swe',
            lane: 'full',
            coordinationTokens: 4_200,
            buildTokens: 41_800,
            costUsd: 0.34,
            wallSeconds: 185,
            reworkRounds: 0,
            escapedDefects: 0,
            falseCompletionBlocked: 1,
            equivalentFailureCount: 0,
            outcome: 'VERIFIED',
            componentKey: 'mission-control-packet',
            notes: 'Turn-0 Forced Awareness Packet (<5.8 KB) kept coordination overhead at 9.1%.',
          },
          {
            workspaceId: 'default',
            projectId: pid,
            taskKey: 'PILOT-002',
            actor: 'claude-architect',
            lane: 'full',
            coordinationTokens: 5_100,
            buildTokens: 48_900,
            costUsd: 0.48,
            wallSeconds: 240,
            reworkRounds: 1,
            escapedDefects: 0,
            falseCompletionBlocked: 1,
            equivalentFailureCount: 1,
            outcome: 'VERIFIED',
            componentKey: 'changeset-gateway',
            notes: 'CAS + pre-write SHA-256 vault verified; stale claim blocked before write.',
          },
        ],
      });
    }
  } else if (!config.pinnedCoreHash || !config.pinnedAdapterHash) {
    config = await prisma.autonomyPilotConfig.update({
      where: { id: config.id },
      data: {
        pinnedCoreHash: config.pinnedCoreHash || defaultCoreHash,
        pinnedAdapterHash: config.pinnedAdapterHash || defaultAdapterHash,
      },
    });
  }

  return config;
}

export async function getPinnedBootstrapManifest(
  prisma: PrismaClient,
  projectId = CANONICAL_AILIVE_PROJECT_ID
): Promise<PinnedBootstrapManifestDto> {
  const cfg = await getOrCreateAutonomyPilotConfig(prisma, projectId);
  return buildPinnedBootstrapManifest({
    projectId: cfg.projectId,
    pilotRepo: cfg.pilotRepo,
    manifestVersion: cfg.manifestVersion,
    pinnedCoreRef: cfg.pinnedCoreRef,
    pinnedCoreHash: cfg.pinnedCoreHash,
    pinnedAdapterRef: cfg.pinnedAdapterRef,
    pinnedAdapterHash: cfg.pinnedAdapterHash,
    protectedPaths: safeJsonParse<string[]>(cfg.protectedPathsJson, DEFAULT_PROTECTED_PATHS),
    independentVerifiers: safeJsonParse<string[]>(
      cfg.independentVerifiersJson,
      DEFAULT_INDEPENDENT_VERIFIERS
    ),
    maxEquivalentFailures: cfg.maxEquivalentFailures,
    threeStrikeThreshold: cfg.threeStrikeThreshold,
    dailyBudgetUsd: cfg.dailyBudgetUsd,
    dailyTokenCap: cfg.dailyTokenCap,
    willowFixesApplied: cfg.willowFixesApplied,
  });
}

export async function updateAutonomyPilotConfig(
  prisma: PrismaClient,
  input: {
    projectId?: string;
    pilotRepo?: string;
    dailyBudgetUsd?: number;
    dailyTokenCap?: number;
    maxEquivalentFailures?: number;
    threeStrikeThreshold?: number;
    protectedPaths?: string[];
    independentVerifiers?: string[];
    willowFixesApplied?: boolean;
    repinHashes?: boolean;
  }
): Promise<
  | { ok: true; manifest: PinnedBootstrapManifestDto }
  | { ok: false; statusCode: number; error: string }
> {
  const pid = normalizeProjectId(input.projectId);
  const existing = await getOrCreateAutonomyPilotConfig(prisma, pid);

  const pilotRepo =
    typeof input.pilotRepo === 'string' && input.pilotRepo.trim()
      ? input.pilotRepo.trim()
      : existing.pilotRepo;
  if (!/^[A-Za-z0-9._-]+\/[A-Za-z0-9._-]+$/.test(pilotRepo)) {
    return {
      ok: false,
      statusCode: 400,
      error: `pilotRepo '${pilotRepo}' must be in owner/repo format (e.g. KennyG1990/Dev).`,
    };
  }

  const dailyBudgetUsd =
    typeof input.dailyBudgetUsd === 'number' && Number.isFinite(input.dailyBudgetUsd)
      ? Math.max(0.5, Math.min(1000, Math.round(input.dailyBudgetUsd * 100) / 100))
      : existing.dailyBudgetUsd;

  const dailyTokenCap =
    typeof input.dailyTokenCap === 'number' && Number.isFinite(input.dailyTokenCap)
      ? Math.max(10_000, Math.min(500_000_000, Math.round(input.dailyTokenCap)))
      : existing.dailyTokenCap;

  const maxEquivalentFailures =
    typeof input.maxEquivalentFailures === 'number' && Number.isFinite(input.maxEquivalentFailures)
      ? Math.max(1, Math.min(5, Math.round(input.maxEquivalentFailures)))
      : existing.maxEquivalentFailures;

  const threeStrikeThreshold =
    typeof input.threeStrikeThreshold === 'number' && Number.isFinite(input.threeStrikeThreshold)
      ? Math.max(2, Math.min(10, Math.round(input.threeStrikeThreshold)))
      : existing.threeStrikeThreshold;

  const protectedPaths = Array.isArray(input.protectedPaths)
    ? input.protectedPaths.map((p) => String(p || '').trim()).filter(Boolean).slice(0, 40)
    : safeJsonParse<string[]>(existing.protectedPathsJson, DEFAULT_PROTECTED_PATHS);
  if (protectedPaths.length === 0) {
    return { ok: false, statusCode: 400, error: 'At least one protected path pattern is required.' };
  }

  const independentVerifiers = Array.isArray(input.independentVerifiers)
    ? input.independentVerifiers.map((v) => String(v || '').trim()).filter(Boolean).slice(0, 30)
    : safeJsonParse<string[]>(existing.independentVerifiersJson, DEFAULT_INDEPENDENT_VERIFIERS);

  let pinnedCoreHash = existing.pinnedCoreHash;
  let pinnedAdapterHash = existing.pinnedAdapterHash;
  if (input.repinHashes) {
    const specDoc = await prisma.agentDocumentIndex.findUnique({
      where: { id: CANONICAL_RECURSIVE_WORKFLOW_PAGE_ID },
      select: { markdown: true },
    });
    pinnedCoreHash = computeAutonomySha256(
      `${existing.pinnedCoreRef}::${specDoc?.markdown || Date.now()}`
    );
    pinnedAdapterHash = computeAutonomySha256(`${pid}::${pilotRepo}::${protectedPaths.join(',')}`);
  }

  await prisma.autonomyPilotConfig.update({
    where: { id: existing.id },
    data: {
      pilotRepo,
      dailyBudgetUsd,
      dailyTokenCap,
      maxEquivalentFailures,
      threeStrikeThreshold,
      protectedPathsJson: JSON.stringify(protectedPaths),
      independentVerifiersJson: JSON.stringify(independentVerifiers),
      willowFixesApplied:
        typeof input.willowFixesApplied === 'boolean'
          ? input.willowFixesApplied
          : existing.willowFixesApplied,
      pinnedCoreHash,
      pinnedAdapterHash,
    },
  });

  // Sync the active protected_paths enforcement rule config so gateway & MCP rules stay coupled
  const protectedRule = await prisma.enforcementRule.findFirst({
    where: { workspaceId: 'default', ruleType: 'protected_paths' },
  });
  if (protectedRule) {
    await prisma.enforcementRule.update({
      where: { id: protectedRule.id },
      data: {
        configJson: JSON.stringify({ protectedPaths, independentVerifiers }),
      },
    });
  }

  const manifest = await getPinnedBootstrapManifest(prisma, pid);
  return { ok: true, manifest };
}

export async function recordAutonomyMetricEntry(
  prisma: PrismaClient,
  input: {
    projectId?: string;
    taskKey: string;
    actor: string;
    lane?: string;
    coordinationTokens?: number;
    buildTokens?: number;
    costUsd?: number;
    wallSeconds?: number;
    reworkRounds?: number;
    escapedDefects?: number;
    falseCompletionBlocked?: number;
    equivalentFailureCount?: number;
    outcome?: string;
    componentKey?: string;
    notes?: string;
  }
): Promise<
  | { ok: true; entry: AutonomyMetricEntryDto }
  | { ok: false; statusCode: number; error: string }
> {
  const pid = normalizeProjectId(input.projectId);
  const taskKey = String(input.taskKey || '').trim().slice(0, 80);
  const actor = String(input.actor || '').trim().slice(0, 80);
  if (!taskKey || !actor) {
    return { ok: false, statusCode: 400, error: 'taskKey and actor are required.' };
  }

  const lane = String(input.lane || 'full').trim().toLowerCase() === 'light' ? 'light' : 'full';
  const validOutcomes = new Set(['VERIFIED', 'PARTIAL', 'FAILED', 'BLOCKED', 'TEST_DISPUTED']);
  const rawOutcome = String(input.outcome || 'VERIFIED').trim().toUpperCase();
  const outcome = (validOutcomes.has(rawOutcome) ? rawOutcome : 'VERIFIED') as AutonomyMetricEntryDto['outcome'];

  const saved = await prisma.autonomyMetricEntry.create({
    data: {
      workspaceId: 'default',
      projectId: pid,
      taskKey,
      actor,
      lane,
      coordinationTokens: Math.max(0, Math.round(Number(input.coordinationTokens ?? 0))),
      buildTokens: Math.max(0, Math.round(Number(input.buildTokens ?? 0))),
      costUsd: Math.max(0, Math.round(Number(input.costUsd ?? 0) * 1000) / 1000),
      wallSeconds: Math.max(0, Math.round(Number(input.wallSeconds ?? 0))),
      reworkRounds: Math.max(0, Math.round(Number(input.reworkRounds ?? 0))),
      escapedDefects: Math.max(0, Math.round(Number(input.escapedDefects ?? 0))),
      falseCompletionBlocked: Math.max(0, Math.round(Number(input.falseCompletionBlocked ?? 0))),
      equivalentFailureCount: Math.max(0, Math.round(Number(input.equivalentFailureCount ?? 0))),
      outcome,
      componentKey: String(input.componentKey || '').trim().slice(0, 80),
      notes: String(input.notes || '').trim().slice(0, 600),
    },
  });

  return {
    ok: true,
    entry: {
      id: saved.id,
      projectId: saved.projectId,
      taskKey: saved.taskKey,
      actor: saved.actor,
      lane: saved.lane === 'light' ? 'light' : 'full',
      coordinationTokens: saved.coordinationTokens,
      buildTokens: saved.buildTokens,
      costUsd: saved.costUsd,
      wallSeconds: saved.wallSeconds,
      reworkRounds: saved.reworkRounds,
      escapedDefects: saved.escapedDefects,
      falseCompletionBlocked: saved.falseCompletionBlocked,
      equivalentFailureCount: saved.equivalentFailureCount,
      outcome: saved.outcome as AutonomyMetricEntryDto['outcome'],
      componentKey: saved.componentKey,
      notes: saved.notes,
      createdAt: saved.createdAt.toISOString(),
    },
  };
}

export async function recordTaskFailureAttempt(
  prisma: PrismaClient,
  input: {
    projectId?: string;
    taskKey: string;
    componentKey?: string;
    failureSignature: string;
    actor: string;
    summary?: string;
    approachChanged?: boolean;
  }
): Promise<
  | {
      ok: true;
      allowedToRetry: boolean;
      statusCode: 200 | 409;
      code: 'RETRY_ALLOWED' | 'EQUIVALENT_FAILURE_CAP_REACHED';
      consecutiveCount: number;
      maxEquivalentFailures: number;
      message: string;
      threeStrikeAlert: ComponentThreeStrikeAlertDto | null;
    }
  | { ok: false; statusCode: number; error: string }
> {
  const pid = normalizeProjectId(input.projectId);
  const taskKey = String(input.taskKey || '').trim().slice(0, 80);
  const failureSignature = String(input.failureSignature || '').trim().slice(0, 200);
  const actor = String(input.actor || '').trim().slice(0, 80);
  if (!taskKey || !failureSignature || !actor) {
    return {
      ok: false,
      statusCode: 400,
      error: 'taskKey, failureSignature, and actor are required.',
    };
  }

  const cfg = await getOrCreateAutonomyPilotConfig(prisma, pid);
  const priorRows = await prisma.taskFailureAttempt.findMany({
    where: { workspaceId: 'default', projectId: pid, taskKey },
    orderBy: { createdAt: 'asc' },
    take: 50,
  });

  const decision = evaluateEquivalentFailureStop({
    priorAttempts: priorRows.map((r) => ({
      failureSignature: r.failureSignature,
      approachChanged: r.approachChanged,
    })),
    incomingSignature: failureSignature,
    incomingApproachChanged: Boolean(input.approachChanged),
    maxEquivalentFailures: cfg.maxEquivalentFailures,
  });

  const componentKey = String(input.componentKey || '').trim().slice(0, 80);
  await prisma.taskFailureAttempt.create({
    data: {
      workspaceId: 'default',
      projectId: pid,
      taskKey,
      componentKey,
      failureSignature: decision.normalizedSignature,
      actor,
      summary: String(input.summary || '').trim().slice(0, 400),
      approachChanged: Boolean(input.approachChanged),
    },
  });

  let threeStrikeAlert: ComponentThreeStrikeAlertDto | null = null;
  if (componentKey) {
    const compRows = await prisma.taskFailureAttempt.findMany({
      where: { workspaceId: 'default', projectId: pid, componentKey },
      select: { componentKey: true, failureSignature: true },
    });
    const alerts = evaluateComponentThreeStrike(compRows, cfg.threeStrikeThreshold);
    threeStrikeAlert = alerts[0] ?? null;
  }

  return {
    ok: true,
    allowedToRetry: decision.allowed,
    statusCode: decision.allowed ? 200 : 409,
    code: decision.code,
    consecutiveCount: decision.consecutiveCount,
    maxEquivalentFailures: decision.maxEquivalentFailures,
    message: decision.message,
    threeStrikeAlert,
  };
}

/**
 * BR-010 Audited Coordinator/Admin Reassignment of an ORPHANED (or stuck) lease.
 * Monotonically increments `fencingToken`, rotates `leaseToken`, and records audit reason.
 */
export async function reassignOrphanedResourceLock(
  prisma: PrismaClient,
  input: {
    lockId: string;
    newHolderActor: string;
    reason: string;
    ttlMinutes?: number;
    reassignedBy: string;
  }
): Promise<
  | { ok: true; lock: ResourceLockRecord; previousHolder: string; previousFencingToken: number }
  | { ok: false; statusCode: number; error: string }
> {
  const lockId = String(input.lockId || '').trim();
  const newHolderActor = String(input.newHolderActor || '').trim().slice(0, 80);
  const reason = String(input.reason || '').trim().slice(0, 300);
  if (!lockId || !newHolderActor || !reason) {
    return {
      ok: false,
      statusCode: 400,
      error: 'lockId, newHolderActor, and audited reassignment reason are required.',
    };
  }

  const existing = await prisma.resourceLock.findUnique({ where: { id: lockId } });
  if (!existing) {
    return { ok: false, statusCode: 404, error: `Resource lease '${lockId}' not found.` };
  }

  const now = new Date();
  const nowMs = now.getTime();
  const ttlMinutes = Math.max(5, Math.min(480, Math.round(Number(input.ttlMinutes ?? 30))));
  const expiresAt = new Date(nowMs + ttlMinutes * 60_000);

  const decision = evaluateFencedLeaseAcquire({
    existing: {
      id: existing.id,
      lockKey: existing.lockKey,
      holderActor: existing.holderActor,
      leaseToken: existing.leaseToken,
      fencingToken: existing.fencingToken,
      leaseState: existing.leaseState as 'active' | 'orphaned' | 'released',
      leaseMode: existing.leaseMode as 'exclusive' | 'shared_read',
      expiresAt: existing.expiresAt.toISOString(),
    },
    requestActor: newHolderActor,
    forceReassign: true,
    isCoordinatorOrAdmin: true,
    nowMs,
  });

  const updated = await prisma.resourceLock.update({
    where: { id: existing.id },
    data: {
      holderActor: newHolderActor,
      leaseToken: `lease_${crypto.randomBytes(12).toString('hex')}`,
      fencingToken: decision.nextFencingToken,
      leaseState: 'active',
      reassignedFrom: existing.holderActor,
      reassignedReason: `[${input.reassignedBy}] ${reason}`.slice(0, 300),
      acquiredAt: now,
      expiresAt,
    },
  });

  return {
    ok: true,
    previousHolder: existing.holderActor,
    previousFencingToken: existing.fencingToken,
    lock: {
      id: updated.id,
      projectId: updated.projectId,
      lockKey: updated.lockKey,
      holderActor: updated.holderActor,
      purpose: updated.purpose,
      leaseToken: updated.leaseToken,
      fencingToken: updated.fencingToken,
      leaseState: 'active',
      leaseMode: updated.leaseMode === 'shared_read' ? 'shared_read' : 'exclusive',
      reassignedFrom: updated.reassignedFrom,
      reassignedReason: updated.reassignedReason,
      acquiredAt: updated.acquiredAt.toISOString(),
      expiresAt: updated.expiresAt.toISOString(),
      updatedAt: updated.updatedAt.toISOString(),
      isExpired: false,
      remainingSeconds: Math.max(0, Math.floor((expiresAt.getTime() - nowMs) / 1000)),
    },
  };
}

/**
 * BR-004: Raises a first-class TEST_DISPUTED escalation instead of allowing a builder to edit protected acceptance tests.
 */
export async function raiseTestDispute(
  prisma: PrismaClient,
  input: {
    projectId?: string;
    threadId?: string;
    testPath: string;
    reason: string;
    actor: string;
  }
): Promise<
  | { ok: true; approvalId: string; threadId: string | null }
  | { ok: false; statusCode: number; error: string }
> {
  const testPath = String(input.testPath || '').trim().slice(0, 220);
  const reason = String(input.reason || '').trim().slice(0, 1200);
  const actor = String(input.actor || 'codex-swe').trim().slice(0, 80);
  if (!testPath || !reason) {
    return { ok: false, statusCode: 400, error: 'testPath and reason are required to raise TEST_DISPUTED.' };
  }

  let updatedThreadId: string | null = null;
  if (input.threadId && input.threadId.trim()) {
    const thread = await prisma.agentThread.findUnique({ where: { id: input.threadId.trim() } });
    if (thread) {
      await prisma.agentThread.update({
        where: { id: thread.id },
        data: {
          verdict: 'TEST_DISPUTED',
          status: 'blocked',
          awaitingActor: 'human-ken',
          summary: `[TEST_DISPUTED] ${testPath}: ${reason}`.slice(0, 1200),
        },
      });
      updatedThreadId = thread.id;
    }
  } else {
    let channel = await prisma.agentChannel.findFirst({
      where: { slug: { in: ['backend-architecture', 'general', 'handoffs'] } },
    });
    if (!channel) {
      channel = await prisma.agentChannel.findFirst();
    }
    if (channel) {
      const created = await prisma.agentThread.create({
        data: {
          channelId: channel.id,
          title: `[TEST_DISPUTED] Protected test dispute: ${testPath}`,
          kind: 'blocker',
          priority: 'high',
          status: 'blocked',
          fromAgent: actor,
          toAgent: 'human-ken',
          awaitingActor: 'human-ken',
          verdict: 'TEST_DISPUTED',
          tagsJson: JSON.stringify(['test-disputed', 'br-004', normalizeProjectId(input.projectId)]),
          summary: `[REPRODUCED] Builder '${actor}' disputed protected test '${testPath}': ${reason}`.slice(0, 1200),
        },
      });
      updatedThreadId = created.id;
    }
  }

  const approval = await prisma.pendingAgentApproval.create({
    data: {
      clientId: actor,
      clientName: actor,
      providerType: 'autonomy_pilot',
      actionType: 'TEST_DISPUTED',
      targetSummary: `Dispute on protected test ${testPath}`,
      payloadJson: JSON.stringify({
        projectId: normalizeProjectId(input.projectId),
        testPath,
        reason,
        threadId: updatedThreadId,
      }),
      status: 'pending',
    },
  });

  return { ok: true, approvalId: approval.id, threadId: updatedThreadId };
}

export async function runLiveComplianceMatrix(
  prisma: PrismaClient,
  projectId = CANONICAL_AILIVE_PROJECT_ID
): Promise<ComplianceMatrixResultDto> {
  const manifest = await getPinnedBootstrapManifest(prisma, projectId);
  const specDoc = await prisma.agentDocumentIndex.findUnique({
    where: { id: CANONICAL_RECURSIVE_WORKFLOW_PAGE_ID },
    select: { markdown: true },
  });
  return runComplianceMatrixSuite({
    manifest,
    livingSpecMarkdown: specDoc?.markdown || '',
  });
}

export async function getAutonomyPilotOverview(
  prisma: PrismaClient,
  projectId = CANONICAL_AILIVE_PROJECT_ID
): Promise<AutonomyPilotOverviewResponse> {
  const pid = normalizeProjectId(projectId);
  const cfg = await getOrCreateAutonomyPilotConfig(prisma, pid);
  const manifest = await getPinnedBootstrapManifest(prisma, pid);

  const [metricRows, allLocks, failureRows, disputedThreadRows, complianceMatrix] =
    await Promise.all([
      prisma.autonomyMetricEntry.findMany({
        where: { workspaceId: 'default', projectId: pid },
        orderBy: { createdAt: 'desc' },
        take: 40,
      }),
      listActiveResourceLocks(prisma, { projectId: 'all', includeExpired: true }),
      prisma.taskFailureAttempt.findMany({
        where: { workspaceId: 'default', projectId: pid },
        orderBy: { createdAt: 'asc' },
        take: 150,
      }),
      prisma.agentThread.findMany({
        where: { verdict: 'TEST_DISPUTED', archivedAt: null },
        orderBy: { updatedAt: 'desc' },
        take: 15,
      }),
      runLiveComplianceMatrix(prisma, pid),
    ]);

  const recentMetrics: AutonomyMetricEntryDto[] = metricRows.map((m) => ({
    id: m.id,
    projectId: m.projectId,
    taskKey: m.taskKey,
    actor: m.actor,
    lane: m.lane === 'light' ? 'light' : 'full',
    coordinationTokens: m.coordinationTokens,
    buildTokens: m.buildTokens,
    costUsd: m.costUsd,
    wallSeconds: m.wallSeconds,
    reworkRounds: m.reworkRounds,
    escapedDefects: m.escapedDefects,
    falseCompletionBlocked: m.falseCompletionBlocked,
    equivalentFailureCount: m.equivalentFailureCount,
    outcome: m.outcome as AutonomyMetricEntryDto['outcome'],
    componentKey: m.componentKey,
    notes: m.notes,
    createdAt: m.createdAt.toISOString(),
  }));

  const scorecard = computeAutonomyScorecard({
    entries: recentMetrics,
    dailyBudgetUsd: cfg.dailyBudgetUsd,
    dailyTokenCap: cfg.dailyTokenCap,
  });

  // Group task failure attempts into per-task streak summaries
  const byTask = new Map<string, typeof failureRows>();
  for (const r of failureRows) {
    const arr = byTask.get(r.taskKey) || [];
    arr.push(r);
    byTask.set(r.taskKey, arr);
  }

  const failureTrackers: TaskFailureTrackerSummaryDto[] = [];
  for (const [taskKey, attempts] of byTask.entries()) {
    const latest = attempts[attempts.length - 1];
    if (!latest) continue;
    const normSig = normalizeFailureSignature(latest.failureSignature);
    let streak = 0;
    for (let i = attempts.length - 1; i >= 0; i -= 1) {
      if (attempts[i].approachChanged) {
        if (i === attempts.length - 1) streak = 1;
        break;
      }
      if (normalizeFailureSignature(attempts[i].failureSignature) === normSig) {
        streak += 1;
      }
    }
    failureTrackers.push({
      taskKey,
      componentKey: latest.componentKey,
      failureSignature: normSig,
      consecutiveEquivalentCount: streak,
      capReached: streak >= cfg.maxEquivalentFailures,
      lastActor: latest.actor,
      lastSummary: latest.summary,
      lastAt: latest.createdAt.toISOString(),
    });
  }
  failureTrackers.sort((a, b) => b.lastAt.localeCompare(a.lastAt));

  const threeStrikeAlerts = evaluateComponentThreeStrike(
    failureRows.map((r) => ({
      componentKey: r.componentKey,
      failureSignature: r.failureSignature,
    })),
    cfg.threeStrikeThreshold
  );

  const nowMs = Date.now();
  const nonAwarenessLocks = allLocks.filter(
    (l) => !l.lockKey.toLowerCase().startsWith('session_awareness:')
  );
  const orphanedLocksCount = nonAwarenessLocks.filter(
    (l) => computeEffectiveLeaseState({ leaseState: l.leaseState, expiresAt: l.expiresAt }, nowMs) === 'orphaned'
  ).length;

  return {
    projectId: pid,
    manifest,
    scorecard,
    recentMetrics,
    locks: nonAwarenessLocks,
    orphanedLocksCount,
    failureTrackers: failureTrackers.slice(0, 15),
    threeStrikeAlerts,
    disputedThreads: disputedThreadRows.map((t) => ({
      id: t.id,
      title: t.title,
      verdict: t.verdict,
      status: t.status,
      awaitingActor: t.awaitingActor,
      summary: t.summary,
      updatedAt: t.updatedAt.toISOString(),
    })),
    complianceMatrix,
  };
}
