import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Database, FilePlus2, Moon, Search, Settings, Shield, X } from 'lucide-react';
import type { NotionPage } from '../types/notion';
import { getOrderedBlocks, getOrderedRows } from '../lib/crdt';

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
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (isOpen) {
      setQuery('');
      requestAnimationFrame(() => inputRef.current?.focus());
    }
  }, [isOpen]);

  const results = useMemo(() => {
    const q = query.trim().toLowerCase();
    const list = Object.values(pages).filter((p) => !p.isTrashed);
    if (!q) return list.map((page) => ({ page, snippet: '' }));

    return list
      .map((page) => {
        if (page.title.toLowerCase().includes(q)) {
          return { page, snippet: 'Matched in title' };
        }
        const blockHit = getOrderedBlocks(page).find((b) =>
          b.content.toLowerCase().includes(q)
        );
        if (blockHit) {
          return { page, snippet: blockHit.content.slice(0, 100) };
        }
        if (page.database) {
          const rowHit = getOrderedRows(page.database).find((r) =>
            Object.values(r.properties).some((v) => String(v ?? '').toLowerCase().includes(q))
          );
          if (rowHit) {
            return {
              page,
              snippet: `Database item: ${String(Object.values(rowHit.properties)[0] ?? '')}`,
            };
          }
        }
        return null;
      })
      .filter((item): item is { page: NotionPage; snippet: string } => item !== null);
  }, [pages, query]);

  if (!isOpen) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center bg-black/35 px-4 pt-[12vh]"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-label="Quick search and commands"
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-xl overflow-hidden rounded-xl border border-black/[0.1] bg-white shadow-2xl dark:border-white/[0.12] dark:bg-[#222222]"
      >
        <div className="flex items-center gap-3 border-b border-black/[0.08] px-4 py-3 dark:border-white/[0.08]">
          <Search className="h-4 w-4 shrink-0 text-[#787774]" />
          <input
            ref={inputRef}
            type="text"
            aria-label="Search pages, blocks, and database items"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search encrypted pages, database rows, or run a command..."
            className="flex-1 bg-transparent text-sm text-[#37352F] outline-none placeholder:text-[#9B9A97] dark:text-[#E6E5E1]"
          />
          <button
            type="button"
            onClick={onClose}
            aria-label="Close search"
            className="rounded p-1 text-[#787774] hover:bg-black/[0.06] dark:hover:bg-white/[0.08]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="max-h-[60vh] overflow-y-auto p-2">
          <div className="px-2.5 py-1 text-[11px] font-medium text-[#787774]">
            Pages ({results.length})
          </div>
          {results.length === 0 ? (
            <div className="px-3 py-6 text-center text-xs text-[#787774]">
              No matching pages or database items found.
            </div>
          ) : (
            <div className="space-y-0.5">
              {results.map(({ page, snippet }) => (
                <button
                  key={page.id}
                  type="button"
                  onClick={() => {
                    onSelectPage(page.id);
                    onClose();
                  }}
                  className="flex w-full items-center gap-3 rounded-md px-2.5 py-2 text-left transition-colors hover:bg-black/[0.05] dark:hover:bg-white/[0.07]"
                >
                  <span className="text-base leading-none">{page.icon}</span>
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-[13.5px] font-medium text-[#37352F] dark:text-[#E6E5E1]">
                      {page.title || 'Untitled'}
                    </div>
                    {snippet && (
                      <div className="truncate text-xs text-[#787774]">{snippet}</div>
                    )}
                  </div>
                  <span className="shrink-0 text-[11px] text-[#9B9A97]">
                    {page.pageType === 'database' ? 'Database' : 'Page'}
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
                <Settings className="h-3.5 w-3.5 text-[#787774]" /> MCP &amp; OAuth Connections
              </button>
              <button
                type="button"
                onClick={() => {
                  onOpenSettings('vault');
                  onClose();
                }}
                className="flex items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-xs text-[#37352F] hover:bg-black/[0.05] dark:text-[#E6E5E1] dark:hover:bg-white/[0.07]"
              >
                <Shield className="h-3.5 w-3.5 text-[#787774]" /> E2EE Vault &amp; Sync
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
