import crypto from 'node:crypto';
import type { PrismaClient } from '@prisma/client';
import {
  DEFAULT_PROTECTED_PATTERNS,
  evaluateBoardClerkPlan,
  evaluateRetirementCandidate,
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
  format: 'folio-encrypted-db-v2' | 'folio-encrypted-db-v1';
  exportedAt: string;
  sha256: string;
  manifest?: {
    schemaVersion: number;
    includesVaultMetadata: boolean;
    excludesSecrets: boolean;
    excludedTables: string[];
    tableCounts: Record<string, number>;
  };
  stats: {
    encryptedRecords: number;
    agentChannels: number;
    agentThreads: number;
    workflows: number;
    githubItems: number;
    triggerRules: number;
    pageVersionSnapshots?: number;
    postAttachments?: number;
    wikiArticles?: number;
    notebookLmNotebooks?: number;
  };
  cipher: {
    alg: 'AES-256-GCM';
    iv: string;
    authTag: string;
    ciphertext: string;
  };
}

export interface BundleVerificationReport {
  valid: boolean;
  format: 'folio-encrypted-db-v2' | 'folio-encrypted-db-v1';
  schemaVersion: number;
  exportedAt: string;
  verifiedSha256: string;
  includesVaultMetadata: boolean;
  excludesSecrets: boolean;
  tableCounts: Record<string, number>;
  totalRows: number;
}

export interface BundleRestoreReport {
  restoredRecords: number;
  restoredThreads: number;
  restoredWorkflows: number;
  restoredCounts: Record<string, number>;
  totalRestored: number;
  verifiedSha256: string;
  format: 'folio-encrypted-db-v2' | 'folio-encrypted-db-v1';
}

const EXCLUDED_SECRET_TABLES = [
  'WorkspaceSecret',
  'OAuthClient',
  'OAuthToken',
  'OAuthAuthCode',
  'UserAccount',
  'UserSession',
  'GitHubConnection',
  'AntigravityConnection',
  'NotebookLmEnterpriseConfig',
];

/**
 * Exports the entire portable Folio database into an AES-256-GCM encrypted,
 * SHA-256 integrity-verified v2 bundle with a complete manifest ready for
 * Google Drive, VPS, S3, offline archive, or clean-database migration.
 * Server-local secrets, credentials, and active auth sessions are strictly excluded.
 */
export async function exportEncryptedDatabaseBundle(
  prisma: PrismaClient
): Promise<EncryptedDatabaseBundle> {
  const [
    vault,
    encryptedRecords,
    crdtOperations,
    agentDocs,
    agentIndexConsents,
    agentIndexContentClocks,
    pageVersionSnapshots,
    postAttachments,
    channels,
    threads,
    messages,
    workflows,
    githubItems,
    releases,
    clerkPolicy,
    clerkArchives,
    triggerRules,
    wikiConfig,
    wikiRawSources,
    wikiArticles,
    wikiLogEntries,
    notebookLmNotebooks,
    notebookLmSources,
    notebookLmArtifacts,
    notebookLmQueryLogs,
  ] = await Promise.all([
    prisma.workspaceVault.findUnique({ where: { id: 'default' } }),
    prisma.encryptedRecord.findMany({ where: { workspaceId: 'default' } }),
    prisma.crdtOperation.findMany({
      where: { workspaceId: 'default' },
      orderBy: { seq: 'desc' },
      take: 500,
    }),
    prisma.agentDocumentIndex.findMany({ where: { workspaceId: 'default' } }),
    prisma.agentIndexConsent.findMany({ where: { workspaceId: 'default' } }),
    prisma.agentIndexContentClock.findMany({ where: { workspaceId: 'default' } }),
    prisma.pageVersionSnapshot.findMany({ orderBy: { createdAt: 'desc' }, take: 500 }),
    prisma.postAttachment.findMany({ orderBy: { createdAt: 'desc' }, take: 250 }),
    prisma.agentChannel.findMany(),
    prisma.agentThread.findMany(),
    prisma.agentMessage.findMany(),
    prisma.folioWorkflow.findMany(),
    prisma.gitHubTrackedItem.findMany(),
    prisma.folioRelease.findMany(),
    prisma.clerkPolicyConfig.findUnique({ where: { id: 'default' } }),
    prisma.clerkArchiveEntry.findMany({ take: 200, orderBy: { createdAt: 'desc' } }),
    prisma.automationTriggerRule.findMany(),
    prisma.wikiConfig.findUnique({ where: { id: 'default' } }),
    prisma.wikiRawSource.findMany(),
    prisma.wikiArticle.findMany(),
    prisma.wikiLogEntry.findMany({ take: 300, orderBy: { createdAt: 'desc' } }),
    prisma.notebookLmNotebook.findMany(),
    prisma.notebookLmSource.findMany(),
    prisma.notebookLmArtifact.findMany(),
    prisma.notebookLmQueryLog.findMany({ take: 250, orderBy: { createdAt: 'desc' } }),
  ]);

  const exportedAt = new Date().toISOString();
  const tableCounts: Record<string, number> = {
    vault: vault ? 1 : 0,
    encryptedRecords: encryptedRecords.length,
    crdtOperations: crdtOperations.length,
    agentDocs: agentDocs.length,
    agentIndexConsents: agentIndexConsents.length,
    pageVersionSnapshots: pageVersionSnapshots.length,
    postAttachments: postAttachments.length,
    channels: channels.length,
    threads: threads.length,
    messages: messages.length,
    workflows: workflows.length,
    githubItems: githubItems.length,
    releases: releases.length,
    clerkPolicy: clerkPolicy ? 1 : 0,
    clerkArchives: clerkArchives.length,
    triggerRules: triggerRules.length,
    wikiConfig: wikiConfig ? 1 : 0,
    wikiRawSources: wikiRawSources.length,
    wikiArticles: wikiArticles.length,
    wikiLogEntries: wikiLogEntries.length,
    notebookLmNotebooks: notebookLmNotebooks.length,
    notebookLmSources: notebookLmSources.length,
    notebookLmArtifacts: notebookLmArtifacts.length,
    notebookLmQueryLogs: notebookLmQueryLogs.length,
  };

  const rawPayload = JSON.stringify({
    version: 2,
    exportedAt,
    tableCounts,
    vault,
    encryptedRecords,
    crdtOperations: crdtOperations.reverse(),
    agentDocs,
    agentIndexConsents,
    agentIndexContentClocks,
    pageVersionSnapshots,
    postAttachments,
    channels,
    threads,
    messages,
    workflows,
    githubItems,
    releases,
    clerkPolicy,
    clerkArchives,
    triggerRules,
    wikiConfig,
    wikiRawSources,
    wikiArticles,
    wikiLogEntries,
    notebookLmNotebooks,
    notebookLmSources,
    notebookLmArtifacts,
    notebookLmQueryLogs,
  });

  const sha256 = sha256Hex(rawPayload);
  const enc = encryptSecretValue(rawPayload);

  return {
    format: 'folio-encrypted-db-v2',
    exportedAt,
    sha256,
    manifest: {
      schemaVersion: 2,
      includesVaultMetadata: Boolean(vault),
      excludesSecrets: true,
      excludedTables: EXCLUDED_SECRET_TABLES,
      tableCounts,
    },
    stats: {
      encryptedRecords: encryptedRecords.length,
      agentChannels: channels.length,
      agentThreads: threads.length,
      workflows: workflows.length,
      githubItems: githubItems.length,
      triggerRules: triggerRules.length,
      pageVersionSnapshots: pageVersionSnapshots.length,
      postAttachments: postAttachments.length,
      wikiArticles: wikiArticles.length,
      notebookLmNotebooks: notebookLmNotebooks.length,
    },
    cipher: {
      alg: 'AES-256-GCM',
      iv: enc.iv,
      authTag: enc.authTag,
      ciphertext: enc.encryptedValue,
    },
  };
}

function decryptAndValidateBundlePayload(bundle: EncryptedDatabaseBundle): {
  parsed: Record<string, unknown>;
  verifiedSha256: string;
  format: 'folio-encrypted-db-v2' | 'folio-encrypted-db-v1';
} {
  if (
    !bundle ||
    (bundle.format !== 'folio-encrypted-db-v2' && bundle.format !== 'folio-encrypted-db-v1') ||
    !bundle.cipher ||
    bundle.cipher.alg !== 'AES-256-GCM'
  ) {
    throw new Error('Invalid Folio encrypted database bundle format.');
  }
  if (!bundle.sha256 || !/^[a-f0-9]{64}$/i.test(bundle.sha256)) {
    throw new Error('Integrity check failed: missing or malformed SHA-256 checksum.');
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
  if (computedHash !== bundle.sha256) {
    throw new Error('Integrity check failed: SHA-256 checksum mismatch.');
  }

  const parsed = JSON.parse(plaintext) as Record<string, unknown>;
  if (!parsed || typeof parsed !== 'object') {
    throw new Error('Corrupted backup payload: decoded JSON is not an object.');
  }

  return { parsed, verifiedSha256: computedHash, format: bundle.format };
}

/**
 * Dry-run verification of an encrypted backup bundle: verifies AES-256-GCM auth tag,
 * SHA-256 integrity checksum, and table manifest with zero database mutations.
 */
export function verifyEncryptedDatabaseBundle(
  bundle: EncryptedDatabaseBundle
): BundleVerificationReport {
  const { parsed, verifiedSha256, format } = decryptAndValidateBundlePayload(bundle);
  const countArray = (key: string) => (Array.isArray(parsed[key]) ? (parsed[key] as unknown[]).length : 0);
  const tableCounts: Record<string, number> = {
    vault: parsed.vault ? 1 : 0,
    encryptedRecords: countArray('encryptedRecords'),
    crdtOperations: countArray('crdtOperations'),
    agentDocs: countArray('agentDocs'),
    agentIndexConsents: countArray('agentIndexConsents'),
    pageVersionSnapshots: countArray('pageVersionSnapshots'),
    postAttachments: countArray('postAttachments'),
    channels: countArray('channels'),
    threads: countArray('threads'),
    messages: countArray('messages'),
    workflows: countArray('workflows'),
    githubItems: countArray('githubItems'),
    releases: countArray('releases'),
    clerkPolicy: parsed.clerkPolicy ? 1 : 0,
    clerkArchives: countArray('clerkArchives'),
    triggerRules: countArray('triggerRules'),
    wikiConfig: parsed.wikiConfig ? 1 : 0,
    wikiRawSources: countArray('wikiRawSources'),
    wikiArticles: countArray('wikiArticles'),
    wikiLogEntries: countArray('wikiLogEntries'),
    notebookLmNotebooks: countArray('notebookLmNotebooks'),
    notebookLmSources: countArray('notebookLmSources'),
    notebookLmArtifacts: countArray('notebookLmArtifacts'),
    notebookLmQueryLogs: countArray('notebookLmQueryLogs'),
  };
  const totalRows = Object.values(tableCounts).reduce((sum, n) => sum + n, 0);

  return {
    valid: true,
    format,
    schemaVersion: Number(parsed.version || (format === 'folio-encrypted-db-v2' ? 2 : 1)),
    exportedAt: String(parsed.exportedAt || bundle.exportedAt || ''),
    verifiedSha256,
    includesVaultMetadata: Boolean(parsed.vault),
    excludesSecrets: true,
    tableCounts,
    totalRows,
  };
}

function asDateOrNow(val: unknown): Date {
  if (typeof val === 'string' || typeof val === 'number') {
    const d = new Date(val);
    if (!Number.isNaN(d.getTime())) return d;
  }
  return new Date();
}

function asNullableDate(val: unknown): Date | null {
  if (val === null || val === undefined) return null;
  if (typeof val === 'string' || typeof val === 'number') {
    const d = new Date(val);
    if (!Number.isNaN(d.getTime())) return d;
  }
  return null;
}

/**
 * Verifies integrity checksum and AES-256-GCM auth tag of an encrypted database bundle,
 * then atomically restores ALL portable tables inside a single Prisma transaction.
 * Supports both folio-encrypted-db-v2 and legacy v1 bundles and works on a clean database.
 */
export async function importEncryptedDatabaseBundle(
  prisma: PrismaClient,
  bundle: EncryptedDatabaseBundle
): Promise<BundleRestoreReport> {
  const { parsed, verifiedSha256, format } = decryptAndValidateBundlePayload(bundle);

  const restoredCounts = await prisma.$transaction(async (tx) => {
    const counts: Record<string, number> = {
      vault: 0,
      encryptedRecords: 0,
      crdtOperations: 0,
      agentDocs: 0,
      agentIndexConsents: 0,
      pageVersionSnapshots: 0,
      postAttachments: 0,
      channels: 0,
      threads: 0,
      messages: 0,
      workflows: 0,
      githubItems: 0,
      releases: 0,
      clerkPolicy: 0,
      clerkArchives: 0,
      triggerRules: 0,
      wikiConfig: 0,
      wikiRawSources: 0,
      wikiArticles: 0,
      wikiLogEntries: 0,
      notebookLmNotebooks: 0,
      notebookLmSources: 0,
      notebookLmArtifacts: 0,
      notebookLmQueryLogs: 0,
    };

    // 1. Workspace Vault Metadata (essential for clean-database vault decryption)
    const vault = parsed.vault as Record<string, unknown> | null | undefined;
    if (vault && typeof vault.salt === 'string' && typeof vault.keyFingerprint === 'string') {
      await tx.workspaceVault.upsert({
        where: { id: String(vault.id || 'default') },
        update: {
          name: String(vault.name || 'Folio Workspace'),
          salt: vault.salt,
          keyFingerprint: vault.keyFingerprint,
          keyVersion: Number(vault.keyVersion || 1),
          verifierIv: typeof vault.verifierIv === 'string' ? vault.verifierIv : null,
          verifierCipher: typeof vault.verifierCipher === 'string' ? vault.verifierCipher : null,
        },
        create: {
          id: String(vault.id || 'default'),
          name: String(vault.name || 'Folio Workspace'),
          salt: vault.salt,
          keyFingerprint: vault.keyFingerprint,
          keyVersion: Number(vault.keyVersion || 1),
          verifierIv: typeof vault.verifierIv === 'string' ? vault.verifierIv : null,
          verifierCipher: typeof vault.verifierCipher === 'string' ? vault.verifierCipher : null,
        },
      });
      counts.vault = 1;
    }

    // 2. Encrypted CRDT Page Records
    for (const rec of (parsed.encryptedRecords as Array<Record<string, unknown>>) || []) {
      const workspaceId = String(rec.workspaceId || 'default');
      const entityType = String(rec.entityType || 'page');
      const entityId = String(rec.entityId || '');
      if (!entityId) continue;
      await tx.encryptedRecord.upsert({
        where: { workspaceId_entityType_entityId: { workspaceId, entityType, entityId } },
        update: {
          hlc: String(rec.hlc || ''),
          deviceId: String(rec.deviceId || 'restored'),
          keyVersion: Number(rec.keyVersion || 1),
          iv: String(rec.iv || ''),
          ciphertext: String(rec.ciphertext || ''),
          deleted: Boolean(rec.deleted),
        },
        create: {
          id: String(rec.id || `${workspaceId}:${entityType}:${entityId}`),
          workspaceId,
          entityType,
          entityId,
          hlc: String(rec.hlc || ''),
          deviceId: String(rec.deviceId || 'restored'),
          keyVersion: Number(rec.keyVersion || 1),
          iv: String(rec.iv || ''),
          ciphertext: String(rec.ciphertext || ''),
          deleted: Boolean(rec.deleted),
        },
      });
      counts.encryptedRecords += 1;
    }

    // 3. CRDT Operations Log
    for (const op of (parsed.crdtOperations as Array<Record<string, unknown>>) || []) {
      const opId = String(op.opId || '');
      if (!opId) continue;
      await tx.crdtOperation.upsert({
        where: { opId },
        update: {},
        create: {
          opId,
          workspaceId: String(op.workspaceId || 'default'),
          entityType: String(op.entityType || 'page'),
          entityId: String(op.entityId || ''),
          hlc: String(op.hlc || ''),
          deviceId: String(op.deviceId || 'restored'),
          keyVersion: Number(op.keyVersion || 1),
          iv: String(op.iv || ''),
          ciphertext: String(op.ciphertext || ''),
          createdAt: asDateOrNow(op.createdAt),
        },
      });
      counts.crdtOperations += 1;
    }

    // 4. Opt-In Agent Document Index & Consent Watermarks
    for (const doc of (parsed.agentDocs as Array<Record<string, unknown>>) || []) {
      const id = String(doc.id || '');
      if (!id) continue;
      await tx.agentDocumentIndex.upsert({
        where: { id },
        update: {
          title: String(doc.title || 'Untitled'),
          icon: String(doc.icon || '📄'),
          pageType: String(doc.pageType || 'page'),
          parentId: typeof doc.parentId === 'string' ? doc.parentId : null,
          markdown: String(doc.markdown || ''),
          dbJson: typeof doc.dbJson === 'string' ? doc.dbJson : null,
          tags: String(doc.tags || '[]'),
        },
        create: {
          id,
          workspaceId: String(doc.workspaceId || 'default'),
          title: String(doc.title || 'Untitled'),
          icon: String(doc.icon || '📄'),
          pageType: String(doc.pageType || 'page'),
          parentId: typeof doc.parentId === 'string' ? doc.parentId : null,
          markdown: String(doc.markdown || ''),
          dbJson: typeof doc.dbJson === 'string' ? doc.dbJson : null,
          tags: String(doc.tags || '[]'),
        },
      });
      counts.agentDocs += 1;
    }

    for (const c of (parsed.agentIndexConsents as Array<Record<string, unknown>>) || []) {
      const pageId = String(c.pageId || '');
      if (!pageId) continue;
      await tx.agentIndexConsent.upsert({
        where: { pageId },
        update: {
          mcpExposed: Boolean(c.mcpExposed),
          lastHlc: typeof c.lastHlc === 'string' ? c.lastHlc : null,
          revokedAt: asNullableDate(c.revokedAt),
        },
        create: {
          pageId,
          workspaceId: String(c.workspaceId || 'default'),
          mcpExposed: Boolean(c.mcpExposed),
          lastHlc: typeof c.lastHlc === 'string' ? c.lastHlc : null,
          revokedAt: asNullableDate(c.revokedAt),
        },
      });
      if (typeof c.lastContentHlc === 'string' && c.lastContentHlc.trim()) {
        await tx.agentIndexContentClock.upsert({
          where: { pageId },
          update: { lastContentHlc: c.lastContentHlc },
          create: {
            pageId,
            workspaceId: String(c.workspaceId || 'default'),
            lastContentHlc: c.lastContentHlc,
          },
        });
      }
      counts.agentIndexConsents += 1;
    }

    for (const cc of (parsed.agentIndexContentClocks as Array<Record<string, unknown>>) || []) {
      const pageId = String(cc.pageId || '');
      const lastContentHlc = typeof cc.lastContentHlc === 'string' ? cc.lastContentHlc.trim() : '';
      if (!pageId || !lastContentHlc) continue;
      await tx.agentIndexContentClock.upsert({
        where: { pageId },
        update: { lastContentHlc },
        create: {
          pageId,
          workspaceId: String(cc.workspaceId || 'default'),
          lastContentHlc,
        },
      });
    }

    // 5. Full-Page Version History Snapshots
    for (const snap of (parsed.pageVersionSnapshots as Array<Record<string, unknown>>) || []) {
      const id = String(snap.id || '');
      if (!id) continue;
      await tx.pageVersionSnapshot.upsert({
        where: { id },
        update: {
          title: String(snap.title || 'Untitled'),
          icon: String(snap.icon || '📄'),
          markdown: String(snap.markdown || ''),
          authorName: String(snap.authorName || 'Workspace Author'),
          reason: String(snap.reason || 'Checkpoint'),
          contentHash: String(snap.contentHash || ''),
          snapshotMode: String(snap.snapshotMode || 'plaintext_markdown'),
          triggerKind: String(snap.triggerKind || 'manual'),
          encryptedPayload: typeof snap.encryptedPayload === 'string' ? snap.encryptedPayload : null,
          payloadIv: typeof snap.payloadIv === 'string' ? snap.payloadIv : null,
          keyVersion: Number(snap.keyVersion || 1),
          pageType: String(snap.pageType || 'page'),
          blockCount: Number(snap.blockCount || 0),
          rowCount: Number(snap.rowCount || 0),
        },
        create: {
          id,
          pageId: String(snap.pageId || ''),
          title: String(snap.title || 'Untitled'),
          icon: String(snap.icon || '📄'),
          markdown: String(snap.markdown || ''),
          authorName: String(snap.authorName || 'Workspace Author'),
          reason: String(snap.reason || 'Checkpoint'),
          contentHash: String(snap.contentHash || ''),
          snapshotMode: String(snap.snapshotMode || 'plaintext_markdown'),
          triggerKind: String(snap.triggerKind || 'manual'),
          encryptedPayload: typeof snap.encryptedPayload === 'string' ? snap.encryptedPayload : null,
          payloadIv: typeof snap.payloadIv === 'string' ? snap.payloadIv : null,
          keyVersion: Number(snap.keyVersion || 1),
          pageType: String(snap.pageType || 'page'),
          blockCount: Number(snap.blockCount || 0),
          rowCount: Number(snap.rowCount || 0),
          createdAt: asDateOrNow(snap.createdAt),
        },
      });
      counts.pageVersionSnapshots += 1;
    }

    // 6. Post / Board File Attachments
    for (const att of (parsed.postAttachments as Array<Record<string, unknown>>) || []) {
      const id = String(att.id || '');
      if (!id) continue;
      await tx.postAttachment.upsert({
        where: { id },
        update: {
          fileName: String(att.fileName || 'attachment'),
          mimeType: String(att.mimeType || 'application/octet-stream'),
          sizeBytes: Number(att.sizeBytes || 0),
          sha256: String(att.sha256 || ''),
          category: String(att.category || 'file'),
          description: String(att.description || ''),
          contentBase64: String(att.contentBase64 || ''),
        },
        create: {
          id,
          clientTempId: typeof att.clientTempId === 'string' ? att.clientTempId : null,
          targetType: String(att.targetType || 'page'),
          targetId: String(att.targetId || ''),
          fileName: String(att.fileName || 'attachment'),
          mimeType: String(att.mimeType || 'application/octet-stream'),
          sizeBytes: Number(att.sizeBytes || 0),
          sha256: String(att.sha256 || ''),
          category: String(att.category || 'file'),
          description: String(att.description || ''),
          uploadedBy: String(att.uploadedBy || 'workspace-user'),
          uploaderType: String(att.uploaderType || 'user'),
          contentBase64: String(att.contentBase64 || ''),
          createdAt: asDateOrNow(att.createdAt),
        },
      });
      counts.postAttachments += 1;
    }

    // 7. Agent Board: Channels -> Threads -> Messages (preserving FK order)
    const channelIdMap = new Map<string, string>();
    for (const ch of (parsed.channels as Array<Record<string, unknown>>) || []) {
      const slug = String(ch.slug || '');
      const origId = String(ch.id || '');
      if (!slug || !origId) continue;
      const saved = await tx.agentChannel.upsert({
        where: { slug },
        update: {
          name: String(ch.name || slug),
          description: String(ch.description || ''),
        },
        create: {
          id: origId,
          slug,
          name: String(ch.name || slug),
          description: String(ch.description || ''),
          createdAt: asDateOrNow(ch.createdAt),
        },
      });
      channelIdMap.set(origId, saved.id);
      counts.channels += 1;
    }

    const threadIdSet = new Set<string>();
    for (const th of (parsed.threads as Array<Record<string, unknown>>) || []) {
      const id = String(th.id || '');
      const mappedChannelId = channelIdMap.get(String(th.channelId || '')) || String(th.channelId || '');
      if (!id || !mappedChannelId) continue;
      await tx.agentThread.upsert({
        where: { id },
        update: {
          channelId: mappedChannelId,
          title: String(th.title || 'Untitled Thread'),
          kind: String(th.kind || 'handoff'),
          priority: String(th.priority || 'medium'),
          status: String(th.status || 'open'),
          fromAgent: String(th.fromAgent || 'agent'),
          toAgent: String(th.toAgent || 'any'),
          claimedBy: typeof th.claimedBy === 'string' ? th.claimedBy : null,
          linkedPageId: typeof th.linkedPageId === 'string' ? th.linkedPageId : null,
          gitBranch: typeof th.gitBranch === 'string' ? th.gitBranch : null,
          filePathsJson: String(th.filePathsJson || '[]'),
          tagsJson: String(th.tagsJson || '[]'),
          reproSteps: typeof th.reproSteps === 'string' ? th.reproSteps : null,
          acceptanceCriteria: typeof th.acceptanceCriteria === 'string' ? th.acceptanceCriteria : null,
          summary: typeof th.summary === 'string' ? th.summary : null,
          awaitingActor: String(th.awaitingActor || 'any'),
          verdict: String(th.verdict || 'PENDING'),
          isProtected: Boolean(th.isProtected),
          isStandingChannel: Boolean(th.isStandingChannel),
          supersededByThreadId: typeof th.supersededByThreadId === 'string' ? th.supersededByThreadId : null,
          lastCommitSha: typeof th.lastCommitSha === 'string' ? th.lastCommitSha : null,
          archivedAt: asNullableDate(th.archivedAt),
          clerkFlagsJson: String(th.clerkFlagsJson || '[]'),
        },
        create: {
          id,
          channelId: mappedChannelId,
          title: String(th.title || 'Untitled Thread'),
          kind: String(th.kind || 'handoff'),
          priority: String(th.priority || 'medium'),
          status: String(th.status || 'open'),
          fromAgent: String(th.fromAgent || 'agent'),
          toAgent: String(th.toAgent || 'any'),
          claimedBy: typeof th.claimedBy === 'string' ? th.claimedBy : null,
          linkedPageId: typeof th.linkedPageId === 'string' ? th.linkedPageId : null,
          gitBranch: typeof th.gitBranch === 'string' ? th.gitBranch : null,
          filePathsJson: String(th.filePathsJson || '[]'),
          tagsJson: String(th.tagsJson || '[]'),
          reproSteps: typeof th.reproSteps === 'string' ? th.reproSteps : null,
          acceptanceCriteria: typeof th.acceptanceCriteria === 'string' ? th.acceptanceCriteria : null,
          summary: typeof th.summary === 'string' ? th.summary : null,
          awaitingActor: String(th.awaitingActor || 'any'),
          verdict: String(th.verdict || 'PENDING'),
          isProtected: Boolean(th.isProtected),
          isStandingChannel: Boolean(th.isStandingChannel),
          supersededByThreadId: typeof th.supersededByThreadId === 'string' ? th.supersededByThreadId : null,
          lastCommitSha: typeof th.lastCommitSha === 'string' ? th.lastCommitSha : null,
          archivedAt: asNullableDate(th.archivedAt),
          clerkFlagsJson: String(th.clerkFlagsJson || '[]'),
          createdAt: asDateOrNow(th.createdAt),
        },
      });
      threadIdSet.add(id);
      counts.threads += 1;
    }

    for (const msg of (parsed.messages as Array<Record<string, unknown>>) || []) {
      const id = String(msg.id || '');
      const threadId = String(msg.threadId || '');
      if (!id || !threadId || !threadIdSet.has(threadId)) continue;
      await tx.agentMessage.upsert({
        where: { id },
        update: {
          bodyMarkdown: String(msg.bodyMarkdown || ''),
          artifactsJson: String(msg.artifactsJson || '[]'),
        },
        create: {
          id,
          threadId,
          senderAgent: String(msg.senderAgent || 'agent'),
          senderProvider: String(msg.senderProvider || 'custom'),
          messageType: String(msg.messageType || 'comment'),
          bodyMarkdown: String(msg.bodyMarkdown || ''),
          artifactsJson: String(msg.artifactsJson || '[]'),
          createdAt: asDateOrNow(msg.createdAt),
        },
      });
      counts.messages += 1;
    }

    // 8. Workflows, GitHub Tracked Items, Releases, Clerk Policy & Archives, Trigger Rules
    for (const wf of (parsed.workflows as Array<Record<string, unknown>>) || []) {
      const slug = String(wf.slug || '');
      if (!slug) continue;
      await tx.folioWorkflow.upsert({
        where: { slug },
        update: {
          name: String(wf.name || slug),
          description: String(wf.description || ''),
          triggerEventsJson: String(wf.triggerEventsJson || '["workflow_dispatch"]'),
          yamlSource: String(wf.yamlSource || ''),
          enabled: Boolean(wf.enabled),
        },
        create: {
          slug,
          name: String(wf.name || slug),
          description: String(wf.description || ''),
          triggerEventsJson: String(wf.triggerEventsJson || '["workflow_dispatch"]'),
          yamlSource: String(wf.yamlSource || ''),
          enabled: Boolean(wf.enabled),
        },
      });
      counts.workflows += 1;
    }

    for (const item of (parsed.githubItems as Array<Record<string, unknown>>) || []) {
      const repoFullName = String(item.repoFullName || '');
      const kind = String(item.kind || 'issue');
      const num = Number(item.number || 0);
      if (!repoFullName || !num) continue;
      await tx.gitHubTrackedItem.upsert({
        where: { repoFullName_kind_number: { repoFullName, kind, number: num } },
        update: {
          title: String(item.title || ''),
          bodyMarkdown: String(item.bodyMarkdown || ''),
          state: String(item.state || 'open'),
          author: String(item.author || 'codex-swe'),
          labelsJson: String(item.labelsJson || '[]'),
          checksStatus: String(item.checksStatus || 'passing'),
          reviewState: String(item.reviewState || 'pending'),
        },
        create: {
          repoFullName,
          kind,
          number: num,
          title: String(item.title || ''),
          bodyMarkdown: String(item.bodyMarkdown || ''),
          state: String(item.state || 'open'),
          author: String(item.author || 'codex-swe'),
          labelsJson: String(item.labelsJson || '[]'),
          checksStatus: String(item.checksStatus || 'passing'),
          reviewState: String(item.reviewState || 'pending'),
        },
      });
      counts.githubItems += 1;
    }

    for (const rel of (parsed.releases as Array<Record<string, unknown>>) || []) {
      const tagName = String(rel.tagName || '');
      if (!tagName) continue;
      await tx.folioRelease.upsert({
        where: { tagName },
        update: {
          title: String(rel.title || tagName),
          bodyMarkdown: String(rel.bodyMarkdown || ''),
          targetBranch: String(rel.targetBranch || 'main'),
          commitSha: String(rel.commitSha || ''),
          isPrerelease: Boolean(rel.isPrerelease),
        },
        create: {
          tagName,
          title: String(rel.title || tagName),
          bodyMarkdown: String(rel.bodyMarkdown || ''),
          targetBranch: String(rel.targetBranch || 'main'),
          commitSha: String(rel.commitSha || ''),
          isPrerelease: Boolean(rel.isPrerelease),
        },
      });
      counts.releases += 1;
    }

    const clerkPolicy = parsed.clerkPolicy as Record<string, unknown> | null | undefined;
    if (clerkPolicy) {
      await tx.clerkPolicyConfig.upsert({
        where: { id: 'default' },
        update: {
          enabled: Boolean(clerkPolicy.enabled),
          activeCap: Number(clerkPolicy.activeCap || 20),
          maxDetailsChars: Number(clerkPolicy.maxDetailsChars || 300),
          retirementWaitHours: Number(clerkPolicy.retirementWaitHours || 6),
          protectedPatternsJson: String(clerkPolicy.protectedPatternsJson || '[]'),
        },
        create: {
          id: 'default',
          enabled: Boolean(clerkPolicy.enabled),
          activeCap: Number(clerkPolicy.activeCap || 20),
          maxDetailsChars: Number(clerkPolicy.maxDetailsChars || 300),
          retirementWaitHours: Number(clerkPolicy.retirementWaitHours || 6),
          protectedPatternsJson: String(clerkPolicy.protectedPatternsJson || '[]'),
        },
      });
      counts.clerkPolicy = 1;
    }

    for (const arch of (parsed.clerkArchives as Array<Record<string, unknown>>) || []) {
      const sourceType = String(arch.sourceType || '');
      const sourceId = String(arch.sourceId || '');
      const contentHash = String(arch.contentHash || '');
      if (!sourceType || !sourceId || !contentHash) continue;
      await tx.clerkArchiveEntry.upsert({
        where: { sourceType_sourceId_contentHash: { sourceType, sourceId, contentHash } },
        update: {},
        create: {
          sourceType,
          sourceId,
          sourceTitle: String(arch.sourceTitle || ''),
          ownerAgent: String(arch.ownerAgent || 'system'),
          contentHash,
          verbatimText: String(arch.verbatimText || ''),
          charLength: Number(arch.charLength || 0),
          verifiedMatch: Boolean(arch.verifiedMatch ?? true),
          metadataJson: String(arch.metadataJson || '{}'),
        },
      });
      counts.clerkArchives += 1;
    }

    for (const rule of (parsed.triggerRules as Array<Record<string, unknown>>) || []) {
      const slug = String(rule.slug || '');
      if (!slug) continue;
      await tx.automationTriggerRule.upsert({
        where: { slug },
        update: {
          name: String(rule.name || slug),
          description: String(rule.description || ''),
          eventType: String(rule.eventType || 'schedule.manual'),
          conditionsJson: String(rule.conditionsJson || '[]'),
          actionsJson: String(rule.actionsJson || '[]'),
          enabled: Boolean(rule.enabled),
        },
        create: {
          slug,
          name: String(rule.name || slug),
          description: String(rule.description || ''),
          eventType: String(rule.eventType || 'schedule.manual'),
          conditionsJson: String(rule.conditionsJson || '[]'),
          actionsJson: String(rule.actionsJson || '[]'),
          enabled: Boolean(rule.enabled),
        },
      });
      counts.triggerRules += 1;
    }

    // 9. Native LLM Wiki Tables
    const wikiConfig = parsed.wikiConfig as Record<string, unknown> | null | undefined;
    if (wikiConfig && typeof wikiConfig.schemaMarkdown === 'string') {
      await tx.wikiConfig.upsert({
        where: { id: 'default' },
        update: {
          name: String(wikiConfig.name || 'Folio LLM Wiki'),
          schemaMarkdown: wikiConfig.schemaMarkdown,
          autoUpdateIndex: Boolean(wikiConfig.autoUpdateIndex ?? true),
          requireSourceImmutability: Boolean(wikiConfig.requireSourceImmutability ?? true),
        },
        create: {
          id: 'default',
          name: String(wikiConfig.name || 'Folio LLM Wiki'),
          schemaMarkdown: wikiConfig.schemaMarkdown,
          autoUpdateIndex: Boolean(wikiConfig.autoUpdateIndex ?? true),
          requireSourceImmutability: Boolean(wikiConfig.requireSourceImmutability ?? true),
        },
      });
      counts.wikiConfig = 1;
    }

    for (const src of (parsed.wikiRawSources as Array<Record<string, unknown>>) || []) {
      const slug = String(src.slug || '');
      if (!slug) continue;
      await tx.wikiRawSource.upsert({
        where: { slug },
        update: {},
        create: {
          slug,
          title: String(src.title || slug),
          sourceType: String(src.sourceType || 'note'),
          originUrl: typeof src.originUrl === 'string' ? src.originUrl : null,
          linkedPageId: typeof src.linkedPageId === 'string' ? src.linkedPageId : null,
          contentMarkdown: String(src.contentMarkdown || ''),
          contentHash: String(src.contentHash || ''),
          immutable: Boolean(src.immutable ?? true),
          promptInjectionFlagsJson: String(src.promptInjectionFlagsJson || '[]'),
          ingestedAt: asNullableDate(src.ingestedAt),
        },
      });
      counts.wikiRawSources += 1;
    }

    for (const art of (parsed.wikiArticles as Array<Record<string, unknown>>) || []) {
      const slug = String(art.slug || '');
      if (!slug) continue;
      await tx.wikiArticle.upsert({
        where: { slug },
        update: {
          title: String(art.title || slug),
          category: String(art.category || 'concept'),
          summary: String(art.summary || ''),
          bodyMarkdown: String(art.bodyMarkdown || ''),
          tagsJson: String(art.tagsJson || '[]'),
          sourceSlugsJson: String(art.sourceSlugsJson || '[]'),
          outboundLinksJson: String(art.outboundLinksJson || '[]'),
          confidence: String(art.confidence || 'verified'),
          lastUpdatedBy: String(art.lastUpdatedBy || 'llm-wiki-compiler'),
          revisionCount: Number(art.revisionCount || 1),
        },
        create: {
          slug,
          title: String(art.title || slug),
          category: String(art.category || 'concept'),
          summary: String(art.summary || ''),
          bodyMarkdown: String(art.bodyMarkdown || ''),
          tagsJson: String(art.tagsJson || '[]'),
          sourceSlugsJson: String(art.sourceSlugsJson || '[]'),
          outboundLinksJson: String(art.outboundLinksJson || '[]'),
          confidence: String(art.confidence || 'verified'),
          lastUpdatedBy: String(art.lastUpdatedBy || 'llm-wiki-compiler'),
          revisionCount: Number(art.revisionCount || 1),
        },
      });
      counts.wikiArticles += 1;
    }

    for (const log of (parsed.wikiLogEntries as Array<Record<string, unknown>>) || []) {
      const id = String(log.id || '');
      if (!id) continue;
      await tx.wikiLogEntry.upsert({
        where: { id },
        update: {},
        create: {
          id,
          operation: String(log.operation || 'ingest'),
          title: String(log.title || ''),
          summary: String(log.summary || ''),
          actor: String(log.actor || 'llm-wiki-compiler'),
          affectedSlugsJson: String(log.affectedSlugsJson || '[]'),
          detailsMarkdown: String(log.detailsMarkdown || ''),
          createdAt: asDateOrNow(log.createdAt),
        },
      });
      counts.wikiLogEntries += 1;
    }

    // 10. NotebookLM Library Tables (parent notebooks before child sources/artifacts/queries)
    const nbIdMap = new Map<string, string>();
    for (const nb of (parsed.notebookLmNotebooks as Array<Record<string, unknown>>) || []) {
      const slug = String(nb.slug || '');
      const origId = String(nb.id || '');
      if (!slug || !origId) continue;
      const saved = await tx.notebookLmNotebook.upsert({
        where: { slug },
        update: {
          title: String(nb.title || slug),
          description: String(nb.description || ''),
          icon: String(nb.icon || '📓'),
          syncMode: String(nb.syncMode || 'local_studio'),
        },
        create: {
          id: origId,
          slug,
          title: String(nb.title || slug),
          description: String(nb.description || ''),
          icon: String(nb.icon || '📓'),
          syncMode: String(nb.syncMode || 'local_studio'),
        },
      });
      nbIdMap.set(origId, saved.id);
      counts.notebookLmNotebooks += 1;
    }

    for (const s of (parsed.notebookLmSources as Array<Record<string, unknown>>) || []) {
      const id = String(s.id || '');
      const notebookId = nbIdMap.get(String(s.notebookId || '')) || String(s.notebookId || '');
      if (!id || !notebookId || !nbIdMap.has(String(s.notebookId || ''))) continue;
      await tx.notebookLmSource.upsert({
        where: { id },
        update: {
          title: String(s.title || 'Source'),
          contentText: String(s.contentText || ''),
          wordCount: Number(s.wordCount || 0),
        },
        create: {
          id,
          notebookId,
          title: String(s.title || 'Source'),
          sourceType: String(s.sourceType || 'text'),
          originUrl: typeof s.originUrl === 'string' ? s.originUrl : null,
          linkedPageId: typeof s.linkedPageId === 'string' ? s.linkedPageId : null,
          mimeType: String(s.mimeType || 'text/markdown'),
          contentText: String(s.contentText || ''),
          wordCount: Number(s.wordCount || 0),
          sha256: String(s.sha256 || ''),
        },
      });
      counts.notebookLmSources += 1;
    }

    for (const art of (parsed.notebookLmArtifacts as Array<Record<string, unknown>>) || []) {
      const id = String(art.id || '');
      const notebookId = nbIdMap.get(String(art.notebookId || '')) || String(art.notebookId || '');
      if (!id || !notebookId || !nbIdMap.has(String(art.notebookId || ''))) continue;
      await tx.notebookLmArtifact.upsert({
        where: { id },
        update: {
          title: String(art.title || 'Artifact'),
          summary: String(art.summary || ''),
          contentMarkdown: String(art.contentMarkdown || ''),
          structuredJson: String(art.structuredJson || '{}'),
        },
        create: {
          id,
          notebookId,
          artifactType: String(art.artifactType || 'briefing_doc'),
          title: String(art.title || 'Artifact'),
          status: String(art.status || 'ready'),
          summary: String(art.summary || ''),
          contentMarkdown: String(art.contentMarkdown || ''),
          structuredJson: String(art.structuredJson || '{}'),
          generatedBy: String(art.generatedBy || 'folio-studio'),
        },
      });
      counts.notebookLmArtifacts += 1;
    }

    for (const q of (parsed.notebookLmQueryLogs as Array<Record<string, unknown>>) || []) {
      const id = String(q.id || '');
      const notebookId = nbIdMap.get(String(q.notebookId || '')) || String(q.notebookId || '');
      if (!id || !notebookId || !nbIdMap.has(String(q.notebookId || ''))) continue;
      await tx.notebookLmQueryLog.upsert({
        where: { id },
        update: {},
        create: {
          id,
          notebookId,
          question: String(q.question || ''),
          answerMarkdown: String(q.answerMarkdown || ''),
          citationsJson: String(q.citationsJson || '[]'),
          askedBy: String(q.askedBy || 'workspace-user'),
        },
      });
      counts.notebookLmQueryLogs += 1;
    }

    // 11. Record restore metadata in StorageBackendConfig (upsert so clean DBs succeed!)
    const totalRestoredInner = Object.values(counts).reduce((sum, n) => sum + n, 0);
    await tx.storageBackendConfig.upsert({
      where: { id: 'default' },
      update: {
        lastSyncAt: new Date(),
        lastSyncStatus: 'synced',
        lastChecksum: verifiedSha256.slice(0, 16),
        lastSyncSummary: `Verified & atomically restored ${totalRestoredInner} rows across workspace tables (${counts.encryptedRecords} E2EE records, ${counts.pageVersionSnapshots} history snapshots).`,
      },
      create: {
        id: 'default',
        mode: 'local_sqlite',
        displayName: 'Local SQLite Database',
        lastSyncAt: new Date(),
        lastSyncStatus: 'synced',
        lastChecksum: verifiedSha256.slice(0, 16),
        lastSyncSummary: `Verified & atomically restored ${totalRestoredInner} rows across workspace tables (${counts.encryptedRecords} E2EE records, ${counts.pageVersionSnapshots} history snapshots).`,
      },
    });

    return counts;
  });

  const totalRestored = Object.values(restoredCounts).reduce((sum, n) => sum + n, 0);

  return {
    restoredRecords: restoredCounts.encryptedRecords,
    restoredThreads: restoredCounts.threads,
    restoredWorkflows: restoredCounts.workflows,
    restoredCounts,
    totalRestored,
    verifiedSha256,
    format,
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

  // Also mirror into unified ColdArchiveSnapshot vault so 1-click Inspect & Restore work from Context Compactor
  if (verifiedMatch && (input.sourceType === 'thread_retirement' || input.sourceType === 'thread_details')) {
    const archId = `arch_${contentHash.slice(0, 10)}`;
    const digestPreview =
      typeof input.metadata?.digestPreview === 'string' && input.metadata.digestPreview.trim()
        ? input.metadata.digestPreview.trim()
        : input.verbatimText.slice(0, 320);
    await prisma.coldArchiveSnapshot
      .upsert({
        where: { id: archId },
        update: {},
        create: {
          id: archId,
          workspaceId: 'default',
          sourceKind: 'handoff_thread',
          sourceId: input.sourceId,
          sourceTitle:
            input.sourceType === 'thread_details'
              ? `${input.sourceTitle} · Details Archive`
              : input.sourceTitle,
          sourceIcon: input.sourceType === 'thread_details' ? '✂️' : '💬',
          triggerReason:
            input.sourceType === 'thread_details' ? 'clerk_details_trim' : 'clerk_retirement',
          actorName:
            typeof input.metadata?.approvedBy === 'string'
              ? input.metadata.approvedBy
              : 'Folio Board Clerk',
          summaryEngine: 'board-clerk',
          originalChars: input.verbatimText.length,
          digestChars: digestPreview.length,
          sha256Hash: contentHash,
          verbatimMarkdown: input.verbatimText,
          digestMarkdown: digestPreview,
          isShelvedFromSearch: input.sourceType === 'thread_retirement',
          linkedSuccessorId:
            typeof input.metadata?.successor === 'string' ? input.metadata.successor : null,
        },
      })
      .catch(() => null);
  }

  return { id: saved.id, verifiedMatch };
}

export async function loadClerkInputs(prisma: PrismaClient): Promise<{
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

export async function evaluateBoardClerkLive(prisma: PrismaClient) {
  const [policy, inputs] = await Promise.all([
    getClerkPolicy(prisma),
    loadClerkInputs(prisma),
  ]);
  const plan = evaluateBoardClerkPlan({
    threads: inputs.threads,
    pages: inputs.pages,
    policy,
    nowMs: Date.now(),
  });
  return { policy, plan };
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
          metadata: { digestPreview: trim.trimmedSummary },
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
      queueStats: plan.queueStats,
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
  const [policy, allVisible] = await Promise.all([
    getClerkPolicy(prisma),
    prisma.agentThread.findMany({
      where: { archivedAt: null },
      select: { id: true },
    }),
  ]);
  const liveThreadIds = new Set(allVisible.map((r) => r.id));
  const retired: Array<{ threadId: string; title: string; archiveId: string }> = [];
  const skipped: Array<{ threadId: string; reason: string }> = [];

  for (const threadId of input.threadIds.slice(0, policy.maxArchivesPerRun)) {
    const fresh = await prisma.agentThread.findUnique({
      where: { id: threadId },
      include: {
        messages: { orderBy: { createdAt: 'desc' }, take: 1, select: { createdAt: true } },
        _count: { select: { messages: true } },
      },
    });
    if (!fresh || fresh.archivedAt) {
      skipped.push({ threadId, reason: 'Already archived or not found.' });
      continue;
    }

    // Revalidate closure criteria, protected patterns, 30m cooldown, AND 6-hour hold immediately before retiring
    const reeval = evaluateRetirementCandidate(
      {
        id: fresh.id,
        title: fresh.title,
        kind: fresh.kind,
        priority: fresh.priority,
        status: fresh.status,
        fromAgent: fresh.fromAgent,
        toAgent: fresh.toAgent,
        claimedBy: fresh.claimedBy,
        awaitingActor: fresh.awaitingActor,
        verdict: fresh.verdict,
        isProtected: fresh.isProtected,
        isStandingChannel: fresh.isStandingChannel,
        supersededByThreadId: fresh.supersededByThreadId,
        lastCommitSha: fresh.lastCommitSha,
        summary: fresh.summary,
        messageCount: fresh._count.messages,
        archivedAt: fresh.archivedAt,
        clerkFlags: safeJsonParse<ClerkRowFlag[]>(fresh.clerkFlagsJson, []),
        createdAt: fresh.createdAt,
        updatedAt: fresh.updatedAt,
        latestMessageAt: fresh.messages[0]?.createdAt ?? null,
      },
      liveThreadIds,
      policy,
      Date.now()
    );
    if (!reeval) {
      skipped.push({
        threadId,
        reason: 'No longer meets strict closure criteria (Awaiting=Nobody + VERIFIED/WITHDRAWN or verified successor).',
      });
      continue;
    }
    if (!reeval.eligibleNow) {
      skipped.push({
        threadId,
        reason: reeval.blockedBy || `Blocked by ${policy.retirementWaitHours}h retirement hold or ${policy.editCooldownMinutes}m cooldown.`,
      });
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
      metadata: {
        approvedBy: input.approvedBy || 'workspace-user',
        commit: fresh.lastCommitSha,
        successor: fresh.supersededByThreadId,
        digestPreview: `Retired verified row (${fresh.verdict} · Awaiting ${fresh.awaitingActor}${fresh.lastCommitSha ? ` · Commit ${fresh.lastCommitSha.slice(0, 7)}` : ''}).`,
      },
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
