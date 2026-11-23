import type {
  DatabaseRow,
  NotionBlock,
  NotionDatabase,
  NotionPage,
  WorkspaceState,
} from '../types/notion';

/**
 * Hybrid Logical Clock (HLC) for conflict-free distributed ordering.
 * Format: "<13-digit-ms>-<4-hex-counter>-<deviceId>"
 * Lexicographic comparison yields a strict total order across all devices.
 */
export interface HlcState {
  physical: number;
  counter: number;
  deviceId: string;
}

export function createHlcState(deviceId: string, now = Date.now()): HlcState {
  return {
    physical: now,
    counter: 0,
    deviceId: sanitizeDeviceId(deviceId),
  };
}

function sanitizeDeviceId(id: string): string {
  return id.replace(/[^a-zA-Z0-9]/g, '').slice(0, 12) || 'dev0';
}

export function formatHlc(state: HlcState): string {
  const ts = String(Math.max(0, Math.floor(state.physical))).padStart(13, '0');
  const cnt = Math.max(0, state.counter).toString(16).padStart(4, '0');
  return `${ts}-${cnt}-${state.deviceId}`;
}

export function parseHlc(hlc: string): HlcState {
  const parts = hlc.split('-');
  if (parts.length < 3) {
    return { physical: 0, counter: 0, deviceId: '0' };
  }
  const physical = Number.parseInt(parts[0], 10);
  const counter = Number.parseInt(parts[1], 16);
  const deviceId = parts.slice(2).join('-');
  return {
    physical: Number.isFinite(physical) ? physical : 0,
    counter: Number.isFinite(counter) ? counter : 0,
    deviceId: deviceId || '0',
  };
}

export function compareHlc(a: string, b: string): number {
  if (a === b) return 0;
  return a < b ? -1 : 1;
}

export function tickHlc(state: HlcState, now = Date.now()): { next: HlcState; hlc: string } {
  const physical = Math.max(state.physical, now);
  const counter = physical === state.physical ? state.counter + 1 : 0;
  const next: HlcState = {
    physical,
    counter,
    deviceId: state.deviceId,
  };
  return { next, hlc: formatHlc(next) };
}

export function receiveHlc(
  state: HlcState,
  remoteHlc: string,
  now = Date.now()
): { next: HlcState; hlc: string } {
  const remote = parseHlc(remoteHlc);
  const physical = Math.max(state.physical, remote.physical, now);
  let counter = 0;
  if (physical === state.physical && physical === remote.physical) {
    counter = Math.max(state.counter, remote.counter) + 1;
  } else if (physical === state.physical) {
    counter = state.counter + 1;
  } else if (physical === remote.physical) {
    counter = remote.counter + 1;
  }
  const next: HlcState = {
    physical,
    counter,
    deviceId: state.deviceId,
  };
  return { next, hlc: formatHlc(next) };
}

/**
 * Lexicographic Fractional Indexing for conflict-free ordering of blocks, rows, and pages.
 * Alphabet: 0-9 A-Z a-z (62 ordered ASCII characters).
 */
const ALPHABET = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz';
const BASE = ALPHABET.length;

function charToDigit(ch: string): number {
  const idx = ALPHABET.indexOf(ch);
  return idx === -1 ? 0 : idx;
}

export function generateOrderKey(prev?: string | null, next?: string | null): string {
  const a = prev ?? '';
  const b = next ?? '';

  if (a && b && a >= b) {
    // Fallback tie-breaker when concurrent keys collided: append midpoint suffix
    return `${a}V`;
  }

  let result = '';
  let i = 0;
  while (true) {
    const lo = i < a.length ? charToDigit(a[i]) : 0;
    const hi = b ? (i < b.length ? charToDigit(b[i]) : 0) : BASE;

    if (hi - lo > 1) {
      const mid = Math.floor((lo + hi) / 2);
      result += ALPHABET[mid];
      return result;
    }

    result += ALPHABET[lo];
    i += 1;

    if (i > 48) {
      return `${a}V`;
    }
  }
}

export function generateSequentialOrderKeys(count: number): string[] {
  const keys: string[] = [];
  let prev: string | null = null;
  for (let i = 0; i < count; i += 1) {
    const key = generateOrderKey(prev, null);
    keys.push(key);
    prev = key;
  }
  return keys;
}

/**
 * LWW-Element-Map CRDT Merge Functions
 * Guaranteed commutative, associative, and idempotent:
 *   merge(A, B) === merge(B, A)
 *   merge(A, A) === A
 *   merge(merge(A, B), C) === merge(A, merge(B, C))
 */
export function mergeBlock(local: NotionBlock | undefined, remote: NotionBlock): NotionBlock {
  if (!local) return { ...remote };
  const cmp = compareHlc(local.hlc, remote.hlc);
  if (cmp >= 0) {
    return { ...local };
  }
  return { ...remote };
}

export function mergeDatabaseRow(local: DatabaseRow | undefined, remote: DatabaseRow): DatabaseRow {
  if (!local) return { ...remote, properties: { ...remote.properties } };
  const cmp = compareHlc(local.hlc, remote.hlc);
  if (cmp >= 0) {
    return { ...local, properties: { ...local.properties } };
  }
  return { ...remote, properties: { ...remote.properties } };
}

export function mergeDatabase(
  local: NotionDatabase | undefined,
  remote: NotionDatabase | undefined
): NotionDatabase | undefined {
  if (!local && !remote) return undefined;
  if (!local) return remote ? cloneDatabase(remote) : undefined;
  if (!remote) return cloneDatabase(local);

  const metaWinner = compareHlc(local.hlc, remote.hlc) >= 0 ? local : remote;
  const mergedRows: Record<string, DatabaseRow> = {};
  const rowIds = new Set([...Object.keys(local.rows), ...Object.keys(remote.rows)]);

  for (const rowId of rowIds) {
    const lRow = local.rows[rowId];
    const rRow = remote.rows[rowId];
    if (lRow && rRow) {
      mergedRows[rowId] = mergeDatabaseRow(lRow, rRow);
    } else if (lRow) {
      mergedRows[rowId] = { ...lRow, properties: { ...lRow.properties } };
    } else if (rRow) {
      mergedRows[rowId] = { ...rRow, properties: { ...rRow.properties } };
    }
  }

  return {
    ...metaWinner,
    properties: metaWinner.properties.map((p) => ({
      ...p,
      options: p.options ? [...p.options] : undefined,
    })),
    rows: mergedRows,
  };
}

function cloneDatabase(db: NotionDatabase): NotionDatabase {
  const rows: Record<string, DatabaseRow> = {};
  for (const [id, row] of Object.entries(db.rows)) {
    rows[id] = { ...row, properties: { ...row.properties } };
  }
  return {
    ...db,
    properties: db.properties.map((p) => ({
      ...p,
      options: p.options ? [...p.options] : undefined,
    })),
    rows,
  };
}

export function mergePage(local: NotionPage | undefined, remote: NotionPage): NotionPage {
  if (!local) {
    return {
      ...remote,
      tags: [...remote.tags],
      style: { ...remote.style },
      blocks: Object.fromEntries(
        Object.entries(remote.blocks).map(([k, v]) => [k, { ...v }])
      ),
      database: remote.database ? cloneDatabase(remote.database) : undefined,
    };
  }

  const metaWinner = compareHlc(local.hlc, remote.hlc) >= 0 ? local : remote;

  const mergedBlocks: Record<string, NotionBlock> = {};
  const blockIds = new Set([...Object.keys(local.blocks), ...Object.keys(remote.blocks)]);
  for (const blockId of blockIds) {
    const lBlock = local.blocks[blockId];
    const rBlock = remote.blocks[blockId];
    if (lBlock && rBlock) {
      mergedBlocks[blockId] = mergeBlock(lBlock, rBlock);
    } else if (lBlock) {
      mergedBlocks[blockId] = { ...lBlock };
    } else if (rBlock) {
      mergedBlocks[blockId] = { ...rBlock };
    }
  }

  const maxHlc = compareHlc(local.hlc, remote.hlc) >= 0 ? local.hlc : remote.hlc;

  return {
    ...metaWinner,
    tags: [...metaWinner.tags],
    style: { ...metaWinner.style },
    blocks: mergedBlocks,
    database: mergeDatabase(local.database, remote.database),
    updatedAt: Math.max(local.updatedAt, remote.updatedAt),
    hlc: maxHlc,
  };
}

export function mergeWorkspacePages(
  localPages: Record<string, NotionPage>,
  incomingPages: NotionPage[]
): Record<string, NotionPage> {
  const next: Record<string, NotionPage> = { ...localPages };
  for (const incoming of incomingPages) {
    next[incoming.id] = mergePage(next[incoming.id], incoming);
  }
  return next;
}

export function mergeWorkspaces(a: WorkspaceState, b: WorkspaceState): WorkspaceState {
  const mergedPages: Record<string, NotionPage> = {};
  const allIds = new Set([...Object.keys(a.pages), ...Object.keys(b.pages)]);
  for (const id of allIds) {
    const pA = a.pages[id];
    const pB = b.pages[id];
    if (pA && pB) {
      mergedPages[id] = mergePage(pA, pB);
    } else if (pA) {
      mergedPages[id] = mergePage(undefined, pA);
    } else if (pB) {
      mergedPages[id] = mergePage(undefined, pB);
    }
  }

  const lastHlc = compareHlc(a.lastHlc, b.lastHlc) >= 0 ? a.lastHlc : b.lastHlc;
  return {
    workspaceId: a.workspaceId,
    workspaceName: compareHlc(a.lastHlc, b.lastHlc) >= 0 ? a.workspaceName : b.workspaceName,
    pages: mergedPages,
    lastHlc,
    lastServerSeq: Math.max(a.lastServerSeq, b.lastServerSeq),
  };
}

export function getOrderedBlocks(page: NotionPage): NotionBlock[] {
  return Object.values(page.blocks)
    .filter((b) => !b.deleted)
    .sort((a, b) => (a.order < b.order ? -1 : a.order > b.order ? 1 : a.id.localeCompare(b.id)));
}

export function getOrderedRows(db: NotionDatabase): DatabaseRow[] {
  return Object.values(db.rows)
    .filter((r) => !r.deleted)
    .sort((a, b) => (a.order < b.order ? -1 : a.order > b.order ? 1 : a.id.localeCompare(b.id)));
}

export function getBacklinks(
  pages: Record<string, NotionPage>,
  targetPage: NotionPage
): NotionPage[] {
  const needle = `[[${targetPage.title.toLowerCase()}]]`;
  if (!targetPage.title.trim()) return [];
  return Object.values(pages).filter((p) => {
    if (p.id === targetPage.id || p.isTrashed) return false;
    return Object.values(p.blocks).some(
      (b) => !b.deleted && b.content.toLowerCase().includes(needle)
    );
  });
}
