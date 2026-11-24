import test from 'node:test';
import assert from 'node:assert/strict';
import type { DatabaseProperty, DatabaseRow, NotionPage } from '../types/notion';
import { createHlcState, mergeDatabaseRow, tickHlc } from './crdt';
import { createInitialWorkspace } from './seedData';
import {
  applyPerPageUndoDelta,
  buildInitialDatabaseRowPage,
  capturePerPageUndoDelta,
  evaluateSavedDatabaseView,
  mergeBlocksContent,
  planSkillExecutionProposal,
  runSwitchBarBenchmarkSuite,
  splitBlockContentAtCursor,
} from './betterThanNotion';

test('mergeDatabaseRow preserves concurrent offline edits to distinct columns (commutative, associative, idempotent)', () => {
  const baseHlc = tickHlc(createHlcState('seed', 1_700_000_000_000), 1_700_000_000_000).hlc;
  const kenHlc = tickHlc(createHlcState('kenDev', 1_700_000_010_000), 1_700_000_010_000).hlc;
  const agentHlc = tickHlc(createHlcState('codexDev', 1_700_000_020_000), 1_700_000_020_000).hlc;
  const thirdHlc = tickHlc(createHlcState('mobileDev', 1_700_000_030_000), 1_700_000_030_000).hlc;

  const baseRow: DatabaseRow = {
    id: 'dl_3',
    order: 'G',
    hlc: baseHlc,
    properties: {
      dl_decision: 'COUNCIL-BUILD-1 funding',
      dl_kens_answer: '',
      dl_recommendation: 'Initial draft',
      dl_status: 'Open',
    },
  };

  // Replica A (Riley offline): answers dl_kens_answer and attaches row pageId
  const replicaA: DatabaseRow = {
    ...baseRow,
    pageId: 'rowpage_dl_3',
    hlc: kenHlc,
    properties: {
      ...baseRow.properties,
      dl_kens_answer: 'Use real tariff treasury ledger',
    },
    propertyHlcs: {
      dl_kens_answer: kenHlc,
    },
  };

  // Replica B (Agent online later): updates dl_recommendation (higher row.hlc, untouched dl_kens_answer)
  const replicaB: DatabaseRow = {
    ...baseRow,
    hlc: agentHlc,
    properties: {
      ...baseRow.properties,
      dl_recommendation: 'Cap orders by shipyard hull slots',
    },
    propertyHlcs: {
      dl_recommendation: agentHlc,
    },
  };

  // Replica C (Mobile): flips dl_status to Answered
  const replicaC: DatabaseRow = {
    ...baseRow,
    hlc: thirdHlc,
    properties: {
      ...baseRow.properties,
      dl_status: 'Answered',
    },
    propertyHlcs: {
      dl_status: thirdHlc,
    },
  };

  const mergedAB = mergeDatabaseRow(replicaA, replicaB);
  const mergedBA = mergeDatabaseRow(replicaB, replicaA);

  // Both concurrent column edits + row pageId survive!
  assert.equal(mergedAB.properties.dl_kens_answer, 'Use real tariff treasury ledger');
  assert.equal(mergedAB.properties.dl_recommendation, 'Cap orders by shipyard hull slots');
  assert.equal(mergedAB.pageId, 'rowpage_dl_3');

  // Commutativity
  assert.deepEqual(mergedAB, mergedBA);

  // Idempotency (both legacy row without propertyHlcs and merged row)
  assert.deepEqual(mergeDatabaseRow(baseRow, baseRow), baseRow);
  assert.deepEqual(mergeDatabaseRow(mergedAB, mergedAB), mergedAB);

  // Associativity
  const leftAssoc = mergeDatabaseRow(mergeDatabaseRow(replicaA, replicaB), replicaC);
  const rightAssoc = mergeDatabaseRow(replicaA, mergeDatabaseRow(replicaB, replicaC));
  assert.deepEqual(leftAssoc, rightAssoc);
  assert.equal(leftAssoc.properties.dl_kens_answer, 'Use real tariff treasury ledger');
  assert.equal(leftAssoc.properties.dl_recommendation, 'Cap orders by shipyard hull slots');
  assert.equal(leftAssoc.properties.dl_status, 'Answered');
});

test('evaluateSavedDatabaseView evaluates compound AND/OR filter rules and multi-column sort stack', () => {
  const props: DatabaseProperty[] = [
    { id: 'title', name: 'Decision', type: 'title' },
    { id: 'area', name: 'Area', type: 'select', options: ['Economy', 'Military'] },
    { id: 'blocks', name: 'Blocks work', type: 'checkbox' },
    { id: 'count', name: 'Open count', type: 'number' },
    { id: 'status', name: 'Status', type: 'status', options: ['Open', 'Answered'] },
  ];

  const rows: DatabaseRow[] = [
    {
      id: 'r1',
      order: 'A',
      hlc: '1',
      properties: { title: 'Alpha', area: 'Military', blocks: false, count: 1, status: 'Open' },
    },
    {
      id: 'r2',
      order: 'B',
      hlc: '1',
      properties: { title: 'Beta', area: 'Economy', blocks: true, count: 3, status: 'Open' },
    },
    {
      id: 'r3',
      order: 'C',
      hlc: '1',
      properties: { title: 'Gamma', area: 'Economy', blocks: true, count: 1, status: 'Open' },
    },
    {
      id: 'r4',
      order: 'D',
      hlc: '1',
      properties: { title: 'Delta', area: 'Economy', blocks: false, count: 0, status: 'Answered' },
    },
  ];

  // Compound AND: status == Open AND blocks == checked, sorted by count DESC then title ASC
  const openBlockers = evaluateSavedDatabaseView({
    rows,
    properties: props,
    filterConjunction: 'and',
    filters: [
      { id: 'f1', propId: 'status', operator: 'equals', value: 'Open' },
      { id: 'f2', propId: 'blocks', operator: 'is_checked' },
    ],
    sorts: [
      { id: 's1', propId: 'count', direction: 'desc' },
      { id: 's2', propId: 'title', direction: 'asc' },
    ],
  });
  assert.deepEqual(
    openBlockers.map((r) => r.id),
    ['r2', 'r3']
  );

  // Compound OR: area == Military OR status == Answered
  const orResult = evaluateSavedDatabaseView({
    rows,
    properties: props,
    filterConjunction: 'or',
    filters: [
      { id: 'f1', propId: 'area', operator: 'equals', value: 'Military' },
      { id: 'f2', propId: 'status', operator: 'equals', value: 'Answered' },
    ],
    sorts: [],
  });
  assert.deepEqual(
    orResult.map((r) => r.id),
    ['r1', 'r4']
  );

  // Negative check: impossible AND filter returns empty array cleanly
  const impossible = evaluateSavedDatabaseView({
    rows,
    properties: props,
    filterConjunction: 'and',
    filters: [
      { id: 'f1', propId: 'status', operator: 'equals', value: 'Answered' },
      { id: 'f2', propId: 'blocks', operator: 'is_checked' },
    ],
    sorts: [],
  });
  assert.equal(impossible.length, 0);
});

test('planSkillExecutionProposal generates revision-pinned proposal and rejects disabled skills', () => {
  const ws = createInitialWorkspace('testSkill');
  const enabledSkill = ws.pages.page_skill_ailive_research;
  assert.ok(enabledSkill, 'Expected seeded AiLive research skill');

  const res = planSkillExecutionProposal({
    skillPage: enabledSkill,
    allPages: ws.pages,
    existingPendingProposals: [],
  });
  assert.equal(res.ok, true);
  if (res.ok) {
    assert.equal(res.nextSkillUses, (enabledSkill.skillUses ?? 0) + 1);
    assert.equal(res.proposalPayload.targetPageId, 'page_decision_ledger');
    assert.equal(res.proposalPayload.proposalType, 'task_update');
    assert.ok(res.proposalPayload.baseRevision.length > 5);
    assert.ok(res.proposalPayload.afterSummary.includes('Verified via Run #'));
  }

  // Negative check: disabled skill (`page_skill_release_gate` has skillEnabled: false)
  const disabledSkill = ws.pages.page_skill_release_gate;
  const blocked = planSkillExecutionProposal({
    skillPage: disabledSkill,
    allPages: ws.pages,
  });
  assert.equal(blocked.ok, false);
  if (!blocked.ok) {
    assert.match(blocked.reason, /disabled/i);
  }
});

test('splitBlockContentAtCursor and mergeBlocksContent preserve exact substrings and cursor offsets', () => {
  const splitMid = splitBlockContentAtCursor(
    { type: 'paragraph', content: 'Ship tariff ledger before shipyard orders' },
    18
  );
  assert.equal(splitMid.convertCurrentToParagraphOnly, false);
  assert.equal(splitMid.beforeContent, 'Ship tariff ledger');
  assert.equal(splitMid.afterContent, ' before shipyard orders');
  assert.equal(splitMid.nextBlockType, 'paragraph');

  // Empty bullet item converts to paragraph instead of spawning infinite empty bullets
  const emptyBullet = splitBlockContentAtCursor(
    { type: 'bulleted_list', content: '   ' },
    0
  );
  assert.equal(emptyBullet.convertCurrentToParagraphOnly, true);

  // Merge back into previous block restores exact string and cursor offset
  const merged = mergeBlocksContent(
    { content: splitMid.beforeContent },
    { content: splitMid.afterContent }
  );
  assert.equal(merged.mergedContent, 'Ship tariff ledger before shipyard orders');
  assert.equal(merged.cursorOffset, 18);
});

test('O(1) per-page undo/redo delta snapshots clone only touched pages on 1,000-page workspace and row pages hydrate cleanly', () => {
  const pages: Record<string, NotionPage> = {};
  for (let i = 0; i < 1000; i += 1) {
    const id = `p_${i}`;
    pages[id] = {
      id,
      title: `Doc ${i}`,
      icon: '📄',
      parentId: null,
      pageType: 'page',
      isFavorite: false,
      isTrashed: false,
      mcpExposed: false,
      tags: [],
      style: { font: 'sans', smallText: false, fullWidth: false },
      blocks: {
        b1: { id: 'b1', type: 'paragraph', content: `Body ${i}`, order: 'G', hlc: '001-0000-dev' },
      },
      order: 'G',
      createdAt: 100,
      updatedAt: 100,
      hlc: '001-0000-dev',
    };
  }

  const untouchedRefBefore = pages.p_999;
  const delta = capturePerPageUndoDelta(pages, ['p_7'], 'Rename Doc 7');
  assert.deepEqual(Object.keys(delta.beforePages), ['p_7']);

  const mutatedPages = {
    ...pages,
    p_7: { ...pages.p_7, title: 'Renamed Doc 7', hlc: '002-0000-dev' },
  };

  const undone = applyPerPageUndoDelta({
    currentPages: mutatedPages,
    entry: delta,
    hlc: '003-0000-dev',
  });
  assert.equal(undone.nextPages.p_7.title, 'Doc 7');
  assert.equal(undone.nextPages.p_999, untouchedRefBefore, 'Untouched pages must share reference without cloning');

  const redone = applyPerPageUndoDelta({
    currentPages: undone.nextPages,
    entry: undone.inverseEntry,
    hlc: '004-0000-dev',
  });
  assert.equal(redone.nextPages.p_7.title, 'Renamed Doc 7');

  // Verify database row page hydration seeds existing row.notes into BlockEditor
  const ws = createInitialWorkspace('rowPageTest');
  const ledgerPage = ws.pages.page_decision_ledger;
  const rowDl3 = ledgerPage.database!.rows.dl_3;
  const rowPage = buildInitialDatabaseRowPage({
    databasePage: ledgerPage,
    row: rowDl3,
    rowPageId: 'rowpage_dl_3',
    hlc: '005-0000-dev',
  });
  assert.equal(rowPage.isDatabaseRowPage, true);
  assert.equal(rowPage.sourceDatabasePageId, 'page_decision_ledger');
  assert.equal(rowPage.sourceRowId, 'dl_3');
  assert.ok(Object.values(rowPage.blocks)[0].content.includes('Council treasury ledger'));
});

test('runSwitchBarBenchmarkSuite passes all 5 matched switch-bar continuity exercises', () => {
  const ws = createInitialWorkspace('switchBench');
  const report = runSwitchBarBenchmarkSuite(ws.pages);
  assert.equal(report.totalCount, 5);
  assert.equal(report.passedCount, 5);
  assert.equal(report.allPassed, true);
  assert.equal(report.staleProofCount, 0);
});
