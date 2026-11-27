import React, { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  Check,
  Copy,
  ExternalLink,
  RotateCcw,
  Search,
  ShieldCheck,
  X,
} from 'lucide-react';

export interface ColdArchiveDetailRecord {
  id: string;
  sourceKind: 'page' | 'completed_section' | 'handoff_thread' | string;
  sourceId: string;
  sourceTitle: string;
  sourceIcon: string;
  triggerReason: string;
  actorName: string;
  summaryEngine: string;
  originalChars: number;
  digestChars: number;
  savedChars: number;
  sha256Hash: string;
  sha256Verified: boolean;
  verbatimMarkdown: string;
  digestMarkdown: string;
  isShelvedFromSearch: boolean;
  linkedPredecessorId: string | null;
  linkedSuccessorId: string | null;
  restoredAt: string | null;
  createdAt: string;
}

interface ColdArchiveInspectorDrawerProps {
  archiveId: string | null;
  onClose: () => void;
  onRestored?: (result: {
    archiveId: string;
    sourceId: string;
    sourceKind: string;
    restoredChars: number;
    preservedInterimBlockCount: number;
    restoredMarkdown: string;
  }) => void;
  onOpenPage?: (pageId: string) => void;
}

function formatTriggerLabel(reason: string): string {
  switch (reason) {
    case 'finished_status':
      return 'Finished / Shipped status';
    case 'char_limit':
      return 'Exceeded character ceiling';
    case 'completed_tasks':
      return 'Completed [x] task sweep';
    case 'stale_age':
      return 'Stale inactivity window';
    case 'codex_mcp':
      return 'Codex MCP session';
    default:
      return 'Manual compaction';
  }
}

export function ColdArchiveInspectorDrawer({
  archiveId,
  onClose,
  onRestored,
  onOpenPage,
}: ColdArchiveInspectorDrawerProps) {
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [archive, setArchive] = useState<ColdArchiveDetailRecord | null>(null);
  const [activeTab, setActiveTab] = useState<'verbatim' | 'digest'>('verbatim');
  const [searchQuery, setSearchQuery] = useState('');
  const [copied, setCopied] = useState(false);
  const [restoring, setRestoring] = useState(false);

  useEffect(() => {
    if (!archiveId) {
      setArchive(null);
      setError(null);
      return;
    }
    let cancelled = false;
    setLoading(true);
    setError(null);
    setSearchQuery('');
    setActiveTab('verbatim');

    fetch(`/api/compactor/archives/${encodeURIComponent(archiveId)}`)
      .then(async (res) => {
        if (!res.ok) {
          const body = await res.json().catch(() => ({}));
          throw new Error(body.error || 'Could not load Cold Archive snapshot.');
        }
        return res.json();
      })
      .then((data) => {
        if (cancelled) return;
        setArchive(data.archive as ColdArchiveDetailRecord);
      })
      .catch((err) => {
        if (cancelled) return;
        setError(err instanceof Error ? err.message : 'Failed to load snapshot.');
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [archiveId]);

  const displayedText = useMemo(() => {
    if (!archive) return '';
    return activeTab === 'verbatim' ? archive.verbatimMarkdown : archive.digestMarkdown;
  }, [archive, activeTab]);

  const filteredLinesInfo = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q || !displayedText) {
      return { text: displayedText, matchCount: 0, filtering: false };
    }
    const lines = displayedText.split('\n');
    const matched = lines.filter((line) => line.toLowerCase().includes(q));
    return {
      text: matched.join('\n\n'),
      matchCount: matched.length,
      filtering: true,
    };
  }, [displayedText, searchQuery]);

  if (!archiveId) return null;

  const handleCopy = async () => {
    if (!archive) return;
    try {
      await navigator.clipboard.writeText(
        activeTab === 'verbatim' ? archive.verbatimMarkdown : archive.digestMarkdown
      );
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      // Ignore clipboard failure
    }
  };

  const handleRestore = async () => {
    if (!archive || restoring) return;
    setRestoring(true);
    setError(null);
    try {
      const res = await fetch(
        `/api/compactor/archives/${encodeURIComponent(archive.id)}/restore`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ actorName: 'Workspace Owner' }),
        }
      );
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data.error || 'Restore failed.');
      }
      onRestored?.({
        archiveId: archive.id,
        sourceId: archive.sourceId,
        sourceKind: archive.sourceKind,
        restoredChars: Number(data.restoredChars || archive.originalChars),
        preservedInterimBlockCount: Number(data.preservedInterimBlockCount || 0),
        restoredMarkdown: String(data.restoredMarkdown || archive.verbatimMarkdown),
      });
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Restore failed.');
    } finally {
      setRestoring(false);
    }
  };

  const drawerMarkup = (
    <div
      className="fixed inset-0 z-[120] flex justify-end bg-black/35 backdrop-blur-[1px] transition-opacity duration-150"
      onClick={onClose}
    >
      <aside
        role="dialog"
        aria-modal="true"
        aria-label="Verbatim Cold Archive Inspector"
        data-testid="cold-archive-inspector-drawer"
        onClick={(e) => e.stopPropagation()}
        className="flex h-full w-full max-w-2xl flex-col border-l border-black/[0.09] bg-white text-[#2F2E2B] shadow-2xl dark:border-white/[0.11] dark:bg-[#191918] dark:text-[#E6E5E1]"
      >
        {/* Header */}
        <div className="flex items-start justify-between gap-4 border-b border-black/[0.08] px-6 py-4 dark:border-white/[0.09]">
          <div className="min-w-0">
            <div className="flex items-center gap-2 text-xs text-[#787774] dark:text-[#9B9A97]">
              <span className="font-mono">{archiveId}</span>
              {archive && (
                <>
                  <span aria-hidden="true">·</span>
                  <span>{formatTriggerLabel(archive.triggerReason)}</span>
                  <span aria-hidden="true">·</span>
                  <span>{archive.actorName}</span>
                </>
              )}
            </div>
            <h2 className="mt-1 truncate text-lg font-semibold text-[#2F2E2B] dark:text-white">
              {archive ? `${archive.sourceIcon} ${archive.sourceTitle}` : 'Loading snapshot…'}
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close verbatim archive inspector"
            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-[#787774] transition-colors hover:bg-black/[0.05] hover:text-[#2F2E2B] dark:text-[#9B9A97] dark:hover:bg-white/[0.08] dark:hover:text-white"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Metadata & Integrity Bar */}
        {archive && (
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-black/[0.07] bg-[#F9F9F8] px-6 py-3 text-xs dark:border-white/[0.08] dark:bg-[#20201F]">
            <div className="flex flex-wrap items-center gap-2 text-[#5A5852] dark:text-[#B8B7B2]">
              <span className="inline-flex items-center gap-1 font-medium text-[#0F7B6C] dark:text-[#34D399]">
                <ShieldCheck className="h-3.5 w-3.5 shrink-0" />
                <span>
                  {archive.sha256Verified ? 'SHA-256 Verified' : 'Integrity Check'}
                </span>
              </span>
              <span aria-hidden="true">·</span>
              <span className="font-mono tabular-nums">
                {archive.originalChars.toLocaleString('en-US')} →{' '}
                {archive.digestChars.toLocaleString('en-US')} chars
              </span>
              <span aria-hidden="true">·</span>
              <span className="font-mono tabular-nums">
                {archive.sha256Hash.slice(0, 12)}…
              </span>
            </div>

            {archive.linkedSuccessorId && onOpenPage && (
              <button
                type="button"
                onClick={() => {
                  onOpenPage(archive.linkedSuccessorId!);
                  onClose();
                }}
                className="inline-flex items-center gap-1 font-medium text-[#2383E2] whitespace-nowrap shrink-0 hover:underline dark:text-[#6CB2F7]"
              >
                <span>Open Linked Continuation</span>
                <ExternalLink className="h-3 w-3" />
              </button>
            )}
          </div>
        )}

        {/* Controls: Segmented View + Live Search */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-black/[0.07] px-6 py-3 dark:border-white/[0.08]">
          <div className="flex items-center gap-1 rounded-lg bg-black/[0.045] p-1 dark:bg-white/[0.07]">
            <button
              type="button"
              onClick={() => setActiveTab('verbatim')}
              className={`rounded-md px-3 py-1.5 text-xs font-medium whitespace-nowrap shrink-0 transition-colors ${
                activeTab === 'verbatim'
                  ? 'bg-white text-[#2F2E2B] shadow-2xs dark:bg-[#2C2C2B] dark:text-white'
                  : 'text-[#787774] hover:text-[#2F2E2B] dark:text-[#9B9A97] dark:hover:text-white'
              }`}
            >
              Verbatim Original
              {archive ? ` (${archive.originalChars.toLocaleString('en-US')} chars)` : ''}
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('digest')}
              className={`rounded-md px-3 py-1.5 text-xs font-medium whitespace-nowrap shrink-0 transition-colors ${
                activeTab === 'digest'
                  ? 'bg-white text-[#2F2E2B] shadow-2xs dark:bg-[#2C2C2B] dark:text-white'
                  : 'text-[#787774] hover:text-[#2F2E2B] dark:text-[#9B9A97] dark:hover:text-white'
              }`}
            >
              Boiled Digest
              {archive ? ` (${archive.digestChars.toLocaleString('en-US')} chars)` : ''}
            </button>
          </div>

          <div className="relative min-w-[210px] flex-1 sm:max-w-[260px]">
            <Search className="pointer-events-none absolute left-2.5 top-2 h-3.5 w-3.5 text-[#787774]" />
            <input
              type="search"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search archived text…"
              aria-label="Search archived text"
              className="h-7.5 w-full rounded-lg border border-black/[0.1] bg-transparent pl-8 pr-2.5 text-xs text-[#2F2E2B] outline-none focus:border-[#2383E2] dark:border-white/[0.14] dark:text-[#E6E5E1]"
            />
          </div>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto px-6 py-5">
          {loading ? (
            <div className="space-y-3">
              <div className="h-4 w-2/3 animate-pulse rounded bg-black/[0.06] dark:bg-white/[0.08]" />
              <div className="h-4 w-full animate-pulse rounded bg-black/[0.06] dark:bg-white/[0.08]" />
              <div className="h-4 w-5/6 animate-pulse rounded bg-black/[0.06] dark:bg-white/[0.08]" />
              <div className="h-32 w-full animate-pulse rounded bg-black/[0.05] dark:bg-white/[0.06]" />
            </div>
          ) : error ? (
            <div className="rounded-lg border border-red-500/25 bg-red-50/70 p-4 text-xs text-red-800 dark:border-red-400/25 dark:bg-red-950/30 dark:text-red-200">
              {error}
            </div>
          ) : archive ? (
            <div>
              {filteredLinesInfo.filtering && (
                <div className="mb-3 text-xs font-mono tabular-nums text-[#787774] dark:text-[#9B9A97]">
                  {filteredLinesInfo.matchCount} matching line(s) for “{searchQuery.trim()}”
                </div>
              )}
              <pre
                data-testid="cold-archive-verbatim-pre"
                className="whitespace-pre-wrap break-words font-mono text-[12.5px] leading-relaxed text-[#2F2E2B] dark:text-[#E6E5E1]"
              >
                {filteredLinesInfo.text || 'No lines matched your search query.'}
              </pre>
            </div>
          ) : null}
        </div>

        {/* Footer Actions */}
        {archive && (
          <div className="flex items-center justify-between gap-3 border-t border-black/[0.08] px-6 py-4 dark:border-white/[0.09]">
            <button
              type="button"
              onClick={handleCopy}
              className="inline-flex items-center gap-1.5 rounded-lg border border-black/[0.12] px-3.5 py-2 text-xs font-medium text-[#2F2E2B] whitespace-nowrap shrink-0 transition-colors hover:bg-black/[0.04] dark:border-white/[0.14] dark:text-[#E6E5E1] dark:hover:bg-white/[0.06]"
            >
              {copied ? <Check className="h-3.5 w-3.5 text-[#0F7B6C]" /> : <Copy className="h-3.5 w-3.5" />}
              <span>{copied ? 'Copied' : 'Copy Markdown'}</span>
            </button>

            <button
              type="button"
              data-testid="cold-archive-restore-btn"
              disabled={restoring}
              onClick={handleRestore}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#2383E2] px-4 py-2 text-xs font-semibold text-white whitespace-nowrap shrink-0 transition-colors hover:bg-[#1B6EC2] disabled:opacity-50"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              <span>{restoring ? 'Restoring…' : 'Restore Full Page'}</span>
            </button>
          </div>
        )}
      </aside>
    </div>
  );

  return typeof document !== 'undefined' ? createPortal(drawerMarkup, document.body) : drawerMarkup;
}
