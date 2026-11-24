import test from 'node:test';
import assert from 'node:assert/strict';
import {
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
