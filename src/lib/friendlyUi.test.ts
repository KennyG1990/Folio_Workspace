import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildPageBreadcrumbHierarchy,
  collapseBreadcrumbSegments,
  computeProjectInspectorSummary,
  formatFriendlyOutcomeLabel,
  formatFriendlyRevisionLabel,
  getDatabaseLayoutMeta,
} from './friendlyUi';

test('formatFriendlyRevisionLabel converts raw HLC, commits, and tags into friendly labels while keeping full technical detail', () => {
  const refNow = Date.parse('2026-11-24T20:00:00.000Z');

  const recentHlc = formatFriendlyRevisionLabel('2026-11-24T19:45:00.000Z-0002-nodeA', refNow);
  assert.equal(recentHlc.shortLabel, 'Updated 15m ago');
  assert.equal(recentHlc.technicalDetail, 'Revision 2026-11-24T19:45:00.000Z-0002-nodeA');

  const olderHlc = formatFriendlyRevisionLabel('2026-11-21T10:15:00.000Z-0001-local', refNow);
  assert.equal(olderHlc.shortLabel, 'Nov 21');
  assert.ok(olderHlc.technicalDetail.includes('2026-11-21T10:15:00.000Z-0001-local'));

  const gitSha = formatFriendlyRevisionLabel('98bd68af41e290');
  assert.equal(gitSha.shortLabel, 'commit 98bd68a');
  assert.equal(gitSha.technicalDetail, 'Git commit 98bd68af41e290');

  const releaseTag = formatFriendlyRevisionLabel('v1.4.2-rc1');
  assert.equal(releaseTag.shortLabel, 'v1.4.2-rc1');
  assert.equal(releaseTag.technicalDetail, 'Release v1.4.2-rc1');
});

test('formatFriendlyRevisionLabel handles empty, whitespace, and malformed revision inputs gracefully (negative check)', () => {
  const empty = formatFriendlyRevisionLabel('   ');
  assert.equal(empty.shortLabel, 'Current version');

  const nullish = formatFriendlyRevisionLabel(undefined);
  assert.equal(nullish.shortLabel, 'Current version');

  const overlongCustom = formatFriendlyRevisionLabel('custom-build-identifier-2026-alpha-99');
  assert.equal(overlongCustom.shortLabel, 'custom-build-i…');
  assert.equal(overlongCustom.technicalDetail, 'custom-build-identifier-2026-alpha-99');
});

test('formatFriendlyOutcomeLabel maps raw status codes to calm human phrases', () => {
  assert.equal(formatFriendlyOutcomeLabel('applied'), 'Applied');
  assert.equal(formatFriendlyOutcomeLabel('revision_requested'), 'Changes requested');
  assert.equal(formatFriendlyOutcomeLabel('conflict'), 'Needs conflict check');
  assert.equal(formatFriendlyOutcomeLabel('denied'), 'Dismissed');
  assert.equal(formatFriendlyOutcomeLabel(null), 'Recorded');
});

test('getDatabaseLayoutMeta resolves known layouts and falls back safely on unknown input', () => {
  assert.equal(getDatabaseLayoutMeta('board').shortLabel, 'Board');
  assert.equal(getDatabaseLayoutMeta('split').label, 'Sheet + Canvas');
  assert.equal(getDatabaseLayoutMeta('unknown_layout').id, 'table');
});

test('computeProjectInspectorSummary builds clean segmented tabs and stays collapsed unless a conflict exists', () => {
  const calmSummary = computeProjectInspectorSummary({
    evidenceCount: 4,
    openEvidenceCount: 1,
    proposalCount: 1,
    actionableProposalCount: 1,
    conflictProposalCount: 0,
    externalFieldCount: 2,
    staleExternalCount: 0,
    hasResumeBrief: true,
    briefContradictionCount: 0,
    briefAged: false,
  });

  assert.equal(calmSummary.tabs.length, 4);
  assert.equal(calmSummary.recommendedInitialTab, null);
  assert.equal(calmSummary.totalAttentionCount, 2);

  const conflictSummary = computeProjectInspectorSummary({
    evidenceCount: 2,
    openEvidenceCount: 0,
    proposalCount: 2,
    actionableProposalCount: 1,
    conflictProposalCount: 1,
    externalFieldCount: 0,
    staleExternalCount: 0,
    hasResumeBrief: true,
    briefContradictionCount: 1,
    briefAged: true,
  });

  assert.equal(conflictSummary.tabs.length, 3);
  assert.equal(conflictSummary.recommendedInitialTab, 'proposals');
  assert.equal(conflictSummary.tabs.find((t) => t.id === 'proposals')?.needsAttention, true);
});

test('buildPageBreadcrumbHierarchy resolves multi-level parentId, database row sourceDatabasePageId, and projectId parents', () => {
  const pages = {
    proj_1: {
      id: 'proj_1',
      title: 'Folio Live Rollout',
      icon: '🚀',
      parentId: null,
      objectType: 'project',
    },
    db_ledger: {
      id: 'db_ledger',
      title: 'Decision Ledger',
      icon: '🗂️',
      parentId: 'proj_1',
      pageType: 'database' as const,
    },
    row_doc: {
      id: 'row_doc',
      title: 'COUNCIL-BUILD-1 Funding',
      icon: '🏛️',
      parentId: null,
      isDatabaseRowPage: true,
      sourceDatabasePageId: 'db_ledger',
    },
    orphan_decision: {
      id: 'orphan_decision',
      title: 'Require Live Check',
      icon: '📐',
      parentId: null,
      objectType: 'decision',
      objectProperties: { projectId: 'proj_1' },
    },
  };

  const rowHierarchy = buildPageBreadcrumbHierarchy(pages.row_doc, pages);
  assert.deepEqual(
    rowHierarchy.segments.map((s) => s.title),
    ['Home', 'Projects', 'Folio Live Rollout', 'Decision Ledger', 'COUNCIL-BUILD-1 Funding']
  );
  assert.equal(rowHierarchy.parentPageSegment?.pageId, 'db_ledger');
  assert.equal(rowHierarchy.segments[rowHierarchy.segments.length - 1].isCurrent, true);

  const decisionHierarchy = buildPageBreadcrumbHierarchy(pages.orphan_decision, pages);
  assert.deepEqual(
    decisionHierarchy.segments.map((s) => s.title),
    ['Home', 'Projects', 'Folio Live Rollout', 'Require Live Check']
  );
  assert.equal(decisionHierarchy.parentPageSegment?.pageId, 'proj_1');
});

test('buildPageBreadcrumbHierarchy & collapseBreadcrumbSegments handle cycles, trashed ancestors, and deep path collapsing safely (negative check)', () => {
  const cyclicPages = {
    p_a: { id: 'p_a', title: 'Alpha', icon: '🅰️', parentId: 'p_b' },
    p_b: { id: 'p_b', title: 'Beta', icon: '🅱️', parentId: 'p_a' },
    p_trashed_parent: {
      id: 'p_trashed_parent',
      title: 'Deleted Folder',
      icon: '🗑️',
      parentId: null,
      isTrashed: true,
    },
    p_child_of_trashed: {
      id: 'p_child_of_trashed',
      title: 'Surviving Spec',
      icon: '📄',
      parentId: 'p_trashed_parent',
    },
  };

  const cycleRes = buildPageBreadcrumbHierarchy(cyclicPages.p_b, cyclicPages);
  assert.deepEqual(
    cycleRes.segments.map((s) => s.title),
    ['Home', 'Alpha', 'Beta']
  );

  const trashedParentRes = buildPageBreadcrumbHierarchy(
    cyclicPages.p_child_of_trashed,
    cyclicPages
  );
  assert.deepEqual(
    trashedParentRes.segments.map((s) => s.title),
    ['Home', 'Surviving Spec']
  );
  assert.equal(trashedParentRes.parentPageSegment, null);

  const nullRes = buildPageBreadcrumbHierarchy(null, cyclicPages);
  assert.equal(nullRes.segments.length, 0);

  // Deep hierarchy collapsing (6 total segments -> Home + 2 collapsed + 3 trailing when maxVisible = 4)
  const deepPages = {
    l1: { id: 'l1', title: 'Engineering', icon: '🏗️', parentId: null, objectType: 'project' },
    l2: { id: 'l2', title: 'Backend', icon: '⚙️', parentId: 'l1' },
    l3: { id: 'l3', title: 'Sync Engine', icon: '🔄', parentId: 'l2' },
    l4: { id: 'l4', title: 'CRDT Spec', icon: '📐', parentId: 'l3' },
  };
  const deepTrail = buildPageBreadcrumbHierarchy(deepPages.l4, deepPages);
  const collapsed = collapseBreadcrumbSegments(deepTrail.segments, 4);
  assert.deepEqual(
    collapsed.leading.map((s) => s.title),
    ['Home']
  );
  assert.deepEqual(
    collapsed.collapsedMiddle.map((s) => s.title),
    ['Projects', 'Engineering']
  );
  assert.deepEqual(
    collapsed.trailing.map((s) => s.title),
    ['Backend', 'Sync Engine', 'CRDT Spec']
  );
});

