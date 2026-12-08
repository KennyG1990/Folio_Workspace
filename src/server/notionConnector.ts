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
const LEGACY_SECRET_SCOPE_ID = 'notion_oauth';
const MULTI_WS_SCOPE_PREFIX = 'notion_oauth_ws_';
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

export interface NotionWorkspaceConnectionItem extends NotionConnectionMeta {
  authMethod: 'oauth' | 'server_token';
}

export interface NotionConnectionStatus {
  connected: boolean;
  connectedCount: number;
  authMethod: 'oauth' | 'server_token' | null;
  oauthConfigured: boolean;
  tokenConfigured: boolean;
  callbackUrl: string;
  workspaceName: string | null;
  workspaceIcon: string | null;
  ownerName: string | null;
  connectedAt: string | null;
  connections: NotionWorkspaceConnectionItem[];
  storedUndecryptableCount?: number;
  reconnectHint?: string | null;
}

interface ResolvedNotionWorkspaceAuth {
  token: string;
  workspaceId: string;
  workspaceName: string;
  workspaceIcon: string | null;
  ownerName: string | null;
  botId: string | null;
  connectedAt: string;
  authMethod: 'oauth' | 'server_token';
}

const pendingOAuthStates = new Map<string, { createdAt: number; redirectUri: string }>();
const cachedServerTokenBotMetaByHash = new Map<
  string,
  { checkedAt: number; meta: NotionConnectionMeta | null }
>();

function pruneOAuthStates(): void {
  const cutoff = Date.now() - 10 * 60_000;
  for (const [state, meta] of pendingOAuthStates.entries()) {
    if (meta.createdAt < cutoff) pendingOAuthStates.delete(state);
  }
}

function sanitizeWorkspaceScopeSuffix(rawWorkspaceId: string): string {
  const cleaned = rawWorkspaceId
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 48);
  return cleaned || 'default';
}

function toOAuthScopeId(workspaceId: string): string {
  return `${MULTI_WS_SCOPE_PREFIX}${sanitizeWorkspaceScopeSuffix(workspaceId)}`;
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
    const host =
      req.get('x-forwarded-host')?.split(',')[0]?.trim() ||
      req.get('host') ||
      'localhost:3000';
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

/**
 * Reads all stored Notion OAuth workspace connections (supporting 50+ workspaces
 * without overwriting earlier ones, plus seamless compatibility with legacy `notion_oauth`).
 */
async function countUndecryptableNotionTokens(prisma: PrismaClient): Promise<number> {
  const rows = await prisma.workspaceSecret.findMany({
    where: {
      OR: [
        { name: TOKEN_SECRET_NAME },
        { name: 'NOTION_API_TOKEN' },
        { name: { startsWith: 'NOTION_API_TOKEN_' } },
      ],
    },
  });
  let failed = 0;
  for (const row of rows) {
    const plain = decryptSecretValue({
      encryptedValue: row.encryptedValue,
      iv: row.iv,
      authTag: row.authTag,
    });
    if (!plain) failed += 1;
  }
  return failed;
}

async function listOAuthConnections(
  prisma: PrismaClient
): Promise<ResolvedNotionWorkspaceAuth[]> {
  const rows = await prisma.workspaceSecret.findMany({
    where: {
      scope: SECRET_SCOPE,
      OR: [
        { scopeId: { startsWith: MULTI_WS_SCOPE_PREFIX } },
        { scopeId: LEGACY_SECRET_SCOPE_ID },
      ],
      name: { in: [TOKEN_SECRET_NAME, META_SECRET_NAME] },
    },
    orderBy: { updatedAt: 'desc' },
  });

  const grouped = new Map<string, { token?: string; metaRaw?: string; updatedAt: Date }>();
  for (const row of rows) {
    const plain = decryptSecretValue({
      encryptedValue: row.encryptedValue,
      iv: row.iv,
      authTag: row.authTag,
    });
    if (!plain) continue;
    const entry = grouped.get(row.scopeId) ?? { updatedAt: row.updatedAt };
    if (row.updatedAt > entry.updatedAt) entry.updatedAt = row.updatedAt;
    if (row.name === TOKEN_SECRET_NAME) entry.token = plain.trim();
    if (row.name === META_SECRET_NAME) entry.metaRaw = plain;
    grouped.set(row.scopeId, entry);
  }

  const resolved: ResolvedNotionWorkspaceAuth[] = [];
  const seenWorkspaceIds = new Set<string>();

  // Prefer multi-workspace scope rows over legacy single-scope row when deduplicating
  const orderedEntries = Array.from(grouped.entries()).sort(([aKey, aVal], [bKey, bVal]) => {
    const aLegacy = aKey === LEGACY_SECRET_SCOPE_ID ? 1 : 0;
    const bLegacy = bKey === LEGACY_SECRET_SCOPE_ID ? 1 : 0;
    if (aLegacy !== bLegacy) return aLegacy - bLegacy;
    return bVal.updatedAt.getTime() - aVal.updatedAt.getTime();
  });

  for (const [scopeId, item] of orderedEntries) {
    if (!item.token) continue;
    let parsedMeta: Partial<NotionConnectionMeta> | null = null;
    if (item.metaRaw) {
      try {
        parsedMeta = JSON.parse(item.metaRaw) as Partial<NotionConnectionMeta>;
      } catch {
        parsedMeta = null;
      }
    }
    const wsId =
      (typeof parsedMeta?.workspaceId === 'string' && parsedMeta.workspaceId.trim()) ||
      scopeId.replace(MULTI_WS_SCOPE_PREFIX, '') ||
      'notion_oauth_ws';
    if (seenWorkspaceIds.has(wsId)) continue;
    seenWorkspaceIds.add(wsId);

    resolved.push({
      token: item.token,
      workspaceId: wsId,
      workspaceName:
        (typeof parsedMeta?.workspaceName === 'string' && parsedMeta.workspaceName.trim()) ||
        'Connected Notion Workspace',
      workspaceIcon:
        typeof parsedMeta?.workspaceIcon === 'string' && parsedMeta.workspaceIcon.trim()
          ? parsedMeta.workspaceIcon
          : '📓',
      ownerName: typeof parsedMeta?.ownerName === 'string' ? parsedMeta.ownerName : null,
      botId: typeof parsedMeta?.botId === 'string' ? parsedMeta.botId : null,
      connectedAt:
        typeof parsedMeta?.connectedAt === 'string'
          ? parsedMeta.connectedAt
          : item.updatedAt.toISOString(),
      authMethod: 'oauth',
    });
  }

  return resolved;
}

/**
 * Collects all configured server-side Notion integration tokens (`NOTION_API_TOKEN`,
 * comma/newline-separated `NOTION_API_TOKENS`, and vault secrets `NOTION_API_TOKEN*`).
 */
async function resolveServerNotionTokens(prisma: PrismaClient): Promise<string[]> {
  const uniqueTokens: string[] = [];
  const seen = new Set<string>();
  const addToken = (raw: string | undefined | null) => {
    if (!raw) return;
    for (const part of raw.split(/[\r\n,;]+/)) {
      const tok = part.trim();
      if (tok && !seen.has(tok)) {
        seen.add(tok);
        uniqueTokens.push(tok);
      }
    }
  };

  addToken(process.env.NOTION_API_TOKEN);
  addToken(process.env.NOTION_API_TOKENS);

  const vaultRows = await prisma.workspaceSecret.findMany({
    where: {
      OR: [{ name: 'NOTION_API_TOKEN' }, { name: { startsWith: 'NOTION_API_TOKEN_' } }],
    },
    orderBy: { updatedAt: 'desc' },
  });

  for (const row of vaultRows) {
    const dec = decryptSecretValue({
      encryptedValue: row.encryptedValue,
      iv: row.iv,
      authTag: row.authTag,
    });
    addToken(dec);
  }

  return uniqueTokens;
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

  const fallbackHash = crypto
    .createHash('sha256')
    .update(data.access_token)
    .digest('hex')
    .slice(0, 12);

  const meta: NotionConnectionMeta = {
    workspaceId: data.workspace_id || `notion_ws_${fallbackHash}`,
    workspaceName: data.workspace_name || 'Connected Notion Workspace',
    workspaceIcon:
      typeof data.workspace_icon === 'string' && data.workspace_icon.length <= 12
        ? data.workspace_icon
        : '📓',
    ownerName: data.owner?.user?.name || null,
    botId: data.bot_id || null,
    connectedAt: new Date().toISOString(),
  };

  const wsScopeId = toOAuthScopeId(meta.workspaceId);

  await upsertWorkspaceSecret(prisma, {
    scope: SECRET_SCOPE,
    scopeId: wsScopeId,
    name: TOKEN_SECRET_NAME,
    value: data.access_token,
    description: `Encrypted Notion OAuth token (${meta.workspaceName})`,
  });

  await upsertWorkspaceSecret(prisma, {
    scope: SECRET_SCOPE,
    scopeId: wsScopeId,
    name: META_SECRET_NAME,
    value: JSON.stringify(meta),
    description: `Notion OAuth workspace metadata (${meta.workspaceName})`,
  });

  return meta;
}

export async function disconnectNotionAccount(
  prisma: PrismaClient,
  workspaceId?: string
): Promise<void> {
  if (workspaceId && workspaceId.trim()) {
    const targetScopeId = toOAuthScopeId(workspaceId.trim());
    await prisma.workspaceSecret.deleteMany({
      where: {
        scope: SECRET_SCOPE,
        scopeId: { in: [targetScopeId, workspaceId.trim()] },
        name: { in: [TOKEN_SECRET_NAME, META_SECRET_NAME] },
      },
    });
    // Also clean legacy single-scope row if it matches this workspaceId
    const legacyRows = await prisma.workspaceSecret.findMany({
      where: {
        scope: SECRET_SCOPE,
        scopeId: LEGACY_SECRET_SCOPE_ID,
        name: META_SECRET_NAME,
      },
    });
    for (const row of legacyRows) {
      const dec = decryptSecretValue({
        encryptedValue: row.encryptedValue,
        iv: row.iv,
        authTag: row.authTag,
      });
      if (dec && dec.includes(workspaceId.trim())) {
        await prisma.workspaceSecret.deleteMany({
          where: {
            scope: SECRET_SCOPE,
            scopeId: LEGACY_SECRET_SCOPE_ID,
            name: { in: [TOKEN_SECRET_NAME, META_SECRET_NAME] },
          },
        });
      }
    }
    return;
  }

  await prisma.workspaceSecret.deleteMany({
    where: {
      scope: SECRET_SCOPE,
      OR: [
        { scopeId: LEGACY_SECRET_SCOPE_ID },
        { scopeId: { startsWith: MULTI_WS_SCOPE_PREFIX } },
      ],
      name: { in: [TOKEN_SECRET_NAME, META_SECRET_NAME] },
    },
  });
}

async function probeServerNotionTokenMeta(
  token: string,
  indexHint = 0
): Promise<NotionConnectionMeta | null> {
  const tokenHash = crypto.createHash('sha256').update(token).digest('hex').slice(0, 16);
  const cached = cachedServerTokenBotMetaByHash.get(tokenHash);
  if (cached && Date.now() - cached.checkedAt < 30_000) {
    return cached.meta;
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
      cachedServerTokenBotMetaByHash.set(tokenHash, { checkedAt: Date.now(), meta: null });
      return null;
    }
    const me = (await res.json()) as {
      id?: string;
      name?: string;
      bot?: { workspace_name?: string; owner?: { user?: { name?: string } } };
    };
    const meta: NotionConnectionMeta = {
      workspaceId: me.id || `notion_token_ws_${tokenHash.slice(0, 8)}`,
      workspaceName:
        me.bot?.workspace_name ||
        me.name ||
        `Notion Integration Workspace ${indexHint + 1}`,
      workspaceIcon: '📓',
      ownerName: me.bot?.owner?.user?.name || null,
      botId: me.id || null,
      connectedAt: new Date().toISOString(),
    };
    cachedServerTokenBotMetaByHash.set(tokenHash, { checkedAt: Date.now(), meta });
    return meta;
  } catch {
    cachedServerTokenBotMetaByHash.set(tokenHash, { checkedAt: Date.now(), meta: null });
    return null;
  }
}

async function resolveAllNotionConnections(
  prisma: PrismaClient
): Promise<{ connections: ResolvedNotionWorkspaceAuth[]; tokenConfigured: boolean }> {
  const oauthConnections = await listOAuthConnections(prisma);
  const serverTokens = await resolveServerNotionTokens(prisma);
  const seenIds = new Set(oauthConnections.map((c) => c.workspaceId));
  const combined: ResolvedNotionWorkspaceAuth[] = [...oauthConnections];

  if (serverTokens.length > 0) {
    const probed: Array<ResolvedNotionWorkspaceAuth | null> = new Array(
      serverTokens.length
    ).fill(null);
    await runPool(
      serverTokens.map((tok, idx) => ({ tok, idx })),
      6,
      async ({ tok, idx }) => {
        const meta = await probeServerNotionTokenMeta(tok, idx);
        if (!meta) return;
        probed[idx] = {
          ...meta,
          token: tok,
          authMethod: 'server_token',
        };
      }
    );
    for (const item of probed) {
      if (item && !seenIds.has(item.workspaceId)) {
        seenIds.add(item.workspaceId);
        combined.push(item);
      }
    }
  }

  return {
    connections: combined,
    tokenConfigured: serverTokens.length > 0,
  };
}

export async function getNotionConnectionStatus(
  prisma: PrismaClient,
  req?: Request
): Promise<NotionConnectionStatus> {
  const callbackUrl = getNotionCallbackUrl(req);
  const oauthConfigured = isNotionOAuthConfigured();
  const [resolved, storedUndecryptableCount] = await Promise.all([
    resolveAllNotionConnections(prisma),
    countUndecryptableNotionTokens(prisma),
  ]);
  const { connections, tokenConfigured } = resolved;

  const publicConnections: NotionWorkspaceConnectionItem[] = connections.map((c) => ({
    workspaceId: c.workspaceId,
    workspaceName: c.workspaceName,
    workspaceIcon: c.workspaceIcon,
    ownerName: c.ownerName,
    botId: c.botId,
    connectedAt: c.connectedAt,
    authMethod: c.authMethod,
  }));

  if (publicConnections.length > 0) {
    const primary = publicConnections[0];
    return {
      connected: true,
      connectedCount: publicConnections.length,
      authMethod: primary.authMethod,
      oauthConfigured,
      tokenConfigured,
      callbackUrl,
      workspaceName:
        publicConnections.length === 1
          ? primary.workspaceName
          : `${publicConnections.length} Notion Workspaces Connected`,
      workspaceIcon: primary.workspaceIcon || '📓',
      ownerName: primary.ownerName,
      connectedAt: primary.connectedAt,
      connections: publicConnections,
      storedUndecryptableCount,
      reconnectHint: null,
    };
  }

  const reconnectHint =
    storedUndecryptableCount > 0
      ? `Found ${storedUndecryptableCount} stored Notion token(s) encrypted under a prior vault key (.folio-vault.key rotated because FOLIO_SECRETS_KEY was not pinned in Secrets). Pin FOLIO_SECRETS_KEY in environment secrets and click Connect Notion once to re-seal.`
      : null;

  return {
    connected: false,
    connectedCount: 0,
    authMethod: null,
    oauthConfigured,
    tokenConfigured,
    callbackUrl,
    workspaceName: null,
    workspaceIcon: null,
    ownerName: null,
    connectedAt: null,
    connections: [],
    storedUndecryptableCount,
    reconnectHint,
  };
}

// ---------------------------------------------------------------------------
// Rate-Limit Aware, Bounded Notion v1 Multi-Workspace Crawler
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
): Promise<
  { ok: true; status: number; data: T } | { ok: false; status: number; message: string }
> {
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
        message:
          err instanceof Error ? err.message : 'Network timeout contacting Notion API',
      };
    }
  }

  return { ok: false, status: 429, message: 'Notion API rate limit persisted after retries.' };
}

async function runPool<T>(
  items: T[],
  concurrency: number,
  worker: (item: T) => Promise<void>
): Promise<void> {
  if (items.length === 0) return;
  let cursor = 0;
  const runners = Array.from(
    { length: Math.max(1, Math.min(concurrency, items.length)) },
    async () => {
      while (cursor < items.length) {
        const currentIdx = cursor;
        cursor += 1;
        await worker(items[currentIdx]);
      }
    }
  );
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
      blk.children = await fetchBlockTreeRecursive(
        token,
        blk.id,
        stats,
        depth + 1,
        maxDepth
      );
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

function compactUuid(id: string | undefined): string {
  return (id || '').replace(/-/g, '').toLowerCase();
}

function collectChildReferencesFromBlocks(
  blocks: NotionApiBlock[] | undefined,
  childPageIds: Set<string>,
  childDbIds: Set<string>
): void {
  if (!Array.isArray(blocks)) return;
  for (const b of blocks) {
    if (!b || typeof b !== 'object') continue;
    if (b.type === 'child_page' && typeof b.id === 'string') {
      childPageIds.add(b.id);
    } else if (b.type === 'child_database' && typeof b.id === 'string') {
      childDbIds.add(b.id);
    }
    if (Array.isArray(b.children)) {
      collectChildReferencesFromBlocks(b.children, childPageIds, childDbIds);
    }
  }
}

async function crawlSingleNotionWorkspace(
  auth: ResolvedNotionWorkspaceAuth,
  maxPages: number,
  includeRowBodies: boolean
): Promise<NotionWorkspaceSnapshot> {
  const stats: CrawlStats = {
    rateLimitRetries: 0,
    partialErrors: [],
  };

  const standalonePages: NotionApiPage[] = [];
  const databaseRowCandidates: NotionApiPage[] = [];
  const discoveredDatabases: NotionApiDatabase[] = [];
  const seenCompactIds = new Set<string>();
  const seenSearchCursors = new Set<string>();
  let searchCursor: string | undefined;
  let searchRequests = 0;
  const maxSearchRequests = 60; // Up to 6,000 Notion search items scanned so DB rows never crowd out top-level pages

  while (
    standalonePages.length + discoveredDatabases.length < maxPages &&
    searchRequests < maxSearchRequests
  ) {
    searchRequests += 1;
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
      if (
        standalonePages.length === 0 &&
        discoveredDatabases.length === 0 &&
        databaseRowCandidates.length === 0
      ) {
        throw new Error(`Notion search failed (HTTP ${res.status}): ${res.message}`);
      }
      stats.partialErrors.push({
        resourceType: 'search',
        resourceId: auth.workspaceId,
        statusCode: res.status,
        message: res.message,
      });
      break;
    }

    const batch = Array.isArray(res.data.results) ? res.data.results : [];
    for (const item of batch) {
      if (!item || typeof item !== 'object' || typeof item.id !== 'string') continue;
      const cid = compactUuid(item.id);
      if (!cid || seenCompactIds.has(cid)) continue;
      seenCompactIds.add(cid);

      if (item.object === 'database') {
        discoveredDatabases.push(item as unknown as NotionApiDatabase);
      } else if (item.object === 'page') {
        const pg = item as unknown as NotionApiPage;
        if (pg.parent?.type === 'database_id') {
          if (databaseRowCandidates.length < 1000) {
            databaseRowCandidates.push(pg);
          }
        } else {
          standalonePages.push(pg);
        }
      }
      if (standalonePages.length + discoveredDatabases.length >= maxPages) break;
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

  // Preserve individually-shared database row pages whose parent database wasn't itself shared
  const discoveredDbCompactIds = new Set(
    discoveredDatabases.map((db) => compactUuid(db.id))
  );
  for (const rowPg of databaseRowCandidates) {
    if (standalonePages.length + discoveredDatabases.length >= maxPages) break;
    const parentDbId =
      rowPg.parent?.type === 'database_id'
        ? compactUuid((rowPg.parent as { database_id?: string }).database_id)
        : '';
    if (!parentDbId || !discoveredDbCompactIds.has(parentDbId)) {
      standalonePages.push(rowPg);
    }
  }

  await runPool(standalonePages, 4, async (pg) => {
    if (pg.archived || pg.in_trash) return;
    pg.blocks = await fetchBlockTreeRecursive(auth.token, pg.id, stats, 0, 6);
  });

  // Hydrate any nested `child_page` or `child_database` blocks not yet returned by /v1/search
  const childPageRefs = new Set<string>();
  const childDbRefs = new Set<string>();
  for (const pg of standalonePages) {
    collectChildReferencesFromBlocks(pg.blocks, childPageRefs, childDbRefs);
  }

  const missingChildPageIds = Array.from(childPageRefs).filter(
    (id) => !seenCompactIds.has(compactUuid(id))
  );
  const missingChildDbIds = Array.from(childDbRefs).filter(
    (id) => !seenCompactIds.has(compactUuid(id))
  );

  if (
    missingChildPageIds.length > 0 &&
    standalonePages.length + discoveredDatabases.length < maxPages
  ) {
    const budget = Math.max(
      0,
      maxPages - (standalonePages.length + discoveredDatabases.length)
    );
    await runPool(missingChildPageIds.slice(0, budget), 4, async (pageId) => {
      const pgRes = await notionFetchJson<NotionApiPage>(
        auth.token,
        `/v1/pages/${encodeURIComponent(pageId)}`,
        { method: 'GET' },
        stats
      );
      if (pgRes.ok && pgRes.data && typeof pgRes.data.id === 'string') {
        seenCompactIds.add(compactUuid(pgRes.data.id));
        if (!pgRes.data.archived && !pgRes.data.in_trash) {
          pgRes.data.blocks = await fetchBlockTreeRecursive(
            auth.token,
            pgRes.data.id,
            stats,
            0,
            5
          );
        }
        standalonePages.push(pgRes.data);
      }
    });
  }

  if (
    missingChildDbIds.length > 0 &&
    standalonePages.length + discoveredDatabases.length < maxPages
  ) {
    const budget = Math.max(
      0,
      maxPages - (standalonePages.length + discoveredDatabases.length)
    );
    await runPool(missingChildDbIds.slice(0, budget), 3, async (dbId) => {
      const dbRes = await notionFetchJson<NotionApiDatabase>(
        auth.token,
        `/v1/databases/${encodeURIComponent(dbId)}`,
        { method: 'GET' },
        stats
      );
      if (dbRes.ok && dbRes.data && typeof dbRes.data.id === 'string') {
        seenCompactIds.add(compactUuid(dbRes.data.id));
        discoveredDatabases.push(dbRes.data);
      }
    });
  }

  await runPool(discoveredDatabases, 3, async (db) => {
    if (db.archived || db.in_trash) return;
    const rows = await queryAllDatabaseRows(auth.token, db.id, stats, 500);
    if (includeRowBodies && rows.length > 0) {
      const rowBodySubset = rows.slice(0, 80);
      await runPool(rowBodySubset, 4, async (rowPage) => {
        if (rowPage.archived || rowPage.in_trash) return;
        rowPage.blocks = await fetchBlockTreeRecursive(
          auth.token,
          rowPage.id,
          stats,
          0,
          4
        );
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

export async function fetchNotionWorkspacesBatch(
  prisma: PrismaClient,
  options: {
    workspaceIds?: string[];
    maxPages?: number;
    includeRowBodies?: boolean;
  } = {}
): Promise<{
  snapshot: NotionWorkspaceSnapshot;
  snapshots: NotionWorkspaceSnapshot[];
  failedWorkspaces: Array<{ workspaceId: string; workspaceName: string; error: string }>;
}> {
  const { connections } = await resolveAllNotionConnections(prisma);
  if (connections.length === 0) {
    throw new Error(
      'Notion is not connected yet. Connect one or more Notion workspaces via OAuth or configure NOTION_API_TOKEN / NOTION_API_TOKENS on the server.'
    );
  }

  const requestedSet =
    options.workspaceIds && options.workspaceIds.length > 0
      ? new Set(options.workspaceIds)
      : null;

  const selectedConnections = requestedSet
    ? connections.filter((c) => requestedSet.has(c.workspaceId))
    : connections;

  if (selectedConnections.length === 0) {
    throw new Error('None of the requested Notion workspace IDs matched active connections.');
  }

  const maxPages = Math.max(10, Math.min(options.maxPages ?? 2000, 5000));
  const includeRowBodies = options.includeRowBodies !== false;

  const orderedSnapshots: Array<NotionWorkspaceSnapshot | null> = new Array(
    selectedConnections.length
  ).fill(null);
  const failedWorkspaces: Array<{
    workspaceId: string;
    workspaceName: string;
    error: string;
  }> = [];

  await runPool(
    selectedConnections.map((conn, idx) => ({ conn, idx })),
    3,
    async ({ conn, idx }) => {
      try {
        orderedSnapshots[idx] = await crawlSingleNotionWorkspace(
          conn,
          maxPages,
          includeRowBodies
        );
      } catch (err) {
        failedWorkspaces.push({
          workspaceId: conn.workspaceId,
          workspaceName: conn.workspaceName,
          error: err instanceof Error ? err.message : 'Workspace scan failed.',
        });
      }
    }
  );

  const snapshots = orderedSnapshots.filter(
    (s): s is NotionWorkspaceSnapshot => s !== null
  );
  if (snapshots.length === 0) {
    const firstErr = failedWorkspaces[0]?.error || 'Unable to scan Notion workspaces.';
    throw new Error(firstErr);
  }

  return {
    snapshot: snapshots[0],
    snapshots,
    failedWorkspaces,
  };
}

export async function fetchFullNotionWorkspace(
  prisma: PrismaClient,
  options: { maxPages?: number; includeRowBodies?: boolean; workspaceIds?: string[] } = {}
): Promise<NotionWorkspaceSnapshot> {
  const batch = await fetchNotionWorkspacesBatch(prisma, options);
  return batch.snapshot;
}

function extractPlainRichText(arr: unknown): string {
  if (!Array.isArray(arr)) return '';
  return arr
    .map((item) => {
      if (item && typeof item === 'object' && 'plain_text' in item) {
        return String((item as { plain_text?: unknown }).plain_text ?? '');
      }
      return '';
    })
    .join('');
}

function extractNotionPageTitle(page: NotionApiPage): string {
  const props = page.properties;
  if (props && typeof props === 'object') {
    for (const val of Object.values(props)) {
      if (val && typeof val === 'object' && (val as { type?: string }).type === 'title') {
        const titleArr = (val as { title?: unknown }).title;
        const text = extractPlainRichText(titleArr).trim();
        if (text) return text;
      }
    }
  }
  return `Notion Page ${page.id.slice(0, 8)}`;
}

function renderNotionBlocksToMarkdown(blocks: NotionApiBlock[] | undefined, depth = 0): string {
  if (!Array.isArray(blocks) || blocks.length === 0) return '';
  const indent = '  '.repeat(Math.min(4, depth));
  const lines: string[] = [];

  for (const b of blocks) {
    if (!b || typeof b !== 'object' || typeof b.type !== 'string') continue;
    const payload = (b as Record<string, unknown>)[b.type] as Record<string, unknown> | undefined;
    const text = payload ? extractPlainRichText(payload.rich_text).trim() : '';

    if (b.type === 'heading_1') lines.push(`# ${text}`);
    else if (b.type === 'heading_2') lines.push(`## ${text}`);
    else if (b.type === 'heading_3') lines.push(`### ${text}`);
    else if (b.type === 'bulleted_list_item') lines.push(`${indent}- ${text}`);
    else if (b.type === 'numbered_list_item') lines.push(`${indent}1. ${text}`);
    else if (b.type === 'to_do') {
      const checked = Boolean(payload?.checked);
      lines.push(`${indent}- [${checked ? 'x' : ' '}] ${text}`);
    } else if (b.type === 'quote' || b.type === 'callout') {
      if (text) lines.push(`> ${text}`);
    } else if (b.type === 'code') {
      const lang = typeof payload?.language === 'string' ? payload.language : '';
      lines.push(`\`\`\`${lang}\n${text}\n\`\`\``);
    } else if (b.type === 'divider') {
      lines.push('---');
    } else if (b.type === 'child_page') {
      const childTitle = typeof payload?.title === 'string' ? payload.title : b.id;
      lines.push(`${indent}- [Child Page] ${childTitle}`);
    } else if (text) {
      lines.push(`${indent}${text}`);
    }

    if (Array.isArray(b.children) && b.children.length > 0) {
      const childMd = renderNotionBlocksToMarkdown(b.children, depth + 1);
      if (childMd) lines.push(childMd);
    }
  }

  return lines.join('\n');
}

/**
 * Fetches specific Notion page UUIDs (and optional search query matches like "AiLive")
 * and converts their block trees to clean Markdown for Mission Control sync.
 */
export async function fetchTargetedNotionPages(
  prisma: PrismaClient,
  options: { pageIds?: string[]; searchQuery?: string }
): Promise<{ pages: Array<{ id: string; title: string; markdown: string }> }> {
  const { connections } = await resolveAllNotionConnections(prisma);
  if (connections.length === 0) {
    return { pages: [] };
  }

  const stats: CrawlStats = { rateLimitRetries: 0, partialErrors: [] };
  const candidateIds: string[] = [...(options.pageIds || [])];
  const primaryConn = connections[0];

  if (options.searchQuery && options.searchQuery.trim()) {
    const searchRes = await notionFetchJson<{ results?: Array<{ object?: string; id?: string }> }>(
      primaryConn.token,
      '/v1/search',
      {
        method: 'POST',
        body: {
          query: options.searchQuery.trim(),
          page_size: 8,
          filter: { property: 'object', value: 'page' },
        },
      },
      stats
    );
    if (searchRes.ok && Array.isArray(searchRes.data.results)) {
      for (const hit of searchRes.data.results.slice(0, 4)) {
        if (typeof hit.id === 'string' && !candidateIds.includes(hit.id)) {
          candidateIds.push(hit.id);
        }
      }
    }
  }

  const pages: Array<{ id: string; title: string; markdown: string }> = [];
  const seen = new Set<string>();

  for (const rawId of candidateIds.slice(0, 6)) {
    const compact = compactUuid(rawId);
    if (!compact || seen.has(compact)) continue;
    seen.add(compact);

    for (const conn of connections) {
      const pgRes = await notionFetchJson<NotionApiPage>(
        conn.token,
        `/v1/pages/${encodeURIComponent(rawId)}`,
        { method: 'GET' },
        stats
      );
      if (!pgRes.ok || !pgRes.data) continue;
      const title = extractNotionPageTitle(pgRes.data);
      const blocks = await fetchBlockTreeRecursive(conn.token, pgRes.data.id, stats, 0, 3);
      const bodyMd = renderNotionBlocksToMarkdown(blocks);
      pages.push({
        id: pgRes.data.id,
        title,
        markdown: `# ${title}\n\n${bodyMd}`.trim(),
      });
      break;
    }
  }

  return { pages };
}

