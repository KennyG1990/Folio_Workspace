import React, { useRef, useState } from 'react';
import {
  BookMarked,
  BookOpen,
  Bot,
  CalendarDays,
  Columns2,
  Copy,
  Download,
  FileCode2,
  FolderKanban,
  GitBranch,
  GlobeLock,
  History,
  Home,
  KeyRound,
  LayoutGrid,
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
  Sparkles,
  Star,
  Sun,
  Table2,
  Terminal,
  Trash2,
  Undo2,
  Unlock,
  Upload,
  Users,
} from 'lucide-react';
import type { AuthUserProfile, CollaboratorPresence, NotionPage, PageStyle } from '../types/notion';
import { pageToMarkdown } from '../lib/markdown';
import { InboxPopover } from './InboxPopover';

interface TopBarProps {
  page: NotionPage | null;
  pages: Record<string, NotionPage>;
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
  sidebarOpen: boolean;
  editorMode: 'blocks' | 'markdown';
  darkMode: boolean;
  wsConnected: boolean;
  collaborators: CollaboratorPresence[];
  selfClientId: string | null;
  displayName: string;
  canUndo?: boolean;
  canRedo?: boolean;
  splitActive?: boolean;
  isCanvasMode?: boolean;
  authUser?: AuthUserProfile | null;
  inboxRefreshTick?: number;
  externalOpenInboxTick?: number;
  onUndo?: () => void;
  onRedo?: () => void;
  onToggleSplit?: () => void;
  onToggleCanvasMode?: () => void;
  onSetCanvasMode?: (mode: 'document' | 'canvas') => void;
  onOpenPublish?: () => void;
  onOpenComments?: () => void;
  onTogglePinProject?: () => void;
  onOpenAuth?: () => void;
  onLogout?: () => void;
  onChangePassword?: (currentPassword: string, newPassword: string) => Promise<{ ok: boolean; error?: string }>;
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
  onDuplicatePage: () => void;
  onTrashPage: () => void;
  onImportMarkdown: (md: string) => void;
}

export function TopBar({
  page,
  pages,
  activeView,
  sidebarOpen,
  editorMode,
  darkMode,
  wsConnected,
  collaborators,
  selfClientId,
  displayName,
  canUndo = false,
  canRedo = false,
  splitActive = false,
  isCanvasMode = false,
  authUser = null,
  inboxRefreshTick = 0,
  externalOpenInboxTick = 0,
  onUndo,
  onRedo,
  onToggleSplit,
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
  onOpenAiAssist,
  onOpenHistory,
  onToggleFavorite,
  onUpdateStyle,
  onToggleMcpExposed,
  onToggleReadOnly,
  onToggleDarkMode,
  onDuplicatePage,
  onTrashPage,
  onImportMarkdown,
}: TopBarProps) {
  const [menuOpen, setMenuOpen] = useState(false);
  const [collabOpen, setCollabOpen] = useState(false);
  const [accountOpen, setAccountOpen] = useState(false);
  const [showPwForm, setShowPwForm] = useState(false);
  const [currPw, setCurrPw] = useState('');
  const [nextPw, setNextPw] = useState('');
  const [pwFeedback, setPwFeedback] = useState<string | null>(null);
  const [nameDraft, setNameDraft] = useState(displayName);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const breadcrumbs: NotionPage[] = [];
  if (page && activeView === 'page') {
    let cursor: NotionPage | undefined = page;
    const seen = new Set<string>();
    while (cursor && !seen.has(cursor.id)) {
      breadcrumbs.unshift(cursor);
      seen.add(cursor.id);
      cursor = cursor.parentId ? pages[cursor.parentId] : undefined;
    }
  }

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
    <header className="sticky top-0 z-20 flex h-11 shrink-0 items-center justify-between gap-4 border-b border-black/[0.06] bg-white/95 px-3 backdrop-blur-sm dark:border-white/[0.07] dark:bg-[#191919]/95">
      {/* Left: Sidebar toggle + Breadcrumb Trail */}
      <div className="flex min-w-0 items-center gap-1.5">
        {!sidebarOpen && (
          <button
            type="button"
            onClick={onToggleSidebar}
            aria-label="Open sidebar"
            className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-[#787774] hover:bg-black/[0.06] hover:text-[#37352F] dark:text-[#9B9A97] dark:hover:bg-white/[0.08] dark:hover:text-white"
          >
            <PanelLeft className="h-4 w-4" />
          </button>
        )}

        {activeView === 'home' ? (
          <div className="flex items-center gap-1.5 px-1.5 text-[13.5px] font-medium text-[#37352F] dark:text-[#E6E5E1]">
            <Home className="h-4 w-4 text-[#2383E2]" />
            <span>Home</span>
          </div>
        ) : activeView === 'projects' ? (
          <div className="flex items-center gap-1.5 px-1.5 text-[13.5px] font-medium text-[#37352F] dark:text-[#E6E5E1]">
            <FolderKanban className="h-4 w-4 text-[#0F7B6C] dark:text-[#4DAB9A]" />
            <span>Projects</span>
          </div>
        ) : activeView === 'agent-board' ? (
          <div className="flex items-center gap-1.5 px-1.5 text-[13.5px] font-medium text-[#37352F] dark:text-[#E6E5E1]">
            <Bot className="h-4 w-4 text-[#2383E2]" />
            <span>Agent Handoff Board</span>
          </div>
        ) : activeView === 'github-hub' ? (
          <div className="flex items-center gap-1.5 px-1.5 text-[13.5px] font-medium text-[#37352F] dark:text-[#E6E5E1]">
            <GitBranch className="h-4 w-4 text-[#0F7B6C] dark:text-[#4DAB9A]" />
            <span>GitHub &amp; Actions</span>
          </div>
        ) : activeView === 'enterprise-hub' ? (
          <div className="flex items-center gap-1.5 px-1.5 text-[13.5px] font-medium text-[#37352F] dark:text-[#E6E5E1]">
            <Sliders className="h-4 w-4 text-amber-600 dark:text-amber-400" />
            <span>Automations &amp; Storage</span>
          </div>
        ) : activeView === 'external-databases' ? (
          <div className="flex items-center gap-1.5 px-1.5 text-[13.5px] font-medium text-[#37352F] dark:text-[#E6E5E1]">
            <Network className="h-4 w-4 text-[#0F7B6C] dark:text-[#4DAB9A]" />
            <span>External Databases</span>
          </div>
        ) : activeView === 'guide' ? (
          <div className="flex items-center gap-1.5 px-1.5 text-[13.5px] font-medium text-[#37352F] dark:text-[#E6E5E1]">
            <BookOpen className="h-4 w-4 text-[#2383E2]" />
            <span>Guide &amp; Handbook</span>
          </div>
        ) : activeView === 'discord-bots' ? (
          <div className="flex items-center gap-1.5 px-1.5 text-[13.5px] font-medium text-[#37352F] dark:text-[#E6E5E1]">
            <Bot className="h-4 w-4 text-[#5865F2]" />
            <span>Discord Bots</span>
          </div>
        ) : activeView === 'knowledge-graph' ? (
          <div className="flex items-center gap-1.5 px-1.5 text-[13.5px] font-medium text-[#37352F] dark:text-[#E6E5E1]">
            <GitBranch className="h-4 w-4 text-[#2383E2]" />
            <span>Knowledge Graph</span>
          </div>
        ) : activeView === 'llm-wiki' ? (
          <div className="flex items-center gap-1.5 px-1.5 text-[13.5px] font-medium text-[#37352F] dark:text-[#E6E5E1]">
            <BookMarked className="h-4 w-4 text-[#0F7B6C] dark:text-[#4DAB9A]" />
            <span>LLM Wiki</span>
          </div>
        ) : activeView === 'notebooklm' ? (
          <div className="flex items-center gap-1.5 px-1.5 text-[13.5px] font-medium text-[#37352F] dark:text-[#E6E5E1]">
            <BookOpen className="h-4 w-4 text-[#2383E2]" />
            <span>NotebookLM Library</span>
          </div>
        ) : activeView === 'api-registry' ? (
          <div className="flex items-center gap-1.5 px-1.5 text-[13.5px] font-medium text-[#37352F] dark:text-[#E6E5E1]">
            <Terminal className="h-4 w-4 text-[#D9730D]" />
            <span>API &amp; MCP Registry</span>
          </div>
        ) : activeView === 'daily-notes' ? (
          <div className="flex items-center gap-1.5 px-1.5 text-[13.5px] font-medium text-[#37352F] dark:text-[#E6E5E1]">
            <CalendarDays className="h-4 w-4 text-[#2383E2]" />
            <span>Daily Notes &amp; Timeline</span>
          </div>
        ) : activeView === 'typed-objects' ? (
          <div className="flex items-center gap-1.5 px-1.5 text-[13.5px] font-medium text-[#37352F] dark:text-[#E6E5E1]">
            <Shapes className="h-4 w-4 text-[#0F7B6C] dark:text-[#4DAB9A]" />
            <span>Typed Objects &amp; Schemas</span>
          </div>
        ) : activeView === 'active-project-readiness' ? (
          <div className="flex items-center gap-1.5 px-1.5 text-[13.5px] font-medium text-[#37352F] dark:text-[#E6E5E1]">
            <ShieldCheck className="h-4 w-4 text-[#0F7B6C] dark:text-[#4DAB9A]" />
            <span>Active-Project Readiness</span>
          </div>
        ) : (
          <nav aria-label="Breadcrumb" className="flex min-w-0 items-center gap-1 text-[13.5px]">
            {breadcrumbs.map((crumb, idx) => {
              const isLast = idx === breadcrumbs.length - 1;
              return (
                <React.Fragment key={crumb.id}>
                  {idx > 0 && <span className="text-[#B4B3AE] dark:text-[#555552]">/</span>}
                  <button
                    type="button"
                    onClick={() => onSelectPage(crumb.id)}
                    className={`flex max-w-[180px] items-center gap-1.5 truncate rounded px-1.5 py-0.5 transition-colors hover:bg-black/[0.05] dark:hover:bg-white/[0.07] ${
                      isLast
                        ? 'font-medium text-[#37352F] dark:text-[#E6E5E1]'
                        : 'text-[#787774] dark:text-[#9B9A97]'
                    }`}
                  >
                    <span className="shrink-0 text-sm leading-none">{crumb.icon}</span>
                    <span className="truncate">{crumb.title || 'Untitled'}</span>
                  </button>
                </React.Fragment>
              );
            })}
          </nav>
        )}
      </div>

      {/* Right: Collaborators Presence, Ask AI, Editor/Markdown Switch, Favorite, Theme, Page Menu */}
      <div className="relative flex shrink-0 items-center gap-1.5">
        {/* Live WebSocket Collaborators Presence Cluster */}
        <div className="relative">
          <button
            type="button"
            onClick={() => {
              setNameDraft(displayName);
              setCollabOpen((v) => !v);
            }}
            aria-label="Live collaborators and WebSocket presence"
            className="flex h-7 items-center gap-1.5 rounded-md px-2 text-xs text-[#5A5852] transition-colors hover:bg-black/[0.05] dark:text-[#B4B3AE] dark:hover:bg-white/[0.07]"
          >
            <div className="flex -space-x-1.5">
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
              {collaborators.length === 0 && <Users className="h-3.5 w-3.5 opacity-70" />}
            </div>
            <span className="hidden font-mono text-[11px] tabular-nums sm:inline">
              {wsConnected ? `${Math.max(1, collaborators.length)} live` : 'Local'}
            </span>
          </button>

          {collabOpen && (
            <div
              role="dialog"
              aria-label="Collaborators presence"
              className="absolute right-0 top-9 z-40 w-64 rounded-lg border border-black/[0.1] bg-white p-3 shadow-xl dark:border-white/[0.12] dark:bg-[#252525]"
            >
              <div className="flex items-center justify-between text-xs font-semibold text-[#37352F] dark:text-white">
                <span>Real-Time CRDT Peers</span>
                <span className="font-mono text-[10.5px] font-normal text-[#787774]">
                  {wsConnected ? 'WS Connected' : 'Offline'}
                </span>
              </div>
              <div className="mt-2 space-y-1.5">
                {collaborators.length === 0 ? (
                  <div className="text-xs text-[#787774]">Connecting to /ws/collab...</div>
                ) : (
                  collaborators.map((c) => (
                    <div
                      key={c.clientId}
                      className="flex items-center justify-between gap-2 text-xs"
                    >
                      <span className="flex items-center gap-2 truncate text-[#37352F] dark:text-[#E6E5E1]">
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
                className="mt-3 border-t border-black/[0.07] pt-2.5 dark:border-white/[0.08]"
              >
                <label className="mb-1 block text-[11px] text-[#787774]">Your display name</label>
                <div className="flex gap-1.5">
                  <input
                    type="text"
                    value={nameDraft}
                    onChange={(e) => setNameDraft(e.target.value)}
                    className="h-7 flex-1 rounded border border-black/[0.12] bg-transparent px-2 text-xs outline-none focus:border-[#2383E2] dark:border-white/[0.14]"
                  />
                  <button
                    type="submit"
                    className="h-7 rounded bg-[#37352F] px-2.5 text-[11px] font-medium text-white dark:bg-[#E6E5E1] dark:text-[#191919]"
                  >
                    Save
                  </button>
                </div>
              </form>
            </div>
          )}
        </div>

        {activeView === 'page' && page && (
          <>
            <div className="hidden items-center gap-0.5 sm:flex">
              <button
                type="button"
                data-testid="topbar-undo-btn"
                disabled={!canUndo}
                onClick={onUndo}
                aria-label="Undo last edit"
                title="Undo (⌘Z)"
                className="flex h-7 w-7 items-center justify-center rounded-md text-[#787774] transition-colors hover:bg-black/[0.06] hover:text-[#37352F] disabled:opacity-30 dark:text-[#9B9A97] dark:hover:bg-white/[0.08] dark:hover:text-white"
              >
                <Undo2 className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                data-testid="topbar-redo-btn"
                disabled={!canRedo}
                onClick={onRedo}
                aria-label="Redo edit"
                title="Redo (⌘⇧Z)"
                className="flex h-7 w-7 items-center justify-center rounded-md text-[#787774] transition-colors hover:bg-black/[0.06] hover:text-[#37352F] disabled:opacity-30 dark:text-[#9B9A97] dark:hover:bg-white/[0.08] dark:hover:text-white"
              >
                <Redo2 className="h-3.5 w-3.5" />
              </button>
            </div>

            <button
              type="button"
              data-testid="topbar-split-btn"
              onClick={onToggleSplit}
              aria-label="Toggle side-by-side split view"
              title="Side-by-Side Split View (/split)"
              className={`flex h-7 items-center gap-1 rounded-md border px-2 text-xs font-medium whitespace-nowrap shrink-0 transition-colors ${
                splitActive
                  ? 'border-[#2383E2]/40 bg-[#2383E2]/10 text-[#2383E2]'
                  : 'border-black/[0.09] text-[#5A5852] hover:bg-black/[0.05] hover:text-[#37352F] dark:border-white/[0.12] dark:text-[#B4B3AE] dark:hover:bg-white/[0.07]'
              }`}
            >
              <Columns2 className="h-3.5 w-3.5" />
              <span className="hidden lg:inline">Split</span>
            </button>

            <button
              type="button"
              data-testid="topbar-publish-btn"
              onClick={onOpenPublish}
              aria-label="Share page with collaborators or zero-knowledge link"
              title="Share Page & Collaborators (/publish)"
              className="flex h-7 items-center gap-1 rounded-md border border-[#0F7B6C]/30 bg-[#0F7B6C]/[0.06] px-2 text-xs font-medium text-[#0F7B6C] whitespace-nowrap shrink-0 transition-colors hover:bg-[#0F7B6C]/[0.12] dark:text-[#4DAA95]"
            >
              <GlobeLock className="h-3.5 w-3.5" />
              <span className="hidden md:inline">Share</span>
            </button>

            {onOpenComments && (
              <button
                type="button"
                data-testid="topbar-comments-btn"
                onClick={onOpenComments}
                aria-label="Open inline page comments and decisions"
                title="Decision Comments & Resolved Threads"
                className="flex h-7 items-center gap-1 rounded-md border border-black/[0.09] px-2 text-xs font-medium text-[#5A5852] whitespace-nowrap shrink-0 transition-colors hover:bg-black/[0.05] hover:text-[#37352F] dark:border-white/[0.12] dark:text-[#B4B3AE] dark:hover:bg-white/[0.07] dark:hover:text-[#E6E5E1]"
              >
                <MessageSquare className="h-3.5 w-3.5" />
                <span className="hidden xl:inline">Comments</span>
              </button>
            )}

            <button
              type="button"
              onClick={onOpenAiAssist}
              className="flex h-7 items-center gap-1 rounded-md border border-black/[0.09] px-2.5 text-xs font-medium text-[#37352F] whitespace-nowrap shrink-0 transition-colors hover:bg-black/[0.05] dark:border-white/[0.12] dark:text-[#E6E5E1] dark:hover:bg-white/[0.07]"
            >
              <Sparkles className="h-3.5 w-3.5 text-[#2383E2]" />
              <span className="hidden sm:inline">Ask AI</span>
            </button>

            <button
              type="button"
              data-testid="topbar-history-btn"
              onClick={onOpenHistory}
              aria-label="Page version history"
              title="Page Version History & Diffs"
              className="flex h-7 items-center gap-1 rounded-md border border-black/[0.09] px-2 text-xs font-medium text-[#5A5852] whitespace-nowrap shrink-0 transition-colors hover:bg-black/[0.05] hover:text-[#37352F] dark:border-white/[0.12] dark:text-[#B4B3AE] dark:hover:bg-white/[0.07] dark:hover:text-[#E6E5E1]"
            >
              <History className="h-3.5 w-3.5" />
              <span className="hidden xl:inline">History</span>
            </button>

            {onToggleReadOnly && (
              <button
                type="button"
                data-testid="topbar-readonly-toggle"
                onClick={onToggleReadOnly}
                aria-pressed={Boolean(page.isReadOnly)}
                aria-label={page.isReadOnly ? 'Unlock page for editing' : 'Switch to read-only view'}
                title={page.isReadOnly ? 'Unlock page for editing (/lock)' : 'Read-only view mode (/lock)'}
                className={`flex h-7 items-center gap-1 rounded-md border px-2 text-xs font-medium whitespace-nowrap shrink-0 transition-colors ${
                  page.isReadOnly
                    ? 'border-amber-600/35 bg-amber-500/12 text-amber-800 hover:bg-amber-500/18 dark:border-amber-400/35 dark:bg-amber-500/15 dark:text-amber-300'
                    : 'border-black/[0.09] text-[#5A5852] hover:bg-black/[0.05] hover:text-[#37352F] dark:border-white/[0.12] dark:text-[#B4B3AE] dark:hover:bg-white/[0.07] dark:hover:text-[#E6E5E1]'
                }`}
              >
                {page.isReadOnly ? (
                  <>
                    <Lock className="h-3.5 w-3.5" />
                    <span className="hidden md:inline">Read-Only</span>
                  </>
                ) : (
                  <>
                    <Unlock className="h-3.5 w-3.5" />
                    <span className="hidden xl:inline">Lock</span>
                  </>
                )}
              </button>
            )}

            <div
              role="tablist"
              aria-label="Editor view mode"
              className="flex items-center rounded-md bg-black/[0.045] p-0.5 dark:bg-white/[0.06]"
            >
              <button
                type="button"
                role="tab"
                data-testid="topbar-mode-standard"
                aria-selected={!isCanvasMode && editorMode === 'blocks'}
                onClick={() => {
                  onSetCanvasMode?.('document');
                  onSetEditorMode('blocks');
                }}
                className={`flex items-center gap-1 rounded px-2.5 py-1 text-xs font-medium whitespace-nowrap shrink-0 transition-colors ${
                  !isCanvasMode && editorMode === 'blocks'
                    ? 'bg-white text-[#37352F] shadow-xs dark:bg-[#2E2E2E] dark:text-white'
                    : 'text-[#787774] hover:text-[#37352F] dark:text-[#9B9A97] dark:hover:text-white'
                }`}
              >
                {page.database ? <Table2 className="h-3.5 w-3.5" /> : null}
                {page.database ? 'Table' : 'Blocks'}
              </button>
              <button
                type="button"
                role="tab"
                data-testid="topbar-mode-canvas"
                aria-selected={isCanvasMode}
                onClick={() => onSetCanvasMode?.('canvas')}
                className={`flex items-center gap-1 rounded px-2.5 py-1 text-xs font-medium whitespace-nowrap shrink-0 transition-colors ${
                  isCanvasMode
                    ? 'bg-white text-[#2383E2] shadow-xs dark:bg-[#2E2E2E] dark:text-[#7EB9F0]'
                    : 'text-[#787774] hover:text-[#37352F] dark:text-[#9B9A97] dark:hover:text-white'
                }`}
              >
                <LayoutGrid className="h-3.5 w-3.5" />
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
                }}
                className={`flex items-center gap-1 rounded px-2.5 py-1 text-xs font-medium whitespace-nowrap shrink-0 transition-colors ${
                  !isCanvasMode && editorMode === 'markdown'
                    ? 'bg-white text-[#37352F] shadow-xs dark:bg-[#2E2E2E] dark:text-white'
                    : 'text-[#787774] hover:text-[#37352F] dark:text-[#9B9A97] dark:hover:text-white'
                }`}
              >
                <FileCode2 className="h-3.5 w-3.5" />
                Markdown
              </button>
            </div>

            <button
              type="button"
              onClick={onToggleFavorite}
              aria-label={page.isFavorite ? 'Remove page from favorites' : 'Add page to favorites'}
              className="flex h-7 w-7 items-center justify-center rounded-md text-[#787774] hover:bg-black/[0.06] hover:text-[#37352F] dark:text-[#9B9A97] dark:hover:bg-white/[0.08] dark:hover:text-white"
            >
              <Star
                className={`h-4 w-4 ${page.isFavorite ? 'fill-amber-400 text-amber-500' : ''}`}
              />
            </button>
          </>
        )}

        <InboxPopover
          refreshTick={inboxRefreshTick}
          externalOpenTick={externalOpenInboxTick}
          onSelectPage={onSelectPage}
        />

        {/* Account Menu / Sign In Trigger */}
        <div className="relative">
          {authUser ? (
            <button
              type="button"
              data-testid="topbar-account-btn"
              onClick={() => {
                setAccountOpen((v) => !v);
                setMenuOpen(false);
                setCollabOpen(false);
              }}
              aria-label={`Account menu for ${authUser.displayName}`}
              className="flex h-7 items-center gap-1.5 rounded-md border border-black/[0.09] px-2 text-xs font-medium text-[#37352F] whitespace-nowrap shrink-0 transition-colors hover:bg-black/[0.05] dark:border-white/[0.12] dark:text-[#E6E5E1] dark:hover:bg-white/[0.07]"
            >
              <span
                className="flex h-4 w-4 items-center justify-center rounded-full text-[10px] font-semibold text-white"
                style={{ backgroundColor: authUser.avatarColor }}
              >
                {authUser.displayName.slice(0, 1).toUpperCase()}
              </span>
              <span className="hidden max-w-[110px] truncate xl:inline">{authUser.displayName}</span>
            </button>
          ) : (
            onOpenAuth && (
              <button
                type="button"
                data-testid="topbar-signin-btn"
                onClick={onOpenAuth}
                className="flex h-7 items-center gap-1 rounded-md border border-black/[0.1] px-2 text-xs font-medium text-[#37352F] whitespace-nowrap shrink-0 transition-colors hover:bg-black/[0.05] dark:border-white/[0.12] dark:text-[#E6E5E1] dark:hover:bg-white/[0.07]"
              >
                <LogIn className="h-3.5 w-3.5 text-[#2383E2]" />
                <span className="hidden sm:inline">Sign In</span>
              </button>
            )
          )}

          {accountOpen && authUser && (
            <div
              role="dialog"
              aria-label="Account settings"
              data-testid="topbar-account-popover"
              className="absolute right-0 top-9 z-40 w-72 rounded-lg border border-black/[0.1] bg-white p-3.5 shadow-xl dark:border-white/[0.12] dark:bg-[#252525]"
            >
              <div className="flex items-center gap-2.5">
                <span
                  className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-xs font-semibold text-white"
                  style={{ backgroundColor: authUser.avatarColor }}
                >
                  {authUser.displayName.slice(0, 1).toUpperCase()}
                </span>
                <div className="min-w-0">
                  <div className="truncate text-xs font-semibold text-[#37352F] dark:text-white">
                    {authUser.displayName}
                  </div>
                  <div className="truncate text-[11px] text-[#787774]">{authUser.email}</div>
                </div>
              </div>
              <div className="mt-2 text-[11px] text-[#787774]">
                Role: <span className="font-medium capitalize text-[#37352F] dark:text-[#E6E5E1]">{authUser.role}</span> · Salted password account
              </div>

              {onChangePassword && (
                <div className="mt-3 border-t border-black/[0.07] pt-2.5 dark:border-white/[0.08]">
                  <button
                    type="button"
                    onClick={() => {
                      setShowPwForm((v) => !v);
                      setPwFeedback(null);
                    }}
                    className="flex w-full items-center gap-2 rounded px-1.5 py-1 text-left text-xs text-[#37352F] hover:bg-black/[0.04] dark:text-[#E6E5E1] dark:hover:bg-white/[0.06]"
                  >
                    <KeyRound className="h-3.5 w-3.5 text-[#787774]" />
                    Change Password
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
                      className="mt-2 space-y-2"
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
                        placeholder="New password (8+ chars, number)"
                        className="h-7 w-full rounded border border-black/[0.12] bg-transparent px-2 text-xs outline-none focus:border-[#2383E2] dark:border-white/[0.14]"
                      />
                      {pwFeedback && <div className="text-[11px] text-[#2383E2]">{pwFeedback}</div>}
                      <button
                        type="submit"
                        className="h-7 w-full rounded bg-[#37352F] text-xs font-medium text-white dark:bg-[#E6E5E1] dark:text-[#191919]"
                      >
                        Save New Password
                      </button>
                    </form>
                  )}
                </div>
              )}

              {onLogout && (
                <div className="mt-2.5 border-t border-black/[0.07] pt-2 dark:border-white/[0.08]">
                  <button
                    type="button"
                    data-testid="topbar-signout-btn"
                    onClick={() => {
                      setAccountOpen(false);
                      onLogout();
                    }}
                    className="flex w-full items-center gap-2 rounded px-1.5 py-1.5 text-left text-xs font-medium text-red-600 hover:bg-red-50 dark:text-red-400 dark:hover:bg-red-950/40"
                  >
                    <LogOut className="h-3.5 w-3.5" />
                    Sign Out
                  </button>
                </div>
              )}
            </div>
          )}
        </div>

        <button
          type="button"
          onClick={onToggleDarkMode}
          aria-label={darkMode ? 'Switch to light mode' : 'Switch to dark mode'}
          className="flex h-7 w-7 items-center justify-center rounded-md text-[#787774] hover:bg-black/[0.06] hover:text-[#37352F] dark:text-[#9B9A97] dark:hover:bg-white/[0.08] dark:hover:text-white"
        >
          {darkMode ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
        </button>

        {activeView === 'page' && page && (
          <>
            <button
              type="button"
              onClick={() => setMenuOpen((o) => !o)}
              aria-label="Page options and typography"
              aria-expanded={menuOpen}
              className="flex h-7 w-7 items-center justify-center rounded-md text-[#787774] hover:bg-black/[0.06] hover:text-[#37352F] dark:text-[#9B9A97] dark:hover:bg-white/[0.08] dark:hover:text-white"
            >
              <MoreHorizontal className="h-4 w-4" />
            </button>

            {menuOpen && (
              <div
                role="menu"
                className="absolute right-0 top-9 z-40 w-64 rounded-lg border border-black/[0.1] bg-white p-2 shadow-xl dark:border-white/[0.12] dark:bg-[#252525]"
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
                      className={`flex flex-col items-center rounded-md border px-2 py-1.5 text-center transition-colors ${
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
                    <LayoutGrid className="h-3.5 w-3.5 text-[#2383E2]" />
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

                {onToggleReadOnly && (
                  <label className="flex cursor-pointer items-start justify-between gap-2 rounded px-2 py-1.5 text-xs text-[#37352F] hover:bg-black/[0.04] dark:text-[#E6E5E1] dark:hover:bg-white/[0.06]">
                    <span className="flex items-start gap-1.5">
                      <Lock className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-600 dark:text-amber-400" />
                      <span className="flex flex-col">
                        <span>Read-only mode</span>
                        <span className="text-[10.5px] leading-snug text-[#787774] dark:text-[#9B9A97]">
                          Disables block, table &amp; canvas editing controls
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
                  <span className="flex items-start gap-1.5">
                    <Shield className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#787774]" />
                    <span className="flex flex-col">
                      <span>Allow MCP / API access</span>
                      <span className="text-[10.5px] leading-snug text-[#787774] dark:text-[#9B9A97]">
                        {page.mcpExposed
                          ? 'Sends plaintext page content to server agent index'
                          : 'Client-encrypted only · never sent to agent index'}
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
                    <Pin className="h-3.5 w-3.5" />
                    {page.isPinnedProject ? 'Unpin from Projects' : 'Pin to Projects'}
                  </button>
                )}
                <button
                  type="button"
                  onClick={handleExportMd}
                  className="flex w-full items-center gap-2 rounded px-2 py-1.5 text-left text-xs text-[#37352F] hover:bg-black/[0.05] dark:text-[#E6E5E1] dark:hover:bg-white/[0.06]"
                >
                  <Download className="h-3.5 w-3.5" />
                  Export as Markdown (.md)
                </button>
                {!page.isReadOnly && (
                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    className="flex w-full items-center gap-2 rounded px-2 py-1.5 text-left text-xs text-[#37352F] hover:bg-black/[0.05] dark:text-[#E6E5E1] dark:hover:bg-white/[0.06]"
                  >
                    <Upload className="h-3.5 w-3.5" />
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
                  <Copy className="h-3.5 w-3.5" />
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
        )}
      </div>
    </header>
  );
}
