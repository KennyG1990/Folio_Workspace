import crypto from 'node:crypto';
import type { Request } from 'express';
import type { PrismaClient } from '@prisma/client';
import {
  decryptSecretValue,
  upsertWorkspaceSecret,
} from './secretsVault';
import type {
  NotionApiBlock,
  NotionApiDatabase,
  NotionApiPage,
  NotionWorkspaceFetchError,
  NotionWorkspaceSnapshot,
} from '../lib/notionSyncEngine';

const NOTION_API_ORIGIN = 'https://api.notion.com';
const NOTION_API_VERSION = '2022-06-28';
const SECRET_SCOPE = 'environment' as const;
const SECRET_SCOPE_ID = 'notion_oauth';
const TOKEN_SECRET_NAME = 'NOTION_OAUTH_TOKEN';
const META_SECRET_NAME = 'NOTION_OAUTH_META';

export interface NotionConnectionMeta {
  workspaceId: string;
  workspaceName: string;
  workspaceIcon: string | null;
  ownerName: string | null;
  botId: string | null;
  connectedAt: string;
}

export interface NotionConnectionStatus {
  connected: boolean;
  authMethod: 'oauth' | 'server_token' | null;
  oauthConfigured: boolean;
  tokenConfigured: boolean;
  callbackUrl: string;
  workspaceName: string | null;
  workspaceIcon: string | null;
  ownerName: string | null;
  connectedAt: string | null;
}

const pendingOAuthStates = new Map<string, { createdAt: number; redirectUri: string }>();
let cachedServerTokenBotMeta: { checkedAt: number; tokenHash: string; meta: NotionConnectionMeta | null } | null =
  null;

function pruneOAuthStates(): void {
  const cutoff = Date.now() - 10 * 60_000;
  for (const [state, meta] of pendingOAuthStates.entries()) {
    if (meta.createdAt < cutoff) pendingOAuthStates.delete(state);
  }
}

function assertSafeNotionApiUrl(rawUrl: string): string {
  const parsed = new URL(rawUrl);
  if (parsed.protocol !== 'https:' || parsed.hostname !== 'api.notion.com') {
    throw new Error('Blocked outbound request outside https://api.notion.com.');
  }
  return parsed.toString();
}

export function isNotionOAuthConfigured(): boolean {
  return Boolean(
    process.env.NOTION_CLIENT_ID?.trim() && process.env.NOTION_CLIENT_SECRET?.trim()
  );
}

export function getNotionCallbackUrl(req?: Request): string {
  const envUrl = process.env.APP_URL?.trim();
  if (envUrl && envUrl !== 'MY_APP_URL') {
    return `${envUrl.replace(/\/$/, '')}/auth/notion/callback`;
  }
  if (req) {
    const forwardedProto = req.get('x-forwarded-proto')?.split(',')[0]?.trim();
    const proto = forwardedProto || req.protocol || 'http';
    const host = req.get('x-forwarded-host')?.split(',')[0]?.trim() || req.get('host') || 'localhost:3000';
    return `${proto}://${host}/auth/notion/callback`;
  }
  return 'http://localhost:3000/auth/notion/callback';
}

export function createNotionAuthorizeUrl(req: Request): { url: string; callbackUrl: string } {
  if (!isNotionOAuthConfigured()) {
    throw new Error(
      'Notion OAuth is not configured yet. Add NOTION_CLIENT_ID and NOTION_CLIENT_SECRET in environment secrets, or configure NOTION_API_TOKEN.'
    );
  }
  pruneOAuthStates();
  const state = crypto.randomBytes(24).toString('hex');
  const callbackUrl = getNotionCallbackUrl(req);
  pendingOAuthStates.set(state, { createdAt: Date.now(), redirectUri: callbackUrl });

  const params = new URLSearchParams({
    client_id: process.env.NOTION_CLIENT_ID!.trim(),
    response_type: 'code',
    owner: 'user',
    redirect_uri: callbackUrl,
    state,
  });

  return {
    url: `${NOTION_API_ORIGIN}/v1/oauth/authorize?${params.toString()}`,
    callbackUrl,
  };
}

export function consumeNotionOAuthState(state: string): { redirectUri: string } | null {
  pruneOAuthStates();
  const found = pendingOAuthStates.get(state);
  if (!found) return null;
  pendingOAuthStates.delete(state);
  return { redirectUri: found.redirectUri };
}

async function readDecryptedNotionSecret(
  prisma: PrismaClient,
  name: string,
  scopeId = SECRET_SCOPE_ID
): Promise<string | null> {
  const row = await prisma.workspaceSecret.findUnique({
    where: {
      scope_scopeId_name: {
        scope: SECRET_SCOPE,
        scopeId,
        name,
      },
    },
  });
  if (!row) return null;
  return decryptSecretValue({
    encryptedValue: row.encryptedValue,
    iv: row.iv,
    authTag: row.authTag,
  });
}

async function resolveServerNotionToken(prisma: PrismaClient): Promise<string | null> {
  const envTok = process.env.NOTION_API_TOKEN?.trim();
  if (envTok) return envTok;

  // Also check if an admin stored `NOTION_API_TOKEN` in Folio's server-side Encrypted Secrets Vault
  const vaultRow = await prisma.workspaceSecret.findFirst({
    where: { name: 'NOTION_API_TOKEN' },
    orderBy: { updatedAt: 'desc' },
  });
  if (!vaultRow) return null;
  const dec = decryptSecretValue({
    encryptedValue: vaultRow.encryptedValue,
    iv: vaultRow.iv,
    authTag: vaultRow.authTag,
  });
  return dec?.trim() || null;
}

export async function completeNotionOAuthCallback(
  prisma: PrismaClient,
  code: string,
  redirectUri: string
): Promise<NotionConnectionMeta> {
  if (!isNotionOAuthConfigured()) {
    throw new Error('Notion OAuth credentials are missing on the server.');
  }

  const clientId = process.env.NOTION_CLIENT_ID!.trim();
  const clientSecret = process.env.NOTION_CLIENT_SECRET!.trim();
  const basicAuth = Buffer.from(`${clientId}:${clientSecret}`, 'utf8').toString('base64');

  const tokenUrl = assertSafeNotionApiUrl(`${NOTION_API_ORIGIN}/v1/oauth/token`);
  const res = await fetch(tokenUrl, {
    method: 'POST',
    headers: {
      Authorization: `Basic ${basicAuth}`,
      'Content-Type': 'application/json',
      Accept: 'application/json',
      'Notion-Version': NOTION_API_VERSION,
    },
    body: JSON.stringify({
      grant_type: 'authorization_code',
      code,
      redirect_uri: redirectUri,
    }),
    signal: AbortSignal.timeout(15_000),
  });

  const data = (await res.json().catch(() => ({}))) as {
    access_token?: string;
    workspace_id?: string;
    workspace_name?: string;
    workspace_icon?: string | null;
    bot_id?: string;
    owner?: {
      type?: string;
      user?: { name?: string };
    };
    error?: string;
    message?: string;
  };

  if (!res.ok || !data.access_token) {
    throw new Error(data.message || data.error || 'Notion OAuth token exchange failed.');
  }

  const meta: NotionConnectionMeta = {
    workspaceId: data.workspace_id || 'notion_workspace',
    workspaceName: data.workspace_name || 'Connected Notion Workspace',
    workspaceIcon:
      typeof data.workspace_icon === 'string' && data.workspace_icon.length <= 12
        ? data.workspace_icon
        : '📓',
    ownerName: data.owner?.user?.name || null,
    botId: data.bot_id || null,
    connectedAt: new Date().toISOString(),
  };

  await upsertWorkspaceSecret(prisma, {
    scope: SECRET_SCOPE,
    scopeId: SECRET_SCOPE_ID,
    name: TOKEN_SECRET_NAME,
    value: data.access_token,
    description: `Encrypted Notion OAuth token (${meta.workspaceName})`,
  });

  await upsertWorkspaceSecret(prisma, {
    scope: SECRET_SCOPE,
    scopeId: SECRET_SCOPE_ID,
    name: META_SECRET_NAME,
    value: JSON.stringify(meta),
    description: 'Notion OAuth workspace metadata',
  });

  return meta;
}

export async function disconnectNotionAccount(prisma: PrismaClient): Promise<void> {
  await prisma.workspaceSecret.deleteMany({
    where: {
      scope: SECRET_SCOPE,
      scopeId: SECRET_SCOPE_ID,
      name: { in: [TOKEN_SECRET_NAME, META_SECRET_NAME] },
    },
  });
}

async function probeServerNotionTokenMeta(token: string): Promise<NotionConnectionMeta | null> {
  const tokenHash = crypto.createHash('sha256').update(token).digest('hex').slice(0, 16);
  if (
    cachedServerTokenBotMeta &&
    cachedServerTokenBotMeta.tokenHash === tokenHash &&
    Date.now() - cachedServerTokenBotMeta.checkedAt < 30_000
  ) {
    return cachedServerTokenBotMeta.meta;
  }

  try {
    const meUrl = assertSafeNotionApiUrl(`${NOTION_API_ORIGIN}/v1/users/me`);
    const res = await fetch(meUrl, {
      headers: {
        Authorization: `Bearer ${token}`,
        'Notion-Version': NOTION_API_VERSION,
      },
      signal: AbortSignal.timeout(8_000),
    });
    if (!res.ok) {
      cachedServerTokenBotMeta = { checkedAt: Date.now(), tokenHash, meta: null };
      return null;
    }
    const me = (await res.json()) as {
      id?: string;
      name?: string;
      bot?: { workspace_name?: string; owner?: { user?: { name?: string } } };
    };
    const meta: NotionConnectionMeta = {
      workspaceId: me.id || 'notion_token_ws',
      workspaceName: me.bot?.workspace_name || me.name || 'Notion Integration Workspace',
      workspaceIcon: '📓',
      ownerName: me.bot?.owner?.user?.name || null,
      botId: me.id || null,
      connectedAt: new Date().toISOString(),
    };
    cachedServerTokenBotMeta = { checkedAt: Date.now(), tokenHash, meta };
    return meta;
  } catch {
    cachedServerTokenBotMeta = { checkedAt: Date.now(), tokenHash, meta: null };
    return null;
  }
}

export async function getNotionConnectionStatus(
  prisma: PrismaClient,
  req?: Request
): Promise<NotionConnectionStatus> {
  const callbackUrl = getNotionCallbackUrl(req);
  const oauthConfigured = isNotionOAuthConfigured();

  const oauthToken = await readDecryptedNotionSecret(prisma, TOKEN_SECRET_NAME);
  if (oauthToken) {
    const rawMeta = await readDecryptedNotionSecret(prisma, META_SECRET_NAME);
    let parsedMeta: NotionConnectionMeta | null = null;
    if (rawMeta) {
      try {
        parsedMeta = JSON.parse(rawMeta) as NotionConnectionMeta;
      } catch {
        parsedMeta = null;
      }
    }
    return {
      connected: true,
      authMethod: 'oauth',
      oauthConfigured,
      tokenConfigured: Boolean(await resolveServerNotionToken(prisma)),
      callbackUrl,
      workspaceName: parsedMeta?.workspaceName || 'Connected Notion Workspace',
      workspaceIcon: parsedMeta?.workspaceIcon || '📓',
      ownerName: parsedMeta?.ownerName || null,
      connectedAt: parsedMeta?.connectedAt || null,
    };
  }

  const serverToken = await resolveServerNotionToken(prisma);
  if (serverToken) {
    const botMeta = await probeServerNotionTokenMeta(serverToken);
    if (botMeta) {
      return {
        connected: true,
        authMethod: 'server_token',
        oauthConfigured,
        tokenConfigured: true,
        callbackUrl,
        workspaceName: botMeta.workspaceName,
        workspaceIcon: botMeta.workspaceIcon,
        ownerName: botMeta.ownerName,
        connectedAt: botMeta.connectedAt,
      };
    }
  }

  return {
    connected: false,
    authMethod: null,
    oauthConfigured,
    tokenConfigured: Boolean(serverToken),
    callbackUrl,
    workspaceName: null,
    workspaceIcon: null,
    ownerName: null,
    connectedAt: null,
  };
}

async function resolveActiveNotionAuth(
  prisma: PrismaClient
): Promise<{ token: string; workspaceName: string; workspaceId: string }> {
  const oauthToken = await readDecryptedNotionSecret(prisma, TOKEN_SECRET_NAME);
  if (oauthToken) {
    const rawMeta = await readDecryptedNotionSecret(prisma, META_SECRET_NAME);
    let meta: NotionConnectionMeta | null = null;
    if (rawMeta) {
      try {
        meta = JSON.parse(rawMeta) as NotionConnectionMeta;
      } catch {
        meta = null;
      }
    }
    return {
      token: oauthToken,
      workspaceName: meta?.workspaceName || 'Connected Notion Workspace',
      workspaceId: meta?.workspaceId || 'notion_oauth_ws',
    };
  }

  const serverToken = await resolveServerNotionToken(prisma);
  if (serverToken) {
    const meta = await probeServerNotionTokenMeta(serverToken);
    return {
      token: serverToken,
      workspaceName: meta?.workspaceName || 'Notion Workspace',
      workspaceId: meta?.workspaceId || 'notion_token_ws',
    };
  }

  throw new Error(
    'Notion is not connected yet. Connect via Notion OAuth or configure NOTION_API_TOKEN on the server.'
  );
}

// ---------------------------------------------------------------------------
// Rate-Limit Aware, Bounded Notion v1 Workspace Crawler
// ---------------------------------------------------------------------------

interface CrawlStats {
  rateLimitRetries: number;
  partialErrors: NotionWorkspaceFetchError[];
}

function sleepMs(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function notionFetchJson<T>(
  token: string,
  pathAndQuery: string,
  init: { method?: 'GET' | 'POST'; body?: Record<string, unknown> },
  stats: CrawlStats
): Promise<{ ok: true; status: number; data: T } | { ok: false; status: number; message: string }> {
  const safeUrl = assertSafeNotionApiUrl(`${NOTION_API_ORIGIN}${pathAndQuery}`);
  const method = init.method ?? 'GET';

  for (let attempt = 0; attempt < 4; attempt += 1) {
    try {
      const res = await fetch(safeUrl, {
        method,
        headers: {
          Authorization: `Bearer ${token}`,
          'Notion-Version': NOTION_API_VERSION,
          ...(init.body ? { 'Content-Type': 'application/json' } : {}),
        },
        body: init.body ? JSON.stringify(init.body) : undefined,
        signal: AbortSignal.timeout(15_000),
      });

      if (res.status === 429 && attempt < 3) {
        stats.rateLimitRetries += 1;
        const retryHeader = Number.parseFloat(res.headers.get('retry-after') || '');
        const waitMs =
          Number.isFinite(retryHeader) && retryHeader > 0
            ? Math.min(8_000, Math.round(retryHeader * 1000))
            : 800 * Math.pow(2, attempt);
        await sleepMs(waitMs);
        continue;
      }

      const json = (await res.json().catch(() => ({}))) as Record<string, unknown>;
      if (!res.ok) {
        const msg =
          typeof json.message === 'string'
            ? json.message
            : `Notion API responded with HTTP ${res.status}`;
        return { ok: false, status: res.status, message: msg };
      }

      return { ok: true, status: res.status, data: json as T };
    } catch (err) {
      if (attempt < 2) {
        await sleepMs(400 * (attempt + 1));
        continue;
      }
      return {
        ok: false,
        status: 503,
        message: err instanceof Error ? err.message : 'Network timeout contacting Notion API',
      };
    }
  }

  return { ok: false, status: 429, message: 'Notion API rate limit persisted after retries.' };
}

async function runPool<T>(items: T[], concurrency: number, worker: (item: T) => Promise<void>): Promise<void> {
  let cursor = 0;
  const runners = Array.from({ length: Math.max(1, Math.min(concurrency, items.length)) }, async () => {
    while (cursor < items.length) {
      const currentIdx = cursor;
      cursor += 1;
      await worker(items[currentIdx]);
    }
  });
  await Promise.all(runners);
}

async function fetchBlockTreeRecursive(
  token: string,
  blockOrPageId: string,
  stats: CrawlStats,
  depth = 0,
  maxDepth = 6
): Promise<NotionApiBlock[]> {
  if (depth > maxDepth) return [];

  const blocks: NotionApiBlock[] = [];
  const seenCursors = new Set<string>();
  let startCursor: string | undefined;
  let pagesFetched = 0;

  while (pagesFetched < 12) {
    pagesFetched += 1;
    const query = new URLSearchParams({ page_size: '100' });
    if (startCursor) query.set('start_cursor', startCursor);

    const res = await notionFetchJson<{
      results?: NotionApiBlock[];
      has_more?: boolean;
      next_cursor?: string | null;
    }>(
      token,
      `/v1/blocks/${encodeURIComponent(blockOrPageId)}/children?${query.toString()}`,
      { method: 'GET' },
      stats
    );

    if (!res.ok) {
      stats.partialErrors.push({
        resourceType: depth === 0 ? 'page_blocks' : 'block_children',
        resourceId: blockOrPageId,
        statusCode: res.status,
        message: res.message,
      });
      break;
    }

    const batch = Array.isArray(res.data.results) ? res.data.results : [];
    blocks.push(...batch);

    if (
      !res.data.has_more ||
      !res.data.next_cursor ||
      seenCursors.has(res.data.next_cursor)
    ) {
      break;
    }
    seenCursors.add(res.data.next_cursor);
    startCursor = res.data.next_cursor;
  }

  // Expand nested child blocks (skip `child_page` and `child_database` since those are fetched as top-level objects)
  const expandable = blocks.filter(
    (b) =>
      b &&
      Boolean(b.has_children) &&
      b.type !== 'child_page' &&
      b.type !== 'child_database' &&
      typeof b.id === 'string'
  );

  if (expandable.length > 0 && depth < maxDepth) {
    await runPool(expandable, 3, async (blk) => {
      blk.children = await fetchBlockTreeRecursive(token, blk.id, stats, depth + 1, maxDepth);
    });
  }

  return blocks;
}

async function queryAllDatabaseRows(
  token: string,
  databaseId: string,
  stats: CrawlStats,
  maxRows = 500
): Promise<NotionApiPage[]> {
  const rows: NotionApiPage[] = [];
  const seenCursors = new Set<string>();
  let startCursor: string | undefined;

  while (rows.length < maxRows) {
    const body: Record<string, unknown> = { page_size: 100 };
    if (startCursor) body.start_cursor = startCursor;

    const res = await notionFetchJson<{
      results?: NotionApiPage[];
      has_more?: boolean;
      next_cursor?: string | null;
    }>(
      token,
      `/v1/databases/${encodeURIComponent(databaseId)}/query`,
      { method: 'POST', body },
      stats
    );

    if (!res.ok) {
      stats.partialErrors.push({
        resourceType: 'database_query',
        resourceId: databaseId,
        statusCode: res.status,
        message: res.message,
      });
      break;
    }

    const batch = Array.isArray(res.data.results) ? res.data.results : [];
    rows.push(...batch);

    if (
      !res.data.has_more ||
      !res.data.next_cursor ||
      seenCursors.has(res.data.next_cursor)
    ) {
      break;
    }
    seenCursors.add(res.data.next_cursor);
    startCursor = res.data.next_cursor;
  }

  return rows.slice(0, maxRows);
}

export async function fetchFullNotionWorkspace(
  prisma: PrismaClient,
  options: { maxPages?: number; includeRowBodies?: boolean } = {}
): Promise<NotionWorkspaceSnapshot> {
  const auth = await resolveActiveNotionAuth(prisma);
  const maxPages = Math.max(10, Math.min(options.maxPages ?? 250, 500));
  const includeRowBodies = options.includeRowBodies !== false;

  const stats: CrawlStats = {
    rateLimitRetries: 0,
    partialErrors: [],
  };

  const discoveredPages: NotionApiPage[] = [];
  const discoveredDatabases: NotionApiDatabase[] = [];
  const seenSearchIds = new Set<string>();
  const seenSearchCursors = new Set<string>();
  let searchCursor: string | undefined;

  while (discoveredPages.length + discoveredDatabases.length < maxPages) {
    const body: Record<string, unknown> = {
      page_size: 100,
      sort: { direction: 'descending', timestamp: 'last_edited_time' },
    };
    if (searchCursor) body.start_cursor = searchCursor;

    const res = await notionFetchJson<{
      results?: Array<Record<string, unknown>>;
      has_more?: boolean;
      next_cursor?: string | null;
    }>(auth.token, '/v1/search', { method: 'POST', body }, stats);

    if (!res.ok) {
      if (discoveredPages.length === 0 && discoveredDatabases.length === 0) {
        throw new Error(`Notion search failed (HTTP ${res.status}): ${res.message}`);
      }
      stats.partialErrors.push({
        resourceType: 'search',
        resourceId: 'workspace',
        statusCode: res.status,
        message: res.message,
      });
      break;
    }

    const batch = Array.isArray(res.data.results) ? res.data.results : [];
    for (const item of batch) {
      if (!item || typeof item !== 'object' || typeof item.id !== 'string') continue;
      if (seenSearchIds.has(item.id)) continue;
      seenSearchIds.add(item.id);

      if (item.object === 'database') {
        discoveredDatabases.push(item as unknown as NotionApiDatabase);
      } else if (item.object === 'page') {
        discoveredPages.push(item as unknown as NotionApiPage);
      }
      if (discoveredPages.length + discoveredDatabases.length >= maxPages) break;
    }

    if (
      !res.data.has_more ||
      !res.data.next_cursor ||
      seenSearchCursors.has(res.data.next_cursor)
    ) {
      break;
    }
    seenSearchCursors.add(res.data.next_cursor);
    searchCursor = res.data.next_cursor;
  }

  // Separate standalone pages from database-row pages so we don't fetch duplicate rows
  const standalonePages = discoveredPages.filter(
    (p) => p.parent?.type !== 'database_id'
  );

  // Fetch block trees for all standalone pages with bounded concurrency (4)
  await runPool(standalonePages, 4, async (pg) => {
    if (pg.archived || pg.in_trash) return;
    pg.blocks = await fetchBlockTreeRecursive(auth.token, pg.id, stats, 0, 6);
  });

  // Query all database rows (and optional row body blocks, capped to keep latency crisp)
  await runPool(discoveredDatabases, 3, async (db) => {
    if (db.archived || db.in_trash) return;
    const rows = await queryAllDatabaseRows(auth.token, db.id, stats, 400);
    if (includeRowBodies && rows.length > 0) {
      const rowBodySubset = rows.slice(0, 60);
      await runPool(rowBodySubset, 4, async (rowPage) => {
        if (rowPage.archived || rowPage.in_trash) return;
        rowPage.blocks = await fetchBlockTreeRecursive(auth.token, rowPage.id, stats, 0, 4);
      });
    }
    db.rows = rows;
  });

  return {
    version: 'notion-snapshot-v1',
    workspaceName: auth.workspaceName,
    workspaceId: auth.workspaceId,
    exportedAt: new Date().toISOString(),
    pages: standalonePages,
    databases: discoveredDatabases,
    partialErrors: stats.partialErrors,
    rateLimitRetries: stats.rateLimitRetries,
  };
}
