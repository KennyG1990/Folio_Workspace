import React, { useMemo, useState } from 'react';
import {
  BookMarked,
  BookOpen,
  Bot,
  CalendarDays,
  ChevronDown,
  ChevronRight,
  Copy,
  Database,
  Download,
  FilePlus2,
  FolderKanban,
  GitBranch,
  Home,
  Inbox,
  LayoutTemplate,
  Lock,
  LogIn,
  LogOut,
  MoreHorizontal,
  Network,
  PanelLeftClose,
  Pin,
  PlayCircle,
  Plus,
  RefreshCw,
  RotateCcw,
  Search,
  Settings,
  Shapes,
  Shield,
  ShieldCheck,
  Sliders,
  Star,
  Terminal,
  Trash2,
  Upload,
  Zap,
} from 'lucide-react';
import type { AuthUserProfile, NotionPage, SyncStatus } from '../types/notion';
import type { HonestSyncSummary } from '../lib/activeProjectReadiness';
import { pageToMarkdown } from '../lib/markdown';
import { collectWorkspaceTagStats, filterPagesByTag } from '../lib/pageTags';
import { TagCloud } from './TagCloud';
import { PWAInstallButton } from './PWAInstallBanner';

interface SidebarProps {
  workspaceName: string;
  pages: Record<string, NotionPage>;
  activePageId: string;
  activeView:
    | 'home'
    | 'projects'
    | 'page'
    | 'active-project-readiness'
    | 'daily-notes'
    | 'typed-objects'
    | 'knowledge-graph'
    | 'llm-wiki'
    | 'notebooklm'
    | 'agent-board'
    | 'github-hub'
    | 'enterprise-hub'
    | 'external-databases'
    | 'guide'
    | 'discord-bots'
    | 'api-registry';
  openAgentBlockers: number;
  homeAttentionCount?: number;
  isOpen: boolean;
  syncStatus: SyncStatus;
  pendingCount: number;
  honestSyncSummary?: HonestSyncSummary;
  onRetryPendingAttachments?: () => void;
  onCloseMobile: () => void;
  onToggleCollapse: () => void;
  onSelectHome: () => void;
  onSelectProjects: () => void;
  onOpenInbox: () => void;
  onSelectPage: (id: string) => void;
  onSelectActiveProjectReadiness: () => void;
  onSelectDailyNotes: () => void;
  onSelectTypedObjects: () => void;
  onSelectKnowledgeGraph: () => void;
  onSelectLlmWiki: () => void;
  onSelectNotebookLm: () => void;
  onSelectAgentBoard: () => void;
  onSelectGitHubHub: () => void;
  onSelectEnterpriseHub: () => void;
  onSelectExternalDatabases: () => void;
  onSelectGuide: () => void;
  onSelectDiscordBots: () => void;
  onSelectApiRegistry: () => void;
  onCreatePage: (parentId?: string | null, pageType?: 'page' | 'database') => void;
  onDuplicatePage: (id: string) => void;
  onToggleFavorite: (id: string, isFavorite: boolean) => void;
  onTogglePinProject?: (id: string, isPinnedProject: boolean) => void;
  onTrashPage: (id: string) => void;
  onRestorePage: (id: string) => void;
  onOpenSearch: () => void;
  onOpenQuickCapture: () => void;
  onOpenImport: () => void;
  onOpenTemplates: () => void;
  onOpenOnboarding: () => void;
  onOpenSettings: (tab?: 'mcp' | 'routes' | 'ai' | 'automations' | 'vault') => void;
  authUser?: AuthUserProfile | null;
  onOpenAuth?: () => void;
  onLogout?: () => void;
}

export function Sidebar({
  workspaceName,
  pages,
  activePageId,
  activeView,
  openAgentBlockers,
  homeAttentionCount = 0,
  isOpen,
  syncStatus,
  pendingCount,
  honestSyncSummary,
  onRetryPendingAttachments,
  onCloseMobile,
  onToggleCollapse,
  onSelectHome,
  onSelectProjects,
  onOpenInbox,
  onSelectPage,
  onSelectActiveProjectReadiness,
  onSelectDailyNotes,
  onSelectTypedObjects,
  onSelectKnowledgeGraph,
  onSelectLlmWiki,
  onSelectNotebookLm,
  onSelectAgentBoard,
  onSelectGitHubHub,
  onSelectEnterpriseHub,
  onSelectExternalDatabases,
  onSelectGuide,
  onSelectDiscordBots,
  onSelectApiRegistry,
  onCreatePage,
  onDuplicatePage,
  onToggleFavorite,
  onTogglePinProject,
  onTrashPage,
  onRestorePage,
  onOpenSearch,
  onOpenQuickCapture,
  onOpenImport,
  onOpenTemplates,
  onOpenOnboarding,
  onOpenSettings,
  authUser = null,
  onOpenAuth,
  onLogout,
}: SidebarProps) {
  const [expandedIds, setExpandedIds] = useState<Record<string, boolean>>({
    page_proj_folio_rollout: true,
    page_proj_kotor_switch: true,
    page_welcome: true,
    page_kotor_project_home: true,
  });
  const [sectionOpen, setSectionOpen] = useState<{
    pinned: boolean;
    favorites: boolean;
    workspace: boolean;
    tools: boolean;
  }>(() => {
    if (typeof window === 'undefined') {
      return { pinned: true, favorites: true, workspace: true, tools: false };
    }
    try {
      const raw = localStorage.getItem('folio_sidebar_sections_v1');
      if (raw) {
        const parsed = JSON.parse(raw) as Partial<{
          pinned: boolean;
          favorites: boolean;
          workspace: boolean;
          tools: boolean;
        }>;
        return {
          pinned: parsed.pinned ?? true,
          favorites: parsed.favorites ?? true,
          workspace: parsed.workspace ?? true,
          tools: parsed.tools ?? false,
        };
      }
    } catch {
      // Ignore corrupt localStorage
    }
    return { pinned: true, favorites: true, workspace: true, tools: false };
  });
  const [menuPageId, setMenuPageId] = useState<string | null>(null);
  const [showTrash, setShowTrash] = useState(false);
  const [selectedTag, setSelectedTag] = useState<string | null>(null);

  const toggleSection = (key: 'pinned' | 'favorites' | 'workspace' | 'tools') => {
    setSectionOpen((prev) => {
      const next = { ...prev, [key]: !prev[key] };
      try {
        localStorage.setItem('folio_sidebar_sections_v1', JSON.stringify(next));
      } catch {
        // Ignore
      }
      return next;
    });
  };

  const visiblePages = useMemo(
    () =>
      Object.values(pages)
        .filter((p) => !p.isTrashed)
        .sort((a, b) => (a.order < b.order ? -1 : a.order > b.order ? 1 : a.createdAt - b.createdAt)),
    [pages]
  );

  const tagStats = useMemo(() => collectWorkspaceTagStats(pages), [pages]);

  const tagFilteredPages = useMemo(
    () => (selectedTag ? filterPagesByTag(visiblePages, selectedTag) : []),
    [visiblePages, selectedTag]
  );

  const pinnedProjectPages = useMemo(
    () => visiblePages.filter((p) => Boolean(p.isPinnedProject)),
    [visiblePages]
  );

  const favoritePages = useMemo(
    () => visiblePages.filter((p) => p.isFavorite),
    [visiblePages]
  );

  const trashedPages = useMemo(
    () => Object.values(pages).filter((p) => p.isTrashed),
    [pages]
  );

  const childrenMap = useMemo(() => {
    const map: Record<string, NotionPage[]> = {};
    for (const p of visiblePages) {
      const key = p.parentId && pages[p.parentId] && !pages[p.parentId].isTrashed ? p.parentId : '__root__';
      if (!map[key]) map[key] = [];
      map[key].push(p);
    }
    return map;
  }, [pages, visiblePages]);

  const toggleExpand = (id: string) => {
    setExpandedIds((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  const handleExportMarkdown = (page: NotionPage) => {
    const md = `# ${page.title}\n\n${pageToMarkdown(page)}\n`;
    const blob = new Blob([md], { type: 'text/markdown;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${page.title.toLowerCase().replace(/[^a-z0-9]+/g, '-') || 'page'}.md`;
    a.click();
    URL.revokeObjectURL(url);
    setMenuPageId(null);
  };

  const renderPageNode = (page: NotionPage, depth: number) => {
    const children = childrenMap[page.id] ?? [];
    const hasChildren = children.length > 0;
    const isExpanded = Boolean(expandedIds[page.id]);
    const isActive = activeView === 'page' && activePageId === page.id;

    return (
      <div key={page.id} className="relative">
        <div
          className={`group flex items-center gap-1 rounded-md px-2 py-1 text-[13.5px] transition-colors ${
            isActive
              ? 'bg-black/[0.07] dark:bg-white/[0.09] font-medium text-[#37352F] dark:text-white'
              : 'text-[#5A5852] dark:text-[#A5A4A0] hover:bg-black/[0.045] dark:hover:bg-white/[0.05] hover:text-[#37352F] dark:hover:text-[#E6E5E1]'
          }`}
          style={{ paddingLeft: `${8 + depth * 14}px` }}
        >
          <button
            type="button"
            onClick={() => toggleExpand(page.id)}
            aria-label={isExpanded ? `Collapse ${page.title}` : `Expand ${page.title}`}
            className={`flex h-5 w-5 shrink-0 items-center justify-center rounded hover:bg-black/[0.06] dark:hover:bg-white/[0.08] ${
              hasChildren ? 'opacity-70' : 'opacity-0 group-hover:opacity-40'
            }`}
          >
            {isExpanded ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronRight className="h-3.5 w-3.5" />}
          </button>

          <button
            type="button"
            onClick={() => {
              onSelectPage(page.id);
              onCloseMobile();
            }}
            className="flex min-w-0 flex-1 items-center gap-2 py-0.5 text-left"
          >
            <span className="shrink-0 text-[15px] leading-none">{page.icon}</span>
            <span className="truncate">{page.title || 'Untitled'}</span>
            {page.isReadOnly && (
              <Lock
                aria-label="Read-only page"
                className="h-3 w-3 shrink-0 text-[#9B9A97]"
              />
            )}
          </button>

          <div className="hidden shrink-0 items-center gap-0.5 group-hover:flex focus-within:flex">
            <button
              type="button"
              onClick={() => setMenuPageId(menuPageId === page.id ? null : page.id)}
              aria-label={`Page actions for ${page.title}`}
              className="flex h-6 w-6 items-center justify-center rounded hover:bg-black/[0.08] dark:hover:bg-white/[0.1]"
            >
              <MoreHorizontal className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onClick={() => {
                setExpandedIds((prev) => ({ ...prev, [page.id]: true }));
                onCreatePage(page.id, 'page');
              }}
              aria-label={`Add sub-page inside ${page.title}`}
              className="flex h-6 w-6 items-center justify-center rounded hover:bg-black/[0.08] dark:hover:bg-white/[0.1]"
            >
              <Plus className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>

        {menuPageId === page.id && (
          <div
            role="menu"
            className="absolute right-2 top-8 z-40 w-48 rounded-lg border border-black/[0.09] bg-white p-1 shadow-lg dark:border-white/[0.12] dark:bg-[#252525]"
          >
            {onTogglePinProject && (
              <button
                type="button"
                onClick={() => {
                  onTogglePinProject(page.id, !page.isPinnedProject);
                  setMenuPageId(null);
                }}
                className="flex w-full items-center gap-2 rounded px-2.5 py-1.5 text-left text-xs text-[#37352F] hover:bg-black/[0.05] dark:text-[#E6E5E1] dark:hover:bg-white/[0.07]"
              >
                <Pin className="h-3.5 w-3.5" />
                {page.isPinnedProject ? 'Unpin from Projects' : 'Pin to Projects'}
              </button>
            )}
            <button
              type="button"
              onClick={() => {
                onToggleFavorite(page.id, !page.isFavorite);
                setMenuPageId(null);
              }}
              className="flex w-full items-center gap-2 rounded px-2.5 py-1.5 text-left text-xs text-[#37352F] hover:bg-black/[0.05] dark:text-[#E6E5E1] dark:hover:bg-white/[0.07]"
            >
              <Star className="h-3.5 w-3.5" />
              {page.isFavorite ? 'Remove from Favorites' : 'Add to Favorites'}
            </button>
            <button
              type="button"
              onClick={() => {
                onDuplicatePage(page.id);
                setMenuPageId(null);
              }}
              className="flex w-full items-center gap-2 rounded px-2.5 py-1.5 text-left text-xs text-[#37352F] hover:bg-black/[0.05] dark:text-[#E6E5E1] dark:hover:bg-white/[0.07]"
            >
              <Copy className="h-3.5 w-3.5" />
              Duplicate
            </button>
            <button
              type="button"
              onClick={() => handleExportMarkdown(page)}
              className="flex w-full items-center gap-2 rounded px-2.5 py-1.5 text-left text-xs text-[#37352F] hover:bg-black/[0.05] dark:text-[#E6E5E1] dark:hover:bg-white/[0.07]"
            >
              <Download className="h-3.5 w-3.5" />
              Export Markdown (.md)
            </button>
            <div className="my-1 border-t border-black/[0.07] dark:border-white/[0.08]" />
            <button
              type="button"
              onClick={() => {
                onTrashPage(page.id);
                setMenuPageId(null);
              }}
              className="flex w-full items-center gap-2 rounded px-2.5 py-1.5 text-left text-xs text-red-600 hover:bg-red-50 dark:text-red-400 dark:hover:bg-red-950/40"
            >
              <Trash2 className="h-3.5 w-3.5" />
              Move to Trash
            </button>
          </div>
        )}

        {isExpanded && hasChildren && (
          <div className="mt-0.5 space-y-0.5">
            {children.map((child) => renderPageNode(child, depth + 1))}
          </div>
        )}
      </div>
    );
  };

  const syncSummary = honestSyncSummary
    ? honestSyncSummary.headline
    : syncStatus === 'offline'
      ? `Offline · ${pendingCount} queued`
      : syncStatus === 'syncing'
        ? 'Syncing encrypted CRDT'
        : 'E2EE Vault Synced';

  return (
    <>
      {isOpen && (
        <div
          onClick={onCloseMobile}
          aria-hidden="true"
          className="fixed inset-0 z-30 bg-black/25 lg:hidden"
        />
      )}

      <aside
        aria-label="Workspace navigation"
        className={`fixed inset-y-0 left-0 z-40 flex w-[252px] shrink-0 flex-col border-r border-black/[0.07] bg-[#F7F7F5] transition-transform duration-150 dark:border-white/[0.07] dark:bg-[#202020] lg:static ${
          isOpen ? 'translate-x-0' : '-translate-x-full lg:hidden'
        }`}
      >
        {/* Workspace Header */}
        <div className="flex h-11 items-center justify-between px-3">
          <button
            type="button"
            onClick={() => onOpenSettings('vault')}
            className="flex min-w-0 items-center gap-2 rounded-md px-1.5 py-1 text-left hover:bg-black/[0.05] dark:hover:bg-white/[0.06]"
          >
            <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded bg-[#37352F] text-[11px] font-semibold text-white dark:bg-[#E6E5E1] dark:text-[#191919]">
              F
            </span>
            <span className="truncate text-[13.5px] font-semibold text-[#37352F] dark:text-[#E6E5E1]">
              {workspaceName}
            </span>
          </button>

          <button
            type="button"
            onClick={onToggleCollapse}
            aria-label="Collapse sidebar"
            className="flex h-7 w-7 items-center justify-center rounded-md text-[#787774] hover:bg-black/[0.06] hover:text-[#37352F] dark:text-[#9B9A97] dark:hover:bg-white/[0.08] dark:hover:text-white"
          >
            <PanelLeftClose className="h-4 w-4" />
          </button>
        </div>

        {/* Primary Daily Navigation: Home, Projects, Inbox, Search */}
        <nav aria-label="Primary navigation" className="space-y-0.5 px-2 py-1">
          <button
            type="button"
            data-testid="sidebar-home-btn"
            onClick={() => {
              onSelectHome();
              onCloseMobile();
            }}
            className={`flex w-full items-center justify-between rounded-md px-2.5 py-1.5 text-[13.5px] transition-colors ${
              activeView === 'home'
                ? 'bg-black/[0.08] font-medium text-[#37352F] dark:bg-white/[0.1] dark:text-white'
                : 'text-[#5A5852] hover:bg-black/[0.05] hover:text-[#37352F] dark:text-[#A5A4A0] dark:hover:bg-white/[0.06] dark:hover:text-white'
            }`}
          >
            <span className="flex items-center gap-2.5 whitespace-nowrap">
              <Home className="h-4 w-4 text-[#2383E2]" />
              Home
            </span>
            {homeAttentionCount > 0 && (
              <span className="font-mono text-[11px] font-semibold tabular-nums text-[#2383E2]">
                {homeAttentionCount}
              </span>
            )}
          </button>

          <button
            type="button"
            data-testid="sidebar-projects-btn"
            onClick={() => {
              onSelectProjects();
              onCloseMobile();
            }}
            className={`flex w-full items-center gap-2.5 rounded-md px-2.5 py-1.5 text-[13.5px] whitespace-nowrap transition-colors ${
              activeView === 'projects'
                ? 'bg-black/[0.08] font-medium text-[#37352F] dark:bg-white/[0.1] dark:text-white'
                : 'text-[#5A5852] hover:bg-black/[0.05] hover:text-[#37352F] dark:text-[#A5A4A0] dark:hover:bg-white/[0.06] dark:hover:text-white'
            }`}
          >
            <FolderKanban className="h-4 w-4 text-[#0F7B6C] dark:text-[#4DAB9A]" />
            Projects
          </button>

          <button
            type="button"
            data-testid="sidebar-inbox-btn"
            onClick={() => {
              onOpenInbox();
              onCloseMobile();
            }}
            className="flex w-full items-center gap-2.5 rounded-md px-2.5 py-1.5 text-[13.5px] text-[#5A5852] whitespace-nowrap transition-colors hover:bg-black/[0.05] hover:text-[#37352F] dark:text-[#A5A4A0] dark:hover:bg-white/[0.06] dark:hover:text-white"
          >
            <Inbox className="h-4 w-4 opacity-75" />
            Inbox
          </button>

          <button
            type="button"
            data-testid="sidebar-search-btn"
            onClick={onOpenSearch}
            className="flex w-full items-center justify-between rounded-md px-2.5 py-1.5 text-[13.5px] text-[#5A5852] transition-colors hover:bg-black/[0.05] hover:text-[#37352F] dark:text-[#A5A4A0] dark:hover:bg-white/[0.06] dark:hover:text-white"
          >
            <span className="flex items-center gap-2.5 whitespace-nowrap">
              <Search className="h-4 w-4 opacity-75" />
              Search
            </span>
            <kbd className="font-mono text-[11px] text-[#787774] dark:text-[#8E8D89]">⌘K</kbd>
          </button>

          <button
            type="button"
            data-testid="sidebar-quick-capture-btn"
            onClick={() => {
              onOpenQuickCapture();
              onCloseMobile();
            }}
            className="flex w-full items-center justify-between rounded-md px-2.5 py-1.5 text-[13.5px] text-[#5A5852] transition-colors hover:bg-black/[0.05] hover:text-[#37352F] dark:text-[#A5A4A0] dark:hover:bg-white/[0.06] dark:hover:text-white"
          >
            <span className="flex items-center gap-2.5 whitespace-nowrap">
              <Zap className="h-4 w-4 text-amber-500" />
              Quick Capture
            </span>
            <kbd className="font-mono text-[10.5px] text-[#787774] dark:text-[#8E8D89]">⌘⇧N</kbd>
          </button>
        </nav>

        {/* Secondary Tools & Integrations (Collapsible so Home/Projects/Pages remain front-and-center) */}
        <div className="px-2 pt-1">
          <button
            type="button"
            data-testid="sidebar-tools-toggle-btn"
            onClick={() => toggleSection('tools')}
            aria-expanded={sectionOpen.tools}
            className="flex w-full items-center justify-between rounded-md px-2.5 py-1 text-left text-[11px] font-semibold text-[#787774] hover:bg-black/[0.04] hover:text-[#37352F] dark:text-[#8E8D89] dark:hover:bg-white/[0.05] dark:hover:text-white"
          >
            <span className="flex items-center gap-1 whitespace-nowrap">
              {sectionOpen.tools ? (
                <ChevronDown className="h-3 w-3" />
              ) : (
                <ChevronRight className="h-3 w-3" />
              )}
              Tools &amp; Integrations
            </span>
            {openAgentBlockers > 0 && (
              <span className="font-mono text-[10.5px] font-semibold tabular-nums text-red-600 dark:text-red-400">
                !{openAgentBlockers}
              </span>
            )}
          </button>
        </div>

        {sectionOpen.tools && (
          <nav aria-label="Tools and integrations" className="max-h-56 space-y-0.5 overflow-y-auto px-2 py-1">

          <button
            type="button"
            data-testid="sidebar-daily-notes-btn"
            onClick={() => {
              onSelectDailyNotes();
              onCloseMobile();
            }}
            className={`flex w-full items-center gap-2.5 rounded-md px-2.5 py-1.5 text-[13.5px] transition-colors ${
              activeView === 'daily-notes'
                ? 'bg-black/[0.08] font-medium text-[#37352F] dark:bg-white/[0.1] dark:text-white'
                : 'text-[#5A5852] hover:bg-black/[0.05] hover:text-[#37352F] dark:text-[#A5A4A0] dark:hover:bg-white/[0.06] dark:hover:text-white'
            }`}
          >
            <CalendarDays className="h-4 w-4 text-[#2383E2]" />
            Daily Notes
          </button>

          <button
            type="button"
            data-testid="sidebar-typed-objects-btn"
            onClick={() => {
              onSelectTypedObjects();
              onCloseMobile();
            }}
            className={`flex w-full items-center gap-2.5 rounded-md px-2.5 py-1.5 text-[13.5px] transition-colors ${
              activeView === 'typed-objects'
                ? 'bg-black/[0.08] font-medium text-[#37352F] dark:bg-white/[0.1] dark:text-white'
                : 'text-[#5A5852] hover:bg-black/[0.05] hover:text-[#37352F] dark:text-[#A5A4A0] dark:hover:bg-white/[0.06] dark:hover:text-white'
            }`}
          >
            <Shapes className="h-4 w-4 text-[#0F7B6C] dark:text-[#4DAB9A]" />
            Typed Objects
          </button>

          <button
            type="button"
            data-testid="sidebar-knowledge-graph-btn"
            onClick={() => {
              onSelectKnowledgeGraph();
              onCloseMobile();
            }}
            className={`flex w-full items-center gap-2.5 rounded-md px-2.5 py-1.5 text-[13.5px] transition-colors ${
              activeView === 'knowledge-graph'
                ? 'bg-black/[0.08] font-medium text-[#37352F] dark:bg-white/[0.1] dark:text-white'
                : 'text-[#5A5852] hover:bg-black/[0.05] hover:text-[#37352F] dark:text-[#A5A4A0] dark:hover:bg-white/[0.06] dark:hover:text-white'
            }`}
          >
            <GitBranch className="h-4 w-4 text-[#2383E2]" />
            Knowledge Graph
          </button>

          <button
            type="button"
            data-testid="sidebar-llm-wiki-btn"
            onClick={() => {
              onSelectLlmWiki();
              onCloseMobile();
            }}
            className={`flex w-full items-center gap-2.5 rounded-md px-2.5 py-1.5 text-[13.5px] transition-colors ${
              activeView === 'llm-wiki'
                ? 'bg-black/[0.08] font-medium text-[#37352F] dark:bg-white/[0.1] dark:text-white'
                : 'text-[#5A5852] hover:bg-black/[0.05] hover:text-[#37352F] dark:text-[#A5A4A0] dark:hover:bg-white/[0.06] dark:hover:text-white'
            }`}
          >
            <BookMarked className="h-4 w-4 text-[#0F7B6C] dark:text-[#4DAB9A]" />
            LLM Wiki
          </button>

          <button
            type="button"
            data-testid="sidebar-notebooklm-btn"
            onClick={() => {
              onSelectNotebookLm();
              onCloseMobile();
            }}
            className={`flex w-full items-center gap-2.5 rounded-md px-2.5 py-1.5 text-[13.5px] transition-colors ${
              activeView === 'notebooklm'
                ? 'bg-black/[0.08] font-medium text-[#37352F] dark:bg-white/[0.1] dark:text-white'
                : 'text-[#5A5852] hover:bg-black/[0.05] hover:text-[#37352F] dark:text-[#A5A4A0] dark:hover:bg-white/[0.06] dark:hover:text-white'
            }`}
          >
            <BookOpen className="h-4 w-4 text-[#2383E2]" />
            NotebookLM Library
          </button>

          <button
            type="button"
            data-testid="sidebar-readiness-btn"
            onClick={() => {
              onSelectActiveProjectReadiness();
              onCloseMobile();
            }}
            className={`flex w-full items-center gap-2.5 rounded-md px-2.5 py-1.5 text-[13.5px] transition-colors ${
              activeView === 'active-project-readiness'
                ? 'bg-black/[0.08] font-medium text-[#37352F] dark:bg-white/[0.1] dark:text-white'
                : 'text-[#5A5852] hover:bg-black/[0.05] hover:text-[#37352F] dark:text-[#A5A4A0] dark:hover:bg-white/[0.06] dark:hover:text-white'
            }`}
          >
            <ShieldCheck className="h-4 w-4 text-[#0F7B6C] dark:text-[#4DAB9A]" />
            Active-Project Readiness
          </button>

          <button
            type="button"
            onClick={() => {
              onSelectAgentBoard();
              onCloseMobile();
            }}
            className={`flex w-full items-center justify-between rounded-md px-2.5 py-1.5 text-[13.5px] transition-colors ${
              activeView === 'agent-board'
                ? 'bg-black/[0.08] font-medium text-[#37352F] dark:bg-white/[0.1] dark:text-white'
                : 'text-[#5A5852] hover:bg-black/[0.05] hover:text-[#37352F] dark:text-[#A5A4A0] dark:hover:bg-white/[0.06] dark:hover:text-white'
            }`}
          >
            <span className="flex items-center gap-2.5">
              <Bot className="h-4 w-4 text-[#2383E2]" />
              Agent Handoff Board
            </span>
            {openAgentBlockers > 0 && (
              <span className="font-mono text-[11px] font-semibold tabular-nums text-red-600 dark:text-red-400">
                !{openAgentBlockers}
              </span>
            )}
          </button>

          <button
            type="button"
            data-testid="sidebar-github-hub-btn"
            onClick={() => {
              onSelectGitHubHub();
              onCloseMobile();
            }}
            className={`flex w-full items-center gap-2.5 rounded-md px-2.5 py-1.5 text-[13.5px] transition-colors ${
              activeView === 'github-hub'
                ? 'bg-black/[0.08] font-medium text-[#37352F] dark:bg-white/[0.1] dark:text-white'
                : 'text-[#5A5852] hover:bg-black/[0.05] hover:text-[#37352F] dark:text-[#A5A4A0] dark:hover:bg-white/[0.06] dark:hover:text-white'
            }`}
          >
            <GitBranch className="h-4 w-4 text-[#0F7B6C] dark:text-[#4DAB9A]" />
            GitHub &amp; Actions
          </button>

          <button
            type="button"
            data-testid="sidebar-enterprise-hub-btn"
            onClick={() => {
              onSelectEnterpriseHub();
              onCloseMobile();
            }}
            className={`flex w-full items-center gap-2.5 rounded-md px-2.5 py-1.5 text-[13.5px] transition-colors ${
              activeView === 'enterprise-hub'
                ? 'bg-black/[0.08] font-medium text-[#37352F] dark:bg-white/[0.1] dark:text-white'
                : 'text-[#5A5852] hover:bg-black/[0.05] hover:text-[#37352F] dark:text-[#A5A4A0] dark:hover:bg-white/[0.06] dark:hover:text-white'
            }`}
          >
            <Sliders className="h-4 w-4 text-amber-600 dark:text-amber-400" />
            Automations &amp; Storage
          </button>

          <button
            type="button"
            data-testid="sidebar-ext-db-btn"
            onClick={() => {
              onSelectExternalDatabases();
              onCloseMobile();
            }}
            className={`flex w-full items-center gap-2.5 rounded-md px-2.5 py-1.5 text-[13.5px] transition-colors ${
              activeView === 'external-databases'
                ? 'bg-black/[0.08] font-medium text-[#37352F] dark:bg-white/[0.1] dark:text-white'
                : 'text-[#5A5852] hover:bg-black/[0.05] hover:text-[#37352F] dark:text-[#A5A4A0] dark:hover:bg-white/[0.06] dark:hover:text-white'
            }`}
          >
            <Network className="h-4 w-4 text-[#0F7B6C] dark:text-[#4DAB9A]" />
            External Databases
          </button>

          <button
            type="button"
            data-testid="sidebar-discord-bots-btn"
            onClick={() => {
              onSelectDiscordBots();
              onCloseMobile();
            }}
            className={`flex w-full items-center gap-2.5 rounded-md px-2.5 py-1.5 text-[13.5px] transition-colors ${
              activeView === 'discord-bots'
                ? 'bg-black/[0.08] font-medium text-[#37352F] dark:bg-white/[0.1] dark:text-white'
                : 'text-[#5A5852] hover:bg-black/[0.05] hover:text-[#37352F] dark:text-[#A5A4A0] dark:hover:bg-white/[0.06] dark:hover:text-white'
            }`}
          >
            <Bot className="h-4 w-4 text-[#5865F2]" />
            Discord Bots
          </button>

          <button
            type="button"
            data-testid="sidebar-api-registry-btn"
            onClick={() => {
              onSelectApiRegistry();
              onCloseMobile();
            }}
            className={`flex w-full items-center gap-2.5 rounded-md px-2.5 py-1.5 text-[13.5px] transition-colors ${
              activeView === 'api-registry'
                ? 'bg-black/[0.08] font-medium text-[#37352F] dark:bg-white/[0.1] dark:text-white'
                : 'text-[#5A5852] hover:bg-black/[0.05] hover:text-[#37352F] dark:text-[#A5A4A0] dark:hover:bg-white/[0.06] dark:hover:text-white'
            }`}
          >
            <Terminal className="h-4 w-4 text-[#D9730D]" />
            API &amp; MCP Registry
          </button>

          <button
            type="button"
            data-testid="sidebar-guide-btn"
            onClick={() => {
              onSelectGuide();
              onCloseMobile();
            }}
            className={`flex w-full items-center gap-2.5 rounded-md px-2.5 py-1.5 text-[13.5px] transition-colors ${
              activeView === 'guide'
                ? 'bg-black/[0.08] font-medium text-[#37352F] dark:bg-white/[0.1] dark:text-white'
                : 'text-[#5A5852] hover:bg-black/[0.05] hover:text-[#37352F] dark:text-[#A5A4A0] dark:hover:bg-white/[0.06] dark:hover:text-white'
            }`}
          >
            <BookOpen className="h-4 w-4 text-[#2383E2]" />
            Guide &amp; Handbook
          </button>

          <button
            type="button"
            data-testid="sidebar-import-btn"
            onClick={() => {
              onOpenImport();
              onCloseMobile();
            }}
            className="flex w-full items-center gap-2.5 rounded-md px-2.5 py-1.5 text-[13.5px] text-[#5A5852] transition-colors hover:bg-black/[0.05] hover:text-[#37352F] dark:text-[#A5A4A0] dark:hover:bg-white/[0.06] dark:hover:text-white"
          >
            <Upload className="h-4 w-4 text-[#0F7B6C] dark:text-[#4DAB9A]" />
            Import Notion / Obsidian
          </button>

          <button
            type="button"
            onClick={onOpenTemplates}
            className="flex w-full items-center gap-2.5 rounded-md px-2.5 py-1.5 text-[13.5px] text-[#5A5852] transition-colors hover:bg-black/[0.05] hover:text-[#37352F] dark:text-[#A5A4A0] dark:hover:bg-white/[0.06] dark:hover:text-white"
          >
            <LayoutTemplate className="h-4 w-4 opacity-75" />
            Templates
          </button>

          <button
            type="button"
            onClick={() => onOpenSettings('mcp')}
            className="flex w-full items-center gap-2.5 rounded-md px-2.5 py-1.5 text-[13.5px] text-[#5A5852] transition-colors hover:bg-black/[0.05] hover:text-[#37352F] dark:text-[#A5A4A0] dark:hover:bg-white/[0.06] dark:hover:text-white"
          >
            <Settings className="h-4 w-4 opacity-75" />
            Settings, AI &amp; MCP
          </button>
          </nav>
        )}

        {/* Scrollable Tree */}
        <div className="mt-2 flex-1 overflow-y-auto px-2 pb-4">
          {pinnedProjectPages.length > 0 && (
            <div data-testid="sidebar-pinned-projects-group" className="mb-3">
              <button
                type="button"
                onClick={() => toggleSection('pinned')}
                aria-expanded={sectionOpen.pinned}
                className="flex w-full items-center justify-between px-2.5 pb-1 text-left text-[11px] font-semibold text-[#787774] hover:text-[#37352F] dark:text-[#8E8D89] dark:hover:text-white"
              >
                <span className="flex items-center gap-1">
                  {sectionOpen.pinned ? (
                    <ChevronDown className="h-3 w-3" />
                  ) : (
                    <ChevronRight className="h-3 w-3" />
                  )}
                  Pinned Projects ({pinnedProjectPages.length})
                </span>
              </button>
              {sectionOpen.pinned && (
                <div className="space-y-0.5">
                  {pinnedProjectPages.map((page) => (
                    <button
                      key={`pin_${page.id}`}
                      type="button"
                      data-testid={`sidebar-pinned-project-${page.id}`}
                      onClick={() => {
                        onSelectPage(page.id);
                        onCloseMobile();
                      }}
                      className={`flex w-full items-center gap-2 rounded-md px-2.5 py-1 text-left text-[13.5px] transition-colors ${
                        activeView === 'page' && activePageId === page.id
                          ? 'bg-black/[0.07] font-medium text-[#37352F] dark:bg-white/[0.09] dark:text-white'
                          : 'text-[#5A5852] hover:bg-black/[0.045] dark:text-[#A5A4A0] dark:hover:bg-white/[0.05]'
                      }`}
                    >
                      <span className="shrink-0 text-[15px] leading-none">{page.icon}</span>
                      <span className="truncate">{page.title || 'Untitled'}</span>
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}

          {favoritePages.length > 0 && (
            <div className="mb-3">
              <button
                type="button"
                onClick={() => toggleSection('favorites')}
                aria-expanded={sectionOpen.favorites}
                className="flex w-full items-center justify-between px-2.5 pb-1 text-left text-[11px] font-semibold text-[#787774] hover:text-[#37352F] dark:text-[#8E8D89] dark:hover:text-white"
              >
                <span className="flex items-center gap-1">
                  {sectionOpen.favorites ? (
                    <ChevronDown className="h-3 w-3" />
                  ) : (
                    <ChevronRight className="h-3 w-3" />
                  )}
                  Favorites
                </span>
              </button>
              {sectionOpen.favorites && (
                <div className="space-y-0.5">
                  {favoritePages.map((page) => (
                    <button
                      key={`fav_${page.id}`}
                      type="button"
                      onClick={() => {
                        onSelectPage(page.id);
                        onCloseMobile();
                      }}
                      className={`flex w-full items-center gap-2 rounded-md px-2.5 py-1 text-left text-[13.5px] transition-colors ${
                        activePageId === page.id
                          ? 'bg-black/[0.07] font-medium text-[#37352F] dark:bg-white/[0.09] dark:text-white'
                          : 'text-[#5A5852] hover:bg-black/[0.045] dark:text-[#A5A4A0] dark:hover:bg-white/[0.05]'
                      }`}
                    >
                      <span className="shrink-0 text-[15px] leading-none">{page.icon}</span>
                      <span className="truncate">{page.title || 'Untitled'}</span>
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}

          <TagCloud
            tagStats={tagStats}
            selectedTag={selectedTag}
            onSelectTag={setSelectedTag}
          />

          <div>
            <div className="flex items-center justify-between px-2.5 pb-1">
              <button
                type="button"
                onClick={() => toggleSection('workspace')}
                aria-expanded={sectionOpen.workspace}
                className="flex items-center gap-1 text-left text-[11px] font-semibold text-[#787774] hover:text-[#37352F] dark:text-[#8E8D89] dark:hover:text-white"
              >
                {sectionOpen.workspace ? (
                  <ChevronDown className="h-3 w-3" />
                ) : (
                  <ChevronRight className="h-3 w-3" />
                )}
                <span>
                  {selectedTag ? `Tagged #${selectedTag} (${tagFilteredPages.length})` : 'Private Workspace'}
                </span>
              </button>
              <button
                type="button"
                onClick={() => onCreatePage(null, 'page')}
                aria-label="New root page"
                className="flex h-5 w-5 items-center justify-center rounded text-[#787774] hover:bg-black/[0.06] hover:text-[#37352F] dark:hover:bg-white/[0.08] dark:hover:text-white"
              >
                <Plus className="h-3.5 w-3.5" />
              </button>
            </div>
            {sectionOpen.workspace &&
              (selectedTag ? (
                <div data-testid="sidebar-tag-filtered-list" className="space-y-0.5">
                  {tagFilteredPages.length === 0 ? (
                    <p className="px-2.5 py-2 text-xs text-[#787774]">
                      No pages tagged #{selectedTag}.
                    </p>
                  ) : (
                    tagFilteredPages.map((page) => {
                      const isActive = activeView === 'page' && activePageId === page.id;
                      return (
                        <button
                          key={`tag_${page.id}`}
                          type="button"
                          data-testid={`sidebar-filtered-page-${page.id}`}
                          onClick={() => {
                            onSelectPage(page.id);
                            onCloseMobile();
                          }}
                          className={`flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-[13.5px] transition-colors ${
                            isActive
                              ? 'bg-black/[0.07] font-medium text-[#37352F] dark:bg-white/[0.09] dark:text-white'
                              : 'text-[#5A5852] hover:bg-black/[0.045] dark:text-[#A5A4A0] dark:hover:bg-white/[0.05]'
                          }`}
                        >
                          <span className="shrink-0 text-[15px] leading-none">{page.icon}</span>
                          <span className="min-w-0 flex-1 truncate">{page.title || 'Untitled'}</span>
                          {page.isReadOnly && (
                            <Lock aria-label="Read-only page" className="h-3 w-3 shrink-0 text-[#9B9A97]" />
                          )}
                        </button>
                      );
                    })
                  )}
                </div>
              ) : (
                <div className="space-y-0.5">
                  {(childrenMap.__root__ ?? []).map((page) => renderPageNode(page, 0))}
                </div>
              ))}
          </div>

          <div className="mt-4 space-y-0.5 border-t border-black/[0.06] pt-3 dark:border-white/[0.07]">
            <button
              type="button"
              onClick={() => onCreatePage(null, 'page')}
              className="flex w-full items-center gap-2.5 rounded-md px-2.5 py-1.5 text-[13px] text-[#5A5852] hover:bg-black/[0.05] hover:text-[#37352F] dark:text-[#A5A4A0] dark:hover:bg-white/[0.06] dark:hover:text-white"
            >
              <FilePlus2 className="h-4 w-4 opacity-75" />
              New page
            </button>
            <button
              type="button"
              onClick={() => onCreatePage(null, 'database')}
              className="flex w-full items-center gap-2.5 rounded-md px-2.5 py-1.5 text-[13px] text-[#5A5852] hover:bg-black/[0.05] hover:text-[#37352F] dark:text-[#A5A4A0] dark:hover:bg-white/[0.06] dark:hover:text-white"
            >
              <Database className="h-4 w-4 opacity-75" />
              New database
            </button>
            <button
              type="button"
              onClick={() => setShowTrash((v) => !v)}
              className="flex w-full items-center justify-between rounded-md px-2.5 py-1.5 text-[13px] text-[#5A5852] hover:bg-black/[0.05] hover:text-[#37352F] dark:text-[#A5A4A0] dark:hover:bg-white/[0.06] dark:hover:text-white"
            >
              <span className="flex items-center gap-2.5">
                <Trash2 className="h-4 w-4 opacity-75" />
                Trash
              </span>
              {trashedPages.length > 0 && (
                <span className="tabular-nums text-[11px] text-[#787774]">{trashedPages.length}</span>
              )}
            </button>
          </div>

          {showTrash && (
            <div className="mt-2 rounded-md border border-black/[0.08] bg-white p-2 dark:border-white/[0.1] dark:bg-[#262626]">
              <div className="mb-1.5 text-[11px] font-medium text-[#787774]">
                Trash ({trashedPages.length})
              </div>
              {trashedPages.length === 0 ? (
                <p className="py-1 text-xs text-[#787774]">No trashed pages.</p>
              ) : (
                <div className="space-y-1">
                  {trashedPages.map((p) => (
                    <div
                      key={p.id}
                      className="flex items-center justify-between gap-2 rounded px-1.5 py-1 text-xs hover:bg-black/[0.04] dark:hover:bg-white/[0.06]"
                    >
                      <span className="truncate text-[#37352F] dark:text-[#E6E5E1]">
                        {p.icon} {p.title}
                      </span>
                      <button
                        type="button"
                        onClick={() => onRestorePage(p.id)}
                        aria-label={`Restore ${p.title}`}
                        className="shrink-0 rounded p-1 text-[#787774] hover:bg-black/[0.07] hover:text-[#37352F] dark:hover:text-white"
                      >
                        <RotateCcw className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>

        {/* Quiet Walkthrough, Account & Encryption Status Footer */}
        <div className="space-y-0.5 border-t border-black/[0.07] p-2 dark:border-white/[0.07]">
          {authUser ? (
            <div className="flex items-center justify-between gap-2 rounded-md px-2 py-1.5">
              <div className="flex min-w-0 items-center gap-2">
                <span
                  className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-[10px] font-semibold text-white"
                  style={{ backgroundColor: authUser.avatarColor }}
                >
                  {authUser.displayName.slice(0, 1).toUpperCase()}
                </span>
                <div className="min-w-0">
                  <div className="truncate text-xs font-medium text-[#37352F] dark:text-[#E6E5E1]">
                    {authUser.displayName}
                  </div>
                  <div className="truncate text-[10.5px] text-[#787774]">{authUser.email}</div>
                </div>
              </div>
              {onLogout && (
                <button
                  type="button"
                  data-testid="sidebar-signout-btn"
                  onClick={onLogout}
                  aria-label="Sign out"
                  title="Sign Out"
                  className="rounded p-1 text-[#787774] transition-colors hover:bg-red-50 hover:text-red-600 dark:hover:bg-red-950/40 dark:hover:text-red-400"
                >
                  <LogOut className="h-3.5 w-3.5" />
                </button>
              )}
            </div>
          ) : (
            onOpenAuth && (
              <button
                type="button"
                data-testid="sidebar-signin-btn"
                onClick={() => {
                  onOpenAuth();
                  onCloseMobile();
                }}
                className="flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-xs font-medium text-[#37352F] transition-colors hover:bg-black/[0.05] dark:text-[#E6E5E1] dark:hover:bg-white/[0.06]"
              >
                <LogIn className="h-3.5 w-3.5 shrink-0 text-[#2383E2]" />
                <span className="truncate">Sign In / Create Account</span>
              </button>
            )
          )}
          <PWAInstallButton />
          <button
            type="button"
            data-testid="sidebar-onboarding-btn"
            onClick={() => {
              onOpenOnboarding();
              onCloseMobile();
            }}
            className="flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-xs text-[#5A5852] transition-colors hover:bg-black/[0.05] hover:text-[#37352F] dark:text-[#A5A4A0] dark:hover:bg-white/[0.06] dark:hover:text-[#E6E5E1]"
          >
            <PlayCircle className="h-3.5 w-3.5 shrink-0 text-[#2383E2]" />
            <span className="truncate">Interactive Walkthrough</span>
          </button>
          <div className="flex items-center gap-1">
            <button
              type="button"
              data-testid="sidebar-honest-sync-status"
              onClick={() => onOpenSettings('vault')}
              title={honestSyncSummary?.detail}
              className={`flex min-w-0 flex-1 items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-xs transition-colors hover:bg-black/[0.05] dark:hover:bg-white/[0.06] ${
                honestSyncSummary?.severity === 'error'
                  ? 'font-medium text-red-600 dark:text-red-400'
                  : honestSyncSummary?.severity === 'warning'
                    ? 'font-medium text-amber-700 dark:text-amber-300'
                    : 'text-[#787774] hover:text-[#37352F] dark:text-[#9B9A97] dark:hover:text-[#E6E5E1]'
              }`}
            >
              <Shield className="h-3.5 w-3.5 shrink-0" />
              <span className="truncate">{syncSummary}</span>
            </button>
            {honestSyncSummary?.canRetryAttachments && onRetryPendingAttachments && (
              <button
                type="button"
                data-testid="sidebar-retry-attachments-btn"
                onClick={onRetryPendingAttachments}
                title="Retry pending or failed attachment uploads"
                className="shrink-0 rounded-md border border-amber-600/30 px-2 py-1 text-[11px] font-medium text-amber-700 whitespace-nowrap hover:bg-amber-500/10 dark:text-amber-300"
              >
                <RefreshCw className="mr-1 inline h-3 w-3" />
                Retry
              </button>
            )}
          </div>
        </div>
      </aside>
    </>
  );
}
