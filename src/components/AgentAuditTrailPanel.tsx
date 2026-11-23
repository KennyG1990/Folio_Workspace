import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Copy,
  Download,
  FlaskConical,
  Lock,
  RefreshCw,
  Search,
  ShieldCheck,
  ShieldAlert,
  Terminal,
} from 'lucide-react';
import type {
  AgentAuditTrailRecord,
  AuditChainVerificationResult,
} from '../types/notion';

interface AuditStats {
  total: number;
  productionCount: number;
  sandboxCount: number;
  errorCount: number;
  flaggedCount: number;
  avgDurationMs: number;
}

export function AgentAuditTrailPanel() {
  const [entries, setEntries] = useState<AgentAuditTrailRecord[]>([]);
  const [stats, setStats] = useState<AuditStats>({
    total: 0,
    productionCount: 0,
    sandboxCount: 0,
    errorCount: 0,
    flaggedCount: 0,
    avgDurationMs: 0,
  });
  const [loading, setLoading] = useState(true);
  const [envFilter, setEnvFilter] = useState<'all' | 'production' | 'sandbox'>('all');
  const [protocolFilter, setProtocolFilter] = useState<'all' | 'MCP' | 'REST' | 'EXTERNAL_DB'>('all');
  const [statusFilter, setStatusFilter] = useState<'all' | 'ok' | 'error'>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [verification, setVerification] = useState<AuditChainVerificationResult | null>(null);
  const [verifying, setVerifying] = useState(false);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  const loadTrail = useCallback(async () => {
    setLoading(true);
    try {
      const params = new URLSearchParams();
      params.set('limit', '150');
      if (envFilter !== 'all') params.set('environment', envFilter);
      if (protocolFilter !== 'all') params.set('protocol', protocolFilter);
      if (statusFilter !== 'all') params.set('status', statusFilter);
      if (searchQuery.trim()) params.set('q', searchQuery.trim());

      const res = await fetch(`/api/audit/trail?${params.toString()}`);
      if (res.ok) {
        const data = await res.json();
        setEntries(data.entries || []);
        if (data.stats) setStats(data.stats);
        setExpandedId((prev) => prev || (data.entries?.[0]?.id ?? null));
      }
    } finally {
      setLoading(false);
    }
  }, [envFilter, protocolFilter, statusFilter, searchQuery]);

  const verifyChain = useCallback(async () => {
    setVerifying(true);
    try {
      const res = await fetch('/api/audit/trail/verify');
      if (res.ok) {
        const data = await res.json();
        setVerification(data.verification ?? null);
      }
    } finally {
      setVerifying(false);
    }
  }, []);

  useEffect(() => {
    void loadTrail();
  }, [loadTrail]);

  useEffect(() => {
    void verifyChain();
  }, [verifyChain]);

  const copyText = (key: string, text: string) => {
    navigator.clipboard.writeText(text).catch(() => undefined);
    setCopiedKey(key);
    setTimeout(() => setCopiedKey((cur) => (cur === key ? null : cur)), 1800);
  };

  const handleExportJson = () => {
    const blob = new Blob(
      [
        JSON.stringify(
          {
            exportedAt: new Date().toISOString(),
            verification,
            stats,
            entries,
          },
          null,
          2
        ),
      ],
      { type: 'application/json' }
    );
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `folio-agent-audit-trail-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleExportCsv = () => {
    const esc = (v: unknown) => {
      const s = String(v ?? '');
      return `"${s.replace(/"/g, '""')}"`;
    };
    const header = [
      'seq',
      'createdAt',
      'environment',
      'protocol',
      'actor',
      'method',
      'path',
      'toolName',
      'targetResource',
      'statusCode',
      'durationMs',
      'flaggedReason',
      'entryHash',
      'requestPayload',
      'responsePayload',
    ].join(',');
    const rows = entries.map((e) =>
      [
        e.seq,
        e.createdAt,
        e.environment,
        e.protocol,
        e.actor,
        e.method,
        e.path,
        e.toolName || '',
        e.targetResource,
        e.statusCode,
        e.durationMs,
        e.flaggedReason || '',
        e.entryHash,
        JSON.stringify(e.requestPayload),
        JSON.stringify(e.responsePayload),
      ]
        .map(esc)
        .join(',')
    );
    const blob = new Blob([[header, ...rows].join('\n')], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `folio-agent-audit-trail-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="space-y-5" data-testid="agent-audit-trail-panel">
      {/* Header & Integrity Controls */}
      <div className="flex flex-wrap items-start justify-between gap-4 border-b border-black/[0.07] pb-4 dark:border-white/[0.08]">
        <div className="space-y-1">
          <div className="flex items-center gap-2 text-xs font-medium text-[#787774] dark:text-[#9B9A97]">
            <Lock className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" />
            <span>Append-Only Security Forensics · SHA-256 Hash-Chained · Secrets Auto-Redacted</span>
          </div>
          <h2 className="text-lg font-semibold text-[#37352F] dark:text-white">
            Agent Audit Trail
          </h2>
          <p className="max-w-2xl text-xs text-[#5A5852] dark:text-[#A5A4A0]">
            Every MCP JSON-RPC tool invocation, REST agent API call, External DB signed request, and Sandbox simulation is recorded immutably with raw redacted input/output payloads. Edit and delete endpoints are intentionally disabled.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => void verifyChain()}
            disabled={verifying}
            data-testid="audit-verify-chain-btn"
            className="inline-flex items-center gap-1.5 rounded-md border border-black/[0.1] bg-white px-3 py-1.5 text-xs font-medium text-[#37352F] hover:bg-black/[0.03] disabled:opacity-60 dark:border-white/[0.12] dark:bg-[#222222] dark:text-[#E6E5E1] dark:hover:bg-white/[0.06]"
          >
            {verifying ? (
              <RefreshCw className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <ShieldCheck className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" />
            )}
            Verify Hash Chain
          </button>
          <button
            type="button"
            onClick={handleExportCsv}
            data-testid="audit-export-csv-btn"
            className="inline-flex items-center gap-1.5 rounded-md border border-black/[0.1] bg-white px-3 py-1.5 text-xs font-medium text-[#5A5852] hover:bg-black/[0.03] hover:text-[#37352F] dark:border-white/[0.12] dark:bg-[#222222] dark:text-[#A5A4A0] dark:hover:bg-white/[0.06] dark:hover:text-white"
          >
            <Download className="h-3.5 w-3.5" />
            Export CSV
          </button>
          <button
            type="button"
            onClick={handleExportJson}
            data-testid="audit-export-json-btn"
            className="inline-flex items-center gap-1.5 rounded-md border border-black/[0.1] bg-white px-3 py-1.5 text-xs font-medium text-[#5A5852] hover:bg-black/[0.03] hover:text-[#37352F] dark:border-white/[0.12] dark:bg-[#222222] dark:text-[#A5A4A0] dark:hover:bg-white/[0.06] dark:hover:text-white"
          >
            <Download className="h-3.5 w-3.5" />
            Export JSON
          </button>
          <button
            type="button"
            onClick={() => {
              void loadTrail();
              void verifyChain();
            }}
            className="inline-flex items-center gap-1.5 rounded-md border border-black/[0.1] bg-white px-2.5 py-1.5 text-xs font-medium text-[#5A5852] hover:bg-black/[0.03] dark:border-white/[0.12] dark:bg-[#222222] dark:text-[#A5A4A0] dark:hover:bg-white/[0.06]"
            title="Refresh audit trail"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
          </button>
        </div>
      </div>

      {/* KPI Strip — Hairline Elevation, Tabular Numerals */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-5">
        <div className="rounded-lg border border-black/[0.08] bg-white p-3 dark:border-white/[0.09] dark:bg-[#202020]">
          <div className="text-[11px] font-medium text-[#787774] dark:text-[#9B9A97]">Total Recorded Calls</div>
          <div className="mt-1 text-xl font-semibold tabular-nums text-[#37352F] dark:text-white">
            {stats.total}
          </div>
        </div>
        <div className="rounded-lg border border-black/[0.08] bg-white p-3 dark:border-white/[0.09] dark:bg-[#202020]">
          <div className="text-[11px] font-medium text-[#787774] dark:text-[#9B9A97]">Production Calls</div>
          <div className="mt-1 text-xl font-semibold tabular-nums text-[#37352F] dark:text-white">
            {stats.productionCount}
          </div>
        </div>
        <div className="rounded-lg border border-black/[0.08] bg-white p-3 dark:border-white/[0.09] dark:bg-[#202020]">
          <div className="text-[11px] font-medium text-[#787774] dark:text-[#9B9A97]">Sandbox Simulations</div>
          <div className="mt-1 text-xl font-semibold tabular-nums text-amber-600 dark:text-amber-400">
            {stats.sandboxCount}
          </div>
        </div>
        <div className="rounded-lg border border-black/[0.08] bg-white p-3 dark:border-white/[0.09] dark:bg-[#202020]">
          <div className="text-[11px] font-medium text-[#787774] dark:text-[#9B9A97]">Errors / Rejected</div>
          <div className="mt-1 text-xl font-semibold tabular-nums text-rose-600 dark:text-rose-400">
            {stats.errorCount}
          </div>
        </div>
        <div
          className="rounded-lg border border-black/[0.08] bg-white p-3 dark:border-white/[0.09] dark:bg-[#202020]"
          data-testid="audit-chain-status"
        >
          <div className="text-[11px] font-medium text-[#787774] dark:text-[#9B9A97]">Hash Chain Integrity</div>
          <div className="mt-1 flex items-center gap-1.5 text-sm font-semibold">
            {verification ? (
              verification.valid ? (
                <>
                  <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600 dark:text-emerald-400" />
                  <span className="text-emerald-700 dark:text-emerald-400 tabular-nums">
                    Verified ({verification.checkedCount})
                  </span>
                </>
              ) : (
                <>
                  <ShieldAlert className="h-4 w-4 shrink-0 text-rose-600 dark:text-rose-400" />
                  <span className="text-rose-700 dark:text-rose-400">
                    Broken at #{verification.brokenAtSeq}
                  </span>
                </>
              )
            ) : (
              <span className="text-[#787774]">Checking…</span>
            )}
          </div>
        </div>
      </div>

      {/* Filter Bar */}
      <div className="flex flex-wrap items-center gap-2 rounded-lg border border-black/[0.08] bg-[#FBFBFA] p-2.5 dark:border-white/[0.09] dark:bg-[#202020]">
        <div className="relative min-w-[220px] flex-1">
          <Search className="pointer-events-none absolute left-2.5 top-2 h-3.5 w-3.5 text-[#787774]" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search actor, tool name, path, target resource, or payload…"
            data-testid="audit-search-input"
            className="w-full rounded-md border border-black/[0.1] bg-white py-1.5 pl-8 pr-3 text-xs text-[#37352F] placeholder:text-[#9B9A97] focus:border-[#2383E2] focus:outline-none dark:border-white/[0.12] dark:bg-[#191919] dark:text-white"
          />
        </div>

        <select
          value={envFilter}
          onChange={(e) => setEnvFilter(e.target.value as 'all' | 'production' | 'sandbox')}
          data-testid="audit-env-filter"
          className="rounded-md border border-black/[0.1] bg-white px-2.5 py-1.5 text-xs text-[#37352F] focus:border-[#2383E2] focus:outline-none dark:border-white/[0.12] dark:bg-[#191919] dark:text-white"
        >
          <option value="all">Environment: All</option>
          <option value="production">Production Only</option>
          <option value="sandbox">Sandbox Only</option>
        </select>

        <select
          value={protocolFilter}
          onChange={(e) =>
            setProtocolFilter(e.target.value as 'all' | 'MCP' | 'REST' | 'EXTERNAL_DB')
          }
          className="rounded-md border border-black/[0.1] bg-white px-2.5 py-1.5 text-xs text-[#37352F] focus:border-[#2383E2] focus:outline-none dark:border-white/[0.12] dark:bg-[#191919] dark:text-white"
        >
          <option value="all">Protocol: All</option>
          <option value="MCP">MCP JSON-RPC</option>
          <option value="REST">REST API</option>
          <option value="EXTERNAL_DB">External DB Signed</option>
        </select>

        <select
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value as 'all' | 'ok' | 'error')}
          className="rounded-md border border-black/[0.1] bg-white px-2.5 py-1.5 text-xs text-[#37352F] focus:border-[#2383E2] focus:outline-none dark:border-white/[0.12] dark:bg-[#191919] dark:text-white"
        >
          <option value="all">Status: All</option>
          <option value="ok">2xx Success</option>
          <option value="error">4xx / 5xx Errors</option>
        </select>
      </div>

      {/* Append-Only Ledger Table */}
      <div className="overflow-hidden rounded-lg border border-black/[0.08] bg-white dark:border-white/[0.09] dark:bg-[#202020]">
        <div className="grid grid-cols-12 gap-2 border-b border-black/[0.07] bg-[#FBFBFA] px-3.5 py-2 text-[11px] font-semibold uppercase tracking-wide text-[#787774] dark:border-white/[0.08] dark:bg-[#1B1B1B] dark:text-[#9B9A97]">
          <div className="col-span-1">Seq</div>
          <div className="col-span-2">Timestamp</div>
          <div className="col-span-2">Actor / Env</div>
          <div className="col-span-3">Method · Tool / Endpoint</div>
          <div className="col-span-2">Target Resource</div>
          <div className="col-span-2 text-right">Status · Latency</div>
        </div>

        {loading && entries.length === 0 ? (
          <div className="p-8 text-center text-xs text-[#787774]">
            Loading append-only forensics trail…
          </div>
        ) : entries.length === 0 ? (
          <div className="p-8 text-center text-xs text-[#787774]">
            No matching audit trail entries found. Run a Sandbox test in the API Registry or invoke `/api/mcp` to record calls.
          </div>
        ) : (
          <div className="divide-y divide-black/[0.06] dark:divide-white/[0.07]">
            {entries.map((entry) => {
              const isExpanded = expandedId === entry.id;
              const isError = entry.statusCode >= 400;
              const isSandbox = entry.environment === 'sandbox';
              const reqFormatted = JSON.stringify(entry.requestPayload, null, 2);
              const resFormatted = JSON.stringify(entry.responsePayload, null, 2);

              return (
                <div key={entry.id} data-testid={`audit-trail-row-${entry.seq}`}>
                  <button
                    type="button"
                    onClick={() => setExpandedId(isExpanded ? null : entry.id)}
                    className="grid w-full grid-cols-12 items-center gap-2 px-3.5 py-2.5 text-left text-xs transition-colors hover:bg-black/[0.025] dark:hover:bg-white/[0.04]"
                  >
                    <div className="col-span-1 flex items-center gap-1 font-mono text-[11px] tabular-nums text-[#787774]">
                      {isExpanded ? (
                        <ChevronDown className="h-3.5 w-3.5 shrink-0" />
                      ) : (
                        <ChevronRight className="h-3.5 w-3.5 shrink-0" />
                      )}
                      #{entry.seq}
                    </div>

                    <div className="col-span-2 font-mono text-[11px] tabular-nums text-[#5A5852] dark:text-[#A5A4A0]">
                      {new Date(entry.createdAt).toLocaleString(undefined, {
                        month: 'short',
                        day: 'numeric',
                        hour: '2-digit',
                        minute: '2-digit',
                        second: '2-digit',
                      })}
                    </div>

                    <div className="col-span-2 min-w-0">
                      <div className="truncate font-medium text-[#37352F] dark:text-white">
                        {entry.actor}
                      </div>
                      <div className="mt-0.5 flex items-center gap-1.5 text-[10px] font-medium">
                        {isSandbox ? (
                          <span className="inline-flex items-center gap-1 text-amber-700 dark:text-amber-400">
                            <FlaskConical className="h-2.5 w-2.5" />
                            SANDBOX
                          </span>
                        ) : (
                          <span className="text-emerald-700 dark:text-emerald-400">PROD</span>
                        )}
                        <span className="text-[#9B9A97]">·</span>
                        <span className="text-[#787774]">{entry.protocol}</span>
                      </div>
                    </div>

                    <div className="col-span-3 min-w-0">
                      <div className="flex items-center gap-1.5 truncate font-mono text-[11px]">
                        <span className="font-semibold text-[#2383E2]">{entry.method}</span>
                        <span className="truncate text-[#37352F] dark:text-[#E6E5E1]">
                          {entry.toolName ? `${entry.path} → ${entry.toolName}` : entry.path}
                        </span>
                      </div>
                      {entry.flaggedReason && (
                        <div className="mt-0.5 flex items-center gap-1 truncate text-[10px] text-rose-600 dark:text-rose-400">
                          <AlertTriangle className="h-2.5 w-2.5 shrink-0" />
                          <span className="truncate">{entry.flaggedReason}</span>
                        </div>
                      )}
                    </div>

                    <div className="col-span-2 truncate font-mono text-[11px] text-[#5A5852] dark:text-[#A5A4A0]">
                      {entry.targetResource || '—'}
                    </div>

                    <div className="col-span-2 flex items-center justify-end gap-2 font-mono text-[11px] tabular-nums">
                      <span
                        className={
                          isError
                            ? 'font-semibold text-rose-600 dark:text-rose-400'
                            : 'font-semibold text-emerald-700 dark:text-emerald-400'
                        }
                      >
                        HTTP {entry.statusCode}
                      </span>
                      <span className="text-[#787774]">{entry.durationMs}ms</span>
                    </div>
                  </button>

                  {isExpanded && (
                    <div
                      className="border-t border-black/[0.06] bg-[#FBFBFA] px-4 py-3.5 dark:border-white/[0.07] dark:bg-[#191919]"
                      data-testid={`audit-trail-detail-${entry.seq}`}
                    >
                      <div className="mb-3 flex flex-wrap items-center justify-between gap-2 border-b border-black/[0.06] pb-2 text-[11px] text-[#787774] dark:border-white/[0.07]">
                        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 font-mono">
                          <span>
                            Entry Hash:{' '}
                            <strong className="text-[#37352F] dark:text-white">
                              {entry.entryHash.slice(0, 18)}…
                            </strong>
                          </span>
                          <span>
                            Prev Hash:{' '}
                            <strong className="text-[#5A5852] dark:text-[#A5A4A0]">
                              {entry.prevHash.slice(0, 18)}…
                            </strong>
                          </span>
                          {entry.clientId && (
                            <span>
                              Client:{' '}
                              <strong className="text-[#5A5852] dark:text-[#A5A4A0]">
                                {entry.clientId}
                              </strong>
                            </span>
                          )}
                        </div>
                        <span className="inline-flex items-center gap-1 text-[10px] font-medium text-emerald-700 dark:text-emerald-400">
                          <Terminal className="h-3 w-3" />
                          Immutable Record #{entry.seq}
                        </span>
                      </div>

                      <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
                        <div>
                          <div className="mb-1.5 flex items-center justify-between">
                            <span className="text-[11px] font-semibold uppercase tracking-wide text-[#787774]">
                              Raw Input Request Payload
                            </span>
                            <button
                              type="button"
                              onClick={() => copyText(`req-${entry.id}`, reqFormatted)}
                              className="inline-flex items-center gap-1 text-[11px] text-[#5A5852] hover:text-[#37352F] dark:text-[#A5A4A0] dark:hover:text-white"
                            >
                              {copiedKey === `req-${entry.id}` ? (
                                <Check className="h-3 w-3 text-emerald-600" />
                              ) : (
                                <Copy className="h-3 w-3" />
                              )}
                              {copiedKey === `req-${entry.id}` ? 'Copied' : 'Copy'}
                            </button>
                          </div>
                          <pre className="max-h-56 overflow-auto rounded-md border border-black/[0.07] bg-white p-2.5 font-mono text-[11px] leading-relaxed text-[#37352F] dark:border-white/[0.08] dark:bg-[#141414] dark:text-[#D5D4D0]">
                            {reqFormatted}
                          </pre>
                        </div>

                        <div>
                          <div className="mb-1.5 flex items-center justify-between">
                            <span className="text-[11px] font-semibold uppercase tracking-wide text-[#787774]">
                              Raw Output Response Payload
                            </span>
                            <button
                              type="button"
                              onClick={() => copyText(`res-${entry.id}`, resFormatted)}
                              className="inline-flex items-center gap-1 text-[11px] text-[#5A5852] hover:text-[#37352F] dark:text-[#A5A4A0] dark:hover:text-white"
                            >
                              {copiedKey === `res-${entry.id}` ? (
                                <Check className="h-3 w-3 text-emerald-600" />
                              ) : (
                                <Copy className="h-3 w-3" />
                              )}
                              {copiedKey === `res-${entry.id}` ? 'Copied' : 'Copy'}
                            </button>
                          </div>
                          <pre className="max-h-56 overflow-auto rounded-md border border-black/[0.07] bg-white p-2.5 font-mono text-[11px] leading-relaxed text-[#37352F] dark:border-white/[0.08] dark:bg-[#141414] dark:text-[#D5D4D0]">
                            {resFormatted}
                          </pre>
                        </div>
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
