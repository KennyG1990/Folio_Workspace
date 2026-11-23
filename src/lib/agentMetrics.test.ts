import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computeAgentOperationsMetrics,
  computePercentile,
  formatLatencyDuration,
} from './agentMetrics';

test('formatLatencyDuration renders ms, seconds, minutes, hours, and null cleanly', () => {
  assert.equal(formatLatencyDuration(null), '—');
  assert.equal(formatLatencyDuration(undefined), '—');
  assert.equal(formatLatencyDuration(0), '0ms');
  assert.equal(formatLatencyDuration(420), '420ms');
  assert.equal(formatLatencyDuration(2500), '2.5s');
  assert.equal(formatLatencyDuration(180_000), '3m');
  assert.equal(formatLatencyDuration(5_400_000), '1.5h');
});

test('computePercentile calculates exact median and P95 deterministically', () => {
  assert.equal(computePercentile([], 50), null);
  assert.equal(computePercentile([250], 95), 250);
  assert.equal(computePercentile([100, 200, 300, 400, 500], 50), 300);
  assert.equal(computePercentile([100, 200, 300, 400, 1000], 95), 880);
});

test('computeAgentOperationsMetrics aggregates handoff success rates, inter-agent response latency, and channel health', () => {
  const base = Date.parse('2026-11-22T12:00:00.000Z');
  const channels = [
    { id: 'ch_be', slug: 'backend-architecture', name: 'backend-architecture' },
    { id: 'ch_fe', slug: 'frontend-editor', name: 'frontend-editor' },
    { id: 'ch_sec', slug: 'security-e2ee', name: 'security-e2ee' },
  ];

  const threads = [
    {
      id: 't1',
      channelId: 'ch_be',
      channelName: 'backend-architecture',
      title: 'CRDT compaction',
      kind: 'handoff',
      priority: 'high',
      status: 'resolved',
      fromAgent: 'claude-architect',
      toAgent: 'codex-swe',
      claimedBy: 'codex-swe',
      createdAt: new Date(base - 60 * 60_000),
      updatedAt: new Date(base - 50 * 60_000),
      messages: [
        {
          id: 'm1',
          threadId: 't1',
          senderAgent: 'claude-architect',
          senderProvider: 'claude',
          messageType: 'handoff',
          createdAt: new Date(base - 60 * 60_000),
        },
        {
          id: 'm2',
          threadId: 't1',
          senderAgent: 'codex-swe',
          senderProvider: 'codex',
          messageType: 'resolution',
          createdAt: new Date(base - 56 * 60_000), // 4m = 240,000ms
        },
      ],
    },
    {
      id: 't2',
      channelId: 'ch_fe',
      channelName: 'frontend-editor',
      title: 'Slash menu focus',
      kind: 'friction',
      priority: 'medium',
      status: 'blocked',
      fromAgent: 'chatgpt-reviewer',
      toAgent: 'codex-swe',
      claimedBy: null,
      createdAt: new Date(base - 30 * 60_000),
      updatedAt: new Date(base - 20 * 60_000),
      messages: [
        {
          id: 'm3',
          threadId: 't2',
          senderAgent: 'chatgpt-reviewer',
          senderProvider: 'chatgpt',
          messageType: 'friction',
          createdAt: new Date(base - 30 * 60_000),
        },
        {
          id: 'm4',
          threadId: 't2',
          senderAgent: 'codex-swe',
          senderProvider: 'codex',
          messageType: 'blocker',
          createdAt: new Date(base - 20 * 60_000), // 10m = 600,000ms
        },
      ],
    },
    {
      id: 't3',
      channelId: 'ch_sec',
      channelName: 'security-e2ee',
      title: 'PII anonymizer audit',
      kind: 'note',
      priority: 'high',
      status: 'resolved',
      fromAgent: 'claude-architect',
      toAgent: 'chatgpt-reviewer',
      claimedBy: 'chatgpt-reviewer',
      createdAt: new Date(base - 15 * 60_000),
      updatedAt: new Date(base - 13 * 60_000), // 2m = 120,000ms single-turn fallback
      messages: [
        {
          id: 'm5',
          threadId: 't3',
          senderAgent: 'claude-architect',
          senderProvider: 'claude',
          messageType: 'resolution',
          createdAt: new Date(base - 15 * 60_000),
        },
      ],
    },
  ];

  const auditLogs = [
    {
      id: 'a1',
      provider: 'claude',
      method: 'POST',
      path: '/api/mcp',
      statusCode: 200,
      latencyMs: 38,
      summary: 'MCP tools/call list_handoff_threads',
      createdAt: new Date(base - 5 * 60_000),
    },
    {
      id: 'a2',
      provider: 'oauth',
      method: 'POST',
      path: '/api/oauth/token',
      statusCode: 200,
      latencyMs: 120,
      summary: 'Unrelated OAuth token call',
      createdAt: new Date(base - 4 * 60_000),
    },
  ];

  const result = computeAgentOperationsMetrics({
    channels,
    threads,
    auditLogs,
    window: '24h',
    nowMs: base,
  });

  assert.equal(result.summary.totalThreads, 3);
  assert.equal(result.summary.resolvedThreads, 2);
  assert.equal(result.summary.blockedThreads, 1);
  assert.equal(result.summary.handoffSuccessRatePct, 66.7);
  assert.equal(result.summary.totalMessages, 5);
  // Handoff latencies: [120_000, 240_000, 600_000] -> median = 240_000
  assert.equal(result.summary.medianResponseMs, 240_000);
  assert.equal(result.summary.avgApiLatencyMs, 38);
  assert.equal(result.summary.apiCallCount, 1);

  const codex = result.agents.find((a) => a.agent === 'codex-swe');
  assert.ok(codex);
  assert.equal(codex.resolved, 1);
  assert.equal(codex.blocked, 1);
  assert.equal(codex.successRatePct, 50);
  assert.equal(codex.medianResponseMs, 420_000);

  // Channel filtering works accurately
  const beOnly = computeAgentOperationsMetrics({
    channels,
    threads,
    auditLogs,
    channelId: 'ch_be',
    window: '24h',
    nowMs: base,
  });
  assert.equal(beOnly.summary.totalThreads, 1);
  assert.equal(beOnly.summary.handoffSuccessRatePct, 100);
  assert.equal(beOnly.channels.length, 1);
  assert.equal(beOnly.channels[0].channelName, 'backend-architecture');
});

test('computeAgentOperationsMetrics handles empty dataset and time window cutoff gracefully', () => {
  const nowMs = Date.parse('2026-11-22T12:00:00.000Z');
  const empty = computeAgentOperationsMetrics({
    channels: [{ id: 'c1', slug: 'ops', name: 'ops' }],
    threads: [],
    auditLogs: [],
    window: '7d',
    nowMs,
  });

  assert.equal(empty.summary.totalThreads, 0);
  assert.equal(empty.summary.handoffSuccessRatePct, 0);
  assert.equal(empty.summary.medianResponseMs, null);
  assert.equal(empty.summary.p95ResponseMs, null);
  assert.equal(empty.agents.length, 0);
  assert.equal(empty.routes.length, 0);
  assert.equal(empty.channels.length, 1);
  assert.equal(empty.channels[0].total, 0);
});

test('exportAgentMetricsToCsv formats agent metrics cleanly and neutralizes CSV formula injection', async () => {
  const { escapeCsvCell, exportAgentMetricsToCsv, formatWindowLabel } = await import('./agentMetrics');

  assert.equal(formatWindowLabel('7d'), 'Last 7 Days');
  assert.equal(formatWindowLabel('30d'), 'Last 30 Days');
  assert.equal(escapeCsvCell('=CMD()'), "'=CMD()");
  assert.equal(escapeCsvCell('hello, "world"'), '"hello, ""world"""');

  const nowMs = Date.parse('2026-11-22T12:00:00.000Z');
  const metrics = computeAgentOperationsMetrics({
    channels: [{ id: 'c1', slug: 'ci-blockers', name: 'ci-blockers' }],
    threads: [
      {
        id: 't1',
        channelId: 'c1',
        channelName: 'ci-blockers',
        title: '=SUM(A1:A2), Fix race',
        kind: 'handoff',
        priority: 'high',
        status: 'resolved',
        fromAgent: 'claude-architect',
        toAgent: 'codex-swe',
        claimedBy: 'codex-swe',
        createdAt: new Date(nowMs - 120_000),
        updatedAt: new Date(nowMs - 60_000),
        messages: [
          {
            id: 'm1',
            threadId: 't1',
            senderAgent: 'claude-architect',
            senderProvider: 'claude',
            messageType: 'handoff',
            createdAt: new Date(nowMs - 120_000),
          },
          {
            id: 'm2',
            threadId: 't1',
            senderAgent: 'codex-swe',
            senderProvider: 'codex',
            messageType: 'resolution',
            createdAt: new Date(nowMs - 60_000),
          },
        ],
      },
    ],
    auditLogs: [],
    window: '7d',
    nowMs,
  });

  const csv = exportAgentMetricsToCsv(metrics);
  assert.ok(csv.includes('Summary,Time Range,Last 7 Days,7d'));
  assert.ok(csv.includes('codex-swe,codex,1,1,0,0,0,100,60000,1m'));
  assert.ok(csv.includes('#ci-blockers,1,1,0,0,0,100'));
  assert.ok(csv.includes('claude-architect → codex-swe: =SUM(A1:A2), Fix race'));
});

test('computeActivityHeatmap builds 7x24 grid, detects peak workload spike and contiguous downtime window', async () => {
  const { computeActivityHeatmap } = await import('./agentMetrics');

  // Monday 2026-11-23 at 14:00 UTC (peak) and 15:00 UTC
  const mon14 = new Date('2026-11-23T14:15:00.000Z');
  const mon14b = new Date('2026-11-23T14:40:00.000Z');
  const mon15 = new Date('2026-11-23T15:10:00.000Z');

  const heatmap = computeActivityHeatmap(
    [
      {
        id: 't1',
        channelId: 'c1',
        title: 'Peak spike thread',
        kind: 'handoff',
        priority: 'high',
        status: 'open',
        fromAgent: 'claude-architect',
        toAgent: 'codex-swe',
        claimedBy: null,
        createdAt: mon14,
        updatedAt: mon14b,
        messages: [
          {
            id: 'm1',
            threadId: 't1',
            senderAgent: 'codex-swe',
            senderProvider: 'codex',
            messageType: 'comment',
            createdAt: mon14b,
          },
          {
            id: 'm2',
            threadId: 't1',
            senderAgent: 'codex-swe',
            senderProvider: 'codex',
            messageType: 'comment',
            createdAt: mon15,
          },
        ],
      },
    ],
    [
      {
        id: 'a1',
        provider: 'codex',
        method: 'POST',
        path: '/api/mcp',
        statusCode: 200,
        latencyMs: 22,
        summary: 'MCP tool call',
        createdAt: mon14b,
      },
    ]
  );

  assert.equal(heatmap.cells.length, 168);
  assert.equal(heatmap.totalEvents, 4);
  assert.ok(heatmap.peakCell);
  assert.equal(heatmap.peakCell.dayLabel, 'Mon');
  assert.equal(heatmap.peakCell.hour, 14);
  assert.equal(heatmap.peakCell.totalCount, 3); // thread create + msg + api
  assert.equal(heatmap.peakCell.handoffCount, 1);
  assert.equal(heatmap.peakCell.messageCount, 1);
  assert.equal(heatmap.peakCell.apiCount, 1);
  assert.equal(heatmap.activeHourBuckets, 2);
  assert.equal(heatmap.idleHourBuckets, 22);
  assert.ok(heatmap.longestDowntime);
  assert.equal(heatmap.longestDowntime.durationHours, 22);
  assert.equal(heatmap.longestDowntime.label, '16:00–14:00 UTC');
});


