import React, { useMemo, useState } from 'react';
import { ArrowDownWideNarrow, ArrowDownAZ, Search, Tag, X } from 'lucide-react';
import {
  buildTagCloudItems,
  type TagCloudSortMode,
  type WorkspaceTagStat,
} from '../lib/pageTags';

interface TagCloudProps {
  tagStats: WorkspaceTagStat[];
  selectedTag: string | null;
  onSelectTag: (tag: string | null) => void;
}

const DEFAULT_VISIBLE_LIMIT = 14;

/**
 * Interactive Workspace Tag Cloud for the Sidebar.
 * Displays all unique workspace tags with proportional frequency weighting,
 * tabular usage counts, sort toggle (Count vs A-Z), quick search, and
 * one-click page filtering.
 */
export const TagCloud: React.FC<TagCloudProps> = ({
  tagStats,
  selectedTag,
  onSelectTag,
}) => {
  const [sortMode, setSortMode] = useState<TagCloudSortMode>('count');
  const [showFilterInput, setShowFilterInput] = useState(false);
  const [query, setQuery] = useState('');
  const [expanded, setExpanded] = useState(false);

  const cloudItems = useMemo(
    () => buildTagCloudItems(tagStats, { sort: sortMode, query }),
    [tagStats, sortMode, query]
  );

  if (tagStats.length === 0) return null;

  const hasOverflow = !query && !expanded && cloudItems.length > DEFAULT_VISIBLE_LIMIT;
  const visibleItems = hasOverflow
    ? cloudItems.slice(0, DEFAULT_VISIBLE_LIMIT)
    : cloudItems;

  // Ensure the active selected tag stays visible even when collapsed
  const displayItems =
    selectedTag &&
    !visibleItems.some((item) => item.tag === selectedTag) &&
    cloudItems.some((item) => item.tag === selectedTag)
      ? [
          ...visibleItems,
          cloudItems.find((item) => item.tag === selectedTag)!,
        ]
      : visibleItems;

  const tierClassName = (tier: 1 | 2 | 3, active: boolean) => {
    if (active) {
      return 'bg-[#2383E2] text-white font-medium text-[11.5px] shadow-xs';
    }
    if (tier === 3) {
      return 'bg-black/[0.075] text-[#2F2E2A] font-semibold text-[12px] hover:bg-black/[0.12] dark:bg-white/[0.11] dark:text-white dark:hover:bg-white/[0.16]';
    }
    if (tier === 2) {
      return 'bg-black/[0.055] text-[#45433E] font-medium text-[11.5px] hover:bg-black/[0.095] dark:bg-white/[0.08] dark:text-[#D5D4D0] dark:hover:bg-white/[0.13]';
    }
    return 'bg-black/[0.035] text-[#5A5852] font-normal text-[11px] hover:bg-black/[0.075] hover:text-[#37352F] dark:bg-white/[0.05] dark:text-[#A5A4A0] dark:hover:bg-white/[0.1] dark:hover:text-white';
  };

  return (
    <section
      aria-label="Workspace Tag Cloud"
      data-testid="sidebar-tags-section"
      className="mb-4"
    >
      <div className="flex items-center justify-between px-2.5 pb-1.5">
        <span className="flex items-center gap-1.5 text-[11px] font-semibold text-[#787774] dark:text-[#8E8D89]">
          <Tag className="h-3 w-3" />
          <span>Tag Cloud</span>
          <span className="font-mono text-[10px] font-normal tabular-nums text-[#9B9A97]">
            {tagStats.length}
          </span>
        </span>

        <div className="flex items-center gap-0.5">
          {selectedTag && (
            <button
              type="button"
              data-testid="sidebar-tag-clear"
              onClick={() => onSelectTag(null)}
              className="inline-flex items-center gap-0.5 rounded px-1.5 py-0.5 text-[10.5px] font-medium text-[#2383E2] transition-colors hover:bg-[#2383E2]/10"
            >
              <X className="h-2.5 w-2.5" />
              Clear
            </button>
          )}

          <button
            type="button"
            data-testid="tag-cloud-sort-toggle"
            aria-label={
              sortMode === 'count'
                ? 'Sort tags alphabetically (currently by frequency)'
                : 'Sort tags by frequency (currently alphabetical)'
            }
            title={sortMode === 'count' ? 'Sorted by count · click for A–Z' : 'Sorted A–Z · click for count'}
            onClick={() => setSortMode((prev) => (prev === 'count' ? 'alpha' : 'count'))}
            className="flex h-5 w-5 items-center justify-center rounded text-[#787774] transition-colors hover:bg-black/[0.06] hover:text-[#37352F] dark:text-[#8E8D89] dark:hover:bg-white/[0.08] dark:hover:text-white"
          >
            {sortMode === 'count' ? (
              <ArrowDownWideNarrow className="h-3 w-3" />
            ) : (
              <ArrowDownAZ className="h-3 w-3" />
            )}
          </button>

          {tagStats.length > 5 && (
            <button
              type="button"
              data-testid="tag-cloud-search-toggle"
              aria-label="Filter tags"
              aria-expanded={showFilterInput}
              title="Filter tag cloud"
              onClick={() => {
                setShowFilterInput((prev) => {
                  if (prev) setQuery('');
                  return !prev;
                });
              }}
              className={`flex h-5 w-5 items-center justify-center rounded transition-colors ${
                showFilterInput
                  ? 'bg-[#2383E2]/12 text-[#2383E2]'
                  : 'text-[#787774] hover:bg-black/[0.06] hover:text-[#37352F] dark:text-[#8E8D89] dark:hover:bg-white/[0.08] dark:hover:text-white'
              }`}
            >
              <Search className="h-3 w-3" />
            </button>
          )}
        </div>
      </div>

      {showFilterInput && (
        <div className="mb-1.5 px-2">
          <div className="relative flex items-center">
            <input
              type="text"
              data-testid="tag-cloud-search-input"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Filter tags..."
              aria-label="Filter tags in tag cloud"
              className="w-full rounded-md border border-black/[0.09] bg-white py-1 pl-2 pr-6 text-[11.5px] text-[#37352F] outline-none placeholder:text-[#9B9A97] focus:border-[#2383E2] dark:border-white/[0.1] dark:bg-[#191919] dark:text-[#E6E5E1]"
            />
            {query && (
              <button
                type="button"
                aria-label="Clear tag filter query"
                onClick={() => setQuery('')}
                className="absolute right-1.5 text-[#9B9A97] hover:text-[#37352F] dark:hover:text-white"
              >
                <X className="h-3 w-3" />
              </button>
            )}
          </div>
        </div>
      )}

      <div
        data-testid="sidebar-tag-cloud"
        data-sort-mode={sortMode}
        className="flex flex-wrap items-baseline gap-1 px-2"
      >
        {displayItems.length === 0 ? (
          <p className="px-0.5 py-1 text-[11px] text-[#787774]">
            No tags matching “{query}”.
          </p>
        ) : (
          displayItems.map((item) => {
            const active = selectedTag === item.tag;
            return (
              <button
                key={item.tag}
                type="button"
                data-testid={`sidebar-tag-${item.tag}`}
                data-weight-tier={item.weightTier}
                aria-pressed={active}
                onClick={() => onSelectTag(active ? null : item.tag)}
                className={`inline-flex items-baseline gap-1 rounded px-1.5 py-0.5 leading-snug transition-colors whitespace-nowrap ${tierClassName(
                  item.weightTier,
                  active
                )}`}
              >
                <span className="truncate max-w-[165px]">#{item.tag}</span>
                <span
                  className={`font-mono text-[9.5px] tabular-nums ${
                    active ? 'text-white/85' : 'text-[#8E8D89]'
                  }`}
                >
                  {item.count}
                </span>
              </button>
            );
          })
        )}
      </div>

      {hasOverflow && (
        <div className="mt-1 px-2.5">
          <button
            type="button"
            data-testid="tag-cloud-expand-btn"
            onClick={() => setExpanded(true)}
            className="text-[11px] font-medium text-[#787774] hover:text-[#37352F] dark:hover:text-white"
          >
            +{cloudItems.length - DEFAULT_VISIBLE_LIMIT} more tags
          </button>
        </div>
      )}

      {expanded && !query && cloudItems.length > DEFAULT_VISIBLE_LIMIT && (
        <div className="mt-1 px-2.5">
          <button
            type="button"
            onClick={() => setExpanded(false)}
            className="text-[11px] font-medium text-[#787774] hover:text-[#37352F] dark:hover:text-white"
          >
            Show fewer
          </button>
        </div>
      )}
    </section>
  );
};
