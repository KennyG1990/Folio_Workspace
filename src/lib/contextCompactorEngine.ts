export type CompactionTriggerReason =
  | 'finished_status'
  | 'char_limit'
  | 'completed_tasks'
  | 'stale_age'
  | 'codex_mcp'
  | 'strict_verbatim_state'
  | 'manual';

export type CompactionSourceKind = 'page' | 'completed_section' | 'handoff_thread';

export type CompactionPageMode =
  | 'protected_pattern'
  | 'strict_verbatim_state'
  | 'strict_queue'
  | 'regular_note';

export const DEFAULT_PROTECTED_TITLE_PATTERNS: string[] = [
  'CONTRACT - READ FIRST',
  'DEPLOY LOCK',
  'JOBS',
  'CLERK',
  'START HERE',
  'PAPER-LITE-1',
];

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
  protectedPatterns?: string[];
  ownerPageStateMaxChars?: number;
  ownerPageBodyMaxChars?: number;
  queueMaxChars?: number;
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
  protectedPatterns: DEFAULT_PROTECTED_TITLE_PATTERNS,
  ownerPageStateMaxChars: 1_500,
  ownerPageBodyMaxChars: 30_000,
  queueMaxChars: 6_000,
};

export interface PageStructureAnalysis {
  mode: CompactionPageMode;
  matchedProtectedPattern: string | null;
  hasStateSection: boolean;
  isQueuePage: boolean;
  stateBlockMarkdown: string;
  historyBelowMarkdown: string;
  stateChars: number;
  historyChars: number;
  totalChars: number;
  preservedChildLinks: string[];
  budgetWarning: null | 'OVER_STATE_BUDGET' | 'QUEUE_NEEDS_OWNER_COMPACT';
  budgetWarningDetail: string | null;
}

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
  pageMode: CompactionPageMode;
  matchedProtectedPattern: string | null;
  stateChars: number;
  historyChars: number;
  budgetWarning: null | 'OVER_STATE_BUDGET' | 'QUEUE_NEEDS_OWNER_COMPACT';
  budgetWarningDetail: string | null;
  triggerReason: CompactionTriggerReason | null;
  matchedTriggers: CompactionTriggerReason[];
  shouldShelveFromHotSearch: boolean;
  skippedReason:
    | null
    | 'immune_keep_full'
    | 'protected_pattern'
    | 'favorited_reference'
    | 'active_edit_cooldown'
    | 'already_archived'
    | 'already_compacted_within_budget'
    | 'owner_state_requires_manual_edit'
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

  const protectedPatterns = Array.isArray(base.protectedPatterns)
    ? Array.from(
        new Set(
          base.protectedPatterns
            .map((p) => String(p || '').trim())
            .filter((p) => p.length >= 2 && p.length <= 80)
        )
      )
    : DEFAULT_PROTECTED_TITLE_PATTERNS;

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
    protectedPatterns:
      protectedPatterns.length > 0 ? protectedPatterns : DEFAULT_PROTECTED_TITLE_PATTERNS,
    ownerPageStateMaxChars: clampInt(base.ownerPageStateMaxChars, 1_500, 300, 10_000),
    ownerPageBodyMaxChars: clampInt(base.ownerPageBodyMaxChars, 30_000, 5_000, 200_000),
    queueMaxChars: clampInt(base.queueMaxChars, 6_000, 1_000, 50_000),
  };
}

const CHECKED_TODO_LINE_RE = /^\s*[-*]\s+\[[xX]\]\s+(.+)$/;
const OPEN_TODO_LINE_RE = /^\s*[-*]\s+\[\s\]\s+(.+)$/;
const ARCHIVE_HEADER_MARKER = 'Verbatim Archive:';
const STATE_HEADING_RE = /^\s*(#{1,3})\s+(?:current\s+)?state\b/i;
const STATE_INLINE_RE = /^\s*\*{0,2}state\*{0,2}\s*:/i;
const QUEUE_TITLE_RE = /^\s*(?:the\s+)?queue\b/i;
const HISTORY_BOUNDARY_HEADING_RE =
  /^\s*#{1,3}\s+(?:history|historical\b|previous\s+checkpoints?|past\s+checkpoints?|old\s+checkpoints?|checkpoints?\s+log|work\s+log|session\s+log|activity\s+log|archive|archived\b|changelog|detailed\s+log|deep\s+log|notes?\s+archive)\b/i;

export function matchesProtectedTitlePattern(
  title: string,
  protectedPatterns: string[] = DEFAULT_PROTECTED_TITLE_PATTERNS
): string | null {
  const upper = title.trim().toUpperCase();
  if (!upper) return null;
  for (const pattern of protectedPatterns) {
    const clean = pattern.trim();
    if (!clean) continue;
    if (upper.includes(clean.toUpperCase())) {
      return clean;
    }
  }
  return null;
}

function extractWikiAndPageLinks(markdown: string): string[] {
  const found = new Set<string>();
  const wikiRe = /\[\[([^\[\]\n]{1,120})\]\]/g;
  let m: RegExpExecArray | null;
  while ((m = wikiRe.exec(markdown)) !== null) {
    found.add(`[[${m[1].trim()}]]`);
  }
  const mdLinkRe = /\[([^\[\]\n]{1,80})\]\(((?:folio:\/\/|\/page\/|page_)[^)\s]{1,160})\)/g;
  while ((m = mdLinkRe.exec(markdown)) !== null) {
    found.add(`[${m[1].trim()}](${m[2].trim()})`);
  }
  return Array.from(found);
}

/**
 * Deterministically inspects a page to decide whether it is a Protected Pattern,
 * a Strict Verbatim-State owner page (contains a top ## STATE block), THE QUEUE,
 * or a regular note eligible for AI/heuristic digesting.
 */
export function analyzePageCompactionStructure(
  title: string,
  markdown: string,
  options?: {
    protectedPatterns?: string[];
    ownerPageStateMaxChars?: number;
    queueMaxChars?: number;
  }
): PageStructureAnalysis {
  const protectedPatterns = options?.protectedPatterns ?? DEFAULT_PROTECTED_TITLE_PATTERNS;
  const ownerPageStateMaxChars = options?.ownerPageStateMaxChars ?? 1_500;
  const queueMaxChars = options?.queueMaxChars ?? 6_000;
  const totalChars = markdown.length;

  const matchedPattern = matchesProtectedTitlePattern(title, protectedPatterns);
  if (matchedPattern) {
    return {
      mode: 'protected_pattern',
      matchedProtectedPattern: matchedPattern,
      hasStateSection: false,
      isQueuePage: false,
      stateBlockMarkdown: markdown,
      historyBelowMarkdown: '',
      stateChars: totalChars,
      historyChars: 0,
      totalChars,
      preservedChildLinks: [],
      budgetWarning: null,
      budgetWarningDetail: null,
    };
  }

  const lines = markdown.split('\n');
  const isQueuePage = QUEUE_TITLE_RE.test(title.trim());

  // 1. THE QUEUE: preserve top STATE + current ranked list verbatim; archive historical checkpoints below
  if (isQueuePage) {
    let splitIdx = lines.length;
    let inFence = false;
    for (let i = 0; i < lines.length; i += 1) {
      const trimmed = lines[i].trim();
      if (trimmed.startsWith('```')) {
        inFence = !inFence;
        continue;
      }
      if (inFence) continue;
      if (i > 0 && (HISTORY_BOUNDARY_HEADING_RE.test(trimmed) || /^---+$/.test(trimmed))) {
        splitIdx = i;
        break;
      }
    }

    const stateBlockMarkdown = lines.slice(0, splitIdx).join('\n').trimEnd();
    const historyBelowMarkdown = lines
      .slice(splitIdx)
      .join('\n')
      .split('\n')
      .filter((l) => !l.includes(ARCHIVE_HEADER_MARKER))
      .join('\n')
      .trim();

    const stateLinks = new Set(extractWikiAndPageLinks(stateBlockMarkdown));
    const preservedChildLinks = extractWikiAndPageLinks(historyBelowMarkdown).filter(
      (link) => !stateLinks.has(link)
    );

    const overQueue = stateBlockMarkdown.length > queueMaxChars;
    return {
      mode: 'strict_queue',
      matchedProtectedPattern: null,
      hasStateSection: true,
      isQueuePage: true,
      stateBlockMarkdown,
      historyBelowMarkdown,
      stateChars: stateBlockMarkdown.length,
      historyChars: historyBelowMarkdown.length,
      totalChars,
      preservedChildLinks,
      budgetWarning: overQueue ? 'QUEUE_NEEDS_OWNER_COMPACT' : null,
      budgetWarningDetail: overQueue
        ? `THE QUEUE active STATE + ranked list alone is ${stateBlockMarkdown.length.toLocaleString('en-US')} chars (limit ${queueMaxChars.toLocaleString('en-US')}). Owner-authored compact list required.`
        : null,
    };
  }

  // 2. Owner Page with explicit STATE header near the top (first 40 non-empty lines)
  let stateStartIdx = -1;
  let stateHeadingLevel = 0;
  let inFence = false;
  for (let i = 0; i < Math.min(lines.length, 45); i += 1) {
    const line = lines[i];
    const trimmed = line.trim();
    if (trimmed.startsWith('```')) {
      inFence = !inFence;
      continue;
    }
    if (inFence) continue;
    const hMatch = line.match(STATE_HEADING_RE);
    if (hMatch) {
      stateStartIdx = i;
      stateHeadingLevel = hMatch[1].length;
      break;
    }
    if (STATE_INLINE_RE.test(line)) {
      stateStartIdx = i;
      stateHeadingLevel = 2;
      break;
    }
  }

  if (stateStartIdx !== -1) {
    let splitIdx = lines.length;
    inFence = false;
    for (let i = stateStartIdx + 1; i < lines.length; i += 1) {
      const line = lines[i];
      const trimmed = line.trim();
      if (trimmed.startsWith('```')) {
        inFence = !inFence;
        continue;
      }
      if (inFence) continue;

      if (/^---+$/.test(trimmed) || HISTORY_BOUNDARY_HEADING_RE.test(trimmed)) {
        splitIdx = i;
        break;
      }

      const nextHeading = line.match(/^\s*(#{1,3})\s+\S/);
      if (nextHeading && nextHeading[1].length <= stateHeadingLevel) {
        splitIdx = i;
        break;
      }
    }

    const stateBlockMarkdown = lines.slice(0, splitIdx).join('\n').trimEnd();
    const historyRaw = lines.slice(splitIdx).join('\n');
    const historyBelowMarkdown = historyRaw
      .split('\n')
      .filter((l) => !l.includes(ARCHIVE_HEADER_MARKER) && !l.includes('**Preserved Child Links:**'))
      .join('\n')
      .trim();

    const stateLinks = new Set(extractWikiAndPageLinks(stateBlockMarkdown));
    const preservedChildLinks = extractWikiAndPageLinks(historyBelowMarkdown).filter(
      (link) => !stateLinks.has(link)
    );

    const overState = stateBlockMarkdown.length > ownerPageStateMaxChars;
    return {
      mode: 'strict_verbatim_state',
      matchedProtectedPattern: null,
      hasStateSection: true,
      isQueuePage: false,
      stateBlockMarkdown,
      historyBelowMarkdown,
      stateChars: stateBlockMarkdown.length,
      historyChars: historyBelowMarkdown.length,
      totalChars,
      preservedChildLinks,
      budgetWarning: overState ? 'OVER_STATE_BUDGET' : null,
      budgetWarningDetail: overState
        ? `Owner STATE block alone is ${stateBlockMarkdown.length.toLocaleString('en-US')} chars (limit ${ownerPageStateMaxChars.toLocaleString('en-US')}). Kept word-for-word without AI rewriting; owner should trim STATE manually.`
        : null,
    };
  }

  // 3. Regular Note (no STATE section, not protected)
  return {
    mode: 'regular_note',
    matchedProtectedPattern: null,
    hasStateSection: false,
    isQueuePage: false,
    stateBlockMarkdown: '',
    historyBelowMarkdown: markdown,
    stateChars: 0,
    historyChars: totalChars,
    totalChars,
    preservedChildLinks: [],
    budgetWarning: null,
    budgetWarningDetail: null,
  };
}

/**
 * Compiles a Strict Verbatim-State page trim: keeps the owner's STATE (or THE QUEUE ranked list)
 * 100% character-for-character verbatim, strips only the historical body below it into Cold Archive,
 * stamps one archive link callout, and preserves any child page links found below. Zero LLM rewriting.
 */
export function compileStrictVerbatimStateTrim(
  title: string,
  verbatimMarkdown: string,
  options: {
    archiveId: string;
    linkedSuccessorId?: string | null;
    linkedSuccessorTitle?: string | null;
    isShelvedFromSearch?: boolean;
    protectedPatterns?: string[];
    ownerPageStateMaxChars?: number;
    queueMaxChars?: number;
  }
): { trimmedMarkdown: string; analysis: PageStructureAnalysis } {
  const analysis = analyzePageCompactionStructure(title, verbatimMarkdown, {
    protectedPatterns: options.protectedPatterns,
    ownerPageStateMaxChars: options.ownerPageStateMaxChars,
    queueMaxChars: options.queueMaxChars,
  });

  const successorSuffix = options.linkedSuccessorId
    ? ` · Continued in: ${
        options.linkedSuccessorTitle ? `[[${options.linkedSuccessorTitle}]] ` : ''
      }(\`${options.linkedSuccessorId}\`)`
    : '';

  const modeLabel = analysis.isQueuePage ? 'Strict Queue' : 'Strict Owner-State';
  const keptBase = analysis.stateBlockMarkdown.trimEnd();
  const childLinksLine =
    analysis.preservedChildLinks.length > 0
      ? `\n\n> **Preserved Child Links:** ${analysis.preservedChildLinks.slice(0, 20).join(' · ')}`
      : '';

  const approxFinalLen = keptBase.length + childLinksLine.length + 160;
  const pctSaved =
    verbatimMarkdown.length > 0
      ? Math.max(
          0,
          Math.min(
            99,
            Math.round(((verbatimMarkdown.length - approxFinalLen) / verbatimMarkdown.length) * 100)
          )
        )
      : 0;

  const archiveCallout = `> **Verbatim History Archived (${modeLabel})** · Boiled down from ${verbatimMarkdown.length.toLocaleString('en-US')} chars (-${pctSaved}%) · ${ARCHIVE_HEADER_MARKER} \`${options.archiveId}\` · Owner ${analysis.isQueuePage ? 'ranked list' : 'STATE'} kept word-for-word${successorSuffix}`;

  const trimmedMarkdown = `${keptBase}\n\n${archiveCallout}${childLinksLine}`.trim();
  return { trimmedMarkdown, analysis };
}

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

  const structure = analyzePageCompactionStructure(doc.title, doc.markdown, {
    protectedPatterns: policy.protectedPatterns,
    ownerPageStateMaxChars: policy.ownerPageStateMaxChars,
    queueMaxChars: policy.queueMaxChars,
  });

  const buildResult = (
    qualifies: boolean,
    triggerReason: CompactionTriggerReason | null,
    matchedTriggers: CompactionTriggerReason[],
    shouldShelveFromHotSearch: boolean,
    skippedReason: CompactionCandidateEvaluation['skippedReason']
  ): CompactionCandidateEvaluation => {
    const estDigest =
      structure.mode === 'strict_verbatim_state' || structure.mode === 'strict_queue'
        ? Math.min(originalChars, structure.stateChars + 180)
        : triggerReason === 'completed_tasks' && originalChars <= policy.maxPageChars
          ? Math.max(120, originalChars - completedChars + 96)
          : Math.min(originalChars, policy.targetDigestChars);
    return {
      pageId: doc.id,
      title: doc.title,
      qualifies,
      pageMode: structure.mode,
      matchedProtectedPattern: structure.matchedProtectedPattern,
      stateChars: structure.stateChars,
      historyChars: structure.historyChars,
      budgetWarning: structure.budgetWarning,
      budgetWarningDetail: structure.budgetWarningDetail,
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

  // Protected title patterns (CONTRACT - READ FIRST, DEPLOY LOCK, CLERK, etc.) are always protected
  if (structure.mode === 'protected_pattern') {
    return buildResult(false, null, [], false, 'protected_pattern');
  }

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

  // Strict Verbatim-State & THE QUEUE pages: never AI-paraphrase, only archive history below STATE/Queue
  if (structure.mode === 'strict_verbatim_state' || structure.mode === 'strict_queue') {
    const bodyLimit =
      structure.mode === 'strict_queue'
        ? (policy.queueMaxChars ?? 6_000)
        : (policy.ownerPageBodyMaxChars ?? 30_000);

    const hasTrimableHistory = structure.historyChars >= 200;
    const matched: CompactionTriggerReason[] = [];

    if (originalChars > bodyLimit && hasTrimableHistory) {
      matched.push('strict_verbatim_state');
    }
    if (
      policy.autoArchiveFinished &&
      !doc.isColdArchived &&
      matchesFinishedSignal(doc.title, doc.markdown, doc.tags ?? [], policy.finishedKeywords)
    ) {
      matched.push('finished_status');
    }
    if (options?.forceManual && hasTrimableHistory && matched.length === 0) {
      matched.push('strict_verbatim_state');
    }

    if (matched.length === 0) {
      if (structure.budgetWarning && !hasTrimableHistory) {
        return buildResult(false, null, [], false, 'owner_state_requires_manual_edit');
      }
      if (alreadyHasDigestHeader && originalChars <= bodyLimit) {
        return buildResult(false, null, [], false, 'already_compacted_within_budget');
      }
      return buildResult(false, null, [], false, 'within_thresholds');
    }

    const primary = matched.includes('finished_status') ? 'finished_status' : 'strict_verbatim_state';
    const shouldShelve = matched.includes('finished_status');
    return buildResult(true, primary, matched, shouldShelve, null);
  }

  // Regular Note evaluation (AI digest / deterministic fallback)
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
