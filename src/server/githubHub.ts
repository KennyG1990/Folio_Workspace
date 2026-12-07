import crypto from 'node:crypto';
import type { Request } from 'express';
import type { PrismaClient } from '@prisma/client';
import type {
  ConnectorSyncDirection,
  FolioReleaseRecord,
  FolioWorkflowRecord,
  FolioWorkflowRunRecord,
  GitHubConnectionStatus,
  GitHubMirroredDocRecord,
  GitHubRemoteRepo,
  GitHubRepoConnectorRecord,
  GitHubTrackedItemRecord,
  TrackedReviewComment,
  WorkflowStepResult,
} from '../types/notion';
import {
  interpolateTemplate,
  parseWorkflowYaml,
  redactSecrets,
} from '../lib/folioActions';
import {
  formatMirroredDocPage,
  formatMirroredRepoOverviewPage,
  isConnectorDueForAutoSync,
  isMirrorableMarkdownPath,
  normalizeGitHubRepoInput,
} from '../lib/githubMirrorEngine';
import {
  decryptSecretValue,
  encryptSecretValue,
  resolveSecretsForWorkflow,
} from './secretsVault';
import { isSafeAiEndpointUrl } from './aiRouter';
import { getAgentOperationsMetrics } from './agentBoard';

const pendingOAuthStates = new Map<string, { createdAt: number; redirectUri: string }>();

function pruneOAuthStates(): void {
  const cutoff = Date.now() - 10 * 60_000;
  for (const [state, meta] of pendingOAuthStates.entries()) {
    if (meta.createdAt < cutoff) pendingOAuthStates.delete(state);
  }
}

function safeJsonParse<T>(raw: string | null | undefined, fallback: T): T {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

export function isGitHubOAuthConfigured(): boolean {
  return Boolean(
    process.env.GITHUB_CLIENT_ID &&
      process.env.GITHUB_CLIENT_ID.trim() &&
      process.env.GITHUB_CLIENT_SECRET &&
      process.env.GITHUB_CLIENT_SECRET.trim()
  );
}

/**
 * Always resolves callback URL from APP_URL env var when set (per oauth-integration guidelines).
 */
export function getGitHubCallbackUrl(req?: Request): string {
  const envUrl = process.env.APP_URL?.trim();
  if (envUrl && envUrl !== 'MY_APP_URL') {
    return `${envUrl.replace(/\/$/, '')}/auth/github/callback`;
  }
  if (req) {
    return `${req.protocol}://${req.get('host')}/auth/github/callback`;
  }
  return 'http://localhost:3000/auth/github/callback';
}

export function createGitHubAuthorizeUrl(req: Request): { url: string; callbackUrl: string } {
  if (!isGitHubOAuthConfigured()) {
    throw new Error(
      'GitHub OAuth is not configured yet. Set GITHUB_CLIENT_ID and GITHUB_CLIENT_SECRET in environment secrets.'
    );
  }
  pruneOAuthStates();
  const state = crypto.randomBytes(24).toString('hex');
  const callbackUrl = getGitHubCallbackUrl(req);
  pendingOAuthStates.set(state, { createdAt: Date.now(), redirectUri: callbackUrl });

  const params = new URLSearchParams({
    client_id: process.env.GITHUB_CLIENT_ID!.trim(),
    redirect_uri: callbackUrl,
    scope: 'repo read:user workflow',
    state,
  });

  return {
    url: `https://github.com/login/oauth/authorize?${params.toString()}`,
    callbackUrl,
  };
}

export function consumeGitHubOAuthState(state: string): { redirectUri: string } | null {
  pruneOAuthStates();
  const found = pendingOAuthStates.get(state);
  if (!found) return null;
  pendingOAuthStates.delete(state);
  return { redirectUri: found.redirectUri };
}

export async function completeGitHubOAuthCallback(
  prisma: PrismaClient,
  code: string,
  redirectUri: string
): Promise<{ login: string; name: string }> {
  if (!isGitHubOAuthConfigured()) {
    throw new Error('GitHub OAuth credentials are missing on the server.');
  }

  const tokenRes = await fetch('https://github.com/login/oauth/access_token', {
    method: 'POST',
    headers: {
      Accept: 'application/json',
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      client_id: process.env.GITHUB_CLIENT_ID!.trim(),
      client_secret: process.env.GITHUB_CLIENT_SECRET!.trim(),
      code,
      redirect_uri: redirectUri,
    }),
  });

  const tokenData = (await tokenRes.json()) as {
    access_token?: string;
    scope?: string;
    error?: string;
    error_description?: string;
  };

  if (!tokenRes.ok || !tokenData.access_token) {
    throw new Error(tokenData.error_description || tokenData.error || 'GitHub token exchange failed.');
  }

  const userRes = await fetch('https://api.github.com/user', {
    headers: {
      Authorization: `Bearer ${tokenData.access_token}`,
      Accept: 'application/vnd.github+json',
      'User-Agent': 'Folio-Workspace',
    },
  });

  if (!userRes.ok) {
    throw new Error(`Failed to fetch GitHub profile (HTTP ${userRes.status})`);
  }

  const profile = (await userRes.json()) as {
    id: number;
    login: string;
    name?: string | null;
    avatar_url?: string | null;
  };

  const encrypted = encryptSecretValue(tokenData.access_token);
  await prisma.gitHubConnection.upsert({
    where: { id: 'default' },
    update: {
      githubUserId: String(profile.id),
      login: profile.login,
      name: profile.name || profile.login,
      avatarUrl: profile.avatar_url || '',
      scopes: tokenData.scope || 'repo,read:user,workflow',
      encryptedAccessToken: encrypted.encryptedValue,
      iv: encrypted.iv,
      authTag: encrypted.authTag,
      connectedAt: new Date(),
    },
    create: {
      id: 'default',
      githubUserId: String(profile.id),
      login: profile.login,
      name: profile.name || profile.login,
      avatarUrl: profile.avatar_url || '',
      scopes: tokenData.scope || 'repo,read:user,workflow',
      encryptedAccessToken: encrypted.encryptedValue,
      iv: encrypted.iv,
      authTag: encrypted.authTag,
    },
  });

  return { login: profile.login, name: profile.name || profile.login };
}

export async function getGitHubConnectionStatus(
  prisma: PrismaClient,
  req?: Request
): Promise<GitHubConnectionStatus> {
  const conn = await prisma.gitHubConnection.findUnique({ where: { id: 'default' } });
  return {
    configured: isGitHubOAuthConfigured(),
    connected: Boolean(conn),
    callbackUrl: getGitHubCallbackUrl(req),
    account: conn
      ? {
          githubUserId: conn.githubUserId,
          login: conn.login,
          name: conn.name,
          avatarUrl: conn.avatarUrl,
          scopes: conn.scopes
            .split(/[,\s]+/)
            .map((s) => s.trim())
            .filter(Boolean),
          connectedAt: conn.connectedAt.toISOString(),
        }
      : null,
  };
}

export async function connectGitHubWithToken(
  prisma: PrismaClient,
  rawToken: string
): Promise<{ login: string; name: string; scopes: string[] }> {
  const token = String(rawToken || '').trim();
  if (token.length < 16 || token.length > 400 || /\s/.test(token)) {
    throw new Error('GitHub token format is invalid.');
  }

  const userRes = await fetch('https://api.github.com/user', {
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: 'application/vnd.github+json',
      'User-Agent': 'Folio-Workspace',
    },
    signal: AbortSignal.timeout(10_000),
  });

  if (!userRes.ok) {
    throw new Error(`GitHub rejected this token (HTTP ${userRes.status}). Check that it is active and has repo read permissions.`);
  }

  const profile = (await userRes.json()) as {
    id: number;
    login: string;
    name?: string | null;
    avatar_url?: string | null;
  };
  const scopeHeader = userRes.headers.get('x-oauth-scopes') || 'fine-grained-token';
  const encrypted = encryptSecretValue(token);

  await prisma.gitHubConnection.upsert({
    where: { id: 'default' },
    update: {
      githubUserId: String(profile.id),
      login: profile.login,
      name: profile.name || profile.login,
      avatarUrl: profile.avatar_url || '',
      scopes: scopeHeader,
      encryptedAccessToken: encrypted.encryptedValue,
      iv: encrypted.iv,
      authTag: encrypted.authTag,
      connectedAt: new Date(),
    },
    create: {
      id: 'default',
      githubUserId: String(profile.id),
      login: profile.login,
      name: profile.name || profile.login,
      avatarUrl: profile.avatar_url || '',
      scopes: scopeHeader,
      encryptedAccessToken: encrypted.encryptedValue,
      iv: encrypted.iv,
      authTag: encrypted.authTag,
    },
  });

  return {
    login: profile.login,
    name: profile.name || profile.login,
    scopes: scopeHeader
      .split(/[,\s]+/)
      .map((s) => s.trim())
      .filter(Boolean),
  };
}

export async function getDecryptedGitHubToken(prisma: PrismaClient): Promise<string | null> {
  const conn = await prisma.gitHubConnection.findUnique({ where: { id: 'default' } });
  if (!conn) return null;
  return decryptSecretValue({
    encryptedValue: conn.encryptedAccessToken,
    iv: conn.iv,
    authTag: conn.authTag,
  });
}

export async function fetchGitHubUserRepos(prisma: PrismaClient): Promise<GitHubRemoteRepo[]> {
  const token = await getDecryptedGitHubToken(prisma);
  if (!token) return [];

  const res = await fetch('https://api.github.com/user/repos?sort=updated&per_page=35', {
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: 'application/vnd.github+json',
      'User-Agent': 'Folio-Workspace',
    },
  });
  if (!res.ok) return [];

  const raw = (await res.json()) as Array<{
    id: number;
    full_name: string;
    name: string;
    owner?: { login?: string };
    default_branch?: string;
    private?: boolean;
    description?: string | null;
    html_url?: string;
    updated_at?: string;
  }>;

  return raw.map((r) => ({
    id: r.id,
    fullName: r.full_name,
    owner: r.owner?.login || r.full_name.split('/')[0] || '',
    name: r.name,
    defaultBranch: r.default_branch || 'main',
    private: Boolean(r.private),
    description: r.description || '',
    htmlUrl: r.html_url || '',
    updatedAt: r.updated_at || new Date().toISOString(),
  }));
}

export function verifyGitHubWebhookSignature(
  rawBody: string,
  signatureHeader: string | undefined,
  secret: string
): boolean {
  if (!signatureHeader || !signatureHeader.startsWith('sha256=')) return false;
  const expected = `sha256=${crypto.createHmac('sha256', secret).update(rawBody, 'utf8').digest('hex')}`;
  const a = Buffer.from(signatureHeader, 'utf8');
  const b = Buffer.from(expected, 'utf8');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

// ---------------------------------------------------------------------------
// Seed Default Folio Actions Workflows, Sample PRs/Issues, & Releases
// ---------------------------------------------------------------------------
export async function seedDefaultGitHubHub(prisma: PrismaClient): Promise<void> {
  const wfCount = await prisma.folioWorkflow.count();
  if (wfCount === 0) {
    await prisma.folioWorkflow.createMany({
      data: [
        {
          slug: 'sync-github-issues-to-agents',
          name: 'Sync GitHub Issues & PRs to Agent Board',
          description:
            'Pulls open GitHub Issues/PRs from linked connectors, routes critical blockers to the Agent Handoff Board, and checks workflow health.',
          triggerEventsJson: JSON.stringify(['issues', 'pull_request', 'workflow_dispatch']),
          yamlSource: `name: Sync GitHub Issues & PRs to Agent Board
on: [issues, pull_request, workflow_dispatch]
jobs:
  sync_and_triage:
    steps:
      - name: Sync Connected GitHub Repositories
        uses: folio/sync-github-issues@v1
        with:
          channel: ci-and-blockers
          state: open
      - name: Verify Agent Blocker Threshold
        uses: folio/quality-gate@v1
        with:
          max_critical_blockers: "3"`,
          enabled: true,
        },
        {
          slug: 'publish-docs-markdown-to-github',
          name: 'Sync Folio Markdown Docs to GitHub',
          description:
            'Exports opted-in Folio Markdown pages and Engineering RFCs to the configured GitHub repository docs directory.',
          triggerEventsJson: JSON.stringify(['folio.page_updated', 'push', 'workflow_dispatch']),
          yamlSource: `name: Sync Folio Markdown Docs to GitHub
on: [folio.page_updated, push, workflow_dispatch]
jobs:
  docs_sync:
    steps:
      - name: Export Opt-In Folio Pages to Markdown
        uses: folio/push-markdown@v1
        with:
          docs_path: docs/folio
          commit_message: "docs(folio): sync encrypted workspace docs"
      - name: Notify Release Engineering Handoff
        uses: folio/create-handoff@v1
        with:
          channel: backend-architecture
          to_agent: chatgpt-reviewer
          title: "Docs Sync Check: Verify exported Markdown links"`,
          enabled: true,
        },
        {
          slug: 'automated-release-changelog',
          name: 'Release Notes & Quality Gate',
          description:
            'Compiles merged PRs and resolved Agent Handoffs into a semantic release draft and validates blocker zero-state.',
          triggerEventsJson: JSON.stringify(['folio.handoff_resolved', 'workflow_dispatch']),
          yamlSource: `name: Release Notes & Quality Gate
on: [folio.handoff_resolved, workflow_dispatch]
jobs:
  release_gate:
    steps:
      - name: Run Blocker & Handoff Quality Gate
        uses: folio/quality-gate@v1
        with:
          max_critical_blockers: "2"
      - name: Compile Release Changelog Snapshot
        uses: folio/create-release-note@v1
        with:
          branch: main
          prerelease: "true"`,
          enabled: true,
        },
      ],
    });
  }

  const itemCount = await prisma.gitHubTrackedItem.count();
  if (itemCount === 0) {
    await prisma.gitHubTrackedItem.createMany({
      data: [
        {
          repoFullName: 'folio-hq/folio-workspace',
          kind: 'pull_request',
          number: 42,
          title: 'feat(sync): idempotent opId deduplication on WebSocket CRDT hub',
          bodyMarkdown:
            'Prevents duplicate WebSocket broadcast fan-out when multiple offline browser tabs reconnect simultaneously.\n\n- Adds 30s sliding window `recentBroadcastOps` guard in `server.ts`\n- Keeps `mergePage()` deterministic and commutative\n- Verified via `src/lib/crdt.test.ts`',
          state: 'open',
          author: 'codex-swe',
          labelsJson: JSON.stringify(['sync', 'crdt', 'high-priority']),
          milestone: 'v1.1 Core Reliability',
          headBranch: 'fix/ws-idempotent-opid',
          baseBranch: 'main',
          checksStatus: 'passing',
          reviewState: 'pending',
          diffText: `diff --git a/server.ts b/server.ts
index 82a91c1..c4d19f2 100644
--- a/server.ts
+++ b/server.ts
@@ -166,11 +166,18 @@ function broadcastEncryptedEnvelope(
   envelope: Record<string, unknown>,
   excludeSocket?: WebSocket
 ) {
+  const opId = typeof envelope.opId === 'string' ? envelope.opId : '';
+  if (opId) {
+    pruneRecentOps();
+    if (recentBroadcastOps.has(opId)) return;
+    recentBroadcastOps.set(opId, Date.now());
+  }
   const payload = JSON.stringify({ type: 'crdt:envelope', envelope });
   for (const [sock, meta] of wsClients.entries()) {
     if (
       sock !== excludeSocket &&
       meta.workspaceId === workspaceId &&
       sock.readyState === WebSocket.OPEN
     ) {
       sock.send(payload);
     }
   }
 }`,
          reviewCommentsJson: JSON.stringify([
            {
              id: 'rc_1',
              author: 'claude-architect',
              body: 'Clean dedupe guard! Confirming `pruneRecentOps()` bounds memory under bursty reconnects.',
              filePath: 'server.ts',
              line: 171,
              createdAt: new Date(Date.now() - 45 * 60_000).toISOString(),
            },
          ]),
        },
        {
          repoFullName: 'folio-hq/folio-workspace',
          kind: 'issue',
          number: 41,
          title: 'Add automated CSV telemetry export & 30-day trend window for Agent Operations',
          bodyMarkdown:
            'Operators monitoring automated Codex/Claude/ChatGPT handoffs need:\n\n1. Time-range filter (`Last 24h`, `Last 7 Days`, `Last 30 Days`, `All Time`)\n2. One-click RFC-4180 CSV export with spreadsheet formula-injection safety\n3. Bidirectional GitHub Actions workflow sync for closing issues automatically.',
          state: 'open',
          author: 'claude-architect',
          labelsJson: JSON.stringify(['analytics', 'github-sync', 'enhancement']),
          milestone: 'v1.1 Core Reliability',
          checksStatus: 'passing',
          reviewState: 'approved',
          reviewCommentsJson: JSON.stringify([]),
        },
      ],
    });
  }

  const releaseCount = await prisma.folioRelease.count();
  if (releaseCount === 0) {
    await prisma.folioRelease.create({
      data: {
        tagName: 'v1.0.0',
        title: 'Folio v1.0 — Local-First E2EE Workspace & Agent Handoff Board',
        bodyMarkdown:
          '### Highlights\n- Zero-latency local-first IndexedDB + SQLite/Prisma CRDT sync with AES-256-GCM encryption\n- Multi-view databases (Table, Board, List, Gallery) + lossless Markdown round-trip\n- Multi-Agent SWE Handoff Board with real-time WebSocket broadcasts & D3 Agent Operations telemetry\n- Privacy-first AI router with client-side PII anonymization',
        targetBranch: 'main',
        commitSha: '9f4a21c',
        isPrerelease: false,
      },
    });
  }

  const mirroredDocCount = await prisma.gitHubMirroredDoc.count();
  if (mirroredDocCount === 0) {
    const nowIso = new Date().toISOString();
    const x4Raw = `# X4_Forge — Modding & Fleet Telemetry Architecture

Deterministic XML diff compiler, Nexus Mods packager, and savegame fleet analyzer for X4: Foundations.

## XML Diff & Schema Engine
- Zero-allocation parser for \`libraries/wares.xml\` and ship macros
  - [x] Validate XPath selectors against X4 7.0 schema
  - [x] Deterministic cat/dat archive builder
  - [ ] Automated Nexus Mods release artifact upload

## Fleet Combat Balance Suite
- Turret tracking & shield regeneration curves
- Faction shipyard economy saturation probes
- Linked workspace spec: [[Folio Live Rollout & Runtime Gate]]

## CI & Runner Policy
- Public repository — runs on GitHub Cloud Actions ($0/min included)
- Never routed to private home runners (T10 untrusted PR isolation)`;

    const deckwrightRaw = `# Deckwright — Local-First Production Architecture

Private customer-facing application co-hosted alongside Folio with strict memory & zero-downtime release gates.

## Runtime & Storage Topology
- SQLite WAL storage with additive-only rollout checks
- Strict 640 MB Node heap ceiling on shared 4 GB VPS

## Self-Hosted Runner Routing
- Routed to dedicated College 3x3 Mini-PC Linux runner ($0/min)
  - [x] Outbound-only HTTPS job polling
  - [x] Zero paid GitHub Actions overage fallback
  - [ ] Nightly Playwright visual regression archive`;

    const x4Formatted = formatMirroredDocPage({
      owner: 'KennyG1990',
      repo: 'X4_Forge',
      branch: 'main',
      filePath: 'README.md',
      sha: 'seed-x4-readme-v1',
      rawMarkdown: x4Raw,
      syncedAtIso: nowIso,
    });

    const deckwrightFormatted = formatMirroredDocPage({
      owner: 'KennyG1990',
      repo: 'Deckwright',
      branch: 'main',
      filePath: 'docs/ARCHITECTURE.md',
      sha: 'seed-deckwright-arch-v1',
      rawMarkdown: deckwrightRaw,
      syncedAtIso: nowIso,
    });

    const folioOverview = formatMirroredRepoOverviewPage({
      owner: 'KennyG1990',
      repo: 'Folio_Workspace',
      branch: 'main',
      issues: [
        {
          number: 41,
          title: 'Add automated CSV telemetry export & 30-day trend window for Agent Operations',
          state: 'open',
          author: 'claude-architect',
          labels: ['analytics', 'github-sync'],
          externalUrl: null,
        },
      ],
      pullRequests: [
        {
          number: 42,
          title: 'feat(sync): idempotent opId deduplication on WebSocket CRDT hub',
          state: 'open',
          author: 'codex-swe',
          labels: ['sync', 'crdt'],
          externalUrl: null,
        },
      ],
      releases: [
        {
          tagName: 'v1.0.0',
          title: 'Folio v1.0 — Local-First E2EE Workspace & Agent Handoff Board',
          isPrerelease: false,
          publishedAt: nowIso,
          externalUrl: null,
        },
      ],
      docs: [
        { filePath: 'README.md', title: 'X4_Forge — Modding & Fleet Telemetry Architecture', htmlUrl: x4Formatted.htmlUrl },
        { filePath: 'docs/ARCHITECTURE.md', title: 'Deckwright — Local-First Production Architecture', htmlUrl: deckwrightFormatted.htmlUrl },
      ],
      syncedAtIso: nowIso,
    });

    await prisma.gitHubMirroredDoc.createMany({
      data: [
        {
          id: 'gh_doc_seed_x4_readme',
          connectorId: 'conn_portfolio_seed',
          repoFullName: 'KennyG1990/X4_Forge',
          branch: 'main',
          filePath: 'README.md',
          title: x4Formatted.title,
          docKind: 'markdown',
          sha: 'seed-x4-7f2a9b',
          rawMarkdown: x4Raw,
          formattedMarkdown: x4Formatted.formattedMarkdown,
          htmlUrl: x4Formatted.htmlUrl,
        },
        {
          id: 'gh_doc_seed_deckwright_arch',
          connectorId: 'conn_portfolio_seed',
          repoFullName: 'KennyG1990/Deckwright',
          branch: 'main',
          filePath: 'docs/ARCHITECTURE.md',
          title: deckwrightFormatted.title,
          docKind: 'markdown',
          sha: 'seed-dw-4c8e1d',
          rawMarkdown: deckwrightRaw,
          formattedMarkdown: deckwrightFormatted.formattedMarkdown,
          htmlUrl: deckwrightFormatted.htmlUrl,
        },
        {
          id: 'gh_doc_seed_folio_overview',
          connectorId: 'conn_portfolio_seed',
          repoFullName: 'KennyG1990/Folio_Workspace',
          branch: 'main',
          filePath: '__OVERVIEW__.md',
          title: folioOverview.title,
          docKind: 'overview',
          sha: 'seed-folio-overview',
          rawMarkdown: folioOverview.formattedMarkdown,
          formattedMarkdown: folioOverview.formattedMarkdown,
          htmlUrl: folioOverview.htmlUrl,
        },
      ],
    });
  }
}

// ---------------------------------------------------------------------------
// Connectors & Bi-Directional GitHub Sync
// ---------------------------------------------------------------------------
export async function listGitHubConnectors(
  prisma: PrismaClient
): Promise<GitHubRepoConnectorRecord[]> {
  const rows = await prisma.gitHubRepoConnector.findMany({
    orderBy: { createdAt: 'desc' },
  });
  return rows.map((r) => ({
    id: r.id,
    owner: r.owner,
    repo: r.repo,
    branch: r.branch,
    direction: r.direction as ConnectorSyncDirection,
    targetPageId: r.targetPageId,
    targetChannelSlug: r.targetChannelSlug,
    syncIssues: r.syncIssues,
    syncPullRequests: r.syncPullRequests,
    syncMarkdownDocs: r.syncMarkdownDocs,
    syncReleases: r.syncReleases,
    mirrorToNotionPages: r.mirrorToNotionPages,
    autoSyncEnabled: r.autoSyncEnabled,
    autoSyncIntervalMinutes: r.autoSyncIntervalMinutes,
    docsPath: r.docsPath,
    webhookHint: r.webhookHint,
    lastSyncedAt: r.lastSyncedAt ? r.lastSyncedAt.toISOString() : null,
    lastSyncStatus: r.lastSyncStatus,
    lastSyncSummary: r.lastSyncSummary,
    enabled: r.enabled,
    createdAt: r.createdAt.toISOString(),
    updatedAt: r.updatedAt.toISOString(),
  }));
}

function buildGitHubHeaders(token: string | null): Record<string, string> {
  return {
    Accept: 'application/vnd.github+json',
    'User-Agent': 'Folio-Workspace',
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
  };
}

function stableMirrorAgentDocId(repoFullName: string, filePath: string): string {
  const digest = crypto
    .createHash('sha1')
    .update(`${repoFullName.toLowerCase()}::${filePath}`)
    .digest('hex')
    .slice(0, 14);
  return `gh_mirror_${digest}`;
}

export async function syncGitHubConnector(
  prisma: PrismaClient,
  connectorId: string
): Promise<{
  status: 'synced' | 'local_only' | 'error';
  summary: string;
  pulledItems: number;
  pulledReleases: number;
  mirroredDocs: number;
  pushedDocs: number;
}> {
  const connector = await prisma.gitHubRepoConnector.findUnique({
    where: { id: connectorId },
  });
  if (!connector) {
    throw new Error('GitHub repository connector not found.');
  }

  const token = await getDecryptedGitHubToken(prisma);
  const fullName = `${connector.owner}/${connector.repo}`;
  const headers = buildGitHubHeaders(token);
  const nowIso = new Date().toISOString();

  let pulledItems = 0;
  let pulledReleases = 0;
  let mirroredDocs = 0;
  let pushedDocs = 0;
  const errors: string[] = [];

  // 1. Pull GitHub Issues & Pull Requests -> Folio
  if (
    connector.direction !== 'folio_to_github' &&
    (connector.syncIssues || connector.syncPullRequests)
  ) {
    try {
      const ghRes = await fetch(
        `https://api.github.com/repos/${encodeURIComponent(connector.owner)}/${encodeURIComponent(connector.repo)}/issues?state=all&per_page=30`,
        { headers, signal: AbortSignal.timeout(10_000) }
      );

      if (!ghRes.ok) {
        errors.push(
          ghRes.status === 404 && !token
            ? `Repo ${fullName} requires a GitHub Token or OAuth (private repo or not found)`
            : `GitHub Issues API HTTP ${ghRes.status}`
        );
      } else {
        const items = (await ghRes.json()) as Array<{
          number: number;
          title: string;
          body?: string | null;
          state: string;
          html_url: string;
          pull_request?: { merged_at?: string | null };
          user?: { login?: string };
          labels?: Array<{ name?: string }>;
          milestone?: { title?: string } | null;
        }>;

        for (const item of items) {
          const isPr = Boolean(item.pull_request);
          if (isPr && !connector.syncPullRequests) continue;
          if (!isPr && !connector.syncIssues) continue;

          const kind = isPr ? 'pull_request' : 'issue';
          const state = item.pull_request?.merged_at
            ? 'merged'
            : item.state === 'closed'
              ? 'closed'
              : 'open';

          await prisma.gitHubTrackedItem.upsert({
            where: {
              repoFullName_kind_number: {
                repoFullName: fullName,
                kind,
                number: item.number,
              },
            },
            update: {
              connectorId: connector.id,
              title: item.title.slice(0, 200),
              bodyMarkdown: (item.body || '').slice(0, 40_000),
              state,
              author: item.user?.login || 'github-user',
              labelsJson: JSON.stringify(
                (item.labels || []).map((l) => l.name).filter(Boolean)
              ),
              milestone: item.milestone?.title || null,
              externalUrl: item.html_url,
            },
            create: {
              connectorId: connector.id,
              repoFullName: fullName,
              kind,
              number: item.number,
              title: item.title.slice(0, 200),
              bodyMarkdown: (item.body || '').slice(0, 40_000),
              state,
              author: item.user?.login || 'github-user',
              labelsJson: JSON.stringify(
                (item.labels || []).map((l) => l.name).filter(Boolean)
              ),
              milestone: item.milestone?.title || null,
              externalUrl: item.html_url,
            },
          });
          pulledItems += 1;
        }
      }
    } catch (err) {
      errors.push(err instanceof Error ? err.message : 'Issue sync failed');
    }
  }

  // 2. Pull GitHub Releases -> FolioRelease (ideal for mod releases & version history)
  if (connector.direction !== 'folio_to_github' && connector.syncReleases) {
    try {
      const relRes = await fetch(
        `https://api.github.com/repos/${encodeURIComponent(connector.owner)}/${encodeURIComponent(connector.repo)}/releases?per_page=15`,
        { headers, signal: AbortSignal.timeout(10_000) }
      );
      if (relRes.ok) {
        const rels = (await relRes.json()) as Array<{
          tag_name?: string;
          name?: string | null;
          body?: string | null;
          target_commitish?: string;
          prerelease?: boolean;
          html_url?: string;
          published_at?: string | null;
          created_at?: string | null;
        }>;
        for (const r of rels) {
          if (!r.tag_name) continue;
          const scopedTag = `${connector.repo}@${r.tag_name}`.slice(0, 120);
          const published = r.published_at || r.created_at;
          await prisma.folioRelease.upsert({
            where: { tagName: scopedTag },
            update: {
              title: (r.name || r.tag_name).slice(0, 180),
              bodyMarkdown: (r.body || '').slice(0, 40_000),
              targetBranch: (r.target_commitish || connector.branch).slice(0, 80),
              isPrerelease: Boolean(r.prerelease),
              connectorId: connector.id,
              externalUrl: r.html_url || null,
              ...(published ? { publishedAt: new Date(published) } : {}),
            },
            create: {
              tagName: scopedTag,
              title: (r.name || r.tag_name).slice(0, 180),
              bodyMarkdown: (r.body || '').slice(0, 40_000),
              targetBranch: (r.target_commitish || connector.branch).slice(0, 80),
              commitSha: '',
              isPrerelease: Boolean(r.prerelease),
              connectorId: connector.id,
              externalUrl: r.html_url || null,
              ...(published ? { publishedAt: new Date(published) } : {}),
            },
          });
          pulledReleases += 1;
        }
      }
    } catch (err) {
      errors.push(err instanceof Error ? err.message : 'Release sync failed');
    }
  }

  // 3. Auto-Mirror GitHub Repo Markdown Docs -> Notion-style GitHubMirroredDoc + AgentDocumentIndex
  if (
    connector.direction !== 'folio_to_github' &&
    connector.syncMarkdownDocs &&
    connector.mirrorToNotionPages
  ) {
    try {
      const treeRes = await fetch(
        `https://api.github.com/repos/${encodeURIComponent(connector.owner)}/${encodeURIComponent(connector.repo)}/git/trees/${encodeURIComponent(connector.branch)}?recursive=1`,
        { headers, signal: AbortSignal.timeout(10_000) }
      );

      if (treeRes.ok) {
        const treeData = (await treeRes.json()) as {
          tree?: Array<{ path?: string; type?: string; sha?: string; size?: number }>;
        };
        const candidateFiles = (treeData.tree || [])
          .filter(
            (entry) =>
              entry.type === 'blob' &&
              entry.path &&
              (entry.size ?? 0) <= 220_000 &&
              isMirrorableMarkdownPath(entry.path, connector.docsPath)
          )
          .slice(0, 25);

        const existingMirrors = await prisma.gitHubMirroredDoc.findMany({
          where: { repoFullName: fullName, docKind: 'markdown' },
        });
        const existingByPath = new Map(existingMirrors.map((d) => [d.filePath, d]));

        for (const entry of candidateFiles) {
          const filePath = entry.path!;
          const existing = existingByPath.get(filePath);
          // Skip unchanged SHAs to save GitHub API quota & bandwidth
          if (existing && entry.sha && existing.sha === entry.sha && existing.formattedMarkdown) {
            await prisma.gitHubMirroredDoc.update({
              where: { id: existing.id },
              data: { lastSyncedAt: new Date(), connectorId: connector.id },
            });
            mirroredDocs += 1;
            continue;
          }

          const encodedPath = filePath.split('/').map(encodeURIComponent).join('/');
          const fileRes = await fetch(
            `https://api.github.com/repos/${encodeURIComponent(connector.owner)}/${encodeURIComponent(connector.repo)}/contents/${encodedPath}?ref=${encodeURIComponent(connector.branch)}`,
            { headers, signal: AbortSignal.timeout(10_000) }
          );
          if (!fileRes.ok) continue;

          const fileJson = (await fileRes.json()) as {
            content?: string;
            encoding?: string;
            sha?: string;
          };
          const rawMarkdown =
            fileJson.encoding === 'base64' && fileJson.content
              ? Buffer.from(fileJson.content.replace(/\n/g, ''), 'base64').toString('utf8')
              : '';

          const formatted = formatMirroredDocPage({
            owner: connector.owner,
            repo: connector.repo,
            branch: connector.branch,
            filePath,
            sha: fileJson.sha || entry.sha || '',
            rawMarkdown,
            syncedAtIso: nowIso,
          });

          const agentDocId = stableMirrorAgentDocId(fullName, filePath);
          await prisma.agentDocumentIndex.upsert({
            where: { id: agentDocId },
            update: {
              title: `${connector.repo} · ${formatted.title}`.slice(0, 180),
              icon: '📘',
              pageType: 'page',
              markdown: formatted.formattedMarkdown.slice(0, 180_000),
              tags: JSON.stringify(['github-mirror', fullName]),
              compactionImmune: true,
            },
            create: {
              id: agentDocId,
              workspaceId: 'default',
              title: `${connector.repo} · ${formatted.title}`.slice(0, 180),
              icon: '📘',
              pageType: 'page',
              markdown: formatted.formattedMarkdown.slice(0, 180_000),
              tags: JSON.stringify(['github-mirror', fullName]),
              compactionImmune: true,
            },
          });

          await prisma.gitHubMirroredDoc.upsert({
            where: { repoFullName_filePath: { repoFullName: fullName, filePath } },
            update: {
              connectorId: connector.id,
              branch: connector.branch,
              title: formatted.title,
              docKind: 'markdown',
              sha: fileJson.sha || entry.sha || '',
              rawMarkdown: rawMarkdown.slice(0, 160_000),
              formattedMarkdown: formatted.formattedMarkdown.slice(0, 180_000),
              htmlUrl: formatted.htmlUrl,
              agentDocId,
              lastSyncedAt: new Date(),
            },
            create: {
              connectorId: connector.id,
              repoFullName: fullName,
              branch: connector.branch,
              filePath,
              title: formatted.title,
              docKind: 'markdown',
              sha: fileJson.sha || entry.sha || '',
              rawMarkdown: rawMarkdown.slice(0, 160_000),
              formattedMarkdown: formatted.formattedMarkdown.slice(0, 180_000),
              htmlUrl: formatted.htmlUrl,
              agentDocId,
              lastSyncedAt: new Date(),
            },
          });
          mirroredDocs += 1;
        }
      }

      // Always rebuild the deterministic Notion-style Repository Overview page ($0 LLM tokens)
      const [repoItems, repoReleases, repoDocs] = await Promise.all([
        prisma.gitHubTrackedItem.findMany({
          where: { repoFullName: fullName },
          orderBy: [{ updatedAt: 'desc' }, { number: 'desc' }],
          take: 40,
        }),
        prisma.folioRelease.findMany({
          where: { connectorId: connector.id },
          orderBy: { publishedAt: 'desc' },
          take: 10,
        }),
        prisma.gitHubMirroredDoc.findMany({
          where: { repoFullName: fullName, docKind: 'markdown' },
          orderBy: { filePath: 'asc' },
          take: 30,
        }),
      ]);

      const overview = formatMirroredRepoOverviewPage({
        owner: connector.owner,
        repo: connector.repo,
        branch: connector.branch,
        issues: repoItems
          .filter((i) => i.kind === 'issue')
          .map((i) => ({
            number: i.number,
            title: i.title,
            state: i.state,
            author: i.author,
            labels: safeJsonParse<string[]>(i.labelsJson, []),
            externalUrl: i.externalUrl,
          })),
        pullRequests: repoItems
          .filter((i) => i.kind === 'pull_request')
          .map((p) => ({
            number: p.number,
            title: p.title,
            state: p.state,
            author: p.author,
            labels: safeJsonParse<string[]>(p.labelsJson, []),
            externalUrl: p.externalUrl,
          })),
        releases: repoReleases.map((r) => ({
          tagName: r.tagName.replace(`${connector.repo}@`, ''),
          title: r.title,
          isPrerelease: r.isPrerelease,
          publishedAt: r.publishedAt.toISOString(),
          externalUrl: r.externalUrl,
        })),
        docs: repoDocs.map((d) => ({
          filePath: d.filePath,
          title: d.title,
          htmlUrl: d.htmlUrl,
        })),
        syncedAtIso: nowIso,
      });

      const overviewAgentDocId = stableMirrorAgentDocId(fullName, '__OVERVIEW__.md');
      await prisma.agentDocumentIndex.upsert({
        where: { id: overviewAgentDocId },
        update: {
          title: overview.title.slice(0, 180),
          icon: '📦',
          pageType: 'page',
          markdown: overview.formattedMarkdown.slice(0, 180_000),
          tags: JSON.stringify(['github-mirror', 'github-overview', fullName]),
          compactionImmune: true,
        },
        create: {
          id: overviewAgentDocId,
          workspaceId: 'default',
          title: overview.title.slice(0, 180),
          icon: '📦',
          pageType: 'page',
          markdown: overview.formattedMarkdown.slice(0, 180_000),
          tags: JSON.stringify(['github-mirror', 'github-overview', fullName]),
          compactionImmune: true,
        },
      });

      await prisma.gitHubMirroredDoc.upsert({
        where: { repoFullName_filePath: { repoFullName: fullName, filePath: '__OVERVIEW__.md' } },
        update: {
          connectorId: connector.id,
          branch: connector.branch,
          title: overview.title,
          docKind: 'overview',
          sha: `overview-${Date.now()}`,
          rawMarkdown: overview.formattedMarkdown,
          formattedMarkdown: overview.formattedMarkdown,
          htmlUrl: overview.htmlUrl,
          agentDocId: overviewAgentDocId,
          lastSyncedAt: new Date(),
        },
        create: {
          connectorId: connector.id,
          repoFullName: fullName,
          branch: connector.branch,
          filePath: '__OVERVIEW__.md',
          title: overview.title,
          docKind: 'overview',
          sha: `overview-${Date.now()}`,
          rawMarkdown: overview.formattedMarkdown,
          formattedMarkdown: overview.formattedMarkdown,
          htmlUrl: overview.htmlUrl,
          agentDocId: overviewAgentDocId,
          lastSyncedAt: new Date(),
        },
      });
    } catch (err) {
      errors.push(err instanceof Error ? err.message : 'Markdown mirror failed');
    }
  }

  // 4. Push Opt-In Folio Markdown Docs -> GitHub Repo Contents API (requires authenticated token)
  if (token && connector.direction !== 'github_to_folio' && connector.syncMarkdownDocs) {
    try {
      const docs = await prisma.agentDocumentIndex.findMany({
        where: {
          workspaceId: 'default',
          NOT: { id: { startsWith: 'gh_mirror_' } },
          ...(connector.targetPageId ? { id: connector.targetPageId } : {}),
        },
        take: 5,
      });

      const baseDir = connector.docsPath.replace(/^\/+|\/+$/g, '') || 'docs/folio';

      for (const doc of docs) {
        const slug =
          doc.title
            .toLowerCase()
            .replace(/[^a-z0-9]+/g, '-')
            .replace(/^-|-$/g, '') || doc.id;
        const remotePath = `${baseDir}/${slug}.md`;
        const contentStr = `# ${doc.title}\n\n${doc.markdown}\n`;
        const contentBase64 = Buffer.from(contentStr, 'utf8').toString('base64');

        const getUrl = `https://api.github.com/repos/${encodeURIComponent(connector.owner)}/${encodeURIComponent(connector.repo)}/contents/${remotePath}?ref=${encodeURIComponent(connector.branch)}`;
        const existingRes = await fetch(getUrl, {
          headers,
          signal: AbortSignal.timeout(10_000),
        });
        let existingSha: string | undefined;
        if (existingRes.ok) {
          const existingJson = (await existingRes.json()) as { sha?: string };
          existingSha = existingJson.sha;
        }

        const putRes = await fetch(
          `https://api.github.com/repos/${encodeURIComponent(connector.owner)}/${encodeURIComponent(connector.repo)}/contents/${remotePath}`,
          {
            method: 'PUT',
            headers: {
              ...headers,
              'Content-Type': 'application/json',
            },
            body: JSON.stringify({
              message: `docs(folio): sync ${doc.title}`,
              content: contentBase64,
              branch: connector.branch,
              ...(existingSha ? { sha: existingSha } : {}),
            }),
            signal: AbortSignal.timeout(10_000),
          }
        );

        if (putRes.ok) {
          pushedDocs += 1;
        } else {
          errors.push(`Push ${remotePath}: HTTP ${putRes.status}`);
        }
      }
    } catch (err) {
      errors.push(err instanceof Error ? err.message : 'Docs push failed');
    }
  }

  const noLivePull =
    !token && pulledItems === 0 && pulledReleases === 0 && mirroredDocs === 0 && errors.length > 0;
  const status: 'synced' | 'local_only' | 'error' = noLivePull
    ? 'local_only'
    : errors.length > 0 && pulledItems === 0 && mirroredDocs === 0 && pulledReleases === 0 && pushedDocs === 0
      ? 'error'
      : 'synced';

  const summary =
    status === 'local_only'
      ? `Local overview built for ${fullName}. Connect a GitHub Token or OAuth to mirror private repos (${errors[0]}).`
      : errors.length > 0
        ? `Mirrored ${pulledItems} items, ${pulledReleases} releases, ${mirroredDocs} docs (${errors.join('; ')})`
        : `Mirrored ${pulledItems} issues/PRs, ${pulledReleases} releases, and ${mirroredDocs} Notion-formatted docs from ${fullName}@${connector.branch}${pushedDocs > 0 ? ` (+${pushedDocs} pushed)` : ''}.`;

  await prisma.gitHubRepoConnector.update({
    where: { id: connector.id },
    data: {
      lastSyncedAt: new Date(),
      lastSyncStatus: status,
      lastSyncSummary: summary.slice(0, 400),
    },
  });

  return { status, summary, pulledItems, pulledReleases, mirroredDocs, pushedDocs };
}

// ---------------------------------------------------------------------------
// Folio Actions (GitHub Actions-Style Workflows Engine)
// ---------------------------------------------------------------------------
export async function listFolioWorkflows(prisma: PrismaClient): Promise<FolioWorkflowRecord[]> {
  const rows = await prisma.folioWorkflow.findMany({
    orderBy: { createdAt: 'asc' },
    include: {
      runs: {
        orderBy: { startedAt: 'desc' },
        take: 1,
      },
      _count: { select: { runs: true } },
    },
  });

  return rows.map((w) => {
    const latest = w.runs[0];
    return {
      id: w.id,
      slug: w.slug,
      name: w.name,
      description: w.description,
      triggerEvents: safeJsonParse<string[]>(w.triggerEventsJson, ['workflow_dispatch']),
      yamlSource: w.yamlSource,
      enabled: w.enabled,
      connectorId: w.connectorId,
      createdAt: w.createdAt.toISOString(),
      updatedAt: w.updatedAt.toISOString(),
      runCount: w._count.runs,
      latestRun: latest
        ? {
            id: latest.id,
            workflowId: latest.workflowId,
            workflowName: w.name,
            triggerEvent: latest.triggerEvent,
            actor: latest.actor,
            status: latest.status as FolioWorkflowRunRecord['status'],
            conclusion: latest.conclusion as FolioWorkflowRunRecord['conclusion'],
            durationMs: latest.durationMs,
            steps: safeJsonParse<WorkflowStepResult[]>(latest.stepsJson, []),
            summary: latest.summary,
            startedAt: latest.startedAt.toISOString(),
            completedAt: latest.completedAt ? latest.completedAt.toISOString() : null,
          }
        : null,
    };
  });
}

export async function listWorkflowRuns(
  prisma: PrismaClient,
  workflowId?: string
): Promise<FolioWorkflowRunRecord[]> {
  const rows = await prisma.folioWorkflowRun.findMany({
    where: workflowId ? { workflowId } : undefined,
    orderBy: { startedAt: 'desc' },
    take: 30,
    include: { workflow: { select: { name: true } } },
  });

  return rows.map((r) => ({
    id: r.id,
    workflowId: r.workflowId,
    workflowName: r.workflow.name,
    triggerEvent: r.triggerEvent,
    actor: r.actor,
    status: r.status as FolioWorkflowRunRecord['status'],
    conclusion: r.conclusion as FolioWorkflowRunRecord['conclusion'],
    durationMs: r.durationMs,
    steps: safeJsonParse<WorkflowStepResult[]>(r.stepsJson, []),
    summary: r.summary,
    startedAt: r.startedAt.toISOString(),
    completedAt: r.completedAt ? r.completedAt.toISOString() : null,
  }));
}

export async function executeWorkflowRun(
  prisma: PrismaClient,
  workflowId: string,
  options?: {
    triggerEvent?: string;
    actor?: string;
    onBoardEvent?: (ev: Record<string, unknown>) => void;
  }
): Promise<FolioWorkflowRunRecord> {
  const workflow = await prisma.folioWorkflow.findUnique({ where: { id: workflowId } });
  if (!workflow) throw new Error('Workflow not found');

  const runStart = Date.now();
  const parsed = parseWorkflowYaml(workflow.yamlSource);
  const secrets = await resolveSecretsForWorkflow(prisma);
  const connectors = await prisma.gitHubRepoConnector.findMany({ where: { enabled: true } });
  const activeConnector =
    (workflow.connectorId ? connectors.find((c) => c.id === workflow.connectorId) : null) ||
    connectors[0] ||
    null;

  const ctx = {
    secrets: secrets.map,
    github: {
      repository: activeConnector ? `${activeConnector.owner}/${activeConnector.repo}` : 'folio-hq/folio-workspace',
      ref: activeConnector ? `refs/heads/${activeConnector.branch}` : 'refs/heads/main',
      event_name: options?.triggerEvent || 'workflow_dispatch',
    },
    folio: {
      workspace: 'Folio Workspace',
      workflow: workflow.name,
    },
  };

  const stepResults: WorkflowStepResult[] = [];
  const usedSecretIds = new Set<string>();
  let failed = false;

  for (const step of parsed.steps) {
    const stepStart = Date.now();
    const rawLogs: string[] = [];

    if (failed) {
      stepResults.push({
        id: step.id,
        name: step.name,
        uses: step.uses,
        status: 'skipped',
        durationMs: 0,
        logs: ['Skipped because a previous step failed.'],
      });
      continue;
    }

    const resolvedWith: Record<string, string> = {};
    for (const [k, v] of Object.entries(step.with)) {
      const interp = interpolateTemplate(v, ctx);
      resolvedWith[k] = interp.resolved;
      for (const sName of interp.referencedSecrets) {
        if (secrets.idsByName[sName]) usedSecretIds.add(secrets.idsByName[sName]);
      }
      if (interp.missingSecrets.length > 0) {
        rawLogs.push(
          `Warning: referenced secret(s) not set in vault: ${interp.missingSecrets.join(', ')}`
        );
      }
    }

    let stepStatus: 'success' | 'failure' = 'success';

    try {
      if (step.uses === 'folio/sync-github-issues@v1') {
        if (activeConnector) {
          const syncRes = await syncGitHubConnector(prisma, activeConnector.id);
          rawLogs.push(`Target connector: ${activeConnector.owner}/${activeConnector.repo}@${activeConnector.branch}`);
          rawLogs.push(syncRes.summary);
          if (syncRes.status === 'error') stepStatus = 'failure';
        } else {
          const localItems = await prisma.gitHubTrackedItem.count({ where: { state: 'open' } });
          rawLogs.push(`No external GitHub repo connector bound; verified ${localItems} local tracked issues/PRs.`);
        }
      } else if (step.uses === 'folio/push-markdown@v1') {
        const docs = await prisma.agentDocumentIndex.findMany({ where: { workspaceId: 'default' } });
        rawLogs.push(`Found ${docs.length} opted-in Markdown document(s) for export to ${resolvedWith.docs_path || 'docs/folio'}.`);
        if (activeConnector) {
          const syncRes = await syncGitHubConnector(prisma, activeConnector.id);
          rawLogs.push(syncRes.summary);
          if (syncRes.status === 'error') stepStatus = 'failure';
        } else {
          rawLogs.push('Dry-run export complete (link a GitHub Repo Connector to commit directly to GitHub).');
        }
      } else if (step.uses === 'folio/quality-gate@v1') {
        const metrics = await getAgentOperationsMetrics(prisma, { window: '30d' });
        const maxBlockers = Number.parseInt(resolvedWith.max_critical_blockers || '3', 10);
        rawLogs.push(
          `Evaluated Agent Operations (30d): ${metrics.summary.handoffSuccessRatePct}% success rate, ${metrics.summary.blockedThreads} active blocker(s), ${metrics.summary.totalThreads} total thread(s).`
        );
        if (metrics.summary.blockedThreads > maxBlockers) {
          rawLogs.push(
            `Quality gate failed: ${metrics.summary.blockedThreads} active blockers exceeds threshold (${maxBlockers}).`
          );
          stepStatus = 'failure';
        } else {
          rawLogs.push(`Quality gate passed (blockers ${metrics.summary.blockedThreads} <= limit ${maxBlockers}).`);
        }
      } else if (step.uses === 'folio/create-handoff@v1') {
        const chSlug = resolvedWith.channel || 'backend-architecture';
        const channel =
          (await prisma.agentChannel.findUnique({ where: { slug: chSlug } })) ||
          (await prisma.agentChannel.findFirst());
        if (channel) {
          const created = await prisma.agentThread.create({
            data: {
              channelId: channel.id,
              title: (resolvedWith.title || `Action Handoff: ${workflow.name}`).slice(0, 180),
              kind: 'handoff',
              priority: 'medium',
              status: 'open',
              fromAgent: 'folio-actions',
              toAgent: resolvedWith.to_agent || 'codex-swe',
              summary: `Automated handoff triggered by workflow "${workflow.name}" (${ctx.github.event_name}).`,
              messages: {
                create: {
                  senderAgent: 'folio-actions',
                  senderProvider: 'custom',
                  messageType: 'handoff',
                  bodyMarkdown: `Triggered by **${workflow.name}** on \`${ctx.github.event_name}\` for repository \`${ctx.github.repository}\`.`,
                  artifactsJson: '[]',
                },
              },
            },
          });
          options?.onBoardEvent?.({ action: 'thread:created', threadId: created.id });
          rawLogs.push(`Created Agent Handoff thread #${created.id.slice(-6)} in #${channel.slug} -> ${created.toAgent}.`);
        } else {
          rawLogs.push('Skipped creating handoff thread: no agent channel exists.');
        }
      } else if (step.uses === 'folio/create-release-note@v1') {
        const resolvedThreads = await prisma.agentThread.findMany({
          where: { status: 'resolved' },
          orderBy: { updatedAt: 'desc' },
          take: 5,
        });
        const mergedPrs = await prisma.gitHubTrackedItem.findMany({
          where: { kind: 'pull_request', state: 'merged' },
          orderBy: { updatedAt: 'desc' },
          take: 5,
        });
        rawLogs.push(
          `Compiled changelog draft from ${mergedPrs.length} merged PR(s) and ${resolvedThreads.length} resolved Agent Handoff(s).`
        );
      } else if (step.uses === 'folio/http-webhook@v1') {
        const targetUrl = resolvedWith.url || '';
        if (!targetUrl || !isSafeAiEndpointUrl(targetUrl)) {
          rawLogs.push('Blocked outbound webhook: URL must be a valid public http:// or https:// host.');
          stepStatus = 'failure';
        } else {
          const headers: Record<string, string> = { 'Content-Type': 'application/json' };
          if (resolvedWith.authorization) {
            headers.Authorization = resolvedWith.authorization;
          }
          const resp = await fetch(targetUrl, {
            method: 'POST',
            headers,
            body: JSON.stringify({
              source: 'folio-actions',
              workflow: workflow.name,
              event: ctx.github.event_name,
              repository: ctx.github.repository,
            }),
          });
          rawLogs.push(`POST ${targetUrl} -> HTTP ${resp.status}`);
          if (!resp.ok) stepStatus = 'failure';
        }
      } else {
        rawLogs.push(`Executed custom Folio Action step "${step.uses}" with ${Object.keys(resolvedWith).length} input(s).`);
      }
    } catch (err) {
      stepStatus = 'failure';
      rawLogs.push(`Step error: ${err instanceof Error ? err.message : 'Unknown error'}`);
    }

    if (stepStatus === 'failure') failed = true;

    // Redact every decrypted secret value before persisting logs!
    const safeLogs = rawLogs.map((line) => redactSecrets(line, secrets.values));
    stepResults.push({
      id: step.id,
      name: step.name,
      uses: step.uses,
      status: stepStatus,
      durationMs: Math.max(1, Date.now() - stepStart),
      logs: safeLogs,
    });
  }

  // Update lastUsedAt for any secrets referenced during execution
  if (usedSecretIds.size > 0) {
    await prisma.workspaceSecret.updateMany({
      where: { id: { in: Array.from(usedSecretIds) } },
      data: { lastUsedAt: new Date() },
    });
  }

  const totalDurationMs = Math.max(1, Date.now() - runStart);
  const conclusion = failed ? 'failure' : 'success';
  const passedCount = stepResults.filter((s) => s.status === 'success').length;
  const summary = `${passedCount}/${stepResults.length} steps succeeded in ${totalDurationMs}ms`;

  const savedRun = await prisma.folioWorkflowRun.create({
    data: {
      workflowId: workflow.id,
      triggerEvent: options?.triggerEvent || 'workflow_dispatch',
      actor: options?.actor || 'workspace-user',
      status: 'completed',
      conclusion,
      durationMs: totalDurationMs,
      stepsJson: JSON.stringify(stepResults),
      summary,
      startedAt: new Date(runStart),
      completedAt: new Date(),
    },
  });

  return {
    id: savedRun.id,
    workflowId: savedRun.workflowId,
    workflowName: workflow.name,
    triggerEvent: savedRun.triggerEvent,
    actor: savedRun.actor,
    status: 'completed',
    conclusion,
    durationMs: savedRun.durationMs,
    steps: stepResults,
    summary: savedRun.summary,
    startedAt: savedRun.startedAt.toISOString(),
    completedAt: savedRun.completedAt ? savedRun.completedAt.toISOString() : null,
  };
}

// ---------------------------------------------------------------------------
// Tracked Issues / Pull Requests & Releases
// ---------------------------------------------------------------------------
export async function listTrackedItems(
  prisma: PrismaClient,
  filters?: { kind?: string; state?: string; q?: string }
): Promise<GitHubTrackedItemRecord[]> {
  const where: Record<string, unknown> = {};
  if (filters?.kind && filters.kind !== 'all') where.kind = filters.kind;
  if (filters?.state && filters.state !== 'all') where.state = filters.state;

  const rows = await prisma.gitHubTrackedItem.findMany({
    where,
    orderBy: [{ updatedAt: 'desc' }, { number: 'desc' }],
  });

  const q = filters?.q?.trim().toLowerCase() || '';
  return rows
    .filter((r) => {
      if (!q) return true;
      return (
        r.title.toLowerCase().includes(q) ||
        r.repoFullName.toLowerCase().includes(q) ||
        r.author.toLowerCase().includes(q) ||
        r.labelsJson.toLowerCase().includes(q)
      );
    })
    .map((r) => ({
      id: r.id,
      connectorId: r.connectorId,
      repoFullName: r.repoFullName,
      kind: r.kind as 'issue' | 'pull_request',
      number: r.number,
      title: r.title,
      bodyMarkdown: r.bodyMarkdown,
      state: r.state as GitHubTrackedItemRecord['state'],
      author: r.author,
      labels: safeJsonParse<string[]>(r.labelsJson, []),
      milestone: r.milestone,
      headBranch: r.headBranch,
      baseBranch: r.baseBranch,
      checksStatus: r.checksStatus as GitHubTrackedItemRecord['checksStatus'],
      reviewState: r.reviewState as GitHubTrackedItemRecord['reviewState'],
      diffText: r.diffText,
      reviewComments: safeJsonParse<TrackedReviewComment[]>(r.reviewCommentsJson, []),
      externalUrl: r.externalUrl,
      linkedThreadId: r.linkedThreadId,
      createdAt: r.createdAt.toISOString(),
      updatedAt: r.updatedAt.toISOString(),
    }));
}

export async function listFolioReleases(prisma: PrismaClient): Promise<FolioReleaseRecord[]> {
  const rows = await prisma.folioRelease.findMany({
    orderBy: { publishedAt: 'desc' },
  });
  return rows.map((r) => ({
    id: r.id,
    tagName: r.tagName,
    title: r.title,
    bodyMarkdown: r.bodyMarkdown,
    targetBranch: r.targetBranch,
    commitSha: r.commitSha,
    isPrerelease: r.isPrerelease,
    connectorId: r.connectorId,
    externalUrl: r.externalUrl,
    publishedAt: r.publishedAt.toISOString(),
  }));
}

export async function listMirroredGitHubDocs(
  prisma: PrismaClient,
  filters?: { repoFullName?: string; connectorId?: string; q?: string }
): Promise<GitHubMirroredDocRecord[]> {
  const where: Record<string, unknown> = {};
  if (filters?.repoFullName && filters.repoFullName !== 'all') {
    where.repoFullName = filters.repoFullName;
  }
  if (filters?.connectorId) {
    where.connectorId = filters.connectorId;
  }

  const rows = await prisma.gitHubMirroredDoc.findMany({
    where,
    orderBy: [{ docKind: 'desc' }, { repoFullName: 'asc' }, { filePath: 'asc' }],
  });

  const q = filters?.q?.trim().toLowerCase() || '';
  return rows
    .filter((r) => {
      if (!q) return true;
      return (
        r.title.toLowerCase().includes(q) ||
        r.repoFullName.toLowerCase().includes(q) ||
        r.filePath.toLowerCase().includes(q) ||
        r.rawMarkdown.toLowerCase().includes(q)
      );
    })
    .map((r) => ({
      id: r.id,
      connectorId: r.connectorId,
      repoFullName: r.repoFullName,
      branch: r.branch,
      filePath: r.filePath,
      title: r.title,
      docKind: r.docKind === 'overview' ? 'overview' : 'markdown',
      sha: r.sha,
      rawMarkdown: r.rawMarkdown,
      formattedMarkdown: r.formattedMarkdown,
      htmlUrl: r.htmlUrl,
      agentDocId: r.agentDocId,
      lastSyncedAt: r.lastSyncedAt.toISOString(),
      updatedAt: r.updatedAt.toISOString(),
    }));
}

let autoSyncRunning = false;

export async function runDueAutoSyncConnectors(
  prisma: PrismaClient
): Promise<{ checked: number; synced: number }> {
  if (autoSyncRunning) return { checked: 0, synced: 0 };
  autoSyncRunning = true;
  let checked = 0;
  let synced = 0;
  try {
    const connectors = await prisma.gitHubRepoConnector.findMany({
      where: { enabled: true, autoSyncEnabled: true },
    });
    const nowMs = Date.now();
    for (const c of connectors) {
      checked += 1;
      if (!isConnectorDueForAutoSync(c, nowMs)) continue;
      // Only auto-poll when a token is connected or connector explicitly pulls from GitHub
      if (c.direction === 'folio_to_github') continue;
      await syncGitHubConnector(prisma, c.id).catch(() => null);
      synced += 1;
    }
  } finally {
    autoSyncRunning = false;
  }
  return { checked, synced };
}

export async function fetchLiveGitHubRepoData(
  prisma: PrismaClient,
  input: {
    repo: string;
    resource: 'commits' | 'file' | 'issues' | 'releases' | 'repo_info';
    path?: string;
    branch?: string;
    limit?: number;
  }
): Promise<Record<string, unknown>> {
  const parsed = normalizeGitHubRepoInput(input.repo);
  if (!parsed) {
    throw new Error('Invalid GitHub repository format. Use owner/repo or a github.com URL.');
  }
  const token = await getDecryptedGitHubToken(prisma);
  const headers = buildGitHubHeaders(token);
  const limit = Math.max(1, Math.min(30, Number(input.limit) || 10));
  const base = `https://api.github.com/repos/${encodeURIComponent(parsed.owner)}/${encodeURIComponent(parsed.repo)}`;

  if (input.resource === 'repo_info') {
    const res = await fetch(base, { headers, signal: AbortSignal.timeout(10_000) });
    if (!res.ok) throw new Error(`GitHub API HTTP ${res.status} for ${parsed.fullName}`);
    const data = (await res.json()) as Record<string, unknown>;
    return {
      fullName: data.full_name,
      description: data.description,
      defaultBranch: data.default_branch,
      private: data.private,
      openIssuesCount: data.open_issues_count,
      pushedAt: data.pushed_at,
      htmlUrl: data.html_url,
    };
  }

  if (input.resource === 'commits') {
    const shaParam = input.branch ? `&sha=${encodeURIComponent(input.branch)}` : '';
    const res = await fetch(`${base}/commits?per_page=${limit}${shaParam}`, {
      headers,
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) throw new Error(`GitHub Commits API HTTP ${res.status}`);
    const list = (await res.json()) as Array<{
      sha?: string;
      html_url?: string;
      commit?: { message?: string; author?: { name?: string; date?: string } };
      author?: { login?: string } | null;
    }>;
    return {
      repo: parsed.fullName,
      commits: list.map((c) => ({
        sha: (c.sha || '').slice(0, 10),
        message: (c.commit?.message || '').split('\n')[0].slice(0, 160),
        author: c.author?.login || c.commit?.author?.name || 'unknown',
        date: c.commit?.author?.date || null,
        url: c.html_url || null,
      })),
    };
  }

  if (input.resource === 'releases') {
    const res = await fetch(`${base}/releases?per_page=${limit}`, {
      headers,
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) throw new Error(`GitHub Releases API HTTP ${res.status}`);
    const list = (await res.json()) as Array<{
      tag_name?: string;
      name?: string;
      prerelease?: boolean;
      published_at?: string;
      html_url?: string;
      body?: string;
    }>;
    return {
      repo: parsed.fullName,
      releases: list.map((r) => ({
        tagName: r.tag_name,
        title: r.name || r.tag_name,
        isPrerelease: Boolean(r.prerelease),
        publishedAt: r.published_at || null,
        url: r.html_url || null,
        notesPreview: (r.body || '').slice(0, 400),
      })),
    };
  }

  if (input.resource === 'issues') {
    const res = await fetch(`${base}/issues?state=open&per_page=${limit}`, {
      headers,
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) throw new Error(`GitHub Issues API HTTP ${res.status}`);
    const list = (await res.json()) as Array<{
      number: number;
      title: string;
      state: string;
      pull_request?: unknown;
      user?: { login?: string };
      html_url?: string;
      updated_at?: string;
    }>;
    return {
      repo: parsed.fullName,
      items: list.map((i) => ({
        number: i.number,
        kind: i.pull_request ? 'pull_request' : 'issue',
        title: i.title,
        state: i.state,
        author: i.user?.login || 'unknown',
        updatedAt: i.updated_at || null,
        url: i.html_url || null,
      })),
    };
  }

  // resource === 'file'
  const cleanPath = String(input.path || 'README.md').replace(/^\/+/, '');
  if (!cleanPath || cleanPath.includes('..')) {
    throw new Error('Invalid repository file path.');
  }
  const encodedPath = cleanPath.split('/').map(encodeURIComponent).join('/');
  const refParam = input.branch ? `?ref=${encodeURIComponent(input.branch)}` : '';
  const res = await fetch(`${base}/contents/${encodedPath}${refParam}`, {
    headers,
    signal: AbortSignal.timeout(10_000),
  });
  if (!res.ok) throw new Error(`GitHub Contents API HTTP ${res.status} for ${cleanPath}`);
  const fileJson = (await res.json()) as {
    path?: string;
    sha?: string;
    encoding?: string;
    content?: string;
    html_url?: string;
  };
  const content =
    fileJson.encoding === 'base64' && fileJson.content
      ? Buffer.from(fileJson.content.replace(/\n/g, ''), 'base64').toString('utf8')
      : '';
  return {
    repo: parsed.fullName,
    path: fileJson.path || cleanPath,
    sha: (fileJson.sha || '').slice(0, 12),
    url: fileJson.html_url || null,
    content: content.slice(0, 24_000),
  };
}

export async function createLiveGitHubIssueOrComment(
  prisma: PrismaClient,
  input: {
    repo: string;
    action: 'create_issue' | 'comment_issue';
    title?: string;
    body: string;
    issueNumber?: number;
    labels?: string[];
  }
): Promise<Record<string, unknown>> {
  const parsed = normalizeGitHubRepoInput(input.repo);
  if (!parsed) {
    throw new Error('Invalid GitHub repository format. Use owner/repo.');
  }
  const token = await getDecryptedGitHubToken(prisma);
  if (!token) {
    throw new Error('Connect a GitHub Token or GitHub OAuth in GitHub Hub before writing to GitHub.');
  }
  const headers = {
    ...buildGitHubHeaders(token),
    'Content-Type': 'application/json',
  };
  const base = `https://api.github.com/repos/${encodeURIComponent(parsed.owner)}/${encodeURIComponent(parsed.repo)}`;

  if (input.action === 'create_issue') {
    const title = String(input.title || '').trim();
    if (!title) throw new Error('Issue title is required.');
    const res = await fetch(`${base}/issues`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        title: title.slice(0, 200),
        body: String(input.body || '').slice(0, 30_000),
        ...(Array.isArray(input.labels) && input.labels.length > 0 ? { labels: input.labels.slice(0, 10) } : {}),
      }),
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) {
      throw new Error(`GitHub Create Issue failed (HTTP ${res.status}). Check token repo write permissions.`);
    }
    const created = (await res.json()) as { number: number; html_url: string; title: string; state: string };
    return {
      action: 'create_issue',
      repo: parsed.fullName,
      number: created.number,
      title: created.title,
      state: created.state,
      url: created.html_url,
    };
  }

  const issueNumber = Math.floor(Number(input.issueNumber));
  if (!Number.isFinite(issueNumber) || issueNumber <= 0) {
    throw new Error('A valid positive issueNumber is required to post a comment.');
  }
  const res = await fetch(`${base}/issues/${issueNumber}/comments`, {
    method: 'POST',
    headers,
    body: JSON.stringify({ body: String(input.body || '').slice(0, 30_000) }),
    signal: AbortSignal.timeout(10_000),
  });
  if (!res.ok) {
    throw new Error(`GitHub Comment failed (HTTP ${res.status}). Check token repo write permissions.`);
  }
  const comment = (await res.json()) as { id: number; html_url: string };
  return {
    action: 'comment_issue',
    repo: parsed.fullName,
    issueNumber,
    commentId: comment.id,
    url: comment.html_url,
  };
}
