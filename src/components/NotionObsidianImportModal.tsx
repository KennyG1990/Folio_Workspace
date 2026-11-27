import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Copy,
  Database,
  Download,
  ExternalLink,
  FileJson,
  FileText,
  FolderGit2,
  FolderOpen,
  Link2,
  Plus,
  RefreshCw,
  Search,
  ShieldCheck,
  Sparkles,
  Trash2,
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
  computeNotionWorkspaceKey,
  parseMultiNotionSnapshotsJson,
  planMultiNotionWorkspacesImport,
  type NotionConflictPolicy,
  type NotionWorkspaceSnapshot,
} from '../lib/notionSyncEngine';
import {
  buildPortableWorkspaceExportBundle,
  COMPETITOR_SAMPLE_EXPORTS,
  parseAndDryRunCompetitorImport,
  type CompetitorImportDryRunReport,
  type CompetitorPlatformId,
} from '../lib/saasSwitchingEngine';
import type { TodayPlannerPersistedState } from '../lib/todayAndLinearEngine';

interface NotionWorkspaceConnectionItemDto {
  workspaceId: string;
  workspaceName: string;
  workspaceIcon: string | null;
  ownerName: string | null;
  botId: string | null;
  connectedAt: string;
  authMethod: 'oauth' | 'server_token';
}

interface NotionConnectionStatusDto {
  connected: boolean;
  connectedCount?: number;
  authMethod: 'oauth' | 'server_token' | null;
  oauthConfigured: boolean;
  tokenConfigured: boolean;
  callbackUrl: string;
  workspaceName: string | null;
  workspaceIcon: string | null;
  ownerName: string | null;
  connectedAt: string | null;
  connections?: NotionWorkspaceConnectionItemDto[];
}

export type ImportModalTabId = 'notion' | 'switchers' | 'files' | 'export';

interface NotionObsidianImportModalProps {
  isOpen: boolean;
  initialTab?: ImportModalTabId;
  existingPages?: Record<string, NotionPage>;
  workspaceId?: string;
  workspaceName?: string;
  todayPlannerState?: TodayPlannerPersistedState;
  exportedBy?: string;
  onClose: () => void;
  onImportPages: (docs: ImportedPagePayload[]) => string[];
  onQueueTodayBacklogItems?: (
    items: CompetitorImportDryRunReport['todayBacklogCandidates']
  ) => void;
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

function mergeSnapshotLists(
  existing: NotionWorkspaceSnapshot[],
  incoming: NotionWorkspaceSnapshot[]
): NotionWorkspaceSnapshot[] {
  const byKey = new Map<string, NotionWorkspaceSnapshot>();
  existing.forEach((snap, idx) => {
    byKey.set(computeNotionWorkspaceKey(snap, idx), snap);
  });
  incoming.forEach((snap, idx) => {
    const key = computeNotionWorkspaceKey(snap, existing.length + idx);
    byKey.set(key, snap);
  });
  return Array.from(byKey.values());
}

export function NotionObsidianImportModal({
  isOpen,
  initialTab = 'notion',
  existingPages = {},
  workspaceId = 'default',
  workspaceName = 'Folio Workspace',
  todayPlannerState,
  exportedBy = 'Workspace Owner',
  onClose,
  onImportPages,
  onQueueTodayBacklogItems,
  onApplyMigrationPlan,
}: NotionObsidianImportModalProps) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const folderInputRef = useRef<HTMLInputElement | null>(null);
  const snapshotInputRef = useRef<HTMLInputElement | null>(null);
  const competitorFileInputRef = useRef<HTMLInputElement | null>(null);

  const [activeTab, setActiveTab] = useState<ImportModalTabId>(initialTab);

  // Competitor Switchers (Linear / Trello / Todoist) state
  const [competitorReport, setCompetitorReport] = useState<CompetitorImportDryRunReport | null>(
    null
  );
  const [competitorError, setCompetitorError] = useState<string | null>(null);
  const [competitorFileName, setCompetitorFileName] = useState('linear-issues-export.csv');
  const [competitorRawText, setCompetitorRawText] = useState('');
  const [queueOpenIntoToday, setQueueOpenIntoToday] = useState(true);
  const [exportNotice, setExportNotice] = useState<string | null>(null);

  // Notion Multi-Workspace Connection & Snapshot Fleet state
  const [notionStatus, setNotionStatus] = useState<NotionConnectionStatusDto | null>(null);
  const [loadingStatus, setLoadingStatus] = useState(false);
  const [connectingOAuth, setConnectingOAuth] = useState(false);
  const [scanningWorkspace, setScanningWorkspace] = useState(false);
  const [notionError, setNotionError] = useState<string | null>(null);
  const [setupExpanded, setSetupExpanded] = useState(false);
  const [copiedCallback, setCopiedCallback] = useState(false);
  const [selectedConnectionIds, setSelectedConnectionIds] = useState<string[] | null>(null);

  const [stagedSnapshots, setStagedSnapshots] = useState<NotionWorkspaceSnapshot[]>([]);
  const [selectedWorkspaceKeys, setSelectedWorkspaceKeys] = useState<string[] | null>(null);
  const [groupWorkspacesIntoFolders, setGroupWorkspacesIntoFolders] = useState<boolean | null>(
    null
  );
  const [workspaceSearchQuery, setWorkspaceSearchQuery] = useState('');
  const [conflictPolicy, setConflictPolicy] = useState<NotionConflictPolicy>('update_existing');
  const [selectedRootIds, setSelectedRootIds] = useState<string[] | null>(null);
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

  const portableBundle = useMemo(
    () =>
      buildPortableWorkspaceExportBundle({
        workspaceId,
        workspaceName,
        pages: existingPages,
        todayPlannerState: todayPlannerState ?? { dailyCapacityMinutes: 360, blocksByDate: {} },
        exportedBy,
      }),
    [existingPages, exportedBy, todayPlannerState, workspaceId, workspaceName]
  );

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
      // Offline or unreachable; local multi-snapshot import remains available
    } finally {
      setLoadingStatus(false);
    }
  }, []);

  useEffect(() => {
    if (!isOpen) return;
    setActiveTab(initialTab);
    setNotionError(null);
    setCompetitorError(null);
    setExportNotice(null);
    void refreshNotionStatus();
  }, [initialTab, isOpen, refreshNotionStatus]);

  const connectionsList = useMemo(
    () => notionStatus?.connections ?? [],
    [notionStatus?.connections]
  );

  const handleScanConnectedNotion = useCallback(
    async (explicitIds?: string[]) => {
      setScanningWorkspace(true);
      setNotionError(null);
      try {
        const workspaceIds =
          explicitIds ??
          (selectedConnectionIds !== null ? selectedConnectionIds : undefined);
        const res = await fetch('/api/notion/fetch-workspace', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            workspaceIds,
            maxPages: 2000,
            includeRowBodies: true,
          }),
        });
        const data = (await res.json().catch(() => ({}))) as {
          snapshot?: NotionWorkspaceSnapshot;
          snapshots?: NotionWorkspaceSnapshot[];
          failedWorkspaces?: Array<{ workspaceId: string; workspaceName: string; error: string }>;
          error?: string;
        };
        const incoming =
          Array.isArray(data.snapshots) && data.snapshots.length > 0
            ? data.snapshots
            : data.snapshot
              ? [data.snapshot]
              : [];

        if (!res.ok || incoming.length === 0) {
          setNotionError(data.error || 'Could not fetch Notion workspaces.');
          return;
        }

        if (data.failedWorkspaces && data.failedWorkspaces.length > 0) {
          const summary = data.failedWorkspaces
            .slice(0, 3)
            .map((f) => `${f.workspaceName}: ${f.error}`)
            .join(' · ');
          setNotionError(
            `Scanned ${incoming.length} workspace(s); ${data.failedWorkspaces.length} had errors (${summary}).`
          );
        }

        setSelectedRootIds(null);
        setSelectedWorkspaceKeys(null);
        setStagedSnapshots((prev) => mergeSnapshotLists(prev, incoming));
      } catch {
        setNotionError('Network error while scanning Notion workspaces.');
      } finally {
        setScanningWorkspace(false);
      }
    },
    [selectedConnectionIds]
  );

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

  const effectiveGroupIntoFolders =
    groupWorkspacesIntoFolders !== null
      ? groupWorkspacesIntoFolders
      : stagedSnapshots.length > 1;

  const hlc = useMemo(
    () => `${Date.now()}-0000-imp`,
    [isOpen, stagedSnapshots.length, conflictPolicy, effectiveGroupIntoFolders]
  );

  const notionPlan = useMemo(() => {
    if (stagedSnapshots.length === 0) return null;
    return planMultiNotionWorkspacesImport(
      existingPages,
      stagedSnapshots,
      {
        conflictPolicy,
        selectedWorkspaceKeys: selectedWorkspaceKeys ?? undefined,
        groupWorkspacesIntoFolders: effectiveGroupIntoFolders,
        selectedSourceIds:
          stagedSnapshots.length === 1 ? (selectedRootIds ?? undefined) : undefined,
      },
      hlc
    );
  }, [
    conflictPolicy,
    effectiveGroupIntoFolders,
    existingPages,
    hlc,
    selectedRootIds,
    selectedWorkspaceKeys,
    stagedSnapshots,
  ]);

  const filteredWorkspaceSummaries = useMemo(() => {
    if (!notionPlan) return [];
    const q = workspaceSearchQuery.trim().toLowerCase();
    if (!q) return notionPlan.workspaceSummaries;
    return notionPlan.workspaceSummaries.filter(
      (ws) =>
        ws.workspaceName.toLowerCase().includes(q) ||
        ws.workspaceId.toLowerCase().includes(q)
    );
  }, [notionPlan, workspaceSearchQuery]);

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
            'Configure NOTION_CLIENT_ID and NOTION_CLIENT_SECRET in server secrets first, or load Notion .json snapshots below.'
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

  const handleDisconnectNotion = async (workspaceId?: string) => {
    try {
      const query = workspaceId ? `?workspaceId=${encodeURIComponent(workspaceId)}` : '';
      await fetch(`/api/notion/connection${query}`, { method: 'DELETE' });
      if (!workspaceId) {
        setSelectedConnectionIds(null);
      } else if (selectedConnectionIds) {
        setSelectedConnectionIds(selectedConnectionIds.filter((id) => id !== workspaceId));
      }
      await refreshNotionStatus();
    } catch {
      setNotionError('Unable to disconnect Notion session right now.');
    }
  };

  const toggleConnectionSelection = (workspaceId: string) => {
    const allIds = connectionsList.map((c) => c.workspaceId);
    const currentSet = new Set(selectedConnectionIds ?? allIds);
    if (currentSet.has(workspaceId)) {
      currentSet.delete(workspaceId);
    } else {
      currentSet.add(workspaceId);
    }
    if (currentSet.size === allIds.length) {
      setSelectedConnectionIds(null);
    } else {
      setSelectedConnectionIds(Array.from(currentSet));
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
    if (!files || files.length === 0) return;
    setNotionError(null);

    const parsedBatch: NotionWorkspaceSnapshot[] = [];
    const errors: string[] = [];

    for (const file of Array.from(files)) {
      if (file.size > 50_000_000) {
        errors.push(`${file.name}: exceeds 50 MB file safety limit`);
        continue;
      }
      const rawText = await file.text();
      const fallbackName = file.name.replace(/\.json$/i, '').trim() || undefined;
      const parsed = parseMultiNotionSnapshotsJson(rawText, fallbackName);
      if (!parsed.ok) {
        errors.push(`${file.name}: ${parsed.error}`);
        continue;
      }
      parsedBatch.push(...parsed.snapshots);
    }

    if (errors.length > 0) {
      setNotionError(errors.slice(0, 3).join(' · '));
    }

    if (parsedBatch.length > 0) {
      setSelectedRootIds(null);
      setSelectedWorkspaceKeys(null);
      setStagedSnapshots((prev) => mergeSnapshotLists(prev, parsedBatch));
    }
  };

  const toggleWorkspaceSelection = (wsKey: string, allKeys: string[]) => {
    const currentSet = new Set(selectedWorkspaceKeys ?? allKeys);
    if (currentSet.has(wsKey)) {
      currentSet.delete(wsKey);
    } else {
      currentSet.add(wsKey);
    }
    if (currentSet.size === allKeys.length) {
      setSelectedWorkspaceKeys(null);
    } else {
      setSelectedWorkspaceKeys(Array.from(currentSet));
    }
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
    const files = Array.from(fileList).slice(0, 2500);
    const parsedDocs: ImportedPagePayload[] = [];
    const parsedSnapshots: NotionWorkspaceSnapshot[] = [];

    for (const file of files) {
      const lower = file.name.toLowerCase();
      if (lower.endsWith('.json')) {
        if (file.size > 50_000_000) continue;
        const rawText = await file.text();
        const fallbackName = file.name.replace(/\.json$/i, '').trim() || undefined;
        const multi = parseMultiNotionSnapshotsJson(rawText, fallbackName);
        if (multi.ok) {
          parsedSnapshots.push(...multi.snapshots);
        }
        continue;
      }
      if (
        !lower.endsWith('.md') &&
        !lower.endsWith('.markdown') &&
        !lower.endsWith('.csv') &&
        !lower.endsWith('.txt')
      ) {
        continue;
      }
      if (file.size > 5_000_000) continue;
      const text = await file.text();
      const relativeHint =
        'webkitRelativePath' in file &&
        typeof (file as File & { webkitRelativePath?: string }).webkitRelativePath === 'string' &&
        (file as File & { webkitRelativePath?: string }).webkitRelativePath
          ? (file as File & { webkitRelativePath: string }).webkitRelativePath
          : file.name;
      const cleanName = relativeHint.split('/').pop() || file.name;
      parsedDocs.push(parseImportedDocument(cleanName, text, hlc));
    }

    if (parsedSnapshots.length > 0) {
      setSelectedRootIds(null);
      setSelectedWorkspaceKeys(null);
      setStagedSnapshots((prev) => mergeSnapshotLists(prev, parsedSnapshots));
      if (parsedDocs.length === 0) {
        setActiveTab('notion');
      }
    }

    if (parsedDocs.length > 0) {
      setStagedMigrationReport(null);
      setStagedDocs((prev) => [...prev, ...parsedDocs]);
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

  const triggerBrowserFileDownload = (filename: string, mimeType: string, content: string) => {
    const blob = new Blob([content], { type: mimeType });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  };

  const handleDownloadFullPortableJson = () => {
    const slug = (workspaceName || 'folio-workspace')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '');
    const fileName = `${slug || 'folio-workspace'}-${new Date().toISOString().slice(0, 10)}.folio-portable.json`;
    triggerBrowserFileDownload(
      fileName,
      'application/json;charset=utf-8',
      JSON.stringify(portableBundle, null, 2)
    );
    setExportNotice(`Downloaded ${fileName} (${portableBundle.summary.pageCount} Markdown pages, ${portableBundle.summary.databaseCount} CSV tables).`);
  };

  const handleLoadCompetitorSample = (platform: CompetitorPlatformId) => {
    setCompetitorError(null);
    try {
      const sample = COMPETITOR_SAMPLE_EXPORTS[platform];
      const report = parseAndDryRunCompetitorImport(sample.fileName, sample.content);
      setCompetitorReport(report);
    } catch (err) {
      setCompetitorError(err instanceof Error ? err.message : 'Could not parse sample export.');
    }
  };

  const handleCompetitorFileUpload = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    setCompetitorError(null);
    const file = files[0];
    if (file.size > 25_000_000) {
      setCompetitorError(`${file.name} exceeds the 25 MB safety limit.`);
      return;
    }
    try {
      const raw = await file.text();
      const report = parseAndDryRunCompetitorImport(file.name, raw);
      setCompetitorReport(report);
    } catch (err) {
      setCompetitorError(err instanceof Error ? err.message : 'Failed to parse competitor export.');
    }
  };

  const handleParseCompetitorPaste = () => {
    setCompetitorError(null);
    try {
      const report = parseAndDryRunCompetitorImport(
        competitorFileName.trim() || 'export.csv',
        competitorRawText
      );
      setCompetitorReport(report);
      setCompetitorRawText('');
    } catch (err) {
      setCompetitorError(err instanceof Error ? err.message : 'Failed to parse pasted export.');
    }
  };

  const handleConfirmImport = async () => {
    if (activeTab === 'export') {
      handleDownloadFullPortableJson();
      return;
    }

    if (activeTab === 'switchers') {
      if (!competitorReport || competitorReport.pagesToImport.length === 0) return;
      onImportPages(competitorReport.pagesToImport);
      if (queueOpenIntoToday && competitorReport.todayBacklogCandidates.length > 0) {
        onQueueTodayBacklogItems?.(competitorReport.todayBacklogCandidates);
      }
      setCompetitorReport(null);
      onClose();
      return;
    }

    if (activeTab === 'notion') {
      if (!notionPlan || notionPlan.plannedPages.length === 0 || !onApplyMigrationPlan) return;
      setApplyingImport(true);
      try {
        await onApplyMigrationPlan(notionPlan);
        setStagedSnapshots([]);
        setSelectedWorkspaceKeys(null);
        setSelectedRootIds(null);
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
      : activeTab === 'switchers'
        ? Boolean(competitorReport && competitorReport.pagesToImport.length > 0)
        : activeTab === 'export'
          ? true
          : stagedDocs.length > 0 || Boolean(stagedMigrationReport);

  const primaryLabel =
    activeTab === 'notion'
      ? notionPlan && notionPlan.plannedPages.length > 0
        ? `Import Faithfully into Folio (${notionPlan.plannedPages.length})`
        : 'Import into Folio'
      : activeTab === 'switchers'
        ? competitorReport
          ? `Import ${competitorReport.totalTasks} Items into Folio`
          : 'Stage Export to Import'
        : activeTab === 'export'
          ? 'Download Full Portable Bundle (.json)'
          : stagedMigrationReport
            ? `Import Project Pack (${stagedMigrationReport.plannedPages.length})`
            : `Import ${stagedDocs.length > 0 ? `(${stagedDocs.length})` : ''} into Vault`;

  const activeSelectedConnectionCount =
    selectedConnectionIds === null ? connectionsList.length : selectedConnectionIds.length;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 px-4 backdrop-blur-[2px]"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-label="Workspace Importer, Switchers and Zero-Lock-In Portable Export"
        data-testid="notion-obsidian-import-modal"
        onClick={(e) => e.stopPropagation()}
        className="folio-aero-popover flex max-h-[88vh] w-full max-w-3xl flex-col overflow-hidden rounded-2xl border border-black/[0.1] bg-white shadow-2xl dark:border-white/[0.12] dark:bg-[#20201F]"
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
                  Switchers, Workspace Importer &amp; 1-Click Portable Export
                </h2>
                <p className="text-[11.5px] text-[#757470] dark:text-[#9B9A97]">
                  Migrate from Notion, Linear, Trello, Todoist, or Obsidian — or export 100% of your workspace anytime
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
            aria-label="Import and export mode"
            className="flex flex-wrap items-center gap-1 rounded-xl bg-black/[0.05] p-1 dark:bg-white/[0.07]"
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
              aria-selected={activeTab === 'switchers'}
              data-testid="import-tab-switchers"
              onClick={() => setActiveTab('switchers')}
              className={`rounded-lg px-3 py-1 text-xs font-medium whitespace-nowrap shrink-0 transition-colors ${
                activeTab === 'switchers'
                  ? 'bg-white text-[#2C2B28] shadow-2xs dark:bg-[#2E2E2C] dark:text-white'
                  : 'text-[#6B6963] hover:text-[#2C2B28] dark:text-[#A8A7A2] dark:hover:text-white'
              }`}
            >
              Linear / Trello / Todoist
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
              Markdown &amp; Folders
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'export'}
              data-testid="import-tab-export"
              onClick={() => setActiveTab('export')}
              className={`rounded-lg px-3 py-1 text-xs font-medium whitespace-nowrap shrink-0 transition-colors ${
                activeTab === 'export'
                  ? 'bg-white text-[#2C2B28] shadow-2xs dark:bg-[#2E2E2C] dark:text-white'
                  : 'text-[#6B6963] hover:text-[#2C2B28] dark:text-[#A8A7A2] dark:hover:text-white'
              }`}
            >
              1-Click Portable Export
            </button>
          </div>
        </div>

        {/* Scrollable Body */}
        <div className="flex-1 space-y-4 overflow-y-auto p-5">
          {activeTab === 'switchers' ? (
            <div className="space-y-4" data-testid="switchers-import-panel">
              <div className="rounded-2xl border border-black/[0.08] bg-[#F8F8F6] p-4 dark:border-white/[0.09] dark:bg-[#191918]">
                <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-center">
                  <div>
                    <div className="text-xs font-semibold text-[#2C2B28] dark:text-[#F1F1EF]">
                      Switch from Linear, Trello, or Todoist in under 60 seconds
                    </div>
                    <p className="mt-0.5 text-[11.5px] text-[#757470] dark:text-[#9B9A97]">
                      Upload your Linear issues CSV/JSON, Trello board JSON, or Todoist CSV. Folio groups projects into encrypted boards and queues open tasks onto Today.
                    </p>
                  </div>
                  <button
                    type="button"
                    data-testid="switchers-upload-btn"
                    onClick={() => competitorFileInputRef.current?.click()}
                    className="inline-flex items-center gap-1.5 rounded-xl bg-[#2C2B28] px-3 py-2 text-xs font-semibold text-white whitespace-nowrap shrink-0 hover:bg-[#191918] dark:bg-[#EAE9E5] dark:text-[#191918]"
                  >
                    <Upload className="h-3.5 w-3.5" />
                    <span>Upload Export (.csv / .json)</span>
                  </button>
                  <input
                    ref={competitorFileInputRef}
                    type="file"
                    accept=".csv,.json"
                    className="hidden"
                    onChange={(e) => {
                      void handleCompetitorFileUpload(e.target.files);
                      e.target.value = '';
                    }}
                  />
                </div>

                <div className="mt-3 flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    data-testid="sample-linear-btn"
                    onClick={() => handleLoadCompetitorSample('linear')}
                    className="rounded-lg border border-black/[0.1] bg-white px-2.5 py-1.5 text-[11.5px] font-medium text-[#2C2B28] hover:bg-black/[0.03] dark:border-white/[0.12] dark:bg-[#242423] dark:text-[#E6E5E1]"
                  >
                    Try Sample Linear Sprint CSV
                  </button>
                  <button
                    type="button"
                    data-testid="sample-trello-btn"
                    onClick={() => handleLoadCompetitorSample('trello')}
                    className="rounded-lg border border-black/[0.1] bg-white px-2.5 py-1.5 text-[11.5px] font-medium text-[#2C2B28] hover:bg-black/[0.03] dark:border-white/[0.12] dark:bg-[#242423] dark:text-[#E6E5E1]"
                  >
                    Try Sample Trello Board JSON
                  </button>
                  <button
                    type="button"
                    data-testid="sample-todoist-btn"
                    onClick={() => handleLoadCompetitorSample('todoist')}
                    className="rounded-lg border border-black/[0.1] bg-white px-2.5 py-1.5 text-[11.5px] font-medium text-[#2C2B28] hover:bg-black/[0.03] dark:border-white/[0.12] dark:bg-[#242423] dark:text-[#E6E5E1]"
                  >
                    Try Sample Todoist CSV
                  </button>
                </div>
              </div>

              <div className="rounded-2xl border border-black/[0.08] p-3.5 dark:border-white/[0.09]">
                <div className="mb-2 flex items-center justify-between gap-2">
                  <span className="text-xs font-medium text-[#37352F] dark:text-[#E6E5E1]">
                    Or paste Linear CSV / Trello JSON / Todoist CSV directly
                  </span>
                  <input
                    type="text"
                    value={competitorFileName}
                    onChange={(e) => setCompetitorFileName(e.target.value)}
                    aria-label="Export filename"
                    className="h-7 w-56 rounded-lg border border-black/[0.1] bg-transparent px-2 font-mono text-[11px] text-[#5C5A54] outline-none dark:border-white/[0.12] dark:text-[#A3A29E]"
                  />
                </div>
                <textarea
                  data-testid="switchers-paste-textarea"
                  value={competitorRawText}
                  onChange={(e) => setCompetitorRawText(e.target.value)}
                  rows={3}
                  placeholder="ID,Title,Status,Priority,Project..."
                  className="w-full rounded-xl border border-black/[0.09] bg-[#FAFAFA] p-2.5 font-mono text-xs text-[#37352F] outline-none focus:border-[#2383E2] dark:border-white/[0.1] dark:bg-[#1B1B1B] dark:text-[#E6E5E1]"
                />
                <div className="mt-2 flex justify-end">
                  <button
                    type="button"
                    data-testid="switchers-parse-paste-btn"
                    disabled={!competitorRawText.trim()}
                    onClick={handleParseCompetitorPaste}
                    className="rounded-xl border border-black/[0.1] px-2.5 py-1 text-xs font-medium text-[#37352F] hover:bg-black/[0.04] disabled:opacity-40 dark:border-white/[0.12] dark:text-[#E6E5E1]"
                  >
                    Run Dry-Run Preview
                  </button>
                </div>
              </div>

              {competitorError && (
                <div
                  role="alert"
                  data-testid="switchers-error-banner"
                  className="flex items-start gap-2 rounded-xl border border-red-500/30 bg-red-500/[0.07] px-3 py-2.5 text-xs text-red-700 dark:text-red-300"
                >
                  <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                  <span>{competitorError}</span>
                </div>
              )}

              {competitorReport && (
                <div
                  data-testid="switchers-dry-run-report"
                  className="space-y-3 rounded-2xl border border-[#0F7B6C]/30 bg-[#0F7B6C]/[0.05] p-4"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="flex items-center gap-1.5 text-xs font-semibold text-[#0F7B6C] dark:text-[#4DAB9A]">
                      <CheckCircle2 className="h-4 w-4" />
                      Dry-Run Verified · {competitorReport.platform.toUpperCase()} ({competitorReport.sourceFileName})
                    </span>
                    <button
                      type="button"
                      onClick={() => setCompetitorReport(null)}
                      className="text-[11px] text-[#787774] hover:text-[#37352F] dark:hover:text-white"
                    >
                      Clear
                    </button>
                  </div>

                  <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 font-mono text-[11px] tabular-nums text-[#4E4C47] dark:text-[#C2C1BC]">
                    <span>Projects: {competitorReport.projectNames.length}</span>
                    <span aria-hidden="true">·</span>
                    <span>Total items: {competitorReport.totalTasks}</span>
                    <span aria-hidden="true">·</span>
                    <span>In progress: {competitorReport.inProgressTasks}</span>
                    <span aria-hidden="true">·</span>
                    <span>Completed: {competitorReport.completedTasks}</span>
                    <span aria-hidden="true">·</span>
                    <span>High priority: {competitorReport.highPriorityTasks}</span>
                  </div>

                  <div className="space-y-1.5">
                    {competitorReport.pagesToImport.map((pg, idx) => (
                      <div
                        key={`${pg.title}-${idx}`}
                        className="flex items-center justify-between gap-3 rounded-xl border border-black/[0.07] bg-white px-3 py-2 text-xs dark:border-white/[0.08] dark:bg-[#252524]"
                      >
                        <span className="truncate font-medium text-[#2C2B28] dark:text-white">
                          {pg.icon} {pg.title}
                        </span>
                        <span className="shrink-0 font-mono text-[10.5px] tabular-nums text-[#757470]">
                          {pg.database ? `${Object.keys(pg.database.rows).length} board items` : `${pg.blocks.length} blocks`}
                        </span>
                      </div>
                    ))}
                  </div>

                  {competitorReport.todayBacklogCandidates.length > 0 && (
                    <label className="flex cursor-pointer items-center gap-2 rounded-xl border border-black/[0.07] bg-white px-3 py-2 text-xs dark:border-white/[0.08] dark:bg-[#232322]">
                      <input
                        type="checkbox"
                        data-testid="switchers-queue-today-checkbox"
                        checked={queueOpenIntoToday}
                        onChange={(e) => setQueueOpenIntoToday(e.target.checked)}
                        className="h-3.5 w-3.5 accent-[#2383E2]"
                      />
                      <span className="text-[#2C2B28] dark:text-[#E6E5E1]">
                        Schedule top {Math.min(3, competitorReport.todayBacklogCandidates.length)} open items directly onto Today&apos;s timeline
                      </span>
                    </label>
                  )}
                </div>
              )}
            </div>
          ) : activeTab === 'export' ? (
            <div className="space-y-4" data-testid="portable-export-panel">
              <div className="rounded-2xl border border-[#0F7B6C]/30 bg-[#0F7B6C]/[0.05] p-4">
                <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-center">
                  <div>
                    <div className="flex items-center gap-2 text-xs font-semibold text-[#0F7B6C] dark:text-[#4DAB9A]">
                      <ShieldCheck className="h-4 w-4" />
                      <span>Zero-Lock-In Portable Workspace Guarantee</span>
                    </div>
                    <p className="mt-1 text-[11.5px] leading-relaxed text-[#4E4C47] dark:text-[#C2C1BC]">
                      {portableBundle.zeroLockInGuarantee}
                    </p>
                  </div>
                  <button
                    type="button"
                    data-testid="download-portable-json-btn"
                    onClick={handleDownloadFullPortableJson}
                    className="inline-flex items-center gap-1.5 rounded-xl bg-[#0F7B6C] px-3.5 py-2 text-xs font-semibold text-white whitespace-nowrap shrink-0 hover:bg-[#0B6256]"
                  >
                    <Download className="h-3.5 w-3.5" />
                    <span>Download All (.json)</span>
                  </button>
                </div>

                <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-1 font-mono text-[11px] tabular-nums text-[#4E4C47] dark:text-[#C2C1BC]">
                  <span>Markdown files: {portableBundle.summary.pageCount}</span>
                  <span aria-hidden="true">·</span>
                  <span>CSV databases: {portableBundle.summary.databaseCount}</span>
                  <span aria-hidden="true">·</span>
                  <span>Scheduled days: {portableBundle.summary.scheduledDayCount}</span>
                  <span aria-hidden="true">·</span>
                  <span>{(portableBundle.summary.totalMarkdownBytes / 1024).toFixed(1)} KB total</span>
                </div>

                <div
                  data-testid="portable-export-sha256-manifest"
                  className="mt-2.5 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[#0F7B6C]/20 bg-white/70 px-2.5 py-1.5 font-mono text-[10.5px] tabular-nums text-[#2C2B28] dark:bg-black/25 dark:text-[#D9D8D3]"
                >
                  <span className="truncate">
                    SHA-256 Manifest ({portableBundle.integrityManifest.fileCount} files):{' '}
                    <span className="text-[#0F7B6C] dark:text-[#4DAB9A]">
                      {portableBundle.integrityManifest.bundleSha256}
                    </span>
                  </span>
                </div>
              </div>

              {exportNotice && (
                <div
                  role="status"
                  data-testid="portable-export-notice"
                  className="rounded-xl border border-[#0F7B6C]/30 bg-[#0F7B6C]/[0.08] px-3 py-2 text-xs text-[#0F7B6C] dark:text-[#4DAB9A]"
                >
                  {exportNotice}
                </div>
              )}

              <div className="space-y-2">
                <div className="text-xs font-semibold text-[#2C2B28] dark:text-[#F1F1EF]">
                  Individual Clean Markdown &amp; CSV Files ({portableBundle.markdownFiles.length + portableBundle.csvDatabases.length})
                </div>
                <div className="max-h-60 space-y-1.5 overflow-y-auto pr-1">
                  {portableBundle.csvDatabases.map((csv) => (
                    <div
                      key={csv.path}
                      className="flex items-center justify-between gap-3 rounded-xl border border-black/[0.07] bg-[#FBFBFA] px-3 py-2 text-xs dark:border-white/[0.08] dark:bg-[#1C1C1B]"
                    >
                      <span className="truncate font-mono text-[11.5px] text-[#2C2B28] dark:text-[#E6E5E1]">
                        {csv.path} ({csv.rowCount} rows) · sha256:{csv.checksumHex.slice(0, 12)}
                      </span>
                      <button
                        type="button"
                        onClick={() =>
                          triggerBrowserFileDownload(
                            csv.path.split('/').pop() || 'database.csv',
                            'text/csv;charset=utf-8',
                            csv.csvContent
                          )
                        }
                        className="shrink-0 text-[11px] font-medium text-[#2383E2] hover:underline dark:text-[#68B5F8]"
                      >
                        Download .csv
                      </button>
                    </div>
                  ))}
                  {portableBundle.markdownFiles.slice(0, 40).map((md) => (
                    <div
                      key={md.path}
                      className="flex items-center justify-between gap-3 rounded-xl border border-black/[0.07] bg-white px-3 py-2 text-xs dark:border-white/[0.08] dark:bg-[#242423]"
                    >
                      <span className="truncate font-mono text-[11.5px] text-[#2C2B28] dark:text-[#E6E5E1]">
                        {md.path} · sha256:{md.checksumHex.slice(0, 12)}
                      </span>
                      <button
                        type="button"
                        onClick={() =>
                          triggerBrowserFileDownload(
                            md.path.split('/').pop() || 'page.md',
                            'text/markdown;charset=utf-8',
                            md.content
                          )
                        }
                        className="shrink-0 text-[11px] font-medium text-[#2383E2] hover:underline dark:text-[#68B5F8]"
                      >
                        Download .md
                      </button>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          ) : activeTab === 'notion' ? (
            <>
              {/* 1. Live Multi-Workspace Notion Connection Card */}
              <div className="rounded-2xl border border-black/[0.08] bg-[#F8F8F6] p-4 dark:border-white/[0.09] dark:bg-[#191918]">
                <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-center">
                  <div className="min-w-0 space-y-1">
                    <div className="flex items-center gap-2">
                      <span className="text-base leading-none">
                        {notionStatus?.workspaceIcon || '📓'}
                      </span>
                      <span className="truncate text-[13.5px] font-semibold text-[#2C2B28] dark:text-[#F1F1EF]">
                        {notionStatus?.connected
                          ? notionStatus.workspaceName || 'Connected Notion Workspaces'
                          : 'Connect your Notion workspaces'}
                      </span>
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5 text-[11.5px] text-[#6E6C66] dark:text-[#9E9D98]">
                      {loadingStatus ? (
                        <span>Checking connection status…</span>
                      ) : notionStatus?.connected ? (
                        <>
                          <span className="font-medium text-[#0F7B6C] dark:text-[#4DAB9A]">
                            {connectionsList.length || 1} connected
                          </span>
                          <span aria-hidden="true">·</span>
                          <span>
                            Add as many Notion workspaces as needed and scan them together in one batch
                          </span>
                        </>
                      ) : (
                        <span>
                          Authorize your Notion workspaces to pull pages, subpages, databases, and relations into Folio.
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
                          disabled={scanningWorkspace || activeSelectedConnectionCount === 0}
                          onClick={() => void handleScanConnectedNotion()}
                          className="inline-flex h-8.5 items-center gap-1.5 rounded-xl bg-[#2383E2] px-3.5 text-xs font-semibold text-white whitespace-nowrap shrink-0 transition-colors hover:bg-[#1B6EC2] disabled:opacity-50"
                        >
                          <RefreshCw
                            className={`h-3.5 w-3.5 ${scanningWorkspace ? 'animate-spin' : ''}`}
                          />
                          <span>
                            {scanningWorkspace
                              ? 'Scanning Notion…'
                              : connectionsList.length > 1
                                ? `Scan Workspaces (${activeSelectedConnectionCount})`
                                : 'Scan Workspace'}
                          </span>
                        </button>
                        <button
                          type="button"
                          data-testid="notion-add-workspace-oauth-btn"
                          disabled={connectingOAuth}
                          onClick={() => void handleConnectNotionPopup()}
                          className="inline-flex h-8.5 items-center gap-1.5 rounded-xl border border-black/[0.1] bg-white px-3 text-xs font-medium text-[#2C2B28] whitespace-nowrap shrink-0 hover:bg-black/[0.04] dark:border-white/[0.12] dark:bg-[#242423] dark:text-[#E6E5E1]"
                        >
                          <Plus className="h-3.5 w-3.5 text-[#2383E2]" />
                          <span>
                            {connectingOAuth ? 'Waiting…' : 'Add Workspace'}
                          </span>
                        </button>
                        {connectionsList.some((c) => c.authMethod === 'oauth') && (
                          <button
                            type="button"
                            data-testid="notion-disconnect-btn"
                            onClick={() => void handleDisconnectNotion()}
                            className="inline-flex h-8.5 items-center gap-1.5 rounded-xl border border-black/[0.1] bg-white px-3 text-xs font-medium text-[#5A5852] whitespace-nowrap shrink-0 hover:bg-black/[0.04] dark:border-white/[0.12] dark:bg-[#242423] dark:text-[#C8C7C3]"
                          >
                            <Unplug className="h-3.5 w-3.5" />
                            <span>Disconnect All</span>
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

                {/* Connected Workspaces Selector List */}
                {connectionsList.length > 0 && (
                  <div
                    data-testid="notion-connected-workspaces-list"
                    className="mt-3 space-y-1.5 rounded-xl border border-black/[0.07] bg-white p-2.5 dark:border-white/[0.08] dark:bg-[#222221]"
                  >
                    <div className="flex items-center justify-between px-1 text-[11px] text-[#6E6C66] dark:text-[#9E9D98]">
                      <span className="font-medium text-[#2C2B28] dark:text-[#E6E5E1]">
                        Connected Workspaces ({activeSelectedConnectionCount} of {connectionsList.length} selected)
                      </span>
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => setSelectedConnectionIds(null)}
                          className="text-[11px] font-medium text-[#2383E2] whitespace-nowrap shrink-0 hover:underline dark:text-[#68B5F8]"
                        >
                          Select all
                        </button>
                      </div>
                    </div>
                    <div className="max-h-36 space-y-1 overflow-y-auto pr-1">
                      {connectionsList.map((conn) => {
                        const checked =
                          selectedConnectionIds === null ||
                          selectedConnectionIds.includes(conn.workspaceId);
                        return (
                          <div
                            key={conn.workspaceId}
                            className="flex items-center justify-between gap-2 rounded-lg px-2 py-1 text-xs hover:bg-black/[0.03] dark:hover:bg-white/[0.04]"
                          >
                            <label className="flex min-w-0 flex-1 cursor-pointer items-center gap-2">
                              <input
                                type="checkbox"
                                checked={checked}
                                onChange={() => toggleConnectionSelection(conn.workspaceId)}
                                className="h-3.5 w-3.5 accent-[#2383E2]"
                              />
                              <span className="truncate font-medium text-[#2C2B28] dark:text-[#F1F1EF]">
                                {conn.workspaceIcon || '📓'} {conn.workspaceName}
                              </span>
                            </label>
                            <div className="flex shrink-0 items-center gap-2 font-mono text-[10.5px] tabular-nums text-[#757470] dark:text-[#9B9A97]">
                              <span>
                                {conn.authMethod === 'oauth' ? 'OAuth' : 'Token'}
                              </span>
                              {conn.authMethod === 'oauth' && (
                                <button
                                  type="button"
                                  aria-label={`Disconnect ${conn.workspaceName}`}
                                  onClick={() => void handleDisconnectNotion(conn.workspaceId)}
                                  className="rounded p-1 text-[#787774] hover:bg-black/[0.06] hover:text-[#2C2B28] dark:hover:bg-white/[0.08] dark:hover:text-white"
                                >
                                  <Trash2 className="h-3 w-3" />
                                </button>
                              )}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}

                {/* Secondary Actions: Multi-Snapshot JSON Upload & OAuth Setup */}
                <div className="mt-3.5 flex flex-wrap items-center justify-between gap-2 border-t border-black/[0.06] pt-3 dark:border-white/[0.07]">
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      data-testid="notion-upload-snapshot-btn"
                      onClick={() => snapshotInputRef.current?.click()}
                      className="inline-flex h-8 items-center gap-1.5 rounded-xl border border-black/[0.1] bg-white px-3 text-xs font-medium text-[#37352F] whitespace-nowrap shrink-0 hover:bg-black/[0.03] dark:border-white/[0.12] dark:bg-[#252524] dark:text-[#E6E5E1] dark:hover:bg-white/[0.06]"
                    >
                      <FileJson className="h-3.5 w-3.5 text-[#2383E2]" />
                      <span>Load Notion .json Snapshots</span>
                    </button>
                    <input
                      ref={snapshotInputRef}
                      data-testid="notion-upload-snapshot-input"
                      type="file"
                      accept=".json,application/json"
                      multiple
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
                    <span>OAuth &amp; Multi-Workspace Setup</span>
                  </button>
                </div>

                {setupExpanded && (
                  <div
                    data-testid="notion-setup-panel"
                    className="mt-3 space-y-2 rounded-xl border border-black/[0.07] bg-white p-3.5 text-xs text-[#4A4843] dark:border-white/[0.08] dark:bg-[#222221] dark:text-[#C8C7C3]"
                  >
                    <div className="font-medium text-[#2C2B28] dark:text-[#F1F1EF]">
                      Notion Multi-Workspace Configuration (Server-Managed Credentials)
                    </div>
                    <ol className="list-decimal space-y-1.5 pl-4 text-[11.5px] leading-relaxed">
                      <li>
                        Open{' '}
                        <span className="font-mono text-[#2383E2] dark:text-[#68B5F8]">
                          https://www.notion.so/profile/integrations
                        </span>{' '}
                        and create a Public Integration (OAuth) or Internal Integration(s).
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
                        <code className="font-mono">NOTION_CLIENT_SECRET</code> in server secrets and click{' '}
                        <strong>Connect Notion Workspace</strong> / <strong>Add Workspace</strong> for each workspace you want to link (or set comma-separated{' '}
                        <code className="font-mono">NOTION_API_TOKENS</code> on the server to connect dozens of internal workspace tokens at once).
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

              {/* 2. Interactive Multi-Workspace Guardrail & Compatibility Preflight Report */}
              {notionPlan && stagedSnapshots.length > 0 && (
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

                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        data-testid="notion-clear-staged-btn"
                        onClick={() => {
                          setStagedSnapshots([]);
                          setSelectedWorkspaceKeys(null);
                          setSelectedRootIds(null);
                        }}
                        className="rounded-lg px-2 py-1 text-[11px] font-medium text-[#757470] whitespace-nowrap shrink-0 hover:bg-black/[0.05] hover:text-[#2C2B28] dark:text-[#A8A7A2] dark:hover:bg-white/[0.07] dark:hover:text-white"
                      >
                        Clear staged
                      </button>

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
                  </div>

                  {/* Unboxed Tabular Metrics Summary */}
                  <div
                    data-testid="notion-preflight-metrics"
                    className="flex flex-wrap items-center gap-x-2 gap-y-1 font-mono text-[11px] tabular-nums text-[#4E4C47] dark:text-[#C2C1BC]"
                  >
                    <span>
                      Workspaces: {notionPlan.selectedWorkspaceCount}/{notionPlan.workspaceCount}
                    </span>
                    <span aria-hidden="true">·</span>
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

                  {/* Workspace Folder Organization Toggle */}
                  <label className="flex cursor-pointer items-center justify-between gap-3 rounded-xl border border-black/[0.07] bg-white px-3 py-2 text-xs dark:border-white/[0.08] dark:bg-[#232322]">
                    <span className="flex items-center gap-2 font-medium text-[#2C2B28] dark:text-[#E6E5E1]">
                      <input
                        type="checkbox"
                        data-testid="toggle-group-workspaces-checkbox"
                        checked={effectiveGroupIntoFolders}
                        onChange={(e) => setGroupWorkspacesIntoFolders(e.target.checked)}
                        className="h-3.5 w-3.5 accent-[#2383E2]"
                      />
                      <span>
                        Organize each Notion workspace inside its own top-level Folio folder page
                      </span>
                    </span>
                    <span className="font-mono text-[10.5px] tabular-nums text-[#757470] dark:text-[#9B9A97]">
                      {effectiveGroupIntoFolders ? 'Folder per workspace' : 'Flat root pages'}
                    </span>
                  </label>

                  {/* Multi-Workspace Selector (>= 2 workspaces) OR Single-Workspace Root Selector */}
                  {notionPlan.workspaceCount > 1 ? (
                    <div
                      data-testid="notion-multi-workspace-selector"
                      className="space-y-2 rounded-xl border border-black/[0.07] bg-white p-3 dark:border-white/[0.08] dark:bg-[#232322]"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2 text-[11.5px]">
                        <span className="font-medium text-[#37352F] dark:text-[#E6E5E1]">
                          Staged Notion Workspaces ({notionPlan.selectedWorkspaceCount} of{' '}
                          {notionPlan.workspaceCount} included)
                        </span>
                        <div className="flex items-center gap-3">
                          <button
                            type="button"
                            onClick={() => setSelectedWorkspaceKeys(null)}
                            className="text-[11px] font-medium text-[#2383E2] whitespace-nowrap shrink-0 hover:underline dark:text-[#68B5F8]"
                          >
                            Select all ({notionPlan.workspaceCount})
                          </button>
                          <button
                            type="button"
                            onClick={() => setSelectedWorkspaceKeys([])}
                            className="text-[11px] font-medium text-[#757470] whitespace-nowrap shrink-0 hover:underline dark:text-[#9B9A97]"
                          >
                            Deselect all
                          </button>
                        </div>
                      </div>

                      {notionPlan.workspaceCount > 6 && (
                        <div className="relative">
                          <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#787774]" />
                          <input
                            type="search"
                            value={workspaceSearchQuery}
                            onChange={(e) => setWorkspaceSearchQuery(e.target.value)}
                            aria-label="Filter staged Notion workspaces"
                            placeholder={`Filter ${notionPlan.workspaceCount} Notion workspaces by name…`}
                            className="h-8 w-full rounded-lg border border-black/[0.09] bg-[#F9F9F8] pl-8 pr-2.5 text-xs text-[#2C2B28] outline-none focus:border-[#2383E2] dark:border-white/[0.1] dark:bg-[#1B1B1A] dark:text-[#E6E5E1]"
                          />
                        </div>
                      )}

                      <div className="max-h-48 space-y-1 overflow-y-auto pr-1">
                        {filteredWorkspaceSummaries.map((ws) => {
                          const allKeys = notionPlan.workspaceSummaries.map(
                            (item) => item.workspaceKey
                          );
                          return (
                            <label
                              key={ws.workspaceKey}
                              className="flex cursor-pointer items-center justify-between gap-3 rounded-lg px-2 py-1.5 text-xs hover:bg-black/[0.035] dark:hover:bg-white/[0.05]"
                            >
                              <span className="flex min-w-0 items-center gap-2">
                                <input
                                  type="checkbox"
                                  checked={ws.selected}
                                  onChange={() =>
                                    toggleWorkspaceSelection(ws.workspaceKey, allKeys)
                                  }
                                  className="h-3.5 w-3.5 accent-[#2383E2]"
                                />
                                <span className="truncate font-medium text-[#2C2B28] dark:text-[#F1F1EF]">
                                  {ws.workspaceIcon} {ws.workspaceName}
                                </span>
                              </span>
                              <span className="shrink-0 font-mono text-[10.5px] tabular-nums text-[#757470] dark:text-[#9B9A97]">
                                {ws.pageCount} pages · {ws.databaseCount} dbs · {ws.rowCount} rows
                                {ws.alreadyImported ? ' · imported' : ''}
                              </span>
                            </label>
                          );
                        })}
                        {filteredWorkspaceSummaries.length === 0 && (
                          <div className="py-3 text-center text-xs text-[#787774]">
                            No workspaces match &ldquo;{workspaceSearchQuery}&rdquo;.
                          </div>
                        )}
                      </div>
                    </div>
                  ) : (
                    notionPlan.rootItems.length > 0 && (
                      <div className="space-y-1.5 rounded-xl border border-black/[0.07] bg-white p-3 dark:border-white/[0.08] dark:bg-[#232322]">
                        <div className="flex items-center justify-between text-[11.5px]">
                          <span className="font-medium text-[#37352F] dark:text-[#E6E5E1]">
                            Workspace Scope (
                            {selectedRootIds === null
                              ? 'Entire workspace'
                              : `${selectedRootIds.length} root section(s)`}
                            )
                          </span>
                          {selectedRootIds !== null && (
                            <button
                              type="button"
                              onClick={() => setSelectedRootIds(null)}
                              className="text-[11px] font-medium text-[#2383E2] whitespace-nowrap shrink-0 hover:underline dark:text-[#68B5F8]"
                            >
                              Select entire workspace
                            </button>
                          )}
                        </div>

                        <div className="max-h-40 space-y-1 overflow-y-auto pr-1">
                          {notionPlan.rootItems.map((root) => {
                            const allIds = notionPlan.rootItems.map((r) => r.sourceId);
                            const isChecked =
                              selectedRootIds === null ||
                              selectedRootIds.includes(root.sourceId);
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
                    )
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
                          {notionPlan.guardrailNotices.slice(0, 120).map((notice) => (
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
              {/* Dropzone for .md / .csv / .json & Folder Exports */}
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
                  Drop up to 2,500 Notion <code className="font-mono">.md</code> /{' '}
                  <code className="font-mono">.csv</code> / <code className="font-mono">.json</code>{' '}
                  workspace exports or Obsidian vault folders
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
                    Choose .md / .csv / .json Files
                  </button>
                  <button
                    type="button"
                    onClick={() => folderInputRef.current?.click()}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-black/[0.12] bg-white px-3 py-1.5 text-xs font-medium text-[#37352F] whitespace-nowrap shrink-0 hover:bg-black/[0.04] dark:border-white/[0.14] dark:bg-[#252524] dark:text-[#E6E5E1]"
                  >
                    <FolderOpen className="h-3.5 w-3.5 text-[#2383E2]" />
                    Choose Export Folder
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
                      Load Sample Active Project Pack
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
                <input
                  ref={folderInputRef}
                  type="file"
                  multiple
                  {...({ webkitdirectory: '', directory: '' } as React.InputHTMLAttributes<HTMLInputElement>)}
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
                  <div className="max-h-56 space-y-1.5 overflow-y-auto pr-1">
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
            Single-step Undo checkpoint · Batched AES-256-GCM vault sync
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
