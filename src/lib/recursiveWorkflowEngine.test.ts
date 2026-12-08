import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_MAX_PACKET_CHARS,
  buildSessionAwarenessLockKey,
  compileMissionControlPacket,
  computeSessionAwarenessToken,
  computeSha256Hex,
  evaluateMonolithDriftFirewall,
  evaluateRecursiveHandoffContract,
  shardMonolithicDocument,
  type DecisionLedgerEntryInput,
  type MissionControlThreadSummary,
} from './recursiveWorkflowEngine';

test('compileMissionControlPacket stays strictly within <5,800 chars even under heavy decision and queue load', () => {
  const decisions: DecisionLedgerEntryInput[] = Array.from({ length: 45 }, (_, idx) => ({
    id: `dec_${idx + 1}`,
    ref: `DEC-${230 + idx}`,
    decision: `Should subsystem #${idx + 1} hot-reload SQLite WAL snapshots or wait for Board Clerk cooldown window?`,
    area: idx % 2 === 0 ? 'Architecture' : 'Runtime',
    status: 'Open',
    blocksWork: idx < 3,
    defaultInForce: `Run read-only preflight and keep existing WAL checkpoint interval (${idx + 1}0s) until the decision is recorded.`,
  }));

  const activeThreads: MissionControlThreadSummary[] = Array.from({ length: 50 }, (_, idx) => ({
    id: `thr_${idx + 1}`,
    title: `[REPRODUCED] Worker lane #${idx + 1} handoff baton verification across multi-session boundary`,
    kind: idx === 0 ? 'blocker' : 'handoff',
    priority: idx < 4 ? 'critical' : 'high',
    status: idx === 0 ? 'blocked' : 'open',
    verdict: 'PENDING',
    fromAgent: 'claude-architect',
    toAgent: 'codex-swe',
    claimedBy: null,
    awaitingActor: 'codex-swe',
    lastCommitSha: '8f14e45fceea167a5a36dedd4bea2543',
    summary: 'Bounded handoff summary.',
    updatedAt: '2026-12-07T22:00:00.000Z',
  }));

  const stateMarkdown = [
    '# x4_AiLive — Single-Board Mission Control',
    '## STATE',
    '- Build: v0.9.4-rc2 (green across 128 unit + fuzz checks)',
    '- Deploy Lock: IDLE · Active Runner: College 3x3 Mini-PC',
    '- Rule: Close previous feedback loop first before starting new feature slices.',
    '## History Log',
    'Verbose historical prose that must NOT bloat the verbatim STATE excerpt. '.repeat(120),
  ].join('\n');

  const packet = compileMissionControlPacket({
    projectId: 'x4_AiLive',
    projectTitle: 'x4_AiLive Mod Mission Control',
    statePageTitle: 'x4_AiLive — Single-Board Mission Control',
    statePageMarkdown: stateMarkdown,
    invariants: [
      {
        ruleId: 'r1',
        name: 'No Local 500KB Monoliths',
        text: 'Never maintain local SESSION_HANDOFF.md or ROADMAP.md dumps; shard to Cold Archive.',
      },
      {
        ruleId: 'r2',
        name: 'Evidence Tagging',
        text: 'Tag every failure or root-cause claim [REPRODUCED] or [HYPOTHESIS].',
      },
    ],
    decisions,
    activeThreads,
    activeLocks: [],
    recentProofs: [
      {
        proofKind: 'full_test_suite',
        subjectRef: '8f14e45',
        status: 'passed',
        createdAt: '2026-12-07T22:10:00.000Z',
      },
    ],
    nowIso: '2026-12-07T23:00:00.000Z',
  });

  assert.ok(packet.charCount <= DEFAULT_MAX_PACKET_CHARS, `Expected <= ${DEFAULT_MAX_PACKET_CHARS}, got ${packet.charCount}`);
  assert.match(packet.awarenessToken, /^aw_[0-9a-f]{12}$/);
  assert.equal(packet.openBlockingDecisionsCount, 3);
  assert.equal(packet.openDefaultInForceCount, 42);
  assert.equal(packet.activeQueueCount, 50);
  assert.match(packet.markdownPacket, /\[BLOCKS WORK\] DEC-230/);
  assert.match(packet.markdownPacket, /\[DEFAULT IN FORCE\]/);
  assert.doesNotMatch(packet.verbatimStateExcerpt, /Verbose historical prose/);
});

test('computeSessionAwarenessToken is deterministic and rotates immediately when a blocking ruling or invariant changes', () => {
  const baseInvariants = [{ ruleId: 'r1', name: 'Rule 1', text: 'Keep STATE <= 1500 chars' }];
  const baseDecisions: DecisionLedgerEntryInput[] = [
    {
      id: 'd1',
      ref: 'DEC-233',
      decision: 'Allow live NPC memory mutations?',
      area: 'Gameplay',
      status: 'Open',
      blocksWork: false,
      defaultInForce: 'Read-only shadow log until the review is complete.',
    },
  ];

  const t1 = computeSessionAwarenessToken({
    projectId: 'x4_AiLive',
    invariants: baseInvariants,
    openDecisions: baseDecisions,
  });
  const t1Repeat = computeSessionAwarenessToken({
    projectId: 'x4_AiLive',
    invariants: baseInvariants,
    openDecisions: baseDecisions,
  });
  assert.equal(t1.awarenessToken, t1Repeat.awarenessToken);

  // Flipping blocksWork or defaultInForce rotates the awareness token so agents refresh
  const t2 = computeSessionAwarenessToken({
    projectId: 'x4_AiLive',
    invariants: baseInvariants,
    openDecisions: [{ ...baseDecisions[0], blocksWork: true }],
  });
  assert.notEqual(t1.awarenessToken, t2.awarenessToken);

  // Answering a decision removes it from open rulings and rotates the token
  const t3 = computeSessionAwarenessToken({
    projectId: 'x4_AiLive',
    invariants: baseInvariants,
    openDecisions: [{ ...baseDecisions[0], status: 'Answered' }],
  });
  assert.notEqual(t1.awarenessToken, t3.awarenessToken);
  assert.equal(buildSessionAwarenessLockKey('Codex SWE #1'), 'session_awareness:codex_swe_1');
});

test('evaluateMonolithDriftFirewall blocks 500KB SESSION_HANDOFF.md, ROADMAP.md, and multi-session append sprawl while permitting bounded specs', () => {
  const huge520Kb = `# Session Handoff Monolith\n\n` + 'Detailed local agent dump line with stack traces and stale diffs.\n'.repeat(8_200);
  assert.ok(Buffer.byteLength(huge520Kb, 'utf8') > 500_000);

  const blockedHandoff = evaluateMonolithDriftFirewall({
    filePathOrTitle: 'docs/SESSION_HANDOFF.md',
    markdownContent: huge520Kb,
  });
  assert.equal(blockedHandoff.allowed, false);
  assert.equal(blockedHandoff.code, 'MONOLITH_DRIFT_BLOCKED');
  assert.equal(blockedHandoff.matchedMonolithName, true);
  assert.ok(blockedHandoff.reasons.length >= 2);

  const blockedRoadmap = evaluateMonolithDriftFirewall({
    filePathOrTitle: 'ROADMAP.md',
    markdownContent: 'x'.repeat(15_000),
  });
  assert.equal(blockedRoadmap.allowed, false);
  assert.equal(blockedRoadmap.matchedMonolithName, true);

  // Stacked session append headers inside an innocuous filename still get caught
  const stackedSessions = [
    '# Feature Notes',
    '## Session 1',
    'a'.repeat(1800),
    '## Session 2',
    'b'.repeat(1800),
    '## Session 3',
    'c'.repeat(1800),
    '## Handoff 2026-12-07',
    'd'.repeat(1800),
  ].join('\n');
  const blockedAppend = evaluateMonolithDriftFirewall({
    filePathOrTitle: 'docs/NOTES.md',
    markdownContent: stackedSessions,
  });
  assert.equal(blockedAppend.allowed, false);
  assert.ok(blockedAppend.sessionAppendHeadersCount >= 4);

  // Clean concise architecture doc passes
  const cleanSpec = evaluateMonolithDriftFirewall({
    filePathOrTitle: 'docs/ARCHITECTURE.md',
    markdownContent: '## STATE\n- Clean bounded spec under 12 KB.\n\n### API Contract\n- Deterministic endpoints.',
  });
  assert.equal(cleanSpec.allowed, true);
  assert.equal(cleanSpec.code, 'OK');

  // Cold Archive destination always passes verbatim
  const coldVaultWrite = evaluateMonolithDriftFirewall({
    filePathOrTitle: 'SESSION_HANDOFF.md',
    markdownContent: huge520Kb,
    isColdArchiveDestination: true,
  });
  assert.equal(coldVaultWrite.allowed, true);
});

test('shardMonolithicDocument losslessly hashes >550KB monolith, extracts ## STATE, tasks, and Default-in-Force rulings, and cuts hot context >= 99%', () => {
  const chunks: string[] = [
    '# AI Live Local Monolithic Session Handoff & Roadmap',
    '## STATE',
    '- Current Branch: feat/ailive-economy-tick',
    '- Last Green Commit: 9a8b7c6 (142 tests passing)',
    '- Active Lock: none',
    '',
    '## Session 1',
    '- [x] Completed initial XML parser bootstrap',
    '- [x] Verified faction trade loop baseline',
    '- [ ] [REPRODUCED] Fix station cargo deadlock when NPC trader aborts dock @codex-swe',
    '- [ ] Wire faction reputation decay clamp in economy_tick.lua awaiting:claude-architect',
    'DEC-301: Should AI Live NPC captains auto-sell illegal ware drops? (Blocks work)',
    'Default in force: Dump illegal cargo in neutral sectors until the decision is recorded.',
    '- QUESTION: Should daily research propositions cap external citations at 5 per run?',
    'Default in force: Cap at 5 primary sources.',
  ];

  for (let s = 2; s <= 28; s += 1) {
    chunks.push(`## Session ${s}`);
    chunks.push(`- [x] Historical completed task #${s} swept into cold storage`);
    chunks.push('Verbose historical session transcript and raw debug output line. '.repeat(320));
  }

  const raw560Kb = chunks.join('\n');
  const rawBytes = Buffer.byteLength(raw560Kb, 'utf8');
  assert.ok(rawBytes > 550_000, `Expected >550KB test monolith, got ${rawBytes} bytes`);

  const sharded = shardMonolithicDocument({
    sourceTitle: 'SESSION_HANDOFF.md',
    rawMarkdown: raw560Kb,
  });

  assert.equal(sharded.sha256Hash, computeSha256Hex(raw560Kb));
  assert.equal(sharded.originalBytes, rawBytes);
  assert.ok(sharded.liveStateMarkdown.length <= 1_500);
  assert.ok(sharded.canonicalReplacementMarkdown.length <= 2_500);
  assert.equal(sharded.savedPercent, 99);
  assert.ok(sharded.sessionShardsDetected >= 28);
  assert.ok(sharded.completedTasksSwept >= 28);

  // Open tasks extracted with actor & evidence tag
  assert.equal(sharded.extractedQueueItems.length, 2);
  assert.equal(sharded.extractedQueueItems[0].awaitingActor, 'codex-swe');
  assert.equal(sharded.extractedQueueItems[0].evidenceTag, '[REPRODUCED]');
  assert.equal(sharded.extractedQueueItems[1].awaitingActor, 'claude-architect');

  // Decisions extracted with Default in force
  assert.ok(sharded.extractedDecisions.length >= 2);
  const dec301 = sharded.extractedDecisions.find((d) => d.ref === 'DEC-301');
  assert.ok(dec301);
  assert.equal(dec301.blocksWork, true);
  assert.match(dec301.defaultInForce, /Dump illegal cargo/);
});

test('evaluateRecursiveHandoffContract enforces awaitingActor, [REPRODUCED]/[HYPOTHESIS] tags, VERIFIED proof, and summary bounds', () => {
  const orphan = evaluateRecursiveHandoffContract({
    action: 'create_handoff_thread',
    kind: 'blocker',
    status: 'blocked',
    awaitingActor: 'any',
    summary: ' GitHub sync failed without evidence tag ',
  });
  assert.equal(orphan.allowed, false);
  assert.equal(orphan.code, 'RECURSIVE_HANDOFF_VIOLATION');
  assert.equal(orphan.violations.length, 2);

  const unverifiedClosure = evaluateRecursiveHandoffContract({
    action: 'update_handoff_thread',
    status: 'resolved',
    verdict: 'VERIFIED',
    awaitingActor: 'codex-swe', // should be 'nobody' on VERIFIED
    summary: 'Done!',
    lastCommitSha: null,
    subjectRef: null,
  });
  assert.equal(unverifiedClosure.allowed, false);
  assert.equal(unverifiedClosure.violations.length, 2);

  const validBlocker = evaluateRecursiveHandoffContract({
    action: 'create_handoff_thread',
    kind: 'blocker',
    status: 'blocked',
    awaitingActor: 'codex-swe',
    summary: '[REPRODUCED] Notion OAuth token decryption returned null after .folio-vault.key rotation.',
  });
  assert.equal(validBlocker.allowed, true);

  const validClosure = evaluateRecursiveHandoffContract({
    action: 'update_handoff_thread',
    status: 'resolved',
    verdict: 'VERIFIED',
    awaitingActor: 'nobody',
    lastCommitSha: '9a8b7c6',
    summary: '[REPRODUCED] Fixed and verified across 500 fuzz iterations.',
  });
  assert.equal(validClosure.allowed, true);
});

test('500-iteration deterministic PRNG fuzzing proves sharder and packet compiler never crash or exceed char budgets', () => {
  let seed = 0x5eedc0de;
  const nextRand = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 0x100000000;
  };

  const tokens = [
    '## STATE\n',
    '## Session 4\n',
    '- [ ] Open task @codex-swe [REPRODUCED]\n',
    '- [x] Swept historical item\n',
    'DEC-999: Hard blocker question? (Blocks work)\nDefault in force: Safe fallback.\n',
    '```ts\nconst x = "## Session fake inside code fence";\n```\n',
    'Unicode edge cases: 漢字 🚀 — · “quotes” \0 \r\n',
    'Long unbroken token: ' + 'A'.repeat(400) + '\n',
  ];

  for (let iter = 0; iter < 500; iter += 1) {
    const partCount = 1 + Math.floor(nextRand() * 35);
    let doc = '';
    for (let p = 0; p < partCount; p += 1) {
      doc += tokens[Math.floor(nextRand() * tokens.length)];
    }

    const sharded = shardMonolithicDocument({
      sourceTitle: iter % 2 === 0 ? 'SESSION_HANDOFF.md' : `Random_Doc_${iter}.md`,
      rawMarkdown: doc,
      stateMaxChars: 900,
    });
    assert.equal(sharded.sha256Hash, computeSha256Hex(doc));
    assert.ok(sharded.liveStateMarkdown.length <= 900);
    assert.ok(sharded.canonicalReplacementMarkdown.length <= 2_450);

    const pkt = compileMissionControlPacket({
      projectId: `proj_${iter}`,
      projectTitle: `Fuzz Project ${iter}`,
      statePageMarkdown: doc,
      invariants: [{ ruleId: 'r1', name: 'Inv', text: doc.slice(0, 300) }],
      decisions: sharded.extractedDecisions.map((d, dIdx) => ({
        id: `d_${dIdx}`,
        ref: d.ref,
        decision: d.question,
        area: 'Fuzz',
        status: 'Open',
        blocksWork: d.blocksWork,
        defaultInForce: d.defaultInForce,
      })),
      activeThreads: [],
      activeLocks: [],
      recentProofs: [],
      maxPacketChars: 3_200,
      nowIso: '2026-12-07T23:00:00.000Z',
    });
    assert.ok(pkt.charCount <= 3_200);
  }
});
