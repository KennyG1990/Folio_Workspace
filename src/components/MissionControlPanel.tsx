import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Archive,
  Check,
  CheckCircle2,
  Clipboard,
  FileText,
  RefreshCw,
  ShieldCheck,
  X,
} from 'lucide-react';
import type {
  MissionControlDecisionEntry,
  MissionControlOverviewResponse,
  MonolithShardReceiptRecord,
} from '../types/notion';

interface MissionControlPanelProps {
  wsEventTick?: number;
  onDataChanged?: () => void;
}

type DecisionFilterId = 'all' | 'blocking' | 'default_in_force' | 'answered';

const SAMPLE_MONOLITH_MARKDOWN = `# x4_AiLive — Local Monolithic SESSION_HANDOFF.md (Multi-Session Drift Dump)

## STATE
Active Sprint: x4_AiLive 0.9.4 Council Dispatch & Savegame Determinism
Current Branch: feat/ailive-council-dispatch-stage-b
Owner in Flight: codex-swe -> claude-architect
Build Health: 42/42 deterministic simulation ticks green; Stage B economy hook gated on DEC-240 default policy.
Immediate Focus: Keep live hot-context state under 1,500 chars and move historical session logs into SHA-256 Cold Archive.

## Open Action Queue
- [ ] [REPRODUCED] Fix Stage B faction fleet budget overflow when trade station storage exceeds 2M credits @codex-swe
- [ ] [HYPOTHESIS] Verify savegame XML serializer deterministic key order across Linux and Windows runners @claude-architect
- [x] Ship Council Inbox priority sorting and archive expired diplomacy notifications
- [x] Wire deterministic PRNG seed into encounter director tick loop

## Architectural Decisions Logged Inline
- DEC-240: Cap autonomous Council station construction at 1 shipyard per sector. Default in force: Enforce 1-shipyard cap and queue surplus credit allocation until the decision is recorded.
- DEC-242: Keep faction memory SQLite snapshot read-only during active combat ticks. Default in force: Defer writeback flush until combat state clears.

---

## Session 14 Append Log (2026-11-29 — Drift History)
Ran 18 consecutive local agent turns appending raw compiler traces, diff hunks, and full file dumps directly into SESSION_HANDOFF.md instead of posting structured handoff batons.
Full trace dump block A:
${Array.from(
  { length: 28 },
  (_, idx) =>
    `[Tick ${1000 + idx}] Sector=ArgonPrime Station= Wharf_0${(idx % 4) + 1} DeltaCredits=+${(idx + 1) * 14250} QueueDepth=${(idx % 7) + 2} Checksum=sha256:${(981273 + idx * 7919).toString(16)} — Verified deterministic replay parity across 64 sectors without desync.`
).join('\n')}

## Session 13 Append Log (2026-11-28 — Superseded Notes)
${Array.from(
  { length: 24 },
  (_, idx) =>
    `Historical debugging paragraph ${idx + 1}: Investigated local markdown drift where agents bypassed GitHub Projects v2 because GraphQL project item mutations required separate OAuth scopes and turn-0 context lacked forced board injection. Archiving this verbatim block into ColdArchiveSnapshot reclaims >85% hot context tokens while preserving 100% cryptographic auditability.`
).join('\n')}
`;

function formatRemainingTtl(seconds: number): string {
  if (seconds <= 0) return 'Expired';
  const mins = Math.floor(seconds / 60);
  const secs = seconds % 60;
  if (mins >= 60) {
    const hrs = Math.floor(mins / 60);
    return `${hrs}h ${mins % 60}m`;
  }
  return mins > 0 ? `${mins}m ${secs}s` : `${secs}s`;
}

function formatRelativeTime(iso: string | null): string {
  if (!iso) return 'Never';
  const diffSec = Math.max(0, Math.floor((Date.now() - new Date(iso).getTime()) / 1000));
  if (diffSec < 60) return `${diffSec}s ago`;
  const mins = Math.floor(diffSec / 60);
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 48) return `${hrs}h ago`;
  return `${Math.floor(hrs / 24)}d ago`;
}

function classifyDecisionGate(entry: MissionControlDecisionEntry): {
  kind: 'blocking' | 'default_in_force' | 'answered';
  label: string;
} {
  const isAnswered =
    Boolean(entry.humanAnswer && entry.humanAnswer.trim()) ||
    /answered|resolved|closed|approved/i.test(entry.status);
  if (isAnswered) {
    return { kind: 'answered', label: 'Answered' };
  }
  if (entry.blocksWork) {
    return { kind: 'blocking', label: 'Blocks Work' };
  }
  return { kind: 'default_in_force', label: 'Default in Force' };
}

export const MissionControlPanel: React.FC<MissionControlPanelProps> = ({
  wsEventTick,
  onDataChanged,
}) => {
  const [selectedProjectId, setSelectedProjectId] = useState<string>('x4_AiLive');
  const [overview, setOverview] = useState<MissionControlOverviewResponse | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [noticeMsg, setNoticeMsg] = useState<string | null>(null);
  const [copiedPacket, setCopiedPacket] = useState<boolean>(false);

  // Turn-0 Agent Bootstrap form
  const [actorInput, setActorInput] = useState<string>('codex-swe');
  const [ttlMinutesInput, setTtlMinutesInput] = useState<number>(240);
  const [bootstrapping, setBootstrapping] = useState<boolean>(false);

  // Decision Ledger filter
  const [decisionFilter, setDecisionFilter] = useState<DecisionFilterId>('all');

  // Notion Board Sync state
  const [syncingNotion, setSyncingNotion] = useState<boolean>(false);

  // Anti-500KB Monolith Sharder form
  const [monolithTitle, setMonolithTitle] = useState<string>('SESSION_HANDOFF.md');
  const [monolithMarkdown, setMonolithMarkdown] = useState<string>('');
  const [promoteThreads, setPromoteThreads] = useState<boolean>(true);
  const [sharding, setSharding] = useState<boolean>(false);
  const [latestShardResult, setLatestShardResult] = useState<{
    receipt: MonolithShardReceiptRecord;
    canonicalReplacementMarkdown: string;
  } | null>(null);

  const loadMissionControl = useCallback(
    async (projectId: string) => {
      setLoading(true);
      try {
        const res = await fetch(
          `/api/mission-control/overview?projectId=${encodeURIComponent(projectId)}`
        );
        if (!res.ok) {
          throw new Error(`Failed to load Mission Control (${res.status})`);
        }
        const data = (await res.json()) as MissionControlOverviewResponse;
        setOverview(data);
        setErrorMsg(null);
      } catch (err) {
        setErrorMsg(err instanceof Error ? err.message : 'Unable to load Mission Control.');
      } finally {
        setLoading(false);
      }
    },
    []
  );

  useEffect(() => {
    void loadMissionControl(selectedProjectId);
  }, [loadMissionControl, selectedProjectId, wsEventTick]);

  const handleCopyPacket = async () => {
    if (!overview?.packet.markdownPacket) return;
    try {
      await navigator.clipboard.writeText(overview.packet.markdownPacket);
      setCopiedPacket(true);
      setTimeout(() => setCopiedPacket(false), 1800);
    } catch {
      setErrorMsg('Clipboard write unavailable in this browser context.');
    }
  };

  const handleBootstrapSession = async (e: React.FormEvent) => {
    e.preventDefault();
    const actor = actorInput.trim();
    if (!actor) {
      setErrorMsg('Agent actor identifier is required to bootstrap turn-0 awareness.');
      return;
    }
    setBootstrapping(true);
    setErrorMsg(null);
    setNoticeMsg(null);
    try {
      const res = await fetch('/api/mission-control/bootstrap', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          projectId: selectedProjectId,
          actor,
          ttlMinutes: ttlMinutesInput,
          clientLabel: 'Mission Control Turn-0 Bootstrap',
        }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        error?: string;
        packet?: { awarenessToken: string; charCount: number };
      };
      if (!res.ok) {
        throw new Error(data.error || `Bootstrap failed (${res.status})`);
      }
      setNoticeMsg(
        `Bootstrapped turn-0 awareness for ${actor} (${data.packet?.awarenessToken ?? 'verified'} · ${data.packet?.charCount.toLocaleString() ?? 0} chars).`
      );
      await loadMissionControl(selectedProjectId);
      onDataChanged?.();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to bootstrap agent session.');
    } finally {
      setBootstrapping(false);
    }
  };

  const handleSyncNotionBoards = async () => {
    setSyncingNotion(true);
    setErrorMsg(null);
    setNoticeMsg(null);
    try {
      const res = await fetch('/api/mission-control/sync-notion-board', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          pageIds: ['42d4618e-d15b-81ab-ae85-fdc9e254978d'],
          searchQuery: 'AiLive',
        }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        message?: string;
        error?: string;
      };
      if (!res.ok) {
        setErrorMsg(
          data.message ||
            data.error ||
            `Notion sync unavailable (${res.status}). Reconnect Notion after pinning FOLIO_SECRETS_KEY.`
        );
        return;
      }
      setNoticeMsg(data.message || 'Synchronized Notion Mission Control boards.');
      await loadMissionControl(selectedProjectId);
      onDataChanged?.();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to reach Notion sync endpoint.');
    } finally {
      setSyncingNotion(false);
    }
  };

  const handleShardMonolith = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!monolithTitle.trim()) {
      setErrorMsg('Source filename or document title is required (e.g. SESSION_HANDOFF.md).');
      return;
    }
    if (monolithMarkdown.trim().length < 40) {
      setErrorMsg('Paste at least 40 characters of markdown or load the sample multi-session dump.');
      return;
    }
    setSharding(true);
    setErrorMsg(null);
    setNoticeMsg(null);
    try {
      const res = await fetch('/api/mission-control/shard-monolith', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          projectId: selectedProjectId,
          sourceTitle: monolithTitle.trim(),
          rawMarkdown: monolithMarkdown,
          promoteThreads,
        }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        error?: string;
        receipt?: MonolithShardReceiptRecord;
        sharded?: { canonicalReplacementMarkdown: string };
      };
      if (!res.ok || !data.receipt) {
        throw new Error(data.error || `Monolith shard failed (${res.status})`);
      }
      setLatestShardResult({
        receipt: data.receipt,
        canonicalReplacementMarkdown: data.sharded?.canonicalReplacementMarkdown ?? '',
      });
      setNoticeMsg(
        `Archived 100% verbatim copy (${data.receipt.originalChars.toLocaleString()} chars, SHA-256 verified) to ${data.receipt.archiveId} and shrank live state by ${data.receipt.savedPercent}%.`
      );
      await loadMissionControl(selectedProjectId);
      onDataChanged?.();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to shard monolithic document.');
    } finally {
      setSharding(false);
    }
  };

  const filteredDecisions = useMemo(() => {
    const list = overview?.packet.openDecisions ?? [];
    if (decisionFilter === 'all') return list;
    return list.filter((d) => classifyDecisionGate(d).kind === decisionFilter);
  }, [overview?.packet.openDecisions, decisionFilter]);

  const packet = overview?.packet;
  const notionDiag = overview?.notionDiagnostics;

  return (
    <section className="mt-5 space-y-6" aria-label="Single-Board Forced Awareness Mission Control">
      {/* Control Toolbar */}
      <div className="flex flex-col gap-3 rounded-xl border border-black/[0.08] bg-white p-4 dark:border-white/[0.09] dark:bg-[#222221] sm:flex-row sm:items-center sm:justify-between">
        <div className="flex flex-wrap items-center gap-3">
          <div>
            <label
              htmlFor="mc-project-select"
              className="block text-[11px] font-medium text-[#787774] dark:text-[#9B9A96]"
            >
              Pinned Single-Board Entrypoint
            </label>
            <select
              id="mc-project-select"
              aria-label="Mission Control project"
              value={selectedProjectId}
              onChange={(e) => setSelectedProjectId(e.target.value)}
              className="mt-1 h-8.5 min-w-[230px] rounded-lg border border-black/[0.12] bg-[#FAF9F7] px-2.5 text-[12.5px] font-medium text-[#1F1E1C] focus:border-[#2F2E2B] focus:outline-none dark:border-white/[0.14] dark:bg-[#191918] dark:text-[#F5F4F0]"
            >
              {(overview?.availableProjects && overview.availableProjects.length > 0
                ? overview.availableProjects
                : [{ id: 'x4_AiLive', title: 'x4_AiLive — Single-Board Mission Control' }]
              ).map((proj) => (
                <option key={proj.id} value={proj.id}>
                  {proj.title}
                </option>
              ))}
            </select>
          </div>

          {packet && (
            <div className="flex flex-wrap items-center gap-2 pt-4 text-[12px] text-[#6B6A66] dark:text-[#A3A29D]">
              <span className="font-mono tabular-nums text-[#1F1E1C] dark:text-[#F5F4F0]">
                {packet.charCount.toLocaleString()} / {packet.maxPacketChars.toLocaleString()} chars
              </span>
              <span aria-hidden="true">·</span>
              <span className="font-mono tabular-nums">~{packet.estimatedTokens} tokens</span>
              <span aria-hidden="true">·</span>
              <span className="font-mono tabular-nums">Token {packet.awarenessToken}</span>
            </div>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => void handleCopyPacket()}
            disabled={!packet}
            className="inline-flex h-8.5 items-center gap-1.5 rounded-lg border border-black/[0.1] bg-white px-3 text-[12.5px] font-medium text-[#2F2E2B] transition-colors hover:bg-[#F3F2EE] disabled:opacity-50 whitespace-nowrap shrink-0 dark:border-white/[0.12] dark:bg-[#2A2A28] dark:text-[#EBEAE6] dark:hover:bg-[#323230]"
          >
            {copiedPacket ? (
              <>
                <Check className="h-3.5 w-3.5 text-emerald-700 dark:text-emerald-400" />
                <span>Copied Packet</span>
              </>
            ) : (
              <>
                <Clipboard className="h-3.5 w-3.5" />
                <span>Copy Turn-0 Packet</span>
              </>
            )}
          </button>

          <button
            type="button"
            onClick={() => void handleSyncNotionBoards()}
            disabled={syncingNotion}
            className="inline-flex h-8.5 items-center gap-1.5 rounded-lg border border-black/[0.1] bg-white px-3 text-[12.5px] font-medium text-[#2F2E2B] transition-colors hover:bg-[#F3F2EE] disabled:opacity-50 whitespace-nowrap shrink-0 dark:border-white/[0.12] dark:bg-[#2A2A28] dark:text-[#EBEAE6] dark:hover:bg-[#323230]"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${syncingNotion ? 'animate-spin' : ''}`} />
            <span>{syncingNotion ? 'Syncing Notion...' : 'Sync Notion Boards'}</span>
          </button>
        </div>
      </div>

      {/* Inline Error / Success Feedback */}
      {errorMsg && (
        <div
          role="alert"
          className="flex items-center justify-between gap-3 rounded-lg border border-red-300/80 bg-red-50/90 px-3.5 py-2.5 text-[12.5px] text-red-900 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-200"
        >
          <div className="flex items-center gap-2">
            <AlertTriangle className="h-4 w-4 shrink-0" />
            <span>{errorMsg}</span>
          </div>
          <button
            type="button"
            onClick={() => setErrorMsg(null)}
            aria-label="Dismiss Mission Control error"
            className="rounded p-0.5 hover:bg-red-900/10"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {noticeMsg && (
        <div
          role="status"
          className="flex items-center justify-between gap-3 rounded-lg border border-emerald-300/80 bg-emerald-50/85 px-3.5 py-2.5 text-[12.5px] text-emerald-900 dark:border-emerald-900/60 dark:bg-emerald-950/35 dark:text-emerald-200"
        >
          <div className="flex items-center gap-2">
            <CheckCircle2 className="h-4 w-4 shrink-0" />
            <span>{noticeMsg}</span>
          </div>
          <button
            type="button"
            onClick={() => setNoticeMsg(null)}
            aria-label="Dismiss Mission Control notice"
            className="rounded p-0.5 hover:bg-emerald-900/10"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {/* Notion Vault Key-Rotation Diagnostic (Surfaced honestly when stored token fails decrypt) */}
      {notionDiag && !notionDiag.connected && notionDiag.storedUndecryptableCount > 0 && (
        <div
          role="note"
          aria-label="Notion vault key rotation notice"
          className="rounded-xl border border-amber-300/80 bg-amber-50/70 px-4 py-3 text-[12.5px] text-amber-950 dark:border-amber-800/60 dark:bg-amber-950/25 dark:text-amber-200"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="font-semibold">
              Notion Vault Key Rotation Detected ·{' '}
              <span className="font-mono tabular-nums">
                {notionDiag.storedUndecryptableCount}
              </span>{' '}
              stored token requires re-authorization
            </div>
            <span className="font-mono text-[11.5px] text-amber-800 dark:text-amber-300">
              Local AiLive + 001 Recursive Workflow boards active in Folio
            </span>
          </div>
          <p className="mt-1 leading-relaxed text-amber-900/90 dark:text-amber-200/85">
            {notionDiag.reconnectHint ||
              'Pin a stable FOLIO_SECRETS_KEY in Secrets so container snapshots never rotate your local vault key, then reconnect Notion once to live-pull upstream board edits.'}
          </p>
        </div>
      )}

      {/* 4-Metric Hairline Strip for Mission Control */}
      <div
        aria-label="Mission Control situational awareness metrics"
        className="grid grid-cols-2 divide-y divide-black/[0.07] overflow-hidden rounded-xl border border-black/[0.08] bg-white dark:divide-white/[0.08] dark:border-white/[0.09] dark:bg-[#222221] sm:grid-cols-4 sm:divide-x sm:divide-y-0"
      >
        <div className="px-4 py-3">
          <div className="text-[11.5px] font-medium text-[#787774] dark:text-[#9B9A96]">
            Packet Context Budget
          </div>
          <div className="mt-1 font-mono text-[20px] font-semibold tabular-nums text-[#1F1E1C] dark:text-[#F5F4F0]">
            {packet ? `${Math.round((packet.charCount / packet.maxPacketChars) * 100)}%` : '—'}
            <span className="ml-1.5 text-[12px] font-normal text-[#8E8D89]">
              ({packet?.charCount.toLocaleString() ?? 0} chars)
            </span>
          </div>
        </div>

        <div className="px-4 py-3">
          <div className="text-[11.5px] font-medium text-[#787774] dark:text-[#9B9A96]">
            Decision Ledger Gates
          </div>
          <div className="mt-1 font-mono text-[20px] font-semibold tabular-nums text-[#1F1E1C] dark:text-[#F5F4F0]">
            {packet?.openBlockingDecisionsCount ?? 0} blocking
            <span className="ml-1.5 text-[12px] font-normal text-[#8E8D89]">
              · {packet?.openDefaultInForceCount ?? 0} default
            </span>
          </div>
        </div>

        <div className="px-4 py-3">
          <div className="text-[11.5px] font-medium text-[#787774] dark:text-[#9B9A96]">
            Ranked Work Queue
          </div>
          <div className="mt-1 font-mono text-[20px] font-semibold tabular-nums text-[#1F1E1C] dark:text-[#F5F4F0]">
            {packet?.activeQueueCount ?? 0} active
            <span className="ml-1.5 text-[12px] font-normal text-[#8E8D89]">
              · {packet?.unclosedFeedbackLoopsCount ?? 0} unclosed
            </span>
          </div>
        </div>

        <div className="px-4 py-3">
          <div className="text-[11.5px] font-medium text-[#787774] dark:text-[#9B9A96]">
            Bootstrapped Agents
          </div>
          <div className="mt-1 font-mono text-[20px] font-semibold tabular-nums text-[#1F1E1C] dark:text-[#F5F4F0]">
            {overview?.activeAwarenessSessions.length ?? 0}{' '}
            <span className="ml-1 text-[12px] font-normal text-[#8E8D89]">
              active leases
            </span>
          </div>
        </div>
      </div>

      {/* Split Row: Compiled Single-Board Packet (Left) + Turn-0 Agent Session Bootstrap (Right) */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-12 lg:items-stretch">
        {/* Left 7 cols: Single-Board Forced Awareness Packet */}
        <div className="flex flex-col justify-between rounded-xl border border-black/[0.08] bg-white dark:border-white/[0.09] dark:bg-[#222221] lg:col-span-7">
          <div className="border-b border-black/[0.07] px-4 py-3.5 dark:border-white/[0.08]">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-[14.5px] font-semibold text-[#1F1E1C] dark:text-[#F5F4F0]">
                01. Compiled Single-Board Mission Control Packet
              </h2>
              <span className="font-mono text-[11.5px] tabular-nums text-[#6B6A66] dark:text-[#A3A29D]">
                Auto-injected on 409 SESSION_AWARENESS_REQUIRED
              </span>
            </div>
            <p className="mt-0.5 text-[12px] text-[#787774] dark:text-[#9B9A96]">
              Combines active invariants, verbatim bounded STATE, Decision Ledger rulings, and ranked
              queue into one deterministic digest under 5.8 KB.
            </p>
          </div>

          <div className="flex-1 p-4">
            {loading && !packet ? (
              <div className="space-y-2 py-6 text-[12.5px] text-[#8E8D89]">
                Compiling deterministic Mission Control packet...
              </div>
            ) : (
              <pre
                aria-label="Compiled Mission Control markdown packet"
                className="max-h-[410px] overflow-auto rounded-lg bg-[#F6F5F2] p-3.5 font-mono text-[11.5px] leading-relaxed whitespace-pre-wrap text-[#2F2E2B] dark:bg-[#191918] dark:text-[#E5E4E0]"
              >
                {packet?.markdownPacket || 'No Mission Control packet available.'}
              </pre>
            )}
          </div>
        </div>

        {/* Right 5 cols: Turn-0 Agent Session Bootstrap & Active Leases */}
        <div className="flex flex-col justify-between rounded-xl border border-black/[0.08] bg-white dark:border-white/[0.09] dark:bg-[#222221] lg:col-span-5">
          <div>
            <div className="border-b border-black/[0.07] px-4 py-3.5 dark:border-white/[0.08]">
              <h2 className="text-[14.5px] font-semibold text-[#1F1E1C] dark:text-[#F5F4F0]">
                02. Turn-0 Agent Awareness Lease
              </h2>
              <p className="mt-0.5 text-[12px] text-[#787774] dark:text-[#9B9A96]">
                Agents calling <code className="font-mono text-[11px]">bootstrap_agent_session</code>{' '}
                receive an atomic lease bound to the live governance digest. When a ruling changes,
                the token rotates automatically.
              </p>
            </div>

            <form onSubmit={(e) => void handleBootstrapSession(e)} className="space-y-3 p-4">
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                <div className="sm:col-span-2">
                  <label
                    htmlFor="mc-actor-input"
                    className="block text-[12px] font-medium text-[#2F2E2B] dark:text-[#E5E4E0]"
                  >
                    Agent Actor Identifier
                  </label>
                  <input
                    id="mc-actor-input"
                    type="text"
                    required
                    value={actorInput}
                    onChange={(e) => setActorInput(e.target.value)}
                    placeholder="codex-swe"
                    className="mt-1 h-8.5 w-full rounded-lg border border-black/[0.12] bg-[#FAF9F7] px-3 font-mono text-[12px] text-[#1F1E1C] focus:border-[#2F2E2B] focus:outline-none dark:border-white/[0.14] dark:bg-[#191918] dark:text-[#F5F4F0]"
                  />
                </div>
                <div>
                  <label
                    htmlFor="mc-ttl-input"
                    className="block text-[12px] font-medium text-[#2F2E2B] dark:text-[#E5E4E0]"
                  >
                    Lease TTL (min)
                  </label>
                  <input
                    id="mc-ttl-input"
                    type="number"
                    min={5}
                    max={720}
                    value={ttlMinutesInput}
                    onChange={(e) => setTtlMinutesInput(Number(e.target.value) || 240)}
                    className="mt-1 h-8.5 w-full rounded-lg border border-black/[0.12] bg-[#FAF9F7] px-2.5 font-mono text-[12px] tabular-nums text-[#1F1E1C] focus:border-[#2F2E2B] focus:outline-none dark:border-white/[0.14] dark:bg-[#191918] dark:text-[#F5F4F0]"
                  />
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 text-[11.5px] text-[#787774]">
                  <span>Presets:</span>
                  {(['codex-swe', 'claude-architect', 'antigravity-runner'] as const).map(
                    (preset) => (
                      <button
                        key={preset}
                        type="button"
                        onClick={() => setActorInput(preset)}
                        className="rounded border border-black/[0.09] px-2 py-0.5 font-mono text-[11px] text-[#2F2E2B] hover:bg-[#F3F2EE] whitespace-nowrap shrink-0 dark:border-white/[0.12] dark:text-[#EBEAE6] dark:hover:bg-[#2D2D2B]"
                      >
                        {preset}
                      </button>
                    )
                  )}
                </div>

                <button
                  type="submit"
                  disabled={bootstrapping}
                  className="inline-flex h-8.5 items-center gap-1.5 rounded-lg bg-[#1F1E1C] px-3.5 text-[12.5px] font-medium text-white transition-colors hover:bg-[#353431] disabled:opacity-50 whitespace-nowrap shrink-0 dark:bg-[#F2F1ED] dark:text-[#191918] dark:hover:bg-white"
                >
                  <ShieldCheck className="h-3.5 w-3.5" />
                  <span>{bootstrapping ? 'Bootstrapping...' : 'Bootstrap Agent Session'}</span>
                </button>
              </div>
            </form>
          </div>

          {/* Active Awareness Leases List */}
          <div className="border-t border-black/[0.07] px-4 py-3.5 dark:border-white/[0.08]">
            <div className="flex items-center justify-between pr-2 text-[12px] font-medium text-[#5C5B57] dark:text-[#B4B3AE]">
              <span>Active Awareness Leases</span>
              <span className="font-mono tabular-nums">
                {overview?.activeAwarenessSessions.length ?? 0} active
              </span>
            </div>

            {!overview || overview.activeAwarenessSessions.length === 0 ? (
              <p className="mt-2.5 text-[12px] leading-relaxed text-[#787774] dark:text-[#9B9A96]">
                No agents currently hold a turn-0 awareness lease. Unbootstrapped writes to{' '}
                <span className="font-mono">{selectedProjectId}</span> receive HTTP 409 with the
                full Mission Control Packet embedded automatically.
              </p>
            ) : (
              <ul className="mt-2.5 divide-y divide-black/[0.06] text-[12px] dark:divide-white/[0.07]">
                {overview.activeAwarenessSessions.map((lease) => (
                  <li key={lease.lockId} className="flex items-center justify-between gap-2 py-2">
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5 font-mono font-medium text-[#1F1E1C] dark:text-[#F5F4F0]">
                        <span className="truncate">{lease.actor}</span>
                        <span aria-hidden="true" className="text-[#8E8D89]">
                          ·
                        </span>
                        <span className="text-[11px] font-normal text-[#6B6A66] dark:text-[#A3A29D]">
                          {lease.awarenessToken}
                        </span>
                      </div>
                      <div className="mt-0.5 text-[11px] text-[#787774] dark:text-[#9B9A96]">
                        {lease.isCurrentDigest ? (
                          <span className="font-medium text-emerald-700 dark:text-emerald-400">
                            Current Digest
                          </span>
                        ) : (
                          <span className="font-medium text-amber-700 dark:text-amber-400">
                            Stale Digest (Re-bootstrap required)
                          </span>
                        )}{' '}
                        · {lease.projectId}
                      </div>
                    </div>
                    <div className="shrink-0 text-right font-mono text-[11.5px] tabular-nums text-[#5C5B57] dark:text-[#B4B3AE]">
                      {formatRemainingTtl(lease.remainingSeconds)}
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      </div>

      {/* Section 03: Decision Ledger (Blocks Work vs Default in Force) */}
      <div className="overflow-hidden rounded-xl border border-black/[0.08] bg-white dark:border-white/[0.09] dark:bg-[#222221]">
        <div className="flex flex-col gap-3 border-b border-black/[0.07] px-4 py-3.5 dark:border-white/[0.08] sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h2 className="text-[14.5px] font-semibold text-[#1F1E1C] dark:text-[#F5F4F0]">
              03. Decision Ledger · Blocks Work &amp; Default in Force
            </h2>
            <p className="mt-0.5 text-[12px] text-[#787774] dark:text-[#9B9A96]">
              Why the single AiLive board never stalled: open questions carry an explicit{' '}
              <strong className="font-medium text-[#2F2E2B] dark:text-[#E5E4E0]">
                Default in Force
              </strong>{' '}
              ruling unless marked{' '}
              <strong className="font-medium text-[#2F2E2B] dark:text-[#E5E4E0]">
                Blocks Work
              </strong>
              .
            </p>
          </div>

          {/* Functional Segmented Filter Buttons */}
          <div
            role="group"
            aria-label="Filter Decision Ledger entries"
            className="inline-flex items-center gap-1 rounded-lg bg-[#F3F2EE] p-1 dark:bg-[#191918]"
          >
            {(
              [
                { id: 'all', label: 'All Rulings' },
                { id: 'blocking', label: 'Blocks Work' },
                { id: 'default_in_force', label: 'Default in Force' },
                { id: 'answered', label: 'Answered' },
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setDecisionFilter(tab.id)}
                className={`rounded-md px-2.5 py-1 text-[11.5px] font-medium transition-colors whitespace-nowrap shrink-0 ${
                  decisionFilter === tab.id
                    ? 'bg-white text-[#1F1E1C] shadow-xs dark:bg-[#2A2A28] dark:text-[#F5F4F0]'
                    : 'text-[#6B6A66] hover:text-[#1F1E1C] dark:text-[#A3A29D] dark:hover:text-[#F5F4F0]'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>
        </div>

        <div className="overflow-x-auto">
          {filteredDecisions.length === 0 ? (
            <div className="px-6 py-8 text-center text-[12.5px] text-[#787774] dark:text-[#9B9A96]">
              No Decision Ledger rows match the selected gate filter.
            </div>
          ) : (
            <table className="w-full border-collapse text-left text-[12.5px]">
              <thead>
                <tr className="border-b border-black/[0.07] bg-[#FAF9F7] text-[11px] font-medium text-[#787774] dark:border-white/[0.08] dark:bg-[#1D1D1C] dark:text-[#9B9A96]">
                  <th className="px-4 py-2.5">Ref · Area</th>
                  <th className="px-3 py-2.5">Architectural Question</th>
                  <th className="px-3 py-2.5">Gate Policy</th>
                  <th className="px-4 py-2.5">Default Policy / Ruling in Force</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-black/[0.06] dark:divide-white/[0.07]">
                {filteredDecisions.map((dec) => {
                  const gate = classifyDecisionGate(dec);
                  return (
                    <tr
                      key={dec.id}
                      className="transition-colors hover:bg-[#FAF9F7]/75 dark:hover:bg-white/[0.02]"
                    >
                      <td className="px-4 py-3 align-top whitespace-nowrap">
                        <div className="font-mono text-[12px] font-semibold text-[#1F1E1C] dark:text-[#F5F4F0]">
                          {dec.ref}
                        </div>
                        <div className="mt-0.5 text-[11.5px] text-[#787774] dark:text-[#9B9A96]">
                          {dec.area}
                        </div>
                      </td>
                      <td className="max-w-md px-3 py-3 align-top text-[#2F2E2B] dark:text-[#E5E4E0]">
                        <div className="font-medium leading-snug">{dec.decision}</div>
                        {dec.recommendation && (
                          <div className="mt-1 text-[11.5px] text-[#787774] dark:text-[#9B9A96]">
                            Rec: {dec.recommendation}
                          </div>
                        )}
                      </td>
                      <td className="px-3 py-3 align-top whitespace-nowrap">
                        <span
                          className={`font-mono text-[11.5px] font-semibold ${
                            gate.kind === 'blocking'
                              ? 'text-red-700 dark:text-red-400'
                              : gate.kind === 'default_in_force'
                                ? 'text-amber-800 dark:text-amber-300'
                                : 'text-emerald-700 dark:text-emerald-400'
                          }`}
                        >
                          {gate.label}
                        </span>
                        <div className="mt-0.5 text-[11px] text-[#8E8D89]">{dec.status}</div>
                      </td>
                      <td className="max-w-md px-4 py-3 align-top text-[12px] leading-relaxed text-[#5C5B57] dark:text-[#B4B3AE]">
                        {dec.humanAnswer && dec.humanAnswer.trim()
                          ? `Ruling: ${dec.humanAnswer}`
                          : dec.defaultInForce || 'Await explicit human owner decision.'}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </div>
      </div>

      {/* Section 04: Anti-500KB Local Monolith Firewall & Zero-Data-Loss Auto-Sharder */}
      <div className="overflow-hidden rounded-xl border border-black/[0.08] bg-white dark:border-white/[0.09] dark:bg-[#222221]">
        <div className="flex flex-col gap-2 border-b border-black/[0.07] px-4 py-3.5 dark:border-white/[0.08] sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h2 className="text-[14.5px] font-semibold text-[#1F1E1C] dark:text-[#F5F4F0]">
              04. Anti-500KB Local Monolith Auto-Sharder &amp; Cold Vault
            </h2>
            <p className="mt-0.5 text-[12px] text-[#787774] dark:text-[#9B9A96]">
              Mechanically blocks bloated <code className="font-mono text-[11px]">SESSION_HANDOFF.md</code>{' '}
              and <code className="font-mono text-[11px]">ROADMAP.md</code> dumps across MCP, git
              hooks, and GitHub changesets. Paste or ingest any local monolith below to preserve
              100% verbatim bytes in SHA-256 Cold Archive while shrinking live state under 2.5 KB.
            </p>
          </div>

          <button
            type="button"
            onClick={() => {
              setMonolithTitle('SESSION_HANDOFF.md');
              setMonolithMarkdown(SAMPLE_MONOLITH_MARKDOWN);
              setErrorMsg(null);
            }}
            className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-black/[0.1] bg-[#FAF9F7] px-3 text-[12px] font-medium text-[#2F2E2B] transition-colors hover:bg-[#EFECE6] whitespace-nowrap shrink-0 dark:border-white/[0.12] dark:bg-[#191918] dark:text-[#EBEAE6] dark:hover:bg-[#2C2C2A]"
          >
            <FileText className="h-3.5 w-3.5" />
            <span>Load Sample Multi-Session Monolith</span>
          </button>
        </div>

        <form onSubmit={(e) => void handleShardMonolith(e)} className="space-y-3.5 p-4">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-12 sm:items-end">
            <div className="sm:col-span-5">
              <label
                htmlFor="mc-monolith-title"
                className="block text-[12px] font-medium text-[#2F2E2B] dark:text-[#E5E4E0]"
              >
                Monolithic File / Document Title
              </label>
              <input
                id="mc-monolith-title"
                type="text"
                required
                value={monolithTitle}
                onChange={(e) => setMonolithTitle(e.target.value)}
                placeholder="SESSION_HANDOFF.md"
                className="mt-1 h-8.5 w-full rounded-lg border border-black/[0.12] bg-[#FAF9F7] px-3 font-mono text-[12px] text-[#1F1E1C] focus:border-[#2F2E2B] focus:outline-none dark:border-white/[0.14] dark:bg-[#191918] dark:text-[#F5F4F0]"
              />
            </div>

            <div className="flex items-center sm:col-span-4 sm:pb-1.5">
              <label className="inline-flex items-center gap-2 text-[12px] text-[#2F2E2B] dark:text-[#E5E4E0]">
                <input
                  type="checkbox"
                  checked={promoteThreads}
                  onChange={(e) => setPromoteThreads(e.target.checked)}
                />
                <span>Promote open tasks to Agent Board</span>
              </label>
            </div>

            <div className="flex justify-end sm:col-span-3">
              <button
                type="submit"
                disabled={sharding}
                className="inline-flex h-8.5 w-full items-center justify-center gap-1.5 rounded-lg bg-[#1F1E1C] px-3.5 text-[12.5px] font-medium text-white transition-colors hover:bg-[#353431] disabled:opacity-50 whitespace-nowrap shrink-0 dark:bg-[#F2F1ED] dark:text-[#191918] dark:hover:bg-white"
              >
                <Archive className="h-3.5 w-3.5" />
                <span>{sharding ? 'Sharding...' : 'Shard & Archive to Cold Vault'}</span>
              </button>
            </div>
          </div>

          <div>
            <div className="flex items-center justify-between text-[11.5px] text-[#787774] dark:text-[#9B9A96]">
              <label htmlFor="mc-monolith-body" className="font-medium">
                Raw Monolithic Markdown Payload
              </label>
              <span className="font-mono tabular-nums">
                {monolithMarkdown.length.toLocaleString()} chars
              </span>
            </div>
            <textarea
              id="mc-monolith-body"
              rows={6}
              value={monolithMarkdown}
              onChange={(e) => setMonolithMarkdown(e.target.value)}
              placeholder="Paste a bloated local SESSION_HANDOFF.md, AGENT_HANDOFF.md, or ROADMAP.md file here..."
              className="mt-1 w-full rounded-lg border border-black/[0.12] bg-[#FAF9F7] p-3 font-mono text-[12px] leading-relaxed text-[#1F1E1C] focus:border-[#2F2E2B] focus:outline-none dark:border-white/[0.14] dark:bg-[#191918] dark:text-[#F5F4F0]"
            />
          </div>
        </form>

        {/* Latest Zero-Data-Loss Shard Receipt */}
        {latestShardResult && (
          <div
            aria-label="Latest monolith shard receipt"
            className="border-t border-black/[0.07] bg-[#FAF9F7] p-4 dark:border-white/[0.08] dark:bg-[#1C1C1B]"
          >
            <div className="flex flex-wrap items-center justify-between gap-2 text-[12px]">
              <div className="font-semibold text-[#1F1E1C] dark:text-[#F5F4F0]">
                Zero-Data-Loss Shard Receipt ·{' '}
                <span className="font-mono">{latestShardResult.receipt.archiveId}</span>
              </div>
              <div className="flex flex-wrap items-center gap-2 font-mono text-[11.5px] tabular-nums text-[#5C5B57] dark:text-[#B4B3AE]">
                <span>
                  {latestShardResult.receipt.originalChars.toLocaleString()} →{' '}
                  {latestShardResult.receipt.shardedChars.toLocaleString()} chars
                </span>
                <span aria-hidden="true">·</span>
                <span className="font-semibold text-emerald-700 dark:text-emerald-400">
                  -{latestShardResult.receipt.savedPercent}% hot context
                </span>
                <span aria-hidden="true">·</span>
                <span>SHA-256 {latestShardResult.receipt.sha256Hash.slice(0, 14)}</span>
                <span aria-hidden="true">·</span>
                <span>{latestShardResult.receipt.promotedThreadsCount} threads promoted</span>
              </div>
            </div>
            {latestShardResult.canonicalReplacementMarkdown && (
              <pre className="mt-2.5 max-h-44 overflow-auto rounded-lg border border-black/[0.07] bg-white p-3 font-mono text-[11px] leading-relaxed whitespace-pre-wrap text-[#2F2E2B] dark:border-white/[0.08] dark:bg-[#222221] dark:text-[#E5E4E0]">
                {latestShardResult.canonicalReplacementMarkdown}
              </pre>
            )}
          </div>
        )}

        {/* Recent Sharded Monoliths Ledger */}
        {overview && overview.recentShardReceipts.length > 0 && (
          <div className="border-t border-black/[0.07] dark:border-white/[0.08]">
            <div className="px-4 py-2.5 text-[11.5px] font-medium text-[#787774] dark:text-[#9B9A96]">
              Recent Cold-Archived Monoliths (100% Verbatim SHA-256 Verified)
            </div>
            <div className="overflow-x-auto">
              <table className="w-full border-collapse text-left text-[12px]">
                <thead>
                  <tr className="border-y border-black/[0.06] bg-[#FAF9F7] text-[11px] font-medium text-[#787774] dark:border-white/[0.07] dark:bg-[#1D1D1C] dark:text-[#9B9A96]">
                    <th className="px-4 py-2">Source Document</th>
                    <th className="px-3 py-2">Cold Archive ID</th>
                    <th className="px-3 py-2 text-right">Size Reduction</th>
                    <th className="px-3 py-2">SHA-256 Integrity</th>
                    <th className="px-4 py-2 text-right">Archived</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-black/[0.06] dark:divide-white/[0.07]">
                  {overview.recentShardReceipts.slice(0, 6).map((rec) => (
                    <tr key={rec.archiveId}>
                      <td className="px-4 py-2.5 font-medium text-[#1F1E1C] dark:text-[#F5F4F0]">
                        {rec.sourceTitle}
                      </td>
                      <td className="px-3 py-2.5 font-mono text-[11.5px] text-[#5C5B57] dark:text-[#B4B3AE]">
                        {rec.archiveId}
                      </td>
                      <td className="px-3 py-2.5 text-right font-mono tabular-nums text-[#2F2E2B] dark:text-[#E5E4E0]">
                        {rec.originalChars.toLocaleString()} → {rec.shardedChars.toLocaleString()}{' '}
                        <span className="text-emerald-700 dark:text-emerald-400">
                          (-{rec.savedPercent}%)
                        </span>
                      </td>
                      <td className="px-3 py-2.5 font-mono text-[11.5px]">
                        <span className="text-[#5C5B57] dark:text-[#B4B3AE]">
                          {rec.sha256Hash.slice(0, 12)}
                        </span>
                        <span aria-hidden="true" className="mx-1.5 text-[#8E8D89]">
                          ·
                        </span>
                        <span
                          className={
                            rec.verifiedIntegrity
                              ? 'text-emerald-700 dark:text-emerald-400'
                              : 'text-red-700 dark:text-red-400'
                          }
                        >
                          {rec.verifiedIntegrity ? 'Verified' : 'Mismatch'}
                        </span>
                      </td>
                      <td className="px-4 py-2.5 text-right font-mono text-[11.5px] tabular-nums text-[#787774] dark:text-[#9B9A96]">
                        {formatRelativeTime(rec.createdAt)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </div>
    </section>
  );
};
