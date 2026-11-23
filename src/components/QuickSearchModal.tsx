import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  Database,
  FilePlus2,
  HelpCircle,
  Keyboard,
  Lock,
  Moon,
  Search,
  Settings,
  Shield,
  Tag,
  X,
} from 'lucide-react';
import type { NotionPage } from '../types/notion';
import { buildEncryptedSearchIndex, searchEncryptedIndex } from '../lib/encryptedSearch';
import {
  filterShortcuts,
  isHelpCommandQuery,
  KEYBOARD_SHORTCUTS,
  SHORTCUT_CATEGORY_META,
  type ShortcutCategory,
} from '../lib/keyboardShortcuts';

interface QuickSearchModalProps {
  isOpen: boolean;
  initialMode?: 'search' | 'help';
  pages: Record<string, NotionPage>;
  onClose: () => void;
  onSelectPage: (pageId: string) => void;
  onCreatePage: (pageType: 'page' | 'database') => void;
  onToggleDarkMode: () => void;
  onOpenSettings: (tab: 'mcp' | 'routes' | 'vault') => void;
}

export function QuickSearchModal({
  isOpen,
  initialMode = 'search',
  pages,
  onClose,
  onSelectPage,
  onCreatePage,
  onToggleDarkMode,
  onOpenSettings,
}: QuickSearchModalProps) {
  const [mode, setMode] = useState<'search' | 'help'>(initialMode);
  const [query, setQuery] = useState('');
  const [helpQuery, setHelpQuery] = useState('');
  const [helpCategory, setHelpCategory] = useState<ShortcutCategory | 'all'>('all');
  const [typeFilter, setTypeFilter] = useState<'all' | 'page' | 'database'>('all');
  const [selectedTag, setSelectedTag] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const helpInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (isOpen) {
      setMode(initialMode);
      setQuery('');
      setHelpQuery('');
      setHelpCategory('all');
      setTypeFilter('all');
      setSelectedTag(null);
      requestAnimationFrame(() => {
        if (initialMode === 'help') {
          helpInputRef.current?.focus();
        } else {
          inputRef.current?.focus();
        }
      });
    }
  }, [isOpen, initialMode]);

  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        if (mode === 'help' && initialMode === 'search') {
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

  // Purely client-side inverted search index over decrypted pages, blocks, DB cells & #tags
  const searchIndex = useMemo(() => buildEncryptedSearchIndex(pages), [pages]);

  const results = useMemo(
    () =>
      searchEncryptedIndex(searchIndex, query, {
        type: typeFilter,
        tag: selectedTag,
      }),
    [searchIndex, query, typeFilter, selectedTag]
  );

  const showHelpCommand = useMemo(() => isHelpCommandQuery(query), [query]);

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

  if (!isOpen) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center bg-black/35 px-4 pt-[9vh]"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-label={mode === 'help' ? 'Keyboard shortcuts and help' : 'Quick search and commands'}
        data-testid="quick-search-modal"
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-2xl overflow-hidden rounded-xl border border-black/[0.1] bg-white shadow-2xl dark:border-white/[0.12] dark:bg-[#222222]"
      >
        {mode === 'help' ? (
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
              <span>Tip: Type &ldquo;help&rdquo; or &ldquo;?&rdquo; in Quick Search anytime, or press ⌘/</span>
              <span>Esc to return</span>
            </div>
          </div>
        ) : (
          <>
            <div className="flex items-center gap-3 border-b border-black/[0.08] px-4 py-3 dark:border-white/[0.08]">
              <Search className="h-4 w-4 shrink-0 text-[#787774]" />
              <input
                ref={inputRef}
                type="text"
                data-testid="quick-search-input"
                aria-label="Search decrypted pages, blocks, #tags, and database items"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && showHelpCommand) {
                    e.preventDefault();
                    openHelpMode();
                  }
                }}
                placeholder="Search decrypted blocks, #tags, or type 'help' for keyboard shortcuts..."
                className="flex-1 bg-transparent text-sm text-[#37352F] outline-none placeholder:text-[#9B9A97] dark:text-[#E6E5E1]"
              />
              <span
                title="Indexed locally in memory over decrypted blocks — zero plaintext sent to server"
                className="hidden items-center gap-1 font-mono text-[10px] text-[#0F7B6C] sm:inline-flex dark:text-[#4DAA95]"
              >
                <Lock className="h-3 w-3" />
                Local E2EE Index
              </span>
              <button
                type="button"
                onClick={onClose}
                aria-label="Close search"
                className="rounded p-1 text-[#787774] hover:bg-black/[0.06] dark:hover:bg-white/[0.08]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {/* Filter Bar: Type + Discovered #Tags */}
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
              </div>

              {searchIndex.allTags.length > 0 && (
                <div className="flex flex-wrap items-center gap-1">
                  <Tag className="h-3 w-3 text-[#787774]" />
                  {searchIndex.allTags.slice(0, 6).map((tg) => {
                    const active = selectedTag === tg;
                    return (
                      <button
                        key={tg}
                        type="button"
                        onClick={() => setSelectedTag(active ? null : tg)}
                        className={`rounded px-1.5 py-0.5 font-mono text-[10.5px] transition-colors ${
                          active
                            ? 'bg-[#2383E2] text-white'
                            : 'text-[#5C5A54] hover:bg-black/[0.06] dark:text-[#A3A29E] dark:hover:bg-white/[0.08]'
                        }`}
                      >
                        #{tg}
                      </button>
                    );
                  })}
                </div>
              )}
            </div>

            <div className="max-h-[58vh] overflow-y-auto p-2">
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
                  Matches ({results.length}) {selectedTag ? `· filtered by #${selectedTag}` : ''}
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
                  {results.map((hit) => (
                    <button
                      key={hit.pageId}
                      type="button"
                      onClick={() => {
                        onSelectPage(hit.pageId);
                        onClose();
                      }}
                      className="flex w-full items-start gap-3 rounded-md px-2.5 py-2 text-left transition-colors hover:bg-black/[0.05] dark:hover:bg-white/[0.07]"
                    >
                      <span className="mt-0.5 text-base leading-none">{hit.icon}</span>
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-2">
                          <span className="truncate text-[13.5px] font-medium text-[#37352F] dark:text-[#E6E5E1]">
                            {hit.title}
                          </span>
                          {hit.matchedIn.length > 0 && (
                            <span className="shrink-0 font-mono text-[10px] text-[#2383E2]">
                              {hit.matchedIn.join(' · ')}
                            </span>
                          )}
                        </div>
                        {hit.snippet && (
                          <div className="mt-0.5 truncate text-xs text-[#787774]">{hit.snippet}</div>
                        )}
                      </div>
                      <span className="shrink-0 text-[11px] text-[#9B9A97]">
                        {hit.pageType === 'database' ? 'Database' : 'Page'}
                      </span>
                    </button>
                  ))}
                </div>
              )}

              <div className="mt-3 border-t border-black/[0.07] pt-2 dark:border-white/[0.08]">
                <div className="px-2.5 py-1 text-[11px] font-medium text-[#787774]">
                  Quick Actions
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
                      onToggleDarkMode();
                      onClose();
                    }}
                    className="flex items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-xs text-[#37352F] hover:bg-black/[0.05] dark:text-[#E6E5E1] dark:hover:bg-white/[0.07]"
                  >
                    <Moon className="h-3.5 w-3.5 text-[#787774]" /> Toggle Light / Dark Theme
                  </button>
                </div>
              </div>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
