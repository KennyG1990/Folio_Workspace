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
  let divergedBelowB = !b;

  while (true) {
    const lo = i < a.length ? charToDigit(a[i]) : 0;
    const hi = divergedBelowB ? BASE : i < b.length ? charToDigit(b[i]) : 0;

    if (hi - lo > 1) {
      const mid = Math.floor((lo + hi) / 2);
      result += ALPHABET[mid];
      return result;
    }

    result += ALPHABET[lo];
    if (!divergedBelowB && lo < hi) {
      divergedBelowB = true;
    }
    i += 1;

    if (i > 64) {
      return `${result}V`;
    }
  }
}

export function generateSequentialOrderKeys(
  count: number,
  startAfter: string | null = null
): string[] {
  const keys: string[] = [];
  let prev: string | null = startAfter;
  for (let i = 0; i < count; i += 1) {
    const key = generateOrderKey(prev, null);
    keys.push(key);
    prev = key;
  }
  return keys;
}

/**
 * Computes the exact target index and CRDT fractional-index `order` key
 * when dragging `activeId` onto `overId` inside an ordered block list.
 */
export function computeBlockMoveOrderKey(
  orderedBlocks: readonly NotionBlock[],
  activeId: string,
  overId: string
): { targetIndex: number; order: string } | null {
  if (!activeId || !overId || activeId === overId) return null;
  const oldIndex = orderedBlocks.findIndex((b) => b.id === activeId);
  const newIndex = orderedBlocks.findIndex((b) => b.id === overId);
  if (oldIndex === -1 || newIndex === -1 || oldIndex === newIndex) return null;

  const remaining = orderedBlocks.filter((b) => b.id !== activeId);
  const clamped = Math.max(0, Math.min(remaining.length, newIndex));
  const prevOrder = clamped > 0 ? remaining[clamped - 1].order : null;
  const nextOrder = clamped < remaining.length ? remaining[clamped].order : null;
  const order = generateOrderKey(prevOrder, nextOrder);
  return { targetIndex: clamped, order };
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

function clonePropertyValue<T>(val: T): T {
  return Array.isArray(val) ? ([...val] as unknown as T) : val;
}

function cloneDatabaseRow(row: DatabaseRow): DatabaseRow {
  const properties: DatabaseRow['properties'] = {};
  for (const [k, v] of Object.entries(row.properties)) {
    properties[k] = clonePropertyValue(v);
  }
  return {
    ...row,
    properties,
    ...(row.blockedByRowIds ? { blockedByRowIds: [...row.blockedByRowIds] } : {}),
    ...(row.propertyHlcs ? { propertyHlcs: { ...row.propertyHlcs } } : {}),
    ...(row.comments ? { comments: row.comments.map((c) => ({ ...c })) } : {}),
  };
}

const BASELINE_CELL_HLC = '0000000000000-0000-0';

function effectiveCellHlc(row: DatabaseRow, propId: string): string {
  const explicit = row.propertyHlcs?.[propId];
  if (explicit !== undefined) return explicit;
  if (row.propertyHlcs !== undefined) return BASELINE_CELL_HLC;
  return row.hlc;
}

export function mergeDatabaseRow(local: DatabaseRow | undefined, remote: DatabaseRow): DatabaseRow {
  if (!local) return cloneDatabaseRow(remote);

  const rowCmp = compareHlc(local.hlc, remote.hlc);
  const rowWinner = rowCmp >= 0 ? local : remote;
  const rowLoser = rowCmp >= 0 ? remote : local;

  const allPropKeys = Array.from(
    new Set([...Object.keys(local.properties), ...Object.keys(remote.properties)])
  ).sort();

  const mergedProps: DatabaseRow['properties'] = {};
  const mergedPropHlcs: Record<string, string> = {};
  const hasAnyPropHlcMap =
    local.propertyHlcs !== undefined || remote.propertyHlcs !== undefined;

  for (const propId of allPropKeys) {
    const inLocal = Object.prototype.hasOwnProperty.call(local.properties, propId);
    const inRemote = Object.prototype.hasOwnProperty.call(remote.properties, propId);

    if (inLocal && inRemote) {
      const lHlc = effectiveCellHlc(local, propId);
      const rHlc = effectiveCellHlc(remote, propId);
      const cellCmp = compareHlc(lHlc, rHlc);

      let pickLocal: boolean;
      if (cellCmp > 0) {
        pickLocal = true;
      } else if (cellCmp < 0) {
        pickLocal = false;
      } else {
        pickLocal =
          JSON.stringify(local.properties[propId]) >= JSON.stringify(remote.properties[propId]);
      }

      mergedProps[propId] = clonePropertyValue(
        pickLocal ? local.properties[propId] : remote.properties[propId]
      );
      if (hasAnyPropHlcMap) {
        mergedPropHlcs[propId] = pickLocal ? lHlc : rHlc;
      }
    } else if (inLocal) {
      mergedProps[propId] = clonePropertyValue(local.properties[propId]);
      if (hasAnyPropHlcMap) {
        mergedPropHlcs[propId] = effectiveCellHlc(local, propId);
      }
    } else if (inRemote) {
      mergedProps[propId] = clonePropertyValue(remote.properties[propId]);
      if (hasAnyPropHlcMap) {
        mergedPropHlcs[propId] = effectiveCellHlc(remote, propId);
      }
    }
  }

  // Merge row comments union by comment id (sorted chronologically) if present
  let mergedComments: DatabaseRow['comments'] | undefined;
  if (local.comments || remote.comments) {
    const byId = new Map<string, NonNullable<DatabaseRow['comments']>[number]>();
    for (const c of local.comments ?? []) byId.set(c.id, { ...c });
    for (const c of remote.comments ?? []) {
      const prev = byId.get(c.id);
      if (!prev || c.createdAt >= prev.createdAt) {
        byId.set(c.id, { ...c });
      }
    }
    mergedComments = Array.from(byId.values()).sort((a, b) =>
      a.createdAt !== b.createdAt ? a.createdAt - b.createdAt : a.id.localeCompare(b.id)
    );
  }

  const resolvedPageId = rowWinner.pageId ?? rowLoser.pageId;
  const resolvedCreatedAt =
    local.createdAt !== undefined && remote.createdAt !== undefined
      ? Math.min(local.createdAt, remote.createdAt)
      : (local.createdAt ?? remote.createdAt);

  return {
    ...rowWinner,
    ...(resolvedPageId !== undefined ? { pageId: resolvedPageId } : {}),
    ...(resolvedCreatedAt !== undefined ? { createdAt: resolvedCreatedAt } : {}),
    ...(rowWinner.blockedByRowIds ? { blockedByRowIds: [...rowWinner.blockedByRowIds] } : {}),
    properties: mergedProps,
    ...(hasAnyPropHlcMap ? { propertyHlcs: mergedPropHlcs } : {}),
    ...(mergedComments !== undefined ? { comments: mergedComments } : {}),
  };
}

export function mergeDatabase(
  local: NotionDatabase | undefined,
  remote: NotionDatabase | undefined
): NotionDatabase | undefined {
  if (!local && !remote) return undefined;
  if (!local) return remote ? cloneDatabase(remote) : undefined;
  if (!remote) return cloneDatabase(local);

  const metaWinner = compareHlc(local.hlc, remote.hlc) >= 0 ? local : remote;
  const metaLoser = metaWinner === local ? remote : local;
  const effectiveSavedViews =
    metaWinner.savedViews && metaWinner.savedViews.length > 0
      ? metaWinner.savedViews
      : metaLoser.savedViews;
  const effectiveActiveViewId = metaWinner.activeViewId ?? metaLoser.activeViewId;
  const effectiveTemplates =
    metaWinner.templates && metaWinner.templates.length > 0
      ? metaWinner.templates
      : metaLoser.templates;
  const maxSeq = Math.max(local.nextUniqueIdSeq ?? 0, remote.nextUniqueIdSeq ?? 0);
  const mergedRows: Record<string, DatabaseRow> = {};
  const rowIds = new Set([...Object.keys(local.rows), ...Object.keys(remote.rows)]);

  for (const rowId of rowIds) {
    const lRow = local.rows[rowId];
    const rRow = remote.rows[rowId];
    if (lRow && rRow) {
      mergedRows[rowId] = mergeDatabaseRow(lRow, rRow);
    } else if (lRow) {
      mergedRows[rowId] = cloneDatabaseRow(lRow);
    } else if (rRow) {
      mergedRows[rowId] = cloneDatabaseRow(rRow);
    }
  }

  return {
    ...metaWinner,
    ...(effectiveActiveViewId !== undefined ? { activeViewId: effectiveActiveViewId } : {}),
    ...(maxSeq > 0 ? { nextUniqueIdSeq: maxSeq } : {}),
    properties: metaWinner.properties.map((p) => ({
      ...p,
      options: p.options ? [...p.options] : undefined,
      optionColors: p.optionColors ? { ...p.optionColors } : undefined,
      statusGroups: p.statusGroups
        ? {
            todo: [...p.statusGroups.todo],
            inProgress: [...p.statusGroups.inProgress],
            complete: [...p.statusGroups.complete],
          }
        : undefined,
    })),
    savedViews: effectiveSavedViews
      ? effectiveSavedViews.map((v) => ({
          ...v,
          filters: v.filters.map((f) => ({ ...f })),
          sorts: v.sorts.map((s) => ({ ...s })),
          hiddenPropertyIds: v.hiddenPropertyIds ? [...v.hiddenPropertyIds] : undefined,
        }))
      : undefined,
    templates: effectiveTemplates
      ? effectiveTemplates.map((t) => ({
          ...t,
          defaultProperties: { ...t.defaultProperties },
        }))
      : undefined,
    formConfig: metaWinner.formConfig
      ? {
          ...metaWinner.formConfig,
          requiredPropIds: metaWinner.formConfig.requiredPropIds
            ? [...metaWinner.formConfig.requiredPropIds]
            : undefined,
          hiddenPropIds: metaWinner.formConfig.hiddenPropIds
            ? [...metaWinner.formConfig.hiddenPropIds]
            : undefined,
        }
      : metaLoser.formConfig
        ? { ...metaLoser.formConfig }
        : undefined,
    syncSource: metaWinner.syncSource
      ? { ...metaWinner.syncSource }
      : metaLoser.syncSource
        ? { ...metaLoser.syncSource }
        : undefined,
    rows: mergedRows,
  };
}

function cloneDatabase(db: NotionDatabase): NotionDatabase {
  const rows: Record<string, DatabaseRow> = {};
  for (const [id, row] of Object.entries(db.rows)) {
    rows[id] = cloneDatabaseRow(row);
  }
  return {
    ...db,
    properties: db.properties.map((p) => ({
      ...p,
      options: p.options ? [...p.options] : undefined,
      optionColors: p.optionColors ? { ...p.optionColors } : undefined,
      statusGroups: p.statusGroups
        ? {
            todo: [...p.statusGroups.todo],
            inProgress: [...p.statusGroups.inProgress],
            complete: [...p.statusGroups.complete],
          }
        : undefined,
    })),
    savedViews: db.savedViews
      ? db.savedViews.map((v) => ({
          ...v,
          filters: v.filters.map((f) => ({ ...f })),
          sorts: v.sorts.map((s) => ({ ...s })),
          hiddenPropertyIds: v.hiddenPropertyIds ? [...v.hiddenPropertyIds] : undefined,
        }))
      : undefined,
    templates: db.templates
      ? db.templates.map((t) => ({
          ...t,
          defaultProperties: { ...t.defaultProperties },
        }))
      : undefined,
    formConfig: db.formConfig
      ? {
          ...db.formConfig,
          requiredPropIds: db.formConfig.requiredPropIds ? [...db.formConfig.requiredPropIds] : undefined,
          hiddenPropIds: db.formConfig.hiddenPropIds ? [...db.formConfig.hiddenPropIds] : undefined,
        }
      : undefined,
    syncSource: db.syncSource ? { ...db.syncSource } : undefined,
    rows,
  };
}

/**
 * Resolves `(mcpExposed, mcpConsentHlc)` as an independent LWW register so an
 * ordinary content edit (`page.hlc`) on an offline replica can NEVER overwrite
 * a newer consent revocation (`mcpConsentHlc`). Ties break fail-closed (`false`).
 */
export function mergeMcpConsent(
  local: Pick<NotionPage, 'mcpExposed' | 'mcpConsentHlc'>,
  remote: Pick<NotionPage, 'mcpExposed' | 'mcpConsentHlc'>
): { mcpExposed: boolean; mcpConsentHlc?: string } {
  const lHlc = local.mcpConsentHlc?.trim() || undefined;
  const rHlc = remote.mcpConsentHlc?.trim() || undefined;

  if (lHlc && rHlc) {
    const cmp = compareHlc(lHlc, rHlc);
    if (cmp > 0) return { mcpExposed: local.mcpExposed, mcpConsentHlc: lHlc };
    if (cmp < 0) return { mcpExposed: remote.mcpExposed, mcpConsentHlc: rHlc };
    return { mcpExposed: Boolean(local.mcpExposed && remote.mcpExposed), mcpConsentHlc: lHlc };
  }
  if (lHlc && !rHlc) {
    return { mcpExposed: local.mcpExposed, mcpConsentHlc: lHlc };
  }
  if (!lHlc && rHlc) {
    return { mcpExposed: remote.mcpExposed, mcpConsentHlc: rHlc };
  }
  return { mcpExposed: Boolean(local.mcpExposed && remote.mcpExposed) };
}

export function mergePage(local: NotionPage | undefined, remote: NotionPage): NotionPage {
  if (!local) {
    return {
      ...remote,
      tags: [...remote.tags],
      style: { ...remote.style },
      objectProperties: remote.objectProperties ? { ...remote.objectProperties } : undefined,
      canvasStrokes: remote.canvasStrokes ? remote.canvasStrokes.map((s) => ({ ...s, points: [...s.points] })) : undefined,
      blocks: Object.fromEntries(
        Object.entries(remote.blocks).map(([k, v]) => [
          k,
          {
            ...v,
            columns: v.columns ? v.columns.map((c) => ({ ...c })) : undefined,
            tableData: v.tableData
              ? { ...v.tableData, rows: v.tableData.rows.map((r) => [...r]) }
              : undefined,
            embedMeta: v.embedMeta ? { ...v.embedMeta } : undefined,
            proposalConfig: v.proposalConfig ? structuredClone(v.proposalConfig) : undefined,
            flowchartConfig: v.flowchartConfig ? structuredClone(v.flowchartConfig) : undefined,
            sketchStrokes: v.sketchStrokes ? v.sketchStrokes.map((s) => ({ ...s, points: [...s.points] })) : undefined,
          },
        ])
      ),
      database: remote.database ? cloneDatabase(remote.database) : undefined,
    };
  }

  const metaWinner = compareHlc(local.hlc, remote.hlc) >= 0 ? local : remote;
  const consentWinner = mergeMcpConsent(local, remote);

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

  // Merge canvas freehand strokes by stroke ID + HLC
  let mergedStrokes = metaWinner.canvasStrokes;
  if (local.canvasStrokes || remote.canvasStrokes) {
    const strokeMap = new Map<string, NonNullable<NotionPage['canvasStrokes']>[number]>();
    for (const s of local.canvasStrokes ?? []) {
      strokeMap.set(s.id, { ...s, points: [...s.points] });
    }
    for (const s of remote.canvasStrokes ?? []) {
      const existing = strokeMap.get(s.id);
      if (!existing || compareHlc(s.hlc, existing.hlc) > 0) {
        strokeMap.set(s.id, { ...s, points: [...s.points] });
      }
    }
    mergedStrokes = Array.from(strokeMap.values());
  }

  const maxHlc = compareHlc(local.hlc, remote.hlc) >= 0 ? local.hlc : remote.hlc;

  return {
    ...metaWinner,
    mcpExposed: consentWinner.mcpExposed,
    ...(consentWinner.mcpConsentHlc ? { mcpConsentHlc: consentWinner.mcpConsentHlc } : { mcpConsentHlc: undefined }),
    tags: [...metaWinner.tags],
    style: { ...metaWinner.style },
    objectProperties: metaWinner.objectProperties ? { ...metaWinner.objectProperties } : undefined,
    canvasStrokes: mergedStrokes,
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
