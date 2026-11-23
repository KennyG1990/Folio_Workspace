import React, { useMemo, useState } from 'react';
import {
  ChevronDown,
  ChevronRight,
  Download,
  History,
  Loader2,
  Play,
  Search,
  Workflow,
} from 'lucide-react';
import type {
  AutomationTriggerExecutionRecord,
  AutomationTriggerRuleRecord,
} from '../types/notion';
import {
  computeExecutionLogStats,
  exportExecutionLogsToCsv,
  filterExecutionLogs,
  type ExecutionLogFilters,
} from '../lib/templateVariables';

interface WorkflowExecutionLogsProps {
  executions: AutomationTriggerExecutionRecord[];
  rules: AutomationTriggerRuleRecord[];
  authHeaders: (extra?: Record<string, string>) => Record<string, string>;
  onRefresh: () => Promise<void>;
  onEditRuleInBuilder: (ruleId: string) => void;
  flash: (kind: 'ok' | 'err', text: string) => void;
}

export function WorkflowExecutionLogs({
  executions,
  rules,
  authHeaders,
  onRefresh,
  onEditRuleInBuilder,
  flash,
}: WorkflowExecutionLogsProps) {
  const [filters, setFilters] = useState<ExecutionLogFilters>({
    query: '',
    status: 'all',
    eventType: 'all',
    ruleId: 'all',
  });
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [rerunningRuleId, setRerunningRuleId] = useState<string | null>(null);

  const uniqueEventTypes = useMemo(() => {
    const set = new Set<string>();
    for (const e of executions) set.add(e.eventType);
    for (const r of rules) set.add(r.eventType);
    return Array.from(set).sort();
  }, [executions, rules]);

  const filtered = useMemo(
    () => filterExecutionLogs(executions, filters),
    [executions, filters]
  );

  const stats = useMemo(() => computeExecutionLogStats(filtered), [filtered]);

  const handleRerunRule = async (ruleId: string, ruleName: string) => {
    setRerunningRuleId(ruleId);
    try {
      const res = await fetch(`/api/triggers/${ruleId}/test`, {
        method: 'POST',
        headers: authHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({}),
      });
      const data = await res.json();
      if (!res.ok) {
        flash('err', data.error || `Could not re-run "${ruleName}".`);
        return;
      }
      flash('ok', `Re-ran "${ruleName}": ${data.execution?.summary || 'completed'}`);
      await onRefresh();
      if (data.execution?.id) {
        setExpandedId(data.execution.id);
      }
    } finally {
      setRerunningRuleId(null);
    }
  };

  const handleExportCsv = () => {
    const csv = exportExecutionLogsToCsv(filtered);
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `folio-workflow-execution-logs-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
    flash('ok', `Exported ${filtered.length} execution log rows to CSV.`);
  };

  const formatTimestamp = (iso: string) => {
    try {
      return new Date(iso).toLocaleString(undefined, {
        month: 'short',
        day: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
      });
    } catch {
      return iso;
    }
  };

  const statusMeta = (status: AutomationTriggerExecutionRecord['status']) => {
    if (status === 'success') {
      return {
        dot: 'bg-emerald-500',
        text: 'text-emerald-700 dark:text-emerald-400',
        label: 'Success',
      };
    }
    if (status === 'error') {
      return {
        dot: 'bg-red-500',
        text: 'text-red-700 dark:text-red-400',
        label: 'Error',
      };
    }
    return {
      dot: 'bg-amber-500',
      text: 'text-amber-700 dark:text-amber-400',
      label: 'Skipped',
    };
  };

  return (
    <div className="mx-auto max-w-6xl space-y-4">
      {/* Header & Metrics Strip */}
      <div className="rounded-lg border border-black/[0.08] bg-white dark:border-white/[0.09] dark:bg-[#202020]">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-black/[0.07] px-5 py-3.5 dark:border-white/[0.08]">
          <div>
            <h2 className="text-sm font-semibold text-[#37352F] dark:text-white">
              Workflow Execution Logs
            </h2>
            <p className="mt-0.5 text-xs text-[#787774] dark:text-[#9B9A97]">
              Search, filter, and inspect every triggered automation run, rendered template output, and step-by-step trace.
            </p>
          </div>
          <button
            type="button"
            data-testid="exec-logs-export-csv"
            disabled={filtered.length === 0}
            onClick={handleExportCsv}
            className="flex h-8 shrink-0 items-center gap-1.5 rounded-md border border-black/[0.12] bg-white px-3 text-xs font-medium whitespace-nowrap text-[#37352F] hover:bg-black/[0.04] disabled:opacity-50 dark:border-white/[0.14] dark:bg-[#262626] dark:text-[#E6E5E1]"
          >
            <Download className="h-3.5 w-3.5" />
            Export CSV
          </button>
        </div>

        {/* 4-column unboxed hairline metrics */}
        <div className="grid grid-cols-2 divide-y divide-black/[0.06] sm:grid-cols-4 sm:divide-x sm:divide-y-0 dark:divide-white/[0.07]">
          <div className="px-5 py-3">
            <div className="text-[11px] text-[#787774]">Matching Runs</div>
            <div
              data-testid="exec-logs-stat-total"
              className="mt-0.5 font-mono text-lg font-semibold tabular-nums text-[#37352F] dark:text-white"
            >
              {stats.total}
            </div>
          </div>
          <div className="px-5 py-3">
            <div className="text-[11px] text-[#787774]">Success Rate</div>
            <div className="mt-0.5 font-mono text-lg font-semibold tabular-nums text-emerald-700 dark:text-emerald-400">
              {stats.successRatePct}%
            </div>
          </div>
          <div className="px-5 py-3">
            <div className="text-[11px] text-[#787774]">Errors</div>
            <div
              className={`mt-0.5 font-mono text-lg font-semibold tabular-nums ${
                stats.errorCount > 0
                  ? 'text-red-600 dark:text-red-400'
                  : 'text-[#37352F] dark:text-white'
              }`}
            >
              {stats.errorCount}
            </div>
          </div>
          <div className="px-5 py-3">
            <div className="text-[11px] text-[#787774]">Avg Execution Time</div>
            <div className="mt-0.5 font-mono text-lg font-semibold tabular-nums text-[#37352F] dark:text-white">
              {stats.avgDurationMs} ms
            </div>
          </div>
        </div>
      </div>

      {/* Search & Filter Bar */}
      <div className="flex flex-wrap items-center gap-2.5 rounded-lg border border-black/[0.08] bg-white p-3.5 dark:border-white/[0.09] dark:bg-[#202020]">
        <div className="relative min-w-[220px] flex-1">
          <Search className="pointer-events-none absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2 text-[#9B9A97]" />
          <input
            type="text"
            data-testid="exec-logs-search"
            value={filters.query}
            onChange={(e) => setFilters((prev) => ({ ...prev, query: e.target.value }))}
            placeholder="Search rule name, event, rendered variable output, or trace log..."
            className="h-8 w-full rounded-md border border-black/[0.12] bg-white pr-3 pl-8 text-xs text-[#37352F] outline-none focus:border-[#2383E2] dark:border-white/[0.14] dark:bg-[#191919] dark:text-white"
          />
        </div>

        {/* Status Segmented Filter */}
        <div
          role="group"
          aria-label="Filter logs by status"
          className="flex items-center gap-0.5 rounded-md border border-black/[0.09] bg-[#FBFBFA] p-0.5 dark:border-white/[0.1] dark:bg-[#191919]"
        >
          {(['all', 'success', 'error', 'skipped'] as const).map((st) => (
            <button
              key={st}
              type="button"
              data-testid={`exec-logs-status-${st}`}
              onClick={() => setFilters((prev) => ({ ...prev, status: st }))}
              className={`rounded px-2.5 py-1 text-[11px] font-medium capitalize whitespace-nowrap transition-colors ${
                filters.status === st
                  ? 'bg-[#37352F] text-white dark:bg-[#E6E5E1] dark:text-[#191919]'
                  : 'text-[#5A5852] hover:text-[#37352F] dark:text-[#A5A4A0] dark:hover:text-white'
              }`}
            >
              {st}
            </button>
          ))}
        </div>

        {/* Event Type Filter */}
        <select
          aria-label="Filter by trigger event type"
          data-testid="exec-logs-event-filter"
          value={filters.eventType}
          onChange={(e) => setFilters((prev) => ({ ...prev, eventType: e.target.value }))}
          className="h-8 rounded-md border border-black/[0.12] bg-white px-2.5 text-xs text-[#37352F] dark:border-white/[0.14] dark:bg-[#191919] dark:text-[#E6E5E1]"
        >
          <option value="all">All events</option>
          {uniqueEventTypes.map((ev) => (
            <option key={ev} value={ev}>
              {ev}
            </option>
          ))}
        </select>

        {/* Rule Filter */}
        <select
          aria-label="Filter by workflow rule"
          data-testid="exec-logs-rule-filter"
          value={filters.ruleId}
          onChange={(e) => setFilters((prev) => ({ ...prev, ruleId: e.target.value }))}
          className="h-8 max-w-[210px] rounded-md border border-black/[0.12] bg-white px-2.5 text-xs text-[#37352F] dark:border-white/[0.14] dark:bg-[#191919] dark:text-[#E6E5E1]"
        >
          <option value="all">All workflows</option>
          {rules.map((r) => (
            <option key={r.id} value={r.id}>
              {r.name}
            </option>
          ))}
        </select>
      </div>

      {/* Execution History Table */}
      <div className="overflow-hidden rounded-lg border border-black/[0.08] bg-white dark:border-white/[0.09] dark:bg-[#202020]">
        {filtered.length === 0 ? (
          <div className="flex flex-col items-center justify-center px-6 py-12 text-center">
            <History className="h-6 w-6 text-[#9B9A97]" />
            <p className="mt-2 text-xs font-medium text-[#37352F] dark:text-white">
              No execution logs match your current filters.
            </p>
            <p className="mt-0.5 text-[11.5px] text-[#787774]">
              Trigger a workflow rule or click &ldquo;Test Chain Live&rdquo; in the Workflow Builder to inspect detailed execution traces here.
            </p>
          </div>
        ) : (
          <div className="divide-y divide-black/[0.06] dark:divide-white/[0.07]">
            {filtered.map((exec) => {
              const isExpanded = expandedId === exec.id;
              const meta = statusMeta(exec.status);
              const ruleExists = rules.some((r) => r.id === exec.ruleId);

              return (
                <div key={exec.id} data-testid={`exec-log-row-${exec.id}`}>
                  <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 text-xs hover:bg-black/[0.015] dark:hover:bg-white/[0.02]">
                    <button
                      type="button"
                      aria-expanded={isExpanded}
                      data-testid={`exec-log-toggle-${exec.id}`}
                      onClick={() => setExpandedId(isExpanded ? null : exec.id)}
                      className="flex min-w-0 flex-1 items-start gap-2.5 text-left"
                    >
                      <span className="mt-0.5 shrink-0 text-[#787774]">
                        {isExpanded ? (
                          <ChevronDown className="h-4 w-4" />
                        ) : (
                          <ChevronRight className="h-4 w-4" />
                        )}
                      </span>
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                          <span className="inline-flex items-center gap-1.5 font-medium whitespace-nowrap">
                            <span className={`h-2 w-2 rounded-full ${meta.dot}`} />
                            <span className={meta.text}>{meta.label}</span>
                          </span>
                          <span className="font-semibold text-[#37352F] dark:text-white">
                            {exec.ruleName || exec.ruleId}
                          </span>
                          <span className="font-mono text-[10.5px] text-[#787774]">
                            {exec.eventType} · {formatTimestamp(exec.createdAt)} ·{' '}
                            <span className="tabular-nums">{exec.durationMs}ms</span>
                          </span>
                        </div>
                        <p className="mt-1 line-clamp-2 font-mono text-[11px] text-[#5A5852] dark:text-[#B4B3AE]">
                          {exec.summary}
                        </p>
                      </div>
                    </button>

                    <div className="flex shrink-0 items-center gap-1.5">
                      {ruleExists && (
                        <>
                          <button
                            type="button"
                            disabled={rerunningRuleId === exec.ruleId}
                            onClick={() =>
                              void handleRerunRule(exec.ruleId, exec.ruleName || exec.ruleId)
                            }
                            className="flex h-7 items-center gap-1 rounded-md border border-black/[0.12] px-2.5 text-[11px] font-medium whitespace-nowrap text-[#37352F] hover:bg-black/[0.04] disabled:opacity-50 dark:border-white/[0.14] dark:text-[#E6E5E1]"
                          >
                            {rerunningRuleId === exec.ruleId ? (
                              <Loader2 className="h-3 w-3 animate-spin" />
                            ) : (
                              <Play className="h-3 w-3 text-[#2383E2]" />
                            )}
                            Re-run
                          </button>
                          <button
                            type="button"
                            onClick={() => onEditRuleInBuilder(exec.ruleId)}
                            className="flex h-7 items-center gap-1 rounded-md border border-black/[0.12] px-2.5 text-[11px] font-medium whitespace-nowrap text-[#37352F] hover:bg-black/[0.04] dark:border-white/[0.14] dark:text-[#E6E5E1]"
                          >
                            <Workflow className="h-3 w-3 text-[#787774]" />
                            Edit
                          </button>
                        </>
                      )}
                    </div>
                  </div>

                  {/* Expanded Execution Debugger Drawer */}
                  {isExpanded && (
                    <div
                      data-testid={`exec-log-detail-${exec.id}`}
                      className="grid grid-cols-1 gap-4 border-t border-black/[0.06] bg-[#FBFBFA] px-5 py-4 lg:grid-cols-2 dark:border-white/[0.07] dark:bg-[#191919]"
                    >
                      <div>
                        <div className="mb-1.5 text-[11px] font-semibold text-[#37352F] dark:text-white">
                          Step-by-Step Execution Trace
                        </div>
                        {exec.logs && exec.logs.length > 0 ? (
                          <ol className="space-y-1.5 rounded-md border border-black/[0.08] bg-white p-3 font-mono text-[11px] text-[#37352F] dark:border-white/[0.09] dark:bg-[#202020] dark:text-[#D5D4D0]">
                            {exec.logs.map((line, i) => (
                              <li key={i} className="flex gap-2 break-words">
                                <span className="shrink-0 tabular-nums text-[#9B9A97]">
                                  {String(i + 1).padStart(2, '0')}.
                                </span>
                                <span>{line}</span>
                              </li>
                            ))}
                          </ol>
                        ) : (
                          <div className="rounded-md border border-black/[0.08] bg-white p-3 font-mono text-[11px] text-[#787774] dark:border-white/[0.09] dark:bg-[#202020]">
                            {exec.summary}
                          </div>
                        )}
                      </div>

                      <div>
                        <div className="mb-1.5 text-[11px] font-semibold text-[#37352F] dark:text-white">
                          Trigger Event Payload Snapshot (Redacted)
                        </div>
                        <pre className="max-h-56 overflow-auto rounded-md border border-black/[0.08] bg-white p-3 font-mono text-[10.5px] leading-relaxed text-[#5A5852] dark:border-white/[0.09] dark:bg-[#202020] dark:text-[#B4B3AE]">
                          {exec.payloadSnapshot && Object.keys(exec.payloadSnapshot).length > 0
                            ? JSON.stringify(exec.payloadSnapshot, null, 2)
                            : JSON.stringify(
                                {
                                  eventType: exec.eventType,
                                  ruleId: exec.ruleId,
                                  matched: exec.matched,
                                  status: exec.status,
                                },
                                null,
                                2
                              )}
                        </pre>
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
