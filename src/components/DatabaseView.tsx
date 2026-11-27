import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  ArrowDownAZ,
  ArrowLeftToLine,
  ArrowRightToLine,
  ArrowUpAZ,
  ArrowUpDown,
  BarChart3,
  Calculator,
  Calendar,
  CalendarRange,
  ChevronDown,
  ChevronRight,
  ChevronsRight,
  Columns2,
  Columns3,
  Copy,
  Eye,
  EyeOff,
  FileSpreadsheet,
  Filter,
  GitBranch,
  Globe,
  GripVertical,
  LayoutGrid,
  Link2,
  List as ListIcon,
  Lock,
  Mail,
  Maximize2,
  MessageSquare,
  MoreHorizontal,
  PanelRight,
  Paperclip,
  Phone,
  Pin,
  Plus,
  RefreshCw,
  Search,
  Smile,
  Sparkles,
  Star,
  Table2,
  Trash2,
  Unlock,
  Upload,
  WrapText,
  Zap,
} from 'lucide-react';
import type {
  ButtonAutomationSpec,
  ColumnCalculationType,
  DatabaseAutomationRule,
  DatabaseCanvasConfig,
  DatabaseFormConfig,
  DatabaseProperty,
  DatabasePropertyType,
  DatabaseRow,
  DatabaseRowTemplate,
  DatabaseSnapshotRecord,
  DatabaseViewType,
  NotionDatabase,
  NotionPage,
  PropertyValue,
  RollupAggregationType,
} from '../types/notion';
import { getOrderedRows } from '../lib/crdt';
import { computeDatabaseRollups, evaluateDatabaseFormula } from '../lib/notionFeatures';
import { DATABASE_LAYOUT_OPTIONS, getDatabaseLayoutMeta } from '../lib/friendlyUi';
import { usePresenceTransition } from '../hooks/usePresenceTransition';
import {
  buildRowFormulaContext,
  computeVirtualWindow,
  evaluateRollupProperty,
  getRowDisplayTitle,
  normalizeRelationIds,
  resolveRelatedRows,
} from '../lib/beyondNotion';
import { formatCanvasValue, generateDefaultCanvasConfig } from '../lib/dataCanvas';
import { DatabaseCanvasView } from './DatabaseCanvasView';
import { CategorySelectPopover } from './CategorySelectPopover';
import {
  DatabaseCalendarView,
  DatabaseFormView,
  DatabaseTemplatesMenu,
} from './DatabaseCalendarAndFormViews';
import {
  computeTimelineDependencies,
  flattenHierarchicalRows,
  isSafeHttpUrl,
} from '../lib/notionParity';
import {
  CATEGORY_COLOR_THEMES,
  computeColumnCalculation,
  formatNotionRelativeTime,
  resolveCategoryColorKey,
} from '../lib/notionOverhaul';
import {
  DATABASE_FILTER_OPERATOR_LABELS,
  ensureDefaultSavedViews,
  evaluateSavedDatabaseView,
  getDefaultOperatorsForProperty,
} from '../lib/betterThanNotion';
import type {
  DatabaseFilterOperator,
  DatabaseFilterRule,
  DatabaseSavedView,
  DatabaseSortRule,
} from '../types/notion';

import { PublicFormShareModal } from './PublicFormAndBookingViews';

interface DatabaseViewProps {
  database: NotionDatabase;
  databasePageId?: string;
  pageTitle?: string;
  authToken?: string | null;
  onSyncPublicForms?: () => Promise<number>;
  allPages?: Record<string, NotionPage>;
  readOnly?: boolean;
  authorName?: string;
  onAddRow: (
    initialProps?: Record<string, PropertyValue>,
    options?: { parentRowId?: string | null; template?: DatabaseRowTemplate }
  ) => string;
  onUpdateRow: (rowId: string, propId: string, value: PropertyValue) => void;
  onDeleteRow: (rowId: string) => void;
  onDuplicateRow?: (rowId: string) => string | void;
  onUpdateRowMeta?: (
    rowId: string,
    patch: Partial<
      Pick<
        DatabaseRow,
        | 'isFavorite'
        | 'icon'
        | 'notes'
        | 'comments'
        | 'cover'
        | 'parentRowId'
        | 'blockedByRowIds'
      >
    >
  ) => void;
  onAddProperty: (prop: Omit<DatabaseProperty, 'id'>) => void;
  onUpdateProperty?: (propId: string, patch: Partial<Omit<DatabaseProperty, 'id'>>) => void;
  onDeleteProperty?: (propId: string) => void;
  onDuplicateProperty?: (propId: string) => void;
  onInsertPropertyRelative?: (
    anchorPropId: string,
    direction: 'left' | 'right',
    propSpec?: Partial<Omit<DatabaseProperty, 'id'>>
  ) => void;
  onUpdateDatabaseMeta?: (
    patch: Partial<
      Pick<
        NotionDatabase,
        | 'defaultView'
        | 'groupByPropertyId'
        | 'canvasConfig'
        | 'snapshots'
        | 'automations'
        | 'savedViews'
        | 'activeViewId'
        | 'templates'
        | 'formConfig'
        | 'syncSource'
        | 'schemaLocked'
        | 'nextUniqueIdSeq'
      >
    >
  ) => void;
  onImportCsv?: (csvText: string) => number;
  onExecuteButton?: (
    spec: ButtonAutomationSpec,
    rowId: string
  ) => { matched: boolean; executedCount: number; summary: string };
  onBulkGenerateRows?: (count?: number) => number;
  onNavigatePage?: (pageId: string) => void;
  onEnsureRowPage?: (rowId: string) => string | null;
  renderRowPageEditor?: (rowPageId: string) => React.ReactNode;
}

const STATUS_DOT_TEXT: Record<string, string> = {
  Backlog: 'text-[#787774] dark:text-[#9B9A97]',
  'In Progress': 'text-[#2383E2] dark:text-[#529CCA]',
  'In Review': 'text-amber-700 dark:text-amber-400',
  Shipped: 'text-emerald-700 dark:text-emerald-400',
};

const ROW_ICON_CYCLE = ['📄', '📋', '⚡', '🧭', '🗂️', '📌', '🧪'];

function getPropertyGlyph(type: DatabasePropertyType, name?: string): string {
  if (name === 'Ref' || type === 'unique_id') return '№';
  switch (type) {
    case 'title':
      return 'Aa';
    case 'checkbox':
      return '☑';
    case 'select':
    case 'status':
    case 'multi_select':
      return '▾';
    case 'date':
      return '📅';
    case 'created_time':
      return '🕒';
    case 'last_edited_time':
      return '⏱';
    case 'number':
    case 'rollup':
      return '#';
    case 'url':
    case 'relation':
      return '🔗';
    case 'files':
      return '📎';
    case 'email':
      return '@';
    case 'phone':
      return '☎';
    case 'formula':
      return 'Σ';
    default:
      return '≡';
  }
}

function formatReadableDate(isoStr: string): string {
  if (!isoStr) return '';
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(isoStr.trim());
  if (!m) return isoStr;
  const dt = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]), 12, 0, 0));
  if (Number.isNaN(dt.getTime())) return isoStr;
  return new Intl.DateTimeFormat('en-US', {
    month: 'long',
    day: 'numeric',
    year: 'numeric',
    timeZone: 'UTC',
  }).format(dt);
}

export function DatabaseView({
  database,
  allPages,
  readOnly = false,
  authorName = 'Workspace Owner',
  onAddRow,
  onUpdateRow,
  onDeleteRow,
  onDuplicateRow,
  onUpdateRowMeta,
  onAddProperty,
  onUpdateProperty,
  onDeleteProperty,
  onDuplicateProperty,
  onInsertPropertyRelative,
  onUpdateDatabaseMeta,
  onImportCsv,
  onExecuteButton,
  onBulkGenerateRows,
  onNavigatePage,
  onEnsureRowPage,
  renderRowPageEditor,
  databasePageId = '',
  pageTitle = '',
  authToken = null,
  onSyncPublicForms,
}: DatabaseViewProps) {
  const savedViews = useMemo(() => ensureDefaultSavedViews(database), [database]);
  const initialActiveSavedView =
    savedViews.find((sv) => sv.id === database.activeViewId) ?? savedViews[0];

  const [activeSavedViewId, setActiveSavedViewId] = useState<string>(initialActiveSavedView.id);
  const [view, setView] = useState<DatabaseViewType>(
    initialActiveSavedView.layout || database.defaultView || 'table'
  );
  const [searchQuery, setSearchQuery] = useState('');
  const [showFilterBuilder, setShowFilterBuilder] = useState(false);
  const [showSortBuilder, setShowSortBuilder] = useState(false);
  const [showNewViewPrompt, setShowNewViewPrompt] = useState(false);
  const [newViewName, setNewViewName] = useState('');
  const [peekRowId, setPeekRowId] = useState<string | null>(null);
  const [peekExpanded, setPeekExpanded] = useState(false);
  const [selectedRowIds, setSelectedRowIds] = useState<Record<string, boolean>>({});
  const [commentDraft, setCommentDraft] = useState('');
  const [showAddCol, setShowAddCol] = useState(false);
  const [newColName, setNewColName] = useState('');
  const [newColType, setNewColType] = useState<DatabaseProperty['type']>('select');
  const [newColFormula, setNewColFormula] = useState('if(Done, 100, 0)');
  const [newColRelTarget, setNewColRelTarget] = useState<string>('');
  const [newColTwoWay, setNewColTwoWay] = useState<boolean>(true);
  const [newColPrefix, setNewColPrefix] = useState<string>('ID');
  const [newColRollupAgg, setNewColRollupAgg] = useState<RollupAggregationType>('sum');
  const [collapsedParentIds, setCollapsedParentIds] = useState<Record<string, boolean>>({});
  const [tableScrollTop, setTableScrollTop] = useState(0);
  const [dragRowId, setDragRowId] = useState<string | null>(null);
  const [showAutomations, setShowAutomations] = useState(false);
  const [autoTriggerPropId, setAutoTriggerPropId] = useState<string>('');
  const [autoTriggerEquals, setAutoTriggerEquals] = useState<string>('In Review');
  const [autoActionKind, setAutoActionKind] = useState<'notify_inbox' | 'set_property'>('notify_inbox');
  const [autoTargetPropId, setAutoTargetPropId] = useState<string>('');
  const [autoTargetValue, setAutoTargetValue] = useState<string>('@qa-lead');
  const [csvNotice, setCsvNotice] = useState<string | null>(null);
  const [showLayoutMenu, setShowLayoutMenu] = useState(false);
  const [showToolsMenu, setShowToolsMenu] = useState(false);
  const [showPublicFormModal, setShowPublicFormModal] = useState(false);

  const schemaLocked = readOnly || Boolean(database.schemaLocked);

  // Column header property menu state
  const [colMenuState, setColMenuState] = useState<{
    propId: string;
    top: number;
    left: number;
    subPanel: 'none' | 'type' | 'calc';
  } | null>(null);

  // Row context menu state
  const [rowMenuState, setRowMenuState] = useState<{
    rowId: string;
    top: number;
    left: number;
    query: string;
  } | null>(null);

  const csvInputRef = useRef<HTMLInputElement>(null);
  const colMenuRef = useRef<HTMLDivElement | null>(null);
  const rowMenuRef = useRef<HTMLDivElement | null>(null);
  const layoutMenuRef = useRef<HTMLDivElement | null>(null);
  const toolsMenuRef = useRef<HTMLDivElement | null>(null);
  const commentInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    const nextViews = ensureDefaultSavedViews(database);
    const chosen = nextViews.find((sv) => sv.id === database.activeViewId) ?? nextViews[0];
    setActiveSavedViewId(chosen.id);
    setView(chosen.layout || database.defaultView || 'table');
    setTableScrollTop(0);
    setPeekRowId(null);
    setShowFilterBuilder(false);
    setShowSortBuilder(false);
    setShowLayoutMenu(false);
    setShowToolsMenu(false);
  }, [database.id]);

  // Dismiss portaled column / row / toolbar menus on outside click or Escape
  useEffect(() => {
    if (!colMenuState && !rowMenuState && !showLayoutMenu && !showToolsMenu) return;
    const onPointerDown = (e: MouseEvent) => {
      const t = e.target as Node;
      if (
        colMenuRef.current?.contains(t) ||
        rowMenuRef.current?.contains(t) ||
        layoutMenuRef.current?.contains(t) ||
        toolsMenuRef.current?.contains(t)
      ) {
        return;
      }
      setColMenuState(null);
      setRowMenuState(null);
      setShowLayoutMenu(false);
      setShowToolsMenu(false);
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setColMenuState(null);
        setRowMenuState(null);
        setShowLayoutMenu(false);
        setShowToolsMenu(false);
      }
    };
    document.addEventListener('mousedown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [colMenuState, rowMenuState, showLayoutMenu, showToolsMenu]);

  const stealthMode = Boolean(database.canvasConfig?.stealthMode);

  const titleProp = useMemo(
    () => database.properties.find((p) => p.type === 'title') ?? database.properties[0],
    [database.properties]
  );

  const visibleProperties = useMemo(
    () => database.properties.filter((p) => p.type === 'title' || !p.hidden),
    [database.properties]
  );

  const hiddenProperties = useMemo(
    () => database.properties.filter((p) => p.type !== 'title' && Boolean(p.hidden)),
    [database.properties]
  );

  const activeSavedView: DatabaseSavedView = useMemo(
    () =>
      savedViews.find((sv) => sv.id === activeSavedViewId) ??
      savedViews.find((sv) => sv.id === database.activeViewId) ??
      savedViews[0],
    [activeSavedViewId, database.activeViewId, savedViews]
  );

  const statusProp = useMemo(
    () =>
      database.properties.find(
        (p) => p.id === (activeSavedView.groupByPropertyId ?? database.groupByPropertyId)
      ) ?? database.properties.find((p) => p.type === 'status' || p.type === 'select'),
    [activeSavedView.groupByPropertyId, database.groupByPropertyId, database.properties]
  );

  const persistUpdatedSavedView = useCallback(
    (updater: (current: DatabaseSavedView) => DatabaseSavedView) => {
      const updated = updater(activeSavedView);
      const nextViews = savedViews.map((sv) => (sv.id === activeSavedView.id ? updated : sv));
      onUpdateDatabaseMeta?.({
        savedViews: nextViews,
        activeViewId: updated.id,
        defaultView: updated.layout,
        ...(updated.groupByPropertyId ? { groupByPropertyId: updated.groupByPropertyId } : {}),
      });
    },
    [activeSavedView, onUpdateDatabaseMeta, savedViews]
  );

  const selectSavedView = useCallback(
    (sv: DatabaseSavedView) => {
      setActiveSavedViewId(sv.id);
      setView(sv.layout);
      onUpdateDatabaseMeta?.({
        savedViews,
        activeViewId: sv.id,
        defaultView: sv.layout,
        ...(sv.groupByPropertyId ? { groupByPropertyId: sv.groupByPropertyId } : {}),
      });
    },
    [onUpdateDatabaseMeta, savedViews]
  );

  const canvasActiveGroupFilter = useMemo(() => {
    if (!statusProp) return 'all';
    const match = activeSavedView.filters.find(
      (f) => f.propId === statusProp.id && f.operator === 'equals'
    );
    return match?.value || 'all';
  }, [activeSavedView.filters, statusProp]);

  const applyCanvasGroupFilter = useCallback(
    (groupValue: string) => {
      if (!statusProp) return;
      persistUpdatedSavedView((cur) => {
        const rest = cur.filters.filter(
          (f) => !(f.propId === statusProp.id && f.id === 'flt_canvas_group')
        );
        if (!groupValue || groupValue === 'all') {
          return {
            ...cur,
            filters: cur.filters.filter(
              (f) => !(f.propId === statusProp.id && f.operator === 'equals')
            ),
          };
        }
        return {
          ...cur,
          filters: [
            ...rest.filter((f) => !(f.propId === statusProp.id && f.operator === 'equals')),
            {
              id: 'flt_canvas_group',
              propId: statusProp.id,
              operator: 'equals',
              value: groupValue,
            },
          ],
        };
      });
    },
    [persistUpdatedSavedView, statusProp]
  );

  const allRows = useMemo(() => getOrderedRows(database), [database]);

  const filteredRows = useMemo(
    () =>
      evaluateSavedDatabaseView({
        rows: allRows,
        properties: database.properties,
        filters: activeSavedView.filters,
        filterConjunction: activeSavedView.filterConjunction,
        sorts: activeSavedView.sorts,
        searchQuery,
      }),
    [
      activeSavedView.filterConjunction,
      activeSavedView.filters,
      activeSavedView.sorts,
      allRows,
      database.properties,
      searchQuery,
    ]
  );

  const collapsedSet = useMemo(
    () =>
      new Set(
        Object.entries(collapsedParentIds)
          .filter(([, isCol]) => isCol)
          .map(([id]) => id)
      ),
    [collapsedParentIds]
  );

  const hierarchicalTableItems = useMemo(
    () => flattenHierarchicalRows(filteredRows, collapsedSet),
    [collapsedSet, filteredRows]
  );

  const subItemMetaById = useMemo(
    () => new Map(hierarchicalTableItems.map((item) => [item.row.id, item])),
    [hierarchicalTableItems]
  );

  const dateProp = useMemo(
    () => database.properties.find((p) => p.type === 'date') ?? null,
    [database.properties]
  );

  const rollups = useMemo(() => computeDatabaseRollups(database), [database]);
  const numericSumByProp = useMemo(
    () => new Map(rollups.numericSums.map((item) => [item.propId, item])),
    [rollups.numericSums]
  );

  const databasePages = useMemo(
    () =>
      Object.values(allPages ?? {}).filter(
        (p) => !p.isTrashed && Boolean(p.database)
      ),
    [allPages]
  );

  const relationColumns = useMemo(
    () => database.properties.filter((p) => p.type === 'relation'),
    [database.properties]
  );

  const peekRow = peekRowId ? database.rows[peekRowId] : null;
  const activeLivePeekRow = peekRow && !peekRow.deleted ? peekRow : null;
  const peekPresence = usePresenceTransition(activeLivePeekRow, 175);
  const renderedPeekRow = peekPresence.retainedValue;

  useEffect(() => {
    if (!peekRowId || readOnly || !onEnsureRowPage) return;
    const row = database.rows[peekRowId];
    if (!row || row.deleted) return;
    if (!row.pageId || (allPages && !allPages[row.pageId])) {
      onEnsureRowPage(peekRowId);
    }
  }, [allPages, database.rows, onEnsureRowPage, peekRowId, readOnly]);
  const activeColProp = colMenuState
    ? database.properties.find((p) => p.id === colMenuState.propId) ?? null
    : null;
  const activeMenuRow = rowMenuState ? database.rows[rowMenuState.rowId] ?? null : null;

  const openColumnMenu = useCallback((propId: string, anchorEl: HTMLElement) => {
    const rect = anchorEl.getBoundingClientRect();
    const menuW = 240;
    const left = Math.max(12, Math.min(rect.left, window.innerWidth - menuW - 12));
    const top = Math.min(rect.bottom + 4, window.innerHeight - 420);
    setRowMenuState(null);
    setColMenuState((prev) =>
      prev?.propId === propId ? null : { propId, top: Math.max(12, top), left, subPanel: 'none' }
    );
  }, []);

  const openRowMenu = useCallback((rowId: string, clientX: number, clientY: number) => {
    const menuW = 252;
    const left = Math.max(12, Math.min(clientX, window.innerWidth - menuW - 12));
    const top = Math.max(12, Math.min(clientY, window.innerHeight - 360));
    setColMenuState(null);
    setRowMenuState({ rowId, top, left, query: '' });
  }, []);

  const handleCreateProperty = (e: React.FormEvent) => {
    e.preventDefault();
    if (schemaLocked || !newColName.trim()) return;
    const defaultRelPageId =
      newColRelTarget ||
      databasePages.find((p) => p.database?.id !== database.id)?.id ||
      databasePages[0]?.id;
    const firstRelCol = relationColumns[0];
    const relTargetDb = firstRelCol?.relationDatabasePageId
      ? allPages?.[firstRelCol.relationDatabasePageId]?.database
      : undefined;
    const defaultRollupTargetProp =
      relTargetDb?.properties.find((p) => p.type === 'number' || p.type === 'rollup') ??
      relTargetDb?.properties.find((p) => p.type === 'checkbox' || p.type === 'status') ??
      relTargetDb?.properties[0];

    onAddProperty({
      name: newColName.trim(),
      type: newColType,
      formula: newColType === 'formula' ? newColFormula.trim() || '0' : undefined,
      relationDatabasePageId: newColType === 'relation' ? defaultRelPageId : undefined,
      twoWayRelation: newColType === 'relation' ? newColTwoWay : undefined,
      uniqueIdPrefix:
        newColType === 'unique_id' ? newColPrefix.trim().toUpperCase() || 'ID' : undefined,
      rollupRelationPropId: newColType === 'rollup' ? firstRelCol?.id : undefined,
      rollupTargetPropId: newColType === 'rollup' ? defaultRollupTargetProp?.id : undefined,
      rollupAggregation: newColType === 'rollup' ? newColRollupAgg : undefined,
      buttonConfig:
        newColType === 'button'
          ? {
              label: newColName.trim() || 'Run Action',
              style: 'primary',
              condition: { operator: 'always' },
              actions: [
                {
                  kind: 'append_block_to_page',
                  targetPageId: 'daily_today',
                  blockType: 'todo',
                  template: 'Follow up on {{row.title}} ({{date}})',
                },
              ],
            }
          : undefined,
      options:
        newColType === 'select' || newColType === 'status' || newColType === 'multi_select'
          ? ['Option A', 'Option B', 'Option C']
          : undefined,
      width:
        newColType === 'formula' || newColType === 'relation' || newColType === 'button'
          ? 160
          : newColType === 'unique_id'
            ? 110
            : 130,
    });
    setNewColName('');
    setNewColFormula('if(Done, 100, 0)');
    setShowAddCol(false);
  };

  const renderCellEditor = (
    row: DatabaseRow,
    prop: DatabaseProperty,
    opts?: { inSidePeek?: boolean }
  ) => {
    const val = row.properties[prop.id];
    const inSidePeek = Boolean(opts?.inSidePeek);

    if (prop.type === 'relation') {
      const rel = resolveRelatedRows(prop, row, allPages ?? {});
      const currentIds = normalizeRelationIds(val);
      const targetRows = rel.targetDb ? getOrderedRows(rel.targetDb) : [];
      return (
        <div className="flex flex-wrap items-center gap-1.5 text-xs">
          {rel.rows.length === 0 ? (
            <span className="text-[#9B9A97]">{inSidePeek ? 'Empty' : '—'}</span>
          ) : (
            rel.rows.map((linkedRow, idx) => (
              <React.Fragment key={linkedRow.id}>
                {idx > 0 && <span aria-hidden="true" className="text-[#9B9A97]">·</span>}
                <button
                  type="button"
                  onClick={() => {
                    if (rel.targetPage && onNavigatePage) {
                      onNavigatePage(rel.targetPage.id);
                    }
                  }}
                  className="inline-flex items-center gap-1 font-medium text-[#2383E2] hover:underline dark:text-[#7EB9F0]"
                >
                  <Link2 className="h-3 w-3 shrink-0 opacity-75" />
                  <span className="max-w-[140px] truncate">
                    {rel.targetDb ? getRowDisplayTitle(linkedRow, rel.targetDb) : linkedRow.id}
                  </span>
                </button>
              </React.Fragment>
            ))
          )}
          {!readOnly && rel.targetDb && targetRows.length > 0 && (
            <select
              aria-label={`Link ${prop.name} for ${String(row.properties[titleProp?.id] ?? row.id)}`}
              value=""
              onChange={(e) => {
                const chosenId = e.target.value;
                if (!chosenId) return;
                const exists = currentIds.includes(chosenId);
                const nextIds = exists
                  ? currentIds.filter((id) => id !== chosenId)
                  : [...currentIds, chosenId];
                onUpdateRow(row.id, prop.id, nextIds);
              }}
              className="ml-auto h-6 max-w-[78px] cursor-pointer rounded border border-black/[0.08] bg-transparent px-1 text-[11px] text-[#787774] outline-none hover:border-[#2383E2] dark:border-white/[0.1] dark:text-[#9B9A97]"
            >
              <option value="">+ Link</option>
              {targetRows.map((tr) => {
                const linked = currentIds.includes(tr.id);
                const label = getRowDisplayTitle(tr, rel.targetDb!);
                return (
                  <option key={tr.id} value={tr.id} className="bg-white text-[#37352F] dark:bg-[#252525] dark:text-[#E6E5E1]">
                    {linked ? `✓ ${label}` : label}
                  </option>
                );
              })}
            </select>
          )}
        </div>
      );
    }

    if (prop.type === 'rollup') {
      const roll = evaluateRollupProperty(prop, row, database, allPages ?? {});
      return (
        <span
          title={`Rollup (${prop.rollupAggregation ?? 'count'})`}
          className={`block font-mono text-[12.5px] font-medium tabular-nums text-[#2383E2] dark:text-[#7EB9F0] ${
            inSidePeek ? 'text-left' : 'text-right'
          }`}
        >
          {roll.formatted}
        </span>
      );
    }

    if (prop.type === 'button') {
      const label = prop.buttonConfig?.label || prop.name;
      return (
        <button
          type="button"
          data-testid={`db-action-btn-${row.id}-${prop.id}`}
          disabled={readOnly}
          onClick={() => {
            if (!prop.buttonConfig || !onExecuteButton) return;
            const res = onExecuteButton(prop.buttonConfig, row.id);
            setCsvNotice(res.summary);
          }}
          className="inline-flex h-6 items-center gap-1 rounded border border-[#2383E2]/35 bg-[#2383E2]/[0.08] px-2 text-[11.5px] font-medium text-[#1A5FA8] whitespace-nowrap shrink-0 transition-colors hover:bg-[#2383E2]/[0.16] disabled:cursor-default disabled:opacity-50 dark:text-[#7EB9F0]"
        >
          <Zap className="h-3 w-3 shrink-0" />
          <span>{label}</span>
        </button>
      );
    }

    if (prop.type === 'formula') {
      const formulaCtxRow = buildRowFormulaContext(row, database, allPages);
      const evaluated = evaluateDatabaseFormula(prop.formula ?? '', formulaCtxRow, database.properties);
      const numericVal = Number(evaluated);
      let displayText = evaluated === '' ? '—' : String(evaluated);
      let semanticCls = 'text-[#0F7B6C] dark:text-[#4DAA95]';

      if (Number.isFinite(numericVal) && evaluated !== '') {
        if (prop.format === 'currency') {
          const isGainCol = /gain|loss|variance|delta/i.test(prop.name);
          displayText = formatCanvasValue(numericVal, 'currency', stealthMode, {
            signed: isGainCol,
          });
          if (isGainCol) {
            semanticCls =
              numericVal >= 0
                ? 'text-emerald-700 dark:text-emerald-400'
                : 'text-rose-600 dark:text-rose-400';
          }
        } else if (prop.format === 'percent') {
          const isReturnCol = /return|gain|drift/i.test(prop.name);
          displayText = formatCanvasValue(numericVal, 'percent', false, { signed: isReturnCol });
          if (isReturnCol) {
            semanticCls =
              numericVal >= 0
                ? 'text-emerald-700 dark:text-emerald-400'
                : 'text-rose-600 dark:text-rose-400';
          }
        }
      }

      return (
        <span
          title={`Formula: ${prop.formula || '—'}`}
          className={`inline-flex items-center gap-1 font-mono text-[12.5px] font-medium tabular-nums ${semanticCls}`}
        >
          <Calculator className="h-3 w-3 shrink-0 opacity-65" />
          {displayText}
        </span>
      );
    }

    if (prop.type === 'checkbox') {
      return (
        <input
          type="checkbox"
          disabled={readOnly}
          aria-label={`${prop.name} for ${String(row.properties[titleProp?.id] ?? row.id)}`}
          checked={Boolean(val)}
          onChange={(e) => {
            if (!readOnly) onUpdateRow(row.id, prop.id, e.target.checked);
          }}
          className={`h-4 w-4 rounded accent-[#2383E2] ${readOnly ? 'cursor-default opacity-75' : 'cursor-pointer'}`}
        />
      );
    }

    if (prop.type === 'status' || prop.type === 'select') {
      const strVal = String(val ?? '');
      return (
        <CategorySelectPopover
          ariaLabel={`${prop.name} for ${String(row.properties[titleProp?.id] ?? row.id)}${inSidePeek ? ' (side peek)' : ''}`}
          value={strVal}
          options={prop.options ?? ['Backlog', 'In Progress', 'Shipped']}
          optionColors={prop.optionColors}
          readOnly={readOnly}
          placeholder="Empty"
          testIdPrefix={inSidePeek ? `peek-cat-${row.id}-${prop.id}` : `db-cat-${row.id}-${prop.id}`}
          onChange={(nextVal) => onUpdateRow(row.id, prop.id, nextVal)}
          onUpdateOptions={
            onUpdateProperty
              ? (nextOptions, nextColors) =>
                  onUpdateProperty(prop.id, {
                    options: nextOptions,
                    optionColors: nextColors,
                  })
              : undefined
          }
        />
      );
    }

    if (prop.type === 'date') {
      const rawStr = String(val ?? '');
      if (readOnly) {
        return (
          <span className="text-[12.5px] tabular-nums text-[#5A5852] dark:text-[#C8C7C3]">
            {formatReadableDate(rawStr) || (inSidePeek ? 'Empty' : '')}
          </span>
        );
      }
      return (
        <input
          type="date"
          aria-label={`${prop.name} for ${String(row.properties[titleProp?.id] ?? row.id)}${inSidePeek ? ' (side peek)' : ''}`}
          value={rawStr}
          onChange={(e) => onUpdateRow(row.id, prop.id, e.target.value)}
          className="w-full bg-transparent text-[12.5px] tabular-nums text-[#37352F] outline-none dark:text-[#E6E5E1]"
        />
      );
    }

    if (prop.type === 'number') {
      if (readOnly) {
        return (
          <span
            className={`block font-mono text-[12.5px] tabular-nums text-[#37352F] dark:text-[#E6E5E1] ${
              inSidePeek ? 'text-left' : 'text-right'
            }`}
          >
            {typeof val === 'number' ? val : Number(val || 0)}
          </span>
        );
      }
      return (
        <input
          type="number"
          aria-label={`${prop.name} for ${String(row.properties[titleProp?.id] ?? row.id)}${inSidePeek ? ' (side peek)' : ''}`}
          value={typeof val === 'number' ? val : Number(val || 0)}
          onChange={(e) => onUpdateRow(row.id, prop.id, Number(e.target.value))}
          className={`w-full bg-transparent font-mono text-[12.5px] tabular-nums text-[#37352F] outline-none dark:text-[#E6E5E1] ${
            inSidePeek ? 'text-left' : 'text-right'
          }`}
        />
      );
    }

    if (prop.type === 'unique_id') {
      const idStr = String(val ?? '').trim();
      return (
        <span
          data-testid={`db-unique-id-${row.id}-${prop.id}`}
          className="font-mono text-[12px] font-medium tabular-nums text-[#5A5852] dark:text-[#C8C7C3]"
        >
          {idStr || '—'}
        </span>
      );
    }

    if (prop.type === 'created_time' || prop.type === 'last_edited_time') {
      const fallbackTs = prop.type === 'created_time' ? row.createdAt : row.updatedAt;
      const isoFallback = fallbackTs ? new Date(fallbackTs).toISOString().slice(0, 10) : '';
      const rawTime = String(val ?? '').trim() || isoFallback;
      return (
        <span className="font-mono text-[12px] tabular-nums text-[#787774] dark:text-[#9B9A97]">
          {formatReadableDate(rawTime) || rawTime || '—'}
        </span>
      );
    }

    if (prop.type === 'email') {
      const emailStr = String(val ?? '').trim();
      if (readOnly) {
        return emailStr ? (
          <a
            href={`mailto:${emailStr}`}
            className="inline-flex items-center gap-1 text-[12.5px] text-[#2383E2] hover:underline dark:text-[#7EB9F0]"
          >
            <Mail className="h-3 w-3 shrink-0 opacity-75" />
            <span className="truncate">{emailStr}</span>
          </a>
        ) : (
          <span className="text-[#9B9A97]">{inSidePeek ? 'Empty' : '—'}</span>
        );
      }
      return (
        <div className="flex items-center gap-1.5">
          {emailStr && (
            <a
              href={`mailto:${emailStr}`}
              aria-label={`Email ${emailStr}`}
              className="shrink-0 text-[#2383E2] hover:opacity-80 dark:text-[#7EB9F0]"
            >
              <Mail className="h-3 w-3" />
            </a>
          )}
          <input
            type="email"
            aria-label={`${prop.name} for ${String(row.properties[titleProp?.id] ?? row.id)}`}
            value={String(val ?? '')}
            placeholder={inSidePeek ? 'name@company.com' : ''}
            onChange={(e) => onUpdateRow(row.id, prop.id, e.target.value)}
            className="w-full bg-transparent text-[12.5px] text-[#37352F] outline-none placeholder:text-[#9B9A97] dark:text-[#E6E5E1]"
          />
        </div>
      );
    }

    if (prop.type === 'phone') {
      const phoneStr = String(val ?? '').trim();
      if (readOnly) {
        return phoneStr ? (
          <a
            href={`tel:${phoneStr}`}
            className="inline-flex items-center gap-1 font-mono text-[12px] tabular-nums text-[#2383E2] hover:underline dark:text-[#7EB9F0]"
          >
            <Phone className="h-3 w-3 shrink-0 opacity-75" />
            <span>{phoneStr}</span>
          </a>
        ) : (
          <span className="text-[#9B9A97]">{inSidePeek ? 'Empty' : '—'}</span>
        );
      }
      return (
        <div className="flex items-center gap-1.5">
          {phoneStr && (
            <a
              href={`tel:${phoneStr}`}
              aria-label={`Call ${phoneStr}`}
              className="shrink-0 text-[#2383E2] hover:opacity-80 dark:text-[#7EB9F0]"
            >
              <Phone className="h-3 w-3" />
            </a>
          )}
          <input
            type="tel"
            aria-label={`${prop.name} for ${String(row.properties[titleProp?.id] ?? row.id)}`}
            value={String(val ?? '')}
            placeholder={inSidePeek ? '+1 (555) 010-0100' : ''}
            onChange={(e) => onUpdateRow(row.id, prop.id, e.target.value)}
            className="w-full bg-transparent font-mono text-[12px] tabular-nums text-[#37352F] outline-none placeholder:text-[#9B9A97] dark:text-[#E6E5E1]"
          />
        </div>
      );
    }

    if (prop.type === 'files') {
      const fileUrls = Array.isArray(val)
        ? val.map((item) => String(item).trim()).filter(Boolean)
        : String(val ?? '')
            .split(',')
            .map((s) => s.trim())
            .filter(Boolean);
      return (
        <div className="flex flex-wrap items-center gap-1.5 text-xs">
          {fileUrls.map((u, idx) => {
            const label = u.split('/').pop() || u;
            const safe = isSafeHttpUrl(u);
            return (
              <React.Fragment key={`${u}-${idx}`}>
                {idx > 0 && <span aria-hidden="true" className="text-[#9B9A97]">·</span>}
                {safe ? (
                  <a
                    href={u}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 text-[#2383E2] hover:underline dark:text-[#7EB9F0]"
                  >
                    <Paperclip className="h-3 w-3 shrink-0 opacity-75" />
                    <span className="max-w-[120px] truncate">{label}</span>
                  </a>
                ) : (
                  <span className="inline-flex items-center gap-1 text-[#5A5852] dark:text-[#C8C7C3]">
                    <Paperclip className="h-3 w-3 shrink-0 opacity-65" />
                    <span className="max-w-[120px] truncate">{label}</span>
                  </span>
                )}
              </React.Fragment>
            );
          })}
          {!readOnly && (
            <input
              type="text"
              aria-label={`${prop.name} URLs for ${String(row.properties[titleProp?.id] ?? row.id)}`}
              value={fileUrls.join(', ')}
              placeholder={fileUrls.length === 0 ? (inSidePeek ? 'https://... file URL' : '') : ''}
              onChange={(e) => {
                const nextList = e.target.value
                  .split(',')
                  .map((s) => s.trim())
                  .filter(Boolean);
                onUpdateRow(row.id, prop.id, nextList);
              }}
              className="min-w-[80px] flex-1 bg-transparent text-[12px] text-[#5A5852] outline-none placeholder:text-[#9B9A97] dark:text-[#C8C7C3]"
            />
          )}
        </div>
      );
    }

    const strVal = String(val ?? '');

    if (inSidePeek) {
      if (readOnly) {
        return (
          <div className="text-[12.5px] leading-relaxed text-[#37352F] dark:text-[#E6E5E1]">
            {strVal || <span className="text-[#9B9A97]">Empty</span>}
          </div>
        );
      }
      const estimatedRows = Math.max(1, Math.min(6, Math.ceil(strVal.length / 68)));
      return (
        <textarea
          rows={estimatedRows}
          aria-label={`${prop.name} for ${String(row.properties[titleProp?.id] ?? row.id)} (side peek)`}
          value={strVal}
          placeholder="Empty"
          onChange={(e) => onUpdateRow(row.id, prop.id, e.target.value)}
          className="w-full resize-none bg-transparent text-[12.5px] leading-relaxed text-[#37352F] outline-none placeholder:text-[#9B9A97] dark:text-[#E6E5E1] dark:placeholder:text-[#6E6D69]"
        />
      );
    }

    if (prop.type === 'title') {
      const isRowOpen = peekRowId === row.id;
      const isChecked = Boolean(selectedRowIds[row.id]);
      const subMeta = subItemMetaById.get(row.id);
      const depth = subMeta?.depth ?? 0;
      const hasChildren = Boolean(subMeta?.hasChildren);
      const isCollapsed = Boolean(subMeta?.isCollapsed);
      return (
        <div
          className="flex items-center gap-1.5"
          style={depth > 0 ? { paddingLeft: `${depth * 18}px` } : undefined}
        >
          {hasChildren && (
            <button
              type="button"
              data-testid={`db-subitem-toggle-${row.id}`}
              aria-expanded={!isCollapsed}
              aria-label={`${isCollapsed ? 'Expand' : 'Collapse'} sub-items for ${strVal || 'item'}`}
              onClick={(e) => {
                e.stopPropagation();
                setCollapsedParentIds((prev) => ({
                  ...prev,
                  [row.id]: !prev[row.id],
                }));
              }}
              className="flex h-4 w-4 shrink-0 items-center justify-center rounded text-[#787774] hover:bg-black/[0.06] hover:text-[#37352F] dark:text-[#9B9A97] dark:hover:bg-white/[0.08] dark:hover:text-white"
            >
              {isCollapsed ? (
                <ChevronRight className="h-3.5 w-3.5" />
              ) : (
                <ChevronDown className="h-3.5 w-3.5" />
              )}
            </button>
          )}
          {!readOnly && (
            <div className="flex shrink-0 items-center gap-0.5 text-[#9B9A97] opacity-0 transition-opacity group-hover:opacity-100 focus-within:opacity-100">
              <button
                type="button"
                aria-label={`Insert row below ${strVal || 'item'}`}
                onClick={(e) => {
                  e.stopPropagation();
                  onAddRow();
                }}
                className="flex h-4 w-4 items-center justify-center rounded hover:bg-black/[0.06] hover:text-[#37352F] dark:hover:bg-white/[0.08] dark:hover:text-white"
              >
                <Plus className="h-3 w-3" />
              </button>
              <button
                type="button"
                data-testid={`db-row-menu-btn-${row.id}`}
                aria-label={`Row actions for ${strVal || 'item'}`}
                onClick={(e) => {
                  e.stopPropagation();
                  const r = e.currentTarget.getBoundingClientRect();
                  openRowMenu(row.id, r.left, r.bottom + 4);
                }}
                className="flex h-4 w-4 items-center justify-center rounded hover:bg-black/[0.06] hover:text-[#37352F] dark:hover:bg-white/[0.08] dark:hover:text-white"
              >
                <GripVertical className="h-3 w-3" />
              </button>
            </div>
          )}

          <input
            type="checkbox"
            aria-label={`Select row ${strVal || row.id}`}
            checked={isChecked}
            onChange={(e) =>
              setSelectedRowIds((prev) => ({ ...prev, [row.id]: e.target.checked }))
            }
            className={`h-3.5 w-3.5 shrink-0 rounded accent-[#2383E2] transition-opacity ${
              isChecked ? 'opacity-100' : 'opacity-0 group-hover:opacity-80'
            }`}
          />

          <span className="shrink-0 text-[13px] leading-none opacity-85">
            {row.icon || '📄'}
          </span>

          {readOnly ? (
            <span className="min-w-0 flex-1 truncate text-[12.5px] font-medium text-[#37352F] dark:text-[#F1F1EF]">
              {strVal}
            </span>
          ) : (
            <input
              type="text"
              aria-label={`${prop.name} for ${strVal || row.id}`}
              value={strVal}
              onChange={(e) => onUpdateRow(row.id, prop.id, e.target.value)}
              className={`min-w-0 flex-1 bg-transparent text-[12.5px] font-medium text-[#37352F] outline-none dark:text-[#F1F1EF] ${
                prop.wrap ? '' : 'truncate'
              }`}
            />
          )}

          {hasChildren && (
            <span className="shrink-0 font-mono text-[10.5px] tabular-nums text-[#787774] dark:text-[#9B9A97]">
              {subMeta?.childCount}
            </span>
          )}

          <button
            type="button"
            data-testid={`db-open-row-btn-${row.id}`}
            aria-label={`${isRowOpen ? 'Close' : 'Open'} ${strVal || 'item'} in side peek`}
            onClick={(e) => {
              e.stopPropagation();
              setPeekRowId((cur) => (cur === row.id ? null : row.id));
            }}
            className={`inline-flex h-5 shrink-0 items-center gap-1 rounded border px-1.5 text-[10px] font-semibold tracking-wide transition-opacity ${
              isRowOpen
                ? 'border-[#2383E2]/45 bg-[#2383E2]/[0.12] text-[#2383E2] opacity-100 dark:border-[#6CB2F7]/40 dark:text-[#6CB2F7]'
                : 'border-black/[0.12] bg-white text-[#5A5852] opacity-0 group-hover:opacity-100 focus-visible:opacity-100 hover:bg-black/[0.04] hover:text-[#37352F] dark:border-white/[0.15] dark:bg-[#262626] dark:text-[#D4D3CF] dark:hover:text-white'
            }`}
          >
            <PanelRight className="h-3 w-3" />
            <span>{isRowOpen ? 'CLOSE' : 'OPEN'}</span>
          </button>
        </div>
      );
    }

    if (readOnly) {
      return (
        <span
          className={`block text-[12.5px] text-[#5A5852] dark:text-[#C8C7C3] ${
            prop.wrap ? 'whitespace-normal' : 'truncate'
          }`}
        >
          {strVal}
        </span>
      );
    }

    return (
      <input
        type="text"
        aria-label={`${prop.name} for ${String(row.properties[titleProp?.id] ?? row.id)}`}
        value={strVal}
        onChange={(e) => onUpdateRow(row.id, prop.id, e.target.value)}
        className={`w-full bg-transparent text-[12.5px] text-[#5A5852] outline-none dark:text-[#C8C7C3] ${
          prop.wrap ? '' : 'truncate'
        }`}
      />
    );
  };

  // Portaled Column Header Property Menu
  const columnMenuPortal =
    colMenuState && activeColProp && typeof document !== 'undefined'
      ? createPortal(
          <div
            ref={colMenuRef}
            role="menu"
            aria-label={`${activeColProp.name} column options`}
            data-testid="db-column-menu"
            style={{ top: `${colMenuState.top}px`, left: `${colMenuState.left}px` }}
            className="fixed z-[92] w-[240px] overflow-hidden rounded-lg border border-black/[0.1] bg-white p-1.5 text-[12.5px] text-[#37352F] shadow-2xl dark:border-white/[0.12] dark:bg-[#252525] dark:text-[#E6E5E1]"
          >
            {/* Inline Property Name Input */}
            <div className="mb-1 flex items-center gap-1.5 px-1.5 py-1">
              <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded border border-black/[0.1] bg-[#F7F7F5] font-mono text-[11px] text-[#787774] dark:border-white/[0.12] dark:bg-[#2F2F2E] dark:text-[#B4B3AE]">
                {getPropertyGlyph(activeColProp.type, activeColProp.name)}
              </span>
              <input
                type="text"
                aria-label="Property name"
                data-testid="db-col-rename-input"
                disabled={schemaLocked}
                value={activeColProp.name}
                onChange={(e) =>
                  onUpdateProperty?.(activeColProp.id, { name: e.target.value })
                }
                className="h-6 min-w-0 flex-1 rounded border border-black/[0.1] bg-[#F7F7F5] px-2 text-[12px] font-medium text-[#37352F] outline-none focus:border-[#2383E2] disabled:opacity-60 dark:border-white/[0.12] dark:bg-[#1F1F1F] dark:text-[#F1F1EF]"
              />
            </div>

            {activeColProp.type !== 'title' && !schemaLocked && (
              <>
                <button
                  type="button"
                  role="menuitem"
                  onClick={() =>
                    setColMenuState((prev) =>
                      prev
                        ? { ...prev, subPanel: prev.subPanel === 'type' ? 'none' : 'type' }
                        : null
                    )
                  }
                  className="flex w-full items-center justify-between rounded px-2 py-1.5 text-left hover:bg-black/[0.05] dark:hover:bg-white/[0.07]"
                >
                  <span className="inline-flex items-center gap-2">
                    <RefreshCw className="h-3.5 w-3.5 text-[#787774]" />
                    Change type
                  </span>
                  <span className="text-[11px] text-[#787774]">{activeColProp.type}</span>
                </button>

                {colMenuState.subPanel === 'type' && (
                  <div className="my-1 space-y-0.5 rounded bg-[#F7F7F5] p-1 dark:bg-[#1E1E1E]">
                    {(
                      [
                        { id: 'person', label: 'Text' },
                        { id: 'select', label: 'Select' },
                        { id: 'status', label: 'Status' },
                        { id: 'number', label: 'Number' },
                        { id: 'date', label: 'Date' },
                        { id: 'checkbox', label: 'Checkbox' },
                        { id: 'email', label: 'Email' },
                        { id: 'phone', label: 'Phone' },
                        { id: 'files', label: 'Files & Media' },
                        { id: 'unique_id', label: 'Unique ID' },
                      ] as const
                    ).map((t) => (
                      <button
                        key={t.id}
                        type="button"
                        onClick={() => {
                          onUpdateProperty?.(activeColProp.id, {
                            type: t.id,
                            options:
                              (t.id === 'select' || t.id === 'status') && !activeColProp.options
                                ? ['Option A', 'Option B']
                                : activeColProp.options,
                          });
                          setColMenuState(null);
                        }}
                        className="flex w-full items-center justify-between rounded px-2 py-1 text-left text-[12px] hover:bg-black/[0.05] dark:hover:bg-white/[0.07]"
                      >
                        <span>{t.label}</span>
                        {activeColProp.type === t.id && (
                          <span className="text-[#2383E2]">✓</span>
                        )}
                      </button>
                    ))}
                  </div>
                )}
              </>
            )}

            <div className="my-1 border-t border-black/[0.07] dark:border-white/[0.08]" />

            <button
              type="button"
              role="menuitem"
              onClick={() => {
                persistUpdatedSavedView((cur) => ({
                  ...cur,
                  sorts: [{ id: `sort_${Date.now().toString(36)}`, propId: activeColProp.id, direction: 'asc' }],
                }));
                setColMenuState(null);
              }}
              className="flex w-full items-center gap-2 rounded px-2 py-1.5 text-left hover:bg-black/[0.05] dark:hover:bg-white/[0.07]"
            >
              <ArrowUpAZ className="h-3.5 w-3.5 text-[#787774]" />
              Sort ascending
            </button>

            <button
              type="button"
              role="menuitem"
              onClick={() => {
                persistUpdatedSavedView((cur) => ({
                  ...cur,
                  sorts: [{ id: `sort_${Date.now().toString(36)}`, propId: activeColProp.id, direction: 'desc' }],
                }));
                setColMenuState(null);
              }}
              className="flex w-full items-center gap-2 rounded px-2 py-1.5 text-left hover:bg-black/[0.05] dark:hover:bg-white/[0.07]"
            >
              <ArrowDownAZ className="h-3.5 w-3.5 text-[#787774]" />
              Sort descending
            </button>

            {(activeColProp.type === 'select' || activeColProp.type === 'status') && (
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  onUpdateDatabaseMeta?.({ groupByPropertyId: activeColProp.id });
                  setView('board');
                  setColMenuState(null);
                }}
                className="flex w-full items-center gap-2 rounded px-2 py-1.5 text-left hover:bg-black/[0.05] dark:hover:bg-white/[0.07]"
              >
                <Columns3 className="h-3.5 w-3.5 text-[#787774]" />
                Group by {activeColProp.name}
              </button>
            )}

            <button
              type="button"
              role="menuitem"
              onClick={() =>
                setColMenuState((prev) =>
                  prev
                    ? { ...prev, subPanel: prev.subPanel === 'calc' ? 'none' : 'calc' }
                    : null
                )
              }
              className="flex w-full items-center justify-between rounded px-2 py-1.5 text-left hover:bg-black/[0.05] dark:hover:bg-white/[0.07]"
            >
              <span className="inline-flex items-center gap-2">
                <Calculator className="h-3.5 w-3.5 text-[#787774]" />
                Calculate
              </span>
              <span className="text-[11px] text-[#787774]">
                {activeColProp.calculation ?? 'none'}
              </span>
            </button>

            {colMenuState.subPanel === 'calc' && (
              <div className="my-1 space-y-0.5 rounded bg-[#F7F7F5] p-1 dark:bg-[#1E1E1E]">
                {(
                  [
                    { id: 'none', label: 'None' },
                    { id: 'count_all', label: 'Count all' },
                    { id: 'count_values', label: 'Count values' },
                    { id: 'count_empty', label: 'Count empty' },
                    { id: 'sum', label: 'Sum' },
                    { id: 'avg', label: 'Average' },
                  ] as Array<{ id: ColumnCalculationType; label: string }>
                ).map((c) => (
                  <button
                    key={c.id}
                    type="button"
                    onClick={() => {
                      onUpdateProperty?.(activeColProp.id, { calculation: c.id });
                      setColMenuState(null);
                    }}
                    className="flex w-full items-center justify-between rounded px-2 py-1 text-left text-[12px] hover:bg-black/[0.05] dark:hover:bg-white/[0.07]"
                  >
                    <span>{c.label}</span>
                    {(activeColProp.calculation ?? 'none') === c.id && (
                      <span className="text-[#2383E2]">✓</span>
                    )}
                  </button>
                ))}
              </div>
            )}

            <button
              type="button"
              role="menuitem"
              data-testid="db-col-freeze-btn"
              onClick={() => {
                onUpdateProperty?.(activeColProp.id, { frozen: !activeColProp.frozen });
                setColMenuState(null);
              }}
              className="flex w-full items-center justify-between rounded px-2 py-1.5 text-left hover:bg-black/[0.05] dark:hover:bg-white/[0.07]"
            >
              <span className="inline-flex items-center gap-2">
                <Pin className="h-3.5 w-3.5 text-[#787774]" />
                {activeColProp.frozen ? 'Unfreeze column' : 'Freeze'}
              </span>
            </button>

            {activeColProp.type !== 'title' && (
              <button
                type="button"
                role="menuitem"
                data-testid="db-col-hide-btn"
                onClick={() => {
                  onUpdateProperty?.(activeColProp.id, { hidden: true });
                  setColMenuState(null);
                }}
                className="flex w-full items-center gap-2 rounded px-2 py-1.5 text-left hover:bg-black/[0.05] dark:hover:bg-white/[0.07]"
              >
                <EyeOff className="h-3.5 w-3.5 text-[#787774]" />
                Hide
              </button>
            )}

            <button
              type="button"
              role="menuitem"
              onClick={() => {
                onUpdateProperty?.(activeColProp.id, { wrap: !activeColProp.wrap });
                setColMenuState(null);
              }}
              className="flex w-full items-center justify-between rounded px-2 py-1.5 text-left hover:bg-black/[0.05] dark:hover:bg-white/[0.07]"
            >
              <span className="inline-flex items-center gap-2">
                <WrapText className="h-3.5 w-3.5 text-[#787774]" />
                Wrap content
              </span>
              {activeColProp.wrap && <span className="text-[#2383E2]">✓</span>}
            </button>

            {!schemaLocked && (
              <>
                <div className="my-1 border-t border-black/[0.07] dark:border-white/[0.08]" />

                {onInsertPropertyRelative && (
                  <>
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        onInsertPropertyRelative(activeColProp.id, 'left');
                        setColMenuState(null);
                      }}
                      className="flex w-full items-center gap-2 rounded px-2 py-1.5 text-left hover:bg-black/[0.05] dark:hover:bg-white/[0.07]"
                    >
                      <ArrowLeftToLine className="h-3.5 w-3.5 text-[#787774]" />
                      Insert left
                    </button>
                    <button
                      type="button"
                      role="menuitem"
                      data-testid="db-col-insert-right-btn"
                      onClick={() => {
                        onInsertPropertyRelative(activeColProp.id, 'right');
                        setColMenuState(null);
                      }}
                      className="flex w-full items-center gap-2 rounded px-2 py-1.5 text-left hover:bg-black/[0.05] dark:hover:bg-white/[0.07]"
                    >
                      <ArrowRightToLine className="h-3.5 w-3.5 text-[#787774]" />
                      Insert right
                    </button>
                  </>
                )}

                {activeColProp.type !== 'title' && onDuplicateProperty && (
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      onDuplicateProperty(activeColProp.id);
                      setColMenuState(null);
                    }}
                    className="flex w-full items-center gap-2 rounded px-2 py-1.5 text-left hover:bg-black/[0.05] dark:hover:bg-white/[0.07]"
                  >
                    <Copy className="h-3.5 w-3.5 text-[#787774]" />
                    Duplicate property
                  </button>
                )}

                {activeColProp.type !== 'title' && onDeleteProperty && (
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      onDeleteProperty(activeColProp.id);
                      setColMenuState(null);
                    }}
                    className="flex w-full items-center gap-2 rounded px-2 py-1.5 text-left text-red-600 hover:bg-red-50 dark:text-red-400 dark:hover:bg-red-950/40"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                    Delete property
                  </button>
                )}
              </>
            )}
          </div>,
          document.body
        )
      : null;

  // Portaled Row Context Menu (023502_12ba7068.png)
  const rowMenuPortal =
    rowMenuState && activeMenuRow && typeof document !== 'undefined'
      ? (() => {
          const q = rowMenuState.query.trim().toLowerCase();
          const rowActions = [
            {
              id: 'fav',
              label: activeMenuRow.isFavorite ? 'Remove from Favorites' : 'Add to Favorites',
              icon: <Star className="h-3.5 w-3.5" />,
              danger: false,
              onSelect: () => {
                onUpdateRowMeta?.(activeMenuRow.id, {
                  isFavorite: !activeMenuRow.isFavorite,
                });
                setRowMenuState(null);
              },
            },
            {
              id: 'icon',
              label: 'Edit icon',
              icon: <Smile className="h-3.5 w-3.5" />,
              danger: false,
              onSelect: () => {
                const curIdx = ROW_ICON_CYCLE.indexOf(activeMenuRow.icon || '📄');
                const nextIcon = ROW_ICON_CYCLE[(curIdx + 1) % ROW_ICON_CYCLE.length];
                onUpdateRowMeta?.(activeMenuRow.id, { icon: nextIcon });
                setRowMenuState(null);
              },
            },
            {
              id: 'peek',
              label: 'Open in side peek',
              icon: <PanelRight className="h-3.5 w-3.5" />,
              danger: false,
              onSelect: () => {
                setPeekRowId(activeMenuRow.id);
                setRowMenuState(null);
              },
            },
            {
              id: 'comment',
              label: 'Comment',
              icon: <MessageSquare className="h-3.5 w-3.5" />,
              danger: false,
              onSelect: () => {
                setPeekRowId(activeMenuRow.id);
                setRowMenuState(null);
                window.setTimeout(() => commentInputRef.current?.focus(), 40);
              },
            },
            {
              id: 'link',
              label: 'Copy link',
              icon: <Link2 className="h-3.5 w-3.5" />,
              danger: false,
              onSelect: () => {
                try {
                  void navigator.clipboard.writeText(
                    `${window.location.origin}/?row=${activeMenuRow.id}`
                  );
                } catch {
                  // ignore clipboard errors
                }
                setCsvNotice('Copied link to database item.');
                setRowMenuState(null);
              },
            },
            ...(readOnly
              ? []
              : [
                  {
                    id: 'subitem',
                    label: 'Add sub-item',
                    icon: <GitBranch className="h-3.5 w-3.5" />,
                    danger: false,
                    onSelect: () => {
                      const subId = onAddRow(
                        titleProp ? { [titleProp.id]: 'New sub-item' } : undefined,
                        { parentRowId: activeMenuRow.id }
                      );
                      setCollapsedParentIds((prev) => ({
                        ...prev,
                        [activeMenuRow.id]: false,
                      }));
                      setPeekRowId(subId);
                      setRowMenuState(null);
                    },
                  },
                  {
                    id: 'dup',
                    label: 'Duplicate',
                    icon: <Copy className="h-3.5 w-3.5" />,
                    danger: false,
                    onSelect: () => {
                      onDuplicateRow?.(activeMenuRow.id);
                      setRowMenuState(null);
                    },
                  },
                  {
                    id: 'trash',
                    label: 'Move to Trash',
                    icon: <Trash2 className="h-3.5 w-3.5" />,
                    danger: true,
                    onSelect: () => {
                      if (peekRowId === activeMenuRow.id) setPeekRowId(null);
                      onDeleteRow(activeMenuRow.id);
                      setRowMenuState(null);
                    },
                  },
                ]),
          ].filter((a) => !q || a.label.toLowerCase().includes(q));

          return createPortal(
            <div
              ref={rowMenuRef}
              role="menu"
              aria-label="Database row actions"
              data-testid="db-row-context-menu"
              style={{ top: `${rowMenuState.top}px`, left: `${rowMenuState.left}px` }}
              className="fixed z-[92] w-[252px] overflow-hidden rounded-lg border border-black/[0.1] bg-white p-1.5 text-[12.5px] text-[#37352F] shadow-2xl dark:border-white/[0.12] dark:bg-[#252525] dark:text-[#E6E5E1]"
            >
              <div className="mb-1.5 px-1 pt-0.5">
                <input
                  type="text"
                  autoFocus
                  data-testid="db-row-menu-search"
                  aria-label="Search row actions"
                  value={rowMenuState.query}
                  onChange={(e) =>
                    setRowMenuState((prev) =>
                      prev ? { ...prev, query: e.target.value } : null
                    )
                  }
                  placeholder="Search actions..."
                  className="h-7 w-full rounded-md border border-[#2383E2] bg-[#F7F7F5] px-2.5 text-[12px] text-[#37352F] outline-none placeholder:text-[#9B9A97] dark:bg-[#1E1E1E] dark:text-[#F1F1EF]"
                />
              </div>

              <div className="space-y-0.5">
                {rowActions.map((act) => (
                  <button
                    key={act.id}
                    type="button"
                    role="menuitem"
                    data-testid={`db-row-action-${act.id}`}
                    onClick={act.onSelect}
                    className={`flex w-full items-center gap-2.5 rounded px-2 py-1.5 text-left transition-colors ${
                      act.danger
                        ? 'text-red-600 hover:bg-red-50 dark:text-red-400 dark:hover:bg-red-950/40'
                        : 'text-[#37352F] hover:bg-black/[0.05] dark:text-[#E6E5E1] dark:hover:bg-white/[0.07]'
                    }`}
                  >
                    <span className={act.danger ? '' : 'text-[#787774] dark:text-[#9B9A97]'}>
                      {act.icon}
                    </span>
                    <span>{act.label}</span>
                  </button>
                ))}
              </div>

              <div className="mt-1.5 border-t border-black/[0.07] px-2 pt-1.5 pb-0.5 text-[11px] text-[#787774] dark:border-white/[0.08] dark:text-[#8E8D89]">
                <div>Last edited by {authorName}</div>
                <div className="tabular-nums">
                  {activeMenuRow.updatedAt
                    ? formatNotionRelativeTime(activeMenuRow.updatedAt)
                    : 'Recently'}
                </div>
              </div>
            </div>,
            document.body
          );
        })()
      : null;

  const isPeekOpen = Boolean(activeLivePeekRow);

  return (
    <section aria-label={`${database.title} database`} className="pt-2">
      <div
        className={
          isPeekOpen
            ? 'relative flex flex-col items-stretch gap-0 lg:flex-row'
            : 'relative'
        }
      >
        {/* LEFT PANE: Database Toolbar + Active View */}
        <div
          className={
            isPeekOpen
              ? peekExpanded
                ? 'hidden lg:block lg:w-[34%] lg:min-w-0 lg:pr-4'
                : 'min-w-0 flex-1 lg:w-[50%] lg:pr-4'
              : 'w-full'
          }
        >
          {/* Simplified 4-Group macOS-Style Database Toolbar */}
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2.5 border-b border-black/[0.06] pb-2.5 dark:border-white/[0.07]">
            {/* GROUP 1: Saved Views + Compact Layout Picker Dropdown */}
            <div className="flex flex-wrap items-center gap-1.5">
              <div
                role="tablist"
                aria-label="Saved database views"
                className="flex flex-wrap items-center gap-1"
              >
                {savedViews.map((sv) => {
                  const isActiveSv = sv.id === activeSavedView.id;
                  const layoutIcon =
                    sv.layout === 'board' ? (
                      <Columns3 className="h-3.5 w-3.5" />
                    ) : sv.layout === 'list' ? (
                      <ListIcon className="h-3.5 w-3.5" />
                    ) : sv.layout === 'gallery' ? (
                      <LayoutGrid className="h-3.5 w-3.5" />
                    ) : sv.layout === 'calendar' ? (
                      <Calendar className="h-3.5 w-3.5" />
                    ) : sv.layout === 'form' ? (
                      <FileSpreadsheet className="h-3.5 w-3.5" />
                    ) : sv.layout === 'timeline' ? (
                      <CalendarRange className="h-3.5 w-3.5" />
                    ) : sv.layout === 'canvas' ? (
                      <BarChart3 className="h-3.5 w-3.5" />
                    ) : sv.layout === 'split' ? (
                      <Columns2 className="h-3.5 w-3.5" />
                    ) : (
                      <Table2 className="h-3.5 w-3.5" />
                    );
                  return (
                    <button
                      key={sv.id}
                      type="button"
                      role="tab"
                      data-testid={`db-saved-view-tab-${sv.id}`}
                      aria-selected={isActiveSv}
                      onClick={() => selectSavedView(sv)}
                      className={`inline-flex h-8 items-center gap-1.5 rounded-xl px-2.5 text-[12.5px] font-medium whitespace-nowrap shrink-0 transition-colors ${
                        isActiveSv
                          ? 'bg-black/[0.065] text-[#2F2E2B] dark:bg-white/[0.11] dark:text-[#F1F1EF]'
                          : 'text-[#787774] hover:bg-black/[0.035] hover:text-[#2F2E2B] dark:text-[#8E8D89] dark:hover:bg-white/[0.05] dark:hover:text-[#E6E5E1]'
                      }`}
                    >
                      {layoutIcon}
                      <span>{sv.name}</span>
                      {sv.filters.length > 0 && (
                        <span className="font-mono text-[10.5px] tabular-nums opacity-70">
                          · {sv.filters.length}
                        </span>
                      )}
                    </button>
                  );
                })}

                {!schemaLocked && onUpdateDatabaseMeta && (
                  <button
                    type="button"
                    data-testid="db-add-saved-view-btn"
                    onClick={() => {
                      setNewViewName(`View ${savedViews.length + 1}`);
                      setShowNewViewPrompt((prev) => !prev);
                    }}
                    className="inline-flex h-8 items-center gap-1 rounded-xl px-2 text-[12px] text-[#787774] whitespace-nowrap shrink-0 hover:bg-black/[0.04] hover:text-[#2F2E2B] dark:text-[#9B9A97] dark:hover:bg-white/[0.06] dark:hover:text-white"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    <span>View</span>
                  </button>
                )}
              </div>

              {(database.syncSource || database.schemaLocked) && (
                <div className="flex items-center gap-1.5 pl-1 text-[11.5px] text-[#787774] dark:text-[#9B9A97]">
                  {database.syncSource && (
                    <span data-testid="db-sync-source-label" className="whitespace-nowrap">
                      Synced · {database.syncSource.sourceLabel}
                    </span>
                  )}
                  {database.syncSource && database.schemaLocked && (
                    <span aria-hidden="true">·</span>
                  )}
                  {database.schemaLocked && (
                    <span
                      data-testid="db-schema-locked-indicator"
                      className="inline-flex items-center gap-1 whitespace-nowrap text-amber-700 dark:text-amber-400"
                    >
                      <Lock className="h-3 w-3" />
                      <span>Schema locked</span>
                    </span>
                  )}
                </div>
              )}
            </div>

            {/* RIGHT SIDE: Layout Switcher + Grouped Search·Filter·Sort Island + ··· Tools Menu + Soft New CTA */}
            <div className="flex flex-wrap items-center gap-1.5">
              {/* Compact Layout Switcher Dropdown (replaces 7 loose icons) */}
              <div ref={layoutMenuRef} className="relative">
                <button
                  type="button"
                  data-testid="db-layout-picker-btn"
                  aria-expanded={showLayoutMenu}
                  aria-label="Switch database layout"
                  onClick={() => {
                    setShowLayoutMenu((v) => !v);
                    setShowToolsMenu(false);
                  }}
                  className="inline-flex h-8 items-center gap-1.5 rounded-xl border border-black/[0.06] bg-[#F6F6F4] px-2.5 text-[12px] font-medium text-[#5A5852] whitespace-nowrap shrink-0 transition-colors hover:bg-black/[0.05] hover:text-[#2F2E2B] dark:border-white/[0.08] dark:bg-[#222221] dark:text-[#C8C7C3] dark:hover:bg-white/[0.08] dark:hover:text-white"
                >
                  {view === 'board' ? (
                    <Columns3 className="h-3.5 w-3.5 opacity-80" />
                  ) : view === 'list' ? (
                    <ListIcon className="h-3.5 w-3.5 opacity-80" />
                  ) : view === 'gallery' ? (
                    <LayoutGrid className="h-3.5 w-3.5 opacity-80" />
                  ) : view === 'calendar' ? (
                    <Calendar className="h-3.5 w-3.5 opacity-80" />
                  ) : view === 'form' ? (
                    <FileSpreadsheet className="h-3.5 w-3.5 opacity-80" />
                  ) : view === 'timeline' ? (
                    <CalendarRange className="h-3.5 w-3.5 opacity-80" />
                  ) : view === 'canvas' ? (
                    <BarChart3 className="h-3.5 w-3.5 opacity-80" />
                  ) : view === 'split' ? (
                    <Columns2 className="h-3.5 w-3.5 opacity-80" />
                  ) : (
                    <Table2 className="h-3.5 w-3.5 opacity-80" />
                  )}
                  <span>{getDatabaseLayoutMeta(view).label}</span>
                  <ChevronDown className="h-3 w-3 opacity-65" />
                </button>

                {showLayoutMenu && (
                  <div
                    role="menu"
                    aria-label="Database layout options"
                    data-testid="db-layout-picker-popover"
                    className="absolute left-0 top-9.5 z-40 w-64 rounded-2xl border border-black/[0.08] bg-white p-1.5 shadow-xl dark:border-white/[0.11] dark:bg-[#252524]"
                  >
                    <div className="px-2.5 py-1 text-[11px] font-medium text-[#787774] dark:text-[#9B9A97]">
                      Layout style
                    </div>
                    {DATABASE_LAYOUT_OPTIONS.map((opt) => {
                      const isSelected = view === opt.id;
                      const icon =
                        opt.id === 'board' ? (
                          <Columns3 className="h-4 w-4 shrink-0 opacity-80" />
                        ) : opt.id === 'list' ? (
                          <ListIcon className="h-4 w-4 shrink-0 opacity-80" />
                        ) : opt.id === 'gallery' ? (
                          <LayoutGrid className="h-4 w-4 shrink-0 opacity-80" />
                        ) : opt.id === 'calendar' ? (
                          <Calendar className="h-4 w-4 shrink-0 opacity-80" />
                        ) : opt.id === 'form' ? (
                          <FileSpreadsheet className="h-4 w-4 shrink-0 opacity-80" />
                        ) : opt.id === 'timeline' ? (
                          <CalendarRange className="h-4 w-4 shrink-0 opacity-80" />
                        ) : opt.id === 'canvas' ? (
                          <BarChart3 className="h-4 w-4 shrink-0 opacity-80" />
                        ) : opt.id === 'split' ? (
                          <Columns2 className="h-4 w-4 shrink-0 opacity-80" />
                        ) : (
                          <Table2 className="h-4 w-4 shrink-0 opacity-80" />
                        );
                      return (
                        <button
                          key={opt.id}
                          type="button"
                          role="menuitemradio"
                          aria-checked={isSelected}
                          data-testid={`db-view-tab-${opt.id}`}
                          onClick={() => {
                            setView(opt.id);
                            persistUpdatedSavedView((cur) => ({ ...cur, layout: opt.id }));
                            setShowLayoutMenu(false);
                          }}
                          className={`flex w-full items-start gap-2.5 rounded-xl px-2.5 py-2 text-left transition-colors ${
                            isSelected
                              ? 'bg-[#2383E2]/10 text-[#2383E2] dark:bg-[#2383E2]/18 dark:text-[#7EB9F0]'
                              : 'text-[#2F2E2B] hover:bg-black/[0.045] dark:text-[#E6E5E1] dark:hover:bg-white/[0.07]'
                          }`}
                        >
                          <span className="mt-0.5">{icon}</span>
                          <span className="min-w-0 flex-1">
                            <span className="block text-[12.5px] font-medium leading-tight">
                              {opt.label}
                            </span>
                            <span className="mt-0.5 block text-[11px] leading-snug text-[#787774] dark:text-[#9B9A97]">
                              {opt.description}
                            </span>
                          </span>
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
              {/* Hidden CSV input stays permanently mounted so file dialog never unmounts */}
              {!readOnly && onImportCsv && (
                <input
                  ref={csvInputRef}
                  type="file"
                  accept=".csv,text/csv"
                  className="hidden"
                  onChange={(e) => {
                    const file = e.target.files?.[0];
                    if (!file) return;
                    const reader = new FileReader();
                    reader.onload = () => {
                      const text = typeof reader.result === 'string' ? reader.result : '';
                      const added = onImportCsv(text);
                      setCsvNotice(
                        added > 0
                          ? `Imported ${added} row${added === 1 ? '' : 's'} from ${file.name}.`
                          : `No rows found in ${file.name}.`
                      );
                    };
                    reader.readAsText(file);
                    e.target.value = '';
                  }}
                />
              )}

              {hiddenProperties.length > 0 && (
                <button
                  type="button"
                  onClick={() => {
                    for (const hp of hiddenProperties) {
                      onUpdateProperty?.(hp.id, { hidden: false });
                    }
                  }}
                  className="inline-flex h-8 items-center gap-1.5 rounded-xl px-2.5 text-[11.5px] font-medium tabular-nums text-[#2383E2] whitespace-nowrap shrink-0 hover:bg-[#2383E2]/[0.08] dark:text-[#6CB2F7]"
                >
                  <Eye className="h-3.5 w-3.5" />
                  <span>{hiddenProperties.length} hidden</span>
                </button>
              )}

              {/* GROUP 2: Grouped Search · Filter · Sort Surface Island */}
              <div className="flex items-center gap-0.5 rounded-xl border border-black/[0.06] bg-[#F6F6F4] p-0.5 dark:border-white/[0.08] dark:bg-[#222221]">
                <div className="relative flex items-center">
                  <Search className="pointer-events-none absolute left-2.5 h-3.5 w-3.5 text-[#9B9A97]" />
                  <input
                    type="search"
                    aria-label="Filter database rows"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="Search..."
                    className="h-7 w-28 rounded-lg bg-transparent pl-7.5 pr-2 text-[12px] text-[#2F2E2B] outline-none transition-all placeholder:text-[#9B9A97] focus:w-40 focus:bg-white dark:text-[#E6E5E1] dark:focus:bg-[#2C2C2A]"
                  />
                </div>

                <span aria-hidden="true" className="h-3.5 w-[1px] bg-black/[0.07] dark:bg-white/[0.09]" />

                <button
                  type="button"
                  data-testid="db-filter-popover-btn"
                  aria-expanded={showFilterBuilder}
                  onClick={() => {
                    setShowFilterBuilder((v) => !v);
                    setShowSortBuilder(false);
                  }}
                  className={`inline-flex h-7 items-center gap-1 rounded-lg px-2.5 text-[12px] tabular-nums whitespace-nowrap shrink-0 transition-colors ${
                    activeSavedView.filters.length > 0 || showFilterBuilder
                      ? 'bg-white font-medium text-[#2383E2] shadow-2xs dark:bg-[#2E2E2C] dark:text-[#6CB2F7]'
                      : 'text-[#6B6963] hover:text-[#2F2E2B] dark:text-[#A8A7A2] dark:hover:text-white'
                  }`}
                >
                  <Filter className="h-3 w-3" />
                  <span>
                    Filter{activeSavedView.filters.length > 0 ? ` (${activeSavedView.filters.length})` : ''}
                  </span>
                </button>

                <button
                  type="button"
                  data-testid="db-sort-popover-btn"
                  aria-expanded={showSortBuilder}
                  onClick={() => {
                    setShowSortBuilder((v) => !v);
                    setShowFilterBuilder(false);
                  }}
                  className={`inline-flex h-7 items-center gap-1 rounded-lg px-2.5 text-[12px] tabular-nums whitespace-nowrap shrink-0 transition-colors ${
                    activeSavedView.sorts.length > 0 || showSortBuilder
                      ? 'bg-white font-medium text-[#2383E2] shadow-2xs dark:bg-[#2E2E2C] dark:text-[#6CB2F7]'
                      : 'text-[#6B6963] hover:text-[#2F2E2B] dark:text-[#A8A7A2] dark:hover:text-white'
                  }`}
                >
                  <ArrowUpDown className="h-3 w-3" />
                  <span>
                    Sort{activeSavedView.sorts.length > 0 ? ` (${activeSavedView.sorts.length})` : ''}
                  </span>
                </button>
              </div>

              {/* 1-Click Shareable Public Intake Form */}
              {!readOnly && !isPeekOpen && (
                <button
                  type="button"
                  data-testid="db-share-public-form-btn"
                  onClick={() => setShowPublicFormModal(true)}
                  className="inline-flex h-8 items-center gap-1.5 rounded-xl border border-black/[0.08] bg-white px-3 text-[12px] font-medium text-[#2F2E2B] whitespace-nowrap shrink-0 transition-colors hover:bg-black/[0.04] dark:border-white/[0.1] dark:bg-[#252524] dark:text-[#EAE9E5] dark:hover:bg-white/[0.07]"
                >
                  <Link2 className="h-3.5 w-3.5 text-[#0F7B6C] dark:text-[#4DAB9A]" />
                  <span>Share Form</span>
                </button>
              )}

              {/* GROUP 3: Single "···" Database Tools Menu (Automations, CSV, Canvas, 10k) */}
              {(!readOnly || view === 'table') && !isPeekOpen && (
                <div ref={toolsMenuRef} className="relative">
                  <button
                    type="button"
                    data-testid="db-tools-menu-btn"
                    aria-label="Database tools and actions"
                    aria-expanded={showToolsMenu}
                    onClick={() => {
                      setShowToolsMenu((v) => !v);
                      setShowLayoutMenu(false);
                    }}
                    className={`flex h-8 w-8 items-center justify-center rounded-xl border border-black/[0.06] transition-colors dark:border-white/[0.08] ${
                      showToolsMenu || showAutomations
                        ? 'bg-black/[0.07] text-[#2F2E2B] dark:bg-white/[0.12] dark:text-white'
                        : 'bg-[#F6F6F4] text-[#6B6963] hover:bg-black/[0.05] hover:text-[#2F2E2B] dark:bg-[#222221] dark:text-[#A8A7A2] dark:hover:bg-white/[0.08] dark:hover:text-white'
                    }`}
                  >
                    <MoreHorizontal className="h-4 w-4" />
                  </button>

                  {showToolsMenu && (
                    <div
                      role="menu"
                      aria-label="Database tools"
                      data-testid="db-tools-menu-popover"
                      className="absolute right-0 top-9.5 z-40 w-60 rounded-2xl border border-black/[0.08] bg-white p-1.5 text-[12.5px] shadow-xl dark:border-white/[0.11] dark:bg-[#252524]"
                    >
                      <div className="px-2.5 py-1 text-[11px] font-medium text-[#787774] dark:text-[#9B9A97]">
                        Database tools
                      </div>

                      {!readOnly && onUpdateDatabaseMeta && (
                        <button
                          type="button"
                          role="menuitem"
                          data-testid="db-automations-btn"
                          onClick={() => {
                            if (!autoTriggerPropId) {
                              const defaultTrigger =
                                statusProp?.id || database.properties[0]?.id || '';
                              setAutoTriggerPropId(defaultTrigger);
                            }
                            if (!autoTargetPropId) {
                              const nonTrigger = database.properties.find(
                                (p) => p.id !== (statusProp?.id || '') && p.type !== 'title'
                              );
                              setAutoTargetPropId(nonTrigger?.id || database.properties[0]?.id || '');
                            }
                            setShowAutomations((prev) => !prev);
                            setShowToolsMenu(false);
                          }}
                          className="flex h-8.5 w-full items-center gap-2.5 rounded-xl px-2.5 text-left text-[#2F2E2B] hover:bg-black/[0.05] dark:text-[#E6E5E1] dark:hover:bg-white/[0.07]"
                        >
                          <Zap className="h-3.5 w-3.5 text-[#787774]" />
                          <span>Automations</span>
                        </button>
                      )}

                      {!readOnly && onImportCsv && (
                        <button
                          type="button"
                          role="menuitem"
                          data-testid="db-import-csv-btn"
                          onClick={() => {
                            setShowToolsMenu(false);
                            csvInputRef.current?.click();
                          }}
                          className="flex h-8.5 w-full items-center gap-2.5 rounded-xl px-2.5 text-left text-[#2F2E2B] hover:bg-black/[0.05] dark:text-[#E6E5E1] dark:hover:bg-white/[0.07]"
                        >
                          <Upload className="h-3.5 w-3.5 text-[#787774]" />
                          <span>Import CSV</span>
                        </button>
                      )}

                      {view === 'table' && (
                        <button
                          type="button"
                          role="menuitem"
                          data-testid="convert-to-canvas-btn"
                          onClick={() => {
                            const nextCfg =
                              database.canvasConfig ?? generateDefaultCanvasConfig(database);
                            onUpdateDatabaseMeta?.({ canvasConfig: nextCfg, defaultView: 'split' });
                            setView('split');
                            setShowToolsMenu(false);
                          }}
                          className="flex h-8.5 w-full items-center gap-2.5 rounded-xl px-2.5 text-left text-[#2F2E2B] hover:bg-black/[0.05] dark:text-[#E6E5E1] dark:hover:bg-white/[0.07]"
                        >
                          <Sparkles className="h-3.5 w-3.5 text-[#787774]" />
                          <span>Open Sheet + Canvas</span>
                        </button>
                      )}

                      {!readOnly && onUpdateDatabaseMeta && (
                        <button
                          type="button"
                          role="menuitem"
                          data-testid="db-toggle-schema-lock-btn"
                          onClick={() => {
                            const nextLocked = !database.schemaLocked;
                            onUpdateDatabaseMeta({ schemaLocked: nextLocked });
                            if (nextLocked) setShowAddCol(false);
                            setShowToolsMenu(false);
                          }}
                          className="flex h-8.5 w-full items-center gap-2.5 rounded-xl px-2.5 text-left text-[#2F2E2B] hover:bg-black/[0.05] dark:text-[#E6E5E1] dark:hover:bg-white/[0.07]"
                        >
                          {database.schemaLocked ? (
                            <Unlock className="h-3.5 w-3.5 text-amber-600 dark:text-amber-400" />
                          ) : (
                            <Lock className="h-3.5 w-3.5 text-[#787774]" />
                          )}
                          <span>{database.schemaLocked ? 'Unlock schema' : 'Lock schema'}</span>
                        </button>
                      )}

                      {!readOnly && onBulkGenerateRows && (
                        <>
                          <div className="my-1 border-t border-black/[0.06] dark:border-white/[0.08]" />
                          <button
                            type="button"
                            role="menuitem"
                            data-testid="db-generate-10k-btn"
                            onClick={() => {
                              const added = onBulkGenerateRows(10000);
                              setCsvNotice(
                                `Generated ${added.toLocaleString()} rows — virtualized table window active.`
                              );
                              setShowToolsMenu(false);
                            }}
                            className="flex h-8.5 w-full items-center justify-between rounded-xl px-2.5 text-left text-[#5A5852] hover:bg-black/[0.05] dark:text-[#A8A7A2] dark:hover:bg-white/[0.07]"
                          >
                            <span>Load 10k benchmark rows</span>
                            <span className="font-mono text-[10.5px] opacity-70">10k</span>
                          </button>
                        </>
                      )}
                    </div>
                  )}
                </div>
              )}

              {/* GROUP 4: Primary Split New | ▾ Templates Menu */}
              {!readOnly && (
                <DatabaseTemplatesMenu
                  database={database}
                  onAddBlankRow={() => {
                    const id = onAddRow();
                    setPeekRowId(id);
                  }}
                  onAddFromTemplate={(tpl) => {
                    const initProps: Record<string, PropertyValue> = {
                      ...(tpl.defaultProperties ?? {}),
                    };
                    if (titleProp && initProps.title && !initProps[titleProp.id]) {
                      initProps[titleProp.id] = initProps.title;
                    } else if (titleProp && !initProps[titleProp.id] && tpl.name) {
                      initProps[titleProp.id] = tpl.name;
                    }
                    const id = onAddRow(initProps, { template: tpl });
                    setPeekRowId(id);
                  }}
                  onSaveNewTemplate={
                    !schemaLocked && onUpdateDatabaseMeta
                      ? (tpl) =>
                          onUpdateDatabaseMeta({
                            templates: [...(database.templates ?? []), tpl],
                          })
                      : undefined
                  }
                />
              )}
            </div>
          </div>

          {/* New Saved View Inline Prompt */}
          {showNewViewPrompt && !readOnly && onUpdateDatabaseMeta && (
            <form
              data-testid="db-new-saved-view-form"
              onSubmit={(e) => {
                e.preventDefault();
                const name = newViewName.trim() || `View ${savedViews.length + 1}`;
                const created: DatabaseSavedView = {
                  id: `view_${Date.now().toString(36)}`,
                  name,
                  layout: view,
                  filterConjunction: 'and',
                  filters: [],
                  sorts: [],
                  groupByPropertyId: database.groupByPropertyId,
                };
                const nextViews = [...savedViews, created];
                setActiveSavedViewId(created.id);
                onUpdateDatabaseMeta({
                  savedViews: nextViews,
                  activeViewId: created.id,
                  defaultView: created.layout,
                });
                setShowNewViewPrompt(false);
                setNewViewName('');
              }}
              className="mb-2.5 flex flex-wrap items-center gap-2 rounded-md border border-black/[0.08] bg-[#FBFBFA] px-3 py-2 text-xs dark:border-white/[0.1] dark:bg-[#1E1E1E]"
            >
              <span className="font-medium text-[#37352F] dark:text-[#E6E5E1]">New saved view:</span>
              <input
                type="text"
                aria-label="Saved view name"
                data-testid="db-new-saved-view-input"
                value={newViewName}
                onChange={(e) => setNewViewName(e.target.value)}
                placeholder="e.g. Blocked items"
                className="h-7 w-48 rounded border border-black/[0.1] bg-white px-2 text-xs text-[#37352F] outline-none focus:border-[#2383E2] dark:border-white/[0.12] dark:bg-[#262626] dark:text-[#F1F1EF]"
              />
              <button
                type="submit"
                data-testid="db-save-new-view-btn"
                className="h-7 rounded bg-[#2383E2] px-2.5 text-xs font-medium text-white whitespace-nowrap shrink-0 hover:bg-[#1B6EC2]"
              >
                Create view
              </button>
              <button
                type="button"
                onClick={() => setShowNewViewPrompt(false)}
                className="h-7 rounded px-2 text-xs text-[#787774] whitespace-nowrap shrink-0 hover:text-[#37352F] dark:hover:text-white"
              >
                Cancel
              </button>
            </form>
          )}

          {/* Compound AND / OR Filter Rule Builder */}
          {showFilterBuilder && (
            <div
              data-testid="db-filter-panel"
              className="mb-2.5 space-y-2 rounded-md border border-black/[0.08] bg-[#FBFBFA] p-3 text-xs dark:border-white/[0.1] dark:bg-[#1E1E1E]"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <span className="font-medium text-[#37352F] dark:text-[#E6E5E1]">
                    Filters for &ldquo;{activeSavedView.name}&rdquo;
                  </span>
                  <div className="inline-flex items-center rounded border border-black/[0.09] bg-white p-0.5 dark:border-white/[0.12] dark:bg-[#252525]">
                    {(['and', 'or'] as const).map((conj) => (
                      <button
                        key={conj}
                        type="button"
                        data-testid={`db-filter-conj-${conj}`}
                        onClick={() =>
                          persistUpdatedSavedView((cur) => ({ ...cur, filterConjunction: conj }))
                        }
                        className={`rounded px-2 py-0.5 text-[11px] font-medium uppercase whitespace-nowrap shrink-0 transition-colors ${
                          activeSavedView.filterConjunction === conj
                            ? 'bg-[#2383E2] text-white'
                            : 'text-[#787774] hover:text-[#37352F] dark:text-[#9B9A97] dark:hover:text-white'
                        }`}
                      >
                        {conj}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    data-testid="db-add-filter-rule-btn"
                    onClick={() => {
                      const defaultProp = statusProp ?? database.properties[0];
                      if (!defaultProp) return;
                      const defaultOp = getDefaultOperatorsForProperty(defaultProp)[0] ?? 'contains';
                      const defaultVal =
                        defaultProp.options && defaultProp.options.length > 0
                          ? defaultProp.options[0]
                          : '';
                      const nextRule: DatabaseFilterRule = {
                        id: `f_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 5)}`,
                        propId: defaultProp.id,
                        operator: defaultOp,
                        value: defaultVal,
                      };
                      persistUpdatedSavedView((cur) => ({
                        ...cur,
                        filters: [...cur.filters, nextRule],
                      }));
                    }}
                    className="inline-flex items-center gap-1 rounded bg-white px-2 py-1 text-[11.5px] font-medium text-[#2383E2] border border-black/[0.09] whitespace-nowrap shrink-0 hover:bg-black/[0.03] dark:border-white/[0.12] dark:bg-[#262626] dark:text-[#6CB2F7]"
                  >
                    <Plus className="h-3 w-3" />
                    <span>Add filter</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setShowFilterBuilder(false)}
                    className="text-[11px] text-[#787774] hover:text-[#37352F] dark:hover:text-white"
                  >
                    Done
                  </button>
                </div>
              </div>

              {activeSavedView.filters.length === 0 ? (
                <div className="text-[11.5px] text-[#787774] dark:text-[#9B9A97]">
                  No active filter rules on this view. Click &ldquo;Add filter&rdquo; to add a rule.
                </div>
              ) : (
                <div className="space-y-1.5">
                  {activeSavedView.filters.map((rule, idx) => {
                    const ruleProp =
                      database.properties.find((p) => p.id === rule.propId) ??
                      database.properties[0];
                    const allowedOps = getDefaultOperatorsForProperty(ruleProp);
                    const needsValue =
                      rule.operator !== 'is_empty' &&
                      rule.operator !== 'is_not_empty' &&
                      rule.operator !== 'is_checked' &&
                      rule.operator !== 'is_unchecked';
                    return (
                      <div
                        key={rule.id}
                        data-testid={`db-filter-rule-${idx}`}
                        className="flex flex-wrap items-center gap-1.5"
                      >
                        <span className="w-12 text-[11px] font-mono text-[#787774] dark:text-[#9B9A97]">
                          {idx === 0 ? 'Where' : activeSavedView.filterConjunction.toUpperCase()}
                        </span>
                        <select
                          aria-label={`Filter rule ${idx + 1} property`}
                          value={rule.propId}
                          onChange={(e) => {
                            const nextProp = database.properties.find(
                              (p) => p.id === e.target.value
                            );
                            const nextOp = getDefaultOperatorsForProperty(nextProp)[0] ?? 'contains';
                            const nextVal = nextProp?.options?.[0] ?? '';
                            persistUpdatedSavedView((cur) => ({
                              ...cur,
                              filters: cur.filters.map((r) =>
                                r.id === rule.id
                                  ? { ...r, propId: e.target.value, operator: nextOp, value: nextVal }
                                  : r
                              ),
                            }));
                          }}
                          className="h-7 rounded border border-black/[0.1] bg-white px-2 text-xs text-[#37352F] outline-none dark:border-white/[0.12] dark:bg-[#262626] dark:text-[#F1F1EF]"
                        >
                          {database.properties.map((p) => (
                            <option key={p.id} value={p.id}>
                              {p.name}
                            </option>
                          ))}
                        </select>

                        <select
                          aria-label={`Filter rule ${idx + 1} operator`}
                          value={rule.operator}
                          onChange={(e) => {
                            const op = e.target.value as DatabaseFilterOperator;
                            persistUpdatedSavedView((cur) => ({
                              ...cur,
                              filters: cur.filters.map((r) =>
                                r.id === rule.id ? { ...r, operator: op } : r
                              ),
                            }));
                          }}
                          className="h-7 rounded border border-black/[0.1] bg-white px-2 text-xs text-[#37352F] outline-none dark:border-white/[0.12] dark:bg-[#262626] dark:text-[#F1F1EF]"
                        >
                          {allowedOps.map((op) => (
                            <option key={op} value={op}>
                              {DATABASE_FILTER_OPERATOR_LABELS[op]}
                            </option>
                          ))}
                        </select>

                        {needsValue &&
                          (ruleProp?.options && ruleProp.options.length > 0 ? (
                            <select
                              aria-label={`Filter rule ${idx + 1} value`}
                              value={rule.value ?? ''}
                              onChange={(e) =>
                                persistUpdatedSavedView((cur) => ({
                                  ...cur,
                                  filters: cur.filters.map((r) =>
                                    r.id === rule.id ? { ...r, value: e.target.value } : r
                                  ),
                                }))
                              }
                              className="h-7 rounded border border-black/[0.1] bg-white px-2 text-xs text-[#37352F] outline-none dark:border-white/[0.12] dark:bg-[#262626] dark:text-[#F1F1EF]"
                            >
                              {ruleProp.options.map((opt) => (
                                <option key={opt} value={opt}>
                                  {opt}
                                </option>
                              ))}
                            </select>
                          ) : (
                            <input
                              type="text"
                              aria-label={`Filter rule ${idx + 1} value`}
                              value={rule.value ?? ''}
                              onChange={(e) =>
                                persistUpdatedSavedView((cur) => ({
                                  ...cur,
                                  filters: cur.filters.map((r) =>
                                    r.id === rule.id ? { ...r, value: e.target.value } : r
                                  ),
                                }))
                              }
                              placeholder="Value..."
                              className="h-7 w-36 rounded border border-black/[0.1] bg-white px-2 text-xs text-[#37352F] outline-none focus:border-[#2383E2] dark:border-white/[0.12] dark:bg-[#262626] dark:text-[#F1F1EF]"
                            />
                          ))}

                        <button
                          type="button"
                          aria-label={`Remove filter rule ${idx + 1}`}
                          onClick={() =>
                            persistUpdatedSavedView((cur) => ({
                              ...cur,
                              filters: cur.filters.filter((r) => r.id !== rule.id),
                            }))
                          }
                          className="flex h-7 w-7 items-center justify-center rounded text-[#787774] hover:bg-black/[0.05] hover:text-red-600 dark:hover:bg-white/[0.07]"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {/* Multi-Column Sort Stack Builder */}
          {showSortBuilder && (
            <div
              data-testid="db-sort-panel"
              className="mb-2.5 space-y-2 rounded-md border border-black/[0.08] bg-[#FBFBFA] p-3 text-xs dark:border-white/[0.1] dark:bg-[#1E1E1E]"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-medium text-[#37352F] dark:text-[#E6E5E1]">
                  Sort order for &ldquo;{activeSavedView.name}&rdquo;
                </span>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    data-testid="db-add-sort-rule-btn"
                    onClick={() => {
                      const defaultProp = database.properties[0];
                      if (!defaultProp) return;
                      const nextSort: DatabaseSortRule = {
                        id: `s_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 5)}`,
                        propId: defaultProp.id,
                        direction: 'asc',
                      };
                      persistUpdatedSavedView((cur) => ({
                        ...cur,
                        sorts: [...cur.sorts, nextSort],
                      }));
                    }}
                    className="inline-flex items-center gap-1 rounded bg-white px-2 py-1 text-[11.5px] font-medium text-[#2383E2] border border-black/[0.09] whitespace-nowrap shrink-0 hover:bg-black/[0.03] dark:border-white/[0.12] dark:bg-[#262626] dark:text-[#6CB2F7]"
                  >
                    <Plus className="h-3 w-3" />
                    <span>Add sort</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setShowSortBuilder(false)}
                    className="text-[11px] text-[#787774] hover:text-[#37352F] dark:hover:text-white"
                  >
                    Done
                  </button>
                </div>
              </div>

              {activeSavedView.sorts.length === 0 ? (
                <div className="text-[11.5px] text-[#787774] dark:text-[#9B9A97]">
                  Manual CRDT row order active. Click &ldquo;Add sort&rdquo; to stack multi-column sorts.
                </div>
              ) : (
                <div className="space-y-1.5">
                  {activeSavedView.sorts.map((sortRule, idx) => (
                    <div
                      key={sortRule.id}
                      data-testid={`db-sort-rule-${idx}`}
                      className="flex flex-wrap items-center gap-1.5"
                    >
                      <span className="w-12 text-[11px] font-mono tabular-nums text-[#787774] dark:text-[#9B9A97]">
                        #{idx + 1}
                      </span>
                      <select
                        aria-label={`Sort rule ${idx + 1} property`}
                        value={sortRule.propId}
                        onChange={(e) =>
                          persistUpdatedSavedView((cur) => ({
                            ...cur,
                            sorts: cur.sorts.map((s) =>
                              s.id === sortRule.id ? { ...s, propId: e.target.value } : s
                            ),
                          }))
                        }
                        className="h-7 rounded border border-black/[0.1] bg-white px-2 text-xs text-[#37352F] outline-none dark:border-white/[0.12] dark:bg-[#262626] dark:text-[#F1F1EF]"
                      >
                        {database.properties.map((p) => (
                          <option key={p.id} value={p.id}>
                            {p.name}
                          </option>
                        ))}
                      </select>

                      <select
                        aria-label={`Sort rule ${idx + 1} direction`}
                        value={sortRule.direction}
                        onChange={(e) =>
                          persistUpdatedSavedView((cur) => ({
                            ...cur,
                            sorts: cur.sorts.map((s) =>
                              s.id === sortRule.id
                                ? { ...s, direction: e.target.value as 'asc' | 'desc' }
                                : s
                            ),
                          }))
                        }
                        className="h-7 rounded border border-black/[0.1] bg-white px-2 text-xs text-[#37352F] outline-none dark:border-white/[0.12] dark:bg-[#262626] dark:text-[#F1F1EF]"
                      >
                        <option value="asc">Ascending</option>
                        <option value="desc">Descending</option>
                      </select>

                      <button
                        type="button"
                        aria-label={`Remove sort rule ${idx + 1}`}
                        onClick={() =>
                          persistUpdatedSavedView((cur) => ({
                            ...cur,
                            sorts: cur.sorts.filter((s) => s.id !== sortRule.id),
                          }))
                        }
                        className="flex h-7 w-7 items-center justify-center rounded text-[#787774] hover:bg-black/[0.05] hover:text-red-600 dark:hover:bg-white/[0.07]"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {showAutomations && !readOnly && onUpdateDatabaseMeta && (
            <div
              data-testid="db-automations-panel"
              className="mb-3 rounded-lg border border-black/[0.09] bg-[#FBFBFA] p-3.5 text-xs dark:border-white/[0.1] dark:bg-[#1E1E1E] space-y-3"
            >
              <div className="flex items-center justify-between">
                <div>
                  <div className="font-semibold text-[#37352F] dark:text-white">
                    Database Property-Change Automations
                  </div>
                  <div className="text-[11px] text-[#787774] dark:text-[#9B9A97]">
                    Trigger assignee updates or Inbox notifications automatically when a tracker field changes.
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setShowAutomations(false)}
                  className="text-[11px] text-[#787774] hover:text-[#37352F] dark:hover:text-white"
                >
                  Close
                </button>
              </div>

              {(database.automations ?? []).length > 0 && (
                <div className="space-y-1.5">
                  {(database.automations ?? []).map((rule) => {
                    const trigName =
                      database.properties.find((p) => p.id === rule.triggerPropId)?.name ||
                      rule.triggerPropId;
                    return (
                      <div
                        key={rule.id}
                        className="flex flex-wrap items-center justify-between gap-2 rounded border border-black/[0.08] bg-white px-3 py-2 dark:border-white/[0.09] dark:bg-[#252525]"
                      >
                        <div className="text-[#37352F] dark:text-[#E6E5E1]">
                          <span className="font-medium">{rule.name}</span>
                          <span className="text-[#787774] dark:text-[#9B9A97]">
                            {' '}
                            · When {trigName} = {rule.triggerEquals}
                          </span>
                        </div>
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() => {
                              const nextRules = (database.automations ?? []).map((r) =>
                                r.id === rule.id ? { ...r, enabled: !r.enabled } : r
                              );
                              onUpdateDatabaseMeta({ automations: nextRules });
                            }}
                            className="text-[11px] font-medium text-[#2383E2] hover:underline whitespace-nowrap shrink-0"
                          >
                            {rule.enabled ? 'Enabled' : 'Paused'}
                          </button>
                          <button
                            type="button"
                            aria-label={`Delete automation ${rule.name}`}
                            onClick={() => {
                              const nextRules = (database.automations ?? []).filter(
                                (r) => r.id !== rule.id
                              );
                              onUpdateDatabaseMeta({ automations: nextRules });
                            }}
                            className="text-[#787774] hover:text-red-600"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-5 gap-2 items-end pt-1">
                <label className="flex flex-col gap-1 text-[11px] text-[#5C5A54] dark:text-[#A3A29E]">
                  <span>When Property</span>
                  <select
                    value={autoTriggerPropId}
                    onChange={(e) => setAutoTriggerPropId(e.target.value)}
                    className="h-8 rounded border border-black/[0.12] bg-white px-2 text-xs text-[#37352F] dark:border-white/[0.14] dark:bg-[#252525] dark:text-[#E6E5E1]"
                  >
                    {database.properties.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name}
                      </option>
                    ))}
                  </select>
                </label>

                <label className="flex flex-col gap-1 text-[11px] text-[#5C5A54] dark:text-[#A3A29E]">
                  <span>Equals Value</span>
                  <input
                    type="text"
                    value={autoTriggerEquals}
                    onChange={(e) => setAutoTriggerEquals(e.target.value)}
                    placeholder="In Review"
                    className="h-8 rounded border border-black/[0.12] bg-white px-2 text-xs text-[#37352F] dark:border-white/[0.14] dark:bg-[#252525] dark:text-[#E6E5E1]"
                  />
                </label>

                <label className="flex flex-col gap-1 text-[11px] text-[#5C5A54] dark:text-[#A3A29E]">
                  <span>Then Action</span>
                  <select
                    value={autoActionKind}
                    onChange={(e) =>
                      setAutoActionKind(e.target.value as 'notify_inbox' | 'set_property')
                    }
                    className="h-8 rounded border border-black/[0.12] bg-white px-2 text-xs text-[#37352F] dark:border-white/[0.14] dark:bg-[#252525] dark:text-[#E6E5E1]"
                  >
                    <option value="notify_inbox">Notify @handle in Inbox</option>
                    <option value="set_property">Set Another Property</option>
                  </select>
                </label>

                {autoActionKind === 'set_property' ? (
                  <label className="flex flex-col gap-1 text-[11px] text-[#5C5A54] dark:text-[#A3A29E]">
                    <span>Target Property &amp; Value</span>
                    <div className="flex gap-1">
                      <select
                        value={autoTargetPropId}
                        onChange={(e) => setAutoTargetPropId(e.target.value)}
                        className="h-8 w-1/2 rounded border border-black/[0.12] bg-white px-1.5 text-xs text-[#37352F] dark:border-white/[0.14] dark:bg-[#252525] dark:text-[#E6E5E1]"
                      >
                        {database.properties
                          .filter((p) => p.id !== autoTriggerPropId)
                          .map((p) => (
                            <option key={p.id} value={p.id}>
                              {p.name}
                            </option>
                          ))}
                      </select>
                      <input
                        type="text"
                        value={autoTargetValue}
                        onChange={(e) => setAutoTargetValue(e.target.value)}
                        placeholder="@qa-lead"
                        className="h-8 w-1/2 rounded border border-black/[0.12] bg-white px-2 text-xs text-[#37352F] dark:border-white/[0.14] dark:bg-[#252525] dark:text-[#E6E5E1]"
                      />
                    </div>
                  </label>
                ) : (
                  <label className="flex flex-col gap-1 text-[11px] text-[#5C5A54] dark:text-[#A3A29E]">
                    <span>Recipient Handle</span>
                    <input
                      type="text"
                      value={autoTargetValue}
                      onChange={(e) => setAutoTargetValue(e.target.value)}
                      placeholder="@qa-lead"
                      className="h-8 rounded border border-black/[0.12] bg-white px-2 text-xs text-[#37352F] dark:border-white/[0.14] dark:bg-[#252525] dark:text-[#E6E5E1]"
                    />
                  </label>
                )}

                <button
                  type="button"
                  onClick={() => {
                    if (!autoTriggerPropId || !autoTriggerEquals.trim()) return;
                    const trigProp = database.properties.find((p) => p.id === autoTriggerPropId);
                    const newRule: DatabaseAutomationRule = {
                      id: `auto_${Date.now().toString(36)}`,
                      name:
                        autoActionKind === 'notify_inbox'
                          ? `Notify ${autoTargetValue || '@qa-lead'} on ${autoTriggerEquals}`
                          : `Auto-set field on ${trigProp?.name || 'change'} = ${autoTriggerEquals}`,
                      enabled: true,
                      triggerPropId: autoTriggerPropId,
                      triggerEquals: autoTriggerEquals.trim(),
                      actions:
                        autoActionKind === 'notify_inbox'
                          ? [
                              {
                                kind: 'notify_inbox',
                                recipient: autoTargetValue.trim() || '@qa-lead',
                                messageTemplate: `{{row.title}} moved to ${autoTriggerEquals.trim()}`,
                              },
                            ]
                          : [
                              {
                                kind: 'set_property',
                                targetPropId: autoTargetPropId,
                                value: autoTargetValue,
                              },
                            ],
                    };
                    onUpdateDatabaseMeta({
                      automations: [...(database.automations ?? []), newRule],
                    });
                  }}
                  className="h-8 rounded-md bg-[#37352F] px-3 text-xs font-medium text-white whitespace-nowrap shrink-0 hover:bg-[#262520] dark:bg-[#E6E5E1] dark:text-[#191919]"
                >
                  Add Rule
                </button>
              </div>
            </div>
          )}

          {csvNotice && (
            <div className="mb-3 flex items-center justify-between rounded-md border border-emerald-600/25 bg-emerald-500/[0.07] px-3 py-1.5 text-xs text-emerald-800 dark:text-emerald-300">
              <span>{csvNotice}</span>
              <button type="button" onClick={() => setCsvNotice(null)} className="text-[11px] opacity-75 hover:opacity-100">
                Dismiss
              </button>
            </div>
          )}

          {/* VIEW 0: FULL DATA CANVAS VIEW */}
          {view === 'canvas' && (
            <DatabaseCanvasView
              database={database}
              rows={filteredRows}
              activeGroupFilter={canvasActiveGroupFilter}
              onFilterByGroup={applyCanvasGroupFilter}
              onUpdateCanvasConfig={(nextCfg: DatabaseCanvasConfig) =>
                onUpdateDatabaseMeta?.({ canvasConfig: nextCfg })
              }
              onRecordSnapshot={(snap: DatabaseSnapshotRecord) =>
                onUpdateDatabaseMeta?.({ snapshots: [...(database.snapshots ?? []), snap] })
              }
            />
          )}

          {/* VIEW 1 & SPLIT: TABLE + OPTIONAL LIVE DATA CANVAS */}
          {(view === 'table' || view === 'split') && (() => {
            const orderedTableRows = hierarchicalTableItems.map((item) => item.row);
            const virtualWin =
              orderedTableRows.length > 80
                ? computeVirtualWindow({
                    totalCount: orderedTableRows.length,
                    scrollTop: tableScrollTop,
                    viewportHeight: 600,
                    rowHeight: 40,
                    overscan: 10,
                  })
                : null;
            const visibleRows = virtualWin
              ? orderedTableRows.slice(virtualWin.startIndex, virtualWin.endIndex)
              : orderedTableRows;

            return (
              <div className={view === 'split' ? 'grid grid-cols-1 gap-5 xl:grid-cols-12' : ''}>
                <div className={view === 'split' ? 'xl:col-span-6' : ''}>
                  <div className="overflow-hidden border-t border-b border-black/[0.08] dark:border-white/[0.08]">
                    <div
                      data-testid="database-table-scroll"
                      onScroll={(e) => setTableScrollTop(e.currentTarget.scrollTop)}
                      className="max-h-[680px] overflow-auto"
                    >
                      <table className="w-full border-collapse text-left">
                        <thead className="sticky top-0 z-10">
                          <tr className="border-b border-black/[0.08] bg-white text-[11.5px] font-normal text-[#787774] dark:border-white/[0.08] dark:bg-[#191919] dark:text-[#8E8D89]">
                            {visibleProperties.map((prop) => {
                              const typeGlyph = getPropertyGlyph(prop.type, prop.name);
                              const isFrozen = Boolean(prop.frozen);
                              return (
                                <th
                                  key={prop.id}
                                  className={`border-r border-black/[0.055] p-0 font-normal whitespace-nowrap last:border-r-0 dark:border-white/[0.06] ${
                                    isFrozen
                                      ? 'sticky left-0 z-20 bg-white dark:bg-[#191919]'
                                      : ''
                                  } ${prop.type === 'number' || prop.type === 'rollup' ? 'text-right' : ''}`}
                                  style={{
                                    minWidth: `${
                                      prop.type === 'title'
                                        ? Math.max(prop.width ?? 270, 270)
                                        : prop.width ?? 120
                                    }px`,
                                  }}
                                >
                                  <button
                                    type="button"
                                    data-testid={`db-col-header-${prop.id}`}
                                    onClick={(e) => openColumnMenu(prop.id, e.currentTarget)}
                                    className={`flex w-full items-center gap-1.5 px-2.5 py-1.5 transition-colors hover:bg-black/[0.04] dark:hover:bg-white/[0.05] ${
                                      prop.type === 'number' || prop.type === 'rollup'
                                        ? 'justify-end'
                                        : 'justify-start'
                                    }`}
                                  >
                                    <span className="text-[10.5px] opacity-75">{typeGlyph}</span>
                                    <span>{prop.name}</span>
                                    {isFrozen && <Pin className="h-2.5 w-2.5 text-[#2383E2]" />}
                                  </button>
                                </th>
                              );
                            })}
                            <th className="w-12 px-2 py-1.5 text-right">
                              {!schemaLocked && (
                                <button
                                  type="button"
                                  data-testid="db-add-column-btn"
                                  onClick={() => setShowAddCol((v) => !v)}
                                  aria-label="Add property column"
                                  className="inline-flex items-center gap-0.5 rounded px-1 py-0.5 text-xs text-[#787774] hover:bg-black/[0.06] hover:text-[#37352F] dark:hover:bg-white/[0.08] dark:hover:text-white"
                                >
                                  <Plus className="h-3.5 w-3.5" />
                                </button>
                              )}
                            </th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-black/[0.055] dark:divide-white/[0.055]">
                          {filteredRows.length === 0 ? (
                            <tr>
                              <td
                                colSpan={visibleProperties.length + 1}
                                className="px-4 py-8 text-center text-xs text-[#787774]"
                              >
                                {readOnly
                                  ? 'No matching items found.'
                                  : 'No matching items found. Click "New" to add a row.'}
                              </td>
                            </tr>
                          ) : (
                            <>
                              {virtualWin && virtualWin.topSpacerPx > 0 && (
                                <tr aria-hidden="true" style={{ height: `${virtualWin.topSpacerPx}px` }}>
                                  <td colSpan={visibleProperties.length + 1} />
                                </tr>
                              )}
                              {visibleRows.map((row) => {
                                const isActiveRow = peekRowId === row.id;
                                return (
                                  <tr
                                    key={row.id}
                                    data-testid={`db-table-row-${row.id}`}
                                    onContextMenu={(e) => {
                                      e.preventDefault();
                                      openRowMenu(row.id, e.clientX, e.clientY);
                                    }}
                                    className={`group h-[34px] transition-colors ${
                                      isActiveRow
                                        ? 'bg-[#2383E2]/[0.06] ring-1 ring-inset ring-[#2383E2] dark:bg-[#2383E2]/[0.12]'
                                        : 'hover:bg-black/[0.02] dark:hover:bg-white/[0.03]'
                                    }`}
                                  >
                                    {visibleProperties.map((prop) => {
                                      const isFrozen = Boolean(prop.frozen);
                                      return (
                                        <td
                                          key={prop.id}
                                          className={`border-r border-black/[0.05] px-2.5 py-1 last:border-r-0 dark:border-white/[0.055] ${
                                            isFrozen
                                              ? 'sticky left-0 z-10 bg-white dark:bg-[#191919]'
                                              : ''
                                          }`}
                                        >
                                          {renderCellEditor(row, prop)}
                                        </td>
                                      );
                                    })}
                                    <td className="px-1.5 py-1 text-right">
                                      <div className="flex items-center justify-end gap-0.5 opacity-0 transition-opacity group-hover:opacity-100 focus-within:opacity-100">
                                        <button
                                          type="button"
                                          onClick={(e) => {
                                            const r = e.currentTarget.getBoundingClientRect();
                                            openRowMenu(row.id, r.left - 220, r.bottom + 4);
                                          }}
                                          aria-label={`More actions for ${String(row.properties[titleProp?.id] ?? 'item')}`}
                                          className="rounded p-1 text-[#787774] hover:bg-black/[0.06] hover:text-[#37352F] dark:hover:bg-white/[0.08] dark:hover:text-white"
                                        >
                                          <MoreHorizontal className="h-3.5 w-3.5" />
                                        </button>
                                      </div>
                                    </td>
                                  </tr>
                                );
                              })}
                              {virtualWin && virtualWin.bottomSpacerPx > 0 && (
                                <tr aria-hidden="true" style={{ height: `${virtualWin.bottomSpacerPx}px` }}>
                                  <td colSpan={visibleProperties.length + 1} />
                                </tr>
                              )}
                            </>
                          )}
                        </tbody>
                        <tfoot>
                          <tr
                            data-testid="database-rollup-row"
                            className="border-t border-black/[0.08] bg-[#FBFBFA] text-[11.5px] text-[#787774] dark:border-white/[0.08] dark:bg-[#1E1E1E] dark:text-[#9B9A97]"
                          >
                            {visibleProperties.map((prop) => {
                              const explicitCalc = computeColumnCalculation(filteredRows, prop);
                              const numStat = numericSumByProp.get(prop.id);
                              let cellText = '';
                              if (explicitCalc) {
                                cellText = `${explicitCalc.label} ${explicitCalc.value}`;
                              } else if (prop.type === 'title') {
                                cellText = `Count ${rollups.totalRows}`;
                              } else if (prop.type === 'checkbox' || prop.type === 'status') {
                                cellText = `${rollups.completionPercent}% done`;
                              } else if (numStat) {
                                cellText = `Σ ${numStat.sum}`;
                              } else if (prop.type === 'formula') {
                                cellText = 'fx live';
                              } else if (prop.type === 'rollup') {
                                cellText = 'rollup';
                              }
                              return (
                                <td
                                  key={prop.id}
                                  className={`border-r border-black/[0.05] px-2.5 py-1.5 font-mono tabular-nums last:border-r-0 dark:border-white/[0.05] ${
                                    prop.type === 'number' || prop.type === 'formula' || prop.type === 'rollup'
                                      ? 'text-right'
                                      : ''
                                  }`}
                                >
                                  {cellText}
                                </td>
                              );
                            })}
                            <td className="px-2 py-1.5 text-right font-mono tabular-nums text-[11px]">
                              {filteredRows.length}
                            </td>
                          </tr>
                        </tfoot>
                      </table>
                    </div>

                    {showAddCol && !schemaLocked && (
                      <form
                        onSubmit={handleCreateProperty}
                        className="flex flex-wrap items-center gap-2 border-t border-black/[0.07] bg-[#FBFBFA] px-3 py-2 dark:border-white/[0.08] dark:bg-[#202020]"
                      >
                        <input
                          type="text"
                          data-testid="new-column-name-input"
                          value={newColName}
                          onChange={(e) => setNewColName(e.target.value)}
                          placeholder="Property name..."
                          required
                          className="h-7 rounded border border-black/[0.12] bg-white px-2 text-xs text-[#37352F] outline-none dark:border-white/[0.12] dark:bg-[#252525] dark:text-white"
                        />
                        <select
                          data-testid="new-column-type-select"
                          value={newColType}
                          onChange={(e) => setNewColType(e.target.value as DatabaseProperty['type'])}
                          className="h-7 rounded border border-black/[0.12] bg-white px-2 text-xs text-[#37352F] outline-none dark:border-white/[0.12] dark:bg-[#252525] dark:text-white"
                        >
                          <option value="select">Select</option>
                          <option value="status">Status</option>
                          <option value="person">Text / Person</option>
                          <option value="number">Number</option>
                          <option value="date">Date</option>
                          <option value="checkbox">Checkbox</option>
                          <option value="unique_id">Unique ID (Auto #)</option>
                          <option value="email">Email</option>
                          <option value="phone">Phone</option>
                          <option value="files">Files & Media</option>
                          <option value="created_time">Created Time</option>
                          <option value="last_edited_time">Last Edited Time</option>
                          <option value="relation">Relation (Cross-DB)</option>
                          <option value="rollup">Rollup</option>
                          <option value="button">Action Button</option>
                          <option value="formula">Formula (fx)</option>
                        </select>
                        {newColType === 'unique_id' && (
                          <input
                            type="text"
                            aria-label="Unique ID prefix"
                            data-testid="new-column-prefix-input"
                            value={newColPrefix}
                            onChange={(e) => setNewColPrefix(e.target.value)}
                            placeholder="Prefix (e.g. RFC)"
                            className="h-7 w-28 rounded border border-black/[0.12] bg-white px-2 font-mono text-xs text-[#37352F] outline-none dark:border-white/[0.12] dark:bg-[#252525] dark:text-white"
                          />
                        )}
                        {newColType === 'relation' && databasePages.length > 0 && (
                          <>
                            <select
                              aria-label="Target database for relation"
                              value={newColRelTarget}
                              onChange={(e) => setNewColRelTarget(e.target.value)}
                              className="h-7 rounded border border-black/[0.12] bg-white px-2 text-xs text-[#37352F] outline-none dark:border-white/[0.12] dark:bg-[#252525] dark:text-white"
                            >
                              <option value="">Auto target DB</option>
                              {databasePages.map((dp) => (
                                <option key={dp.id} value={dp.id}>
                                  {dp.icon} {dp.title}
                                </option>
                              ))}
                            </select>
                            <label className="inline-flex items-center gap-1.5 text-xs text-[#5A5852] whitespace-nowrap dark:text-[#C8C7C3]">
                              <input
                                type="checkbox"
                                checked={newColTwoWay}
                                onChange={(e) => setNewColTwoWay(e.target.checked)}
                                className="h-3.5 w-3.5 rounded accent-[#2383E2]"
                              />
                              <span>Two-way sync</span>
                            </label>
                          </>
                        )}
                        {newColType === 'rollup' && (
                          <select
                            aria-label="Rollup aggregation"
                            value={newColRollupAgg}
                            onChange={(e) => setNewColRollupAgg(e.target.value as RollupAggregationType)}
                            className="h-7 rounded border border-black/[0.12] bg-white px-2 text-xs text-[#37352F] outline-none dark:border-white/[0.12] dark:bg-[#252525] dark:text-white"
                          >
                            <option value="sum">Sum</option>
                            <option value="count">Count</option>
                            <option value="avg">Average</option>
                            <option value="percent_checked">% Done</option>
                            <option value="list_titles">List Titles</option>
                          </select>
                        )}
                        {newColType === 'formula' && (
                          <input
                            type="text"
                            data-testid="new-column-formula-input"
                            value={newColFormula}
                            onChange={(e) => setNewColFormula(e.target.value)}
                            placeholder="e.g. if(Done, Points * 10, Points * 2) or dateBetween(Due Date, today(), 'days')"
                            className="h-7 min-w-[230px] flex-1 rounded border border-black/[0.12] bg-white px-2 font-mono text-xs text-[#0F7B6C] outline-none dark:border-white/[0.12] dark:bg-[#252525] dark:text-[#4DAA95]"
                          />
                        )}
                        <button
                          type="submit"
                          data-testid="submit-add-column-btn"
                          className="h-7 rounded bg-[#37352F] px-2.5 text-xs font-medium text-white whitespace-nowrap shrink-0 dark:bg-[#E6E5E1] dark:text-[#191919]"
                        >
                          Add Column
                        </button>
                        <button
                          type="button"
                          onClick={() => setShowAddCol(false)}
                          className="h-7 px-2 text-xs text-[#787774] whitespace-nowrap shrink-0"
                        >
                          Cancel
                        </button>
                      </form>
                    )}

                    <div className="flex items-center justify-between border-t border-black/[0.06] px-3 py-1.5 text-xs text-[#787774] dark:border-white/[0.06]">
                      {!readOnly ? (
                        <button
                          type="button"
                          onClick={() => onAddRow()}
                          className="flex items-center gap-1 hover:text-[#37352F] dark:hover:text-white"
                        >
                          <Plus className="h-3.5 w-3.5" /> New page
                        </button>
                      ) : (
                        <span className="text-[11px] text-[#9B9A97]">Read-only table</span>
                      )}
                      <span className="tabular-nums">Count {filteredRows.length}</span>
                    </div>
                  </div>
                </div>

                {view === 'split' && (
                  <div className="xl:col-span-6">
                    <DatabaseCanvasView
                      database={database}
                      rows={filteredRows}
                      compact
                      activeGroupFilter={canvasActiveGroupFilter}
                      onFilterByGroup={applyCanvasGroupFilter}
                      onUpdateCanvasConfig={(nextCfg: DatabaseCanvasConfig) =>
                        onUpdateDatabaseMeta?.({ canvasConfig: nextCfg })
                      }
                      onRecordSnapshot={(snap: DatabaseSnapshotRecord) =>
                        onUpdateDatabaseMeta?.({ snapshots: [...(database.snapshots ?? []), snap] })
                      }
                    />
                  </div>
                )}
              </div>
            );
          })()}

          {/* VIEW 2: BOARD (KANBAN) VIEW */}
          {view === 'board' && statusProp && (
            <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-4">
              {(statusProp.options ?? ['Backlog', 'In Progress', 'In Review', 'Shipped']).map((group) => {
                const groupRows = filteredRows.filter(
                  (r) => String(r.properties[statusProp.id] ?? '') === group
                );
                return (
                  <div
                    key={group}
                    onDragOver={(e) => {
                      if (!readOnly) e.preventDefault();
                    }}
                    onDrop={(e) => {
                      if (readOnly) return;
                      e.preventDefault();
                      if (dragRowId) {
                        onUpdateRow(dragRowId, statusProp.id, group);
                        setDragRowId(null);
                      }
                    }}
                    className="flex min-h-[260px] flex-col rounded-lg border border-black/[0.07] bg-[#FBFBFA] p-2.5 dark:border-white/[0.08] dark:bg-[#202020]"
                  >
                    <div className="mb-2.5 flex items-center justify-between px-1">
                      <span
                        className={`inline-flex items-center rounded-[4px] px-1.5 py-0.5 text-[12px] font-medium ${
                          CATEGORY_COLOR_THEMES[
                            resolveCategoryColorKey(group, statusProp.optionColors)
                          ].chipClass
                        }`}
                      >
                        {group}
                      </span>
                      <span className="tabular-nums text-xs text-[#787774]">{groupRows.length}</span>
                    </div>

                    <div className="flex-1 space-y-2">
                      {groupRows.map((row) => (
                        <div
                          key={row.id}
                          draggable={!readOnly}
                          onDragStart={() => {
                            if (!readOnly) setDragRowId(row.id);
                          }}
                          className={`rounded-md border bg-white p-3 transition-shadow hover:shadow-sm dark:bg-[#262626] ${
                            peekRowId === row.id
                              ? 'border-[#2383E2]'
                              : 'border-black/[0.08] dark:border-white/[0.09]'
                          }`}
                        >
                          <button
                            type="button"
                            onClick={() => setPeekRowId(row.id)}
                            className="w-full text-left text-[13.5px] font-medium leading-snug text-[#37352F] hover:underline dark:text-[#E6E5E1]"
                          >
                            {String(row.properties[titleProp?.id] ?? 'Untitled')}
                          </button>
                          <div className="mt-2 flex flex-wrap items-center gap-1.5 text-xs text-[#787774] dark:text-[#9B9A97]">
                            {database.properties
                              .filter((p) => p.id !== titleProp?.id && p.id !== statusProp.id)
                              .slice(0, 3)
                              .map((p, idx) => {
                                const v = row.properties[p.id];
                                if (v === undefined || v === '' || typeof v === 'boolean') return null;
                                return (
                                  <React.Fragment key={p.id}>
                                    {idx > 0 && <span aria-hidden="true">·</span>}
                                    <span className={p.type === 'number' || p.type === 'date' ? 'font-mono tabular-nums' : ''}>
                                      {String(v)}
                                    </span>
                                  </React.Fragment>
                                );
                              })}
                          </div>
                        </div>
                      ))}
                    </div>

                    {!readOnly && (
                      <button
                        type="button"
                        aria-label={`Add item to ${group}`}
                        onClick={() => {
                          const id = onAddRow({ [statusProp.id]: group });
                          setPeekRowId(id);
                        }}
                        className="mt-2 flex items-center gap-1 rounded px-2 py-1.5 text-xs text-[#787774] hover:bg-black/[0.05] hover:text-[#37352F] dark:hover:bg-white/[0.07] dark:hover:text-white"
                      >
                        <Plus className="h-3.5 w-3.5" /> New
                      </button>
                    )}
                  </div>
                );
              })}
            </div>
          )}

          {/* VIEW 3: LIST VIEW */}
          {view === 'list' && (
            <div className="divide-y divide-black/[0.06] rounded-lg border border-black/[0.08] dark:divide-white/[0.07] dark:border-white/[0.09]">
              {filteredRows.map((row) => (
                <div
                  key={row.id}
                  className="flex flex-wrap items-center justify-between gap-3 px-3.5 py-2.5 transition-colors hover:bg-black/[0.025] dark:hover:bg-white/[0.03]"
                >
                  <button
                    type="button"
                    onClick={() => setPeekRowId(row.id)}
                    className="text-left text-[14px] font-medium text-[#37352F] hover:underline dark:text-[#E6E5E1]"
                  >
                    {String(row.properties[titleProp?.id] ?? 'Untitled')}
                  </button>
                  <div className="flex items-center gap-3 text-xs text-[#787774] dark:text-[#9B9A97]">
                    {statusProp && (
                      <span className={`font-medium ${STATUS_DOT_TEXT[String(row.properties[statusProp.id])] ?? ''}`}>
                        {String(row.properties[statusProp.id] ?? '')}
                      </span>
                    )}
                    {database.properties
                      .filter((p) => p.type === 'person' || p.type === 'date')
                      .slice(0, 2)
                      .map((p) => (
                        <span key={p.id} className={p.type === 'date' ? 'font-mono tabular-nums' : ''}>
                          {String(row.properties[p.id] ?? '')}
                        </span>
                      ))}
                  </div>
                </div>
              ))}
            </div>
          )}

          {/* VIEW 4: GALLERY VIEW */}
          {view === 'gallery' && (
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {filteredRows.map((row) => (
                <button
                  key={row.id}
                  type="button"
                  onClick={() => setPeekRowId(row.id)}
                  className="group flex flex-col overflow-hidden rounded-lg border border-black/[0.08] bg-white text-left transition-shadow hover:shadow-md dark:border-white/[0.09] dark:bg-[#222222]"
                >
                  {row.cover ? (
                    <img
                      src={row.cover}
                      alt={String(row.properties[titleProp?.id] ?? 'Card cover')}
                      referrerPolicy="no-referrer"
                      className="h-32 w-full object-cover"
                    />
                  ) : (
                    <div className="flex h-32 w-full items-center justify-center bg-[#F7F6F3] px-4 text-xs text-[#9B9A97] dark:bg-[#282828]">
                      {database.title}
                    </div>
                  )}
                  <div className="p-3.5">
                    <div className="text-[14px] font-semibold text-[#37352F] dark:text-[#E6E5E1]">
                      {String(row.properties[titleProp?.id] ?? 'Untitled')}
                    </div>
                    <div className="mt-1.5 flex flex-wrap items-center gap-2 text-xs text-[#787774] dark:text-[#9B9A97]">
                      {statusProp && (
                        <span className={`font-medium ${STATUS_DOT_TEXT[String(row.properties[statusProp.id])] ?? ''}`}>
                          {String(row.properties[statusProp.id] ?? '')}
                        </span>
                      )}
                      <span aria-hidden="true">·</span>
                      <span>{String(row.properties.prop_owner ?? row.properties.prop_priority ?? 'Unassigned')}</span>
                    </div>
                  </div>
                </button>
              ))}
            </div>
          )}

          {/* VIEW 5: TIMELINE (ROADMAP) VIEW */}
          {view === 'timeline' && (
            <div
              data-testid="database-timeline-view"
              className="overflow-hidden rounded-lg border border-black/[0.08] bg-white dark:border-white/[0.09] dark:bg-[#1E1E1E]"
            >
              {(() => {
                const depEdges = computeTimelineDependencies(filteredRows);
                const blockersByDependent = new Map<string, string[]>();
                for (const edge of depEdges) {
                  const blockerRow = database.rows[edge.blockerRowId];
                  if (!blockerRow || blockerRow.deleted) continue;
                  const blockerTitle = getRowDisplayTitle(blockerRow, database);
                  const list = blockersByDependent.get(edge.dependentRowId) ?? [];
                  list.push(blockerTitle);
                  blockersByDependent.set(edge.dependentRowId, list);
                }

                const parsedItems = filteredRows.map((row, idx) => {
                  const rawDate = dateProp ? String(row.properties[dateProp.id] ?? '') : '';
                  const ts = rawDate ? Date.parse(rawDate) : Number.NaN;
                  const fallbackTs = Date.now() + idx * 3 * 86400 * 1000;
                  return {
                    row,
                    ts: Number.isFinite(ts) ? ts : fallbackTs,
                    hasExplicitDate: Number.isFinite(ts),
                    dateLabel: Number.isFinite(ts) ? rawDate : 'Unscheduled',
                  };
                });
                parsedItems.sort((a, b) => a.ts - b.ts);
                const minTs = parsedItems.length > 0 ? parsedItems[0].ts - 2 * 86400 * 1000 : Date.now();
                const maxTs =
                  parsedItems.length > 0
                    ? Math.max(parsedItems[parsedItems.length - 1].ts + 4 * 86400 * 1000, minTs + 10 * 86400 * 1000)
                    : minTs + 14 * 86400 * 1000;
                const span = Math.max(1, maxTs - minTs);
                const todayPct = Math.max(0, Math.min(100, ((Date.now() - minTs) / span) * 100));

                return (
                  <div>
                    <div className="flex items-center justify-between border-b border-black/[0.07] bg-[#FBFBFA] px-4 py-2 text-xs text-[#787774] dark:border-white/[0.08] dark:bg-[#232323]">
                      <span className="font-medium text-[#37352F] dark:text-[#E6E5E1]">
                        Schedule Timeline {dateProp ? `· by ${dateProp.name}` : '· auto-spaced'}
                        {depEdges.length > 0 ? ` · ${depEdges.length} dependencies` : ''}
                      </span>
                      <span className="font-mono text-[11px] tabular-nums">
                        {new Date(minTs).toISOString().slice(0, 10)} → {new Date(maxTs).toISOString().slice(0, 10)}
                      </span>
                    </div>
                    <div className="relative divide-y divide-black/[0.05] dark:divide-white/[0.06]">
                      <div
                        aria-hidden="true"
                        className="pointer-events-none absolute top-0 bottom-0 z-10 w-px bg-[#2383E2]/45"
                        style={{ left: `calc(220px + (100% - 220px) * ${todayPct / 100})` }}
                      />
                      {parsedItems.length === 0 ? (
                        <div className="px-4 py-8 text-center text-xs text-[#787774]">
                          No items in timeline.
                        </div>
                      ) : (
                        parsedItems.map(({ row, ts, dateLabel, hasExplicitDate }) => {
                          const leftPct = Math.max(1, Math.min(78, ((ts - minTs) / span) * 100));
                          const statusText = statusProp ? String(row.properties[statusProp.id] ?? '') : '';
                          const isDone = statusText === 'Shipped' || statusText === 'Done';
                          const blockerTitles = blockersByDependent.get(row.id) ?? [];
                          return (
                            <div key={row.id} className="flex items-center">
                              <button
                                type="button"
                                onClick={() => setPeekRowId(row.id)}
                                className="w-[220px] shrink-0 truncate border-r border-black/[0.06] px-3.5 py-2.5 text-left text-xs font-medium text-[#37352F] hover:bg-black/[0.03] dark:border-white/[0.06] dark:text-[#E6E5E1] dark:hover:bg-white/[0.04]"
                              >
                                {String(row.properties[titleProp?.id] ?? 'Untitled')}
                              </button>
                              <div className="relative h-10 flex-1 overflow-hidden px-3">
                                <button
                                  type="button"
                                  onClick={() => setPeekRowId(row.id)}
                                  style={{ left: `${leftPct}%` }}
                                  className={`absolute top-1.5 flex h-7 max-w-[300px] items-center gap-2 rounded-md border px-2.5 text-xs font-medium shadow-2xs transition-colors ${
                                    isDone
                                      ? 'border-emerald-600/30 bg-emerald-500/12 text-emerald-800 dark:text-emerald-300'
                                      : blockerTitles.length > 0
                                        ? 'border-amber-500/40 bg-amber-500/10 text-amber-800 dark:text-amber-300'
                                        : hasExplicitDate
                                          ? 'border-[#2383E2]/35 bg-[#2383E2]/12 text-[#1A5FA8] dark:text-[#7EB9F0]'
                                          : 'border-black/[0.12] bg-[#F7F6F3] text-[#5C5A54] dark:border-white/[0.14] dark:bg-[#2A2A2A] dark:text-[#C5C4C0]'
                                  }`}
                                >
                                  <span className="truncate">
                                    {String(row.properties[titleProp?.id] ?? 'Item')}
                                  </span>
                                  {blockerTitles.length > 0 && (
                                    <span className="shrink-0 text-[10px] opacity-85">
                                      · Blocked by {blockerTitles[0]}
                                    </span>
                                  )}
                                  <span className="shrink-0 font-mono text-[10px] opacity-75 tabular-nums">
                                    {dateLabel}
                                  </span>
                                </button>
                              </div>
                            </div>
                          );
                        })
                      )}
                    </div>
                  </div>
                );
              })()}
            </div>
          )}

          {/* VIEW 6: MONTH / WEEK CALENDAR VIEW */}
          {view === 'calendar' && (
            <DatabaseCalendarView
              database={database}
              rows={filteredRows}
              readOnly={readOnly}
              onOpenRow={(rowId) => setPeekRowId(rowId)}
              onAddRowOnDate={
                !readOnly
                  ? (isoDate, targetDatePropId) => {
                      const id = onAddRow({ [targetDatePropId]: isoDate });
                      setPeekRowId(id);
                    }
                  : undefined
              }
              onUpdateRowDate={
                !readOnly
                  ? (rowId, targetDatePropId, nextIsoDate) =>
                      onUpdateRow(rowId, targetDatePropId, nextIsoDate)
                  : undefined
              }
            />
          )}

          {/* VIEW 7: NATIVE INTAKE FORM VIEW */}
          {view === 'form' && (
            <DatabaseFormView
              database={database}
              readOnly={readOnly}
              onSubmitRow={(initialProps) => onAddRow(initialProps)}
              onUpdateFormConfig={
                !schemaLocked && onUpdateDatabaseMeta
                  ? (nextCfg: DatabaseFormConfig) =>
                      onUpdateDatabaseMeta({ formConfig: nextCfg })
                  : undefined
              }
            />
          )}
        </div>

        {/* RIGHT PANE: Side-by-Side Docked Row Detail Sheet (023433_7475f714.png — zero dark modal backdrop!) */}
        {peekPresence.shouldRender && renderedPeekRow && (
          <aside
            role="region"
            aria-label="Database item details"
            aria-hidden={peekPresence.isExiting ? true : undefined}
            data-testid="database-side-peek-sheet"
            data-presence-stage={peekPresence.stage}
            className={`folio-peek-right folio-aero-peek mt-4 flex flex-col border-t border-black/[0.08] bg-white pt-3 lg:mt-0 lg:shrink-0 lg:border-t-0 lg:border-l lg:pl-7 lg:pr-2 lg:pt-0 dark:border-white/[0.08] dark:bg-[#191919] ${
              peekExpanded ? 'lg:w-[66%]' : 'lg:w-[50%]'
            } ${
              peekPresence.stage === 'entered'
                ? 'folio-peek-right-entered'
                : peekPresence.stage === 'exiting'
                  ? 'folio-peek-right-exiting pointer-events-none lg:absolute lg:inset-y-0 lg:right-0 lg:z-20'
                  : 'folio-peek-right-entering'
            }`}
          >
            {/* Top Sheet Controls */}
            <div className="mb-4 flex items-center justify-between">
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  data-testid="db-side-peek-close-btn"
                  onClick={() => setPeekRowId(null)}
                  aria-label="Close item side peek"
                  className="flex h-7 w-7 items-center justify-center rounded text-[#787774] hover:bg-black/[0.05] hover:text-[#37352F] dark:text-[#9B9A97] dark:hover:bg-white/[0.06] dark:hover:text-white"
                >
                  <ChevronsRight className="h-4 w-4" />
                </button>
                <button
                  type="button"
                  onClick={() => setPeekExpanded((v) => !v)}
                  aria-label={peekExpanded ? 'Restore split width' : 'Expand side peek width'}
                  className="flex h-7 w-7 items-center justify-center rounded text-[#787774] hover:bg-black/[0.05] hover:text-[#37352F] dark:text-[#9B9A97] dark:hover:bg-white/[0.06] dark:hover:text-white"
                >
                  <Maximize2 className="h-3.5 w-3.5" />
                </button>
                {onNavigatePage && (
                  <button
                    type="button"
                    data-testid="db-peek-open-full-page-btn"
                    onClick={() => {
                      const ensuredId =
                        renderedPeekRow.pageId ?? onEnsureRowPage?.(renderedPeekRow.id) ?? null;
                      if (ensuredId) {
                        onNavigatePage(ensuredId);
                      }
                    }}
                    className="inline-flex h-7 items-center gap-1 rounded px-2 text-[12px] font-medium text-[#5A5852] whitespace-nowrap shrink-0 hover:bg-black/[0.05] hover:text-[#37352F] dark:text-[#C8C7C3] dark:hover:bg-white/[0.06] dark:hover:text-white"
                  >
                    <span>Open in full page</span>
                  </button>
                )}
              </div>

              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => {
                    try {
                      void navigator.clipboard.writeText(
                        `${window.location.origin}/?row=${renderedPeekRow.id}`
                      );
                    } catch {
                      // ignore
                    }
                    setCsvNotice('Copied row share link.');
                  }}
                  className="inline-flex h-7 items-center gap-1.5 rounded px-2 text-[12px] text-[#5A5852] hover:bg-black/[0.05] hover:text-[#37352F] dark:text-[#C8C7C3] dark:hover:bg-white/[0.06] dark:hover:text-white"
                >
                  <Globe className="h-3.5 w-3.5 opacity-75" />
                  <span>Share</span>
                </button>
                <button
                  type="button"
                  aria-label={
                    renderedPeekRow.isFavorite
                      ? 'Remove item from Favorites'
                      : 'Add item to Favorites'
                  }
                  onClick={() =>
                    onUpdateRowMeta?.(renderedPeekRow.id, {
                      isFavorite: !renderedPeekRow.isFavorite,
                    })
                  }
                  className={`flex h-7 w-7 items-center justify-center rounded hover:bg-black/[0.05] dark:hover:bg-white/[0.06] ${
                    renderedPeekRow.isFavorite
                      ? 'text-amber-500'
                      : 'text-[#787774] hover:text-[#37352F] dark:text-[#9B9A97] dark:hover:text-white'
                  }`}
                >
                  <Star className={`h-4 w-4 ${renderedPeekRow.isFavorite ? 'fill-current' : ''}`} />
                </button>
                <button
                  type="button"
                  aria-label="More item actions"
                  onClick={(e) => {
                    const r = e.currentTarget.getBoundingClientRect();
                    openRowMenu(renderedPeekRow.id, r.left - 220, r.bottom + 4);
                  }}
                  className="flex h-7 w-7 items-center justify-center rounded text-[#787774] hover:bg-black/[0.05] hover:text-[#37352F] dark:text-[#9B9A97] dark:hover:bg-white/[0.06] dark:hover:text-white"
                >
                  <MoreHorizontal className="h-4 w-4" />
                </button>
              </div>
            </div>

            <div key={renderedPeekRow.id} className="folio-peek-swap flex min-h-0 flex-1 flex-col">
              {/* Large Multiline Editable Row Title */}
              {titleProp &&
                (() => {
                  const rawTitle = String(renderedPeekRow.properties[titleProp.id] ?? '');
                  const titleRows = Math.max(1, Math.min(4, Math.ceil(rawTitle.length / 54)));
                  return readOnly ? (
                    <h2 className="mb-5 text-[24px] font-bold leading-snug tracking-tight text-[#37352F] dark:text-[#F1F1EF]">
                      {rawTitle || 'Untitled'}
                    </h2>
                  ) : (
                    <textarea
                      rows={titleRows}
                      aria-label="Item title"
                      data-testid="side-peek-title-input"
                      value={rawTitle}
                      onChange={(e) =>
                        onUpdateRow(renderedPeekRow.id, titleProp.id, e.target.value)
                      }
                      placeholder="Untitled"
                      className="mb-5 w-full resize-none bg-transparent text-[24px] font-bold leading-snug tracking-tight text-[#37352F] outline-none placeholder:text-[#9B9A97] dark:text-[#F1F1EF]"
                    />
                  );
                })()}

              {/* Borderless Notion 2-Column Vertical Property List */}
              <div className="space-y-0.5">
                {database.properties
                  .filter((p) => p.id !== titleProp?.id)
                  .map((prop) => (
                    <div
                      key={prop.id}
                      className="grid grid-cols-[148px_1fr] items-start gap-3 rounded px-1.5 py-1.5 transition-colors hover:bg-black/[0.025] dark:hover:bg-white/[0.03]"
                    >
                      <div className="flex items-center gap-2 pt-0.5 text-[12.5px] text-[#787774] dark:text-[#9B9A97]">
                        <span className="w-4 shrink-0 text-center font-mono text-[11px] opacity-80">
                          {getPropertyGlyph(prop.type, prop.name)}
                        </span>
                        <span className="truncate">{prop.name}</span>
                      </div>
                      <div className="min-w-0">
                        {renderCellEditor(renderedPeekRow, prop, { inSidePeek: true })}
                      </div>
                    </div>
                  ))}

                {/* Timeline Dependency (`Blocked by`) Row Metadata */}
                {allRows.length > 1 && (
                  <div className="grid grid-cols-[148px_1fr] items-start gap-3 rounded px-1.5 py-1.5 transition-colors hover:bg-black/[0.025] dark:hover:bg-white/[0.03]">
                    <div className="flex items-center gap-2 pt-0.5 text-[12.5px] text-[#787774] dark:text-[#9B9A97]">
                      <GitBranch className="h-3.5 w-3.5 shrink-0 opacity-80" />
                      <span className="truncate">Blocked by</span>
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5 text-xs">
                      {(renderedPeekRow.blockedByRowIds ?? []).length === 0 ? (
                        <span className="text-[#9B9A97]">None</span>
                      ) : (
                        (renderedPeekRow.blockedByRowIds ?? []).map((bId, idx) => {
                          const bRow = database.rows[bId];
                          if (!bRow || bRow.deleted) return null;
                          return (
                            <React.Fragment key={bId}>
                              {idx > 0 && <span aria-hidden="true" className="text-[#9B9A97]">·</span>}
                              <button
                                type="button"
                                onClick={() => setPeekRowId(bRow.id)}
                                className="font-medium text-amber-700 hover:underline dark:text-amber-400"
                              >
                                {getRowDisplayTitle(bRow, database)}
                              </button>
                            </React.Fragment>
                          );
                        })
                      )}
                      {!readOnly && onUpdateRowMeta && (
                        <select
                          aria-label="Toggle blocking item"
                          data-testid="side-peek-blocked-by-select"
                          value=""
                          onChange={(e) => {
                            const chosenId = e.target.value;
                            if (!chosenId || chosenId === renderedPeekRow.id) return;
                            const cur = renderedPeekRow.blockedByRowIds ?? [];
                            const next = cur.includes(chosenId)
                              ? cur.filter((id) => id !== chosenId)
                              : [...cur, chosenId];
                            onUpdateRowMeta(renderedPeekRow.id, { blockedByRowIds: next });
                          }}
                          className="ml-auto h-6 max-w-[110px] cursor-pointer rounded border border-black/[0.08] bg-transparent px-1.5 text-[11px] text-[#787774] outline-none hover:border-[#2383E2] dark:border-white/[0.1] dark:text-[#9B9A97]"
                        >
                          <option value="">+ Blocker</option>
                          {allRows
                            .filter((r) => r.id !== renderedPeekRow.id)
                            .map((r) => {
                              const isLinked = (renderedPeekRow.blockedByRowIds ?? []).includes(
                                r.id
                              );
                              const label = getRowDisplayTitle(r, database);
                              return (
                                <option
                                  key={r.id}
                                  value={r.id}
                                  className="bg-white text-[#37352F] dark:bg-[#252525] dark:text-[#E6E5E1]"
                                >
                                  {isLinked ? `✓ ${label}` : label}
                                </option>
                              );
                            })}
                        </select>
                      )}
                    </div>
                  </div>
                )}

                {!schemaLocked && (
                  <button
                    type="button"
                    data-testid="side-peek-add-property-btn"
                    onClick={() => setShowAddCol(true)}
                    className="mt-1 inline-flex items-center gap-1.5 rounded px-1.5 py-1 text-[12px] text-[#787774] hover:bg-black/[0.04] hover:text-[#37352F] dark:text-[#9B9A97] dark:hover:bg-white/[0.05] dark:hover:text-white"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    <span>Add a property</span>
                  </button>
                )}
              </div>

              {/* Discussions Section */}
              <div className="mt-5 border-t border-black/[0.07] pt-4 dark:border-white/[0.07]">
                <div className="mb-2.5 text-[11.5px] font-medium text-[#787774] dark:text-[#9B9A97]">
                  Discussions
                </div>

                {(renderedPeekRow.comments ?? []).length > 0 && (
                  <div className="mb-3 space-y-2">
                    {(renderedPeekRow.comments ?? []).map((c) => (
                      <div key={c.id} className="flex items-start gap-2 text-[12.5px]">
                        <span className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-[#337EA9] text-[10px] font-semibold text-white">
                          {(c.author || 'K').slice(0, 1).toUpperCase()}
                        </span>
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-2">
                            <span className="font-medium text-[#37352F] dark:text-[#EAE9E5]">
                              {c.author}
                            </span>
                            <span className="text-[11px] tabular-nums text-[#787774]">
                              {formatNotionRelativeTime(c.createdAt)}
                            </span>
                          </div>
                          <p className="text-[#5A5852] dark:text-[#C8C7C3]">{c.text}</p>
                        </div>
                      </div>
                    ))}
                  </div>
                )}

                {!readOnly && (
                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      const trimmed = commentDraft.trim();
                      if (!trimmed) return;
                      const nextComments = [
                        ...(renderedPeekRow.comments ?? []),
                        {
                          id: `rc_${Date.now().toString(36)}`,
                          author: authorName,
                          text: trimmed,
                          createdAt: Date.now(),
                        },
                      ];
                      onUpdateRowMeta?.(renderedPeekRow.id, { comments: nextComments });
                      setCommentDraft('');
                    }}
                    className="flex items-center gap-2"
                  >
                    <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-[#337EA9] text-[10px] font-semibold text-white">
                      {(authorName || 'K').slice(0, 1).toUpperCase()}
                    </span>
                    <input
                      ref={commentInputRef}
                      type="text"
                      aria-label="Add a comment to this item"
                      value={commentDraft}
                      onChange={(e) => setCommentDraft(e.target.value)}
                      placeholder="Add a comment..."
                      className="h-7 flex-1 bg-transparent text-[12.5px] text-[#37352F] outline-none placeholder:text-[#9B9A97] dark:text-[#E6E5E1] dark:placeholder:text-[#6E6D69]"
                    />
                  </form>
                )}
              </div>

              {/* Full Recursive BlockEditor Row Page Body */}
              <div
                data-testid="db-row-page-body"
                className="mt-4 flex-1 border-t border-black/[0.07] pt-3 dark:border-white/[0.07]"
              >
                {renderedPeekRow.pageId && renderRowPageEditor ? (
                  renderRowPageEditor(renderedPeekRow.pageId)
                ) : (
                  <textarea
                    rows={4}
                    readOnly={readOnly}
                    aria-label="Item page notes"
                    value={renderedPeekRow.notes ?? ''}
                    onChange={(e) =>
                      onUpdateRowMeta?.(renderedPeekRow.id, { notes: e.target.value })
                    }
                    placeholder="Press 'enter' to continue with an empty page, or write notes..."
                    className="w-full resize-none bg-transparent text-[13px] leading-relaxed text-[#37352F] outline-none placeholder:text-[#9B9A97] dark:text-[#E6E5E1] dark:placeholder:text-[#6E6D69]"
                  />
                )}
              </div>
            </div>
          </aside>
        )}
      </div>

      {columnMenuPortal}
      {rowMenuPortal}

      {showPublicFormModal && !readOnly && (
        <PublicFormShareModal
          isOpen={showPublicFormModal}
          database={database}
          databasePageId={databasePageId}
          pageTitle={pageTitle || 'Project Intake'}
          authToken={authToken}
          onSyncNow={onSyncPublicForms}
          onClose={() => setShowPublicFormModal(false)}
        />
      )}
    </section>
  );
}
