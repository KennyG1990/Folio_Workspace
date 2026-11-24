import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createInitialWorkspace } from './seedData';
import {
  buildRowFormulaContext,
  buildScopedSnapshotPayload,
  collectDailyTimeline,
  computeSmartConnectorPath,
  computeVirtualWindow,
  evaluateRollupProperty,
  filterPagesByObjectType,
  findSyncedBlockLocations,
  inkStrokeToSvgPath,
  planButtonExecution,
} from './beyondNotion';
import { evaluateDatabaseFormula } from './notionFeatures';
import { buildEncryptedSearchIndex, searchEncryptedIndex } from './encryptedSearch';
import type { NotionDatabase, NotionPage } from '../types/notion';

describe('Phase 1 — Cross-Database Relations, Multi-Hop Rollups, Action Buttons & Synced Blocks', () => {
  it('evaluates cross-DB sum, percent_checked, and formulas referencing rollups on seeded Sprint Execution', () => {
    const ws = createInitialWorkspace('test');
    const sprintsPage = ws.pages.page_sprints;
    assert.ok(sprintsPage?.database);
    const db = sprintsPage.database;
    const row1 = db.rows.sp_row_1; // linked to row_1 (8), row_2 (13), row_5 (3) => 24

    const effortProp = db.properties.find((p) => p.id === 'sp_total_effort')!;
    const donePctProp = db.properties.find((p) => p.id === 'sp_done_pct')!;
    const velocityProp = db.properties.find((p) => p.id === 'sp_velocity')!;

    const effort = evaluateRollupProperty(effortProp, row1, db, ws.pages);
    assert.equal(effort.raw, 24);
    assert.equal(effort.formatted, '24');

    const donePct = evaluateRollupProperty(donePctProp, row1, db, ws.pages);
    assert.equal(donePct.raw, 100);
    assert.equal(donePct.formatted, '100%');

    const formulaRow = buildRowFormulaContext(row1, db, ws.pages);
    const velocity = evaluateDatabaseFormula(velocityProp.formula!, formulaRow, db.properties);
    assert.equal(velocity, '240');
  });

  it('supports 2-hop rollups-of-rollups and halts cleanly on cyclic relations (#CYCLE)', () => {
    const ws = createInitialWorkspace('test');
    // Create a Program Portfolio DB rolling up Sprint Execution's "Total Effort" rollup (2-hop!)
    const programDb: NotionDatabase = {
      id: 'db_programs',
      title: 'Programs',
      icon: '🏛️',
      defaultView: 'table',
      groupByPropertyId: 'pg_title',
      hlc: '0001-0000-test',
      properties: [
        { id: 'pg_title', name: 'Program', type: 'title' },
        { id: 'pg_sprints', name: 'Sprints', type: 'relation', relationDatabasePageId: 'page_sprints' },
        {
          id: 'pg_program_effort',
          name: 'Program Effort',
          type: 'rollup',
          rollupRelationPropId: 'pg_sprints',
          rollupTargetPropId: 'sp_total_effort',
          rollupAggregation: 'sum',
        },
      ],
      rows: {
        prog_1: {
          id: 'prog_1',
          order: 'V',
          hlc: '0001-0000-test',
          properties: {
            pg_title: 'Folio Q4 Release',
            pg_sprints: ['sp_row_1', 'sp_row_2'], // 24 + 10 = 34
          },
        },
      },
    };
    const pages: Record<string, NotionPage> = {
      ...ws.pages,
      page_programs: {
        ...ws.pages.page_sprints,
        id: 'page_programs',
        title: 'Programs',
        database: programDb,
      },
    };

    const twoHop = evaluateRollupProperty(
      programDb.properties[2],
      programDb.rows.prog_1,
      programDb,
      pages
    );
    assert.equal(twoHop.raw, 34);

    // Self-referential cycle guard check
    const cyclicDb: NotionDatabase = {
      id: 'db_cycle',
      title: 'Cyclic',
      icon: '♾️',
      defaultView: 'table',
      groupByPropertyId: 'c_title',
      hlc: '0001-0000-test',
      properties: [
        { id: 'c_title', name: 'Item', type: 'title' },
        { id: 'c_rel', name: 'Self', type: 'relation', relationDatabasePageId: 'page_cycle' },
        {
          id: 'c_roll',
          name: 'Loop',
          type: 'rollup',
          rollupRelationPropId: 'c_rel',
          rollupTargetPropId: 'c_roll',
          rollupAggregation: 'sum',
        },
      ],
      rows: {
        r1: { id: 'r1', order: 'V', hlc: '0001-0000-test', properties: { c_title: 'Self', c_rel: ['r1'] } },
      },
    };
    pages.page_cycle = {
      ...ws.pages.page_sprints,
      id: 'page_cycle',
      database: cyclicDb,
    };

    const cyclicRes = evaluateRollupProperty(
      cyclicDb.properties[2],
      cyclicDb.rows.r1,
      cyclicDb,
      pages
    );
    assert.equal(cyclicRes.raw, 0);
  });

  it('evaluates conditional if/then/else action button plans without eval', () => {
    const ws = createInitialWorkspace('test');
    const sprintsDb = ws.pages.page_sprints.database!;
    const spec = sprintsDb.properties.find((p) => p.id === 'sp_action')!.buttonConfig!;

    // Active sprint -> matches condition (status != Completed) -> sets Completed
    const activePlan = planButtonExecution(spec, { row: sprintsDb.rows.sp_row_2, page: ws.pages.page_sprints });
    assert.equal(activePlan.matched, true);
    assert.deepEqual(activePlan.actionsToRun, [
      { kind: 'set_row_property', propId: 'sp_status', value: 'Completed' },
    ]);

    // Completed sprint -> takes elseActions -> sets Active
    const completedPlan = planButtonExecution(spec, { row: sprintsDb.rows.sp_row_1, page: ws.pages.page_sprints });
    assert.equal(completedPlan.matched, false);
    assert.deepEqual(completedPlan.actionsToRun, [
      { kind: 'set_row_property', propId: 'sp_status', value: 'Active' },
    ]);
  });

  it('finds live CRDT synced block transclusions across multiple non-trashed pages', () => {
    const ws = createInitialWorkspace('test');
    ws.pages.page_welcome.blocks.sync_a = {
      id: 'sync_a',
      type: 'synced_block',
      content: 'Shared Golden Rule',
      syncGroupId: 'sg_1',
      order: 'z1',
      hlc: '0001-0000-test',
    };
    ws.pages.page_rfc.blocks.sync_b = {
      id: 'sync_b',
      type: 'synced_block',
      content: 'Shared Golden Rule',
      syncGroupId: 'sg_1',
      order: 'z1',
      hlc: '0001-0000-test',
    };

    const locs = findSyncedBlockLocations(ws.pages, 'sg_1');
    assert.equal(locs.length, 2);
    assert.deepEqual(
      locs.map((l) => l.pageId).sort(),
      ['page_rfc', 'page_welcome']
    );
  });
});

describe('Phase 2 & 3 — Daily Timeline, Typed Objects & Zero-Leak Property-Masked E2EE Sharing', () => {
  it('collects due database rows and filters typed objects cleanly', () => {
    const ws = createInitialWorkspace('test');
    const timeline = collectDailyTimeline(ws.pages, '2026-11-28');
    assert.equal(timeline.dueRows.length, 1);
    assert.match(timeline.dueRows[0].rowTitle, /MCP JSON-RPC 2\.0/);

    const meetings = filterPagesByObjectType(ws.pages, 'meeting');
    assert.equal(meetings.length, 1);
    assert.equal(meetings[0].id, 'page_meetings');
  });

  it('strips sensitive/excluded database columns before E2EE snapshot encryption (zero-leak check)', () => {
    const ws = createInitialWorkspace('test');
    const roadmap = ws.pages.page_roadmap;

    // Default allowlist automatically excludes sensitive `prop_internal_cost` ($24,000, $39,000, ...)
    const scoped = buildScopedSnapshotPayload(
      roadmap,
      {
        scopeMode: 'database_view_only',
        statusFilter: 'Shipped',
      },
      ws.pages
    );

    assert.equal(scoped.blocks.length, 0);
    assert.ok(scoped.database);
    assert.equal(scoped.scopeSummary.maskedColumns, 1);
    assert.equal(scoped.database.rows.length, 3); // 3 Shipped rows

    const serialized = JSON.stringify(scoped);
    assert.equal(serialized.includes('prop_internal_cost'), false);
    assert.equal(serialized.includes('Internal Cost'), false);
    assert.equal(serialized.includes('24000'), false);
    assert.equal(serialized.includes('39000'), false);
  });
});

describe('Phase 4 — Smart Connectors, Ink Paths, 10k Virtual Window & Posting-List Search', () => {
  it('computes bounded DOM windows (< 45 rows) across 10,000 database rows', () => {
    const win = computeVirtualWindow({
      totalCount: 10_000,
      scrollTop: 180_000,
      viewportHeight: 520,
      rowHeight: 40,
      overscan: 8,
    });
    assert.ok(win.renderedCount <= 35, `Expected <= 35 rendered rows, got ${win.renderedCount}`);
    assert.equal(win.topSpacerPx + win.renderedCount * 40 + win.bottomSpacerPx, 10_000 * 40);
  });

  it('builds SVG ink paths and cardinal port-snapped connectors', () => {
    const d = inkStrokeToSvgPath([
      { x: 10, y: 20 },
      { x: 40, y: 55 },
      { x: 80, y: 60 },
    ]);
    assert.match(d, /^M 10\.0 20\.0 Q/);

    const conn = computeSmartConnectorPath(
      { x: 0, y: 0, width: 200, height: 100 },
      { x: 400, y: 10, width: 200, height: 100 },
      'curved'
    );
    assert.equal(conn.fromPort, 'right');
    assert.equal(conn.toPort, 'left');
  });

  it('indexes and searches posting lists across columns, typed objects, and database rows', () => {
    const ws = createInitialWorkspace('test');
    ws.pages.page_welcome.blocks.col_test = {
      id: 'col_test',
      type: 'columns',
      content: '',
      columns: [
        { id: 'c1', title: 'Left', content: 'quasar_transclusion_token' },
        { id: 'c2', title: 'Right', content: 'Right column prose' },
      ],
      order: 'z9',
      hlc: '0001-0000-test',
    };

    const idx = buildEncryptedSearchIndex(ws.pages);
    assert.ok(idx.postings.has('quasar_transclusion_token'));
    const hits = searchEncryptedIndex(idx, 'quasar_transclusion_token');
    assert.equal(hits.length, 1);
    assert.equal(hits[0].pageId, 'page_welcome');
  });
});
