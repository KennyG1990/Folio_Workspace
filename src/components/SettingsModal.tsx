import React, { useCallback, useEffect, useState } from 'react';
import {
  Check,
  Copy,
  Database,
  KeyRound,
  Lock,
  Play,
  Plus,
  RefreshCw,
  Route,
  Shield,
  Sparkles,
  Terminal,
  Trash2,
  Wifi,
  WifiOff,
  X,
} from 'lucide-react';
import type {
  AiProviderId,
  AiProviderStatus,
  AiRouteRuleRecord,
  ApiAuditEntry,
  CustomRouteRecord,
  NotionPage,
  OAuthClientRecord,
  OAuthProviderType,
  SyncStatus,
} from '../types/notion';
import type { VaultClientState } from '../hooks/useWorkspaceEngine';

interface SettingsModalProps {
  isOpen: boolean;
  initialTab: 'mcp' | 'routes' | 'ai' | 'vault';
  pages: Record<string, NotionPage>;
  deviceId: string;
  syncStatus: SyncStatus;
  pendingCount: number;
  lastSyncMs: number | null;
  isOfflineSimulated: boolean;
  vaultState: VaultClientState;
  onClose: () => void;
  onForceSync: () => Promise<void>;
  onToggleOffline: () => void;
  onSetPassphrase: (passphrase: string) => Promise<{ ok: boolean; error?: string }>;
  onLockVault: () => Promise<void>;
  onImportRecoveryKey: (key: string) => Promise<{ ok: boolean; error?: string }>;
}

interface EncryptedRecordPreview {
  entityId: string;
  hlc: string;
  deviceId: string;
  keyVersion: number;
  ivPreview: string;
  ciphertextPreview: string;
  ciphertextBytes: number;
}

const PROVIDER_PRESETS: Array<{
  type: OAuthProviderType;
  label: string;
  defaultName: string;
  description: string;
}> = [
  {
    type: 'claude',
    label: 'Claude MCP',
    defaultName: 'Claude Desktop MCP',
    description: 'Streamable HTTP JSON-RPC 2.0 MCP endpoint with OAuth 2.0 Bearer auth.',
  },
  {
    type: 'codex',
    label: 'OpenAI Codex',
    defaultName: 'Codex CLI Agent',
    description: 'MCP tools + Markdown read/write scopes for autonomous coding sessions.',
  },
  {
    type: 'chatgpt',
    label: 'ChatGPT Actions',
    defaultName: 'ChatGPT Custom Action',
    description: 'OpenAPI 3.1 schema at /api/v1/openapi.json with OAuth 2.0 PKCE.',
  },
  {
    type: 'custom',
    label: 'Custom OAuth',
    defaultName: 'Custom Automation Client',
    description: 'Scoped OAuth 2.0 client_credentials or PKCE token for your own services.',
  },
];

export function SettingsModal({
  isOpen,
  initialTab,
  pages,
  deviceId,
  syncStatus,
  pendingCount,
  lastSyncMs,
  isOfflineSimulated,
  vaultState,
  onClose,
  onForceSync,
  onToggleOffline,
  onSetPassphrase,
  onLockVault,
  onImportRecoveryKey,
}: SettingsModalProps) {
  const [tab, setTab] = useState<'mcp' | 'routes' | 'ai' | 'vault'>(initialTab);
  const contentScrollRef = React.useRef<HTMLDivElement | null>(null);
  const [clients, setClients] = useState<OAuthClientRecord[]>([]);
  const [routes, setRoutes] = useState<CustomRouteRecord[]>([]);
  const [auditLogs, setAuditLogs] = useState<ApiAuditEntry[]>([]);
  const [sqliteRows, setSqliteRows] = useState<EncryptedRecordPreview[]>([]);
  const [aiProviders, setAiProviders] = useState<AiProviderStatus[]>([]);
  const [aiRoutes, setAiRoutes] = useState<AiRouteRuleRecord[]>([]);
  const [aiSaveNotice, setAiSaveNotice] = useState<string>('');

  // New OAuth Client form
  const [providerType, setProviderType] = useState<OAuthProviderType>('claude');
  const [clientName, setClientName] = useState('Claude Desktop MCP');
  const [selectedScopes, setSelectedScopes] = useState<string[]>([
    'pages:read',
    'pages:write',
    'databases:read',
    'mcp:execute',
  ]);
  const [issuedCreds, setIssuedCreds] = useState<{
    clientId: string;
    clientSecret: string;
    accessToken: string | null;
    providerType: OAuthProviderType;
  } | null>(null);
  const [activeTestToken, setActiveTestToken] = useState('');
  const [mcpTestMethod, setMcpTestMethod] = useState<
    'tools/list' | 'search_pages' | 'query_database' | 'list_handoff_threads' | 'unauthorized'
  >('tools/list');
  const [mcpTestOutput, setMcpTestOutput] = useState<string>('');
  const [mcpTestStatus, setMcpTestStatus] = useState<number | null>(null);

  // Custom route form
  const [routeName, setRouteName] = useState('');
  const [routeSlug, setRouteSlug] = useState('');
  const [routeAction, setRouteAction] = useState<CustomRouteRecord['actionType']>('query_pages');
  const [routeTargetPage, setRouteTargetPage] = useState('page_welcome');
  const [routeRequireAuth, setRouteRequireAuth] = useState(true);
  const [routeTestOutput, setRouteTestOutput] = useState('');
  const [routeError, setRouteError] = useState('');

  // Vault forms
  const [showRecoveryKey, setShowRecoveryKey] = useState(false);
  const [newPassphrase, setNewPassphrase] = useState('');
  const [passphraseFeedback, setPassphraseFeedback] = useState('');
  const [importKeyInput, setImportKeyInput] = useState('');
  const [importFeedback, setImportFeedback] = useState('');
  const [copiedId, setCopiedId] = useState<string | null>(null);

  useEffect(() => {
    setTab(initialTab);
  }, [initialTab, isOpen]);

  useEffect(() => {
    contentScrollRef.current?.scrollTo({ top: 0 });
  }, [tab, isOpen]);

  const loadBackendData = useCallback(async () => {
    try {
      const [cRes, rRes, aRes, sRes, aiRes] = await Promise.all([
        fetch('/api/oauth/clients'),
        fetch('/api/custom-routes'),
        fetch('/api/audit-logs'),
        fetch('/api/sync/inspect'),
        fetch('/api/ai/providers'),
      ]);
      if (cRes.ok) setClients((await cRes.json()).clients ?? []);
      if (rRes.ok) setRoutes((await rRes.json()).routes ?? []);
      if (aRes.ok) setAuditLogs((await aRes.json()).logs ?? []);
      if (sRes.ok) setSqliteRows((await sRes.json()).records ?? []);
      if (aiRes.ok) {
        const aiData = await aiRes.json();
        setAiProviders(aiData.providers ?? []);
        setAiRoutes(aiData.routes ?? []);
      }
    } catch {
      // Offline mode
    }
  }, []);

  const handleSaveAiRouteRule = async (rule: AiRouteRuleRecord) => {
    setAiSaveNotice('');
    const res = await fetch('/api/ai/routes', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        taskType: rule.taskType,
        provider: rule.provider,
        model: rule.model,
        customBaseUrl: rule.customBaseUrl || null,
        anonymizeByDefault: rule.anonymizeByDefault,
      }),
    });
    const data = await res.json();
    if (!res.ok) {
      setAiSaveNotice(data.error || 'Could not save AI route.');
      return;
    }
    setAiSaveNotice(`Saved routing rule for "${rule.taskType}" in SQLite.`);
    await loadBackendData();
  };

  useEffect(() => {
    if (isOpen) {
      void loadBackendData();
    }
  }, [isOpen, loadBackendData]);

  if (!isOpen) return null;

  const origin = typeof window !== 'undefined' ? window.location.origin : 'http://localhost:3000';

  const copyText = (id: string, text: string) => {
    navigator.clipboard?.writeText(text);
    setCopiedId(id);
    setTimeout(() => setCopiedId(null), 1500);
  };

  const handleCreateOAuthClient = async (e: React.FormEvent) => {
    e.preventDefault();
    const res = await fetch('/api/oauth/clients', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: clientName.trim() || `${providerType.toUpperCase()} Client`,
        providerType,
        scopes: selectedScopes.length > 0 ? selectedScopes : ['pages:read', 'mcp:execute'],
        redirectUris: [`${origin}/oauth/callback`],
        issueImmediateToken: true,
      }),
    });
    if (res.ok) {
      const data = await res.json();
      setIssuedCreds({
        ...data.credentials,
        providerType,
      });
      if (data.credentials?.accessToken) {
        setActiveTestToken(data.credentials.accessToken);
      }
      await loadBackendData();
    }
  };

  const handleRunMcpTest = async () => {
    setMcpTestOutput('Running live request against Express + Prisma SQLite...');
    setMcpTestStatus(null);

    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (mcpTestMethod !== 'unauthorized' && activeTestToken.trim()) {
      headers.Authorization = `Bearer ${activeTestToken.trim()}`;
    }

    const body =
      mcpTestMethod === 'tools/list' || mcpTestMethod === 'unauthorized'
        ? { jsonrpc: '2.0', id: 1, method: 'tools/list' }
        : mcpTestMethod === 'search_pages'
          ? {
              jsonrpc: '2.0',
              id: 2,
              method: 'tools/call',
              params: { name: 'search_pages', arguments: { query: '' } },
            }
          : mcpTestMethod === 'list_handoff_threads'
            ? {
                jsonrpc: '2.0',
                id: 3,
                method: 'tools/call',
                params: { name: 'list_handoff_threads', arguments: { status: 'all' } },
              }
            : {
                jsonrpc: '2.0',
                id: 4,
                method: 'tools/call',
                params: { name: 'query_database', arguments: { pageId: 'page_roadmap' } },
              };

    try {
      const res = await fetch('/api/mcp', {
        method: 'POST',
        headers,
        body: JSON.stringify(body),
      });
      setMcpTestStatus(res.status);
      const json = await res.json();
      setMcpTestOutput(JSON.stringify(json, null, 2));
      await loadBackendData();
    } catch (err) {
      setMcpTestOutput(`Request failed: ${err instanceof Error ? err.message : 'Network error'}`);
    }
  };

  const handleCreateRoute = async (e: React.FormEvent) => {
    e.preventDefault();
    setRouteError('');
    const normalizedSlug = routeSlug
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9-]+/g, '-')
      .replace(/^-|-$/g, '');
    if (!routeName.trim() || !normalizedSlug) {
      setRouteError('Please provide both a route name and URL slug.');
      return;
    }

    const res = await fetch('/api/custom-routes', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: routeName.trim(),
        slug: normalizedSlug,
        method: 'GET',
        actionType: routeAction,
        targetPageId: routeAction === 'query_pages' ? null : routeTargetPage,
        requireAuth: routeRequireAuth,
      }),
    });
    const data = await res.json();
    if (!res.ok) {
      setRouteError(data.error || 'Could not create route.');
      return;
    }
    setRouteName('');
    setRouteSlug('');
    await loadBackendData();
  };

  const handleTestCustomRoute = async (route: CustomRouteRecord) => {
    const headers: Record<string, string> = {};
    if (route.requireAuth && activeTestToken.trim()) {
      headers.Authorization = `Bearer ${activeTestToken.trim()}`;
    }
    const res = await fetch(`/api/custom/${route.slug}`, { headers });
    const data = await res.json();
    setRouteTestOutput(`HTTP ${res.status} /api/custom/${route.slug}\n\n${JSON.stringify(data, null, 2)}`);
    await loadBackendData();
  };

  const handlePassphraseSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const res = await onSetPassphrase(newPassphrase);
    if (res.ok) {
      setPassphraseFeedback('Vault passphrase set & all SQLite records re-encrypted with AES-256-GCM.');
      setNewPassphrase('');
      await loadBackendData();
    } else {
      setPassphraseFeedback(res.error || 'Failed to update passphrase.');
    }
  };

  const handleImportKeySubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const res = await onImportRecoveryKey(importKeyInput);
    if (res.ok) {
      setImportFeedback('Recovery key imported and encrypted SQLite records synced.');
      setImportKeyInput('');
      await loadBackendData();
    } else {
      setImportFeedback(res.error || 'Invalid recovery key.');
    }
  };

  const mcpSnippet = JSON.stringify(
    {
      mcpServers: {
        folio: {
          url: `${origin}/api/mcp`,
          headers: {
            Authorization: `Bearer ${issuedCreds?.accessToken || activeTestToken || '<YOUR_OAUTH_BEARER_TOKEN>'}`,
          },
        },
      },
    },
    null,
    2
  );

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-label="Workspace settings, MCP OAuth, Custom Routing, and E2EE Vault"
        onClick={(e) => e.stopPropagation()}
        className="flex h-[86vh] w-full max-w-4xl flex-col overflow-hidden rounded-xl border border-black/[0.1] bg-white shadow-2xl dark:border-white/[0.12] dark:bg-[#1E1E1E] md:flex-row"
      >
        {/* Settings Left Rail */}
        <div className="flex w-full shrink-0 flex-row gap-1 border-b border-black/[0.08] bg-[#F7F7F5] p-3 dark:border-white/[0.08] dark:bg-[#242424] md:w-56 md:flex-col md:border-r md:border-b-0">
          <div className="mb-2 hidden px-2 text-xs font-semibold text-[#787774] md:block">
            Self-Hosted Control Center
          </div>

          <button
            type="button"
            onClick={() => setTab('mcp')}
            className={`flex items-center gap-2 rounded-md px-2.5 py-2 text-left text-xs font-medium whitespace-nowrap transition-colors ${
              tab === 'mcp'
                ? 'bg-black/[0.08] text-[#37352F] dark:bg-white/[0.1] dark:text-white'
                : 'text-[#5A5852] hover:bg-black/[0.04] dark:text-[#A5A4A0] dark:hover:bg-white/[0.06]'
            }`}
          >
            <Terminal className="h-4 w-4 shrink-0" />
            MCP &amp; API OAuth
          </button>

          <button
            type="button"
            onClick={() => setTab('routes')}
            className={`flex items-center gap-2 rounded-md px-2.5 py-2 text-left text-xs font-medium whitespace-nowrap transition-colors ${
              tab === 'routes'
                ? 'bg-black/[0.08] text-[#37352F] dark:bg-white/[0.1] dark:text-white'
                : 'text-[#5A5852] hover:bg-black/[0.04] dark:text-[#A5A4A0] dark:hover:bg-white/[0.06]'
            }`}
          >
            <Route className="h-4 w-4 shrink-0" />
            Custom Routing
          </button>

          <button
            type="button"
            onClick={() => setTab('ai')}
            className={`flex items-center gap-2 rounded-md px-2.5 py-2 text-left text-xs font-medium whitespace-nowrap transition-colors ${
              tab === 'ai'
                ? 'bg-black/[0.08] text-[#37352F] dark:bg-white/[0.1] dark:text-white'
                : 'text-[#5A5852] hover:bg-black/[0.04] dark:text-[#A5A4A0] dark:hover:bg-white/[0.06]'
            }`}
          >
            <Sparkles className="h-4 w-4 shrink-0" />
            AI Routing
          </button>

          <button
            type="button"
            onClick={() => setTab('vault')}
            className={`flex items-center gap-2 rounded-md px-2.5 py-2 text-left text-xs font-medium whitespace-nowrap transition-colors ${
              tab === 'vault'
                ? 'bg-black/[0.08] text-[#37352F] dark:bg-white/[0.1] dark:text-white'
                : 'text-[#5A5852] hover:bg-black/[0.04] dark:text-[#A5A4A0] dark:hover:bg-white/[0.06]'
            }`}
          >
            <Shield className="h-4 w-4 shrink-0" />
            Encryption &amp; Sync
          </button>
        </div>

        {/* Settings Main Content */}
        <div className="flex min-w-0 flex-1 flex-col overflow-hidden">
          <div className="flex items-center justify-between border-b border-black/[0.07] px-6 py-3.5 dark:border-white/[0.08]">
            <div>
              <h2 className="text-base font-semibold text-[#37352F] dark:text-white">
                {tab === 'mcp'
                  ? 'MCP & API OAuth (Codex, ChatGPT, Claude)'
                  : tab === 'routes'
                    ? 'Custom HTTP & Webhook Routing'
                    : tab === 'ai'
                      ? 'Privacy-First AI Provider Routing'
                      : 'End-to-End Encryption, CRDT & SQLite Sync'}
              </h2>
              <p className="text-xs text-[#787774] dark:text-[#9B9A97]">
                {tab === 'mcp'
                  ? 'Zero third-party SaaS connectors. Direct OAuth 2.0 PKCE & Streamable MCP JSON-RPC 2.0 on your own SQLite server.'
                  : tab === 'routes'
                    ? 'Expose programmable endpoints at /api/custom/:slug for automation scripts and AI agents.'
                    : tab === 'ai'
                      ? 'Route generate, summarize, rephrase, grammar, and SWE handoff triage to Codex, ChatGPT, Claude, or custom endpoints with client-side E2EE redaction.'
                      : 'AES-256-GCM client-side encryption paired with offline-first CRDT delta sync to Prisma SQLite.'}
              </p>
            </div>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close settings"
              className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md text-[#787774] hover:bg-black/[0.06] dark:hover:bg-white/[0.08]"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          <div ref={contentScrollRef} className="flex-1 space-y-6 overflow-y-auto p-6">
            {/* TAB 1: MCP & OAUTH */}
            {tab === 'mcp' && (
              <>
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
                  {PROVIDER_PRESETS.map((preset) => (
                    <button
                      key={preset.type}
                      type="button"
                      onClick={() => {
                        setProviderType(preset.type);
                        setClientName(preset.defaultName);
                      }}
                      className={`rounded-lg border p-3 text-left transition-colors ${
                        providerType === preset.type
                          ? 'border-[#2383E2] bg-[#2383E2]/[0.06]'
                          : 'border-black/[0.08] hover:bg-black/[0.025] dark:border-white/[0.1] dark:hover:bg-white/[0.03]'
                      }`}
                    >
                      <div className="text-xs font-semibold text-[#37352F] dark:text-white">
                        {preset.label}
                      </div>
                      <div className="mt-1 text-[11px] leading-snug text-[#787774] dark:text-[#9B9A97]">
                        {preset.description}
                      </div>
                    </button>
                  ))}
                </div>

                {/* Create OAuth Client Form */}
                <form
                  onSubmit={handleCreateOAuthClient}
                  className="rounded-lg border border-black/[0.08] p-4 dark:border-white/[0.1]"
                >
                  <div className="mb-3 text-xs font-semibold text-[#37352F] dark:text-white">
                    Register OAuth 2.0 Client &amp; Issue Scoped Bearer Token
                  </div>
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <div>
                      <label className="mb-1 block text-xs text-[#787774]">Client Name</label>
                      <input
                        type="text"
                        required
                        value={clientName}
                        onChange={(e) => setClientName(e.target.value)}
                        className="h-9 w-full rounded-md border border-black/[0.12] bg-transparent px-3 text-xs text-[#37352F] outline-none focus:border-[#2383E2] dark:border-white/[0.14] dark:text-white"
                      />
                    </div>
                    <div>
                      <label className="mb-1 block text-xs text-[#787774]">OAuth Scopes</label>
                      <div className="flex flex-wrap gap-2 pt-1.5">
                        {['pages:read', 'pages:write', 'databases:read', 'mcp:execute'].map((sc) => (
                          <label key={sc} className="flex items-center gap-1.5 text-xs text-[#5A5852] dark:text-[#C4C3BE]">
                            <input
                              type="checkbox"
                              checked={selectedScopes.includes(sc)}
                              onChange={(e) =>
                                setSelectedScopes((prev) =>
                                  e.target.checked ? [...prev, sc] : prev.filter((x) => x !== sc)
                                )
                              }
                              className="h-3.5 w-3.5 accent-[#2383E2]"
                            />
                            <span className="font-mono text-[11px]">{sc}</span>
                          </label>
                        ))}
                      </div>
                    </div>
                  </div>
                  <div className="mt-4 flex flex-wrap items-center justify-between gap-2">
                    <span className="font-mono text-[11px] text-[#787774]">
                      Discovery: /.well-known/oauth-authorization-server · OpenAPI: /api/v1/openapi.json
                    </span>
                    <button
                      type="submit"
                      className="flex h-8 items-center gap-1.5 rounded-md bg-[#2383E2] px-3.5 text-xs font-medium text-white hover:bg-[#1A73CC]"
                    >
                      <Plus className="h-3.5 w-3.5" />
                      Create OAuth Client &amp; Token
                    </button>
                  </div>
                </form>

                {/* Newly Issued One-Time Credentials */}
                {issuedCreds && (
                  <div className="rounded-lg border border-emerald-600/30 bg-emerald-50/50 p-4 dark:border-emerald-500/30 dark:bg-emerald-950/20">
                    <div className="mb-2 flex items-center justify-between">
                      <span className="text-xs font-semibold text-emerald-800 dark:text-emerald-300">
                        OAuth Credentials Created (stored hashed in SQLite — copy now)
                      </span>
                      <button
                        type="button"
                        onClick={() => copyText('mcp_cfg', mcpSnippet)}
                        className="flex items-center gap-1 rounded border border-emerald-600/30 px-2 py-1 text-[11px] font-medium text-emerald-800 hover:bg-emerald-100/60 dark:text-emerald-300 dark:hover:bg-emerald-900/40"
                      >
                        {copiedId === 'mcp_cfg' ? <Check className="h-3 w-3" /> : <Copy className="h-3 w-3" />}
                        Copy MCP Config JSON
                      </button>
                    </div>
                    <div className="grid grid-cols-1 gap-2 font-mono text-[11.5px] sm:grid-cols-2">
                      <div>
                        <span className="text-[#787774]">Client ID: </span>
                        <span className="break-all text-[#37352F] dark:text-white">{issuedCreds.clientId}</span>
                      </div>
                      <div>
                        <span className="text-[#787774]">Bearer Token: </span>
                        <span className="break-all text-[#37352F] dark:text-white">{issuedCreds.accessToken}</span>
                      </div>
                    </div>
                    <pre className="mt-3 overflow-x-auto rounded-md bg-white/80 p-3 font-mono text-[11px] text-[#37352F] dark:bg-[#191919] dark:text-[#E6E5E1]">
                      {mcpSnippet}
                    </pre>
                  </div>
                )}

                {/* Registered OAuth Clients Table */}
                <div>
                  <div className="mb-2 text-xs font-semibold text-[#37352F] dark:text-white">
                    Registered Clients ({clients.length})
                  </div>
                  {clients.length === 0 ? (
                    <div className="rounded-lg border border-black/[0.08] p-4 text-xs text-[#787774] dark:border-white/[0.1]">
                      No OAuth clients registered yet. Create a Claude MCP, Codex, or ChatGPT client above.
                    </div>
                  ) : (
                    <div className="divide-y divide-black/[0.07] rounded-lg border border-black/[0.08] dark:divide-white/[0.08] dark:border-white/[0.1]">
                      {clients.map((c) => (
                        <div key={c.id} className="flex flex-wrap items-center justify-between gap-3 px-3.5 py-2.5 text-xs">
                          <div>
                            <div className="font-medium text-[#37352F] dark:text-white">
                              {c.name}{' '}
                              <span className="font-normal text-[#787774]">
                                · {c.providerType.toUpperCase()} · {c.activeTokenCount} active token(s)
                              </span>
                            </div>
                            <div className="mt-0.5 font-mono text-[11px] text-[#787774]">
                              {c.clientId} · {c.scopes.join(', ')}
                            </div>
                          </div>
                          <div className="flex items-center gap-2">
                            <button
                              type="button"
                              onClick={async () => {
                                const res = await fetch(`/api/oauth/clients/${c.id}/tokens`, { method: 'POST' });
                                if (res.ok) {
                                  const data = await res.json();
                                  setActiveTestToken(data.accessToken);
                                  setIssuedCreds({
                                    clientId: c.clientId,
                                    clientSecret: '(existing secret unchanged)',
                                    accessToken: data.accessToken,
                                    providerType: c.providerType,
                                  });
                                  await loadBackendData();
                                }
                              }}
                              className="rounded border border-black/[0.1] px-2.5 py-1 text-[11px] font-medium hover:bg-black/[0.05] dark:border-white/[0.12] dark:hover:bg-white/[0.07]"
                            >
                              New Token
                            </button>
                            <button
                              type="button"
                              onClick={async () => {
                                await fetch(`/api/oauth/clients/${c.id}`, { method: 'DELETE' });
                                await loadBackendData();
                              }}
                              aria-label={`Delete OAuth client ${c.name}`}
                              className="rounded p-1 text-[#787774] hover:bg-red-50 hover:text-red-600 dark:hover:bg-red-950/40 dark:hover:text-red-400"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                {/* Live Interactive MCP JSON-RPC 2.0 Tester */}
                <div className="rounded-lg border border-black/[0.08] p-4 dark:border-white/[0.1]">
                  <div className="mb-2 text-xs font-semibold text-[#37352F] dark:text-white">
                    Live MCP Endpoint Verification (POST /api/mcp)
                  </div>
                  <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                    <input
                      type="text"
                      aria-label="Bearer token for MCP test"
                      value={activeTestToken}
                      onChange={(e) => setActiveTestToken(e.target.value)}
                      placeholder="Paste Bearer token (fl_live_...)"
                      className="h-8 rounded-md border border-black/[0.12] bg-transparent px-2.5 font-mono text-xs text-[#37352F] outline-none sm:col-span-2 dark:border-white/[0.14] dark:text-white"
                    />
                    <select
                      aria-label="MCP JSON-RPC test method"
                      value={mcpTestMethod}
                      onChange={(e) => setMcpTestMethod(e.target.value as typeof mcpTestMethod)}
                      className="h-8 rounded-md border border-black/[0.12] bg-transparent px-2 text-xs text-[#37352F] outline-none dark:border-white/[0.14] dark:text-white"
                    >
                      <option value="tools/list" className="bg-white dark:bg-[#252525]">MCP: tools/list</option>
                      <option value="search_pages" className="bg-white dark:bg-[#252525]">MCP: search_pages</option>
                      <option value="query_database" className="bg-white dark:bg-[#252525]">MCP: query_database</option>
                      <option value="list_handoff_threads" className="bg-white dark:bg-[#252525]">MCP: list_handoff_threads</option>
                      <option value="unauthorized" className="bg-white dark:bg-[#252525]">Negative check: No Token (401)</option>
                    </select>
                  </div>
                  <div className="mt-2.5 flex items-center justify-between">
                    <span className="text-xs text-[#787774]">
                      {mcpTestStatus !== null ? (
                        <span className="font-mono tabular-nums">
                          Last HTTP status: {mcpTestStatus}
                        </span>
                      ) : (
                        'Executes a real authenticated JSON-RPC call against SQLite.'
                      )}
                    </span>
                    <button
                      type="button"
                      onClick={handleRunMcpTest}
                      className="flex h-8 items-center gap-1.5 rounded-md bg-[#37352F] px-3 text-xs font-medium text-white hover:bg-[#24231F] dark:bg-[#E6E5E1] dark:text-[#191919]"
                    >
                      <Play className="h-3 w-3" /> Run Live MCP Request
                    </button>
                  </div>
                  {mcpTestOutput && (
                    <pre className="mt-3 max-h-52 overflow-auto rounded-md bg-[#F7F6F3] p-3 font-mono text-[11px] leading-relaxed text-[#37352F] dark:bg-[#161616] dark:text-[#E6E5E1]">
                      {mcpTestOutput}
                    </pre>
                  )}
                </div>

                {/* Recent API Audit Log */}
                {auditLogs.length > 0 && (
                  <div>
                    <div className="mb-2 text-xs font-semibold text-[#37352F] dark:text-white">
                      Recent Server Audit Log (SQLite)
                    </div>
                    <div className="max-h-40 overflow-y-auto rounded-lg border border-black/[0.08] font-mono text-[11px] dark:border-white/[0.1]">
                      {auditLogs.slice(0, 8).map((log) => (
                        <div
                          key={log.id}
                          className="flex items-center justify-between gap-2 border-b border-black/[0.05] px-3 py-1.5 last:border-b-0 dark:border-white/[0.05]"
                        >
                          <span className="truncate text-[#37352F] dark:text-[#E6E5E1]">
                            {log.method} {log.path} — {log.summary}
                          </span>
                          <span className="shrink-0 tabular-nums text-[#787774]">
                            {log.statusCode} · {log.latencyMs}ms
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </>
            )}

            {/* TAB 2: CUSTOM ROUTING */}
            {tab === 'routes' && (
              <>
                <form
                  onSubmit={handleCreateRoute}
                  className="rounded-lg border border-black/[0.08] p-4 dark:border-white/[0.1]"
                >
                  <div className="mb-3 text-xs font-semibold text-[#37352F] dark:text-white">
                    Create Custom API Route (/api/custom/:slug)
                  </div>
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <div>
                      <label className="mb-1 block text-xs text-[#787774]">Route Name</label>
                      <input
                        type="text"
                        required
                        value={routeName}
                        onChange={(e) => setRouteName(e.target.value)}
                        placeholder="e.g. Engineering Docs Feed"
                        className="h-9 w-full rounded-md border border-black/[0.12] bg-transparent px-3 text-xs text-[#37352F] outline-none focus:border-[#2383E2] dark:border-white/[0.14] dark:text-white"
                      />
                    </div>
                    <div>
                      <label className="mb-1 block text-xs text-[#787774]">URL Slug</label>
                      <input
                        type="text"
                        required
                        value={routeSlug}
                        onChange={(e) => setRouteSlug(e.target.value)}
                        placeholder="e.g. engineering-docs"
                        className="h-9 w-full rounded-md border border-black/[0.12] bg-transparent px-3 font-mono text-xs text-[#37352F] outline-none focus:border-[#2383E2] dark:border-white/[0.14] dark:text-white"
                      />
                    </div>
                    <div>
                      <label className="mb-1 block text-xs text-[#787774]">Action Type</label>
                      <select
                        value={routeAction}
                        onChange={(e) => setRouteAction(e.target.value as CustomRouteRecord['actionType'])}
                        className="h-9 w-full rounded-md border border-black/[0.12] bg-transparent px-2.5 text-xs text-[#37352F] outline-none dark:border-white/[0.14] dark:text-white"
                      >
                        <option value="query_pages" className="bg-white dark:bg-[#252525]">List Authorized Pages</option>
                        <option value="get_page_markdown" className="bg-white dark:bg-[#252525]">Get Page Markdown</option>
                        <option value="query_database" className="bg-white dark:bg-[#252525]">Query Database JSON</option>
                      </select>
                    </div>
                    {routeAction !== 'query_pages' && (
                      <div>
                        <label className="mb-1 block text-xs text-[#787774]">Target Page</label>
                        <select
                          value={routeTargetPage}
                          onChange={(e) => setRouteTargetPage(e.target.value)}
                          className="h-9 w-full rounded-md border border-black/[0.12] bg-transparent px-2.5 text-xs text-[#37352F] outline-none dark:border-white/[0.14] dark:text-white"
                        >
                          {Object.values(pages)
                            .filter((p) => !p.isTrashed)
                            .map((p) => (
                              <option key={p.id} value={p.id} className="bg-white dark:bg-[#252525]">
                                {p.icon} {p.title}
                              </option>
                            ))}
                        </select>
                      </div>
                    )}
                  </div>

                  <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
                    <label className="flex items-center gap-2 text-xs text-[#5A5852] dark:text-[#B4B3AE]">
                      <input
                        type="checkbox"
                        checked={routeRequireAuth}
                        onChange={(e) => setRouteRequireAuth(e.target.checked)}
                        className="h-3.5 w-3.5 accent-[#2383E2]"
                      />
                      Require OAuth Bearer token
                    </label>
                    <button
                      type="submit"
                      className="flex h-8 items-center gap-1.5 rounded-md bg-[#2383E2] px-3.5 text-xs font-medium text-white hover:bg-[#1A73CC]"
                    >
                      <Plus className="h-3.5 w-3.5" /> Add Custom Route
                    </button>
                  </div>
                  {routeError && (
                    <p className="mt-2 text-xs text-red-600 dark:text-red-400">{routeError}</p>
                  )}
                </form>

                <div className="divide-y divide-black/[0.07] rounded-lg border border-black/[0.08] dark:divide-white/[0.08] dark:border-white/[0.1]">
                  {routes.map((route) => (
                    <div key={route.id} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 text-xs">
                      <div>
                        <div className="font-medium text-[#37352F] dark:text-white">
                          {route.name}{' '}
                          <span className="font-normal text-[#787774]">
                            · {route.requireAuth ? 'OAuth Required' : 'Open'} ·{' '}
                            <span className="tabular-nums">{route.hitCount} hits</span>
                          </span>
                        </div>
                        <div className="mt-0.5 font-mono text-[11px] text-[#787774]">
                          {route.method} {origin}/api/custom/{route.slug} → {route.actionType}
                        </div>
                      </div>
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => handleTestCustomRoute(route)}
                          className="flex items-center gap-1 rounded border border-black/[0.1] px-2.5 py-1 text-[11px] font-medium hover:bg-black/[0.05] dark:border-white/[0.12] dark:hover:bg-white/[0.07]"
                        >
                          <Play className="h-3 w-3" /> Test
                        </button>
                        <button
                          type="button"
                          onClick={async () => {
                            await fetch(`/api/custom-routes/${route.id}`, { method: 'DELETE' });
                            await loadBackendData();
                          }}
                          aria-label={`Delete route ${route.name}`}
                          className="rounded p-1 text-[#787774] hover:bg-red-50 hover:text-red-600 dark:hover:bg-red-950/40 dark:hover:text-red-400"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>

                {routeTestOutput && (
                  <pre className="max-h-56 overflow-auto rounded-md bg-[#F7F6F3] p-3 font-mono text-[11px] text-[#37352F] dark:bg-[#161616] dark:text-[#E6E5E1]">
                    {routeTestOutput}
                  </pre>
                )}
              </>
            )}

            {/* TAB 3: PRIVACY-FIRST AI ROUTING */}
            {tab === 'ai' && (
              <>
                <div className="rounded-lg border border-black/[0.08] p-4 dark:border-white/[0.1]">
                  <div className="mb-2 text-xs font-semibold text-[#37352F] dark:text-white">
                    Server-Side AI Provider Environment Status
                  </div>
                  <p className="mb-3 text-xs text-[#787774] dark:text-[#9B9A97]">
                    Provider credentials are never entered in the browser. Configure keys in your self-hosted server <code className="font-mono">.env</code> file; the server proxies anonymized requests securely.
                  </p>
                  <div className="divide-y divide-black/[0.06] rounded-md border border-black/[0.07] dark:divide-white/[0.07] dark:border-white/[0.08]">
                    {aiProviders.map((prov) => (
                      <div
                        key={prov.id}
                        className="flex items-center justify-between gap-3 px-3 py-2 text-xs"
                      >
                        <div className="min-w-0">
                          <div className="font-medium text-[#37352F] dark:text-white">
                            {prov.label}
                          </div>
                          <div className="truncate font-mono text-[11px] text-[#787774]">
                            {prov.envVar} · default {prov.defaultModel}
                          </div>
                        </div>
                        <span
                          className={`shrink-0 whitespace-nowrap font-mono text-[11px] font-medium ${
                            prov.configured
                              ? 'text-emerald-700 dark:text-emerald-400'
                              : 'text-[#787774]'
                          }`}
                        >
                          {prov.configured ? 'Configured' : 'Unset on server'}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>

                <div className="rounded-lg border border-black/[0.08] p-4 dark:border-white/[0.1]">
                  <div className="mb-3 flex items-center justify-between">
                    <span className="text-xs font-semibold text-[#37352F] dark:text-white">
                      Per-Task Custom AI Routing Rules (Persisted in SQLite)
                    </span>
                    {aiSaveNotice && (
                      <span className="text-xs text-emerald-700 dark:text-emerald-400">
                        {aiSaveNotice}
                      </span>
                    )}
                  </div>

                  <div className="space-y-3">
                    {aiRoutes.map((rule) => (
                      <div
                        key={rule.taskType}
                        className="rounded-md border border-black/[0.07] bg-[#FBFBFA] p-3 dark:border-white/[0.08] dark:bg-[#242424]"
                      >
                        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-12 sm:items-end">
                          <div className="min-w-0 sm:col-span-3">
                            <div className="text-[11px] text-[#787774]">Task</div>
                            <div className="mt-1 truncate font-mono text-xs font-semibold text-[#37352F] dark:text-white">
                              {rule.taskType}
                            </div>
                          </div>

                          <div className="sm:col-span-3">
                            <label className="mb-1 block text-[11px] text-[#787774]">Provider</label>
                            <select
                              aria-label={`AI provider for ${rule.taskType}`}
                              value={rule.provider}
                              onChange={(e) => {
                                const val = e.target.value as AiProviderId;
                                setAiRoutes((prev) =>
                                  prev.map((r) =>
                                    r.taskType === rule.taskType ? { ...r, provider: val } : r
                                  )
                                );
                              }}
                              className="h-8 w-full rounded border border-black/[0.12] bg-white px-2 text-xs outline-none dark:border-white/[0.14] dark:bg-[#191919]"
                            >
                              <option value="auto">Auto (First Ready)</option>
                              <option value="claude">Claude (Anthropic)</option>
                              <option value="codex">Codex (OpenAI)</option>
                              <option value="chatgpt">ChatGPT (OpenAI)</option>
                              <option value="custom">Custom Endpoint</option>
                              <option value="gemini">Workspace AI</option>
                            </select>
                          </div>

                          <div className="sm:col-span-2">
                            <label className="mb-1 block text-[11px] text-[#787774]">Model</label>
                            <input
                              type="text"
                              value={rule.model}
                              onChange={(e) => {
                                const val = e.target.value;
                                setAiRoutes((prev) =>
                                  prev.map((r) =>
                                    r.taskType === rule.taskType ? { ...r, model: val } : r
                                  )
                                );
                              }}
                              placeholder="default"
                              className="h-8 w-full rounded border border-black/[0.12] bg-white px-2 font-mono text-xs outline-none dark:border-white/[0.14] dark:bg-[#191919]"
                            />
                          </div>

                          <div className="sm:col-span-2">
                            <label className="flex h-8 cursor-pointer items-center gap-1.5 whitespace-nowrap text-[11px] text-[#5A5852] dark:text-[#C4C3BE]">
                              <input
                                type="checkbox"
                                checked={rule.anonymizeByDefault}
                                onChange={(e) => {
                                  const checked = e.target.checked;
                                  setAiRoutes((prev) =>
                                    prev.map((r) =>
                                      r.taskType === rule.taskType
                                        ? { ...r, anonymizeByDefault: checked }
                                        : r
                                    )
                                  );
                                }}
                                className="h-3.5 w-3.5 accent-[#2383E2]"
                              />
                              Redact PII
                            </label>
                          </div>

                          <div className="sm:col-span-2">
                            <button
                              type="button"
                              onClick={() => handleSaveAiRouteRule(rule)}
                              className="h-8 w-full rounded bg-[#37352F] px-2 text-xs font-medium text-white hover:bg-[#24231F] dark:bg-[#E6E5E1] dark:text-[#191919]"
                            >
                              Save
                            </button>
                          </div>
                        </div>

                        {rule.provider === 'custom' && (
                          <div className="mt-2">
                            <label className="mb-1 block text-[11px] text-[#787774]">
                              Custom OpenAI-Compatible Base URL (SSRF-validated public https://)
                            </label>
                            <input
                              type="url"
                              value={rule.customBaseUrl ?? ''}
                              onChange={(e) => {
                                const val = e.target.value;
                                setAiRoutes((prev) =>
                                  prev.map((r) =>
                                    r.taskType === rule.taskType
                                      ? { ...r, customBaseUrl: val }
                                      : r
                                  )
                                );
                              }}
                              placeholder="https://api.your-gateway.com/v1"
                              className="h-8 w-full rounded border border-black/[0.12] bg-white px-2.5 font-mono text-xs outline-none dark:border-white/[0.14] dark:bg-[#191919]"
                            />
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                </div>
              </>
            )}

            {/* TAB 4: ENCRYPTION, CRDT & SQLITE SYNC */}
            {tab === 'vault' && (
              <>
                {/* Sync & Offline Architecture Controls */}
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                  <div className="rounded-lg border border-black/[0.08] p-4 dark:border-white/[0.1]">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-xs font-semibold text-[#37352F] dark:text-white">
                        Offline-First CRDT Sync
                      </span>
                      <span className="font-mono text-[11px] whitespace-nowrap tabular-nums text-[#787774]">
                        Device: {deviceId}
                      </span>
                    </div>
                    <div className="mt-2 space-y-1 text-xs text-[#5A5852] dark:text-[#B4B3AE]">
                      <div>
                        Status: <strong className="capitalize text-[#37352F] dark:text-white">{syncStatus}</strong>
                        {' · '}
                        <span className="tabular-nums">{pendingCount} queued op(s)</span>
                        {lastSyncMs !== null && (
                          <span className="tabular-nums"> · {lastSyncMs}ms sync</span>
                        )}
                      </div>
                      <div className="text-[11px] text-[#787774]">
                        Local IndexedDB + BroadcastChannel cross-tab CRDT merge + Prisma SQLite WAL backend.
                      </div>
                    </div>
                    <div className="mt-3 flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={onToggleOffline}
                        className={`flex h-8 items-center gap-1.5 rounded-md border px-3 text-xs font-medium transition-colors ${
                          isOfflineSimulated
                            ? 'border-amber-600/40 bg-amber-50 text-amber-800 dark:bg-amber-950/30 dark:text-amber-300'
                            : 'border-black/[0.12] text-[#37352F] hover:bg-black/[0.04] dark:border-white/[0.14] dark:text-white dark:hover:bg-white/[0.06]'
                        }`}
                      >
                        {isOfflineSimulated ? <WifiOff className="h-3.5 w-3.5" /> : <Wifi className="h-3.5 w-3.5" />}
                        {isOfflineSimulated ? 'Reconnect Online' : 'Simulate Offline Mode'}
                      </button>
                      <button
                        type="button"
                        onClick={async () => {
                          await onForceSync();
                          await loadBackendData();
                        }}
                        className="flex h-8 items-center gap-1.5 rounded-md bg-[#37352F] px-3 text-xs font-medium text-white hover:bg-[#24231F] dark:bg-[#E6E5E1] dark:text-[#191919]"
                      >
                        <RefreshCw className="h-3.5 w-3.5" /> Sync Now
                      </button>
                    </div>
                  </div>

                  {/* AES-256-GCM Key Fingerprint & Recovery Key */}
                  <div className="rounded-lg border border-black/[0.08] p-4 dark:border-white/[0.1]">
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-semibold text-[#37352F] dark:text-white">
                        AES-256-GCM Client Vault Key
                      </span>
                      <span className="font-mono text-[11px] text-[#787774]">
                        v{vaultState.keyVersion}
                      </span>
                    </div>
                    <div className="mt-2 font-mono text-xs text-[#37352F] dark:text-[#E6E5E1]">
                      Fingerprint: {vaultState.fingerprint}
                    </div>
                    <div className="mt-2">
                      {showRecoveryKey ? (
                        <div className="rounded bg-[#F7F6F3] p-2 font-mono text-[10.5px] break-all text-[#37352F] dark:bg-[#161616] dark:text-[#E6E5E1]">
                          {vaultState.recoveryKey}
                        </div>
                      ) : (
                        <div className="text-[11px] text-[#787774]">
                          Export your 256-bit recovery key to decrypt this SQLite vault on another device.
                        </div>
                      )}
                    </div>
                    <div className="mt-3 flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={() => setShowRecoveryKey((v) => !v)}
                        className="flex h-8 items-center gap-1.5 rounded-md border border-black/[0.12] px-2.5 text-xs font-medium hover:bg-black/[0.04] dark:border-white/[0.14] dark:hover:bg-white/[0.06]"
                      >
                        <KeyRound className="h-3.5 w-3.5" />
                        {showRecoveryKey ? 'Hide Key' : 'Reveal Recovery Key'}
                      </button>
                      <button
                        type="button"
                        onClick={() => copyText('rec_key', vaultState.recoveryKey)}
                        className="flex h-8 items-center gap-1 rounded-md border border-black/[0.12] px-2.5 text-xs font-medium hover:bg-black/[0.04] dark:border-white/[0.14] dark:hover:bg-white/[0.06]"
                      >
                        {copiedId === 'rec_key' ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                        Copy Key
                      </button>
                      {vaultState.hasPassphrase && (
                        <button
                          type="button"
                          onClick={onLockVault}
                          className="flex h-8 items-center gap-1 rounded-md border border-black/[0.12] px-2.5 text-xs font-medium text-red-600 hover:bg-red-50 dark:border-white/[0.14] dark:text-red-400 dark:hover:bg-red-950/30"
                        >
                          <Lock className="h-3.5 w-3.5" /> Lock Vault
                        </button>
                      )}
                    </div>
                  </div>
                </div>

                {/* Set Passphrase & Pair Device */}
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                  <form
                    onSubmit={handlePassphraseSubmit}
                    className="rounded-lg border border-black/[0.08] p-4 dark:border-white/[0.1]"
                  >
                    <div className="mb-2 text-xs font-semibold text-[#37352F] dark:text-white">
                      Protect Vault with PBKDF2 Passphrase
                    </div>
                    <input
                      type="password"
                      value={newPassphrase}
                      onChange={(e) => setNewPassphrase(e.target.value)}
                      placeholder="Enter passphrase (min 6 chars)..."
                      className="h-8 w-full rounded-md border border-black/[0.12] bg-transparent px-2.5 text-xs outline-none focus:border-[#2383E2] dark:border-white/[0.14]"
                    />
                    <div className="mt-2.5 flex items-center justify-between gap-2">
                      <button
                        type="submit"
                        className="h-8 rounded-md bg-[#37352F] px-3 text-xs font-medium text-white dark:bg-[#E6E5E1] dark:text-[#191919]"
                      >
                        Set Passphrase &amp; Re-encrypt
                      </button>
                    </div>
                    {passphraseFeedback && (
                      <p className="mt-2 text-[11px] text-[#5A5852] dark:text-[#B4B3AE]">{passphraseFeedback}</p>
                    )}
                  </form>

                  <form
                    onSubmit={handleImportKeySubmit}
                    className="rounded-lg border border-black/[0.08] p-4 dark:border-white/[0.1]"
                  >
                    <div className="mb-2 text-xs font-semibold text-[#37352F] dark:text-white">
                      Pair Multi-Device Recovery Key
                    </div>
                    <input
                      type="text"
                      value={importKeyInput}
                      onChange={(e) => setImportKeyInput(e.target.value)}
                      placeholder="FOLIO-XXXX-XXXX-..."
                      className="h-8 w-full rounded-md border border-black/[0.12] bg-transparent px-2.5 font-mono text-xs outline-none focus:border-[#2383E2] dark:border-white/[0.14]"
                    />
                    <div className="mt-2.5">
                      <button
                        type="submit"
                        className="h-8 rounded-md border border-black/[0.14] px-3 text-xs font-medium hover:bg-black/[0.04] dark:border-white/[0.14] dark:hover:bg-white/[0.06]"
                      >
                        Import Key &amp; Pull Encrypted SQLite
                      </button>
                    </div>
                    {importFeedback && (
                      <p className="mt-2 text-[11px] text-[#5A5852] dark:text-[#B4B3AE]">{importFeedback}</p>
                    )}
                  </form>
                </div>

                {/* Live SQLite Encrypted Storage Inspector */}
                <div>
                  <div className="mb-2 flex items-center justify-between">
                    <span className="flex items-center gap-1.5 text-xs font-semibold text-[#37352F] dark:text-white">
                      <Database className="h-3.5 w-3.5" />
                      SQLite EncryptedRecord Table Inspection ({sqliteRows.length} rows)
                    </span>
                    <button
                      type="button"
                      onClick={loadBackendData}
                      className="text-xs text-[#2383E2] hover:underline"
                    >
                      Refresh SQLite View
                    </button>
                  </div>
                  <div className="overflow-x-auto rounded-lg border border-black/[0.08] dark:border-white/[0.1]">
                    <table className="w-full border-collapse text-left font-mono text-[11px]">
                      <thead>
                        <tr className="border-b border-black/[0.07] bg-[#FBFBFA] text-[#787774] dark:border-white/[0.08] dark:bg-[#242424]">
                          <th className="px-3 py-2 font-medium">Entity ID</th>
                          <th className="px-3 py-2 font-medium">HLC Vector</th>
                          <th className="px-3 py-2 font-medium">AES-256-GCM Ciphertext (Stored in SQLite)</th>
                          <th className="px-3 py-2 text-right font-medium">Size</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-black/[0.05] dark:divide-white/[0.06]">
                        {sqliteRows.length === 0 ? (
                          <tr>
                            <td colSpan={4} className="px-3 py-4 text-center text-[#787774]">
                              No synced records yet. Click &ldquo;Sync Now&rdquo; to push encrypted CRDT snapshots.
                            </td>
                          </tr>
                        ) : (
                          sqliteRows.map((row) => (
                            <tr key={row.entityId}>
                              <td className="px-3 py-2 whitespace-nowrap text-[#37352F] dark:text-[#E6E5E1]">{row.entityId}</td>
                              <td className="px-3 py-2 whitespace-nowrap tabular-nums text-[#787774]">{row.hlc}</td>
                              <td className="max-w-[240px] truncate px-3 py-2 text-[#5A5852] dark:text-[#A5A4A0]">
                                {row.ciphertextPreview}
                              </td>
                              <td className="px-3 py-2 text-right whitespace-nowrap tabular-nums text-[#787774]">
                                {row.ciphertextBytes} B
                              </td>
                            </tr>
                          ))
                        )}
                      </tbody>
                    </table>
                  </div>
                </div>
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
