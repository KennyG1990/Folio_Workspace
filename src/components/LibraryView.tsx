import React, { useMemo, useState } from 'react';
import {
  ArrowUpRight,
  Calendar,
  ChevronDown,
  ChevronRight,
  Clock,
  Columns2,
  FileText,
  FolderKanban,
  Lock,
  Plus,
  Search,
  Star,
  Table2,
  User,
  Users,
} from 'lucide-react';
import type { NotionPage } from '../types/notion';
import { buildLibraryRows, type LibraryTabId } from '../lib/notionOverhaul';

interface LibraryViewProps {
  pages: Record<string, NotionPage>;
  authorName: string;
  activeSidePeekPageId: string | null;
  onOpenPageFull: (pageId: string) => void;
  onOpenPageInSidePeek: (pageId: string) => void;
  onCreatePage: (pageType?: 'page' | 'database') => void;
}

const LIBRARY_TABS: Array<{ id: LibraryTabId; label: string; icon: React.ReactNode }> = [
  { id: 'recents', label: 'Recents', icon: <Clock className="h-3.5 w-3.5" /> },
  { id: 'favorites', label: 'Favorites', icon: <Star className="h-3.5 w-3.5" /> },
  { id: 'shared', label: 'Shared', icon: <Users className="h-3.5 w-3.5" /> },
  { id: 'private', label: 'Private', icon: <Lock className="h-3.5 w-3.5" /> },
  { id: 'meetings', label: 'Meeting Notes', icon: <Calendar className="h-3.5 w-3.5" /> },
  { id: 'boards', label: 'Boards & Projects', icon: <FolderKanban className="h-3.5 w-3.5" /> },
];

export function LibraryView({
  pages,
  authorName,
  activeSidePeekPageId,
  onOpenPageFull,
  onOpenPageInSidePeek,
  onCreatePage,
}: LibraryViewProps) {
  const [activeTab, setActiveTab] = useState<LibraryTabId>('recents');
  const [searchQuery, setSearchQuery] = useState('');
  const [searchOpen, setSearchOpen] = useState(false);
  const [expandedRowIds, setExpandedRowIds] = useState<Record<string, boolean>>({});

  const rows = useMemo(
    () => buildLibraryRows(pages, activeTab, searchQuery),
    [activeTab, pages, searchQuery]
  );

  const isSideOpen = Boolean(activeSidePeekPageId);

  return (
    <div
      data-testid="library-view"
      className="flex h-full flex-col overflow-hidden bg-white text-[#37352F] dark:bg-[#191919] dark:text-[#E6E5E1]"
    >
      {/* Library Top Header */}
      <div className="shrink-0 px-6 pt-6 pb-2">
        <div className="flex items-center justify-between gap-4">
          <h1 className="text-[26px] font-bold tracking-tight text-[#37352F] dark:text-[#F1F1EF]">
            Library
          </h1>
          <div className="flex items-center gap-2">
            <button
              type="button"
              data-testid="library-new-board-btn"
              onClick={() => onCreatePage('database')}
              className="inline-flex h-7 items-center gap-1.5 rounded-md border border-black/[0.1] px-2.5 text-[12px] font-medium text-[#5A5852] transition-colors hover:bg-black/[0.04] hover:text-[#37352F] dark:border-white/[0.12] dark:text-[#B4B3AE] dark:hover:bg-white/[0.06] dark:hover:text-white"
            >
              <Table2 className="h-3.5 w-3.5" />
              New board
            </button>
            <button
              type="button"
              data-testid="library-new-page-btn"
              onClick={() => onCreatePage('page')}
              className="inline-flex h-7 items-center gap-1 rounded-md bg-[#2383E2] px-2.5 text-[12px] font-medium text-white transition-colors hover:bg-[#1B70C5]"
            >
              New page
            </button>
          </div>
        </div>

        {/* Filter Tabs + Inline Search */}
        <div className="mt-4 flex flex-wrap items-center justify-between gap-2">
          <div
            role="tablist"
            aria-label="Library categories"
            className="flex flex-wrap items-center gap-1"
          >
            {LIBRARY_TABS.map((tab) => {
              const selected = activeTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  role="tab"
                  data-testid={`library-tab-${tab.id}`}
                  aria-selected={selected}
                  onClick={() => setActiveTab(tab.id)}
                  className={`inline-flex h-7 items-center gap-1.5 rounded-full px-3 text-[12px] font-medium whitespace-nowrap transition-colors ${
                    selected
                      ? 'bg-black/[0.08] text-[#37352F] dark:bg-white/[0.12] dark:text-[#F1F1EF]'
                      : 'text-[#787774] hover:bg-black/[0.04] hover:text-[#37352F] dark:text-[#9B9A97] dark:hover:bg-white/[0.06] dark:hover:text-[#E6E5E1]'
                  }`}
                >
                  {tab.icon}
                  <span>{tab.label}</span>
                </button>
              );
            })}
          </div>

          <div className="flex items-center gap-1.5">
            {searchOpen ? (
              <div className="relative flex items-center">
                <Search className="pointer-events-none absolute left-2 h-3.5 w-3.5 text-[#9B9A97]" />
                <input
                  type="search"
                  autoFocus
                  data-testid="library-search-input"
                  aria-label="Filter library pages"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Type to filter..."
                  className="h-7 w-44 rounded-md border border-black/[0.12] bg-transparent pl-7 pr-2 text-[12px] text-[#37352F] outline-none focus:border-[#2383E2] dark:border-white/[0.14] dark:text-[#E6E5E1]"
                />
              </div>
            ) : (
              <button
                type="button"
                aria-label="Search library"
                onClick={() => setSearchOpen(true)}
                className="flex h-7 w-7 items-center justify-center rounded-md text-[#787774] hover:bg-black/[0.05] hover:text-[#37352F] dark:text-[#9B9A97] dark:hover:bg-white/[0.07] dark:hover:text-white"
              >
                <Search className="h-3.5 w-3.5" />
              </button>
            )}
          </div>
        </div>
      </div>

      {/* High-Density Notion Library Table */}
      <div className="flex-1 overflow-auto px-6 pb-8">
        <table className="w-full border-collapse text-left text-[12.5px]">
          <thead className="sticky top-0 z-10 bg-white dark:bg-[#191919]">
            <tr className="border-b border-black/[0.08] text-[11.5px] font-normal text-[#787774] dark:border-white/[0.08] dark:text-[#8E8D89]">
              <th className="py-2 pr-3 font-normal">
                <span className="inline-flex items-center gap-1.5">
                  <FileText className="h-3.5 w-3.5 opacity-75" />
                  Page name
                </span>
              </th>
              <th className="w-[140px] py-2 px-3 font-normal whitespace-nowrap">
                <span className="inline-flex items-center gap-1.5">
                  <User className="h-3.5 w-3.5 opacity-75" />
                  Created by
                </span>
              </th>
              <th className="w-[210px] py-2 px-3 font-normal whitespace-nowrap">
                <span className="inline-flex items-center gap-1.5">
                  <ArrowUpRight className="h-3.5 w-3.5 opacity-75" />
                  Source
                </span>
              </th>
              <th className="w-[120px] py-2 px-3 font-normal whitespace-nowrap">
                <span className="inline-flex items-center gap-1.5">
                  <Clock className="h-3.5 w-3.5 opacity-75" />
                  Last edited time
                </span>
              </th>
              {!isSideOpen && (
                <th className="w-[125px] py-2 pl-3 font-normal whitespace-nowrap">
                  <span className="inline-flex items-center gap-1.5">
                    <Clock className="h-3.5 w-3.5 opacity-75" />
                    Last visited time
                  </span>
                </th>
              )}
            </tr>
          </thead>
          <tbody className="divide-y divide-black/[0.055] dark:divide-white/[0.055]">
            {rows.length === 0 ? (
              <tr>
                <td
                  colSpan={isSideOpen ? 4 : 5}
                  className="py-10 text-center text-[12.5px] text-[#787774]"
                >
                  No pages match this filter.
                </td>
              </tr>
            ) : (
              rows.map((item) => {
                const { page, sourceLabel, sourceIcon, childIds, editedAgo, visitedAgo } = item;
                const hasChildren = childIds.length > 0;
                const isExpanded = Boolean(expandedRowIds[page.id]);
                const isSelectedSide = activeSidePeekPageId === page.id;
                const isBoard = page.pageType === 'database' || Boolean(page.database);

                return (
                  <React.Fragment key={page.id}>
                    <tr
                      data-testid={`library-row-${page.id}`}
                      className={`group h-[34px] transition-colors ${
                        isSelectedSide
                          ? 'bg-black/[0.055] dark:bg-white/[0.08]'
                          : 'hover:bg-black/[0.03] dark:hover:bg-white/[0.04]'
                      }`}
                    >
                      <td className="max-w-[340px] py-1 pr-3">
                        <div className="flex items-center gap-1">
                          <button
                            type="button"
                            aria-label={
                              hasChildren
                                ? `${isExpanded ? 'Collapse' : 'Expand'} ${page.title}`
                                : `No subpages inside ${page.title}`
                            }
                            disabled={!hasChildren}
                            onClick={() =>
                              setExpandedRowIds((prev) => ({
                                ...prev,
                                [page.id]: !prev[page.id],
                              }))
                            }
                            className={`flex h-5 w-5 shrink-0 items-center justify-center rounded text-[#787774] hover:bg-black/[0.06] dark:text-[#8E8D89] dark:hover:bg-white/[0.08] ${
                              hasChildren ? 'opacity-80' : 'opacity-0 pointer-events-none'
                            }`}
                          >
                            {isExpanded ? (
                              <ChevronDown className="h-3 w-3" />
                            ) : (
                              <ChevronRight className="h-3 w-3" />
                            )}
                          </button>

                          <button
                            type="button"
                            data-testid={`library-open-side-${page.id}`}
                            onClick={() => onOpenPageInSidePeek(page.id)}
                            className="flex min-w-0 flex-1 items-center gap-2 text-left font-medium text-[#37352F] dark:text-[#EAE9E5]"
                          >
                            {isBoard ? (
                              <Table2 className="h-3.5 w-3.5 shrink-0 text-[#787774] dark:text-[#9B9A97]" />
                            ) : (
                              <span className="shrink-0 text-[13.5px] leading-none">{page.icon}</span>
                            )}
                            <span className="truncate">{page.title || 'Untitled'}</span>
                          </button>

                          <div className="hidden shrink-0 items-center gap-1 group-hover:flex">
                            <button
                              type="button"
                              onClick={() => onOpenPageInSidePeek(page.id)}
                              title="Open to side"
                              className="inline-flex h-5 items-center gap-1 rounded border border-black/[0.1] bg-white px-1.5 text-[10.5px] font-medium text-[#5A5852] hover:text-[#37352F] dark:border-white/[0.14] dark:bg-[#262626] dark:text-[#C8C7C3] dark:hover:text-white"
                            >
                              <Columns2 className="h-3 w-3" />
                              Side
                            </button>
                            <button
                              type="button"
                              onClick={() => onOpenPageFull(page.id)}
                              title="Open full page"
                              className="inline-flex h-5 items-center rounded border border-black/[0.1] bg-white px-1.5 text-[10.5px] font-medium text-[#5A5852] hover:text-[#37352F] dark:border-white/[0.14] dark:bg-[#262626] dark:text-[#C8C7C3] dark:hover:text-white"
                            >
                              Full
                            </button>
                          </div>
                        </div>
                      </td>

                      <td className="py-1 px-3 whitespace-nowrap">
                        <span className="inline-flex items-center gap-1.5 text-[#5A5852] dark:text-[#C2C1BD]">
                          <span className="flex h-4 w-4 shrink-0 items-center justify-center rounded-full bg-[#337EA9] text-[9.5px] font-semibold text-white">
                            {(authorName || 'K').slice(0, 1).toUpperCase()}
                          </span>
                          <span className="max-w-[110px] truncate">{authorName || 'Riley Park'}</span>
                        </span>
                      </td>

                      <td className="max-w-[210px] py-1 px-3 whitespace-nowrap">
                        <span className="inline-flex max-w-full items-center gap-1.5 truncate text-[#5A5852] dark:text-[#B4B3AE]">
                          <span className="shrink-0 text-[12px] leading-none">{sourceIcon}</span>
                          <span className="truncate">{sourceLabel}</span>
                        </span>
                      </td>

                      <td className="py-1 px-3 font-mono text-[11.5px] tabular-nums text-[#787774] whitespace-nowrap dark:text-[#9B9A97]">
                        {editedAgo}
                      </td>

                      {!isSideOpen && (
                        <td className="py-1 pl-3 font-mono text-[11.5px] tabular-nums text-[#787774] whitespace-nowrap dark:text-[#9B9A97]">
                          {visitedAgo}
                        </td>
                      )}
                    </tr>

                    {isExpanded &&
                      childIds.map((cid) => {
                        const child = pages[cid];
                        if (!child || child.isTrashed) return null;
                        const childIsBoard =
                          child.pageType === 'database' || Boolean(child.database);
                        return (
                          <tr
                            key={`${page.id}_sub_${cid}`}
                            className="h-[31px] bg-black/[0.015] hover:bg-black/[0.035] dark:bg-white/[0.015] dark:hover:bg-white/[0.045]"
                          >
                            <td className="py-1 pr-3 pl-8">
                              <button
                                type="button"
                                onClick={() => onOpenPageInSidePeek(child.id)}
                                className="flex min-w-0 items-center gap-2 text-left text-[#37352F] dark:text-[#DFDFDC]"
                              >
                                {childIsBoard ? (
                                  <Table2 className="h-3.5 w-3.5 shrink-0 text-[#787774]" />
                                ) : (
                                  <span className="shrink-0 text-[13px]">{child.icon}</span>
                                )}
                                <span className="truncate">{child.title || 'Untitled'}</span>
                              </button>
                            </td>
                            <td className="py-1 px-3 text-[#787774] dark:text-[#9B9A97]">
                              {authorName || 'Riley Park'}
                            </td>
                            <td className="py-1 px-3 text-[#787774] dark:text-[#9B9A97]">
                              <span className="truncate">{page.title}</span>
                            </td>
                            <td className="py-1 px-3 font-mono text-[11.5px] tabular-nums text-[#787774]">
                              —
                            </td>
                            {!isSideOpen && <td className="py-1 pl-3" />}
                          </tr>
                        );
                      })}
                  </React.Fragment>
                );
              })
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
