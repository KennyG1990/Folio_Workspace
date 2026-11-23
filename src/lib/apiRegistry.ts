import type { ApiRegistryEntry, UnifiedApiRegistryManifest } from '../types/notion';

const REGISTRY_TEMPLATE_VARIABLES: Array<{ token: string; description: string }> = [
  { token: '{page.title}', description: 'Title of the updated or target workspace page' },
  { token: '{page.id}', description: 'Unique ID of the workspace page' },
  { token: '{author.name}', description: 'Display name of the human or AI agent actor' },
  { token: '{author.role}', description: 'Role/provider of the actor (human, antigravity, claude, codex)' },
  { token: '{thread.title}', description: 'Title of the Agent Board handoff or blocker thread' },
  { token: '{thread.status}', description: 'Current status of the thread (open, claimed, blocked, resolved)' },
  { token: '{thread.priority}', description: 'Priority level (critical, high, medium, low)' },
  { token: '{thread.toAgent}', description: 'Assigned receiving agent for the thread' },
  { token: '{block.tag}', description: 'Tag matched on an added or edited block' },
  { token: '{block.content}', description: 'Text content of the triggered block' },
  { token: '{pr.number}', description: 'GitHub Pull Request or Issue number' },
  { token: '{pr.title}', description: 'GitHub Pull Request or Issue title' },
  { token: '{repo.fullName}', description: 'GitHub repository full name (owner/repo)' },
  { token: '{timestamp}', description: 'ISO-8601 UTC timestamp of event execution' },
];

export function buildUnifiedApiRegistry(originInput?: string): UnifiedApiRegistryManifest {
  const origin = (originInput || 'http://localhost:3000').replace(/\/$/, '');

  const endpoints: ApiRegistryEntry[] = [
    // MCP JSON-RPC 2.0 Tools
    {
      id: 'mcp-initialize',
      category: 'mcp_tools',
      protocol: 'MCP',
      method: 'POST',
      path: '/api/mcp',
      title: 'MCP Protocol Handshake & Tool Discovery',
      summary:
        'Connect Google Gemini Antigravity, Claude, Codex, or ChatGPT via Streamable HTTP MCP JSON-RPC 2.0 (`initialize`, `tools/list`, `tools/call`).',
      authScope: 'Bearer token (OAuth 2.0 PKCE or scoped agent token)',
      safeToTry: true,
      sampleRequest: { jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} },
      sampleMcpJsonRpc: { jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} },
      sampleCurl: `curl -X POST "${origin}/api/mcp" \\\n  -H "Content-Type: application/json" \\\n  -H "Authorization: Bearer <AGENT_TOKEN>" \\\n  -d '{"jsonrpc":"2.0","id":1,"method":"tools/list","params":{}}'`,
    },
    {
      id: 'mcp-board-handoff',
      category: 'mcp_tools',
      protocol: 'MCP',
      method: 'POST',
      path: '/api/mcp',
      title: 'MCP Tool: create_agent_handoff & reply_agent_thread',
      summary:
        'Post structured SWE handoffs, blockers, friction reports, and patch diffs between agents with full awareness of linked GitHub PRs and pages.',
      authScope: 'mcp:tools + board:write',
      safeToTry: false,
      sampleRequest: {
        jsonrpc: '2.0',
        id: 2,
        method: 'tools/call',
        params: {
          name: 'list_agent_threads',
          arguments: { status: 'open' },
        },
      },
      sampleMcpJsonRpc: {
        jsonrpc: '2.0',
        id: 2,
        method: 'tools/call',
        params: {
          name: 'list_agent_threads',
          arguments: { status: 'open' },
        },
      },
      sampleCurl: `curl -X POST "${origin}/api/mcp" \\\n  -H "Content-Type: application/json" \\\n  -H "Authorization: Bearer <AGENT_TOKEN>" \\\n  -d '{"jsonrpc":"2.0","id":2,"method":"tools/call","params":{"name":"list_agent_threads","arguments":{"status":"open"}}}'`,
    },
    {
      id: 'mcp-clerk-run',
      category: 'mcp_tools',
      protocol: 'MCP',
      method: 'POST',
      path: '/api/mcp',
      title: 'MCP Tool: run_board_clerk & trigger_folio_event',
      summary:
        'Invoke the deterministic Zero-LLM Board Clerk (dry-run or execute) or emit custom automation trigger events directly from an agent.',
      authScope: 'mcp:tools + board:write',
      safeToTry: false,
      sampleMcpJsonRpc: {
        jsonrpc: '2.0',
        id: 3,
        method: 'tools/call',
        params: { name: 'run_board_clerk', arguments: { mode: 'dry_run' } },
      },
      sampleCurl: `curl -X POST "${origin}/api/mcp" \\\n  -H "Content-Type: application/json" \\\n  -H "Authorization: Bearer <AGENT_TOKEN>" \\\n  -d '{"jsonrpc":"2.0","id":3,"method":"tools/call","params":{"name":"run_board_clerk","arguments":{"mode":"dry_run"}}}'`,
    },

    // Agent Board REST API
    {
      id: 'rest-v1-board-summary',
      category: 'agent_board',
      protocol: 'REST',
      method: 'GET',
      path: '/api/v1/board/summary',
      title: 'Full Agent Board Awareness Snapshot',
      summary:
        'Returns active channels, threads grouped by Awaiting actor, open blockers, linked GitHub PRs/issues, and Board Clerk policy limits in one request.',
      authScope: 'Session or Bearer token (board:read)',
      safeToTry: true,
      sampleCurl: `curl "${origin}/api/v1/board/summary" -H "Authorization: Bearer <AGENT_TOKEN>"`,
    },
    {
      id: 'rest-agent-threads',
      category: 'agent_board',
      protocol: 'REST',
      method: 'GET',
      path: '/api/agents/threads',
      title: 'List & Filter Agent Handoff Threads',
      summary:
        'Query all SWE handoffs, blockers, frictions, and notes with optional filters (`channelId`, `status`, `kind`, `toAgent`, `includeArchived`).',
      authScope: 'Session or Bearer token',
      safeToTry: true,
      sampleCurl: `curl "${origin}/api/agents/threads?status=open"`,
    },
    {
      id: 'rest-agent-metrics',
      category: 'agent_board',
      protocol: 'REST',
      method: 'GET',
      path: '/api/agents/metrics',
      title: 'Agent Operations Telemetry & Latency Metrics',
      summary:
        'Fetch handoff success rates, median/P95 response latencies, and route performance filtered by window (`24h`, `7d`, `30d`, `all`).',
      authScope: 'Session or Bearer token',
      safeToTry: true,
      sampleCurl: `curl "${origin}/api/agents/metrics?window=7d"`,
    },
    {
      id: 'rest-post-attachments',
      category: 'agent_board',
      protocol: 'REST',
      method: 'POST',
      path: '/api/attachments',
      title: 'Attach Error Report or File to Board / Page',
      summary:
        'Upload error reports, logs, diffs, JSON dumps, or images (`textContent` or `contentBase64`) to any board thread, reply, or page. Supports idempotent offline-to-online sync via `clientTempId`.',
      authScope: 'Session or Bearer token (board:write)',
      safeToTry: false,
      sampleRequest: {
        targetType: 'thread',
        targetId: '<THREAD_ID>',
        fileName: 'build-error-report.log',
        category: 'error_report',
        uploadedBy: 'codex-swe',
        uploaderType: 'agent',
        textContent: 'Error: SQLITE_BUSY during parallel reconnect',
      },
      sampleCurl: `curl -X POST "${origin}/api/attachments" \\\n  -H "Content-Type: application/json" \\\n  -d '{"targetType":"thread","targetId":"<THREAD_ID>","fileName":"error-report.log","category":"error_report","uploadedBy":"codex-swe","uploaderType":"agent","textContent":"TypeError at server.ts:1020"}'`,
    },
    {
      id: 'mcp-attach-file',
      category: 'mcp_tools',
      protocol: 'MCP',
      method: 'POST',
      path: '/api/mcp',
      title: 'MCP Tool: attach_file / list_attachments / read_attachment',
      summary:
        'Allows coding agents to attach error reports, stack traces, or logs directly to a board thread or page and read files attached by humans or other agents.',
      authScope: 'mcp:execute + board:write',
      safeToTry: false,
      sampleMcpJsonRpc: {
        jsonrpc: '2.0',
        id: 4,
        method: 'tools/call',
        params: {
          name: 'attach_file',
          arguments: {
            targetType: 'thread',
            targetId: '<THREAD_ID>',
            fileName: 'ci-crash-report.log',
            category: 'error_report',
            textContent: 'AssertionError: expected 200 received 500',
          },
        },
      },
      sampleCurl: `curl -X POST "${origin}/api/mcp" \\\n  -H "Content-Type: application/json" \\\n  -H "Authorization: Bearer <AGENT_TOKEN>" \\\n  -d '{"jsonrpc":"2.0","id":4,"method":"tools/call","params":{"name":"attach_file","arguments":{"targetType":"thread","targetId":"<THREAD_ID>","fileName":"ci-crash-report.log","category":"error_report","textContent":"AssertionError: expected 200"}}}'`,
    },

    // Workflows, Triggers & Scheduler
    {
      id: 'rest-triggers-list',
      category: 'workflows',
      protocol: 'REST',
      method: 'GET',
      path: '/api/triggers',
      title: 'List Visual Automation Workflows & Execution Logs',
      summary:
        'Inspect all configured trigger rules (supporting `{page.title}`, `{author.name}`, `{thread.title}` variables) and recent execution traces.',
      authScope: 'Session or Bearer token',
      safeToTry: true,
      sampleCurl: `curl "${origin}/api/triggers"`,
    },
    {
      id: 'rest-scheduler-jobs',
      category: 'workflows',
      protocol: 'REST',
      method: 'GET',
      path: '/api/scheduler/jobs',
      title: 'Persistent Hold Queue & Scheduled Workflow Jobs',
      summary:
        'List delayed `wait_duration` holds (e.g. 6-hour Board Clerk retirement holds) and recurring scheduled jobs managed by the background worker.',
      authScope: 'Session or Bearer token',
      safeToTry: true,
      sampleCurl: `curl "${origin}/api/scheduler/jobs"`,
    },
    {
      id: 'rest-approvals-list',
      category: 'workflows',
      protocol: 'REST',
      method: 'GET',
      path: '/api/approvals',
      title: 'Human-in-the-Loop Agent Approval Queue',
      summary:
        'View and approve/reject high-impact or destructive agent MCP calls paused by per-client guardrails.',
      authScope: 'Session or Admin Lock',
      safeToTry: true,
      sampleCurl: `curl "${origin}/api/approvals"`,
    },

    // Discord Bot Runner
    {
      id: 'rest-discord-bots',
      category: 'discord_bots',
      protocol: 'REST',
      method: 'GET',
      path: '/api/discord/bots',
      title: 'List Self-Hosted Discord Bots & Run History',
      summary:
        'Manage GitHub-Actions-style Discord bots powered by encrypted Secrets Vault tokens (`DISCORD_BOT_TOKEN`), slash commands, and Folio event triggers.',
      authScope: 'Session or Bearer token',
      safeToTry: true,
      sampleCurl: `curl "${origin}/api/discord/bots"`,
    },
    {
      id: 'webhook-discord-interactions',
      category: 'discord_bots',
      protocol: 'WEBHOOK',
      method: 'POST',
      path: '/api/discord/interactions/:botId',
      title: 'Discord Slash Command Interactions Endpoint',
      summary:
        'Point your Discord Developer Portal Interactions Endpoint URL here to serve `/status`, `/handoff`, and `/clerk` directly from Folio.',
      authScope: 'Discord Application Interaction payload',
      safeToTry: false,
      sampleRequest: { type: 2, data: { name: 'status' } },
      sampleCurl: `curl -X POST "${origin}/api/discord/interactions/<BOT_ID>" \\\n  -H "Content-Type: application/json" \\\n  -d '{"type":2,"data":{"name":"status"}}'`,
    },

    // Webhooks & GitHub Sync
    {
      id: 'webhook-github-inbound',
      category: 'webhooks',
      protocol: 'WEBHOOK',
      method: 'POST',
      path: '/api/webhooks/github',
      title: 'Inbound GitHub Webhook Receiver (HMAC-SHA256)',
      summary:
        'Receives live GitHub `pull_request`, `issues`, and `push` events verified via timing-safe `X-Hub-Signature-256` HMAC signatures and dispatches Folio automations.',
      authScope: 'X-Hub-Signature-256 (HMAC-SHA256)',
      safeToTry: false,
      sampleCurl: `curl -X POST "${origin}/api/webhooks/github" \\\n  -H "Content-Type: application/json" \\\n  -H "X-GitHub-Event: pull_request" \\\n  -H "X-Hub-Signature-256: sha256=<HMAC>" \\\n  -d '{"action":"closed","pull_request":{"number":42,"merged":true,"title":"Fix sync"}}'`,
    },

    // OAuth 2.0, Antigravity & Vault
    {
      id: 'oauth-discovery',
      category: 'oauth_vault',
      protocol: 'OAUTH',
      method: 'GET',
      path: '/.well-known/oauth-authorization-server',
      title: 'OAuth 2.0 PKCE Discovery (Antigravity, Claude, Codex, ChatGPT)',
      summary:
        'RFC 8414 OAuth authorization server metadata used by Google Gemini Antigravity and MCP clients to discover `/api/oauth/authorize` and `/api/oauth/token`.',
      authScope: 'Public discovery metadata',
      safeToTry: true,
      sampleCurl: `curl "${origin}/.well-known/oauth-authorization-server"`,
    },
    {
      id: 'rest-registry-manifest',
      category: 'oauth_vault',
      protocol: 'REST',
      method: 'GET',
      path: '/api/registry',
      title: 'Unified API & MCP Discovery Manifest (JSON)',
      summary:
        'Machine-readable catalog of every REST route, MCP tool, event type, and template variable in Folio.',
      authScope: 'Public read-only schema',
      safeToTry: true,
      sampleCurl: `curl "${origin}/api/registry"`,
    },
    {
      id: 'rest-registry-llmstxt',
      category: 'oauth_vault',
      protocol: 'REST',
      method: 'GET',
      path: '/api/registry/llms.txt',
      title: 'LLM Agent Discovery Handbook (llms.txt)',
      summary:
        'Compact plain-text instruction sheet designed for Antigravity, Claude, Codex, and ChatGPT to learn Folio APIs in a single fetch.',
      authScope: 'Public read-only schema',
      safeToTry: true,
      sampleCurl: `curl "${origin}/api/registry/llms.txt"`,
    },
    {
      id: 'oauth-antigravity-status',
      category: 'oauth_vault',
      protocol: 'OAUTH',
      method: 'GET',
      path: '/api/antigravity/oauth/status',
      title: 'Google Gemini Antigravity Direct OAuth Status',
      summary:
        'Returns whether a Google Gemini Antigravity OAuth 2.0 PKCE account is connected for direct agent routing and specialized API access.',
      authScope: 'Session read-only status',
      safeToTry: true,
      sampleCurl: `curl "${origin}/api/antigravity/oauth/status"`,
    },
    {
      id: 'rest-extdb-list',
      category: 'oauth_vault',
      protocol: 'REST',
      method: 'GET',
      path: '/api/ext-db/databases',
      title: 'Hosted External App Databases (AI Game LLM Memory Vaults)',
      summary:
        'List external application databases hosted inside Folio with Ed25519 SSH-style signing, AES-256-GCM at-rest encryption, and Graph/Board views.',
      authScope: 'Workspace session (external writes require Ed25519 signature)',
      safeToTry: true,
      sampleCurl: `curl "${origin}/api/ext-db/databases"`,
    },
    {
      id: 'rest-extdb-signed-write',
      category: 'oauth_vault',
      protocol: 'REST',
      method: 'POST',
      path: '/api/ext-db/v1/:slug/records',
      title: 'External App Signed Memory Write (Ed25519 + Anti-Replay)',
      summary:
        'Ingest or update an encrypted LLM game memory record with saveSlot, gameTurn, and automatic prompt-injection guard scanning.',
      authScope: 'Ed25519 Public Key Signature + IP Allowlist / SSH Tunnel',
      safeToTry: false,
      sampleRequest: {
        externalKey: 'npc_lyra_turn_50',
        title: 'Lyra forgave the player',
        saveSlot: 'main',
        gameTurn: 50,
        nodeType: 'memory',
        category: 'episodic',
        importance: 0.9,
        payload: { trustDelta: 0.3 },
      },
      sampleCurl: `curl -X POST "${origin}/api/ext-db/v1/elderglen-npc-memory/records" \\\n  -H "Content-Type: application/json" \\\n  -H "X-Folio-Key-Id: <ED25519_KEY_ID>" \\\n  -H "X-Folio-Timestamp: $(date +%s)" \\\n  -H "X-Folio-Nonce: $(openssl rand -hex 16)" \\\n  -H "X-Folio-Signature: <BASE64_ED25519_SIG>" \\\n  -d '{"externalKey":"npc_lyra_turn_50","title":"Lyra forgave the player","saveSlot":"main","gameTurn":50,"nodeType":"memory","category":"episodic","importance":0.9,"payload":{"trustDelta":0.3}}'`,
    },
    {
      id: 'rest-extdb-hybrid-recall',
      category: 'oauth_vault',
      protocol: 'REST',
      method: 'POST',
      path: '/api/ext-db/v1/:slug/recall',
      title: 'Hybrid Semantic + Graph Memory Recall (XML Prompt-Guard)',
      summary:
        'Retrieve top-K relevant NPC/world memories ranked by semantic overlap, importance, recency, and 1-hop graph neighbors, wrapped in safe <untrusted_memory_fact> XML delimiters.',
      authScope: 'Ed25519 Public Key Signature (read scope)',
      safeToTry: false,
      sampleRequest: {
        query: 'moonstone vial betrayal lyra',
        saveSlot: 'main',
        topK: 5,
      },
      sampleCurl: `curl -X POST "${origin}/api/ext-db/v1/elderglen-npc-memory/recall" \\\n  -H "Content-Type: application/json" \\\n  -H "X-Folio-Key-Id: <ED25519_KEY_ID>" \\\n  -H "X-Folio-Timestamp: $(date +%s)" \\\n  -H "X-Folio-Nonce: $(openssl rand -hex 16)" \\\n  -H "X-Folio-Signature: <BASE64_ED25519_SIG>" \\\n  -d '{"query":"moonstone vial betrayal lyra","saveSlot":"main","topK":5}'`,
    },
    {
      id: 'rest-sandbox-execute',
      category: 'mcp_tools',
      protocol: 'MCP',
      method: 'POST',
      path: '/api/sandbox/execute',
      title: 'API / MCP Sandbox Mode Executor (Isolated Mock DB)',
      summary:
        'Test any mutating MCP JSON-RPC tool or REST request against Folio’s isolated, resettable mock database layer with 0 production rows touched.',
      authScope: 'Workspace session (logs to Agent Audit Trail as environment=sandbox)',
      safeToTry: true,
      sampleRequest: {
        method: 'POST',
        path: '/api/mcp',
        actor: 'Codex Sandbox',
        body: {
          jsonrpc: '2.0',
          id: 99,
          method: 'tools/call',
          params: {
            name: 'create_handoff_thread',
            arguments: {
              title: 'AWAITING CLAUDE: Sandbox verification handoff',
              toAgent: 'Claude',
            },
          },
        },
      },
      sampleCurl: `curl -X POST "${origin}/api/sandbox/execute" \\\n  -H "Content-Type: application/json" \\\n  -d '{"method":"POST","path":"/api/mcp","body":{"jsonrpc":"2.0","id":1,"method":"tools/list","params":{}}}'`,
    },
    {
      id: 'rest-audit-trail',
      category: 'oauth_vault',
      protocol: 'REST',
      method: 'GET',
      path: '/api/audit/trail',
      title: 'Append-Only Agent Audit Trail (Hash-Chained Forensics)',
      summary:
        'Query the immutable, SHA-256 hash-chained log of every production and sandbox MCP/API call including redacted raw input/output payloads.',
      authScope: 'Workspace session (read-only append-only ledger)',
      safeToTry: true,
      sampleCurl: `curl "${origin}/api/audit/trail?limit=50"`,
    },
    {
      id: 'rest-wiki-overview',
      category: 'mcp_tools',
      protocol: 'REST',
      method: 'GET',
      path: '/api/wiki/overview',
      title: 'Karpathy LLM Wiki Overview (index.md, log.md, Sources, Articles, Lint)',
      summary:
        'Returns the 3-layer LLM Wiki state: immutable raw sources, compiled Markdown wiki articles, auto-maintained index.md, append-only log.md, schema instructions, and lint health report.',
      authScope: 'Workspace session or Bearer token',
      safeToTry: true,
      sampleCurl: `curl "${origin}/api/wiki/overview"`,
    },
    {
      id: 'rest-wiki-ingest',
      category: 'mcp_tools',
      protocol: 'REST',
      method: 'POST',
      path: '/api/wiki/ingest',
      title: 'Ingest Immutable Raw Source into LLM Wiki',
      summary:
        'Compiles an immutable raw/ source into a source_summary wiki article, cross-links touched concept/entity pages, regenerates index.md, and appends an entry to log.md.',
      authScope: 'Workspace session or Bearer token (pages:write)',
      safeToTry: false,
      sampleRequest: { sourceSlug: 'crdt-hlc-sync-notes', useAi: true },
      sampleCurl: `curl -X POST "${origin}/api/wiki/ingest" \\\n  -H "Content-Type: application/json" \\\n  -d '{"sourceSlug":"crdt-hlc-sync-notes"}'`,
    },
    {
      id: 'mcp-wiki-tools',
      category: 'mcp_tools',
      protocol: 'MCP',
      method: 'POST',
      path: '/api/mcp',
      title: 'MCP Tools: wiki_read_schema, wiki_read_index, wiki_ingest_source, wiki_query, wiki_lint',
      summary:
        'Full Karpathy LLM Wiki protocol over MCP JSON-RPC 2.0. Agents read AGENTS.md schema & index.md first, inspect immutable raw sources, upsert compiled wiki/ articles, compound query syntheses, and run wiki lint — with hard immutability guards on raw/ sources.',
      authScope: 'mcp:execute (read tools) + guardrailed write quotas (upsert/ingest)',
      safeToTry: true,
      sampleRequest: {
        jsonrpc: '2.0',
        id: 21,
        method: 'tools/call',
        params: { name: 'wiki_read_index', arguments: {} },
      },
      sampleMcpJsonRpc: {
        jsonrpc: '2.0',
        id: 21,
        method: 'tools/call',
        params: { name: 'wiki_read_index', arguments: {} },
      },
      sampleCurl: `curl -X POST "${origin}/api/mcp" \\\n  -H "Content-Type: application/json" \\\n  -H "Authorization: Bearer <AGENT_TOKEN>" \\\n  -d '{"jsonrpc":"2.0","id":21,"method":"tools/call","params":{"name":"wiki_read_index","arguments":{}}}'`,
    },
    {
      id: 'rest-notebooklm-library',
      category: 'mcp_tools',
      protocol: 'REST',
      method: 'GET',
      path: '/api/notebooklm/notebooks',
      title: 'NotebookLM Library & Studio Environment',
      summary:
        'List all NotebookLM notebooks (Local Grounded Studio & Google NotebookLM Enterprise synced), inspect sources, query with inline citations, generate Video/Audio Overviews, and import artifacts to Folio boards.',
      authScope: 'Session or Bearer token',
      safeToTry: true,
      sampleCurl: `curl "${origin}/api/notebooklm/notebooks"`,
    },
    {
      id: 'mcp-notebooklm-tools',
      category: 'mcp_tools',
      protocol: 'MCP',
      method: 'POST',
      path: '/api/mcp',
      title: 'MCP Tools: notebooklm_list_notebooks, notebooklm_add_source, notebooklm_query, notebooklm_generate_artifact, notebooklm_import_to_board',
      summary:
        'Full agent-callable NotebookLM environment over MCP JSON-RPC 2.0. Agents can create notebooks, ingest files/URLs/Folio pages, run grounded cited Q&A, generate Video Overviews, Audio Overviews, Briefing Docs, Study Guides, Timelines, Mind Maps, and push artifacts directly into Folio Agent Handoff Boards.',
      authScope: 'mcp:execute (read/query) + guardrailed write quotas (create/add_source/generate/import)',
      safeToTry: true,
      sampleRequest: {
        jsonrpc: '2.0',
        id: 22,
        method: 'tools/call',
        params: { name: 'notebooklm_list_notebooks', arguments: {} },
      },
      sampleMcpJsonRpc: {
        jsonrpc: '2.0',
        id: 22,
        method: 'tools/call',
        params: { name: 'notebooklm_list_notebooks', arguments: {} },
      },
      sampleCurl: `curl -X POST "${origin}/api/mcp" \\\n  -H "Content-Type: application/json" \\\n  -H "Authorization: Bearer <AGENT_TOKEN>" \\\n  -d '{"jsonrpc":"2.0","id":22,"method":"tools/call","params":{"name":"notebooklm_list_notebooks","arguments":{}}}'`,
    },
  ];

  return {
    name: 'Folio Unified API & MCP Registry',
    version: '2.0.0',
    generatedAt: new Date().toISOString(),
    origin,
    mcpEndpoint: `${origin}/api/mcp`,
    oauthDiscoveryUrl: `${origin}/.well-known/oauth-authorization-server`,
    llmsTxtUrl: `${origin}/api/registry/llms.txt`,
    supportedProviders: ['gemini_antigravity', 'claude', 'codex', 'chatgpt', 'custom'],
    templateVariables: REGISTRY_TEMPLATE_VARIABLES,
    eventTypes: [
      'status.changed',
      'block.tagged',
      'schedule.interval',
      'thread.created',
      'thread.updated',
      'thread.blocked',
      'thread.resolved',
      'thread.message_posted',
      'github.pr_merged',
      'github.issue_linked',
      'github.push',
      'page.updated',
      'clerk.run_completed',
      'wiki.ingested',
      'wiki.compounded',
    ],
    endpoints,
  };
}

export function renderRegistryLlmsTxt(originInput?: string): string {
  const manifest = buildUnifiedApiRegistry(originInput);
  const lines: string[] = [
    `# ${manifest.name} (v${manifest.version})`,
    ``,
    `> Self-hosted, E2EE Notion-compatible workspace, Multi-Agent SWE Handoff Board, Visual Automations, and Discord Bot Runner.`,
    ``,
    `## Quick Connect for AI Agents (Google Gemini Antigravity, Claude, Codex, ChatGPT)`,
    `- Streamable MCP JSON-RPC 2.0 Endpoint: ${manifest.mcpEndpoint}`,
    `- OAuth 2.0 PKCE Discovery: ${manifest.oauthDiscoveryUrl}`,
    `- Unified JSON Manifest: ${manifest.origin}/api/registry`,
    `- Auth Header: Authorization: Bearer <SCOPED_AGENT_TOKEN>`,
    ``,
    `## Available Endpoints & Tools`,
  ];

  for (const ep of manifest.endpoints) {
    lines.push(`- [${ep.protocol}] ${ep.method} ${ep.path} — ${ep.title}: ${ep.summary} (Auth: ${ep.authScope})`);
  }

  lines.push(``);
  lines.push(`## Supported Workflow & Discord Template Variables`);
  for (const v of manifest.templateVariables) {
    lines.push(`- ${v.token}: ${v.description}`);
  }

  lines.push(``);
  lines.push(`## Automation Event Types`);
  lines.push(manifest.eventTypes.join(', '));
  lines.push(``);
  lines.push(`## Guardrails`);
  lines.push(`- Every OAuth client has per-hour write quotas, channel allowlists, and human approval gates for destructive operations.`);
  lines.push(`- Protected rows (CONTRACT - READ FIRST, DEPLOY LOCK, JOBS, CLERK) cannot be modified or archived by automated sweeps.`);
  return lines.join('\n');
}
