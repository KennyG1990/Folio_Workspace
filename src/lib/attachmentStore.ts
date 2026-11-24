import type {
  AttachmentCategory,
  AttachmentTargetType,
  PostAttachmentRecord,
} from '../types/notion';
import {
  bytesToBase64Pure,
  decodeBase64ToBytesPure,
  validateAttachmentInput,
} from './attachments';

/**
 * Offline-First File Attachment Store (IndexedDB primary + in-memory fallback)
 * Stores both pending offline uploads and locally cached server attachments
 * so users can attach, preview, and download files completely offline and
 * auto-sync them when connectivity resumes.
 */

const DB_NAME = 'folio_attachments_v1';
const DB_VERSION = 1;
const STORE_NAME = 'attachments';
const BROADCAST_CHANNEL = 'folio_attachments_sync_bus';

export interface LocalStoredAttachment extends PostAttachmentRecord {
  contentBase64: string;
}

const memoryFallback = new Map<string, LocalStoredAttachment>();
let dbPromise: Promise<IDBDatabase | null> | null = null;

function openAttachmentDb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') return Promise.resolve(null);
  if (!dbPromise) {
    dbPromise = new Promise((resolve) => {
      try {
        const req = indexedDB.open(DB_NAME, DB_VERSION);
        req.onupgradeneeded = () => {
          const db = req.result;
          if (!db.objectStoreNames.contains(STORE_NAME)) {
            const store = db.createObjectStore(STORE_NAME, { keyPath: 'id' });
            store.createIndex('by_target', ['targetType', 'targetId'], { unique: false });
            store.createIndex('by_sync_state', 'syncState', { unique: false });
          }
        };
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => resolve(null);
      } catch {
        resolve(null);
      }
    });
  }
  return dbPromise;
}

export function broadcastAttachmentChange(targetType?: AttachmentTargetType, targetId?: string): void {
  if (typeof BroadcastChannel === 'undefined') return;
  try {
    const ch = new BroadcastChannel(BROADCAST_CHANNEL);
    ch.postMessage({ type: 'ATTACHMENTS_UPDATED', targetType, targetId, at: Date.now() });
    ch.close();
  } catch {
    // Ignore broadcast errors
  }
}

export function subscribeAttachmentUpdates(
  onUpdate: (detail: { targetType?: AttachmentTargetType; targetId?: string }) => void
): () => void {
  if (typeof BroadcastChannel === 'undefined') return () => {};
  const ch = new BroadcastChannel(BROADCAST_CHANNEL);
  ch.onmessage = (ev) => {
    if (ev.data?.type === 'ATTACHMENTS_UPDATED') {
      onUpdate({ targetType: ev.data.targetType, targetId: ev.data.targetId });
    }
  };
  return () => ch.close();
}

export async function putLocalAttachment(item: LocalStoredAttachment): Promise<void> {
  memoryFallback.set(item.id, item);
  const db = await openAttachmentDb();
  if (!db) return;
  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).put(item);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}

export async function getLocalAttachmentById(id: string): Promise<LocalStoredAttachment | null> {
  const db = await openAttachmentDb();
  if (db) {
    try {
      const found = await new Promise<LocalStoredAttachment | null>((resolve) => {
        const tx = db.transaction(STORE_NAME, 'readonly');
        const req = tx.objectStore(STORE_NAME).get(id);
        req.onsuccess = () => resolve((req.result as LocalStoredAttachment) ?? null);
        req.onerror = () => resolve(null);
      });
      if (found) return found;
    } catch {
      // Fallback below
    }
  }
  return memoryFallback.get(id) ?? null;
}

export async function listLocalAttachmentsForTarget(
  targetType: AttachmentTargetType,
  targetId: string
): Promise<LocalStoredAttachment[]> {
  const db = await openAttachmentDb();
  if (db) {
    try {
      const rows = await new Promise<LocalStoredAttachment[]>((resolve) => {
        const tx = db.transaction(STORE_NAME, 'readonly');
        const idx = tx.objectStore(STORE_NAME).index('by_target');
        const req = idx.getAll([targetType, targetId]);
        req.onsuccess = () => resolve((req.result as LocalStoredAttachment[]) ?? []);
        req.onerror = () => resolve([]);
      });
      if (rows.length > 0) return rows;
    } catch {
      // Fallback below
    }
  }
  return Array.from(memoryFallback.values()).filter(
    (item) => item.targetType === targetType && item.targetId === targetId
  );
}

export async function listAllLocalAttachments(): Promise<LocalStoredAttachment[]> {
  const db = await openAttachmentDb();
  if (db) {
    try {
      const rows = await new Promise<LocalStoredAttachment[]>((resolve) => {
        const tx = db.transaction(STORE_NAME, 'readonly');
        const req = tx.objectStore(STORE_NAME).getAll();
        req.onsuccess = () => resolve((req.result as LocalStoredAttachment[]) ?? []);
        req.onerror = () => resolve([]);
      });
      if (rows.length > 0) return rows;
    } catch {
      // Fallback below
    }
  }
  return Array.from(memoryFallback.values());
}

export async function listAllPendingLocalAttachments(): Promise<LocalStoredAttachment[]> {
  const all = await listAllLocalAttachments();
  return all.filter(
    (item) => item.syncState === 'pending_upload' || item.syncState === 'sync_error'
  );
}

export async function removeLocalAttachment(id: string): Promise<void> {
  memoryFallback.delete(id);
  const db = await openAttachmentDb();
  if (!db) return;
  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).delete(id);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}

export async function computeSha256HexClient(bytes: Uint8Array): Promise<string> {
  try {
    if (typeof crypto !== 'undefined' && crypto.subtle) {
      const copy = new Uint8Array(bytes.byteLength);
      copy.set(bytes);
      const digest = await crypto.subtle.digest('SHA-256', copy.buffer);
      return Array.from(new Uint8Array(digest))
        .map((b) => b.toString(16).padStart(2, '0'))
        .join('');
    }
  } catch {
    // Fallback lightweight deterministic hash
  }
  let h = 2166136261;
  for (let i = 0; i < bytes.length; i += 1) {
    h ^= bytes[i];
    h = Math.imul(h, 16777619);
  }
  return `fnv_${(h >>> 0).toString(16).padStart(8, '0')}`;
}

export async function readBrowserFileToBase64(file: File): Promise<{
  contentBase64: string;
  sha256: string;
}> {
  const buf = await file.arrayBuffer();
  const bytes = new Uint8Array(buf);
  const [contentBase64, sha256] = await Promise.all([
    Promise.resolve(bytesToBase64Pure(bytes)),
    computeSha256HexClient(bytes),
  ]);
  return { contentBase64, sha256 };
}

export async function createOfflineFirstAttachment(params: {
  clientTempId?: string;
  targetType: AttachmentTargetType;
  targetId: string;
  fileName: string;
  mimeType?: string;
  contentBase64?: string;
  textContent?: string;
  category?: AttachmentCategory;
  description?: string;
  uploadedBy?: string;
  uploaderType?: 'user' | 'agent';
}): Promise<{ ok: true; record: PostAttachmentRecord } | { ok: false; error: string }> {
  const validated = validateAttachmentInput(params);
  if (!validated.ok) return validated;

  const bytes = decodeBase64ToBytesPure(validated.contentBase64);
  const sha256 = await computeSha256HexClient(bytes);

  const existingForTarget = await listLocalAttachmentsForTarget(
    validated.targetType,
    validated.targetId
  );
  const matchingExisting = existingForTarget.find(
    (item) =>
      (params.clientTempId && item.clientTempId === params.clientTempId) ||
      (item.fileName === validated.fileName && item.sha256 === sha256)
  );
  if (matchingExisting) {
    if (matchingExisting.syncState === 'synced') {
      const { contentBase64: _strip, ...meta } = matchingExisting;
      return { ok: true, record: meta };
    }
    const onlineNow = typeof navigator === 'undefined' ? true : navigator.onLine;
    if (!onlineNow) {
      const { contentBase64: _strip, ...meta } = matchingExisting;
      return { ok: true, record: meta };
    }
    const retried = await uploadLocalAttachmentToServer(matchingExisting);
    return { ok: true, record: retried };
  }

  const clientTempId =
    params.clientTempId?.trim() ||
    `att_local_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;

  const localEntry: LocalStoredAttachment = {
    id: clientTempId,
    clientTempId,
    targetType: validated.targetType,
    targetId: validated.targetId,
    fileName: validated.fileName,
    mimeType: validated.mimeType,
    sizeBytes: validated.sizeBytes,
    sha256,
    category: validated.category,
    description: (params.description ?? '').trim().slice(0, 400),
    uploadedBy: (params.uploadedBy ?? 'workspace-user').trim() || 'workspace-user',
    uploaderType: params.uploaderType ?? 'user',
    createdAt: new Date().toISOString(),
    syncState: 'pending_upload',
    cachedOffline: true,
    syncError: null,
    contentBase64: validated.contentBase64,
  };

  // Persist locally in IndexedDB first so offline attachments are immediately durable
  await putLocalAttachment(localEntry);
  broadcastAttachmentChange(validated.targetType, validated.targetId);

  const online = typeof navigator === 'undefined' ? true : navigator.onLine;
  if (!online) {
    const { contentBase64: _strip, ...meta } = localEntry;
    return { ok: true, record: meta };
  }

  const synced = await uploadLocalAttachmentToServer(localEntry);
  return { ok: true, record: synced };
}

export async function uploadLocalAttachmentToServer(
  localEntry: LocalStoredAttachment
): Promise<PostAttachmentRecord> {
  try {
    const res = await fetch('/api/attachments', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        clientTempId: localEntry.clientTempId ?? localEntry.id,
        targetType: localEntry.targetType,
        targetId: localEntry.targetId,
        fileName: localEntry.fileName,
        mimeType: localEntry.mimeType,
        category: localEntry.category,
        description: localEntry.description,
        uploadedBy: localEntry.uploadedBy,
        uploaderType: localEntry.uploaderType,
        contentBase64: localEntry.contentBase64,
      }),
    });

    if (!res.ok) {
      const errBody = await res.json().catch(() => ({}));
      const message = errBody.error || `Server returned HTTP ${res.status}`;
      // If it's a validation 4xx error, mark sync_error; if 5xx/network, keep pending_upload
      const nextState = res.status >= 400 && res.status < 500 ? 'sync_error' : 'pending_upload';
      const updated: LocalStoredAttachment = {
        ...localEntry,
        syncState: nextState,
        syncError: message,
      };
      await putLocalAttachment(updated);
      broadcastAttachmentChange(localEntry.targetType, localEntry.targetId);
      const { contentBase64: _strip, ...meta } = updated;
      return meta;
    }

    const data = (await res.json()) as { attachment: PostAttachmentRecord };
    const serverRec: PostAttachmentRecord = {
      ...data.attachment,
      syncState: 'synced',
      cachedOffline: true,
      syncError: null,
    };

    // Replace temp key with server ID while keeping blob cached offline!
    if (localEntry.id !== serverRec.id) {
      await removeLocalAttachment(localEntry.id);
    }
    await putLocalAttachment({
      ...serverRec,
      contentBase64: localEntry.contentBase64,
    });
    broadcastAttachmentChange(serverRec.targetType, serverRec.targetId);
    return serverRec;
  } catch {
    // Offline or network unreachable — stay queued in IndexedDB
    const queued: LocalStoredAttachment = {
      ...localEntry,
      syncState: 'pending_upload',
      syncError: null,
    };
    await putLocalAttachment(queued);
    const { contentBase64: _strip, ...meta } = queued;
    return meta;
  }
}

let activeSyncPromise: Promise<{ syncedCount: number; remainingCount: number }> | null = null;

export function syncAllPendingAttachments(): Promise<{
  syncedCount: number;
  remainingCount: number;
}> {
  if (activeSyncPromise) {
    return activeSyncPromise;
  }

  activeSyncPromise = (async () => {
    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      const pending = await listAllPendingLocalAttachments();
      return { syncedCount: 0, remainingCount: pending.length };
    }

    const pending = await listAllPendingLocalAttachments();
    let syncedCount = 0;
    let remainingCount = 0;

    for (const item of pending) {
      const result = await uploadLocalAttachmentToServer(item);
      if (result.syncState === 'synced') {
        syncedCount += 1;
      } else {
        remainingCount += 1;
      }
    }
    return { syncedCount, remainingCount };
  })().finally(() => {
    activeSyncPromise = null;
  });

  return activeSyncPromise;
}

export async function triggerOfflineSafeDownload(record: PostAttachmentRecord): Promise<void> {
  const local = await getLocalAttachmentById(record.id);
  if (local && local.contentBase64) {
    const bytes = decodeBase64ToBytesPure(local.contentBase64);
    const copy = new Uint8Array(bytes.byteLength);
    copy.set(bytes);
    const blob = new Blob([copy.buffer], { type: 'application/octet-stream' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = record.fileName;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    return;
  }

  // Online download + opportunistic offline cache
  const res = await fetch(`/api/attachments/${encodeURIComponent(record.id)}/download`);
  if (!res.ok) {
    throw new Error('Could not download attachment while offline.');
  }
  const blob = await res.blob();
  const bytes = new Uint8Array(await blob.arrayBuffer());
  await putLocalAttachment({
    ...record,
    syncState: 'synced',
    cachedOffline: true,
    contentBase64: bytesToBase64Pure(bytes),
  });

  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = record.fileName;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
