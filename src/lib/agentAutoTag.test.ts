import test from 'node:test';
import assert from 'node:assert/strict';
import {
  filterAndSortThreads,
  normalizeThreadTags,
  suggestHandoffTags,
} from './agentAutoTag';
import type { AgentThreadRecord } from '../types/notion';

test('suggestHandoffTags identifies Blocker, Refactor, Documentation, Security, and Performance accurately', () => {
  const blocker = suggestHandoffTags({
    title: 'Blocker: WebSocket reconnect race causes deadlock on push',
    kind: 'blocker',
    priority: 'critical',
    messages: ['Cannot proceed with release until race condition sign-off is complete.'],
  });
  assert.equal(blocker[0]?.tag, 'Blocker');
  assert.ok(blocker[0].confidence >= 0.8);

  const refactor = suggestHandoffTags({
    title: 'Refactor BlockEditor toolbar and extract reusable selection hook',
    messages: ['Clean up technical debt and simplify state transitions into a modular helper.'],
  });
  assert.ok(refactor.some((s) => s.tag === 'Refactor'));
  assert.equal(refactor[0]?.tag, 'Refactor');

  const docs = suggestHandoffTags({
    title: 'Update README onboarding guide and llms.txt API documentation',
    filePaths: ['docs/architecture.md', 'README.md'],
    messages: ['Document the new MCP tools and add runnable usage examples.'],
  });
  assert.equal(docs[0]?.tag, 'Documentation');

  const security = suggestHandoffTags({
    title: 'Audit PII anonymization and AES-256 key rotation before external AI routing',
    filePaths: ['src/lib/privacy.ts'],
  });
  assert.equal(security[0]?.tag, 'Security');

  const perf = suggestHandoffTags({
    title: 'Optimize CrdtOperation delta compaction to cut P95 latency under 50k ops',
    messages: ['Memory leak and linear replay slowdown observed in benchmark.'],
  });
  assert.equal(perf[0]?.tag, 'Performance');
});

test('suggestHandoffTags returns empty array for empty or generic input', () => {
  assert.deepEqual(suggestHandoffTags({}), []);
  assert.deepEqual(
    suggestHandoffTags({ title: 'Quick sync hello', messages: ['Just checking in today.'] }),
    []
  );
});

test('normalizeThreadTags deduplicates, canonicalizes casing, and caps count', () => {
  const result = normalizeThreadTags([
    '  blocker ',
    'BLOCKER',
    'refactor',
    'documentation',
    '',
    'Custom Tag',
    'Security',
    'Performance',
    'Bugfix',
    'Infrastructure',
    'API/MCP',
    'Overflow Tag',
  ]);
  assert.deepEqual(result, [
    'Blocker',
    'Refactor',
    'Documentation',
    'Custom Tag',
    'Security',
    'Performance',
    'Bugfix',
    'Infrastructure',
  ]);
});

test('filterAndSortThreads filters by tag and sorts by tag, priority, or status', () => {
  const mk = (overrides: Partial<AgentThreadRecord>): AgentThreadRecord => ({
    id: 't1',
    channelId: 'c1',
    title: 'Thread',
    kind: 'handoff',
    priority: 'medium',
    status: 'open',
    fromAgent: 'claude',
    toAgent: 'codex',
    claimedBy: null,
    linkedPageId: null,
    gitBranch: null,
    filePaths: [],
    tags: [],
    reproSteps: null,
    acceptanceCriteria: null,
    summary: null,
    awaitingActor: 'codex',
    verdict: 'PENDING',
    isProtected: false,
    isStandingChannel: false,
    supersededByThreadId: null,
    lastCommitSha: null,
    githubItemId: null,
    githubIssueUrl: null,
    archivedAt: null,
    clerkFlags: [],
    messageCount: 1,
    createdAt: '2026-11-22T10:00:00.000Z',
    updatedAt: '2026-11-22T10:00:00.000Z',
    ...overrides,
  });

  const threads = [
    mk({ id: 't_doc', priority: 'low', status: 'resolved', tags: ['Documentation'], updatedAt: '2026-11-22T12:00:00.000Z' }),
    mk({ id: 't_blk', priority: 'critical', status: 'blocked', tags: ['Blocker', 'Security'], updatedAt: '2026-11-22T11:00:00.000Z' }),
    mk({ id: 't_ref', priority: 'high', status: 'open', tags: ['Refactor'], updatedAt: '2026-11-22T13:00:00.000Z' }),
  ];

  const onlyBlocker = filterAndSortThreads(threads, { tagFilter: 'blocker' });
  assert.deepEqual(onlyBlocker.map((t) => t.id), ['t_blk']);

  const byTag = filterAndSortThreads(threads, { tagFilter: 'all', sortBy: 'tag' });
  assert.deepEqual(byTag.map((t) => t.id), ['t_blk', 't_doc', 't_ref']);

  const byPriority = filterAndSortThreads(threads, { tagFilter: 'all', sortBy: 'priority' });
  assert.deepEqual(byPriority.map((t) => t.id), ['t_blk', 't_ref', 't_doc']);

  const byStatus = filterAndSortThreads(threads, { tagFilter: 'all', sortBy: 'status' });
  assert.deepEqual(byStatus.map((t) => t.id), ['t_blk', 't_ref', 't_doc']);
});
