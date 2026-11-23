import React, { useMemo, useState } from 'react';
import * as d3 from 'd3';
import {
  Camera,
  Eye,
  EyeOff,
  Filter,
  Plus,
  RotateCcw,
  Sparkles,
  Trash2,
  TrendingDown,
  TrendingUp,
} from 'lucide-react';
import type {
  CanvasWidgetKind,
  DatabaseCanvasConfig,
  DatabaseCanvasWidget,
  DatabaseRow,
  DatabaseSnapshotRecord,
  NotionDatabase,
} from '../types/notion';
import {
  applyNaturalLanguageCanvasPrompt,
  computeAllocationDonut,
  computeComparisonBars,
  computeKpiMetric,
  computeRebalanceBars,
  computeTrendSeries,
  createDatabaseSnapshot,
  formatCanvasValue,
  generateDefaultCanvasConfig,
  getCategoryProperties,
  getNumericProperties,
  inferPropertyNumberFormat,
} from '../lib/dataCanvas';

interface DatabaseCanvasViewProps {
  database: NotionDatabase;
  rows: DatabaseRow[];
  compact?: boolean;
  activeGroupFilter?: string;
  onFilterByGroup?: (groupValue: string) => void;
  onUpdateCanvasConfig?: (config: DatabaseCanvasConfig) => void;
  onRecordSnapshot?: (snapshot: DatabaseSnapshotRecord) => void;
}

function AllocationDonutWidget({
  database,
  rows,
  widget,
  stealthMode,
  activeGroupFilter,
  onFilterByGroup,
}: {
  database: NotionDatabase;
  rows: DatabaseRow[];
  widget: DatabaseCanvasWidget;
  stealthMode: boolean;
  activeGroupFilter?: string;
  onFilterByGroup?: (groupValue: string) => void;
}) {
  const [hoveredLabel, setHoveredLabel] = useState<string | null>(null);
  const slices = useMemo(
    () => computeAllocationDonut(database, rows, widget.groupPropId, widget.valuePropId),
    [database, rows, widget.groupPropId, widget.valuePropId]
  );
  const totalValue = useMemo(() => slices.reduce((s, item) => s + item.value, 0), [slices]);

  const arcs = useMemo(() => {
    const pie = d3
      .pie<(typeof slices)[number]>()
      .value((d) => d.value)
      .sort(null)
      .padAngle(0.02);
    const arcGen = d3
      .arc<d3.PieArcDatum<(typeof slices)[number]>>()
      .innerRadius(46)
      .outerRadius(72)
      .cornerRadius(2);
    return pie(slices).map((datum) => ({
      datum,
      path: arcGen(datum) ?? '',
    }));
  }, [slices]);

  const fmt = widget.format ?? 'currency';

  if (slices.length === 0) {
    return (
      <div className="flex h-44 items-center justify-center text-xs text-[#787774]">
        Add rows with numeric values to populate allocation breakdown.
      </div>
    );
  }

  const activeSlice = slices.find((s) => s.label === hoveredLabel) ?? null;

  return (
    <div className="flex flex-col items-center gap-4 sm:flex-row sm:items-center">
      <div className="relative h-40 w-40 shrink-0">
        <svg viewBox="0 0 160 160" className="h-full w-full overflow-visible" role="img" aria-label={widget.title}>
          <g transform="translate(80, 80)">
            {arcs.map(({ datum, path }) => {
              const isSelected = activeGroupFilter === datum.data.label;
              const isDimmed =
                (hoveredLabel && hoveredLabel !== datum.data.label) ||
                (activeGroupFilter && activeGroupFilter !== 'ALL' && !isSelected);
              return (
                <path
                  key={datum.data.label}
                  d={path}
                  fill={datum.data.color}
                  opacity={isDimmed ? 0.35 : 0.95}
                  className="cursor-pointer transition-opacity duration-150"
                  onMouseEnter={() => setHoveredLabel(datum.data.label)}
                  onMouseLeave={() => setHoveredLabel(null)}
                  onClick={() =>
                    onFilterByGroup?.(isSelected ? 'ALL' : datum.data.label)
                  }
                >
                  <title>
                    {datum.data.label}: {formatCanvasValue(datum.data.value, fmt, stealthMode)} (
                    {datum.data.percent.toFixed(1)}%)
                  </title>
                </path>
              );
            })}
          </g>
        </svg>
        <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center text-center">
          <span className="max-w-[82px] truncate text-[10px] font-medium text-[#787774] dark:text-[#9B9A97]">
            {activeSlice ? activeSlice.label : 'Total'}
          </span>
          <span className="font-mono text-xs font-semibold tabular-nums text-[#37352F] dark:text-white">
            {activeSlice
              ? `${activeSlice.percent.toFixed(1)}%`
              : formatCanvasValue(totalValue, fmt, stealthMode, { compact: true })}
          </span>
        </div>
      </div>

      <div className="min-w-0 flex-1 space-y-1.5">
        {slices.slice(0, 6).map((slice) => {
          const isSelected = activeGroupFilter === slice.label;
          return (
            <button
              key={slice.label}
              type="button"
              onMouseEnter={() => setHoveredLabel(slice.label)}
              onMouseLeave={() => setHoveredLabel(null)}
              onClick={() => onFilterByGroup?.(isSelected ? 'ALL' : slice.label)}
              className={`flex w-full items-center justify-between gap-2 rounded px-2 py-1 text-left text-xs transition-colors ${
                isSelected
                  ? 'bg-[#2383E2]/12 text-[#1A5FA8] dark:text-[#7EB9F0]'
                  : 'hover:bg-black/[0.04] dark:hover:bg-white/[0.05]'
              }`}
            >
              <span className="flex min-w-0 items-center gap-2">
                <span
                  className="h-2.5 w-2.5 shrink-0 rounded-xs"
                  style={{ backgroundColor: slice.color }}
                />
                <span className="truncate font-medium text-[#37352F] dark:text-[#E6E5E1]">
                  {slice.label}
                </span>
              </span>
              <span className="flex shrink-0 items-center gap-2 font-mono tabular-nums">
                <span className="text-[#787774] dark:text-[#9B9A97]">
                  {formatCanvasValue(slice.value, fmt, stealthMode, { compact: true })}
                </span>
                <span className="w-11 text-right font-semibold text-[#37352F] dark:text-white">
                  {slice.percent.toFixed(1)}%
                </span>
              </span>
            </button>
          );
        })}
      </div>
    </div>
  );
}

function ComparisonBarWidget({
  database,
  rows,
  widget,
  stealthMode,
}: {
  database: NotionDatabase;
  rows: DatabaseRow[];
  widget: DatabaseCanvasWidget;
  stealthMode: boolean;
}) {
  const items = useMemo(
    () =>
      computeComparisonBars(
        database,
        rows,
        widget.labelPropId,
        widget.valuePropId,
        widget.secondaryPropId
      ),
    [database, rows, widget.labelPropId, widget.valuePropId, widget.secondaryPropId]
  );

  const primaryProp = database.properties.find((p) => p.id === widget.valuePropId);
  const secondaryProp = database.properties.find((p) => p.id === widget.secondaryPropId);
  const fmt = widget.format ?? inferPropertyNumberFormat(primaryProp);

  const maxVal = useMemo(() => {
    let m = 0;
    for (const item of items) {
      m = Math.max(m, Math.abs(item.primary), Math.abs(item.secondary ?? 0));
    }
    return m || 1;
  }, [items]);

  const xScale = useMemo(() => d3.scaleLinear().domain([0, maxVal]).range([0, 100]), [maxVal]);

  if (items.length === 0) {
    return (
      <div className="flex h-44 items-center justify-center text-xs text-[#787774]">
        No numeric rows available for comparison.
      </div>
    );
  }

  return (
    <div className="space-y-2.5">
      <div className="flex flex-wrap items-center gap-4 text-[11px] text-[#787774] dark:text-[#9B9A97]">
        <span className="inline-flex items-center gap-1.5">
          <span className="h-2.5 w-2.5 rounded-xs bg-[#2383E2]" />
          {primaryProp?.name ?? 'Primary'}
        </span>
        {secondaryProp && (
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-xs bg-[#9B9A97]/55 dark:bg-white/30" />
            {secondaryProp.name}
          </span>
        )}
      </div>

      <div className="space-y-2">
        {items.slice(0, 7).map((item) => {
          const pWidth = Math.max(2, xScale(Math.max(0, item.primary)));
          const sWidth =
            item.secondary !== undefined ? Math.max(2, xScale(Math.max(0, item.secondary))) : 0;
          const isPositiveDelta = (item.delta ?? 0) >= 0;

          return (
            <div key={item.rowId} className="space-y-1">
              <div className="flex items-center justify-between gap-2 text-xs">
                <span className="truncate font-medium text-[#37352F] dark:text-[#E6E5E1]">
                  {item.label}
                </span>
                <span className="flex shrink-0 items-center gap-2 font-mono text-[11px] tabular-nums">
                  <span className="font-semibold text-[#37352F] dark:text-white">
                    {formatCanvasValue(item.primary, fmt, stealthMode, { compact: true })}
                  </span>
                  {item.delta !== undefined && (
                    <span
                      className={
                        isPositiveDelta
                          ? 'text-emerald-700 dark:text-emerald-400'
                          : 'text-rose-600 dark:text-rose-400'
                      }
                    >
                      ({formatCanvasValue(item.delta, fmt, stealthMode, { signed: true, compact: true })})
                    </span>
                  )}
                </span>
              </div>
              <div className="space-y-1">
                <div className="h-2 w-full overflow-hidden rounded-xs bg-black/[0.05] dark:bg-white/[0.07]">
                  <div
                    className="h-full rounded-xs bg-[#2383E2] transition-all duration-200"
                    style={{ width: `${pWidth}%` }}
                  />
                </div>
                {item.secondary !== undefined && (
                  <div className="h-1.5 w-full overflow-hidden rounded-xs bg-black/[0.04] dark:bg-white/[0.05]">
                    <div
                      className="h-full rounded-xs bg-[#9B9A97]/65 transition-all duration-200 dark:bg-white/35"
                      style={{ width: `${sWidth}%` }}
                    />
                  </div>
                )}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

function RebalanceBarWidget({
  database,
  rows,
  widget,
  stealthMode,
}: {
  database: NotionDatabase;
  rows: DatabaseRow[];
  widget: DatabaseCanvasWidget;
  stealthMode: boolean;
}) {
  const items = useMemo(
    () =>
      computeRebalanceBars(
        database,
        rows,
        widget.labelPropId,
        widget.valuePropId,
        widget.targetPctPropId
      ),
    [database, rows, widget.labelPropId, widget.valuePropId, widget.targetPctPropId]
  );

  const maxPct = useMemo(
    () => Math.max(25, ...items.map((i) => Math.max(i.actualPct, i.targetPct))),
    [items]
  );

  if (items.length === 0) {
    return (
      <div className="flex h-44 items-center justify-center text-xs text-[#787774]">
        Add a Target Weight % column to calculate rebalance drift.
      </div>
    );
  }

  return (
    <div className="space-y-2.5">
      <div className="flex items-center justify-between text-[11px] text-[#787774] dark:text-[#9B9A97]">
        <span>Bar = Actual Weight · Tick = Target Weight</span>
        <span>Rebalance Δ</span>
      </div>
      <div className="space-y-2">
        {items.slice(0, 7).map((item) => {
          const actualWidth = Math.min(100, (item.actualPct / maxPct) * 100);
          const targetLeft = Math.min(98, (item.targetPct / maxPct) * 100);
          const isOver = item.driftPct > 1.5;
          const isUnder = item.driftPct < -1.5;

          return (
            <div key={item.rowId} className="space-y-1">
              <div className="flex items-center justify-between gap-2 text-xs">
                <span className="truncate font-medium text-[#37352F] dark:text-[#E6E5E1]">
                  {item.label}
                </span>
                <span className="flex shrink-0 items-center gap-2 font-mono text-[11px] tabular-nums">
                  <span className="text-[#787774] dark:text-[#9B9A97]">
                    {item.actualPct.toFixed(1)}% / {item.targetPct.toFixed(1)}%
                  </span>
                  <span
                    className={`w-20 text-right font-semibold ${
                      isOver
                        ? 'text-amber-700 dark:text-amber-400'
                        : isUnder
                          ? 'text-[#0F7B6C] dark:text-[#4DAB9A]'
                          : 'text-[#787774]'
                    }`}
                  >
                    {item.rebalanceAmount >= 0 ? 'Buy ' : 'Trim '}
                    {formatCanvasValue(Math.abs(item.rebalanceAmount), 'currency', stealthMode, {
                      compact: true,
                    })}
                  </span>
                </span>
              </div>
              <div className="relative h-2 w-full rounded-xs bg-black/[0.05] dark:bg-white/[0.08]">
                <div
                  className={`h-full rounded-xs transition-all duration-200 ${
                    isOver
                      ? 'bg-amber-500'
                      : isUnder
                        ? 'bg-[#0F7B6C]'
                        : 'bg-[#2383E2]'
                  }`}
                  style={{ width: `${actualWidth}%` }}
                />
                <div
                  title={`Target ${item.targetPct}%`}
                  className="absolute -top-0.5 bottom-0 w-0.5 bg-[#37352F] dark:bg-white"
                  style={{ left: `${targetLeft}%`, height: '12px' }}
                />
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

function TrendLineWidget({
  database,
  rows,
  widget,
  stealthMode,
}: {
  database: NotionDatabase;
  rows: DatabaseRow[];
  widget: DatabaseCanvasWidget;
  stealthMode: boolean;
}) {
  const points = useMemo(
    () => computeTrendSeries(database, rows, widget.valuePropId, widget.datePropId),
    [database, rows, widget.valuePropId, widget.datePropId]
  );

  const fmt = widget.format ?? 'currency';

  const chart = useMemo(() => {
    if (points.length === 0) return null;
    const width = 460;
    const height = 164;
    const margin = { top: 14, right: 16, bottom: 26, left: 52 };
    const innerW = width - margin.left - margin.right;
    const innerH = height - margin.top - margin.bottom;

    const allVals = points.flatMap((p) =>
      p.secondary !== undefined ? [p.primary, p.secondary] : [p.primary]
    );
    const minVal = Math.min(...allVals);
    const maxVal = Math.max(...allVals);
    const pad = (maxVal - minVal) * 0.14 || Math.max(10, Math.abs(maxVal) * 0.1);

    const xScale = d3
      .scalePoint<string>()
      .domain(points.map((p, idx) => `${p.label}_${idx}`))
      .range([0, innerW])
      .padding(0.15);

    const yScale = d3
      .scaleLinear()
      .domain([Math.max(0, minVal - pad), maxVal + pad])
      .range([innerH, 0]);

    const linePrimary = d3
      .line<(typeof points)[number]>()
      .x((d, idx) => xScale(`${d.label}_${idx}`) ?? 0)
      .y((d) => yScale(d.primary))
      .curve(d3.curveMonotoneX);

    const areaPrimary = d3
      .area<(typeof points)[number]>()
      .x((d, idx) => xScale(`${d.label}_${idx}`) ?? 0)
      .y0(innerH)
      .y1((d) => yScale(d.primary))
      .curve(d3.curveMonotoneX);

    const hasSecondary = points.some((p) => p.secondary !== undefined);
    const lineSecondary = hasSecondary
      ? d3
          .line<(typeof points)[number]>()
          .x((d, idx) => xScale(`${d.label}_${idx}`) ?? 0)
          .y((d) => yScale(d.secondary ?? d.primary))
          .curve(d3.curveMonotoneX)
      : null;

    const yTicks = yScale.ticks(4);

    return {
      width,
      height,
      margin,
      innerW,
      innerH,
      xScale,
      yScale,
      yTicks,
      primaryPath: linePrimary(points) ?? '',
      areaPath: areaPrimary(points) ?? '',
      secondaryPath: lineSecondary ? lineSecondary(points) ?? '' : null,
    };
  }, [points]);

  if (!chart || points.length === 0) {
    return (
      <div className="flex h-44 items-center justify-center text-xs text-[#787774]">
        Click &ldquo;Record Snapshot&rdquo; to begin plotting historical trends.
      </div>
    );
  }

  return (
    <div className="w-full overflow-x-auto">
      <svg
        viewBox={`0 0 ${chart.width} ${chart.height}`}
        className="h-44 w-full min-w-[300px]"
        role="img"
        aria-label={widget.title}
      >
        <g transform={`translate(${chart.margin.left}, ${chart.margin.top})`}>
          {chart.yTicks.map((tick) => {
            const y = chart.yScale(tick);
            return (
              <g key={tick} transform={`translate(0, ${y})`}>
                <line
                  x1={0}
                  x2={chart.innerW}
                  stroke="currentColor"
                  className="text-black/[0.07] dark:text-white/[0.08]"
                />
                <text
                  x={-8}
                  dy="0.32em"
                  textAnchor="end"
                  className="fill-[#787774] font-mono text-[9.5px] dark:fill-[#9B9A97]"
                >
                  {formatCanvasValue(tick, fmt, stealthMode, { compact: true })}
                </text>
              </g>
            );
          })}

          <path d={chart.areaPath} fill="#2383E2" opacity={0.11} />
          {chart.secondaryPath && (
            <path
              d={chart.secondaryPath}
              fill="none"
              stroke="#9B9A97"
              strokeWidth={1.6}
              strokeDasharray="4 3"
            />
          )}
          <path d={chart.primaryPath} fill="none" stroke="#2383E2" strokeWidth={2.2} />

          {points.map((pt, idx) => {
            const x = chart.xScale(`${pt.label}_${idx}`) ?? 0;
            const y = chart.yScale(pt.primary);
            return (
              <g key={`${pt.date}_${idx}`}>
                <circle cx={x} cy={y} r={3.5} fill="#2383E2" stroke="white" strokeWidth={1.2}>
                  <title>
                    {pt.label}: {formatCanvasValue(pt.primary, fmt, stealthMode)}
                  </title>
                </circle>
                <text
                  x={x}
                  y={chart.innerH + 16}
                  textAnchor="middle"
                  className="fill-[#787774] font-mono text-[9.5px] dark:fill-[#9B9A97]"
                >
                  {pt.label}
                </text>
              </g>
            );
          })}
        </g>
      </svg>
    </div>
  );
}

export function DatabaseCanvasView({
  database,
  rows,
  compact = false,
  activeGroupFilter,
  onFilterByGroup,
  onUpdateCanvasConfig,
  onRecordSnapshot,
}: DatabaseCanvasViewProps) {
  const defaultConfig = useMemo(() => generateDefaultCanvasConfig(database), [database]);
  const [localConfig, setLocalConfig] = useState<DatabaseCanvasConfig | null>(null);
  const config = database.canvasConfig ?? localConfig ?? defaultConfig;

  const [promptInput, setPromptInput] = useState('');
  const [promptFeedback, setPromptFeedback] = useState<string | null>(null);
  const [showAddWidget, setShowAddWidget] = useState(false);
  const [newWidgetKind, setNewWidgetKind] = useState<CanvasWidgetKind>('allocation_donut');
  const [newWidgetTitle, setNewWidgetTitle] = useState('');

  const numericProps = useMemo(() => getNumericProperties(database), [database]);
  const categoryProps = useMemo(() => getCategoryProperties(database), [database]);
  const stealthMode = Boolean(config.stealthMode);

  const commitConfig = (next: DatabaseCanvasConfig) => {
    setLocalConfig(next);
    onUpdateCanvasConfig?.(next);
  };

  const kpiWidgets = useMemo(
    () => config.widgets.filter((w) => w.kind === 'kpi'),
    [config.widgets]
  );
  const chartWidgets = useMemo(
    () => config.widgets.filter((w) => w.kind !== 'kpi'),
    [config.widgets]
  );

  const handleApplyPrompt = (e: React.FormEvent) => {
    e.preventDefault();
    if (!promptInput.trim()) return;
    const { config: next, summary } = applyNaturalLanguageCanvasPrompt(
      promptInput,
      database,
      config
    );
    commitConfig(next);
    setPromptFeedback(summary);
    setPromptInput('');
  };

  const handleAddWidget = (e: React.FormEvent) => {
    e.preventDefault();
    const id = `w_${newWidgetKind}_${Date.now().toString(36).slice(-4)}`;
    const primaryNum = numericProps[0];
    const secondaryNum = numericProps[1];
    const groupProp = categoryProps[0];
    const titleProp = database.properties.find((p) => p.type === 'title') ?? database.properties[0];

    const widget: DatabaseCanvasWidget = {
      id,
      kind: newWidgetKind,
      title:
        newWidgetTitle.trim() ||
        (newWidgetKind === 'kpi'
          ? `Total ${primaryNum?.name ?? 'Rows'}`
          : newWidgetKind === 'allocation_donut'
            ? `Allocation by ${groupProp?.name ?? 'Category'}`
            : newWidgetKind === 'comparison_bar'
              ? `${primaryNum?.name ?? 'Metric'} Comparison`
              : newWidgetKind === 'rebalance_bar'
                ? 'Target vs. Actual Weight'
                : 'Historical Trend'),
      subtitle: 'Live sheet widget',
      aggregation: newWidgetKind === 'kpi' ? 'sum' : undefined,
      valuePropId: primaryNum?.id,
      secondaryPropId: secondaryNum?.id,
      groupPropId: groupProp?.id,
      labelPropId: titleProp?.id,
      targetPctPropId: numericProps.find((p) => /target|weight/i.test(p.name))?.id ?? secondaryNum?.id,
      format: inferPropertyNumberFormat(primaryNum),
      span: newWidgetKind === 'trend_line' ? 2 : 1,
    };

    commitConfig({
      ...config,
      widgets: [...config.widgets, widget],
      updatedAt: Date.now(),
    });
    setNewWidgetTitle('');
    setShowAddWidget(false);
  };

  const handleRemoveWidget = (widgetId: string) => {
    commitConfig({
      ...config,
      widgets: config.widgets.filter((w) => w.id !== widgetId),
      updatedAt: Date.now(),
    });
  };

  const handleCaptureSnapshot = () => {
    const snap = createDatabaseSnapshot(database);
    onRecordSnapshot?.(snap);
    setPromptFeedback(
      `Recorded snapshot for ${snap.label} (${formatCanvasValue(snap.primaryTotal, 'currency', stealthMode)}).`
    );
  };

  return (
    <div data-testid="database-canvas-view" className="space-y-4">
      {/* Canvas Header & Action Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-black/[0.08] bg-[#FBFBFA] px-3.5 py-2.5 dark:border-white/[0.09] dark:bg-[#202020]">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <h3 className="truncate text-xs font-semibold tracking-tight text-[#37352F] dark:text-white">
              {config.title || `${database.title} · Live Data Canvas`}
            </h3>
            {activeGroupFilter && activeGroupFilter !== 'ALL' && (
              <button
                type="button"
                onClick={() => onFilterByGroup?.('ALL')}
                className="inline-flex items-center gap-1 rounded border border-[#2383E2]/30 bg-[#2383E2]/10 px-1.5 py-0.5 text-[11px] font-medium text-[#1A5FA8] whitespace-nowrap shrink-0 dark:text-[#7EB9F0]"
              >
                <Filter className="h-3 w-3" />
                {activeGroupFilter} ×
              </button>
            )}
          </div>
          <p className="truncate text-[11px] text-[#787774] dark:text-[#9B9A97]">
            {config.subtitle || 'Updates live on every spreadsheet edit · E2EE encrypted'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            data-testid="canvas-stealth-toggle-btn"
            onClick={() =>
              commitConfig({ ...config, stealthMode: !stealthMode, updatedAt: Date.now() })
            }
            className={`inline-flex h-7 items-center gap-1 rounded border px-2 text-[11.5px] font-medium whitespace-nowrap shrink-0 transition-colors ${
              stealthMode
                ? 'border-[#37352F] bg-[#37352F] text-white dark:border-[#E6E5E1] dark:bg-[#E6E5E1] dark:text-[#191919]'
                : 'border-black/[0.1] bg-white text-[#5A5852] hover:text-[#37352F] dark:border-white/[0.12] dark:bg-[#262626] dark:text-[#B4B3AE] dark:hover:text-white'
            }`}
            title="Mask exact dollar figures while preserving percentages and charts"
          >
            {stealthMode ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
            {stealthMode ? 'Stealth On' : 'Stealth Blur'}
          </button>

          <button
            type="button"
            data-testid="canvas-record-snapshot-btn"
            onClick={handleCaptureSnapshot}
            className="inline-flex h-7 items-center gap-1 rounded border border-black/[0.1] bg-white px-2 text-[11.5px] font-medium text-[#5A5852] whitespace-nowrap shrink-0 hover:text-[#37352F] dark:border-white/[0.12] dark:bg-[#262626] dark:text-[#B4B3AE] dark:hover:text-white"
          >
            <Camera className="h-3.5 w-3.5" />
            Snapshot
          </button>

          <button
            type="button"
            data-testid="canvas-add-widget-btn"
            onClick={() => setShowAddWidget((v) => !v)}
            className="inline-flex h-7 items-center gap-1 rounded border border-black/[0.1] bg-white px-2 text-[11.5px] font-medium text-[#5A5852] whitespace-nowrap shrink-0 hover:text-[#37352F] dark:border-white/[0.12] dark:bg-[#262626] dark:text-[#B4B3AE] dark:hover:text-white"
          >
            <Plus className="h-3.5 w-3.5" />
            Widget
          </button>

          <button
            type="button"
            onClick={() => {
              commitConfig(generateDefaultCanvasConfig(database));
              setPromptFeedback('Auto-generated layout from database schema.');
            }}
            aria-label="Reset canvas layout"
            title="Auto-reset layout from columns"
            className="inline-flex h-7 items-center justify-center rounded border border-black/[0.1] bg-white px-2 text-[#787774] hover:text-[#37352F] dark:border-white/[0.12] dark:bg-[#262626] dark:hover:text-white"
          >
            <RotateCcw className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      {/* Natural-Language Canvas Customizer Bar */}
      <form onSubmit={handleApplyPrompt} className="flex flex-wrap items-center gap-2">
        <div className="relative flex min-w-[220px] flex-1 items-center">
          <Sparkles className="pointer-events-none absolute left-2.5 h-3.5 w-3.5 text-[#2383E2]" />
          <input
            type="text"
            data-testid="canvas-prompt-input"
            value={promptInput}
            onChange={(e) => setPromptInput(e.target.value)}
            placeholder='Customize Canvas (e.g. "add donut by Account", "compare Cost Basis vs Market Value", "enable stealth")'
            className="h-8 w-full rounded-md border border-black/[0.09] bg-white pl-8 pr-3 text-xs text-[#37352F] outline-none focus:border-[#2383E2] dark:border-white/[0.1] dark:bg-[#1E1E1E] dark:text-[#E6E5E1]"
          />
        </div>
        <button
          type="submit"
          data-testid="canvas-prompt-submit"
          className="h-8 rounded-md bg-[#37352F] px-3 text-xs font-medium text-white whitespace-nowrap shrink-0 hover:bg-[#262420] dark:bg-[#E6E5E1] dark:text-[#191919]"
        >
          Apply to Canvas
        </button>
      </form>

      {promptFeedback && (
        <div className="flex items-center justify-between rounded-md border border-[#2383E2]/25 bg-[#2383E2]/[0.06] px-3 py-1.5 text-xs text-[#1A5FA8] dark:text-[#7EB9F0]">
          <span>{promptFeedback}</span>
          <button
            type="button"
            onClick={() => setPromptFeedback(null)}
            className="text-[11px] opacity-75 hover:opacity-100"
          >
            Dismiss
          </button>
        </div>
      )}

      {showAddWidget && (
        <form
          onSubmit={handleAddWidget}
          className="flex flex-wrap items-center gap-2 rounded-lg border border-black/[0.08] bg-[#FBFBFA] p-2.5 dark:border-white/[0.09] dark:bg-[#202020]"
        >
          <select
            aria-label="Widget type"
            value={newWidgetKind}
            onChange={(e) => setNewWidgetKind(e.target.value as CanvasWidgetKind)}
            className="h-8 rounded border border-black/[0.1] bg-white px-2 text-xs text-[#37352F] outline-none dark:border-white/[0.12] dark:bg-[#262626] dark:text-white"
          >
            <option value="kpi">KPI Metric Card</option>
            <option value="allocation_donut">Allocation Donut Chart</option>
            <option value="comparison_bar">Grouped Comparison Bars</option>
            <option value="rebalance_bar">Target vs. Actual Rebalance</option>
            <option value="trend_line">Historical Trend Line</option>
          </select>
          <input
            type="text"
            value={newWidgetTitle}
            onChange={(e) => setNewWidgetTitle(e.target.value)}
            placeholder="Custom widget title (optional)..."
            className="h-8 min-w-[180px] flex-1 rounded border border-black/[0.1] bg-white px-2.5 text-xs text-[#37352F] outline-none dark:border-white/[0.12] dark:bg-[#262626] dark:text-white"
          />
          <button
            type="submit"
            className="h-8 rounded bg-[#2383E2] px-3 text-xs font-medium text-white whitespace-nowrap shrink-0"
          >
            Add Widget
          </button>
        </form>
      )}

      {/* KPI Summary Strip */}
      {kpiWidgets.length > 0 && (
        <div
          className={`grid gap-3 ${
            compact
              ? 'grid-cols-2'
              : 'grid-cols-2 lg:grid-cols-4'
          }`}
        >
          {kpiWidgets.map((widget) => {
            const metric = computeKpiMetric(database, rows, widget, stealthMode);
            const hasDelta = metric.deltaPercent !== undefined;
            return (
              <div
                key={widget.id}
                data-testid={`canvas-kpi-${widget.id}`}
                className="group relative rounded-lg border border-black/[0.08] bg-white p-3.5 dark:border-white/[0.09] dark:bg-[#1E1E1E]"
              >
                <div className="flex items-start justify-between gap-2">
                  <span className="truncate text-[11.5px] font-medium text-[#787774] dark:text-[#9B9A97]">
                    {widget.title}
                  </span>
                  <button
                    type="button"
                    onClick={() => handleRemoveWidget(widget.id)}
                    aria-label={`Remove ${widget.title}`}
                    className="rounded p-0.5 text-[#9B9A97] opacity-0 transition-opacity hover:text-rose-600 group-hover:opacity-100"
                  >
                    <Trash2 className="h-3 w-3" />
                  </button>
                </div>
                <div className="mt-1.5 flex items-baseline gap-2">
                  <span
                    className={`font-mono text-xl font-semibold tracking-tight tabular-nums ${
                      hasDelta
                        ? metric.isPositive
                          ? 'text-emerald-700 dark:text-emerald-400'
                          : 'text-rose-600 dark:text-rose-400'
                        : 'text-[#37352F] dark:text-white'
                    }`}
                  >
                    {metric.formattedValue}
                  </span>
                  {metric.formattedDeltaPct && (
                    <span
                      className={`inline-flex items-center gap-0.5 font-mono text-xs font-medium tabular-nums ${
                        metric.isPositive
                          ? 'text-emerald-700 dark:text-emerald-400'
                          : 'text-rose-600 dark:text-rose-400'
                      }`}
                    >
                      {metric.isPositive ? (
                        <TrendingUp className="h-3 w-3" />
                      ) : (
                        <TrendingDown className="h-3 w-3" />
                      )}
                      {metric.formattedDeltaPct}
                    </span>
                  )}
                </div>
                {widget.subtitle && (
                  <p className="mt-1 truncate text-[11px] text-[#9B9A97]">{widget.subtitle}</p>
                )}
              </div>
            );
          })}
        </div>
      )}

      {/* Visualization Widget Grid */}
      <div className={`grid gap-4 ${compact ? 'grid-cols-1' : 'grid-cols-1 lg:grid-cols-2'}`}>
        {chartWidgets.map((widget) => (
          <div
            key={widget.id}
            data-testid={`canvas-widget-${widget.kind}`}
            className={`group rounded-lg border border-black/[0.08] bg-white p-4 dark:border-white/[0.09] dark:bg-[#1E1E1E] ${
              !compact && widget.span === 2 ? 'lg:col-span-2' : ''
            }`}
          >
            <div className="mb-3 flex items-start justify-between gap-2">
              <div className="min-w-0">
                <h4 className="truncate text-[13px] font-semibold text-[#37352F] dark:text-white">
                  {widget.title}
                </h4>
                {widget.subtitle && (
                  <p className="truncate text-[11px] text-[#787774] dark:text-[#9B9A97]">
                    {widget.subtitle}
                  </p>
                )}
              </div>
              <button
                type="button"
                onClick={() => handleRemoveWidget(widget.id)}
                aria-label={`Remove ${widget.title}`}
                className="rounded p-1 text-[#9B9A97] opacity-0 transition-opacity hover:bg-black/[0.05] hover:text-rose-600 group-hover:opacity-100 dark:hover:bg-white/[0.08]"
              >
                <Trash2 className="h-3.5 w-3.5" />
              </button>
            </div>

            {widget.kind === 'allocation_donut' && (
              <AllocationDonutWidget
                database={database}
                rows={rows}
                widget={widget}
                stealthMode={stealthMode}
                activeGroupFilter={activeGroupFilter}
                onFilterByGroup={onFilterByGroup}
              />
            )}
            {widget.kind === 'comparison_bar' && (
              <ComparisonBarWidget
                database={database}
                rows={rows}
                widget={widget}
                stealthMode={stealthMode}
              />
            )}
            {widget.kind === 'rebalance_bar' && (
              <RebalanceBarWidget
                database={database}
                rows={rows}
                widget={widget}
                stealthMode={stealthMode}
              />
            )}
            {widget.kind === 'trend_line' && (
              <TrendLineWidget
                database={database}
                rows={rows}
                widget={widget}
                stealthMode={stealthMode}
              />
            )}
          </div>
        ))}
      </div>
    </div>
  );
}
