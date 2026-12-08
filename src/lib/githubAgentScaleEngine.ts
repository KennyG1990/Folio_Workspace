import crypto from 'node:crypto';
import { normalizeGitHubRepoInput } from './githubMirrorEngine';

/**
 * Pure Deterministic Agent-Scale GitHub Control Plane Engine ($0.00 LLM Tokens)
 *
 * Implements three Anthropic Scion / Antique / Superfan capabilities safely on top of
 * standard GitHub repositories without replacing Git or cloning `.git` working trees:
 *
 * 1. `Antique`-Style Deterministic Intent & Risk Triage (`classifyChangesetIntentAndRisk`)
 *    Separates collapsible routine agent bookkeeping from docs/architecture deltas,
 *    executable logic changes, and critical security/schema/deploy/data-loss surfaces.
 *
 * 2. `Scion`-Style Checkout-Free Changeset Validation & Zero-Data-Loss Guards
 *    - Exact UTF-8 Git blob SHA-1 (`blob <bytes>\0<content>`) & SHA-256 content hashes
 *    - Path traversal, `.git/`, NUL-byte, control-char, and duplicate-path firewall
 *    - Embedded credential / secret-leak firewall
 *    - Anti-truncation & anti-placeholder Doc-Wipe Guard (`>50%` shrink / heading wipe / lazy placeholders)
 *    - Optimistic concurrency Compare-And-Swap (`expectedBaseSha`) conflict guard
 *
 * 3. Repo-Scoped `Superfan` Watcher Boundary & Health Sweep (`evaluateSuperfanSweep`)
 *    Hard cross-repo blast-radius isolation (`403 REPO_SCOPE_VIOLATION`) + deterministic
 *    doc-integrity, pending high-risk triage, and CI/runner health checks.
 */

export type IntentRiskTier =
  | 'routine_bookkeeping'
  | 'docs_architecture'
  | 'executable_logic'
  | 'critical_surface';

export type IntentCategory =
  | 'bookkeeping'
  | 'documentation'
  | 'feature_or_fix'
  | 'infrastructure_or_security'
  | 'destructive_or_hazard';

export const MAX_CHANGESET_FILES = 25;
export const MAX_CHANGESET_FILE_BYTES = 512 * 1024; // 512 KB per file
export const MAX_COMMIT_MESSAGE_CHARS = 2000;
export const DOC_WIPE_MIN_EXISTING_CHARS = 80;
export const DOC_WIPE_MAX_SHRINK_RATIO = 0.5; // >50% shrink triggers Doc-Wipe Guard

export interface ChangesetFileInput {
  filePath: string;
  content: string;
  /**
   * Required when updating an existing file (`expectedBaseSha` must match current SHA).
   * Pass `'CREATE_ONLY'` (or omit when file does not exist yet) to create a brand-new file.
   */
  expectedBaseSha?: string | null;
}

export interface ValidatedChangesetFile {
  filePath: string;
  content: string;
  byteLength: number;
  gitBlobSha1: string;
  contentSha256: string;
  expectedBaseSha: string | null;
}

export interface ChangesetValidationResult {
  ok: boolean;
  errorCode?:
    | 'EMPTY_CHANGESET'
    | 'TOO_MANY_FILES'
    | 'INVALID_COMMIT_MESSAGE'
    | 'INVALID_FILE_PATH'
    | 'DUPLICATE_FILE_PATH'
    | 'FILE_TOO_LARGE'
    | 'BINARY_NUL_CONTENT'
    | 'SECRET_LEAK_DETECTED';
  errorMessage?: string;
  files: ValidatedChangesetFile[];
  secretMatches: string[];
}

export interface ExistingDocStateForGuard {
  filePath: string;
  exists: boolean;
  currentSha: string;
  currentContent: string;
}

export interface CasCheckResult {
  ok: boolean;
  errorCode?: 'CAS_MISSING_BASE_SHA' | 'CAS_CREATE_ONLY_EXISTS' | 'CAS_SHA_CONFLICT' | 'CAS_INVALID_BASE_SHA';
  conflictFilePath?: string;
  expectedSha?: string;
  actualSha?: string;
  errorMessage?: string;
}

export interface DocWipeCheckResult {
  ok: boolean;
  blockedFiles: Array<{
    filePath: string;
    reason: string;
    beforeChars: number;
    afterChars: number;
    retainedRatio: number;
    beforeHeadings: number;
    afterHeadings: number;
  }>;
  errorCode?: 'DOC_WIPE_GUARD_BLOCKED';
  errorMessage?: string;
}

export interface TriageInputItem {
  id: string;
  repoFullName: string;
  kind: 'pull_request' | 'issue' | 'changeset';
  number?: number;
  title: string;
  author: string;
  state: string;
  bodyMarkdown?: string;
  diffText?: string | null;
  touchedFiles?: string[];
  labels?: string[];
  checksStatus?: string;
  reviewState?: string;
  updatedAt: string;
}

export interface IntentTriageVerdict {
  riskTier: IntentRiskTier;
  intentCategory: IntentCategory;
  autoCollapsible: boolean;
  requiresHumanApproval: boolean;
  touchedFiles: string[];
  touchedSurfaces: string[];
  hazardFlags: string[];
  additions: number;
  deletions: number;
  plainIntentSummary: string;
}

export interface TriagedChangeItem extends TriageInputItem {
  triage: IntentTriageVerdict;
}

export interface IntentTriageDigest {
  totalCount: number;
  criticalCount: number;
  executableLogicCount: number;
  docsArchitectureCount: number;
  routineBookkeepingCount: number;
  collapsedNoisePercent: number;
  needsReviewItems: TriagedChangeItem[];
  routineCollapsedItems: TriagedChangeItem[];
  allTriagedItems: TriagedChangeItem[];
}

export interface SuperfanMirroredDocInput {
  id: string;
  repoFullName: string;
  filePath: string;
  title: string;
  docKind: 'markdown' | 'overview';
  sha: string;
  rawMarkdown: string;
  lastSyncedAt: string;
}

export interface SuperfanWorkflowSignalInput {
  repoFullName: string;
  workflowName: string;
  workflowPath: string;
  hasUntrustedPrTrigger: boolean;
  runnerLabels: string[];
  latestConclusion?: string | null;
}

export interface SuperfanFinding {
  severity: 'info' | 'warning' | 'critical';
  code: string;
  target: string;
  message: string;
}

export interface SuperfanSweepVerdict {
  repoFullName: string;
  healthStatus: 'nominal' | 'attention' | 'critical';
  docsCheckedCount: number;
  healthyDocsCount: number;
  criticalPendingCount: number;
  logicPendingCount: number;
  routineCollapsedCount: number;
  failingWorkflowsCount: number;
  findings: SuperfanFinding[];
  summaryLine: string;
}

// ---------------------------------------------------------------------------
// 1. Cryptographic Git Blob SHA-1 & SHA-256 Content Addressing
// ---------------------------------------------------------------------------

/**
 * Exact Git blob object SHA-1: `sha1("blob " + utf8ByteLength + "\0" + utf8Content)`.
 * Matches `git hash-object -t blob` byte-for-byte across ASCII, CRLF, CJK, and emoji.
 */
export function computeGitBlobSha1(content: string): string {
  const bodyBuf = Buffer.from(String(content ?? ''), 'utf8');
  const headerBuf = Buffer.from(`blob ${bodyBuf.byteLength}\0`, 'utf8');
  return crypto.createHash('sha1').update(headerBuf).update(bodyBuf).digest('hex');
}

export function computeSha256Hex(content: string): string {
  return crypto.createHash('sha256').update(Buffer.from(String(content ?? ''), 'utf8')).digest('hex');
}

export function computeChangesetPayloadHash(input: {
  repoFullName: string;
  branch: string;
  commitMessage: string;
  files: Array<{ filePath: string; content: string; expectedBaseSha?: string | null }>;
}): string {
  const canonical = JSON.stringify({
    repo: input.repoFullName.trim().toLowerCase(),
    branch: input.branch.trim(),
    message: input.commitMessage.trim(),
    files: [...input.files]
      .map((f) => ({
        path: f.filePath.trim().replace(/^\/+/, ''),
        sha256: computeSha256Hex(f.content),
        base: f.expectedBaseSha ? String(f.expectedBaseSha).trim() : null,
      }))
      .sort((a, b) => a.path.localeCompare(b.path)),
  });
  return computeSha256Hex(canonical);
}

// ---------------------------------------------------------------------------
// 2. Path Firewall & Secret-Leak Detection
// ---------------------------------------------------------------------------

const CONTROL_CHAR_REGEX = /[\x00-\x1F\x7F]/;
const VALID_PATH_SEGMENT_REGEX = /^[A-Za-z0-9._ -]+$/;
const WINDOWS_RESERVED_BASENAME_REGEX = /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\..*)?$/i;

/**
 * Strictly validates and normalizes a repository-relative file path.
 * Blocks absolute paths, `..`, `.`, backslashes, NUL/control chars, `.git` internals,
 * Windows NTFS reserved device names (`CON.md`, `NUL.xml`, etc.), trailing dots/spaces,
 * and empty segments so commits remain 100% safe across Linux and Windows checkouts.
 */
export function normalizeRepoFilePath(rawPath: unknown): string | null {
  if (typeof rawPath !== 'string') return null;
  const trimmed = rawPath.trim();
  if (!trimmed || trimmed.length > 260) return null;
  if (trimmed.startsWith('/') || trimmed.endsWith('/')) return null;
  if (trimmed.includes('\\') || CONTROL_CHAR_REGEX.test(trimmed)) return null;
  if (/^[A-Za-z]:/.test(trimmed)) return null; // Windows drive prefix

  const parts = trimmed.split('/');
  if (parts.length === 0 || parts.length > 20) return null;

  for (const part of parts) {
    if (!part || part === '.' || part === '..') return null;
    if (part.trim() !== part) return null;
    if (part.endsWith('.') || part.includes('..')) return null;
    if (part.toLowerCase() === '.git') return null;
    if (WINDOWS_RESERVED_BASENAME_REGEX.test(part)) return null;
    if (!VALID_PATH_SEGMENT_REGEX.test(part)) return null;
  }

  return parts.join('/');
}

const SECRET_PATTERNS: Array<{ label: string; regex: RegExp }> = [
  { label: 'GitHub Classic PAT (ghp_)', regex: /\bghp_[A-Za-z0-9]{24,}\b/ },
  { label: 'GitHub Fine-Grained PAT (github_pat_)', regex: /\bgithub_pat_[A-Za-z0-9_]{24,}\b/ },
  { label: 'GitHub OAuth Token (gho_/ghu_/ghs_)', regex: /\bgh[ousr]_[A-Za-z0-9]{24,}\b/ },
  { label: 'Google API Key (AIza)', regex: /\bAIza[0-9A-Za-z_-]{32,}\b/ },
  { label: 'OpenAI / Anthropic Secret Key (sk-)', regex: /\bsk-(?:proj-|ant-|live-)[A-Za-z0-9_-]{20,}\b/ },
  { label: 'AWS Access Key (AKIA)', regex: /\bAKIA[0-9A-Z]{16}\b/ },
  { label: 'PEM Private Key Block', regex: /-----BEGIN (?:RSA |EC |OPENSSH |DSA )?PRIVATE KEY-----/ },
  { label: 'Slack Token (xoxb/xoxp)', regex: /\bxox[baprs]-[A-Za-z0-9-]{20,}\b/ },
];

export function detectEmbeddedSecrets(text: string): string[] {
  if (!text) return [];
  const matches: string[] = [];
  for (const { label, regex } of SECRET_PATTERNS) {
    if (regex.test(text)) {
      matches.push(label);
    }
  }
  return matches;
}

export function validateChangesetFileEntries(input: {
  commitMessage: unknown;
  files: unknown;
}): ChangesetValidationResult {
  const msg = typeof input.commitMessage === 'string' ? input.commitMessage.trim() : '';
  if (msg.length < 3 || msg.length > MAX_COMMIT_MESSAGE_CHARS || msg.includes('\0')) {
    return {
      ok: false,
      errorCode: 'INVALID_COMMIT_MESSAGE',
      errorMessage: `Commit message must be between 3 and ${MAX_COMMIT_MESSAGE_CHARS} characters with no NUL bytes.`,
      files: [],
      secretMatches: [],
    };
  }

  const msgSecrets = detectEmbeddedSecrets(msg);
  if (msgSecrets.length > 0) {
    return {
      ok: false,
      errorCode: 'SECRET_LEAK_DETECTED',
      errorMessage: `Blocked commit: secret credential detected in commit message (${msgSecrets.join(', ')}).`,
      files: [],
      secretMatches: msgSecrets,
    };
  }

  if (!Array.isArray(input.files) || input.files.length === 0) {
    return {
      ok: false,
      errorCode: 'EMPTY_CHANGESET',
      errorMessage: 'Changeset must include at least one file.',
      files: [],
      secretMatches: [],
    };
  }

  if (input.files.length > MAX_CHANGESET_FILES) {
    return {
      ok: false,
      errorCode: 'TOO_MANY_FILES',
      errorMessage: `Changeset exceeds maximum batch limit of ${MAX_CHANGESET_FILES} files.`,
      files: [],
      secretMatches: [],
    };
  }

  const seenPathsLower = new Set<string>();
  const validated: ValidatedChangesetFile[] = [];

  for (const rawEntry of input.files) {
    if (!rawEntry || typeof rawEntry !== 'object') {
      return {
        ok: false,
        errorCode: 'INVALID_FILE_PATH',
        errorMessage: 'Malformed file entry in changeset.',
        files: [],
        secretMatches: [],
      };
    }

    const entry = rawEntry as ChangesetFileInput;
    const cleanPath = normalizeRepoFilePath(entry.filePath);
    if (!cleanPath) {
      return {
        ok: false,
        errorCode: 'INVALID_FILE_PATH',
        errorMessage: `Rejected unsafe or invalid repository file path: "${String(entry.filePath ?? '')}".`,
        files: [],
        secretMatches: [],
      };
    }

    const lowerKey = cleanPath.toLowerCase();
    if (seenPathsLower.has(lowerKey)) {
      return {
        ok: false,
        errorCode: 'DUPLICATE_FILE_PATH',
        errorMessage: `Changeset contains duplicate target path (case-insensitive collision): "${cleanPath}".`,
        files: [],
        secretMatches: [],
      };
    }
    seenPathsLower.add(lowerKey);

    if (typeof entry.content !== 'string') {
      return {
        ok: false,
        errorCode: 'BINARY_NUL_CONTENT',
        errorMessage: `File "${cleanPath}" content must be a UTF-8 string.`,
        files: [],
        secretMatches: [],
      };
    }

    if (entry.content.includes('\0')) {
      return {
        ok: false,
        errorCode: 'BINARY_NUL_CONTENT',
        errorMessage: `Blocked NUL byte in "${cleanPath}": checkout-free text changesets reject binary corruption.`,
        files: [],
        secretMatches: [],
      };
    }

    const byteLength = Buffer.byteLength(entry.content, 'utf8');
    if (byteLength > MAX_CHANGESET_FILE_BYTES) {
      return {
        ok: false,
        errorCode: 'FILE_TOO_LARGE',
        errorMessage: `File "${cleanPath}" (${byteLength} bytes) exceeds ${MAX_CHANGESET_FILE_BYTES}-byte changeset ceiling.`,
        files: [],
        secretMatches: [],
      };
    }

    const secrets = detectEmbeddedSecrets(entry.content);
    if (secrets.length > 0) {
      return {
        ok: false,
        errorCode: 'SECRET_LEAK_DETECTED',
        errorMessage: `Blocked commit: embedded credential detected in "${cleanPath}" (${secrets.join(', ')}).`,
        files: [],
        secretMatches: secrets,
      };
    }

    const rawExpected =
      entry.expectedBaseSha === undefined || entry.expectedBaseSha === null
        ? null
        : String(entry.expectedBaseSha).trim() || null;

    validated.push({
      filePath: cleanPath,
      content: entry.content,
      byteLength,
      gitBlobSha1: computeGitBlobSha1(entry.content),
      contentSha256: computeSha256Hex(entry.content),
      expectedBaseSha: rawExpected,
    });
  }

  return {
    ok: true,
    files: validated,
    secretMatches: [],
  };
}

// ---------------------------------------------------------------------------
// 3. Optimistic Concurrency (Compare-And-Swap SHA) & Anti-Doc-Wipe Guards
// ---------------------------------------------------------------------------

function shaMatchesDeterministically(expected: string, actual: string): boolean {
  const exp = expected.trim();
  const act = actual.trim();
  if (!exp || !act) return false;
  if (exp === act) return true;
  // Allow unambiguous >=7-char prefix match ONLY for standard 40-char hex Git SHAs
  const isHex40 = /^[0-9a-f]{40}$/i.test(act);
  const isHexPrefix = /^[0-9a-f]{7,40}$/i.test(exp);
  if (isHex40 && isHexPrefix && act.toLowerCase().startsWith(exp.toLowerCase())) {
    return true;
  }
  return false;
}

/**
 * Compare-And-Swap (CAS) concurrency check:
 * - Updating an existing file REQUIRES `expectedBaseSha` matching `currentSha`.
 * - Passing `expectedBaseSha: 'CREATE_ONLY'` fails with `409` if the file already exists.
 * - Passing a non-CREATE_ONLY `expectedBaseSha` for a file that does NOT exist fails with `409`.
 */
export function evaluateCasShaGuard(
  files: ValidatedChangesetFile[],
  existingByPath: Map<string, ExistingDocStateForGuard>
): CasCheckResult {
  for (const file of files) {
    const existing = existingByPath.get(file.filePath) ?? existingByPath.get(file.filePath.toLowerCase());
    const expected = file.expectedBaseSha;

    if (expected && expected !== 'CREATE_ONLY' && expected.length < 7) {
      return {
        ok: false,
        errorCode: 'CAS_INVALID_BASE_SHA',
        conflictFilePath: file.filePath,
        expectedSha: expected,
        actualSha: existing?.currentSha || '(none)',
        errorMessage: `expectedBaseSha for "${file.filePath}" must be at least 7 characters (or "CREATE_ONLY").`,
      };
    }

    if (existing && existing.exists) {
      if (expected === 'CREATE_ONLY') {
        return {
          ok: false,
          errorCode: 'CAS_CREATE_ONLY_EXISTS',
          conflictFilePath: file.filePath,
          expectedSha: 'CREATE_ONLY',
          actualSha: existing.currentSha,
          errorMessage: `CAS conflict on "${file.filePath}": file already exists at SHA "${existing.currentSha}".`,
        };
      }
      if (!expected) {
        return {
          ok: false,
          errorCode: 'CAS_MISSING_BASE_SHA',
          conflictFilePath: file.filePath,
          expectedSha: '(missing)',
          actualSha: existing.currentSha,
          errorMessage: `Missing expectedBaseSha for existing file "${file.filePath}" (current SHA: "${existing.currentSha}"). Supply expectedBaseSha to prevent blind overwrites.`,
        };
      }
      if (!shaMatchesDeterministically(expected, existing.currentSha)) {
        return {
          ok: false,
          errorCode: 'CAS_SHA_CONFLICT',
          conflictFilePath: file.filePath,
          expectedSha: expected,
          actualSha: existing.currentSha,
          errorMessage: `CAS SHA conflict on "${file.filePath}": expected base "${expected}", but current version is "${existing.currentSha}". Pull latest before retrying.`,
        };
      }
    } else if (expected && expected !== 'CREATE_ONLY') {
      return {
        ok: false,
        errorCode: 'CAS_SHA_CONFLICT',
        conflictFilePath: file.filePath,
        expectedSha: expected,
        actualSha: '(non-existent)',
        errorMessage: `CAS SHA conflict on "${file.filePath}": expected base "${expected}", but file does not exist yet.`,
      };
    }
  }

  return { ok: true };
}

const LAZY_AGENT_PLACEHOLDER_PATTERNS: Array<{ label: string; regex: RegExp }> = [
  { label: 'lazy elision marker ([truncated] / [rest of file])', regex: /\[(?:truncated|rest of (?:file|document|content|doc)|unchanged|omitted|snip)\]/i },
  { label: 'lazy code-elision comment (// ... existing / rest of)', regex: /(?:\/\/|<!--|#)\s*\.\.\.\s*(?:existing|rest of|unchanged|previous|keep)/i },
  { label: 'accidental JS serialization ("undefined" or "null" body)', regex: /^\s*(?:undefined|null|\[object Object\]|NaN)\s*$/ },
  { label: 'bare placeholder stub ("TODO" / "..." / "TBD" only)', regex: /^\s*(?:TODO|TBD|\.{3,}|WIP)\s*$/i },
];

function countMarkdownHeadings(text: string): number {
  const matches = text.match(/^\s*#{1,6}\s+\S+/gm);
  return matches ? matches.length : 0;
}

/**
 * Zero-Data-Loss Doc-Wipe & Truncation Guard:
 * Protects existing project documentation and files from silent truncation, empty wipes,
 * heading destruction, or lazy LLM elision placeholders (`[rest of document]`, `undefined`, etc.).
 *
 * NOTE: Lazy corruption/elision placeholders (`[truncated]`, `undefined`, `[object Object]`)
 * are ALWAYS blocked unless `allowDestructiveShrink && humanConfirmedDestructive` are BOTH true.
 */
export function evaluateDocWipeGuard(
  files: ValidatedChangesetFile[],
  existingByPath: Map<string, ExistingDocStateForGuard>,
  options?: {
    allowDestructiveShrink?: boolean;
    humanConfirmedDestructive?: boolean;
  }
): DocWipeCheckResult {
  const overrideAllowed =
    options?.allowDestructiveShrink === true && options?.humanConfirmedDestructive === true;

  const blockedFiles: DocWipeCheckResult['blockedFiles'] = [];

  for (const file of files) {
    const existing = existingByPath.get(file.filePath) ?? existingByPath.get(file.filePath.toLowerCase());
    const beforeText = existing?.exists ? existing.currentContent : '';
    const afterText = file.content;
    const beforeTrimmed = beforeText.trim();
    const afterTrimmed = afterText.trim();
    const beforeChars = beforeTrimmed.length;
    const afterChars = afterTrimmed.length;
    const beforeHeadings = countMarkdownHeadings(beforeTrimmed);
    const afterHeadings = countMarkdownHeadings(afterTrimmed);

    // 1. Check lazy LLM truncation / serialization corruption even on new files!
    for (const pattern of LAZY_AGENT_PLACEHOLDER_PATTERNS) {
      if (pattern.regex.test(afterText) && !pattern.regex.test(beforeText)) {
        if (!overrideAllowed) {
          blockedFiles.push({
            filePath: file.filePath,
            reason: `Detected ${pattern.label}`,
            beforeChars,
            afterChars,
            retainedRatio: beforeChars > 0 ? Number((afterChars / beforeChars).toFixed(3)) : 0,
            beforeHeadings,
            afterHeadings,
          });
        }
      }
    }

    // 2. Check existing non-trivial document wipe / severe shrink
    if (existing?.exists && beforeChars >= DOC_WIPE_MIN_EXISTING_CHARS && !overrideAllowed) {
      const retainedRatio = afterChars / beforeChars;
      if (afterChars === 0) {
        blockedFiles.push({
          filePath: file.filePath,
          reason: `Attempted to wipe ${beforeChars}-char file to empty content`,
          beforeChars,
          afterChars,
          retainedRatio: 0,
          beforeHeadings,
          afterHeadings,
        });
        continue;
      }

      if (retainedRatio < DOC_WIPE_MAX_SHRINK_RATIO) {
        blockedFiles.push({
          filePath: file.filePath,
          reason: `Document shrank by ${Math.round((1 - retainedRatio) * 100)}% (${beforeChars} -> ${afterChars} chars), exceeding 50% Zero-Data-Loss threshold`,
          beforeChars,
          afterChars,
          retainedRatio: Number(retainedRatio.toFixed(3)),
          beforeHeadings,
          afterHeadings,
        });
        continue;
      }

      if (beforeHeadings >= 3 && afterHeadings < Math.ceil(beforeHeadings * 0.4)) {
        blockedFiles.push({
          filePath: file.filePath,
          reason: `Markdown structure wiped (${beforeHeadings} headings reduced to ${afterHeadings})`,
          beforeChars,
          afterChars,
          retainedRatio: Number(retainedRatio.toFixed(3)),
          beforeHeadings,
          afterHeadings,
        });
      }
    }
  }

  if (blockedFiles.length > 0) {
    const mergedByPath = new Map<string, DocWipeCheckResult['blockedFiles'][number]>();
    for (const item of blockedFiles) {
      const prev = mergedByPath.get(item.filePath);
      if (prev) {
        prev.reason = `${prev.reason}; ${item.reason}`;
      } else {
        mergedByPath.set(item.filePath, { ...item });
      }
    }
    const dedupedBlocked = Array.from(mergedByPath.values());
    return {
      ok: false,
      errorCode: 'DOC_WIPE_GUARD_BLOCKED',
      blockedFiles: dedupedBlocked,
      errorMessage: `Zero-Data-Loss Doc-Wipe Guard blocked ${dedupedBlocked.length} file(s): ${dedupedBlocked
        .map((b) => `${b.filePath} (${b.reason})`)
        .join('; ')}. Pre-write backup remains untouched.`,
    };
  }

  return { ok: true, blockedFiles: [] };
}

// ---------------------------------------------------------------------------
// 4. Deterministic Line Diff Generator & Stats
// ---------------------------------------------------------------------------

export function computeLineDiffStats(beforeText: string, afterText: string): {
  additions: number;
  deletions: number;
  changedLinesOnlyCommentsOrBlank: boolean;
} {
  if (beforeText === afterText) {
    return { additions: 0, deletions: 0, changedLinesOnlyCommentsOrBlank: true };
  }
  const beforeLines = beforeText ? beforeText.replace(/\r\n/g, '\n').split('\n') : [];
  const afterLines = afterText ? afterText.replace(/\r\n/g, '\n').split('\n') : [];

  // Fast prefix/suffix trim + bounded multiset / Myers-lite line comparison so huge files stay O(N)
  let start = 0;
  while (
    start < beforeLines.length &&
    start < afterLines.length &&
    beforeLines[start] === afterLines[start]
  ) {
    start += 1;
  }

  let endBefore = beforeLines.length - 1;
  let endAfter = afterLines.length - 1;
  while (
    endBefore >= start &&
    endAfter >= start &&
    beforeLines[endBefore] === afterLines[endAfter]
  ) {
    endBefore -= 1;
    endAfter -= 1;
  }

  const midBefore = beforeLines.slice(start, endBefore + 1);
  const midAfter = afterLines.slice(start, endAfter + 1);

  // Use exact LCS when product <= 160_000, otherwise linear frequency match
  const changedSamples: string[] = [];
  let additions = 0;
  let deletions = 0;

  if (midBefore.length * midAfter.length <= 160_000) {
    const m = midBefore.length;
    const n = midAfter.length;
    const dp = new Uint16Array((m + 1) * (n + 1));
    const width = n + 1;
    for (let i = m - 1; i >= 0; i -= 1) {
      for (let j = n - 1; j >= 0; j -= 1) {
        if (midBefore[i] === midAfter[j]) {
          dp[i * width + j] = dp[(i + 1) * width + (j + 1)] + 1;
        } else {
          const down = dp[(i + 1) * width + j];
          const right = dp[i * width + (j + 1)];
          dp[i * width + j] = down >= right ? down : right;
        }
      }
    }
    let i = 0;
    let j = 0;
    while (i < m && j < n) {
      if (midBefore[i] === midAfter[j]) {
        i += 1;
        j += 1;
      } else if (dp[(i + 1) * width + j] >= dp[i * width + (j + 1)]) {
        deletions += 1;
        changedSamples.push(midBefore[i]);
        i += 1;
      } else {
        additions += 1;
        changedSamples.push(midAfter[j]);
        j += 1;
      }
    }
    while (i < m) {
      deletions += 1;
      changedSamples.push(midBefore[i]);
      i += 1;
    }
    while (j < n) {
      additions += 1;
      changedSamples.push(midAfter[j]);
      j += 1;
    }
  } else {
    const counts = new Map<string, number>();
    for (const line of midBefore) {
      counts.set(line, (counts.get(line) ?? 0) + 1);
    }
    for (const line of midAfter) {
      const c = counts.get(line) ?? 0;
      if (c > 0) {
        counts.set(line, c - 1);
      } else {
        additions += 1;
        changedSamples.push(line);
      }
    }
    for (const [line, rem] of counts.entries()) {
      if (rem > 0) {
        deletions += rem;
        changedSamples.push(line);
      }
    }
  }

  const isCommentOrBlank = (line: string): boolean => {
    const t = line.trim();
    if (!t) return true;
    return (
      t.startsWith('//') ||
      t.startsWith('/*') ||
      t.startsWith('*') ||
      t.startsWith('*/') ||
      t.startsWith('<!--') ||
      t.endsWith('-->')
    );
  };

  return {
    additions,
    deletions,
    changedLinesOnlyCommentsOrBlank:
      changedSamples.length > 0 && changedSamples.every(isCommentOrBlank),
  };
}

export function generateUnifiedFileDiff(
  filePath: string,
  beforeText: string,
  afterText: string
): string {
  const cleanPath = filePath.replace(/^\/+/, '');
  if (beforeText === afterText) return '';
  const beforeLines = beforeText ? beforeText.replace(/\r\n/g, '\n').split('\n') : [];
  const afterLines = afterText ? afterText.replace(/\r\n/g, '\n').split('\n') : [];

  let start = 0;
  while (
    start < beforeLines.length &&
    start < afterLines.length &&
    beforeLines[start] === afterLines[start]
  ) {
    start += 1;
  }
  let endBefore = beforeLines.length - 1;
  let endAfter = afterLines.length - 1;
  while (
    endBefore >= start &&
    endAfter >= start &&
    beforeLines[endBefore] === afterLines[endAfter]
  ) {
    endBefore -= 1;
    endAfter -= 1;
  }

  const ctxStart = Math.max(0, start - 2);
  const ctxEndBefore = Math.min(beforeLines.length - 1, endBefore + 2);
  const ctxEndAfter = Math.min(afterLines.length - 1, endAfter + 2);

  const out: string[] = [
    `diff --git a/${cleanPath} b/${cleanPath}`,
    `--- a/${cleanPath}`,
    `+++ b/${cleanPath}`,
    `@@ -${ctxStart + 1},${Math.max(0, ctxEndBefore - ctxStart + 1)} +${ctxStart + 1},${Math.max(0, ctxEndAfter - ctxStart + 1)} @@`,
  ];

  for (let i = ctxStart; i < start; i += 1) {
    out.push(` ${beforeLines[i]}`);
  }
  for (let i = start; i <= endBefore; i += 1) {
    out.push(`-${beforeLines[i]}`);
  }
  for (let i = start; i <= endAfter; i += 1) {
    out.push(`+${afterLines[i]}`);
  }
  for (let i = endBefore + 1; i <= ctxEndBefore; i += 1) {
    out.push(` ${beforeLines[i]}`);
  }

  return out.slice(0, 250).join('\n');
}

// ---------------------------------------------------------------------------
// 5. `Antique`-Style Deterministic Intent & Risk Triage Engine ($0.00 Tokens)
// ---------------------------------------------------------------------------

const CRITICAL_SURFACE_RULES: Array<{ surface: string; test: (p: string) => boolean }> = [
  {
    surface: 'Database Schema & Migrations',
    test: (p) =>
      p.startsWith('prisma/') ||
      p.includes('/migrations/') ||
      p.endsWith('.sql') ||
      p.endsWith('.prisma') ||
      p.endsWith('.db'),
  },
  {
    surface: 'Deploy, CI & Runner Infrastructure',
    test: (p) =>
      p.startsWith('deploy/') ||
      p.startsWith('.github/workflows/') ||
      p === 'dockerfile' ||
      p.endsWith('/dockerfile') ||
      p.endsWith('.service') ||
      p.endsWith('.timer') ||
      p.includes('caddyfile') ||
      p.includes('rollout'),
  },
  {
    surface: 'Auth, Security, Permissions & Secrets',
    test: (p) =>
      p.startsWith('.env') ||
      p.includes('secret') ||
      p.includes('auth') ||
      p.includes('security') ||
      p.includes('permission') ||
      p.includes('billing') ||
      p.includes('oauth') ||
      p.includes('vault'),
  },
  {
    surface: 'Dependencies & Build Lockfiles',
    test: (p) =>
      p === 'package.json' ||
      p.endsWith('/package.json') ||
      p.endsWith('bun.lock') ||
      p.endsWith('package-lock.json') ||
      p.endsWith('pnpm-lock.yaml') ||
      p.endsWith('cargo.toml') ||
      p.endsWith('pyproject.toml'),
  },
];

const ROUTINE_BOOKKEEPING_DOC_NAMES = new Set([
  'changelog.md',
  'status.md',
  'state.md',
  'todo.md',
  'notes.md',
  'history.md',
  'progress.md',
]);

const DESTRUCTIVE_DIFF_HAZARDS: Array<{ flag: string; regex: RegExp }> = [
  { flag: 'Destructive SQL statement (DROP / TRUNCATE)', regex: /^\+.*\b(?:DROP\s+TABLE|TRUNCATE\s+TABLE|ALTER\s+TABLE\s+\S+\s+DROP)\b/im },
  { flag: 'Recursive filesystem deletion (rm -rf / rmSync)', regex: /^\+.*(?:\brm\s+-rf\b|\brmSync\s*\([^)]*recursive\s*:\s*true)/m },
  { flag: 'Git force-push or hard-reset pattern', regex: /^\+.*(?:\bgit\s+push\s+--force\b|\bgit\s+reset\s+--hard\b|\bforce\s*:\s*true\b)/m },
  { flag: 'Untrusted GitHub pull_request_target trigger on runner', regex: /^\+.*\bpull_request_target\b/m },
  { flag: 'Unfiltered Prisma deleteMany({}) wipe', regex: /^\+.*\.deleteMany\s*\(\s*(?:\{\s*\})?\s*\)/m },
];

export function extractDiffStatsAndFiles(diffText: string | null | undefined): {
  files: string[];
  additions: number;
  deletions: number;
  onlyCommentsOrWhitespace: boolean;
} {
  if (!diffText || !diffText.trim()) {
    return { files: [], additions: 0, deletions: 0, onlyCommentsOrWhitespace: false };
  }

  const filesSet = new Set<string>();
  let additions = 0;
  let deletions = 0;
  const changedLines: string[] = [];

  const lines = diffText.replace(/\r\n/g, '\n').split('\n');
  for (const line of lines) {
    if (line.startsWith('diff --git ')) {
      const match = line.match(/^diff --git a\/(.+?) b\/(.+)$/);
      if (match?.[2]) filesSet.add(match[2].trim());
      continue;
    }
    if (line.startsWith('+++ b/')) {
      const p = line.slice('+++ b/'.length).trim();
      if (p && p !== '/dev/null') filesSet.add(p);
      continue;
    }
    if (line.startsWith('--- ') || line.startsWith('+++ ') || line.startsWith('@@ ')) {
      continue;
    }
    if (line.startsWith('+')) {
      additions += 1;
      changedLines.push(line.slice(1));
    } else if (line.startsWith('-')) {
      deletions += 1;
      changedLines.push(line.slice(1));
    }
  }

  const isCommentOrBlank = (raw: string): boolean => {
    const t = raw.trim();
    if (!t) return true;
    return (
      t.startsWith('//') ||
      t.startsWith('/*') ||
      t.startsWith('*') ||
      t.startsWith('*/') ||
      t.startsWith('<!--')
    );
  };

  return {
    files: Array.from(filesSet),
    additions,
    deletions,
    onlyCommentsOrWhitespace:
      changedLines.length > 0 && changedLines.every(isCommentOrBlank),
  };
}

function isDocPath(lowerPath: string): boolean {
  return (
    lowerPath.endsWith('.md') ||
    lowerPath.endsWith('.mdx') ||
    lowerPath.endsWith('.txt') ||
    lowerPath.endsWith('.rst') ||
    lowerPath.startsWith('docs/')
  );
}

/**
 * Deterministic `Antique`-style Intent & Risk Classifier ($0.00 LLM tokens).
 * Evaluates paths, diff hunks, hazards, title, and check state so humans only
 * review intent on consequential changes while low-risk bookkeeping collapses cleanly.
 */
export function classifyChangesetIntentAndRisk(input: {
  title: string;
  kind?: 'pull_request' | 'issue' | 'changeset';
  bodyMarkdown?: string;
  diffText?: string | null;
  touchedFiles?: string[];
  labels?: string[];
  checksStatus?: string;
}): IntentTriageVerdict {
  const parsedDiff = extractDiffStatsAndFiles(input.diffText);
  const explicitFiles = (input.touchedFiles ?? [])
    .map((f) => String(f || '').trim().replace(/^\/+/, ''))
    .filter(Boolean);
  const touchedFiles = Array.from(new Set([...explicitFiles, ...parsedDiff.files]));

  const touchedSurfacesSet = new Set<string>();
  const hazardFlags: string[] = [];

  // 1. Check critical path surfaces
  let hasCriticalPath = false;
  let hasExecutableCodePath = false;
  let allFilesAreDocs = touchedFiles.length > 0;
  let allFilesAreRoutineBookkeepingDocs = touchedFiles.length > 0;

  for (const file of touchedFiles) {
    const lower = file.toLowerCase();
    const baseName = lower.split('/').pop() || lower;

    let matchedCritical = false;
    for (const rule of CRITICAL_SURFACE_RULES) {
      if (rule.test(lower)) {
        touchedSurfacesSet.add(rule.surface);
        hasCriticalPath = true;
        matchedCritical = true;
      }
    }

    if (!isDocPath(lower)) {
      allFilesAreDocs = false;
      allFilesAreRoutineBookkeepingDocs = false;
      if (!matchedCritical) {
        hasExecutableCodePath = true;
        if (lower.endsWith('.xml') || lower.includes('macros') || lower.includes('wares')) {
          touchedSurfacesSet.add('Game Mod Data / XML Macros');
        } else if (lower.includes('.test.') || lower.includes('.spec.')) {
          touchedSurfacesSet.add('Automated Test Suite');
        } else {
          touchedSurfacesSet.add('Executable Application Logic');
        }
      }
    } else {
      touchedSurfacesSet.add('Project Documentation');
      if (!ROUTINE_BOOKKEEPING_DOC_NAMES.has(baseName)) {
        allFilesAreRoutineBookkeepingDocs = false;
      }
    }
  }

  // 2. Check diff content hazards & secret leaks
  const diffStr = input.diffText || '';
  if (diffStr) {
    for (const hazard of DESTRUCTIVE_DIFF_HAZARDS) {
      if (hazard.regex.test(diffStr)) {
        hazardFlags.push(hazard.flag);
      }
    }
    const leakedSecrets = detectEmbeddedSecrets(diffStr);
    if (leakedSecrets.length > 0) {
      hazardFlags.push(`Secret pattern in diff (${leakedSecrets.join(', ')})`);
    }
  }

  // 3. Mass deletion / doc-wipe hazard in diff
  if (
    parsedDiff.deletions >= 40 &&
    parsedDiff.deletions > parsedDiff.additions * 2
  ) {
    hazardFlags.push(
      `High deletion skew (-${parsedDiff.deletions} / +${parsedDiff.additions} lines)`
    );
  }

  // 4. Failing CI check hazard
  if (input.checksStatus === 'failing') {
    hazardFlags.push('CI checks failing');
  }

  // 5. Title/label semantic fallback when an Issue or PR has no explicit file list yet
  const titleLower = String(input.title || '').toLowerCase();
  const labelsLower = (input.labels ?? []).map((l) => String(l).toLowerCase());
  const mentionsCriticalKeyword =
    /\b(?:migration|schema|security|secret|auth|oauth|deploy|rollout|runner|billing|cve|drop\s+table|wipe)\b/.test(
      titleLower
    ) || labelsLower.some((l) => ['security', 'critical', 'breaking', 'migration'].includes(l));

  const isExplicitChoreOrTypo =
    /^(?:chore|docs|style|ci|build)?(?:\([^)]+\))?:\s*(?:fix typo|typo|update changelog|bump status|bookkeeping|sync log|format|lint comment)/i.test(
      input.title.trim()
    ) || labelsLower.every((l) => ['bookkeeping', 'chore', 'auto-sync', 'typo'].includes(l)) && labelsLower.length > 0;

  let riskTier: IntentRiskTier;
  let intentCategory: IntentCategory;

  if (hazardFlags.length > 0 || hasCriticalPath || (touchedFiles.length === 0 && mentionsCriticalKeyword)) {
    riskTier = 'critical_surface';
    intentCategory = hazardFlags.length > 0 ? 'destructive_or_hazard' : 'infrastructure_or_security';
    if (touchedSurfacesSet.size === 0) {
      touchedSurfacesSet.add('Security / Infrastructure Surface');
    }
  } else if (hasExecutableCodePath) {
    // Comment-only code diff with zero hazards can collapse as routine bookkeeping!
    if (
      parsedDiff.onlyCommentsOrWhitespace &&
      parsedDiff.additions + parsedDiff.deletions <= 30
    ) {
      riskTier = 'routine_bookkeeping';
      intentCategory = 'bookkeeping';
    } else {
      riskTier = 'executable_logic';
      intentCategory = 'feature_or_fix';
    }
  } else if (allFilesAreDocs) {
    const totalChurn = parsedDiff.additions + parsedDiff.deletions;
    if (
      (allFilesAreRoutineBookkeepingDocs && parsedDiff.deletions <= 15 && totalChurn <= 60) ||
      (totalChurn > 0 && totalChurn <= 12 && parsedDiff.deletions <= 6 && isExplicitChoreOrTypo)
    ) {
      riskTier = 'routine_bookkeeping';
      intentCategory = 'bookkeeping';
    } else {
      riskTier = 'docs_architecture';
      intentCategory = 'documentation';
    }
  } else {
    // No touchedFiles or diff provided (e.g. plain issue or metadata-only PR)
    if (isExplicitChoreOrTypo) {
      riskTier = 'routine_bookkeeping';
      intentCategory = 'bookkeeping';
      touchedSurfacesSet.add('Routine Bookkeeping');
    } else if (/^(?:docs|doc)(?:\([^)]+\))?:/i.test(input.title.trim())) {
      riskTier = 'docs_architecture';
      intentCategory = 'documentation';
      touchedSurfacesSet.add('Project Documentation');
    } else {
      riskTier = 'executable_logic';
      intentCategory = 'feature_or_fix';
      touchedSurfacesSet.add('Application / Workflow Intent');
    }
  }

  const autoCollapsible = riskTier === 'routine_bookkeeping' && hazardFlags.length === 0;
  const requiresHumanApproval =
    riskTier === 'critical_surface' || riskTier === 'executable_logic';

  const touchedSurfaces = Array.from(touchedSurfacesSet);
  const churnPhrase =
    parsedDiff.additions + parsedDiff.deletions > 0
      ? ` (+${parsedDiff.additions} / -${parsedDiff.deletions} lines across ${Math.max(1, touchedFiles.length)} file${touchedFiles.length === 1 ? '' : 's'})`
      : touchedFiles.length > 0
        ? ` (${touchedFiles.length} file${touchedFiles.length === 1 ? '' : 's'})`
        : '';

  let plainIntentSummary: string;
  if (riskTier === 'critical_surface') {
    const why =
      hazardFlags.length > 0
        ? hazardFlags.join('; ')
        : `Touches ${touchedSurfaces.join(', ')}`;
    plainIntentSummary = `Mandatory human sign-off: ${why}${churnPhrase}.`;
  } else if (riskTier === 'executable_logic') {
    plainIntentSummary = `Executable behavior change in ${touchedSurfaces.join(', ')}${churnPhrase} — review intent before landing.`;
  } else if (riskTier === 'docs_architecture') {
    plainIntentSummary = `Documentation / architecture update${churnPhrase} — safe from runtime breakage, verify spec accuracy.`;
  } else {
    plainIntentSummary = `Low-risk bookkeeping${churnPhrase} — safe to auto-collapse.`;
  }

  return {
    riskTier,
    intentCategory,
    autoCollapsible,
    requiresHumanApproval,
    touchedFiles,
    touchedSurfaces,
    hazardFlags,
    additions: parsedDiff.additions,
    deletions: parsedDiff.deletions,
    plainIntentSummary,
  };
}

const RISK_SORT_WEIGHT: Record<IntentRiskTier, number> = {
  critical_surface: 0,
  executable_logic: 1,
  docs_architecture: 2,
  routine_bookkeeping: 3,
};

export function buildIntentTriageDigest(items: TriageInputItem[]): IntentTriageDigest {
  const triaged: TriagedChangeItem[] = items
    .map((item) => ({
      ...item,
      triage: classifyChangesetIntentAndRisk({
        title: item.title,
        kind: item.kind,
        bodyMarkdown: item.bodyMarkdown,
        diffText: item.diffText,
        touchedFiles: item.touchedFiles,
        labels: item.labels,
        checksStatus: item.checksStatus,
      }),
    }))
    .sort((a, b) => {
      const wDiff = RISK_SORT_WEIGHT[a.triage.riskTier] - RISK_SORT_WEIGHT[b.triage.riskTier];
      if (wDiff !== 0) return wDiff;
      return b.updatedAt.localeCompare(a.updatedAt);
    });

  const needsReviewItems = triaged.filter((t) => !t.triage.autoCollapsible);
  const routineCollapsedItems = triaged.filter((t) => t.triage.autoCollapsible);

  const criticalCount = triaged.filter((t) => t.triage.riskTier === 'critical_surface').length;
  const executableLogicCount = triaged.filter((t) => t.triage.riskTier === 'executable_logic').length;
  const docsArchitectureCount = triaged.filter((t) => t.triage.riskTier === 'docs_architecture').length;
  const routineBookkeepingCount = routineCollapsedItems.length;
  const totalCount = triaged.length;
  const collapsedNoisePercent =
    totalCount > 0 ? Math.round((routineBookkeepingCount / totalCount) * 100) : 0;

  return {
    totalCount,
    criticalCount,
    executableLogicCount,
    docsArchitectureCount,
    routineBookkeepingCount,
    collapsedNoisePercent,
    needsReviewItems,
    routineCollapsedItems,
    allTriagedItems: triaged,
  };
}

// ---------------------------------------------------------------------------
// 6. Repo-Scoped `Superfan` Watcher Isolation & Deterministic Health Sweep
// ---------------------------------------------------------------------------

/**
 * Enforces strict single-repository isolation for a Superfan agent profile.
 * A Superfan configured for `KennyG1990/X4_Forge` is deterministically blocked (`403`)
 * from inspecting or mutating `KennyG1990/Deckwright` or any wildcard.
 */
export function assertSuperfanRepoBoundary(
  superfanRepoFullName: string,
  targetRepoInput: string
): { allowed: boolean; statusCode: 200 | 400 | 403; normalizedRepo: string | null; reason: string | null } {
  const configured = normalizeGitHubRepoInput(superfanRepoFullName);
  const requested = normalizeGitHubRepoInput(targetRepoInput);
  if (!configured || !requested) {
    return {
      allowed: false,
      statusCode: 400,
      normalizedRepo: null,
      reason: 'Invalid repository identifier (expected owner/repo).',
    };
  }
  if (configured.fullName.toLowerCase() !== requested.fullName.toLowerCase()) {
    return {
      allowed: false,
      statusCode: 403,
      normalizedRepo: requested.fullName,
      reason: `REPO_SCOPE_VIOLATION: Superfan locked to "${configured.fullName}" cannot access "${requested.fullName}".`,
    };
  }
  return {
    allowed: true,
    statusCode: 200,
    normalizedRepo: configured.fullName,
    reason: null,
  };
}

export function evaluateSuperfanSweep(input: {
  superfanName: string;
  repoFullName: string;
  watchedPaths: string[];
  mirroredDocs: SuperfanMirroredDocInput[];
  triageItems: TriageInputItem[];
  workflowSignals: SuperfanWorkflowSignalInput[];
}): SuperfanSweepVerdict {
  const targetRepoLower = input.repoFullName.trim().toLowerCase();

  // Strictly filter every signal to this Superfan's locked repo only!
  const repoDocs = input.mirroredDocs.filter(
    (d) => d.repoFullName.trim().toLowerCase() === targetRepoLower
  );
  const repoTriage = buildIntentTriageDigest(
    input.triageItems.filter(
      (i) =>
        i.repoFullName.trim().toLowerCase() === targetRepoLower &&
        i.state !== 'closed' &&
        i.state !== 'merged'
    )
  );
  const repoWorkflows = input.workflowSignals.filter(
    (w) => w.repoFullName.trim().toLowerCase() === targetRepoLower
  );

  const findings: SuperfanFinding[] = [];
  let healthyDocsCount = 0;

  if (repoDocs.length === 0) {
    findings.push({
      severity: 'warning',
      code: 'NO_MIRRORED_DOCS',
      target: input.repoFullName,
      message: `No mirrored documentation pages exist yet for ${input.repoFullName}.`,
    });
  }

  for (const doc of repoDocs) {
    const trimmed = (doc.rawMarkdown || '').trim();
    if (trimmed.length < 40) {
      findings.push({
        severity: 'critical',
        code: 'TRUNCATED_OR_EMPTY_DOC',
        target: doc.filePath,
        message: `Mirrored doc "${doc.filePath}" is dangerously short (${trimmed.length} chars) — possible truncation.`,
      });
      continue;
    }
    if (!doc.sha || !doc.sha.trim()) {
      findings.push({
        severity: 'warning',
        code: 'MISSING_DOC_SHA',
        target: doc.filePath,
        message: `Mirrored doc "${doc.filePath}" is missing a content SHA anchor for CAS protection.`,
      });
      continue;
    }
    if (countMarkdownHeadings(trimmed) === 0 && doc.docKind === 'markdown') {
      findings.push({
        severity: 'warning',
        code: 'MISSING_MARKDOWN_HEADINGS',
        target: doc.filePath,
        message: `Mirrored doc "${doc.filePath}" has zero Markdown headings.`,
      });
      continue;
    }
    healthyDocsCount += 1;
  }

  // Check watched path coverage (e.g. README.md)
  for (const watched of input.watchedPaths) {
    const cleanWatched = watched.trim().replace(/^\/+/, '');
    if (!cleanWatched || cleanWatched.endsWith('/')) continue;
    const exists = repoDocs.some(
      (d) => d.filePath.toLowerCase() === cleanWatched.toLowerCase()
    );
    if (!exists && repoDocs.length > 0 && !repoDocs.every((d) => d.docKind === 'overview')) {
      findings.push({
        severity: 'info',
        code: 'WATCHED_DOC_UNMIRRORED',
        target: cleanWatched,
        message: `Watched path "${cleanWatched}" is not yet mirrored into Folio for ${input.repoFullName}.`,
      });
    }
  }

  // Check pending critical & executable-logic changes
  for (const crit of repoTriage.needsReviewItems) {
    if (crit.triage.riskTier === 'critical_surface') {
      findings.push({
        severity: 'critical',
        code: 'CRITICAL_CHANGE_AWAITING_HUMAN',
        target: crit.number ? `#${crit.number}` : crit.id,
        message: `${crit.title} — ${crit.triage.plainIntentSummary}`,
      });
    } else if (crit.triage.riskTier === 'executable_logic') {
      findings.push({
        severity: 'warning',
        code: 'LOGIC_CHANGE_AWAITING_REVIEW',
        target: crit.number ? `#${crit.number}` : crit.id,
        message: `${crit.title} — ${crit.triage.plainIntentSummary}`,
      });
    }
  }

  // Check CI / Self-Hosted Runner safety (T10 untrusted PR trigger on self-hosted runner)
  let failingWorkflowsCount = 0;
  for (const wf of repoWorkflows) {
    const usesSelfHosted = wf.runnerLabels.some((l) => l.toLowerCase().includes('self-hosted'));
    if (wf.hasUntrustedPrTrigger && usesSelfHosted) {
      findings.push({
        severity: 'critical',
        code: 'T10_UNTRUSTED_PR_ON_SELF_HOSTED',
        target: wf.workflowPath,
        message: `Workflow "${wf.workflowName}" exposes a self-hosted runner to pull_request_target.`,
      });
    }
    if (wf.latestConclusion === 'failure' || wf.latestConclusion === 'timed_out') {
      failingWorkflowsCount += 1;
      findings.push({
        severity: 'warning',
        code: 'WORKFLOW_FAILING',
        target: wf.workflowPath,
        message: `Workflow "${wf.workflowName}" last finished with "${wf.latestConclusion}".`,
      });
    }
  }

  const hasCritical = findings.some((f) => f.severity === 'critical');
  const hasWarning = findings.some((f) => f.severity === 'warning');
  const healthStatus: SuperfanSweepVerdict['healthStatus'] = hasCritical
    ? 'critical'
    : hasWarning
      ? 'attention'
      : 'nominal';

  const summaryLine = `${input.repoFullName} [${healthStatus.toUpperCase()}]: ${healthyDocsCount}/${repoDocs.length} docs verified · ${repoTriage.criticalCount} critical & ${repoTriage.executableLogicCount} logic changes awaiting review · ${repoTriage.routineBookkeepingCount} routine items collapsed · ${failingWorkflowsCount} failing workflow(s).`;

  return {
    repoFullName: input.repoFullName,
    healthStatus,
    docsCheckedCount: repoDocs.length,
    healthyDocsCount,
    criticalPendingCount: repoTriage.criticalCount,
    logicPendingCount: repoTriage.executableLogicCount,
    routineCollapsedCount: repoTriage.routineBookkeepingCount,
    failingWorkflowsCount,
    findings,
    summaryLine,
  };
}
