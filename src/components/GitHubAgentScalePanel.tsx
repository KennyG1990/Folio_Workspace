import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  FileCode2,
  GitCommit,
  Loader2,
  Lock,
  Plus,
  RefreshCw,
  RotateCcw,
  ShieldAlert,
  ShieldCheck,
} from 'lucide-react';
import type { GitHubMirroredDocRecord } from '../types/notion';
import type {
  IntentRiskTier,
  IntentTriageDigest,
  IntentTriageVerdict,
  SuperfanFinding,
  TriagedChangeItem,
} from '../lib/githubAgentScaleEngine';

interface ChangesetFileReceipt {
  filePath: string;
  existedBefore: boolean;
  beforeSha: string | null;
  afterSha: string;
  afterSha256: string;
  byteLength: number;
  additions: number;
  deletions: number;
}

interface ChangesetReceiptRow {
  id: string;
  idempotencyKey: string | null;
  repoFullName: string;
  branch: string;
  commitMessage: string;
  authorActor: string;
  executionMode: 'staged_local' | 'live_github';
  status: 'committed' | 'staged_local' | 'rolled_back';
  riskTier: IntentRiskTier;
  intentSummary: string;
  baseRefSha: string;
  resultCommitSha: string;
  filesChangedCount: number;
  additionsCount: number;
  deletionsCount: number;
  files: ChangesetFileReceipt[];
  beforeArchiveIds: string[];
  hazardFlags: string[];
  externalCommitUrl: string | null;
  rolledBackAt: string | null;
  rolledBackBy: string | null;
  rollbackReceiptId: string | null;
  createdAt: string;
}

interface SuperfanProfileRow {
  id: string;
  slug: string;
  name: string;
  repoFullName: string;
  branch: string;
  focusArea: string;
  watchedPaths: string[];
  invariants: string[];
  autoCollapseRoutine: boolean;
  escalateToChannelSlug: string;
  enabled: boolean;
  lastSweepAt: string | null;
  lastHealthStatus: 'nominal' | 'attention' | 'critical';
  lastSweepSummary: string;
  lastFindings: SuperfanFinding[];
  sweepCount: number;
  updatedAt: string;
}

interface DryRunPreviewResponse {
  ok: boolean;
  statusCode?: number;
  errorCode?: string;
  errorMessage?: string;
  repoFullName?: string;
  branch?: string;
  triage?: IntentTriageVerdict;
  files?: Array<{
    filePath: string;
    existedBefore: boolean;
    beforeSha: string | null;
    proposedGitBlobSha1: string;
    proposedSha256: string;
    additions: number;
    deletions: number;
    unifiedDiff: string;
  }>;
  blockedWipeFiles?: Array<{
    filePath: string;
    reason: string;
    beforeChars: number;
    afterChars: number;
    retainedRatio: number;
  }>;
}

export interface GitHubAgentScalePanelProps {
  mirroredDocs: GitHubMirroredDocRecord[];
  displayName: string;
  onRefreshParent: () => Promise<void>;
  onInspectTrackedItem: (itemId: string) => void;
  onApproveTrackedItem: (itemId: string) => Promise<void>;
  onTriageDigestLoaded?: (digest: IntentTriageDigest) => void;
}

type TriageFilterMode = 'needs_review' | 'critical_only' | 'routine_only' | 'all';

function formatRiskTierLabel(tier: IntentRiskTier): string {
  switch (tier) {
    case 'critical_surface':
      return 'Critical Surface';
    case 'executable_logic':
      return 'Executable Logic';
    case 'docs_architecture':
      return 'Documentation';
    case 'routine_bookkeeping':
      return 'Routine Bookkeeping';
  }
}

function riskTierTextColor(tier: IntentRiskTier): string {
  switch (tier) {
    case 'critical_surface':
      return 'text-[#DC2626] dark:text-red-400 font-semibold';
    case 'executable_logic':
      return 'text-[#D97706] dark:text-amber-400 font-semibold';
    case 'docs_architecture':
      return 'text-[#2383E2] dark:text-sky-400 font-medium';
    case 'routine_bookkeeping':
      return 'text-[#787774] dark:text-[#9B9A97]';
  }
}

function formatFocusArea(focus: string): string {
  if (focus === 'release_gate') return 'Release & Packaging Gate';
  if (focus === 'security_and_schema') return 'Zero-Data-Loss & Schema';
  return 'Doc Integrity & 3x3 Runner CI';
}

function formatHealthLabel(status: 'nominal' | 'attention' | 'critical'): {
  label: string;
  className: string;
} {
  if (status === 'critical') {
    return {
      label: 'Critical Review Needed',
      className: 'text-[#DC2626] dark:text-red-400 font-semibold',
    };
  }
  if (status === 'attention') {
    return {
      label: 'Attention',
      className: 'text-[#D97706] dark:text-amber-400 font-semibold',
    };
  }
  return {
    label: 'Nominal',
    className: 'text-[#16A34A] dark:text-emerald-400 font-semibold',
  };
}

export function GitHubAgentScalePanel({
  mirroredDocs,
  displayName,
  onRefreshParent,
  onInspectTrackedItem,
  onApproveTrackedItem,
  onTriageDigestLoaded,
}: GitHubAgentScalePanelProps) {
  const [digest, setDigest] = useState<IntentTriageDigest | null>(null);
  const [receipts, setReceipts] = useState<ChangesetReceiptRow[]>([]);
  const [superfans, setSuperfans] = useState<SuperfanProfileRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [panelFeedback, setPanelFeedback] = useState<{
    kind: 'ok' | 'err';
    text: string;
  } | null>(null);

  // Triage filter & disclosure state
  const [triageFilter, setTriageFilter] = useState<TriageFilterMode>('needs_review');
  const [repoSearch, setRepoSearch] = useState('');
  const [showRoutineBookkeeping, setShowRoutineBookkeeping] = useState(false);
  const [approvingId, setApprovingId] = useState<string | null>(null);

  // Checkout-free Changeset Studio state
  const [selectedTargetDocId, setSelectedTargetDocId] = useState<string>(() =>
    mirroredDocs[0]?.id ?? '__CREATE_NEW__'
  );
  const [customRepo, setCustomRepo] = useState('KennyG1990/X4_Forge');
  const [customBranch, setCustomBranch] = useState('main');
  const [customFilePath, setCustomFilePath] = useState('docs/RELEASE_CHECKLIST.md');
  const [editorContent, setEditorContent] = useState('');
  const [expectedBaseSha, setExpectedBaseSha] = useState<string>('CREATE_ONLY');
  const [commitMessage, setCommitMessage] = useState(
    'docs(architecture): record zero-data-loss verification note'
  );
  const [confirmDestructiveOverride, setConfirmDestructiveOverride] = useState(false);
  const [dryRunBusy, setDryRunBusy] = useState(false);
  const [landBusy, setLandBusy] = useState(false);
  const [dryRunResult, setDryRunResult] = useState<DryRunPreviewResponse | null>(null);
  const [rollingBackId, setRollingBackId] = useState<string | null>(null);

  // Superfan Watchers state
  const [sweepingAll, setSweepingAll] = useState(false);
  const [sweepingSingleId, setSweepingSingleId] = useState<string | null>(null);
  const [showNewSuperfanForm, setShowNewSuperfanForm] = useState(false);
  const [newSfName, setNewSfName] = useState('');
  const [newSfRepo, setNewSfRepo] = useState('KennyG1990/X4_Forge');
  const [newSfFocus, setNewSfFocus] = useState<
    'doc_integrity_and_ci' | 'release_gate' | 'security_and_schema'
  >('doc_integrity_and_ci');
  const [newSfWatchedPaths, setNewSfWatchedPaths] = useState('README.md, docs/ARCHITECTURE.md');
  const [creatingSuperfan, setCreatingSuperfan] = useState(false);

  const loadControlPlane = useCallback(async () => {
    try {
      const res = await fetch('/api/github/triage');
      if (!res.ok) {
        setPanelFeedback({
          kind: 'err',
          text: `Failed to load GitHub triage digest (HTTP ${res.status}).`,
        });
        return;
      }
      const data = await res.json();
      if (data.digest) {
        setDigest(data.digest);
        onTriageDigestLoaded?.(data.digest);
      }
      if (Array.isArray(data.receipts)) {
        setReceipts(data.receipts);
      }
      if (Array.isArray(data.superfans)) {
        setSuperfans(data.superfans);
      }
    } catch (err) {
      setPanelFeedback({
        kind: 'err',
        text: err instanceof Error ? err.message : 'Unable to reach GitHub triage control plane.',
      });
    } finally {
      setLoading(false);
    }
  }, [onTriageDigestLoaded]);

  useEffect(() => {
    void loadControlPlane();
  }, [loadControlPlane]);

  // Keep Changeset Studio synced with selected mirrored doc when target selection changes
  const selectedMirroredDoc = useMemo(
    () => mirroredDocs.find((d) => d.id === selectedTargetDocId) ?? null,
    [mirroredDocs, selectedTargetDocId]
  );

  const syncEditorFromDoc = useCallback((doc: GitHubMirroredDocRecord | null) => {
    if (doc) {
      setCustomRepo(doc.repoFullName);
      setCustomBranch(doc.branch || 'main');
      setCustomFilePath(doc.filePath);
      setEditorContent(doc.rawMarkdown);
      setExpectedBaseSha(doc.sha);
      setConfirmDestructiveOverride(false);
      setDryRunResult(null);
    } else {
      setExpectedBaseSha('CREATE_ONLY');
      setEditorContent(
        '# Release Verification Checklist\n\n## Pre-Flight Checks\n- Verify additive SQLite schema compatibility.\n- Confirm SHA-256 pre-write archive snapshot exists.\n'
      );
      setConfirmDestructiveOverride(false);
      setDryRunResult(null);
    }
  }, []);

  useEffect(() => {
    if (
      selectedTargetDocId !== '__CREATE_NEW__' &&
      !mirroredDocs.some((d) => d.id === selectedTargetDocId) &&
      mirroredDocs.length > 0
    ) {
      setSelectedTargetDocId(mirroredDocs[0].id);
      syncEditorFromDoc(mirroredDocs[0]);
    }
  }, [mirroredDocs, selectedTargetDocId, syncEditorFromDoc]);

  useEffect(() => {
    if (selectedMirroredDoc) {
      syncEditorFromDoc(selectedMirroredDoc);
    }
    // Only re-populate when target doc ID or its authoritative SHA changes after commit/rollback
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedMirroredDoc?.id, selectedMirroredDoc?.sha]);

  const handleSelectTargetChange = (nextId: string) => {
    setSelectedTargetDocId(nextId);
    if (nextId === '__CREATE_NEW__') {
      syncEditorFromDoc(null);
    } else {
      const found = mirroredDocs.find((d) => d.id === nextId) ?? null;
      syncEditorFromDoc(found);
    }
  };

  const buildCurrentPayload = () => {
    const isExisting = Boolean(selectedMirroredDoc && selectedTargetDocId !== '__CREATE_NEW__');
    const repo = isExisting ? selectedMirroredDoc!.repoFullName : customRepo.trim();
    const branch = isExisting ? selectedMirroredDoc!.branch || 'main' : customBranch.trim() || 'main';
    const filePath = isExisting ? selectedMirroredDoc!.filePath : customFilePath.trim();
    return {
      repo,
      branch,
      commitMessage: commitMessage.trim(),
      authorActor: displayName || 'workspace-operator',
      mode: 'auto' as const,
      allowDestructiveShrink: confirmDestructiveOverride,
      humanConfirmedDestructive: confirmDestructiveOverride,
      files: [
        {
          filePath,
          content: editorContent,
          expectedBaseSha,
        },
      ],
    };
  };

  const handleDryRun = async () => {
    setDryRunBusy(true);
    setPanelFeedback(null);
    try {
      const payload = buildCurrentPayload();
      const res = await fetch('/api/github/changesets/dry-run', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const data = (await res.json()) as DryRunPreviewResponse & { error?: string };
      setDryRunResult({
        ...data,
        statusCode: res.status,
        errorMessage: data.errorMessage || data.error,
      });
    } catch (err) {
      setDryRunResult({
        ok: false,
        errorCode: 'NETWORK_ERROR',
        errorMessage: err instanceof Error ? err.message : 'Dry-run request failed.',
      });
    } finally {
      setDryRunBusy(false);
    }
  };

  const handleLandChangeset = async () => {
    setLandBusy(true);
    setPanelFeedback(null);
    try {
      const payload = buildCurrentPayload();
      const res = await fetch('/api/github/changesets', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) {
        const msg = data.errorMessage || data.error || `Changeset blocked (HTTP ${res.status}).`;
        setDryRunResult({
          ok: false,
          statusCode: res.status,
          errorCode: data.errorCode,
          errorMessage: msg,
        });
        setPanelFeedback({ kind: 'err', text: msg });
        return;
      }

      const landedSha = data.receipt?.files?.[0]?.afterSha;
      if (landedSha) {
        setExpectedBaseSha(landedSha);
      }
      setConfirmDestructiveOverride(false);
      setDryRunResult(null);
      await Promise.all([onRefreshParent(), loadControlPlane()]);
      setPanelFeedback({
        kind: 'ok',
        text: `Landed changeset ${String(data.receipt?.resultCommitSha || '').slice(0, 8)} on ${data.receipt?.repoFullName} with verified SHA-256 pre-write backup.`,
      });
    } catch (err) {
      setPanelFeedback({
        kind: 'err',
        text: err instanceof Error ? err.message : 'Unable to land changeset.',
      });
    } finally {
      setLandBusy(false);
    }
  };

  const handleRollbackReceipt = async (receiptId: string) => {
    setRollingBackId(receiptId);
    setPanelFeedback(null);
    try {
      const res = await fetch(`/api/github/changesets/${encodeURIComponent(receiptId)}/rollback`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ actorName: displayName || 'workspace-operator' }),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) {
        setPanelFeedback({
          kind: 'err',
          text: data.errorMessage || data.error || `Rollback blocked (HTTP ${res.status}).`,
        });
        return;
      }
      const [, , freshDocsRes] = await Promise.all([
        onRefreshParent(),
        loadControlPlane(),
        fetch('/api/github/mirrored-docs').catch(() => null),
      ]);
      if (freshDocsRes && freshDocsRes.ok) {
        const freshDocsJson = await freshDocsRes.json();
        const freshList: GitHubMirroredDocRecord[] = Array.isArray(freshDocsJson?.docs)
          ? freshDocsJson.docs
          : [];
        if (selectedTargetDocId !== '__CREATE_NEW__') {
          const updatedSelected = freshList.find((d) => d.id === selectedTargetDocId);
          if (updatedSelected) {
            syncEditorFromDoc(updatedSelected);
          }
        }
      }
      setPanelFeedback({
        kind: 'ok',
        text: `Restored ${data.restoredFilesCount ?? 1} file(s) byte-for-byte from SHA-256 pre-write vault.`,
      });
    } catch (err) {
      setPanelFeedback({
        kind: 'err',
        text: err instanceof Error ? err.message : 'Rollback request failed.',
      });
    } finally {
      setRollingBackId(null);
    }
  };

  const handleApproveFromQueue = async (itemId: string) => {
    setApprovingId(itemId);
    try {
      await onApproveTrackedItem(itemId);
      await loadControlPlane();
    } finally {
      setApprovingId(null);
    }
  };

  const handleSweepAll = async () => {
    setSweepingAll(true);
    setPanelFeedback(null);
    try {
      const res = await fetch('/api/github/superfans/sweep-all', { method: 'POST' });
      const data = await res.json();
      if (res.ok && Array.isArray(data.superfans)) {
        setSuperfans(data.superfans);
        setPanelFeedback({
          kind: 'ok',
          text: `Completed deterministic $0-token sweep across ${data.sweptCount ?? data.superfans.length} repo-locked Superfans.`,
        });
      }
    } catch (err) {
      setPanelFeedback({
        kind: 'err',
        text: err instanceof Error ? err.message : 'Superfan sweep failed.',
      });
    } finally {
      setSweepingAll(false);
    }
  };

  const handleSweepSingle = async (superfanId: string) => {
    setSweepingSingleId(superfanId);
    setPanelFeedback(null);
    try {
      const res = await fetch(`/api/github/superfans/${encodeURIComponent(superfanId)}/sweep`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ escalateCriticalToBoard: false }),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) {
        setPanelFeedback({
          kind: 'err',
          text: data.errorMessage || `Sweep rejected (HTTP ${res.status}).`,
        });
        return;
      }
      await loadControlPlane();
      setPanelFeedback({
        kind: 'ok',
        text: data.verdict?.summaryLine || 'Superfan sweep completed.',
      });
    } catch (err) {
      setPanelFeedback({
        kind: 'err',
        text: err instanceof Error ? err.message : 'Superfan sweep failed.',
      });
    } finally {
      setSweepingSingleId(null);
    }
  };

  const handleCreateSuperfan = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newSfName.trim() || !newSfRepo.trim()) return;
    setCreatingSuperfan(true);
    setPanelFeedback(null);
    try {
      const watchedPaths = newSfWatchedPaths
        .split(',')
        .map((p) => p.trim())
        .filter(Boolean);
      const res = await fetch('/api/github/superfans', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: newSfName.trim(),
          repo: newSfRepo.trim(),
          focusArea: newSfFocus,
          watchedPaths: watchedPaths.length > 0 ? watchedPaths : ['README.md'],
          invariants: [
            'Enforce single-repository scope boundary (403 on cross-repo reads or writes)',
            'Require CAS expectedBaseSha and SHA-256 pre-write archive on every changeset',
          ],
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setPanelFeedback({
          kind: 'err',
          text: data.error || 'Could not register Superfan watcher.',
        });
        return;
      }
      if (Array.isArray(data.superfans)) {
        setSuperfans(data.superfans);
      } else {
        await loadControlPlane();
      }
      setNewSfName('');
      setShowNewSuperfanForm(false);
      setPanelFeedback({
        kind: 'ok',
        text: `Registered repo-locked Superfan "${data.superfan?.name || newSfName.trim()}".`,
      });
    } catch (err) {
      setPanelFeedback({
        kind: 'err',
        text: err instanceof Error ? err.message : 'Failed to create Superfan.',
      });
    } finally {
      setCreatingSuperfan(false);
    }
  };

  const filteredPrimaryQueue = useMemo((): TriagedChangeItem[] => {
    if (!digest) return [];
    const q = repoSearch.trim().toLowerCase();
    let pool: TriagedChangeItem[];
    if (triageFilter === 'needs_review') {
      pool = digest.needsReviewItems;
    } else if (triageFilter === 'critical_only') {
      pool = digest.allTriagedItems.filter((i) => i.triage.riskTier === 'critical_surface');
    } else if (triageFilter === 'routine_only') {
      pool = digest.routineCollapsedItems;
    } else {
      pool = digest.allTriagedItems;
    }
    if (!q) return pool;
    return pool.filter(
      (i) =>
        i.repoFullName.toLowerCase().includes(q) ||
        i.title.toLowerCase().includes(q) ||
        i.triage.touchedSurfaces.some((s) => s.toLowerCase().includes(q))
    );
  }, [digest, triageFilter, repoSearch]);

  const filteredRoutineCollapsed = useMemo((): TriagedChangeItem[] => {
    if (!digest) return [];
    const q = repoSearch.trim().toLowerCase();
    if (!q) return digest.routineCollapsedItems;
    return digest.routineCollapsedItems.filter(
      (i) => i.repoFullName.toLowerCase().includes(q) || i.title.toLowerCase().includes(q)
    );
  }, [digest, repoSearch]);

  const verifiedArchiveCount = useMemo(
    () => receipts.reduce((acc, r) => acc + r.beforeArchiveIds.length, 0),
    [receipts]
  );

  if (loading && !digest) {
    return (
      <div className="flex items-center gap-2 py-10 text-xs text-[#787774] dark:text-[#9B9A97]">
        <Loader2 className="h-4 w-4 animate-spin" />
        <span>Loading deterministic intent triage, pre-write vault, and repo Superfans...</span>
      </div>
    );
  }

  return (
    <div data-testid="github-agent-scale-panel" className="mx-auto max-w-6xl space-y-8">
      {/* Feedback Banner */}
      {panelFeedback && (
        <div
          role="status"
          className={`flex items-center justify-between gap-4 rounded-md border px-4 py-2.5 text-xs ${
            panelFeedback.kind === 'ok'
              ? 'border-emerald-600/25 bg-emerald-50/70 text-emerald-900 dark:bg-emerald-950/30 dark:text-emerald-300'
              : 'border-red-600/25 bg-red-50/70 text-red-900 dark:bg-red-950/30 dark:text-red-300'
          }`}
        >
          <span>{panelFeedback.text}</span>
          <button
            type="button"
            onClick={() => setPanelFeedback(null)}
            className="shrink-0 text-[11px] font-medium whitespace-nowrap underline opacity-80 hover:opacity-100"
          >
            Dismiss
          </button>
        </div>
      )}

      {/* KPI Metric Strip — Single-elevation, tabular numerals, zero nested card boxes */}
      <section
        aria-label="Intent triage and zero-data-loss summary"
        className="grid grid-cols-2 divide-y divide-black/[0.07] rounded-lg border border-black/[0.08] bg-white sm:grid-cols-4 sm:divide-x sm:divide-y-0 dark:divide-white/[0.08] dark:border-white/[0.09] dark:bg-[#202020]"
      >
        <div className="px-5 py-4">
          <div className="text-xs text-[#787774] dark:text-[#9B9A97]">Needs Intent Review</div>
          <div className="mt-1 font-mono text-2xl font-semibold tabular-nums text-[#37352F] dark:text-white">
            {digest?.needsReviewItems.length ?? 0}
          </div>
          <div className="mt-1 text-xs text-[#787774] dark:text-[#9B9A97]">
            {digest?.executableLogicCount ?? 0} logic · {digest?.docsArchitectureCount ?? 0} docs
          </div>
        </div>
        <div className="px-5 py-4">
          <div className="text-xs text-[#787774] dark:text-[#9B9A97]">Critical Surfaces</div>
          <div className="mt-1 font-mono text-2xl font-semibold tabular-nums text-[#DC2626] dark:text-red-400">
            {digest?.criticalCount ?? 0}
          </div>
          <div className="mt-1 text-xs text-[#787774] dark:text-[#9B9A97]">
            Mandatory human sign-off
          </div>
        </div>
        <div className="px-5 py-4">
          <div className="text-xs text-[#787774] dark:text-[#9B9A97]">Routine Collapsed</div>
          <div className="mt-1 font-mono text-2xl font-semibold tabular-nums text-[#37352F] dark:text-white">
            {digest?.routineBookkeepingCount ?? 0}
          </div>
          <div className="mt-1 font-mono text-xs tabular-nums text-[#787774] dark:text-[#9B9A97]">
            {digest?.collapsedNoisePercent ?? 0}% noise filtered at $0
          </div>
        </div>
        <div className="px-5 py-4">
          <div className="text-xs text-[#787774] dark:text-[#9B9A97]">Verified Vault Backups</div>
          <div className="mt-1 font-mono text-2xl font-semibold tabular-nums text-[#16A34A] dark:text-emerald-400">
            {verifiedArchiveCount}
          </div>
          <div className="mt-1 font-mono text-xs tabular-nums text-[#787774] dark:text-[#9B9A97]">
            {receipts.length} changeset receipt{receipts.length === 1 ? '' : 's'}
          </div>
        </div>
      </section>

      {/* SECTION 1: ANTIQUE-STYLE DETERMINISTIC INTENT & RISK TRIAGE QUEUE */}
      <section className="space-y-4">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <h2 className="text-base font-semibold text-[#37352F] dark:text-white">
              01. Deterministic Intent &amp; Risk Triage
            </h2>
            <p className="mt-0.5 max-w-lg text-xs text-[#787774] dark:text-[#9B9A97]">
              Separates critical schema, CI runner, and security changes from routine agent bookkeeping using zero LLM tokens.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <label htmlFor="triage-repo-search" className="sr-only">
              Filter triage items by repository or surface
            </label>
            <input
              id="triage-repo-search"
              type="search"
              value={repoSearch}
              onChange={(e) => setRepoSearch(e.target.value)}
              placeholder="Filter repo or surface..."
              className="h-8 w-48 rounded-md border border-black/[0.12] bg-white px-2.5 text-xs text-[#37352F] placeholder:text-[#9B9A97] dark:border-white/[0.14] dark:bg-[#191919] dark:text-white"
            />

            <div
              role="group"
              aria-label="Filter triage queue by risk tier"
              className="flex items-center gap-0.5 rounded-md border border-black/[0.1] bg-[#FBFBFA] p-0.5 dark:border-white/[0.12] dark:bg-[#202020]"
            >
              {(
                [
                  { id: 'needs_review', label: 'Needs Review' },
                  { id: 'critical_only', label: 'Critical Only' },
                  { id: 'routine_only', label: 'Routine' },
                  { id: 'all', label: 'All' },
                ] as const
              ).map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setTriageFilter(opt.id)}
                  className={`shrink-0 rounded px-2.5 py-1 text-xs font-medium whitespace-nowrap transition-colors ${
                    triageFilter === opt.id
                      ? 'bg-[#37352F] text-white dark:bg-[#E6E5E1] dark:text-[#191919]'
                      : 'text-[#5A5852] hover:text-[#37352F] dark:text-[#A5A4A0] dark:hover:text-white'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>
        </div>

        <div className="divide-y divide-black/[0.07] rounded-lg border border-black/[0.08] bg-white dark:divide-white/[0.08] dark:border-white/[0.09] dark:bg-[#202020]">
          {filteredPrimaryQueue.length === 0 ? (
            <div className="px-5 py-8 text-center text-xs text-[#787774] dark:text-[#9B9A97]">
              No changes match this risk filter. Switch to All or clear the repository search to inspect other items.
            </div>
          ) : (
            filteredPrimaryQueue.map((item) => (
              <div
                key={item.id}
                className="flex flex-wrap items-start justify-between gap-4 px-5 py-3.5 transition-colors hover:bg-black/[0.015] dark:hover:bg-white/[0.02]"
              >
                <div className="min-w-0 flex-1 space-y-1">
                  {/* Unboxed Zero-Pill Metadata Line */}
                  <div className="flex flex-wrap items-center gap-1.5 text-xs text-[#787774] dark:text-[#9B9A97]">
                    <span className={riskTierTextColor(item.triage.riskTier)}>
                      {formatRiskTierLabel(item.triage.riskTier)}
                    </span>
                    <span aria-hidden="true">·</span>
                    <span className="font-mono text-[#37352F] dark:text-[#E6E5E1]">
                      {item.repoFullName}
                      {item.number ? `#${item.number}` : ''}
                    </span>
                    <span aria-hidden="true">·</span>
                    <span>@{item.author}</span>
                    {(item.triage.additions > 0 || item.triage.deletions > 0) && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span className="font-mono tabular-nums">
                          <span className="text-[#16A34A] dark:text-emerald-400">
                            +{item.triage.additions}
                          </span>{' '}
                          /{' '}
                          <span className="text-[#DC2626] dark:text-red-400">
                            -{item.triage.deletions}
                          </span>
                        </span>
                      </>
                    )}
                    {item.triage.touchedSurfaces.length > 0 && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span>{item.triage.touchedSurfaces.join(' / ')}</span>
                      </>
                    )}
                    {item.reviewState === 'approved' && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span className="font-medium text-[#16A34A] dark:text-emerald-400">
                          Intent Approved
                        </span>
                      </>
                    )}
                  </div>

                  <div className="text-sm font-semibold text-[#37352F] dark:text-white">
                    {item.title}
                  </div>

                  <div className="text-xs text-[#5A5852] dark:text-[#B4B3AE]">
                    {item.triage.plainIntentSummary}
                  </div>

                  {item.triage.hazardFlags.length > 0 && (
                    <div className="flex items-center gap-1.5 text-xs font-medium text-[#DC2626] dark:text-red-400">
                      <ShieldAlert className="h-3.5 w-3.5 shrink-0" />
                      <span>Hazards: {item.triage.hazardFlags.join(' · ')}</span>
                    </div>
                  )}
                </div>

                <div className="flex shrink-0 items-center gap-2">
                  {item.kind !== 'changeset' && (
                    <button
                      type="button"
                      onClick={() => onInspectTrackedItem(item.id)}
                      className="h-8 shrink-0 rounded-md border border-black/[0.12] px-3 text-xs font-medium whitespace-nowrap text-[#37352F] hover:bg-black/[0.04] dark:border-white/[0.14] dark:text-[#E6E5E1] dark:hover:bg-white/[0.06]"
                    >
                      Inspect Diff
                    </button>
                  )}
                  {item.kind === 'pull_request' &&
                    item.state === 'open' &&
                    item.reviewState !== 'approved' && (
                      <button
                        type="button"
                        disabled={approvingId === item.id}
                        onClick={() => void handleApproveFromQueue(item.id)}
                        className="h-8 shrink-0 rounded-md bg-[#37352F] px-3 text-xs font-medium whitespace-nowrap text-white hover:bg-[#23221E] disabled:opacity-50 dark:bg-[#E6E5E1] dark:text-[#191919] dark:hover:bg-white"
                      >
                        {approvingId === item.id ? 'Approving...' : 'Approve Intent'}
                      </button>
                    )}
                </div>
              </div>
            ))
          )}

          {/* Collapsible Routine Bookkeeping Disclosure when viewing Needs Review */}
          {triageFilter === 'needs_review' && filteredRoutineCollapsed.length > 0 && (
            <div className="bg-[#FBFBFA] dark:bg-[#191919]">
              <button
                type="button"
                aria-expanded={showRoutineBookkeeping}
                onClick={() => setShowRoutineBookkeeping((v) => !v)}
                className="flex w-full items-center justify-between px-5 py-2.5 text-left text-xs font-medium text-[#5A5852] hover:text-[#37352F] dark:text-[#A5A4A0] dark:hover:text-white"
              >
                <span className="flex items-center gap-1.5 whitespace-nowrap">
                  {showRoutineBookkeeping ? (
                    <ChevronDown className="h-3.5 w-3.5" />
                  ) : (
                    <ChevronRight className="h-3.5 w-3.5" />
                  )}
                  <span>
                    {showRoutineBookkeeping ? 'Hide' : 'Show'} Routine Bookkeeping (
                    {filteredRoutineCollapsed.length})
                  </span>
                </span>
                <span className="font-mono text-[11px] tabular-nums text-[#787774]">
                  Auto-collapsed · Zero executable or schema delta
                </span>
              </button>

              {showRoutineBookkeeping && (
                <div className="divide-y divide-black/[0.06] border-t border-black/[0.06] dark:divide-white/[0.06] dark:border-white/[0.07]">
                  {filteredRoutineCollapsed.map((routine) => (
                    <div
                      key={routine.id}
                      className="flex flex-wrap items-center justify-between gap-3 px-5 py-3 text-xs"
                    >
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-1.5 text-[#787774] dark:text-[#9B9A97]">
                          <span>Routine Bookkeeping</span>
                          <span aria-hidden="true">·</span>
                          <span className="font-mono">
                            {routine.repoFullName}
                            {routine.number ? `#${routine.number}` : ''}
                          </span>
                          <span aria-hidden="true">·</span>
                          <span>@{routine.author}</span>
                          <span aria-hidden="true">·</span>
                          <span className="font-mono tabular-nums">
                            +{routine.triage.additions} / -{routine.triage.deletions}
                          </span>
                        </div>
                        <div className="mt-0.5 font-medium text-[#37352F] dark:text-[#E6E5E1]">
                          {routine.title}
                        </div>
                      </div>
                      {routine.kind !== 'changeset' && (
                        <button
                          type="button"
                          onClick={() => onInspectTrackedItem(routine.id)}
                          className="h-7 shrink-0 rounded border border-black/[0.1] px-2.5 text-xs font-medium whitespace-nowrap text-[#5A5852] hover:text-[#37352F] dark:border-white/[0.12] dark:text-[#A5A4A0] dark:hover:text-white"
                        >
                          Inspect Diff
                        </button>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      </section>

      {/* SECTION 2: SCION-STYLE CHECKOUT-FREE CHANGESET STUDIO & PRE-WRITE VAULT */}
      <section className="space-y-4">
        <div>
          <h2 className="text-base font-semibold text-[#37352F] dark:text-white">
            02. Checkout-Free Changeset Studio &amp; Pre-Write Vault
          </h2>
          <p className="mt-0.5 text-xs text-[#787774] dark:text-[#9B9A97]">
            Land documentation or file updates over GitHub&apos;s Git Data API without cloning working trees to your 3x3 Mini-PC. Every write enforces Compare-And-Swap SHAs, blocks silent &gt;50% doc wipes, and archives a SHA-256 verbatim backup first.
          </p>
        </div>

        <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
          {/* Left: Changeset Composer */}
          <div className="space-y-4 rounded-lg border border-black/[0.08] bg-white p-5 lg:col-span-7 dark:border-white/[0.09] dark:bg-[#202020]">
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-12">
              <div className="sm:col-span-8">
                <label
                  htmlFor="changeset-target-select"
                  className="block text-xs font-medium text-[#37352F] dark:text-[#E6E5E1]"
                >
                  Target Mirrored Document
                </label>
                <select
                  id="changeset-target-select"
                  value={selectedTargetDocId}
                  onChange={(e) => handleSelectTargetChange(e.target.value)}
                  className="mt-1 h-8.5 w-full rounded-md border border-black/[0.12] bg-white px-2.5 text-xs text-[#37352F] dark:border-white/[0.14] dark:bg-[#191919] dark:text-white"
                >
                  {mirroredDocs.map((doc) => (
                    <option key={doc.id} value={doc.id}>
                      {doc.repoFullName} · {doc.filePath}
                    </option>
                  ))}
                  <option value="__CREATE_NEW__">
                    + Create New Repository Document (CREATE_ONLY)
                  </option>
                </select>
              </div>

              <div className="flex items-end sm:col-span-4">
                <button
                  type="button"
                  onClick={() => syncEditorFromDoc(selectedMirroredDoc)}
                  className="flex h-8.5 w-full shrink-0 items-center justify-center gap-1.5 rounded-md border border-black/[0.12] px-3 text-xs font-medium whitespace-nowrap text-[#37352F] hover:bg-black/[0.04] dark:border-white/[0.14] dark:text-[#E6E5E1] dark:hover:bg-white/[0.06]"
                >
                  <RefreshCw className="h-3.5 w-3.5" />
                  Reload Current File
                </button>
              </div>
            </div>

            {selectedTargetDocId === '__CREATE_NEW__' && (
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                <div>
                  <label
                    htmlFor="changeset-custom-repo"
                    className="block text-xs font-medium text-[#37352F] dark:text-[#E6E5E1]"
                  >
                    Repository (owner/repo)
                  </label>
                  <input
                    id="changeset-custom-repo"
                    type="text"
                    value={customRepo}
                    onChange={(e) => setCustomRepo(e.target.value)}
                    className="mt-1 h-8 w-full rounded-md border border-black/[0.12] bg-white px-2.5 font-mono text-xs dark:border-white/[0.14] dark:bg-[#191919] dark:text-white"
                  />
                </div>
                <div>
                  <label
                    htmlFor="changeset-custom-branch"
                    className="block text-xs font-medium text-[#37352F] dark:text-[#E6E5E1]"
                  >
                    Branch
                  </label>
                  <input
                    id="changeset-custom-branch"
                    type="text"
                    value={customBranch}
                    onChange={(e) => setCustomBranch(e.target.value)}
                    className="mt-1 h-8 w-full rounded-md border border-black/[0.12] bg-white px-2.5 font-mono text-xs dark:border-white/[0.14] dark:bg-[#191919] dark:text-white"
                  />
                </div>
                <div>
                  <label
                    htmlFor="changeset-custom-path"
                    className="block text-xs font-medium text-[#37352F] dark:text-[#E6E5E1]"
                  >
                    Repository File Path
                  </label>
                  <input
                    id="changeset-custom-path"
                    type="text"
                    value={customFilePath}
                    onChange={(e) => setCustomFilePath(e.target.value)}
                    className="mt-1 h-8 w-full rounded-md border border-black/[0.12] bg-white px-2.5 font-mono text-xs dark:border-white/[0.14] dark:bg-[#191919] dark:text-white"
                  />
                </div>
              </div>
            )}

            <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[#787774] dark:text-[#9B9A97]">
              <span className="flex items-center gap-1.5 font-mono tabular-nums">
                <Lock className="h-3.5 w-3.5 shrink-0" />
                <span>CAS Base SHA: {expectedBaseSha}</span>
              </span>
              <span className="font-mono tabular-nums">
                {editorContent.length} chars
              </span>
            </div>

            <div>
              <label
                htmlFor="changeset-content-input"
                className="block text-xs font-medium text-[#37352F] dark:text-[#E6E5E1]"
              >
                Document Content (UTF-8 Markdown)
              </label>
              <textarea
                id="changeset-content-input"
                rows={10}
                value={editorContent}
                onChange={(e) => setEditorContent(e.target.value)}
                className="mt-1 w-full rounded-md border border-black/[0.12] bg-[#FBFBFA] p-3 font-mono text-xs leading-relaxed text-[#37352F] dark:border-white/[0.14] dark:bg-[#161616] dark:text-[#E6E5E1]"
              />
            </div>

            <div>
              <label
                htmlFor="changeset-commit-msg"
                className="block text-xs font-medium text-[#37352F] dark:text-[#E6E5E1]"
              >
                Commit Message
              </label>
              <input
                id="changeset-commit-msg"
                type="text"
                value={commitMessage}
                onChange={(e) => setCommitMessage(e.target.value)}
                placeholder="docs(x4-forge): document fleet balance invariants"
                className="mt-1 h-8.5 w-full rounded-md border border-black/[0.12] bg-white px-3 text-xs text-[#37352F] dark:border-white/[0.14] dark:bg-[#191919] dark:text-white"
              />
            </div>

            {dryRunResult?.errorCode === 'DOC_WIPE_GUARD_BLOCKED' && (
              <label className="flex items-start gap-2 rounded-md border border-amber-500/35 bg-amber-50/60 p-3 text-xs text-amber-950 dark:bg-amber-950/30 dark:text-amber-200">
                <input
                  type="checkbox"
                  checked={confirmDestructiveOverride}
                  onChange={(e) => setConfirmDestructiveOverride(e.target.checked)}
                  className="mt-0.5 rounded"
                />
                <span>
                  Human override: I intentionally want to shrink this document by more than 50% (Folio will still store a full SHA-256 pre-write backup first).
                </span>
              </label>
            )}

            <div className="flex flex-wrap items-center justify-end gap-2.5 pt-1">
              <button
                type="button"
                disabled={dryRunBusy || landBusy}
                onClick={() => void handleDryRun()}
                className="flex h-8.5 shrink-0 items-center gap-1.5 rounded-md border border-black/[0.14] px-3.5 text-xs font-medium whitespace-nowrap text-[#37352F] hover:bg-black/[0.04] disabled:opacity-50 dark:border-white/[0.16] dark:text-white dark:hover:bg-white/[0.06]"
              >
                {dryRunBusy ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <FileCode2 className="h-3.5 w-3.5" />
                )}
                Dry-Run Safety Check
              </button>

              <button
                type="button"
                disabled={landBusy || dryRunBusy}
                onClick={() => void handleLandChangeset()}
                className="flex h-8.5 shrink-0 items-center gap-1.5 rounded-md bg-[#37352F] px-4 text-xs font-medium whitespace-nowrap text-white hover:bg-[#23221E] disabled:opacity-50 dark:bg-[#E6E5E1] dark:text-[#191919] dark:hover:bg-white"
              >
                {landBusy ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <GitCommit className="h-3.5 w-3.5" />
                )}
                Land Changeset
              </button>
            </div>

            {/* Dry-Run Verdict & Unified Diff Preview */}
            {dryRunResult && (
              <div
                data-testid="changeset-dryrun-verdict"
                className={`space-y-2.5 rounded-md border p-3.5 text-xs ${
                  dryRunResult.ok
                    ? 'border-emerald-600/30 bg-emerald-50/50 dark:bg-emerald-950/20'
                    : 'border-red-600/35 bg-red-50/60 dark:bg-red-950/25'
                }`}
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="flex items-center gap-1.5 font-semibold text-[#37352F] dark:text-white">
                    {dryRunResult.ok ? (
                      <>
                        <CheckCircle2 className="h-4 w-4 text-[#16A34A] dark:text-emerald-400" />
                        <span>
                          Ready to Land ·{' '}
                          {dryRunResult.triage
                            ? formatRiskTierLabel(dryRunResult.triage.riskTier)
                            : 'Verified'}
                        </span>
                      </>
                    ) : (
                      <>
                        <AlertTriangle className="h-4 w-4 text-[#DC2626] dark:text-red-400" />
                        <span>
                          Blocked ({dryRunResult.errorCode || 'SAFETY_GUARD'})
                        </span>
                      </>
                    )}
                  </span>

                  {dryRunResult.files?.[0] && (
                    <span className="font-mono text-[11px] tabular-nums text-[#787774] dark:text-[#9B9A97]">
                      Blob SHA-1 {dryRunResult.files[0].proposedGitBlobSha1.slice(0, 10)} · +
                      {dryRunResult.files[0].additions} / -{dryRunResult.files[0].deletions}
                    </span>
                  )}
                </div>

                <div className="text-[#5A5852] dark:text-[#D3D2CE]">
                  {dryRunResult.ok
                    ? dryRunResult.triage?.plainIntentSummary
                    : dryRunResult.errorMessage}
                </div>

                {dryRunResult.files?.[0]?.unifiedDiff && (
                  <pre className="max-h-44 overflow-auto rounded border border-black/[0.08] bg-white p-2.5 font-mono text-[11px] leading-snug text-[#37352F] dark:border-white/[0.1] dark:bg-[#141414] dark:text-[#E6E5E1]">
                    {dryRunResult.files[0].unifiedDiff}
                  </pre>
                )}
              </div>
            )}
          </div>

          {/* Right: Immutable Changeset Receipt & Verbatim Vault Ledger */}
          <div className="flex flex-col rounded-lg border border-black/[0.08] bg-white lg:col-span-5 dark:border-white/[0.09] dark:bg-[#202020]">
            <div className="border-b border-black/[0.07] px-5 py-3.5 dark:border-white/[0.08]">
              <h3 className="text-sm font-semibold text-[#37352F] dark:text-white">
                Changeset Receipt &amp; Verbatim Vault Ledger
              </h3>
              <p className="mt-0.5 text-xs text-[#787774] dark:text-[#9B9A97]">
                One-click rollback verifies SHA-256 integrity before restoring the pre-write file.
              </p>
            </div>

            {receipts.length === 0 ? (
              <div className="flex flex-1 flex-col items-center justify-center px-5 py-10 text-center text-xs text-[#787774] dark:text-[#9B9A97]">
                <ShieldCheck className="mb-2 h-5 w-5 opacity-60" />
                <p>No checkout-free changesets recorded yet.</p>
                <p className="mt-1">
                  Run a Dry-Run Safety Check and click Land Changeset to create your first SHA-256 vaulted revision.
                </p>
              </div>
            ) : (
              <div className="divide-y divide-black/[0.06] overflow-y-auto dark:divide-white/[0.07]">
                {receipts.map((rec) => {
                  const canRollback =
                    rec.status !== 'rolled_back' &&
                    !rec.commitMessage.startsWith('revert: restore verbatim pre-write snapshot');
                  return (
                    <div key={rec.id} className="space-y-1.5 px-5 py-3.5 text-xs">
                      <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-[#787774] dark:text-[#9B9A97]">
                        <span className="font-mono">
                          {rec.repoFullName} · {rec.resultCommitSha.slice(0, 8)}
                        </span>
                        <span className="font-mono tabular-nums">
                          +{rec.additionsCount} / -{rec.deletionsCount} ·{' '}
                          {rec.status === 'rolled_back'
                            ? 'Rolled back'
                            : rec.executionMode === 'live_github'
                              ? 'Committed to GitHub'
                              : 'Vaulted Mirror'}
                        </span>
                      </div>

                      <div className="font-semibold text-[#37352F] dark:text-white">
                        {rec.commitMessage}
                      </div>

                      <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                        <span className="font-mono text-[11px] text-[#787774] dark:text-[#9B9A97]">
                          {rec.files.map((f) => f.filePath).join(', ')} ·{' '}
                          {rec.beforeArchiveIds.length} SHA-256 backup
                          {rec.beforeArchiveIds.length === 1 ? '' : 's'}
                        </span>

                        {canRollback && (
                          <button
                            type="button"
                            disabled={rollingBackId === rec.id}
                            onClick={() => void handleRollbackReceipt(rec.id)}
                            className="flex h-7 shrink-0 items-center gap-1 rounded border border-black/[0.14] px-2.5 text-xs font-medium whitespace-nowrap text-[#37352F] hover:bg-black/[0.04] disabled:opacity-50 dark:border-white/[0.16] dark:text-[#E6E5E1] dark:hover:bg-white/[0.06]"
                          >
                            <RotateCcw className="h-3 w-3" />
                            {rollingBackId === rec.id ? 'Restoring...' : 'Restore Prior Version'}
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      </section>

      {/* SECTION 3: REPO-SCOPED SUPERFAN WATCHERS */}
      <section className="space-y-4">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <h2 className="text-base font-semibold text-[#37352F] dark:text-white">
              03. Repo-Scoped Superfan Watchers
            </h2>
            <p className="mt-0.5 text-xs text-[#787774] dark:text-[#9B9A97]">
              Each Superfan is hard-locked to a single repository (cross-repo requests reject with HTTP 403) and audits doc integrity, pending critical changes, and 3x3 Mini-PC runner triggers.
            </p>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              aria-expanded={showNewSuperfanForm}
              onClick={() => setShowNewSuperfanForm((v) => !v)}
              className="flex h-8 shrink-0 items-center gap-1.5 rounded-md border border-black/[0.12] px-3 text-xs font-medium whitespace-nowrap text-[#37352F] hover:bg-black/[0.04] dark:border-white/[0.14] dark:text-[#E6E5E1] dark:hover:bg-white/[0.06]"
            >
              <Plus className="h-3.5 w-3.5" />
              New Repo Superfan
            </button>

            <button
              type="button"
              disabled={sweepingAll}
              onClick={() => void handleSweepAll()}
              className="flex h-8 shrink-0 items-center gap-1.5 rounded-md bg-[#37352F] px-3.5 text-xs font-medium whitespace-nowrap text-white hover:bg-[#23221E] disabled:opacity-50 dark:bg-[#E6E5E1] dark:text-[#191919] dark:hover:bg-white"
            >
              {sweepingAll ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <RefreshCw className="h-3.5 w-3.5" />
              )}
              Sweep All Superfans
            </button>
          </div>
        </div>

        {showNewSuperfanForm && (
          <form
            onSubmit={handleCreateSuperfan}
            className="grid grid-cols-1 gap-3 rounded-lg border border-black/[0.1] bg-[#FBFBFA] p-4 text-xs sm:grid-cols-12 dark:border-white/[0.12] dark:bg-[#202020]"
          >
            <div className="sm:col-span-3">
              <label
                htmlFor="new-sf-name"
                className="block font-medium text-[#37352F] dark:text-[#E6E5E1]"
              >
                Superfan Name
              </label>
              <input
                id="new-sf-name"
                type="text"
                required
                value={newSfName}
                onChange={(e) => setNewSfName(e.target.value)}
                placeholder="Mod Pack XML Superfan"
                className="mt-1 h-8 w-full rounded border border-black/[0.12] bg-white px-2.5 dark:border-white/[0.14] dark:bg-[#191919] dark:text-white"
              />
            </div>

            <div className="sm:col-span-3">
              <label
                htmlFor="new-sf-repo"
                className="block font-medium text-[#37352F] dark:text-[#E6E5E1]"
              >
                Locked Repository (owner/repo)
              </label>
              <input
                id="new-sf-repo"
                type="text"
                required
                value={newSfRepo}
                onChange={(e) => setNewSfRepo(e.target.value)}
                placeholder="KennyG1990/X4_Forge"
                className="mt-1 h-8 w-full rounded border border-black/[0.12] bg-white px-2.5 font-mono dark:border-white/[0.14] dark:bg-[#191919] dark:text-white"
              />
            </div>

            <div className="sm:col-span-3">
              <label
                htmlFor="new-sf-focus"
                className="block font-medium text-[#37352F] dark:text-[#E6E5E1]"
              >
                Focus Domain
              </label>
              <select
                id="new-sf-focus"
                value={newSfFocus}
                onChange={(e) =>
                  setNewSfFocus(
                    e.target.value as
                      | 'doc_integrity_and_ci'
                      | 'release_gate'
                      | 'security_and_schema'
                  )
                }
                className="mt-1 h-8 w-full rounded border border-black/[0.12] bg-white px-2 dark:border-white/[0.14] dark:bg-[#191919] dark:text-white"
              >
                <option value="doc_integrity_and_ci">Doc Integrity &amp; 3x3 Runner CI</option>
                <option value="release_gate">Release &amp; Packaging Gate</option>
                <option value="security_and_schema">Zero-Data-Loss &amp; Schema</option>
              </select>
            </div>

            <div className="sm:col-span-3">
              <label
                htmlFor="new-sf-paths"
                className="block font-medium text-[#37352F] dark:text-[#E6E5E1]"
              >
                Watched Paths
              </label>
              <input
                id="new-sf-paths"
                type="text"
                value={newSfWatchedPaths}
                onChange={(e) => setNewSfWatchedPaths(e.target.value)}
                className="mt-1 h-8 w-full rounded border border-black/[0.12] bg-white px-2.5 font-mono dark:border-white/[0.14] dark:bg-[#191919] dark:text-white"
              />
            </div>

            <div className="flex justify-end gap-2 sm:col-span-12">
              <button
                type="button"
                onClick={() => setShowNewSuperfanForm(false)}
                className="h-8 shrink-0 rounded border border-black/[0.12] px-3 text-xs whitespace-nowrap"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={creatingSuperfan}
                className="h-8 shrink-0 rounded bg-[#37352F] px-3.5 text-xs font-medium whitespace-nowrap text-white disabled:opacity-50 dark:bg-[#E6E5E1] dark:text-[#191919]"
              >
                {creatingSuperfan ? 'Saving...' : 'Create Locked Superfan'}
              </button>
            </div>
          </form>
        )}

        <div className="divide-y divide-black/[0.07] rounded-lg border border-black/[0.08] bg-white dark:divide-white/[0.08] dark:border-white/[0.09] dark:bg-[#202020]">
          {superfans.map((sf) => {
            const health = formatHealthLabel(sf.lastHealthStatus);
            return (
              <div
                key={sf.id}
                className="flex flex-wrap items-start justify-between gap-4 px-5 py-4"
              >
                <div className="min-w-0 flex-1 space-y-1.5">
                  <div className="flex flex-wrap items-center gap-1.5 text-xs text-[#787774] dark:text-[#9B9A97]">
                    <span className={health.className}>{health.label}</span>
                    <span aria-hidden="true">·</span>
                    <span className="font-mono text-[#37352F] dark:text-[#E6E5E1]">
                      Locked to {sf.repoFullName} ({sf.branch})
                    </span>
                    <span aria-hidden="true">·</span>
                    <span>{formatFocusArea(sf.focusArea)}</span>
                    <span aria-hidden="true">·</span>
                    <span className="font-mono tabular-nums">
                      {sf.sweepCount} sweep{sf.sweepCount === 1 ? '' : 's'}
                    </span>
                  </div>

                  <div className="text-sm font-semibold text-[#37352F] dark:text-white">
                    {sf.name}
                  </div>

                  <div className="text-xs text-[#5A5852] dark:text-[#B4B3AE]">
                    {sf.lastSweepSummary || 'Ready for initial deterministic sweep.'}
                  </div>

                  {sf.lastFindings.length > 0 && (
                    <ul className="space-y-1 pt-1 text-xs text-[#5A5852] dark:text-[#B4B3AE]">
                      {sf.lastFindings.map((finding, idx) => (
                        <li key={`${finding.code}-${idx}`} className="flex items-start gap-1.5">
                          <span
                            className={
                              finding.severity === 'critical'
                                ? 'font-mono text-[#DC2626] dark:text-red-400'
                                : finding.severity === 'warning'
                                  ? 'font-mono text-[#D97706] dark:text-amber-400'
                                  : 'font-mono text-[#787774]'
                            }
                          >
                            [{finding.severity.toUpperCase()}]
                          </span>
                          <span>
                            <span className="font-mono">{finding.target}</span> — {finding.message}
                          </span>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>

                <button
                  type="button"
                  disabled={sweepingSingleId === sf.id}
                  aria-label={`Run sweep for ${sf.name}`}
                  onClick={() => void handleSweepSingle(sf.id)}
                  className="flex h-8 shrink-0 items-center gap-1.5 rounded-md border border-black/[0.12] px-3 text-xs font-medium whitespace-nowrap text-[#37352F] hover:bg-black/[0.04] disabled:opacity-50 dark:border-white/[0.14] dark:text-[#E6E5E1] dark:hover:bg-white/[0.06]"
                >
                  <RefreshCw
                    className={`h-3.5 w-3.5 ${sweepingSingleId === sf.id ? 'animate-spin' : ''}`}
                  />
                  Run Sweep
                </button>
              </div>
            );
          })}
        </div>
      </section>
    </div>
  );
}
