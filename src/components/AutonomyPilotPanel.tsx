import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Clipboard,
  FlaskConical,
  Lock,
  Play,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Sliders,
  X,
} from 'lucide-react';
import type {
  AutonomyLadderRungId,
  AutonomyPilotOverviewResponse,
} from '../types/notion';
import { GitHubHardeningPackCard } from './GitHubHardeningPackCard';

interface AutonomyPilotPanelProps {
  wsEventTick?: number;
  onDataChanged?: () => void;
  onOpenPermissions?: () => void;
}

const RUNG_LABELS: Record<AutonomyLadderRungId, { title: string; subtitle: string }> = {
  NOT_READY: {
    title: 'Pre-Pilot · Calibrating',
    subtitle: 'Gathering baseline measurement before Rung 1',
  },
  RUNG_1_READY: {
    title: 'Rung 1 · 1-Day Pilot',
    subtitle: 'Bounded 1-day autonomous run unlocked',
  },
  RUNG_2_READY: {
    title: 'Rung 2 · 3-Day Gated',
    subtitle: '>=6 verified runs, low coord overhead',
  },
  RUNG_3_READY: {
    title: 'Rung 3 · 7-Day Sustained',
    subtitle: '>=15 verified runs, multi-agent sustained',
  },
};

function formatShortHash(hash: string): string {
  if (!hash) return '—';
  return `${hash.slice(0, 12)}…`;
}

function formatCompactTokens(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(2)}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1)}k`;
  return String(n);
}

export const AutonomyPilotPanel: React.FC<AutonomyPilotPanelProps> = ({
  wsEventTick,
  onDataChanged,
  onOpenPermissions,
}) => {
  const [overview, setOverview] = useState<AutonomyPilotOverviewResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [errorBanner, setErrorBanner] = useState<string | null>(null);
  const [statusNotice, setStatusNotice] = useState<string | null>(null);
  const [copiedPrompt, setCopiedPrompt] = useState(false);

  // Pilot config form
  const [cfgForm, setCfgForm] = useState({
    pilotRepo: 'KennyG1990/Dev',
    dailyBudgetUsd: '15',
    maxEquivalentFailures: '2',
  });
  const [savingCfg, setSavingCfg] = useState(false);

  // Compliance suite runner
  const [runningCompliance, setRunningCompliance] = useState(false);

  // Metric logger form
  const [metricForm, setMetricForm] = useState({
    taskKey: '',
    actor: 'codex-swe',
    lane: 'full' as 'full' | 'light',
    coordinationTokens: '1200',
    buildTokens: '14000',
    costUsd: '0.28',
    reworkRounds: '0',
    outcome: 'VERIFIED' as 'VERIFIED' | 'PARTIAL' | 'FAILED' | 'BLOCKED' | 'TEST_DISPUTED',
    componentKey: 'autonomy-pilot',
    notes: '',
  });
  const [savingMetric, setSavingMetric] = useState(false);

  // Lease reassignment state
  const [reassignLockId, setReassignLockId] = useState<string | null>(null);
  const [reassignForm, setReassignForm] = useState({
    newHolderActor: 'codex-swe',
    reason: 'Audited reassignment after lease timeout',
  });
  const [reassigning, setReassigning] = useState(false);

  // Failure attempt / Dispute quick action tabs
  const [actionSubTab, setActionSubTab] = useState<'failure' | 'dispute'>('failure');
  const [failureForm, setFailureForm] = useState({
    taskKey: 'T-PILOT-01',
    componentKey: 'sync-engine',
    failureSignature: 'TypeError: expected valid lease token',
    actor: 'codex-swe',
    approachChanged: false,
  });
  const [loggingFailure, setLoggingFailure] = useState(false);

  const [disputeForm, setDisputeForm] = useState({
    testPath: 'tests/acceptance/pilot.acceptance.test.ts',
    reason: '',
    actor: 'codex-swe',
  });
  const [raisingDispute, setRaisingDispute] = useState(false);

  const loadOverview = useCallback(async () => {
    try {
      const res = await fetch('/api/autonomy/overview');
      if (!res.ok) {
        throw new Error(`Failed to load Autonomy Pilot overview (HTTP ${res.status})`);
      }
      const data = (await res.json()) as AutonomyPilotOverviewResponse;
      setOverview(data);
      setCfgForm({
        pilotRepo: data.manifest.pilotRepo,
        dailyBudgetUsd: String(data.manifest.dailyBudgetUsd),
        maxEquivalentFailures: String(data.manifest.maxEquivalentFailures),
      });
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Failed to load Autonomy Pilot state.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadOverview();
  }, [loadOverview, wsEventTick]);

  const handleCopyPrompt = async () => {
    if (!overview?.manifest.bootstrapPromptText) return;
    try {
      await navigator.clipboard.writeText(overview.manifest.bootstrapPromptText);
      setCopiedPrompt(true);
      setTimeout(() => setCopiedPrompt(false), 1800);
    } catch {
      setErrorBanner('Clipboard copy unavailable in this browser context.');
    }
  };

  const handleSaveConfig = async (e: React.FormEvent, repinHashes = false) => {
    e.preventDefault();
    setSavingCfg(true);
    setErrorBanner(null);
    setStatusNotice(null);
    try {
      const res = await fetch('/api/autonomy/config', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          pilotRepo: cfgForm.pilotRepo.trim(),
          dailyBudgetUsd: Number(cfgForm.dailyBudgetUsd),
          maxEquivalentFailures: Number(cfgForm.maxEquivalentFailures),
          repinHashes,
        }),
      });
      const json = (await res.json()) as { ok?: boolean; error?: string };
      if (!res.ok || !json.ok) {
        throw new Error(json.error || `Config save failed (HTTP ${res.status})`);
      }
      setStatusNotice(
        repinHashes
          ? 'Pilot manifest saved and SHA-256 hashes re-pinned.'
          : 'Pilot configuration updated.'
      );
      await loadOverview();
      onDataChanged?.();
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Could not save pilot config.');
    } finally {
      setSavingCfg(false);
    }
  };

  const handleRunCompliance = async () => {
    setRunningCompliance(true);
    setErrorBanner(null);
    setStatusNotice(null);
    try {
      const res = await fetch('/api/autonomy/compliance/run', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
      });
      const json = (await res.json()) as {
        ok?: boolean;
        complianceMatrix?: AutonomyPilotOverviewResponse['complianceMatrix'];
        error?: string;
      };
      if (!res.ok || !json.ok || !json.complianceMatrix) {
        throw new Error(json.error || 'Compliance suite run failed.');
      }
      setOverview((prev) =>
        prev ? { ...prev, complianceMatrix: json.complianceMatrix! } : prev
      );
      setStatusNotice(
        `Compliance matrix verified: ${json.complianceMatrix.passedCount}/${json.complianceMatrix.totalCount} seeded faults passed.`
      );
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Compliance suite error.');
    } finally {
      setRunningCompliance(false);
    }
  };

  const handleRecordMetric = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!metricForm.taskKey.trim()) return;
    setSavingMetric(true);
    setErrorBanner(null);
    setStatusNotice(null);
    try {
      const res = await fetch('/api/autonomy/metrics', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          taskKey: metricForm.taskKey.trim(),
          actor: metricForm.actor.trim() || 'codex-swe',
          lane: metricForm.lane,
          coordinationTokens: Number(metricForm.coordinationTokens) || 0,
          buildTokens: Number(metricForm.buildTokens) || 0,
          costUsd: Number(metricForm.costUsd) || 0,
          reworkRounds: Number(metricForm.reworkRounds) || 0,
          outcome: metricForm.outcome,
          componentKey: metricForm.componentKey.trim(),
          notes: metricForm.notes.trim(),
        }),
      });
      const json = (await res.json()) as { ok?: boolean; error?: string };
      if (!res.ok || !json.ok) {
        throw new Error(json.error || `Failed to log metric (HTTP ${res.status})`);
      }
      setStatusNotice(`Logged autonomy metric for ${metricForm.taskKey.trim()}.`);
      setMetricForm((f) => ({ ...f, taskKey: '', notes: '' }));
      await loadOverview();
      onDataChanged?.();
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Failed to log metric.');
    } finally {
      setSavingMetric(false);
    }
  };

  const handleReassignLock = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!reassignLockId) return;
    setReassigning(true);
    setErrorBanner(null);
    setStatusNotice(null);
    try {
      const res = await fetch('/api/autonomy/locks/reassign', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          lockId: reassignLockId,
          newHolderActor: reassignForm.newHolderActor.trim(),
          reason: reassignForm.reason.trim(),
          ttlMinutes: 30,
        }),
      });
      const json = (await res.json()) as {
        ok?: boolean;
        lock?: { fencingToken: number; lockKey: string; holderActor: string };
        error?: string;
      };
      if (!res.ok || !json.ok) {
        throw new Error(json.error || `Lease reassignment failed (HTTP ${res.status})`);
      }
      setStatusNotice(
        `Lease '${json.lock?.lockKey}' reassigned to ${json.lock?.holderActor} with fencing token #${json.lock?.fencingToken}.`
      );
      setReassignLockId(null);
      await loadOverview();
      onDataChanged?.();
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Lease reassignment failed.');
    } finally {
      setReassigning(false);
    }
  };

  const handleLogFailure = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoggingFailure(true);
    setErrorBanner(null);
    setStatusNotice(null);
    try {
      const res = await fetch('/api/autonomy/failures', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          taskKey: failureForm.taskKey.trim(),
          componentKey: failureForm.componentKey.trim(),
          failureSignature: failureForm.failureSignature.trim(),
          actor: failureForm.actor.trim() || 'codex-swe',
          approachChanged: failureForm.approachChanged,
        }),
      });
      const json = (await res.json()) as {
        allowedToRetry?: boolean;
        code?: string;
        message?: string;
        error?: string;
      };
      if (res.status === 409) {
        setErrorBanner(json.message || '2-equivalent-failure stop gate triggered.');
      } else if (!res.ok) {
        throw new Error(json.error || `Failure log failed (HTTP ${res.status})`);
      } else {
        setStatusNotice(json.message || 'Failure attempt recorded.');
      }
      await loadOverview();
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Failed to log failure attempt.');
    } finally {
      setLoggingFailure(false);
    }
  };

  const handleRaiseDispute = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!disputeForm.testPath.trim() || !disputeForm.reason.trim()) return;
    setRaisingDispute(true);
    setErrorBanner(null);
    setStatusNotice(null);
    try {
      const res = await fetch('/api/autonomy/disputes', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          testPath: disputeForm.testPath.trim(),
          reason: disputeForm.reason.trim(),
          actor: disputeForm.actor.trim() || 'codex-swe',
        }),
      });
      const json = (await res.json()) as { ok?: boolean; approvalId?: string; error?: string };
      if (!res.ok || !json.ok) {
        throw new Error(json.error || `Failed to raise dispute (HTTP ${res.status})`);
      }
      setStatusNotice(
        `Raised TEST_DISPUTED escalation for ${disputeForm.testPath.trim()} (queued for human-ken).`
      );
      setDisputeForm((f) => ({ ...f, reason: '' }));
      await loadOverview();
      onDataChanged?.();
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Failed to raise TEST_DISPUTED.');
    } finally {
      setRaisingDispute(false);
    }
  };

  if (loading && !overview) {
    return (
      <div className="mt-5 rounded-xl border border-black/[0.08] bg-white p-6 text-[13px] text-[#787774] dark:border-white/[0.09] dark:bg-[#222221] dark:text-[#9B9A96]">
        Loading Phase 1 Recursive Autonomy Pilot control plane…
      </div>
    );
  }

  if (!overview) {
    return (
      <div className="mt-5 rounded-xl border border-red-300/80 bg-red-50/80 p-5 text-[13px] text-red-900 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-200">
        {errorBanner || 'Unable to load Autonomy Pilot overview.'}
      </div>
    );
  }

  const { manifest, scorecard, complianceMatrix } = overview;
  const rungMeta = RUNG_LABELS[scorecard.ladderRung] ?? RUNG_LABELS.NOT_READY;

  return (
    <section className="mt-5 space-y-5" aria-label="Phase 1 Recursive Autonomy Pilot">
      {/* Feedback banners */}
      {errorBanner && (
        <div
          role="alert"
          className="flex items-center justify-between gap-3 rounded-lg border border-red-300/80 bg-red-50/90 px-3.5 py-2.5 text-[12.5px] text-red-900 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-200"
        >
          <div className="flex items-center gap-2">
            <AlertTriangle className="h-4 w-4 shrink-0" />
            <span>{errorBanner}</span>
          </div>
          <button
            type="button"
            onClick={() => setErrorBanner(null)}
            aria-label="Dismiss autonomy error"
            className="rounded p-0.5 hover:bg-red-900/10"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {statusNotice && (
        <div
          role="status"
          className="flex items-center justify-between gap-3 rounded-lg border border-emerald-300/80 bg-emerald-50/80 px-3.5 py-2.5 text-[12.5px] text-emerald-900 dark:border-emerald-900/60 dark:bg-emerald-950/35 dark:text-emerald-200"
        >
          <div className="flex items-center gap-2">
            <CheckCircle2 className="h-4 w-4 shrink-0" />
            <span>{statusNotice}</span>
          </div>
          <button
            type="button"
            onClick={() => setStatusNotice(null)}
            aria-label="Dismiss autonomy notice"
            className="rounded p-0.5 hover:bg-emerald-900/10"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {/* BR-016 / BR-013 Autonomy Ladder & Measurement Scorecard Strip */}
      <div className="grid grid-cols-2 divide-y divide-black/[0.07] overflow-hidden rounded-xl border border-black/[0.08] bg-white dark:divide-white/[0.08] dark:border-white/[0.09] dark:bg-[#222221] lg:grid-cols-4 lg:divide-x lg:divide-y-0">
        <div className="px-4 py-3.5">
          <div className="text-[11px] font-medium uppercase tracking-[0.06em] text-[#787774] dark:text-[#9B9A96]">
            Autonomy Ladder (BR-013)
          </div>
          <div className="mt-1 text-[15px] font-semibold text-[#1F1E1C] dark:text-[#F5F4F0]">
            {rungMeta.title}
          </div>
          <div className="mt-0.5 text-[11.5px] text-[#787774] dark:text-[#9B9A96]">
            {scorecard.verifiedRuns}/{scorecard.totalRuns} verified · {scorecard.escapedDefectsTotal} escaped defects
          </div>
        </div>

        <div className="px-4 py-3.5">
          <div className="text-[11px] font-medium uppercase tracking-[0.06em] text-[#787774] dark:text-[#9B9A96]">
            Coordination Overhead (BR-016)
          </div>
          <div className="mt-1 flex items-baseline gap-2 font-mono text-[20px] font-semibold tabular-nums text-[#1F1E1C] dark:text-[#F5F4F0]">
            <span>{scorecard.coordinationTokenSharePct}%</span>
            <span className="text-[11.5px] font-normal text-[#8E8D89]">
              ${scorecard.totalCostUsd.toFixed(2)} / ${scorecard.dailyBudgetUsd.toFixed(0)}
            </span>
          </div>
          <div className="mt-0.5 text-[11.5px] text-[#787774] dark:text-[#9B9A96]">
            {formatCompactTokens(scorecard.totalCoordinationTokens)} coord · {formatCompactTokens(scorecard.totalBuildTokens)} build
          </div>
        </div>

        <div className="px-4 py-3.5">
          <div className="text-[11px] font-medium uppercase tracking-[0.06em] text-[#787774] dark:text-[#9B9A96]">
            Fenced Leases & Stop Gate
          </div>
          <div className="mt-1 flex items-baseline gap-2 font-mono text-[20px] font-semibold tabular-nums text-[#1F1E1C] dark:text-[#F5F4F0]">
            <span>{overview.locks.length}</span>
            <span
              className={`text-[11.5px] font-medium ${
                overview.orphanedLocksCount > 0
                  ? 'text-amber-700 dark:text-amber-400'
                  : 'text-[#8E8D89]'
              }`}
            >
              {overview.orphanedLocksCount} orphaned
            </span>
          </div>
          <div className="mt-0.5 text-[11.5px] text-[#787774] dark:text-[#9B9A96]">
            {overview.failureTrackers.filter((t) => t.capReached).length} stopped ·{' '}
            {overview.threeStrikeAlerts.length} 3-strike alerts
          </div>
        </div>

        <div className="px-4 py-3.5">
          <div className="text-[11px] font-medium uppercase tracking-[0.06em] text-[#787774] dark:text-[#9B9A96]">
            Compliance Matrix (BR-018)
          </div>
          <div className="mt-1 flex items-baseline gap-2 font-mono text-[20px] font-semibold tabular-nums text-[#1F1E1C] dark:text-[#F5F4F0]">
            <span>
              {complianceMatrix.passedCount}/{complianceMatrix.totalCount}
            </span>
            <span
              className={`text-[11.5px] font-semibold uppercase ${
                complianceMatrix.allPassed
                  ? 'text-emerald-700 dark:text-emerald-400'
                  : 'text-red-700 dark:text-red-400'
              }`}
            >
              {complianceMatrix.allPassed ? 'PASS' : 'FAIL'}
            </span>
          </div>
          <div className="mt-0.5 text-[11.5px] text-[#787774] dark:text-[#9B9A96]">
            Spec linter: {complianceMatrix.specLintIssues.length > 0 ? `${complianceMatrix.specLintIssues.length} flagged` : 'clean'}
          </div>
        </div>
      </div>

      {/* Row 1: Pinned Bootstrap Manifest (BR-009) + 7-Fault Compliance Matrix (BR-018) */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
        {/* Pinned Bootstrap & Manifest */}
        <div className="rounded-xl border border-black/[0.08] bg-white p-5 dark:border-white/[0.09] dark:bg-[#222221]">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div>
              <div className="flex items-center gap-2">
                <ShieldCheck className="h-4 w-4 text-[#1F1E1C] dark:text-[#F5F4F0]" />
                <h2 className="text-[14px] font-semibold text-[#1F1E1C] dark:text-[#F5F4F0]">
                  Pinned Bootstrap & Manifest (BR-009)
                </h2>
              </div>
              <p className="mt-0.5 text-[12px] text-[#787774] dark:text-[#9B9A96]">
                SHA-256 pinned workflow contract · {manifest.manifestVersion} ·{' '}
                {manifest.willowFixesApplied ? 'Willow fixes applied' : 'Base spec'} ·{' '}
                {manifest.schemaValid ? 'Schema valid' : 'Schema invalid'}
              </p>
            </div>
            <button
              type="button"
              onClick={() => void handleCopyPrompt()}
              className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-black/[0.1] bg-white px-2.5 text-[12px] font-medium text-[#2F2E2B] hover:bg-[#F7F6F3] dark:border-white/[0.12] dark:bg-[#2A2A28] dark:text-[#EBEAE6] dark:hover:bg-[#323230]"
            >
              {copiedPrompt ? <Check className="h-3.5 w-3.5 text-emerald-600" /> : <Clipboard className="h-3.5 w-3.5" />}
              <span>{copiedPrompt ? 'Copied' : `Copy ${manifest.bootstrapWordCount}w Prompt`}</span>
            </button>
          </div>

          <div className="mt-3 grid grid-cols-2 gap-2 rounded-lg border border-black/[0.06] bg-[#FAF9F7] px-3 py-2 font-mono text-[11px] dark:border-white/[0.07] dark:bg-[#1B1B1A]">
            <div>
              <span className="text-[#787774]">Core SHA-256:</span>{' '}
              <span className="text-[#1F1E1C] dark:text-[#EBEAE6]" title={manifest.pinnedCoreHash}>
                {formatShortHash(manifest.pinnedCoreHash)}
              </span>
            </div>
            <div>
              <span className="text-[#787774]">Adapter SHA-256:</span>{' '}
              <span className="text-[#1F1E1C] dark:text-[#EBEAE6]" title={manifest.pinnedAdapterHash}>
                {formatShortHash(manifest.pinnedAdapterHash)}
              </span>
            </div>
          </div>

          <pre className="mt-3 max-h-40 overflow-y-auto whitespace-pre-wrap rounded-lg border border-black/[0.07] bg-[#FAF9F7] p-3 font-mono text-[11.5px] leading-relaxed text-[#2F2E2B] dark:border-white/[0.08] dark:bg-[#191918] dark:text-[#DCDAD4]">
            {manifest.bootstrapPromptText}
          </pre>

          <form onSubmit={(e) => void handleSaveConfig(e, false)} className="mt-4 grid grid-cols-1 gap-2.5 sm:grid-cols-3">
            <div>
              <label
                htmlFor="pilot-repo-input"
                className="block text-[11px] font-medium uppercase tracking-wider text-[#787774]"
              >
                Pilot Repo
              </label>
              <input
                id="pilot-repo-input"
                type="text"
                value={cfgForm.pilotRepo}
                onChange={(e) => setCfgForm((f) => ({ ...f, pilotRepo: e.target.value }))}
                className="mt-1 h-8.5 w-full rounded-lg border border-black/[0.1] bg-white px-2.5 font-mono text-[12px] dark:border-white/[0.12] dark:bg-[#242423]"
              />
            </div>
            <div>
              <label
                htmlFor="pilot-budget-input"
                className="block text-[11px] font-medium uppercase tracking-wider text-[#787774]"
              >
                Daily Cap (USD)
              </label>
              <input
                id="pilot-budget-input"
                type="number"
                step="0.5"
                min="0.5"
                value={cfgForm.dailyBudgetUsd}
                onChange={(e) => setCfgForm((f) => ({ ...f, dailyBudgetUsd: e.target.value }))}
                className="mt-1 h-8.5 w-full rounded-lg border border-black/[0.1] bg-white px-2.5 font-mono text-[12px] dark:border-white/[0.12] dark:bg-[#242423]"
              />
            </div>
            <div>
              <label
                htmlFor="pilot-failcap-input"
                className="block text-[11px] font-medium uppercase tracking-wider text-[#787774]"
              >
                Stop Cap (Failures)
              </label>
              <input
                id="pilot-failcap-input"
                type="number"
                min="1"
                max="5"
                value={cfgForm.maxEquivalentFailures}
                onChange={(e) =>
                  setCfgForm((f) => ({ ...f, maxEquivalentFailures: e.target.value }))
                }
                className="mt-1 h-8.5 w-full rounded-lg border border-black/[0.1] bg-white px-2.5 font-mono text-[12px] dark:border-white/[0.12] dark:bg-[#242423]"
              />
            </div>
            <div className="flex flex-wrap items-center gap-2 pt-1 sm:col-span-3">
              <button
                type="submit"
                disabled={savingCfg}
                className="inline-flex h-8.5 items-center gap-1.5 rounded-lg bg-[#1F1E1C] px-3 text-[12px] font-medium text-white hover:bg-[#353431] disabled:opacity-50 dark:bg-[#F2F1ED] dark:text-[#191918] dark:hover:bg-white"
              >
                <Sliders className="h-3.5 w-3.5" />
                <span>{savingCfg ? 'Saving…' : 'Save Pilot Policy'}</span>
              </button>
              <button
                type="button"
                disabled={savingCfg}
                onClick={(e) => void handleSaveConfig(e, true)}
                className="inline-flex h-8.5 items-center gap-1.5 rounded-lg border border-black/[0.1] bg-white px-3 text-[12px] font-medium text-[#2F2E2B] hover:bg-[#F7F6F3] disabled:opacity-50 dark:border-white/[0.12] dark:bg-[#2A2A28] dark:text-[#EBEAE6]"
              >
                <RefreshCw className="h-3.5 w-3.5" />
                <span>Re-Pin SHA-256 Hashes</span>
              </button>
            </div>
          </form>
        </div>

        {/* 7-Fault Seeded Compliance Matrix (BR-018) */}
        <div className="rounded-xl border border-black/[0.08] bg-white p-5 dark:border-white/[0.09] dark:bg-[#222221]">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div>
              <div className="flex items-center gap-2">
                <FlaskConical className="h-4 w-4 text-[#1F1E1C] dark:text-[#F5F4F0]" />
                <h2 className="text-[14px] font-semibold text-[#1F1E1C] dark:text-[#F5F4F0]">
                  Seeded-Fault Compliance Matrix (BR-018)
                </h2>
              </div>
              <p className="mt-0.5 text-[12px] text-[#787774] dark:text-[#9B9A96]">
                Deterministic fault injection verifying BR-001, BR-004, BR-009, BR-010, BR-018, and BR-019.
              </p>
            </div>
            <button
              type="button"
              disabled={runningCompliance}
              onClick={() => void handleRunCompliance()}
              className="inline-flex h-8.5 items-center gap-1.5 rounded-lg bg-[#1F1E1C] px-3 text-[12px] font-medium text-white hover:bg-[#353431] disabled:opacity-50 dark:bg-[#F2F1ED] dark:text-[#191918] dark:hover:bg-white"
            >
              <Play className="h-3.5 w-3.5" />
              <span>{runningCompliance ? 'Running…' : 'Run 7-Fault Compliance Suite'}</span>
            </button>
          </div>

          <div className="mt-3 divide-y divide-black/[0.06] rounded-lg border border-black/[0.07] dark:divide-white/[0.07] dark:border-white/[0.08]">
            {complianceMatrix.cases.map((c) => (
              <div
                key={c.id}
                className="flex items-start justify-between gap-3 px-3 py-2 text-[12px]"
              >
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <span className="font-mono text-[11px] font-semibold text-[#787774]">
                      {c.id} · {c.brick}
                    </span>
                    <span className="font-medium text-[#1F1E1C] dark:text-[#F5F4F0]">
                      {c.name}
                    </span>
                  </div>
                  <div className="mt-0.5 text-[11.5px] text-[#6B6A66] dark:text-[#A3A29D]">
                    {c.detail}
                  </div>
                </div>
                <span
                  className={`shrink-0 font-mono text-[11px] font-semibold uppercase ${
                    c.passed
                      ? 'text-emerald-700 dark:text-emerald-400'
                      : 'text-red-700 dark:text-red-400'
                  }`}
                >
                  {c.passed ? 'PASS' : 'FAIL'}
                </span>
              </div>
            ))}
          </div>

          <div className="mt-3 flex items-center justify-between rounded-lg border border-black/[0.06] bg-[#FAF9F7] px-3 py-2 text-[11.5px] dark:border-white/[0.07] dark:bg-[#1B1B1A]">
            <span className="text-[#5C5B57] dark:text-[#B4B3AE]">
              <strong>Living Spec Staleness Linter:</strong>{' '}
              {complianceMatrix.specLintIssues.length > 0
                ? complianceMatrix.specLintIssues.join(' · ')
                : 'No superseded draft language detected.'}
            </span>
            <span className="font-mono text-[11px] text-[#787774]">
              {complianceMatrix.passedCount}/{complianceMatrix.totalCount} verified
            </span>
          </div>
        </div>
      </div>

      {/* Row 2: Fenced Leases & ORPHANED Recovery (BR-010) + Stop Gate & TEST_DISPUTED (BR-019 / BR-004) */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
        {/* Fenced Leases */}
        <div className="rounded-xl border border-black/[0.08] bg-white p-5 dark:border-white/[0.09] dark:bg-[#222221]">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Lock className="h-4 w-4 shrink-0 text-[#1F1E1C] dark:text-[#F5F4F0]" />
              <h2 className="text-[14px] font-semibold text-[#1F1E1C] dark:text-[#F5F4F0]">
                Fenced Leases & ORPHANED (BR-010)
              </h2>
            </div>
            <span className="shrink-0 whitespace-nowrap font-mono text-[11px] text-[#787774]">
              No silent auto-steal
            </span>
          </div>
          <p className="mt-0.5 text-[12px] text-[#787774] dark:text-[#9B9A96]">
            Expired leases transition to ORPHANED and require audited reassignment with a monotonically incremented fencing token.
          </p>

          <div className="mt-3 divide-y divide-black/[0.06] rounded-lg border border-black/[0.07] dark:divide-white/[0.07] dark:border-white/[0.08]">
            {overview.locks.length === 0 ? (
              <div className="px-3.5 py-6 text-center text-[12.5px] text-[#8E8D89]">
                No resource leases currently held. Acquire a lock under Locks & Proofs to inspect monotonic fencing tokens.
              </div>
            ) : (
              overview.locks.slice(0, 8).map((lock) => {
                const isOrphaned = lock.leaseState === 'orphaned' || lock.isExpired;
                return (
                  <div key={lock.id} className="px-3.5 py-2.5 text-[12px]">
                    <div className="flex items-center justify-between gap-2">
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-mono font-semibold text-[#1F1E1C] dark:text-[#F5F4F0]">
                            {lock.lockKey}
                          </span>
                          <span className="font-mono text-[11px] text-[#5C5B57] dark:text-[#B4B3AE]">
                            fence #{lock.fencingToken}
                          </span>
                          <span className="font-mono text-[10.5px] uppercase text-[#787774]">
                            {lock.leaseMode}
                          </span>
                          <span
                            className={`font-mono text-[10.5px] font-semibold uppercase ${
                              isOrphaned
                                ? 'text-amber-700 dark:text-amber-400'
                                : 'text-emerald-700 dark:text-emerald-400'
                            }`}
                          >
                            {isOrphaned ? 'ORPHANED' : 'ACTIVE'}
                          </span>
                        </div>
                        <div className="mt-0.5 text-[11.5px] text-[#6B6A66] dark:text-[#A3A29D]">
                          Holder: <strong>{lock.holderActor}</strong>
                          {lock.reassignedFrom ? ` · reassigned from ${lock.reassignedFrom}` : ''}
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() =>
                          setReassignLockId(reassignLockId === lock.id ? null : lock.id)
                        }
                        className="shrink-0 rounded-md border border-black/[0.1] px-2.5 py-1 text-[11.5px] font-medium text-[#2F2E2B] hover:bg-[#F7F6F3] dark:border-white/[0.12] dark:text-[#EBEAE6] dark:hover:bg-[#2F2F2D]"
                      >
                        {reassignLockId === lock.id ? 'Cancel' : 'Reassign'}
                      </button>
                    </div>

                    {reassignLockId === lock.id && (
                      <form
                        onSubmit={(e) => void handleReassignLock(e)}
                        className="mt-2.5 grid grid-cols-1 gap-2 rounded-lg border border-black/[0.07] bg-[#FAF9F7] p-2.5 sm:grid-cols-3 dark:border-white/[0.08] dark:bg-[#1B1B1A]"
                      >
                        <input
                          type="text"
                          required
                          aria-label="New lease holder"
                          value={reassignForm.newHolderActor}
                          onChange={(e) =>
                            setReassignForm((f) => ({ ...f, newHolderActor: e.target.value }))
                          }
                          placeholder="New holder actor"
                          className="h-8 rounded-md border border-black/[0.1] bg-white px-2 text-[12px] dark:border-white/[0.12] dark:bg-[#242423]"
                        />
                        <input
                          type="text"
                          required
                          aria-label="Reassignment audit reason"
                          value={reassignForm.reason}
                          onChange={(e) =>
                            setReassignForm((f) => ({ ...f, reason: e.target.value }))
                          }
                          placeholder="Audit reason"
                          className="h-8 rounded-md border border-black/[0.1] bg-white px-2 text-[12px] dark:border-white/[0.12] dark:bg-[#242423]"
                        />
                        <button
                          type="submit"
                          disabled={reassigning}
                          className="h-8 rounded-md bg-[#1F1E1C] px-2.5 text-[11.5px] font-medium text-white hover:bg-[#353431] disabled:opacity-50 dark:bg-[#F2F1ED] dark:text-[#191918]"
                        >
                          {reassigning ? 'Reassigning…' : `Bump Fence -> #${lock.fencingToken + 1}`}
                        </button>
                      </form>
                    )}
                  </div>
                );
              })
            )}
          </div>
        </div>

        {/* 2-Failure Stop Ladder (BR-019) & TEST_DISPUTED Escalations (BR-004) */}
        <div className="rounded-xl border border-black/[0.08] bg-white p-5 dark:border-white/[0.09] dark:bg-[#222221]">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <ShieldAlert className="h-4 w-4 shrink-0 text-[#1F1E1C] dark:text-[#F5F4F0]" />
              <h2 className="text-[14px] font-semibold text-[#1F1E1C] dark:text-[#F5F4F0]">
                Stop Gate & Disputes (BR-019 / BR-004)
              </h2>
            </div>
            <div className="flex shrink-0 items-center gap-1">
              <button
                type="button"
                onClick={() => setActionSubTab('failure')}
                className={`whitespace-nowrap rounded-md px-2.5 py-1 text-[11.5px] font-medium ${
                  actionSubTab === 'failure'
                    ? 'bg-[#1F1E1C] text-white dark:bg-[#F2F1ED] dark:text-[#191918]'
                    : 'text-[#787774] hover:text-[#1F1E1C] dark:hover:text-[#F5F4F0]'
                }`}
              >
                Failure Cap
              </button>
              <button
                type="button"
                onClick={() => setActionSubTab('dispute')}
                className={`whitespace-nowrap rounded-md px-2.5 py-1 text-[11.5px] font-medium ${
                  actionSubTab === 'dispute'
                    ? 'bg-[#1F1E1C] text-white dark:bg-[#F2F1ED] dark:text-[#191918]'
                    : 'text-[#787774] hover:text-[#1F1E1C] dark:hover:text-[#F5F4F0]'
                }`}
              >
                Disputes ({overview.disputedThreads.length})
              </button>
            </div>
          </div>

          {actionSubTab === 'failure' ? (
            <div className="mt-3 space-y-3">
              <form onSubmit={(e) => void handleLogFailure(e)} className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                <div>
                  <label htmlFor="fail-task-input" className="block text-[11px] font-medium uppercase tracking-wider text-[#787774]">
                    Task Key
                  </label>
                  <input
                    id="fail-task-input"
                    type="text"
                    required
                    value={failureForm.taskKey}
                    onChange={(e) => setFailureForm((f) => ({ ...f, taskKey: e.target.value }))}
                    className="mt-1 h-8 w-full rounded-lg border border-black/[0.1] bg-white px-2.5 font-mono text-[12px] dark:border-white/[0.12] dark:bg-[#242423]"
                  />
                </div>
                <div>
                  <label htmlFor="fail-comp-input" className="block text-[11px] font-medium uppercase tracking-wider text-[#787774]">
                    Component (3-Strike Scope)
                  </label>
                  <input
                    id="fail-comp-input"
                    type="text"
                    value={failureForm.componentKey}
                    onChange={(e) => setFailureForm((f) => ({ ...f, componentKey: e.target.value }))}
                    className="mt-1 h-8 w-full rounded-lg border border-black/[0.1] bg-white px-2.5 font-mono text-[12px] dark:border-white/[0.12] dark:bg-[#242423]"
                  />
                </div>
                <div className="sm:col-span-2">
                  <label htmlFor="fail-sig-input" className="block text-[11px] font-medium uppercase tracking-wider text-[#787774]">
                    Failure Signature
                  </label>
                  <input
                    id="fail-sig-input"
                    type="text"
                    required
                    value={failureForm.failureSignature}
                    onChange={(e) =>
                      setFailureForm((f) => ({ ...f, failureSignature: e.target.value }))
                    }
                    className="mt-1 h-8 w-full rounded-lg border border-black/[0.1] bg-white px-2.5 font-mono text-[12px] dark:border-white/[0.12] dark:bg-[#242423]"
                  />
                </div>
                <div className="flex items-center justify-between gap-2 sm:col-span-2">
                  <label className="inline-flex items-center gap-1.5 text-[12px] text-[#5C5B57] dark:text-[#B4B3AE]">
                    <input
                      type="checkbox"
                      checked={failureForm.approachChanged}
                      onChange={(e) =>
                        setFailureForm((f) => ({ ...f, approachChanged: e.target.checked }))
                      }
                    />
                    <span>Approach changed (resets equivalent streak)</span>
                  </label>
                  <button
                    type="submit"
                    disabled={loggingFailure}
                    className="h-8 rounded-lg bg-[#1F1E1C] px-3 text-[12px] font-medium text-white hover:bg-[#353431] disabled:opacity-50 dark:bg-[#F2F1ED] dark:text-[#191918]"
                  >
                    {loggingFailure ? 'Checking…' : 'Record Failure'}
                  </button>
                </div>
              </form>

              {overview.failureTrackers.length > 0 && (
                <div className="divide-y divide-black/[0.06] rounded-lg border border-black/[0.07] dark:divide-white/[0.07] dark:border-white/[0.08]">
                  {overview.failureTrackers.slice(0, 4).map((t) => (
                    <div key={t.taskKey} className="flex items-center justify-between gap-2 px-3 py-2 text-[12px]">
                      <div className="min-w-0 truncate">
                        <span className="font-mono font-semibold text-[#1F1E1C] dark:text-[#F5F4F0]">
                          {t.taskKey}
                        </span>{' '}
                        <span className="text-[#6B6A66] dark:text-[#A3A29D]">
                          · {t.failureSignature}
                        </span>
                      </div>
                      <span
                        className={`shrink-0 font-mono text-[11px] font-semibold ${
                          t.capReached
                            ? 'text-red-700 dark:text-red-400'
                            : 'text-[#5C5B57] dark:text-[#B4B3AE]'
                        }`}
                      >
                        {t.consecutiveEquivalentCount}/{manifest.maxEquivalentFailures}
                        {t.capReached ? ' STOP' : ''}
                      </span>
                    </div>
                  ))}
                </div>
              )}

              {overview.threeStrikeAlerts.length > 0 && (
                <div className="rounded-lg border border-amber-300/80 bg-amber-50/80 px-3 py-2 text-[12px] text-amber-900 dark:border-amber-900/60 dark:bg-amber-950/35 dark:text-amber-200">
                  <strong>3-Strike Component Architecture Gate:</strong>{' '}
                  {overview.threeStrikeAlerts
                    .map((a) => `${a.componentKey} (${a.distinctFailureCount}/${a.threshold} distinct failures)`)
                    .join(', ')}
                </div>
              )}
            </div>
          ) : (
            <div className="mt-3 space-y-3">
              <form onSubmit={(e) => void handleRaiseDispute(e)} className="space-y-2">
                <div>
                  <label htmlFor="dispute-path-input" className="block text-[11px] font-medium uppercase tracking-wider text-[#787774]">
                    Protected Test Path
                  </label>
                  <input
                    id="dispute-path-input"
                    type="text"
                    required
                    value={disputeForm.testPath}
                    onChange={(e) => setDisputeForm((f) => ({ ...f, testPath: e.target.value }))}
                    className="mt-1 h-8 w-full rounded-lg border border-black/[0.1] bg-white px-2.5 font-mono text-[12px] dark:border-white/[0.12] dark:bg-[#242423]"
                  />
                </div>
                <div>
                  <label htmlFor="dispute-reason-input" className="block text-[11px] font-medium uppercase tracking-wider text-[#787774]">
                    Dispute Evidence (Blocks Builder Edits Until Human/Verifier Review)
                  </label>
                  <input
                    id="dispute-reason-input"
                    type="text"
                    required
                    placeholder="Why the acceptance test expectation conflicts with the contract…"
                    value={disputeForm.reason}
                    onChange={(e) => setDisputeForm((f) => ({ ...f, reason: e.target.value }))}
                    className="mt-1 h-8 w-full rounded-lg border border-black/[0.1] bg-white px-2.5 text-[12px] dark:border-white/[0.12] dark:bg-[#242423]"
                  />
                </div>
                <div className="flex justify-end">
                  <button
                    type="submit"
                    disabled={raisingDispute}
                    className="h-8 rounded-lg bg-[#1F1E1C] px-3 text-[12px] font-medium text-white hover:bg-[#353431] disabled:opacity-50 dark:bg-[#F2F1ED] dark:text-[#191918]"
                  >
                    {raisingDispute ? 'Escalating…' : 'Raise TEST_DISPUTED'}
                  </button>
                </div>
              </form>

              {overview.disputedThreads.length > 0 && (
                <div className="divide-y divide-black/[0.06] rounded-lg border border-black/[0.07] dark:divide-white/[0.07] dark:border-white/[0.08]">
                  {overview.disputedThreads.slice(0, 4).map((dt) => (
                    <div key={dt.id} className="px-3 py-2 text-[12px]">
                      <div className="font-medium text-[#1F1E1C] dark:text-[#F5F4F0]">{dt.title}</div>
                      <div className="mt-0.5 text-[11.5px] text-[#6B6A66] dark:text-[#A3A29D]">
                        Awaiting: <strong>{dt.awaitingActor}</strong> · {dt.summary}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      </div>

      {/* Row 3: BR-016 Measurement & Cost/Rework Ledger */}
      <div className="rounded-xl border border-black/[0.08] bg-white p-5 dark:border-white/[0.09] dark:bg-[#222221]">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-[14px] font-semibold text-[#1F1E1C] dark:text-[#F5F4F0]">
              Measurement & Cost/Rework Ledger (BR-016 · Step 1 Baseline)
            </h2>
            <p className="mt-0.5 text-[12px] text-[#787774] dark:text-[#9B9A96]">
              Track coordination vs. build tokens, spend, rework rounds, and outcomes before expanding autonomy rungs.
            </p>
          </div>
          <span className="font-mono text-[11.5px] text-[#787774]">
            Avg rework: {scorecard.avgReworkRounds} · Budget used: {scorecard.budgetUtilizationPct}%
          </span>
        </div>

        <form
          onSubmit={(e) => void handleRecordMetric(e)}
          className="mt-3 grid grid-cols-2 gap-2.5 rounded-lg border border-black/[0.06] bg-[#FAF9F7] p-3 sm:grid-cols-4 lg:grid-cols-8 dark:border-white/[0.07] dark:bg-[#1B1B1A]"
        >
          <div className="col-span-2 sm:col-span-2">
            <label htmlFor="metric-task-input" className="block text-[10.5px] font-medium uppercase tracking-wider text-[#787774]">
              Task Key
            </label>
            <input
              id="metric-task-input"
              type="text"
              required
              placeholder="PILOT-003"
              value={metricForm.taskKey}
              onChange={(e) => setMetricForm((f) => ({ ...f, taskKey: e.target.value }))}
              className="mt-1 h-8 w-full rounded-md border border-black/[0.1] bg-white px-2 font-mono text-[12px] dark:border-white/[0.12] dark:bg-[#242423]"
            />
          </div>
          <div>
            <label htmlFor="metric-actor-input" className="block text-[10.5px] font-medium uppercase tracking-wider text-[#787774]">
              Actor
            </label>
            <input
              id="metric-actor-input"
              type="text"
              value={metricForm.actor}
              onChange={(e) => setMetricForm((f) => ({ ...f, actor: e.target.value }))}
              className="mt-1 h-8 w-full rounded-md border border-black/[0.1] bg-white px-2 font-mono text-[12px] dark:border-white/[0.12] dark:bg-[#242423]"
            />
          </div>
          <div>
            <label htmlFor="metric-coord-input" className="block text-[10.5px] font-medium uppercase tracking-wider text-[#787774]">
              Coord Tok
            </label>
            <input
              id="metric-coord-input"
              type="number"
              min="0"
              value={metricForm.coordinationTokens}
              onChange={(e) =>
                setMetricForm((f) => ({ ...f, coordinationTokens: e.target.value }))
              }
              className="mt-1 h-8 w-full rounded-md border border-black/[0.1] bg-white px-2 font-mono text-[12px] dark:border-white/[0.12] dark:bg-[#242423]"
            />
          </div>
          <div>
            <label htmlFor="metric-build-input" className="block text-[10.5px] font-medium uppercase tracking-wider text-[#787774]">
              Build Tok
            </label>
            <input
              id="metric-build-input"
              type="number"
              min="0"
              value={metricForm.buildTokens}
              onChange={(e) => setMetricForm((f) => ({ ...f, buildTokens: e.target.value }))}
              className="mt-1 h-8 w-full rounded-md border border-black/[0.1] bg-white px-2 font-mono text-[12px] dark:border-white/[0.12] dark:bg-[#242423]"
            />
          </div>
          <div>
            <label htmlFor="metric-cost-input" className="block text-[10.5px] font-medium uppercase tracking-wider text-[#787774]">
              Cost ($)
            </label>
            <input
              id="metric-cost-input"
              type="number"
              step="0.01"
              min="0"
              value={metricForm.costUsd}
              onChange={(e) => setMetricForm((f) => ({ ...f, costUsd: e.target.value }))}
              className="mt-1 h-8 w-full rounded-md border border-black/[0.1] bg-white px-2 font-mono text-[12px] dark:border-white/[0.12] dark:bg-[#242423]"
            />
          </div>
          <div>
            <label htmlFor="metric-outcome-select" className="block text-[10.5px] font-medium uppercase tracking-wider text-[#787774]">
              Outcome
            </label>
            <select
              id="metric-outcome-select"
              value={metricForm.outcome}
              onChange={(e) =>
                setMetricForm((f) => ({
                  ...f,
                  outcome: e.target.value as typeof f.outcome,
                }))
              }
              className="mt-1 h-8 w-full rounded-md border border-black/[0.1] bg-white px-2 text-[12px] dark:border-white/[0.12] dark:bg-[#242423]"
            >
              <option value="VERIFIED">VERIFIED</option>
              <option value="PARTIAL">PARTIAL</option>
              <option value="FAILED">FAILED</option>
              <option value="BLOCKED">BLOCKED</option>
              <option value="TEST_DISPUTED">TEST_DISPUTED</option>
            </select>
          </div>
          <div className="flex items-end">
            <button
              type="submit"
              disabled={savingMetric}
              className="h-8 w-full rounded-md bg-[#1F1E1C] px-2.5 text-[12px] font-medium text-white hover:bg-[#353431] disabled:opacity-50 dark:bg-[#F2F1ED] dark:text-[#191918]"
            >
              {savingMetric ? 'Logging…' : 'Log Run'}
            </button>
          </div>
        </form>

        <div className="mt-3 overflow-x-auto">
          <table className="w-full text-left text-[12px]">
            <thead>
              <tr className="border-b border-black/[0.08] text-[11px] uppercase tracking-wider text-[#787774] dark:border-white/[0.08]">
                <th className="py-2 pr-3 font-medium">Task</th>
                <th className="py-2 pr-3 font-medium">Actor</th>
                <th className="py-2 pr-3 font-medium">Lane</th>
                <th className="py-2 pr-3 font-medium">Coord / Build</th>
                <th className="py-2 pr-3 font-medium">Cost</th>
                <th className="py-2 pr-3 font-medium">Rework</th>
                <th className="py-2 font-medium">Outcome</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-black/[0.05] dark:divide-white/[0.06]">
              {overview.recentMetrics.map((m) => (
                <tr key={m.id}>
                  <td className="py-2 pr-3 font-mono font-medium text-[#1F1E1C] dark:text-[#F5F4F0]">
                    {m.taskKey}
                  </td>
                  <td className="py-2 pr-3 text-[#5C5B57] dark:text-[#B4B3AE]">{m.actor}</td>
                  <td className="py-2 pr-3 font-mono text-[11px] uppercase text-[#787774]">
                    {m.lane}
                  </td>
                  <td className="py-2 pr-3 font-mono tabular-nums text-[#5C5B57] dark:text-[#B4B3AE]">
                    {formatCompactTokens(m.coordinationTokens)} / {formatCompactTokens(m.buildTokens)}
                  </td>
                  <td className="py-2 pr-3 font-mono tabular-nums text-[#1F1E1C] dark:text-[#F5F4F0]">
                    ${m.costUsd.toFixed(2)}
                  </td>
                  <td className="py-2 pr-3 font-mono tabular-nums text-[#5C5B57] dark:text-[#B4B3AE]">
                    {m.reworkRounds}
                  </td>
                  <td className="py-2">
                    <span
                      className={`font-mono text-[11px] font-semibold uppercase ${
                        m.outcome === 'VERIFIED'
                          ? 'text-emerald-700 dark:text-emerald-400'
                          : m.outcome === 'FAILED' || m.outcome === 'BLOCKED'
                          ? 'text-red-700 dark:text-red-400'
                          : 'text-amber-700 dark:text-amber-400'
                      }`}
                    >
                      {m.outcome}
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* Row 4: Interactive GitHub Hardening & Setup Pack */}
      <GitHubHardeningPackCard
        pilotRepo={manifest.pilotRepo}
        projectId={overview.projectId}
        protectedPaths={manifest.protectedPaths}
        onOpenPermissions={onOpenPermissions}
      />
    </section>
  );
};
