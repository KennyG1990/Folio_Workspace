import crypto from 'node:crypto';
import { analyzePageCompactionStructure } from './contextCompactorEngine';

/**
 * Pure Deterministic Forced-Awareness Mission Control, Anti-500KB Local Monolith
 * Drift Firewall & Recursive Human-Free R&D Workflow Engine ($0.00 LLM Tokens).
 *
 * Synthesizes two battle-tested multi-agent operating patterns directly into Folio:
 * 1. The `x4_AiLive` Single-Board Forced Awareness Architecture:
 *    - Pinned Contract & Bounded Behavioral Invariants
 *    - Strict Verbatim `## STATE` header (<= 1,500 chars, never AI-paraphrased)
 *    - Decision Ledger with `Blocks work` + `Default in force` rulings so agents
 *      keep moving safely on unblocked R&D lanes without stalling or guessing
 *    - Ranked Work Queue (`THE QUEUE` + active handoffs with explicit `Awaiting` actor)
 *    - Close-Previous-Feedback-Loop check before starting new features
 *
 * 2. The `001 — Recursive Intelligence Ecosystem: Universal Agent Workflow`:
 *    - Zero-prompt `session_awareness` bootstrap token (`aw_<sha256_12>`) that
 *      invalidates automatically when blocking rulings or invariants change
 *    - Anti-500KB Local Monolith Drift Firewall (`SESSION_HANDOFF.md`, `ROADMAP.md`,
 *      multi-session append logs) + Zero-Data-Loss SHA-256 Auto-Sharder
 *    - Deterministic Claude <-> Codex Human-Free R&D Handoff Baton validator
 *      (explicit `awaitingActor`, `[REPRODUCED]`/`[HYPOTHESIS]` tagging, proof-backed
 *      `VERIFIED` closure, and in-place bounded summary hygiene)
 */

export const DEFAULT_MAX_PACKET_CHARS = 5_800;
export const DEFAULT_MAX_LIVE_STATE_CHARS = 12_000;
export const DEFAULT_HARD_MAX_MARKDOWN_CHARS = 48_000;
export const DEFAULT_MAX_HANDOFF_SUMMARY_CHARS = 1_200;
export const SESSION_AWARENESS_LOCK_PREFIX = 'session_awareness:';
export const SESSION_AWARENESS_PROOF_KIND = 'session_awareness_bootstrap';

export const MONOLITH_PATH_PATTERNS: RegExp[] = [
  /(?:^|\/)session[_-]?handoffs?(?:[_-][^/]*)?\.md$/i,
  /(?:^|\/)handoffs?(?:[_-](?:log|notes|state|doc|history))?\.md$/i,
  /(?:^|\/)roadmaps?(?:[_-][^/]*)?\.md$/i,
  /(?:^|\/)(?:agent|ai|claude|codex)[_-]?(?:log|notes|state|memory|handoff|context|dump)s?\.md$/i,
  /(?:^|\/)(?:worklog|progress|session[_-]?log|current[_-]?state|context[_-]?dump|monolith)\.md$/i,
];

const SESSION_APPEND_HEADING_RE =
  /^\s*#{1,3}\s+(?:session\s*(?:#?\d+|handoff|log|notes|\d{4}-\d{2}-\d{2})|handoff\s*(?:#?\d+|\d{4}-\d{2}-\d{2}|from\s+\S+)|turn\s+#?\d+|checkpoint\s+#?\d+|update\s+\d{4}-\d{2}-\d{2}|work\s*log\s+\d{4}-\d{2}-\d{2})\b/im;

const SESSION_APPEND_HEADING_GLOBAL_RE =
  /^\s*#{1,3}\s+(?:session\s*(?:#?\d+|handoff|log|notes|\d{4}-\d{2}-\d{2})|handoff\s*(?:#?\d+|\d{4}-\d{2}-\d{2}|from\s+\S+)|turn\s+#?\d+|checkpoint\s+#?\d+|update\s+\d{4}-\d{2}-\d{2}|work\s*log\s+\d{4}-\d{2}-\d{2})\b/gim;

export type RecursiveLoopStage =
  | 'CLASSIFY_BASELINE'
  | 'RECONCILE_PLAN'
  | 'IMPLEMENT'
  | 'VALIDATE_REVIEW'
  | 'CLOSE_AAR';

export interface DecisionLedgerEntryInput {
  id: string;
  ref: string;
  decision: string;
  area: string;
  status: 'Open' | 'Answered' | 'Deferred' | string;
  blocksWork: boolean;
  defaultInForce: string;
  recommendation?: string;
  humanAnswer?: string;
  askedDate?: string;
}

export interface MissionControlThreadSummary {
  id: string;
  title: string;
  kind: string;
  priority: string;
  status: string;
  verdict: string;
  fromAgent: string;
  toAgent: string;
  claimedBy: string | null;
  awaitingActor: string;
  lastCommitSha: string | null;
  summary: string | null;
  updatedAt: string;
}

export interface MissionControlLockSummary {
  lockKey: string;
  holderActor: string;
  purpose: string;
  expiresAt: string;
}

export interface MissionControlProofSummary {
  proofKind: string;
  subjectRef: string;
  status: 'passed' | 'failed';
  createdAt: string;
}

export interface MissionControlInvariantInput {
  ruleId: string;
  name: string;
  text: string;
}

export interface CompileMissionControlPacketInput {
  projectId: string;
  projectTitle: string;
  statePageTitle?: string;
  statePageMarkdown?: string;
  queuePageMarkdown?: string;
  invariants: MissionControlInvariantInput[];
  decisions: DecisionLedgerEntryInput[];
  activeThreads: MissionControlThreadSummary[];
  activeLocks: MissionControlLockSummary[];
  recentProofs: MissionControlProofSummary[];
  maxPacketChars?: number;
  nowIso?: string;
}

export interface MissionControlPacket {
  projectId: string;
  projectTitle: string;
  generatedAt: string;
  awarenessToken: string;
  governanceDigestHash: string;
  charCount: number;
  maxPacketChars: number;
  estimatedTokens: number;
  openBlockingDecisionsCount: number;
  openDefaultInForceCount: number;
  activeQueueCount: number;
  unclosedFeedbackLoopsCount: number;
  verbatimStateExcerpt: string;
  openDecisions: DecisionLedgerEntryInput[];
  activeQueue: MissionControlThreadSummary[];
  markdownPacket: string;
}

export interface MonolithFirewallInput {
  filePathOrTitle: string;
  markdownContent: string;
  action?: string;
  maxLiveStateChars?: number;
  hardMaxMarkdownChars?: number;
  maxAppendSessionHeaders?: number;
  isColdArchiveDestination?: boolean;
}

export interface MonolithFirewallResult {
  allowed: boolean;
  code: 'OK' | 'MONOLITH_DRIFT_BLOCKED';
  matchedMonolithName: boolean;
  matchedPatternSource: string | null;
  charCount: number;
  byteLength: number;
  estimatedTokens: number;
  sessionAppendHeadersCount: number;
  reasons: string[];
  remediation: string;
}

export interface ExtractedShardedQueueItem {
  title: string;
  kind: 'blocker' | 'handoff';
  priority: 'high' | 'medium';
  awaitingActor: string;
  evidenceTag: '[REPRODUCED]' | '[HYPOTHESIS]' | null;
}

export interface ExtractedShardedDecisionItem {
  ref: string;
  question: string;
  blocksWork: boolean;
  defaultInForce: string;
}

export interface ShardMonolithResult {
  archiveId: string;
  sourceTitle: string;
  originalChars: number;
  originalBytes: number;
  estimatedTokensBefore: number;
  estimatedTokensAfter: number;
  savedPercent: number;
  sha256Hash: string;
  sessionShardsDetected: number;
  completedTasksSwept: number;
  liveStateMarkdown: string;
  extractedQueueItems: ExtractedShardedQueueItem[];
  extractedDecisions: ExtractedShardedDecisionItem[];
  canonicalReplacementMarkdown: string;
}

export interface RecursiveHandoffValidationInput {
  action: string;
  kind?: string;
  status?: string;
  verdict?: string;
  awaitingActor?: string;
  summary?: string;
  bodyMarkdown?: string;
  lastCommitSha?: string | null;
  subjectRef?: string | null;
  loopStage?: string | null;
  maxSummaryChars?: number;
  requireEvidenceTagsOnDiagnostics?: boolean;
  requireProofOnVerified?: boolean;
}

export interface RecursiveHandoffValidationResult {
  allowed: boolean;
  code: 'OK' | 'RECURSIVE_HANDOFF_VIOLATION';
  violations: string[];
  remediation: string;
}

function cleanTruncate(text: string, maxChars: number): string {
  const trimmed = text.trim();
  if (trimmed.length <= maxChars) return trimmed;
  if (maxChars <= 4) return trimmed.slice(0, Math.max(0, maxChars));
  const slice = trimmed.slice(0, maxChars - 1);
  const breakIdx = Math.max(slice.lastIndexOf('\n'), slice.lastIndexOf('. '), slice.lastIndexOf(' '));
  const cut = breakIdx > maxChars * 0.6 ? slice.slice(0, breakIdx).trimEnd() : slice.trimEnd();
  return `${cut}…`;
}

export function computeSha256Hex(content: string): string {
  return crypto.createHash('sha256').update(content, 'utf8').digest('hex');
}

/**
 * Computes a deterministic governance digest (`aw_<12hex>`) over the project's
 * active invariants and open Decision Ledger (`Blocks work` + `Default in force`).
 * When a human changes a ruling or adds a blocking decision/invariant, the token
 * rotates automatically so agents refresh their situational awareness before mutating.
 */
export function computeSessionAwarenessToken(input: {
  projectId: string;
  invariants: MissionControlInvariantInput[];
  openDecisions: DecisionLedgerEntryInput[];
}): { awarenessToken: string; governanceDigestHash: string } {
  const normProject = (input.projectId || 'global').trim().toLowerCase();
  const invPart = input.invariants
    .map((i) => `${i.ruleId}:${i.name}:${i.text}`)
    .sort()
    .join('|');
  const decPart = input.openDecisions
    .filter((d) => String(d.status).toLowerCase() === 'open')
    .map((d) => `${d.ref}:${d.blocksWork ? 'BLOCK' : 'DEFAULT'}:${d.defaultInForce.trim()}`)
    .sort()
    .join('|');
  const fullHash = computeSha256Hex(`v1::${normProject}::${invPart}::${decPart}`);
  return {
    awarenessToken: `aw_${fullHash.slice(0, 12)}`,
    governanceDigestHash: fullHash,
  };
}

export function buildSessionAwarenessLockKey(actor: string): string {
  const cleanActor =
    String(actor || 'anonymous')
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9._@-]+/g, '_')
      .slice(0, 56) || 'anonymous';
  return `${SESSION_AWARENESS_LOCK_PREFIX}${cleanActor}`;
}

/**
 * Compiles the single-screen `<6,000`-char Forced Awareness Mission Control Packet.
 * Gives Claude, Codex, or any MCP agent immediate awareness of Contract, `## STATE`,
 * Decision Ledger (`Default in force`), Ranked Work Queue, and Unclosed Feedback Loops.
 */
export function compileMissionControlPacket(
  input: CompileMissionControlPacketInput
): MissionControlPacket {
  const nowIso = input.nowIso ?? new Date().toISOString();
  const maxPacketChars = Math.max(
    2_000,
    Math.min(12_000, Math.round(input.maxPacketChars ?? DEFAULT_MAX_PACKET_CHARS))
  );

  const openDecisions = input.decisions.filter(
    (d) => String(d.status || 'Open').trim().toLowerCase() === 'open'
  );
  const blockingDecisions = openDecisions.filter((d) => d.blocksWork);
  const defaultInForceDecisions = openDecisions.filter((d) => !d.blocksWork);

  const { awarenessToken, governanceDigestHash } = computeSessionAwarenessToken({
    projectId: input.projectId,
    invariants: input.invariants,
    openDecisions,
  });

  // Extract Strict Verbatim `## STATE` from the project's canonical state page
  let verbatimStateExcerpt = 'No explicit ## STATE header recorded yet on project hub.';
  if (input.statePageMarkdown && input.statePageMarkdown.trim()) {
    const structure = analyzePageCompactionStructure(
      input.statePageTitle || input.projectTitle,
      input.statePageMarkdown,
      { ownerPageStateMaxChars: 1_500 }
    );
    const rawState = structure.hasStateSection
      ? structure.stateBlockMarkdown
      : input.statePageMarkdown.trim();
    verbatimStateExcerpt = cleanTruncate(rawState, 1_350);
  }

  // Sort active threads: blockers first, then high/critical priority, then most recent
  const priorityRank: Record<string, number> = {
    critical: 0,
    high: 1,
    medium: 2,
    low: 3,
  };
  const activeQueue = [...input.activeThreads]
    .filter((t) => t.status !== 'resolved' && t.verdict !== 'VERIFIED' && t.verdict !== 'WITHDRAWN')
    .sort((a, b) => {
      const aBlock = a.status === 'blocked' || a.kind === 'blocker' ? 0 : 1;
      const bBlock = b.status === 'blocked' || b.kind === 'blocker' ? 0 : 1;
      if (aBlock !== bBlock) return aBlock - bBlock;
      const pa = priorityRank[a.priority.toLowerCase()] ?? 2;
      const pb = priorityRank[b.priority.toLowerCase()] ?? 2;
      if (pa !== pb) return pa - pb;
      return Date.parse(b.updatedAt || '') - Date.parse(a.updatedAt || '');
    });

  const unclosedFeedbackLoops = activeQueue.filter(
    (t) =>
      t.status === 'blocked' ||
      t.verdict === 'PENDING' ||
      !t.awaitingActor ||
      t.awaitingActor.toLowerCase() === 'any'
  );

  const nonAwarenessLocks = input.activeLocks.filter(
    (l) => !l.lockKey.toLowerCase().startsWith(SESSION_AWARENESS_LOCK_PREFIX)
  );
  const latestPassedProof = input.recentProofs.find((p) => p.status === 'passed') ?? null;

  const sections: string[] = [];

  // Header
  sections.push(
    [
      `# Mission Control Packet · ${input.projectTitle} (${input.projectId})`,
      `Awareness Token: \`${awarenessToken}\` · Assembled: ${nowIso.slice(0, 19)}Z`,
      `Workflow Pipeline: CLASSIFY -> BASELINE -> RECONCILE -> PLAN -> IMPLEMENT -> VALIDATE -> REVIEW -> CLOSE -> AAR`,
      `Record Hygiene: Overwrite live ## STATE in place (<=1,500 chars). Shard full logs to Cold Archive. Never write monolithic local SESSION_HANDOFF.md or ROADMAP.md dumps.`,
    ].join('\n')
  );

  // Section 1: Active Invariants
  if (input.invariants.length > 0) {
    const invLines = input.invariants
      .slice(0, 8)
      .map((inv, idx) => `${idx + 1}. ${inv.name}: ${cleanTruncate(inv.text, 160)}`);
    sections.push(`## 1. Active Contract & Invariants\n${invLines.join('\n')}`);
  } else {
    sections.push(
      `## 1. Active Contract & Invariants\n1. Tag every failure or root-cause claim [REPRODUCED] or [HYPOTHESIS].\n2. Close previous feedback loops before starting new feature work.\n3. Obey Decision Ledger Default-in-Force rulings on open questions.`
    );
  }

  // Section 2: Verbatim Project STATE
  sections.push(`## 2. Canonical Project STATE (Verbatim)\n${verbatimStateExcerpt}`);

  // Section 3: Decision Ledger (Waiting on Human + Default in Force)
  if (openDecisions.length > 0) {
    const orderedDecisions = [...blockingDecisions, ...defaultInForceDecisions].slice(0, 6);
    const decLines = orderedDecisions.map((d) => {
      const gateTag = d.blocksWork ? '[BLOCKS WORK]' : '[DEFAULT IN FORCE]';
      const refPrefix = d.ref ? `${d.ref} · ` : '';
      return `- ${gateTag} ${refPrefix}${cleanTruncate(d.decision, 130)}\n  Default policy: ${cleanTruncate(
        d.defaultInForce || 'Hold mutation on this surface until answered.',
        140
      )}`;
    });
    sections.push(
      `## 3. Decision Ledger (${blockingDecisions.length} blocking · ${defaultInForceDecisions.length} running under Default-in-Force)\n${decLines.join('\n')}`
    );
  } else {
    sections.push(`## 3. Decision Ledger\nNo open human rulings blocking current work.`);
  }

  // Section 4: Active Ranked Queue & Handoff Batons
  if (activeQueue.length > 0) {
    const qLines = activeQueue.slice(0, 6).map((t, idx) => {
      const nextActor =
        t.awaitingActor && t.awaitingActor.toLowerCase() !== 'any'
          ? t.awaitingActor
          : t.claimedBy || t.toAgent || 'UNASSIGNED';
      const shaNote = t.lastCommitSha ? ` · sha:${t.lastCommitSha.slice(0, 7)}` : '';
      return `${idx + 1}. [${t.status.toUpperCase()} · Awaiting: ${nextActor}${shaNote}] ${cleanTruncate(
        t.title,
        110
      )}`;
    });
    sections.push(
      `## 4. Ranked Active Queue (${activeQueue.length} open/claimed · Close prior loop first)\n${qLines.join('\n')}`
    );
  } else {
    sections.push(`## 4. Ranked Active Queue\nQueue clear — 0 open or blocked handoff threads.`);
  }

  // Section 5: Active Leases & Latest Proof
  const leaseSummary =
    nonAwarenessLocks.length > 0
      ? nonAwarenessLocks
          .slice(0, 4)
          .map((l) => `${l.lockKey} (held by ${l.holderActor} until ${l.expiresAt.slice(11, 19)}Z)`)
          .join(' · ')
      : 'None held';
  const proofSummary = latestPassedProof
    ? `${latestPassedProof.proofKind} passed on ${latestPassedProof.subjectRef} (${latestPassedProof.createdAt.slice(0, 16)}Z)`
    : 'No recent passing proof receipt recorded';

  sections.push(`## 5. Leases & Proof Baseline\nActive Locks: ${leaseSummary}\nLatest Proof: ${proofSummary}`);

  let markdownPacket = sections.join('\n\n');
  if (markdownPacket.length > maxPacketChars) {
    markdownPacket = cleanTruncate(markdownPacket, maxPacketChars);
  }

  return {
    projectId: input.projectId,
    projectTitle: input.projectTitle,
    generatedAt: nowIso,
    awarenessToken,
    governanceDigestHash,
    charCount: markdownPacket.length,
    maxPacketChars,
    estimatedTokens: Math.ceil(markdownPacket.length / 4),
    openBlockingDecisionsCount: blockingDecisions.length,
    openDefaultInForceCount: defaultInForceDecisions.length,
    activeQueueCount: activeQueue.length,
    unclosedFeedbackLoopsCount: unclosedFeedbackLoops.length,
    verbatimStateExcerpt,
    openDecisions,
    activeQueue,
    markdownPacket,
  };
}

/**
 * Deterministic Anti-500KB Local-Monolith Drift Firewall.
 * Blocks agents from dumping bloated monolithic `SESSION_HANDOFF.md`, `ROADMAP.md`,
 * `WORKLOG.md`, or multi-session append-sprawl logs into live hot docs or GitHub commits.
 */
export function evaluateMonolithDriftFirewall(
  input: MonolithFirewallInput
): MonolithFirewallResult {
  const pathOrTitle = String(input.filePathOrTitle || '').trim();
  const content = String(input.markdownContent || '');
  const charCount = content.length;
  const byteLength = Buffer.byteLength(content, 'utf8');
  const estimatedTokens = Math.ceil(charCount / 4);

  if (input.isColdArchiveDestination) {
    return {
      allowed: true,
      code: 'OK',
      matchedMonolithName: false,
      matchedPatternSource: null,
      charCount,
      byteLength,
      estimatedTokens,
      sessionAppendHeadersCount: 0,
      reasons: [],
      remediation: '',
    };
  }

  const maxLiveStateChars = Math.max(
    1_500,
    Math.min(100_000, Math.round(input.maxLiveStateChars ?? DEFAULT_MAX_LIVE_STATE_CHARS))
  );
  const hardMaxMarkdownChars = Math.max(
    maxLiveStateChars,
    Math.min(500_000, Math.round(input.hardMaxMarkdownChars ?? DEFAULT_HARD_MAX_MARKDOWN_CHARS))
  );
  const maxAppendHeaders = Math.max(2, Math.min(20, Math.round(input.maxAppendSessionHeaders ?? 4)));

  let matchedPatternSource: string | null = null;
  const normalizedName = pathOrTitle.replace(/\\/g, '/');
  for (const re of MONOLITH_PATH_PATTERNS) {
    if (re.test(normalizedName)) {
      matchedPatternSource = re.source;
      break;
    }
  }
  // Also match plain page titles like "Session Handoff", "Master Roadmap", "Agent Worklog"
  if (
    !matchedPatternSource &&
    /\b(?:session\s+handoff|handoff\s+log|master\s+roadmap|agent\s+worklog|session\s+worklog|context\s+dump)\b/i.test(
      normalizedName
    )
  ) {
    matchedPatternSource = 'monolith_title_keyword';
  }

  const matchedMonolithName = matchedPatternSource !== null;
  const headerMatches = content.match(SESSION_APPEND_HEADING_GLOBAL_RE) ?? [];
  const sessionAppendHeadersCount = headerMatches.length;

  const reasons: string[] = [];

  if (matchedMonolithName && charCount > maxLiveStateChars) {
    reasons.push(
      `'${pathOrTitle}' is a local-style handoff/roadmap monolith (${charCount.toLocaleString('en-US')} chars / ~${estimatedTokens.toLocaleString('en-US')} tokens), exceeding the ${maxLiveStateChars.toLocaleString('en-US')}-char live state ceiling`
    );
  }

  if (sessionAppendHeadersCount >= maxAppendHeaders && charCount > Math.min(maxLiveStateChars, 6_000)) {
    reasons.push(
      `detected ${sessionAppendHeadersCount} stacked session/turn append headers in '${pathOrTitle || 'payload'}' (limit <${maxAppendHeaders}; overwrite live ## STATE in place instead of appending session logs)`
    );
  }

  if (charCount > hardMaxMarkdownChars) {
    reasons.push(
      `unsharded document write (${charCount.toLocaleString('en-US')} chars / ${(byteLength / 1024).toFixed(1)} KB) exceeds hard hot-context ceiling of ${hardMaxMarkdownChars.toLocaleString('en-US')} chars`
    );
  }

  const allowed = reasons.length === 0;
  return {
    allowed,
    code: allowed ? 'OK' : 'MONOLITH_DRIFT_BLOCKED',
    matchedMonolithName,
    matchedPatternSource,
    charCount,
    byteLength,
    estimatedTokens,
    sessionAppendHeadersCount,
    reasons,
    remediation: allowed
      ? ''
      : `Do not maintain monolithic local handoff/roadmap files. Call MCP tool 'ingest_and_shard_monolith' (or POST /api/mission-control/shard-monolith) to preserve 100% verbatim text in SHA-256 Cold Archive, extract a <=1,500-char ## STATE header, and promote open tasks/decisions to structured Folio records.`,
  };
}

/**
 * Deterministically shards a bloated 50 KB - 600 KB monolithic `SESSION_HANDOFF.md` /
 * `ROADMAP.md` file into:
 * 1. SHA-256 verified verbatim archive payload (0 bytes lost)
 * 2. Bounded `## STATE` header (<= 1,500 chars)
 * 3. Structured open queue/handoff items (`ExtractedShardedQueueItem[]`)
 * 4. Structured open human decision candidates (`ExtractedShardedDecisionItem[]`)
 * 5. Crisp `<2,500`-char canonical replacement pointer page
 */
export function shardMonolithicDocument(input: {
  sourceTitle: string;
  rawMarkdown: string;
  archiveId?: string;
  defaultNextActor?: string;
  stateMaxChars?: number;
}): ShardMonolithResult {
  const sourceTitle = String(input.sourceTitle || 'Monolithic Handoff').trim() || 'Monolithic Handoff';
  const raw = String(input.rawMarkdown || '');
  const originalChars = raw.length;
  const originalBytes = Buffer.byteLength(raw, 'utf8');
  const sha256Hash = computeSha256Hex(raw);
  const archiveId = input.archiveId || `arch_mono_${sha256Hash.slice(0, 12)}`;
  const stateMaxChars = Math.max(400, Math.min(2_500, Math.round(input.stateMaxChars ?? 1_500)));
  const fallbackActor = String(input.defaultNextActor || 'codex-swe').trim() || 'codex-swe';

  const lines = raw.split('\n');
  let sessionShardsDetected = 0;
  let completedTasksSwept = 0;

  const extractedQueueItems: ExtractedShardedQueueItem[] = [];
  const seenQueueTitles = new Set<string>();
  const extractedDecisions: ExtractedShardedDecisionItem[] = [];
  const seenDecisionQuestions = new Set<string>();

  const checkedTodoRe = /^\s*[-*]\s+\[[xX]\]\s+(.+)$/;
  const openTodoRe = /^\s*[-*]\s+\[\s\]\s+(.+)$/;
  const explicitDecisionRe =
    /^\s*(?:[-*]\s+|\d+\.\s+|#{2,4}\s+)?(?:\*{0,2})((?:DEC-\d+|QUESTION|DECISION|RULING NEEDED|WAITING ON (?:REVIEW|MAINTAINER)\b)[^:\n]*[:\-—]\s*.+)$/i;
  const defaultInForceLineRe = /^\s*(?:[-*>]\s*)?\*{0,2}default(?:\s+in\s+force)?\*{0,2}\s*[:\-—]\s*(.+)$/i;

  let inFence = false;
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    const trimmed = line.trim();
    if (trimmed.startsWith('```')) {
      inFence = !inFence;
      continue;
    }
    if (inFence || !trimmed) continue;

    if (SESSION_APPEND_HEADING_RE.test(trimmed)) {
      sessionShardsDetected += 1;
    }

    if (checkedTodoRe.test(trimmed)) {
      completedTasksSwept += 1;
      continue;
    }

    const openMatch = trimmed.match(openTodoRe);
    if (openMatch && extractedQueueItems.length < 15) {
      const rawTask = openMatch[1].replace(/\s+/g, ' ').trim();
      const normKey = rawTask.toLowerCase().slice(0, 80);
      if (rawTask.length >= 6 && !seenQueueTitles.has(normKey)) {
        seenQueueTitles.add(normKey);
        const isBlocker = /\b(?:blocker|blocked|broken|failing|regression|crash)\b/i.test(rawTask);
        const actorMatch = rawTask.match(/(?:@|awaiting\s*[:=]\s*)([a-z0-9._-]{2,40})/i);
        const evidenceTag: '[REPRODUCED]' | '[HYPOTHESIS]' | null = /\[REPRODUCED\]/i.test(rawTask)
          ? '[REPRODUCED]'
          : /\[HYPOTHESIS\]/i.test(rawTask)
            ? '[HYPOTHESIS]'
            : null;
        extractedQueueItems.push({
          title: cleanTruncate(rawTask, 160),
          kind: isBlocker ? 'blocker' : 'handoff',
          priority: isBlocker || /\b(?:critical|urgent|p0|high)\b/i.test(rawTask) ? 'high' : 'medium',
          awaitingActor: actorMatch ? actorMatch[1].toLowerCase() : fallbackActor,
          evidenceTag,
        });
      }
      continue;
    }

    const decMatch = trimmed.match(explicitDecisionRe);
    const isQuestionBullet =
      !decMatch &&
      /^(?:[-*]|\d+\.)\s+/.test(trimmed) &&
      trimmed.endsWith('?') &&
      trimmed.length >= 20 &&
      trimmed.length <= 260;

    if ((decMatch || isQuestionBullet) && extractedDecisions.length < 10) {
      const rawQuestion = (decMatch ? decMatch[1] : trimmed.replace(/^(?:[-*]|\d+\.)\s+/, ''))
        .replace(/^\*{1,2}|\*{1,2}$/g, '')
        .trim();
      const normQ = rawQuestion.toLowerCase().slice(0, 80);
      if (rawQuestion.length >= 12 && !seenDecisionQuestions.has(normQ)) {
        seenDecisionQuestions.add(normQ);
        const refMatch = rawQuestion.match(/\b(DEC-\d+)\b/i);
        const ref = refMatch ? refMatch[1].toUpperCase() : `DEC-AUTO-${extractedDecisions.length + 1}`;

        const inlineDefaultMatch = rawQuestion.match(/\bDefault\s+in\s+force\s*[:=]\s*(.+)$/i);
        const cleanedQuestion = rawQuestion
          .replace(/\bDefault\s+in\s+force\s*[:=]\s*.+$/i, '')
          .replace(/^DEC-\d+\s*[:—-]\s*/i, '')
          .trim();

        // Capture inline Default in force or look ahead up to 3 lines
        let defaultInForce = inlineDefaultMatch?.[1]?.trim()
          ? cleanTruncate(inlineDefaultMatch[1].trim(), 180)
          : 'Hold irreversible changes on this specific question until ruled; continue unblocked queue items.';
        if (!inlineDefaultMatch) {
          for (let look = i + 1; look <= Math.min(lines.length - 1, i + 3); look += 1) {
            const dm = lines[look].trim().match(defaultInForceLineRe);
            if (dm && dm[1].trim()) {
              defaultInForce = cleanTruncate(dm[1].trim(), 180);
              break;
            }
          }
        }

        const blocksWork = /\b(?:blocks?\s+work|hard\s+blocker|must\s+decide\s+first)\b/i.test(
          rawQuestion
        );
        extractedDecisions.push({
          ref,
          question: cleanTruncate(cleanedQuestion || rawQuestion, 200),
          blocksWork,
          defaultInForce,
        });
      }
    }
  }

  // Extract or synthesize bounded `## STATE` header (<= stateMaxChars)
  const structure = analyzePageCompactionStructure(sourceTitle, raw, {
    ownerPageStateMaxChars: stateMaxChars,
  });

  let liveStateMarkdown: string;
  if (structure.hasStateSection && structure.stateBlockMarkdown.trim().length > 0) {
    liveStateMarkdown = cleanTruncate(structure.stateBlockMarkdown.trim(), stateMaxChars);
  } else {
    // Pull the freshest non-empty prose lines near the top (or latest session block)
    const nonEmptyProse = lines
      .map((l) => l.trim())
      .filter(
        (l) =>
          l.length >= 20 &&
          !l.startsWith('```') &&
          !checkedTodoRe.test(l) &&
          !openTodoRe.test(l) &&
          !l.startsWith('|')
      )
      .slice(0, 6);
    const body =
      nonEmptyProse.length > 0
        ? nonEmptyProse.map((l) => (l.startsWith('#') ? l.replace(/^#+\s*/, '- ') : l)).join('\n')
        : `- Canonical state distilled from ${sourceTitle}.`;
    liveStateMarkdown = cleanTruncate(`## STATE\n${body}`, stateMaxChars);
  }

  if (!/^\s*#{1,3}\s+(?:current\s+)?state\b/im.test(liveStateMarkdown)) {
    liveStateMarkdown = cleanTruncate(`## STATE\n${liveStateMarkdown}`, stateMaxChars);
  }

  // Build canonical replacement document (strictly <= 2,500 chars)
  const queuePreview =
    extractedQueueItems.length > 0
      ? extractedQueueItems
          .slice(0, 5)
          .map((q) => `- [ ] [${q.kind.toUpperCase()} · Awaiting: ${q.awaitingActor}] ${cleanTruncate(q.title, 100)}`)
          .join('\n')
      : '- Queue synchronized to Folio Agent Board.';

  const decisionPreview =
    extractedDecisions.length > 0
      ? extractedDecisions
          .slice(0, 3)
          .map((d) => `- ${d.ref}: ${cleanTruncate(d.question, 95)} (Default: ${cleanTruncate(d.defaultInForce, 75)})`)
          .join('\n')
      : '- No unresolved human decisions extracted.';

  const rawReplacement = [
    liveStateMarkdown,
    '',
    `> **Monolith Sharded to Cold Archive** · Boiled down from ${originalChars.toLocaleString('en-US')} chars (${(
      originalBytes / 1024
    ).toFixed(1)} KB) · Verbatim Archive: \`${archiveId}\` · SHA-256: \`${sha256Hash.slice(0, 16)}\` · ${completedTasksSwept} completed tasks & ${sessionShardsDetected} session log(s) swept.`,
    '',
    `### Active Sharded Queue (${extractedQueueItems.length} promoted to Agent Board)`,
    queuePreview,
    '',
    `### Open Rulings & Default-in-Force (${extractedDecisions.length})`,
    decisionPreview,
  ].join('\n');

  const canonicalReplacementMarkdown = cleanTruncate(rawReplacement, 2_450);
  const estimatedTokensBefore = Math.ceil(originalChars / 4);
  const estimatedTokensAfter = Math.ceil(canonicalReplacementMarkdown.length / 4);
  const savedPercent =
    originalChars > 0
      ? Math.max(
          0,
          Math.min(
            99,
            Math.round(((originalChars - canonicalReplacementMarkdown.length) / originalChars) * 100)
          )
        )
      : 0;

  return {
    archiveId,
    sourceTitle,
    originalChars,
    originalBytes,
    estimatedTokensBefore,
    estimatedTokensAfter,
    savedPercent,
    sha256Hash,
    sessionShardsDetected,
    completedTasksSwept,
    liveStateMarkdown,
    extractedQueueItems,
    extractedDecisions,
    canonicalReplacementMarkdown,
  };
}

/**
 * Validates the Claude <-> Codex Human-Free R&D Handoff Baton contract so agents
 * never leave orphan work (`awaitingActor='any'`), unlabelled root-cause claims,
 * unverified `VERIFIED` closures, or bloated handoff summaries.
 */
export function evaluateRecursiveHandoffContract(
  input: RecursiveHandoffValidationInput
): RecursiveHandoffValidationResult {
  const violations: string[] = [];
  const status = String(input.status || 'open').trim().toLowerCase();
  const verdict = String(input.verdict || 'PENDING').trim().toUpperCase();
  const kind = String(input.kind || 'handoff').trim().toLowerCase();
  const awaiting = String(input.awaitingActor ?? '').trim();
  const awaitingLow = awaiting.toLowerCase();
  const summary = String(input.summary ?? '');
  const body = String(input.bodyMarkdown ?? '');
  const combinedText = `${summary}\n${body}`.trim();
  const maxSummaryChars = Math.max(
    240,
    Math.min(10_000, Math.round(input.maxSummaryChars ?? DEFAULT_MAX_HANDOFF_SUMMARY_CHARS))
  );

  const isTerminalClosure =
    status === 'resolved' ||
    verdict === 'VERIFIED' ||
    verdict === 'WITHDRAWN' ||
    verdict === 'SUPERSEDED';

  // 1. Explicit next actor required on all non-terminal handoffs
  if (!isTerminalClosure) {
    if (
      !awaiting ||
      awaitingLow === 'any' ||
      awaitingLow === 'tbd' ||
      awaitingLow === 'unknown' ||
      awaitingLow === 'unassigned' ||
      awaitingLow === 'someone'
    ) {
      violations.push(
        `explicit 'awaitingActor' is required for human-free R&D handoffs (got '${awaiting || 'empty'}'; specify e.g. 'codex-swe', 'claude-architect', or 'human-ken')`
      );
    }
  } else if (verdict === 'VERIFIED' && awaitingLow && awaitingLow !== 'nobody' && awaitingLow !== 'none') {
    violations.push(
      `terminal VERIFIED closure must set awaitingActor='nobody' so Board Clerk can retire it cleanly after cooldown (got '${awaiting}')`
    );
  }

  // 2. Tag failure / blocker / friction diagnostics with [REPRODUCED] or [HYPOTHESIS]
  if (
    input.requireEvidenceTagsOnDiagnostics !== false &&
    (kind === 'blocker' || kind === 'friction' || status === 'blocked')
  ) {
    if (!/\[(?:REPRODUCED|HYPOTHESIS)\]/i.test(combinedText)) {
      violations.push(
        `blocker/friction diagnostic must tag failure or root-cause claims with [REPRODUCED] or [HYPOTHESIS]`
      );
    }
  }

  // 3. Proof / subjectRef required on VERIFIED closure
  if (input.requireProofOnVerified !== false && (verdict === 'VERIFIED' || status === 'resolved')) {
    const ref = String(input.subjectRef || input.lastCommitSha || '').trim();
    if (!ref) {
      violations.push(
        `marking a handoff VERIFIED/resolved requires 'lastCommitSha' or 'subjectRef' linking concrete test/commit evidence`
      );
    }
  }

  // 4. In-place bounded summary ceiling
  if (summary.length > maxSummaryChars) {
    violations.push(
      `handoff summary (${summary.length.toLocaleString('en-US')} chars) exceeds ${maxSummaryChars.toLocaleString('en-US')}-char in-place ceiling; overwrite concise state in place and store verbose logs in Cold Archive`
    );
  }

  const allowed = violations.length === 0;
  return {
    allowed,
    code: allowed ? 'OK' : 'RECURSIVE_HANDOFF_VIOLATION',
    violations,
    remediation: allowed
      ? ''
      : `Fix handoff baton contract: (1) assign a concrete awaitingActor ('codex-swe', 'claude-architect', 'human-ken', or 'nobody' when VERIFIED), (2) tag blocker/failure claims [REPRODUCED] or [HYPOTHESIS], (3) attach lastCommitSha/subjectRef on VERIFIED closure, and (4) keep summary <= ${maxSummaryChars} chars.`,
  };
}
