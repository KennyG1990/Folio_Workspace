import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Archive,
  Bot,
  Check,
  CheckSquare,
  Copy,
  Eye,
  Lock,
  Play,
  RotateCcw,
  Search,
  Shield,
  ShieldCheck,
  Sliders,
  Unlock,
} from 'lucide-react';
import type {
  ClerkHeavyPageStat,
  ClerkPolicyRecord,
  ClerkRetirementCandidate,
  ClerkRowFlag,
  ClerkRunLogRecord,
} from '../types/notion';
import { ColdArchiveInspectorDrawer } from './ColdArchiveInspectorDrawer';
import { ProjectPolicyOverridesSection } from './ProjectPolicyOverridesSection';

interface ClerkLivePlanSummary {
  visibleRowsBefore: number;
  activeRowsBefore: number;
  standingRows: number;
  supersededRows: number;
  overCapBy: number;
  skippedCooldownIds: string[];
  retirementCandidates: ClerkRetirementCandidate[];
  eligibleRetirementsNow: ClerkRetirementCandidate[];
  detailsToTrim: Array<{
    threadId: string;
    title: string;
    ownerAgent: string;
    beforeChars: number;
    afterChars: number;
  }>;
  flagsToAdd: Array<{ threadId: string; title: string; flag: ClerkRowFlag }>;
  heaviestPages: ClerkHeavyPageStat[];
  duplicateTitles: string[];
  queueStats?: {
    pageId: string;
    title: string;
    totalChars: number;
    stateAndListChars: number;
    historyChars: number;
    overQueueLimit: boolean;
    needsOwnerCompact: boolean;
  } | null;
}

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
    protectedPatterns?: string[];
    ownerPageStateMaxChars?: number;
    ownerPageBodyMaxChars?: number;
    queueMaxChars?: number;
    lastSweepAt: string | null;
    lastSweepSummary: string;
  };
  clerkPolicy?: ClerkPolicyRecord;
  clerkLivePlan?: ClerkLivePlanSummary;
  clerkRuns?: ClerkRunLogRecord[];
  aiDistillerAvailable: boolean;
  metrics: {
    hotIndexDocCount: number;
    hotIndexTotalChars: number;
    shelvedDocCount: number;
    coldSnapshotCount: number;
    activeColdSnapshotCount: number;
    totalCharsSaved: number;
    compressionRatioPct: number;
    strictStatePageCount?: number;
    protectedPatternPageCount?: number;
    visibleBoardRows?: number;
    activeBoardRows?: number;
    boardActiveCap?: number;
    standingBoardRows?: number;
    supersededBoardRows?: number;
    pendingRetirementReadyCount?: number;
    pendingRetirementWaitingCount?: number;
  };
  indexedPages: Array<{
    id: string;
    title: string;
    icon: string;
    pageType: string;
    charCount: number;
    pageMode?: 'protected_pattern' | 'strict_verbatim_state' | 'strict_queue' | 'regular_note';
    matchedProtectedPattern?: string | null;
    stateChars?: number;
    historyChars?: number;
    budgetWarning?: 'OVER_STATE_BUDGET' | 'QUEUE_NEEDS_OWNER_COMPACT' | null;
    budgetWarningDetail?: string | null;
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
  pageMode?: string;
  stateChars?: number;
  historyChars?: number;
  budgetWarning?: string | null;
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
  onOpenDelegate?: () => void;
  onOpenPermissions?: () => void;
}

function formatTriggerShort(reason: string | null): string {
  switch (reason) {
    case 'strict_verbatim_state':
      return 'Strict Verbatim-State';
    case 'clerk_retirement':
      return 'Board Clerk Retirement';
    case 'clerk_details_trim':
      return 'Board Details Trim';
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

function formatPageModeLabel(mode?: string, pattern?: string | null): string {
  switch (mode) {
    case 'protected_pattern':
      return pattern ? `Protected (${pattern})` : 'Protected Pattern';
    case 'strict_verbatim_state':
      return 'Strict Verbatim-State';
    case 'strict_queue':
      return 'Strict Queue';
    default:
      return 'Regular Note · AI Digest';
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
  onOpenDelegate,
  onOpenPermissions,
}: ContextCompactorViewProps) {
  const [data, setData] = useState<CompactorOverviewData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<
    'clerk' | 'archives' | 'hot-index' | 'policy' | 'codex-mcp'
  >('clerk');
  const [archiveFilter, setArchiveFilter] = useState<
    'all' | 'page' | 'completed_section' | 'handoff_thread'
  >('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [sweeping, setSweeping] = useState(false);
  const [previewing, setPreviewing] = useState(false);
  const [clerkRunning, setClerkRunning] = useState(false);
  const [approvingBatch, setApprovingBatch] = useState(false);
  const [selectedRetireIds, setSelectedRetireIds] = useState<string[]>([]);
  const [previewData, setPreviewData] = useState<{
    candidates: PreviewCandidateItem[];
    threadCandidates: Array<{
      threadId: string;
      title: string;
      status: string;
      ageHours?: number;
      eligibleNow?: boolean;
      blockedBy?: string | null;
      triggerReason: string;
    }>;
  } | null>(null);
  const [inspectorArchiveId, setInspectorArchiveId] = useState<string | null>(null);
  const [savingPolicy, setSavingPolicy] = useState(false);
  const [copiedPrompt, setCopiedPrompt] = useState(false);

  // Unified editable policy draft (Page Compactor + Board Clerk)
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

  // Board Clerk & Strict Verbatim-State rules
  const [clerkEnabled, setClerkEnabled] = useState(true);
  const [activeCap, setActiveCap] = useState(20);
  const [retirementWaitHours, setRetirementWaitHours] = useState(6);
  const [maxDetailsChars, setMaxDetailsChars] = useState(300);
  const [maxCommentsBeforeRotation, setMaxCommentsBeforeRotation] = useState(30);
  const [maxArchivesPerRun, setMaxArchivesPerRun] = useState(5);
  const [ownerPageStateMaxChars, setOwnerPageStateMaxChars] = useState(1500);
  const [ownerPageBodyMaxChars, setOwnerPageBodyMaxChars] = useState(30000);
  const [queueMaxChars, setQueueMaxChars] = useState(6000);
  const [requireApprovalForRetirement, setRequireApprovalForRetirement] = useState(true);
  const [protectedPatternsInput, setProtectedPatternsInput] = useState(
    'CONTRACT - READ FIRST, DEPLOY LOCK, JOBS, CLERK, START HERE, PAPER-LITE-1'
  );

  const loadOverview = useCallback(async () => {
    try {
      const res = await fetch('/api/compactor/overview');
      if (!res.ok) throw new Error('Failed to load Context Compactor & Board Clerk overview.');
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

      if (json.clerkPolicy) {
        setClerkEnabled(json.clerkPolicy.enabled);
        setActiveCap(json.clerkPolicy.activeCap);
        setRetirementWaitHours(json.clerkPolicy.retirementWaitHours);
        setMaxDetailsChars(json.clerkPolicy.maxDetailsChars);
        setMaxCommentsBeforeRotation(json.clerkPolicy.maxCommentsBeforeRotation);
        setMaxArchivesPerRun(json.clerkPolicy.maxArchivesPerRun);
        setOwnerPageStateMaxChars(json.clerkPolicy.ownerPageStateMaxChars);
        setOwnerPageBodyMaxChars(json.clerkPolicy.ownerPageBodyMaxChars);
        setQueueMaxChars(json.clerkPolicy.queueMaxChars);
        setRequireApprovalForRetirement(json.clerkPolicy.requireApprovalForRetirement);
        setProtectedPatternsInput(json.clerkPolicy.protectedPatterns.join(', '));
      }

      if (json.clerkLivePlan) {
        const eligibleIds = json.clerkLivePlan.retirementCandidates
          .filter((c) => c.eligibleNow)
          .map((c) => c.threadId);
        setSelectedRetireIds((prev) => {
          const validPrev = prev.filter((id) => eligibleIds.includes(id));
          return validPrev.length > 0 ? validPrev : eligibleIds;
        });
      }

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
          actorName: 'Folio Unified Sweep',
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json.error || 'Unified sweep failed.');
      setPreviewData(null);
      await Promise.resolve(onForceSyncNow?.());
      await loadOverview();
      onShowToast?.(json.summary || 'Unified sweep completed.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unified sweep failed.');
    } finally {
      setSweeping(false);
    }
  };

  const handleRunBoardClerk = async (mode: 'dry_run' | 'execute') => {
    setClerkRunning(true);
    setError(null);
    try {
      const res = await fetch('/api/clerk/run', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ mode, triggeredBy: 'Workspace Owner' }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json.error || 'Board Clerk run failed.');
      await loadOverview();
      onShowToast?.(json.run?.summaryLine || `Board Clerk ${mode} completed.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Board Clerk run failed.');
    } finally {
      setClerkRunning(false);
    }
  };

  const handleApproveRetirementBatch = async () => {
    if (selectedRetireIds.length === 0) return;
    setApprovingBatch(true);
    setError(null);
    try {
      const res = await fetch('/api/clerk/approve-batch', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          threadIds: selectedRetireIds,
          approvedBy: 'Workspace Owner',
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json.error || 'Retirement batch approval failed.');
      const retiredCount = json.result?.retired?.length ?? 0;
      const skippedCount = json.result?.skipped?.length ?? 0;
      await loadOverview();
      onShowToast?.(
        `Retired ${retiredCount} verified thread(s) into Cold Archive${
          skippedCount > 0 ? ` (${skippedCount} skipped on revalidation)` : ''
        }.`
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not approve retirement batch.');
    } finally {
      setApprovingBatch(false);
    }
  };

  const handleCompactSinglePage = async (pageId: string) => {
    setError(null);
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
          isColdArchived: Boolean(json.isShelvedFromSearch),
        });
      }
      await loadOverview();
      setPreviewData((prev) =>
        prev
          ? { ...prev, candidates: prev.candidates.filter((c) => c.pageId !== pageId) }
          : null
      );
      const modeVerb =
        json.summaryEngine === 'strict-verbatim-state'
          ? 'Trimmed history below verbatim STATE on'
          : 'Boiled';
      onShowToast?.(
        `${modeVerb} "${json.title}" from ${Number(json.originalChars).toLocaleString('en-US')} to ${Number(json.digestChars).toLocaleString('en-US')} chars (${json.archiveId})`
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

  const handleSaveUnifiedPolicy = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingPolicy(true);
    setError(null);
    try {
      const keywords = finishedKeywordsInput
        .split(',')
        .map((s) => s.trim().toLowerCase())
        .filter((s) => s.length >= 2);
      const patterns = protectedPatternsInput
        .split(',')
        .map((s) => s.trim())
        .filter((s) => s.length >= 2);
      const clampedCooldown = Math.max(5, Math.min(240, Number(editCooldownMinutes) || 30));

      const [compRes, clerkRes] = await Promise.all([
        fetch('/api/compactor/policy', {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            autoEnabled,
            maxPageChars: Math.max(1500, Math.min(250000, Number(maxPageChars) || 15000)),
            targetDigestChars: Math.max(400, Math.min(4000, Number(targetDigestChars) || 1000)),
            staleDays: Math.max(1, Math.min(365, Number(staleDays) || 14)),
            editCooldownMinutes: clampedCooldown,
            autoArchiveFinished,
            sweepCompletedTodos,
            finishedKeywords:
              keywords.length > 0 ? keywords : ['finished', 'done', 'shipped', 'completed'],
            protectedPatterns:
              patterns.length > 0
                ? patterns
                : ['CONTRACT - READ FIRST', 'DEPLOY LOCK', 'JOBS', 'CLERK', 'START HERE', 'PAPER-LITE-1'],
            ownerPageStateMaxChars: Math.max(300, Math.min(10000, Number(ownerPageStateMaxChars) || 1500)),
            ownerPageBodyMaxChars: Math.max(5000, Math.min(200000, Number(ownerPageBodyMaxChars) || 30000)),
            queueMaxChars: Math.max(1000, Math.min(50000, Number(queueMaxChars) || 6000)),
          }),
        }),
        fetch('/api/clerk/policy', {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            enabled: clerkEnabled,
            activeCap: Math.max(1, Math.min(200, Number(activeCap) || 20)),
            retirementWaitHours: Math.max(1, Math.min(168, Number(retirementWaitHours) || 6)),
            editCooldownMinutes: clampedCooldown,
            maxDetailsChars: Math.max(100, Math.min(2000, Number(maxDetailsChars) || 300)),
            maxCommentsBeforeRotation: Math.max(
              5,
              Math.min(200, Number(maxCommentsBeforeRotation) || 30)
            ),
            maxArchivesPerRun: Math.max(1, Math.min(25, Number(maxArchivesPerRun) || 5)),
            ownerPageStateMaxChars: Math.max(300, Math.min(10000, Number(ownerPageStateMaxChars) || 1500)),
            ownerPageBodyMaxChars: Math.max(5000, Math.min(200000, Number(ownerPageBodyMaxChars) || 30000)),
            queueMaxChars: Math.max(1000, Math.min(50000, Number(queueMaxChars) || 6000)),
            requireApprovalForRetirement,
            protectedPatterns:
              patterns.length > 0
                ? patterns
                : ['CONTRACT - READ FIRST', 'DEPLOY LOCK', 'JOBS', 'CLERK', 'START HERE', 'PAPER-LITE-1'],
          }),
        }),
      ]);

      if (!compRes.ok || !clerkRes.ok) {
        throw new Error('Could not save unified compaction & Board Clerk rules.');
      }
      await loadOverview();
      onShowToast?.('Saved unified Compactor & Board Clerk rules.');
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
    return data.indexedPages.filter(
      (p) => !q || p.title.toLowerCase().includes(q) || p.id.toLowerCase().includes(q)
    );
  }, [data, searchQuery]);

  const clerkPlan = data?.clerkLivePlan;
  const eligibleRetirements = useMemo(
    () => (clerkPlan?.retirementCandidates || []).filter((c) => c.eligibleNow),
    [clerkPlan]
  );

  const codexPromptSnippet = `Run Folio Clerk & Context Compactor via /api/mcp (Folio enforces protected patterns, 30m cooldown, SHA-256 snapshotting, and verbatim STATE preservation atomically):
1. Call run_board_clerk({ mode: "dry_run" }) and list_compaction_candidates({}) to inspect active rows vs. 20 cap, 6-hour retirement readiness, duplicate (1) titles, and oversized pages.
2. Execute run_board_clerk({ mode: "execute" }) to trim >300-char board Details (archiving full text verbatim) and add 1/day flags without changing Status, Verdict, or Awaiting.
3. For Owner Pages with a ## STATE block over 30,000 chars (or THE QUEUE over 6,000 chars), call compact_page_to_digest({ pageId, mode: "strict_verbatim_state" }) — Folio keeps STATE word-for-word untouched and archives only history below it. Never rewrite owner facts.
4. For regular notes over 15,000 chars, call compact_page_to_digest({ pageId, digestMarkdown }) with a ~1,000-char summary preserving open [ ] tasks.
5. Present any eligible 6-hour retirement candidates to the owner for approval; once approved, call approve_clerk_retirement_batch({ threadIds }). Use get_cold_archive_entry({ archiveId }) whenever deep verbatim history is needed.`;

  return (
    <div
      data-testid="context-compactor-view"
      className="mx-auto w-full max-w-[1160px] px-6 py-8 text-[#2F2E2B] dark:text-[#E6E5E1]"
    >
      {/* Top Heading & Primary Actions */}
      <div className="flex flex-wrap items-start justify-between gap-4 border-b border-black/[0.08] pb-6 dark:border-white/[0.09]">
        <div className="max-w-2xl">
          <div className="text-xs font-medium text-[#787774] dark:text-[#9B9A97]">
            Strict Verbatim-State Hygiene · 6-Hour Board Clerk · SHA-256 Cold Archive
          </div>
          <h1 className="mt-1 text-2xl font-semibold tracking-tight text-[#2F2E2B] dark:text-white">
            Context Compactor &amp; Board Clerk
          </h1>
          <p className="mt-1.5 text-sm leading-relaxed text-[#5A5852] dark:text-[#B8B7B2]">
            Keeps owner <span className="font-mono text-[13px]">## STATE</span> blocks word-for-word
            untouched while archiving history below them, distills regular notes, and gates verified
            Agent Board retirements behind a 6-hour hold and 1-click batch approval.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {onOpenDelegate && (
            <button
              type="button"
              data-testid="compactor-open-delegate-btn"
              onClick={onOpenDelegate}
              className="inline-flex items-center gap-1.5 rounded-lg border border-black/[0.12] bg-white px-3 py-2 text-xs font-medium text-[#2F2E2B] whitespace-nowrap shrink-0 transition-colors hover:bg-black/[0.04] dark:border-white/[0.14] dark:bg-[#222221] dark:text-[#E6E5E1] dark:hover:bg-white/[0.07]"
            >
              <Bot className="h-3.5 w-3.5 text-[#2383E2]" />
              <span>Delegate</span>
            </button>
          )}

          {onOpenPermissions && (
            <button
              type="button"
              data-testid="compactor-open-permissions-btn"
              onClick={onOpenPermissions}
              className="inline-flex items-center gap-1.5 rounded-lg border border-black/[0.12] bg-white px-3 py-2 text-xs font-medium text-[#2F2E2B] whitespace-nowrap shrink-0 transition-colors hover:bg-black/[0.04] dark:border-white/[0.14] dark:bg-[#222221] dark:text-[#E6E5E1] dark:hover:bg-white/[0.07]"
            >
              <Shield className="h-3.5 w-3.5 text-[#787774]" />
              <span>Permissions</span>
            </button>
          )}

          <button
            type="button"
            data-testid="compactor-preview-btn"
            disabled={previewing || sweeping}
            onClick={handleRunDryPreview}
            className="inline-flex items-center gap-1.5 rounded-lg border border-black/[0.12] bg-white px-3.5 py-2 text-xs font-medium text-[#2F2E2B] whitespace-nowrap shrink-0 transition-colors hover:bg-black/[0.04] disabled:opacity-50 dark:border-white/[0.14] dark:bg-[#222221] dark:text-[#E6E5E1] dark:hover:bg-white/[0.07]"
          >
            <Eye className="h-3.5 w-3.5" />
            <span>{previewing ? 'Scanning…' : 'Dry-Run Scan'}</span>
          </button>

          <button
            type="button"
            data-testid="compactor-run-sweep-btn"
            disabled={sweeping}
            onClick={handleRunSweepNow}
            className="inline-flex items-center gap-1.5 rounded-lg bg-[#2383E2] px-4 py-2 text-xs font-semibold text-white whitespace-nowrap shrink-0 transition-colors hover:bg-[#1B6EC2] disabled:opacity-50"
          >
            <Play className="h-3.5 w-3.5" />
            <span>{sweeping ? 'Running…' : 'Run Sweep & Clerk'}</span>
          </button>
        </div>
      </div>

      {error && (
        <div className="mt-5 rounded-lg border border-red-500/25 bg-red-50/70 px-4 py-3 text-xs text-red-800 dark:border-red-400/25 dark:bg-red-950/35 dark:text-red-200">
          {error}
        </div>
      )}

      {/* 4-Metric Unified KPI Strip (single-elevation hairline dividers, tabular figures) */}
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
            {data
              ? `${data.metrics.hotIndexDocCount} active · ${data.metrics.strictStatePageCount ?? 0} Strict STATE`
              : 'Loading…'}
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
              : 'Zero-LLM Strict STATE ready'}
          </div>
        </div>

        <div className="bg-white p-4 dark:bg-[#1E1E1D]">
          <div className="text-xs text-[#787774] dark:text-[#9B9A97]">Active Board Rows</div>
          <div
            data-testid="kpi-board-rows"
            className={`mt-1 whitespace-nowrap font-mono text-lg font-semibold tabular-nums sm:text-xl ${
              (data?.clerkLivePlan?.overCapBy ?? 0) > 0
                ? 'text-red-600 dark:text-red-400'
                : 'text-[#2F2E2B] dark:text-white'
            }`}
          >
            {data
              ? `${data.metrics.activeBoardRows ?? 0} / ${data.metrics.boardActiveCap ?? 20} cap`
              : '—'}
          </div>
          <div className="mt-1 text-xs font-mono tabular-nums text-[#787774] dark:text-[#9B9A97]">
            {data
              ? `${data.metrics.pendingRetirementReadyCount ?? 0} ready · ${data.metrics.pendingRetirementWaitingCount ?? 0} in 6h hold`
              : 'Loading…'}
          </div>
        </div>

        <div className="bg-white p-4 dark:bg-[#1E1E1D]">
          <div className="text-xs text-[#787774] dark:text-[#9B9A97]">Cold Snapshots Stored</div>
          <div
            data-testid="kpi-cold-snapshots"
            className="mt-1 whitespace-nowrap font-mono text-lg font-semibold tabular-nums text-[#2F2E2B] sm:text-xl dark:text-white"
          >
            {data ? data.metrics.coldSnapshotCount.toLocaleString('en-US') : '—'}
          </div>
          <div className="mt-1 text-xs text-[#787774] dark:text-[#9B9A97]">
            100% verbatim · SHA-256 verified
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
                board retirement candidate(s) evaluated without mutating timestamps.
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
              All agent-exposed pages and board rows are currently lean and within budget.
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
                      <span>{formatPageModeLabel(cand.pageMode)}</span>
                      <span aria-hidden="true"> · </span>
                      <span>{formatTriggerShort(cand.triggerReason)}</span>
                      {cand.pageMode === 'strict_verbatim_state' && (
                        <>
                          <span aria-hidden="true"> · </span>
                          <span>Keeps {cand.stateChars?.toLocaleString('en-US')}c STATE verbatim</span>
                        </>
                      )}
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
                      {cand.pageMode === 'strict_verbatim_state' || cand.pageMode === 'strict_queue'
                        ? 'Trim History'
                        : 'Compact Page'}
                    </button>
                  </div>
                </div>
              ))}
              {previewData.threadCandidates.map((tc) => (
                <div
                  key={tc.threadId}
                  className="flex flex-wrap items-center justify-between gap-3 py-2.5 text-xs"
                >
                  <div className="min-w-0">
                    <div className="font-medium text-[#2F2E2B] dark:text-white">{tc.title}</div>
                    <div className="mt-0.5 text-[#787774] dark:text-[#9B9A97]">
                      <span>Board Thread ({tc.status})</span>
                      <span aria-hidden="true"> · </span>
                      <span>
                        {tc.eligibleNow
                          ? 'Ready for 1-click batch approval'
                          : tc.blockedBy || 'Held by 6h retirement clock'}
                      </span>
                    </div>
                  </div>
                  <span className="font-mono tabular-nums text-[#787774] dark:text-[#9B9A97]">
                    {typeof tc.ageHours === 'number' ? `${tc.ageHours}h old` : 'Checked'}
                  </span>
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
              {
                id: 'clerk',
                label:
                  eligibleRetirements.length > 0
                    ? `Board Clerk & Batch (${eligibleRetirements.length})`
                    : 'Board Clerk & Batch',
              },
              { id: 'archives', label: 'Cold Archive Vault' },
              { id: 'hot-index', label: 'Hot Index & Locks' },
              { id: 'policy', label: 'Rules & Protected Patterns' },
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

      {/* TAB 1: UNIFIED BOARD CLERK, 6-HOUR RETIREMENT BATCH & STRICT OWNER PAGES */}
      {activeTab === 'clerk' && (
        <div data-testid="clerk-unified-panel" className="mt-6 space-y-8">
          {/* Board Hygiene Summary & Clerk Actions */}
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div className="text-xs text-[#5A5852] dark:text-[#B8B7B2]">
              <span className="font-semibold text-[#2F2E2B] dark:text-white">
                Board Governance
              </span>
              <span aria-hidden="true"> · </span>
              <span className="font-mono tabular-nums">
                {clerkPlan?.visibleRowsBefore ?? 0} visible
              </span>
              <span aria-hidden="true"> · </span>
              <span className="font-mono tabular-nums">
                {clerkPlan?.activeRowsBefore ?? 0} / {data?.clerkPolicy?.activeCap ?? 20} active
              </span>
              <span aria-hidden="true"> · </span>
              <span className="font-mono tabular-nums">
                {clerkPlan?.standingRows ?? 0} protected/standing
              </span>
              <span aria-hidden="true"> · </span>
              <span className="font-mono tabular-nums">
                {clerkPlan?.supersededRows ?? 0} superseded
              </span>
              <span aria-hidden="true"> · </span>
              <span className="font-mono tabular-nums">
                {data?.clerkPolicy?.retirementWaitHours ?? 6}h hold ·{' '}
                {data?.clerkPolicy?.editCooldownMinutes ?? 30}m cooldown
              </span>
            </div>

            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                data-testid="clerk-dry-run-btn"
                disabled={clerkRunning}
                onClick={() => handleRunBoardClerk('dry_run')}
                className="rounded-lg border border-black/[0.12] px-3 py-1.5 text-xs font-medium text-[#2F2E2B] whitespace-nowrap shrink-0 hover:bg-black/[0.04] disabled:opacity-50 dark:border-white/[0.14] dark:text-[#E6E5E1] dark:hover:bg-white/[0.06]"
              >
                Dry-Run Clerk
              </button>
              <button
                type="button"
                data-testid="clerk-execute-btn"
                disabled={clerkRunning}
                onClick={() => handleRunBoardClerk('execute')}
                className="rounded-lg border border-[#2383E2]/40 bg-[#2383E2]/10 px-3 py-1.5 text-xs font-semibold text-[#2383E2] whitespace-nowrap shrink-0 hover:bg-[#2383E2]/15 disabled:opacity-50 dark:text-[#6CB2F7]"
              >
                {clerkRunning ? 'Running Clerk…' : 'Run Board Clerk'}
              </button>
            </div>
          </div>

          {/* 1-Click Pending Retirement Approval Batch */}
          <section>
            <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-sm font-semibold text-[#2F2E2B] dark:text-white">
                  6-Hour Retirement Approval Batch
                </h2>
                <p className="mt-0.5 text-xs text-[#787774] dark:text-[#9B9A97]">
                  Only threads passing strict closure criteria (Awaiting = Nobody + VERIFIED /
                  WITHDRAWN, or SUPERSEDED with a live successor) and clearing the{' '}
                  {data?.clerkPolicy?.retirementWaitHours ?? 6}-hour hold can be retired.
                </p>
              </div>
              <button
                type="button"
                data-testid="approve-retirement-batch-btn"
                disabled={approvingBatch || selectedRetireIds.length === 0}
                onClick={handleApproveRetirementBatch}
                className="inline-flex items-center gap-1.5 rounded-lg bg-[#2383E2] px-3.5 py-2 text-xs font-semibold text-white whitespace-nowrap shrink-0 hover:bg-[#1B6EC2] disabled:cursor-not-allowed disabled:opacity-45"
              >
                <CheckSquare className="h-3.5 w-3.5" />
                <span>
                  {approvingBatch
                    ? 'Retiring…'
                    : `Approve Selected Batch (${selectedRetireIds.length})`}
                </span>
              </button>
            </div>

            {!clerkPlan || clerkPlan.retirementCandidates.length === 0 ? (
              <div className="rounded-xl border border-black/[0.08] px-5 py-7 text-xs text-[#787774] dark:border-white/[0.09] dark:text-[#9B9A97]">
                No board threads currently qualify for retirement. Verified threads automatically
                enter the {data?.clerkPolicy?.retirementWaitHours ?? 6}-hour hold queue here once{' '}
                <span className="font-mono">Awaiting = Nobody</span> and{' '}
                <span className="font-mono">Verdict = VERIFIED</span>.
              </div>
            ) : (
              <div className="overflow-x-auto rounded-xl border border-black/[0.08] dark:border-white/[0.09]">
                <table className="w-full border-collapse text-left text-xs">
                  <thead>
                    <tr className="border-b border-black/[0.08] bg-[#F9F9F8] text-[#787774] dark:border-white/[0.09] dark:bg-[#20201F] dark:text-[#9B9A97]">
                      <th className="w-10 px-3 py-2.5 text-center">
                        <input
                          type="checkbox"
                          aria-label="Select all ready retirement rows"
                          checked={
                            eligibleRetirements.length > 0 &&
                            eligibleRetirements.every((c) => selectedRetireIds.includes(c.threadId))
                          }
                          disabled={eligibleRetirements.length === 0}
                          onChange={(e) => {
                            if (e.target.checked) {
                              setSelectedRetireIds(eligibleRetirements.map((c) => c.threadId));
                            } else {
                              setSelectedRetireIds([]);
                            }
                          }}
                          className="h-3.5 w-3.5 accent-[#2383E2]"
                        />
                      </th>
                      <th className="px-4 py-2.5 font-medium">Thread &amp; Owner</th>
                      <th className="px-4 py-2.5 font-medium">Closure Evidence</th>
                      <th className="px-4 py-2.5 text-right font-medium">Hold Age</th>
                      <th className="px-4 py-2.5 font-medium">Eligibility Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-black/[0.06] dark:divide-white/[0.07]">
                    {clerkPlan.retirementCandidates.map((cand) => {
                      const checked = selectedRetireIds.includes(cand.threadId);
                      return (
                        <tr
                          key={cand.threadId}
                          data-testid={`retirement-row-${cand.threadId}`}
                          className="transition-colors hover:bg-black/[0.02] dark:hover:bg-white/[0.03]"
                        >
                          <td className="px-3 py-3 text-center">
                            <input
                              type="checkbox"
                              aria-label={`Select ${cand.title} for retirement`}
                              disabled={!cand.eligibleNow}
                              checked={checked}
                              onChange={(e) => {
                                if (e.target.checked) {
                                  setSelectedRetireIds((prev) =>
                                    Array.from(new Set([...prev, cand.threadId]))
                                  );
                                } else {
                                  setSelectedRetireIds((prev) =>
                                    prev.filter((id) => id !== cand.threadId)
                                  );
                                }
                              }}
                              className="h-3.5 w-3.5 accent-[#2383E2] disabled:opacity-35"
                            />
                          </td>
                          <td className="px-4 py-3">
                            <div className="font-medium text-[#2F2E2B] dark:text-white">
                              {cand.title}
                            </div>
                            <div className="mt-0.5 text-[11px] text-[#787774] dark:text-[#9B9A97]">
                              Owner: {cand.ownerAgent}
                              {cand.lastCommitSha ? ` · Commit ${cand.lastCommitSha.slice(0, 7)}` : ''}
                              {cand.supersededByThreadId
                                ? ` · Successor ${cand.supersededByThreadId}`
                                : ''}
                            </div>
                          </td>
                          <td className="px-4 py-3 text-[#5A5852] dark:text-[#B8B7B2]">
                            <div>
                              {cand.verdict} · Awaiting {cand.awaitingActor}
                            </div>
                            <div className="mt-0.5 text-[11px] text-[#787774] dark:text-[#9B9A97]">
                              {cand.reason}
                            </div>
                          </td>
                          <td className="px-4 py-3 text-right font-mono tabular-nums text-[#2F2E2B] dark:text-white">
                            {cand.ageHours.toFixed(1)}h
                          </td>
                          <td className="px-4 py-3">
                            {cand.eligibleNow ? (
                              <span className="font-medium text-[#0F7B6C] dark:text-[#34D399]">
                                Ready for retirement
                              </span>
                            ) : (
                              <span className="text-amber-700 dark:text-amber-400">
                                {cand.blockedBy || 'Waiting on hold'}
                              </span>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </section>

          {/* 5 Heaviest Owner Pages & THE QUEUE (Strict Verbatim-State Health) */}
          <section>
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="text-sm font-semibold text-[#2F2E2B] dark:text-white">
                  Heaviest Owner Pages &amp; Strict Verbatim-State Health
                </h2>
                <p className="mt-0.5 text-xs text-[#787774] dark:text-[#9B9A97]">
                  Pages with a <span className="font-mono">## STATE</span> header keep their top{' '}
                  {(data?.clerkPolicy?.ownerPageStateMaxChars ?? 1500).toLocaleString('en-US')}-char
                  STATE word-for-word untouched and archive only historical text below it.
                </p>
              </div>
              {clerkPlan?.queueStats && (
                <div className="text-xs font-mono tabular-nums text-[#5A5852] dark:text-[#B8B7B2]">
                  THE QUEUE: {clerkPlan.queueStats.stateAndListChars.toLocaleString('en-US')} /{' '}
                  {(data?.clerkPolicy?.queueMaxChars ?? 6000).toLocaleString('en-US')} chars
                  {clerkPlan.queueStats.needsOwnerCompact ? ' · Owner compact needed' : ''}
                </div>
              )}
            </div>

            {clerkPlan && clerkPlan.heaviestPages.length > 0 ? (
              <div className="overflow-x-auto rounded-xl border border-black/[0.08] dark:border-white/[0.09]">
                <table className="w-full border-collapse text-left text-xs">
                  <thead>
                    <tr className="border-b border-black/[0.08] bg-[#F9F9F8] text-[#787774] dark:border-white/[0.09] dark:bg-[#20201F] dark:text-[#9B9A97]">
                      <th className="px-4 py-2.5 font-medium">Page</th>
                      <th className="px-4 py-2.5 font-medium">Compaction Mode</th>
                      <th className="px-4 py-2.5 text-right font-medium">STATE / History</th>
                      <th className="px-4 py-2.5 text-right font-medium">Total Size</th>
                      <th className="px-4 py-2.5 text-right font-medium">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-black/[0.06] dark:divide-white/[0.07]">
                    {clerkPlan.heaviestPages.map((hp) => {
                      const isStrict =
                        hp.pageMode === 'strict_verbatim_state' || hp.pageMode === 'strict_queue';
                      const isProtected = hp.pageMode === 'protected_pattern';
                      const canTrimHistory = isStrict && (hp.historyChars ?? 0) >= 40;
                      return (
                        <tr
                          key={hp.pageId}
                          className="transition-colors hover:bg-black/[0.02] dark:hover:bg-white/[0.03]"
                        >
                          <td className="px-4 py-3">
                            <button
                              type="button"
                              onClick={() => onOpenPage(hp.pageId)}
                              className="font-medium text-[#2F2E2B] hover:underline dark:text-white"
                            >
                              {hp.title}
                            </button>
                            {hp.budgetWarningDetail && (
                              <div className="mt-0.5 flex items-center gap-1 text-[11px] text-amber-700 dark:text-amber-400">
                                <AlertTriangle className="h-3 w-3 shrink-0" />
                                <span>{hp.budgetWarningDetail}</span>
                              </div>
                            )}
                          </td>
                          <td className="px-4 py-3 text-[#5A5852] dark:text-[#B8B7B2]">
                            {formatPageModeLabel(hp.pageMode)}
                          </td>
                          <td className="px-4 py-3 text-right font-mono tabular-nums text-[#787774] dark:text-[#9B9A97]">
                            {isStrict
                              ? `${(hp.stateChars ?? 0).toLocaleString('en-US')}c STATE · ${(hp.historyChars ?? 0).toLocaleString('en-US')}c below`
                              : '—'}
                          </td>
                          <td
                            className={`px-4 py-3 text-right font-mono tabular-nums ${
                              hp.overBodyLimit
                                ? 'font-semibold text-amber-700 dark:text-amber-400'
                                : 'text-[#2F2E2B] dark:text-white'
                            }`}
                          >
                            {hp.charCount.toLocaleString('en-US')} chars
                          </td>
                          <td className="px-4 py-3 text-right">
                            {isProtected ? (
                              <span className="text-[11px] text-[#787774]">Protected</span>
                            ) : isStrict ? (
                              canTrimHistory ? (
                                <button
                                  type="button"
                                  data-testid={`trim-history-${hp.pageId}`}
                                  onClick={() => handleCompactSinglePage(hp.pageId)}
                                  className="rounded-md bg-[#2383E2] px-2.5 py-1 text-xs font-medium text-white whitespace-nowrap shrink-0 hover:bg-[#1B6EC2]"
                                >
                                  Trim History
                                </button>
                              ) : (
                                <span className="text-[11px] text-[#787774]">No history below</span>
                              )
                            ) : (
                              <button
                                type="button"
                                onClick={() => handleCompactSinglePage(hp.pageId)}
                                className="rounded-md border border-black/[0.12] px-2.5 py-1 text-xs font-medium text-[#2F2E2B] whitespace-nowrap shrink-0 hover:bg-black/[0.04] dark:border-white/[0.14] dark:text-[#E6E5E1] dark:hover:bg-white/[0.07]"
                              >
                                Boil Down
                              </button>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            ) : (
              <div className="rounded-xl border border-black/[0.08] px-5 py-6 text-xs text-[#787774] dark:border-white/[0.09]">
                No agent-exposed pages indexed yet.
              </div>
            )}
          </section>

          {/* Pending Details Trims, Flags & Duplicate (1) Warnings */}
          {clerkPlan &&
            (clerkPlan.detailsToTrim.length > 0 ||
              clerkPlan.flagsToAdd.length > 0 ||
              clerkPlan.duplicateTitles.length > 0) && (
              <section className="space-y-2 border-t border-black/[0.08] pt-6 text-xs dark:border-white/[0.09]">
                <h2 className="text-sm font-semibold text-[#2F2E2B] dark:text-white">
                  Pending Board Hygiene &amp; Flags
                </h2>
                {clerkPlan.detailsToTrim.map((d) => (
                  <div
                    key={d.threadId}
                    className="flex flex-wrap items-center justify-between gap-2 py-1 text-[#5A5852] dark:text-[#B8B7B2]"
                  >
                    <span>
                      Details over {data?.clerkPolicy?.maxDetailsChars ?? 300} chars:{' '}
                      <strong className="font-medium text-[#2F2E2B] dark:text-white">
                        {d.title}
                      </strong>
                    </span>
                    <span className="font-mono tabular-nums">
                      {d.beforeChars} → {d.afterChars} chars (Run Board Clerk to trim &amp; archive)
                    </span>
                  </div>
                ))}
                {clerkPlan.flagsToAdd.map((f, idx) => (
                  <div
                    key={`${f.threadId}-${idx}`}
                    className="flex flex-wrap items-center justify-between gap-2 py-1 text-amber-700 dark:text-amber-400"
                  >
                    <span>
                      {f.flag.code} · {f.title} — {f.flag.message}
                    </span>
                    <span className="font-mono text-[11px]">{f.flag.evidence}</span>
                  </div>
                ))}
                {clerkPlan.duplicateTitles.length > 0 && (
                  <div className="py-1 text-amber-700 dark:text-amber-400">
                    Duplicate / (1) page titles detected: {clerkPlan.duplicateTitles.join(', ')}
                  </div>
                )}
              </section>
            )}

          {/* Recent Clerk Run Log */}
          {data?.clerkRuns && data.clerkRuns.length > 0 && (
            <section className="border-t border-black/[0.08] pt-6 dark:border-white/[0.09]">
              <h2 className="mb-3 text-sm font-semibold text-[#2F2E2B] dark:text-white">
                Recent Board Clerk Log
              </h2>
              <div className="divide-y divide-black/[0.06] rounded-xl border border-black/[0.08] text-xs dark:divide-white/[0.07] dark:border-white/[0.09]">
                {data.clerkRuns.slice(0, 6).map((run) => (
                  <div
                    key={run.id}
                    className="flex flex-wrap items-center justify-between gap-3 px-4 py-2.5"
                  >
                    <div className="min-w-0 text-[#2F2E2B] dark:text-[#E6E5E1]">
                      {run.summaryLine}
                    </div>
                    <div className="shrink-0 font-mono text-[11px] tabular-nums text-[#787774] dark:text-[#9B9A97]">
                      {run.triggeredBy} · {new Date(run.createdAt).toLocaleString()}
                    </div>
                  </div>
                ))}
              </div>
            </section>
          )}
        </div>
      )}

      {/* TAB 2: COLD ARCHIVE VAULT LEDGER */}
      {activeTab === 'archives' && (
        <div className="mt-5">
          <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-1.5 text-xs">
              {(
                [
                  { id: 'all', label: 'All Snapshots' },
                  { id: 'page', label: 'Strict STATE & Pages' },
                  { id: 'completed_section', label: 'Swept [x] Tasks' },
                  { id: 'handoff_thread', label: 'Board Threads' },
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
                Every Strict Verbatim-State history trim, boiled-down regular note, swept task
                group, and approved Board Clerk thread retirement is frozen here with SHA-256
                integrity verification and 1-click restoration.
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
                        ) : item.summaryEngine === 'strict-verbatim-state' ? (
                          <span>Verbatim STATE live</span>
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
                                  const restored = await res.json().catch(() => null);
                                  if (restored?.restoredMarkdown) {
                                    onApplyLocalRestore?.({
                                      sourceId: restored.sourceId || item.sourceId,
                                      sourceKind: restored.sourceKind || item.sourceKind,
                                      restoredMarkdown: restored.restoredMarkdown,
                                    });
                                  }
                                  await Promise.resolve(onForceSyncNow?.());
                                  await loadOverview();
                                  onShowToast?.(
                                    `Restored full verbatim original for "${item.sourceTitle}"`
                                  );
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

      {/* TAB 3: HOT AGENT INDEX & PER-PAGE IMMUNITY */}
      {activeTab === 'hot-index' && (
        <div className="mt-5">
          <p className="mb-4 text-xs text-[#5A5852] dark:text-[#B8B7B2]">
            Pages matching a Protected Pattern are automatically locked. Pages with a{' '}
            <span className="font-mono">## STATE</span> header run in zero-LLM Strict Verbatim-State
            mode; regular notes use AI/deterministic digests.
          </p>

          <div className="overflow-x-auto rounded-xl border border-black/[0.08] dark:border-white/[0.09]">
            <table className="w-full border-collapse text-left text-xs">
              <thead>
                <tr className="border-b border-black/[0.08] bg-[#F9F9F8] text-[#787774] dark:border-white/[0.09] dark:bg-[#20201F] dark:text-[#9B9A97]">
                  <th className="px-4 py-2.5 font-medium">Agent-Exposed Page</th>
                  <th className="px-4 py-2.5 font-medium">Detected Mode</th>
                  <th className="px-4 py-2.5 text-right font-medium">Current Size</th>
                  <th className="px-4 py-2.5 text-right font-medium">Controls</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-black/[0.06] dark:divide-white/[0.07]">
                {filteredHotPages.map((p) => {
                  const isProtectedPattern = p.pageMode === 'protected_pattern';
                  const isStrict =
                    p.pageMode === 'strict_verbatim_state' || p.pageMode === 'strict_queue';
                  return (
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
                          {p.isColdArchived ? ' · Cold-Shelved' : ''}
                        </div>
                        {p.budgetWarningDetail && (
                          <div className="mt-0.5 text-[11px] text-amber-700 dark:text-amber-400">
                            {p.budgetWarningDetail}
                          </div>
                        )}
                      </td>
                      <td className="px-4 py-3 text-[#5A5852] dark:text-[#B8B7B2]">
                        <div>{formatPageModeLabel(p.pageMode, p.matchedProtectedPattern)}</div>
                        {isStrict && (
                          <div className="mt-0.5 font-mono text-[11px] tabular-nums text-[#787774] dark:text-[#9B9A97]">
                            {(p.stateChars ?? 0).toLocaleString('en-US')}c STATE ·{' '}
                            {(p.historyChars ?? 0).toLocaleString('en-US')}c history below
                          </div>
                        )}
                      </td>
                      <td className="px-4 py-3 text-right font-mono tabular-nums text-[#2F2E2B] dark:text-white">
                        {p.charCount.toLocaleString('en-US')} chars
                      </td>
                      <td className="px-4 py-3 text-right">
                        <div className="inline-flex items-center justify-end gap-2">
                          {isProtectedPattern ? (
                            <span className="inline-flex items-center gap-1 text-[11px] font-medium text-[#0F7B6C] dark:text-[#34D399]">
                              <ShieldCheck className="h-3.5 w-3.5" />
                              <span>Auto-Protected</span>
                            </span>
                          ) : (
                            <>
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
                                  disabled={isStrict && (p.historyChars ?? 0) < 40}
                                  onClick={() => handleCompactSinglePage(p.id)}
                                  className="rounded-md border border-black/[0.12] px-2.5 py-1 text-xs font-medium text-[#2F2E2B] whitespace-nowrap shrink-0 hover:bg-black/[0.04] disabled:cursor-not-allowed disabled:opacity-45 dark:border-white/[0.14] dark:text-[#E6E5E1] dark:hover:bg-white/[0.07]"
                                >
                                  {isStrict ? 'Trim History' : 'Boil Down'}
                                </button>
                              )}
                            </>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* TAB 4: UNIFIED RULES & PROTECTED PATTERNS */}
      {activeTab === 'policy' && (
        <>
        <form onSubmit={handleSaveUnifiedPolicy} className="mt-6 max-w-3xl space-y-6">
          <div className="flex items-center justify-between gap-4 border-b border-black/[0.07] pb-4 dark:border-white/[0.08]">
            <div>
              <div className="text-sm font-semibold text-[#2F2E2B] dark:text-white">
                Unified Automatic Hygiene &amp; Strict Verbatim-State Engine
              </div>
              <div className="mt-0.5 text-xs text-[#787774] dark:text-[#9B9A97]">
                Owner <span className="font-mono">## STATE</span> pages &amp; Board Clerk run 100%
                deterministically (zero LLM). Regular notes use{' '}
                {data?.aiDistillerAvailable
                  ? 'Gemini 4 Hydrogen + deterministic fallback'
                  : 'deterministic fallback'}
                .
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

          {/* Section A: Strict Verbatim-State & Owner Page Ceilings */}
          <div>
            <h3 className="text-xs font-semibold text-[#2F2E2B] dark:text-white">
              Strict Verbatim-State &amp; Regular Note Thresholds
            </h3>
            <div className="mt-3 grid grid-cols-1 gap-4 sm:grid-cols-3">
              <div>
                <label className="block text-xs font-medium text-[#2F2E2B] dark:text-[#E6E5E1]">
                  Owner STATE Block Max (chars)
                </label>
                <input
                  type="number"
                  min={300}
                  max={10000}
                  step={100}
                  value={ownerPageStateMaxChars}
                  onChange={(e) => setOwnerPageStateMaxChars(Number(e.target.value))}
                  className="mt-1.5 h-9 w-full rounded-lg border border-black/[0.12] bg-transparent px-3 font-mono text-xs tabular-nums outline-none focus:border-[#2383E2] dark:border-white/[0.15]"
                />
                <p className="mt-1 text-[11px] text-[#787774]">
                  Flags owner if STATE alone exceeds limit (default 1,500).
                </p>
              </div>

              <div>
                <label className="block text-xs font-medium text-[#2F2E2B] dark:text-[#E6E5E1]">
                  Owner Page Body Max (chars)
                </label>
                <input
                  type="number"
                  min={5000}
                  max={200000}
                  step={1000}
                  value={ownerPageBodyMaxChars}
                  onChange={(e) => setOwnerPageBodyMaxChars(Number(e.target.value))}
                  className="mt-1.5 h-9 w-full rounded-lg border border-black/[0.12] bg-transparent px-3 font-mono text-xs tabular-nums outline-none focus:border-[#2383E2] dark:border-white/[0.15]"
                />
                <p className="mt-1 text-[11px] text-[#787774]">
                  Trims history below STATE above this size (default 30,000).
                </p>
              </div>

              <div>
                <label className="block text-xs font-medium text-[#2F2E2B] dark:text-[#E6E5E1]">
                  THE QUEUE Ceiling (chars)
                </label>
                <input
                  type="number"
                  min={1000}
                  max={50000}
                  step={500}
                  value={queueMaxChars}
                  onChange={(e) => setQueueMaxChars(Number(e.target.value))}
                  className="mt-1.5 h-9 w-full rounded-lg border border-black/[0.12] bg-transparent px-3 font-mono text-xs tabular-nums outline-none focus:border-[#2383E2] dark:border-white/[0.15]"
                />
                <p className="mt-1 text-[11px] text-[#787774]">
                  Asks owner to compact ranked list if over limit (default 6,000).
                </p>
              </div>

              <div>
                <label className="block text-xs font-medium text-[#2F2E2B] dark:text-[#E6E5E1]">
                  Regular Note Threshold (chars)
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
                  Non-STATE notes boiled down above this size (default 15,000).
                </p>
              </div>

              <div>
                <label className="block text-xs font-medium text-[#2F2E2B] dark:text-[#E6E5E1]">
                  Regular Note Digest Target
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
                  Target ~1,000-char digest for regular notes.
                </p>
              </div>

              <div>
                <label className="block text-xs font-medium text-[#2F2E2B] dark:text-[#E6E5E1]">
                  Active-Edit Cooldown (mins)
                </label>
                <input
                  type="number"
                  min={5}
                  max={240}
                  value={editCooldownMinutes}
                  onChange={(e) => setEditCooldownMinutes(Number(e.target.value))}
                  className="mt-1.5 h-9 w-full rounded-lg border border-black/[0.12] bg-transparent px-3 font-mono text-xs tabular-nums outline-none focus:border-[#2383E2] dark:border-white/[0.15]"
                />
                <p className="mt-1 text-[11px] text-[#787774]">
                  Hands-off window for active edits/discussions (default 30m).
                </p>
              </div>
            </div>
          </div>

          {/* Section B: Board Clerk Governance */}
          <div className="border-t border-black/[0.07] pt-5 dark:border-white/[0.08]">
            <h3 className="text-xs font-semibold text-[#2F2E2B] dark:text-white">
              Agent Board Clerk &amp; Retirement Hold
            </h3>
            <div className="mt-3 grid grid-cols-1 gap-4 sm:grid-cols-3">
              <div>
                <label className="block text-xs font-medium text-[#2F2E2B] dark:text-[#E6E5E1]">
                  Retirement Wait Hold (hours)
                </label>
                <input
                  type="number"
                  min={1}
                  max={168}
                  value={retirementWaitHours}
                  onChange={(e) => setRetirementWaitHours(Number(e.target.value))}
                  className="mt-1.5 h-9 w-full rounded-lg border border-black/[0.12] bg-transparent px-3 font-mono text-xs tabular-nums outline-none focus:border-[#2383E2] dark:border-white/[0.15]"
                />
                <p className="mt-1 text-[11px] text-[#787774]">
                  Minimum hold after verification before retiring (default 6h).
                </p>
              </div>

              <div>
                <label className="block text-xs font-medium text-[#2F2E2B] dark:text-[#E6E5E1]">
                  Active Working Row Cap
                </label>
                <input
                  type="number"
                  min={1}
                  max={200}
                  value={activeCap}
                  onChange={(e) => setActiveCap(Number(e.target.value))}
                  className="mt-1.5 h-9 w-full rounded-lg border border-black/[0.12] bg-transparent px-3 font-mono text-xs tabular-nums outline-none focus:border-[#2383E2] dark:border-white/[0.15]"
                />
                <p className="mt-1 text-[11px] text-[#787774]">
                  Excludes standing &amp; verified superseded rows (default 20).
                </p>
              </div>

              <div>
                <label className="block text-xs font-medium text-[#2F2E2B] dark:text-[#E6E5E1]">
                  Max Board Details (chars)
                </label>
                <input
                  type="number"
                  min={100}
                  max={2000}
                  value={maxDetailsChars}
                  onChange={(e) => setMaxDetailsChars(Number(e.target.value))}
                  className="mt-1.5 h-9 w-full rounded-lg border border-black/[0.12] bg-transparent px-3 font-mono text-xs tabular-nums outline-none focus:border-[#2383E2] dark:border-white/[0.15]"
                />
                <p className="mt-1 text-[11px] text-[#787774]">
                  Compacts verbose row Details after verbatim archive (default 300).
                </p>
              </div>

              <div>
                <label className="block text-xs font-medium text-[#2F2E2B] dark:text-[#E6E5E1]">
                  Comment Rotation Flag
                </label>
                <input
                  type="number"
                  min={5}
                  max={200}
                  value={maxCommentsBeforeRotation}
                  onChange={(e) => setMaxCommentsBeforeRotation(Number(e.target.value))}
                  className="mt-1.5 h-9 w-full rounded-lg border border-black/[0.12] bg-transparent px-3 font-mono text-xs tabular-nums outline-none focus:border-[#2383E2] dark:border-white/[0.15]"
                />
                <p className="mt-1 text-[11px] text-[#787774]">
                  Flags open threads above this count for successor (default 30).
                </p>
              </div>

              <div>
                <label className="block text-xs font-medium text-[#2F2E2B] dark:text-[#E6E5E1]">
                  Max Archives Per Run
                </label>
                <input
                  type="number"
                  min={1}
                  max={25}
                  value={maxArchivesPerRun}
                  onChange={(e) => setMaxArchivesPerRun(Number(e.target.value))}
                  className="mt-1.5 h-9 w-full rounded-lg border border-black/[0.12] bg-transparent px-3 font-mono text-xs tabular-nums outline-none focus:border-[#2383E2] dark:border-white/[0.15]"
                />
                <p className="mt-1 text-[11px] text-[#787774]">
                  Caps archive mutations per Clerk run (default 5).
                </p>
              </div>

              <div>
                <label className="block text-xs font-medium text-[#2F2E2B] dark:text-[#E6E5E1]">
                  Stale Note Window (days)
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
                  Shelves untouched regular notes after this window (default 14d).
                </p>
              </div>
            </div>
          </div>

          {/* Toggles */}
          <div className="space-y-3 border-t border-black/[0.07] pt-4 dark:border-white/[0.08]">
            <label className="flex cursor-pointer items-center justify-between gap-3 text-xs">
              <span>
                <strong className="font-medium text-[#2F2E2B] dark:text-white">
                  Require 1-Click Approval Batch Before Retiring Board Threads
                </strong>
                <span className="block text-[11px] text-[#787774]">
                  Verified threads clearing the {retirementWaitHours}-hour hold wait in the approval
                  batch instead of auto-retiring silently.
                </span>
              </span>
              <input
                type="checkbox"
                checked={requireApprovalForRetirement}
                onChange={(e) => setRequireApprovalForRetirement(e.target.checked)}
                className="h-4 w-4 accent-[#2383E2]"
              />
            </label>

            <label className="flex cursor-pointer items-center justify-between gap-3 text-xs">
              <span>
                <strong className="font-medium text-[#2F2E2B] dark:text-white">
                  Auto-Archive Finished, Done, or Shipped Regular Pages
                </strong>
                <span className="block text-[11px] text-[#787774]">
                  Shelves finished non-protected pages from default hot agent search.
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

          {/* Protected Patterns & Keywords */}
          <div className="space-y-4 border-t border-black/[0.07] pt-4 dark:border-white/[0.08]">
            <div>
              <label className="block text-xs font-medium text-[#2F2E2B] dark:text-[#E6E5E1]">
                Protected Title Patterns (comma-separated, never compacted or retired)
              </label>
              <input
                type="text"
                data-testid="protected-patterns-input"
                value={protectedPatternsInput}
                onChange={(e) => setProtectedPatternsInput(e.target.value)}
                className="mt-1.5 h-9 w-full rounded-lg border border-black/[0.12] bg-transparent px-3 font-mono text-xs outline-none focus:border-[#2383E2] dark:border-white/[0.15]"
              />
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
          </div>

          <div className="pt-2">
            <button
              type="submit"
              data-testid="save-unified-policy-btn"
              disabled={savingPolicy}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#2383E2] px-4 py-2 text-xs font-semibold text-white whitespace-nowrap shrink-0 hover:bg-[#1B6EC2] disabled:opacity-50"
            >
              <Sliders className="h-3.5 w-3.5" />
              <span>{savingPolicy ? 'Saving…' : 'Save Unified Rules'}</span>
            </button>
          </div>
        </form>
        <div className="max-w-3xl">
          <ProjectPolicyOverridesSection
            availableProjects={(data?.indexedPages || []).map((p) => ({
              id: p.id,
              title: p.title,
            }))}
            onOverrideChanged={() => void loadOverview()}
          />
        </div>
        </>
      )}

      {/* TAB 5: CODEX MCP SWEEPER INTEGRATION */}
      {activeTab === 'codex-mcp' && (
        <div className="mt-6 max-w-3xl space-y-5">
          <div>
            <h2 className="text-sm font-semibold text-[#2F2E2B] dark:text-white">
              Slim Codex MCP Clerk &amp; Compactor Tools
            </h2>
            <p className="mt-1 text-xs leading-relaxed text-[#5A5852] dark:text-[#B8B7B2]">
              Because Folio enforces protected patterns, 30-minute edit cooldowns, 6-hour retirement
              holds, SHA-256 verbatim snapshots, and Strict Verbatim-State slicing directly on{' '}
              <code className="font-mono">/api/mcp</code>, your external Codex Clerk prompt shrinks
              by ~80% and spends zero tokens on copy verification.
            </p>
          </div>

          <div className="divide-y divide-black/[0.07] rounded-xl border border-black/[0.08] text-xs dark:divide-white/[0.08] dark:border-white/[0.09]">
            {[
              {
                tool: 'list_compaction_candidates',
                desc: 'Returns page candidates (with Strict Verbatim-State vs. Regular Note mode & STATE char counts), 20-row cap metrics, 6-hour retirement candidates, and duplicate (1) warnings.',
              },
              {
                tool: 'compact_page_to_digest',
                desc: 'Atomically freezes the SHA-256 original. Automatically runs Strict Verbatim-State on ## STATE pages & THE QUEUE (zero AI rewriting) and ~1,000-char digests on regular notes.',
              },
              {
                tool: 'run_board_clerk',
                desc: 'Executes the deterministic zero-LLM Board Clerk (dry_run or execute) — trims >300-char Details, flags >30-comment threads & conflicts, and builds the 6h retirement approval batch.',
              },
              {
                tool: 'approve_clerk_retirement_batch',
                desc: 'Revalidates 30m cooldown, 6h hold, and strict closure criteria on approved threadIds, writes SHA-256 Cold Archive snapshots, and retires them atomically.',
              },
              {
                tool: 'archive_finished_item',
                desc: 'Shelves a Finished page or verified AgentThread from hot search and links it directly into a successor page or thread.',
              },
              {
                tool: 'get_cold_archive_entry',
                desc: 'Retrieves the 100% verbatim SHA-256-verified original text on demand whenever an agent needs deep history.',
              },
              {
                tool: 'restore_compacted_page',
                desc: 'Restores the full verbatim original back to the live page or board while preserving post-compaction edits.',
              },
            ].map((row) => (
              <div
                key={row.tool}
                className="flex flex-col gap-1 px-4 py-3 sm:flex-row sm:items-baseline sm:gap-4"
              >
                <code className="w-60 shrink-0 font-mono font-semibold text-[#2383E2] dark:text-[#6CB2F7]">
                  {row.tool}
                </code>
                <span className="text-[#5A5852] dark:text-[#B8B7B2]">{row.desc}</span>
              </div>
            ))}
          </div>

          <div className="rounded-xl border border-black/[0.08] bg-[#F9F9F8] p-4 dark:border-white/[0.09] dark:bg-[#20201F]">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-semibold text-[#2F2E2B] dark:text-white">
                Copyable Slim Codex Clerk Prompt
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
                {copiedPrompt ? (
                  <Check className="h-3 w-3 text-[#0F7B6C]" />
                ) : (
                  <Copy className="h-3 w-3" />
                )}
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
