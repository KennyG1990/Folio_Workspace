import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildCleanServerProjectBackupBundle,
  buildKotorProjectMigrationBundle,
  canPerformPageAction,
  computeHonestSyncSummary,
  computeLinkedDatabaseSummary,
  evaluateDatabaseRowChangeAutomations,
  extractMentions,
  planProjectMigration,
  reconcileCommentAnchor,
  resolveEffectiveGrantRole,
  resolveLinkedDatabaseRows,
  runTwoDeviceOfflineConvergenceDrill,
  sha256HexPure,
  verifyCleanServerProjectRestore,
} from './activeProjectReadiness';
import {
  buildEncryptedSearchIndex,
  parseSearchQuery,
  runProjectSearchBenchmark,
  searchEncryptedIndex,
} from './encryptedSearch';
import type { NotionDatabase, NotionPage } from '../types/notion';

test('Gap #1 (Migration Continuity): KotOR project migration preserves hierarchy, remaps [[links]], verifies SHA-256 attachments, and is idempotent on re-import', () => {
  const bundle = buildKotorProjectMigrationBundle();
  const report1 = planProjectMigration({}, bundle, '100:0000:test');

  assert.equal(report1.totalSourceItems, 4);
  assert.equal(report1.createCount, 4);
  assert.equal(report1.updateCount, 0);
  assert.equal(report1.duplicateCount, 0);
  assert.equal(report1.preservedHierarchyLinks, 3);
  assert.ok(report1.remappedWikiLinksCount >= 4);
  assert.equal(report1.verifiedAttachmentsCount, 1);
  assert.equal(report1.failedAttachmentsCount, 0);
  assert.equal(report1.omissions.length, 0);

  // Hydrate workspace from first import and run a second dry-run/import pass -> zero duplicates!
  const hydratedPages: Record<string, NotionPage> = {};
  for (const p of report1.plannedPages) {
    hydratedPages[p.targetPageId] = p.pageObject;
  }

  const report2 = planProjectMigration(hydratedPages, bundle, '200:0000:test');
  assert.equal(report2.createCount, 0);
  assert.equal(report2.updateCount, 4);
  assert.equal(report2.duplicateCount, 0);

  // Negative check: tampered attachment SHA-256 is flagged in omissions
  const tamperedBundle = structuredClone(bundle);
  tamperedBundle.attachments[0].expectedSha256 = '0'.repeat(64);
  const tamperedReport = planProjectMigration({}, tamperedBundle, '300:0000:test');
  assert.equal(tamperedReport.failedAttachmentsCount, 1);
  assert.equal(tamperedReport.omissions[0]?.kind, 'attachment_hash_mismatch');
});

test('Gap #4 (Linked Databases): linked_database filters, sorts, and computes live rollups from canonical source database rows without duplication', () => {
  const bundle = buildKotorProjectMigrationBundle();
  const report = planProjectMigration({}, bundle, '100:0000:test');
  const dbPage = report.plannedPages.find((p) => p.sourceId === 'kotor_backlog_db')?.pageObject;
  const homePage = report.plannedPages.find((p) => p.sourceId === 'kotor_home')?.pageObject;
  assert.ok(dbPage?.database);
  assert.ok(homePage);

  const linkedBlock = Object.values(homePage.blocks).find((b) => b.type === 'linked_database');
  assert.ok(linkedBlock?.linkedDbConfig);

  // Global backlog has 4 rows total (3 KotOR + 1 Platform); linked view filtered to Project=KotOR shows 3
  const kotorRows = resolveLinkedDatabaseRows(dbPage.database, linkedBlock.linkedDbConfig);
  assert.equal(Object.keys(dbPage.database.rows).length, 4);
  assert.equal(kotorRows.length, 3);

  const summaryBefore = computeLinkedDatabaseSummary(dbPage.database, kotorRows);
  assert.equal(summaryBefore.total, 3);
  assert.equal(summaryBefore.completedCount, 1);
  assert.equal(summaryBefore.numericPointsTotal, 16);

  // Mutating the canonical row in the source database immediately updates the linked view & rollup
  const doneProp = dbPage.database.properties.find((p) => p.type === 'checkbox')!;
  const targetRowId = kotorRows.find((r) => !r.properties[doneProp.id])!.id;
  dbPage.database.rows[targetRowId].properties[doneProp.id] = true;

  const kotorRowsAfter = resolveLinkedDatabaseRows(dbPage.database, linkedBlock.linkedDbConfig);
  const summaryAfter = computeLinkedDatabaseSummary(dbPage.database, kotorRowsAfter);
  assert.equal(summaryAfter.completedCount, 2);
  assert.equal(summaryAfter.percentDone, 67);
});

test('Gap #10 (Database Automations): status transition fires property assignment & inbox notification while preventing self-loops', () => {
  const db: NotionDatabase = {
    id: 'db_tracker',
    title: 'KotOR Review Queue',
    icon: '🗂️',
    defaultView: 'table',
    groupByPropertyId: 'p_status',
    hlc: '1:0:t',
    properties: [
      { id: 'p_title', name: 'Task', type: 'title' },
      { id: 'p_status', name: 'Status', type: 'status', options: ['Backlog', 'In Review', 'Shipped'] },
      { id: 'p_owner', name: 'Reviewer', type: 'person' },
    ],
    rows: {},
    automations: [
      {
        id: 'rule_in_review',
        name: 'Assign QA Reviewer on In Review',
        enabled: true,
        triggerPropId: 'p_status',
        triggerEquals: 'In Review',
        actions: [
          { kind: 'set_property', targetPropId: 'p_owner', value: '@bastila-qa' },
          { kind: 'notify_inbox', recipient: '@bastila-qa', messageTemplate: 'Review requested: {{row.title}}' },
        ],
      },
    ],
  };

  const prev = { p_title: 'Fix holo-shader depth', p_status: 'Backlog', p_owner: '' };
  const next = { ...prev, p_status: 'In Review' };

  const fired = evaluateDatabaseRowChangeAutomations(db, prev, next, 'p_status');
  assert.deepEqual(fired.ruleIdsFired, ['rule_in_review']);
  assert.equal(fired.propertyPatch.p_owner, '@bastila-qa');
  assert.equal(fired.inboxNotifications.length, 1);
  assert.equal(fired.inboxNotifications[0].body, 'Review requested: Fix holo-shader depth');

  // Loop-prevention negative check: unchanged status value does not re-fire
  const noOp = evaluateDatabaseRowChangeAutomations(db, next, next, 'p_status');
  assert.equal(noOp.ruleIdsFired.length, 0);
});

test('Gap #6 (Per-Page Roles): viewer/commenter/editor permissions enforce strict action matrix and sibling isolation', () => {
  assert.equal(canPerformPageAction('viewer', 'read'), true);
  assert.equal(canPerformPageAction('viewer', 'comment'), false);
  assert.equal(canPerformPageAction('viewer', 'edit'), false);

  assert.equal(canPerformPageAction('commenter', 'read'), true);
  assert.equal(canPerformPageAction('commenter', 'comment'), true);
  assert.equal(canPerformPageAction('commenter', 'edit'), false);

  assert.equal(canPerformPageAction('editor', 'edit'), true);
  assert.equal(canPerformPageAction('editor', 'manage_shares'), false);
  assert.equal(canPerformPageAction('owner', 'manage_shares'), true);

  const grants = [
    { pageId: 'page_kotor_spec', role: 'commenter' as const, revokedAt: null },
  ];
  // Shared page gets 'commenter', sibling page gets 'none'
  assert.equal(resolveEffectiveGrantRole(grants, 'page_kotor_spec'), 'commenter');
  assert.equal(resolveEffectiveGrantRole(grants, 'page_sibling_private'), 'none');

  // Revocation immediately drops role to 'none'
  const revokedGrants = [
    { pageId: 'page_kotor_spec', role: 'commenter' as const, revokedAt: '2026-11-23T17:00:00Z' },
  ];
  assert.equal(resolveEffectiveGrantRole(revokedGrants, 'page_kotor_spec'), 'none');
});

test('Gap #7 (Anchored Comments & @Mentions): extracts @mentions and preserves anchorQuote when block is edited or deleted', () => {
  const mentions = extractMentions('Please review this with @bastila-qa and @revan.dev before cutover (@bastila-qa)');
  assert.deepEqual(mentions, ['@bastila-qa', '@revan.dev']);

  const blocks = {
    blk_1: {
      id: 'blk_1',
      type: 'paragraph' as const,
      content: 'Lock round-queue tick interval at 3000ms for Odyssey parity.',
      order: 'a0',
      hlc: '1:0:t',
    },
  };

  const attached = reconcileCommentAnchor(blocks, 'blk_1', 'tick interval at 3000ms');
  assert.equal(attached.anchorStatus, 'attached');

  // Edit block text so exact quote changed -> thread stays attached as edited_block with original quote
  blocks.blk_1.content = 'Lock round-queue tick interval at 2500ms after playtest.';
  const edited = reconcileCommentAnchor(blocks, 'blk_1', 'tick interval at 3000ms');
  assert.equal(edited.anchorStatus, 'edited_block');
  assert.equal(edited.displayQuote, 'tick interval at 3000ms');

  // Delete block -> thread remains understandable via preserved anchorQuote
  const deletedBlocks = {
    blk_1: { ...blocks.blk_1, deleted: true },
  };
  const deleted = reconcileCommentAnchor(deletedBlocks, 'blk_1', 'tick interval at 3000ms');
  assert.equal(deleted.anchorStatus, 'block_deleted');
  assert.equal(deleted.displayQuote, 'tick interval at 3000ms');
});

test('Gap #3 & #8 (Honest Sync, Two-Device Offline Convergence & Clean-Server Restore): never lies about Synced state and rejects corrupt or wrong-key restores before writing', () => {
  // Never show Healthy Synced when attachments or edits are pending/failed or key mismatches
  assert.equal(
    computeHonestSyncSummary({
      syncStatus: 'synced',
      pendingOutboxCount: 0,
      pendingAttachmentCount: 2,
      failedAttachmentCount: 0,
    }).isHealthySynced,
    false
  );
  assert.equal(
    computeHonestSyncSummary({
      syncStatus: 'synced',
      pendingOutboxCount: 0,
      pendingAttachmentCount: 0,
      failedAttachmentCount: 1,
    }).kind,
    'attachment_error'
  );
  assert.equal(
    computeHonestSyncSummary({
      syncStatus: 'synced',
      pendingOutboxCount: 0,
      pendingAttachmentCount: 0,
      failedAttachmentCount: 0,
      vaultKeyMismatch: true,
    }).kind,
    'key_mismatch'
  );

  // Two-device offline edit + attachment SHA-256 convergence drill
  const drill = runTwoDeviceOfflineConvergenceDrill();
  assert.equal(drill.passed, true);
  assert.equal(drill.convergedBlockCount, 3);
  assert.equal(drill.attachmentSha256Verified, true);

  // Clean-server restore preflight: valid vs missing key vs wrong key vs corrupt bundle
  const mig = planProjectMigration({}, buildKotorProjectMigrationBundle(), '1:0:mig');
  const pages: Record<string, NotionPage> = {};
  for (const p of mig.plannedPages) pages[p.targetPageId] = p.pageObject;

  const backup = buildCleanServerProjectBackupBundle({
    keyFingerprint: 'FP-KOTOR-VAULT-01',
    keyVersion: 2,
    pages,
    attachments: mig.verifiedAttachments.map((a) => ({
      id: a.sourceAttachmentId,
      targetType: 'page',
      targetId: a.targetPageId,
      fileName: a.fileName,
      mimeType: a.mimeType,
      contentBase64: a.contentBase64,
      sha256: a.computedSha256,
    })),
  });

  // 1. Missing key rejected before write
  const missingKey = verifyCleanServerProjectRestore(backup, '');
  assert.equal(missingKey.ok, false);
  assert.equal(missingKey.rejectedBeforeWrite, true);

  // 2. Wrong key rejected before write
  const wrongKey = verifyCleanServerProjectRestore(backup, 'FP-WRONG-KEY');
  assert.equal(wrongKey.ok, false);
  assert.equal(wrongKey.rejectedBeforeWrite, true);

  // 3. Corrupt attachment byte payload rejected before write
  const corruptAtt = structuredClone(backup);
  corruptAtt.attachments[0].contentBase64 = Buffer.from('corrupted bytes').toString('base64');
  const badAttRes = verifyCleanServerProjectRestore(corruptAtt, 'FP-KOTOR-VAULT-01');
  assert.equal(badAttRes.ok, false);
  assert.equal(badAttRes.rejectedBeforeWrite, true);

  // 4. Valid clean-server restore succeeds with full hierarchy, DB rows & attachments intact
  const validRes = verifyCleanServerProjectRestore(backup, 'FP-KOTOR-VAULT-01');
  assert.equal(validRes.ok, true);
  assert.equal(validRes.restoredPagesCount, 4);
  assert.equal(validRes.restoredDatabaseRowsCount, 4);
  assert.equal(validRes.preservedHierarchyCount, 3);
  assert.equal(validRes.verifiedAttachmentsCount, 1);
  assert.equal(sha256HexPure('abc'), 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
});

test('Gap #9 (Exact-Phrase Search & 10-Query Active-Project Ranking Benchmark): parses exact phrases, enforces permission filter, and passes >=9/10 Top-3 benchmark', () => {
  const parsed = parseSearchQuery('"force power telemetry" d20');
  assert.deepEqual(parsed.exactPhrases, ['force power telemetry']);
  assert.deepEqual(parsed.terms, ['d20']);

  const bench = runProjectSearchBenchmark();
  assert.equal(bench.totalQueries, 10);
  assert.ok(
    bench.passedTop3Count >= 9,
    `Expected >=9/10 Top-3 benchmark hits, got ${bench.passedTop3Count}/10`
  );
  assert.equal(bench.passedThreshold, true);

  // Negative check: exact phrase must NOT match a page that only has scattered words in wrong order
  const pages: Record<string, NotionPage> = {
    p_exact: {
      id: 'p_exact',
      title: 'Combat Spec',
      icon: '🎲',
      parentId: null,
      pageType: 'page',
      isFavorite: false,
      isTrashed: false,
      mcpExposed: false,
      tags: [],
      style: { font: 'sans', smallText: false, fullWidth: false },
      blocks: {
        b1: { id: 'b1', type: 'paragraph', content: 'Record force power telemetry per round.', order: 'a0', hlc: '1:0:a' },
      },
      order: 'a0',
      createdAt: 1,
      updatedAt: 1,
      hlc: '1:0:a',
    },
    p_scattered: {
      id: 'p_scattered',
      title: 'Telemetry Notes',
      icon: '📄',
      parentId: null,
      pageType: 'page',
      isFavorite: false,
      isTrashed: false,
      mcpExposed: false,
      tags: [],
      style: { font: 'sans', smallText: false, fullWidth: false },
      blocks: {
        b1: { id: 'b1', type: 'paragraph', content: 'Telemetry for power grid and force sensors.', order: 'a0', hlc: '1:0:a' },
      },
      order: 'a1',
      createdAt: 1,
      updatedAt: 1,
      hlc: '1:0:a',
    },
  };
  const idx = buildEncryptedSearchIndex(pages);
  const exactHits = searchEncryptedIndex(idx, '"force power telemetry"');
  assert.deepEqual(exactHits.map((h) => h.pageId), ['p_exact']);

  // Permission-scoped search never returns unallowed pages
  const scopedHits = searchEncryptedIndex(idx, 'telemetry', { allowedPageIds: ['p_exact'] });
  assert.deepEqual(scopedHits.map((h) => h.pageId), ['p_exact']);
});
