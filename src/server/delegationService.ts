import crypto from 'node:crypto';
import type { PrismaClient } from '@prisma/client';
import { GoogleGenAI, Type, type FunctionDeclaration } from '@google/genai';
import {
  ALL_AGENT_CAPABILITIES,
  AGENT_PERMISSION_PRESETS,
  IN_APP_COPILOT_CLIENT_ID,
  assertNoPrivilegeEscalation,
  detectPermissionPreset,
  getRequiredCapabilityForTool,
  hasCapability,
  normalizePersistedScopes,
  resolveEffectiveCapabilities,
  resolveEffectiveProjectPolicy,
  type AgentCapability,
  type PermissionPresetId,
} from '../lib/agentPermissions';
import {
  compactPageAtomic,
  getOrCreateCompactionPolicy,
  restoreColdArchiveSnapshotAtomic,
  updateCompactionPolicy,
} from './contextCompactorService';
import {
  approveRetirementBatch,
  getClerkPolicy,
  runBoardClerk,
  updateClerkPolicy,
} from './enterpriseEngine';
import {
  acquireResourceLock,
  deleteEnforcementRule,
  evaluateLiveGate,
  listActiveResourceLocks,
  listEnforcementRules,
  listGuardrailIncidents,
  releaseResourceLock,
  upsertEnforcementRule,
  upsertGuardrailIncident,
} from './guardrailService';
import {
  bootstrapAgentSessionAwareness,
  getMissionControlOverview,
  ingestAndShardMonolith,
} from './missionControlService';
import {
  createLiveGitHubIssueOrComment,
  fetchLiveGitHubRepoData,
  getGitHubConnectionStatus,
  listFolioReleases,
  listGitHubConnectors,
  listMirroredGitHubDocs,
  listTrackedItems,
  syncGitHubConnector,
} from './githubHub';
import { compileMarkdownToMindMapGraph } from '../lib/mindMapEngine';
import {
  evaluatePilotRoutingPlan,
  getGitHubDevOpsOverview,
  syncAllConnectedActionsOperations,
  upsertSelfHostedRunnerProfile,
} from './githubDevOpsService';
import { encryptSecretValue } from './secretsVault';
import { normalizeGitHubRepoInput } from '../lib/githubMirrorEngine';
import {
  classifyChangesetIntentAndRisk,
} from '../lib/githubAgentScaleEngine';
import {
  dryRunCheckoutFreeChangeset,
  getGitHubIntentTriageDigest,
  landCheckoutFreeChangeset,
  listRepoSuperfans,
  rollbackCheckoutFreeChangeset,
  runSingleSuperfanSweep,
  sweepAllRepoSuperfans,
  upsertRepoSuperfan,
} from './githubAgentScaleService';
import type {
  DelegationBlockedAction,
  DelegationReceiptRecord,
  DelegationRunResponse,
  PermissionActorRecord,
  ProjectPolicyOverrideRecord,
} from '../types/notion';

function safeJsonParse<T>(raw: string | null | undefined, fallback: T): T {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function sha256Hex(value: string): string {
  return crypto.createHash('sha256').update(value).digest('hex');
}

function generateSecureToken(prefix: string): string {
  return `${prefix}_${crypto.randomBytes(24).toString('base64url')}`;
}

export interface DelegationActorContext {
  id: string;
  clientId: string;
  name: string;
  providerType: string;
  scopes: string[];
  allowedPageIds: string[];
  allowedChannels: string[];
  maxWritesPerHour: number;
  enabled: boolean;
  isDirectHumanAdmin: boolean;
}

export interface DelegatedToolResult {
  ok: boolean;
  statusCode: number;
  summary: string;
  requiredScope?: string;
  error?: string;
  data?: Record<string, unknown>;
  receipt?: DelegationReceiptRecord;
}

// ---------------------------------------------------------------------------
// 1. Built-In In-App Model Actor & Unified Permission Matrix Operations
// ---------------------------------------------------------------------------

export async function ensureInAppCopilotActor(prisma: PrismaClient) {
  const existing = await prisma.oAuthClient.findUnique({
    where: { clientId: IN_APP_COPILOT_CLIENT_ID },
  });
  if (existing) return existing;

  const defaultScopes = normalizePersistedScopes([...ALL_AGENT_CAPABILITIES], {
    includeMcpExecute: true,
  });

  return prisma.oAuthClient.create({
    data: {
      name: 'Folio In-App Model',
      providerType: 'folio_copilot',
      clientId: IN_APP_COPILOT_CLIENT_ID,
      clientSecretHash: sha256Hex(`internal_copilot_${crypto.randomBytes(16).toString('hex')}`),
      redirectUris: '[]',
      scopes: JSON.stringify(defaultScopes),
      allowedPageIds: JSON.stringify(['*']),
      maxWritesPerHour: 240,
      allowedChannelsJson: JSON.stringify(['*']),
      requireApprovalForDestructive: false,
      enabled: true,
    },
  });
}

function formatPermissionActor(
  c: {
    id: string;
    clientId: string;
    name: string;
    providerType: string;
    scopes: string;
    allowedPageIds: string;
    allowedChannelsJson: string;
    maxWritesPerHour: number;
    requireApprovalForDestructive: boolean;
    enabled: boolean;
    createdAt: Date;
    lastUsedAt: Date | null;
    tokens?: Array<{ id: string }>;
  }
): PermissionActorRecord {
  const rawScopes = safeJsonParse<string[]>(c.scopes, []);
  const effectiveCapabilities = resolveEffectiveCapabilities(rawScopes);
  return {
    id: c.id,
    clientId: c.clientId,
    name: c.name,
    providerType: c.providerType,
    isBuiltInCopilot: c.clientId === IN_APP_COPILOT_CLIENT_ID,
    scopes: rawScopes,
    effectiveCapabilities,
    presetId: detectPermissionPreset(rawScopes),
    allowedPageIds: safeJsonParse<string[]>(c.allowedPageIds, ['*']),
    allowedChannels: safeJsonParse<string[]>(c.allowedChannelsJson, ['*']),
    maxWritesPerHour: c.maxWritesPerHour,
    requireApprovalForDestructive: c.requireApprovalForDestructive,
    enabled: c.enabled,
    activeTokenCount: c.tokens ? c.tokens.length : 0,
    createdAt: c.createdAt.toISOString(),
    lastUsedAt: c.lastUsedAt ? c.lastUsedAt.toISOString() : null,
  };
}

export async function listPermissionActors(prisma: PrismaClient): Promise<PermissionActorRecord[]> {
  await ensureInAppCopilotActor(prisma);
  const clients = await prisma.oAuthClient.findMany({
    orderBy: { createdAt: 'desc' },
    include: {
      tokens: {
        where: { revoked: false, expiresAt: { gt: new Date() } },
        select: { id: true },
      },
    },
  });

  const formatted = clients.map(formatPermissionActor);
  // Pin Folio In-App Model first so the user always sees it at the top of the Permission Matrix
  formatted.sort((a, b) => {
    if (a.isBuiltInCopilot && !b.isBuiltInCopilot) return -1;
    if (!a.isBuiltInCopilot && b.isBuiltInCopilot) return 1;
    return 0;
  });
  return formatted;
}

export async function getInAppCopilotContext(prisma: PrismaClient): Promise<DelegationActorContext> {
  const copilot = await ensureInAppCopilotActor(prisma);
  return {
    id: copilot.id,
    clientId: copilot.clientId,
    name: copilot.name,
    providerType: copilot.providerType,
    scopes: safeJsonParse<string[]>(copilot.scopes, []),
    allowedPageIds: safeJsonParse<string[]>(copilot.allowedPageIds, ['*']),
    allowedChannels: safeJsonParse<string[]>(copilot.allowedChannelsJson, ['*']),
    maxWritesPerHour: copilot.maxWritesPerHour,
    enabled: copilot.enabled,
    isDirectHumanAdmin: false,
  };
}

export interface UpdateActorPermissionsInput {
  enabled?: boolean;
  scopes?: string[];
  presetId?: PermissionPresetId;
  allowedPageIds?: string[];
  allowedChannels?: string[];
  maxWritesPerHour?: number;
  requireApprovalForDestructive?: boolean;
  name?: string;
}

export async function updateActorPermissions(
  prisma: PrismaClient,
  idOrClientId: string,
  patch: UpdateActorPermissionsInput,
  caller: DelegationActorContext
): Promise<
  | { ok: true; actor: PermissionActorRecord; receipt?: DelegationReceiptRecord }
  | { ok: false; statusCode: number; error: string }
> {
  await ensureInAppCopilotActor(prisma);

  const target = await prisma.oAuthClient.findFirst({
    where: {
      OR: [{ id: idOrClientId }, { clientId: idOrClientId }],
    },
    include: {
      tokens: {
        where: { revoked: false, expiresAt: { gt: new Date() } },
        select: { id: true },
      },
    },
  });

  if (!target) {
    return { ok: false, statusCode: 404, error: `Agent key or actor '${idOrClientId}' not found.` };
  }

  let nextScopes: string[] | undefined;
  if (patch.presetId) {
    const preset = AGENT_PERMISSION_PRESETS.find((p) => p.id === patch.presetId);
    if (!preset) {
      return { ok: false, statusCode: 400, error: `Unknown permission preset '${patch.presetId}'.` };
    }
    nextScopes = normalizePersistedScopes(preset.capabilities, { includeMcpExecute: true });
  } else if (patch.scopes !== undefined) {
    nextScopes = normalizePersistedScopes(patch.scopes, { includeMcpExecute: true });
  }

  const scopesToCheck = nextScopes ?? safeJsonParse<string[]>(target.scopes, []);
  const guard = assertNoPrivilegeEscalation({
    callerClientId: caller.clientId,
    callerScopes: caller.scopes,
    callerIsDirectHumanAdmin: caller.isDirectHumanAdmin,
    targetClientId: target.clientId,
    requestedScopes: scopesToCheck,
  });

  if (!guard.allowed) {
    return { ok: false, statusCode: guard.statusCode, error: guard.reason || 'Forbidden' };
  }

  const beforeSnapshot = {
    name: target.name,
    enabled: target.enabled,
    scopes: safeJsonParse<string[]>(target.scopes, []),
    effectiveCapabilities: resolveEffectiveCapabilities(safeJsonParse<string[]>(target.scopes, [])),
    allowedPageIds: safeJsonParse<string[]>(target.allowedPageIds, ['*']),
    allowedChannels: safeJsonParse<string[]>(target.allowedChannelsJson, ['*']),
    maxWritesPerHour: target.maxWritesPerHour,
    requireApprovalForDestructive: target.requireApprovalForDestructive,
  };

  const updated = await prisma.oAuthClient.update({
    where: { id: target.id },
    data: {
      ...(patch.name !== undefined ? { name: patch.name.trim().slice(0, 80) } : {}),
      ...(patch.enabled !== undefined ? { enabled: patch.enabled } : {}),
      ...(nextScopes !== undefined ? { scopes: JSON.stringify(nextScopes) } : {}),
      ...(patch.allowedPageIds !== undefined
        ? { allowedPageIds: JSON.stringify(patch.allowedPageIds.length > 0 ? patch.allowedPageIds : ['*']) }
        : {}),
      ...(patch.allowedChannels !== undefined
        ? { allowedChannelsJson: JSON.stringify(patch.allowedChannels.length > 0 ? patch.allowedChannels : ['*']) }
        : {}),
      ...(patch.maxWritesPerHour !== undefined
        ? { maxWritesPerHour: Math.max(1, Math.min(5000, Math.round(patch.maxWritesPerHour))) }
        : {}),
      ...(patch.requireApprovalForDestructive !== undefined
        ? { requireApprovalForDestructive: patch.requireApprovalForDestructive }
        : {}),
    },
    include: {
      tokens: {
        where: { revoked: false, expiresAt: { gt: new Date() } },
        select: { id: true },
      },
    },
  });

  // Immediately propagate scope updates to active Bearer tokens for this client so revocations and grants apply instantly
  if (nextScopes !== undefined) {
    await prisma.oAuthToken.updateMany({
      where: { clientId: updated.clientId, revoked: false },
      data: { scopes: JSON.stringify(nextScopes) },
    });
  }

  const formatted = formatPermissionActor(updated);
  const afterSnapshot = {
    name: formatted.name,
    enabled: formatted.enabled,
    scopes: formatted.scopes,
    effectiveCapabilities: formatted.effectiveCapabilities,
    allowedPageIds: formatted.allowedPageIds,
    allowedChannels: formatted.allowedChannels,
    maxWritesPerHour: formatted.maxWritesPerHour,
    requireApprovalForDestructive: formatted.requireApprovalForDestructive,
  };

  let receipt: DelegationReceiptRecord | undefined;
  if (!caller.isDirectHumanAdmin) {
    receipt = await createDelegationReceipt(prisma, {
      actorId: caller.clientId,
      actorName: caller.name,
      toolName: 'update_mcp_client_permissions',
      requiredScope: 'keys:write',
      summary: `Updated permissions for ${formatted.name} (${formatted.effectiveCapabilities.length} capabilities, ${formatted.maxWritesPerHour}/hr cap, ${formatted.enabled ? 'enabled' : 'paused'})`,
      targetType: 'key_update',
      targetId: formatted.id,
      beforeSnapshot,
      afterSnapshot,
    });
  }

  return { ok: true, actor: formatted, receipt };
}

// ---------------------------------------------------------------------------
// 2. Per-Project Rule Overrides (Layered Over Global Compactor & Clerk Defaults)
// ---------------------------------------------------------------------------

async function formatProjectOverride(
  prisma: PrismaClient,
  row: {
    id: string;
    projectId: string;
    projectTitle: string;
    autoEnabled: boolean | null;
    maxPageChars: number | null;
    targetDigestChars: number | null;
    staleDays: number | null;
    editCooldownMinutes: number | null;
    retirementWaitHours: number | null;
    activeCap: number | null;
    maxDetailsChars: number | null;
    ownerPageStateMaxChars: number | null;
    ownerPageBodyMaxChars: number | null;
    queueMaxChars: number | null;
    requireApprovalForRetirement: boolean | null;
    protectedPatternsJson: string | null;
    updatedAt: Date;
    createdAt: Date;
  }
): Promise<ProjectPolicyOverrideRecord> {
  const [globalCompaction, globalClerk] = await Promise.all([
    getOrCreateCompactionPolicy(prisma, 'default'),
    getClerkPolicy(prisma),
  ]);
  const protectedPatterns =
    row.protectedPatternsJson !== null
      ? safeJsonParse<string[]>(row.protectedPatternsJson, [])
      : null;

  const resolved = resolveEffectiveProjectPolicy(globalCompaction, globalClerk, {
    projectId: row.projectId,
    projectTitle: row.projectTitle,
    autoEnabled: row.autoEnabled,
    maxPageChars: row.maxPageChars,
    targetDigestChars: row.targetDigestChars,
    staleDays: row.staleDays,
    editCooldownMinutes: row.editCooldownMinutes,
    retirementWaitHours: row.retirementWaitHours,
    activeCap: row.activeCap,
    maxDetailsChars: row.maxDetailsChars,
    ownerPageStateMaxChars: row.ownerPageStateMaxChars,
    ownerPageBodyMaxChars: row.ownerPageBodyMaxChars,
    queueMaxChars: row.queueMaxChars,
    requireApprovalForRetirement: row.requireApprovalForRetirement,
    protectedPatterns,
  });

  return {
    id: row.id,
    projectId: row.projectId,
    projectTitle: row.projectTitle,
    autoEnabled: row.autoEnabled,
    maxPageChars: row.maxPageChars,
    targetDigestChars: row.targetDigestChars,
    staleDays: row.staleDays,
    editCooldownMinutes: row.editCooldownMinutes,
    retirementWaitHours: row.retirementWaitHours,
    activeCap: row.activeCap,
    maxDetailsChars: row.maxDetailsChars,
    ownerPageStateMaxChars: row.ownerPageStateMaxChars,
    ownerPageBodyMaxChars: row.ownerPageBodyMaxChars,
    queueMaxChars: row.queueMaxChars,
    requireApprovalForRetirement: row.requireApprovalForRetirement,
    protectedPatterns,
    overriddenFields: resolved.overriddenFields,
    effective: {
      autoEnabled: resolved.autoEnabled,
      maxPageChars: resolved.maxPageChars,
      targetDigestChars: resolved.targetDigestChars,
      staleDays: resolved.staleDays,
      editCooldownMinutes: resolved.editCooldownMinutes,
      retirementWaitHours: resolved.retirementWaitHours,
      activeCap: resolved.activeCap,
      maxDetailsChars: resolved.maxDetailsChars,
      ownerPageStateMaxChars: resolved.ownerPageStateMaxChars,
      ownerPageBodyMaxChars: resolved.ownerPageBodyMaxChars,
      queueMaxChars: resolved.queueMaxChars,
      requireApprovalForRetirement: resolved.requireApprovalForRetirement,
      protectedPatterns: resolved.protectedPatterns,
    },
    updatedAt: row.updatedAt.toISOString(),
    createdAt: row.createdAt.toISOString(),
  };
}

export async function listProjectPolicyOverrides(
  prisma: PrismaClient
): Promise<ProjectPolicyOverrideRecord[]> {
  const rows = await prisma.projectPolicyOverride.findMany({
    where: { workspaceId: 'default' },
    orderBy: { updatedAt: 'desc' },
  });
  return Promise.all(rows.map((r) => formatProjectOverride(prisma, r)));
}

export interface ProjectPolicyOverridePatch {
  projectTitle?: string;
  autoEnabled?: boolean | null;
  maxPageChars?: number | null;
  targetDigestChars?: number | null;
  staleDays?: number | null;
  editCooldownMinutes?: number | null;
  retirementWaitHours?: number | null;
  activeCap?: number | null;
  maxDetailsChars?: number | null;
  ownerPageStateMaxChars?: number | null;
  ownerPageBodyMaxChars?: number | null;
  queueMaxChars?: number | null;
  requireApprovalForRetirement?: boolean | null;
  protectedPatterns?: string[] | null;
}

export async function upsertProjectPolicyOverride(
  prisma: PrismaClient,
  projectId: string,
  patch: ProjectPolicyOverridePatch,
  actor?: { id: string; name: string; recordReceipt?: boolean }
): Promise<{ override: ProjectPolicyOverrideRecord; receipt?: DelegationReceiptRecord }> {
  const cleanProjectId = projectId.trim().slice(0, 128);
  const existing = await prisma.projectPolicyOverride.findUnique({
    where: { projectId: cleanProjectId },
  });

  // Resolve project title automatically from AgentDocumentIndex if not explicitly provided
  let resolvedTitle = patch.projectTitle?.trim() || existing?.projectTitle || '';
  if (!resolvedTitle) {
    const doc = await prisma.agentDocumentIndex.findUnique({ where: { id: cleanProjectId } });
    resolvedTitle = doc?.title || cleanProjectId;
  }

  const beforeSnapshot = existing
    ? {
        existed: true,
        projectId: existing.projectId,
        projectTitle: existing.projectTitle,
        autoEnabled: existing.autoEnabled,
        maxPageChars: existing.maxPageChars,
        targetDigestChars: existing.targetDigestChars,
        staleDays: existing.staleDays,
        editCooldownMinutes: existing.editCooldownMinutes,
        retirementWaitHours: existing.retirementWaitHours,
        activeCap: existing.activeCap,
        maxDetailsChars: existing.maxDetailsChars,
        ownerPageStateMaxChars: existing.ownerPageStateMaxChars,
        ownerPageBodyMaxChars: existing.ownerPageBodyMaxChars,
        queueMaxChars: existing.queueMaxChars,
        requireApprovalForRetirement: existing.requireApprovalForRetirement,
        protectedPatternsJson: existing.protectedPatternsJson,
      }
    : { existed: false, projectId: cleanProjectId };

  const dataPatch: Record<string, unknown> = {
    projectTitle: resolvedTitle,
  };
  if (patch.autoEnabled !== undefined) dataPatch.autoEnabled = patch.autoEnabled;
  if (patch.maxPageChars !== undefined) dataPatch.maxPageChars = patch.maxPageChars;
  if (patch.targetDigestChars !== undefined) dataPatch.targetDigestChars = patch.targetDigestChars;
  if (patch.staleDays !== undefined) dataPatch.staleDays = patch.staleDays;
  if (patch.editCooldownMinutes !== undefined)
    dataPatch.editCooldownMinutes = patch.editCooldownMinutes;
  if (patch.retirementWaitHours !== undefined)
    dataPatch.retirementWaitHours = patch.retirementWaitHours;
  if (patch.activeCap !== undefined) dataPatch.activeCap = patch.activeCap;
  if (patch.maxDetailsChars !== undefined) dataPatch.maxDetailsChars = patch.maxDetailsChars;
  if (patch.ownerPageStateMaxChars !== undefined)
    dataPatch.ownerPageStateMaxChars = patch.ownerPageStateMaxChars;
  if (patch.ownerPageBodyMaxChars !== undefined)
    dataPatch.ownerPageBodyMaxChars = patch.ownerPageBodyMaxChars;
  if (patch.queueMaxChars !== undefined) dataPatch.queueMaxChars = patch.queueMaxChars;
  if (patch.requireApprovalForRetirement !== undefined)
    dataPatch.requireApprovalForRetirement = patch.requireApprovalForRetirement;
  if (patch.protectedPatterns !== undefined) {
    dataPatch.protectedPatternsJson =
      patch.protectedPatterns === null ? null : JSON.stringify(patch.protectedPatterns);
  }

  const saved = existing
    ? await prisma.projectPolicyOverride.update({
        where: { projectId: cleanProjectId },
        data: dataPatch,
      })
    : await prisma.projectPolicyOverride.create({
        data: {
          workspaceId: 'default',
          projectId: cleanProjectId,
          projectTitle: resolvedTitle,
          autoEnabled: patch.autoEnabled ?? null,
          maxPageChars: patch.maxPageChars ?? null,
          targetDigestChars: patch.targetDigestChars ?? null,
          staleDays: patch.staleDays ?? null,
          editCooldownMinutes: patch.editCooldownMinutes ?? null,
          retirementWaitHours: patch.retirementWaitHours ?? null,
          activeCap: patch.activeCap ?? null,
          maxDetailsChars: patch.maxDetailsChars ?? null,
          ownerPageStateMaxChars: patch.ownerPageStateMaxChars ?? null,
          ownerPageBodyMaxChars: patch.ownerPageBodyMaxChars ?? null,
          queueMaxChars: patch.queueMaxChars ?? null,
          requireApprovalForRetirement: patch.requireApprovalForRetirement ?? null,
          protectedPatternsJson:
            patch.protectedPatterns !== undefined && patch.protectedPatterns !== null
              ? JSON.stringify(patch.protectedPatterns)
              : null,
        },
      });

  const formatted = await formatProjectOverride(prisma, saved);

  let receipt: DelegationReceiptRecord | undefined;
  if (actor?.recordReceipt) {
    receipt = await createDelegationReceipt(prisma, {
      actorId: actor.id,
      actorName: actor.name,
      toolName: 'upsert_project_policy_override',
      requiredScope: 'policy:write',
      summary: `Set per-project rule override for "${formatted.projectTitle}" (${formatted.overriddenFields.join(', ') || 'defaults'})`,
      targetType: 'project_policy_override',
      targetId: formatted.projectId,
      beforeSnapshot,
      afterSnapshot: {
        existed: true,
        projectId: formatted.projectId,
        projectTitle: formatted.projectTitle,
        overriddenFields: formatted.overriddenFields,
        effective: formatted.effective,
      },
    });
  }

  return { override: formatted, receipt };
}

export async function deleteProjectPolicyOverride(
  prisma: PrismaClient,
  projectId: string,
  actor?: { id: string; name: string; recordReceipt?: boolean }
): Promise<{ deleted: boolean; receipt?: DelegationReceiptRecord }> {
  const existing = await prisma.projectPolicyOverride.findUnique({
    where: { projectId },
  });
  if (!existing) return { deleted: false };

  const beforeSnapshot = {
    existed: true,
    projectId: existing.projectId,
    projectTitle: existing.projectTitle,
    autoEnabled: existing.autoEnabled,
    maxPageChars: existing.maxPageChars,
    targetDigestChars: existing.targetDigestChars,
    staleDays: existing.staleDays,
    editCooldownMinutes: existing.editCooldownMinutes,
    retirementWaitHours: existing.retirementWaitHours,
    activeCap: existing.activeCap,
    maxDetailsChars: existing.maxDetailsChars,
    ownerPageStateMaxChars: existing.ownerPageStateMaxChars,
    ownerPageBodyMaxChars: existing.ownerPageBodyMaxChars,
    queueMaxChars: existing.queueMaxChars,
    requireApprovalForRetirement: existing.requireApprovalForRetirement,
    protectedPatternsJson: existing.protectedPatternsJson,
  };

  await prisma.projectPolicyOverride.delete({ where: { projectId } });

  let receipt: DelegationReceiptRecord | undefined;
  if (actor?.recordReceipt) {
    receipt = await createDelegationReceipt(prisma, {
      actorId: actor.id,
      actorName: actor.name,
      toolName: 'delete_project_policy_override',
      requiredScope: 'policy:write',
      summary: `Cleared per-project override for "${existing.projectTitle || projectId}" (reverted to global defaults)`,
      targetType: 'project_policy_override',
      targetId: projectId,
      beforeSnapshot,
      afterSnapshot: { existed: false, projectId },
    });
  }

  return { deleted: true, receipt };
}

// ---------------------------------------------------------------------------
// 3. Delegation Receipts & Atomic 1-Click Undo
// ---------------------------------------------------------------------------

function formatReceipt(
  r: {
    id: string;
    actorId: string;
    actorName: string;
    toolName: string;
    requiredScope: string;
    summary: string;
    targetType: string;
    targetId: string;
    beforeSnapshotJson: string;
    afterSnapshotJson: string;
    undoneAt: Date | null;
    undoneBy: string | null;
    createdAt: Date;
  },
  oneTimeAccessToken?: string | null
): DelegationReceiptRecord {
  return {
    id: r.id,
    actorId: r.actorId,
    actorName: r.actorName,
    toolName: r.toolName,
    requiredScope: r.requiredScope,
    summary: r.summary,
    targetType: r.targetType as DelegationReceiptRecord['targetType'],
    targetId: r.targetId,
    beforeSnapshot: safeJsonParse<Record<string, unknown>>(r.beforeSnapshotJson, {}),
    afterSnapshot: safeJsonParse<Record<string, unknown>>(r.afterSnapshotJson, {}),
    undoneAt: r.undoneAt ? r.undoneAt.toISOString() : null,
    undoneBy: r.undoneBy,
    createdAt: r.createdAt.toISOString(),
    ...(oneTimeAccessToken ? { oneTimeAccessToken } : {}),
  };
}

export async function createDelegationReceipt(
  prisma: PrismaClient,
  input: {
    actorId: string;
    actorName: string;
    toolName: string;
    requiredScope: string;
    summary: string;
    targetType: DelegationReceiptRecord['targetType'];
    targetId: string;
    beforeSnapshot: Record<string, unknown>;
    afterSnapshot: Record<string, unknown>;
    oneTimeAccessToken?: string | null;
  }
): Promise<DelegationReceiptRecord> {
  const row = await prisma.delegationReceipt.create({
    data: {
      workspaceId: 'default',
      actorId: input.actorId,
      actorName: input.actorName,
      toolName: input.toolName,
      requiredScope: input.requiredScope,
      summary: input.summary.slice(0, 400),
      targetType: input.targetType,
      targetId: input.targetId,
      beforeSnapshotJson: JSON.stringify(input.beforeSnapshot),
      afterSnapshotJson: JSON.stringify(input.afterSnapshot),
    },
  });
  return formatReceipt(row, input.oneTimeAccessToken);
}

export async function listDelegationReceipts(
  prisma: PrismaClient,
  limit = 40
): Promise<DelegationReceiptRecord[]> {
  const rows = await prisma.delegationReceipt.findMany({
    where: { workspaceId: 'default' },
    orderBy: { createdAt: 'desc' },
    take: Math.max(1, Math.min(100, limit)),
  });
  return rows.map((r) => formatReceipt(r));
}

export async function undoDelegationReceipt(
  prisma: PrismaClient,
  receiptId: string,
  undoneBy = 'workspace-owner',
  onBoardEvent?: (payload: Record<string, unknown>) => void
): Promise<
  | { ok: true; receipt: DelegationReceiptRecord; restoredSummary: string }
  | { ok: false; statusCode: number; error: string }
> {
  const row = await prisma.delegationReceipt.findUnique({ where: { id: receiptId } });
  if (!row) {
    return { ok: false, statusCode: 404, error: `Delegation receipt '${receiptId}' not found.` };
  }
  if (row.undoneAt) {
    return { ok: false, statusCode: 409, error: 'This delegation change has already been undone.' };
  }

  const before = safeJsonParse<Record<string, unknown>>(row.beforeSnapshotJson, {});
  const after = safeJsonParse<Record<string, unknown>>(row.afterSnapshotJson, {});
  let restoredSummary = '';

  switch (row.targetType) {
    case 'policy_update': {
      const priorCompaction = before.compaction as Record<string, unknown> | undefined;
      const priorClerk = before.clerk as Record<string, unknown> | undefined;
      if (priorCompaction) {
        await updateCompactionPolicy(
          prisma,
          {
            autoEnabled: Boolean(priorCompaction.autoEnabled),
            maxPageChars: Number(priorCompaction.maxPageChars),
            targetDigestChars: Number(priorCompaction.targetDigestChars),
            staleDays: Number(priorCompaction.staleDays),
            editCooldownMinutes: Number(priorCompaction.editCooldownMinutes),
            autoArchiveFinished: Boolean(priorCompaction.autoArchiveFinished),
            sweepCompletedTodos: Boolean(priorCompaction.sweepCompletedTodos),
            sweepIntervalMinutes: Number(priorCompaction.sweepIntervalMinutes),
            finishedKeywords: Array.isArray(priorCompaction.finishedKeywords)
              ? (priorCompaction.finishedKeywords as string[])
              : undefined,
          },
          'default'
        );
      }
      if (priorClerk) {
        await updateClerkPolicy(prisma, {
          enabled: Boolean(priorClerk.enabled),
          activeCap: Number(priorClerk.activeCap),
          maxDetailsChars: Number(priorClerk.maxDetailsChars),
          retirementWaitHours: Number(priorClerk.retirementWaitHours),
          editCooldownMinutes: Number(priorClerk.editCooldownMinutes),
          maxCommentsBeforeRotation: Number(priorClerk.maxCommentsBeforeRotation),
          maxArchivesPerRun: Number(priorClerk.maxArchivesPerRun),
          ownerPageStateMaxChars: Number(priorClerk.ownerPageStateMaxChars),
          ownerPageBodyMaxChars: Number(priorClerk.ownerPageBodyMaxChars),
          queueMaxChars: Number(priorClerk.queueMaxChars),
          requireApprovalForRetirement: Boolean(priorClerk.requireApprovalForRetirement),
          protectedPatterns: Array.isArray(priorClerk.protectedPatterns)
            ? (priorClerk.protectedPatterns as string[])
            : undefined,
        });
      }
      restoredSummary = 'Restored prior global Compactor & Board Clerk policy settings.';
      break;
    }

    case 'project_policy_override': {
      const existed = Boolean(before.existed);
      if (!existed) {
        await prisma.projectPolicyOverride
          .delete({ where: { projectId: row.targetId } })
          .catch(() => null);
        restoredSummary = `Removed per-project policy override for '${row.targetId}'.`;
      } else {
        const priorData = {
          projectTitle: String(before.projectTitle || row.targetId),
          autoEnabled: (before.autoEnabled as boolean | null | undefined) ?? null,
          maxPageChars: (before.maxPageChars as number | null | undefined) ?? null,
          targetDigestChars: (before.targetDigestChars as number | null | undefined) ?? null,
          staleDays: (before.staleDays as number | null | undefined) ?? null,
          editCooldownMinutes: (before.editCooldownMinutes as number | null | undefined) ?? null,
          retirementWaitHours: (before.retirementWaitHours as number | null | undefined) ?? null,
          activeCap: (before.activeCap as number | null | undefined) ?? null,
          maxDetailsChars: (before.maxDetailsChars as number | null | undefined) ?? null,
          ownerPageStateMaxChars: (before.ownerPageStateMaxChars as number | null | undefined) ?? null,
          ownerPageBodyMaxChars: (before.ownerPageBodyMaxChars as number | null | undefined) ?? null,
          queueMaxChars: (before.queueMaxChars as number | null | undefined) ?? null,
          requireApprovalForRetirement:
            (before.requireApprovalForRetirement as boolean | null | undefined) ?? null,
          protectedPatternsJson: (before.protectedPatternsJson as string | null | undefined) ?? null,
        };
        const existsNow = await prisma.projectPolicyOverride.findUnique({
          where: { projectId: row.targetId },
        });
        if (existsNow) {
          await prisma.projectPolicyOverride.update({
            where: { projectId: row.targetId },
            data: priorData,
          });
        } else {
          await prisma.projectPolicyOverride.create({
            data: { workspaceId: 'default', projectId: row.targetId, ...priorData },
          });
        }
        restoredSummary = `Restored prior per-project override for '${priorData.projectTitle}'.`;
      }
      break;
    }

    case 'key_create': {
      const client = await prisma.oAuthClient.findUnique({ where: { id: row.targetId } });
      if (client && client.clientId !== IN_APP_COPILOT_CLIENT_ID) {
        await prisma.oAuthToken.updateMany({
          where: { clientId: client.clientId },
          data: { revoked: true },
        });
        await prisma.oAuthClient.delete({ where: { id: client.id } }).catch(() => null);
      }
      restoredSummary = `Revoked and removed created MCP key '${String(after.name || row.targetId)}'.`;
      break;
    }

    case 'key_update': {
      const existing = await prisma.oAuthClient.findUnique({ where: { id: row.targetId } });
      if (!existing) {
        return { ok: false, statusCode: 404, error: 'Target MCP key no longer exists.' };
      }
      const priorScopes = Array.isArray(before.scopes) ? (before.scopes as string[]) : [];
      await prisma.oAuthClient.update({
        where: { id: existing.id },
        data: {
          enabled: typeof before.enabled === 'boolean' ? before.enabled : existing.enabled,
          scopes: JSON.stringify(priorScopes),
          allowedPageIds: JSON.stringify(
            Array.isArray(before.allowedPageIds) ? before.allowedPageIds : ['*']
          ),
          allowedChannelsJson: JSON.stringify(
            Array.isArray(before.allowedChannels) ? before.allowedChannels : ['*']
          ),
          maxWritesPerHour:
            typeof before.maxWritesPerHour === 'number'
              ? before.maxWritesPerHour
              : existing.maxWritesPerHour,
          requireApprovalForDestructive:
            typeof before.requireApprovalForDestructive === 'boolean'
              ? before.requireApprovalForDestructive
              : existing.requireApprovalForDestructive,
        },
      });
      await prisma.oAuthToken.updateMany({
        where: { clientId: existing.clientId, revoked: false },
        data: { scopes: JSON.stringify(priorScopes) },
      });
      restoredSummary = `Restored prior permissions for '${existing.name}'.`;
      break;
    }

    case 'thread_create': {
      await prisma.agentThread.delete({ where: { id: row.targetId } }).catch(() => null);
      onBoardEvent?.({ type: 'thread_deleted', threadId: row.targetId });
      restoredSummary = `Deleted newly created Agent Board thread '${String(after.title || row.targetId)}'.`;
      break;
    }

    case 'thread_update': {
      const existing = await prisma.agentThread.findUnique({ where: { id: row.targetId } });
      if (!existing) {
        return { ok: false, statusCode: 404, error: 'Target Agent Board thread no longer exists.' };
      }
      await prisma.agentThread.update({
        where: { id: existing.id },
        data: {
          title: typeof before.title === 'string' ? before.title : existing.title,
          status: typeof before.status === 'string' ? before.status : existing.status,
          priority: typeof before.priority === 'string' ? before.priority : existing.priority,
          toAgent: typeof before.toAgent === 'string' ? before.toAgent : existing.toAgent,
          claimedBy: before.claimedBy !== undefined ? (before.claimedBy as string | null) : existing.claimedBy,
          awaitingActor:
            typeof before.awaitingActor === 'string' ? before.awaitingActor : existing.awaitingActor,
          verdict: typeof before.verdict === 'string' ? before.verdict : existing.verdict,
          summary: before.summary !== undefined ? (before.summary as string | null) : existing.summary,
          isProtected:
            typeof before.isProtected === 'boolean' ? before.isProtected : existing.isProtected,
          lastCommitSha:
            before.lastCommitSha !== undefined
              ? (before.lastCommitSha as string | null)
              : existing.lastCommitSha,
          archivedAt:
            before.archivedAt === null
              ? null
              : typeof before.archivedAt === 'string'
                ? new Date(before.archivedAt)
                : existing.archivedAt,
        },
      });
      onBoardEvent?.({ type: 'thread_updated', threadId: existing.id });
      restoredSummary = `Restored prior state of Agent Board thread '${existing.title}'.`;
      break;
    }

    case 'clerk_retire_batch': {
      const threads = Array.isArray(before.threads)
        ? (before.threads as Array<{ id: string; archivedAt: string | null; status: string }>)
        : [];
      for (const t of threads) {
        await prisma.agentThread
          .update({
            where: { id: t.id },
            data: {
              archivedAt: t.archivedAt ? new Date(t.archivedAt) : null,
              status: t.status || 'resolved',
            },
          })
          .catch(() => null);
      }
      onBoardEvent?.({ type: 'clerk_batch_undone', threadIds: threads.map((t) => t.id) });
      restoredSummary = `Unarchived ${threads.length} retired thread(s) back onto the Agent Board.`;
      break;
    }

    case 'page_compact': {
      const archiveId = typeof after.archiveId === 'string' ? after.archiveId : '';
      if (!archiveId) {
        return { ok: false, statusCode: 400, error: 'Missing Cold Archive ID to undo compaction.' };
      }
      const restored = await restoreColdArchiveSnapshotAtomic(
        prisma,
        { archiveId, actorName: undoneBy },
        onBoardEvent
      );
      if (!restored.ok) {
        return { ok: false, statusCode: restored.status, error: restored.error };
      }
      restoredSummary = `Restored compacted page from Cold Archive snapshot ${archiveId}.`;
      break;
    }

    case 'guardrail_rule': {
      const existed = Boolean(before.existed);
      const priorRule = before.rule as Record<string, unknown> | undefined;
      if (!existed) {
        await prisma.enforcementRule.delete({ where: { id: row.targetId } }).catch(() => null);
        restoredSummary = `Removed newly created enforcement rule '${String(after.name || row.targetId)}'.`;
      } else if (priorRule) {
        const existsNow = await prisma.enforcementRule.findUnique({ where: { id: row.targetId } });
        const payload = {
          projectId: String(priorRule.projectId || 'global'),
          name: String(priorRule.name || 'Restored Rule'),
          description: String(priorRule.description || ''),
          ruleType: String(priorRule.ruleType || 'require_fields'),
          enforcementPlane: String(priorRule.enforcementPlane || 'both'),
          targetActionsJson: JSON.stringify(
            Array.isArray(priorRule.targetActions) ? priorRule.targetActions : ['*']
          ),
          configJson: JSON.stringify(
            priorRule.config && typeof priorRule.config === 'object' ? priorRule.config : {}
          ),
          severity: String(priorRule.severity || 'block'),
          enabled: typeof priorRule.enabled === 'boolean' ? priorRule.enabled : true,
          createdBy: String(priorRule.createdBy || 'Workspace Owner'),
        };
        if (existsNow) {
          await prisma.enforcementRule.update({ where: { id: row.targetId }, data: payload });
        } else {
          await prisma.enforcementRule.create({
            data: { id: row.targetId, workspaceId: 'default', ...payload },
          });
        }
        restoredSummary = `Restored prior enforcement rule '${payload.name}'.`;
      }
      break;
    }

    case 'guardrail_incident': {
      const existed = Boolean(before.existed);
      const priorIncident = before.incident as Record<string, unknown> | undefined;
      if (!existed) {
        await prisma.guardrailIncident.delete({ where: { id: row.targetId } }).catch(() => null);
        restoredSummary = `Removed newly logged guardrail incident '${String(after.code || row.targetId)}'.`;
      } else if (priorIncident) {
        await prisma.guardrailIncident
          .update({
            where: { id: row.targetId },
            data: {
              projectId: String(priorIncident.projectId || 'global'),
              title: String(priorIncident.title || ''),
              summary: String(priorIncident.summary || ''),
              causedBy: String(priorIncident.causedBy || 'Process'),
              raisedBy: String(priorIncident.raisedBy || 'Workspace Owner'),
              evidence: String(priorIncident.evidence || ''),
              impact: String(priorIncident.impact || ''),
              counterpartyResponse: String(priorIncident.counterpartyResponse || ''),
              agreedRule: String(priorIncident.agreedRule || ''),
              enforcementMode: String(priorIncident.enforcementMode || 'unassigned'),
              linkedRuleId: (priorIncident.linkedRuleId as string | null) ?? null,
              status: String(priorIncident.status || 'open'),
            },
          })
          .catch(() => null);
        restoredSummary = `Restored prior state of incident '${String(priorIncident.code || row.targetId)}'.`;
      }
      break;
    }

    case 'resource_lock': {
      const existed = Boolean(before.existed);
      const priorLock = before.lock as Record<string, unknown> | undefined;
      if (!existed) {
        await prisma.resourceLock.delete({ where: { id: row.targetId } }).catch(() => null);
        restoredSummary = `Released acquired resource lock '${String(after.lockKey || row.targetId)}'.`;
      } else if (priorLock) {
        const projectId = String(priorLock.projectId || 'global');
        const lockKey = String(priorLock.lockKey || '');
        if (lockKey) {
          await prisma.resourceLock.upsert({
            where: {
              workspaceId_projectId_lockKey: {
                workspaceId: 'default',
                projectId,
                lockKey,
              },
            },
            update: {
              holderActor: String(priorLock.holderActor || 'Workspace Owner'),
              purpose: String(priorLock.purpose || ''),
              leaseToken: String(priorLock.leaseToken || `lease_restored_${Date.now()}`),
              expiresAt: new Date(
                String(priorLock.expiresAt || new Date(Date.now() + 30 * 60_000).toISOString())
              ),
            },
            create: {
              workspaceId: 'default',
              projectId,
              lockKey,
              holderActor: String(priorLock.holderActor || 'Workspace Owner'),
              purpose: String(priorLock.purpose || ''),
              leaseToken: String(priorLock.leaseToken || `lease_restored_${Date.now()}`),
              expiresAt: new Date(
                String(priorLock.expiresAt || new Date(Date.now() + 30 * 60_000).toISOString())
              ),
            },
          });
        }
        restoredSummary = `Restored prior lease state for lock '${lockKey}'.`;
      }
      break;
    }

    case 'github_connector': {
      const existed = Boolean(before.existed);
      const prior = before.connector as Record<string, unknown> | undefined;
      if (!existed) {
        await prisma.gitHubRepoConnector.delete({ where: { id: row.targetId } }).catch(() => null);
        restoredSummary = `Removed GitHub auto-mirror connector '${String(after.repoFullName || row.targetId)}'.`;
      } else if (prior) {
        await prisma.gitHubRepoConnector.update({
          where: { id: row.targetId },
          data: {
            branch: String(prior.branch || 'main'),
            direction: String(prior.direction || 'github_to_folio'),
            docsPath: String(prior.docsPath || 'docs'),
            syncIssues: prior.syncIssues !== false,
            syncPullRequests: prior.syncPullRequests !== false,
            syncMarkdownDocs: prior.syncMarkdownDocs !== false,
            syncReleases: prior.syncReleases !== false,
            mirrorToNotionPages: prior.mirrorToNotionPages !== false,
            autoSyncEnabled: prior.autoSyncEnabled !== false,
            autoSyncIntervalMinutes: Number(prior.autoSyncIntervalMinutes ?? 5),
            enabled: prior.enabled !== false,
          },
        });
        restoredSummary = `Restored prior settings for GitHub connector '${String(prior.owner || '')}/${String(prior.repo || '')}'.`;
      }
      break;
    }

    case 'self_hosted_runner': {
      const existed = Boolean(before.existed);
      const prior = before.runner as Record<string, unknown> | undefined;
      if (!existed) {
        await prisma.selfHostedRunnerProfile.delete({ where: { id: row.targetId } }).catch(() => null);
        restoredSummary = `Removed self-hosted runner profile '${String(after.name || row.targetId)}'.`;
      } else if (prior) {
        await upsertSelfHostedRunnerProfile(prisma, {
          id: row.targetId,
          name: String(prior.name || 'Restored Runner'),
          hostKind: (prior.hostKind as 'mini_pc' | 'desktop' | 'hetzner_vps' | 'other') || 'mini_pc',
          os: (prior.os as 'linux' | 'windows' | 'macos') || 'linux',
          arch: (prior.arch as 'x64' | 'arm64') || 'x64',
          ramGb: Number(prior.ramGb || 16),
          cpuCores: Number(prior.cpuCores || 4),
          hasGpu: Boolean(prior.hasGpu),
          sharedWithProductionApp: Boolean(prior.sharedWithProductionApp),
          isolationMode:
            (prior.isolationMode as 'dedicated_host' | 'isolated_vm' | 'isolated_container' | 'shared_host') ||
            'dedicated_host',
          repoAllowlist: Array.isArray(prior.repoAllowlist) ? (prior.repoAllowlist as string[]) : ['*'],
          labels: Array.isArray(prior.labels) ? (prior.labels as string[]) : undefined,
          status: (prior.status as 'online' | 'offline' | 'busy' | 'paused') || 'online',
          maxConcurrentJobs: Number(prior.maxConcurrentJobs || 1),
          notes: String(prior.notes || ''),
        });
        restoredSummary = `Restored prior runner configuration for '${String(prior.name || row.targetId)}'.`;
      }
      break;
    }

    default:
      return { ok: false, statusCode: 400, error: `Undo is not supported for '${row.targetType}'.` };
  }

  const updated = await prisma.delegationReceipt.update({
    where: { id: receiptId },
    data: { undoneAt: new Date(), undoneBy },
  });

  return { ok: true, receipt: formatReceipt(updated), restoredSummary };
}

// ---------------------------------------------------------------------------
// 4. Unified Delegated Tool Executor (Shared by In-App Model & External MCP Keys)
// ---------------------------------------------------------------------------

export async function executeDelegatedTool(
  prisma: PrismaClient,
  input: {
    actor: DelegationActorContext;
    toolName: string;
    args: Record<string, unknown>;
    onBoardEvent?: (payload: Record<string, unknown>) => void;
  }
): Promise<DelegatedToolResult> {
  const { actor, toolName, args, onBoardEvent } = input;

  if (!actor.enabled) {
    return {
      ok: false,
      statusCode: 403,
      summary: `${actor.name} is currently paused in the Permission Matrix.`,
      error: `${actor.name} is disabled. Re-enable it in the Unified Permission Matrix.`,
    };
  }

  const requiredScope = getRequiredCapabilityForTool(toolName, args);
  if (requiredScope && !actor.isDirectHumanAdmin && !hasCapability(actor.scopes, requiredScope)) {
    return {
      ok: false,
      statusCode: 403,
      requiredScope,
      summary: `Blocked ${toolName}: missing '${requiredScope}' permission.`,
      error: `Forbidden: '${actor.name}' lacks the '${requiredScope}' capability for ${toolName}. Enable '${requiredScope}' in the Unified Permission Matrix.`,
    };
  }

  // ---- System 1: Compactor & Board Clerk ----
  if (toolName === 'get_workspace_policies') {
    const [compaction, clerk, projectOverrides] = await Promise.all([
      getOrCreateCompactionPolicy(prisma, 'default'),
      getClerkPolicy(prisma),
      listProjectPolicyOverrides(prisma),
    ]);
    return {
      ok: true,
      statusCode: 200,
      requiredScope: 'policy:read',
      summary: `Loaded global Compactor & Board Clerk policies plus ${projectOverrides.length} per-project override(s).`,
      data: { compaction, clerk, projectOverrides },
    };
  }

  if (toolName === 'update_workspace_policy') {
    const [beforeCompaction, beforeClerk] = await Promise.all([
      getOrCreateCompactionPolicy(prisma, 'default'),
      getClerkPolicy(prisma),
    ]);

    const compactionPatch: Record<string, unknown> = {};
    const clerkPatch: Record<string, unknown> = {};

    const num = (k: string, min: number, max: number) => {
      const v = args[k];
      if (typeof v === 'number' && Number.isFinite(v)) {
        return Math.max(min, Math.min(max, Math.round(v)));
      }
      return undefined;
    };

    if (typeof args.autoEnabled === 'boolean') compactionPatch.autoEnabled = args.autoEnabled;
    if (num('maxPageChars', 1500, 250000) !== undefined)
      compactionPatch.maxPageChars = num('maxPageChars', 1500, 250000);
    if (num('targetDigestChars', 400, 4000) !== undefined)
      compactionPatch.targetDigestChars = num('targetDigestChars', 400, 4000);
    if (num('staleDays', 1, 365) !== undefined) compactionPatch.staleDays = num('staleDays', 1, 365);
    if (num('editCooldownMinutes', 5, 240) !== undefined) {
      const v = num('editCooldownMinutes', 5, 240)!;
      compactionPatch.editCooldownMinutes = v;
      clerkPatch.editCooldownMinutes = v;
    }
    if (typeof args.autoArchiveFinished === 'boolean')
      compactionPatch.autoArchiveFinished = args.autoArchiveFinished;
    if (typeof args.sweepCompletedTodos === 'boolean')
      compactionPatch.sweepCompletedTodos = args.sweepCompletedTodos;
    if (num('sweepIntervalMinutes', 5, 1440) !== undefined)
      compactionPatch.sweepIntervalMinutes = num('sweepIntervalMinutes', 5, 1440);
    if (Array.isArray(args.finishedKeywords)) {
      compactionPatch.finishedKeywords = args.finishedKeywords
        .map((x) => String(x).trim())
        .filter(Boolean)
        .slice(0, 30);
    }

    if (typeof args.clerkEnabled === 'boolean') clerkPatch.enabled = args.clerkEnabled;
    if (num('activeCap', 1, 200) !== undefined) clerkPatch.activeCap = num('activeCap', 1, 200);
    if (num('maxDetailsChars', 100, 2000) !== undefined)
      clerkPatch.maxDetailsChars = num('maxDetailsChars', 100, 2000);
    if (num('retirementWaitHours', 1, 168) !== undefined)
      clerkPatch.retirementWaitHours = num('retirementWaitHours', 1, 168);
    if (num('maxCommentsBeforeRotation', 5, 200) !== undefined)
      clerkPatch.maxCommentsBeforeRotation = num('maxCommentsBeforeRotation', 5, 200);
    if (num('maxArchivesPerRun', 1, 25) !== undefined)
      clerkPatch.maxArchivesPerRun = num('maxArchivesPerRun', 1, 25);
    if (num('ownerPageStateMaxChars', 300, 10000) !== undefined)
      clerkPatch.ownerPageStateMaxChars = num('ownerPageStateMaxChars', 300, 10000);
    if (num('ownerPageBodyMaxChars', 5000, 200000) !== undefined)
      clerkPatch.ownerPageBodyMaxChars = num('ownerPageBodyMaxChars', 5000, 200000);
    if (num('queueMaxChars', 1000, 50000) !== undefined)
      clerkPatch.queueMaxChars = num('queueMaxChars', 1000, 50000);
    if (typeof args.requireApprovalForRetirement === 'boolean')
      clerkPatch.requireApprovalForRetirement = args.requireApprovalForRetirement;
    if (Array.isArray(args.protectedPatterns)) {
      clerkPatch.protectedPatterns = args.protectedPatterns
        .map((x) => String(x).trim())
        .filter(Boolean)
        .slice(0, 50);
    }

    const changedKeys = [...Object.keys(compactionPatch), ...Object.keys(clerkPatch)];
    if (changedKeys.length === 0) {
      return {
        ok: false,
        statusCode: 400,
        requiredScope: 'policy:write',
        summary: 'No valid policy fields were provided.',
        error: 'Provide at least one policy parameter to update.',
      };
    }

    const afterCompaction =
      Object.keys(compactionPatch).length > 0
        ? await updateCompactionPolicy(prisma, compactionPatch, 'default')
        : beforeCompaction;
    const afterClerk =
      Object.keys(clerkPatch).length > 0
        ? await updateClerkPolicy(prisma, clerkPatch)
        : beforeClerk;

    const changeParts: string[] = [];
    for (const k of Array.from(new Set(changedKeys))) {
      const nextVal =
        k in clerkPatch ? (clerkPatch as Record<string, unknown>)[k] : compactionPatch[k];
      changeParts.push(`${k}=${JSON.stringify(nextVal)}`);
    }

    const receipt = await createDelegationReceipt(prisma, {
      actorId: actor.clientId,
      actorName: actor.name,
      toolName,
      requiredScope: 'policy:write',
      summary: `Updated global workspace policy: ${changeParts.join(', ')}`,
      targetType: 'policy_update',
      targetId: 'default',
      beforeSnapshot: { compaction: beforeCompaction, clerk: beforeClerk },
      afterSnapshot: { compaction: afterCompaction, clerk: afterClerk },
    });

    return {
      ok: true,
      statusCode: 200,
      requiredScope: 'policy:write',
      summary: receipt.summary,
      data: { compaction: afterCompaction, clerk: afterClerk },
      receipt,
    };
  }

  if (toolName === 'run_board_clerk') {
    const mode = String(args.mode || 'dry_run') === 'execute' ? 'execute' : 'dry_run';
    const run = await runBoardClerk(prisma, {
      mode,
      triggeredBy: actor.name,
      onBoardEvent,
    });
    return {
      ok: true,
      statusCode: 200,
      requiredScope: mode === 'execute' ? 'clerk:run' : 'clerk:read',
      summary: run.summaryLine,
      data: { run },
    };
  }

  if (toolName === 'approve_clerk_retirement_batch') {
    const threadIds = Array.isArray(args.threadIds)
      ? args.threadIds.map((x) => String(x).trim()).filter(Boolean).slice(0, 25)
      : [];
    if (threadIds.length === 0) {
      return {
        ok: false,
        statusCode: 400,
        requiredScope: 'clerk:approve',
        summary: 'threadIds is required.',
        error: 'Provide at least one eligible threadId to retire.',
      };
    }

    const priorThreads = await prisma.agentThread.findMany({
      where: { id: { in: threadIds } },
      select: { id: true, title: true, status: true, archivedAt: true },
    });

    const result = await approveRetirementBatch(prisma, {
      threadIds,
      approvedBy: actor.name,
      onBoardEvent,
    });

    const retiredIds = new Set(result.retired.map((r) => r.threadId));
    let receipt: DelegationReceiptRecord | undefined;
    if (result.retired.length > 0) {
      receipt = await createDelegationReceipt(prisma, {
        actorId: actor.clientId,
        actorName: actor.name,
        toolName,
        requiredScope: 'clerk:approve',
        summary: `Retired ${result.retired.length} verified thread(s) into Cold Archive (${result.skipped.length} skipped)`,
        targetType: 'clerk_retire_batch',
        targetId: result.retired.map((r) => r.threadId).join(','),
        beforeSnapshot: {
          threads: priorThreads
            .filter((t) => retiredIds.has(t.id))
            .map((t) => ({
              id: t.id,
              title: t.title,
              status: t.status,
              archivedAt: t.archivedAt ? t.archivedAt.toISOString() : null,
            })),
        },
        afterSnapshot: { retired: result.retired, skipped: result.skipped },
      });
    }

    return {
      ok: true,
      statusCode: 200,
      requiredScope: 'clerk:approve',
      summary: `Board Clerk retirement batch: ${result.retired.length} retired, ${result.skipped.length} skipped.`,
      data: { result },
      receipt,
    };
  }

  if (toolName === 'compact_page_to_digest') {
    const pageId = String(args.pageId || '').trim();
    if (!pageId) {
      return {
        ok: false,
        statusCode: 400,
        requiredScope: 'compactor:run',
        summary: 'pageId is required.',
        error: 'Provide pageId to compact.',
      };
    }
    const compacted = await compactPageAtomic(
      prisma,
      {
        pageId,
        actorName: actor.name,
        compactionMode:
          args.compactionMode === 'strict_verbatim_state' || args.compactionMode === 'ai_digest'
            ? args.compactionMode
            : 'auto',
        forceManual: true,
        ignoreCooldown: Boolean(args.ignoreCooldown),
      },
      onBoardEvent
    );
    if (!compacted.ok) {
      return {
        ok: false,
        statusCode: compacted.status,
        requiredScope: 'compactor:run',
        summary: compacted.error,
        error: compacted.error,
      };
    }
    const receipt = await createDelegationReceipt(prisma, {
      actorId: actor.clientId,
      actorName: actor.name,
      toolName,
      requiredScope: 'compactor:run',
      summary: `Compacted "${compacted.title}" (${compacted.originalChars.toLocaleString()} -> ${compacted.digestChars.toLocaleString()} chars, archive ${compacted.archiveId})`,
      targetType: 'page_compact',
      targetId: pageId,
      beforeSnapshot: { pageId, originalChars: compacted.originalChars },
      afterSnapshot: {
        pageId,
        archiveId: compacted.archiveId,
        digestChars: compacted.digestChars,
      },
    });
    return {
      ok: true,
      statusCode: 200,
      requiredScope: 'compactor:run',
      summary: receipt.summary,
      data: { compacted },
      receipt,
    };
  }

  if (toolName === 'restore_compacted_page') {
    const archiveId = String(args.archiveId || '').trim();
    if (!archiveId) {
      return {
        ok: false,
        statusCode: 400,
        requiredScope: 'compactor:restore',
        summary: 'archiveId is required.',
        error: 'Provide archiveId to restore.',
      };
    }
    const restored = await restoreColdArchiveSnapshotAtomic(
      prisma,
      { archiveId, actorName: actor.name },
      onBoardEvent
    );
    if (!restored.ok) {
      return {
        ok: false,
        statusCode: restored.status,
        requiredScope: 'compactor:restore',
        summary: restored.error,
        error: restored.error,
      };
    }
    return {
      ok: true,
      statusCode: 200,
      requiredScope: 'compactor:restore',
      summary: `Restored page from Cold Archive ${archiveId}.`,
      data: { restored },
    };
  }

  // ---- System 2: Per-Project Rule Overrides ----
  if (toolName === 'list_project_policy_overrides') {
    const overrides = await listProjectPolicyOverrides(prisma);
    return {
      ok: true,
      statusCode: 200,
      requiredScope: 'policy:read',
      summary: `Found ${overrides.length} per-project rule override(s).`,
      data: { overrides },
    };
  }

  if (toolName === 'upsert_project_policy_override') {
    const projectId = String(args.projectId || '').trim();
    if (!projectId) {
      return {
        ok: false,
        statusCode: 400,
        requiredScope: 'policy:write',
        summary: 'projectId is required.',
        error: 'Provide projectId (e.g. page_proj_... or project slug) for the per-project override.',
      };
    }
    const patch: ProjectPolicyOverridePatch = {};
    if (typeof args.projectTitle === 'string') patch.projectTitle = args.projectTitle;
    if (typeof args.autoEnabled === 'boolean' || args.autoEnabled === null)
      patch.autoEnabled = args.autoEnabled;
    if (typeof args.maxPageChars === 'number' || args.maxPageChars === null)
      patch.maxPageChars = args.maxPageChars === null ? null : Math.round(args.maxPageChars);
    if (typeof args.targetDigestChars === 'number' || args.targetDigestChars === null)
      patch.targetDigestChars =
        args.targetDigestChars === null ? null : Math.round(args.targetDigestChars);
    if (typeof args.staleDays === 'number' || args.staleDays === null)
      patch.staleDays = args.staleDays === null ? null : Math.round(args.staleDays);
    if (typeof args.editCooldownMinutes === 'number' || args.editCooldownMinutes === null)
      patch.editCooldownMinutes =
        args.editCooldownMinutes === null ? null : Math.round(args.editCooldownMinutes);
    if (typeof args.retirementWaitHours === 'number' || args.retirementWaitHours === null)
      patch.retirementWaitHours =
        args.retirementWaitHours === null ? null : Math.round(args.retirementWaitHours);
    if (typeof args.activeCap === 'number' || args.activeCap === null)
      patch.activeCap = args.activeCap === null ? null : Math.round(args.activeCap);
    if (typeof args.maxDetailsChars === 'number' || args.maxDetailsChars === null)
      patch.maxDetailsChars =
        args.maxDetailsChars === null ? null : Math.round(args.maxDetailsChars);
    if (typeof args.ownerPageStateMaxChars === 'number' || args.ownerPageStateMaxChars === null)
      patch.ownerPageStateMaxChars =
        args.ownerPageStateMaxChars === null ? null : Math.round(args.ownerPageStateMaxChars);
    if (typeof args.ownerPageBodyMaxChars === 'number' || args.ownerPageBodyMaxChars === null)
      patch.ownerPageBodyMaxChars =
        args.ownerPageBodyMaxChars === null ? null : Math.round(args.ownerPageBodyMaxChars);
    if (typeof args.queueMaxChars === 'number' || args.queueMaxChars === null)
      patch.queueMaxChars = args.queueMaxChars === null ? null : Math.round(args.queueMaxChars);
    if (
      typeof args.requireApprovalForRetirement === 'boolean' ||
      args.requireApprovalForRetirement === null
    ) {
      patch.requireApprovalForRetirement = args.requireApprovalForRetirement;
    }
    if (Array.isArray(args.protectedPatterns)) {
      patch.protectedPatterns = args.protectedPatterns
        .map((x) => String(x).trim())
        .filter(Boolean)
        .slice(0, 50);
    } else if (args.protectedPatterns === null) {
      patch.protectedPatterns = null;
    }

    const { override, receipt } = await upsertProjectPolicyOverride(prisma, projectId, patch, {
      id: actor.clientId,
      name: actor.name,
      recordReceipt: true,
    });
    return {
      ok: true,
      statusCode: 200,
      requiredScope: 'policy:write',
      summary: receipt?.summary || `Saved per-project rule override for ${override.projectTitle}.`,
      data: { override },
      receipt,
    };
  }

  if (toolName === 'delete_project_policy_override') {
    const projectId = String(args.projectId || '').trim();
    if (!projectId) {
      return {
        ok: false,
        statusCode: 400,
        requiredScope: 'policy:write',
        summary: 'projectId is required.',
        error: 'Provide projectId to clear its per-project override.',
      };
    }
    const { deleted, receipt } = await deleteProjectPolicyOverride(prisma, projectId, {
      id: actor.clientId,
      name: actor.name,
      recordReceipt: true,
    });
    if (!deleted) {
      return {
        ok: false,
        statusCode: 404,
        requiredScope: 'policy:write',
        summary: `No override existed for project '${projectId}'.`,
        error: `No per-project override found for '${projectId}'.`,
      };
    }
    return {
      ok: true,
      statusCode: 200,
      requiredScope: 'policy:write',
      summary: receipt?.summary || `Cleared override for '${projectId}'.`,
      data: { deleted: true, projectId },
      receipt,
    };
  }

  // ---- System 3: MCP / API Keys & Scopes ----
  if (toolName === 'list_mcp_clients') {
    const actors = await listPermissionActors(prisma);
    return {
      ok: true,
      statusCode: 200,
      requiredScope: 'keys:read',
      summary: `Listed ${actors.length} agent permission profile(s) (including Folio In-App Model).`,
      data: { actors },
    };
  }

  if (toolName === 'create_mcp_client_key') {
    const name = String(args.name || '').trim().slice(0, 80);
    if (name.length < 2) {
      return {
        ok: false,
        statusCode: 400,
        requiredScope: 'keys:write',
        summary: 'Key name must be at least 2 characters.',
        error: 'Provide a descriptive name (at least 2 characters) for the new MCP key.',
      };
    }

    const allowedProviders = new Set(['gemini_antigravity', 'codex', 'chatgpt', 'claude', 'custom']);
    const rawProvider = String(args.providerType || 'custom').toLowerCase();
    const providerType = allowedProviders.has(rawProvider) ? rawProvider : 'custom';

    let requestedCapabilities: string[] = [];
    if (typeof args.presetId === 'string') {
      const preset = AGENT_PERMISSION_PRESETS.find((p) => p.id === args.presetId);
      if (preset) requestedCapabilities = [...preset.capabilities];
    }
    if (Array.isArray(args.scopes) && args.scopes.length > 0) {
      requestedCapabilities = args.scopes.map((s) => String(s).trim()).filter(Boolean);
    }
    if (requestedCapabilities.length === 0) {
      requestedCapabilities = ['pages:read', 'board:read'];
    }

    const normalizedScopes = normalizePersistedScopes(requestedCapabilities, {
      includeMcpExecute: true,
    });

    const guard = assertNoPrivilegeEscalation({
      callerClientId: actor.clientId,
      callerScopes: actor.scopes,
      callerIsDirectHumanAdmin: actor.isDirectHumanAdmin,
      targetClientId: '__new_key__',
      requestedScopes: normalizedScopes,
    });
    if (!guard.allowed) {
      return {
        ok: false,
        statusCode: guard.statusCode,
        requiredScope: 'keys:write',
        summary: guard.reason || 'Privilege escalation blocked.',
        error: guard.reason || 'Forbidden',
      };
    }

    const clientId = `folio_${providerType}_${crypto.randomBytes(8).toString('hex')}`;
    const clientSecret = generateSecureToken('fl_sec');
    const allowedPageIds =
      Array.isArray(args.allowedPageIds) && args.allowedPageIds.length > 0
        ? args.allowedPageIds.map((x) => String(x).trim()).filter(Boolean)
        : ['*'];
    const allowedChannels =
      Array.isArray(args.allowedChannels) && args.allowedChannels.length > 0
        ? args.allowedChannels.map((x) => String(x).trim()).filter(Boolean)
        : ['*'];
    const maxWritesPerHour =
      typeof args.maxWritesPerHour === 'number'
        ? Math.max(1, Math.min(5000, Math.round(args.maxWritesPerHour)))
        : 120;

    const created = await prisma.oAuthClient.create({
      data: {
        name,
        providerType,
        clientId,
        clientSecretHash: sha256Hex(clientSecret),
        redirectUris: '[]',
        scopes: JSON.stringify(normalizedScopes),
        allowedPageIds: JSON.stringify(allowedPageIds),
        allowedChannelsJson: JSON.stringify(allowedChannels),
        maxWritesPerHour,
        requireApprovalForDestructive:
          typeof args.requireApprovalForDestructive === 'boolean'
            ? args.requireApprovalForDestructive
            : true,
        enabled: true,
      },
    });

    const accessToken = generateSecureToken('fl_live');
    await prisma.oAuthToken.create({
      data: {
        clientId: created.clientId,
        tokenHash: sha256Hex(accessToken),
        tokenPrefix: accessToken.slice(0, 14),
        scopes: JSON.stringify(normalizedScopes),
        expiresAt: new Date(Date.now() + 90 * 24 * 60 * 60 * 1000),
      },
    });

    const effectiveCaps = resolveEffectiveCapabilities(normalizedScopes);
    const receipt = await createDelegationReceipt(prisma, {
      actorId: actor.clientId,
      actorName: actor.name,
      toolName,
      requiredScope: 'keys:write',
      summary: `Created MCP key "${created.name}" (${providerType}) with ${effectiveCaps.length} capability(ies), ${maxWritesPerHour}/hr limit`,
      targetType: 'key_create',
      targetId: created.id,
      beforeSnapshot: { existed: false },
      afterSnapshot: {
        id: created.id,
        clientId: created.clientId,
        name: created.name,
        providerType: created.providerType,
        effectiveCapabilities: effectiveCaps,
        allowedPageIds,
        maxWritesPerHour,
        tokenPrefix: accessToken.slice(0, 14),
      },
      oneTimeAccessToken: accessToken,
    });

    return {
      ok: true,
      statusCode: 201,
      requiredScope: 'keys:write',
      summary: receipt.summary,
      data: {
        client: formatPermissionActor({ ...created, tokens: [{ id: 'new' }] }),
        oneTimeAccessToken: accessToken,
        tokenPrefix: accessToken.slice(0, 14),
      },
      receipt,
    };
  }

  if (toolName === 'update_mcp_client_permissions' || toolName === 'manage_mcp_client_permissions') {
    const rawTarget = String(args.targetId || args.clientId || args.name || '').trim();
    if (!rawTarget) {
      return {
        ok: false,
        statusCode: 400,
        requiredScope: 'keys:write',
        summary: 'Target key id, clientId, or name is required.',
        error: 'Provide targetId, clientId, or name of the MCP key to modify.',
      };
    }

    // Resolve by id, clientId, or case-insensitive name match
    let matched = await prisma.oAuthClient.findFirst({
      where: { OR: [{ id: rawTarget }, { clientId: rawTarget }] },
    });
    if (!matched) {
      const all = await prisma.oAuthClient.findMany();
      const lower = rawTarget.toLowerCase();
      matched =
        all.find((c) => c.name.toLowerCase() === lower) ||
        all.find((c) => c.name.toLowerCase().includes(lower)) ||
        null;
    }
    if (!matched) {
      return {
        ok: false,
        statusCode: 404,
        requiredScope: 'keys:write',
        summary: `MCP key '${rawTarget}' not found.`,
        error: `No MCP key matching '${rawTarget}' was found.`,
      };
    }

    const patch: UpdateActorPermissionsInput = {};
    if (typeof args.enabled === 'boolean') patch.enabled = args.enabled;
    if (typeof args.presetId === 'string') patch.presetId = args.presetId as PermissionPresetId;
    if (Array.isArray(args.scopes)) {
      patch.scopes = args.scopes.map((s) => String(s).trim()).filter(Boolean);
    }
    if (Array.isArray(args.allowedPageIds)) {
      patch.allowedPageIds = args.allowedPageIds.map((s) => String(s).trim()).filter(Boolean);
    }
    if (Array.isArray(args.allowedChannels)) {
      patch.allowedChannels = args.allowedChannels.map((s) => String(s).trim()).filter(Boolean);
    }
    if (typeof args.maxWritesPerHour === 'number') {
      patch.maxWritesPerHour = args.maxWritesPerHour;
    }
    if (typeof args.requireApprovalForDestructive === 'boolean') {
      patch.requireApprovalForDestructive = args.requireApprovalForDestructive;
    }

    const updated = await updateActorPermissions(prisma, matched.id, patch, actor);
    if (!updated.ok) {
      return {
        ok: false,
        statusCode: updated.statusCode,
        requiredScope: 'keys:write',
        summary: updated.error,
        error: updated.error,
      };
    }

    return {
      ok: true,
      statusCode: 200,
      requiredScope: 'keys:write',
      summary: updated.receipt?.summary || `Updated permissions for ${updated.actor.name}.`,
      data: { actor: updated.actor },
      receipt: updated.receipt,
    };
  }

  if (toolName === 'revoke_mcp_client_tokens') {
    const rawTarget = String(args.targetId || args.clientId || args.name || '').trim();
    if (!rawTarget) {
      return {
        ok: false,
        statusCode: 400,
        requiredScope: 'keys:write',
        summary: 'Target key id or clientId is required.',
        error: 'Provide targetId or clientId to revoke.',
      };
    }
    const matched = await prisma.oAuthClient.findFirst({
      where: { OR: [{ id: rawTarget }, { clientId: rawTarget }] },
    });
    if (!matched) {
      return {
        ok: false,
        statusCode: 404,
        requiredScope: 'keys:write',
        summary: `MCP key '${rawTarget}' not found.`,
        error: `MCP key '${rawTarget}' not found.`,
      };
    }
    const guard = assertNoPrivilegeEscalation({
      callerClientId: actor.clientId,
      callerScopes: actor.scopes,
      callerIsDirectHumanAdmin: actor.isDirectHumanAdmin,
      targetClientId: matched.clientId,
      requestedScopes: [],
    });
    if (!guard.allowed) {
      return {
        ok: false,
        statusCode: guard.statusCode,
        requiredScope: 'keys:write',
        summary: guard.reason || 'Forbidden',
        error: guard.reason || 'Forbidden',
      };
    }

    const revoked = await prisma.oAuthToken.updateMany({
      where: { clientId: matched.clientId, revoked: false },
      data: { revoked: true },
    });
    const res = await updateActorPermissions(prisma, matched.id, { enabled: false }, actor);
    if (!res.ok) {
      return {
        ok: false,
        statusCode: res.statusCode,
        requiredScope: 'keys:write',
        summary: res.error,
        error: res.error,
      };
    }
    return {
      ok: true,
      statusCode: 200,
      requiredScope: 'keys:write',
      summary: `Paused ${matched.name} and revoked ${revoked.count} active token(s).`,
      data: { actor: res.actor, revokedTokens: revoked.count },
      receipt: res.receipt,
    };
  }

  // ---- System 4: Agent Board Threads, Claims, Handoffs & Verdicts ----
  if (toolName === 'list_handoff_threads') {
    const status = typeof args.status === 'string' && args.status ? args.status : undefined;
    const includeArchived = Boolean(args.includeArchived);
    const toAgent = typeof args.toAgent === 'string' && args.toAgent ? args.toAgent : undefined;
    const threads = await prisma.agentThread.findMany({
      where: {
        ...(status ? { status } : {}),
        ...(toAgent ? { toAgent } : {}),
        ...(includeArchived ? {} : { archivedAt: null }),
      },
      include: {
        channel: { select: { slug: true, name: true } },
        _count: { select: { messages: true } },
      },
      orderBy: { updatedAt: 'desc' },
      take: 40,
    });
    return {
      ok: true,
      statusCode: 200,
      requiredScope: 'board:read',
      summary: `Listed ${threads.length} Agent Board thread(s).`,
      data: {
        threads: threads.map((t) => ({
          id: t.id,
          title: t.title,
          channelSlug: t.channel.slug,
          status: t.status,
          priority: t.priority,
          fromAgent: t.fromAgent,
          toAgent: t.toAgent,
          claimedBy: t.claimedBy,
          awaitingActor: t.awaitingActor,
          verdict: t.verdict,
          summary: t.summary,
          isProtected: t.isProtected,
          archivedAt: t.archivedAt ? t.archivedAt.toISOString() : null,
          messageCount: t._count.messages,
          updatedAt: t.updatedAt.toISOString(),
        })),
      },
    };
  }

  if (toolName === 'create_handoff_thread') {
    const title = String(args.title || '').trim().slice(0, 180);
    if (!title) {
      return {
        ok: false,
        statusCode: 400,
        requiredScope: 'board:write',
        summary: 'Thread title is required.',
        error: 'Provide a title for the Agent Board thread.',
      };
    }

    const channelSlug = String(args.channelSlug || 'handoffs').trim();
    let channel = await prisma.agentChannel.findFirst({
      where: { OR: [{ slug: channelSlug }, { id: channelSlug }] },
    });
    if (!channel) {
      channel = await prisma.agentChannel.findFirst({ orderBy: { createdAt: 'asc' } });
    }
    if (!channel) {
      channel = await prisma.agentChannel.create({
        data: {
          slug: 'handoffs',
          name: 'Handoffs',
          description: 'Multi-agent engineering handoffs',
        },
      });
    }

    const fromAgent = String(args.fromAgent || actor.name).slice(0, 80);
    const toAgent = String(args.toAgent || 'Codex').slice(0, 80);
    const awaitingActor = String(args.awaitingActor || toAgent).slice(0, 80);
    const summary = typeof args.summary === 'string' ? args.summary.slice(0, 300) : null;
    const priority = ['critical', 'high', 'medium', 'low'].includes(String(args.priority || ''))
      ? String(args.priority)
      : 'medium';
    const kind = ['handoff', 'blocker', 'friction', 'issue', 'note'].includes(
      String(args.kind || '')
    )
      ? String(args.kind)
      : 'handoff';

    const created = await prisma.agentThread.create({
      data: {
        channelId: channel.id,
        title,
        kind,
        priority,
        status: 'open',
        fromAgent,
        toAgent,
        awaitingActor,
        summary,
        verdict: 'PENDING',
        lastCommitSha: typeof args.lastCommitSha === 'string' ? args.lastCommitSha.slice(0, 64) : null,
      },
    });

    if (typeof args.initialMessage === 'string' && args.initialMessage.trim()) {
      await prisma.agentMessage.create({
        data: {
          threadId: created.id,
          senderAgent: fromAgent,
          senderProvider: actor.providerType === 'folio_copilot' ? 'custom' : actor.providerType,
          messageType: 'handoff',
          bodyMarkdown: args.initialMessage.trim().slice(0, 8000),
        },
      });
    }

    onBoardEvent?.({ type: 'thread_created', threadId: created.id, title: created.title });

    const receipt = await createDelegationReceipt(prisma, {
      actorId: actor.clientId,
      actorName: actor.name,
      toolName,
      requiredScope: 'board:write',
      summary: `Created Agent Board thread "${created.title}" (to: ${toAgent}, awaiting: ${awaitingActor})`,
      targetType: 'thread_create',
      targetId: created.id,
      beforeSnapshot: { existed: false },
      afterSnapshot: {
        id: created.id,
        title: created.title,
        toAgent: created.toAgent,
        awaitingActor: created.awaitingActor,
        priority: created.priority,
      },
    });

    return {
      ok: true,
      statusCode: 201,
      requiredScope: 'board:write',
      summary: receipt.summary,
      data: { thread: created },
      receipt,
    };
  }

  if (toolName === 'update_handoff_thread' || toolName === 'claim_handoff_thread') {
    const threadId = String(args.threadId || '').trim();
    if (!threadId) {
      return {
        ok: false,
        statusCode: 400,
        requiredScope: 'board:write',
        summary: 'threadId is required.',
        error: 'Provide threadId to update.',
      };
    }

    const existing = await prisma.agentThread.findUnique({ where: { id: threadId } });
    if (!existing) {
      return {
        ok: false,
        statusCode: 404,
        requiredScope: 'board:write',
        summary: `Agent Board thread '${threadId}' not found.`,
        error: `Agent Board thread '${threadId}' not found.`,
      };
    }

    const beforeSnapshot = {
      title: existing.title,
      status: existing.status,
      priority: existing.priority,
      toAgent: existing.toAgent,
      claimedBy: existing.claimedBy,
      awaitingActor: existing.awaitingActor,
      verdict: existing.verdict,
      summary: existing.summary,
      isProtected: existing.isProtected,
      lastCommitSha: existing.lastCommitSha,
      archivedAt: existing.archivedAt ? existing.archivedAt.toISOString() : null,
    };

    const dataPatch: Record<string, unknown> = {};
    if (toolName === 'claim_handoff_thread') {
      const claimer = String(args.agentName || args.claimedBy || actor.name).slice(0, 80);
      dataPatch.status = 'claimed';
      dataPatch.claimedBy = claimer;
      dataPatch.awaitingActor = claimer;
    } else {
      if (typeof args.title === 'string' && args.title.trim())
        dataPatch.title = args.title.trim().slice(0, 180);
      if (
        typeof args.status === 'string' &&
        ['open', 'claimed', 'blocked', 'resolved'].includes(args.status)
      ) {
        dataPatch.status = args.status;
      }
      if (
        typeof args.priority === 'string' &&
        ['critical', 'high', 'medium', 'low'].includes(args.priority)
      ) {
        dataPatch.priority = args.priority;
      }
      if (typeof args.toAgent === 'string' && args.toAgent.trim())
        dataPatch.toAgent = args.toAgent.trim().slice(0, 80);
      if (typeof args.claimedBy === 'string' || args.claimedBy === null)
        dataPatch.claimedBy = args.claimedBy ? args.claimedBy.slice(0, 80) : null;
      if (typeof args.awaitingActor === 'string' && args.awaitingActor.trim())
        dataPatch.awaitingActor = args.awaitingActor.trim().slice(0, 80);
      if (
        typeof args.verdict === 'string' &&
        ['PENDING', 'VERIFIED', 'WITHDRAWN', 'SUPERSEDED'].includes(args.verdict)
      ) {
        dataPatch.verdict = args.verdict;
      }
      if (typeof args.summary === 'string') dataPatch.summary = args.summary.slice(0, 300);
      if (typeof args.lastCommitSha === 'string')
        dataPatch.lastCommitSha = args.lastCommitSha.slice(0, 64);
      if (typeof args.isProtected === 'boolean') dataPatch.isProtected = args.isProtected;
    }

    const updated = await prisma.agentThread.update({
      where: { id: existing.id },
      data: dataPatch,
    });
    onBoardEvent?.({ type: 'thread_updated', threadId: updated.id });

    const receipt = await createDelegationReceipt(prisma, {
      actorId: actor.clientId,
      actorName: actor.name,
      toolName,
      requiredScope: 'board:write',
      summary:
        toolName === 'claim_handoff_thread'
          ? `Claimed "${updated.title}" for ${updated.claimedBy}`
          : `Updated thread "${updated.title}" (${Object.keys(dataPatch).join(', ')})`,
      targetType: 'thread_update',
      targetId: updated.id,
      beforeSnapshot,
      afterSnapshot: {
        title: updated.title,
        status: updated.status,
        priority: updated.priority,
        toAgent: updated.toAgent,
        claimedBy: updated.claimedBy,
        awaitingActor: updated.awaitingActor,
        verdict: updated.verdict,
        summary: updated.summary,
        isProtected: updated.isProtected,
        lastCommitSha: updated.lastCommitSha,
      },
    });

    return {
      ok: true,
      statusCode: 200,
      requiredScope: 'board:write',
      summary: receipt.summary,
      data: { thread: updated },
      receipt,
    };
  }

  if (toolName === 'post_agent_message') {
    const threadId = String(args.threadId || '').trim();
    const bodyMarkdown = String(args.bodyMarkdown || '').trim();
    if (!threadId || !bodyMarkdown) {
      return {
        ok: false,
        statusCode: 400,
        requiredScope: 'board:write',
        summary: 'threadId and bodyMarkdown are required.',
        error: 'Provide threadId and bodyMarkdown to post a message.',
      };
    }
    const existing = await prisma.agentThread.findUnique({ where: { id: threadId } });
    if (!existing) {
      return {
        ok: false,
        statusCode: 404,
        requiredScope: 'board:write',
        summary: `Thread '${threadId}' not found.`,
        error: `Thread '${threadId}' not found.`,
      };
    }
    const messageType = ['handoff', 'blocker', 'friction', 'patch_diff', 'resolution', 'comment'].includes(
      String(args.messageType || '')
    )
      ? String(args.messageType)
      : 'comment';
    const msg = await prisma.agentMessage.create({
      data: {
        threadId,
        senderAgent: String(args.senderAgent || actor.name).slice(0, 80),
        senderProvider: actor.providerType === 'folio_copilot' ? 'custom' : actor.providerType,
        messageType,
        bodyMarkdown: bodyMarkdown.slice(0, 8000),
      },
    });
    await prisma.agentThread.update({
      where: { id: threadId },
      data: { updatedAt: new Date() },
    });
    onBoardEvent?.({ type: 'message_posted', threadId, messageId: msg.id });
    return {
      ok: true,
      statusCode: 201,
      requiredScope: 'board:write',
      summary: `Posted ${messageType} message on "${existing.title}".`,
      data: { message: msg },
    };
  }

  // ---- System 5: Universal Guardrails, Drift Incidents, Locks & Gate Simulator ----
  if (toolName === 'list_guardrail_rules') {
    const projectId = typeof args.projectId === 'string' ? args.projectId : undefined;
    const rules = await listEnforcementRules(prisma, { projectId });
    return {
      ok: true,
      statusCode: 200,
      requiredScope: 'policy:read',
      summary: `Listed ${rules.length} enforcement rule(s).`,
      data: { rules },
    };
  }

  if (toolName === 'get_mission_control_overview') {
    const projectId = typeof args.projectId === 'string' ? args.projectId : 'x4_AiLive';
    const overview = await getMissionControlOverview(prisma, projectId);
    return {
      ok: true,
      statusCode: 200,
      requiredScope: 'policy:read',
      summary: `Assembled Mission Control packet (${overview.packet.charCount} chars, token ${overview.packet.awarenessToken}) for ${overview.projectId}.`,
      data: { overview },
    };
  }

  if (toolName === 'bootstrap_agent_session') {
    const targetActor = typeof args.actor === 'string' && args.actor.trim() ? args.actor.trim() : actor.name;
    const projectId = typeof args.projectId === 'string' && args.projectId.trim() ? args.projectId.trim() : 'x4_AiLive';
    const res = await bootstrapAgentSessionAwareness(prisma, {
      projectId,
      actor: targetActor,
      clientLabel: typeof args.clientLabel === 'string' ? args.clientLabel : actor.providerType,
      ttlMinutes: typeof args.ttlMinutes === 'number' ? args.ttlMinutes : 240,
    });
    const receipt = await createDelegationReceipt(prisma, {
      actorId: actor.clientId,
      actorName: actor.name,
      toolName,
      requiredScope: 'board:write',
      summary: `Bootstrapped turn-0 Forced Awareness session for "${targetActor}" on ${res.packet.projectId} (${res.packet.awarenessToken})`,
      targetType: 'session_bootstrap',
      targetId: res.lease.id,
      beforeSnapshot: { existed: false },
      afterSnapshot: { lease: res.lease, awarenessToken: res.packet.awarenessToken },
    });
    return {
      ok: true,
      statusCode: 200,
      requiredScope: 'board:write',
      summary: receipt.summary,
      data: { packet: res.packet, lease: res.lease, proof: res.proof },
      receipt,
    };
  }

  if (toolName === 'ingest_and_shard_monolith') {
    const res = await ingestAndShardMonolith(prisma, {
      projectId: typeof args.projectId === 'string' ? args.projectId : 'x4_AiLive',
      sourceTitle: String(args.sourceTitle || ''),
      targetPageId: typeof args.targetPageId === 'string' ? args.targetPageId : null,
      rawMarkdown: String(args.rawMarkdown || ''),
      actor: actor.name,
      promoteThreads: args.promoteThreads !== false,
    });
    if (!res.ok) {
      return {
        ok: false,
        statusCode: res.statusCode,
        requiredScope: 'pages:write',
        summary: res.error,
        error: res.error,
      };
    }
    const receipt = await createDelegationReceipt(prisma, {
      actorId: actor.clientId,
      actorName: actor.name,
      toolName,
      requiredScope: 'pages:write',
      summary: `Sharded "${res.receipt.sourceTitle}" (${res.receipt.originalChars.toLocaleString('en-US')} -> ${res.receipt.shardedChars.toLocaleString('en-US')} chars, -${res.receipt.savedPercent}%, SHA-256 Cold Archive ${res.receipt.archiveId})`,
      targetType: 'monolith_shard',
      targetId: res.receipt.archiveId,
      beforeSnapshot: { sourceTitle: res.receipt.sourceTitle, originalChars: res.receipt.originalChars },
      afterSnapshot: { receipt: res.receipt },
    });
    return {
      ok: true,
      statusCode: 200,
      requiredScope: 'pages:write',
      summary: receipt.summary,
      data: { receipt: res.receipt, sharded: res.sharded, promotedThreadIds: res.promotedThreadIds },
      receipt,
    };
  }

  if (toolName === 'upsert_guardrail_rule') {
    const res = await upsertEnforcementRule(prisma, {
      id: typeof args.id === 'string' ? args.id : undefined,
      projectId: typeof args.projectId === 'string' ? args.projectId : 'global',
      name: String(args.name || ''),
      description: typeof args.description === 'string' ? args.description : undefined,
      ruleType: String(args.ruleType || ''),
      enforcementPlane: typeof args.enforcementPlane === 'string' ? args.enforcementPlane : undefined,
      targetActions:
        Array.isArray(args.targetActions) || typeof args.targetActions === 'string'
          ? (args.targetActions as string[] | string)
          : undefined,
      config:
        args.config && typeof args.config === 'object' && !Array.isArray(args.config)
          ? (args.config as Record<string, unknown>)
          : undefined,
      severity: typeof args.severity === 'string' ? args.severity : undefined,
      enabled: typeof args.enabled === 'boolean' ? args.enabled : undefined,
      createdBy: actor.name,
    });
    if (!res.ok) {
      return {
        ok: false,
        statusCode: res.statusCode,
        requiredScope: 'policy:write',
        summary: res.error,
        error: res.error,
      };
    }

    const receipt = await createDelegationReceipt(prisma, {
      actorId: actor.clientId,
      actorName: actor.name,
      toolName,
      requiredScope: 'policy:write',
      summary: `${res.existed ? 'Updated' : 'Created'} guardrail rule "${res.rule.name}" (${res.rule.ruleType}, scope: ${res.rule.projectId})`,
      targetType: 'guardrail_rule',
      targetId: res.rule.id,
      beforeSnapshot: res.beforeSnapshot,
      afterSnapshot: { existed: true, name: res.rule.name, rule: res.rule },
    });

    return {
      ok: true,
      statusCode: res.existed ? 200 : 201,
      requiredScope: 'policy:write',
      summary: receipt.summary,
      data: { rule: res.rule },
      receipt,
    };
  }

  if (toolName === 'delete_guardrail_rule') {
    const id = String(args.id || args.ruleId || '').trim();
    if (!id) {
      return {
        ok: false,
        statusCode: 400,
        requiredScope: 'policy:write',
        summary: 'Rule id is required.',
        error: 'Provide id of the enforcement rule to delete.',
      };
    }
    const res = await deleteEnforcementRule(prisma, id);
    if (!res.ok) {
      return {
        ok: false,
        statusCode: res.statusCode,
        requiredScope: 'policy:write',
        summary: res.error,
        error: res.error,
      };
    }

    const receipt = await createDelegationReceipt(prisma, {
      actorId: actor.clientId,
      actorName: actor.name,
      toolName,
      requiredScope: 'policy:write',
      summary: `Deleted guardrail rule "${res.deleted.name}"`,
      targetType: 'guardrail_rule',
      targetId: res.deleted.id,
      beforeSnapshot: { existed: true, rule: res.deleted },
      afterSnapshot: { existed: false, id: res.deleted.id },
    });

    return {
      ok: true,
      statusCode: 200,
      requiredScope: 'policy:write',
      summary: receipt.summary,
      data: { deleted: res.deleted, unlinkedIncidents: res.unlinkedIncidents },
      receipt,
    };
  }

  if (toolName === 'list_guardrail_incidents') {
    const projectId = typeof args.projectId === 'string' ? args.projectId : undefined;
    const incidents = await listGuardrailIncidents(prisma, projectId);
    return {
      ok: true,
      statusCode: 200,
      requiredScope: 'policy:read',
      summary: `Listed ${incidents.length} drift incident(s).`,
      data: { incidents },
    };
  }

  if (toolName === 'upsert_guardrail_incident') {
    const res = await upsertGuardrailIncident(prisma, {
      id: typeof args.id === 'string' ? args.id : undefined,
      projectId: typeof args.projectId === 'string' ? args.projectId : undefined,
      title: typeof args.title === 'string' ? args.title : undefined,
      summary: typeof args.summary === 'string' ? args.summary : undefined,
      causedBy: typeof args.causedBy === 'string' ? args.causedBy : undefined,
      raisedBy: typeof args.raisedBy === 'string' ? args.raisedBy : actor.name,
      evidence: typeof args.evidence === 'string' ? args.evidence : undefined,
      impact: typeof args.impact === 'string' ? args.impact : undefined,
      counterpartyResponse:
        typeof args.counterpartyResponse === 'string' ? args.counterpartyResponse : undefined,
      agreedRule: typeof args.agreedRule === 'string' ? args.agreedRule : undefined,
      enforcementMode: typeof args.enforcementMode === 'string' ? args.enforcementMode : undefined,
      linkedRuleId:
        args.linkedRuleId === null || typeof args.linkedRuleId === 'string'
          ? (args.linkedRuleId as string | null)
          : undefined,
      status: typeof args.status === 'string' ? args.status : undefined,
    });
    if (!res.ok) {
      return {
        ok: false,
        statusCode: res.statusCode,
        requiredScope: 'policy:write',
        summary: res.error,
        error: res.error,
      };
    }

    const receipt = await createDelegationReceipt(prisma, {
      actorId: actor.clientId,
      actorName: actor.name,
      toolName,
      requiredScope: 'policy:write',
      summary: `${res.existed ? 'Updated' : 'Logged'} drift incident ${res.incident.code}: "${res.incident.title}" (${res.incident.status})`,
      targetType: 'guardrail_incident',
      targetId: res.incident.id,
      beforeSnapshot: res.beforeSnapshot,
      afterSnapshot: { existed: true, code: res.incident.code, incident: res.incident },
    });

    return {
      ok: true,
      statusCode: res.existed ? 200 : 201,
      requiredScope: 'policy:write',
      summary: receipt.summary,
      data: { incident: res.incident },
      receipt,
    };
  }

  if (toolName === 'manage_resource_lock') {
    const operation = String(args.operation || 'acquire').trim().toLowerCase();
    const projectId = typeof args.projectId === 'string' ? args.projectId : 'global';
    const lockKey = String(args.lockKey || '').trim();
    if (operation === 'release') {
      const res = await releaseResourceLock(prisma, {
        id: typeof args.id === 'string' ? args.id : undefined,
        projectId,
        lockKey,
        actor: String(args.holderActor || actor.name),
        force: Boolean(args.force),
        isDirectHumanAdmin: actor.isDirectHumanAdmin || actor.clientId === IN_APP_COPILOT_CLIENT_ID,
      });
      if (!res.ok) {
        return {
          ok: false,
          statusCode: res.statusCode,
          requiredScope: 'policy:write',
          summary: res.error,
          error: res.error,
        };
      }
      const receipt = await createDelegationReceipt(prisma, {
        actorId: actor.clientId,
        actorName: actor.name,
        toolName,
        requiredScope: 'policy:write',
        summary: `Released resource lock "${res.released.lockKey}" on ${res.released.projectId}`,
        targetType: 'resource_lock',
        targetId: res.released.id,
        beforeSnapshot: { existed: true, lock: res.released },
        afterSnapshot: { existed: false, lockKey: res.released.lockKey },
      });
      return {
        ok: true,
        statusCode: 200,
        requiredScope: 'policy:write',
        summary: receipt.summary,
        data: { released: res.released },
        receipt,
      };
    }

    const res = await acquireResourceLock(prisma, {
      projectId,
      lockKey,
      holderActor: String(args.holderActor || actor.name),
      purpose: typeof args.purpose === 'string' ? args.purpose : '',
      ttlMinutes: typeof args.ttlMinutes === 'number' ? args.ttlMinutes : 30,
      force: Boolean(args.force),
      isDirectHumanAdmin: actor.isDirectHumanAdmin,
    });
    if (!res.ok) {
      return {
        ok: false,
        statusCode: res.statusCode,
        requiredScope: 'policy:write',
        summary: res.error,
        error: res.error,
      };
    }
    const receipt = await createDelegationReceipt(prisma, {
      actorId: actor.clientId,
      actorName: actor.name,
      toolName,
      requiredScope: 'policy:write',
      summary: `${res.renewed ? 'Renewed' : 'Acquired'} resource lock "${res.lock.lockKey}" for ${res.lock.holderActor}`,
      targetType: 'resource_lock',
      targetId: res.lock.id,
      beforeSnapshot: res.beforeSnapshot,
      afterSnapshot: { existed: true, lockKey: res.lock.lockKey, lock: res.lock },
    });
    return {
      ok: true,
      statusCode: 200,
      requiredScope: 'policy:write',
      summary: receipt.summary,
      data: { lock: res.lock, renewed: res.renewed },
      receipt,
    };
  }

  if (toolName === 'test_enforcement_gate') {
    const plane =
      String(args.plane || 'external_hook') === 'folio_mcp' ? 'folio_mcp' : 'external_hook';
    const result = await evaluateLiveGate(prisma, {
      plane,
      projectId: typeof args.projectId === 'string' ? args.projectId : 'global',
      action: String(args.action || 'deploy'),
      actor: String(args.actor || actor.name),
      subjectRef: typeof args.subjectRef === 'string' ? args.subjectRef : null,
      payload:
        args.payload && typeof args.payload === 'object' && !Array.isArray(args.payload)
          ? (args.payload as Record<string, unknown>)
          : {},
      recordMetrics: false,
    });
    const locks = await listActiveResourceLocks(prisma, {
      projectId: result.projectId,
    });
    return {
      ok: true,
      statusCode: 200,
      requiredScope: 'policy:read',
      summary: result.allowed
        ? `Gate ALLOWED (${result.checkedRuleIds.length} rule(s) checked, 0 blocking violations).`
        : `Gate BLOCKED (${result.blockingViolations.length} violation(s): ${result.blockingViolations
            .map((v) => v.code)
            .join(', ')}).`,
      data: { gate: result, activeLocks: locks },
    };
  }

  // -------------------------------------------------------------------------
  // GitHub Auto-Mirror & Live GitHub API Tools (In-App Agent Control)
  // -------------------------------------------------------------------------
  if (toolName === 'list_github_connectors') {
    const [status, connectors, mirroredDocs] = await Promise.all([
      getGitHubConnectionStatus(prisma),
      listGitHubConnectors(prisma),
      listMirroredGitHubDocs(prisma),
    ]);
    return {
      ok: true,
      statusCode: 200,
      requiredScope: 'policy:read',
      summary: `GitHub ${status.connected ? `connected as @${status.account?.login}` : 'not connected (public read-only fallback active)'}; ${connectors.length} repo connector(s), ${mirroredDocs.length} mirrored Notion-style doc(s).`,
      data: {
        connected: status.connected,
        accountLogin: status.account?.login || null,
        connectors,
        mirroredDocCount: mirroredDocs.length,
      },
    };
  }

  if (toolName === 'upsert_github_connector') {
    const rawRepo =
      typeof args.repo === 'string' && args.repo.includes('/')
        ? args.repo
        : `${String(args.owner || '').trim()}/${String(args.repo || '').trim()}`;
    const parsedRepo = normalizeGitHubRepoInput(rawRepo);
    if (!parsedRepo) {
      return {
        ok: false,
        statusCode: 400,
        requiredScope: 'policy:write',
        summary: 'Provide a valid GitHub repository as owner/repo or https://github.com/owner/repo.',
        error: 'Invalid GitHub repository format.',
      };
    }

    const existing = await prisma.gitHubRepoConnector.findUnique({
      where: { owner_repo: { owner: parsedRepo.owner, repo: parsedRepo.repo } },
    });

    const branch = typeof args.branch === 'string' && args.branch.trim() ? args.branch.trim().slice(0, 100) : existing?.branch || 'main';
    const direction =
      typeof args.direction === 'string' &&
      ['github_to_folio', 'bidirectional', 'folio_to_github'].includes(args.direction)
        ? args.direction
        : existing?.direction || 'github_to_folio';
    const docsPath =
      typeof args.docsPath === 'string' && args.docsPath.trim()
        ? args.docsPath.trim().replace(/^\/+|\/+$/g, '').slice(0, 160)
        : existing?.docsPath || 'docs';
    const autoSyncEnabled =
      typeof args.autoSyncEnabled === 'boolean' ? args.autoSyncEnabled : existing?.autoSyncEnabled ?? true;
    const autoSyncIntervalMinutes =
      args.autoSyncIntervalMinutes !== undefined
        ? Math.max(1, Math.min(1440, Math.floor(Number(args.autoSyncIntervalMinutes) || 5)))
        : existing?.autoSyncIntervalMinutes ?? 5;
    const mirrorToNotionPages =
      typeof args.mirrorToNotionPages === 'boolean'
        ? args.mirrorToNotionPages
        : existing?.mirrorToNotionPages ?? true;
    const syncReleases =
      typeof args.syncReleases === 'boolean' ? args.syncReleases : existing?.syncReleases ?? true;
    const enabled = typeof args.enabled === 'boolean' ? args.enabled : existing?.enabled ?? true;

    let saved;
    if (existing) {
      saved = await prisma.gitHubRepoConnector.update({
        where: { id: existing.id },
        data: {
          branch,
          direction,
          docsPath,
          autoSyncEnabled,
          autoSyncIntervalMinutes,
          mirrorToNotionPages,
          syncReleases,
          enabled,
        },
      });
    } else {
      const rawSecret = `whsec_${crypto.randomBytes(20).toString('hex')}`;
      const enc = encryptSecretValue(rawSecret);
      saved = await prisma.gitHubRepoConnector.create({
        data: {
          owner: parsedRepo.owner,
          repo: parsedRepo.repo,
          branch,
          direction,
          docsPath,
          syncIssues: true,
          syncPullRequests: true,
          syncMarkdownDocs: true,
          syncReleases,
          mirrorToNotionPages,
          autoSyncEnabled,
          autoSyncIntervalMinutes,
          webhookSecretEncrypted: enc.encryptedValue,
          webhookIv: enc.iv,
          webhookAuthTag: enc.authTag,
          webhookHint: `${rawSecret.slice(0, 8)}...${rawSecret.slice(-4)}`,
          enabled,
        },
      });
    }

    let syncResult: Record<string, unknown> | null = null;
    if (args.syncNow !== false && saved.enabled) {
      syncResult = await syncGitHubConnector(prisma, saved.id).catch((err) => ({
        status: 'error',
        summary: err instanceof Error ? err.message : 'Initial sync failed',
      }));
    }

    const receipt = await createDelegationReceipt(prisma, {
      actorId: actor.clientId,
      actorName: actor.name,
      toolName,
      requiredScope: 'policy:write',
      summary: `${existing ? 'Updated' : 'Connected'} GitHub auto-mirror for ${parsedRepo.fullName}@${branch} (auto-sync ${autoSyncEnabled ? `every ${autoSyncIntervalMinutes}m` : 'off'}, Notion mirror ${mirrorToNotionPages ? 'on' : 'off'}).`,
      targetType: 'github_connector',
      targetId: saved.id,
      beforeSnapshot: existing ? { existed: true, connector: existing } : { existed: false },
      afterSnapshot: { existed: true, repoFullName: parsedRepo.fullName, connector: saved },
    });

    return {
      ok: true,
      statusCode: existing ? 200 : 201,
      requiredScope: 'policy:write',
      summary: receipt.summary,
      data: { connectorId: saved.id, repo: parsedRepo.fullName, syncResult },
      receipt,
    };
  }

  if (toolName === 'sync_github_connector') {
    let connectorId = typeof args.connectorId === 'string' ? args.connectorId.trim() : '';
    if (!connectorId && typeof args.repo === 'string' && args.repo.trim()) {
      const parsedRepo = normalizeGitHubRepoInput(args.repo);
      if (parsedRepo) {
        const found = await prisma.gitHubRepoConnector.findUnique({
          where: { owner_repo: { owner: parsedRepo.owner, repo: parsedRepo.repo } },
        });
        if (found) connectorId = found.id;
      }
    }
    if (!connectorId) {
      const all = await prisma.gitHubRepoConnector.findMany({ where: { enabled: true } });
      if (all.length === 0) {
        return {
          ok: false,
          statusCode: 404,
          requiredScope: 'board:write',
          summary: 'No enabled GitHub connectors found. Connect a repo first via upsert_github_connector.',
          error: 'No connectors configured.',
        };
      }
      const results = [];
      for (const c of all.slice(0, 6)) {
        const r = await syncGitHubConnector(prisma, c.id);
        results.push({ repo: `${c.owner}/${c.repo}`, ...r });
      }
      return {
        ok: true,
        statusCode: 200,
        requiredScope: 'board:write',
        summary: `Synced ${results.length} GitHub connector(s): ${results.map((r) => `${r.repo} (${r.status})`).join(', ')}.`,
        data: { results },
      };
    }

    const result = await syncGitHubConnector(prisma, connectorId);
    return {
      ok: true,
      statusCode: 200,
      requiredScope: 'board:write',
      summary: result.summary,
      data: result,
    };
  }

  if (toolName === 'query_github_mirror') {
    const repoFilter = typeof args.repo === 'string' && args.repo.trim() ? args.repo.trim() : undefined;
    const q = typeof args.query === 'string' && args.query.trim() ? args.query.trim() : undefined;
    const [docs, items, releases] = await Promise.all([
      listMirroredGitHubDocs(prisma, { repoFullName: repoFilter, q }),
      listTrackedItems(prisma, { q: q || repoFilter }),
      listFolioReleases(prisma),
    ]);
    return {
      ok: true,
      statusCode: 200,
      requiredScope: 'pages:read',
      summary: `Found ${docs.length} mirrored doc(s), ${items.length} tracked issue/PR item(s), and ${releases.length} release(s).`,
      data: {
        docs: docs.slice(0, 12).map((d) => ({
          id: d.id,
          repo: d.repoFullName,
          filePath: d.filePath,
          title: d.title,
          docKind: d.docKind,
          lastSyncedAt: d.lastSyncedAt,
          htmlUrl: d.htmlUrl,
          preview: d.formattedMarkdown.slice(0, 2200),
        })),
        items: items.slice(0, 20).map((i) => ({
          repo: i.repoFullName,
          kind: i.kind,
          number: i.number,
          title: i.title,
          state: i.state,
          author: i.author,
          labels: i.labels,
          url: i.externalUrl,
        })),
        releases: releases.slice(0, 10).map((r) => ({
          tagName: r.tagName,
          title: r.title,
          publishedAt: r.publishedAt,
          url: r.externalUrl,
        })),
      },
    };
  }

  if (toolName === 'fetch_github_repo_live') {
    const repo = String(args.repo || '').trim();
    const resourceRaw = String(args.resource || 'commits').trim().toLowerCase();
    const resource = (
      ['commits', 'file', 'issues', 'releases', 'repo_info'].includes(resourceRaw)
        ? resourceRaw
        : 'commits'
    ) as 'commits' | 'file' | 'issues' | 'releases' | 'repo_info';
    try {
      const data = await fetchLiveGitHubRepoData(prisma, {
        repo,
        resource,
        path: typeof args.path === 'string' ? args.path : undefined,
        branch: typeof args.branch === 'string' ? args.branch : undefined,
        limit: args.limit !== undefined ? Number(args.limit) : 10,
      });
      return {
        ok: true,
        statusCode: 200,
        requiredScope: 'pages:read',
        summary: `Fetched live GitHub ${resource} from ${repo}.`,
        data,
      };
    } catch (err) {
      return {
        ok: false,
        statusCode: 400,
        requiredScope: 'pages:read',
        summary: err instanceof Error ? err.message : 'GitHub API query failed.',
        error: err instanceof Error ? err.message : 'GitHub API query failed.',
      };
    }
  }

  if (toolName === 'create_github_issue_or_comment') {
    const repo = String(args.repo || '').trim();
    const action =
      String(args.action || 'create_issue').trim().toLowerCase() === 'comment_issue'
        ? 'comment_issue'
        : 'create_issue';
    try {
      const data = await createLiveGitHubIssueOrComment(prisma, {
        repo,
        action,
        title: typeof args.title === 'string' ? args.title : undefined,
        body: String(args.body || ''),
        issueNumber: args.issueNumber !== undefined ? Number(args.issueNumber) : undefined,
        labels: Array.isArray(args.labels) ? args.labels.map(String) : undefined,
      });
      return {
        ok: true,
        statusCode: 201,
        requiredScope: 'board:write',
        summary:
          action === 'create_issue'
            ? `Opened GitHub issue #${String(data.number)} on ${String(data.repo)}: "${String(data.title)}"`
            : `Posted comment on ${String(data.repo)}#${String(data.issueNumber)}`,
        data,
      };
    } catch (err) {
      return {
        ok: false,
        statusCode: 400,
        requiredScope: 'board:write',
        summary: err instanceof Error ? err.message : 'GitHub write failed.',
        error: err instanceof Error ? err.message : 'GitHub write failed.',
      };
    }
  }

  if (toolName === 'get_github_devops_digest') {
    if (args.syncLive === true) {
      await syncAllConnectedActionsOperations(prisma).catch(() => null);
    }
    const overview = await getGitHubDevOpsOverview(prisma);
    const repoFilter = typeof args.repo === 'string' ? args.repo.trim().toLowerCase() : '';
    const filteredIncidents = repoFilter
      ? overview.incidents.filter((i) => i.repoFullName.toLowerCase().includes(repoFilter))
      : overview.incidents;
    const filteredCatalogue = repoFilter
      ? overview.catalogue.filter((c) => c.repoFullName.toLowerCase().includes(repoFilter))
      : overview.catalogue;

    return {
      ok: true,
      statusCode: 200,
      requiredScope: 'pages:read',
      summary: `Loaded GitHub Operations digest: ${filteredIncidents.length} consolidated incident(s), ${filteredCatalogue.length} workflow(s), ${overview.runners.length} runner profile(s), $${overview.costReport.allowanceRemainingUsd.toFixed(2)} Pro allowance remaining ($${overview.costReport.statement.confirmedBillableUsd.toFixed(2)} extra owed).`,
      data: {
        incidents: filteredIncidents,
        catalogue: filteredCatalogue,
        runners: overview.runners,
        costReport: overview.costReport,
      },
    };
  }

  if (toolName === 'plan_self_hosted_runner_pilot') {
    const overview = await getGitHubDevOpsOverview(prisma);
    const wfQuery = String(args.workflowIdOrRepo || '').trim().toLowerCase();
    const runnerQuery = String(args.runnerIdOrName || '').trim().toLowerCase();

    const wfMatch =
      overview.catalogue.find((c) => c.id === args.workflowIdOrRepo) ||
      overview.catalogue.find(
        (c) =>
          c.repoFullName.toLowerCase().includes(wfQuery) ||
          c.workflowName.toLowerCase().includes(wfQuery)
      );
    const runnerMatch =
      overview.runners.find((r) => r.id === args.runnerIdOrName) ||
      overview.runners.find(
        (r) =>
          r.name.toLowerCase().includes(runnerQuery) ||
          r.hostKind.toLowerCase().includes(runnerQuery)
      ) ||
      overview.runners[0];

    if (!wfMatch || !runnerMatch) {
      return {
        ok: false,
        statusCode: 404,
        requiredScope: 'policy:read',
        summary: 'Could not match requested workflow or self-hosted runner profile.',
        error: 'Workflow or runner not found.',
      };
    }

    const evaluated = await evaluatePilotRoutingPlan(prisma, {
      workflowCatalogueId: wfMatch.id,
      runnerId: runnerMatch.id,
    });

    return {
      ok: true,
      statusCode: 200,
      requiredScope: 'policy:read',
      summary: evaluated.plan.compatible
        ? `Pilot plan READY (${evaluated.plan.status}): "${evaluated.workflow.repoFullName} · ${evaluated.workflow.workflowName}" -> "${evaluated.runner.name}" with labels [${evaluated.plan.recommendedLabels.join(', ')}].`
        : `Pilot plan BLOCKED for "${evaluated.workflow.repoFullName}" -> "${evaluated.runner.name}": ${evaluated.plan.blockingReasons.join(' ')}`,
      data: evaluated,
    };
  }

  if (toolName === 'upsert_self_hosted_runner') {
    const name = String(args.name || '').trim();
    if (!name) {
      return {
        ok: false,
        statusCode: 400,
        requiredScope: 'policy:write',
        summary: 'Provide a runner name (e.g. "College 3x3 Mini-PC").',
        error: 'Missing runner name.',
      };
    }

    const runnerId = typeof args.id === 'string' && args.id.trim() ? args.id.trim() : undefined;
    const priorRow = runnerId
      ? await prisma.selfHostedRunnerProfile.findUnique({ where: { id: runnerId } })
      : null;

    const saved = await upsertSelfHostedRunnerProfile(prisma, {
      id: runnerId,
      name,
      hostKind:
        typeof args.hostKind === 'string' &&
        ['mini_pc', 'desktop', 'hetzner_vps', 'other'].includes(args.hostKind)
          ? (args.hostKind as 'mini_pc' | 'desktop' | 'hetzner_vps' | 'other')
          : undefined,
      os:
        typeof args.os === 'string' && ['linux', 'windows', 'macos'].includes(args.os)
          ? (args.os as 'linux' | 'windows' | 'macos')
          : undefined,
      arch:
        typeof args.arch === 'string' && ['x64', 'arm64'].includes(args.arch)
          ? (args.arch as 'x64' | 'arm64')
          : undefined,
      ramGb: args.ramGb !== undefined ? Number(args.ramGb) : undefined,
      cpuCores: args.cpuCores !== undefined ? Number(args.cpuCores) : undefined,
      hasGpu: typeof args.hasGpu === 'boolean' ? args.hasGpu : undefined,
      sharedWithProductionApp:
        typeof args.sharedWithProductionApp === 'boolean' ? args.sharedWithProductionApp : undefined,
      status:
        typeof args.status === 'string' && ['online', 'offline', 'busy', 'paused'].includes(args.status)
          ? (args.status as 'online' | 'offline' | 'busy' | 'paused')
          : undefined,
      maxConcurrentJobs:
        args.maxConcurrentJobs !== undefined ? Number(args.maxConcurrentJobs) : undefined,
      notes: typeof args.notes === 'string' ? args.notes : undefined,
    });

    const receipt = await createDelegationReceipt(prisma, {
      actorId: actor.clientId,
      actorName: actor.name,
      toolName,
      requiredScope: 'policy:write',
      summary: `${priorRow ? 'Updated' : 'Registered'} self-hosted runner '${saved.name}' (${saved.os}/${saved.arch}, ${saved.ramGb} GB RAM, status: ${saved.status}).`,
      targetType: 'self_hosted_runner',
      targetId: saved.id,
      beforeSnapshot: priorRow
        ? {
            existed: true,
            runner: {
              ...priorRow,
              repoAllowlist: safeJsonParse<string[]>(priorRow.repoAllowlistJson, ['*']),
              labels: safeJsonParse<string[]>(priorRow.labelsJson, []),
            },
          }
        : { existed: false },
      afterSnapshot: { existed: true, name: saved.name, runner: saved },
    });

    return {
      ok: true,
      statusCode: priorRow ? 200 : 201,
      requiredScope: 'policy:write',
      summary: receipt.summary,
      data: { ...saved },
      receipt,
    };
  }

  if (toolName === 'compile_markdown_mind_map') {
    const direction = String(args.direction || 'LR').toUpperCase() === 'TB' ? 'TB' : 'LR';
    const docId = typeof args.docId === 'string' ? args.docId.trim() : '';
    const repoFilter = typeof args.repo === 'string' ? args.repo.trim() : '';
    const pageId = typeof args.pageId === 'string' ? args.pageId.trim() : '';
    const inlineMarkdown = typeof args.markdown === 'string' ? args.markdown.trim() : '';
    const explicitTitle = typeof args.title === 'string' ? args.title.trim() : '';

    let sourceMarkdown = inlineMarkdown;
    let fallbackTitle = explicitTitle;
    let sourceRef = 'inline_markdown';

    if (!sourceMarkdown && (docId || repoFilter)) {
      const mirrored = await listMirroredGitHubDocs(prisma, {
        ...(repoFilter ? { q: repoFilter } : {}),
      });
      const matchedDoc = docId
        ? mirrored.find((d) => d.id === docId)
        : mirrored.find(
            (d) =>
              d.repoFullName.toLowerCase().includes(repoFilter.toLowerCase()) ||
              d.title.toLowerCase().includes(repoFilter.toLowerCase())
          );
      if (!matchedDoc) {
        return {
          ok: false,
          statusCode: 404,
          requiredScope: 'pages:read',
          summary: `No mirrored GitHub doc matched '${docId || repoFilter}'.`,
          error: `Mirrored GitHub doc '${docId || repoFilter}' not found.`,
        };
      }
      sourceMarkdown = matchedDoc.rawMarkdown || matchedDoc.formattedMarkdown;
      fallbackTitle = fallbackTitle || matchedDoc.title;
      sourceRef = `${matchedDoc.repoFullName}:${matchedDoc.filePath}`;
    } else if (!sourceMarkdown && pageId) {
      if (actor.allowedPageIds.length > 0 && !actor.allowedPageIds.includes(pageId)) {
        return {
          ok: false,
          statusCode: 403,
          requiredScope: 'pages:read',
          summary: `Access denied for page '${pageId}'.`,
          error: `Caller key is not permitted to read page '${pageId}'.`,
        };
      }
      const indexedPage = await prisma.agentDocumentIndex.findUnique({ where: { id: pageId } });
      if (!indexedPage) {
        return {
          ok: false,
          statusCode: 404,
          requiredScope: 'pages:read',
          summary: `Consented workspace page '${pageId}' not found in Agent Index.`,
          error: `Consented workspace page '${pageId}' not found.`,
        };
      }
      sourceMarkdown = indexedPage.markdown;
      fallbackTitle = fallbackTitle || indexedPage.title;
      sourceRef = `page:${indexedPage.id}`;
    }

    if (!sourceMarkdown) {
      return {
        ok: false,
        statusCode: 400,
        requiredScope: 'pages:read',
        summary: 'Provide markdown, repo, docId, or a consented pageId to compile a Mind Map.',
        error: 'compile_markdown_mind_map requires non-empty markdown, repo, docId, or pageId.',
      };
    }

    const compiled = compileMarkdownToMindMapGraph(sourceMarkdown, {
      direction,
      fallbackTitle: fallbackTitle || undefined,
      idPrefix: 'mm_agent',
    });

    if (!compiled.ok) {
      return {
        ok: false,
        statusCode: 400,
        requiredScope: 'pages:read',
        summary: compiled.error,
        error: compiled.error,
      };
    }

    return {
      ok: true,
      statusCode: 200,
      requiredScope: 'pages:read',
      summary: `Compiled ${compiled.nodes.length}-node (${compiled.edges.length}-edge) ${compiled.direction} Mind Map from ${sourceRef} at $0.00 token cost.`,
      data: {
        sourceRef,
        direction: compiled.direction,
        nodeCount: compiled.nodes.length,
        edgeCount: compiled.edges.length,
        bounds: compiled.bounds,
        nodes: compiled.nodes.map((n) => ({
          id: n.id,
          text: n.text,
          depth: n.depth,
          blockType: n.blockType,
          checked: n.checked,
          box: n.box,
        })),
        edges: compiled.edges,
      },
    };
  }

  if (toolName === 'triage_github_changes') {
    const inlineDiff = typeof args.diffText === 'string' ? args.diffText.trim() : '';
    const inlineTitle = typeof args.title === 'string' ? args.title.trim() : '';
    if (inlineDiff || inlineTitle) {
      const verdict = classifyChangesetIntentAndRisk({
        title: inlineTitle || 'Ad-hoc changeset diff triage',
        kind: 'changeset',
        diffText: inlineDiff || null,
        touchedFiles: Array.isArray(args.touchedFiles) ? args.touchedFiles.map(String) : undefined,
      });
      return {
        ok: true,
        statusCode: 200,
        requiredScope: 'pages:read',
        summary: `Antique Intent Triage (${verdict.riskTier}): ${verdict.plainIntentSummary}`,
        data: { mode: 'inline', verdict },
      };
    }

    const repoFilter = typeof args.repo === 'string' ? args.repo.trim() : undefined;
    const digest = await getGitHubIntentTriageDigest(prisma, {
      repo: repoFilter,
      includeClosed: args.includeClosed === true,
    });
    return {
      ok: true,
      statusCode: 200,
      requiredScope: 'pages:read',
      summary: `Triaged ${digest.totalCount} GitHub change(s) at $0.00 tokens: ${digest.criticalCount} critical, ${digest.executableLogicCount} logic, ${digest.docsArchitectureCount} docs, and ${digest.routineBookkeepingCount} routine bookkeeping item(s) collapsed (${digest.collapsedNoisePercent}% noise collapsed).`,
      data: { mode: 'workspace_digest', digest },
    };
  }

  if (toolName === 'land_github_changeset') {
    const repoRaw = String(args.repo || '').trim();
    const parsedRepo = normalizeGitHubRepoInput(repoRaw);
    if (!parsedRepo) {
      return {
        ok: false,
        statusCode: 400,
        requiredScope: 'pages:write',
        summary: 'Invalid GitHub repository format (expected owner/repo).',
        error: 'Invalid GitHub repository format.',
      };
    }

    const hasWildcardRepoAccess =
      actor.isDirectHumanAdmin ||
      actor.allowedPageIds.length === 0 ||
      actor.allowedPageIds.includes('*');
    if (!hasWildcardRepoAccess) {
      const normalizedAllowed = actor.allowedPageIds.map((x) =>
        x.trim().toLowerCase().replace(/^repo:/, '')
      );
      if (!normalizedAllowed.includes(parsedRepo.fullName.toLowerCase())) {
        return {
          ok: false,
          statusCode: 403,
          requiredScope: 'pages:write',
          summary: `Blocked changeset write to '${parsedRepo.fullName}': outside caller allowedPageIds scope.`,
          error: `Caller key is not permitted to write changesets to '${parsedRepo.fullName}'.`,
        };
      }
    }

    const filesArg = Array.isArray(args.files)
      ? (args.files as Array<Record<string, unknown>>).map((f) => ({
          filePath: String(f?.filePath || ''),
          content: typeof f?.content === 'string' ? f.content : String(f?.content ?? ''),
          expectedBaseSha:
            f?.expectedBaseSha === undefined || f?.expectedBaseSha === null
              ? null
              : String(f.expectedBaseSha),
        }))
      : typeof args.filePath === 'string' && typeof args.content === 'string'
        ? [
            {
              filePath: args.filePath,
              content: args.content,
              expectedBaseSha:
                args.expectedBaseSha === undefined || args.expectedBaseSha === null
                  ? null
                  : String(args.expectedBaseSha),
            },
          ]
        : [];

    if (args.dryRun === true) {
      const dry = await dryRunCheckoutFreeChangeset(prisma, {
        repo: parsedRepo.fullName,
        branch: typeof args.branch === 'string' ? args.branch : 'main',
        commitMessage: String(args.commitMessage || ''),
        authorActor: actor.name,
        files: filesArg,
        allowDestructiveShrink: args.allowDestructiveShrink === true,
        humanConfirmedDestructive:
          actor.isDirectHumanAdmin && args.humanConfirmedDestructive === true,
        superfanRepoLock:
          typeof args.superfanRepoLock === 'string' ? args.superfanRepoLock : undefined,
      });
      return {
        ok: dry.ok,
        statusCode: dry.statusCode,
        requiredScope: 'pages:write',
        summary: dry.ok
          ? `Dry-run passed for ${parsedRepo.fullName} (${dry.triage?.riskTier}): ${dry.files?.length || 0} file(s) ready.`
          : dry.errorMessage || 'Changeset dry-run blocked.',
        ...(dry.ok ? {} : { error: dry.errorMessage }),
        data: { ...dry },
      };
    }

    const landed = await landCheckoutFreeChangeset(prisma, {
      repo: parsedRepo.fullName,
      branch: typeof args.branch === 'string' ? args.branch : 'main',
      commitMessage: String(args.commitMessage || ''),
      authorActor: actor.name,
      mode:
        args.mode === 'live_github' || args.mode === 'staged_local' ? args.mode : 'auto',
      idempotencyKey:
        typeof args.idempotencyKey === 'string' ? args.idempotencyKey : undefined,
      files: filesArg,
      allowDestructiveShrink: args.allowDestructiveShrink === true,
      // Delegated non-admin keys can NEVER bypass humanConfirmedDestructive on doc wipes!
      humanConfirmedDestructive:
        actor.isDirectHumanAdmin && args.humanConfirmedDestructive === true,
      superfanRepoLock:
        typeof args.superfanRepoLock === 'string' ? args.superfanRepoLock : undefined,
    });

    if (!landed.ok || !landed.receipt) {
      return {
        ok: false,
        statusCode: landed.statusCode,
        requiredScope: 'pages:write',
        summary: landed.errorMessage || 'Checkout-free changeset blocked.',
        error: landed.errorMessage || 'Checkout-free changeset blocked.',
        data: { errorCode: landed.errorCode },
      };
    }

    const delegationReceipt = await createDelegationReceipt(prisma, {
      actorId: actor.clientId,
      actorName: actor.name,
      toolName,
      requiredScope: 'pages:write',
      summary: `${landed.idempotentReplay ? 'Replayed idempotent' : 'Landed checkout-free'} changeset on ${landed.receipt.repoFullName}@${landed.receipt.branch} (${landed.receipt.resultCommitSha.slice(0, 8)} · ${landed.receipt.riskTier} · ${landed.receipt.beforeArchiveIds.length} SHA-256 backup(s)).`,
      targetType: 'github_changeset',
      targetId: landed.receipt.id,
      beforeSnapshot: { beforeArchiveIds: landed.receipt.beforeArchiveIds },
      afterSnapshot: { receipt: landed.receipt },
    });

    return {
      ok: true,
      statusCode: landed.statusCode,
      requiredScope: 'pages:write',
      summary: delegationReceipt.summary,
      data: {
        idempotentReplay: Boolean(landed.idempotentReplay),
        changesetReceipt: landed.receipt,
        triage: landed.triage,
      },
      receipt: delegationReceipt,
    };
  }

  if (toolName === 'rollback_github_changeset') {
    const receiptId = String(args.receiptId || '').trim();
    const targetReceipt = receiptId
      ? await prisma.gitHubChangesetReceipt.findUnique({ where: { id: receiptId } })
      : null;
    if (targetReceipt) {
      const hasWildcardRepoAccess =
        actor.isDirectHumanAdmin ||
        actor.allowedPageIds.length === 0 ||
        actor.allowedPageIds.includes('*');
      if (!hasWildcardRepoAccess) {
        const normalizedAllowed = actor.allowedPageIds.map((x) =>
          x.trim().toLowerCase().replace(/^repo:/, '')
        );
        if (!normalizedAllowed.includes(targetReceipt.repoFullName.toLowerCase())) {
          return {
            ok: false,
            statusCode: 403,
            requiredScope: 'compactor:restore',
            summary: `Blocked rollback on '${targetReceipt.repoFullName}': outside caller allowedPageIds scope.`,
            error: `Caller key is not permitted to roll back changesets on '${targetReceipt.repoFullName}'.`,
          };
        }
      }
    }

    const rolled = await rollbackCheckoutFreeChangeset(prisma, {
      receiptId,
      actorName: actor.name,
      forceOverrideNewerEdits:
        actor.isDirectHumanAdmin && args.forceOverrideNewerEdits === true,
    });
    if (!rolled.ok) {
      return {
        ok: false,
        statusCode: rolled.statusCode,
        requiredScope: 'compactor:restore',
        summary: rolled.errorMessage || 'Changeset rollback blocked.',
        error: rolled.errorMessage || 'Changeset rollback blocked.',
        data: { errorCode: rolled.errorCode },
      };
    }

    const delegationReceipt = await createDelegationReceipt(prisma, {
      actorId: actor.clientId,
      actorName: actor.name,
      toolName,
      requiredScope: 'compactor:restore',
      summary: `Restored ${rolled.restoredFilesCount || 0} file(s) from SHA-256 verified pre-write vault for changeset '${receiptId}'.`,
      targetType: 'github_changeset_rollback',
      targetId: receiptId,
      beforeSnapshot: { receiptId },
      afterSnapshot: { rollbackReceipt: rolled.rollbackReceipt },
    });

    return {
      ok: true,
      statusCode: 200,
      requiredScope: 'compactor:restore',
      summary: delegationReceipt.summary,
      data: { ...rolled },
      receipt: delegationReceipt,
    };
  }

  if (toolName === 'run_repo_superfan_sweep') {
    const superfanIdOrSlug =
      typeof args.superfanIdOrSlug === 'string' ? args.superfanIdOrSlug.trim() : '';
    const requestedRepo =
      typeof args.requestedRepo === 'string' ? args.requestedRepo.trim() : undefined;

    if (!superfanIdOrSlug || superfanIdOrSlug === 'all') {
      const all = await sweepAllRepoSuperfans(prisma);
      return {
        ok: true,
        statusCode: 200,
        requiredScope: 'pages:read',
        summary: `Completed deterministic $0.00-token sweep across ${all.sweptCount} Repo-Scoped Superfan watcher(s).`,
        data: { ...all },
      };
    }

    const single = await runSingleSuperfanSweep(prisma, {
      superfanIdOrSlug,
      requestedRepo,
      escalateCriticalToBoard: args.escalateCriticalToBoard === true,
    });

    if (!single.ok) {
      return {
        ok: false,
        statusCode: single.statusCode,
        requiredScope: 'pages:read',
        summary: single.errorMessage || 'Superfan sweep blocked.',
        error: single.errorMessage || 'Superfan sweep blocked.',
        data: { errorCode: single.errorCode },
      };
    }

    return {
      ok: true,
      statusCode: 200,
      requiredScope: 'pages:read',
      summary: single.verdict?.summaryLine || 'Superfan sweep completed.',
      data: { ...single },
    };
  }

  if (toolName === 'upsert_repo_superfan') {
    const parsedTargetRepo = normalizeGitHubRepoInput(String(args.repo || ''));
    const hasWildcardRepoAccess =
      actor.isDirectHumanAdmin ||
      actor.allowedPageIds.length === 0 ||
      actor.allowedPageIds.includes('*');
    if (parsedTargetRepo && !hasWildcardRepoAccess) {
      const normalizedAllowed = actor.allowedPageIds.map((x) =>
        x.trim().toLowerCase().replace(/^repo:/, '')
      );
      if (!normalizedAllowed.includes(parsedTargetRepo.fullName.toLowerCase())) {
        return {
          ok: false,
          statusCode: 403,
          requiredScope: 'policy:write',
          summary: `Blocked Superfan upsert on '${parsedTargetRepo.fullName}': outside caller allowedPageIds scope.`,
          error: `Caller key is not permitted to configure Superfans for '${parsedTargetRepo.fullName}'.`,
        };
      }
    }
    try {
      const saved = await upsertRepoSuperfan(prisma, {
        id: typeof args.id === 'string' && args.id.trim() ? args.id.trim() : undefined,
        name: String(args.name || ''),
        repo: String(args.repo || ''),
        branch: typeof args.branch === 'string' ? args.branch : undefined,
        focusArea: typeof args.focusArea === 'string' ? args.focusArea : undefined,
        watchedPaths: Array.isArray(args.watchedPaths)
          ? args.watchedPaths.map(String)
          : undefined,
        invariants: Array.isArray(args.invariants)
          ? args.invariants.map(String)
          : undefined,
        autoCollapseRoutine:
          typeof args.autoCollapseRoutine === 'boolean' ? args.autoCollapseRoutine : undefined,
        enabled: typeof args.enabled === 'boolean' ? args.enabled : undefined,
      });

      const all = await listRepoSuperfans(prisma);
      return {
        ok: true,
        statusCode: 201,
        requiredScope: 'policy:write',
        summary: `Configured Repo-Scoped Superfan '${saved.name}' strictly locked to ${saved.repoFullName}.`,
        data: { superfan: saved, totalSuperfans: all.length },
      };
    } catch (err) {
      return {
        ok: false,
        statusCode: 400,
        requiredScope: 'policy:write',
        summary: err instanceof Error ? err.message : 'Unable to save Superfan profile.',
        error: err instanceof Error ? err.message : 'Unable to save Superfan profile.',
      };
    }
  }

  return {
    ok: false,
    statusCode: 404,
    summary: `Unknown delegation tool '${toolName}'.`,
    error: `Unknown tool '${toolName}'.`,
  };
}

// ---------------------------------------------------------------------------
// 5. In-App Delegation Copilot (Gemini 4 Hydrogen + Server-Side Tool Calling)
// ---------------------------------------------------------------------------

const DELEGATION_FUNCTION_DECLARATIONS: FunctionDeclaration[] = [
  {
    name: 'get_workspace_policies',
    description:
      'Read current global Compactor & Board Clerk policy settings plus all per-project policy overrides.',
    parameters: { type: Type.OBJECT, properties: {} },
  },
  {
    name: 'update_workspace_policy',
    description:
      'Update global Compactor or Board Clerk rules (e.g. retirementWaitHours, activeCap, editCooldownMinutes, maxDetailsChars, maxPageChars, ownerPageStateMaxChars, ownerPageBodyMaxChars, queueMaxChars, requireApprovalForRetirement, protectedPatterns).',
    parameters: {
      type: Type.OBJECT,
      properties: {
        autoEnabled: { type: Type.BOOLEAN },
        maxPageChars: { type: Type.NUMBER },
        targetDigestChars: { type: Type.NUMBER },
        staleDays: { type: Type.NUMBER },
        editCooldownMinutes: { type: Type.NUMBER },
        clerkEnabled: { type: Type.BOOLEAN },
        activeCap: { type: Type.NUMBER },
        maxDetailsChars: { type: Type.NUMBER },
        retirementWaitHours: { type: Type.NUMBER },
        maxCommentsBeforeRotation: { type: Type.NUMBER },
        ownerPageStateMaxChars: { type: Type.NUMBER },
        ownerPageBodyMaxChars: { type: Type.NUMBER },
        queueMaxChars: { type: Type.NUMBER },
        requireApprovalForRetirement: { type: Type.BOOLEAN },
        protectedPatterns: { type: Type.ARRAY, items: { type: Type.STRING } },
      },
    },
  },
  {
    name: 'list_project_policy_overrides',
    description: 'List all per-project rule overrides layered over global workspace defaults.',
    parameters: { type: Type.OBJECT, properties: {} },
  },
  {
    name: 'upsert_project_policy_override',
    description:
      'Create or update per-project rule overrides for a specific project (only specify fields to override; omit inherited fields).',
    parameters: {
      type: Type.OBJECT,
      properties: {
        projectId: { type: Type.STRING, description: 'Project page ID or project slug (e.g. x4_AiLive or page_proj_...)' },
        projectTitle: { type: Type.STRING, description: 'Human-readable project name' },
        autoEnabled: { type: Type.BOOLEAN },
        maxPageChars: { type: Type.NUMBER },
        targetDigestChars: { type: Type.NUMBER },
        staleDays: { type: Type.NUMBER },
        editCooldownMinutes: { type: Type.NUMBER },
        retirementWaitHours: { type: Type.NUMBER },
        activeCap: { type: Type.NUMBER },
        maxDetailsChars: { type: Type.NUMBER },
        ownerPageStateMaxChars: { type: Type.NUMBER },
        ownerPageBodyMaxChars: { type: Type.NUMBER },
        queueMaxChars: { type: Type.NUMBER },
        requireApprovalForRetirement: { type: Type.BOOLEAN },
        protectedPatterns: { type: Type.ARRAY, items: { type: Type.STRING } },
      },
      required: ['projectId'],
    },
  },
  {
    name: 'delete_project_policy_override',
    description: 'Delete a per-project rule override so the project inherits global defaults again.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        projectId: { type: Type.STRING },
      },
      required: ['projectId'],
    },
  },
  {
    name: 'run_board_clerk',
    description:
      'Run the deterministic Board Clerk in dry_run (preview) or execute (trim >300 char Details, flag >30 comment rows, stage 6h retirement batch).',
    parameters: {
      type: Type.OBJECT,
      properties: {
        mode: { type: Type.STRING, description: 'dry_run or execute' },
      },
    },
  },
  {
    name: 'approve_clerk_retirement_batch',
    description:
      'Approve and retire verified Agent Board threads that passed the 6-hour wait and 30-minute cooldown into the SHA-256 Cold Archive.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        threadIds: { type: Type.ARRAY, items: { type: Type.STRING } },
      },
      required: ['threadIds'],
    },
  },
  {
    name: 'compact_page_to_digest',
    description:
      'Compact a specific Folio page into the Cold Archive Vault (preserves STATE verbatim on owner pages, digests regular notes).',
    parameters: {
      type: Type.OBJECT,
      properties: {
        pageId: { type: Type.STRING },
        compactionMode: { type: Type.STRING, description: 'auto, strict_verbatim_state, or ai_digest' },
        ignoreCooldown: { type: Type.BOOLEAN },
      },
      required: ['pageId'],
    },
  },
  {
    name: 'restore_compacted_page',
    description: 'Restore a compacted page back to its SHA-256-verified verbatim original by archiveId.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        archiveId: { type: Type.STRING },
      },
      required: ['archiveId'],
    },
  },
  {
    name: 'list_mcp_clients',
    description:
      'List Folio In-App Model and all external MCP/API keys with their granular read/write capabilities and rate limits.',
    parameters: { type: Type.OBJECT, properties: {} },
  },
  {
    name: 'create_mcp_client_key',
    description:
      'Create a new scoped external MCP/API key for Claude, Codex, Gemini, ChatGPT, or custom agent. Returns a one-time Bearer token in the receipt.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        name: { type: Type.STRING, description: 'Key display name, e.g. Codex Read-Only Reviewer' },
        providerType: {
          type: Type.STRING,
          description: 'claude, codex, gemini_antigravity, chatgpt, or custom',
        },
        presetId: {
          type: Type.STRING,
          description: 'Optional preset: read_only, builder, board_clerk, full_delegate',
        },
        scopes: {
          type: Type.ARRAY,
          items: { type: Type.STRING },
          description:
            'Explicit granular capabilities: pages:read, pages:write, board:read, board:write, compactor:read, compactor:run, compactor:restore, clerk:read, clerk:run, clerk:approve, policy:read, policy:write, keys:read, keys:write',
        },
        maxWritesPerHour: { type: Type.NUMBER },
        allowedPageIds: { type: Type.ARRAY, items: { type: Type.STRING } },
      },
      required: ['name'],
    },
  },
  {
    name: 'update_mcp_client_permissions',
    description:
      'Modify scopes, preset, hourly write limit, or enabled state of an existing external MCP/API key. Cannot modify folio-in-app-copilot.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        targetId: { type: Type.STRING, description: 'Key ID, clientId, or name' },
        enabled: { type: Type.BOOLEAN },
        presetId: { type: Type.STRING, description: 'read_only, builder, board_clerk, or full_delegate' },
        scopes: { type: Type.ARRAY, items: { type: Type.STRING } },
        maxWritesPerHour: { type: Type.NUMBER },
        allowedPageIds: { type: Type.ARRAY, items: { type: Type.STRING } },
      },
      required: ['targetId'],
    },
  },
  {
    name: 'revoke_mcp_client_tokens',
    description: 'Pause an external MCP key and revoke all its active Bearer tokens.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        targetId: { type: Type.STRING },
      },
      required: ['targetId'],
    },
  },
  {
    name: 'list_handoff_threads',
    description: 'List Agent Board handoff threads with optional status or assignee filter.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        status: { type: Type.STRING, description: 'open, claimed, blocked, or resolved' },
        toAgent: { type: Type.STRING },
        includeArchived: { type: Type.BOOLEAN },
      },
    },
  },
  {
    name: 'create_handoff_thread',
    description: 'Create a new Agent Board handoff thread assigning work to Claude, Codex, Gemini, or Human.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        title: { type: Type.STRING },
        toAgent: { type: Type.STRING },
        fromAgent: { type: Type.STRING },
        awaitingActor: { type: Type.STRING },
        priority: { type: Type.STRING, description: 'critical, high, medium, or low' },
        kind: { type: Type.STRING, description: 'handoff, blocker, friction, issue, or note' },
        summary: { type: Type.STRING, description: 'Concise <=300 char Details summary' },
        initialMessage: { type: Type.STRING },
      },
      required: ['title'],
    },
  },
  {
    name: 'update_handoff_thread',
    description:
      'Update an Agent Board thread status, assignee (toAgent), awaitingActor, verdict (PENDING/VERIFIED/WITHDRAWN/SUPERSEDED), priority, or summary.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        threadId: { type: Type.STRING },
        status: { type: Type.STRING },
        toAgent: { type: Type.STRING },
        awaitingActor: { type: Type.STRING },
        verdict: { type: Type.STRING },
        priority: { type: Type.STRING },
        summary: { type: Type.STRING },
        lastCommitSha: { type: Type.STRING },
      },
      required: ['threadId'],
    },
  },
  {
    name: 'claim_handoff_thread',
    description: 'Claim an open Agent Board thread for a specific agent.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        threadId: { type: Type.STRING },
        agentName: { type: Type.STRING },
      },
      required: ['threadId', 'agentName'],
    },
  },
  {
    name: 'post_agent_message',
    description: 'Post a comment, handoff note, blocker, or resolution message on an Agent Board thread.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        threadId: { type: Type.STRING },
        bodyMarkdown: { type: Type.STRING },
        messageType: { type: Type.STRING },
      },
      required: ['threadId', 'bodyMarkdown'],
    },
  },
  {
    name: 'list_guardrail_rules',
    description:
      'List universal Enforcement Rules (wip_cap, require_lock, require_proof, optimistic_concurrency, require_fields, brief_invariant) for a project or workspace.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        projectId: { type: Type.STRING, description: 'Optional project ID/slug or "global"' },
      },
    },
  },
  {
    name: 'upsert_guardrail_rule',
    description:
      'Create or update a deterministic Enforcement Rule to prevent LLM behavioral drift across Folio MCP writes, external CLI/deploy/git hooks, or bounded resume-brief invariants.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        id: { type: Type.STRING, description: 'Provide id to update an existing rule; omit to create new' },
        projectId: { type: Type.STRING, description: '"global" or a specific project ID/slug' },
        name: { type: Type.STRING, description: 'Clear human-readable rule name' },
        description: { type: Type.STRING },
        ruleType: {
          type: Type.STRING,
          description:
            'wip_cap | require_lock | require_proof | optimistic_concurrency | require_fields | brief_invariant | require_session_awareness | anti_monolith_drift | recursive_handoff_contract',
        },
        enforcementPlane: {
          type: Type.STRING,
          description: 'folio_mcp | external_hook | both | brief_only',
        },
        targetActions: {
          type: Type.ARRAY,
          items: { type: Type.STRING },
          description:
            'MCP tool names (e.g. create_handoff_thread, update_handoff_thread) or external hook actions (e.g. deploy, git_push) or ["*"]',
        },
        config: {
          type: Type.OBJECT,
          description:
            'Primitive-specific JSON config (e.g. { maxCount: 4 } for wip_cap, { lockKey: "deploy-lock" } for require_lock, { proofKind: "full_test_suite", maxAgeMinutes: 120 } for require_proof, { requiredFields: ["summary", "lastCommitSha"] } for require_fields, { invariantText: "..." } for brief_invariant)',
        },
        severity: { type: Type.STRING, description: 'block or warn' },
        enabled: { type: Type.BOOLEAN },
      },
      required: ['name', 'ruleType'],
    },
  },
  {
    name: 'delete_guardrail_rule',
    description: 'Delete an Enforcement Rule by id (reverts any linked enforced incidents to agreed).',
    parameters: {
      type: Type.OBJECT,
      properties: {
        id: { type: Type.STRING },
      },
      required: ['id'],
    },
  },
  {
    name: 'list_guardrail_incidents',
    description: 'List Drift Incidents (GR-1, GR-2, ...) and see which ones are open, agreed, or code-enforced.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        projectId: { type: Type.STRING },
      },
    },
  },
  {
    name: 'upsert_guardrail_incident',
    description:
      'Log a new Drift Incident or update/promote an existing one. Note: status can only be set to "enforced" when linkedRuleId points to an active Enforcement Rule.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        id: { type: Type.STRING },
        projectId: { type: Type.STRING },
        title: { type: Type.STRING },
        summary: { type: Type.STRING },
        causedBy: { type: Type.STRING },
        evidence: { type: Type.STRING },
        impact: { type: Type.STRING },
        counterpartyResponse: { type: Type.STRING },
        agreedRule: { type: Type.STRING },
        enforcementMode: {
          type: Type.STRING,
          description: 'unassigned | folio_mcp_gate | external_hook | brief_invariant',
        },
        linkedRuleId: { type: Type.STRING },
        status: { type: Type.STRING, description: 'open | agreed | enforced | wont_fix' },
      },
      required: ['title'],
    },
  },
  {
    name: 'manage_resource_lock',
    description: 'Acquire or release an atomic TTL resource lock (e.g. deploy-lock, schema-migration).',
    parameters: {
      type: Type.OBJECT,
      properties: {
        operation: { type: Type.STRING, description: 'acquire or release' },
        projectId: { type: Type.STRING },
        lockKey: { type: Type.STRING },
        holderActor: { type: Type.STRING },
        purpose: { type: Type.STRING },
        ttlMinutes: { type: Type.NUMBER },
        force: { type: Type.BOOLEAN },
      },
      required: ['operation', 'lockKey'],
    },
  },
  {
    name: 'test_enforcement_gate',
    description:
      'Dry-run the live deterministic Guardrail Gate for a specific plane, project, action, actor, and subjectRef without mutating state.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        plane: { type: Type.STRING, description: 'folio_mcp or external_hook' },
        projectId: { type: Type.STRING },
        action: { type: Type.STRING },
        actor: { type: Type.STRING },
        subjectRef: { type: Type.STRING },
      },
      required: ['action'],
    },
  },
  {
    name: 'list_github_connectors',
    description:
      'List connected GitHub repositories, their auto-sync intervals, last sync status, and mirrored Notion-style doc counts.',
    parameters: { type: Type.OBJECT, properties: {} },
  },
  {
    name: 'upsert_github_connector',
    description:
      'Connect or update a GitHub repository to auto-mirror issues, PRs, releases, and Markdown docs into Notion-style Folio pages automatically.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        repo: { type: Type.STRING, description: 'GitHub repository as owner/repo or https://github.com/owner/repo' },
        branch: { type: Type.STRING, description: 'Branch to mirror (default main)' },
        direction: { type: Type.STRING, description: 'github_to_folio (recommended read-only mirror), bidirectional, or folio_to_github' },
        docsPath: { type: Type.STRING, description: 'Comma-separated repo folders to mirror Markdown from (default docs; root README/CHANGELOG always mirrored; use * for all .md)' },
        autoSyncEnabled: { type: Type.BOOLEAN, description: 'Automatically poll GitHub in the background' },
        autoSyncIntervalMinutes: { type: Type.NUMBER, description: 'Background poll interval in minutes (default 5)' },
        mirrorToNotionPages: { type: Type.BOOLEAN, description: 'Format mirrored repo docs & overview as Notion-style readable pages' },
        syncReleases: { type: Type.BOOLEAN, description: 'Mirror GitHub Releases automatically' },
        enabled: { type: Type.BOOLEAN },
        syncNow: { type: Type.BOOLEAN, description: 'Trigger an immediate GitHub pull right after saving (default true)' },
      },
      required: ['repo'],
    },
  },
  {
    name: 'sync_github_connector',
    description:
      'Trigger a live GitHub API pull immediately for one connected repo (by repo or connectorId) or all enabled connectors.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        connectorId: { type: Type.STRING },
        repo: { type: Type.STRING, description: 'Optional owner/repo to sync' },
      },
    },
  },
  {
    name: 'query_github_mirror',
    description:
      'Read auto-mirrored Notion-formatted GitHub docs, repository overviews, tracked issues/PRs, and releases stored in Folio.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        repo: { type: Type.STRING, description: 'Optional owner/repo filter' },
        query: { type: Type.STRING, description: 'Optional search text' },
      },
    },
  },
  {
    name: 'fetch_github_repo_live',
    description:
      'Query the live GitHub REST API directly for recent commits, a specific file, open issues/PRs, releases, or repo metadata.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        repo: { type: Type.STRING, description: 'owner/repo or GitHub URL' },
        resource: { type: Type.STRING, description: 'commits | file | issues | releases | repo_info' },
        path: { type: Type.STRING, description: 'File path when resource=file (default README.md)' },
        branch: { type: Type.STRING },
        limit: { type: Type.NUMBER },
      },
      required: ['repo', 'resource'],
    },
  },
  {
    name: 'create_github_issue_or_comment',
    description:
      'Open a new GitHub issue or post a comment on an existing GitHub issue directly via the GitHub API.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        repo: { type: Type.STRING, description: 'owner/repo' },
        action: { type: Type.STRING, description: 'create_issue or comment_issue' },
        title: { type: Type.STRING, description: 'Required when action=create_issue' },
        body: { type: Type.STRING, description: 'Markdown body' },
        issueNumber: { type: Type.NUMBER, description: 'Required when action=comment_issue' },
        labels: { type: Type.ARRAY, items: { type: Type.STRING } },
      },
      required: ['repo', 'action', 'body'],
    },
  },
  {
    name: 'get_github_devops_digest',
    description:
      'Read Phase 1 GitHub Actions plain-language incident digest (e.g. 30 failures collapsed into 1 root cause), workflow catalogue, self-hosted runner registry, and GitHub Pro billing/allowance report ($0 LLM sync cost).',
    parameters: {
      type: Type.OBJECT,
      properties: {
        repo: { type: Type.STRING, description: 'Optional repository filter (e.g. Deckwright)' },
        syncLive: { type: Type.BOOLEAN, description: 'Pull fresh workflow runs from connected GitHub repos first' },
      },
    },
  },
  {
    name: 'plan_self_hosted_runner_pilot',
    description:
      'Run Phase 2 dry-run compatibility, security (T10 public/fork check), and RAM safety check (T08) for routing a GitHub workflow onto a self-hosted machine such as the 3x3 Mini-PC or Ryzen Desktop, returning the pilot YAML patch and setup script.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        workflowIdOrRepo: { type: Type.STRING, description: 'Workflow ID, repo name (e.g. Deckwright), or workflow name' },
        runnerIdOrName: { type: Type.STRING, description: 'Runner ID or name (e.g. "Mini-PC", "Desktop", "Hetzner")' },
      },
      required: ['workflowIdOrRepo'],
    },
  },
  {
    name: 'upsert_self_hosted_runner',
    description:
      'Register or update a Phase 2 self-hosted GitHub Actions runner profile (e.g. College 3x3 Mini-PC or Ryzen Desktop) and its online/paused/offline status.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        id: { type: Type.STRING, description: 'Optional existing runner ID when updating' },
        name: { type: Type.STRING, description: 'Display name, e.g. College 3x3 Mini-PC' },
        hostKind: { type: Type.STRING, description: 'mini_pc, desktop, hetzner_vps, or other' },
        os: { type: Type.STRING, description: 'linux, windows, or macos' },
        arch: { type: Type.STRING, description: 'x64 or arm64' },
        ramGb: { type: Type.NUMBER },
        cpuCores: { type: Type.NUMBER },
        hasGpu: { type: Type.BOOLEAN },
        sharedWithProductionApp: { type: Type.BOOLEAN },
        status: { type: Type.STRING, description: 'online, offline, busy, or paused' },
        maxConcurrentJobs: { type: Type.NUMBER },
        notes: { type: Type.STRING },
      },
      required: ['name'],
    },
  },
  {
    name: 'compile_markdown_mind_map',
    description:
      'Deterministically compiles any mirrored GitHub doc (by repo or docId), consented workspace page (by pageId), or raw Markdown into a positioned LR/TB AFFiNE-style Mind Map node & edge graph ($0.00 token cost).',
    parameters: {
      type: Type.OBJECT,
      properties: {
        repo: { type: Type.STRING, description: 'Optional mirrored GitHub repo name or query (e.g. X4_Forge or Deckwright)' },
        docId: { type: Type.STRING, description: 'Optional specific GitHubMirroredDoc id' },
        pageId: { type: Type.STRING, description: 'Optional consented workspace pageId in Agent Index' },
        markdown: { type: Type.STRING, description: 'Optional raw Markdown outline or README text to compile' },
        title: { type: Type.STRING, description: 'Optional root Mind Map title' },
        direction: { type: Type.STRING, description: 'LR (horizontal) or TB (top-down)' },
      },
    },
  },
  {
    name: 'triage_github_changes',
    description:
      'Run deterministic $0.00-token Antique-style Intent & Risk Triage across open GitHub PRs/issues/changesets (or an inline unified diff), separating collapsible routine bookkeeping from executable logic and critical surfaces.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        repo: { type: Type.STRING, description: 'Optional repository filter (e.g. Deckwright or X4_Forge)' },
        includeClosed: { type: Type.BOOLEAN },
        title: { type: Type.STRING, description: 'Optional inline PR/commit title when triaging an ad-hoc diff' },
        diffText: { type: Type.STRING, description: 'Optional inline unified diff text to classify' },
        touchedFiles: { type: Type.ARRAY, items: { type: Type.STRING } },
      },
    },
  },
  {
    name: 'land_github_changeset',
    description:
      'Land a Scion-style checkout-free changeset (without cloning .git) protected by CAS expectedBaseSha, path/secret firewall, anti-truncation Doc-Wipe Guard, and atomic SHA-256 pre-write verbatim backup.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        repo: { type: Type.STRING, description: 'Target GitHub repository as owner/repo' },
        branch: { type: Type.STRING, description: 'Target branch (default main)' },
        commitMessage: { type: Type.STRING, description: 'Clear commit intent message' },
        filePath: { type: Type.STRING, description: 'Single-file shortcut path (e.g. README.md)' },
        content: { type: Type.STRING, description: 'Single-file full UTF-8 content' },
        expectedBaseSha: { type: Type.STRING, description: 'Required CAS base SHA for existing files, or CREATE_ONLY for new files' },
        idempotencyKey: { type: Type.STRING, description: 'Optional idempotency key for safe retries' },
        dryRun: { type: Type.BOOLEAN, description: 'Validate CAS, Doc-Wipe Guard, and risk tier without writing' },
        mode: { type: Type.STRING, description: 'auto | staged_local | live_github' },
      },
      required: ['repo', 'commitMessage'],
    },
  },
  {
    name: 'rollback_github_changeset',
    description:
      'Atomically roll back a landed checkout-free changeset by restoring its SHA-256-verified pre-write verbatim snapshot.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        receiptId: { type: Type.STRING, description: 'GitHubChangesetReceipt id to restore' },
      },
      required: ['receiptId'],
    },
  },
  {
    name: 'run_repo_superfan_sweep',
    description:
      'Run a deterministic $0.00-token health & doc-integrity sweep for one Repo-Scoped Superfan watcher (strictly locked to its repository) or "all".',
    parameters: {
      type: Type.OBJECT,
      properties: {
        superfanIdOrSlug: { type: Type.STRING, description: 'Superfan id, slug, repo name, or "all"' },
        requestedRepo: { type: Type.STRING, description: 'Optional repo assertion (fails with 403 if outside Superfan scope)' },
        escalateCriticalToBoard: { type: Type.BOOLEAN },
      },
    },
  },
  {
    name: 'upsert_repo_superfan',
    description:
      'Create or update a Repo-Scoped Superfan watcher locked to a single GitHub repository.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        id: { type: Type.STRING },
        name: { type: Type.STRING },
        repo: { type: Type.STRING, description: 'Repository owner/repo this Superfan is strictly locked to' },
        branch: { type: Type.STRING },
        focusArea: { type: Type.STRING, description: 'doc_integrity_and_ci | release_gate | security_and_schema' },
        watchedPaths: { type: Type.ARRAY, items: { type: Type.STRING } },
        invariants: { type: Type.ARRAY, items: { type: Type.STRING } },
        enabled: { type: Type.BOOLEAN },
      },
      required: ['name', 'repo'],
    },
  },
];

export async function runInAppDelegationCopilot(
  prisma: PrismaClient,
  input: {
    instruction: string;
    history?: Array<{ role: 'user' | 'model'; text: string }>;
    onBoardEvent?: (payload: Record<string, unknown>) => void;
  }
): Promise<DelegationRunResponse> {
  const actor = await getInAppCopilotContext(prisma);
  const actorCapabilities = resolveEffectiveCapabilities(actor.scopes);
  const modelName = 'gemini-4-hydrogen';

  if (!actor.enabled) {
    return {
      reply:
        'Folio In-App Model is currently paused in your Unified Permission Matrix. Re-enable it in Settings → Permissions to run delegated commands.',
      receipts: [],
      blockedActions: [
        {
          toolName: 'delegate',
          requiredScope: 'enabled',
          reason: 'Folio In-App Model is paused in the Permission Matrix.',
        },
      ],
      actorCapabilities,
      toolCallsExecuted: [],
      modelUsed: modelName,
    };
  }

  const apiKey = process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY || '';
  if (!apiKey) {
    return {
      reply:
        'GEMINI_API_KEY is not configured on the server, so natural-language delegation cannot reach Gemini right now. You can still adjust permissions, policies, and overrides directly in the Permission Matrix and Compactor screens.',
      receipts: [],
      blockedActions: [],
      actorCapabilities,
      toolCallsExecuted: [],
      modelUsed: 'unconfigured',
    };
  }

  const ai = new GoogleGenAI({
    apiKey,
    httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
  });

  const systemInstruction = [
    'You are Folio Delegate, the built-in operator copilot inside Folio.',
    'The user prefers delegating workspace tasks in plain English instead of clicking through menus.',
    'Execute requested actions immediately using the provided tools — every mutating tool automatically records a Change Receipt with 1-click Undo.',
    `Your current server-enforced capabilities are: ${actorCapabilities.length > 0 ? actorCapabilities.join(', ') : 'NONE (all capabilities revoked)'}.`,
    'Rules:',
    '- Always inspect current state first if you need an ID (e.g. list_handoff_threads, list_mcp_clients, list_guardrail_rules, list_guardrail_incidents, list_github_connectors, get_github_devops_digest, or get_workspace_policies) before mutating.',
    '- When the user asks to mirror, watch, summarize, or interact with a GitHub repo, use list_github_connectors, upsert_github_connector, sync_github_connector, query_github_mirror, fetch_github_repo_live, or create_github_issue_or_comment.',
    '- When the user asks why GitHub Actions failed, what is costing compute minutes, or how to route workflows onto their self-hosted 3x3 Mini-PC or Desktop, use get_github_devops_digest, plan_self_hosted_runner_pilot, and upsert_self_hosted_runner.',
    '- When the user asks to map, visualize, or inspect a mirrored GitHub README/spec or workspace page as a Mind Map, use compile_markdown_mind_map ($0 token cost).',
    '- When the user asks to enforce a workflow rule or prevent an LLM from repeating a mistake, create a deterministic Enforcement Rule via upsert_guardrail_rule (choosing the right primitive: wip_cap, require_lock, require_proof, optimistic_concurrency, require_fields, or brief_invariant) and link any related Drift Incident.',
    '- Never claim an action succeeded if a tool returned ok=false or blocked=true. Report the exact missing capability cleanly.',
    '- Never attempt to modify your own permissions (folio-in-app-copilot); tell the user to toggle those in the Unified Permission Matrix.',
    '- Keep your final response crisp, factual, and 2-4 sentences summarizing exactly what changed or what was blocked.',
  ].join('\n');

  const contents: Array<{ role: 'user' | 'model'; parts: Array<Record<string, unknown>> }> = [];
  for (const h of (input.history || []).slice(-6)) {
    contents.push({
      role: h.role === 'model' ? 'model' : 'user',
      parts: [{ text: h.text.slice(0, 2000) }],
    });
  }
  contents.push({
    role: 'user',
    parts: [{ text: input.instruction.slice(0, 4000) }],
  });

  const receipts: DelegationReceiptRecord[] = [];
  const blockedActions: DelegationBlockedAction[] = [];
  const toolCallsExecuted: DelegationRunResponse['toolCallsExecuted'] = [];

  let finalText = '';

  for (let round = 0; round < 6; round++) {
    const response = await ai.models.generateContent({
      model: modelName,
      contents: contents as never,
      config: {
        systemInstruction,
        temperature: 0.1,
        tools: [{ functionDeclarations: DELEGATION_FUNCTION_DECLARATIONS }],
      },
    });

    const functionCalls = response.functionCalls || [];
    if (functionCalls.length === 0) {
      finalText = response.text || '';
      break;
    }

    const modelParts: Array<Record<string, unknown>> = [];
    const responseParts: Array<Record<string, unknown>> = [];

    for (const call of functionCalls) {
      const toolName = call.name || '';
      const args = (call.args || {}) as Record<string, unknown>;
      modelParts.push({ functionCall: { name: toolName, args } });

      const result = await executeDelegatedTool(prisma, {
        actor,
        toolName,
        args,
        onBoardEvent: input.onBoardEvent,
      });

      if (result.receipt) {
        receipts.push(result.receipt);
      }
      if (!result.ok && result.statusCode === 403) {
        blockedActions.push({
          toolName,
          requiredScope: result.requiredScope || 'permission',
          reason: result.error || result.summary,
        });
      }
      toolCallsExecuted.push({
        toolName,
        ok: result.ok,
        summary: result.summary,
        receiptId: result.receipt?.id,
        blockedReason: !result.ok ? result.error : undefined,
        requiredScope: result.requiredScope,
      });

      responseParts.push({
        functionResponse: {
          name: toolName,
          response: {
            ok: result.ok,
            statusCode: result.statusCode,
            summary: result.summary,
            error: result.error || null,
            requiredScope: result.requiredScope || null,
            receiptId: result.receipt?.id || null,
            data: result.data || null,
          },
        },
      });
    }

    contents.push({ role: 'model', parts: modelParts });
    contents.push({ role: 'user', parts: responseParts });
  }

  if (!finalText) {
    if (receipts.length > 0) {
      finalText = `Done — executed ${receipts.length} change(s): ${receipts.map((r) => r.summary).join('; ')}.`;
    } else if (blockedActions.length > 0) {
      finalText = `Blocked by Permission Matrix: ${blockedActions.map((b) => b.reason).join(' ')}`;
    } else {
      finalText = 'Completed inspection with no changes required.';
    }
  }

  return {
    reply: finalText,
    receipts,
    blockedActions,
    actorCapabilities,
    toolCallsExecuted,
    modelUsed: modelName,
  };
}
