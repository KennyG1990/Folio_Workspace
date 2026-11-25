import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Copy,
  Database,
  ExternalLink,
  FileJson,
  FileText,
  FolderGit2,
  Link2,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  Unplug,
  Upload,
  X,
} from 'lucide-react';
import type { NotionPage } from '../types/notion';
import { parseImportedDocument, type ImportedPagePayload } from '../lib/notionFeatures';
import {
  buildKotorProjectMigrationBundle,
  planProjectMigration,
  type MigrationDryRunReport,
} from '../lib/activeProjectReadiness';
import {
  buildSampleNotionWorkspaceSnapshot,
  parseNotionSnapshotJson,
  planNotionWorkspaceImport,
  type NotionConflictPolicy,
  type NotionWorkspaceSnapshot,
} from '../lib/notionSyncEngine';

interface NotionConnectionStatusDto {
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

interface NotionObsidianImportModalProps {
  isOpen: boolean;
  existingPages?: Record<string, NotionPage>;
  onClose: () => void;
  onImportPages: (docs: ImportedPagePayload[]) => string[];
  onApplyMigrationPlan?: (
    report: MigrationDryRunReport
  ) => Promise<{ pageIds: string[]; attachmentsSaved: number }>;
}

const SAMPLE_BUNDLE: Array<{ fileName: string; content: string }> = [
  {
    fileName: 'Q4 Launch Architecture a1b2c3d4e5f60718293a4b5c6d7e8f90.md',
    content: `---
tags: [architecture, migration, obsidian]
---
# Q4 Launch Architecture

> [!tip] Zero-knowledge sync verified across offline SQLite and browser IndexedDB.

## Core Decisions
- Replace cloud lock-in with local-first encrypted CRDT storage
- Connect [[Welcome to Folio]] to our agent workflows
- [ ] Run end-to-end backup verification before cutover
`,
  },
  {
    fileName: 'Notion Sprint Tracker 9f8e7d6c5b4a3210fedcba9876543210.csv',
    content: `Task,Status,Points,Due Date,Done
Migrate Notion docs to Folio,Shipped,5,2026-11-28,true
Enable E2EE recovery key backup,In Progress,8,2026-12-03,false
Wire MCP agent handoff board,Backlog,3,2026-12-09,false`,
  },
];

export function NotionObsidianImportModal({
  isOpen,
  existingPages = {},
  onClose,
  onImportPages,
  onApplyMigrationPlan,
}: NotionObsidianImportModalProps) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const snapshotInputRef = useRef<HTMLInputElement | null>(null);

  const [activeTab, setActiveTab] = useState<'notion' | 'files'>('notion');

  // Notion Connection & Snapshot state
  const [notionStatus, setNotionStatus] = useState<NotionConnectionStatusDto | null>(null);
  const [loadingStatus, setLoadingStatus] = useState(false);
  const [connectingOAuth, setConnectingOAuth] = useState(false);
  const [scanningWorkspace, setScanningWorkspace] = useState(false);
  const [notionError, setNotionError] = useState<string | null>(null);
  const [setupExpanded, setSetupExpanded] = useState(false);
  const [copiedCallback, setCopiedCallback] = useState(false);

  const [activeSnapshot, setActiveSnapshot] = useState<NotionWorkspaceSnapshot | null>(null);
  const [conflictPolicy, setConflictPolicy] = useState<NotionConflictPolicy>('update_existing');
  const [selectedRootIds, setSelectedRootIds] = useState<string[] | null>(null); // null = entire workspace
  const [showGuardrailLedger, setShowGuardrailLedger] = useState(true);
  const [applyingImport, setApplyingImport] = useState(false);

  // Markdown / CSV / Continuity Pack state
  const [stagedDocs, setStagedDocs] = useState<ImportedPagePayload[]>([]);
  const [stagedMigrationReport, setStagedMigrationReport] =
    useState<MigrationDryRunReport | null>(null);
  const [pasteFileName, setPasteFileName] = useState(
    'Imported Notes a1b2c3d4e5f60718293a4b5c6d7e8f90.md'
  );
  const [pasteContent, setPasteContent] = useState('');
  const [isDragging, setIsDragging] = useState(false);

  const refreshNotionStatus = useCallback(async () => {
    setLoadingStatus(true);
    try {
      const res = await fetch('/api/notion/status');
      if (res.ok) {
        const data = (await res.json()) as { status?: NotionConnectionStatusDto };
        if (data.status) {
          setNotionStatus(data.status);
        }
      }
    } catch {
      // Offline or unreachable; snapshot import still works locally
    } finally {
      setLoadingStatus(false);
    }
  }, []);

  useEffect(() => {
    if (!isOpen) return;
    setNotionError(null);
    void refreshNotionStatus();
  }, [isOpen, refreshNotionStatus]);

  const handleScanConnectedNotion = useCallback(async () => {
    setScanningWorkspace(true);
    setNotionError(null);
    try {
      const res = await fetch('/api/notion/fetch-workspace', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ maxPages: 250, includeRowBodies: true }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        snapshot?: NotionWorkspaceSnapshot;
        error?: string;
      };
      if (!res.ok || !data.snapshot) {
        setNotionError(data.error || 'Could not fetch Notion workspace.');
        return;
      }
      setSelectedRootIds(null);
      setActiveSnapshot(data.snapshot);
    } catch {
      setNotionError('Network error while scanning Notion workspace.');
    } finally {
      setScanningWorkspace(false);
    }
  }, []);

  // Listen for Notion OAuth popup completion via postMessage
  useEffect(() => {
    if (!isOpen) return;
    const onMessage = (event: MessageEvent) => {
      const origin = event.origin || '';
      const allowedOrigin =
        origin === window.location.origin ||
        origin.endsWith('.run.app') ||
        origin.includes('localhost') ||
        origin.includes('127.0.0.1');
      if (!allowedOrigin) return;

      const payload = event.data as {
        type?: string;
        provider?: string;
        error?: string;
      } | null;
      if (!payload || payload.provider !== 'notion') return;

      if (payload.type === 'OAUTH_AUTH_SUCCESS') {
        setConnectingOAuth(false);
        setNotionError(null);
        void refreshNotionStatus().then(() => {
          void handleScanConnectedNotion();
        });
      } else if (payload.type === 'OAUTH_AUTH_ERROR') {
        setConnectingOAuth(false);
        setNotionError(payload.error || 'Notion authorization was cancelled or failed.');
      }
    };

    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, [handleScanConnectedNotion, isOpen, refreshNotionStatus]);

  const hlc = useMemo(() => `${Date.now()}-0000-imp`, [isOpen, activeSnapshot, conflictPolicy]);

  const notionPlan = useMemo(() => {
    if (!activeSnapshot) return null;
    return planNotionWorkspaceImport(
      existingPages,
      activeSnapshot,
      {
        conflictPolicy,
        selectedSourceIds: selectedRootIds ?? undefined,
      },
      hlc
    );
  }, [activeSnapshot, conflictPolicy, existingPages, hlc, selectedRootIds]);

  if (!isOpen) return null;

  const effectiveCallbackUrl =
    notionStatus?.callbackUrl ||
    (typeof window !== 'undefined'
      ? `${window.location.origin}/auth/notion/callback`
      : '/auth/notion/callback');

  const handleConnectNotionPopup = async () => {
    setConnectingOAuth(true);
    setNotionError(null);
    try {
      const res = await fetch('/api/notion/oauth/url');
      const data = (await res.json().catch(() => ({}))) as { url?: string; error?: string };
      if (!res.ok || !data.url) {
        setConnectingOAuth(false);
        setSetupExpanded(true);
        setNotionError(
          data.error ||
            'Configure NOTION_CLIENT_ID and NOTION_CLIENT_SECRET in server secrets first, or use a Notion .json snapshot below.'
        );
        return;
      }
      const popup = window.open(
        data.url,
        'folio_notion_oauth',
        'width=620,height=740,noopener=no'
      );
      if (!popup) {
        setConnectingOAuth(false);
        setNotionError('Popup blocked by browser. Allow popups for this tab and try again.');
      }
    } catch {
      setConnectingOAuth(false);
      setNotionError('Unable to reach server to start Notion OAuth.');
    }
  };

  const handleDisconnectNotion = async () => {
    try {
      await fetch('/api/notion/connection', { method: 'DELETE' });
      setActiveSnapshot(null);
      await refreshNotionStatus();
    } catch {
      setNotionError('Unable to disconnect Notion session right now.');
    }
  };

  const handleCopyCallbackUrl = async () => {
    try {
      await navigator.clipboard.writeText(effectiveCallbackUrl);
      setCopiedCallback(true);
      setTimeout(() => setCopiedCallback(false), 1800);
    } catch {
      // Clipboard blocked in restricted context
    }
  };

  const handleSnapshotFileUpload = async (files: FileList | null) => {
    const file = files?.[0];
    if (!file) return;
    setNotionError(null);
    if (file.size > 12_000_000) {
      setNotionError('Snapshot file exceeds 12 MB safety limit.');
      return;
    }
    const rawText = await file.text();
    const parsed = parseNotionSnapshotJson(rawText);
    if (!parsed.ok) {
      setNotionError(parsed.error);
      return;
    }
    setSelectedRootIds(null);
    setActiveSnapshot(parsed.snapshot);
  };

  const handleLoadSampleNotionWorkspace = () => {
    setNotionError(null);
    setSelectedRootIds(null);
    setActiveSnapshot(buildSampleNotionWorkspaceSnapshot());
  };

  const toggleRootSelection = (sourceId: string, allRootIds: string[]) => {
    const currentSet = new Set(selectedRootIds ?? allRootIds);
    if (currentSet.has(sourceId)) {
      currentSet.delete(sourceId);
    } else {
      currentSet.add(sourceId);
    }
    if (currentSet.size === allRootIds.length) {
      setSelectedRootIds(null);
    } else {
      setSelectedRootIds(Array.from(currentSet));
    }
  };

  const ingestFiles = async (fileList: FileList | File[]) => {
    const files = Array.from(fileList).slice(0, 20);
    const parsed: ImportedPagePayload[] = [];
    for (const file of files) {
      if (file.name.toLowerCase().endsWith('.json')) {
        const rawText = await file.text();
        const snap = parseNotionSnapshotJson(rawText);
        if (snap.ok) {
          setActiveTab('notion');
          setSelectedRootIds(null);
          setActiveSnapshot(snap.snapshot);
          return;
        }
      }
      if (file.size > 2_000_000) continue;
      const text = await file.text();
      parsed.push(parseImportedDocument(file.name, text, hlc));
    }
    if (parsed.length > 0) {
      setStagedMigrationReport(null);
      setStagedDocs((prev) => [...prev, ...parsed]);
    }
  };

  const handleParsePaste = () => {
    if (!pasteContent.trim()) return;
    const parsed = parseImportedDocument(
      pasteFileName.trim() || 'Imported Note.md',
      pasteContent,
      hlc
    );
    setStagedMigrationReport(null);
    setStagedDocs((prev) => [...prev, parsed]);
    setPasteContent('');
  };

  const handleLoadSampleBundle = () => {
    const parsed = SAMPLE_BUNDLE.map((item) =>
      parseImportedDocument(item.fileName, item.content, hlc)
    );
    setStagedMigrationReport(null);
    setStagedDocs(parsed);
  };

  const handleStageKotorContinuityPack = () => {
    const bundle = buildKotorProjectMigrationBundle();
    const report = planProjectMigration(existingPages, bundle, hlc);
    setStagedDocs([]);
    setStagedMigrationReport(report);
  };

  const handleConfirmImport = async () => {
    if (activeTab === 'notion') {
      if (!notionPlan || notionPlan.plannedPages.length === 0 || !onApplyMigrationPlan) return;
      setApplyingImport(true);
      try {
        await onApplyMigrationPlan(notionPlan);
        setActiveSnapshot(null);
        onClose();
      } finally {
        setApplyingImport(false);
      }
      return;
    }

    if (stagedMigrationReport && onApplyMigrationPlan) {
      setApplyingImport(true);
      try {
        await onApplyMigrationPlan(stagedMigrationReport);
        setStagedMigrationReport(null);
        onClose();
      } finally {
        setApplyingImport(false);
      }
      return;
    }
    if (stagedDocs.length === 0) return;
    onImportPages(stagedDocs);
    setStagedDocs([]);
    onClose();
  };

  const canConfirm =
    activeTab === 'notion'
      ? Boolean(notionPlan && notionPlan.plannedPages.length > 0 && onApplyMigrationPlan)
      : stagedDocs.length > 0 || Boolean(stagedMigrationReport);

  const primaryLabel =
    activeTab === 'notion'
      ? notionPlan && notionPlan.plannedPages.length > 0
        ? `Import Faithfully into Folio (${notionPlan.plannedPages.length})`
        : 'Import into Folio'
      : stagedMigrationReport
        ? `Import Project Pack (${stagedMigrationReport.plannedPages.length})`
        : `Import ${stagedDocs.length > 0 ? `(${stagedDocs.length})` : ''} into Vault`;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 px-4 backdrop-blur-[2px]"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-label="Connect to Notion and Import Workspace"
        data-testid="notion-obsidian-import-modal"
        onClick={(e) => e.stopPropagation()}
        className="folio-aero-popover flex max-h-[86vh] w-full max-w-3xl flex-col overflow-hidden rounded-2xl border border-black/[0.1] bg-white shadow-2xl dark:border-white/[0.12] dark:bg-[#20201F]"
      >
        {/* Header + Segmented Mode Switcher */}
        <div className="space-y-3 border-b border-black/[0.07] px-5 py-3.5 dark:border-white/[0.08]">
          <div className="flex items-start justify-between gap-3">
            <div className="flex min-w-0 items-center gap-2.5">
              <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-[#2383E2]/12 text-[#2383E2] dark:bg-[#2383E2]/20 dark:text-[#68B5F8]">
                <Link2 className="h-4 w-4" />
              </span>
              <div className="min-w-0">
                <h2 className="truncate text-sm font-semibold text-[#2C2B28] dark:text-[#F1F1EF]">
                  Notion Workspace Connector &amp; Importer
                </h2>
                <p className="text-[11.5px] text-[#757470] dark:text-[#9B9A97]">
                  Connect directly to Notion or import workspace exports with structural guardrails
                </p>
              </div>
            </div>

            <button
              type="button"
              onClick={onClose}
              aria-label="Close importer"
              className="shrink-0 rounded-lg p-1.5 text-[#787774] transition-colors hover:bg-black/[0.06] dark:hover:bg-white/[0.08]"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          <div
            role="tablist"
            aria-label="Import source mode"
            className="inline-flex items-center gap-1 rounded-xl bg-black/[0.05] p-1 dark:bg-white/[0.07]"
          >
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'notion'}
              data-testid="import-tab-notion"
              onClick={() => setActiveTab('notion')}
              className={`rounded-lg px-3 py-1 text-xs font-medium whitespace-nowrap shrink-0 transition-colors ${
                activeTab === 'notion'
                  ? 'bg-white text-[#2C2B28] shadow-2xs dark:bg-[#2E2E2C] dark:text-white'
                  : 'text-[#6B6963] hover:text-[#2C2B28] dark:text-[#A8A7A2] dark:hover:text-white'
              }`}
            >
              Connect to Notion
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'files'}
              data-testid="import-tab-files"
              onClick={() => setActiveTab('files')}
              className={`rounded-lg px-3 py-1 text-xs font-medium whitespace-nowrap shrink-0 transition-colors ${
                activeTab === 'files'
                  ? 'bg-white text-[#2C2B28] shadow-2xs dark:bg-[#2E2E2C] dark:text-white'
                  : 'text-[#6B6963] hover:text-[#2C2B28] dark:text-[#A8A7A2] dark:hover:text-white'
              }`}
            >
              Files &amp; Markdown
            </button>
          </div>
        </div>

        {/* Scrollable Body */}
        <div className="flex-1 space-y-4 overflow-y-auto p-5">
          {activeTab === 'notion' ? (
            <>
              {/* 1. Live Notion Connection Card */}
              <div className="rounded-2xl border border-black/[0.08] bg-[#F8F8F6] p-4 dark:border-white/[0.09] dark:bg-[#191918]">
                <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-center">
                  <div className="min-w-0 space-y-1">
                    <div className="flex items-center gap-2">
                      <span className="text-base leading-none">
                        {notionStatus?.workspaceIcon || '📓'}
                      </span>
                      <span className="truncate text-[13.5px] font-semibold text-[#2C2B28] dark:text-[#F1F1EF]">
                        {notionStatus?.connected
                          ? notionStatus.workspaceName || 'Connected Notion Workspace'
                          : 'Connect your Notion workspace'}
                      </span>
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5 text-[11.5px] text-[#6E6C66] dark:text-[#9E9D98]">
                      {loadingStatus ? (
                        <span>Checking connection status…</span>
                      ) : notionStatus?.connected ? (
                        <>
                          <span className="font-medium text-[#0F7B6C] dark:text-[#4DAB9A]">
                            Connected
                          </span>
                          <span aria-hidden="true">·</span>
                          <span>
                            {notionStatus.authMethod === 'oauth'
                              ? 'Notion OAuth 2.0'
                              : 'Server Integration Token'}
                          </span>
                          {notionStatus.ownerName && (
                            <>
                              <span aria-hidden="true">·</span>
                              <span>{notionStatus.ownerName}</span>
                            </>
                          )}
                        </>
                      ) : (
                        <span>
                          Sign in with Notion to pull pages, subpages, databases, relations, and row content directly into Folio.
                        </span>
                      )}
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    {notionStatus?.connected ? (
                      <>
                        <button
                          type="button"
                          data-testid="notion-scan-workspace-btn"
                          disabled={scanningWorkspace}
                          onClick={() => void handleScanConnectedNotion()}
                          className="inline-flex h-8.5 items-center gap-1.5 rounded-xl bg-[#2383E2] px-3.5 text-xs font-semibold text-white whitespace-nowrap shrink-0 transition-colors hover:bg-[#1B6EC2] disabled:opacity-50"
                        >
                          <RefreshCw
                            className={`h-3.5 w-3.5 ${scanningWorkspace ? 'animate-spin' : ''}`}
                          />
                          <span>
                            {scanningWorkspace ? 'Scanning Notion…' : 'Scan Entire Workspace'}
                          </span>
                        </button>
                        {notionStatus.authMethod === 'oauth' && (
                          <button
                            type="button"
                            data-testid="notion-disconnect-btn"
                            onClick={() => void handleDisconnectNotion()}
                            className="inline-flex h-8.5 items-center gap-1.5 rounded-xl border border-black/[0.1] bg-white px-3 text-xs font-medium text-[#5A5852] whitespace-nowrap shrink-0 hover:bg-black/[0.04] dark:border-white/[0.12] dark:bg-[#242423] dark:text-[#C8C7C3]"
                          >
                            <Unplug className="h-3.5 w-3.5" />
                            <span>Disconnect</span>
                          </button>
                        )}
                      </>
                    ) : (
                      <button
                        type="button"
                        data-testid="notion-connect-oauth-btn"
                        disabled={connectingOAuth}
                        onClick={() => void handleConnectNotionPopup()}
                        className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-[#2383E2] px-4 text-xs font-semibold text-white whitespace-nowrap shrink-0 transition-colors hover:bg-[#1B6EC2] disabled:opacity-50"
                      >
                        <ExternalLink className="h-3.5 w-3.5" />
                        <span>
                          {connectingOAuth ? 'Waiting for Notion…' : 'Connect Notion Workspace'}
                        </span>
                      </button>
                    )}
                  </div>
                </div>

                {/* Secondary Actions: Snapshot JSON Upload, Sample Workspace Preview, & Setup Instructions */}
                <div className="mt-3.5 flex flex-wrap items-center justify-between gap-2 border-t border-black/[0.06] pt-3 dark:border-white/[0.07]">
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      data-testid="notion-upload-snapshot-btn"
                      onClick={() => snapshotInputRef.current?.click()}
                      className="inline-flex h-8 items-center gap-1.5 rounded-xl border border-black/[0.1] bg-white px-3 text-xs font-medium text-[#37352F] whitespace-nowrap shrink-0 hover:bg-black/[0.03] dark:border-white/[0.12] dark:bg-[#252524] dark:text-[#E6E5E1] dark:hover:bg-white/[0.06]"
                    >
                      <FileJson className="h-3.5 w-3.5 text-[#2383E2]" />
                      <span>Load Notion .json Snapshot</span>
                    </button>
                    <button
                      type="button"
                      data-testid="notion-load-sample-snapshot-btn"
                      onClick={handleLoadSampleNotionWorkspace}
                      className="inline-flex h-8 items-center gap-1.5 rounded-xl border border-[#0F7B6C]/30 bg-[#0F7B6C]/[0.08] px-3 text-xs font-medium text-[#0F7B6C] whitespace-nowrap shrink-0 hover:bg-[#0F7B6C]/[0.14] dark:text-[#4DAB9A]"
                    >
                      <ShieldCheck className="h-3.5 w-3.5" />
                      <span>Preview Sample Notion Workspace</span>
                    </button>
                    <input
                      ref={snapshotInputRef}
                      data-testid="notion-upload-snapshot-input"
                      type="file"
                      accept=".json,application/json"
                      className="hidden"
                      onChange={(e) => {
                        void handleSnapshotFileUpload(e.target.files);
                        e.target.value = '';
                      }}
                    />
                  </div>

                  <button
                    type="button"
                    data-testid="notion-setup-toggle-btn"
                    aria-expanded={setupExpanded}
                    onClick={() => setSetupExpanded((v) => !v)}
                    className="inline-flex items-center gap-1 text-xs font-medium text-[#6E6C66] whitespace-nowrap shrink-0 hover:text-[#2C2B28] dark:text-[#9E9D98] dark:hover:text-white"
                  >
                    {setupExpanded ? (
                      <ChevronDown className="h-3.5 w-3.5" />
                    ) : (
                      <ChevronRight className="h-3.5 w-3.5" />
                    )}
                    <span>OAuth &amp; Callback Setup</span>
                  </button>
                </div>

                {setupExpanded && (
                  <div
                    data-testid="notion-setup-panel"
                    className="mt-3 space-y-2 rounded-xl border border-black/[0.07] bg-white p-3.5 text-xs text-[#4A4843] dark:border-white/[0.08] dark:bg-[#222221] dark:text-[#C8C7C3]"
                  >
                    <div className="font-medium text-[#2C2B28] dark:text-[#F1F1EF]">
                      Notion Integration Configuration (Server-Managed Credentials)
                    </div>
                    <ol className="list-decimal space-y-1.5 pl-4 text-[11.5px] leading-relaxed">
                      <li>
                        Open{' '}
                        <span className="font-mono text-[#2383E2] dark:text-[#68B5F8]">
                          https://www.notion.so/profile/integrations
                        </span>{' '}
                        and create a Public Integration (OAuth) or Internal Integration.
                      </li>
                      <li>
                        For OAuth, register this exact Redirect URI in your Notion integration settings:
                        <div className="mt-1 flex items-center justify-between gap-2 rounded-lg border border-black/[0.08] bg-[#F7F7F5] px-2.5 py-1.5 font-mono text-[11px] text-[#2C2B28] dark:border-white/[0.1] dark:bg-[#181817] dark:text-[#E6E5E1]">
                          <span className="truncate" data-testid="notion-callback-url-text">
                            {effectiveCallbackUrl}
                          </span>
                          <button
                            type="button"
                            onClick={() => void handleCopyCallbackUrl()}
                            className="inline-flex items-center gap-1 rounded-md px-2 py-0.5 font-sans text-[11px] font-medium text-[#2383E2] whitespace-nowrap shrink-0 hover:bg-[#2383E2]/10 dark:text-[#68B5F8]"
                          >
                            {copiedCallback ? (
                              <>
                                <Check className="h-3 w-3" />
                                <span>Copied</span>
                              </>
                            ) : (
                              <>
                                <Copy className="h-3 w-3" />
                                <span>Copy URI</span>
                              </>
                            )}
                          </button>
                        </div>
                      </li>
                      <li>
                        Add <code className="font-mono">NOTION_CLIENT_ID</code> and{' '}
                        <code className="font-mono">NOTION_CLIENT_SECRET</code> (or{' '}
                        <code className="font-mono">NOTION_API_TOKEN</code> for an Internal Integration) in your server environment secrets, then click{' '}
                        <strong>Connect Notion Workspace</strong>.
                      </li>
                    </ol>
                  </div>
                )}

                {notionError && (
                  <div
                    role="alert"
                    data-testid="notion-error-banner"
                    className="mt-3 flex items-start gap-2 rounded-xl border border-amber-600/30 bg-amber-500/[0.08] px-3 py-2.5 text-xs text-amber-900 dark:text-amber-200"
                  >
                    <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-600 dark:text-amber-400" />
                    <span>{notionError}</span>
                  </div>
                )}
              </div>

              {/* 2. Interactive Guardrail & Compatibility Preflight Report */}
              {notionPlan && activeSnapshot && (
                <div
                  data-testid="notion-guardrail-preflight"
                  className="space-y-3.5 rounded-2xl border border-[#0F7B6C]/30 bg-[#0F7B6C]/[0.04] p-4 dark:border-[#4DAB9A]/25 dark:bg-[#0F7B6C]/[0.07]"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <ShieldCheck className="h-4 w-4 text-[#0F7B6C] dark:text-[#4DAB9A]" />
                      <span className="text-[13px] font-semibold text-[#2C2B28] dark:text-[#F1F1EF]">
                        Compatibility &amp; Guardrail Preflight · {notionPlan.workspaceName}
                      </span>
                    </div>

                    {/* Conflict Policy Selector */}
                    <div className="flex items-center gap-1 rounded-xl border border-black/[0.08] bg-white p-0.5 text-[11.5px] dark:border-white/[0.1] dark:bg-[#222221]">
                      <button
                        type="button"
                        data-testid="conflict-policy-update-btn"
                        onClick={() => setConflictPolicy('update_existing')}
                        className={`rounded-lg px-2.5 py-1 font-medium whitespace-nowrap shrink-0 transition-colors ${
                          conflictPolicy === 'update_existing'
                            ? 'bg-[#2383E2] text-white'
                            : 'text-[#6B6963] hover:text-[#2C2B28] dark:text-[#A8A7A2] dark:hover:text-white'
                        }`}
                      >
                        Update existing
                      </button>
                      <button
                        type="button"
                        data-testid="conflict-policy-skip-btn"
                        onClick={() => setConflictPolicy('skip_existing')}
                        className={`rounded-lg px-2.5 py-1 font-medium whitespace-nowrap shrink-0 transition-colors ${
                          conflictPolicy === 'skip_existing'
                            ? 'bg-[#2383E2] text-white'
                            : 'text-[#6B6963] hover:text-[#2C2B28] dark:text-[#A8A7A2] dark:hover:text-white'
                        }`}
                      >
                        Skip imported
                      </button>
                    </div>
                  </div>

                  {/* Unboxed Tabular Metrics Summary */}
                  <div
                    data-testid="notion-preflight-metrics"
                    className="flex flex-wrap items-center gap-x-2 gap-y-1 font-mono text-[11px] tabular-nums text-[#4E4C47] dark:text-[#C2C1BC]"
                  >
                    <span>Create: {notionPlan.createCount}</span>
                    <span aria-hidden="true">·</span>
                    <span>Update: {notionPlan.updateCount}</span>
                    <span aria-hidden="true">·</span>
                    <span>Skip: {notionPlan.skippedCount}</span>
                    <span aria-hidden="true">·</span>
                    <span>Duplicates: {notionPlan.duplicateCount}</span>
                    <span aria-hidden="true">·</span>
                    <span>
                      Databases: {notionPlan.databaseCount} ({notionPlan.databaseRowCount} rows,{' '}
                      {notionPlan.databaseRowPageCount} row pages)
                    </span>
                    <span aria-hidden="true">·</span>
                    <span>Hierarchy links: {notionPlan.preservedHierarchyLinks}</span>
                    <span aria-hidden="true">·</span>
                    <span>Remapped links: {notionPlan.remappedWikiLinksCount}</span>
                    <span aria-hidden="true">·</span>
                    <span>Safely adapted: {notionPlan.adaptedCount}</span>
                  </div>

                  {/* Scope Selection: Entire Workspace vs Individual Root Trees */}
                  {notionPlan.rootItems.length > 0 && (
                    <div className="space-y-1.5 rounded-xl border border-black/[0.07] bg-white p-3 dark:border-white/[0.08] dark:bg-[#232322]">
                      <div className="flex items-center justify-between text-[11.5px]">
                        <span className="font-medium text-[#37352F] dark:text-[#E6E5E1]">
                          Workspace Scope ({selectedRootIds === null ? 'Entire workspace' : `${selectedRootIds.length} root section(s)`})
                        </span>
                        {selectedRootIds !== null && (
                          <button
                            type="button"
                            onClick={() => setSelectedRootIds(null)}
                            className="text-[11px] font-medium text-[#2383E2] hover:underline dark:text-[#68B5F8]"
                          >
                            Select entire workspace
                          </button>
                        )}
                      </div>

                      <div className="max-h-40 space-y-1 overflow-y-auto pr-1">
                        {notionPlan.rootItems.map((root) => {
                          const allIds = notionPlan.rootItems.map((r) => r.sourceId);
                          const isChecked =
                            selectedRootIds === null || selectedRootIds.includes(root.sourceId);
                          return (
                            <label
                              key={root.sourceId}
                              className="flex cursor-pointer items-center justify-between gap-3 rounded-lg px-2 py-1.5 text-xs hover:bg-black/[0.035] dark:hover:bg-white/[0.05]"
                            >
                              <span className="flex min-w-0 items-center gap-2">
                                <input
                                  type="checkbox"
                                  checked={isChecked}
                                  onChange={() => toggleRootSelection(root.sourceId, allIds)}
                                  className="h-3.5 w-3.5 accent-[#2383E2]"
                                />
                                <span className="truncate font-medium text-[#2C2B28] dark:text-[#F1F1EF]">
                                  {root.icon} {root.title}
                                </span>
                              </span>
                              <span className="shrink-0 font-mono text-[10.5px] tabular-nums text-[#757470] dark:text-[#9B9A97]">
                                {root.kind === 'database'
                                  ? `${root.rowCount} rows`
                                  : `${root.descendantCount} subpages`}
                                {root.alreadyImported ? ' · imported' : ''}
                              </span>
                            </label>
                          );
                        })}
                      </div>
                    </div>
                  )}

                  {/* Guardrail & Adaptation Ledger */}
                  {notionPlan.guardrailNotices.length > 0 && (
                    <div className="rounded-xl border border-black/[0.07] bg-white p-3 dark:border-white/[0.08] dark:bg-[#232322]">
                      <button
                        type="button"
                        data-testid="toggle-guardrail-ledger-btn"
                        aria-expanded={showGuardrailLedger}
                        onClick={() => setShowGuardrailLedger((v) => !v)}
                        className="flex w-full items-center justify-between text-left text-xs font-medium text-[#2C2B28] dark:text-[#E6E5E1]"
                      >
                        <span>
                          Guardrail &amp; Content Preservation Log ({notionPlan.guardrailNotices.length})
                        </span>
                        {showGuardrailLedger ? (
                          <ChevronDown className="h-3.5 w-3.5 text-[#787774]" />
                        ) : (
                          <ChevronRight className="h-3.5 w-3.5 text-[#787774]" />
                        )}
                      </button>

                      {showGuardrailLedger && (
                        <ul
                          data-testid="notion-guardrail-notices"
                          className="mt-2 max-h-36 space-y-1.5 overflow-y-auto text-[11.5px] text-[#5A5852] dark:text-[#B8B7B2]"
                        >
                          {notionPlan.guardrailNotices.map((notice) => (
                            <li
                              key={notice.id}
                              className="flex items-start justify-between gap-2 rounded-lg bg-[#F7F7F5] px-2.5 py-1.5 dark:bg-[#1B1B1A]"
                            >
                              <span className="leading-snug">
                                <strong className="font-medium text-[#2C2B28] dark:text-[#EAE9E5]">
                                  {notice.pageTitle}:
                                </strong>{' '}
                                {notice.summary}
                              </span>
                              <span className="shrink-0 font-mono text-[10px] text-[#787774]">
                                {notice.severity}
                              </span>
                            </li>
                          ))}
                        </ul>
                      )}
                    </div>
                  )}
                </div>
              )}
            </>
          ) : (
            <>
              {/* Dropzone for .md / .csv / .json */}
              <div
                onDragOver={(e) => {
                  e.preventDefault();
                  setIsDragging(true);
                }}
                onDragLeave={() => setIsDragging(false)}
                onDrop={(e) => {
                  e.preventDefault();
                  setIsDragging(false);
                  if (e.dataTransfer.files?.length) {
                    void ingestFiles(e.dataTransfer.files);
                  }
                }}
                className={`flex flex-col items-center justify-center rounded-2xl border-2 border-dashed px-4 py-6 text-center transition-colors ${
                  isDragging
                    ? 'border-[#2383E2] bg-[#2383E2]/[0.06]'
                    : 'border-black/[0.12] bg-[#FBFBFA] dark:border-white/[0.14] dark:bg-[#1C1C1B]'
                }`}
              >
                <Upload className="h-6 w-6 text-[#787774]" />
                <p className="mt-2 text-xs font-medium text-[#37352F] dark:text-[#E6E5E1]">
                  Drop Notion <code className="font-mono">.md</code> / <code className="font-mono">.csv</code> / <code className="font-mono">.json</code> exports or Obsidian vault notes here
                </p>
                <p className="mt-0.5 text-[11px] text-[#787774]">
                  Strips Notion 32-char UUIDs, parses YAML frontmatter tags &amp; callouts, and converts CSVs into live encrypted Databases.
                </p>
                <div className="mt-3 flex flex-wrap items-center justify-center gap-2">
                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    className="rounded-xl bg-[#37352F] px-3 py-1.5 text-xs font-medium text-white whitespace-nowrap shrink-0 hover:bg-[#262520] dark:bg-[#E6E5E1] dark:text-[#191919]"
                  >
                    Choose .md / .csv Files
                  </button>
                  <button
                    type="button"
                    data-testid="load-sample-import-btn"
                    onClick={handleLoadSampleBundle}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-[#2383E2]/35 bg-[#2383E2]/10 px-3 py-1.5 text-xs font-medium text-[#2383E2] whitespace-nowrap shrink-0 hover:bg-[#2383E2]/15"
                  >
                    <Sparkles className="h-3.5 w-3.5" />
                    Load Notion + Obsidian Sample Bundle
                  </button>
                  {onApplyMigrationPlan && (
                    <button
                      type="button"
                      data-testid="load-kotor-migration-pack-btn"
                      onClick={handleStageKotorContinuityPack}
                      className="inline-flex items-center gap-1.5 rounded-xl border border-[#0F7B6C]/35 bg-[#0F7B6C]/10 px-3 py-1.5 text-xs font-medium text-[#0F7B6C] whitespace-nowrap shrink-0 hover:bg-[#0F7B6C]/15 dark:text-[#4DAB9A]"
                    >
                      <FolderGit2 className="h-3.5 w-3.5" />
                      Load KotOR Active Project Pack
                    </button>
                  )}
                </div>
                <input
                  ref={fileInputRef}
                  type="file"
                  accept=".md,.markdown,.csv,.txt,.json"
                  multiple
                  className="hidden"
                  onChange={(e) => {
                    if (e.target.files) void ingestFiles(e.target.files);
                    e.target.value = '';
                  }}
                />
              </div>

              {/* Paste Markdown or CSV directly */}
              <div className="rounded-2xl border border-black/[0.08] p-3.5 dark:border-white/[0.09]">
                <div className="mb-2 flex items-center justify-between gap-2">
                  <span className="text-xs font-medium text-[#37352F] dark:text-[#E6E5E1]">
                    Or paste Markdown / CSV directly
                  </span>
                  <input
                    type="text"
                    value={pasteFileName}
                    onChange={(e) => setPasteFileName(e.target.value)}
                    aria-label="Filename hint (.md or .csv)"
                    className="h-7 w-64 rounded-lg border border-black/[0.1] bg-transparent px-2 font-mono text-[11px] text-[#5C5A54] outline-none dark:border-white/[0.12] dark:text-[#A3A29E]"
                  />
                </div>
                <textarea
                  value={pasteContent}
                  onChange={(e) => setPasteContent(e.target.value)}
                  rows={3}
                  placeholder="Paste Notion Markdown, Obsidian note with --- tags: [...] ---, or CSV rows..."
                  className="w-full rounded-xl border border-black/[0.09] bg-[#FAFAFA] p-2.5 font-mono text-xs text-[#37352F] outline-none focus:border-[#2383E2] dark:border-white/[0.1] dark:bg-[#1B1B1B] dark:text-[#E6E5E1]"
                />
                <div className="mt-2 flex justify-end">
                  <button
                    type="button"
                    disabled={!pasteContent.trim()}
                    onClick={handleParsePaste}
                    className="rounded-xl border border-black/[0.1] px-2.5 py-1 text-xs font-medium text-[#37352F] whitespace-nowrap shrink-0 hover:bg-black/[0.04] disabled:opacity-40 dark:border-white/[0.12] dark:text-[#E6E5E1]"
                  >
                    Stage Pasted Document
                  </button>
                </div>
              </div>

              {/* Staged Active-Project Migration Dry-Run Report */}
              {stagedMigrationReport && (
                <div
                  data-testid="staged-migration-report"
                  className="space-y-2.5 rounded-2xl border border-[#0F7B6C]/30 bg-[#0F7B6C]/[0.05] p-3.5"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="flex items-center gap-1.5 text-xs font-semibold text-[#0F7B6C] dark:text-[#4DAB9A]">
                      <CheckCircle2 className="h-3.5 w-3.5" />
                      Dry-Run Continuity Report · {stagedMigrationReport.plannedPages.length} project artifacts
                    </span>
                    <button
                      type="button"
                      onClick={() => setStagedMigrationReport(null)}
                      className="text-[11px] text-[#787774] hover:text-[#37352F] dark:hover:text-white"
                    >
                      Clear
                    </button>
                  </div>
                  <div className="flex flex-wrap items-center gap-2 font-mono text-[11px] tabular-nums text-[#5A5852] dark:text-[#B4B3AE]">
                    <span>Create: {stagedMigrationReport.createCount}</span>
                    <span aria-hidden="true">·</span>
                    <span>Idempotent update: {stagedMigrationReport.updateCount}</span>
                    <span aria-hidden="true">·</span>
                    <span>Duplicates: {stagedMigrationReport.duplicateCount}</span>
                    <span aria-hidden="true">·</span>
                    <span>Hierarchy edges: {stagedMigrationReport.preservedHierarchyLinks}</span>
                    <span aria-hidden="true">·</span>
                    <span>Remapped links: {stagedMigrationReport.remappedWikiLinksCount}</span>
                    <span aria-hidden="true">·</span>
                    <span>
                      Attachments SHA-256 verified: {stagedMigrationReport.verifiedAttachmentsCount}/
                      {stagedMigrationReport.verifiedAttachments.length}
                    </span>
                  </div>
                  <div className="space-y-1.5">
                    {stagedMigrationReport.plannedPages.map((p) => (
                      <div
                        key={p.targetPageId}
                        className="flex items-center justify-between gap-3 rounded-xl border border-black/[0.07] bg-white px-3 py-2 text-xs dark:border-white/[0.08] dark:bg-[#252525]"
                      >
                        <span className="truncate font-medium text-[#37352F] dark:text-white">
                          {p.icon} {p.title}
                        </span>
                        <span className="shrink-0 font-mono text-[10.5px] tabular-nums text-[#787774]">
                          {p.action.toUpperCase()} ·{' '}
                          {p.resolvedParentPageId ? `child of ${p.resolvedParentPageId}` : 'root project'}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Staged Preview */}
              {stagedDocs.length > 0 && (
                <div
                  data-testid="staged-import-list"
                  className="space-y-2 rounded-2xl border border-emerald-600/25 bg-emerald-500/[0.04] p-3.5"
                >
                  <div className="flex items-center justify-between">
                    <span className="flex items-center gap-1.5 text-xs font-semibold text-emerald-700 dark:text-emerald-300">
                      <CheckCircle2 className="h-3.5 w-3.5" />
                      Ready to encrypt &amp; import ({stagedDocs.length})
                    </span>
                    <button
                      type="button"
                      onClick={() => setStagedDocs([])}
                      className="text-[11px] text-[#787774] hover:text-[#37352F] dark:hover:text-white"
                    >
                      Clear all
                    </button>
                  </div>
                  <div className="space-y-1.5">
                    {stagedDocs.map((doc, idx) => (
                      <div
                        key={`${doc.title}-${idx}`}
                        className="flex items-center justify-between gap-3 rounded-xl border border-black/[0.07] bg-white px-3 py-2 text-xs dark:border-white/[0.08] dark:bg-[#252525]"
                      >
                        <div className="flex min-w-0 items-center gap-2">
                          {doc.pageType === 'database' ? (
                            <Database className="h-3.5 w-3.5 shrink-0 text-[#0F7B6C]" />
                          ) : (
                            <FileText className="h-3.5 w-3.5 shrink-0 text-[#2383E2]" />
                          )}
                          <span className="truncate font-medium text-[#37352F] dark:text-white">
                            {doc.icon} {doc.title}
                          </span>
                        </div>
                        <div className="flex shrink-0 items-center gap-2 font-mono text-[10.5px] tabular-nums text-[#787774]">
                          {doc.database
                            ? `${Object.keys(doc.database.rows).length} rows · ${doc.database.properties.length} cols`
                            : `${doc.blocks.length} blocks`}
                          {doc.tags.length > 0 && ` · #${doc.tags.join(' #')}`}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </>
          )}
        </div>

        {/* Footer */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-black/[0.08] bg-[#FBFBFA] px-5 py-3 dark:border-white/[0.08] dark:bg-[#1A1A19]">
          <span className="text-[11px] text-[#757470] dark:text-[#9B9A97]">
            Single-step Undo checkpoint · AES-256-GCM encrypted before vault sync
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="rounded-xl px-3 py-1.5 text-xs font-medium text-[#787774] whitespace-nowrap shrink-0 hover:bg-black/[0.05] dark:hover:bg-white/[0.07]"
            >
              Cancel
            </button>
            <button
              type="button"
              data-testid="confirm-import-btn"
              disabled={!canConfirm || applyingImport}
              onClick={() => void handleConfirmImport()}
              className="rounded-xl bg-[#2383E2] px-4 py-1.5 text-xs font-semibold text-white whitespace-nowrap shrink-0 transition-colors hover:bg-[#1A73CC] disabled:opacity-40"
            >
              {applyingImport ? 'Importing…' : primaryLabel}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
