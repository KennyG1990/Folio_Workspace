import crypto from 'node:crypto';
import type {
  AgentAuditEnvironment,
  AgentAuditProtocol,
  AuditChainVerificationResult,
  SandboxExecutionResult,
  SandboxStateSummary,
} from '../types/notion';

export const AUDIT_GENESIS_HASH = 'GENESIS_FOLIO_AUDIT_CHAIN_V1';

const SENSITIVE_KEY_RE =
  /(authorization|password|passcode|secret|token|apikey|api_key|privatekey|private_key|signature|cookie|credential|client_secret|refresh_token|access_token)/i;

const PEM_PRIVATE_KEY_RE = /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z0-9 ]*PRIVATE KEY-----/g;
const BEARER_RE = /\bBearer\s+[A-Za-z0-9._~+/=-]{8,}\b/gi;
const API_KEY_PREFIX_RE = /\b(sk-[A-Za-z0-9_-]{12,}|ghp_[A-Za-z0-9]{16,}|gho_[A-Za-z0-9]{16,}|AIza[0-9A-Za-z_-]{20,})\b/g;

function redactString(input: string): string {
  let out = input
    .replace(PEM_PRIVATE_KEY_RE, '[REDACTED_PRIVATE_KEY]')
    .replace(BEARER_RE, 'Bearer [REDACTED_TOKEN]')
    .replace(API_KEY_PREFIX_RE, '[REDACTED_API_KEY]');
  if (out.length > 4000) {
    out = `${out.slice(0, 4000)}… [truncated ${out.length - 4000} chars]`;
  }
  return out;
}

/**
 * Recursively redacts secrets, Bearer tokens, private keys, and credentials
 * before persisting raw request/response payloads to the append-only audit trail.
 */
export function redactSensitivePayload(value: unknown, depth = 0): unknown {
  if (depth > 8) return '[max_depth_truncated]';
  if (value === null || value === undefined) return value;
  if (typeof value === 'string') return redactString(value);
  if (typeof value === 'number' || typeof value === 'boolean') return value;

  if (Array.isArray(value)) {
    const capped = value.slice(0, 50).map((item) => redactSensitivePayload(item, depth + 1));
    if (value.length > 50) {
      capped.push(`[+${value.length - 50} more items truncated]`);
    }
    return capped;
  }

  if (typeof value === 'object') {
    const result: Record<string, unknown> = {};
    for (const [key, val] of Object.entries(value as Record<string, unknown>)) {
      if (SENSITIVE_KEY_RE.test(key)) {
        if (typeof val === 'string' && val.length > 0) {
          result[key] = '[REDACTED]';
        } else if (val && typeof val === 'object') {
          result[key] = '[REDACTED_OBJECT]';
        } else {
          result[key] = '[REDACTED]';
        }
      } else {
        result[key] = redactSensitivePayload(val, depth + 1);
      }
    }
    return result;
  }

  return String(value);
}

export interface AuditHashInput {
  seq: number;
  prevHash: string;
  environment: AgentAuditEnvironment | string;
  protocol: AgentAuditProtocol | string;
  actor: string;
  method: string;
  path: string;
  toolName: string | null;
  targetResource: string;
  statusCode: number;
  requestPayloadJson: string;
  responsePayloadJson: string;
  createdAtIso: string;
}

export function computeAuditEntryHash(input: AuditHashInput): string {
  const canonical = [
    String(input.seq),
    input.prevHash,
    input.environment,
    input.protocol,
    input.actor,
    input.method.toUpperCase(),
    input.path,
    input.toolName ?? '',
    input.targetResource,
    String(input.statusCode),
    input.requestPayloadJson,
    input.responsePayloadJson,
    input.createdAtIso,
  ].join('|');

  return crypto.createHash('sha256').update(canonical, 'utf8').digest('hex');
}

export interface VerifiableAuditEntry extends AuditHashInput {
  id: string;
  entryHash: string;
}

export function verifyAuditHashChain(entries: VerifiableAuditEntry[]): AuditChainVerificationResult {
  const sorted = [...entries].sort((a, b) => a.seq - b.seq);
  let expectedPrev = AUDIT_GENESIS_HASH;
  let latestHash: string | null = null;

  for (const entry of sorted) {
    if (entry.prevHash !== expectedPrev) {
      return {
        valid: false,
        checkedCount: sorted.length,
        brokenAtSeq: entry.seq,
        brokenEntryId: entry.id,
        latestHash,
        verifiedAt: new Date().toISOString(),
      };
    }

    const recomputed = computeAuditEntryHash({
      seq: entry.seq,
      prevHash: entry.prevHash,
      environment: entry.environment,
      protocol: entry.protocol,
      actor: entry.actor,
      method: entry.method,
      path: entry.path,
      toolName: entry.toolName,
      targetResource: entry.targetResource,
      statusCode: entry.statusCode,
      requestPayloadJson: entry.requestPayloadJson,
      responsePayloadJson: entry.responsePayloadJson,
      createdAtIso: entry.createdAtIso,
    });

    if (recomputed !== entry.entryHash) {
      return {
        valid: false,
        checkedCount: sorted.length,
        brokenAtSeq: entry.seq,
        brokenEntryId: entry.id,
        latestHash,
        verifiedAt: new Date().toISOString(),
      };
    }

    expectedPrev = entry.entryHash;
    latestHash = entry.entryHash;
  }

  return {
    valid: true,
    checkedCount: sorted.length,
    brokenAtSeq: null,
    brokenEntryId: null,
    latestHash,
    verifiedAt: new Date().toISOString(),
  };
}

// ---------------------------------------------------------------------------
// Isolated In-Memory API / MCP Sandbox Store (Never Touches Production SQLite)
// ---------------------------------------------------------------------------

export interface SandboxPage {
  id: string;
  title: string;
  icon: string;
  markdown: string;
  updatedAt: string;
}

export interface SandboxThread {
  id: string;
  channelId: string;
  title: string;
  kind: string;
  status: string;
  priority: string;
  fromAgent: string;
  toAgent: string;
  awaitingActor: string;
  verdict: string;
  summary: string;
  messages: Array<{ id: string; author: string; body: string; createdAt: string }>;
  updatedAt: string;
}

export interface SandboxWorkflow {
  id: string;
  slug: string;
  name: string;
  enabled: boolean;
  triggerEvents: string[];
  runCount: number;
}

export interface SandboxMemory {
  id: string;
  externalKey: string;
  title: string;
  saveSlot: string;
  gameTurn: number;
  importance: number;
  summary: string;
}

export interface SandboxStore {
  sessionId: string;
  seededAt: string;
  pages: SandboxPage[];
  threads: SandboxThread[];
  workflows: SandboxWorkflow[];
  memories: SandboxMemory[];
  mutations: {
    created: number;
    updated: number;
    deleted: number;
    totalCalls: number;
  };
  recentMutations: Array<{
    id: string;
    operation: string;
    resource: string;
    timestamp: string;
  }>;
}

export function createSandboxStore(): SandboxStore {
  const now = new Date().toISOString();
  return {
    sessionId: `sbx_${crypto.randomBytes(4).toString('hex')}`,
    seededAt: now,
    pages: [
      {
        id: 'sbx-page-1',
        title: 'Sandbox Architecture RFC (Mock)',
        icon: '🧪',
        markdown: '# Sandbox RFC\n\nSafe isolated copy for testing MCP `create_page` and `append_markdown` calls.',
        updatedAt: now,
      },
      {
        id: 'sbx-page-2',
        title: 'Release Checklist v2.4 (Mock)',
        icon: '📋',
        markdown: '- [x] Verify Ed25519 signing\n- [ ] Run multi-agent dry run in sandbox',
        updatedAt: now,
      },
    ],
    threads: [
      {
        id: 'sbx-thread-1',
        channelId: 'ch-handoffs',
        title: 'AWAITING CLAUDE: Review webhook retry backoff patch',
        kind: 'handoff',
        status: 'open',
        priority: 'high',
        fromAgent: 'Codex',
        toAgent: 'Claude',
        awaitingActor: 'Claude',
        verdict: 'IN_REVIEW',
        summary: 'Implemented exponential jitter in mock queue; ready for verification pass.',
        messages: [
          {
            id: 'sbx-msg-1',
            author: 'Codex',
            body: 'Handed off commit `a91f02b` for verification in sandbox.',
            createdAt: now,
          },
        ],
        updatedAt: now,
      },
      {
        id: 'sbx-thread-2',
        channelId: 'ch-blockers',
        title: 'AWAITING CODEX: Resolve SQLite lock contention under burst writes',
        kind: 'blocker',
        status: 'blocked',
        priority: 'urgent',
        fromAgent: 'Gemini',
        toAgent: 'Codex',
        awaitingActor: 'Codex',
        verdict: 'PENDING',
        summary: 'Observed 120ms wait spike on concurrent bulk imports in staging.',
        messages: [],
        updatedAt: now,
      },
    ],
    workflows: [
      {
        id: 'sbx-wf-1',
        slug: 'github-folio-sync',
        name: 'GitHub ↔ Folio Board Sync (Mock)',
        enabled: true,
        triggerEvents: ['github.push', 'thread.resolved'],
        runCount: 4,
      },
      {
        id: 'sbx-wf-2',
        slug: 'clerk-auto-triage',
        name: 'Board Clerk Hygiene Sweep (Mock)',
        enabled: true,
        triggerEvents: ['clerk.run_completed'],
        runCount: 2,
      },
    ],
    memories: [
      {
        id: 'sbx-mem-1',
        externalKey: 'npc_lyra',
        title: 'Lyra the Alchemist (Mock)',
        saveSlot: 'main',
        gameTurn: 48,
        importance: 0.96,
        summary: 'Remembers the Moonstone vial swap at Shattered Lantern.',
      },
      {
        id: 'sbx-mem-2',
        externalKey: 'quest_recover_core',
        title: 'Quest: Recover the Moonstone Core (Mock)',
        saveSlot: 'main',
        gameTurn: 45,
        importance: 0.92,
        summary: 'Stage 3/5 — deadline before Harbor Council convenes.',
      },
    ],
    mutations: {
      created: 0,
      updated: 0,
      deleted: 0,
      totalCalls: 0,
    },
    recentMutations: [],
  };
}

export function getSandboxStateSummary(store: SandboxStore): SandboxStateSummary {
  return {
    active: true,
    sessionId: store.sessionId,
    seededAt: store.seededAt,
    productionRowsTouched: 0,
    counts: {
      pages: store.pages.length,
      threads: store.threads.length,
      workflows: store.workflows.length,
      memories: store.memories.length,
    },
    mutations: { ...store.mutations },
    recentMutations: store.recentMutations.slice(0, 12),
  };
}

function recordMutation(
  store: SandboxStore,
  kind: 'created' | 'updated' | 'deleted',
  operation: string,
  resource: string
) {
  store.mutations[kind] += 1;
  store.recentMutations.unshift({
    id: `mut_${crypto.randomBytes(3).toString('hex')}`,
    operation,
    resource,
    timestamp: new Date().toISOString(),
  });
  if (store.recentMutations.length > 30) {
    store.recentMutations.length = 30;
  }
}

export interface SandboxRequestInput {
  method: string;
  path: string;
  body?: unknown;
  actor?: string;
}

export function executeSandboxRequest(
  store: SandboxStore,
  input: SandboxRequestInput
): Omit<SandboxExecutionResult, 'auditEntryId'> {
  const start = Date.now();
  const method = (input.method || 'GET').toUpperCase();
  const rawPath = (input.path || '/api/v1/pages').trim();
  const pathOnly = rawPath.split('?')[0];
  const body = (input.body && typeof input.body === 'object' ? input.body : {}) as Record<string, unknown>;
  store.mutations.totalCalls += 1;

  let statusCode = 200;
  let toolName: string | null = null;
  let targetResource = pathOnly;
  let responsePayload: unknown = { ok: true, sandbox: true };
  let mutationSummary = 'Read-only sandbox inspection (0 production rows touched).';

  // 1. MCP JSON-RPC 2.0 Sandbox Execution
  if (pathOnly === '/api/mcp' && method === 'POST') {
    const rpcId = (body.id as string | number | undefined) ?? 1;
    const rpcMethod = String(body.method || 'tools/list');
    const params = (body.params && typeof body.params === 'object' ? body.params : {}) as Record<string, unknown>;

    if (rpcMethod === 'initialize') {
      toolName = 'initialize';
      targetResource = 'mcp:server';
      responsePayload = {
        jsonrpc: '2.0',
        id: rpcId,
        result: {
          protocolVersion: '2025-03-26',
          serverInfo: { name: 'folio-notion-mcp-sandbox', version: '2.0.0-sandbox' },
          capabilities: { tools: {}, resources: {} },
          sandbox: true,
        },
      };
    } else if (rpcMethod === 'tools/list') {
      toolName = 'tools/list';
      targetResource = 'mcp:tools';
      responsePayload = {
        jsonrpc: '2.0',
        id: rpcId,
        result: {
          sandbox: true,
          tools: [
            { name: 'search_pages', description: 'Search mock sandbox pages' },
            { name: 'create_page', description: 'Create a page inside the isolated mock DB' },
            { name: 'append_markdown', description: 'Append markdown to a mock sandbox page' },
            { name: 'list_handoff_threads', description: 'List mock agent handoff threads' },
            { name: 'create_handoff_thread', description: 'Create a mock agent handoff thread' },
            { name: 'claim_handoff_thread', description: 'Claim a mock handoff thread' },
            { name: 'post_agent_message', description: 'Post a reply to a mock handoff thread' },
            { name: 'run_board_clerk', description: 'Run a dry-run Clerk sweep on mock threads' },
          ],
        },
      };
    } else if (rpcMethod === 'tools/call') {
      const name = String(params.name || 'search_pages');
      const args = (params.arguments && typeof params.arguments === 'object' ? params.arguments : {}) as Record<
        string,
        unknown
      >;
      toolName = name;

      if (name === 'search_pages') {
        const q = String(args.query || '').toLowerCase();
        const matches = store.pages.filter(
          (p) => !q || p.title.toLowerCase().includes(q) || p.markdown.toLowerCase().includes(q)
        );
        targetResource = `sandbox:pages(${matches.length})`;
        responsePayload = {
          jsonrpc: '2.0',
          id: rpcId,
          result: { sandbox: true, matches },
        };
      } else if (name === 'create_page') {
        const page: SandboxPage = {
          id: `sbx-page-${store.pages.length + 1}`,
          title: String(args.title || 'Untitled Sandbox Page'),
          icon: String(args.icon || '🧪'),
          markdown: String(args.markdown || '# Sandbox Page\n\nCreated safely in mock storage.'),
          updatedAt: new Date().toISOString(),
        };
        store.pages.unshift(page);
        recordMutation(store, 'created', 'MCP create_page', `page:${page.id}`);
        targetResource = `page:${page.id}`;
        mutationSummary = `Simulated page creation "${page.title}" in sandbox store (0 production rows touched).`;
        responsePayload = {
          jsonrpc: '2.0',
          id: rpcId,
          result: { sandbox: true, created: page },
        };
      } else if (name === 'append_markdown') {
        const targetId = String(args.pageId || store.pages[0]?.id || 'sbx-page-1');
        const page = store.pages.find((p) => p.id === targetId);
        if (!page) {
          statusCode = 404;
          responsePayload = {
            jsonrpc: '2.0',
            id: rpcId,
            error: { code: -32004, message: `Mock page ${targetId} not found in sandbox.` },
          };
        } else {
          page.markdown = `${page.markdown}\n\n${String(args.markdown || '> Appended from sandbox MCP call')}`;
          page.updatedAt = new Date().toISOString();
          recordMutation(store, 'updated', 'MCP append_markdown', `page:${page.id}`);
          targetResource = `page:${page.id}`;
          mutationSummary = `Appended markdown to mock page "${page.title}" in sandbox.`;
          responsePayload = { jsonrpc: '2.0', id: rpcId, result: { sandbox: true, page } };
        }
      } else if (name === 'list_handoff_threads') {
        const statusFilter = args.status ? String(args.status) : null;
        const rows = statusFilter ? store.threads.filter((t) => t.status === statusFilter) : store.threads;
        targetResource = `sandbox:threads(${rows.length})`;
        responsePayload = { jsonrpc: '2.0', id: rpcId, result: { sandbox: true, threads: rows } };
      } else if (name === 'create_handoff_thread') {
        const thread: SandboxThread = {
          id: `sbx-thread-${store.threads.length + 1}`,
          channelId: String(args.channelId || 'ch-handoffs'),
          title: String(args.title || 'AWAITING CLAUDE: Sandbox test handoff'),
          kind: String(args.kind || 'handoff'),
          status: 'open',
          priority: String(args.priority || 'high'),
          fromAgent: String(args.fromAgent || input.actor || 'Codex'),
          toAgent: String(args.toAgent || 'Claude'),
          awaitingActor: String(args.toAgent || 'Claude'),
          verdict: 'PENDING',
          summary: String(args.summary || 'Simulated handoff thread created inside Sandbox Mode.'),
          messages: [],
          updatedAt: new Date().toISOString(),
        };
        store.threads.unshift(thread);
        recordMutation(store, 'created', 'MCP create_handoff_thread', `thread:${thread.id}`);
        targetResource = `thread:${thread.id}`;
        mutationSummary = `Created mock handoff thread "${thread.title}" in sandbox store.`;
        responsePayload = { jsonrpc: '2.0', id: rpcId, result: { sandbox: true, thread } };
      } else if (name === 'claim_handoff_thread') {
        const targetId = String(args.threadId || store.threads[0]?.id || 'sbx-thread-1');
        const thread = store.threads.find((t) => t.id === targetId);
        if (!thread) {
          statusCode = 404;
          responsePayload = {
            jsonrpc: '2.0',
            id: rpcId,
            error: { code: -32004, message: `Mock thread ${targetId} not found in sandbox.` },
          };
        } else {
          thread.toAgent = String(args.agent || input.actor || 'Claude');
          thread.awaitingActor = thread.toAgent;
          thread.status = 'in_progress';
          thread.updatedAt = new Date().toISOString();
          recordMutation(store, 'updated', 'MCP claim_handoff_thread', `thread:${thread.id}`);
          targetResource = `thread:${thread.id}`;
          mutationSummary = `Claimed mock thread "${thread.title}" for ${thread.toAgent}.`;
          responsePayload = { jsonrpc: '2.0', id: rpcId, result: { sandbox: true, thread } };
        }
      } else if (name === 'post_agent_message') {
        const targetId = String(args.threadId || store.threads[0]?.id || 'sbx-thread-1');
        const thread = store.threads.find((t) => t.id === targetId);
        if (!thread) {
          statusCode = 404;
          responsePayload = {
            jsonrpc: '2.0',
            id: rpcId,
            error: { code: -32004, message: `Mock thread ${targetId} not found.` },
          };
        } else {
          const msg = {
            id: `sbx-msg-${Date.now().toString(36)}`,
            author: String(args.author || input.actor || 'Agent'),
            body: String(args.body || 'Simulated sandbox message reply.'),
            createdAt: new Date().toISOString(),
          };
          thread.messages.push(msg);
          thread.updatedAt = msg.createdAt;
          recordMutation(store, 'created', 'MCP post_agent_message', `thread:${thread.id}`);
          targetResource = `thread:${thread.id}/messages`;
          mutationSummary = `Posted simulated reply on "${thread.title}".`;
          responsePayload = { jsonrpc: '2.0', id: rpcId, result: { sandbox: true, message: msg } };
        }
      } else if (name === 'run_board_clerk') {
        targetResource = 'clerk:sandbox_sweep';
        mutationSummary = `Simulated Board Clerk dry-run over ${store.threads.length} mock threads.`;
        responsePayload = {
          jsonrpc: '2.0',
          id: rpcId,
          result: {
            sandbox: true,
            mode: 'dry_run',
            activeRows: store.threads.length,
            overCapBy: Math.max(0, store.threads.length - 20),
            retirementCandidates: 0,
            summaryLine: `Sandbox Clerk dry-run checked ${store.threads.length} mock rows; 0 production rows touched.`,
          },
        };
      } else {
        targetResource = `mcp:tool/${name}`;
        mutationSummary = `Simulated MCP tool "${name}" against mock sandbox layer.`;
        responsePayload = {
          jsonrpc: '2.0',
          id: rpcId,
          result: { sandbox: true, tool: name, echoArgs: args, status: 'simulated_ok' },
        };
      }
    } else {
      toolName = rpcMethod;
      responsePayload = {
        jsonrpc: '2.0',
        id: rpcId,
        result: { sandbox: true, method: rpcMethod, message: 'Handled in sandbox mock MCP server.' },
      };
    }
  }
  // 2. REST Agent Board Threads
  else if (pathOnly.startsWith('/api/v1/agent-board/threads')) {
    if (method === 'GET') {
      targetResource = 'agent-board:threads';
      responsePayload = { sandbox: true, threads: store.threads, total: store.threads.length };
    } else if (method === 'POST') {
      statusCode = 201;
      const thread: SandboxThread = {
        id: `sbx-thread-${store.threads.length + 1}`,
        channelId: String(body.channelId || 'ch-handoffs'),
        title: String(body.title || 'AWAITING CODEX: Sandbox REST thread'),
        kind: String(body.kind || 'handoff'),
        status: String(body.status || 'open'),
        priority: String(body.priority || 'medium'),
        fromAgent: String(body.fromAgent || input.actor || 'WorkspaceTester'),
        toAgent: String(body.toAgent || 'Codex'),
        awaitingActor: String(body.toAgent || 'Codex'),
        verdict: 'PENDING',
        summary: String(body.summary || 'Created via Sandbox REST simulator.'),
        messages: [],
        updatedAt: new Date().toISOString(),
      };
      store.threads.unshift(thread);
      recordMutation(store, 'created', 'POST agent-board/threads', `thread:${thread.id}`);
      targetResource = `thread:${thread.id}`;
      mutationSummary = `Simulated POST created mock thread "${thread.title}".`;
      responsePayload = { sandbox: true, thread };
    } else if (method === 'PATCH') {
      const target = store.threads[0];
      if (target) {
        if (typeof body.status === 'string') target.status = body.status;
        if (typeof body.summary === 'string') target.summary = body.summary;
        target.updatedAt = new Date().toISOString();
        recordMutation(store, 'updated', 'PATCH agent-board/threads', `thread:${target.id}`);
        targetResource = `thread:${target.id}`;
        mutationSummary = `Simulated PATCH updated mock thread "${target.title}".`;
        responsePayload = { sandbox: true, thread: target };
      } else {
        statusCode = 404;
        responsePayload = { sandbox: true, error: 'No mock threads available to patch.' };
      }
    } else if (method === 'DELETE') {
      const removed = store.threads.pop();
      if (removed) {
        recordMutation(store, 'deleted', 'DELETE agent-board/threads', `thread:${removed.id}`);
        targetResource = `thread:${removed.id}`;
        mutationSummary = `Simulated DELETE removed mock thread "${removed.title}" from sandbox only.`;
        responsePayload = { sandbox: true, deleted: true, deletedId: removed.id };
      } else {
        statusCode = 404;
        responsePayload = { sandbox: true, error: 'No mock threads left to delete.' };
      }
    }
  }
  // 3. REST Pages & Search
  else if (pathOnly.startsWith('/api/v1/pages') || pathOnly.startsWith('/api/v1/search')) {
    if (method === 'GET') {
      targetResource = 'pages:list';
      responsePayload = { sandbox: true, pages: store.pages, total: store.pages.length };
    } else if (method === 'POST') {
      statusCode = 201;
      const page: SandboxPage = {
        id: `sbx-page-${store.pages.length + 1}`,
        title: String(body.title || 'Sandbox Mock Page'),
        icon: String(body.icon || '📄'),
        markdown: String(body.markdown || '# Mock Content'),
        updatedAt: new Date().toISOString(),
      };
      store.pages.unshift(page);
      recordMutation(store, 'created', 'POST /api/v1/pages', `page:${page.id}`);
      targetResource = `page:${page.id}`;
      mutationSummary = `Simulated POST created mock page "${page.title}".`;
      responsePayload = { sandbox: true, page };
    }
  }
  // 4. Workflows, Triggers, Webhooks, Discord Bots, External DBs
  else if (pathOnly.includes('/workflows') || pathOnly.includes('/triggers')) {
    if (method === 'POST') {
      const wf = store.workflows[0];
      if (wf) wf.runCount += 1;
      recordMutation(store, 'updated', `${method} ${pathOnly}`, `workflow:${wf?.slug || 'mock'}`);
      targetResource = `workflow:${wf?.slug || 'mock'}`;
      mutationSummary = `Simulated workflow dispatch on mock runner (${wf?.runCount ?? 1} sandbox runs).`;
      responsePayload = {
        sandbox: true,
        dispatched: true,
        workflow: wf,
        note: 'No external webhooks or real GitHub actions were called.',
      };
    } else {
      targetResource = 'workflows:list';
      responsePayload = { sandbox: true, workflows: store.workflows };
    }
  } else if (pathOnly.includes('/ext-db/')) {
    if (method === 'POST') {
      const mem: SandboxMemory = {
        id: `sbx-mem-${store.memories.length + 1}`,
        externalKey: String(body.externalKey || `mock_mem_${store.memories.length + 1}`),
        title: String(body.title || 'Simulated NPC Memory'),
        saveSlot: String(body.saveSlot || 'main'),
        gameTurn: typeof body.gameTurn === 'number' ? body.gameTurn : 50,
        importance: typeof body.importance === 'number' ? body.importance : 0.8,
        summary: String(body.payloadPreview || 'Stored inside isolated sandbox memory layer.'),
      };
      store.memories.unshift(mem);
      recordMutation(store, 'created', 'POST ext-db memory', `memory:${mem.externalKey}`);
      targetResource = `ext-db:${mem.externalKey}`;
      mutationSummary = `Simulated encrypted NPC memory write "${mem.title}" in sandbox.`;
      responsePayload = { sandbox: true, ok: true, record: mem };
    } else {
      targetResource = 'ext-db:memories';
      responsePayload = { sandbox: true, memories: store.memories };
    }
  } else {
    // Generic safe mock fallback for any other API Registry route
    if (method === 'POST' || method === 'PATCH' || method === 'PUT') {
      recordMutation(store, method === 'POST' ? 'created' : 'updated', `${method} ${pathOnly}`, pathOnly);
      mutationSummary = `Simulated ${method} ${pathOnly} safely inside sandbox (0 production rows touched).`;
    } else if (method === 'DELETE') {
      recordMutation(store, 'deleted', `DELETE ${pathOnly}`, pathOnly);
      mutationSummary = `Simulated DELETE ${pathOnly} safely inside sandbox (0 production rows touched).`;
    }
    responsePayload = {
      sandbox: true,
      simulated: true,
      method,
      path: rawPath,
      echoBody: Object.keys(body).length > 0 ? body : undefined,
      productionRowsTouched: 0,
      note: 'Executed against Folio Sandbox Mock DB. Real workspace data was not modified.',
    };
  }

  return {
    sandbox: true,
    productionRowsTouched: 0,
    statusCode,
    durationMs: Math.max(1, Date.now() - start),
    method,
    path: rawPath,
    toolName,
    targetResource,
    requestPayload: redactSensitivePayload(input.body ?? {}),
    responsePayload: redactSensitivePayload(responsePayload),
    mutationSummary,
    sandboxState: getSandboxStateSummary(store),
  };
}
