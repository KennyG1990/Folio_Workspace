import type { AgentThreadRecord, AutoTagSuggestion } from '../types/notion';

export const CANONICAL_HANDOFF_TAGS = [
  'Blocker',
  'Refactor',
  'Documentation',
  'Security',
  'Performance',
  'Bugfix',
  'Infrastructure',
  'API/MCP',
] as const;

export type CanonicalHandoffTag = (typeof CANONICAL_HANDOFF_TAGS)[number];

interface TagRule {
  tag: CanonicalHandoffTag;
  reason: string;
  /** Exact kind boost when thread kind matches */
  kindBoost?: string[];
  /** Weighted terms/regex patterns */
  patterns: Array<{ label: string; regex: RegExp; weight: number }>;
}

const TAG_RULES: TagRule[] = [
  {
    tag: 'Blocker',
    reason: 'Blocks downstream progress, release, or requires urgent sign-off',
    kindBoost: ['blocker'],
    patterns: [
      { label: 'blocker', regex: /\bblock(?:er|ed|ing|s)?\b/i, weight: 0.55 },
      { label: 'race condition', regex: /\brace\s*condition|\brace\b/i, weight: 0.45 },
      { label: 'deadlock', regex: /\bdeadlock|migration\s+lock|lock\s+contention\b/i, weight: 0.5 },
      { label: 'cannot proceed', regex: /\bcannot\s+(?:proceed|merge|deploy)|stuck|halted|urgent\b/i, weight: 0.4 },
      { label: 'regression', regex: /\bregression|breaking\s+change|outage|crash(?:es|ing|ed)?\b/i, weight: 0.4 },
      { label: 'sign-off needed', regex: /\bsign-?off|waiting\s+on|unblock\b/i, weight: 0.3 },
    ],
  },
  {
    tag: 'Refactor',
    reason: 'Restructures modules, cleans technical debt, or simplifies architecture',
    patterns: [
      { label: 'refactor', regex: /\brefactor(?:ing|ed|s)?\b/i, weight: 0.65 },
      { label: 'cleanup', regex: /\bclean\s?up|tech(?:nical)?\s+debt|decouple|dedup(?:e|licate)?\b/i, weight: 0.42 },
      { label: 'extract / modularize', regex: /\bextract(?:ing|ed)?\s+(?:module|hook|helper|component)|modulariz/i, weight: 0.45 },
      { label: 'simplify / rename', regex: /\bsimplif(?:y|ying)|restructur(?:e|ing)|consolidat(?:e|ing)|deprecat(?:e|ed)\b/i, weight: 0.35 },
      { label: 'architecture', regex: /\barchitecture|abstraction|idiomatic|split\s+into\b/i, weight: 0.25 },
    ],
  },
  {
    tag: 'Documentation',
    reason: 'Covers specs, RFCs, READMEs, runbooks, onboarding guides, or API docs',
    kindBoost: ['note'],
    patterns: [
      { label: 'documentation', regex: /\bdoc(?:s|umentation|umenting|umented)?\b/i, weight: 0.6 },
      { label: 'readme / guide', regex: /\breadme|runbook|guide|walkthrough|onboarding|changelog\b/i, weight: 0.5 },
      { label: 'rfc / spec', regex: /\brfc\b|\bspec(?:ification)?\b|wiki|adr\b|comment(?:s|ary)?\b/i, weight: 0.38 },
      { label: 'llms.txt / openapi', regex: /\bllms\.txt|openapi|jsdoc|example(?:s)?\s+usage\b/i, weight: 0.45 },
      { label: 'markdown file', regex: /\.md\b|docs\//i, weight: 0.3 },
    ],
  },
  {
    tag: 'Security',
    reason: 'Touches encryption, authentication, secrets, PII anonymization, or access control',
    patterns: [
      { label: 'security / audit', regex: /\bsecur(?:ity|e|ing)|vulnerabilit|cve\b|xss|csrf|ssrf|injection\b/i, weight: 0.55 },
      { label: 'encryption / e2ee', regex: /\be2ee|aes-?256|encrypt(?:ion|ed)?|decrypt|key\s+rotation|cipher/i, weight: 0.5 },
      { label: 'pii / secrets', regex: /\bpii\b|anonymiz(?:e|ation)|bearer\s+token|secret(?:s)?|passcode|oauth|rbac\b/i, weight: 0.48 },
      { label: 'privacy / vault', regex: /\bprivacy|vault|permission(?:s)?|origin\s+check|rate\s*limit\b/i, weight: 0.35 },
    ],
  },
  {
    tag: 'Performance',
    reason: 'Addresses latency, compaction, memory footprint, caching, or throughput',
    patterns: [
      { label: 'performance / latency', regex: /\bperf(?:ormance)?|latenc(?:y|ies)|throughput|benchmark\b/i, weight: 0.55 },
      { label: 'compaction / scaling', regex: /\bcompaction|linearly|o\(n|memory\s+leak|heap|wal_checkpoint|index(?:ing)?\b/i, weight: 0.45 },
      { label: 'slow / optimize', regex: /\bslow(?:er|down)?|optimi(?:ze|zation|zing)|cache|bottleneck|p95|ms\b/i, weight: 0.35 },
    ],
  },
  {
    tag: 'Bugfix',
    reason: 'Resolves a defect, focus issue, crash, or incorrect runtime behavior',
    kindBoost: ['friction', 'issue'],
    patterns: [
      { label: 'bug / fix', regex: /\bbug(?:fix)?|fix(?:es|ed|ing)?\/|\bfix\s+(?:the|a|for)\b|broken|defect\b/i, weight: 0.45 },
      { label: 'repro / failure', regex: /\brepro(?:duce|ducing)?|stack\s*trace|exception|error\s+report|steals\s+focus|flicker\b/i, weight: 0.42 },
      { label: 'edge case', regex: /\bedge\s+case|flaky|fail(?:s|ed|ing|ure)?|mismatch|stale\b/i, weight: 0.3 },
    ],
  },
  {
    tag: 'Infrastructure',
    reason: 'Involves database migrations, CI/CD, SQLite/Postgres, WebSockets, or storage layers',
    patterns: [
      { label: 'database / prisma', regex: /\bprisma|sqlite|postgres|cloud\s*sql|migration|schema\.prisma|wal\b/i, weight: 0.48 },
      { label: 'websocket / sync', regex: /\bwebsocket|\/ws\/|crdt|indexeddb|sync\/push|outbox|broadcastchannel\b/i, weight: 0.42 },
      { label: 'ci / deploy / docker', regex: /\bci\/cd|github\s+actions|docker|vps|s3|r2|backup|deploy(?:ment)?\b/i, weight: 0.45 },
    ],
  },
  {
    tag: 'API/MCP',
    reason: 'Modifies REST endpoints, MCP tools, webhooks, or external agent contracts',
    patterns: [
      { label: 'mcp / tool', regex: /\bmcp\b|json-?rpc|tools\/call|agent\s+contract|api\s+registry\b/i, weight: 0.55 },
      { label: 'api route', regex: /\/api\/[a-z0-9/_-]+|endpoint(?:s)?|webhook(?:s)?|payload|rest\s+api\b/i, weight: 0.42 },
      { label: 'discord / github api', regex: /\bdiscord\s+bot|github\s+api|oauth\s+scope/i, weight: 0.35 },
    ],
  },
];

export interface AutoTagScanInput {
  title?: string | null;
  summary?: string | null;
  kind?: string | null;
  priority?: string | null;
  reproSteps?: string | null;
  acceptanceCriteria?: string | null;
  gitBranch?: string | null;
  filePaths?: string[] | null;
  messages?: string[] | null;
}

/**
 * Normalize and sanitize a list of tags into unique, bounded strings.
 */
export function normalizeThreadTags(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of raw) {
    if (typeof item !== 'string') continue;
    const cleaned = item.trim().replace(/\s+/g, ' ').slice(0, 32);
    if (!cleaned) continue;
    // Match canonical casing when possible
    const canonical = CANONICAL_HANDOFF_TAGS.find(
      (c) => c.toLowerCase() === cleaned.toLowerCase()
    );
    const finalLabel = canonical ?? cleaned;
    const key = finalLabel.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(finalLabel);
    if (out.length >= 8) break;
  }
  return out;
}

/**
 * Scan handoff thread fields and message transcripts to suggest relevant categories
 * such as Blocker, Refactor, Documentation, Security, Performance, Bugfix, Infrastructure, API/MCP.
 */
export function suggestHandoffTags(
  input: AutoTagScanInput,
  options?: { maxSuggestions?: number; minConfidence?: number }
): AutoTagSuggestion[] {
  const maxSuggestions = options?.maxSuggestions ?? 4;
  const minConfidence = options?.minConfidence ?? 0.32;

  const titleText = (input.title || '').trim();
  const bodySegments = [
    input.summary || '',
    input.reproSteps || '',
    input.acceptanceCriteria || '',
    input.gitBranch || '',
    ...(input.filePaths ?? []),
    ...(input.messages ?? []),
  ]
    .map((s) => s.trim())
    .filter(Boolean);

  const combinedBody = bodySegments.join('\n');
  const fullText = `${titleText}\n${combinedBody}`.trim();

  if (!fullText && !input.kind) {
    return [];
  }

  const kind = (input.kind || '').toLowerCase();
  const priority = (input.priority || '').toLowerCase();

  const scored: AutoTagSuggestion[] = [];

  for (const rule of TAG_RULES) {
    let score = 0;
    const matchedTerms: string[] = [];

    if (rule.kindBoost && rule.kindBoost.includes(kind)) {
      score += kind === 'blocker' ? 0.55 : 0.25;
      matchedTerms.push(`kind:${kind}`);
    }

    if (rule.tag === 'Blocker' && priority === 'critical') {
      score += 0.2;
      matchedTerms.push('priority:critical');
    }

    for (const p of rule.patterns) {
      const hitTitle = titleText.length > 0 && p.regex.test(titleText);
      const hitBody = combinedBody.length > 0 && p.regex.test(combinedBody);
      if (hitTitle || hitBody) {
        // Title matches carry extra signal weight
        score += hitTitle ? p.weight * 1.25 : p.weight;
        matchedTerms.push(p.label);
      }
    }

    if (score >= minConfidence) {
      const confidence = Math.min(0.99, Math.round(score * 100) / 100);
      scored.push({
        tag: rule.tag,
        confidence,
        matchedTerms: Array.from(new Set(matchedTerms)).slice(0, 4),
        reason: rule.reason,
      });
    }
  }

  scored.sort((a, b) => b.confidence - a.confidence || a.tag.localeCompare(b.tag));
  return scored.slice(0, maxSuggestions);
}

export type ThreadSortMode = 'recent' | 'priority' | 'tag' | 'status';

const PRIORITY_RANK: Record<string, number> = {
  critical: 0,
  high: 1,
  medium: 2,
  low: 3,
};

const STATUS_RANK: Record<string, number> = {
  blocked: 0,
  open: 1,
  claimed: 2,
  resolved: 3,
};

/**
 * Filter threads by category tag and sort cleanly for board triage.
 */
export function filterAndSortThreads(
  threads: AgentThreadRecord[],
  options: { tagFilter?: string; sortBy?: ThreadSortMode }
): AgentThreadRecord[] {
  const tagFilter = (options.tagFilter || 'all').trim().toLowerCase();
  const sortBy = options.sortBy || 'recent';

  const filtered =
    tagFilter === 'all' || !tagFilter
      ? [...threads]
      : threads.filter((t) =>
          (t.tags ?? []).some((tag) => tag.toLowerCase() === tagFilter)
        );

  filtered.sort((a, b) => {
    if (sortBy === 'priority') {
      const diff = (PRIORITY_RANK[a.priority] ?? 9) - (PRIORITY_RANK[b.priority] ?? 9);
      if (diff !== 0) return diff;
    } else if (sortBy === 'status') {
      const diff = (STATUS_RANK[a.status] ?? 9) - (STATUS_RANK[b.status] ?? 9);
      if (diff !== 0) return diff;
    } else if (sortBy === 'tag') {
      const tagA = (a.tags?.[0] || 'zzz').toLowerCase();
      const tagB = (b.tags?.[0] || 'zzz').toLowerCase();
      if (tagA !== tagB) return tagA.localeCompare(tagB);
    }
    return Date.parse(b.updatedAt) - Date.parse(a.updatedAt);
  });

  return filtered;
}
