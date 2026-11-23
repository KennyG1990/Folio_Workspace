import React, { useMemo, useState } from 'react';
import {
  ArrowUpDown,
  Columns3,
  LayoutGrid,
  List as ListIcon,
  Maximize2,
  Plus,
  Search,
  Table2,
  Trash2,
  X,
} from 'lucide-react';
import type {
  DatabaseProperty,
  DatabaseRow,
  DatabaseViewType,
  NotionDatabase,
  PropertyValue,
} from '../types/notion';
import { getOrderedRows } from '../lib/crdt';

interface DatabaseViewProps {
  database: NotionDatabase;
  onAddRow: (initialProps?: Record<string, PropertyValue>) => string;
  onUpdateRow: (rowId: string, propId: string, value: PropertyValue) => void;
  onDeleteRow: (rowId: string) => void;
  onAddProperty: (prop: Omit<DatabaseProperty, 'id'>) => void;
}

const STATUS_DOT_TEXT: Record<string, string> = {
  Backlog: 'text-[#787774] dark:text-[#9B9A97]',
  'In Progress': 'text-[#2383E2] dark:text-[#529CCA]',
  'In Review': 'text-amber-700 dark:text-amber-400',
  Shipped: 'text-emerald-700 dark:text-emerald-400',
};

export function DatabaseView({
  database,
  onAddRow,
  onUpdateRow,
  onDeleteRow,
  onAddProperty,
}: DatabaseViewProps) {
  const [view, setView] = useState<DatabaseViewType>(database.defaultView || 'table');
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<string>('ALL');
  const [sortBy, setSortBy] = useState<string>('order');
  const [peekRowId, setPeekRowId] = useState<string | null>(null);
  const [showAddCol, setShowAddCol] = useState(false);
  const [newColName, setNewColName] = useState('');
  const [newColType, setNewColType] = useState<DatabaseProperty['type']>('select');
  const [dragRowId, setDragRowId] = useState<string | null>(null);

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

  const peekRow = peekRowId ? database.rows[peekRowId] : null;

  const handleCreateProperty = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newColName.trim()) return;
    onAddProperty({
      name: newColName.trim(),
      type: newColType,
      options: newColType === 'select' || newColType === 'status' ? ['Option A', 'Option B', 'Option C'] : undefined,
      width: 130,
    });
    setNewColName('');
    setShowAddCol(false);
  };

  const renderCellEditor = (row: DatabaseRow, prop: DatabaseProperty) => {
    const val = row.properties[prop.id];

    if (prop.type === 'checkbox') {
      return (
        <input
          type="checkbox"
          aria-label={`${prop.name} for ${String(row.properties[titleProp?.id] ?? row.id)}`}
          checked={Boolean(val)}
          onChange={(e) => onUpdateRow(row.id, prop.id, e.target.checked)}
          className="h-4 w-4 cursor-pointer rounded accent-[#2383E2]"
        />
      );
    }

    if (prop.type === 'status' || prop.type === 'select') {
      const strVal = String(val ?? '');
      const colorCls = STATUS_DOT_TEXT[strVal] ?? 'text-[#37352F] dark:text-[#E6E5E1]';
      return (
        <select
          aria-label={`${prop.name} for ${String(row.properties[titleProp?.id] ?? row.id)}`}
          value={strVal}
          onChange={(e) => onUpdateRow(row.id, prop.id, e.target.value)}
          className={`w-full cursor-pointer bg-transparent text-[13px] font-medium outline-none ${colorCls}`}
        >
          {(prop.options ?? ['Backlog', 'In Progress', 'Shipped']).map((opt) => (
            <option key={opt} value={opt} className="bg-white text-[#37352F] dark:bg-[#252525] dark:text-[#E6E5E1]">
              {opt}
            </option>
          ))}
        </select>
      );
    }

    if (prop.type === 'date') {
      return (
        <input
          type="date"
          aria-label={`${prop.name} for ${String(row.properties[titleProp?.id] ?? row.id)}`}
          value={String(val ?? '')}
          onChange={(e) => onUpdateRow(row.id, prop.id, e.target.value)}
          className="w-full bg-transparent font-mono text-xs tabular-nums text-[#5A5852] outline-none dark:text-[#B4B3AE]"
        />
      );
    }

    if (prop.type === 'number') {
      return (
        <input
          type="number"
          aria-label={`${prop.name} for ${String(row.properties[titleProp?.id] ?? row.id)}`}
          value={typeof val === 'number' ? val : Number(val || 0)}
          onChange={(e) => onUpdateRow(row.id, prop.id, Number(e.target.value))}
          className="w-full bg-transparent text-right font-mono text-[13px] tabular-nums text-[#37352F] outline-none dark:text-[#E6E5E1]"
        />
      );
    }

    return (
      <input
        type="text"
        aria-label={`${prop.name} for ${String(row.properties[titleProp?.id] ?? row.id)}`}
        value={String(val ?? '')}
        onChange={(e) => onUpdateRow(row.id, prop.id, e.target.value)}
        className={`w-full bg-transparent text-[13.5px] outline-none ${
          prop.type === 'title'
            ? 'font-medium text-[#37352F] dark:text-white'
            : 'text-[#5A5852] dark:text-[#B4B3AE]'
        }`}
      />
    );
  };

  return (
    <section aria-label={`${database.title} database`} className="border-t border-black/[0.07] pt-5 dark:border-white/[0.08]">
      {/* Toolbar: View Switcher + Filter/Sort + New Item */}
      <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
        <div
          role="tablist"
          aria-label="Database views"
          className="flex items-center gap-1 rounded-md bg-black/[0.04] p-0.5 dark:bg-white/[0.06]"
        >
          {(
            [
              { id: 'table', label: 'Table', icon: <Table2 className="h-3.5 w-3.5" /> },
              { id: 'board', label: 'Board', icon: <Columns3 className="h-3.5 w-3.5" /> },
              { id: 'list', label: 'List', icon: <ListIcon className="h-3.5 w-3.5" /> },
              { id: 'gallery', label: 'Gallery', icon: <LayoutGrid className="h-3.5 w-3.5" /> },
            ] as const
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={view === tab.id}
              onClick={() => setView(tab.id)}
              className={`flex items-center gap-1.5 rounded px-2.5 py-1 text-xs font-medium whitespace-nowrap transition-colors ${
                view === tab.id
                  ? 'bg-white text-[#37352F] shadow-xs dark:bg-[#2E2E2E] dark:text-white'
                  : 'text-[#787774] hover:text-[#37352F] dark:text-[#9B9A97] dark:hover:text-white'
              }`}
            >
              {tab.icon}
              {tab.label}
            </button>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="relative flex items-center">
            <Search className="pointer-events-none absolute left-2.5 h-3.5 w-3.5 text-[#9B9A97]" />
            <input
              type="search"
              aria-label="Filter database rows"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Filter items..."
              className="h-8 w-40 rounded-md border border-black/[0.09] bg-transparent pl-8 pr-2.5 text-xs text-[#37352F] outline-none focus:border-[#2383E2] dark:border-white/[0.1] dark:text-[#E6E5E1]"
            />
          </div>

          {statusProp?.options && (
            <select
              aria-label="Filter by status"
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
              className="h-8 rounded-md border border-black/[0.09] bg-transparent px-2 text-xs text-[#5A5852] outline-none dark:border-white/[0.1] dark:text-[#B4B3AE]"
            >
              <option value="ALL" className="bg-white dark:bg-[#252525]">All statuses</option>
              {statusProp.options.map((opt) => (
                <option key={opt} value={opt} className="bg-white dark:bg-[#252525]">
                  {opt}
                </option>
              ))}
            </select>
          )}

          <div className="flex items-center gap-1 rounded-md border border-black/[0.09] px-2 dark:border-white/[0.1]">
            <ArrowUpDown className="h-3 w-3 text-[#787774]" />
            <select
              aria-label="Sort database rows"
              value={sortBy}
              onChange={(e) => setSortBy(e.target.value)}
              className="h-8 bg-transparent text-xs text-[#5A5852] outline-none dark:text-[#B4B3AE]"
            >
              <option value="order" className="bg-white dark:bg-[#252525]">Manual order</option>
              {database.properties.map((p) => (
                <option key={p.id} value={p.id} className="bg-white dark:bg-[#252525]">
                  Sort: {p.name}
                </option>
              ))}
            </select>
          </div>

          <button
            type="button"
            onClick={() => {
              const id = onAddRow();
              setPeekRowId(id);
            }}
            className="flex h-8 items-center gap-1 rounded-md bg-[#2383E2] px-3 text-xs font-medium text-white whitespace-nowrap transition-colors hover:bg-[#1A73CC]"
          >
            <Plus className="h-3.5 w-3.5" />
            New
          </button>
        </div>
      </div>

      {/* VIEW 1: TABLE VIEW */}
      {view === 'table' && (
        <div className="overflow-x-auto rounded-lg border border-black/[0.08] dark:border-white/[0.09]">
          <table className="w-full border-collapse text-left">
            <thead>
              <tr className="border-b border-black/[0.08] bg-[#FBFBFA] text-xs font-medium text-[#787774] dark:border-white/[0.08] dark:bg-[#202020] dark:text-[#9B9A97]">
                {database.properties.map((prop) => (
                  <th
                    key={prop.id}
                    className={`border-r border-black/[0.06] px-3 py-2 font-medium whitespace-nowrap last:border-r-0 dark:border-white/[0.07] ${
                      prop.type === 'number' ? 'text-right' : ''
                    }`}
                    style={{ minWidth: `${prop.type === 'title' ? Math.max(prop.width ?? 300, 320) : (prop.width ?? 115)}px` }}
                  >
                    {prop.name}
                  </th>
                ))}
                <th className="w-20 px-2 py-2 text-right">
                  <button
                    type="button"
                    onClick={() => setShowAddCol((v) => !v)}
                    aria-label="Add property column"
                    className="inline-flex items-center gap-0.5 rounded px-1.5 py-0.5 text-xs text-[#787774] hover:bg-black/[0.06] hover:text-[#37352F] dark:hover:bg-white/[0.08] dark:hover:text-white"
                  >
                    <Plus className="h-3.5 w-3.5" />
                  </button>
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-black/[0.06] dark:divide-white/[0.06]">
              {filteredRows.length === 0 ? (
                <tr>
                  <td
                    colSpan={database.properties.length + 1}
                    className="px-4 py-8 text-center text-xs text-[#787774]"
                  >
                    No matching items found. Click &ldquo;New&rdquo; to add a row.
                  </td>
                </tr>
              ) : (
                filteredRows.map((row) => (
                  <tr
                    key={row.id}
                    className="group transition-colors hover:bg-black/[0.02] dark:hover:bg-white/[0.025]"
                  >
                    {database.properties.map((prop) => (
                      <td
                        key={prop.id}
                        className="border-r border-black/[0.05] px-3 py-2 last:border-r-0 dark:border-white/[0.05]"
                      >
                        {renderCellEditor(row, prop)}
                      </td>
                    ))}
                    <td className="px-2 py-2 text-right">
                      <div className="flex items-center justify-end gap-1 opacity-0 transition-opacity group-hover:opacity-100 focus-within:opacity-100">
                        <button
                          type="button"
                          onClick={() => setPeekRowId(row.id)}
                          aria-label={`Open ${String(row.properties[titleProp?.id] ?? 'item')}`}
                          className="rounded p-1 text-[#787774] hover:bg-black/[0.06] hover:text-[#37352F] dark:hover:bg-white/[0.08] dark:hover:text-white"
                        >
                          <Maximize2 className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => onDeleteRow(row.id)}
                          aria-label={`Delete ${String(row.properties[titleProp?.id] ?? 'item')}`}
                          className="rounded p-1 text-[#787774] hover:bg-red-50 hover:text-red-600 dark:hover:bg-red-950/40 dark:hover:text-red-400"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>

          {showAddCol && (
            <form
              onSubmit={handleCreateProperty}
              className="flex flex-wrap items-center gap-2 border-t border-black/[0.07] bg-[#FBFBFA] px-3 py-2 dark:border-white/[0.08] dark:bg-[#202020]"
            >
              <input
                type="text"
                value={newColName}
                onChange={(e) => setNewColName(e.target.value)}
                placeholder="Property name..."
                required
                className="h-7 rounded border border-black/[0.12] bg-white px-2 text-xs text-[#37352F] outline-none dark:border-white/[0.12] dark:bg-[#252525] dark:text-white"
              />
              <select
                value={newColType}
                onChange={(e) => setNewColType(e.target.value as DatabaseProperty['type'])}
                className="h-7 rounded border border-black/[0.12] bg-white px-2 text-xs text-[#37352F] outline-none dark:border-white/[0.12] dark:bg-[#252525] dark:text-white"
              >
                <option value="select">Select</option>
                <option value="person">Text / Person</option>
                <option value="number">Number</option>
                <option value="date">Date</option>
                <option value="checkbox">Checkbox</option>
              </select>
              <button
                type="submit"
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
            <button
              type="button"
              onClick={() => onAddRow()}
              className="flex items-center gap-1 hover:text-[#37352F] dark:hover:text-white"
            >
              <Plus className="h-3.5 w-3.5" /> New row
            </button>
            <span className="tabular-nums">Count {filteredRows.length}</span>
          </div>
        </div>
      )}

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
                onDragOver={(e) => e.preventDefault()}
                onDrop={(e) => {
                  e.preventDefault();
                  if (dragRowId) {
                    onUpdateRow(dragRowId, statusProp.id, group);
                    setDragRowId(null);
                  }
                }}
                className="flex min-h-[260px] flex-col rounded-lg border border-black/[0.07] bg-[#FBFBFA] p-2.5 dark:border-white/[0.08] dark:bg-[#202020]"
              >
                <div className="mb-2.5 flex items-center justify-between px-1">
                  <span className={`text-xs font-semibold ${STATUS_DOT_TEXT[group] ?? ''}`}>
                    {group}
                  </span>
                  <span className="tabular-nums text-xs text-[#787774]">{groupRows.length}</span>
                </div>

                <div className="flex-1 space-y-2">
                  {groupRows.map((row) => (
                    <div
                      key={row.id}
                      draggable
                      onDragStart={() => setDragRowId(row.id)}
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

            {titleProp && (
              <input
                type="text"
                aria-label="Item title"
                value={String(peekRow.properties[titleProp.id] ?? '')}
                onChange={(e) => onUpdateRow(peekRow.id, titleProp.id, e.target.value)}
                className="mb-6 bg-transparent text-2xl font-bold tracking-tight text-[#37352F] outline-none dark:text-white"
              />
            )}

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
