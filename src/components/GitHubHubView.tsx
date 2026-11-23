import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  Bot,
  Check,
  CheckCircle2,
  CircleDot,
  Copy,
  ExternalLink,
  GitBranch,
  GitMerge,
  GitPullRequest,
  KeyRound,
  Link2,
  Loader2,
  Lock,
  Play,
  Plus,
  RefreshCw,
  Save,
  Shield,
  Tag,
  Terminal,
  Trash2,
  Workflow,
  XCircle,
} from 'lucide-react';
import type {
  ConnectorSyncDirection,
  FolioReleaseRecord,
  FolioWorkflowRecord,
  FolioWorkflowRunRecord,
  GitHubConnectionStatus,
  GitHubRemoteRepo,
  GitHubRepoConnectorRecord,
  GitHubTrackedItemRecord,
  NotionPage,
  SecretScope,
  WorkspaceSecretRecord,
} from '../types/notion';
import { parseUnifiedDiff } from '../lib/folioActions';

interface GitHubHubViewProps {
  pages: Record<string, NotionPage>;
  displayName: string;
  onHandOffItemToAgents: (item: GitHubTrackedItemRecord) => Promise<void>;
  onOpenAgentBoard?: () => void;
}

type HubTab = 'connectors' | 'actions' | 'prs' | 'releases' | 'secrets';

const DEFAULT_NEW_WORKFLOW_YAML = `name: Custom GitHub-Folio Sync Action
on: [push, pull_request, workflow_dispatch]
jobs:
  sync:
    steps:
      - name: Sync GitHub Issues & PRs
        uses: folio/sync-github-issues@v1
        with:
          channel: backend-architecture
          state: open
      - name: Run Workspace Quality Gate
        uses: folio/quality-gate@v1
        with:
          max_critical_blockers: "3"`;

export function GitHubHubView({
  pages,
  displayName,
  onHandOffItemToAgents,
  onOpenAgentBoard,
}: GitHubHubViewProps) {
  const [activeTab, setActiveTab] = useState<HubTab>('connectors');
  const [loading, setLoading] = useState(true);
  const [notice, setNotice] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);

  // Data state
  const [ghStatus, setGhStatus] = useState<GitHubConnectionStatus | null>(null);
  const [remoteRepos, setRemoteRepos] = useState<GitHubRemoteRepo[]>([]);
  const [connectors, setConnectors] = useState<GitHubRepoConnectorRecord[]>([]);
  const [workflows, setWorkflows] = useState<FolioWorkflowRecord[]>([]);
  const [runs, setRuns] = useState<FolioWorkflowRunRecord[]>([]);
  const [items, setItems] = useState<GitHubTrackedItemRecord[]>([]);
  const [releases, setReleases] = useState<FolioReleaseRecord[]>([]);
  const [secrets, setSecrets] = useState<WorkspaceSecretRecord[]>([]);

  // Connector Form
  const [connOwner, setConnOwner] = useState('');
  const [connRepo, setConnRepo] = useState('');
  const [connBranch, setConnBranch] = useState('main');
  const [connDirection, setConnDirection] = useState<ConnectorSyncDirection>('bidirectional');
  const [connDocsPath, setConnDocsPath] = useState('docs/folio');
  const [connChannel, setConnChannel] = useState('backend-architecture');
  const [connTargetPageId, setConnTargetPageId] = useState('');
  const [webhookSecretOnce, setWebhookSecretOnce] = useState<string | null>(null);
  const [syncingId, setSyncingId] = useState<string | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  // Actions / Workflows state
  const [selectedWorkflowId, setSelectedWorkflowId] = useState<string | null>(null);
  const [yamlDraft, setYamlDraft] = useState('');
  const [wfNameDraft, setWfNameDraft] = useState('');
  const [wfDescDraft, setWfDescDraft] = useState('');
  const [creatingWorkflow, setCreatingWorkflow] = useState(false);
  const [dispatchingId, setDispatchingId] = useState<string | null>(null);
  const [expandedRunId, setExpandedRunId] = useState<string | null>(null);

  // PRs & Issues state
  const [itemKindFilter, setItemKindFilter] = useState<'all' | 'pull_request' | 'issue'>('all');
  const [selectedItemId, setSelectedItemId] = useState<string | null>(null);
  const [showNewItemForm, setShowNewItemForm] = useState(false);
  const [newItemKind, setNewItemKind] = useState<'pull_request' | 'issue'>('pull_request');
  const [newItemTitle, setNewItemTitle] = useState('');
  const [newItemBranch, setNewItemBranch] = useState('');
  const [newItemLabels, setNewItemLabels] = useState('enhancement, folio-sync');
  const [newItemBody, setNewItemBody] = useState('');
  const [newItemDiff, setNewItemDiff] = useState('');
  const [reviewCommentBody, setReviewCommentBody] = useState('');

  // Releases state
  const [relTag, setRelTag] = useState('');
  const [relTitle, setRelTitle] = useState('');
  const [relBranch, setRelBranch] = useState('main');
  const [relBody, setRelBody] = useState('');
  const [relPrerelease, setRelPrerelease] = useState(false);
  const [relAutoNotes, setRelAutoNotes] = useState(true);

  // Secrets state
  const [secretScopeFilter, setSecretScopeFilter] = useState<'all' | SecretScope>('all');
  const [secScope, setSecScope] = useState<SecretScope>('workspace');
  const [secScopeId, setSecScopeId] = useState('default');
  const [secName, setSecName] = useState('');
  const [secValue, setSecValue] = useState('');
  const [secDesc, setSecDesc] = useState('');

  const flash = useCallback((kind: 'ok' | 'err', text: string) => {
    setNotice({ kind, text });
    setTimeout(() => {
      setNotice((cur) => (cur?.text === text ? null : cur));
    }, 4500);
  }, []);

  const copyText = (key: string, text: string) => {
    navigator.clipboard?.writeText(text);
    setCopiedKey(key);
    setTimeout(() => setCopiedKey((c) => (c === key ? null : c)), 1600);
  };

  const loadAll = useCallback(async () => {
    try {
      const [sRes, cRes, wRes, rRes, iRes, relRes, secRes] = await Promise.all([
        fetch('/api/github/status'),
        fetch('/api/github/connectors'),
        fetch('/api/workflows'),
        fetch('/api/workflows/runs'),
        fetch('/api/github/items'),
        fetch('/api/github/releases'),
        fetch('/api/secrets'),
      ]);

      if (sRes.ok) {
        const d = await sRes.json();
        setGhStatus(d.status ?? null);
        if (d.status?.connected) {
          fetch('/api/github/repos')
            .then((rr) => (rr.ok ? rr.json() : null))
            .then((rd) => {
              if (Array.isArray(rd?.repos)) setRemoteRepos(rd.repos);
            })
            .catch(() => null);
        } else {
          setRemoteRepos([]);
        }
      }
      if (cRes.ok) {
        const d = await cRes.json();
        setConnectors(d.connectors ?? []);
      }
      if (wRes.ok) {
        const d = await wRes.json();
        const wfList: FolioWorkflowRecord[] = d.workflows ?? [];
        setWorkflows(wfList);
        setSelectedWorkflowId((cur) => {
          if (cur && wfList.some((w) => w.id === cur)) return cur;
          return wfList[0]?.id ?? null;
        });
      }
      if (rRes.ok) {
        const d = await rRes.json();
        const runList: FolioWorkflowRunRecord[] = d.runs ?? [];
        setRuns(runList);
        setExpandedRunId((cur) => cur || runList[0]?.id || null);
      }
      if (iRes.ok) {
        const d = await iRes.json();
        const list: GitHubTrackedItemRecord[] = d.items ?? [];
        setItems(list);
        setSelectedItemId((cur) => {
          if (cur && list.some((it) => it.id === cur)) return cur;
          return list[0]?.id ?? null;
        });
      }
      if (relRes.ok) {
        const d = await relRes.json();
        setReleases(d.releases ?? []);
      }
      if (secRes.ok) {
        const d = await secRes.json();
        setSecrets(d.secrets ?? []);
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  // Listen for GitHub OAuth popup completion via postMessage
  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      if (event.origin !== window.location.origin) return;
      if (event.data?.provider !== 'github') return;
      if (event.data?.type === 'OAUTH_AUTH_SUCCESS') {
        flash('ok', `Connected GitHub account${event.data.login ? ` @${event.data.login}` : ''}.`);
        void loadAll();
      } else if (event.data?.type === 'OAUTH_AUTH_ERROR') {
        flash('err', String(event.data.error || 'GitHub OAuth failed.'));
      }
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, [flash, loadAll]);

  // Sync YAML draft whenever selected workflow changes
  const selectedWorkflow = useMemo(
    () => workflows.find((w) => w.id === selectedWorkflowId) ?? null,
    [workflows, selectedWorkflowId]
  );

  useEffect(() => {
    if (creatingWorkflow) return;
    if (selectedWorkflow) {
      setWfNameDraft(selectedWorkflow.name);
      setWfDescDraft(selectedWorkflow.description);
      setYamlDraft(selectedWorkflow.yamlSource);
    }
  }, [selectedWorkflow, creatingWorkflow]);

  const databasePages = useMemo(
    () => Object.values(pages).filter((p) => !p.isTrashed && (p.pageType === 'database' || Boolean(p.database))),
    [pages]
  );

  const nonTrashedPages = useMemo(
    () => Object.values(pages).filter((p) => !p.isTrashed),
    [pages]
  );

  // Handlers
  const handleConnectGitHubOAuth = async () => {
    try {
      const res = await fetch('/api/github/oauth/url');
      const data = await res.json();
      if (!res.ok || !data.url) {
        flash('err', data.error || 'GitHub OAuth credentials are not configured yet.');
        return;
      }
      const popup = window.open(data.url, 'folio_github_oauth', 'width=620,height=720');
      if (!popup) {
        flash('err', 'Popup was blocked by your browser. Allow popups for this site and click Connect again.');
      }
    } catch {
      flash('err', 'Network error initializing GitHub OAuth.');
    }
  };

  const handleDisconnectGitHub = async () => {
    await fetch('/api/github/connection', { method: 'DELETE' });
    flash('ok', 'Disconnected GitHub OAuth account.');
    await loadAll();
  };

  const handleCreateConnector = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!connOwner.trim() || !connRepo.trim()) return;
    const res = await fetch('/api/github/connectors', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        owner: connOwner.trim(),
        repo: connRepo.trim(),
        branch: connBranch.trim() || 'main',
        direction: connDirection,
        docsPath: connDocsPath.trim() || 'docs/folio',
        targetChannelSlug: connChannel,
        targetPageId: connTargetPageId || null,
        syncIssues: true,
        syncPullRequests: true,
        syncMarkdownDocs: true,
      }),
    });
    const data = await res.json();
    if (!res.ok) {
      flash('err', data.error || 'Unable to create repository connector.');
      return;
    }
    setWebhookSecretOnce(data.webhookSecretOnce || null);
    setConnOwner('');
    setConnRepo('');
    flash('ok', `Added repository connector ${data.connector.owner}/${data.connector.repo}.`);
    await loadAll();
  };

  const handleSyncConnector = async (id: string) => {
    setSyncingId(id);
    try {
      const res = await fetch(`/api/github/connectors/${id}/sync`, { method: 'POST' });
      const data = await res.json();
      if (res.ok && data.result) {
        flash('ok', data.result.summary);
        await loadAll();
      } else {
        flash('err', data.error || 'Sync failed.');
      }
    } finally {
      setSyncingId(null);
    }
  };

  const handleDeleteConnector = async (id: string) => {
    await fetch(`/api/github/connectors/${id}`, { method: 'DELETE' });
    await loadAll();
  };

  const handleSaveWorkflow = async () => {
    if (!wfNameDraft.trim() || !yamlDraft.trim()) return;
    if (creatingWorkflow || !selectedWorkflow) {
      const res = await fetch('/api/workflows', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: wfNameDraft.trim(),
          description: wfDescDraft.trim(),
          yamlSource: yamlDraft,
          enabled: true,
        }),
      });
      const data = await res.json();
      if (res.ok) {
        setCreatingWorkflow(false);
        setSelectedWorkflowId(data.id);
        flash('ok', `Created workflow "${wfNameDraft.trim()}".`);
        await loadAll();
      } else {
        flash('err', data.error || 'Unable to create workflow.');
      }
    } else {
      const res = await fetch(`/api/workflows/${selectedWorkflow.id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: wfNameDraft.trim(),
          description: wfDescDraft.trim(),
          yamlSource: yamlDraft,
        }),
      });
      if (res.ok) {
        flash('ok', `Saved workflow YAML for "${wfNameDraft.trim()}".`);
        await loadAll();
      }
    }
  };

  const handleDispatchWorkflow = async (workflowId: string) => {
    setDispatchingId(workflowId);
    try {
      const res = await fetch(`/api/workflows/${workflowId}/dispatch`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          triggerEvent: 'workflow_dispatch',
          actor: displayName || 'workspace-user',
        }),
      });
      const data = await res.json();
      if (res.ok && data.run) {
        setExpandedRunId(data.run.id);
        flash('ok', `Workflow finished (${data.run.conclusion}): ${data.run.summary}`);
        await loadAll();
      } else {
        flash('err', data.error || 'Workflow dispatch failed.');
      }
    } finally {
      setDispatchingId(null);
    }
  };

  const handleDeleteWorkflow = async (id: string) => {
    await fetch(`/api/workflows/${id}`, { method: 'DELETE' });
    setSelectedWorkflowId(null);
    await loadAll();
  };

  const handleCreateItem = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newItemTitle.trim()) return;
    const res = await fetch('/api/github/items', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        kind: newItemKind,
        title: newItemTitle.trim(),
        bodyMarkdown: newItemBody.trim(),
        author: displayName || 'human-lead',
        labels: newItemLabels.split(',').map((s) => s.trim()).filter(Boolean),
        headBranch: newItemBranch.trim() || null,
        baseBranch: 'main',
        diffText: newItemDiff.trim() || null,
      }),
    });
    const data = await res.json();
    if (res.ok) {
      setShowNewItemForm(false);
      setNewItemTitle('');
      setNewItemBranch('');
      setNewItemBody('');
      setNewItemDiff('');
      setSelectedItemId(data.id);
      flash('ok', `Opened ${newItemKind === 'pull_request' ? 'Pull Request' : 'Issue'} #${data.number}.`);
      await loadAll();
    }
  };

  const handleUpdateItem = async (
    id: string,
    patch: Partial<Pick<GitHubTrackedItemRecord, 'state' | 'reviewState' | 'checksStatus'>>
  ) => {
    const res = await fetch(`/api/github/items/${id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(patch),
    });
    if (res.ok) {
      flash('ok', 'Updated item state.');
      await loadAll();
    }
  };

  const handlePostReviewComment = async (e: React.FormEvent, itemId: string) => {
    e.preventDefault();
    if (!reviewCommentBody.trim()) return;
    const res = await fetch(`/api/github/items/${itemId}/comments`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        author: displayName || 'human-lead',
        body: reviewCommentBody.trim(),
      }),
    });
    if (res.ok) {
      setReviewCommentBody('');
      await loadAll();
    }
  };

  const handleCreateRelease = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!relTag.trim() || !relTitle.trim()) return;
    const res = await fetch('/api/github/releases', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        tagName: relTag.trim(),
        title: relTitle.trim(),
        bodyMarkdown: relBody.trim(),
        targetBranch: relBranch.trim() || 'main',
        isPrerelease: relPrerelease,
        autoGenerateNotes: relAutoNotes,
      }),
    });
    const data = await res.json();
    if (res.ok) {
      setRelTag('');
      setRelTitle('');
      setRelBody('');
      flash('ok', `Published release ${data.release.tagName}.`);
      await loadAll();
    } else {
      flash('err', data.error || 'Unable to publish release.');
    }
  };

  const handleUpsertSecret = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!secName.trim() || !secValue.trim()) return;
    const res = await fetch('/api/secrets', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        scope: secScope,
        scopeId: secScope === 'workspace' ? 'default' : secScopeId,
        name: secName.trim().toUpperCase(),
        value: secValue,
        description: secDesc.trim(),
      }),
    });
    const data = await res.json();
    if (res.ok) {
      setSecName('');
      setSecValue('');
      setSecDesc('');
      flash('ok', `Encrypted and stored secret ${data.secret.name} (AES-256-GCM).`);
      await loadAll();
    } else {
      flash('err', data.error || 'Invalid secret configuration.');
    }
  };

  const handleDeleteSecret = async (id: string) => {
    await fetch(`/api/secrets/${id}`, { method: 'DELETE' });
    flash('ok', 'Secret permanently deleted.');
    await loadAll();
  };

  const filteredItems = useMemo(
    () => items.filter((it) => itemKindFilter === 'all' || it.kind === itemKindFilter),
    [items, itemKindFilter]
  );

  const selectedItem = useMemo(
    () => filteredItems.find((it) => it.id === selectedItemId) ?? filteredItems[0] ?? null,
    [filteredItems, selectedItemId]
  );

  const parsedDiff = useMemo(
    () => (selectedItem?.diffText ? parseUnifiedDiff(selectedItem.diffText) : []),
    [selectedItem]
  );

  const filteredSecrets = useMemo(
    () => secrets.filter((s) => secretScopeFilter === 'all' || s.scope === secretScopeFilter),
    [secrets, secretScopeFilter]
  );

  const webhookEndpoint = useMemo(() => {
    if (ghStatus?.callbackUrl) {
      try {
        return `${new URL(ghStatus.callbackUrl).origin}/api/github/webhook`;
      } catch {
        // Fallback below
      }
    }
    return typeof window !== 'undefined'
      ? `${window.location.origin}/api/github/webhook`
      : 'http://localhost:3000/api/github/webhook';
  }, [ghStatus?.callbackUrl]);

  const tabs: Array<{ id: HubTab; label: string; icon: React.ReactNode; count?: number }> = [
    { id: 'connectors', label: 'GitHub OAuth & Connectors', icon: <Link2 className="h-3.5 w-3.5" />, count: connectors.length },
    { id: 'actions', label: 'Actions & Workflows', icon: <Workflow className="h-3.5 w-3.5" />, count: workflows.length },
    { id: 'prs', label: 'Issues & Pull Requests', icon: <GitPullRequest className="h-3.5 w-3.5" />, count: items.filter((i) => i.state === 'open').length },
    { id: 'releases', label: 'Releases & Tags', icon: <Tag className="h-3.5 w-3.5" />, count: releases.length },
    { id: 'secrets', label: 'Encrypted Secrets', icon: <KeyRound className="h-3.5 w-3.5" />, count: secrets.length },
  ];

  return (
    <div
      data-testid="github-hub-view"
      className="flex h-full flex-col overflow-hidden bg-white dark:bg-[#191919]"
    >
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-black/[0.07] px-6 py-3.5 lg:flex-nowrap dark:border-white/[0.08]">
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            <GitBranch className="h-5 w-5 shrink-0 text-[#37352F] dark:text-[#E6E5E1]" />
            <h1 className="truncate text-lg font-bold tracking-[-0.02em] text-[#37352F] dark:text-white">
              GitHub, Actions &amp; Encrypted Secrets
            </h1>
          </div>
          <p className="mt-0.5 truncate text-xs text-[#787774] dark:text-[#9B9A97]">
            Direct GitHub OAuth sync, Folio Actions workflows, PR code reviews &amp; diffs, semantic releases, and AES-256-GCM workspace secrets.
          </p>
        </div>

        <div className="flex shrink-0 items-center gap-2">
          {ghStatus?.connected && ghStatus.account ? (
            <span className="font-mono text-xs text-emerald-700 dark:text-emerald-400">
              Connected @{ghStatus.account.login}
            </span>
          ) : (
            <button
              type="button"
              data-testid="github-oauth-connect-btn"
              onClick={handleConnectGitHubOAuth}
              className="flex h-8 shrink-0 items-center gap-1.5 rounded-md bg-[#37352F] px-3 text-xs font-medium whitespace-nowrap text-white hover:bg-[#23221E] dark:bg-[#E6E5E1] dark:text-[#191919]"
            >
              <GitBranch className="h-3.5 w-3.5" />
              Connect GitHub OAuth
            </button>
          )}
          <button
            type="button"
            onClick={() => void loadAll()}
            aria-label="Refresh GitHub hub"
            className="flex h-8 shrink-0 items-center gap-1.5 rounded-md border border-black/[0.1] px-2.5 text-xs font-medium whitespace-nowrap text-[#37352F] hover:bg-black/[0.04] dark:border-white/[0.12] dark:text-[#E6E5E1] dark:hover:bg-white/[0.06]"
          >
            <RefreshCw className="h-3.5 w-3.5" />
            Refresh
          </button>
        </div>
      </div>

      {/* Sub-Navigation Tabs */}
      <div
        role="tablist"
        aria-label="GitHub Hub sections"
        className="flex items-center gap-1 overflow-x-auto border-b border-black/[0.07] bg-[#FBFBFA] px-6 py-2 dark:border-white/[0.08] dark:bg-[#202020]"
      >
        {tabs.map((tab) => (
          <button
            key={tab.id}
            type="button"
            role="tab"
            aria-selected={activeTab === tab.id}
            onClick={() => setActiveTab(tab.id)}
            className={`flex shrink-0 items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium whitespace-nowrap transition-colors ${
              activeTab === tab.id
                ? 'bg-[#37352F] text-white dark:bg-[#E6E5E1] dark:text-[#191919]'
                : 'text-[#5A5852] hover:bg-black/[0.05] hover:text-[#37352F] dark:text-[#A5A4A0] dark:hover:bg-white/[0.06] dark:hover:text-white'
            }`}
          >
            {tab.icon}
            <span>{tab.label}</span>
            {typeof tab.count === 'number' && (
              <span className="font-mono text-[10.5px] tabular-nums opacity-75">
                {tab.count}
              </span>
            )}
          </button>
        ))}
      </div>

      {/* Status Notice */}
      {notice && (
        <div
          className={`flex items-center justify-between border-b px-6 py-2 text-xs ${
            notice.kind === 'ok'
              ? 'border-emerald-500/25 bg-emerald-50/70 text-emerald-800 dark:bg-emerald-950/30 dark:text-emerald-300'
              : 'border-red-500/25 bg-red-50/70 text-red-700 dark:bg-red-950/30 dark:text-red-300'
          }`}
        >
          <span>{notice.text}</span>
          <button
            type="button"
            onClick={() => setNotice(null)}
            className="ml-4 text-[11px] underline opacity-80 hover:opacity-100"
          >
            Dismiss
          </button>
        </div>
      )}

      {/* Body */}
      <div className="min-h-0 flex-1 overflow-y-auto px-6 py-5">
        {loading ? (
          <div className="flex items-center gap-2 py-8 text-xs text-[#787774]">
            <Loader2 className="h-4 w-4 animate-spin" /> Loading GitHub &amp; Actions hub...
          </div>
        ) : (
          <>
            {/* TAB 1: GITHUB OAUTH & REPOSITORY CONNECTORS */}
            {activeTab === 'connectors' && (
              <div className="mx-auto max-w-5xl space-y-6">
                {/* OAuth Connection Card */}
                <section className="rounded-lg border border-black/[0.08] bg-white p-5 dark:border-white/[0.09] dark:bg-[#202020]">
                  <div className="flex flex-wrap items-start justify-between gap-4">
                    <div>
                      <h2 className="text-sm font-semibold text-[#37352F] dark:text-white">
                        GitHub OAuth 2.0 Direct Connection
                      </h2>
                      <p className="mt-1 text-xs text-[#787774] dark:text-[#9B9A97]">
                        Authenticate directly with GitHub via popup OAuth. Access tokens are encrypted with AES-256-GCM at rest in SQLite and never exposed to the browser.
                      </p>
                    </div>
                    <div className="flex items-center gap-2">
                      {ghStatus?.connected ? (
                        <>
                          <button
                            type="button"
                            onClick={handleConnectGitHubOAuth}
                            className="h-8 rounded-md border border-black/[0.12] px-3 text-xs font-medium text-[#37352F] hover:bg-black/[0.04] dark:border-white/[0.14] dark:text-white"
                          >
                            Reconnect
                          </button>
                          <button
                            type="button"
                            onClick={handleDisconnectGitHub}
                            className="h-8 rounded-md border border-red-500/35 px-3 text-xs font-medium text-red-600 hover:bg-red-50 dark:text-red-400 dark:hover:bg-red-950/30"
                          >
                            Disconnect
                          </button>
                        </>
                      ) : (
                        <button
                          type="button"
                          onClick={handleConnectGitHubOAuth}
                          className="flex h-8 items-center gap-1.5 rounded-md bg-[#2383E2] px-3.5 text-xs font-medium text-white hover:bg-[#1A73CC]"
                        >
                          <GitBranch className="h-3.5 w-3.5" />
                          Authorize GitHub
                        </button>
                      )}
                    </div>
                  </div>

                  {ghStatus?.connected && ghStatus.account ? (
                    <div className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-md border border-black/[0.07] bg-[#FBFBFA] p-3 text-xs dark:border-white/[0.08] dark:bg-[#191919]">
                      <div className="flex items-center gap-3">
                        {ghStatus.account.avatarUrl && (
                          <img
                            src={ghStatus.account.avatarUrl}
                            alt={ghStatus.account.login}
                            className="h-8 w-8 rounded-full border border-black/[0.1]"
                          />
                        )}
                        <div>
                          <div className="font-semibold text-[#37352F] dark:text-white">
                            {ghStatus.account.name} (@{ghStatus.account.login})
                          </div>
                          <div className="font-mono text-[11px] text-[#787774]">
                            Scopes: {ghStatus.account.scopes.join(', ') || 'repo, read:user, workflow'} · {remoteRepos.length} repositories accessible
                          </div>
                        </div>
                      </div>
                      <span className="font-mono text-[11px] text-emerald-700 dark:text-emerald-400">
                        Token Encrypted (AES-256-GCM)
                      </span>
                    </div>
                  ) : (
                    <div className="mt-4 grid grid-cols-1 gap-3 rounded-md border border-black/[0.07] bg-[#FBFBFA] p-3.5 text-xs md:grid-cols-2 dark:border-white/[0.08] dark:bg-[#191919]">
                      <div>
                        <div className="font-semibold text-[#37352F] dark:text-white">
                          OAuth Authorization Callback URL
                        </div>
                        <div className="mt-1 flex items-center gap-2">
                          <code className="flex-1 truncate rounded bg-black/[0.05] px-2 py-1 font-mono text-[11px] dark:bg-white/[0.08]">
                            {ghStatus?.callbackUrl || `${window.location.origin}/auth/github/callback`}
                          </code>
                          <button
                            type="button"
                            onClick={() =>
                              copyText('cb', ghStatus?.callbackUrl || `${window.location.origin}/auth/github/callback`)
                            }
                            className="flex h-7 items-center gap-1 rounded border border-black/[0.1] px-2 text-[11px] hover:bg-black/[0.05] dark:border-white/[0.12]"
                          >
                            {copiedKey === 'cb' ? <Check className="h-3 w-3" /> : <Copy className="h-3 w-3" />}
                            {copiedKey === 'cb' ? 'Copied' : 'Copy'}
                          </button>
                        </div>
                      </div>
                      <div>
                        <div className="font-semibold text-[#37352F] dark:text-white">
                          Server Configuration Status
                        </div>
                        <p className="mt-1 text-[11px] leading-relaxed text-[#787774] dark:text-[#9B9A97]">
                          {ghStatus?.configured
                            ? 'GITHUB_CLIENT_ID and GITHUB_CLIENT_SECRET are configured. Click "Authorize GitHub" to connect.'
                            : 'Register a GitHub OAuth App with the callback URL on the left, then set GITHUB_CLIENT_ID and GITHUB_CLIENT_SECRET in your environment secrets.'}
                        </p>
                      </div>
                    </div>
                  )}
                </section>

                {/* Add Repository Connector Form */}
                <section className="rounded-lg border border-black/[0.08] bg-white p-5 dark:border-white/[0.09] dark:bg-[#202020]">
                  <h2 className="text-sm font-semibold text-[#37352F] dark:text-white">
                    Link Repository Sync Connector
                  </h2>
                  <p className="mt-0.5 text-xs text-[#787774] dark:text-[#9B9A97]">
                    Bind a GitHub repository to synchronize Issues, Pull Requests, and Markdown Docs bidirectionally and trigger Folio Actions via verified HMAC webhooks.
                  </p>

                  {remoteRepos.length > 0 && (
                    <div className="mt-3">
                      <label className="mb-1 block text-[11px] text-[#787774]">
                        Quick-fill from your connected GitHub repositories
                      </label>
                      <select
                        onChange={(e) => {
                          const found = remoteRepos.find((r) => r.fullName === e.target.value);
                          if (found) {
                            setConnOwner(found.owner);
                            setConnRepo(found.name);
                            setConnBranch(found.defaultBranch);
                          }
                        }}
                        defaultValue=""
                        className="h-8 w-full max-w-md rounded-md border border-black/[0.12] bg-transparent px-2.5 text-xs outline-none dark:border-white/[0.14]"
                      >
                        <option value="">Select a repository...</option>
                        {remoteRepos.map((r) => (
                          <option key={r.id} value={r.fullName} className="bg-white dark:bg-[#252525]">
                            {r.fullName} ({r.defaultBranch})
                          </option>
                        ))}
                      </select>
                    </div>
                  )}

                  <form
                    onSubmit={handleCreateConnector}
                    className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3"
                  >
                    <div>
                      <label className="mb-1 block text-[11px] text-[#787774]">GitHub Owner / Org</label>
                      <input
                        type="text"
                        required
                        value={connOwner}
                        onChange={(e) => setConnOwner(e.target.value)}
                        placeholder="e.g. acme-labs"
                        className="h-8 w-full rounded-md border border-black/[0.12] bg-transparent px-2.5 font-mono text-xs outline-none focus:border-[#2383E2] dark:border-white/[0.14]"
                      />
                    </div>
                    <div>
                      <label className="mb-1 block text-[11px] text-[#787774]">Repository Name</label>
                      <input
                        type="text"
                        required
                        value={connRepo}
                        onChange={(e) => setConnRepo(e.target.value)}
                        placeholder="e.g. folio-core"
                        className="h-8 w-full rounded-md border border-black/[0.12] bg-transparent px-2.5 font-mono text-xs outline-none focus:border-[#2383E2] dark:border-white/[0.14]"
                      />
                    </div>
                    <div>
                      <label className="mb-1 block text-[11px] text-[#787774]">Default Branch</label>
                      <input
                        type="text"
                        value={connBranch}
                        onChange={(e) => setConnBranch(e.target.value)}
                        className="h-8 w-full rounded-md border border-black/[0.12] bg-transparent px-2.5 font-mono text-xs outline-none focus:border-[#2383E2] dark:border-white/[0.14]"
                      />
                    </div>
                    <div>
                      <label className="mb-1 block text-[11px] text-[#787774]">Sync Direction</label>
                      <select
                        value={connDirection}
                        onChange={(e) => setConnDirection(e.target.value as ConnectorSyncDirection)}
                        className="h-8 w-full rounded-md border border-black/[0.12] bg-transparent px-2 text-xs outline-none dark:border-white/[0.14]"
                      >
                        <option value="bidirectional" className="bg-white dark:bg-[#252525]">Bidirectional (GitHub ↔ Folio)</option>
                        <option value="github_to_folio" className="bg-white dark:bg-[#252525]">GitHub → Folio Only</option>
                        <option value="folio_to_github" className="bg-white dark:bg-[#252525]">Folio → GitHub Docs Only</option>
                      </select>
                    </div>
                    <div>
                      <label className="mb-1 block text-[11px] text-[#787774]">Repo Docs Path</label>
                      <input
                        type="text"
                        value={connDocsPath}
                        onChange={(e) => setConnDocsPath(e.target.value)}
                        placeholder="docs/folio"
                        className="h-8 w-full rounded-md border border-black/[0.12] bg-transparent px-2.5 font-mono text-xs outline-none focus:border-[#2383E2] dark:border-white/[0.14]"
                      />
                    </div>
                    <div>
                      <label className="mb-1 block text-[11px] text-[#787774]">Target Folio Page (optional)</label>
                      <select
                        value={connTargetPageId}
                        onChange={(e) => setConnTargetPageId(e.target.value)}
                        className="h-8 w-full rounded-md border border-black/[0.12] bg-transparent px-2 text-xs outline-none dark:border-white/[0.14]"
                      >
                        <option value="" className="bg-white dark:bg-[#252525]">All Opt-In Agent Docs</option>
                        {nonTrashedPages.map((p) => (
                          <option key={p.id} value={p.id} className="bg-white dark:bg-[#252525]">
                            {p.icon} {p.title}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div className="sm:col-span-2 lg:col-span-3 flex items-center justify-between pt-1">
                      <span className="font-mono text-[11px] text-[#787774]">
                        Webhook URL: {webhookEndpoint}
                      </span>
                      <button
                        type="submit"
                        data-testid="add-connector-btn"
                        className="flex h-8 items-center gap-1.5 rounded-md bg-[#2383E2] px-3.5 text-xs font-medium text-white hover:bg-[#1A73CC]"
                      >
                        <Plus className="h-3.5 w-3.5" />
                        Add Connector
                      </button>
                    </div>
                  </form>

                  {webhookSecretOnce && (
                    <div className="mt-4 rounded-md border border-amber-500/35 bg-amber-50/70 p-3 text-xs dark:bg-amber-950/25">
                      <div className="flex items-center justify-between gap-2 font-semibold text-amber-800 dark:text-amber-300">
                        <span>One-Time GitHub Webhook Secret (HMAC-SHA256)</span>
                        <button
                          type="button"
                          onClick={() => copyText('wh', webhookSecretOnce)}
                          className="rounded border border-amber-500/40 px-2 py-0.5 text-[11px]"
                        >
                          {copiedKey === 'wh' ? 'Copied' : 'Copy Secret'}
                        </button>
                      </div>
                      <code className="mt-1 block break-all font-mono text-[11px] text-[#37352F] dark:text-[#E6E5E1]">
                        {webhookSecretOnce}
                      </code>
                    </div>
                  )}
                </section>

                {/* Active Connectors List */}
                <section className="rounded-lg border border-black/[0.08] bg-white dark:border-white/[0.09] dark:bg-[#202020]">
                  <div className="border-b border-black/[0.07] px-5 py-3 dark:border-white/[0.08]">
                    <h3 className="text-xs font-semibold text-[#37352F] dark:text-white">
                      Active Repository Connectors ({connectors.length})
                    </h3>
                  </div>
                  {connectors.length === 0 ? (
                    <div className="px-5 py-8 text-center text-xs text-[#787774]">
                      No repository connectors linked yet. Add an owner/repo above to enable bidirectional GitHub sync.
                    </div>
                  ) : (
                    <div className="divide-y divide-black/[0.06] dark:divide-white/[0.07]">
                      {connectors.map((c) => (
                        <div
                          key={c.id}
                          className="flex flex-wrap items-center justify-between gap-3 px-5 py-3.5 text-xs"
                        >
                          <div className="min-w-0 flex-1">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="font-mono font-semibold text-[#37352F] dark:text-white">
                                {c.owner}/{c.repo}
                              </span>
                              <span className="font-mono text-[11px] text-[#787774]">@{c.branch}</span>
                              <span className="text-[#787774]">· {c.direction.replace(/_/g, ' ')}</span>
                              <span className="font-mono text-[11px] text-[#787774]">
                                · webhook {c.webhookHint}
                              </span>
                            </div>
                            <div className="mt-1 text-[11px] text-[#787774] dark:text-[#9B9A97]">
                              {c.lastSyncSummary || `Docs path: ${c.docsPath} · Ready to sync`}
                            </div>
                          </div>
                          <div className="flex items-center gap-2">
                            <button
                              type="button"
                              disabled={syncingId === c.id}
                              onClick={() => handleSyncConnector(c.id)}
                              className="flex h-7.5 items-center gap-1.5 rounded-md border border-black/[0.12] px-2.5 text-xs font-medium text-[#37352F] hover:bg-black/[0.04] disabled:opacity-50 dark:border-white/[0.14] dark:text-white"
                            >
                              {syncingId === c.id ? (
                                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                              ) : (
                                <RefreshCw className="h-3.5 w-3.5" />
                              )}
                              Sync Now
                            </button>
                            <button
                              type="button"
                              onClick={() => handleDeleteConnector(c.id)}
                              aria-label={`Delete connector ${c.owner}/${c.repo}`}
                              className="flex h-7.5 w-7.5 items-center justify-center rounded-md text-[#787774] hover:bg-red-50 hover:text-red-600 dark:hover:bg-red-950/30"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </section>
              </div>
            )}

            {/* TAB 2: FOLIO ACTIONS (GITHUB-STYLE WORKFLOWS) */}
            {activeTab === 'actions' && (
              <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
                {/* Left: Workflow List */}
                <div className="space-y-3 lg:col-span-4">
                  <div className="flex items-center justify-between">
                    <h2 className="text-xs font-semibold text-[#37352F] dark:text-white">
                      Folio Actions Workflows
                    </h2>
                    <button
                      type="button"
                      onClick={() => {
                        setCreatingWorkflow(true);
                        setWfNameDraft('Custom GitHub-Folio Sync Action');
                        setWfDescDraft('Automates bidirectional sync and quality gates between Folio and GitHub.');
                        setYamlDraft(DEFAULT_NEW_WORKFLOW_YAML);
                      }}
                      className="flex h-7 items-center gap-1 rounded-md border border-black/[0.12] px-2 text-[11px] font-medium text-[#37352F] hover:bg-black/[0.04] dark:border-white/[0.14] dark:text-white"
                    >
                      <Plus className="h-3 w-3" /> New Workflow
                    </button>
                  </div>

                  <div className="divide-y divide-black/[0.06] overflow-hidden rounded-lg border border-black/[0.08] bg-white dark:divide-white/[0.07] dark:border-white/[0.09] dark:bg-[#202020]">
                    {workflows.map((wf) => {
                      const active = !creatingWorkflow && selectedWorkflowId === wf.id;
                      return (
                        <button
                          key={wf.id}
                          type="button"
                          onClick={() => {
                            setCreatingWorkflow(false);
                            setSelectedWorkflowId(wf.id);
                          }}
                          className={`block w-full px-4 py-3 text-left transition-colors ${
                            active
                              ? 'bg-black/[0.05] dark:bg-white/[0.07]'
                              : 'hover:bg-black/[0.025] dark:hover:bg-white/[0.03]'
                          }`}
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="truncate text-xs font-semibold text-[#37352F] dark:text-white">
                              {wf.name}
                            </span>
                            {wf.latestRun ? (
                              wf.latestRun.conclusion === 'success' ? (
                                <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-emerald-600 dark:text-emerald-400" />
                              ) : (
                                <XCircle className="h-3.5 w-3.5 shrink-0 text-red-600 dark:text-red-400" />
                              )
                            ) : (
                              <CircleDot className="h-3.5 w-3.5 shrink-0 text-[#787774]" />
                            )}
                          </div>
                          <div className="mt-1 flex flex-wrap items-center gap-1.5 font-mono text-[10.5px] text-[#787774]">
                            <span>on: {wf.triggerEvents.join(', ')}</span>
                            <span>·</span>
                            <span className="tabular-nums">{wf.runCount} runs</span>
                          </div>
                        </button>
                      );
                    })}
                  </div>

                  {/* Action Reference Cheat Sheet */}
                  <div className="rounded-lg border border-black/[0.08] bg-[#FBFBFA] p-3.5 text-[11px] text-[#5A5852] dark:border-white/[0.09] dark:bg-[#202020] dark:text-[#B4B3AE]">
                    <div className="font-semibold text-[#37352F] dark:text-white">
                      Built-In Folio Action Steps
                    </div>
                    <ul className="mt-1.5 space-y-1 font-mono text-[10.5px]">
                      <li>• folio/sync-github-issues@v1</li>
                      <li>• folio/push-markdown@v1</li>
                      <li>• folio/quality-gate@v1</li>
                      <li>• folio/create-handoff@v1</li>
                      <li>• folio/create-release-note@v1</li>
                      <li>• folio/http-webhook@v1</li>
                    </ul>
                    <p className="mt-2 text-[10.5px] text-[#787774]">
                      Reference encrypted secrets with <code className="font-mono">{'${{ secrets.MY_KEY }}'}</code>. All secret values are masked as <code className="font-mono">***</code> in logs.
                    </p>
                  </div>
                </div>

                {/* Right: YAML Editor + Run History */}
                <div className="space-y-4 lg:col-span-8">
                  <section className="rounded-lg border border-black/[0.08] bg-white p-4 dark:border-white/[0.09] dark:bg-[#202020]">
                    <div className="mb-3 space-y-1.5">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <input
                          type="text"
                          aria-label="Workflow name"
                          value={wfNameDraft}
                          onChange={(e) => setWfNameDraft(e.target.value)}
                          className="min-w-[200px] flex-1 rounded border border-transparent bg-transparent text-sm font-semibold text-[#37352F] outline-none hover:border-black/[0.1] focus:border-[#2383E2] focus:px-2 dark:text-white"
                        />

                        <div className="flex shrink-0 items-center gap-2">
                          <button
                            type="button"
                            onClick={handleSaveWorkflow}
                            className="flex h-8 items-center gap-1.5 rounded-md border border-black/[0.12] px-3 text-xs font-medium whitespace-nowrap text-[#37352F] hover:bg-black/[0.04] dark:border-white/[0.14] dark:text-white"
                          >
                            <Save className="h-3.5 w-3.5" />
                            {creatingWorkflow ? 'Create Workflow' : 'Save YAML'}
                          </button>
                          {!creatingWorkflow && selectedWorkflow && (
                            <>
                              <button
                                type="button"
                                data-testid="run-workflow-btn"
                                disabled={dispatchingId === selectedWorkflow.id}
                                onClick={() => handleDispatchWorkflow(selectedWorkflow.id)}
                                className="flex h-8 items-center gap-1.5 rounded-md bg-emerald-600 px-3 text-xs font-medium whitespace-nowrap text-white hover:bg-emerald-700 disabled:opacity-50"
                              >
                                {dispatchingId === selectedWorkflow.id ? (
                                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                                ) : (
                                  <Play className="h-3.5 w-3.5" />
                                )}
                                Run Workflow
                              </button>
                              <button
                                type="button"
                                onClick={() => handleDeleteWorkflow(selectedWorkflow.id)}
                                aria-label="Delete workflow"
                                className="flex h-8 w-8 items-center justify-center rounded-md text-[#787774] hover:bg-red-50 hover:text-red-600 dark:hover:bg-red-950/30"
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                              </button>
                            </>
                          )}
                        </div>
                      </div>
                      <input
                        type="text"
                        aria-label="Workflow description"
                        value={wfDescDraft}
                        onChange={(e) => setWfDescDraft(e.target.value)}
                        placeholder="Describe what this automated Folio Action does..."
                        className="w-full rounded border border-transparent bg-transparent text-xs text-[#787774] outline-none hover:border-black/[0.1] focus:border-[#2383E2] focus:px-2"
                      />
                    </div>

                    {/* Direct GitHub Links inside Workflow Editor */}
                    <div className="mb-3 flex flex-wrap items-center gap-2 rounded-md border border-black/[0.07] bg-[#FBFBFA] px-3 py-2 text-[11px] dark:border-white/[0.08] dark:bg-[#191919]">
                      <span className="font-semibold text-[#5A5852] dark:text-[#B4B3AE]">
                        Direct GitHub Links:
                      </span>
                      {connectors.length > 0 ? (
                        connectors.slice(0, 3).map((c) => (
                          <span key={c.id} className="inline-flex items-center gap-1.5 font-mono">
                            <a
                              href={`https://github.com/${c.owner}/${c.repo}`}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex items-center gap-1 text-[#2383E2] hover:underline"
                            >
                              {c.owner}/{c.repo} <ExternalLink className="h-2.5 w-2.5" />
                            </a>
                            <a
                              href={`https://github.com/${c.owner}/${c.repo}/actions`}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="text-[#787774] hover:text-[#37352F] hover:underline dark:hover:text-white"
                            >
                              Actions
                            </a>
                            <a
                              href={`https://github.com/${c.owner}/${c.repo}/pulls`}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="text-[#787774] hover:text-[#37352F] hover:underline dark:hover:text-white"
                            >
                              PRs
                            </a>
                          </span>
                        ))
                      ) : (
                        <span className="text-[#787774]">
                          Link a repository connector to pin direct GitHub repo, Actions, and PR links here.
                        </span>
                      )}
                      {items
                        .filter((it) => Boolean(it.linkedThreadId))
                        .slice(0, 2)
                        .map((it) => (
                          <button
                            key={it.id}
                            type="button"
                            onClick={() => onOpenAgentBoard?.()}
                            className="inline-flex items-center gap-1 font-mono text-[#0F7B6C] hover:underline dark:text-[#4DAB9A]"
                          >
                            <Bot className="h-3 w-3" />#{it.number} ↔ Agent Board
                          </button>
                        ))}
                    </div>

                    <textarea
                      aria-label="Workflow YAML source"
                      value={yamlDraft}
                      onChange={(e) => setYamlDraft(e.target.value)}
                      rows={11}
                      spellCheck={false}
                      className="w-full rounded-md border border-black/[0.1] bg-[#FBFBFA] p-3 font-mono text-xs leading-relaxed text-[#37352F] outline-none focus:border-[#2383E2] dark:border-white/[0.1] dark:bg-[#161616] dark:text-[#E6E5E1]"
                    />
                  </section>

                  {/* Workflow Runs & Step Logs */}
                  <section className="rounded-lg border border-black/[0.08] bg-white dark:border-white/[0.09] dark:bg-[#202020]">
                    <div className="flex items-center justify-between border-b border-black/[0.07] px-4 py-3 dark:border-white/[0.08]">
                      <div className="flex items-center gap-2 text-xs font-semibold text-[#37352F] dark:text-white">
                        <Terminal className="h-3.5 w-3.5" />
                        Recent Workflow Runs ({runs.length})
                      </div>
                    </div>
                    {runs.length === 0 ? (
                      <div className="px-4 py-8 text-center text-xs text-[#787774]">
                        No workflow runs yet. Click &ldquo;Run Workflow&rdquo; above to execute a live Folio Action run and inspect step logs.
                      </div>
                    ) : (
                      <div className="divide-y divide-black/[0.06] dark:divide-white/[0.07]">
                        {runs.slice(0, 10).map((run) => {
                          const expanded = expandedRunId === run.id;
                          return (
                            <div key={run.id} className="px-4 py-3">
                              <button
                                type="button"
                                onClick={() => setExpandedRunId(expanded ? null : run.id)}
                                className="flex w-full flex-wrap items-center justify-between gap-2 text-left text-xs"
                              >
                                <div className="flex items-center gap-2">
                                  {run.conclusion === 'success' ? (
                                    <CheckCircle2 className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
                                  ) : (
                                    <XCircle className="h-4 w-4 text-red-600 dark:text-red-400" />
                                  )}
                                  <span className="font-semibold text-[#37352F] dark:text-white">
                                    {run.workflowName || 'Workflow Run'}
                                  </span>
                                  <span className="font-mono text-[11px] text-[#787774]">
                                    on {run.triggerEvent} by {run.actor}
                                  </span>
                                </div>
                                <div className="font-mono text-[11px] tabular-nums text-[#787774]">
                                  {run.summary}
                                </div>
                              </button>

                              {expanded && (
                                <div
                                  data-testid="workflow-run-logs"
                                  className="mt-3 space-y-2 rounded-md border border-black/[0.07] bg-[#FBFBFA] p-3 dark:border-white/[0.08] dark:bg-[#161616]"
                                >
                                  {run.steps.map((step) => (
                                    <div key={step.id} className="text-xs">
                                      <div className="flex items-center justify-between gap-2">
                                        <span className="flex items-center gap-1.5 font-medium text-[#37352F] dark:text-[#E6E5E1]">
                                          {step.status === 'success' ? (
                                            <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" />
                                          ) : step.status === 'failure' ? (
                                            <XCircle className="h-3.5 w-3.5 text-red-600 dark:text-red-400" />
                                          ) : (
                                            <AlertCircle className="h-3.5 w-3.5 text-[#787774]" />
                                          )}
                                          {step.name}
                                          <span className="font-mono text-[10.5px] font-normal text-[#787774]">
                                            ({step.uses})
                                          </span>
                                        </span>
                                        <span className="font-mono text-[10.5px] tabular-nums text-[#787774]">
                                          {step.durationMs}ms
                                        </span>
                                      </div>
                                      <div className="mt-1 space-y-0.5 pl-5 font-mono text-[11px] text-[#5A5852] dark:text-[#B4B3AE]">
                                        {step.logs.map((line, i) => (
                                          <div key={i}>{line}</div>
                                        ))}
                                      </div>
                                    </div>
                                  ))}
                                </div>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </section>
                </div>
              </div>
            )}

            {/* TAB 3: ISSUES, PULL REQUESTS & UNIFIED DIFF REVIEWER */}
            {activeTab === 'prs' && (
              <div className="space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-1 rounded-md border border-black/[0.1] bg-[#FBFBFA] p-0.5 text-xs dark:border-white/[0.12] dark:bg-[#202020]">
                    {(['all', 'pull_request', 'issue'] as const).map((k) => (
                      <button
                        key={k}
                        type="button"
                        onClick={() => setItemKindFilter(k)}
                        className={`rounded px-2.5 py-1 text-xs font-medium ${
                          itemKindFilter === k
                            ? 'bg-[#37352F] text-white dark:bg-[#E6E5E1] dark:text-[#191919]'
                            : 'text-[#5A5852] hover:text-[#37352F] dark:text-[#A5A4A0]'
                        }`}
                      >
                        {k === 'all' ? 'All' : k === 'pull_request' ? 'Pull Requests' : 'Issues'}
                      </button>
                    ))}
                  </div>
                  <button
                    type="button"
                    onClick={() => setShowNewItemForm((v) => !v)}
                    className="flex h-8 items-center gap-1.5 rounded-md bg-[#2383E2] px-3 text-xs font-medium text-white hover:bg-[#1A73CC]"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    New PR / Issue
                  </button>
                </div>

                {showNewItemForm && (
                  <form
                    onSubmit={handleCreateItem}
                    className="grid grid-cols-1 gap-3 rounded-lg border border-black/[0.1] bg-[#FBFBFA] p-4 text-xs sm:grid-cols-3 dark:border-white/[0.12] dark:bg-[#202020]"
                  >
                    <select
                      value={newItemKind}
                      onChange={(e) => setNewItemKind(e.target.value as 'pull_request' | 'issue')}
                      className="h-8 rounded border border-black/[0.12] bg-white px-2 text-xs dark:border-white/[0.14] dark:bg-[#191919]"
                    >
                      <option value="pull_request">Pull Request</option>
                      <option value="issue">Issue</option>
                    </select>
                    <input
                      type="text"
                      required
                      value={newItemTitle}
                      onChange={(e) => setNewItemTitle(e.target.value)}
                      placeholder="Title..."
                      className="h-8 rounded border border-black/[0.12] bg-white px-2.5 text-xs sm:col-span-2 dark:border-white/[0.14] dark:bg-[#191919]"
                    />
                    <input
                      type="text"
                      value={newItemBranch}
                      onChange={(e) => setNewItemBranch(e.target.value)}
                      placeholder="Head branch (e.g. feat/github-sync)"
                      className="h-8 rounded border border-black/[0.12] bg-white px-2.5 font-mono text-xs dark:border-white/[0.14] dark:bg-[#191919]"
                    />
                    <input
                      type="text"
                      value={newItemLabels}
                      onChange={(e) => setNewItemLabels(e.target.value)}
                      placeholder="Labels (comma-separated)"
                      className="h-8 rounded border border-black/[0.12] bg-white px-2.5 text-xs sm:col-span-2 dark:border-white/[0.14] dark:bg-[#191919]"
                    />
                    <textarea
                      value={newItemBody}
                      onChange={(e) => setNewItemBody(e.target.value)}
                      rows={2}
                      placeholder="Description (Markdown)..."
                      className="rounded border border-black/[0.12] bg-white p-2 text-xs sm:col-span-3 dark:border-white/[0.14] dark:bg-[#191919]"
                    />
                    {newItemKind === 'pull_request' && (
                      <textarea
                        value={newItemDiff}
                        onChange={(e) => setNewItemDiff(e.target.value)}
                        rows={3}
                        placeholder="Optional unified diff (diff --git ...)"
                        className="rounded border border-black/[0.12] bg-white p-2 font-mono text-[11px] sm:col-span-3 dark:border-white/[0.14] dark:bg-[#191919]"
                      />
                    )}
                    <div className="flex justify-end gap-2 sm:col-span-3">
                      <button
                        type="button"
                        onClick={() => setShowNewItemForm(false)}
                        className="h-8 rounded border border-black/[0.12] px-3 text-xs"
                      >
                        Cancel
                      </button>
                      <button
                        type="submit"
                        className="h-8 rounded bg-[#37352F] px-3.5 text-xs font-medium text-white dark:bg-[#E6E5E1] dark:text-[#191919]"
                      >
                        Create
                      </button>
                    </div>
                  </form>
                )}

                <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
                  {/* List */}
                  <div className="divide-y divide-black/[0.06] overflow-hidden rounded-lg border border-black/[0.08] bg-white lg:col-span-4 dark:divide-white/[0.07] dark:border-white/[0.09] dark:bg-[#202020]">
                    {filteredItems.map((it) => {
                      const active = selectedItem?.id === it.id;
                      return (
                        <button
                          key={it.id}
                          type="button"
                          onClick={() => setSelectedItemId(it.id)}
                          className={`block w-full px-4 py-3 text-left transition-colors ${
                            active
                              ? 'bg-black/[0.05] dark:bg-white/[0.07]'
                              : 'hover:bg-black/[0.025] dark:hover:bg-white/[0.03]'
                          }`}
                        >
                          <div className="flex items-center justify-between gap-2 text-[11px]">
                            <span className="flex items-center gap-1.5 font-mono text-[#787774]">
                              {it.kind === 'pull_request' ? (
                                it.state === 'merged' ? (
                                  <GitMerge className="h-3.5 w-3.5 text-purple-600 dark:text-purple-400" />
                                ) : (
                                  <GitPullRequest className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" />
                                )
                              ) : (
                                <CircleDot className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" />
                              )}
                              #{it.number}
                            </span>
                            <span className="font-mono uppercase text-[10px] text-[#787774]">
                              {it.state}
                            </span>
                          </div>
                          <div className="mt-1 line-clamp-2 text-xs font-semibold text-[#37352F] dark:text-white">
                            {it.title}
                          </div>
                          <div className="mt-1 flex flex-wrap items-center gap-1.5 font-mono text-[10.5px] text-[#787774]">
                            <span>{it.repoFullName} · @{it.author}</span>
                            {it.linkedThreadId && (
                              <span className="inline-flex items-center gap-0.5 text-[#2383E2]">
                                · <Bot className="h-2.5 w-2.5" /> Board Linked
                              </span>
                            )}
                          </div>
                        </button>
                      );
                    })}
                  </div>

                  {/* Detail + Unified Diff & Code Review */}
                  <div className="rounded-lg border border-black/[0.08] bg-white p-5 lg:col-span-8 dark:border-white/[0.09] dark:bg-[#202020]">
                    {!selectedItem ? (
                      <div className="py-10 text-center text-xs text-[#787774]">
                        Select an issue or pull request to inspect details and review diffs.
                      </div>
                    ) : (
                      <div className="space-y-4">
                        <div className="flex flex-wrap items-start justify-between gap-3 border-b border-black/[0.07] pb-3.5 dark:border-white/[0.08]">
                          <div>
                            <div className="flex flex-wrap items-center gap-2 font-mono text-[11px] text-[#787774]">
                              <span>{selectedItem.repoFullName}#{selectedItem.number}</span>
                              <span>·</span>
                              <span className="capitalize">{selectedItem.state}</span>
                              {selectedItem.headBranch && (
                                <>
                                  <span>·</span>
                                  <span>
                                    {selectedItem.headBranch} → {selectedItem.baseBranch || 'main'}
                                  </span>
                                </>
                              )}
                              <span>·</span>
                              <span
                                className={
                                  selectedItem.checksStatus === 'passing'
                                    ? 'text-emerald-600 dark:text-emerald-400'
                                    : 'text-red-600 dark:text-red-400'
                                }
                              >
                                Checks: {selectedItem.checksStatus}
                              </span>
                            </div>
                            <h3 className="mt-1 text-base font-bold text-[#37352F] dark:text-white">
                              {selectedItem.title}
                            </h3>
                          </div>

                          <div className="flex flex-wrap items-center gap-1.5">
                            {selectedItem.kind === 'pull_request' && selectedItem.state === 'open' && (
                              <>
                                <button
                                  type="button"
                                  onClick={() =>
                                    handleUpdateItem(selectedItem.id, { reviewState: 'approved' })
                                  }
                                  className="h-7.5 rounded-md border border-emerald-600/35 px-2.5 text-xs font-medium text-emerald-700 hover:bg-emerald-50 dark:text-emerald-400 dark:hover:bg-emerald-950/30"
                                >
                                  Approve
                                </button>
                                <button
                                  type="button"
                                  onClick={() =>
                                    handleUpdateItem(selectedItem.id, {
                                      state: 'merged',
                                      reviewState: 'approved',
                                    })
                                  }
                                  className="flex h-7.5 items-center gap-1 rounded-md bg-purple-600 px-3 text-xs font-medium text-white hover:bg-purple-700"
                                >
                                  <GitMerge className="h-3.5 w-3.5" />
                                  Merge PR
                                </button>
                              </>
                            )}
                            {selectedItem.state === 'open' ? (
                              <button
                                type="button"
                                onClick={() =>
                                  handleUpdateItem(selectedItem.id, { state: 'closed' })
                                }
                                className="h-7.5 rounded-md border border-black/[0.12] px-2.5 text-xs font-medium text-[#37352F] hover:bg-black/[0.04] dark:border-white/[0.14] dark:text-white"
                              >
                                Close
                              </button>
                            ) : (
                              <button
                                type="button"
                                onClick={() =>
                                  handleUpdateItem(selectedItem.id, { state: 'open' })
                                }
                                className="h-7.5 rounded-md border border-black/[0.12] px-2.5 text-xs font-medium text-[#37352F] hover:bg-black/[0.04] dark:border-white/[0.14] dark:text-white"
                              >
                                Reopen
                              </button>
                            )}
                            {selectedItem.linkedThreadId && onOpenAgentBoard && (
                              <button
                                type="button"
                                onClick={onOpenAgentBoard}
                                className="flex h-7.5 items-center gap-1 rounded-md border border-emerald-600/35 px-2.5 text-xs font-medium text-emerald-700 hover:bg-emerald-50 dark:text-emerald-400 dark:hover:bg-emerald-950/30"
                              >
                                <Bot className="h-3.5 w-3.5" />
                                Linked Board Thread
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => void onHandOffItemToAgents(selectedItem)}
                              className="flex h-7.5 items-center gap-1 rounded-md border border-[#2383E2]/40 px-2.5 text-xs font-medium text-[#2383E2] hover:bg-[#2383E2]/10"
                            >
                              <Bot className="h-3.5 w-3.5" />
                              Send to Agents
                            </button>
                            {selectedItem.externalUrl && (
                              <a
                                href={selectedItem.externalUrl}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="flex h-7.5 items-center gap-1 rounded-md border border-black/[0.12] px-2.5 text-xs text-[#787774] hover:text-[#37352F] dark:border-white/[0.14]"
                              >
                                GitHub <ExternalLink className="h-3 w-3" />
                              </a>
                            )}
                          </div>
                        </div>

                        <p className="whitespace-pre-wrap text-xs leading-relaxed text-[#37352F] dark:text-[#E6E5E1]">
                          {selectedItem.bodyMarkdown || 'No description provided.'}
                        </p>

                        {/* GitHub-Style Unified Diff Viewer */}
                        {parsedDiff.length > 0 && (
                          <div className="overflow-hidden rounded-md border border-black/[0.09] dark:border-white/[0.1]">
                            <div className="border-b border-black/[0.07] bg-[#FBFBFA] px-3 py-1.5 font-mono text-[11px] font-semibold text-[#5A5852] dark:border-white/[0.08] dark:bg-[#191919] dark:text-[#B4B3AE]">
                              Files Changed · Unified Diff
                            </div>
                            <div className="max-h-72 overflow-auto font-mono text-[11px]">
                              {parsedDiff.map((ln, idx) => (
                                <div
                                  key={idx}
                                  className={`flex whitespace-pre px-2 py-0.5 leading-5 ${
                                    ln.kind === 'add'
                                      ? 'bg-emerald-500/12 text-emerald-800 dark:text-emerald-300'
                                      : ln.kind === 'del'
                                        ? 'bg-red-500/12 text-red-800 dark:text-red-300'
                                        : ln.kind === 'hunk'
                                          ? 'bg-[#2383E2]/10 text-[#2383E2] dark:text-[#68A8F0]'
                                          : ln.kind === 'meta'
                                            ? 'bg-black/[0.03] text-[#787774] dark:bg-white/[0.04]'
                                            : 'text-[#37352F] dark:text-[#D5D4D0]'
                                  }`}
                                >
                                  <span className="w-9 shrink-0 select-none pr-2 text-right tabular-nums opacity-50">
                                    {ln.oldLine ?? ''}
                                  </span>
                                  <span className="w-9 shrink-0 select-none pr-2 text-right tabular-nums opacity-50">
                                    {ln.newLine ?? ''}
                                  </span>
                                  <span className="flex-1">{ln.text}</span>
                                </div>
                              ))}
                            </div>
                          </div>
                        )}

                        {/* Code Review Comments */}
                        <div className="space-y-2 border-t border-black/[0.07] pt-3 dark:border-white/[0.08]">
                          <div className="text-xs font-semibold text-[#37352F] dark:text-white">
                            Review Comments ({selectedItem.reviewComments.length}) · Status:{' '}
                            <span className="font-mono font-normal text-[#787774]">
                              {selectedItem.reviewState.replace('_', ' ')}
                            </span>
                          </div>
                          {selectedItem.reviewComments.map((rc) => (
                            <div
                              key={rc.id}
                              className="rounded-md border border-black/[0.07] bg-[#FBFBFA] p-2.5 text-xs dark:border-white/[0.08] dark:bg-[#191919]"
                            >
                              <div className="flex items-center justify-between font-mono text-[11px] text-[#787774]">
                                <span className="font-semibold text-[#37352F] dark:text-white">
                                  @{rc.author}
                                  {rc.filePath ? ` on ${rc.filePath}${rc.line ? `:${rc.line}` : ''}` : ''}
                                </span>
                                <span className="tabular-nums">
                                  {new Date(rc.createdAt).toLocaleTimeString([], {
                                    hour: '2-digit',
                                    minute: '2-digit',
                                  })}
                                </span>
                              </div>
                              <p className="mt-1 text-[#37352F] dark:text-[#E6E5E1]">{rc.body}</p>
                            </div>
                          ))}

                          <form
                            onSubmit={(e) => handlePostReviewComment(e, selectedItem.id)}
                            className="flex gap-2 pt-1"
                          >
                            <input
                              type="text"
                              value={reviewCommentBody}
                              onChange={(e) => setReviewCommentBody(e.target.value)}
                              placeholder="Add a code review comment..."
                              className="h-8 flex-1 rounded-md border border-black/[0.12] bg-transparent px-2.5 text-xs outline-none focus:border-[#2383E2] dark:border-white/[0.14]"
                            />
                            <button
                              type="submit"
                              className="h-8 rounded-md bg-[#37352F] px-3 text-xs font-medium text-white dark:bg-[#E6E5E1] dark:text-[#191919]"
                            >
                              Comment
                            </button>
                          </form>
                        </div>
                      </div>
                    )}
                  </div>
                </div>
              </div>
            )}

            {/* TAB 4: RELEASES & SEMANTIC TAGS */}
            {activeTab === 'releases' && (
              <div className="mx-auto max-w-5xl space-y-5">
                <section className="rounded-lg border border-black/[0.08] bg-white p-5 dark:border-white/[0.09] dark:bg-[#202020]">
                  <h2 className="text-sm font-semibold text-[#37352F] dark:text-white">
                    Draft Semantic Release &amp; Changelog
                  </h2>
                  <p className="mt-0.5 text-xs text-[#787774] dark:text-[#9B9A97]">
                    Create GitHub-style versioned releases and auto-generate release notes from merged PRs and resolved Agent Handoffs.
                  </p>
                  <form
                    onSubmit={handleCreateRelease}
                    className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-3"
                  >
                    <input
                      type="text"
                      required
                      value={relTag}
                      onChange={(e) => setRelTag(e.target.value)}
                      placeholder="Tag (e.g. v1.1.0)"
                      className="h-8 rounded-md border border-black/[0.12] bg-transparent px-2.5 font-mono text-xs outline-none focus:border-[#2383E2] dark:border-white/[0.14]"
                    />
                    <input
                      type="text"
                      required
                      value={relTitle}
                      onChange={(e) => setRelTitle(e.target.value)}
                      placeholder="Release title"
                      className="h-8 rounded-md border border-black/[0.12] bg-transparent px-2.5 text-xs outline-none focus:border-[#2383E2] sm:col-span-2 dark:border-white/[0.14]"
                    />
                    <textarea
                      value={relBody}
                      onChange={(e) => setRelBody(e.target.value)}
                      rows={3}
                      placeholder="Leave blank with Auto-Generate checked to compile from merged PRs and resolved Agent Handoffs..."
                      className="rounded-md border border-black/[0.12] bg-transparent p-2.5 text-xs outline-none focus:border-[#2383E2] sm:col-span-3 dark:border-white/[0.14]"
                    />
                    <div className="flex flex-wrap items-center justify-between gap-3 sm:col-span-3">
                      <div className="flex items-center gap-4 text-xs text-[#5A5852] dark:text-[#B4B3AE]">
                        <label className="flex items-center gap-1.5">
                          <input
                            type="checkbox"
                            checked={relAutoNotes}
                            onChange={(e) => setRelAutoNotes(e.target.checked)}
                            className="accent-[#2383E2]"
                          />
                          Auto-generate notes from merged PRs &amp; handoffs
                        </label>
                        <label className="flex items-center gap-1.5">
                          <input
                            type="checkbox"
                            checked={relPrerelease}
                            onChange={(e) => setRelPrerelease(e.target.checked)}
                            className="accent-[#2383E2]"
                          />
                          Pre-release
                        </label>
                      </div>
                      <button
                        type="submit"
                        className="flex h-8 items-center gap-1.5 rounded-md bg-[#2383E2] px-3.5 text-xs font-medium text-white hover:bg-[#1A73CC]"
                      >
                        <Tag className="h-3.5 w-3.5" />
                        Publish Release
                      </button>
                    </div>
                  </form>
                </section>

                <div className="space-y-3">
                  {releases.map((rel) => (
                    <article
                      key={rel.id}
                      className="rounded-lg border border-black/[0.08] bg-white p-5 dark:border-white/[0.09] dark:bg-[#202020]"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-2">
                          <Tag className="h-4 w-4 text-[#2383E2]" />
                          <span className="font-mono text-sm font-bold text-[#37352F] dark:text-white">
                            {rel.tagName}
                          </span>
                          <span className="text-sm font-semibold text-[#37352F] dark:text-white">
                            — {rel.title}
                          </span>
                        </div>
                        <div className="font-mono text-[11px] tabular-nums text-[#787774]">
                          {rel.targetBranch} · {rel.commitSha || 'HEAD'} ·{' '}
                          {new Date(rel.publishedAt).toLocaleDateString()}
                        </div>
                      </div>
                      <pre className="mt-3 whitespace-pre-wrap font-sans text-xs leading-relaxed text-[#5A5852] dark:text-[#C5C4C0]">
                        {rel.bodyMarkdown}
                      </pre>
                    </article>
                  ))}
                </div>
              </div>
            )}

            {/* TAB 5: ENCRYPTED WORKSPACE & DATABASE SECRETS */}
            {activeTab === 'secrets' && (
              <div className="mx-auto max-w-5xl space-y-5">
                <section className="rounded-lg border border-black/[0.08] bg-white p-5 dark:border-white/[0.09] dark:bg-[#202020]">
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <h2 className="flex items-center gap-2 text-sm font-semibold text-[#37352F] dark:text-white">
                        <Lock className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
                        Add Encrypted Workspace or Database Secret
                      </h2>
                      <p className="mt-0.5 text-xs text-[#787774] dark:text-[#9B9A97]">
                        Encrypted server-side with AES-256-GCM before saving to SQLite. Write-only once saved — values can only be rotated, never read back in plaintext, and are automatically masked (<code className="font-mono">***</code>) in Action logs.
                      </p>
                    </div>
                  </div>

                  <form
                    onSubmit={handleUpsertSecret}
                    className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4"
                  >
                    <div>
                      <label className="mb-1 block text-[11px] text-[#787774]">Scope</label>
                      <select
                        aria-label="Secret scope"
                        value={secScope}
                        onChange={(e) => {
                          const next = e.target.value as SecretScope;
                          setSecScope(next);
                          if (next === 'workspace') setSecScopeId('default');
                          else if (next === 'database') setSecScopeId(databasePages[0]?.id || 'page_roadmap');
                          else setSecScopeId('production');
                        }}
                        className="h-8 w-full rounded-md border border-black/[0.12] bg-transparent px-2 text-xs outline-none dark:border-white/[0.14]"
                      >
                        <option value="workspace" className="bg-white dark:bg-[#252525]">Workspace Secret</option>
                        <option value="database" className="bg-white dark:bg-[#252525]">Database Secret</option>
                        <option value="environment" className="bg-white dark:bg-[#252525]">Environment Secret</option>
                      </select>
                    </div>

                    {secScope !== 'workspace' && (
                      <div>
                        <label className="mb-1 block text-[11px] text-[#787774]">
                          {secScope === 'database' ? 'Target Database' : 'Environment'}
                        </label>
                        {secScope === 'database' ? (
                          <select
                            value={secScopeId}
                            onChange={(e) => setSecScopeId(e.target.value)}
                            className="h-8 w-full rounded-md border border-black/[0.12] bg-transparent px-2 text-xs outline-none dark:border-white/[0.14]"
                          >
                            {databasePages.map((db) => (
                              <option key={db.id} value={db.id} className="bg-white dark:bg-[#252525]">
                                {db.icon} {db.title}
                              </option>
                            ))}
                          </select>
                        ) : (
                          <input
                            type="text"
                            value={secScopeId}
                            onChange={(e) => setSecScopeId(e.target.value)}
                            placeholder="production"
                            className="h-8 w-full rounded-md border border-black/[0.12] bg-transparent px-2.5 font-mono text-xs outline-none dark:border-white/[0.14]"
                          />
                        )}
                      </div>
                    )}

                    <div>
                      <label className="mb-1 block text-[11px] text-[#787774]">Secret Name (UPPER_SNAKE)</label>
                      <input
                        type="text"
                        required
                        aria-label="Secret name"
                        value={secName}
                        onChange={(e) => setSecName(e.target.value.toUpperCase())}
                        placeholder="DEPLOY_WEBHOOK_TOKEN"
                        className="h-8 w-full rounded-md border border-black/[0.12] bg-transparent px-2.5 font-mono text-xs outline-none focus:border-[#2383E2] dark:border-white/[0.14]"
                      />
                    </div>

                    <div className={secScope === 'workspace' ? 'lg:col-span-2' : ''}>
                      <label className="mb-1 block text-[11px] text-[#787774]">Secret Value (Write-Only)</label>
                      <input
                        type="password"
                        required
                        aria-label="Secret value"
                        value={secValue}
                        onChange={(e) => setSecValue(e.target.value)}
                        placeholder="Enter secret token or key..."
                        className="h-8 w-full rounded-md border border-black/[0.12] bg-transparent px-2.5 font-mono text-xs outline-none focus:border-[#2383E2] dark:border-white/[0.14]"
                      />
                    </div>

                    <div className="sm:col-span-2 lg:col-span-3">
                      <input
                        type="text"
                        value={secDesc}
                        onChange={(e) => setSecDesc(e.target.value)}
                        placeholder="Optional description (e.g. Used by Docs Sync Action or Roadmap DB webhook)"
                        className="h-8 w-full rounded-md border border-black/[0.12] bg-transparent px-2.5 text-xs outline-none focus:border-[#2383E2] dark:border-white/[0.14]"
                      />
                    </div>

                    <div className="flex items-end justify-end">
                      <button
                        type="submit"
                        data-testid="save-secret-btn"
                        className="flex h-8 items-center gap-1.5 rounded-md bg-[#37352F] px-3.5 text-xs font-medium text-white hover:bg-[#23221E] dark:bg-[#E6E5E1] dark:text-[#191919]"
                      >
                        <Shield className="h-3.5 w-3.5" />
                        Encrypt &amp; Save
                      </button>
                    </div>
                  </form>
                </section>

                {/* Secrets Table */}
                <section className="overflow-hidden rounded-lg border border-black/[0.08] bg-white dark:border-white/[0.09] dark:bg-[#202020]">
                  <div className="flex flex-wrap items-center justify-between gap-2 border-b border-black/[0.07] px-5 py-3 dark:border-white/[0.08]">
                    <h3 className="text-xs font-semibold text-[#37352F] dark:text-white">
                      Stored Encrypted Secrets ({filteredSecrets.length})
                    </h3>
                    <div className="flex items-center gap-1 text-xs">
                      {(['all', 'workspace', 'database', 'environment'] as const).map((sc) => (
                        <button
                          key={sc}
                          type="button"
                          onClick={() => setSecretScopeFilter(sc)}
                          className={`rounded px-2 py-0.5 text-[11px] font-medium capitalize ${
                            secretScopeFilter === sc
                              ? 'bg-[#37352F] text-white dark:bg-[#E6E5E1] dark:text-[#191919]'
                              : 'text-[#787774] hover:text-[#37352F] dark:hover:text-white'
                          }`}
                        >
                          {sc}
                        </button>
                      ))}
                    </div>
                  </div>

                  {filteredSecrets.length === 0 ? (
                    <div className="px-5 py-8 text-center text-xs text-[#787774]">
                      No encrypted secrets stored in this scope yet. Add a Workspace or Database secret above to reference it in Folio Actions.
                    </div>
                  ) : (
                    <div className="overflow-x-auto">
                      <table className="w-full border-collapse text-left text-xs">
                        <thead>
                          <tr className="border-b border-black/[0.07] bg-[#FBFBFA] text-[11px] font-medium text-[#787774] dark:border-white/[0.08] dark:bg-[#1B1B1B]">
                            <th className="px-5 py-2.5">Secret Name</th>
                            <th className="px-3 py-2.5">Scope</th>
                            <th className="px-3 py-2.5">Encrypted Mask</th>
                            <th className="px-3 py-2.5">Action Syntax</th>
                            <th className="px-3 py-2.5 text-right">Updated</th>
                            <th className="px-5 py-2.5 text-right">Remove</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-black/[0.06] dark:divide-white/[0.07]">
                          {filteredSecrets.map((s) => {
                            const expr = `\${{ secrets.${s.name} }}`;
                            const targetLabel =
                              s.scope === 'database'
                                ? pages[s.scopeId]?.title || s.scopeId
                                : s.scope === 'environment'
                                  ? s.scopeId
                                  : 'All Workspace';
                            return (
                              <tr key={s.id} className="hover:bg-black/[0.02] dark:hover:bg-white/[0.03]">
                                <td className="px-5 py-2.5">
                                  <div className="font-mono font-semibold text-[#37352F] dark:text-white">
                                    {s.name}
                                  </div>
                                  {s.description && (
                                    <div className="text-[11px] text-[#787774]">{s.description}</div>
                                  )}
                                </td>
                                <td className="px-3 py-2.5 font-mono text-[11px] text-[#5A5852] dark:text-[#B4B3AE]">
                                  {s.scope} · {targetLabel}
                                </td>
                                <td className="px-3 py-2.5 font-mono text-[11px] tabular-nums text-[#787774]">
                                  {s.maskedHint}
                                </td>
                                <td className="px-3 py-2.5">
                                  <button
                                    type="button"
                                    onClick={() => copyText(s.id, expr)}
                                    className="inline-flex items-center gap-1 rounded bg-black/[0.05] px-1.5 py-0.5 font-mono text-[11px] text-[#37352F] hover:bg-black/[0.09] dark:bg-white/[0.08] dark:text-[#E6E5E1]"
                                  >
                                    {expr}
                                    {copiedKey === s.id ? (
                                      <Check className="h-3 w-3 text-emerald-600" />
                                    ) : (
                                      <Copy className="h-3 w-3 opacity-60" />
                                    )}
                                  </button>
                                </td>
                                <td className="px-3 py-2.5 text-right font-mono text-[11px] tabular-nums text-[#787774]">
                                  {new Date(s.updatedAt).toLocaleDateString()}
                                </td>
                                <td className="px-5 py-2.5 text-right">
                                  <button
                                    type="button"
                                    onClick={() => handleDeleteSecret(s.id)}
                                    aria-label={`Delete secret ${s.name}`}
                                    className="inline-flex h-7 w-7 items-center justify-center rounded text-[#787774] hover:bg-red-50 hover:text-red-600 dark:hover:bg-red-950/30"
                                  >
                                    <Trash2 className="h-3.5 w-3.5" />
                                  </button>
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  )}
                </section>
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
}
