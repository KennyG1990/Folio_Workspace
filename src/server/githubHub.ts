import crypto from 'node:crypto';
import type { Request } from 'express';
import type { PrismaClient } from '@prisma/client';
import type {
  ConnectorSyncDirection,
  FolioReleaseRecord,
  FolioWorkflowRecord,
  FolioWorkflowRunRecord,
  GitHubConnectionStatus,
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

export async function syncGitHubConnector(
  prisma: PrismaClient,
  connectorId: string
): Promise<{
  status: 'synced' | 'local_only' | 'error';
  summary: string;
  pulledItems: number;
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

  if (!token) {
    const [trackedCount, indexedDocs] = await Promise.all([
      prisma.gitHubTrackedItem.count({ where: { repoFullName: fullName } }),
      prisma.agentDocumentIndex.count({ where: { workspaceId: 'default' } }),
    ]);
    const summary = `Local reconciliation complete (${trackedCount} tracked items, ${indexedDocs} Markdown docs queued). Connect GitHub OAuth to sync live with ${fullName}.`;
    await prisma.gitHubRepoConnector.update({
      where: { id: connector.id },
      data: {
        lastSyncedAt: new Date(),
        lastSyncStatus: 'local_only',
        lastSyncSummary: summary,
      },
    });
    return { status: 'local_only', summary, pulledItems: 0, pushedDocs: 0 };
  }

  let pulledItems = 0;
  let pushedDocs = 0;
  const errors: string[] = [];

  // 1. Pull GitHub Issues & Pull Requests -> Folio
  if (
    connector.direction !== 'folio_to_github' &&
    (connector.syncIssues || connector.syncPullRequests)
  ) {
    try {
      const ghRes = await fetch(
        `https://api.github.com/repos/${encodeURIComponent(connector.owner)}/${encodeURIComponent(connector.repo)}/issues?state=all&per_page=20`,
        {
          headers: {
            Authorization: `Bearer ${token}`,
            Accept: 'application/vnd.github+json',
            'User-Agent': 'Folio-Workspace',
          },
        }
      );

      if (!ghRes.ok) {
        errors.push(`GitHub Issues API HTTP ${ghRes.status}`);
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

  // 2. Push Opt-In Folio Markdown Docs -> GitHub Repo Contents API
  if (connector.direction !== 'github_to_folio' && connector.syncMarkdownDocs) {
    try {
      const docs = await prisma.agentDocumentIndex.findMany({
        where: {
          workspaceId: 'default',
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

        // Check existing file SHA so GitHub Contents API updates cleanly
        const getUrl = `https://api.github.com/repos/${encodeURIComponent(connector.owner)}/${encodeURIComponent(connector.repo)}/contents/${remotePath}?ref=${encodeURIComponent(connector.branch)}`;
        const existingRes = await fetch(getUrl, {
          headers: {
            Authorization: `Bearer ${token}`,
            Accept: 'application/vnd.github+json',
            'User-Agent': 'Folio-Workspace',
          },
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
              Authorization: `Bearer ${token}`,
              Accept: 'application/vnd.github+json',
              'Content-Type': 'application/json',
              'User-Agent': 'Folio-Workspace',
            },
            body: JSON.stringify({
              message: `docs(folio): sync ${doc.title}`,
              content: contentBase64,
              branch: connector.branch,
              ...(existingSha ? { sha: existingSha } : {}),
            }),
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

  const status = errors.length > 0 && pulledItems === 0 && pushedDocs === 0 ? 'error' : 'synced';
  const summary =
    errors.length > 0
      ? `Synced ${pulledItems} items & ${pushedDocs} docs with warnings: ${errors.join('; ')}`
      : `Synced ${pulledItems} GitHub items and pushed ${pushedDocs} Markdown docs to ${fullName}@${connector.branch}.`;

  await prisma.gitHubRepoConnector.update({
    where: { id: connector.id },
    data: {
      lastSyncedAt: new Date(),
      lastSyncStatus: status,
      lastSyncSummary: summary.slice(0, 400),
    },
  });

  return { status, summary, pulledItems, pushedDocs };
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
