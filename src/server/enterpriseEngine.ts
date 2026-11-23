import crypto from 'node:crypto';
import type { PrismaClient } from '@prisma/client';
import {
  DEFAULT_PROTECTED_PATTERNS,
  evaluateBoardClerkPlan,
  isWithinEditCooldown,
  type ClerkThreadInput,
} from '../lib/boardClerk';
import {
  BUILTIN_AUTOMATION_TEMPLATES,
  evaluateTriggerConditions,
  renderActionTemplate,
} from '../lib/eventEngine';
import { redactSecrets } from '../lib/folioActions';
import { decryptSecretValue, encryptSecretValue, resolveSecretsForWorkflow } from './secretsVault';
import { isSafeAiEndpointUrl } from './aiRouter';
import { executeWorkflowRun } from './githubHub';
import type {
  AutomationTriggerExecutionRecord,
  AutomationTriggerRuleRecord,
  ClerkArchiveEntryRecord,
  ClerkPolicyRecord,
  ClerkRowFlag,
  ClerkRunLogRecord,
  ClerkRunReport,
  StorageBackendConfigRecord,
  StorageBackendMode,
  TriggerActionSpec,
  TriggerCondition,
  TriggerEventType,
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
  return crypto.createHash('sha256').update(value, 'utf8').digest('hex');
}

// ---------------------------------------------------------------------------
// 1. EXTERNAL DATABASE ROUTING & ENCRYPTED SNAPSHOT ENGINE
// ---------------------------------------------------------------------------
export async function getStorageBackendConfig(
  prisma: PrismaClient
): Promise<StorageBackendConfigRecord> {
  const row = await prisma.storageBackendConfig.upsert({
    where: { id: 'default' },
    update: {},
    create: {
      id: 'default',
      mode: 'local_sqlite',
      displayName: 'Local SQLite Database',
      driveFileName: 'Folio-Encrypted-DB.folio.enc',
      driveFolderName: 'Folio Database Vault',
      autoSyncMinutes: 15,
      encryptSnapshots: true,
      lastSyncStatus: 'ready',
      lastSyncSummary: 'Running locally on SQLite + IndexedDB.',
    },
  });

  return {
    id: row.id,
    mode: row.mode as StorageBackendMode,
    displayName: row.displayName,
    remoteUrl: row.remoteUrl,
    driveFileId: row.driveFileId,
    driveFileName: row.driveFileName,
    driveFolderName: row.driveFolderName,
    bucketName: row.bucketName,
    region: row.region,
    hasCredentials: Boolean(row.encryptedCreds),
    autoSyncMinutes: row.autoSyncMinutes,
    encryptSnapshots: row.encryptSnapshots,
    lastSyncAt: row.lastSyncAt ? row.lastSyncAt.toISOString() : null,
    lastSyncStatus: row.lastSyncStatus,
    lastSyncSummary: row.lastSyncSummary,
    lastChecksum: row.lastChecksum,
    updatedAt: row.updatedAt.toISOString(),
  };
}

export async function updateStorageBackendConfig(
  prisma: PrismaClient,
  input: {
    mode: StorageBackendMode;
    displayName?: string;
    remoteUrl?: string | null;
    driveFileId?: string | null;
    driveFileName?: string;
    driveFolderName?: string;
    bucketName?: string | null;
    region?: string | null;
    credentialsJson?: string | null;
    autoSyncMinutes?: number;
    encryptSnapshots?: boolean;
  }
): Promise<StorageBackendConfigRecord> {
  if (input.remoteUrl && !isSafeAiEndpointUrl(input.remoteUrl)) {
    throw new Error(
      'Remote storage URL must use a public http:// or https:// host (loopback/private/metadata hosts are blocked).'
    );
  }

  let credPatch: Record<string, string | null> = {};
  if (input.credentialsJson && input.credentialsJson.trim()) {
    const enc = encryptSecretValue(input.credentialsJson.trim());
    credPatch = {
      encryptedCreds: enc.encryptedValue,
      credsIv: enc.iv,
      credsAuthTag: enc.authTag,
    };
  }

  const labelMap: Record<StorageBackendMode, string> = {
    local_sqlite: 'Local SQLite Database',
    google_drive: 'Google Drive Encrypted Vault',
    remote_server: 'Remote VPS / Sync Server',
    s3_compatible: 'S3-Compatible Object Storage',
  };

  await prisma.storageBackendConfig.upsert({
    where: { id: 'default' },
    update: {
      mode: input.mode,
      displayName: (input.displayName || labelMap[input.mode]).trim(),
      remoteUrl: input.remoteUrl !== undefined ? input.remoteUrl : undefined,
      driveFileId: input.driveFileId !== undefined ? input.driveFileId : undefined,
      driveFileName: input.driveFileName?.trim() || undefined,
      driveFolderName: input.driveFolderName?.trim() || undefined,
      bucketName: input.bucketName !== undefined ? input.bucketName : undefined,
      region: input.region !== undefined ? input.region : undefined,
      autoSyncMinutes: input.autoSyncMinutes ?? undefined,
      encryptSnapshots: input.encryptSnapshots ?? true,
      ...credPatch,
    },
    create: {
      id: 'default',
      mode: input.mode,
      displayName: (input.displayName || labelMap[input.mode]).trim(),
      remoteUrl: input.remoteUrl || null,
      driveFileId: input.driveFileId || null,
      driveFileName: input.driveFileName?.trim() || 'Folio-Encrypted-DB.folio.enc',
      driveFolderName: input.driveFolderName?.trim() || 'Folio Database Vault',
      bucketName: input.bucketName || null,
      region: input.region || null,
      autoSyncMinutes: input.autoSyncMinutes ?? 15,
      encryptSnapshots: input.encryptSnapshots ?? true,
      ...credPatch,
    },
  });

  return getStorageBackendConfig(prisma);
}

export interface EncryptedDatabaseBundle {
  format: 'folio-encrypted-db-v1';
  exportedAt: string;
  sha256: string;
  stats: {
    encryptedRecords: number;
    agentChannels: number;
    agentThreads: number;
    workflows: number;
    githubItems: number;
    triggerRules: number;
  };
  cipher: {
    alg: 'AES-256-GCM';
    iv: string;
    authTag: string;
    ciphertext: string;
  };
}

/**
 * Exports the entire portable Folio database into an AES-256-GCM encrypted,
 * SHA-256 integrity-verified bundle ready for Google Drive, VPS, S3, or offline backup.
 * Private WorkspaceSecret keys & OAuth tokens stay strictly on the local server.
 */
export async function exportEncryptedDatabaseBundle(
  prisma: PrismaClient
): Promise<EncryptedDatabaseBundle> {
  const [
    vault,
    encryptedRecords,
    agentDocs,
    channels,
    threads,
    messages,
    workflows,
    githubItems,
    releases,
    clerkPolicy,
    clerkArchives,
    triggerRules,
  ] = await Promise.all([
    prisma.workspaceVault.findUnique({ where: { id: 'default' } }),
    prisma.encryptedRecord.findMany({ where: { workspaceId: 'default' } }),
    prisma.agentDocumentIndex.findMany({ where: { workspaceId: 'default' } }),
    prisma.agentChannel.findMany(),
    prisma.agentThread.findMany(),
    prisma.agentMessage.findMany(),
    prisma.folioWorkflow.findMany(),
    prisma.gitHubTrackedItem.findMany(),
    prisma.folioRelease.findMany(),
    prisma.clerkPolicyConfig.findUnique({ where: { id: 'default' } }),
    prisma.clerkArchiveEntry.findMany({ take: 200, orderBy: { createdAt: 'desc' } }),
    prisma.automationTriggerRule.findMany(),
  ]);

  const rawPayload = JSON.stringify({
    version: 1,
    exportedAt: new Date().toISOString(),
    vault,
    encryptedRecords,
    agentDocs,
    channels,
    threads,
    messages,
    workflows,
    githubItems,
    releases,
    clerkPolicy,
    clerkArchives,
    triggerRules,
  });

  const sha256 = sha256Hex(rawPayload);
  const enc = encryptSecretValue(rawPayload);

  return {
    format: 'folio-encrypted-db-v1',
    exportedAt: new Date().toISOString(),
    sha256,
    stats: {
      encryptedRecords: encryptedRecords.length,
      agentChannels: channels.length,
      agentThreads: threads.length,
      workflows: workflows.length,
      githubItems: githubItems.length,
      triggerRules: triggerRules.length,
    },
    cipher: {
      alg: 'AES-256-GCM',
      iv: enc.iv,
      authTag: enc.authTag,
      ciphertext: enc.encryptedValue,
    },
  };
}

/**
 * Verifies integrity checksum and AES-256-GCM auth tag of an encrypted database bundle,
 * then restores encrypted records and workspace automation metadata non-destructively (upsert).
 */
export async function importEncryptedDatabaseBundle(
  prisma: PrismaClient,
  bundle: EncryptedDatabaseBundle
): Promise<{ restoredRecords: number; restoredThreads: number; restoredWorkflows: number; verifiedSha256: string }> {
  if (!bundle || bundle.format !== 'folio-encrypted-db-v1' || !bundle.cipher) {
    throw new Error('Invalid Folio encrypted database bundle format.');
  }

  const plaintext = decryptSecretValue({
    encryptedValue: bundle.cipher.ciphertext,
    iv: bundle.cipher.iv,
    authTag: bundle.cipher.authTag,
  });
  if (!plaintext) {
    throw new Error('Decryption failed: authentication tag mismatch or wrong FOLIO_SECRETS_KEY.');
  }

  const computedHash = sha256Hex(plaintext);
  if (bundle.sha256 && computedHash !== bundle.sha256) {
    throw new Error('Integrity check failed: SHA-256 checksum mismatch.');
  }

  const parsed = JSON.parse(plaintext) as {
    encryptedRecords?: Array<{
      id: string;
      workspaceId: string;
      entityType: string;
      entityId: string;
      hlc: string;
      deviceId: string;
      keyVersion: number;
      iv: string;
      ciphertext: string;
      deleted: boolean;
    }>;
    channels?: Array<{ id: string; slug: string; name: string; description: string }>;
    threads?: Array<Record<string, unknown>>;
    workflows?: Array<{
      id: string;
      slug: string;
      name: string;
      description: string;
      triggerEventsJson: string;
      yamlSource: string;
      enabled: boolean;
    }>;
  };

  let restoredRecords = 0;
  for (const rec of parsed.encryptedRecords || []) {
    await prisma.encryptedRecord.upsert({
      where: {
        workspaceId_entityType_entityId: {
          workspaceId: rec.workspaceId || 'default',
          entityType: rec.entityType || 'page',
          entityId: rec.entityId,
        },
      },
      update: {
        hlc: rec.hlc,
        deviceId: rec.deviceId,
        keyVersion: rec.keyVersion,
        iv: rec.iv,
        ciphertext: rec.ciphertext,
        deleted: Boolean(rec.deleted),
      },
      create: {
        id: rec.id,
        workspaceId: rec.workspaceId || 'default',
        entityType: rec.entityType || 'page',
        entityId: rec.entityId,
        hlc: rec.hlc,
        deviceId: rec.deviceId,
        keyVersion: rec.keyVersion,
        iv: rec.iv,
        ciphertext: rec.ciphertext,
        deleted: Boolean(rec.deleted),
      },
    });
    restoredRecords += 1;
  }

  let restoredWorkflows = 0;
  for (const wf of parsed.workflows || []) {
    await prisma.folioWorkflow.upsert({
      where: { slug: wf.slug },
      update: {
        name: wf.name,
        description: wf.description,
        triggerEventsJson: wf.triggerEventsJson,
        yamlSource: wf.yamlSource,
        enabled: wf.enabled,
      },
      create: {
        slug: wf.slug,
        name: wf.name,
        description: wf.description,
        triggerEventsJson: wf.triggerEventsJson,
        yamlSource: wf.yamlSource,
        enabled: wf.enabled,
      },
    });
    restoredWorkflows += 1;
  }

  await prisma.storageBackendConfig.update({
    where: { id: 'default' },
    data: {
      lastSyncAt: new Date(),
      lastSyncStatus: 'synced',
      lastChecksum: computedHash.slice(0, 16),
      lastSyncSummary: `Verified & restored ${restoredRecords} encrypted records and ${restoredWorkflows} workflows.`,
    },
  });

  return {
    restoredRecords,
    restoredThreads: (parsed.threads || []).length,
    restoredWorkflows,
    verifiedSha256: computedHash,
  };
}

export async function pushBundleToRemoteServer(
  prisma: PrismaClient
): Promise<{ status: string; summary: string; checksum: string }> {
  const cfg = await prisma.storageBackendConfig.findUnique({ where: { id: 'default' } });
  if (!cfg || !cfg.remoteUrl) {
    throw new Error('No remote server URL configured.');
  }
  if (!isSafeAiEndpointUrl(cfg.remoteUrl)) {
    throw new Error('Blocked unsafe remote storage URL.');
  }

  const bundle = await exportEncryptedDatabaseBundle(prisma);
  let authHeader: string | undefined;
  if (cfg.encryptedCreds && cfg.credsIv && cfg.credsAuthTag) {
    const rawCreds = decryptSecretValue({
      encryptedValue: cfg.encryptedCreds,
      iv: cfg.credsIv,
      authTag: cfg.credsAuthTag,
    });
    if (rawCreds) {
      const parsed = safeJsonParse<{ bearerToken?: string }>(rawCreds, {});
      if (parsed.bearerToken) authHeader = `Bearer ${parsed.bearerToken}`;
    }
  }

  const res = await fetch(cfg.remoteUrl, {
    method: 'PUT',
    headers: {
      'Content-Type': 'application/json',
      'X-Folio-Checksum': bundle.sha256,
      ...(authHeader ? { Authorization: authHeader } : {}),
    },
    body: JSON.stringify(bundle),
  });

  if (!res.ok) {
    const msg = `Remote server returned HTTP ${res.status}`;
    await prisma.storageBackendConfig.update({
      where: { id: 'default' },
      data: { lastSyncStatus: 'error', lastSyncSummary: msg },
    });
    throw new Error(msg);
  }

  const summary = `Pushed encrypted snapshot (${bundle.stats.encryptedRecords} records, SHA-256 ${bundle.sha256.slice(0, 12)}) to remote server.`;
  await prisma.storageBackendConfig.update({
    where: { id: 'default' },
    data: {
      lastSyncAt: new Date(),
      lastSyncStatus: 'synced',
      lastChecksum: bundle.sha256.slice(0, 16),
      lastSyncSummary: summary,
    },
  });

  return { status: 'synced', summary, checksum: bundle.sha256 };
}

// ---------------------------------------------------------------------------
// 2. DETERMINISTIC ZERO-LLM BOARD CLERK RUNNER
// ---------------------------------------------------------------------------
export async function getClerkPolicy(prisma: PrismaClient): Promise<ClerkPolicyRecord> {
  const row = await prisma.clerkPolicyConfig.upsert({
    where: { id: 'default' },
    update: {},
    create: {
      id: 'default',
      protectedPatternsJson: JSON.stringify(DEFAULT_PROTECTED_PATTERNS),
    },
  });

  return {
    id: row.id,
    enabled: row.enabled,
    activeCap: row.activeCap,
    maxDetailsChars: row.maxDetailsChars,
    retirementWaitHours: row.retirementWaitHours,
    editCooldownMinutes: row.editCooldownMinutes,
    maxCommentsBeforeRotation: row.maxCommentsBeforeRotation,
    maxArchivesPerRun: row.maxArchivesPerRun,
    ownerPageStateMaxChars: row.ownerPageStateMaxChars,
    ownerPageBodyMaxChars: row.ownerPageBodyMaxChars,
    queueMaxChars: row.queueMaxChars,
    requireApprovalForRetirement: row.requireApprovalForRetirement,
    protectedPatterns: safeJsonParse<string[]>(row.protectedPatternsJson, DEFAULT_PROTECTED_PATTERNS),
    isRunning: row.isRunning,
    updatedAt: row.updatedAt.toISOString(),
  };
}

export async function updateClerkPolicy(
  prisma: PrismaClient,
  patch: Partial<{
    enabled: boolean;
    activeCap: number;
    maxDetailsChars: number;
    retirementWaitHours: number;
    editCooldownMinutes: number;
    maxCommentsBeforeRotation: number;
    maxArchivesPerRun: number;
    ownerPageStateMaxChars: number;
    ownerPageBodyMaxChars: number;
    queueMaxChars: number;
    requireApprovalForRetirement: boolean;
    protectedPatterns: string[];
  }>
): Promise<ClerkPolicyRecord> {
  await getClerkPolicy(prisma);
  await prisma.clerkPolicyConfig.update({
    where: { id: 'default' },
    data: {
      ...(patch.enabled !== undefined ? { enabled: patch.enabled } : {}),
      ...(patch.activeCap !== undefined ? { activeCap: Math.max(1, Math.min(200, patch.activeCap)) } : {}),
      ...(patch.maxDetailsChars !== undefined ? { maxDetailsChars: Math.max(100, Math.min(2000, patch.maxDetailsChars)) } : {}),
      ...(patch.retirementWaitHours !== undefined ? { retirementWaitHours: Math.max(1, Math.min(168, patch.retirementWaitHours)) } : {}),
      ...(patch.editCooldownMinutes !== undefined ? { editCooldownMinutes: Math.max(5, Math.min(240, patch.editCooldownMinutes)) } : {}),
      ...(patch.maxCommentsBeforeRotation !== undefined ? { maxCommentsBeforeRotation: Math.max(5, Math.min(200, patch.maxCommentsBeforeRotation)) } : {}),
      ...(patch.maxArchivesPerRun !== undefined ? { maxArchivesPerRun: Math.max(1, Math.min(25, patch.maxArchivesPerRun)) } : {}),
      ...(patch.ownerPageStateMaxChars !== undefined ? { ownerPageStateMaxChars: patch.ownerPageStateMaxChars } : {}),
      ...(patch.ownerPageBodyMaxChars !== undefined ? { ownerPageBodyMaxChars: patch.ownerPageBodyMaxChars } : {}),
      ...(patch.queueMaxChars !== undefined ? { queueMaxChars: patch.queueMaxChars } : {}),
      ...(patch.requireApprovalForRetirement !== undefined ? { requireApprovalForRetirement: patch.requireApprovalForRetirement } : {}),
      ...(patch.protectedPatterns ? { protectedPatternsJson: JSON.stringify(patch.protectedPatterns) } : {}),
    },
  });
  return getClerkPolicy(prisma);
}

async function createVerifiedArchiveCopy(
  prisma: PrismaClient,
  input: {
    sourceType: string;
    sourceId: string;
    sourceTitle: string;
    ownerAgent: string;
    verbatimText: string;
    metadata?: Record<string, unknown>;
  }
): Promise<{ id: string; verifiedMatch: boolean }> {
  const contentHash = sha256Hex(input.verbatimText);
  const saved = await prisma.clerkArchiveEntry.upsert({
    where: {
      sourceType_sourceId_contentHash: {
        sourceType: input.sourceType,
        sourceId: input.sourceId,
        contentHash,
      },
    },
    update: {},
    create: {
      sourceType: input.sourceType,
      sourceId: input.sourceId,
      sourceTitle: input.sourceTitle,
      ownerAgent: input.ownerAgent,
      contentHash,
      verbatimText: input.verbatimText,
      charLength: input.verbatimText.length,
      verifiedMatch: true,
      metadataJson: JSON.stringify(input.metadata || {}),
    },
  });

  // Verify copy length matches verbatim source before caller touches live record
  const verifiedMatch =
    saved.charLength === input.verbatimText.length &&
    saved.verbatimText === input.verbatimText;
  return { id: saved.id, verifiedMatch };
}

async function loadClerkInputs(prisma: PrismaClient): Promise<{
  threads: ClerkThreadInput[];
  pages: Array<{ id: string; title: string; markdown: string }>;
}> {
  const [rawThreads, rawPages] = await Promise.all([
    prisma.agentThread.findMany({
      include: {
        messages: {
          orderBy: { createdAt: 'desc' },
          take: 1,
          select: { createdAt: true },
        },
        _count: { select: { messages: true } },
      },
    }),
    prisma.agentDocumentIndex.findMany({
      select: { id: true, title: true, markdown: true },
    }),
  ]);

  const threads: ClerkThreadInput[] = rawThreads.map((t) => ({
    id: t.id,
    title: t.title,
    kind: t.kind,
    priority: t.priority,
    status: t.status,
    fromAgent: t.fromAgent,
    toAgent: t.toAgent,
    claimedBy: t.claimedBy,
    awaitingActor: t.awaitingActor,
    verdict: t.verdict,
    isProtected: t.isProtected,
    isStandingChannel: t.isStandingChannel,
    supersededByThreadId: t.supersededByThreadId,
    lastCommitSha: t.lastCommitSha,
    summary: t.summary,
    messageCount: t._count.messages,
    archivedAt: t.archivedAt,
    clerkFlags: safeJsonParse<ClerkRowFlag[]>(t.clerkFlagsJson, []),
    createdAt: t.createdAt,
    updatedAt: t.updatedAt,
    latestMessageAt: t.messages[0]?.createdAt ?? null,
  }));

  return { threads, pages: rawPages };
}

export async function runBoardClerk(
  prisma: PrismaClient,
  options: {
    mode: 'dry_run' | 'execute';
    triggeredBy?: string;
    onBoardEvent?: (evt: Record<string, unknown>) => void;
  }
): Promise<ClerkRunLogRecord> {
  const policyRow = await prisma.clerkPolicyConfig.upsert({
    where: { id: 'default' },
    update: {},
    create: {
      id: 'default',
      protectedPatternsJson: JSON.stringify(DEFAULT_PROTECTED_PATTERNS),
    },
  });

  // Non-overlapping run lock (with 5m stale lock safety recovery)
  if (
    policyRow.isRunning &&
    policyRow.lockedAt &&
    Date.now() - policyRow.lockedAt.getTime() < 5 * 60_000
  ) {
    throw new Error('Another Board Clerk run is currently in progress. Wait for it to finish.');
  }

  await prisma.clerkPolicyConfig.update({
    where: { id: 'default' },
    data: { isRunning: true, lockedAt: new Date() },
  });

  try {
    const policy = await getClerkPolicy(prisma);
    const { threads, pages } = await loadClerkInputs(prisma);
    const nowMs = Date.now();
    const plan = evaluateBoardClerkPlan({ threads, pages, policy, nowMs });

    const detailsTrimmed: ClerkRunReport['detailsTrimmed'] = [];
    const retiredThreads: ClerkRunReport['retiredThreads'] = [];
    let pendingRetirementBatch = plan.retirementCandidates;

    if (options.mode === 'execute') {
      // 1. Retire eligible rows immediately ONLY when approval gate is disabled
      if (!policy.requireApprovalForRetirement) {
        const retiredIds = new Set<string>();
        for (const cand of plan.eligibleRetirementsNow) {
          const fresh = await prisma.agentThread.findUnique({
            where: { id: cand.threadId },
            include: {
              messages: { orderBy: { createdAt: 'desc' }, take: 1, select: { createdAt: true } },
            },
          });
          if (!fresh || fresh.archivedAt) continue;
          if (
            isWithinEditCooldown(
              { updatedAt: fresh.updatedAt, latestMessageAt: fresh.messages[0]?.createdAt ?? null },
              Date.now(),
              policy.editCooldownMinutes
            )
          ) {
            continue;
          }

          const verbatimPayload = [
            `Item: ${fresh.title}`,
            `Owner: ${fresh.claimedBy || fresh.fromAgent}`,
            `Status: ${fresh.status} | Verdict: ${fresh.verdict} | Awaiting: ${fresh.awaitingActor}`,
            fresh.lastCommitSha ? `Commit: ${fresh.lastCommitSha}` : '',
            fresh.supersededByThreadId ? `Successor: ${fresh.supersededByThreadId}` : '',
            `Details:\n${fresh.summary || ''}`,
          ]
            .filter(Boolean)
            .join('\n');

          const copy = await createVerifiedArchiveCopy(prisma, {
            sourceType: 'thread_retirement',
            sourceId: fresh.id,
            sourceTitle: fresh.title,
            ownerAgent: fresh.claimedBy || fresh.fromAgent,
            verbatimText: verbatimPayload,
            metadata: { commit: fresh.lastCommitSha, successor: fresh.supersededByThreadId },
          });
          if (!copy.verifiedMatch) continue;

          await prisma.agentThread.update({
            where: { id: fresh.id },
            data: { archivedAt: new Date() },
          });
          retiredIds.add(fresh.id);
          retiredThreads.push({ threadId: fresh.id, title: fresh.title, archiveId: copy.id });
        }
        pendingRetirementBatch = plan.retirementCandidates.filter((c) => !retiredIds.has(c.threadId));
      }

      // 2. Trim verbose > 300-char Details AFTER verified verbatim archive copy
      for (const trim of plan.detailsToTrim) {
        const fresh = await prisma.agentThread.findUnique({
          where: { id: trim.threadId },
          include: {
            messages: { orderBy: { createdAt: 'desc' }, take: 1, select: { createdAt: true } },
          },
        });
        if (!fresh || fresh.archivedAt) continue;
        if (
          isWithinEditCooldown(
            { updatedAt: fresh.updatedAt, latestMessageAt: fresh.messages[0]?.createdAt ?? null },
            Date.now(),
            policy.editCooldownMinutes
          )
        ) {
          continue;
        }

        const copy = await createVerifiedArchiveCopy(prisma, {
          sourceType: 'thread_details',
          sourceId: fresh.id,
          sourceTitle: fresh.title,
          ownerAgent: trim.ownerAgent,
          verbatimText: trim.originalSummary,
        });
        if (!copy.verifiedMatch) continue;

        await prisma.agentThread.update({
          where: { id: fresh.id },
          data: { summary: trim.trimmedSummary },
        });
        detailsTrimmed.push({
          threadId: fresh.id,
          title: fresh.title,
          beforeChars: trim.beforeChars,
          afterChars: trim.afterChars,
          archiveId: copy.id,
        });
      }

      // 3. Persist deduplicated flags (max 1 per row per day)
      for (const fl of plan.flagsToAdd) {
        const fresh = await prisma.agentThread.findUnique({ where: { id: fl.threadId } });
        if (!fresh || fresh.archivedAt) continue;
        const currentFlags = safeJsonParse<ClerkRowFlag[]>(fresh.clerkFlagsJson, []);
        currentFlags.push(fl.flag);
        await prisma.agentThread.update({
          where: { id: fresh.id },
          data: { clerkFlagsJson: JSON.stringify(currentFlags.slice(-10)) },
        });
      }

      if (detailsTrimmed.length > 0 || retiredThreads.length > 0 || plan.flagsToAdd.length > 0) {
        options.onBoardEvent?.({ action: 'clerk:executed' });
      }
    } else {
      for (const trim of plan.detailsToTrim) {
        detailsTrimmed.push({
          threadId: trim.threadId,
          title: trim.title,
          beforeChars: trim.beforeChars,
          afterChars: trim.afterChars,
        });
      }
    }

    const activeRowsAfter = Math.max(0, plan.activeRowsBefore - retiredThreads.length);
    const noChanges =
      detailsTrimmed.length === 0 && retiredThreads.length === 0 && plan.flagsToAdd.length === 0;
    const summaryLine = noChanges
      ? `${new Date(nowMs).toISOString().slice(11, 16)} UTC · No-change ${options.mode}: ${plan.visibleRowsBefore} visible (${plan.activeRowsBefore}/${policy.activeCap} active), ${pendingRetirementBatch.filter((c) => c.eligibleNow).length} pending retirement approval.`
      : `${options.mode === 'dry_run' ? 'Preview' : 'Executed'}: ${plan.activeRowsBefore}→${activeRowsAfter} active (cap ${policy.activeCap}), ${detailsTrimmed.length} details compacted, ${retiredThreads.length} retired, ${pendingRetirementBatch.filter((c) => c.eligibleNow).length} ready for batch approval, ${plan.flagsToAdd.length} flags.`;

    const report: ClerkRunReport = {
      generatedAt: new Date(nowMs).toISOString(),
      mode: options.mode,
      visibleRowsBefore: plan.visibleRowsBefore,
      activeRowsBefore: plan.activeRowsBefore,
      activeRowsAfter,
      standingRows: plan.standingRows,
      supersededRows: plan.supersededRows,
      overCapBy: plan.overCapBy,
      detailsTrimmed,
      titleNormalized: [],
      retiredThreads,
      pendingRetirementBatch,
      flaggedItems: plan.flagsToAdd,
      skippedCooldownIds: plan.skippedCooldownIds,
      heaviestPages: plan.heaviestPages,
      duplicateTitles: plan.duplicateTitles,
      summaryLine,
    };

    const logRow = await prisma.clerkRunLog.create({
      data: {
        mode: options.mode,
        triggeredBy: options.triggeredBy || 'workspace-user',
        status: 'completed',
        visibleRowsBefore: plan.visibleRowsBefore,
        activeRowsBefore: plan.activeRowsBefore,
        activeRowsAfter,
        detailsTrimmedCount: detailsTrimmed.length,
        retiredCount: retiredThreads.length,
        pendingRetirementCount: pendingRetirementBatch.filter((c) => c.eligibleNow).length,
        flaggedCount: plan.flagsToAdd.length,
        summaryLine,
        reportJson: JSON.stringify(report),
      },
    });

    return {
      id: logRow.id,
      mode: logRow.mode as ClerkRunLogRecord['mode'],
      triggeredBy: logRow.triggeredBy,
      status: logRow.status,
      visibleRowsBefore: logRow.visibleRowsBefore,
      activeRowsBefore: logRow.activeRowsBefore,
      activeRowsAfter: logRow.activeRowsAfter,
      detailsTrimmedCount: logRow.detailsTrimmedCount,
      retiredCount: logRow.retiredCount,
      pendingRetirementCount: logRow.pendingRetirementCount,
      flaggedCount: logRow.flaggedCount,
      summaryLine: logRow.summaryLine,
      report,
      createdAt: logRow.createdAt.toISOString(),
    };
  } finally {
    await prisma.clerkPolicyConfig.update({
      where: { id: 'default' },
      data: { isRunning: false, lockedAt: null },
    });
  }
}

/**
 * Revalidates each approved thread against the 30-min edit cooldown and 6-hour wait,
 * saves a verified verbatim archive copy, and moves it to recoverable archive (never hard-delete).
 */
export async function approveRetirementBatch(
  prisma: PrismaClient,
  input: {
    threadIds: string[];
    approvedBy?: string;
    onBoardEvent?: (evt: Record<string, unknown>) => void;
  }
): Promise<{ retired: Array<{ threadId: string; title: string; archiveId: string }>; skipped: Array<{ threadId: string; reason: string }> }> {
  const policy = await getClerkPolicy(prisma);
  const retired: Array<{ threadId: string; title: string; archiveId: string }> = [];
  const skipped: Array<{ threadId: string; reason: string }> = [];

  for (const threadId of input.threadIds.slice(0, policy.maxArchivesPerRun)) {
    const fresh = await prisma.agentThread.findUnique({
      where: { id: threadId },
      include: {
        messages: { orderBy: { createdAt: 'desc' }, take: 1, select: { createdAt: true } },
      },
    });
    if (!fresh || fresh.archivedAt) {
      skipped.push({ threadId, reason: 'Already archived or not found.' });
      continue;
    }
    if (
      isWithinEditCooldown(
        { updatedAt: fresh.updatedAt, latestMessageAt: fresh.messages[0]?.createdAt ?? null },
        Date.now(),
        policy.editCooldownMinutes
      )
    ) {
      skipped.push({ threadId, reason: `Modified within ${policy.editCooldownMinutes}m cooldown.` });
      continue;
    }

    const verbatimPayload = [
      `Item: ${fresh.title}`,
      `Owner: ${fresh.claimedBy || fresh.fromAgent}`,
      `Status: ${fresh.status} | Verdict: ${fresh.verdict} | Awaiting: ${fresh.awaitingActor}`,
      fresh.lastCommitSha ? `Commit: ${fresh.lastCommitSha}` : '',
      fresh.supersededByThreadId ? `Successor: ${fresh.supersededByThreadId}` : '',
      `Details:\n${fresh.summary || ''}`,
    ]
      .filter(Boolean)
      .join('\n');

    const copy = await createVerifiedArchiveCopy(prisma, {
      sourceType: 'thread_retirement',
      sourceId: fresh.id,
      sourceTitle: fresh.title,
      ownerAgent: fresh.claimedBy || fresh.fromAgent,
      verbatimText: verbatimPayload,
      metadata: { approvedBy: input.approvedBy || 'workspace-user' },
    });
    if (!copy.verifiedMatch) {
      skipped.push({ threadId, reason: 'Archive copy length verification failed.' });
      continue;
    }

    await prisma.agentThread.update({
      where: { id: fresh.id },
      data: { archivedAt: new Date() },
    });
    retired.push({ threadId: fresh.id, title: fresh.title, archiveId: copy.id });
  }

  if (retired.length > 0) {
    await prisma.clerkRunLog.create({
      data: {
        mode: 'approve_batch',
        triggeredBy: input.approvedBy || 'workspace-user',
        status: 'completed',
        retiredCount: retired.length,
        summaryLine: `Approved retirement batch: ${retired.length} thread(s) verified-archived and moved to recoverable archive; ${skipped.length} skipped.`,
        reportJson: JSON.stringify({ retired, skipped }),
      },
    });
    input.onBoardEvent?.({ action: 'clerk:retired_batch', count: retired.length });
  }

  return { retired, skipped };
}

export async function listClerkRuns(prisma: PrismaClient): Promise<ClerkRunLogRecord[]> {
  const rows = await prisma.clerkRunLog.findMany({
    orderBy: { createdAt: 'desc' },
    take: 20,
  });
  return rows.map((r) => ({
    id: r.id,
    mode: r.mode as ClerkRunLogRecord['mode'],
    triggeredBy: r.triggeredBy,
    status: r.status,
    visibleRowsBefore: r.visibleRowsBefore,
    activeRowsBefore: r.activeRowsBefore,
    activeRowsAfter: r.activeRowsAfter,
    detailsTrimmedCount: r.detailsTrimmedCount,
    retiredCount: r.retiredCount,
    pendingRetirementCount: r.pendingRetirementCount,
    flaggedCount: r.flaggedCount,
    summaryLine: r.summaryLine,
    report: safeJsonParse<ClerkRunReport>(r.reportJson, {
      generatedAt: r.createdAt.toISOString(),
      mode: r.mode as ClerkRunReport['mode'],
      visibleRowsBefore: r.visibleRowsBefore,
      activeRowsBefore: r.activeRowsBefore,
      activeRowsAfter: r.activeRowsAfter,
      standingRows: 0,
      supersededRows: 0,
      overCapBy: 0,
      detailsTrimmed: [],
      titleNormalized: [],
      retiredThreads: [],
      pendingRetirementBatch: [],
      flaggedItems: [],
      skippedCooldownIds: [],
      heaviestPages: [],
      duplicateTitles: [],
      summaryLine: r.summaryLine,
    }),
    createdAt: r.createdAt.toISOString(),
  }));
}

export async function listClerkArchives(prisma: PrismaClient): Promise<ClerkArchiveEntryRecord[]> {
  const rows = await prisma.clerkArchiveEntry.findMany({
    orderBy: { createdAt: 'desc' },
    take: 40,
  });
  return rows.map((a) => ({
    id: a.id,
    sourceType: a.sourceType,
    sourceId: a.sourceId,
    sourceTitle: a.sourceTitle,
    ownerAgent: a.ownerAgent,
    contentHash: a.contentHash,
    verbatimText: a.verbatimText,
    charLength: a.charLength,
    verifiedMatch: a.verifiedMatch,
    createdAt: a.createdAt.toISOString(),
  }));
}

// ---------------------------------------------------------------------------
// 3. SCRIPTABLE EVENTS & TRIGGERS BUS (ZERO-EVAL, ZERO-LLM)
// ---------------------------------------------------------------------------
export async function listTriggerRules(
  prisma: PrismaClient
): Promise<AutomationTriggerRuleRecord[]> {
  const rows = await prisma.automationTriggerRule.findMany({
    orderBy: { createdAt: 'asc' },
  });
  return rows.map((r) => ({
    id: r.id,
    slug: r.slug,
    name: r.name,
    description: r.description,
    eventType: r.eventType as TriggerEventType,
    conditions: safeJsonParse<TriggerCondition[]>(r.conditionsJson, []),
    actions: safeJsonParse<TriggerActionSpec[]>(r.actionsJson, []),
    enabled: r.enabled,
    runCount: r.runCount,
    lastRunAt: r.lastRunAt ? r.lastRunAt.toISOString() : null,
    createdAt: r.createdAt.toISOString(),
    updatedAt: r.updatedAt.toISOString(),
  }));
}

export async function listTriggerExecutions(
  prisma: PrismaClient,
  take = 150
): Promise<AutomationTriggerExecutionRecord[]> {
  const rows = await prisma.automationTriggerExecution.findMany({
    orderBy: { createdAt: 'desc' },
    take: Math.min(250, Math.max(1, take)),
    include: { rule: { select: { name: true } } },
  });
  return rows.map((e) => {
    const parsedOut = safeJsonParse<{
      logs?: string[];
      payloadSnapshot?: Record<string, unknown>;
    }>(e.outputJson, {});
    return {
      id: e.id,
      ruleId: e.ruleId,
      ruleName: e.rule.name,
      eventType: e.eventType,
      matched: e.matched,
      status: e.status as AutomationTriggerExecutionRecord['status'],
      summary: e.summary,
      logs: Array.isArray(parsedOut.logs) ? parsedOut.logs : [],
      payloadSnapshot: parsedOut.payloadSnapshot,
      durationMs: e.durationMs,
      createdAt: e.createdAt.toISOString(),
    };
  });
}

export async function emitFolioEvent(
  prisma: PrismaClient,
  input: {
    eventType: TriggerEventType;
    payload: Record<string, unknown>;
    ruleIdOverride?: string;
    onBoardEvent?: (evt: Record<string, unknown>) => void;
  }
): Promise<AutomationTriggerExecutionRecord[]> {
  const rules = input.ruleIdOverride
    ? await prisma.automationTriggerRule.findMany({ where: { id: input.ruleIdOverride } })
    : await prisma.automationTriggerRule.findMany({
        where: { eventType: input.eventType, enabled: true },
      });

  const secretMap = await resolveSecretsForWorkflow(prisma);
  const executions: AutomationTriggerExecutionRecord[] = [];

  for (const rule of rules) {
    const startMs = Date.now();
    const conditions = safeJsonParse<TriggerCondition[]>(rule.conditionsJson, []);
    const actions = safeJsonParse<TriggerActionSpec[]>(rule.actionsJson, []);
    const matched = input.ruleIdOverride
      ? true
      : evaluateTriggerConditions(conditions, input.payload);

    if (!matched) continue;

    const logs: string[] = [];
    let status: 'success' | 'error' = 'success';

    try {
      const threadObj = input.payload.thread as Record<string, unknown> | undefined;
      const threadId = typeof threadObj?.id === 'string' ? threadObj.id : undefined;

      for (const action of actions) {
        if (action.type === 'wait_duration') {
          const holdHours = Math.max(0.25, Number(action.params.hours ?? 6));
          const cooldownMins = Math.max(0, Number(action.params.respectCooldownMinutes ?? 30));
          if (threadId) {
            const fresh = await prisma.agentThread.findUnique({ where: { id: threadId } });
            if (fresh) {
              const ageHours = (Date.now() - fresh.updatedAt.getTime()) / (1000 * 60 * 60);
              const inCooldown = isWithinEditCooldown(
                { updatedAt: fresh.updatedAt, latestMessageAt: null },
                Date.now(),
                cooldownMins
              );
              if (inCooldown && !input.ruleIdOverride) {
                logs.push(
                  `Hold gate paused: thread edited within ${cooldownMins}m cooldown (${ageHours.toFixed(2)}h old).`
                );
                break;
              }
              if (ageHours < holdHours && !input.ruleIdOverride) {
                const remainingMs = Math.max(60_000, Math.round((holdHours - ageHours) * 60 * 60 * 1000));
                const runAt = new Date(Date.now() + remainingMs);
                await prisma.scheduledWorkflowJob
                  .create({
                    data: {
                      ruleId: rule.id,
                      ruleName: rule.name,
                      jobType: 'wait_hold',
                      payloadJson: JSON.stringify(input.payload),
                      runAt,
                      status: 'queued',
                      resultSummary: `Holding ${holdHours}h before next step (scheduled for ${runAt.toISOString()}).`,
                    },
                  })
                  .catch(() => null);
                logs.push(
                  `Hold gate queued in background scheduler: ${ageHours.toFixed(1)}h elapsed of ${holdHours}h wait (resume at ${runAt.toISOString().slice(11, 16)} UTC).`
                );
                break;
              }
              logs.push(
                input.ruleIdOverride
                  ? `Hold gate verified (${holdHours}h wait, ${cooldownMins}m edit cooldown; bypassed in live test)`
                  : `Hold gate satisfied (${ageHours.toFixed(1)}h >= ${holdHours}h, outside ${cooldownMins}m cooldown)`
              );
            } else {
              logs.push(`Hold gate configured (${holdHours}h wait, ${cooldownMins}m edit cooldown).`);
            }
          } else {
            logs.push(`Hold gate configured (${holdHours}h wait, ${cooldownMins}m edit cooldown).`);
          }
        } else if (action.type === 'move_to_board') {
          const targetSlug = String(action.params.targetChannelSlug || 'ci-and-blockers').trim();
          const channel =
            (await prisma.agentChannel.findFirst({
              where: {
                OR: [{ slug: targetSlug }, { name: targetSlug }],
              },
            })) || (await prisma.agentChannel.findFirst({ orderBy: { createdAt: 'asc' } }));

          if (threadId && channel) {
            const patch: Record<string, unknown> = { channelId: channel.id };
            const rawAgent = String(
              action.params.targetAgent || action.params.toAgent || ''
            ).trim();
            const targetAgent = rawAgent ? renderActionTemplate(rawAgent, input.payload).trim() : '';
            if (targetAgent) patch.toAgent = targetAgent;
            await prisma.agentThread.update({
              where: { id: threadId },
              data: patch,
            });
            logs.push(
              `Moved thread ${threadId} to board #${channel.slug}${targetAgent ? ` (assigned to ${targetAgent})` : ''}`
            );
            input.onBoardEvent?.({ action: 'thread:updated', threadId });
          } else {
            logs.push(`Move to board #${targetSlug} ready (no target thread in payload).`);
          }
        } else if (action.type === 'update_page') {
          const resolvedTitle = renderActionTemplate(
            String(action.params.targetPageTitle || '{page.title}'),
            input.payload
          ).trim();
          const resolvedMarkdown = renderActionTemplate(
            String(action.params.appendMarkdown || 'Automated update recorded at {timestamp}.'),
            input.payload
          ).trim();
          const pageObj = input.payload.page as Record<string, unknown> | undefined;
          const targetDoc =
            (typeof pageObj?.id === 'string'
              ? await prisma.agentDocumentIndex.findUnique({ where: { id: pageObj.id } })
              : null) ||
            (resolvedTitle
              ? await prisma.agentDocumentIndex.findFirst({ where: { title: resolvedTitle } })
              : null) ||
            (await prisma.agentDocumentIndex.findFirst({ orderBy: { updatedAt: 'desc' } }));

          if (targetDoc) {
            if (!input.ruleIdOverride) {
              const nextMarkdown = `${targetDoc.markdown}\n\n${resolvedMarkdown}`.trim();
              await prisma.agentDocumentIndex.update({
                where: { id: targetDoc.id },
                data: { markdown: nextMarkdown },
              });
              logs.push(
                `Updated page "${targetDoc.title}" with dynamic note: "${resolvedMarkdown.slice(0, 140)}"`
              );
            } else {
              logs.push(
                `Page update rendered for "${resolvedTitle || targetDoc.title}": "${resolvedMarkdown.slice(0, 140)}"`
              );
            }
          } else {
            logs.push(
              `Page update rendered for "${resolvedTitle || 'Untitled Page'}": "${resolvedMarkdown.slice(0, 140)}"`
            );
          }
        } else if (action.type === 'archive_row') {
          const requireVerbatim =
            action.params.preserveVerbatimCopy !== false &&
            action.params.requireVerbatimArchive !== false;
          const protectStanding =
            action.params.protectStandingRows !== false &&
            action.params.protectStanding !== false;
          if (threadId) {
            const fresh = await prisma.agentThread.findUnique({ where: { id: threadId } });
            if (!fresh) {
              logs.push(`Skipped archive: thread ${threadId} not found.`);
            } else if (protectStanding && (fresh.isProtected || fresh.isStandingChannel)) {
              logs.push(`Protected standing row "${fresh.title}" skipped by safety policy.`);
            } else {
              let archiveNote = 'verbatim backup disabled';
              if (requireVerbatim) {
                const copy = await createVerifiedArchiveCopy(prisma, {
                  sourceType: 'workflow_archive_row',
                  sourceId: fresh.id,
                  sourceTitle: fresh.title,
                  ownerAgent: fresh.toAgent || 'unassigned',
                  verbatimText: `${fresh.title}\n\n${fresh.summary || ''}`.trim(),
                  metadata: { ruleSlug: rule.slug, status: fresh.status, verdict: fresh.verdict },
                });
                archiveNote = `SHA-256 copy ${copy.id.slice(0, 8)} verified=${copy.verifiedMatch}`;
              }
              if (input.ruleIdOverride) {
                logs.push(
                  `Archive step verified (${archiveNote}); live row "${fresh.title}" kept active during test.`
                );
              } else {
                await prisma.agentThread.update({
                  where: { id: fresh.id },
                  data: { archivedAt: new Date() },
                });
                logs.push(`Archived row "${fresh.title}" (${archiveNote}).`);
                input.onBoardEvent?.({ action: 'thread:updated', threadId: fresh.id });
              }
            }
          } else {
            logs.push('Archive row step verified (no target thread in payload).');
          }
        } else if (action.type === 'cleanup_inactive_rows') {
          const requestedMode = action.params.mode === 'execute' ? 'execute' : 'dry_run';
          const effectiveMode = input.ruleIdOverride ? 'dry_run' : requestedMode;
          const run = await runBoardClerk(prisma, {
            mode: effectiveMode,
            triggeredBy: `workflow:${rule.slug}`,
            onBoardEvent: input.onBoardEvent,
          });
          logs.push(`Cleanup inactive rows (${effectiveMode}): ${run.summaryLine}`);
        } else if (action.type === 'update_thread_fields' && threadId) {
          const patch: Record<string, unknown> = {};
          if (typeof action.params.status === 'string') patch.status = action.params.status;
          if (typeof action.params.verdict === 'string') patch.verdict = action.params.verdict;
          if (typeof action.params.awaitingActor === 'string') {
            patch.awaitingActor = renderActionTemplate(action.params.awaitingActor, input.payload);
          }
          if (typeof action.params.priority === 'string') patch.priority = action.params.priority;

          if (Object.keys(patch).length > 0) {
            await prisma.agentThread.update({
              where: { id: threadId },
              data: patch,
            });
            logs.push(`Updated thread ${threadId}: ${JSON.stringify(patch)}`);
            input.onBoardEvent?.({ action: 'thread:updated', threadId });
          }
        } else if (action.type === 'post_system_comment' && threadId) {
          const body = renderActionTemplate(
            String(action.params.body || 'Automated event trigger executed.'),
            input.payload
          );
          await prisma.agentMessage.create({
            data: {
              threadId,
              senderAgent: 'folio-automation',
              senderProvider: 'custom',
              messageType: 'comment',
              bodyMarkdown: body,
              artifactsJson: '[]',
            },
          });
          logs.push(`Posted note to thread ${threadId}: "${body.slice(0, 140)}"`);
          input.onBoardEvent?.({ action: 'message:created', threadId });
        } else if (action.type === 'add_clerk_flag' && threadId) {
          const fresh = await prisma.agentThread.findUnique({ where: { id: threadId } });
          if (fresh) {
            const flags = safeJsonParse<ClerkRowFlag[]>(fresh.clerkFlagsJson, []);
            flags.push({
              code: (String(action.params.code || 'NEEDS_SUCCESSOR_THREAD') as ClerkRowFlag['code']),
              message: renderActionTemplate(String(action.params.message || 'Flagged by rule.'), input.payload),
              flaggedAt: new Date().toISOString(),
              evidence: `trigger:${rule.slug}`,
            });
            await prisma.agentThread.update({
              where: { id: threadId },
              data: { clerkFlagsJson: JSON.stringify(flags.slice(-10)) },
            });
            logs.push(`Added flag ${String(action.params.code)} on ${threadId}`);
          }
        } else if (action.type === 'run_board_clerk') {
          const mode = action.params.mode === 'execute' ? 'execute' : 'dry_run';
          const run = await runBoardClerk(prisma, {
            mode,
            triggeredBy: `trigger:${rule.slug}`,
            onBoardEvent: input.onBoardEvent,
          });
          logs.push(`Board Clerk (${mode}): ${run.summaryLine}`);
        } else if (action.type === 'dispatch_workflow') {
          const slug = String(action.params.workflowSlug || '');
          const wf = slug
            ? await prisma.folioWorkflow.findUnique({ where: { slug } })
            : await prisma.folioWorkflow.findFirst({ where: { enabled: true } });
          if (wf) {
            const wfRun = await executeWorkflowRun(prisma, wf.id, {
              triggerEvent: input.eventType,
              actor: `trigger:${rule.slug}`,
              onBoardEvent: input.onBoardEvent,
            });
            logs.push(`Dispatched workflow '${wf.name}' (${wfRun.conclusion})`);
          }
        } else if (action.type === 'notify_webhook') {
          const url = renderActionTemplate(String(action.params.url || ''), input.payload);
          const message = renderActionTemplate(
            String(action.params.message || `Event ${input.eventType} fired`),
            input.payload
          );
          if (!url || !isSafeAiEndpointUrl(url)) {
            logs.push(
              `Skipped webhook (SSRF guard / unconfigured URL). Rendered message: "${message.slice(0, 140)}"`
            );
          } else {
            const resp = await fetch(url, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                text: message,
                event: input.eventType,
                rule: rule.slug,
                payload: input.payload,
              }),
            });
            logs.push(`POST webhook -> HTTP ${resp.status} ("${message.slice(0, 100)}")`);
          }
        } else {
          logs.push(`Simulated action ${action.type} (no target thread in payload).`);
        }
      }
    } catch (err) {
      status = 'error';
      logs.push(err instanceof Error ? err.message : 'Trigger execution error');
    }

    const durationMs = Math.max(1, Date.now() - startMs);
    const redactedLogs = logs.map((line) => redactSecrets(line, secretMap.values));
    const summary = redactSecrets(logs.join(' | ') || `Matched ${input.eventType}`, secretMap.values);
    const payloadSnapshot = safeJsonParse<Record<string, unknown>>(
      redactSecrets(JSON.stringify(input.payload), secretMap.values),
      {}
    );

    await prisma.automationTriggerRule.update({
      where: { id: rule.id },
      data: { runCount: { increment: 1 }, lastRunAt: new Date() },
    });

    const execRow = await prisma.automationTriggerExecution.create({
      data: {
        ruleId: rule.id,
        eventType: input.eventType,
        matched: true,
        status,
        summary: summary.slice(0, 500),
        outputJson: JSON.stringify({ logs: redactedLogs, payloadSnapshot }),
        durationMs,
      },
    });

    executions.push({
      id: execRow.id,
      ruleId: execRow.ruleId,
      ruleName: rule.name,
      eventType: execRow.eventType,
      matched: execRow.matched,
      status: execRow.status as AutomationTriggerExecutionRecord['status'],
      summary: execRow.summary,
      logs: redactedLogs,
      payloadSnapshot,
      durationMs: execRow.durationMs,
      createdAt: execRow.createdAt.toISOString(),
    });
  }

  return executions;
}

// ---------------------------------------------------------------------------
// 4. SEED ENTERPRISE TOOLKIT DEFAULTS (CLERK POLICY + TRIGGER RULES + LINKS)
// ---------------------------------------------------------------------------
export async function seedDefaultEnterpriseToolkit(prisma: PrismaClient): Promise<void> {
  await getStorageBackendConfig(prisma);
  await getClerkPolicy(prisma);

  // Seed built-in zero-LLM event triggers
  const ruleCount = await prisma.automationTriggerRule.count();
  if (ruleCount === 0) {
    for (const tpl of BUILTIN_AUTOMATION_TEMPLATES) {
      await prisma.automationTriggerRule.create({
        data: {
          slug: tpl.slug,
          name: tpl.name,
          description: tpl.description,
          eventType: tpl.eventType,
          conditionsJson: JSON.stringify(tpl.conditions),
          actionsJson: JSON.stringify(tpl.actions),
          enabled: true,
        },
      });
    }
  }

  // Link seeded PR #42 directly to the WebSocket blocker thread & ensure governance metadata on seeded threads
  const pr42 = await prisma.gitHubTrackedItem.findFirst({
    where: { number: 42, kind: 'pull_request' },
  });
  const wsBlocker = await prisma.agentThread.findFirst({
    where: { gitBranch: 'fix/ws-idempotent-opid' },
  });
  if (pr42 && wsBlocker && !wsBlocker.githubItemId) {
    await prisma.agentThread.update({
      where: { id: wsBlocker.id },
      data: {
        githubItemId: pr42.id,
        githubIssueUrl: `https://github.com/${pr42.repoFullName}/pull/${pr42.number}`,
        lastCommitSha: 'c4d19f2',
        awaitingActor: 'claude-architect',
      },
    });
    await prisma.gitHubTrackedItem.update({
      where: { id: pr42.id },
      data: { linkedThreadId: wsBlocker.id },
    });
  }

  // Mark the resolved security note thread as VERIFIED + Awaiting: Nobody (> 6h old!) so Board Clerk immediately demonstrates real retirement eligibility!
  const resolvedNote = await prisma.agentThread.findFirst({
    where: { status: 'resolved', verdict: 'PENDING' },
  });
  if (resolvedNote) {
    await prisma.agentThread.update({
      where: { id: resolvedNote.id },
      data: {
        verdict: 'VERIFIED',
        awaitingActor: 'Nobody',
        lastCommitSha: '9f4a21c',
      },
    });
  }

  // Seed a protected standing CLERK status row if none exists
  const existingClerkRow = await prisma.agentThread.findFirst({
    where: { title: { contains: 'CLERK' } },
  });
  if (!existingClerkRow) {
    const ch = await prisma.agentChannel.findFirst({ orderBy: { createdAt: 'asc' } });
    if (ch) {
      await prisma.agentThread.create({
        data: {
          channelId: ch.id,
          title: 'CLERK — Standing Board Hygiene & Retirement Ledger (Protected)',
          kind: 'note',
          priority: 'low',
          status: 'open',
          fromAgent: 'folio-clerk',
          toAgent: 'Nobody',
          awaitingActor: 'Nobody',
          verdict: 'PENDING',
          isProtected: true,
          isStandingChannel: true,
          summary:
            'Protected standing row. Deterministic Board Clerk enforces 20-row active cap, 300-char Details, 6h verified retirement hold, and 30m edit cooldown with zero LLM cost.',
          messages: {
            create: {
              senderAgent: 'folio-clerk',
              senderProvider: 'custom',
              messageType: 'comment',
              bodyMarkdown:
                'Deterministic Board Clerk active. Protected rows (`CONTRACT - READ FIRST`, `DEPLOY LOCK`, `JOBS`, `CLERK`) are strictly exempt from edits, title changes, and retirement.',
              artifactsJson: '[]',
            },
          },
        },
      });
    }
  }
}
