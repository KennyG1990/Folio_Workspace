import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Copy,
  Cpu,
  ExternalLink,
  Plus,
  RefreshCw,
  Server,
  ShieldAlert,
  Trash2,
} from 'lucide-react';
import type {
  ActionsCostReport,
  ConsolidatedOperationalIncident,
  RunnerHostProfile,
  RunnerRoutingPlanResult,
} from '../lib/githubDevOpsEngine';

interface WorkflowCatalogueItemView {
  id: string;
  connectorId: string | null;
  repoFullName: string;
  repoVisibility: 'public' | 'private' | 'unknown';
  workflowPath: string;
  workflowName: string;
  branch: string;
  sourceSha: string;
  htmlUrl: string;
  triggers: string[];
  runnerLabels: string[];
  externalDestinations: string[];
  hasUntrustedPrTrigger: boolean;
  criticality: 'critical' | 'important' | 'informational';
  affectedCapability: string;
  billingTier: 'free_public' | 'self_hosted' | 'metered_private' | 'external_api' | 'unknown';
  plainPurpose: string;
  purposeIsInferred: boolean;
  displayedGrossUsd: number | null;
  proposedTarget: string;
  migrationStatus: string;
  lastSyncedAt: string;
}

interface DevOpsOverviewPayload {
  incidents: ConsolidatedOperationalIncident[];
  catalogue: WorkflowCatalogueItemView[];
  runners: RunnerHostProfile[];
  costReport: ActionsCostReport;
  syncedConnectorsCount: number;
  lastRefreshedAt: string;
}

type DevOpsSubView = 'incidents' | 'catalogue' | 'runners';

export function GitHubDevOpsView({ onOpenAutoMirrorSetup }: { onOpenAutoMirrorSetup?: () => void }) {
  const [subView, setSubView] = useState<DevOpsSubView>('incidents');
  const [data, setData] = useState<DevOpsOverviewPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [syncing, setSyncing] = useState(false);
  const [banner, setBanner] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);

  // Incident & Catalogue filters
  const [repoFilter, setRepoFilter] = useState<string>('all');
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [expandedIncidentKeys, setExpandedIncidentKeys] = useState<Record<string, boolean>>({});

  // Phase 2 Dry-Run Pilot Planner state
  const [selectedWorkflowId, setSelectedWorkflowId] = useState<string>('');
  const [selectedRunnerId, setSelectedRunnerId] = useState<string>('');
  const [pilotEval, setPilotEval] = useState<{
    workflow: WorkflowCatalogueItemView;
    runner: RunnerHostProfile;
    plan: RunnerRoutingPlanResult;
  } | null>(null);
  const [planningPilot, setPlanningPilot] = useState(false);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  // Phase 2 Add Runner form state
  const [showAddRunner, setShowAddRunner] = useState(false);
  const [runnerName, setRunnerName] = useState('');
  const [runnerHostKind, setRunnerHostKind] = useState<RunnerHostProfile['hostKind']>('mini_pc');
  const [runnerOs, setRunnerOs] = useState<RunnerHostProfile['os']>('linux');
  const [runnerRamGb, setRunnerRamGb] = useState<number>(16);
  const [runnerCpuCores, setRunnerCpuCores] = useState<number>(4);
  const [runnerHasGpu, setRunnerHasGpu] = useState(false);
  const [runnerNotes, setRunnerNotes] = useState('');

  const loadOverview = useCallback(async () => {
    try {
      const res = await fetch('/api/github/devops/overview');
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const payload = (await res.json()) as DevOpsOverviewPayload;
      setData(payload);

      if (payload.incidents.length > 0) {
        setExpandedIncidentKeys((prev) =>
          Object.keys(prev).length > 0 ? prev : { [payload.incidents[0].incidentKey]: true }
        );
      }
      setSelectedWorkflowId((prev) => prev || payload.catalogue[0]?.id || '');
      setSelectedRunnerId((prev) => prev || payload.runners[0]?.id || '');
    } catch (err) {
      setBanner({
        kind: 'err',
        text: err instanceof Error ? err.message : 'Failed to load GitHub Operations overview.',
      });
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadOverview();
  }, [loadOverview]);

  // Automatically evaluate the dry-run pilot plan whenever selection changes on the Runners tab
  useEffect(() => {
    if (!selectedWorkflowId || !selectedRunnerId) return;
    let cancelled = false;
    setPlanningPilot(true);
    fetch('/api/github/devops/plan-pilot', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        workflowCatalogueId: selectedWorkflowId,
        runnerId: selectedRunnerId,
      }),
    })
      .then((r) => (r.ok ? r.json() : null))
      .then((res) => {
        if (!cancelled && res) setPilotEval(res);
      })
      .catch(() => null)
      .finally(() => {
        if (!cancelled) setPlanningPilot(false);
      });
    return () => {
      cancelled = true;
    };
  }, [selectedWorkflowId, selectedRunnerId]);

  const handleSyncLive = async () => {
    setSyncing(true);
    setBanner(null);
    try {
      const res = await fetch('/api/github/devops/sync', { method: 'POST' });
      const json = (await res.json()) as {
        result?: { summary: string };
        overview?: DevOpsOverviewPayload;
        error?: string;
      };
      if (!res.ok) throw new Error(json.error || `HTTP ${res.status}`);
      if (json.overview) setData(json.overview);
      setBanner({
        kind: 'ok',
        text: json.result?.summary || 'Synchronized GitHub Actions ($0 LLM tokens).',
      });
    } catch (err) {
      setBanner({
        kind: 'err',
        text: err instanceof Error ? err.message : 'Live GitHub Actions sync failed.',
      });
    } finally {
      setSyncing(false);
    }
  };

  const handleToggleZeroSpendPolicy = async (nextVal: boolean) => {
    try {
      const res = await fetch('/api/github/devops/billing-policy', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ zeroExtraHostedSpend: nextVal }),
      });
      if (!res.ok) {
        const j = await res.json().catch(() => ({}));
        throw new Error(j.error || `HTTP ${res.status}`);
      }
      await loadOverview();
      setBanner({
        kind: 'ok',
        text: nextVal
          ? 'Enforced Zero-Extra-Hosted-Spend policy ($0 overage cap).'
          : 'Marked custom hosted spend as owner-authorized.',
      });
    } catch (err) {
      setBanner({
        kind: 'err',
        text: err instanceof Error ? err.message : 'Could not update billing policy.',
      });
    }
  };

  const handleRunnerStatusChange = async (runner: RunnerHostProfile, status: RunnerHostProfile['status']) => {
    try {
      const res = await fetch('/api/github/devops/runners', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          id: runner.id,
          name: runner.name,
          hostKind: runner.hostKind,
          os: runner.os,
          arch: runner.arch,
          ramGb: runner.ramGb,
          cpuCores: runner.cpuCores,
          hasGpu: runner.hasGpu,
          sharedWithProductionApp: runner.sharedWithProductionApp,
          isolationMode: runner.isolationMode,
          repoAllowlist: runner.repoAllowlist,
          labels: runner.labels,
          status,
          maxConcurrentJobs: runner.maxConcurrentJobs,
          notes: runner.notes,
        }),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      await loadOverview();
      // Re-run pilot plan if this runner is selected
      if (selectedRunnerId === runner.id && selectedWorkflowId) {
        const pRes = await fetch('/api/github/devops/plan-pilot', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ workflowCatalogueId: selectedWorkflowId, runnerId: runner.id }),
        });
        if (pRes.ok) setPilotEval(await pRes.json());
      }
    } catch (err) {
      setBanner({
        kind: 'err',
        text: err instanceof Error ? err.message : 'Failed to update runner status.',
      });
    }
  };

  const handleCreateRunner = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!runnerName.trim()) {
      setBanner({ kind: 'err', text: 'Enter a machine name (for example, College 3x3 Mini-PC #2).' });
      return;
    }
    try {
      const res = await fetch('/api/github/devops/runners', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: runnerName.trim(),
          hostKind: runnerHostKind,
          os: runnerOs,
          arch: 'x64',
          ramGb: runnerRamGb,
          cpuCores: runnerCpuCores,
          hasGpu: runnerHasGpu,
          sharedWithProductionApp: runnerHostKind === 'hetzner_vps',
          isolationMode: runnerHostKind === 'hetzner_vps' ? 'shared_host' : 'dedicated_host',
          status: 'online',
          maxConcurrentJobs: 1,
          notes: runnerNotes.trim(),
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || `HTTP ${res.status}`);
      setRunnerName('');
      setRunnerNotes('');
      setShowAddRunner(false);
      await loadOverview();
      if (json.runner?.id) setSelectedRunnerId(json.runner.id);
      setBanner({ kind: 'ok', text: `Registered runner host "${json.runner.name}".` });
    } catch (err) {
      setBanner({
        kind: 'err',
        text: err instanceof Error ? err.message : 'Failed to register runner host.',
      });
    }
  };

  const handleDeleteRunner = async (runner: RunnerHostProfile) => {
    try {
      const res = await fetch(`/api/github/devops/runners/${encodeURIComponent(runner.id)}`, {
        method: 'DELETE',
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      await loadOverview();
      setBanner({ kind: 'ok', text: `Removed runner profile "${runner.name}".` });
    } catch (err) {
      setBanner({
        kind: 'err',
        text: err instanceof Error ? err.message : 'Failed to remove runner profile.',
      });
    }
  };

  const copySnippet = (key: string, text: string) => {
    void navigator.clipboard?.writeText(text);
    setCopiedKey(key);
    setTimeout(() => setCopiedKey((prev) => (prev === key ? null : prev)), 1800);
  };

  const allRepos = useMemo(() => {
    if (!data) return [];
    return Array.from(new Set(data.catalogue.map((c) => c.repoFullName))).sort();
  }, [data]);

  const filteredIncidents = useMemo(() => {
    if (!data) return [];
    const q = searchQuery.trim().toLowerCase();
    return data.incidents.filter((inc) => {
      if (repoFilter !== 'all' && inc.repoFullName !== repoFilter) return false;
      if (!q) return true;
      return (
        inc.repoFullName.toLowerCase().includes(q) ||
        inc.workflowName.toLowerCase().includes(q) ||
        inc.causeLabel.toLowerCase().includes(q) ||
        inc.questions.whatFailed.toLowerCase().includes(q)
      );
    });
  }, [data, repoFilter, searchQuery]);

  const filteredCatalogue = useMemo(() => {
    if (!data) return [];
    const q = searchQuery.trim().toLowerCase();
    return data.catalogue.filter((wf) => {
      if (repoFilter !== 'all' && wf.repoFullName !== repoFilter) return false;
      if (!q) return true;
      return (
        wf.repoFullName.toLowerCase().includes(q) ||
        wf.workflowName.toLowerCase().includes(q) ||
        wf.plainPurpose.toLowerCase().includes(q)
      );
    });
  }, [data, repoFilter, searchQuery]);

  const totalCollapsedAlerts = useMemo(
    () => (data ? data.incidents.reduce((sum, i) => sum + i.occurrences, 0) : 0),
    [data]
  );

  if (loading && !data) {
    return (
      <div className="mx-auto max-w-6xl space-y-4 py-4">
        <div className="h-20 rounded-lg border border-black/[0.07] bg-[#FBFBFA] dark:border-white/[0.08] dark:bg-[#202020]" />
        <div className="h-64 rounded-lg border border-black/[0.07] bg-[#FBFBFA] dark:border-white/[0.08] dark:bg-[#202020]" />
      </div>
    );
  }

  if (!data) return null;

  return (
    <div data-testid="github-devops-view" className="mx-auto max-w-6xl space-y-6">
      {/* Top Summary Strip — Single-elevation, tabular numerals, zero pill sandwiches */}
      <section className="rounded-lg border border-black/[0.08] bg-white p-5 dark:border-white/[0.09] dark:bg-[#202020]">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="max-w-2xl">
            <h2 className="text-base font-semibold tracking-[-0.01em] text-[#1F1E1C] dark:text-white">
              Development Operations &amp; Self-Hosted Runner Control
            </h2>
            <p className="mt-1 text-xs leading-relaxed text-[#6B6A66] dark:text-[#A5A49F]">
              Mute noisy GitHub emails: deterministic code ($0.00 LLM tokens) groups repeated Action failures into plain-English incidents and plans safe self-hosted execution on your 3x3 Mini-PC or Desktop.
            </p>
          </div>

          <div className="flex shrink-0 items-center gap-2">
            {onOpenAutoMirrorSetup && (
              <button
                type="button"
                onClick={onOpenAutoMirrorSetup}
                className="h-8 rounded-md border border-black/[0.12] px-3 text-xs font-medium whitespace-nowrap text-[#37352F] hover:bg-black/[0.04] dark:border-white/[0.14] dark:text-[#E6E5E1] dark:hover:bg-white/[0.06]"
              >
                Link Repo Connector
              </button>
            )}
            <button
              type="button"
              onClick={() => void handleSyncLive()}
              disabled={syncing}
              className="flex h-8 items-center gap-1.5 rounded-md bg-[#2383E2] px-3.5 text-xs font-medium whitespace-nowrap text-white hover:bg-[#1A73CC] disabled:opacity-60"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${syncing ? 'animate-spin' : ''}`} />
              {syncing ? 'Syncing GitHub Actions...' : 'Sync Live Actions ($0 Tokens)'}
            </button>
          </div>
        </div>

        <div className="mt-5 grid grid-cols-2 gap-4 border-t border-black/[0.06] pt-4 sm:grid-cols-4 dark:border-white/[0.08]">
          <div>
            <div className="text-xs text-[#787774] dark:text-[#9B9A97]">Noise Reduction</div>
            <div className="mt-0.5 font-mono text-lg font-semibold tabular-nums text-[#1F1E1C] dark:text-white">
              {totalCollapsedAlerts} runs &rarr; {data.incidents.length} incidents
            </div>
            <div className="mt-0.5 text-[11px] text-[#787774] dark:text-[#9B9A97]">
              Deduplicated by repo, job &amp; root cause
            </div>
          </div>

          <div>
            <div className="text-xs text-[#787774] dark:text-[#9B9A97]">GitHub Pro Allowance</div>
            <div className="mt-0.5 font-mono text-lg font-semibold tabular-nums text-[#1F1E1C] dark:text-white">
              ${data.costReport.statement.confirmedBillableUsd.toFixed(2)} extra owed
            </div>
            <div className="mt-0.5 font-mono text-[11px] tabular-nums text-[#787774] dark:text-[#9B9A97]">
              <span className="whitespace-nowrap">${data.costReport.statement.monthlyIncludedUsd.toFixed(2)}/mo included</span>{' '}
              &middot;{' '}
              <span className="whitespace-nowrap">resets {data.costReport.statement.resetDateIso}</span>
            </div>
          </div>

          <div>
            <div className="text-xs text-[#787774] dark:text-[#9B9A97]">Self-Hosted Fleet</div>
            <div className="mt-0.5 font-mono text-lg font-semibold tabular-nums text-[#1F1E1C] dark:text-white">
              {data.runners.filter((r) => r.status === 'online').length} online / {data.runners.length} hosts
            </div>
            <div className="mt-0.5 text-[11px] text-[#787774] dark:text-[#9B9A97]">
              Zero-paid-fallback enforced
            </div>
          </div>

          <div>
            <div className="text-xs text-[#787774] dark:text-[#9B9A97]">Sync Cost</div>
            <div className="mt-0.5 font-mono text-lg font-semibold tabular-nums text-emerald-700 dark:text-emerald-400">
              $0.00 / sync
            </div>
            <div className="mt-0.5 text-[11px] text-[#787774] dark:text-[#9B9A97]">
              Deterministic REST + webhook engine
            </div>
          </div>
        </div>
      </section>

      {banner && (
        <div
          role="status"
          className={`flex items-center justify-between gap-3 rounded-lg border px-4 py-2.5 text-xs ${
            banner.kind === 'ok'
              ? 'border-emerald-500/30 bg-emerald-50/70 text-emerald-900 dark:bg-emerald-950/30 dark:text-emerald-200'
              : 'border-red-500/30 bg-red-50/70 text-red-900 dark:bg-red-950/30 dark:text-red-200'
          }`}
        >
          <span>{banner.text}</span>
          <button
            type="button"
            onClick={() => setBanner(null)}
            className="underline opacity-75 hover:opacity-100 whitespace-nowrap"
          >
            Dismiss
          </button>
        </div>
      )}

      {/* Interactive Segmented Sub-Navigation + Filters */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div
          role="tablist"
          aria-label="Development Operations views"
          className="inline-flex items-center gap-1 rounded-lg border border-black/[0.08] bg-[#F7F6F3] p-1 dark:border-white/[0.09] dark:bg-[#242423]"
        >
          <button
            type="button"
            role="tab"
            aria-selected={subView === 'incidents'}
            onClick={() => setSubView('incidents')}
            className={`rounded-md px-3 py-1.5 text-xs font-medium whitespace-nowrap transition-colors ${
              subView === 'incidents'
                ? 'bg-white text-[#1F1E1C] shadow-xs dark:bg-[#191919] dark:text-white'
                : 'text-[#6B6A66] hover:text-[#1F1E1C] dark:text-[#A5A49F] dark:hover:text-white'
            }`}
          >
            Plain-English Incidents ({data.incidents.length})
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={subView === 'catalogue'}
            onClick={() => setSubView('catalogue')}
            className={`rounded-md px-3 py-1.5 text-xs font-medium whitespace-nowrap transition-colors ${
              subView === 'catalogue'
                ? 'bg-white text-[#1F1E1C] shadow-xs dark:bg-[#191919] dark:text-white'
                : 'text-[#6B6A66] hover:text-[#1F1E1C] dark:text-[#A5A49F] dark:hover:text-white'
            }`}
          >
            Workflow Catalogue &amp; Spend ({data.catalogue.length})
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={subView === 'runners'}
            onClick={() => setSubView('runners')}
            className={`rounded-md px-3 py-1.5 text-xs font-medium whitespace-nowrap transition-colors ${
              subView === 'runners'
                ? 'bg-white text-[#1F1E1C] shadow-xs dark:bg-[#191919] dark:text-white'
                : 'text-[#6B6A66] hover:text-[#1F1E1C] dark:text-[#A5A49F] dark:hover:text-white'
            }`}
          >
            Self-Hosted Runners &amp; Mini-PC Pilot ({data.runners.length})
          </button>
        </div>

        {subView !== 'runners' && (
          <div className="flex flex-wrap items-center gap-2">
            <label className="sr-only" htmlFor="devops-repo-filter">
              Filter by repository
            </label>
            <select
              id="devops-repo-filter"
              value={repoFilter}
              onChange={(e) => setRepoFilter(e.target.value)}
              className="h-8 rounded-md border border-black/[0.12] bg-white px-2.5 text-xs text-[#37352F] dark:border-white/[0.14] dark:bg-[#202020] dark:text-[#E6E5E1]"
            >
              <option value="all">All Repositories ({allRepos.length})</option>
              {allRepos.map((repo) => (
                <option key={repo} value={repo}>
                  {repo}
                </option>
              ))}
            </select>

            <label className="sr-only" htmlFor="devops-search-input">
              Search workflows or incidents
            </label>
            <input
              id="devops-search-input"
              type="search"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Filter by workflow or root cause..."
              className="h-8 w-56 rounded-md border border-black/[0.12] bg-white px-2.5 text-xs text-[#37352F] placeholder:text-[#9B9A97] dark:border-white/[0.14] dark:bg-[#202020] dark:text-[#E6E5E1]"
            />
          </div>
        )}
      </div>

      {/* SUBVIEW 1: Phase 1 Plain-English Consolidated Incidents */}
      {subView === 'incidents' && (
        <section className="divide-y divide-black/[0.07] rounded-lg border border-black/[0.08] bg-white dark:divide-white/[0.08] dark:border-white/[0.09] dark:bg-[#202020]">
          {filteredIncidents.length === 0 ? (
            <div className="px-6 py-12 text-center text-xs text-[#787774] dark:text-[#9B9A97]">
              No matching workflow incidents. All tracked checks for this filter are passing.
            </div>
          ) : (
            filteredIncidents.map((inc) => {
              const expanded = Boolean(expandedIncidentKeys[inc.incidentKey]);
              const isReconciled = inc.state === 'reconciled';
              return (
                <div key={inc.incidentKey} className="p-5">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="min-w-0 flex-1">
                      <button
                        type="button"
                        onClick={() =>
                          setExpandedIncidentKeys((prev) => ({
                            ...prev,
                            [inc.incidentKey]: !expanded,
                          }))
                        }
                        aria-expanded={expanded}
                        className="flex items-center gap-2 text-left text-sm font-semibold text-[#1F1E1C] hover:underline dark:text-white"
                      >
                        {expanded ? (
                          <ChevronDown className="h-4 w-4 shrink-0 text-[#787774]" />
                        ) : (
                          <ChevronRight className="h-4 w-4 shrink-0 text-[#787774]" />
                        )}
                        <span>
                          {inc.repoFullName} &mdash; {inc.workflowName}
                        </span>
                      </button>

                      {/* Clean unboxed inline metadata with typographic separators */}
                      <div className="mt-1 flex flex-wrap items-center gap-1.5 pl-6 text-xs text-[#6B6A66] dark:text-[#A5A49F]">
                        <span
                          className={
                            isReconciled
                              ? 'font-medium text-emerald-700 dark:text-emerald-400'
                              : inc.causeCategory === 'missing_logs'
                              ? 'font-medium text-amber-700 dark:text-amber-400'
                              : 'font-medium text-red-700 dark:text-red-400'
                          }
                        >
                          {isReconciled ? 'Reconciled' : inc.causeLabel}
                        </span>
                        <span aria-hidden="true">&middot;</span>
                        <span className="font-mono tabular-nums">
                          {inc.occurrences} consecutive {inc.occurrences === 1 ? 'run' : 'runs'} consolidated
                        </span>
                        <span aria-hidden="true">&middot;</span>
                        <span className="font-mono tabular-nums">
                          Last seen {inc.lastSeenAt.slice(0, 10)}
                        </span>
                        {inc.lastSuccessAt && (
                          <>
                            <span aria-hidden="true">&middot;</span>
                            <span className="font-mono tabular-nums">
                              Last green {inc.lastSuccessAt.slice(0, 10)}
                            </span>
                          </>
                        )}
                      </div>
                    </div>

                    <div className="flex shrink-0 items-center gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          const matchingWf = data.catalogue.find(
                            (c) =>
                              c.repoFullName === inc.repoFullName &&
                              c.workflowPath === inc.workflowPath
                          );
                          if (matchingWf) setSelectedWorkflowId(matchingWf.id);
                          setSubView('runners');
                        }}
                        className="h-7 rounded-md border border-black/[0.12] px-2.5 text-xs font-medium whitespace-nowrap text-[#37352F] hover:bg-black/[0.04] dark:border-white/[0.14] dark:text-[#E6E5E1] dark:hover:bg-white/[0.06]"
                      >
                        Plan Mini-PC Pilot
                      </button>
                      {inc.evidenceLinks[0]?.htmlUrl && (
                        <a
                          href={inc.evidenceLinks[inc.evidenceLinks.length - 1].htmlUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex h-7 items-center gap-1 rounded-md border border-black/[0.12] px-2.5 text-xs font-medium whitespace-nowrap text-[#37352F] hover:bg-black/[0.04] dark:border-white/[0.14] dark:text-[#E6E5E1] dark:hover:bg-white/[0.06]"
                        >
                          GitHub
                          <ExternalLink className="h-3 w-3" />
                        </a>
                      )}
                    </div>
                  </div>

                  {expanded && (
                    <div className="mt-4 grid gap-x-8 gap-y-3 border-t border-black/[0.06] pt-4 pl-6 text-xs sm:grid-cols-2 dark:border-white/[0.08]">
                      <div>
                        <div className="font-semibold text-[#1F1E1C] dark:text-[#F3F2EE]">
                          1. What is this task &amp; why does it exist?
                        </div>
                        <p className="mt-0.5 leading-relaxed text-[#5C5B57] dark:text-[#B8B7B2]">
                          {inc.questions.whatIsThisTask} &mdash; {inc.questions.whyDoesItExist}
                        </p>
                      </div>

                      <div>
                        <div className="font-semibold text-[#1F1E1C] dark:text-[#F3F2EE]">
                          2. Does the software itself stop working?
                        </div>
                        <p className="mt-0.5 leading-relaxed text-[#5C5B57] dark:text-[#B8B7B2]">
                          {inc.questions.doesSoftwareStopWorking}
                        </p>
                      </div>

                      <div>
                        <div className="font-semibold text-[#1F1E1C] dark:text-[#F3F2EE]">
                          3. What actually failed?
                        </div>
                        <p className="mt-0.5 leading-relaxed text-[#5C5B57] dark:text-[#B8B7B2]">
                          {inc.questions.whatFailed}
                        </p>
                      </div>

                      <div>
                        <div className="font-semibold text-[#1F1E1C] dark:text-[#F3F2EE]">
                          4. What is affected &amp; is it costing money?
                        </div>
                        <p className="mt-0.5 leading-relaxed text-[#5C5B57] dark:text-[#B8B7B2]">
                          {inc.questions.whatIsAffected} &middot; {inc.questions.isItCostingMoney}
                        </p>
                      </div>

                      <div className="sm:col-span-2">
                        <div className="font-semibold text-[#1F1E1C] dark:text-[#F3F2EE]">
                          5. Recommended next step
                        </div>
                        <p className="mt-0.5 leading-relaxed text-[#37352F] dark:text-[#DFDDD8]">
                          {inc.questions.whatCanBeDoneAndByWhom}
                        </p>
                        <div className="mt-2 font-mono text-[11px] tabular-nums text-[#787774] dark:text-[#9B9A97]">
                          Traceable runs (#{inc.evidenceLinks[0]?.runNumber} &ndash; #
                          {inc.evidenceLinks[inc.evidenceLinks.length - 1]?.runNumber}) &middot; Latest commit{' '}
                          {inc.latestHeadSha}
                        </div>
                      </div>
                    </div>
                  )}
                </div>
              );
            })
          )}
        </section>
      )}

      {/* SUBVIEW 2: Phase 1 Account-Wide Workflow Catalogue & Cost Report */}
      {subView === 'catalogue' && (
        <div className="space-y-6">
          {/* Workflow Catalogue Table */}
          <section className="overflow-hidden rounded-lg border border-black/[0.08] bg-white dark:border-white/[0.09] dark:bg-[#202020]">
            <div className="border-b border-black/[0.07] px-5 py-3.5 dark:border-white/[0.08]">
              <h3 className="text-sm font-semibold text-[#1F1E1C] dark:text-white">
                Repository Workflow Catalogue
              </h3>
              <p className="mt-0.5 text-xs text-[#787774] dark:text-[#9B9A97]">
                Plain-language purpose, criticality, billing classification, and recommended runner destination. Unverified descriptions are explicitly marked inferred.
              </p>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full border-collapse text-left text-xs">
                <thead>
                  <tr className="border-b border-black/[0.07] bg-[#FBFBFA] text-[#6B6A66] dark:border-white/[0.08] dark:bg-[#242423] dark:text-[#A5A49F]">
                    <th className="px-4 py-2.5 font-medium">Repository &amp; Workflow</th>
                    <th className="px-4 py-2.5 font-medium">Plain-Language Purpose</th>
                    <th className="px-4 py-2.5 font-medium">Triggers &amp; Criticality</th>
                    <th className="px-4 py-2.5 font-medium">Billing Tier</th>
                    <th className="px-4 py-2.5 font-medium text-right">Displayed Gross</th>
                    <th className="px-4 py-2.5 font-medium">Recommended Destination</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-black/[0.06] dark:divide-white/[0.07]">
                  {filteredCatalogue.map((wf) => (
                    <tr
                      key={wf.id}
                      className="hover:bg-black/[0.02] dark:hover:bg-white/[0.03]"
                    >
                      <td className="px-4 py-3 align-top">
                        <div className="font-semibold text-[#1F1E1C] dark:text-white">
                          {wf.repoFullName}
                        </div>
                        <div className="mt-0.5 text-[#6B6A66] dark:text-[#A5A49F]">
                          {wf.workflowName} &middot;{' '}
                          <span className="font-mono text-[11px]">{wf.repoVisibility}</span>
                        </div>
                      </td>
                      <td className="max-w-xs px-4 py-3 align-top leading-relaxed text-[#37352F] dark:text-[#DFDDD8]">
                        {wf.plainPurpose}
                      </td>
                      <td className="px-4 py-3 align-top text-[#5C5B57] dark:text-[#B8B7B2]">
                        <div>{wf.triggers.join(', ') || 'push'}</div>
                        <div className="mt-0.5 text-[11px] text-[#787774] dark:text-[#9B9A97]">
                          Criticality: {wf.criticality}
                        </div>
                      </td>
                      <td className="px-4 py-3 align-top text-[#5C5B57] dark:text-[#B8B7B2]">
                        {wf.billingTier === 'free_public'
                          ? 'Free public hosted'
                          : wf.billingTier === 'self_hosted'
                          ? 'Self-hosted ($0/min)'
                          : wf.billingTier === 'external_api'
                          ? 'Private + external API'
                          : 'Metered private'}
                      </td>
                      <td className="px-4 py-3 text-right align-top font-mono tabular-nums text-[#1F1E1C] dark:text-white">
                        {wf.displayedGrossUsd !== null ? `$${wf.displayedGrossUsd.toFixed(2)}` : 'Unknown'}
                      </td>
                      <td className="px-4 py-3 align-top">
                        <div className="text-[#37352F] dark:text-[#E6E5E1]">{wf.proposedTarget}</div>
                        {wf.repoVisibility === 'private' && (
                          <button
                            type="button"
                            onClick={() => {
                              setSelectedWorkflowId(wf.id);
                              setSubView('runners');
                            }}
                            className="mt-1 text-[11px] font-medium text-[#2383E2] hover:underline whitespace-nowrap"
                          >
                            Configure pilot &rarr;
                          </button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>

          {/* Honest Cost & Billing Guard */}
          <section className="rounded-lg border border-black/[0.08] bg-white p-5 dark:border-white/[0.09] dark:bg-[#202020]">
            <div className="flex flex-wrap items-start justify-between gap-4">
              <div>
                <h3 className="text-sm font-semibold text-[#1F1E1C] dark:text-white">
                  Billing Statement &amp; Zero-Extra-Spend Guard
                </h3>
                <p className="mt-0.5 max-w-2xl text-xs leading-relaxed text-[#787774] dark:text-[#9B9A97]">
                  {data.costReport.disclaimer}
                </p>
              </div>

              <label className="flex cursor-pointer items-center gap-2 text-xs font-medium text-[#37352F] dark:text-[#E6E5E1]">
                <input
                  type="checkbox"
                  checked={data.costReport.statement.zeroExtraHostedSpend}
                  onChange={(e) => void handleToggleZeroSpendPolicy(e.target.checked)}
                  className="h-4 w-4 rounded"
                />
                <span className="whitespace-nowrap">Enforce Zero Extra Hosted Spend ($0 cap)</span>
              </label>
            </div>

            <div className="mt-4 grid grid-cols-2 gap-4 border-t border-black/[0.06] pt-4 sm:grid-cols-4 dark:border-white/[0.08]">
              <div>
                <div className="text-xs text-[#787774] dark:text-[#9B9A97]">Statement Gross</div>
                <div className="mt-0.5 font-mono text-base font-semibold tabular-nums text-[#1F1E1C] dark:text-white">
                  ${data.costReport.statement.confirmedGrossUsd.toFixed(2)}
                </div>
                <div className="text-[11px] text-[#787774]">Before free/Pro discounts</div>
              </div>
              <div>
                <div className="text-xs text-[#787774] dark:text-[#9B9A97]">Included Discounts</div>
                <div className="mt-0.5 font-mono text-base font-semibold tabular-nums text-[#1F1E1C] dark:text-white">
                  -${data.costReport.statement.confirmedDiscountsUsd.toFixed(2)}
                </div>
                <div className="text-[11px] text-[#787774]">Public free + $18 Pro credit</div>
              </div>
              <div>
                <div className="text-xs text-[#787774] dark:text-[#9B9A97]">Confirmed Extra Owed</div>
                <div className="mt-0.5 font-mono text-base font-semibold tabular-nums text-emerald-700 dark:text-emerald-400">
                  ${data.costReport.statement.confirmedBillableUsd.toFixed(2)}
                </div>
                <div className="text-[11px] text-[#787774]">
                  Storage {data.costReport.statement.actionsStorageUsedGb} / {data.costReport.statement.actionsStorageIncludedGb} GB
                </div>
              </div>
              <div>
                <div className="text-xs text-[#787774] dark:text-[#9B9A97]">Public Free Usage</div>
                <div className="mt-0.5 font-mono text-base font-semibold tabular-nums text-[#1F1E1C] dark:text-white">
                  ${data.costReport.publicFreeGrossUsd.toFixed(2)}
                </div>
                <div className="text-[11px] text-[#787774]">X4_Forge ($0 billed on standard)</div>
              </div>
            </div>
          </section>
        </div>
      )}

      {/* SUBVIEW 3: Phase 2 Self-Hosted Runner Registry & Mini-PC Pilot Planner */}
      {subView === 'runners' && (
        <div className="space-y-6">
          {/* Runner Host Registry */}
          <section className="rounded-lg border border-black/[0.08] bg-white dark:border-white/[0.09] dark:bg-[#202020]">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-black/[0.07] px-5 py-3.5 dark:border-white/[0.08]">
              <div>
                <h3 className="text-sm font-semibold text-[#1F1E1C] dark:text-white">
                  Owner-Controlled Runner Machines
                </h3>
                <p className="mt-0.5 text-xs text-[#787774] dark:text-[#9B9A97]">
                  Register your 3x3 Mini-PC and Ryzen Desktop. Official GitHub runners execute jobs locally and report results back to GitHub ($0/min).
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowAddRunner((v) => !v)}
                className="flex h-8 items-center gap-1.5 rounded-md border border-black/[0.12] px-3 text-xs font-medium whitespace-nowrap text-[#37352F] hover:bg-black/[0.04] dark:border-white/[0.14] dark:text-[#E6E5E1] dark:hover:bg-white/[0.06]"
              >
                <Plus className="h-3.5 w-3.5" />
                {showAddRunner ? 'Close Form' : 'Add Runner Machine'}
              </button>
            </div>

            {showAddRunner && (
              <form
                onSubmit={handleCreateRunner}
                className="grid gap-3 border-b border-black/[0.07] bg-[#FBFBFA] p-5 sm:grid-cols-3 dark:border-white/[0.08] dark:bg-[#242423]"
              >
                <div>
                  <label className="block text-xs font-medium text-[#37352F] dark:text-[#E6E5E1]">
                    Machine Name
                  </label>
                  <input
                    type="text"
                    value={runnerName}
                    onChange={(e) => setRunnerName(e.target.value)}
                    placeholder="e.g. College 3x3 Mini-PC"
                    className="mt-1 h-8 w-full rounded-md border border-black/[0.12] bg-white px-2.5 text-xs dark:border-white/[0.14] dark:bg-[#191919] dark:text-white"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#37352F] dark:text-[#E6E5E1]">
                    Host Type &amp; OS
                  </label>
                  <div className="mt-1 flex gap-2">
                    <select
                      aria-label="Runner host kind"
                      value={runnerHostKind}
                      onChange={(e) => setRunnerHostKind(e.target.value as RunnerHostProfile['hostKind'])}
                      className="h-8 flex-1 rounded-md border border-black/[0.12] bg-white px-2 text-xs dark:border-white/[0.14] dark:bg-[#191919] dark:text-white"
                    >
                      <option value="mini_pc">3x3 Mini-PC</option>
                      <option value="desktop">Desktop Workstation</option>
                      <option value="hetzner_vps">Hetzner VPS</option>
                      <option value="other">Other Host</option>
                    </select>
                    <select
                      aria-label="Runner operating system"
                      value={runnerOs}
                      onChange={(e) => setRunnerOs(e.target.value as RunnerHostProfile['os'])}
                      className="h-8 w-28 rounded-md border border-black/[0.12] bg-white px-2 text-xs dark:border-white/[0.14] dark:bg-[#191919] dark:text-white"
                    >
                      <option value="linux">Linux</option>
                      <option value="windows">Windows</option>
                      <option value="macos">macOS</option>
                    </select>
                  </div>
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#37352F] dark:text-[#E6E5E1]">
                    RAM (GB) &amp; CPU Cores
                  </label>
                  <div className="mt-1 flex items-center gap-2">
                    <input
                      aria-label="Runner RAM in GB"
                      type="number"
                      min={1}
                      max={512}
                      value={runnerRamGb}
                      onChange={(e) => setRunnerRamGb(Number(e.target.value) || 8)}
                      className="h-8 w-20 rounded-md border border-black/[0.12] bg-white px-2 font-mono text-xs tabular-nums dark:border-white/[0.14] dark:bg-[#191919] dark:text-white"
                    />
                    <input
                      aria-label="Runner CPU cores"
                      type="number"
                      min={1}
                      max={128}
                      value={runnerCpuCores}
                      onChange={(e) => setRunnerCpuCores(Number(e.target.value) || 4)}
                      className="h-8 w-20 rounded-md border border-black/[0.12] bg-white px-2 font-mono text-xs tabular-nums dark:border-white/[0.14] dark:bg-[#191919] dark:text-white"
                    />
                    <label className="flex items-center gap-1 text-xs text-[#5C5B57] dark:text-[#B8B7B2]">
                      <input
                        type="checkbox"
                        checked={runnerHasGpu}
                        onChange={(e) => setRunnerHasGpu(e.target.checked)}
                      />
                      GPU
                    </label>
                  </div>
                </div>
                <div className="sm:col-span-2">
                  <input
                    type="text"
                    value={runnerNotes}
                    onChange={(e) => setRunnerNotes(e.target.value)}
                    placeholder="Optional hardware or isolation notes..."
                    className="h-8 w-full rounded-md border border-black/[0.12] bg-white px-2.5 text-xs dark:border-white/[0.14] dark:bg-[#191919] dark:text-white"
                  />
                </div>
                <div className="flex justify-end">
                  <button
                    type="submit"
                    className="h-8 rounded-md bg-[#2383E2] px-4 text-xs font-medium whitespace-nowrap text-white hover:bg-[#1A73CC]"
                  >
                    Save Machine
                  </button>
                </div>
              </form>
            )}

            <div className="divide-y divide-black/[0.06] dark:divide-white/[0.07]">
              {data.runners.map((runner) => (
                <div
                  key={runner.id}
                  className="flex flex-wrap items-center justify-between gap-4 px-5 py-3.5"
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2 text-sm font-semibold text-[#1F1E1C] dark:text-white">
                      {runner.hostKind === 'mini_pc' ? (
                        <Cpu className="h-4 w-4 shrink-0 text-[#6B6A66]" />
                      ) : (
                        <Server className="h-4 w-4 shrink-0 text-[#6B6A66]" />
                      )}
                      <span>{runner.name}</span>
                    </div>
                    <div className="mt-0.5 flex flex-wrap items-center gap-1.5 font-mono text-xs tabular-nums text-[#6B6A66] dark:text-[#A5A49F]">
                      <span
                        className={
                          runner.status === 'online'
                            ? 'font-sans font-medium text-emerald-700 dark:text-emerald-400'
                            : runner.status === 'paused'
                            ? 'font-sans font-medium text-amber-700 dark:text-amber-400'
                            : 'font-sans font-medium text-[#787774]'
                        }
                      >
                        {runner.status}
                      </span>
                      <span aria-hidden="true">&middot;</span>
                      <span>
                        {runner.os}/{runner.arch}
                      </span>
                      <span aria-hidden="true">&middot;</span>
                      <span>{runner.ramGb} GB RAM</span>
                      <span aria-hidden="true">&middot;</span>
                      <span>{runner.cpuCores} cores</span>
                      {runner.hasGpu && (
                        <>
                          <span aria-hidden="true">&middot;</span>
                          <span>GPU enabled</span>
                        </>
                      )}
                      <span aria-hidden="true">&middot;</span>
                      <span>Max {runner.maxConcurrentJobs} job</span>
                    </div>
                    {runner.notes && (
                      <p className="mt-1 text-xs text-[#787774] dark:text-[#9B9A97]">{runner.notes}</p>
                    )}
                  </div>

                  <div className="flex shrink-0 items-center gap-2">
                    <select
                      aria-label={`Set status for ${runner.name}`}
                      value={runner.status}
                      onChange={(e) =>
                        void handleRunnerStatusChange(
                          runner,
                          e.target.value as RunnerHostProfile['status']
                        )
                      }
                      className="h-7 rounded-md border border-black/[0.12] bg-white px-2 text-xs text-[#37352F] dark:border-white/[0.14] dark:bg-[#191919] dark:text-[#E6E5E1]"
                    >
                      <option value="online">Online</option>
                      <option value="offline">Offline (Sleeping)</option>
                      <option value="paused">Paused (Drain)</option>
                      <option value="busy">Busy</option>
                    </select>
                    <button
                      type="button"
                      onClick={() => setSelectedRunnerId(runner.id)}
                      className={`h-7 rounded-md border px-2.5 text-xs font-medium whitespace-nowrap ${
                        selectedRunnerId === runner.id
                          ? 'border-[#2383E2] bg-[#2383E2]/10 text-[#2383E2]'
                          : 'border-black/[0.12] text-[#37352F] hover:bg-black/[0.04] dark:border-white/[0.14] dark:text-[#E6E5E1]'
                      }`}
                    >
                      {selectedRunnerId === runner.id ? 'Selected for Pilot' : 'Select'}
                    </button>
                    <button
                      type="button"
                      aria-label={`Delete runner ${runner.name}`}
                      onClick={() => void handleDeleteRunner(runner)}
                      className="flex h-7 w-7 items-center justify-center rounded-md border border-black/[0.1] text-[#787774] hover:text-red-600 dark:border-white/[0.12]"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </section>

          {/* Phase 2 Dry-Run Routing & Setup Generator */}
          <section className="rounded-lg border border-black/[0.08] bg-white p-5 dark:border-white/[0.09] dark:bg-[#202020]">
            <h3 className="text-sm font-semibold text-[#1F1E1C] dark:text-white">
              Phase 2 Isolated Runner Dry-Run Planner &amp; Setup Script
            </h3>
            <p className="mt-0.5 text-xs text-[#787774] dark:text-[#9B9A97]">
              Checks public/fork PR isolation, OS/GPU compatibility, and 4 GB Hetzner RAM safety before generating your Mini-PC service setup and reviewable YAML patch.
            </p>

            <div className="mt-4 grid gap-3 sm:grid-cols-2">
              <div>
                <label
                  htmlFor="pilot-workflow-select"
                  className="block text-xs font-medium text-[#37352F] dark:text-[#E6E5E1]"
                >
                  1. Choose Repository Workflow
                </label>
                <select
                  id="pilot-workflow-select"
                  value={selectedWorkflowId}
                  onChange={(e) => setSelectedWorkflowId(e.target.value)}
                  className="mt-1 h-9 w-full rounded-md border border-black/[0.12] bg-white px-2.5 text-xs text-[#37352F] dark:border-white/[0.14] dark:bg-[#191919] dark:text-[#E6E5E1]"
                >
                  {data.catalogue.map((wf) => (
                    <option key={wf.id} value={wf.id}>
                      {wf.repoFullName} &mdash; {wf.workflowName} ({wf.repoVisibility})
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label
                  htmlFor="pilot-runner-select"
                  className="block text-xs font-medium text-[#37352F] dark:text-[#E6E5E1]"
                >
                  2. Choose Target Runner Machine
                </label>
                <select
                  id="pilot-runner-select"
                  value={selectedRunnerId}
                  onChange={(e) => setSelectedRunnerId(e.target.value)}
                  className="mt-1 h-9 w-full rounded-md border border-black/[0.12] bg-white px-2.5 text-xs text-[#37352F] dark:border-white/[0.14] dark:bg-[#191919] dark:text-[#E6E5E1]"
                >
                  {data.runners.map((r) => (
                    <option key={r.id} value={r.id}>
                      {r.name} ({r.os}/{r.arch} &middot; {r.ramGb} GB &middot; {r.status})
                    </option>
                  ))}
                </select>
              </div>
            </div>

            {pilotEval && !planningPilot && (
              <div className="mt-5 space-y-4 border-t border-black/[0.07] pt-4 dark:border-white/[0.08]">
                {!pilotEval.plan.compatible ? (
                  <div
                    role="alert"
                    className="rounded-lg border border-red-500/35 bg-red-50/70 p-4 text-xs text-red-950 dark:bg-red-950/25 dark:text-red-200"
                  >
                    <div className="flex items-center gap-2 font-semibold">
                      <ShieldAlert className="h-4 w-4 shrink-0 text-red-600 dark:text-red-400" />
                      <span>Routing Blocked by Safety Policy</span>
                    </div>
                    <ul className="mt-2 space-y-1 pl-6 list-disc">
                      {pilotEval.plan.blockingReasons.map((reason, idx) => (
                        <li key={idx}>{reason}</li>
                      ))}
                    </ul>
                  </div>
                ) : (
                  <div className="rounded-lg border border-emerald-500/35 bg-emerald-50/60 p-4 text-xs text-emerald-950 dark:bg-emerald-950/25 dark:text-emerald-200">
                    <div className="flex items-center gap-2 font-semibold">
                      {pilotEval.plan.status === 'queued_runner_offline' ? (
                        <AlertTriangle className="h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400" />
                      ) : (
                        <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600 dark:text-emerald-400" />
                      )}
                      <span>
                        {pilotEval.plan.status === 'queued_runner_offline'
                          ? `Compatible (Currently Offline — Jobs Will Queue Safely With $0 Paid Fallback)`
                          : `Compatible & Ready for Phase 2 Pilot on ${pilotEval.runner.name}`}
                      </span>
                    </div>
                    {pilotEval.plan.warnings.length > 0 && (
                      <ul className="mt-2 space-y-1 pl-6 list-disc text-amber-900 dark:text-amber-200">
                        {pilotEval.plan.warnings.map((w, idx) => (
                          <li key={idx}>{w}</li>
                        ))}
                      </ul>
                    )}
                  </div>
                )}

                {pilotEval.plan.compatible && (
                  <div className="grid gap-4 lg:grid-cols-2">
                    <div>
                      <div className="flex items-center justify-between">
                        <span className="text-xs font-semibold text-[#1F1E1C] dark:text-white">
                          Step A: Install Official GitHub Runner on {pilotEval.runner.name}
                        </span>
                        <button
                          type="button"
                          onClick={() => copySnippet('setup', pilotEval.plan.runnerSetupScript)}
                          className="inline-flex items-center gap-1 text-xs font-medium text-[#2383E2] hover:underline"
                        >
                          {copiedKey === 'setup' ? (
                            <>
                              <Check className="h-3.5 w-3.5" />
                              Copied
                            </>
                          ) : (
                            <>
                              <Copy className="h-3.5 w-3.5" />
                              Copy Commands
                            </>
                          )}
                        </button>
                      </div>
                      <pre className="mt-1.5 overflow-x-auto rounded-lg border border-black/[0.08] bg-[#191918] p-3.5 font-mono text-[11.5px] leading-5 text-[#E8E7E3] dark:border-white/[0.1]">
                        <code>{pilotEval.plan.runnerSetupScript}</code>
                      </pre>
                    </div>

                    <div className="space-y-3">
                      <div>
                        <div className="flex items-center justify-between">
                          <span className="text-xs font-semibold text-[#1F1E1C] dark:text-white">
                            Step B: Reviewable Workflow YAML Patch
                          </span>
                          <button
                            type="button"
                            onClick={() => copySnippet('yaml', pilotEval.plan.pilotYamlSnippet)}
                            className="inline-flex items-center gap-1 text-xs font-medium text-[#2383E2] hover:underline"
                          >
                            {copiedKey === 'yaml' ? (
                              <>
                                <Check className="h-3.5 w-3.5" />
                                Copied
                              </>
                            ) : (
                              <>
                                <Copy className="h-3.5 w-3.5" />
                                Copy Patch
                              </>
                            )}
                          </button>
                        </div>
                        <pre className="mt-1.5 overflow-x-auto rounded-lg border border-black/[0.08] bg-[#191918] p-3.5 font-mono text-[11.5px] leading-5 text-[#E8E7E3] dark:border-white/[0.1]">
                          <code>{pilotEval.plan.pilotYamlSnippet}</code>
                        </pre>
                      </div>

                      <div>
                        <span className="text-xs font-semibold text-[#6B6A66] dark:text-[#A5A49F]">
                          Instant Rollback Snippet
                        </span>
                        <pre className="mt-1 overflow-x-auto rounded-lg border border-black/[0.08] bg-[#191918] p-3 font-mono text-[11px] leading-5 text-[#C8C7C2] dark:border-white/[0.1]">
                          <code>{pilotEval.plan.rollbackYamlSnippet}</code>
                        </pre>
                      </div>
                    </div>
                  </div>
                )}
              </div>
            )}
          </section>
        </div>
      )}
    </div>
  );
}
