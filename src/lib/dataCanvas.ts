import type {
  DatabaseCanvasConfig,
  DatabaseCanvasWidget,
  DatabaseProperty,
  DatabaseRow,
  DatabaseSnapshotRecord,
  NotionDatabase,
} from '../types/notion';
import { getOrderedRows } from './crdt';
import { evaluateDatabaseFormula } from './notionFeatures';

export const CANVAS_PALETTE = [
  '#2383E2', // Folio cobalt
  '#0F7B6C', // Emerald slate
  '#D97706', // Warm amber
  '#7C3AED', // Violet
  '#E11D48', // Rose crimson
  '#0284C7', // Cerulean
  '#4F46E5', // Indigo
  '#65A30D', // Olive
];

/**
 * Resolves a numeric value for either a `number` column or a `formula` column.
 */
export function resolveNumericCellValue(
  row: DatabaseRow,
  prop: DatabaseProperty | undefined,
  properties: DatabaseProperty[]
): number {
  if (!prop) return 0;
  if (prop.type === 'formula') {
    const raw = evaluateDatabaseFormula(prop.formula ?? '', row, properties);
    const cleaned = raw.replace(/[$,%\s,]/g, '');
    const parsed = Number(cleaned);
    return Number.isFinite(parsed) ? parsed : 0;
  }
  if (prop.type === 'number') {
    const parsed = Number(row.properties[prop.id]);
    return Number.isFinite(parsed) ? parsed : 0;
  }
  const fallback = Number(row.properties[prop.id]);
  return Number.isFinite(fallback) ? fallback : 0;
}

/**
 * Infers display format (`currency`, `percent`, or `number`) from property metadata or name.
 */
export function inferPropertyNumberFormat(
  prop: DatabaseProperty | undefined
): 'currency' | 'percent' | 'number' {
  if (!prop) return 'number';
  if (prop.format) return prop.format;
  const lower = prop.name.toLowerCase();
  if (/%|pct|percent|return|weight|rate|yield|used/i.test(lower)) return 'percent';
  if (
    /\$|cost|price|value|budget|actual|spend|gain|loss|variance|amount|balance|revenue|profit|cash|income|net/i.test(
      lower
    )
  ) {
    return 'currency';
  }
  return 'number';
}

/**
 * Formats numbers cleanly with tabular-ready precision and optional Stealth Privacy Blur.
 */
export function formatCanvasValue(
  value: number,
  format: 'currency' | 'percent' | 'number' = 'number',
  stealthMode = false,
  options?: { signed?: boolean; compact?: boolean }
): string {
  if (!Number.isFinite(value)) return '—';
  const signed = options?.signed ?? false;
  const prefix = signed && value > 0 ? '+' : '';

  if (format === 'currency') {
    if (stealthMode) return value < 0 ? '-$•••,•••' : '$•••,•••';
    const absVal = Math.abs(value);
    const sign = value < 0 ? '-' : prefix;
    if (options?.compact && absVal >= 1_000_000) {
      return `${sign}$${(absVal / 1_000_000).toFixed(2)}M`;
    }
    if (options?.compact && absVal >= 10_000) {
      return `${sign}$${(absVal / 1_000).toFixed(1)}k`;
    }
    return `${sign}$${absVal.toLocaleString('en-US', {
      minimumFractionDigits: absVal >= 1000 ? 0 : 2,
      maximumFractionDigits: absVal >= 1000 ? 0 : 2,
    })}`;
  }

  if (format === 'percent') {
    return `${prefix}${value.toFixed(1)}%`;
  }

  const rounded = Math.round(value * 100) / 100;
  return `${prefix}${rounded.toLocaleString('en-US')}`;
}

export function getNumericProperties(database: NotionDatabase): DatabaseProperty[] {
  return database.properties.filter((p) => p.type === 'number' || p.type === 'formula');
}

export function getCategoryProperties(database: NotionDatabase): DatabaseProperty[] {
  return database.properties.filter(
    (p) => p.type === 'select' || p.type === 'status' || p.type === 'title'
  );
}

/**
 * Automatically inspects a database's columns and generates an editorial Live Data Canvas layout.
 */
export function generateDefaultCanvasConfig(database: NotionDatabase): DatabaseCanvasConfig {
  const numericProps = getNumericProperties(database);
  const selectProps = database.properties.filter((p) => p.type === 'select' || p.type === 'status');
  const titleProp = database.properties.find((p) => p.type === 'title') ?? database.properties[0];
  const dateProp = database.properties.find((p) => p.type === 'date');

  const findByPattern = (list: DatabaseProperty[], regex: RegExp) =>
    list.find((p) => regex.test(p.name));

  const marketValueProp = findByPattern(numericProps, /market\s*value|current\s*value|net\s*value/i);
  const costBasisProp = findByPattern(numericProps, /cost\s*basis|total\s*cost/i);
  const gainLossProp = findByPattern(numericProps, /gain|profit|pnl|p&l/i);
  const targetWeightProp = findByPattern(numericProps, /target\s*weight|target\s*%/i);

  const budgetedProp = findByPattern(numericProps, /budget/i);
  const actualProp = findByPattern(numericProps, /actual|spent|spending|expense/i);
  const varianceProp = findByPattern(numericProps, /variance|remaining|delta/i);

  const assetClassProp =
    findByPattern(selectProps, /asset\s*class|category|sector|type|group/i) ?? selectProps[0];

  const widgets: DatabaseCanvasWidget[] = [];

  // 1. Portfolio-specialized layout
  if (marketValueProp && costBasisProp) {
    widgets.push(
      {
        id: 'w_kpi_value',
        kind: 'kpi',
        title: marketValueProp.name,
        subtitle: 'Live portfolio mark-to-market',
        aggregation: 'sum',
        valuePropId: marketValueProp.id,
        format: 'currency',
      },
      {
        id: 'w_kpi_cost',
        kind: 'kpi',
        title: costBasisProp.name,
        subtitle: 'Total invested capital',
        aggregation: 'sum',
        valuePropId: costBasisProp.id,
        format: 'currency',
      },
      {
        id: 'w_kpi_gain',
        kind: 'kpi',
        title: gainLossProp ? gainLossProp.name : 'Unrealized Gain / Loss',
        subtitle: 'Market Value minus Cost Basis',
        aggregation: 'delta',
        valuePropId: marketValueProp.id,
        secondaryPropId: costBasisProp.id,
        format: 'currency',
      },
      {
        id: 'w_kpi_positions',
        kind: 'kpi',
        title: 'Active Holdings',
        subtitle: 'Tracked positions in sheet',
        aggregation: 'count',
        valuePropId: marketValueProp.id,
        format: 'number',
      }
    );

    if (assetClassProp) {
      widgets.push({
        id: 'w_donut_alloc',
        kind: 'allocation_donut',
        title: `Allocation by ${assetClassProp.name}`,
        subtitle: 'Click any segment to filter holdings',
        groupPropId: assetClassProp.id,
        valuePropId: marketValueProp.id,
        format: 'currency',
        span: 1,
      });
    }

    widgets.push({
      id: 'w_bar_compare',
      kind: 'comparison_bar',
      title: `${costBasisProp.name} vs. ${marketValueProp.name}`,
      subtitle: 'Position-level capital efficiency',
      labelPropId: titleProp?.id,
      valuePropId: marketValueProp.id,
      secondaryPropId: costBasisProp.id,
      format: 'currency',
      span: 1,
    });

    if (targetWeightProp && titleProp) {
      widgets.push({
        id: 'w_rebalance',
        kind: 'rebalance_bar',
        title: 'Target vs. Actual Weight (%)',
        subtitle: 'Drift highlights overweight and underweight positions',
        labelPropId: titleProp.id,
        valuePropId: marketValueProp.id,
        targetPctPropId: targetWeightProp.id,
        format: 'percent',
        span: 1,
      });
    }

    widgets.push({
      id: 'w_trend_networth',
      kind: 'trend_line',
      title: 'Net Worth & Cost Basis Trend',
      subtitle: 'Historical checkpoints (use Record Snapshot to append)',
      valuePropId: marketValueProp.id,
      secondaryPropId: costBasisProp.id,
      datePropId: dateProp?.id,
      format: 'currency',
      span: targetWeightProp ? 1 : 2,
    });

    return {
      title: `${database.title} · Live Canvas`,
      subtitle: 'Real-time portfolio telemetry derived from your encrypted spreadsheet',
      stealthMode: false,
      widgets,
      updatedAt: Date.now(),
    };
  }

  // 2. Costs vs. Spending layout
  if (budgetedProp && actualProp) {
    widgets.push(
      {
        id: 'w_kpi_budget',
        kind: 'kpi',
        title: budgetedProp.name,
        subtitle: 'Planned allocation',
        aggregation: 'sum',
        valuePropId: budgetedProp.id,
        format: 'currency',
      },
      {
        id: 'w_kpi_actual',
        kind: 'kpi',
        title: actualProp.name,
        subtitle: 'Recorded spending',
        aggregation: 'sum',
        valuePropId: actualProp.id,
        format: 'currency',
      },
      {
        id: 'w_kpi_variance',
        kind: 'kpi',
        title: varianceProp ? varianceProp.name : 'Budget Remaining',
        subtitle: 'Budgeted minus Actual',
        aggregation: 'delta',
        valuePropId: budgetedProp.id,
        secondaryPropId: actualProp.id,
        format: 'currency',
      },
      {
        id: 'w_kpi_items',
        kind: 'kpi',
        title: 'Tracked Line Items',
        subtitle: 'Active budget entries',
        aggregation: 'count',
        valuePropId: actualProp.id,
        format: 'number',
      }
    );

    if (assetClassProp) {
      widgets.push({
        id: 'w_donut_spend',
        kind: 'allocation_donut',
        title: `Spending Share by ${assetClassProp.name}`,
        subtitle: 'Click a category slice to filter rows',
        groupPropId: assetClassProp.id,
        valuePropId: actualProp.id,
        format: 'currency',
        span: 1,
      });
    }

    widgets.push({
      id: 'w_bar_budget_actual',
      kind: 'comparison_bar',
      title: `${budgetedProp.name} vs. ${actualProp.name}`,
      subtitle: 'Category and item variance inspection',
      labelPropId: titleProp?.id,
      valuePropId: actualProp.id,
      secondaryPropId: budgetedProp.id,
      format: 'currency',
      span: 1,
    });

    widgets.push({
      id: 'w_trend_spending',
      kind: 'trend_line',
      title: 'Spending Velocity Over Time',
      subtitle: 'Monthly spending snapshots vs. planned budget',
      valuePropId: actualProp.id,
      secondaryPropId: budgetedProp.id,
      datePropId: dateProp?.id,
      format: 'currency',
      span: 2,
    });

    return {
      title: `${database.title} · Live Canvas`,
      subtitle: 'Live costs vs. spending analytics synced with your sheet',
      stealthMode: false,
      widgets,
      updatedAt: Date.now(),
    };
  }

  // 3. Universal fallback for ANY Folio database (Product Roadmap, custom CSV, etc.)
  const primaryNum = numericProps[0];
  const secondaryNum = numericProps[1];

  widgets.push({
    id: 'w_kpi_count',
    kind: 'kpi',
    title: 'Total Records',
    subtitle: 'Active rows in database',
    aggregation: 'count',
    valuePropId: primaryNum?.id ?? titleProp?.id,
    format: 'number',
  });

  if (primaryNum) {
    widgets.push(
      {
        id: 'w_kpi_sum',
        kind: 'kpi',
        title: `Total ${primaryNum.name}`,
        subtitle: 'Sum across filtered rows',
        aggregation: 'sum',
        valuePropId: primaryNum.id,
        format: inferPropertyNumberFormat(primaryNum),
      },
      {
        id: 'w_kpi_avg',
        kind: 'kpi',
        title: `Average ${primaryNum.name}`,
        subtitle: 'Mean per record',
        aggregation: 'avg',
        valuePropId: primaryNum.id,
        format: inferPropertyNumberFormat(primaryNum),
      }
    );
  }

  if (secondaryNum) {
    widgets.push({
      id: 'w_kpi_second',
      kind: 'kpi',
      title: `Total ${secondaryNum.name}`,
      subtitle: 'Secondary metric rollup',
      aggregation: 'sum',
      valuePropId: secondaryNum.id,
      format: inferPropertyNumberFormat(secondaryNum),
    });
  }

  if (assetClassProp) {
    widgets.push({
      id: 'w_donut_generic',
      kind: 'allocation_donut',
      title: `Breakdown by ${assetClassProp.name}`,
      subtitle: primaryNum ? `Weighted by ${primaryNum.name}` : 'Record count distribution',
      groupPropId: assetClassProp.id,
      valuePropId: primaryNum?.id,
      format: primaryNum ? inferPropertyNumberFormat(primaryNum) : 'number',
      span: 1,
    });
  }

  if (primaryNum && titleProp) {
    widgets.push({
      id: 'w_bar_generic',
      kind: 'comparison_bar',
      title: secondaryNum
        ? `${primaryNum.name} vs. ${secondaryNum.name}`
        : `${primaryNum.name} by ${titleProp.name}`,
      subtitle: 'Live table breakdown',
      labelPropId: titleProp.id,
      valuePropId: primaryNum.id,
      secondaryPropId: secondaryNum?.id,
      format: inferPropertyNumberFormat(primaryNum),
      span: assetClassProp ? 1 : 2,
    });
  }

  if (dateProp || (database.snapshots && database.snapshots.length > 0)) {
    widgets.push({
      id: 'w_trend_generic',
      kind: 'trend_line',
      title: primaryNum ? `${primaryNum.name} Trend` : 'Activity Timeline',
      subtitle: 'Snapshot & dated row trajectory',
      valuePropId: primaryNum?.id,
      datePropId: dateProp?.id,
      format: primaryNum ? inferPropertyNumberFormat(primaryNum) : 'number',
      span: 2,
    });
  }

  return {
    title: `${database.title} · Live Canvas`,
    subtitle: 'Interactive visualizations powered directly by your Folio spreadsheet',
    stealthMode: false,
    widgets,
    updatedAt: Date.now(),
  };
}

export interface ComputedKpiResult {
  value: number;
  deltaPercent?: number;
  isPositive?: boolean;
  formattedValue: string;
  formattedDeltaPct?: string;
}

export function computeKpiMetric(
  database: NotionDatabase,
  rows: DatabaseRow[],
  widget: DatabaseCanvasWidget,
  stealthMode = false
): ComputedKpiResult {
  const primaryProp = database.properties.find((p) => p.id === widget.valuePropId);
  const secondaryProp = database.properties.find((p) => p.id === widget.secondaryPropId);
  const fmt = widget.format ?? inferPropertyNumberFormat(primaryProp);
  const agg = widget.aggregation ?? 'sum';

  if (agg === 'count') {
    return {
      value: rows.length,
      formattedValue: formatCanvasValue(rows.length, 'number', false),
    };
  }

  const values = rows.map((r) => resolveNumericCellValue(r, primaryProp, database.properties));

  if (agg === 'delta' && secondaryProp) {
    const primarySum = values.reduce((acc, n) => acc + n, 0);
    const secondarySum = rows
      .map((r) => resolveNumericCellValue(r, secondaryProp, database.properties))
      .reduce((acc, n) => acc + n, 0);
    const delta = primarySum - secondarySum;
    const pct = secondarySum !== 0 ? (delta / Math.abs(secondarySum)) * 100 : 0;
    return {
      value: delta,
      deltaPercent: pct,
      isPositive: delta >= 0,
      formattedValue: formatCanvasValue(delta, fmt, stealthMode, { signed: true }),
      formattedDeltaPct: formatCanvasValue(pct, 'percent', false, { signed: true }),
    };
  }

  let result = 0;
  if (agg === 'sum') {
    result = values.reduce((acc, n) => acc + n, 0);
  } else if (agg === 'avg') {
    result = values.length > 0 ? values.reduce((acc, n) => acc + n, 0) / values.length : 0;
  } else if (agg === 'min') {
    result = values.length > 0 ? Math.min(...values) : 0;
  } else if (agg === 'max') {
    result = values.length > 0 ? Math.max(...values) : 0;
  }

  return {
    value: result,
    formattedValue: formatCanvasValue(result, fmt, stealthMode),
  };
}

export interface AllocationSlice {
  label: string;
  value: number;
  percent: number;
  color: string;
  rowCount: number;
}

export function computeAllocationDonut(
  database: NotionDatabase,
  rows: DatabaseRow[],
  groupPropId: string | undefined,
  valuePropId: string | undefined
): AllocationSlice[] {
  const groupProp = database.properties.find((p) => p.id === groupPropId);
  const valueProp = database.properties.find((p) => p.id === valuePropId);
  const buckets = new Map<string, { value: number; count: number }>();

  for (const row of rows) {
    const key = groupProp ? String(row.properties[groupProp.id] ?? 'Uncategorized') || 'Uncategorized' : 'All';
    const amount = valueProp ? Math.max(0, resolveNumericCellValue(row, valueProp, database.properties)) : 1;
    const prev = buckets.get(key) ?? { value: 0, count: 0 };
    buckets.set(key, { value: prev.value + amount, count: prev.count + 1 });
  }

  const entries = Array.from(buckets.entries())
    .map(([label, stats]) => ({ label, value: stats.value, rowCount: stats.count }))
    .filter((item) => item.value > 0)
    .sort((a, b) => b.value - a.value);

  const total = entries.reduce((sum, item) => sum + item.value, 0);
  return entries.map((item, idx) => ({
    ...item,
    percent: total > 0 ? (item.value / total) * 100 : 0,
    color: CANVAS_PALETTE[idx % CANVAS_PALETTE.length],
  }));
}

export interface ComparisonBarItem {
  rowId: string;
  label: string;
  primary: number;
  secondary?: number;
  delta?: number;
}

export function computeComparisonBars(
  database: NotionDatabase,
  rows: DatabaseRow[],
  labelPropId: string | undefined,
  primaryPropId: string | undefined,
  secondaryPropId?: string
): ComparisonBarItem[] {
  const labelProp =
    database.properties.find((p) => p.id === labelPropId) ??
    database.properties.find((p) => p.type === 'title') ??
    database.properties[0];
  const primaryProp = database.properties.find((p) => p.id === primaryPropId);
  const secondaryProp = secondaryPropId
    ? database.properties.find((p) => p.id === secondaryPropId)
    : undefined;

  return rows
    .map((row) => {
      const label = labelProp ? String(row.properties[labelProp.id] ?? 'Untitled') : row.id;
      const primary = resolveNumericCellValue(row, primaryProp, database.properties);
      const secondary = secondaryProp
        ? resolveNumericCellValue(row, secondaryProp, database.properties)
        : undefined;
      return {
        rowId: row.id,
        label,
        primary,
        secondary,
        delta: secondary !== undefined ? primary - secondary : undefined,
      };
    })
    .slice(0, 12);
}

export interface RebalanceItem {
  rowId: string;
  label: string;
  actualPct: number;
  targetPct: number;
  driftPct: number;
  rebalanceAmount: number;
}

export function computeRebalanceBars(
  database: NotionDatabase,
  rows: DatabaseRow[],
  labelPropId: string | undefined,
  valuePropId: string | undefined,
  targetPctPropId: string | undefined
): RebalanceItem[] {
  const labelProp =
    database.properties.find((p) => p.id === labelPropId) ??
    database.properties.find((p) => p.type === 'title');
  const valueProp = database.properties.find((p) => p.id === valuePropId);
  const targetProp = database.properties.find((p) => p.id === targetPctPropId);

  const rowValues = rows.map((row) => ({
    row,
    val: Math.max(0, resolveNumericCellValue(row, valueProp, database.properties)),
  }));
  const totalValue = rowValues.reduce((sum, item) => sum + item.val, 0);

  return rowValues
    .map(({ row, val }) => {
      const label = labelProp ? String(row.properties[labelProp.id] ?? 'Untitled') : row.id;
      const actualPct = totalValue > 0 ? (val / totalValue) * 100 : 0;
      const targetPct = resolveNumericCellValue(row, targetProp, database.properties);
      const driftPct = actualPct - targetPct;
      const targetDollar = (targetPct / 100) * totalValue;
      return {
        rowId: row.id,
        label,
        actualPct: Math.round(actualPct * 10) / 10,
        targetPct: Math.round(targetPct * 10) / 10,
        driftPct: Math.round(driftPct * 10) / 10,
        rebalanceAmount: Math.round((targetDollar - val) * 100) / 100,
      };
    })
    .slice(0, 10);
}

export interface TrendPoint {
  date: string;
  label: string;
  primary: number;
  secondary?: number;
}

export function computeTrendSeries(
  database: NotionDatabase,
  rows: DatabaseRow[],
  valuePropId: string | undefined,
  datePropId: string | undefined
): TrendPoint[] {
  if (database.snapshots && database.snapshots.length > 0) {
    return [...database.snapshots]
      .sort((a, b) => a.date.localeCompare(b.date))
      .map((snap) => ({
        date: snap.date,
        label: snap.label,
        primary: snap.primaryTotal,
        secondary: snap.secondaryTotal,
      }));
  }

  const dateProp =
    database.properties.find((p) => p.id === datePropId) ??
    database.properties.find((p) => p.type === 'date');
  const valueProp = database.properties.find((p) => p.id === valuePropId);

  if (!dateProp) return [];

  const byDate = new Map<string, number>();
  for (const row of rows) {
    const rawDate = String(row.properties[dateProp.id] ?? '').trim();
    if (!rawDate) continue;
    const val = valueProp ? resolveNumericCellValue(row, valueProp, database.properties) : 1;
    byDate.set(rawDate, (byDate.get(rawDate) ?? 0) + val);
  }

  return Array.from(byDate.entries())
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([date, primary]) => ({
      date,
      label: date,
      primary,
    }));
}

/**
 * Captures a timestamped snapshot of the database's primary & secondary rollups for historical Trend Charts.
 */
export function createDatabaseSnapshot(
  database: NotionDatabase,
  label?: string
): DatabaseSnapshotRecord {
  const rows = getOrderedRows(database);
  const numericProps = getNumericProperties(database);
  const primaryProp =
    numericProps.find((p) => /market\s*value|actual|total/i.test(p.name)) ?? numericProps[0];
  const secondaryProp =
    numericProps.find(
      (p) => p.id !== primaryProp?.id && /cost\s*basis|budget/i.test(p.name)
    ) ?? numericProps[1];

  const primaryTotal = rows.reduce(
    (sum, row) => sum + resolveNumericCellValue(row, primaryProp, database.properties),
    0
  );
  const secondaryTotal = secondaryProp
    ? rows.reduce(
        (sum, row) => sum + resolveNumericCellValue(row, secondaryProp, database.properties),
        0
      )
    : undefined;

  const isoDate = new Date().toISOString().slice(0, 10);
  return {
    id: `snap_${Date.now().toString(36)}`,
    date: isoDate,
    label: label?.trim() || isoDate,
    primaryTotal: Math.round(primaryTotal * 100) / 100,
    secondaryTotal: secondaryTotal !== undefined ? Math.round(secondaryTotal * 100) / 100 : undefined,
    deltaTotal:
      secondaryTotal !== undefined ? Math.round((primaryTotal - secondaryTotal) * 100) / 100 : undefined,
    rowCount: rows.length,
  };
}

/**
 * Deterministic natural-language Canvas customization engine (works 100% offline & safely — never executes HTML/JS).
 */
export function applyNaturalLanguageCanvasPrompt(
  prompt: string,
  database: NotionDatabase,
  currentConfig: DatabaseCanvasConfig
): { config: DatabaseCanvasConfig; summary: string } {
  const q = prompt.trim().toLowerCase();
  if (!q) {
    return { config: currentConfig, summary: 'Enter an instruction to customize widgets.' };
  }

  const numericProps = getNumericProperties(database);
  const selectProps = database.properties.filter((p) => p.type === 'select' || p.type === 'status');
  const titleProp = database.properties.find((p) => p.type === 'title') ?? database.properties[0];

  if (/\breset\b|\bauto\b|\bdefault\b/.test(q)) {
    return {
      config: generateDefaultCanvasConfig(database),
      summary: 'Reset Canvas widgets using automatic schema detection.',
    };
  }

  if (/\bstealth\b|\bblur\b|\bhide\s+(numbers|dollars|amounts|money)\b/.test(q)) {
    const nextStealth = !/\boff\b|\bdisable\b|\bshow\b/.test(q);
    return {
      config: { ...currentConfig, stealthMode: nextStealth, updatedAt: Date.now() },
      summary: nextStealth
        ? 'Enabled Stealth Privacy Blur ($•••,•••) across dollar metrics.'
        : 'Disabled Stealth Privacy Blur.',
    };
  }

  const matchedNum =
    numericProps.find((p) => q.includes(p.name.toLowerCase())) ??
    numericProps.find((p) =>
      p.name
        .toLowerCase()
        .split(/\s+/)
        .some((part) => part.length >= 4 && q.includes(part))
    ) ??
    numericProps[0];

  const matchedGroup =
    selectProps.find((p) => q.includes(p.name.toLowerCase())) ??
    selectProps.find((p) =>
      p.name
        .toLowerCase()
        .split(/\s+/)
        .some((part) => part.length >= 4 && q.includes(part))
    ) ??
    selectProps[0];

  const idSuffix = Date.now().toString(36).slice(-4);

  if (/\bdonut\b|\bpie\b|\ballocation\b|\bbreakdown\b|\bby\s+/.test(q) && matchedGroup) {
    const newWidget: DatabaseCanvasWidget = {
      id: `w_donut_${idSuffix}`,
      kind: 'allocation_donut',
      title: `${matchedNum ? matchedNum.name : 'Records'} by ${matchedGroup.name}`,
      subtitle: 'Custom breakdown added via Canvas prompt',
      groupPropId: matchedGroup.id,
      valuePropId: matchedNum?.id,
      format: inferPropertyNumberFormat(matchedNum),
      span: 1,
    };
    return {
      config: {
        ...currentConfig,
        widgets: [...currentConfig.widgets, newWidget],
        updatedAt: Date.now(),
      },
      summary: `Added Allocation Donut grouped by "${matchedGroup.name}".`,
    };
  }

  if (/\brebalance\b|\btarget\b|\bdrift\b/.test(q)) {
    const targetProp =
      numericProps.find((p) => /target|weight/i.test(p.name)) ?? numericProps[numericProps.length - 1];
    const newWidget: DatabaseCanvasWidget = {
      id: `w_rebal_${idSuffix}`,
      kind: 'rebalance_bar',
      title: 'Target vs. Actual Allocation Drift',
      subtitle: 'Added via Canvas prompt',
      labelPropId: titleProp?.id,
      valuePropId: matchedNum?.id,
      targetPctPropId: targetProp?.id,
      format: 'percent',
      span: 1,
    };
    return {
      config: {
        ...currentConfig,
        widgets: [...currentConfig.widgets, newWidget],
        updatedAt: Date.now(),
      },
      summary: 'Added Target vs. Actual Rebalance widget.',
    };
  }

  if (/\btrend\b|\bline\b|\bhistory\b|\bover\s+time\b|\bsnapshot\b/.test(q)) {
    const newWidget: DatabaseCanvasWidget = {
      id: `w_trend_${idSuffix}`,
      kind: 'trend_line',
      title: `${matchedNum ? matchedNum.name : 'Portfolio'} Historical Trend`,
      subtitle: 'Added via Canvas prompt',
      valuePropId: matchedNum?.id,
      format: inferPropertyNumberFormat(matchedNum),
      span: 2,
    };
    return {
      config: {
        ...currentConfig,
        widgets: [...currentConfig.widgets, newWidget],
        updatedAt: Date.now(),
      },
      summary: `Added Trend Line chart for "${matchedNum?.name ?? 'records'}".`,
    };
  }

  if (/\bcompare\b|\bbar\b|\bvs\b|\bversus\b/.test(q) && matchedNum) {
    const otherNum = numericProps.find((p) => p.id !== matchedNum.id && q.includes(p.name.toLowerCase())) ??
      numericProps.find((p) => p.id !== matchedNum.id);
    const newWidget: DatabaseCanvasWidget = {
      id: `w_bar_${idSuffix}`,
      kind: 'comparison_bar',
      title: otherNum ? `${matchedNum.name} vs. ${otherNum.name}` : `${matchedNum.name} Comparison`,
      subtitle: 'Added via Canvas prompt',
      labelPropId: titleProp?.id,
      valuePropId: matchedNum.id,
      secondaryPropId: otherNum?.id,
      format: inferPropertyNumberFormat(matchedNum),
      span: 1,
    };
    return {
      config: {
        ...currentConfig,
        widgets: [...currentConfig.widgets, newWidget],
        updatedAt: Date.now(),
      },
      summary: `Added Comparison Bar chart (${newWidget.title}).`,
    };
  }

  // Default: add KPI card for matched metric
  const agg = /\bavg\b|\baverage\b|\bmean\b/.test(q)
    ? 'avg'
    : /\bmax\b|\bhighest\b/.test(q)
      ? 'max'
      : /\bmin\b|\blowest\b/.test(q)
        ? 'min'
        : /\bcount\b/.test(q)
          ? 'count'
          : 'sum';

  const newKpi: DatabaseCanvasWidget = {
    id: `w_kpi_${idSuffix}`,
    kind: 'kpi',
    title: matchedNum ? `${agg.toUpperCase()} · ${matchedNum.name}` : 'Record Count',
    subtitle: 'Custom KPI added via Canvas prompt',
    aggregation: matchedNum ? agg : 'count',
    valuePropId: matchedNum?.id,
    format: inferPropertyNumberFormat(matchedNum),
  };

  return {
    config: {
      ...currentConfig,
      widgets: [newKpi, ...currentConfig.widgets],
      updatedAt: Date.now(),
    },
    summary: `Added KPI card "${newKpi.title}".`,
  };
}
