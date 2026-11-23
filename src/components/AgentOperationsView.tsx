import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import * as d3 from 'd3';
import {
  AlertTriangle,
  ArrowRight,
  ArrowUpRight,
  Check,
  Clock,
  Download,
  MessageSquarePlus,
  RefreshCw,
} from 'lucide-react';
import type {
  ActivityHeatmapCell,
  AgentActivityHeatmap,
  AgentChannelRecord,
  AgentMetricsWindow,
  AgentOperationsMetrics,
  AgentPerformanceStat,
  ChannelHealthStat,
  LatencyDataPoint,
} from '../types/notion';
import {
  computePercentile,
  exportAgentMetricsToCsv,
  formatLatencyDuration,
  formatWindowLabel,
} from '../lib/agentMetrics';

interface AgentOperationsViewProps {
  channels: AgentChannelRecord[];
  selectedChannelId: string;
  wsEventTick: number;
  onSelectChannelId: (channelId: string) => void;
  onDrillDownChannel: (channelId: string) => void;
  onDrillDownAgent: (agent: string) => void;
  onCreateNewHandoff: () => void;
}

interface ChartTheme {
  dark: boolean;
  textPrimary: string;
  textMuted: string;
  grid: string;
  axisLine: string;
  resolved: string;
  claimed: string;
  open: string;
  blocked: string;
  api: string;
  surfaceBg: string;
}

function readIsDark(): boolean {
  if (typeof document === 'undefined') return false;
  return document.documentElement.classList.contains('dark');
}

function useChartTheme(): ChartTheme {
  const [dark, setDark] = useState<boolean>(readIsDark);

  useEffect(() => {
    if (typeof document === 'undefined') return;
    const observer = new MutationObserver(() => {
      setDark(readIsDark());
    });
    observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['class'],
    });
    return () => observer.disconnect();
  }, []);

  return useMemo(
    () =>
      dark
        ? {
            dark: true,
            textPrimary: '#E6E5E1',
            textMuted: '#9B9A97',
            grid: 'rgba(255,255,255,0.08)',
            axisLine: 'rgba(255,255,255,0.14)',
            resolved: '#22C55E',
            claimed: '#529CCA',
            open: '#F59E0B',
            blocked: '#EF4444',
            api: '#A78BFA',
            surfaceBg: '#191919',
          }
        : {
            dark: false,
            textPrimary: '#37352F',
            textMuted: '#787774',
            grid: 'rgba(55,53,47,0.08)',
            axisLine: 'rgba(55,53,47,0.16)',
            resolved: '#16A34A',
            claimed: '#2383E2',
            open: '#D97706',
            blocked: '#DC2626',
            api: '#7C3AED',
            surfaceBg: '#FFFFFF',
          },
    [dark]
  );
}

function useContainerWidth(ref: React.RefObject<HTMLDivElement | null>, fallback = 520): number {
  const [width, setWidth] = useState<number>(fallback);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const update = () => {
      const next = Math.floor(el.getBoundingClientRect().width);
      if (next > 0) setWidth(next);
    };
    update();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(() => update());
    ro.observe(el);
    return () => ro.disconnect();
  }, [ref]);

  return width;
}

// ---------------------------------------------------------------------------
// D3 Chart 1: Horizontal Stacked Bar — Agent Handoff Outcomes & Success Rate
// ---------------------------------------------------------------------------
function HandoffSuccessChart({
  agents,
  theme,
  onSelectAgent,
}: {
  agents: AgentPerformanceStat[];
  theme: ChartTheme;
  onSelectAgent: (agent: string) => void;
}) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const svgRef = useRef<SVGSVGElement | null>(null);
  const width = useContainerWidth(containerRef, 520);
  const [hovered, setHovered] = useState<{
    stat: AgentPerformanceStat;
    x: number;
    y: number;
  } | null>(null);

  const visibleAgents = useMemo(() => agents.slice(0, 7), [agents]);
  const height = Math.max(196, visibleAgents.length * 40 + 48);

  useEffect(() => {
    const svgEl = svgRef.current;
    if (!svgEl || visibleAgents.length === 0) return;

    const svg = d3.select(svgEl);
    svg.selectAll('*').remove();

    const leftMargin = Math.min(148, Math.max(112, Math.floor(width * 0.28)));
    const rightMargin = 86;
    const topMargin = 10;
    const bottomMargin = 28;
    const innerW = Math.max(120, width - leftMargin - rightMargin);
    const innerH = Math.max(80, height - topMargin - bottomMargin);

    const g = svg.append('g').attr('transform', `translate(${leftMargin},${topMargin})`);

    const maxTotal = Math.max(
      1,
      d3.max(visibleAgents, (d) => d.totalHandled) ?? 1
    );

    const x = d3.scaleLinear().domain([0, maxTotal]).nice().range([0, innerW]);
    const y = d3
      .scaleBand<string>()
      .domain(visibleAgents.map((d) => d.agent))
      .range([0, innerH])
      .padding(0.32);

    // Vertical subtle gridlines
    const tickCount = Math.min(5, Math.max(2, maxTotal));
    g.append('g')
      .attr('class', 'grid')
      .call(
        d3
          .axisBottom(x)
          .ticks(tickCount)
          .tickSize(innerH)
          .tickFormat(() => '')
      )
      .call((sel) => sel.select('.domain').remove())
      .call((sel) =>
        sel
          .selectAll('line')
          .attr('stroke', theme.grid)
          .attr('stroke-dasharray', '2,3')
      );

    // Stacked series
    const keys = ['resolved', 'claimed', 'open', 'blocked'] as const;
    const colorMap: Record<(typeof keys)[number], string> = {
      resolved: theme.resolved,
      claimed: theme.claimed,
      open: theme.open,
      blocked: theme.blocked,
    };

    const stackGen = d3
      .stack<AgentPerformanceStat>()
      .keys(keys as unknown as string[]);
    const series = stackGen(visibleAgents);

    const seriesGroups = g
      .selectAll('g.series')
      .data(series)
      .join('g')
      .attr('class', 'series')
      .attr('fill', (d) => colorMap[d.key as (typeof keys)[number]]);

    seriesGroups
      .selectAll('rect')
      .data((d) => d)
      .join('rect')
      .attr('x', (d) => x(d[0]))
      .attr('y', (d) => y(d.data.agent) ?? 0)
      .attr('width', (d) => Math.max(0, x(d[1]) - x(d[0])))
      .attr('height', y.bandwidth())
      .attr('rx', 2)
      .style('cursor', 'pointer')
      .on('mouseenter', function (event, d) {
        d3.select(this).attr('opacity', 0.85);
        const rect = containerRef.current?.getBoundingClientRect();
        if (rect) {
          setHovered({
            stat: d.data,
            x: event.clientX - rect.left,
            y: event.clientY - rect.top,
          });
        }
      })
      .on('mousemove', function (event, d) {
        const rect = containerRef.current?.getBoundingClientRect();
        if (rect) {
          setHovered({
            stat: d.data,
            x: event.clientX - rect.left,
            y: event.clientY - rect.top,
          });
        }
      })
      .on('mouseleave', function () {
        d3.select(this).attr('opacity', 1);
        setHovered(null);
      })
      .on('click', (_event, d) => {
        onSelectAgent(d.data.agent);
      });

    // Right-aligned success rate & ratio annotations
    g.selectAll('text.rate-label')
      .data(visibleAgents)
      .join('text')
      .attr('class', 'rate-label')
      .attr('x', innerW + 10)
      .attr('y', (d) => (y(d.agent) ?? 0) + y.bandwidth() / 2)
      .attr('dy', '0.35em')
      .attr('fill', theme.textPrimary)
      .style('font-family', 'ui-monospace, SFMono-Regular, Menlo, monospace')
      .style('font-size', '11px')
      .style('font-variant-numeric', 'tabular-nums')
      .text((d) => `${Math.round(d.successRatePct)}% (${d.resolved}/${d.totalHandled})`);

    // Y axis (agent labels)
    g.append('g')
      .call(d3.axisLeft(y).tickSize(0).tickPadding(10))
      .call((sel) => sel.select('.domain').attr('stroke', theme.axisLine))
      .call((sel) =>
        sel
          .selectAll('text')
          .attr('fill', theme.textPrimary)
          .style('font-family', 'ui-monospace, SFMono-Regular, Menlo, monospace')
          .style('font-size', '11.5px')
          .style('cursor', 'pointer')
          .text((val) => {
            const s = String(val);
            return s.length > 18 ? `${s.slice(0, 17)}…` : s;
          })
          .on('click', (_event, val) => onSelectAgent(String(val)))
      );

    // X axis
    g.append('g')
      .attr('transform', `translate(0,${innerH})`)
      .call(
        d3
          .axisBottom(x)
          .ticks(tickCount)
          .tickFormat((d) => (Number.isInteger(Number(d)) ? String(d) : ''))
      )
      .call((sel) => sel.select('.domain').attr('stroke', theme.axisLine))
      .call((sel) => sel.selectAll('line').attr('stroke', theme.axisLine))
      .call((sel) =>
        sel
          .selectAll('text')
          .attr('fill', theme.textMuted)
          .style('font-family', 'ui-monospace, SFMono-Regular, Menlo, monospace')
          .style('font-size', '10.5px')
      );
  }, [height, onSelectAgent, theme, visibleAgents, width]);

  if (visibleAgents.length === 0) {
    return (
      <div className="flex h-[196px] items-center justify-center text-xs text-[#787774] dark:text-[#9B9A97]">
        No agent handoffs recorded in the selected scope.
      </div>
    );
  }

  return (
    <div ref={containerRef} className="relative w-full">
      <svg
        ref={svgRef}
        data-testid="d3-handoff-success-chart"
        width={width}
        height={height}
        role="img"
        aria-label="Handoff success rate and outcome breakdown by agent"
        className="block overflow-visible"
      />
      {hovered && (
        <div
          className="pointer-events-none absolute z-20 w-52 rounded-md border border-black/[0.12] bg-white px-3 py-2 text-[11px] shadow-lg dark:border-white/[0.15] dark:bg-[#252525]"
          style={{
            left: Math.min(Math.max(8, hovered.x + 12), Math.max(8, width - 220)),
            top: Math.max(4, hovered.y - 64),
          }}
        >
          <div className="font-mono font-semibold text-[#37352F] dark:text-white">
            {hovered.stat.agent}
          </div>
          <div className="mt-1 grid grid-cols-2 gap-x-3 gap-y-0.5 font-mono tabular-nums text-[#5A5852] dark:text-[#C5C4C0]">
            <span>Success:</span>
            <span className="text-right font-semibold text-[#37352F] dark:text-white">
              {hovered.stat.successRatePct}%
            </span>
            <span>Resolved:</span>
            <span className="text-right text-emerald-600 dark:text-emerald-400">
              {hovered.stat.resolved}
            </span>
            <span>Claimed:</span>
            <span className="text-right text-[#2383E2] dark:text-[#68A8F0]">
              {hovered.stat.claimed}
            </span>
            <span>Open / Blocked:</span>
            <span className="text-right">
              {hovered.stat.open} / {hovered.stat.blocked}
            </span>
            <span>Median latency:</span>
            <span className="text-right">
              {formatLatencyDuration(hovered.stat.medianResponseMs)}
            </span>
          </div>
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// D3 Chart 2: Area + Line + Scatter — Response & API Latency Trend
// ---------------------------------------------------------------------------
function ResponseLatencyChart({
  series,
  windowFilter,
  theme,
}: {
  series: LatencyDataPoint[];
  windowFilter: AgentMetricsWindow;
  theme: ChartTheme;
}) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const svgRef = useRef<SVGSVGElement | null>(null);
  const width = useContainerWidth(containerRef, 520);
  const [sourceFilter, setSourceFilter] = useState<'all' | 'handoff' | 'api'>('all');
  const [hovered, setHovered] = useState<{
    point: LatencyDataPoint;
    x: number;
    y: number;
  } | null>(null);

  const points = useMemo(() => {
    const filtered =
      sourceFilter === 'all' ? series : series.filter((p) => p.source === sourceFilter);
    return filtered.slice(-30);
  }, [series, sourceFilter]);

  const medianMs = useMemo(
    () => computePercentile(points.map((p) => p.latencyMs), 50),
    [points]
  );

  const height = 212;

  useEffect(() => {
    const svgEl = svgRef.current;
    if (!svgEl || points.length === 0) return;

    const svg = d3.select(svgEl);
    svg.selectAll('*').remove();

    const leftMargin = 58;
    const rightMargin = 20;
    const topMargin = 16;
    const bottomMargin = 32;
    const innerW = Math.max(120, width - leftMargin - rightMargin);
    const innerH = Math.max(80, height - topMargin - bottomMargin);

    const g = svg.append('g').attr('transform', `translate(${leftMargin},${topMargin})`);

    const maxY = Math.max(10, (d3.max(points, (d) => d.latencyMs) ?? 10) * 1.18);
    const x = d3
      .scaleLinear()
      .domain([0, Math.max(1, points.length - 1)])
      .range([points.length === 1 ? innerW / 2 : 6, points.length === 1 ? innerW / 2 : innerW - 6]);
    const y = d3.scaleLinear().domain([0, maxY]).nice().range([innerH, 0]);

    // Horizontal gridlines
    g.append('g')
      .call(
        d3
          .axisLeft(y)
          .ticks(4)
          .tickSize(-innerW)
          .tickFormat(() => '')
      )
      .call((sel) => sel.select('.domain').remove())
      .call((sel) =>
        sel
          .selectAll('line')
          .attr('stroke', theme.grid)
          .attr('stroke-dasharray', '2,3')
      );

    // Area + line when >= 2 points
    if (points.length >= 2) {
      const areaGen = d3
        .area<LatencyDataPoint>()
        .x((_d, i) => x(i))
        .y0(innerH)
        .y1((d) => y(d.latencyMs))
        .curve(d3.curveMonotoneX);

      const lineGen = d3
        .line<LatencyDataPoint>()
        .x((_d, i) => x(i))
        .y((d) => y(d.latencyMs))
        .curve(d3.curveMonotoneX);

      const strokeColor = sourceFilter === 'api' ? theme.api : theme.claimed;

      g.append('path')
        .datum(points)
        .attr('fill', strokeColor)
        .attr('fill-opacity', theme.dark ? 0.14 : 0.1)
        .attr('d', areaGen);

      g.append('path')
        .datum(points)
        .attr('fill', 'none')
        .attr('stroke', strokeColor)
        .attr('stroke-width', 2)
        .attr('d', lineGen);
    }

    // Median reference line
    if (medianMs !== null) {
      const medY = y(medianMs);
      g.append('line')
        .attr('x1', 0)
        .attr('x2', innerW)
        .attr('y1', medY)
        .attr('y2', medY)
        .attr('stroke', theme.open)
        .attr('stroke-width', 1.25)
        .attr('stroke-dasharray', '4,4');

      g.append('text')
        .attr('x', innerW - 10)
        .attr('y', medY > innerH - 22 ? Math.max(12, medY - 12) : Math.max(12, medY - 6))
        .attr('text-anchor', 'end')
        .attr('fill', theme.open)
        .attr('stroke', theme.surfaceBg)
        .attr('stroke-width', 3)
        .attr('paint-order', 'stroke')
        .style('font-family', 'ui-monospace, SFMono-Regular, Menlo, monospace')
        .style('font-size', '10px')
        .text(`Median ${formatLatencyDuration(medianMs)}`);
    }

    // Interactive data point circles
    g.selectAll('circle.latency-pt')
      .data(points)
      .join('circle')
      .attr('class', 'latency-pt')
      .attr('cx', (_d, i) => x(i))
      .attr('cy', (d) => y(d.latencyMs))
      .attr('r', 4.5)
      .attr('fill', (d) => (d.source === 'api' ? theme.api : theme.claimed))
      .attr('stroke', theme.surfaceBg)
      .attr('stroke-width', 1.75)
      .style('cursor', 'pointer')
      .on('mouseenter', function (event, d) {
        d3.select(this).attr('r', 6.5);
        const rect = containerRef.current?.getBoundingClientRect();
        if (rect) {
          setHovered({
            point: d,
            x: event.clientX - rect.left,
            y: event.clientY - rect.top,
          });
        }
      })
      .on('mousemove', function (event, d) {
        const rect = containerRef.current?.getBoundingClientRect();
        if (rect) {
          setHovered({
            point: d,
            x: event.clientX - rect.left,
            y: event.clientY - rect.top,
          });
        }
      })
      .on('mouseleave', function () {
        d3.select(this).attr('r', 4.5);
        setHovered(null);
      });

    // Y axis with dynamic latency unit formatting
    g.append('g')
      .call(
        d3
          .axisLeft(y)
          .ticks(4)
          .tickFormat((val) => formatLatencyDuration(Number(val)))
      )
      .call((sel) => sel.select('.domain').attr('stroke', theme.axisLine))
      .call((sel) => sel.selectAll('line').attr('stroke', theme.axisLine))
      .call((sel) =>
        sel
          .selectAll('text')
          .attr('fill', theme.textMuted)
          .style('font-family', 'ui-monospace, SFMono-Regular, Menlo, monospace')
          .style('font-size', '10.5px')
      );

    // X axis with clean sparse time labels
    const tickIndices: number[] =
      points.length <= 4
        ? points.map((_, idx) => idx)
        : [0, Math.floor((points.length - 1) / 2), points.length - 1];

    g.append('g')
      .attr('transform', `translate(0,${innerH})`)
      .call(
        d3
          .axisBottom(x)
          .tickValues(tickIndices)
          .tickFormat((idx) => {
            const pt = points[Number(idx)];
            if (!pt) return '';
            const dt = new Date(pt.timestamp);
            if (windowFilter === '24h') {
              return dt.toLocaleTimeString([], {
                hour: '2-digit',
                minute: '2-digit',
              });
            }
            return dt.toLocaleDateString([], {
              month: 'short',
              day: 'numeric',
            }) + ' ' + dt.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
          })
      )
      .call((sel) => sel.select('.domain').attr('stroke', theme.axisLine))
      .call((sel) => sel.selectAll('line').attr('stroke', theme.axisLine))
      .call((sel) =>
        sel
          .selectAll('text')
          .attr('fill', theme.textMuted)
          .style('font-family', 'ui-monospace, SFMono-Regular, Menlo, monospace')
          .style('font-size', '10.5px')
      );
  }, [height, medianMs, points, sourceFilter, theme, width, windowFilter]);

  return (
    <div className="flex flex-col">
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-3 text-[11px] text-[#787774] dark:text-[#9B9A97]">
          <span className="inline-flex items-center gap-1.5">
            <span
              className="inline-block h-2 w-2 rounded-full"
              style={{ backgroundColor: theme.claimed }}
            />
            Handoff turns
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span
              className="inline-block h-2 w-2 rounded-full"
              style={{ backgroundColor: theme.api }}
            />
            MCP / AI API
          </span>
        </div>

        <div className="flex items-center rounded-md border border-black/[0.09] p-0.5 text-[11px] dark:border-white/[0.1]">
          {(['all', 'handoff', 'api'] as const).map((opt) => (
            <button
              key={opt}
              type="button"
              onClick={() => setSourceFilter(opt)}
              className={`rounded px-2 py-0.5 font-medium transition-colors whitespace-nowrap ${
                sourceFilter === opt
                  ? 'bg-[#37352F] text-white dark:bg-[#E6E5E1] dark:text-[#191919]'
                  : 'text-[#787774] hover:text-[#37352F] dark:text-[#9B9A97] dark:hover:text-white'
              }`}
            >
              {opt === 'all' ? 'All' : opt === 'handoff' ? 'Handoffs' : 'API'}
            </button>
          ))}
        </div>
      </div>

      {points.length === 0 ? (
        <div className="flex h-[212px] items-center justify-center text-xs text-[#787774] dark:text-[#9B9A97]">
          No latency events captured for this series yet. Post an agent reply or run an MCP call to measure turnaround.
        </div>
      ) : (
        <div ref={containerRef} className="relative w-full">
          <svg
            ref={svgRef}
            data-testid="d3-response-latency-chart"
            width={width}
            height={height}
            role="img"
            aria-label="Response latency trend across agent handoffs and API calls"
            className="block overflow-visible"
          />
          {hovered && (
            <div
              className="pointer-events-none absolute z-20 w-60 rounded-md border border-black/[0.12] bg-white px-3 py-2 text-[11px] shadow-lg dark:border-white/[0.15] dark:bg-[#252525]"
              style={{
                left: Math.min(Math.max(8, hovered.x + 12), Math.max(8, width - 248)),
                top: Math.max(4, hovered.y - 68),
              }}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="font-mono font-semibold text-[#37352F] dark:text-white">
                  {hovered.point.agent}
                </span>
                <span className="font-mono font-semibold tabular-nums text-[#2383E2] dark:text-[#68A8F0]">
                  {formatLatencyDuration(hovered.point.latencyMs)}
                </span>
              </div>
              <p className="mt-1 line-clamp-2 text-[#5A5852] dark:text-[#C5C4C0]">
                {hovered.point.label}
              </p>
              <div className="mt-1 font-mono text-[10px] tabular-nums text-[#787774]">
                {hovered.point.source === 'api' ? 'MCP / AI API' : 'Agent Handoff'} ·{' '}
                {new Date(hovered.point.timestamp).toLocaleString([], {
                  month: 'short',
                  day: 'numeric',
                  hour: '2-digit',
                  minute: '2-digit',
                })}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// D3 Chart 3: Vertical Stacked Bar — Channel Workflow Health
// ---------------------------------------------------------------------------
function ChannelHealthChart({
  channels,
  theme,
  onSelectChannel,
}: {
  channels: ChannelHealthStat[];
  theme: ChartTheme;
  onSelectChannel: (channelId: string) => void;
}) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const svgRef = useRef<SVGSVGElement | null>(null);
  const width = useContainerWidth(containerRef, 460);
  const [hovered, setHovered] = useState<{
    ch: ChannelHealthStat;
    x: number;
    y: number;
  } | null>(null);

  const height = 212;

  useEffect(() => {
    const svgEl = svgRef.current;
    if (!svgEl || channels.length === 0) return;

    const svg = d3.select(svgEl);
    svg.selectAll('*').remove();

    const leftMargin = 36;
    const rightMargin = 16;
    const topMargin = 14;
    const bottomMargin = 42;
    const innerW = Math.max(120, width - leftMargin - rightMargin);
    const innerH = Math.max(80, height - topMargin - bottomMargin);

    const g = svg.append('g').attr('transform', `translate(${leftMargin},${topMargin})`);

    const normalized = channels.map((c) => ({
      ...c,
      active: c.open + c.claimed,
    }));

    const maxTotal = Math.max(1, d3.max(normalized, (d) => d.total) ?? 1);

    const x = d3
      .scaleBand<string>()
      .domain(normalized.map((d) => d.channelId))
      .range([0, innerW])
      .padding(0.36);

    const y = d3.scaleLinear().domain([0, maxTotal]).nice().range([innerH, 0]);

    // Gridlines
    g.append('g')
      .call(
        d3
          .axisLeft(y)
          .ticks(Math.min(4, maxTotal))
          .tickSize(-innerW)
          .tickFormat(() => '')
      )
      .call((sel) => sel.select('.domain').remove())
      .call((sel) =>
        sel
          .selectAll('line')
          .attr('stroke', theme.grid)
          .attr('stroke-dasharray', '2,3')
      );

    const keys = ['resolved', 'active', 'blocked'] as const;
    const colorMap: Record<(typeof keys)[number], string> = {
      resolved: theme.resolved,
      active: theme.claimed,
      blocked: theme.blocked,
    };

    const stackGen = d3
      .stack<(typeof normalized)[number]>()
      .keys(keys as unknown as string[]);
    const series = stackGen(normalized);

    g.selectAll('g.ch-series')
      .data(series)
      .join('g')
      .attr('class', 'ch-series')
      .attr('fill', (d) => colorMap[d.key as (typeof keys)[number]])
      .selectAll('rect')
      .data((d) => d)
      .join('rect')
      .attr('x', (d) => x(d.data.channelId) ?? 0)
      .attr('y', (d) => y(d[1]))
      .attr('height', (d) => Math.max(0, y(d[0]) - y(d[1])))
      .attr('width', x.bandwidth())
      .attr('rx', 2)
      .style('cursor', 'pointer')
      .on('mouseenter', function (event, d) {
        d3.select(this).attr('opacity', 0.85);
        const rect = containerRef.current?.getBoundingClientRect();
        if (rect) {
          setHovered({
            ch: d.data,
            x: event.clientX - rect.left,
            y: event.clientY - rect.top,
          });
        }
      })
      .on('mousemove', function (event, d) {
        const rect = containerRef.current?.getBoundingClientRect();
        if (rect) {
          setHovered({
            ch: d.data,
            x: event.clientX - rect.left,
            y: event.clientY - rect.top,
          });
        }
      })
      .on('mouseleave', function () {
        d3.select(this).attr('opacity', 1);
        setHovered(null);
      })
      .on('click', (_event, d) => {
        onSelectChannel(d.data.channelId);
      });

    // Y Axis
    g.append('g')
      .call(
        d3
          .axisLeft(y)
          .ticks(Math.min(4, maxTotal))
          .tickFormat((d) => (Number.isInteger(Number(d)) ? String(d) : ''))
      )
      .call((sel) => sel.select('.domain').attr('stroke', theme.axisLine))
      .call((sel) => sel.selectAll('line').attr('stroke', theme.axisLine))
      .call((sel) =>
        sel
          .selectAll('text')
          .attr('fill', theme.textMuted)
          .style('font-family', 'ui-monospace, SFMono-Regular, Menlo, monospace')
          .style('font-size', '10.5px')
      );

    // X Axis (Channel names)
    const nameMap = new Map(normalized.map((c) => [c.channelId, c.channelName]));
    const maxChars = Math.max(10, Math.floor((innerW / Math.max(1, normalized.length)) / 7));

    g.append('g')
      .attr('transform', `translate(0,${innerH})`)
      .call(
        d3.axisBottom(x).tickFormat((id) => {
          const name = `#${nameMap.get(String(id)) || String(id)}`;
          return name.length > maxChars ? `${name.slice(0, maxChars - 1)}…` : name;
        })
      )
      .call((sel) => sel.select('.domain').attr('stroke', theme.axisLine))
      .call((sel) => sel.selectAll('line').attr('stroke', theme.axisLine))
      .call((sel) =>
        sel
          .selectAll('text')
          .attr('fill', theme.textPrimary)
          .style('font-family', 'ui-monospace, SFMono-Regular, Menlo, monospace')
          .style('font-size', '10.5px')
          .style('cursor', 'pointer')
          .on('click', (_event, id) => onSelectChannel(String(id)))
      );
  }, [channels, height, onSelectChannel, theme, width]);

  if (channels.length === 0) {
    return (
      <div className="flex h-[212px] items-center justify-center text-xs text-[#787774]">
        No agent channels configured.
      </div>
    );
  }

  return (
    <div ref={containerRef} className="relative w-full">
      <svg
        ref={svgRef}
        data-testid="d3-channel-health-chart"
        width={width}
        height={height}
        role="img"
        aria-label="Channel workflow health comparing resolved, active, and blocked threads"
        className="block overflow-visible"
      />
      {hovered && (
        <div
          className="pointer-events-none absolute z-20 w-48 rounded-md border border-black/[0.12] bg-white px-3 py-2 text-[11px] shadow-lg dark:border-white/[0.15] dark:bg-[#252525]"
          style={{
            left: Math.min(Math.max(8, hovered.x + 12), Math.max(8, width - 200)),
            top: Math.max(4, hovered.y - 60),
          }}
        >
          <div className="font-mono font-semibold text-[#37352F] dark:text-white">
            #{hovered.ch.channelName}
          </div>
          <div className="mt-1 grid grid-cols-2 gap-x-2 gap-y-0.5 font-mono tabular-nums text-[#5A5852] dark:text-[#C5C4C0]">
            <span>Resolved:</span>
            <span className="text-right text-emerald-600 dark:text-emerald-400">
              {hovered.ch.resolved}
            </span>
            <span>Active:</span>
            <span className="text-right text-[#2383E2] dark:text-[#68A8F0]">
              {hovered.ch.open + hovered.ch.claimed}
            </span>
            <span>Blocked:</span>
            <span className="text-right text-red-600 dark:text-red-400">
              {hovered.ch.blocked}
            </span>
            <span>Success rate:</span>
            <span className="text-right font-semibold text-[#37352F] dark:text-white">
              {hovered.ch.successRatePct}%
            </span>
          </div>
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Main Agent Operations Summary View
// ---------------------------------------------------------------------------
export function AgentOperationsView({
  channels,
  selectedChannelId,
  wsEventTick,
  onSelectChannelId,
  onDrillDownChannel,
  onDrillDownAgent,
  onCreateNewHandoff,
}: AgentOperationsViewProps) {
  const theme = useChartTheme();
  const [windowFilter, setWindowFilter] = useState<AgentMetricsWindow>('7d');
  const [metrics, setMetrics] = useState<AgentOperationsMetrics | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string>('');
  const [csvExported, setCsvExported] = useState<boolean>(false);

  const loadMetrics = useCallback(async () => {
    setError('');
    try {
      const params = new URLSearchParams();
      params.set('window', windowFilter);
      if (selectedChannelId && selectedChannelId !== 'all') {
        params.set('channelId', selectedChannelId);
      }
      const res = await fetch(`/api/agents/metrics?${params.toString()}`);
      if (!res.ok) {
        throw new Error(`Failed to load operations metrics (HTTP ${res.status})`);
      }
      const data = await res.json();
      setMetrics(data.metrics ?? null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load agent operations metrics.');
    } finally {
      setLoading(false);
    }
  }, [selectedChannelId, windowFilter]);

  useEffect(() => {
    void loadMetrics();
  }, [loadMetrics, wsEventTick]);

  const handleExportCsv = () => {
    if (!metrics) return;
    const csv = exportAgentMetricsToCsv(metrics);
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const dateStamp = new Date().toISOString().slice(0, 10);
    const a = document.createElement('a');
    a.href = url;
    a.download = `folio-agent-operations-${metrics.window}-${dateStamp}.csv`;
    a.click();
    URL.revokeObjectURL(url);
    setCsvExported(true);
    setTimeout(() => setCsvExported(false), 2000);
  };

  const summary = metrics?.summary;

  return (
    <div
      data-testid="agent-operations-view"
      className="flex-1 overflow-y-auto bg-white px-6 py-5 dark:bg-[#191919]"
    >
      {/* Controls Bar */}
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3 xl:flex-nowrap">
        <div className="min-w-0 flex-1">
          <h2 className="text-sm font-semibold text-[#37352F] dark:text-white">
            Automated Workflow Health &amp; Telemetry · {formatWindowLabel(windowFilter)}
          </h2>
          <p className="mt-0.5 truncate text-xs text-[#787774] dark:text-[#9B9A97]">
            Live SQLite metrics across agent handoff outcomes, inter-agent response latency, and MCP/AI routing.
          </p>
        </div>

        <div className="flex shrink-0 flex-wrap items-center gap-2">
          <select
            aria-label="Operations channel scope"
            value={selectedChannelId}
            onChange={(e) => onSelectChannelId(e.target.value)}
            className="h-8 rounded-md border border-black/[0.1] bg-white px-2.5 text-xs text-[#37352F] outline-none dark:border-white/[0.12] dark:bg-[#202020] dark:text-white"
          >
            <option value="all">All Channels</option>
            {channels.map((ch) => (
              <option key={ch.id} value={ch.id}>
                #{ch.name}
              </option>
            ))}
          </select>

          <div
            role="group"
            aria-label="Time range filter"
            data-testid="time-range-filter"
            className="flex items-center rounded-md border border-black/[0.1] bg-[#FBFBFA] p-0.5 text-xs dark:border-white/[0.12] dark:bg-[#202020]"
          >
            {(
              [
                { id: '24h', label: 'Last 24h' },
                { id: '7d', label: 'Last 7 Days' },
                { id: '30d', label: 'Last 30 Days' },
                { id: 'all', label: 'All Time' },
              ] as const
            ).map((item) => (
              <button
                key={item.id}
                type="button"
                aria-pressed={windowFilter === item.id}
                onClick={() => setWindowFilter(item.id)}
                className={`rounded px-2.5 py-1 text-xs font-medium whitespace-nowrap transition-colors ${
                  windowFilter === item.id
                    ? 'bg-[#37352F] text-white dark:bg-[#E6E5E1] dark:text-[#191919]'
                    : 'text-[#5A5852] hover:text-[#37352F] dark:text-[#A5A4A0] dark:hover:text-white'
                }`}
              >
                {item.label}
              </button>
            ))}
          </div>

          <button
            type="button"
            data-testid="export-csv-btn"
            disabled={!metrics}
            onClick={handleExportCsv}
            className="flex h-8 shrink-0 items-center gap-1.5 rounded-md border border-black/[0.1] px-2.5 text-xs font-medium whitespace-nowrap text-[#37352F] hover:bg-black/[0.04] disabled:opacity-45 dark:border-white/[0.12] dark:text-[#E6E5E1] dark:hover:bg-white/[0.06]"
          >
            {csvExported ? (
              <Check className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" />
            ) : (
              <Download className="h-3.5 w-3.5" />
            )}
            {csvExported ? 'Exported CSV' : 'Export CSV'}
          </button>

          <button
            type="button"
            onClick={() => void loadMetrics()}
            aria-label="Refresh operations metrics"
            className="flex h-8 shrink-0 items-center gap-1.5 rounded-md border border-black/[0.1] px-2.5 text-xs font-medium whitespace-nowrap text-[#37352F] hover:bg-black/[0.04] dark:border-white/[0.12] dark:text-[#E6E5E1] dark:hover:bg-white/[0.06]"
          >
            <RefreshCw className="h-3.5 w-3.5" />
            Refresh
          </button>
        </div>
      </div>

      {/* Loading Skeleton */}
      {loading && !metrics && (
        <div className="space-y-4">
          <div className="grid grid-cols-1 gap-px overflow-hidden rounded-lg border border-black/[0.08] bg-black/[0.08] sm:grid-cols-2 lg:grid-cols-4 dark:border-white/[0.09] dark:bg-white/[0.09]">
            {[0, 1, 2, 3].map((idx) => (
              <div key={idx} className="h-24 animate-pulse bg-[#FBFBFA] p-4 dark:bg-[#202020]" />
            ))}
          </div>
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
            <div className="h-64 animate-pulse rounded-lg border border-black/[0.08] bg-[#FBFBFA] dark:border-white/[0.09] dark:bg-[#202020]" />
            <div className="h-64 animate-pulse rounded-lg border border-black/[0.08] bg-[#FBFBFA] dark:border-white/[0.09] dark:bg-[#202020]" />
          </div>
        </div>
      )}

      {/* Error State */}
      {error && (
        <div className="mb-5 flex items-center justify-between gap-3 rounded-lg border border-red-500/30 bg-red-50/70 px-4 py-3 text-xs text-red-700 dark:bg-red-950/30 dark:text-red-300">
          <div className="flex items-center gap-2">
            <AlertTriangle className="h-4 w-4 shrink-0" />
            <span>{error}</span>
          </div>
          <button
            type="button"
            onClick={() => void loadMetrics()}
            className="rounded border border-red-500/40 px-2.5 py-1 font-medium hover:bg-red-500/10"
          >
            Retry
          </button>
        </div>
      )}

      {/* Empty Filtered State */}
      {!loading && metrics && summary && summary.totalThreads === 0 && (
        <div className="rounded-lg border border-black/[0.08] bg-[#FBFBFA] px-6 py-10 text-center dark:border-white/[0.09] dark:bg-[#202020]">
          <p className="text-sm font-semibold text-[#37352F] dark:text-white">
            No agent handoff activity in this filter scope
          </p>
          <p className="mt-1 text-xs text-[#787774] dark:text-[#9B9A97]">
            Switch to &ldquo;All Channels&rdquo; or &ldquo;All Time&rdquo;, or log a new SWE handoff thread to start measuring latency and resolution rates.
          </p>
          <div className="mt-4 flex items-center justify-center gap-2">
            {(selectedChannelId !== 'all' || windowFilter !== 'all') && (
              <button
                type="button"
                onClick={() => {
                  onSelectChannelId('all');
                  setWindowFilter('all');
                }}
                className="h-8 rounded-md border border-black/[0.12] px-3 text-xs font-medium text-[#37352F] hover:bg-black/[0.04] dark:border-white/[0.14] dark:text-white dark:hover:bg-white/[0.06]"
              >
                Reset Filters
              </button>
            )}
            <button
              type="button"
              onClick={onCreateNewHandoff}
              className="flex h-8 items-center gap-1.5 rounded-md bg-[#2383E2] px-3.5 text-xs font-medium text-white hover:bg-[#1A73CC]"
            >
              <MessageSquarePlus className="h-3.5 w-3.5" />
              New Handoff / Issue
            </button>
          </div>
        </div>
      )}

      {/* Populated Telemetry Dashboard */}
      {metrics && summary && summary.totalThreads > 0 && (
        <div className="space-y-5">
          {/* 4-Column Flat KPI Strip with Hairline Dividers */}
          <div className="grid grid-cols-1 gap-px overflow-hidden rounded-lg border border-black/[0.08] bg-black/[0.08] sm:grid-cols-2 lg:grid-cols-4 dark:border-white/[0.09] dark:bg-white/[0.09]">
            <div className="bg-white px-4 py-3.5 dark:bg-[#202020]">
              <div className="text-[11px] font-medium text-[#787774] dark:text-[#9B9A97]">
                Handoff Success Rate
              </div>
              <div
                data-testid="metric-success-rate"
                className="mt-1 font-mono text-2xl font-bold tracking-tight tabular-nums text-[#37352F] dark:text-white"
              >
                {summary.handoffSuccessRatePct}%
              </div>
              <div className="mt-1 font-mono text-[11px] tabular-nums text-[#787774] dark:text-[#9B9A97]">
                {summary.resolvedThreads}/{summary.totalThreads} resolved ·{' '}
                {summary.activeResolutionRatePct}% claimed/done
              </div>
            </div>

            <div className="bg-white px-4 py-3.5 dark:bg-[#202020]">
              <div className="flex items-center gap-1 text-[11px] font-medium text-[#787774] dark:text-[#9B9A97]">
                <Clock className="h-3 w-3" />
                Median Response Latency
              </div>
              <div
                data-testid="metric-median-latency"
                className="mt-1 font-mono text-2xl font-bold tracking-tight tabular-nums text-[#37352F] dark:text-white"
              >
                {formatLatencyDuration(summary.medianResponseMs)}
              </div>
              <div className="mt-1 font-mono text-[11px] tabular-nums text-[#787774] dark:text-[#9B9A97]">
                P95: {formatLatencyDuration(summary.p95ResponseMs)}
              </div>
            </div>

            <div className="bg-white px-4 py-3.5 dark:bg-[#202020]">
              <div className="text-[11px] font-medium text-[#787774] dark:text-[#9B9A97]">
                Active Blockers
              </div>
              <div
                data-testid="metric-active-blockers"
                className={`mt-1 font-mono text-2xl font-bold tracking-tight tabular-nums ${
                  summary.blockedThreads > 0
                    ? 'text-red-600 dark:text-red-400'
                    : 'text-emerald-600 dark:text-emerald-400'
                }`}
              >
                {summary.blockedThreads}
              </div>
              <div className="mt-1 font-mono text-[11px] tabular-nums text-[#787774] dark:text-[#9B9A97]">
                {summary.openThreads} open · {summary.claimedThreads} claimed
              </div>
            </div>

            <div className="bg-white px-4 py-3.5 dark:bg-[#202020]">
              <div className="text-[11px] font-medium text-[#787774] dark:text-[#9B9A97]">
                Agent Throughput
              </div>
              <div
                data-testid="metric-total-messages"
                className="mt-1 font-mono text-2xl font-bold tracking-tight tabular-nums text-[#37352F] dark:text-white"
              >
                {summary.totalMessages} <span className="text-sm font-medium text-[#787774]">msgs</span>
              </div>
              <div className="mt-1 font-mono text-[11px] tabular-nums text-[#787774] dark:text-[#9B9A97]">
                API/MCP avg: {formatLatencyDuration(summary.avgApiLatencyMs)} ({summary.apiCallCount} calls)
              </div>
            </div>
          </div>

          {/* D3 Activity Spikes & Downtime Heatmap */}
          {metrics.activityHeatmap && (
            <ActivityHeatmapSection
              heatmap={metrics.activityHeatmap}
              theme={theme}
              onSelectAgent={onDrillDownAgent}
            />
          )}

          {/* Primary D3 Charts Grid */}
          <div className="grid grid-cols-1 gap-5 xl:grid-cols-2">
            {/* D3 Chart 1: Handoff Success by Agent */}
            <section className="rounded-lg border border-black/[0.08] bg-white p-4 dark:border-white/[0.09] dark:bg-[#202020]">
              <div className="mb-3 flex flex-wrap items-start justify-between gap-2">
                <div>
                  <h3 className="text-xs font-semibold text-[#37352F] dark:text-white">
                    Handoff Outcomes &amp; Success Rate by Agent
                  </h3>
                  <p className="mt-0.5 text-[11px] text-[#787774] dark:text-[#9B9A97]">
                    Resolution distribution per responsible agent. Click any bar to inspect threads.
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-3 text-[11px] text-[#787774] dark:text-[#9B9A97]">
                  <span className="inline-flex items-center gap-1">
                    <span className="h-2 w-2 rounded-sm" style={{ backgroundColor: theme.resolved }} />
                    Resolved
                  </span>
                  <span className="inline-flex items-center gap-1">
                    <span className="h-2 w-2 rounded-sm" style={{ backgroundColor: theme.claimed }} />
                    Claimed
                  </span>
                  <span className="inline-flex items-center gap-1">
                    <span className="h-2 w-2 rounded-sm" style={{ backgroundColor: theme.open }} />
                    Open
                  </span>
                  <span className="inline-flex items-center gap-1">
                    <span className="h-2 w-2 rounded-sm" style={{ backgroundColor: theme.blocked }} />
                    Blocked
                  </span>
                </div>
              </div>
              <HandoffSuccessChart
                agents={metrics.agents}
                theme={theme}
                onSelectAgent={onDrillDownAgent}
              />
            </section>

            {/* D3 Chart 2: Response Latency Timeline */}
            <section className="rounded-lg border border-black/[0.08] bg-white p-4 dark:border-white/[0.09] dark:bg-[#202020]">
              <div className="mb-2">
                <h3 className="text-xs font-semibold text-[#37352F] dark:text-white">
                  Response &amp; API Latency Timeline
                </h3>
                <p className="mt-0.5 text-[11px] text-[#787774] dark:text-[#9B9A97]">
                  Measured inter-agent reply turnaround and MCP/AI route response times with median baseline.
                </p>
              </div>
              <ResponseLatencyChart
                series={metrics.latencySeries}
                windowFilter={windowFilter}
                theme={theme}
              />
            </section>
          </div>

          {/* Secondary Row: Channel Health D3 Chart + Handoff Routes Table */}
          <div className="grid grid-cols-1 gap-5 xl:grid-cols-5">
            <section className="rounded-lg border border-black/[0.08] bg-white p-4 xl:col-span-2 dark:border-white/[0.09] dark:bg-[#202020]">
              <div className="mb-3 flex flex-wrap items-start justify-between gap-2">
                <div>
                  <h3 className="text-xs font-semibold text-[#37352F] dark:text-white">
                    Channel Workflow Health
                  </h3>
                  <p className="mt-0.5 text-[11px] text-[#787774] dark:text-[#9B9A97]">
                    Click a channel bar to jump straight to its threads.
                  </p>
                </div>
                <div className="flex items-center gap-2.5 text-[11px] text-[#787774] dark:text-[#9B9A97]">
                  <span className="inline-flex items-center gap-1">
                    <span className="h-2 w-2 rounded-sm" style={{ backgroundColor: theme.resolved }} />
                    Resolved
                  </span>
                  <span className="inline-flex items-center gap-1">
                    <span className="h-2 w-2 rounded-sm" style={{ backgroundColor: theme.claimed }} />
                    Active
                  </span>
                  <span className="inline-flex items-center gap-1">
                    <span className="h-2 w-2 rounded-sm" style={{ backgroundColor: theme.blocked }} />
                    Blocked
                  </span>
                </div>
              </div>
              <ChannelHealthChart
                channels={metrics.channels}
                theme={theme}
                onSelectChannel={onDrillDownChannel}
              />
            </section>

            {/* Agent-to-Agent Handoff Routes Table */}
            <section className="flex flex-col overflow-hidden rounded-lg border border-black/[0.08] bg-white xl:col-span-3 dark:border-white/[0.09] dark:bg-[#202020]">
              <div className="border-b border-black/[0.07] px-4 py-3 dark:border-white/[0.08]">
                <h3 className="text-xs font-semibold text-[#37352F] dark:text-white">
                  Agent-to-Agent Handoff Routes
                </h3>
                <p className="mt-0.5 text-[11px] text-[#787774] dark:text-[#9B9A97]">
                  Directional handoff volume, completion rate, and median turnaround between SWE agents.
                </p>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full border-collapse text-left text-xs">
                  <thead>
                    <tr className="border-b border-black/[0.07] bg-[#FBFBFA] text-[11px] font-medium text-[#787774] dark:border-white/[0.08] dark:bg-[#1B1B1B] dark:text-[#9B9A97]">
                      <th className="px-4 py-2.5">Handoff Route</th>
                      <th className="px-3 py-2.5 text-right">Total</th>
                      <th className="px-3 py-2.5 text-right">Resolved</th>
                      <th className="px-3 py-2.5 text-right">Success</th>
                      <th className="px-3 py-2.5 text-right">Median Latency</th>
                      <th className="px-4 py-2.5 text-right">Inspect</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-black/[0.06] dark:divide-white/[0.07]">
                    {metrics.routes.map((route) => (
                      <tr
                        key={`${route.fromAgent}->${route.toAgent}`}
                        className="transition-colors hover:bg-black/[0.025] dark:hover:bg-white/[0.03]"
                      >
                        <td className="px-4 py-2.5 font-mono text-[11.5px] text-[#37352F] dark:text-[#E6E5E1]">
                          <span className="inline-flex items-center gap-1.5">
                            <span>{route.fromAgent}</span>
                            <ArrowRight className="h-3 w-3 text-[#787774]" />
                            <strong className="font-semibold text-[#37352F] dark:text-white">
                              {route.toAgent}
                            </strong>
                          </span>
                        </td>
                        <td className="px-3 py-2.5 text-right font-mono tabular-nums text-[#37352F] dark:text-[#E6E5E1]">
                          {route.total}
                        </td>
                        <td className="px-3 py-2.5 text-right font-mono tabular-nums text-emerald-700 dark:text-emerald-400">
                          {route.resolved}
                        </td>
                        <td className="px-3 py-2.5 text-right font-mono font-semibold tabular-nums text-[#37352F] dark:text-white">
                          {route.successRatePct}%
                        </td>
                        <td className="px-3 py-2.5 text-right font-mono tabular-nums text-[#787774] dark:text-[#9B9A97]">
                          {formatLatencyDuration(route.medianResponseMs)}
                        </td>
                        <td className="px-4 py-2.5 text-right">
                          <button
                            type="button"
                            onClick={() =>
                              onDrillDownAgent(
                                route.toAgent !== 'any' ? route.toAgent : route.fromAgent
                              )
                            }
                            className="inline-flex items-center gap-1 rounded px-2 py-1 text-[11px] font-medium text-[#2383E2] hover:bg-[#2383E2]/10 dark:text-[#68A8F0]"
                          >
                            Threads
                            <ArrowUpRight className="h-3 w-3" />
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          </div>
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// D3 7×24 Agent Activity Spikes & Downtime Heatmap
// ---------------------------------------------------------------------------
type HeatmapMetricMode = 'all' | 'handoffs' | 'api';

function ActivityHeatmapSection({
  heatmap,
  theme,
  onSelectAgent,
}: {
  heatmap: AgentActivityHeatmap;
  theme: ChartTheme;
  onSelectAgent: (agent: string) => void;
}) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const svgRef = useRef<SVGSVGElement | null>(null);
  const width = useContainerWidth(containerRef, 860);
  const [metricMode, setMetricMode] = useState<HeatmapMetricMode>('all');
  const [hoveredCell, setHoveredCell] = useState<{
    cell: ActivityHeatmapCell;
    x: number;
    y: number;
  } | null>(null);

  const cellValue = useCallback(
    (c: ActivityHeatmapCell): number => {
      if (metricMode === 'handoffs') return c.handoffCount + c.messageCount;
      if (metricMode === 'api') return c.apiCount;
      return c.totalCount;
    },
    [metricMode]
  );

  const maxMetricValue = useMemo(() => {
    if (metricMode === 'handoffs') return Math.max(1, heatmap.maxHandoffCount);
    if (metricMode === 'api') return Math.max(1, heatmap.maxApiCount);
    return Math.max(1, heatmap.maxTotalCount);
  }, [heatmap, metricMode]);

  const colorRamp = useMemo(() => {
    return theme.dark
      ? ['#242424', '#1E3A5F', '#1D4ED8', '#2563EB', '#38BDF8']
      : ['#F3F2EE', '#DBEAFE', '#93C5FD', '#3B82F6', '#1D4ED8'];
  }, [theme.dark]);

  const getCellFill = useCallback(
    (val: number): string => {
      if (val <= 0) return colorRamp[0];
      const ratio = val / maxMetricValue;
      if (ratio <= 0.25) return colorRamp[1];
      if (ratio <= 0.5) return colorRamp[2];
      if (ratio <= 0.78) return colorRamp[3];
      return colorRamp[4];
    },
    [colorRamp, maxMetricValue]
  );

  const chartHeight = 204;

  useEffect(() => {
    const svgEl = svgRef.current;
    if (!svgEl || width < 180) return;

    const svg = d3.select(svgEl);
    svg.selectAll('*').remove();

    const margin = { top: 8, right: 12, bottom: 26, left: 38 };
    const innerW = Math.max(120, width - margin.left - margin.right);
    const innerH = chartHeight - margin.top - margin.bottom;

    const g = svg
      .append('g')
      .attr('transform', `translate(${margin.left},${margin.top})`);

    const hours = d3.range(24).map(String);
    const days = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

    const xScale = d3.scaleBand<string>().domain(hours).range([0, innerW]).padding(0.11);
    const yScale = d3.scaleBand<string>().domain(days).range([0, innerH]).padding(0.14);

    // Highlight zero-activity downtime hour columns subtly along the bottom axis
    const activeHourSet = new Set<number>();
    for (const c of heatmap.cells) {
      if (cellValue(c) > 0) activeHourSet.add(c.hour);
    }

    // Hour axis ticks every 2 hours (or every 3h on narrow screens)
    const tickStep = innerW < 460 ? 3 : 2;
    const xAxis = d3
      .axisBottom(xScale)
      .tickValues(hours.filter((h) => Number(h) % tickStep === 0))
      .tickFormat((h) => `${String(h).padStart(2, '0')}h`)
      .tickSize(0);

    g.append('g')
      .attr('transform', `translate(0,${innerH + 6})`)
      .call(xAxis)
      .call((sel) => sel.select('.domain').remove())
      .selectAll('text')
      .attr('fill', theme.textMuted)
      .style('font-family', 'ui-monospace, SFMono-Regular, Menlo, monospace')
      .style('font-size', '10px');

    // Day-of-week Y axis
    const yAxis = d3.axisLeft(yScale).tickSize(0);
    g.append('g')
      .attr('transform', 'translate(-6,0)')
      .call(yAxis)
      .call((sel) => sel.select('.domain').remove())
      .selectAll('text')
      .attr('fill', theme.textMuted)
      .style('font-family', 'ui-monospace, SFMono-Regular, Menlo, monospace')
      .style('font-size', '10.5px');

    // Render 7×24 heatmap rectangles
    const rects = g
      .selectAll<SVGRectElement, ActivityHeatmapCell>('rect.heatmap-cell')
      .data(heatmap.cells, (d) => `${d.dayIndex}-${d.hour}`)
      .enter()
      .append('rect')
      .attr('class', 'heatmap-cell')
      .attr('x', (d) => xScale(String(d.hour)) ?? 0)
      .attr('y', (d) => yScale(d.dayLabel) ?? 0)
      .attr('width', Math.max(4, xScale.bandwidth()))
      .attr('height', Math.max(6, yScale.bandwidth()))
      .attr('rx', 2.5)
      .attr('ry', 2.5)
      .attr('fill', (d) => getCellFill(cellValue(d)))
      .attr('stroke', (d) =>
        !activeHourSet.has(d.hour)
          ? theme.dark
            ? 'rgba(255,255,255,0.04)'
            : 'rgba(55,53,47,0.05)'
          : 'transparent'
      )
      .attr('stroke-width', 1)
      .style('cursor', (d) => (cellValue(d) > 0 && d.topAgent ? 'pointer' : 'default'));

    rects
      .on('mouseenter', function (_event, d) {
        d3.select(this)
          .attr('stroke', theme.dark ? '#E6E5E1' : '#37352F')
          .attr('stroke-width', 1.5);
        const cx = (xScale(String(d.hour)) ?? 0) + margin.left + xScale.bandwidth() / 2;
        const cy = (yScale(d.dayLabel) ?? 0) + margin.top;
        setHoveredCell({ cell: d, x: cx, y: cy });
      })
      .on('mouseleave', function (_event, d) {
        d3.select(this)
          .attr(
            'stroke',
            !activeHourSet.has(d.hour)
              ? theme.dark
                ? 'rgba(255,255,255,0.04)'
                : 'rgba(55,53,47,0.05)'
              : 'transparent'
          )
          .attr('stroke-width', 1);
        setHoveredCell(null);
      })
      .on('click', (_event, d) => {
        if (cellValue(d) > 0 && d.topAgent) {
          onSelectAgent(d.topAgent);
        }
      });
  }, [cellValue, getCellFill, heatmap, onSelectAgent, theme, width]);

  return (
    <section
      data-testid="agent-activity-heatmap-section"
      className="rounded-lg border border-black/[0.08] bg-white p-4 dark:border-white/[0.09] dark:bg-[#202020]"
    >
      <div className="mb-3 flex flex-wrap items-start justify-between gap-3">
        <div>
          <h3 className="text-xs font-semibold text-[#37352F] dark:text-white">
            Agent Activity Spikes &amp; Downtime Heatmap (7 × 24h UTC)
          </h3>
          <p className="mt-0.5 text-[11px] text-[#787774] dark:text-[#9B9A97]">
            Hourly handoff bursts, agent replies, and MCP/API traffic across the week. Idle columns reveal quiet downtime windows.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div
            role="group"
            aria-label="Heatmap activity metric"
            className="flex shrink-0 items-center rounded-md border border-black/[0.1] bg-[#FBFBFA] p-0.5 dark:border-white/[0.12] dark:bg-[#191919]"
          >
            {(
              [
                { id: 'all', label: 'All Activity' },
                { id: 'handoffs', label: 'Handoffs & Replies' },
                { id: 'api', label: 'MCP & API' },
              ] as Array<{ id: HeatmapMetricMode; label: string }>
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                data-testid={`heatmap-mode-${opt.id}`}
                onClick={() => setMetricMode(opt.id)}
                className={`rounded px-2 py-1 text-[11px] font-medium whitespace-nowrap transition-colors ${
                  metricMode === opt.id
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

      {/* Inline Peak Workload & Downtime Insights Strip */}
      <div className="mb-3 grid grid-cols-1 gap-px overflow-hidden rounded-md border border-black/[0.07] bg-black/[0.07] sm:grid-cols-3 dark:border-white/[0.08] dark:bg-white/[0.08]">
        <div className="bg-[#FBFBFA] px-3 py-2 dark:bg-[#1B1B1B]">
          <div className="text-[10.5px] font-medium text-[#787774] dark:text-[#9B9A97]">
            Peak Workload Spike
          </div>
          <div
            data-testid="heatmap-peak-window"
            className="mt-0.5 font-mono text-xs font-semibold tabular-nums text-[#37352F] dark:text-white"
          >
            {heatmap.peakCell
              ? `${heatmap.peakCell.dayLabel} ${String(heatmap.peakCell.hour).padStart(2, '0')}:00–${String((heatmap.peakCell.hour + 1) % 24).padStart(2, '0')}:00 UTC · ${heatmap.peakCell.totalCount} events`
              : 'No activity recorded yet'}
          </div>
        </div>

        <div className="bg-[#FBFBFA] px-3 py-2 dark:bg-[#1B1B1B]">
          <div className="text-[10.5px] font-medium text-[#787774] dark:text-[#9B9A97]">
            Longest Downtime Window
          </div>
          <div
            data-testid="heatmap-downtime-window"
            className="mt-0.5 font-mono text-xs font-semibold tabular-nums text-[#37352F] dark:text-white"
          >
            {heatmap.longestDowntime
              ? `${heatmap.longestDowntime.label} (${heatmap.longestDowntime.durationHours}h idle)`
              : heatmap.totalEvents > 0
                ? 'Continuous 24h coverage (0h idle)'
                : '24h idle'}
          </div>
        </div>

        <div className="bg-[#FBFBFA] px-3 py-2 dark:bg-[#1B1B1B]">
          <div className="text-[10.5px] font-medium text-[#787774] dark:text-[#9B9A97]">
            Daily Activity Coverage
          </div>
          <div className="mt-0.5 font-mono text-xs font-semibold tabular-nums text-[#37352F] dark:text-white">
            {heatmap.activeHourBuckets} active hrs · {heatmap.idleHourBuckets} quiet hrs ·{' '}
            {heatmap.totalEvents} total events
          </div>
        </div>
      </div>

      {/* Responsive D3 Heatmap Canvas */}
      <div ref={containerRef} className="relative w-full">
        <svg
          ref={svgRef}
          data-testid="agent-activity-heatmap-svg"
          width={width}
          height={chartHeight}
          role="img"
          aria-label="D3 7 by 24 hour agent activity and downtime heatmap"
          className="block overflow-visible"
        />

        {hoveredCell && (
          <div
            style={{
              left: Math.min(Math.max(8, hoveredCell.x - 95), Math.max(8, width - 210)),
              top: Math.max(4, hoveredCell.y - 78),
            }}
            className="pointer-events-none absolute z-20 w-52 rounded-md border border-black/[0.12] bg-white/95 px-2.5 py-2 text-[11px] shadow-lg backdrop-blur dark:border-white/[0.14] dark:bg-[#1F1F1F]/95"
          >
            <div className="font-mono font-semibold text-[#37352F] dark:text-white">
              {hoveredCell.cell.dayLabel}{' '}
              {String(hoveredCell.cell.hour).padStart(2, '0')}:00–
              {String((hoveredCell.cell.hour + 1) % 24).padStart(2, '0')} UTC
            </div>
            {cellValue(hoveredCell.cell) === 0 ? (
              <div className="mt-1 text-[#787774] dark:text-[#9B9A97]">
                Downtime / Idle window (0 events)
              </div>
            ) : (
              <div className="mt-1 space-y-0.5 font-mono text-[10.5px] tabular-nums text-[#5A5852] dark:text-[#C5C4C0]">
                <div>
                  Total: <strong className="text-[#37352F] dark:text-white">{hoveredCell.cell.totalCount}</strong>{' '}
                  ({hoveredCell.cell.handoffCount} threads · {hoveredCell.cell.messageCount} msgs ·{' '}
                  {hoveredCell.cell.apiCount} API)
                </div>
                {hoveredCell.cell.topAgent && (
                  <div>
                    Top agent: <strong className="text-[#2383E2] dark:text-[#68A8F0]">{hoveredCell.cell.topAgent}</strong>
                  </div>
                )}
              </div>
            )}
          </div>
        )}
      </div>

      {/* Compact Color Intensity Legend */}
      <div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-[10.5px] text-[#787774] dark:text-[#9B9A97]">
        <span>Click any active cell to drill into its top agent&apos;s threads.</span>
        <div className="flex items-center gap-1.5 font-mono">
          <span>Idle (0)</span>
          {colorRamp.map((hex, idx) => (
            <span
              key={hex}
              title={idx === 0 ? '0 events (downtime)' : `Activity tier ${idx}`}
              className="h-2.5 w-3.5 rounded-[2px] border border-black/[0.08] dark:border-white/[0.08]"
              style={{ backgroundColor: hex }}
            />
          ))}
          <span className="tabular-nums">Peak ({maxMetricValue})</span>
        </div>
      </div>
    </section>
  );
}

