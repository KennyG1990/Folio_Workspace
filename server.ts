import 'dotenv/config';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import express, { type Request, type Response, type NextFunction } from 'express';
import { PrismaClient } from '@prisma/client';
import { WebSocketServer, WebSocket } from 'ws';
import { z } from 'zod';
import {
  ALL_AGENT_CAPABILITIES,
  IN_APP_COPILOT_CLIENT_ID,
  checkToolCapabilityAccess,
  getRequiredCapabilityForTool,
  hasAnyMcpCapability,
  hasCapability,
  isMutatingMcpToolCall,
  normalizePersistedScopes,
} from './src/lib/agentPermissions';
import {
  deleteProjectPolicyOverride,
  ensureInAppCopilotActor,
  executeDelegatedTool,
  getInAppCopilotContext,
  listDelegationReceipts,
  listPermissionActors,
  listProjectPolicyOverrides,
  runInAppDelegationCopilot,
  undoDelegationReceipt,
  updateActorPermissions,
  upsertProjectPolicyOverride,
  type DelegationActorContext,
} from './src/server/delegationService';
import {
  acquireResourceLock,
  deleteEnforcementRule,
  evaluateLiveGate,
  getCompiledBriefInvariants,
  getGuardrailsOverview,
  listActiveResourceLocks,
  listEnforcementRules,
  listGateProofReceipts,
  listGuardrailIncidents,
  recordGateProofReceipt,
  releaseResourceLock,
  upsertEnforcementRule,
  upsertGuardrailIncident,
} from './src/server/guardrailService';
import {
  bootstrapAgentSessionAwareness,
  getMissionControlOverview,
  ingestAndShardMonolith,
  syncNotionMissionControlBoards,
} from './src/server/missionControlService';
import {
  getAutonomyPilotOverview,
  getPinnedBootstrapManifest,
  raiseTestDispute,
  reassignOrphanedResourceLock,
  recordAutonomyMetricEntry,
  recordTaskFailureAttempt,
  runLiveComplianceMatrix,
  updateAutonomyPilotConfig,
} from './src/server/autonomyPilotService';
import {
  ensureDefaultAiRouteRules,
  getAiProviderStatuses,
  isSafeAiEndpointUrl,
  runAiAssist,
} from './src/server/aiRouter';
import {
  getAgentOperationsMetrics,
  getAgentThreadDetail,
  listAgentChannels,
  listAgentThreads,
  seedDefaultAgentBoard,
} from './src/server/agentBoard';
import {
  completeGitHubOAuthCallback,
  connectGitHubWithToken,
  consumeGitHubOAuthState,
  createGitHubAuthorizeUrl,
  executeWorkflowRun,
  fetchGitHubUserRepos,
  getGitHubConnectionStatus,
  listFolioReleases,
  listFolioWorkflows,
  listGitHubConnectors,
  listMirroredGitHubDocs,
  listTrackedItems,
  listWorkflowRuns,
  runDueAutoSyncConnectors,
  seedDefaultGitHubHub,
  syncGitHubConnector,
  verifyGitHubWebhookSignature,
} from './src/server/githubHub';
import {
  deleteSelfHostedRunnerProfile,
  evaluatePilotRoutingPlan,
  getGitHubDevOpsOverview,
  syncAllConnectedActionsOperations,
  syncConnectorActionsOperations,
  updateGitHubBillingPolicy,
  upsertSelfHostedRunnerProfile,
} from './src/server/githubDevOpsService';
import {
  dryRunCheckoutFreeChangeset,
  getGitHubIntentTriageDigest,
  landCheckoutFreeChangeset,
  listChangesetReceipts,
  listRepoSuperfans,
  rollbackCheckoutFreeChangeset,
  runSingleSuperfanSweep,
  sweepAllRepoSuperfans,
  upsertRepoSuperfan,
} from './src/server/githubAgentScaleService';
import {
  decryptSecretValue,
  encryptSecretValue,
  listWorkspaceSecrets,
  upsertWorkspaceSecret,
} from './src/server/secretsVault';
import {
  completeNotionOAuthCallback,
  consumeNotionOAuthState,
  createNotionAuthorizeUrl,
  disconnectNotionAccount,
  fetchNotionWorkspacesBatch,
  getNotionConnectionStatus,
} from './src/server/notionConnector';
import {
  checkAndRecordJarvisQuota,
  compactJarvisSessionNow,
  ensureJarvisPersonaAndSeedMemory,
  getJarvisSessionDetail,
  getServerGeminiClient,
  handleJarvisLiveWebSocketConnection,
  JARVIS_MODELS,
  runJarvisReactiveEvent,
  runJarvisTurn,
  syncJarvisSemanticIndex,
  synthesizeJarvisSpeech,
  synthesizeMeetingNotesWithGemini,
  generateStartFreshWorkspacePlanWithGemini,
  transcribeJarvisAudio,
  upsertJarvisMemory,
  verifyFirebaseGoogleIdToken,
} from './src/server/jarvisEngine';
import {
  createGuestBooking,
  drainConfirmedBookings,
  drainPublicFormSubmissions,
  getPublicBookingView,
  getPublicFormByToken,
  publishBookingProfile,
  publishPublicForm,
  resolveWalkthroughClipPath,
  saveWalkthroughClip,
  submitPublicFormEntry,
} from './src/server/saasSuiteStore';
import {
  drainClientPortalResponses,
  drainProposalSignEvents,
  generateFlowchartWithGemini,
  getClientsHubOverview,
  getPublicClientPortalByToken,
  getPublicProposalByToken,
  publishClientPortal,
  publishPublicProposal,
  respondToPublicClientPortal,
  signPublicProposal,
} from './src/server/clientsHubStore';
import { JARVIS_VOICE_OPTIONS, type JarvisVoiceName } from './src/lib/jarvisHarness';
import {
  createIsolatedWorkspace,
  currentBillingPeriodKey,
  dispatchWorkspaceClientEvent,
  ensureDefaultSaasWorkspace,
  initiateWorkspacePlanChangeOrStripeCheckout,
  inviteWorkspaceMember,
  issueSovereignLicenseKey,
  listWorkspacesForCaller,
  recordAndCheckWorkspaceAiUsage,
  requestAccountRecoveryToken,
  validateOutboundWebhookUrl,
  verifyAndConsumeMagicLink,
  verifyAndConsumePasswordReset,
  verifySovereignLicenseKey,
  verifyWorkspaceAccess,
} from './src/server/saasPlatformService';
import {
  SAAS_PLAN_DEFINITIONS,
  type SaasPlanTierId,
  type WorkspaceMemberRole,
} from './src/lib/saasSwitchingEngine';
import {
  generateSelfHostedDockerComposeYaml,
  type LaunchLicenseEditionId,
} from './src/lib/selfHostedReleaseEngine';
import {
  applyOnlineUpdateFromFeed,
  buildBrokerLicensedReleaseArchive,
  createPublicLaunchLicenseCheckout,
  getBrokerLatestReleaseManifest,
  getInstalledFolioVersion,
  getSystemUpdateStatus,
  isPublicDemoModeEnabled,
  saveInstanceLicenseKey,
  stageVerifiedReleaseBundleToDisk,
  verifyStripeSessionAndIssueLicense,
} from './src/server/selfHostedUpdateService';
import { maskSecretHint, parseWorkflowYaml } from './src/lib/folioActions';
import {
  archiveFinishedThreadAtomic,
  compactPageAtomic,
  getCompactorOverview,
  getOrCreateCompactionPolicy,
  previewCompactionCandidates,
  restoreColdArchiveSnapshotAtomic,
  runCompactionSweep,
  updateCompactionPolicy,
} from './src/server/contextCompactorService';
import {
  computeLocalSmartContext,
  parseAiSmartContextJson,
} from './src/lib/smartContext';
import {
  decodeBase64ToText,
  encodeUtf8ToBase64,
  getAttachmentPreviewKind,
  sanitizeAttachmentFileName,
  validateAttachmentInput,
} from './src/lib/attachments';
import {
  normalizeThreadTags,
  suggestHandoffTags,
} from './src/lib/agentAutoTag';
import { shouldAcceptIndexTransition } from './src/lib/agentIndex';
import {
  addNotebookLmSource,
  createNotebookLmNotebook,
  deleteNotebookLmNotebook,
  deleteNotebookLmSource,
  generateNotebookLmArtifact,
  getNotebookLmEnterpriseConfig,
  getNotebookLmNotebookDetail,
  importNotebookToAgentBoard,
  listNotebookLmNotebooks,
  queryNotebookLmNotebook,
  syncNotebookLmEnterprise,
  updateNotebookLmEnterpriseConfig,
} from './src/server/notebookLmService';
import {
  classifyStorageItems,
  computeStorageSummary,
  DEFAULT_LARGE_FILE_THRESHOLD_BYTES,
  validatePruneSelection,
} from './src/lib/storageFileManager';
import {
  addImmutableRawSource,
  applyWikiLintFix,
  executeWikiLint,
  getWikiOverview,
  ingestRawSourceIntoWiki,
  mapArticle,
  queryLlmWiki,
  seedDefaultLlmWiki,
  upsertWikiArticle,
} from './src/server/llmWikiService';
import {
  applyEnterpriseSecurityHeaders,
  createAdminLockGuard,
  createSlidingWindowRateLimiter,
  enforceSameOriginOnMutations,
  getEnterpriseSecurityStatus,
  getWorkspaceSecurityConfig,
  hashPasscodeScrypt,
  issueAdminSessionToken,
  revokeAdminSessionHeader,
  verifyEnvPasscode,
  verifyPasscodeScrypt,
} from './src/server/security';
import {
  approveRetirementBatch,
  emitFolioEvent,
  exportEncryptedDatabaseBundle,
  getClerkPolicy,
  getStorageBackendConfig,
  importEncryptedDatabaseBundle,
  listClerkArchives,
  listClerkRuns,
  listTriggerExecutions,
  listTriggerRules,
  pushBundleToRemoteServer,
  runBoardClerk,
  seedDefaultEnterpriseToolkit,
  updateClerkPolicy,
  updateStorageBackendConfig,
  verifyEncryptedDatabaseBundle,
  type EncryptedDatabaseBundle,
} from './src/server/enterpriseEngine';
import {
  checkAgentMcpGuardrail,
  createAndVerifyBackupSnapshot,
  createSignedTestWebhook,
  decidePendingApproval,
  executeDiscordBotRun,
  executeScheduledJobById,
  handleDiscordInteraction,
  listBackupLogs,
  listDiscordBots,
  listPageVersions,
  listPendingApprovals,
  listScheduledJobs,
  processDueScheduledJobs,
  processInboundGitHubWebhook,
  rotateBackupSnapshots,
  savePageVersionSnapshot,
  seedDefaultDiscordBots,
  seedInitialScheduledJobs,
} from './src/server/platformServices';
import { buildUnifiedApiRegistry, renderRegistryLlmsTxt } from './src/lib/apiRegistry';
import {
  completeAntigravityOAuthCallback,
  consumeAntigravityOAuthState,
  createAntigravityAuthorizeUrl,
  disconnectAntigravityOAuth,
  getAntigravityOAuthStatus,
} from './src/server/antigravityOAuth';
import {
  authenticateExternalDbApiRequest,
  consolidateExternalDbMemories,
  forkExternalDbBranch,
  generateAndAttachDatabaseKey,
  getExternalDatabaseSnapshot,
  importPublicKeyForDatabase,
  listExternalDatabases,
  listExternalDbBranches,
  recallExternalDbMemories,
  runExternalDbSecuritySelfTest,
  seedDefaultExternalAppDatabases,
  upsertEncryptedExternalRecord,
} from './src/server/externalDbService';
import {
  appendAgentAuditEntry,
  listAgentAuditTrail,
  seedInitialAgentAuditTrail,
  verifyAgentAuditChain,
} from './src/server/agentAuditService';
import {
  getWorkspaceSandboxSummary,
  resetWorkspaceSandbox,
  runWorkspaceSandboxRequest,
} from './src/server/sandboxService';
import {
  authenticateUserRequest,
  changeUserPassword,
  clearSessionCookie,
  getAuthBootstrapStatus,
  loginOrRegisterGoogleAccount,
  loginUserAccount,
  logoutUserSession,
  registerUserAccount,
  setSessionCookie,
  updateUserProfile,
} from './src/server/userAuthService';
import {
  canPerformPageAction,
  extractMentions,
  verifyCleanServerProjectRestore,
  type CleanServerProjectBackupBundle,
} from './src/lib/activeProjectReadiness';
import {
  clipExternalUrlToMarkdown,
  ensureSqliteIntegrityOrRecover,
  getSqliteHealthTelemetry,
  runSqliteMaintenanceAndRollingBackup,
} from './src/server/sqliteReliability';
import type {
  AgentMetricsWindow,
  AiProviderId,
  AiTaskType,
  CollaboratorPresence,
  PageCollaboratorRole,
  SecretScope,
  StorageBackendMode,
  TriggerEventType,
} from './src/types/notion';

if (!process.env.DATABASE_URL) {
  process.env.DATABASE_URL = 'file:./folio.db';
}

const prisma = new PrismaClient();
const isProduction = process.env.NODE_ENV === 'production';
const PORT = isProduction ? Number(process.env.PORT || 3000) : 3000;

// Ephemeral fallback secret if FOLIO_ADMIN_SECRET is unset (never hardcoded)
const RUNTIME_SIGNING_SECRET =
  process.env.FOLIO_ADMIN_SECRET || crypto.randomBytes(32).toString('hex');

function sha256Hex(value: string): string {
  return crypto.createHash('sha256').update(value).digest('hex');
}

function generateSecureToken(prefix: string): string {
  return `${prefix}_${crypto.randomBytes(24).toString('base64url')}`;
}

function timingSafeEqualsHex(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

/**
 * SSRF protection for optional custom outbound webhook URLs.
 */
function isSafeExternalWebhookUrl(rawUrl: string): boolean {
  return isSafeAiEndpointUrl(rawUrl);
}

interface VerifiedAuthContext {
  clientDbId: string;
  clientId: string;
  clientName: string;
  providerType: string;
  scopes: string[];
  allowedPageIds: string[];
  allowedChannels: string[];
  maxWritesPerHour: number;
  tokenId: string;
}

async function verifyBearerToken(req: Request): Promise<VerifiedAuthContext | null> {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) return null;
  const rawToken = authHeader.slice(7).trim();
  if (!rawToken) return null;

  const tokenHash = sha256Hex(rawToken);
  const record = await prisma.oAuthToken.findUnique({
    where: { tokenHash },
    include: { client: true },
  });

  if (!record || record.revoked || !record.client.enabled) return null;
  if (record.expiresAt.getTime() < Date.now()) return null;

  await prisma.oAuthToken.update({
    where: { id: record.id },
    data: { lastUsedAt: new Date() },
  });
  await prisma.oAuthClient.update({
    where: { id: record.client.id },
    data: { lastUsedAt: new Date() },
  });

  // Live scopes on OAuthClient take immediate effect for active tokens
  const clientScopes = safeJsonParse<string[]>(record.client.scopes, []);
  const tokenScopes = safeJsonParse<string[]>(record.scopes, []);
  const scopes = clientScopes.length > 0 ? clientScopes : tokenScopes;
  const allowedPageIds = safeJsonParse<string[]>(record.client.allowedPageIds, ['*']);
  const allowedChannels = safeJsonParse<string[]>(record.client.allowedChannelsJson, ['*']);

  return {
    clientDbId: record.client.id,
    clientId: record.clientId,
    clientName: record.client.name,
    providerType: record.client.providerType,
    scopes,
    allowedPageIds,
    allowedChannels,
    maxWritesPerHour: record.client.maxWritesPerHour,
    tokenId: record.id,
  };
}

function isPageAllowed(allowedPageIds: string[], pageId: string): boolean {
  return allowedPageIds.includes('*') || allowedPageIds.includes(pageId);
}

async function recordAudit(
  provider: string,
  method: string,
  reqPath: string,
  statusCode: number,
  startMs: number,
  summary: string
): Promise<void> {
  try {
    await prisma.apiAuditLog.create({
      data: {
        provider,
        method,
        path: reqPath,
        statusCode,
        latencyMs: Math.max(0, Date.now() - startMs),
        summary: summary.slice(0, 240),
      },
    });
  } catch {
    // Non-blocking audit logging
  }
}

// ---------------------------------------------------------------------------
// REAL-TIME WEBSOCKET COLLABORATION HUB (PRESENCE + E2EE CRDT + AGENT BOARD)
// ---------------------------------------------------------------------------
interface WsClientMeta {
  clientId: string;
  workspaceId: string;
  presence: CollaboratorPresence;
}

const wsClients = new Map<WebSocket, WsClientMeta>();
const recentBroadcastOps = new Map<string, number>();

function pruneRecentOps() {
  const cutoff = Date.now() - 30_000;
  for (const [opId, ts] of recentBroadcastOps.entries()) {
    if (ts < cutoff) recentBroadcastOps.delete(opId);
  }
}

function broadcastPresence(workspaceId: string) {
  const list: CollaboratorPresence[] = [];
  for (const meta of wsClients.values()) {
    if (meta.workspaceId === workspaceId) {
      list.push(meta.presence);
    }
  }
  const payload = JSON.stringify({ type: 'presence:update', collaborators: list });
  for (const [sock, meta] of wsClients.entries()) {
    if (meta.workspaceId === workspaceId && sock.readyState === WebSocket.OPEN) {
      sock.send(payload);
    }
  }
}

function broadcastEncryptedEnvelope(
  workspaceId: string,
  envelope: Record<string, unknown>,
  excludeSocket?: WebSocket
) {
  const opId = typeof envelope.opId === 'string' ? envelope.opId : '';
  if (opId) {
    pruneRecentOps();
    if (recentBroadcastOps.has(opId)) return;
    recentBroadcastOps.set(opId, Date.now());
  }
  const payload = JSON.stringify({ type: 'crdt:envelope', envelope });
  for (const [sock, meta] of wsClients.entries()) {
    if (
      sock !== excludeSocket &&
      meta.workspaceId === workspaceId &&
      sock.readyState === WebSocket.OPEN
    ) {
      sock.send(payload);
    }
  }
}

function broadcastAgentBoardEvent(event: Record<string, unknown>) {
  const payload = JSON.stringify({ type: 'agent_board:event', event });
  for (const sock of wsClients.keys()) {
    if (sock.readyState === WebSocket.OPEN) {
      sock.send(payload);
    }
  }
}

async function seedDefaultDatabaseState(): Promise<void> {
  try {
    // Use crash-safe DELETE journal mode + FULL sync by default so container overlayfs restarts
    // never leave desynced -wal/-shm sidecars. Opt into WAL on dedicated ext4 volumes via env.
    const desiredJournalMode =
      process.env.FOLIO_SQLITE_JOURNAL_MODE?.toUpperCase() === 'WAL' ? 'WAL' : 'DELETE';
    await prisma.$queryRawUnsafe(`PRAGMA journal_mode = ${desiredJournalMode};`);
    await prisma.$queryRawUnsafe(
      desiredJournalMode === 'WAL' ? 'PRAGMA synchronous = NORMAL;' : 'PRAGMA synchronous = FULL;'
    );
    await prisma.$queryRawUnsafe('PRAGMA busy_timeout = 10000;');
  } catch {
    // SQLite pragma optional
  }

  const existingRoute = await prisma.customRoute.findUnique({
    where: { slug: 'roadmap-feed' },
  });
  if (!existingRoute) {
    await prisma.customRoute.create({
      data: {
        name: 'Product Roadmap JSON Feed',
        slug: 'roadmap-feed',
        method: 'GET',
        actionType: 'query_database',
        targetPageId: 'page_roadmap',
        requireAuth: true,
        enabled: true,
      },
    });
  }

  await ensureDefaultAiRouteRules(prisma);
  await seedDefaultAgentBoard(prisma);
  await seedDefaultGitHubHub(prisma);
  await seedDefaultEnterpriseToolkit(prisma);
  await ensureInAppCopilotActor(prisma);
  await seedDefaultDiscordBots(prisma);
  await seedInitialScheduledJobs(prisma);
  await seedDefaultLlmWiki(prisma);

  // Seed one realistic agent-attached error report on the WebSocket blocker thread if none exist yet
  const attachmentCount = await prisma.postAttachment.count();
  if (attachmentCount === 0) {
    const targetThread =
      (await prisma.agentThread.findFirst({
        where: { title: { contains: 'WebSocket' } },
      })) ??
      (await prisma.agentThread.findFirst({
        orderBy: { createdAt: 'asc' },
      }));
    if (targetThread) {
      const reportText = [
        '=== Folio Agent Diagnostic Error Report ===',
        'Agent: codex-swe (MCP attach_file)',
        `Thread: ${targetThread.title}`,
        'Timestamp: 2026-11-23T04:15:22.410Z',
        'Environment: Node v22 / SQLite WAL / CRDT LWW-HLC',
        '',
        'Error: SQLITE_BUSY: database is locked during parallel WebSocket reconnect',
        '    at WorkspaceSyncEngine.flushOutbox (src/hooks/useWorkspaceEngine.ts:214:18)',
        '    at handleSyncBatch (server.ts:742:11)',
        '    at async WebSocket.<anonymous> (server.ts:318:7)',
        '',
        'Observed Telemetry:',
        '- Concurrent writers: 4 tabs',
        '- Retry backoff: none (immediate burst)',
        '- Suggested fix: Enable busy_timeout=5000 + jittered 150ms outbox retry',
      ].join('\n');
      const contentBase64 = encodeUtf8ToBase64(reportText);
      const rawBuf = Buffer.from(contentBase64, 'base64');
      const sha256 = crypto.createHash('sha256').update(rawBuf).digest('hex');
      await prisma.postAttachment.create({
        data: {
          targetType: 'thread',
          targetId: targetThread.id,
          fileName: 'ws-reconnect-error-report.log',
          mimeType: 'text/plain',
          sizeBytes: rawBuf.byteLength,
          sha256,
          category: 'error_report',
          description: 'Captured stack trace and concurrency telemetry from codex-swe',
          uploadedBy: 'codex-swe',
          uploaderType: 'agent',
          contentBase64,
        },
      });
    }
  }

  // Seed one orphaned attachment + one large diagnostic snapshot once (never re-seed after user has pruned)
  const priorPruneCount = await prisma.apiAuditLog.count({
    where: { path: '/api/storage/files/prune' },
  });
  const totalAttachments = await prisma.postAttachment.count();
  if (priorPruneCount === 0 && totalAttachments <= 1) {
    const orphanExists = await prisma.postAttachment.findFirst({
      where: { fileName: 'retired-worker-crash-dump.log' },
    });
    if (!orphanExists) {
      const orphanText = [
        '=== Retired Agent Worker Crash Dump (Orphaned Attachment) ===',
        'Previous Parent Thread: thread_retired_worker_archive_001 (deleted during board cleanup)',
        'Timestamp: 2026-11-19T02:14:09.104Z',
        'Signal: SIGABRT — orphaned after thread purge; safe to securely prune.',
        '',
        ...Array.from({ length: 180 }, (_, idx) => `[frame ${idx}] worker_pool.dispatch(seq=${10400 + idx}) heap=${142 + (idx % 19)}MB`),
      ].join('\n');
      const contentBase64 = encodeUtf8ToBase64(orphanText);
      const rawBuf = Buffer.from(contentBase64, 'base64');
      const sha256 = crypto.createHash('sha256').update(rawBuf).digest('hex');
      await prisma.postAttachment.create({
        data: {
          targetType: 'thread',
          targetId: 'thread_retired_worker_archive_001',
          fileName: 'retired-worker-crash-dump.log',
          mimeType: 'text/plain',
          sizeBytes: rawBuf.byteLength,
          sha256,
          category: 'error_report',
          description: 'Orphaned crash log left behind by a deleted worker handoff thread',
          uploadedBy: 'codex-swe',
          uploaderType: 'agent',
          contentBase64,
        },
      });
    }

    const largeExists = await prisma.postAttachment.findFirst({
      where: { fileName: 'crdt-heap-profile-snapshot.json' },
    });
    if (!largeExists) {
      const targetThread = await prisma.agentThread.findFirst({
        orderBy: { createdAt: 'asc' },
      });
      if (targetThread) {
        const samples = Array.from({ length: 420 }, (_, i) => ({
          seq: 50000 + i,
          entityId: `page_snapshot_${i % 12}`,
          heapKb: 4096 + (i * 37) % 1024,
          walFrames: 120 + (i % 45),
          hlc: `2026-11-22T14:${String(i % 60).padStart(2, '0')}:00.000Z-0001-nodeA`,
        }));
        const largeJson = JSON.stringify(
          {
            profile: 'folio-crdt-compaction-benchmark',
            generatedBy: 'claude-architect',
            nodeVersion: 'v22.x',
            sampleCount: samples.length,
            samples,
          },
          null,
          2
        );
        const contentBase64 = encodeUtf8ToBase64(largeJson);
        const rawBuf = Buffer.from(contentBase64, 'base64');
        const sha256 = crypto.createHash('sha256').update(rawBuf).digest('hex');
        await prisma.postAttachment.create({
          data: {
            targetType: 'thread',
            targetId: targetThread.id,
            fileName: 'crdt-heap-profile-snapshot.json',
            mimeType: 'application/json',
            sizeBytes: rawBuf.byteLength,
            sha256,
            category: 'data',
            description: 'Large CRDT heap profile capture attached for compaction benchmarking',
            uploadedBy: 'claude-architect',
            uploaderType: 'agent',
            contentBase64,
          },
        });
      }
    }
  }

  // Seed initial reviewable proposals (including two competing updates on the same target revision) once
  const existingProposalsCount = await prisma.changeProposalRecord.count();
  if (existingProposalsCount === 0) {
    await prisma.changeProposalRecord.createMany({
      data: [
        {
          id: 'prop_seed_doc_1',
          workspaceId: 'default',
          projectId: 'page_proj_folio_rollout',
          proposalType: 'document_edit',
          title: 'Add hmrPort = null + retained asset check to 98bd68a Runtime Spec',
          authorName: 'Codex Agent',
          authorKind: 'agent',
          targetPageId: 'page_runtime_check_spec',
          targetSubId: 'rt_spec_b3',
          baseRevision: '1795334409600-0001-seed',
          beforeSummary: 'Verify browser rejoins /ws/collab and hmrPort = null after Hetzner switches off 84c102e',
          afterSummary:
            'Verify browser rejoins /ws/collab, /@vite/client emits hmrPort = null, and previous JS bundle stays HTTP 200 after Hetzner switches off 84c102e',
          patchJson: JSON.stringify({
            blockId: 'rt_spec_b3',
            beforeContent:
              'Verify browser rejoins /ws/collab and hmrPort = null after Hetzner switches off 84c102e',
            afterContent:
              'Verify browser rejoins /ws/collab, /@vite/client emits hmrPort = null, and previous JS bundle stays HTTP 200 after Hetzner switches off 84c102e',
          }),
          sourceRefsJson: JSON.stringify([
            { label: 'GitHub Actions #418 (98bd68a)', targetId: 'page_proj_folio_rollout' },
            { label: 'Require Live Runtime Check Decision', targetId: 'page_dec_live_gate' },
          ]),
          status: 'pending',
        },
        {
          id: 'prop_seed_doc_2_competing',
          workspaceId: 'default',
          projectId: 'page_proj_folio_rollout',
          proposalType: 'document_edit',
          title: 'Competing edit: replace step 3 with 170-probe HTTPS loop',
          authorName: 'Release Monitor',
          authorKind: 'agent',
          targetPageId: 'page_runtime_check_spec',
          targetSubId: 'rt_spec_b3',
          baseRevision: '1795334409600-0001-seed',
          beforeSummary: 'Verify browser rejoins /ws/collab and hmrPort = null after Hetzner switches off 84c102e',
          afterSummary: 'Run 170 consecutive HTTPS + Deckwright coexistence probes during cutover',
          patchJson: JSON.stringify({
            blockId: 'rt_spec_b3',
            beforeContent:
              'Verify browser rejoins /ws/collab and hmrPort = null after Hetzner switches off 84c102e',
            afterContent: 'Run 170 consecutive HTTPS + Deckwright coexistence probes during cutover',
          }),
          sourceRefsJson: JSON.stringify([
            { label: 'Hetzner Rollout Record', targetId: 'page_proj_folio_rollout' },
          ]),
          status: 'pending',
        },
        {
          id: 'prop_seed_decision_kotor',
          workspaceId: 'default',
          projectId: 'page_proj_kotor_switch',
          proposalType: 'decision_draft',
          title: 'Promote KotOR 3000ms Combat Round Decision to Accepted',
          authorName: 'Codex Agent',
          authorKind: 'agent',
          targetPageId: 'page_dec_kotor_round',
          targetSubId: 'status',
          baseRevision: '1795334409300-0001-seed',
          beforeSummary: 'status: Proposed',
          afterSummary: 'status: Accepted',
          patchJson: JSON.stringify({
            decisionField: 'status',
            beforeDecisionValue: 'Proposed',
            afterDecisionValue: 'Accepted',
          }),
          sourceRefsJson: JSON.stringify([
            { label: 'KotOR Importer SHA-256 Suite (#88)', targetId: 'page_proj_kotor_switch' },
          ]),
          status: 'pending',
        },
      ],
    });
  }
}

async function bootstrapServer() {
  await ensureSqliteIntegrityOrRecover(prisma);
  await seedDefaultDatabaseState();
  await seedDefaultExternalAppDatabases(prisma);
  await seedInitialAgentAuditTrail(prisma);

  const app = express();
  app.set('trust proxy', 1);

  // Express 4 does not catch rejected promises returned from async route handlers.
  // Wrap verb registration methods so async errors forward cleanly to Express error middleware
  // instead of terminating the Node.js HTTP + WebSocket server process.
  const wrapAsyncHandlers = (handlers: unknown[]) =>
    handlers.map((handler) => {
      if (typeof handler !== 'function' || handler.length >= 4) {
        return handler;
      }
      return function wrappedRouteHandler(req: Request, res: Response, next: NextFunction) {
        try {
          const maybePromise = (handler as (req: Request, res: Response, next: NextFunction) => unknown)(
            req,
            res,
            next
          );
          if (maybePromise && typeof (maybePromise as Promise<unknown>).catch === 'function') {
            (maybePromise as Promise<unknown>).catch(next);
          }
        } catch (err) {
          next(err);
        }
      };
    });

  for (const method of ['get', 'post', 'put', 'patch', 'delete'] as const) {
    const original = app[method].bind(app) as (...args: unknown[]) => unknown;
    (app as unknown as Record<string, (...args: unknown[]) => unknown>)[method] = (
      routePath: unknown,
      ...handlers: unknown[]
    ) => original(routePath, ...wrapAsyncHandlers(handlers));
  }
  app.use(
    express.json({
      limit: '50mb',
      verify: (req, _res, buf) => {
        (req as Request & { rawBody?: string }).rawBody = buf.toString('utf8');
      },
    })
  );

  // Enterprise security headers, same-origin CSRF check on mutations, and tiered rate limits
  app.use(applyEnterpriseSecurityHeaders);
  app.use('/api', enforceSameOriginOnMutations);

  const authRateLimiter = createSlidingWindowRateLimiter({
    maxRequests: 30,
    windowMs: 60_000,
    bucketPrefix: 'auth',
  });
  const apiRateLimiter = createSlidingWindowRateLimiter({
    maxRequests: 240,
    windowMs: 60_000,
    bucketPrefix: 'api',
  });
  const adminLockGuard = createAdminLockGuard(prisma);

  app.use('/api/oauth/token', authRateLimiter);
  app.use('/api/security/unlock', authRateLimiter);
  app.use('/api/security/claim-admin', authRateLimiter);
  app.use('/api/auth/login', authRateLimiter);
  app.use('/api/auth/register', authRateLimiter);
  app.use('/api/auth/google-login', authRateLimiter);
  app.use('/api/auth/change-password', authRateLimiter);
  app.use('/api/auth/request-recovery', authRateLimiter);
  app.use('/api/auth/verify-magic-link', authRateLimiter);
  app.use('/api/auth/reset-password', authRateLimiter);
  app.use('/api/github/webhook', authRateLimiter);
  app.use('/api', apiRateLimiter);

  // Automatic append-only Agent Audit Trail capture for every MCP, REST v1, and External DB Signed call
  app.use((req: Request, res: Response, next: NextFunction) => {
    const reqPath = req.path || '';
    const isAuditedSurface =
      reqPath === '/api/mcp' ||
      (reqPath.startsWith('/api/v1/') && reqPath !== '/api/v1/openapi.json') ||
      reqPath.startsWith('/api/ext-db/v1/');

    if (!isAuditedSurface || req.get('x-folio-sandbox') === 'true') {
      next();
      return;
    }

    const startMs = Date.now();
    let capturedResponse: unknown = null;
    const origJson = res.json.bind(res);
    res.json = ((body: unknown) => {
      capturedResponse = body;
      return origJson(body);
    }) as typeof res.json;

    res.on('finish', () => {
      const protocol =
        reqPath === '/api/mcp'
          ? 'MCP'
          : reqPath.startsWith('/api/ext-db/v1/')
            ? 'EXTERNAL_DB'
            : 'REST';
      const bodyObj = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
      const mcpParams = (bodyObj.params && typeof bodyObj.params === 'object'
        ? bodyObj.params
        : {}) as Record<string, unknown>;
      const toolName =
        protocol === 'MCP'
          ? bodyObj.method === 'tools/call'
            ? String(mcpParams.name || 'tools/call')
            : String(bodyObj.method || 'mcp')
          : null;
      const actor =
        (res.locals.auditActor as string | undefined) ||
        req.get('x-folio-actor') ||
        req.get('x-folio-key-id') ||
        (protocol === 'MCP' ? 'MCP Agent Client' : protocol === 'EXTERNAL_DB' ? 'External App Client' : 'API Client');
      const targetResource =
        (res.locals.auditTarget as string | undefined) ||
        (toolName ? `mcp:${toolName}` : reqPath);
      const flaggedReason =
        res.statusCode === 401 || res.statusCode === 403
          ? `Rejected unauthorized/forbidden ${protocol} request (HTTP ${res.statusCode})`
          : res.statusCode === 429
            ? `Rate limit triggered on ${reqPath}`
            : null;

      void appendAgentAuditEntry(prisma, {
        environment: 'production',
        protocol,
        actor,
        clientId: (res.locals.auditClientId as string | undefined) || req.get('x-folio-key-id') || null,
        method: req.method,
        path: reqPath,
        toolName,
        targetResource,
        statusCode: res.statusCode,
        durationMs: Date.now() - startMs,
        requestPayload: {
          query: Object.keys(req.query || {}).length > 0 ? req.query : undefined,
          body: req.body,
        },
        responsePayload: capturedResponse ?? { statusCode: res.statusCode },
        flaggedReason,
      }).catch(() => undefined);
    });

    next();
  });

  // ---------------------------------------------------------------------------
  // 1. HEALTH & DISCOVERY
  // ---------------------------------------------------------------------------
  app.get('/api/health', async (_req, res) => {
    const [records, ops, clients, routes, threads] = await Promise.all([
      prisma.encryptedRecord.count(),
      prisma.crdtOperation.count(),
      prisma.oAuthClient.count(),
      prisma.customRoute.count(),
      prisma.agentThread.count(),
    ]);
    res.json({
      status: 'ok',
      version: getInstalledFolioVersion(),
      publicDemoMode: isPublicDemoModeEnabled(),
      engine: 'SQLite + Prisma + WebSocket CRDT',
      encryptedRecords: records,
      crdtOperations: ops,
      oauthClients: clients,
      customRoutes: routes,
      agentThreads: threads,
      activeCollaborators: wsClients.size,
    });
  });

  app.get('/.well-known/oauth-authorization-server', (req, res) => {
    const baseUrl =
      process.env.APP_URL && process.env.APP_URL !== 'MY_APP_URL'
        ? process.env.APP_URL.replace(/\/$/, '')
        : `${req.protocol}://${req.get('host')}`;
    res.json({
      issuer: baseUrl,
      authorization_endpoint: `${baseUrl}/api/oauth/authorize`,
      token_endpoint: `${baseUrl}/api/oauth/token`,
      revocation_endpoint: `${baseUrl}/api/oauth/revoke`,
      response_types_supported: ['code'],
      grant_types_supported: ['authorization_code', 'client_credentials'],
      code_challenge_methods_supported: ['S256'],
      scopes_supported: ['pages:read', 'pages:write', 'databases:read', 'mcp:execute'],
      token_endpoint_auth_methods_supported: ['client_secret_post', 'none'],
    });
  });

  // ---------------------------------------------------------------------------
  // 2. E2EE VAULT METADATA & ENCRYPTED CRDT SYNC
  // ---------------------------------------------------------------------------
  app.get('/api/vault/meta', async (req, res) => {
    const requestedWs = String(req.query.workspaceId || 'default');
    const access = await verifyWorkspaceAccess(prisma, req, requestedWs, 'read');
    if (!access.ok) {
      res.status(access.status).json({ error: access.error });
      return;
    }
    const wsId = access.workspaceId;
    const vault = await prisma.workspaceVault.findUnique({ where: { id: wsId } });
    const [recordCount, opCount, agentDocs] = await Promise.all([
      prisma.encryptedRecord.count({ where: { workspaceId: wsId } }),
      prisma.crdtOperation.count({ where: { workspaceId: wsId } }),
      prisma.agentDocumentIndex.count({ where: { workspaceId: wsId } }),
    ]);

    res.json({
      vault: vault
        ? {
            workspaceId: vault.id,
            name: vault.name,
            salt: vault.salt,
            keyFingerprint: vault.keyFingerprint,
            keyVersion: vault.keyVersion,
            hasPassphrase: Boolean(vault.verifierCipher),
            verifierIv: vault.verifierIv,
            verifierCipher: vault.verifierCipher,
            updatedAt: vault.updatedAt,
          }
        : null,
      stats: {
        encryptedRecords: recordCount,
        crdtOperations: opCount,
        agentIndexedPages: agentDocs,
      },
    });
  });

  const vaultMetaSchema = z.object({
    workspaceId: z.string().min(1).max(64).optional(),
    name: z.string().min(1).max(120).optional(),
    salt: z.string().min(8).max(128),
    keyFingerprint: z.string().min(8).max(64),
    keyVersion: z.number().int().min(1).default(1),
    verifierIv: z.string().nullable().optional(),
    verifierCipher: z.string().nullable().optional(),
  });

  app.post('/api/vault/meta', async (req, res) => {
    const parsed = vaultMetaSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid vault metadata payload', details: parsed.error.flatten() });
      return;
    }

    if (isPublicDemoModeEnabled()) {
      const demoSession = await authenticateUserRequest(prisma, req);
      if (!demoSession) {
        res.status(403).json({
          error:
            'Vault mutations are disabled on the public demo storefront. Use the browser-local Live Sandbox or run your own self-hosted Folio instance.',
        });
        return;
      }
    }

    const data = parsed.data;
    const access = await verifyWorkspaceAccess(
      prisma,
      req,
      data.workspaceId ?? 'default',
      'edit_pages'
    );
    if (!access.ok) {
      res.status(access.status).json({ error: access.error });
      return;
    }
    const wsId = access.workspaceId;
    const vault = await prisma.workspaceVault.upsert({
      where: { id: wsId },
      update: {
        name: data.name ?? 'Folio Workspace',
        salt: data.salt,
        keyFingerprint: data.keyFingerprint,
        keyVersion: data.keyVersion,
        verifierIv: data.verifierIv ?? null,
        verifierCipher: data.verifierCipher ?? null,
      },
      create: {
        id: wsId,
        name: data.name ?? 'Folio Workspace',
        salt: data.salt,
        keyFingerprint: data.keyFingerprint,
        keyVersion: data.keyVersion,
        verifierIv: data.verifierIv ?? null,
        verifierCipher: data.verifierCipher ?? null,
      },
    });

    res.json({
      vault: {
        workspaceId: vault.id,
        salt: vault.salt,
        keyFingerprint: vault.keyFingerprint,
        keyVersion: vault.keyVersion,
        hasPassphrase: Boolean(vault.verifierCipher),
        verifierIv: vault.verifierIv,
        verifierCipher: vault.verifierCipher,
      },
    });
  });

  const envelopeSchema = z.object({
    id: z.string().min(1).max(128),
    opId: z.string().min(1).max(128).optional(),
    entityType: z.enum(['page', 'today_planner']),
    entityId: z.string().min(1).max(128),
    hlc: z.string().min(5).max(80),
    deviceId: z.string().min(1).max(64),
    keyVersion: z.number().int().min(1),
    iv: z.string().min(8).max(128),
    ciphertext: z.string().min(12).max(12_000_000),
    deleted: z.boolean().default(false),
  });

  const pushSyncSchema = z.object({
    workspaceId: z.string().default('default'),
    envelopes: z.array(envelopeSchema).max(1000),
  });

  let syncPushChain: Promise<void> = Promise.resolve();

  const runWithSqliteBusyRetry = async <T>(fn: () => Promise<T>, maxAttempts = 4): Promise<T> => {
    let lastErr: unknown;
    for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
      try {
        return await fn();
      } catch (err) {
        lastErr = err;
        const msg = err instanceof Error ? err.message : String(err);
        const isBusy =
          msg.includes('SQLITE_BUSY') ||
          msg.includes('database is locked') ||
          msg.includes('Transaction API error') ||
          msg.includes('P2034') ||
          msg.includes('P2002');
        if (!isBusy || attempt === maxAttempts) {
          throw err;
        }
        await new Promise((resolve) => setTimeout(resolve, 40 * attempt));
      }
    }
    throw lastErr;
  };

  app.post('/api/sync/push', async (req, res) => {
    const parsed = pushSyncSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid sync batch', details: parsed.error.flatten() });
      return;
    }

    if (isPublicDemoModeEnabled()) {
      const demoSession = await authenticateUserRequest(prisma, req);
      if (!demoSession) {
        res.status(403).json({
          error:
            'Sync mutations are disabled on the public demo storefront. Edits in Live Sandbox stay private in your browser.',
        });
        return;
      }
    }

    const access = await verifyWorkspaceAccess(prisma, req, parsed.data.workspaceId, 'edit_pages');
    if (!access.ok) {
      res.status(access.status).json({ error: access.error });
      return;
    }
    const workspaceId = access.workspaceId;
    const { envelopes } = parsed.data;

    const executePush = async () =>
      runWithSqliteBusyRetry(async () => {
        let accepted = 0;

        for (const env of envelopes) {
          const scopedRecordId =
            workspaceId === 'default' ? env.id : `${workspaceId}__${env.id}`.slice(0, 128);
          const existing = await prisma.encryptedRecord.findUnique({
            where: {
              workspaceId_entityType_entityId: {
                workspaceId,
                entityType: env.entityType,
                entityId: env.entityId,
              },
            },
          });

          if (!existing || env.hlc >= existing.hlc) {
            await prisma.encryptedRecord.upsert({
              where: {
                workspaceId_entityType_entityId: {
                  workspaceId,
                  entityType: env.entityType,
                  entityId: env.entityId,
                },
              },
              update: {
                hlc: env.hlc,
                deviceId: env.deviceId,
                keyVersion: env.keyVersion,
                iv: env.iv,
                ciphertext: env.ciphertext,
                deleted: env.deleted,
              },
              create: {
                id: scopedRecordId,
                workspaceId,
                entityType: env.entityType,
                entityId: env.entityId,
                hlc: env.hlc,
                deviceId: env.deviceId,
                keyVersion: env.keyVersion,
                iv: env.iv,
                ciphertext: env.ciphertext,
                deleted: env.deleted,
              },
            });
          }

          const rawOpId = env.opId || `${env.entityId}:${env.hlc}`;
          const opId = workspaceId === 'default' ? rawOpId : `${workspaceId}:${rawOpId}`.slice(0, 128);
          await prisma.crdtOperation.upsert({
            where: { opId },
            update: {},
            create: {
              opId,
              workspaceId,
              entityType: env.entityType,
              entityId: env.entityId,
              hlc: env.hlc,
              deviceId: env.deviceId,
              keyVersion: env.keyVersion,
              iv: env.iv,
              ciphertext: env.ciphertext,
            },
          });

          // Fan out encrypted delta to connected WebSocket collaborators
          broadcastEncryptedEnvelope(workspaceId, { ...env, opId });
          accepted += 1;
        }

        const latestOp = await prisma.crdtOperation.findFirst({
          where: { workspaceId },
          orderBy: { seq: 'desc' },
          select: { seq: true },
        });

        return {
          accepted,
          latestSeq: latestOp?.seq ?? 0,
          serverTime: Date.now(),
        };
      });

    const runQueued = syncPushChain.then(executePush, executePush);
    syncPushChain = runQueued.then(
      () => undefined,
      () => undefined
    );

    const out = await runQueued;
    res.json(out);
  });

  app.get('/api/sync/pull', async (req, res) => {
    const requestedWorkspaceId = String(req.query.workspaceId || 'default');
    const access = await verifyWorkspaceAccess(prisma, req, requestedWorkspaceId, 'read');
    if (!access.ok) {
      res.status(access.status).json({ error: access.error });
      return;
    }
    const workspaceId = access.workspaceId;
    const sinceSeq = Number.parseInt(String(req.query.sinceSeq || '0'), 10) || 0;

    const latestOp = await prisma.crdtOperation.findFirst({
      where: { workspaceId },
      orderBy: { seq: 'desc' },
      select: { seq: true },
    });

    if (sinceSeq === 0) {
      const records = await prisma.encryptedRecord.findMany({
        where: { workspaceId },
        orderBy: { hlc: 'asc' },
      });
      res.json({
        mode: 'snapshot',
        latestSeq: latestOp?.seq ?? 0,
        envelopes: records.map((r) => ({
          id: r.id,
          entityType: r.entityType,
          entityId: r.entityId,
          hlc: r.hlc,
          deviceId: r.deviceId,
          keyVersion: r.keyVersion,
          iv: r.iv,
          ciphertext: r.ciphertext,
          deleted: r.deleted,
        })),
      });
      return;
    }

    const ops = await prisma.crdtOperation.findMany({
      where: { workspaceId, seq: { gt: sinceSeq } },
      orderBy: { seq: 'asc' },
      take: 300,
    });

    res.json({
      mode: 'delta',
      latestSeq: latestOp?.seq ?? sinceSeq,
      envelopes: ops.map((op) => ({
        id: op.opId,
        opId: op.opId,
        entityType: op.entityType,
        entityId: op.entityId,
        hlc: op.hlc,
        deviceId: op.deviceId,
        keyVersion: op.keyVersion,
        iv: op.iv,
        ciphertext: op.ciphertext,
        deleted: false,
      })),
    });
  });

  app.get('/api/sync/inspect', async (req, res) => {
    const requestedWorkspaceId = String(req.query.workspaceId || 'default');
    const access = await verifyWorkspaceAccess(prisma, req, requestedWorkspaceId, 'read');
    if (!access.ok) {
      res.status(access.status).json({ error: access.error });
      return;
    }
    const rows = await prisma.encryptedRecord.findMany({
      where: { workspaceId: access.workspaceId },
      orderBy: { updatedAt: 'desc' },
      take: 12,
    });
    res.json({
      records: rows.map((r) => ({
        entityId: r.entityId,
        entityType: r.entityType,
        hlc: r.hlc,
        deviceId: r.deviceId,
        keyVersion: r.keyVersion,
        ivPreview: r.iv,
        ciphertextPreview: `${r.ciphertext.slice(0, 68)}...`,
        ciphertextBytes: r.ciphertext.length,
        updatedAt: r.updatedAt,
      })),
    });
  });

  // ---------------------------------------------------------------------------
  // 3. OPT-IN SCOPED AGENT DOCUMENT INDEX (Zero-Leak + Monotonic Revocation)
  // ---------------------------------------------------------------------------
  const agentIndexExposedSchema = z
    .object({
      id: z.string().min(1).max(128),
      title: z.string().max(300),
      icon: z.string().max(16).default('📄'),
      pageType: z.enum(['page', 'database']).default('page'),
      parentId: z.string().nullable().optional(),
      markdown: z.string().max(4_000_000),
      dbJson: z.string().max(10_000_000).nullable().optional(),
      tags: z.array(z.string()).default([]),
      mcpExposed: z.literal(true),
      isTrashed: z.literal(false).optional().default(false),
      compactionImmune: z.boolean().optional(),
      consentHlc: z.string().max(128).optional(),
      contentHlc: z.string().max(128).optional(),
    })
    .strict();

  // Removal records MUST NOT carry private plaintext content (title/markdown/dbJson/tags).
  const agentIndexRemovalSchema = z
    .object({
      id: z.string().min(1).max(128),
      mcpExposed: z.literal(false),
      isTrashed: z.boolean().optional(),
      consentHlc: z.string().max(128).optional(),
    })
    .strict();

  const agentIndexSyncSchema = z.object({
    pages: z.array(z.discriminatedUnion('mcpExposed', [agentIndexExposedSchema, agentIndexRemovalSchema])),
  });

  let agentIndexSyncChain: Promise<void> = Promise.resolve();

  app.post('/api/agent-index/sync', async (req, res) => {
    const parsed = agentIndexSyncSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: 'Invalid agent index payload (private/trashed pages must send ID-only removal records without content)',
      });
      return;
    }

    const executeSync = async () =>
      runWithSqliteBusyRetry(() =>
        prisma.$transaction(async (tx) => {
          let indexedCount = 0;
          let removedCount = 0;
          let staleIgnored = 0;

          for (const p of parsed.data.pages) {
            const [existingConsent, existingContentClock] = await Promise.all([
              tx.agentIndexConsent.findUnique({ where: { pageId: p.id } }),
              tx.agentIndexContentClock.findUnique({ where: { pageId: p.id } }),
            ]);

            const decision = shouldAcceptIndexTransition(
              existingConsent
                ? {
                    mcpExposed: existingConsent.mcpExposed,
                    lastHlc: existingConsent.lastHlc,
                    lastContentHlc: existingContentClock?.lastContentHlc ?? null,
                  }
                : null,
              {
                mcpExposed: p.mcpExposed,
                consentHlc: p.consentHlc,
                contentHlc: p.mcpExposed ? p.contentHlc : undefined,
              }
            );

            if (!decision.accept) {
              staleIgnored += 1;
              continue;
            }

            if (p.mcpExposed) {
              indexedCount += 1;
              const pendingCompactorWrite = await tx.mcpPageWriteQueue.findFirst({
                where: {
                  pageId: p.id,
                  appliedByClientAt: null,
                  operation: { in: ['replace_with_digest', 'restore_verbatim'] },
                },
              });
              const existingDoc = await tx.agentDocumentIndex.findUnique({ where: { id: p.id } });
              const preserveServerCompactedBody = Boolean(pendingCompactorWrite && existingDoc);
              const reopenedFromCold =
                Boolean(existingDoc?.isColdArchived) &&
                !preserveServerCompactedBody &&
                existingDoc?.markdown !== p.markdown;

              await tx.agentDocumentIndex.upsert({
                where: { id: p.id },
                update: {
                  title: p.title,
                  icon: p.icon,
                  pageType: p.pageType,
                  parentId: p.parentId ?? null,
                  ...(preserveServerCompactedBody ? {} : { markdown: p.markdown }),
                  dbJson: p.dbJson ?? null,
                  tags: JSON.stringify(p.tags),
                  ...(typeof p.compactionImmune === 'boolean'
                    ? { compactionImmune: p.compactionImmune }
                    : {}),
                  ...(reopenedFromCold ? { isColdArchived: false } : {}),
                },
                create: {
                  id: p.id,
                  workspaceId: 'default',
                  title: p.title,
                  icon: p.icon,
                  pageType: p.pageType,
                  parentId: p.parentId ?? null,
                  markdown: p.markdown,
                  dbJson: p.dbJson ?? null,
                  tags: JSON.stringify(p.tags),
                  compactionImmune: Boolean(p.compactionImmune),
                },
              });
              await tx.agentIndexConsent.upsert({
                where: { pageId: p.id },
                update: {
                  mcpExposed: true,
                  lastHlc: decision.nextHlc,
                  revokedAt: null,
                },
                create: {
                  pageId: p.id,
                  workspaceId: 'default',
                  mcpExposed: true,
                  lastHlc: decision.nextHlc,
                  revokedAt: null,
                },
              });
              if (decision.nextContentHlc) {
                await tx.agentIndexContentClock.upsert({
                  where: { pageId: p.id },
                  update: { lastContentHlc: decision.nextContentHlc },
                  create: {
                    pageId: p.id,
                    workspaceId: 'default',
                    lastContentHlc: decision.nextContentHlc,
                  },
                });
              }
            } else {
              removedCount += 1;
              await tx.agentDocumentIndex.deleteMany({
                where: { id: p.id },
              });
              await tx.agentIndexContentClock.deleteMany({
                where: { pageId: p.id },
              });
              await tx.agentIndexConsent.upsert({
                where: { pageId: p.id },
                update: {
                  mcpExposed: false,
                  lastHlc: decision.nextHlc,
                  revokedAt: new Date(),
                },
                create: {
                  pageId: p.id,
                  workspaceId: 'default',
                  mcpExposed: false,
                  lastHlc: decision.nextHlc,
                  revokedAt: new Date(),
                },
              });
            }
          }

          return { indexedCount, removedCount, staleIgnored };
        })
      );

    const runQueued = agentIndexSyncChain.then(executeSync, executeSync);
    agentIndexSyncChain = runQueued.then(
      () => undefined,
      () => undefined
    );

    const result = await runQueued;
    res.json(result);
  });

  // ---------------------------------------------------------------------------
  // 4. PRIVACY-FIRST AI ROUTER (CODEX, CHATGPT, CLAUDE, CUSTOM, SERVER AI)
  // ---------------------------------------------------------------------------
  app.get('/api/ai/providers', async (_req, res) => {
    const rules = await prisma.aiRouteRule.findMany({ orderBy: { taskType: 'asc' } });
    res.json({
      providers: getAiProviderStatuses(),
      routes: rules.map((r) => ({
        ...r,
        updatedAt: r.updatedAt.toISOString(),
      })),
    });
  });

  const updateAiRuleSchema = z.object({
    taskType: z.enum(['generate', 'summarize', 'rephrase', 'grammar', 'handoff_triage']),
    provider: z.enum(['auto', 'codex', 'chatgpt', 'claude', 'custom', 'gemini']),
    model: z.string().max(120).default(''),
    customBaseUrl: z.string().max(400).nullable().optional(),
    anonymizeByDefault: z.boolean().default(true),
  });

  app.put('/api/ai/routes', async (req, res) => {
    const parsed = updateAiRuleSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid AI route rule', details: parsed.error.flatten() });
      return;
    }
    if (parsed.data.customBaseUrl && !isSafeAiEndpointUrl(parsed.data.customBaseUrl)) {
      res.status(400).json({
        error: 'Custom AI base URL must use public http:// or https:// (loopback/private hosts blocked).',
      });
      return;
    }
    const saved = await prisma.aiRouteRule.upsert({
      where: { taskType: parsed.data.taskType },
      update: {
        provider: parsed.data.provider,
        model: parsed.data.model,
        customBaseUrl: parsed.data.customBaseUrl || null,
        anonymizeByDefault: parsed.data.anonymizeByDefault,
      },
      create: {
        taskType: parsed.data.taskType,
        provider: parsed.data.provider,
        model: parsed.data.model,
        customBaseUrl: parsed.data.customBaseUrl || null,
        anonymizeByDefault: parsed.data.anonymizeByDefault,
      },
    });
    res.json({ route: { ...saved, updatedAt: saved.updatedAt.toISOString() } });
  });

  const aiAssistSchema = z.object({
    taskType: z.enum(['generate', 'summarize', 'rephrase', 'grammar', 'handoff_triage']),
    providerOverride: z.enum(['auto', 'codex', 'chatgpt', 'claude', 'custom', 'gemini']).optional(),
    modelOverride: z.string().max(120).optional(),
    prompt: z.string().max(4000).default(''),
    text: z.string().max(40000).default(''),
    tone: z.string().max(60).optional(),
  });

  app.post('/api/ai/assist', async (req, res) => {
    const startMs = Date.now();
    const parsed = aiAssistSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid AI request payload' });
      return;
    }

    if (isPublicDemoModeEnabled()) {
      const demoSession = await authenticateUserRequest(prisma, req);
      if (!demoSession) {
        res.status(403).json({
          error:
            'Server AI actions are disabled on the public demo storefront. Run your own self-hosted Folio instance with your own API key or local Ollama model.',
        });
        return;
      }
    }

    const result = await runAiAssist(prisma, {
      taskType: parsed.data.taskType as AiTaskType,
      providerOverride: parsed.data.providerOverride as AiProviderId | undefined,
      modelOverride: parsed.data.modelOverride,
      prompt: parsed.data.prompt,
      text: parsed.data.text,
      tone: parsed.data.tone,
    });

    if (!result.ok) {
      await recordAudit(
        parsed.data.providerOverride || 'ai',
        'POST',
        '/api/ai/assist',
        result.status,
        startMs,
        `AI ${parsed.data.taskType} failed: ${result.error}`
      );
      res.status(result.status).json({ error: result.error });
      return;
    }

    await recordAudit(
      result.data.providerUsed,
      'POST',
      '/api/ai/assist',
      200,
      startMs,
      `AI ${parsed.data.taskType} via ${result.data.providerUsed} (${result.data.modelUsed})`
    );
    res.json(result.data);
  });

  const smartContextSchema = z.object({
    pageTitle: z.string().max(240).default('Untitled'),
    currentBlockType: z.string().max(40).default('paragraph'),
    currentContent: z.string().max(4000).optional(),
    currentBlockText: z.string().max(4000).optional(),
    previousBlocks: z
      .array(
        z.object({
          type: z.string().max(40),
          content: z.string().max(600),
        })
      )
      .max(8)
      .optional(),
    precedingBlocks: z
      .array(
        z.object({
          type: z.string().max(40),
          content: z.string().max(600),
        })
      )
      .max(8)
      .optional(),
    useAi: z.boolean().default(false),
    providerOverride: z.string().max(40).optional(),
  });

  app.post('/api/ai/smart-context', async (req, res) => {
    const parsed = smartContextSchema.safeParse(req.body || {});
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid smart-context request payload.' });
      return;
    }

    const {
      pageTitle,
      currentBlockType,
      currentContent,
      currentBlockText,
      previousBlocks,
      precedingBlocks,
      useAi,
      providerOverride,
    } = parsed.data;

    const resolvedContent = currentContent ?? currentBlockText ?? '';
    const resolvedPrev = previousBlocks ?? precedingBlocks ?? [];

    const localSuggestions = computeLocalSmartContext({
      pageTitle,
      currentBlockType: currentBlockType as Parameters<typeof computeLocalSmartContext>[0]['currentBlockType'],
      currentContent: resolvedContent,
      previousBlocks: resolvedPrev.map((b) => ({
        type: b.type as Parameters<typeof computeLocalSmartContext>[0]['currentBlockType'],
        content: b.content,
      })),
    });

    if (!useAi) {
      res.json({
        source: 'local',
        providerUsed: 'local-heuristic',
        suggestions: localSuggestions,
      });
      return;
    }

    const contextSummary = [
      `Page title: ${pageTitle}`,
      ...resolvedPrev.slice(-4).map((b, i) => `Prev[${i + 1}] (${b.type}): ${b.content.slice(0, 180)}`),
      `Current (${currentBlockType}): ${resolvedContent.slice(0, 600)}`,
    ].join('\n');

    const prompt = [
      'Return ONLY a strict JSON object {"suggestions":[...]} (no markdown fences) with 3 logical next-block suggestions for a block editor.',
      'Allowed blockType values: paragraph, heading1, heading2, heading3, bulleted_list, numbered_list, todo, toggle, quote, callout, code, divider, database.',
      'Each item must have: blockType, label (max 32 chars), reason (max 70 chars), starterContent (optional short starter text), language (only for code), icon (optional single emoji for callout).',
    ].join(' ');

    const aiRes = await runAiAssist(prisma, {
      taskType: 'generate',
      providerOverride: providerOverride as AiProviderId | undefined,
      prompt,
      text: contextSummary,
    });

    if (aiRes.ok) {
      const parsedAi = parseAiSmartContextJson(
        aiRes.data.output,
        `${aiRes.data.providerUsed}`
      );
      if (parsedAi.length > 0) {
        res.json({
          source: 'ai',
          providerUsed: aiRes.data.providerUsed,
          modelUsed: aiRes.data.modelUsed,
          suggestions: parsedAi,
        });
        return;
      }
    }

    res.json({
      source: 'local-fallback',
      providerUsed: 'local-heuristic',
      fallbackReason: aiRes.ok ? 'Could not parse AI JSON response' : aiRes.error,
      suggestions: localSuggestions,
    });
  });

  // ---------------------------------------------------------------------------
  // 4B. ZERO-KNOWLEDGE ENCRYPTED PUBLIC SNAPSHOTS
  // Decryption keys NEVER touch this server; they live strictly in URL #hash.
  // ---------------------------------------------------------------------------
  const ALLOWED_SNAPSHOT_EXPIRY_HOURS = new Set([0, 24, 168, 720]);

  const createPublicSnapshotSchema = z.object({
    titleHint: z.string().trim().max(120).optional().default('Encrypted Folio Page'),
    ciphertextB64: z.string().min(16).max(512_000),
    ivB64: z.string().min(8).max(64),
    expiresInHours: z.number().int().default(168),
  });

  app.post('/api/public-snapshots', async (req, res) => {
    const startMs = Date.now();
    const parsed = createPublicSnapshotSchema.safeParse(req.body || {});
    if (!parsed.success || !ALLOWED_SNAPSHOT_EXPIRY_HOURS.has(parsed.data.expiresInHours)) {
      res.status(400).json({
        error: 'Invalid encrypted snapshot payload or unsupported expiration window.',
      });
      return;
    }

    const slug = `pub_${crypto.randomBytes(9).toString('base64url')}`;
    const expiresAt =
      parsed.data.expiresInHours > 0
        ? new Date(Date.now() + parsed.data.expiresInHours * 3600 * 1000)
        : null;

    const created = await prisma.publicEncryptedSnapshot.create({
      data: {
        slug,
        titleHint: parsed.data.titleHint || 'Encrypted Folio Page',
        ciphertextB64: parsed.data.ciphertextB64,
        ivB64: parsed.data.ivB64,
        expiresAt,
      },
    });

    await recordAudit(
      'workspace',
      'POST',
      '/api/public-snapshots',
      201,
      startMs,
      `Published zero-knowledge snapshot ${slug}`
    );

    res.status(201).json({
      snapshot: {
        id: created.id,
        slug: created.slug,
        titleHint: created.titleHint,
        expiresAt: created.expiresAt?.toISOString() ?? null,
        viewCount: created.viewCount,
        createdAt: created.createdAt.toISOString(),
      },
    });
  });

  app.get('/api/public-snapshots/:slug', async (req, res) => {
    const slug = String(req.params.slug || '').trim();
    if (!/^pub_[A-Za-z0-9_-]{6,40}$/.test(slug)) {
      res.status(400).json({ error: 'Invalid snapshot slug format.' });
      return;
    }

    const found = await prisma.publicEncryptedSnapshot.findUnique({ where: { slug } });
    if (!found) {
      res.status(404).json({ error: 'Encrypted snapshot not found or already revoked.' });
      return;
    }

    if (found.expiresAt && found.expiresAt.getTime() < Date.now()) {
      res.status(410).json({ error: 'This encrypted public link has expired.' });
      return;
    }

    const updated = await prisma.publicEncryptedSnapshot.update({
      where: { slug },
      data: { viewCount: { increment: 1 } },
    });

    res.json({
      snapshot: {
        slug: updated.slug,
        titleHint: updated.titleHint,
        ciphertextB64: updated.ciphertextB64,
        ivB64: updated.ivB64,
        expiresAt: updated.expiresAt?.toISOString() ?? null,
        viewCount: updated.viewCount,
        createdAt: updated.createdAt.toISOString(),
      },
    });
  });

  app.delete('/api/public-snapshots/:slug', async (req, res) => {
    const startMs = Date.now();
    const slug = String(req.params.slug || '').trim();
    if (!/^pub_[A-Za-z0-9_-]{6,40}$/.test(slug)) {
      res.status(400).json({ error: 'Invalid snapshot slug format.' });
      return;
    }

    const existing = await prisma.publicEncryptedSnapshot.findUnique({ where: { slug } });
    if (!existing) {
      res.status(404).json({ error: 'Snapshot not found.' });
      return;
    }

    await prisma.publicEncryptedSnapshot.delete({ where: { slug } });
    await recordAudit(
      'workspace',
      'DELETE',
      `/api/public-snapshots/${slug}`,
      200,
      startMs,
      `Revoked zero-knowledge snapshot ${slug}`
    );
    res.json({ revoked: true, slug });
  });

  // ---------------------------------------------------------------------------
  // 4C. POST & AGENT BOARD FILE ATTACHMENTS (ONLINE + OFFLINE SYNC + AGENTS)
  // ---------------------------------------------------------------------------
  const createAttachmentSchema = z.object({
    clientTempId: z.string().trim().max(128).optional().nullable(),
    targetType: z.enum(['thread', 'message', 'page']),
    targetId: z.string().trim().min(1).max(128),
    fileName: z.string().trim().min(1).max(240),
    mimeType: z.string().trim().max(120).optional(),
    category: z
      .enum(['error_report', 'log', 'diff', 'screenshot', 'data', 'file'])
      .optional(),
    description: z.string().trim().max(400).optional().default(''),
    uploadedBy: z.string().trim().min(1).max(80).optional().default('workspace-user'),
    uploaderType: z.enum(['user', 'agent']).optional().default('user'),
    contentBase64: z.string().optional(),
    textContent: z.string().optional(),
  });

  function serializeAttachmentMeta(row: {
    id: string;
    clientTempId: string | null;
    targetType: string;
    targetId: string;
    fileName: string;
    mimeType: string;
    sizeBytes: number;
    sha256: string;
    category: string;
    description: string;
    uploadedBy: string;
    uploaderType: string;
    createdAt: Date;
  }) {
    return {
      id: row.id,
      clientTempId: row.clientTempId,
      targetType: row.targetType,
      targetId: row.targetId,
      fileName: row.fileName,
      mimeType: row.mimeType,
      sizeBytes: row.sizeBytes,
      sha256: row.sha256,
      category: row.category,
      description: row.description,
      uploadedBy: row.uploadedBy,
      uploaderType: row.uploaderType === 'agent' ? 'agent' : 'user',
      createdAt: row.createdAt.toISOString(),
      syncState: 'synced' as const,
    };
  }

  app.get('/api/attachments', async (req, res) => {
    const targetType = typeof req.query.targetType === 'string' ? req.query.targetType.trim() : '';
    const targetId = typeof req.query.targetId === 'string' ? req.query.targetId.trim() : '';

    if (targetType && !['thread', 'message', 'page'].includes(targetType)) {
      res.status(400).json({ error: 'Invalid targetType filter.' });
      return;
    }

    const where: Record<string, string> = {};
    if (targetType) where.targetType = targetType;
    if (targetId) where.targetId = targetId;

    const rows = await prisma.postAttachment.findMany({
      where,
      orderBy: { createdAt: 'desc' },
      take: 100,
      select: {
        id: true,
        clientTempId: true,
        targetType: true,
        targetId: true,
        fileName: true,
        mimeType: true,
        sizeBytes: true,
        sha256: true,
        category: true,
        description: true,
        uploadedBy: true,
        uploaderType: true,
        createdAt: true,
      },
    });

    res.json({ attachments: rows.map(serializeAttachmentMeta) });
  });

  const inFlightAttachmentTempIds = new Map<string, Promise<ReturnType<typeof serializeAttachmentMeta>>>();

  app.post('/api/attachments', async (req, res) => {
    const startMs = Date.now();
    const parsed = createAttachmentSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid attachment payload.', details: parsed.error.flatten() });
      return;
    }

    const validated = validateAttachmentInput({
      targetType: parsed.data.targetType,
      targetId: parsed.data.targetId,
      fileName: parsed.data.fileName,
      mimeType: parsed.data.mimeType,
      contentBase64: parsed.data.contentBase64,
      textContent: parsed.data.textContent,
      category: parsed.data.category,
    });
    if (!validated.ok) {
      res.status(400).json({ error: validated.error });
      return;
    }

    const dedupKey = parsed.data.clientTempId
      ? `${validated.targetType}:${validated.targetId}:${parsed.data.clientTempId}`
      : null;

    // Wait on concurrent in-flight upload for the same offline clientTempId
    if (dedupKey && inFlightAttachmentTempIds.has(dedupKey)) {
      const existingMeta = await inFlightAttachmentTempIds.get(dedupKey)!;
      res.status(200).json({ attachment: existingMeta, deduplicated: true });
      return;
    }

    // Idempotent offline sync deduplication via clientTempId
    if (parsed.data.clientTempId) {
      const existing = await prisma.postAttachment.findFirst({
        where: {
          clientTempId: parsed.data.clientTempId,
          targetType: validated.targetType,
          targetId: validated.targetId,
        },
        select: {
          id: true,
          clientTempId: true,
          targetType: true,
          targetId: true,
          fileName: true,
          mimeType: true,
          sizeBytes: true,
          sha256: true,
          category: true,
          description: true,
          uploadedBy: true,
          uploaderType: true,
          createdAt: true,
        },
      });
      if (existing) {
        res.status(200).json({ attachment: serializeAttachmentMeta(existing), deduplicated: true });
        return;
      }
    }

    const createTask = (async () => {
      const rawBuf = Buffer.from(validated.contentBase64, 'base64');
      const sha256 = crypto.createHash('sha256').update(rawBuf).digest('hex');

      // Idempotent deduplication by (targetType, targetId, fileName, sha256) across re-imports
      const existingSameDigest = await runWithSqliteBusyRetry(() =>
        prisma.postAttachment.findFirst({
          where: {
            targetType: validated.targetType,
            targetId: validated.targetId,
            fileName: validated.fileName,
            sha256,
          },
          select: {
            id: true,
            clientTempId: true,
            targetType: true,
            targetId: true,
            fileName: true,
            mimeType: true,
            sizeBytes: true,
            sha256: true,
            category: true,
            description: true,
            uploadedBy: true,
            uploaderType: true,
            createdAt: true,
          },
        })
      );
      if (existingSameDigest) {
        return serializeAttachmentMeta(existingSameDigest);
      }

      const created = await runWithSqliteBusyRetry(() =>
        prisma.postAttachment.create({
          data: {
            clientTempId: parsed.data.clientTempId ?? null,
            targetType: validated.targetType,
            targetId: validated.targetId,
            fileName: validated.fileName,
            mimeType: validated.mimeType,
            sizeBytes: rawBuf.byteLength,
            sha256,
            category: validated.category,
            description: parsed.data.description,
            uploadedBy: parsed.data.uploadedBy,
            uploaderType: parsed.data.uploaderType,
            contentBase64: validated.contentBase64,
          },
          select: {
            id: true,
            clientTempId: true,
            targetType: true,
            targetId: true,
            fileName: true,
            mimeType: true,
            sizeBytes: true,
            sha256: true,
            category: true,
            description: true,
            uploadedBy: true,
            uploaderType: true,
            createdAt: true,
          },
        })
      );

      broadcastAgentBoardEvent({
        action: 'attachment:created',
        targetType: created.targetType,
        targetId: created.targetId,
        attachmentId: created.id,
      });

      await recordAudit(
        created.uploaderType === 'agent' ? created.uploadedBy : 'workspace',
        'POST',
        '/api/attachments',
        201,
        startMs,
        `Attached ${created.fileName} (${created.category}) to ${created.targetType}:${created.targetId}`
      );

      return serializeAttachmentMeta(created);
    })();

    if (dedupKey) {
      inFlightAttachmentTempIds.set(dedupKey, createTask);
    }

    try {
      const serialized = await createTask;
      res.status(201).json({ attachment: serialized });
    } finally {
      if (dedupKey) {
        inFlightAttachmentTempIds.delete(dedupKey);
      }
    }
  });

  app.get('/api/attachments/:id/content', async (req, res) => {
    const id = String(req.params.id || '').trim();
    const row = await prisma.postAttachment.findUnique({ where: { id } });
    if (!row) {
      res.status(404).json({ error: 'Attachment not found.' });
      return;
    }

    const previewKind = getAttachmentPreviewKind(row.fileName, row.mimeType);
    if (previewKind === 'text') {
      const { text, truncated } = decodeBase64ToText(row.contentBase64, 120_000);
      res.json({
        id: row.id,
        fileName: row.fileName,
        mimeType: row.mimeType,
        previewKind,
        text,
        truncated,
        contentBase64: row.sizeBytes <= 512 * 1024 ? row.contentBase64 : undefined,
      });
      return;
    }

    if (previewKind === 'image') {
      res.json({
        id: row.id,
        fileName: row.fileName,
        mimeType: row.mimeType,
        previewKind,
        contentBase64: row.contentBase64,
      });
      return;
    }

    res.json({
      id: row.id,
      fileName: row.fileName,
      mimeType: row.mimeType,
      previewKind: 'none',
    });
  });

  app.get('/api/attachments/:id/download', async (req, res) => {
    const id = String(req.params.id || '').trim();
    const row = await prisma.postAttachment.findUnique({ where: { id } });
    if (!row) {
      res.status(404).json({ error: 'Attachment not found.' });
      return;
    }

    const safeName = sanitizeAttachmentFileName(row.fileName);
    const rawBuf = Buffer.from(row.contentBase64, 'base64');

    // Enforce strict download sandboxing so uploaded files can never execute inline
    res.setHeader('Content-Type', 'application/octet-stream');
    res.setHeader('Content-Disposition', `attachment; filename="${safeName}"`);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Security-Policy', "default-src 'none'; sandbox");
    res.setHeader('Cache-Control', 'private, no-store');
    res.setHeader('Content-Length', String(rawBuf.byteLength));
    res.send(rawBuf);
  });

  app.delete('/api/attachments/:id', async (req, res) => {
    const startMs = Date.now();
    const id = String(req.params.id || '').trim();
    const existing = await prisma.postAttachment.findUnique({
      where: { id },
      select: { id: true, targetType: true, targetId: true, fileName: true },
    });
    if (!existing) {
      res.status(404).json({ error: 'Attachment not found.' });
      return;
    }

    await prisma.postAttachment.delete({ where: { id } });
    broadcastAgentBoardEvent({
      action: 'attachment:deleted',
      targetType: existing.targetType,
      targetId: existing.targetId,
      attachmentId: existing.id,
    });
    await recordAudit(
      'workspace',
      'DELETE',
      `/api/attachments/${id}`,
      200,
      startMs,
      `Deleted attachment ${existing.fileName}`
    );
    res.json({ deleted: true, id });
  });

  // ---------------------------------------------------------------------------
  // 5C. ENTERPRISE FILE MANAGEMENT — ORPHANED, LARGE & ENCRYPTED STORAGE PRUNING
  // ---------------------------------------------------------------------------
  async function buildStorageAuditSnapshot(largeThresholdBytes: number) {
    const [attachments, threads, messages, indexedPages, encryptedRecords, crdtOps] =
      await Promise.all([
        prisma.postAttachment.findMany({
          orderBy: { createdAt: 'desc' },
          select: {
            id: true,
            targetType: true,
            targetId: true,
            fileName: true,
            mimeType: true,
            sizeBytes: true,
            sha256: true,
            category: true,
            uploadedBy: true,
            createdAt: true,
          },
        }),
        prisma.agentThread.findMany({ select: { id: true } }),
        prisma.agentMessage.findMany({ select: { id: true } }),
        prisma.agentDocumentIndex.findMany({ select: { id: true } }),
        prisma.encryptedRecord.findMany({
          select: {
            id: true,
            entityType: true,
            entityId: true,
            ciphertext: true,
            deleted: true,
            updatedAt: true,
          },
        }),
        prisma.crdtOperation.findMany({
          orderBy: { seq: 'desc' },
          take: 200,
          select: {
            seq: true,
            opId: true,
            entityType: true,
            entityId: true,
            ciphertext: true,
            createdAt: true,
          },
        }),
      ]);

    // Union of live non-deleted encrypted pages AND agent-indexed pages so private E2EE pages are NEVER flagged orphaned
    const livePageIds = new Set<string>();
    const liveSnapshotByEntity = new Map<string, number>();
    for (const p of indexedPages) livePageIds.add(p.id);
    for (const rec of encryptedRecords) {
      if (!rec.deleted) {
        if (rec.entityType === 'page') livePageIds.add(rec.entityId);
        liveSnapshotByEntity.set(`${rec.entityType}:${rec.entityId}`, rec.updatedAt.getTime());
      }
    }

    // Identify superseded CRDT deltas older than the latest encrypted snapshot (at least 10m older)
    const staleCrdtOps = crdtOps.filter((op) => {
      const snapMs = liveSnapshotByEntity.get(`${op.entityType}:${op.entityId}`);
      if (!snapMs) return false;
      return op.createdAt.getTime() < snapMs - 10 * 60_000;
    });

    const items = classifyStorageItems({
      attachments,
      liveThreadIds: threads.map((t) => t.id),
      liveMessageIds: messages.map((m) => m.id),
      livePageIds,
      encryptedRecords,
      staleCrdtOps,
      largeThresholdBytes,
    });

    const summary = computeStorageSummary(items, largeThresholdBytes);
    return {
      scannedAt: new Date().toISOString(),
      largeThresholdBytes,
      summary,
      items,
    };
  }

  app.get('/api/storage/files', async (req, res) => {
    const rawKb = Number(req.query.largeThresholdKb);
    const thresholdKb = Number.isFinite(rawKb)
      ? Math.max(4, Math.min(10_240, Math.round(rawKb)))
      : Math.round(DEFAULT_LARGE_FILE_THRESHOLD_BYTES / 1024);
    const snapshot = await buildStorageAuditSnapshot(thresholdKb * 1024);
    res.json(snapshot);
  });

  const pruneStorageSchema = z.object({
    items: z
      .array(
        z.object({
          id: z.string().min(1).max(120),
          itemType: z.enum([
            'attachment',
            'encrypted_tombstone',
            'encrypted_live',
            'crdt_delta',
            'local_cache',
          ]),
        })
      )
      .min(1)
      .max(200),
    confirmPrune: z.literal(true),
    largeThresholdKb: z.number().int().min(4).max(10_240).optional(),
  });

  app.post('/api/storage/files/prune', adminLockGuard, async (req, res) => {
    const startMs = Date.now();
    const parsed = pruneStorageSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: 'Invalid storage prune request. Explicit confirmPrune: true and valid item IDs are required.',
        details: parsed.error.flatten(),
      });
      return;
    }

    const thresholdBytes = (parsed.data.largeThresholdKb ?? 32) * 1024;
    const before = await buildStorageAuditSnapshot(thresholdBytes);
    const serverSideRequested = parsed.data.items.filter((i) => i.itemType !== 'local_cache');
    const validated = validatePruneSelection(serverSideRequested, before.items);

    const totalDeletable =
      validated.attachmentIds.length +
      validated.encryptedTombstoneIds.length +
      validated.crdtDeltaOpIds.length;

    if (totalDeletable === 0) {
      res.status(400).json({
        error:
          validated.rejected[0]?.reason ||
          'No eligible prunable files found in selection.',
        rejectedIds: validated.rejected,
      });
      return;
    }

    await prisma.$transaction(async (tx) => {
      if (validated.attachmentIds.length > 0) {
        await tx.postAttachment.deleteMany({
          where: { id: { in: validated.attachmentIds } },
        });
      }
      if (validated.encryptedTombstoneIds.length > 0) {
        // SQL-level safety predicate: ONLY delete soft-deleted tombstones
        await tx.encryptedRecord.deleteMany({
          where: {
            id: { in: validated.encryptedTombstoneIds },
            deleted: true,
          },
        });
      }
      if (validated.crdtDeltaOpIds.length > 0) {
        await tx.crdtOperation.deleteMany({
          where: { opId: { in: validated.crdtDeltaOpIds } },
        });
      }
    });

    const prunedIds = [
      ...validated.attachmentIds,
      ...validated.encryptedTombstoneIds,
      ...validated.crdtDeltaOpIds,
    ];
    const auditHash = crypto
      .createHash('sha256')
      .update(
        JSON.stringify({
          at: new Date().toISOString(),
          prunedIds,
          bytesReclaimed: validated.estimatedBytesReclaimed,
        })
      )
      .digest('hex')
      .slice(0, 16);

    await recordAudit(
      'workspace-admin',
      'POST',
      '/api/storage/files/prune',
      200,
      startMs,
      `Securely pruned ${prunedIds.length} storage object(s), reclaimed ${validated.estimatedBytesReclaimed} bytes (audit:${auditHash})`
    );

    const after = await buildStorageAuditSnapshot(thresholdBytes);
    res.json({
      prunedCount: prunedIds.length,
      skippedCount: validated.rejected.length,
      bytesReclaimed: validated.estimatedBytesReclaimed,
      auditHash,
      prunedIds,
      rejectedIds: validated.rejected,
      summary: after.summary,
    });
  });

  // ---------------------------------------------------------------------------
  // 5. SWE MULTI-AGENT COMMUNICATION & HANDOFF BOARD (UI + OAUTH REST + WS)
  // ---------------------------------------------------------------------------
  app.get('/api/agents/channels', async (_req, res) => {
    const channels = await listAgentChannels(prisma);
    res.json({ channels });
  });

  app.get('/api/agents/metrics', async (req, res) => {
    const rawWindow = String(req.query.window || 'all');
    const window: AgentMetricsWindow =
      rawWindow === '24h' || rawWindow === '7d' || rawWindow === '30d' || rawWindow === 'all'
        ? rawWindow
        : 'all';
    const channelId = req.query.channelId ? String(req.query.channelId) : 'all';
    const metrics = await getAgentOperationsMetrics(prisma, { channelId, window });
    res.json({ metrics });
  });

  const createChannelSchema = z.object({
    name: z.string().min(2).max(50),
    description: z.string().max(240).default(''),
  });

  app.post('/api/agents/channels', async (req, res) => {
    const parsed = createChannelSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid channel name' });
      return;
    }
    const slug = parsed.data.name
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9-]+/g, '-')
      .replace(/^-|-$/g, '');
    if (!slug) {
      res.status(400).json({ error: 'Channel slug cannot be empty' });
      return;
    }
    try {
      const ch = await prisma.agentChannel.create({
        data: { slug, name: slug, description: parsed.data.description },
      });
      broadcastAgentBoardEvent({ action: 'channel:created', channelId: ch.id });
      res.status(201).json({ channel: ch });
    } catch {
      res.status(409).json({ error: `Channel #${slug} already exists.` });
    }
  });

  app.get('/api/agents/threads', async (req, res) => {
    const threads = await listAgentThreads(prisma, {
      channelId: req.query.channelId ? String(req.query.channelId) : undefined,
      channelSlug: req.query.channel ? String(req.query.channel) : undefined,
      kind: req.query.kind ? String(req.query.kind) : undefined,
      status: req.query.status ? String(req.query.status) : undefined,
      agent: req.query.agent ? String(req.query.agent) : undefined,
      awaiting: req.query.awaiting ? String(req.query.awaiting) : undefined,
      verdict: req.query.verdict ? String(req.query.verdict) : undefined,
      tag: req.query.tag ? String(req.query.tag) : undefined,
      includeArchived: req.query.includeArchived === 'true',
      q: req.query.q ? String(req.query.q) : undefined,
    });
    res.json({ threads });
  });

  app.get('/api/agents/threads/:id', async (req, res) => {
    const thread = await getAgentThreadDetail(prisma, req.params.id);
    if (!thread) {
      res.status(404).json({ error: 'Handoff thread not found' });
      return;
    }
    res.json({ thread });
  });

  const createThreadSchema = z.object({
    channelId: z.string().min(1),
    title: z.string().min(3).max(200),
    kind: z.enum(['handoff', 'blocker', 'friction', 'issue', 'note']).default('handoff'),
    priority: z.enum(['critical', 'high', 'medium', 'low']).default('medium'),
    fromAgent: z.string().min(1).max(60),
    toAgent: z.string().min(1).max(60).default('any'),
    awaitingActor: z.string().max(60).optional(),
    verdict: z.enum(['PENDING', 'VERIFIED', 'WITHDRAWN', 'SUPERSEDED']).default('PENDING'),
    isProtected: z.boolean().default(false),
    isStandingChannel: z.boolean().default(false),
    lastCommitSha: z.string().max(64).nullable().optional(),
    githubItemId: z.string().max(80).nullable().optional(),
    githubIssueUrl: z.string().max(300).nullable().optional(),
    senderProvider: z.enum(['codex', 'chatgpt', 'claude', 'custom', 'human']).default('human'),
    linkedPageId: z.string().nullable().optional(),
    gitBranch: z.string().max(120).nullable().optional(),
    filePaths: z.array(z.string().max(200)).default([]),
    tags: z.array(z.string().max(32)).max(8).optional(),
    autoTag: z.boolean().default(true),
    reproSteps: z.string().max(4000).nullable().optional(),
    acceptanceCriteria: z.string().max(4000).nullable().optional(),
    bodyMarkdown: z.string().min(1).max(40000),
  });

  app.post('/api/agents/threads', async (req, res) => {
    const parsed = createThreadSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid handoff thread payload', details: parsed.error.flatten() });
      return;
    }
    const d = parsed.data;
    const explicitTags = normalizeThreadTags(d.tags ?? []);
    const autoSuggestedTags =
      explicitTags.length === 0 && d.autoTag !== false
        ? suggestHandoffTags({
            title: d.title,
            summary: d.bodyMarkdown.slice(0, 280),
            kind: d.kind,
            priority: d.priority,
            reproSteps: d.reproSteps,
            acceptanceCriteria: d.acceptanceCriteria,
            gitBranch: d.gitBranch,
            filePaths: d.filePaths,
            messages: [d.bodyMarkdown],
          })
            .slice(0, 3)
            .map((s) => s.tag)
        : [];
    const finalTags = explicitTags.length > 0 ? explicitTags : autoSuggestedTags;

    const created = await prisma.agentThread.create({
      data: {
        channelId: d.channelId,
        title: d.title,
        kind: d.kind,
        priority: d.priority,
        status: d.kind === 'blocker' ? 'blocked' : 'open',
        fromAgent: d.fromAgent,
        toAgent: d.toAgent,
        awaitingActor: d.awaitingActor || d.toAgent,
        verdict: d.verdict,
        isProtected: d.isProtected,
        isStandingChannel: d.isStandingChannel,
        lastCommitSha: d.lastCommitSha || null,
        githubItemId: d.githubItemId || null,
        githubIssueUrl: d.githubIssueUrl || null,
        linkedPageId: d.linkedPageId || null,
        gitBranch: d.gitBranch || null,
        filePathsJson: JSON.stringify(d.filePaths),
        tagsJson: JSON.stringify(finalTags),
        reproSteps: d.reproSteps || null,
        acceptanceCriteria: d.acceptanceCriteria || null,
        summary: d.bodyMarkdown.slice(0, 280),
        messages: {
          create: {
            senderAgent: d.fromAgent,
            senderProvider: d.senderProvider,
            messageType: d.kind === 'blocker' ? 'blocker' : d.kind === 'friction' ? 'friction' : 'handoff',
            bodyMarkdown: d.bodyMarkdown,
            artifactsJson: JSON.stringify(d.filePaths.map((f) => ({ kind: 'file', label: f }))),
          },
        },
      },
    });
    if (d.githubItemId) {
      await prisma.gitHubTrackedItem
        .update({ where: { id: d.githubItemId }, data: { linkedThreadId: created.id } })
        .catch(() => null);
    }
    const detail = await getAgentThreadDetail(prisma, created.id);
    broadcastAgentBoardEvent({ action: 'thread:created', threadId: created.id });
    void emitFolioEvent(prisma, {
      eventType: 'thread.created',
      payload: { thread: detail },
      onBoardEvent: broadcastAgentBoardEvent,
    }).catch(() => null);
    res.status(201).json({ thread: detail });
  });

  const postMessageSchema = z.object({
    senderAgent: z.string().min(1).max(60),
    senderProvider: z.enum(['codex', 'chatgpt', 'claude', 'custom', 'human']).default('human'),
    messageType: z
      .enum(['handoff', 'blocker', 'friction', 'patch_diff', 'resolution', 'comment'])
      .default('comment'),
    bodyMarkdown: z.string().min(1).max(40000),
    artifacts: z
      .array(
        z.object({
          kind: z.enum(['file', 'command', 'diff', 'error']),
          label: z.string().max(200),
          content: z.string().max(12000).optional(),
        })
      )
      .default([]),
    handoffToAgent: z.string().max(60).optional(),
  });

  app.post('/api/agents/threads/:id/messages', async (req, res) => {
    const parsed = postMessageSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid message payload' });
      return;
    }
    const existing = await prisma.agentThread.findUnique({ where: { id: req.params.id } });
    if (!existing) {
      res.status(404).json({ error: 'Thread not found' });
      return;
    }
    const d = parsed.data;
    const msg = await prisma.agentMessage.create({
      data: {
        threadId: existing.id,
        senderAgent: d.senderAgent,
        senderProvider: d.senderProvider,
        messageType: d.messageType,
        bodyMarkdown: d.bodyMarkdown,
        artifactsJson: JSON.stringify(d.artifacts),
      },
    });

    const nextStatus =
      d.messageType === 'resolution'
        ? 'resolved'
        : d.messageType === 'blocker'
          ? 'blocked'
          : existing.status;

    await prisma.agentThread.update({
      where: { id: existing.id },
      data: {
        status: nextStatus,
        ...(d.handoffToAgent ? { toAgent: d.handoffToAgent, claimedBy: null, status: 'open' } : {}),
        updatedAt: new Date(),
      },
    });

    broadcastAgentBoardEvent({ action: 'message:created', threadId: existing.id, messageId: msg.id });
    const detail = await getAgentThreadDetail(prisma, existing.id);
    void emitFolioEvent(prisma, {
      eventType: nextStatus === 'resolved' ? 'thread.resolved' : 'thread.message_posted',
      payload: { thread: detail, message: msg },
      onBoardEvent: broadcastAgentBoardEvent,
    }).catch(() => null);
    res.status(201).json({ thread: detail });
  });

  app.patch('/api/agents/threads/:id', async (req, res) => {
    const schema = z.object({
      status: z.enum(['open', 'claimed', 'blocked', 'resolved']).optional(),
      claimedBy: z.string().nullable().optional(),
      toAgent: z.string().max(60).optional(),
      awaitingActor: z.string().max(60).optional(),
      verdict: z.enum(['PENDING', 'VERIFIED', 'WITHDRAWN', 'SUPERSEDED']).optional(),
      isProtected: z.boolean().optional(),
      isStandingChannel: z.boolean().optional(),
      supersededByThreadId: z.string().nullable().optional(),
      lastCommitSha: z.string().max(64).nullable().optional(),
      githubItemId: z.string().nullable().optional(),
      githubIssueUrl: z.string().max(300).nullable().optional(),
      archived: z.boolean().optional(),
      priority: z.enum(['critical', 'high', 'medium', 'low']).optional(),
      summary: z.string().max(2000).optional(),
      tags: z.array(z.string().max(32)).max(8).optional(),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid thread update' });
      return;
    }
    const existing = await prisma.agentThread.findUnique({ where: { id: req.params.id } });
    if (!existing) {
      res.status(404).json({ error: 'Thread not found' });
      return;
    }
    if (
      existing.isProtected &&
      parsed.data.isProtected !== false &&
      (parsed.data.status === 'resolved' ||
        parsed.data.verdict === 'WITHDRAWN' ||
        parsed.data.archived === true)
    ) {
      res.status(409).json({
        error:
          'Protected standing thread cannot be closed or archived while protection is enabled. Unprotect it first.',
      });
      return;
    }
    const updated = await prisma.agentThread.update({
      where: { id: req.params.id },
      data: {
        ...(parsed.data.status !== undefined ? { status: parsed.data.status } : {}),
        ...(parsed.data.claimedBy !== undefined ? { claimedBy: parsed.data.claimedBy } : {}),
        ...(parsed.data.toAgent !== undefined ? { toAgent: parsed.data.toAgent } : {}),
        ...(parsed.data.awaitingActor !== undefined ? { awaitingActor: parsed.data.awaitingActor } : {}),
        ...(parsed.data.verdict !== undefined ? { verdict: parsed.data.verdict } : {}),
        ...(parsed.data.isProtected !== undefined ? { isProtected: parsed.data.isProtected } : {}),
        ...(parsed.data.isStandingChannel !== undefined ? { isStandingChannel: parsed.data.isStandingChannel } : {}),
        ...(parsed.data.supersededByThreadId !== undefined ? { supersededByThreadId: parsed.data.supersededByThreadId } : {}),
        ...(parsed.data.lastCommitSha !== undefined ? { lastCommitSha: parsed.data.lastCommitSha } : {}),
        ...(parsed.data.githubItemId !== undefined ? { githubItemId: parsed.data.githubItemId } : {}),
        ...(parsed.data.githubIssueUrl !== undefined ? { githubIssueUrl: parsed.data.githubIssueUrl } : {}),
        ...(parsed.data.archived !== undefined ? { archivedAt: parsed.data.archived ? new Date() : null } : {}),
        ...(parsed.data.priority !== undefined ? { priority: parsed.data.priority } : {}),
        ...(parsed.data.summary !== undefined ? { summary: parsed.data.summary } : {}),
        ...(parsed.data.tags !== undefined
          ? { tagsJson: JSON.stringify(normalizeThreadTags(parsed.data.tags)) }
          : {}),
      },
    });
    broadcastAgentBoardEvent({ action: 'thread:updated', threadId: updated.id });
    const detail = await getAgentThreadDetail(prisma, updated.id);
    if (parsed.data.status !== undefined) {
      void emitFolioEvent(prisma, {
        eventType: 'status.changed',
        payload: { thread: detail, status: { to: parsed.data.status } },
        onBoardEvent: broadcastAgentBoardEvent,
      }).catch(() => null);
    }
    if (parsed.data.status === 'resolved' || parsed.data.status === 'blocked') {
      void emitFolioEvent(prisma, {
        eventType: parsed.data.status === 'resolved' ? 'thread.resolved' : 'thread.blocked',
        payload: { thread: detail },
        onBoardEvent: broadcastAgentBoardEvent,
      }).catch(() => null);
    }
    res.json({ thread: detail });
  });

  // Scan a single thread's messages + metadata for auto-tag suggestions (optionally apply them)
  app.post('/api/agents/threads/:id/auto-tag', async (req, res) => {
    const apply = req.body?.apply === true;
    const detail = await getAgentThreadDetail(prisma, req.params.id);
    if (!detail) {
      res.status(404).json({ error: 'Handoff thread not found' });
      return;
    }
    const suggestions = suggestHandoffTags({
      title: detail.title,
      summary: detail.summary,
      kind: detail.kind,
      priority: detail.priority,
      reproSteps: detail.reproSteps,
      acceptanceCriteria: detail.acceptanceCriteria,
      gitBranch: detail.gitBranch,
      filePaths: detail.filePaths,
      messages: (detail.messages ?? []).map((m) => m.bodyMarkdown),
    });

    if (apply && suggestions.length > 0) {
      const merged = normalizeThreadTags([
        ...detail.tags,
        ...suggestions.slice(0, 3).map((s) => s.tag),
      ]);
      await prisma.agentThread.update({
        where: { id: detail.id },
        data: { tagsJson: JSON.stringify(merged) },
      });
      broadcastAgentBoardEvent({ action: 'thread:updated', threadId: detail.id });
      const refreshed = await getAgentThreadDetail(prisma, detail.id);
      res.json({ thread: refreshed, suggestions, appliedTags: merged });
      return;
    }

    res.json({ thread: detail, suggestions, appliedTags: detail.tags });
  });

  // Batch scan & auto-tag all active threads on the board
  app.post('/api/agents/auto-tag-all', async (_req, res) => {
    const activeThreads = await prisma.agentThread.findMany({
      where: { archivedAt: null },
      include: { messages: { select: { bodyMarkdown: true } } },
    });
    let updatedCount = 0;
    for (const t of activeThreads) {
      let existingTags: string[] = [];
      try {
        existingTags = normalizeThreadTags(JSON.parse(t.tagsJson || '[]'));
      } catch {
        existingTags = [];
      }
      let filePaths: string[] = [];
      try {
        filePaths = JSON.parse(t.filePathsJson || '[]');
      } catch {
        filePaths = [];
      }
      const suggestions = suggestHandoffTags({
        title: t.title,
        summary: t.summary,
        kind: t.kind,
        priority: t.priority,
        reproSteps: t.reproSteps,
        acceptanceCriteria: t.acceptanceCriteria,
        gitBranch: t.gitBranch,
        filePaths,
        messages: t.messages.map((m) => m.bodyMarkdown),
      });
      const merged = normalizeThreadTags([
        ...existingTags,
        ...suggestions.slice(0, 2).map((s) => s.tag),
      ]);
      if (merged.length !== existingTags.length) {
        await prisma.agentThread.update({
          where: { id: t.id },
          data: { tagsJson: JSON.stringify(merged) },
        });
        updatedCount += 1;
      }
    }
    if (updatedCount > 0) {
      broadcastAgentBoardEvent({ action: 'board:autotagged' });
    }
    const threads = await listAgentThreads(prisma, {});
    res.json({ updatedCount, threads });
  });

  app.post('/api/agents/threads/:id/link-github', async (req, res) => {
    const schema = z.object({
      githubItemId: z.string().min(1).nullable(),
      commitSha: z.string().max(64).nullable().optional(),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid GitHub link request' });
      return;
    }
    const thread = await prisma.agentThread.findUnique({ where: { id: req.params.id } });
    if (!thread) {
      res.status(404).json({ error: 'Thread not found' });
      return;
    }
    if (!parsed.data.githubItemId) {
      await prisma.agentThread.update({
        where: { id: thread.id },
        data: { githubItemId: null, githubIssueUrl: null },
      });
      await prisma.gitHubTrackedItem.updateMany({
        where: { linkedThreadId: thread.id },
        data: { linkedThreadId: null },
      });
      broadcastAgentBoardEvent({ action: 'thread:updated', threadId: thread.id });
      res.json({ thread: await getAgentThreadDetail(prisma, thread.id) });
      return;
    }

    const item = await prisma.gitHubTrackedItem.findUnique({ where: { id: parsed.data.githubItemId } });
    if (!item) {
      res.status(404).json({ error: 'GitHub issue/PR not found' });
      return;
    }
    const ghUrl =
      item.externalUrl ||
      `https://github.com/${item.repoFullName}/${item.kind === 'pull_request' ? 'pull' : 'issues'}/${item.number}`;
    await prisma.agentThread.update({
      where: { id: thread.id },
      data: {
        githubItemId: item.id,
        githubIssueUrl: ghUrl,
        ...(parsed.data.commitSha ? { lastCommitSha: parsed.data.commitSha } : {}),
      },
    });
    await prisma.gitHubTrackedItem.update({
      where: { id: item.id },
      data: { linkedThreadId: thread.id },
    });
    const detail = await getAgentThreadDetail(prisma, thread.id);
    broadcastAgentBoardEvent({ action: 'thread:updated', threadId: thread.id });
    void emitFolioEvent(prisma, {
      eventType: 'github.issue_linked',
      payload: { thread: detail, github: item },
      onBoardEvent: broadcastAgentBoardEvent,
    }).catch(() => null);
    res.json({ thread: detail });
  });

  app.delete('/api/agents/threads/:id', async (req, res) => {
    const existing = await prisma.agentThread.findUnique({ where: { id: req.params.id } });
    if (!existing) {
      res.status(404).json({ error: 'Thread not found' });
      return;
    }
    if (existing.isProtected) {
      res.status(409).json({
        error:
          'Protected standing thread cannot be deleted while protection is enabled. Unprotect it first.',
      });
      return;
    }
    await prisma.agentThread.delete({ where: { id: req.params.id } }).catch(() => null);
    broadcastAgentBoardEvent({ action: 'thread:deleted', threadId: req.params.id });
    res.json({ deleted: true });
  });

  // Unified Agent Board Awareness Snapshot (Session or Bearer token)
  app.get('/api/v1/board/summary', async (req, res) => {
    const startMs = Date.now();
    const authHeader = req.get('authorization');
    if (authHeader && authHeader.toLowerCase().startsWith('bearer ')) {
      const auth = await verifyBearerToken(req);
      if (!auth) {
        res.status(401).json({ error: 'Unauthorized: invalid Bearer token' });
        return;
      }
      await recordAudit(auth.providerType, 'GET', '/api/v1/board/summary', 200, startMs, 'Fetched board awareness snapshot');
    }
    const [channels, threads, policy] = await Promise.all([
      listAgentChannels(prisma),
      listAgentThreads(prisma, { includeArchived: false }),
      getClerkPolicy(prisma),
    ]);
    const awaitingGroups: Record<string, Array<{ id: string; title: string; status: string; priority: string; kind: string; linkedPr: number | null }>> = {};
    for (const t of threads) {
      const key = t.awaitingActor || t.toAgent || 'unassigned';
      if (!awaitingGroups[key]) awaitingGroups[key] = [];
      awaitingGroups[key].push({
        id: t.id,
        title: t.title,
        status: t.status,
        priority: t.priority,
        kind: t.kind,
        linkedPr: t.linkedGithubItem?.number ?? null,
      });
    }
    const openBlockers = threads.filter((t) => t.kind === 'blocker' || t.status === 'blocked');
    res.json({
      generatedAt: new Date().toISOString(),
      totals: {
        channels: channels.length,
        activeThreads: threads.length,
        openBlockers: openBlockers.length,
        linkedGitHubItems: threads.filter((t) => t.githubItemId != null || t.linkedGithubItem != null).length,
      },
      clerkPolicy: {
        retirementWaitHours: policy.retirementWaitHours,
        editCooldownMinutes: policy.editCooldownMinutes,
        maxArchivesPerRun: policy.maxArchivesPerRun,
        activeCap: policy.activeCap,
        maxDetailsChars: policy.maxDetailsChars,
      },
      awaitingGroups,
      channels: channels.map((c) => ({ id: c.id, slug: c.slug, name: c.name, threadCount: c.threadCount })),
    });
  });

  // OAuth-Protected Agent Board REST API v1 (100% Agent Awareness & Full Control)
  app.get('/api/v1/agent-board/channels', async (req, res) => {
    const startMs = Date.now();
    const auth = await verifyBearerToken(req);
    if (!auth) {
      res.status(401).json({ error: 'Unauthorized: Bearer token required' });
      return;
    }
    const channels = await listAgentChannels(prisma);
    await recordAudit(auth.providerType, 'GET', '/api/v1/agent-board/channels', 200, startMs, `Listed ${channels.length} channels`);
    res.json({ channels });
  });

  app.get('/api/v1/agent-board/threads', async (req, res) => {
    const startMs = Date.now();
    const auth = await verifyBearerToken(req);
    if (!auth) {
      res.status(401).json({ error: 'Unauthorized: Bearer token required' });
      return;
    }
    const threads = await listAgentThreads(prisma, {
      channelSlug: req.query.channel ? String(req.query.channel) : undefined,
      status: req.query.status ? String(req.query.status) : undefined,
      kind: req.query.kind ? String(req.query.kind) : undefined,
      agent: req.query.agent ? String(req.query.agent) : undefined,
      awaiting: req.query.awaiting ? String(req.query.awaiting) : undefined,
      verdict: req.query.verdict ? String(req.query.verdict) : undefined,
      includeArchived: req.query.includeArchived === 'true',
    });
    await recordAudit(auth.providerType, 'GET', '/api/v1/agent-board/threads', 200, startMs, `Listed ${threads.length} handoff threads`);
    res.json({ threads });
  });

  app.get('/api/v1/agent-board/threads/:id', async (req, res) => {
    const startMs = Date.now();
    const auth = await verifyBearerToken(req);
    if (!auth) {
      res.status(401).json({ error: 'Unauthorized: Bearer token required' });
      return;
    }
    const thread = await getAgentThreadDetail(prisma, req.params.id);
    if (!thread) {
      res.status(404).json({ error: 'Thread not found' });
      return;
    }
    await recordAudit(auth.providerType, 'GET', `/api/v1/agent-board/threads/${thread.id}`, 200, startMs, `Inspected thread ${thread.title}`);
    res.json({ thread });
  });

  app.post('/api/v1/agent-board/threads', async (req, res) => {
    const startMs = Date.now();
    const auth = await verifyBearerToken(req);
    if (!auth) {
      res.status(401).json({ error: 'Unauthorized: Bearer token required' });
      return;
    }
    const channelSlug = String(req.body?.channel || 'backend-architecture');
    let channel = await prisma.agentChannel.findUnique({ where: { slug: channelSlug } });
    if (!channel) {
      channel = await prisma.agentChannel.findFirst();
    }
    if (!channel) {
      res.status(400).json({ error: 'No agent channel available' });
      return;
    }
    const title = String(req.body?.title || 'Agent Handoff Note').slice(0, 200);
    const bodyMarkdown = String(req.body?.bodyMarkdown || req.body?.body || '').slice(0, 40000);
    const kind = ['handoff', 'blocker', 'friction', 'issue', 'note'].includes(req.body?.kind)
      ? String(req.body.kind)
      : 'handoff';
    const created = await prisma.agentThread.create({
      data: {
        channelId: channel.id,
        title,
        kind,
        priority: String(req.body?.priority || 'medium'),
        status: kind === 'blocker' ? 'blocked' : 'open',
        fromAgent: String(req.body?.fromAgent || auth.clientName),
        toAgent: String(req.body?.toAgent || 'any'),
        awaitingActor: String(req.body?.awaitingActor || req.body?.toAgent || 'any'),
        verdict: String(req.body?.verdict || 'PENDING'),
        lastCommitSha: req.body?.lastCommitSha ? String(req.body.lastCommitSha).slice(0, 64) : null,
        githubItemId: req.body?.githubItemId ? String(req.body.githubItemId) : null,
        githubIssueUrl: req.body?.githubIssueUrl ? String(req.body.githubIssueUrl).slice(0, 300) : null,
        gitBranch: req.body?.gitBranch ? String(req.body.gitBranch) : null,
        filePathsJson: JSON.stringify(Array.isArray(req.body?.filePaths) ? req.body.filePaths : []),
        summary: bodyMarkdown.slice(0, 280),
        messages: {
          create: {
            senderAgent: String(req.body?.fromAgent || auth.clientName),
            senderProvider: auth.providerType,
            messageType: kind === 'blocker' ? 'blocker' : 'handoff',
            bodyMarkdown: bodyMarkdown || title,
            artifactsJson: '[]',
          },
        },
      },
    });
    broadcastAgentBoardEvent({ action: 'thread:created', threadId: created.id });
    await recordAudit(auth.providerType, 'POST', '/api/v1/agent-board/threads', 201, startMs, `Agent created ${kind}: ${title}`);
    res.status(201).json({ thread: await getAgentThreadDetail(prisma, created.id) });
  });

  app.patch('/api/v1/agent-board/threads/:id', async (req, res) => {
    const startMs = Date.now();
    const auth = await verifyBearerToken(req);
    if (!auth) {
      res.status(401).json({ error: 'Unauthorized: Bearer token required' });
      return;
    }
    const existing = await prisma.agentThread.findUnique({ where: { id: req.params.id } });
    if (!existing) {
      res.status(404).json({ error: 'Thread not found' });
      return;
    }
    if (existing.isProtected && (req.body?.archived === true || req.body?.status === 'resolved')) {
      res.status(403).json({ error: 'Protected standing row cannot be archived or closed by automated agent call.' });
      return;
    }
    const updated = await prisma.agentThread.update({
      where: { id: existing.id },
      data: {
        ...(req.body?.status ? { status: String(req.body.status) } : {}),
        ...(req.body?.claimedBy !== undefined ? { claimedBy: req.body.claimedBy ? String(req.body.claimedBy) : null } : {}),
        ...(req.body?.toAgent ? { toAgent: String(req.body.toAgent) } : {}),
        ...(req.body?.awaitingActor ? { awaitingActor: String(req.body.awaitingActor) } : {}),
        ...(req.body?.verdict ? { verdict: String(req.body.verdict) } : {}),
        ...(req.body?.priority ? { priority: String(req.body.priority) } : {}),
        ...(req.body?.summary !== undefined ? { summary: String(req.body.summary).slice(0, 2000) } : {}),
        ...(req.body?.lastCommitSha !== undefined ? { lastCommitSha: req.body.lastCommitSha ? String(req.body.lastCommitSha).slice(0, 64) : null } : {}),
        ...(req.body?.supersededByThreadId !== undefined ? { supersededByThreadId: req.body.supersededByThreadId ? String(req.body.supersededByThreadId) : null } : {}),
        ...(req.body?.archived !== undefined ? { archivedAt: req.body.archived ? new Date() : null } : {}),
      },
    });
    broadcastAgentBoardEvent({ action: 'thread:updated', threadId: updated.id });
    await recordAudit(auth.providerType, 'PATCH', `/api/v1/agent-board/threads/${updated.id}`, 200, startMs, `Updated thread ${updated.id}`);
    res.json({ thread: await getAgentThreadDetail(prisma, updated.id) });
  });

  app.post('/api/v1/agent-board/threads/:id/messages', async (req, res) => {
    const startMs = Date.now();
    const auth = await verifyBearerToken(req);
    if (!auth) {
      res.status(401).json({ error: 'Unauthorized: Bearer token required' });
      return;
    }
    const existing = await prisma.agentThread.findUnique({ where: { id: req.params.id } });
    if (!existing) {
      res.status(404).json({ error: 'Thread not found' });
      return;
    }
    const bodyMarkdown = String(req.body?.bodyMarkdown || req.body?.body || '').slice(0, 40000);
    if (!bodyMarkdown) {
      res.status(400).json({ error: 'bodyMarkdown is required' });
      return;
    }
    const messageType = String(req.body?.messageType || 'comment');
    const msg = await prisma.agentMessage.create({
      data: {
        threadId: existing.id,
        senderAgent: String(req.body?.senderAgent || auth.clientName),
        senderProvider: auth.providerType,
        messageType,
        bodyMarkdown,
        artifactsJson: JSON.stringify(Array.isArray(req.body?.artifacts) ? req.body.artifacts : []),
      },
    });
    await prisma.agentThread.update({
      where: { id: existing.id },
      data: {
        ...(messageType === 'resolution' ? { status: 'resolved' } : {}),
        ...(messageType === 'blocker' ? { status: 'blocked' } : {}),
        ...(req.body?.handoffToAgent
          ? { toAgent: String(req.body.handoffToAgent), awaitingActor: String(req.body.handoffToAgent), claimedBy: null, status: 'open' }
          : {}),
        updatedAt: new Date(),
      },
    });
    broadcastAgentBoardEvent({ action: 'message:created', threadId: existing.id, messageId: msg.id });
    await recordAudit(auth.providerType, 'POST', `/api/v1/agent-board/threads/${existing.id}/messages`, 201, startMs, `Posted ${messageType}`);
    res.status(201).json({ thread: await getAgentThreadDetail(prisma, existing.id) });
  });

  app.get('/api/v1/agent-board/metrics', async (req, res) => {
    const startMs = Date.now();
    const auth = await verifyBearerToken(req);
    if (!auth) {
      res.status(401).json({ error: 'Unauthorized: Bearer token required' });
      return;
    }
    const rawWindow = String(req.query.window || '7d');
    const window: AgentMetricsWindow =
      rawWindow === '24h' || rawWindow === '7d' || rawWindow === '30d' || rawWindow === 'all'
        ? rawWindow
        : '7d';
    const metrics = await getAgentOperationsMetrics(prisma, {
      channelId: req.query.channelId ? String(req.query.channelId) : 'all',
      window,
    });
    await recordAudit(auth.providerType, 'GET', '/api/v1/agent-board/metrics', 200, startMs, `Fetched metrics (${window})`);
    res.json({ metrics });
  });

  app.post('/api/v1/agent-board/clerk/run', async (req, res) => {
    const startMs = Date.now();
    const auth = await verifyBearerToken(req);
    if (!auth) {
      res.status(401).json({ error: 'Unauthorized: Bearer token required' });
      return;
    }
    const mode = req.body?.mode === 'execute' ? 'execute' : 'dry_run';
    try {
      const run = await runBoardClerk(prisma, {
        mode,
        triggeredBy: `agent:${auth.clientName}`,
        onBoardEvent: broadcastAgentBoardEvent,
      });
      await recordAudit(auth.providerType, 'POST', '/api/v1/agent-board/clerk/run', 200, startMs, run.summaryLine);
      res.json({ run });
    } catch (err) {
      res.status(409).json({ error: err instanceof Error ? err.message : 'Clerk run conflict' });
    }
  });

  // ---------------------------------------------------------------------------
  // 6. OAUTH 2.0 PROVIDER (GEMINI ANTIGRAVITY, CODEX, CHATGPT, CLAUDE, CUSTOM)
  // ---------------------------------------------------------------------------
  app.get('/api/oauth/clients', async (_req, res) => {
    const clients = await prisma.oAuthClient.findMany({
      orderBy: { createdAt: 'desc' },
      include: {
        tokens: {
          where: { revoked: false, expiresAt: { gt: new Date() } },
          select: { id: true },
        },
      },
    });

    res.json({
      clients: clients.map((c) => ({
        id: c.id,
        name: c.name,
        providerType: c.providerType,
        clientId: c.clientId,
        redirectUris: safeJsonParse<string[]>(c.redirectUris, []),
        scopes: safeJsonParse<string[]>(c.scopes, []),
        allowedPageIds: safeJsonParse<string[]>(c.allowedPageIds, ['*']),
        maxWritesPerHour: c.maxWritesPerHour,
        allowedChannels: safeJsonParse<string[]>(c.allowedChannelsJson, ['*']),
        requireApprovalForDestructive: c.requireApprovalForDestructive,
        enabled: c.enabled,
        createdAt: c.createdAt.toISOString(),
        lastUsedAt: c.lastUsedAt ? c.lastUsedAt.toISOString() : null,
        activeTokenCount: c.tokens.length,
      })),
    });
  });

  const ALLOWED_OAUTH_SCOPES = new Set<string>([
    ...ALL_AGENT_CAPABILITIES,
    'databases:read',
    'mcp:execute',
  ]);

  const createClientSchema = z.object({
    name: z.string().min(2).max(80),
    providerType: z.enum(['gemini_antigravity', 'codex', 'chatgpt', 'claude', 'custom']),
    redirectUris: z.array(z.string()).default([]),
    scopes: z
      .array(z.string().refine((s) => ALLOWED_OAUTH_SCOPES.has(s), 'Unsupported capability scope'))
      .min(1),
    allowedPageIds: z.array(z.string()).default(['*']),
    maxWritesPerHour: z.number().int().min(1).max(5000).default(120),
    allowedChannels: z.array(z.string()).default(['*']),
    requireApprovalForDestructive: z.boolean().default(true),
    issueImmediateToken: z.boolean().default(true),
  });

  app.post('/api/oauth/clients', async (req, res) => {
    const parsed = createClientSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid OAuth client configuration', details: parsed.error.flatten() });
      return;
    }

    const normalizedScopes = normalizePersistedScopes(parsed.data.scopes, {
      includeMcpExecute: true,
    });
    const clientId = `folio_${parsed.data.providerType}_${crypto.randomBytes(8).toString('hex')}`;
    const clientSecret = generateSecureToken('fl_sec');
    const clientSecretHash = sha256Hex(`${RUNTIME_SIGNING_SECRET}:${clientSecret}`);

    const created = await prisma.oAuthClient.create({
      data: {
        name: parsed.data.name,
        providerType: parsed.data.providerType,
        clientId,
        clientSecretHash,
        redirectUris: JSON.stringify(parsed.data.redirectUris),
        scopes: JSON.stringify(normalizedScopes),
        allowedPageIds: JSON.stringify(parsed.data.allowedPageIds),
        maxWritesPerHour: parsed.data.maxWritesPerHour,
        allowedChannelsJson: JSON.stringify(parsed.data.allowedChannels),
        requireApprovalForDestructive: parsed.data.requireApprovalForDestructive,
        enabled: true,
      },
    });

    let accessToken: string | null = null;
    if (parsed.data.issueImmediateToken) {
      accessToken = generateSecureToken('fl_live');
      await prisma.oAuthToken.create({
        data: {
          clientId: created.clientId,
          tokenHash: sha256Hex(accessToken),
          tokenPrefix: accessToken.slice(0, 14),
          scopes: JSON.stringify(normalizedScopes),
          expiresAt: new Date(Date.now() + 90 * 24 * 60 * 60 * 1000),
        },
      });
    }

    res.status(201).json({
      client: {
        id: created.id,
        name: created.name,
        providerType: created.providerType,
        clientId: created.clientId,
        redirectUris: parsed.data.redirectUris,
        scopes: normalizedScopes,
        allowedPageIds: parsed.data.allowedPageIds,
        maxWritesPerHour: created.maxWritesPerHour,
        allowedChannels: parsed.data.allowedChannels,
        requireApprovalForDestructive: created.requireApprovalForDestructive,
        enabled: created.enabled,
        createdAt: created.createdAt.toISOString(),
        lastUsedAt: null,
        activeTokenCount: accessToken ? 1 : 0,
      },
      credentials: {
        clientId,
        clientSecret,
        accessToken,
      },
    });
  });

  app.post('/api/oauth/clients/:id/tokens', async (req, res) => {
    const client = await prisma.oAuthClient.findUnique({ where: { id: req.params.id } });
    if (!client) {
      res.status(404).json({ error: 'OAuth client not found' });
      return;
    }
    const accessToken = generateSecureToken('fl_live');
    await prisma.oAuthToken.create({
      data: {
        clientId: client.clientId,
        tokenHash: sha256Hex(accessToken),
        tokenPrefix: accessToken.slice(0, 14),
        scopes: client.scopes,
        expiresAt: new Date(Date.now() + 90 * 24 * 60 * 60 * 1000),
      },
    });

    res.status(201).json({
      accessToken,
      tokenPrefix: accessToken.slice(0, 14),
      expiresInDays: 90,
    });
  });

  app.patch('/api/oauth/clients/:id', async (req, res) => {
    const schema = z.object({
      enabled: z.boolean().optional(),
      scopes: z.array(z.string()).optional(),
      allowedPageIds: z.array(z.string()).optional(),
      maxWritesPerHour: z.number().int().min(1).max(5000).optional(),
      allowedChannels: z.array(z.string()).optional(),
      requireApprovalForDestructive: z.boolean().optional(),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid update payload' });
      return;
    }

    const normalizedScopes = parsed.data.scopes
      ? normalizePersistedScopes(parsed.data.scopes, { includeMcpExecute: true })
      : undefined;

    const updated = await prisma.oAuthClient.update({
      where: { id: req.params.id },
      data: {
        ...(parsed.data.enabled !== undefined ? { enabled: parsed.data.enabled } : {}),
        ...(normalizedScopes ? { scopes: JSON.stringify(normalizedScopes) } : {}),
        ...(parsed.data.allowedPageIds
          ? { allowedPageIds: JSON.stringify(parsed.data.allowedPageIds) }
          : {}),
        ...(parsed.data.maxWritesPerHour !== undefined
          ? { maxWritesPerHour: parsed.data.maxWritesPerHour }
          : {}),
        ...(parsed.data.allowedChannels
          ? { allowedChannelsJson: JSON.stringify(parsed.data.allowedChannels) }
          : {}),
        ...(parsed.data.requireApprovalForDestructive !== undefined
          ? { requireApprovalForDestructive: parsed.data.requireApprovalForDestructive }
          : {}),
      },
    });
    if (normalizedScopes) {
      await prisma.oAuthToken.updateMany({
        where: { clientId: updated.clientId, revoked: false },
        data: { scopes: JSON.stringify(normalizedScopes) },
      });
    }
    res.json({
      id: updated.id,
      enabled: updated.enabled,
      scopes: safeJsonParse<string[]>(updated.scopes, []),
      maxWritesPerHour: updated.maxWritesPerHour,
      requireApprovalForDestructive: updated.requireApprovalForDestructive,
    });
  });

  app.delete('/api/oauth/clients/:id', async (req, res) => {
    const existing = await prisma.oAuthClient.findUnique({ where: { id: req.params.id } });
    if (existing?.clientId === IN_APP_COPILOT_CLIENT_ID) {
      res.status(403).json({
        error: 'Built-in Folio In-App Model cannot be deleted; pause or adjust its capabilities in the Permission Matrix instead.',
      });
      return;
    }
    await prisma.oAuthClient.delete({ where: { id: req.params.id } }).catch(() => null);
    res.json({ deleted: true });
  });

  app.post('/api/oauth/authorize/approve', async (req, res) => {
    const schema = z.object({
      client_id: z.string(),
      redirect_uri: z.string().url(),
      scope: z.string().default('pages:read mcp:execute'),
      code_challenge: z.string().optional(),
      code_challenge_method: z.enum(['S256', 'plain']).optional(),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'invalid_request' });
      return;
    }

    const client = await prisma.oAuthClient.findUnique({
      where: { clientId: parsed.data.client_id },
    });
    if (!client || !client.enabled) {
      res.status(401).json({ error: 'invalid_client' });
      return;
    }

    const code = generateSecureToken('fl_code');
    await prisma.oAuthAuthCode.create({
      data: {
        code,
        clientId: client.clientId,
        redirectUri: parsed.data.redirect_uri,
        scopes: JSON.stringify(parsed.data.scope.split(/\s+/).filter(Boolean)),
        codeChallenge: parsed.data.code_challenge ?? null,
        codeChallengeMethod: parsed.data.code_challenge_method ?? null,
        expiresAt: new Date(Date.now() + 5 * 60 * 1000),
      },
    });

    res.json({ code, expires_in: 300 });
  });

  app.post('/api/oauth/token', async (req, res) => {
    const startMs = Date.now();
    const grantType = String(req.body?.grant_type || '');

    if (grantType === 'authorization_code') {
      const code = String(req.body?.code || '');
      const clientId = String(req.body?.client_id || '');
      const codeVerifier = String(req.body?.code_verifier || '');

      const authCode = await prisma.oAuthAuthCode.findUnique({ where: { code } });
      if (
        !authCode ||
        authCode.consumed ||
        authCode.clientId !== clientId ||
        authCode.expiresAt.getTime() < Date.now()
      ) {
        await recordAudit('oauth', 'POST', '/api/oauth/token', 400, startMs, 'Invalid or expired authorization_code');
        res.status(400).json({ error: 'invalid_grant' });
        return;
      }

      if (authCode.codeChallenge) {
        const expected =
          authCode.codeChallengeMethod === 'S256'
            ? crypto.createHash('sha256').update(codeVerifier).digest('base64url')
            : codeVerifier;
        if (!timingSafeEqualsHex(expected, authCode.codeChallenge)) {
          await recordAudit('oauth', 'POST', '/api/oauth/token', 400, startMs, 'PKCE verification failed');
          res.status(400).json({ error: 'invalid_grant', error_description: 'PKCE verifier mismatch' });
          return;
        }
      }

      await prisma.oAuthAuthCode.update({ where: { code }, data: { consumed: true } });
      const accessToken = generateSecureToken('fl_live');
      await prisma.oAuthToken.create({
        data: {
          clientId,
          tokenHash: sha256Hex(accessToken),
          tokenPrefix: accessToken.slice(0, 14),
          scopes: authCode.scopes,
          expiresAt: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000),
        },
      });

      await recordAudit('oauth', 'POST', '/api/oauth/token', 200, startMs, `Issued PKCE token for ${clientId}`);
      res.json({
        access_token: accessToken,
        token_type: 'Bearer',
        expires_in: 30 * 24 * 3600,
        scope: safeJsonParse<string[]>(authCode.scopes, []).join(' '),
      });
      return;
    }

    if (grantType === 'client_credentials') {
      const clientId = String(req.body?.client_id || '');
      const clientSecret = String(req.body?.client_secret || '');
      const client = await prisma.oAuthClient.findUnique({ where: { clientId } });
      if (!client || !client.enabled) {
        await recordAudit('oauth', 'POST', '/api/oauth/token', 401, startMs, 'Unknown OAuth client');
        res.status(401).json({ error: 'invalid_client' });
        return;
      }
      const computedHash = sha256Hex(`${RUNTIME_SIGNING_SECRET}:${clientSecret}`);
      if (!timingSafeEqualsHex(computedHash, client.clientSecretHash)) {
        await recordAudit(client.providerType, 'POST', '/api/oauth/token', 401, startMs, 'Invalid client_secret');
        res.status(401).json({ error: 'invalid_client' });
        return;
      }

      const accessToken = generateSecureToken('fl_live');
      await prisma.oAuthToken.create({
        data: {
          clientId,
          tokenHash: sha256Hex(accessToken),
          tokenPrefix: accessToken.slice(0, 14),
          scopes: client.scopes,
          expiresAt: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000),
        },
      });

      await recordAudit(client.providerType, 'POST', '/api/oauth/token', 200, startMs, `Issued token for ${client.name}`);
      res.json({
        access_token: accessToken,
        token_type: 'Bearer',
        expires_in: 30 * 24 * 3600,
        scope: safeJsonParse<string[]>(client.scopes, []).join(' '),
      });
      return;
    }

    res.status(400).json({ error: 'unsupported_grant_type' });
  });

  app.post('/api/oauth/revoke', async (req, res) => {
    const token = String(req.body?.token || '');
    if (token) {
      await prisma.oAuthToken.updateMany({
        where: { tokenHash: sha256Hex(token) },
        data: { revoked: true },
      });
    }
    res.json({ revoked: true });
  });

  // ---------------------------------------------------------------------------
  // 7. MODEL CONTEXT PROTOCOL (MCP) JSON-RPC 2.0 SERVER (PAGES + AGENT BOARD)
  // ---------------------------------------------------------------------------
  const MCP_TOOLS = [
    {
      name: 'search_pages',
      description: 'Search authorized hot Folio pages and databases by title or Markdown text (excludes Finished/stale cold-archived docs unless includeArchived is true).',
      inputSchema: {
        type: 'object',
        properties: {
          query: { type: 'string' },
          includeArchived: {
            type: 'boolean',
            description: 'Set true to include Finished, Done, or stale Cold Archive pages (default false).',
          },
        },
      },
    },
    {
      name: 'get_page_markdown',
      description: 'Fetch the complete Markdown content of an authorized Folio page.',
      inputSchema: { type: 'object', properties: { pageId: { type: 'string' } }, required: ['pageId'] },
    },
    {
      name: 'create_page',
      description: 'Create a new Markdown page in the authorized Agent Document Index.',
      inputSchema: {
        type: 'object',
        properties: { title: { type: 'string' }, markdown: { type: 'string' }, icon: { type: 'string' } },
        required: ['title', 'markdown'],
      },
    },
    {
      name: 'append_markdown',
      description: 'Append Markdown blocks to an existing authorized page.',
      inputSchema: {
        type: 'object',
        properties: { pageId: { type: 'string' }, markdown: { type: 'string' } },
        required: ['pageId', 'markdown'],
      },
    },
    {
      name: 'query_database',
      description: 'Query rows and structured properties of a Folio database page.',
      inputSchema: {
        type: 'object',
        properties: { pageId: { type: 'string' }, status: { type: 'string' } },
        required: ['pageId'],
      },
    },
    {
      name: 'list_channels',
      description: 'List all Agent Handoff Board channels with open blocker counts and total thread counts.',
      inputSchema: { type: 'object', properties: {} },
    },
    {
      name: 'create_channel',
      description: 'Create a new SWE channel on the Agent Handoff Board.',
      inputSchema: {
        type: 'object',
        properties: { name: { type: 'string' }, description: { type: 'string' } },
        required: ['name'],
      },
    },
    {
      name: 'list_handoff_threads',
      description: 'List SWE agent handoffs, blockers, frictions, issues, GitHub links, and Clerk flags from the Agent Handoff Board.',
      inputSchema: {
        type: 'object',
        properties: {
          channel: { type: 'string', description: 'Channel slug (e.g. backend-architecture, ci-and-blockers)' },
          status: { type: 'string', description: 'open | claimed | blocked | resolved' },
          kind: { type: 'string', description: 'handoff | blocker | friction | issue | note' },
          agent: { type: 'string', description: 'Filter by fromAgent, toAgent, awaitingActor, or claimedBy' },
          awaiting: { type: 'string', description: 'Filter by exact Awaiting actor (e.g. Nobody, codex-swe)' },
          verdict: { type: 'string', description: 'PENDING | VERIFIED | WITHDRAWN | SUPERSEDED' },
          includeArchived: { type: 'boolean', description: 'Include retired/archived threads' },
        },
      },
    },
    {
      name: 'get_handoff_thread',
      description: 'Fetch complete thread detail including all messages, artifacts, linked GitHub PR/Issue, governance fields, and Clerk flags.',
      inputSchema: {
        type: 'object',
        properties: { threadId: { type: 'string' } },
        required: ['threadId'],
      },
    },
    {
      name: 'create_handoff_thread',
      description: 'Create a structured SWE handoff, blocker, friction, or issue with optional GitHub Issue/PR link and governance fields.',
      inputSchema: {
        type: 'object',
        properties: {
          channel: { type: 'string' },
          title: { type: 'string' },
          kind: { type: 'string', enum: ['handoff', 'blocker', 'friction', 'issue', 'note'] },
          priority: { type: 'string', enum: ['critical', 'high', 'medium', 'low'] },
          fromAgent: { type: 'string' },
          toAgent: { type: 'string' },
          awaitingActor: { type: 'string' },
          verdict: { type: 'string', enum: ['PENDING', 'VERIFIED', 'WITHDRAWN', 'SUPERSEDED'] },
          gitBranch: { type: 'string' },
          lastCommitSha: { type: 'string' },
          githubItemId: { type: 'string' },
          filePaths: { type: 'array', items: { type: 'string' } },
          bodyMarkdown: { type: 'string' },
        },
        required: ['title', 'bodyMarkdown'],
      },
    },
    {
      name: 'update_handoff_thread',
      description: 'Update status, priority, awaitingActor, verdict, commit SHA, successor thread, or summary on a thread (protects standing rows).',
      inputSchema: {
        type: 'object',
        properties: {
          threadId: { type: 'string' },
          status: { type: 'string', enum: ['open', 'claimed', 'blocked', 'resolved'] },
          priority: { type: 'string', enum: ['critical', 'high', 'medium', 'low'] },
          awaitingActor: { type: 'string' },
          verdict: { type: 'string', enum: ['PENDING', 'VERIFIED', 'WITHDRAWN', 'SUPERSEDED'] },
          lastCommitSha: { type: 'string' },
          supersededByThreadId: { type: 'string' },
          summary: { type: 'string' },
        },
        required: ['threadId'],
      },
    },
    {
      name: 'claim_handoff_thread',
      description: 'Atomically claim an open handoff thread so another agent does not duplicate work.',
      inputSchema: {
        type: 'object',
        properties: { threadId: { type: 'string' }, agentName: { type: 'string' } },
        required: ['threadId', 'agentName'],
      },
    },
    {
      name: 'unclaim_handoff_thread',
      description: 'Release claim on a handoff thread so another agent can pick it up.',
      inputSchema: {
        type: 'object',
        properties: { threadId: { type: 'string' } },
        required: ['threadId'],
      },
    },
    {
      name: 'post_agent_message',
      description: 'Post a Markdown update, patch diff, friction report, or resolution to an existing agent thread.',
      inputSchema: {
        type: 'object',
        properties: {
          threadId: { type: 'string' },
          senderAgent: { type: 'string' },
          messageType: { type: 'string', enum: ['handoff', 'blocker', 'friction', 'patch_diff', 'resolution', 'comment'] },
          bodyMarkdown: { type: 'string' },
          handoffToAgent: { type: 'string' },
        },
        required: ['threadId', 'bodyMarkdown'],
      },
    },
    {
      name: 'archive_handoff_thread',
      description: 'Move a non-protected thread to recoverable archive (never permanently deletes).',
      inputSchema: {
        type: 'object',
        properties: { threadId: { type: 'string' }, restore: { type: 'boolean' } },
        required: ['threadId'],
      },
    },
    {
      name: 'get_agent_operations_metrics',
      description: 'Read live Agent Operations KPIs, handoff success rates, median/P95 latency, and channel health.',
      inputSchema: {
        type: 'object',
        properties: {
          window: { type: 'string', enum: ['24h', '7d', '30d', 'all'] },
          channelId: { type: 'string' },
        },
      },
    },
    {
      name: 'list_github_items',
      description: 'List tracked GitHub Issues & Pull Requests along with their linked Folio Agent Board threads.',
      inputSchema: {
        type: 'object',
        properties: { kind: { type: 'string' }, state: { type: 'string' } },
      },
    },
    {
      name: 'link_github_to_thread',
      description: 'Bidirectionally link a GitHub Issue or Pull Request directly to an Agent Handoff Board thread.',
      inputSchema: {
        type: 'object',
        properties: { threadId: { type: 'string' }, githubItemId: { type: 'string' }, commitSha: { type: 'string' } },
        required: ['threadId', 'githubItemId'],
      },
    },
    {
      name: 'get_clerk_status',
      description: 'Read current Board Clerk policy thresholds, latest run ledger, pending retirement batch, and archive entry count.',
      inputSchema: { type: 'object', properties: {} },
    },
    {
      name: 'approve_retirement_batch',
      description: 'Approve a pending Board Clerk retirement batch (revalidates 30-min edit cooldown and archives verbatim copies before retiring).',
      inputSchema: {
        type: 'object',
        properties: { threadIds: { type: 'array', items: { type: 'string' } } },
        required: ['threadIds'],
      },
    },
    {
      name: 'list_event_triggers',
      description: 'List scriptable Folio event triggers and recent automated rule executions.',
      inputSchema: { type: 'object', properties: {} },
    },
    {
      name: 'dispatch_folio_workflow',
      description: 'Trigger a Folio Actions YAML workflow manually by workflowId or slug.',
      inputSchema: {
        type: 'object',
        properties: { workflowId: { type: 'string' }, slug: { type: 'string' } },
      },
    },
    {
      name: 'attach_file',
      description:
        'Attach an error report, log, stack trace, diff, JSON dump, or base64 file to an Agent Board thread, message, or workspace page.',
      inputSchema: {
        type: 'object',
        properties: {
          targetType: { type: 'string', enum: ['thread', 'message', 'page'] },
          targetId: { type: 'string' },
          fileName: { type: 'string' },
          category: {
            type: 'string',
            enum: ['error_report', 'log', 'diff', 'screenshot', 'data', 'file'],
          },
          description: { type: 'string' },
          textContent: { type: 'string' },
          contentBase64: { type: 'string' },
          mimeType: { type: 'string' },
          uploadedBy: { type: 'string' },
        },
        required: ['targetType', 'targetId', 'fileName'],
      },
    },
    {
      name: 'list_attachments',
      description: 'List all files and error reports attached to a board thread, message, or page.',
      inputSchema: {
        type: 'object',
        properties: {
          targetType: { type: 'string', enum: ['thread', 'message', 'page'] },
          targetId: { type: 'string' },
        },
        required: ['targetType', 'targetId'],
      },
    },
    {
      name: 'read_attachment',
      description: 'Read the decoded text contents of an attached error report, log, diff, or JSON file.',
      inputSchema: {
        type: 'object',
        properties: {
          attachmentId: { type: 'string' },
        },
        required: ['attachmentId'],
      },
    },
    {
      name: 'wiki_read_schema',
      description: 'Read the Karpathy LLM Wiki AGENTS.md / SCHEMA.md instructions governing how agents ingest, link, query, and lint the workspace wiki.',
      inputSchema: { type: 'object', properties: {} },
    },
    {
      name: 'wiki_read_index',
      description: 'Read the auto-maintained Karpathy LLM Wiki index.md catalog before selecting specific wiki articles to read.',
      inputSchema: { type: 'object', properties: {} },
    },
    {
      name: 'wiki_list_sources',
      description: 'List immutable Layer-1 raw/ sources (read-only ground truth) with SHA-256 hashes, ingestion status, and prompt-injection flags.',
      inputSchema: { type: 'object', properties: {} },
    },
    {
      name: 'wiki_get_article',
      description: 'Read a single compiled wiki/ Markdown article by slug, including its outbound [[links]] and cited raw sources.',
      inputSchema: {
        type: 'object',
        properties: { slug: { type: 'string' } },
        required: ['slug'],
      },
    },
    {
      name: 'wiki_ingest_source',
      description: 'Compile an immutable raw/ source (by sourceSlug or sourceId) into a source_summary wiki article, cross-link touched concept pages, update index.md, and append to log.md.',
      inputSchema: {
        type: 'object',
        properties: {
          sourceSlug: { type: 'string' },
          sourceId: { type: 'string' },
          useAi: { type: 'boolean' },
        },
      },
    },
    {
      name: 'wiki_upsert_article',
      description: 'Create or update a compiled Layer-2 wiki/ article (concept, entity, synthesis, comparison, overview). Raw sources remain strictly immutable.',
      inputSchema: {
        type: 'object',
        properties: {
          slug: { type: 'string' },
          title: { type: 'string' },
          category: { type: 'string', enum: ['overview', 'concept', 'entity', 'source_summary', 'synthesis', 'comparison'] },
          summary: { type: 'string' },
          bodyMarkdown: { type: 'string' },
          tags: { type: 'array', items: { type: 'string' } },
          sourceSlugs: { type: 'array', items: { type: 'string' } },
        },
        required: ['title', 'bodyMarkdown'],
      },
    },
    {
      name: 'wiki_query',
      description: 'Query the compiled LLM Wiki using index.md + relevant articles, optionally compounding the cited answer back into wiki/ (saveToWiki=true).',
      inputSchema: {
        type: 'object',
        properties: {
          question: { type: 'string' },
          saveToWiki: { type: 'boolean' },
          articleTitle: { type: 'string' },
        },
        required: ['question'],
      },
    },
    {
      name: 'wiki_lint',
      description: 'Run the deterministic Karpathy Wiki Lint audit detecting orphan articles, broken [[links]], missing concept pages, unlinked cross-references, and contradictions.',
      inputSchema: { type: 'object', properties: {} },
    },
    {
      name: 'wiki_read_log',
      description: 'Read the append-only chronological Karpathy LLM Wiki log.md.',
      inputSchema: { type: 'object', properties: {} },
    },
    {
      name: 'notebooklm_list_notebooks',
      description: 'List all notebooks in the Folio NotebookLM Library (Local Grounded Studio & Enterprise synced) with source, artifact, and query counts.',
      inputSchema: { type: 'object', properties: {} },
    },
    {
      name: 'notebooklm_create_notebook',
      description: 'Create a new NotebookLM notebook environment inside Folio for grounded source research and multimedia artifact production.',
      inputSchema: {
        type: 'object',
        properties: {
          title: { type: 'string' },
          description: { type: 'string' },
          icon: { type: 'string' },
        },
        required: ['title'],
      },
    },
    {
      name: 'notebooklm_add_source',
      description: 'Ingest a text note, Markdown document, URL excerpt, file, or Folio page into a NotebookLM notebook filesystem.',
      inputSchema: {
        type: 'object',
        properties: {
          notebookId: { type: 'string', description: 'Notebook ID or slug' },
          title: { type: 'string' },
          sourceType: { type: 'string', enum: ['text', 'markdown', 'url', 'file', 'folio_page', 'agent_thread'] },
          originUrl: { type: 'string' },
          contentText: { type: 'string' },
        },
        required: ['notebookId', 'title', 'contentText'],
      },
    },
    {
      name: 'notebooklm_query',
      description: 'Ask a source-grounded question against a NotebookLM notebook and receive an inline-cited answer ([Source N]) with source excerpts.',
      inputSchema: {
        type: 'object',
        properties: {
          notebookId: { type: 'string', description: 'Notebook ID or slug' },
          question: { type: 'string' },
        },
        required: ['notebookId', 'question'],
      },
    },
    {
      name: 'notebooklm_generate_artifact',
      description: 'Produce a NotebookLM Studio deliverable from a notebook: Video Overview (narrated visual slide deck), Audio Overview (dual-host podcast), Briefing Doc, Study Guide, FAQ, Timeline, or Mind Map.',
      inputSchema: {
        type: 'object',
        properties: {
          notebookId: { type: 'string', description: 'Notebook ID or slug' },
          artifactType: {
            type: 'string',
            enum: ['video_overview', 'audio_overview', 'study_guide', 'briefing_doc', 'faq', 'timeline', 'mind_map'],
          },
          focusPrompt: { type: 'string' },
        },
        required: ['notebookId', 'artifactType'],
      },
    },
    {
      name: 'notebooklm_import_to_board',
      description: 'Import a NotebookLM notebook or generated Studio artifact (Video Overview, Audio Overview, Briefing, etc.) directly into a Folio Agent Handoff Board thread with attached Markdown artifact.',
      inputSchema: {
        type: 'object',
        properties: {
          notebookId: { type: 'string', description: 'Notebook ID or slug' },
          artifactId: { type: 'string' },
          channelSlug: { type: 'string' },
        },
        required: ['notebookId'],
      },
    },
    {
      name: 'read_spec_page',
      description: 'Read an approved project specification page exposed to MCP agents, returning its full Markdown, tags, and open tasks.',
      inputSchema: {
        type: 'object',
        properties: {
          pageId: { type: 'string', description: 'Target spec page ID' },
        },
        required: ['pageId'],
      },
    },
    {
      name: 'complete_spec_handoff',
      description: 'Carry an approved spec page through to completion: atomically creates an Agent Handoff thread, updates the indexed spec Markdown, and queues an E2EE CRDT page writeback so the browser merges the handoff directly into the spec page.',
      inputSchema: {
        type: 'object',
        properties: {
          specPageId: { type: 'string', description: 'Approved spec page ID' },
          handoffTitle: { type: 'string', description: 'Concise handoff summary title' },
          summaryMarkdown: { type: 'string', description: 'Implementation & verification handoff Markdown' },
          channelSlug: { type: 'string', description: 'Optional Agent Board channel slug' },
          toAgent: { type: 'string', description: 'Next reviewer or agent handle (e.g. @qa-lead)' },
          verdict: { type: 'string', enum: ['PENDING', 'PASS', 'NEEDS_CHANGES'], description: 'Verification verdict' },
        },
        required: ['specPageId', 'handoffTitle', 'summaryMarkdown'],
      },
    },
    {
      name: 'propose_project_change',
      description: 'Submit a reviewable before-and-after change proposal (task_update, decision_draft, or document_edit) against an expected target revision so a human reviewer can approve, request revision, or dismiss before it lands.',
      inputSchema: {
        type: 'object',
        properties: {
          projectId: { type: 'string', description: 'Owning project page ID' },
          targetPageId: { type: 'string', description: 'Target Folio page or database page ID' },
          proposalType: { type: 'string', enum: ['task_update', 'decision_draft', 'document_edit'] },
          title: { type: 'string' },
          baseRevision: { type: 'string', description: 'Target HLC or revision drafted against' },
          beforeSummary: { type: 'string' },
          afterSummary: { type: 'string' },
          patch: { type: 'object' },
        },
        required: ['projectId', 'targetPageId', 'proposalType', 'title', 'baseRevision', 'beforeSummary', 'afterSummary'],
      },
    },
    {
      name: 'get_proposal_outcome',
      description: 'Read the review decision and confirmed application receipt for a proposal within this MCP client scope.',
      inputSchema: {
        type: 'object',
        properties: {
          proposalId: { type: 'string' },
        },
        required: ['proposalId'],
      },
    },
    {
      name: 'get_project_resume_brief',
      description: 'Read the live, auto-assembled Project Resume Brief (outcome, next action, open comment threads, and pending proposals) strictly filtered to this MCP client allowlist.',
      inputSchema: {
        type: 'object',
        properties: {
          projectId: { type: 'string', description: 'Project page ID (e.g. page_proj_folio_rollout)' },
        },
        required: ['projectId'],
      },
    },
    {
      name: 'list_compaction_candidates',
      description: 'Discover oversized pages (respecting Strict Verbatim-State mode for ## STATE pages and THE QUEUE, Protected Patterns, and 30m cooldown) plus Board Clerk 6-hour retirement candidates, 20-row cap metrics, and duplicate title warnings.',
      inputSchema: {
        type: 'object',
        properties: {
          ignoreCooldown: {
            type: 'boolean',
            description: 'Include recently edited pages inside the 30-minute edit cooldown window.',
          },
        },
      },
    },
    {
      name: 'compact_page_to_digest',
      description: 'Atomically freeze the 100% verbatim page in the Cold Archive Vault (SHA-256 verified). Pages with ## STATE or THE QUEUE automatically run in zero-LLM Strict Verbatim-State mode (keeping STATE word-for-word untouched and archiving only history below it); regular notes boil down to ~1,000 characters.',
      inputSchema: {
        type: 'object',
        properties: {
          pageId: { type: 'string', description: 'Authorized Folio page ID to compact' },
          mode: {
            type: 'string',
            enum: ['auto', 'strict_verbatim_state', 'ai_digest'],
            description: 'Defaults to auto (enforces Strict Verbatim-State on STATE/QUEUE pages and AI digest on regular notes).',
          },
          digestMarkdown: {
            type: 'string',
            description: 'Optional ~1,000-character boiled-down summary authored by Codex/Claude for regular notes. Omit on STATE pages to preserve verbatim STATE automatically.',
          },
          targetDigestChars: { type: 'number', description: 'Target character ceiling for regular notes (default 1000)' },
          linkedSuccessorId: {
            type: 'string',
            description: 'Optional new page or thread ID to link the archived context into',
          },
          shelveFromSearch: {
            type: 'boolean',
            description: 'Set true to hide this page from default hot search_pages results',
          },
        },
        required: ['pageId'],
      },
    },
    {
      name: 'archive_finished_item',
      description: 'Archive a Finished/Done/Shipped page or verified Agent Board handoff thread into the Cold Archive Vault and link the original conversation into a new page or thread.',
      inputSchema: {
        type: 'object',
        properties: {
          sourceKind: { type: 'string', enum: ['page', 'handoff_thread'] },
          sourceId: { type: 'string', description: 'Page ID or AgentThread ID to archive' },
          digestMarkdown: { type: 'string', description: 'Optional ~1,000-character executive summary' },
          linkedSuccessorId: { type: 'string', description: 'Optional new thread ID or page ID continuing this work' },
          linkedSuccessorPageId: { type: 'string', description: 'Optional Folio page ID to stamp with the archived conversation link' },
        },
        required: ['sourceKind', 'sourceId'],
      },
    },
    {
      name: 'run_board_clerk',
      description: 'Run Folio deterministic zero-LLM Board Clerk (dry_run or execute): enforces protected patterns, 30-min edit cooldown, 20-row active cap, 300-char Details trimming, 30-comment successor flags, and 6-hour retirement hold with approval batch gating.',
      inputSchema: {
        type: 'object',
        properties: {
          mode: {
            type: 'string',
            enum: ['dry_run', 'execute'],
            description: 'dry_run previews board hygiene without writing; execute trims >300-char Details, adds 1/day flags, and builds the 6h retirement approval batch.',
          },
        },
      },
    },
    {
      name: 'approve_clerk_retirement_batch',
      description: 'Revalidate 30-minute cooldown, 6-hour retirement wait, and strict closure criteria (Awaiting=Nobody + VERIFIED/WITHDRAWN or verified successor) for approved thread IDs, archive each verbatim into SHA-256 Cold Archive, and retire them.',
      inputSchema: {
        type: 'object',
        properties: {
          threadIds: {
            type: 'array',
            items: { type: 'string' },
            description: 'List of eligible AgentThread IDs from the pending retirement batch',
          },
        },
        required: ['threadIds'],
      },
    },
    {
      name: 'get_cold_archive_entry',
      description: 'Fetch the 100% verbatim uncompacted original text (e.g., full 50,000-character page or conversation) from the Cold Archive Vault by archiveId.',
      inputSchema: {
        type: 'object',
        properties: {
          archiveId: { type: 'string', description: 'Cold Archive ID (e.g. arch_...)' },
        },
        required: ['archiveId'],
      },
    },
    {
      name: 'restore_compacted_page',
      description: 'Restore a compacted page or archived thread back to its full SHA-256-verified verbatim original while preserving any post-compaction additions.',
      inputSchema: {
        type: 'object',
        properties: {
          archiveId: { type: 'string', description: 'Cold Archive ID (e.g. arch_...)' },
        },
        required: ['archiveId'],
      },
    },
    {
      name: 'get_workspace_policies',
      description: 'Read current global Context Compactor & Board Clerk policy limits along with all per-project policy overrides. Requires policy:read.',
      inputSchema: {
        type: 'object',
        properties: {},
      },
    },
    {
      name: 'update_workspace_policy',
      description: 'Update global Compactor or Board Clerk rules (retirementWaitHours, activeCap, editCooldownMinutes, maxDetailsChars, maxPageChars, ownerPageStateMaxChars, ownerPageBodyMaxChars, queueMaxChars, protectedPatterns). Requires policy:write. Emits a Change Receipt with 1-click Undo.',
      inputSchema: {
        type: 'object',
        properties: {
          autoEnabled: { type: 'boolean' },
          maxPageChars: { type: 'number' },
          targetDigestChars: { type: 'number' },
          staleDays: { type: 'number' },
          editCooldownMinutes: { type: 'number' },
          activeCap: { type: 'number' },
          maxDetailsChars: { type: 'number' },
          retirementWaitHours: { type: 'number' },
          ownerPageStateMaxChars: { type: 'number' },
          ownerPageBodyMaxChars: { type: 'number' },
          queueMaxChars: { type: 'number' },
          requireApprovalForRetirement: { type: 'boolean' },
          protectedPatterns: { type: 'array', items: { type: 'string' } },
        },
      },
    },
    {
      name: 'upsert_project_policy_override',
      description: 'Create or update per-project Compactor & Board Clerk rule overrides layered over global defaults. Requires policy:write. Emits a Change Receipt with 1-click Undo.',
      inputSchema: {
        type: 'object',
        properties: {
          projectId: { type: 'string', description: 'Project page ID or project slug' },
          projectTitle: { type: 'string' },
          autoEnabled: { type: 'boolean' },
          maxPageChars: { type: 'number' },
          targetDigestChars: { type: 'number' },
          staleDays: { type: 'number' },
          editCooldownMinutes: { type: 'number' },
          retirementWaitHours: { type: 'number' },
          activeCap: { type: 'number' },
          maxDetailsChars: { type: 'number' },
          ownerPageStateMaxChars: { type: 'number' },
          ownerPageBodyMaxChars: { type: 'number' },
          queueMaxChars: { type: 'number' },
          requireApprovalForRetirement: { type: 'boolean' },
          protectedPatterns: { type: 'array', items: { type: 'string' } },
        },
        required: ['projectId'],
      },
    },
    {
      name: 'delete_project_policy_override',
      description: 'Remove a per-project policy override so the project inherits global defaults again. Requires policy:write.',
      inputSchema: {
        type: 'object',
        properties: {
          projectId: { type: 'string' },
        },
        required: ['projectId'],
      },
    },
    {
      name: 'list_mcp_clients',
      description: 'List Folio In-App Model and external MCP/API keys with their granular capabilities and rate limits. Requires keys:read.',
      inputSchema: {
        type: 'object',
        properties: {},
      },
    },
    {
      name: 'manage_mcp_client_permissions',
      description: 'Update another external MCP/API key scopes, preset, hourly write limit, or enabled state. Requires keys:write. Enforces anti-privilege-escalation (cannot edit self, cannot edit folio-in-app-copilot, cannot grant capabilities caller does not hold).',
      inputSchema: {
        type: 'object',
        properties: {
          targetId: { type: 'string', description: 'Target OAuthClient id, clientId, or name' },
          enabled: { type: 'boolean' },
          presetId: { type: 'string', enum: ['read_only', 'builder', 'board_clerk', 'full_delegate'] },
          scopes: { type: 'array', items: { type: 'string' } },
          maxWritesPerHour: { type: 'number' },
          allowedPageIds: { type: 'array', items: { type: 'string' } },
        },
        required: ['targetId'],
      },
    },
    {
      name: 'check_enforcement_gate',
      description:
        'Check whether an action (e.g. deploy, git_push, create_handoff_thread) passes all active deterministic Guardrail Enforcement Rules. Returns allowed=true or blocking violations with remediation.',
      inputSchema: {
        type: 'object',
        properties: {
          plane: { type: 'string', enum: ['folio_mcp', 'external_hook'] },
          projectId: { type: 'string', description: 'Project ID/slug or "global"' },
          action: { type: 'string', description: 'Action or tool name to verify' },
          actor: { type: 'string' },
          subjectRef: { type: 'string', description: 'Commit SHA, PR number, or target ref' },
          payload: { type: 'object' },
        },
        required: ['action'],
      },
    },
    {
      name: 'get_active_invariants',
      description:
        'Fetch the strictly bounded list of Tier 3 Behavioral Invariants active for a project (hard-capped to prevent prompt bloat).',
      inputSchema: {
        type: 'object',
        properties: {
          projectId: { type: 'string' },
        },
      },
    },
    {
      name: 'list_guardrail_rules',
      description: 'List active and paused Enforcement Rules configured in Folio Guardrails. Requires policy:read.',
      inputSchema: {
        type: 'object',
        properties: {
          projectId: { type: 'string' },
        },
      },
    },
    {
      name: 'bootstrap_agent_session',
      description:
        'Turn-0 Forced Situational Awareness Bootstrap: returns the <5,800-char single-board Mission Control Packet (Contract, Verbatim ## STATE, Decision Ledger with Default-in-Force, Ranked Queue) and registers an active session_awareness:<actor> lease + GateProofReceipt with current awarenessToken (aw_<sha256_12>).',
      inputSchema: {
        type: 'object',
        properties: {
          projectId: { type: 'string', description: 'Project ID/slug (default: "x4_AiLive")' },
          actor: { type: 'string', description: 'Agent identifier (e.g. "codex-swe", "claude-architect")' },
          clientLabel: { type: 'string' },
          ttlMinutes: { type: 'number', description: 'Awareness lease duration in minutes (default: 240)' },
        },
      },
    },
    {
      name: 'get_mission_control_overview',
      description:
        'Read the live single-board Mission Control Packet, Decision Ledger (Default in Force), active awareness sessions, and sharded monolith receipts for a project.',
      inputSchema: {
        type: 'object',
        properties: {
          projectId: { type: 'string', description: 'Project ID/slug (default: "x4_AiLive")' },
        },
      },
    },
    {
      name: 'ingest_and_shard_monolith',
      description:
        'Zero-Data-Loss Anti-500KB Monolith Auto-Sharder: archives 100% verbatim SESSION_HANDOFF.md / ROADMAP.md / worklog text in SHA-256 verified ColdArchiveSnapshot, extracts a <=1,500-char ## STATE header, promotes open tasks to Agent Board threads, and writes a <2,500-char canonical replacement page.',
      inputSchema: {
        type: 'object',
        properties: {
          projectId: { type: 'string', description: 'Project ID/slug (default: "x4_AiLive")' },
          sourceTitle: { type: 'string', description: 'Monolith filename or title (e.g. "SESSION_HANDOFF.md")' },
          targetPageId: { type: 'string', description: 'Optional target Folio page ID to replace with bounded digest' },
          rawMarkdown: { type: 'string', description: 'Full verbatim markdown text to archive and shard' },
          promoteThreads: { type: 'boolean', description: 'Promote extracted open tasks to Agent Board (default: true)' },
        },
        required: ['sourceTitle', 'rawMarkdown'],
      },
    },
    {
      name: 'upsert_guardrail_rule',
      description:
        'Create or update a deterministic Enforcement Rule (wip_cap, require_lock, require_proof, optimistic_concurrency, require_fields, brief_invariant, require_session_awareness, anti_monolith_drift, recursive_handoff_contract). Requires policy:write. Emits a Change Receipt with 1-click Undo.',
      inputSchema: {
        type: 'object',
        properties: {
          id: { type: 'string' },
          projectId: { type: 'string' },
          name: { type: 'string' },
          description: { type: 'string' },
          ruleType: {
            type: 'string',
            enum: [
              'wip_cap',
              'require_lock',
              'require_proof',
              'optimistic_concurrency',
              'require_fields',
              'brief_invariant',
              'require_session_awareness',
              'anti_monolith_drift',
              'recursive_handoff_contract',
            ],
          },
          enforcementPlane: { type: 'string', enum: ['folio_mcp', 'external_hook', 'both', 'brief_only'] },
          targetActions: { type: 'array', items: { type: 'string' } },
          config: { type: 'object' },
          severity: { type: 'string', enum: ['block', 'warn'] },
          enabled: { type: 'boolean' },
        },
        required: ['name', 'ruleType'],
      },
    },
    {
      name: 'log_guardrail_incident',
      description:
        'Log a Drift Incident (GR-#) with evidence, impact, and proposed rule so it can be promoted into deterministic code enforcement. Requires board:write.',
      inputSchema: {
        type: 'object',
        properties: {
          projectId: { type: 'string' },
          title: { type: 'string' },
          summary: { type: 'string' },
          causedBy: { type: 'string' },
          evidence: { type: 'string' },
          impact: { type: 'string' },
          agreedRule: { type: 'string' },
        },
        required: ['title'],
      },
    },
    {
      name: 'acquire_resource_lock',
      description:
        'Acquire or renew an atomic TTL resource lease (e.g. deploy-lock, schema-migration). Returns 409 Conflict if held by another active actor. Requires board:write.',
      inputSchema: {
        type: 'object',
        properties: {
          projectId: { type: 'string' },
          lockKey: { type: 'string' },
          purpose: { type: 'string' },
          ttlMinutes: { type: 'number' },
        },
        required: ['lockKey'],
      },
    },
    {
      name: 'release_resource_lock',
      description: 'Release an atomic TTL resource lock held by this actor. Requires board:write.',
      inputSchema: {
        type: 'object',
        properties: {
          projectId: { type: 'string' },
          lockKey: { type: 'string' },
        },
        required: ['lockKey'],
      },
    },
    {
      name: 'list_resource_locks',
      description: 'List currently active (unexpired) atomic resource locks across projects. Requires policy:read.',
      inputSchema: {
        type: 'object',
        properties: {
          projectId: { type: 'string' },
        },
      },
    },
    {
      name: 'record_gate_proof',
      description:
        'Record a verified execution proof (e.g. full_test_suite, ci_build, lint_check) bound to a commit SHA or subjectRef to satisfy require_proof rules. Supports proofTier (developer_test | acceptance_gate | runtime_witness) and enforces non-self-certification. Requires board:write.',
      inputSchema: {
        type: 'object',
        properties: {
          projectId: { type: 'string' },
          proofKind: { type: 'string' },
          proofTier: { type: 'string', enum: ['developer_test', 'acceptance_gate', 'runtime_witness'] },
          builderActor: { type: 'string' },
          subjectRef: { type: 'string' },
          status: { type: 'string', enum: ['passed', 'failed'] },
          source: { type: 'string' },
          summary: { type: 'string' },
          metrics: { type: 'object' },
        },
        required: ['proofKind', 'subjectRef'],
      },
    },
    {
      name: 'get_pinned_bootstrap_manifest',
      description:
        'BR-009 / BR-001: Fetch the versioned, SHA-256 pinned workflow manifest and ~125-word canonical bootstrap prompt for the active autonomy pilot. Requires policy:read.',
      inputSchema: {
        type: 'object',
        properties: {
          projectId: { type: 'string' },
        },
      },
    },
    {
      name: 'record_autonomy_metric',
      description:
        'BR-016 / BR-013: Record coordination tokens, build tokens, cost, rework rounds, and outcome into the Autonomy Pilot measurement ledger. Requires board:write.',
      inputSchema: {
        type: 'object',
        properties: {
          projectId: { type: 'string' },
          taskKey: { type: 'string' },
          lane: { type: 'string', enum: ['light', 'full'] },
          coordinationTokens: { type: 'number' },
          buildTokens: { type: 'number' },
          costUsd: { type: 'number' },
          wallSeconds: { type: 'number' },
          reworkRounds: { type: 'number' },
          escapedDefects: { type: 'number' },
          falseCompletionBlocked: { type: 'number' },
          equivalentFailureCount: { type: 'number' },
          outcome: { type: 'string', enum: ['VERIFIED', 'PARTIAL', 'FAILED', 'BLOCKED', 'TEST_DISPUTED'] },
          componentKey: { type: 'string' },
          notes: { type: 'string' },
        },
        required: ['taskKey'],
      },
    },
    {
      name: 'record_task_failure_attempt',
      description:
        'BR-019: Record a task failure attempt against the deterministic 2-equivalent-failure stop gate (returns 409 EQUIVALENT_FAILURE_CAP_REACHED when the cap is hit). Requires board:write.',
      inputSchema: {
        type: 'object',
        properties: {
          projectId: { type: 'string' },
          taskKey: { type: 'string' },
          componentKey: { type: 'string' },
          failureSignature: { type: 'string' },
          summary: { type: 'string' },
          approachChanged: { type: 'boolean' },
        },
        required: ['taskKey', 'failureSignature'],
      },
    },
    {
      name: 'raise_test_dispute',
      description:
        'BR-004: Escalate a disputed protected acceptance test as TEST_DISPUTED to the human/verifier queue instead of editing protected test files. Requires board:write.',
      inputSchema: {
        type: 'object',
        properties: {
          projectId: { type: 'string' },
          threadId: { type: 'string' },
          testPath: { type: 'string' },
          reason: { type: 'string' },
        },
        required: ['testPath', 'reason'],
      },
    },
  ];

  app.get('/api/mcp/manifest', (_req, res) => {
    res.json({
      protocolVersion: '2025-03-26',
      serverInfo: { name: 'folio-notion-mcp', version: '2.0.0' },
      transport: 'streamable-http-jsonrpc',
      endpoint: '/api/mcp',
      auth: { type: 'oauth2-bearer', discovery: '/.well-known/oauth-authorization-server' },
      tools: MCP_TOOLS,
    });
  });

  app.post('/api/mcp', async (req, res) => {
    const startMs = Date.now();
    // Honor X-Folio-Sandbox: true header by routing strictly to isolated mock DB (never touches SQLite workspace)
    if (req.get('x-folio-sandbox') === 'true') {
      const sbxResult = await runWorkspaceSandboxRequest(prisma, {
        method: 'POST',
        path: '/api/mcp',
        actor: req.get('x-folio-actor') || 'MCP Sandbox Client',
        body: req.body,
      });
      res.setHeader('X-Folio-Sandbox', 'active');
      res.status(sbxResult.statusCode).json(sbxResult.responsePayload);
      return;
    }

    const auth = await verifyBearerToken(req);
    if (!auth) {
      await recordAudit('mcp', 'POST', '/api/mcp', 401, startMs, 'Unauthorized MCP JSON-RPC call rejected');
      res.setHeader('WWW-Authenticate', 'Bearer realm="folio-mcp"');
      res.status(401).json({
        jsonrpc: '2.0',
        id: req.body?.id ?? null,
        error: { code: -32001, message: 'Unauthorized: valid OAuth Bearer token required.' },
      });
      return;
    }
    res.locals.auditActor = auth.providerType || 'MCP Agent';
    res.locals.auditClientId = auth.clientId || null;

    if (!hasAnyMcpCapability(auth.scopes)) {
      await recordAudit(auth.providerType, 'POST', '/api/mcp', 403, startMs, 'Insufficient OAuth scope');
      res.status(403).json({
        jsonrpc: '2.0',
        id: req.body?.id ?? null,
        error: { code: -32003, message: 'Forbidden: token lacks any valid MCP capability scope.' },
      });
      return;
    }

    const rpcId = req.body?.id ?? 1;
    const method = String(req.body?.method || '');
    const params = req.body?.params || {};

    try {
      if (method === 'initialize') {
        await recordAudit(auth.providerType, 'POST', '/api/mcp', 200, startMs, 'MCP initialize');
        res.json({
          jsonrpc: '2.0',
          id: rpcId,
          result: {
            protocolVersion: '2025-03-26',
            serverInfo: { name: 'folio-notion-mcp', version: '2.0.0' },
            capabilities: { tools: {}, resources: {} },
          },
        });
        return;
      }

      if (method === 'tools/list') {
        await recordAudit(auth.providerType, 'POST', '/api/mcp', 200, startMs, 'MCP tools/list');
        res.json({ jsonrpc: '2.0', id: rpcId, result: { tools: MCP_TOOLS } });
        return;
      }

      const assembleScopedMcpProjectBrief = async (projectId: string) => {
        const doc = await prisma.agentDocumentIndex.findUnique({ where: { id: projectId } });
        if (!doc) return null;
        const [proposals, openThreads, briefInvariants] = await Promise.all([
          prisma.changeProposalRecord.findMany({
            where: {
              workspaceId: 'default',
              projectId,
              status: { in: ['pending', 'conflict'] },
            },
            orderBy: { createdAt: 'desc' },
          }),
          prisma.pageCommentThread.findMany({
            where: { pageId: projectId, status: 'open' },
            include: { messages: { orderBy: { createdAt: 'asc' } } },
            orderBy: { updatedAt: 'desc' },
          }),
          getCompiledBriefInvariants(prisma, projectId),
        ]);
        const scopedProposals = proposals.filter((p) =>
          isPageAllowed(auth.allowedPageIds, p.targetPageId)
        );
        const lines: string[] = [
          `# Project Resume Brief: ${doc.title}`,
          `Canonical Resource: folio://project-brief/${doc.id}`,
          `Indexed Updated At: ${doc.updatedAt.toISOString()}`,
          `Access Scope: ${auth.allowedPageIds === null ? 'Full workspace consent' : `Scoped allowlist (${auth.allowedPageIds.length} page(s))`}`,
          '',
          ...(briefInvariants.markdownBlock ? [briefInvariants.markdownBlock, ''] : []),
          '## Canonical Project State (Agent-Exposed Markdown)',
          doc.markdown || '_No agent-indexed body._',
          '',
          `## Open Review Proposals in Scope (${scopedProposals.length})`,
          ...(scopedProposals.length === 0
            ? ['- None pending in this client scope.']
            : scopedProposals.map(
                (p) =>
                  `- [${p.status.toUpperCase()}] ${p.title} (id: ${p.id}, target: ${p.targetPageId}, baseRev: ${p.baseRevision})\n  Before: ${p.beforeSummary}\n  Proposed: ${p.afterSummary}`
              )),
          '',
          `## Unresolved Comment & Decision Threads (${openThreads.length})`,
          ...(openThreads.length === 0
            ? ['- No open comment threads on this project page.']
            : openThreads.map((t) => {
                const latest = t.messages[t.messages.length - 1];
                return `- Thread by ${t.createdBy}${t.anchorQuote ? ` on "${t.anchorQuote}"` : ''}: ${latest ? `${latest.authorName}: ${latest.bodyMarkdown}` : 'Open'}`;
              })),
        ];
        return { doc, markdown: lines.join('\n') };
      };

      if (method === 'resources/list') {
        const docs = await prisma.agentDocumentIndex.findMany({ orderBy: { updatedAt: 'desc' } });
        const visible = docs.filter((d) => isPageAllowed(auth.allowedPageIds, d.id));
        const proposalProjects = new Set(
          (
            await prisma.changeProposalRecord.findMany({
              where: { workspaceId: 'default' },
              select: { projectId: true },
            })
          ).map((r) => r.projectId)
        );
        const resources: Array<{ uri: string; name: string; description?: string; mimeType: string }> = [];
        for (const d of visible) {
          if (d.id.startsWith('page_proj_') || proposalProjects.has(d.id)) {
            resources.push({
              uri: `folio://project-brief/${d.id}`,
              name: `Project Resume Brief · ${d.title}`,
              description: 'Live, zero-maintenance shared human + agent project brief',
              mimeType: 'text/markdown',
            });
          }
          resources.push({
            uri: `folio://page/${d.id}`,
            name: d.title,
            mimeType: 'text/markdown',
          });
        }
        await recordAudit(auth.providerType, 'POST', '/api/mcp', 200, startMs, `MCP resources/list (${resources.length})`);
        res.json({
          jsonrpc: '2.0',
          id: rpcId,
          result: { resources },
        });
        return;
      }

      if (method === 'resources/read') {
        const uri = String(params.uri || '');
        if (uri.startsWith('folio://project-brief/')) {
          const projectId = uri.replace(/^folio:\/\/project-brief\//, '').trim();
          if (!isPageAllowed(auth.allowedPageIds, projectId)) {
            res.status(403).json({
              jsonrpc: '2.0',
              id: rpcId,
              error: { code: -32003, message: 'Project brief not within client OAuth scope.' },
            });
            return;
          }
          const assembled = await assembleScopedMcpProjectBrief(projectId);
          if (!assembled) {
            res.json({
              jsonrpc: '2.0',
              id: rpcId,
              error: { code: -32004, message: 'Project brief not found or agent access disabled on project.' },
            });
            return;
          }
          await recordAudit(auth.providerType, 'POST', '/api/mcp', 200, startMs, `MCP resources/read project-brief ${projectId}`);
          res.json({
            jsonrpc: '2.0',
            id: rpcId,
            result: {
              contents: [{ uri, mimeType: 'text/markdown', text: assembled.markdown }],
            },
          });
          return;
        }

        const pageId = uri.replace(/^folio:\/\/page\//, '');
        if (!isPageAllowed(auth.allowedPageIds, pageId)) {
          res.status(403).json({
            jsonrpc: '2.0',
            id: rpcId,
            error: { code: -32003, message: 'Page not within client OAuth scope.' },
          });
          return;
        }
        const doc = await prisma.agentDocumentIndex.findUnique({ where: { id: pageId } });
        if (!doc) {
          res.json({ jsonrpc: '2.0', id: rpcId, error: { code: -32004, message: 'Resource not found' } });
          return;
        }
        await recordAudit(auth.providerType, 'POST', '/api/mcp', 200, startMs, `MCP resources/read ${pageId}`);
        res.json({
          jsonrpc: '2.0',
          id: rpcId,
          result: {
            contents: [{ uri, mimeType: 'text/markdown', text: `# ${doc.title}\n\n${doc.markdown}` }],
          },
        });
        return;
      }

      if (method === 'tools/call') {
        const toolName = String(params.name || '');
        const args = (params.arguments || {}) as Record<string, unknown>;

        const knownMcpToolNames = new Set(MCP_TOOLS.map((t) => t.name));
        const delegatedExtraToolNames = new Set([
          'list_project_policy_overrides',
          'create_mcp_client_key',
          'update_mcp_client_permissions',
          'revoke_mcp_client_tokens',
          'delete_guardrail_rule',
          'list_guardrail_incidents',
          'upsert_guardrail_incident',
        ]);
        if (!knownMcpToolNames.has(toolName) && !delegatedExtraToolNames.has(toolName)) {
          res.json({
            jsonrpc: '2.0',
            id: rpcId,
            error: { code: -32601, message: `Unknown MCP tool '${toolName}'` },
          });
          return;
        }

        // Enforce unified fail-closed granular capability gate BEFORE guardrails so unauthorized tokens always receive 403 immediately
        const capAccess = checkToolCapabilityAccess(auth.scopes, toolName, args);
        if (!capAccess.allowed) {
          const missingLabel = capAccess.unmappedTool
            ? 'unmapped_tool_capability'
            : capAccess.missingCapabilities.join(', ');
          await recordAudit(
            auth.providerType,
            'POST',
            '/api/mcp',
            403,
            startMs,
            `MCP ${toolName} missing ${missingLabel}`
          );
          res.status(403).json({
            jsonrpc: '2.0',
            id: rpcId,
            error: {
              code: -32003,
              message: capAccess.unmappedTool
                ? `Forbidden: MCP tool '${toolName}' lacks a registered capability policy (fail-closed).`
                : `Forbidden: '${missingLabel}' capability required for ${toolName}. Enable it in the Unified Permission Matrix.`,
            },
          });
          return;
        }

        // Enforce per-agent MCP write quotas, channel ACLs & human approval gates across all mutating MCP tools
        if (isMutatingMcpToolCall(toolName, args)) {
          let resolvedTargetChannel: string | null =
            typeof args.channelSlug === 'string' && args.channelSlug.trim()
              ? args.channelSlug.trim()
              : typeof args.channel === 'string' && args.channel.trim()
                ? args.channel.trim()
                : toolName === 'create_channel' && typeof args.name === 'string'
                  ? args.name
                      .trim()
                      .toLowerCase()
                      .replace(/[^a-z0-9-]+/g, '-')
                      .replace(/^-|-$/g, '') || null
                  : toolName === 'create_handoff_thread'
                    ? 'backend-architecture'
                    : null;

          if (!resolvedTargetChannel && typeof args.threadId === 'string' && args.threadId.trim()) {
            const targetThread = await prisma.agentThread.findUnique({
              where: { id: args.threadId.trim() },
              include: { channel: { select: { slug: true } } },
            });
            resolvedTargetChannel = targetThread?.channel?.slug || null;
          }

          const isDestructive =
            (toolName === 'archive_handoff_thread' && !args.restore) ||
            (toolName === 'update_handoff_thread' && Boolean(args.archived)) ||
            toolName === 'rollback_github_changeset' ||
            toolName === 'delete_project_policy_override' ||
            toolName === 'delete_guardrail_rule' ||
            toolName === 'revoke_mcp_client_tokens';

          const guard = await checkAgentMcpGuardrail(prisma, {
            clientId: auth.clientId,
            actionType: toolName,
            targetChannel: resolvedTargetChannel,
            targetSummary: `MCP ${toolName} (${JSON.stringify(args).slice(0, 120)})`,
            payload: args,
            isDestructive,
          });
          if (!guard.allowed) {
            await recordAudit(
              auth.providerType,
              'POST',
              '/api/mcp',
              guard.statusCode || 403,
              startMs,
              `MCP guardrail paused/blocked ${toolName}`
            );
            res.status(guard.statusCode || 403).json({
              jsonrpc: '2.0',
              id: rpcId,
              result: guard.approvalId
                ? {
                    content: [
                      {
                        type: 'text',
                        text: JSON.stringify({
                          status: 'pending_human_approval',
                          approvalId: guard.approvalId,
                          message: guard.message,
                        }),
                      },
                    ],
                  }
                : undefined,
              error: guard.approvalId
                ? undefined
                : { code: -32005, message: guard.message || 'Blocked by MCP guardrail policy.' },
            });
            return;
          }
        }

        // Tier 1 Deterministic Enforcement Gate: evaluate active Guardrail EnforcementRules on governed MCP writes
        const governedMcpWriteTools = new Set([
          'create_handoff_thread',
          'update_handoff_thread',
          'claim_handoff_thread',
          'post_agent_message',
          'create_page',
          'append_markdown',
          'propose_project_change',
          'run_board_clerk',
          'approve_clerk_retirement_batch',
          'compact_page_to_digest',
        ]);
        if (governedMcpWriteTools.has(toolName)) {
          const gateResult = await evaluateLiveGate(prisma, {
            plane: 'folio_mcp',
            projectId: String(args.projectId || args.pageId || 'global'),
            action: toolName,
            actor: auth.clientName || auth.providerType,
            subjectRef: String(args.lastCommitSha || args.commitSha || args.subjectRef || ''),
            payload: args,
            recordMetrics: true,
          });
          if (!gateResult.allowed) {
            const detail = gateResult.blockingViolations
              .map((v) => `[${v.code}] ${v.ruleName}: ${v.message} Remediation: ${v.remediation}`)
              .join(' | ');
            await recordAudit(
              auth.providerType,
              'POST',
              '/api/mcp',
              409,
              startMs,
              `MCP Tier 1 guardrail blocked ${toolName}: ${gateResult.blockingViolations.map((v) => v.code).join(',')}`
            );
            res.status(409).json({
              jsonrpc: '2.0',
              id: rpcId,
              error: {
                code: -32009,
                message: `Blocked by Folio Guardrail Enforcement: ${detail}`,
                data: {
                  allowed: false,
                  blockingViolations: gateResult.blockingViolations,
                  warnings: gateResult.warnings,
                },
              },
            });
            return;
          }
        }

        if (toolName === 'list_channels') {
          const channels = await listAgentChannels(prisma);
          await recordAudit(auth.providerType, 'POST', '/api/mcp', 200, startMs, `MCP list_channels -> ${channels.length}`);
          res.json({
            jsonrpc: '2.0',
            id: rpcId,
            result: { content: [{ type: 'text', text: JSON.stringify({ count: channels.length, channels }, null, 2) }] },
          });
          return;
        }

        if (toolName === 'create_channel') {
          const slug = String(args.name || '')
            .trim()
            .toLowerCase()
            .replace(/[^a-z0-9-]+/g, '-')
            .replace(/^-|-$/g, '');
          if (!slug) {
            res.json({ jsonrpc: '2.0', id: rpcId, error: { code: -32602, message: 'Invalid channel name' } });
            return;
          }
          const ch = await prisma.agentChannel.upsert({
            where: { slug },
            update: { description: String(args.description || '') },
            create: { slug, name: slug, description: String(args.description || '') },
          });
          broadcastAgentBoardEvent({ action: 'channel:created', channelId: ch.id });
          await recordAudit(auth.providerType, 'POST', '/api/mcp', 200, startMs, `MCP create_channel (${ch.slug})`);
          res.json({
            jsonrpc: '2.0',
            id: rpcId,
            result: { content: [{ type: 'text', text: JSON.stringify({ channel: ch }) }] },
          });
          return;
        }

        if (toolName === 'list_handoff_threads') {
          const threads = await listAgentThreads(prisma, {
            channelSlug: args.channel ? String(args.channel) : undefined,
            status: args.status ? String(args.status) : undefined,
            kind: args.kind ? String(args.kind) : undefined,
            agent: args.agent ? String(args.agent) : undefined,
            awaiting: args.awaiting ? String(args.awaiting) : undefined,
            verdict: args.verdict ? String(args.verdict) : undefined,
            includeArchived: Boolean(args.includeArchived),
          });
          await recordAudit(auth.providerType, 'POST', '/api/mcp', 200, startMs, `MCP list_handoff_threads -> ${threads.length}`);
          res.json({
            jsonrpc: '2.0',
            id: rpcId,
            result: { content: [{ type: 'text', text: JSON.stringify({ count: threads.length, threads }, null, 2) }] },
          });
          return;
        }

        if (toolName === 'get_handoff_thread') {
          const thread = await getAgentThreadDetail(prisma, String(args.threadId || ''));
          if (!thread) {
            res.json({ jsonrpc: '2.0', id: rpcId, error: { code: -32004, message: 'Thread not found' } });
            return;
          }
          await recordAudit(auth.providerType, 'POST', '/api/mcp', 200, startMs, `MCP get_handoff_thread (${thread.id})`);
          res.json({
            jsonrpc: '2.0',
            id: rpcId,
            result: { content: [{ type: 'text', text: JSON.stringify({ thread }, null, 2) }] },
          });
          return;
        }

        if (toolName === 'create_handoff_thread') {
          const channelSlug = String(args.channel || 'backend-architecture');
          const channel =
            (await prisma.agentChannel.findUnique({ where: { slug: channelSlug } })) ||
            (await prisma.agentChannel.findFirst());
          if (!channel) {
            res.json({ jsonrpc: '2.0', id: rpcId, error: { code: -32004, message: 'No agent channel found' } });
            return;
          }
          const kind = String(args.kind || 'handoff');
          const title = String(args.title || 'Agent Handoff').slice(0, 200);
          const bodyMarkdown = String(args.bodyMarkdown || '');
          const filePaths = Array.isArray(args.filePaths) ? args.filePaths.map(String) : [];
          const explicitTags = normalizeThreadTags(args.tags);
          const autoTags =
            explicitTags.length > 0
              ? explicitTags
              : suggestHandoffTags({
                  title,
                  kind,
                  priority: String(args.priority || 'medium'),
                  filePaths,
                  messages: [bodyMarkdown],
                })
                  .slice(0, 3)
                  .map((s) => s.tag);

          const created = await prisma.agentThread.create({
            data: {
              channelId: channel.id,
              title,
              kind,
              priority: String(args.priority || 'medium'),
              status: kind === 'blocker' ? 'blocked' : 'open',
              fromAgent: String(args.fromAgent || auth.clientName),
              toAgent: String(args.toAgent || 'any'),
              awaitingActor: String(args.awaitingActor || args.toAgent || 'any'),
              verdict: String(args.verdict || 'PENDING'),
              lastCommitSha: args.lastCommitSha ? String(args.lastCommitSha).slice(0, 64) : null,
              githubItemId: args.githubItemId ? String(args.githubItemId) : null,
              gitBranch: args.gitBranch ? String(args.gitBranch) : null,
              filePathsJson: JSON.stringify(filePaths),
              tagsJson: JSON.stringify(autoTags),
              summary: bodyMarkdown.slice(0, 280),
              messages: {
                create: {
                  senderAgent: String(args.fromAgent || auth.clientName),
                  senderProvider: auth.providerType,
                  messageType: kind === 'blocker' ? 'blocker' : 'handoff',
                  bodyMarkdown,
                  artifactsJson: '[]',
                },
              },
            },
          });
          broadcastAgentBoardEvent({ action: 'thread:created', threadId: created.id });
          await recordAudit(auth.providerType, 'POST', '/api/mcp', 200, startMs, `MCP create_handoff_thread (${created.id})`);
          res.json({
            jsonrpc: '2.0',
            id: rpcId,
            result: { content: [{ type: 'text', text: JSON.stringify({ created: true, threadId: created.id, title: created.title, tags: autoTags }) }] },
          });
          return;
        }

        if (toolName === 'update_handoff_thread') {
          const threadId = String(args.threadId || '');
          const existing = await prisma.agentThread.findUnique({ where: { id: threadId } });
          if (!existing) {
            res.json({ jsonrpc: '2.0', id: rpcId, error: { code: -32004, message: 'Thread not found' } });
            return;
          }
          if (existing.isProtected && (args.status === 'resolved' || args.verdict === 'WITHDRAWN')) {
            res.json({ jsonrpc: '2.0', id: rpcId, error: { code: -32003, message: 'Protected standing row cannot be closed via MCP.' } });
            return;
          }
          await prisma.agentThread.update({
            where: { id: threadId },
            data: {
              ...(args.status ? { status: String(args.status) } : {}),
              ...(args.priority ? { priority: String(args.priority) } : {}),
              ...(args.awaitingActor ? { awaitingActor: String(args.awaitingActor) } : {}),
              ...(args.verdict ? { verdict: String(args.verdict) } : {}),
              ...(args.lastCommitSha ? { lastCommitSha: String(args.lastCommitSha).slice(0, 64) } : {}),
              ...(args.supersededByThreadId ? { supersededByThreadId: String(args.supersededByThreadId) } : {}),
              ...(args.summary ? { summary: String(args.summary).slice(0, 2000) } : {}),
            },
          });
          broadcastAgentBoardEvent({ action: 'thread:updated', threadId });
          await recordAudit(auth.providerType, 'POST', '/api/mcp', 200, startMs, `MCP update_handoff_thread (${threadId})`);
          res.json({
            jsonrpc: '2.0',
            id: rpcId,
            result: { content: [{ type: 'text', text: JSON.stringify({ updated: true, thread: await getAgentThreadDetail(prisma, threadId) }) }] },
          });
          return;
        }

        if (toolName === 'claim_handoff_thread') {
          const threadId = String(args.threadId || '');
          const existing = await prisma.agentThread.findUnique({ where: { id: threadId } });
          if (!existing) {
            res.json({ jsonrpc: '2.0', id: rpcId, error: { code: -32004, message: 'Thread not found' } });
            return;
          }
          const agentName = String(args.agentName || auth.clientName);
          const updated = await prisma.agentThread.update({
            where: { id: threadId },
            data: { claimedBy: agentName, awaitingActor: agentName, status: 'claimed' },
          });
          broadcastAgentBoardEvent({ action: 'thread:updated', threadId: updated.id });
          await recordAudit(auth.providerType, 'POST', '/api/mcp', 200, startMs, `MCP claim_handoff_thread (${threadId})`);
          res.json({
            jsonrpc: '2.0',
            id: rpcId,
            result: { content: [{ type: 'text', text: JSON.stringify({ claimed: true, threadId, claimedBy: agentName }) }] },
          });
          return;
        }

        if (toolName === 'unclaim_handoff_thread') {
          const threadId = String(args.threadId || '');
          const existing = await prisma.agentThread.findUnique({ where: { id: threadId } });
          if (!existing) {
            res.json({ jsonrpc: '2.0', id: rpcId, error: { code: -32004, message: 'Thread not found' } });
            return;
          }
          await prisma.agentThread.update({
            where: { id: threadId },
            data: { claimedBy: null, status: 'open' },
          });
          broadcastAgentBoardEvent({ action: 'thread:updated', threadId });
          await recordAudit(auth.providerType, 'POST', '/api/mcp', 200, startMs, `MCP unclaim_handoff_thread (${threadId})`);
          res.json({
            jsonrpc: '2.0',
            id: rpcId,
            result: { content: [{ type: 'text', text: JSON.stringify({ unclaimed: true, threadId }) }] },
          });
          return;
        }

        if (toolName === 'post_agent_message') {
          const threadId = String(args.threadId || '');
          const existing = await prisma.agentThread.findUnique({ where: { id: threadId } });
          if (!existing) {
            res.json({ jsonrpc: '2.0', id: rpcId, error: { code: -32004, message: 'Thread not found' } });
            return;
          }
          const messageType = String(args.messageType || 'comment');
          const msg = await prisma.agentMessage.create({
            data: {
              threadId,
              senderAgent: String(args.senderAgent || auth.clientName),
              senderProvider: auth.providerType,
              messageType,
              bodyMarkdown: String(args.bodyMarkdown || ''),
              artifactsJson: '[]',
            },
          });
          await prisma.agentThread.update({
            where: { id: threadId },
            data: {
              ...(messageType === 'resolution' && !existing.isProtected ? { status: 'resolved' } : {}),
              ...(messageType === 'blocker' ? { status: 'blocked' } : {}),
              ...(args.handoffToAgent
                ? { toAgent: String(args.handoffToAgent), awaitingActor: String(args.handoffToAgent), claimedBy: null, status: 'open' }
                : {}),
              updatedAt: new Date(),
            },
          });
          broadcastAgentBoardEvent({ action: 'message:created', threadId, messageId: msg.id });
          await recordAudit(auth.providerType, 'POST', '/api/mcp', 200, startMs, `MCP post_agent_message (${threadId})`);
          res.json({
            jsonrpc: '2.0',
            id: rpcId,
            result: { content: [{ type: 'text', text: JSON.stringify({ posted: true, messageId: msg.id, threadId }) }] },
          });
          return;
        }

        if (toolName === 'archive_handoff_thread') {
          const threadId = String(args.threadId || '');
          const existing = await prisma.agentThread.findUnique({ where: { id: threadId } });
          if (!existing) {
            res.json({ jsonrpc: '2.0', id: rpcId, error: { code: -32004, message: 'Thread not found' } });
            return;
          }
          if (existing.isProtected && !args.restore) {
            res.json({ jsonrpc: '2.0', id: rpcId, error: { code: -32003, message: 'Protected standing row cannot be archived.' } });
            return;
          }
          await prisma.agentThread.update({
            where: { id: threadId },
            data: { archivedAt: args.restore ? null : new Date() },
          });
          broadcastAgentBoardEvent({ action: 'thread:updated', threadId });
          await recordAudit(auth.providerType, 'POST', '/api/mcp', 200, startMs, `MCP archive_handoff_thread (${threadId})`);
          res.json({
            jsonrpc: '2.0',
            id: rpcId,
            result: { content: [{ type: 'text', text: JSON.stringify({ threadId, archived: !args.restore }) }] },
          });
          return;
        }

        if (toolName === 'get_agent_operations_metrics') {
          const rawWindow = String(args.window || '7d');
          const window: AgentMetricsWindow =
            rawWindow === '24h' || rawWindow === '7d' || rawWindow === '30d' || rawWindow === 'all'
              ? rawWindow
              : '7d';
          const metrics = await getAgentOperationsMetrics(prisma, {
            channelId: args.channelId ? String(args.channelId) : 'all',
            window,
          });
          res.json({
            jsonrpc: '2.0',
            id: rpcId,
            result: { content: [{ type: 'text', text: JSON.stringify({ metrics }, null, 2) }] },
          });
          return;
        }

        if (toolName === 'list_github_items') {
          const items = await listTrackedItems(prisma, {
            kind: args.kind ? String(args.kind) : undefined,
            state: args.state ? String(args.state) : undefined,
          });
          res.json({
            jsonrpc: '2.0',
            id: rpcId,
            result: { content: [{ type: 'text', text: JSON.stringify({ count: items.length, items }, null, 2) }] },
          });
          return;
        }

        if (toolName === 'link_github_to_thread') {
          const threadId = String(args.threadId || '');
          const githubItemId = String(args.githubItemId || '');
          const existingThread = await prisma.agentThread.findUnique({ where: { id: threadId } });
          if (!existingThread) {
            res.json({ jsonrpc: '2.0', id: rpcId, error: { code: -32004, message: 'Thread not found' } });
            return;
          }
          const item = await prisma.gitHubTrackedItem.findUnique({ where: { id: githubItemId } });
          if (!item) {
            res.json({ jsonrpc: '2.0', id: rpcId, error: { code: -32004, message: 'GitHub item not found' } });
            return;
          }
          const ghUrl =
            item.externalUrl ||
            `https://github.com/${item.repoFullName}/${item.kind === 'pull_request' ? 'pull' : 'issues'}/${item.number}`;
          await prisma.agentThread.update({
            where: { id: threadId },
            data: {
              githubItemId: item.id,
              githubIssueUrl: ghUrl,
              ...(args.commitSha ? { lastCommitSha: String(args.commitSha).slice(0, 64) } : {}),
            },
          });
          await prisma.gitHubTrackedItem.update({
            where: { id: item.id },
            data: { linkedThreadId: threadId },
          });
          broadcastAgentBoardEvent({ action: 'thread:updated', threadId });
          await recordAudit(auth.providerType, 'POST', '/api/mcp', 200, startMs, `MCP link_github_to_thread (${threadId})`);
          res.json({
            jsonrpc: '2.0',
            id: rpcId,
            result: { content: [{ type: 'text', text: JSON.stringify({ linked: true, threadId, githubItemId, url: ghUrl }) }] },
          });
          return;
        }

        if (toolName === 'get_clerk_status') {
          const [policy, runs, archiveCount] = await Promise.all([
            getClerkPolicy(prisma),
            listClerkRuns(prisma),
            prisma.clerkArchiveEntry.count(),
          ]);
          res.json({
            jsonrpc: '2.0',
            id: rpcId,
            result: {
              content: [
                {
                  type: 'text',
                  text: JSON.stringify({ policy, latestRun: runs[0] || null, archiveCount }, null, 2),
                },
              ],
            },
          });
          return;
        }

        if (toolName === 'approve_retirement_batch') {
          const threadIds = Array.isArray(args.threadIds) ? args.threadIds.map(String) : [];
          const result = await approveRetirementBatch(prisma, {
            threadIds,
            approvedBy: `mcp:${auth.clientName}`,
            onBoardEvent: broadcastAgentBoardEvent,
          });
          await recordAudit(auth.providerType, 'POST', '/api/mcp', 200, startMs, `MCP approve_retirement_batch (${threadIds.length})`);
          res.json({
            jsonrpc: '2.0',
            id: rpcId,
            result: { content: [{ type: 'text', text: JSON.stringify(result, null, 2) }] },
          });
          return;
        }

        if (toolName === 'list_event_triggers') {
          const [rules, executions] = await Promise.all([
            listTriggerRules(prisma),
            listTriggerExecutions(prisma),
          ]);
          res.json({
            jsonrpc: '2.0',
            id: rpcId,
            result: { content: [{ type: 'text', text: JSON.stringify({ rules, recentExecutions: executions.slice(0, 10) }, null, 2) }] },
          });
          return;
        }

        if (toolName === 'dispatch_folio_workflow') {
          const wf = args.workflowId
            ? await prisma.folioWorkflow.findUnique({ where: { id: String(args.workflowId) } })
            : await prisma.folioWorkflow.findUnique({ where: { slug: String(args.slug || '') } });
          if (!wf) {
            res.json({ jsonrpc: '2.0', id: rpcId, error: { code: -32004, message: 'Workflow not found' } });
            return;
          }
          const run = await executeWorkflowRun(prisma, wf.id, {
            triggerEvent: 'workflow_dispatch',
            actor: `mcp:${auth.clientName}`,
            onBoardEvent: broadcastAgentBoardEvent,
          });
          res.json({
            jsonrpc: '2.0',
            id: rpcId,
            result: { content: [{ type: 'text', text: JSON.stringify({ run }, null, 2) }] },
          });
          return;
        }

        if (toolName === 'attach_file') {
          const validated = validateAttachmentInput({
            targetType: String(args.targetType || ''),
            targetId: String(args.targetId || ''),
            fileName: String(args.fileName || ''),
            mimeType: typeof args.mimeType === 'string' ? args.mimeType : undefined,
            contentBase64: typeof args.contentBase64 === 'string' ? args.contentBase64 : undefined,
            textContent: typeof args.textContent === 'string' ? args.textContent : undefined,
            category: typeof args.category === 'string' ? args.category : undefined,
          });
          if (!validated.ok) {
            res.json({
              jsonrpc: '2.0',
              id: rpcId,
              error: { code: -32602, message: validated.error },
            });
            return;
          }
          if (validated.targetType === 'page') {
            if (!isPageAllowed(auth.allowedPageIds, validated.targetId)) {
              res.status(403).json({
                jsonrpc: '2.0',
                id: rpcId,
                error: { code: -32003, message: 'Forbidden: target page is outside client OAuth allowlist.' },
              });
              return;
            }
            const pageDoc = await prisma.agentDocumentIndex.findUnique({ where: { id: validated.targetId } });
            if (!pageDoc) {
              res.status(403).json({
                jsonrpc: '2.0',
                id: rpcId,
                error: { code: -32003, message: `Forbidden: page '${validated.targetId}' is private or agent access is disabled.` },
              });
              return;
            }
          }
          const rawBuf = Buffer.from(validated.contentBase64, 'base64');
          const sha256 = crypto.createHash('sha256').update(rawBuf).digest('hex');
          const created = await prisma.postAttachment.create({
            data: {
              targetType: validated.targetType,
              targetId: validated.targetId,
              fileName: validated.fileName,
              mimeType: validated.mimeType,
              sizeBytes: rawBuf.byteLength,
              sha256,
              category: validated.category,
              description: typeof args.description === 'string' ? args.description.slice(0, 400) : '',
              uploadedBy:
                typeof args.uploadedBy === 'string' && args.uploadedBy.trim()
                  ? args.uploadedBy.trim().slice(0, 80)
                  : auth.clientName || auth.providerType,
              uploaderType: 'agent',
              contentBase64: validated.contentBase64,
            },
            select: {
              id: true,
              clientTempId: true,
              targetType: true,
              targetId: true,
              fileName: true,
              mimeType: true,
              sizeBytes: true,
              sha256: true,
              category: true,
              description: true,
              uploadedBy: true,
              uploaderType: true,
              createdAt: true,
            },
          });
          broadcastAgentBoardEvent({
            action: 'attachment:created',
            targetType: created.targetType,
            targetId: created.targetId,
            attachmentId: created.id,
          });
          await recordAudit(
            auth.providerType,
            'POST',
            '/api/mcp',
            200,
            startMs,
            `MCP attach_file ${created.fileName} -> ${created.targetType}:${created.targetId}`
          );
          res.json({
            jsonrpc: '2.0',
            id: rpcId,
            result: {
              content: [
                {
                  type: 'text',
                  text: JSON.stringify({ attachment: serializeAttachmentMeta(created) }, null, 2),
                },
              ],
            },
          });
          return;
        }

        if (toolName === 'list_attachments') {
          const targetType = String(args.targetType || '').trim();
          const targetId = String(args.targetId || '').trim();
          if (!['thread', 'message', 'page'].includes(targetType) || !targetId) {
            res.json({
              jsonrpc: '2.0',
              id: rpcId,
              error: { code: -32602, message: 'Valid targetType (thread|message|page) and targetId are required.' },
            });
            return;
          }
          if (targetType === 'page') {
            if (!isPageAllowed(auth.allowedPageIds, targetId)) {
              res.status(403).json({
                jsonrpc: '2.0',
                id: rpcId,
                error: { code: -32003, message: 'Forbidden: page is outside client OAuth allowlist.' },
              });
              return;
            }
            const pageDoc = await prisma.agentDocumentIndex.findUnique({ where: { id: targetId } });
            if (!pageDoc) {
              res.status(403).json({
                jsonrpc: '2.0',
                id: rpcId,
                error: { code: -32003, message: `Forbidden: page '${targetId}' is private or agent access is disabled.` },
              });
              return;
            }
          }
          const rows = await prisma.postAttachment.findMany({
            where: { targetType, targetId },
            orderBy: { createdAt: 'desc' },
            take: 100,
            select: {
              id: true,
              clientTempId: true,
              targetType: true,
              targetId: true,
              fileName: true,
              mimeType: true,
              sizeBytes: true,
              sha256: true,
              category: true,
              description: true,
              uploadedBy: true,
              uploaderType: true,
              createdAt: true,
            },
          });
          await recordAudit(
            auth.providerType,
            'POST',
            '/api/mcp',
            200,
            startMs,
            `MCP list_attachments (${targetType}:${targetId}) -> ${rows.length}`
          );
          res.json({
            jsonrpc: '2.0',
            id: rpcId,
            result: {
              content: [
                {
                  type: 'text',
                  text: JSON.stringify(
                    { count: rows.length, attachments: rows.map(serializeAttachmentMeta) },
                    null,
                    2
                  ),
                },
              ],
            },
          });
          return;
        }

        if (toolName === 'read_attachment') {
          const attachmentId = String(args.attachmentId || '').trim();
          const row = await prisma.postAttachment.findUnique({ where: { id: attachmentId } });
          if (!row) {
            res.json({
              jsonrpc: '2.0',
              id: rpcId,
              error: { code: -32004, message: 'Attachment not found.' },
            });
            return;
          }
          if (row.targetType === 'page') {
            if (!hasCapability(auth.scopes, 'pages:read') || !isPageAllowed(auth.allowedPageIds, row.targetId)) {
              res.status(403).json({
                jsonrpc: '2.0',
                id: rpcId,
                error: { code: -32003, message: 'Forbidden: attachment belongs to a page outside client scope.' },
              });
              return;
            }
            const pageDoc = await prisma.agentDocumentIndex.findUnique({ where: { id: row.targetId } });
            if (!pageDoc) {
              res.status(403).json({
                jsonrpc: '2.0',
                id: rpcId,
                error: { code: -32003, message: 'Forbidden: attachment page is private or agent access is disabled.' },
              });
              return;
            }
          } else if (!hasCapability(auth.scopes, 'board:read')) {
            res.status(403).json({
              jsonrpc: '2.0',
              id: rpcId,
              error: { code: -32003, message: "Forbidden: 'board:read' capability required to read board attachments." },
            });
            return;
          }
          const previewKind = getAttachmentPreviewKind(row.fileName, row.mimeType);
          const decoded =
            previewKind === 'text' ? decodeBase64ToText(row.contentBase64, 120_000) : null;
          await recordAudit(
            auth.providerType,
            'POST',
            '/api/mcp',
            200,
            startMs,
            `MCP read_attachment ${row.fileName}`
          );
          res.json({
            jsonrpc: '2.0',
            id: rpcId,
            result: {
              content: [
                {
                  type: 'text',
                  text: JSON.stringify(
                    {
                      attachment: serializeAttachmentMeta(row),
                      previewKind,
                      text: decoded?.text ?? null,
                      truncated: decoded?.truncated ?? false,
                    },
                    null,
                    2
                  ),
                },
              ],
            },
          });
          return;
        }

        if (toolName === 'search_pages') {
          const q = String(args.query || '').toLowerCase();
          const includeArchived = Boolean(args.includeArchived);
          const docs = await prisma.agentDocumentIndex.findMany({ orderBy: { updatedAt: 'desc' } });
          const matched = docs
            .filter((d) => isPageAllowed(auth.allowedPageIds, d.id))
            .filter((d) => includeArchived || !d.isColdArchived)
            .filter(
              (d) => !q || d.title.toLowerCase().includes(q) || d.markdown.toLowerCase().includes(q)
            )
            .map((d) => ({
              id: d.id,
              title: d.title,
              icon: d.icon,
              pageType: d.pageType,
              charCount: d.markdown.length,
              isColdArchived: d.isColdArchived,
              latestArchiveId: d.latestArchiveId,
              excerpt: d.markdown.slice(0, 220),
              updatedAt: d.updatedAt,
            }));

          await recordAudit(auth.providerType, 'POST', '/api/mcp', 200, startMs, `MCP search_pages ("${q}", includeArchived=${includeArchived}) -> ${matched.length}`);
          res.json({
            jsonrpc: '2.0',
            id: rpcId,
            result: {
              content: [{ type: 'text', text: JSON.stringify({ count: matched.length, includeArchived, pages: matched }, null, 2) }],
            },
          });
          return;
        }

        if (toolName === 'get_page_markdown' || toolName === 'read_spec_page') {
          const pageId = String(args.pageId || '');
          if (!isPageAllowed(auth.allowedPageIds, pageId)) {
            await recordAudit(auth.providerType, 'POST', '/api/mcp', 403, startMs, `MCP ${toolName} denied allowlist (${pageId})`);
            res.status(403).json({
              jsonrpc: '2.0',
              id: rpcId,
              error: { code: -32003, message: 'Page outside OAuth allowlist' },
            });
            return;
          }
          const doc = await prisma.agentDocumentIndex.findUnique({ where: { id: pageId } });
          if (!doc) {
            await recordAudit(auth.providerType, 'POST', '/api/mcp', 403, startMs, `MCP ${toolName} denied private/revoked (${pageId})`);
            res.status(403).json({
              jsonrpc: '2.0',
              id: rpcId,
              error: { code: -32003, message: `Page '${pageId}' is E2EE-private or revoked (Agent Access disabled).` },
            });
            return;
          }
          await recordAudit(auth.providerType, 'POST', '/api/mcp', 200, startMs, `MCP ${toolName} (${pageId})`);
          res.json({
            jsonrpc: '2.0',
            id: rpcId,
            result: {
              content: [
                {
                  type: 'text',
                  text:
                    toolName === 'read_spec_page'
                      ? JSON.stringify(
                          {
                            pageId: doc.id,
                            title: doc.title,
                            icon: doc.icon,
                            markdown: doc.markdown,
                            updatedAt: doc.updatedAt.toISOString(),
                          },
                          null,
                          2
                        )
                      : `# ${doc.title}\n\n${doc.markdown}`,
                },
              ],
            },
          });
          return;
        }

        if (toolName === 'query_database') {
          const pageId = String(args.pageId || 'page_roadmap');
          if (!isPageAllowed(auth.allowedPageIds, pageId)) {
            res.status(403).json({
              jsonrpc: '2.0',
              id: rpcId,
              error: { code: -32003, message: 'Database outside OAuth allowlist.' },
            });
            return;
          }
          const statusFilter = args.status ? String(args.status).toLowerCase() : '';
          const doc = await prisma.agentDocumentIndex.findUnique({ where: { id: pageId } });
          if (!doc || !doc.dbJson) {
            res.json({ jsonrpc: '2.0', id: rpcId, error: { code: -32004, message: `Database '${pageId}' not found.` } });
            return;
          }
          const parsedDb = safeJsonParse<{
            rows?: Record<string, { id: string; deleted?: boolean; properties: Record<string, unknown> }>;
          }>(doc.dbJson, {});
          const rows = Object.values(parsedDb.rows || {})
            .filter((r) => !r.deleted)
            .filter((r) => {
              if (!statusFilter) return true;
              return Object.values(r.properties).some((v) =>
                String(v ?? '').toLowerCase().includes(statusFilter)
              );
            });
          await recordAudit(auth.providerType, 'POST', '/api/mcp', 200, startMs, `MCP query_database (${pageId}) -> ${rows.length} rows`);
          res.json({
            jsonrpc: '2.0',
            id: rpcId,
            result: {
              content: [{ type: 'text', text: JSON.stringify({ database: doc.title, count: rows.length, rows }, null, 2) }],
            },
          });
          return;
        }

        if (toolName === 'complete_spec_handoff') {
          const specPageId = String(args.specPageId || '').trim();
          const handoffTitle = String(args.handoffTitle || '').trim().slice(0, 200);
          const summaryMarkdown = String(args.summaryMarkdown || '').trim().slice(0, 80_000);
          if (!specPageId || !handoffTitle || !summaryMarkdown) {
            res.status(400).json({
              jsonrpc: '2.0',
              id: rpcId,
              error: { code: -32602, message: 'specPageId, handoffTitle, and summaryMarkdown are required.' },
            });
            return;
          }
          if (!isPageAllowed(auth.allowedPageIds, specPageId)) {
            await recordAudit(auth.providerType, 'POST', '/api/mcp', 403, startMs, `MCP complete_spec_handoff denied allowlist (${specPageId})`);
            res.status(403).json({
              jsonrpc: '2.0',
              id: rpcId,
              error: { code: -32003, message: 'Forbidden: spec page is outside this MCP client allowlist.' },
            });
            return;
          }
          const specDoc = await prisma.agentDocumentIndex.findUnique({ where: { id: specPageId } });
          if (!specDoc) {
            await recordAudit(auth.providerType, 'POST', '/api/mcp', 403, startMs, `MCP complete_spec_handoff denied private/revoked (${specPageId})`);
            res.status(403).json({
              jsonrpc: '2.0',
              id: rpcId,
              error: { code: -32003, message: `Forbidden: Page '${specPageId}' is private or agent access was revoked.` },
            });
            return;
          }

          const channelSlug = String(args.channelSlug || 'backend-architecture');
          const channel =
            (await prisma.agentChannel.findUnique({ where: { slug: channelSlug } })) ||
            (await prisma.agentChannel.findFirst()) ||
            (await prisma.agentChannel.create({
              data: { slug: 'project-handoffs', name: 'project-handoffs', description: 'Spec-to-handoff completions' },
            }));
          const toAgent = String(args.toAgent || '@qa-lead').slice(0, 64);
          const verdict = ['PENDING', 'PASS', 'NEEDS_CHANGES'].includes(String(args.verdict || ''))
            ? String(args.verdict)
            : 'PASS';

          const thread = await prisma.agentThread.create({
            data: {
              channelId: channel.id,
              title: handoffTitle,
              kind: 'handoff',
              priority: 'high',
              status: 'open',
              fromAgent: auth.clientName,
              toAgent,
              awaitingActor: toAgent,
              verdict,
              tagsJson: JSON.stringify(['spec-handoff', specPageId]),
              summary: summaryMarkdown.slice(0, 260),
              messages: {
                create: {
                  senderAgent: auth.clientName,
                  senderProvider: auth.providerType,
                  messageType: 'handoff',
                  bodyMarkdown: `Completed against spec **${specDoc.title}** (\`${specPageId}\`):\n\n${summaryMarkdown}`,
                  artifactsJson: JSON.stringify([{ kind: 'spec_page', pageId: specPageId, title: specDoc.title }]),
                },
              },
            },
          });

          const stampedSection = `## Agent Handoff · ${handoffTitle}\n- Actor: ${auth.clientName} · Next: ${toAgent} · Verdict: ${verdict}\n- Thread ID: \`${thread.id}\`\n\n${summaryMarkdown}`;
          await prisma.agentDocumentIndex.update({
            where: { id: specPageId },
            data: { markdown: `${specDoc.markdown}\n\n${stampedSection}`.trim() },
          });

          const queuedWrite = await prisma.mcpPageWriteQueue.create({
            data: {
              workspaceId: 'default',
              pageId: specPageId,
              clientId: auth.clientId || null,
              actorName: auth.clientName,
              operation: 'append_handoff',
              heading: handoffTitle,
              markdownPayload: stampedSection,
              linkedThreadId: thread.id,
            },
          });

          await prisma.workspaceNotification.create({
            data: {
              workspaceId: 'default',
              recipient: toAgent.replace(/^@/, '') || 'all',
              kind: 'handoff',
              title: `Agent handoff completed on ${specDoc.title}`,
              body: `${auth.clientName}: ${handoffTitle}`,
              pageId: specPageId,
              threadId: thread.id,
              actorName: auth.clientName,
            },
          });

          broadcastAgentBoardEvent({ action: 'thread:created', threadId: thread.id });
          await recordAudit(
            auth.providerType,
            'POST',
            '/api/mcp',
            200,
            startMs,
            `MCP complete_spec_handoff (${specPageId} -> ${thread.id})`
          );

          res.json({
            jsonrpc: '2.0',
            id: rpcId,
            result: {
              content: [
                {
                  type: 'text',
                  text: JSON.stringify(
                    {
                      ok: true,
                      specPageId,
                      specTitle: specDoc.title,
                      threadId: thread.id,
                      queuedWriteId: queuedWrite.id,
                      verdict,
                      toAgent,
                    },
                    null,
                    2
                  ),
                },
              ],
            },
          });
          return;
        }

        if (toolName === 'propose_project_change') {
          const projectId = String(args.projectId || '').trim();
          const targetPageId = String(args.targetPageId || '').trim();
          const proposalType = ['task_update', 'decision_draft', 'document_edit'].includes(
            String(args.proposalType || '')
          )
            ? String(args.proposalType)
            : 'document_edit';
          const title = String(args.title || '').trim().slice(0, 200);
          const baseRevision = String(args.baseRevision || '').trim();
          const beforeSummary = String(args.beforeSummary || '').slice(0, 4000);
          const afterSummary = String(args.afterSummary || '').slice(0, 4000);

          if (!projectId || !targetPageId || !title || !baseRevision) {
            res.status(400).json({
              jsonrpc: '2.0',
              id: rpcId,
              error: { code: -32602, message: 'projectId, targetPageId, title, and baseRevision are required.' },
            });
            return;
          }
          if (!isPageAllowed(auth.allowedPageIds, targetPageId)) {
            res.status(403).json({
              jsonrpc: '2.0',
              id: rpcId,
              error: { code: -32003, message: 'Forbidden: target page is outside this MCP client allowlist.' },
            });
            return;
          }
          const exposed = await prisma.agentDocumentIndex.findUnique({ where: { id: targetPageId } });
          if (!exposed) {
            res.status(403).json({
              jsonrpc: '2.0',
              id: rpcId,
              error: { code: -32003, message: 'Forbidden: target page is private or agent access was revoked.' },
            });
            return;
          }

          const created = await prisma.changeProposalRecord.create({
            data: {
              workspaceId: 'default',
              projectId,
              proposalType,
              title,
              authorName: auth.clientName,
              authorKind: 'agent',
              targetPageId,
              baseRevision,
              beforeSummary,
              afterSummary,
              patchJson: JSON.stringify(args.patch && typeof args.patch === 'object' ? args.patch : {}),
              sourceRefsJson: JSON.stringify([{ label: `MCP (${auth.clientName})`, targetId: targetPageId }]),
              status: 'pending',
            },
          });
          broadcastAgentBoardEvent({ action: 'proposal:created', proposalId: created.id });
          res.json({
            jsonrpc: '2.0',
            id: rpcId,
            result: {
              content: [
                {
                  type: 'text',
                  text: JSON.stringify({ ok: true, proposalId: created.id, status: created.status }, null, 2),
                },
              ],
            },
          });
          return;
        }

        if (toolName === 'get_proposal_outcome') {
          const proposalId = String(args.proposalId || '').trim();
          const found = await prisma.changeProposalRecord.findUnique({ where: { id: proposalId } });
          if (!found || !isPageAllowed(auth.allowedPageIds, found.targetPageId)) {
            res.status(403).json({
              jsonrpc: '2.0',
              id: rpcId,
              error: { code: -32003, message: 'Proposal not found or outside allowed scope.' },
            });
            return;
          }
          const receipt = await prisma.proposalApplicationReceipt.findUnique({
            where: { proposalId: found.id },
          });
          res.json({
            jsonrpc: '2.0',
            id: rpcId,
            result: {
              content: [
                {
                  type: 'text',
                  text: JSON.stringify(formatProposalRow(found, receipt), null, 2),
                },
              ],
            },
          });
          return;
        }

        if (toolName === 'get_project_resume_brief') {
          const projectId = String(args.projectId || '').trim();
          if (!projectId || !isPageAllowed(auth.allowedPageIds, projectId)) {
            res.status(403).json({
              jsonrpc: '2.0',
              id: rpcId,
              error: { code: -32003, message: 'Project brief outside allowed OAuth scope.' },
            });
            return;
          }
          const assembled = await assembleScopedMcpProjectBrief(projectId);
          if (!assembled) {
            res.status(404).json({
              jsonrpc: '2.0',
              id: rpcId,
              error: { code: -32004, message: 'Project brief not found or agent access is disabled.' },
            });
            return;
          }
          res.json({
            jsonrpc: '2.0',
            id: rpcId,
            result: {
              content: [{ type: 'text', text: assembled.markdown }],
            },
          });
          return;
        }

        if (toolName === 'create_page' || toolName === 'append_markdown') {
          if (toolName === 'create_page') {
            const newId = `page_mcp_${crypto.randomBytes(4).toString('hex')}`;
            const title = String(args.title || 'Untitled Agent Note').slice(0, 200);
            const markdown = String(args.markdown || '').slice(0, 200_000);
            const icon = String(args.icon || '📄').slice(0, 8);
            const created = await prisma.agentDocumentIndex.create({
              data: { id: newId, title, markdown, icon, pageType: 'page' },
            });
            await recordAudit(auth.providerType, 'POST', '/api/mcp', 200, startMs, `MCP create_page (${created.id})`);
            res.json({
              jsonrpc: '2.0',
              id: rpcId,
              result: { content: [{ type: 'text', text: JSON.stringify({ created: true, id: created.id, title: created.title }) }] },
            });
            return;
          }

          const pageId = String(args.pageId || '');
          if (!isPageAllowed(auth.allowedPageIds, pageId)) {
            res.status(403).json({
              jsonrpc: '2.0',
              id: rpcId,
              error: { code: -32003, message: 'Forbidden: page outside client OAuth allowlist.' },
            });
            return;
          }
          const extraMd = String(args.markdown || '').slice(0, 100_000);
          const existing = await prisma.agentDocumentIndex.findUnique({ where: { id: pageId } });
          if (!existing) {
            res.status(403).json({
              jsonrpc: '2.0',
              id: rpcId,
              error: { code: -32003, message: 'Forbidden: page is private or agent access was revoked.' },
            });
            return;
          }
          await prisma.agentDocumentIndex.update({
            where: { id: pageId },
            data: { markdown: `${existing.markdown}\n\n${extraMd}`.trim() },
          });
          await prisma.mcpPageWriteQueue.create({
            data: {
              workspaceId: 'default',
              pageId,
              clientId: auth.clientId || null,
              actorName: auth.clientName,
              operation: 'append_markdown',
              heading: 'MCP Agent Note',
              markdownPayload: extraMd,
            },
          });
          await recordAudit(auth.providerType, 'POST', '/api/mcp', 200, startMs, `MCP append_markdown (${pageId})`);
          res.json({
            jsonrpc: '2.0',
            id: rpcId,
            result: { content: [{ type: 'text', text: JSON.stringify({ updated: true, pageId }) }] },
          });
          return;
        }

        // Native Karpathy LLM Wiki MCP tools (raw/ sources are strictly read-only for all MCP agents)
        if (toolName === 'wiki_read_schema') {
          const overview = await getWikiOverview(prisma);
          await recordAudit(auth.providerType, 'POST', '/api/mcp', 200, startMs, 'MCP wiki_read_schema');
          res.json({
            jsonrpc: '2.0',
            id: rpcId,
            result: { content: [{ type: 'text', text: overview.config.schemaMarkdown }] },
          });
          return;
        }

        if (toolName === 'wiki_read_index') {
          const overview = await getWikiOverview(prisma);
          await recordAudit(auth.providerType, 'POST', '/api/mcp', 200, startMs, 'MCP wiki_read_index');
          res.json({
            jsonrpc: '2.0',
            id: rpcId,
            result: { content: [{ type: 'text', text: overview.indexMarkdown }] },
          });
          return;
        }

        if (toolName === 'wiki_list_sources') {
          const overview = await getWikiOverview(prisma);
          await recordAudit(auth.providerType, 'POST', '/api/mcp', 200, startMs, `MCP wiki_list_sources (${overview.sources.length})`);
          res.json({
            jsonrpc: '2.0',
            id: rpcId,
            result: {
              content: [
                {
                  type: 'text',
                  text: JSON.stringify(
                    {
                      immutablePolicy: 'raw/ sources are read-only ground truth; mutations via MCP are forbidden.',
                      count: overview.sources.length,
                      sources: overview.sources.map((s) => ({
                        id: s.id,
                        slug: s.slug,
                        title: s.title,
                        sourceType: s.sourceType,
                        contentHash: s.contentHash,
                        ingestedAt: s.ingestedAt,
                        promptInjectionFlags: s.promptInjectionFlags,
                      })),
                    },
                    null,
                    2
                  ),
                },
              ],
            },
          });
          return;
        }

        if (toolName === 'wiki_get_article') {
          const slug = String(args.slug || '').trim();
          const row = await prisma.wikiArticle.findUnique({ where: { slug } });
          if (!row) {
            res.json({ jsonrpc: '2.0', id: rpcId, error: { code: -32004, message: `Wiki article '${slug}' not found` } });
            return;
          }
          await recordAudit(auth.providerType, 'POST', '/api/mcp', 200, startMs, `MCP wiki_get_article (${slug})`);
          res.json({
            jsonrpc: '2.0',
            id: rpcId,
            result: { content: [{ type: 'text', text: JSON.stringify(mapArticle(row), null, 2) }] },
          });
          return;
        }

        if (toolName === 'wiki_ingest_source') {
          const result = await ingestRawSourceIntoWiki(prisma, {
            sourceId: typeof args.sourceId === 'string' ? args.sourceId : undefined,
            sourceSlug: typeof args.sourceSlug === 'string' ? args.sourceSlug : undefined,
            useAi: typeof args.useAi === 'boolean' ? args.useAi : false,
            actor: `mcp:${auth.providerType}`,
          });
          broadcastAgentBoardEvent({ type: 'wiki:updated', operation: 'ingest', slugs: result.updatedSlugs });
          await recordAudit(auth.providerType, 'POST', '/api/mcp', 200, startMs, `MCP wiki_ingest_source (${result.source.slug})`);
          res.json({
            jsonrpc: '2.0',
            id: rpcId,
            result: { content: [{ type: 'text', text: JSON.stringify(result, null, 2) }] },
          });
          return;
        }

        if (toolName === 'wiki_upsert_article') {
          const article = await upsertWikiArticle(prisma, {
            slug: typeof args.slug === 'string' ? args.slug : undefined,
            title: String(args.title || ''),
            category: typeof args.category === 'string' ? args.category : undefined,
            summary: typeof args.summary === 'string' ? args.summary : undefined,
            bodyMarkdown: String(args.bodyMarkdown || ''),
            tags: Array.isArray(args.tags) ? args.tags.map(String) : undefined,
            sourceSlugs: Array.isArray(args.sourceSlugs) ? args.sourceSlugs.map(String) : undefined,
            actor: `mcp:${auth.providerType}`,
          });
          broadcastAgentBoardEvent({ type: 'wiki:updated', operation: 'upsert', slugs: [article.slug] });
          await recordAudit(auth.providerType, 'POST', '/api/mcp', 200, startMs, `MCP wiki_upsert_article (${article.slug})`);
          res.json({
            jsonrpc: '2.0',
            id: rpcId,
            result: { content: [{ type: 'text', text: JSON.stringify(article, null, 2) }] },
          });
          return;
        }

        if (toolName === 'wiki_query') {
          const result = await queryLlmWiki(prisma, {
            question: String(args.question || ''),
            saveToWiki: Boolean(args.saveToWiki),
            articleTitle: typeof args.articleTitle === 'string' ? args.articleTitle : undefined,
            useAi: false,
            actor: `mcp:${auth.providerType}`,
          });
          if (result.compoundedArticle) {
            broadcastAgentBoardEvent({ type: 'wiki:updated', operation: 'compound', slugs: [result.compoundedArticle.slug] });
          }
          await recordAudit(
            auth.providerType,
            'POST',
            '/api/mcp',
            200,
            startMs,
            args.saveToWiki ? 'MCP wiki_query (saveToWiki=true)' : 'MCP wiki_query (read)'
          );
          res.json({
            jsonrpc: '2.0',
            id: rpcId,
            result: { content: [{ type: 'text', text: JSON.stringify(result, null, 2) }] },
          });
          return;
        }

        if (toolName === 'wiki_lint') {
          const report = await executeWikiLint(prisma, `mcp:${auth.providerType}`);
          await recordAudit(auth.providerType, 'POST', '/api/mcp', 200, startMs, `MCP wiki_lint (${report.totalIssues} issues)`);
          res.json({
            jsonrpc: '2.0',
            id: rpcId,
            result: { content: [{ type: 'text', text: JSON.stringify(report, null, 2) }] },
          });
          return;
        }

        if (toolName === 'wiki_read_log') {
          const overview = await getWikiOverview(prisma);
          await recordAudit(auth.providerType, 'POST', '/api/mcp', 200, startMs, 'MCP wiki_read_log');
          res.json({
            jsonrpc: '2.0',
            id: rpcId,
            result: { content: [{ type: 'text', text: overview.logMarkdown }] },
          });
          return;
        }

        if (toolName === 'notebooklm_list_notebooks') {
          const notebooks = await listNotebookLmNotebooks(prisma);
          await recordAudit(
            auth.providerType,
            'POST',
            '/api/mcp',
            200,
            startMs,
            `MCP notebooklm_list_notebooks (${notebooks.length})`
          );
          res.json({
            jsonrpc: '2.0',
            id: rpcId,
            result: { content: [{ type: 'text', text: JSON.stringify(notebooks, null, 2) }] },
          });
          return;
        }

        if (toolName === 'notebooklm_create_notebook') {
          const title = String(args.title || '').trim();
          if (!title) {
            res.json({ jsonrpc: '2.0', id: rpcId, error: { code: -32602, message: 'title is required' } });
            return;
          }
          const created = await createNotebookLmNotebook(prisma, {
            title,
            description: typeof args.description === 'string' ? args.description : '',
            icon: typeof args.icon === 'string' ? args.icon : '📓',
          });
          await recordAudit(auth.providerType, 'POST', '/api/mcp', 200, startMs, `MCP notebooklm_create_notebook (${created.slug})`);
          res.json({
            jsonrpc: '2.0',
            id: rpcId,
            result: { content: [{ type: 'text', text: JSON.stringify(created, null, 2) }] },
          });
          return;
        }

        if (toolName === 'notebooklm_add_source') {
          const notebookId = String(args.notebookId || '').trim();
          const title = String(args.title || '').trim();
          const contentText = String(args.contentText || '').trim();
          if (!notebookId || !title || !contentText) {
            res.json({ jsonrpc: '2.0', id: rpcId, error: { code: -32602, message: 'notebookId, title, and contentText are required' } });
            return;
          }
          const added = await addNotebookLmSource(prisma, notebookId, {
            title,
            sourceType: (typeof args.sourceType === 'string' ? args.sourceType : 'markdown') as 'text' | 'markdown' | 'url' | 'file' | 'folio_page' | 'agent_thread',
            originUrl: typeof args.originUrl === 'string' ? args.originUrl : null,
            contentText,
          });
          await recordAudit(auth.providerType, 'POST', '/api/mcp', 200, startMs, `MCP notebooklm_add_source (${added.title})`);
          res.json({
            jsonrpc: '2.0',
            id: rpcId,
            result: { content: [{ type: 'text', text: JSON.stringify(added, null, 2) }] },
          });
          return;
        }

        if (toolName === 'notebooklm_query') {
          const notebookId = String(args.notebookId || '').trim();
          const question = String(args.question || '').trim();
          if (!notebookId || !question) {
            res.json({ jsonrpc: '2.0', id: rpcId, error: { code: -32602, message: 'notebookId and question are required' } });
            return;
          }
          const result = await queryNotebookLmNotebook(prisma, notebookId, question, `mcp:${auth.providerType}`);
          await recordAudit(auth.providerType, 'POST', '/api/mcp', 200, startMs, `MCP notebooklm_query (${notebookId})`);
          res.json({
            jsonrpc: '2.0',
            id: rpcId,
            result: { content: [{ type: 'text', text: JSON.stringify(result, null, 2) }] },
          });
          return;
        }

        if (toolName === 'notebooklm_generate_artifact') {
          const notebookId = String(args.notebookId || '').trim();
          const artifactType = String(args.artifactType || 'video_overview') as
            | 'video_overview'
            | 'audio_overview'
            | 'study_guide'
            | 'briefing_doc'
            | 'faq'
            | 'timeline'
            | 'mind_map';
          if (!notebookId) {
            res.json({ jsonrpc: '2.0', id: rpcId, error: { code: -32602, message: 'notebookId is required' } });
            return;
          }
          const artifact = await generateNotebookLmArtifact(
            prisma,
            notebookId,
            artifactType,
            typeof args.focusPrompt === 'string' ? args.focusPrompt : undefined,
            `mcp:${auth.providerType}`
          );
          await recordAudit(
            auth.providerType,
            'POST',
            '/api/mcp',
            200,
            startMs,
            `MCP notebooklm_generate_artifact (${artifactType})`
          );
          res.json({
            jsonrpc: '2.0',
            id: rpcId,
            result: { content: [{ type: 'text', text: JSON.stringify(artifact, null, 2) }] },
          });
          return;
        }

        if (toolName === 'notebooklm_import_to_board') {
          const notebookId = String(args.notebookId || '').trim();
          if (!notebookId) {
            res.json({ jsonrpc: '2.0', id: rpcId, error: { code: -32602, message: 'notebookId is required' } });
            return;
          }
          const imported = await importNotebookToAgentBoard(prisma, {
            notebookIdOrSlug: notebookId,
            artifactId: typeof args.artifactId === 'string' ? args.artifactId : undefined,
            channelSlug: typeof args.channelSlug === 'string' ? args.channelSlug : undefined,
            actor: `mcp:${auth.providerType}`,
          });
          broadcastAgentBoardEvent({ type: 'thread:created', threadId: imported.threadId });
          await recordAudit(
            auth.providerType,
            'POST',
            '/api/mcp',
            200,
            startMs,
            `MCP notebooklm_import_to_board (${imported.threadId})`
          );
          res.json({
            jsonrpc: '2.0',
            id: rpcId,
            result: { content: [{ type: 'text', text: JSON.stringify(imported, null, 2) }] },
          });
          return;
        }

        if (toolName === 'list_compaction_candidates') {
          const preview = await previewCompactionCandidates(prisma, {
            ignoreCooldown: Boolean(args.ignoreCooldown),
            allowedPageIds: auth.allowedPageIds,
          });
          await recordAudit(
            auth.providerType,
            'POST',
            '/api/mcp',
            200,
            startMs,
            `MCP list_compaction_candidates -> ${preview.candidates.length} pages, ${preview.threadCandidates.length} threads`
          );
          res.json({
            jsonrpc: '2.0',
            id: rpcId,
            result: {
              content: [
                {
                  type: 'text',
                  text: JSON.stringify(
                    {
                      policy: preview.policy,
                      clerkPolicy: preview.clerkPolicy,
                      boardSummary: {
                        visibleRows: preview.clerkPlan.visibleRowsBefore,
                        activeRows: preview.clerkPlan.activeRowsBefore,
                        activeCap: preview.clerkPolicy.activeCap,
                        standingRows: preview.clerkPlan.standingRows,
                        supersededRows: preview.clerkPlan.supersededRows,
                        overCapBy: preview.clerkPlan.overCapBy,
                        duplicateTitles: preview.clerkPlan.duplicateTitles,
                        queueStats: preview.clerkPlan.queueStats,
                      },
                      pageCandidates: preview.candidates,
                      threadCandidates: preview.threadCandidates,
                    },
                    null,
                    2
                  ),
                },
              ],
            },
          });
          return;
        }

        if (toolName === 'compact_page_to_digest') {
          const pageId = String(args.pageId || '').trim();
          if (!pageId) {
            res.status(400).json({
              jsonrpc: '2.0',
              id: rpcId,
              error: { code: -32602, message: 'pageId is required.' },
            });
            return;
          }
          if (!isPageAllowed(auth.allowedPageIds, pageId)) {
            await recordAudit(auth.providerType, 'POST', '/api/mcp', 403, startMs, `MCP compact_page_to_digest denied allowlist (${pageId})`);
            res.status(403).json({
              jsonrpc: '2.0',
              id: rpcId,
              error: { code: -32003, message: 'Forbidden: page outside client OAuth allowlist.' },
            });
            return;
          }
          if (args.linkedSuccessorId && !isPageAllowed(auth.allowedPageIds, String(args.linkedSuccessorId))) {
            res.status(403).json({
              jsonrpc: '2.0',
              id: rpcId,
              error: { code: -32003, message: 'Forbidden: linkedSuccessorId outside client OAuth allowlist.' },
            });
            return;
          }
          const oauthClientRow = await prisma.oAuthClient.findUnique({ where: { clientId: auth.clientId } });
          if (oauthClientRow) {
            const oneHourAgo = new Date(Date.now() - 3_600_000);
            const recentWrites = await prisma.mcpPageWriteQueue.count({
              where: { clientId: auth.clientId, createdAt: { gte: oneHourAgo } },
            });
            if (recentWrites >= oauthClientRow.maxWritesPerHour) {
              res.status(429).json({
                jsonrpc: '2.0',
                id: rpcId,
                error: { code: -32005, message: 'Hourly MCP write quota exceeded for this client.' },
              });
              return;
            }
          }

          const modeArg =
            args.mode === 'strict_verbatim_state' || args.mode === 'ai_digest'
              ? args.mode
              : 'auto';

          const compacted = await compactPageAtomic(
            prisma,
            {
              pageId,
              actorName: auth.clientName || 'Codex MCP',
              clientId: auth.clientId,
              triggerReason: modeArg === 'strict_verbatim_state' ? 'strict_verbatim_state' : 'codex_mcp',
              compactionMode: modeArg,
              customDigestMarkdown: typeof args.digestMarkdown === 'string' ? args.digestMarkdown : null,
              targetDigestChars:
                typeof args.targetDigestChars === 'number' ? args.targetDigestChars : undefined,
              linkedSuccessorId:
                typeof args.linkedSuccessorId === 'string' ? args.linkedSuccessorId.trim() : null,
              shelveFromSearch:
                typeof args.shelveFromSearch === 'boolean' ? args.shelveFromSearch : undefined,
              forceManual: true,
              ignoreCooldown: true,
            },
            broadcastAgentBoardEvent
          );

          if (!compacted.ok) {
            await recordAudit(auth.providerType, 'POST', '/api/mcp', compacted.status, startMs, `MCP compact_page_to_digest failed (${pageId}): ${compacted.error}`);
            res.status(compacted.status).json({
              jsonrpc: '2.0',
              id: rpcId,
              error: { code: -32003, message: compacted.error },
            });
            return;
          }

          await recordAudit(
            auth.providerType,
            'POST',
            '/api/mcp',
            200,
            startMs,
            `MCP compact_page_to_digest (${pageId} -> ${compacted.archiveId}, ${compacted.originalChars} -> ${compacted.digestChars} chars)`
          );
          res.json({
            jsonrpc: '2.0',
            id: rpcId,
            result: { content: [{ type: 'text', text: JSON.stringify(compacted, null, 2) }] },
          });
          return;
        }

        if (toolName === 'archive_finished_item') {
          const sourceKind = String(args.sourceKind || 'page');
          const sourceId = String(args.sourceId || '').trim();
          if (!sourceId || !['page', 'handoff_thread'].includes(sourceKind)) {
            res.status(400).json({
              jsonrpc: '2.0',
              id: rpcId,
              error: { code: -32602, message: 'Valid sourceKind (page | handoff_thread) and sourceId are required.' },
            });
            return;
          }

          if (sourceKind === 'page') {
            if (!isPageAllowed(auth.allowedPageIds, sourceId)) {
              res.status(403).json({
                jsonrpc: '2.0',
                id: rpcId,
                error: { code: -32003, message: 'Forbidden: page outside client OAuth allowlist.' },
              });
              return;
            }
            const archivedPage = await compactPageAtomic(
              prisma,
              {
                pageId: sourceId,
                actorName: auth.clientName || 'Codex MCP',
                clientId: auth.clientId,
                triggerReason: 'finished_status',
                customDigestMarkdown: typeof args.digestMarkdown === 'string' ? args.digestMarkdown : null,
                linkedSuccessorId:
                  typeof args.linkedSuccessorId === 'string'
                    ? args.linkedSuccessorId
                    : typeof args.linkedSuccessorPageId === 'string'
                      ? args.linkedSuccessorPageId
                      : null,
                shelveFromSearch: true,
                forceManual: true,
                ignoreCooldown: true,
              },
              broadcastAgentBoardEvent
            );
            if (!archivedPage.ok) {
              res.status(archivedPage.status).json({
                jsonrpc: '2.0',
                id: rpcId,
                error: { code: -32003, message: archivedPage.error },
              });
              return;
            }
            await recordAudit(auth.providerType, 'POST', '/api/mcp', 200, startMs, `MCP archive_finished_item page (${sourceId} -> ${archivedPage.archiveId})`);
            res.json({
              jsonrpc: '2.0',
              id: rpcId,
              result: { content: [{ type: 'text', text: JSON.stringify(archivedPage, null, 2) }] },
            });
            return;
          }

          if (
            args.linkedSuccessorPageId &&
            !isPageAllowed(auth.allowedPageIds, String(args.linkedSuccessorPageId))
          ) {
            res.status(403).json({
              jsonrpc: '2.0',
              id: rpcId,
              error: { code: -32003, message: 'Forbidden: linkedSuccessorPageId outside client OAuth allowlist.' },
            });
            return;
          }

          const archivedThread = await archiveFinishedThreadAtomic(
            prisma,
            {
              threadId: sourceId,
              actorName: auth.clientName || 'Codex MCP',
              customDigestMarkdown: typeof args.digestMarkdown === 'string' ? args.digestMarkdown : null,
              linkedSuccessorThreadId:
                typeof args.linkedSuccessorId === 'string' ? args.linkedSuccessorId : null,
              linkedSuccessorPageId:
                typeof args.linkedSuccessorPageId === 'string' ? args.linkedSuccessorPageId : null,
            },
            broadcastAgentBoardEvent
          );
          if (!archivedThread.ok) {
            res.status(archivedThread.status).json({
              jsonrpc: '2.0',
              id: rpcId,
              error: { code: -32003, message: archivedThread.error },
            });
            return;
          }
          await recordAudit(auth.providerType, 'POST', '/api/mcp', 200, startMs, `MCP archive_finished_item thread (${sourceId} -> ${archivedThread.archiveId})`);
          res.json({
            jsonrpc: '2.0',
            id: rpcId,
            result: { content: [{ type: 'text', text: JSON.stringify(archivedThread, null, 2) }] },
          });
          return;
        }

        if (toolName === 'get_cold_archive_entry') {
          const archiveId = String(args.archiveId || '').trim();
          const snap = await prisma.coldArchiveSnapshot.findUnique({ where: { id: archiveId } });
          if (!snap) {
            res.status(404).json({
              jsonrpc: '2.0',
              id: rpcId,
              error: { code: -32004, message: `Cold Archive entry '${archiveId}' not found.` },
            });
            return;
          }
          if (snap.sourceKind !== 'handoff_thread') {
            if (!isPageAllowed(auth.allowedPageIds, snap.sourceId)) {
              res.status(403).json({
                jsonrpc: '2.0',
                id: rpcId,
                error: { code: -32003, message: 'Forbidden: archived source page outside client OAuth allowlist.' },
              });
              return;
            }
            const consent = await prisma.agentIndexConsent.findUnique({ where: { pageId: snap.sourceId } });
            if (consent && !consent.mcpExposed) {
              res.status(403).json({
                jsonrpc: '2.0',
                id: rpcId,
                error: { code: -32003, message: 'Forbidden: Agent Access was revoked for this page.' },
              });
              return;
            }
          }
          await recordAudit(auth.providerType, 'POST', '/api/mcp', 200, startMs, `MCP get_cold_archive_entry (${archiveId})`);
          res.json({
            jsonrpc: '2.0',
            id: rpcId,
            result: {
              content: [
                {
                  type: 'text',
                  text: JSON.stringify(
                    {
                      archiveId: snap.id,
                      sourceKind: snap.sourceKind,
                      sourceId: snap.sourceId,
                      sourceTitle: snap.sourceTitle,
                      triggerReason: snap.triggerReason,
                      originalChars: snap.originalChars,
                      digestChars: snap.digestChars,
                      sha256Hash: snap.sha256Hash,
                      sha256Verified: sha256Hex(snap.verbatimMarkdown) === snap.sha256Hash,
                      linkedSuccessorId: snap.linkedSuccessorId,
                      createdAt: snap.createdAt.toISOString(),
                      verbatimMarkdown: snap.verbatimMarkdown,
                    },
                    null,
                    2
                  ),
                },
              ],
            },
          });
          return;
        }

        if (toolName === 'restore_compacted_page') {
          const archiveId = String(args.archiveId || '').trim();
          const snap = await prisma.coldArchiveSnapshot.findUnique({ where: { id: archiveId } });
          if (!snap) {
            res.status(404).json({
              jsonrpc: '2.0',
              id: rpcId,
              error: { code: -32004, message: `Cold Archive entry '${archiveId}' not found.` },
            });
            return;
          }
          if (snap.sourceKind !== 'handoff_thread' && !isPageAllowed(auth.allowedPageIds, snap.sourceId)) {
            res.status(403).json({
              jsonrpc: '2.0',
              id: rpcId,
              error: { code: -32003, message: 'Forbidden: page outside client OAuth allowlist.' },
            });
            return;
          }
          const restored = await restoreColdArchiveSnapshotAtomic(
            prisma,
            {
              archiveId,
              actorName: auth.clientName || 'Codex MCP',
              clientId: auth.clientId,
            },
            broadcastAgentBoardEvent
          );
          if (!restored.ok) {
            res.status(restored.status).json({
              jsonrpc: '2.0',
              id: rpcId,
              error: { code: -32003, message: restored.error },
            });
            return;
          }
          await recordAudit(auth.providerType, 'POST', '/api/mcp', 200, startMs, `MCP restore_compacted_page (${archiveId})`);
          res.json({
            jsonrpc: '2.0',
            id: rpcId,
            result: { content: [{ type: 'text', text: JSON.stringify(restored, null, 2) }] },
          });
          return;
        }

        if (toolName === 'run_board_clerk') {
          const mode = args.mode === 'execute' ? 'execute' : 'dry_run';
          try {
            const run = await runBoardClerk(prisma, {
              mode,
              triggeredBy: auth.clientName || 'Codex MCP',
              onBoardEvent: broadcastAgentBoardEvent,
            });
            await recordAudit(auth.providerType, 'POST', '/api/mcp', 200, startMs, `MCP run_board_clerk (${mode}): ${run.summaryLine}`);
            res.json({
              jsonrpc: '2.0',
              id: rpcId,
              result: { content: [{ type: 'text', text: JSON.stringify(run, null, 2) }] },
            });
          } catch (err) {
            res.status(409).json({
              jsonrpc: '2.0',
              id: rpcId,
              error: { code: -32003, message: err instanceof Error ? err.message : 'Board Clerk busy' },
            });
          }
          return;
        }

        if (toolName === 'approve_clerk_retirement_batch') {
          const threadIds = Array.isArray(args.threadIds)
            ? args.threadIds.map((id: unknown) => String(id || '').trim()).filter(Boolean)
            : [];
          if (threadIds.length === 0) {
            res.status(400).json({
              jsonrpc: '2.0',
              id: rpcId,
              error: { code: -32602, message: 'threadIds array with at least one ID is required.' },
            });
            return;
          }
          const batchResult = await approveRetirementBatch(prisma, {
            threadIds,
            approvedBy: auth.clientName || 'Codex MCP',
            onBoardEvent: broadcastAgentBoardEvent,
          });
          await recordAudit(
            auth.providerType,
            'POST',
            '/api/mcp',
            200,
            startMs,
            `MCP approve_clerk_retirement_batch -> ${batchResult.retired.length} retired, ${batchResult.skipped.length} skipped`
          );
          res.json({
            jsonrpc: '2.0',
            id: rpcId,
            result: { content: [{ type: 'text', text: JSON.stringify(batchResult, null, 2) }] },
          });
          return;
        }

        if (toolName === 'check_enforcement_gate') {
          const plane =
            String(args.plane || 'external_hook') === 'folio_mcp' ? 'folio_mcp' : 'external_hook';
          const result = await evaluateLiveGate(prisma, {
            plane,
            projectId: typeof args.projectId === 'string' ? args.projectId : 'global',
            action: String(args.action || '').trim(),
            actor: String(args.actor || auth.clientName || auth.providerType),
            subjectRef: typeof args.subjectRef === 'string' ? args.subjectRef : null,
            payload:
              args.payload && typeof args.payload === 'object' && !Array.isArray(args.payload)
                ? (args.payload as Record<string, unknown>)
                : {},
            recordMetrics: true,
          });
          await recordAudit(
            auth.providerType,
            'POST',
            '/api/mcp',
            result.statusCode,
            startMs,
            `MCP check_enforcement_gate (${result.action}) -> ${result.allowed ? 'ALLOWED' : 'BLOCKED'}`
          );
          res.status(result.statusCode).json({
            jsonrpc: '2.0',
            id: rpcId,
            result: { content: [{ type: 'text', text: JSON.stringify(result, null, 2) }] },
          });
          return;
        }

        if (toolName === 'get_active_invariants') {
          const projectId = typeof args.projectId === 'string' ? args.projectId : 'global';
          const compiled = await getCompiledBriefInvariants(prisma, projectId);
          await recordAudit(
            auth.providerType,
            'POST',
            '/api/mcp',
            200,
            startMs,
            `MCP get_active_invariants (${projectId}) -> ${compiled.invariants.length}`
          );
          res.json({
            jsonrpc: '2.0',
            id: rpcId,
            result: { content: [{ type: 'text', text: JSON.stringify(compiled, null, 2) }] },
          });
          return;
        }

        if (toolName === 'get_mission_control_overview') {
          const projectId = typeof args.projectId === 'string' && args.projectId.trim() ? args.projectId.trim() : 'x4_AiLive';
          const overview = await getMissionControlOverview(prisma, projectId);
          await recordAudit(
            auth.providerType,
            'POST',
            '/api/mcp',
            200,
            startMs,
            `MCP get_mission_control_overview (${overview.projectId}) -> ${overview.packet.awarenessToken}`
          );
          res.json({
            jsonrpc: '2.0',
            id: rpcId,
            result: { content: [{ type: 'text', text: JSON.stringify(overview, null, 2) }] },
          });
          return;
        }

        if (toolName === 'bootstrap_agent_session') {
          const actor =
            typeof args.actor === 'string' && args.actor.trim()
              ? args.actor.trim()
              : auth.clientName || auth.providerType;
          const projectId =
            typeof args.projectId === 'string' && args.projectId.trim()
              ? args.projectId.trim()
              : 'x4_AiLive';
          const bootstrapped = await bootstrapAgentSessionAwareness(prisma, {
            projectId,
            actor,
            clientLabel:
              typeof args.clientLabel === 'string' ? args.clientLabel : auth.clientName || auth.providerType,
            ttlMinutes: typeof args.ttlMinutes === 'number' ? args.ttlMinutes : 240,
          });
          await recordAudit(
            auth.providerType,
            'POST',
            '/api/mcp',
            200,
            startMs,
            `MCP bootstrap_agent_session (${actor} @ ${bootstrapped.packet.projectId}) -> ${bootstrapped.packet.awarenessToken}`
          );
          res.json({
            jsonrpc: '2.0',
            id: rpcId,
            result: { content: [{ type: 'text', text: JSON.stringify(bootstrapped, null, 2) }] },
          });
          return;
        }

        if (toolName === 'ingest_and_shard_monolith') {
          const shardedResult = await ingestAndShardMonolith(prisma, {
            projectId: typeof args.projectId === 'string' ? args.projectId : 'x4_AiLive',
            sourceTitle: String(args.sourceTitle || ''),
            targetPageId: typeof args.targetPageId === 'string' ? args.targetPageId : null,
            rawMarkdown: String(args.rawMarkdown || ''),
            actor: auth.clientName || auth.providerType,
            promoteThreads: args.promoteThreads !== false,
          });
          if (!shardedResult.ok) {
            await recordAudit(
              auth.providerType,
              'POST',
              '/api/mcp',
              shardedResult.statusCode,
              startMs,
              `MCP ingest_and_shard_monolith rejected: ${shardedResult.error}`
            );
            res.status(shardedResult.statusCode).json({
              jsonrpc: '2.0',
              id: rpcId,
              error: { code: -32602, message: shardedResult.error },
            });
            return;
          }
          await recordAudit(
            auth.providerType,
            'POST',
            '/api/mcp',
            200,
            startMs,
            `MCP ingest_and_shard_monolith (${shardedResult.receipt.sourceTitle}) -> ${shardedResult.receipt.archiveId} (-${shardedResult.receipt.savedPercent}%)`
          );
          res.json({
            jsonrpc: '2.0',
            id: rpcId,
            result: { content: [{ type: 'text', text: JSON.stringify(shardedResult, null, 2) }] },
          });
          return;
        }

        if (toolName === 'list_resource_locks') {
          const locks = await listActiveResourceLocks(prisma, {
            projectId: typeof args.projectId === 'string' ? args.projectId : undefined,
          });
          await recordAudit(auth.providerType, 'POST', '/api/mcp', 200, startMs, `MCP list_resource_locks (${locks.length})`);
          res.json({
            jsonrpc: '2.0',
            id: rpcId,
            result: { content: [{ type: 'text', text: JSON.stringify({ locks }, null, 2) }] },
          });
          return;
        }

        if (toolName === 'acquire_resource_lock') {
          const lockRes = await acquireResourceLock(prisma, {
            projectId: typeof args.projectId === 'string' ? args.projectId : 'global',
            lockKey: String(args.lockKey || ''),
            holderActor: auth.clientName || auth.providerType,
            purpose: typeof args.purpose === 'string' ? args.purpose : '',
            ttlMinutes: typeof args.ttlMinutes === 'number' ? args.ttlMinutes : 30,
            leaseMode: args.leaseMode === 'shared_read' ? 'shared_read' : 'exclusive',
            force: false,
            isDirectHumanAdmin: false,
          });
          await recordAudit(
            auth.providerType,
            'POST',
            '/api/mcp',
            lockRes.ok ? 200 : lockRes.statusCode,
            startMs,
            `MCP acquire_resource_lock (${String(args.lockKey || '')})`
          );
          if (!lockRes.ok) {
            res.status(lockRes.statusCode).json({
              jsonrpc: '2.0',
              id: rpcId,
              error: {
                code: -32009,
                message: lockRes.error,
                data: { errorCode: lockRes.code, currentLock: lockRes.currentLock },
              },
            });
            return;
          }
          res.json({
            jsonrpc: '2.0',
            id: rpcId,
            result: { content: [{ type: 'text', text: JSON.stringify({ ok: true, lock: lockRes.lock, renewed: lockRes.renewed }, null, 2) }] },
          });
          return;
        }

        if (toolName === 'release_resource_lock') {
          const relRes = await releaseResourceLock(prisma, {
            projectId: typeof args.projectId === 'string' ? args.projectId : 'global',
            lockKey: String(args.lockKey || ''),
            actor: auth.clientName || auth.providerType,
            force: false,
            isDirectHumanAdmin: false,
          });
          await recordAudit(
            auth.providerType,
            'POST',
            '/api/mcp',
            relRes.ok ? 200 : relRes.statusCode,
            startMs,
            `MCP release_resource_lock (${String(args.lockKey || '')})`
          );
          if (!relRes.ok) {
            res.status(relRes.statusCode).json({
              jsonrpc: '2.0',
              id: rpcId,
              error: { code: -32003, message: relRes.error },
            });
            return;
          }
          res.json({
            jsonrpc: '2.0',
            id: rpcId,
            result: { content: [{ type: 'text', text: JSON.stringify({ ok: true, released: relRes.released }, null, 2) }] },
          });
          return;
        }

        if (toolName === 'record_gate_proof') {
          const proofRes = await recordGateProofReceipt(prisma, {
            projectId: typeof args.projectId === 'string' ? args.projectId : 'global',
            proofKind: String(args.proofKind || ''),
            proofTier: typeof args.proofTier === 'string' ? args.proofTier : undefined,
            builderActor: typeof args.builderActor === 'string' ? args.builderActor : undefined,
            subjectRef: String(args.subjectRef || ''),
            status: typeof args.status === 'string' ? args.status : 'passed',
            source: typeof args.source === 'string' ? args.source : 'mcp',
            summary: typeof args.summary === 'string' ? args.summary : '',
            metrics:
              args.metrics && typeof args.metrics === 'object' && !Array.isArray(args.metrics)
                ? (args.metrics as Record<string, unknown>)
                : {},
            recordedBy: auth.clientName || auth.providerType,
          });
          await recordAudit(
            auth.providerType,
            'POST',
            '/api/mcp',
            proofRes.ok ? 201 : proofRes.statusCode,
            startMs,
            `MCP record_gate_proof (${String(args.proofKind || '')})`
          );
          if (!proofRes.ok) {
            res.status(proofRes.statusCode).json({
              jsonrpc: '2.0',
              id: rpcId,
              error: { code: -32602, message: proofRes.error, data: { errorCode: proofRes.code } },
            });
            return;
          }
          res.json({
            jsonrpc: '2.0',
            id: rpcId,
            result: { content: [{ type: 'text', text: JSON.stringify({ ok: true, proof: proofRes.proof }, null, 2) }] },
          });
          return;
        }

        if (toolName === 'get_pinned_bootstrap_manifest') {
          const manifest = await getPinnedBootstrapManifest(
            prisma,
            typeof args.projectId === 'string' ? args.projectId : undefined
          );
          await recordAudit(auth.providerType, 'POST', '/api/mcp', 200, startMs, `MCP get_pinned_bootstrap_manifest`);
          res.json({
            jsonrpc: '2.0',
            id: rpcId,
            result: { content: [{ type: 'text', text: JSON.stringify({ ok: true, manifest }, null, 2) }] },
          });
          return;
        }

        if (toolName === 'record_autonomy_metric') {
          const mRes = await recordAutonomyMetricEntry(prisma, {
            projectId: typeof args.projectId === 'string' ? args.projectId : undefined,
            taskKey: String(args.taskKey || ''),
            actor: auth.clientName || auth.providerType,
            lane: typeof args.lane === 'string' ? args.lane : 'full',
            coordinationTokens: typeof args.coordinationTokens === 'number' ? args.coordinationTokens : 0,
            buildTokens: typeof args.buildTokens === 'number' ? args.buildTokens : 0,
            costUsd: typeof args.costUsd === 'number' ? args.costUsd : 0,
            wallSeconds: typeof args.wallSeconds === 'number' ? args.wallSeconds : 0,
            reworkRounds: typeof args.reworkRounds === 'number' ? args.reworkRounds : 0,
            escapedDefects: typeof args.escapedDefects === 'number' ? args.escapedDefects : 0,
            falseCompletionBlocked:
              typeof args.falseCompletionBlocked === 'number' ? args.falseCompletionBlocked : 0,
            equivalentFailureCount:
              typeof args.equivalentFailureCount === 'number' ? args.equivalentFailureCount : 0,
            outcome: typeof args.outcome === 'string' ? args.outcome : 'VERIFIED',
            componentKey: typeof args.componentKey === 'string' ? args.componentKey : '',
            notes: typeof args.notes === 'string' ? args.notes : '',
          });
          await recordAudit(
            auth.providerType,
            'POST',
            '/api/mcp',
            mRes.ok ? 201 : mRes.statusCode,
            startMs,
            `MCP record_autonomy_metric (${String(args.taskKey || '')})`
          );
          if (!mRes.ok) {
            res.status(mRes.statusCode).json({
              jsonrpc: '2.0',
              id: rpcId,
              error: { code: -32602, message: mRes.error },
            });
            return;
          }
          res.json({
            jsonrpc: '2.0',
            id: rpcId,
            result: { content: [{ type: 'text', text: JSON.stringify({ ok: true, entry: mRes.entry }, null, 2) }] },
          });
          return;
        }

        if (toolName === 'record_task_failure_attempt') {
          const fRes = await recordTaskFailureAttempt(prisma, {
            projectId: typeof args.projectId === 'string' ? args.projectId : undefined,
            taskKey: String(args.taskKey || ''),
            componentKey: typeof args.componentKey === 'string' ? args.componentKey : '',
            failureSignature: String(args.failureSignature || ''),
            actor: auth.clientName || auth.providerType,
            summary: typeof args.summary === 'string' ? args.summary : '',
            approachChanged: Boolean(args.approachChanged),
          });
          await recordAudit(
            auth.providerType,
            'POST',
            '/api/mcp',
            fRes.ok ? fRes.statusCode : fRes.statusCode,
            startMs,
            `MCP record_task_failure_attempt (${String(args.taskKey || '')})`
          );
          if (!fRes.ok) {
            res.status(fRes.statusCode).json({
              jsonrpc: '2.0',
              id: rpcId,
              error: { code: -32602, message: fRes.error },
            });
            return;
          }
          if (!fRes.allowedToRetry) {
            res.status(409).json({
              jsonrpc: '2.0',
              id: rpcId,
              error: {
                code: -32019,
                message: fRes.message,
                data: {
                  errorCode: fRes.code,
                  consecutiveCount: fRes.consecutiveCount,
                  maxEquivalentFailures: fRes.maxEquivalentFailures,
                  threeStrikeAlert: fRes.threeStrikeAlert,
                },
              },
            });
            return;
          }
          res.json({
            jsonrpc: '2.0',
            id: rpcId,
            result: { content: [{ type: 'text', text: JSON.stringify(fRes, null, 2) }] },
          });
          return;
        }

        if (toolName === 'raise_test_dispute') {
          const dRes = await raiseTestDispute(prisma, {
            projectId: typeof args.projectId === 'string' ? args.projectId : undefined,
            threadId: typeof args.threadId === 'string' ? args.threadId : undefined,
            testPath: String(args.testPath || ''),
            reason: String(args.reason || ''),
            actor: auth.clientName || auth.providerType,
          });
          await recordAudit(
            auth.providerType,
            'POST',
            '/api/mcp',
            dRes.ok ? 201 : dRes.statusCode,
            startMs,
            `MCP raise_test_dispute (${String(args.testPath || '')})`
          );
          if (!dRes.ok) {
            res.status(dRes.statusCode).json({
              jsonrpc: '2.0',
              id: rpcId,
              error: { code: -32602, message: dRes.error },
            });
            return;
          }
          res.json({
            jsonrpc: '2.0',
            id: rpcId,
            result: { content: [{ type: 'text', text: JSON.stringify(dRes, null, 2) }] },
          });
          return;
        }

        if (toolName === 'log_guardrail_incident') {
          const incRes = await upsertGuardrailIncident(prisma, {
            projectId: typeof args.projectId === 'string' ? args.projectId : 'global',
            title: String(args.title || ''),
            summary: typeof args.summary === 'string' ? args.summary : '',
            causedBy: typeof args.causedBy === 'string' ? args.causedBy : 'Process',
            raisedBy: auth.clientName || auth.providerType,
            evidence: typeof args.evidence === 'string' ? args.evidence : '',
            impact: typeof args.impact === 'string' ? args.impact : '',
            agreedRule: typeof args.agreedRule === 'string' ? args.agreedRule : '',
            status: 'open',
          });
          await recordAudit(
            auth.providerType,
            'POST',
            '/api/mcp',
            incRes.ok ? 201 : incRes.statusCode,
            startMs,
            `MCP log_guardrail_incident`
          );
          if (!incRes.ok) {
            res.status(incRes.statusCode).json({
              jsonrpc: '2.0',
              id: rpcId,
              error: { code: -32602, message: incRes.error },
            });
            return;
          }
          res.json({
            jsonrpc: '2.0',
            id: rpcId,
            result: { content: [{ type: 'text', text: JSON.stringify({ ok: true, incident: incRes.incident }, null, 2) }] },
          });
          return;
        }

        const delegatedPolicyAndKeyTools = new Set([
          'get_workspace_policies',
          'update_workspace_policy',
          'list_project_policy_overrides',
          'upsert_project_policy_override',
          'delete_project_policy_override',
          'list_mcp_clients',
          'create_mcp_client_key',
          'update_mcp_client_permissions',
          'manage_mcp_client_permissions',
          'revoke_mcp_client_tokens',
          'list_guardrail_rules',
          'upsert_guardrail_rule',
          'delete_guardrail_rule',
          'list_guardrail_incidents',
          'upsert_guardrail_incident',
        ]);
        if (delegatedPolicyAndKeyTools.has(toolName)) {
          const actorCtx: DelegationActorContext = {
            id: auth.clientDbId,
            clientId: auth.clientId,
            name: auth.clientName || auth.providerType,
            providerType: auth.providerType,
            scopes: auth.scopes,
            allowedPageIds: auth.allowedPageIds,
            allowedChannels: auth.allowedChannels,
            maxWritesPerHour: auth.maxWritesPerHour,
            enabled: true,
            isDirectHumanAdmin: false,
          };
          const delegated = await executeDelegatedTool(prisma, {
            actor: actorCtx,
            toolName,
            args,
            onBoardEvent: broadcastAgentBoardEvent,
          });
          await recordAudit(
            auth.providerType,
            'POST',
            '/api/mcp',
            delegated.statusCode,
            startMs,
            `MCP ${toolName} -> ${delegated.summary}`
          );
          if (!delegated.ok) {
            res.status(delegated.statusCode).json({
              jsonrpc: '2.0',
              id: rpcId,
              error: {
                code: delegated.statusCode === 403 ? -32003 : -32602,
                message: delegated.error || delegated.summary,
              },
            });
            return;
          }
          res.json({
            jsonrpc: '2.0',
            id: rpcId,
            result: {
              content: [
                {
                  type: 'text',
                  text: JSON.stringify(
                    {
                      ok: true,
                      summary: delegated.summary,
                      receipt: delegated.receipt || null,
                      ...(delegated.data || {}),
                    },
                    null,
                    2
                  ),
                },
              ],
            },
          });
          return;
        }

        res.json({ jsonrpc: '2.0', id: rpcId, error: { code: -32601, message: `Unknown MCP tool '${toolName}'` } });
        return;
      }

      res.json({ jsonrpc: '2.0', id: rpcId, error: { code: -32601, message: `Unknown JSON-RPC method '${method}'` } });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Internal MCP error';
      res.status(500).json({ jsonrpc: '2.0', id: rpcId, error: { code: -32603, message } });
    }
  });

  // ---------------------------------------------------------------------------
  // 8. REST API v1 & OPENAPI 3.1
  // ---------------------------------------------------------------------------
  app.get('/api/v1/openapi.json', (req, res) => {
    const baseUrl =
      process.env.APP_URL && process.env.APP_URL !== 'MY_APP_URL'
        ? process.env.APP_URL.replace(/\/$/, '')
        : `${req.protocol}://${req.get('host')}`;
    res.json({
      openapi: '3.1.0',
      info: {
        title: 'Folio Workspace & Agent Handoff API',
        version: '2.0.0',
        description: 'OAuth 2.0 protected REST, Markdown, and SWE Agent Handoff API for Codex, ChatGPT Actions, and Claude.',
      },
      servers: [{ url: baseUrl }],
      components: {
        securitySchemes: {
          OAuth2Bearer: {
            type: 'oauth2',
            flows: {
              authorizationCode: {
                authorizationUrl: `${baseUrl}/api/oauth/authorize`,
                tokenUrl: `${baseUrl}/api/oauth/token`,
                scopes: {
                  'pages:read': 'Read authorized Folio pages in Markdown',
                  'pages:write': 'Create and append Folio pages',
                  'databases:read': 'Query Folio databases',
                  'mcp:execute': 'Execute MCP JSON-RPC 2.0 tools & Agent Handoff Board',
                },
              },
            },
          },
        },
      },
      security: [{ OAuth2Bearer: ['pages:read'] }],
      paths: {
        '/api/v1/pages': {
          get: { operationId: 'listPages', summary: 'List authorized pages', responses: { '200': { description: 'Page list' } } },
        },
        '/api/v1/pages/{id}': {
          get: {
            operationId: 'getPageMarkdown',
            summary: 'Get full Markdown of a page',
            parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }],
            responses: { '200': { description: 'Page Markdown' } },
          },
        },
        '/api/v1/search': {
          get: {
            operationId: 'searchWorkspace',
            summary: 'Full-text search across authorized pages',
            parameters: [{ name: 'q', in: 'query', required: false, schema: { type: 'string' } }],
            responses: { '200': { description: 'Search results' } },
          },
        },
        '/api/v1/agent-board/threads': {
          get: { operationId: 'listAgentThreads', summary: 'List SWE agent handoff threads & blockers', responses: { '200': { description: 'Thread list' } } },
          post: { operationId: 'createAgentThread', summary: 'Create a structured SWE handoff or blocker thread', responses: { '201': { description: 'Created thread' } } },
        },
      },
    });
  });

  app.get('/api/v1/pages', async (req, res) => {
    const startMs = Date.now();
    const auth = await verifyBearerToken(req);
    if (!auth) {
      await recordAudit('rest', 'GET', '/api/v1/pages', 401, startMs, 'Unauthorized REST call');
      res.status(401).json({ error: 'Unauthorized' });
      return;
    }
    const includeArchived = req.query.includeArchived === 'true';
    const docs = await prisma.agentDocumentIndex.findMany({ orderBy: { updatedAt: 'desc' } });
    const filtered = docs
      .filter((d) => isPageAllowed(auth.allowedPageIds, d.id))
      .filter((d) => includeArchived || !d.isColdArchived)
      .map((d) => ({
        id: d.id,
        title: d.title,
        icon: d.icon,
        pageType: d.pageType,
        charCount: d.markdown.length,
        isColdArchived: d.isColdArchived,
        latestArchiveId: d.latestArchiveId,
        updatedAt: d.updatedAt,
      }));
    await recordAudit(auth.providerType, 'GET', '/api/v1/pages', 200, startMs, `Listed ${filtered.length} pages`);
    res.json({ pages: filtered });
  });

  app.get('/api/v1/pages/:id', async (req, res) => {
    const startMs = Date.now();
    const auth = await verifyBearerToken(req);
    if (!auth) {
      res.status(401).json({ error: 'Unauthorized' });
      return;
    }
    const doc = await prisma.agentDocumentIndex.findUnique({ where: { id: req.params.id } });
    if (!doc || !isPageAllowed(auth.allowedPageIds, doc.id)) {
      res.status(404).json({ error: 'Page not found or E2EE-private' });
      return;
    }
    await recordAudit(auth.providerType, 'GET', `/api/v1/pages/${doc.id}`, 200, startMs, `Read page ${doc.title}`);
    res.json({
      id: doc.id,
      title: doc.title,
      icon: doc.icon,
      pageType: doc.pageType,
      markdown: doc.markdown,
      isColdArchived: doc.isColdArchived,
      latestArchiveId: doc.latestArchiveId,
      updatedAt: doc.updatedAt,
    });
  });

  app.get('/api/v1/search', async (req, res) => {
    const startMs = Date.now();
    const auth = await verifyBearerToken(req);
    if (!auth) {
      res.status(401).json({ error: 'Unauthorized' });
      return;
    }
    const q = String(req.query.q || '').toLowerCase();
    const includeArchived = req.query.includeArchived === 'true';
    const docs = await prisma.agentDocumentIndex.findMany();
    const results = docs
      .filter((d) => isPageAllowed(auth.allowedPageIds, d.id))
      .filter((d) => includeArchived || !d.isColdArchived)
      .filter((d) => !q || d.title.toLowerCase().includes(q) || d.markdown.toLowerCase().includes(q))
      .map((d) => ({
        id: d.id,
        title: d.title,
        charCount: d.markdown.length,
        isColdArchived: d.isColdArchived,
        latestArchiveId: d.latestArchiveId,
        excerpt: d.markdown.slice(0, 200),
      }));
    await recordAudit(auth.providerType, 'GET', '/api/v1/search', 200, startMs, `Search "${q}" -> ${results.length}`);
    res.json({ query: q, includeArchived, results });
  });

  // ---------------------------------------------------------------------------
  // 9. CUSTOM ROUTING RULES ENGINE
  // ---------------------------------------------------------------------------
  app.get('/api/custom-routes', async (_req, res) => {
    const routes = await prisma.customRoute.findMany({ orderBy: { createdAt: 'desc' } });
    res.json({
      routes: routes.map((r) => ({
        ...r,
        lastHitAt: r.lastHitAt ? r.lastHitAt.toISOString() : null,
        createdAt: r.createdAt.toISOString(),
      })),
    });
  });

  const createRouteSchema = z.object({
    name: z.string().min(2).max(80),
    slug: z
      .string()
      .min(2)
      .max(60)
      .regex(/^[a-z0-9-]+$/, 'Slug must use lowercase letters, numbers, and hyphens only'),
    method: z.enum(['GET', 'POST']).default('GET'),
    actionType: z.enum(['query_pages', 'get_page_markdown', 'append_page', 'query_database', 'create_db_row']),
    targetPageId: z.string().nullable().optional(),
    webhookUrl: z.string().nullable().optional(),
    requireAuth: z.boolean().default(true),
  });

  app.post('/api/custom-routes', async (req, res) => {
    const parsed = createRouteSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid custom route configuration', details: parsed.error.flatten() });
      return;
    }
    if (parsed.data.webhookUrl && !isSafeExternalWebhookUrl(parsed.data.webhookUrl)) {
      res.status(400).json({
        error: 'Webhook URL must be a public http:// or https:// host (private/loopback networks are blocked).',
      });
      return;
    }
    try {
      const created = await prisma.customRoute.create({
        data: {
          name: parsed.data.name,
          slug: parsed.data.slug,
          method: parsed.data.method,
          actionType: parsed.data.actionType,
          targetPageId: parsed.data.targetPageId || null,
          webhookUrl: parsed.data.webhookUrl || null,
          requireAuth: parsed.data.requireAuth,
        },
      });
      res.status(201).json({
        route: { ...created, lastHitAt: null, createdAt: created.createdAt.toISOString() },
      });
    } catch {
      res.status(409).json({ error: `Route slug '/api/custom/${parsed.data.slug}' already exists.` });
    }
  });

  app.delete('/api/custom-routes/:id', async (req, res) => {
    await prisma.customRoute.delete({ where: { id: req.params.id } }).catch(() => null);
    res.json({ deleted: true });
  });

  app.all('/api/custom/:slug', async (req, res) => {
    const startMs = Date.now();
    const route = await prisma.customRoute.findUnique({ where: { slug: req.params.slug } });
    if (!route || !route.enabled) {
      res.status(404).json({ error: `Custom route '/api/custom/${req.params.slug}' not found` });
      return;
    }
    if (route.requireAuth) {
      const auth = await verifyBearerToken(req);
      if (!auth) {
        await recordAudit('custom', req.method, req.path, 401, startMs, `Blocked unauthorized call to /api/custom/${route.slug}`);
        res.status(401).json({ error: 'Unauthorized: OAuth Bearer token required for this custom route.' });
        return;
      }
    }
    await prisma.customRoute.update({
      where: { id: route.id },
      data: { hitCount: { increment: 1 }, lastHitAt: new Date() },
    });

    if (route.actionType === 'query_pages') {
      const docs = await prisma.agentDocumentIndex.findMany({ orderBy: { updatedAt: 'desc' } });
      await recordAudit('custom', req.method, req.path, 200, startMs, `Custom route '${route.slug}' returned ${docs.length} pages`);
      res.json({
        route: route.slug,
        action: route.actionType,
        count: docs.length,
        pages: docs.map((d) => ({ id: d.id, title: d.title, icon: d.icon, pageType: d.pageType })),
      });
      return;
    }

    if (route.actionType === 'get_page_markdown' && route.targetPageId) {
      const doc = await prisma.agentDocumentIndex.findUnique({ where: { id: route.targetPageId } });
      if (!doc) {
        res.status(404).json({ error: 'Target page is private or not found' });
        return;
      }
      await recordAudit('custom', req.method, req.path, 200, startMs, `Custom route '${route.slug}' read ${doc.title}`);
      res.json({ route: route.slug, id: doc.id, title: doc.title, markdown: doc.markdown });
      return;
    }

    if (route.actionType === 'query_database' && route.targetPageId) {
      const doc = await prisma.agentDocumentIndex.findUnique({ where: { id: route.targetPageId } });
      const parsedDb = doc?.dbJson ? safeJsonParse<Record<string, unknown>>(doc.dbJson, {}) : null;
      await recordAudit('custom', req.method, req.path, 200, startMs, `Custom route '${route.slug}' queried database`);
      res.json({ route: route.slug, targetPageId: route.targetPageId, database: parsedDb });
      return;
    }

    await recordAudit('custom', req.method, req.path, 200, startMs, `Custom route '${route.slug}' executed`);
    res.json({ route: route.slug, action: route.actionType, status: 'executed' });
  });

  app.get('/api/audit-logs', async (_req, res) => {
    const logs = await prisma.apiAuditLog.findMany({
      orderBy: { createdAt: 'desc' },
      take: 30,
    });
    res.json({
      logs: logs.map((l) => ({ ...l, createdAt: l.createdAt.toISOString() })),
    });
  });

  // ---------------------------------------------------------------------------
  // 9B. GITHUB OAUTH 2.0, REPO CONNECTORS, ACTIONS WORKFLOWS, SECRETS & RELEASES
  // ---------------------------------------------------------------------------
  function escapeHtml(input: string): string {
    return input
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  app.get('/api/github/status', async (req, res) => {
    const status = await getGitHubConnectionStatus(prisma, req);
    res.json({ status });
  });

  app.get('/api/github/oauth/url', (req, res) => {
    try {
      const payload = createGitHubAuthorizeUrl(req);
      res.json(payload);
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'GitHub OAuth is not configured.',
      });
    }
  });

  const handleGitHubOAuthCallback = async (req: Request, res: Response) => {
    const code = typeof req.query.code === 'string' ? req.query.code : '';
    const state = typeof req.query.state === 'string' ? req.query.state : '';
    const errParam = typeof req.query.error_description === 'string'
      ? req.query.error_description
      : typeof req.query.error === 'string'
        ? req.query.error
        : '';

    const sendPopupHtml = (ok: boolean, message: string, login?: string) => {
      const safeMsg = escapeHtml(message);
      const payloadJson = JSON.stringify(
        ok
          ? { type: 'OAUTH_AUTH_SUCCESS', provider: 'github', login: login || '' }
          : { type: 'OAUTH_AUTH_ERROR', provider: 'github', error: message }
      ).replace(/</g, '\\u003c');
      res.setHeader('Content-Type', 'text/html; charset=utf-8');
      res.send(`<!doctype html>
<html>
  <head><meta charset="utf-8"><title>Folio GitHub OAuth</title></head>
  <body style="font-family:system-ui,-apple-system,sans-serif;padding:32px;color:#37352F;background:#FFFFFF;">
    <h2 style="margin:0 0 8px;">${ok ? 'GitHub Connected to Folio' : 'GitHub Connection Failed'}</h2>
    <p style="margin:0;color:#787774;font-size:14px;">${safeMsg}</p>
    <script>
      if (window.opener) {
        window.opener.postMessage(${payloadJson}, window.location.origin);
        setTimeout(function() { window.close(); }, 350);
      }
    </script>
  </body>
</html>`);
    };

    if (errParam) {
      sendPopupHtml(false, errParam);
      return;
    }

    const stateMeta = state ? consumeGitHubOAuthState(state) : null;
    if (!code || !stateMeta) {
      sendPopupHtml(false, 'Invalid or expired OAuth state. Please start the connection again from Folio.');
      return;
    }

    try {
      const account = await completeGitHubOAuthCallback(prisma, code, stateMeta.redirectUri);
      sendPopupHtml(true, `Connected as @${account.login}. This window will close automatically.`, account.login);
    } catch (err) {
      sendPopupHtml(false, err instanceof Error ? err.message : 'Unable to complete GitHub OAuth.');
    }
  };

  app.get(['/auth/github/callback', '/auth/github/callback/'], handleGitHubOAuthCallback);

  app.delete('/api/github/connection', async (_req, res) => {
    await prisma.gitHubConnection.deleteMany({ where: { id: 'default' } });
    res.json({ disconnected: true });
  });

  // ---------------------------------------------------------------------------
  // 9B-2. NOTION OAUTH 2.0 & FULL WORKSPACE SNAPSHOT CONNECTOR
  // ---------------------------------------------------------------------------
  app.get('/api/notion/status', async (req, res) => {
    const status = await getNotionConnectionStatus(prisma, req);
    res.json({ status });
  });

  app.get('/api/notion/oauth/url', (req, res) => {
    try {
      const payload = createNotionAuthorizeUrl(req);
      res.json(payload);
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Notion OAuth is not configured.',
      });
    }
  });

  const handleNotionOAuthCallback = async (req: Request, res: Response) => {
    const code = typeof req.query.code === 'string' ? req.query.code : '';
    const state = typeof req.query.state === 'string' ? req.query.state : '';
    const errParam =
      typeof req.query.error_description === 'string'
        ? req.query.error_description
        : typeof req.query.error === 'string'
          ? req.query.error
          : '';

    const sendNotionPopupHtml = (ok: boolean, message: string, workspaceName?: string) => {
      const safeMsg = escapeHtml(message);
      const payloadJson = JSON.stringify(
        ok
          ? {
              type: 'OAUTH_AUTH_SUCCESS',
              provider: 'notion',
              workspaceName: workspaceName || 'Notion Workspace',
            }
          : {
              type: 'OAUTH_AUTH_ERROR',
              provider: 'notion',
              error: message,
            }
      ).replace(/</g, '\\u003c');
      res.setHeader('Content-Type', 'text/html; charset=utf-8');
      res.send(`<!doctype html>
<html>
  <head><meta charset="utf-8"><title>Folio Notion Connection</title></head>
  <body style="font-family:system-ui,-apple-system,sans-serif;padding:32px;color:#37352F;background:#FFFFFF;">
    <h2 style="margin:0 0 8px;">${ok ? 'Notion Connected to Folio' : 'Notion Connection Failed'}</h2>
    <p style="margin:0;color:#787774;font-size:14px;">${safeMsg}</p>
    <script>
      if (window.opener) {
        window.opener.postMessage(${payloadJson}, '*');
        setTimeout(function() { window.close(); }, 350);
      }
    </script>
  </body>
</html>`);
    };

    if (errParam) {
      sendNotionPopupHtml(false, errParam);
      return;
    }

    const stateMeta = state ? consumeNotionOAuthState(state) : null;
    if (!code || !stateMeta) {
      sendNotionPopupHtml(
        false,
        'Invalid or expired OAuth session. Please click Connect Notion Workspace again from Folio.'
      );
      return;
    }

    try {
      const meta = await completeNotionOAuthCallback(prisma, code, stateMeta.redirectUri);
      sendNotionPopupHtml(
        true,
        `Connected "${meta.workspaceName}". Returning to Folio automatically.`,
        meta.workspaceName
      );
    } catch (err) {
      sendNotionPopupHtml(
        false,
        err instanceof Error ? err.message : 'Unable to complete Notion OAuth exchange.'
      );
    }
  };

  app.get(['/auth/notion/callback', '/auth/notion/callback/'], handleNotionOAuthCallback);

  app.delete('/api/notion/connection', async (req, res) => {
    const workspaceId =
      typeof req.query.workspaceId === 'string' && req.query.workspaceId.trim()
        ? req.query.workspaceId.trim().slice(0, 120)
        : typeof req.body?.workspaceId === 'string' && req.body.workspaceId.trim()
          ? req.body.workspaceId.trim().slice(0, 120)
          : undefined;
    await disconnectNotionAccount(prisma, workspaceId);
    res.json({ disconnected: true, workspaceId: workspaceId ?? null });
  });

  const fetchNotionWorkspaceSchema = z.object({
    workspaceIds: z.array(z.string().min(1).max(120)).max(200).optional(),
    maxPages: z.number().int().min(10).max(5000).optional(),
    includeRowBodies: z.boolean().optional(),
  });

  app.post('/api/notion/fetch-workspace', async (req, res) => {
    const parsed = fetchNotionWorkspaceSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid Notion workspace fetch parameters.' });
      return;
    }
    try {
      const batch = await fetchNotionWorkspacesBatch(prisma, parsed.data);
      res.json({
        snapshot: batch.snapshot,
        snapshots: batch.snapshots,
        failedWorkspaces: batch.failedWorkspaces,
      });
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Unable to fetch Notion workspace.',
      });
    }
  });

  // Quick-Connect GitHub Personal Access Token (Encrypted at Rest)
  app.post('/api/github/token', adminLockGuard, async (req, res) => {
    const startMs = Date.now();
    const token = typeof req.body?.token === 'string' ? req.body.token : '';
    if (!token.trim()) {
      res.status(400).json({ error: 'GitHub token is required.' });
      return;
    }
    try {
      const account = await connectGitHubWithToken(prisma, token);
      await recordAudit('github', 'POST', '/api/github/token', 200, startMs, `Connected GitHub token as @${account.login}`);
      const status = await getGitHubConnectionStatus(prisma, req);
      res.json({ connected: true, account, status });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Unable to connect GitHub token.' });
    }
  });

  app.get('/api/github/repos', async (_req, res) => {
    const repos = await fetchGitHubUserRepos(prisma);
    res.json({ repos });
  });

  // Auto-Mirrored Notion-Style GitHub Docs
  app.get('/api/github/mirrored-docs', async (req, res) => {
    const docs = await listMirroredGitHubDocs(prisma, {
      repoFullName: typeof req.query.repo === 'string' ? req.query.repo : undefined,
      connectorId: typeof req.query.connectorId === 'string' ? req.query.connectorId : undefined,
      q: typeof req.query.q === 'string' ? req.query.q : undefined,
    });
    res.json({ docs });
  });

  // Repository Connectors
  app.get('/api/github/connectors', async (_req, res) => {
    const connectors = await listGitHubConnectors(prisma);
    res.json({ connectors });
  });

  const createConnectorSchema = z.object({
    owner: z.string().min(1).max(80).regex(/^[a-zA-Z0-9_.-]+$/),
    repo: z.string().min(1).max(120).regex(/^[a-zA-Z0-9_.-]+$/),
    branch: z.string().min(1).max(100).default('main'),
    direction: z.enum(['bidirectional', 'github_to_folio', 'folio_to_github']).default('github_to_folio'),
    targetPageId: z.string().nullable().optional(),
    targetChannelSlug: z.string().min(1).max(60).default('backend-architecture'),
    syncIssues: z.boolean().default(true),
    syncPullRequests: z.boolean().default(true),
    syncMarkdownDocs: z.boolean().default(true),
    syncReleases: z.boolean().default(true),
    mirrorToNotionPages: z.boolean().default(true),
    autoSyncEnabled: z.boolean().default(true),
    autoSyncIntervalMinutes: z.number().int().min(1).max(1440).default(5),
    docsPath: z.string().min(1).max(160).default('docs'),
  });

  app.post('/api/github/connectors', async (req, res) => {
    const parsed = createConnectorSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid GitHub connector settings', details: parsed.error.flatten() });
      return;
    }
    const d = parsed.data;
    const rawWebhookSecret = `whsec_${crypto.randomBytes(20).toString('hex')}`;
    const encWebhook = encryptSecretValue(rawWebhookSecret);
    const webhookHint = maskSecretHint(rawWebhookSecret);

    try {
      const created = await prisma.gitHubRepoConnector.create({
        data: {
          owner: d.owner.trim(),
          repo: d.repo.trim(),
          branch: d.branch.trim(),
          direction: d.direction,
          targetPageId: d.targetPageId || null,
          targetChannelSlug: d.targetChannelSlug,
          syncIssues: d.syncIssues,
          syncPullRequests: d.syncPullRequests,
          syncMarkdownDocs: d.syncMarkdownDocs,
          syncReleases: d.syncReleases,
          mirrorToNotionPages: d.mirrorToNotionPages,
          autoSyncEnabled: d.autoSyncEnabled,
          autoSyncIntervalMinutes: d.autoSyncIntervalMinutes,
          docsPath: d.docsPath.replace(/^\/+|\/+$/g, '') || 'docs',
          webhookSecretEncrypted: encWebhook.encryptedValue,
          webhookIv: encWebhook.iv,
          webhookAuthTag: encWebhook.authTag,
          webhookHint,
        },
      });
      res.status(201).json({
        connector: {
          ...created,
          lastSyncedAt: null,
          createdAt: created.createdAt.toISOString(),
          updatedAt: created.updatedAt.toISOString(),
        },
        webhookSecretOnce: rawWebhookSecret,
      });
    } catch {
      res.status(409).json({ error: `Connector for ${d.owner}/${d.repo} already exists.` });
    }
  });

  const patchConnectorSchema = z.object({
    branch: z.string().min(1).max(100).optional(),
    direction: z.enum(['bidirectional', 'github_to_folio', 'folio_to_github']).optional(),
    docsPath: z.string().min(1).max(160).optional(),
    syncIssues: z.boolean().optional(),
    syncPullRequests: z.boolean().optional(),
    syncMarkdownDocs: z.boolean().optional(),
    syncReleases: z.boolean().optional(),
    mirrorToNotionPages: z.boolean().optional(),
    autoSyncEnabled: z.boolean().optional(),
    autoSyncIntervalMinutes: z.number().int().min(1).max(1440).optional(),
    enabled: z.boolean().optional(),
  });

  app.patch('/api/github/connectors/:id', adminLockGuard, async (req, res) => {
    const parsed = patchConnectorSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid connector update payload', details: parsed.error.flatten() });
      return;
    }
    const existing = await prisma.gitHubRepoConnector.findUnique({ where: { id: req.params.id } });
    if (!existing) {
      res.status(404).json({ error: 'Connector not found' });
      return;
    }
    const updated = await prisma.gitHubRepoConnector.update({
      where: { id: existing.id },
      data: {
        ...(parsed.data.branch !== undefined ? { branch: parsed.data.branch.trim() } : {}),
        ...(parsed.data.direction !== undefined ? { direction: parsed.data.direction } : {}),
        ...(parsed.data.docsPath !== undefined ? { docsPath: parsed.data.docsPath.replace(/^\/+|\/+$/g, '') || 'docs' } : {}),
        ...(parsed.data.syncIssues !== undefined ? { syncIssues: parsed.data.syncIssues } : {}),
        ...(parsed.data.syncPullRequests !== undefined ? { syncPullRequests: parsed.data.syncPullRequests } : {}),
        ...(parsed.data.syncMarkdownDocs !== undefined ? { syncMarkdownDocs: parsed.data.syncMarkdownDocs } : {}),
        ...(parsed.data.syncReleases !== undefined ? { syncReleases: parsed.data.syncReleases } : {}),
        ...(parsed.data.mirrorToNotionPages !== undefined ? { mirrorToNotionPages: parsed.data.mirrorToNotionPages } : {}),
        ...(parsed.data.autoSyncEnabled !== undefined ? { autoSyncEnabled: parsed.data.autoSyncEnabled } : {}),
        ...(parsed.data.autoSyncIntervalMinutes !== undefined ? { autoSyncIntervalMinutes: parsed.data.autoSyncIntervalMinutes } : {}),
        ...(parsed.data.enabled !== undefined ? { enabled: parsed.data.enabled } : {}),
      },
    });
    res.json({
      connector: {
        ...updated,
        lastSyncedAt: updated.lastSyncedAt ? updated.lastSyncedAt.toISOString() : null,
        createdAt: updated.createdAt.toISOString(),
        updatedAt: updated.updatedAt.toISOString(),
      },
    });
  });

  app.post('/api/github/connectors/:id/sync', async (req, res) => {
    const startMs = Date.now();
    try {
      const result = await syncGitHubConnector(prisma, req.params.id);
      await syncConnectorActionsOperations(prisma, req.params.id).catch(() => null);
      await recordAudit('github', 'POST', `/api/github/connectors/${req.params.id}/sync`, 200, startMs, result.summary);
      res.json({ result });
    } catch (err) {
      res.status(404).json({ error: err instanceof Error ? err.message : 'Sync failed' });
    }
  });

  app.delete('/api/github/connectors/:id', async (req, res) => {
    await prisma.gitHubMirroredDoc.deleteMany({ where: { connectorId: req.params.id } }).catch(() => null);
    await prisma.gitHubRepoConnector.delete({ where: { id: req.params.id } }).catch(() => null);
    res.json({ deleted: true });
  });

  // Phase 1 & Phase 2: GitHub Development Operations & Self-Hosted Runner Pilot ($0 LLM Token Sync)
  app.get('/api/github/devops/overview', async (_req, res) => {
    const overview = await getGitHubDevOpsOverview(prisma);
    res.json(overview);
  });

  app.post('/api/github/devops/sync', async (_req, res) => {
    const startMs = Date.now();
    const result = await syncAllConnectedActionsOperations(prisma);
    await recordAudit('github', 'POST', '/api/github/devops/sync', 200, startMs, result.summary);
    const overview = await getGitHubDevOpsOverview(prisma);
    res.json({ result, overview });
  });

  const runnerProfileSchema = z.object({
    id: z.string().max(120).optional(),
    name: z.string().min(1).max(120),
    hostKind: z.enum(['mini_pc', 'desktop', 'hetzner_vps', 'other']).optional(),
    os: z.enum(['linux', 'windows', 'macos']).optional(),
    arch: z.enum(['x64', 'arm64']).optional(),
    ramGb: z.number().min(1).max(1024).optional(),
    cpuCores: z.number().min(1).max(256).optional(),
    hasGpu: z.boolean().optional(),
    sharedWithProductionApp: z.boolean().optional(),
    isolationMode: z.enum(['dedicated_host', 'isolated_vm', 'isolated_container', 'shared_host']).optional(),
    repoAllowlist: z.array(z.string().min(1).max(180)).optional(),
    labels: z.array(z.string().min(1).max(80)).optional(),
    status: z.enum(['online', 'offline', 'busy', 'paused']).optional(),
    maxConcurrentJobs: z.number().min(1).max(16).optional(),
    notes: z.string().max(400).optional(),
  });

  app.post('/api/github/devops/runners', adminLockGuard, async (req, res) => {
    const parsed = runnerProfileSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid runner profile payload' });
      return;
    }
    const startMs = Date.now();
    const runner = await upsertSelfHostedRunnerProfile(prisma, parsed.data);
    await recordAudit(
      'github',
      'POST',
      '/api/github/devops/runners',
      200,
      startMs,
      `Saved runner profile "${runner.name}" (${runner.status})`
    );
    res.json({ runner });
  });

  app.delete('/api/github/devops/runners/:id', adminLockGuard, async (req, res) => {
    const startMs = Date.now();
    const deleted = await deleteSelfHostedRunnerProfile(prisma, req.params.id);
    await recordAudit(
      'github',
      'DELETE',
      `/api/github/devops/runners/${req.params.id}`,
      deleted ? 200 : 404,
      startMs,
      deleted ? `Removed runner profile ${req.params.id}` : `Runner profile ${req.params.id} not found`
    );
    res.status(deleted ? 200 : 404).json({ deleted });
  });

  const pilotPlanSchema = z.object({
    workflowCatalogueId: z.string().min(1).max(160),
    runnerId: z.string().min(1).max(160),
  });

  app.post('/api/github/devops/plan-pilot', async (req, res) => {
    const parsed = pilotPlanSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Provide both workflowCatalogueId and runnerId.' });
      return;
    }
    try {
      const evaluated = await evaluatePilotRoutingPlan(prisma, parsed.data);
      res.json(evaluated);
    } catch (err) {
      res.status(404).json({ error: err instanceof Error ? err.message : 'Pilot plan evaluation failed' });
    }
  });

  const billingPolicyPatchSchema = z.object({
    monthlyIncludedUsd: z.number().min(0).max(10_000).optional(),
    confirmedGrossUsd: z.number().min(0).max(100_000).optional(),
    confirmedDiscountsUsd: z.number().min(0).max(100_000).optional(),
    confirmedBillableUsd: z.number().min(0).max(100_000).optional(),
    zeroExtraHostedSpend: z.boolean().optional(),
    resetDateIso: z.string().min(4).max(32).optional(),
    sourceNote: z.string().max(280).optional(),
  });

  app.patch('/api/github/devops/billing-policy', adminLockGuard, async (req, res) => {
    const parsed = billingPolicyPatchSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid billing policy payload' });
      return;
    }
    const startMs = Date.now();
    const statement = await updateGitHubBillingPolicy(prisma, parsed.data);
    await recordAudit(
      'github',
      'PATCH',
      '/api/github/devops/billing-policy',
      200,
      startMs,
      `Updated GitHub billing policy (zeroExtraHostedSpend=${statement.zeroExtraHostedSpend})`
    );
    res.json({ statement });
  });

  // Verified GitHub Webhook Receiver -> Instant Auto-Mirror + Actions Operations Refresh + Folio Actions
  app.post('/api/github/webhook', async (req, res) => {
    const eventName = String(req.headers['x-github-event'] || 'push');
    const sigHeader = typeof req.headers['x-hub-signature-256'] === 'string'
      ? req.headers['x-hub-signature-256']
      : undefined;
    const repoFull = String(req.body?.repository?.full_name || '');
    const [owner, repo] = repoFull.split('/');

    if (!owner || !repo) {
      res.status(400).json({ error: 'Missing repository.full_name in webhook payload' });
      return;
    }

    const connector = await prisma.gitHubRepoConnector.findUnique({
      where: { owner_repo: { owner, repo } },
    });
    if (!connector || !connector.webhookSecretEncrypted || !connector.webhookIv || !connector.webhookAuthTag) {
      res.status(404).json({ error: 'No webhook connector configured for repository' });
      return;
    }

    const secret = decryptSecretValue({
      encryptedValue: connector.webhookSecretEncrypted,
      iv: connector.webhookIv,
      authTag: connector.webhookAuthTag,
    });
    const rawPayload = (req as Request & { rawBody?: string }).rawBody ?? JSON.stringify(req.body);
    if (!secret || !verifyGitHubWebhookSignature(rawPayload, sigHeader, secret)) {
      res.status(401).json({ error: 'Invalid GitHub webhook signature' });
      return;
    }

    // Instant auto-mirror on push/issues/pull_request/release (just like Nexus Mods auto-update)
    let autoMirrorSummary: string | null = null;
    if (
      connector.enabled &&
      connector.direction !== 'folio_to_github' &&
      ['push', 'issues', 'pull_request', 'release'].includes(eventName)
    ) {
      const mirrorRes = await syncGitHubConnector(prisma, connector.id).catch((err) => ({
        summary: err instanceof Error ? err.message : 'Auto-mirror failed',
      }));
      autoMirrorSummary = mirrorRes.summary;
    }

    if (
      connector.enabled &&
      ['push', 'workflow_run', 'check_run', 'release'].includes(eventName)
    ) {
      await syncConnectorActionsOperations(prisma, connector.id).catch(() => null);
    }

    const allWorkflows = await prisma.folioWorkflow.findMany({ where: { enabled: true } });
    const triggeredRuns: string[] = [];
    for (const wf of allWorkflows) {
      const triggers = safeJsonParse<string[]>(wf.triggerEventsJson, []);
      if (triggers.includes(eventName)) {
        const run = await executeWorkflowRun(prisma, wf.id, {
          triggerEvent: eventName,
          actor: `github:${String(req.body?.sender?.login || 'webhook')}`,
          onBoardEvent: broadcastAgentBoardEvent,
        });
        triggeredRuns.push(run.id);
      }
    }

    res.json({ received: true, event: eventName, autoMirrorSummary, triggeredRuns });
  });

  // Encrypted Workspace & Database Secrets (Write-Only API)
  app.get('/api/secrets', async (req, res) => {
    const scope = req.query.scope ? String(req.query.scope) : undefined;
    const scopeId = req.query.scopeId ? String(req.query.scopeId) : undefined;
    const secrets = await listWorkspaceSecrets(prisma, scope, scopeId);
    res.json({ secrets });
  });

  const upsertSecretSchema = z.object({
    scope: z.enum(['workspace', 'database', 'environment']).default('workspace'),
    scopeId: z.string().min(1).max(120).default('default'),
    name: z.string().min(2).max(64),
    value: z.string().min(1).max(16_000),
    description: z.string().max(240).default(''),
  });

  app.post('/api/secrets', adminLockGuard, async (req, res) => {
    const parsed = upsertSecretSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid secret payload', details: parsed.error.flatten() });
      return;
    }
    try {
      const secret = await upsertWorkspaceSecret(prisma, {
        scope: parsed.data.scope as SecretScope,
        scopeId: parsed.data.scopeId,
        name: parsed.data.name,
        value: parsed.data.value,
        description: parsed.data.description,
      });
      res.status(201).json({ secret });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Unable to save secret' });
    }
  });

  app.delete('/api/secrets/:id', adminLockGuard, async (req, res) => {
    await prisma.workspaceSecret.delete({ where: { id: req.params.id } }).catch(() => null);
    res.json({ deleted: true });
  });

  // Folio Actions (GitHub Actions-Style Workflows)
  app.get('/api/workflows', async (_req, res) => {
    const workflows = await listFolioWorkflows(prisma);
    res.json({ workflows });
  });

  app.get('/api/workflows/runs', async (req, res) => {
    const workflowId = req.query.workflowId ? String(req.query.workflowId) : undefined;
    const runs = await listWorkflowRuns(prisma, workflowId);
    res.json({ runs });
  });

  const saveWorkflowSchema = z.object({
    name: z.string().min(2).max(120),
    description: z.string().max(300).default(''),
    yamlSource: z.string().min(10).max(20_000),
    enabled: z.boolean().default(true),
    connectorId: z.string().nullable().optional(),
  });

  app.post('/api/workflows', async (req, res) => {
    const parsed = saveWorkflowSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid workflow definition' });
      return;
    }
    const parsedYaml = parseWorkflowYaml(parsed.data.yamlSource);
    const slugBase = parsed.data.name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '') || 'workflow';
    const slug = `${slugBase}-${crypto.randomBytes(2).toString('hex')}`;

    const created = await prisma.folioWorkflow.create({
      data: {
        slug,
        name: parsed.data.name.trim(),
        description: parsed.data.description.trim(),
        triggerEventsJson: JSON.stringify(parsedYaml.on),
        yamlSource: parsed.data.yamlSource,
        enabled: parsed.data.enabled,
        connectorId: parsed.data.connectorId || null,
      },
    });
    res.status(201).json({ id: created.id });
  });

  app.put('/api/workflows/:id', async (req, res) => {
    const parsed = saveWorkflowSchema.partial().safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid workflow update' });
      return;
    }
    const yamlEvents = parsed.data.yamlSource
      ? parseWorkflowYaml(parsed.data.yamlSource).on
      : undefined;

    await prisma.folioWorkflow.update({
      where: { id: req.params.id },
      data: {
        ...(parsed.data.name ? { name: parsed.data.name.trim() } : {}),
        ...(parsed.data.description !== undefined ? { description: parsed.data.description } : {}),
        ...(parsed.data.yamlSource ? { yamlSource: parsed.data.yamlSource } : {}),
        ...(yamlEvents ? { triggerEventsJson: JSON.stringify(yamlEvents) } : {}),
        ...(parsed.data.enabled !== undefined ? { enabled: parsed.data.enabled } : {}),
        ...(parsed.data.connectorId !== undefined ? { connectorId: parsed.data.connectorId } : {}),
      },
    });
    res.json({ updated: true });
  });

  app.post('/api/workflows/:id/dispatch', async (req, res) => {
    const startMs = Date.now();
    try {
      const triggerEvent = typeof req.body?.triggerEvent === 'string' ? req.body.triggerEvent : 'workflow_dispatch';
      const actor = typeof req.body?.actor === 'string' ? req.body.actor : 'workspace-user';
      const run = await executeWorkflowRun(prisma, req.params.id, {
        triggerEvent,
        actor,
        onBoardEvent: broadcastAgentBoardEvent,
      });
      await recordAudit('github-actions', 'POST', `/api/workflows/${req.params.id}/dispatch`, 200, startMs, `Workflow ${run.workflowName}: ${run.conclusion}`);
      res.status(201).json({ run });
    } catch (err) {
      res.status(404).json({ error: err instanceof Error ? err.message : 'Workflow dispatch failed' });
    }
  });

  app.delete('/api/workflows/:id', async (req, res) => {
    await prisma.folioWorkflow.delete({ where: { id: req.params.id } }).catch(() => null);
    res.json({ deleted: true });
  });

  // Tracked GitHub Issues & Pull Requests + Diff Reviews
  app.get('/api/github/items', async (req, res) => {
    const items = await listTrackedItems(prisma, {
      kind: req.query.kind ? String(req.query.kind) : undefined,
      state: req.query.state ? String(req.query.state) : undefined,
      q: req.query.q ? String(req.query.q) : undefined,
    });
    res.json({ items });
  });

  const createTrackedItemSchema = z.object({
    repoFullName: z.string().min(3).max(160).default('folio-hq/folio-workspace'),
    kind: z.enum(['issue', 'pull_request']).default('issue'),
    title: z.string().min(3).max(200),
    bodyMarkdown: z.string().max(40_000).default(''),
    author: z.string().min(1).max(80).default('human-lead'),
    labels: z.array(z.string().max(40)).default([]),
    milestone: z.string().max(80).nullable().optional(),
    headBranch: z.string().max(120).nullable().optional(),
    baseBranch: z.string().max(120).nullable().optional(),
    diffText: z.string().max(80_000).nullable().optional(),
  });

  app.post('/api/github/items', async (req, res) => {
    const parsed = createTrackedItemSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid issue/PR payload' });
      return;
    }
    const d = parsed.data;
    const latest = await prisma.gitHubTrackedItem.findFirst({
      where: { repoFullName: d.repoFullName },
      orderBy: { number: 'desc' },
      select: { number: true },
    });
    const nextNum = (latest?.number ?? 42) + 1;

    const created = await prisma.gitHubTrackedItem.create({
      data: {
        repoFullName: d.repoFullName,
        kind: d.kind,
        number: nextNum,
        title: d.title.trim(),
        bodyMarkdown: d.bodyMarkdown,
        state: 'open',
        author: d.author,
        labelsJson: JSON.stringify(d.labels),
        milestone: d.milestone || null,
        headBranch: d.headBranch || (d.kind === 'pull_request' ? `feat/pr-${nextNum}` : null),
        baseBranch: d.baseBranch || (d.kind === 'pull_request' ? 'main' : null),
        checksStatus: 'passing',
        reviewState: 'pending',
        diffText: d.diffText || null,
      },
    });
    res.status(201).json({ id: created.id, number: created.number });
  });

  app.patch('/api/github/items/:id', async (req, res) => {
    const schema = z.object({
      state: z.enum(['open', 'closed', 'merged', 'draft']).optional(),
      reviewState: z.enum(['pending', 'approved', 'changes_requested']).optional(),
      checksStatus: z.enum(['passing', 'failing', 'pending']).optional(),
      linkedThreadId: z.string().nullable().optional(),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid item update' });
      return;
    }
    const updatedItem = await prisma.gitHubTrackedItem.update({
      where: { id: req.params.id },
      data: parsed.data,
    });
    if (parsed.data.state === 'merged' && updatedItem.linkedThreadId) {
      const linkedThread = await getAgentThreadDetail(prisma, updatedItem.linkedThreadId);
      void emitFolioEvent(prisma, {
        eventType: 'github.pr_merged',
        payload: { github: updatedItem, thread: linkedThread },
        onBoardEvent: broadcastAgentBoardEvent,
      }).catch(() => null);
    }
    res.json({ updated: true });
  });

  app.post('/api/github/items/:id/comments', async (req, res) => {
    const schema = z.object({
      author: z.string().min(1).max(80).default('human-lead'),
      body: z.string().min(1).max(4000),
      filePath: z.string().max(200).optional(),
      line: z.number().int().positive().optional(),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid review comment' });
      return;
    }
    const item = await prisma.gitHubTrackedItem.findUnique({ where: { id: req.params.id } });
    if (!item) {
      res.status(404).json({ error: 'Item not found' });
      return;
    }
    const existing = safeJsonParse<Array<Record<string, unknown>>>(item.reviewCommentsJson, []);
    existing.push({
      id: `rc_${crypto.randomBytes(4).toString('hex')}`,
      author: parsed.data.author,
      body: parsed.data.body.trim(),
      filePath: parsed.data.filePath,
      line: parsed.data.line,
      createdAt: new Date().toISOString(),
    });
    await prisma.gitHubTrackedItem.update({
      where: { id: item.id },
      data: { reviewCommentsJson: JSON.stringify(existing) },
    });
    res.status(201).json({ count: existing.length });
  });

  app.delete('/api/github/items/:id', async (req, res) => {
    await prisma.gitHubTrackedItem.delete({ where: { id: req.params.id } }).catch(() => null);
    res.json({ deleted: true });
  });

  // Semantic Releases & Tags
  app.get('/api/github/releases', async (_req, res) => {
    const releases = await listFolioReleases(prisma);
    res.json({ releases });
  });

  const createReleaseSchema = z.object({
    tagName: z.string().min(2).max(60),
    title: z.string().min(2).max(160),
    bodyMarkdown: z.string().max(40_000).default(''),
    targetBranch: z.string().max(80).default('main'),
    isPrerelease: z.boolean().default(false),
    autoGenerateNotes: z.boolean().default(false),
  });

  app.post('/api/github/releases', async (req, res) => {
    const parsed = createReleaseSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid release payload' });
      return;
    }
    let body = parsed.data.bodyMarkdown.trim();
    if (parsed.data.autoGenerateNotes || !body) {
      const [mergedPrs, resolvedThreads] = await Promise.all([
        prisma.gitHubTrackedItem.findMany({
          where: { state: { in: ['merged', 'closed'] } },
          orderBy: { updatedAt: 'desc' },
          take: 10,
        }),
        prisma.agentThread.findMany({
          where: { status: 'resolved' },
          orderBy: { updatedAt: 'desc' },
          take: 10,
        }),
      ]);
      const sections: string[] = [];
      if (mergedPrs.length > 0) {
        sections.push(
          `### Merged Pull Requests & Closed Issues\n${mergedPrs.map((p) => `- #${p.number} ${p.title} (@${p.author})`).join('\n')}`
        );
      }
      if (resolvedThreads.length > 0) {
        sections.push(
          `### Resolved Agent Handoffs\n${resolvedThreads.map((t) => `- ${t.title} (${t.fromAgent} → ${t.toAgent})`).join('\n')}`
        );
      }
      body = sections.join('\n\n') || `Release ${parsed.data.tagName} published from Folio.`;
    }
    try {
      const created = await prisma.folioRelease.create({
        data: {
          tagName: parsed.data.tagName.trim(),
          title: parsed.data.title.trim(),
          bodyMarkdown: body,
          targetBranch: parsed.data.targetBranch,
          commitSha: crypto.randomBytes(4).toString('hex').slice(0, 7),
          isPrerelease: parsed.data.isPrerelease,
        },
      });
      res.status(201).json({
        release: { ...created, publishedAt: created.publishedAt.toISOString() },
      });
    } catch {
      res.status(409).json({ error: `Release tag '${parsed.data.tagName}' already exists.` });
    }
  });

  app.delete('/api/github/releases/:id', async (req, res) => {
    await prisma.folioRelease.delete({ where: { id: req.params.id } }).catch(() => null);
    res.json({ deleted: true });
  });

  // ---------------------------------------------------------------------------
  // 9B-2. AGENT-SCALE GITHUB CONTROL PLANE: ANTIQUE INTENT TRIAGE,
  //       SCION CHECKOUT-FREE CHANGESETS (CAS + SHA-256 VAULT) & REPO SUPERFANS
  // ---------------------------------------------------------------------------
  app.get('/api/github/triage', async (req, res) => {
    const repo = req.query.repo ? String(req.query.repo) : undefined;
    const includeClosed = req.query.includeClosed === 'true';
    const [digest, receipts, superfans] = await Promise.all([
      getGitHubIntentTriageDigest(prisma, { repo, includeClosed }),
      listChangesetReceipts(prisma, { repo, limit: 30 }),
      listRepoSuperfans(prisma),
    ]);
    res.json({ digest, receipts, superfans });
  });

  app.get('/api/github/changesets', async (req, res) => {
    const repo = req.query.repo ? String(req.query.repo) : undefined;
    const limit = req.query.limit ? Number(req.query.limit) : 30;
    const receipts = await listChangesetReceipts(prisma, { repo, limit });
    res.json({ receipts });
  });

  const changesetPayloadSchema = z.object({
    repo: z.string().min(3).max(200),
    branch: z.string().min(1).max(120).default('main'),
    commitMessage: z.string().min(1).max(2000),
    authorActor: z.string().max(120).optional(),
    mode: z.enum(['auto', 'staged_local', 'live_github']).default('auto'),
    idempotencyKey: z.string().max(140).optional(),
    allowDestructiveShrink: z.boolean().default(false),
    humanConfirmedDestructive: z.boolean().default(false),
    superfanRepoLock: z.string().max(200).optional(),
    leaseId: z.string().max(120).optional(),
    fencingToken: z.number().int().nonnegative().optional(),
    files: z
      .array(
        z.object({
          filePath: z.string().min(1).max(260),
          content: z.string(),
          expectedBaseSha: z.string().max(120).nullable().optional(),
        })
      )
      .min(1)
      .max(25),
  });

  app.post('/api/github/changesets/dry-run', async (req, res) => {
    const parsed = changesetPayloadSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        ok: false,
        errorCode: 'INVALID_PAYLOAD',
        error: 'Invalid changeset dry-run payload.',
        details: parsed.error.flatten(),
      });
      return;
    }
    const actor = String(parsed.data.authorActor || '').trim().toLowerCase();
    const isHumanAdmin = !actor || actor === 'human-ken' || actor === 'workspace-user' || actor === 'workspace owner';
    const result = await dryRunCheckoutFreeChangeset(prisma, {
      ...parsed.data,
      isDirectHumanAdmin: isHumanAdmin,
    });
    res.status(result.statusCode).json(result);
  });

  app.post('/api/github/changesets', adminLockGuard, async (req, res) => {
    const startMs = Date.now();
    const parsed = changesetPayloadSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        ok: false,
        errorCode: 'INVALID_PAYLOAD',
        error: 'Invalid changeset payload.',
        details: parsed.error.flatten(),
      });
      return;
    }
    const actor = String(parsed.data.authorActor || '').trim().toLowerCase();
    const isHumanAdmin = !actor || actor === 'human-ken' || actor === 'workspace-user' || actor === 'workspace owner';
    const result = await landCheckoutFreeChangeset(prisma, {
      ...parsed.data,
      isDirectHumanAdmin: isHumanAdmin,
    });
    await recordAudit(
      'github',
      'POST',
      '/api/github/changesets',
      result.statusCode,
      startMs,
      result.ok && result.receipt
        ? `Changeset ${result.receipt.resultCommitSha.slice(0, 8)} on ${result.receipt.repoFullName} (${result.receipt.riskTier})`
        : `Blocked changeset (${result.errorCode || 'error'})`
    );
    res.status(result.statusCode).json(result);
  });

  app.post('/api/github/changesets/:id/rollback', adminLockGuard, async (req, res) => {
    const startMs = Date.now();
    const actorName =
      typeof req.body?.actorName === 'string' && req.body.actorName.trim()
        ? req.body.actorName.trim().slice(0, 120)
        : 'workspace-user';
    const forceOverrideNewerEdits = req.body?.forceOverrideNewerEdits === true;
    const result = await rollbackCheckoutFreeChangeset(prisma, {
      receiptId: req.params.id,
      actorName,
      forceOverrideNewerEdits,
    });
    await recordAudit(
      'github',
      'POST',
      `/api/github/changesets/${req.params.id}/rollback`,
      result.statusCode,
      startMs,
      result.ok
        ? `Restored ${result.restoredFilesCount || 0} file(s) from SHA-256 pre-write vault`
        : `Rollback blocked (${result.errorCode || 'error'})`
    );
    res.status(result.statusCode).json(result);
  });

  app.get('/api/github/superfans', async (_req, res) => {
    const superfans = await listRepoSuperfans(prisma);
    res.json({ superfans });
  });

  const upsertSuperfanSchema = z.object({
    id: z.string().max(120).optional(),
    name: z.string().min(2).max(120),
    repo: z.string().min(3).max(200),
    branch: z.string().min(1).max(120).default('main'),
    focusArea: z
      .enum(['doc_integrity_and_ci', 'release_gate', 'security_and_schema'])
      .default('doc_integrity_and_ci'),
    watchedPaths: z.array(z.string().max(200)).max(20).optional(),
    invariants: z.array(z.string().max(300)).max(12).optional(),
    autoCollapseRoutine: z.boolean().optional(),
    escalateToChannelSlug: z.string().max(120).optional(),
    enabled: z.boolean().optional(),
  });

  app.post('/api/github/superfans', adminLockGuard, async (req, res) => {
    const parsed = upsertSuperfanSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid Superfan profile payload', details: parsed.error.flatten() });
      return;
    }
    try {
      const superfan = await upsertRepoSuperfan(prisma, parsed.data);
      await runSingleSuperfanSweep(prisma, { superfanIdOrSlug: superfan.id }).catch(() => null);
      const superfans = await listRepoSuperfans(prisma);
      res.status(201).json({
        superfan: superfans.find((s) => s.id === superfan.id) ?? superfan,
        superfans,
      });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Unable to save Superfan' });
    }
  });

  app.post('/api/github/superfans/sweep-all', async (_req, res) => {
    const result = await sweepAllRepoSuperfans(prisma);
    res.json(result);
  });

  app.post('/api/github/superfans/:id/sweep', async (req, res) => {
    const requestedRepo =
      typeof req.body?.requestedRepo === 'string' ? req.body.requestedRepo : undefined;
    const escalateCriticalToBoard = req.body?.escalateCriticalToBoard === true;
    const result = await runSingleSuperfanSweep(prisma, {
      superfanIdOrSlug: req.params.id,
      requestedRepo,
      escalateCriticalToBoard,
    });
    res.status(result.statusCode).json(result);
  });

  // ---------------------------------------------------------------------------
  // 9C. EXTERNAL DATABASE ROUTING (GOOGLE DRIVE, VPS, S3/R2, LOCAL SQLITE)
  // ---------------------------------------------------------------------------
  app.get('/api/storage/config', async (_req, res) => {
    const config = await getStorageBackendConfig(prisma);
    res.json({ config });
  });

  const updateStorageSchema = z.object({
    mode: z.enum(['local_sqlite', 'google_drive', 'remote_server', 's3_compatible']),
    displayName: z.string().max(120).optional(),
    remoteUrl: z.string().max(400).nullable().optional(),
    driveFileId: z.string().max(160).nullable().optional(),
    driveFileName: z.string().max(160).optional(),
    driveFolderName: z.string().max(160).optional(),
    bucketName: z.string().max(120).nullable().optional(),
    region: z.string().max(60).nullable().optional(),
    credentialsJson: z.string().max(8000).nullable().optional(),
    autoSyncMinutes: z.number().int().min(1).max(1440).optional(),
    encryptSnapshots: z.boolean().optional(),
  });

  app.put('/api/storage/config', adminLockGuard, async (req, res) => {
    const parsed = updateStorageSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid storage configuration', details: parsed.error.flatten() });
      return;
    }
    try {
      const config = await updateStorageBackendConfig(prisma, {
        ...parsed.data,
        mode: parsed.data.mode as StorageBackendMode,
      });
      res.json({ config });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Unable to save storage routing' });
    }
  });

  app.get('/api/storage/export', adminLockGuard, async (_req, res) => {
    const bundle = await exportEncryptedDatabaseBundle(prisma);
    res.json({ bundle });
  });

  app.post('/api/storage/verify-bundle', adminLockGuard, async (req, res) => {
    try {
      const bundle = req.body?.bundle as EncryptedDatabaseBundle;
      const report = verifyEncryptedDatabaseBundle(bundle);
      res.json({ report });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Backup verification failed' });
    }
  });

  app.post('/api/storage/import', adminLockGuard, async (req, res) => {
    try {
      const bundle = req.body?.bundle as EncryptedDatabaseBundle;
      const result = await importEncryptedDatabaseBundle(prisma, bundle);
      res.json({ result });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Encrypted restore failed' });
    }
  });

  app.post('/api/storage/sync-remote', adminLockGuard, async (_req, res) => {
    const startMs = Date.now();
    try {
      const result = await pushBundleToRemoteServer(prisma);
      await recordAudit('storage', 'POST', '/api/storage/sync-remote', 200, startMs, result.summary);
      res.json({ result });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Remote sync failed' });
    }
  });

  app.post('/api/storage/record-drive-sync', async (req, res) => {
    const schema = z.object({
      driveFileId: z.string().min(1).max(200),
      driveFileName: z.string().min(1).max(160).optional(),
      checksum: z.string().max(64).optional(),
      summary: z.string().max(300),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid Drive sync metadata' });
      return;
    }
    await getStorageBackendConfig(prisma);
    await prisma.storageBackendConfig.update({
      where: { id: 'default' },
      data: {
        mode: 'google_drive',
        displayName: 'Google Drive Encrypted Vault',
        driveFileId: parsed.data.driveFileId,
        ...(parsed.data.driveFileName ? { driveFileName: parsed.data.driveFileName } : {}),
        lastSyncAt: new Date(),
        lastSyncStatus: 'synced',
        lastChecksum: parsed.data.checksum ? parsed.data.checksum.slice(0, 16) : null,
        lastSyncSummary: parsed.data.summary,
      },
    });
    res.json({ config: await getStorageBackendConfig(prisma) });
  });

  // ---------------------------------------------------------------------------
  // 9D. DETERMINISTIC ZERO-LLM BOARD CLERK
  // ---------------------------------------------------------------------------
  app.get('/api/clerk/policy', async (_req, res) => {
    const [policy, runs, archives] = await Promise.all([
      getClerkPolicy(prisma),
      listClerkRuns(prisma),
      listClerkArchives(prisma),
    ]);
    res.json({ policy, runs, archives });
  });

  app.put('/api/clerk/policy', adminLockGuard, async (req, res) => {
    const schema = z.object({
      enabled: z.boolean().optional(),
      activeCap: z.number().int().min(1).max(200).optional(),
      maxDetailsChars: z.number().int().min(100).max(2000).optional(),
      retirementWaitHours: z.number().int().min(1).max(168).optional(),
      editCooldownMinutes: z.number().int().min(5).max(240).optional(),
      maxCommentsBeforeRotation: z.number().int().min(5).max(200).optional(),
      maxArchivesPerRun: z.number().int().min(1).max(25).optional(),
      ownerPageStateMaxChars: z.number().int().min(300).max(10000).optional(),
      ownerPageBodyMaxChars: z.number().int().min(5000).max(200000).optional(),
      queueMaxChars: z.number().int().min(1000).max(50000).optional(),
      requireApprovalForRetirement: z.boolean().optional(),
      protectedPatterns: z.array(z.string().max(80)).optional(),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid Board Clerk policy settings' });
      return;
    }
    const policy = await updateClerkPolicy(prisma, parsed.data);
    res.json({ policy });
  });

  app.post('/api/clerk/run', async (req, res) => {
    const startMs = Date.now();
    const mode = req.body?.mode === 'execute' ? 'execute' : 'dry_run';
    const triggeredBy = typeof req.body?.triggeredBy === 'string' ? req.body.triggeredBy : 'workspace-user';
    try {
      const run = await runBoardClerk(prisma, {
        mode,
        triggeredBy,
        onBoardEvent: broadcastAgentBoardEvent,
      });
      await recordAudit('board-clerk', 'POST', '/api/clerk/run', 200, startMs, run.summaryLine);
      res.status(201).json({ run });
    } catch (err) {
      res.status(409).json({ error: err instanceof Error ? err.message : 'Board Clerk run failed' });
    }
  });

  app.post('/api/clerk/approve-batch', adminLockGuard, async (req, res) => {
    const schema = z.object({
      threadIds: z.array(z.string().min(1)).min(1).max(25),
      approvedBy: z.string().max(80).optional(),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Select at least one eligible thread to retire.' });
      return;
    }
    const result = await approveRetirementBatch(prisma, {
      threadIds: parsed.data.threadIds,
      approvedBy: parsed.data.approvedBy || 'workspace-user',
      onBoardEvent: broadcastAgentBoardEvent,
    });
    res.json({ result });
  });

  // ---------------------------------------------------------------------------
  // 9D-2. AUTOMATIC CONTEXT COMPACTOR & COLD ARCHIVE VAULT
  // ---------------------------------------------------------------------------
  app.get('/api/compactor/overview', async (_req, res) => {
    const overview = await getCompactorOverview(prisma, 'default');
    res.json(overview);
  });

  const CompactionPolicyPatchSchema = z.object({
    autoEnabled: z.boolean().optional(),
    maxPageChars: z.number().int().min(1500).max(250000).optional(),
    targetDigestChars: z.number().int().min(400).max(4000).optional(),
    staleDays: z.number().int().min(1).max(365).optional(),
    editCooldownMinutes: z.number().int().min(0).max(1440).optional(),
    autoArchiveFinished: z.boolean().optional(),
    sweepCompletedTodos: z.boolean().optional(),
    sweepIntervalMinutes: z.number().int().min(5).max(1440).optional(),
    protectedPageIds: z.array(z.string().min(1).max(128)).max(500).optional(),
    finishedKeywords: z.array(z.string().min(2).max(40)).max(30).optional(),
    protectedPatterns: z.array(z.string().min(2).max(80)).max(50).optional(),
    ownerPageStateMaxChars: z.number().int().min(300).max(10000).optional(),
    ownerPageBodyMaxChars: z.number().int().min(5000).max(200000).optional(),
    queueMaxChars: z.number().int().min(1000).max(50000).optional(),
  });

  app.patch('/api/compactor/policy', adminLockGuard, async (req, res) => {
    const parsed = CompactionPolicyPatchSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid compaction policy values.' });
      return;
    }
    const policy = await updateCompactionPolicy(prisma, parsed.data, 'default');
    res.json({ policy });
  });

  app.post('/api/compactor/preview', async (req, res) => {
    const ignoreCooldown = Boolean(req.body?.ignoreCooldown);
    const preview = await previewCompactionCandidates(prisma, {
      workspaceId: 'default',
      ignoreCooldown,
    });
    res.json(preview);
  });

  app.post('/api/compactor/run', adminLockGuard, async (req, res) => {
    const startMs = Date.now();
    const ignoreCooldown = req.body?.ignoreCooldown !== false;
    const actorName = typeof req.body?.actorName === 'string' ? req.body.actorName.slice(0, 80) : 'Folio Auto-Compactor';
    const result = await runCompactionSweep(
      prisma,
      {
        workspaceId: 'default',
        actorName,
        ignoreCooldown,
      },
      broadcastAgentBoardEvent
    );
    await recordAudit('compactor', 'POST', '/api/compactor/run', 200, startMs, result.summary);
    res.json(result);
  });

  const SinglePageCompactSchema = z.object({
    triggerReason: z
      .enum([
        'finished_status',
        'char_limit',
        'completed_tasks',
        'stale_age',
        'codex_mcp',
        'strict_verbatim_state',
        'manual',
      ])
      .optional(),
    compactionMode: z.enum(['auto', 'strict_verbatim_state', 'ai_digest']).optional(),
    customDigestMarkdown: z.string().max(12000).optional(),
    targetDigestChars: z.number().int().min(400).max(4000).optional(),
    shelveFromSearch: z.boolean().optional(),
    linkedSuccessorId: z.string().max(128).nullable().optional(),
    actorName: z.string().max(80).optional(),
  });

  app.post('/api/compactor/pages/:pageId/compact', adminLockGuard, async (req, res) => {
    const pageId = String(req.params.pageId || '').trim();
    const parsed = SinglePageCompactSchema.safeParse(req.body || {});
    if (!pageId || !parsed.success) {
      res.status(400).json({ error: 'Invalid compaction request.' });
      return;
    }
    const compacted = await compactPageAtomic(
      prisma,
      {
        pageId,
        actorName: parsed.data.actorName || 'Workspace Owner',
        triggerReason: parsed.data.triggerReason,
        compactionMode: parsed.data.compactionMode,
        customDigestMarkdown: parsed.data.customDigestMarkdown ?? null,
        targetDigestChars: parsed.data.targetDigestChars,
        shelveFromSearch: parsed.data.shelveFromSearch,
        linkedSuccessorId: parsed.data.linkedSuccessorId ?? null,
        forceManual: true,
        ignoreCooldown: true,
      },
      broadcastAgentBoardEvent
    );
    if (!compacted.ok) {
      res.status(compacted.status).json({ error: compacted.error });
      return;
    }
    res.json(compacted);
  });

  app.patch('/api/compactor/pages/:pageId/immunity', adminLockGuard, async (req, res) => {
    const pageId = String(req.params.pageId || '').trim();
    const compactionImmune = Boolean(req.body?.compactionImmune);
    if (!pageId) {
      res.status(400).json({ error: 'pageId required.' });
      return;
    }
    const existing = await prisma.agentDocumentIndex.findUnique({ where: { id: pageId } });
    if (existing) {
      await prisma.agentDocumentIndex.update({
        where: { id: pageId },
        data: { compactionImmune },
      });
    }
    const policy = await getOrCreateCompactionPolicy(prisma, 'default');
    const nextProtected = compactionImmune
      ? Array.from(new Set([...policy.protectedPageIds, pageId]))
      : policy.protectedPageIds.filter((id) => id !== pageId);
    await updateCompactionPolicy(prisma, { protectedPageIds: nextProtected }, 'default');
    res.json({ ok: true, pageId, compactionImmune });
  });

  app.get('/api/compactor/archives/:archiveId', async (req, res) => {
    const archiveId = String(req.params.archiveId || '').trim();
    const snap = await prisma.coldArchiveSnapshot.findUnique({ where: { id: archiveId } });
    if (!snap) {
      res.status(404).json({ error: 'Cold Archive snapshot not found.' });
      return;
    }
    const computedSha = sha256Hex(snap.verbatimMarkdown);
    res.json({
      archive: {
        id: snap.id,
        sourceKind: snap.sourceKind,
        sourceId: snap.sourceId,
        sourceTitle: snap.sourceTitle,
        sourceIcon: snap.sourceIcon,
        triggerReason: snap.triggerReason,
        actorName: snap.actorName,
        summaryEngine: snap.summaryEngine,
        originalChars: snap.originalChars,
        digestChars: snap.digestChars,
        savedChars: Math.max(0, snap.originalChars - snap.digestChars),
        sha256Hash: snap.sha256Hash,
        sha256Verified: computedSha === snap.sha256Hash,
        verbatimMarkdown: snap.verbatimMarkdown,
        digestMarkdown: snap.digestMarkdown,
        isShelvedFromSearch: snap.isShelvedFromSearch,
        linkedPredecessorId: snap.linkedPredecessorId,
        linkedSuccessorId: snap.linkedSuccessorId,
        restoredAt: snap.restoredAt ? snap.restoredAt.toISOString() : null,
        createdAt: snap.createdAt.toISOString(),
      },
    });
  });

  app.post('/api/compactor/archives/:archiveId/restore', adminLockGuard, async (req, res) => {
    const archiveId = String(req.params.archiveId || '').trim();
    const actorName = typeof req.body?.actorName === 'string' ? req.body.actorName.slice(0, 80) : 'Workspace Owner';
    const restored = await restoreColdArchiveSnapshotAtomic(
      prisma,
      { archiveId, actorName },
      broadcastAgentBoardEvent
    );
    if (!restored.ok) {
      res.status(restored.status).json({ error: restored.error });
      return;
    }
    res.json(restored);
  });

  // ---------------------------------------------------------------------------
  // 9D-3. UNIFIED AGENT PERMISSIONS MATRIX, PER-PROJECT OVERRIDES & DELEGATION
  // ---------------------------------------------------------------------------
  app.get('/api/permissions/actors', async (_req, res) => {
    const actors = await listPermissionActors(prisma);
    res.json({ actors });
  });

  const UpdateActorPermissionSchema = z.object({
    enabled: z.boolean().optional(),
    scopes: z.array(z.string()).optional(),
    presetId: z.enum(['read_only', 'builder', 'board_clerk', 'full_delegate']).optional(),
    allowedPageIds: z.array(z.string()).optional(),
    allowedChannels: z.array(z.string()).optional(),
    maxWritesPerHour: z.number().int().min(1).max(5000).optional(),
    requireApprovalForDestructive: z.boolean().optional(),
    name: z.string().min(2).max(80).optional(),
  });

  app.patch('/api/permissions/actors/:id', adminLockGuard, async (req, res) => {
    const parsed = UpdateActorPermissionSchema.safeParse(req.body || {});
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid permission update payload.', details: parsed.error.flatten() });
      return;
    }
    const humanAdmin: DelegationActorContext = {
      id: 'human-admin',
      clientId: 'human-admin',
      name: 'Workspace Owner',
      providerType: 'human',
      scopes: [...ALL_AGENT_CAPABILITIES],
      allowedPageIds: ['*'],
      allowedChannels: ['*'],
      maxWritesPerHour: 5000,
      enabled: true,
      isDirectHumanAdmin: true,
    };
    const result = await updateActorPermissions(prisma, req.params.id, parsed.data, humanAdmin);
    if (!result.ok) {
      res.status(result.statusCode).json({ error: result.error });
      return;
    }
    res.json({ actor: result.actor });
  });

  app.get('/api/policies/projects', async (_req, res) => {
    const overrides = await listProjectPolicyOverrides(prisma);
    res.json({ overrides });
  });

  const ProjectPolicyOverrideSchema = z.object({
    projectTitle: z.string().max(120).optional(),
    autoEnabled: z.boolean().nullable().optional(),
    maxPageChars: z.number().int().min(1500).max(250000).nullable().optional(),
    targetDigestChars: z.number().int().min(400).max(4000).nullable().optional(),
    staleDays: z.number().int().min(1).max(365).nullable().optional(),
    editCooldownMinutes: z.number().int().min(0).max(1440).nullable().optional(),
    retirementWaitHours: z.number().int().min(1).max(168).nullable().optional(),
    activeCap: z.number().int().min(1).max(200).nullable().optional(),
    maxDetailsChars: z.number().int().min(100).max(2000).nullable().optional(),
    ownerPageStateMaxChars: z.number().int().min(300).max(10000).nullable().optional(),
    ownerPageBodyMaxChars: z.number().int().min(5000).max(200000).nullable().optional(),
    queueMaxChars: z.number().int().min(1000).max(50000).nullable().optional(),
    requireApprovalForRetirement: z.boolean().nullable().optional(),
    protectedPatterns: z.array(z.string().min(1).max(80)).max(50).nullable().optional(),
  });

  app.put('/api/policies/projects/:projectId', adminLockGuard, async (req, res) => {
    const projectId = String(req.params.projectId || '').trim();
    const parsed = ProjectPolicyOverrideSchema.safeParse(req.body || {});
    if (!projectId || !parsed.success) {
      res.status(400).json({ error: 'Invalid per-project policy override payload.' });
      return;
    }
    const { override, receipt } = await upsertProjectPolicyOverride(prisma, projectId, parsed.data, {
      id: 'human-admin',
      name: 'Workspace Owner',
      recordReceipt: true,
    });
    res.json({ override, receipt });
  });

  app.delete('/api/policies/projects/:projectId', adminLockGuard, async (req, res) => {
    const projectId = String(req.params.projectId || '').trim();
    const result = await deleteProjectPolicyOverride(prisma, projectId, {
      id: 'human-admin',
      name: 'Workspace Owner',
      recordReceipt: true,
    });
    res.json(result);
  });

  const DelegateRequestSchema = z.object({
    instruction: z.string().min(2).max(4000),
    history: z
      .array(z.object({ role: z.enum(['user', 'model']), text: z.string().max(2500) }))
      .max(12)
      .optional(),
  });

  app.post('/api/ai/delegate', adminLockGuard, async (req, res) => {
    const startMs = Date.now();
    const parsed = DelegateRequestSchema.safeParse(req.body || {});
    if (!parsed.success) {
      res.status(400).json({ error: 'Please provide an instruction for Folio Delegate.' });
      return;
    }
    try {
      const outcome = await runInAppDelegationCopilot(prisma, {
        instruction: parsed.data.instruction,
        history: parsed.data.history,
        onBoardEvent: broadcastAgentBoardEvent,
      });
      await recordAudit(
        'folio-delegate',
        'POST',
        '/api/ai/delegate',
        200,
        startMs,
        `Delegate (${outcome.receipts.length} receipts, ${outcome.blockedActions.length} blocked)`
      );
      res.json(outcome);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Delegation failed';
      await recordAudit('folio-delegate', 'POST', '/api/ai/delegate', 500, startMs, message);
      res.status(500).json({ error: message });
    }
  });

  const DirectDelegatedToolSchema = z.object({
    toolName: z.string().min(2).max(80),
    args: z.record(z.string(), z.unknown()).default({}),
  });

  app.post('/api/delegation/execute-tool', adminLockGuard, async (req, res) => {
    const parsed = DirectDelegatedToolSchema.safeParse(req.body || {});
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid tool execution payload.' });
      return;
    }
    const copilotActor = await getInAppCopilotContext(prisma);
    const result = await executeDelegatedTool(prisma, {
      actor: copilotActor,
      toolName: parsed.data.toolName,
      args: parsed.data.args,
      onBoardEvent: broadcastAgentBoardEvent,
    });
    res.status(result.statusCode).json(result);
  });

  app.get('/api/delegation/receipts', async (req, res) => {
    const limit = Number(req.query.limit) || 40;
    const receipts = await listDelegationReceipts(prisma, limit);
    res.json({ receipts });
  });

  app.post('/api/delegation/receipts/:id/undo', adminLockGuard, async (req, res) => {
    const startMs = Date.now();
    const result = await undoDelegationReceipt(
      prisma,
      req.params.id,
      'Workspace Owner',
      broadcastAgentBoardEvent
    );
    if (!result.ok) {
      res.status(result.statusCode).json({ error: result.error });
      return;
    }
    await recordAudit('folio-delegate', 'POST', `/api/delegation/receipts/${req.params.id}/undo`, 200, startMs, result.restoredSummary);
    res.json(result);
  });

  // ---------------------------------------------------------------------------
  // 9D-2. UNIVERSAL GUARDRAILS, DRIFT INCIDENTS, ATOMIC LOCKS & EXTERNAL GATES
  // ---------------------------------------------------------------------------
  app.get('/api/guardrails/overview', async (_req, res) => {
    const overview = await getGuardrailsOverview(prisma);
    res.json(overview);
  });

  app.get('/api/guardrails/rules', async (req, res) => {
    const projectId = typeof req.query.projectId === 'string' ? req.query.projectId : undefined;
    const rules = await listEnforcementRules(prisma, { projectId });
    res.json({ rules });
  });

  app.post('/api/guardrails/rules', adminLockGuard, async (req, res) => {
    const startMs = Date.now();
    const body = (req.body || {}) as Record<string, unknown>;
    const result = await upsertEnforcementRule(prisma, {
      projectId: typeof body.projectId === 'string' ? body.projectId : 'global',
      name: String(body.name || ''),
      description: typeof body.description === 'string' ? body.description : '',
      ruleType: String(body.ruleType || ''),
      enforcementPlane: typeof body.enforcementPlane === 'string' ? body.enforcementPlane : undefined,
      targetActions:
        Array.isArray(body.targetActions) || typeof body.targetActions === 'string'
          ? (body.targetActions as string[] | string)
          : undefined,
      config:
        body.config && typeof body.config === 'object' && !Array.isArray(body.config)
          ? (body.config as Record<string, unknown>)
          : {},
      severity: typeof body.severity === 'string' ? body.severity : 'block',
      enabled: typeof body.enabled === 'boolean' ? body.enabled : true,
      createdBy: 'Workspace Owner',
    });
    if (!result.ok) {
      res.status(result.statusCode).json({ error: result.error });
      return;
    }
    // Optional: promote & link an incident atomically when created from an incident
    if (typeof body.linkIncidentId === 'string' && body.linkIncidentId.trim()) {
      await upsertGuardrailIncident(prisma, {
        id: body.linkIncidentId.trim(),
        linkedRuleId: result.rule.id,
        status: result.rule.enabled ? 'enforced' : 'agreed',
      });
    }
    await recordAudit('guardrails', 'POST', '/api/guardrails/rules', 201, startMs, `Created rule ${result.rule.name}`);
    res.status(201).json({ rule: result.rule });
  });

  app.patch('/api/guardrails/rules/:id', adminLockGuard, async (req, res) => {
    const startMs = Date.now();
    const body = (req.body || {}) as Record<string, unknown>;
    const result = await upsertEnforcementRule(prisma, {
      id: req.params.id,
      projectId: typeof body.projectId === 'string' ? body.projectId : undefined,
      name: typeof body.name === 'string' ? body.name : '',
      description: typeof body.description === 'string' ? body.description : undefined,
      ruleType: typeof body.ruleType === 'string' ? body.ruleType : '',
      enforcementPlane: typeof body.enforcementPlane === 'string' ? body.enforcementPlane : undefined,
      targetActions:
        Array.isArray(body.targetActions) || typeof body.targetActions === 'string'
          ? (body.targetActions as string[] | string)
          : undefined,
      config:
        body.config && typeof body.config === 'object' && !Array.isArray(body.config)
          ? (body.config as Record<string, unknown>)
          : undefined,
      severity: typeof body.severity === 'string' ? body.severity : undefined,
      enabled: typeof body.enabled === 'boolean' ? body.enabled : undefined,
    });
    if (!result.ok) {
      res.status(result.statusCode).json({ error: result.error });
      return;
    }
    await recordAudit('guardrails', 'PATCH', `/api/guardrails/rules/${req.params.id}`, 200, startMs, `Updated rule ${result.rule.name}`);
    res.json({ rule: result.rule });
  });

  app.delete('/api/guardrails/rules/:id', adminLockGuard, async (req, res) => {
    const startMs = Date.now();
    const result = await deleteEnforcementRule(prisma, req.params.id);
    if (!result.ok) {
      res.status(result.statusCode).json({ error: result.error });
      return;
    }
    await recordAudit('guardrails', 'DELETE', `/api/guardrails/rules/${req.params.id}`, 200, startMs, `Deleted rule ${result.deleted.name}`);
    res.json(result);
  });

  app.get('/api/guardrails/incidents', async (req, res) => {
    const projectId = typeof req.query.projectId === 'string' ? req.query.projectId : undefined;
    const incidents = await listGuardrailIncidents(prisma, projectId);
    res.json({ incidents });
  });

  app.post('/api/guardrails/incidents', adminLockGuard, async (req, res) => {
    const startMs = Date.now();
    const body = (req.body || {}) as Record<string, unknown>;
    const result = await upsertGuardrailIncident(prisma, {
      projectId: typeof body.projectId === 'string' ? body.projectId : 'global',
      title: typeof body.title === 'string' ? body.title : '',
      summary: typeof body.summary === 'string' ? body.summary : '',
      causedBy: typeof body.causedBy === 'string' ? body.causedBy : 'Process',
      raisedBy: typeof body.raisedBy === 'string' ? body.raisedBy : 'Workspace Owner',
      evidence: typeof body.evidence === 'string' ? body.evidence : '',
      impact: typeof body.impact === 'string' ? body.impact : '',
      counterpartyResponse:
        typeof body.counterpartyResponse === 'string' ? body.counterpartyResponse : '',
      agreedRule: typeof body.agreedRule === 'string' ? body.agreedRule : '',
      enforcementMode: typeof body.enforcementMode === 'string' ? body.enforcementMode : undefined,
      linkedRuleId: typeof body.linkedRuleId === 'string' ? body.linkedRuleId : null,
      status: typeof body.status === 'string' ? body.status : 'open',
    });
    if (!result.ok) {
      res.status(result.statusCode).json({ error: result.error });
      return;
    }
    await recordAudit('guardrails', 'POST', '/api/guardrails/incidents', 201, startMs, `Logged ${result.incident.code}`);
    res.status(201).json({ incident: result.incident });
  });

  app.patch('/api/guardrails/incidents/:id', adminLockGuard, async (req, res) => {
    const startMs = Date.now();
    const body = (req.body || {}) as Record<string, unknown>;
    const result = await upsertGuardrailIncident(prisma, {
      id: req.params.id,
      projectId: typeof body.projectId === 'string' ? body.projectId : undefined,
      title: typeof body.title === 'string' ? body.title : undefined,
      summary: typeof body.summary === 'string' ? body.summary : undefined,
      causedBy: typeof body.causedBy === 'string' ? body.causedBy : undefined,
      raisedBy: typeof body.raisedBy === 'string' ? body.raisedBy : undefined,
      evidence: typeof body.evidence === 'string' ? body.evidence : undefined,
      impact: typeof body.impact === 'string' ? body.impact : undefined,
      counterpartyResponse:
        typeof body.counterpartyResponse === 'string' ? body.counterpartyResponse : undefined,
      agreedRule: typeof body.agreedRule === 'string' ? body.agreedRule : undefined,
      enforcementMode: typeof body.enforcementMode === 'string' ? body.enforcementMode : undefined,
      linkedRuleId:
        body.linkedRuleId === null || typeof body.linkedRuleId === 'string'
          ? (body.linkedRuleId as string | null)
          : undefined,
      status: typeof body.status === 'string' ? body.status : undefined,
    });
    if (!result.ok) {
      res.status(result.statusCode).json({ error: result.error });
      return;
    }
    await recordAudit('guardrails', 'PATCH', `/api/guardrails/incidents/${req.params.id}`, 200, startMs, `Updated ${result.incident.code} -> ${result.incident.status}`);
    res.json({ incident: result.incident });
  });

  // Helper that allows either an authenticated Bearer agent key (with required capabilities) OR Workspace Admin UI
  const authorizeHookOrAdmin = async (
    req: Request,
    res: Response,
    requiredCaps: Array<'policy:read' | 'board:write' | 'pages:write' | 'policy:write'>
  ): Promise<{ authorized: true; actorName: string; isDirectHumanAdmin: boolean } | { authorized: false }> => {
    const authHeader = req.get('authorization') || '';
    if (authHeader.toLowerCase().startsWith('bearer ')) {
      const tokenAuth = await verifyBearerToken(req);
      if (!tokenAuth) {
        res.status(401).json({ error: 'Unauthorized: invalid or expired Bearer token.' });
        return { authorized: false };
      }
      const allowed = requiredCaps.some((cap) => hasCapability(tokenAuth.scopes, cap));
      if (!allowed) {
        res.status(403).json({
          error: `Forbidden: token requires one of [${requiredCaps.join(', ')}].`,
        });
        return { authorized: false };
      }
      return {
        authorized: true,
        actorName: tokenAuth.clientName || tokenAuth.providerType,
        isDirectHumanAdmin: false,
      };
    }

    // No Bearer token: delegate directly to existing adminLockGuard middleware
    let passedAdmin = false;
    await adminLockGuard(req, res, () => {
      passedAdmin = true;
    });
    if (!passedAdmin) {
      return { authorized: false };
    }
    return { authorized: true, actorName: 'Workspace Owner', isDirectHumanAdmin: true };
  };

  app.get('/api/guardrails/locks', async (req, res) => {
    const projectId = typeof req.query.projectId === 'string' ? req.query.projectId : undefined;
    const includeExpired = req.query.includeExpired === '1' || req.query.includeExpired === 'true';
    const locks = await listActiveResourceLocks(prisma, { projectId, includeExpired });
    res.json({ locks });
  });

  app.post('/api/guardrails/locks/acquire', async (req, res) => {
    const startMs = Date.now();
    const caller = await authorizeHookOrAdmin(req, res, ['board:write', 'policy:write']);
    if (!caller.authorized) return;
    const body = (req.body || {}) as Record<string, unknown>;
    const result = await acquireResourceLock(prisma, {
      projectId: typeof body.projectId === 'string' ? body.projectId : 'global',
      lockKey: String(body.lockKey || ''),
      holderActor:
        caller.isDirectHumanAdmin && typeof body.holderActor === 'string' && body.holderActor.trim()
          ? body.holderActor.trim()
          : caller.actorName,
      purpose: typeof body.purpose === 'string' ? body.purpose : '',
      ttlMinutes: typeof body.ttlMinutes === 'number' ? body.ttlMinutes : 30,
      leaseMode: body.leaseMode === 'shared_read' ? 'shared_read' : 'exclusive',
      force: Boolean(body.force),
      isDirectHumanAdmin: caller.isDirectHumanAdmin,
    });
    await recordAudit(
      caller.actorName,
      'POST',
      '/api/guardrails/locks/acquire',
      result.ok ? 200 : result.statusCode,
      startMs,
      `Acquire lock ${String(body.lockKey || '')}`
    );
    if (!result.ok) {
      res.status(result.statusCode).json({
        error: result.error,
        code: result.code,
        currentLock: result.currentLock,
      });
      return;
    }
    res.json({ ok: true, lock: result.lock, renewed: result.renewed });
  });

  app.post('/api/guardrails/locks/release', async (req, res) => {
    const startMs = Date.now();
    const caller = await authorizeHookOrAdmin(req, res, ['board:write', 'policy:write']);
    if (!caller.authorized) return;
    const body = (req.body || {}) as Record<string, unknown>;
    const result = await releaseResourceLock(prisma, {
      id: typeof body.id === 'string' ? body.id : undefined,
      projectId: typeof body.projectId === 'string' ? body.projectId : 'global',
      lockKey: typeof body.lockKey === 'string' ? body.lockKey : undefined,
      actor:
        caller.isDirectHumanAdmin && typeof body.actor === 'string' && body.actor.trim()
          ? body.actor.trim()
          : caller.actorName,
      force: Boolean(body.force),
      isDirectHumanAdmin: caller.isDirectHumanAdmin,
    });
    await recordAudit(
      caller.actorName,
      'POST',
      '/api/guardrails/locks/release',
      result.ok ? 200 : result.statusCode,
      startMs,
      `Release lock ${String(body.lockKey || body.id || '')}`
    );
    if (!result.ok) {
      res.status(result.statusCode).json({ error: result.error });
      return;
    }
    res.json({ ok: true, released: result.released });
  });

  app.get('/api/gates/proofs', async (req, res) => {
    const projectId = typeof req.query.projectId === 'string' ? req.query.projectId : undefined;
    const limit = Number(req.query.limit) || 40;
    const proofs = await listGateProofReceipts(prisma, { projectId, limit });
    res.json({ proofs });
  });

  app.post('/api/gates/proofs', async (req, res) => {
    const startMs = Date.now();
    const caller = await authorizeHookOrAdmin(req, res, ['board:write', 'pages:write', 'policy:write']);
    if (!caller.authorized) return;
    const body = (req.body || {}) as Record<string, unknown>;
    const result = await recordGateProofReceipt(prisma, {
      projectId: typeof body.projectId === 'string' ? body.projectId : 'global',
      proofKind: String(body.proofKind || ''),
      proofTier: typeof body.proofTier === 'string' ? body.proofTier : undefined,
      builderActor: typeof body.builderActor === 'string' ? body.builderActor : undefined,
      subjectRef: String(body.subjectRef || ''),
      status: typeof body.status === 'string' ? body.status : 'passed',
      source: typeof body.source === 'string' ? body.source : 'hook',
      summary: typeof body.summary === 'string' ? body.summary : '',
      metrics:
        body.metrics && typeof body.metrics === 'object' && !Array.isArray(body.metrics)
          ? (body.metrics as Record<string, unknown>)
          : {},
      recordedBy:
        caller.isDirectHumanAdmin && typeof body.recordedBy === 'string' && body.recordedBy.trim()
          ? body.recordedBy.trim()
          : caller.actorName,
    });
    await recordAudit(
      caller.actorName,
      'POST',
      '/api/gates/proofs',
      result.ok ? 201 : result.statusCode,
      startMs,
      `Proof ${String(body.proofKind || '')} (${String(body.status || 'passed')})`
    );
    if (!result.ok) {
      res.status(result.statusCode).json({ error: result.error, code: result.code });
      return;
    }
    res.status(201).json({ ok: true, proof: result.proof });
  });

  // ---------------------------------------------------------------------------
  // Phase 1 Recursive Autonomy Pilot Control Plane (`/api/autonomy/*`)
  // ---------------------------------------------------------------------------

  app.get('/api/autonomy/overview', async (req, res) => {
    const projectId = typeof req.query.projectId === 'string' ? req.query.projectId : undefined;
    const overview = await getAutonomyPilotOverview(prisma, projectId);
    res.json(overview);
  });

  app.get('/api/autonomy/manifest', async (req, res) => {
    const projectId = typeof req.query.projectId === 'string' ? req.query.projectId : undefined;
    const manifest = await getPinnedBootstrapManifest(prisma, projectId);
    res.json({ ok: true, manifest });
  });

  app.patch('/api/autonomy/config', adminLockGuard, async (req, res) => {
    const startMs = Date.now();
    const body = (req.body || {}) as Record<string, unknown>;
    const result = await updateAutonomyPilotConfig(prisma, {
      projectId: typeof body.projectId === 'string' ? body.projectId : undefined,
      pilotRepo: typeof body.pilotRepo === 'string' ? body.pilotRepo : undefined,
      dailyBudgetUsd: typeof body.dailyBudgetUsd === 'number' ? body.dailyBudgetUsd : undefined,
      dailyTokenCap: typeof body.dailyTokenCap === 'number' ? body.dailyTokenCap : undefined,
      maxEquivalentFailures:
        typeof body.maxEquivalentFailures === 'number' ? body.maxEquivalentFailures : undefined,
      threeStrikeThreshold:
        typeof body.threeStrikeThreshold === 'number' ? body.threeStrikeThreshold : undefined,
      protectedPaths: Array.isArray(body.protectedPaths)
        ? body.protectedPaths.map((p) => String(p))
        : undefined,
      independentVerifiers: Array.isArray(body.independentVerifiers)
        ? body.independentVerifiers.map((v) => String(v))
        : undefined,
      willowFixesApplied:
        typeof body.willowFixesApplied === 'boolean' ? body.willowFixesApplied : undefined,
      repinHashes: Boolean(body.repinHashes),
    });
    await recordAudit(
      'workspace',
      'PATCH',
      '/api/autonomy/config',
      result.ok ? 200 : result.statusCode,
      startMs,
      `Update Autonomy Pilot config${body.repinHashes ? ' (re-pinned SHA-256)' : ''}`
    );
    if (!result.ok) {
      res.status(result.statusCode).json({ ok: false, error: result.error });
      return;
    }
    res.json({ ok: true, manifest: result.manifest });
  });

  app.post('/api/autonomy/metrics', async (req, res) => {
    const startMs = Date.now();
    const caller = await authorizeHookOrAdmin(req, res, ['board:write', 'policy:write']);
    if (!caller.authorized) return;
    const body = (req.body || {}) as Record<string, unknown>;
    const result = await recordAutonomyMetricEntry(prisma, {
      projectId: typeof body.projectId === 'string' ? body.projectId : undefined,
      taskKey: String(body.taskKey || ''),
      actor:
        caller.isDirectHumanAdmin && typeof body.actor === 'string' && body.actor.trim()
          ? body.actor.trim()
          : caller.actorName,
      lane: typeof body.lane === 'string' ? body.lane : 'full',
      coordinationTokens: Number(body.coordinationTokens ?? 0),
      buildTokens: Number(body.buildTokens ?? 0),
      costUsd: Number(body.costUsd ?? 0),
      wallSeconds: Number(body.wallSeconds ?? 0),
      reworkRounds: Number(body.reworkRounds ?? 0),
      escapedDefects: Number(body.escapedDefects ?? 0),
      falseCompletionBlocked: Number(body.falseCompletionBlocked ?? 0),
      equivalentFailureCount: Number(body.equivalentFailureCount ?? 0),
      outcome: typeof body.outcome === 'string' ? body.outcome : 'VERIFIED',
      componentKey: typeof body.componentKey === 'string' ? body.componentKey : '',
      notes: typeof body.notes === 'string' ? body.notes : '',
    });
    await recordAudit(
      caller.actorName,
      'POST',
      '/api/autonomy/metrics',
      result.ok ? 201 : result.statusCode,
      startMs,
      `Record autonomy metric (${String(body.taskKey || '')})`
    );
    if (!result.ok) {
      res.status(result.statusCode).json({ ok: false, error: result.error });
      return;
    }
    res.status(201).json({ ok: true, entry: result.entry });
  });

  app.post('/api/autonomy/failures', async (req, res) => {
    const startMs = Date.now();
    const caller = await authorizeHookOrAdmin(req, res, ['board:write', 'policy:write']);
    if (!caller.authorized) return;
    const body = (req.body || {}) as Record<string, unknown>;
    const result = await recordTaskFailureAttempt(prisma, {
      projectId: typeof body.projectId === 'string' ? body.projectId : undefined,
      taskKey: String(body.taskKey || ''),
      componentKey: typeof body.componentKey === 'string' ? body.componentKey : '',
      failureSignature: String(body.failureSignature || ''),
      actor:
        caller.isDirectHumanAdmin && typeof body.actor === 'string' && body.actor.trim()
          ? body.actor.trim()
          : caller.actorName,
      summary: typeof body.summary === 'string' ? body.summary : '',
      approachChanged: Boolean(body.approachChanged),
    });
    await recordAudit(
      caller.actorName,
      'POST',
      '/api/autonomy/failures',
      result.ok ? result.statusCode : result.statusCode,
      startMs,
      `Task failure attempt (${String(body.taskKey || '')})`
    );
    if (!result.ok) {
      res.status(result.statusCode).json({ ok: false, error: result.error });
      return;
    }
    res.status(result.statusCode).json(result);
  });

  app.post('/api/autonomy/locks/reassign', adminLockGuard, async (req, res) => {
    const startMs = Date.now();
    const body = (req.body || {}) as Record<string, unknown>;
    const result = await reassignOrphanedResourceLock(prisma, {
      lockId: String(body.lockId || ''),
      newHolderActor: String(body.newHolderActor || ''),
      reason: String(body.reason || ''),
      ttlMinutes: typeof body.ttlMinutes === 'number' ? body.ttlMinutes : 30,
      reassignedBy:
        typeof body.reassignedBy === 'string' && body.reassignedBy.trim()
          ? body.reassignedBy.trim()
          : 'human-ken',
    });
    await recordAudit(
      'workspace',
      'POST',
      '/api/autonomy/locks/reassign',
      result.ok ? 200 : result.statusCode,
      startMs,
      `Audited lease reassignment (${String(body.lockId || '')} -> ${String(body.newHolderActor || '')})`
    );
    if (!result.ok) {
      res.status(result.statusCode).json({ ok: false, error: result.error });
      return;
    }
    res.json(result);
  });

  app.post('/api/autonomy/disputes', async (req, res) => {
    const startMs = Date.now();
    const caller = await authorizeHookOrAdmin(req, res, ['board:write', 'policy:write']);
    if (!caller.authorized) return;
    const body = (req.body || {}) as Record<string, unknown>;
    const result = await raiseTestDispute(prisma, {
      projectId: typeof body.projectId === 'string' ? body.projectId : undefined,
      threadId: typeof body.threadId === 'string' ? body.threadId : undefined,
      testPath: String(body.testPath || ''),
      reason: String(body.reason || ''),
      actor:
        caller.isDirectHumanAdmin && typeof body.actor === 'string' && body.actor.trim()
          ? body.actor.trim()
          : caller.actorName,
    });
    await recordAudit(
      caller.actorName,
      'POST',
      '/api/autonomy/disputes',
      result.ok ? 201 : result.statusCode,
      startMs,
      `Raise TEST_DISPUTED (${String(body.testPath || '')})`
    );
    if (!result.ok) {
      res.status(result.statusCode).json({ ok: false, error: result.error });
      return;
    }
    res.status(201).json(result);
  });

  app.post('/api/autonomy/compliance/run', async (req, res) => {
    const projectId =
      typeof req.body?.projectId === 'string'
        ? req.body.projectId
        : typeof req.query.projectId === 'string'
        ? req.query.projectId
        : undefined;
    const complianceMatrix = await runLiveComplianceMatrix(prisma, projectId);
    res.json({ ok: true, complianceMatrix });
  });

  app.post('/api/gates/check', async (req, res) => {
    const startMs = Date.now();
    const caller = await authorizeHookOrAdmin(req, res, ['policy:read', 'board:write', 'policy:write']);
    if (!caller.authorized) return;
    const body = (req.body || {}) as Record<string, unknown>;
    const action = String(body.action || '').trim();
    if (!action) {
      res.status(400).json({ error: 'action is required (e.g. "deploy", "git_push", "create_handoff_thread").' });
      return;
    }
    const plane = String(body.plane || 'external_hook') === 'folio_mcp' ? 'folio_mcp' : 'external_hook';
    const result = await evaluateLiveGate(prisma, {
      plane,
      projectId: typeof body.projectId === 'string' ? body.projectId : 'global',
      action,
      actor:
        typeof body.actor === 'string' && body.actor.trim()
          ? body.actor.trim()
          : caller.actorName,
      subjectRef: typeof body.subjectRef === 'string' ? body.subjectRef : null,
      payload:
        body.payload && typeof body.payload === 'object' && !Array.isArray(body.payload)
          ? (body.payload as Record<string, unknown>)
          : {},
      recordMetrics: body.dryRun === true ? false : true,
    });
    await recordAudit(
      result.actor,
      'POST',
      '/api/gates/check',
      result.statusCode,
      startMs,
      `Gate check ${plane}:${action} -> ${result.allowed ? 'ALLOWED' : 'BLOCKED'}`
    );
    res.status(result.statusCode).json(result);
  });

  // ---------------------------------------------------------------------------
  // 9D-3. SINGLE-BOARD FORCED AWARENESS MISSION CONTROL & ANTI-500KB MONOLITH SHARDER
  // ---------------------------------------------------------------------------
  app.get('/api/mission-control/overview', async (req, res) => {
    const projectId =
      typeof req.query.projectId === 'string' && req.query.projectId.trim()
        ? req.query.projectId.trim()
        : 'x4_AiLive';
    const overview = await getMissionControlOverview(prisma, projectId);
    res.json(overview);
  });

  app.post('/api/mission-control/bootstrap', async (req, res) => {
    const startMs = Date.now();
    const caller = await authorizeHookOrAdmin(req, res, ['board:write', 'policy:write', 'pages:write']);
    if (!caller.authorized) return;

    const body = (req.body || {}) as Record<string, unknown>;
    const actor =
      typeof body.actor === 'string' && body.actor.trim()
        ? body.actor.trim()
        : caller.actorName;
    const projectId =
      typeof body.projectId === 'string' && body.projectId.trim()
        ? body.projectId.trim()
        : 'x4_AiLive';
    const bootstrapped = await bootstrapAgentSessionAwareness(prisma, {
      projectId,
      actor,
      clientLabel:
        typeof body.clientLabel === 'string' && body.clientLabel.trim()
          ? body.clientLabel.trim()
          : caller.isDirectHumanAdmin
            ? 'Mission Control Dashboard'
            : caller.actorName,
      ttlMinutes: typeof body.ttlMinutes === 'number' ? body.ttlMinutes : 240,
    });
    await recordAudit(
      actor,
      'POST',
      '/api/mission-control/bootstrap',
      200,
      startMs,
      `Bootstrapped awareness session (${actor} @ ${bootstrapped.packet.projectId}) -> ${bootstrapped.packet.awarenessToken}`
    );
    res.json(bootstrapped);
  });

  app.post('/api/mission-control/shard-monolith', async (req, res) => {
    const startMs = Date.now();
    const caller = await authorizeHookOrAdmin(req, res, ['pages:write', 'board:write', 'policy:write']);
    if (!caller.authorized) return;

    const body = (req.body || {}) as Record<string, unknown>;
    const result = await ingestAndShardMonolith(prisma, {
      projectId: typeof body.projectId === 'string' ? body.projectId : 'x4_AiLive',
      sourceTitle: String(body.sourceTitle || ''),
      targetPageId: typeof body.targetPageId === 'string' ? body.targetPageId : null,
      rawMarkdown: String(body.rawMarkdown || ''),
      actor:
        typeof body.actor === 'string' && body.actor.trim()
          ? body.actor.trim()
          : caller.actorName,
      promoteThreads: body.promoteThreads !== false,
    });
    await recordAudit(
      caller.actorName,
      'POST',
      '/api/mission-control/shard-monolith',
      result.ok ? 201 : result.statusCode,
      startMs,
      result.ok
        ? `Sharded monolith ${result.receipt.sourceTitle} -> ${result.receipt.archiveId} (-${result.receipt.savedPercent}%)`
        : `Shard monolith rejected: ${result.error}`
    );
    if (!result.ok) {
      res.status(result.statusCode).json({ error: result.error });
      return;
    }
    res.status(201).json(result);
  });

  app.post('/api/mission-control/sync-notion-board', adminLockGuard, async (req, res) => {
    const startMs = Date.now();
    const body = (req.body || {}) as Record<string, unknown>;
    const pageIds = Array.isArray(body.pageIds)
      ? body.pageIds.map((p) => String(p || '').trim()).filter(Boolean)
      : undefined;
    const searchQuery = typeof body.searchQuery === 'string' ? body.searchQuery : undefined;
    const syncRes = await syncNotionMissionControlBoards(prisma, { pageIds, searchQuery });
    await recordAudit(
      'notion_sync',
      'POST',
      '/api/mission-control/sync-notion-board',
      syncRes.statusCode,
      startMs,
      syncRes.message
    );
    res.status(syncRes.statusCode).json(syncRes);
  });

  // Periodic background auto-compaction check (respects 30m active-edit cooldown and Keep Full immunity)
  let autoCompactorRunning = false;
  setInterval(() => {
    if (autoCompactorRunning) return;
    autoCompactorRunning = true;
    void (async () => {
      try {
        const policy = await getOrCreateCompactionPolicy(prisma, 'default');
        if (!policy.autoEnabled) return;
        const lastMs = policy.lastSweepAt ? new Date(policy.lastSweepAt).getTime() : 0;
        if (Date.now() - lastMs < policy.sweepIntervalMinutes * 60_000) return;
        await runCompactionSweep(
          prisma,
          {
            workspaceId: 'default',
            actorName: 'Folio Scheduled Compactor',
            ignoreCooldown: false,
          },
          broadcastAgentBoardEvent
        );
      } catch {
        // Non-fatal background sweep
      } finally {
        autoCompactorRunning = false;
      }
    })();
  }, 60_000).unref();

  // ---------------------------------------------------------------------------
  // 9E. SCRIPTABLE EVENTS & TRIGGERS ENGINE
  // ---------------------------------------------------------------------------
  app.get('/api/triggers', async (_req, res) => {
    const [rules, executions] = await Promise.all([
      listTriggerRules(prisma),
      listTriggerExecutions(prisma),
    ]);
    res.json({ rules, executions });
  });

  const createTriggerSchema = z.object({
    name: z.string().min(2).max(120),
    description: z.string().max(300).default(''),
    eventType: z.enum([
      'thread.created',
      'thread.updated',
      'thread.blocked',
      'thread.resolved',
      'thread.message_posted',
      'status.changed',
      'block.tagged',
      'schedule.interval',
      'github.pr_merged',
      'github.issue_linked',
      'github.push',
      'page.updated',
      'clerk.run_completed',
    ]),
    conditions: z
      .array(
        z.object({
          field: z.string().min(1).max(80),
          operator: z.enum(['eq', 'neq', 'contains', 'gt', 'lt', 'in']),
          value: z.union([z.string(), z.number(), z.array(z.string())]),
        })
      )
      .default([]),
    actions: z
      .array(
        z.object({
          type: z.enum([
            'update_thread_fields',
            'post_system_comment',
            'add_clerk_flag',
            'run_board_clerk',
            'dispatch_workflow',
            'notify_webhook',
            'wait_duration',
            'move_to_board',
            'archive_row',
            'cleanup_inactive_rows',
            'update_page',
          ]),
          params: z.record(z.string(), z.union([z.string(), z.number(), z.boolean()])),
        })
      )
      .min(1),
    enabled: z.boolean().default(true),
  });

  app.post('/api/triggers', adminLockGuard, async (req, res) => {
    const parsed = createTriggerSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid event trigger rule', details: parsed.error.flatten() });
      return;
    }
    const slugBase = parsed.data.name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '') || 'trigger';
    const slug = `${slugBase}-${crypto.randomBytes(2).toString('hex')}`;
    const created = await prisma.automationTriggerRule.create({
      data: {
        slug,
        name: parsed.data.name.trim(),
        description: parsed.data.description.trim(),
        eventType: parsed.data.eventType,
        conditionsJson: JSON.stringify(parsed.data.conditions),
        actionsJson: JSON.stringify(parsed.data.actions),
        enabled: parsed.data.enabled,
      },
    });
    res.status(201).json({ id: created.id });
  });

  app.put('/api/triggers/:id', adminLockGuard, async (req, res) => {
    const parsed = createTriggerSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid workflow rule update', details: parsed.error.flatten() });
      return;
    }
    const existing = await prisma.automationTriggerRule.findUnique({ where: { id: req.params.id } });
    if (!existing) {
      res.status(404).json({ error: 'Trigger rule not found' });
      return;
    }
    const updated = await prisma.automationTriggerRule.update({
      where: { id: req.params.id },
      data: {
        name: parsed.data.name.trim(),
        description: parsed.data.description.trim(),
        eventType: parsed.data.eventType,
        conditionsJson: JSON.stringify(parsed.data.conditions),
        actionsJson: JSON.stringify(parsed.data.actions),
        enabled: parsed.data.enabled,
      },
    });
    res.json({ id: updated.id, updated: true });
  });

  app.patch('/api/triggers/:id', adminLockGuard, async (req, res) => {
    const schema = z.object({ enabled: z.boolean() });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid trigger toggle' });
      return;
    }
    await prisma.automationTriggerRule.update({
      where: { id: req.params.id },
      data: { enabled: parsed.data.enabled },
    });
    res.json({ updated: true });
  });

  app.get('/api/triggers/executions', async (req, res) => {
    const limit = Math.min(250, Math.max(10, Number(req.query.limit) || 150));
    const executions = await listTriggerExecutions(prisma, limit);
    res.json({ executions });
  });

  app.post('/api/triggers/:id/test', async (req, res) => {
    const rule = await prisma.automationTriggerRule.findUnique({ where: { id: req.params.id } });
    if (!rule) {
      res.status(404).json({ error: 'Trigger rule not found' });
      return;
    }
    const [sampleThread, samplePage] = await Promise.all([
      prisma.agentThread.findFirst({
        where: { archivedAt: null, isProtected: false },
        orderBy: { updatedAt: 'desc' },
      }),
      prisma.agentDocumentIndex.findFirst({
        orderBy: { updatedAt: 'desc' },
      }),
    ]);
    const nowIso = new Date().toISOString();
    const authorName =
      typeof req.body?.authorName === 'string' && req.body.authorName.trim()
        ? req.body.authorName.trim().slice(0, 80)
        : 'Alex Chen';
    const executions = await emitFolioEvent(prisma, {
      eventType: rule.eventType as TriggerEventType,
      ruleIdOverride: rule.id,
      payload: {
        event: { type: rule.eventType },
        timestamp: nowIso,
        author: {
          name: authorName,
          role: 'workspace-owner',
        },
        page: samplePage
          ? {
              id: samplePage.id,
              title: samplePage.title,
              updatedAt: samplePage.updatedAt.toISOString(),
            }
          : {
              id: 'page_welcome',
              title: 'Workspace Home',
              updatedAt: nowIso,
            },
        status: { to: sampleThread?.status || 'resolved' },
        block: {
          tag: 'urgent',
          type: 'callout',
          text: 'Escalate database backup check before release',
        },
        thread: sampleThread
          ? {
              id: sampleThread.id,
              title: sampleThread.title,
              kind: sampleThread.kind,
              priority: sampleThread.priority,
              status: sampleThread.status,
              toAgent: sampleThread.toAgent,
              gitBranch: sampleThread.gitBranch || 'main',
            }
          : undefined,
        github: { number: 42, title: 'Simulated PR Event', state: 'merged' },
      },
      onBoardEvent: broadcastAgentBoardEvent,
    });
    res.json({ execution: executions[0] || null });
  });

  app.delete('/api/triggers/:id', adminLockGuard, async (req, res) => {
    await prisma.automationTriggerRule.delete({ where: { id: req.params.id } }).catch(() => null);
    res.json({ deleted: true });
  });

  // ---------------------------------------------------------------------------
  // 9F. ENTERPRISE SECURITY POSTURE & OPTIONAL ADMIN PASSCODE LOCK
  // ---------------------------------------------------------------------------
  app.get('/api/security/status', async (req, res) => {
    const status = await getEnterpriseSecurityStatus(prisma, req);
    res.json({ status });
  });

  app.post('/api/security/claim-admin', async (req, res) => {
    const passcode = typeof req.body?.passcode === 'string' ? req.body.passcode.trim() : '';
    if (passcode.length < 8 || passcode.length > 128) {
      res.status(400).json({ error: 'Admin passcode must be between 8 and 128 characters.' });
      return;
    }
    const envPass = (process.env.FOLIO_ADMIN_PASSCODE || '').trim();
    if (envPass) {
      res.status(409).json({
        error: 'FOLIO_ADMIN_PASSCODE is already configured via server environment secrets.',
      });
      return;
    }
    const config = await getWorkspaceSecurityConfig(prisma);
    if (config.adminPasscodeHash) {
      res.status(409).json({ error: 'Workspace Admin Passcode has already been claimed.' });
      return;
    }
    const hash = hashPasscodeScrypt(passcode);
    await prisma.workspaceSecurityConfig.update({
      where: { id: 'default' },
      data: { adminPasscodeHash: hash, requireAdminLock: true },
    });
    const session = issueAdminSessionToken();
    res.status(201).json({
      claimed: true,
      adminToken: session.token,
      expiresAt: session.expiresAt,
      status: await getEnterpriseSecurityStatus(prisma, req),
    });
  });

  app.post('/api/security/unlock', async (req, res) => {
    const passcode = typeof req.body?.passcode === 'string' ? req.body.passcode.trim() : '';
    if (!passcode) {
      res.status(400).json({ error: 'Passcode is required.' });
      return;
    }
    const envPass = (process.env.FOLIO_ADMIN_PASSCODE || '').trim();
    const config = await getWorkspaceSecurityConfig(prisma);
    let ok = false;
    if (envPass) {
      ok = verifyEnvPasscode(passcode, envPass);
    } else if (config.adminPasscodeHash) {
      ok = verifyPasscodeScrypt(passcode, config.adminPasscodeHash);
    }
    if (!ok) {
      res.status(401).json({ error: 'Invalid Admin Passcode.' });
      return;
    }
    const session = issueAdminSessionToken();
    res.json({ unlocked: true, adminToken: session.token, expiresAt: session.expiresAt });
  });

  app.post('/api/security/logout', (req, res) => {
    revokeAdminSessionHeader(req);
    res.json({ loggedOut: true });
  });

  app.put('/api/security/policy', adminLockGuard, async (req, res) => {
    const schema = z.object({
      requireAdminLock: z.boolean().optional(),
      enforceOriginCheck: z.boolean().optional(),
      rateLimitPerMinute: z.number().int().min(20).max(1000).optional(),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid security policy' });
      return;
    }
    await getWorkspaceSecurityConfig(prisma);
    await prisma.workspaceSecurityConfig.update({
      where: { id: 'default' },
      data: parsed.data,
    });
    res.json({ status: await getEnterpriseSecurityStatus(prisma, req) });
  });

  // ---------------------------------------------------------------------------
  // 10. UNIFIED API & MCP REGISTRY (MACHINE + HUMAN + LLMS.TXT)
  // ---------------------------------------------------------------------------
  app.get('/api/registry', (req, res) => {
    const proto = req.get('x-forwarded-proto') || req.protocol || 'http';
    const host = req.get('host') || `localhost:${PORT}`;
    const origin = process.env.APP_URL && !process.env.APP_URL.includes('MY_APP_URL')
      ? process.env.APP_URL
      : `${proto}://${host}`;
    res.json(buildUnifiedApiRegistry(origin));
  });

  app.get('/api/registry/llms.txt', (req, res) => {
    const proto = req.get('x-forwarded-proto') || req.protocol || 'http';
    const host = req.get('host') || `localhost:${PORT}`;
    const origin = process.env.APP_URL && !process.env.APP_URL.includes('MY_APP_URL')
      ? process.env.APP_URL
      : `${proto}://${host}`;
    res.setHeader('Content-Type', 'text/plain; charset=utf-8');
    res.send(renderRegistryLlmsTxt(origin));
  });

  // ---------------------------------------------------------------------------
  // 11. DISCORD BOT RUNNER (GITHUB-ACTIONS-STYLE SELF-HOSTED BOT HOSTING)
  // ---------------------------------------------------------------------------
  app.get('/api/discord/bots', async (_req, res) => {
    res.json({ bots: await listDiscordBots(prisma) });
  });

  const discordBotSchema = z.object({
    name: z.string().min(2).max(80),
    description: z.string().max(400).default(''),
    mode: z.enum(['event_bridge', 'slash_command', 'scheduled_dispatch']).default('event_bridge'),
    applicationId: z.string().max(64).default(''),
    guildId: z.string().max(64).default(''),
    defaultChannelId: z.string().max(64).default(''),
    tokenSecretName: z.string().min(2).max(80).default('DISCORD_BOT_TOKEN'),
    publicKeySecret: z.string().max(80).default('DISCORD_PUBLIC_KEY'),
    commands: z
      .array(
        z.object({
          name: z.string().min(1).max(32),
          description: z.string().max(120).default(''),
          responseTemplate: z.string().min(1).max(1600),
          triggerWorkflowSlug: z.string().optional(),
        })
      )
      .default([]),
    triggerEvents: z.array(z.string()).default([]),
    scheduleMinutes: z.number().int().min(0).max(1440).default(0),
    enabled: z.boolean().default(true),
  });

  app.post('/api/discord/bots', adminLockGuard, async (req, res) => {
    const parsed = discordBotSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid Discord bot configuration', details: parsed.error.flatten() });
      return;
    }
    const baseSlug = parsed.data.name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '')
      .slice(0, 42) || 'discord-bot';
    const slug = `${baseSlug}-${crypto.randomBytes(2).toString('hex')}`;
    const created = await prisma.discordBotConfig.create({
      data: {
        slug,
        name: parsed.data.name,
        description: parsed.data.description,
        mode: parsed.data.mode,
        applicationId: parsed.data.applicationId,
        guildId: parsed.data.guildId,
        defaultChannelId: parsed.data.defaultChannelId,
        tokenSecretName: parsed.data.tokenSecretName.toUpperCase(),
        publicKeySecret: parsed.data.publicKeySecret.toUpperCase(),
        commandsJson: JSON.stringify(parsed.data.commands),
        triggerEventsJson: JSON.stringify(parsed.data.triggerEvents),
        scheduleMinutes: parsed.data.scheduleMinutes,
        enabled: parsed.data.enabled,
        status: parsed.data.enabled ? 'running' : 'paused',
      },
    });
    res.status(201).json({ id: created.id, bots: await listDiscordBots(prisma) });
  });

  app.patch('/api/discord/bots/:id', adminLockGuard, async (req, res) => {
    const parsed = discordBotSchema.partial().safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid Discord bot update' });
      return;
    }
    const d = parsed.data;
    await prisma.discordBotConfig.update({
      where: { id: req.params.id },
      data: {
        ...(d.name !== undefined ? { name: d.name } : {}),
        ...(d.description !== undefined ? { description: d.description } : {}),
        ...(d.mode !== undefined ? { mode: d.mode } : {}),
        ...(d.applicationId !== undefined ? { applicationId: d.applicationId } : {}),
        ...(d.guildId !== undefined ? { guildId: d.guildId } : {}),
        ...(d.defaultChannelId !== undefined ? { defaultChannelId: d.defaultChannelId } : {}),
        ...(d.tokenSecretName !== undefined ? { tokenSecretName: d.tokenSecretName.toUpperCase() } : {}),
        ...(d.commands !== undefined ? { commandsJson: JSON.stringify(d.commands) } : {}),
        ...(d.triggerEvents !== undefined ? { triggerEventsJson: JSON.stringify(d.triggerEvents) } : {}),
        ...(d.scheduleMinutes !== undefined ? { scheduleMinutes: d.scheduleMinutes } : {}),
        ...(d.enabled !== undefined
          ? { enabled: d.enabled, status: d.enabled ? 'running' : 'paused' }
          : {}),
      },
    });
    res.json({ bots: await listDiscordBots(prisma) });
  });

  app.delete('/api/discord/bots/:id', adminLockGuard, async (req, res) => {
    await prisma.discordBotConfig.delete({ where: { id: req.params.id } }).catch(() => null);
    res.json({ deleted: true, bots: await listDiscordBots(prisma) });
  });

  app.post('/api/discord/bots/:id/run', adminLockGuard, async (req, res) => {
    try {
      const run = await executeDiscordBotRun(prisma, req.params.id, {
        triggerType: String(req.body?.triggerType || 'manual_test'),
        commandName: typeof req.body?.commandName === 'string' ? req.body.commandName : undefined,
        authorName: typeof req.body?.authorName === 'string' ? req.body.authorName : 'workspace-user',
        liveSend: Boolean(req.body?.liveSend),
      });
      res.json({ run, bots: await listDiscordBots(prisma) });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Discord bot run failed' });
    }
  });

  app.post('/api/discord/interactions/:botId', async (req, res) => {
    try {
      const responsePayload = await handleDiscordInteraction(
        prisma,
        req.params.botId,
        (req.body || {}) as Record<string, unknown>
      );
      res.json(responsePayload);
    } catch (err) {
      res.status(404).json({ error: err instanceof Error ? err.message : 'Bot not found' });
    }
  });

  // ---------------------------------------------------------------------------
  // 12. PERSISTENT HOLD QUEUE & BACKGROUND WORKFLOW SCHEDULER
  // ---------------------------------------------------------------------------
  app.get('/api/scheduler/jobs', async (_req, res) => {
    res.json({ jobs: await listScheduledJobs(prisma) });
  });

  app.post('/api/scheduler/jobs', adminLockGuard, async (req, res) => {
    const schema = z.object({
      ruleId: z.string().min(1),
      ruleName: z.string().min(1).max(120),
      jobType: z.enum(['wait_hold', 'interval_schedule']).default('wait_hold'),
      delayMinutes: z.number().min(1).max(10080).default(360),
      payload: z.record(z.string(), z.unknown()).default({}),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid scheduled job request' });
      return;
    }
    const runAt = new Date(Date.now() + parsed.data.delayMinutes * 60_000);
    await prisma.scheduledWorkflowJob.create({
      data: {
        ruleId: parsed.data.ruleId,
        ruleName: parsed.data.ruleName,
        jobType: parsed.data.jobType,
        payloadJson: JSON.stringify(parsed.data.payload),
        runAt,
        status: 'queued',
        resultSummary: `Scheduled to run in ${parsed.data.delayMinutes}m (${runAt.toISOString()}).`,
      },
    });
    res.status(201).json({ jobs: await listScheduledJobs(prisma) });
  });

  app.post('/api/scheduler/jobs/:id/run-now', adminLockGuard, async (req, res) => {
    try {
      const job = await executeScheduledJobById(prisma, req.params.id, (evt) =>
        broadcastAgentBoardEvent(evt)
      );
      res.json({ job, jobs: await listScheduledJobs(prisma) });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Unable to execute job' });
    }
  });

  app.post('/api/scheduler/jobs/:id/cancel', adminLockGuard, async (req, res) => {
    await prisma.scheduledWorkflowJob
      .update({
        where: { id: req.params.id },
        data: { status: 'cancelled', resultSummary: 'Cancelled manually by workspace operator.' },
      })
      .catch(() => null);
    res.json({ jobs: await listScheduledJobs(prisma) });
  });

  // ---------------------------------------------------------------------------
  // 13. PAGE VERSION HISTORY & POINT-IN-TIME SNAPSHOTS
  // ---------------------------------------------------------------------------
  app.get('/api/pages/:pageId/versions', async (req, res) => {
    res.json({ versions: await listPageVersions(prisma, req.params.pageId) });
  });

  app.post('/api/pages/:pageId/versions', async (req, res) => {
    const encryptedSchema = z.object({
      snapshotMode: z.literal('encrypted_full'),
      triggerKind: z.enum(['auto', 'manual', 'pre_restore', 'pre_trash']).optional().default('manual'),
      icon: z.string().max(16).optional(),
      authorName: z.string().max(60).optional(),
      reason: z.string().max(120).optional(),
      encryptedPayload: z.string().min(16).max(2_000_000),
      payloadIv: z.string().min(8).max(128),
      keyVersion: z.number().int().min(1).max(1000).optional(),
      contentHash: z.string().regex(/^[a-f0-9]{16,64}$/i),
      pageType: z.enum(['page', 'database']).optional(),
      blockCount: z.number().int().min(0).max(50_000).optional(),
      rowCount: z.number().int().min(0).max(50_000).optional(),
    });
    const legacySchema = z.object({
      snapshotMode: z.literal('plaintext_markdown').optional().default('plaintext_markdown'),
      triggerKind: z.enum(['auto', 'manual', 'pre_restore', 'pre_trash']).optional().default('manual'),
      title: z.string().max(240),
      icon: z.string().max(16).optional(),
      markdown: z.string().max(250_000),
      authorName: z.string().max(60).optional(),
      reason: z.string().max(120).optional(),
    });

    const parsed = z.union([encryptedSchema, legacySchema]).safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid version snapshot payload' });
      return;
    }
    const result = await savePageVersionSnapshot(prisma, {
      pageId: req.params.pageId,
      ...parsed.data,
    });
    res.status(201).json({
      ...result,
      versions: await listPageVersions(prisma, req.params.pageId),
    });
  });

  // ---------------------------------------------------------------------------
  // 14. HUMAN-IN-THE-LOOP AGENT APPROVAL QUEUE
  // ---------------------------------------------------------------------------
  app.get('/api/approvals', async (_req, res) => {
    res.json({ approvals: await listPendingApprovals(prisma) });
  });

  app.post('/api/approvals/:id/decide', adminLockGuard, async (req, res) => {
    const schema = z.object({
      decision: z.enum(['approved', 'rejected']),
      decidedBy: z.string().max(60).default('Workspace Owner'),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid approval decision' });
      return;
    }
    try {
      const updated = await decidePendingApproval(
        prisma,
        req.params.id,
        parsed.data.decision,
        parsed.data.decidedBy,
        (evt) => broadcastAgentBoardEvent(evt)
      );
      res.json({ approval: updated, approvals: await listPendingApprovals(prisma) });
    } catch (err) {
      res.status(404).json({ error: err instanceof Error ? err.message : 'Approval not found' });
    }
  });

  // ---------------------------------------------------------------------------
  // 15. INBOUND GITHUB WEBHOOK RECEIVER (HMAC-SHA256)
  // ---------------------------------------------------------------------------
  app.post('/api/webhooks/github', async (req, res) => {
    const startMs = Date.now();
    const rawBody = (req as Request & { rawBody?: string }).rawBody || JSON.stringify(req.body || {});
    const eventType = String(req.get('x-github-event') || 'pull_request');
    const signatureHeader = req.get('x-hub-signature-256') || undefined;

    const result = await processInboundGitHubWebhook(prisma, {
      eventType,
      signatureHeader,
      rawBody,
      onBoardEvent: (evt) => broadcastAgentBoardEvent(evt),
    });

    await recordAudit(
      'github-webhook',
      'POST',
      '/api/webhooks/github',
      result.verified ? 200 : 401,
      startMs,
      result.summary
    );

    if (!result.verified) {
      res.status(401).json({ error: result.summary });
      return;
    }
    res.json(result);
  });

  app.post('/api/webhooks/github/simulate', adminLockGuard, async (req, res) => {
    const eventType = String(req.body?.eventType || 'pull_request');
    const testSecret = `whsec_sim_${crypto.randomBytes(8).toString('hex')}`;
    const samplePayload =
      eventType === 'issues'
        ? {
            action: 'opened',
            repository: { full_name: 'folio-hq/folio-workspace' },
            sender: { login: 'codex-swe' },
            issue: {
              number: 108,
              title: 'Verify HMAC-SHA256 inbound webhook trigger pipeline',
              state: 'open',
              user: { login: 'codex-swe' },
            },
          }
        : {
            action: 'closed',
            repository: { full_name: 'folio-hq/folio-workspace' },
            sender: { login: 'claude-architect' },
            pull_request: {
              number: 42,
              title: 'Fix WebSocket idempotent opId deduplication',
              state: 'closed',
              merged: true,
              user: { login: 'codex-swe' },
            },
          };

    const signed = createSignedTestWebhook(eventType, samplePayload, testSecret);
    const result = await processInboundGitHubWebhook(prisma, {
      eventType: signed.eventType,
      signatureHeader: signed.signatureHeader,
      rawBody: signed.rawBody,
      allowTestSecretOverride: testSecret,
      onBoardEvent: (evt) => broadcastAgentBoardEvent(evt),
    });

    res.json({
      ...result,
      signaturePreview: `${signed.signatureHeader.slice(0, 22)}…`,
    });
  });

  // ---------------------------------------------------------------------------
  // 16. ENCRYPTED BACKUP ROTATION & MASTER VAULT KEY ROTATION
  // ---------------------------------------------------------------------------
  app.get('/api/storage/backups', async (_req, res) => {
    res.json({ backups: await listBackupLogs(prisma) });
  });

  app.post('/api/storage/backups/snapshot', adminLockGuard, async (req, res) => {
    const destination = String(req.body?.destination || 'local_vault');
    const tier = (['daily', 'weekly', 'manual'].includes(String(req.body?.retentionTier))
      ? String(req.body?.retentionTier)
      : 'daily') as 'daily' | 'weekly' | 'manual';
    const created = await createAndVerifyBackupSnapshot(prisma, destination, tier);
    res.status(201).json({ backup: created, backups: await listBackupLogs(prisma) });
  });

  app.post('/api/storage/backups/rotate', adminLockGuard, async (req, res) => {
    const retainDaily = Math.max(1, Math.min(90, Number(req.body?.retainDaily ?? 7)));
    const retainWeekly = Math.max(1, Math.min(52, Number(req.body?.retainWeekly ?? 4)));
    const result = await rotateBackupSnapshots(prisma, { retainDaily, retainWeekly });
    res.json({ ...result, backups: await listBackupLogs(prisma) });
  });

  app.post('/api/vault/rotate-key', async (req, res) => {
    const schema = z.object({
      salt: z.string().min(8).max(128),
      keyFingerprint: z.string().min(8).max(64),
      verifierIv: z.string().nullable().optional(),
      verifierCipher: z.string().nullable().optional(),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid key rotation payload' });
      return;
    }
    const existing = await prisma.workspaceVault.findUnique({ where: { id: 'default' } });
    const nextVersion = (existing?.keyVersion || 1) + 1;
    const updated = await prisma.workspaceVault.upsert({
      where: { id: 'default' },
      update: {
        salt: parsed.data.salt,
        keyFingerprint: parsed.data.keyFingerprint,
        keyVersion: nextVersion,
        verifierIv: parsed.data.verifierIv ?? null,
        verifierCipher: parsed.data.verifierCipher ?? null,
      },
      create: {
        id: 'default',
        salt: parsed.data.salt,
        keyFingerprint: parsed.data.keyFingerprint,
        keyVersion: nextVersion,
        verifierIv: parsed.data.verifierIv ?? null,
        verifierCipher: parsed.data.verifierCipher ?? null,
      },
    });
    res.json({
      vault: {
        workspaceId: updated.id,
        salt: updated.salt,
        keyFingerprint: updated.keyFingerprint,
        keyVersion: updated.keyVersion,
        hasPassphrase: Boolean(updated.verifierCipher),
      },
    });
  });

  // ---------------------------------------------------------------------------
  // 16B. GOOGLE GEMINI ANTIGRAVITY DIRECT OAUTH 2.0 PKCE FLOW
  // ---------------------------------------------------------------------------
  app.get('/api/antigravity/oauth/status', async (req, res) => {
    const status = await getAntigravityOAuthStatus(prisma, req);
    res.json({ status });
  });

  app.get('/api/antigravity/oauth/url', (req, res) => {
    try {
      const payload = createAntigravityAuthorizeUrl(req);
      res.json(payload);
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Google Gemini Antigravity OAuth is not configured.',
      });
    }
  });

  const handleAntigravityOAuthCallback = async (req: Request, res: Response) => {
    const code = typeof req.query.code === 'string' ? req.query.code : '';
    const state = typeof req.query.state === 'string' ? req.query.state : '';
    const errParam =
      typeof req.query.error_description === 'string'
        ? req.query.error_description
        : typeof req.query.error === 'string'
          ? req.query.error
          : '';

    const sendPopupHtml = (ok: boolean, message: string, email?: string) => {
      const safeMsg = escapeHtml(message);
      const payloadJson = JSON.stringify(
        ok
          ? { type: 'ANTIGRAVITY_OAUTH_SUCCESS', provider: 'gemini_antigravity', email: email || '' }
          : { type: 'ANTIGRAVITY_OAUTH_ERROR', provider: 'gemini_antigravity', error: message }
      ).replace(/</g, '\\u003c');
      res.setHeader('Content-Type', 'text/html; charset=utf-8');
      res.send(`<!doctype html>
<html>
  <head><meta charset="utf-8"><title>Folio — Google Gemini Antigravity OAuth</title></head>
  <body style="font-family:system-ui,-apple-system,sans-serif;padding:32px;color:#37352F;background:#FFFFFF;">
    <h2 style="margin:0 0 8px;">${ok ? 'Google Gemini Antigravity Connected' : 'Antigravity Connection Failed'}</h2>
    <p style="margin:0;color:#787774;font-size:14px;">${safeMsg}</p>
    <script>
      if (window.opener) {
        window.opener.postMessage(${payloadJson}, '*');
        setTimeout(function() { window.close(); }, 350);
      } else {
        window.location.href = '/';
      }
    </script>
  </body>
</html>`);
    };

    if (errParam) {
      sendPopupHtml(false, errParam);
      return;
    }

    const stateMeta = state ? consumeAntigravityOAuthState(state) : null;
    if (!code || !stateMeta) {
      sendPopupHtml(false, 'Invalid or expired OAuth state. Please start the Antigravity login again from Folio Settings.');
      return;
    }

    try {
      const account = await completeAntigravityOAuthCallback(prisma, code, stateMeta);
      sendPopupHtml(
        true,
        `Connected as ${account.email}. Direct Gemini Antigravity routing is now active.`,
        account.email
      );
    } catch (err) {
      sendPopupHtml(false, err instanceof Error ? err.message : 'Unable to complete Google Gemini OAuth.');
    }
  };

  app.get(['/api/oauth/antigravity/callback', '/api/oauth/antigravity/callback/'], handleAntigravityOAuthCallback);

  app.delete('/api/antigravity/oauth/connection', adminLockGuard, async (req, res) => {
    await disconnectAntigravityOAuth(prisma);
    res.json({ disconnected: true, status: await getAntigravityOAuthStatus(prisma, req) });
  });

  // ---------------------------------------------------------------------------
  // 16C. HOSTED EXTERNAL APPLICATION DATABASES (AI GAME MEMORY, GRAPH & BOARD)
  // ---------------------------------------------------------------------------
  app.get('/api/ext-db/databases', async (_req, res) => {
    res.json({ databases: await listExternalDatabases(prisma) });
  });

  const createExternalDbSchema = z.object({
    name: z.string().min(2).max(96),
    appType: z.enum(['ai_game_memory', 'agent_state', 'telemetry', 'custom']).default('ai_game_memory'),
    description: z.string().max(400).default(''),
    securityMode: z
      .enum(['ed25519_ssh_sig', 'ssh_tunnel_only', 'hmac_sha256_timestamp'])
      .default('ed25519_ssh_sig'),
    ipAllowlist: z.array(z.string().max(64)).default(['127.0.0.1', '::1']),
    requireTimestampWindowSec: z.number().int().min(30).max(3600).default(300),
    rateLimitPerMinute: z.number().int().min(10).max(1200).default(120),
  });

  app.post('/api/ext-db/databases', adminLockGuard, async (req, res) => {
    const parsed = createExternalDbSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid external database configuration', details: parsed.error.flatten() });
      return;
    }
    const baseSlug =
      parsed.data.name
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-|-$/g, '')
        .slice(0, 42) || 'app-db';
    const slug = `${baseSlug}-${crypto.randomBytes(2).toString('hex')}`;
    const created = await prisma.externalAppDatabase.create({
      data: {
        slug,
        name: parsed.data.name,
        appType: parsed.data.appType,
        description: parsed.data.description,
        securityMode: parsed.data.securityMode,
        ipAllowlistJson: JSON.stringify(parsed.data.ipAllowlist),
        requireTimestampWindowSec: parsed.data.requireTimestampWindowSec,
        rateLimitPerMinute: parsed.data.rateLimitPerMinute,
      },
    });
    const { publicKey, privateKeyPem } = await generateAndAttachDatabaseKey(
      prisma,
      created.id,
      `${baseSlug}-primary-key`,
      ['read', 'write']
    );
    res.status(201).json({
      id: created.id,
      slug: created.slug,
      initialKey: publicKey,
      initialPrivateKeyPem: privateKeyPem,
      databases: await listExternalDatabases(prisma),
    });
  });

  app.patch('/api/ext-db/databases/:id/security', adminLockGuard, async (req, res) => {
    const schema = z.object({
      securityMode: z.enum(['ed25519_ssh_sig', 'ssh_tunnel_only', 'hmac_sha256_timestamp']).optional(),
      ipAllowlist: z.array(z.string().max(64)).optional(),
      requireTimestampWindowSec: z.number().int().min(30).max(3600).optional(),
      rateLimitPerMinute: z.number().int().min(10).max(1200).optional(),
      defaultView: z.enum(['graph', 'board', 'table']).optional(),
      boardGroupField: z.enum(['status', 'category', 'nodeType']).optional(),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid security policy update' });
      return;
    }
    const d = parsed.data;
    await prisma.externalAppDatabase.update({
      where: { id: req.params.id },
      data: {
        ...(d.securityMode !== undefined ? { securityMode: d.securityMode } : {}),
        ...(d.ipAllowlist !== undefined ? { ipAllowlistJson: JSON.stringify(d.ipAllowlist) } : {}),
        ...(d.requireTimestampWindowSec !== undefined
          ? { requireTimestampWindowSec: d.requireTimestampWindowSec }
          : {}),
        ...(d.rateLimitPerMinute !== undefined ? { rateLimitPerMinute: d.rateLimitPerMinute } : {}),
        ...(d.defaultView !== undefined ? { defaultView: d.defaultView } : {}),
        ...(d.boardGroupField !== undefined ? { boardGroupField: d.boardGroupField } : {}),
      },
    });
    res.json({ snapshot: await getExternalDatabaseSnapshot(prisma, req.params.id) });
  });

  app.delete('/api/ext-db/databases/:id', adminLockGuard, async (req, res) => {
    await prisma.externalAppDatabase.delete({ where: { id: req.params.id } }).catch(() => null);
    res.json({ deleted: true, databases: await listExternalDatabases(prisma) });
  });

  app.post('/api/ext-db/databases/:id/keys/generate', adminLockGuard, async (req, res) => {
    const label = typeof req.body?.label === 'string' ? req.body.label.trim() : 'Game Server Key';
    const rawScopes = Array.isArray(req.body?.scopes) ? req.body.scopes : ['read', 'write'];
    const scopes = rawScopes.filter((s: unknown): s is 'read' | 'write' | 'admin' =>
      s === 'read' || s === 'write' || s === 'admin'
    );
    try {
      const { publicKey, privateKeyPem } = await generateAndAttachDatabaseKey(
        prisma,
        req.params.id,
        label,
        scopes.length ? scopes : ['read', 'write']
      );
      res.status(201).json({
        publicKey,
        privateKeyPem,
        snapshot: await getExternalDatabaseSnapshot(prisma, req.params.id),
      });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Unable to generate keypair' });
    }
  });

  app.post('/api/ext-db/databases/:id/keys/import', adminLockGuard, async (req, res) => {
    const label = typeof req.body?.label === 'string' ? req.body.label.trim() : 'Imported SSH Key';
    const publicKeyText = typeof req.body?.publicKey === 'string' ? req.body.publicKey : '';
    const rawScopes = Array.isArray(req.body?.scopes) ? req.body.scopes : ['read', 'write'];
    const scopes = rawScopes.filter((s: unknown): s is 'read' | 'write' | 'admin' =>
      s === 'read' || s === 'write' || s === 'admin'
    );
    try {
      const imported = await importPublicKeyForDatabase(
        prisma,
        req.params.id,
        label,
        publicKeyText,
        scopes.length ? scopes : ['read', 'write']
      );
      res.status(201).json({
        publicKey: imported,
        snapshot: await getExternalDatabaseSnapshot(prisma, req.params.id),
      });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Invalid Ed25519 SSH public key' });
    }
  });

  app.delete('/api/ext-db/databases/:id/keys/:keyId', adminLockGuard, async (req, res) => {
    const db = await prisma.externalAppDatabase.findUnique({ where: { id: req.params.id } });
    if (!db) {
      res.status(404).json({ error: 'Database not found' });
      return;
    }
    const existing = safeJsonParse<Array<{ id: string }>>(db.allowedPublicKeysJson, []);
    const remaining = existing.filter((k) => k.id !== req.params.keyId);
    await prisma.externalAppDatabase.update({
      where: { id: req.params.id },
      data: { allowedPublicKeysJson: JSON.stringify(remaining) },
    });
    res.json({ snapshot: await getExternalDatabaseSnapshot(prisma, req.params.id) });
  });

  app.get('/api/ext-db/databases/:id/records', async (req, res) => {
    const snapshot = await getExternalDatabaseSnapshot(prisma, req.params.id);
    if (!snapshot) {
      res.status(404).json({ error: 'Database not found' });
      return;
    }
    res.json(snapshot);
  });

  const externalRecordSchema = z.object({
    externalKey: z.string().min(1).max(96),
    title: z.string().min(1).max(160),
    saveSlot: z.string().min(1).max(48).default('main'),
    gameTurn: z.number().int().min(1).max(999999).default(1),
    nodeType: z.enum(['character', 'location', 'memory', 'quest', 'faction', 'item', 'fact']).default('memory'),
    category: z.enum(['episodic', 'semantic', 'relationship', 'quest_state', 'secret']).default('episodic'),
    status: z.enum(['active', 'pinned', 'consolidated', 'forgotten']).default('active'),
    importance: z.number().min(0).max(1).default(0.75),
    tags: z.array(z.string().max(40)).default([]),
    payload: z.record(z.string(), z.unknown()).default({}),
    payloadPreview: z.string().max(220).optional(),
    sourceApp: z.string().max(64).optional(),
  });

  app.post('/api/ext-db/databases/:id/records', adminLockGuard, async (req, res) => {
    const parsed = externalRecordSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid memory record payload', details: parsed.error.flatten() });
      return;
    }
    try {
      const record = await upsertEncryptedExternalRecord(prisma, req.params.id, parsed.data);
      res.status(201).json({ record, snapshot: await getExternalDatabaseSnapshot(prisma, req.params.id) });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Unable to store record' });
    }
  });

  app.patch('/api/ext-db/databases/:id/records/:recordId', adminLockGuard, async (req, res) => {
    const existing = await prisma.externalDbRecord.findFirst({
      where: { id: req.params.recordId, databaseId: req.params.id },
    });
    if (!existing) {
      res.status(404).json({ error: 'Record not found' });
      return;
    }
    const schema = externalRecordSchema.partial();
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid record update' });
      return;
    }
    const d = parsed.data;
    const currentSnapshot = await getExternalDatabaseSnapshot(prisma, req.params.id);
    const currentRec = currentSnapshot?.records.find((r) => r.id === req.params.recordId);
    const updated = await upsertEncryptedExternalRecord(prisma, req.params.id, {
      externalKey: existing.externalKey,
      saveSlot: d.saveSlot ?? existing.saveSlot,
      gameTurn: d.gameTurn ?? existing.gameTurn,
      title: d.title ?? existing.title,
      nodeType: (d.nodeType ?? existing.nodeType) as 'memory',
      category: (d.category ?? existing.category) as 'episodic',
      status: (d.status ?? existing.status) as 'active',
      importance: d.importance ?? existing.importance,
      tags: d.tags ?? currentRec?.tags ?? [],
      payload: d.payload ?? currentRec?.payload ?? {},
      payloadPreview: d.payloadPreview ?? existing.payloadPreview,
      sourceApp: d.sourceApp ?? existing.sourceApp,
    });
    res.json({ record: updated, snapshot: await getExternalDatabaseSnapshot(prisma, req.params.id) });
  });

  app.delete('/api/ext-db/databases/:id/records/:recordId', adminLockGuard, async (req, res) => {
    await prisma.externalDbRecord
      .deleteMany({ where: { id: req.params.recordId, databaseId: req.params.id } })
      .catch(() => null);
    res.json({ deleted: true, snapshot: await getExternalDatabaseSnapshot(prisma, req.params.id) });
  });

  app.post('/api/ext-db/databases/:id/edges', adminLockGuard, async (req, res) => {
    const schema = z.object({
      sourceRecordId: z.string().min(1),
      targetRecordId: z.string().min(1),
      relation: z.string().min(1).max(60),
      weight: z.number().min(0.1).max(1).default(0.8),
      saveSlot: z.string().min(1).max(48).optional(),
      gameTurn: z.number().int().min(1).max(999999).optional(),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success || parsed.data.sourceRecordId === parsed.data.targetRecordId) {
      res.status(400).json({ error: 'Invalid edge parameters (source and target must differ).' });
      return;
    }
    const [srcRec, dstRec] = await Promise.all([
      prisma.externalDbRecord.findUnique({ where: { id: parsed.data.sourceRecordId } }),
      prisma.externalDbRecord.findUnique({ where: { id: parsed.data.targetRecordId } }),
    ]);
    await prisma.externalDbEdge.create({
      data: {
        databaseId: req.params.id,
        saveSlot: parsed.data.saveSlot || srcRec?.saveSlot || 'main',
        gameTurn: parsed.data.gameTurn ?? Math.max(srcRec?.gameTurn ?? 1, dstRec?.gameTurn ?? 1),
        sourceRecordId: parsed.data.sourceRecordId,
        targetRecordId: parsed.data.targetRecordId,
        relation: parsed.data.relation.trim(),
        weight: parsed.data.weight,
      },
    });
    res.status(201).json({ snapshot: await getExternalDatabaseSnapshot(prisma, req.params.id) });
  });

  app.delete('/api/ext-db/databases/:id/edges/:edgeId', adminLockGuard, async (req, res) => {
    await prisma.externalDbEdge
      .deleteMany({ where: { id: req.params.edgeId, databaseId: req.params.id } })
      .catch(() => null);
    res.json({ deleted: true, snapshot: await getExternalDatabaseSnapshot(prisma, req.params.id) });
  });

  app.post('/api/ext-db/databases/:id/security-self-test', adminLockGuard, async (req, res) => {
    try {
      const result = await runExternalDbSecuritySelfTest(prisma, req.params.id);
      res.json({ result, snapshot: await getExternalDatabaseSnapshot(prisma, req.params.id) });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Security self-test failed' });
    }
  });

  // External Application Signed Data Plane (Ed25519 SSH Key + Timestamp + Nonce + IP Allowlist)
  app.get('/api/ext-db/v1/:slug/records', async (req, res) => {
    const auth = await authenticateExternalDbApiRequest(prisma, req.params.slug, 'read', {
      method: 'GET',
      path: req.path,
      bodyRaw: '',
      clientIp: req.ip || req.socket.remoteAddress || '127.0.0.1',
      headers: {
        keyId: req.get('x-folio-key-id') || undefined,
        timestamp: req.get('x-folio-timestamp') || undefined,
        nonce: req.get('x-folio-nonce') || undefined,
        signature: req.get('x-folio-signature') || undefined,
      },
    });
    if (!auth.ok) {
      res.status(auth.statusCode).json({ error: auth.error });
      return;
    }
    const snapshot = await getExternalDatabaseSnapshot(prisma, auth.databaseId);
    res.json({
      database: snapshot?.database.slug,
      records: snapshot?.records ?? [],
      edges: snapshot?.edges ?? [],
    });
  });

  app.post('/api/ext-db/v1/:slug/records', async (req, res) => {
    const rawBody = (req as Request & { rawBody?: string }).rawBody || JSON.stringify(req.body || {});
    const auth = await authenticateExternalDbApiRequest(prisma, req.params.slug, 'write', {
      method: 'POST',
      path: req.path,
      bodyRaw: rawBody,
      clientIp: req.ip || req.socket.remoteAddress || '127.0.0.1',
      headers: {
        keyId: req.get('x-folio-key-id') || undefined,
        timestamp: req.get('x-folio-timestamp') || undefined,
        nonce: req.get('x-folio-nonce') || undefined,
        signature: req.get('x-folio-signature') || undefined,
      },
    });
    if (!auth.ok) {
      res.status(auth.statusCode).json({ error: auth.error });
      return;
    }
    const parsed = externalRecordSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid memory record payload', details: parsed.error.flatten() });
      return;
    }
    try {
      const record = await upsertEncryptedExternalRecord(prisma, auth.databaseId, {
        ...parsed.data,
        sourceApp: parsed.data.sourceApp || auth.keyLabel,
      });
      res.status(201).json({ ok: true, record });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Unable to write record' });
    }
  });

  app.post('/api/ext-db/v1/:slug/edges', async (req, res) => {
    const rawBody = (req as Request & { rawBody?: string }).rawBody || JSON.stringify(req.body || {});
    const auth = await authenticateExternalDbApiRequest(prisma, req.params.slug, 'write', {
      method: 'POST',
      path: req.path,
      bodyRaw: rawBody,
      clientIp: req.ip || req.socket.remoteAddress || '127.0.0.1',
      headers: {
        keyId: req.get('x-folio-key-id') || undefined,
        timestamp: req.get('x-folio-timestamp') || undefined,
        nonce: req.get('x-folio-nonce') || undefined,
        signature: req.get('x-folio-signature') || undefined,
      },
    });
    if (!auth.ok) {
      res.status(auth.statusCode).json({ error: auth.error });
      return;
    }
    const schema = z.object({
      sourceExternalKey: z.string().min(1),
      targetExternalKey: z.string().min(1),
      saveSlot: z.string().min(1).max(48).default('main'),
      gameTurn: z.number().int().min(1).max(999999).optional(),
      relation: z.string().min(1).max(60),
      weight: z.number().min(0.1).max(1).default(0.8),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid edge payload' });
      return;
    }
    const [src, dst] = await Promise.all([
      prisma.externalDbRecord.findUnique({
        where: {
          databaseId_saveSlot_externalKey: {
            databaseId: auth.databaseId,
            saveSlot: parsed.data.saveSlot,
            externalKey: parsed.data.sourceExternalKey,
          },
        },
      }),
      prisma.externalDbRecord.findUnique({
        where: {
          databaseId_saveSlot_externalKey: {
            databaseId: auth.databaseId,
            saveSlot: parsed.data.saveSlot,
            externalKey: parsed.data.targetExternalKey,
          },
        },
      }),
    ]);
    if (!src || !dst) {
      res.status(404).json({ error: 'Source or target externalKey not found in this database save slot.' });
      return;
    }
    const edge = await prisma.externalDbEdge.create({
      data: {
        databaseId: auth.databaseId,
        saveSlot: parsed.data.saveSlot,
        gameTurn: parsed.data.gameTurn ?? Math.max(src.gameTurn, dst.gameTurn),
        sourceRecordId: src.id,
        targetRecordId: dst.id,
        relation: parsed.data.relation.trim(),
        weight: parsed.data.weight,
      },
    });
    res.status(201).json({ ok: true, edge });
  });

  // External DB Hybrid Semantic + Graph Recall, Memory Consolidation & Save-Slot Branches
  app.post('/api/ext-db/databases/:id/recall', async (req, res) => {
    const schema = z.object({
      query: z.string().max(400).default(''),
      saveSlot: z.string().min(1).max(48).default('main'),
      maxTurn: z.number().int().min(1).nullable().optional(),
      topK: z.number().int().min(1).max(20).default(6),
      includeForgotten: z.boolean().default(false),
    });
    const parsed = schema.safeParse(req.body || {});
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid recall query parameters.' });
      return;
    }
    try {
      const result = await recallExternalDbMemories(prisma, req.params.id, parsed.data);
      res.json(result);
    } catch (err) {
      res.status(404).json({ error: err instanceof Error ? err.message : 'Recall failed' });
    }
  });

  app.post('/api/ext-db/databases/:id/consolidate', adminLockGuard, async (req, res) => {
    const schema = z.object({
      saveSlot: z.string().min(1).max(48).default('main'),
      importanceCeiling: z.number().min(0.1).max(1).default(0.92),
    });
    const parsed = schema.safeParse(req.body || {});
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid consolidation parameters.' });
      return;
    }
    try {
      const result = await consolidateExternalDbMemories(prisma, req.params.id, parsed.data);
      const snapshot = await getExternalDatabaseSnapshot(prisma, req.params.id);
      res.json({ result, snapshot });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Consolidation failed' });
    }
  });

  app.get('/api/ext-db/databases/:id/branches', async (req, res) => {
    const branches = await listExternalDbBranches(prisma, req.params.id);
    res.json({ branches });
  });

  app.post('/api/ext-db/databases/:id/branches/fork', adminLockGuard, async (req, res) => {
    const schema = z.object({
      sourceSlot: z.string().min(1).max(48).default('main'),
      targetSlot: z.string().min(1).max(48),
    });
    const parsed = schema.safeParse(req.body || {});
    if (!parsed.success) {
      res.status(400).json({ error: 'Provide both sourceSlot and targetSlot names.' });
      return;
    }
    try {
      const forked = await forkExternalDbBranch(
        prisma,
        req.params.id,
        parsed.data.sourceSlot,
        parsed.data.targetSlot
      );
      const [snapshot, branches] = await Promise.all([
        getExternalDatabaseSnapshot(prisma, req.params.id),
        listExternalDbBranches(prisma, req.params.id),
      ]);
      res.status(201).json({ forked, snapshot, branches });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Fork failed' });
    }
  });

  // Signed External Recall endpoint for AI Game Servers
  app.post('/api/ext-db/v1/:slug/recall', async (req, res) => {
    const rawBody = (req as Request & { rawBody?: string }).rawBody || JSON.stringify(req.body || {});
    const auth = await authenticateExternalDbApiRequest(prisma, req.params.slug, 'read', {
      method: 'POST',
      path: req.path,
      bodyRaw: rawBody,
      clientIp: req.ip || req.socket.remoteAddress || '127.0.0.1',
      headers: {
        keyId: req.get('x-folio-key-id') || undefined,
        timestamp: req.get('x-folio-timestamp') || undefined,
        nonce: req.get('x-folio-nonce') || undefined,
        signature: req.get('x-folio-signature') || undefined,
      },
    });
    if (!auth.ok) {
      res.status(auth.statusCode).json({ error: auth.error });
      return;
    }
    res.locals.auditActor = auth.keyLabel;
    res.locals.auditTarget = `ext-db:${req.params.slug}/recall`;
    const schema = z.object({
      query: z.string().max(400).default(''),
      saveSlot: z.string().min(1).max(48).default('main'),
      maxTurn: z.number().int().min(1).nullable().optional(),
      topK: z.number().int().min(1).max(20).default(6),
    });
    const parsed = schema.safeParse(req.body || {});
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid recall query payload.' });
      return;
    }
    const result = await recallExternalDbMemories(prisma, auth.databaseId, parsed.data);
    res.json(result);
  });

  // ---------------------------------------------------------------------------
  // 16B. API / MCP SANDBOX MODE & APPEND-ONLY AGENT AUDIT TRAIL
  // ---------------------------------------------------------------------------
  app.get('/api/sandbox/state', (_req, res) => {
    res.json({ sandbox: getWorkspaceSandboxSummary() });
  });

  app.post('/api/sandbox/execute', async (req, res) => {
    const schema = z.object({
      method: z.enum(['GET', 'POST', 'PATCH', 'PUT', 'DELETE']).default('POST'),
      path: z.string().min(1).max(240),
      actor: z.string().max(80).optional(),
      body: z.unknown().optional(),
    });
    const parsed = schema.safeParse(req.body || {});
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid sandbox execution request.' });
      return;
    }
    const result = await runWorkspaceSandboxRequest(prisma, {
      method: parsed.data.method,
      path: parsed.data.path,
      actor: parsed.data.actor || 'Workspace Sandbox Tester',
      body: parsed.data.body,
    });
    res.json(result);
  });

  app.post('/api/sandbox/reset', (_req, res) => {
    res.json({ reset: true, sandbox: resetWorkspaceSandbox() });
  });

  // Strictly append-only forensics ledger: GET and /verify ONLY (never PATCH/PUT/DELETE)
  app.get('/api/audit/trail', async (req, res) => {
    const environment = typeof req.query.environment === 'string' ? req.query.environment : undefined;
    const protocol = typeof req.query.protocol === 'string' ? req.query.protocol : undefined;
    const statusParam = typeof req.query.status === 'string' ? req.query.status : 'all';
    const status = statusParam === 'ok' || statusParam === 'error' ? statusParam : 'all';
    const q = typeof req.query.q === 'string' ? req.query.q : undefined;
    const limit = typeof req.query.limit === 'string' ? Number(req.query.limit) : 120;

    const data = await listAgentAuditTrail(prisma, {
      environment,
      protocol,
      status,
      q,
      limit: Number.isFinite(limit) ? limit : 120,
    });
    res.json(data);
  });

  app.get('/api/audit/trail/verify', async (_req, res) => {
    const verification = await verifyAgentAuditChain(prisma);
    res.json({ verification });
  });

  // ---------------------------------------------------------------------------
  // 16B. NATIVE KARPATHY LLM WIKI (3-Layer: Immutable Raw Sources, Wiki, Schema & Log)
  // ---------------------------------------------------------------------------
  app.get('/api/wiki/overview', async (_req, res) => {
    try {
      const overview = await getWikiOverview(prisma);
      res.json(overview);
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to load LLM Wiki' });
    }
  });

  app.put('/api/wiki/schema', async (req, res) => {
    const parsed = z
      .object({
        name: z.string().min(1).max(120).optional(),
        schemaMarkdown: z.string().min(10).max(50_000),
        autoUpdateIndex: z.boolean().optional(),
        requireSourceImmutability: z.boolean().optional(),
      })
      .safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid wiki schema payload', details: parsed.error.flatten() });
      return;
    }
    const updated = await prisma.wikiConfig.upsert({
      where: { id: 'default' },
      update: {
        name: parsed.data.name,
        schemaMarkdown: parsed.data.schemaMarkdown,
        autoUpdateIndex: parsed.data.autoUpdateIndex ?? true,
        requireSourceImmutability: parsed.data.requireSourceImmutability ?? true,
      },
      create: {
        id: 'default',
        name: parsed.data.name || 'Folio LLM Wiki',
        schemaMarkdown: parsed.data.schemaMarkdown,
        autoUpdateIndex: parsed.data.autoUpdateIndex ?? true,
        requireSourceImmutability: parsed.data.requireSourceImmutability ?? true,
      },
    });
    await prisma.wikiLogEntry.create({
      data: {
        operation: 'schema',
        title: 'Updated AGENTS.md / Wiki Schema',
        summary: 'Revised workspace wiki instructions and agent guardrails.',
        actor: 'workspace-user',
        affectedSlugsJson: '[]',
        detailsMarkdown: '',
      },
    });
    res.json({ config: updated });
  });

  app.post('/api/wiki/sources', async (req, res) => {
    const parsed = z
      .object({
        title: z.string().min(1).max(160),
        slug: z.string().max(80).optional(),
        sourceType: z.enum(['note', 'article', 'paper', 'transcript', 'log', 'folio_page']).optional(),
        originUrl: z.string().max(500).nullable().optional(),
        linkedPageId: z.string().max(120).nullable().optional(),
        contentMarkdown: z.string().min(10).max(250_000),
        actor: z.string().max(80).optional(),
      })
      .safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid raw source payload', details: parsed.error.flatten() });
      return;
    }
    try {
      const source = await addImmutableRawSource(prisma, parsed.data);
      broadcastAgentBoardEvent({ type: 'wiki:updated', operation: 'source_added', slugs: [source.slug] });
      res.status(201).json({ source });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to add raw source' });
    }
  });

  // Strict Layer-1 Immutability Guard: raw sources are read-only ground truth
  app.all('/api/wiki/sources/:id', (req, res) => {
    if (req.method === 'PUT' || req.method === 'PATCH' || req.method === 'DELETE') {
      res.status(403).json({
        error:
          'Raw sources (Layer 1) are strictly immutable ground truth in the Karpathy LLM Wiki architecture and cannot be overwritten or deleted.',
        code: 'RAW_SOURCE_IMMUTABLE',
      });
      return;
    }
    res.status(405).json({ error: 'Method not allowed' });
  });

  app.post('/api/wiki/ingest', async (req, res) => {
    const parsed = z
      .object({
        sourceId: z.string().min(1).optional(),
        sourceSlug: z.string().min(1).optional(),
        useAi: z.boolean().optional(),
        actor: z.string().max(80).optional(),
      })
      .safeParse(req.body);
    if (!parsed.success || (!parsed.data.sourceId && !parsed.data.sourceSlug)) {
      res.status(400).json({ error: 'Provide sourceId or sourceSlug to ingest.' });
      return;
    }
    try {
      const result = await ingestRawSourceIntoWiki(prisma, parsed.data);
      broadcastAgentBoardEvent({ type: 'wiki:updated', operation: 'ingest', slugs: result.updatedSlugs });
      res.json(result);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Ingest failed' });
    }
  });

  app.post('/api/wiki/query', async (req, res) => {
    const parsed = z
      .object({
        question: z.string().min(3).max(1000),
        saveToWiki: z.boolean().optional(),
        articleTitle: z.string().max(140).optional(),
        useAi: z.boolean().optional(),
        actor: z.string().max(80).optional(),
      })
      .safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Provide a valid question to query the LLM Wiki.' });
      return;
    }
    try {
      const result = await queryLlmWiki(prisma, parsed.data);
      if (result.compoundedArticle) {
        broadcastAgentBoardEvent({
          type: 'wiki:updated',
          operation: 'compound',
          slugs: [result.compoundedArticle.slug],
        });
      }
      res.json(result);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Query failed' });
    }
  });

  app.post('/api/wiki/lint', async (req, res) => {
    const actor = typeof req.body?.actor === 'string' ? req.body.actor.slice(0, 80) : 'workspace-user';
    const report = await executeWikiLint(prisma, actor);
    res.json({ report });
  });

  app.post('/api/wiki/lint/fix', async (req, res) => {
    const parsed = z
      .object({
        action: z.enum(['link_cross_ref', 'create_concept_stub']),
        sourceSlug: z.string().optional(),
        targetSlug: z.string().optional(),
        targetTitle: z.string().optional(),
        term: z.string().optional(),
        mentionedInSlugs: z.array(z.string()).optional(),
        actor: z.string().max(80).optional(),
      })
      .safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid lint fix payload' });
      return;
    }
    try {
      const result = await applyWikiLintFix(prisma, parsed.data);
      broadcastAgentBoardEvent({ type: 'wiki:updated', operation: 'lint_fix', slugs: result.affectedSlugs });
      res.json(result);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Lint fix failed' });
    }
  });

  app.post('/api/wiki/articles', async (req, res) => {
    const parsed = z
      .object({
        slug: z.string().max(80).optional(),
        title: z.string().min(1).max(160),
        category: z.enum(['overview', 'concept', 'entity', 'source_summary', 'synthesis', 'comparison']).optional(),
        summary: z.string().max(240).optional(),
        bodyMarkdown: z.string().min(1).max(250_000),
        tags: z.array(z.string()).optional(),
        sourceSlugs: z.array(z.string()).optional(),
        confidence: z.enum(['verified', 'draft', 'needs_review', 'contradiction']).optional(),
        actor: z.string().max(80).optional(),
      })
      .safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid wiki article payload', details: parsed.error.flatten() });
      return;
    }
    try {
      const article = await upsertWikiArticle(prisma, parsed.data);
      broadcastAgentBoardEvent({ type: 'wiki:updated', operation: 'upsert', slugs: [article.slug] });
      res.status(201).json({ article });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to save wiki article' });
    }
  });

  // Lightweight background scheduler worker (runs every 30s without overlapping)
  setInterval(() => {
    processDueScheduledJobs(prisma, (evt) => broadcastAgentBoardEvent(evt)).catch(() => null);
  }, 30_000).unref();

  // ---------------------------------------------------------------------------
  // 17A. NOTEBOOKLM LIBRARY, STUDIO & GOOGLE ENTERPRISE CONNECTOR ROUTES
  // ---------------------------------------------------------------------------
  const NotebookCreateSchema = z.object({
    title: z.string().min(1).max(160),
    description: z.string().max(1000).optional(),
    icon: z.string().max(8).optional(),
  });

  const NotebookSourceCreateSchema = z.object({
    title: z.string().min(1).max(200),
    sourceType: z.enum(['text', 'markdown', 'url', 'file', 'folio_page', 'agent_thread']).optional(),
    originUrl: z.string().url().max(600).optional().nullable(),
    linkedPageId: z.string().max(120).optional().nullable(),
    mimeType: z.string().max(100).optional(),
    contentText: z.string().min(1).max(200_000),
  });

  const NotebookQuerySchema = z.object({
    question: z.string().min(2).max(2000),
    askedBy: z.string().max(80).optional(),
  });

  const NotebookArtifactCreateSchema = z.object({
    artifactType: z.enum([
      'video_overview',
      'audio_overview',
      'study_guide',
      'briefing_doc',
      'faq',
      'timeline',
      'mind_map',
    ]),
    focusPrompt: z.string().max(600).optional(),
    generatedBy: z.string().max(80).optional(),
  });

  const NotebookImportBoardSchema = z.object({
    artifactId: z.string().max(120).optional(),
    channelSlug: z.string().max(80).optional(),
    actor: z.string().max(80).optional(),
  });

  const NotebookEnterpriseConfigSchema = z.object({
    enabled: z.boolean().optional(),
    projectId: z.string().max(120).optional(),
    location: z.string().max(40).optional(),
    endpointHost: z.string().max(200).optional(),
    accessToken: z.string().max(4096).optional(),
    clearToken: z.boolean().optional(),
  });

  app.get('/api/notebooklm/notebooks', async (_req, res) => {
    try {
      const notebooks = await listNotebookLmNotebooks(prisma);
      res.json({ notebooks });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to list notebooks' });
    }
  });

  app.post('/api/notebooklm/notebooks', async (req, res) => {
    const parsed = NotebookCreateSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid notebook payload', details: parsed.error.flatten() });
      return;
    }
    try {
      const notebook = await createNotebookLmNotebook(prisma, parsed.data);
      res.status(201).json({ notebook });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to create notebook' });
    }
  });

  app.get('/api/notebooklm/notebooks/:id', async (req, res) => {
    try {
      const notebook = await getNotebookLmNotebookDetail(prisma, req.params.id);
      if (!notebook) {
        res.status(404).json({ error: 'Notebook not found' });
        return;
      }
      res.json({ notebook });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to load notebook' });
    }
  });

  app.delete('/api/notebooklm/notebooks/:id', async (req, res) => {
    try {
      const ok = await deleteNotebookLmNotebook(prisma, req.params.id);
      if (!ok) {
        res.status(404).json({ error: 'Notebook not found' });
        return;
      }
      res.json({ deleted: true });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to delete notebook' });
    }
  });

  app.post('/api/notebooklm/notebooks/:id/sources', async (req, res) => {
    const parsed = NotebookSourceCreateSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid source payload', details: parsed.error.flatten() });
      return;
    }
    try {
      const source = await addNotebookLmSource(prisma, req.params.id, parsed.data);
      res.status(201).json({ source });
    } catch (err) {
      res.status(404).json({ error: err instanceof Error ? err.message : 'Failed to add source' });
    }
  });

  app.delete('/api/notebooklm/sources/:sourceId', async (req, res) => {
    try {
      const ok = await deleteNotebookLmSource(prisma, req.params.sourceId);
      if (!ok) {
        res.status(404).json({ error: 'Source not found' });
        return;
      }
      res.json({ deleted: true });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to delete source' });
    }
  });

  app.post('/api/notebooklm/notebooks/:id/query', async (req, res) => {
    const parsed = NotebookQuerySchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid query payload', details: parsed.error.flatten() });
      return;
    }
    try {
      const result = await queryNotebookLmNotebook(
        prisma,
        req.params.id,
        parsed.data.question,
        parsed.data.askedBy || 'workspace-user'
      );
      res.status(201).json({ query: result });
    } catch (err) {
      res.status(404).json({ error: err instanceof Error ? err.message : 'Failed to query notebook' });
    }
  });

  app.post('/api/notebooklm/notebooks/:id/artifacts', async (req, res) => {
    const parsed = NotebookArtifactCreateSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid artifact payload', details: parsed.error.flatten() });
      return;
    }
    try {
      const artifact = await generateNotebookLmArtifact(
        prisma,
        req.params.id,
        parsed.data.artifactType,
        parsed.data.focusPrompt,
        parsed.data.generatedBy || 'folio-studio'
      );
      res.status(201).json({ artifact });
    } catch (err) {
      res.status(404).json({ error: err instanceof Error ? err.message : 'Failed to generate artifact' });
    }
  });

  app.post('/api/notebooklm/notebooks/:id/import-to-board', async (req, res) => {
    const parsed = NotebookImportBoardSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid board import payload', details: parsed.error.flatten() });
      return;
    }
    try {
      const result = await importNotebookToAgentBoard(prisma, {
        notebookIdOrSlug: req.params.id,
        artifactId: parsed.data.artifactId,
        channelSlug: parsed.data.channelSlug,
        actor: parsed.data.actor || 'workspace-user',
      });
      broadcastAgentBoardEvent({ type: 'thread:created', threadId: result.threadId });
      res.status(201).json(result);
    } catch (err) {
      res.status(404).json({ error: err instanceof Error ? err.message : 'Failed to import to Agent Board' });
    }
  });

  app.get('/api/notebooklm/enterprise-config', async (_req, res) => {
    try {
      const config = await getNotebookLmEnterpriseConfig(prisma);
      res.json({ config });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to read enterprise config' });
    }
  });

  app.put('/api/notebooklm/enterprise-config', async (req, res) => {
    const parsed = NotebookEnterpriseConfigSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid enterprise config payload', details: parsed.error.flatten() });
      return;
    }
    try {
      const config = await updateNotebookLmEnterpriseConfig(prisma, parsed.data);
      res.json({ config });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Invalid enterprise endpoint configuration' });
    }
  });

  app.post('/api/notebooklm/enterprise-sync', async (_req, res) => {
    try {
      const result = await syncNotebookLmEnterprise(prisma);
      res.status(result.ok ? 200 : 400).json(result);
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Enterprise sync failed' });
    }
  });

  // ---------------------------------------------------------------------------
  // 17B. SELF-HOSTED USER ACCOUNTS & PASSWORD AUTHENTICATION (/api/auth/*)
  // ---------------------------------------------------------------------------
  const AuthRegisterSchema = z.object({
    email: z.string().trim().email().max(160),
    displayName: z.string().trim().min(2).max(64),
    password: z.string().min(8).max(128),
  });

  const AuthLoginSchema = z.object({
    email: z.string().trim().email().max(160),
    password: z.string().min(1).max(128),
  });

  const AuthProfileSchema = z.object({
    displayName: z.string().trim().min(2).max(64),
  });

  const AuthChangePasswordSchema = z.object({
    currentPassword: z.string().min(1).max(128),
    newPassword: z.string().min(8).max(128),
  });

  app.get('/api/auth/status', async (req, res) => {
    try {
      const [bootstrap, session] = await Promise.all([
        getAuthBootstrapStatus(prisma),
        authenticateUserRequest(prisma, req),
      ]);
      res.json({
        ...bootstrap,
        version: getInstalledFolioVersion(),
        publicDemoMode: isPublicDemoModeEnabled(),
        authenticated: Boolean(session),
        user: session?.user ?? null,
      });
    } catch {
      res.status(500).json({ error: 'Failed to inspect auth status' });
    }
  });

  app.get('/api/auth/me', async (req, res) => {
    try {
      const session = await authenticateUserRequest(prisma, req);
      if (!session) {
        res.status(401).json({ error: 'Not signed in.' });
        return;
      }
      res.json({ user: session.user });
    } catch {
      res.status(500).json({ error: 'Failed to verify session' });
    }
  });

  app.post('/api/auth/register', async (req, res) => {
    if (isPublicDemoModeEnabled()) {
      res.status(403).json({
        error:
          'Account signup is disabled on the public demo storefront. Try the instant Live Sandbox or grab a Launch License to host your own private Folio server.',
      });
      return;
    }
    const parsed = AuthRegisterSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Please provide a valid name, email, and password (8+ chars with letters and numbers).' });
      return;
    }
    try {
      const existingAccountCount = await prisma.userAccount.count();
      const allowOpenSignup =
        (process.env.FOLIO_ALLOW_OPEN_SIGNUP || '').trim().toLowerCase() === 'true';
      if (existingAccountCount > 0 && !allowOpenSignup) {
        const invitedMembership = await prisma.workspaceMembership.findFirst({
          where: { email: parsed.data.email.trim().toLowerCase() },
        });
        if (!invitedMembership) {
          res.status(403).json({
            error:
              'This self-hosted Folio instance already has an owner account. Ask the workspace owner for an invite or sign in instead.',
          });
          return;
        }
      }

      const result = await registerUserAccount(prisma, {
        ...parsed.data,
        userAgent: String(req.headers['user-agent'] || ''),
      });
      if (!result.ok) {
        res.status(result.status).json({ error: result.error });
        return;
      }
      await ensureDefaultSaasWorkspace(prisma, result.user).catch(() => {});
      setSessionCookie(res, result.sessionToken);
      res.status(201).json({
        user: result.user,
        sessionToken: result.sessionToken,
        expiresAt: result.expiresAt,
      });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Account registration failed' });
    }
  });

  app.post('/api/auth/login', async (req, res) => {
    const parsed = AuthLoginSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Please enter a valid email and password.' });
      return;
    }
    try {
      const result = await loginUserAccount(prisma, {
        ...parsed.data,
        userAgent: String(req.headers['user-agent'] || ''),
      });
      if (!result.ok) {
        res.status(result.status).json({ error: result.error });
        return;
      }
      await ensureDefaultSaasWorkspace(prisma, result.user).catch(() => {});
      setSessionCookie(res, result.sessionToken);
      res.json({
        user: result.user,
        sessionToken: result.sessionToken,
        expiresAt: result.expiresAt,
      });
    } catch {
      res.status(500).json({ error: 'Sign in failed' });
    }
  });

  const GoogleLoginSchema = z.object({
    idToken: z.string().trim().min(20).max(8192),
  });

  app.post('/api/auth/google-login', async (req, res) => {
    const parsed = GoogleLoginSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Valid Google sign-in token is required.' });
      return;
    }
    const verified = await verifyFirebaseGoogleIdToken(parsed.data.idToken);
    if (!verified.ok) {
      res.status(401).json({ error: verified.error });
      return;
    }
    try {
      const result = await loginOrRegisterGoogleAccount(prisma, {
        email: verified.identity.email,
        displayName: verified.identity.name,
        userAgent: String(req.headers['user-agent'] || ''),
      });
      if (!result.ok) {
        res.status(result.status).json({ error: result.error });
        return;
      }
      await ensureDefaultSaasWorkspace(prisma, result.user).catch(() => {});
      await ensureJarvisPersonaAndSeedMemory(prisma).catch(() => {});
      await prisma.jarvisPersona
        .updateMany({
          where: { id: 'default' },
          data: { googleEmail: verified.identity.email },
        })
        .catch(() => {});
      setSessionCookie(res, result.sessionToken);
      res.json({
        user: result.user,
        sessionToken: result.sessionToken,
        expiresAt: result.expiresAt,
      });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Google sign-in could not be completed.',
      });
    }
  });

  app.post('/api/auth/logout', async (req, res) => {
    try {
      await logoutUserSession(prisma, req);
      clearSessionCookie(res);
      res.json({ ok: true });
    } catch {
      clearSessionCookie(res);
      res.json({ ok: true });
    }
  });

  app.patch('/api/auth/profile', async (req, res) => {
    const session = await authenticateUserRequest(prisma, req);
    if (!session) {
      res.status(401).json({ error: 'Sign in required.' });
      return;
    }
    const parsed = AuthProfileSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Display name must be between 2 and 64 characters.' });
      return;
    }
    const result = await updateUserProfile(prisma, session.user.id, parsed.data.displayName);
    if (!result.ok) {
      res.status(400).json({ error: result.error });
      return;
    }
    res.json({ user: result.user });
  });

  app.post('/api/auth/change-password', async (req, res) => {
    const session = await authenticateUserRequest(prisma, req);
    if (!session) {
      res.status(401).json({ error: 'Sign in required.' });
      return;
    }
    const parsed = AuthChangePasswordSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Current password and new password (8+ chars) are required.' });
      return;
    }
    const result = await changeUserPassword(
      prisma,
      session.user.id,
      parsed.data.currentPassword,
      parsed.data.newPassword
    );
    if (!result.ok) {
      res.status(result.status).json({ error: result.error });
      return;
    }
    res.json({ ok: true });
  });

  const AuthRecoveryRequestSchema = z.object({
    email: z.string().trim().email().max(160),
    kind: z.enum(['password_reset', 'magic_link']),
  });

  app.post('/api/auth/request-recovery', async (req, res) => {
    const parsed = AuthRecoveryRequestSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Please enter a valid email address.' });
      return;
    }
    const proto = req.get('x-forwarded-proto') || req.protocol || 'http';
    const host = req.get('x-forwarded-host') || req.get('host') || 'localhost:3000';
    const originUrl = (process.env.APP_URL || `${proto}://${host}`).replace(/\/+$/, '');
    const forwardedFor = (req.get('x-forwarded-for') || '').trim();
    const rawHost = (req.get('host') || '').toLowerCase();
    const ip = String(req.ip || '');
    const isLoopbackIp =
      ip === '127.0.0.1' || ip === '::1' || ip === '::ffff:127.0.0.1';
    const isLoopbackHost =
      rawHost === 'localhost' ||
      rawHost.startsWith('localhost:') ||
      rawHost === '127.0.0.1' ||
      rawHost.startsWith('127.0.0.1:') ||
      rawHost === '[::1]' ||
      rawHost.startsWith('[::1]:');
    const isStrictLocalhost = !forwardedFor && isLoopbackIp && isLoopbackHost;

    const out = await requestAccountRecoveryToken(prisma, {
      email: parsed.data.email,
      kind: parsed.data.kind,
      originUrl,
      requestIp: ip,
      isStrictLocalhost,
    });
    res.json(out);
  });

  const VerifyMagicLinkSchema = z.object({
    token: z.string().trim().min(12).max(256),
  });

  app.post('/api/auth/verify-magic-link', async (req, res) => {
    const parsed = VerifyMagicLinkSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Valid sign-in link token is required.' });
      return;
    }
    const result = await verifyAndConsumeMagicLink(prisma, {
      token: parsed.data.token,
      userAgent: String(req.headers['user-agent'] || ''),
    });
    if (!result.ok) {
      res.status(result.status).json({ error: result.error });
      return;
    }
    setSessionCookie(res, result.sessionToken);
    res.json({
      user: result.user,
      sessionToken: result.sessionToken,
      expiresAt: result.expiresAt,
    });
  });

  const ResetPasswordWithTokenSchema = z.object({
    token: z.string().trim().min(12).max(256),
    newPassword: z.string().min(8).max(128),
  });

  app.post('/api/auth/reset-password', async (req, res) => {
    const parsed = ResetPasswordWithTokenSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Valid reset token and new password (8+ characters) are required.' });
      return;
    }
    const result = await verifyAndConsumePasswordReset(prisma, {
      token: parsed.data.token,
      newPassword: parsed.data.newPassword,
      userAgent: String(req.headers['user-agent'] || ''),
    });
    if (!result.ok) {
      res.status(result.status).json({ error: result.error });
      return;
    }
    setSessionCookie(res, result.sessionToken);
    res.json({
      user: result.user,
      sessionToken: result.sessionToken,
      expiresAt: result.expiresAt,
    });
  });

  // ---------------------------------------------------------------------------
  // 16B. ACTIVE-PROJECT READINESS ROUTES (MCP WRITEBACK, SHARES, COMMENTS,
  //      INBOX NOTIFICATIONS, CLEAN-SERVER RESTORE VERIFIER & COEXISTENCE)
  // ---------------------------------------------------------------------------
  const hashShareToken = (rawToken: string): string =>
    crypto.createHash('sha256').update(rawToken.trim()).digest('hex');

  const verifyPageShareTokenAccess = async (
    rawToken: string,
    targetPageId: string,
    requiredAction: 'read' | 'comment' | 'resolve_comment' | 'edit' | 'manage_shares'
  ): Promise<
    | { ok: true; role: PageCollaboratorRole; granteeEmail: string; granteeName: string }
    | { ok: false; status: number; error: string }
  > => {
    const tokenHash = hashShareToken(rawToken);
    const grant = await prisma.pageShareGrant.findUnique({
      where: { inviteTokenHash: tokenHash },
    });
    if (!grant) {
      return { ok: false, status: 403, error: 'Invalid or unknown page share token.' };
    }
    if (grant.revokedAt) {
      return { ok: false, status: 403, error: 'Collaborator access for this page has been revoked.' };
    }
    if (grant.pageId !== targetPageId) {
      return {
        ok: false,
        status: 403,
        error: 'Share grant is scoped exclusively to a single page; sibling/other pages are forbidden.',
      };
    }
    const role: PageCollaboratorRole =
      grant.role === 'editor' || grant.role === 'commenter' ? grant.role : 'viewer';
    if (!canPerformPageAction(role, requiredAction)) {
      return {
        ok: false,
        status: 403,
        error: `Role '${role}' is not permitted to perform '${requiredAction}'.`,
      };
    }
    return {
      ok: true,
      role,
      granteeEmail: grant.granteeEmail,
      granteeName: grant.granteeName || grant.granteeEmail,
    };
  };

  app.get('/api/mcp/pending-writes', async (_req, res) => {
    const rows = await prisma.mcpPageWriteQueue.findMany({
      where: { appliedByClientAt: null },
      orderBy: { createdAt: 'asc' },
      take: 100,
    });
    res.json({
      writes: rows.map((r) => ({
        id: r.id,
        pageId: r.pageId,
        actorName: r.actorName,
        operation:
          r.operation === 'append_markdown' ||
          r.operation === 'replace_with_digest' ||
          r.operation === 'restore_verbatim'
            ? r.operation
            : 'append_handoff',
        heading: r.heading,
        markdownPayload: r.markdownPayload,
        linkedThreadId: r.linkedThreadId,
        archiveId: r.archiveId ?? null,
        meta: safeJsonParse<Record<string, unknown>>(r.metaJson, {}),
        appliedByClientAt: r.appliedByClientAt ? r.appliedByClientAt.toISOString() : null,
        createdAt: r.createdAt.toISOString(),
      })),
    });
  });

  app.post('/api/mcp/pending-writes/:id/ack', async (req, res) => {
    const id = String(req.params.id || '').trim();
    if (!id) {
      res.status(400).json({ error: 'Write ID required.' });
      return;
    }
    const existing = await prisma.mcpPageWriteQueue.findUnique({ where: { id } });
    if (!existing) {
      res.status(404).json({ error: 'Pending write not found.' });
      return;
    }
    await prisma.mcpPageWriteQueue.update({
      where: { id },
      data: { appliedByClientAt: new Date() },
    });
    res.json({ ok: true, id });
  });

  const ShareGrantCreateSchema = z.object({
    granteeEmail: z.string().trim().email().max(180),
    granteeName: z.string().trim().max(120).optional().default(''),
    role: z.enum(['viewer', 'commenter', 'editor']),
    invitedBy: z.string().trim().max(120).optional().default('Workspace Owner'),
  });

  app.get('/api/pages/:pageId/shares', async (req, res) => {
    const pageId = String(req.params.pageId || '').trim();
    const shareToken = req.get('x-folio-share-token');
    if (shareToken) {
      const check = await verifyPageShareTokenAccess(shareToken, pageId, 'manage_shares');
      if (!check.ok) {
        res.status(check.status).json({ error: check.error });
        return;
      }
    }
    const grants = await prisma.pageShareGrant.findMany({
      where: { pageId },
      orderBy: { createdAt: 'desc' },
    });
    res.json({
      shares: grants.map((g) => ({
        id: g.id,
        pageId: g.pageId,
        granteeEmail: g.granteeEmail,
        granteeName: g.granteeName,
        role: g.role,
        tokenPreview: g.tokenPreview,
        invitedBy: g.invitedBy,
        revokedAt: g.revokedAt ? g.revokedAt.toISOString() : null,
        createdAt: g.createdAt.toISOString(),
      })),
    });
  });

  app.post('/api/pages/:pageId/shares', async (req, res) => {
    const pageId = String(req.params.pageId || '').trim();
    const shareToken = req.get('x-folio-share-token');
    if (shareToken) {
      const check = await verifyPageShareTokenAccess(shareToken, pageId, 'manage_shares');
      if (!check.ok) {
        res.status(check.status).json({ error: check.error });
        return;
      }
    }
    const parsed = ShareGrantCreateSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Valid email and role (viewer, commenter, editor) are required.' });
      return;
    }

    const rawInviteToken = `fsh_${crypto.randomBytes(20).toString('hex')}`;
    const inviteTokenHash = hashShareToken(rawInviteToken);
    const tokenPreview = `${rawInviteToken.slice(0, 10)}…${rawInviteToken.slice(-4)}`;

    // Revoke any prior active grant for the same email on this page so role transitions stay single-source
    await prisma.pageShareGrant.updateMany({
      where: {
        pageId,
        granteeEmail: parsed.data.granteeEmail.toLowerCase(),
        revokedAt: null,
      },
      data: { revokedAt: new Date() },
    });

    const created = await prisma.pageShareGrant.create({
      data: {
        workspaceId: 'default',
        pageId,
        granteeEmail: parsed.data.granteeEmail.toLowerCase(),
        granteeName: parsed.data.granteeName || parsed.data.granteeEmail.split('@')[0],
        role: parsed.data.role,
        inviteTokenHash,
        tokenPreview,
        invitedBy: parsed.data.invitedBy,
      },
    });

    await prisma.workspaceNotification.create({
      data: {
        workspaceId: 'default',
        recipient: created.granteeEmail,
        kind: 'share_invite',
        title: `Invited to page (${created.role})`,
        body: `${created.invitedBy} granted ${created.role} access to ${created.granteeEmail}`,
        pageId,
        actorName: created.invitedBy,
      },
    });

    res.status(201).json({
      share: {
        id: created.id,
        pageId: created.pageId,
        granteeEmail: created.granteeEmail,
        granteeName: created.granteeName,
        role: created.role,
        tokenPreview: created.tokenPreview,
        invitedBy: created.invitedBy,
        revokedAt: null,
        createdAt: created.createdAt.toISOString(),
      },
      rawInviteToken,
    });
  });

  app.delete('/api/pages/:pageId/shares/:shareId', async (req, res) => {
    const pageId = String(req.params.pageId || '').trim();
    const shareId = String(req.params.shareId || '').trim();
    const shareToken = req.get('x-folio-share-token');
    if (shareToken) {
      const check = await verifyPageShareTokenAccess(shareToken, pageId, 'manage_shares');
      if (!check.ok) {
        res.status(check.status).json({ error: check.error });
        return;
      }
    }
    const existing = await prisma.pageShareGrant.findUnique({ where: { id: shareId } });
    if (!existing || existing.pageId !== pageId) {
      res.status(404).json({ error: 'Share grant not found for this page.' });
      return;
    }
    const updated = await prisma.pageShareGrant.update({
      where: { id: shareId },
      data: { revokedAt: new Date() },
    });
    res.json({
      ok: true,
      revokedAt: updated.revokedAt ? updated.revokedAt.toISOString() : null,
    });
  });

  app.get('/api/shared-pages/:pageId', async (req, res) => {
    const pageId = String(req.params.pageId || '').trim();
    const rawToken = String(req.get('x-folio-share-token') || req.query.token || '').trim();
    if (!rawToken) {
      res.status(401).json({ error: 'Collaborator share token required.' });
      return;
    }
    const check = await verifyPageShareTokenAccess(rawToken, pageId, 'read');
    if (!check.ok) {
      res.status(check.status).json({ error: check.error });
      return;
    }
    const indexedDoc = await prisma.agentDocumentIndex.findUnique({ where: { id: pageId } });
    const comments = await prisma.pageCommentThread.findMany({
      where: { pageId },
      include: { messages: { orderBy: { createdAt: 'asc' } } },
      orderBy: { createdAt: 'desc' },
    });
    res.json({
      ok: true,
      pageId,
      role: check.role,
      granteeEmail: check.granteeEmail,
      granteeName: check.granteeName,
      permissions: {
        canRead: canPerformPageAction(check.role, 'read'),
        canComment: canPerformPageAction(check.role, 'comment'),
        canEdit: canPerformPageAction(check.role, 'edit'),
      },
      previewTitle: indexedDoc?.title ?? null,
      previewMarkdown: indexedDoc?.markdown ?? null,
      commentCount: comments.length,
    });
  });

  const CommentCreateSchema = z.object({
    blockId: z.string().trim().max(160).nullable().optional(),
    anchorQuote: z.string().max(600).optional().default(''),
    authorName: z.string().trim().min(1).max(120).optional().default('Workspace Collaborator'),
    authorEmail: z.string().trim().max(180).optional().default(''),
    bodyMarkdown: z.string().trim().min(1).max(8000),
    pageTitle: z.string().trim().max(200).optional().default('Page'),
  });

  const CommentReplySchema = z.object({
    authorName: z.string().trim().min(1).max(120).optional().default('Workspace Collaborator'),
    authorEmail: z.string().trim().max(180).optional().default(''),
    bodyMarkdown: z.string().trim().min(1).max(8000),
    pageTitle: z.string().trim().max(200).optional().default('Page'),
  });

  const CommentStatusSchema = z.object({
    status: z.enum(['open', 'resolved']),
    resolvedBy: z.string().trim().max(120).optional().default('Workspace Collaborator'),
  });

  const mapCommentThread = (t: {
    id: string;
    pageId: string;
    blockId: string | null;
    anchorQuote: string;
    status: string;
    createdBy: string;
    resolvedBy: string | null;
    resolvedAt: Date | null;
    createdAt: Date;
    updatedAt: Date;
    messages: Array<{
      id: string;
      threadId: string;
      authorName: string;
      authorEmail: string;
      bodyMarkdown: string;
      mentionsJson: string;
      createdAt: Date;
    }>;
  }) => ({
    id: t.id,
    pageId: t.pageId,
    blockId: t.blockId,
    anchorQuote: t.anchorQuote,
    status: t.status === 'resolved' ? 'resolved' : 'open',
    createdBy: t.createdBy,
    resolvedBy: t.resolvedBy,
    resolvedAt: t.resolvedAt ? t.resolvedAt.toISOString() : null,
    createdAt: t.createdAt.toISOString(),
    updatedAt: t.updatedAt.toISOString(),
    messages: t.messages.map((m) => ({
      id: m.id,
      threadId: m.threadId,
      authorName: m.authorName,
      authorEmail: m.authorEmail,
      bodyMarkdown: m.bodyMarkdown,
      mentions: safeJsonParse<string[]>(m.mentionsJson, []),
      createdAt: m.createdAt.toISOString(),
    })),
  });

  app.get('/api/pages/:pageId/comments', async (req, res) => {
    const pageId = String(req.params.pageId || '').trim();
    const shareToken = req.get('x-folio-share-token');
    if (shareToken) {
      const check = await verifyPageShareTokenAccess(shareToken, pageId, 'read');
      if (!check.ok) {
        res.status(check.status).json({ error: check.error });
        return;
      }
    }
    const threads = await prisma.pageCommentThread.findMany({
      where: { pageId },
      include: { messages: { orderBy: { createdAt: 'asc' } } },
      orderBy: { createdAt: 'desc' },
    });
    res.json({ threads: threads.map(mapCommentThread) });
  });

  app.post('/api/pages/:pageId/comments', async (req, res) => {
    const pageId = String(req.params.pageId || '').trim();
    const shareToken = req.get('x-folio-share-token');
    let effectiveAuthorName: string | undefined;
    let effectiveAuthorEmail: string | undefined;
    if (shareToken) {
      const check = await verifyPageShareTokenAccess(shareToken, pageId, 'comment');
      if (!check.ok) {
        res.status(check.status).json({ error: check.error });
        return;
      }
      effectiveAuthorName = check.granteeName;
      effectiveAuthorEmail = check.granteeEmail;
    }

    const parsed = CommentCreateSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Comment body is required.' });
      return;
    }

    const authorName = effectiveAuthorName || parsed.data.authorName;
    const authorEmail = effectiveAuthorEmail || parsed.data.authorEmail;
    const mentions = extractMentions(parsed.data.bodyMarkdown);

    const created = await prisma.pageCommentThread.create({
      data: {
        workspaceId: 'default',
        pageId,
        blockId: parsed.data.blockId ?? null,
        anchorQuote: parsed.data.anchorQuote,
        status: 'open',
        createdBy: authorName,
        messages: {
          create: {
            authorName,
            authorEmail,
            bodyMarkdown: parsed.data.bodyMarkdown,
            mentionsJson: JSON.stringify(mentions),
          },
        },
      },
      include: { messages: { orderBy: { createdAt: 'asc' } } },
    });

    for (const handle of mentions) {
      await prisma.workspaceNotification.create({
        data: {
          workspaceId: 'default',
          recipient: handle,
          kind: 'mention',
          title: `@${handle} mentioned on ${parsed.data.pageTitle}`,
          body: `${authorName}: ${parsed.data.bodyMarkdown.slice(0, 180)}`,
          pageId,
          threadId: created.id,
          actorName: authorName,
        },
      });
    }

    res.status(201).json({ thread: mapCommentThread(created) });
  });

  app.post('/api/comments/:threadId/messages', async (req, res) => {
    const threadId = String(req.params.threadId || '').trim();
    const existing = await prisma.pageCommentThread.findUnique({ where: { id: threadId } });
    if (!existing) {
      res.status(404).json({ error: 'Comment thread not found.' });
      return;
    }

    const shareToken = req.get('x-folio-share-token');
    let effectiveAuthorName: string | undefined;
    let effectiveAuthorEmail: string | undefined;
    if (shareToken) {
      const check = await verifyPageShareTokenAccess(shareToken, existing.pageId, 'comment');
      if (!check.ok) {
        res.status(check.status).json({ error: check.error });
        return;
      }
      effectiveAuthorName = check.granteeName;
      effectiveAuthorEmail = check.granteeEmail;
    }

    const parsed = CommentReplySchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Reply body is required.' });
      return;
    }

    const authorName = effectiveAuthorName || parsed.data.authorName;
    const authorEmail = effectiveAuthorEmail || parsed.data.authorEmail;
    const mentions = extractMentions(parsed.data.bodyMarkdown);

    await prisma.pageCommentMessage.create({
      data: {
        threadId,
        authorName,
        authorEmail,
        bodyMarkdown: parsed.data.bodyMarkdown,
        mentionsJson: JSON.stringify(mentions),
      },
    });

    for (const handle of mentions) {
      await prisma.workspaceNotification.create({
        data: {
          workspaceId: 'default',
          recipient: handle,
          kind: 'mention',
          title: `@${handle} mentioned in thread on ${parsed.data.pageTitle}`,
          body: `${authorName}: ${parsed.data.bodyMarkdown.slice(0, 180)}`,
          pageId: existing.pageId,
          threadId,
          actorName: authorName,
        },
      });
    }

    const updated = await prisma.pageCommentThread.findUniqueOrThrow({
      where: { id: threadId },
      include: { messages: { orderBy: { createdAt: 'asc' } } },
    });
    res.status(201).json({ thread: mapCommentThread(updated) });
  });

  app.patch('/api/comments/:threadId', async (req, res) => {
    const threadId = String(req.params.threadId || '').trim();
    const existing = await prisma.pageCommentThread.findUnique({ where: { id: threadId } });
    if (!existing) {
      res.status(404).json({ error: 'Comment thread not found.' });
      return;
    }

    const shareToken = req.get('x-folio-share-token');
    if (shareToken) {
      const check = await verifyPageShareTokenAccess(shareToken, existing.pageId, 'resolve_comment');
      if (!check.ok) {
        res.status(check.status).json({ error: check.error });
        return;
      }
    }

    const parsed = CommentStatusSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Status must be open or resolved.' });
      return;
    }

    const updated = await prisma.pageCommentThread.update({
      where: { id: threadId },
      data: {
        status: parsed.data.status,
        resolvedBy: parsed.data.status === 'resolved' ? parsed.data.resolvedBy : null,
        resolvedAt: parsed.data.status === 'resolved' ? new Date() : null,
      },
      include: { messages: { orderBy: { createdAt: 'asc' } } },
    });
    res.json({ thread: mapCommentThread(updated) });
  });

  const NotificationEmitSchema = z.object({
    recipient: z.string().trim().min(1).max(120),
    kind: z.enum(['mention', 'comment_reply', 'db_automation', 'handoff', 'share_invite']),
    title: z.string().trim().min(1).max(200),
    body: z.string().trim().max(1000).optional().default(''),
    pageId: z.string().trim().max(160).nullable().optional(),
    threadId: z.string().trim().max(160).nullable().optional(),
    actorName: z.string().trim().max(120).optional().default('Database Automation'),
  });

  app.get('/api/notifications', async (req, res) => {
    const recipientFilter = req.query.recipient ? String(req.query.recipient).trim().replace(/^@/, '') : '';
    const rows = await prisma.workspaceNotification.findMany({
      where: recipientFilter ? { recipient: recipientFilter } : undefined,
      orderBy: { createdAt: 'desc' },
      take: 60,
    });
    const unreadCount = rows.filter((r) => !r.readAt).length;
    res.json({
      unreadCount,
      notifications: rows.map((r) => ({
        id: r.id,
        recipient: r.recipient,
        kind: r.kind,
        title: r.title,
        body: r.body,
        pageId: r.pageId,
        threadId: r.threadId,
        actorName: r.actorName,
        readAt: r.readAt ? r.readAt.toISOString() : null,
        createdAt: r.createdAt.toISOString(),
      })),
    });
  });

  app.post('/api/notifications/emit', async (req, res) => {
    const parsed = NotificationEmitSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid notification payload.' });
      return;
    }
    const created = await prisma.workspaceNotification.create({
      data: {
        workspaceId: 'default',
        recipient: parsed.data.recipient.replace(/^@/, ''),
        kind: parsed.data.kind,
        title: parsed.data.title,
        body: parsed.data.body,
        pageId: parsed.data.pageId ?? null,
        threadId: parsed.data.threadId ?? null,
        actorName: parsed.data.actorName,
      },
    });
    res.status(201).json({
      notification: {
        id: created.id,
        recipient: created.recipient,
        kind: created.kind,
        title: created.title,
        body: created.body,
        pageId: created.pageId,
        threadId: created.threadId,
        actorName: created.actorName,
        readAt: null,
        createdAt: created.createdAt.toISOString(),
      },
    });
  });

  app.post('/api/notifications/mark-read', async (req, res) => {
    const id = req.body && typeof req.body.id === 'string' ? req.body.id.trim() : '';
    if (id) {
      await prisma.workspaceNotification.updateMany({
        where: { id, readAt: null },
        data: { readAt: new Date() },
      });
    } else {
      await prisma.workspaceNotification.updateMany({
        where: { readAt: null },
        data: { readAt: new Date() },
      });
    }
    res.json({ ok: true });
  });

  // ---------------------------------------------------------------------------
  // Zero-Knowledge Clean-SQLite Ciphertext Restore Verifier (E2EE Safe)
  // Forbids plaintext page objects; restores ONLY ciphertext envelopes into an
  // isolated ephemeral SQLite database file, runs PRAGMA integrity_check, and deletes it.
  // ---------------------------------------------------------------------------
  const CiphertextCleanRestoreSchema = z.object({
    vaultKeyFingerprint: z.string().min(1),
    providedVaultKeyFingerprint: z.string().nullable().optional(),
    providedKeyFingerprint: z.string().nullable().optional(),
    bundleSha256: z.string().optional(),
    envelopes: z
      .array(
        z.object({
          entityId: z.string(),
          entityType: z.string().default('page'),
          hlc: z.string(),
          deviceId: z.string().default('restore-check'),
          keyVersion: z.number().default(1),
          iv: z.string(),
          ciphertext: z.string(),
          deleted: z.boolean().default(false),
        })
      )
      .optional(),
  });

  app.post('/api/recovery/verify-clean-restore', async (req, res) => {
    // Hard E2EE invariant: reject any payload containing plaintext page structures
    if (
      req.body &&
      typeof req.body === 'object' &&
      ('pages' in req.body ||
        (req.body.bundle && typeof req.body.bundle === 'object' && 'pages' in req.body.bundle))
    ) {
      res.status(400).json({
        ok: false,
        rejectedBeforeWrite: true,
        zeroKnowledgeEnforced: true,
        error:
          'Zero-knowledge policy: plaintext page objects are forbidden in server restore requests. Send only AES-256-GCM ciphertext envelopes.',
      });
      return;
    }

    const parsed = CiphertextCleanRestoreSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        ok: false,
        rejectedBeforeWrite: true,
        error: 'Malformed ciphertext restore request; rejected before touching fresh SQLite database.',
      });
      return;
    }

    const providedFp = (
      parsed.data.providedKeyFingerprint ??
      parsed.data.providedVaultKeyFingerprint ??
      ''
    ).trim();

    if (!providedFp || providedFp !== parsed.data.vaultKeyFingerprint.trim()) {
      res.status(400).json({
        ok: false,
        rejectedBeforeWrite: true,
        error: 'Vault key fingerprint mismatch or missing — aborted before creating or mutating SQLite database.',
        restoredCiphertextCount: 0,
        verifiedAttachmentsCount: 0,
      });
      return;
    }

    // Load live ciphertext envelopes from SQLite when caller requests live ciphertext verification
    const sourceRecords = parsed.data.envelopes
      ? parsed.data.envelopes
      : (await prisma.encryptedRecord.findMany({ where: { workspaceId: 'default' } })).map((r) => ({
          entityId: r.entityId,
          entityType: r.entityType,
          hlc: r.hlc,
          deviceId: r.deviceId,
          keyVersion: r.keyVersion,
          iv: r.iv,
          ciphertext: r.ciphertext,
          deleted: r.deleted,
        }));

    const canonicalCipherDigest = crypto
      .createHash('sha256')
      .update(
        JSON.stringify(
          sourceRecords
            .map((r) => `${r.entityId}:${r.hlc}:${crypto.createHash('sha256').update(r.ciphertext).digest('hex')}`)
            .sort()
        )
      )
      .digest('hex');

    if (parsed.data.bundleSha256 && parsed.data.bundleSha256 !== canonicalCipherDigest) {
      res.status(400).json({
        ok: false,
        rejectedBeforeWrite: true,
        error: 'Ciphertext bundle SHA-256 checksum mismatch — rejected before touching fresh SQLite instance.',
        restoredCiphertextCount: 0,
        verifiedAttachmentsCount: 0,
      });
      return;
    }

    const tmpId = crypto.randomUUID();
    const tmpDbPath = path.join('/tmp', `folio-ephemeral-clean-restore-${tmpId}.db`);
    const ephemeralPrisma = new PrismaClient({
      datasources: { db: { url: `file:${tmpDbPath}` } },
    });

    try {
      await ephemeralPrisma.$executeRawUnsafe(`
        CREATE TABLE "WorkspaceVault" (
          "id" TEXT NOT NULL PRIMARY KEY,
          "name" TEXT NOT NULL DEFAULT 'Folio Workspace',
          "salt" TEXT NOT NULL,
          "keyFingerprint" TEXT NOT NULL,
          "keyVersion" INTEGER NOT NULL DEFAULT 1,
          "verifierIv" TEXT,
          "verifierCipher" TEXT,
          "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
          "updatedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
        );
      `);
      await ephemeralPrisma.$executeRawUnsafe(`
        CREATE TABLE "EncryptedRecord" (
          "id" TEXT NOT NULL PRIMARY KEY,
          "workspaceId" TEXT NOT NULL DEFAULT 'default',
          "entityType" TEXT NOT NULL DEFAULT 'page',
          "entityId" TEXT NOT NULL,
          "hlc" TEXT NOT NULL,
          "deviceId" TEXT NOT NULL,
          "keyVersion" INTEGER NOT NULL DEFAULT 1,
          "iv" TEXT NOT NULL,
          "ciphertext" TEXT NOT NULL,
          "deleted" BOOLEAN NOT NULL DEFAULT false,
          "serverSeq" INTEGER NOT NULL DEFAULT 1,
          "updatedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
        );
      `);

      const liveVault = await prisma.workspaceVault.findUnique({ where: { id: 'default' } });
      const liveAttachments = await prisma.postAttachment.findMany({
        select: { id: true, sha256: true, contentBase64: true },
      });

      for (const att of liveAttachments) {
        const computedSha = crypto
          .createHash('sha256')
          .update(Buffer.from(att.contentBase64, 'base64'))
          .digest('hex');
        if (computedSha.toLowerCase() !== att.sha256.toLowerCase()) {
          res.status(400).json({
            ok: false,
            rejectedBeforeWrite: true,
            error: `Attachment ${att.id} failed SHA-256 verification before restore.`,
          });
          return;
        }
      }

      // Atomically hydrate the clean ephemeral SQLite database with ONLY ciphertext
      await ephemeralPrisma.$transaction(async (tx) => {
        await tx.$executeRawUnsafe(
          `INSERT INTO "WorkspaceVault" ("id", "name", "salt", "keyFingerprint", "keyVersion") VALUES (?, ?, ?, ?, ?)`,
          'default',
          liveVault?.name || 'Folio Workspace',
          liveVault?.salt || 'ephemeral-salt',
          parsed.data.vaultKeyFingerprint.trim(),
          liveVault?.keyVersion ?? 1
        );

        let seq = 1;
        for (const env of sourceRecords) {
          await tx.$executeRawUnsafe(
            `INSERT INTO "EncryptedRecord" ("id", "workspaceId", "entityType", "entityId", "hlc", "deviceId", "keyVersion", "iv", "ciphertext", "deleted", "serverSeq") VALUES (?, 'default', ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
            `ephem_${seq}`,
            env.entityType,
            env.entityId,
            env.hlc,
            env.deviceId,
            env.keyVersion,
            env.iv,
            env.ciphertext,
            env.deleted ? 1 : 0,
            seq
          );
          seq += 1;
        }
      });

      const integrityRows = await ephemeralPrisma.$queryRawUnsafe<Array<Record<string, unknown>>>(
        'PRAGMA integrity_check;'
      );
      const sqliteIntegrity = String(Object.values(integrityRows[0] ?? { status: 'ok' })[0] ?? 'ok');
      const countRows = await ephemeralPrisma.$queryRawUnsafe<Array<{ cnt: bigint | number }>>(
        'SELECT COUNT(*) as cnt FROM "EncryptedRecord" WHERE "deleted" = 0;'
      );
      const restoredCiphertextCount = Number(countRows[0]?.cnt ?? 0);

      res.json({
        ok: sqliteIntegrity.toLowerCase() === 'ok',
        rejectedBeforeWrite: false,
        zeroKnowledgeEnforced: true,
        ephemeralSqliteIntegrity: sqliteIntegrity,
        ciphertextDigestSha256: canonicalCipherDigest,
        restoredCiphertextCount,
        verifiedAttachmentsCount: liveAttachments.length,
        sampleRestoredEnvelopes: sourceRecords.slice(0, 5),
      });
    } finally {
      await ephemeralPrisma.$disconnect().catch(() => null);
      for (const suffix of ['', '-wal', '-shm', '-journal']) {
        try {
          if (fs.existsSync(`${tmpDbPath}${suffix}`)) {
            fs.unlinkSync(`${tmpDbPath}${suffix}`);
          }
        } catch {
          // Best-effort cleanup of ephemeral SQLite files
        }
      }
    }
  });

  // ---------------------------------------------------------------------------
  // Daily Workspace Switch Spec: Reviewable Proposals & Application Receipts API
  // ---------------------------------------------------------------------------
  function formatProposalRow(
    row: {
      id: string;
      workspaceId: string;
      projectId: string;
      proposalType: string;
      title: string;
      authorName: string;
      authorKind: string;
      targetPageId: string;
      targetRowId: string | null;
      targetSubId: string | null;
      baseRevision: string;
      beforeSummary: string;
      afterSummary: string;
      patchJson: string;
      sourceRefsJson: string;
      status: string;
      conflictSummary: string | null;
      reviewerNote: string | null;
      reviewedBy: string | null;
      reviewedAt: Date | null;
      createdAt: Date;
      updatedAt: Date;
    },
    receipt?: {
      id: string;
      proposalId: string;
      projectId: string;
      targetPageId: string;
      outcome: string;
      actorName: string;
      resultingRevision: string | null;
      updatedItemLink: string | null;
      reasonSummary: string;
      createdAt: Date;
    } | null
  ) {
    let patch: Record<string, unknown> = {};
    let sourceRefs: unknown[] = [];
    try {
      patch = JSON.parse(row.patchJson || '{}');
    } catch {
      patch = {};
    }
    try {
      const p = JSON.parse(row.sourceRefsJson || '[]');
      sourceRefs = Array.isArray(p) ? p : [];
    } catch {
      sourceRefs = [];
    }
    return {
      id: row.id,
      workspaceId: row.workspaceId,
      projectId: row.projectId,
      proposalType: row.proposalType,
      title: row.title,
      authorName: row.authorName,
      authorKind: row.authorKind,
      targetPageId: row.targetPageId,
      targetRowId: row.targetRowId,
      targetSubId: row.targetSubId,
      baseRevision: row.baseRevision,
      beforeSummary: row.beforeSummary,
      afterSummary: row.afterSummary,
      patch,
      sourceRefs,
      status: row.status,
      conflictSummary: row.conflictSummary,
      reviewerNote: row.reviewerNote,
      reviewedBy: row.reviewedBy,
      reviewedAt: row.reviewedAt ? row.reviewedAt.toISOString() : null,
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
      receipt: receipt
        ? {
            id: receipt.id,
            proposalId: receipt.proposalId,
            projectId: receipt.projectId,
            targetPageId: receipt.targetPageId,
            outcome: receipt.outcome,
            actorName: receipt.actorName,
            resultingRevision: receipt.resultingRevision,
            updatedItemLink: receipt.updatedItemLink,
            reasonSummary: receipt.reasonSummary,
            createdAt: receipt.createdAt.toISOString(),
          }
        : null,
    };
  }

  app.get('/api/proposals', async (req, res) => {
    const projectId = typeof req.query.projectId === 'string' ? req.query.projectId.trim() : '';
    const shareToken = String(req.header('x-folio-share-token') || '').trim();

    let restrictedPageId: string | null = null;
    if (shareToken) {
      const tokenHash = crypto.createHash('sha256').update(shareToken).digest('hex');
      const grant = await prisma.pageShareGrant.findUnique({ where: { inviteTokenHash: tokenHash } });
      if (!grant || grant.revokedAt) {
        res.status(403).json({ error: 'Access denied or share grant revoked.' });
        return;
      }
      restrictedPageId = grant.pageId;
    }

    const rows = await prisma.changeProposalRecord.findMany({
      where: {
        workspaceId: 'default',
        ...(projectId ? { projectId } : {}),
        ...(restrictedPageId ? { targetPageId: restrictedPageId } : {}),
      },
      orderBy: { createdAt: 'desc' },
    });

    const receipts = await prisma.proposalApplicationReceipt.findMany({
      where: { proposalId: { in: rows.map((r) => r.id) } },
    });
    const receiptMap = new Map(receipts.map((rc) => [rc.proposalId, rc]));

    res.json({
      proposals: rows.map((r) => formatProposalRow(r, receiptMap.get(r.id) ?? null)),
    });
  });

  const CreateProposalSchema = z.object({
    projectId: z.string().min(1),
    proposalType: z.enum(['task_update', 'decision_draft', 'document_edit']),
    title: z.string().min(1).max(240),
    authorName: z.string().min(1).max(80).default('Workspace Contributor'),
    authorKind: z.enum(['agent', 'human']).default('agent'),
    targetPageId: z.string().min(1),
    targetRowId: z.string().nullable().optional(),
    targetSubId: z.string().nullable().optional(),
    baseRevision: z.string().min(1),
    beforeSummary: z.string().max(8000),
    afterSummary: z.string().max(8000),
    patch: z.record(z.string(), z.any()).default({}),
    sourceRefs: z
      .array(
        z.object({
          label: z.string(),
          targetId: z.string().optional(),
          url: z.string().optional(),
        })
      )
      .default([]),
  });

  app.post('/api/proposals', async (req, res) => {
    const parsed = CreateProposalSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid proposal payload.' });
      return;
    }
    const d = parsed.data;
    const created = await runWithSqliteBusyRetry(() =>
      prisma.changeProposalRecord.create({
        data: {
          workspaceId: 'default',
          projectId: d.projectId,
          proposalType: d.proposalType,
          title: d.title,
          authorName: d.authorName,
          authorKind: d.authorKind,
          targetPageId: d.targetPageId,
          targetRowId: d.targetRowId ?? null,
          targetSubId: d.targetSubId ?? null,
          baseRevision: d.baseRevision,
          beforeSummary: d.beforeSummary,
          afterSummary: d.afterSummary,
          patchJson: JSON.stringify(d.patch),
          sourceRefsJson: JSON.stringify(d.sourceRefs),
          status: 'pending',
        },
      })
    );
    broadcastAgentBoardEvent({ action: 'proposal:created', proposalId: created.id });
    res.status(201).json({ proposal: formatProposalRow(created, null) });
  });

  const ReviewProposalSchema = z.object({
    decision: z.enum(['approve', 'request_revision', 'dismiss']),
    actorName: z.string().min(1).max(80).default('Owner'),
    reviewerNote: z.string().max(1000).optional(),
    currentTargetRevision: z.string().optional(),
    currentTargetSummary: z.string().optional(),
    resultingRevision: z.string().optional(),
    accessRevoked: z.boolean().optional(),
  });

  app.post('/api/proposals/:id/review', async (req, res) => {
    const proposalId = String(req.params.id || '').trim();
    const parsed = ReviewProposalSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid review decision payload.' });
      return;
    }
    const d = parsed.data;

    const existing = await prisma.changeProposalRecord.findUnique({ where: { id: proposalId } });
    if (!existing) {
      res.status(404).json({ error: 'Proposal not found.' });
      return;
    }

    // 1. Idempotent replay check: if already applied, return existing receipt without mutating a second time
    const priorReceipt = await prisma.proposalApplicationReceipt.findUnique({
      where: { proposalId: existing.id },
    });
    if (priorReceipt && priorReceipt.outcome === 'applied') {
      res.json({
        ok: true,
        alreadyAppliedReplay: true,
        proposal: formatProposalRow(existing, priorReceipt),
        receipt: {
          id: priorReceipt.id,
          proposalId: priorReceipt.proposalId,
          projectId: priorReceipt.projectId,
          targetPageId: priorReceipt.targetPageId,
          outcome: priorReceipt.outcome,
          actorName: priorReceipt.actorName,
          resultingRevision: priorReceipt.resultingRevision,
          updatedItemLink: priorReceipt.updatedItemLink,
          reasonSummary: priorReceipt.reasonSummary,
          createdAt: priorReceipt.createdAt.toISOString(),
        },
      });
      return;
    }

    // 2. Destination rechecks reviewer access (via share token or explicit revoked-access guard)
    const shareToken = String(req.header('x-folio-share-token') || '').trim();
    let accessDenied = Boolean(d.accessRevoked);
    if (shareToken) {
      const tokenHash = crypto.createHash('sha256').update(shareToken).digest('hex');
      const grant = await prisma.pageShareGrant.findUnique({ where: { inviteTokenHash: tokenHash } });
      if (!grant || grant.revokedAt || grant.pageId !== existing.targetPageId || grant.role !== 'editor') {
        accessDenied = true;
      }
    }

    if (accessDenied) {
      const denialReceipt = await runWithSqliteBusyRetry(() =>
        prisma.proposalApplicationReceipt.upsert({
          where: { proposalId: existing.id },
          update: {
            outcome: 'denied',
            actorName: d.actorName,
            resultingRevision: null,
            updatedItemLink: null,
            reasonSummary: 'Access revoked before application; target was not modified.',
          },
          create: {
            proposalId: existing.id,
            workspaceId: existing.workspaceId,
            projectId: existing.projectId,
            targetPageId: existing.targetPageId,
            outcome: 'denied',
            actorName: d.actorName,
            resultingRevision: null,
            updatedItemLink: null,
            reasonSummary: 'Access revoked before application; target was not modified.',
          },
        })
      );
      await runWithSqliteBusyRetry(() =>
        prisma.changeProposalRecord.update({
          where: { id: existing.id },
          data: {
            status: 'denied',
            reviewedBy: d.actorName,
            reviewedAt: new Date(),
          },
        })
      );
      // Do NOT leak restricted content or summaries on access denial
      res.status(403).json({
        ok: false,
        outcome: 'denied',
        error: 'Access denied: reviewer no longer has permission to apply this proposal.',
        receiptId: denialReceipt.id,
      });
      return;
    }

    if (d.decision === 'dismiss' || d.decision === 'request_revision') {
      const nextStatus = d.decision === 'dismiss' ? 'dismissed' : 'revision_requested';
      const updated = await runWithSqliteBusyRetry(() =>
        prisma.changeProposalRecord.update({
          where: { id: existing.id },
          data: {
            status: nextStatus,
            reviewerNote: d.reviewerNote ?? null,
            reviewedBy: d.actorName,
            reviewedAt: new Date(),
          },
        })
      );
      const rcpt = await runWithSqliteBusyRetry(() =>
        prisma.proposalApplicationReceipt.upsert({
          where: { proposalId: existing.id },
          update: {
            outcome: nextStatus,
            actorName: d.actorName,
            reasonSummary: d.reviewerNote || `Proposal ${nextStatus.replace('_', ' ')}.`,
          },
          create: {
            proposalId: existing.id,
            workspaceId: existing.workspaceId,
            projectId: existing.projectId,
            targetPageId: existing.targetPageId,
            outcome: nextStatus,
            actorName: d.actorName,
            reasonSummary: d.reviewerNote || `Proposal ${nextStatus.replace('_', ' ')}.`,
          },
        })
      );
      res.json({ ok: true, proposal: formatProposalRow(updated, rcpt) });
      return;
    }

    // 3. Approval path: check both client-reported target revision AND server-side competing applied proposals
    const siblingApplied = await prisma.changeProposalRecord.findFirst({
      where: {
        id: { not: existing.id },
        targetPageId: existing.targetPageId,
        targetSubId: existing.targetSubId,
        status: 'applied',
        baseRevision: existing.baseRevision,
      },
    });

    const revisionMismatch =
      Boolean(siblingApplied) ||
      Boolean(d.currentTargetRevision && d.currentTargetRevision !== existing.baseRevision);

    if (revisionMismatch) {
      const newerSummary =
        d.currentTargetSummary || siblingApplied?.afterSummary || 'Modified by a newer applied change';
      const newerRev = d.currentTargetRevision || `post-${siblingApplied?.id || 'update'}`;
      const conflictMsg = `Target advanced from ${existing.baseRevision} to ${newerRev}. Diff refreshed against current value: "${newerSummary}".`;

      const conflicted = await runWithSqliteBusyRetry(() =>
        prisma.changeProposalRecord.update({
          where: { id: existing.id },
          data: {
            status: 'conflict',
            beforeSummary: newerSummary,
            baseRevision: newerRev,
            conflictSummary: conflictMsg,
            reviewedBy: d.actorName,
            reviewedAt: new Date(),
          },
        })
      );
      const conflictReceipt = await runWithSqliteBusyRetry(() =>
        prisma.proposalApplicationReceipt.upsert({
          where: { proposalId: existing.id },
          update: {
            outcome: 'conflict',
            actorName: d.actorName,
            resultingRevision: newerRev,
            updatedItemLink: existing.targetPageId,
            reasonSummary: conflictMsg,
          },
          create: {
            proposalId: existing.id,
            workspaceId: existing.workspaceId,
            projectId: existing.projectId,
            targetPageId: existing.targetPageId,
            outcome: 'conflict',
            actorName: d.actorName,
            resultingRevision: newerRev,
            updatedItemLink: existing.targetPageId,
            reasonSummary: conflictMsg,
          },
        })
      );

      res.status(409).json({
        ok: false,
        conflict: true,
        proposal: formatProposalRow(conflicted, conflictReceipt),
      });
      return;
    }

    // 4. Record confirmed application & receipt once client supplies resultingRevision (or stage awaiting client confirmation)
    const finalStatus = d.resultingRevision ? 'applied' : 'approved_awaiting_client';
    const updated = await runWithSqliteBusyRetry(() =>
      prisma.changeProposalRecord.update({
        where: { id: existing.id },
        data: {
          status: finalStatus,
          conflictSummary: null,
          reviewerNote: d.reviewerNote ?? null,
          reviewedBy: d.actorName,
          reviewedAt: new Date(),
        },
      })
    );

    let receipt = null;
    if (d.resultingRevision) {
      receipt = await runWithSqliteBusyRetry(() =>
        prisma.proposalApplicationReceipt.upsert({
          where: { proposalId: existing.id },
          update: {
            outcome: 'applied',
            actorName: d.actorName,
            resultingRevision: d.resultingRevision,
            updatedItemLink: existing.targetRowId
              ? `${existing.targetPageId}:${existing.targetRowId}`
              : existing.targetPageId,
            reasonSummary: `Applied ${existing.proposalType.replace('_', ' ')} at revision ${d.resultingRevision}.`,
          },
          create: {
            proposalId: existing.id,
            workspaceId: existing.workspaceId,
            projectId: existing.projectId,
            targetPageId: existing.targetPageId,
            outcome: 'applied',
            actorName: d.actorName,
            resultingRevision: d.resultingRevision,
            updatedItemLink: existing.targetRowId
              ? `${existing.targetPageId}:${existing.targetRowId}`
              : existing.targetPageId,
            reasonSummary: `Applied ${existing.proposalType.replace('_', ' ')} at revision ${d.resultingRevision}.`,
          },
        })
      );
    }

    broadcastAgentBoardEvent({ action: 'proposal:updated', proposalId: updated.id, status: finalStatus });
    res.json({
      ok: true,
      alreadyAppliedReplay: false,
      proposal: formatProposalRow(updated, receipt),
    });
  });

  app.post('/api/proposals/:id/confirm-applied', async (req, res) => {
    const proposalId = String(req.params.id || '').trim();
    const resultingRevision = String(req.body?.resultingRevision || '').trim();
    const actorName = String(req.body?.actorName || 'Workspace Owner').trim().slice(0, 80);
    if (!resultingRevision) {
      res.status(400).json({ error: 'resultingRevision is required to confirm durable application.' });
      return;
    }
    const existing = await prisma.changeProposalRecord.findUnique({ where: { id: proposalId } });
    if (!existing) {
      res.status(404).json({ error: 'Proposal not found.' });
      return;
    }
    const updated = await runWithSqliteBusyRetry(() =>
      prisma.changeProposalRecord.update({
        where: { id: existing.id },
        data: { status: 'applied' },
      })
    );
    const receipt = await runWithSqliteBusyRetry(() =>
      prisma.proposalApplicationReceipt.upsert({
        where: { proposalId: existing.id },
        update: {
          outcome: 'applied',
          actorName,
          resultingRevision,
          updatedItemLink: existing.targetRowId
            ? `${existing.targetPageId}:${existing.targetRowId}`
            : existing.targetPageId,
          reasonSummary: `Confirmed encrypted client application at revision ${resultingRevision}.`,
        },
        create: {
          proposalId: existing.id,
          workspaceId: existing.workspaceId,
          projectId: existing.projectId,
          targetPageId: existing.targetPageId,
          outcome: 'applied',
          actorName,
          resultingRevision,
          updatedItemLink: existing.targetRowId
            ? `${existing.targetPageId}:${existing.targetRowId}`
            : existing.targetPageId,
          reasonSummary: `Confirmed encrypted client application at revision ${resultingRevision}.`,
        },
      })
    );
    res.json({ ok: true, proposal: formatProposalRow(updated, receipt) });
  });

  app.get('/api/continuity/signals', async (_req, res) => {
    // Ensure realistic open decision comment thread + @Owner mention exist for Continuity pages
    const existingSeedThread = await prisma.pageCommentThread.findUnique({
      where: { id: 'thread_seed_rollout_gate' },
    });
    if (!existingSeedThread || existingSeedThread.pageId !== 'page_dec_live_gate') {
      await runWithSqliteBusyRetry(async () => {
        if (existingSeedThread) {
          await prisma.pageCommentThread.update({
            where: { id: 'thread_seed_rollout_gate' },
            data: { pageId: 'page_dec_live_gate' },
          });
        } else {
          await prisma.pageCommentThread.create({
            data: {
              id: 'thread_seed_rollout_gate',
              pageId: 'page_dec_live_gate',
              blockId: null,
              anchorQuote: 'Require an observed live browser + WebSocket handshake check on 98bd68a',
              status: 'open',
              createdBy: 'Devon (Infra)',
              messages: {
                create: [
                  {
                    id: 'msg_seed_rollout_gate_1',
                    authorName: 'Devon (Infra)',
                    authorEmail: 'devon@folio.local',
                    bodyMarkdown:
                      '@Owner Pre-cutover WAL backup script is ready on staging. Confirm if we hold 98bd68a promotion until nightly batch finishes.',
                    mentionsJson: JSON.stringify(['Owner']),
                  },
                ],
              },
            },
          });
        }

        const notifExists = await prisma.workspaceNotification.findUnique({
          where: { id: 'notif_seed_ken_mention_1' },
        });
        if (!notifExists) {
          await prisma.workspaceNotification.create({
            data: {
              id: 'notif_seed_ken_mention_1',
              workspaceId: 'default',
              recipient: 'Owner',
              kind: 'mention',
              title: '@Owner mentioned in Build 98bd68a Runtime Check Spec',
              body: 'Priya K.: Added retained hashed bundle check to step 3 — ready for your sign-off.',
              pageId: 'page_runtime_check_spec',
              threadId: null,
              actorName: 'Priya K.',
            },
          });
        } else if (notifExists.pageId !== 'page_runtime_check_spec' || notifExists.threadId !== null) {
          await prisma.workspaceNotification.update({
            where: { id: 'notif_seed_ken_mention_1' },
            data: {
              title: '@Owner mentioned in Build 98bd68a Runtime Check Spec',
              body: 'Priya K.: Added retained hashed bundle check to step 3 — ready for your sign-off.',
              pageId: 'page_runtime_check_spec',
              threadId: null,
              actorName: 'Priya K.',
            },
          });
        }
      });
    }

    const [openThreads, unreadMentions] = await Promise.all([
      prisma.pageCommentThread.findMany({
        where: { status: 'open' },
        include: { messages: { orderBy: { createdAt: 'asc' } } },
        orderBy: { updatedAt: 'desc' },
        take: 25,
      }),
      prisma.workspaceNotification.findMany({
        where: {
          workspaceId: 'default',
          readAt: null,
          kind: { in: ['mention', 'comment_reply'] },
        },
        orderBy: { createdAt: 'desc' },
        take: 25,
      }),
    ]);

    res.json({
      openThreads: openThreads.map(mapCommentThread),
      unreadMentions: unreadMentions.map((n) => ({
        id: n.id,
        workspaceId: n.workspaceId,
        recipient: n.recipient,
        kind: n.kind,
        title: n.title,
        body: n.body,
        pageId: n.pageId,
        threadId: n.threadId,
        actorName: n.actorName,
        readAt: n.readAt ? n.readAt.toISOString() : null,
        createdAt: n.createdAt.toISOString(),
      })),
    });
  });

  app.get('/api/system/coexistence-preflight', async (_req, res) => {
    const mem = process.memoryUsage();
    const heapUsedMb = Math.round((mem.heapUsed / (1024 * 1024)) * 10) / 10;
    const rssMb = Math.round((mem.rss / (1024 * 1024)) * 10) / 10;
    const quickCheckRows = await prisma.$queryRawUnsafe<Array<Record<string, unknown>>>('PRAGMA quick_check;');
    const sqliteQuickCheck = String(Object.values(quickCheckRows[0] ?? { status: 'ok' })[0] ?? 'ok');
    const [sharesCount, commentsCount, notificationsCount, pendingMcpWritesCount] = await Promise.all([
      prisma.pageShareGrant.count(),
      prisma.pageCommentThread.count(),
      prisma.workspaceNotification.count(),
      prisma.mcpPageWriteQueue.count({ where: { appliedByClientAt: null } }),
    ]);

    res.json({
      ok: sqliteQuickCheck.toLowerCase() === 'ok' && heapUsedMb < 640,
      sqliteQuickCheck,
      heapUsedMb,
      rssMb,
      heapCeilingMb: 640,
      coexistenceReadyWithDeckwright: sqliteQuickCheck.toLowerCase() === 'ok' && heapUsedMb < 640,
      additiveTables: {
        pageShareGrant: sharesCount,
        pageCommentThread: commentsCount,
        workspaceNotification: notificationsCount,
        pendingMcpWriteQueue: pendingMcpWritesCount,
      },
      activeWsCollaborators: wsClients.size,
      checkedAt: new Date().toISOString(),
    });
  });

  // ---------------------------------------------------------------------------
  // 16J. BUILT-IN JARVIS VOICE & WORKSPACE AGENT HARNESS (/api/jarvis/*)
  // ---------------------------------------------------------------------------
  async function resolveJarvisCaller(req: Request): Promise<
    | { ok: true; email: string; name: string; googleVerified: boolean }
    | { ok: false; status: number; error: string }
  > {
    const rawGoogleHeader = req.headers['x-google-id-token'];
    const googleToken =
      typeof rawGoogleHeader === 'string' && rawGoogleHeader.trim()
        ? rawGoogleHeader.trim()
        : '';
    if (googleToken) {
      const verified = await verifyFirebaseGoogleIdToken(googleToken);
      if (!verified.ok) {
        return { ok: false, status: 401, error: verified.error };
      }
      return {
        ok: true,
        email: verified.identity.email,
        name: verified.identity.name,
        googleVerified: true,
      };
    }

    const folioSession = await authenticateUserRequest(prisma, req);
    if (folioSession) {
      return {
        ok: true,
        email: folioSession.user.email,
        name: folioSession.user.displayName,
        googleVerified: false,
      };
    }

    if (isPublicDemoModeEnabled()) {
      return {
        ok: false,
        status: 403,
        error:
          'Server AI actions are disabled on the public demo storefront. Run your own self-hosted Folio instance with your own API key or local Ollama model.',
      };
    }

    return {
      ok: true,
      email: 'local@folio.workspace',
      name: 'Owner',
      googleVerified: false,
    };
  }

  const jarvisGoogleAuthSchema = z.object({
    idToken: z.string().min(20).max(8192),
  });

  app.post('/api/jarvis/google-auth', async (req, res) => {
    const parsed = jarvisGoogleAuthSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Valid Google ID token is required.' });
      return;
    }
    const verified = await verifyFirebaseGoogleIdToken(parsed.data.idToken);
    if (!verified.ok) {
      res.status(401).json({ error: verified.error });
      return;
    }

    const persona = await ensureJarvisPersonaAndSeedMemory(prisma, 'default');
    const firstName = verified.identity.name.split(/\s+/)[0] || persona.userName;
    const updatedPersona = await prisma.jarvisPersona.update({
      where: { id: 'default' },
      data: {
        googleEmail: verified.identity.email,
        userName:
          persona.userName === 'Owner' || persona.userName === 'Ken' || !persona.userName
            ? firstName
            : persona.userName,
      },
    });

    await upsertJarvisMemory(prisma, {
      workspaceId: 'default',
      category: 'identity',
      memoryKey: 'google_account',
      content: `${verified.identity.name} <${verified.identity.email}>`,
      importance: 5,
      pinned: true,
    });

    const quota = checkAndRecordJarvisQuota(verified.identity.email, 0);
    res.json({
      ok: true,
      googleIdentity: verified.identity,
      persona: {
        agentName: updatedPersona.agentName,
        isNamedByUser: updatedPersona.isNamedByUser,
        userName: updatedPersona.userName,
        voiceName: updatedPersona.voiceName,
        personaPrompt: updatedPersona.personaPrompt,
        googleEmail: updatedPersona.googleEmail,
      },
      freeTierGemini: {
        enabled: getServerGeminiClient().ok,
        models: JARVIS_MODELS,
        remainingDailyTokens: quota.remainingDailyTokens,
        dailyLimit: quota.dailyLimit,
      },
    });
  });

  app.get('/api/jarvis/bootstrap', async (req, res) => {
    const caller = await resolveJarvisCaller(req);
    if (!caller.ok) {
      res.status(caller.status).json({ error: caller.error });
      return;
    }

    const persona = await ensureJarvisPersonaAndSeedMemory(prisma, 'default');
    let sessions = await prisma.jarvisSession.findMany({
      where: { workspaceId: 'default', archived: false },
      orderBy: { updatedAt: 'desc' },
      take: 25,
    });

    if (sessions.length === 0) {
      const initial = await prisma.jarvisSession.create({
        data: {
          workspaceId: 'default',
          userEmail: caller.email,
          title: 'Workspace Session 1',
        },
      });
      sessions = [initial];
    }

    const activeSession = await getJarvisSessionDetail(prisma, sessions[0].id);
    const [memories, totalStoredChunks, consentedPageCount] = await Promise.all([
      prisma.jarvisMemoryItem.findMany({
        where: { workspaceId: 'default' },
        orderBy: [{ pinned: 'desc' }, { importance: 'desc' }, { updatedAt: 'desc' }],
        take: 40,
      }),
      prisma.jarvisEmbeddingChunk.count({ where: { workspaceId: 'default' } }),
      prisma.agentDocumentIndex.count({ where: { workspaceId: 'default' } }),
    ]);

    const geminiStatus = getServerGeminiClient();
    const quota = checkAndRecordJarvisQuota(caller.email, 0);

    res.json({
      ok: true,
      persona,
      caller: {
        email: caller.email,
        name: caller.name,
        googleVerified: caller.googleVerified,
      },
      sessions: sessions.map((s) => ({
        id: s.id,
        title: s.title,
        tokenEstimate: s.tokenEstimate,
        tokenBudget: s.tokenBudget,
        compactionCount: s.compactionCount,
        activeProjectId: s.activeProjectId,
        updatedAt: s.updatedAt.toISOString(),
      })),
      activeSession,
      memories: memories.map((m) => ({
        id: m.id,
        category: m.category,
        memoryKey: m.memoryKey,
        content: m.content,
        importance: m.importance,
        pinned: m.pinned,
        updatedAt: m.updatedAt.toISOString(),
      })),
      indexStats: {
        totalStoredChunks,
        consentedPageCount,
        embeddingModel: JARVIS_MODELS.embedding,
      },
      freeTierGemini: {
        configured: geminiStatus.ok,
        models: JARVIS_MODELS,
        remainingDailyTokens: quota.remainingDailyTokens,
        dailyLimit: quota.dailyLimit,
      },
    });
  });

  const jarvisPersonaPatchSchema = z.object({
    agentName: z.string().trim().min(1).max(32).optional(),
    userName: z.string().trim().min(1).max(32).optional(),
    voiceName: z.enum(['Charon', 'Puck', 'Fenrir', 'Kore', 'Zephyr']).optional(),
    personaPrompt: z.string().trim().min(4).max(500).optional(),
  });

  app.put('/api/jarvis/persona', async (req, res) => {
    const caller = await resolveJarvisCaller(req);
    if (!caller.ok) {
      res.status(caller.status).json({ error: caller.error });
      return;
    }
    const parsed = jarvisPersonaPatchSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid persona fields.' });
      return;
    }
    await ensureJarvisPersonaAndSeedMemory(prisma, 'default');
    const updated = await prisma.jarvisPersona.update({
      where: { id: 'default' },
      data: {
        agentName: parsed.data.agentName,
        isNamedByUser: parsed.data.agentName ? true : undefined,
        userName: parsed.data.userName,
        voiceName: parsed.data.voiceName,
        personaPrompt: parsed.data.personaPrompt,
      },
    });
    if (parsed.data.agentName) {
      await upsertJarvisMemory(prisma, {
        workspaceId: 'default',
        category: 'identity',
        memoryKey: 'agent_name',
        content: parsed.data.agentName,
        importance: 5,
        pinned: true,
      });
    }
    if (parsed.data.userName) {
      await upsertJarvisMemory(prisma, {
        workspaceId: 'default',
        category: 'identity',
        memoryKey: 'user_name',
        content: parsed.data.userName,
        importance: 5,
        pinned: true,
      });
    }
    res.json({
      ok: true,
      persona: {
        agentName: updated.agentName,
        isNamedByUser: updated.isNamedByUser,
        userName: updated.userName,
        voiceName: updated.voiceName,
        personaPrompt: updated.personaPrompt,
        googleEmail: updated.googleEmail,
      },
    });
  });

  app.post('/api/jarvis/sessions', async (req, res) => {
    const caller = await resolveJarvisCaller(req);
    if (!caller.ok) {
      res.status(caller.status).json({ error: caller.error });
      return;
    }
    const titleRaw = typeof req.body?.title === 'string' ? req.body.title.trim().slice(0, 64) : '';
    const count = await prisma.jarvisSession.count({ where: { workspaceId: 'default' } });
    const created = await prisma.jarvisSession.create({
      data: {
        workspaceId: 'default',
        userEmail: caller.email,
        title: titleRaw || `Session ${count + 1}`,
      },
    });
    const detail = await getJarvisSessionDetail(prisma, created.id);
    res.status(201).json({ ok: true, session: detail });
  });

  app.get('/api/jarvis/sessions/:id', async (req, res) => {
    const caller = await resolveJarvisCaller(req);
    if (!caller.ok) {
      res.status(caller.status).json({ error: caller.error });
      return;
    }
    const detail = await getJarvisSessionDetail(prisma, req.params.id);
    if (!detail) {
      res.status(404).json({ error: 'Session not found.' });
      return;
    }
    res.json({ ok: true, session: detail });
  });

  app.delete('/api/jarvis/sessions/:id', async (req, res) => {
    const caller = await resolveJarvisCaller(req);
    if (!caller.ok) {
      res.status(caller.status).json({ error: caller.error });
      return;
    }
    await prisma.jarvisSession.deleteMany({ where: { id: req.params.id } });
    res.json({ ok: true });
  });

  app.post('/api/jarvis/sessions/:id/compact', async (req, res) => {
    const caller = await resolveJarvisCaller(req);
    if (!caller.ok) {
      res.status(caller.status).json({ error: caller.error });
      return;
    }
    const exists = await prisma.jarvisSession.findUnique({ where: { id: req.params.id } });
    if (!exists) {
      res.status(404).json({ error: 'Session not found.' });
      return;
    }
    const result = await compactJarvisSessionNow(prisma, req.params.id, true);
    const updatedSession = await getJarvisSessionDetail(prisma, req.params.id);
    res.json({
      ok: true,
      ...result,
      session: updatedSession,
    });
  });

  const jarvisMemoryCreateSchema = z.object({
    category: z.enum(['identity', 'preference', 'project', 'decision', 'episodic', 'fact']).default('fact'),
    memoryKey: z.string().trim().min(1).max(64),
    content: z.string().trim().min(1).max(1200),
    importance: z.number().int().min(1).max(5).optional(),
    pinned: z.boolean().optional(),
  });

  app.post('/api/jarvis/memories', async (req, res) => {
    const caller = await resolveJarvisCaller(req);
    if (!caller.ok) {
      res.status(caller.status).json({ error: caller.error });
      return;
    }
    const parsed = jarvisMemoryCreateSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Valid memoryKey and content are required.' });
      return;
    }
    const saved = await upsertJarvisMemory(prisma, {
      workspaceId: 'default',
      ...parsed.data,
    });
    res.status(201).json({ ok: true, memory: saved });
  });

  app.delete('/api/jarvis/memories/:id', async (req, res) => {
    const caller = await resolveJarvisCaller(req);
    if (!caller.ok) {
      res.status(caller.status).json({ error: caller.error });
      return;
    }
    await prisma.jarvisMemoryItem.deleteMany({ where: { id: req.params.id } });
    res.json({ ok: true });
  });

  app.post('/api/jarvis/index-sync', async (req, res) => {
    const caller = await resolveJarvisCaller(req);
    if (!caller.ok) {
      res.status(caller.status).json({ error: caller.error });
      return;
    }
    const stats = await syncJarvisSemanticIndex(prisma, 'default');
    res.json({ ok: true, ...stats });
  });

  const jarvisEnvironmentTelemetrySchema = z.object({
    workspaceName: z.string().max(160),
    themeMode: z.enum(['day', 'night']),
    aeroGlassEnabled: z.boolean(),
    aeroVariant: z.enum(['win7-day', 'vista-night', 'classic-solid']),
    sidebarOpen: z.boolean(),
    editorMode: z.enum(['blocks', 'markdown']),
    splitPeekTitle: z.string().max(240).nullable(),
    syncStatus: z.string().max(120),
    vaultLocked: z.boolean(),
    privateVaultPageCount: z.number().int().min(0).max(10000),
    trashedPageCount: z.number().int().min(0).max(10000),
    openProposalsCount: z.number().int().min(0).max(10000),
    openAgentBlockers: z.number().int().min(0).max(10000),
    unreadMentionsCount: z.number().int().min(0).max(10000),
    localTimeLabel: z.string().max(64),
    recentUiEvents: z
      .array(
        z.object({
          kind: z.enum(['theme', 'glass', 'navigation', 'workspace_edit']),
          summary: z.string().max(240),
          atIso: z.string().max(48),
        })
      )
      .max(12),
  });

  const jarvisTurnSchema = z.object({
    sessionId: z.string().max(120).optional(),
    message: z.string().trim().min(1).max(6000),
    modality: z.enum(['text', 'voice']).optional(),
    activeView: z.string().max(64).optional(),
    activePageId: z.string().max(160).nullable().optional(),
    environmentTelemetry: jarvisEnvironmentTelemetrySchema.nullable().optional(),
    privateVaultTitles: z.array(z.string().max(200)).max(50).optional(),
    workspaceEntities: z
      .array(
        z.object({
          id: z.string().max(160),
          title: z.string().max(240),
          icon: z.string().max(24),
          pageType: z.enum(['page', 'database']),
          objectType: z.string().max(48).nullable().optional(),
          status: z.string().max(80).optional(),
          owner: z.string().max(80).optional(),
          outcome: z.string().max(400).optional(),
          nextAction: z.string().max(400).optional(),
          blockerSummary: z.string().max(320).optional(),
          openTaskCount: z.number().int().min(0).max(10000).optional(),
          totalTaskCount: z.number().int().min(0).max(10000).optional(),
          todoPreview: z.array(z.string().max(200)).max(6).optional(),
          blockSnippet: z.string().max(600).optional(),
        })
      )
      .max(80)
      .optional(),
  });

  app.post('/api/jarvis/turn', async (req, res) => {
    const caller = await resolveJarvisCaller(req);
    if (!caller.ok) {
      res.status(caller.status).json({ error: caller.error });
      return;
    }
    const parsed = jarvisTurnSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid Jarvis turn request payload.' });
      return;
    }
    const activeWsHeader = String(req.get('x-folio-workspace-id') || 'default');
    const meter = await recordAndCheckWorkspaceAiUsage(
      prisma,
      activeWsHeader,
      parsed.data.modality === 'voice' ? 'voice_turn' : 'ai_action'
    );
    if (!meter.allowed) {
      res.status(402).json({ error: meter.error, aiUsage: meter });
      return;
    }
    const result = await runJarvisTurn(prisma, {
      workspaceId: 'default',
      sessionId: parsed.data.sessionId,
      userEmail: caller.email,
      message: parsed.data.message,
      modality: parsed.data.modality,
      activeView: parsed.data.activeView,
      activePageId: parsed.data.activePageId,
      workspaceEntities: parsed.data.workspaceEntities,
      environmentTelemetry: parsed.data.environmentTelemetry,
      privateVaultTitles: parsed.data.privateVaultTitles,
    });
    if (!result.ok) {
      res.status(result.status).json({ error: result.error });
      return;
    }
    const sessionDetail = await getJarvisSessionDetail(prisma, result.sessionId);
    res.json({
      ...result,
      session: sessionDetail,
    });
  });

  const jarvisReactEventSchema = z.object({
    sessionId: z.string().max(120).optional(),
    eventType: z.enum(['theme_changed', 'glass_changed', 'appearance_changed']),
    humanSummary: z.string().trim().min(3).max(320),
    fallbackComment: z.string().trim().min(3).max(240),
    activeView: z.string().max(64).optional(),
    environmentTelemetry: jarvisEnvironmentTelemetrySchema.nullable().optional(),
  });

  app.post('/api/jarvis/react-event', async (req, res) => {
    const caller = await resolveJarvisCaller(req);
    if (!caller.ok) {
      res.status(caller.status).json({ error: caller.error });
      return;
    }
    const parsed = jarvisReactEventSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid reactive event payload.' });
      return;
    }
    const reaction = await runJarvisReactiveEvent(prisma, {
      workspaceId: 'default',
      sessionId: parsed.data.sessionId,
      userEmail: caller.email,
      eventType: parsed.data.eventType,
      humanSummary: parsed.data.humanSummary,
      fallbackComment: parsed.data.fallbackComment,
      activeView: parsed.data.activeView,
      environmentTelemetry: parsed.data.environmentTelemetry,
    });
    res.json(reaction);
  });

  const jarvisSttSchema = z.object({
    audioBase64: z.string().min(32).max(12_000_000),
    mimeType: z.string().max(80).default('audio/webm'),
  });

  app.post('/api/jarvis/stt', async (req, res) => {
    const caller = await resolveJarvisCaller(req);
    if (!caller.ok) {
      res.status(caller.status).json({ error: caller.error });
      return;
    }
    const parsed = jarvisSttSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Valid audioBase64 payload is required for transcription.' });
      return;
    }
    const result = await transcribeJarvisAudio(
      caller.email,
      parsed.data.audioBase64,
      parsed.data.mimeType
    );
    if (!result.ok) {
      res.status(result.status).json({ error: result.error });
      return;
    }
    res.json({ ok: true, transcript: result.transcript });
  });

  const jarvisTtsSchema = z.object({
    text: z.string().trim().min(1).max(2000),
    voiceName: z.string().max(32).optional(),
  });

  app.post('/api/jarvis/tts', async (req, res) => {
    const caller = await resolveJarvisCaller(req);
    if (!caller.ok) {
      res.status(caller.status).json({ error: caller.error });
      return;
    }
    const parsed = jarvisTtsSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Non-empty text is required for speech synthesis.' });
      return;
    }
    const voice: JarvisVoiceName =
      parsed.data.voiceName &&
      (JARVIS_VOICE_OPTIONS as readonly string[]).includes(parsed.data.voiceName)
        ? (parsed.data.voiceName as JarvisVoiceName)
        : 'Charon';
    const result = await synthesizeJarvisSpeech(caller.email, parsed.data.text, voice);
    if (!result.ok) {
      res.status(result.status).json({ error: result.error });
      return;
    }
    res.json(result);
  });

  // ---------------------------------------------------------------------------
  // 16B. SQLITE WAL RELIABILITY & SSRF-SAFE READWISE-STYLE WEB CLIPPER
  // ---------------------------------------------------------------------------
  void runSqliteMaintenanceAndRollingBackup(prisma).catch(() => {});
  const sqliteMaintenanceTimer = setInterval(() => {
    void runSqliteMaintenanceAndRollingBackup(prisma).catch(() => {});
  }, 10 * 60 * 1000);
  sqliteMaintenanceTimer.unref();

  app.get('/api/system/db-health', async (req, res) => {
    const caller = await resolveJarvisCaller(req);
    if (!caller.ok) {
      res.status(caller.status).json({ error: caller.error });
      return;
    }
    const telemetry = await getSqliteHealthTelemetry(prisma);
    res.json({ ok: true, ...telemetry });
  });

  app.post('/api/system/db-checkpoint', async (req, res) => {
    const caller = await resolveJarvisCaller(req);
    if (!caller.ok) {
      res.status(caller.status).json({ error: caller.error });
      return;
    }
    const telemetry = await runSqliteMaintenanceAndRollingBackup(prisma, {
      forceSnapshot: true,
    });
    res.json({ ok: true, ...telemetry });
  });

  const webClipperSchema = z.object({
    url: z.string().trim().url().max(2048),
  });

  app.post('/api/clipper/extract', async (req, res) => {
    const caller = await resolveJarvisCaller(req);
    if (!caller.ok) {
      res.status(caller.status).json({ error: caller.error });
      return;
    }
    const parsed = webClipperSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Enter a valid http:// or https:// URL to clip.' });
      return;
    }
    try {
      const clipped = await clipExternalUrlToMarkdown(parsed.data.url);
      res.json({ ok: true, article: clipped });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Could not clip URL.';
      const status = /rejected|private|loopback|metadata|http\/https|credentials/i.test(msg)
        ? 400
        : 422;
      res.status(status).json({ error: msg });
    }
  });

  const meetingSynthesizeSchema = z.object({
    meetingTitle: z.string().max(240).optional(),
    roughNotes: z.string().max(25000).optional(),
    transcript: z.string().max(25000).optional(),
    projectName: z.string().max(160).optional(),
  });

  app.post('/api/meetings/synthesize', async (req, res) => {
    const caller = await resolveJarvisCaller(req);
    if (!caller.ok) {
      res.status(caller.status).json({ error: caller.error });
      return;
    }
    const parsed = meetingSynthesizeSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid meeting notes payload.' });
      return;
    }
    const result = await synthesizeMeetingNotesWithGemini(caller.email, parsed.data);
    if (!result.ok) {
      res.status(result.status).json({ error: result.error });
      return;
    }
    res.json({ ok: true, synthesis: result.synthesis });
  });

  // ---------------------------------------------------------------------------
  // 16K. START FRESH ONBOARDING, WALKTHROUGH CLIPS, PUBLIC FORMS & BOOKINGS
  // ---------------------------------------------------------------------------
  app.post('/api/onboarding/build-workspace', async (req, res) => {
    const caller = await resolveJarvisCaller(req);
    if (!caller.ok) {
      res.status(caller.status).json({ error: caller.error });
      return;
    }
    const body = req.body && typeof req.body === 'object' ? (req.body as Record<string, unknown>) : {};
    const result = await generateStartFreshWorkspacePlanWithGemini(caller.email, body);
    if (!result.ok) {
      res.status(result.status).json({ error: result.error });
      return;
    }
    for (let i = 0; i < result.plan.jarvisMemories.length; i++) {
      const fact = result.plan.jarvisMemories[i];
      try {
        await upsertJarvisMemory(prisma, {
          category: 'project',
          memoryKey: `start_fresh_${i}_${fact.slice(0, 28)}`,
          content: fact,
          importance: 4,
          pinned: i === 0,
        });
      } catch {
        // Non-fatal if SQLite memory row already exists
      }
    }
    res.json({ ok: true, plan: result.plan });
  });

  app.post('/api/walkthroughs/upload', async (req, res) => {
    const caller = await resolveJarvisCaller(req);
    if (!caller.ok) {
      res.status(caller.status).json({ error: caller.error });
      return;
    }
    const body = req.body && typeof req.body === 'object' ? (req.body as Record<string, unknown>) : {};
    const saved = saveWalkthroughClip(body);
    if (!saved.ok) {
      res.status(saved.status).json({ error: saved.error });
      return;
    }
    if (saved.transcript) {
      try {
        await upsertJarvisMemory(prisma, {
          category: 'fact',
          memoryKey: `walkthrough_${saved.fileName}`,
          content: `Walkthrough clip "${saved.title}": ${saved.transcript.slice(0, 320)}`,
          importance: 3,
        });
      } catch {
        // Ignore duplicate memory
      }
    }
    res.json({
      ok: true,
      fileName: saved.fileName,
      mediaPath: `/api/walkthroughs/media/${saved.fileName}`,
      kind: saved.kind,
      mimeType: saved.mimeType,
      title: saved.title,
      durationSeconds: saved.durationSeconds,
      transcript: saved.transcript,
    });
  });

  app.get('/api/walkthroughs/media/:fileName', (req, res) => {
    const rawFileName = typeof req.params.fileName === 'string' ? req.params.fileName : '';
    const resolved = resolveWalkthroughClipPath(rawFileName);
    if (!resolved) {
      res.status(400).json({ error: 'Invalid or missing walkthrough media clip.' });
      return;
    }
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Type', resolved.mimeType);
    res.setHeader('Cache-Control', 'private, max-age=3600');
    res.sendFile(resolved.filePath);
  });

  function readOwnerKeyHeader(req: Request): string {
    const headerVal = req.headers['x-folio-owner-key'];
    if (typeof headerVal === 'string' && headerVal.trim()) {
      return headerVal.trim();
    }
    if (req.body && typeof req.body === 'object' && typeof (req.body as Record<string, unknown>).ownerKey === 'string') {
      return ((req.body as Record<string, unknown>).ownerKey as string).trim();
    }
    return '';
  }

  app.post('/api/public-forms/publish', async (req, res) => {
    const caller = await resolveJarvisCaller(req);
    if (!caller.ok) {
      res.status(caller.status).json({ error: caller.error });
      return;
    }
    const ownerKey = readOwnerKeyHeader(req);
    const body = req.body && typeof req.body === 'object' ? (req.body as Record<string, unknown>) : {};
    const result = publishPublicForm({
      ownerKey,
      existingToken: typeof body.existingToken === 'string' ? body.existingToken : undefined,
      databaseId: typeof body.databaseId === 'string' ? body.databaseId : '',
      databasePageId: typeof body.databasePageId === 'string' ? body.databasePageId : '',
      title: typeof body.title === 'string' ? body.title : '',
      description: typeof body.description === 'string' ? body.description : undefined,
      submitLabel: typeof body.submitLabel === 'string' ? body.submitLabel : undefined,
      fields: Array.isArray(body.fields) ? body.fields : [],
    });
    if (!result.ok) {
      res.status(result.status).json({ error: result.error });
      return;
    }
    res.json({ ok: true, form: result.form });
  });

  app.post('/api/public-forms/drain', async (req, res) => {
    const caller = await resolveJarvisCaller(req);
    if (!caller.ok) {
      res.status(caller.status).json({ error: caller.error });
      return;
    }
    const ownerKey = readOwnerKeyHeader(req);
    const result = drainPublicFormSubmissions(ownerKey);
    if (!result.ok) {
      res.status(result.status).json({ error: result.error });
      return;
    }
    res.json({ ok: true, submissions: result.submissions });
  });

  app.get('/api/public-forms/:token', (req, res) => {
    const token = typeof req.params.token === 'string' ? req.params.token : '';
    const form = getPublicFormByToken(token);
    if (!form) {
      res.status(404).json({ error: 'Public form not found.' });
      return;
    }
    res.json({ ok: true, form });
  });

  app.post('/api/public-forms/:token/submit', (req, res) => {
    const token = typeof req.params.token === 'string' ? req.params.token : '';
    const body = req.body && typeof req.body === 'object' ? (req.body as Record<string, unknown>) : {};
    const result = submitPublicFormEntry(token, body);
    if (!result.ok) {
      res.status(result.status).json({ error: result.error });
      return;
    }
    const formMeta = getPublicFormByToken(token);
    void dispatchWorkspaceClientEvent(prisma, {
      workspaceId: 'default',
      eventType: 'form.submitted',
      subject: `New intake form submission: ${formMeta?.title || 'Client Form'}`,
      summaryText: `A client submitted your public intake form "${formMeta?.title || 'Client Form'}" (Submission ID: ${result.submissionId}).`,
      payload: { token, submissionId: result.submissionId },
    }).catch(() => {});
    res.json({ ok: true, submissionId: result.submissionId });
  });

  app.post('/api/public-bookings/publish', async (req, res) => {
    const caller = await resolveJarvisCaller(req);
    if (!caller.ok) {
      res.status(caller.status).json({ error: caller.error });
      return;
    }
    const ownerKey = readOwnerKeyHeader(req);
    const body = req.body && typeof req.body === 'object' ? (req.body as Record<string, unknown>) : {};
    const configRaw =
      body.config && typeof body.config === 'object'
        ? (body.config as Record<string, unknown>)
        : {};
    const result = publishBookingProfile({
      ownerKey,
      existingToken: typeof body.existingToken === 'string' ? body.existingToken : undefined,
      config: {
        title: typeof configRaw.title === 'string' ? configRaw.title : '30-Minute Meeting',
        hostName: typeof configRaw.hostName === 'string' ? configRaw.hostName : caller.name || 'Host',
        description: typeof configRaw.description === 'string' ? configRaw.description : '',
        durationMinutes:
          configRaw.durationMinutes === 15 ||
          configRaw.durationMinutes === 30 ||
          configRaw.durationMinutes === 45 ||
          configRaw.durationMinutes === 60
            ? configRaw.durationMinutes
            : 30,
        dayStartMinutes: Number(configRaw.dayStartMinutes) || 540,
        dayEndMinutes: Number(configRaw.dayEndMinutes) || 1020,
        protectFocusBlocks: configRaw.protectFocusBlocks !== false,
      },
      busyIntervals: Array.isArray(body.busyIntervals) ? body.busyIntervals : [],
    });
    if (!result.ok) {
      res.status(result.status).json({ error: result.error });
      return;
    }
    res.json({
      ok: true,
      profile: result.profile,
      confirmedCount: result.confirmedCount,
    });
  });

  app.post('/api/public-bookings/owner/drain', async (req, res) => {
    const caller = await resolveJarvisCaller(req);
    if (!caller.ok) {
      res.status(caller.status).json({ error: caller.error });
      return;
    }
    const ownerKey = readOwnerKeyHeader(req);
    const result = drainConfirmedBookings(ownerKey);
    if (!result.ok) {
      res.status(result.status).json({ error: result.error });
      return;
    }
    res.json({ ok: true, bookings: result.bookings });
  });

  app.get('/api/public-bookings/:token', (req, res) => {
    const token = typeof req.params.token === 'string' ? req.params.token : '';
    const rawDate = typeof req.query.date === 'string' ? req.query.date : '';
    const fallbackDate = new Date();
    const defaultDateKey = `${fallbackDate.getFullYear()}-${String(
      fallbackDate.getMonth() + 1
    ).padStart(2, '0')}-${String(fallbackDate.getDate()).padStart(2, '0')}`;
    const dateKey = /^\d{4}-\d{2}-\d{2}$/.test(rawDate) ? rawDate : defaultDateKey;

    const view = getPublicBookingView(token, dateKey);
    if (!view) {
      res.status(404).json({ error: 'Booking page not found.' });
      return;
    }
    res.json({ ok: true, ...view });
  });

  app.post('/api/public-bookings/:token/book', (req, res) => {
    const token = typeof req.params.token === 'string' ? req.params.token : '';
    const body = req.body && typeof req.body === 'object' ? (req.body as Record<string, unknown>) : {};
    const result = createGuestBooking(token, body);
    if (!result.ok) {
      res.status(result.status).json({ error: result.error });
      return;
    }
    void dispatchWorkspaceClientEvent(prisma, {
      workspaceId: 'default',
      eventType: 'booking.confirmed',
      subject: `Meeting booked: ${result.booking.guestName} (${result.booking.dateKey})`,
      summaryText: `${result.booking.guestName} (${result.booking.guestEmail}) booked "${result.booking.topic || 'Session'}" on ${result.booking.dateKey}.`,
      payload: { booking: result.booking },
    }).catch(() => {});
    res.json({ ok: true, booking: result.booking });
  });

  // ---------------------------------------------------------------------------
  // CLIENTS HUB: PROPOSALS & ESTIMATES, 1-CLICK CLIENT PORTALS & FLOWCHART AI
  // ---------------------------------------------------------------------------
  app.get('/api/clients-hub/overview', async (req, res) => {
    const caller = await resolveJarvisCaller(req);
    if (!caller.ok) {
      res.status(caller.status).json({ error: caller.error });
      return;
    }
    const ownerKey = readOwnerKeyHeader(req);
    const result = getClientsHubOverview(ownerKey);
    if (!result.ok) {
      res.status(result.status).json({ error: result.error });
      return;
    }
    res.json(result);
  });

  app.post('/api/public-proposals/publish', async (req, res) => {
    const caller = await resolveJarvisCaller(req);
    if (!caller.ok) {
      res.status(caller.status).json({ error: caller.error });
      return;
    }
    const ownerKey = readOwnerKeyHeader(req);
    const body = req.body && typeof req.body === 'object' ? (req.body as Record<string, unknown>) : {};
    const rawConfig =
      body.config && typeof body.config === 'object'
        ? (body.config as Record<string, unknown>)
        : body;
    const result = publishPublicProposal({
      ownerKey,
      senderName:
        typeof body.senderName === 'string' && body.senderName.trim()
          ? body.senderName
          : caller.name || 'Workspace Owner',
      existingToken: typeof body.existingToken === 'string' ? body.existingToken : undefined,
      sourcePageId: typeof body.sourcePageId === 'string' ? body.sourcePageId : null,
      sourceBlockId: typeof body.sourceBlockId === 'string' ? body.sourceBlockId : null,
      rawConfig,
    });
    if (!result.ok) {
      res.status(result.status).json({ error: result.error });
      return;
    }
    res.json({ ok: true, proposal: result.proposal });
  });

  app.post('/api/public-proposals/drain', async (req, res) => {
    const caller = await resolveJarvisCaller(req);
    if (!caller.ok) {
      res.status(caller.status).json({ error: caller.error });
      return;
    }
    const ownerKey = readOwnerKeyHeader(req);
    const result = drainProposalSignEvents(ownerKey);
    if (!result.ok) {
      res.status(result.status).json({ error: result.error });
      return;
    }
    res.json({ ok: true, events: result.events });
  });

  app.get('/api/public-proposals/:token', (req, res) => {
    const token = typeof req.params.token === 'string' ? req.params.token : '';
    const proposal = getPublicProposalByToken(token);
    if (!proposal) {
      res.status(404).json({ error: 'Proposal link not found.' });
      return;
    }
    res.json({ ok: true, proposal });
  });

  app.post('/api/public-proposals/:token/sign', (req, res) => {
    const token = typeof req.params.token === 'string' ? req.params.token : '';
    const body = req.body && typeof req.body === 'object' ? (req.body as Record<string, unknown>) : {};
    const result = signPublicProposal(token, body);
    if (!result.ok) {
      res.status(result.status).json({ error: result.error });
      return;
    }
    const proposalMeta = getPublicProposalByToken(token);
    const approvedFormatted = `${proposalMeta?.config.currency || 'USD'} ${result.receipt.acceptedTotal.toFixed(2)}`;
    void dispatchWorkspaceClientEvent(prisma, {
      workspaceId: 'default',
      eventType: 'proposal.signed',
      subject: `Proposal signed: ${proposalMeta?.config.title || 'Client Proposal'} (${approvedFormatted})`,
      summaryText: `${result.receipt.signerName} (${result.receipt.signerEmail}) signed "${
        proposalMeta?.config.title || 'Client Proposal'
      }" for ${approvedFormatted}.`,
      payload: { token, receipt: result.receipt },
    }).catch(() => {});
    res.json({ ok: true, receipt: result.receipt });
  });

  app.post('/api/client-portals/publish', async (req, res) => {
    const caller = await resolveJarvisCaller(req);
    if (!caller.ok) {
      res.status(caller.status).json({ error: caller.error });
      return;
    }
    const ownerKey = readOwnerKeyHeader(req);
    const body = req.body && typeof req.body === 'object' ? (req.body as Record<string, unknown>) : {};
    const rawSnapshot =
      body.snapshot && typeof body.snapshot === 'object'
        ? (body.snapshot as Record<string, unknown>)
        : body;
    const result = publishClientPortal({
      ownerKey,
      hostName:
        typeof body.hostName === 'string' && body.hostName.trim()
          ? body.hostName
          : caller.name || 'Project Lead',
      existingToken: typeof body.existingToken === 'string' ? body.existingToken : undefined,
      rawSnapshot,
    });
    if (!result.ok) {
      res.status(result.status).json({ error: result.error });
      return;
    }
    res.json({ ok: true, portal: result.portal });
  });

  app.post('/api/client-portals/drain', async (req, res) => {
    const caller = await resolveJarvisCaller(req);
    if (!caller.ok) {
      res.status(caller.status).json({ error: caller.error });
      return;
    }
    const ownerKey = readOwnerKeyHeader(req);
    const result = drainClientPortalResponses(ownerKey);
    if (!result.ok) {
      res.status(result.status).json({ error: result.error });
      return;
    }
    res.json({ ok: true, events: result.events });
  });

  app.get('/api/client-portals/:token', (req, res) => {
    const token = typeof req.params.token === 'string' ? req.params.token : '';
    const portal = getPublicClientPortalByToken(token);
    if (!portal) {
      res.status(404).json({ error: 'Client portal not found.' });
      return;
    }
    res.json({ ok: true, portal });
  });

  app.post('/api/client-portals/:token/respond', (req, res) => {
    const token = typeof req.params.token === 'string' ? req.params.token : '';
    const body = req.body && typeof req.body === 'object' ? (req.body as Record<string, unknown>) : {};
    const result = respondToPublicClientPortal(token, body);
    if (!result.ok) {
      res.status(result.status).json({ error: result.error });
      return;
    }
    void dispatchWorkspaceClientEvent(prisma, {
      workspaceId: 'default',
      eventType: 'portal.comment',
      subject: `Client portal activity on ${result.snapshot.clientTitle}`,
      summaryText: `${result.item.authorName}: "${result.item.message}"`,
      payload: { token, item: result.item },
    }).catch(() => {});
    res.json({ ok: true, item: result.item, snapshot: result.snapshot });
  });

  app.post('/api/flowcharts/generate', async (req, res) => {
    const caller = await resolveJarvisCaller(req);
    if (!caller.ok) {
      res.status(caller.status).json({ error: caller.error });
      return;
    }
    const activeWsHeader = String(req.get('x-folio-workspace-id') || 'default');
    const meter = await recordAndCheckWorkspaceAiUsage(prisma, activeWsHeader, 'ai_action');
    if (!meter.allowed) {
      res.status(402).json({ error: meter.error, aiUsage: meter });
      return;
    }
    const body = req.body && typeof req.body === 'object' ? (req.body as Record<string, unknown>) : {};
    const result = await generateFlowchartWithGemini({
      actorKey: caller.email,
      prompt: typeof body.prompt === 'string' ? body.prompt : '',
      direction: body.direction === 'TB' ? 'TB' : 'LR',
    });
    if (!result.ok) {
      res.status(result.status).json({ error: result.error });
      return;
    }
    res.json({ ok: true, flowchart: result.flowchart });
  });

  // ---------------------------------------------------------------------------
  // SAAS COMMERCIAL READINESS: MULTI-TENANT WORKSPACES, RBAC, BILLING,
  // OUTBOUND ALERTS & PUBLIC TRUST CENTER (/api/saas/*, /api/trust-center/*)
  // ---------------------------------------------------------------------------
  app.get('/api/trust-center/summary', async (_req, res) => {
    const [vault, encryptedCount, auditCount, latestEncrypted] = await Promise.all([
      prisma.workspaceVault.findUnique({ where: { id: 'default' } }),
      prisma.encryptedRecord.count(),
      prisma.agentAuditTrail.count(),
      prisma.encryptedRecord.findFirst({
        orderBy: { updatedAt: 'desc' },
        select: {
          entityType: true,
          keyVersion: true,
          iv: true,
          ciphertext: true,
          updatedAt: true,
        },
      }),
    ]);

    res.json({
      ok: true,
      encryptionStandard: 'AES-256-GCM Client-Side WebCrypto + PBKDF2-SHA256',
      storageEngine: 'Portable SQLite + Prisma WAL + IndexedDB Offline Vault',
      keyFingerprint: vault?.keyFingerprint ?? 'LOCAL-ZERO-KNOWLEDGE-READY',
      encryptedRecordsCount: encryptedCount,
      auditTrailEntriesCount: auditCount,
      sampleCiphertext: latestEncrypted
        ? {
            entityType: latestEncrypted.entityType,
            keyVersion: latestEncrypted.keyVersion,
            ivPreview: `${latestEncrypted.iv.slice(0, 12)}...`,
            ciphertextPreview: `${latestEncrypted.ciphertext.slice(0, 56)}...`,
            ciphertextBytes: latestEncrypted.ciphertext.length,
          }
        : null,
      capabilitiesConfigured: {
        stripeBillingLive: Boolean((process.env.STRIPE_SECRET_KEY || '').trim()),
        transactionalEmailLive: Boolean((process.env.RESEND_API_KEY || '').trim()),
      },
    });
  });

  app.get('/api/saas/workspaces', async (req, res) => {
    const workspaces = await listWorkspacesForCaller(prisma, req);
    res.json({
      ok: true,
      workspaces,
      plans: SAAS_PLAN_DEFINITIONS,
      stripeConfigured: Boolean((process.env.STRIPE_SECRET_KEY || '').trim()),
      emailConfigured: Boolean((process.env.RESEND_API_KEY || '').trim()),
    });
  });

  app.post('/api/saas/workspaces', async (req, res) => {
    const auth = await authenticateUserRequest(prisma, req);
    if (!auth) {
      res.status(401).json({ error: 'Sign in required to create an isolated workspace.' });
      return;
    }
    const body = req.body && typeof req.body === 'object' ? (req.body as Record<string, unknown>) : {};
    const created = await createIsolatedWorkspace(prisma, auth.user, {
      name: typeof body.name === 'string' ? body.name : '',
      planTier: typeof body.planTier === 'string' ? (body.planTier as SaasPlanTierId) : undefined,
    });
    if (!created.ok) {
      res.status(created.status).json({ error: created.error });
      return;
    }
    const workspaces = await listWorkspacesForCaller(prisma, req);
    res.status(201).json({ ok: true, workspace: created.workspace, workspaces });
  });

  app.get('/api/saas/workspaces/:workspaceId/overview', async (req, res) => {
    const access = await verifyWorkspaceAccess(prisma, req, req.params.workspaceId, 'read');
    if (!access.ok) {
      res.status(access.status).json({ error: access.error });
      return;
    }
    const periodKey = currentBillingPeriodKey();
    const [ws, members, usage, alertConfig, deliveryLogs] = await Promise.all([
      prisma.saasWorkspace.findUnique({ where: { id: access.workspaceId } }),
      prisma.workspaceMembership.findMany({
        where: { workspaceId: access.workspaceId, status: { not: 'revoked' } },
        orderBy: { createdAt: 'asc' },
      }),
      prisma.workspaceUsageLedger.findUnique({
        where: { workspaceId_periodKey: { workspaceId: access.workspaceId, periodKey } },
      }),
      prisma.workspaceAlertConfig.findUnique({ where: { workspaceId: access.workspaceId } }),
      prisma.outboundDeliveryLog.findMany({
        where: { workspaceId: access.workspaceId },
        orderBy: { createdAt: 'desc' },
        take: 15,
      }),
    ]);

    let recipientEmails: string[] = [];
    if (alertConfig?.recipientEmailsJson) {
      try {
        const parsed = JSON.parse(alertConfig.recipientEmailsJson) as unknown;
        if (Array.isArray(parsed)) recipientEmails = parsed.map(String);
      } catch {
        recipientEmails = [];
      }
    }

    res.json({
      ok: true,
      callerRole: access.role,
      workspace: ws,
      members,
      usage: {
        periodKey,
        aiActionsUsed: usage?.aiActionsUsed ?? 0,
        voiceTurnsUsed: usage?.voiceTurnsUsed ?? 0,
        totalAiUsed: (usage?.aiActionsUsed ?? 0) + (usage?.voiceTurnsUsed ?? 0),
        aiMonthlyQuota: ws?.aiMonthlyQuota ?? 200,
        outboundAlertsSent: usage?.outboundAlertsSent ?? 0,
      },
      alertConfig: {
        enabled: alertConfig?.enabled ?? true,
        recipientEmails,
        webhookUrl: alertConfig?.webhookUrl ?? '',
        hasWebhookSecret: Boolean(alertConfig?.webhookSecret),
        notifyOnProposalSign: alertConfig?.notifyOnProposalSign ?? true,
        notifyOnBooking: alertConfig?.notifyOnBooking ?? true,
        notifyOnFormSubmit: alertConfig?.notifyOnFormSubmit ?? true,
        notifyOnPortalComment: alertConfig?.notifyOnPortalComment ?? true,
      },
      deliveryLogs,
      stripeConfigured: Boolean((process.env.STRIPE_SECRET_KEY || '').trim()),
      emailConfigured: Boolean((process.env.RESEND_API_KEY || '').trim()),
    });
  });

  app.post('/api/saas/workspaces/:workspaceId/members', async (req, res) => {
    const access = await verifyWorkspaceAccess(
      prisma,
      req,
      req.params.workspaceId,
      'manage_members'
    );
    if (!access.ok) {
      res.status(access.status).json({ error: access.error });
      return;
    }
    const body = req.body && typeof req.body === 'object' ? (req.body as Record<string, unknown>) : {};
    const rawRole = String(body.role || 'member');
    const role: WorkspaceMemberRole =
      rawRole === 'admin' || rawRole === 'member' || rawRole === 'guest' ? rawRole : 'member';

    const proto = req.get('x-forwarded-proto') || req.protocol || 'http';
    const host = req.get('x-forwarded-host') || req.get('host') || 'localhost:3000';
    const originUrl = (process.env.APP_URL || `${proto}://${host}`).replace(/\/+$/, '');

    const out = await inviteWorkspaceMember(prisma, {
      workspaceId: access.workspaceId,
      actorEmail: access.user?.email || 'owner@folio.local',
      email: typeof body.email === 'string' ? body.email : '',
      displayName: typeof body.displayName === 'string' ? body.displayName : undefined,
      role,
      originUrl,
    });
    if (!out.ok) {
      res.status(out.status).json({ error: out.error });
      return;
    }
    res.status(201).json({ ok: true, member: out.member });
  });

  app.patch('/api/saas/workspaces/:workspaceId/members/:memberId', async (req, res) => {
    const access = await verifyWorkspaceAccess(
      prisma,
      req,
      req.params.workspaceId,
      'manage_members'
    );
    if (!access.ok) {
      res.status(access.status).json({ error: access.error });
      return;
    }
    const body = req.body && typeof req.body === 'object' ? (req.body as Record<string, unknown>) : {};
    const rawRole = String(body.role || '');
    if (rawRole !== 'admin' && rawRole !== 'member' && rawRole !== 'guest') {
      res.status(400).json({ error: 'Role must be admin, member, or guest.' });
      return;
    }
    const existing = await prisma.workspaceMembership.findFirst({
      where: { id: req.params.memberId, workspaceId: access.workspaceId },
    });
    if (!existing) {
      res.status(404).json({ error: 'Member not found in this workspace.' });
      return;
    }
    if (existing.role === 'owner') {
      res.status(400).json({ error: 'Primary workspace owner role cannot be downgraded.' });
      return;
    }
    const updated = await prisma.workspaceMembership.update({
      where: { id: existing.id },
      data: { role: rawRole },
    });
    res.json({ ok: true, member: updated });
  });

  app.delete('/api/saas/workspaces/:workspaceId/members/:memberId', async (req, res) => {
    const access = await verifyWorkspaceAccess(
      prisma,
      req,
      req.params.workspaceId,
      'manage_members'
    );
    if (!access.ok) {
      res.status(access.status).json({ error: access.error });
      return;
    }
    const existing = await prisma.workspaceMembership.findFirst({
      where: { id: req.params.memberId, workspaceId: access.workspaceId },
    });
    if (!existing) {
      res.status(404).json({ error: 'Member not found.' });
      return;
    }
    if (existing.role === 'owner') {
      res.status(400).json({ error: 'Primary workspace owner cannot be removed.' });
      return;
    }
    await prisma.workspaceMembership.update({
      where: { id: existing.id },
      data: { status: 'revoked' },
    });
    res.json({ ok: true });
  });

  app.post('/api/saas/workspaces/:workspaceId/checkout', async (req, res) => {
    const access = await verifyWorkspaceAccess(
      prisma,
      req,
      req.params.workspaceId,
      'manage_billing'
    );
    if (!access.ok) {
      res.status(access.status).json({ error: access.error });
      return;
    }
    const body = req.body && typeof req.body === 'object' ? (req.body as Record<string, unknown>) : {};
    const planTier = String(body.planTier || 'solo_cloud') as SaasPlanTierId;
    const billingInterval = body.billingInterval === 'annual' ? 'annual' : 'monthly';
    const proto = req.get('x-forwarded-proto') || req.protocol || 'http';
    const host = req.get('x-forwarded-host') || req.get('host') || 'localhost:3000';
    const originUrl = (process.env.APP_URL || `${proto}://${host}`).replace(/\/+$/, '');

    const out = await initiateWorkspacePlanChangeOrStripeCheckout(prisma, {
      workspaceId: access.workspaceId,
      planTier,
      billingInterval,
      customerEmail: access.user?.email || 'billing@folio.local',
      originUrl,
    });
    if (!out.ok) {
      res.status(out.status).json({ error: out.error });
      return;
    }
    res.json(out);
  });

  app.post('/api/saas/workspaces/:workspaceId/issue-dev-license', async (req, res) => {
    const access = await verifyWorkspaceAccess(
      prisma,
      req,
      req.params.workspaceId,
      'manage_billing'
    );
    if (!access.ok) {
      res.status(access.status).json({ error: access.error });
      return;
    }
    if (access.role !== 'owner') {
      res.status(403).json({ error: 'Only the workspace owner can issue self-hosted license keys.' });
      return;
    }
    const licenseKey = issueSovereignLicenseKey(
      access.workspaceId,
      access.user?.email || 'owner@folio.local'
    );
    res.json({ ok: true, licenseKey });
  });

  app.post('/api/saas/workspaces/:workspaceId/activate-license', async (req, res) => {
    const access = await verifyWorkspaceAccess(
      prisma,
      req,
      req.params.workspaceId,
      'manage_billing'
    );
    if (!access.ok) {
      res.status(access.status).json({ error: access.error });
      return;
    }
    const body = req.body && typeof req.body === 'object' ? (req.body as Record<string, unknown>) : {};
    const rawKey = typeof body.licenseKey === 'string' ? body.licenseKey : '';
    const check = verifySovereignLicenseKey(rawKey);
    if (!check.ok) {
      res.status(400).json({ error: check.error });
      return;
    }
    const plan = SAAS_PLAN_DEFINITIONS.sovereign_self_hosted;
    const updated = await prisma.saasWorkspace.update({
      where: { id: access.workspaceId },
      data: {
        planTier: 'sovereign_self_hosted',
        billingInterval: 'lifetime',
        seatLimit: plan.seatLimit,
        aiMonthlyQuota: plan.aiMonthlyQuota,
        licenseKeyPreview: check.preview,
      },
    });
    res.json({ ok: true, workspace: updated, licensePreview: check.preview });
  });

  app.put('/api/saas/workspaces/:workspaceId/alerts', async (req, res) => {
    const access = await verifyWorkspaceAccess(
      prisma,
      req,
      req.params.workspaceId,
      'configure_alerts'
    );
    if (!access.ok) {
      res.status(access.status).json({ error: access.error });
      return;
    }
    const body = req.body && typeof req.body === 'object' ? (req.body as Record<string, unknown>) : {};
    const webhookRaw = typeof body.webhookUrl === 'string' ? body.webhookUrl.trim() : '';
    let validatedWebhook: string | null = null;
    if (webhookRaw) {
      const check = validateOutboundWebhookUrl(webhookRaw);
      if (!check.ok) {
        res.status(400).json({ error: check.error });
        return;
      }
      validatedWebhook = check.normalizedUrl;
    }

    const emails = Array.isArray(body.recipientEmails)
      ? body.recipientEmails
          .map((e) => String(e).trim().toLowerCase())
          .filter((e) => e.includes('@') && e.length <= 160)
          .slice(0, 10)
      : [];

    const existing = await prisma.workspaceAlertConfig.findUnique({
      where: { workspaceId: access.workspaceId },
    });
    const nextSecret =
      typeof body.webhookSecret === 'string' && body.webhookSecret.trim()
        ? body.webhookSecret.trim().slice(0, 128)
        : existing?.webhookSecret ?? null;

    const saved = await prisma.workspaceAlertConfig.upsert({
      where: { workspaceId: access.workspaceId },
      update: {
        enabled: body.enabled !== false,
        recipientEmailsJson: JSON.stringify(emails),
        webhookUrl: validatedWebhook,
        webhookSecret: nextSecret,
        notifyOnProposalSign: body.notifyOnProposalSign !== false,
        notifyOnBooking: body.notifyOnBooking !== false,
        notifyOnFormSubmit: body.notifyOnFormSubmit !== false,
        notifyOnPortalComment: body.notifyOnPortalComment !== false,
      },
      create: {
        workspaceId: access.workspaceId,
        enabled: body.enabled !== false,
        recipientEmailsJson: JSON.stringify(emails),
        webhookUrl: validatedWebhook,
        webhookSecret: nextSecret,
        notifyOnProposalSign: body.notifyOnProposalSign !== false,
        notifyOnBooking: body.notifyOnBooking !== false,
        notifyOnFormSubmit: body.notifyOnFormSubmit !== false,
        notifyOnPortalComment: body.notifyOnPortalComment !== false,
      },
    });
    res.json({ ok: true, alertConfig: saved });
  });

  app.post('/api/saas/workspaces/:workspaceId/alerts/test', async (req, res) => {
    const access = await verifyWorkspaceAccess(
      prisma,
      req,
      req.params.workspaceId,
      'configure_alerts'
    );
    if (!access.ok) {
      res.status(access.status).json({ error: access.error });
      return;
    }
    const out = await dispatchWorkspaceClientEvent(prisma, {
      workspaceId: access.workspaceId,
      eventType: 'alert.test',
      subject: 'Folio Outbound Alert Verification',
      summaryText:
        'Your Folio workspace outbound email & HMAC-signed webhook alert pipeline is active and verified.',
      payload: { verifiedBy: access.user?.email || 'workspace-owner' },
    });
    res.json({ ok: true, dispatched: out.dispatched });
  });

  // ---------------------------------------------------------------------------
  // 16L. SELF-HOSTED UPDATE BROKER, ENDPOINT UPDATER & LAUNCH LICENSE CHECKOUT
  // ---------------------------------------------------------------------------
  function isStrictLocalhostCaller(req: Request): boolean {
    const forwardedFor = (req.get('x-forwarded-for') || '').trim();
    const remoteIp = (req.socket.remoteAddress || '').trim();
    const isLoopbackIp =
      remoteIp === '127.0.0.1' || remoteIp === '::1' || remoteIp === '::ffff:127.0.0.1';
    const rawHost = (req.get('x-forwarded-host') || req.get('host') || '')
      .split(',')[0]
      .trim()
      .toLowerCase();
    const hostnameOnly = rawHost.startsWith('[')
      ? rawHost.slice(0, rawHost.indexOf(']') + 1)
      : rawHost.split(':')[0];
    const isLoopbackHost =
      hostnameOnly === 'localhost' || hostnameOnly === '127.0.0.1' || hostnameOnly === '[::1]';
    return !forwardedFor && isLoopbackIp && isLoopbackHost;
  }

  async function authorizeSelfHostedInstanceAdmin(
    req: Request
  ): Promise<{ ok: true } | { ok: false; status: number; error: string }> {
    const session = await authenticateUserRequest(prisma, req);
    if (session) {
      const ownerMembership = await prisma.workspaceMembership.findFirst({
        where: {
          workspaceId: 'default',
          OR: [{ userId: session.user.id }, { email: session.user.email.toLowerCase() }],
        },
      });
      if (!ownerMembership || ownerMembership.role === 'owner' || ownerMembership.role === 'admin') {
        return { ok: true };
      }
      return {
        ok: false,
        status: 403,
        error: 'Only the instance owner or admin can manage software updates and licenses.',
      };
    }

    const totalAccounts = await prisma.userAccount.count();
    if (totalAccounts === 0 && !isPublicDemoModeEnabled() && isStrictLocalhostCaller(req)) {
      return { ok: true };
    }

    return {
      ok: false,
      status: 401,
      error: 'Sign in as the instance owner to manage software updates or activate a license key.',
    };
  }

  // Publisher Update Broker: public release manifest (never exposes GitHub credentials)
  app.get('/api/releases/latest', async (_req, res) => {
    const manifest = await getBrokerLatestReleaseManifest();
    res.json(manifest);
  });

  // Publisher Update Broker: license-gated .tar.gz download (for online auto-update + manual download)
  app.get('/api/releases/download', async (req, res) => {
    const rawLicense =
      String(req.get('x-folio-license') || req.query.license || '').trim();
    const archive = await buildBrokerLicensedReleaseArchive(rawLicense);
    if (!archive.ok) {
      res.status(archive.status).json({ error: archive.error });
      return;
    }
    res.setHeader('Content-Type', 'application/gzip');
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="folio-release-${archive.version}.tar.gz"`
    );
    res.setHeader('x-folio-sha256', archive.sha256);
    res.setHeader('x-folio-version', archive.version);
    res.send(archive.buffer);
  });

  app.get('/api/releases/docker-compose.yml', (req, res) => {
    const proto = req.get('x-forwarded-proto') || req.protocol || 'http';
    const host = req.get('x-forwarded-host') || req.get('host') || 'localhost:3000';
    const feedUrl = (process.env.APP_URL || `${proto}://${host}`).replace(/\/+$/, '');
    const licenseKey = typeof req.query.license === 'string' ? req.query.license.trim() : '';
    const yaml = generateSelfHostedDockerComposeYaml({
      licenseKey: licenseKey || undefined,
      updateFeedUrl: feedUrl,
    });
    res.setHeader('Content-Type', 'text/yaml; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="docker-compose.yml"');
    res.send(yaml);
  });

  app.post('/api/public/checkout-license', authRateLimiter, async (req, res) => {
    const body =
      req.body && typeof req.body === 'object' ? (req.body as Record<string, unknown>) : {};
    const rawEdition = String(body.editionId || '');
    if (rawEdition !== 'personal_launch' && rawEdition !== 'pro_studio_launch') {
      res.status(400).json({ error: 'Select Personal ($19) or Pro Studio ($39) launch edition.' });
      return;
    }
    const buyerEmail = typeof body.email === 'string' ? body.email.trim() : '';
    const proto = req.get('x-forwarded-proto') || req.protocol || 'http';
    const host = req.get('x-forwarded-host') || req.get('host') || 'localhost:3000';
    const originUrl = (process.env.APP_URL || `${proto}://${host}`).replace(/\/+$/, '');

    const out = await createPublicLaunchLicenseCheckout({
      editionId: rawEdition as LaunchLicenseEditionId,
      buyerEmail,
      originUrl,
      isStrictLocalhost: isStrictLocalhostCaller(req),
    });
    if (!out.ok) {
      res.status(out.status).json({ error: out.error });
      return;
    }
    res.json(out);
  });

  app.get('/api/public/verify-purchase', authRateLimiter, async (req, res) => {
    const sessionId = typeof req.query.session_id === 'string' ? req.query.session_id : '';
    const out = await verifyStripeSessionAndIssueLicense(sessionId);
    if (!out.ok) {
      res.status(out.status).json({ error: out.error });
      return;
    }
    res.json(out);
  });

  // Endpoint Self-Hosted Updater Routes
  app.get('/api/system/update/status', async (_req, res) => {
    const status = await getSystemUpdateStatus(prisma, false);
    res.json(status);
  });

  app.post('/api/system/update/check', async (_req, res) => {
    const status = await getSystemUpdateStatus(prisma, true);
    res.json(status);
  });

  app.post('/api/system/update/license', authRateLimiter, async (req, res) => {
    const auth = await authorizeSelfHostedInstanceAdmin(req);
    if (!auth.ok) {
      res.status(auth.status).json({ error: auth.error });
      return;
    }
    const body =
      req.body && typeof req.body === 'object' ? (req.body as Record<string, unknown>) : {};
    const rawKey = typeof body.licenseKey === 'string' ? body.licenseKey : '';
    const saved = await saveInstanceLicenseKey(prisma, rawKey);
    if (!saved.ok) {
      res.status(400).json({ error: saved.error });
      return;
    }
    res.json(saved);
  });

  app.post('/api/system/update/apply-online', authRateLimiter, async (req, res) => {
    const auth = await authorizeSelfHostedInstanceAdmin(req);
    if (!auth.ok) {
      res.status(auth.status).json({ error: auth.error });
      return;
    }
    const result = await applyOnlineUpdateFromFeed(prisma);
    if (!result.ok) {
      res.status(result.status).json({ error: result.error });
      return;
    }
    res.json(result);
  });

  app.post('/api/system/update/upload-manual', authRateLimiter, async (req, res) => {
    const auth = await authorizeSelfHostedInstanceAdmin(req);
    if (!auth.ok) {
      res.status(auth.status).json({ error: auth.error });
      return;
    }
    const body =
      req.body && typeof req.body === 'object' ? (req.body as Record<string, unknown>) : {};
    const base64Payload = typeof body.base64Payload === 'string' ? body.base64Payload.trim() : '';
    const expectedSha256 =
      typeof body.expectedSha256 === 'string' ? body.expectedSha256.trim() : null;
    if (!base64Payload) {
      res.status(400).json({ error: 'Provide a base64-encoded .tar.gz update bundle.' });
      return;
    }
    if (base64Payload.length > 42 * 1024 * 1024) {
      res.status(413).json({ error: 'Manual update bundle exceeds 30 MB limit.' });
      return;
    }

    try {
      const rawBuf = Buffer.from(base64Payload, 'base64');
      const record = stageVerifiedReleaseBundleToDisk({
        rawGzipped: rawBuf,
        sourceLabel: 'manual_upload',
        expectedSha256,
      });
      res.json({ ok: true, record });
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Manual update bundle validation failed.',
      });
    }
  });

  // Deterministic JSON 404 for unknown /api/* routes so callers never receive the 200 text/html SPA fallback.
  app.use('/api', (req: Request, res: Response) => {
    res.status(404).json({
      ok: false,
      error: `API route not found: ${req.method} ${req.originalUrl}`,
    });
  });

  // Express error boundary for API routes so database/runtime errors return JSON 500
  // instead of crashing the HTTP + WebSocket server process.
  app.use('/api', (err: unknown, req: Request, res: Response, _next: NextFunction) => {
    const message = err instanceof Error ? err.message : 'Unexpected server error';
    console.error(`[API Error] ${req.method} ${req.originalUrl}:`, message);
    if (!res.headersSent) {
      res.status(500).json({ error: 'Internal server error' });
    }
  });

  // ---------------------------------------------------------------------------
  // 17. HTTP SERVER + VITE MIDDLEWARE (DEV) OR STATIC BUNDLE (PROD)
  // ---------------------------------------------------------------------------
  const httpServer = http.createServer(app);
  const disableHmr = process.env.DISABLE_HMR === 'true';

  if (!isProduction) {
    if (disableHmr) {
      app.get('/dev-sw.js', (_req, res) => {
        res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
        res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, max-age=0');
        res.send(`self.addEventListener('install', () => { self.skipWaiting(); });
self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    try {
      const keys = await caches.keys();
      await Promise.all(keys.map((k) => caches.delete(k)));
    } catch {}
    try {
      await self.registration.unregister();
    } catch {}
    try {
      const clients = await self.clients.matchAll({ type: 'window' });
      for (const client of clients) {
        client.navigate(client.url);
      }
    } catch {}
  })());
});
`);
      });

      app.get('/manifest.webmanifest', (_req, res) => {
        res.setHeader('Content-Type', 'application/manifest+json; charset=utf-8');
        res.json({
          id: '/',
          name: 'Folio — Self-Hosted Workspace',
          short_name: 'Folio',
          description:
            'Zero-knowledge client-to-execution workspace unifying projects, daily time-blocking, client proposals, portals, bookings, and portable SQLite storage.',
          theme_color: '#191919',
          background_color: '#191919',
          display: 'standalone',
          start_url: '/',
          scope: '/',
          icons: [
            { src: '/pwa-192x192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
            { src: '/pwa-512x512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
            {
              src: '/pwa-maskable-512x512.png',
              sizes: '512x512',
              type: 'image/png',
              purpose: 'maskable',
            },
          ],
        });
      });
    }

    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: disableHmr ? false : true,
        ws: { server: httpServer },
        watch: disableHmr ? null : {},
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      const indexFile = path.join(distDir, 'index.html');
      if (fs.existsSync(indexFile)) {
        res.sendFile(indexFile);
      } else {
        res.status(404).send('Build output not found. Run npm run build first.');
      }
    });
  }

  // ---------------------------------------------------------------------------
  // 18. WEBSOCKET COLLABORATION (/ws/collab) & JARVIS LIVE VOICE (/ws/jarvis-live)
  // ---------------------------------------------------------------------------
  const wss = new WebSocketServer({ noServer: true });
  const jarvisLiveWss = new WebSocketServer({ noServer: true });

  jarvisLiveWss.on('connection', (ws, req) => {
    ws.on('error', () => {
      // Ignore abrupt client socket resets
    });
    void handleJarvisLiveWebSocketConnection(prisma, ws, req).catch((err) => {
      console.error('[Jarvis Live WS Error]:', err);
      try {
        ws.close();
      } catch {
        // ignore
      }
    });
  });

  httpServer.on('upgrade', (req, socket, head) => {
    socket.on('error', () => {
      // Ignore abrupt client socket resets during WebSocket handshake
    });

    const protocolHeader = req.headers['sec-websocket-protocol'];
    const protocols = Array.isArray(protocolHeader)
      ? protocolHeader.join(',')
      : protocolHeader || '';
    if (protocols.includes('vite-hmr') || protocols.includes('vite-ping')) {
      if (isProduction) {
        socket.destroy();
      }
      return;
    }

    let pathname = '/';
    try {
      pathname = new URL(req.url || '/', 'http://localhost').pathname;
    } catch {
      socket.destroy();
      return;
    }

    if (pathname === '/ws/collab') {
      wss.handleUpgrade(req, socket, head, (ws) => {
        wss.emit('connection', ws, req);
      });
      return;
    }

    if (pathname === '/ws/jarvis-live') {
      jarvisLiveWss.handleUpgrade(req, socket, head, (ws) => {
        jarvisLiveWss.emit('connection', ws, req);
      });
      return;
    }

    socket.destroy();
  });

  wss.on('connection', (socket) => {
    const clientId = `ws_${crypto.randomBytes(4).toString('hex')}`;
    socket.on('error', () => {
      // Ignore per-connection socket errors; cleanup runs on close
    });

    socket.on('message', (raw) => {
      try {
        const msg = JSON.parse(raw.toString()) as Record<string, unknown>;
        if (msg.type === 'room:join') {
          const workspaceId = String(msg.workspaceId || 'default');
          const presence: CollaboratorPresence = {
            clientId,
            deviceId: String(msg.deviceId || clientId),
            displayName: String(msg.displayName || 'Collaborator').slice(0, 40),
            color: String(msg.color || '#2383E2').slice(0, 20),
            pageId: String(msg.pageId || 'page_welcome'),
            focusedBlockId: msg.focusedBlockId ? String(msg.focusedBlockId) : null,
            lastSeen: Date.now(),
          };
          wsClients.set(socket, { clientId, workspaceId, presence });
          socket.send(JSON.stringify({ type: 'room:joined', clientId }));
          broadcastPresence(workspaceId);
          return;
        }

        const meta = wsClients.get(socket);
        if (!meta) return;

        if (msg.type === 'presence:cursor') {
          meta.presence = {
            ...meta.presence,
            pageId: msg.pageId ? String(msg.pageId) : meta.presence.pageId,
            focusedBlockId: msg.focusedBlockId ? String(msg.focusedBlockId) : null,
            displayName: msg.displayName ? String(msg.displayName).slice(0, 40) : meta.presence.displayName,
            lastSeen: Date.now(),
          };
          broadcastPresence(meta.workspaceId);
          return;
        }

        if (msg.type === 'crdt:envelope' && msg.envelope && typeof msg.envelope === 'object') {
          broadcastEncryptedEnvelope(
            meta.workspaceId,
            msg.envelope as Record<string, unknown>,
            socket
          );
        }
      } catch {
        // Ignore malformed WS frames
      }
    });

    socket.on('close', () => {
      const meta = wsClients.get(socket);
      wsClients.delete(socket);
      if (meta) {
        broadcastPresence(meta.workspaceId);
      }
    });
  });

  httpServer.listen(PORT, '0.0.0.0', () => {
    console.log(`Folio server (HTTP + WebSocket /ws/collab) running at http://localhost:${PORT}`);
  });

  // Background GitHub Auto-Mirror & Actions Operations poller ($0 LLM tokens; runs every 60s when due)
  const githubAutoSyncTimer = setInterval(() => {
    void runDueAutoSyncConnectors(prisma)
      .then((res) => {
        if (res.synced > 0) {
          return syncAllConnectedActionsOperations(prisma);
        }
        return null;
      })
      .catch(() => null);
  }, 60_000);
  githubAutoSyncTimer.unref();
}

function safeJsonParse<T>(raw: string, fallback: T): T {
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

bootstrapServer().catch((err) => {
  console.error('Failed to start Folio server:', err);
  process.exit(1);
});
