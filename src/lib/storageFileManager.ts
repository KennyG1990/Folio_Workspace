import type {
  StorageFileAuditSummary,
  StorageManagedFileRecord,
  StorageManagedItemType,
  StorageManagedStatus,
} from '../types/notion';

export interface RawAttachmentRow {
  id: string;
  targetType: string; // thread | message | page
  targetId: string;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  sha256: string;
  category: string;
  uploadedBy: string;
  createdAt: Date | string;
}

export interface RawEncryptedRecordRow {
  id: string;
  entityType: string;
  entityId: string;
  ciphertext: string;
  deleted: boolean;
  updatedAt: Date | string;
}

export interface RawCrdtOpRow {
  seq: number;
  opId: string;
  entityType: string;
  entityId: string;
  ciphertext: string;
  createdAt: Date | string;
}

export interface StorageClassificationInput {
  attachments: RawAttachmentRow[];
  liveThreadIds: Iterable<string>;
  liveMessageIds: Iterable<string>;
  livePageIds: Iterable<string>; // Union of non-deleted EncryptedRecord(entityType='page') AND AgentDocumentIndex IDs
  encryptedRecords: RawEncryptedRecordRow[];
  staleCrdtOps?: RawCrdtOpRow[];
  largeThresholdBytes?: number;
}

export const DEFAULT_LARGE_FILE_THRESHOLD_BYTES = 32 * 1024; // 32 KB

function toIso(d: Date | string): string {
  return d instanceof Date ? d.toISOString() : new Date(d).toISOString();
}

export function formatStorageBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${Math.round(bytes)} B`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${kb >= 100 ? Math.round(kb) : kb.toFixed(1)} KB`;
  const mb = kb / 1024;
  if (mb < 1024) return `${mb.toFixed(2)} MB`;
  return `${(mb / 1024).toFixed(2)} GB`;
}

/**
 * Classifies attachments, encrypted tombstones, live encrypted vault records,
 * and stale CRDT deltas to identify orphaned, large, and duplicate storage objects.
 *
 * Safety guarantee:
 * - Page attachments whose targetId exists in EITHER non-deleted EncryptedRecord OR AgentDocumentIndex
 *   are NEVER marked orphaned (protects private E2EE pages excluded from agent index).
 * - Non-deleted EncryptedRecord items are strictly marked `prunable: false` with a protection reason.
 */
export function classifyStorageItems(
  input: StorageClassificationInput
): StorageManagedFileRecord[] {
  const threshold = Math.max(
    1024,
    input.largeThresholdBytes ?? DEFAULT_LARGE_FILE_THRESHOLD_BYTES
  );
  const threadSet = new Set(input.liveThreadIds);
  const messageSet = new Set(input.liveMessageIds);
  const pageSet = new Set(input.livePageIds);

  const items: StorageManagedFileRecord[] = [];

  // Track SHA-256 hashes (oldest attachment kept as canonical, newer copies flagged duplicate)
  const sortedAttachments = [...input.attachments].sort(
    (a, b) => Date.parse(toIso(a.createdAt)) - Date.parse(toIso(b.createdAt))
  );
  const seenHashes = new Map<string, string>();

  for (const att of sortedAttachments) {
    let isOrphaned = false;
    if (att.targetType === 'thread') {
      isOrphaned = !threadSet.has(att.targetId);
    } else if (att.targetType === 'message') {
      isOrphaned = !messageSet.has(att.targetId);
    } else if (att.targetType === 'page') {
      // Only flag orphaned when page is neither in live encrypted vault nor indexed pages
      isOrphaned = !pageSet.has(att.targetId);
    } else {
      isOrphaned = true;
    }

    const isLarge = att.sizeBytes >= threshold;
    const canonicalId = att.sha256 ? seenHashes.get(att.sha256) : undefined;
    const isDuplicate = Boolean(canonicalId && canonicalId !== att.id);
    if (att.sha256 && !canonicalId) {
      seenHashes.set(att.sha256, att.id);
    }

    const flags: Array<'orphaned' | 'large' | 'duplicate' | 'stale_tombstone'> = [];
    if (isOrphaned) flags.push('orphaned');
    if (isLarge) flags.push('large');
    if (isDuplicate) flags.push('duplicate');

    let status: StorageManagedStatus = 'active';
    let reason = `Linked to active ${att.targetType} (${att.targetId.slice(0, 14)})`;
    if (isOrphaned) {
      status = 'orphaned';
      reason = `Parent ${att.targetType} "${att.targetId}" no longer exists in workspace`;
    } else if (isDuplicate) {
      status = 'duplicate';
      reason = `Duplicate SHA-256 content already stored in attachment ${canonicalId?.slice(0, 12)}`;
    } else if (isLarge) {
      status = 'large';
      reason = `Exceeds ${formatStorageBytes(threshold)} large-file threshold`;
    }

    items.push({
      id: att.id,
      itemType: 'attachment',
      label: att.fileName,
      mimeType: att.mimeType,
      category: att.category,
      targetType: att.targetType,
      targetId: att.targetId,
      sizeBytes: att.sizeBytes,
      sha256: att.sha256 || null,
      status,
      flags,
      reason,
      prunable: true,
      protectedReason: null,
      uploadedBy: att.uploadedBy || null,
      createdAt: toIso(att.createdAt),
    });
  }

  // EncryptedRecord inspection: deleted tombstones are prunable; live pages/blobs are strictly protected
  for (const rec of input.encryptedRecords) {
    const sizeBytes = Buffer.byteLength(rec.ciphertext || '', 'utf8');
    const isLarge = sizeBytes >= threshold;
    if (rec.deleted) {
      const flags: Array<'orphaned' | 'large' | 'duplicate' | 'stale_tombstone'> = [
        'stale_tombstone',
      ];
      if (isLarge) flags.push('large');
      items.push({
        id: rec.id,
        itemType: 'encrypted_tombstone',
        label: `Deleted ${rec.entityType} (${rec.entityId})`,
        mimeType: 'application/x-folio-aes256gcm',
        category: 'encrypted_tombstone',
        targetType: rec.entityType,
        targetId: rec.entityId,
        sizeBytes,
        sha256: null,
        status: 'stale_tombstone',
        flags,
        reason: 'Soft-deleted encrypted vault tombstone safe to permanently purge',
        prunable: true,
        protectedReason: null,
        uploadedBy: 'e2ee-vault',
        createdAt: toIso(rec.updatedAt),
      });
    } else if (isLarge) {
      // Surface large active encrypted snapshots for visibility, but NEVER allow pruning live vault pages
      items.push({
        id: rec.id,
        itemType: 'encrypted_live',
        label: `Encrypted ${rec.entityType} (${rec.entityId})`,
        mimeType: 'application/x-folio-aes256gcm',
        category: 'encrypted_vault',
        targetType: rec.entityType,
        targetId: rec.entityId,
        sizeBytes,
        sha256: null,
        status: 'active',
        flags: ['large'],
        reason: `Active E2EE snapshot (${formatStorageBytes(sizeBytes)}) — protected from bulk pruning`,
        prunable: false,
        protectedReason: 'Live encrypted workspace record cannot be pruned from File Management; delete from Workspace Trash first.',
        uploadedBy: 'e2ee-vault',
        createdAt: toIso(rec.updatedAt),
      });
    }
  }

  // Optional stale CRDT operations (compacted deltas)
  for (const op of input.staleCrdtOps ?? []) {
    const sizeBytes = Buffer.byteLength(op.ciphertext || '', 'utf8');
    const flags: Array<'orphaned' | 'large' | 'duplicate' | 'stale_tombstone'> = [
      'stale_tombstone',
    ];
    if (sizeBytes >= threshold) flags.push('large');
    items.push({
      id: op.opId,
      itemType: 'crdt_delta',
      label: `CRDT delta #${op.seq} (${op.entityId})`,
      mimeType: 'application/x-folio-crdt-delta',
      category: 'crdt_delta',
      targetType: op.entityType,
      targetId: op.entityId,
      sizeBytes,
      sha256: null,
      status: 'stale_tombstone',
      flags,
      reason: 'Superseded encrypted CRDT log entry already merged into latest snapshot',
      prunable: true,
      protectedReason: null,
      uploadedBy: 'crdt-sync',
      createdAt: toIso(op.createdAt),
    });
  }

  // Sort: Orphaned first, then Tombstones, then Duplicates, then Large, then Active (largest first inside ties)
  const rank: Record<StorageManagedStatus, number> = {
    orphaned: 0,
    stale_tombstone: 1,
    duplicate: 2,
    large: 3,
    active: 4,
  };
  items.sort((a, b) => {
    const rd = rank[a.status] - rank[b.status];
    if (rd !== 0) return rd;
    return b.sizeBytes - a.sizeBytes;
  });

  return items;
}

export function computeStorageSummary(
  items: StorageManagedFileRecord[],
  largeThresholdBytes: number = DEFAULT_LARGE_FILE_THRESHOLD_BYTES
): StorageFileAuditSummary {
  let totalBytes = 0;
  let orphanedCount = 0;
  let orphanedBytes = 0;
  let largeCount = 0;
  let largeBytes = 0;
  let duplicateCount = 0;
  let duplicateBytes = 0;
  let tombstoneCount = 0;
  let tombstoneBytes = 0;
  let reclaimableCount = 0;
  let reclaimableBytes = 0;

  for (const item of items) {
    totalBytes += item.sizeBytes;
    if (item.flags.includes('orphaned')) {
      orphanedCount += 1;
      orphanedBytes += item.sizeBytes;
    }
    if (item.flags.includes('large')) {
      largeCount += 1;
      largeBytes += item.sizeBytes;
    }
    if (item.flags.includes('duplicate')) {
      duplicateCount += 1;
      duplicateBytes += item.sizeBytes;
    }
    if (item.flags.includes('stale_tombstone')) {
      tombstoneCount += 1;
      tombstoneBytes += item.sizeBytes;
    }
    if (
      item.prunable &&
      (item.flags.includes('orphaned') ||
        item.flags.includes('duplicate') ||
        item.flags.includes('stale_tombstone') ||
        item.flags.includes('large'))
    ) {
      reclaimableCount += 1;
      reclaimableBytes += item.sizeBytes;
    }
  }

  return {
    totalItems: items.length,
    totalBytes,
    orphanedCount,
    orphanedBytes,
    largeCount,
    largeBytes,
    duplicateCount,
    duplicateBytes,
    tombstoneCount,
    tombstoneBytes,
    reclaimableCount,
    reclaimableBytes,
    largeThresholdBytes,
  };
}

export interface PruneSelectionValidation {
  attachmentIds: string[];
  encryptedTombstoneIds: string[];
  crdtDeltaOpIds: string[];
  rejected: Array<{ id: string; reason: string }>;
  estimatedBytesReclaimed: number;
}

/**
 * Defense-in-depth validator before executing permanent pruning in SQLite.
 * Strictly blocks pruning live non-deleted EncryptedRecord workspace pages.
 */
export function validatePruneSelection(
  requested: Array<{ id: string; itemType: StorageManagedItemType }>,
  inventory: StorageManagedFileRecord[]
): PruneSelectionValidation {
  const byKey = new Map<string, StorageManagedFileRecord>();
  for (const item of inventory) {
    byKey.set(`${item.itemType}:${item.id}`, item);
  }

  const attachmentIds: string[] = [];
  const encryptedTombstoneIds: string[] = [];
  const crdtDeltaOpIds: string[] = [];
  const rejected: Array<{ id: string; reason: string }> = [];
  let estimatedBytesReclaimed = 0;

  const seen = new Set<string>();
  for (const req of requested) {
    const key = `${req.itemType}:${req.id}`;
    if (seen.has(key)) continue;
    seen.add(key);

    if (req.itemType === 'encrypted_live') {
      rejected.push({
        id: req.id,
        reason: 'Live encrypted workspace records are protected and cannot be pruned directly.',
      });
      continue;
    }

    const found = byKey.get(key);
    if (!found) {
      rejected.push({ id: req.id, reason: 'Item no longer exists in storage inventory.' });
      continue;
    }
    if (!found.prunable) {
      rejected.push({
        id: req.id,
        reason: found.protectedReason || 'Item is protected from pruning.',
      });
      continue;
    }

    estimatedBytesReclaimed += found.sizeBytes;
    if (found.itemType === 'attachment') {
      attachmentIds.push(found.id);
    } else if (found.itemType === 'encrypted_tombstone') {
      encryptedTombstoneIds.push(found.id);
    } else if (found.itemType === 'crdt_delta') {
      crdtDeltaOpIds.push(found.id);
    }
  }

  return {
    attachmentIds,
    encryptedTombstoneIds,
    crdtDeltaOpIds,
    rejected,
    estimatedBytesReclaimed,
  };
}
