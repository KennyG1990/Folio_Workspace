import test from 'node:test';
import assert from 'node:assert/strict';
import type { NotionDatabase } from '../types/notion';
import {
  applyNaturalLanguageCanvasPrompt,
  computeAllocationDonut,
  computeComparisonBars,
  computeKpiMetric,
  computeRebalanceBars,
  createDatabaseSnapshot,
  formatCanvasValue,
  generateDefaultCanvasConfig,
} from './dataCanvas';
import { getOrderedRows } from './crdt';

function makePortfolioDb(): NotionDatabase {
  return {
    id: 'db_port_test',
    title: 'Investment Portfolio',
    icon: '📈',
    defaultView: 'split',
    groupByPropertyId: 'p_class',
    hlc: '1-0-test',
    properties: [
      { id: 'p_ticker', name: 'Ticker', type: 'title' },
      { id: 'p_class', name: 'Asset Class', type: 'select', options: ['Equity', 'Crypto', 'Cash'] },
      { id: 'p_account', name: 'Account', type: 'select', options: ['Brokerage', 'Roth IRA'] },
      { id: 'p_shares', name: 'Shares', type: 'number' },
      { id: 'p_avg', name: 'Avg Cost', type: 'number', format: 'currency' },
      { id: 'p_price', name: 'Current Price', type: 'number', format: 'currency' },
      { id: 'p_target', name: 'Target Weight %', type: 'number', format: 'percent' },
      {
        id: 'p_cost',
        name: 'Cost Basis',
        type: 'formula',
        formula: 'round(prop("Shares") * prop("Avg Cost"), 2)',
        format: 'currency',
      },
      {
        id: 'p_val',
        name: 'Market Value',
        type: 'formula',
        formula: 'round(prop("Shares") * prop("Current Price"), 2)',
        format: 'currency',
      },
      {
        id: 'p_gain',
        name: 'Gain / Loss',
        type: 'formula',
        formula: 'round((prop("Current Price") - prop("Avg Cost")) * prop("Shares"), 2)',
        format: 'currency',
      },
    ],
    rows: {
      r1: {
        id: 'r1',
        order: 'a0',
        hlc: '1-0-test',
        properties: {
          p_ticker: 'VOO',
          p_class: 'Equity',
          p_account: 'Roth IRA',
          p_shares: 100,
          p_avg: 400,
          p_price: 500,
          p_target: 60,
        },
      },
      r2: {
        id: 'r2',
        order: 'a1',
        hlc: '1-0-test',
        properties: {
          p_ticker: 'BTC',
          p_class: 'Crypto',
          p_account: 'Brokerage',
          p_shares: 0.5,
          p_avg: 60000,
          p_price: 80000,
          p_target: 20,
        },
      },
      r3: {
        id: 'r3',
        order: 'a2',
        hlc: '1-0-test',
        properties: {
          p_ticker: 'HYSA Cash',
          p_class: 'Cash',
          p_account: 'Brokerage',
          p_shares: 10000,
          p_avg: 1,
          p_price: 1,
          p_target: 20,
        },
      },
    },
  };
}

test('generateDefaultCanvasConfig detects portfolio schema and creates KPI + D3 widgets', () => {
  const db = makePortfolioDb();
  const cfg = generateDefaultCanvasConfig(db);

  assert.equal(cfg.widgets.filter((w) => w.kind === 'kpi').length, 4);
  assert.ok(cfg.widgets.some((w) => w.kind === 'allocation_donut'));
  assert.ok(cfg.widgets.some((w) => w.kind === 'comparison_bar'));
  assert.ok(cfg.widgets.some((w) => w.kind === 'rebalance_bar'));
  assert.ok(cfg.widgets.some((w) => w.kind === 'trend_line'));
});

test('computeKpiMetric evaluates formula sums, delta gains, and Stealth Privacy Blur', () => {
  const db = makePortfolioDb();
  const rows = getOrderedRows(db);
  const cfg = generateDefaultCanvasConfig(db);

  const valWidget = cfg.widgets.find((w) => w.id === 'w_kpi_value')!;
  const gainWidget = cfg.widgets.find((w) => w.id === 'w_kpi_gain')!;

  // VOO: 50,000 + BTC: 40,000 + Cash: 10,000 = 100,000
  const valKpi = computeKpiMetric(db, rows, valWidget, false);
  assert.equal(valKpi.value, 100000);
  assert.equal(valKpi.formattedValue, '$100,000');

  // Stealth mode blurs currency while preserving percentage delta
  const stealthVal = computeKpiMetric(db, rows, valWidget, true);
  assert.equal(stealthVal.formattedValue, '$•••,•••');

  // Cost Basis = 40,000 + 30,000 + 10,000 = 80,000 -> Gain = +20,000 (+25.0%)
  const gainKpi = computeKpiMetric(db, rows, gainWidget, true);
  assert.equal(gainKpi.value, 20000);
  assert.equal(gainKpi.formattedValue, '$•••,•••');
  assert.equal(gainKpi.formattedDeltaPct, '+25.0%');
});

test('computeAllocationDonut, computeComparisonBars, and computeRebalanceBars compute exact portfolio math', () => {
  const db = makePortfolioDb();
  const rows = getOrderedRows(db);

  const slices = computeAllocationDonut(db, rows, 'p_class', 'p_val');
  assert.equal(slices.length, 3);
  assert.equal(slices[0].label, 'Equity');
  assert.equal(slices[0].percent, 50);

  const bars = computeComparisonBars(db, rows, 'p_ticker', 'p_val', 'p_cost');
  assert.equal(bars[0].label, 'VOO');
  assert.equal(bars[0].primary, 50000);
  assert.equal(bars[0].secondary, 40000);
  assert.equal(bars[0].delta, 10000);

  const rebalance = computeRebalanceBars(db, rows, 'p_ticker', 'p_val', 'p_target');
  const btc = rebalance.find((r) => r.label === 'BTC')!;
  // BTC actual 40% vs target 20% -> +20% overweight -> rebalance -$20,000
  assert.equal(btc.actualPct, 40);
  assert.equal(btc.targetPct, 20);
  assert.equal(btc.driftPct, 20);
  assert.equal(btc.rebalanceAmount, -20000);
});

test('applyNaturalLanguageCanvasPrompt adds grouped donut and toggles stealth mode safely', () => {
  const db = makePortfolioDb();
  const base = generateDefaultCanvasConfig(db);

  const r1 = applyNaturalLanguageCanvasPrompt('add donut by Account', db, base);
  assert.equal(r1.config.widgets.length, base.widgets.length + 1);
  const added = r1.config.widgets[r1.config.widgets.length - 1];
  assert.equal(added.kind, 'allocation_donut');
  assert.equal(added.groupPropId, 'p_account');

  const r2 = applyNaturalLanguageCanvasPrompt('enable stealth mode', db, r1.config);
  assert.equal(r2.config.stealthMode, true);
  assert.equal(formatCanvasValue(12500, 'currency', true), '$•••,•••');

  const snap = createDatabaseSnapshot(db, 'Nov 2026');
  assert.equal(snap.primaryTotal, 100000);
  assert.equal(snap.secondaryTotal, 80000);
  assert.equal(snap.deltaTotal, 20000);
});
