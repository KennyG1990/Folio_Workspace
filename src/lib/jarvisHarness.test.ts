import test from 'node:test';
import assert from 'node:assert/strict';
import {
  chunkDocumentForEmbedding,
  compileJarvisPrompt,
  computeDeterministicLocalEmbedding,
  cosineSimilarity,
  estimateTokens,
  extractIdentityUpdatesFromUtterance,
  planContextCompaction,
  rankHybridRagChunks,
  resolveWorkspaceTargetEntity,
  validateJarvisClientAction,
  type JarvisTurnRecord,
  type JarvisWorkspaceEntityDigest,
} from './jarvisHarness';

test('extractIdentityUpdatesFromUtterance detects agent naming, user naming, and name queries', () => {
  const q = extractIdentityUpdatesFromUtterance("Hey, what's your name?");
  assert.equal(q.asksAgentName, true);
  assert.equal(q.agentName, undefined);

  const named = extractIdentityUpdatesFromUtterance(
    'Your name is Jarvis, and my name is Riley.'
  );
  assert.equal(named.agentName, 'Jarvis');
  assert.equal(named.userName, 'Riley');

  const alt = extractIdentityUpdatesFromUtterance("I'll call you Friday. Call me Riley.");
  assert.equal(alt.agentName, 'Friday');
  assert.equal(alt.userName, 'Riley');
});

test('resolveWorkspaceTargetEntity resolves exact and fuzzy spoken project names', () => {
  const entities: JarvisWorkspaceEntityDigest[] = [
    {
      id: 'page_proj_folio_rollout',
      title: 'Folio Live Rollout & Runtime Gate',
      icon: '🚀',
      pageType: 'page',
      objectType: 'project',
      status: 'In Progress',
      owner: 'Riley',
      openTaskCount: 3,
      totalTaskCount: 7,
    },
    {
      id: 'page_proj_kotor_switch',
      title: 'KotOR Engine Switch Trial',
      icon: '⚔️',
      pageType: 'page',
      objectType: 'project',
      status: 'Active',
    },
  ];

  const match1 = resolveWorkspaceTargetEntity(
    'Today I want to work on the Folio Live Rollout project',
    entities
  );
  assert.equal(match1?.id, 'page_proj_folio_rollout');

  const match2 = resolveWorkspaceTargetEntity('Let us open KotOR switch today', entities);
  assert.equal(match2?.id, 'page_proj_kotor_switch');

  const noMatch = resolveWorkspaceTargetEntity('What time is it right now?', entities);
  assert.equal(noMatch, null);
});

test('rankHybridRagChunks fuses dense cosine similarity and BM25 lexical matching via RRF', () => {
  const chunks = [
    {
      id: 'c1',
      sourceType: 'page' as const,
      sourceId: 'page_rollout',
      title: 'Hetzner Zero-Downtime SQLite Rollout',
      chunkText: 'deploy/rollout.py verifies additive DDL statements before swapping symlinks.',
      vector: [0.92, 0.25, 0.1, 0.05],
    },
    {
      id: 'c2',
      sourceType: 'memory' as const,
      sourceId: 'mem_coffee',
      title: 'Morning Routine Preference',
      chunkText: 'Riley prefers dark roast espresso before reviewing pull requests.',
      vector: [0.05, 0.95, 0.02, 0.1],
    },
    {
      id: 'c3',
      sourceType: 'page' as const,
      sourceId: 'page_crypto',
      title: 'Vault Encryption Spec',
      chunkText: 'Client records use Web Crypto AES-256-GCM envelopes with HLC clocks.',
      vector: [0.2, 0.1, 0.94, 0.05],
    },
  ];

  const ranked = rankHybridRagChunks(
    'How does rollout.py check additive SQLite DDL?',
    [0.9, 0.2, 0.12, 0.04],
    chunks,
    2
  );

  assert.equal(ranked.length, 2);
  assert.equal(ranked[0].id, 'c1');
  assert.ok(ranked[0].cosineScore > 0.95);
  assert.ok(ranked[0].bm25Score > 0);
});

test('cosineSimilarity and local fallback embeddings remain bounded and finite', () => {
  assert.equal(cosineSimilarity([], []), 0);
  assert.equal(cosineSimilarity([1, 0], [1, 0, 0]), 0);
  const v1 = computeDeterministicLocalEmbedding('Jarvis SQLite memory compaction', 64);
  const v2 = computeDeterministicLocalEmbedding('Jarvis SQLite memory compaction', 64);
  assert.ok(Math.abs(cosineSimilarity(v1, v2) - 1) < 1e-4);
});

test('planContextCompaction slices older turns, keeps recent verbatim turns, and preserves facts', () => {
  const turns: JarvisTurnRecord[] = Array.from({ length: 8 }, (_, idx) => ({
    id: `t_${idx + 1}`,
    role: idx % 2 === 0 ? 'user' : 'assistant',
    modality: 'voice',
    content:
      idx === 0
        ? 'Your name is Jarvis and my name is Riley. Let us review architecture details. '.repeat(6)
        : `Detailed turn message #${idx + 1} discussing SQLite RAG and project milestones. `.repeat(8),
    toolCalls:
      idx === 1
        ? [{ type: 'open_project', pageId: 'page_proj_folio_rollout', title: 'Folio Live Rollout' }]
        : [],
    citations: [],
    tokenEstimate: 180,
    compactedInId: null,
    createdAt: new Date(1700000000000 + idx * 1000).toISOString(),
  }));

  const plan = planContextCompaction({
    uncompactedTurns: turns,
    tokenBudget: 1000,
    keepRecentTurns: 3,
    thresholdRatio: 0.65,
  });

  assert.equal(plan.shouldCompact, true);
  assert.equal(plan.turnsToCompact.length, 5);
  assert.equal(plan.turnsToKeep.length, 3);
  assert.ok(plan.preservedFacts.some((f) => f.includes('Jarvis')));
  assert.ok(plan.preservedFacts.some((f) => f.includes('open_project')));
  assert.ok(plan.deterministicSummaryMarkdown.includes('Compacted Session Context'));
});

test('compileJarvisPrompt enforces token budget and injects identity, memory, compaction, and RAG', () => {
  const compiled = compileJarvisPrompt({
    persona: {
      agentName: 'Jarvis',
      isNamedByUser: true,
      userName: 'Riley',
      voiceName: 'Charon',
      personaPrompt: 'Sharp executive engineering partner.',
      googleEmail: 'riley@example.com',
    },
    memories: [
      {
        id: 'm1',
        category: 'identity',
        memoryKey: 'agent_name',
        content: 'Jarvis',
        importance: 5,
        pinned: true,
        updatedAt: '2026-11-24T00:00:00Z',
      },
    ],
    activeView: 'home',
    activePage: null,
    workspaceEntities: [
      {
        id: 'page_proj_folio_rollout',
        title: 'Folio Live Rollout & Runtime Gate',
        icon: '🚀',
        pageType: 'page',
        objectType: 'project',
        status: 'In Progress',
        outcome: 'Zero-downtime daily workspace switch',
      },
    ],
    rankedRagChunks: [
      {
        id: 'rc1',
        sourceType: 'page',
        sourceId: 'page_runtime_check_spec',
        title: 'Runtime Check Spec',
        chunkText: 'Verify /api/health returns HTTP 200 and SQLite integrity_check is ok.',
        vector: [],
        cosineScore: 0.88,
        bm25Score: 2.4,
        rrfScore: 0.032,
      },
    ],
    latestCompaction: {
      id: 'cp1',
      summaryMarkdown: '### Compacted Session Context\nPrior state: Reviewed rollout gates.',
      preservedFacts: ['Agent identity set to Jarvis'],
      turnsCompactedCount: 4,
      tokensBefore: 900,
      tokensAfter: 120,
      createdAt: '2026-11-24T00:00:00Z',
    },
    recentTurns: [
      {
        id: 'rt1',
        role: 'user',
        modality: 'voice',
        content: 'Hey Jarvis, are you ready?',
        toolCalls: [],
        citations: [],
        tokenEstimate: estimateTokens('Hey Jarvis, are you ready?'),
        compactedInId: null,
        createdAt: '2026-11-24T00:01:00Z',
      },
    ],
    currentUserMessage: 'Today I want to work on the Folio Live Rollout project',
    tokenBudget: 6000,
  });

  assert.equal(compiled.matchedEntity?.id, 'page_proj_folio_rollout');
  assert.ok(compiled.systemInstruction.includes('You are Jarvis'));
  assert.ok(compiled.systemInstruction.includes('CROSS-SESSION PERSISTENT MEMORY'));
  assert.ok(compiled.systemInstruction.includes('COMPACTED SESSION SUMMARY'));
  assert.ok(compiled.systemInstruction.includes('RETRIEVED SEMANTIC KNOWLEDGE'));
  assert.ok(compiled.tokenBreakdown.totalTokens <= compiled.tokenBreakdown.budgetTokens);
  assert.equal(compiled.conversationHistory.length, 1);
});

test('validateJarvisClientAction rejects invalid/unsafe payloads and accepts valid workspace actions', () => {
  const badUnknown = validateJarvisClientAction({ type: 'drop_database' });
  assert.equal(badUnknown.ok, false);

  const badPageId = validateJarvisClientAction({
    type: 'open_project',
    pageId: '../etc/passwd',
  });
  assert.equal(badPageId.ok, false);

  const badCreate = validateJarvisClientAction({ type: 'create_page', title: '   ' });
  assert.equal(badCreate.ok, false);

  const validOpen = validateJarvisClientAction({
    type: 'open_project',
    pageId: 'page_proj_folio_rollout',
    title: 'Folio Live Rollout & Runtime Gate',
  });
  assert.equal(validOpen.ok, true);

  const validUiPrefs = validateJarvisClientAction({
    type: 'set_ui_preferences',
    theme: 'day',
    aeroGlass: 'on',
  });
  assert.equal(validUiPrefs.ok, true);

  const emptyUiPrefs = validateJarvisClientAction({
    type: 'set_ui_preferences',
  });
  assert.equal(emptyUiPrefs.ok, false);

  const validGraphNav = validateJarvisClientAction({
    type: 'navigate_view',
    view: 'knowledge-graph',
  });
  assert.equal(validGraphNav.ok, true);

  const validTodoToggle = validateJarvisClientAction({
    type: 'toggle_todo_item',
    todoQuery: 'Execute live runtime check',
    checked: true,
  });
  assert.equal(validTodoToggle.ok, true);

  const badEmptyMindMap = validateJarvisClientAction({
    type: 'build_mind_map',
  });
  assert.equal(badEmptyMindMap.ok, false);

  const badTraversalMindMap = validateJarvisClientAction({
    type: 'build_mind_map',
    pageId: '../secret',
  });
  assert.equal(badTraversalMindMap.ok, false);

  const validMindMap = validateJarvisClientAction({
    type: 'build_mind_map',
    title: 'X4_Forge Fleet Architecture',
    outlineMarkdown: '# X4_Forge\n## XML Compiler\n- Fast DTD validation',
    mindMapDirection: 'TB',
  });
  assert.equal(validMindMap.ok, true);
  if (validMindMap.ok) {
    assert.equal(validMindMap.action.mindMapDirection, 'TB');
    assert.equal(validMindMap.action.title, 'X4_Forge Fleet Architecture');
  }

  const chunks = chunkDocumentForEmbedding('Spec', 'Paragraph one.\n\nParagraph two.', 40, 10);
  assert.ok(chunks.length >= 1);
});
