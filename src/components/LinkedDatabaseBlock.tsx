import React from 'react';
import {
  Database,
  ExternalLink,
  Lock,
  PanelRight,
  Plus,
  RefreshCw,
  SlidersHorizontal,
  Trash2,
  Unlock,
} from 'lucide-react';
import type {
  DatabaseFilterOperator,
  DatabaseFilterRule,
  DatabaseProperty,
  DatabaseSavedView,
  DatabaseViewType,
  LinkedDatabaseViewConfig,
  NotionBlock,
  NotionPage,
  PropertyValue,
} from '../types/notion';
import { computeLinkedDatabaseSummary } from '../lib/activeProjectReadiness';
import {
  DATABASE_FILTER_OPERATOR_LABELS,
  evaluateSavedDatabaseView,
  getDefaultOperatorsForProperty,
} from '../lib/betterThanNotion';
import { getOrderedRows } from '../lib/crdt';
import { resolveLinkedDatabaseSavedViews } from '../lib/notionParity';
import { CategorySelectPopover } from './CategorySelectPopover';
import { DatabaseCalendarView, DatabaseFormView } from './DatabaseCalendarAndFormViews';

interface LinkedDatabaseBlockProps {
  block: NotionBlock;
  allPages: Record<string, NotionPage>;
  readOnly?: boolean;
  onUpdateConfig: (nextConfig: LinkedDatabaseViewConfig) => void;
  onOpenSourcePage: (pageId: string) => void;
  onOpenRowInSidePeek?: (sourcePageId: string, rowId: string) => void;
  onUpdateSourceDbRow: (
    sourcePageId: string,
    rowId: string,
    propId: string,
    value: PropertyValue
  ) => void;
  onAddSourceDbRow: (sourcePageId: string, initialProps?: Record<string, PropertyValue>) => void;
  onUpdateSourceDbProperty?: (
    sourcePageId: string,
    propId: string,
    patch: Partial<Omit<DatabaseProperty, 'id'>>
  ) => void;
}

const LINKED_VIEW_MODES: Array<{ id: DatabaseViewType; label: string }> = [
  { id: 'table', label: 'Table' },
  { id: 'board', label: 'Board' },
  { id: 'list', label: 'List' },
  { id: 'gallery', label: 'Gallery' },
  { id: 'calendar', label: 'Calendar' },
  { id: 'form', label: 'Form' },
];

export const LinkedDatabaseBlock: React.FC<LinkedDatabaseBlockProps> = ({
  block,
  allPages,
  readOnly = false,
  onUpdateConfig,
  onOpenSourcePage,
  onOpenRowInSidePeek,
  onUpdateSourceDbRow,
  onAddSourceDbRow,
  onUpdateSourceDbProperty,
}) => {
  const databasePages = React.useMemo(
    () => Object.values(allPages).filter((p) => !p.isTrashed && Boolean(p.database)),
    [allPages]
  );

  const defaultSource = databasePages[0]?.id ?? '';
  const config: LinkedDatabaseViewConfig = block.linkedDbConfig ?? {
    sourceDatabasePageId: defaultSource,
    viewType: 'table',
    filterValue: '',
  };

  const sourcePage = allPages[config.sourceDatabasePageId];
  const sourceDb = sourcePage?.database;
  const [showFilters, setShowFilters] = React.useState(false);
  const [addingView, setAddingView] = React.useState(false);
  const [newViewTitle, setNewViewTitle] = React.useState('');

  const { views: savedViews, activeView } = React.useMemo(
    () => resolveLinkedDatabaseSavedViews(config, sourceDb),
    [config, sourceDb]
  );

  const isSchemaLocked = Boolean(config.schemaLocked || sourceDb?.schemaLocked);

  const hiddenSet = React.useMemo(
    () => new Set(config.hiddenPropertyIds ?? []),
    [config.hiddenPropertyIds]
  );

  const visibleProperties = React.useMemo(
    () =>
      (sourceDb?.properties ?? []).filter((p) => p.type === 'title' || !hiddenSet.has(p.id)),
    [hiddenSet, sourceDb?.properties]
  );

  const rows = React.useMemo(() => {
    if (!sourceDb) return [];
    const ordered = getOrderedRows(sourceDb);
    return evaluateSavedDatabaseView({
      rows: ordered,
      properties: sourceDb.properties,
      filters: activeView.filters,
      filterConjunction: activeView.filterConjunction,
      sorts: activeView.sorts,
      searchQuery: '',
    });
  }, [activeView, sourceDb]);

  const summary = React.useMemo(
    () =>
      sourceDb
        ? computeLinkedDatabaseSummary(sourceDb, rows)
        : { total: 0, completedCount: 0, percentDone: 0, byStatus: {}, numericPointsTotal: 0 },
    [rows, sourceDb]
  );

  if (databasePages.length === 0) {
    return (
      <div className="my-3 rounded-lg border border-neutral-200 bg-neutral-50 p-4 text-sm text-neutral-600 dark:border-neutral-800 dark:bg-neutral-900/60 dark:text-neutral-300">
        No workspace databases exist yet. Create a database page first to embed a live linked view.
      </div>
    );
  }

  const titleProp =
    sourceDb?.properties.find((p) => p.type === 'title') ?? sourceDb?.properties[0];
  const statusProp = sourceDb?.properties.find(
    (p) => p.type === 'status' || p.name.toLowerCase() === 'status'
  );

  const persistActiveView = (updater: (cur: DatabaseSavedView) => DatabaseSavedView) => {
    const updated = updater(activeView);
    const nextViews = savedViews.map((v) => (v.id === activeView.id ? updated : v));
    onUpdateConfig({
      ...config,
      viewType: updated.layout,
      savedViews: nextViews,
      activeViewId: updated.id,
    });
  };

  const selectTab = (tab: DatabaseSavedView) => {
    onUpdateConfig({
      ...config,
      viewType: tab.layout,
      savedViews,
      activeViewId: tab.id,
    });
  };

  const handleAddLinkedRow = (extraProps?: Record<string, PropertyValue>) => {
    if (!sourcePage || !sourceDb || readOnly) return;
    const initialProps: Record<string, PropertyValue> = { ...(extraProps ?? {}) };
    if (titleProp && !initialProps[titleProp.id]) {
      initialProps[titleProp.id] = 'New linked item';
    }
    for (const f of activeView.filters) {
      if (f.operator === 'equals' && f.value && initialProps[f.propId] === undefined) {
        initialProps[f.propId] = f.value;
      }
    }
    onAddSourceDbRow(sourcePage.id, initialProps);
  };

  const statusGroups = statusProp?.options?.length
    ? statusProp.options
    : ['Backlog', 'In Progress', 'In Review', 'Shipped'];

  const activeLayout = activeView.layout || config.viewType || 'table';

  return (
    <div
      data-testid={`linked-database-block-${block.id}`}
      className="my-3 overflow-hidden rounded-lg border border-neutral-200 bg-white dark:border-neutral-800 dark:bg-neutral-900"
    >
      {/* Top Header & Provenance */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-neutral-200 bg-neutral-50/80 px-4 py-2.5 dark:border-neutral-800 dark:bg-neutral-900">
        <div className="flex min-w-0 items-center gap-2">
          <Database className="h-4 w-4 shrink-0 text-neutral-500 dark:text-neutral-400" />
          <span className="truncate text-sm font-semibold text-neutral-900 dark:text-neutral-100">
            {config.titleOverride || sourcePage?.title || 'Linked Database View'}
          </span>
          <span className="shrink-0 font-mono text-xs tabular-nums whitespace-nowrap text-neutral-500 dark:text-neutral-400">
            · {summary.total} {summary.total === 1 ? 'item' : 'items'} · {summary.percentDone}% done
          </span>
          {sourceDb?.syncSource && (
            <span className="hidden items-center gap-1 text-xs text-neutral-500 sm:inline-flex dark:text-neutral-400">
              <span aria-hidden="true">·</span>
              <RefreshCw className="h-3 w-3 shrink-0" />
              <span>Synced ({sourceDb.syncSource.provider})</span>
            </span>
          )}
        </div>

        <div className="flex shrink-0 flex-wrap items-center gap-1.5">
          {!readOnly && (
            <button
              type="button"
              data-testid={`linked-db-schema-lock-${block.id}`}
              onClick={() =>
                onUpdateConfig({
                  ...config,
                  schemaLocked: !config.schemaLocked,
                })
              }
              title={
                isSchemaLocked
                  ? 'Schema locked — row values stay editable while filters & columns are protected'
                  : 'Lock view schema & columns'
              }
              className={`inline-flex items-center gap-1 rounded-md border px-2 py-1 text-xs font-medium whitespace-nowrap shrink-0 transition-colors ${
                isSchemaLocked
                  ? 'border-amber-500/40 bg-amber-500/10 text-amber-800 dark:text-amber-300'
                  : 'border-neutral-200 text-neutral-600 hover:bg-neutral-100 dark:border-neutral-700 dark:text-neutral-300 dark:hover:bg-neutral-800'
              }`}
            >
              {isSchemaLocked ? <Lock className="h-3 w-3" /> : <Unlock className="h-3 w-3" />}
              <span>{isSchemaLocked ? 'Schema Locked' : 'Lock Schema'}</span>
            </button>
          )}

          {!readOnly && !isSchemaLocked && (
            <button
              type="button"
              data-testid={`linked-db-config-btn-${block.id}`}
              onClick={() => setShowFilters((prev) => !prev)}
              aria-expanded={showFilters}
              className="inline-flex items-center gap-1 rounded-md border border-neutral-200 px-2.5 py-1 text-xs font-medium whitespace-nowrap shrink-0 text-neutral-700 hover:bg-neutral-100 dark:border-neutral-700 dark:text-neutral-300 dark:hover:bg-neutral-800"
            >
              <SlidersHorizontal className="h-3.5 w-3.5" />
              <span>Filter &amp; Columns</span>
            </button>
          )}

          {sourcePage && (
            <button
              type="button"
              onClick={() => onOpenSourcePage(sourcePage.id)}
              className="inline-flex items-center gap-1 rounded-md px-2.5 py-1 text-xs font-medium whitespace-nowrap shrink-0 text-neutral-600 hover:bg-neutral-100 dark:text-neutral-300 dark:hover:bg-neutral-800"
              title="Open canonical source database"
            >
              <ExternalLink className="h-3.5 w-3.5" />
              <span>Open Source</span>
            </button>
          )}

          {!readOnly && sourcePage && activeLayout !== 'form' && (
            <button
              type="button"
              onClick={() => handleAddLinkedRow()}
              className="inline-flex items-center gap-1 rounded-md bg-neutral-900 px-2.5 py-1 text-xs font-medium whitespace-nowrap shrink-0 text-white hover:opacity-90 dark:bg-neutral-100 dark:text-neutral-900"
            >
              <Plus className="h-3.5 w-3.5" />
              <span>New Row</span>
            </button>
          )}
        </div>
      </div>

      {/* Multi-Tab Saved Views + Layout Strip */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-neutral-200 bg-white px-4 py-1.5 text-xs dark:border-neutral-800 dark:bg-neutral-900">
        <div role="tablist" aria-label="Linked database saved views" className="flex flex-wrap items-center gap-1">
          {savedViews.map((sv) => {
            const isSelected = sv.id === activeView.id;
            return (
              <button
                key={sv.id}
                type="button"
                role="tab"
                aria-selected={isSelected}
                data-testid={`linked-db-tab-${sv.id}`}
                onClick={() => selectTab(sv)}
                className={`inline-flex h-7 items-center gap-1.5 rounded-md px-2.5 text-xs font-medium whitespace-nowrap shrink-0 transition-colors ${
                  isSelected
                    ? 'bg-neutral-200/80 text-neutral-900 dark:bg-neutral-800 dark:text-white'
                    : 'text-neutral-500 hover:bg-neutral-100 hover:text-neutral-800 dark:text-neutral-400 dark:hover:bg-neutral-800/60 dark:hover:text-neutral-200'
                }`}
              >
                <span>{sv.name}</span>
                {sv.filters.length > 0 && (
                  <span className="font-mono text-[10.5px] tabular-nums opacity-70">
                    · {sv.filters.length}
                  </span>
                )}
              </button>
            );
          })}

          {!readOnly && !isSchemaLocked && (
            <>
              {!addingView ? (
                <button
                  type="button"
                  data-testid={`linked-db-add-view-${block.id}`}
                  onClick={() => {
                    setNewViewTitle(`View ${savedViews.length + 1}`);
                    setAddingView(true);
                  }}
                  className="inline-flex h-7 items-center gap-1 rounded-md px-2 text-xs text-neutral-500 whitespace-nowrap shrink-0 hover:bg-neutral-100 hover:text-neutral-800 dark:text-neutral-400 dark:hover:bg-neutral-800"
                >
                  <Plus className="h-3 w-3" />
                  <span>View</span>
                </button>
              ) : (
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    const created: DatabaseSavedView = {
                      id: `lview_${Date.now().toString(36)}`,
                      name: newViewTitle.trim() || `View ${savedViews.length + 1}`,
                      layout: activeLayout,
                      filterConjunction: 'and',
                      filters: [],
                      sorts: [],
                    };
                    const nextViews = [...savedViews, created];
                    onUpdateConfig({
                      ...config,
                      viewType: created.layout,
                      savedViews: nextViews,
                      activeViewId: created.id,
                    });
                    setAddingView(false);
                  }}
                  className="inline-flex items-center gap-1"
                >
                  <input
                    type="text"
                    aria-label="New linked view name"
                    value={newViewTitle}
                    onChange={(e) => setNewViewTitle(e.target.value)}
                    className="h-6 w-28 rounded border border-neutral-300 bg-white px-2 text-xs text-neutral-900 outline-none dark:border-neutral-700 dark:bg-neutral-950 dark:text-neutral-100"
                  />
                  <button
                    type="submit"
                    className="h-6 rounded bg-neutral-900 px-2 text-[11px] font-medium text-white dark:bg-neutral-100 dark:text-neutral-900"
                  >
                    Save
                  </button>
                </form>
              )}
            </>
          )}
        </div>

        {/* Layout Selector */}
        <div className="flex items-center gap-0.5 rounded-md bg-neutral-100 p-0.5 dark:bg-neutral-800">
          {LINKED_VIEW_MODES.map((m) => (
            <button
              key={m.id}
              type="button"
              disabled={isSchemaLocked && activeLayout !== m.id}
              data-testid={`linked-db-layout-${m.id}-${block.id}`}
              onClick={() => persistActiveView((cur) => ({ ...cur, layout: m.id }))}
              className={`rounded px-2 py-0.5 text-[11.5px] font-medium whitespace-nowrap shrink-0 transition-colors disabled:opacity-45 ${
                activeLayout === m.id
                  ? 'bg-white text-neutral-900 shadow-2xs dark:bg-neutral-700 dark:text-white'
                  : 'text-neutral-600 hover:text-neutral-900 dark:text-neutral-400 dark:hover:text-white'
              }`}
            >
              {m.label}
            </button>
          ))}
        </div>
      </div>

      {/* Compound Filter, Sort & Column Visibility Panel */}
      {showFilters && !readOnly && !isSchemaLocked && (
        <div className="space-y-3 border-b border-neutral-200 bg-neutral-50 px-4 py-3 text-xs dark:border-neutral-800 dark:bg-neutral-950/60">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <label className="flex flex-col gap-1 text-neutral-600 dark:text-neutral-400">
              <span>Canonical Database</span>
              <select
                value={config.sourceDatabasePageId}
                onChange={(e) =>
                  onUpdateConfig({
                    sourceDatabasePageId: e.target.value,
                    viewType: 'table',
                  })
                }
                className="rounded border border-neutral-300 bg-white px-2 py-1.5 text-neutral-900 dark:border-neutral-700 dark:bg-neutral-900 dark:text-neutral-100"
              >
                {databasePages.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.title}
                  </option>
                ))}
              </select>
            </label>

            <label className="flex flex-col gap-1 text-neutral-600 dark:text-neutral-400">
              <span>Filter Match Mode</span>
              <select
                value={activeView.filterConjunction}
                onChange={(e) =>
                  persistActiveView((cur) => ({
                    ...cur,
                    filterConjunction: e.target.value === 'or' ? 'or' : 'and',
                  }))
                }
                className="rounded border border-neutral-300 bg-white px-2 py-1.5 text-neutral-900 dark:border-neutral-700 dark:bg-neutral-900 dark:text-neutral-100"
              >
                <option value="and">Match ALL rules (AND)</option>
                <option value="or">Match ANY rule (OR)</option>
              </select>
            </label>

            <label className="flex flex-col gap-1 text-neutral-600 dark:text-neutral-400">
              <span>Primary Sort</span>
              <div className="flex gap-1.5">
                <select
                  value={activeView.sorts[0]?.propId ?? ''}
                  onChange={(e) => {
                    const nextProp = e.target.value;
                    persistActiveView((cur) => ({
                      ...cur,
                      sorts: nextProp
                        ? [
                            {
                              id: cur.sorts[0]?.id ?? `lsort_${Date.now().toString(36)}`,
                              propId: nextProp,
                              direction: cur.sorts[0]?.direction ?? 'asc',
                            },
                          ]
                        : [],
                    }));
                  }}
                  className="flex-1 rounded border border-neutral-300 bg-white px-2 py-1.5 text-neutral-900 dark:border-neutral-700 dark:bg-neutral-900 dark:text-neutral-100"
                >
                  <option value="">Manual order</option>
                  {(sourceDb?.properties ?? []).map((prop) => (
                    <option key={prop.id} value={prop.id}>
                      {prop.name}
                    </option>
                  ))}
                </select>
                {activeView.sorts[0] && (
                  <button
                    type="button"
                    onClick={() =>
                      persistActiveView((cur) => ({
                        ...cur,
                        sorts: [
                          {
                            ...cur.sorts[0],
                            direction: cur.sorts[0].direction === 'asc' ? 'desc' : 'asc',
                          },
                        ],
                      }))
                    }
                    className="rounded border border-neutral-300 bg-white px-2 text-neutral-700 dark:border-neutral-700 dark:bg-neutral-900 dark:text-neutral-200"
                  >
                    {activeView.sorts[0].direction === 'asc' ? '↑ Asc' : '↓ Desc'}
                  </button>
                )}
              </div>
            </label>
          </div>

          {/* Compound Filter Rules */}
          <div className="space-y-1.5">
            <div className="flex items-center justify-between">
              <span className="font-medium text-neutral-700 dark:text-neutral-300">
                Filter rules ({activeView.filters.length})
              </span>
              {sourceDb && sourceDb.properties.length > 0 && (
                <button
                  type="button"
                  data-testid={`linked-db-add-filter-${block.id}`}
                  onClick={() => {
                    const p0 = sourceDb.properties[0];
                    const nextRule: DatabaseFilterRule = {
                      id: `lf_${Date.now().toString(36)}`,
                      propId: p0.id,
                      operator: getDefaultOperatorsForProperty(p0)[0] ?? 'contains',
                      value: '',
                    };
                    persistActiveView((cur) => ({
                      ...cur,
                      filters: [...cur.filters, nextRule],
                    }));
                  }}
                  className="font-medium text-blue-600 hover:underline dark:text-blue-400"
                >
                  + Add filter rule
                </button>
              )}
            </div>

            {activeView.filters.map((rule) => {
              const ruleProp =
                sourceDb?.properties.find((p) => p.id === rule.propId) ??
                sourceDb?.properties[0];
              const ops = getDefaultOperatorsForProperty(ruleProp);
              return (
                <div key={rule.id} className="flex flex-wrap items-center gap-1.5">
                  <select
                    value={rule.propId}
                    onChange={(e) =>
                      persistActiveView((cur) => ({
                        ...cur,
                        filters: cur.filters.map((r) =>
                          r.id === rule.id ? { ...r, propId: e.target.value } : r
                        ),
                      }))
                    }
                    className="rounded border border-neutral-300 bg-white px-2 py-1 dark:border-neutral-700 dark:bg-neutral-900"
                  >
                    {(sourceDb?.properties ?? []).map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name}
                      </option>
                    ))}
                  </select>
                  <select
                    value={rule.operator}
                    onChange={(e) =>
                      persistActiveView((cur) => ({
                        ...cur,
                        filters: cur.filters.map((r) =>
                          r.id === rule.id
                            ? { ...r, operator: e.target.value as DatabaseFilterOperator }
                            : r
                        ),
                      }))
                    }
                    className="rounded border border-neutral-300 bg-white px-2 py-1 dark:border-neutral-700 dark:bg-neutral-900"
                  >
                    {ops.map((op) => (
                      <option key={op} value={op}>
                        {DATABASE_FILTER_OPERATOR_LABELS[op]}
                      </option>
                    ))}
                  </select>
                  {rule.operator !== 'is_empty' &&
                    rule.operator !== 'is_not_empty' &&
                    rule.operator !== 'is_checked' &&
                    rule.operator !== 'is_unchecked' && (
                      <input
                        type="text"
                        value={rule.value ?? ''}
                        placeholder="Value..."
                        onChange={(e) =>
                          persistActiveView((cur) => ({
                            ...cur,
                            filters: cur.filters.map((r) =>
                              r.id === rule.id ? { ...r, value: e.target.value } : r
                            ),
                          }))
                        }
                        className="flex-1 rounded border border-neutral-300 bg-white px-2 py-1 dark:border-neutral-700 dark:bg-neutral-900"
                      />
                    )}
                  <button
                    type="button"
                    aria-label="Remove filter rule"
                    onClick={() =>
                      persistActiveView((cur) => ({
                        ...cur,
                        filters: cur.filters.filter((r) => r.id !== rule.id),
                      }))
                    }
                    className="rounded p-1 text-neutral-500 hover:text-red-600"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              );
            })}
          </div>

          {/* Column Visibility */}
          {sourceDb && sourceDb.properties.length > 1 && (
            <div className="flex flex-wrap items-center gap-3 pt-1">
              <span className="font-medium text-neutral-700 dark:text-neutral-300">Columns:</span>
              {sourceDb.properties
                .filter((p) => p.type !== 'title')
                .map((prop) => {
                  const visible = !hiddenSet.has(prop.id);
                  return (
                    <label key={prop.id} className="inline-flex items-center gap-1 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={visible}
                        onChange={(e) => {
                          const nextHidden = e.target.checked
                            ? (config.hiddenPropertyIds ?? []).filter((id) => id !== prop.id)
                            : [...(config.hiddenPropertyIds ?? []), prop.id];
                          onUpdateConfig({ ...config, hiddenPropertyIds: nextHidden });
                        }}
                        className="h-3.5 w-3.5 accent-blue-600"
                      />
                      <span>{prop.name}</span>
                    </label>
                  );
                })}
            </div>
          )}
        </div>
      )}

      {/* Body Views */}
      {!sourceDb || !sourcePage ? (
        <div className="p-4 text-xs text-neutral-500 dark:text-neutral-400">
          Selected source database is missing or moved to Trash. Pick another database in Filter &amp; Columns.
        </div>
      ) : activeLayout === 'form' ? (
        <div className="p-4">
          <DatabaseFormView
            database={sourceDb}
            readOnly={readOnly}
            onSubmitRow={(initProps) => onAddSourceDbRow(sourcePage.id, initProps)}
          />
        </div>
      ) : activeLayout === 'calendar' ? (
        <div className="p-3">
          <DatabaseCalendarView
            database={sourceDb}
            rows={rows}
            readOnly={readOnly}
            onOpenRow={(rowId) => onOpenRowInSidePeek?.(sourcePage.id, rowId)}
            onAddRowOnDate={(isoDate, datePropId) =>
              handleAddLinkedRow({ [datePropId]: isoDate })
            }
            onUpdateRowDate={(rowId, datePropId, nextIso) =>
              onUpdateSourceDbRow(sourcePage.id, rowId, datePropId, nextIso)
            }
          />
        </div>
      ) : rows.length === 0 ? (
        <div className="flex items-center justify-between p-5 text-xs text-neutral-500 dark:text-neutral-400">
          <span>No rows match the active linked view filters.</span>
          {!readOnly && (
            <button
              type="button"
              onClick={() => handleAddLinkedRow()}
              className="rounded-md bg-neutral-900 px-3 py-1.5 font-medium whitespace-nowrap shrink-0 text-white dark:bg-neutral-100 dark:text-neutral-900"
            >
              Add Matching Row
            </button>
          )}
        </div>
      ) : activeLayout === 'table' ? (
        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-left text-xs">
            <thead>
              <tr className="border-b border-neutral-200 text-neutral-500 dark:border-neutral-800 dark:text-neutral-400">
                {visibleProperties.map((prop) => (
                  <th
                    key={prop.id}
                    className={`px-3 py-2 font-medium whitespace-nowrap ${
                      prop.type === 'number' ? 'text-right' : 'text-left'
                    }`}
                  >
                    {prop.name}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-neutral-100 dark:divide-neutral-800/80">
              {rows.map((row) => (
                <tr
                  key={row.id}
                  className="group/lrow transition-colors hover:bg-neutral-50 dark:hover:bg-neutral-800/40"
                >
                  {visibleProperties.map((prop) => {
                    const val = row.properties[prop.id];
                    if (prop.type === 'checkbox') {
                      return (
                        <td key={prop.id} className="px-3 py-2">
                          <input
                            type="checkbox"
                            aria-label={`${prop.name} for ${String(
                              titleProp ? row.properties[titleProp.id] ?? row.id : row.id
                            )}`}
                            disabled={readOnly}
                            checked={Boolean(val)}
                            onChange={(e) =>
                              onUpdateSourceDbRow(
                                sourcePage.id,
                                row.id,
                                prop.id,
                                e.target.checked
                              )
                            }
                            className="rounded border-neutral-300 dark:border-neutral-700"
                          />
                        </td>
                      );
                    }
                    if (prop.type === 'status' || prop.type === 'select') {
                      return (
                        <td key={prop.id} className="px-2.5 py-1">
                          <CategorySelectPopover
                            ariaLabel={`${prop.name} for ${String(
                              titleProp ? row.properties[titleProp.id] ?? row.id : row.id
                            )}`}
                            value={String(val ?? '')}
                            options={prop.options ?? ['Backlog', 'In Progress', 'Shipped']}
                            optionColors={prop.optionColors}
                            readOnly={readOnly}
                            testIdPrefix={`linked-cat-${row.id}-${prop.id}`}
                            onChange={(nextVal) =>
                              onUpdateSourceDbRow(sourcePage.id, row.id, prop.id, nextVal)
                            }
                            onUpdateOptions={
                              onUpdateSourceDbProperty && !isSchemaLocked
                                ? (nextOpts, nextColors) =>
                                    onUpdateSourceDbProperty(sourcePage.id, prop.id, {
                                      options: nextOpts,
                                      optionColors: nextColors,
                                    })
                                : undefined
                            }
                          />
                        </td>
                      );
                    }
                    return (
                      <td
                        key={prop.id}
                        className={`px-3 py-1.5 ${
                          prop.type === 'number' ? 'text-right font-mono tabular-nums' : ''
                        }`}
                      >
                        <div className="flex items-center gap-1.5">
                          <input
                            type={prop.type === 'number' ? 'number' : 'text'}
                            aria-label={`${prop.name} for ${String(
                              titleProp ? row.properties[titleProp.id] ?? row.id : row.id
                            )}`}
                            disabled={readOnly || prop.type === 'unique_id' || prop.type === 'created_time' || prop.type === 'last_edited_time'}
                            value={
                              Array.isArray(val)
                                ? val.join(', ')
                                : val === null || val === undefined
                                  ? ''
                                  : String(val)
                            }
                            onChange={(e) =>
                              onUpdateSourceDbRow(
                                sourcePage.id,
                                row.id,
                                prop.id,
                                prop.type === 'number'
                                  ? Number(e.target.value || 0)
                                  : e.target.value
                              )
                            }
                            className={`w-full rounded bg-transparent px-1 py-0.5 text-neutral-900 focus:ring-1 focus:ring-blue-500 focus:outline-hidden dark:text-neutral-100 ${
                              prop.type === 'number' || prop.type === 'unique_id'
                                ? 'font-mono tabular-nums'
                                : ''
                            } ${prop.type === 'number' ? 'text-right' : ''}`}
                          />
                          {prop.type === 'title' && onOpenRowInSidePeek && (
                            <button
                              type="button"
                              data-testid={`linked-open-row-${row.id}`}
                              onClick={() => onOpenRowInSidePeek(sourcePage.id, row.id)}
                              className="hidden h-5 shrink-0 items-center gap-1 rounded border border-neutral-300 bg-white px-1.5 text-[10px] font-semibold text-neutral-700 whitespace-nowrap hover:bg-neutral-100 group-hover/lrow:inline-flex dark:border-neutral-700 dark:bg-neutral-800 dark:text-neutral-200"
                            >
                              <PanelRight className="h-2.5 w-2.5" />
                              <span>OPEN</span>
                            </button>
                          )}
                        </div>
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : activeLayout === 'gallery' ? (
        <div className="grid grid-cols-1 gap-3 p-3 sm:grid-cols-2 lg:grid-cols-3">
          {rows.map((row) => (
            <button
              key={row.id}
              type="button"
              onClick={() => onOpenRowInSidePeek?.(sourcePage.id, row.id)}
              className="rounded-lg border border-neutral-200 bg-white p-3 text-left transition-colors hover:border-blue-500 dark:border-neutral-800 dark:bg-neutral-900"
            >
              <div className="text-xs font-semibold text-neutral-900 dark:text-neutral-100">
                {String(titleProp ? row.properties[titleProp.id] || 'Untitled' : row.id)}
              </div>
              {statusProp && (
                <div className="mt-1 text-[11px] text-neutral-500 dark:text-neutral-400">
                  {String(row.properties[statusProp.id] || 'Backlog')}
                </div>
              )}
            </button>
          ))}
        </div>
      ) : activeLayout === 'board' ? (
        <div className="grid grid-cols-1 gap-3 p-3 sm:grid-cols-2 lg:grid-cols-4">
          {statusGroups.map((statusLabel) => {
            const laneRows = statusProp
              ? rows.filter(
                  (r) =>
                    String(r.properties[statusProp.id] || 'Backlog').toLowerCase() ===
                    statusLabel.toLowerCase()
                )
              : rows;
            return (
              <div
                key={statusLabel}
                className="rounded-md border border-neutral-200 bg-neutral-50/70 p-2.5 dark:border-neutral-800 dark:bg-neutral-950/40"
              >
                <div className="mb-2 flex items-center justify-between text-xs">
                  <span className="font-medium text-neutral-800 dark:text-neutral-200">
                    {statusLabel}
                  </span>
                  <span className="tabular-nums text-neutral-500 dark:text-neutral-400">
                    {laneRows.length}
                  </span>
                </div>
                <div className="space-y-1.5">
                  {laneRows.map((row) => (
                    <div
                      key={row.id}
                      className="rounded border border-neutral-200 bg-white p-2 text-xs dark:border-neutral-800 dark:bg-neutral-900"
                    >
                      <button
                        type="button"
                        onClick={() => onOpenRowInSidePeek?.(sourcePage.id, row.id)}
                        className="w-full text-left font-medium text-neutral-900 hover:underline dark:text-neutral-100"
                      >
                        {String(titleProp ? row.properties[titleProp.id] || 'Untitled' : row.id)}
                      </button>
                      {!readOnly && statusProp && (
                        <select
                          aria-label={`Move ${String(
                            titleProp ? row.properties[titleProp.id] || row.id : row.id
                          )}`}
                          value={String(row.properties[statusProp.id] || statusLabel)}
                          onChange={(e) =>
                            onUpdateSourceDbRow(
                              sourcePage.id,
                              row.id,
                              statusProp.id,
                              e.target.value
                            )
                          }
                          className="mt-1.5 w-full rounded border border-neutral-200 bg-neutral-50 px-1.5 py-0.5 text-[11px] text-neutral-700 dark:border-neutral-700 dark:bg-neutral-800 dark:text-neutral-200"
                        >
                          {statusGroups.map((opt) => (
                            <option key={opt} value={opt}>
                              {opt}
                            </option>
                          ))}
                        </select>
                      )}
                    </div>
                  ))}
                </div>
              </div>
            );
          })}
        </div>
      ) : (
        <ul className="divide-y divide-neutral-200 text-xs dark:divide-neutral-800">
          {rows.map((row) => (
            <li
              key={row.id}
              className="flex items-center justify-between gap-3 px-4 py-2.5 hover:bg-neutral-50 dark:hover:bg-neutral-800/40"
            >
              <button
                type="button"
                onClick={() => onOpenRowInSidePeek?.(sourcePage.id, row.id)}
                className="truncate text-left font-medium text-neutral-900 hover:underline dark:text-neutral-100"
              >
                {String(titleProp ? row.properties[titleProp.id] || 'Untitled' : row.id)}
              </button>
              <span className="shrink-0 whitespace-nowrap text-neutral-500 dark:text-neutral-400">
                {statusProp ? String(row.properties[statusProp.id] || 'Backlog') : 'Linked row'}
              </span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
};
