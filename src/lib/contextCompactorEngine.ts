export type CompactionTriggerReason =
  | 'finished_status'
  | 'char_limit'
  | 'completed_tasks'
  | 'stale_age'
  | 'codex_mcp'
  | 'manual';

export type CompactionSourceKind = 'page' | 'completed_section' | 'handoff_thread';

export interface CompactionPolicy {
  autoEnabled: boolean;
  maxPageChars: number;
  targetDigestChars: number;
  staleDays: number;
  editCooldownMinutes: number;
  autoArchiveFinished: boolean;
  sweepCompletedTodos: boolean;
  sweepIntervalMinutes: number;
  protectedPageIds: string[];
  finishedKeywords: string[];
}

export const DEFAULT_COMPACTION_POLICY: CompactionPolicy = {
  autoEnabled: true,
  maxPageChars: 15_000,
  targetDigestChars: 1_000,
  staleDays: 14,
  editCooldownMinutes: 30,
  autoArchiveFinished: true,
  sweepCompletedTodos: true,
  sweepIntervalMinutes: 60,
  protectedPageIds: [],
  finishedKeywords: ['finished', 'done', 'shipped', 'completed'],
};

export interface EvaluableAgentDoc {
  id: string;
  title: string;
  icon?: string;
  markdown: string;
  tags?: string[];
  updatedAtMs: number;
  lastCompactedAtMs?: number | null;
  isColdArchived?: boolean;
  compactionImmune?: boolean;
  isFavorite?: boolean;
}

export interface CompactionCandidateEvaluation {
  pageId: string;
  title: string;
  qualifies: boolean;
  triggerReason: CompactionTriggerReason | null;
  matchedTriggers: CompactionTriggerReason[];
  shouldShelveFromHotSearch: boolean;
  skippedReason:
    | null
    | 'immune_keep_full'
    | 'favorited_reference'
    | 'active_edit_cooldown'
    | 'already_archived'
    | 'already_compacted_within_budget'
    | 'within_thresholds';
  originalChars: number;
  estimatedDigestChars: number;
  estimatedSavedChars: number;
  completedTodoCount: number;
  openTodoCount: number;
  ageDays: number;
}

export interface StampDigestOptions {
  archiveId: string;
  originalChars: number;
  triggerReason: CompactionTriggerReason;
  bodySummary: string;
  targetDigestChars?: number;
  linkedSuccessorId?: string | null;
  linkedSuccessorTitle?: string | null;
  isShelvedFromSearch?: boolean;
}

export interface SweptCompletedTodosResult {
  sweptCount: number;
  openCount: number;
  verbatimCompletedMarkdown: string;
  updatedPageMarkdown: string;
  originalChars: number;
  updatedChars: number;
}

export function normalizeCompactionPolicy(
  raw?: Partial<CompactionPolicy> | null
): CompactionPolicy {
  const base = raw ?? {};
  const clampInt = (val: unknown, fallback: number, min: number, max: number): number => {
    const n = typeof val === 'number' ? val : Number(val);
    if (!Number.isFinite(n)) return fallback;
    return Math.max(min, Math.min(max, Math.round(n)));
  };

  const keywords = Array.isArray(base.finishedKeywords)
    ? base.finishedKeywords
        .map((k) => String(k || '').trim().toLowerCase())
        .filter((k) => k.length >= 2 && k.length <= 40)
    : DEFAULT_COMPACTION_POLICY.finishedKeywords;

  const protectedIds = Array.isArray(base.protectedPageIds)
    ? Array.from(
        new Set(
          base.protectedPageIds
            .map((id) => String(id || '').trim())
            .filter((id) => id.length > 0 && id.length <= 128)
        )
      )
    : [];

  return {
    autoEnabled:
      typeof base.autoEnabled === 'boolean' ? base.autoEnabled : DEFAULT_COMPACTION_POLICY.autoEnabled,
    maxPageChars: clampInt(base.maxPageChars, DEFAULT_COMPACTION_POLICY.maxPageChars, 1_500, 250_000),
    targetDigestChars: clampInt(
      base.targetDigestChars,
      DEFAULT_COMPACTION_POLICY.targetDigestChars,
      400,
      4_000
    ),
    staleDays: clampInt(base.staleDays, DEFAULT_COMPACTION_POLICY.staleDays, 1, 365),
    editCooldownMinutes: clampInt(
      base.editCooldownMinutes,
      DEFAULT_COMPACTION_POLICY.editCooldownMinutes,
      0,
      1_440
    ),
    autoArchiveFinished:
      typeof base.autoArchiveFinished === 'boolean'
        ? base.autoArchiveFinished
        : DEFAULT_COMPACTION_POLICY.autoArchiveFinished,
    sweepCompletedTodos:
      typeof base.sweepCompletedTodos === 'boolean'
        ? base.sweepCompletedTodos
        : DEFAULT_COMPACTION_POLICY.sweepCompletedTodos,
    sweepIntervalMinutes: clampInt(
      base.sweepIntervalMinutes,
      DEFAULT_COMPACTION_POLICY.sweepIntervalMinutes,
      5,
      1_440
    ),
    protectedPageIds: protectedIds,
    finishedKeywords: keywords.length > 0 ? keywords : DEFAULT_COMPACTION_POLICY.finishedKeywords,
  };
}

const CHECKED_TODO_LINE_RE = /^\s*[-*]\s+\[[xX]\]\s+(.+)$/;
const OPEN_TODO_LINE_RE = /^\s*[-*]\s+\[\s\]\s+(.+)$/;
const ARCHIVE_HEADER_MARKER = 'Verbatim Archive:';

export function countMarkdownTodos(markdown: string): {
  completedCount: number;
  completedChars: number;
  openCount: number;
} {
  let completedCount = 0;
  let completedChars = 0;
  let openCount = 0;
  for (const line of markdown.split('\n')) {
    if (CHECKED_TODO_LINE_RE.test(line)) {
      completedCount += 1;
      completedChars += line.length + 1;
    } else if (OPEN_TODO_LINE_RE.test(line)) {
      openCount += 1;
    }
  }
  return { completedCount, completedChars, openCount };
}

export function matchesFinishedSignal(
  title: string,
  markdown: string,
  tags: string[] = [],
  finishedKeywords: string[] = DEFAULT_COMPACTION_POLICY.finishedKeywords
): boolean {
  const normalizedTitle = title.trim().toLowerCase();
  const normalizedTags = tags.map((t) => t.trim().toLowerCase());
  const headLines = markdown
    .split('\n')
    .slice(0, 12)
    .join('\n')
    .toLowerCase();

  for (const kw of finishedKeywords) {
    const escaped = kw.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    if (normalizedTags.includes(kw)) return true;

    // Match explicit title markers like "[Finished]", "(Done)", "Spec - Shipped", "Finished: ...", or exact word
    const titleWordRe = new RegExp(
      `(?:^|[\\s\\[\\(\\-—:·/])(${escaped})(?:$|[\\s\\]\\)\\-—:·/!])`,
      'i'
    );
    if (titleWordRe.test(normalizedTitle)) return true;

    // Match explicit top-of-page status declarations like "Status: Finished" or "**State**: Shipped"
    const statusLineRe = new RegExp(
      `^\\s*(?:[-*>]\\s*)?\\**(?:status|state|stage|phase|outcome)\\**\\s*[:=]\\s*\\**${escaped}\\b`,
      'im'
    );
    if (statusLineRe.test(headLines)) return true;
  }

  return false;
}

export function evaluatePageCompactionCandidate(
  doc: EvaluableAgentDoc,
  rawPolicy?: Partial<CompactionPolicy> | null,
  nowMs: number = Date.now(),
  options?: { ignoreCooldown?: boolean; forceManual?: boolean }
): CompactionCandidateEvaluation {
  const policy = normalizeCompactionPolicy(rawPolicy);
  const originalChars = doc.markdown.length;
  const { completedCount, completedChars, openCount } = countMarkdownTodos(doc.markdown);
  const ageMs = Math.max(0, nowMs - (Number.isFinite(doc.updatedAtMs) ? doc.updatedAtMs : nowMs));
  const ageDays = Math.floor(ageMs / 86_400_000);
  const targetChars = Math.min(originalChars, policy.targetDigestChars);

  const buildResult = (
    qualifies: boolean,
    triggerReason: CompactionTriggerReason | null,
    matchedTriggers: CompactionTriggerReason[],
    shouldShelveFromHotSearch: boolean,
    skippedReason: CompactionCandidateEvaluation['skippedReason']
  ): CompactionCandidateEvaluation => {
    const estDigest =
      triggerReason === 'completed_tasks' && originalChars <= policy.maxPageChars
        ? Math.max(120, originalChars - completedChars + 96)
        : Math.min(originalChars, policy.targetDigestChars);
    return {
      pageId: doc.id,
      title: doc.title,
      qualifies,
      triggerReason,
      matchedTriggers,
      shouldShelveFromHotSearch,
      skippedReason,
      originalChars,
      estimatedDigestChars: qualifies ? estDigest : targetChars,
      estimatedSavedChars: qualifies ? Math.max(0, originalChars - estDigest) : 0,
      completedTodoCount: completedCount,
      openTodoCount: openCount,
      ageDays,
    };
  };

  if (!options?.forceManual) {
    if (doc.compactionImmune || policy.protectedPageIds.includes(doc.id)) {
      return buildResult(false, null, [], false, 'immune_keep_full');
    }
    if (doc.isFavorite) {
      return buildResult(false, null, [], false, 'favorited_reference');
    }
    if (doc.isColdArchived && doc.markdown.includes(ARCHIVE_HEADER_MARKER)) {
      return buildResult(false, null, [], true, 'already_archived');
    }
    if (
      !options?.ignoreCooldown &&
      policy.editCooldownMinutes > 0 &&
      ageMs < policy.editCooldownMinutes * 60_000
    ) {
      return buildResult(false, null, [], false, 'active_edit_cooldown');
    }
  }

  const alreadyHasDigestHeader = doc.markdown.includes(ARCHIVE_HEADER_MARKER);
  const matched: CompactionTriggerReason[] = [];

  if (
    policy.autoArchiveFinished &&
    !doc.isColdArchived &&
    matchesFinishedSignal(doc.title, doc.markdown, doc.tags ?? [], policy.finishedKeywords)
  ) {
    matched.push('finished_status');
  }

  if (originalChars > policy.maxPageChars) {
    matched.push('char_limit');
  }

  if (
    policy.sweepCompletedTodos &&
    completedCount >= 3 &&
    completedChars >= 240
  ) {
    matched.push('completed_tasks');
  }

  if (!doc.isColdArchived && ageMs >= policy.staleDays * 86_400_000) {
    matched.push('stale_age');
  }

  if (options?.forceManual && matched.length === 0) {
    matched.push('manual');
  }

  if (matched.length === 0) {
    if (alreadyHasDigestHeader && originalChars <= policy.maxPageChars) {
      return buildResult(false, null, [], false, 'already_compacted_within_budget');
    }
    return buildResult(false, null, [], false, 'within_thresholds');
  }

  // Primary trigger precedence: finished_status > char_limit > stale_age > completed_tasks > manual
  const primary =
    matched.find((m) => m === 'finished_status') ??
    matched.find((m) => m === 'char_limit') ??
    matched.find((m) => m === 'stale_age') ??
    matched[0];

  const shouldShelve =
    matched.includes('finished_status') || matched.includes('stale_age');

  return buildResult(true, primary, matched, shouldShelve, null);
}

function truncateCleanly(text: string, maxChars: number): string {
  const trimmed = text.trim();
  if (trimmed.length <= maxChars) return trimmed;
  const slice = trimmed.slice(0, Math.max(40, maxChars - 1));
  const lastBreak = Math.max(slice.lastIndexOf('\n'), slice.lastIndexOf('. '), slice.lastIndexOf(' '));
  const cut = lastBreak > maxChars * 0.55 ? slice.slice(0, lastBreak).trim() : slice.trim();
  return `${cut}…`;
}

export function stampCompactedDigestWithArchiveLink(opts: StampDigestOptions): string {
  const targetTotal = Math.max(400, Math.min(4_000, opts.targetDigestChars ?? 1_000));
  const estimatedDigest = Math.min(opts.originalChars, targetTotal);
  const pctSaved =
    opts.originalChars > 0
      ? Math.max(
          0,
          Math.min(99, Math.round(((opts.originalChars - estimatedDigest) / opts.originalChars) * 100))
        )
      : 0;

  const statusTag = opts.isShelvedFromSearch ? 'Cold-Shelved' : 'Active Digest';
  const successorSuffix = opts.linkedSuccessorId
    ? ` · Continued in: ${
        opts.linkedSuccessorTitle ? `[[${opts.linkedSuccessorTitle}]] ` : ''
      }(\`${opts.linkedSuccessorId}\`)`
    : '';

  const headerLine = `> **Archived Context (${statusTag})** · Boiled down from ${opts.originalChars.toLocaleString('en-US')} chars (-${pctSaved}%) · ${ARCHIVE_HEADER_MARKER} \`${opts.archiveId}\`${successorSuffix}`;

  // Strip any duplicate archive header if caller already included one
  const cleanedBody = opts.bodySummary
    .split('\n')
    .filter((line) => !line.includes(ARCHIVE_HEADER_MARKER))
    .join('\n')
    .trim();

  const availableBodyBudget = Math.max(220, targetTotal - headerLine.length - 4);
  const boundedBody = truncateCleanly(cleanedBody, availableBodyBudget);

  return `${headerLine}\n\n${boundedBody}`.trim();
}

export function compileDeterministicDigest(
  title: string,
  verbatimMarkdown: string,
  options: {
    archiveId: string;
    triggerReason: CompactionTriggerReason;
    targetDigestChars?: number;
    linkedSuccessorId?: string | null;
    linkedSuccessorTitle?: string | null;
    isShelvedFromSearch?: boolean;
  }
): string {
  const targetChars = Math.max(400, Math.min(4_000, options.targetDigestChars ?? 1_000));
  const lines = verbatimMarkdown.split('\n');

  const headings: string[] = [];
  const decisionsAndCallouts: string[] = [];
  const openTodos: string[] = [];
  const proseLeadParagraphs: string[] = [];
  let completedTodoCount = 0;

  let inCodeFence = false;
  for (const rawLine of lines) {
    const trimmed = rawLine.trim();
    if (trimmed.startsWith('```')) {
      inCodeFence = !inCodeFence;
      continue;
    }
    if (inCodeFence || !trimmed || trimmed.includes(ARCHIVE_HEADER_MARKER)) {
      continue;
    }

    if (CHECKED_TODO_LINE_RE.test(trimmed)) {
      completedTodoCount += 1;
      continue;
    }

    const openMatch = trimmed.match(OPEN_TODO_LINE_RE);
    if (openMatch) {
      if (openTodos.length < 6) {
        openTodos.push(`- [ ] ${truncateCleanly(openMatch[1], 95)}`);
      }
      continue;
    }

    const headingMatch = trimmed.match(/^(#{1,3})\s+(.+)$/);
    if (headingMatch) {
      const hText = headingMatch[2].trim();
      if (
        hText &&
        hText.toLowerCase() !== title.trim().toLowerCase() &&
        headings.length < 6
      ) {
        headings.push(truncateCleanly(hText, 64));
      }
      continue;
    }

    if (
      trimmed.startsWith('>') ||
      /\b(decision|decided|approved|constraint|outcome|verdict|blocker|next step|must|invariant)\b/i.test(
        trimmed
      )
    ) {
      const cleanBullet = trimmed.replace(/^[>*\-]\s*/, '').trim();
      if (cleanBullet.length >= 12 && decisionsAndCallouts.length < 5) {
        decisionsAndCallouts.push(`- ${truncateCleanly(cleanBullet, 110)}`);
      }
      continue;
    }

    if (
      !trimmed.startsWith('|') &&
      !trimmed.startsWith('---') &&
      proseLeadParagraphs.length < 2 &&
      trimmed.length >= 24
    ) {
      proseLeadParagraphs.push(truncateCleanly(trimmed.replace(/^[-*]\s+/, ''), 180));
    }
  }

  const sections: string[] = [];

  if (proseLeadParagraphs.length > 0) {
    sections.push(`### Summary\n${proseLeadParagraphs.join(' ')}`);
  } else {
    sections.push(`### Summary\nDistilled snapshot of **${title}** (${verbatimMarkdown.length.toLocaleString('en-US')} chars archived verbatim).`);
  }

  if (decisionsAndCallouts.length > 0) {
    sections.push(`### Key Decisions & Constraints\n${decisionsAndCallouts.slice(0, 4).join('\n')}`);
  }

  if (openTodos.length > 0) {
    sections.push(`### Open Action Items\n${openTodos.slice(0, 5).join('\n')}`);
  }

  if (headings.length > 0) {
    sections.push(
      `### Archived Sections (${completedTodoCount > 0 ? `${completedTodoCount} completed tasks · ` : ''}full text in \`${options.archiveId}\`)\n${headings.join(' · ')}`
    );
  } else if (completedTodoCount > 0) {
    sections.push(`### Archived Tasks\n${completedTodoCount} completed task(s) stored in \`${options.archiveId}\`.`);
  }

  const bodySummary = sections.join('\n\n');

  return stampCompactedDigestWithArchiveLink({
    archiveId: options.archiveId,
    originalChars: verbatimMarkdown.length,
    triggerReason: options.triggerReason,
    bodySummary,
    targetDigestChars: targetChars,
    linkedSuccessorId: options.linkedSuccessorId,
    linkedSuccessorTitle: options.linkedSuccessorTitle,
    isShelvedFromSearch: options.isShelvedFromSearch,
  });
}

export function sweepCompletedTodoLines(
  markdown: string,
  archiveId: string
): SweptCompletedTodosResult {
  const lines = markdown.split('\n');
  const keptLines: string[] = [];
  const sweptLines: string[] = [];
  let openCount = 0;
  let insertionIdx = -1;

  for (const line of lines) {
    if (CHECKED_TODO_LINE_RE.test(line)) {
      if (insertionIdx === -1) {
        insertionIdx = keptLines.length;
      }
      sweptLines.push(line.trim());
    } else {
      if (OPEN_TODO_LINE_RE.test(line)) {
        openCount += 1;
      }
      keptLines.push(line);
    }
  }

  if (sweptLines.length === 0) {
    return {
      sweptCount: 0,
      openCount,
      verbatimCompletedMarkdown: '',
      updatedPageMarkdown: markdown,
      originalChars: markdown.length,
      updatedChars: markdown.length,
    };
  }

  const rollupCallout = `> **Completed Tasks Archived** · ${sweptLines.length} checked item(s) moved to Cold Archive · ${ARCHIVE_HEADER_MARKER} \`${archiveId}\``;
  const nextLines = [...keptLines];
  nextLines.splice(Math.max(0, insertionIdx), 0, rollupCallout);

  const updatedPageMarkdown = nextLines.join('\n').replace(/\n{3,}/g, '\n\n').trim();
  const verbatimCompletedMarkdown = `## Swept Completed Tasks (${sweptLines.length})\n\n${sweptLines.join('\n')}`;

  return {
    sweptCount: sweptLines.length,
    openCount,
    verbatimCompletedMarkdown,
    updatedPageMarkdown,
    originalChars: markdown.length,
    updatedChars: updatedPageMarkdown.length,
  };
}

export function buildSuccessorContinuationHeader(params: {
  archiveId: string;
  predecessorId: string;
  predecessorTitle: string;
  originalChars: number;
  digestSnippet: string;
}): string {
  const cleanSnippet = truncateCleanly(
    params.digestSnippet
      .split('\n')
      .filter((l) => !l.includes(ARCHIVE_HEADER_MARKER) && !l.startsWith('### '))
      .join(' ')
      .replace(/\s+/g, ' ')
      .trim(),
    280
  );
  return [
    `> **Continued from Archived Session** · [[${params.predecessorTitle}]] (\`${params.predecessorId}\`, ${params.originalChars.toLocaleString('en-US')} chars) · ${ARCHIVE_HEADER_MARKER} \`${params.archiveId}\``,
    cleanSnippet ? `> ${cleanSnippet}` : '',
  ]
    .filter(Boolean)
    .join('\n');
}

export function mergeRestoredVerbatimWithInterimEdits(params: {
  verbatimMarkdown: string;
  digestMarkdownAtCompaction: string;
  currentLiveMarkdown: string;
}): { mergedMarkdown: string; preservedInterimBlockCount: number } {
  const currentTrimmed = params.currentLiveMarkdown.trim();
  const digestTrimmed = params.digestMarkdownAtCompaction.trim();

  if (!currentTrimmed || currentTrimmed === digestTrimmed) {
    return {
      mergedMarkdown: params.verbatimMarkdown,
      preservedInterimBlockCount: 0,
    };
  }

  // Normalize line-by-line to detect genuinely new paragraphs/tasks added AFTER compaction
  const baselineLines = new Set(
    digestTrimmed
      .split('\n')
      .map((l) => l.trim())
      .filter((l) => l.length > 0)
  );

  const interimLines: string[] = [];
  for (const rawLine of currentTrimmed.split('\n')) {
    const trimmed = rawLine.trim();
    if (!trimmed) continue;
    if (trimmed.includes(ARCHIVE_HEADER_MARKER)) continue;
    if (baselineLines.has(trimmed)) continue;
    interimLines.push(rawLine);
  }

  if (interimLines.length === 0) {
    return {
      mergedMarkdown: params.verbatimMarkdown,
      preservedInterimBlockCount: 0,
    };
  }

  const mergedMarkdown = [
    '## Recent Additions (Preserved Across Restore)',
    '',
    interimLines.join('\n').trim(),
    '',
    '---',
    '',
    params.verbatimMarkdown,
  ].join('\n');

  return {
    mergedMarkdown,
    preservedInterimBlockCount: interimLines.length,
  };
}
