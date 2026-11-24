import type { NotionPage } from '../types/notion';
import { getOrderedBlocks, getOrderedRows } from './crdt';

export interface AutoSnapshotPolicyInput {
  lastSnapshotAt: number | null;
  lastContentHash: string | null;
  currentContentHash: string;
  now: number;
  minIntervalMs?: number;
}

export interface AutoSnapshotPolicyResult {
  shouldSave: boolean;
  reason: 'initial_snapshot' | 'interval_elapsed' | 'unchanged' | 'cooldown_active';
}

export interface PageStructuralSummary {
  pageType: 'page' | 'database';
  blockCount: number;
  rowCount: number;
  tagCount: number;
  canvasMode: 'document' | 'canvas';
  isReadOnly: boolean;
}

export interface PageMetadataDiffItem {
  field: string;
  before: string;
  after: string;
}

export interface BackupBundleManifest {
  format: 'folio-encrypted-db-v2' | 'folio-encrypted-db-v1';
  schemaVersion: number;
  exportedAt: string;
  sha256: string;
  includesVaultMetadata: boolean;
  excludesSecrets: boolean;
  tableCounts: Record<string, number>;
}

/**
 * Deterministic policy deciding whether an automatic full-page snapshot should be saved.
 * Guarantees deduplication when content hash is unchanged and enforces cooldown spacing.
 */
export function shouldTriggerAutoSnapshot(
  input: AutoSnapshotPolicyInput
): AutoSnapshotPolicyResult {
  const minIntervalMs = input.minIntervalMs ?? 60_000;

  if (input.lastContentHash && input.lastContentHash === input.currentContentHash) {
    return { shouldSave: false, reason: 'unchanged' };
  }

  if (input.lastSnapshotAt === null) {
    return { shouldSave: true, reason: 'initial_snapshot' };
  }

  if (input.now - input.lastSnapshotAt < minIntervalMs) {
    return { shouldSave: false, reason: 'cooldown_active' };
  }

  return { shouldSave: true, reason: 'interval_elapsed' };
}

/**
 * Extracts strictly non-sensitive structural counts for snapshot metadata
 * (safe to store alongside AES-256-GCM ciphertext without leaking private text).
 */
export function computePageSnapshotSummary(page: NotionPage): PageStructuralSummary {
  const blockCount = getOrderedBlocks(page).length;
  const rowCount = page.database ? getOrderedRows(page.database).length : 0;
  return {
    pageType: page.pageType,
    blockCount,
    rowCount,
    tagCount: (page.tags || []).length,
    canvasMode: page.canvasMode === 'canvas' ? 'canvas' : 'document',
    isReadOnly: Boolean(page.isReadOnly),
  };
}

/**
 * Computes structural metadata differences between a saved full-page snapshot
 * and the current page (title, tags, database rows, canvas mode, read-only lock).
 */
export function diffPageMetadata(
  snapshotPage: NotionPage,
  currentPage: NotionPage
): PageMetadataDiffItem[] {
  const diffs: PageMetadataDiffItem[] = [];

  if ((snapshotPage.title || '') !== (currentPage.title || '')) {
    diffs.push({
      field: 'Title',
      before: snapshotPage.title || 'Untitled',
      after: currentPage.title || 'Untitled',
    });
  }

  const snapTags = [...(snapshotPage.tags || [])].sort().join(', ');
  const currTags = [...(currentPage.tags || [])].sort().join(', ');
  if (snapTags !== currTags) {
    diffs.push({
      field: 'Tags',
      before: snapTags || '(none)',
      after: currTags || '(none)',
    });
  }

  const snapRows = snapshotPage.database ? getOrderedRows(snapshotPage.database).length : 0;
  const currRows = currentPage.database ? getOrderedRows(currentPage.database).length : 0;
  if (snapRows !== currRows) {
    diffs.push({
      field: 'Database rows',
      before: String(snapRows),
      after: String(currRows),
    });
  }

  const snapCols = snapshotPage.database ? snapshotPage.database.properties.length : 0;
  const currCols = currentPage.database ? currentPage.database.properties.length : 0;
  if (snapCols !== currCols) {
    diffs.push({
      field: 'Database properties',
      before: String(snapCols),
      after: String(currCols),
    });
  }

  const snapMode = snapshotPage.canvasMode === 'canvas' ? 'Spatial Canvas' : 'Document';
  const currMode = currentPage.canvasMode === 'canvas' ? 'Spatial Canvas' : 'Document';
  if (snapMode !== currMode) {
    diffs.push({
      field: 'View mode',
      before: snapMode,
      after: currMode,
    });
  }

  if (Boolean(snapshotPage.isReadOnly) !== Boolean(currentPage.isReadOnly)) {
    diffs.push({
      field: 'Read-only lock',
      before: snapshotPage.isReadOnly ? 'Locked' : 'Editable',
      after: currentPage.isReadOnly ? 'Locked' : 'Editable',
    });
  }

  return diffs;
}

/**
 * Validates the envelope structure of a portable Folio encrypted backup bundle
 * before decryption or any database mutation is attempted.
 */
export function validateBackupBundleEnvelope(raw: unknown): {
  valid: boolean;
  error?: string;
  format?: 'folio-encrypted-db-v2' | 'folio-encrypted-db-v1';
} {
  if (!raw || typeof raw !== 'object') {
    return { valid: false, error: 'Backup payload must be a JSON object.' };
  }
  const obj = raw as Record<string, unknown>;
  if (obj.format !== 'folio-encrypted-db-v2' && obj.format !== 'folio-encrypted-db-v1') {
    return {
      valid: false,
      error: `Unsupported backup format "${String(obj.format ?? 'unknown')}". Expected folio-encrypted-db-v2 or v1.`,
    };
  }
  if (typeof obj.sha256 !== 'string' || !/^[a-f0-9]{64}$/i.test(obj.sha256)) {
    return { valid: false, error: 'Backup bundle is missing a valid 64-character SHA-256 checksum.' };
  }
  const cipher = obj.cipher as Record<string, unknown> | undefined;
  if (
    !cipher ||
    typeof cipher !== 'object' ||
    cipher.alg !== 'AES-256-GCM' ||
    typeof cipher.iv !== 'string' ||
    typeof cipher.authTag !== 'string' ||
    typeof cipher.ciphertext !== 'string' ||
    !cipher.iv ||
    !cipher.authTag ||
    !cipher.ciphertext
  ) {
    return { valid: false, error: 'Backup bundle cipher envelope is incomplete or corrupted.' };
  }

  return { valid: true, format: obj.format };
}

/**
 * Computes a deterministic canonical fingerprint string for a NotionPage
 * (excluding volatile timestamps/HLC so identical edits deduplicate cleanly).
 */
export function canonicalPageSnapshotSource(page: NotionPage): string {
  const orderedBlocks = getOrderedBlocks(page).map((b) => ({
    id: b.id,
    type: b.type,
    content: b.content,
    checked: Boolean(b.checked),
    collapsed: Boolean(b.collapsed),
    language: b.language || '',
    icon: b.icon || '',
    toggleBody: b.toggleBody || '',
    imageUrl: b.imageUrl || '',
    indent: b.indent || 0,
    bgColor: b.bgColor || 'default',
    order: b.order,
    canvas: b.canvas || null,
  }));

  const dbCanonical = page.database
    ? {
        id: page.database.id,
        title: page.database.title,
        defaultView: page.database.defaultView,
        groupByPropertyId: page.database.groupByPropertyId,
        properties: page.database.properties,
        rows: getOrderedRows(page.database).map((r) => ({
          id: r.id,
          order: r.order,
          properties: r.properties,
          cover: r.cover || null,
          canvas: r.canvas || null,
        })),
        canvasConfig: page.database.canvasConfig || null,
        snapshots: page.database.snapshots || [],
      }
    : null;

  return JSON.stringify({
    title: page.title,
    icon: page.icon,
    cover: page.cover || null,
    pageType: page.pageType,
    canvasMode: page.canvasMode || 'document',
    canvasViewport: page.canvasViewport || null,
    canvasEdges: page.canvasEdges || [],
    isReadOnly: Boolean(page.isReadOnly),
    tags: page.tags || [],
    style: page.style,
    blocks: orderedBlocks,
    database: dbCanonical,
  });
}
