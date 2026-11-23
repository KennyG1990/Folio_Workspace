import type {
  ActivityHeatmapCell,
  AgentActivityHeatmap,
  AgentMetricsWindow,
  AgentOperationsMetrics,
  AgentPerformanceStat,
  AgentProviderRole,
  AgentThreadStatus,
  ChannelHealthStat,
  DowntimeWindow,
  HandoffRouteStat,
  LatencyDataPoint,
} from '../types/notion';

export interface MetricsChannelInput {
  id: string;
  slug: string;
  name: string;
}

export interface MetricsMessageInput {
  id: string;
  threadId: string;
  senderAgent: string;
  senderProvider: string;
  messageType: string;
  createdAt: Date | string;
}

export interface MetricsThreadInput {
  id: string;
  channelId: string;
  channelName?: string;
  title: string;
  kind: string;
  priority: string;
  status: string;
  fromAgent: string;
  toAgent: string;
  claimedBy: string | null;
  createdAt: Date | string;
  updatedAt: Date | string;
  messages: MetricsMessageInput[];
}

export interface MetricsAuditLogInput {
  id: string;
  provider: string;
  method: string;
  path: string;
  statusCode: number;
  latencyMs: number;
  summary: string;
  createdAt: Date | string;
}

export interface ComputeAgentMetricsInput {
  channels: MetricsChannelInput[];
  threads: MetricsThreadInput[];
  auditLogs: MetricsAuditLogInput[];
  window?: AgentMetricsWindow;
  channelId?: string;
  nowMs?: number;
}

const WINDOW_MS_MAP: Record<Exclude<AgentMetricsWindow, 'all'>, number> = {
  '24h': 24 * 60 * 60 * 1000,
  '7d': 7 * 24 * 60 * 60 * 1000,
  '30d': 30 * 24 * 60 * 60 * 1000,
};

function toMs(d: Date | string): number {
  return d instanceof Date ? d.getTime() : new Date(d).getTime();
}

function toIso(d: Date | string): string {
  return d instanceof Date ? d.toISOString() : new Date(d).toISOString();
}

function normalizeProvider(raw: string | undefined, agentName: string): AgentProviderRole {
  if (raw === 'codex' || raw === 'chatgpt' || raw === 'claude' || raw === 'custom' || raw === 'human') {
    return raw;
  }
  const lower = agentName.toLowerCase();
  if (lower.includes('codex')) return 'codex';
  if (lower.includes('claude')) return 'claude';
  if (lower.includes('chatgpt') || lower.includes('gpt')) return 'chatgpt';
  if (lower.includes('human')) return 'human';
  return 'custom';
}

function normalizeStatus(raw: string): AgentThreadStatus {
  if (raw === 'open' || raw === 'claimed' || raw === 'blocked' || raw === 'resolved') {
    return raw;
  }
  return 'open';
}

export function round1(value: number): number {
  return Math.round(value * 10) / 10;
}

export function computePercentile(values: number[], percentile: number): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  if (sorted.length === 1) return Math.round(sorted[0]);
  const clamped = Math.max(0, Math.min(100, percentile));
  const idx = (clamped / 100) * (sorted.length - 1);
  const lo = Math.floor(idx);
  const hi = Math.ceil(idx);
  if (lo === hi) return Math.round(sorted[lo]);
  const weight = idx - lo;
  return Math.round(sorted[lo] * (1 - weight) + sorted[hi] * weight);
}

export function formatLatencyDuration(ms: number | null | undefined): string {
  if (ms === null || ms === undefined || !Number.isFinite(ms)) return '—';
  const safe = Math.max(0, ms);
  if (safe < 1000) return `${Math.round(safe)}ms`;
  const seconds = safe / 1000;
  if (seconds < 60) return `${round1(seconds)}s`;
  const minutes = seconds / 60;
  if (minutes < 60) return `${round1(minutes)}m`;
  const hours = minutes / 60;
  return `${round1(hours)}h`;
}

export function isAgentRelatedAuditPath(path: string): boolean {
  return (
    path.startsWith('/api/mcp') ||
    path.startsWith('/api/v1/agent-board') ||
    path.startsWith('/api/ai/assist') ||
    path.startsWith('/api/agents')
  );
}

export function computeAgentOperationsMetrics(
  input: ComputeAgentMetricsInput
): AgentOperationsMetrics {
  const window: AgentMetricsWindow = input.window ?? 'all';
  const channelId = input.channelId && input.channelId !== '' ? input.channelId : 'all';
  const nowMs = input.nowMs ?? Date.now();
  const cutoffMs = window === 'all' ? null : nowMs - WINDOW_MS_MAP[window];

  const channelById = new Map<string, MetricsChannelInput>();
  for (const ch of input.channels) {
    channelById.set(ch.id, ch);
  }

  // Filter threads by time window and optional channel
  const filteredThreads = input.threads.filter((t) => {
    if (channelId !== 'all' && t.channelId !== channelId) return false;
    if (cutoffMs !== null) {
      const refMs = Math.max(toMs(t.updatedAt), toMs(t.createdAt));
      if (refMs < cutoffMs) return false;
    }
    return true;
  });

  // Filter relevant audit logs by time window
  const filteredAuditLogs = input.auditLogs.filter((log) => {
    if (!isAgentRelatedAuditPath(log.path)) return false;
    if (cutoffMs !== null && toMs(log.createdAt) < cutoffMs) return false;
    return true;
  });

  // Accumulators
  let resolvedThreads = 0;
  let claimedThreads = 0;
  let openThreads = 0;
  let blockedThreads = 0;
  let totalMessages = 0;

  const handoffLatenciesMs: number[] = [];
  const latencySeries: LatencyDataPoint[] = [];

  interface AgentBucket {
    agent: string;
    provider: AgentProviderRole;
    handoffsReceived: number;
    handoffsSent: number;
    resolved: number;
    claimed: number;
    open: number;
    blocked: number;
    responseLatenciesMs: number[];
    messageCount: number;
  }

  const agentMap = new Map<string, AgentBucket>();
  const ensureAgent = (name: string, providerHint?: string): AgentBucket => {
    const key = name.trim() || 'unassigned';
    let bucket = agentMap.get(key);
    if (!bucket) {
      bucket = {
        agent: key,
        provider: normalizeProvider(providerHint, key),
        handoffsReceived: 0,
        handoffsSent: 0,
        resolved: 0,
        claimed: 0,
        open: 0,
        blocked: 0,
        responseLatenciesMs: [],
        messageCount: 0,
      };
      agentMap.set(key, bucket);
    } else if (providerHint) {
      const normalized = normalizeProvider(providerHint, key);
      if (bucket.provider === 'custom' && normalized !== 'custom') {
        bucket.provider = normalized;
      }
    }
    return bucket;
  };

  interface RouteBucket {
    fromAgent: string;
    toAgent: string;
    total: number;
    resolved: number;
    blocked: number;
    active: number;
    responseLatenciesMs: number[];
  }
  const routeMap = new Map<string, RouteBucket>();

  const channelStatsMap = new Map<string, ChannelHealthStat>();
  for (const ch of input.channels) {
    if (channelId !== 'all' && ch.id !== channelId) continue;
    channelStatsMap.set(ch.id, {
      channelId: ch.id,
      channelSlug: ch.slug,
      channelName: ch.name,
      total: 0,
      resolved: 0,
      claimed: 0,
      open: 0,
      blocked: 0,
      successRatePct: 0,
    });
  }

  for (const thread of filteredThreads) {
    const status = normalizeStatus(thread.status);
    if (status === 'resolved') resolvedThreads += 1;
    else if (status === 'claimed') claimedThreads += 1;
    else if (status === 'blocked') blockedThreads += 1;
    else openThreads += 1;

    const chName = thread.channelName || channelById.get(thread.channelId)?.name || 'general';
    let chStat = channelStatsMap.get(thread.channelId);
    if (!chStat) {
      chStat = {
        channelId: thread.channelId,
        channelSlug: chName,
        channelName: chName,
        total: 0,
        resolved: 0,
        claimed: 0,
        open: 0,
        blocked: 0,
        successRatePct: 0,
      };
      channelStatsMap.set(thread.channelId, chStat);
    }
    chStat.total += 1;
    if (status === 'resolved') chStat.resolved += 1;
    else if (status === 'claimed') chStat.claimed += 1;
    else if (status === 'blocked') chStat.blocked += 1;
    else chStat.open += 1;

    // Sender & owner attribution
    const fromBucket = ensureAgent(thread.fromAgent);
    fromBucket.handoffsSent += 1;

    const ownerAgent =
      thread.claimedBy?.trim() ||
      (thread.toAgent && thread.toAgent.trim().toLowerCase() !== 'any'
        ? thread.toAgent.trim()
        : thread.fromAgent.trim());

    const ownerBucket = ensureAgent(ownerAgent);
    if (thread.toAgent && thread.toAgent.trim().toLowerCase() !== 'any') {
      ensureAgent(thread.toAgent).handoffsReceived += 1;
    }

    if (status === 'resolved') ownerBucket.resolved += 1;
    else if (status === 'claimed') ownerBucket.claimed += 1;
    else if (status === 'blocked') ownerBucket.blocked += 1;
    else ownerBucket.open += 1;

    // Route attribution
    const routeKey = `${thread.fromAgent}→${thread.toAgent}`;
    let routeBucket = routeMap.get(routeKey);
    if (!routeBucket) {
      routeBucket = {
        fromAgent: thread.fromAgent,
        toAgent: thread.toAgent,
        total: 0,
        resolved: 0,
        blocked: 0,
        active: 0,
        responseLatenciesMs: [],
      };
      routeMap.set(routeKey, routeBucket);
    }
    routeBucket.total += 1;
    if (status === 'resolved') routeBucket.resolved += 1;
    else if (status === 'blocked') routeBucket.blocked += 1;
    else routeBucket.active += 1;

    // Message response latencies (strict chronological order)
    const sortedMsgs = [...thread.messages].sort((a, b) => toMs(a.createdAt) - toMs(b.createdAt));
    totalMessages += sortedMsgs.length;

    let recordedThreadLatency = false;
    for (let i = 0; i < sortedMsgs.length; i += 1) {
      const msg = sortedMsgs[i];
      const msgBucket = ensureAgent(msg.senderAgent, msg.senderProvider);
      msgBucket.messageCount += 1;

      if (i > 0) {
        const prev = sortedMsgs[i - 1];
        if (prev.senderAgent !== msg.senderAgent) {
          const deltaMs = Math.max(0, toMs(msg.createdAt) - toMs(prev.createdAt));
          handoffLatenciesMs.push(deltaMs);
          msgBucket.responseLatenciesMs.push(deltaMs);
          routeBucket.responseLatenciesMs.push(deltaMs);
          recordedThreadLatency = true;

          latencySeries.push({
            id: `handoff:${msg.id}`,
            timestamp: toIso(msg.createdAt),
            label: `${prev.senderAgent} → ${msg.senderAgent}: ${thread.title}`,
            source: 'handoff',
            agent: msg.senderAgent,
            targetAgent: prev.senderAgent,
            channelName: chName,
            latencyMs: deltaMs,
            threadId: thread.id,
          });
        }
      }
    }

    // Fallback turnaround time for single-turn resolved/claimed threads where updatedAt advanced
    if (!recordedThreadLatency && (status === 'resolved' || status === 'claimed')) {
      const turnaroundMs = toMs(thread.updatedAt) - toMs(thread.createdAt);
      if (turnaroundMs > 0) {
        handoffLatenciesMs.push(turnaroundMs);
        ownerBucket.responseLatenciesMs.push(turnaroundMs);
        routeBucket.responseLatenciesMs.push(turnaroundMs);
        latencySeries.push({
          id: `turnaround:${thread.id}`,
          timestamp: toIso(thread.updatedAt),
          label: `${thread.fromAgent} → ${ownerAgent} (${status}): ${thread.title}`,
          source: 'handoff',
          agent: ownerAgent,
          targetAgent: thread.fromAgent,
          channelName: chName,
          latencyMs: turnaroundMs,
          threadId: thread.id,
        });
      }
    }
  }

  // Incorporate API / MCP audit latency entries
  const apiLatenciesMs: number[] = [];
  for (const log of filteredAuditLogs) {
    const safeLatency = Math.max(0, log.latencyMs);
    apiLatenciesMs.push(safeLatency);
    latencySeries.push({
      id: `api:${log.id}`,
      timestamp: toIso(log.createdAt),
      label: `${log.method} ${log.path} (${log.summary})`,
      source: 'api',
      agent: log.provider,
      targetAgent: null,
      channelName: null,
      latencyMs: safeLatency,
      statusCode: log.statusCode,
    });
  }

  latencySeries.sort((a, b) => new Date(a.timestamp).getTime() - new Date(b.timestamp).getTime());

  // Finalize channel stats
  const channels: ChannelHealthStat[] = Array.from(channelStatsMap.values()).map((c) => ({
    ...c,
    successRatePct: c.total > 0 ? round1((c.resolved / c.total) * 100) : 0,
  }));

  // Finalize per-agent stats
  const agents: AgentPerformanceStat[] = Array.from(agentMap.values())
    .map((b) => {
      const totalHandled = b.resolved + b.claimed + b.open + b.blocked;
      return {
        agent: b.agent,
        provider: b.provider,
        handoffsReceived: b.handoffsReceived,
        handoffsSent: b.handoffsSent,
        totalHandled,
        resolved: b.resolved,
        claimed: b.claimed,
        open: b.open,
        blocked: b.blocked,
        successRatePct: totalHandled > 0 ? round1((b.resolved / totalHandled) * 100) : 0,
        medianResponseMs: computePercentile(b.responseLatenciesMs, 50),
        messageCount: b.messageCount,
      };
    })
    .filter((a) => a.totalHandled > 0 || a.handoffsSent > 0 || a.messageCount > 0)
    .sort((a, b) => {
      if (b.totalHandled !== a.totalHandled) return b.totalHandled - a.totalHandled;
      return b.messageCount - a.messageCount;
    });

  // Finalize route stats
  const routes: HandoffRouteStat[] = Array.from(routeMap.values())
    .map((r) => ({
      fromAgent: r.fromAgent,
      toAgent: r.toAgent,
      total: r.total,
      resolved: r.resolved,
      blocked: r.blocked,
      active: r.active,
      successRatePct: r.total > 0 ? round1((r.resolved / r.total) * 100) : 0,
      medianResponseMs: computePercentile(r.responseLatenciesMs, 50),
    }))
    .sort((a, b) => {
      if (b.total !== a.total) return b.total - a.total;
      return b.successRatePct - a.successRatePct;
    });

  const totalThreads = filteredThreads.length;
  const handoffSuccessRatePct =
    totalThreads > 0 ? round1((resolvedThreads / totalThreads) * 100) : 0;
  const activeResolutionRatePct =
    totalThreads > 0 ? round1(((resolvedThreads + claimedThreads) / totalThreads) * 100) : 0;

  const allMeasuredLatencies =
    handoffLatenciesMs.length > 0 ? handoffLatenciesMs : apiLatenciesMs;
  const avgApiLatencyMs =
    apiLatenciesMs.length > 0
      ? Math.round(apiLatenciesMs.reduce((acc, v) => acc + v, 0) / apiLatenciesMs.length)
      : null;

  const activityHeatmap = computeActivityHeatmap(filteredThreads, filteredAuditLogs);

  return {
    generatedAt: new Date(nowMs).toISOString(),
    window,
    channelId,
    summary: {
      totalThreads,
      resolvedThreads,
      claimedThreads,
      openThreads,
      blockedThreads,
      handoffSuccessRatePct,
      activeResolutionRatePct,
      totalMessages,
      medianResponseMs: computePercentile(allMeasuredLatencies, 50),
      p95ResponseMs: computePercentile(allMeasuredLatencies, 95),
      avgApiLatencyMs,
      apiCallCount: apiLatenciesMs.length,
    },
    agents,
    latencySeries,
    channels,
    routes,
    activityHeatmap,
  };
}

const HEATMAP_DAY_LABELS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'] as const;

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

function formatHourRange(startHour: number, endHour: number): string {
  const nextHour = (endHour + 1) % 24;
  return `${pad2(startHour)}:00–${pad2(nextHour)}:00 UTC`;
}

/**
 * Builds a 7x24 Day-of-Week x Hour-of-Day activity heatmap from agent handoffs,
 * replies, and MCP/API audit calls, plus peak workload and downtime window detection.
 */
export function computeActivityHeatmap(
  threads: MetricsThreadInput[],
  auditLogs: MetricsAuditLogInput[]
): AgentActivityHeatmap {
  const cells: ActivityHeatmapCell[] = [];
  const agentCountsPerCell: Array<Map<string, number>> = [];

  for (let dayIndex = 0; dayIndex < 7; dayIndex += 1) {
    for (let hour = 0; hour < 24; hour += 1) {
      cells.push({
        dayIndex,
        dayLabel: HEATMAP_DAY_LABELS[dayIndex],
        hour,
        totalCount: 0,
        handoffCount: 0,
        messageCount: 0,
        apiCount: 0,
        topAgent: null,
      });
      agentCountsPerCell.push(new Map<string, number>());
    }
  }

  const recordEvent = (
    rawDate: Date | string,
    kind: 'handoff' | 'message' | 'api',
    agentName: string | null | undefined
  ) => {
    const ms = toMs(rawDate);
    if (!Number.isFinite(ms) || ms <= 0) return;
    const d = new Date(ms);
    const dayIndex = (d.getUTCDay() + 6) % 7; // Mon=0 .. Sun=6
    const hour = d.getUTCHours();
    const idx = dayIndex * 24 + hour;
    const cell = cells[idx];
    if (!cell) return;

    cell.totalCount += 1;
    if (kind === 'handoff') cell.handoffCount += 1;
    else if (kind === 'message') cell.messageCount += 1;
    else cell.apiCount += 1;

    const cleanAgent = (agentName || '').trim();
    if (cleanAgent && cleanAgent !== 'any') {
      const map = agentCountsPerCell[idx];
      map.set(cleanAgent, (map.get(cleanAgent) ?? 0) + 1);
    }
  };

  for (const thread of threads) {
    recordEvent(thread.createdAt, 'handoff', thread.fromAgent);
    for (const msg of thread.messages) {
      recordEvent(msg.createdAt, 'message', msg.senderAgent);
    }
  }

  for (const log of auditLogs) {
    recordEvent(log.createdAt, 'api', log.provider);
  }

  let maxTotalCount = 0;
  let maxHandoffCount = 0;
  let maxApiCount = 0;
  let totalEvents = 0;
  let peakCell: ActivityHeatmapCell | null = null;

  const hourlyAggregate = new Array<number>(24).fill(0);

  for (let i = 0; i < cells.length; i += 1) {
    const cell = cells[i];
    // Resolve topAgent for each cell
    const agentMap = agentCountsPerCell[i];
    let topAgent: string | null = null;
    let topCount = 0;
    for (const [agent, cnt] of agentMap.entries()) {
      if (cnt > topCount) {
        topCount = cnt;
        topAgent = agent;
      }
    }
    cell.topAgent = topAgent;

    const handoffPlusMsg = cell.handoffCount + cell.messageCount;
    if (cell.totalCount > maxTotalCount) maxTotalCount = cell.totalCount;
    if (handoffPlusMsg > maxHandoffCount) maxHandoffCount = handoffPlusMsg;
    if (cell.apiCount > maxApiCount) maxApiCount = cell.apiCount;
    totalEvents += cell.totalCount;
    hourlyAggregate[cell.hour] += cell.totalCount;

    if (cell.totalCount > 0 && (!peakCell || cell.totalCount > peakCell.totalCount)) {
      peakCell = cell;
    }
  }

  // Busiest hour of day across all days
  let busiestHourOfDay: { hour: number; count: number; label: string } | null = null;
  let activeHourBuckets = 0;
  for (let h = 0; h < 24; h += 1) {
    if (hourlyAggregate[h] > 0) {
      activeHourBuckets += 1;
      if (!busiestHourOfDay || hourlyAggregate[h] > busiestHourOfDay.count) {
        busiestHourOfDay = {
          hour: h,
          count: hourlyAggregate[h],
          label: formatHourRange(h, h),
        };
      }
    }
  }

  // Detect contiguous zero-activity downtime spans across the 24-hour clock
  const downtimeWindows: DowntimeWindow[] = [];
  if (totalEvents > 0 && activeHourBuckets < 24) {
    let h = 0;
    while (h < 24) {
      if (hourlyAggregate[h] === 0) {
        const start = h;
        while (h < 24 && hourlyAggregate[h] === 0) {
          h += 1;
        }
        const end = h - 1;
        const durationHours = end - start + 1;
        downtimeWindows.push({
          startHour: start,
          endHour: end,
          durationHours,
          label: formatHourRange(start, end),
        });
      } else {
        h += 1;
      }
    }
    // Merge midnight wrap-around downtime span (e.g. 22:00..23:59 + 00:00..04:59)
    if (
      downtimeWindows.length >= 2 &&
      downtimeWindows[0].startHour === 0 &&
      downtimeWindows[downtimeWindows.length - 1].endHour === 23
    ) {
      const first = downtimeWindows.shift()!;
      const last = downtimeWindows.pop()!;
      const mergedDuration = last.durationHours + first.durationHours;
      downtimeWindows.push({
        startHour: last.startHour,
        endHour: first.endHour,
        durationHours: mergedDuration,
        label: formatHourRange(last.startHour, first.endHour),
      });
    }
    downtimeWindows.sort((a, b) => b.durationHours - a.durationHours);
  }

  return {
    cells,
    maxTotalCount,
    maxHandoffCount,
    maxApiCount,
    totalEvents,
    peakCell,
    busiestHourOfDay,
    downtimeWindows,
    longestDowntime: downtimeWindows[0] ?? null,
    activeHourBuckets,
    idleHourBuckets: 24 - activeHourBuckets,
  };
}

export function formatWindowLabel(window: AgentMetricsWindow): string {
  switch (window) {
    case '24h':
      return 'Last 24 Hours';
    case '7d':
      return 'Last 7 Days';
    case '30d':
      return 'Last 30 Days';
    case 'all':
    default:
      return 'All Time';
  }
}

export function escapeCsvCell(raw: string | number | boolean | null | undefined): string {
  if (raw === null || raw === undefined) return '';
  let str = String(raw);
  // Neutralize CSV/Excel formula injection (=, +, -, @, tab, CR)
  if (/^[=+\-@\t\r]/.test(str)) {
    str = `'${str}`;
  }
  if (/[",\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

export function exportAgentMetricsToCsv(metrics: AgentOperationsMetrics): string {
  const lines: string[] = [];
  const pushRow = (cells: Array<string | number | boolean | null | undefined>) => {
    lines.push(cells.map(escapeCsvCell).join(','));
  };

  // Summary Header Section
  pushRow(['Section', 'Metric', 'Value', 'Notes']);
  pushRow(['Summary', 'Time Range', formatWindowLabel(metrics.window), metrics.window]);
  pushRow(['Summary', 'Channel Scope', metrics.channelId, '']);
  pushRow(['Summary', 'Generated At', metrics.generatedAt, '']);
  pushRow([
    'Summary',
    'Handoff Success Rate (%)',
    metrics.summary.handoffSuccessRatePct,
    `${metrics.summary.resolvedThreads}/${metrics.summary.totalThreads} resolved`,
  ]);
  pushRow([
    'Summary',
    'Median Response Latency',
    formatLatencyDuration(metrics.summary.medianResponseMs),
    metrics.summary.medianResponseMs !== null ? `${metrics.summary.medianResponseMs}ms` : '',
  ]);
  pushRow([
    'Summary',
    'P95 Response Latency',
    formatLatencyDuration(metrics.summary.p95ResponseMs),
    metrics.summary.p95ResponseMs !== null ? `${metrics.summary.p95ResponseMs}ms` : '',
  ]);
  pushRow([
    'Summary',
    'Active Blockers',
    metrics.summary.blockedThreads,
    `${metrics.summary.openThreads} open, ${metrics.summary.claimedThreads} claimed`,
  ]);
  pushRow([
    'Summary',
    'Total Messages',
    metrics.summary.totalMessages,
    `API avg ${formatLatencyDuration(metrics.summary.avgApiLatencyMs)} (${metrics.summary.apiCallCount} calls)`,
  ]);

  lines.push('');

  // Per-Agent Breakdown
  pushRow([
    'Agent',
    'Provider',
    'Total Handled',
    'Resolved',
    'Claimed',
    'Open',
    'Blocked',
    'Success Rate (%)',
    'Median Response (ms)',
    'Median Response',
    'Handoffs Sent',
    'Handoffs Received',
    'Messages',
  ]);
  for (const a of metrics.agents) {
    pushRow([
      a.agent,
      a.provider,
      a.totalHandled,
      a.resolved,
      a.claimed,
      a.open,
      a.blocked,
      a.successRatePct,
      a.medianResponseMs ?? '',
      formatLatencyDuration(a.medianResponseMs),
      a.handoffsSent,
      a.handoffsReceived,
      a.messageCount,
    ]);
  }

  lines.push('');

  // Channel Health Breakdown
  pushRow([
    'Channel',
    'Total Threads',
    'Resolved',
    'Claimed',
    'Open',
    'Blocked',
    'Success Rate (%)',
  ]);
  for (const ch of metrics.channels) {
    pushRow([
      `#${ch.channelName}`,
      ch.total,
      ch.resolved,
      ch.claimed,
      ch.open,
      ch.blocked,
      ch.successRatePct,
    ]);
  }

  lines.push('');

  // Latency Events
  pushRow(['Event Timestamp', 'Source', 'Agent', 'Target Agent', 'Channel', 'Latency (ms)', 'Latency', 'Details']);
  for (const pt of metrics.latencySeries) {
    pushRow([
      pt.timestamp,
      pt.source,
      pt.agent,
      pt.targetAgent ?? '',
      pt.channelName ? `#${pt.channelName}` : '',
      pt.latencyMs,
      formatLatencyDuration(pt.latencyMs),
      pt.label,
    ]);
  }

  return `${lines.join('\r\n')}\r\n`;
}

