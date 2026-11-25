import test from 'node:test';
import assert from 'node:assert/strict';
import type { DatabaseProperty, DatabaseRow, NotionBlock, NotionDatabase } from '../types/notion';
import {
  addSimpleTableColumn,
  addSimpleTableRow,
  allocateNextUniqueId,
  buildCalendarMonthGrid,
  buildCalendarWeekGrid,
  classifyStatusGroup,
  collectDescendantBlockIds,
  computeBidirectionalRelationPatch,
  computeTimelineDependencies,
  createDefaultSimpleTable,
  deleteSimpleTableColumn,
  deleteSimpleTableRow,
  flattenHierarchicalRows,
  getColumnChildBlocks,
  partitionNestedBlocks,
  resolveLinkedDatabaseSavedViews,
  sanitizeAndClassifyEmbedUrl,
  updateSimpleTableCell,
  validateDatabaseFormSubmission,
} from './notionParity';
import { evaluateDatabaseFormula } from './notionFeatures';
import { extractHeadingsFromBlocks } from './tocOutline';

test('SimpleTable 2D grid operations preserve rectangular invariants and clamp minimum 1x1 size', () => {
  let tbl = createDefaultSimpleTable(2, 2);
  assert.equal(tbl.rows.length, 2);
  assert.equal(tbl.rows[0].length, 2);
  assert.equal(tbl.hasColumnHeader, true);

  tbl = updateSimpleTableCell(tbl, 1, 1, '$4,250');
  assert.equal(tbl.rows[1][1], '$4,250');

  tbl = addSimpleTableRow(tbl, 0);
  assert.equal(tbl.rows.length, 3);
  assert.equal(tbl.rows[2][1], '$4,250');

  tbl = addSimpleTableColumn(tbl);
  assert.equal(tbl.rows[0].length, 3);
  assert.equal(tbl.rows[0][2], 'Column 3');

  // Negative check: deleting down to 1x1 never produces 0 rows or 0 columns
  tbl = deleteSimpleTableRow(tbl, 2);
  tbl = deleteSimpleTableRow(tbl, 1);
  tbl = deleteSimpleTableRow(tbl, 0); // clamped at 1 row
  assert.equal(tbl.rows.length, 1);

  tbl = deleteSimpleTableColumn(tbl, 2);
  tbl = deleteSimpleTableColumn(tbl, 1);
  tbl = deleteSimpleTableColumn(tbl, 0); // clamped at 1 column
  assert.equal(tbl.rows[0].length, 1);
});

test('partitionNestedBlocks nests container children, assigns columnId buckets, and promotes cyclic or orphaned blocks', () => {
  const blocks: NotionBlock[] = [
    { id: 'b_toggle', type: 'toggle_h2', content: 'Architecture Section', order: 'a', hlc: '1' },
    {
      id: 'b_child_1',
      type: 'todo',
      content: 'Nested checklist item',
      parentBlockId: 'b_toggle',
      order: 'b',
      hlc: '1',
    },
    {
      id: 'b_cols',
      type: 'columns',
      content: '',
      columns: [
        { id: 'c1', content: '' },
        { id: 'c2', content: '' },
      ],
      order: 'c',
      hlc: '1',
    },
    {
      id: 'b_col2_code',
      type: 'code',
      content: 'const x = 1;',
      parentBlockId: 'b_cols',
      columnId: 'c2',
      order: 'd',
      hlc: '1',
    },
    // Orphaned child (missing parent) -> promoted safely to topLevel
    {
      id: 'b_orphan',
      type: 'paragraph',
      content: 'Orphaned note',
      parentBlockId: 'missing_parent',
      order: 'e',
      hlc: '1',
    },
    // Cycle A <-> B -> promoted safely without infinite loop
    {
      id: 'b_cyc_a',
      type: 'toggle',
      content: 'Cycle A',
      parentBlockId: 'b_cyc_b',
      order: 'f',
      hlc: '1',
    },
    {
      id: 'b_cyc_b',
      type: 'toggle',
      content: 'Cycle B',
      parentBlockId: 'b_cyc_a',
      order: 'g',
      hlc: '1',
    },
  ];

  const { topLevelBlocks, childrenByParentId } = partitionNestedBlocks(blocks);
  assert.deepEqual(
    topLevelBlocks.map((b) => b.id),
    ['b_toggle', 'b_cols', 'b_orphan', 'b_cyc_a', 'b_cyc_b']
  );
  assert.deepEqual(
    (childrenByParentId.get('b_toggle') ?? []).map((b) => b.id),
    ['b_child_1']
  );

  const col2Kids = getColumnChildBlocks(childrenByParentId.get('b_cols'), 'c2', 'c1');
  assert.equal(col2Kids.length, 1);
  assert.equal(col2Kids[0].id, 'b_col2_code');

  // Toggle headings also register in TOCOutline
  const headings = extractHeadingsFromBlocks(blocks);
  assert.equal(headings.length, 1);
  assert.equal(headings[0].text, 'Architecture Section');
  assert.equal(headings[0].level, 2);

  // Descendant cascade collection
  const map = Object.fromEntries(blocks.map((b) => [b.id, b]));
  assert.deepEqual(collectDescendantBlockIds(map, 'b_toggle'), ['b_child_1']);
});

test('sanitizeAndClassifyEmbedUrl blocks dangerous URL schemes and classifies video/pdf/bookmark URLs', () => {
  const blockedJs = sanitizeAndClassifyEmbedUrl('javascript:alert(1)');
  assert.equal(blockedJs.ok, false);

  const blockedData = sanitizeAndClassifyEmbedUrl('data:text/html,<script>evil()</script>');
  assert.equal(blockedData.ok, false);

  const yt = sanitizeAndClassifyEmbedUrl('https://www.youtube.com/watch?v=dQw4w9WgXcQ');
  assert.equal(yt.ok, true);
  if (yt.ok) {
    assert.equal(yt.mediaKind, 'video');
    assert.equal(yt.embedSrc, 'https://www.youtube.com/embed/dQw4w9WgXcQ');
  }

  const bookmark = sanitizeAndClassifyEmbedUrl('https://developer.mozilla.org/en-US/docs/Web');
  assert.equal(bookmark.ok, true);
  if (bookmark.ok) {
    assert.equal(bookmark.hostname, 'developer.mozilla.org');
    assert.equal(bookmark.mediaKind, 'bookmark');
  }
});

test('buildCalendarMonthGrid and buildCalendarWeekGrid bucket scheduled and unscheduled rows accurately', () => {
  const rows: DatabaseRow[] = [
    {
      id: 'r1',
      properties: { title: 'Kickoff', due: '2026-11-25' },
      order: 'a',
      hlc: '1',
    },
    {
      id: 'r2',
      properties: { title: 'Backlog Item' },
      order: 'b',
      hlc: '1',
    },
  ];

  const month = buildCalendarMonthGrid({
    year: 2026,
    monthIndex0: 10, // November
    rows,
    datePropId: 'due',
    todayIso: '2026-11-25',
  });
  assert.equal(month.cells.length, 42);
  assert.equal(month.headerLabel, 'November 2026');
  assert.equal(month.unscheduledRows.length, 1);
  const nov25 = month.cells.find((c) => c.dateIso === '2026-11-25');
  assert.ok(nov25);
  assert.equal(nov25.isToday, true);
  assert.equal(nov25.rows.length, 1);
  assert.equal(nov25.rows[0].id, 'r1');

  const week = buildCalendarWeekGrid({
    anchorDateIso: '2026-11-25',
    rows,
    datePropId: 'due',
    todayIso: '2026-11-25',
  });
  assert.equal(week.cells.length, 7);
  assert.equal(week.cells.some((c) => c.rows.length === 1), true);
});

test('flattenHierarchicalRows, computeTimelineDependencies, and computeBidirectionalRelationPatch handle sub-items, cycles, and two-way backlinks', () => {
  const rows: DatabaseRow[] = [
    { id: 'epic_1', properties: { title: 'Epic' }, order: 'a', hlc: '1' },
    {
      id: 'sub_1',
      parentRowId: 'epic_1',
      blockedByRowIds: ['epic_1'],
      properties: { title: 'Subtask 1' },
      order: 'b',
      hlc: '1',
    },
    // Self-cycle negative check
    {
      id: 'cyc_1',
      parentRowId: 'cyc_1',
      blockedByRowIds: ['cyc_1', 'missing_row'],
      properties: { title: 'Self Cycle' },
      order: 'c',
      hlc: '1',
    },
  ];

  const expanded = flattenHierarchicalRows(rows);
  assert.equal(expanded.length, 3);
  assert.equal(expanded[0].row.id, 'epic_1');
  assert.equal(expanded[0].childCount, 1);
  assert.equal(expanded[1].row.id, 'sub_1');
  assert.equal(expanded[1].depth, 1);
  assert.equal(expanded[2].row.id, 'cyc_1');
  assert.equal(expanded[2].depth, 0);

  const collapsed = flattenHierarchicalRows(rows, new Set(['epic_1']));
  assert.equal(collapsed.length, 2);

  const deps = computeTimelineDependencies(rows);
  assert.deepEqual(deps, [{ blockerRowId: 'epic_1', dependentRowId: 'sub_1' }]);

  // Two-way relation patch: link t2, unlink t1
  const targetRows: Record<string, DatabaseRow> = {
    t1: { id: 't1', properties: { back_rel: ['src_row', 'other_row'] }, order: 'a', hlc: '1' },
    t2: { id: 't2', properties: { back_rel: [] }, order: 'b', hlc: '1' },
  };
  const patch = computeBidirectionalRelationPatch({
    sourceRowId: 'src_row',
    previousValue: ['t1'],
    nextValue: ['t2'],
    targetRows,
    pairedTargetPropId: 'back_rel',
  });
  assert.deepEqual(patch, [
    { rowId: 't2', nextLinkedIds: ['src_row'] },
    { rowId: 't1', nextLinkedIds: ['other_row'] },
  ]);
});

test('allocateNextUniqueId, validateDatabaseFormSubmission, linked view resolution, and Formula 2.0 functions', () => {
  const props: DatabaseProperty[] = [
    { id: 'title', name: 'Name', type: 'title' },
    { id: 'uid', name: 'Ticket ID', type: 'unique_id', uniqueIdPrefix: 'RFC' },
    { id: 'status', name: 'Status', type: 'status', options: ['Backlog', 'In Progress', 'Shipped'] },
    { id: 'email', name: 'Contact Email', type: 'email' },
    { id: 'start', name: 'Start', type: 'date' },
    { id: 'end', name: 'End', type: 'date' },
    { id: 'tags', name: 'Tags', type: 'multi_select', options: ['Core', 'Security'] },
  ];

  const db: NotionDatabase = {
    id: 'db_1',
    title: 'RFC Tracker',
    icon: '🗂️',
    defaultView: 'table',
    groupByPropertyId: 'status',
    properties: props,
    nextUniqueIdSeq: 4,
    rows: {
      r1: {
        id: 'r1',
        properties: {
          title: 'Encryption Spec',
          uid: 'RFC-9',
          status: 'Shipped',
          start: '2026-11-01',
          end: '2026-11-15',
          tags: ['Core', 'Security'],
        },
        order: 'a',
        hlc: '1',
      },
    },
    hlc: '1',
  };

  // Monotonic unique_id observes RFC-9 > nextUniqueIdSeq(4) -> allocates RFC-10!
  const allocated = allocateNextUniqueId(db, props[1]);
  assert.equal(allocated.formattedId, 'RFC-10');
  assert.equal(allocated.nextSeq, 10);

  assert.equal(classifyStatusGroup('Shipped'), 'complete');
  assert.equal(classifyStatusGroup('In Progress'), 'inProgress');
  assert.equal(classifyStatusGroup('Backlog'), 'todo');

  // Negative check: form submission rejects blank required Title and invalid email
  const invalidSubmit = validateDatabaseFormSubmission(
    db,
    { title: '   ', email: 'not-an-email' },
    { requiredPropIds: ['title', 'email'] }
  );
  assert.equal(invalidSubmit.ok, false);
  if (!invalidSubmit.ok) {
    assert.ok(invalidSubmit.fieldErrors.title);
    assert.ok(invalidSubmit.fieldErrors.email);
  }

  const validSubmit = validateDatabaseFormSubmission(db, {
    title: 'Zero-Downtime Sync',
    email: 'eng@folio.example',
    status: 'In Progress',
  });
  assert.equal(validSubmit.ok, true);

  // Legacy linked view migrates filter cleanly
  const resolvedViews = resolveLinkedDatabaseSavedViews(
    {
      sourceDatabasePageId: 'page_db_1',
      viewType: 'board',
      filterPropId: 'status',
      filterValue: 'Shipped',
    },
    db
  );
  assert.equal(resolvedViews.activeView.layout, 'board');
  assert.equal(resolvedViews.activeView.filters.length, 1);

  // Formula 2.0 checks
  const row = db.rows.r1;
  assert.equal(
    evaluateDatabaseFormula('dateBetween(prop("End"), prop("Start"), "days")', row, props),
    '14'
  );
  assert.equal(
    evaluateDatabaseFormula('dateAdd(prop("Start"), 7, "days")', row, props),
    '2026-11-08'
  );
  assert.equal(
    evaluateDatabaseFormula('formatDate(prop("End"), "MMM DD, YYYY")', row, props),
    'Nov 15, 2026'
  );
  assert.equal(
    evaluateDatabaseFormula('upper(replace(prop("Name"), "Spec", "RFC"))', row, props),
    'ENCRYPTION RFC'
  );
  assert.equal(evaluateDatabaseFormula('count(prop("Tags"))', row, props), '2');
  assert.equal(evaluateDatabaseFormula('includes(prop("Tags"), "security")', row, props), 'Yes');
  assert.equal(evaluateDatabaseFormula('empty(prop("Contact Email"))', row, props), 'Yes');
  // Negative check: forbidden token blocked without eval
  assert.equal(evaluateDatabaseFormula('constructor("alert(1)")', row, props), '#BLOCKED');
});
