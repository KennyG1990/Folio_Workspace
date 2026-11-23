import React, { useEffect, useMemo, useState } from 'react';
import {
  Check,
  Code2,
  Copy,
  FileCode2,
  FlaskConical,
  KeyRound,
  Play,
  RefreshCw,
  RotateCcw,
  Search,
  Shield,
  ShieldCheck,
  Terminal,
} from 'lucide-react';
import type {
  ApiRegistryCategory,
  ApiRegistryEntry,
  SandboxExecutionResult,
  SandboxStateSummary,
  UnifiedApiRegistryManifest,
} from '../types/notion';

interface ApiRegistryViewProps {
  onOpenOAuthSettings: () => void;
  onOpenAuditTrail?: () => void;
}

const CATEGORY_META: Array<{ id: ApiRegistryCategory | 'all'; label: string }> = [
  { id: 'all', label: 'All Endpoints' },
  { id: 'mcp_tools', label: 'MCP JSON-RPC' },
  { id: 'agent_board', label: 'Agent Board' },
  { id: 'workflows', label: 'Workflows & Queue' },
  { id: 'discord_bots', label: 'Discord Bots' },
  { id: 'webhooks', label: 'Webhooks' },
  { id: 'oauth_vault', label: 'OAuth, Vault & Audit' },
];

const SANDBOX_MCP_PRESETS: Array<{ label: string; method: 'POST' | 'GET'; path: string; body: Record<string, unknown> }> = [
  {
    label: 'MCP: create_handoff_thread',
    method: 'POST',
    path: '/api/mcp',
    body: {
      jsonrpc: '2.0',
      id: 41,
      method: 'tools/call',
      params: {
        name: 'create_handoff_thread',
        arguments: {
          title: 'AWAITING CLAUDE: Validate sandbox handoff workflow',
          toAgent: 'Claude',
          priority: 'high',
          summary: 'Testing mutating MCP call safely inside isolated mock DB.',
        },
      },
    },
  },
  {
    label: 'MCP: create_page',
    method: 'POST',
    path: '/api/mcp',
    body: {
      jsonrpc: '2.0',
      id: 42,
      method: 'tools/call',
      params: {
        name: 'create_page',
        arguments: {
          title: 'Sandbox Spec Draft',
          icon: '🧪',
          markdown: '# Sandbox Page\n\nZero production workspace rows modified.',
        },
      },
    },
  },
  {
    label: 'MCP: run_board_clerk',
    method: 'POST',
    path: '/api/mcp',
    body: {
      jsonrpc: '2.0',
      id: 43,
      method: 'tools/call',
      params: {
        name: 'run_board_clerk',
        arguments: { mode: 'dry_run' },
      },
    },
  },
  {
    label: 'REST: POST agent thread',
    method: 'POST',
    path: '/api/v1/agent-board/threads',
    body: {
      title: 'AWAITING CODEX: Mock REST handoff test',
      kind: 'handoff',
      priority: 'medium',
      toAgent: 'Codex',
      summary: 'Created via Sandbox Mode REST simulator.',
    },
  },
];

export function ApiRegistryView({ onOpenOAuthSettings, onOpenAuditTrail }: ApiRegistryViewProps) {
  const [manifest, setManifest] = useState<UnifiedApiRegistryManifest | null>(null);
  const [llmsTxt, setLlmsTxt] = useState('');
  const [loading, setLoading] = useState(true);
  const [category, setCategory] = useState<ApiRegistryCategory | 'all'>('all');
  const [search, setSearch] = useState('');
  const [viewMode, setViewMode] = useState<'catalog' | 'llmstxt'>('catalog');
  const [copiedId, setCopiedId] = useState<string | null>(null);

  // Sandbox Mode state
  const [sandboxMode, setSandboxMode] = useState(false);
  const [sandboxState, setSandboxState] = useState<SandboxStateSummary | null>(null);
  const [resettingSandbox, setResettingSandbox] = useState(false);
  const [sandboxActor, setSandboxActor] = useState('Codex Sandbox');
  const [customMethod, setCustomMethod] = useState<'GET' | 'POST' | 'PATCH' | 'DELETE'>('POST');
  const [customPath, setCustomPath] = useState('/api/mcp');
  const [customPayloadText, setCustomPayloadText] = useState(
    JSON.stringify(SANDBOX_MCP_PRESETS[0].body, null, 2)
  );
  const [customRunning, setCustomRunning] = useState(false);
  const [customResult, setCustomResult] = useState<SandboxExecutionResult | null>(null);
  const [customError, setCustomError] = useState<string | null>(null);

  const [tryResults, setTryResults] = useState<
    Record<
      string,
      {
        status: number;
        body: string;
        loading?: boolean;
        sandbox?: boolean;
        mutationSummary?: string;
      }
    >
  >({});

  const fetchSandboxState = async () => {
    try {
      const res = await fetch('/api/sandbox/state');
      if (res.ok) {
        const data = await res.json();
        setSandboxState(data.sandbox ?? null);
      }
    } catch {
      // Ignore network hiccup
    }
  };

  useEffect(() => {
    let active = true;
    setLoading(true);
    Promise.all([
      fetch('/api/registry').then((r) => (r.ok ? r.json() : null)),
      fetch('/api/registry/llms.txt').then((r) => (r.ok ? r.text() : '')),
      fetch('/api/sandbox/state').then((r) => (r.ok ? r.json() : null)),
    ])
      .then(([reg, txt, sbx]) => {
        if (!active) return;
        setManifest(reg);
        setLlmsTxt(txt);
        if (sbx?.sandbox) setSandboxState(sbx.sandbox);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  const filteredEndpoints = useMemo(() => {
    if (!manifest) return [];
    const q = search.trim().toLowerCase();
    return manifest.endpoints.filter((ep) => {
      if (category !== 'all' && ep.category !== category) return false;
      if (!q) return true;
      return (
        ep.title.toLowerCase().includes(q) ||
        ep.path.toLowerCase().includes(q) ||
        ep.summary.toLowerCase().includes(q) ||
        ep.protocol.toLowerCase().includes(q)
      );
    });
  }, [manifest, category, search]);

  const copyText = (id: string, text: string) => {
    navigator.clipboard.writeText(text).catch(() => undefined);
    setCopiedId(id);
    setTimeout(() => setCopiedId((prev) => (prev === id ? null : prev)), 1800);
  };

  const handleToggleSandbox = () => {
    setSandboxMode((prev) => {
      const next = !prev;
      if (next) void fetchSandboxState();
      return next;
    });
  };

  const handleResetSandbox = async () => {
    setResettingSandbox(true);
    try {
      const res = await fetch('/api/sandbox/reset', { method: 'POST' });
      if (res.ok) {
        const data = await res.json();
        setSandboxState(data.sandbox ?? null);
        setCustomResult(null);
      }
    } finally {
      setResettingSandbox(false);
    }
  };

  const handleRunCustomSandbox = async () => {
    setCustomRunning(true);
    setCustomError(null);
    try {
      let parsedBody: unknown = undefined;
      if (customMethod !== 'GET' && customPayloadText.trim()) {
        try {
          parsedBody = JSON.parse(customPayloadText);
        } catch {
          setCustomError('Request payload must be valid JSON.');
          setCustomRunning(false);
          return;
        }
      }
      const res = await fetch('/api/sandbox/execute', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          method: customMethod,
          path: customPath.trim() || '/api/mcp',
          actor: sandboxActor.trim() || 'Workspace Sandbox Tester',
          body: parsedBody,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setCustomError(data.error || 'Sandbox execution failed.');
        return;
      }
      setCustomResult(data as SandboxExecutionResult);
      if (data.sandboxState) setSandboxState(data.sandboxState);
    } catch (err) {
      setCustomError(err instanceof Error ? err.message : 'Sandbox request failed');
    } finally {
      setCustomRunning(false);
    }
  };

  const handleTryEndpoint = async (ep: ApiRegistryEntry) => {
    setTryResults((prev) => ({
      ...prev,
      [ep.id]: { status: 0, body: 'Running…', loading: true, sandbox: sandboxMode },
    }));

    // In Sandbox Mode, ALL endpoints (including POST/PATCH/DELETE & MCP mutations) execute safely against the mock DB
    if (sandboxMode) {
      try {
        const payload = ep.sampleMcpJsonRpc ?? ep.sampleRequest ?? {};
        const res = await fetch('/api/sandbox/execute', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            method: ep.method,
            path: ep.path,
            actor: sandboxActor.trim() || 'Workspace Sandbox Tester',
            body: ep.method === 'GET' ? undefined : payload,
          }),
        });
        const data = (await res.json()) as SandboxExecutionResult;
        if (data.sandboxState) setSandboxState(data.sandboxState);
        setTryResults((prev) => ({
          ...prev,
          [ep.id]: {
            status: data.statusCode ?? res.status,
            body: JSON.stringify(data.responsePayload ?? data, null, 2).slice(0, 2600),
            loading: false,
            sandbox: true,
            mutationSummary: data.mutationSummary,
          },
        }));
      } catch (err) {
        setTryResults((prev) => ({
          ...prev,
          [ep.id]: {
            status: 0,
            body: err instanceof Error ? err.message : 'Sandbox execution failed',
            loading: false,
            sandbox: true,
          },
        }));
      }
      return;
    }

    // Production Mode: only safe GET endpoints can be invoked directly without explicit agent token
    if (ep.method !== 'GET') return;
    try {
      const res = await fetch(ep.path);
      const text = await res.text();
      let formatted = text;
      try {
        formatted = JSON.stringify(JSON.parse(text), null, 2);
      } catch {
        // Keep plain text (e.g. llms.txt)
      }
      setTryResults((prev) => ({
        ...prev,
        [ep.id]: { status: res.status, body: formatted.slice(0, 2200), loading: false, sandbox: false },
      }));
    } catch (err) {
      setTryResults((prev) => ({
        ...prev,
        [ep.id]: {
          status: 0,
          body: err instanceof Error ? err.message : 'Request failed',
          loading: false,
          sandbox: false,
        },
      }));
    }
  };

  return (
    <div className="h-full overflow-y-auto bg-[var(--bg-primary)]" data-testid="api-registry-view">
      <div className="mx-auto max-w-6xl px-6 py-8">
        {/* Header */}
        <div className="flex flex-wrap items-start justify-between gap-4 border-b border-black/[0.09] dark:border-white/[0.1] pb-6">
          <div>
            <div className="flex items-center gap-2 text-xs font-medium uppercase tracking-wider text-[var(--text-muted)]">
              <Code2 className="h-3.5 w-3.5" />
              <span>Machine-Readable Agent Discovery &amp; Sandbox</span>
            </div>
            <h1 className="mt-1.5 text-2xl font-bold tracking-tight text-[var(--text-primary)]">
              Unified API &amp; MCP Registry
            </h1>
            <p className="mt-1 max-w-2xl text-sm text-[var(--text-secondary)]">
              Inspect every MCP JSON-RPC tool and REST route, or toggle <strong>Sandbox Mode</strong> to test mutating agent calls safely against an isolated mock database before connecting production agents.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {/* Sandbox Mode Toggle */}
            <button
              type="button"
              onClick={handleToggleSandbox}
              role="switch"
              aria-checked={sandboxMode}
              data-testid="api-sandbox-toggle"
              className={`inline-flex items-center gap-2 rounded-lg border px-3 py-2 text-xs font-semibold transition-colors ${
                sandboxMode
                  ? 'border-amber-500/60 bg-amber-50 text-amber-900 dark:border-amber-400/50 dark:bg-amber-950/40 dark:text-amber-200'
                  : 'border-black/[0.09] dark:border-white/[0.1] bg-[var(--bg-secondary)] text-[var(--text-primary)] hover:bg-[var(--bg-hover)]'
              }`}
            >
              <FlaskConical
                className={`h-3.5 w-3.5 ${
                  sandboxMode ? 'text-amber-600 dark:text-amber-400' : 'text-[var(--text-muted)]'
                }`}
              />
              <span>Sandbox Mode: {sandboxMode ? 'ON (Mock DB)' : 'OFF (Production)'}</span>
            </button>

            <button
              type="button"
              onClick={onOpenOAuthSettings}
              className="inline-flex items-center gap-1.5 rounded-lg border border-black/[0.09] dark:border-white/[0.1] bg-[var(--bg-secondary)] px-3 py-2 text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
            >
              <KeyRound className="h-3.5 w-3.5" />
              OAuth &amp; Antigravity
            </button>

            {onOpenAuditTrail && (
              <button
                type="button"
                onClick={onOpenAuditTrail}
                data-testid="api-open-audit-trail"
                className="inline-flex items-center gap-1.5 rounded-lg bg-[#2383E2] px-3 py-2 text-xs font-medium text-white hover:bg-[#1a6ec4]"
              >
                <Shield className="h-3.5 w-3.5" />
                Agent Audit Trail
              </button>
            )}
          </div>
        </div>

        {/* Sandbox Active Banner & Interactive Playground */}
        {sandboxMode && (
          <div
            className="mt-5 space-y-4 rounded-xl border border-amber-500/40 bg-amber-50/60 p-4 dark:border-amber-400/30 dark:bg-amber-950/20"
            data-testid="api-sandbox-banner"
          >
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="space-y-0.5">
                <div className="flex items-center gap-2 text-xs font-semibold text-amber-900 dark:text-amber-200">
                  <ShieldCheck className="h-4 w-4 text-amber-600 dark:text-amber-400" />
                  <span>
                    Sandbox Mode Active — Isolated Mock Database (0 production workspace rows touched)
                  </span>
                </div>
                <p className="text-[11px] text-amber-800/90 dark:text-amber-300/80">
                  All endpoints below (including mutating <code className="font-mono">POST</code>,{' '}
                  <code className="font-mono">PATCH</code>, <code className="font-mono">DELETE</code>, and MCP{' '}
                  <code className="font-mono">tools/call</code>) execute against an ephemeral in-memory clone and record forensic entries in the Agent Audit Trail tagged{' '}
                  <code className="font-mono">SANDBOX</code>. External agents can also pass header{' '}
                  <code className="font-mono">X-Folio-Sandbox: true</code> to <code className="font-mono">POST /api/mcp</code>.
                </p>
              </div>

              <div className="flex items-center gap-2">
                {sandboxState && (
                  <div
                    className="flex items-center gap-3 rounded-md border border-amber-500/30 bg-white/80 px-3 py-1.5 font-mono text-[11px] tabular-nums text-amber-950 dark:bg-black/30 dark:text-amber-100"
                    data-testid="api-sandbox-counters"
                  >
                    <span>Pages: {sandboxState.counts.pages}</span>
                    <span>Threads: {sandboxState.counts.threads}</span>
                    <span>+{sandboxState.mutations.created} created</span>
                    <span>~{sandboxState.mutations.updated} updated</span>
                  </div>
                )}
                <button
                  type="button"
                  onClick={() => void handleResetSandbox()}
                  disabled={resettingSandbox}
                  data-testid="api-sandbox-reset"
                  className="inline-flex items-center gap-1.5 rounded-md border border-amber-600/40 bg-white px-2.5 py-1.5 text-xs font-medium text-amber-900 hover:bg-amber-100 dark:bg-black/40 dark:text-amber-200 dark:hover:bg-amber-950/60"
                >
                  <RotateCcw className={`h-3.5 w-3.5 ${resettingSandbox ? 'animate-spin' : ''}`} />
                  Reset Mock DB
                </button>
              </div>
            </div>

            {/* Interactive MCP & REST Mutation Tester */}
            <div className="rounded-lg border border-amber-500/25 bg-[var(--bg-primary)] p-3.5">
              <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2">
                <div className="text-xs font-semibold text-[var(--text-primary)]">
                  Sandbox MCP / REST Mutation Simulator
                </div>
                <div className="flex flex-wrap items-center gap-1.5">
                  {SANDBOX_MCP_PRESETS.map((preset) => (
                    <button
                      key={preset.label}
                      type="button"
                      onClick={() => {
                        setCustomMethod(preset.method);
                        setCustomPath(preset.path);
                        setCustomPayloadText(JSON.stringify(preset.body, null, 2));
                        setCustomError(null);
                      }}
                      className="rounded border border-black/[0.09] dark:border-white/[0.1] bg-[var(--bg-secondary)] px-2 py-1 text-[11px] font-medium text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
                    >
                      {preset.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="grid grid-cols-1 gap-3 lg:grid-cols-12">
                <div className="space-y-2 lg:col-span-6">
                  <div className="flex items-center gap-2">
                    <select
                      value={customMethod}
                      onChange={(e) =>
                        setCustomMethod(e.target.value as 'GET' | 'POST' | 'PATCH' | 'DELETE')
                      }
                      className="rounded-md border border-black/[0.09] dark:border-white/[0.1] bg-[var(--bg-secondary)] px-2 py-1.5 font-mono text-xs font-semibold text-[var(--text-primary)]"
                    >
                      <option value="POST">POST</option>
                      <option value="GET">GET</option>
                      <option value="PATCH">PATCH</option>
                      <option value="DELETE">DELETE</option>
                    </select>
                    <input
                      type="text"
                      value={customPath}
                      onChange={(e) => setCustomPath(e.target.value)}
                      className="flex-1 rounded-md border border-black/[0.09] dark:border-white/[0.1] bg-[var(--bg-secondary)] px-2.5 py-1.5 font-mono text-xs text-[var(--text-primary)] focus:border-[#2383E2] focus:outline-none"
                      placeholder="/api/mcp"
                    />
                    <input
                      type="text"
                      value={sandboxActor}
                      onChange={(e) => setSandboxActor(e.target.value)}
                      className="w-36 rounded-md border border-black/[0.09] dark:border-white/[0.1] bg-[var(--bg-secondary)] px-2.5 py-1.5 text-xs text-[var(--text-primary)] focus:border-[#2383E2] focus:outline-none"
                      placeholder="Agent actor"
                      title="Actor name recorded in Agent Audit Trail"
                    />
                  </div>
                  <textarea
                    value={customPayloadText}
                    onChange={(e) => setCustomPayloadText(e.target.value)}
                    rows={7}
                    data-testid="sandbox-custom-payload"
                    className="w-full rounded-md border border-black/[0.09] dark:border-white/[0.1] bg-[var(--bg-secondary)] p-2.5 font-mono text-[11px] leading-relaxed text-[var(--text-primary)] focus:border-[#2383E2] focus:outline-none"
                  />
                  <div className="flex items-center justify-between gap-2">
                    {customError ? (
                      <span className="text-xs text-rose-600 dark:text-rose-400">{customError}</span>
                    ) : (
                      <span className="text-[11px] text-[var(--text-muted)]">
                        Logged to Agent Audit Trail with full raw input/output payloads.
                      </span>
                    )}
                    <button
                      type="button"
                      onClick={() => void handleRunCustomSandbox()}
                      disabled={customRunning}
                      data-testid="sandbox-run-custom-btn"
                      className="inline-flex items-center gap-1.5 rounded-md bg-amber-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-amber-700 disabled:opacity-60"
                    >
                      {customRunning ? (
                        <RefreshCw className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <Play className="h-3.5 w-3.5" />
                      )}
                      Execute in Sandbox
                    </button>
                  </div>
                </div>

                <div className="flex flex-col lg:col-span-6">
                  <div className="mb-1.5 flex items-center justify-between text-[11px]">
                    <span className="font-semibold uppercase tracking-wide text-[var(--text-muted)]">
                      Simulated Sandbox Response
                    </span>
                    {customResult && (
                      <span className="font-mono font-semibold text-emerald-700 dark:text-emerald-400">
                        HTTP {customResult.statusCode} · {customResult.durationMs}ms · 0 prod rows touched
                      </span>
                    )}
                  </div>
                  {customResult ? (
                    <div
                      className="flex flex-1 flex-col space-y-2"
                      data-testid="sandbox-custom-response"
                    >
                      <div className="rounded-md border border-emerald-500/30 bg-emerald-50/70 px-2.5 py-1.5 text-[11px] font-medium text-emerald-900 dark:bg-emerald-950/30 dark:text-emerald-200">
                        {customResult.mutationSummary}
                      </div>
                      <pre className="max-h-48 flex-1 overflow-auto rounded-md border border-black/[0.09] dark:border-white/[0.1] bg-[var(--bg-secondary)] p-2.5 font-mono text-[11px] leading-relaxed text-[var(--text-primary)]">
                        {JSON.stringify(customResult.responsePayload, null, 2)}
                      </pre>
                    </div>
                  ) : (
                    <div className="flex flex-1 items-center justify-center rounded-md border border-dashed border-black/[0.09] dark:border-white/[0.1] bg-[var(--bg-secondary)] p-6 text-center text-xs text-[var(--text-muted)]">
                      Select an MCP/REST preset or edit the JSON payload, then click{' '}
                      <strong className="mx-1 text-[var(--text-primary)]">Execute in Sandbox</strong> to test safely.
                    </div>
                  )}
                </div>
              </div>
            </div>
          </div>
        )}

        {/* Quick Discovery URLs */}
        {manifest && (
          <div className="mt-5 grid grid-cols-1 gap-3 md:grid-cols-3">
            {[
              { id: 'mcp', label: 'MCP JSON-RPC Endpoint', value: manifest.mcpEndpoint },
              { id: 'oauth', label: 'OAuth 2.0 PKCE Discovery', value: manifest.oauthDiscoveryUrl },
              { id: 'llms', label: 'Agent Handbook (llms.txt)', value: manifest.llmsTxtUrl },
            ].map((item) => (
              <div
                key={item.id}
                className="flex items-center justify-between gap-2 rounded-lg border border-black/[0.09] dark:border-white/[0.1] bg-[var(--bg-secondary)] px-3.5 py-2.5"
              >
                <div className="min-w-0">
                  <div className="text-[11px] font-medium text-[var(--text-muted)]">
                    {item.label}
                  </div>
                  <div className="truncate font-mono text-xs text-[var(--text-primary)]">
                    {item.value}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => copyText(`url-${item.id}`, item.value)}
                  className="shrink-0 rounded-md border border-black/[0.09] dark:border-white/[0.1] bg-[var(--bg-primary)] p-1.5 text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                  title="Copy URL"
                >
                  {copiedId === `url-${item.id}` ? (
                    <Check className="h-3.5 w-3.5 text-emerald-600" />
                  ) : (
                    <Copy className="h-3.5 w-3.5" />
                  )}
                </button>
              </div>
            ))}
          </div>
        )}

        {/* Mode Switch & Filters */}
        <div className="mt-5 flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-1 rounded-lg border border-black/[0.09] dark:border-white/[0.1] bg-[var(--bg-secondary)] p-1">
            <button
              type="button"
              onClick={() => setViewMode('catalog')}
              className={`rounded-md px-3 py-1 text-xs font-medium ${
                viewMode === 'catalog'
                  ? 'bg-[var(--bg-primary)] text-[var(--text-primary)] shadow-xs'
                  : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
              }`}
            >
              Interactive Endpoint Catalog
            </button>
            <button
              type="button"
              onClick={() => setViewMode('llmstxt')}
              className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1 text-xs font-medium ${
                viewMode === 'llmstxt'
                  ? 'bg-[var(--bg-primary)] text-[var(--text-primary)] shadow-xs'
                  : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
              }`}
            >
              <FileCode2 className="h-3.5 w-3.5" />
              Raw llms.txt
            </button>
          </div>

          {viewMode === 'catalog' && (
            <div className="relative min-w-[240px] flex-1 max-w-sm">
              <Search className="pointer-events-none absolute left-2.5 top-2.5 h-3.5 w-3.5 text-[var(--text-muted)]" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Filter endpoints, tools, paths…"
                className="w-full rounded-lg border border-black/[0.09] dark:border-white/[0.1] bg-[var(--bg-secondary)] py-1.5 pl-8 pr-3 text-xs text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[#2383E2] focus:outline-none"
              />
            </div>
          )}
        </div>

        {loading ? (
          <div className="mt-10 text-center text-sm text-[var(--text-muted)]">
            Loading Unified API &amp; MCP Registry…
          </div>
        ) : viewMode === 'llmstxt' ? (
          <div className="mt-5 rounded-xl border border-black/[0.09] dark:border-white/[0.1] bg-[var(--bg-secondary)] p-4">
            <div className="mb-3 flex items-center justify-between">
              <div className="flex items-center gap-2 text-xs font-medium text-[var(--text-secondary)]">
                <Terminal className="h-3.5 w-3.5" />
                <span>GET /api/registry/llms.txt</span>
              </div>
              <button
                type="button"
                onClick={() => copyText('llmstxt', llmsTxt)}
                className="inline-flex items-center gap-1.5 rounded-md border border-black/[0.09] dark:border-white/[0.1] bg-[var(--bg-primary)] px-2.5 py-1 text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
              >
                {copiedId === 'llmstxt' ? (
                  <Check className="h-3.5 w-3.5 text-emerald-600" />
                ) : (
                  <Copy className="h-3.5 w-3.5" />
                )}
                {copiedId === 'llmstxt' ? 'Copied' : 'Copy llms.txt'}
              </button>
            </div>
            <pre className="max-h-[540px] overflow-auto rounded-lg bg-[var(--bg-primary)] p-4 font-mono text-xs leading-relaxed text-[var(--text-primary)]">
              {llmsTxt}
            </pre>
          </div>
        ) : (
          <>
            {/* Category Tabs */}
            <div className="mt-4 flex flex-wrap gap-1 border-b border-black/[0.09] dark:border-white/[0.1] pb-3">
              {CATEGORY_META.map((cat) => (
                <button
                  key={cat.id}
                  type="button"
                  onClick={() => setCategory(cat.id)}
                  className={`rounded-md px-2.5 py-1 text-xs font-medium transition-colors ${
                    category === cat.id
                      ? 'bg-[var(--text-primary)] text-[var(--bg-primary)]'
                      : 'text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]'
                  }`}
                >
                  {cat.label}
                </button>
              ))}
            </div>

            {/* Endpoints List */}
            <div className="mt-4 space-y-3">
              {filteredEndpoints.map((ep) => {
                const liveRes = tryResults[ep.id];
                const canTry = sandboxMode || (ep.safeToTry && ep.method === 'GET');
                return (
                  <div
                    key={ep.id}
                    className="rounded-xl border border-black/[0.09] dark:border-white/[0.1] bg-[var(--bg-secondary)] p-4"
                  >
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-mono text-xs font-bold text-[#2383E2]">
                            {ep.method}
                          </span>
                          <code className="font-mono text-xs font-semibold text-[var(--text-primary)]">
                            {ep.path}
                          </code>
                          <span className="text-[11px] font-medium uppercase tracking-wide text-[var(--text-muted)]">
                            · {ep.protocol}
                          </span>
                        </div>
                        <h3 className="mt-1 text-sm font-semibold text-[var(--text-primary)]">
                          {ep.title}
                        </h3>
                        <p className="mt-0.5 text-xs leading-relaxed text-[var(--text-secondary)]">
                          {ep.summary}
                        </p>
                        <div className="mt-1.5 text-[11px] text-[var(--text-muted)]">
                          Auth: <span className="text-[var(--text-secondary)]">{ep.authScope}</span>
                        </div>
                      </div>

                      <div className="flex shrink-0 items-center gap-1.5">
                        {canTry && (
                          <button
                            type="button"
                            onClick={() => void handleTryEndpoint(ep)}
                            data-testid={sandboxMode ? `sandbox-try-${ep.id}` : `live-try-${ep.id}`}
                            className={`inline-flex items-center gap-1 rounded-md border px-2.5 py-1 text-xs font-medium ${
                              sandboxMode
                                ? 'border-amber-500/50 bg-amber-50 text-amber-900 hover:bg-amber-100 dark:bg-amber-950/40 dark:text-amber-200 dark:hover:bg-amber-950/70'
                                : 'border-black/[0.09] dark:border-white/[0.1] bg-[var(--bg-primary)] text-[var(--text-primary)] hover:bg-[var(--bg-hover)]'
                            }`}
                          >
                            {sandboxMode ? (
                              <FlaskConical className="h-3 w-3 text-amber-600 dark:text-amber-400" />
                            ) : (
                              <Play className="h-3 w-3 text-emerald-600" />
                            )}
                            {sandboxMode ? 'Test in Sandbox' : 'Try Live'}
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => copyText(`curl-${ep.id}`, ep.sampleCurl)}
                          className="inline-flex items-center gap-1 rounded-md border border-black/[0.09] dark:border-white/[0.1] bg-[var(--bg-primary)] px-2.5 py-1 text-xs font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                        >
                          {copiedId === `curl-${ep.id}` ? (
                            <Check className="h-3 w-3 text-emerald-600" />
                          ) : (
                            <Copy className="h-3 w-3" />
                          )}
                          Copy cURL
                        </button>
                        {ep.sampleMcpJsonRpc && (
                          <button
                            type="button"
                            onClick={() =>
                              copyText(
                                `rpc-${ep.id}`,
                                JSON.stringify(ep.sampleMcpJsonRpc, null, 2)
                              )
                            }
                            className="inline-flex items-center gap-1 rounded-md border border-black/[0.09] dark:border-white/[0.1] bg-[var(--bg-primary)] px-2.5 py-1 text-xs font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                          >
                            {copiedId === `rpc-${ep.id}` ? (
                              <Check className="h-3 w-3 text-emerald-600" />
                            ) : (
                              <Copy className="h-3 w-3" />
                            )}
                            JSON-RPC
                          </button>
                        )}
                      </div>
                    </div>

                    <pre className="mt-3 overflow-x-auto rounded-lg bg-[var(--bg-primary)] p-3 font-mono text-[11px] leading-relaxed text-[var(--text-secondary)]">
                      {ep.sampleCurl}
                    </pre>

                    {liveRes && (
                      <div className="mt-2.5 rounded-lg border border-black/[0.09] dark:border-white/[0.1] bg-[var(--bg-primary)] p-3">
                        <div className="mb-1 flex flex-wrap items-center justify-between gap-2 text-[11px] font-medium">
                          <span className="text-[var(--text-muted)]">
                            {liveRes.sandbox
                              ? 'Sandbox Mock DB Response (0 prod rows touched)'
                              : 'Live Production Response'}
                          </span>
                          <span
                            className={`font-mono ${
                              liveRes.status >= 200 && liveRes.status < 300
                                ? 'text-emerald-600'
                                : 'text-amber-600'
                            }`}
                          >
                            {liveRes.loading ? 'Running…' : `HTTP ${liveRes.status}`}
                          </span>
                        </div>
                        {liveRes.mutationSummary && (
                          <div className="mb-1.5 text-[11px] font-medium text-amber-800 dark:text-amber-300">
                            {liveRes.mutationSummary}
                          </div>
                        )}
                        <pre className="max-h-52 overflow-auto font-mono text-[11px] leading-relaxed text-[var(--text-primary)]">
                          {liveRes.body}
                        </pre>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>

            {/* Template Variables Reference */}
            {manifest && (
              <div className="mt-8 rounded-xl border border-black/[0.09] dark:border-white/[0.1] bg-[var(--bg-secondary)] p-5">
                <h2 className="text-sm font-semibold text-[var(--text-primary)]">
                  Automation &amp; Discord Bot Template Variables
                </h2>
                <p className="mt-0.5 text-xs text-[var(--text-secondary)]">
                  Use single-brace (<code className="font-mono">{'{page.title}'}</code>) or double-brace (
                  <code className="font-mono">{'{{page.title}}'}</code>) tokens inside Visual Workflow Builder notifications, Webhook payloads, and Discord Bot slash command responses.
                </p>
                <div className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
                  {manifest.templateVariables.map((tv) => (
                    <div
                      key={tv.token}
                      className="rounded-lg border border-black/[0.09] dark:border-white/[0.1] bg-[var(--bg-primary)] px-3 py-2"
                    >
                      <code className="font-mono text-xs font-semibold text-[#2383E2]">
                        {tv.token}
                      </code>
                      <div className="mt-0.5 text-[11px] text-[var(--text-secondary)]">
                        {tv.description}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
}
