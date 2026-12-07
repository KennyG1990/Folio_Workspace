/**
 * Pure deterministic GitHub -> Folio Notion-Style Auto-Mirror Engine
 *
 * Zero LLM tokens required for mirroring: parses repo identifiers safely,
 * filters mirrorable Markdown docs, formats GitHub repository files and live
 * issue/PR/release summaries into clean Notion-style Folio documents, and
 * schedules background polling intervals deterministically.
 */

export interface NormalizedGitHubRepo {
  owner: string;
  repo: string;
  fullName: string;
}

const VALID_GH_SEGMENT = /^[A-Za-z0-9_.-]{1,100}$/;

/**
 * Safely parses `owner/repo` or `https://github.com/owner/repo(.git)` into
 * validated GitHub path segments (preventing path traversal or SSRF injection).
 */
export function normalizeGitHubRepoInput(input: string): NormalizedGitHubRepo | null {
  const trimmed = String(input || '').trim();
  if (!trimmed) return null;

  let cleaned = trimmed;
  if (/^https?:\/\//i.test(cleaned)) {
    try {
      const parsed = new URL(cleaned);
      if (parsed.hostname.toLowerCase() !== 'github.com' && parsed.hostname.toLowerCase() !== 'www.github.com') {
        return null;
      }
      cleaned = parsed.pathname.replace(/^\/+/, '');
    } catch {
      return null;
    }
  } else if (cleaned.startsWith('github.com/')) {
    cleaned = cleaned.slice('github.com/'.length);
  }

  cleaned = cleaned.replace(/\.git$/i, '').replace(/\/+$/, '');
  const parts = cleaned.split('/').filter(Boolean);
  if (parts.length < 2) return null;

  const owner = parts[0];
  const repo = parts[1];
  if (
    !VALID_GH_SEGMENT.test(owner) ||
    !VALID_GH_SEGMENT.test(repo) ||
    owner === '.' ||
    owner === '..' ||
    repo === '.' ||
    repo === '..'
  ) {
    return null;
  }

  return { owner, repo, fullName: `${owner}/${repo}` };
}

const ROOT_ALLOWLIST_FILES = new Set([
  'readme.md',
  'changelog.md',
  'architecture.md',
  'contributing.md',
  'roadmap.md',
  'status.md',
  'state.md',
  'todo.md',
  'notes.md',
  'agents.md',
  'claude.md',
]);

const IGNORED_PATH_SEGMENTS = [
  'node_modules/',
  '.git/',
  'dist/',
  'build/',
  'vendor/',
  '.next/',
  'coverage/',
];

/**
 * Determines whether a Git tree path should be automatically mirrored into
 * Folio's Notion-style documentation view.
 */
export function isMirrorableMarkdownPath(filePath: string, docsPath = 'docs'): boolean {
  const normalized = filePath.replace(/^\/+/, '').trim();
  if (!normalized || normalized.includes('..')) return false;

  const lower = normalized.toLowerCase();
  if (!lower.endsWith('.md') && !lower.endsWith('.mdx')) return false;
  if (IGNORED_PATH_SEGMENTS.some((seg) => lower.includes(seg))) return false;

  // Always include key root engineering docs
  if (!normalized.includes('/') && ROOT_ALLOWLIST_FILES.has(lower)) {
    return true;
  }

  const configuredPrefixes = docsPath
    .split(',')
    .map((p) => p.trim().replace(/^\/+|\/+$/g, '').toLowerCase())
    .filter(Boolean);

  if (configuredPrefixes.includes('*') || configuredPrefixes.includes('.')) {
    return true;
  }

  // Always check `docs/` plus any user-configured folders
  const prefixes = Array.from(new Set(['docs', ...configuredPrefixes]));
  return prefixes.some((prefix) => lower.startsWith(`${prefix}/`) || lower === prefix);
}

/**
 * Extracts a clean human-readable Notion page title from a Markdown file.
 */
export function extractDocTitleFromMarkdown(filePath: string, rawMarkdown: string): string {
  const h1Match = rawMarkdown.match(/^\s*#\s+(.+?)\s*$/m);
  if (h1Match && h1Match[1].trim().length > 0) {
    return h1Match[1].trim().slice(0, 140);
  }
  const base = filePath.split('/').pop() || filePath;
  return base
    .replace(/\.(md|mdx)$/i, '')
    .replace(/[-_]+/g, ' ')
    .replace(/\b\w/g, (c) => c.toUpperCase())
    .slice(0, 140);
}

export interface FormatMirroredDocInput {
  owner: string;
  repo: string;
  branch: string;
  filePath: string;
  sha: string;
  rawMarkdown: string;
  syncedAtIso: string;
}

/**
 * Converts a raw GitHub Markdown document into a clean, Notion-style Folio
 * readable document with structured metadata header & source link.
 */
export function formatMirroredDocPage(input: FormatMirroredDocInput): {
  title: string;
  htmlUrl: string;
  formattedMarkdown: string;
} {
  const cleanPath = input.filePath.replace(/^\/+/, '');
  const title = extractDocTitleFromMarkdown(cleanPath, input.rawMarkdown);
  const htmlUrl = `https://github.com/${encodeURIComponent(input.owner)}/${encodeURIComponent(input.repo)}/blob/${encodeURIComponent(input.branch)}/${cleanPath
    .split('/')
    .map(encodeURIComponent)
    .join('/')}`;
  const shortSha = input.sha ? input.sha.slice(0, 7) : 'live';
  const body = input.rawMarkdown.trim().slice(0, 160_000);

  const formattedMarkdown = [
    `> **GitHub Mirror (Read-Only Projection)** · \`${input.owner}/${input.repo}@${input.branch}\` · \`${cleanPath}\` (\`${shortSha}\`)`,
    `> Source on GitHub: ${htmlUrl} · Last synced: ${input.syncedAtIso}`,
    '',
    '---',
    '',
    body || '_Empty document on GitHub._',
  ].join('\n');

  return { title, htmlUrl, formattedMarkdown };
}

export interface MirroredOverviewItem {
  number: number;
  title: string;
  state: string;
  author: string;
  labels: string[];
  externalUrl?: string | null;
}

export interface MirroredOverviewRelease {
  tagName: string;
  title: string;
  isPrerelease: boolean;
  publishedAt: string;
  externalUrl?: string | null;
}

export interface MirroredOverviewDocRef {
  filePath: string;
  title: string;
  htmlUrl: string;
}

export interface FormatRepoOverviewInput {
  owner: string;
  repo: string;
  branch: string;
  issues: MirroredOverviewItem[];
  pullRequests: MirroredOverviewItem[];
  releases: MirroredOverviewRelease[];
  docs: MirroredOverviewDocRef[];
  syncedAtIso: string;
}

/**
 * Generates a single Notion-style live Project Overview page from synced
 * GitHub data (0 LLM tokens, deterministic, always fresh on sync).
 */
export function formatMirroredRepoOverviewPage(input: FormatRepoOverviewInput): {
  title: string;
  htmlUrl: string;
  formattedMarkdown: string;
} {
  const fullName = `${input.owner}/${input.repo}`;
  const htmlUrl = `https://github.com/${encodeURIComponent(input.owner)}/${encodeURIComponent(input.repo)}`;
  const openIssues = input.issues.filter((i) => i.state === 'open');
  const openPrs = input.pullRequests.filter((p) => p.state === 'open');

  const lines: string[] = [
    `# ${fullName} — Live GitHub Mirror`,
    '',
    `> **Auto-Mirrored from GitHub** · Branch \`${input.branch}\` · Synced ${input.syncedAtIso}`,
    `> Open PRs: **${openPrs.length}** · Open Issues: **${openIssues.length}** · Releases: **${input.releases.length}** · Mirrored Docs: **${input.docs.length}**`,
    `> Repository: ${htmlUrl}`,
    '',
    '## Latest Releases',
  ];

  if (input.releases.length === 0) {
    lines.push('_No GitHub releases mirrored yet._');
  } else {
    for (const rel of input.releases.slice(0, 8)) {
      const tagBadge = rel.isPrerelease ? `\`${rel.tagName}\` (pre-release)` : `\`${rel.tagName}\``;
      const dateStr = rel.publishedAt.slice(0, 10);
      lines.push(
        `- ${tagBadge} — **${rel.title}** (${dateStr})${rel.externalUrl ? ` · [View](${rel.externalUrl})` : ''}`
      );
    }
  }

  lines.push('', '## Open Pull Requests');
  if (openPrs.length === 0) {
    lines.push('_No open pull requests._');
  } else {
    for (const pr of openPrs.slice(0, 12)) {
      const lbl = pr.labels.length > 0 ? ` [${pr.labels.join(', ')}]` : '';
      lines.push(
        `- [ ] **#${pr.number}** ${pr.title} — by \`@${pr.author}\`${lbl}${pr.externalUrl ? ` · [PR](${pr.externalUrl})` : ''}`
      );
    }
  }

  lines.push('', '## Open Issues');
  if (openIssues.length === 0) {
    lines.push('_No open issues._');
  } else {
    for (const iss of openIssues.slice(0, 20)) {
      const lbl = iss.labels.length > 0 ? ` [${iss.labels.join(', ')}]` : '';
      lines.push(
        `- [ ] **#${iss.number}** ${iss.title} — by \`@${iss.author}\`${lbl}${iss.externalUrl ? ` · [Issue](${iss.externalUrl})` : ''}`
      );
    }
  }

  lines.push('', '## Mirrored Repository Docs');
  if (input.docs.length === 0) {
    lines.push('_No Markdown files matched the configured docs path yet._');
  } else {
    for (const doc of input.docs.slice(0, 30)) {
      lines.push(`- **${doc.title}** (\`${doc.filePath}\`) · [GitHub](${doc.htmlUrl})`);
    }
  }

  return {
    title: `${fullName} — GitHub Overview`,
    htmlUrl,
    formattedMarkdown: lines.join('\n'),
  };
}

export interface AutoSyncScheduleConnector {
  enabled: boolean;
  autoSyncEnabled: boolean;
  autoSyncIntervalMinutes: number;
  lastSyncedAt: Date | string | null;
}

/**
 * Pure scheduler predicate: returns true if an enabled auto-sync connector is
 * due for its next background GitHub pull.
 */
export function isConnectorDueForAutoSync(
  connector: AutoSyncScheduleConnector,
  nowMs: number = Date.now()
): boolean {
  if (!connector.enabled || !connector.autoSyncEnabled) return false;
  const intervalMin = Math.max(1, Math.min(1440, Number(connector.autoSyncIntervalMinutes) || 5));
  if (!connector.lastSyncedAt) return true;
  const lastMs =
    connector.lastSyncedAt instanceof Date
      ? connector.lastSyncedAt.getTime()
      : Date.parse(connector.lastSyncedAt);
  if (!Number.isFinite(lastMs)) return true;
  return nowMs - lastMs >= intervalMin * 60_000;
}
