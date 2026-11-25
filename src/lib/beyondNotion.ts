import type {
  ButtonAutomationAction,
  ButtonAutomationCondition,
  ButtonAutomationSpec,
  CanvasInkPoint,
  DatabaseProperty,
  DatabaseRow,
  NotionBlock,
  NotionDatabase,
  NotionPage,
  ObjectTypeId,
  PropertyValue,
  RollupAggregationType,
  ScopedShareConfig,
  SpatialBox,
} from '../types/notion';
import { getOrderedBlocks, getOrderedRows } from './crdt';
import { evaluateDatabaseFormula } from './notionFeatures';

// ============================================================================
// 1. Cross-Database Relations & Cycle-Safe Multi-Hop Rollups
// ============================================================================

export function normalizeRelationIds(value: PropertyValue | undefined): string[] {
  if (Array.isArray(value)) {
    return value.map((v) => String(v).trim()).filter(Boolean);
  }
  if (typeof value === 'string' && value.trim()) {
    return value
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
  }
  return [];
}

export function getRowDisplayTitle(row: DatabaseRow, database: NotionDatabase): string {
  const titleProp = database.properties.find((p) => p.type === 'title') ?? database.properties[0];
  if (!titleProp) return 'Untitled';
  const raw = row.properties[titleProp.id];
  const text = Array.isArray(raw) ? raw.join(', ') : String(raw ?? '').trim();
  return text || 'Untitled';
}

export function resolveRelatedRows(
  prop: DatabaseProperty,
  row: DatabaseRow,
  allPages: Record<string, NotionPage>
): { targetPage: NotionPage | null; targetDb: NotionDatabase | null; rows: DatabaseRow[] } {
  const targetPageId = prop.relationDatabasePageId;
  if (!targetPageId) {
    return { targetPage: null, targetDb: null, rows: [] };
  }
  const targetPage = allPages[targetPageId];
  if (!targetPage || targetPage.isTrashed || !targetPage.database) {
    return { targetPage: null, targetDb: null, rows: [] };
  }
  const targetDb = targetPage.database;
  const ids = normalizeRelationIds(row.properties[prop.id]);
  const rows: DatabaseRow[] = [];
  for (const id of ids) {
    const found = targetDb.rows[id];
    if (found && !found.deleted) {
      rows.push(found);
    }
  }
  return { targetPage, targetDb, rows };
}

export function formatRollupNumber(
  num: number,
  format?: 'number' | 'currency' | 'percent'
): string {
  if (!Number.isFinite(num)) return '0';
  const rounded = Math.round(num * 100) / 100;
  if (format === 'currency') {
    return `$${rounded.toLocaleString('en-US', { minimumFractionDigits: 0, maximumFractionDigits: 2 })}`;
  }
  if (format === 'percent') {
    return `${Math.round(num * 10) / 10}%`;
  }
  return rounded.toLocaleString('en-US', { maximumFractionDigits: 2 });
}

const MAX_ROLLUP_DEPTH = 4;

/**
 * Evaluates a cross-database `rollup` property with multi-hop support (rollups of rollups
 * and rollups of formulas) and deterministic cycle detection.
 */
export function evaluateRollupProperty(
  prop: DatabaseProperty,
  row: DatabaseRow,
  database: NotionDatabase,
  allPages: Record<string, NotionPage>,
  visited: Set<string> = new Set(),
  depth = 0
): { raw: number | string; formatted: string } {
  if (depth > MAX_ROLLUP_DEPTH) {
    return { raw: 0, formatted: '#MAX_DEPTH' };
  }

  const visitKey = `${database.id}:${prop.id}:${row.id}`;
  if (visited.has(visitKey)) {
    return { raw: 0, formatted: '#CYCLE' };
  }

  const nextVisited = new Set(visited);
  nextVisited.add(visitKey);

  const relationProp = database.properties.find(
    (p) => p.id === prop.rollupRelationPropId && p.type === 'relation'
  );
  if (!relationProp) {
    return { raw: 0, formatted: '—' };
  }

  const { targetDb, rows: relatedRows } = resolveRelatedRows(relationProp, row, allPages);
  if (!targetDb) {
    return { raw: 0, formatted: '—' };
  }

  const agg: RollupAggregationType = prop.rollupAggregation ?? 'count';
  if (agg === 'count') {
    return {
      raw: relatedRows.length,
      formatted: formatRollupNumber(relatedRows.length, prop.format),
    };
  }

  if (relatedRows.length === 0) {
    return {
      raw: agg === 'list_titles' ? '' : 0,
      formatted: agg === 'list_titles' ? '—' : formatRollupNumber(0, prop.format),
    };
  }

  const targetProp =
    targetDb.properties.find((p) => p.id === prop.rollupTargetPropId) ??
    targetDb.properties.find((p) => p.name.toLowerCase() === (prop.rollupTargetPropId ?? '').toLowerCase()) ??
    targetDb.properties.find((p) => p.type === 'title');

  if (agg === 'list_titles') {
    const titles = relatedRows.map((r) => {
      if (!targetProp || targetProp.type === 'title') {
        return getRowDisplayTitle(r, targetDb);
      }
      if (targetProp.type === 'rollup') {
        return evaluateRollupProperty(targetProp, r, targetDb, allPages, nextVisited, depth + 1).formatted;
      }
      const v = r.properties[targetProp.id];
      return Array.isArray(v) ? v.join(', ') : String(v ?? '');
    }).filter(Boolean);
    const joined = titles.join(', ');
    return { raw: joined, formatted: joined || '—' };
  }

  if (agg === 'percent_checked') {
    let checkedCount = 0;
    for (const r of relatedRows) {
      if (!targetProp) continue;
      const v = r.properties[targetProp.id];
      const isDone =
        v === true ||
        ['shipped', 'done', 'completed', 'verified', 'yes', 'true'].includes(
          String(v ?? '').toLowerCase()
        );
      if (isDone) checkedCount += 1;
    }
    const pct = Math.round((checkedCount / relatedRows.length) * 1000) / 10;
    return { raw: pct, formatted: `${pct}%` };
  }

  // Numeric aggregations: sum, avg, min, max (supports nested rollup & formula targets)
  const nums: number[] = [];
  for (const r of relatedRows) {
    if (!targetProp) continue;
    let candidate: unknown;
    if (targetProp.type === 'rollup') {
      candidate = evaluateRollupProperty(targetProp, r, targetDb, allPages, nextVisited, depth + 1).raw;
    } else if (targetProp.type === 'formula') {
      const ctxRow = buildRowFormulaContext(r, targetDb, allPages, nextVisited, depth + 1);
      const evaluated = evaluateDatabaseFormula(targetProp.formula ?? '', ctxRow, targetDb.properties);
      candidate = Number(String(evaluated).replace(/[$,%]/g, ''));
    } else {
      candidate = r.properties[targetProp.id];
    }
    const n = Number(candidate);
    if (Number.isFinite(n)) {
      nums.push(n);
    }
  }

  if (nums.length === 0) {
    return { raw: 0, formatted: formatRollupNumber(0, prop.format) };
  }

  let result = 0;
  if (agg === 'sum') {
    result = nums.reduce((acc, n) => acc + n, 0);
  } else if (agg === 'avg') {
    result = nums.reduce((acc, n) => acc + n, 0) / nums.length;
  } else if (agg === 'min') {
    result = Math.min(...nums);
  } else if (agg === 'max') {
    result = Math.max(...nums);
  }

  const rounded = Math.round(result * 100) / 100;
  return {
    raw: rounded,
    formatted: formatRollupNumber(rounded, prop.format ?? (targetProp?.format)),
  };
}

/**
 * Returns a shallow clone of `row` with `rollup`, `relation`, `created_time`, and
 * `last_edited_time` columns pre-evaluated into `row.properties` so `evaluateDatabaseFormula`
 * can reference `prop("Rollup Name")`, `count(prop("Relation"))`, etc. directly with zero eval.
 */
export function buildRowFormulaContext(
  row: DatabaseRow,
  database: NotionDatabase,
  allPages?: Record<string, NotionPage>,
  visited?: Set<string>,
  depth = 0
): DatabaseRow {
  const enrichedProps: Record<string, PropertyValue> = { ...row.properties };
  let mutated = false;

  for (const prop of database.properties) {
    if (prop.type === 'created_time' && !enrichedProps[prop.id] && row.createdAt) {
      enrichedProps[prop.id] = new Date(row.createdAt).toISOString().slice(0, 10);
      mutated = true;
    } else if (prop.type === 'last_edited_time' && !enrichedProps[prop.id] && row.updatedAt) {
      enrichedProps[prop.id] = new Date(row.updatedAt).toISOString().slice(0, 10);
      mutated = true;
    } else if (prop.type === 'rollup' && allPages) {
      const res = evaluateRollupProperty(prop, row, database, allPages, visited ?? new Set(), depth);
      enrichedProps[prop.id] = res.raw;
      mutated = true;
    } else if (prop.type === 'relation' && allPages) {
      const resolved = resolveRelatedRows(prop, row, allPages);
      if (resolved.targetDb) {
        enrichedProps[prop.id] = resolved.rows.map((r) => getRowDisplayTitle(r, resolved.targetDb!));
        mutated = true;
      }
    }
  }

  if (!mutated) return row;
  return {
    ...row,
    properties: enrichedProps,
  };
}

// ============================================================================
// 2. Programmable Action Buttons & Conditional Rules Engine (Zero-Eval)
// ============================================================================

export function evaluateButtonCondition(
  condition: ButtonAutomationCondition | undefined,
  row?: DatabaseRow,
  page?: NotionPage
): boolean {
  if (!condition || condition.operator === 'always') return true;

  let actual: PropertyValue | undefined;
  if (row && condition.propId) {
    actual = row.properties[condition.propId];
    if (actual === undefined && page?.database) {
      const byName = page.database.properties.find(
        (p) => p.name.toLowerCase() === condition.propId!.toLowerCase()
      );
      if (byName) actual = row.properties[byName.id];
    }
  } else if (page && condition.propId) {
    actual = page.objectProperties?.[condition.propId];
  }

  const expected = condition.value;
  switch (condition.operator) {
    case 'is_checked':
      return actual === true || String(actual ?? '').toLowerCase() === 'true';
    case 'is_unchecked':
      return actual !== true && String(actual ?? '').toLowerCase() !== 'true';
    case 'equals':
      return String(actual ?? '').toLowerCase() === String(expected ?? '').toLowerCase();
    case 'not_equals':
      return String(actual ?? '').toLowerCase() !== String(expected ?? '').toLowerCase();
    case 'greater_than':
      return Number(actual ?? 0) > Number(expected ?? 0);
    case 'less_than':
      return Number(actual ?? 0) < Number(expected ?? 0);
    default:
      return true;
  }
}

export function planButtonExecution(
  spec: ButtonAutomationSpec,
  context: { row?: DatabaseRow; page?: NotionPage }
): { matched: boolean; actionsToRun: ButtonAutomationAction[] } {
  const matched = evaluateButtonCondition(spec.condition, context.row, context.page);
  const actionsToRun = matched ? spec.actions : (spec.elseActions ?? []);
  return { matched, actionsToRun };
}

export function interpolateButtonTemplate(
  template: string,
  context: { row?: DatabaseRow; database?: NotionDatabase; page?: NotionPage; nowIso?: string }
): string {
  const dateStr = (context.nowIso ?? new Date().toISOString()).slice(0, 10);
  const rowTitle =
    context.row && context.database ? getRowDisplayTitle(context.row, context.database) : '';
  const pageTitle = context.page?.title ?? 'Untitled';
  return template
    .replace(/\{\{date\}\}/gi, dateStr)
    .replace(/\{\{row\.title\}\}/gi, rowTitle)
    .replace(/\{\{page\.title\}\}/gi, pageTitle);
}

// ============================================================================
// 3. Interactive CRDT Synced Blocks Lookup
// ============================================================================

export interface SyncedBlockLocation {
  pageId: string;
  pageTitle: string;
  pageIcon: string;
  blockId: string;
}

export function findSyncedBlockLocations(
  pages: Record<string, NotionPage>,
  syncGroupId: string | undefined
): SyncedBlockLocation[] {
  if (!syncGroupId) return [];
  const locations: SyncedBlockLocation[] = [];
  for (const page of Object.values(pages)) {
    if (page.isTrashed) continue;
    for (const block of Object.values(page.blocks)) {
      if (!block.deleted && block.syncGroupId === syncGroupId) {
        locations.push({
          pageId: page.id,
          pageTitle: page.title || 'Untitled',
          pageIcon: page.icon || '📄',
          blockId: block.id,
        });
      }
    }
  }
  return locations;
}

// ============================================================================
// 4. Daily Notes & Calendar Timeline + Typed Objects & Custom Schemas
// ============================================================================

export function formatDailyDateKey(input: Date | number = new Date()): string {
  const d = typeof input === 'number' ? new Date(input) : input;
  const year = d.getFullYear();
  const month = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

export function formatDailyNoteTitle(dateKey: string): string {
  return `Daily Note · ${dateKey}`;
}

export function getRecentDateKeys(anchorDateKey: string, daysBack = 5, daysForward = 2): string[] {
  const parts = anchorDateKey.split('-').map((p) => Number.parseInt(p, 10));
  const base =
    parts.length === 3 && parts.every((n) => Number.isFinite(n))
      ? new Date(parts[0], parts[1] - 1, parts[2], 12, 0, 0)
      : new Date();

  const keys: string[] = [];
  for (let offset = -daysBack; offset <= daysForward; offset += 1) {
    const cur = new Date(base.getTime());
    cur.setDate(base.getDate() + offset);
    keys.push(formatDailyDateKey(cur));
  }
  return keys;
}

export interface DailyTimelineSummary {
  dateKey: string;
  dailyPage: NotionPage | null;
  touchedPages: NotionPage[];
  dueRows: Array<{
    pageId: string;
    pageTitle: string;
    pageIcon: string;
    rowId: string;
    rowTitle: string;
    status: string;
  }>;
}

export function collectDailyTimeline(
  pages: Record<string, NotionPage>,
  dateKey: string
): DailyTimelineSummary {
  let dailyPage: NotionPage | null = null;
  const touchedPages: NotionPage[] = [];
  const dueRows: DailyTimelineSummary['dueRows'] = [];

  for (const page of Object.values(pages)) {
    if (page.isTrashed) continue;

    if (
      page.dailyDate === dateKey ||
      (page.objectType === 'daily_note' && page.title.includes(dateKey))
    ) {
      dailyPage = page;
    } else {
      const updatedKey = formatDailyDateKey(page.updatedAt);
      const createdKey = formatDailyDateKey(page.createdAt);
      if (updatedKey === dateKey || createdKey === dateKey) {
        touchedPages.push(page);
      }
    }

    if (page.database) {
      const dateProps = page.database.properties.filter((p) => p.type === 'date');
      const statusProp = page.database.properties.find(
        (p) => p.type === 'status' || p.type === 'select'
      );
      if (dateProps.length > 0) {
        for (const row of getOrderedRows(page.database)) {
          const matchesDate = dateProps.some(
            (dp) => String(row.properties[dp.id] ?? '').slice(0, 10) === dateKey
          );
          if (matchesDate) {
            dueRows.push({
              pageId: page.id,
              pageTitle: page.title || 'Untitled',
              pageIcon: page.icon || '🗂️',
              rowId: row.id,
              rowTitle: getRowDisplayTitle(row, page.database),
              status: statusProp ? String(row.properties[statusProp.id] ?? 'Planned') : 'Scheduled',
            });
          }
        }
      }
    }
  }

  touchedPages.sort((a, b) => b.updatedAt - a.updatedAt);
  return { dateKey, dailyPage, touchedPages, dueRows };
}

export interface ObjectSchemaField {
  key: string;
  label: string;
  inputType: 'text' | 'date' | 'select' | 'url';
  options?: string[];
  placeholder?: string;
}

export interface ObjectTypeDefinition {
  id: ObjectTypeId;
  label: string;
  pluralLabel: string;
  icon: string;
  description: string;
  fields: ObjectSchemaField[];
}

export const OBJECT_TYPE_DEFINITIONS: ObjectTypeDefinition[] = [
  {
    id: 'person',
    label: 'Person',
    pluralLabel: 'People',
    icon: '👤',
    description: 'Contacts, collaborators, stakeholders, and engineering owners.',
    fields: [
      { key: 'role', label: 'Role', inputType: 'text', placeholder: 'Staff Systems Engineer' },
      { key: 'organization', label: 'Team / Org', inputType: 'text', placeholder: 'Platform Core' },
      { key: 'email', label: 'Email / Handle', inputType: 'text', placeholder: 'elena@folio.local' },
      {
        key: 'cadence',
        label: 'Sync Cadence',
        inputType: 'select',
        options: ['Weekly 1:1', 'Biweekly', 'Monthly', 'Ad-hoc'],
      },
    ],
  },
  {
    id: 'meeting',
    label: 'Meeting',
    pluralLabel: 'Meetings',
    icon: '📋',
    description: 'Structured syncs with date, attendees, facilitator, and outcome.',
    fields: [
      { key: 'date', label: 'Meeting Date', inputType: 'date' },
      { key: 'attendees', label: 'Attendees', inputType: 'text', placeholder: 'Elena, Marcus, Priya' },
      { key: 'facilitator', label: 'Facilitator', inputType: 'text', placeholder: 'Elena M.' },
      {
        key: 'outcome',
        label: 'Outcome',
        inputType: 'select',
        options: ['Scheduled', 'Aligned', 'Action Items Open', 'Follow-up Needed'],
      },
    ],
  },
  {
    id: 'project',
    label: 'Project',
    pluralLabel: 'Projects',
    icon: '🚀',
    description: 'Active initiatives with accountable owner, outcome, next action, blockers, and evidence.',
    fields: [
      { key: 'owner', label: 'Accountable Owner', inputType: 'text', placeholder: 'Riley' },
      {
        key: 'status',
        label: 'Stage',
        inputType: 'select',
        options: ['Discovery', 'Active Build', 'Stabilizing', 'Shipped'],
      },
      {
        key: 'outcome',
        label: 'One-Sentence Outcome',
        inputType: 'text',
        placeholder: 'Cut over daily workspace with zero-downtime overlapping releases.',
      },
      {
        key: 'currentWorkItemId',
        label: 'Current Work Item ID',
        inputType: 'text',
        placeholder: 'page_runtime_check_spec',
      },
      {
        key: 'nextAction',
        label: 'Next Action',
        inputType: 'text',
        placeholder: 'Run live runtime check once 98bd68a deploys',
      },
      {
        key: 'nextActionOwner',
        label: 'Next Action Owner',
        inputType: 'text',
        placeholder: 'Riley',
      },
      {
        key: 'nextActionTargetId',
        label: 'Next Action Target ID',
        inputType: 'text',
        placeholder: 'page_runtime_check_spec',
      },
      {
        key: 'blockerSummary',
        label: 'Visible Blocker',
        inputType: 'text',
        placeholder: 'Test server still running build 84c102e',
      },
      {
        key: 'blockerDependencyId',
        label: 'Blocker Dependency ID',
        inputType: 'text',
        placeholder: 'page_runtime_check_spec',
      },
      {
        key: 'blockerUnblocker',
        label: 'Who Can Move It',
        inputType: 'text',
        placeholder: 'Riley',
      },
      {
        key: 'repositoryUrl',
        label: 'Repository URL',
        inputType: 'url',
        placeholder: 'https://github.com/...',
      },
      { key: 'targetDate', label: 'Target Date', inputType: 'date' },
      { key: 'horizon', label: 'Horizon', inputType: 'select', options: ['Q4 2026', 'Q1 2027', 'H1 2027'] },
    ],
  },
  {
    id: 'decision',
    label: 'Decision / RFC',
    pluralLabel: 'Decisions & RFCs',
    icon: '📐',
    description: 'Short decision records with owner, choice, rationale, alternatives, and lineage.',
    fields: [
      {
        key: 'status',
        label: 'Decision Status',
        inputType: 'select',
        options: ['Proposed', 'Accepted', 'Superseded', 'Archived'],
      },
      { key: 'deciders', label: 'Owner / Deciders', inputType: 'text', placeholder: 'Riley' },
      { key: 'choice', label: 'Chosen Direction', inputType: 'text', placeholder: 'Require live browser + WSS check before release' },
      { key: 'rationale', label: 'Rationale', inputType: 'text', placeholder: 'Compile-only checks missed reverse-proxy WebSocket port mismatch' },
      { key: 'alternativesConsidered', label: 'Alternatives Considered', inputType: 'text', placeholder: 'Curl-only HTTP health check' },
      { key: 'supersedesDecisionId', label: 'Supersedes Decision ID', inputType: 'text', placeholder: 'page_dec_compile_only' },
      { key: 'effectiveDate', label: 'Effective Date', inputType: 'date' },
      { key: 'impact', label: 'Impact Scope', inputType: 'select', options: ['High', 'Medium', 'Localized'] },
    ],
  },
  {
    id: 'research',
    label: 'Research Note',
    pluralLabel: 'Research Notes',
    icon: '🧪',
    description: 'Literature notes, benchmarks, and synthesized findings.',
    fields: [
      { key: 'topic', label: 'Domain', inputType: 'text', placeholder: 'Local-First CRDTs' },
      { key: 'sourceUrl', label: 'Primary Source URL', inputType: 'url', placeholder: 'https://...' },
      {
        key: 'confidence',
        label: 'Confidence',
        inputType: 'select',
        options: ['Verified', 'Working Hypothesis', 'Exploratory'],
      },
    ],
  },
  {
    id: 'daily_note',
    label: 'Daily Note',
    pluralLabel: 'Daily Notes',
    icon: '📅',
    description: 'Date-anchored daily log and focus plan.',
    fields: [
      { key: 'focus', label: 'Primary Focus', inputType: 'text', placeholder: 'Ship consent clock + rollups' },
      {
        key: 'energy',
        label: 'Workload',
        inputType: 'select',
        options: ['Deep Work', 'Balanced', 'Meeting-Heavy', 'Light'],
      },
    ],
  },
  {
    id: 'skill',
    label: 'Skill',
    pluralLabel: 'Skills',
    icon: '⚡',
    description: 'Reusable agent procedure and prompt standard exposed to connected MCP agents.',
    fields: [
      { key: 'description', label: 'Description', inputType: 'text', placeholder: 'Reusable standard or agent instruction' },
      { key: 'files', label: 'Files', inputType: 'text', placeholder: 'Reference spec or attachment' },
    ],
  },
];

export function getObjectTypeDefinition(
  objectType: ObjectTypeId | undefined
): ObjectTypeDefinition | null {
  if (!objectType || objectType === 'page') return null;
  return OBJECT_TYPE_DEFINITIONS.find((d) => d.id === objectType) ?? null;
}

export function filterPagesByObjectType(
  pages: Record<string, NotionPage>,
  objectType: ObjectTypeId | 'all'
): NotionPage[] {
  const live = Object.values(pages).filter((p) => !p.isTrashed);
  const filtered =
    objectType === 'all'
      ? live.filter((p) => Boolean(p.objectType && p.objectType !== 'page'))
      : live.filter((p) => p.objectType === objectType);
  return filtered.sort((a, b) => b.updatedAt - a.updatedAt);
}

// ============================================================================
// 5. View-Scoped & Property-Masked E2EE Snapshot Builder (Zero-Leak Client)
// ============================================================================

export interface ScopedPublicBlock {
  type: NotionBlock['type'];
  content: string;
  checked?: boolean;
  icon?: string;
  language?: string;
  toggleBody?: string;
  textAlign?: NotionBlock['textAlign'];
  columns?: NotionBlock['columns'];
}

export interface ScopedPublicDatabase {
  title: string;
  icon: string;
  properties: Array<{ id: string; name: string; type: string }>;
  rows: Array<{ id: string; properties: Record<string, PropertyValue> }>;
}

export interface ScopedSnapshotPayload {
  title: string;
  icon: string;
  cover?: string | null;
  tags: string[];
  publishedAt: string;
  scopeSummary: {
    scopeMode: ScopedShareConfig['scopeMode'];
    includedColumns: number;
    maskedColumns: number;
    includedRows: number;
  };
  blocks: ScopedPublicBlock[];
  database?: ScopedPublicDatabase;
}

/**
 * Strips disallowed/sensitive columns and filtered rows in browser memory BEFORE
 * AES-256-GCM encryption so excluded fields never exist in the uploaded ciphertext
 * or the recipient's decrypted payload.
 */
export function buildScopedSnapshotPayload(
  page: NotionPage,
  config: ScopedShareConfig,
  allPages?: Record<string, NotionPage>,
  publishedAt = new Date().toISOString()
): ScopedSnapshotPayload {
  const includeBlocks = config.scopeMode !== 'database_view_only';
  const includeDatabase = config.scopeMode !== 'blocks_only' && Boolean(page.database);

  const blocks: ScopedPublicBlock[] = includeBlocks
    ? getOrderedBlocks(page)
        .filter((b) => b.type !== 'database')
        .map((b) => ({
          type: b.type,
          content: b.content,
          checked: b.checked,
          icon: b.icon,
          language: b.language,
          toggleBody: b.toggleBody,
          textAlign: b.textAlign,
          columns: b.columns ? b.columns.map((c) => ({ ...c })) : undefined,
        }))
    : [];

  let database: ScopedPublicDatabase | undefined;
  let includedColumns = 0;
  let maskedColumns = 0;
  let includedRows = 0;

  if (includeDatabase && page.database) {
    const db = page.database;
    const allowedSet = config.allowedPropertyIds
      ? new Set(config.allowedPropertyIds)
      : new Set(db.properties.filter((p) => !p.sensitive && p.type !== 'button').map((p) => p.id));

    // Always retain the title column unless explicitly excluded from a non-empty allowlist
    const allowedProps = db.properties.filter((p) => p.type !== 'button' && allowedSet.has(p.id));
    includedColumns = allowedProps.length;
    maskedColumns = Math.max(0, db.properties.filter((p) => p.type !== 'button').length - includedColumns);

    const statusProp = db.properties.find((p) => p.type === 'status' || p.type === 'select');
    const q = (config.searchQuery ?? '').trim().toLowerCase();
    const statusFilter = (config.statusFilter ?? '').trim();

    const sourceRows = getOrderedRows(db).filter((row) => {
      if (statusFilter && statusFilter !== 'all' && statusProp) {
        if (String(row.properties[statusProp.id] ?? '') !== statusFilter) {
          return false;
        }
      }
      if (q) {
        const matchesAllowed = allowedProps.some((ap) =>
          String(row.properties[ap.id] ?? '')
            .toLowerCase()
            .includes(q)
        );
        if (!matchesAllowed) return false;
      }
      return true;
    });

    const sanitizedRows: Array<{ id: string; properties: Record<string, PropertyValue> }> =
      sourceRows.map((row) => {
        const cleanProps: Record<string, PropertyValue> = {};
        const formulaRow = buildRowFormulaContext(row, db, allPages);

        for (const prop of allowedProps) {
          if (prop.type === 'formula') {
            // Materialize computed string so underlying masked input columns are never copied
            cleanProps[prop.id] = evaluateDatabaseFormula(prop.formula ?? '', formulaRow, db.properties);
          } else if (prop.type === 'rollup' && allPages) {
            cleanProps[prop.id] = evaluateRollupProperty(prop, row, db, allPages).formatted;
          } else if (prop.type === 'relation' && allPages) {
            const rel = resolveRelatedRows(prop, row, allPages);
            cleanProps[prop.id] = rel.targetDb
              ? rel.rows.map((r) => getRowDisplayTitle(r, rel.targetDb!)).join(', ')
              : normalizeRelationIds(row.properties[prop.id]).join(', ');
          } else {
            const val = row.properties[prop.id];
            if (val !== undefined) {
              cleanProps[prop.id] = Array.isArray(val) ? [...val] : val;
            }
          }
        }
        return {
          id: row.id,
          properties: cleanProps,
        };
      });

    includedRows = sanitizedRows.length;
    database = {
      title: db.title,
      icon: db.icon,
      properties: allowedProps.map((p) => ({
        id: p.id,
        name: p.name,
        // Computed values are pre-materialized as plain text so viewer needs zero access to masked columns
        type: p.type === 'formula' || p.type === 'rollup' || p.type === 'relation' ? 'text' : p.type,
      })),
      rows: sanitizedRows,
    };
  }

  return {
    title: page.title,
    icon: page.icon,
    cover: page.cover,
    tags: config.includeTags === false ? [] : [...(page.tags ?? [])],
    publishedAt,
    scopeSummary: {
      scopeMode: config.scopeMode,
      includedColumns,
      maskedColumns,
      includedRows,
    },
    blocks,
    database,
  };
}

// ============================================================================
// 6. Canvas Freehand Ink Paths, Smart Port Connectors & 10k Table Virtualizer
// ============================================================================

export function inkStrokeToSvgPath(points: readonly CanvasInkPoint[]): string {
  if (points.length === 0) return '';
  if (points.length === 1) {
    const p = points[0];
    return `M ${p.x.toFixed(1)} ${p.y.toFixed(1)} L ${(p.x + 0.5).toFixed(1)} ${(p.y + 0.5).toFixed(1)}`;
  }
  let d = `M ${points[0].x.toFixed(1)} ${points[0].y.toFixed(1)}`;
  for (let i = 1; i < points.length - 1; i += 1) {
    const cur = points[i];
    const next = points[i + 1];
    const midX = (cur.x + next.x) / 2;
    const midY = (cur.y + next.y) / 2;
    d += ` Q ${cur.x.toFixed(1)} ${cur.y.toFixed(1)} ${midX.toFixed(1)} ${midY.toFixed(1)}`;
  }
  const last = points[points.length - 1];
  d += ` L ${last.x.toFixed(1)} ${last.y.toFixed(1)}`;
  return d;
}

export type CardinalPort = 'top' | 'right' | 'bottom' | 'left';

interface PortAnchor {
  port: CardinalPort;
  x: number;
  y: number;
  nx: number;
  ny: number;
}

function getBoxPorts(box: SpatialBox): PortAnchor[] {
  const cx = box.x + box.width / 2;
  const cy = box.y + box.height / 2;
  return [
    { port: 'top', x: cx, y: box.y, nx: 0, ny: -1 },
    { port: 'right', x: box.x + box.width, y: cy, nx: 1, ny: 0 },
    { port: 'bottom', x: cx, y: box.y + box.height, nx: 0, ny: 1 },
    { port: 'left', x: box.x, y: cy, nx: -1, ny: 0 },
  ];
}

export function computeSmartConnectorPath(
  fromBox: SpatialBox,
  toBox: SpatialBox,
  routing: 'curved' | 'orthogonal' = 'curved'
): {
  pathD: string;
  midX: number;
  midY: number;
  fromPort: CardinalPort;
  toPort: CardinalPort;
} {
  const fromPorts = getBoxPorts(fromBox);
  const toPorts = getBoxPorts(toBox);

  let bestFrom = fromPorts[1];
  let bestTo = toPorts[3];
  let bestDist = Number.POSITIVE_INFINITY;

  for (const fp of fromPorts) {
    for (const tp of toPorts) {
      const dist = Math.hypot(tp.x - fp.x, tp.y - fp.y);
      if (dist < bestDist) {
        bestDist = dist;
        bestFrom = fp;
        bestTo = tp;
      }
    }
  }

  const midX = (bestFrom.x + bestTo.x) / 2;
  const midY = (bestFrom.y + bestTo.y) / 2;

  if (routing === 'orthogonal') {
    const pathD =
      Math.abs(bestFrom.nx) > 0
        ? `M ${bestFrom.x} ${bestFrom.y} L ${midX} ${bestFrom.y} L ${midX} ${bestTo.y} L ${bestTo.x} ${bestTo.y}`
        : `M ${bestFrom.x} ${bestFrom.y} L ${bestFrom.x} ${midY} L ${bestTo.x} ${midY} L ${bestTo.x} ${bestTo.y}`;
    return { pathD, midX, midY, fromPort: bestFrom.port, toPort: bestTo.port };
  }

  const tangent = Math.min(140, Math.max(44, bestDist * 0.42));
  const c1x = bestFrom.x + bestFrom.nx * tangent;
  const c1y = bestFrom.y + bestFrom.ny * tangent;
  const c2x = bestTo.x + bestTo.nx * tangent;
  const c2y = bestTo.y + bestTo.ny * tangent;
  const pathD = `M ${bestFrom.x} ${bestFrom.y} C ${c1x} ${c1y}, ${c2x} ${c2y}, ${bestTo.x} ${bestTo.y}`;

  return { pathD, midX, midY, fromPort: bestFrom.port, toPort: bestTo.port };
}

export interface VirtualWindowResult {
  startIndex: number;
  endIndex: number;
  topSpacerPx: number;
  bottomSpacerPx: number;
  renderedCount: number;
}

export function computeVirtualWindow(params: {
  totalCount: number;
  scrollTop: number;
  viewportHeight: number;
  rowHeight: number;
  overscan?: number;
}): VirtualWindowResult {
  const totalCount = Math.max(0, Math.floor(params.totalCount));
  const rowHeight = Math.max(24, params.rowHeight);
  const viewportHeight = Math.max(rowHeight, params.viewportHeight);
  const scrollTop = Math.max(0, params.scrollTop);
  const overscan = Math.max(2, params.overscan ?? 8);

  if (totalCount === 0) {
    return { startIndex: 0, endIndex: 0, topSpacerPx: 0, bottomSpacerPx: 0, renderedCount: 0 };
  }

  const firstVisible = Math.floor(scrollTop / rowHeight);
  const visibleCount = Math.ceil(viewportHeight / rowHeight);
  const startIndex = Math.max(0, firstVisible - overscan);
  const endIndex = Math.min(totalCount, firstVisible + visibleCount + overscan);
  const topSpacerPx = startIndex * rowHeight;
  const bottomSpacerPx = Math.max(0, (totalCount - endIndex) * rowHeight);

  return {
    startIndex,
    endIndex,
    topSpacerPx,
    bottomSpacerPx,
    renderedCount: endIndex - startIndex,
  };
}
