import React, { useMemo, useState } from 'react';
import { Plus, Search } from 'lucide-react';
import type { NotionPage, ObjectTypeId } from '../types/notion';
import {
  OBJECT_TYPE_DEFINITIONS,
  filterPagesByObjectType,
  getObjectTypeDefinition,
} from '../lib/beyondNotion';

interface TypedObjectsViewProps {
  pages: Record<string, NotionPage>;
  onSelectPage: (pageId: string) => void;
  onCreateTypedObject: (objectType: ObjectTypeId, title?: string) => string;
}

export function TypedObjectsView({
  pages,
  onSelectPage,
  onCreateTypedObject,
}: TypedObjectsViewProps) {
  const [selectedType, setSelectedType] = useState<ObjectTypeId | 'all'>('all');
  const [query, setQuery] = useState('');
  const [newTitle, setNewTitle] = useState('');
  const [createType, setCreateType] = useState<ObjectTypeId>('person');

  const countsByType = useMemo(() => {
    const map: Record<string, number> = {
      all: filterPagesByObjectType(pages, 'all').length,
    };
    for (const def of OBJECT_TYPE_DEFINITIONS) {
      map[def.id] = filterPagesByObjectType(pages, def.id).length;
    }
    return map;
  }, [pages]);

  const filtered = useMemo(() => {
    const list = filterPagesByObjectType(pages, selectedType);
    const q = query.trim().toLowerCase();
    if (!q) return list;
    return list.filter((p) => {
      if (p.title.toLowerCase().includes(q)) return true;
      const objVals = Object.values(p.objectProperties ?? {}).join(' ').toLowerCase();
      return objVals.includes(q);
    });
  }, [pages, query, selectedType]);

  const handleCreate = (e: React.FormEvent) => {
    e.preventDefault();
    const targetType = selectedType === 'all' ? createType : selectedType;
    const def = getObjectTypeDefinition(targetType);
    const id = onCreateTypedObject(
      targetType,
      newTitle.trim() || `New ${def?.label || 'Object'}`
    );
    setNewTitle('');
    onSelectPage(id);
  };

  const activeDef = selectedType === 'all' ? null : getObjectTypeDefinition(selectedType);

  return (
    <div
      data-testid="typed-objects-view"
      className="mx-auto max-w-[1120px] px-6 py-8 sm:px-10"
    >
      {/* Header */}
      <div className="flex flex-wrap items-end justify-between gap-4 border-b border-black/[0.07] pb-5 dark:border-white/[0.08]">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-[#37352F] dark:text-[#ECEBE8]">
            Typed Objects &amp; Schemas
          </h1>
          <p className="mt-1 text-sm text-[#787774] dark:text-[#9B9A97]">
            First-class People, Meetings, Projects, Decisions, and Research notes with enforced structured fields—without building separate tables first.
          </p>
        </div>

        <form onSubmit={handleCreate} className="flex flex-wrap items-center gap-2">
          {selectedType === 'all' && (
            <select
              aria-label="Object type to create"
              data-testid="typed-object-create-select"
              value={createType}
              onChange={(e) => setCreateType(e.target.value as ObjectTypeId)}
              className="h-8 rounded-md border border-black/[0.1] bg-white px-2.5 text-xs text-[#37352F] outline-none dark:border-white/[0.12] dark:bg-[#202020] dark:text-[#E6E5E1]"
            >
              {OBJECT_TYPE_DEFINITIONS.map((def) => (
                <option key={def.id} value={def.id} className="bg-white dark:bg-[#222222]">
                  {def.icon} {def.label}
                </option>
              ))}
            </select>
          )}
          <input
            type="text"
            data-testid="typed-object-title-input"
            aria-label="New typed object title"
            value={newTitle}
            onChange={(e) => setNewTitle(e.target.value)}
            placeholder={`Title for new ${activeDef?.label ?? getObjectTypeDefinition(createType)?.label ?? 'Object'}...`}
            className="h-8 w-52 rounded-md border border-black/[0.1] bg-white px-2.5 text-xs text-[#37352F] outline-none focus:border-[#2383E2] dark:border-white/[0.12] dark:bg-[#202020] dark:text-white"
          />
          <button
            type="submit"
            data-testid="typed-object-create-btn"
            className="inline-flex h-8 items-center gap-1.5 rounded-md bg-[#2383E2] px-3 text-xs font-medium text-white whitespace-nowrap transition-colors hover:bg-[#1A73CC]"
          >
            <Plus className="h-3.5 w-3.5" />
            New {activeDef?.label ?? getObjectTypeDefinition(createType)?.label}
          </button>
        </form>
      </div>

      {/* Filter Bar */}
      <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
        <div
          role="tablist"
          aria-label="Filter typed objects"
          className="flex flex-wrap items-center gap-1 rounded-lg bg-black/[0.045] p-1 dark:bg-white/[0.06]"
        >
          <button
            type="button"
            role="tab"
            aria-selected={selectedType === 'all'}
            data-testid="typed-object-tab-all"
            onClick={() => setSelectedType('all')}
            className={`rounded-md px-2.5 py-1 text-xs font-medium whitespace-nowrap transition-colors ${
              selectedType === 'all'
                ? 'bg-white text-[#37352F] shadow-2xs dark:bg-[#2E2E2E] dark:text-white'
                : 'text-[#5A5852] hover:text-[#37352F] dark:text-[#A5A4A0] dark:hover:text-white'
            }`}
          >
            All Objects · <span className="font-mono tabular-nums">{countsByType.all ?? 0}</span>
          </button>

          {OBJECT_TYPE_DEFINITIONS.map((def) => (
            <button
              key={def.id}
              type="button"
              role="tab"
              aria-selected={selectedType === def.id}
              data-testid={`typed-object-tab-${def.id}`}
              onClick={() => setSelectedType(def.id)}
              className={`rounded-md px-2.5 py-1 text-xs font-medium whitespace-nowrap transition-colors ${
                selectedType === def.id
                  ? 'bg-white text-[#37352F] shadow-2xs dark:bg-[#2E2E2E] dark:text-white'
                  : 'text-[#5A5852] hover:text-[#37352F] dark:text-[#A5A4A0] dark:hover:text-white'
              }`}
            >
              {def.icon} {def.pluralLabel} ·{' '}
              <span className="font-mono tabular-nums">{countsByType[def.id] ?? 0}</span>
            </button>
          ))}
        </div>

        <div className="relative flex items-center">
          <Search className="pointer-events-none absolute left-2.5 h-3.5 w-3.5 text-[#9B9A97]" />
          <input
            type="search"
            aria-label="Search typed objects"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Filter by title or schema field..."
            className="h-8 w-56 rounded-md border border-black/[0.1] bg-transparent pl-8 pr-2.5 text-xs text-[#37352F] outline-none focus:border-[#2383E2] dark:border-white/[0.12] dark:text-[#E6E5E1]"
          />
        </div>
      </div>

      {/* Structured Objects Table */}
      <div className="mt-5 overflow-x-auto rounded-lg border border-black/[0.08] bg-white dark:border-white/[0.09] dark:bg-[#1E1E1E]">
        {filtered.length === 0 ? (
          <div className="px-6 py-12 text-center">
            <p className="text-sm font-medium text-[#37352F] dark:text-white">
              No {activeDef ? activeDef.pluralLabel.toLowerCase() : 'typed objects'} match this view
            </p>
            <p className="mt-1 text-xs text-[#787774]">
              Create a new {activeDef?.label ?? 'typed object'} above or assign an Object Type inside any page header.
            </p>
          </div>
        ) : (
          <table className="w-full border-collapse text-left">
            <thead>
              <tr className="border-b border-black/[0.08] bg-[#FBFBFA] text-xs font-medium text-[#787774] dark:border-white/[0.08] dark:bg-[#232323] dark:text-[#9B9A97]">
                <th className="px-4 py-2.5 font-medium">Object</th>
                <th className="px-4 py-2.5 font-medium">Schema Type</th>
                <th className="px-4 py-2.5 font-medium">Structured Properties</th>
                <th className="px-4 py-2.5 text-right font-medium">Updated</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-black/[0.06] dark:divide-white/[0.06]">
              {filtered.map((p) => {
                const def = getObjectTypeDefinition(p.objectType);
                const propEntries = (def?.fields ?? [])
                  .map((field) => ({
                    label: field.label,
                    val: p.objectProperties?.[field.key],
                  }))
                  .filter((e) => e.val !== undefined && e.val !== '');

                return (
                  <tr
                    key={p.id}
                    data-testid={`typed-object-row-${p.id}`}
                    className="transition-colors hover:bg-black/[0.02] dark:hover:bg-white/[0.03]"
                  >
                    <td className="px-4 py-3">
                      <button
                        type="button"
                        onClick={() => onSelectPage(p.id)}
                        className="flex items-center gap-2 text-left text-sm font-semibold text-[#37352F] hover:text-[#2383E2] hover:underline dark:text-white"
                      >
                        <span>{p.icon}</span>
                        <span>{p.title || 'Untitled'}</span>
                      </button>
                    </td>
                    <td className="px-4 py-3 text-xs text-[#5A5852] dark:text-[#B4B3AE]">
                      {def ? `${def.icon} ${def.label}` : p.objectType}
                    </td>
                    <td className="px-4 py-3 text-xs text-[#787774] dark:text-[#9B9A97]">
                      {propEntries.length === 0 ? (
                        <span>—</span>
                      ) : (
                        <div className="flex flex-wrap items-center gap-1.5">
                          {propEntries.map((entry, idx) => (
                            <React.Fragment key={entry.label}>
                              {idx > 0 && <span aria-hidden="true">·</span>}
                              <span>
                                <strong className="font-medium text-[#5A5852] dark:text-[#C4C3BE]">
                                  {entry.label}:
                                </strong>{' '}
                                {String(entry.val)}
                              </span>
                            </React.Fragment>
                          ))}
                        </div>
                      )}
                    </td>
                    <td className="px-4 py-3 text-right font-mono text-xs tabular-nums text-[#787774]">
                      {new Date(p.updatedAt).toISOString().slice(0, 10)}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}
