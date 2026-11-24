import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowUpDown,
  BarChart3,
  Calculator,
  CalendarRange,
  Columns2,
  Columns3,
  LayoutGrid,
  Link2,
  List as ListIcon,
  Maximize2,
  Plus,
  Search,
  Sparkles,
  Table2,
  Trash2,
  Upload,
  X,
  Zap,
} from 'lucide-react';
import type {
  ButtonAutomationSpec,
  DatabaseAutomationRule,
  DatabaseCanvasConfig,
  DatabaseProperty,
  DatabaseRow,
  DatabaseSnapshotRecord,
  DatabaseViewType,
  NotionDatabase,
  NotionPage,
  PropertyValue,
  RollupAggregationType,
} from '../types/notion';
import { getOrderedRows } from '../lib/crdt';
import { computeDatabaseRollups, evaluateDatabaseFormula } from '../lib/notionFeatures';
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
import { CATEGORY_COLOR_THEMES, resolveCategoryColorKey } from '../lib/notionOverhaul';

interface DatabaseViewProps {
  database: NotionDatabase;
  allPages?: Record<string, NotionPage>;
  readOnly?: boolean;
  onAddRow: (initialProps?: Record<string, PropertyValue>) => string;
  onUpdateRow: (rowId: string, propId: string, value: PropertyValue) => void;
  onDeleteRow: (rowId: string) => void;
  onAddProperty: (prop: Omit<DatabaseProperty, 'id'>) => void;
  onUpdateProperty?: (propId: string, patch: Partial<Omit<DatabaseProperty, 'id'>>) => void;
  onUpdateDatabaseMeta?: (
    patch: Partial<Pick<NotionDatabase, 'defaultView' | 'canvasConfig' | 'snapshots' | 'automations'>>
  ) => void;
  onImportCsv?: (csvText: string) => number;
  onExecuteButton?: (
    spec: ButtonAutomationSpec,
    rowId: string
  ) => { matched: boolean; executedCount: number; summary: string };
  onBulkGenerateRows?: (count?: number) => number;
  onNavigatePage?: (pageId: string) => void;
}

const STATUS_DOT_TEXT: Record<string, string> = {
  Backlog: 'text-[#787774] dark:text-[#9B9A97]',
  'In Progress': 'text-[#2383E2] dark:text-[#529CCA]',
  'In Review': 'text-amber-700 dark:text-amber-400',
  Shipped: 'text-emerald-700 dark:text-emerald-400',
};

export function DatabaseView({
  database,
  allPages,
  readOnly = false,
  onAddRow,
  onUpdateRow,
  onDeleteRow,
  onAddProperty,
  onUpdateProperty,
  onUpdateDatabaseMeta,
  onImportCsv,
  onExecuteButton,
  onBulkGenerateRows,
  onNavigatePage,
}: DatabaseViewProps) {
  const [view, setView] = useState<DatabaseViewType>(database.defaultView || 'table');
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<string>('ALL');
  const [sortBy, setSortBy] = useState<string>('order');
  const [peekRowId, setPeekRowId] = useState<string | null>(null);
  const [showAddCol, setShowAddCol] = useState(false);
  const [newColName, setNewColName] = useState('');
  const [newColType, setNewColType] = useState<DatabaseProperty['type']>('select');
  const [newColFormula, setNewColFormula] = useState('if(Done, 100, 0)');
  const [newColRelTarget, setNewColRelTarget] = useState<string>('');
  const [newColRollupAgg, setNewColRollupAgg] = useState<RollupAggregationType>('sum');
  const [tableScrollTop, setTableScrollTop] = useState(0);
  const [dragRowId, setDragRowId] = useState<string | null>(null);
  const [showAutomations, setShowAutomations] = useState(false);
  const [autoTriggerPropId, setAutoTriggerPropId] = useState<string>('');
  const [autoTriggerEquals, setAutoTriggerEquals] = useState<string>('In Review');
  const [autoActionKind, setAutoActionKind] = useState<'notify_inbox' | 'set_property'>('notify_inbox');
  const [autoTargetPropId, setAutoTargetPropId] = useState<string>('');
  const [autoTargetValue, setAutoTargetValue] = useState<string>('@qa-lead');
  const [csvNotice, setCsvNotice] = useState<string | null>(null);
  const csvInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    setView(database.defaultView || 'table');
    setStatusFilter('ALL');
    setTableScrollTop(0);
  }, [database.id, database.defaultView]);

  const stealthMode = Boolean(database.canvasConfig?.stealthMode);

  const titleProp = useMemo(
    () => database.properties.find((p) => p.type === 'title') ?? database.properties[0],
    [database.properties]
  );

  const statusProp = useMemo(
    () =>
      database.properties.find((p) => p.id === database.groupByPropertyId) ??
      database.properties.find((p) => p.type === 'status' || p.type === 'select'),
    [database.groupByPropertyId, database.properties]
  );

  const allRows = useMemo(() => getOrderedRows(database), [database]);

  const filteredRows = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const list = allRows.filter((row) => {
      if (statusFilter !== 'ALL' && statusProp) {
        if (String(row.properties[statusProp.id] ?? '') !== statusFilter) return false;
      }
      if (!q) return true;
      return Object.values(row.properties).some((v) =>
        String(v ?? '').toLowerCase().includes(q)
      );
    });

    if (sortBy === 'order') return list;
    return [...list].sort((a, b) => {
      const av = a.properties[sortBy] ?? '';
      const bv = b.properties[sortBy] ?? '';
      if (typeof av === 'number' && typeof bv === 'number') return bv - av;
      return String(av).localeCompare(String(bv));
    });
  }, [allRows, searchQuery, sortBy, statusFilter, statusProp]);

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

  const handleCreateProperty = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newColName.trim()) return;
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
        newColType === 'select' || newColType === 'status'
          ? ['Option A', 'Option B', 'Option C']
          : undefined,
      width:
        newColType === 'formula' || newColType === 'relation' || newColType === 'button'
          ? 160
          : 130,
    });
    setNewColName('');
    setNewColFormula('if(Done, 100, 0)');
    setShowAddCol(false);
  };

  const renderCellEditor = (row: DatabaseRow, prop: DatabaseProperty) => {
    const val = row.properties[prop.id];

    if (prop.type === 'relation') {
      const rel = resolveRelatedRows(prop, row, allPages ?? {});
      const currentIds = normalizeRelationIds(val);
      const targetRows = rel.targetDb ? getOrderedRows(rel.targetDb) : [];
      return (
        <div className="flex flex-wrap items-center gap-1.5 text-xs">
          {rel.rows.length === 0 ? (
            <span className="text-[#9B9A97]">—</span>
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
          className="block text-right font-mono text-[12.5px] font-medium tabular-nums text-[#2383E2] dark:text-[#7EB9F0]"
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
          ariaLabel={`${prop.name} for ${String(row.properties[titleProp?.id] ?? row.id)}`}
          value={strVal}
          options={prop.options ?? ['Backlog', 'In Progress', 'Shipped']}
          optionColors={prop.optionColors}
          readOnly={readOnly}
          placeholder="Empty"
          testIdPrefix={`db-cat-${row.id}-${prop.id}`}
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
            {rawStr || ''}
          </span>
        );
      }
      return (
        <input
          type="date"
          aria-label={`${prop.name} for ${String(row.properties[titleProp?.id] ?? row.id)}`}
          value={rawStr}
          onChange={(e) => onUpdateRow(row.id, prop.id, e.target.value)}
          className="w-full bg-transparent text-[12.5px] tabular-nums text-[#5A5852] outline-none dark:text-[#C8C7C3]"
        />
      );
    }

    if (prop.type === 'number') {
      if (readOnly) {
        return (
          <span className="block text-right font-mono text-[12.5px] tabular-nums text-[#37352F] dark:text-[#E6E5E1]">
            {typeof val === 'number' ? val : Number(val || 0)}
          </span>
        );
      }
      return (
        <input
          type="number"
          aria-label={`${prop.name} for ${String(row.properties[titleProp?.id] ?? row.id)}`}
          value={typeof val === 'number' ? val : Number(val || 0)}
          onChange={(e) => onUpdateRow(row.id, prop.id, Number(e.target.value))}
          className="w-full bg-transparent text-right font-mono text-[12.5px] tabular-nums text-[#37352F] outline-none dark:text-[#E6E5E1]"
        />
      );
    }

    if (readOnly) {
      return (
        <span
          className={`block truncate text-[12.5px] ${
            prop.type === 'title'
              ? 'font-medium text-[#37352F] dark:text-[#F1F1EF]'
              : 'text-[#5A5852] dark:text-[#C8C7C3]'
          }`}
        >
          {String(val ?? '') || ''}
        </span>
      );
    }

    return (
      <input
        type="text"
        aria-label={`${prop.name} for ${String(row.properties[titleProp?.id] ?? row.id)}`}
        value={String(val ?? '')}
        onChange={(e) => onUpdateRow(row.id, prop.id, e.target.value)}
        className={`w-full bg-transparent text-[12.5px] outline-none ${
          prop.type === 'title'
            ? 'font-medium text-[#37352F] dark:text-[#F1F1EF]'
            : 'text-[#5A5852] dark:text-[#C8C7C3]'
        }`}
      />
    );
  };

  return (
    <section aria-label={`${database.title} database`} className="pt-2">
      {/* Quiet Notion View Bar + Controls */}
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2 border-b border-black/[0.07] pb-1.5 dark:border-white/[0.08]">
        <div
          role="tablist"
          aria-label="Database views"
          className="flex flex-wrap items-center gap-0.5"
        >
          {(
            [
              { id: 'table', label: 'Default view', icon: <Table2 className="h-3.5 w-3.5" /> },
              { id: 'board', label: 'Board', icon: <Columns3 className="h-3.5 w-3.5" /> },
              { id: 'list', label: 'List', icon: <ListIcon className="h-3.5 w-3.5" /> },
              { id: 'gallery', label: 'Gallery', icon: <LayoutGrid className="h-3.5 w-3.5" /> },
              { id: 'timeline', label: 'Timeline', icon: <CalendarRange className="h-3.5 w-3.5" /> },
              { id: 'canvas', label: 'Canvas', icon: <BarChart3 className="h-3.5 w-3.5" /> },
              { id: 'split', label: 'Sheet + Canvas', icon: <Columns2 className="h-3.5 w-3.5" /> },
            ] as const
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              role="tab"
              data-testid={`db-view-tab-${tab.id}`}
              aria-selected={view === tab.id}
              onClick={() => {
                setView(tab.id);
                onUpdateDatabaseMeta?.({ defaultView: tab.id });
              }}
              className={`flex items-center gap-1.5 rounded px-2 py-1 text-[12px] font-medium whitespace-nowrap shrink-0 transition-colors ${
                view === tab.id
                  ? 'bg-black/[0.06] text-[#37352F] dark:bg-white/[0.09] dark:text-[#F1F1EF]'
                  : 'text-[#787774] hover:bg-black/[0.035] hover:text-[#37352F] dark:text-[#8E8D89] dark:hover:bg-white/[0.05] dark:hover:text-[#E6E5E1]'
              }`}
            >
              {tab.icon}
              {tab.label}
            </button>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-1">
          <div className="relative flex items-center">
            <Search className="pointer-events-none absolute left-2 h-3.5 w-3.5 text-[#9B9A97]" />
            <input
              type="search"
              aria-label="Filter database rows"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search..."
              className="h-6.5 w-28 rounded bg-transparent pl-7 pr-2 text-[12px] text-[#37352F] outline-none transition-all placeholder:text-[#9B9A97] focus:w-40 focus:bg-black/[0.04] dark:text-[#E6E5E1] dark:focus:bg-white/[0.06]"
            />
          </div>

          {statusProp?.options && (
            <select
              aria-label="Filter by status"
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
              className="h-6.5 cursor-pointer rounded bg-transparent px-1.5 text-[12px] text-[#787774] outline-none hover:bg-black/[0.04] hover:text-[#37352F] dark:text-[#9B9A97] dark:hover:bg-white/[0.06] dark:hover:text-white"
            >
              <option value="ALL" className="bg-white dark:bg-[#252525]">Filter</option>
              {statusProp.options.map((opt) => (
                <option key={opt} value={opt} className="bg-white dark:bg-[#252525]">
                  {opt}
                </option>
              ))}
            </select>
          )}

          <div className="flex items-center gap-0.5 rounded px-1.5 hover:bg-black/[0.04] dark:hover:bg-white/[0.06]">
            <ArrowUpDown className="h-3 w-3 text-[#787774]" />
            <select
              aria-label="Sort database rows"
              value={sortBy}
              onChange={(e) => setSortBy(e.target.value)}
              className="h-6.5 cursor-pointer bg-transparent text-[12px] text-[#787774] outline-none hover:text-[#37352F] dark:text-[#9B9A97] dark:hover:text-white"
            >
              <option value="order" className="bg-white dark:bg-[#252525]">Sort</option>
              {database.properties.map((p) => (
                <option key={p.id} value={p.id} className="bg-white dark:bg-[#252525]">
                  {p.name}
                </option>
              ))}
            </select>
          </div>

          {!readOnly && onUpdateDatabaseMeta && (
            <button
              type="button"
              data-testid="db-automations-btn"
              aria-expanded={showAutomations}
              title="Database automations"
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
              }}
              className="inline-flex h-6.5 items-center gap-1 rounded px-1.5 text-[12px] text-[#787774] whitespace-nowrap shrink-0 hover:bg-black/[0.04] hover:text-[#37352F] dark:text-[#9B9A97] dark:hover:bg-white/[0.06] dark:hover:text-white"
            >
              <Zap className="h-3.5 w-3.5" />
              <span className="hidden 2xl:inline">Automations</span>
            </button>
          )}

          {view === 'table' && (
            <button
              type="button"
              data-testid="convert-to-canvas-btn"
              title="Convert to Canvas"
              onClick={() => {
                const nextCfg = database.canvasConfig ?? generateDefaultCanvasConfig(database);
                onUpdateDatabaseMeta?.({ canvasConfig: nextCfg, defaultView: 'split' });
                setView('split');
              }}
              className="inline-flex h-6.5 items-center gap-1 rounded px-1.5 text-[12px] text-[#787774] whitespace-nowrap shrink-0 hover:bg-black/[0.04] hover:text-[#37352F] dark:text-[#9B9A97] dark:hover:bg-white/[0.06] dark:hover:text-white"
            >
              <Sparkles className="h-3.5 w-3.5" />
              <span className="hidden 2xl:inline">Canvas</span>
            </button>
          )}

          {!readOnly && onImportCsv && (
            <>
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
              <button
                type="button"
                data-testid="db-import-csv-btn"
                title="Import CSV"
                onClick={() => csvInputRef.current?.click()}
                className="inline-flex h-6.5 items-center gap-1 rounded px-1.5 text-[12px] text-[#787774] whitespace-nowrap shrink-0 hover:bg-black/[0.04] hover:text-[#37352F] dark:text-[#9B9A97] dark:hover:bg-white/[0.06] dark:hover:text-white"
              >
                <Upload className="h-3.5 w-3.5" />
                <span className="hidden 2xl:inline">CSV</span>
              </button>
            </>
          )}

          {!readOnly && onBulkGenerateRows && (
            <button
              type="button"
              data-testid="db-generate-10k-btn"
              title="Generate 10k benchmark rows"
              onClick={() => {
                const added = onBulkGenerateRows(10000);
                setCsvNotice(
                  `Generated ${added.toLocaleString()} rows — virtualized table window active.`
                );
              }}
              className="inline-flex h-6.5 items-center gap-1 rounded px-1.5 text-[11.5px] text-[#787774] whitespace-nowrap shrink-0 hover:bg-black/[0.04] hover:text-[#37352F] dark:text-[#9B9A97] dark:hover:bg-white/[0.06] dark:hover:text-white"
            >
              10k
            </button>
          )}

          {!readOnly && (
            <button
              type="button"
              onClick={() => {
                const id = onAddRow();
                setPeekRowId(id);
              }}
              className="ml-1 flex h-7 items-center gap-1 rounded-[5px] bg-[#2383E2] px-2.5 text-[12px] font-medium text-white whitespace-nowrap shrink-0 transition-colors hover:bg-[#1B70C5]"
            >
              New
            </button>
          )}
        </div>
      </div>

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
          activeGroupFilter={statusFilter}
          onFilterByGroup={(groupValue) => setStatusFilter(groupValue)}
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
        const virtualWin =
          filteredRows.length > 80
            ? computeVirtualWindow({
                totalCount: filteredRows.length,
                scrollTop: tableScrollTop,
                viewportHeight: 600,
                rowHeight: 40,
                overscan: 10,
              })
            : null;
        const visibleRows = virtualWin
          ? filteredRows.slice(virtualWin.startIndex, virtualWin.endIndex)
          : filteredRows;

        return (
        <div className={view === 'split' ? 'grid grid-cols-1 gap-5 xl:grid-cols-12' : ''}>
          <div className={view === 'split' ? 'xl:col-span-6' : ''}>
        <div className="overflow-hidden border-t border-b border-black/[0.08] dark:border-white/[0.08]">
          <div
            data-testid="database-table-scroll"
            onScroll={(e) => setTableScrollTop(e.currentTarget.scrollTop)}
            className="max-h-[640px] overflow-auto"
          >
          <table className="w-full border-collapse text-left">
            <thead className="sticky top-0 z-10">
              <tr className="border-b border-black/[0.08] bg-white text-[11.5px] font-normal text-[#787774] dark:border-white/[0.08] dark:bg-[#191919] dark:text-[#8E8D89]">
                {database.properties.map((prop) => {
                  const typeGlyph =
                    prop.type === 'title'
                      ? 'Aa'
                      : prop.type === 'checkbox'
                        ? '☑'
                        : prop.type === 'select' || prop.type === 'status'
                          ? '▾'
                          : prop.type === 'date'
                            ? '📅'
                            : prop.type === 'number'
                              ? '#'
                              : '≡';
                  return (
                    <th
                      key={prop.id}
                      className={`border-r border-black/[0.055] px-2.5 py-1.5 font-normal whitespace-nowrap last:border-r-0 dark:border-white/[0.06] ${
                        prop.type === 'number' || prop.type === 'rollup' ? 'text-right' : ''
                      }`}
                      style={{
                        minWidth: `${
                          prop.type === 'title'
                            ? Math.max(prop.width ?? 270, 270)
                            : prop.width ?? 120
                        }px`,
                      }}
                    >
                      <span className="inline-flex items-center gap-1.5">
                        <span className="text-[10.5px] opacity-70">{typeGlyph}</span>
                        <span>{prop.name}</span>
                      </span>
                    </th>
                  );
                })}
                <th className="w-16 px-2 py-1.5 text-right">
                  {!readOnly && (
                    <button
                      type="button"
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
                    colSpan={database.properties.length + 1}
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
                      <td colSpan={database.properties.length + 1} />
                    </tr>
                  )}
                  {visibleRows.map((row) => (
                    <tr
                      key={row.id}
                      className="group h-[34px] transition-colors hover:bg-black/[0.02] dark:hover:bg-white/[0.03]"
                    >
                      {database.properties.map((prop) => (
                        <td
                          key={prop.id}
                          className="border-r border-black/[0.05] px-2.5 py-1 last:border-r-0 dark:border-white/[0.055]"
                        >
                          {renderCellEditor(row, prop)}
                        </td>
                      ))}
                      <td className="px-1.5 py-1 text-right">
                        <div className="flex items-center justify-end gap-0.5 opacity-0 transition-opacity group-hover:opacity-100 focus-within:opacity-100">
                          <button
                            type="button"
                            onClick={() => setPeekRowId(row.id)}
                            aria-label={`Open ${String(row.properties[titleProp?.id] ?? 'item')}`}
                            className="rounded p-1 text-[#787774] hover:bg-black/[0.06] hover:text-[#37352F] dark:hover:bg-white/[0.08] dark:hover:text-white"
                          >
                            <Maximize2 className="h-3 w-3" />
                          </button>
                          {!readOnly && (
                            <button
                              type="button"
                              onClick={() => onDeleteRow(row.id)}
                              aria-label={`Delete ${String(row.properties[titleProp?.id] ?? 'item')}`}
                              className="rounded p-1 text-[#787774] hover:bg-red-50 hover:text-red-600 dark:hover:bg-red-950/40 dark:hover:text-red-400"
                            >
                              <Trash2 className="h-3 w-3" />
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))}
                  {virtualWin && virtualWin.bottomSpacerPx > 0 && (
                    <tr aria-hidden="true" style={{ height: `${virtualWin.bottomSpacerPx}px` }}>
                      <td colSpan={database.properties.length + 1} />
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
                {database.properties.map((prop) => {
                  const numStat = numericSumByProp.get(prop.id);
                  let cellText = '';
                  if (prop.type === 'title') {
                    cellText = `Rollup · ${rollups.totalRows} items`;
                  } else if (prop.type === 'checkbox' || prop.type === 'status') {
                    cellText = `${rollups.completionPercent}% done`;
                  } else if (numStat) {
                    cellText = `Σ ${numStat.sum} · avg ${numStat.avg}`;
                  } else if (prop.type === 'formula') {
                    cellText = 'fx live';
                  } else if (prop.type === 'rollup') {
                    cellText = 'rollup';
                  }
                  return (
                    <td
                      key={prop.id}
                      className={`border-r border-black/[0.05] px-3 py-1.5 font-mono tabular-nums last:border-r-0 dark:border-white/[0.05] ${
                        prop.type === 'number' || prop.type === 'formula' || prop.type === 'rollup' ? 'text-right' : ''
                      }`}
                    >
                      {cellText}
                    </td>
                  );
                })}
                <td className="px-2 py-1.5 text-right font-mono tabular-nums text-[11px]">
                  {filteredRows.length} rows
                </td>
              </tr>
            </tfoot>
          </table>
          </div>

          {showAddCol && (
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
                <option value="person">Text / Person</option>
                <option value="number">Number</option>
                <option value="date">Date</option>
                <option value="checkbox">Checkbox</option>
                <option value="relation">Relation (Cross-DB)</option>
                <option value="rollup">Rollup</option>
                <option value="button">Action Button</option>
                <option value="formula">Formula (fx)</option>
              </select>
              {newColType === 'relation' && databasePages.length > 0 && (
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
                  placeholder="e.g. if(Done, Points * 10, Points * 2) or daysUntil(Due Date)"
                  className="h-7 min-w-[230px] flex-1 rounded border border-black/[0.12] bg-white px-2 font-mono text-xs text-[#0F7B6C] outline-none dark:border-white/[0.12] dark:bg-[#252525] dark:text-[#4DAA95]"
                />
              )}
              <button
                type="submit"
                data-testid="submit-add-column-btn"
                className="h-7 rounded bg-[#37352F] px-2.5 text-xs font-medium text-white dark:bg-[#E6E5E1] dark:text-[#191919]"
              >
                Add Column
              </button>
              <button
                type="button"
                onClick={() => setShowAddCol(false)}
                className="h-7 px-2 text-xs text-[#787774]"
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
                <Plus className="h-3.5 w-3.5" /> New row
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
                activeGroupFilter={statusFilter}
                onFilterByGroup={(groupValue) => setStatusFilter(groupValue)}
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
                      className="rounded-md border border-black/[0.08] bg-white p-3 transition-shadow hover:shadow-sm dark:border-white/[0.09] dark:bg-[#262626]"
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
                  </span>
                  <span className="font-mono text-[11px] tabular-nums">
                    {new Date(minTs).toISOString().slice(0, 10)} → {new Date(maxTs).toISOString().slice(0, 10)}
                  </span>
                </div>
                <div className="relative divide-y divide-black/[0.05] dark:divide-white/[0.06]">
                  {/* Today vertical guideline */}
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
                              className={`absolute top-1.5 flex h-7 max-w-[240px] items-center gap-2 rounded-md border px-2.5 text-xs font-medium shadow-2xs transition-colors ${
                                isDone
                                  ? 'border-emerald-600/30 bg-emerald-500/12 text-emerald-800 dark:text-emerald-300'
                                  : hasExplicitDate
                                    ? 'border-[#2383E2]/35 bg-[#2383E2]/12 text-[#1A5FA8] dark:text-[#7EB9F0]'
                                    : 'border-black/[0.12] bg-[#F7F6F3] text-[#5C5A54] dark:border-white/[0.14] dark:bg-[#2A2A2A] dark:text-[#C5C4C0]'
                              }`}
                            >
                              <span className="truncate">
                                {String(row.properties[titleProp?.id] ?? 'Item')}
                              </span>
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

      {/* Side Peek Drawer */}
      {peekRow && !peekRow.deleted && (
        <div className="fixed inset-0 z-50 flex justify-end bg-black/20">
          <div
            role="dialog"
            aria-label="Database item details"
            className="flex h-full w-full max-w-md flex-col border-l border-black/[0.1] bg-white p-6 shadow-2xl dark:border-white/[0.1] dark:bg-[#1E1E1E]"
          >
            <div className="mb-5 flex items-center justify-between">
              <span className="text-xs font-medium text-[#787774]">{database.title}</span>
              <button
                type="button"
                onClick={() => setPeekRowId(null)}
                aria-label="Close item side peek"
                className="flex h-7 w-7 items-center justify-center rounded-md text-[#787774] hover:bg-black/[0.06] dark:hover:bg-white/[0.08]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {titleProp &&
              (readOnly ? (
                <h2 className="mb-6 text-2xl font-bold tracking-tight text-[#37352F] dark:text-white">
                  {String(peekRow.properties[titleProp.id] ?? 'Untitled')}
                </h2>
              ) : (
                <input
                  type="text"
                  aria-label="Item title"
                  value={String(peekRow.properties[titleProp.id] ?? '')}
                  onChange={(e) => onUpdateRow(peekRow.id, titleProp.id, e.target.value)}
                  className="mb-6 bg-transparent text-2xl font-bold tracking-tight text-[#37352F] outline-none dark:text-white"
                />
              ))}

            <div className="space-y-3 border-t border-black/[0.07] pt-4 dark:border-white/[0.08]">
              {database.properties
                .filter((p) => p.id !== titleProp?.id)
                .map((prop) => (
                  <div key={prop.id} className="grid grid-cols-3 items-center gap-3">
                    <span className="text-xs text-[#787774] dark:text-[#9B9A97]">{prop.name}</span>
                    <div className="col-span-2 rounded-md border border-black/[0.08] px-2.5 py-1.5 dark:border-white/[0.1]">
                      {renderCellEditor(peekRow, prop)}
                    </div>
                  </div>
                ))}
            </div>

            <div className="mt-auto flex items-center justify-between border-t border-black/[0.07] pt-4 dark:border-white/[0.08]">
              {!readOnly ? (
                <button
                  type="button"
                  onClick={() => {
                    onDeleteRow(peekRow.id);
                    setPeekRowId(null);
                  }}
                  className="flex items-center gap-1.5 rounded-md px-2.5 py-1.5 text-xs text-red-600 hover:bg-red-50 dark:text-red-400 dark:hover:bg-red-950/40"
                >
                  <Trash2 className="h-3.5 w-3.5" /> Delete item
                </button>
              ) : (
                <span className="text-xs text-[#9B9A97]">Read-only item view</span>
              )}
              <button
                type="button"
                onClick={() => setPeekRowId(null)}
                className="rounded-md bg-[#37352F] px-3.5 py-1.5 text-xs font-medium text-white dark:bg-[#E6E5E1] dark:text-[#191919]"
              >
                Done
              </button>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
