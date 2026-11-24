import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  BookMarked,
  BookOpen,
  Bot,
  Calendar,
  CalendarDays,
  CheckSquare,
  ChevronDown,
  ChevronRight,
  Columns2,
  Copy,
  Database,
  Download,
  FileCode2,
  FileText,
  FolderKanban,
  GitBranch,
  HelpCircle,
  Home,
  Inbox,
  LayoutGrid,
  LayoutTemplate,
  Library,
  Lock,
  LogIn,
  LogOut,
  MessageCircle,
  MessageSquarePlus,
  Mic,
  MoreHorizontal,
  Network,
  PanelLeftClose,
  Pin,
  PlayCircle,
  Plus,
  RefreshCw,
  RotateCcw,
  Settings,
  Shapes,
  Shield,
  ShieldCheck,
  Sliders,
  SlidersHorizontal,
  SquarePen,
  Star,
  Table2,
  Terminal,
  Trash2,
  Upload,
} from 'lucide-react';
import type { AppViewId, AuthUserProfile, NotionPage, SyncStatus } from '../types/notion';
import type { HonestSyncSummary } from '../lib/activeProjectReadiness';
import { pageToMarkdown } from '../lib/markdown';
import {
  clampSidebarWidth,
  formatCompactSidebarEvents,
  type SidebarCalendarEvent,
} from '../lib/notionOverhaul';
import {
  clearCachedWorkspaceAccessToken,
  signInWithGoogleWorkspace,
  subscribeGoogleWorkspaceAuth,
} from '../lib/googleDriveAuth';
import {
  fetchUpcomingGoogleCalendarEvents,
  GoogleCalendarAuthError,
} from '../lib/googleCalendar';
import { GoogleSignInButton } from './GoogleSignInButton';
import { PWAInstallButton } from './PWAInstallBanner';

interface SidebarProps {
  workspaceName: string;
  pages: Record<string, NotionPage>;
  activePageId: string;
  activeSidePeekPageId?: string | null;
  activeView: AppViewId;
  width: number;
  onResizeWidth: (nextWidth: number) => void;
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
  onSelectLibrary: () => void;
  onSelectSkills?: () => void;
  onSelectMeetings: () => void;
  onOpenInbox: () => void;
  onSelectPage: (id: string) => void;
  onOpenPageInSidePeek?: (id: string) => void;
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

interface SidebarSectionVisibility {
  upcomingEvents: boolean;
  recents: boolean;
  favorites: boolean;
  shared: boolean;
  privatePages: boolean;
}

const SIDEBAR_SECTIONS_STORAGE_KEY = 'folio_sidebar_sections_v1';

function loadSectionVisibility(): SidebarSectionVisibility {
  try {
    const raw = localStorage.getItem(SIDEBAR_SECTIONS_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<SidebarSectionVisibility>;
      return {
        upcomingEvents: parsed.upcomingEvents !== false,
        recents: parsed.recents !== false,
        favorites: parsed.favorites !== false,
        shared: parsed.shared !== false,
        privatePages: parsed.privatePages !== false,
      };
    }
  } catch {
    // ignore storage errors
  }
  return {
    upcomingEvents: true,
    recents: true,
    favorites: true,
    shared: true,
    privatePages: true,
  };
}

export function Sidebar({
  workspaceName,
  pages,
  activePageId,
  activeSidePeekPageId = null,
  activeView,
  width,
  onResizeWidth,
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
  onSelectLibrary,
  onSelectSkills,
  onSelectMeetings,
  onOpenInbox,
  onSelectPage,
  onOpenPageInSidePeek,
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
    page_proj_folio_rollout: false,
    page_proj_kotor_switch: false,
  });
  const [moreOpen, setMoreOpen] = useState(false);
  const [moreAnchorRect, setMoreAnchorRect] = useState<{ left: number; bottom: number } | null>(
    null
  );
  const [hubsOpen, setHubsOpen] = useState(false);
  const [customizeOpen, setCustomizeOpen] = useState(false);
  const [spaceMenuOpen, setSpaceMenuOpen] = useState(false);
  const [sectionVis, setSectionVis] = useState<SidebarSectionVisibility>(() =>
    loadSectionVisibility()
  );
  const [menuPageId, setMenuPageId] = useState<string | null>(null);
  const [showTrash, setShowTrash] = useState(false);
  const [isDraggingResize, setIsDraggingResize] = useState(false);

  // Google Calendar live upcoming events state
  const [calNeedsAuth, setCalNeedsAuth] = useState(true);
  const [calToken, setCalToken] = useState<string | null>(null);
  const [calSigningIn, setCalSigningIn] = useState(false);
  const [calendarEvents, setCalendarEvents] = useState<SidebarCalendarEvent[]>([]);

  const asideRef = useRef<HTMLElement | null>(null);
  const moreFlyoutRef = useRef<HTMLDivElement | null>(null);
  const hubsFlyoutRef = useRef<HTMLDivElement | null>(null);
  const customizeFlyoutRef = useRef<HTMLDivElement | null>(null);
  const spaceMenuRef = useRef<HTMLDivElement | null>(null);
  const dragStartRef = useRef<{ startX: number; startWidth: number; moved: boolean } | null>(null);

  useEffect(() => {
    try {
      localStorage.setItem(SIDEBAR_SECTIONS_STORAGE_KEY, JSON.stringify(sectionVis));
    } catch {
      // ignore storage errors
    }
  }, [sectionVis]);

  useEffect(() => {
    if (!moreOpen && !hubsOpen && !customizeOpen && !spaceMenuOpen) return;
    const onPointerDown = (e: MouseEvent) => {
      const target = e.target as Node;
      if (moreFlyoutRef.current?.contains(target)) return;
      if (hubsFlyoutRef.current?.contains(target)) return;
      if (customizeFlyoutRef.current?.contains(target)) return;
      if (spaceMenuRef.current?.contains(target)) return;
      setMoreOpen(false);
      setHubsOpen(false);
      setCustomizeOpen(false);
      setSpaceMenuOpen(false);
    };
    window.addEventListener('mousedown', onPointerDown);
    return () => window.removeEventListener('mousedown', onPointerDown);
  }, [moreOpen, hubsOpen, customizeOpen, spaceMenuOpen]);

  useEffect(() => {
    return subscribeGoogleWorkspaceAuth((state) => {
      setCalNeedsAuth(state.needsAuth);
      setCalToken(state.accessToken);
    });
  }, []);

  const loadSidebarCalendar = useCallback(async (token: string) => {
    try {
      const list = await fetchUpcomingGoogleCalendarEvents(token, {
        maxResults: 6,
        daysAhead: 14,
      });
      setCalendarEvents(list);
    } catch (err) {
      if (err instanceof GoogleCalendarAuthError) {
        clearCachedWorkspaceAccessToken();
        setCalNeedsAuth(true);
      }
    }
  }, []);

  useEffect(() => {
    if (calToken && !calNeedsAuth) {
      void loadSidebarCalendar(calToken);
    }
  }, [calToken, calNeedsAuth, loadSidebarCalendar]);

  const handleSidebarGoogleSignIn = async () => {
    setCalSigningIn(true);
    try {
      const res = await signInWithGoogleWorkspace();
      if (res) {
        setCalToken(res.accessToken);
        setCalNeedsAuth(false);
        await loadSidebarCalendar(res.accessToken);
      }
    } catch {
      // User closed popup or declined
    } finally {
      setCalSigningIn(false);
    }
  };

  // Right-edge drag-to-resize OR click-to-collapse handler
  const handleResizeMouseDown = (e: React.MouseEvent) => {
    e.preventDefault();
    dragStartRef.current = {
      startX: e.clientX,
      startWidth: width,
      moved: false,
    };
    setIsDraggingResize(true);

    const onMouseMove = (ev: MouseEvent) => {
      if (!dragStartRef.current) return;
      const dx = ev.clientX - dragStartRef.current.startX;
      if (Math.abs(dx) > 3) {
        dragStartRef.current.moved = true;
      }
      if (dragStartRef.current.moved) {
        onResizeWidth(clampSidebarWidth(dragStartRef.current.startWidth + dx));
      }
    };

    const onMouseUp = () => {
      const wasMoved = dragStartRef.current?.moved ?? false;
      dragStartRef.current = null;
      setIsDraggingResize(false);
      window.removeEventListener('mousemove', onMouseMove);
      window.removeEventListener('mouseup', onMouseUp);
      if (!wasMoved) {
        onToggleCollapse();
      }
    };

    window.addEventListener('mousemove', onMouseMove);
    window.addEventListener('mouseup', onMouseUp);
  };

  const allNonTrashedPages = useMemo(
    () =>
      Object.values(pages)
        .filter((p) => !p.isTrashed)
        .sort((a, b) =>
          a.order < b.order ? -1 : a.order > b.order ? 1 : a.createdAt - b.createdAt
        ),
    [pages]
  );

  const visiblePages = useMemo(
    () => allNonTrashedPages.filter((p) => !p.isDatabaseRowPage),
    [allNonTrashedPages]
  );

  const recentPages = useMemo(
    () =>
      [...visiblePages]
        .sort((a, b) => (b.lastVisitedAt ?? b.updatedAt) - (a.lastVisitedAt ?? a.updatedAt))
        .slice(0, 8),
    [visiblePages]
  );

  const favoritePages = useMemo(
    () => allNonTrashedPages.filter((p) => p.isFavorite),
    [allNonTrashedPages]
  );

  const sharedPages = useMemo(
    () => visiblePages.filter((p) => p.mcpExposed).slice(0, 4),
    [visiblePages]
  );

  const trashedPages = useMemo(
    () => Object.values(pages).filter((p) => p.isTrashed),
    [pages]
  );

  const childrenMap = useMemo(() => {
    const map: Record<string, NotionPage[]> = {};
    for (const p of visiblePages) {
      const key =
        p.parentId && pages[p.parentId] && !pages[p.parentId].isTrashed
          ? p.parentId
          : '__root__';
      if (!map[key]) map[key] = [];
      map[key].push(p);
    }
    return map;
  }, [pages, visiblePages]);

  const formattedGoogleEvents = useMemo(
    () => formatCompactSidebarEvents(calendarEvents).slice(0, 6),
    [calendarEvents]
  );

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

  const handleActivateSidebarPage = (page: NotionPage) => {
    const isBoard = page.pageType === 'database' || Boolean(page.database);
    const isMobile = typeof window !== 'undefined' && window.innerWidth < 1024;
    if (isBoard && onOpenPageInSidePeek && !isMobile) {
      onOpenPageInSidePeek(page.id);
      return;
    }
    onSelectPage(page.id);
    onCloseMobile();
  };

  const openMoreFlyout = () => {
    const rect = asideRef.current?.getBoundingClientRect();
    setMoreAnchorRect({
      left: rect ? Math.max(12, rect.right - 20) : 244,
      bottom: 44,
    });
    setMoreOpen((v) => !v);
    setHubsOpen(false);
    setCustomizeOpen(false);
    setSpaceMenuOpen(false);
  };

  const renderPageIcon = (page: NotionPage) => {
    if (page.pageType === 'database' || page.database) {
      return <Table2 className="h-3.5 w-3.5 shrink-0 text-[#787774] dark:text-[#9B9A97]" />;
    }
    if (page.icon) {
      return <span className="shrink-0 text-[13.5px] leading-none">{page.icon}</span>;
    }
    return <FileText className="h-3.5 w-3.5 shrink-0 text-[#787774]" />;
  };

  const renderPageNode = (page: NotionPage, depth: number) => {
    const children = childrenMap[page.id] ?? [];
    const hasChildren = children.length > 0;
    const isExpanded = Boolean(expandedIds[page.id]);
    const isActive =
      (activeView === 'page' && activePageId === page.id) ||
      activeSidePeekPageId === page.id;

    return (
      <div key={page.id} className="relative">
        <div
          className={`group flex h-[27px] items-center gap-1 rounded-[5px] pr-1.5 text-[12.5px] transition-colors ${
            isActive
              ? 'bg-black/[0.065] font-medium text-[#37352F] dark:bg-white/[0.09] dark:text-[#F1F1EF]'
              : 'text-[#5A5852] hover:bg-black/[0.04] hover:text-[#37352F] dark:text-[#A8A7A2] dark:hover:bg-white/[0.05] dark:hover:text-[#E6E5E1]'
          }`}
          style={{ paddingLeft: `${6 + depth * 12}px` }}
        >
          <button
            type="button"
            onClick={() => toggleExpand(page.id)}
            aria-label={isExpanded ? `Collapse ${page.title}` : `Expand ${page.title}`}
            className={`flex h-4 w-4 shrink-0 items-center justify-center rounded hover:bg-black/[0.06] dark:hover:bg-white/[0.08] ${
              hasChildren ? 'opacity-65' : 'opacity-0 group-hover:opacity-35'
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
            onClick={() => handleActivateSidebarPage(page)}
            className="flex min-w-0 flex-1 items-center gap-1.5 text-left"
          >
            {renderPageIcon(page)}
            <span className="truncate">{page.title || 'Untitled'}</span>
            {page.isReadOnly && (
              <Lock aria-label="Read-only page" className="h-2.5 w-2.5 shrink-0 text-[#9B9A97]" />
            )}
          </button>

          <div className="hidden shrink-0 items-center gap-0.5 group-hover:flex focus-within:flex">
            {onOpenPageInSidePeek && (
              <button
                type="button"
                onClick={() => onOpenPageInSidePeek(page.id)}
                title="Open to side"
                aria-label={`Open ${page.title} to side`}
                className="flex h-5 w-5 items-center justify-center rounded hover:bg-black/[0.08] dark:hover:bg-white/[0.1]"
              >
                <Columns2 className="h-3 w-3" />
              </button>
            )}
            <button
              type="button"
              onClick={() => setMenuPageId(menuPageId === page.id ? null : page.id)}
              aria-label={`Page actions for ${page.title}`}
              className="flex h-5 w-5 items-center justify-center rounded hover:bg-black/[0.08] dark:hover:bg-white/[0.1]"
            >
              <MoreHorizontal className="h-3 w-3" />
            </button>
            <button
              type="button"
              onClick={() => {
                setExpandedIds((prev) => ({ ...prev, [page.id]: true }));
                onCreatePage(page.id, 'page');
              }}
              aria-label={`Add sub-page inside ${page.title}`}
              className="flex h-5 w-5 items-center justify-center rounded hover:bg-black/[0.08] dark:hover:bg-white/[0.1]"
            >
              <Plus className="h-3 w-3" />
            </button>
          </div>
        </div>

        {menuPageId === page.id && (
          <div
            role="menu"
            className="absolute right-2 top-7 z-40 w-48 rounded-lg border border-black/[0.09] bg-white p-1 shadow-xl dark:border-white/[0.12] dark:bg-[#252525]"
          >
            {onOpenPageInSidePeek && (
              <button
                type="button"
                onClick={() => {
                  onOpenPageInSidePeek(page.id);
                  setMenuPageId(null);
                }}
                className="flex w-full items-center gap-2 rounded px-2.5 py-1.5 text-left text-xs text-[#37352F] hover:bg-black/[0.05] dark:text-[#E6E5E1] dark:hover:bg-white/[0.07]"
              >
                <Columns2 className="h-3.5 w-3.5" />
                Open to side
              </button>
            )}
            <button
              type="button"
              onClick={() => {
                onSelectPage(page.id);
                setMenuPageId(null);
                onCloseMobile();
              }}
              className="flex w-full items-center gap-2 rounded px-2.5 py-1.5 text-left text-xs text-[#37352F] hover:bg-black/[0.05] dark:text-[#E6E5E1] dark:hover:bg-white/[0.07]"
            >
              <FileText className="h-3.5 w-3.5" />
              Open full page
            </button>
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
          <div className="space-y-0.5">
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
        ? 'Syncing E2EE'
        : 'E2EE Synced';

  const spaceDisplayLabel =
    authUser?.displayName
      ? `${authUser.displayName}'s Space`
      : workspaceName && workspaceName !== 'Folio Workspace'
        ? workspaceName
        : "Riley Park's Space";

  const spaceInitial = spaceDisplayLabel.slice(0, 1).toUpperCase() || 'K';

  return (
    <>
      {isOpen && (
        <div
          onClick={onCloseMobile}
          aria-hidden="true"
          className="fixed inset-0 z-30 bg-black/30 lg:hidden"
        />
      )}

      <aside
        ref={asideRef}
        aria-label="Workspace navigation"
        style={{ ['--sidebar-w' as string]: `${width}px` }}
        className={`fixed inset-y-0 left-0 z-40 flex w-[264px] shrink-0 select-none flex-col border-r border-black/[0.07] bg-[#F7F7F5] transition-transform duration-150 dark:border-white/[0.07] dark:bg-[#202020] lg:relative lg:w-[var(--sidebar-w)] ${
          isOpen ? 'translate-x-0' : '-translate-x-full lg:hidden'
        }`}
      >
        {/* 1. Top Notion Icon Bar: Collapse on left, Inbox + New Page on right */}
        <div className="flex h-10 shrink-0 items-center justify-between px-2.5">
          <div className="flex min-w-0 items-center gap-1">
            <button
              type="button"
              onClick={onToggleCollapse}
              aria-label="Collapse sidebar"
              title="Close sidebar (Ctrl+\)"
              className="flex h-6.5 w-6.5 shrink-0 items-center justify-center rounded-[5px] text-[#787774] hover:bg-black/[0.06] hover:text-[#37352F] dark:text-[#9B9A97] dark:hover:bg-white/[0.07] dark:hover:text-[#F1F1EF]"
            >
              <PanelLeftClose className="h-4 w-4" />
            </button>
          </div>

          <div className="flex shrink-0 items-center gap-0.5">
            <button
              type="button"
              data-testid="sidebar-inbox-btn"
              onClick={() => {
                onOpenInbox();
                onCloseMobile();
              }}
              aria-label="Inbox"
              title="Inbox"
              className="flex h-6.5 w-6.5 items-center justify-center rounded-[5px] text-[#787774] hover:bg-black/[0.06] hover:text-[#37352F] dark:text-[#9B9A97] dark:hover:bg-white/[0.07] dark:hover:text-[#F1F1EF]"
            >
              <Inbox className="h-4 w-4" />
            </button>
            <button
              type="button"
              onClick={() => onCreatePage(null, 'page')}
              aria-label="Compose new page"
              title="New page"
              className="flex h-6.5 w-6.5 items-center justify-center rounded-[5px] text-[#787774] hover:bg-black/[0.06] hover:text-[#37352F] dark:text-[#9B9A97] dark:hover:bg-white/[0.07] dark:hover:text-[#F1F1EF]"
            >
              <SquarePen className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* 2. "Search or ask" Input Trigger */}
        <div className="px-2.5 pb-1.5">
          <button
            type="button"
            data-testid="sidebar-search-btn"
            onClick={onOpenSearch}
            className="flex h-8 w-full items-center justify-between rounded-md border border-black/[0.07] bg-black/[0.025] px-2.5 text-[12.5px] text-[#787774] transition-colors hover:bg-black/[0.045] dark:border-white/[0.07] dark:bg-white/[0.035] dark:text-[#8E8D89] dark:hover:bg-white/[0.06]"
          >
            <span className="truncate">Search or ask</span>
            <kbd className="rounded bg-black/[0.05] px-1.5 py-0.5 font-mono text-[10.5px] text-[#787774] dark:bg-white/[0.07] dark:text-[#9B9A97]">
              Ctrl+K
            </kbd>
          </button>
        </div>

        {/* 3. Compact Horizontal Quick Strip: Home · Chat · Meetings */}
        <div className="flex items-center gap-0.5 px-2 py-1">
          <button
            type="button"
            data-testid="sidebar-home-btn"
            onClick={() => {
              onSelectHome();
              onCloseMobile();
            }}
            className={`inline-flex h-7 shrink-0 items-center gap-1 rounded-full px-2 text-[12px] whitespace-nowrap transition-colors ${
              activeView === 'home'
                ? 'bg-black/[0.075] font-semibold text-[#37352F] dark:bg-white/[0.11] dark:text-[#F1F1EF]'
                : 'text-[#5A5852] hover:bg-black/[0.045] hover:text-[#37352F] dark:text-[#A8A7A2] dark:hover:bg-white/[0.06] dark:hover:text-[#F1F1EF]'
            }`}
          >
            <Home className="h-3.5 w-3.5 shrink-0" />
            <span>Home</span>
            {homeAttentionCount > 0 && (
              <span className="font-mono text-[10.5px] font-semibold tabular-nums text-[#2383E2] dark:text-[#68B5F8]">
                {homeAttentionCount}
              </span>
            )}
          </button>

          <button
            type="button"
            onClick={() => {
              onSelectAgentBoard();
              onCloseMobile();
            }}
            className={`inline-flex h-7 shrink-0 items-center gap-1 rounded-full px-2 text-[12px] whitespace-nowrap transition-colors ${
              activeView === 'agent-board'
                ? 'bg-black/[0.075] font-semibold text-[#37352F] dark:bg-white/[0.11] dark:text-[#F1F1EF]'
                : 'text-[#5A5852] hover:bg-black/[0.045] hover:text-[#37352F] dark:text-[#A8A7A2] dark:hover:bg-white/[0.06] dark:hover:text-[#F1F1EF]'
            }`}
          >
            <MessageCircle className="h-3.5 w-3.5 shrink-0" />
            <span>Chat</span>
          </button>

          <button
            type="button"
            data-testid="sidebar-meetings-btn"
            onClick={() => {
              onSelectMeetings();
              onCloseMobile();
            }}
            className={`inline-flex h-7 shrink-0 items-center gap-1 rounded-full px-2 text-[12px] whitespace-nowrap transition-colors ${
              activeView === 'meetings'
                ? 'bg-black/[0.075] font-semibold text-[#37352F] dark:bg-white/[0.11] dark:text-[#F1F1EF]'
                : 'text-[#5A5852] hover:bg-black/[0.045] hover:text-[#37352F] dark:text-[#A8A7A2] dark:hover:bg-white/[0.06] dark:hover:text-[#F1F1EF]'
            }`}
          >
            <Calendar className="h-3.5 w-3.5" />
            <span>Meetings</span>
          </button>
        </div>

        {/* 4. Core Actions: New page, New chat, Library, Projects */}
        <nav aria-label="Primary actions" className="space-y-0.5 px-2 py-1 text-[12.5px]">
          <button
            type="button"
            onClick={() => onCreatePage(null, 'page')}
            className="flex h-[28px] w-full items-center gap-2 rounded-[5px] px-2 text-[#5A5852] transition-colors hover:bg-black/[0.045] hover:text-[#37352F] dark:text-[#B4B3AE] dark:hover:bg-white/[0.055] dark:hover:text-[#F1F1EF]"
          >
            <SquarePen className="h-3.5 w-3.5 shrink-0 opacity-80" />
            <span>New page</span>
          </button>

          <button
            type="button"
            data-testid="sidebar-quick-capture-btn"
            onClick={() => {
              onOpenQuickCapture();
              onCloseMobile();
            }}
            className="flex h-[28px] w-full items-center gap-2 rounded-[5px] px-2 text-[#5A5852] transition-colors hover:bg-black/[0.045] hover:text-[#37352F] dark:text-[#B4B3AE] dark:hover:bg-white/[0.055] dark:hover:text-[#F1F1EF]"
          >
            <MessageSquarePlus className="h-3.5 w-3.5 shrink-0 opacity-80" />
            <span>New chat</span>
          </button>

          <button
            type="button"
            data-testid="sidebar-library-btn"
            onClick={() => {
              onSelectLibrary();
              onCloseMobile();
            }}
            className={`flex h-[28px] w-full items-center gap-2 rounded-[5px] px-2 transition-colors ${
              activeView === 'library'
                ? 'bg-black/[0.07] font-semibold text-[#37352F] dark:bg-white/[0.1] dark:text-[#F1F1EF]'
                : 'text-[#5A5852] hover:bg-black/[0.045] hover:text-[#37352F] dark:text-[#B4B3AE] dark:hover:bg-white/[0.055] dark:hover:text-[#F1F1EF]'
            }`}
          >
            <Library className="h-3.5 w-3.5 shrink-0 opacity-85" />
            <span>Library</span>
          </button>

          <button
            type="button"
            data-testid="sidebar-projects-btn"
            onClick={() => {
              onSelectProjects();
              onCloseMobile();
            }}
            className={`flex h-[28px] w-full items-center gap-2 rounded-[5px] px-2 transition-colors ${
              activeView === 'projects'
                ? 'bg-black/[0.07] font-semibold text-[#37352F] dark:bg-white/[0.1] dark:text-[#F1F1EF]'
                : 'text-[#5A5852] hover:bg-black/[0.045] hover:text-[#37352F] dark:text-[#B4B3AE] dark:hover:bg-white/[0.055] dark:hover:text-[#F1F1EF]'
            }`}
          >
            <FolderKanban className="h-3.5 w-3.5 shrink-0 opacity-85" />
            <span>Projects</span>
          </button>
        </nav>

        {/* 5. Scrollable Notion Sections: Upcoming events -> Recents -> Favorites -> Shared -> Private -> More */}
        <div className="mt-1 flex-1 space-y-4 overflow-y-auto px-2 pb-2 text-[12.5px]">
          {/* Upcoming events (Google Calendar) */}
          {sectionVis.upcomingEvents && (
            <section aria-label="Upcoming events" data-testid="sidebar-upcoming-events">
              <div className="flex items-center justify-between px-2 pb-1">
                <span className="text-[11px] font-medium text-[#787774] dark:text-[#8E8D89]">
                  Upcoming events
                </span>
              </div>

              {calNeedsAuth ? (
                <div className="space-y-1.5 px-2 pt-0.5">
                  <GoogleSignInButton
                    compact
                    disabled={calSigningIn}
                    onClick={handleSidebarGoogleSignIn}
                    testId="sidebar-google-calendar-signin-btn"
                  />
                  <button
                    type="button"
                    onClick={() => {
                      onSelectMeetings();
                      onCloseMobile();
                    }}
                    className="flex h-[24px] w-full items-center gap-2 rounded-[5px] px-0.5 text-[11.5px] text-[#787774] hover:text-[#37352F] dark:text-[#8E8D89] dark:hover:text-[#E6E5E1]"
                  >
                    <MoreHorizontal className="h-3.5 w-3.5 shrink-0 opacity-70" />
                    <span>View all</span>
                  </button>
                </div>
              ) : formattedGoogleEvents.length === 0 ? (
                <div className="px-2 py-1 text-[11.5px] text-[#787774] dark:text-[#8E8D89]">
                  No upcoming Google Calendar events.
                </div>
              ) : (
                <div className="space-y-0.5">
                  {formattedGoogleEvents.map((ev) => (
                    <button
                      key={ev.id}
                      type="button"
                      onClick={() => {
                        onSelectMeetings();
                        onCloseMobile();
                      }}
                      className="flex h-[26px] w-full items-center justify-between gap-2 rounded-[5px] px-2 text-left transition-colors hover:bg-black/[0.04] dark:hover:bg-white/[0.05]"
                    >
                      <span className="flex min-w-0 items-center gap-2">
                        <span
                          className="h-2 w-2 shrink-0 rounded-[2px]"
                          style={{ backgroundColor: ev.colorHex }}
                        />
                        <span className="truncate text-[#37352F] dark:text-[#D9D8D4]">
                          {ev.title}
                        </span>
                      </span>
                      <span className="shrink-0 font-mono text-[10.5px] tabular-nums text-[#787774] dark:text-[#8E8D89]">
                        {ev.compactTimeLabel}
                      </span>
                    </button>
                  ))}
                  <button
                    type="button"
                    onClick={() => {
                      onSelectMeetings();
                      onCloseMobile();
                    }}
                    className="flex h-[25px] w-full items-center gap-2 rounded-[5px] px-2 text-[11.5px] text-[#787774] hover:bg-black/[0.04] hover:text-[#37352F] dark:text-[#8E8D89] dark:hover:bg-white/[0.05] dark:hover:text-[#E6E5E1]"
                  >
                    <MoreHorizontal className="h-3.5 w-3.5 shrink-0 opacity-75" />
                    <span>View all</span>
                  </button>
                </div>
              )}
            </section>
          )}

          {/* Recents */}
          {sectionVis.recents && (
            <section aria-label="Recents" data-testid="sidebar-recents-section">
              <div className="px-2 pb-1 text-[11px] font-medium text-[#787774] dark:text-[#8E8D89]">
                Recents
              </div>
              <div className="space-y-0.5">
                {recentPages.map((page) => {
                  const isActive =
                    (activeView === 'page' && activePageId === page.id) ||
                    activeSidePeekPageId === page.id;
                  return (
                    <button
                      key={`rec_${page.id}`}
                      type="button"
                      data-testid={`sidebar-recent-${page.id}`}
                      onClick={() => handleActivateSidebarPage(page)}
                      className={`flex h-[27px] w-full items-center gap-2 rounded-[5px] px-2 text-left transition-colors ${
                        isActive
                          ? 'bg-black/[0.065] font-medium text-[#37352F] dark:bg-white/[0.09] dark:text-[#F1F1EF]'
                          : 'text-[#5A5852] hover:bg-black/[0.04] hover:text-[#37352F] dark:text-[#B4B3AE] dark:hover:bg-white/[0.05] dark:hover:text-[#E6E5E1]'
                      }`}
                    >
                      {renderPageIcon(page)}
                      <span className="truncate">{page.title || 'Untitled'}</span>
                    </button>
                  );
                })}
                <button
                  type="button"
                  onClick={() => {
                    onSelectLibrary();
                    onCloseMobile();
                  }}
                  className="flex h-[25px] w-full items-center gap-2 rounded-[5px] px-2 text-[11.5px] text-[#787774] hover:bg-black/[0.04] hover:text-[#37352F] dark:text-[#8E8D89] dark:hover:bg-white/[0.05] dark:hover:text-[#E6E5E1]"
                >
                  <MoreHorizontal className="h-3.5 w-3.5 shrink-0 opacity-75" />
                  <span>View all</span>
                </button>
              </div>
            </section>
          )}

          {/* Favorites */}
          {sectionVis.favorites && favoritePages.length > 0 && (
            <section aria-label="Favorites">
              <div className="px-2 pb-1 text-[11px] font-medium text-[#787774] dark:text-[#8E8D89]">
                Favorites
              </div>
              <div className="space-y-0.5">
                {favoritePages.map((page) => (
                  <button
                    key={`fav_${page.id}`}
                    type="button"
                    onClick={() => handleActivateSidebarPage(page)}
                    className={`flex h-[27px] w-full items-center gap-2 rounded-[5px] px-2 text-left transition-colors ${
                      activePageId === page.id
                        ? 'bg-black/[0.065] font-medium text-[#37352F] dark:bg-white/[0.09] dark:text-[#F1F1EF]'
                        : 'text-[#5A5852] hover:bg-black/[0.04] dark:text-[#B4B3AE] dark:hover:bg-white/[0.05]'
                    }`}
                  >
                    {renderPageIcon(page)}
                    <span className="truncate">{page.title || 'Untitled'}</span>
                  </button>
                ))}
              </div>
            </section>
          )}

          {/* Shared (MCP/Agent-Exposed Pages) */}
          {sectionVis.shared && sharedPages.length > 0 && (
            <section aria-label="Shared">
              <div className="px-2 pb-1 text-[11px] font-medium text-[#787774] dark:text-[#8E8D89]">
                Shared
              </div>
              <div className="space-y-0.5">
                {sharedPages.map((page) => (
                  <button
                    key={`shr_${page.id}`}
                    type="button"
                    onClick={() => handleActivateSidebarPage(page)}
                    className={`flex h-[27px] w-full items-center gap-2 rounded-[5px] px-2 text-left transition-colors ${
                      activePageId === page.id
                        ? 'bg-black/[0.065] font-medium text-[#37352F] dark:bg-white/[0.09] dark:text-[#F1F1EF]'
                        : 'text-[#5A5852] hover:bg-black/[0.04] dark:text-[#B4B3AE] dark:hover:bg-white/[0.05]'
                    }`}
                  >
                    {renderPageIcon(page)}
                    <span className="truncate">{page.title || 'Untitled'}</span>
                  </button>
                ))}
              </div>
            </section>
          )}

          {/* Private Root Page Tree */}
          {sectionVis.privatePages && (
            <section aria-label="Private">
              <div className="group flex items-center justify-between px-2 pb-1">
                <span className="text-[11px] font-medium text-[#787774] dark:text-[#8E8D89]">
                  Private
                </span>
                <button
                  type="button"
                  onClick={() => onCreatePage(null, 'page')}
                  aria-label="New root page"
                  className="flex h-4.5 w-4.5 items-center justify-center rounded text-[#787774] opacity-0 transition-opacity group-hover:opacity-100 hover:bg-black/[0.06] hover:text-[#37352F] dark:hover:bg-white/[0.08] dark:hover:text-white"
                >
                  <Plus className="h-3 w-3" />
                </button>
              </div>
              <div className="space-y-0.5">
                {(childrenMap.__root__ ?? []).map((page) => renderPageNode(page, 0))}
                <button
                  type="button"
                  onClick={() => {
                    onSelectLibrary();
                    onCloseMobile();
                  }}
                  className="flex h-[25px] w-full items-center gap-2 rounded-[5px] px-2 text-[11.5px] text-[#787774] hover:bg-black/[0.04] hover:text-[#37352F] dark:text-[#8E8D89] dark:hover:bg-white/[0.05] dark:hover:text-[#E6E5E1]"
                >
                  <MoreHorizontal className="h-3.5 w-3.5 shrink-0 opacity-75" />
                  <span>View all</span>
                </button>
              </div>
            </section>
          )}

          {/* Notion "More" Trigger (opens clean floating flyout instead of 16 inline items) */}
          <section aria-label="More workspace items">
            <button
              type="button"
              data-testid="sidebar-tools-toggle-btn"
              onClick={openMoreFlyout}
              aria-expanded={moreOpen}
              className="flex h-[26px] w-full items-center justify-between rounded-[5px] px-2 text-[12px] text-[#787774] hover:bg-black/[0.04] hover:text-[#37352F] dark:text-[#8E8D89] dark:hover:bg-white/[0.05] dark:hover:text-[#E6E5E1]"
            >
              <span className="flex items-center gap-2">
                <MoreHorizontal className="h-3.5 w-3.5 opacity-80" />
                <span>More</span>
              </span>
              {openAgentBlockers > 0 && (
                <span className="font-mono text-[10px] font-semibold tabular-nums text-red-600 dark:text-red-400">
                  !{openAgentBlockers}
                </span>
              )}
            </button>
          </section>
        </div>

        {/* 6. Pinned "Customize sidebar" Row above Bottom Workspace Bar (`023251_d01feab1.png`) */}
        <div className="shrink-0 px-2 pb-1.5 pt-0.5">
          <button
            type="button"
            data-testid="sidebar-customize-btn"
            onClick={() => {
              setCustomizeOpen((v) => !v);
              setMoreOpen(false);
              setHubsOpen(false);
              setSpaceMenuOpen(false);
            }}
            aria-expanded={customizeOpen}
            className="flex h-[27px] w-full items-center gap-2 rounded-[5px] px-2 text-[12px] text-[#787774] transition-colors hover:bg-black/[0.045] hover:text-[#37352F] dark:text-[#8E8D89] dark:hover:bg-white/[0.055] dark:hover:text-[#E6E5E1]"
          >
            <SlidersHorizontal className="h-3.5 w-3.5 shrink-0 opacity-80" />
            <span className="truncate">Customize sidebar</span>
          </button>
        </div>

        {/* 7. Bottom Workspace Bar (`[K] Riley Park's Space ⌄` on left + `[?]` + `[⊞]` on right) */}
        <div className="flex h-10 shrink-0 items-center justify-between gap-1 border-t border-black/[0.07] px-2.5 text-[12.5px] dark:border-white/[0.07]">
          <button
            type="button"
            data-testid="sidebar-workspace-space-btn"
            onClick={() => {
              setSpaceMenuOpen((v) => !v);
              setMoreOpen(false);
              setHubsOpen(false);
              setCustomizeOpen(false);
            }}
            aria-expanded={spaceMenuOpen}
            className="flex min-w-0 flex-1 items-center gap-2 rounded-[5px] px-1 py-1 text-left transition-colors hover:bg-black/[0.05] dark:hover:bg-white/[0.06]"
          >
            <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-[4px] bg-black/[0.09] text-[11px] font-semibold text-[#37352F] dark:bg-white/[0.13] dark:text-[#EAE9E5]">
              {spaceInitial}
            </span>
            <span className="truncate font-medium text-[#37352F] dark:text-[#D9D8D4]">
              {spaceDisplayLabel}
            </span>
            <ChevronDown className="h-3 w-3 shrink-0 text-[#787774] dark:text-[#8E8D89]" />
          </button>

          {/* Keep quiet honest sync state accessible in DOM for tests & instant hover inspection */}
          <span className="sr-only" data-testid="sidebar-honest-sync-status">
            {syncSummary}
          </span>

          <div className="flex shrink-0 items-center gap-0.5">
            {honestSyncSummary?.canRetryAttachments && onRetryPendingAttachments && (
              <button
                type="button"
                data-testid="sidebar-retry-attachments-btn"
                onClick={onRetryPendingAttachments}
                title="Retry pending attachment uploads"
                className="flex h-6.5 w-6.5 items-center justify-center rounded-[5px] text-amber-700 hover:bg-amber-500/10 dark:text-amber-300"
              >
                <RefreshCw className="h-3.5 w-3.5" />
              </button>
            )}
            <button
              type="button"
              data-testid="sidebar-guide-btn"
              onClick={() => {
                onSelectGuide();
                onCloseMobile();
              }}
              aria-label="Guide and help"
              title="Guide & Handbook"
              className="flex h-6.5 w-6.5 items-center justify-center rounded-[5px] text-[#787774] transition-colors hover:bg-black/[0.06] hover:text-[#37352F] dark:text-[#8E8D89] dark:hover:bg-white/[0.07] dark:hover:text-[#F1F1EF]"
            >
              <HelpCircle className="h-4 w-4" />
            </button>
            <button
              type="button"
              data-testid="sidebar-hubs-switcher-btn"
              onClick={() => {
                const rect = asideRef.current?.getBoundingClientRect();
                setMoreAnchorRect({
                  left: rect ? Math.max(12, rect.right - 20) : 244,
                  bottom: 44,
                });
                setHubsOpen((v) => !v);
                setMoreOpen(false);
                setCustomizeOpen(false);
                setSpaceMenuOpen(false);
              }}
              aria-label="Workspace apps and integrations"
              title="Workspace hubs & integrations"
              aria-expanded={hubsOpen}
              className={`flex h-6.5 w-6.5 items-center justify-center rounded-[5px] transition-colors ${
                hubsOpen
                  ? 'bg-black/[0.08] text-[#37352F] dark:bg-white/[0.12] dark:text-white'
                  : 'text-[#787774] hover:bg-black/[0.06] hover:text-[#37352F] dark:text-[#8E8D89] dark:hover:bg-white/[0.07] dark:hover:text-[#F1F1EF]'
              }`}
            >
              <LayoutGrid className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Desktop Right-Edge Resize & Collapse Handle with Notion Tooltip */}
        <div
          role="separator"
          aria-orientation="vertical"
          aria-label="Resize or close sidebar"
          data-testid="sidebar-resize-handle"
          onMouseDown={handleResizeMouseDown}
          className={`group/resizer absolute top-0 -right-1 bottom-0 z-50 hidden w-2 cursor-col-resize lg:block ${
            isDraggingResize ? 'bg-[#2383E2]/45' : 'hover:bg-black/[0.12] dark:hover:bg-white/[0.14]'
          }`}
        >
          <div className="pointer-events-none absolute top-1/3 left-3 hidden w-max rounded-md border border-white/[0.1] bg-[#2B2B2B] px-2.5 py-1.5 text-[11px] leading-snug text-[#B4B3AE] shadow-xl group-hover/resizer:block">
            <div>
              <strong className="font-semibold text-white">Close</strong> Click or Ctrl+\
            </div>
            <div>
              <strong className="font-semibold text-white">Resize</strong> Drag
            </div>
          </div>
        </div>
      </aside>

      {/* Portaled Notion "More" Floating Flyout (`023251_d01feab1.png`) */}
      {moreOpen &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            ref={moreFlyoutRef}
            role="menu"
            aria-label="More workspace views"
            data-testid="sidebar-more-flyout"
            style={{
              left: `${moreAnchorRect?.left ?? 244}px`,
              bottom: `${moreAnchorRect?.bottom ?? 44}px`,
            }}
            className="fixed z-50 w-[232px] rounded-xl border border-black/[0.1] bg-white p-1.5 text-[13px] shadow-2xl dark:border-white/[0.12] dark:bg-[#252525]"
          >
            <button
              type="button"
              onClick={() => {
                onSelectLibrary();
                setMoreOpen(false);
                onCloseMobile();
              }}
              className="flex h-8 w-full items-center gap-2.5 rounded-lg px-2.5 text-left text-[#37352F] transition-colors hover:bg-black/[0.05] dark:text-[#EAE9E5] dark:hover:bg-white/[0.08]"
            >
              <Library className="h-4 w-4 text-[#787774] dark:text-[#B4B3AE]" />
              <span>Library</span>
            </button>
            <button
              type="button"
              onClick={() => {
                onSelectMeetings();
                setMoreOpen(false);
                onCloseMobile();
              }}
              className="flex h-8 w-full items-center gap-2.5 rounded-lg px-2.5 text-left text-[#37352F] transition-colors hover:bg-black/[0.05] dark:text-[#EAE9E5] dark:hover:bg-white/[0.08]"
            >
              <Mic className="h-4 w-4 text-[#787774] dark:text-[#B4B3AE]" />
              <span>AI Meeting Notes</span>
            </button>
            <button
              type="button"
              data-testid="sidebar-more-skills-btn"
              onClick={() => {
                if (onSelectSkills) {
                  onSelectSkills();
                } else {
                  onSelectLibrary();
                }
                setMoreOpen(false);
                onCloseMobile();
              }}
              className="flex h-8 w-full items-center gap-2.5 rounded-lg px-2.5 text-left text-[#37352F] transition-colors hover:bg-black/[0.05] dark:text-[#EAE9E5] dark:hover:bg-white/[0.08]"
            >
              <FileCode2 className="h-4 w-4 text-[#787774] dark:text-[#B4B3AE]" />
              <span>Skills</span>
            </button>
            <button
              type="button"
              onClick={() => {
                onSelectDailyNotes();
                setMoreOpen(false);
                onCloseMobile();
              }}
              className="flex h-8 w-full items-center gap-2.5 rounded-lg px-2.5 text-left text-[#37352F] transition-colors hover:bg-black/[0.05] dark:text-[#EAE9E5] dark:hover:bg-white/[0.08]"
            >
              <CheckSquare className="h-4 w-4 text-[#787774] dark:text-[#B4B3AE]" />
              <span>My Tasks</span>
            </button>
            <button
              type="button"
              onClick={() => {
                onOpenTemplates();
                setMoreOpen(false);
                onCloseMobile();
              }}
              className="flex h-8 w-full items-center gap-2.5 rounded-lg px-2.5 text-left text-[#37352F] transition-colors hover:bg-black/[0.05] dark:text-[#EAE9E5] dark:hover:bg-white/[0.08]"
            >
              <LayoutTemplate className="h-4 w-4 text-[#787774] dark:text-[#B4B3AE]" />
              <span>Templates</span>
            </button>
            <button
              type="button"
              data-testid="sidebar-more-trash-btn"
              onClick={() => setShowTrash((v) => !v)}
              className="flex h-8 w-full items-center justify-between rounded-lg px-2.5 text-left text-[#37352F] transition-colors hover:bg-black/[0.05] dark:text-[#EAE9E5] dark:hover:bg-white/[0.08]"
            >
              <span className="flex items-center gap-2.5">
                <Trash2 className="h-4 w-4 text-[#787774] dark:text-[#B4B3AE]" />
                <span>Trash</span>
              </span>
              {trashedPages.length > 0 && (
                <span className="font-mono text-[11px] tabular-nums text-[#787774]">
                  {trashedPages.length}
                </span>
              )}
            </button>

            {showTrash && (
              <div className="mt-1 max-h-44 overflow-y-auto rounded-lg border border-black/[0.08] bg-[#F7F7F5] p-1.5 dark:border-white/[0.09] dark:bg-[#1E1E1E]">
                {trashedPages.length === 0 ? (
                  <p className="px-2 py-1 text-[11.5px] text-[#787774]">Trash is empty.</p>
                ) : (
                  <div className="space-y-0.5">
                    {trashedPages.map((p) => (
                      <div
                        key={p.id}
                        className="flex items-center justify-between gap-2 rounded px-2 py-1 text-[11.5px] hover:bg-black/[0.05] dark:hover:bg-white/[0.07]"
                      >
                        <span className="truncate text-[#37352F] dark:text-[#E6E5E1]">
                          {p.icon} {p.title}
                        </span>
                        <button
                          type="button"
                          onClick={() => onRestorePage(p.id)}
                          aria-label={`Restore ${p.title}`}
                          className="shrink-0 rounded p-0.5 text-[#787774] hover:bg-black/[0.08] hover:text-[#37352F] dark:hover:text-white"
                        >
                          <RotateCcw className="h-3 w-3" />
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>,
          document.body
        )}

      {/* Portaled `[⊞]` Workspace Hubs & Integrations Switcher */}
      {hubsOpen &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            ref={hubsFlyoutRef}
            role="menu"
            aria-label="Workspace hubs and integrations"
            data-testid="sidebar-hubs-popover"
            style={{
              left: `${moreAnchorRect?.left ?? 244}px`,
              bottom: `${moreAnchorRect?.bottom ?? 44}px`,
            }}
            className="fixed z-50 max-h-[78vh] w-[256px] overflow-y-auto rounded-xl border border-black/[0.1] bg-white p-1.5 text-[12.5px] shadow-2xl dark:border-white/[0.12] dark:bg-[#252525]"
          >
            <div className="px-2.5 py-1 text-[11px] font-medium text-[#787774] dark:text-[#8E8D89]">
              Workspace Hubs &amp; Tools
            </div>
            <button
              type="button"
              onClick={() => {
                onCreatePage(null, 'database');
                setHubsOpen(false);
              }}
              className="flex h-7.5 w-full items-center gap-2 rounded-md px-2.5 text-left text-[#37352F] hover:bg-black/[0.05] dark:text-[#E6E5E1] dark:hover:bg-white/[0.07]"
            >
              <Database className="h-3.5 w-3.5 opacity-75" />
              <span>New board / database</span>
            </button>
            <button
              type="button"
              data-testid="sidebar-daily-notes-btn"
              onClick={() => {
                onSelectDailyNotes();
                setHubsOpen(false);
                onCloseMobile();
              }}
              className="flex h-7.5 w-full items-center gap-2 rounded-md px-2.5 text-left text-[#37352F] hover:bg-black/[0.05] dark:text-[#E6E5E1] dark:hover:bg-white/[0.07]"
            >
              <CalendarDays className="h-3.5 w-3.5 opacity-75" />
              <span>Daily Notes</span>
            </button>
            <button
              type="button"
              data-testid="sidebar-typed-objects-btn"
              onClick={() => {
                onSelectTypedObjects();
                setHubsOpen(false);
                onCloseMobile();
              }}
              className="flex h-7.5 w-full items-center gap-2 rounded-md px-2.5 text-left text-[#37352F] hover:bg-black/[0.05] dark:text-[#E6E5E1] dark:hover:bg-white/[0.07]"
            >
              <Shapes className="h-3.5 w-3.5 opacity-75" />
              <span>Typed Objects</span>
            </button>
            <button
              type="button"
              data-testid="sidebar-knowledge-graph-btn"
              onClick={() => {
                onSelectKnowledgeGraph();
                setHubsOpen(false);
                onCloseMobile();
              }}
              className="flex h-7.5 w-full items-center gap-2 rounded-md px-2.5 text-left text-[#37352F] hover:bg-black/[0.05] dark:text-[#E6E5E1] dark:hover:bg-white/[0.07]"
            >
              <GitBranch className="h-3.5 w-3.5 opacity-75" />
              <span>Knowledge Graph</span>
            </button>
            <button
              type="button"
              data-testid="sidebar-llm-wiki-btn"
              onClick={() => {
                onSelectLlmWiki();
                setHubsOpen(false);
                onCloseMobile();
              }}
              className="flex h-7.5 w-full items-center gap-2 rounded-md px-2.5 text-left text-[#37352F] hover:bg-black/[0.05] dark:text-[#E6E5E1] dark:hover:bg-white/[0.07]"
            >
              <BookMarked className="h-3.5 w-3.5 opacity-75" />
              <span>LLM Wiki</span>
            </button>
            <button
              type="button"
              data-testid="sidebar-notebooklm-btn"
              onClick={() => {
                onSelectNotebookLm();
                setHubsOpen(false);
                onCloseMobile();
              }}
              className="flex h-7.5 w-full items-center gap-2 rounded-md px-2.5 text-left text-[#37352F] hover:bg-black/[0.05] dark:text-[#E6E5E1] dark:hover:bg-white/[0.07]"
            >
              <BookOpen className="h-3.5 w-3.5 opacity-75" />
              <span>NotebookLM Library</span>
            </button>
            <button
              type="button"
              data-testid="sidebar-readiness-btn"
              onClick={() => {
                onSelectActiveProjectReadiness();
                setHubsOpen(false);
                onCloseMobile();
              }}
              className="flex h-7.5 w-full items-center gap-2 rounded-md px-2.5 text-left text-[#37352F] hover:bg-black/[0.05] dark:text-[#E6E5E1] dark:hover:bg-white/[0.07]"
            >
              <ShieldCheck className="h-3.5 w-3.5 opacity-75" />
              <span>Active-Project Readiness</span>
            </button>
            <div className="my-1 border-t border-black/[0.07] dark:border-white/[0.08]" />
            <button
              type="button"
              data-testid="sidebar-github-hub-btn"
              onClick={() => {
                onSelectGitHubHub();
                setHubsOpen(false);
                onCloseMobile();
              }}
              className="flex h-7.5 w-full items-center gap-2 rounded-md px-2.5 text-left text-[#37352F] hover:bg-black/[0.05] dark:text-[#E6E5E1] dark:hover:bg-white/[0.07]"
            >
              <GitBranch className="h-3.5 w-3.5 opacity-75" />
              <span>GitHub &amp; Actions</span>
            </button>
            <button
              type="button"
              data-testid="sidebar-enterprise-hub-btn"
              onClick={() => {
                onSelectEnterpriseHub();
                setHubsOpen(false);
                onCloseMobile();
              }}
              className="flex h-7.5 w-full items-center gap-2 rounded-md px-2.5 text-left text-[#37352F] hover:bg-black/[0.05] dark:text-[#E6E5E1] dark:hover:bg-white/[0.07]"
            >
              <Sliders className="h-3.5 w-3.5 opacity-75" />
              <span>Automations &amp; Storage</span>
            </button>
            <button
              type="button"
              data-testid="sidebar-ext-db-btn"
              onClick={() => {
                onSelectExternalDatabases();
                setHubsOpen(false);
                onCloseMobile();
              }}
              className="flex h-7.5 w-full items-center gap-2 rounded-md px-2.5 text-left text-[#37352F] hover:bg-black/[0.05] dark:text-[#E6E5E1] dark:hover:bg-white/[0.07]"
            >
              <Network className="h-3.5 w-3.5 opacity-75" />
              <span>External Databases</span>
            </button>
            <button
              type="button"
              data-testid="sidebar-discord-bots-btn"
              onClick={() => {
                onSelectDiscordBots();
                setHubsOpen(false);
                onCloseMobile();
              }}
              className="flex h-7.5 w-full items-center gap-2 rounded-md px-2.5 text-left text-[#37352F] hover:bg-black/[0.05] dark:text-[#E6E5E1] dark:hover:bg-white/[0.07]"
            >
              <Bot className="h-3.5 w-3.5 opacity-75" />
              <span>Discord Bots</span>
            </button>
            <button
              type="button"
              data-testid="sidebar-api-registry-btn"
              onClick={() => {
                onSelectApiRegistry();
                setHubsOpen(false);
                onCloseMobile();
              }}
              className="flex h-7.5 w-full items-center gap-2 rounded-md px-2.5 text-left text-[#37352F] hover:bg-black/[0.05] dark:text-[#E6E5E1] dark:hover:bg-white/[0.07]"
            >
              <Terminal className="h-3.5 w-3.5 opacity-75" />
              <span>API &amp; MCP Registry</span>
            </button>
            <button
              type="button"
              data-testid="sidebar-settings-btn"
              onClick={() => {
                onOpenSettings('mcp');
                setHubsOpen(false);
                onCloseMobile();
              }}
              className="flex h-7.5 w-full items-center gap-2 rounded-md px-2.5 text-left text-[#37352F] hover:bg-black/[0.05] dark:text-[#E6E5E1] dark:hover:bg-white/[0.07]"
            >
              <Settings className="h-3.5 w-3.5 opacity-75" />
              <span>Settings &amp; MCP</span>
            </button>
          </div>,
          document.body
        )}

      {/* Portaled "Customize sidebar" Popover */}
      {customizeOpen &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            ref={customizeFlyoutRef}
            role="dialog"
            aria-label="Customize sidebar sections"
            data-testid="sidebar-customize-popover"
            style={{ left: '14px', bottom: '76px' }}
            className="fixed z-50 w-[236px] rounded-xl border border-black/[0.1] bg-white p-2.5 text-[12.5px] shadow-2xl dark:border-white/[0.12] dark:bg-[#252525]"
          >
            <div className="mb-1.5 px-1 text-[11px] font-semibold text-[#787774] dark:text-[#9B9A97]">
              Sidebar sections
            </div>
            {(
              [
                { key: 'upcomingEvents', label: 'Upcoming events' },
                { key: 'recents', label: 'Recents' },
                { key: 'favorites', label: 'Favorites' },
                { key: 'shared', label: 'Shared' },
                { key: 'privatePages', label: 'Private' },
              ] as const
            ).map((item) => (
              <label
                key={item.key}
                className="flex cursor-pointer items-center justify-between rounded-md px-1.5 py-1.5 text-[#37352F] hover:bg-black/[0.04] dark:text-[#E6E5E1] dark:hover:bg-white/[0.06]"
              >
                <span>{item.label}</span>
                <input
                  type="checkbox"
                  checked={sectionVis[item.key]}
                  onChange={(e) =>
                    setSectionVis((prev) => ({ ...prev, [item.key]: e.target.checked }))
                  }
                  className="h-3.5 w-3.5 accent-[#2383E2]"
                />
              </label>
            ))}
          </div>,
          document.body
        )}

      {/* Portaled Workspace Space Menu (`Riley Park's Space ⌄`) */}
      {spaceMenuOpen &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            ref={spaceMenuRef}
            role="menu"
            aria-label="Workspace settings and vault"
            data-testid="sidebar-space-popover"
            style={{ left: '12px', bottom: '46px' }}
            className="fixed z-50 w-[256px] rounded-xl border border-black/[0.1] bg-white p-2 text-[12.5px] shadow-2xl dark:border-white/[0.12] dark:bg-[#252525]"
          >
            <div className="flex items-center gap-2.5 px-2 py-1.5">
              <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md bg-black/[0.09] text-xs font-semibold text-[#37352F] dark:bg-white/[0.14] dark:text-white">
                {spaceInitial}
              </span>
              <div className="min-w-0">
                <div className="truncate font-semibold text-[#37352F] dark:text-white">
                  {spaceDisplayLabel}
                </div>
                <div className="truncate text-[11px] text-[#787774] dark:text-[#9B9A97]">
                  {syncSummary}
                </div>
              </div>
            </div>

            <div className="my-1 border-t border-black/[0.07] dark:border-white/[0.08]" />

            <button
              type="button"
              onClick={() => {
                onOpenSettings('vault');
                setSpaceMenuOpen(false);
              }}
              className="flex h-8 w-full items-center gap-2 rounded-md px-2 text-left text-[#37352F] hover:bg-black/[0.05] dark:text-[#E6E5E1] dark:hover:bg-white/[0.07]"
            >
              <Shield className="h-3.5 w-3.5 text-[#787774]" />
              <span>E2EE Vault &amp; Settings</span>
            </button>

            <button
              type="button"
              data-testid="sidebar-import-btn"
              onClick={() => {
                onOpenImport();
                setSpaceMenuOpen(false);
                onCloseMobile();
              }}
              className="flex h-8 w-full items-center gap-2 rounded-md px-2 text-left text-[#37352F] hover:bg-black/[0.05] dark:text-[#E6E5E1] dark:hover:bg-white/[0.07]"
            >
              <Upload className="h-3.5 w-3.5 text-[#787774]" />
              <span>Import Notion / Obsidian</span>
            </button>

            <button
              type="button"
              data-testid="sidebar-onboarding-btn"
              onClick={() => {
                onOpenOnboarding();
                setSpaceMenuOpen(false);
                onCloseMobile();
              }}
              className="flex h-8 w-full items-center gap-2 rounded-md px-2 text-left text-[#37352F] hover:bg-black/[0.05] dark:text-[#E6E5E1] dark:hover:bg-white/[0.07]"
            >
              <PlayCircle className="h-3.5 w-3.5 text-[#787774]" />
              <span>Workspace walkthrough</span>
            </button>

            <div className="px-1 py-0.5">
              <PWAInstallButton />
            </div>

            <div className="my-1 border-t border-black/[0.07] dark:border-white/[0.08]" />

            {authUser ? (
              onLogout && (
                <button
                  type="button"
                  data-testid="sidebar-signout-btn"
                  onClick={() => {
                    setSpaceMenuOpen(false);
                    onLogout();
                  }}
                  className="flex h-8 w-full items-center gap-2 rounded-md px-2 text-left text-[#5A5852] hover:bg-black/[0.05] dark:text-[#C8C7C3] dark:hover:bg-white/[0.07]"
                >
                  <LogOut className="h-3.5 w-3.5" />
                  <span>Log out ({authUser.displayName})</span>
                </button>
              )
            ) : (
              onOpenAuth && (
                <button
                  type="button"
                  data-testid="sidebar-signin-btn"
                  onClick={() => {
                    setSpaceMenuOpen(false);
                    onOpenAuth();
                    onCloseMobile();
                  }}
                  className="flex h-8 w-full items-center gap-2 rounded-md px-2 text-left text-[#37352F] hover:bg-black/[0.05] dark:text-[#E6E5E1] dark:hover:bg-white/[0.07]"
                >
                  <LogIn className="h-3.5 w-3.5 text-[#787774]" />
                  <span>Sign in</span>
                </button>
              )
            )}
          </div>,
          document.body
        )}
    </>
  );
}
