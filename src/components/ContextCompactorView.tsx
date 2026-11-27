import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Archive,
  Check,
  Copy,
  Eye,
  Lock,
  Play,
  RefreshCw,
  RotateCcw,
  Search,
  ShieldCheck,
  Sliders,
  Unlock,
} from 'lucide-react';
import { ColdArchiveInspectorDrawer } from './ColdArchiveInspectorDrawer';

interface CompactorOverviewData {
  policy: {
    autoEnabled: boolean;
    maxPageChars: number;
    targetDigestChars: number;
    staleDays: number;
    editCooldownMinutes: number;
    autoArchiveFinished: boolean;
    sweepCompletedTodos: boolean;
    sweepIntervalMinutes: number;
    protectedPageIds: string[];
    finishedKeywords: string[];
    lastSweepAt: string | null;
    lastSweepSummary: string;
  };
  aiDistillerAvailable: boolean;
  metrics: {
    hotIndexDocCount: number;
    hotIndexTotalChars: number;
    shelvedDocCount: number;
    coldSnapshotCount: number;
    activeColdSnapshotCount: number;
    totalCharsSaved: number;
    compressionRatioPct: number;
  };
  indexedPages: Array<{
    id: string;
    title: string;
    icon: string;
    pageType: string;
    charCount: number;
    isColdArchived: boolean;
    compactionImmune: boolean;
    latestArchiveId: string | null;
    originalCharsBeforeCompact: number | null;
    lastCompactedAt: string | null;
    updatedAt: string;
  }>;
  archives: Array<{
    id: string;
    sourceKind: string;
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
    digestMarkdown: string;
    isShelvedFromSearch: boolean;
    linkedPredecessorId: string | null;
    linkedSuccessorId: string | null;
    restoredAt: string | null;
    createdAt: string;
  }>;
}

interface PreviewCandidateItem {
  pageId: string;
  title: string;
  qualifies: boolean;
  triggerReason: string | null;
  matchedTriggers: string[];
  shouldShelveFromHotSearch: boolean;
  originalChars: number;
  estimatedDigestChars: number;
  estimatedSavedChars: number;
  completedTodoCount: number;
  openTodoCount: number;
  ageDays: number;
}

interface ContextCompactorViewProps {
  wsEventTick?: number;
  onOpenPage: (pageId: string) => void;
  onToggleLocalPageImmunity?: (pageId: string, immune: boolean) => void;
  onApplyLocalCompact?: (res: {
    pageId: string;
    archiveId: string;
    digestMarkdown: string;
    originalChars: number;
    digestChars: number;
    triggerReason: string;
    isColdArchived: boolean;
  }) => void;
  onApplyLocalRestore?: (res: {
    sourceId: string;
    sourceKind: string;
    restoredMarkdown: string;
  }) => void;
  onForceSyncNow?: () => Promise<void> | void;
  onShowToast?: (msg: string) => void;
}

function formatTriggerShort(reason: string | null): string {
  switch (reason) {
    case 'finished_status':
      return 'Finished / Done';
    case 'char_limit':
      return 'Over char limit';
    case 'completed_tasks':
      return 'Checked [x] tasks';
    case 'stale_age':
      return 'Stale window';
    case 'codex_mcp':
      return 'Codex MCP';
    default:
      return 'Manual';
  }
}

export function ContextCompactorView({
  wsEventTick = 0,
  onOpenPage,
  onToggleLocalPageImmunity,
  onApplyLocalCompact,
  onApplyLocalRestore,
  onForceSyncNow,
  onShowToast,
}: ContextCompactorViewProps) {
  const [data, setData] = useState<CompactorOverviewData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<'archives' | 'hot-index' | 'policy' | 'codex-mcp'>(
    'archives'
  );
  const [archiveFilter, setArchiveFilter] = useState<
    'all' | 'page' | 'completed_section' | 'handoff_thread'
  >('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [sweeping, setSweeping] = useState(false);
  const [previewing, setPreviewing] = useState(false);
  const [previewData, setPreviewData] = useState<{
    candidates: PreviewCandidateItem[];
    threadCandidates: Array<{
      threadId: string;
      title: string;
      status: string;
      charEstimate: number;
      triggerReason: string;
    }>;
  } | null>(null);
  const [inspectorArchiveId, setInspectorArchiveId] = useState<string | null>(null);
  const [savingPolicy, setSavingPolicy] = useState(false);
  const [copiedPrompt, setCopiedPrompt] = useState(false);

  // Editable policy draft
  const [autoEnabled, setAutoEnabled] = useState(true);
  const [maxPageChars, setMaxPageChars] = useState(15000);
  const [targetDigestChars, setTargetDigestChars] = useState(1000);
  const [staleDays, setStaleDays] = useState(14);
  const [editCooldownMinutes, setEditCooldownMinutes] = useState(30);
  const [autoArchiveFinished, setAutoArchiveFinished] = useState(true);
  const [sweepCompletedTodos, setSweepCompletedTodos] = useState(true);
  const [finishedKeywordsInput, setFinishedKeywordsInput] = useState(
    'finished, done, shipped, completed'
  );

  const loadOverview = useCallback(async () => {
    try {
      const res = await fetch('/api/compactor/overview');
      if (!res.ok) throw new Error('Failed to load Context Compactor overview.');
      const json = (await res.json()) as CompactorOverviewData;
      setData(json);
      setAutoEnabled(json.policy.autoEnabled);
      setMaxPageChars(json.policy.maxPageChars);
      setTargetDigestChars(json.policy.targetDigestChars);
      setStaleDays(json.policy.staleDays);
      setEditCooldownMinutes(json.policy.editCooldownMinutes);
      setAutoArchiveFinished(json.policy.autoArchiveFinished);
      setSweepCompletedTodos(json.policy.sweepCompletedTodos);
      setFinishedKeywordsInput(json.policy.finishedKeywords.join(', '));
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load Context Compactor.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadOverview();
  }, [loadOverview, wsEventTick]);

  const handleRunDryPreview = async () => {
    setPreviewing(true);
    setError(null);
    try {
      const res = await fetch('/api/compactor/preview', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ignoreCooldown: true }),
      });
      if (!res.ok) throw new Error('Dry-run preview failed.');
      const json = await res.json();
      setPreviewData({
        candidates: json.candidates || [],
        threadCandidates: json.threadCandidates || [],
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Preview failed.');
    } finally {
      setPreviewing(false);
    }
  };

  const handleRunSweepNow = async () => {
    setSweeping(true);
    setError(null);
    try {
      const res = await fetch('/api/compactor/run', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ignoreCooldown: true,
          actorName: 'Folio Manual Sweep',
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json.error || 'Compaction sweep failed.');
      setPreviewData(null);
      await Promise.resolve(onForceSyncNow?.());
      await loadOverview();
      onShowToast?.(json.summary || 'Compaction sweep completed.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Compaction sweep failed.');
    } finally {
      setSweeping(false);
    }
  };

  const handleCompactSinglePage = async (pageId: string) => {
    try {
      const res = await fetch(`/api/compactor/pages/${encodeURIComponent(pageId)}/compact`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ actorName: 'Workspace Owner' }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json.error || 'Page compaction failed.');
      await Promise.resolve(onForceSyncNow?.());
      if (json.digestMarkdown && json.archiveId) {
        onApplyLocalCompact?.({
          pageId,
          archiveId: String(json.archiveId),
          digestMarkdown: String(json.digestMarkdown),
          originalChars: Number(json.originalChars || 0),
          digestChars: Number(json.digestChars || 0),
          triggerReason: String(json.triggerReason || 'manual'),
          isColdArchived: Boolean(json.isColdArchived),
        });
      }
      await loadOverview();
      setPreviewData((prev) =>
        prev
          ? { ...prev, candidates: prev.candidates.filter((c) => c.pageId !== pageId) }
          : null
      );
      onShowToast?.(
        `Boiled "${json.title}" from ${Number(json.originalChars).toLocaleString('en-US')} to ${Number(json.digestChars).toLocaleString('en-US')} chars (${json.archiveId})`
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not compact page.');
    }
  };

  const handleToggleImmunity = async (pageId: string, nextImmune: boolean) => {
    try {
      const res = await fetch(`/api/compactor/pages/${encodeURIComponent(pageId)}/immunity`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ compactionImmune: nextImmune }),
      });
      if (!res.ok) throw new Error('Failed to update Keep Full lock.');
      onToggleLocalPageImmunity?.(pageId, nextImmune);
      await loadOverview();
      onShowToast?.(
        nextImmune
          ? 'Page locked as Keep Full (excluded from auto-compaction)'
          : 'Removed Keep Full lock'
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not update immunity.');
    }
  };

  const handleSavePolicy = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingPolicy(true);
    setError(null);
    try {
      const keywords = finishedKeywordsInput
        .split(',')
        .map((s) => s.trim().toLowerCase())
        .filter((s) => s.length >= 2);
      const res = await fetch('/api/compactor/policy', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          autoEnabled,
          maxPageChars: Math.max(1500, Math.min(250000, Number(maxPageChars) || 15000)),
          targetDigestChars: Math.max(400, Math.min(4000, Number(targetDigestChars) || 1000)),
          staleDays: Math.max(1, Math.min(365, Number(staleDays) || 14)),
          editCooldownMinutes: Math.max(0, Math.min(1440, Number(editCooldownMinutes) || 30)),
          autoArchiveFinished,
          sweepCompletedTodos,
          finishedKeywords: keywords.length > 0 ? keywords : ['finished', 'done', 'shipped', 'completed'],
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json.error || 'Could not save compaction policy.');
      await loadOverview();
      onShowToast?.('Saved Auto-Compaction rules.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save policy.');
    } finally {
      setSavingPolicy(false);
    }
  };

  const filteredArchives = useMemo(() => {
    if (!data) return [];
    const q = searchQuery.trim().toLowerCase();
    return data.archives.filter((a) => {
      if (archiveFilter !== 'all' && a.sourceKind !== archiveFilter) return false;
      if (!q) return true;
      return (
        a.sourceTitle.toLowerCase().includes(q) ||
        a.id.toLowerCase().includes(q) ||
        a.digestMarkdown.toLowerCase().includes(q)
      );
    });
  }, [data, archiveFilter, searchQuery]);

  const filteredHotPages = useMemo(() => {
    if (!data) return [];
    const q = searchQuery.trim().toLowerCase();
    return data.indexedPages.filter((p) => !q || p.title.toLowerCase().includes(q) || p.id.toLowerCase().includes(q));
  }, [data, searchQuery]);

  const codexPromptSnippet = `Use Folio's native MCP Context Compactor tools so we never drown in old pages:
1. Call list_compaction_candidates to find pages >15,000 chars, pages/threads marked Finished/Done/Shipped, or stale pages.
2. For any Finished page or resolved handoff thread, call archive_finished_item with a ~1,000-char digestMarkdown and linkedSuccessorId / linkedSuccessorPageId to link the archived conversation into the active one.
3. For active pages >15,000 chars, call compact_page_to_digest with a crisp ~1,000-char summary preserving open [ ] tasks and key decisions (Folio automatically freezes the SHA-256 verbatim original and embeds the arch_... link).
4. Whenever you need full historical detail from a compacted page, call get_cold_archive_entry with its archiveId.`;

  return (
    <div
      data-testid="context-compactor-view"
      className="mx-auto w-full max-w-[1160px] px-6 py-8 text-[#2F2E2B] dark:text-[#E6E5E1]"
    >
      {/* Top Heading & Primary Actions */}
      <div className="flex flex-wrap items-start justify-between gap-4 border-b border-black/[0.08] pb-6 dark:border-white/[0.09]">
        <div className="max-w-2xl">
          <div className="text-xs font-medium text-[#787774] dark:text-[#9B9A97]">
            Agent Context Hygiene · SHA-256 Cold Archive Vault
          </div>
          <h1 className="mt-1 text-2xl font-semibold tracking-tight text-[#2F2E2B] dark:text-white">
            Context Compactor &amp; Cold Archive
          </h1>
          <p className="mt-1.5 text-sm leading-relaxed text-[#5A5852] dark:text-[#B8B7B2]">
            Automatically boils oversized, finished, stale, or checked-off documents down to
            ~1,000-character agent digests while freezing 100% verbatim originals with 1-click
            restoration.
          </p>
        </div>

        <div className="flex items-center gap-2.5 shrink-0">
          <button
            type="button"
            data-testid="compactor-preview-btn"
            disabled={previewing || sweeping}
            onClick={handleRunDryPreview}
            className="inline-flex items-center gap-1.5 rounded-lg border border-black/[0.12] bg-white px-3.5 py-2 text-xs font-medium text-[#2F2E2B] whitespace-nowrap shrink-0 transition-colors hover:bg-black/[0.04] disabled:opacity-50 dark:border-white/[0.14] dark:bg-[#222221] dark:text-[#E6E5E1] dark:hover:bg-white/[0.07]"
          >
            <Eye className="h-3.5 w-3.5" />
            <span>{previewing ? 'Scanning…' : 'Dry-Run Preview'}</span>
          </button>

          <button
            type="button"
            data-testid="compactor-run-sweep-btn"
            disabled={sweeping}
            onClick={handleRunSweepNow}
            className="inline-flex items-center gap-1.5 rounded-lg bg-[#2383E2] px-4 py-2 text-xs font-semibold text-white whitespace-nowrap shrink-0 transition-colors hover:bg-[#1B6EC2] disabled:opacity-50"
          >
            <Play className="h-3.5 w-3.5" />
            <span>{sweeping ? 'Compacting…' : 'Run Sweep Now'}</span>
          </button>
        </div>
      </div>

      {error && (
        <div className="mt-5 rounded-lg border border-red-500/25 bg-red-50/70 px-4 py-3 text-xs text-red-800 dark:border-red-400/25 dark:bg-red-950/35 dark:text-red-200">
          {error}
        </div>
      )}

      {/* KPI Savings Strip */}
      <div className="mt-6 grid grid-cols-2 gap-px overflow-hidden rounded-xl border border-black/[0.08] bg-black/[0.08] lg:grid-cols-4 dark:border-white/[0.09] dark:bg-white/[0.09]">
        <div className="bg-white p-4 dark:bg-[#1E1E1D]">
          <div className="text-xs text-[#787774] dark:text-[#9B9A97]">Hot Agent Index</div>
          <div
            data-testid="kpi-hot-index-chars"
            className="mt-1 whitespace-nowrap font-mono text-lg font-semibold tabular-nums text-[#2F2E2B] sm:text-xl dark:text-white"
          >
            {data ? `${data.metrics.hotIndexTotalChars.toLocaleString('en-US')} chars` : '—'}
          </div>
          <div className="mt-1 text-xs font-mono tabular-nums text-[#787774] dark:text-[#9B9A97]">
            {data ? `${data.metrics.hotIndexDocCount} active searchable doc(s)` : 'Loading…'}
          </div>
        </div>

        <div className="bg-white p-4 dark:bg-[#1E1E1D]">
          <div className="text-xs text-[#787774] dark:text-[#9B9A97]">Chars Saved for Agents</div>
          <div
            data-testid="kpi-chars-saved"
            className="mt-1 whitespace-nowrap font-mono text-lg font-semibold tabular-nums text-[#0F7B6C] sm:text-xl dark:text-[#34D399]"
          >
            {data ? `${data.metrics.totalCharsSaved.toLocaleString('en-US')} chars` : '—'}
          </div>
          <div className="mt-1 text-xs font-mono tabular-nums text-[#787774] dark:text-[#9B9A97]">
            {data && data.metrics.compressionRatioPct > 0
              ? `-${data.metrics.compressionRatioPct}% context reduction`
              : 'Ready for >15k-char pages'}
          </div>
        </div>

        <div className="bg-white p-4 dark:bg-[#1E1E1D]">
          <div className="text-xs text-[#787774] dark:text-[#9B9A97]">Cold Snapshots Stored</div>
          <div
            data-testid="kpi-cold-snapshots"
            className="mt-1 font-mono text-xl font-semibold tabular-nums text-[#2F2E2B] dark:text-white"
          >
            {data ? data.metrics.coldSnapshotCount.toLocaleString('en-US') : '—'}
          </div>
          <div className="mt-1 text-xs text-[#787774] dark:text-[#9B9A97]">
            100% verbatim · SHA-256 verified
          </div>
        </div>

        <div className="bg-white p-4 dark:bg-[#1E1E1D]">
          <div className="text-xs text-[#787774] dark:text-[#9B9A97]">Finished &amp; Stale Shelved</div>
          <div
            data-testid="kpi-shelved-docs"
            className="mt-1 font-mono text-xl font-semibold tabular-nums text-[#2F2E2B] dark:text-white"
          >
            {data ? data.metrics.shelvedDocCount.toLocaleString('en-US') : '—'}
          </div>
          <div className="mt-1 text-xs text-[#787774] dark:text-[#9B9A97]">
            Hidden from default agent search
          </div>
        </div>
      </div>

      {/* Dry-Run Candidate Preview Panel */}
      {previewData && (
        <div
          data-testid="compactor-preview-panel"
          className="mt-6 rounded-xl border border-black/[0.09] bg-[#F9F9F8] p-5 dark:border-white/[0.1] dark:bg-[#20201F]"
        >
          <div className="flex items-center justify-between gap-4">
            <div>
              <h2 className="text-sm font-semibold text-[#2F2E2B] dark:text-white">
                Dry-Run Candidate Scan
              </h2>
              <p className="mt-0.5 text-xs text-[#787774] dark:text-[#9B9A97]">
                {previewData.candidates.length} page(s) and {previewData.threadCandidates.length}{' '}
                resolved/oversized thread(s) match your 4 compaction triggers.
              </p>
            </div>
            <button
              type="button"
              onClick={() => setPreviewData(null)}
              className="text-xs text-[#787774] hover:text-[#2F2E2B] dark:hover:text-white"
            >
              Dismiss
            </button>
          </div>

          {previewData.candidates.length === 0 && previewData.threadCandidates.length === 0 ? (
            <div className="mt-3 text-xs text-[#5A5852] dark:text-[#B8B7B2]">
              All agent-exposed pages and threads are currently lean and within your character
              budget.
            </div>
          ) : (
            <div className="mt-4 divide-y divide-black/[0.06] border-t border-black/[0.07] dark:divide-white/[0.07] dark:border-white/[0.08]">
              {previewData.candidates.map((cand) => (
                <div
                  key={cand.pageId}
                  className="flex flex-wrap items-center justify-between gap-3 py-2.5 text-xs"
                >
                  <div className="min-w-0">
                    <button
                      type="button"
                      onClick={() => onOpenPage(cand.pageId)}
                      className="font-medium text-[#2F2E2B] hover:underline dark:text-white"
                    >
                      {cand.title}
                    </button>
                    <div className="mt-0.5 text-[#787774] dark:text-[#9B9A97]">
                      <span>{formatTriggerShort(cand.triggerReason)}</span>
                      <span aria-hidden="true"> · </span>
                      <span>
                        {cand.shouldShelveFromHotSearch
                          ? 'Will shelve from hot search'
                          : 'Keeps ~1k digest in hot search'}
                      </span>
                    </div>
                  </div>
                  <div className="flex items-center gap-3 shrink-0">
                    <span className="font-mono tabular-nums text-[#5A5852] dark:text-[#B8B7B2]">
                      {cand.originalChars.toLocaleString('en-US')} → ~
                      {cand.estimatedDigestChars.toLocaleString('en-US')} chars
                    </span>
                    <button
                      type="button"
                      onClick={() => handleCompactSinglePage(cand.pageId)}
                      className="rounded-md bg-[#2383E2] px-2.5 py-1 text-xs font-medium text-white whitespace-nowrap shrink-0 hover:bg-[#1B6EC2]"
                    >
                      Compact Page
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Navigation Tabs & Search */}
      <div className="mt-7 flex flex-wrap items-center justify-between gap-3 border-b border-black/[0.08] pb-3 dark:border-white/[0.09]">
        <div
          role="tablist"
          aria-label="Context Compactor sections"
          className="flex flex-wrap items-center gap-1 rounded-lg bg-black/[0.045] p-1 dark:bg-white/[0.06]"
        >
          {(
            [
              { id: 'archives', label: 'Cold Archive Vault' },
              { id: 'hot-index', label: 'Hot Agent Index & Immunity' },
              { id: 'policy', label: 'Auto-Compaction Rules' },
              { id: 'codex-mcp', label: 'Codex MCP Sweeper' },
            ] as const
          ).map((t) => (
            <button
              key={t.id}
              type="button"
              role="tab"
              data-testid={`compactor-tab-${t.id}`}
              aria-selected={activeTab === t.id}
              onClick={() => setActiveTab(t.id)}
              className={`rounded-md px-3 py-1.5 text-xs font-medium whitespace-nowrap shrink-0 transition-colors ${
                activeTab === t.id
                  ? 'bg-white text-[#2F2E2B] shadow-2xs dark:bg-[#2B2B2A] dark:text-white'
                  : 'text-[#787774] hover:text-[#2F2E2B] dark:text-[#9B9A97] dark:hover:text-white'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>

        {(activeTab === 'archives' || activeTab === 'hot-index') && (
          <div className="relative min-w-[220px] sm:w-[260px]">
            <Search className="pointer-events-none absolute left-2.5 top-2 h-3.5 w-3.5 text-[#787774]" />
            <input
              type="search"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Filter by title or archive ID…"
              aria-label="Filter items"
              className="h-7.5 w-full rounded-lg border border-black/[0.1] bg-transparent pl-8 pr-2.5 text-xs outline-none focus:border-[#2383E2] dark:border-white/[0.14]"
            />
          </div>
        )}
      </div>

      {/* TAB 1: COLD ARCHIVE VAULT LEDGER */}
      {activeTab === 'archives' && (
        <div className="mt-5">
          <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-1.5 text-xs">
              {(
                [
                  { id: 'all', label: 'All Snapshots' },
                  { id: 'page', label: 'Pages' },
                  { id: 'completed_section', label: 'Swept [x] Tasks' },
                  { id: 'handoff_thread', label: 'Handoff Conversations' },
                ] as const
              ).map((f) => (
                <button
                  key={f.id}
                  type="button"
                  onClick={() => setArchiveFilter(f.id)}
                  className={`rounded-md px-2.5 py-1 font-medium whitespace-nowrap shrink-0 transition-colors ${
                    archiveFilter === f.id
                      ? 'bg-[#2F2E2B] text-white dark:bg-[#E6E5E1] dark:text-[#191918]'
                      : 'text-[#787774] hover:bg-black/[0.05] dark:text-[#9B9A97] dark:hover:bg-white/[0.07]'
                  }`}
                >
                  {f.label}
                </button>
              ))}
            </div>

            {data?.policy.lastSweepSummary && (
              <div className="text-xs text-[#787774] dark:text-[#9B9A97]">
                Last sweep: {data.policy.lastSweepSummary}
              </div>
            )}
          </div>

          {loading ? (
            <div className="space-y-2">
              {[0, 1, 2].map((i) => (
                <div
                  key={i}
                  className="h-11 w-full animate-pulse rounded-lg bg-black/[0.04] dark:bg-white/[0.05]"
                />
              ))}
            </div>
          ) : filteredArchives.length === 0 ? (
            <div className="rounded-xl border border-black/[0.08] px-6 py-12 text-center dark:border-white/[0.09]">
              <Archive className="mx-auto h-6 w-6 text-[#787774]" />
              <h3 className="mt-2.5 text-sm font-semibold text-[#2F2E2B] dark:text-white">
                No Cold Archive snapshots yet
              </h3>
              <p className="mx-auto mt-1 max-w-md text-xs leading-relaxed text-[#787774] dark:text-[#9B9A97]">
                When an agent-exposed page exceeds {maxPageChars.toLocaleString('en-US')} characters,
                is marked Finished/Done/Shipped, or goes untouched for {staleDays} days, Folio freezes
                its SHA-256 verbatim original here and boils the live copy down to ~
                {targetDigestChars.toLocaleString('en-US')} characters.
              </p>
              <button
                type="button"
                onClick={handleRunDryPreview}
                className="mt-4 inline-flex items-center gap-1.5 rounded-lg border border-black/[0.12] px-3.5 py-2 text-xs font-medium text-[#2F2E2B] hover:bg-black/[0.04] dark:border-white/[0.14] dark:text-[#E6E5E1] dark:hover:bg-white/[0.06]"
              >
                <Eye className="h-3.5 w-3.5" />
                <span>Scan Workspace Candidates</span>
              </button>
            </div>
          ) : (
            <div className="overflow-x-auto rounded-xl border border-black/[0.08] dark:border-white/[0.09]">
              <table className="w-full border-collapse text-left text-xs">
                <thead>
                  <tr className="border-b border-black/[0.08] bg-[#F9F9F8] text-[#787774] dark:border-white/[0.09] dark:bg-[#20201F] dark:text-[#9B9A97]">
                    <th className="px-4 py-2.5 font-medium">Source &amp; Archive ID</th>
                    <th className="px-4 py-2.5 font-medium">Trigger &amp; Engine</th>
                    <th className="px-4 py-2.5 text-right font-medium">Compaction Delta</th>
                    <th className="px-4 py-2.5 font-medium">Continuation</th>
                    <th className="px-4 py-2.5 text-right font-medium">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-black/[0.06] dark:divide-white/[0.07]">
                  {filteredArchives.map((item) => (
                    <tr
                      key={item.id}
                      data-testid={`archive-row-${item.id}`}
                      className="transition-colors hover:bg-black/[0.02] dark:hover:bg-white/[0.03]"
                    >
                      <td className="px-4 py-3">
                        <div className="font-medium text-[#2F2E2B] dark:text-white">
                          {item.sourceIcon} {item.sourceTitle}
                        </div>
                        <div className="mt-0.5 font-mono text-[11px] text-[#787774] dark:text-[#9B9A97]">
                          {item.id} · SHA-256 {item.sha256Hash.slice(0, 8)}
                          {item.restoredAt ? ' · Restored' : ''}
                        </div>
                      </td>
                      <td className="px-4 py-3 text-[#5A5852] dark:text-[#B8B7B2]">
                        <div>{formatTriggerShort(item.triggerReason)}</div>
                        <div className="mt-0.5 text-[11px] text-[#787774] dark:text-[#9B9A97]">
                          {item.actorName} · {item.summaryEngine}
                        </div>
                      </td>
                      <td className="px-4 py-3 text-right font-mono tabular-nums">
                        <div className="text-[#2F2E2B] dark:text-white">
                          {item.originalChars.toLocaleString('en-US')} →{' '}
                          {item.digestChars.toLocaleString('en-US')}
                        </div>
                        <div className="mt-0.5 text-[11px] text-[#0F7B6C] dark:text-[#34D399]">
                          -{item.savedChars.toLocaleString('en-US')} chars
                        </div>
                      </td>
                      <td className="px-4 py-3 text-[#787774] dark:text-[#9B9A97]">
                        {item.linkedSuccessorId ? (
                          <button
                            type="button"
                            onClick={() => onOpenPage(item.linkedSuccessorId!)}
                            className="font-mono text-[11px] text-[#2383E2] hover:underline dark:text-[#6CB2F7]"
                          >
                            → {item.linkedSuccessorId}
                          </button>
                        ) : item.isShelvedFromSearch ? (
                          <span>Cold-shelved</span>
                        ) : (
                          <span>Hot ~1k digest</span>
                        )}
                      </td>
                      <td className="px-4 py-3 text-right">
                        <div className="inline-flex items-center justify-end gap-2">
                          <button
                            type="button"
                            data-testid={`inspect-archive-${item.id}`}
                            onClick={() => setInspectorArchiveId(item.id)}
                            className="rounded-md border border-black/[0.12] px-2.5 py-1 text-xs font-medium text-[#2F2E2B] whitespace-nowrap shrink-0 hover:bg-black/[0.04] dark:border-white/[0.14] dark:text-[#E6E5E1] dark:hover:bg-white/[0.07]"
                          >
                            View Verbatim
                          </button>
                          {!item.restoredAt && (
                            <button
                              type="button"
                              data-testid={`restore-archive-${item.id}`}
                              onClick={async () => {
                                const res = await fetch(
                                  `/api/compactor/archives/${encodeURIComponent(item.id)}/restore`,
                                  {
                                    method: 'POST',
                                    headers: { 'Content-Type': 'application/json' },
                                    body: JSON.stringify({ actorName: 'Workspace Owner' }),
                                  }
                                );
                                if (res.ok) {
                                  await Promise.resolve(onForceSyncNow?.());
                                  await loadOverview();
                                  onShowToast?.(`Restored full verbatim original for "${item.sourceTitle}"`);
                                }
                              }}
                              className="inline-flex items-center gap-1 rounded-md bg-[#2383E2] px-2.5 py-1 text-xs font-medium text-white whitespace-nowrap shrink-0 hover:bg-[#1B6EC2]"
                            >
                              <RotateCcw className="h-3 w-3" />
                              <span>Restore</span>
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* TAB 2: HOT AGENT INDEX & PER-PAGE IMMUNITY */}
      {activeTab === 'hot-index' && (
        <div className="mt-5">
          <p className="mb-4 text-xs text-[#5A5852] dark:text-[#B8B7B2]">
            Only pages with Agent Access enabled appear in the server index. Toggle{' '}
            <strong className="font-semibold text-[#2F2E2B] dark:text-white">Keep Full</strong> on
            canonical reference specs you never want auto-compacted.
          </p>

          <div className="overflow-x-auto rounded-xl border border-black/[0.08] dark:border-white/[0.09]">
            <table className="w-full border-collapse text-left text-xs">
              <thead>
                <tr className="border-b border-black/[0.08] bg-[#F9F9F8] text-[#787774] dark:border-white/[0.09] dark:bg-[#20201F] dark:text-[#9B9A97]">
                  <th className="px-4 py-2.5 font-medium">Agent-Exposed Page</th>
                  <th className="px-4 py-2.5 text-right font-medium">Current Size</th>
                  <th className="px-4 py-2.5 font-medium">Index Tier</th>
                  <th className="px-4 py-2.5 text-right font-medium">Controls</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-black/[0.06] dark:divide-white/[0.07]">
                {filteredHotPages.map((p) => (
                  <tr
                    key={p.id}
                    className="transition-colors hover:bg-black/[0.02] dark:hover:bg-white/[0.03]"
                  >
                    <td className="px-4 py-3">
                      <button
                        type="button"
                        onClick={() => onOpenPage(p.id)}
                        className="font-medium text-[#2F2E2B] hover:underline dark:text-white"
                      >
                        {p.icon} {p.title || 'Untitled'}
                      </button>
                      <div className="mt-0.5 font-mono text-[11px] text-[#787774] dark:text-[#9B9A97]">
                        {p.id}
                        {p.latestArchiveId ? ` · Archive ${p.latestArchiveId}` : ''}
                      </div>
                    </td>
                    <td className="px-4 py-3 text-right font-mono tabular-nums text-[#2F2E2B] dark:text-white">
                      {p.charCount.toLocaleString('en-US')} chars
                    </td>
                    <td className="px-4 py-3 text-[#5A5852] dark:text-[#B8B7B2]">
                      {p.compactionImmune
                        ? 'Keep Full · Immune'
                        : p.isColdArchived
                          ? 'Cold-Shelved · Hidden from search'
                          : p.latestArchiveId
                            ? 'Hot ~1k Digest'
                            : 'Hot Full Page'}
                    </td>
                    <td className="px-4 py-3 text-right">
                      <div className="inline-flex items-center justify-end gap-2">
                        <button
                          type="button"
                          onClick={() => handleToggleImmunity(p.id, !p.compactionImmune)}
                          className={`inline-flex items-center gap-1 rounded-md border px-2.5 py-1 text-xs font-medium whitespace-nowrap shrink-0 transition-colors ${
                            p.compactionImmune
                              ? 'border-amber-600/35 bg-amber-500/10 text-amber-800 dark:border-amber-400/35 dark:text-amber-300'
                              : 'border-black/[0.12] text-[#5A5852] hover:bg-black/[0.04] dark:border-white/[0.14] dark:text-[#B8B7B2] dark:hover:bg-white/[0.06]'
                          }`}
                        >
                          {p.compactionImmune ? (
                            <Lock className="h-3 w-3" />
                          ) : (
                            <Unlock className="h-3 w-3" />
                          )}
                          <span>{p.compactionImmune ? 'Keep Full On' : 'Keep Full'}</span>
                        </button>

                        {!p.compactionImmune && (
                          <button
                            type="button"
                            onClick={() => handleCompactSinglePage(p.id)}
                            className="rounded-md border border-black/[0.12] px-2.5 py-1 text-xs font-medium text-[#2F2E2B] whitespace-nowrap shrink-0 hover:bg-black/[0.04] dark:border-white/[0.14] dark:text-[#E6E5E1] dark:hover:bg-white/[0.07]"
                          >
                            Boil Down
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* TAB 3: AUTO-COMPACTION POLICY */}
      {activeTab === 'policy' && (
        <form onSubmit={handleSavePolicy} className="mt-6 max-w-2xl space-y-5">
          <div className="flex items-center justify-between gap-4 border-b border-black/[0.07] pb-4 dark:border-white/[0.08]">
            <div>
              <div className="text-sm font-semibold text-[#2F2E2B] dark:text-white">
                Automatic Background Compaction
              </div>
              <div className="mt-0.5 text-xs text-[#787774] dark:text-[#9B9A97]">
                Engine:{' '}
                {data?.aiDistillerAvailable
                  ? 'Gemini 4 Hydrogen structured distiller + deterministic fallback'
                  : 'Deterministic zero-LLM structural distiller (offline-ready)'}
              </div>
            </div>
            <input
              type="checkbox"
              checked={autoEnabled}
              onChange={(e) => setAutoEnabled(e.target.checked)}
              aria-label="Enable automatic background compaction"
              className="h-4 w-4 accent-[#2383E2]"
            />
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label className="block text-xs font-medium text-[#2F2E2B] dark:text-[#E6E5E1]">
                Page Size Threshold (characters)
              </label>
              <input
                type="number"
                min={1500}
                max={250000}
                step={500}
                value={maxPageChars}
                onChange={(e) => setMaxPageChars(Number(e.target.value))}
                className="mt-1.5 h-9 w-full rounded-lg border border-black/[0.12] bg-transparent px-3 font-mono text-xs tabular-nums outline-none focus:border-[#2383E2] dark:border-white/[0.15]"
              />
              <p className="mt-1 text-[11px] text-[#787774]">
                Pages exceeding this size are boiled down automatically (default 15,000).
              </p>
            </div>

            <div>
              <label className="block text-xs font-medium text-[#2F2E2B] dark:text-[#E6E5E1]">
                Target Boiled Digest Size (characters)
              </label>
              <input
                type="number"
                min={400}
                max={4000}
                step={100}
                value={targetDigestChars}
                onChange={(e) => setTargetDigestChars(Number(e.target.value))}
                className="mt-1.5 h-9 w-full rounded-lg border border-black/[0.12] bg-transparent px-3 font-mono text-xs tabular-nums outline-none focus:border-[#2383E2] dark:border-white/[0.15]"
              />
              <p className="mt-1 text-[11px] text-[#787774]">
                Target summary length including Cold Archive link (default 1,000).
              </p>
            </div>

            <div>
              <label className="block text-xs font-medium text-[#2F2E2B] dark:text-[#E6E5E1]">
                Stale Inactivity Window (days)
              </label>
              <input
                type="number"
                min={1}
                max={365}
                value={staleDays}
                onChange={(e) => setStaleDays(Number(e.target.value))}
                className="mt-1.5 h-9 w-full rounded-lg border border-black/[0.12] bg-transparent px-3 font-mono text-xs tabular-nums outline-none focus:border-[#2383E2] dark:border-white/[0.15]"
              />
              <p className="mt-1 text-[11px] text-[#787774]">
                Untouched pages older than this are shelved from hot agent search.
              </p>
            </div>

            <div>
              <label className="block text-xs font-medium text-[#2F2E2B] dark:text-[#E6E5E1]">
                Active-Edit Safety Cooldown (minutes)
              </label>
              <input
                type="number"
                min={0}
                max={1440}
                value={editCooldownMinutes}
                onChange={(e) => setEditCooldownMinutes(Number(e.target.value))}
                className="mt-1.5 h-9 w-full rounded-lg border border-black/[0.12] bg-transparent px-3 font-mono text-xs tabular-nums outline-none focus:border-[#2383E2] dark:border-white/[0.15]"
              />
              <p className="mt-1 text-[11px] text-[#787774]">
                Never auto-compacts a page edited within this window (default 30 mins).
              </p>
            </div>
          </div>

          <div className="space-y-3 border-t border-black/[0.07] pt-4 dark:border-white/[0.08]">
            <label className="flex cursor-pointer items-center justify-between gap-3 text-xs">
              <span>
                <strong className="font-medium text-[#2F2E2B] dark:text-white">
                  Auto-Archive Finished, Done, or Shipped Items
                </strong>
                <span className="block text-[11px] text-[#787774]">
                  Shelves finished pages and resolved Agent Board handoff threads from default hot
                  search.
                </span>
              </span>
              <input
                type="checkbox"
                checked={autoArchiveFinished}
                onChange={(e) => setAutoArchiveFinished(e.target.checked)}
                className="h-4 w-4 accent-[#2383E2]"
              />
            </label>

            <label className="flex cursor-pointer items-center justify-between gap-3 text-xs">
              <span>
                <strong className="font-medium text-[#2F2E2B] dark:text-white">
                  Sweep Completed [x] Task Sections
                </strong>
                <span className="block text-[11px] text-[#787774]">
                  Moves checked-off task groups into linked Cold Archive snapshots while leaving
                  open [ ] tasks untouched.
                </span>
              </span>
              <input
                type="checkbox"
                checked={sweepCompletedTodos}
                onChange={(e) => setSweepCompletedTodos(e.target.checked)}
                className="h-4 w-4 accent-[#2383E2]"
              />
            </label>
          </div>

          <div>
            <label className="block text-xs font-medium text-[#2F2E2B] dark:text-[#E6E5E1]">
              Completion Trigger Keywords (comma-separated)
            </label>
            <input
              type="text"
              value={finishedKeywordsInput}
              onChange={(e) => setFinishedKeywordsInput(e.target.value)}
              className="mt-1.5 h-9 w-full rounded-lg border border-black/[0.12] bg-transparent px-3 text-xs outline-none focus:border-[#2383E2] dark:border-white/[0.15]"
            />
          </div>

          <div className="pt-2">
            <button
              type="submit"
              disabled={savingPolicy}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#2383E2] px-4 py-2 text-xs font-semibold text-white whitespace-nowrap shrink-0 hover:bg-[#1B6EC2] disabled:opacity-50"
            >
              <Sliders className="h-3.5 w-3.5" />
              <span>{savingPolicy ? 'Saving…' : 'Save Auto-Compaction Rules'}</span>
            </button>
          </div>
        </form>
      )}

      {/* TAB 4: CODEX MCP SWEEPER INTEGRATION */}
      {activeTab === 'codex-mcp' && (
        <div className="mt-6 max-w-3xl space-y-5">
          <div>
            <h2 className="text-sm font-semibold text-[#2F2E2B] dark:text-white">
              First-Class MCP Tools for Independent Codex &amp; Claude Sessions
            </h2>
            <p className="mt-1 text-xs leading-relaxed text-[#5A5852] dark:text-[#B8B7B2]">
              Your external Codex agent no longer needs to manually scrape and delete old text. Folio
              exposes atomic JSON-RPC 2.0 MCP tools on <code className="font-mono">/api/mcp</code>{' '}
              that freeze the SHA-256 original, write Codex’s ~1,000-character digest, and link old
              conversations into new ones in a single transaction.
            </p>
          </div>

          <div className="divide-y divide-black/[0.07] rounded-xl border border-black/[0.08] text-xs dark:divide-white/[0.08] dark:border-white/[0.09]">
            {[
              {
                tool: 'list_compaction_candidates',
                desc: 'Returns pages >15,000 chars, Finished/Done/Shipped pages, checked [x] task pages, and resolved handoff threads.',
              },
              {
                tool: 'compact_page_to_digest',
                desc: 'Accepts Codex’s ~1,000-char digestMarkdown + optional linkedSuccessorId, freezes the 50k+ verbatim original in Cold Archive, and stamps the archive link.',
              },
              {
                tool: 'archive_finished_item',
                desc: 'Shelves a Finished page or resolved AgentThread from hot search and links it directly into the new continuation thread or page.',
              },
              {
                tool: 'get_cold_archive_entry',
                desc: 'Retrieves the 100% verbatim original text on demand whenever an agent needs deep historical context.',
              },
              {
                tool: 'restore_compacted_page',
                desc: 'Restores the full verbatim original back to the active page while preserving post-compaction additions.',
              },
            ].map((row) => (
              <div key={row.tool} className="flex flex-col gap-1 px-4 py-3 sm:flex-row sm:items-baseline sm:gap-4">
                <code className="w-56 shrink-0 font-mono font-semibold text-[#2383E2] dark:text-[#6CB2F7]">
                  {row.tool}
                </code>
                <span className="text-[#5A5852] dark:text-[#B8B7B2]">{row.desc}</span>
              </div>
            ))}
          </div>

          <div className="rounded-xl border border-black/[0.08] bg-[#F9F9F8] p-4 dark:border-white/[0.09] dark:bg-[#20201F]">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-semibold text-[#2F2E2B] dark:text-white">
                Copyable Codex Sweeper Prompt
              </span>
              <button
                type="button"
                onClick={async () => {
                  try {
                    await navigator.clipboard.writeText(codexPromptSnippet);
                    setCopiedPrompt(true);
                    window.setTimeout(() => setCopiedPrompt(false), 1800);
                  } catch {
                    // ignore
                  }
                }}
                className="inline-flex items-center gap-1 rounded-md border border-black/[0.12] bg-white px-2.5 py-1 text-xs font-medium text-[#2F2E2B] hover:bg-black/[0.04] dark:border-white/[0.14] dark:bg-[#2A2A29] dark:text-[#E6E5E1]"
              >
                {copiedPrompt ? <Check className="h-3 w-3 text-[#0F7B6C]" /> : <Copy className="h-3 w-3" />}
                <span>{copiedPrompt ? 'Copied' : 'Copy Prompt'}</span>
              </button>
            </div>
            <pre className="mt-2.5 whitespace-pre-wrap font-mono text-[11.5px] leading-relaxed text-[#5A5852] dark:text-[#B8B7B2]">
              {codexPromptSnippet}
            </pre>
          </div>
        </div>
      )}

      <ColdArchiveInspectorDrawer
        archiveId={inspectorArchiveId}
        onClose={() => setInspectorArchiveId(null)}
        onOpenPage={onOpenPage}
        onRestored={async (res) => {
          await Promise.resolve(onForceSyncNow?.());
          onApplyLocalRestore?.({
            sourceId: res.sourceId,
            sourceKind: res.sourceKind,
            restoredMarkdown: res.restoredMarkdown,
          });
          await loadOverview();
          onShowToast?.(
            `Restored ${res.restoredChars.toLocaleString('en-US')} verbatim chars${
              res.preservedInterimBlockCount > 0
                ? ` (${res.preservedInterimBlockCount} recent line(s) preserved)`
                : ''
            }`
          );
        }}
      />
    </div>
  );
}
