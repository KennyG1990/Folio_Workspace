import type {
  BlockType,
  BookmarkEmbedMeta,
  DatabaseFormConfig,
  DatabaseProperty,
  DatabaseRow,
  DatabaseSavedView,
  DatabaseStatusGroups,
  LinkedDatabaseViewConfig,
  NotionBlock,
  NotionDatabase,
  PropertyValue,
  SimpleTableData,
} from '../types/notion';
import { normalizeRelationIds } from './beyondNotion';

// ============================================================================
// 1. Simple Table 2D Grid Operations
// ============================================================================

export function createDefaultSimpleTable(rowsCount = 3, colsCount = 3): SimpleTableData {
  const safeRows = Math.max(1, Math.min(20, rowsCount));
  const safeCols = Math.max(1, Math.min(12, colsCount));
  const rows: string[][] = [];
  for (let r = 0; r < safeRows; r += 1) {
    const row: string[] = [];
    for (let c = 0; c < safeCols; c += 1) {
      row.push(r === 0 ? `Column ${c + 1}` : '');
    }
    rows.push(row);
  }
  return {
    rows,
    hasColumnHeader: true,
    hasRowHeader: false,
  };
}

export function normalizeSimpleTableData(data?: SimpleTableData | null): SimpleTableData {
  if (!data || !Array.isArray(data.rows) || data.rows.length === 0) {
    return createDefaultSimpleTable(3, 3);
  }
  let maxCols = 1;
  for (const r of data.rows) {
    if (Array.isArray(r) && r.length > maxCols) {
      maxCols = r.length;
    }
  }
  const normalizedRows = data.rows.map((r) => {
    const cells = Array.isArray(r) ? r.map((c) => String(c ?? '')) : [];
    while (cells.length < maxCols) cells.push('');
    return cells;
  });
  return {
    rows: normalizedRows,
    hasColumnHeader: Boolean(data.hasColumnHeader),
    hasRowHeader: Boolean(data.hasRowHeader),
  };
}

export function updateSimpleTableCell(
  data: SimpleTableData | undefined,
  rowIdx: number,
  colIdx: number,
  value: string
): SimpleTableData {
  const norm = normalizeSimpleTableData(data);
  if (rowIdx < 0 || rowIdx >= norm.rows.length) return norm;
  if (colIdx < 0 || colIdx >= norm.rows[0].length) return norm;
  const rows = norm.rows.map((r, rI) =>
    rI === rowIdx ? r.map((c, cI) => (cI === colIdx ? value : c)) : [...r]
  );
  return { ...norm, rows };
}

export function addSimpleTableRow(
  data: SimpleTableData | undefined,
  afterRowIdx?: number
): SimpleTableData {
  const norm = normalizeSimpleTableData(data);
  const colCount = norm.rows[0].length;
  const emptyRow = Array.from({ length: colCount }, () => '');
  const insertAt =
    typeof afterRowIdx === 'number' && afterRowIdx >= 0 && afterRowIdx < norm.rows.length
      ? afterRowIdx + 1
      : norm.rows.length;
  const rows = [...norm.rows.slice(0, insertAt), emptyRow, ...norm.rows.slice(insertAt)];
  return { ...norm, rows };
}

export function deleteSimpleTableRow(
  data: SimpleTableData | undefined,
  rowIdx: number
): SimpleTableData {
  const norm = normalizeSimpleTableData(data);
  if (norm.rows.length <= 1 || rowIdx < 0 || rowIdx >= norm.rows.length) return norm;
  return {
    ...norm,
    rows: norm.rows.filter((_, idx) => idx !== rowIdx),
  };
}

export function addSimpleTableColumn(
  data: SimpleTableData | undefined,
  afterColIdx?: number
): SimpleTableData {
  const norm = normalizeSimpleTableData(data);
  const colCount = norm.rows[0].length;
  const insertAt =
    typeof afterColIdx === 'number' && afterColIdx >= 0 && afterColIdx < colCount
      ? afterColIdx + 1
      : colCount;
  const rows = norm.rows.map((r, rIdx) => {
    const newCell = norm.hasColumnHeader && rIdx === 0 ? `Column ${colCount + 1}` : '';
    return [...r.slice(0, insertAt), newCell, ...r.slice(insertAt)];
  });
  return { ...norm, rows };
}

export function deleteSimpleTableColumn(
  data: SimpleTableData | undefined,
  colIdx: number
): SimpleTableData {
  const norm = normalizeSimpleTableData(data);
  const colCount = norm.rows[0].length;
  if (colCount <= 1 || colIdx < 0 || colIdx >= colCount) return norm;
  return {
    ...norm,
    rows: norm.rows.map((r) => r.filter((_, cI) => cI !== colIdx)),
  };
}

// ============================================================================
// 2. True Nested Container Blocks (`parentBlockId` + Cycle Guard)
// ============================================================================

export function isContainerBlockType(type: BlockType): boolean {
  return (
    type === 'toggle' ||
    type === 'toggle_h1' ||
    type === 'toggle_h2' ||
    type === 'toggle_h3' ||
    type === 'callout' ||
    type === 'columns' ||
    type === 'synced_block'
  );
}

export interface PartitionedBlocksResult {
  topLevelBlocks: NotionBlock[];
  childrenByParentId: Map<string, NotionBlock[]>;
}

/**
 * Partitions ordered page blocks into top-level blocks and container child lists.
 * Orphaned or cyclic `parentBlockId` chains safely promote to `topLevelBlocks`
 * so zero blocks are ever hidden or lost.
 */
export function partitionNestedBlocks(
  orderedBlocks: readonly NotionBlock[]
): PartitionedBlocksResult {
  const byId = new Map<string, NotionBlock>();
  for (const b of orderedBlocks) {
    if (!b.deleted) byId.set(b.id, b);
  }

  const hasValidAncestorChain = (block: NotionBlock): boolean => {
    if (!block.parentBlockId) return false;
    const parent = byId.get(block.parentBlockId);
    if (!parent || !isContainerBlockType(parent.type)) return false;

    const visited = new Set<string>([block.id]);
    let cursor: NotionBlock | undefined = parent;
    let depth = 0;
    while (cursor) {
      if (visited.has(cursor.id) || depth > 8) return false;
      visited.add(cursor.id);
      depth += 1;
      if (!cursor.parentBlockId) return true;
      const nextParent = byId.get(cursor.parentBlockId);
      if (!nextParent || !isContainerBlockType(nextParent.type)) {
        // Parent itself will be promoted to topLevel, so direct child stays attached to parent!
        return true;
      }
      cursor = nextParent;
    }
    return true;
  };

  const topLevelBlocks: NotionBlock[] = [];
  const childrenByParentId = new Map<string, NotionBlock[]>();

  for (const b of orderedBlocks) {
    if (b.deleted) continue;
    if (b.parentBlockId && hasValidAncestorChain(b)) {
      const list = childrenByParentId.get(b.parentBlockId) ?? [];
      list.push(b);
      childrenByParentId.set(b.parentBlockId, list);
    } else {
      topLevelBlocks.push(b);
    }
  }

  return { topLevelBlocks, childrenByParentId };
}

export function getColumnChildBlocks(
  parentChildren: readonly NotionBlock[] | undefined,
  columnId: string,
  firstColumnId?: string
): NotionBlock[] {
  if (!parentChildren || parentChildren.length === 0) return [];
  return parentChildren.filter((child) => {
    if (child.columnId) return child.columnId === columnId;
    return firstColumnId ? columnId === firstColumnId : false;
  });
}

export function collectDescendantBlockIds(
  blocksMap: Record<string, NotionBlock>,
  rootBlockId: string
): string[] {
  const descendants: string[] = [];
  const visited = new Set<string>([rootBlockId]);
  const queue: string[] = [rootBlockId];

  while (queue.length > 0) {
    const curId = queue.shift()!;
    for (const blk of Object.values(blocksMap)) {
      if (blk.deleted || visited.has(blk.id)) continue;
      if (blk.parentBlockId === curId) {
        visited.add(blk.id);
        descendants.push(blk.id);
        queue.push(blk.id);
      }
    }
  }

  return descendants;
}

// ============================================================================
// 3. Bookmark & Rich Embed URL Guardrail
// ============================================================================

export type SanitizedEmbedResult =
  | {
      ok: true;
      safeUrl: string;
      hostname: string;
      mediaKind: NonNullable<BookmarkEmbedMeta['mediaKind']>;
      embedSrc: string | null;
    }
  | {
      ok: false;
      error: string;
    };

export function sanitizeAndClassifyEmbedUrl(
  rawUrl: string | undefined | null,
  preferredKind?: BookmarkEmbedMeta['mediaKind']
): SanitizedEmbedResult {
  const trimmed = String(rawUrl ?? '').trim();
  if (!trimmed) {
    return { ok: false, error: 'Enter an https:// or http:// URL.' };
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { ok: false, error: 'Invalid URL format. Include https:// or http://.' };
  }

  const protocol = parsed.protocol.toLowerCase();
  if (protocol !== 'https:' && protocol !== 'http:') {
    return {
      ok: false,
      error: `Blocked "${protocol.replace(':', '')}" URL scheme. Only http:// and https:// links are allowed.`,
    };
  }

  const hostname = parsed.hostname.replace(/^www\./i, '');
  const lowerPath = parsed.pathname.toLowerCase();

  let mediaKind: NonNullable<BookmarkEmbedMeta['mediaKind']> = preferredKind ?? 'bookmark';
  let embedSrc: string | null = null;

  if (/\.(mp4|webm|mov)$/i.test(lowerPath)) {
    mediaKind = 'video';
  } else if (/\.(mp3|wav|ogg|m4a)$/i.test(lowerPath)) {
    mediaKind = 'audio';
  } else if (/\.pdf$/i.test(lowerPath)) {
    mediaKind = 'pdf';
    embedSrc = parsed.toString();
  } else if (hostname === 'youtube.com' || hostname === 'youtu.be') {
    const ytId =
      hostname === 'youtu.be'
        ? parsed.pathname.slice(1).split('/')[0]
        : parsed.searchParams.get('v');
    if (ytId && /^[a-zA-Z0-9_-]{6,20}$/.test(ytId)) {
      mediaKind = 'video';
      embedSrc = `https://www.youtube.com/embed/${ytId}`;
    }
  } else if (hostname === 'vimeo.com') {
    const vimeoMatch = parsed.pathname.match(/^\/(\d{5,15})/);
    if (vimeoMatch) {
      mediaKind = 'video';
      embedSrc = `https://player.vimeo.com/video/${vimeoMatch[1]}`;
    }
  } else if (preferredKind === 'embed') {
    mediaKind = 'embed';
    embedSrc = parsed.toString();
  }

  return {
    ok: true,
    safeUrl: parsed.toString(),
    hostname,
    mediaKind,
    embedSrc,
  };
}

export function isSafeHttpUrl(rawUrl: string | undefined | null): boolean {
  return sanitizeAndClassifyEmbedUrl(rawUrl).ok;
}

// ============================================================================
// 4. Month & Week Calendar View Grid Builder
// ============================================================================

export interface CalendarDayCell {
  dateIso: string; // YYYY-MM-DD
  dayOfMonth: number;
  isCurrentMonth: boolean;
  isToday: boolean;
  rows: DatabaseRow[];
}

export interface CalendarGridModel {
  cells: CalendarDayCell[];
  unscheduledRows: DatabaseRow[];
  headerLabel: string;
}

function formatUtcIsoDate(dt: Date): string {
  const y = dt.getUTCFullYear();
  const m = String(dt.getUTCMonth() + 1).padStart(2, '0');
  const d = String(dt.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function extractRowIsoDate(
  row: DatabaseRow,
  datePropId: string | null | undefined
): string | null {
  if (!datePropId) return null;
  const raw = String(row.properties[datePropId] ?? '').trim();
  if (!raw) return null;
  const isoPrefix = raw.match(/^(\d{4}-\d{2}-\d{2})/);
  if (isoPrefix) return isoPrefix[1];
  const parsed = Date.parse(raw);
  if (Number.isNaN(parsed)) return null;
  return formatUtcIsoDate(new Date(parsed));
}

const MONTH_NAMES = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];

export function buildCalendarMonthGrid(params: {
  year: number;
  monthIndex0: number;
  rows: readonly DatabaseRow[];
  datePropId: string | null;
  todayIso?: string;
}): CalendarGridModel {
  const { year, monthIndex0, rows, datePropId } = params;
  const todayIso = params.todayIso ?? formatUtcIsoDate(new Date());

  const firstOfMonth = new Date(Date.UTC(year, monthIndex0, 1));
  const normalizedYear = firstOfMonth.getUTCFullYear();
  const normalizedMonth = firstOfMonth.getUTCMonth();
  const startDayOfWeek = firstOfMonth.getUTCDay(); // 0 (Sun) .. 6 (Sat)
  const gridStart = new Date(Date.UTC(normalizedYear, normalizedMonth, 1 - startDayOfWeek));

  const rowsByIso = new Map<string, DatabaseRow[]>();
  const unscheduledRows: DatabaseRow[] = [];

  for (const row of rows) {
    if (row.deleted) continue;
    const iso = extractRowIsoDate(row, datePropId);
    if (!iso) {
      unscheduledRows.push(row);
      continue;
    }
    const bucket = rowsByIso.get(iso) ?? [];
    bucket.push(row);
    rowsByIso.set(iso, bucket);
  }

  const cells: CalendarDayCell[] = [];
  for (let i = 0; i < 42; i += 1) {
    const dt = new Date(
      Date.UTC(
        gridStart.getUTCFullYear(),
        gridStart.getUTCMonth(),
        gridStart.getUTCDate() + i
      )
    );
    const dateIso = formatUtcIsoDate(dt);
    cells.push({
      dateIso,
      dayOfMonth: dt.getUTCDate(),
      isCurrentMonth: dt.getUTCMonth() === normalizedMonth,
      isToday: dateIso === todayIso,
      rows: rowsByIso.get(dateIso) ?? [],
    });
  }

  return {
    cells,
    unscheduledRows,
    headerLabel: `${MONTH_NAMES[normalizedMonth]} ${normalizedYear}`,
  };
}

export function buildCalendarWeekGrid(params: {
  anchorDateIso: string;
  rows: readonly DatabaseRow[];
  datePropId: string | null;
  todayIso?: string;
}): CalendarGridModel {
  const { anchorDateIso, rows, datePropId } = params;
  const todayIso = params.todayIso ?? formatUtcIsoDate(new Date());
  const parsed = Date.parse(`${anchorDateIso.slice(0, 10)}T00:00:00Z`);
  const base = Number.isNaN(parsed) ? new Date() : new Date(parsed);
  const weekStart = new Date(
    Date.UTC(base.getUTCFullYear(), base.getUTCMonth(), base.getUTCDate() - base.getUTCDay())
  );

  const rowsByIso = new Map<string, DatabaseRow[]>();
  const unscheduledRows: DatabaseRow[] = [];
  for (const row of rows) {
    if (row.deleted) continue;
    const iso = extractRowIsoDate(row, datePropId);
    if (!iso) {
      unscheduledRows.push(row);
      continue;
    }
    const bucket = rowsByIso.get(iso) ?? [];
    bucket.push(row);
    rowsByIso.set(iso, bucket);
  }

  const cells: CalendarDayCell[] = [];
  for (let i = 0; i < 7; i += 1) {
    const dt = new Date(
      Date.UTC(weekStart.getUTCFullYear(), weekStart.getUTCMonth(), weekStart.getUTCDate() + i)
    );
    const dateIso = formatUtcIsoDate(dt);
    cells.push({
      dateIso,
      dayOfMonth: dt.getUTCDate(),
      isCurrentMonth: true,
      isToday: dateIso === todayIso,
      rows: rowsByIso.get(dateIso) ?? [],
    });
  }

  const endDt = new Date(
    Date.UTC(weekStart.getUTCFullYear(), weekStart.getUTCMonth(), weekStart.getUTCDate() + 6)
  );
  const startMonth = MONTH_NAMES[weekStart.getUTCMonth()].slice(0, 3);
  const endMonth = MONTH_NAMES[endDt.getUTCMonth()].slice(0, 3);
  const headerLabel =
    startMonth === endMonth
      ? `${startMonth} ${weekStart.getUTCDate()}–${endDt.getUTCDate()}, ${endDt.getUTCFullYear()}`
      : `${startMonth} ${weekStart.getUTCDate()} – ${endMonth} ${endDt.getUTCDate()}, ${endDt.getUTCFullYear()}`;

  return {
    cells,
    unscheduledRows,
    headerLabel,
  };
}

// ============================================================================
// 5. Hierarchical Sub-Items & Timeline Dependencies
// ============================================================================

export interface FlattenedSubItemRow {
  row: DatabaseRow;
  depth: number;
  childCount: number;
  hasChildren: boolean;
  isCollapsed: boolean;
}

export function flattenHierarchicalRows(
  orderedRows: readonly DatabaseRow[],
  collapsedRowIds: ReadonlySet<string> = new Set()
): FlattenedSubItemRow[] {
  const activeRows = orderedRows.filter((r) => !r.deleted);
  const byId = new Map<string, DatabaseRow>();
  for (const r of activeRows) byId.set(r.id, r);

  const childrenMap = new Map<string, DatabaseRow[]>();
  const roots: DatabaseRow[] = [];

  const isSafeParent = (row: DatabaseRow, parentId: string): boolean => {
    if (!parentId || parentId === row.id || !byId.has(parentId)) return false;
    const seen = new Set<string>([row.id]);
    let cur: DatabaseRow | undefined = byId.get(parentId);
    let depth = 0;
    while (cur) {
      if (seen.has(cur.id) || depth > 6) return false;
      seen.add(cur.id);
      depth += 1;
      cur = cur.parentRowId ? byId.get(cur.parentRowId) : undefined;
    }
    return true;
  };

  for (const r of activeRows) {
    if (r.parentRowId && isSafeParent(r, r.parentRowId)) {
      const list = childrenMap.get(r.parentRowId) ?? [];
      list.push(r);
      childrenMap.set(r.parentRowId, list);
    } else {
      roots.push(r);
    }
  }

  const out: FlattenedSubItemRow[] = [];
  const walk = (row: DatabaseRow, depth: number) => {
    const kids = childrenMap.get(row.id) ?? [];
    const isCollapsed = collapsedRowIds.has(row.id);
    out.push({
      row,
      depth,
      childCount: kids.length,
      hasChildren: kids.length > 0,
      isCollapsed,
    });
    if (!isCollapsed && depth < 6) {
      for (const child of kids) {
        walk(child, depth + 1);
      }
    }
  };

  for (const root of roots) {
    walk(root, 0);
  }

  return out;
}

export interface TimelineDependencyEdge {
  blockerRowId: string;
  dependentRowId: string;
}

export function computeTimelineDependencies(
  rows: readonly DatabaseRow[]
): TimelineDependencyEdge[] {
  const activeIds = new Set(rows.filter((r) => !r.deleted).map((r) => r.id));
  const edges: TimelineDependencyEdge[] = [];
  for (const r of rows) {
    if (r.deleted || !Array.isArray(r.blockedByRowIds)) continue;
    for (const blockerId of r.blockedByRowIds) {
      if (blockerId && blockerId !== r.id && activeIds.has(blockerId)) {
        edges.push({
          blockerRowId: blockerId,
          dependentRowId: r.id,
        });
      }
    }
  }
  return edges;
}

// ============================================================================
// 6. Bidirectional (Two-Way) Relation Reciprocal Sync Math
// ============================================================================

export interface ReciprocalRowRelationUpdate {
  rowId: string;
  nextLinkedIds: string[];
}

export function computeBidirectionalRelationPatch(params: {
  sourceRowId: string;
  previousValue: PropertyValue | undefined;
  nextValue: PropertyValue | undefined;
  targetRows: Record<string, DatabaseRow>;
  pairedTargetPropId: string;
}): ReciprocalRowRelationUpdate[] {
  const { sourceRowId, previousValue, nextValue, targetRows, pairedTargetPropId } = params;
  if (!sourceRowId || !pairedTargetPropId) return [];

  const prevSet = new Set(normalizeRelationIds(previousValue));
  const nextSet = new Set(normalizeRelationIds(nextValue));
  const updates: ReciprocalRowRelationUpdate[] = [];

  // Target rows newly linked -> ensure sourceRowId is present
  for (const addedTargetId of nextSet) {
    const targetRow = targetRows[addedTargetId];
    if (!targetRow || targetRow.deleted) continue;
    const existingLinks = normalizeRelationIds(targetRow.properties[pairedTargetPropId]);
    if (!existingLinks.includes(sourceRowId)) {
      updates.push({
        rowId: addedTargetId,
        nextLinkedIds: [...existingLinks, sourceRowId],
      });
    }
  }

  // Target rows unlinked -> ensure sourceRowId is removed
  for (const prevTargetId of prevSet) {
    if (nextSet.has(prevTargetId)) continue;
    const targetRow = targetRows[prevTargetId];
    if (!targetRow || targetRow.deleted) continue;
    const existingLinks = normalizeRelationIds(targetRow.properties[pairedTargetPropId]);
    if (existingLinks.includes(sourceRowId)) {
      updates.push({
        rowId: prevTargetId,
        nextLinkedIds: existingLinks.filter((id) => id !== sourceRowId),
      });
    }
  }

  return updates;
}

// ============================================================================
// 7. Auto-Incrementing `unique_id`, 3-Bucket Status Groups & Form Validation
// ============================================================================

export function allocateNextUniqueId(
  database: NotionDatabase,
  prop: DatabaseProperty
): { formattedId: string; nextSeq: number } {
  const rawPrefix = (prop.uniqueIdPrefix ?? '').trim().replace(/-+$/g, '').toUpperCase();
  let maxObserved = database.nextUniqueIdSeq ?? 0;

  for (const r of Object.values(database.rows)) {
    const val = String(r.properties[prop.id] ?? '').trim();
    if (!val) continue;
    const numMatch = val.match(/(\d+)\s*$/);
    if (numMatch) {
      const parsed = Number.parseInt(numMatch[1], 10);
      if (Number.isFinite(parsed) && parsed > maxObserved) {
        maxObserved = parsed;
      }
    }
  }

  const nextSeq = maxObserved + 1;
  const formattedId = rawPrefix ? `${rawPrefix}-${nextSeq}` : String(nextSeq);
  return { formattedId, nextSeq };
}

export function classifyStatusGroup(
  statusValue: string | undefined | null,
  groups?: DatabaseStatusGroups
): 'todo' | 'inProgress' | 'complete' {
  const val = String(statusValue ?? '').trim();
  const lower = val.toLowerCase();

  if (groups) {
    if (groups.complete.some((s) => s.toLowerCase() === lower)) return 'complete';
    if (groups.inProgress.some((s) => s.toLowerCase() === lower)) return 'inProgress';
    if (groups.todo.some((s) => s.toLowerCase() === lower)) return 'todo';
  }

  if (['done', 'shipped', 'completed', 'complete', 'verified', 'closed', 'resolved'].includes(lower)) {
    return 'complete';
  }
  if (['in progress', 'active', 'doing', 'review', 'in review', 'testing', 'claimed'].includes(lower)) {
    return 'inProgress';
  }
  return 'todo';
}

export type FormValidationResult =
  | {
      ok: true;
      cleanedProperties: Record<string, PropertyValue>;
    }
  | {
      ok: false;
      fieldErrors: Record<string, string>;
    };

export function validateDatabaseFormSubmission(
  database: NotionDatabase,
  draftValues: Record<string, PropertyValue>,
  formConfig?: DatabaseFormConfig
): FormValidationResult {
  const fieldErrors: Record<string, string> = {};
  const cleanedProperties: Record<string, PropertyValue> = {};

  const titleProp = database.properties.find((p) => p.type === 'title') ?? database.properties[0];
  const requiredSet = new Set<string>(formConfig?.requiredPropIds ?? []);
  if (titleProp) requiredSet.add(titleProp.id);

  const hiddenSet = new Set<string>(formConfig?.hiddenPropIds ?? []);

  for (const prop of database.properties) {
    if (
      prop.type === 'formula' ||
      prop.type === 'rollup' ||
      prop.type === 'button' ||
      prop.type === 'unique_id' ||
      prop.type === 'created_time' ||
      prop.type === 'last_edited_time'
    ) {
      continue;
    }

    if (hiddenSet.has(prop.id) && prop.id !== titleProp?.id) {
      continue;
    }

    const raw = draftValues[prop.id];
    const isRequired = requiredSet.has(prop.id);

    if (prop.type === 'checkbox') {
      const boolVal = Boolean(raw);
      if (isRequired && !boolVal) {
        fieldErrors[prop.id] = `${prop.name} must be checked.`;
      }
      cleanedProperties[prop.id] = boolVal;
      continue;
    }

    if (prop.type === 'multi_select' || prop.type === 'relation' || prop.type === 'files') {
      const list = Array.isArray(raw)
        ? raw.map((v) => String(v).trim()).filter(Boolean)
        : String(raw ?? '')
            .split(',')
            .map((v) => v.trim())
            .filter(Boolean);

      if (isRequired && list.length === 0) {
        fieldErrors[prop.id] = `${prop.name} is required.`;
        continue;
      }

      if (prop.type === 'files') {
        for (const item of list) {
          if (/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(item) && !/^https?:\/\//i.test(item)) {
            fieldErrors[prop.id] = `${prop.name} only accepts https:// or http:// file links.`;
            break;
          }
        }
      }

      if (list.length > 0) {
        cleanedProperties[prop.id] = list;
      }
      continue;
    }

    if (prop.type === 'number') {
      const str = String(raw ?? '').trim();
      if (!str) {
        if (isRequired) fieldErrors[prop.id] = `${prop.name} is required.`;
        continue;
      }
      const num = Number(str);
      if (!Number.isFinite(num)) {
        fieldErrors[prop.id] = `${prop.name} must be a valid number.`;
        continue;
      }
      cleanedProperties[prop.id] = num;
      continue;
    }

    const text = String(raw ?? '').trim();
    if (!text) {
      if (isRequired) {
        fieldErrors[prop.id] = `${prop.name} is required.`;
      }
      continue;
    }

    if (prop.type === 'email' && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(text)) {
      fieldErrors[prop.id] = `Enter a valid email address for ${prop.name}.`;
      continue;
    }

    if (prop.type === 'url') {
      const checked = sanitizeAndClassifyEmbedUrl(text, 'bookmark');
      if (!checked.ok) {
        fieldErrors[prop.id] = checked.error;
        continue;
      }
      cleanedProperties[prop.id] = checked.safeUrl;
      continue;
    }

    cleanedProperties[prop.id] = text;
  }

  if (Object.keys(fieldErrors).length > 0) {
    return { ok: false, fieldErrors };
  }

  return { ok: true, cleanedProperties };
}

// ============================================================================
// 8. Linked Database Saved Views Migration & Resolution
// ============================================================================

export function resolveLinkedDatabaseSavedViews(
  config: LinkedDatabaseViewConfig,
  sourceDb?: NotionDatabase
): { views: DatabaseSavedView[]; activeView: DatabaseSavedView } {
  if (config.savedViews && config.savedViews.length > 0) {
    const active =
      config.savedViews.find((v) => v.id === config.activeViewId) ?? config.savedViews[0];
    return { views: config.savedViews, activeView: active };
  }

  // Migrate legacy single-filter / single-sort inline linked view config seamlessly
  const legacyFilters =
    config.filterPropId && config.filterValue
      ? [
          {
            id: 'legacy_filter_1',
            propId: config.filterPropId,
            operator: 'equals' as const,
            value: config.filterValue,
          },
        ]
      : [];

  const legacySorts = config.sortPropId
    ? [
        {
          id: 'legacy_sort_1',
          propId: config.sortPropId,
          direction: config.sortDir ?? ('asc' as const),
        },
      ]
    : [];

  const defaultView: DatabaseSavedView = {
    id: 'linked_view_default',
    name: config.titleOverride ? 'Synced view' : 'All items',
    layout: config.viewType || 'table',
    filterConjunction: 'and',
    filters: legacyFilters,
    sorts: legacySorts,
    groupByPropertyId: sourceDb?.groupByPropertyId,
    hiddenPropertyIds: config.hiddenPropertyIds,
  };

  return {
    views: [defaultView],
    activeView: defaultView,
  };
}
