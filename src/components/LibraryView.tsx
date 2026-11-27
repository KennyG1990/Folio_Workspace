import React, { useEffect, useMemo, useState } from 'react';
import {
  AlignLeft,
  ArrowUpRight,
  Calendar,
  Check,
  CheckSquare,
  ChevronDown,
  ChevronRight,
  Clock,
  Columns2,
  Copy,
  FileCode2,
  FileText,
  FolderKanban,
  Globe,
  Hash,
  Lock,
  Search,
  SlidersHorizontal,
  Star,
  Table2,
  User,
  Users,
  X,
  Zap,
} from 'lucide-react';
import type { NotionPage } from '../types/notion';
import {
  buildLibraryRows,
  buildSkillLibraryRows,
  type LibraryTabId,
} from '../lib/notionOverhaul';

interface LibraryViewProps {
  pages: Record<string, NotionPage>;
  authorName: string;
  activeSidePeekPageId: string | null;
  initialTab?: LibraryTabId;
  onOpenPageFull: (pageId: string) => void;
  onOpenPageInSidePeek: (pageId: string) => void;
  onCreatePage: (pageType?: 'page' | 'database') => void;
  onCreateSkill?: () => void;
  onToggleSkillEnabled?: (pageId: string, enabled: boolean) => void;
  onOpenWebClipper?: () => void;
}

const LIBRARY_TABS: Array<{ id: LibraryTabId; label: string; icon: React.ReactNode }> = [
  { id: 'recents', label: 'Recents', icon: <Clock className="h-3.5 w-3.5" /> },
  { id: 'favorites', label: 'Favorites', icon: <Star className="h-3.5 w-3.5" /> },
  { id: 'shared', label: 'Shared', icon: <Users className="h-3.5 w-3.5" /> },
  { id: 'private', label: 'Private', icon: <Lock className="h-3.5 w-3.5" /> },
  { id: 'meetings', label: 'AI Meeting Notes', icon: <Calendar className="h-3.5 w-3.5" /> },
  { id: 'skills', label: 'Skills', icon: <FileCode2 className="h-3.5 w-3.5" /> },
  { id: 'boards', label: 'Boards & Projects', icon: <FolderKanban className="h-3.5 w-3.5" /> },
];

export function LibraryView({
  pages,
  authorName,
  activeSidePeekPageId,
  initialTab,
  onOpenPageFull,
  onOpenPageInSidePeek,
  onCreatePage,
  onCreateSkill,
  onToggleSkillEnabled,
  onOpenWebClipper,
}: LibraryViewProps) {
  const [activeTab, setActiveTab] = useState<LibraryTabId>(initialTab ?? 'recents');
  const [skillsFilter, setSkillsFilter] = useState<'enabled' | 'discover'>('enabled');
  const [searchQuery, setSearchQuery] = useState('');
  const [searchOpen, setSearchOpen] = useState(false);
  const [expandedRowIds, setExpandedRowIds] = useState<Record<string, boolean>>({});
  const [agentBannerDismissed, setAgentBannerDismissed] = useState(false);
  const [agentSetupModalOpen, setAgentSetupModalOpen] = useState(false);
  const [copiedPrompt, setCopiedPrompt] = useState(false);

  useEffect(() => {
    if (initialTab) {
      setActiveTab(initialTab);
    }
  }, [initialTab]);

  const rows = useMemo(
    () => buildLibraryRows(pages, activeTab, searchQuery),
    [activeTab, pages, searchQuery]
  );

  const skillRows = useMemo(
    () => buildSkillLibraryRows(pages, skillsFilter, searchQuery),
    [pages, searchQuery, skillsFilter]
  );

  const allEnabledSkills = useMemo(
    () => buildSkillLibraryRows(pages, 'enabled', ''),
    [pages]
  );

  const isSideOpen = Boolean(activeSidePeekPageId);

  const mcpPromptText = useMemo(() => {
    const origin =
      typeof window !== 'undefined' ? window.location.origin : 'http://localhost:3000';
    return `Connect to my Folio MCP endpoint (${origin}/api/mcp). Before planning or editing any project page, read enabled workspace skills (objectType="skill", skillEnabled=true) and submit changes as reviewable before/after proposals.`;
  }, []);

  const handleCopyPrompt = async () => {
    try {
      await navigator.clipboard.writeText(mcpPromptText);
    } catch {
      // ignore clipboard errors in headless environments
    }
    setCopiedPrompt(true);
    window.setTimeout(() => setCopiedPrompt(false), 2000);
  };

  return (
    <div
      data-testid="library-view"
      className="flex h-full flex-col overflow-hidden bg-white text-[#37352F] dark:bg-[#191919] dark:text-[#E6E5E1]"
    >
      {/* Library Top Header */}
      <div className="shrink-0 px-8 pt-7 pb-2">
        <div className="flex items-center justify-between gap-4">
          <h1 className="text-[28px] font-bold tracking-tight text-[#37352F] dark:text-[#F1F1EF]">
            Library
          </h1>
          <div className="flex items-center gap-2">
            {activeTab === 'skills' ? (
              <button
                type="button"
                data-testid="library-new-skill-btn"
                onClick={() => {
                  if (onCreateSkill) onCreateSkill();
                  else onCreatePage('page');
                }}
                className="inline-flex h-7 items-center gap-1.5 rounded-md bg-[#2383E2] px-2.5 text-[12px] font-medium text-white transition-colors hover:bg-[#1B70C5]"
              >
                <span>New skill</span>
                <ChevronDown className="h-3.5 w-3.5 opacity-85" />
              </button>
            ) : (
              <>
                {onOpenWebClipper && (
                  <button
                    type="button"
                    data-testid="library-clip-url-btn"
                    onClick={onOpenWebClipper}
                    className="inline-flex h-7 items-center gap-1.5 rounded-md border border-black/[0.1] px-2.5 text-[12px] font-medium text-[#5A5852] whitespace-nowrap shrink-0 transition-colors hover:bg-black/[0.04] hover:text-[#37352F] dark:border-white/[0.12] dark:text-[#B4B3AE] dark:hover:bg-white/[0.06] dark:hover:text-white"
                  >
                    <Globe className="h-3.5 w-3.5" />
                    <span>Clip URL</span>
                  </button>
                )}
                <button
                  type="button"
                  data-testid="library-new-board-btn"
                  onClick={() => onCreatePage('database')}
                  className="inline-flex h-7 items-center gap-1.5 rounded-md border border-black/[0.1] px-2.5 text-[12px] font-medium text-[#5A5852] whitespace-nowrap shrink-0 transition-colors hover:bg-black/[0.04] hover:text-[#37352F] dark:border-white/[0.12] dark:text-[#B4B3AE] dark:hover:bg-white/[0.06] dark:hover:text-white"
                >
                  <Table2 className="h-3.5 w-3.5" />
                  New board
                </button>
                <button
                  type="button"
                  data-testid="library-new-page-btn"
                  onClick={() => onCreatePage('page')}
                  className="inline-flex h-7 items-center gap-1 rounded-md bg-[#2383E2] px-2.5 text-[12px] font-medium text-white whitespace-nowrap shrink-0 transition-colors hover:bg-[#1B70C5]"
                >
                  New page
                </button>
              </>
            )}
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
                      ? 'bg-black/[0.08] text-[#37352F] dark:bg-white/[0.11] dark:text-[#F1F1EF]'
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

        {/* Skills Sub-bar: Enabled / Discover + Connected Agents Banner */}
        {activeTab === 'skills' && (
          <div className="mt-3 flex flex-wrap items-center justify-between gap-2 pt-1">
            <div className="flex items-center gap-1">
              <button
                type="button"
                data-testid="skills-filter-enabled"
                onClick={() => setSkillsFilter('enabled')}
                className={`h-7 rounded-full px-3 text-[12px] font-medium transition-colors ${
                  skillsFilter === 'enabled'
                    ? 'bg-black/[0.07] text-[#37352F] dark:bg-white/[0.1] dark:text-[#F1F1EF]'
                    : 'text-[#787774] hover:text-[#37352F] dark:text-[#9B9A97] dark:hover:text-white'
                }`}
              >
                Enabled
              </button>
              <button
                type="button"
                data-testid="skills-filter-discover"
                onClick={() => setSkillsFilter('discover')}
                className={`h-7 rounded-full px-3 text-[12px] font-medium transition-colors ${
                  skillsFilter === 'discover'
                    ? 'bg-black/[0.07] text-[#37352F] dark:bg-white/[0.1] dark:text-[#F1F1EF]'
                    : 'text-[#787774] hover:text-[#37352F] dark:text-[#9B9A97] dark:hover:text-white'
                }`}
              >
                Discover
              </button>
            </div>

            {!agentBannerDismissed && (
              <div className="inline-flex items-center gap-2 rounded-full border border-black/[0.08] bg-[#F7F7F5] px-3 py-1 text-[12px] text-[#5A5852] dark:border-white/[0.09] dark:bg-[#232323] dark:text-[#C8C7C3]">
                <Zap className="h-3.5 w-3.5 text-amber-500" />
                <span>Use your skills with connected agents?</span>
                <button
                  type="button"
                  data-testid="skills-setup-agents-btn"
                  onClick={() => setAgentSetupModalOpen(true)}
                  className="font-medium text-[#2383E2] hover:underline dark:text-[#6CB2F7]"
                >
                  Set up
                </button>
                <button
                  type="button"
                  aria-label="Dismiss connected agents banner"
                  onClick={() => setAgentBannerDismissed(true)}
                  className="ml-0.5 rounded p-0.5 text-[#787774] hover:bg-black/[0.06] hover:text-[#37352F] dark:hover:bg-white/[0.08] dark:hover:text-white"
                >
                  <X className="h-3 w-3" />
                </button>
              </div>
            )}
          </div>
        )}
      </div>

      {/* Main Content Table */}
      <div className="flex-1 overflow-auto px-8 pb-8">
        {activeTab === 'skills' ? (
          <table
            data-testid="library-skills-table"
            className="w-full border-collapse text-left text-[12.5px]"
          >
            <thead className="sticky top-0 z-10 bg-white dark:bg-[#191919]">
              <tr className="border-b border-black/[0.08] text-[11.5px] font-normal text-[#787774] dark:border-white/[0.08] dark:text-[#8E8D89]">
                <th className="py-2 pr-3 font-normal">
                  <span className="inline-flex items-center gap-1.5">
                    <span className="font-mono text-[10.5px]">Aa</span>
                    Name
                  </span>
                </th>
                <th className="w-[260px] py-2 px-3 font-normal whitespace-nowrap">
                  <span className="inline-flex items-center gap-1.5">
                    <AlignLeft className="h-3.5 w-3.5 opacity-75" />
                    Description
                  </span>
                </th>
                <th className="w-[180px] py-2 px-3 font-normal whitespace-nowrap">
                  <span className="inline-flex items-center gap-1.5">
                    <Table2 className="h-3.5 w-3.5 opacity-75" />
                    Database
                  </span>
                </th>
                <th className="w-[140px] py-2 px-3 font-normal whitespace-nowrap">
                  <span className="inline-flex items-center gap-1.5">
                    <User className="h-3.5 w-3.5 opacity-75" />
                    Created by
                  </span>
                </th>
                <th className="w-[100px] py-2 px-3 font-normal whitespace-nowrap">
                  <span className="inline-flex items-center gap-1.5">
                    <Hash className="h-3.5 w-3.5 opacity-75" />
                    Uses
                  </span>
                </th>
                <th className="w-[130px] py-2 pl-3 font-normal whitespace-nowrap">
                  <span className="inline-flex items-center gap-1.5">
                    <CheckSquare className="h-3.5 w-3.5 opacity-75" />
                    Enable for me
                  </span>
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-black/[0.055] dark:divide-white/[0.055]">
              {skillRows.length === 0 ? (
                <tr>
                  <td colSpan={6} className="py-10 text-center text-[12.5px] text-[#787774]">
                    {skillsFilter === 'enabled'
                      ? 'No enabled skills match this filter. Switch to Discover or create a new skill.'
                      : 'No skills found.'}
                  </td>
                </tr>
              ) : (
                skillRows.map((item) => (
                  <tr
                    key={item.page.id}
                    data-testid={`skill-row-${item.page.id}`}
                    className="group h-[38px] transition-colors hover:bg-black/[0.03] dark:hover:bg-white/[0.04]"
                  >
                    <td className="max-w-[380px] py-1.5 pr-3">
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          data-testid={`open-skill-${item.page.id}`}
                          onClick={() => onOpenPageFull(item.page.id)}
                          className="flex min-w-0 flex-1 items-center gap-2 text-left font-medium text-[#37352F] dark:text-[#EAE9E5]"
                        >
                          <span className="shrink-0 text-[14px] leading-none">
                            {item.page.icon || '📋'}
                          </span>
                          <span className="truncate">{item.page.title || 'Untitled skill'}</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => onOpenPageInSidePeek(item.page.id)}
                          className="hidden h-5 shrink-0 items-center gap-1 rounded border border-black/[0.1] bg-white px-1.5 text-[10.5px] font-medium text-[#5A5852] hover:text-[#37352F] group-hover:inline-flex dark:border-white/[0.14] dark:bg-[#262626] dark:text-[#C8C7C3]"
                        >
                          <Columns2 className="h-3 w-3" />
                          Side
                        </button>
                      </div>
                    </td>

                    <td className="max-w-[260px] py-1.5 px-3 text-[12px] text-[#787774] dark:text-[#9B9A97]">
                      <span className="block truncate">{item.description || ''}</span>
                    </td>

                    <td className="max-w-[180px] py-1.5 px-3 text-[12px] text-[#5A5852] dark:text-[#B4B3AE]">
                      <span className="inline-flex max-w-full items-center gap-1.5 truncate">
                        <span className="text-[12px]">{item.databaseIcon}</span>
                        <span className="truncate">{item.databaseLabel}</span>
                      </span>
                    </td>

                    <td className="py-1.5 px-3 whitespace-nowrap">
                      <span className="inline-flex items-center gap-1.5 text-[#5A5852] dark:text-[#C2C1BD]">
                        <span className="flex h-4 w-4 shrink-0 items-center justify-center rounded-full bg-[#337EA9] text-[9.5px] font-semibold text-white">
                          {(authorName || 'W').slice(0, 1).toUpperCase()}
                        </span>
                        <span className="max-w-[110px] truncate">{authorName || 'Workspace Owner'}</span>
                      </span>
                    </td>

                    <td className="py-1.5 px-3 font-mono text-[12px] tabular-nums text-[#37352F] whitespace-nowrap dark:text-[#EAE9E5]">
                      {item.uses} {item.uses === 1 ? 'use' : 'uses'}
                    </td>

                    <td className="py-1.5 pl-3 whitespace-nowrap">
                      <div className="flex items-center gap-2.5">
                        <button
                          type="button"
                          role="switch"
                          aria-checked={item.enabled}
                          aria-label={`Enable ${item.page.title} for me`}
                          data-testid={`skill-toggle-${item.page.id}`}
                          onClick={() =>
                            onToggleSkillEnabled?.(item.page.id, !item.enabled)
                          }
                          className={`relative inline-flex h-[18px] w-[32px] shrink-0 items-center rounded-full transition-colors ${
                            item.enabled
                              ? 'bg-[#2383E2]'
                              : 'bg-black/[0.18] dark:bg-white/[0.2]'
                          }`}
                        >
                          <span
                            className={`inline-block h-3.5 w-3.5 rounded-full bg-white shadow transition-transform ${
                              item.enabled ? 'translate-x-[15px]' : 'translate-x-[2px]'
                            }`}
                          />
                        </button>
                        <button
                          type="button"
                          aria-label={`Configure ${item.page.title}`}
                          onClick={() => onOpenPageFull(item.page.id)}
                          className="rounded p-1 text-[#787774] hover:bg-black/[0.05] hover:text-[#37352F] dark:text-[#9B9A97] dark:hover:bg-white/[0.08] dark:hover:text-white"
                        >
                          <SlidersHorizontal className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        ) : (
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
                              {(authorName || 'W').slice(0, 1).toUpperCase()}
                            </span>
                            <span className="max-w-[110px] truncate">{authorName || 'Workspace Owner'}</span>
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
                                {authorName || 'Workspace Owner'}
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
        )}
      </div>

      {/* Connected Agents MCP Setup Modal */}
      {agentSetupModalOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Connect skills to your agents"
          data-testid="connected-agents-mcp-modal"
          className="fixed inset-0 z-[95] flex items-center justify-center bg-black/45 p-4"
          onClick={() => setAgentSetupModalOpen(false)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="grid w-full max-w-[740px] grid-cols-1 overflow-hidden rounded-xl border border-black/[0.1] bg-white shadow-2xl md:grid-cols-12 dark:border-white/[0.12] dark:bg-[#202020]"
          >
            {/* Left Setup Column */}
            <div className="space-y-5 p-6 md:col-span-7">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <h2 className="text-[20px] font-bold tracking-tight text-[#37352F] dark:text-[#F1F1EF]">
                    Install once, use everywhere.
                  </h2>
                  <p className="mt-1 text-[12.5px] leading-relaxed text-[#787774] dark:text-[#9B9A97]">
                    Give Codex, Claude Code, or any MCP agent live read access to your enabled Folio skills so every run follows your latest standard.
                  </p>
                </div>
              </div>

              <div className="space-y-2">
                <div className="text-[12.5px] font-semibold text-[#37352F] dark:text-[#EAE9E5]">
                  1. Copy this setup prompt
                </div>
                <div className="rounded-lg border border-black/[0.1] bg-[#F7F7F5] p-3 dark:border-white/[0.1] dark:bg-[#191919]">
                  <p className="font-mono text-[11.5px] leading-relaxed text-[#37352F] dark:text-[#D9D8D4]">
                    {mcpPromptText}
                  </p>
                  <div className="mt-2.5 flex justify-end">
                    <button
                      type="button"
                      data-testid="copy-mcp-skill-prompt-btn"
                      onClick={handleCopyPrompt}
                      className="inline-flex h-7 items-center gap-1.5 rounded-md bg-[#2383E2] px-3 text-[12px] font-medium text-white transition-colors hover:bg-[#1B70C5]"
                    >
                      {copiedPrompt ? (
                        <>
                          <Check className="h-3.5 w-3.5" />
                          <span>Copied</span>
                        </>
                      ) : (
                        <>
                          <Copy className="h-3.5 w-3.5" />
                          <span>Copy</span>
                        </>
                      )}
                    </button>
                  </div>
                </div>
              </div>

              <div className="space-y-1">
                <div className="text-[12.5px] font-semibold text-[#37352F] dark:text-[#EAE9E5]">
                  2. Paste the prompt to your agent
                </div>
                <p className="text-[12px] leading-relaxed text-[#787774] dark:text-[#9B9A97]">
                  Toggling <span className="font-medium text-[#37352F] dark:text-[#EAE9E5]">Enable for me</span> immediately updates what connected agents load on their next turn—no manual markdown exports.
                </p>
              </div>

              <div className="flex justify-end pt-1">
                <button
                  type="button"
                  onClick={() => setAgentSetupModalOpen(false)}
                  className="h-7 rounded-md border border-black/[0.1] px-3 text-[12px] font-medium text-[#5A5852] hover:bg-black/[0.04] dark:border-white/[0.12] dark:text-[#C8C7C3] dark:hover:bg-white/[0.06]"
                >
                  Done
                </button>
              </div>
            </div>

            {/* Right Visual Preview Column */}
            <div className="flex flex-col justify-between border-t border-black/[0.07] bg-[#F7F7F5] p-5 md:col-span-5 md:border-t-0 md:border-l dark:border-white/[0.08] dark:bg-[#191919]">
              <div>
                <div className="mb-3 flex items-center justify-between">
                  <span className="text-[11.5px] font-semibold text-[#787774] dark:text-[#9B9A97]">
                    Enabled workspace skills
                  </span>
                  <button
                    type="button"
                    aria-label="Close modal"
                    onClick={() => setAgentSetupModalOpen(false)}
                    className="rounded p-1 text-[#787774] hover:bg-black/[0.06] dark:hover:bg-white/[0.08]"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                </div>

                <div className="space-y-2">
                  {allEnabledSkills.map((sk) => (
                    <div
                      key={sk.page.id}
                      className="rounded-lg border border-black/[0.08] bg-white p-2.5 dark:border-white/[0.08] dark:bg-[#232323]"
                    >
                      <div className="flex items-center gap-2 text-[12px] font-medium text-[#37352F] dark:text-[#EAE9E5]">
                        <span>{sk.page.icon || '⚡'}</span>
                        <span className="truncate">{sk.page.title}</span>
                      </div>
                      <div className="mt-1 flex items-center justify-between text-[11px] tabular-nums text-[#787774] dark:text-[#9B9A97]">
                        <span>MCP exposed</span>
                        <span>{sk.uses} uses</span>
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              <div className="mt-4 text-[11px] text-[#787774] dark:text-[#8E8D89]">
                Endpoint: <span className="font-mono">/api/mcp</span>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
