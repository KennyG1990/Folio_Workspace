import type { EncryptedEnvelope, WorkspaceState } from '../types/notion';

/**
 * Local-first persistence engine using IndexedDB (primary, large quota, async non-blocking)
 * with graceful localStorage fallback + BroadcastChannel cross-tab instant sync.
 */

const DB_NAME = 'folio_local_vault_v1';
const DB_VERSION = 1;
const STORE_KV = 'kv';
const FALLBACK_PREFIX = 'folio_ls_';

const KEY_WORKSPACE = 'workspace_state';
const KEY_PENDING_OUTBOX = 'pending_outbox';
const KEY_DEVICE_ID = 'device_id';
const KEY_VAULT_KEY_RAW = 'vault_key_b64';
const KEY_VAULT_SALT = 'vault_salt_b64';
const KEY_VAULT_LOCKED = 'vault_passphrase_enabled';

let dbPromise: Promise<IDBDatabase | null> | null = null;

function openDb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') return Promise.resolve(null);
  if (!dbPromise) {
    dbPromise = new Promise((resolve) => {
      try {
        const req = indexedDB.open(DB_NAME, DB_VERSION);
        req.onupgradeneeded = () => {
          const db = req.result;
          if (!db.objectStoreNames.contains(STORE_KV)) {
            db.createObjectStore(STORE_KV);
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

async function idbGet<T>(key: string): Promise<T | null> {
  const db = await openDb();
  if (db) {
    try {
      return await new Promise<T | null>((resolve) => {
        const tx = db.transaction(STORE_KV, 'readonly');
        const store = tx.objectStore(STORE_KV);
        const req = store.get(key);
        req.onsuccess = () => resolve((req.result as T) ?? null);
        req.onerror = () => resolve(null);
      });
    } catch {
      // Fall through to localStorage
    }
  }
  try {
    const raw = localStorage.getItem(FALLBACK_PREFIX + key);
    return raw ? (JSON.parse(raw) as T) : null;
  } catch {
    return null;
  }
}

async function idbSet<T>(key: string, value: T): Promise<void> {
  const db = await openDb();
  if (db) {
    try {
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction(STORE_KV, 'readwrite');
        tx.objectStore(STORE_KV).put(value, key);
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
      });
    } catch {
      // Also write fallback below
    }
  }
  try {
    localStorage.setItem(FALLBACK_PREFIX + key, JSON.stringify(value));
  } catch {
    // Quota exceeded on localStorage; IndexedDB already persisted
  }
}

export function getOrCreateDeviceId(): string {
  try {
    const existing = localStorage.getItem(FALLBACK_PREFIX + KEY_DEVICE_ID);
    if (existing) return existing;
    const created = `d${Math.random().toString(36).slice(2, 8)}${Date.now().toString(36).slice(-3)}`;
    localStorage.setItem(FALLBACK_PREFIX + KEY_DEVICE_ID, created);
    return created;
  } catch {
    return `d${Math.random().toString(36).slice(2, 9)}`;
  }
}

function scopedKey(baseKey: string, workspaceId = 'default'): string {
  const normalized = (workspaceId || 'default').trim() || 'default';
  return normalized === 'default' ? baseKey : `${baseKey}__${normalized}`;
}

export async function loadLocalWorkspace(workspaceId = 'default'): Promise<WorkspaceState | null> {
  return idbGet<WorkspaceState>(scopedKey(KEY_WORKSPACE, workspaceId));
}

export async function saveLocalWorkspace(
  state: WorkspaceState,
  workspaceId = 'default'
): Promise<void> {
  await idbSet(scopedKey(KEY_WORKSPACE, workspaceId), state);
}

export async function loadPendingOutbox(workspaceId = 'default'): Promise<EncryptedEnvelope[]> {
  return (await idbGet<EncryptedEnvelope[]>(scopedKey(KEY_PENDING_OUTBOX, workspaceId))) ?? [];
}

export async function savePendingOutbox(
  outbox: EncryptedEnvelope[],
  workspaceId = 'default'
): Promise<void> {
  await idbSet(scopedKey(KEY_PENDING_OUTBOX, workspaceId), outbox);
}

export async function loadStoredVaultMaterial(workspaceId = 'default'): Promise<{
  rawKeyBase64: string | null;
  saltBase64: string | null;
  passphraseProtected: boolean;
}> {
  const [rawKeyBase64, saltBase64, passphraseProtected] = await Promise.all([
    idbGet<string>(scopedKey(KEY_VAULT_KEY_RAW, workspaceId)),
    idbGet<string>(scopedKey(KEY_VAULT_SALT, workspaceId)),
    idbGet<boolean>(scopedKey(KEY_VAULT_LOCKED, workspaceId)),
  ]);
  return {
    rawKeyBase64,
    saltBase64,
    passphraseProtected: Boolean(passphraseProtected),
  };
}

export async function saveStoredVaultMaterial(
  params: {
    rawKeyBase64: string | null;
    saltBase64: string;
    passphraseProtected: boolean;
  },
  workspaceId = 'default'
): Promise<void> {
  await Promise.all([
    idbSet(scopedKey(KEY_VAULT_KEY_RAW, workspaceId), params.rawKeyBase64),
    idbSet(scopedKey(KEY_VAULT_SALT, workspaceId), params.saltBase64),
    idbSet(scopedKey(KEY_VAULT_LOCKED, workspaceId), params.passphraseProtected),
  ]);
}

export interface CrossTabMessage {
  type: 'CRDT_WORKSPACE_UPDATE';
  deviceId: string;
  senderTabId: string;
  state: WorkspaceState;
}

export function createSyncChannel(
  onMessage: (msg: CrossTabMessage) => void
): { post: (msg: CrossTabMessage) => void; close: () => void } {
  if (typeof BroadcastChannel === 'undefined') {
    return { post: () => {}, close: () => {} };
  }
  const channel = new BroadcastChannel('folio_crdt_sync_bus');
  channel.onmessage = (event) => {
    if (event.data && event.data.type === 'CRDT_WORKSPACE_UPDATE') {
      onMessage(event.data as CrossTabMessage);
    }
  };
  return {
    post: (msg) => {
      try {
        channel.postMessage(msg);
      } catch {
        // Ignore closed channel
      }
    },
    close: () => channel.close(),
  };
}
