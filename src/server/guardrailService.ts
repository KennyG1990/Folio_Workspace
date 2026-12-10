import crypto from 'node:crypto';
import type { PrismaClient } from '@prisma/client';
import {
  ENFORCEMENT_RULE_TYPES,
  MAX_BRIEF_INVARIANTS,
  MAX_BRIEF_INVARIANTS_CHARS,
  compileBoundedInvariants,
  evaluateEnforcementRules,
  validateIncidentStatusTransition,
  type BoardThreadLite,
  type EnforcementPlane,
  type EnforcementRuleSpec,
  type EnforcementRuleType,
  type EnforcementSeverity,
  type GuardrailIncidentStatus,
  type IncidentEnforcementMode,
  type LockSnapshot,
  type ProofSnapshot,
} from '../lib/guardrailEngine';
import type {
  EnforcementRuleRecord,
  GateCheckResponse,
  GateProofReceiptRecord,
  GuardrailIncidentRecord,
  GuardrailsOverviewResponse,
  ResourceLockRecord,
} from '../types/notion';
import {
  compileLiveProjectMissionControlPacket,
  ensureRecursiveMissionControlSeed,
} from './missionControlService';
import {
  computeEffectiveLeaseState,
  evaluateFencedLeaseAcquire,
  evaluateProofSelfCertification,
} from '../lib/recursiveAutonomyEngine';
import type { ProofTierId, ResourceLeaseModeId, ResourceLeaseStateId } from '../types/notion';

function safeJsonParse<T>(raw: string | null | undefined, fallback: T): T {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

const VALID_RULE_TYPES = new Set<string>(ENFORCEMENT_RULE_TYPES);
const VALID_PLANES = new Set<string>(['folio_mcp', 'external_hook', 'both', 'brief_only']);
const VALID_SEVERITIES = new Set<string>(['block', 'warn']);
const VALID_INCIDENT_STATUSES = new Set<string>(['open', 'agreed', 'enforced', 'wont_fix']);
const VALID_ENFORCEMENT_MODES = new Set<string>([
  'unassigned',
  'folio_mcp_gate',
  'external_hook',
  'brief_invariant',
]);

function normalizeProjectId(value: unknown): string {
  const clean = String(value ?? 'global').trim();
  return clean ? clean.slice(0, 128) : 'global';
}

function normalizeTargetActions(raw: unknown, ruleType: EnforcementRuleType): string[] {
  if (ruleType === 'brief_invariant') return ['*'];
  if (Array.isArray(raw)) {
    const cleaned = raw
      .map((item) => String(item || '').trim())
      .filter(Boolean)
      .slice(0, 32);
    return cleaned.length > 0 ? cleaned : ['*'];
  }
  if (typeof raw === 'string' && raw.trim()) {
    const split = raw
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean)
      .slice(0, 32);
    return split.length > 0 ? split : ['*'];
  }
  return ['*'];
}

function formatRuleRow(row: {
  id: string;
  projectId: string;
  name: string;
  description: string;
  ruleType: string;
  enforcementPlane: string;
  targetActionsJson: string;
  configJson: string;
  severity: string;
  enabled: boolean;
  createdBy: string;
  hitCount: number;
  blockCount: number;
  lastEvaluatedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}): EnforcementRuleRecord {
  const ruleType = (
    VALID_RULE_TYPES.has(row.ruleType) ? row.ruleType : 'require_fields'
  ) as EnforcementRuleType;
  const enforcementPlane = (
    VALID_PLANES.has(row.enforcementPlane) ? row.enforcementPlane : 'both'
  ) as EnforcementPlane;
  const severity = (VALID_SEVERITIES.has(row.severity) ? row.severity : 'block') as EnforcementSeverity;

  return {
    id: row.id,
    projectId: row.projectId,
    name: row.name,
    description: row.description,
    ruleType,
    enforcementPlane,
    targetActions: safeJsonParse<string[]>(row.targetActionsJson, ['*']),
    config: safeJsonParse<Record<string, unknown>>(row.configJson, {}),
    severity,
    enabled: row.enabled,
    createdBy: row.createdBy,
    hitCount: row.hitCount,
    blockCount: row.blockCount,
    lastEvaluatedAt: row.lastEvaluatedAt ? row.lastEvaluatedAt.toISOString() : null,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

function toRuleSpec(record: EnforcementRuleRecord): EnforcementRuleSpec {
  return {
    id: record.id,
    projectId: record.projectId,
    name: record.name,
    description: record.description,
    ruleType: record.ruleType,
    enforcementPlane: record.enforcementPlane,
    targetActions: record.targetActions,
    config: record.config,
    severity: record.severity,
    enabled: record.enabled,
  };
}

function formatLockRow(
  row: {
    id: string;
    projectId: string;
    lockKey: string;
    holderActor: string;
    purpose: string;
    leaseToken: string;
    fencingToken: number;
    leaseState: string;
    leaseMode: string;
    reassignedFrom: string | null;
    reassignedReason: string | null;
    acquiredAt: Date;
    expiresAt: Date;
    updatedAt: Date;
  },
  nowMs: number
): ResourceLockRecord {
  const expMs = row.expiresAt.getTime();
  const remainingSeconds = Math.max(0, Math.floor((expMs - nowMs) / 1000));
  const rawState: ResourceLeaseStateId =
    row.leaseState === 'orphaned' || row.leaseState === 'released' ? row.leaseState : 'active';
  const effectiveState = computeEffectiveLeaseState(
    { leaseState: rawState, expiresAt: row.expiresAt.toISOString() },
    nowMs
  );
  const leaseMode: ResourceLeaseModeId =
    row.leaseMode === 'shared_read' ? 'shared_read' : 'exclusive';
  return {
    id: row.id,
    projectId: row.projectId,
    lockKey: row.lockKey,
    holderActor: row.holderActor,
    purpose: row.purpose,
    leaseToken: row.leaseToken,
    fencingToken: row.fencingToken ?? 1,
    leaseState: effectiveState,
    leaseMode,
    reassignedFrom: row.reassignedFrom ?? null,
    reassignedReason: row.reassignedReason ?? null,
    acquiredAt: row.acquiredAt.toISOString(),
    expiresAt: row.expiresAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
    isExpired: expMs <= nowMs,
    remainingSeconds,
  };
}

function formatProofRow(row: {
  id: string;
  projectId: string;
  proofKind: string;
  proofTier: string;
  subjectRef: string;
  status: string;
  source: string;
  builderActor: string | null;
  summary: string;
  metricsJson: string;
  recordedBy: string;
  createdAt: Date;
}): GateProofReceiptRecord {
  const proofTier: ProofTierId =
    row.proofTier === 'acceptance_gate' || row.proofTier === 'runtime_witness'
      ? row.proofTier
      : 'developer_test';
  return {
    id: row.id,
    projectId: row.projectId,
    proofKind: row.proofKind,
    proofTier,
    subjectRef: row.subjectRef,
    status: row.status === 'failed' ? 'failed' : 'passed',
    source: row.source,
    builderActor: row.builderActor ?? null,
    summary: row.summary,
    metrics: safeJsonParse<Record<string, unknown>>(row.metricsJson, {}),
    recordedBy: row.recordedBy,
    createdAt: row.createdAt.toISOString(),
  };
}

// ---------------------------------------------------------------------------
// 1. Enforcement Rules CRUD
// ---------------------------------------------------------------------------

export async function listEnforcementRules(
  prisma: PrismaClient,
  options?: { projectId?: string; onlyEnabled?: boolean }
): Promise<EnforcementRuleRecord[]> {
  const rows = await prisma.enforcementRule.findMany({
    where: {
      workspaceId: 'default',
      ...(options?.onlyEnabled ? { enabled: true } : {}),
    },
    orderBy: [{ enabled: 'desc' }, { updatedAt: 'desc' }],
  });

  const formatted = rows.map(formatRuleRow);
  if (options?.projectId && options.projectId !== 'all') {
    const target = options.projectId.trim().toLowerCase();
    return formatted.filter((r) => {
      const rp = r.projectId.trim().toLowerCase();
      return rp === 'global' || rp === '*' || rp === target;
    });
  }
  return formatted;
}

export interface UpsertEnforcementRuleInput {
  id?: string;
  projectId?: string;
  name: string;
  description?: string;
  ruleType: string;
  enforcementPlane?: string;
  targetActions?: string[] | string;
  config?: Record<string, unknown>;
  severity?: string;
  enabled?: boolean;
  createdBy?: string;
}

export async function upsertEnforcementRule(
  prisma: PrismaClient,
  input: UpsertEnforcementRuleInput
): Promise<
  | { ok: true; rule: EnforcementRuleRecord; existed: boolean; beforeSnapshot: Record<string, unknown> }
  | { ok: false; statusCode: number; error: string }
> {
  const existing = input.id
    ? await prisma.enforcementRule.findUnique({ where: { id: input.id } })
    : null;

  if (input.id && !existing) {
    return { ok: false, statusCode: 404, error: `Enforcement rule '${input.id}' not found.` };
  }

  const name = String(input.name ?? existing?.name ?? '').trim().slice(0, 140);
  if (!name) {
    return { ok: false, statusCode: 400, error: 'Enforcement rule name is required.' };
  }

  const rawType = String(input.ruleType ?? existing?.ruleType ?? '').trim();
  if (!VALID_RULE_TYPES.has(rawType)) {
    return {
      ok: false,
      statusCode: 400,
      error: `Invalid ruleType '${rawType}'. Supported types: ${ENFORCEMENT_RULE_TYPES.join(', ')}.`,
    };
  }
  const ruleType = rawType as EnforcementRuleType;

  const defaultPlane: EnforcementPlane =
    ruleType === 'brief_invariant'
      ? 'brief_only'
      : ruleType === 'require_lock' ||
          ruleType === 'require_proof' ||
          ruleType === 'require_session_awareness' ||
          ruleType === 'anti_monolith_drift' ||
          ruleType === 'protected_paths' ||
          ruleType === 'equivalent_failure_cap'
        ? 'both'
        : 'folio_mcp';
  const rawPlane = String(input.enforcementPlane ?? existing?.enforcementPlane ?? defaultPlane).trim();
  const enforcementPlane = (
    ruleType === 'brief_invariant'
      ? 'brief_only'
      : VALID_PLANES.has(rawPlane)
        ? rawPlane
        : defaultPlane
  ) as EnforcementPlane;

  const rawSeverity = String(input.severity ?? existing?.severity ?? 'block').trim();
  const severity = (VALID_SEVERITIES.has(rawSeverity) ? rawSeverity : 'block') as EnforcementSeverity;

  const projectId = normalizeProjectId(input.projectId ?? existing?.projectId ?? 'global');
  const description = String(input.description ?? existing?.description ?? '').trim().slice(0, 1200);
  const targetActions =
    input.targetActions !== undefined
      ? normalizeTargetActions(input.targetActions, ruleType)
      : existing
        ? safeJsonParse<string[]>(existing.targetActionsJson, ['*'])
        : normalizeTargetActions(['*'], ruleType);

  const config =
    input.config && typeof input.config === 'object' && !Array.isArray(input.config)
      ? input.config
      : existing
        ? safeJsonParse<Record<string, unknown>>(existing.configJson, {})
        : {};

  const enabled = typeof input.enabled === 'boolean' ? input.enabled : existing ? existing.enabled : true;

  const beforeSnapshot = existing
    ? { existed: true, rule: formatRuleRow(existing) }
    : { existed: false };

  const saved = existing
    ? await prisma.enforcementRule.update({
        where: { id: existing.id },
        data: {
          projectId,
          name,
          description,
          ruleType,
          enforcementPlane,
          targetActionsJson: JSON.stringify(targetActions),
          configJson: JSON.stringify(config),
          severity,
          enabled,
        },
      })
    : await prisma.enforcementRule.create({
        data: {
          workspaceId: 'default',
          projectId,
          name,
          description,
          ruleType,
          enforcementPlane,
          targetActionsJson: JSON.stringify(targetActions),
          configJson: JSON.stringify(config),
          severity,
          enabled,
          createdBy: String(input.createdBy || 'Workspace Owner').slice(0, 80),
        },
      });

  return {
    ok: true,
    rule: formatRuleRow(saved),
    existed: Boolean(existing),
    beforeSnapshot,
  };
}

export async function deleteEnforcementRule(
  prisma: PrismaClient,
  id: string
): Promise<
  | { ok: true; deleted: EnforcementRuleRecord; unlinkedIncidents: number }
  | { ok: false; statusCode: number; error: string }
> {
  const existing = await prisma.enforcementRule.findUnique({ where: { id } });
  if (!existing) {
    return { ok: false, statusCode: 404, error: `Enforcement rule '${id}' not found.` };
  }

  const formatted = formatRuleRow(existing);

  // Maintain anti-drift integrity: any incident marked 'enforced' via this deleted rule reverts to 'agreed'
  const unlinked = await prisma.guardrailIncident.updateMany({
    where: { linkedRuleId: id },
    data: { linkedRuleId: null, status: 'agreed', enforcementMode: 'unassigned' },
  });

  await prisma.enforcementRule.delete({ where: { id } });

  return {
    ok: true,
    deleted: formatted,
    unlinkedIncidents: unlinked.count,
  };
}

// ---------------------------------------------------------------------------
// 2. Drift Incident Ledger (GR-1, GR-2, ...) with Anti-Drift Closure Integrity
// ---------------------------------------------------------------------------

async function nextGuardrailIncidentCode(prisma: PrismaClient): Promise<string> {
  const existing = await prisma.guardrailIncident.findMany({
    select: { code: true },
  });
  let maxNum = 0;
  for (const row of existing) {
    const m = /^GR-(\d+)$/i.exec(row.code.trim());
    if (m) {
      const n = Number(m[1]);
      if (Number.isFinite(n) && n > maxNum) maxNum = n;
    }
  }
  return `GR-${maxNum + 1}`;
}

export async function listGuardrailIncidents(
  prisma: PrismaClient,
  projectId?: string
): Promise<GuardrailIncidentRecord[]> {
  const [rows, rules] = await Promise.all([
    prisma.guardrailIncident.findMany({
      where: { workspaceId: 'default' },
      orderBy: { createdAt: 'desc' },
    }),
    prisma.enforcementRule.findMany({
      where: { workspaceId: 'default' },
      select: { id: true, name: true, enabled: true },
    }),
  ]);

  const ruleMap = new Map(rules.map((r) => [r.id, r]));

  const formatted: GuardrailIncidentRecord[] = rows.map((row) => {
    const linked = row.linkedRuleId ? ruleMap.get(row.linkedRuleId) : null;
    const status = (
      VALID_INCIDENT_STATUSES.has(row.status) ? row.status : 'open'
    ) as GuardrailIncidentStatus;
    const enforcementMode = (
      VALID_ENFORCEMENT_MODES.has(row.enforcementMode) ? row.enforcementMode : 'unassigned'
    ) as IncidentEnforcementMode;

    return {
      id: row.id,
      code: row.code,
      projectId: row.projectId,
      title: row.title,
      summary: row.summary,
      causedBy: row.causedBy,
      raisedBy: row.raisedBy,
      evidence: row.evidence,
      impact: row.impact,
      counterpartyResponse: row.counterpartyResponse,
      agreedRule: row.agreedRule,
      enforcementMode,
      linkedRuleId: row.linkedRuleId,
      linkedRuleName: linked ? linked.name : null,
      linkedRuleEnabled: linked ? linked.enabled : null,
      status,
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
    };
  });

  if (projectId && projectId !== 'all') {
    const target = projectId.trim().toLowerCase();
    return formatted.filter((i) => {
      const ip = i.projectId.trim().toLowerCase();
      return ip === 'global' || ip === '*' || ip === target;
    });
  }
  return formatted;
}

export interface UpsertGuardrailIncidentInput {
  id?: string;
  projectId?: string;
  title?: string;
  summary?: string;
  causedBy?: string;
  raisedBy?: string;
  evidence?: string;
  impact?: string;
  counterpartyResponse?: string;
  agreedRule?: string;
  enforcementMode?: string;
  linkedRuleId?: string | null;
  status?: string;
}

export async function upsertGuardrailIncident(
  prisma: PrismaClient,
  input: UpsertGuardrailIncidentInput
): Promise<
  | {
      ok: true;
      incident: GuardrailIncidentRecord;
      existed: boolean;
      beforeSnapshot: Record<string, unknown>;
    }
  | { ok: false; statusCode: number; error: string }
> {
  const existing = input.id
    ? await prisma.guardrailIncident.findUnique({ where: { id: input.id } })
    : null;

  if (input.id && !existing) {
    return { ok: false, statusCode: 404, error: `Guardrail incident '${input.id}' not found.` };
  }

  const title = String(input.title ?? existing?.title ?? '').trim().slice(0, 180);
  if (!title) {
    return { ok: false, statusCode: 400, error: 'Incident title is required.' };
  }

  const rawStatus = String(input.status ?? existing?.status ?? 'open').trim();
  if (!VALID_INCIDENT_STATUSES.has(rawStatus)) {
    return {
      ok: false,
      statusCode: 400,
      error: `Invalid incident status '${rawStatus}'. Use: open, agreed, enforced, or wont_fix.`,
    };
  }
  const nextStatus = rawStatus as GuardrailIncidentStatus;

  const linkedRuleId =
    input.linkedRuleId !== undefined
      ? input.linkedRuleId
        ? String(input.linkedRuleId).trim()
        : null
      : existing?.linkedRuleId ?? null;

  let linkedRule: { id: string; name: string; enabled: boolean; enforcementPlane: string; ruleType: string } | null = null;
  if (linkedRuleId) {
    linkedRule = await prisma.enforcementRule.findUnique({
      where: { id: linkedRuleId },
      select: { id: true, name: true, enabled: true, enforcementPlane: true, ruleType: true },
    });
    if (!linkedRule) {
      return {
        ok: false,
        statusCode: 404,
        error: `Linked enforcement rule '${linkedRuleId}' does not exist.`,
      };
    }
  }

  // Deterministic anti-drift closure check: cannot mark 'enforced' without an active linked rule!
  const transition = validateIncidentStatusTransition({
    nextStatus,
    linkedRuleId: linkedRule?.id ?? null,
    linkedRuleEnabled: linkedRule?.enabled,
  });
  if (!transition.ok) {
    return { ok: false, statusCode: 400, error: transition.error };
  }

  let enforcementMode: IncidentEnforcementMode = (
    VALID_ENFORCEMENT_MODES.has(String(input.enforcementMode ?? existing?.enforcementMode ?? 'unassigned'))
      ? String(input.enforcementMode ?? existing?.enforcementMode ?? 'unassigned')
      : 'unassigned'
  ) as IncidentEnforcementMode;

  if (linkedRule && enforcementMode === 'unassigned') {
    if (linkedRule.ruleType === 'brief_invariant') {
      enforcementMode = 'brief_invariant';
    } else if (linkedRule.enforcementPlane === 'external_hook') {
      enforcementMode = 'external_hook';
    } else {
      enforcementMode = 'folio_mcp_gate';
    }
  }

  const beforeSnapshot = existing
    ? {
        existed: true,
        incident: {
          id: existing.id,
          code: existing.code,
          projectId: existing.projectId,
          title: existing.title,
          summary: existing.summary,
          causedBy: existing.causedBy,
          raisedBy: existing.raisedBy,
          evidence: existing.evidence,
          impact: existing.impact,
          counterpartyResponse: existing.counterpartyResponse,
          agreedRule: existing.agreedRule,
          enforcementMode: existing.enforcementMode,
          linkedRuleId: existing.linkedRuleId,
          status: existing.status,
        },
      }
    : { existed: false };

  const projectId = normalizeProjectId(input.projectId ?? existing?.projectId ?? 'global');
  const summary = String(input.summary ?? existing?.summary ?? '').trim().slice(0, 1200);
  const causedBy = String(input.causedBy ?? existing?.causedBy ?? 'Process').trim().slice(0, 80);
  const raisedBy = String(input.raisedBy ?? existing?.raisedBy ?? 'Workspace Owner').trim().slice(0, 80);
  const evidence = String(input.evidence ?? existing?.evidence ?? '').trim().slice(0, 1200);
  const impact = String(input.impact ?? existing?.impact ?? '').trim().slice(0, 600);
  const counterpartyResponse = String(
    input.counterpartyResponse ?? existing?.counterpartyResponse ?? ''
  )
    .trim()
    .slice(0, 1200);
  const agreedRule = String(input.agreedRule ?? existing?.agreedRule ?? '').trim().slice(0, 1200);

  const saved = existing
    ? await prisma.guardrailIncident.update({
        where: { id: existing.id },
        data: {
          projectId,
          title,
          summary,
          causedBy,
          raisedBy,
          evidence,
          impact,
          counterpartyResponse,
          agreedRule,
          enforcementMode,
          linkedRuleId: linkedRule?.id ?? null,
          status: nextStatus,
        },
      })
    : await prisma.guardrailIncident.create({
        data: {
          workspaceId: 'default',
          code: await nextGuardrailIncidentCode(prisma),
          projectId,
          title,
          summary,
          causedBy,
          raisedBy,
          evidence,
          impact,
          counterpartyResponse,
          agreedRule,
          enforcementMode,
          linkedRuleId: linkedRule?.id ?? null,
          status: nextStatus,
        },
      });

  const record: GuardrailIncidentRecord = {
    id: saved.id,
    code: saved.code,
    projectId: saved.projectId,
    title: saved.title,
    summary: saved.summary,
    causedBy: saved.causedBy,
    raisedBy: saved.raisedBy,
    evidence: saved.evidence,
    impact: saved.impact,
    counterpartyResponse: saved.counterpartyResponse,
    agreedRule: saved.agreedRule,
    enforcementMode: saved.enforcementMode as IncidentEnforcementMode,
    linkedRuleId: saved.linkedRuleId,
    linkedRuleName: linkedRule ? linkedRule.name : null,
    linkedRuleEnabled: linkedRule ? linkedRule.enabled : null,
    status: saved.status as GuardrailIncidentStatus,
    createdAt: saved.createdAt.toISOString(),
    updatedAt: saved.updatedAt.toISOString(),
  };

  return { ok: true, incident: record, existed: Boolean(existing), beforeSnapshot };
}

// ---------------------------------------------------------------------------
// 3. Atomic Resource Leases (TTL Auto-Expiry & Contention Protection)
// ---------------------------------------------------------------------------

export async function listActiveResourceLocks(
  prisma: PrismaClient,
  options?: { projectId?: string; includeExpired?: boolean }
): Promise<ResourceLockRecord[]> {
  const now = new Date();
  const nowMs = now.getTime();
  const rows = await prisma.resourceLock.findMany({
    where: {
      workspaceId: 'default',
      ...(options?.includeExpired ? {} : { expiresAt: { gt: now } }),
    },
    orderBy: { expiresAt: 'asc' },
  });

  const formatted = rows.map((r) => formatLockRow(r, nowMs));
  if (options?.projectId && options.projectId !== 'all') {
    const target = options.projectId.trim().toLowerCase();
    return formatted.filter((l) => {
      const lp = l.projectId.trim().toLowerCase();
      return lp === 'global' || lp === '*' || lp === target;
    });
  }
  return formatted;
}

export async function acquireResourceLock(
  prisma: PrismaClient,
  input: {
    projectId?: string;
    lockKey: string;
    holderActor: string;
    purpose?: string;
    ttlMinutes?: number;
    leaseMode?: ResourceLeaseModeId;
    force?: boolean;
    isDirectHumanAdmin?: boolean;
  }
): Promise<
  | { ok: true; lock: ResourceLockRecord; renewed: boolean; beforeSnapshot: Record<string, unknown> }
  | { ok: false; statusCode: number; error: string; code?: string; currentLock?: ResourceLockRecord }
> {
  const projectId = normalizeProjectId(input.projectId ?? 'global');
  const lockKey = String(input.lockKey || '').trim().slice(0, 80);
  const holderActor = String(input.holderActor || '').trim().slice(0, 80);
  if (!lockKey || !holderActor) {
    return { ok: false, statusCode: 400, error: 'lockKey and holderActor are required.' };
  }

  const ttlMinutes = Math.max(1, Math.min(480, Math.round(Number(input.ttlMinutes ?? 30))));
  const purpose = String(input.purpose || '').trim().slice(0, 300);
  const leaseMode: ResourceLeaseModeId =
    input.leaseMode === 'shared_read' ? 'shared_read' : 'exclusive';
  const now = new Date();
  const nowMs = now.getTime();
  const expiresAt = new Date(nowMs + ttlMinutes * 60_000);

  const existing = await prisma.resourceLock.findUnique({
    where: {
      workspaceId_projectId_lockKey: {
        workspaceId: 'default',
        projectId,
        lockKey,
      },
    },
  });

  if (existing) {
    const decision = evaluateFencedLeaseAcquire({
      existing: {
        id: existing.id,
        lockKey: existing.lockKey,
        holderActor: existing.holderActor,
        leaseToken: existing.leaseToken,
        fencingToken: existing.fencingToken ?? 1,
        leaseState: (existing.leaseState as ResourceLeaseStateId) || 'active',
        leaseMode: (existing.leaseMode as ResourceLeaseModeId) || 'exclusive',
        expiresAt: existing.expiresAt.toISOString(),
      },
      requestActor: holderActor,
      requestMode: leaseMode,
      forceReassign: Boolean(input.force),
      isCoordinatorOrAdmin: Boolean(input.isDirectHumanAdmin),
      nowMs,
    });

    if (!decision.allowed) {
      // Persist explicit ORPHANED transition when an expired lock is encountered (BR-010)
      if (decision.code === 'LOCK_ORPHANED_REASSIGN_REQUIRED' && existing.leaseState !== 'orphaned') {
        await prisma.resourceLock
          .update({
            where: { id: existing.id },
            data: { leaseState: 'orphaned' },
          })
          .catch(() => null);
      }
      return {
        ok: false,
        statusCode: decision.statusCode,
        code: decision.code,
        error: decision.message,
        currentLock: formatLockRow(
          {
            ...existing,
            leaseState:
              decision.code === 'LOCK_ORPHANED_REASSIGN_REQUIRED' ? 'orphaned' : existing.leaseState,
          },
          nowMs
        ),
      };
    }

    const isRenewed = decision.code === 'RENEWED';
    const beforeSnapshot = { existed: true, lock: formatLockRow(existing, nowMs) };
    const updated = await prisma.resourceLock.update({
      where: { id: existing.id },
      data: {
        holderActor,
        purpose: purpose || existing.purpose,
        leaseToken: isRenewed
          ? existing.leaseToken
          : `lease_${crypto.randomBytes(12).toString('hex')}`,
        fencingToken: decision.nextFencingToken,
        leaseState: 'active',
        leaseMode,
        reassignedFrom: !isRenewed && existing.holderActor !== holderActor ? existing.holderActor : existing.reassignedFrom,
        acquiredAt: isRenewed ? existing.acquiredAt : now,
        expiresAt,
      },
    });
    return {
      ok: true,
      lock: formatLockRow(updated, nowMs),
      renewed: isRenewed,
      beforeSnapshot,
    };
  }

  const created = await prisma.resourceLock.create({
    data: {
      workspaceId: 'default',
      projectId,
      lockKey,
      holderActor,
      purpose,
      leaseToken: `lease_${crypto.randomBytes(12).toString('hex')}`,
      fencingToken: 1,
      leaseState: 'active',
      leaseMode,
      acquiredAt: now,
      expiresAt,
    },
  });

  return {
    ok: true,
    lock: formatLockRow(created, nowMs),
    renewed: false,
    beforeSnapshot: { existed: false },
  };
}

export async function releaseResourceLock(
  prisma: PrismaClient,
  input: {
    id?: string;
    projectId?: string;
    lockKey?: string;
    actor: string;
    force?: boolean;
    isDirectHumanAdmin?: boolean;
  }
): Promise<
  | { ok: true; released: ResourceLockRecord }
  | { ok: false; statusCode: number; error: string }
> {
  const nowMs = Date.now();
  const existing = input.id
    ? await prisma.resourceLock.findUnique({ where: { id: input.id } })
    : input.lockKey
      ? await prisma.resourceLock.findUnique({
          where: {
            workspaceId_projectId_lockKey: {
              workspaceId: 'default',
              projectId: normalizeProjectId(input.projectId ?? 'global'),
              lockKey: String(input.lockKey).trim(),
            },
          },
        })
      : null;

  if (!existing) {
    return { ok: false, statusCode: 404, error: 'Resource lock not found.' };
  }

  const isExpired = existing.expiresAt.getTime() <= nowMs;
  const isSameHolder =
    existing.holderActor.trim().toLowerCase() === String(input.actor || '').trim().toLowerCase();

  if (!isExpired && !isSameHolder && !(input.force && input.isDirectHumanAdmin)) {
    return {
      ok: false,
      statusCode: 403,
      error: `Cannot release lock '${existing.lockKey}': currently held by '${existing.holderActor}'. Only the lock holder or workspace admin may force-release.`,
    };
  }

  const formatted = formatLockRow(existing, nowMs);
  await prisma.resourceLock.delete({ where: { id: existing.id } });
  return { ok: true, released: formatted };
}

// ---------------------------------------------------------------------------
// 4. Verified Gate Proof Receipts
// ---------------------------------------------------------------------------

export async function listGateProofReceipts(
  prisma: PrismaClient,
  options?: { projectId?: string; limit?: number }
): Promise<GateProofReceiptRecord[]> {
  const rows = await prisma.gateProofReceipt.findMany({
    where: { workspaceId: 'default' },
    orderBy: { createdAt: 'desc' },
    take: Math.max(1, Math.min(100, options?.limit ?? 40)),
  });

  const formatted = rows.map(formatProofRow);
  if (options?.projectId && options.projectId !== 'all') {
    const target = options.projectId.trim().toLowerCase();
    return formatted.filter((p) => {
      const pp = p.projectId.trim().toLowerCase();
      return pp === 'global' || pp === '*' || pp === target;
    });
  }
  return formatted;
}

export async function recordGateProofReceipt(
  prisma: PrismaClient,
  input: {
    projectId?: string;
    proofKind: string;
    proofTier?: string;
    subjectRef: string;
    status?: string;
    source?: string;
    builderActor?: string | null;
    summary?: string;
    metrics?: Record<string, unknown>;
    recordedBy?: string;
  }
): Promise<
  | { ok: true; proof: GateProofReceiptRecord }
  | { ok: false; statusCode: number; error: string; code?: string }
> {
  const proofKind = String(input.proofKind || '').trim().slice(0, 80);
  const subjectRef = String(input.subjectRef || '').trim().slice(0, 120);
  if (!proofKind || !subjectRef) {
    return { ok: false, statusCode: 400, error: 'proofKind and subjectRef are required.' };
  }

  const rawTier = String(input.proofTier || 'developer_test').trim().toLowerCase();
  const proofTier: ProofTierId =
    rawTier === 'acceptance_gate' || rawTier === 'runtime_witness' ? rawTier : 'developer_test';
  const source = String(input.source || 'hook').trim().slice(0, 80);
  const recordedBy = String(input.recordedBy || 'hook').trim().slice(0, 80);
  const builderActor = input.builderActor ? String(input.builderActor).trim().slice(0, 80) : null;

  // BR-004: Mechanically block self-certification on protected acceptance_gate & runtime_witness tiers
  const selfCert = evaluateProofSelfCertification({
    proofTier,
    builderActor,
    recordedBy,
    source,
  });
  if (!selfCert.allowed) {
    return {
      ok: false,
      statusCode: 409,
      code: selfCert.code,
      error: selfCert.message,
    };
  }

  const status = String(input.status || 'passed').trim().toLowerCase() === 'failed' ? 'failed' : 'passed';
  const saved = await prisma.gateProofReceipt.create({
    data: {
      workspaceId: 'default',
      projectId: normalizeProjectId(input.projectId ?? 'global'),
      proofKind,
      proofTier,
      subjectRef,
      status,
      source,
      builderActor,
      summary: String(input.summary || '').trim().slice(0, 800),
      metricsJson: JSON.stringify(
        input.metrics && typeof input.metrics === 'object' ? input.metrics : {}
      ),
      recordedBy,
    },
  });

  return { ok: true, proof: formatProofRow(saved) };
}

// ---------------------------------------------------------------------------
// 5. Live Deterministic Gate Evaluation (Tier 1 MCP & Tier 2 External Hooks)
// ---------------------------------------------------------------------------

export async function evaluateLiveGate(
  prisma: PrismaClient,
  input: {
    plane: 'folio_mcp' | 'external_hook';
    projectId?: string;
    action: string;
    actor: string;
    subjectRef?: string | null;
    payload?: Record<string, unknown>;
    recordMetrics?: boolean;
  }
): Promise<GateCheckResponse> {
  await ensureRecursiveMissionControlSeed(prisma);

  const now = new Date();
  const projectId = normalizeProjectId(input.projectId ?? 'global');
  const action = String(input.action || '').trim();
  const actor = String(input.actor || 'anonymous').trim();
  const payload = input.payload || {};

  const proofCutoff = new Date(now.getTime() - 48 * 60 * 60 * 1000);
  const targetThreadId = typeof payload.threadId === 'string' ? payload.threadId.trim() : '';

  const [ruleRows, lockRows, proofRows, threadRows, targetThreadRow, failureAttemptRows] =
    await Promise.all([
      prisma.enforcementRule.findMany({
        where: { workspaceId: 'default', enabled: true },
        orderBy: { createdAt: 'asc' },
      }),
      prisma.resourceLock.findMany({
        where: { workspaceId: 'default' },
      }),
      prisma.gateProofReceipt.findMany({
        where: { workspaceId: 'default', createdAt: { gte: proofCutoff } },
        orderBy: { createdAt: 'desc' },
        take: 150,
      }),
      prisma.agentThread.findMany({
        where: { archivedAt: null },
        include: { channel: { select: { slug: true } } },
        take: 250,
      }),
      targetThreadId
        ? prisma.agentThread.findUnique({
            where: { id: targetThreadId },
            include: { channel: { select: { slug: true } } },
          })
        : Promise.resolve(null),
      prisma.taskFailureAttempt.findMany({
        where: { workspaceId: 'default' },
        orderBy: { createdAt: 'asc' },
        take: 200,
      }),
    ]);

  const ruleSpecs: EnforcementRuleSpec[] = ruleRows.map((r) => toRuleSpec(formatRuleRow(r)));
  const activeLocks: LockSnapshot[] = lockRows.map((l) => ({
    projectId: l.projectId,
    lockKey: l.lockKey,
    holderActor: l.holderActor,
    purpose: l.purpose,
    leaseToken: l.leaseToken,
    fencingToken: l.fencingToken ?? 1,
    leaseState: computeEffectiveLeaseState(
      {
        leaseState: (l.leaseState as ResourceLeaseStateId) || 'active',
        expiresAt: l.expiresAt.toISOString(),
      },
      now.getTime()
    ),
    expiresAt: l.expiresAt.toISOString(),
  }));
  const recentProofs: ProofSnapshot[] = proofRows.map((p) => ({
    id: p.id,
    projectId: p.projectId,
    proofKind: p.proofKind,
    proofTier:
      p.proofTier === 'acceptance_gate' || p.proofTier === 'runtime_witness'
        ? p.proofTier
        : 'developer_test',
    subjectRef: p.subjectRef,
    status: p.status === 'failed' ? 'failed' : 'passed',
    source: p.source,
    builderActor: p.builderActor ?? null,
    recordedBy: p.recordedBy,
    summary: p.summary,
    createdAt: p.createdAt.toISOString(),
  }));

  const mapThread = (t: {
    id: string;
    title: string;
    status: string;
    verdict: string;
    priority: string;
    tagsJson: string;
    updatedAt: Date;
    archivedAt: Date | null;
    channel?: { slug: string } | null;
  }): BoardThreadLite => ({
    id: t.id,
    title: t.title,
    status: t.status,
    verdict: t.verdict,
    priority: t.priority,
    channelSlug: t.channel?.slug,
    tags: safeJsonParse<string[]>(t.tagsJson, []),
    updatedAt: t.updatedAt.toISOString(),
    archivedAt: t.archivedAt ? t.archivedAt.toISOString() : null,
  });

  const activeThreads = threadRows.map(mapThread);
  const targetThread = targetThreadRow ? mapThread(targetThreadRow) : null;

  const hasSessionAwarenessRule = ruleSpecs.some(
    (r) => r.enabled && r.ruleType === 'require_session_awareness'
  );
  const liveMissionPacket = hasSessionAwarenessRule
    ? await compileLiveProjectMissionControlPacket(prisma, projectId)
    : null;

  const evalResult = evaluateEnforcementRules(ruleSpecs, {
    plane: input.plane,
    projectId,
    action,
    actor,
    subjectRef: input.subjectRef ?? null,
    expectedAwarenessToken: liveMissionPacket?.awarenessToken ?? null,
    payload,
    now,
    activeLocks,
    recentProofs,
    activeThreads,
    targetThread,
    recentFailureAttempts: failureAttemptRows.map((a) => ({
      taskKey: a.taskKey,
      failureSignature: a.failureSignature,
      approachChanged: a.approachChanged,
    })),
  });

  // Zero-prompt turn-0 forced awareness: embed the <5.8 KB single-board Mission Control packet directly inside any SESSION_AWARENESS_REQUIRED violation
  if (liveMissionPacket && evalResult.blockingViolations.length > 0) {
    for (const v of evalResult.blockingViolations) {
      if (v.code === 'SESSION_AWARENESS_REQUIRED') {
        v.remediation = `${v.remediation}\n\n${liveMissionPacket.markdownPacket}`;
      }
    }
  }

  if (input.recordMetrics !== false && evalResult.checkedRuleIds.length > 0) {
    const blockedRuleIds = new Set(evalResult.blockingViolations.map((v) => v.ruleId));
    await Promise.all(
      evalResult.checkedRuleIds.map((ruleId) =>
        prisma.enforcementRule
          .update({
            where: { id: ruleId },
            data: {
              hitCount: { increment: 1 },
              ...(blockedRuleIds.has(ruleId) ? { blockCount: { increment: 1 } } : {}),
              lastEvaluatedAt: now,
            },
          })
          .catch(() => null)
      )
    );
  }

  return {
    allowed: evalResult.allowed,
    statusCode: evalResult.statusCode,
    plane: input.plane,
    projectId,
    action,
    actor,
    checkedRuleIds: evalResult.checkedRuleIds,
    blockingViolations: evalResult.blockingViolations,
    warnings: evalResult.warnings,
    activeInvariants: evalResult.activeInvariants,
    evaluatedAt: now.toISOString(),
  };
}

// ---------------------------------------------------------------------------
// 6. Tier 3 Bounded Behavioral Invariants & Workspace Overview
// ---------------------------------------------------------------------------

export async function getCompiledBriefInvariants(
  prisma: PrismaClient,
  projectId = 'global'
) {
  const rules = await listEnforcementRules(prisma, { onlyEnabled: true });
  const specs = rules.map(toRuleSpec);
  const compiled = compileBoundedInvariants(specs, normalizeProjectId(projectId));
  return {
    ...compiled,
    maxInvariants: MAX_BRIEF_INVARIANTS,
    maxChars: MAX_BRIEF_INVARIANTS_CHARS,
  };
}

export async function getGuardrailsOverview(
  prisma: PrismaClient
): Promise<GuardrailsOverviewResponse> {
  await ensureRecursiveMissionControlSeed(prisma);

  const [rules, incidents, locks, proofs] = await Promise.all([
    listEnforcementRules(prisma),
    listGuardrailIncidents(prisma),
    listActiveResourceLocks(prisma),
    listGateProofReceipts(prisma, { limit: 40 }),
  ]);

  const compiled = compileBoundedInvariants(rules.map(toRuleSpec), 'global');

  return {
    rules,
    incidents,
    locks,
    proofs,
    boundedInvariants: {
      ...compiled,
      maxInvariants: MAX_BRIEF_INVARIANTS,
      maxChars: MAX_BRIEF_INVARIANTS_CHARS,
    },
    stats: {
      totalRules: rules.length,
      activeRules: rules.filter((r) => r.enabled).length,
      totalIncidents: incidents.length,
      enforcedIncidents: incidents.filter((i) => i.status === 'enforced').length,
      openOrAgreedIncidents: incidents.filter((i) => i.status === 'open' || i.status === 'agreed')
        .length,
      activeLocks: locks.length,
      recentProofs: proofs.length,
      totalBlocks: rules.reduce((acc, r) => acc + r.blockCount, 0),
      totalEvaluations: rules.reduce((acc, r) => acc + r.hitCount, 0),
    },
  };
}
