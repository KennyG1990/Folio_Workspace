import React, { useCallback, useEffect, useState } from 'react';
import {
  Check,
  CheckCircle2,
  Copy,
  Database,
  ExternalLink,
  KeyRound,
  Lock,
  LogOut,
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
  Workflow,
  X,
  Zap,
} from 'lucide-react';
import type {
  AgentChannelRecord,
  AiProviderId,
  AiProviderStatus,
  AiRouteRuleRecord,
  AntigravityOAuthStatus,
  ApiAuditEntry,
  AutomationTriggerRuleRecord,
  CustomRouteRecord,
  NotionPage,
  OAuthClientRecord,
  OAuthProviderType,
  SyncStatus,
  TriggerActionSpec,
  TriggerCondition,
  TriggerEventType,
} from '../types/notion';
import type { VaultClientState } from '../hooks/useWorkspaceEngine';
import { UnifiedPermissionsMatrix } from './UnifiedPermissionsMatrix';

export type SettingsModalTab = 'mcp' | 'routes' | 'ai' | 'automations' | 'vault';

interface SettingsModalProps {
  isOpen: boolean;
  initialTab: SettingsModalTab;
  pages: Record<string, NotionPage>;
  deviceId: string;
  syncStatus: SyncStatus;
  pendingCount: number;
  lastSyncMs: number | null;
  isOfflineSimulated: boolean;
  vaultState: VaultClientState;
  onClose: () => void;
  onOpenWorkflowBuilder?: () => void;
  onForceSync: () => Promise<void>;
  onToggleOffline: () => void;
  onSetPassphrase: (passphrase: string) => Promise<{ ok: boolean; error?: string }>;
  onLockVault: () => Promise<void>;
  onImportRecoveryKey: (key: string) => Promise<{ ok: boolean; error?: string }>;
  onRotateVaultKey?: () => Promise<{ ok: boolean; keyVersion?: number; recoveryKey?: string; error?: string }>;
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
    type: 'gemini_antigravity',
    label: 'Google Gemini Antigravity',
    defaultName: 'Gemini Antigravity Agent',
    description: 'OAuth 2.0 PKCE + Streamable HTTP MCP with per-agent write quotas & approval gates.',
  },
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
    description: 'OpenAPI 3.1 schema with OAuth 2.0 PKCE for ChatGPT Actions.',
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
  onOpenWorkflowBuilder,
  onForceSync,
  onToggleOffline,
  onSetPassphrase,
  onLockVault,
  onImportRecoveryKey,
  onRotateVaultKey,
}: SettingsModalProps) {
  const [tab, setTab] = useState<SettingsModalTab>(initialTab);
  const contentScrollRef = React.useRef<HTMLDivElement | null>(null);
  const [clients, setClients] = useState<OAuthClientRecord[]>([]);
  const [routes, setRoutes] = useState<CustomRouteRecord[]>([]);
  const [auditLogs, setAuditLogs] = useState<ApiAuditEntry[]>([]);
  const [sqliteRows, setSqliteRows] = useState<EncryptedRecordPreview[]>([]);
  const [aiProviders, setAiProviders] = useState<AiProviderStatus[]>([]);
  const [aiRoutes, setAiRoutes] = useState<AiRouteRuleRecord[]>([]);
  const [aiSaveNotice, setAiSaveNotice] = useState<string>('');
  const [antigravityStatus, setAntigravityStatus] = useState<AntigravityOAuthStatus | null>(null);
  const [antigravityBusy, setAntigravityBusy] = useState<boolean>(false);
  const [antigravityNotice, setAntigravityNotice] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);

  // Low-code Automations tab state
  const [automationRules, setAutomationRules] = useState<AutomationTriggerRuleRecord[]>([]);
  const [boardChannels, setBoardChannels] = useState<AgentChannelRecord[]>([]);
  const [autoName, setAutoName] = useState('');
  const [autoTrigger, setAutoTrigger] = useState<
    'status.changed' | 'block.tagged' | 'schedule.interval' | 'thread.blocked' | 'github.pr_merged'
  >('status.changed');
  const [autoTargetStatus, setAutoTargetStatus] = useState('blocked');
  const [autoBlockTag, setAutoBlockTag] = useState('urgent');
  const [autoIntervalMins, setAutoIntervalMins] = useState(60);
  const [autoWaitEnabled, setAutoWaitEnabled] = useState(false);
  const [autoWaitHours, setAutoWaitHours] = useState(6);
  const [autoAction, setAutoAction] = useState<
    'move_to_board' | 'notify_webhook' | 'archive_row' | 'cleanup_inactive_rows' | 'post_system_comment'
  >('move_to_board');
  const [autoTargetBoard, setAutoTargetBoard] = useState('ci-and-blockers');
  const [autoWebhookUrl, setAutoWebhookUrl] = useState('');
  const [autoCommentBody, setAutoCommentBody] = useState(
    'Automated rule triggered on {{thread.title}}.'
  );
  const [autoNotice, setAutoNotice] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);
  const [autoBusy, setAutoBusy] = useState(false);
  const [autoTestingId, setAutoTestingId] = useState<string | null>(null);

  // New OAuth Client form
  const [providerType, setProviderType] = useState<OAuthProviderType>('gemini_antigravity');
  const [clientName, setClientName] = useState('Gemini Antigravity Agent');
  const [maxWritesPerHour, setMaxWritesPerHour] = useState<number>(120);
  const [requireApproval, setRequireApproval] = useState<boolean>(true);
  const [rotatingKey, setRotatingKey] = useState<boolean>(false);
  const [rotateFeedback, setRotateFeedback] = useState<string>('');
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
      const [cRes, rRes, aRes, sRes, aiRes, trRes, chRes, agRes] = await Promise.all([
        fetch('/api/oauth/clients'),
        fetch('/api/custom-routes'),
        fetch('/api/audit-logs'),
        fetch('/api/sync/inspect'),
        fetch('/api/ai/providers'),
        fetch('/api/triggers'),
        fetch('/api/agents/channels'),
        fetch('/api/antigravity/oauth/status'),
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
      if (trRes.ok) {
        const trData = await trRes.json();
        setAutomationRules(trData.rules ?? []);
      }
      if (chRes.ok) {
        const chData = await chRes.json();
        const chList = (chData.channels ?? []) as AgentChannelRecord[];
        setBoardChannels(chList);
        if (chList.length > 0 && !chList.some((c) => c.slug === autoTargetBoard)) {
          setAutoTargetBoard(chList[0].slug);
        }
      }
      if (agRes.ok) {
        const agJson = await agRes.json();
        setAntigravityStatus((agJson?.status ?? agJson) as AntigravityOAuthStatus);
      }
    } catch {
      // Offline mode
    }
  }, [autoTargetBoard]);

  const handleCreateAutomation = async (e: React.FormEvent) => {
    e.preventDefault();
    setAutoNotice(null);
    const trimmedName = autoName.trim();
    if (trimmedName.length < 2) {
      setAutoNotice({ kind: 'err', text: 'Enter a name for this automation rule.' });
      return;
    }

    const conditions: TriggerCondition[] = [];
    if (autoTrigger === 'status.changed') {
      conditions.push({ field: 'thread.status', operator: 'eq', value: autoTargetStatus });
    } else if (autoTrigger === 'block.tagged') {
      const tag = autoBlockTag.trim() || 'urgent';
      conditions.push({ field: 'block.tag', operator: 'eq', value: tag });
    }

    const actions: TriggerActionSpec[] = [];
    if (autoWaitEnabled) {
      actions.push({
        type: 'wait_duration',
        params: { hours: Math.max(1, autoWaitHours), respectCooldownMinutes: 30 },
      });
    }

    if (autoAction === 'move_to_board') {
      actions.push({
        type: 'move_to_board',
        params: { targetChannelSlug: autoTargetBoard || 'ci-and-blockers' },
      });
    } else if (autoAction === 'notify_webhook') {
      actions.push({
        type: 'notify_webhook',
        params: {
          url: autoWebhookUrl.trim(),
          message: `Automation "${trimmedName}" triggered for {{thread.title}}`,
        },
      });
    } else if (autoAction === 'archive_row') {
      actions.push({
        type: 'archive_row',
        params: { requireVerbatimArchive: true, protectStanding: true },
      });
    } else if (autoAction === 'cleanup_inactive_rows') {
      actions.push({
        type: 'cleanup_inactive_rows',
        params: { mode: 'dry_run', activeCap: 20, maxDetailsChars: 300 },
      });
    } else {
      actions.push({
        type: 'post_system_comment',
        params: { body: autoCommentBody.trim() || 'Automated rule fired.' },
      });
    }

    const triggerSummary =
      autoTrigger === 'status.changed'
        ? `When status changes to ${autoTargetStatus}`
        : autoTrigger === 'block.tagged'
          ? `When block added with tag #${autoBlockTag.trim() || 'urgent'}`
          : autoTrigger === 'schedule.interval'
            ? `Every ${autoIntervalMins}m`
            : autoTrigger;

    setAutoBusy(true);
    try {
      const res = await fetch('/api/triggers', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: trimmedName,
          description: `${triggerSummary} -> ${autoAction.replace(/_/g, ' ')}`,
          eventType: autoTrigger as TriggerEventType,
          conditions,
          actions,
          enabled: true,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setAutoNotice({ kind: 'err', text: data.error || 'Could not create automation rule.' });
        return;
      }
      setAutoName('');
      setAutoNotice({ kind: 'ok', text: `Created automation "${trimmedName}" in SQLite.` });
      await loadBackendData();
    } finally {
      setAutoBusy(false);
    }
  };

  const handleToggleAutomation = async (rule: AutomationTriggerRuleRecord) => {
    const res = await fetch(`/api/triggers/${rule.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ enabled: !rule.enabled }),
    });
    if (res.ok) {
      setAutoNotice({
        kind: 'ok',
        text: `${rule.name} ${rule.enabled ? 'paused' : 'activated'}.`,
      });
      await loadBackendData();
    }
  };

  const handleTestAutomation = async (ruleId: string) => {
    setAutoTestingId(ruleId);
    setAutoNotice(null);
    try {
      const res = await fetch(`/api/triggers/${ruleId}/test`, { method: 'POST' });
      const data = await res.json();
      if (!res.ok) {
        setAutoNotice({ kind: 'err', text: data.error || 'Test execution failed.' });
        return;
      }
      setAutoNotice({
        kind: 'ok',
        text: data.execution?.summary || 'Automation tested successfully.',
      });
      await loadBackendData();
    } finally {
      setAutoTestingId(null);
    }
  };

  const handleDeleteAutomation = async (ruleId: string) => {
    const res = await fetch(`/api/triggers/${ruleId}`, { method: 'DELETE' });
    if (res.ok) {
      setAutoNotice({ kind: 'ok', text: 'Automation deleted.' });
      await loadBackendData();
    }
  };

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

  useEffect(() => {
    const handleMessage = (event: MessageEvent) => {
      const data = event.data as { type?: string; email?: string; error?: string } | null;
      if (!data || typeof data !== 'object') return;
      if (data.type === 'ANTIGRAVITY_OAUTH_SUCCESS') {
        setAntigravityNotice({
          kind: 'ok',
          text: `Connected Google Gemini Antigravity account${data.email ? ` (${data.email})` : ''}. Tokens encrypted in SQLite.`,
        });
        setAntigravityBusy(false);
        void loadBackendData();
      } else if (data.type === 'ANTIGRAVITY_OAUTH_ERROR') {
        setAntigravityNotice({
          kind: 'err',
          text: data.error || 'Google Gemini Antigravity OAuth authorization did not complete.',
        });
        setAntigravityBusy(false);
      }
    };
    window.addEventListener('message', handleMessage);
    return () => window.removeEventListener('message', handleMessage);
  }, [loadBackendData]);

  const handleConnectAntigravityOAuth = async () => {
    setAntigravityBusy(true);
    setAntigravityNotice(null);
    try {
      const res = await fetch('/api/antigravity/oauth/url');
      const data = await res.json();
      if (!res.ok || !data.url) {
        setAntigravityNotice({
          kind: 'err',
          text:
            data.error ||
            'Set GOOGLE_ANTIGRAVITY_CLIENT_ID and GOOGLE_ANTIGRAVITY_CLIENT_SECRET in server environment secrets first.',
        });
        setAntigravityBusy(false);
        return;
      }
      const popup = window.open(
        data.url,
        'folio_antigravity_oauth',
        'width=560,height=700,menubar=no,toolbar=no,status=no'
      );
      if (!popup) {
        setAntigravityNotice({
          kind: 'err',
          text: 'Popup was blocked by your browser. Allow popups for this site and try again.',
        });
        setAntigravityBusy(false);
        return;
      }
      // Clear busy state if user closes popup without completing
      const timer = window.setInterval(() => {
        if (popup.closed) {
          window.clearInterval(timer);
          setAntigravityBusy(false);
          void loadBackendData();
        }
      }, 600);
    } catch {
      setAntigravityNotice({
        kind: 'err',
        text: 'Could not reach Folio server to initialize Google Gemini Antigravity OAuth.',
      });
      setAntigravityBusy(false);
    }
  };

  const handleDisconnectAntigravityOAuth = async () => {
    setAntigravityBusy(true);
    setAntigravityNotice(null);
    try {
      const res = await fetch('/api/antigravity/oauth/connection', { method: 'DELETE' });
      if (res.ok) {
        setAntigravityNotice({
          kind: 'ok',
          text: 'Disconnected Google Gemini Antigravity account and wiped encrypted tokens.',
        });
        await loadBackendData();
      }
    } finally {
      setAntigravityBusy(false);
    }
  };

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
        maxWritesPerHour: Math.max(1, Math.min(5000, maxWritesPerHour || 120)),
        requireApprovalForDestructive: requireApproval,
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
          ...(providerType === 'gemini_antigravity' || issuedCreds?.providerType === 'gemini_antigravity'
            ? {
                provider: 'google-gemini-antigravity',
                oauthDiscovery: `${origin}/.well-known/oauth-authorization-server`,
                registryLlmsTxt: `${origin}/api/registry/llms.txt`,
              }
            : {}),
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
            Permissions &amp; MCP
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
            data-testid="settings-tab-automations"
            onClick={() => setTab('automations')}
            className={`flex items-center gap-2 rounded-md px-2.5 py-2 text-left text-xs font-medium whitespace-nowrap transition-colors ${
              tab === 'automations'
                ? 'bg-black/[0.08] text-[#37352F] dark:bg-white/[0.1] dark:text-white'
                : 'text-[#5A5852] hover:bg-black/[0.04] dark:text-[#A5A4A0] dark:hover:bg-white/[0.06]'
            }`}
          >
            <Zap className="h-4 w-4 shrink-0" />
            Automations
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
                  ? 'MCP & API OAuth (Antigravity, Claude, Codex, ChatGPT)'
                  : tab === 'routes'
                    ? 'Custom HTTP & Webhook Routing'
                    : tab === 'ai'
                      ? 'Privacy-First AI Provider Routing'
                      : tab === 'automations'
                        ? 'Low-Code Workspace Automations'
                        : 'End-to-End Encryption, CRDT & SQLite Sync'}
              </h2>
              <p className="text-xs text-[#787774] dark:text-[#9B9A97]">
                {tab === 'mcp'
                  ? 'Zero third-party SaaS connectors. Direct OAuth 2.0 PKCE & Streamable MCP JSON-RPC 2.0 on your own SQLite server.'
                  : tab === 'routes'
                    ? 'Expose programmable endpoints at /api/custom/:slug for automation scripts and AI agents.'
                    : tab === 'ai'
                      ? 'Route generate, summarize, rephrase, grammar, and SWE handoff triage to Codex, ChatGPT, Claude, or custom endpoints with client-side E2EE redaction.'
                      : tab === 'automations'
                        ? 'Define low-code IF / THEN triggers (status changes, block tags, schedules) and actions (move to board, Slack/webhook, archive row) without writing scripts.'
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
            {/* TAB 1: UNIFIED AGENT PERMISSIONS & MCP OAUTH */}
            {tab === 'mcp' && (
              <>
                <UnifiedPermissionsMatrix onActorsChanged={loadBackendData} />

                {/* Google Gemini Antigravity Direct Account OAuth 2.0 PKCE Card */}
                <div
                  data-testid="antigravity-oauth-card"
                  className="rounded-lg border border-black/[0.09] bg-[#FBFBFA] p-4 dark:border-white/[0.12] dark:bg-[#222222]"
                >
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <Sparkles className="h-4 w-4 text-[#2383E2]" />
                        <h3 className="text-xs font-semibold text-[#37352F] dark:text-white">
                          Google Gemini Antigravity — Direct Account OAuth (PKCE S256)
                        </h3>
                        <span
                          data-testid="antigravity-oauth-status"
                          className={`font-mono text-[11px] font-medium ${
                            antigravityStatus?.connected
                              ? 'text-emerald-700 dark:text-emerald-400'
                              : antigravityStatus?.configured
                                ? 'text-[#2383E2]'
                                : 'text-amber-700 dark:text-amber-400'
                          }`}
                        >
                          {antigravityStatus?.connected
                            ? '· Connected'
                            : antigravityStatus?.configured
                              ? '· Ready to authorize'
                              : '· Awaiting Google OAuth Client ID'}
                        </span>
                      </div>
                      <p className="mt-1 text-xs leading-relaxed text-[#5A5852] dark:text-[#A5A4A0]">
                        Authenticate your Google Gemini account directly so Folio can route AI writing, triage, and
                        Antigravity agent actions using encrypted OAuth access &amp; refresh tokens stored in SQLite.
                      </p>
                    </div>

                    <div className="flex shrink-0 flex-wrap items-center gap-2">
                      {antigravityStatus?.connected ? (
                        <>
                          <button
                            type="button"
                            onClick={handleConnectAntigravityOAuth}
                            disabled={antigravityBusy}
                            className="flex h-8 items-center gap-1.5 rounded-md border border-black/[0.12] px-2.5 text-xs font-medium text-[#37352F] hover:bg-black/[0.04] disabled:opacity-50 dark:border-white/[0.14] dark:text-[#E6E5E1] dark:hover:bg-white/[0.06]"
                          >
                            <RefreshCw className={`h-3.5 w-3.5 ${antigravityBusy ? 'animate-spin' : ''}`} />
                            Re-authorize
                          </button>
                          <button
                            type="button"
                            data-testid="antigravity-disconnect-btn"
                            onClick={handleDisconnectAntigravityOAuth}
                            disabled={antigravityBusy}
                            className="flex h-8 items-center gap-1.5 rounded-md border border-red-600/25 px-2.5 text-xs font-medium text-red-700 hover:bg-red-50 disabled:opacity-50 dark:border-red-500/30 dark:text-red-400 dark:hover:bg-red-950/40"
                          >
                            <LogOut className="h-3.5 w-3.5" />
                            Disconnect
                          </button>
                        </>
                      ) : (
                        <button
                          type="button"
                          data-testid="antigravity-connect-btn"
                          onClick={handleConnectAntigravityOAuth}
                          disabled={antigravityBusy}
                          className="flex h-8 items-center gap-1.5 rounded-md bg-[#2383E2] px-3 text-xs font-medium text-white hover:bg-[#1A73CC] disabled:opacity-50"
                        >
                          <ExternalLink className="h-3.5 w-3.5" />
                          {antigravityBusy ? 'Waiting for Google…' : 'Connect Google Gemini Account'}
                        </button>
                      )}
                    </div>
                  </div>

                  {antigravityStatus?.connected ? (
                    <div className="mt-3 grid grid-cols-1 gap-2 border-t border-black/[0.07] pt-3 text-xs sm:grid-cols-3 dark:border-white/[0.08]">
                      <div>
                        <div className="text-[11px] text-[#787774]">Authenticated Account</div>
                        <div className="mt-0.5 flex items-center gap-1.5 font-medium text-[#37352F] dark:text-white">
                          <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" />
                          <span className="truncate">{antigravityStatus.email || antigravityStatus.name}</span>
                        </div>
                      </div>
                      <div>
                        <div className="text-[11px] text-[#787774]">Token Storage &amp; Refresh</div>
                        <div className="mt-0.5 font-mono text-[11px] text-[#37352F] dark:text-[#E6E5E1]">
                          AES-256-GCM · {antigravityStatus.hasRefreshToken ? 'Auto-refresh active' : 'Session token'}
                        </div>
                      </div>
                      <div>
                        <div className="text-[11px] text-[#787774]">Granted Scopes</div>
                        <div className="mt-0.5 truncate font-mono text-[11px] text-[#5A5852] dark:text-[#A5A4A0]">
                          {antigravityStatus.scopes.length} scope(s) · AI Routing ready
                        </div>
                      </div>
                    </div>
                  ) : (
                    <div className="mt-3 space-y-2 border-t border-black/[0.07] pt-3 text-xs dark:border-white/[0.08]">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="text-[11px] text-[#787774]">
                          Authorized Redirect URI (add to your Google Cloud OAuth 2.0 Web Client):
                        </span>
                        <button
                          type="button"
                          data-testid="antigravity-copy-callback-btn"
                          onClick={() =>
                            copyText(
                              'ag_callback',
                              antigravityStatus?.callbackUrl || `${origin}/api/oauth/antigravity/callback`
                            )
                          }
                          className="flex items-center gap-1 rounded border border-black/[0.1] px-2 py-0.5 text-[11px] font-medium text-[#37352F] hover:bg-black/[0.04] dark:border-white/[0.12] dark:text-[#E6E5E1] dark:hover:bg-white/[0.06]"
                        >
                          {copiedId === 'ag_callback' ? (
                            <Check className="h-3 w-3 text-emerald-600" />
                          ) : (
                            <Copy className="h-3 w-3" />
                          )}
                          Copy Callback URL
                        </button>
                      </div>
                      <div
                        data-testid="antigravity-callback-url"
                        className="overflow-x-auto rounded border border-black/[0.07] bg-white px-2.5 py-1.5 font-mono text-[11px] text-[#37352F] dark:border-white/[0.08] dark:bg-[#191919] dark:text-[#E6E5E1]"
                      >
                        {antigravityStatus?.callbackUrl || `${origin}/api/oauth/antigravity/callback`}
                      </div>
                      {!antigravityStatus?.configured && (
                        <p className="text-[11px] leading-relaxed text-[#787774] dark:text-[#9B9A97]">
                          Configure{' '}
                          <code className="font-mono text-[#37352F] dark:text-[#E6E5E1]">
                            GOOGLE_ANTIGRAVITY_CLIENT_ID
                          </code>{' '}
                          and{' '}
                          <code className="font-mono text-[#37352F] dark:text-[#E6E5E1]">
                            GOOGLE_ANTIGRAVITY_CLIENT_SECRET
                          </code>{' '}
                          in your server environment to enable the live Google consent popup. You can still issue
                          inbound MCP tokens for Antigravity agents below right now.
                        </p>
                      )}
                    </div>
                  )}

                  {antigravityNotice && (
                    <div
                      data-testid="antigravity-oauth-notice"
                      className={`mt-3 rounded border px-3 py-2 text-xs ${
                        antigravityNotice.kind === 'ok'
                          ? 'border-emerald-600/25 bg-emerald-50/70 text-emerald-800 dark:border-emerald-500/30 dark:bg-emerald-950/30 dark:text-emerald-300'
                          : 'border-amber-600/25 bg-amber-50/70 text-amber-900 dark:border-amber-500/30 dark:bg-amber-950/30 dark:text-amber-300'
                      }`}
                    >
                      {antigravityNotice.text}
                    </div>
                  )}
                </div>

                <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-5">
                  {PROVIDER_PRESETS.map((preset) => (
                    <button
                      key={preset.type}
                      type="button"
                      data-testid={`oauth-preset-${preset.type}`}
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
                    Register OAuth 2.0 Client, MCP Guardrails &amp; Scoped Bearer Token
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
                  <div className="mt-3 grid grid-cols-1 gap-3 border-t border-black/[0.06] pt-3 sm:grid-cols-2 dark:border-white/[0.08]">
                    <div className="flex items-center gap-2">
                      <label className="text-xs text-[#787774]">Max MCP writes / hour:</label>
                      <input
                        type="number"
                        min={1}
                        max={5000}
                        value={maxWritesPerHour}
                        onChange={(e) => setMaxWritesPerHour(Number(e.target.value) || 120)}
                        className="h-7 w-20 rounded border border-black/[0.12] bg-transparent px-2 font-mono text-xs dark:border-white/[0.14]"
                      />
                    </div>
                    <label className="flex cursor-pointer items-center gap-2 text-xs text-[#5A5852] dark:text-[#C4C3BE]">
                      <input
                        type="checkbox"
                        checked={requireApproval}
                        onChange={(e) => setRequireApproval(e.target.checked)}
                        className="h-3.5 w-3.5 accent-[#2383E2]"
                      />
                      <span>Require human approval for destructive MCP ops</span>
                    </label>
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
                              {c.clientId} · {c.scopes.join(', ')} · cap {c.maxWritesPerHour || 120}/hr
                              {c.requireApprovalForDestructive !== false ? ' · approval-gated' : ''}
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
                              <option value="antigravity">Google Gemini Antigravity (OAuth)</option>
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
                      {onRotateVaultKey && (
                        <button
                          type="button"
                          disabled={rotatingKey}
                          onClick={async () => {
                            setRotatingKey(true);
                            setRotateFeedback('');
                            const res = await onRotateVaultKey();
                            setRotatingKey(false);
                            if (res.ok) {
                              setShowRecoveryKey(true);
                              setRotateFeedback(
                                `Rotated to Vault Key v${res.keyVersion} & re-encrypted all pages. Save your new Recovery Key!`
                              );
                              await loadBackendData();
                            } else {
                              setRotateFeedback(res.error || 'Key rotation failed.');
                            }
                          }}
                          className="flex h-8 items-center gap-1 rounded-md border border-black/[0.12] px-2.5 text-xs font-medium hover:bg-black/[0.04] disabled:opacity-50 dark:border-white/[0.14] dark:hover:bg-white/[0.06]"
                        >
                          <RefreshCw className="h-3.5 w-3.5" />
                          {rotatingKey ? 'Rotating...' : 'Rotate Master Key'}
                        </button>
                      )}
                    </div>
                    {rotateFeedback && (
                      <div className="mt-2 text-[11px] text-[#0F7B6C] dark:text-[#4DAA95]">{rotateFeedback}</div>
                    )}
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

            {/* TAB 4: LOW-CODE AUTOMATIONS */}
            {tab === 'automations' && (
              <div className="space-y-5">
                <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-black/[0.08] bg-[#FBFBFA] p-4 dark:border-white/[0.1] dark:bg-[#242424]">
                  <div>
                    <div className="text-xs font-semibold text-[#37352F] dark:text-white">
                      Need multi-step chains with wait gates and drag-and-drop?
                    </div>
                    <p className="mt-0.5 text-[11.5px] text-[#787774] dark:text-[#9B9A97]">
                      All rules created here sync directly with the visual Workflow Builder and Board Clerk engine.
                    </p>
                  </div>
                  {onOpenWorkflowBuilder && (
                    <button
                      type="button"
                      data-testid="settings-open-builder-btn"
                      onClick={onOpenWorkflowBuilder}
                      className="flex h-8 shrink-0 items-center gap-1.5 rounded-md border border-black/[0.12] bg-white px-3 text-xs font-medium whitespace-nowrap text-[#37352F] hover:bg-black/[0.04] dark:border-white/[0.14] dark:bg-[#1E1E1E] dark:text-white"
                    >
                      <Workflow className="h-3.5 w-3.5 text-[#2383E2]" />
                      Open Visual Workflow Builder
                    </button>
                  )}
                </div>

                {autoNotice && (
                  <div
                    data-testid="settings-auto-notice"
                    className={`rounded-md border px-3.5 py-2 text-xs ${
                      autoNotice.kind === 'ok'
                        ? 'border-emerald-500/30 bg-emerald-500/[0.07] text-emerald-800 dark:text-emerald-300'
                        : 'border-red-500/30 bg-red-500/[0.07] text-red-700 dark:text-red-300'
                    }`}
                  >
                    {autoNotice.text}
                  </div>
                )}

                {/* Low-Code IF / THEN Creator */}
                <form
                  onSubmit={handleCreateAutomation}
                  className="space-y-4 rounded-lg border border-black/[0.09] bg-white p-4 dark:border-white/[0.1] dark:bg-[#202020]"
                >
                  <div className="flex items-center justify-between border-b border-black/[0.06] pb-2.5 dark:border-white/[0.08]">
                    <h3 className="text-xs font-semibold text-[#37352F] dark:text-white">
                      Create Low-Code Automation Rule
                    </h3>
                    <span className="font-mono text-[10.5px] text-[#787774]">
                      IF Trigger → THEN Action
                    </span>
                  </div>

                  <div>
                    <label className="mb-1 block text-[11px] font-medium text-[#787774]">
                      Rule Name
                    </label>
                    <input
                      type="text"
                      required
                      data-testid="settings-auto-name"
                      value={autoName}
                      onChange={(e) => setAutoName(e.target.value)}
                      placeholder="e.g. Route #urgent blocks to CI & Blockers"
                      className="h-8 w-full rounded-md border border-black/[0.12] bg-white px-2.5 text-xs dark:border-white/[0.14] dark:bg-[#191919]"
                    />
                  </div>

                  {/* WHEN (Trigger) */}
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <div>
                      <label className="mb-1 block text-[11px] font-medium text-[#2383E2]">
                        WHEN (Trigger Event)
                      </label>
                      <select
                        data-testid="settings-auto-trigger"
                        value={autoTrigger}
                        onChange={(e) =>
                          setAutoTrigger(
                            e.target.value as
                              | 'status.changed'
                              | 'block.tagged'
                              | 'schedule.interval'
                              | 'thread.blocked'
                              | 'github.pr_merged'
                          )
                        }
                        className="h-8 w-full rounded-md border border-black/[0.12] bg-white px-2.5 text-xs dark:border-white/[0.14] dark:bg-[#191919]"
                      >
                        <option value="status.changed">When status changes to...</option>
                        <option value="block.tagged">When block added with tag...</option>
                        <option value="schedule.interval">Scheduled inactivity check...</option>
                        <option value="thread.blocked">When agent thread is blocked</option>
                        <option value="github.pr_merged">When GitHub PR is merged</option>
                      </select>
                    </div>

                    <div>
                      {autoTrigger === 'status.changed' && (
                        <>
                          <label className="mb-1 block text-[11px] font-medium text-[#787774]">
                            Target Status (X)
                          </label>
                          <select
                            data-testid="settings-auto-status"
                            value={autoTargetStatus}
                            onChange={(e) => setAutoTargetStatus(e.target.value)}
                            className="h-8 w-full rounded-md border border-black/[0.12] bg-white px-2.5 text-xs dark:border-white/[0.14] dark:bg-[#191919]"
                          >
                            <option value="open">Open</option>
                            <option value="claimed">Claimed</option>
                            <option value="blocked">Blocked</option>
                            <option value="resolved">Resolved</option>
                          </select>
                        </>
                      )}

                      {autoTrigger === 'block.tagged' && (
                        <>
                          <label className="mb-1 block text-[11px] font-medium text-[#787774]">
                            Block Tag (Y)
                          </label>
                          <input
                            type="text"
                            data-testid="settings-auto-tag"
                            value={autoBlockTag}
                            onChange={(e) => setAutoBlockTag(e.target.value)}
                            placeholder="urgent"
                            className="h-8 w-full rounded-md border border-black/[0.12] bg-white px-2.5 text-xs dark:border-white/[0.14] dark:bg-[#191919]"
                          />
                        </>
                      )}

                      {autoTrigger === 'schedule.interval' && (
                        <>
                          <label className="mb-1 block text-[11px] font-medium text-[#787774]">
                            Interval (minutes)
                          </label>
                          <input
                            type="number"
                            min={5}
                            max={1440}
                            value={autoIntervalMins}
                            onChange={(e) =>
                              setAutoIntervalMins(Math.max(5, Number(e.target.value) || 60))
                            }
                            className="h-8 w-full rounded-md border border-black/[0.12] bg-white px-2.5 font-mono text-xs tabular-nums dark:border-white/[0.14] dark:bg-[#191919]"
                          />
                        </>
                      )}

                      {(autoTrigger === 'thread.blocked' || autoTrigger === 'github.pr_merged') && (
                        <div className="flex h-full items-end pb-1.5 text-[11px] text-[#787774]">
                          Fires immediately on matching workspace event.
                        </div>
                      )}
                    </div>
                  </div>

                  {/* THEN (Action) */}
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <div>
                      <label className="mb-1 block text-[11px] font-medium text-emerald-700 dark:text-emerald-400">
                        THEN (Action)
                      </label>
                      <select
                        data-testid="settings-auto-action"
                        value={autoAction}
                        onChange={(e) =>
                          setAutoAction(
                            e.target.value as
                              | 'move_to_board'
                              | 'notify_webhook'
                              | 'archive_row'
                              | 'cleanup_inactive_rows'
                              | 'post_system_comment'
                          )
                        }
                        className="h-8 w-full rounded-md border border-black/[0.12] bg-white px-2.5 text-xs dark:border-white/[0.14] dark:bg-[#191919]"
                      >
                        <option value="move_to_board">Move to board / channel</option>
                        <option value="notify_webhook">Notify Slack / Webhook</option>
                        <option value="archive_row">Archive row (verbatim backup)</option>
                        <option value="cleanup_inactive_rows">Cleanup inactive rows (Clerk)</option>
                        <option value="post_system_comment">Post automated note</option>
                      </select>
                    </div>

                    <div>
                      {autoAction === 'move_to_board' && (
                        <>
                          <label className="mb-1 block text-[11px] font-medium text-[#787774]">
                            Destination Board
                          </label>
                          <select
                            data-testid="settings-auto-board"
                            value={autoTargetBoard}
                            onChange={(e) => setAutoTargetBoard(e.target.value)}
                            className="h-8 w-full rounded-md border border-black/[0.12] bg-white px-2.5 text-xs dark:border-white/[0.14] dark:bg-[#191919]"
                          >
                            {boardChannels.length > 0 ? (
                              boardChannels.map((ch) => (
                                <option key={ch.id} value={ch.slug}>
                                  #{ch.slug} ({ch.name})
                                </option>
                              ))
                            ) : (
                              <>
                                <option value="ci-and-blockers">#ci-and-blockers</option>
                                <option value="handoffs">#handoffs</option>
                              </>
                            )}
                          </select>
                        </>
                      )}

                      {autoAction === 'notify_webhook' && (
                        <>
                          <label className="mb-1 block text-[11px] font-medium text-[#787774]">
                            Slack / Webhook HTTPS URL
                          </label>
                          <input
                            type="url"
                            data-testid="settings-auto-webhook"
                            value={autoWebhookUrl}
                            onChange={(e) => setAutoWebhookUrl(e.target.value)}
                            placeholder="https://hooks.slack.com/services/..."
                            className="h-8 w-full rounded-md border border-black/[0.12] bg-white px-2.5 font-mono text-xs dark:border-white/[0.14] dark:bg-[#191919]"
                          />
                        </>
                      )}

                      {autoAction === 'post_system_comment' && (
                        <>
                          <label className="mb-1 block text-[11px] font-medium text-[#787774]">
                            Automated Note Text
                          </label>
                          <input
                            type="text"
                            value={autoCommentBody}
                            onChange={(e) => setAutoCommentBody(e.target.value)}
                            className="h-8 w-full rounded-md border border-black/[0.12] bg-white px-2.5 text-xs dark:border-white/[0.14] dark:bg-[#191919]"
                          />
                        </>
                      )}

                      {(autoAction === 'archive_row' || autoAction === 'cleanup_inactive_rows') && (
                        <div className="flex h-full items-end pb-1.5 text-[11px] text-[#787774]">
                          Standing contracts protected · SHA-256 verbatim backup first.
                        </div>
                      )}
                    </div>
                  </div>

                  {/* Optional Hold Gate */}
                  <div className="flex flex-wrap items-center justify-between gap-3 border-t border-black/[0.06] pt-3 dark:border-white/[0.08]">
                    <label className="flex items-center gap-2 text-xs text-[#37352F] dark:text-[#E6E5E1]">
                      <input
                        type="checkbox"
                        checked={autoWaitEnabled}
                        onChange={(e) => setAutoWaitEnabled(e.target.checked)}
                      />
                      <span>Hold before running action:</span>
                      <input
                        type="number"
                        min={1}
                        max={168}
                        disabled={!autoWaitEnabled}
                        value={autoWaitHours}
                        onChange={(e) =>
                          setAutoWaitHours(Math.max(1, Number(e.target.value) || 6))
                        }
                        className="h-7 w-16 rounded border border-black/[0.12] bg-white px-2 font-mono text-xs tabular-nums disabled:opacity-40 dark:border-white/[0.14] dark:bg-[#191919]"
                      />
                      <span className="text-[#787774]">hours (30m edit cooldown)</span>
                    </label>

                    <button
                      type="submit"
                      data-testid="settings-add-automation-btn"
                      disabled={autoBusy}
                      className="flex h-8 items-center gap-1.5 rounded-md bg-[#2383E2] px-3.5 text-xs font-medium whitespace-nowrap text-white hover:bg-[#1A73CC] disabled:opacity-50"
                    >
                      <Plus className="h-3.5 w-3.5" />
                      Create Automation
                    </button>
                  </div>
                </form>

                {/* Active Workspace Automations List */}
                <div className="rounded-lg border border-black/[0.08] bg-white dark:border-white/[0.1] dark:bg-[#202020]">
                  <div className="flex items-center justify-between border-b border-black/[0.07] px-4 py-2.5 dark:border-white/[0.08]">
                    <span className="text-xs font-semibold text-[#37352F] dark:text-white">
                      Active Workspace Automations ({automationRules.length})
                    </span>
                    <button
                      type="button"
                      onClick={() => void loadBackendData()}
                      className="text-xs text-[#2383E2] hover:underline"
                    >
                      Refresh
                    </button>
                  </div>

                  {automationRules.length === 0 ? (
                    <div className="px-4 py-6 text-center text-xs text-[#787774]">
                      No automation rules yet. Create one above or open the Visual Workflow Builder.
                    </div>
                  ) : (
                    <div className="divide-y divide-black/[0.06] dark:divide-white/[0.07]">
                      {automationRules.map((rule) => (
                        <div
                          key={rule.id}
                          data-testid={`settings-auto-row-${rule.id}`}
                          className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 text-xs"
                        >
                          <div className="min-w-0 flex-1">
                            <div className="truncate font-semibold text-[#37352F] dark:text-white">
                              {rule.name}
                            </div>
                            <div className="mt-0.5 truncate font-mono text-[10.5px] text-[#787774]">
                              {rule.eventType} · {rule.actions.map((a) => a.type).join(' → ')} ·{' '}
                              <span className="tabular-nums">{rule.runCount} runs</span>
                            </div>
                            {rule.description && (
                              <p className="mt-0.5 truncate text-[11px] text-[#787774] dark:text-[#9B9A97]">
                                {rule.description}
                              </p>
                            )}
                          </div>

                          <div className="flex shrink-0 items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => void handleToggleAutomation(rule)}
                              className={`rounded-md border px-2.5 py-1 text-[11px] font-medium whitespace-nowrap ${
                                rule.enabled
                                  ? 'border-emerald-500/30 text-emerald-700 hover:bg-emerald-500/[0.06] dark:text-emerald-400'
                                  : 'border-black/[0.12] text-[#787774] hover:bg-black/[0.04] dark:border-white/[0.14]'
                              }`}
                            >
                              {rule.enabled ? 'Active' : 'Paused'}
                            </button>
                            <button
                              type="button"
                              data-testid={`settings-auto-test-${rule.id}`}
                              disabled={autoTestingId === rule.id}
                              onClick={() => void handleTestAutomation(rule.id)}
                              className="flex items-center gap-1 rounded-md border border-black/[0.12] px-2.5 py-1 text-[11px] font-medium whitespace-nowrap text-[#37352F] hover:bg-black/[0.04] disabled:opacity-50 dark:border-white/[0.14] dark:text-[#E6E5E1]"
                            >
                              <Play className="h-3 w-3 text-[#2383E2]" />
                              Test
                            </button>
                            <button
                              type="button"
                              aria-label={`Delete ${rule.name}`}
                              onClick={() => void handleDeleteAutomation(rule.id)}
                              className="rounded p-1 text-[#787774] hover:bg-red-500/10 hover:text-red-600"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
