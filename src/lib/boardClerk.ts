import type {
  ClerkHeavyPageStat,
  ClerkPolicyRecord,
  ClerkRetirementCandidate,
  ClerkRowFlag,
} from '../types/notion';
import { analyzePageCompactionStructure } from './contextCompactorEngine';

export interface ClerkThreadInput {
  id: string;
  title: string;
  kind: string;
  priority: string;
  status: string;
  fromAgent: string;
  toAgent: string;
  claimedBy: string | null;
  awaitingActor: string;
  verdict: string;
  isProtected: boolean;
  isStandingChannel: boolean;
  supersededByThreadId: string | null;
  lastCommitSha: string | null;
  summary: string | null;
  messageCount: number;
  archivedAt: Date | null;
  clerkFlags: ClerkRowFlag[];
  createdAt: Date;
  updatedAt: Date;
  latestMessageAt: Date | null;
}

export interface ClerkPageInput {
  id: string;
  title: string;
  markdown: string;
}

export interface ClerkTrimPlan {
  threadId: string;
  title: string;
  ownerAgent: string;
  originalSummary: string;
  trimmedSummary: string;
  beforeChars: number;
  afterChars: number;
}

export interface ClerkEvaluationPlan {
  visibleRowsBefore: number;
  activeRowsBefore: number;
  standingRows: number;
  supersededRows: number;
  overCapBy: number;
  skippedCooldownIds: string[];
  retirementCandidates: ClerkRetirementCandidate[];
  eligibleRetirementsNow: ClerkRetirementCandidate[];
  detailsToTrim: ClerkTrimPlan[];
  flagsToAdd: Array<{ threadId: string; title: string; flag: ClerkRowFlag }>;
  heaviestPages: ClerkHeavyPageStat[];
  duplicateTitles: string[];
  queueStats: {
    pageId: string;
    title: string;
    totalChars: number;
    stateAndListChars: number;
    historyChars: number;
    overQueueLimit: boolean;
    needsOwnerCompact: boolean;
  } | null;
}

export const DEFAULT_PROTECTED_PATTERNS = [
  'CONTRACT - READ FIRST',
  'DEPLOY LOCK',
  'JOBS',
  'CLERK',
  'START HERE',
  'PAPER-LITE-1',
];

/**
 * Checks whether a board row is protected from automated edits, re-titling, or retirement.
 */
export function isProtectedRow(
  row: Pick<ClerkThreadInput, 'title' | 'isProtected' | 'isStandingChannel'>,
  protectedPatterns: string[]
): boolean {
  if (row.isProtected || row.isStandingChannel) return true;
  const upper = row.title.toUpperCase();
  return protectedPatterns.some((pattern) => {
    const clean = pattern.trim().toUpperCase();
    return clean.length > 0 && upper.includes(clean);
  });
}

/**
 * Enforces the edit & discussion cooldown window (default 30 minutes) so active work is never disrupted.
 */
export function isWithinEditCooldown(
  row: Pick<ClerkThreadInput, 'updatedAt' | 'latestMessageAt'>,
  nowMs: number,
  cooldownMinutes: number
): boolean {
  const cutoffMs = nowMs - Math.max(0, cooldownMinutes) * 60_000;
  const latestActivityMs = Math.max(
    row.updatedAt.getTime(),
    row.latestMessageAt ? row.latestMessageAt.getTime() : 0
  );
  return latestActivityMs > cutoffMs;
}

/**
 * Verifies exact closure field criteria without inferring closure from informal text like "OLD" or commits.
 */
export function evaluateRetirementCandidate(
  row: ClerkThreadInput,
  liveThreadIds: Set<string>,
  policy: Pick<
    ClerkPolicyRecord,
    'retirementWaitHours' | 'editCooldownMinutes' | 'protectedPatterns'
  >,
  nowMs: number
): ClerkRetirementCandidate | null {
  if (row.archivedAt) return null;
  if (isProtectedRow(row, policy.protectedPatterns)) return null;

  const awaitingNorm = row.awaitingActor.trim().toLowerCase();
  const verdictNorm = row.verdict.trim().toUpperCase();
  const isNobody = awaitingNorm === 'nobody' || awaitingNorm === 'none';

  const hasVerifiedClosure =
    isNobody && (verdictNorm === 'VERIFIED' || row.status === 'resolved');
  const hasVerifiedSuccessor =
    verdictNorm === 'SUPERSEDED' &&
    Boolean(row.supersededByThreadId) &&
    liveThreadIds.has(row.supersededByThreadId as string);
  const isExplicitlyWithdrawn = verdictNorm === 'WITHDRAWN' && isNobody;

  if (!hasVerifiedClosure && !hasVerifiedSuccessor && !isExplicitlyWithdrawn) {
    return null;
  }

  // Conflict guard: if an open/blocked row claims VERIFIED, do not retire — flag conflict instead
  if (hasVerifiedClosure && row.status === 'blocked') {
    return {
      threadId: row.id,
      title: row.title,
      ownerAgent: row.claimedBy || row.fromAgent,
      verdict: verdictNorm,
      awaitingActor: row.awaitingActor,
      ageHours: Number(((nowMs - row.updatedAt.getTime()) / 3_600_000).toFixed(1)),
      supersededByThreadId: row.supersededByThreadId,
      lastCommitSha: row.lastCommitSha,
      reason: 'Closure fields set, but status is still blocked.',
      eligibleNow: false,
      blockedBy: 'Conflicting record: status=blocked despite closure verdict',
    };
  }

  const lastActivityMs = Math.max(
    row.updatedAt.getTime(),
    row.latestMessageAt ? row.latestMessageAt.getTime() : 0
  );
  const ageHours = Math.max(0, (nowMs - lastActivityMs) / 3_600_000);
  const inCooldown = isWithinEditCooldown(row, nowMs, policy.editCooldownMinutes);

  let blockedBy: string | null = null;
  if (inCooldown) {
    blockedBy = `Active within ${policy.editCooldownMinutes}m edit cooldown`;
  } else if (ageHours < policy.retirementWaitHours) {
    const remaining = (policy.retirementWaitHours - ageHours).toFixed(1);
    blockedBy = `Waiting ${remaining}h more to satisfy ${policy.retirementWaitHours}h retirement hold`;
  }

  const reason = hasVerifiedSuccessor
    ? `Superseded by verified successor ${row.supersededByThreadId}`
    : isExplicitlyWithdrawn
      ? 'Explicitly withdrawn with Awaiting=Nobody'
      : 'Verified closure with Awaiting=Nobody';

  return {
    threadId: row.id,
    title: row.title,
    ownerAgent: row.claimedBy || row.fromAgent,
    verdict: verdictNorm,
    awaitingActor: row.awaitingActor,
    ageHours: Number(ageHours.toFixed(1)),
    supersededByThreadId: row.supersededByThreadId,
    lastCommitSha: row.lastCommitSha,
    reason,
    eligibleNow: blockedBy === null,
    blockedBy,
  };
}

/**
 * Deterministically compacts a verbose Details/Summary field to <= maxChars while preserving
 * claim owner, commit SHA, and next action. Always called AFTER archiving the full verbatim text.
 */
export function buildCompactDetails(
  rawSummary: string,
  maxChars: number,
  meta: { claimedBy: string | null; awaitingActor: string; lastCommitSha: string | null }
): string {
  const clean = rawSummary.replace(/\s+/g, ' ').trim();
  if (clean.length <= maxChars) return clean;

  const suffixParts: string[] = [];
  if (meta.claimedBy) suffixParts.push(`Claim:${meta.claimedBy}`);
  if (meta.lastCommitSha) suffixParts.push(`Commit:${meta.lastCommitSha.slice(0, 7)}`);
  if (meta.awaitingActor && meta.awaitingActor !== 'any') {
    suffixParts.push(`Next:${meta.awaitingActor}`);
  }
  const suffix =
    suffixParts.length > 0 ? ` [${suffixParts.join(' · ')} | Full text archived]` : ' [Archived]';
  const budget = Math.max(40, maxChars - suffix.length - 1);
  return `${clean.slice(0, budget).trimEnd()}…${suffix}`.slice(0, maxChars);
}

/**
 * Deduplicates flags: allows at most one flag of the same code per row per UTC calendar day.
 */
export function shouldEmitFlag(
  existingFlags: ClerkRowFlag[],
  code: ClerkRowFlag['code'],
  nowIso: string
): boolean {
  const today = nowIso.slice(0, 10);
  return !existingFlags.some(
    (f) => f.code === code && typeof f.flaggedAt === 'string' && f.flaggedAt.slice(0, 10) === today
  );
}

/**
 * Pure deterministic Board Clerk planner. Evaluates retirement candidates BEFORE cosmetic trims
 * so clocks are never accidentally reset. Never mutates protected or recently edited rows.
 */
export function evaluateBoardClerkPlan(input: {
  threads: ClerkThreadInput[];
  pages: ClerkPageInput[];
  policy: ClerkPolicyRecord;
  nowMs?: number;
}): ClerkEvaluationPlan {
  const nowMs = input.nowMs ?? Date.now();
  const nowIso = new Date(nowMs).toISOString();
  const policy = input.policy;

  const visibleThreads = input.threads.filter((t) => !t.archivedAt);
  const liveThreadIds = new Set(visibleThreads.map((t) => t.id));

  let standingRows = 0;
  let supersededRows = 0;
  let activeWorkingRows = 0;

  const skippedCooldownIds: string[] = [];
  const retirementCandidates: ClerkRetirementCandidate[] = [];
  const eligibleRetirementsNow: ClerkRetirementCandidate[] = [];
  const detailsToTrim: ClerkTrimPlan[] = [];
  const flagsToAdd: Array<{ threadId: string; title: string; flag: ClerkRowFlag }> = [];

  // 1. Classify visible rows & check retirement candidates FIRST (before any edits)
  for (const row of visibleThreads) {
    const protectedRow = isProtectedRow(row, policy.protectedPatterns);
    const hasVerifiedSuccessor =
      row.verdict === 'SUPERSEDED' &&
      Boolean(row.supersededByThreadId) &&
      liveThreadIds.has(row.supersededByThreadId as string);

    if (row.isStandingChannel || protectedRow) {
      standingRows += 1;
    } else if (hasVerifiedSuccessor) {
      supersededRows += 1;
    } else {
      activeWorkingRows += 1;
    }

    const inCooldown = isWithinEditCooldown(row, nowMs, policy.editCooldownMinutes);
    if (inCooldown && !protectedRow) {
      skippedCooldownIds.push(row.id);
    }

    const candidate = evaluateRetirementCandidate(row, liveThreadIds, policy, nowMs);
    if (candidate) {
      retirementCandidates.push(candidate);
      if (candidate.eligibleNow && eligibleRetirementsNow.length < policy.maxArchivesPerRun) {
        eligibleRetirementsNow.push(candidate);
      }
      if (candidate.blockedBy?.startsWith('Conflicting record')) {
        if (shouldEmitFlag(row.clerkFlags, 'CONFLICTING_STATE', nowIso)) {
          flagsToAdd.push({
            threadId: row.id,
            title: row.title,
            flag: {
              code: 'CONFLICTING_STATE',
              message: candidate.blockedBy,
              flaggedAt: nowIso,
              evidence: `status=${row.status}, verdict=${row.verdict}, awaiting=${row.awaitingActor}`,
            },
          });
        }
      }
    }
  }

  const eligibleRetireIds = new Set(eligibleRetirementsNow.map((c) => c.threadId));

  // 2. Check Details > maxDetailsChars (300) & Thread Flags (skip rows scheduled for retirement or in cooldown)
  let archiveOpsBudget = Math.max(0, policy.maxArchivesPerRun - eligibleRetirementsNow.length);

  for (const row of visibleThreads) {
    if (isProtectedRow(row, policy.protectedPatterns)) continue;
    if (eligibleRetireIds.has(row.id)) continue;

    const inCooldown = isWithinEditCooldown(row, nowMs, policy.editCooldownMinutes);

    // Details > 300 chars trim candidate
    const summaryText = (row.summary || '').trim();
    if (!inCooldown && summaryText.length > policy.maxDetailsChars && archiveOpsBudget > 0) {
      const trimmedSummary = buildCompactDetails(summaryText, policy.maxDetailsChars, {
        claimedBy: row.claimedBy,
        awaitingActor: row.awaitingActor,
        lastCommitSha: row.lastCommitSha,
      });
      detailsToTrim.push({
        threadId: row.id,
        title: row.title,
        ownerAgent: row.claimedBy || row.fromAgent,
        originalSummary: summaryText,
        trimmedSummary,
        beforeChars: summaryText.length,
        afterChars: trimmedSummary.length,
      });
      archiveOpsBudget -= 1;
    }

    // Open task over comment rotation limit (default 30 comments)
    if (
      row.status !== 'resolved' &&
      !row.isStandingChannel &&
      row.messageCount > policy.maxCommentsBeforeRotation &&
      !row.supersededByThreadId &&
      shouldEmitFlag(row.clerkFlags, 'NEEDS_SUCCESSOR_THREAD', nowIso)
    ) {
      flagsToAdd.push({
        threadId: row.id,
        title: row.title,
        flag: {
          code: 'NEEDS_SUCCESSOR_THREAD',
          message: `Open thread has ${row.messageCount} messages (>${policy.maxCommentsBeforeRotation}). Designate a successor thread.`,
          flaggedAt: nowIso,
          evidence: `messageCount=${row.messageCount}`,
        },
      });
    }

    // Unclear next actor on active open/blocked task
    const awaitingClean = row.awaitingActor.trim().toLowerCase();
    if (
      (row.status === 'open' || row.status === 'blocked') &&
      (!awaitingClean || awaitingClean === 'any' || awaitingClean === 'tbd' || awaitingClean === 'unknown') &&
      !row.claimedBy &&
      shouldEmitFlag(row.clerkFlags, 'UNCLEAR_NEXT_ACTOR', nowIso)
    ) {
      flagsToAdd.push({
        threadId: row.id,
        title: row.title,
        flag: {
          code: 'UNCLEAR_NEXT_ACTOR',
          message: 'Open/blocked task has no assigned next actor (Awaiting is unassigned).',
          flaggedAt: nowIso,
          evidence: `status=${row.status}, awaiting=${row.awaitingActor || 'empty'}`,
        },
      });
    }
  }

  // 3. Measure 5 heaviest owner pages (with Strict Verbatim-State breakdown), THE QUEUE, & duplicate "(1)" titles
  let queueStats: ClerkEvaluationPlan['queueStats'] = null;
  const analyzedPages = input.pages.map((p) => {
    const analysis = analyzePageCompactionStructure(p.title, p.markdown, {
      protectedPatterns: policy.protectedPatterns,
      ownerPageStateMaxChars: policy.ownerPageStateMaxChars,
      queueMaxChars: policy.queueMaxChars,
    });
    if (analysis.isQueuePage && !queueStats) {
      queueStats = {
        pageId: p.id,
        title: p.title,
        totalChars: p.markdown.length,
        stateAndListChars: analysis.stateChars,
        historyChars: analysis.historyChars,
        overQueueLimit: p.markdown.length > policy.queueMaxChars,
        needsOwnerCompact: analysis.budgetWarning === 'QUEUE_NEEDS_OWNER_COMPACT',
      };
    }
    const bodyLimit =
      analysis.mode === 'strict_queue' ? policy.queueMaxChars : policy.ownerPageBodyMaxChars;
    return {
      pageId: p.id,
      title: p.title,
      charCount: p.markdown.length,
      overBodyLimit: p.markdown.length > bodyLimit,
      pageMode: analysis.mode,
      stateChars: analysis.stateChars,
      historyChars: analysis.historyChars,
      budgetWarning: analysis.budgetWarning,
      budgetWarningDetail: analysis.budgetWarningDetail,
    } satisfies ClerkHeavyPageStat;
  });

  const heaviestPages: ClerkHeavyPageStat[] = analyzedPages
    .sort((a, b) => b.charCount - a.charCount)
    .slice(0, 5);

  const seenTitles = new Map<string, number>();
  const duplicateTitles: string[] = [];
  for (const p of input.pages) {
    const norm = p.title.trim().toLowerCase();
    seenTitles.set(norm, (seenTitles.get(norm) || 0) + 1);
    if (/\(\d+\)\s*$/.test(p.title.trim())) {
      duplicateTitles.push(p.title);
    }
  }
  for (const [title, count] of seenTitles.entries()) {
    if (count > 1 && !duplicateTitles.includes(title)) {
      duplicateTitles.push(`${title} (${count}x)`);
    }
  }

  return {
    visibleRowsBefore: visibleThreads.length,
    activeRowsBefore: activeWorkingRows,
    standingRows,
    supersededRows,
    overCapBy: Math.max(0, activeWorkingRows - policy.activeCap),
    skippedCooldownIds,
    retirementCandidates,
    eligibleRetirementsNow,
    detailsToTrim,
    flagsToAdd,
    heaviestPages,
    duplicateTitles,
    queueStats,
  };
}
