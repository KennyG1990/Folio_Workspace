import React from 'react';
import { Database, ExternalLink, Plus, SlidersHorizontal } from 'lucide-react';
import type {
  DatabaseProperty,
  LinkedDatabaseViewConfig,
  NotionBlock,
  NotionPage,
  PropertyValue,
} from '../types/notion';
import {
  computeLinkedDatabaseSummary,
  resolveLinkedDatabaseRows,
} from '../lib/activeProjectReadiness';
import { CategorySelectPopover } from './CategorySelectPopover';

interface LinkedDatabaseBlockProps {
  block: NotionBlock;
  allPages: Record<string, NotionPage>;
  readOnly?: boolean;
  onUpdateConfig: (nextConfig: LinkedDatabaseViewConfig) => void;
  onOpenSourcePage: (pageId: string) => void;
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

export const LinkedDatabaseBlock: React.FC<LinkedDatabaseBlockProps> = ({
  block,
  allPages,
  readOnly = false,
  onUpdateConfig,
  onOpenSourcePage,
  onUpdateSourceDbRow,
  onAddSourceDbRow,
  onUpdateSourceDbProperty,
}) => {
  const databasePages = React.useMemo(
    () =>
      Object.values(allPages).filter(
        (p) => !p.isTrashed && Boolean(p.database)
      ),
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

  if (databasePages.length === 0) {
    return (
      <div className="my-3 rounded-lg border border-neutral-200 dark:border-neutral-800 bg-neutral-50 dark:bg-neutral-900/60 p-4 text-sm text-neutral-600 dark:text-neutral-300">
        No workspace databases exist yet. Create a database page first to embed a live linked view.
      </div>
    );
  }

  const rows = sourceDb ? resolveLinkedDatabaseRows(sourceDb, config) : [];
  const summary = sourceDb
    ? computeLinkedDatabaseSummary(sourceDb, rows)
    : { total: 0, completedCount: 0, percentDone: 0, byStatus: {}, numericPointsTotal: 0 };

  const titleProp =
    sourceDb?.properties.find((p) => p.type === 'title') ?? sourceDb?.properties[0];
  const statusProp = sourceDb?.properties.find(
    (p) => p.type === 'status' || p.name.toLowerCase() === 'status'
  );

  const handleAddLinkedRow = () => {
    if (!sourcePage || !sourceDb || readOnly) return;
    const initialProps: Record<string, PropertyValue> = {};
    if (titleProp) {
      initialProps[titleProp.id] = 'New linked issue';
    }
    if (config.filterPropId && config.filterValue) {
      initialProps[config.filterPropId] = config.filterValue;
    }
    onAddSourceDbRow(sourcePage.id, initialProps);
  };

  const statusGroups = statusProp?.options?.length
    ? statusProp.options
    : ['Backlog', 'In Progress', 'In Review', 'Shipped'];

  return (
    <div
      data-testid={`linked-database-block-${block.id}`}
      className="my-3 rounded-lg border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-900 overflow-hidden"
    >
      {/* Header Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-2.5 border-b border-neutral-200 dark:border-neutral-800 bg-neutral-50/80 dark:bg-neutral-900">
        <div className="flex items-center gap-2 min-w-0">
          <Database className="w-4 h-4 text-neutral-500 dark:text-neutral-400 shrink-0" />
          <span className="text-sm font-semibold text-neutral-900 dark:text-neutral-100 truncate">
            {config.titleOverride || sourcePage?.title || 'Linked Database View'}
          </span>
          <span className="text-xs text-neutral-500 dark:text-neutral-400 tabular-nums whitespace-nowrap shrink-0">
            · {summary.total} {summary.total === 1 ? 'item' : 'items'} · {summary.percentDone}% done
            {summary.numericPointsTotal > 0 ? ` · ${summary.numericPointsTotal} pts` : ''}
          </span>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          <div className="flex items-center gap-0.5 p-0.5 rounded-md bg-neutral-200/70 dark:bg-neutral-800">
            {(['table', 'board', 'list'] as const).map((mode) => (
              <button
                key={mode}
                type="button"
                onClick={() => onUpdateConfig({ ...config, viewType: mode })}
                className={`px-2.5 py-1 text-xs font-medium rounded transition-colors whitespace-nowrap shrink-0 ${
                  config.viewType === mode
                    ? 'bg-white dark:bg-neutral-700 text-neutral-900 dark:text-neutral-100 shadow-xs'
                    : 'text-neutral-600 dark:text-neutral-400 hover:text-neutral-900 dark:hover:text-neutral-200'
                }`}
              >
                {mode === 'table' ? 'Table' : mode === 'board' ? 'Board' : 'List'}
              </button>
            ))}
          </div>

          {!readOnly && (
            <button
              type="button"
              onClick={() => setShowFilters((prev) => !prev)}
              aria-expanded={showFilters}
              className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium rounded-md border border-neutral-200 dark:border-neutral-700 text-neutral-700 dark:text-neutral-300 hover:bg-neutral-100 dark:hover:bg-neutral-800 whitespace-nowrap shrink-0"
            >
              <SlidersHorizontal className="w-3.5 h-3.5" />
              Source & Filter
            </button>
          )}

          {sourcePage && (
            <button
              type="button"
              onClick={() => onOpenSourcePage(sourcePage.id)}
              className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium rounded-md text-neutral-600 dark:text-neutral-300 hover:bg-neutral-100 dark:hover:bg-neutral-800 whitespace-nowrap shrink-0"
              title="Open canonical source database"
            >
              <ExternalLink className="w-3.5 h-3.5" />
              Open Source
            </button>
          )}

          {!readOnly && sourcePage && (
            <button
              type="button"
              onClick={handleAddLinkedRow}
              className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium rounded-md bg-neutral-900 dark:bg-neutral-100 text-white dark:text-neutral-900 hover:opacity-90 whitespace-nowrap shrink-0"
            >
              <Plus className="w-3.5 h-3.5" />
              New Row
            </button>
          )}
        </div>
      </div>

      {/* Filter & Source Configuration Strip */}
      {showFilters && !readOnly && (
        <div className="grid grid-cols-1 sm:grid-cols-4 gap-3 px-4 py-3 border-b border-neutral-200 dark:border-neutral-800 bg-neutral-50 dark:bg-neutral-950/60 text-xs">
          <label className="flex flex-col gap-1 text-neutral-600 dark:text-neutral-400">
            <span>Canonical Database</span>
            <select
              value={config.sourceDatabasePageId}
              onChange={(e) =>
                onUpdateConfig({
                  ...config,
                  sourceDatabasePageId: e.target.value,
                  filterPropId: undefined,
                  filterValue: '',
                })
              }
              className="px-2 py-1.5 rounded border border-neutral-300 dark:border-neutral-700 bg-white dark:bg-neutral-900 text-neutral-900 dark:text-neutral-100"
            >
              {databasePages.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.title}
                </option>
              ))}
            </select>
          </label>

          <label className="flex flex-col gap-1 text-neutral-600 dark:text-neutral-400">
            <span>Filter Property</span>
            <select
              value={config.filterPropId || ''}
              onChange={(e) =>
                onUpdateConfig({
                  ...config,
                  filterPropId: e.target.value || undefined,
                })
              }
              className="px-2 py-1.5 rounded border border-neutral-300 dark:border-neutral-700 bg-white dark:bg-neutral-900 text-neutral-900 dark:text-neutral-100"
            >
              <option value="">All rows (no filter)</option>
              {(sourceDb?.properties ?? []).map((prop) => (
                <option key={prop.id} value={prop.id}>
                  {prop.name}
                </option>
              ))}
            </select>
          </label>

          <label className="flex flex-col gap-1 text-neutral-600 dark:text-neutral-400">
            <span>Filter Value</span>
            <input
              type="text"
              value={config.filterValue || ''}
              onChange={(e) => onUpdateConfig({ ...config, filterValue: e.target.value })}
              placeholder="e.g. KotOR or In Review"
              className="px-2 py-1.5 rounded border border-neutral-300 dark:border-neutral-700 bg-white dark:bg-neutral-900 text-neutral-900 dark:text-neutral-100"
            />
          </label>

          <label className="flex flex-col gap-1 text-neutral-600 dark:text-neutral-400">
            <span>Sort By</span>
            <select
              value={config.sortPropId || ''}
              onChange={(e) =>
                onUpdateConfig({
                  ...config,
                  sortPropId: e.target.value || undefined,
                  sortDir: config.sortDir || 'asc',
                })
              }
              className="px-2 py-1.5 rounded border border-neutral-300 dark:border-neutral-700 bg-white dark:bg-neutral-900 text-neutral-900 dark:text-neutral-100"
            >
              <option value="">Manual order</option>
              {(sourceDb?.properties ?? []).map((prop) => (
                <option key={prop.id} value={prop.id}>
                  {prop.name}
                </option>
              ))}
            </select>
          </label>
        </div>
      )}

      {/* Body Views */}
      {!sourceDb ? (
        <div className="p-4 text-xs text-neutral-500 dark:text-neutral-400">
          Selected source database is missing or moved to Trash. Pick another database in Source & Filter.
        </div>
      ) : rows.length === 0 ? (
        <div className="p-5 text-xs text-neutral-500 dark:text-neutral-400 flex items-center justify-between">
          <span>No rows match the active linked filter.</span>
          {!readOnly && (
            <button
              type="button"
              onClick={handleAddLinkedRow}
              className="px-3 py-1.5 rounded-md bg-neutral-900 dark:bg-neutral-100 text-white dark:text-neutral-900 font-medium whitespace-nowrap shrink-0"
            >
              Add Matching Row
            </button>
          )}
        </div>
      ) : config.viewType === 'table' ? (
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="border-b border-neutral-200 dark:border-neutral-800 text-neutral-500 dark:text-neutral-400">
                {sourceDb.properties.map((prop) => (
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
                  className="hover:bg-neutral-50 dark:hover:bg-neutral-800/40 transition-colors"
                >
                  {sourceDb.properties.map((prop) => {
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
                              onUpdateSourceDbProperty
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
                          prop.type === 'number' ? 'text-right tabular-nums font-mono' : ''
                        }`}
                      >
                        <input
                          type={prop.type === 'number' ? 'number' : 'text'}
                          aria-label={`${prop.name} for ${String(
                            titleProp ? row.properties[titleProp.id] ?? row.id : row.id
                          )}`}
                          disabled={readOnly}
                          value={val === null || val === undefined ? '' : String(val)}
                          onChange={(e) =>
                            onUpdateSourceDbRow(
                              sourcePage.id,
                              row.id,
                              prop.id,
                              prop.type === 'number' ? Number(e.target.value || 0) : e.target.value
                            )
                          }
                          className={`w-full bg-transparent text-neutral-900 dark:text-neutral-100 focus:outline-hidden focus:ring-1 focus:ring-blue-500 rounded px-1 py-0.5 ${
                            prop.type === 'number' ? 'text-right tabular-nums' : ''
                          }`}
                        />
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : config.viewType === 'board' ? (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 p-3">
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
                className="rounded-md border border-neutral-200 dark:border-neutral-800 bg-neutral-50/70 dark:bg-neutral-950/40 p-2.5"
              >
                <div className="flex items-center justify-between mb-2 text-xs">
                  <span className="font-medium text-neutral-800 dark:text-neutral-200">
                    {statusLabel}
                  </span>
                  <span className="text-neutral-500 dark:text-neutral-400 tabular-nums">
                    {laneRows.length}
                  </span>
                </div>
                <div className="space-y-1.5">
                  {laneRows.map((row) => (
                    <div
                      key={row.id}
                      className="p-2 rounded border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-900 text-xs"
                    >
                      <div className="font-medium text-neutral-900 dark:text-neutral-100">
                        {String(titleProp ? row.properties[titleProp.id] || 'Untitled' : row.id)}
                      </div>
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
                          className="mt-1.5 w-full px-1.5 py-0.5 rounded border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-800 text-neutral-700 dark:text-neutral-200 text-[11px]"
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
        <ul className="divide-y divide-neutral-200 dark:divide-neutral-800 text-xs">
          {rows.map((row) => (
            <li
              key={row.id}
              className="flex items-center justify-between gap-3 px-4 py-2.5 hover:bg-neutral-50 dark:hover:bg-neutral-800/40"
            >
              <span className="font-medium text-neutral-900 dark:text-neutral-100 truncate">
                {String(titleProp ? row.properties[titleProp.id] || 'Untitled' : row.id)}
              </span>
              <span className="text-neutral-500 dark:text-neutral-400 whitespace-nowrap shrink-0">
                {statusProp ? String(row.properties[statusProp.id] || 'Backlog') : 'Linked row'}
              </span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
};
