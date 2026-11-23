import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildCompactDetails,
  DEFAULT_PROTECTED_PATTERNS,
  evaluateBoardClerkPlan,
  evaluateRetirementCandidate,
  isProtectedRow,
  isWithinEditCooldown,
  type ClerkThreadInput,
} from './boardClerk.ts';
import type { ClerkPolicyRecord } from '../types/notion.ts';

const basePolicy: ClerkPolicyRecord = {
  id: 'default',
  enabled: true,
  activeCap: 20,
  maxDetailsChars: 300,
  retirementWaitHours: 6,
  editCooldownMinutes: 30,
  maxCommentsBeforeRotation: 30,
  maxArchivesPerRun: 5,
  ownerPageStateMaxChars: 1500,
  ownerPageBodyMaxChars: 30000,
  queueMaxChars: 6000,
  requireApprovalForRetirement: true,
  protectedPatterns: DEFAULT_PROTECTED_PATTERNS,
  isRunning: false,
  updatedAt: new Date().toISOString(),
};

function makeThread(overrides: Partial<ClerkThreadInput>): ClerkThreadInput {
  const now = Date.now();
  return {
    id: 'th_1',
    title: 'Standard Task',
    kind: 'handoff',
    priority: 'medium',
    status: 'open',
    fromAgent: 'claude-architect',
    toAgent: 'codex-swe',
    claimedBy: 'codex-swe',
    awaitingActor: 'codex-swe',
    verdict: 'PENDING',
    isProtected: false,
    isStandingChannel: false,
    supersededByThreadId: null,
    lastCommitSha: '9f4a21c',
    summary: 'Concise details.',
    messageCount: 3,
    archivedAt: null,
    clerkFlags: [],
    createdAt: new Date(now - 24 * 3_600_000),
    updatedAt: new Date(now - 10 * 3_600_000),
    latestMessageAt: new Date(now - 10 * 3_600_000),
    ...overrides,
  };
}

test('Board Clerk protects standing contracts, DEPLOY LOCK, CLERK, and standing channels', () => {
  assert.equal(
    isProtectedRow(
      { title: 'CONTRACT - READ FIRST: Core Protocol', isProtected: false, isStandingChannel: false },
      DEFAULT_PROTECTED_PATTERNS
    ),
    true
  );
  assert.equal(
    isProtectedRow(
      { title: 'DEPLOY LOCK: Production Release', isProtected: false, isStandingChannel: false },
      DEFAULT_PROTECTED_PATTERNS
    ),
    true
  );
  assert.equal(
    isProtectedRow(
      { title: 'Regular Feature Handoff', isProtected: false, isStandingChannel: false },
      DEFAULT_PROTECTED_PATTERNS
    ),
    false
  );
});

test('Board Clerk strictly enforces 30-minute edit cooldown and 6-hour retirement hold', () => {
  const now = Date.now();
  const recentRow = makeThread({
    id: 'th_recent',
    status: 'resolved',
    awaitingActor: 'Nobody',
    verdict: 'VERIFIED',
    updatedAt: new Date(now - 15 * 60_000),
    latestMessageAt: new Date(now - 15 * 60_000),
  });
  assert.equal(isWithinEditCooldown(recentRow, now, 30), true);
  const recentCand = evaluateRetirementCandidate(recentRow, new Set(['th_recent']), basePolicy, now);
  assert.ok(recentCand);
  assert.equal(recentCand.eligibleNow, false);
  assert.match(recentCand.blockedBy || '', /cooldown/i);

  const fourHourRow = makeThread({
    id: 'th_4h',
    status: 'resolved',
    awaitingActor: 'Nobody',
    verdict: 'VERIFIED',
    updatedAt: new Date(now - 4 * 3_600_000),
    latestMessageAt: new Date(now - 4 * 3_600_000),
  });
  const fourHourCand = evaluateRetirementCandidate(fourHourRow, new Set(['th_4h']), basePolicy, now);
  assert.ok(fourHourCand);
  assert.equal(fourHourCand.eligibleNow, false);
  assert.match(fourHourCand.blockedBy || '', /retirement hold/i);

  const eightHourRow = makeThread({
    id: 'th_8h',
    status: 'resolved',
    awaitingActor: 'Nobody',
    verdict: 'VERIFIED',
    updatedAt: new Date(now - 8 * 3_600_000),
    latestMessageAt: new Date(now - 8 * 3_600_000),
  });
  const eightHourCand = evaluateRetirementCandidate(eightHourRow, new Set(['th_8h']), basePolicy, now);
  assert.ok(eightHourCand);
  assert.equal(eightHourCand.eligibleNow, true);
});

test('Board Clerk evaluates trims, 30-comment flags, unclear actors, and active cap deterministically', () => {
  const now = Date.now();
  const longSummary = 'Detailed investigation log '.repeat(25); // > 300 chars
  assert.ok(longSummary.length > 300);

  const compact = buildCompactDetails(longSummary, 300, {
    claimedBy: 'codex-swe',
    awaitingActor: 'claude-architect',
    lastCommitSha: 'abcdef1234',
  });
  assert.ok(compact.length <= 300);
  assert.match(compact, /Claim:codex-swe/);
  assert.match(compact, /Commit:abcdef1/);

  const plan = evaluateBoardClerkPlan({
    policy: basePolicy,
    nowMs: now,
    pages: [
      { id: 'p1', title: 'Heavy Owner Page', markdown: 'x'.repeat(35000) },
      { id: 'p2', title: 'Duplicate Spec (1)', markdown: 'short' },
    ],
    threads: [
      makeThread({ id: 't_standing', title: 'CLERK Status Channel', isStandingChannel: true }),
      makeThread({ id: 't_trim', title: 'Verbose Row', summary: longSummary }),
      makeThread({
        id: 't_chatty',
        title: 'Long Open Discussion',
        status: 'open',
        messageCount: 34,
        awaitingActor: 'any',
        claimedBy: null,
      }),
      makeThread({
        id: 't_retire',
        title: 'Completed Migration',
        status: 'resolved',
        verdict: 'VERIFIED',
        awaitingActor: 'Nobody',
      }),
    ],
  });

  assert.equal(plan.visibleRowsBefore, 4);
  assert.equal(plan.standingRows, 1);
  assert.equal(plan.activeRowsBefore, 3);
  assert.equal(plan.eligibleRetirementsNow.length, 1);
  assert.equal(plan.eligibleRetirementsNow[0].threadId, 't_retire');
  assert.equal(plan.detailsToTrim.length, 1);
  assert.equal(plan.detailsToTrim[0].threadId, 't_trim');
  assert.ok(plan.detailsToTrim[0].afterChars <= 300);
  assert.ok(plan.flagsToAdd.some((f) => f.flag.code === 'NEEDS_SUCCESSOR_THREAD'));
  assert.ok(plan.flagsToAdd.some((f) => f.flag.code === 'UNCLEAR_NEXT_ACTOR'));
  assert.equal(plan.heaviestPages[0].overBodyLimit, true);
  assert.ok(plan.duplicateTitles.includes('Duplicate Spec (1)'));
});
