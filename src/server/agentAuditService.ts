import type { PrismaClient } from '@prisma/client';
import type {
  AgentAuditEnvironment,
  AgentAuditProtocol,
  AgentAuditTrailRecord,
  AuditChainVerificationResult,
} from '../types/notion';
import {
  AUDIT_GENESIS_HASH,
  computeAuditEntryHash,
  redactSensitivePayload,
  verifyAuditHashChain,
} from '../lib/agentAuditAndSandbox';

export interface AppendAgentAuditInput {
  environment: AgentAuditEnvironment;
  protocol: AgentAuditProtocol;
  actor: string;
  clientId?: string | null;
  method: string;
  path: string;
  toolName?: string | null;
  targetResource: string;
  statusCode: number;
  durationMs: number;
  requestPayload: unknown;
  responsePayload: unknown;
  flaggedReason?: string | null;
}

// Serialize writes so seq + prevHash remain strictly monotonic under concurrent agent bursts
let auditAppendQueue: Promise<unknown> = Promise.resolve();

function safeJsonParse(raw: string): unknown {
  try {
    return JSON.parse(raw);
  } catch {
    return raw;
  }
}

function serializeAuditRow(row: {
  id: string;
  seq: number;
  environment: string;
  protocol: string;
  actor: string;
  clientId: string | null;
  method: string;
  path: string;
  toolName: string | null;
  targetResource: string;
  statusCode: number;
  durationMs: number;
  requestPayloadJson: string;
  responsePayloadJson: string;
  prevHash: string;
  entryHash: string;
  flaggedReason: string | null;
  createdAt: Date;
}): AgentAuditTrailRecord {
  return {
    id: row.id,
    seq: row.seq,
    environment: row.environment === 'sandbox' ? 'sandbox' : 'production',
    protocol:
      row.protocol === 'REST' || row.protocol === 'EXTERNAL_DB' ? row.protocol : 'MCP',
    actor: row.actor,
    clientId: row.clientId,
    method: row.method,
    path: row.path,
    toolName: row.toolName,
    targetResource: row.targetResource,
    statusCode: row.statusCode,
    durationMs: row.durationMs,
    requestPayload: safeJsonParse(row.requestPayloadJson),
    responsePayload: safeJsonParse(row.responsePayloadJson),
    prevHash: row.prevHash,
    entryHash: row.entryHash,
    flaggedReason: row.flaggedReason,
    createdAt: row.createdAt.toISOString(),
  };
}

/**
 * Append-only forensic audit trail writer.
 * Redacts credentials/secrets, chains SHA-256 hash to prior record, and persists.
 * No update or delete operations are exposed anywhere in this service.
 */
export function appendAgentAuditEntry(
  prisma: PrismaClient,
  input: AppendAgentAuditInput
): Promise<AgentAuditTrailRecord> {
  const run = async (): Promise<AgentAuditTrailRecord> => {
    const latest = await prisma.agentAuditTrail.findFirst({
      orderBy: { seq: 'desc' },
      select: { seq: true, entryHash: true },
    });

    const seq = (latest?.seq ?? 0) + 1;
    const prevHash = latest?.entryHash ?? AUDIT_GENESIS_HASH;
    const createdAt = new Date();
    const createdAtIso = createdAt.toISOString();

    const cleanRequest = redactSensitivePayload(input.requestPayload ?? {});
    const cleanResponse = redactSensitivePayload(input.responsePayload ?? {});
    const requestPayloadJson = JSON.stringify(cleanRequest);
    const responsePayloadJson = JSON.stringify(cleanResponse);

    const entryHash = computeAuditEntryHash({
      seq,
      prevHash,
      environment: input.environment,
      protocol: input.protocol,
      actor: input.actor || 'anonymous',
      method: input.method.toUpperCase(),
      path: input.path,
      toolName: input.toolName ?? null,
      targetResource: input.targetResource || input.path,
      statusCode: input.statusCode,
      requestPayloadJson,
      responsePayloadJson,
      createdAtIso,
    });

    const created = await prisma.agentAuditTrail.create({
      data: {
        seq,
        environment: input.environment,
        protocol: input.protocol,
        actor: (input.actor || 'anonymous').slice(0, 80),
        clientId: input.clientId ? input.clientId.slice(0, 80) : null,
        method: input.method.toUpperCase().slice(0, 12),
        path: input.path.slice(0, 240),
        toolName: input.toolName ? input.toolName.slice(0, 96) : null,
        targetResource: (input.targetResource || input.path).slice(0, 180),
        statusCode: input.statusCode,
        durationMs: Math.max(0, Math.round(input.durationMs)),
        requestPayloadJson,
        responsePayloadJson,
        prevHash,
        entryHash,
        flaggedReason: input.flaggedReason ? input.flaggedReason.slice(0, 220) : null,
        createdAt,
      },
    });

    return serializeAuditRow(created);
  };

  const next = auditAppendQueue.then(run, run);
  auditAppendQueue = next.catch(() => undefined);
  return next;
}

export async function listAgentAuditTrail(
  prisma: PrismaClient,
  filters: {
    environment?: string;
    protocol?: string;
    status?: 'ok' | 'error' | 'all';
    q?: string;
    limit?: number;
  } = {}
): Promise<{
  entries: AgentAuditTrailRecord[];
  stats: {
    total: number;
    productionCount: number;
    sandboxCount: number;
    errorCount: number;
    flaggedCount: number;
    avgDurationMs: number;
  };
}> {
  const limit = Math.max(1, Math.min(250, filters.limit ?? 120));
  const where: Record<string, unknown> = {};
  if (filters.environment === 'production' || filters.environment === 'sandbox') {
    where.environment = filters.environment;
  }
  if (
    filters.protocol === 'MCP' ||
    filters.protocol === 'REST' ||
    filters.protocol === 'EXTERNAL_DB'
  ) {
    where.protocol = filters.protocol;
  }
  if (filters.status === 'ok') {
    where.statusCode = { lt: 400 };
  } else if (filters.status === 'error') {
    where.statusCode = { gte: 400 };
  }

  const [rows, allRowsCount, prodCount, sbxCount, errCount, flaggedCount, avgAgg] =
    await Promise.all([
      prisma.agentAuditTrail.findMany({
        where,
        orderBy: { seq: 'desc' },
        take: limit,
      }),
      prisma.agentAuditTrail.count(),
      prisma.agentAuditTrail.count({ where: { environment: 'production' } }),
      prisma.agentAuditTrail.count({ where: { environment: 'sandbox' } }),
      prisma.agentAuditTrail.count({ where: { statusCode: { gte: 400 } } }),
      prisma.agentAuditTrail.count({ where: { flaggedReason: { not: null } } }),
      prisma.agentAuditTrail.aggregate({ _avg: { durationMs: true } }),
    ]);

  const query = (filters.q || '').trim().toLowerCase();
  const serialized = rows.map(serializeAuditRow);
  const filtered = query
    ? serialized.filter((entry) => {
        const hay = [
          entry.actor,
          entry.method,
          entry.path,
          entry.toolName || '',
          entry.targetResource,
          entry.flaggedReason || '',
          JSON.stringify(entry.requestPayload),
          JSON.stringify(entry.responsePayload),
        ]
          .join(' ')
          .toLowerCase();
        return hay.includes(query);
      })
    : serialized;

  return {
    entries: filtered,
    stats: {
      total: allRowsCount,
      productionCount: prodCount,
      sandboxCount: sbxCount,
      errorCount: errCount,
      flaggedCount,
      avgDurationMs: Math.round(avgAgg._avg.durationMs ?? 0),
    },
  };
}

export async function verifyAgentAuditChain(
  prisma: PrismaClient
): Promise<AuditChainVerificationResult> {
  const rows = await prisma.agentAuditTrail.findMany({
    orderBy: { seq: 'asc' },
  });

  return verifyAuditHashChain(
    rows.map((r) => ({
      id: r.id,
      seq: r.seq,
      prevHash: r.prevHash,
      entryHash: r.entryHash,
      environment: r.environment,
      protocol: r.protocol,
      actor: r.actor,
      method: r.method,
      path: r.path,
      toolName: r.toolName,
      targetResource: r.targetResource,
      statusCode: r.statusCode,
      requestPayloadJson: r.requestPayloadJson,
      responsePayloadJson: r.responsePayloadJson,
      createdAtIso: r.createdAt.toISOString(),
    }))
  );
}

export async function seedInitialAgentAuditTrail(prisma: PrismaClient): Promise<void> {
  const count = await prisma.agentAuditTrail.count();
  if (count > 0) return;

  const seedItems: AppendAgentAuditInput[] = [
    {
      environment: 'production',
      protocol: 'MCP',
      actor: 'Claude Code',
      clientId: 'oauth_claude_desktop',
      method: 'POST',
      path: '/api/mcp',
      toolName: 'tools/list',
      targetResource: 'mcp:tools',
      statusCode: 200,
      durationMs: 14,
      requestPayload: { jsonrpc: '2.0', id: 101, method: 'tools/list', params: {} },
      responsePayload: {
        jsonrpc: '2.0',
        id: 101,
        result: { toolCount: 14, protocolVersion: '2025-03-26' },
      },
    },
    {
      environment: 'production',
      protocol: 'MCP',
      actor: 'Codex CLI',
      clientId: 'oauth_codex_runner',
      method: 'POST',
      path: '/api/mcp',
      toolName: 'list_handoff_threads',
      targetResource: 'agent-board:threads',
      statusCode: 200,
      durationMs: 28,
      requestPayload: {
        jsonrpc: '2.0',
        id: 102,
        method: 'tools/call',
        params: { name: 'list_handoff_threads', arguments: { status: 'open', limit: 20 } },
      },
      responsePayload: {
        jsonrpc: '2.0',
        id: 102,
        result: { visibleRows: 6, activeRows: 5, cap: 20 },
      },
    },
    {
      environment: 'sandbox',
      protocol: 'MCP',
      actor: 'Workspace Sandbox Tester',
      clientId: 'sandbox_simulator',
      method: 'POST',
      path: '/api/mcp',
      toolName: 'create_handoff_thread',
      targetResource: 'thread:sbx-thread-3',
      statusCode: 200,
      durationMs: 6,
      requestPayload: {
        jsonrpc: '2.0',
        id: 103,
        method: 'tools/call',
        params: {
          name: 'create_handoff_thread',
          arguments: {
            title: 'AWAITING CLAUDE: Dry-run schema migration check',
            toAgent: 'Claude',
          },
        },
      },
      responsePayload: {
        jsonrpc: '2.0',
        id: 103,
        result: { sandbox: true, productionRowsTouched: 0, threadId: 'sbx-thread-3' },
      },
    },
    {
      environment: 'production',
      protocol: 'EXTERNAL_DB',
      actor: 'elderglen-game-server-prod',
      clientId: 'ed25519_ssh_sig',
      method: 'POST',
      path: '/api/ext-db/v1/elderglen-npc-memory/recall',
      toolName: 'hybrid_memory_recall',
      targetResource: 'ext-db:elderglen-npc-memory/main',
      statusCode: 200,
      durationMs: 19,
      requestPayload: {
        query: 'moonstone vial betrayal lyra',
        saveSlot: 'main',
        topK: 4,
      },
      responsePayload: {
        hitCount: 4,
        topKey: 'mem_moonstone_theft',
        xmlGuardWrapped: true,
      },
    },
    {
      environment: 'production',
      protocol: 'REST',
      actor: 'Unverified External Probe',
      clientId: null,
      method: 'POST',
      path: '/api/mcp',
      toolName: null,
      targetResource: 'mcp:auth-gate',
      statusCode: 401,
      durationMs: 3,
      requestPayload: {
        headers: { Authorization: 'Bearer invalid_probe_token_1234567890' },
        method: 'tools/call',
      },
      responsePayload: {
        error: 'Unauthorized: valid OAuth Bearer token required.',
      },
      flaggedReason: 'Rejected unauthorized MCP bearer token attempt',
    },
  ];

  for (const item of seedItems) {
    await appendAgentAuditEntry(prisma, item);
  }
}
