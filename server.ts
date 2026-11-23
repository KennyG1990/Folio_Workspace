import 'dotenv/config';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import express, { type Request, type Response, type NextFunction } from 'express';
import { PrismaClient } from '@prisma/client';
import { WebSocketServer, WebSocket } from 'ws';
import { z } from 'zod';
import {
  ensureDefaultAiRouteRules,
  getAiProviderStatuses,
  isSafeAiEndpointUrl,
  runAiAssist,
} from './src/server/aiRouter';
import {
  getAgentThreadDetail,
  listAgentChannels,
  listAgentThreads,
  seedDefaultAgentBoard,
} from './src/server/agentBoard';
import type { AiProviderId, AiTaskType, CollaboratorPresence } from './src/types/notion';

if (!process.env.DATABASE_URL) {
  process.env.DATABASE_URL = 'file:./folio.db';
}

const prisma = new PrismaClient();
const PORT = Number(process.env.PORT || 3000);
const isProduction = process.env.NODE_ENV === 'production';

// Ephemeral fallback secret if FOLIO_ADMIN_SECRET is unset (never hardcoded)
const RUNTIME_SIGNING_SECRET =
  process.env.FOLIO_ADMIN_SECRET || crypto.randomBytes(32).toString('hex');

function sha256Hex(value: string): string {
  return crypto.createHash('sha256').update(value).digest('hex');
}

function generateSecureToken(prefix: string): string {
  return `${prefix}_${crypto.randomBytes(24).toString('base64url')}`;
}

function timingSafeEqualsHex(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

/**
 * SSRF protection for optional custom outbound webhook URLs.
 */
function isSafeExternalWebhookUrl(rawUrl: string): boolean {
  return isSafeAiEndpointUrl(rawUrl);
}

interface VerifiedAuthContext {
  clientId: string;
  clientName: string;
  providerType: string;
  scopes: string[];
  allowedPageIds: string[];
  tokenId: string;
}

async function verifyBearerToken(req: Request): Promise<VerifiedAuthContext | null> {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) return null;
  const rawToken = authHeader.slice(7).trim();
  if (!rawToken) return null;

  const tokenHash = sha256Hex(rawToken);
  const record = await prisma.oAuthToken.findUnique({
    where: { tokenHash },
    include: { client: true },
  });

  if (!record || record.revoked || !record.client.enabled) return null;
  if (record.expiresAt.getTime() < Date.now()) return null;

  await prisma.oAuthToken.update({
    where: { id: record.id },
    data: { lastUsedAt: new Date() },
  });
  await prisma.oAuthClient.update({
    where: { id: record.client.id },
    data: { lastUsedAt: new Date() },
  });

  const scopes = safeJsonParse<string[]>(record.scopes, []);
  const allowedPageIds = safeJsonParse<string[]>(record.client.allowedPageIds, ['*']);

  return {
    clientId: record.clientId,
    clientName: record.client.name,
    providerType: record.client.providerType,
    scopes,
    allowedPageIds,
    tokenId: record.id,
  };
}

function isPageAllowed(allowedPageIds: string[], pageId: string): boolean {
  return allowedPageIds.includes('*') || allowedPageIds.includes(pageId);
}

async function recordAudit(
  provider: string,
  method: string,
  reqPath: string,
  statusCode: number,
  startMs: number,
  summary: string
): Promise<void> {
  try {
    await prisma.apiAuditLog.create({
      data: {
        provider,
        method,
        path: reqPath,
        statusCode,
        latencyMs: Math.max(0, Date.now() - startMs),
        summary: summary.slice(0, 240),
      },
    });
  } catch {
    // Non-blocking audit logging
  }
}

// ---------------------------------------------------------------------------
// REAL-TIME WEBSOCKET COLLABORATION HUB (PRESENCE + E2EE CRDT + AGENT BOARD)
// ---------------------------------------------------------------------------
interface WsClientMeta {
  clientId: string;
  workspaceId: string;
  presence: CollaboratorPresence;
}

const wsClients = new Map<WebSocket, WsClientMeta>();
const recentBroadcastOps = new Map<string, number>();

function pruneRecentOps() {
  const cutoff = Date.now() - 30_000;
  for (const [opId, ts] of recentBroadcastOps.entries()) {
    if (ts < cutoff) recentBroadcastOps.delete(opId);
  }
}

function broadcastPresence(workspaceId: string) {
  const list: CollaboratorPresence[] = [];
  for (const meta of wsClients.values()) {
    if (meta.workspaceId === workspaceId) {
      list.push(meta.presence);
    }
  }
  const payload = JSON.stringify({ type: 'presence:update', collaborators: list });
  for (const [sock, meta] of wsClients.entries()) {
    if (meta.workspaceId === workspaceId && sock.readyState === WebSocket.OPEN) {
      sock.send(payload);
    }
  }
}

function broadcastEncryptedEnvelope(
  workspaceId: string,
  envelope: Record<string, unknown>,
  excludeSocket?: WebSocket
) {
  const opId = typeof envelope.opId === 'string' ? envelope.opId : '';
  if (opId) {
    pruneRecentOps();
    if (recentBroadcastOps.has(opId)) return;
    recentBroadcastOps.set(opId, Date.now());
  }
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
}

function broadcastAgentBoardEvent(event: Record<string, unknown>) {
  const payload = JSON.stringify({ type: 'agent_board:event', event });
  for (const sock of wsClients.keys()) {
    if (sock.readyState === WebSocket.OPEN) {
      sock.send(payload);
    }
  }
}

async function seedDefaultDatabaseState(): Promise<void> {
  try {
    await prisma.$queryRawUnsafe('PRAGMA journal_mode = WAL;');
    await prisma.$queryRawUnsafe('PRAGMA synchronous = NORMAL;');
  } catch {
    // SQLite pragma optional
  }

  const existingRoute = await prisma.customRoute.findUnique({
    where: { slug: 'roadmap-feed' },
  });
  if (!existingRoute) {
    await prisma.customRoute.create({
      data: {
        name: 'Product Roadmap JSON Feed',
        slug: 'roadmap-feed',
        method: 'GET',
        actionType: 'query_database',
        targetPageId: 'page_roadmap',
        requireAuth: true,
        enabled: true,
      },
    });
  }

  await ensureDefaultAiRouteRules(prisma);
  await seedDefaultAgentBoard(prisma);
}

async function bootstrapServer() {
  await seedDefaultDatabaseState();

  const app = express();
  app.set('trust proxy', 1);
  app.use(express.json({ limit: '5mb' }));

  app.use((_req: Request, res: Response, next: NextFunction) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    next();
  });

  // ---------------------------------------------------------------------------
  // 1. HEALTH & DISCOVERY
  // ---------------------------------------------------------------------------
  app.get('/api/health', async (_req, res) => {
    const [records, ops, clients, routes, threads] = await Promise.all([
      prisma.encryptedRecord.count(),
      prisma.crdtOperation.count(),
      prisma.oAuthClient.count(),
      prisma.customRoute.count(),
      prisma.agentThread.count(),
    ]);
    res.json({
      status: 'ok',
      engine: 'SQLite + Prisma + WebSocket CRDT',
      encryptedRecords: records,
      crdtOperations: ops,
      oauthClients: clients,
      customRoutes: routes,
      agentThreads: threads,
      activeCollaborators: wsClients.size,
    });
  });

  app.get('/.well-known/oauth-authorization-server', (req, res) => {
    const baseUrl =
      process.env.APP_URL && process.env.APP_URL !== 'MY_APP_URL'
        ? process.env.APP_URL.replace(/\/$/, '')
        : `${req.protocol}://${req.get('host')}`;
    res.json({
      issuer: baseUrl,
      authorization_endpoint: `${baseUrl}/api/oauth/authorize`,
      token_endpoint: `${baseUrl}/api/oauth/token`,
      revocation_endpoint: `${baseUrl}/api/oauth/revoke`,
      response_types_supported: ['code'],
      grant_types_supported: ['authorization_code', 'client_credentials'],
      code_challenge_methods_supported: ['S256'],
      scopes_supported: ['pages:read', 'pages:write', 'databases:read', 'mcp:execute'],
      token_endpoint_auth_methods_supported: ['client_secret_post', 'none'],
    });
  });

  // ---------------------------------------------------------------------------
  // 2. E2EE VAULT METADATA & ENCRYPTED CRDT SYNC
  // ---------------------------------------------------------------------------
  app.get('/api/vault/meta', async (_req, res) => {
    const vault = await prisma.workspaceVault.findUnique({ where: { id: 'default' } });
    const [recordCount, opCount, agentDocs] = await Promise.all([
      prisma.encryptedRecord.count({ where: { workspaceId: 'default' } }),
      prisma.crdtOperation.count({ where: { workspaceId: 'default' } }),
      prisma.agentDocumentIndex.count({ where: { workspaceId: 'default' } }),
    ]);

    res.json({
      vault: vault
        ? {
            workspaceId: vault.id,
            name: vault.name,
            salt: vault.salt,
            keyFingerprint: vault.keyFingerprint,
            keyVersion: vault.keyVersion,
            hasPassphrase: Boolean(vault.verifierCipher),
            verifierIv: vault.verifierIv,
            verifierCipher: vault.verifierCipher,
            updatedAt: vault.updatedAt,
          }
        : null,
      stats: {
        encryptedRecords: recordCount,
        crdtOperations: opCount,
        agentIndexedPages: agentDocs,
      },
    });
  });

  const vaultMetaSchema = z.object({
    name: z.string().min(1).max(120).optional(),
    salt: z.string().min(8).max(128),
    keyFingerprint: z.string().min(8).max(64),
    keyVersion: z.number().int().min(1).default(1),
    verifierIv: z.string().nullable().optional(),
    verifierCipher: z.string().nullable().optional(),
  });

  app.post('/api/vault/meta', async (req, res) => {
    const parsed = vaultMetaSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid vault metadata payload', details: parsed.error.flatten() });
      return;
    }

    const data = parsed.data;
    const vault = await prisma.workspaceVault.upsert({
      where: { id: 'default' },
      update: {
        name: data.name ?? 'Folio Workspace',
        salt: data.salt,
        keyFingerprint: data.keyFingerprint,
        keyVersion: data.keyVersion,
        verifierIv: data.verifierIv ?? null,
        verifierCipher: data.verifierCipher ?? null,
      },
      create: {
        id: 'default',
        name: data.name ?? 'Folio Workspace',
        salt: data.salt,
        keyFingerprint: data.keyFingerprint,
        keyVersion: data.keyVersion,
        verifierIv: data.verifierIv ?? null,
        verifierCipher: data.verifierCipher ?? null,
      },
    });

    res.json({
      vault: {
        workspaceId: vault.id,
        salt: vault.salt,
        keyFingerprint: vault.keyFingerprint,
        keyVersion: vault.keyVersion,
        hasPassphrase: Boolean(vault.verifierCipher),
        verifierIv: vault.verifierIv,
        verifierCipher: vault.verifierCipher,
      },
    });
  });

  const envelopeSchema = z.object({
    id: z.string().min(1).max(128),
    opId: z.string().min(1).max(128).optional(),
    entityType: z.enum(['page']),
    entityId: z.string().min(1).max(128),
    hlc: z.string().min(5).max(80),
    deviceId: z.string().min(1).max(64),
    keyVersion: z.number().int().min(1),
    iv: z.string().min(8).max(128),
    ciphertext: z.string().min(12).max(2_000_000),
    deleted: z.boolean().default(false),
  });

  const pushSyncSchema = z.object({
    workspaceId: z.string().default('default'),
    envelopes: z.array(envelopeSchema).max(200),
  });

  app.post('/api/sync/push', async (req, res) => {
    const parsed = pushSyncSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid sync batch', details: parsed.error.flatten() });
      return;
    }

    const { workspaceId, envelopes } = parsed.data;
    let accepted = 0;

    for (const env of envelopes) {
      const existing = await prisma.encryptedRecord.findUnique({
        where: {
          workspaceId_entityType_entityId: {
            workspaceId,
            entityType: env.entityType,
            entityId: env.entityId,
          },
        },
      });

      if (!existing || env.hlc >= existing.hlc) {
        await prisma.encryptedRecord.upsert({
          where: {
            workspaceId_entityType_entityId: {
              workspaceId,
              entityType: env.entityType,
              entityId: env.entityId,
            },
          },
          update: {
            hlc: env.hlc,
            deviceId: env.deviceId,
            keyVersion: env.keyVersion,
            iv: env.iv,
            ciphertext: env.ciphertext,
            deleted: env.deleted,
          },
          create: {
            id: env.id,
            workspaceId,
            entityType: env.entityType,
            entityId: env.entityId,
            hlc: env.hlc,
            deviceId: env.deviceId,
            keyVersion: env.keyVersion,
            iv: env.iv,
            ciphertext: env.ciphertext,
            deleted: env.deleted,
          },
        });
      }

      const opId = env.opId || `${env.entityId}:${env.hlc}`;
      await prisma.crdtOperation.upsert({
        where: { opId },
        update: {},
        create: {
          opId,
          workspaceId,
          entityType: env.entityType,
          entityId: env.entityId,
          hlc: env.hlc,
          deviceId: env.deviceId,
          keyVersion: env.keyVersion,
          iv: env.iv,
          ciphertext: env.ciphertext,
        },
      });

      // Fan out encrypted delta to connected WebSocket collaborators
      broadcastEncryptedEnvelope(workspaceId, { ...env, opId });
      accepted += 1;
    }

    const latestOp = await prisma.crdtOperation.findFirst({
      where: { workspaceId },
      orderBy: { seq: 'desc' },
      select: { seq: true },
    });

    res.json({
      accepted,
      latestSeq: latestOp?.seq ?? 0,
      serverTime: Date.now(),
    });
  });

  app.get('/api/sync/pull', async (req, res) => {
    const workspaceId = String(req.query.workspaceId || 'default');
    const sinceSeq = Number.parseInt(String(req.query.sinceSeq || '0'), 10) || 0;

    const latestOp = await prisma.crdtOperation.findFirst({
      where: { workspaceId },
      orderBy: { seq: 'desc' },
      select: { seq: true },
    });

    if (sinceSeq === 0) {
      const records = await prisma.encryptedRecord.findMany({
        where: { workspaceId },
        orderBy: { hlc: 'asc' },
      });
      res.json({
        mode: 'snapshot',
        latestSeq: latestOp?.seq ?? 0,
        envelopes: records.map((r) => ({
          id: r.id,
          entityType: r.entityType,
          entityId: r.entityId,
          hlc: r.hlc,
          deviceId: r.deviceId,
          keyVersion: r.keyVersion,
          iv: r.iv,
          ciphertext: r.ciphertext,
          deleted: r.deleted,
        })),
      });
      return;
    }

    const ops = await prisma.crdtOperation.findMany({
      where: { workspaceId, seq: { gt: sinceSeq } },
      orderBy: { seq: 'asc' },
      take: 300,
    });

    res.json({
      mode: 'delta',
      latestSeq: latestOp?.seq ?? sinceSeq,
      envelopes: ops.map((op) => ({
        id: op.opId,
        opId: op.opId,
        entityType: op.entityType,
        entityId: op.entityId,
        hlc: op.hlc,
        deviceId: op.deviceId,
        keyVersion: op.keyVersion,
        iv: op.iv,
        ciphertext: op.ciphertext,
        deleted: false,
      })),
    });
  });

  app.get('/api/sync/inspect', async (_req, res) => {
    const rows = await prisma.encryptedRecord.findMany({
      where: { workspaceId: 'default' },
      orderBy: { updatedAt: 'desc' },
      take: 12,
    });
    res.json({
      records: rows.map((r) => ({
        entityId: r.entityId,
        hlc: r.hlc,
        deviceId: r.deviceId,
        keyVersion: r.keyVersion,
        ivPreview: r.iv,
        ciphertextPreview: `${r.ciphertext.slice(0, 68)}...`,
        ciphertextBytes: r.ciphertext.length,
        updatedAt: r.updatedAt,
      })),
    });
  });

  // ---------------------------------------------------------------------------
  // 3. OPT-IN SCOPED AGENT DOCUMENT INDEX
  // ---------------------------------------------------------------------------
  const agentIndexSyncSchema = z.object({
    pages: z.array(
      z.object({
        id: z.string().min(1).max(128),
        title: z.string().max(300),
        icon: z.string().max(16).default('📄'),
        pageType: z.enum(['page', 'database']).default('page'),
        parentId: z.string().nullable().optional(),
        markdown: z.string().max(500_000),
        dbJson: z.string().nullable().optional(),
        tags: z.array(z.string()).default([]),
        mcpExposed: z.boolean(),
        isTrashed: z.boolean(),
      })
    ),
  });

  app.post('/api/agent-index/sync', async (req, res) => {
    const parsed = agentIndexSyncSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid agent index payload' });
      return;
    }

    const exposedIds: string[] = [];
    for (const p of parsed.data.pages) {
      if (p.mcpExposed && !p.isTrashed) {
        exposedIds.push(p.id);
        await prisma.agentDocumentIndex.upsert({
          where: { id: p.id },
          update: {
            title: p.title,
            icon: p.icon,
            pageType: p.pageType,
            parentId: p.parentId ?? null,
            markdown: p.markdown,
            dbJson: p.dbJson ?? null,
            tags: JSON.stringify(p.tags),
          },
          create: {
            id: p.id,
            workspaceId: 'default',
            title: p.title,
            icon: p.icon,
            pageType: p.pageType,
            parentId: p.parentId ?? null,
            markdown: p.markdown,
            dbJson: p.dbJson ?? null,
            tags: JSON.stringify(p.tags),
          },
        });
      } else {
        await prisma.agentDocumentIndex.deleteMany({
          where: { id: p.id },
        });
      }
    }

    res.json({ indexedCount: exposedIds.length });
  });

  // ---------------------------------------------------------------------------
  // 4. PRIVACY-FIRST AI ROUTER (CODEX, CHATGPT, CLAUDE, CUSTOM, SERVER AI)
  // ---------------------------------------------------------------------------
  app.get('/api/ai/providers', async (_req, res) => {
    const rules = await prisma.aiRouteRule.findMany({ orderBy: { taskType: 'asc' } });
    res.json({
      providers: getAiProviderStatuses(),
      routes: rules.map((r) => ({
        ...r,
        updatedAt: r.updatedAt.toISOString(),
      })),
    });
  });

  const updateAiRuleSchema = z.object({
    taskType: z.enum(['generate', 'summarize', 'rephrase', 'grammar', 'handoff_triage']),
    provider: z.enum(['auto', 'codex', 'chatgpt', 'claude', 'custom', 'gemini']),
    model: z.string().max(120).default(''),
    customBaseUrl: z.string().max(400).nullable().optional(),
    anonymizeByDefault: z.boolean().default(true),
  });

  app.put('/api/ai/routes', async (req, res) => {
    const parsed = updateAiRuleSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid AI route rule', details: parsed.error.flatten() });
      return;
    }
    if (parsed.data.customBaseUrl && !isSafeAiEndpointUrl(parsed.data.customBaseUrl)) {
      res.status(400).json({
        error: 'Custom AI base URL must use public http:// or https:// (loopback/private hosts blocked).',
      });
      return;
    }
    const saved = await prisma.aiRouteRule.upsert({
      where: { taskType: parsed.data.taskType },
      update: {
        provider: parsed.data.provider,
        model: parsed.data.model,
        customBaseUrl: parsed.data.customBaseUrl || null,
        anonymizeByDefault: parsed.data.anonymizeByDefault,
      },
      create: {
        taskType: parsed.data.taskType,
        provider: parsed.data.provider,
        model: parsed.data.model,
        customBaseUrl: parsed.data.customBaseUrl || null,
        anonymizeByDefault: parsed.data.anonymizeByDefault,
      },
    });
    res.json({ route: { ...saved, updatedAt: saved.updatedAt.toISOString() } });
  });

  const aiAssistSchema = z.object({
    taskType: z.enum(['generate', 'summarize', 'rephrase', 'grammar', 'handoff_triage']),
    providerOverride: z.enum(['auto', 'codex', 'chatgpt', 'claude', 'custom', 'gemini']).optional(),
    modelOverride: z.string().max(120).optional(),
    prompt: z.string().max(4000).default(''),
    text: z.string().max(40000).default(''),
    tone: z.string().max(60).optional(),
  });

  app.post('/api/ai/assist', async (req, res) => {
    const startMs = Date.now();
    const parsed = aiAssistSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid AI request payload' });
      return;
    }

    const result = await runAiAssist(prisma, {
      taskType: parsed.data.taskType as AiTaskType,
      providerOverride: parsed.data.providerOverride as AiProviderId | undefined,
      modelOverride: parsed.data.modelOverride,
      prompt: parsed.data.prompt,
      text: parsed.data.text,
      tone: parsed.data.tone,
    });

    if (!result.ok) {
      await recordAudit(
        parsed.data.providerOverride || 'ai',
        'POST',
        '/api/ai/assist',
        result.status,
        startMs,
        `AI ${parsed.data.taskType} failed: ${result.error}`
      );
      res.status(result.status).json({ error: result.error });
      return;
    }

    await recordAudit(
      result.data.providerUsed,
      'POST',
      '/api/ai/assist',
      200,
      startMs,
      `AI ${parsed.data.taskType} via ${result.data.providerUsed} (${result.data.modelUsed})`
    );
    res.json(result.data);
  });

  // ---------------------------------------------------------------------------
  // 5. SWE MULTI-AGENT COMMUNICATION & HANDOFF BOARD (UI + OAUTH REST + WS)
  // ---------------------------------------------------------------------------
  app.get('/api/agents/channels', async (_req, res) => {
    const channels = await listAgentChannels(prisma);
    res.json({ channels });
  });

  const createChannelSchema = z.object({
    name: z.string().min(2).max(50),
    description: z.string().max(240).default(''),
  });

  app.post('/api/agents/channels', async (req, res) => {
    const parsed = createChannelSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid channel name' });
      return;
    }
    const slug = parsed.data.name
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9-]+/g, '-')
      .replace(/^-|-$/g, '');
    if (!slug) {
      res.status(400).json({ error: 'Channel slug cannot be empty' });
      return;
    }
    try {
      const ch = await prisma.agentChannel.create({
        data: { slug, name: slug, description: parsed.data.description },
      });
      broadcastAgentBoardEvent({ action: 'channel:created', channelId: ch.id });
      res.status(201).json({ channel: ch });
    } catch {
      res.status(409).json({ error: `Channel #${slug} already exists.` });
    }
  });

  app.get('/api/agents/threads', async (req, res) => {
    const threads = await listAgentThreads(prisma, {
      channelId: req.query.channelId ? String(req.query.channelId) : undefined,
      channelSlug: req.query.channel ? String(req.query.channel) : undefined,
      kind: req.query.kind ? String(req.query.kind) : undefined,
      status: req.query.status ? String(req.query.status) : undefined,
      agent: req.query.agent ? String(req.query.agent) : undefined,
      q: req.query.q ? String(req.query.q) : undefined,
    });
    res.json({ threads });
  });

  app.get('/api/agents/threads/:id', async (req, res) => {
    const thread = await getAgentThreadDetail(prisma, req.params.id);
    if (!thread) {
      res.status(404).json({ error: 'Handoff thread not found' });
      return;
    }
    res.json({ thread });
  });

  const createThreadSchema = z.object({
    channelId: z.string().min(1),
    title: z.string().min(3).max(200),
    kind: z.enum(['handoff', 'blocker', 'friction', 'issue', 'note']).default('handoff'),
    priority: z.enum(['critical', 'high', 'medium', 'low']).default('medium'),
    fromAgent: z.string().min(1).max(60),
    toAgent: z.string().min(1).max(60).default('any'),
    senderProvider: z.enum(['codex', 'chatgpt', 'claude', 'custom', 'human']).default('human'),
    linkedPageId: z.string().nullable().optional(),
    gitBranch: z.string().max(120).nullable().optional(),
    filePaths: z.array(z.string().max(200)).default([]),
    reproSteps: z.string().max(4000).nullable().optional(),
    acceptanceCriteria: z.string().max(4000).nullable().optional(),
    bodyMarkdown: z.string().min(1).max(40000),
  });

  app.post('/api/agents/threads', async (req, res) => {
    const parsed = createThreadSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid handoff thread payload', details: parsed.error.flatten() });
      return;
    }
    const d = parsed.data;
    const created = await prisma.agentThread.create({
      data: {
        channelId: d.channelId,
        title: d.title,
        kind: d.kind,
        priority: d.priority,
        status: d.kind === 'blocker' ? 'blocked' : 'open',
        fromAgent: d.fromAgent,
        toAgent: d.toAgent,
        linkedPageId: d.linkedPageId || null,
        gitBranch: d.gitBranch || null,
        filePathsJson: JSON.stringify(d.filePaths),
        reproSteps: d.reproSteps || null,
        acceptanceCriteria: d.acceptanceCriteria || null,
        summary: d.bodyMarkdown.slice(0, 220),
        messages: {
          create: {
            senderAgent: d.fromAgent,
            senderProvider: d.senderProvider,
            messageType: d.kind === 'blocker' ? 'blocker' : d.kind === 'friction' ? 'friction' : 'handoff',
            bodyMarkdown: d.bodyMarkdown,
            artifactsJson: JSON.stringify(d.filePaths.map((f) => ({ kind: 'file', label: f }))),
          },
        },
      },
    });
    const detail = await getAgentThreadDetail(prisma, created.id);
    broadcastAgentBoardEvent({ action: 'thread:created', threadId: created.id });
    res.status(201).json({ thread: detail });
  });

  const postMessageSchema = z.object({
    senderAgent: z.string().min(1).max(60),
    senderProvider: z.enum(['codex', 'chatgpt', 'claude', 'custom', 'human']).default('human'),
    messageType: z
      .enum(['handoff', 'blocker', 'friction', 'patch_diff', 'resolution', 'comment'])
      .default('comment'),
    bodyMarkdown: z.string().min(1).max(40000),
    artifacts: z
      .array(
        z.object({
          kind: z.enum(['file', 'command', 'diff', 'error']),
          label: z.string().max(200),
          content: z.string().max(12000).optional(),
        })
      )
      .default([]),
    handoffToAgent: z.string().max(60).optional(),
  });

  app.post('/api/agents/threads/:id/messages', async (req, res) => {
    const parsed = postMessageSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid message payload' });
      return;
    }
    const existing = await prisma.agentThread.findUnique({ where: { id: req.params.id } });
    if (!existing) {
      res.status(404).json({ error: 'Thread not found' });
      return;
    }
    const d = parsed.data;
    const msg = await prisma.agentMessage.create({
      data: {
        threadId: existing.id,
        senderAgent: d.senderAgent,
        senderProvider: d.senderProvider,
        messageType: d.messageType,
        bodyMarkdown: d.bodyMarkdown,
        artifactsJson: JSON.stringify(d.artifacts),
      },
    });

    const nextStatus =
      d.messageType === 'resolution'
        ? 'resolved'
        : d.messageType === 'blocker'
          ? 'blocked'
          : existing.status;

    await prisma.agentThread.update({
      where: { id: existing.id },
      data: {
        status: nextStatus,
        ...(d.handoffToAgent ? { toAgent: d.handoffToAgent, claimedBy: null, status: 'open' } : {}),
        updatedAt: new Date(),
      },
    });

    broadcastAgentBoardEvent({ action: 'message:created', threadId: existing.id, messageId: msg.id });
    const detail = await getAgentThreadDetail(prisma, existing.id);
    res.status(201).json({ thread: detail });
  });

  app.patch('/api/agents/threads/:id', async (req, res) => {
    const schema = z.object({
      status: z.enum(['open', 'claimed', 'blocked', 'resolved']).optional(),
      claimedBy: z.string().nullable().optional(),
      toAgent: z.string().max(60).optional(),
      priority: z.enum(['critical', 'high', 'medium', 'low']).optional(),
      summary: z.string().max(2000).optional(),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid thread update' });
      return;
    }
    const updated = await prisma.agentThread.update({
      where: { id: req.params.id },
      data: {
        ...(parsed.data.status !== undefined ? { status: parsed.data.status } : {}),
        ...(parsed.data.claimedBy !== undefined ? { claimedBy: parsed.data.claimedBy } : {}),
        ...(parsed.data.toAgent !== undefined ? { toAgent: parsed.data.toAgent } : {}),
        ...(parsed.data.priority !== undefined ? { priority: parsed.data.priority } : {}),
        ...(parsed.data.summary !== undefined ? { summary: parsed.data.summary } : {}),
      },
    });
    broadcastAgentBoardEvent({ action: 'thread:updated', threadId: updated.id });
    const detail = await getAgentThreadDetail(prisma, updated.id);
    res.json({ thread: detail });
  });

  app.delete('/api/agents/threads/:id', async (req, res) => {
    await prisma.agentThread.delete({ where: { id: req.params.id } }).catch(() => null);
    broadcastAgentBoardEvent({ action: 'thread:deleted', threadId: req.params.id });
    res.json({ deleted: true });
  });

  // OAuth-Protected Agent Board REST Endpoints for External SWE Agents
  app.get('/api/v1/agent-board/threads', async (req, res) => {
    const startMs = Date.now();
    const auth = await verifyBearerToken(req);
    if (!auth) {
      res.status(401).json({ error: 'Unauthorized: Bearer token required' });
      return;
    }
    const threads = await listAgentThreads(prisma, {
      channelSlug: req.query.channel ? String(req.query.channel) : undefined,
      status: req.query.status ? String(req.query.status) : undefined,
      kind: req.query.kind ? String(req.query.kind) : undefined,
      agent: req.query.agent ? String(req.query.agent) : undefined,
    });
    await recordAudit(auth.providerType, 'GET', '/api/v1/agent-board/threads', 200, startMs, `Listed ${threads.length} handoff threads`);
    res.json({ threads });
  });

  app.post('/api/v1/agent-board/threads', async (req, res) => {
    const startMs = Date.now();
    const auth = await verifyBearerToken(req);
    if (!auth) {
      res.status(401).json({ error: 'Unauthorized: Bearer token required' });
      return;
    }
    const channelSlug = String(req.body?.channel || 'backend-architecture');
    let channel = await prisma.agentChannel.findUnique({ where: { slug: channelSlug } });
    if (!channel) {
      channel = await prisma.agentChannel.findFirst();
    }
    if (!channel) {
      res.status(400).json({ error: 'No agent channel available' });
      return;
    }
    const title = String(req.body?.title || 'Agent Handoff Note').slice(0, 200);
    const bodyMarkdown = String(req.body?.bodyMarkdown || req.body?.body || '').slice(0, 40000);
    const kind = ['handoff', 'blocker', 'friction', 'issue', 'note'].includes(req.body?.kind)
      ? String(req.body.kind)
      : 'handoff';
    const created = await prisma.agentThread.create({
      data: {
        channelId: channel.id,
        title,
        kind,
        priority: String(req.body?.priority || 'medium'),
        status: kind === 'blocker' ? 'blocked' : 'open',
        fromAgent: String(req.body?.fromAgent || auth.clientName),
        toAgent: String(req.body?.toAgent || 'any'),
        gitBranch: req.body?.gitBranch ? String(req.body.gitBranch) : null,
        filePathsJson: JSON.stringify(Array.isArray(req.body?.filePaths) ? req.body.filePaths : []),
        summary: bodyMarkdown.slice(0, 220),
        messages: {
          create: {
            senderAgent: String(req.body?.fromAgent || auth.clientName),
            senderProvider: auth.providerType,
            messageType: kind === 'blocker' ? 'blocker' : 'handoff',
            bodyMarkdown: bodyMarkdown || title,
            artifactsJson: '[]',
          },
        },
      },
    });
    broadcastAgentBoardEvent({ action: 'thread:created', threadId: created.id });
    await recordAudit(auth.providerType, 'POST', '/api/v1/agent-board/threads', 201, startMs, `Agent created ${kind}: ${title}`);
    res.status(201).json({ thread: await getAgentThreadDetail(prisma, created.id) });
  });

  // ---------------------------------------------------------------------------
  // 6. OAUTH 2.0 PROVIDER (CODEX, CHATGPT, CLAUDE, CUSTOM)
  // ---------------------------------------------------------------------------
  app.get('/api/oauth/clients', async (_req, res) => {
    const clients = await prisma.oAuthClient.findMany({
      orderBy: { createdAt: 'desc' },
      include: {
        tokens: {
          where: { revoked: false, expiresAt: { gt: new Date() } },
          select: { id: true },
        },
      },
    });

    res.json({
      clients: clients.map((c) => ({
        id: c.id,
        name: c.name,
        providerType: c.providerType,
        clientId: c.clientId,
        redirectUris: safeJsonParse<string[]>(c.redirectUris, []),
        scopes: safeJsonParse<string[]>(c.scopes, []),
        allowedPageIds: safeJsonParse<string[]>(c.allowedPageIds, ['*']),
        enabled: c.enabled,
        createdAt: c.createdAt.toISOString(),
        lastUsedAt: c.lastUsedAt ? c.lastUsedAt.toISOString() : null,
        activeTokenCount: c.tokens.length,
      })),
    });
  });

  const createClientSchema = z.object({
    name: z.string().min(2).max(80),
    providerType: z.enum(['codex', 'chatgpt', 'claude', 'custom']),
    redirectUris: z.array(z.string()).default([]),
    scopes: z
      .array(z.enum(['pages:read', 'pages:write', 'databases:read', 'mcp:execute']))
      .min(1),
    allowedPageIds: z.array(z.string()).default(['*']),
    issueImmediateToken: z.boolean().default(true),
  });

  app.post('/api/oauth/clients', async (req, res) => {
    const parsed = createClientSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid OAuth client configuration', details: parsed.error.flatten() });
      return;
    }

    const clientId = `folio_${parsed.data.providerType}_${crypto.randomBytes(8).toString('hex')}`;
    const clientSecret = generateSecureToken('fl_sec');
    const clientSecretHash = sha256Hex(`${RUNTIME_SIGNING_SECRET}:${clientSecret}`);

    const created = await prisma.oAuthClient.create({
      data: {
        name: parsed.data.name,
        providerType: parsed.data.providerType,
        clientId,
        clientSecretHash,
        redirectUris: JSON.stringify(parsed.data.redirectUris),
        scopes: JSON.stringify(parsed.data.scopes),
        allowedPageIds: JSON.stringify(parsed.data.allowedPageIds),
        enabled: true,
      },
    });

    let accessToken: string | null = null;
    if (parsed.data.issueImmediateToken) {
      accessToken = generateSecureToken('fl_live');
      await prisma.oAuthToken.create({
        data: {
          clientId: created.clientId,
          tokenHash: sha256Hex(accessToken),
          tokenPrefix: accessToken.slice(0, 14),
          scopes: JSON.stringify(parsed.data.scopes),
          expiresAt: new Date(Date.now() + 90 * 24 * 60 * 60 * 1000),
        },
      });
    }

    res.status(201).json({
      client: {
        id: created.id,
        name: created.name,
        providerType: created.providerType,
        clientId: created.clientId,
        redirectUris: parsed.data.redirectUris,
        scopes: parsed.data.scopes,
        allowedPageIds: parsed.data.allowedPageIds,
        enabled: created.enabled,
        createdAt: created.createdAt.toISOString(),
        lastUsedAt: null,
        activeTokenCount: accessToken ? 1 : 0,
      },
      credentials: {
        clientId,
        clientSecret,
        accessToken,
      },
    });
  });

  app.post('/api/oauth/clients/:id/tokens', async (req, res) => {
    const client = await prisma.oAuthClient.findUnique({ where: { id: req.params.id } });
    if (!client) {
      res.status(404).json({ error: 'OAuth client not found' });
      return;
    }
    const accessToken = generateSecureToken('fl_live');
    await prisma.oAuthToken.create({
      data: {
        clientId: client.clientId,
        tokenHash: sha256Hex(accessToken),
        tokenPrefix: accessToken.slice(0, 14),
        scopes: client.scopes,
        expiresAt: new Date(Date.now() + 90 * 24 * 60 * 60 * 1000),
      },
    });

    res.status(201).json({
      accessToken,
      tokenPrefix: accessToken.slice(0, 14),
      expiresInDays: 90,
    });
  });

  app.patch('/api/oauth/clients/:id', async (req, res) => {
    const schema = z.object({
      enabled: z.boolean().optional(),
      scopes: z.array(z.string()).optional(),
      allowedPageIds: z.array(z.string()).optional(),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid update payload' });
      return;
    }

    const updated = await prisma.oAuthClient.update({
      where: { id: req.params.id },
      data: {
        ...(parsed.data.enabled !== undefined ? { enabled: parsed.data.enabled } : {}),
        ...(parsed.data.scopes ? { scopes: JSON.stringify(parsed.data.scopes) } : {}),
        ...(parsed.data.allowedPageIds
          ? { allowedPageIds: JSON.stringify(parsed.data.allowedPageIds) }
          : {}),
      },
    });
    res.json({ id: updated.id, enabled: updated.enabled });
  });

  app.delete('/api/oauth/clients/:id', async (req, res) => {
    await prisma.oAuthClient.delete({ where: { id: req.params.id } }).catch(() => null);
    res.json({ deleted: true });
  });

  app.post('/api/oauth/authorize/approve', async (req, res) => {
    const schema = z.object({
      client_id: z.string(),
      redirect_uri: z.string().url(),
      scope: z.string().default('pages:read mcp:execute'),
      code_challenge: z.string().optional(),
      code_challenge_method: z.enum(['S256', 'plain']).optional(),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'invalid_request' });
      return;
    }

    const client = await prisma.oAuthClient.findUnique({
      where: { clientId: parsed.data.client_id },
    });
    if (!client || !client.enabled) {
      res.status(401).json({ error: 'invalid_client' });
      return;
    }

    const code = generateSecureToken('fl_code');
    await prisma.oAuthAuthCode.create({
      data: {
        code,
        clientId: client.clientId,
        redirectUri: parsed.data.redirect_uri,
        scopes: JSON.stringify(parsed.data.scope.split(/\s+/).filter(Boolean)),
        codeChallenge: parsed.data.code_challenge ?? null,
        codeChallengeMethod: parsed.data.code_challenge_method ?? null,
        expiresAt: new Date(Date.now() + 5 * 60 * 1000),
      },
    });

    res.json({ code, expires_in: 300 });
  });

  app.post('/api/oauth/token', async (req, res) => {
    const startMs = Date.now();
    const grantType = String(req.body?.grant_type || '');

    if (grantType === 'authorization_code') {
      const code = String(req.body?.code || '');
      const clientId = String(req.body?.client_id || '');
      const codeVerifier = String(req.body?.code_verifier || '');

      const authCode = await prisma.oAuthAuthCode.findUnique({ where: { code } });
      if (
        !authCode ||
        authCode.consumed ||
        authCode.clientId !== clientId ||
        authCode.expiresAt.getTime() < Date.now()
      ) {
        await recordAudit('oauth', 'POST', '/api/oauth/token', 400, startMs, 'Invalid or expired authorization_code');
        res.status(400).json({ error: 'invalid_grant' });
        return;
      }

      if (authCode.codeChallenge) {
        const expected =
          authCode.codeChallengeMethod === 'S256'
            ? crypto.createHash('sha256').update(codeVerifier).digest('base64url')
            : codeVerifier;
        if (!timingSafeEqualsHex(expected, authCode.codeChallenge)) {
          await recordAudit('oauth', 'POST', '/api/oauth/token', 400, startMs, 'PKCE verification failed');
          res.status(400).json({ error: 'invalid_grant', error_description: 'PKCE verifier mismatch' });
          return;
        }
      }

      await prisma.oAuthAuthCode.update({ where: { code }, data: { consumed: true } });
      const accessToken = generateSecureToken('fl_live');
      await prisma.oAuthToken.create({
        data: {
          clientId,
          tokenHash: sha256Hex(accessToken),
          tokenPrefix: accessToken.slice(0, 14),
          scopes: authCode.scopes,
          expiresAt: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000),
        },
      });

      await recordAudit('oauth', 'POST', '/api/oauth/token', 200, startMs, `Issued PKCE token for ${clientId}`);
      res.json({
        access_token: accessToken,
        token_type: 'Bearer',
        expires_in: 30 * 24 * 3600,
        scope: safeJsonParse<string[]>(authCode.scopes, []).join(' '),
      });
      return;
    }

    if (grantType === 'client_credentials') {
      const clientId = String(req.body?.client_id || '');
      const clientSecret = String(req.body?.client_secret || '');
      const client = await prisma.oAuthClient.findUnique({ where: { clientId } });
      if (!client || !client.enabled) {
        await recordAudit('oauth', 'POST', '/api/oauth/token', 401, startMs, 'Unknown OAuth client');
        res.status(401).json({ error: 'invalid_client' });
        return;
      }
      const computedHash = sha256Hex(`${RUNTIME_SIGNING_SECRET}:${clientSecret}`);
      if (!timingSafeEqualsHex(computedHash, client.clientSecretHash)) {
        await recordAudit(client.providerType, 'POST', '/api/oauth/token', 401, startMs, 'Invalid client_secret');
        res.status(401).json({ error: 'invalid_client' });
        return;
      }

      const accessToken = generateSecureToken('fl_live');
      await prisma.oAuthToken.create({
        data: {
          clientId,
          tokenHash: sha256Hex(accessToken),
          tokenPrefix: accessToken.slice(0, 14),
          scopes: client.scopes,
          expiresAt: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000),
        },
      });

      await recordAudit(client.providerType, 'POST', '/api/oauth/token', 200, startMs, `Issued token for ${client.name}`);
      res.json({
        access_token: accessToken,
        token_type: 'Bearer',
        expires_in: 30 * 24 * 3600,
        scope: safeJsonParse<string[]>(client.scopes, []).join(' '),
      });
      return;
    }

    res.status(400).json({ error: 'unsupported_grant_type' });
  });

  app.post('/api/oauth/revoke', async (req, res) => {
    const token = String(req.body?.token || '');
    if (token) {
      await prisma.oAuthToken.updateMany({
        where: { tokenHash: sha256Hex(token) },
        data: { revoked: true },
      });
    }
    res.json({ revoked: true });
  });

  // ---------------------------------------------------------------------------
  // 7. MODEL CONTEXT PROTOCOL (MCP) JSON-RPC 2.0 SERVER (PAGES + AGENT BOARD)
  // ---------------------------------------------------------------------------
  const MCP_TOOLS = [
    {
      name: 'search_pages',
      description: 'Search authorized Folio Notion pages and databases by title or Markdown text.',
      inputSchema: { type: 'object', properties: { query: { type: 'string' } } },
    },
    {
      name: 'get_page_markdown',
      description: 'Fetch the complete Markdown content of an authorized Folio page.',
      inputSchema: { type: 'object', properties: { pageId: { type: 'string' } }, required: ['pageId'] },
    },
    {
      name: 'create_page',
      description: 'Create a new Markdown page in the authorized Agent Document Index.',
      inputSchema: {
        type: 'object',
        properties: { title: { type: 'string' }, markdown: { type: 'string' }, icon: { type: 'string' } },
        required: ['title', 'markdown'],
      },
    },
    {
      name: 'append_markdown',
      description: 'Append Markdown blocks to an existing authorized page.',
      inputSchema: {
        type: 'object',
        properties: { pageId: { type: 'string' }, markdown: { type: 'string' } },
        required: ['pageId', 'markdown'],
      },
    },
    {
      name: 'query_database',
      description: 'Query rows and structured properties of a Notion database page.',
      inputSchema: {
        type: 'object',
        properties: { pageId: { type: 'string' }, status: { type: 'string' } },
        required: ['pageId'],
      },
    },
    {
      name: 'list_handoff_threads',
      description: 'List SWE agent handoffs, blockers, frictions, and issues from the Agent Handoff Board.',
      inputSchema: {
        type: 'object',
        properties: {
          channel: { type: 'string', description: 'Channel slug (e.g. backend-architecture, ci-and-blockers)' },
          status: { type: 'string', description: 'open | claimed | blocked | resolved' },
          kind: { type: 'string', description: 'handoff | blocker | friction | issue | note' },
          agent: { type: 'string', description: 'Filter by fromAgent, toAgent, or claimedBy' },
        },
      },
    },
    {
      name: 'create_handoff_thread',
      description: 'Create a structured SWE handoff, blocker, friction, or issue for another agent.',
      inputSchema: {
        type: 'object',
        properties: {
          channel: { type: 'string' },
          title: { type: 'string' },
          kind: { type: 'string', enum: ['handoff', 'blocker', 'friction', 'issue', 'note'] },
          priority: { type: 'string', enum: ['critical', 'high', 'medium', 'low'] },
          fromAgent: { type: 'string' },
          toAgent: { type: 'string' },
          gitBranch: { type: 'string' },
          filePaths: { type: 'array', items: { type: 'string' } },
          bodyMarkdown: { type: 'string' },
        },
        required: ['title', 'bodyMarkdown'],
      },
    },
    {
      name: 'claim_handoff_thread',
      description: 'Atomically claim an open handoff thread so another agent does not duplicate work.',
      inputSchema: {
        type: 'object',
        properties: { threadId: { type: 'string' }, agentName: { type: 'string' } },
        required: ['threadId', 'agentName'],
      },
    },
    {
      name: 'post_agent_message',
      description: 'Post a Markdown update, patch diff, friction report, or resolution to an existing agent thread.',
      inputSchema: {
        type: 'object',
        properties: {
          threadId: { type: 'string' },
          senderAgent: { type: 'string' },
          messageType: { type: 'string', enum: ['handoff', 'blocker', 'friction', 'patch_diff', 'resolution', 'comment'] },
          bodyMarkdown: { type: 'string' },
          handoffToAgent: { type: 'string' },
        },
        required: ['threadId', 'bodyMarkdown'],
      },
    },
  ];

  app.get('/api/mcp/manifest', (_req, res) => {
    res.json({
      protocolVersion: '2025-03-26',
      serverInfo: { name: 'folio-notion-mcp', version: '2.0.0' },
      transport: 'streamable-http-jsonrpc',
      endpoint: '/api/mcp',
      auth: { type: 'oauth2-bearer', discovery: '/.well-known/oauth-authorization-server' },
      tools: MCP_TOOLS,
    });
  });

  app.post('/api/mcp', async (req, res) => {
    const startMs = Date.now();
    const auth = await verifyBearerToken(req);
    if (!auth) {
      await recordAudit('mcp', 'POST', '/api/mcp', 401, startMs, 'Unauthorized MCP JSON-RPC call rejected');
      res.setHeader('WWW-Authenticate', 'Bearer realm="folio-mcp"');
      res.status(401).json({
        jsonrpc: '2.0',
        id: req.body?.id ?? null,
        error: { code: -32001, message: 'Unauthorized: valid OAuth Bearer token required.' },
      });
      return;
    }

    if (!auth.scopes.includes('mcp:execute') && !auth.scopes.includes('pages:read')) {
      await recordAudit(auth.providerType, 'POST', '/api/mcp', 403, startMs, 'Insufficient OAuth scope');
      res.status(403).json({
        jsonrpc: '2.0',
        id: req.body?.id ?? null,
        error: { code: -32003, message: 'Forbidden: token lacks mcp:execute scope.' },
      });
      return;
    }

    const rpcId = req.body?.id ?? 1;
    const method = String(req.body?.method || '');
    const params = req.body?.params || {};

    try {
      if (method === 'initialize') {
        await recordAudit(auth.providerType, 'POST', '/api/mcp', 200, startMs, 'MCP initialize');
        res.json({
          jsonrpc: '2.0',
          id: rpcId,
          result: {
            protocolVersion: '2025-03-26',
            serverInfo: { name: 'folio-notion-mcp', version: '2.0.0' },
            capabilities: { tools: {}, resources: {} },
          },
        });
        return;
      }

      if (method === 'tools/list') {
        await recordAudit(auth.providerType, 'POST', '/api/mcp', 200, startMs, 'MCP tools/list');
        res.json({ jsonrpc: '2.0', id: rpcId, result: { tools: MCP_TOOLS } });
        return;
      }

      if (method === 'resources/list') {
        const docs = await prisma.agentDocumentIndex.findMany({ orderBy: { updatedAt: 'desc' } });
        const visible = docs.filter((d) => isPageAllowed(auth.allowedPageIds, d.id));
        await recordAudit(auth.providerType, 'POST', '/api/mcp', 200, startMs, `MCP resources/list (${visible.length})`);
        res.json({
          jsonrpc: '2.0',
          id: rpcId,
          result: {
            resources: visible.map((d) => ({
              uri: `folio://page/${d.id}`,
              name: d.title,
              mimeType: 'text/markdown',
            })),
          },
        });
        return;
      }

      if (method === 'resources/read') {
        const uri = String(params.uri || '');
        const pageId = uri.replace(/^folio:\/\/page\//, '');
        if (!isPageAllowed(auth.allowedPageIds, pageId)) {
          res.status(403).json({
            jsonrpc: '2.0',
            id: rpcId,
            error: { code: -32003, message: 'Page not within client OAuth scope.' },
          });
          return;
        }
        const doc = await prisma.agentDocumentIndex.findUnique({ where: { id: pageId } });
        if (!doc) {
          res.json({ jsonrpc: '2.0', id: rpcId, error: { code: -32004, message: 'Resource not found' } });
          return;
        }
        await recordAudit(auth.providerType, 'POST', '/api/mcp', 200, startMs, `MCP resources/read ${pageId}`);
        res.json({
          jsonrpc: '2.0',
          id: rpcId,
          result: {
            contents: [{ uri, mimeType: 'text/markdown', text: `# ${doc.title}\n\n${doc.markdown}` }],
          },
        });
        return;
      }

      if (method === 'tools/call') {
        const toolName = String(params.name || '');
        const args = params.arguments || {};

        if (toolName === 'list_handoff_threads') {
          const threads = await listAgentThreads(prisma, {
            channelSlug: args.channel ? String(args.channel) : undefined,
            status: args.status ? String(args.status) : undefined,
            kind: args.kind ? String(args.kind) : undefined,
            agent: args.agent ? String(args.agent) : undefined,
          });
          await recordAudit(auth.providerType, 'POST', '/api/mcp', 200, startMs, `MCP list_handoff_threads -> ${threads.length}`);
          res.json({
            jsonrpc: '2.0',
            id: rpcId,
            result: { content: [{ type: 'text', text: JSON.stringify({ count: threads.length, threads }, null, 2) }] },
          });
          return;
        }

        if (toolName === 'create_handoff_thread') {
          const channelSlug = String(args.channel || 'backend-architecture');
          const channel =
            (await prisma.agentChannel.findUnique({ where: { slug: channelSlug } })) ||
            (await prisma.agentChannel.findFirst());
          if (!channel) {
            res.json({ jsonrpc: '2.0', id: rpcId, error: { code: -32004, message: 'No agent channel found' } });
            return;
          }
          const kind = String(args.kind || 'handoff');
          const created = await prisma.agentThread.create({
            data: {
              channelId: channel.id,
              title: String(args.title || 'Agent Handoff').slice(0, 200),
              kind,
              priority: String(args.priority || 'medium'),
              status: kind === 'blocker' ? 'blocked' : 'open',
              fromAgent: String(args.fromAgent || auth.clientName),
              toAgent: String(args.toAgent || 'any'),
              gitBranch: args.gitBranch ? String(args.gitBranch) : null,
              filePathsJson: JSON.stringify(Array.isArray(args.filePaths) ? args.filePaths : []),
              summary: String(args.bodyMarkdown || '').slice(0, 220),
              messages: {
                create: {
                  senderAgent: String(args.fromAgent || auth.clientName),
                  senderProvider: auth.providerType,
                  messageType: kind === 'blocker' ? 'blocker' : 'handoff',
                  bodyMarkdown: String(args.bodyMarkdown || ''),
                  artifactsJson: '[]',
                },
              },
            },
          });
          broadcastAgentBoardEvent({ action: 'thread:created', threadId: created.id });
          await recordAudit(auth.providerType, 'POST', '/api/mcp', 200, startMs, `MCP create_handoff_thread (${created.id})`);
          res.json({
            jsonrpc: '2.0',
            id: rpcId,
            result: { content: [{ type: 'text', text: JSON.stringify({ created: true, threadId: created.id, title: created.title }) }] },
          });
          return;
        }

        if (toolName === 'claim_handoff_thread') {
          const threadId = String(args.threadId || '');
          const agentName = String(args.agentName || auth.clientName);
          const updated = await prisma.agentThread.update({
            where: { id: threadId },
            data: { claimedBy: agentName, status: 'claimed' },
          });
          broadcastAgentBoardEvent({ action: 'thread:updated', threadId: updated.id });
          await recordAudit(auth.providerType, 'POST', '/api/mcp', 200, startMs, `MCP claim_handoff_thread (${threadId})`);
          res.json({
            jsonrpc: '2.0',
            id: rpcId,
            result: { content: [{ type: 'text', text: JSON.stringify({ claimed: true, threadId, claimedBy: agentName }) }] },
          });
          return;
        }

        if (toolName === 'post_agent_message') {
          const threadId = String(args.threadId || '');
          const messageType = String(args.messageType || 'comment');
          const msg = await prisma.agentMessage.create({
            data: {
              threadId,
              senderAgent: String(args.senderAgent || auth.clientName),
              senderProvider: auth.providerType,
              messageType,
              bodyMarkdown: String(args.bodyMarkdown || ''),
              artifactsJson: '[]',
            },
          });
          await prisma.agentThread.update({
            where: { id: threadId },
            data: {
              ...(messageType === 'resolution' ? { status: 'resolved' } : {}),
              ...(messageType === 'blocker' ? { status: 'blocked' } : {}),
              ...(args.handoffToAgent ? { toAgent: String(args.handoffToAgent), claimedBy: null, status: 'open' } : {}),
              updatedAt: new Date(),
            },
          });
          broadcastAgentBoardEvent({ action: 'message:created', threadId, messageId: msg.id });
          await recordAudit(auth.providerType, 'POST', '/api/mcp', 200, startMs, `MCP post_agent_message (${threadId})`);
          res.json({
            jsonrpc: '2.0',
            id: rpcId,
            result: { content: [{ type: 'text', text: JSON.stringify({ posted: true, messageId: msg.id, threadId }) }] },
          });
          return;
        }

        if (toolName === 'search_pages') {
          const q = String(args.query || '').toLowerCase();
          const docs = await prisma.agentDocumentIndex.findMany({ orderBy: { updatedAt: 'desc' } });
          const matched = docs
            .filter((d) => isPageAllowed(auth.allowedPageIds, d.id))
            .filter(
              (d) => !q || d.title.toLowerCase().includes(q) || d.markdown.toLowerCase().includes(q)
            )
            .map((d) => ({
              id: d.id,
              title: d.title,
              icon: d.icon,
              pageType: d.pageType,
              excerpt: d.markdown.slice(0, 180),
              updatedAt: d.updatedAt,
            }));

          await recordAudit(auth.providerType, 'POST', '/api/mcp', 200, startMs, `MCP search_pages ("${q}") -> ${matched.length}`);
          res.json({
            jsonrpc: '2.0',
            id: rpcId,
            result: {
              content: [{ type: 'text', text: JSON.stringify({ count: matched.length, pages: matched }, null, 2) }],
            },
          });
          return;
        }

        if (toolName === 'get_page_markdown') {
          const pageId = String(args.pageId || '');
          if (!isPageAllowed(auth.allowedPageIds, pageId)) {
            res.status(403).json({
              jsonrpc: '2.0',
              id: rpcId,
              error: { code: -32003, message: 'Page outside OAuth allowlist' },
            });
            return;
          }
          const doc = await prisma.agentDocumentIndex.findUnique({ where: { id: pageId } });
          if (!doc) {
            res.json({
              jsonrpc: '2.0',
              id: rpcId,
              error: { code: -32004, message: `Page '${pageId}' not found or E2EE-private (Agent Access disabled).` },
            });
            return;
          }
          await recordAudit(auth.providerType, 'POST', '/api/mcp', 200, startMs, `MCP get_page_markdown (${pageId})`);
          res.json({
            jsonrpc: '2.0',
            id: rpcId,
            result: { content: [{ type: 'text', text: `# ${doc.title}\n\n${doc.markdown}` }] },
          });
          return;
        }

        if (toolName === 'query_database') {
          const pageId = String(args.pageId || 'page_roadmap');
          const statusFilter = args.status ? String(args.status).toLowerCase() : '';
          const doc = await prisma.agentDocumentIndex.findUnique({ where: { id: pageId } });
          if (!doc || !doc.dbJson) {
            res.json({ jsonrpc: '2.0', id: rpcId, error: { code: -32004, message: `Database '${pageId}' not found.` } });
            return;
          }
          const parsedDb = safeJsonParse<{
            rows?: Record<string, { id: string; deleted?: boolean; properties: Record<string, unknown> }>;
          }>(doc.dbJson, {});
          const rows = Object.values(parsedDb.rows || {})
            .filter((r) => !r.deleted)
            .filter((r) => {
              if (!statusFilter) return true;
              return Object.values(r.properties).some((v) =>
                String(v ?? '').toLowerCase().includes(statusFilter)
              );
            });
          await recordAudit(auth.providerType, 'POST', '/api/mcp', 200, startMs, `MCP query_database (${pageId}) -> ${rows.length} rows`);
          res.json({
            jsonrpc: '2.0',
            id: rpcId,
            result: {
              content: [{ type: 'text', text: JSON.stringify({ database: doc.title, count: rows.length, rows }, null, 2) }],
            },
          });
          return;
        }

        if (toolName === 'create_page' || toolName === 'append_markdown') {
          if (!auth.scopes.includes('pages:write')) {
            res.status(403).json({
              jsonrpc: '2.0',
              id: rpcId,
              error: { code: -32003, message: 'Forbidden: pages:write scope required.' },
            });
            return;
          }
          if (toolName === 'create_page') {
            const newId = `page_mcp_${crypto.randomBytes(4).toString('hex')}`;
            const title = String(args.title || 'Untitled Agent Note').slice(0, 200);
            const markdown = String(args.markdown || '').slice(0, 200_000);
            const icon = String(args.icon || '📄').slice(0, 8);
            const created = await prisma.agentDocumentIndex.create({
              data: { id: newId, title, markdown, icon, pageType: 'page' },
            });
            await recordAudit(auth.providerType, 'POST', '/api/mcp', 200, startMs, `MCP create_page (${created.id})`);
            res.json({
              jsonrpc: '2.0',
              id: rpcId,
              result: { content: [{ type: 'text', text: JSON.stringify({ created: true, id: created.id, title: created.title }) }] },
            });
            return;
          }

          const pageId = String(args.pageId || '');
          const extraMd = String(args.markdown || '').slice(0, 100_000);
          const existing = await prisma.agentDocumentIndex.findUnique({ where: { id: pageId } });
          if (!existing) {
            res.json({ jsonrpc: '2.0', id: rpcId, error: { code: -32004, message: 'Page not found' } });
            return;
          }
          await prisma.agentDocumentIndex.update({
            where: { id: pageId },
            data: { markdown: `${existing.markdown}\n\n${extraMd}`.trim() },
          });
          await recordAudit(auth.providerType, 'POST', '/api/mcp', 200, startMs, `MCP append_markdown (${pageId})`);
          res.json({
            jsonrpc: '2.0',
            id: rpcId,
            result: { content: [{ type: 'text', text: JSON.stringify({ updated: true, pageId }) }] },
          });
          return;
        }

        res.json({ jsonrpc: '2.0', id: rpcId, error: { code: -32601, message: `Unknown MCP tool '${toolName}'` } });
        return;
      }

      res.json({ jsonrpc: '2.0', id: rpcId, error: { code: -32601, message: `Unknown JSON-RPC method '${method}'` } });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Internal MCP error';
      res.status(500).json({ jsonrpc: '2.0', id: rpcId, error: { code: -32603, message } });
    }
  });

  // ---------------------------------------------------------------------------
  // 8. REST API v1 & OPENAPI 3.1
  // ---------------------------------------------------------------------------
  app.get('/api/v1/openapi.json', (req, res) => {
    const baseUrl =
      process.env.APP_URL && process.env.APP_URL !== 'MY_APP_URL'
        ? process.env.APP_URL.replace(/\/$/, '')
        : `${req.protocol}://${req.get('host')}`;
    res.json({
      openapi: '3.1.0',
      info: {
        title: 'Folio Self-Hosted Notion & SWE Agent Handoff API',
        version: '2.0.0',
        description: 'OAuth 2.0 protected REST, Markdown, and SWE Agent Handoff API for Codex, ChatGPT Actions, and Claude.',
      },
      servers: [{ url: baseUrl }],
      components: {
        securitySchemes: {
          OAuth2Bearer: {
            type: 'oauth2',
            flows: {
              authorizationCode: {
                authorizationUrl: `${baseUrl}/api/oauth/authorize`,
                tokenUrl: `${baseUrl}/api/oauth/token`,
                scopes: {
                  'pages:read': 'Read authorized Notion pages in Markdown',
                  'pages:write': 'Create and append Notion pages',
                  'databases:read': 'Query Notion databases',
                  'mcp:execute': 'Execute MCP JSON-RPC 2.0 tools & Agent Handoff Board',
                },
              },
            },
          },
        },
      },
      security: [{ OAuth2Bearer: ['pages:read'] }],
      paths: {
        '/api/v1/pages': {
          get: { operationId: 'listPages', summary: 'List authorized pages', responses: { '200': { description: 'Page list' } } },
        },
        '/api/v1/pages/{id}': {
          get: {
            operationId: 'getPageMarkdown',
            summary: 'Get full Markdown of a page',
            parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }],
            responses: { '200': { description: 'Page Markdown' } },
          },
        },
        '/api/v1/search': {
          get: {
            operationId: 'searchWorkspace',
            summary: 'Full-text search across authorized pages',
            parameters: [{ name: 'q', in: 'query', required: false, schema: { type: 'string' } }],
            responses: { '200': { description: 'Search results' } },
          },
        },
        '/api/v1/agent-board/threads': {
          get: { operationId: 'listAgentThreads', summary: 'List SWE agent handoff threads & blockers', responses: { '200': { description: 'Thread list' } } },
          post: { operationId: 'createAgentThread', summary: 'Create a structured SWE handoff or blocker thread', responses: { '201': { description: 'Created thread' } } },
        },
      },
    });
  });

  app.get('/api/v1/pages', async (req, res) => {
    const startMs = Date.now();
    const auth = await verifyBearerToken(req);
    if (!auth) {
      await recordAudit('rest', 'GET', '/api/v1/pages', 401, startMs, 'Unauthorized REST call');
      res.status(401).json({ error: 'Unauthorized' });
      return;
    }
    const docs = await prisma.agentDocumentIndex.findMany({ orderBy: { updatedAt: 'desc' } });
    const filtered = docs
      .filter((d) => isPageAllowed(auth.allowedPageIds, d.id))
      .map((d) => ({ id: d.id, title: d.title, icon: d.icon, pageType: d.pageType, updatedAt: d.updatedAt }));
    await recordAudit(auth.providerType, 'GET', '/api/v1/pages', 200, startMs, `Listed ${filtered.length} pages`);
    res.json({ pages: filtered });
  });

  app.get('/api/v1/pages/:id', async (req, res) => {
    const startMs = Date.now();
    const auth = await verifyBearerToken(req);
    if (!auth) {
      res.status(401).json({ error: 'Unauthorized' });
      return;
    }
    const doc = await prisma.agentDocumentIndex.findUnique({ where: { id: req.params.id } });
    if (!doc || !isPageAllowed(auth.allowedPageIds, doc.id)) {
      res.status(404).json({ error: 'Page not found or E2EE-private' });
      return;
    }
    await recordAudit(auth.providerType, 'GET', `/api/v1/pages/${doc.id}`, 200, startMs, `Read page ${doc.title}`);
    res.json({
      id: doc.id,
      title: doc.title,
      icon: doc.icon,
      pageType: doc.pageType,
      markdown: doc.markdown,
      updatedAt: doc.updatedAt,
    });
  });

  app.get('/api/v1/search', async (req, res) => {
    const startMs = Date.now();
    const auth = await verifyBearerToken(req);
    if (!auth) {
      res.status(401).json({ error: 'Unauthorized' });
      return;
    }
    const q = String(req.query.q || '').toLowerCase();
    const docs = await prisma.agentDocumentIndex.findMany();
    const results = docs
      .filter((d) => isPageAllowed(auth.allowedPageIds, d.id))
      .filter((d) => !q || d.title.toLowerCase().includes(q) || d.markdown.toLowerCase().includes(q))
      .map((d) => ({ id: d.id, title: d.title, excerpt: d.markdown.slice(0, 200) }));
    await recordAudit(auth.providerType, 'GET', '/api/v1/search', 200, startMs, `Search "${q}" -> ${results.length}`);
    res.json({ query: q, results });
  });

  // ---------------------------------------------------------------------------
  // 9. CUSTOM ROUTING RULES ENGINE
  // ---------------------------------------------------------------------------
  app.get('/api/custom-routes', async (_req, res) => {
    const routes = await prisma.customRoute.findMany({ orderBy: { createdAt: 'desc' } });
    res.json({
      routes: routes.map((r) => ({
        ...r,
        lastHitAt: r.lastHitAt ? r.lastHitAt.toISOString() : null,
        createdAt: r.createdAt.toISOString(),
      })),
    });
  });

  const createRouteSchema = z.object({
    name: z.string().min(2).max(80),
    slug: z
      .string()
      .min(2)
      .max(60)
      .regex(/^[a-z0-9-]+$/, 'Slug must use lowercase letters, numbers, and hyphens only'),
    method: z.enum(['GET', 'POST']).default('GET'),
    actionType: z.enum(['query_pages', 'get_page_markdown', 'append_page', 'query_database', 'create_db_row']),
    targetPageId: z.string().nullable().optional(),
    webhookUrl: z.string().nullable().optional(),
    requireAuth: z.boolean().default(true),
  });

  app.post('/api/custom-routes', async (req, res) => {
    const parsed = createRouteSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid custom route configuration', details: parsed.error.flatten() });
      return;
    }
    if (parsed.data.webhookUrl && !isSafeExternalWebhookUrl(parsed.data.webhookUrl)) {
      res.status(400).json({
        error: 'Webhook URL must be a public http:// or https:// host (private/loopback networks are blocked).',
      });
      return;
    }
    try {
      const created = await prisma.customRoute.create({
        data: {
          name: parsed.data.name,
          slug: parsed.data.slug,
          method: parsed.data.method,
          actionType: parsed.data.actionType,
          targetPageId: parsed.data.targetPageId || null,
          webhookUrl: parsed.data.webhookUrl || null,
          requireAuth: parsed.data.requireAuth,
        },
      });
      res.status(201).json({
        route: { ...created, lastHitAt: null, createdAt: created.createdAt.toISOString() },
      });
    } catch {
      res.status(409).json({ error: `Route slug '/api/custom/${parsed.data.slug}' already exists.` });
    }
  });

  app.delete('/api/custom-routes/:id', async (req, res) => {
    await prisma.customRoute.delete({ where: { id: req.params.id } }).catch(() => null);
    res.json({ deleted: true });
  });

  app.all('/api/custom/:slug', async (req, res) => {
    const startMs = Date.now();
    const route = await prisma.customRoute.findUnique({ where: { slug: req.params.slug } });
    if (!route || !route.enabled) {
      res.status(404).json({ error: `Custom route '/api/custom/${req.params.slug}' not found` });
      return;
    }
    if (route.requireAuth) {
      const auth = await verifyBearerToken(req);
      if (!auth) {
        await recordAudit('custom', req.method, req.path, 401, startMs, `Blocked unauthorized call to /api/custom/${route.slug}`);
        res.status(401).json({ error: 'Unauthorized: OAuth Bearer token required for this custom route.' });
        return;
      }
    }
    await prisma.customRoute.update({
      where: { id: route.id },
      data: { hitCount: { increment: 1 }, lastHitAt: new Date() },
    });

    if (route.actionType === 'query_pages') {
      const docs = await prisma.agentDocumentIndex.findMany({ orderBy: { updatedAt: 'desc' } });
      await recordAudit('custom', req.method, req.path, 200, startMs, `Custom route '${route.slug}' returned ${docs.length} pages`);
      res.json({
        route: route.slug,
        action: route.actionType,
        count: docs.length,
        pages: docs.map((d) => ({ id: d.id, title: d.title, icon: d.icon, pageType: d.pageType })),
      });
      return;
    }

    if (route.actionType === 'get_page_markdown' && route.targetPageId) {
      const doc = await prisma.agentDocumentIndex.findUnique({ where: { id: route.targetPageId } });
      if (!doc) {
        res.status(404).json({ error: 'Target page is private or not found' });
        return;
      }
      await recordAudit('custom', req.method, req.path, 200, startMs, `Custom route '${route.slug}' read ${doc.title}`);
      res.json({ route: route.slug, id: doc.id, title: doc.title, markdown: doc.markdown });
      return;
    }

    if (route.actionType === 'query_database' && route.targetPageId) {
      const doc = await prisma.agentDocumentIndex.findUnique({ where: { id: route.targetPageId } });
      const parsedDb = doc?.dbJson ? safeJsonParse<Record<string, unknown>>(doc.dbJson, {}) : null;
      await recordAudit('custom', req.method, req.path, 200, startMs, `Custom route '${route.slug}' queried database`);
      res.json({ route: route.slug, targetPageId: route.targetPageId, database: parsedDb });
      return;
    }

    await recordAudit('custom', req.method, req.path, 200, startMs, `Custom route '${route.slug}' executed`);
    res.json({ route: route.slug, action: route.actionType, status: 'executed' });
  });

  app.get('/api/audit-logs', async (_req, res) => {
    const logs = await prisma.apiAuditLog.findMany({
      orderBy: { createdAt: 'desc' },
      take: 30,
    });
    res.json({
      logs: logs.map((l) => ({ ...l, createdAt: l.createdAt.toISOString() })),
    });
  });

  // ---------------------------------------------------------------------------
  // 10. VITE MIDDLEWARE (DEV) OR STATIC BUNDLE (PROD)
  // ---------------------------------------------------------------------------
  if (!isProduction) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      const indexFile = path.join(distDir, 'index.html');
      if (fs.existsSync(indexFile)) {
        res.sendFile(indexFile);
      } else {
        res.status(404).send('Build output not found. Run npm run build first.');
      }
    });
  }

  // ---------------------------------------------------------------------------
  // 11. HTTP SERVER + WEBSOCKET COLLABORATION SERVER ON PORT 3000
  // ---------------------------------------------------------------------------
  const httpServer = http.createServer(app);
  const wss = new WebSocketServer({ server: httpServer, path: '/ws/collab' });

  wss.on('connection', (socket) => {
    const clientId = `ws_${crypto.randomBytes(4).toString('hex')}`;

    socket.on('message', (raw) => {
      try {
        const msg = JSON.parse(raw.toString()) as Record<string, unknown>;
        if (msg.type === 'room:join') {
          const workspaceId = String(msg.workspaceId || 'default');
          const presence: CollaboratorPresence = {
            clientId,
            deviceId: String(msg.deviceId || clientId),
            displayName: String(msg.displayName || 'Collaborator').slice(0, 40),
            color: String(msg.color || '#2383E2').slice(0, 20),
            pageId: String(msg.pageId || 'page_welcome'),
            focusedBlockId: msg.focusedBlockId ? String(msg.focusedBlockId) : null,
            lastSeen: Date.now(),
          };
          wsClients.set(socket, { clientId, workspaceId, presence });
          socket.send(JSON.stringify({ type: 'room:joined', clientId }));
          broadcastPresence(workspaceId);
          return;
        }

        const meta = wsClients.get(socket);
        if (!meta) return;

        if (msg.type === 'presence:cursor') {
          meta.presence = {
            ...meta.presence,
            pageId: msg.pageId ? String(msg.pageId) : meta.presence.pageId,
            focusedBlockId: msg.focusedBlockId ? String(msg.focusedBlockId) : null,
            displayName: msg.displayName ? String(msg.displayName).slice(0, 40) : meta.presence.displayName,
            lastSeen: Date.now(),
          };
          broadcastPresence(meta.workspaceId);
          return;
        }

        if (msg.type === 'crdt:envelope' && msg.envelope && typeof msg.envelope === 'object') {
          broadcastEncryptedEnvelope(
            meta.workspaceId,
            msg.envelope as Record<string, unknown>,
            socket
          );
        }
      } catch {
        // Ignore malformed WS frames
      }
    });

    socket.on('close', () => {
      const meta = wsClients.get(socket);
      wsClients.delete(socket);
      if (meta) {
        broadcastPresence(meta.workspaceId);
      }
    });
  });

  httpServer.listen(PORT, '0.0.0.0', () => {
    console.log(`Folio server (HTTP + WebSocket /ws/collab) running at http://localhost:${PORT}`);
  });
}

function safeJsonParse<T>(raw: string, fallback: T): T {
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

bootstrapServer().catch((err) => {
  console.error('Failed to start Folio server:', err);
  process.exit(1);
});
