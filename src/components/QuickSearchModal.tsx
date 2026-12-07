import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  Columns2,
  CornerDownLeft,
  Database,
  FilePlus2,
  FolderInput,
  GitBranch,
  GlobeLock,
  HelpCircle,
  Keyboard,
  Layers,
  Lock,
  Moon,
  Search,
  Settings,
  Shield,
  Tag,
  Terminal,
  Upload,
  X,
  Zap,
} from 'lucide-react';
import type { NotionPage } from '../types/notion';
import {
  buildEncryptedSearchIndex,
  parseSearchQuery,
  searchEncryptedIndex,
} from '../lib/encryptedSearch';
import {
  filterShortcuts,
  isHelpCommandQuery,
  KEYBOARD_SHORTCUTS,
  SHORTCUT_CATEGORY_META,
  type ShortcutCategory,
} from '../lib/keyboardShortcuts';
import {
  COMMAND_ACTIONS,
  filterCommandActions,
  getValidMoveTargets,
  isSlashCommandQuery,
  type CommandAction,
  type CommandActionId,
} from '../lib/commandActions';
import { collectWorkspaceTagStats } from '../lib/pageTags';

interface QuickSearchModalProps {
  isOpen: boolean;
  initialMode?: 'search' | 'help';
  initialTag?: string | null;
  pages: Record<string, NotionPage>;
  activePage?: NotionPage | null;
  onClose: () => void;
  onSelectPage: (pageId: string) => void;
  onCreatePage: (pageType: 'page' | 'database') => void;
  onToggleDarkMode: () => void;
  onOpenSettings: (tab: 'mcp' | 'routes' | 'vault') => void;
  onExecuteCommand?: (
    actionId: CommandActionId,
    payload?: { targetParentId?: string | null }
  ) => void;
}

const CATEGORY_LABELS: Record<CommandAction['category'], string> = {
  page: 'Page',
  workspace: 'Workspace',
  view: 'View',
  history: 'History',
  share: 'Share',
};

export function QuickSearchModal({
  isOpen,
  initialMode = 'search',
  initialTag = null,
  pages,
  activePage = null,
  onClose,
  onSelectPage,
  onCreatePage,
  onToggleDarkMode,
  onOpenSettings,
  onExecuteCommand,
}: QuickSearchModalProps) {
  const [mode, setMode] = useState<'search' | 'help' | 'move_target'>(initialMode);
  const [query, setQuery] = useState('');
  const [moveFilter, setMoveFilter] = useState('');
  const [helpQuery, setHelpQuery] = useState('');
  const [helpCategory, setHelpCategory] = useState<ShortcutCategory | 'all'>('all');
  const [typeFilter, setTypeFilter] = useState<'all' | 'page' | 'database'>('all');
  const [selectedTag, setSelectedTag] = useState<string | null>(initialTag);
  const [showAllTags, setShowAllTags] = useState(false);
  const [activeCommandIdx, setActiveCommandIdx] = useState(0);
  const [activeMoveIdx, setActiveMoveIdx] = useState(0);

  const inputRef = useRef<HTMLInputElement | null>(null);
  const moveInputRef = useRef<HTMLInputElement | null>(null);
  const helpInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (isOpen) {
      setMode(initialMode);
      setQuery('');
      setMoveFilter('');
      setHelpQuery('');
      setHelpCategory('all');
      setTypeFilter('all');
      setSelectedTag(initialTag ?? null);
      setShowAllTags(false);
      setActiveCommandIdx(0);
      setActiveMoveIdx(0);
      requestAnimationFrame(() => {
        if (initialMode === 'help') {
          helpInputRef.current?.focus();
        } else {
          inputRef.current?.focus();
        }
      });
    }
  }, [isOpen, initialMode, initialTag]);

  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        if (mode === 'move_target') {
          setMode('search');
          requestAnimationFrame(() => inputRef.current?.focus());
        } else if (mode === 'help' && initialMode === 'search') {
          setMode('search');
          requestAnimationFrame(() => inputRef.current?.focus());
        } else {
          onClose();
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, mode, initialMode, onClose]);

  const openHelpMode = () => {
    setMode('help');
    setHelpQuery('');
    setHelpCategory('all');
    requestAnimationFrame(() => helpInputRef.current?.focus());
  };

  const openMoveTargetMode = () => {
    if (!activePage) return;
    setMode('move_target');
    setMoveFilter('');
    setActiveMoveIdx(0);
    requestAnimationFrame(() => moveInputRef.current?.focus());
  };

  const isCommandMode = useMemo(() => isSlashCommandQuery(query), [query]);

  const matchingCommands = useMemo(() => {
    if (!isCommandMode) return [];
    return filterCommandActions(query, Boolean(activePage));
  }, [isCommandMode, query, activePage]);

  useEffect(() => {
    setActiveCommandIdx(0);
  }, [query]);

  const moveTargets = useMemo(() => {
    if (!activePage) return [];
    const valid = getValidMoveTargets(pages, activePage.id);
    const q = moveFilter.trim().toLowerCase();
    const filtered = q
      ? valid.filter((p) => p.title.toLowerCase().includes(q))
      : valid;
    const rootOption: { id: string | null; title: string; icon: string; subtitle: string } = {
      id: null,
      title: 'Workspace Root (Top Level)',
      icon: '🏠',
      subtitle: 'Move page to top-level sidebar',
    };
    const items = [
      ...(q && !'workspace root top level'.includes(q) ? [] : [rootOption]),
      ...filtered.map((p) => ({
        id: p.id,
        title: p.title || 'Untitled',
        icon: p.icon || '📄',
        subtitle: p.pageType === 'database' ? 'Database parent' : 'Nest inside page',
      })),
    ];
    return items;
  }, [activePage, pages, moveFilter]);

  useEffect(() => {
    setActiveMoveIdx(0);
  }, [moveFilter]);

  // Purely client-side inverted search index over decrypted pages, blocks, DB cells & #tags
  const searchIndex = useMemo(() => buildEncryptedSearchIndex(pages), [pages]);
  const tagStats = useMemo(() => collectWorkspaceTagStats(pages), [pages]);

  const parsedQuery = useMemo(
    () => parseSearchQuery(isCommandMode ? '' : query),
    [isCommandMode, query]
  );

  const results = useMemo(
    () =>
      searchEncryptedIndex(searchIndex, isCommandMode ? '' : query, {
        type: typeFilter,
        tag: selectedTag,
      }),
    [searchIndex, isCommandMode, query, typeFilter, selectedTag]
  );

  const showHelpCommand = useMemo(
    () => !isCommandMode && isHelpCommandQuery(query),
    [isCommandMode, query]
  );

  const filteredShortcuts = useMemo(
    () => filterShortcuts(KEYBOARD_SHORTCUTS, helpQuery, helpCategory),
    [helpQuery, helpCategory]
  );

  const groupedShortcuts = useMemo(() => {
    return SHORTCUT_CATEGORY_META.map((cat) => ({
      ...cat,
      items: filteredShortcuts.filter((s) => s.category === cat.id),
    })).filter((group) => group.items.length > 0);
  }, [filteredShortcuts]);

  const runCommandAction = (cmd: CommandAction) => {
    if (cmd.id === 'help') {
      openHelpMode();
      return;
    }
    if (cmd.id === 'move') {
      openMoveTargetMode();
      return;
    }
    if (cmd.id === 'new-page') {
      onCreatePage('page');
      onClose();
      return;
    }
    if (cmd.id === 'new-db') {
      onCreatePage('database');
      onClose();
      return;
    }
    onExecuteCommand?.(cmd.id);
    onClose();
  };

  if (!isOpen) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center bg-black/35 px-4 pt-[9vh]"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-label={
          mode === 'help'
            ? 'Keyboard shortcuts and help'
            : mode === 'move_target'
              ? 'Move page to destination'
              : 'Quick search and command actions'
        }
        data-testid="quick-search-modal"
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-2xl overflow-hidden rounded-xl border border-black/[0.1] bg-white shadow-2xl dark:border-white/[0.12] dark:bg-[#222222]"
      >
        {mode === 'move_target' && activePage ? (
          <div data-testid="quick-search-move-picker">
            <div className="flex items-center gap-3 border-b border-black/[0.08] px-4 py-3 dark:border-white/[0.08]">
              <button
                type="button"
                onClick={() => {
                  setMode('search');
                  requestAnimationFrame(() => inputRef.current?.focus());
                }}
                aria-label="Back to commands"
                className="flex items-center gap-1 rounded-md px-2 py-1 text-xs font-medium text-[#5C5A54] transition-colors hover:bg-black/[0.06] hover:text-[#37352F] dark:text-[#A3A29E] dark:hover:bg-white/[0.08] dark:hover:text-white"
              >
                <ArrowLeft className="h-3.5 w-3.5" />
                <span>Commands</span>
              </button>
              <span className="h-4 w-px bg-black/[0.08] dark:bg-white/[0.1]" />
              <FolderInput className="h-4 w-4 shrink-0 text-[#2383E2]" />
              <input
                ref={moveInputRef}
                type="text"
                data-testid="move-target-filter-input"
                aria-label="Filter destination pages"
                value={moveFilter}
                onChange={(e) => setMoveFilter(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'ArrowDown') {
                    e.preventDefault();
                    setActiveMoveIdx((i) => (i + 1) % Math.max(1, moveTargets.length));
                  } else if (e.key === 'ArrowUp') {
                    e.preventDefault();
                    setActiveMoveIdx(
                      (i) => (i - 1 + Math.max(1, moveTargets.length)) % Math.max(1, moveTargets.length)
                    );
                  } else if (e.key === 'Enter' && moveTargets[activeMoveIdx]) {
                    e.preventDefault();
                    onExecuteCommand?.('move', { targetParentId: moveTargets[activeMoveIdx].id });
                    onClose();
                  }
                }}
                placeholder={`Move "${activePage.title}" into...`}
                className="flex-1 bg-transparent text-sm text-[#37352F] outline-none placeholder:text-[#9B9A97] dark:text-[#E6E5E1]"
              />
              <button
                type="button"
                onClick={onClose}
                aria-label="Close move picker"
                className="rounded p-1 text-[#787774] hover:bg-black/[0.06] dark:hover:bg-white/[0.08]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="border-b border-black/[0.06] bg-[#FBFBFA] px-4 py-2 text-xs text-[#787774] dark:border-white/[0.07] dark:bg-[#1E1E1E]">
              Moving <span className="font-semibold text-[#37352F] dark:text-white">{activePage.icon} {activePage.title}</span> — circular descendants are automatically excluded.
            </div>

            <div className="max-h-[52vh] overflow-y-auto p-2">
              {moveTargets.length === 0 ? (
                <div className="py-8 text-center text-xs text-[#787774]">
                  No valid destination pages match &ldquo;{moveFilter}&rdquo;.
                </div>
              ) : (
                <div className="space-y-0.5">
                  {moveTargets.map((target, idx) => (
                    <button
                      key={target.id ?? '__root__'}
                      type="button"
                      data-testid={`move-target-${target.id ?? 'root'}`}
                      onMouseEnter={() => setActiveMoveIdx(idx)}
                      onClick={() => {
                        onExecuteCommand?.('move', { targetParentId: target.id });
                        onClose();
                      }}
                      className={`flex w-full items-center justify-between gap-3 rounded-md px-3 py-2 text-left transition-colors ${
                        idx === activeMoveIdx
                          ? 'bg-[#2383E2]/12 text-[#2383E2] dark:bg-[#2383E2]/20'
                          : 'text-[#37352F] hover:bg-black/[0.05] dark:text-[#E6E5E1] dark:hover:bg-white/[0.07]'
                      }`}
                    >
                      <div className="flex min-w-0 items-center gap-2.5">
                        <span className="text-base leading-none">{target.icon}</span>
                        <div className="min-w-0">
                          <div className="truncate text-[13.5px] font-medium">{target.title}</div>
                          <div className="text-[11px] text-[#787774]">{target.subtitle}</div>
                        </div>
                      </div>
                      {idx === activeMoveIdx && (
                        <span className="inline-flex items-center gap-1 font-mono text-[10.5px] text-[#2383E2]">
                          Move <CornerDownLeft className="h-3 w-3" />
                        </span>
                      )}
                    </button>
                  ))}
                </div>
              )}
            </div>
          </div>
        ) : mode === 'help' ? (
          <div data-testid="quick-search-help-view">
            {/* Help Header */}
            <div className="flex items-center gap-3 border-b border-black/[0.08] px-4 py-3 dark:border-white/[0.08]">
              <button
                type="button"
                data-testid="help-back-to-search-btn"
                onClick={() => {
                  setMode('search');
                  requestAnimationFrame(() => inputRef.current?.focus());
                }}
                aria-label="Back to quick search"
                className="flex items-center gap-1 rounded-md px-2 py-1 text-xs font-medium text-[#5C5A54] transition-colors hover:bg-black/[0.06] hover:text-[#37352F] dark:text-[#A3A29E] dark:hover:bg-white/[0.08] dark:hover:text-white"
              >
                <ArrowLeft className="h-3.5 w-3.5" />
                <span>Search</span>
              </button>
              <span className="h-4 w-px bg-black/[0.08] dark:bg-white/[0.1]" />
              <Keyboard className="h-4 w-4 shrink-0 text-[#2383E2]" />
              <input
                ref={helpInputRef}
                type="text"
                data-testid="help-shortcuts-filter-input"
                aria-label="Filter keyboard shortcuts"
                value={helpQuery}
                onChange={(e) => setHelpQuery(e.target.value)}
                placeholder="Filter keyboard shortcuts (e.g. marquee, shift, bold, slash)..."
                className="flex-1 bg-transparent text-sm text-[#37352F] outline-none placeholder:text-[#9B9A97] dark:text-[#E6E5E1]"
              />
              <button
                type="button"
                onClick={onClose}
                aria-label="Close help"
                className="rounded p-1 text-[#787774] hover:bg-black/[0.06] dark:hover:bg-white/[0.08]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {/* Category Filter Tabs */}
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-black/[0.06] bg-[#FBFBFA] px-4 py-2 dark:border-white/[0.07] dark:bg-[#1E1E1E]">
              <div className="flex flex-wrap items-center gap-1">
                <button
                  type="button"
                  onClick={() => setHelpCategory('all')}
                  className={`rounded px-2 py-0.5 text-[11px] font-medium transition-colors whitespace-nowrap shrink-0 ${
                    helpCategory === 'all'
                      ? 'bg-[#37352F] text-white dark:bg-[#E6E5E1] dark:text-[#191919]'
                      : 'text-[#787774] hover:bg-black/[0.05] dark:hover:bg-white/[0.06]'
                  }`}
                >
                  All ({KEYBOARD_SHORTCUTS.length})
                </button>
                {SHORTCUT_CATEGORY_META.map((cat) => (
                  <button
                    key={cat.id}
                    type="button"
                    onClick={() => setHelpCategory(cat.id)}
                    className={`rounded px-2 py-0.5 text-[11px] font-medium transition-colors whitespace-nowrap shrink-0 ${
                      helpCategory === cat.id
                        ? 'bg-[#37352F] text-white dark:bg-[#E6E5E1] dark:text-[#191919]'
                        : 'text-[#787774] hover:bg-black/[0.05] dark:hover:bg-white/[0.06]'
                    }`}
                  >
                    {cat.label}
                  </button>
                ))}
              </div>
              <span className="font-mono text-[10.5px] tabular-nums text-[#787774]">
                {filteredShortcuts.length} shortcuts
              </span>
            </div>

            {/* Shortcuts Directory List */}
            <div className="max-h-[58vh] overflow-y-auto px-4 py-3">
              {groupedShortcuts.length === 0 ? (
                <div className="py-8 text-center text-xs text-[#787774]">
                  No keyboard shortcuts match &ldquo;{helpQuery}&rdquo;.
                </div>
              ) : (
                <div className="space-y-5">
                  {groupedShortcuts.map((group) => (
                    <section key={group.id}>
                      <h3 className="mb-2 text-[11px] font-semibold tracking-wide text-[#787774]">
                        {group.label}
                      </h3>
                      <div className="divide-y divide-black/[0.06] rounded-lg border border-black/[0.08] bg-white dark:divide-white/[0.06] dark:border-white/[0.09] dark:bg-[#1E1E1E]">
                        {group.items.map((item) => (
                          <div
                            key={item.id}
                            data-testid={`shortcut-row-${item.id}`}
                            className="flex items-center justify-between gap-4 px-3 py-2.5"
                          >
                            <div className="min-w-0 flex-1">
                              <div className="text-[13px] font-medium text-[#37352F] dark:text-[#ECEBE8]">
                                {item.label}
                              </div>
                              <div className="mt-0.5 text-[11.5px] text-[#787774] dark:text-[#9B9A97]">
                                {item.description}
                              </div>
                            </div>
                            <div className="flex shrink-0 items-center gap-1">
                              {item.keys.map((keyPart, idx) => (
                                <React.Fragment key={`${item.id}-${idx}`}>
                                  {idx > 0 && (
                                    <span className="text-[10px] text-[#9B9A97]" aria-hidden="true">
                                      +
                                    </span>
                                  )}
                                  <kbd className="rounded border border-black/[0.12] bg-[#F7F6F3] px-1.5 py-0.5 font-mono text-[11px] font-medium text-[#37352F] shadow-[0_1px_0_rgba(0,0,0,0.06)] dark:border-white/[0.14] dark:bg-[#2A2A2A] dark:text-[#E6E5E1]">
                                    {keyPart}
                                  </kbd>
                                </React.Fragment>
                              ))}
                            </div>
                          </div>
                        ))}
                      </div>
                    </section>
                  ))}
                </div>
              )}
            </div>

            {/* Footer Tip */}
            <div className="flex items-center justify-between border-t border-black/[0.07] bg-[#FBFBFA] px-4 py-2 text-[11px] text-[#787774] dark:border-white/[0.08] dark:bg-[#1D1D1D]">
              <span>Tip: Type &ldquo;/move&rdquo;, &ldquo;/convert&rdquo;, or &ldquo;help&rdquo; in Quick Search anytime</span>
              <span>Esc to return</span>
            </div>
          </div>
        ) : (
          <>
            <div className="flex items-center gap-3 border-b border-black/[0.08] px-4 py-3 dark:border-white/[0.08]">
              {isCommandMode ? (
                <Terminal className="h-4 w-4 shrink-0 text-[#2383E2]" />
              ) : (
                <Search className="h-4 w-4 shrink-0 text-[#787774]" />
              )}
              <input
                ref={inputRef}
                type="text"
                data-testid="quick-search-input"
                aria-label="Search decrypted pages, #tags, or type a slash command"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (isCommandMode) {
                    if (e.key === 'ArrowDown') {
                      e.preventDefault();
                      setActiveCommandIdx((i) => (i + 1) % Math.max(1, matchingCommands.length));
                      return;
                    }
                    if (e.key === 'ArrowUp') {
                      e.preventDefault();
                      setActiveCommandIdx(
                        (i) =>
                          (i - 1 + Math.max(1, matchingCommands.length)) %
                          Math.max(1, matchingCommands.length)
                      );
                      return;
                    }
                    if (e.key === 'Enter' && matchingCommands[activeCommandIdx]) {
                      e.preventDefault();
                      runCommandAction(matchingCommands[activeCommandIdx]);
                      return;
                    }
                  }
                  if (e.key === 'Enter' && showHelpCommand) {
                    e.preventDefault();
                    openHelpMode();
                  }
                }}
                placeholder="Search pages, #tags, or type /mindmap, /edgeless, /move, /split..."
                className="flex-1 bg-transparent text-sm text-[#37352F] outline-none placeholder:text-[#9B9A97] dark:text-[#E6E5E1]"
              />
              {isCommandMode ? (
                <span className="hidden items-center gap-1 font-mono text-[10px] text-[#2383E2] sm:inline-flex">
                  Command Mode ({matchingCommands.length})
                </span>
              ) : (
                <span
                  title="Indexed locally in memory over decrypted blocks — zero plaintext sent to server"
                  className="hidden items-center gap-1 font-mono text-[10px] text-[#0F7B6C] sm:inline-flex dark:text-[#4DAA95]"
                >
                  <Lock className="h-3 w-3" />
                  Local E2EE Index
                </span>
              )}
              <button
                type="button"
                onClick={onClose}
                aria-label="Close search"
                className="rounded p-1 text-[#787774] hover:bg-black/[0.06] dark:hover:bg-white/[0.08]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {/* Filter Bar (hidden in /command mode, replaced with quick command chips) */}
            {isCommandMode ? (
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-black/[0.06] bg-[#FBFBFA] px-4 py-2 text-[11px] text-[#787774] dark:border-white/[0.07] dark:bg-[#1E1E1E]">
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="font-medium text-[#37352F] dark:text-[#E6E5E1]">
                    Command Actions
                  </span>
                  <span>·</span>
                  <span>Use ↑↓ and Enter to execute directly from keyboard</span>
                </div>
                {activePage && (
                  <span className="truncate font-mono text-[10.5px] text-[#5C5A54] dark:text-[#A3A29E]">
                    Target: {activePage.icon} {activePage.title}
                  </span>
                )}
              </div>
            ) : (
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-black/[0.06] bg-[#FBFBFA] px-4 py-2 dark:border-white/[0.07] dark:bg-[#1E1E1E]">
                <div className="flex items-center gap-1">
                  {(['all', 'page', 'database'] as const).map((t) => (
                    <button
                      key={t}
                      type="button"
                      onClick={() => setTypeFilter(t)}
                      className={`rounded px-2 py-0.5 text-[11px] font-medium capitalize transition-colors ${
                        typeFilter === t
                          ? 'bg-[#37352F] text-white dark:bg-[#E6E5E1] dark:text-[#191919]'
                          : 'text-[#787774] hover:bg-black/[0.05] dark:hover:bg-white/[0.06]'
                      }`}
                    >
                      {t === 'all' ? 'All' : t === 'page' ? 'Pages' : 'Databases'}
                    </button>
                  ))}
                  <button
                    type="button"
                    data-testid="quick-search-slash-trigger"
                    onClick={() => {
                      setQuery('/');
                      requestAnimationFrame(() => inputRef.current?.focus());
                    }}
                    className="ml-1 rounded px-2 py-0.5 font-mono text-[11px] font-medium text-[#2383E2] transition-colors hover:bg-[#2383E2]/10"
                  >
                    / Commands ({COMMAND_ACTIONS.length})
                  </button>
                </div>

                {tagStats.length > 0 && (
                  <div data-testid="quick-search-tags-bar" className="flex flex-wrap items-center gap-1">
                    <Tag className="h-3 w-3 text-[#787774]" />
                    {(showAllTags ? tagStats : tagStats.slice(0, 8)).map((item) => {
                      const active = selectedTag === item.tag;
                      return (
                        <button
                          key={item.tag}
                          type="button"
                          data-testid={`quick-search-tag-${item.tag}`}
                          onClick={() => setSelectedTag(active ? null : item.tag)}
                          className={`inline-flex items-center gap-1 rounded px-1.5 py-0.5 font-mono text-[10.5px] transition-colors ${
                            active
                              ? 'bg-[#2383E2] text-white'
                              : 'text-[#5C5A54] hover:bg-black/[0.06] dark:text-[#A3A29E] dark:hover:bg-white/[0.08]'
                          }`}
                        >
                          <span>#{item.tag}</span>
                          <span className={`text-[9.5px] tabular-nums ${active ? 'text-white/80' : 'text-[#9B9A97]'}`}>
                            {item.count}
                          </span>
                        </button>
                      );
                    })}
                    {tagStats.length > 8 && (
                      <button
                        type="button"
                        onClick={() => setShowAllTags((v) => !v)}
                        className="rounded px-1.5 py-0.5 text-[10.5px] font-medium text-[#2383E2] hover:bg-[#2383E2]/10"
                      >
                        {showAllTags ? 'Less' : `+${tagStats.length - 8} more`}
                      </button>
                    )}
                    {selectedTag && (
                      <button
                        type="button"
                        data-testid="quick-search-tag-clear"
                        onClick={() => setSelectedTag(null)}
                        className="rounded px-1.5 py-0.5 text-[10.5px] text-[#787774] hover:bg-black/[0.06] dark:hover:bg-white/[0.08]"
                      >
                        Clear
                      </button>
                    )}
                  </div>
                )}
              </div>
            )}

            <div className="max-h-[58vh] overflow-y-auto p-2">
              {/* SLASH COMMAND MODE */}
              {isCommandMode ? (
                <div data-testid="quick-search-command-list">
                  {matchingCommands.length === 0 ? (
                    <div className="px-3 py-8 text-center text-xs text-[#787774]">
                      No command matches &ldquo;{query}&rdquo;. Try <code className="font-mono">/move</code>,{' '}
                      <code className="font-mono">/convert</code>, <code className="font-mono">/split</code>,{' '}
                      <code className="font-mono">/graph</code>, or <code className="font-mono">/publish</code>.
                    </div>
                  ) : (
                    <div className="space-y-0.5">
                      {matchingCommands.map((cmd, idx) => (
                        <button
                          key={cmd.id}
                          type="button"
                          data-testid={`command-action-${cmd.id}`}
                          onMouseEnter={() => setActiveCommandIdx(idx)}
                          onClick={() => runCommandAction(cmd)}
                          className={`flex w-full items-center justify-between gap-3 rounded-lg px-3 py-2 text-left transition-colors ${
                            idx === activeCommandIdx
                              ? 'bg-[#2383E2]/10 text-[#37352F] ring-1 ring-[#2383E2]/25 dark:bg-[#2383E2]/18 dark:text-white'
                              : 'text-[#37352F] hover:bg-black/[0.05] dark:text-[#E6E5E1] dark:hover:bg-white/[0.07]'
                          }`}
                        >
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center gap-2">
                              <span className="font-mono text-xs font-semibold text-[#2383E2]">
                                {cmd.command}
                              </span>
                              <span className="text-[13.5px] font-medium">{cmd.label}</span>
                            </div>
                            <div className="mt-0.5 truncate text-xs text-[#787774] dark:text-[#9B9A97]">
                              {cmd.description}
                            </div>
                          </div>
                          <div className="flex shrink-0 items-center gap-2">
                            <span className="text-[10.5px] text-[#9B9A97]">
                              {CATEGORY_LABELS[cmd.category]}
                            </span>
                            {cmd.shortcut && (
                              <kbd className="rounded border border-black/[0.1] bg-[#F7F6F3] px-1.5 py-0.5 font-mono text-[10.5px] text-[#5C5A54] dark:border-white/[0.12] dark:bg-[#2B2B2B] dark:text-[#C8C7C3]">
                                {cmd.shortcut}
                              </kbd>
                            )}
                          </div>
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              ) : (
                <>
                  {/* Highlighted Help Command Match */}
                  {showHelpCommand && (
                    <div className="mb-2 border-b border-black/[0.07] pb-2 dark:border-white/[0.08]">
                      <div className="px-2.5 py-1 text-[11px] font-medium text-[#2383E2]">
                        Command Match
                      </div>
                      <button
                        type="button"
                        data-testid="quick-search-help-command"
                        onClick={openHelpMode}
                        className="flex w-full items-center justify-between gap-3 rounded-lg border border-[#2383E2]/25 bg-[#2383E2]/[0.07] px-3 py-2.5 text-left transition-colors hover:bg-[#2383E2]/[0.12]"
                      >
                        <div className="flex items-center gap-2.5">
                          <HelpCircle className="h-4 w-4 shrink-0 text-[#2383E2]" />
                          <div>
                            <div className="text-[13.5px] font-semibold text-[#37352F] dark:text-white">
                              Help — Keyboard Shortcuts &amp; Multi-Select Guide
                            </div>
                            <div className="text-xs text-[#5C5A54] dark:text-[#A3A29E]">
                              View all {KEYBOARD_SHORTCUTS.length} navigation, multi-block selection, and Markdown shortcuts
                            </div>
                          </div>
                        </div>
                        <kbd className="shrink-0 rounded border border-black/[0.12] bg-white px-2 py-0.5 font-mono text-[11px] text-[#37352F] dark:border-white/[0.15] dark:bg-[#2B2B2B] dark:text-[#E6E5E1]">
                          Enter ↵
                        </kbd>
                      </button>
                    </div>
                  )}

                  <div className="flex items-center justify-between px-2.5 py-1 text-[11px] font-medium text-[#787774]">
                    <span>
                      Matches ({results.length}){' '}
                      {parsedQuery.exactPhrases.length > 0
                        ? `· exact phrase "${parsedQuery.exactPhrases.join('", "')}"`
                        : ''}
                      {selectedTag ? ` · filtered by #${selectedTag}` : ''}
                    </span>
                    <span className="font-mono text-[10px]">
                      {searchIndex.docs.length} decrypted docs indexed
                    </span>
                  </div>

                  {results.length === 0 ? (
                    <div className="px-3 py-6 text-center text-xs text-[#787774]">
                      No matching pages, blocks, or database items found.
                    </div>
                  ) : (
                    <div className="space-y-0.5">
                      {results.map((hit) => {
                        const pageTags = pages[hit.pageId]?.tags ?? [];
                        return (
                          <button
                            key={hit.pageId}
                            type="button"
                            data-testid={`quick-search-result-${hit.pageId}`}
                            onClick={() => {
                              onSelectPage(hit.pageId);
                              onClose();
                            }}
                            className="flex w-full items-start gap-3 rounded-md px-2.5 py-2 text-left transition-colors hover:bg-black/[0.05] dark:hover:bg-white/[0.07]"
                          >
                            <span className="mt-0.5 text-base leading-none">{hit.icon}</span>
                            <div className="min-w-0 flex-1">
                              <div className="flex flex-wrap items-center gap-2">
                                <span className="truncate text-[13.5px] font-medium text-[#37352F] dark:text-[#E6E5E1]">
                                  {hit.title}
                                </span>
                                {pages[hit.pageId]?.isReadOnly && (
                                  <Lock className="h-3 w-3 shrink-0 text-[#9B9A97]" />
                                )}
                                {hit.matchedIn.length > 0 && (
                                  <span className="shrink-0 font-mono text-[10px] text-[#2383E2]">
                                    {hit.matchedIn.join(' · ')}
                                  </span>
                                )}
                              </div>
                              {hit.snippet && (
                                <div className="mt-0.5 truncate text-xs text-[#787774]">{hit.snippet}</div>
                              )}
                              {pageTags.length > 0 && (
                                <div className="mt-1 flex flex-wrap items-center gap-1.5 font-mono text-[10px] text-[#787774]">
                                  {pageTags.slice(0, 5).map((t) => (
                                    <span key={t}>#{t}</span>
                                  ))}
                                </div>
                              )}
                            </div>
                            <span className="shrink-0 text-[11px] text-[#9B9A97]">
                              {hit.pageType === 'database' ? 'Database' : 'Page'}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  )}

                  <div className="mt-3 border-t border-black/[0.07] pt-2 dark:border-white/[0.08]">
                    <div className="flex items-center justify-between px-2.5 py-1 text-[11px] font-medium text-[#787774]">
                      <span>Quick Actions &amp; Power Commands</span>
                      <span className="font-mono text-[10px]">Type / for all {COMMAND_ACTIONS.length}</span>
                    </div>
                    <div className="grid grid-cols-1 gap-0.5 sm:grid-cols-2">
                      <button
                        type="button"
                        data-testid="quick-action-help"
                        onClick={openHelpMode}
                        className="flex items-center justify-between gap-2 rounded-md px-2.5 py-1.5 text-left text-xs text-[#37352F] hover:bg-black/[0.05] dark:text-[#E6E5E1] dark:hover:bg-white/[0.07]"
                      >
                        <span className="flex items-center gap-2">
                          <HelpCircle className="h-3.5 w-3.5 text-[#2383E2]" />
                          Help · Keyboard Shortcuts
                        </span>
                        <kbd className="font-mono text-[10px] text-[#9B9A97]">⌘/</kbd>
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          onExecuteCommand?.('capture');
                          onClose();
                        }}
                        className="flex items-center justify-between gap-2 rounded-md px-2.5 py-1.5 text-left text-xs text-[#37352F] hover:bg-black/[0.05] dark:text-[#E6E5E1] dark:hover:bg-white/[0.07]"
                      >
                        <span className="flex items-center gap-2">
                          <Zap className="h-3.5 w-3.5 text-amber-600" />
                          Quick Capture to Inbox
                        </span>
                        <kbd className="font-mono text-[10px] text-[#9B9A97]">⌘⇧N</kbd>
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          onExecuteCommand?.('split');
                          onClose();
                        }}
                        className="flex items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-xs text-[#37352F] hover:bg-black/[0.05] dark:text-[#E6E5E1] dark:hover:bg-white/[0.07]"
                      >
                        <Columns2 className="h-3.5 w-3.5 text-[#787774]" /> Toggle Side-by-Side Split
                      </button>
                      {activePage && (
                        <button
                          type="button"
                          data-testid="quick-action-mindmap"
                          onClick={() => {
                            onExecuteCommand?.('mindmap');
                            onClose();
                          }}
                          className="flex items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-xs text-[#37352F] hover:bg-black/[0.05] dark:text-[#E6E5E1] dark:hover:bg-white/[0.07]"
                        >
                          <GitBranch className="h-3.5 w-3.5 text-[#2383E2]" /> Auto-Arrange Edgeless Mind Map
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => {
                          onExecuteCommand?.('graph');
                          onClose();
                        }}
                        className="flex items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-xs text-[#37352F] hover:bg-black/[0.05] dark:text-[#E6E5E1] dark:hover:bg-white/[0.07]"
                      >
                        <GitBranch className="h-3.5 w-3.5 text-[#787774]" /> Open Knowledge Graph
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          onExecuteCommand?.('import');
                          onClose();
                        }}
                        className="flex items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-xs text-[#37352F] hover:bg-black/[0.05] dark:text-[#E6E5E1] dark:hover:bg-white/[0.07]"
                      >
                        <Upload className="h-3.5 w-3.5 text-[#787774]" /> Import Notion / Obsidian
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          onExecuteCommand?.('publish');
                          onClose();
                        }}
                        className="flex items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-xs text-[#37352F] hover:bg-black/[0.05] dark:text-[#E6E5E1] dark:hover:bg-white/[0.07]"
                      >
                        <GlobeLock className="h-3.5 w-3.5 text-[#0F7B6C]" /> Publish Encrypted Link
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          onCreatePage('page');
                          onClose();
                        }}
                        className="flex items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-xs text-[#37352F] hover:bg-black/[0.05] dark:text-[#E6E5E1] dark:hover:bg-white/[0.07]"
                      >
                        <FilePlus2 className="h-3.5 w-3.5 text-[#787774]" /> New page
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          onCreatePage('database');
                          onClose();
                        }}
                        className="flex items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-xs text-[#37352F] hover:bg-black/[0.05] dark:text-[#E6E5E1] dark:hover:bg-white/[0.07]"
                      >
                        <Database className="h-3.5 w-3.5 text-[#787774]" /> New database
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          onOpenSettings('mcp');
                          onClose();
                        }}
                        className="flex items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-xs text-[#37352F] hover:bg-black/[0.05] dark:text-[#E6E5E1] dark:hover:bg-white/[0.07]"
                      >
                        <Settings className="h-3.5 w-3.5 text-[#787774]" /> MCP &amp; Antigravity OAuth
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          onOpenSettings('vault');
                          onClose();
                        }}
                        className="flex items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-xs text-[#37352F] hover:bg-black/[0.05] dark:text-[#E6E5E1] dark:hover:bg-white/[0.07]"
                      >
                        <Shield className="h-3.5 w-3.5 text-[#787774]" /> E2EE Vault &amp; Key Rotation
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          onExecuteCommand?.('glass');
                          onClose();
                        }}
                        className="flex items-center gap-2 rounded-xl px-2.5 py-1.5 text-left text-xs text-[#37352F] hover:bg-black/[0.05] dark:text-[#E6E5E1] dark:hover:bg-white/[0.07]"
                      >
                        <Layers className="h-3.5 w-3.5 text-sky-500" /> Toggle Aero Glass Panels
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          onToggleDarkMode();
                          onClose();
                        }}
                        className="flex items-center gap-2 rounded-xl px-2.5 py-1.5 text-left text-xs text-[#37352F] hover:bg-black/[0.05] dark:text-[#E6E5E1] dark:hover:bg-white/[0.07]"
                      >
                        <Moon className="h-3.5 w-3.5 text-[#787774]" /> Toggle Light / Dark Theme
                      </button>
                    </div>
                  </div>
                </>
              )}
            </div>
          </>
        )}
      </div>
    </div>
  );
}
