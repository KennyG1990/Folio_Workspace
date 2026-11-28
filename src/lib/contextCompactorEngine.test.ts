import test from 'node:test';
import assert from 'node:assert/strict';
import {
  analyzePageCompactionStructure,
  buildSuccessorContinuationHeader,
  compileDeterministicDigest,
  compileStrictVerbatimStateTrim,
  DEFAULT_COMPACTION_POLICY,
  evaluatePageCompactionCandidate,
  matchesFinishedSignal,
  matchesProtectedTitlePattern,
  mergeRestoredVerbatimWithInterimEdits,
  sweepCompletedTodoLines,
} from './contextCompactorEngine';

const NOW = 1_765_000_000_000;
const TWO_HOURS_AGO = NOW - 2 * 60 * 60 * 1_000;
const TWENTY_DAYS_AGO = NOW - 20 * 24 * 60 * 60 * 1_000;

test('boils a 52,000-character session page down to ~1,000 characters with verbatim archive link and open todos preserved', () => {
  const fillerParagraph =
    'Historical implementation log detailing edge-case benchmarking across legacy sync adapters and transient payload traces. ';
  const massiveBody = [
    'We migrated the local-first sync pipeline to deterministic HLC batching so multi-tab sessions never drop writes.',
    '',
    '## Architecture Decisions',
    '- Decision: Keep all private pages strictly encrypted in IndexedDB and SQLite envelopes.',
    '- Constraint: Agent search payloads must stay under 1,000 characters for compacted specs.',
    '',
    '## Sprint Checklist',
    '- [x] Audit legacy Notion import mapper across 400 sample pages',
    '- [x] Benchmark SQLite busy-timeout retry wrapper under concurrent writes',
    '- [ ] Wire external Codex MCP compact_page_to_digest tool',
    '- [ ] Verify 1-click full page restore preserves post-compaction notes',
    '',
    '## Deep Historical Logs',
    fillerParagraph.repeat(430),
  ].join('\n');

  assert.ok(massiveBody.length > 50_000, `Expected >50k chars, got ${massiveBody.length}`);

  const evalRes = evaluatePageCompactionCandidate(
    {
      id: 'page_giant_spec',
      title: 'Sync Engine Deep Dive',
      markdown: massiveBody,
      updatedAtMs: TWO_HOURS_AGO,
    },
    DEFAULT_COMPACTION_POLICY,
    NOW
  );

  assert.equal(evalRes.qualifies, true);
  assert.equal(evalRes.triggerReason, 'char_limit');
  assert.equal(evalRes.shouldShelveFromHotSearch, false);

  const digest = compileDeterministicDigest('Sync Engine Deep Dive', massiveBody, {
    archiveId: 'arch_test_50k',
    triggerReason: 'char_limit',
    targetDigestChars: 1_000,
    linkedSuccessorId: 'page_next_sprint',
    linkedSuccessorTitle: 'Next Sprint Plan',
  });

  assert.ok(digest.length <= 1_050, `Expected <= 1050 chars, got ${digest.length}`);
  assert.ok(digest.length >= 450, `Expected meaningful ~1k digest, got ${digest.length}`);
  assert.ok(digest.includes('Verbatim Archive: `arch_test_50k`'));
  assert.ok(digest.includes('Continued in: [[Next Sprint Plan]] (`page_next_sprint`)'));
  assert.ok(digest.includes('- [ ] Wire external Codex MCP compact_page_to_digest tool'));
  assert.ok(!digest.includes('Audit legacy Notion import mapper'));
});

test('detects all 4 compaction triggers (finished_status, char_limit, completed_tasks, stale_age)', () => {
  assert.equal(matchesFinishedSignal('[Finished] Auth Rollout', 'Body text', []), true);
  assert.equal(matchesFinishedSignal('Q4 Launch Plan (Shipped)', 'Body text', []), true);
  assert.equal(matchesFinishedSignal('Active Spec', 'Status: Done\nDetails here', []), true);
  assert.equal(matchesFinishedSignal('Finished Goods Inventory', 'Active warehouse table', []), true);
  assert.equal(matchesFinishedSignal('unfinished draft notes', 'Still working on this', []), false);

  const finishedEval = evaluatePageCompactionCandidate(
    {
      id: 'page_done_1',
      title: 'OAuth Migration — Finished',
      markdown: 'Short completed handoff summary.',
      updatedAtMs: TWO_HOURS_AGO,
    },
    DEFAULT_COMPACTION_POLICY,
    NOW
  );
  assert.equal(finishedEval.qualifies, true);
  assert.equal(finishedEval.triggerReason, 'finished_status');
  assert.equal(finishedEval.shouldShelveFromHotSearch, true);

  const staleEval = evaluatePageCompactionCandidate(
    {
      id: 'page_stale_1',
      title: 'Old Brainstorm Session',
      markdown: 'Untouched notes from three weeks ago.',
      updatedAtMs: TWENTY_DAYS_AGO,
    },
    DEFAULT_COMPACTION_POLICY,
    NOW
  );
  assert.equal(staleEval.qualifies, true);
  assert.equal(staleEval.triggerReason, 'stale_age');
  assert.equal(staleEval.shouldShelveFromHotSearch, true);

  const todoMd = [
    '# Weekly Execution',
    '- [x] Complete database schema migration and verify additive columns in SQLite',
    '- [x] Add SHA-256 hash verification for every Cold Archive snapshot record',
    '- [x] Expose MCP tools for Codex independent session sweeps and archive lookups',
    '- [x] Add 1-click Restore Full Page banner in BlockEditor with interim edit safety',
    '- [ ] Ship final release bundle verification',
  ].join('\n');

  const todoEval = evaluatePageCompactionCandidate(
    {
      id: 'page_todos_1',
      title: 'Weekly Execution',
      markdown: todoMd,
      updatedAtMs: TWO_HOURS_AGO,
    },
    DEFAULT_COMPACTION_POLICY,
    NOW
  );
  assert.equal(todoEval.qualifies, true);
  assert.equal(todoEval.triggerReason, 'completed_tasks');
  assert.equal(todoEval.completedTodoCount, 4);
  assert.equal(todoEval.openTodoCount, 1);
});

test('enforces Keep Full immunity, favorite protection, and 30-minute active-edit cooldown', () => {
  const bigMarkdown = 'A'.repeat(20_000);

  const immuneEval = evaluatePageCompactionCandidate(
    {
      id: 'page_canonical',
      title: 'Canonical Product Constitution',
      markdown: bigMarkdown,
      updatedAtMs: TWO_HOURS_AGO,
      compactionImmune: true,
    },
    DEFAULT_COMPACTION_POLICY,
    NOW
  );
  assert.equal(immuneEval.qualifies, false);
  assert.equal(immuneEval.skippedReason, 'immune_keep_full');

  const favEval = evaluatePageCompactionCandidate(
    {
      id: 'page_fav',
      title: 'Pinned Reference',
      markdown: bigMarkdown,
      updatedAtMs: TWO_HOURS_AGO,
      isFavorite: true,
    },
    DEFAULT_COMPACTION_POLICY,
    NOW
  );
  assert.equal(favEval.qualifies, false);
  assert.equal(favEval.skippedReason, 'favorited_reference');

  const recentlyEditedEval = evaluatePageCompactionCandidate(
    {
      id: 'page_hot_edit',
      title: 'Live Spec Being Written Right Now',
      markdown: bigMarkdown,
      updatedAtMs: NOW - 5 * 60 * 1_000, // 5 minutes ago (< 30m cooldown)
    },
    DEFAULT_COMPACTION_POLICY,
    NOW
  );
  assert.equal(recentlyEditedEval.qualifies, false);
  assert.equal(recentlyEditedEval.skippedReason, 'active_edit_cooldown');
});

test('sweeps checked [x] tasks into verbatim archive while keeping open [ ] tasks intact', () => {
  const md = [
    '## Release Checklist',
    '- [x] Freeze verbatim snapshot before replacing hot index',
    '- [ ] Verify dark mode contrast on Context Compactor view',
    '- [x] Add includeArchived filter to search_pages MCP tool',
  ].join('\n');

  const swept = sweepCompletedTodoLines(md, 'arch_todo_99');
  assert.equal(swept.sweptCount, 2);
  assert.equal(swept.openCount, 1);
  assert.ok(swept.updatedPageMarkdown.includes('Verbatim Archive: `arch_todo_99`'));
  assert.ok(swept.updatedPageMarkdown.includes('- [ ] Verify dark mode contrast on Context Compactor view'));
  assert.ok(!swept.updatedPageMarkdown.includes('Freeze verbatim snapshot before replacing hot index'));
  assert.ok(swept.verbatimCompletedMarkdown.includes('- [x] Freeze verbatim snapshot before replacing hot index'));
});

test('1-click restore returns exact verbatim original when untouched and preserves post-compaction edits when modified', () => {
  const verbatim = `# Full 50k Spec\n\n${'Detailed paragraph line.\n'.repeat(200)}`.trim();
  const digest = `> **Archived Context (Active Digest)** · Boiled down from 5,000 chars (-85%) · Verbatim Archive: \`arch_restore_1\`\n\n### Summary\nShort digest.`;

  const untouchedRestore = mergeRestoredVerbatimWithInterimEdits({
    verbatimMarkdown: verbatim,
    digestMarkdownAtCompaction: digest,
    currentLiveMarkdown: digest,
  });
  assert.equal(untouchedRestore.preservedInterimBlockCount, 0);
  assert.equal(untouchedRestore.mergedMarkdown, verbatim);

  const liveWithNewNotes = `${digest}\n\n- [ ] Follow up with legal on enterprise SLA wording\nNew note added after compaction.`;
  const mergedRestore = mergeRestoredVerbatimWithInterimEdits({
    verbatimMarkdown: verbatim,
    digestMarkdownAtCompaction: digest,
    currentLiveMarkdown: liveWithNewNotes,
  });
  assert.equal(mergedRestore.preservedInterimBlockCount, 2);
  assert.ok(mergedRestore.mergedMarkdown.startsWith('## Recent Additions (Preserved Across Restore)'));
  assert.ok(mergedRestore.mergedMarkdown.includes('- [ ] Follow up with legal on enterprise SLA wording'));
  assert.ok(mergedRestore.mergedMarkdown.endsWith(verbatim));

  const linkHeader = buildSuccessorContinuationHeader({
    archiveId: 'arch_chain_1',
    predecessorId: 'thread_old_session',
    predecessorTitle: 'Session 14 — Finished',
    originalChars: 48_920,
    digestSnippet: 'Completed schema rollout and verified zero data loss.',
  });
  assert.ok(linkHeader.includes('[[Session 14 — Finished]] (`thread_old_session`, 48,920 chars)'));
  assert.ok(linkHeader.includes('Verbatim Archive: `arch_chain_1`'));
});

test('Strict Verbatim-State owner page keeps STATE character-for-character verbatim, strips history below, and preserves child links', () => {
  const exactStateBlock = [
    '## STATE',
    '- Next actor: Codex-Ops -> validate live migration build `e91a4bc`',
    '- Build: dev-2026-10-28 (SHA e91a4bc)',
    '- Proof vs Watch: Proof PASS on smoke suite; watching memory ceiling < 640MB',
    '- Settings: retirementHoldHours=6, editCooldownMinutes=30',
    '- Rollback: restore snapshot `snap_20261028`',
  ].join('\n');

  const historyChunk = 'Historical session transcript line with old logs and stack traces. '.repeat(520);
  const ownerPage = [
    exactStateBlock,
    '',
    '## History',
    'Referenced child docs: [[Child Architecture Spec]] and [[Deploy Runbook]].',
    historyChunk,
  ].join('\n');

  assert.ok(ownerPage.length > 30_000, `Expected >30k chars, got ${ownerPage.length}`);

  const evalRes = evaluatePageCompactionCandidate(
    {
      id: 'page_owner_ken',
      title: 'Riley — Owner Page',
      markdown: ownerPage,
      updatedAtMs: TWO_HOURS_AGO,
    },
    DEFAULT_COMPACTION_POLICY,
    NOW
  );

  assert.equal(evalRes.pageMode, 'strict_verbatim_state');
  assert.equal(evalRes.qualifies, true);
  assert.equal(evalRes.triggerReason, 'strict_verbatim_state');
  assert.equal(evalRes.budgetWarning, null);

  const { trimmedMarkdown, analysis } = compileStrictVerbatimStateTrim('Riley — Owner Page', ownerPage, {
    archiveId: 'arch_owner_verbatim_1',
  });

  // Top STATE block MUST be preserved 100% character-for-character verbatim with zero paraphrasing
  assert.ok(trimmedMarkdown.startsWith(exactStateBlock));
  assert.equal(analysis.stateBlockMarkdown, exactStateBlock);
  assert.ok(trimmedMarkdown.includes('Verbatim Archive: `arch_owner_verbatim_1`'));
  assert.ok(trimmedMarkdown.includes('[[Child Architecture Spec]]'));
  assert.ok(trimmedMarkdown.includes('[[Deploy Runbook]]'));
  assert.ok(!trimmedMarkdown.includes('Historical session transcript line'));
  assert.ok(trimmedMarkdown.length < 2_500);
});

test('oversized STATE (>1,500 chars) without history emits OVER_STATE_BUDGET and refuses truncation', () => {
  const oversizedState = [
    '## STATE',
    'Owner verbatim checkpoint detail that must never be rewritten or truncated by AI. '.repeat(26),
  ].join('\n');

  assert.ok(oversizedState.length > 1_500);

  const analysis = analyzePageCompactionStructure('Codex — Owner Page', oversizedState);
  assert.equal(analysis.mode, 'strict_verbatim_state');
  assert.equal(analysis.budgetWarning, 'OVER_STATE_BUDGET');
  assert.equal(analysis.historyChars, 0);

  const evalRes = evaluatePageCompactionCandidate(
    {
      id: 'page_over_state',
      title: 'Codex — Owner Page',
      markdown: oversizedState,
      updatedAtMs: TWO_HOURS_AGO,
    },
    DEFAULT_COMPACTION_POLICY,
    NOW
  );

  assert.equal(evalRes.qualifies, false);
  assert.equal(evalRes.skippedReason, 'owner_state_requires_manual_edit');
  assert.equal(evalRes.budgetWarning, 'OVER_STATE_BUDGET');
});

test('THE QUEUE preserves ranked list verbatim, trims historical checkpoints, and flags QUEUE_NEEDS_OWNER_COMPACT when active list exceeds 6,000 chars', () => {
  const activeRankedList = [
    '## STATE',
    'Ranked queue owned by Riley.',
    '',
    '1. [P0] Ship Strict Verbatim-State Compactor',
    '2. [P1] Verify 6-hour Board Clerk approval batch',
  ].join('\n');

  const queueWithHistory = [
    activeRankedList,
    '',
    '## Historical Checkpoints',
    'Archive note pointing to [[Legacy Release Notes]].',
    'Archived queue iteration snapshot. '.repeat(220),
  ].join('\n');

  assert.ok(queueWithHistory.length > 6_000);

  const evalRes = evaluatePageCompactionCandidate(
    {
      id: 'page_the_queue',
      title: 'THE QUEUE',
      markdown: queueWithHistory,
      updatedAtMs: TWO_HOURS_AGO,
    },
    DEFAULT_COMPACTION_POLICY,
    NOW
  );
  assert.equal(evalRes.pageMode, 'strict_queue');
  assert.equal(evalRes.qualifies, true);
  assert.equal(evalRes.budgetWarning, null);

  const { trimmedMarkdown } = compileStrictVerbatimStateTrim('THE QUEUE', queueWithHistory, {
    archiveId: 'arch_queue_1',
  });
  assert.ok(trimmedMarkdown.startsWith(activeRankedList));
  assert.ok(trimmedMarkdown.includes('[[Legacy Release Notes]]'));
  assert.ok(!trimmedMarkdown.includes('Archived queue iteration snapshot'));

  // Negative path: active ranked list itself > 6,000 chars with no history below
  const bloatedActiveQueue = `## STATE\n${'1. Ranked active queue entry with owner-written details and verdict links.\n'.repeat(100)}`;
  assert.ok(bloatedActiveQueue.length > 6_000);

  const bloatedEval = evaluatePageCompactionCandidate(
    {
      id: 'page_the_queue_bloated',
      title: 'THE QUEUE',
      markdown: bloatedActiveQueue,
      updatedAtMs: TWO_HOURS_AGO,
    },
    DEFAULT_COMPACTION_POLICY,
    NOW
  );
  assert.equal(bloatedEval.qualifies, false);
  assert.equal(bloatedEval.skippedReason, 'owner_state_requires_manual_edit');
  assert.equal(bloatedEval.budgetWarning, 'QUEUE_NEEDS_OWNER_COMPACT');
});

test('Protected Title Patterns always block compaction regardless of page size or forceManual', () => {
  const protectedTitles = [
    'CONTRACT - READ FIRST',
    'DEPLOY LOCK (Production)',
    'Live JOBS Board',
    'CLERK Log & Ledger',
    'START HERE — Workspace Guide',
    'PAPER-LITE-1 Protocol',
  ];

  const hugeBody = 'X'.repeat(45_000);

  for (const title of protectedTitles) {
    assert.ok(matchesProtectedTitlePattern(title), `Expected ${title} to match protected pattern`);

    const evalRes = evaluatePageCompactionCandidate(
      {
        id: `page_prot_${title.slice(0, 8)}`,
        title,
        markdown: hugeBody,
        updatedAtMs: TWENTY_DAYS_AGO,
      },
      DEFAULT_COMPACTION_POLICY,
      NOW,
      { forceManual: true, ignoreCooldown: true }
    );

    assert.equal(evalRes.pageMode, 'protected_pattern');
    assert.equal(evalRes.qualifies, false);
    assert.equal(evalRes.skippedReason, 'protected_pattern');
    assert.ok(evalRes.matchedProtectedPattern);
  }
});
