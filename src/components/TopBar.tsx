import React, { useEffect, useRef, useState } from 'react';
import {
  Archive,
  ArrowUpCircle,
  BookMarked,
  BookOpen,
  Bot,
  Calendar,
  CalendarDays,
  Clock,
  Columns2,
  Copy,
  Download,
  FolderKanban,
  GitBranch,
  Globe,
  History,
  Home,
  KeyRound,
  Layers,
  LayoutGrid,
  Library,
  Lock,
  LogIn,
  LogOut,
  MessageSquare,
  Moon,
  MoreHorizontal,
  Network,
  PanelLeft,
  Pin,
  Redo2,
  Shapes,
  Shield,
  ShieldCheck,
  Sliders,
  Star,
  Sun,
  Terminal,
  Trash2,
  Undo2,
  Unlock,
  Upload,
  Users,
} from 'lucide-react';
import type {
  AppViewId,
  AuthUserProfile,
  CollaboratorPresence,
  NotionPage,
  PageStyle,
} from '../types/notion';
import { pageToMarkdown } from '../lib/markdown';
import { InboxPopover } from './InboxPopover';

interface TopBarProps {
  page: NotionPage | null;
  pages: Record<string, NotionPage>;
  activeView: AppViewId;
  sidebarOpen: boolean;
  editorMode: 'blocks' | 'markdown';
  darkMode: boolean;
  aeroGlassMode?: boolean;
  wsConnected: boolean;
  collaborators: CollaboratorPresence[];
  selfClientId: string | null;
  displayName: string;
  canUndo?: boolean;
  canRedo?: boolean;
  splitActive?: boolean;
  isCanvasMode?: boolean;
  updatesDrawerOpen?: boolean;
  agentDisplayName?: string;
  authUser?: AuthUserProfile | null;
  inboxRefreshTick?: number;
  externalOpenInboxTick?: number;
  onUndo?: () => void;
  onRedo?: () => void;
  onToggleSplit?: () => void;
  onToggleUpdatesDrawer?: () => void;
  onToggleCanvasMode?: () => void;
  onSetCanvasMode?: (mode: 'document' | 'canvas') => void;
  onOpenPublish?: () => void;
  onOpenComments?: () => void;
  onTogglePinProject?: () => void;
  onOpenAuth?: () => void;
  onLogout?: () => void;
  onChangePassword?: (
    currentPassword: string,
    newPassword: string
  ) => Promise<{ ok: boolean; error?: string }>;
  onChangeDisplayName: (name: string) => void;
  onToggleSidebar: () => void;
  onSelectPage: (id: string) => void;
  onSetEditorMode: (mode: 'blocks' | 'markdown') => void;
  onOpenAiAssist: () => void;
  onOpenHistory: () => void;
  onToggleFavorite: () => void;
  onUpdateStyle: (style: PageStyle) => void;
  onToggleMcpExposed: () => void;
  onToggleReadOnly?: () => void;
  onToggleDarkMode: () => void;
  onToggleAeroGlass?: () => void;
  onDuplicatePage: () => void;
  onTrashPage: () => void;
  onImportMarkdown: (md: string) => void;
  availableUpdateVersion?: string | null;
  onOpenSelfHostedUpdater?: () => void;
  onToggleCompactionImmune?: () => void;
  onOpenContextCompactor?: () => void;
}

export function TopBar({
  page,
  pages,
  activeView,
  sidebarOpen,
  editorMode,
  darkMode,
  aeroGlassMode = true,
  wsConnected,
  collaborators,
  selfClientId,
  displayName,
  canUndo = false,
  canRedo = false,
  splitActive = false,
  isCanvasMode = false,
  updatesDrawerOpen = false,
  agentDisplayName = 'Agent',
  authUser = null,
  inboxRefreshTick = 0,
  externalOpenInboxTick = 0,
  onUndo,
  onRedo,
  onToggleSplit,
  onToggleUpdatesDrawer,
  onToggleCanvasMode,
  onSetCanvasMode,
  onOpenPublish,
  onOpenComments,
  onTogglePinProject,
  onOpenAuth,
  onLogout,
  onChangePassword,
  onChangeDisplayName,
  onToggleSidebar,
  onSelectPage,
  onSetEditorMode,
  onOpenHistory,
  onToggleFavorite,
  onUpdateStyle,
  onToggleMcpExposed,
  onToggleReadOnly,
  onToggleDarkMode,
  onToggleAeroGlass,
  onDuplicatePage,
  onTrashPage,
  onImportMarkdown,
  availableUpdateVersion = null,
  onOpenSelfHostedUpdater,
  onToggleCompactionImmune,
  onOpenContextCompactor,
}: TopBarProps) {
  const [menuOpen, setMenuOpen] = useState(false);
  const [collabOpen, setCollabOpen] = useState(false);
  const [showPwForm, setShowPwForm] = useState(false);
  const [currPw, setCurrPw] = useState('');
  const [nextPw, setNextPw] = useState('');
  const [pwFeedback, setPwFeedback] = useState<string | null>(null);
  const [nameDraft, setNameDraft] = useState(displayName);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const menuContainerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!menuOpen && !collabOpen) return;
    const onPointerDown = (e: MouseEvent) => {
      if (menuContainerRef.current && !menuContainerRef.current.contains(e.target as Node)) {
        setMenuOpen(false);
        setCollabOpen(false);
      }
    };
    window.addEventListener('mousedown', onPointerDown);
    return () => window.removeEventListener('mousedown', onPointerDown);
  }, [menuOpen, collabOpen]);

  const handleExportMd = () => {
    if (!page) return;
    const md = `# ${page.title}\n\n${pageToMarkdown(page)}\n`;
    const blob = new Blob([md], { type: 'text/markdown;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${page.title.toLowerCase().replace(/[^a-z0-9]+/g, '-') || 'page'}.md`;
    a.click();
    URL.revokeObjectURL(url);
    setMenuOpen(false);
  };

  const handleImportFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const text = await file.text();
    onImportMarkdown(text);
    e.target.value = '';
    setMenuOpen(false);
  };

  return (
    <header className="folio-aero-topbar sticky top-0 z-20 flex h-11 shrink-0 items-center justify-between gap-4 bg-white/95 px-3.5 backdrop-blur-sm dark:bg-[#191918]/95">
      {/* Left: Sidebar toggle + Breadcrumb Trail */}
      <div className="flex min-w-0 items-center gap-1">
        {!sidebarOpen && (
          <button
            type="button"
            onClick={onToggleSidebar}
            aria-label="Open sidebar"
            title="Open sidebar (Ctrl+\)"
            className="flex h-7.5 w-7.5 shrink-0 items-center justify-center rounded-xl text-[#787774] hover:bg-black/[0.06] hover:text-[#2F2E2B] dark:text-[#9B9A97] dark:hover:bg-white/[0.08] dark:hover:text-white"
          >
            <PanelLeft className="h-4 w-4" />
          </button>
        )}

        {activeView === 'home' ? (
          <div className="flex items-center gap-1.5 px-1.5 text-[13px] font-medium text-[#37352F] dark:text-[#E6E5E1]">
            <Home className="h-3.5 w-3.5 opacity-75" />
            <span>Home</span>
          </div>
        ) : activeView === 'library' ? (
          <div className="flex items-center gap-1.5 px-1.5 text-[13px] font-medium text-[#37352F] dark:text-[#E6E5E1]">
            <Library className="h-3.5 w-3.5 opacity-75" />
            <span>Library</span>
          </div>
        ) : activeView === 'meetings' ? (
          <div className="flex items-center gap-1.5 px-1.5 text-[13px] font-medium text-[#37352F] dark:text-[#E6E5E1]">
            <Calendar className="h-3.5 w-3.5 opacity-75" />
            <span>Meetings</span>
          </div>
        ) : activeView === 'projects' ? (
          <div className="flex items-center gap-1.5 px-1.5 text-[13px] font-medium text-[#37352F] dark:text-[#E6E5E1]">
            <FolderKanban className="h-3.5 w-3.5 opacity-75" />
            <span>Projects</span>
          </div>
        ) : activeView === 'clients' ? (
          <div className="flex items-center gap-1.5 px-1.5 text-[13px] font-medium text-[#37352F] dark:text-[#E6E5E1]">
            <Users className="h-3.5 w-3.5 opacity-75" />
            <span>Clients</span>
          </div>
        ) : activeView === 'jarvis-agent' ? (
          <div className="flex items-center gap-1.5 px-1.5 text-[13px] font-medium text-[#37352F] dark:text-[#E6E5E1]">
            <Bot className="h-3.5 w-3.5 opacity-75" />
            <span>{agentDisplayName}</span>
          </div>
        ) : activeView === 'agent-board' ? (
          <div className="flex items-center gap-1.5 px-1.5 text-[13px] font-medium text-[#37352F] dark:text-[#E6E5E1]">
            <Bot className="h-3.5 w-3.5 opacity-75" />
            <span>Chat &amp; Handoffs</span>
          </div>
        ) : activeView === 'github-hub' ? (
          <div className="flex items-center gap-1.5 px-1.5 text-[13px] font-medium text-[#37352F] dark:text-[#E6E5E1]">
            <GitBranch className="h-3.5 w-3.5 opacity-75" />
            <span>GitHub &amp; Actions</span>
          </div>
        ) : activeView === 'enterprise-hub' ? (
          <div className="flex items-center gap-1.5 px-1.5 text-[13px] font-medium text-[#37352F] dark:text-[#E6E5E1]">
            <Sliders className="h-3.5 w-3.5 opacity-75" />
            <span>Automations &amp; Storage</span>
          </div>
        ) : activeView === 'external-databases' ? (
          <div className="flex items-center gap-1.5 px-1.5 text-[13px] font-medium text-[#37352F] dark:text-[#E6E5E1]">
            <Network className="h-3.5 w-3.5 opacity-75" />
            <span>External Databases</span>
          </div>
        ) : activeView === 'guide' ? (
          <div className="flex items-center gap-1.5 px-1.5 text-[13px] font-medium text-[#37352F] dark:text-[#E6E5E1]">
            <BookOpen className="h-3.5 w-3.5 opacity-75" />
            <span>Guide &amp; Handbook</span>
          </div>
        ) : activeView === 'discord-bots' ? (
          <div className="flex items-center gap-1.5 px-1.5 text-[13px] font-medium text-[#37352F] dark:text-[#E6E5E1]">
            <Bot className="h-3.5 w-3.5 opacity-75" />
            <span>Discord Bots</span>
          </div>
        ) : activeView === 'knowledge-graph' ? (
          <div className="flex items-center gap-1.5 px-1.5 text-[13px] font-medium text-[#37352F] dark:text-[#E6E5E1]">
            <GitBranch className="h-3.5 w-3.5 opacity-75" />
            <span>Knowledge Graph</span>
          </div>
        ) : activeView === 'llm-wiki' ? (
          <div className="flex items-center gap-1.5 px-1.5 text-[13px] font-medium text-[#37352F] dark:text-[#E6E5E1]">
            <BookMarked className="h-3.5 w-3.5 opacity-75" />
            <span>LLM Wiki</span>
          </div>
        ) : activeView === 'notebooklm' ? (
          <div className="flex items-center gap-1.5 px-1.5 text-[13px] font-medium text-[#37352F] dark:text-[#E6E5E1]">
            <BookOpen className="h-3.5 w-3.5 opacity-75" />
            <span>NotebookLM Library</span>
          </div>
        ) : activeView === 'api-registry' ? (
          <div className="flex items-center gap-1.5 px-1.5 text-[13px] font-medium text-[#37352F] dark:text-[#E6E5E1]">
            <Terminal className="h-3.5 w-3.5 opacity-75" />
            <span>API &amp; MCP Registry</span>
          </div>
        ) : activeView === 'daily-notes' ? (
          <div className="flex items-center gap-1.5 px-1.5 text-[13px] font-medium text-[#37352F] dark:text-[#E6E5E1]">
            <CalendarDays className="h-3.5 w-3.5 opacity-75" />
            <span>Daily Notes &amp; Timeline</span>
          </div>
        ) : activeView === 'typed-objects' ? (
          <div className="flex items-center gap-1.5 px-1.5 text-[13px] font-medium text-[#37352F] dark:text-[#E6E5E1]">
            <Shapes className="h-3.5 w-3.5 opacity-75" />
            <span>Typed Objects &amp; Schemas</span>
          </div>
        ) : activeView === 'active-project-readiness' ? (
          <div className="flex items-center gap-1.5 px-1.5 text-[13px] font-medium text-[#37352F] dark:text-[#E6E5E1]">
            <ShieldCheck className="h-3.5 w-3.5 opacity-75" />
            <span>Active-Project Readiness</span>
          </div>
        ) : activeView === 'context-compactor' ? (
          <div className="flex items-center gap-1.5 px-1.5 text-[13px] font-medium text-[#37352F] dark:text-[#E6E5E1]">
            <Archive className="h-3.5 w-3.5 opacity-75" />
            <span>Context Compactor</span>
          </div>
        ) : activeView === 'guardrails' ? (
          <div className="flex items-center gap-1.5 px-1.5 text-[13px] font-medium text-[#37352F] dark:text-[#E6E5E1]">
            <Shield className="h-3.5 w-3.5 opacity-75" />
            <span>Guardrails &amp; Enforcement</span>
          </div>
        ) : page ? (
          <div
            data-testid="topbar-page-title"
            className="flex min-w-0 items-center gap-1.5 px-1.5 text-[13px] font-medium text-[#2F2E2B] dark:text-[#E6E5E1]"
          >
            <span aria-hidden="true" className="shrink-0 text-[13.5px] leading-none">
              {page.icon || '📄'}
            </span>
            <span className="max-w-[360px] truncate">{page.title || 'Untitled'}</span>
          </div>
        ) : null}
      </div>

      {/* Right: Clean Notion Action Cluster (Update · Share · Updates/Analytics · Favorite · ···) */}
      <div ref={menuContainerRef} className="relative flex shrink-0 items-center gap-1">
        {availableUpdateVersion && onOpenSelfHostedUpdater && (
          <button
            type="button"
            data-testid="topbar-update-available-btn"
            onClick={onOpenSelfHostedUpdater}
            className="mr-1 inline-flex h-7 items-center gap-1.5 rounded-lg bg-[#0F7B6C] px-2.5 text-[11.5px] font-semibold text-white whitespace-nowrap shrink-0 transition-colors hover:bg-[#0B6256]"
          >
            <ArrowUpCircle className="h-3.5 w-3.5 shrink-0" />
            <span>Update v{availableUpdateVersion} Available — Click to Update</span>
          </button>
        )}

        {/* Quiet InboxPopover mount so Sidebar's Inbox button (`externalOpenInboxTick`) works seamlessly */}
        <div className={externalOpenInboxTick > 0 ? 'block' : 'sr-only'}>
          <InboxPopover
            refreshTick={inboxRefreshTick}
            externalOpenTick={externalOpenInboxTick}
            onSelectPage={onSelectPage}
          />
        </div>

        {/* Live Collaborators Avatar Stack (only shown when active peers exist, or accessible via popover) */}
        {collaborators.length > 1 && (
          <div className="relative">
            <button
              type="button"
              onClick={() => {
                setNameDraft(displayName);
                setCollabOpen((v) => !v);
                setMenuOpen(false);
              }}
              aria-label="Live collaborators"
              className="flex h-7 items-center -space-x-1.5 rounded-md px-1.5 transition-colors hover:bg-black/[0.05] dark:hover:bg-white/[0.07]"
            >
              {collaborators.slice(0, 3).map((c) => (
                <span
                  key={c.clientId}
                  title={c.displayName}
                  className="flex h-5 w-5 items-center justify-center rounded-full border border-white text-[10px] font-semibold text-white dark:border-[#191919]"
                  style={{ backgroundColor: c.color }}
                >
                  {c.displayName.slice(0, 1).toUpperCase()}
                </span>
              ))}
            </button>
          </div>
        )}

        {collabOpen && (
          <div
            role="dialog"
            aria-label="Collaborators presence"
            className="absolute right-0 top-9.5 z-40 w-64 rounded-2xl border border-black/[0.08] bg-white p-3.5 shadow-xl dark:border-white/[0.11] dark:bg-[#252524]"
          >
            <div className="flex items-center justify-between text-xs font-semibold text-[#2F2E2B] dark:text-white">
              <span>Workspace Collaborators</span>
              <span className="font-mono text-[10.5px] font-normal tabular-nums text-[#787774]">
                {wsConnected ? 'Connected' : 'Local'}
              </span>
            </div>
            <div className="mt-2 space-y-1.5">
              {collaborators.length === 0 ? (
                <div className="text-xs text-[#787774]">Editing locally</div>
              ) : (
                collaborators.map((c) => (
                  <div
                    key={c.clientId}
                    className="flex items-center justify-between gap-2 text-xs"
                  >
                    <span className="flex items-center gap-2 truncate text-[#2F2E2B] dark:text-[#E6E5E1]">
                      <span
                        className="h-2.5 w-2.5 shrink-0 rounded-full"
                        style={{ backgroundColor: c.color }}
                      />
                      <span className="truncate">
                        {c.displayName}
                        {c.clientId === selfClientId ? ' (You)' : ''}
                      </span>
                    </span>
                    <span className="shrink-0 truncate font-mono text-[10px] text-[#787774]">
                      {pages[c.pageId]?.title?.slice(0, 14) || 'Workspace'}
                    </span>
                  </div>
                ))
              )}
            </div>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                onChangeDisplayName(nameDraft);
                setCollabOpen(false);
              }}
              className="mt-3 border-t border-black/[0.06] pt-2.5 dark:border-white/[0.08]"
            >
              <label className="mb-1 block text-[11px] text-[#787774]">Display name</label>
              <div className="flex gap-1.5">
                <input
                  type="text"
                  value={nameDraft}
                  onChange={(e) => setNameDraft(e.target.value)}
                  className="h-7.5 flex-1 rounded-lg border border-black/[0.1] bg-transparent px-2.5 text-xs outline-none focus:border-[#2383E2] dark:border-white/[0.14]"
                />
                <button
                  type="submit"
                  className="h-7.5 rounded-lg bg-[#2F2E2B] px-3 text-[11px] font-medium text-white dark:bg-[#EAE9E5] dark:text-[#191918]"
                >
                  Save
                </button>
              </div>
            </form>
          </div>
        )}

        {activeView === 'page' && page ? (
          <>
            {!updatesDrawerOpen && (
              <>
                <button
                  type="button"
                  data-testid="topbar-publish-btn"
                  onClick={onOpenPublish}
                  aria-label="Share page"
                  className="inline-flex h-7.5 items-center gap-1.5 rounded-lg px-2.5 text-[12.5px] font-medium text-[#2F2E2B] whitespace-nowrap shrink-0 transition-colors hover:bg-black/[0.05] dark:text-[#E6E5E1] dark:hover:bg-white/[0.07]"
                >
                  <Globe className="h-3.5 w-3.5 text-[#787774] dark:text-[#9B9A97]" />
                  <span>Share</span>
                </button>

                <div className="flex items-center gap-0.5 rounded-xl bg-black/[0.025] p-0.5 dark:bg-white/[0.04]">
                  {onOpenComments && (
                    <button
                      type="button"
                      data-testid="topbar-comments-btn"
                      onClick={onOpenComments}
                      aria-label="Open page comments"
                      title="Comments"
                      className="flex h-7 w-7 items-center justify-center rounded-lg text-[#787774] transition-colors hover:bg-white hover:text-[#2F2E2B] dark:text-[#9B9A97] dark:hover:bg-white/[0.08] dark:hover:text-white"
                    >
                      <MessageSquare className="h-3.5 w-3.5" />
                    </button>
                  )}

                  {onToggleUpdatesDrawer && (
                    <button
                      type="button"
                      data-testid="topbar-updates-drawer-btn"
                      onClick={onToggleUpdatesDrawer}
                      aria-pressed={updatesDrawerOpen}
                      aria-label="Toggle page updates and analytics"
                      title="View all updates & analytics"
                      className="flex h-7 w-7 items-center justify-center rounded-lg text-[#787774] transition-colors hover:bg-white hover:text-[#2F2E2B] dark:text-[#9B9A97] dark:hover:bg-white/[0.08] dark:hover:text-white"
                    >
                      <Clock className="h-3.5 w-3.5" />
                    </button>
                  )}

                  <button
                    type="button"
                    onClick={onToggleFavorite}
                    aria-label={page.isFavorite ? 'Remove page from favorites' : 'Add page to favorites'}
                    title={page.isFavorite ? 'Remove from Favorites' : 'Add to Favorites'}
                    className="flex h-7 w-7 items-center justify-center rounded-lg text-[#787774] transition-colors hover:bg-white hover:text-[#2F2E2B] dark:text-[#9B9A97] dark:hover:bg-white/[0.08] dark:hover:text-white"
                  >
                    <Star
                      className={`h-3.5 w-3.5 ${page.isFavorite ? 'fill-amber-400 text-amber-500' : ''}`}
                    />
                  </button>

                  {onToggleAeroGlass && (
                    <button
                      type="button"
                      data-testid="topbar-glass-toggle-btn"
                      onClick={onToggleAeroGlass}
                      aria-pressed={aeroGlassMode}
                      aria-label={aeroGlassMode ? 'Turn off glass panels' : 'Turn on glass panels'}
                      title={
                        aeroGlassMode
                          ? 'Glass panels On — click for classic solid surfaces'
                          : 'Glass panels Off — click for Aero glass panels'
                      }
                      className={`inline-flex h-7 items-center gap-1 rounded-xl px-2 text-[11.5px] font-medium whitespace-nowrap shrink-0 transition-all ${
                        aeroGlassMode
                          ? 'bg-sky-500/15 text-sky-700 shadow-[inset_0_1px_0_rgba(255,255,255,0.65)] hover:bg-sky-500/22 dark:bg-sky-400/18 dark:text-sky-200 dark:shadow-[inset_0_1px_0_rgba(255,255,255,0.22)] dark:hover:bg-sky-400/26'
                          : 'text-[#787774] hover:bg-white hover:text-[#2F2E2B] dark:text-[#9B9A97] dark:hover:bg-white/[0.08] dark:hover:text-white'
                      }`}
                    >
                      <Layers className="h-3.5 w-3.5 shrink-0" />
                      <span>Glass</span>
                    </button>
                  )}

                  <button
                    type="button"
                    data-testid="topbar-day-night-btn"
                    onClick={onToggleDarkMode}
                    aria-label={darkMode ? 'Switch to light mode' : 'Switch to dark mode'}
                    title={darkMode ? 'Sunrise to light mode' : 'Sunset to dark mode'}
                    className="relative flex h-7 w-7 items-center justify-center overflow-hidden rounded-xl text-[#787774] transition-colors hover:bg-white hover:text-[#2F2E2B] dark:text-[#9B9A97] dark:hover:bg-white/[0.08] dark:hover:text-white"
                  >
                    <Sun
                      className={`folio-theme-dial-icon absolute h-3.5 w-3.5 text-amber-500 ${
                        darkMode
                          ? 'scale-100 rotate-0 opacity-100'
                          : 'scale-50 rotate-90 opacity-0'
                      }`}
                    />
                    <Moon
                      className={`folio-theme-dial-icon absolute h-3.5 w-3.5 text-indigo-500 dark:text-indigo-300 ${
                        darkMode
                          ? 'scale-50 -rotate-90 opacity-0'
                          : 'scale-100 rotate-0 opacity-100'
                      }`}
                    />
                  </button>
                </div>
              </>
            )}

            {updatesDrawerOpen && onToggleUpdatesDrawer && (
              <button
                type="button"
                data-testid="topbar-updates-drawer-btn"
                onClick={onToggleUpdatesDrawer}
                aria-pressed={true}
                aria-label="Close page updates and analytics"
                title="Close updates & analytics"
                className="flex h-7.5 w-7.5 items-center justify-center rounded-lg bg-black/[0.06] text-[#2F2E2B] transition-colors dark:bg-white/[0.1] dark:text-white"
              >
                <Clock className="h-4 w-4" />
              </button>
            )}

            <button
              type="button"
              data-testid="topbar-page-menu-btn"
              onClick={() => {
                setMenuOpen((o) => !o);
                setCollabOpen(false);
              }}
              aria-label="Page options and typography"
              aria-expanded={menuOpen}
              className="flex h-7.5 w-7.5 items-center justify-center rounded-lg text-[#787774] transition-colors hover:bg-black/[0.06] hover:text-[#2F2E2B] dark:text-[#9B9A97] dark:hover:bg-white/[0.08] dark:hover:text-white"
            >
              <MoreHorizontal className="h-4 w-4" />
            </button>

            {menuOpen && (
              <div
                role="menu"
                className="absolute right-0 top-9.5 z-40 max-h-[82vh] w-70 overflow-y-auto rounded-2xl border border-black/[0.08] bg-white p-2.5 shadow-2xl dark:border-white/[0.11] dark:bg-[#252524]"
              >
                {/* Notion Signature Font Switcher */}
                <div className="mb-2 px-1">
                  <div className="mb-1.5 text-[11px] font-medium text-[#787774] dark:text-[#9B9A97]">
                    Style
                  </div>
                  <div className="grid grid-cols-3 gap-1">
                    {(
                      [
                        { key: 'sans', label: 'Default', sample: 'Ag', cls: 'font-notion-sans' },
                        { key: 'serif', label: 'Serif', sample: 'Ag', cls: 'font-notion-serif' },
                        { key: 'mono', label: 'Mono', sample: 'Ag', cls: 'font-notion-mono' },
                      ] as const
                    ).map((item) => (
                      <button
                        key={item.key}
                        type="button"
                        onClick={() => onUpdateStyle({ ...page.style, font: item.key })}
                        className={`flex flex-col items-center rounded-xl border px-2 py-1.5 text-center transition-colors ${
                          page.style.font === item.key
                            ? 'border-[#2383E2] bg-[#2383E2]/8 text-[#2383E2]'
                            : 'border-transparent hover:bg-black/[0.04] dark:hover:bg-white/[0.06]'
                        }`}
                      >
                        <span className={`text-lg leading-tight font-medium ${item.cls}`}>
                          {item.sample}
                        </span>
                        <span className="mt-0.5 text-[11px]">{item.label}</span>
                      </button>
                    ))}
                  </div>
                </div>

                {/* Editor Mode Switcher (Blocks | Canvas | Markdown) */}
                <div className="mb-1.5 border-t border-black/[0.06] px-1 pt-2 dark:border-white/[0.08]">
                  <div className="mb-1 text-[11px] font-medium text-[#787774] dark:text-[#9B9A97]">
                    View mode
                  </div>
                  <div
                    role="tablist"
                    aria-label="Editor view mode"
                    className="grid grid-cols-3 gap-1 rounded-xl bg-black/[0.045] p-0.5 dark:bg-white/[0.07]"
                  >
                    <button
                      type="button"
                      role="tab"
                      data-testid="topbar-mode-standard"
                      aria-selected={!isCanvasMode && editorMode === 'blocks'}
                      onClick={() => {
                        onSetCanvasMode?.('document');
                        onSetEditorMode('blocks');
                        setMenuOpen(false);
                      }}
                      className={`rounded px-2 py-1 text-[11.5px] font-medium transition-colors ${
                        !isCanvasMode && editorMode === 'blocks'
                          ? 'bg-white text-[#37352F] shadow-2xs dark:bg-[#323232] dark:text-white'
                          : 'text-[#787774] hover:text-[#37352F] dark:text-[#9B9A97] dark:hover:text-white'
                      }`}
                    >
                      {page.database ? 'Table' : 'Blocks'}
                    </button>
                    <button
                      type="button"
                      role="tab"
                      data-testid="topbar-mode-canvas"
                      aria-selected={isCanvasMode}
                      onClick={() => {
                        onSetCanvasMode?.('canvas');
                        setMenuOpen(false);
                      }}
                      className={`rounded px-2 py-1 text-[11.5px] font-medium transition-colors ${
                        isCanvasMode
                          ? 'bg-white text-[#2383E2] shadow-2xs dark:bg-[#323232] dark:text-[#7EB9F0]'
                          : 'text-[#787774] hover:text-[#37352F] dark:text-[#9B9A97] dark:hover:text-white'
                      }`}
                    >
                      Canvas
                    </button>
                    <button
                      type="button"
                      role="tab"
                      data-testid="topbar-mode-markdown"
                      aria-selected={!isCanvasMode && editorMode === 'markdown'}
                      onClick={() => {
                        onSetCanvasMode?.('document');
                        onSetEditorMode('markdown');
                        setMenuOpen(false);
                      }}
                      className={`rounded px-2 py-1 text-[11.5px] font-medium transition-colors ${
                        !isCanvasMode && editorMode === 'markdown'
                          ? 'bg-white text-[#37352F] shadow-2xs dark:bg-[#323232] dark:text-white'
                          : 'text-[#787774] hover:text-[#37352F] dark:text-[#9B9A97] dark:hover:text-white'
                      }`}
                    >
                      Markdown
                    </button>
                  </div>
                </div>

                {/* Undo / Redo & Split Actions */}
                <div className="flex items-center gap-1 border-t border-black/[0.07] py-1.5 dark:border-white/[0.08]">
                  <button
                    type="button"
                    data-testid="topbar-undo-btn"
                    disabled={!canUndo}
                    onClick={() => {
                      onUndo?.();
                      setMenuOpen(false);
                    }}
                    className="flex flex-1 items-center justify-center gap-1.5 rounded px-2 py-1.5 text-xs text-[#37352F] hover:bg-black/[0.04] disabled:opacity-35 dark:text-[#E6E5E1] dark:hover:bg-white/[0.06]"
                  >
                    <Undo2 className="h-3.5 w-3.5" />
                    <span>Undo</span>
                  </button>
                  <button
                    type="button"
                    data-testid="topbar-redo-btn"
                    disabled={!canRedo}
                    onClick={() => {
                      onRedo?.();
                      setMenuOpen(false);
                    }}
                    className="flex flex-1 items-center justify-center gap-1.5 rounded px-2 py-1.5 text-xs text-[#37352F] hover:bg-black/[0.04] disabled:opacity-35 dark:text-[#E6E5E1] dark:hover:bg-white/[0.06]"
                  >
                    <Redo2 className="h-3.5 w-3.5" />
                    <span>Redo</span>
                  </button>
                </div>

                <div className="space-y-0.5 border-t border-black/[0.07] py-1.5 dark:border-white/[0.08]">
                  <label className="flex cursor-pointer items-center justify-between rounded px-2 py-1.5 text-xs text-[#37352F] hover:bg-black/[0.04] dark:text-[#E6E5E1] dark:hover:bg-white/[0.06]">
                    <span>Small text</span>
                    <input
                      type="checkbox"
                      checked={page.style.smallText}
                      onChange={(e) =>
                        onUpdateStyle({ ...page.style, smallText: e.target.checked })
                      }
                      className="h-3.5 w-3.5 accent-[#2383E2]"
                    />
                  </label>

                  <label className="flex cursor-pointer items-center justify-between rounded px-2 py-1.5 text-xs text-[#37352F] hover:bg-black/[0.04] dark:text-[#E6E5E1] dark:hover:bg-white/[0.06]">
                    <span>Full width</span>
                    <input
                      type="checkbox"
                      checked={page.style.fullWidth}
                      onChange={(e) =>
                        onUpdateStyle({ ...page.style, fullWidth: e.target.checked })
                      }
                      className="h-3.5 w-3.5 accent-[#2383E2]"
                    />
                  </label>

                  <label className="flex cursor-pointer items-center justify-between rounded px-2 py-1.5 text-xs text-[#37352F] hover:bg-black/[0.04] dark:text-[#E6E5E1] dark:hover:bg-white/[0.06]">
                    <span className="flex items-center gap-1.5">
                      <LayoutGrid className="h-3.5 w-3.5 text-[#787774]" />
                      Spatial Canvas view
                    </span>
                    <input
                      type="checkbox"
                      data-testid="menu-canvas-mode-toggle"
                      checked={isCanvasMode}
                      onChange={() => {
                        onToggleCanvasMode?.();
                        setMenuOpen(false);
                      }}
                      className="h-3.5 w-3.5 accent-[#2383E2]"
                    />
                  </label>

                  {onToggleSplit && (
                    <button
                      type="button"
                      data-testid="topbar-split-btn"
                      onClick={() => {
                        onToggleSplit();
                        setMenuOpen(false);
                      }}
                      className="flex w-full items-center justify-between rounded px-2 py-1.5 text-left text-xs text-[#37352F] hover:bg-black/[0.04] dark:text-[#E6E5E1] dark:hover:bg-white/[0.06]"
                    >
                      <span className="flex items-center gap-2">
                        <Columns2 className="h-3.5 w-3.5 text-[#787774]" />
                        <span>Side-by-side split</span>
                      </span>
                      <span className="text-[11px] text-[#787774]">
                        {splitActive ? 'On' : 'Off'}
                      </span>
                    </button>
                  )}

                  {onToggleReadOnly && (
                    <label className="flex cursor-pointer items-start justify-between gap-2 rounded px-2 py-1.5 text-xs text-[#37352F] hover:bg-black/[0.04] dark:text-[#E6E5E1] dark:hover:bg-white/[0.06]">
                      <span className="flex items-start gap-2">
                        {page.isReadOnly ? (
                          <Lock className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-600 dark:text-amber-400" />
                        ) : (
                          <Unlock className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#787774]" />
                        )}
                        <span className="flex flex-col">
                          <span>Lock page</span>
                          <span className="text-[10.5px] leading-snug text-[#787774] dark:text-[#9B9A97]">
                            Prevent accidental edits
                          </span>
                        </span>
                      </span>
                      <input
                        type="checkbox"
                        data-testid="menu-readonly-toggle"
                        checked={Boolean(page.isReadOnly)}
                        onChange={() => {
                          onToggleReadOnly();
                          setMenuOpen(false);
                        }}
                        className="mt-0.5 h-3.5 w-3.5 shrink-0 accent-[#2383E2]"
                      />
                    </label>
                  )}

                  <label className="flex cursor-pointer items-start justify-between gap-2 rounded px-2 py-1.5 text-xs text-[#37352F] hover:bg-black/[0.04] dark:text-[#E6E5E1] dark:hover:bg-white/[0.06]">
                    <span className="flex items-start gap-2">
                      <Shield className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#787774]" />
                      <span className="flex flex-col">
                        <span>Allow MCP / API access</span>
                        <span className="text-[10.5px] leading-snug text-[#787774] dark:text-[#9B9A97]">
                          {page.mcpExposed
                            ? 'Indexed for connected agents'
                            : 'Client-encrypted only'}
                        </span>
                      </span>
                    </span>
                    <input
                      type="checkbox"
                      data-testid="menu-mcp-access-toggle"
                      checked={page.mcpExposed}
                      onChange={onToggleMcpExposed}
                      className="mt-0.5 h-3.5 w-3.5 shrink-0 accent-[#2383E2]"
                    />
                  </label>

                  {page.mcpExposed && onToggleCompactionImmune && (
                    <label className="flex cursor-pointer items-start justify-between gap-2 rounded px-2 py-1.5 text-xs text-[#37352F] hover:bg-black/[0.04] dark:text-[#E6E5E1] dark:hover:bg-white/[0.06]">
                      <span className="flex items-start gap-2">
                        <Lock
                          className={`mt-0.5 h-3.5 w-3.5 shrink-0 ${
                            page.compactionImmune
                              ? 'text-amber-600 dark:text-amber-400'
                              : 'text-[#787774]'
                          }`}
                        />
                        <span className="flex flex-col">
                          <span>Keep Full (skip auto-compact)</span>
                          <span className="text-[10.5px] leading-snug text-[#787774] dark:text-[#9B9A97]">
                            {page.compactionImmune
                              ? 'Protected from automated boiling'
                              : 'Eligible for ~1k-char auto-digest'}
                          </span>
                        </span>
                      </span>
                      <input
                        type="checkbox"
                        data-testid="menu-keep-full-toggle"
                        checked={Boolean(page.compactionImmune)}
                        onChange={() => {
                          onToggleCompactionImmune();
                        }}
                        className="mt-0.5 h-3.5 w-3.5 shrink-0 accent-[#D97706]"
                      />
                    </label>
                  )}

                  {onOpenContextCompactor && (
                    <button
                      type="button"
                      data-testid="menu-open-context-compactor-btn"
                      onClick={() => {
                        onOpenContextCompactor();
                        setMenuOpen(false);
                      }}
                      className="flex w-full items-center gap-2 rounded px-2 py-1.5 text-left text-xs text-[#37352F] hover:bg-black/[0.04] dark:text-[#E6E5E1] dark:hover:bg-white/[0.06]"
                    >
                      <Archive className="h-3.5 w-3.5 text-[#787774]" />
                      <span>Context Compactor &amp; Archive</span>
                    </button>
                  )}
                </div>

                <div className="space-y-0.5 border-t border-black/[0.07] py-1.5 dark:border-white/[0.08]">
                  <button
                    type="button"
                    data-testid="topbar-history-btn"
                    onClick={() => {
                      onOpenHistory();
                      setMenuOpen(false);
                    }}
                    className="flex w-full items-center gap-2 rounded px-2 py-1.5 text-left text-xs text-[#37352F] hover:bg-black/[0.05] dark:text-[#E6E5E1] dark:hover:bg-white/[0.06]"
                  >
                    <History className="h-3.5 w-3.5 text-[#787774]" />
                    Version history
                  </button>

                  {onToggleUpdatesDrawer && (
                    <button
                      type="button"
                      onClick={() => {
                        onToggleUpdatesDrawer();
                        setMenuOpen(false);
                      }}
                      className="flex w-full items-center gap-2 rounded px-2 py-1.5 text-left text-xs text-[#37352F] hover:bg-black/[0.05] dark:text-[#E6E5E1] dark:hover:bg-white/[0.06]"
                    >
                      <Clock className="h-3.5 w-3.5 text-[#787774]" />
                      Updates &amp; analytics
                    </button>
                  )}

                  <button
                    type="button"
                    onClick={() => {
                      setNameDraft(displayName);
                      setMenuOpen(false);
                      setCollabOpen(true);
                    }}
                    className="flex w-full items-center justify-between rounded px-2 py-1.5 text-left text-xs text-[#37352F] hover:bg-black/[0.05] dark:text-[#E6E5E1] dark:hover:bg-white/[0.06]"
                  >
                    <span className="flex items-center gap-2">
                      <Users className="h-3.5 w-3.5 text-[#787774]" />
                      Collaborators
                    </span>
                    <span className="font-mono text-[10.5px] tabular-nums text-[#787774]">
                      {Math.max(1, collaborators.length)}
                    </span>
                  </button>

                  {onToggleAeroGlass && (
                    <label className="flex cursor-pointer items-center justify-between rounded-xl px-2 py-1.5 text-xs text-[#37352F] hover:bg-black/[0.05] dark:text-[#E6E5E1] dark:hover:bg-white/[0.06]">
                      <span className="flex items-center gap-2">
                        <Layers className="h-3.5 w-3.5 text-[#787774]" />
                        <span>Glass panels</span>
                      </span>
                      <input
                        type="checkbox"
                        data-testid="menu-glass-mode-toggle"
                        checked={aeroGlassMode}
                        onChange={() => {
                          onToggleAeroGlass();
                        }}
                        className="h-3.5 w-3.5 accent-[#2383E2]"
                      />
                    </label>
                  )}

                  <button
                    type="button"
                    onClick={() => {
                      onToggleDarkMode();
                      setMenuOpen(false);
                    }}
                    className="flex w-full items-center justify-between rounded-xl px-2 py-1.5 text-left text-xs text-[#37352F] hover:bg-black/[0.05] dark:text-[#E6E5E1] dark:hover:bg-white/[0.06]"
                  >
                    <span className="flex items-center gap-2">
                      {darkMode ? (
                        <Sun className="h-3.5 w-3.5 text-[#787774]" />
                      ) : (
                        <Moon className="h-3.5 w-3.5 text-[#787774]" />
                      )}
                      <span>{darkMode ? 'Switch to light mode' : 'Switch to dark mode'}</span>
                    </span>
                  </button>
                </div>

                <div className="space-y-0.5 border-t border-black/[0.07] pt-1.5 dark:border-white/[0.08]">
                  {onTogglePinProject && (
                    <button
                      type="button"
                      data-testid="menu-pin-project-btn"
                      onClick={() => {
                        onTogglePinProject();
                        setMenuOpen(false);
                      }}
                      className="flex w-full items-center gap-2 rounded px-2 py-1.5 text-left text-xs text-[#37352F] hover:bg-black/[0.05] dark:text-[#E6E5E1] dark:hover:bg-white/[0.06]"
                    >
                      <Pin className="h-3.5 w-3.5 text-[#787774]" />
                      {page.isPinnedProject ? 'Unpin from Projects' : 'Pin to Projects'}
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={handleExportMd}
                    className="flex w-full items-center gap-2 rounded px-2 py-1.5 text-left text-xs text-[#37352F] hover:bg-black/[0.05] dark:text-[#E6E5E1] dark:hover:bg-white/[0.06]"
                  >
                    <Download className="h-3.5 w-3.5 text-[#787774]" />
                    Export as Markdown (.md)
                  </button>
                  {!page.isReadOnly && (
                    <button
                      type="button"
                      onClick={() => fileInputRef.current?.click()}
                      className="flex w-full items-center gap-2 rounded px-2 py-1.5 text-left text-xs text-[#37352F] hover:bg-black/[0.05] dark:text-[#E6E5E1] dark:hover:bg-white/[0.06]"
                    >
                      <Upload className="h-3.5 w-3.5 text-[#787774]" />
                      Import Markdown file
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => {
                      onDuplicatePage();
                      setMenuOpen(false);
                    }}
                    className="flex w-full items-center gap-2 rounded px-2 py-1.5 text-left text-xs text-[#37352F] hover:bg-black/[0.05] dark:text-[#E6E5E1] dark:hover:bg-white/[0.06]"
                  >
                    <Copy className="h-3.5 w-3.5 text-[#787774]" />
                    Duplicate page
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      onTrashPage();
                      setMenuOpen(false);
                    }}
                    className="flex w-full items-center gap-2 rounded px-2 py-1.5 text-left text-xs text-red-600 hover:bg-red-50 dark:text-red-400 dark:hover:bg-red-950/40"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                    Move to Trash
                  </button>
                </div>

                {/* Account actions if signed in */}
                {authUser ? (
                  <div className="mt-1.5 border-t border-black/[0.07] pt-1.5 dark:border-white/[0.08]">
                    <div className="px-2 py-1 text-[11px] text-[#787774]">
                      Signed in as <span className="font-medium text-[#37352F] dark:text-[#E6E5E1]">{authUser.displayName}</span>
                    </div>
                    {onChangePassword && (
                      <>
                        <button
                          type="button"
                          onClick={() => {
                            setShowPwForm((v) => !v);
                            setPwFeedback(null);
                          }}
                          className="flex w-full items-center gap-2 rounded px-2 py-1.5 text-left text-xs text-[#37352F] hover:bg-black/[0.05] dark:text-[#E6E5E1] dark:hover:bg-white/[0.06]"
                        >
                          <KeyRound className="h-3.5 w-3.5 text-[#787774]" />
                          Change password
                        </button>
                        {showPwForm && (
                          <form
                            onSubmit={async (e) => {
                              e.preventDefault();
                              const res = await onChangePassword(currPw, nextPw);
                              if (res.ok) {
                                setCurrPw('');
                                setNextPw('');
                                setPwFeedback('Password updated.');
                              } else {
                                setPwFeedback(res.error || 'Could not update password.');
                              }
                            }}
                            className="space-y-1.5 px-2 py-1.5"
                          >
                            <input
                              type="password"
                              required
                              value={currPw}
                              onChange={(e) => setCurrPw(e.target.value)}
                              placeholder="Current password"
                              className="h-7 w-full rounded border border-black/[0.12] bg-transparent px-2 text-xs outline-none focus:border-[#2383E2] dark:border-white/[0.14]"
                            />
                            <input
                              type="password"
                              required
                              value={nextPw}
                              onChange={(e) => setNextPw(e.target.value)}
                              placeholder="New password"
                              className="h-7 w-full rounded border border-black/[0.12] bg-transparent px-2 text-xs outline-none focus:border-[#2383E2] dark:border-white/[0.14]"
                            />
                            {pwFeedback && <div className="text-[11px] text-[#2383E2]">{pwFeedback}</div>}
                            <button
                              type="submit"
                              className="h-7 w-full rounded bg-[#37352F] text-xs font-medium text-white dark:bg-[#E6E5E1] dark:text-[#191919]"
                            >
                              Save password
                            </button>
                          </form>
                        )}
                      </>
                    )}
                    {onLogout && (
                      <button
                        type="button"
                        data-testid="topbar-signout-btn"
                        onClick={() => {
                          setMenuOpen(false);
                          onLogout();
                        }}
                        className="flex w-full items-center gap-2 rounded px-2 py-1.5 text-left text-xs text-[#5A5852] hover:bg-black/[0.05] dark:text-[#C8C7C3] dark:hover:bg-white/[0.06]"
                      >
                        <LogOut className="h-3.5 w-3.5" />
                        Sign out
                      </button>
                    )}
                  </div>
                ) : (
                  onOpenAuth && (
                    <div className="mt-1.5 border-t border-black/[0.07] pt-1.5 dark:border-white/[0.08]">
                      <button
                        type="button"
                        data-testid="topbar-signin-btn"
                        onClick={() => {
                          setMenuOpen(false);
                          onOpenAuth();
                        }}
                        className="flex w-full items-center gap-2 rounded px-2 py-1.5 text-left text-xs text-[#37352F] hover:bg-black/[0.05] dark:text-[#E6E5E1] dark:hover:bg-white/[0.06]"
                      >
                        <LogIn className="h-3.5 w-3.5 text-[#787774]" />
                        Sign in to account
                      </button>
                    </div>
                  )
                )}

                <input
                  ref={fileInputRef}
                  type="file"
                  accept=".md,.markdown,.txt"
                  onChange={handleImportFile}
                  className="hidden"
                />
              </div>
            )}
          </>
        ) : (
          /* Non-page views: Aero Glass toggle + animated celestial day/night toggle */
          <div className="flex items-center gap-1.5">
          <div className="flex items-center gap-1 rounded-2xl bg-black/[0.025] p-0.5 dark:bg-white/[0.04]">
            {onToggleAeroGlass && (
              <button
                type="button"
                data-testid="topbar-glass-toggle-btn"
                onClick={onToggleAeroGlass}
                aria-pressed={aeroGlassMode}
                aria-label={aeroGlassMode ? 'Turn off glass panels' : 'Turn on glass panels'}
                title={
                  aeroGlassMode
                    ? 'Glass panels On — click for classic solid surfaces'
                    : 'Glass panels Off — click for Aero glass panels'
                }
                className={`inline-flex h-7 items-center gap-1 rounded-xl px-2.5 text-[11.5px] font-medium whitespace-nowrap shrink-0 transition-all ${
                  aeroGlassMode
                    ? 'bg-sky-500/15 text-sky-700 shadow-[inset_0_1px_0_rgba(255,255,255,0.65)] hover:bg-sky-500/22 dark:bg-sky-400/18 dark:text-sky-200 dark:shadow-[inset_0_1px_0_rgba(255,255,255,0.22)] dark:hover:bg-sky-400/26'
                    : 'text-[#787774] hover:bg-white hover:text-[#2F2E2B] dark:text-[#9B9A97] dark:hover:bg-white/[0.08] dark:hover:text-white'
                }`}
              >
                <Layers className="h-3.5 w-3.5 shrink-0" />
                <span>Glass</span>
              </button>
            )}

            <button
              type="button"
              data-testid="topbar-day-night-btn"
              onClick={onToggleDarkMode}
              aria-label={darkMode ? 'Switch to light mode' : 'Switch to dark mode'}
              title={darkMode ? 'Sunrise to light mode' : 'Sunset to dark mode'}
              className="relative flex h-7 w-7 items-center justify-center overflow-hidden rounded-xl text-[#787774] transition-colors hover:bg-white hover:text-[#2F2E2B] dark:text-[#9B9A97] dark:hover:bg-white/[0.08] dark:hover:text-white"
            >
              <Sun
                className={`folio-theme-dial-icon absolute h-3.5 w-3.5 text-amber-400 ${
                  darkMode
                    ? 'scale-100 rotate-0 opacity-100'
                    : 'scale-50 rotate-90 opacity-0'
                }`}
              />
              <Moon
                className={`folio-theme-dial-icon absolute h-3.5 w-3.5 text-indigo-500 dark:text-indigo-300 ${
                  darkMode
                    ? 'scale-50 -rotate-90 opacity-0'
                    : 'scale-100 rotate-0 opacity-100'
                }`}
              />
            </button>
          </div>
          </div>
        )}
      </div>
    </header>
  );
}
