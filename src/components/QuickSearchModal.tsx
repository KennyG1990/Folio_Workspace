import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Database, FilePlus2, Lock, Moon, Search, Settings, Shield, Tag, X } from 'lucide-react';
import type { NotionPage } from '../types/notion';
import { buildEncryptedSearchIndex, searchEncryptedIndex } from '../lib/encryptedSearch';

interface QuickSearchModalProps {
  isOpen: boolean;
  pages: Record<string, NotionPage>;
  onClose: () => void;
  onSelectPage: (pageId: string) => void;
  onCreatePage: (pageType: 'page' | 'database') => void;
  onToggleDarkMode: () => void;
  onOpenSettings: (tab: 'mcp' | 'routes' | 'vault') => void;
}

export function QuickSearchModal({
  isOpen,
  pages,
  onClose,
  onSelectPage,
  onCreatePage,
  onToggleDarkMode,
  onOpenSettings,
}: QuickSearchModalProps) {
  const [query, setQuery] = useState('');
  const [typeFilter, setTypeFilter] = useState<'all' | 'page' | 'database'>('all');
  const [selectedTag, setSelectedTag] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (isOpen) {
      setQuery('');
      setTypeFilter('all');
      setSelectedTag(null);
      requestAnimationFrame(() => inputRef.current?.focus());
    }
  }, [isOpen]);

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

  if (!isOpen) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center bg-black/35 px-4 pt-[10vh]"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-label="Quick search and commands"
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-2xl overflow-hidden rounded-xl border border-black/[0.1] bg-white shadow-2xl dark:border-white/[0.12] dark:bg-[#222222]"
      >
        <div className="flex items-center gap-3 border-b border-black/[0.08] px-4 py-3 dark:border-white/[0.08]">
          <Search className="h-4 w-4 shrink-0 text-[#787774]" />
          <input
            ref={inputRef}
            type="text"
            aria-label="Search decrypted pages, blocks, #tags, and database items"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Full-text search across decrypted blocks, database rows, and #tags..."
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
      </div>
    </div>
  );
}
