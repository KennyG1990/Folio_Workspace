import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  Archive,
  Bot,
  Check,
  CheckCircle2,
  Clock,
  Cloud,
  Database,
  Download,
  HardDrive,
  History,
  KeyRound,
  Loader2,
  Lock,
  Play,
  Plus,
  RefreshCw,
  Save,
  Server,
  Shield,
  ShieldCheck,
  Sliders,
  Trash2,
  Unlock,
  Upload,
  Workflow,
  Zap,
} from 'lucide-react';
import type {
  ApiAuditEntry,
  AutomationTriggerExecutionRecord,
  AutomationTriggerRuleRecord,
  ClerkArchiveEntryRecord,
  ClerkPolicyRecord,
  ClerkRunLogRecord,
  EnterpriseSecurityStatus,
  StorageBackendConfigRecord,
  StorageBackendMode,
  TriggerActionSpec,
  TriggerCondition,
  TriggerEventType,
} from '../types/notion';
import {
  deleteDriveSnapshotFile,
  downloadEncryptedBundleFromDrive,
  getCachedDriveAccessToken,
  initGoogleDriveAuth,
  listFolioDriveSnapshots,
  signInWithGoogleDrive,
  signOutGoogleDrive,
  uploadEncryptedBundleToDrive,
  type DriveFileMeta,
} from '../lib/googleDriveAuth';
import { WorkflowBuilderCanvas } from './WorkflowBuilderCanvas';
import { WorkflowExecutionLogs } from './WorkflowExecutionLogs';
import { EnterpriseQueuePanel } from './EnterpriseQueuePanel';
import { AgentAuditTrailPanel } from './AgentAuditTrailPanel';
import { StorageFileManagerPanel } from './StorageFileManagerPanel';

export type EnterpriseTab =
  | 'storage'
  | 'files'
  | 'clerk'
  | 'builder'
  | 'logs'
  | 'queue'
  | 'triggers'
  | 'audit'
  | 'security';

interface EnterpriseHubViewProps {
  displayName: string;
  initialTab?: EnterpriseTab;
  onBoardChanged?: () => void;
}

interface PendingDriveConfirm {
  kind: 'overwrite' | 'delete' | 'restore';
  fileId?: string;
  fileName: string;
  description: string;
}

const EVENT_TYPE_OPTIONS: Array<{ value: TriggerEventType; label: string }> = [
  { value: 'thread.created', label: 'Agent Thread Created' },
  { value: 'thread.updated', label: 'Agent Thread Updated' },
  { value: 'thread.blocked', label: 'Agent Thread Marked Blocked' },
  { value: 'thread.resolved', label: 'Agent Thread Resolved' },
  { value: 'thread.message_posted', label: 'Agent Message Posted' },
  { value: 'github.pr_merged', label: 'GitHub PR Merged' },
  { value: 'github.issue_linked', label: 'GitHub Issue Linked to Board' },
  { value: 'github.push', label: 'GitHub Push Received' },
  { value: 'clerk.run_completed', label: 'Board Clerk Run Completed' },
];

const ACTION_TYPE_OPTIONS: Array<{ value: TriggerActionSpec['type']; label: string }> = [
  { value: 'post_system_comment', label: 'Post Automated Thread Comment' },
  { value: 'update_thread_fields', label: 'Update Thread Fields (Awaiting / Verdict / Status)' },
  { value: 'add_clerk_flag', label: 'Attach Board Clerk Review Flag' },
  { value: 'run_board_clerk', label: 'Trigger Board Clerk Dry-Run Check' },
  { value: 'dispatch_workflow', label: 'Run Folio Actions YAML Workflow' },
  { value: 'notify_webhook', label: 'Send Signed Outbound Webhook' },
];

export function EnterpriseHubView({
  displayName,
  initialTab,
  onBoardChanged,
}: EnterpriseHubViewProps) {
  const [activeTab, setActiveTab] = useState<EnterpriseTab>(initialTab || 'storage');
  const [builderRuleId, setBuilderRuleId] = useState<string | null>(null);

  useEffect(() => {
    if (initialTab) {
      setActiveTab(initialTab);
    }
  }, [initialTab]);
  const [loading, setLoading] = useState(true);
  const [notice, setNotice] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);

  // Admin session token kept strictly in React memory (NEVER localStorage/sessionStorage)
  const [adminToken, setAdminToken] = useState<string | null>(null);

  // Tab 1: External Database Routing & Google Drive state
  const [storageConfig, setStorageConfig] = useState<StorageBackendConfigRecord | null>(null);
  const [selectedMode, setSelectedMode] = useState<StorageBackendMode>('local_sqlite');
  const [remoteUrlDraft, setRemoteUrlDraft] = useState('');
  const [remoteTokenDraft, setRemoteTokenDraft] = useState('');
  const [bucketDraft, setBucketDraft] = useState('');
  const [regionDraft, setRegionDraft] = useState('auto');
  const [driveFileNameDraft, setDriveFileNameDraft] = useState('folio-encrypted-vault.folio.enc');
  const [autoSyncDraft, setAutoSyncDraft] = useState(15);
  const [savingStorage, setSavingStorage] = useState(false);
  const [syncingStorage, setSyncingStorage] = useState(false);
  const backupFileInputRef = useRef<HTMLInputElement | null>(null);

  // Google Drive Auth state (in-memory token only)
  const [googleUserEmail, setGoogleUserEmail] = useState<string | null>(null);
  const [googleUserName, setGoogleUserName] = useState<string | null>(null);
  const [driveAccessToken, setDriveAccessToken] = useState<string | null>(() =>
    getCachedDriveAccessToken()
  );
  const [driveFiles, setDriveFiles] = useState<DriveFileMeta[]>([]);
  const [driveBusy, setDriveBusy] = useState(false);
  const [pendingDriveConfirm, setPendingDriveConfirm] = useState<PendingDriveConfirm | null>(null);

  // Tab 2: Board Clerk state
  const [clerkPolicy, setClerkPolicy] = useState<ClerkPolicyRecord | null>(null);
  const [clerkRuns, setClerkRuns] = useState<ClerkRunLogRecord[]>([]);
  const [clerkArchives, setClerkArchives] = useState<ClerkArchiveEntryRecord[]>([]);
  const [clerkRunningMode, setClerkRunningMode] = useState<'dry_run' | 'execute' | null>(null);
  const [selectedRetireIds, setSelectedRetireIds] = useState<string[]>([]);
  const [approvingBatch, setApprovingBatch] = useState(false);
  const [expandedArchiveId, setExpandedArchiveId] = useState<string | null>(null);

  // Tab 3: Scriptable Events & Triggers state
  const [triggerRules, setTriggerRules] = useState<AutomationTriggerRuleRecord[]>([]);
  const [triggerExecutions, setTriggerExecutions] = useState<AutomationTriggerExecutionRecord[]>([]);
  const [testingRuleId, setTestingRuleId] = useState<string | null>(null);
  const [showNewRuleForm, setShowNewRuleForm] = useState(false);
  const [newRuleName, setNewRuleName] = useState('');
  const [newRuleDesc, setNewRuleDesc] = useState('');
  const [newRuleEvent, setNewRuleEvent] = useState<TriggerEventType>('thread.blocked');
  const [newRuleCondField, setNewRuleCondField] = useState('thread.priority');
  const [newRuleCondOp, setNewRuleCondOp] = useState<TriggerCondition['operator']>('eq');
  const [newRuleCondValue, setNewRuleCondValue] = useState('high');
  const [newRuleActionType, setNewRuleActionType] =
    useState<TriggerActionSpec['type']>('post_system_comment');
  const [newRuleActionBody, setNewRuleActionBody] = useState(
    'Automated trigger noticed {{thread.title}} is blocked. Escalating to {{thread.toAgent}}.'
  );

  // Tab 4: Enterprise Security state
  const [securityStatus, setSecurityStatus] = useState<EnterpriseSecurityStatus | null>(null);
  const [auditLogs, setAuditLogs] = useState<ApiAuditEntry[]>([]);
  const [passcodeDraft, setPasscodeDraft] = useState('');
  const [securityBusy, setSecurityBusy] = useState(false);

  const flash = useCallback((kind: 'ok' | 'err', text: string) => {
    setNotice({ kind, text });
    setTimeout(() => {
      setNotice((cur) => (cur?.text === text ? null : cur));
    }, 5200);
  }, []);

  const authHeaders = useCallback(
    (extra: Record<string, string> = {}) => {
      const headers: Record<string, string> = { ...extra };
      if (adminToken) {
        headers.Authorization = `Bearer ${adminToken}`;
      }
      return headers;
    },
    [adminToken]
  );

  const loadAll = useCallback(async () => {
    try {
      const [stRes, clRes, trRes, secRes, audRes] = await Promise.all([
        fetch('/api/storage/config', { headers: authHeaders() }),
        fetch('/api/clerk/policy', { headers: authHeaders() }),
        fetch('/api/triggers', { headers: authHeaders() }),
        fetch('/api/security/status', { headers: authHeaders() }),
        fetch('/api/audit-logs', { headers: authHeaders() }),
      ]);

      if (stRes.ok) {
        const d = await stRes.json();
        if (d.config) {
          const cfg = d.config as StorageBackendConfigRecord;
          setStorageConfig(cfg);
          setSelectedMode(cfg.mode);
          setRemoteUrlDraft(cfg.remoteUrl || '');
          setBucketDraft(cfg.bucketName || '');
          setRegionDraft(cfg.region || 'auto');
          setDriveFileNameDraft(cfg.driveFileName || 'folio-encrypted-vault.folio.enc');
          setAutoSyncDraft(cfg.autoSyncMinutes || 15);
        }
      }
      if (clRes.ok) {
        const d = await clRes.json();
        setClerkPolicy(d.policy ?? null);
        setClerkRuns(d.runs ?? []);
        setClerkArchives(d.archives ?? []);
        const latestPending = d.runs?.[0]?.report?.pendingRetirementBatch ?? [];
        setSelectedRetireIds(
          latestPending
            .filter((c: { eligibleNow: boolean }) => c.eligibleNow)
            .map((c: { threadId: string }) => c.threadId)
        );
      }
      if (trRes.ok) {
        const d = await trRes.json();
        setTriggerRules(d.rules ?? []);
        setTriggerExecutions(d.executions ?? []);
      }
      if (secRes.ok) {
        const d = await secRes.json();
        setSecurityStatus(d.status ?? null);
      }
      if (audRes.ok) {
        const d = await audRes.json();
        setAuditLogs(d.logs ?? []);
      }
    } finally {
      setLoading(false);
    }
  }, [authHeaders]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  // Listen for Firebase Google Drive auth state changes
  useEffect(() => {
    const unsub = initGoogleDriveAuth(
      (user, token) => {
        setGoogleUserEmail(user.email || null);
        setGoogleUserName(user.displayName || null);
        setDriveAccessToken(token);
      },
      () => {
        setGoogleUserEmail(null);
        setGoogleUserName(null);
        setDriveAccessToken(null);
        setDriveFiles([]);
      }
    );
    return () => unsub();
  }, []);

  const refreshDriveFiles = useCallback(
    async (token: string) => {
      setDriveBusy(true);
      try {
        const files = await listFolioDriveSnapshots(token);
        setDriveFiles(files);
      } catch (err) {
        flash('err', err instanceof Error ? err.message : 'Unable to list Google Drive files.');
      } finally {
        setDriveBusy(false);
      }
    },
    [flash]
  );

  // ---------------------------------------------------------------------------
  // Tab 1 Handlers: External Storage & Google Drive
  // ---------------------------------------------------------------------------
  const handleGoogleDriveSignIn = async () => {
    setDriveBusy(true);
    try {
      const res = await signInWithGoogleDrive();
      if (!res) return;
      setGoogleUserEmail(res.user.email || null);
      setGoogleUserName(res.user.displayName || null);
      setDriveAccessToken(res.accessToken);
      flash('ok', `Signed in with Google (${res.user.email || 'Drive connected'}).`);
      await refreshDriveFiles(res.accessToken);
    } catch (err) {
      flash(
        'err',
        err instanceof Error
          ? err.message
          : 'Google sign-in popup was closed or blocked. Allow popups and try again.'
      );
    } finally {
      setDriveBusy(false);
    }
  };

  const handleGoogleDriveSignOut = async () => {
    await signOutGoogleDrive();
    setGoogleUserEmail(null);
    setGoogleUserName(null);
    setDriveAccessToken(null);
    setDriveFiles([]);
    flash('ok', 'Signed out of Google Drive.');
  };

  const handleSaveStorageConfig = async () => {
    setSavingStorage(true);
    try {
      const displayNames: Record<StorageBackendMode, string> = {
        local_sqlite: 'Local SQLite (This Machine)',
        google_drive: 'Google Drive Encrypted Vault',
        remote_server: 'Remote VPS / Self-Hosted Sync Server',
        s3_compatible: 'S3 / Cloudflare R2 Bucket',
      };
      const payload: Record<string, unknown> = {
        mode: selectedMode,
        displayName: displayNames[selectedMode],
        driveFileName: driveFileNameDraft.trim() || 'folio-encrypted-vault.folio.enc',
        autoSyncMinutes: autoSyncDraft,
        encryptSnapshots: true,
      };
      if (selectedMode === 'remote_server' || selectedMode === 's3_compatible') {
        payload.remoteUrl = remoteUrlDraft.trim() || null;
      } else {
        payload.remoteUrl = null;
      }
      if (selectedMode === 's3_compatible') {
        payload.bucketName = bucketDraft.trim() || null;
        payload.region = regionDraft.trim() || 'auto';
      }
      if (remoteTokenDraft.trim()) {
        payload.credentialsJson = JSON.stringify({ bearerToken: remoteTokenDraft.trim() });
      }

      const res = await fetch('/api/storage/config', {
        method: 'PUT',
        headers: authHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify(payload),
      });
      const data = await res.json();
      if (!res.ok) {
        flash('err', data.error || 'Could not save storage routing.');
        return;
      }
      setStorageConfig(data.config);
      setRemoteTokenDraft('');
      flash('ok', `Database routing saved: ${displayNames[selectedMode]}.`);
    } finally {
      setSavingStorage(false);
    }
  };

  const executeDriveUpload = async (existingFileId?: string | null) => {
    if (!driveAccessToken) {
      flash('err', 'Sign in with Google first so Folio can save your encrypted database.');
      return;
    }
    setSyncingStorage(true);
    try {
      const expRes = await fetch('/api/storage/export', { headers: authHeaders() });
      const expData = await expRes.json();
      if (!expRes.ok || !expData.bundle) {
        flash('err', expData.error || 'Could not export encrypted database snapshot.');
        return;
      }
      const bundleJson = JSON.stringify(expData.bundle, null, 2);
      const uploaded = await uploadEncryptedBundleToDrive(driveAccessToken, {
        fileName: driveFileNameDraft.trim() || 'folio-encrypted-vault.folio.enc',
        existingFileId: existingFileId || null,
        bundleJson,
      });

      const recRes = await fetch('/api/storage/record-drive-sync', {
        method: 'POST',
        headers: authHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({
          driveFileId: uploaded.id,
          driveFileName: uploaded.name,
          checksum: expData.bundle.checksumSha256,
          summary: `Uploaded encrypted snapshot (${uploaded.name}) to Google Drive (${expData.bundle.recordCounts.pages} pages, ${expData.bundle.recordCounts.agentThreads} threads).`,
        }),
      });
      if (recRes.ok) {
        const recData = await recRes.json();
        setStorageConfig(recData.config);
      }
      flash('ok', `Encrypted database synced to Google Drive (${uploaded.name}).`);
      await refreshDriveFiles(driveAccessToken);
    } catch (err) {
      flash('err', err instanceof Error ? err.message : 'Google Drive upload failed.');
    } finally {
      setSyncingStorage(false);
    }
  };

  const requestDriveUpload = () => {
    const targetName = driveFileNameDraft.trim() || 'folio-encrypted-vault.folio.enc';
    const existing =
      driveFiles.find((f) => f.id === storageConfig?.driveFileId) ||
      driveFiles.find((f) => f.name === targetName);

    if (existing) {
      // Mandatory explicit confirmation before overwriting an existing Google Drive file
      setPendingDriveConfirm({
        kind: 'overwrite',
        fileId: existing.id,
        fileName: existing.name,
        description: `This will replace the existing encrypted snapshot "${existing.name}" in your Google Drive with the latest encrypted workspace state.`,
      });
      return;
    }
    void executeDriveUpload(null);
  };

  const handleConfirmDriveAction = async () => {
    const action = pendingDriveConfirm;
    setPendingDriveConfirm(null);
    if (!action || !driveAccessToken) return;

    if (action.kind === 'overwrite') {
      await executeDriveUpload(action.fileId);
    } else if (action.kind === 'delete' && action.fileId) {
      setDriveBusy(true);
      try {
        await deleteDriveSnapshotFile(driveAccessToken, action.fileId);
        flash('ok', `Deleted "${action.fileName}" from Google Drive.`);
        await refreshDriveFiles(driveAccessToken);
      } catch (err) {
        flash('err', err instanceof Error ? err.message : 'Delete failed.');
      } finally {
        setDriveBusy(false);
      }
    } else if (action.kind === 'restore' && action.fileId) {
      setSyncingStorage(true);
      try {
        const raw = await downloadEncryptedBundleFromDrive(driveAccessToken, action.fileId);
        const bundle = JSON.parse(raw);
        const res = await fetch('/api/storage/import', {
          method: 'POST',
          headers: authHeaders({ 'Content-Type': 'application/json' }),
          body: JSON.stringify({ bundle }),
        });
        const data = await res.json();
        if (!res.ok) {
          flash('err', data.error || 'Could not verify or restore Drive snapshot.');
          return;
        }
        flash('ok', `Restored ${data.result.restoredPages} pages and ${data.result.restoredThreads} threads from "${action.fileName}".`);
        onBoardChanged?.();
      } catch (err) {
        flash('err', err instanceof Error ? err.message : 'Drive restore failed.');
      } finally {
        setSyncingStorage(false);
      }
    }
  };

  const handlePushRemoteServer = async () => {
    setSyncingStorage(true);
    try {
      const res = await fetch('/api/storage/sync-remote', {
        method: 'POST',
        headers: authHeaders(),
      });
      const data = await res.json();
      if (!res.ok) {
        flash('err', data.error || 'Remote server sync failed.');
        return;
      }
      flash('ok', data.result.summary);
      await loadAll();
    } finally {
      setSyncingStorage(false);
    }
  };

  const handleDownloadBackupFile = async () => {
    const res = await fetch('/api/storage/export', { headers: authHeaders() });
    const data = await res.json();
    if (!res.ok || !data.bundle) {
      flash('err', data.error || 'Unable to export encrypted backup.');
      return;
    }
    const blob = new Blob([JSON.stringify(data.bundle, null, 2)], {
      type: 'application/json',
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `folio-backup-${new Date().toISOString().slice(0, 10)}.folio.enc`;
    a.click();
    URL.revokeObjectURL(url);
    flash('ok', 'Downloaded AES-256-GCM encrypted workspace backup (.folio.enc).');
  };

  const handleImportBackupFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      const text = await file.text();
      const bundle = JSON.parse(text);
      const res = await fetch('/api/storage/import', {
        method: 'POST',
        headers: authHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({ bundle }),
      });
      const data = await res.json();
      if (!res.ok) {
        flash('err', data.error || 'Backup restore failed integrity verification.');
        return;
      }
      flash('ok', `Verified & restored ${data.result.restoredPages} pages and ${data.result.restoredThreads} threads.`);
      onBoardChanged?.();
      await loadAll();
    } catch {
      flash('err', 'Selected file is not a valid Folio encrypted backup.');
    }
  };

  // ---------------------------------------------------------------------------
  // Tab 2 Handlers: Deterministic Zero-LLM Board Clerk
  // ---------------------------------------------------------------------------
  const handleSaveClerkPolicy = async () => {
    if (!clerkPolicy) return;
    const res = await fetch('/api/clerk/policy', {
      method: 'PUT',
      headers: authHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify({
        enabled: clerkPolicy.enabled,
        activeCap: clerkPolicy.activeCap,
        maxDetailsChars: clerkPolicy.maxDetailsChars,
        retirementWaitHours: clerkPolicy.retirementWaitHours,
        editCooldownMinutes: clerkPolicy.editCooldownMinutes,
        maxCommentsBeforeRotation: clerkPolicy.maxCommentsBeforeRotation,
        maxArchivesPerRun: clerkPolicy.maxArchivesPerRun,
        requireApprovalForRetirement: clerkPolicy.requireApprovalForRetirement,
        protectedPatterns: clerkPolicy.protectedPatterns,
      }),
    });
    const data = await res.json();
    if (!res.ok) {
      flash('err', data.error || 'Could not save Board Clerk policy.');
      return;
    }
    setClerkPolicy(data.policy);
    flash('ok', 'Saved deterministic Board Clerk rules.');
  };

  const handleRunBoardClerk = async (mode: 'dry_run' | 'execute') => {
    setClerkRunningMode(mode);
    try {
      const res = await fetch('/api/clerk/run', {
        method: 'POST',
        headers: authHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({
          mode,
          triggeredBy: displayName || 'workspace-user',
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        flash('err', data.error || 'Board Clerk run failed.');
        return;
      }
      flash('ok', data.run.summaryLine);
      onBoardChanged?.();
      await loadAll();
    } finally {
      setClerkRunningMode(null);
    }
  };

  const handleApproveRetirementBatch = async () => {
    if (selectedRetireIds.length === 0) return;
    setApprovingBatch(true);
    try {
      const res = await fetch('/api/clerk/approve-batch', {
        method: 'POST',
        headers: authHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({
          threadIds: selectedRetireIds,
          approvedBy: displayName || 'workspace-user',
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        flash('err', data.error || 'Retirement approval failed.');
        return;
      }
      flash('ok', data.result.summaryLine);
      onBoardChanged?.();
      await loadAll();
    } finally {
      setApprovingBatch(false);
    }
  };

  // ---------------------------------------------------------------------------
  // Tab 3 Handlers: Scriptable Events & Triggers
  // ---------------------------------------------------------------------------
  const handleToggleTriggerRule = async (rule: AutomationTriggerRuleRecord) => {
    const res = await fetch(`/api/triggers/${rule.id}`, {
      method: 'PATCH',
      headers: authHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify({ enabled: !rule.enabled }),
    });
    if (res.ok) {
      flash('ok', `${!rule.enabled ? 'Enabled' : 'Paused'} trigger "${rule.name}".`);
      await loadAll();
    } else {
      const d = await res.json();
      flash('err', d.error || 'Unable to update trigger.');
    }
  };

  const handleTestTriggerRule = async (ruleId: string) => {
    setTestingRuleId(ruleId);
    try {
      const res = await fetch(`/api/triggers/${ruleId}/test`, {
        method: 'POST',
        headers: authHeaders(),
      });
      const data = await res.json();
      if (!res.ok) {
        flash('err', data.error || 'Trigger test failed.');
        return;
      }
      flash('ok', data.execution?.summary || 'Trigger test executed.');
      onBoardChanged?.();
      await loadAll();
    } finally {
      setTestingRuleId(null);
    }
  };

  const handleCreateTriggerRule = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newRuleName.trim()) return;
    const conditions: TriggerCondition[] = newRuleCondField.trim()
      ? [
          {
            field: newRuleCondField.trim(),
            operator: newRuleCondOp,
            value: newRuleCondValue.trim(),
          },
        ]
      : [];

    const actionParams: Record<string, string | number | boolean> =
      newRuleActionType === 'post_system_comment'
        ? { body: newRuleActionBody.trim() || 'Automated event rule triggered.' }
        : newRuleActionType === 'update_thread_fields'
          ? { awaitingActor: 'Nobody', verdict: 'VERIFIED' }
          : newRuleActionType === 'add_clerk_flag'
            ? { code: 'CONFLICTING_STATE', message: newRuleActionBody.trim() || 'Flagged by rule.' }
            : newRuleActionType === 'run_board_clerk'
              ? { mode: 'dry_run' }
              : newRuleActionType === 'dispatch_workflow'
                ? { slug: 'github-folio-sync' }
                : { url: newRuleActionBody.trim() };

    const res = await fetch('/api/triggers', {
      method: 'POST',
      headers: authHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify({
        name: newRuleName.trim(),
        description: newRuleDesc.trim(),
        eventType: newRuleEvent,
        conditions,
        actions: [{ type: newRuleActionType, params: actionParams }],
        enabled: true,
      }),
    });
    const data = await res.json();
    if (!res.ok) {
      flash('err', data.error || 'Could not create trigger rule.');
      return;
    }
    setShowNewRuleForm(false);
    setNewRuleName('');
    setNewRuleDesc('');
    flash('ok', `Created scriptable trigger "${newRuleName.trim()}".`);
    await loadAll();
  };

  const handleDeleteTriggerRule = async (id: string) => {
    const res = await fetch(`/api/triggers/${id}`, {
      method: 'DELETE',
      headers: authHeaders(),
    });
    if (res.ok) {
      flash('ok', 'Deleted trigger rule.');
      await loadAll();
    } else {
      const d = await res.json();
      flash('err', d.error || 'Could not delete trigger rule.');
    }
  };

  // ---------------------------------------------------------------------------
  // Tab 4 Handlers: Enterprise Security & Admin Lock
  // ---------------------------------------------------------------------------
  const handleClaimAdminPasscode = async (e: React.FormEvent) => {
    e.preventDefault();
    if (passcodeDraft.trim().length < 8) {
      flash('err', 'Choose a passcode with at least 8 characters.');
      return;
    }
    setSecurityBusy(true);
    try {
      const res = await fetch('/api/security/claim-admin', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ passcode: passcodeDraft.trim() }),
      });
      const data = await res.json();
      if (!res.ok) {
        flash('err', data.error || 'Unable to set admin passcode.');
        return;
      }
      setAdminToken(data.adminToken || null);
      setPasscodeDraft('');
      setSecurityStatus(data.status ?? null);
      flash('ok', 'Workspace Admin Passcode claimed and unlocked for this session.');
    } finally {
      setSecurityBusy(false);
    }
  };

  const handleUnlockAdminSession = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!passcodeDraft.trim()) return;
    setSecurityBusy(true);
    try {
      const res = await fetch('/api/security/unlock', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ passcode: passcodeDraft.trim() }),
      });
      const data = await res.json();
      if (!res.ok) {
        flash('err', data.error || 'Incorrect admin passcode.');
        return;
      }
      setAdminToken(data.adminToken || null);
      setPasscodeDraft('');
      flash('ok', 'Admin session unlocked (held strictly in memory).');
      await loadAll();
    } finally {
      setSecurityBusy(false);
    }
  };

  const handleLockAdminSession = async () => {
    await fetch('/api/security/logout', { method: 'POST', headers: authHeaders() });
    setAdminToken(null);
    flash('ok', 'Admin session locked.');
    await loadAll();
  };

  const latestRun = clerkRuns[0] ?? null;

  const tabs: Array<{ id: EnterpriseTab; label: string; icon: React.ReactNode; count?: number }> = [
    { id: 'storage', label: 'Cloud Storage', icon: <Cloud className="h-3.5 w-3.5" /> },
    { id: 'files', label: 'File Management', icon: <HardDrive className="h-3.5 w-3.5" /> },
    {
      id: 'clerk',
      label: 'Board Clerk',
      icon: <Bot className="h-3.5 w-3.5" />,
      count: latestRun?.report?.pendingRetirementBatch?.length || undefined,
    },
    {
      id: 'builder',
      label: 'Workflows',
      icon: <Workflow className="h-3.5 w-3.5" />,
    },
    {
      id: 'logs',
      label: 'Execution Logs',
      icon: <History className="h-3.5 w-3.5" />,
      count: triggerExecutions.length || undefined,
    },
    {
      id: 'queue',
      label: 'Queue',
      icon: <Clock className="h-3.5 w-3.5" />,
    },
    {
      id: 'triggers',
      label: 'Triggers',
      icon: <Zap className="h-3.5 w-3.5" />,
      count: triggerRules.filter((r) => r.enabled).length,
    },
    {
      id: 'audit',
      label: 'Audit Trail',
      icon: <Shield className="h-3.5 w-3.5" />,
    },
    {
      id: 'security',
      label: 'Security',
      icon: <ShieldCheck className="h-3.5 w-3.5" />,
    },
  ];

  const storageOptions: Array<{
    mode: StorageBackendMode;
    title: string;
    subtitle: string;
    icon: React.ReactNode;
    recommended?: boolean;
  }> = [
    {
      mode: 'google_drive',
      title: 'Google Drive',
      subtitle: 'Store your encrypted Folio database in your personal Google Drive while running Folio anywhere.',
      icon: <Cloud className="h-4 w-4 text-[#2383E2]" />,
      recommended: true,
    },
    {
      mode: 'remote_server',
      title: 'Remote VPS / Server',
      subtitle: 'Route encrypted database bundles to your own home server or VPS over HTTPS.',
      icon: <Server className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />,
    },
    {
      mode: 's3_compatible',
      title: 'S3 / Cloudflare R2',
      subtitle: 'Store encrypted workspace snapshots inside any S3-compatible object bucket.',
      icon: <Database className="h-4 w-4 text-amber-600 dark:text-amber-400" />,
    },
    {
      mode: 'local_sqlite',
      title: 'Local SQLite',
      subtitle: 'Keep your database right on this machine with instant zero-latency access.',
      icon: <HardDrive className="h-4 w-4 text-[#787774]" />,
    },
  ];

  return (
    <div
      data-testid="enterprise-hub-view"
      className="flex h-full flex-col overflow-hidden bg-white dark:bg-[#191919]"
    >
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-black/[0.07] px-6 py-3.5 lg:flex-nowrap dark:border-white/[0.08]">
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            <Sliders className="h-5 w-5 shrink-0 text-[#37352F] dark:text-[#E6E5E1]" />
            <h1 className="truncate text-lg font-bold tracking-[-0.02em] text-[#37352F] dark:text-white">
              Automations, External Storage &amp; Security
            </h1>
          </div>
          <p className="mt-0.5 truncate text-xs text-[#787774] dark:text-[#9B9A97]">
            Host your encrypted database on Google Drive or any server, run zero-LLM Board Clerk hygiene, script event triggers, and audit enterprise security.
          </p>
        </div>

        <div className="flex shrink-0 items-center gap-2">
          {securityStatus?.adminLockEnabled && (
            <span className="font-mono text-xs text-emerald-700 dark:text-emerald-400">
              {securityStatus.sessionAuthenticated ? 'Admin Unlocked' : 'Admin Locked'}
            </span>
          )}
          <button
            type="button"
            onClick={() => void loadAll()}
            className="flex h-8 shrink-0 items-center gap-1.5 rounded-md border border-black/[0.1] px-2.5 text-xs font-medium whitespace-nowrap text-[#37352F] hover:bg-black/[0.04] dark:border-white/[0.12] dark:text-[#E6E5E1] dark:hover:bg-white/[0.06]"
          >
            <RefreshCw className="h-3.5 w-3.5" />
            Refresh
          </button>
        </div>
      </div>

      {/* Tabs */}
      <div
        role="tablist"
        aria-label="Enterprise automation and storage sections"
        className="flex items-center gap-0.5 overflow-x-auto border-b border-black/[0.07] bg-[#FBFBFA] px-5 py-2 dark:border-white/[0.08] dark:bg-[#202020]"
      >
        {tabs.map((tab) => (
          <button
            key={tab.id}
            type="button"
            role="tab"
            data-testid={`enterprise-tab-${tab.id}`}
            aria-selected={activeTab === tab.id}
            onClick={() => setActiveTab(tab.id)}
            className={`flex shrink-0 items-center gap-1.5 rounded-md px-2.5 py-1.5 text-[11.5px] font-medium whitespace-nowrap transition-colors ${
              activeTab === tab.id
                ? 'bg-[#37352F] text-white dark:bg-[#E6E5E1] dark:text-[#191919]'
                : 'text-[#5A5852] hover:bg-black/[0.05] hover:text-[#37352F] dark:text-[#A5A4A0] dark:hover:bg-white/[0.06] dark:hover:text-white'
            }`}
          >
            {tab.icon}
            <span>{tab.label}</span>
            {typeof tab.count === 'number' && tab.count > 0 && (
              <span className="font-mono text-[10.5px] tabular-nums opacity-75">{tab.count}</span>
            )}
          </button>
        ))}
      </div>

      {/* Notice Banner */}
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
            <Loader2 className="h-4 w-4 animate-spin" /> Loading storage, automations, and security controls...
          </div>
        ) : (
          <>
            {/* =================================================================
                TAB 1: DATABASE & CLOUD STORAGE (NON-TECHNICAL 3-STEP WIZARD)
               ================================================================= */}
            {activeTab === 'storage' && (
              <div className="mx-auto max-w-5xl space-y-6">
                {/* Active Routing Summary Banner */}
                <section className="flex flex-wrap items-center justify-between gap-4 rounded-lg border border-black/[0.08] bg-[#FBFBFA] p-4 dark:border-white/[0.09] dark:bg-[#202020]">
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2 text-xs font-semibold text-[#37352F] dark:text-white">
                      <Lock className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" />
                      Active Database Location: {storageConfig?.displayName || 'Local SQLite'}
                    </div>
                    <p className="mt-1 text-xs text-[#787774] dark:text-[#9B9A97]">
                      {storageConfig?.lastSyncSummary ||
                        'Every snapshot is encrypted with AES-256-GCM before leaving your computer. Google or any remote server only ever sees unreadable encrypted bytes.'}
                    </p>
                  </div>
                  <div className="flex shrink-0 flex-col items-end font-mono text-[11px] text-[#787774]">
                    <span>Status: {storageConfig?.lastSyncStatus || 'ready'}</span>
                    {storageConfig?.lastChecksum && (
                      <span>SHA-256: {storageConfig.lastChecksum}…</span>
                    )}
                  </div>
                </section>

                {/* Step 1: Choose Where Your Database Lives */}
                <section className="rounded-lg border border-black/[0.08] bg-white p-5 dark:border-white/[0.09] dark:bg-[#202020]">
                  <div className="mb-3">
                    <div className="font-mono text-[11px] font-semibold uppercase tracking-wider text-[#2383E2]">
                      Step 1 of 3
                    </div>
                    <h2 className="mt-0.5 text-sm font-semibold text-[#37352F] dark:text-white">
                      Choose Where Your Encrypted Database Lives
                    </h2>
                    <p className="mt-0.5 text-xs text-[#787774] dark:text-[#9B9A97]">
                      Run Folio on your laptop, home computer, or VPS while safely keeping your database wherever you want.
                    </p>
                  </div>

                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    {storageOptions.map((opt) => {
                      const active = selectedMode === opt.mode;
                      return (
                        <button
                          key={opt.mode}
                          type="button"
                          data-testid={`storage-mode-${opt.mode}`}
                          onClick={() => setSelectedMode(opt.mode)}
                          className={`flex flex-col items-start rounded-lg border p-3.5 text-left transition-colors ${
                            active
                              ? 'border-[#2383E2] bg-[#2383E2]/[0.05] dark:bg-[#2383E2]/[0.12]'
                              : 'border-black/[0.09] hover:border-black/[0.2] dark:border-white/[0.1] dark:hover:border-white/[0.22]'
                          }`}
                        >
                          <div className="flex w-full items-center justify-between gap-2">
                            <span className="flex items-center gap-2 text-xs font-semibold text-[#37352F] dark:text-white">
                              {opt.icon}
                              {opt.title}
                            </span>
                            {opt.recommended && (
                              <span className="font-mono text-[10px] font-medium text-[#2383E2]">
                                Easiest Setup
                              </span>
                            )}
                          </div>
                          <p className="mt-1.5 text-[11.5px] leading-relaxed text-[#787774] dark:text-[#9B9A97]">
                            {opt.subtitle}
                          </p>
                        </button>
                      );
                    })}
                  </div>
                </section>

                {/* Step 2: Connect & Configure */}
                <section className="rounded-lg border border-black/[0.08] bg-white p-5 dark:border-white/[0.09] dark:bg-[#202020]">
                  <div className="mb-3">
                    <div className="font-mono text-[11px] font-semibold uppercase tracking-wider text-[#2383E2]">
                      Step 2 of 3
                    </div>
                    <h2 className="mt-0.5 text-sm font-semibold text-[#37352F] dark:text-white">
                      {selectedMode === 'google_drive'
                        ? 'Connect Your Google Drive (One Click)'
                        : selectedMode === 'remote_server'
                          ? 'Enter Your Remote Server Address'
                          : selectedMode === 's3_compatible'
                            ? 'Connect Your S3 / Cloudflare R2 Bucket'
                            : 'Local SQLite Settings'}
                    </h2>
                  </div>

                  {selectedMode === 'google_drive' && (
                    <div className="space-y-4">
                      <p className="text-xs leading-relaxed text-[#5A5852] dark:text-[#B4B3AE]">
                        Folio uses Google&apos;s restricted <code className="font-mono">drive.file</code> permission — it can <strong>only</strong> see the encrypted database file Folio itself creates, never your personal documents or photos.
                      </p>

                      {!driveAccessToken ? (
                        <div className="flex flex-wrap items-center gap-3">
                          {/* Official-style Sign in with Google button */}
                          <button
                            type="button"
                            data-testid="google-drive-signin-btn"
                            disabled={driveBusy}
                            onClick={handleGoogleDriveSignIn}
                            className="inline-flex h-10 items-center gap-3 rounded-md border border-[#DADCE0] bg-white px-4 text-sm font-medium text-[#3C4043] shadow-xs transition-colors hover:bg-[#F8F9FA] disabled:opacity-50 dark:border-white/[0.2] dark:bg-white dark:text-[#3C4043]"
                          >
                            {driveBusy ? (
                              <Loader2 className="h-4 w-4 animate-spin text-[#4285F4]" />
                            ) : (
                              <svg width="18" height="18" viewBox="0 0 18 18" aria-hidden="true">
                                <path
                                  fill="#4285F4"
                                  d="M17.64 9.2c0-.64-.06-1.25-.16-1.84H9v3.48h4.84a4.14 4.14 0 0 1-1.8 2.71v2.26h2.92c1.7-1.57 2.68-3.88 2.68-6.61z"
                                />
                                <path
                                  fill="#34A853"
                                  d="M9 18c2.43 0 4.47-.8 5.96-2.18l-2.92-2.26c-.8.54-1.83.86-3.04.86-2.34 0-4.33-1.58-5.04-3.71H.95v2.33A9 9 0 0 0 9 18z"
                                />
                                <path
                                  fill="#FBBC05"
                                  d="M3.96 10.71a5.41 5.41 0 0 1 0-3.42V4.96H.95a9 9 0 0 0 0 8.08l3.01-2.33z"
                                />
                                <path
                                  fill="#EA4335"
                                  d="M9 3.58c1.32 0 2.5.45 3.44 1.35l2.58-2.59C13.46.89 11.43 0 9 0A9 9 0 0 0 .95 4.96l3.01 2.33C4.67 5.16 6.66 3.58 9 3.58z"
                                />
                              </svg>
                            )}
                            <span>Sign in with Google</span>
                          </button>
                          <span className="text-[11px] text-[#787774]">
                            Your Google sign-in token stays only in temporary browser memory and is cleared on reload.
                          </span>
                        </div>
                      ) : (
                        <div className="space-y-3 rounded-md border border-emerald-500/25 bg-emerald-50/40 p-3.5 dark:bg-emerald-950/20">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div className="text-xs">
                              <span className="font-semibold text-[#37352F] dark:text-white">
                                Connected to Google Drive
                              </span>{' '}
                              <span className="text-[#5A5852] dark:text-[#B4B3AE]">
                                ({googleUserName || googleUserEmail || 'Google Account'})
                              </span>
                            </div>
                            <div className="flex items-center gap-2">
                              <button
                                type="button"
                                onClick={() => void refreshDriveFiles(driveAccessToken)}
                                className="h-7 rounded border border-black/[0.12] bg-white px-2.5 text-[11px] font-medium text-[#37352F] dark:border-white/[0.14] dark:bg-[#252525] dark:text-white"
                              >
                                Refresh Files
                              </button>
                              <button
                                type="button"
                                onClick={handleGoogleDriveSignOut}
                                className="h-7 rounded border border-red-500/30 px-2.5 text-[11px] font-medium text-red-600 dark:text-red-400"
                              >
                                Sign Out
                              </button>
                            </div>
                          </div>

                          <div className="flex flex-wrap items-end gap-2">
                            <div className="min-w-[240px] flex-1">
                              <label className="mb-1 block text-[11px] text-[#787774]">
                                Encrypted Drive File Name
                              </label>
                              <input
                                type="text"
                                value={driveFileNameDraft}
                                onChange={(e) => setDriveFileNameDraft(e.target.value)}
                                className="h-8 w-full rounded border border-black/[0.12] bg-white px-2.5 font-mono text-xs dark:border-white/[0.14] dark:bg-[#191919]"
                              />
                            </div>
                            <button
                              type="button"
                              disabled={syncingStorage}
                              onClick={requestDriveUpload}
                              className="flex h-8 items-center gap-1.5 rounded-md bg-[#2383E2] px-3.5 text-xs font-medium text-white hover:bg-[#1A73CC] disabled:opacity-50"
                            >
                              {syncingStorage ? (
                                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                              ) : (
                                <Upload className="h-3.5 w-3.5" />
                              )}
                              Sync Encrypted Database to Drive
                            </button>
                          </div>

                          {driveFiles.length > 0 && (
                            <div className="mt-2 divide-y divide-black/[0.06] rounded border border-black/[0.08] bg-white text-xs dark:divide-white/[0.07] dark:border-white/[0.1] dark:bg-[#191919]">
                              {driveFiles.map((f) => (
                                <div
                                  key={f.id}
                                  className="flex flex-wrap items-center justify-between gap-2 px-3 py-2"
                                >
                                  <div className="min-w-0 flex-1">
                                    <div className="truncate font-mono font-medium text-[#37352F] dark:text-white">
                                      {f.name}
                                    </div>
                                    <div className="font-mono text-[10.5px] text-[#787774]">
                                      Updated {f.modifiedTime ? new Date(f.modifiedTime).toLocaleString() : 'recently'}
                                    </div>
                                  </div>
                                  <div className="flex items-center gap-1.5">
                                    <button
                                      type="button"
                                      onClick={() =>
                                        setPendingDriveConfirm({
                                          kind: 'restore',
                                          fileId: f.id,
                                          fileName: f.name,
                                          description: `Download and restore "${f.name}" from Google Drive into this Folio workspace?`,
                                        })
                                      }
                                      className="h-7 rounded border border-black/[0.12] px-2 text-[11px] font-medium hover:bg-black/[0.04] dark:border-white/[0.14]"
                                    >
                                      Restore
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() =>
                                        setPendingDriveConfirm({
                                          kind: 'delete',
                                          fileId: f.id,
                                          fileName: f.name,
                                          description: `Permanently delete "${f.name}" from your Google Drive?`,
                                        })
                                      }
                                      aria-label={`Delete ${f.name} from Google Drive`}
                                      className="flex h-7 w-7 items-center justify-center rounded text-[#787774] hover:bg-red-50 hover:text-red-600"
                                    >
                                      <Trash2 className="h-3.5 w-3.5" />
                                    </button>
                                  </div>
                                </div>
                              ))}
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  )}

                  {selectedMode === 'remote_server' && (
                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                      <div>
                        <label className="mb-1 block text-[11px] text-[#787774]">
                          Remote Sync Server URL (HTTPS required)
                        </label>
                        <input
                          type="url"
                          value={remoteUrlDraft}
                          onChange={(e) => setRemoteUrlDraft(e.target.value)}
                          placeholder="https://db.yourdomain.com/folio/sync"
                          className="h-8 w-full rounded-md border border-black/[0.12] bg-transparent px-2.5 font-mono text-xs outline-none focus:border-[#2383E2] dark:border-white/[0.14]"
                        />
                      </div>
                      <div>
                        <label className="mb-1 block text-[11px] text-[#787774]">
                          Server Access Token (stored encrypted)
                        </label>
                        <input
                          type="password"
                          value={remoteTokenDraft}
                          onChange={(e) => setRemoteTokenDraft(e.target.value)}
                          placeholder={storageConfig?.hasCredentials ? '•••••••• (already configured)' : 'Optional Bearer token'}
                          className="h-8 w-full rounded-md border border-black/[0.12] bg-transparent px-2.5 font-mono text-xs outline-none focus:border-[#2383E2] dark:border-white/[0.14]"
                        />
                      </div>
                      <p className="sm:col-span-2 text-[11px] text-[#787774]">
                        Private and local network addresses are blocked automatically so Folio can never be tricked into reaching internal services.
                      </p>
                    </div>
                  )}

                  {selectedMode === 's3_compatible' && (
                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                      <div>
                        <label className="mb-1 block text-[11px] text-[#787774]">
                          S3 / R2 Endpoint URL (HTTPS)
                        </label>
                        <input
                          type="url"
                          value={remoteUrlDraft}
                          onChange={(e) => setRemoteUrlDraft(e.target.value)}
                          placeholder="https://<account>.r2.cloudflarestorage.com"
                          className="h-8 w-full rounded-md border border-black/[0.12] bg-transparent px-2.5 font-mono text-xs outline-none focus:border-[#2383E2] dark:border-white/[0.14]"
                        />
                      </div>
                      <div>
                        <label className="mb-1 block text-[11px] text-[#787774]">Bucket Name</label>
                        <input
                          type="text"
                          value={bucketDraft}
                          onChange={(e) => setBucketDraft(e.target.value)}
                          placeholder="folio-encrypted-vault"
                          className="h-8 w-full rounded-md border border-black/[0.12] bg-transparent px-2.5 font-mono text-xs outline-none focus:border-[#2383E2] dark:border-white/[0.14]"
                        />
                      </div>
                      <div>
                        <label className="mb-1 block text-[11px] text-[#787774]">Region</label>
                        <input
                          type="text"
                          value={regionDraft}
                          onChange={(e) => setRegionDraft(e.target.value)}
                          placeholder="auto"
                          className="h-8 w-full rounded-md border border-black/[0.12] bg-transparent px-2.5 font-mono text-xs outline-none focus:border-[#2383E2] dark:border-white/[0.14]"
                        />
                      </div>
                    </div>
                  )}

                  {selectedMode === 'local_sqlite' && (
                    <p className="text-xs leading-relaxed text-[#5A5852] dark:text-[#B4B3AE]">
                      Your workspace runs directly against the local SQLite database on this host (<code className="font-mono">prisma/folio.db</code>). You can export an encrypted backup file below at any time to move to a new computer or VPS in seconds.
                    </p>
                  )}

                  <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-black/[0.06] pt-3.5 dark:border-white/[0.08]">
                    <label className="flex items-center gap-2 text-xs text-[#5A5852] dark:text-[#B4B3AE]">
                      <span>Auto-sync interval (minutes):</span>
                      <input
                        type="number"
                        min={1}
                        max={1440}
                        value={autoSyncDraft}
                        onChange={(e) => setAutoSyncDraft(Number(e.target.value) || 15)}
                        className="h-7 w-16 rounded border border-black/[0.12] bg-transparent px-2 font-mono text-xs dark:border-white/[0.14]"
                      />
                    </label>
                    <div className="flex items-center gap-2">
                      {(selectedMode === 'remote_server' || selectedMode === 's3_compatible') && (
                        <button
                          type="button"
                          disabled={syncingStorage}
                          onClick={handlePushRemoteServer}
                          className="flex h-8 items-center gap-1.5 rounded-md border border-black/[0.12] px-3 text-xs font-medium text-[#37352F] hover:bg-black/[0.04] dark:border-white/[0.14] dark:text-white"
                        >
                          {syncingStorage ? (
                            <Loader2 className="h-3.5 w-3.5 animate-spin" />
                          ) : (
                            <Upload className="h-3.5 w-3.5" />
                          )}
                          Push Encrypted Snapshot Now
                        </button>
                      )}
                      <button
                        type="button"
                        disabled={savingStorage}
                        onClick={handleSaveStorageConfig}
                        className="flex h-8 items-center gap-1.5 rounded-md bg-[#37352F] px-3.5 text-xs font-medium text-white hover:bg-[#22211D] disabled:opacity-50 dark:bg-[#E6E5E1] dark:text-[#191919]"
                      >
                        <Save className="h-3.5 w-3.5" />
                        Save Storage Routing
                      </button>
                    </div>
                  </div>
                </section>

                {/* Step 3: Portable Encrypted Backup & Restore */}
                <section className="rounded-lg border border-black/[0.08] bg-white p-5 dark:border-white/[0.09] dark:bg-[#202020]">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <div className="font-mono text-[11px] font-semibold uppercase tracking-wider text-[#2383E2]">
                        Step 3 of 3
                      </div>
                      <h2 className="mt-0.5 text-sm font-semibold text-[#37352F] dark:text-white">
                        Portable Encrypted Backup &amp; One-Click Restore
                      </h2>
                      <p className="mt-0.5 text-xs text-[#787774] dark:text-[#9B9A97]">
                        Moving computers or switching servers? Download a single AES-256-GCM encrypted <code className="font-mono">.folio.enc</code> file and upload it on any other Folio instance.
                      </p>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        data-testid="download-encrypted-backup-btn"
                        onClick={handleDownloadBackupFile}
                        className="flex h-8 items-center gap-1.5 rounded-md border border-black/[0.12] px-3 text-xs font-medium text-[#37352F] hover:bg-black/[0.04] dark:border-white/[0.14] dark:text-white"
                      >
                        <Download className="h-3.5 w-3.5" />
                        Download Encrypted Backup
                      </button>
                      <button
                        type="button"
                        onClick={() => backupFileInputRef.current?.click()}
                        className="flex h-8 items-center gap-1.5 rounded-md border border-black/[0.12] px-3 text-xs font-medium text-[#37352F] hover:bg-black/[0.04] dark:border-white/[0.14] dark:text-white"
                      >
                        <Upload className="h-3.5 w-3.5" />
                        Restore from File
                      </button>
                      <input
                        ref={backupFileInputRef}
                        type="file"
                        accept=".enc,.json"
                        onChange={handleImportBackupFile}
                        className="hidden"
                      />
                    </div>
                  </div>
                </section>
              </div>
            )}

            {/* =================================================================
                TAB 2: DETERMINISTIC ZERO-LLM BOARD CLERK
               ================================================================= */}
            {activeTab === 'clerk' && clerkPolicy && (
              <div className="mx-auto max-w-5xl space-y-5">
                {/* Action Header */}
                <section className="flex flex-wrap items-center justify-between gap-4 rounded-lg border border-black/[0.08] bg-[#FBFBFA] p-4 dark:border-white/[0.09] dark:bg-[#202020]">
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2 text-sm font-semibold text-[#37352F] dark:text-white">
                      <Bot className="h-4 w-4 text-[#2383E2]" />
                      Deterministic Zero-LLM Board Clerk
                    </div>
                    <p className="mt-1 text-xs text-[#787774] dark:text-[#9B9A97]">
                      Enforces your exact multi-agent governance rules natively in server code — 0 AI tokens, verbatim SHA-256 archived copies before every trim or retirement, 30-minute edit cooldown, and protected standing rows untouched.
                    </p>
                  </div>
                  <div className="flex shrink-0 flex-wrap items-center gap-2">
                    <button
                      type="button"
                      data-testid="clerk-dry-run-btn"
                      disabled={clerkRunningMode !== null}
                      onClick={() => void handleRunBoardClerk('dry_run')}
                      className="flex h-8 items-center gap-1.5 rounded-md border border-black/[0.12] bg-white px-3 text-xs font-medium text-[#37352F] hover:bg-black/[0.04] disabled:opacity-50 dark:border-white/[0.14] dark:bg-[#252525] dark:text-white"
                    >
                      {clerkRunningMode === 'dry_run' ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <Play className="h-3.5 w-3.5" />
                      )}
                      Preview (Dry Run)
                    </button>
                    <button
                      type="button"
                      data-testid="clerk-execute-btn"
                      disabled={clerkRunningMode !== null}
                      onClick={() => void handleRunBoardClerk('execute')}
                      className="flex h-8 items-center gap-1.5 rounded-md bg-[#2383E2] px-3.5 text-xs font-medium text-white hover:bg-[#1A73CC] disabled:opacity-50"
                    >
                      {clerkRunningMode === 'execute' ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <CheckCircle2 className="h-3.5 w-3.5" />
                      )}
                      Run Clerk Cleanup
                    </button>
                  </div>
                </section>

                {/* Policy Thresholds */}
                <section className="rounded-lg border border-black/[0.08] bg-white p-5 dark:border-white/[0.09] dark:bg-[#202020]">
                  <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                    <h2 className="text-xs font-semibold text-[#37352F] dark:text-white">
                      Active Clerk Rules &amp; Safety Guardrails
                    </h2>
                    <button
                      type="button"
                      onClick={handleSaveClerkPolicy}
                      className="flex h-7 items-center gap-1 rounded border border-black/[0.12] px-2.5 text-[11px] font-medium hover:bg-black/[0.04] dark:border-white/[0.14]"
                    >
                      <Save className="h-3 w-3" /> Save Rules
                    </button>
                  </div>

                  <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
                    <div>
                      <label className="mb-1 block text-[11px] text-[#787774]">Active Row Cap</label>
                      <input
                        type="number"
                        min={1}
                        max={200}
                        value={clerkPolicy.activeCap}
                        onChange={(e) =>
                          setClerkPolicy({ ...clerkPolicy, activeCap: Number(e.target.value) || 20 })
                        }
                        className="h-8 w-full rounded border border-black/[0.12] bg-transparent px-2 font-mono text-xs dark:border-white/[0.14]"
                      />
                    </div>
                    <div>
                      <label className="mb-1 block text-[11px] text-[#787774]">Details Max Chars</label>
                      <input
                        type="number"
                        min={100}
                        max={2000}
                        value={clerkPolicy.maxDetailsChars}
                        onChange={(e) =>
                          setClerkPolicy({
                            ...clerkPolicy,
                            maxDetailsChars: Number(e.target.value) || 300,
                          })
                        }
                        className="h-8 w-full rounded border border-black/[0.12] bg-transparent px-2 font-mono text-xs dark:border-white/[0.14]"
                      />
                    </div>
                    <div>
                      <label className="mb-1 block text-[11px] text-[#787774]">Retire Wait (hrs)</label>
                      <input
                        type="number"
                        min={1}
                        max={168}
                        value={clerkPolicy.retirementWaitHours}
                        onChange={(e) =>
                          setClerkPolicy({
                            ...clerkPolicy,
                            retirementWaitHours: Number(e.target.value) || 6,
                          })
                        }
                        className="h-8 w-full rounded border border-black/[0.12] bg-transparent px-2 font-mono text-xs dark:border-white/[0.14]"
                      />
                    </div>
                    <div>
                      <label className="mb-1 block text-[11px] text-[#787774]">Edit Cooldown (m)</label>
                      <input
                        type="number"
                        min={5}
                        max={240}
                        value={clerkPolicy.editCooldownMinutes}
                        onChange={(e) =>
                          setClerkPolicy({
                            ...clerkPolicy,
                            editCooldownMinutes: Number(e.target.value) || 30,
                          })
                        }
                        className="h-8 w-full rounded border border-black/[0.12] bg-transparent px-2 font-mono text-xs dark:border-white/[0.14]"
                      />
                    </div>
                    <div>
                      <label className="mb-1 block text-[11px] text-[#787774]">Comment Cap</label>
                      <input
                        type="number"
                        min={5}
                        max={200}
                        value={clerkPolicy.maxCommentsBeforeRotation}
                        onChange={(e) =>
                          setClerkPolicy({
                            ...clerkPolicy,
                            maxCommentsBeforeRotation: Number(e.target.value) || 30,
                          })
                        }
                        className="h-8 w-full rounded border border-black/[0.12] bg-transparent px-2 font-mono text-xs dark:border-white/[0.14]"
                      />
                    </div>
                    <div>
                      <label className="mb-1 block text-[11px] text-[#787774]">Max Archives / Run</label>
                      <input
                        type="number"
                        min={1}
                        max={25}
                        value={clerkPolicy.maxArchivesPerRun}
                        onChange={(e) =>
                          setClerkPolicy({
                            ...clerkPolicy,
                            maxArchivesPerRun: Number(e.target.value) || 5,
                          })
                        }
                        className="h-8 w-full rounded border border-black/[0.12] bg-transparent px-2 font-mono text-xs dark:border-white/[0.14]"
                      />
                    </div>
                  </div>

                  <div className="mt-3 flex flex-wrap items-center justify-between gap-3 border-t border-black/[0.06] pt-3 text-xs dark:border-white/[0.08]">
                    <label className="flex cursor-pointer items-center gap-2">
                      <input
                        type="checkbox"
                        checked={clerkPolicy.requireApprovalForRetirement}
                        onChange={(e) =>
                          setClerkPolicy({
                            ...clerkPolicy,
                            requireApprovalForRetirement: e.target.checked,
                          })
                        }
                        className="h-3.5 w-3.5 accent-[#2383E2]"
                      />
                      <span>Require human approval before retiring closed rows into archive</span>
                    </label>
                    <div className="font-mono text-[11px] text-[#787774]">
                      Protected rows: {clerkPolicy.protectedPatterns.join(' · ')}
                    </div>
                  </div>
                </section>

                {/* Latest Clerk Run Report + Pending Retirement Batch */}
                {latestRun && (
                  <section
                    data-testid="clerk-latest-report"
                    className="rounded-lg border border-black/[0.08] bg-white p-5 dark:border-white/[0.09] dark:bg-[#202020]"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2 border-b border-black/[0.06] pb-3 dark:border-white/[0.08]">
                      <div>
                        <h3 className="text-xs font-semibold text-[#37352F] dark:text-white">
                          Latest Board Clerk Report ({latestRun.mode.replace('_', ' ').toUpperCase()})
                        </h3>
                        <p className="mt-0.5 font-mono text-[11px] text-[#5A5852] dark:text-[#B4B3AE]">
                          {latestRun.summaryLine}
                        </p>
                      </div>
                      <span className="font-mono text-[11px] text-[#787774]">
                        {new Date(latestRun.createdAt).toLocaleString()}
                      </span>
                    </div>

                    <div className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-5">
                      <div className="rounded border border-black/[0.07] bg-[#FBFBFA] p-2.5 dark:border-white/[0.08] dark:bg-[#191919]">
                        <div className="text-[11px] text-[#787774]">Visible Rows</div>
                        <div className="mt-0.5 font-mono text-base font-bold tabular-nums">
                          {latestRun.report.visibleRowsBefore}
                        </div>
                      </div>
                      <div className="rounded border border-black/[0.07] bg-[#FBFBFA] p-2.5 dark:border-white/[0.08] dark:bg-[#191919]">
                        <div className="text-[11px] text-[#787774]">Active Work / Cap</div>
                        <div className="mt-0.5 font-mono text-base font-bold tabular-nums">
                          {latestRun.report.activeRowsAfter} / {clerkPolicy.activeCap}
                        </div>
                      </div>
                      <div className="rounded border border-black/[0.07] bg-[#FBFBFA] p-2.5 dark:border-white/[0.08] dark:bg-[#191919]">
                        <div className="text-[11px] text-[#787774]">Standing / Protected</div>
                        <div className="mt-0.5 font-mono text-base font-bold tabular-nums">
                          {latestRun.report.standingRows}
                        </div>
                      </div>
                      <div className="rounded border border-black/[0.07] bg-[#FBFBFA] p-2.5 dark:border-white/[0.08] dark:bg-[#191919]">
                        <div className="text-[11px] text-[#787774]">Details Trimmed</div>
                        <div className="mt-0.5 font-mono text-base font-bold tabular-nums">
                          {latestRun.report.detailsTrimmed.length}
                        </div>
                      </div>
                      <div className="rounded border border-black/[0.07] bg-[#FBFBFA] p-2.5 dark:border-white/[0.08] dark:bg-[#191919]">
                        <div className="text-[11px] text-[#787774]">Pending Retirements</div>
                        <div className="mt-0.5 font-mono text-base font-bold tabular-nums text-[#2383E2]">
                          {latestRun.report.pendingRetirementBatch.length}
                        </div>
                      </div>
                    </div>

                    {/* Pending Retirement Approval Batch */}
                    {latestRun.report.pendingRetirementBatch.length > 0 && (
                      <div className="mt-4 rounded-md border border-amber-500/30 bg-amber-50/40 p-3.5 dark:bg-amber-950/20">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="text-xs font-semibold text-amber-900 dark:text-amber-300">
                            Pending Retirement Approval Batch ({latestRun.report.pendingRetirementBatch.length})
                          </div>
                          <button
                            type="button"
                            disabled={approvingBatch || selectedRetireIds.length === 0}
                            onClick={handleApproveRetirementBatch}
                            className="flex h-7 items-center gap-1.5 rounded bg-[#37352F] px-3 text-[11px] font-medium text-white hover:bg-[#201F1B] disabled:opacity-50 dark:bg-[#E6E5E1] dark:text-[#191919]"
                          >
                            {approvingBatch ? (
                              <Loader2 className="h-3 w-3 animate-spin" />
                            ) : (
                              <Archive className="h-3 w-3" />
                            )}
                            Approve &amp; Retire Selected ({selectedRetireIds.length})
                          </button>
                        </div>
                        <div className="mt-2 space-y-1.5">
                          {latestRun.report.pendingRetirementBatch.map((cand) => {
                            const checked = selectedRetireIds.includes(cand.threadId);
                            return (
                              <label
                                key={cand.threadId}
                                className="flex cursor-pointer items-start justify-between gap-2 rounded border border-black/[0.07] bg-white px-3 py-2 text-xs dark:border-white/[0.08] dark:bg-[#191919]"
                              >
                                <span className="flex items-start gap-2">
                                  <input
                                    type="checkbox"
                                    disabled={!cand.eligibleNow}
                                    checked={checked}
                                    onChange={(e) => {
                                      setSelectedRetireIds((prev) =>
                                        e.target.checked
                                          ? [...prev, cand.threadId]
                                          : prev.filter((id) => id !== cand.threadId)
                                      );
                                    }}
                                    className="mt-0.5 h-3.5 w-3.5 accent-[#2383E2]"
                                  />
                                  <span>
                                    <strong className="font-semibold text-[#37352F] dark:text-white">
                                      {cand.title}
                                    </strong>
                                    <span className="mt-0.5 block font-mono text-[11px] text-[#787774]">
                                      {cand.verdict} · Awaiting: {cand.awaitingActor} · {cand.ageHours.toFixed(1)}h old · {cand.reason}
                                    </span>
                                  </span>
                                </span>
                                <span
                                  className={`shrink-0 font-mono text-[10.5px] ${
                                    cand.eligibleNow
                                      ? 'text-emerald-700 dark:text-emerald-400'
                                      : 'text-amber-700 dark:text-amber-400'
                                  }`}
                                >
                                  {cand.eligibleNow ? 'Eligible' : cand.blockedBy || 'Waiting'}
                                </span>
                              </label>
                            );
                          })}
                        </div>
                      </div>
                    )}

                    {/* Heaviest Pages + Flagged Items */}
                    <div className="mt-4 grid grid-cols-1 gap-4 md:grid-cols-2">
                      <div className="rounded border border-black/[0.07] p-3 text-xs dark:border-white/[0.08]">
                        <div className="font-semibold text-[#37352F] dark:text-white">
                          Top 5 Heaviest Owner Pages
                        </div>
                        {latestRun.report.heaviestPages.length === 0 ? (
                          <p className="mt-1 text-[#787774]">No oversized pages detected.</p>
                        ) : (
                          <ul className="mt-2 space-y-1 font-mono text-[11px]">
                            {latestRun.report.heaviestPages.map((hp) => (
                              <li key={hp.pageId} className="flex items-center justify-between gap-2">
                                <span className="truncate">{hp.title}</span>
                                <span className="shrink-0 tabular-nums text-[#787774]">
                                  {hp.charCount.toLocaleString()} chars
                                </span>
                              </li>
                            ))}
                          </ul>
                        )}
                      </div>

                      <div className="rounded border border-black/[0.07] p-3 text-xs dark:border-white/[0.08]">
                        <div className="font-semibold text-[#37352F] dark:text-white">
                          Clerk Flags &amp; Duplicate Titles
                        </div>
                        {latestRun.report.flaggedItems.length === 0 &&
                        latestRun.report.duplicateTitles.length === 0 ? (
                          <p className="mt-1 text-emerald-700 dark:text-emerald-400">
                            All active rows have clear next actors and unique titles.
                          </p>
                        ) : (
                          <ul className="mt-2 space-y-1.5 text-[11px]">
                            {latestRun.report.flaggedItems.map((fi, idx) => (
                              <li key={idx} className="text-[#5A5852] dark:text-[#B4B3AE]">
                                <span className="font-mono font-semibold text-amber-700 dark:text-amber-400">
                                  [{fi.flag.code}]
                                </span>{' '}
                                {fi.title}: {fi.flag.message}
                              </li>
                            ))}
                            {latestRun.report.duplicateTitles.map((dt, idx) => (
                              <li key={`dup_${idx}`} className="font-mono text-red-600 dark:text-red-400">
                                Duplicate title: {dt}
                              </li>
                            ))}
                          </ul>
                        )}
                      </div>
                    </div>
                  </section>
                )}

                {/* Verbatim Archive Vault */}
                <section className="rounded-lg border border-black/[0.08] bg-white dark:border-white/[0.09] dark:bg-[#202020]">
                  <div className="border-b border-black/[0.07] px-5 py-3 dark:border-white/[0.08]">
                    <h3 className="text-xs font-semibold text-[#37352F] dark:text-white">
                      Verbatim Archive Vault ({clerkArchives.length} verified copies)
                    </h3>
                  </div>
                  {clerkArchives.length === 0 ? (
                    <div className="px-5 py-6 text-center text-xs text-[#787774]">
                      No archive entries yet. Whenever Board Clerk trims a Details field or retires a closed thread, the full verbatim original is verified with SHA-256 and stored here first.
                    </div>
                  ) : (
                    <div className="divide-y divide-black/[0.06] dark:divide-white/[0.07]">
                      {clerkArchives.slice(0, 10).map((entry) => {
                        const expanded = expandedArchiveId === entry.id;
                        return (
                          <div key={entry.id} className="px-5 py-3 text-xs">
                            <button
                              type="button"
                              onClick={() => setExpandedArchiveId(expanded ? null : entry.id)}
                              className="flex w-full items-center justify-between gap-2 text-left"
                            >
                              <div className="min-w-0 flex-1">
                                <span className="font-semibold text-[#37352F] dark:text-white">
                                  {entry.sourceTitle}
                                </span>
                                <span className="ml-2 font-mono text-[10.5px] text-[#787774]">
                                  {entry.sourceType} · owner: {entry.ownerAgent} · {entry.charLength} chars
                                </span>
                              </div>
                              <span className="shrink-0 font-mono text-[10.5px] text-emerald-700 dark:text-emerald-400">
                                SHA-256 {entry.contentHash.slice(0, 10)}…
                              </span>
                            </button>
                            {expanded && (
                              <pre className="mt-2 max-h-48 overflow-auto whitespace-pre-wrap rounded border border-black/[0.07] bg-[#FBFBFA] p-2.5 font-mono text-[11px] dark:border-white/[0.08] dark:bg-[#161616]">
                                {entry.verbatimText}
                              </pre>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  )}
                </section>
              </div>
            )}

            {/* =================================================================
                TAB 2B: VISUAL DRAG-AND-DROP WORKFLOW BUILDER
               ================================================================= */}
            {activeTab === 'builder' && (
              <WorkflowBuilderCanvas
                triggerRules={triggerRules}
                displayName={displayName}
                initialRuleId={builderRuleId}
                authHeaders={authHeaders}
                onSavedOrTested={loadAll}
                onBoardChanged={onBoardChanged}
                flash={flash}
              />
            )}

            {/* =================================================================
                TAB 2C: WORKFLOW EXECUTION LOGS
               ================================================================= */}
            {activeTab === 'logs' && (
              <WorkflowExecutionLogs
                executions={triggerExecutions}
                rules={triggerRules}
                authHeaders={authHeaders}
                onRefresh={loadAll}
                onEditRuleInBuilder={(ruleId) => {
                  setBuilderRuleId(ruleId);
                  setActiveTab('builder');
                }}
                flash={flash}
              />
            )}

            {activeTab === 'queue' && (
              <div className="mx-auto max-w-5xl">
                <EnterpriseQueuePanel displayName={displayName} onBoardChanged={onBoardChanged} />
              </div>
            )}

            {/* =================================================================
                TAB 3: SCRIPTABLE EVENTS & TRIGGERS
               ================================================================= */}
            {activeTab === 'triggers' && (
              <div className="mx-auto max-w-5xl space-y-5">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <h2 className="text-sm font-semibold text-[#37352F] dark:text-white">
                      Scriptable Event Triggers (Zero-Code / Declarative Rules)
                    </h2>
                    <p className="mt-0.5 text-xs text-[#787774] dark:text-[#9B9A97]">
                      React automatically to Agent Board handoffs, blockers, GitHub PR merges, and Board Clerk runs with safe structured rules (no arbitrary code execution).
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setShowNewRuleForm((v) => !v)}
                    className="flex h-8 items-center gap-1.5 rounded-md bg-[#2383E2] px-3.5 text-xs font-medium text-white hover:bg-[#1A73CC]"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    New Event Trigger
                  </button>
                </div>

                {showNewRuleForm && (
                  <form
                    onSubmit={handleCreateTriggerRule}
                    className="grid grid-cols-1 gap-3 rounded-lg border border-black/[0.1] bg-[#FBFBFA] p-4 text-xs sm:grid-cols-3 dark:border-white/[0.12] dark:bg-[#202020]"
                  >
                    <div className="sm:col-span-2">
                      <label className="mb-1 block text-[11px] text-[#787774]">Rule Name</label>
                      <input
                        type="text"
                        required
                        value={newRuleName}
                        onChange={(e) => setNewRuleName(e.target.value)}
                        placeholder="e.g. Escalate High-Priority Blockers to Lead"
                        className="h-8 w-full rounded border border-black/[0.12] bg-white px-2.5 text-xs dark:border-white/[0.14] dark:bg-[#191919]"
                      />
                    </div>
                    <div>
                      <label className="mb-1 block text-[11px] text-[#787774]">When Event Fires</label>
                      <select
                        value={newRuleEvent}
                        onChange={(e) => setNewRuleEvent(e.target.value as TriggerEventType)}
                        className="h-8 w-full rounded border border-black/[0.12] bg-white px-2 text-xs dark:border-white/[0.14] dark:bg-[#191919]"
                      >
                        {EVENT_TYPE_OPTIONS.map((ev) => (
                          <option key={ev.value} value={ev.value}>
                            {ev.label}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className="mb-1 block text-[11px] text-[#787774]">Condition Field (optional)</label>
                      <input
                        type="text"
                        value={newRuleCondField}
                        onChange={(e) => setNewRuleCondField(e.target.value)}
                        placeholder="thread.priority"
                        className="h-8 w-full rounded border border-black/[0.12] bg-white px-2.5 font-mono text-xs dark:border-white/[0.14] dark:bg-[#191919]"
                      />
                    </div>
                    <div>
                      <label className="mb-1 block text-[11px] text-[#787774]">Operator</label>
                      <select
                        value={newRuleCondOp}
                        onChange={(e) =>
                          setNewRuleCondOp(e.target.value as TriggerCondition['operator'])
                        }
                        className="h-8 w-full rounded border border-black/[0.12] bg-white px-2 font-mono text-xs dark:border-white/[0.14] dark:bg-[#191919]"
                      >
                        <option value="eq">equals (eq)</option>
                        <option value="neq">not equals (neq)</option>
                        <option value="contains">contains</option>
                        <option value="gt">greater than (gt)</option>
                        <option value="lt">less than (lt)</option>
                      </select>
                    </div>
                    <div>
                      <label className="mb-1 block text-[11px] text-[#787774]">Expected Value</label>
                      <input
                        type="text"
                        value={newRuleCondValue}
                        onChange={(e) => setNewRuleCondValue(e.target.value)}
                        placeholder="high"
                        className="h-8 w-full rounded border border-black/[0.12] bg-white px-2.5 font-mono text-xs dark:border-white/[0.14] dark:bg-[#191919]"
                      />
                    </div>
                    <div>
                      <label className="mb-1 block text-[11px] text-[#787774]">Action to Run</label>
                      <select
                        value={newRuleActionType}
                        onChange={(e) =>
                          setNewRuleActionType(e.target.value as TriggerActionSpec['type'])
                        }
                        className="h-8 w-full rounded border border-black/[0.12] bg-white px-2 text-xs dark:border-white/[0.14] dark:bg-[#191919]"
                      >
                        {ACTION_TYPE_OPTIONS.map((ac) => (
                          <option key={ac.value} value={ac.value}>
                            {ac.label}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div className="sm:col-span-2">
                      <label className="mb-1 block text-[11px] text-[#787774]">
                        Templated Message / Webhook URL (supports {'{{thread.title}}'}, {'{{thread.toAgent}}'})
                      </label>
                      <input
                        type="text"
                        value={newRuleActionBody}
                        onChange={(e) => setNewRuleActionBody(e.target.value)}
                        className="h-8 w-full rounded border border-black/[0.12] bg-white px-2.5 font-mono text-xs dark:border-white/[0.14] dark:bg-[#191919]"
                      />
                    </div>
                    <div className="sm:col-span-3 flex items-center justify-between pt-1">
                      <input
                        type="text"
                        value={newRuleDesc}
                        onChange={(e) => setNewRuleDesc(e.target.value)}
                        placeholder="Short description..."
                        className="h-8 w-1/2 rounded border border-black/[0.12] bg-white px-2.5 text-xs dark:border-white/[0.14] dark:bg-[#191919]"
                      />
                      <div className="flex gap-2">
                        <button
                          type="button"
                          onClick={() => setShowNewRuleForm(false)}
                          className="h-8 rounded border border-black/[0.12] px-3 text-xs"
                        >
                          Cancel
                        </button>
                        <button
                          type="submit"
                          className="h-8 rounded bg-[#37352F] px-3.5 text-xs font-medium text-white dark:bg-[#E6E5E1] dark:text-[#191919]"
                        >
                          Create Rule
                        </button>
                      </div>
                    </div>
                  </form>
                )}

                {/* Rules List */}
                <section className="divide-y divide-black/[0.06] overflow-hidden rounded-lg border border-black/[0.08] bg-white dark:divide-white/[0.07] dark:border-white/[0.09] dark:bg-[#202020]">
                  {triggerRules.map((rule) => (
                    <div
                      key={rule.id}
                      className="flex flex-wrap items-center justify-between gap-3 px-5 py-3.5 text-xs"
                    >
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-semibold text-[#37352F] dark:text-white">
                            {rule.name}
                          </span>
                          <span className="font-mono text-[11px] text-[#2383E2]">
                            on {rule.eventType}
                          </span>
                          <span className="font-mono text-[11px] text-[#787774]">
                            · {rule.runCount} runs
                          </span>
                        </div>
                        <p className="mt-0.5 text-[11.5px] text-[#787774] dark:text-[#9B9A97]">
                          {rule.description ||
                            `${rule.conditions.length} condition(s) → ${rule.actions.map((a) => a.type).join(', ')}`}
                        </p>
                      </div>
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          data-testid={`test-trigger-btn-${rule.slug}`}
                          disabled={testingRuleId === rule.id}
                          onClick={() => void handleTestTriggerRule(rule.id)}
                          className="flex h-7.5 items-center gap-1 rounded border border-black/[0.12] px-2.5 text-[11px] font-medium text-[#37352F] hover:bg-black/[0.04] disabled:opacity-50 dark:border-white/[0.14] dark:text-white"
                        >
                          {testingRuleId === rule.id ? (
                            <Loader2 className="h-3 w-3 animate-spin" />
                          ) : (
                            <Play className="h-3 w-3" />
                          )}
                          Test Trigger
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleToggleTriggerRule(rule)}
                          className={`h-7.5 rounded border px-2.5 text-[11px] font-medium ${
                            rule.enabled
                              ? 'border-emerald-600/35 text-emerald-700 dark:text-emerald-400'
                              : 'border-black/[0.12] text-[#787774] dark:border-white/[0.14]'
                          }`}
                        >
                          {rule.enabled ? 'Enabled' : 'Paused'}
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleDeleteTriggerRule(rule.id)}
                          aria-label={`Delete trigger ${rule.name}`}
                          className="flex h-7.5 w-7.5 items-center justify-center rounded text-[#787774] hover:bg-red-50 hover:text-red-600"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>
                  ))}
                </section>

                {/* Execution Log */}
                <section className="rounded-lg border border-black/[0.08] bg-white dark:border-white/[0.09] dark:bg-[#202020]">
                  <div className="border-b border-black/[0.07] px-5 py-3 dark:border-white/[0.08]">
                    <h3 className="text-xs font-semibold text-[#37352F] dark:text-white">
                      Recent Trigger Executions ({triggerExecutions.length})
                    </h3>
                  </div>
                  {triggerExecutions.length === 0 ? (
                    <div className="px-5 py-6 text-center text-xs text-[#787774]">
                      No trigger executions yet. Click &ldquo;Test Trigger&rdquo; on any rule above to simulate a live event.
                    </div>
                  ) : (
                    <div className="divide-y divide-black/[0.06] dark:divide-white/[0.07]">
                      {triggerExecutions.slice(0, 15).map((ex) => (
                        <div
                          key={ex.id}
                          className="flex flex-wrap items-center justify-between gap-2 px-5 py-2.5 text-xs"
                        >
                          <div className="min-w-0 flex-1">
                            <span className="font-semibold text-[#37352F] dark:text-white">
                              {ex.ruleName || ex.ruleId}
                            </span>{' '}
                            <span className="font-mono text-[11px] text-[#787774]">
                              ({ex.eventType})
                            </span>
                            <div className="mt-0.5 text-[11px] text-[#5A5852] dark:text-[#B4B3AE]">
                              {ex.summary}
                            </div>
                          </div>
                          <div className="flex items-center gap-3 font-mono text-[11px] tabular-nums text-[#787774]">
                            <span
                              className={
                                ex.status === 'success'
                                  ? 'text-emerald-700 dark:text-emerald-400'
                                  : ex.status === 'error'
                                    ? 'text-red-600 dark:text-red-400'
                                    : ''
                              }
                            >
                              {ex.status}
                            </span>
                            <span>{ex.durationMs}ms</span>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </section>
              </div>
            )}

            {/* =================================================================
                TAB: APPEND-ONLY AGENT AUDIT TRAIL
               ================================================================= */}
            {activeTab === 'audit' && (
              <div className="mx-auto max-w-6xl">
                <AgentAuditTrailPanel />
              </div>
            )}

            {/* =================================================================
                TAB 4: ENTERPRISE SECURITY POSTURE & ADMIN LOCK
               ================================================================= */}
            {activeTab === 'security' && securityStatus && (
              <div className="mx-auto max-w-5xl space-y-5">
                {/* Security Scorecard */}
                <section className="rounded-lg border border-black/[0.08] bg-white p-5 dark:border-white/[0.09] dark:bg-[#202020]">
                  <div className="mb-3 flex items-center gap-2 text-sm font-semibold text-[#37352F] dark:text-white">
                    <ShieldCheck className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
                    Active Enterprise Security Safeguards
                  </div>

                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
                    <div className="rounded-md border border-black/[0.07] bg-[#FBFBFA] p-3 dark:border-white/[0.08] dark:bg-[#191919]">
                      <div className="text-[11px] text-[#787774]">Same-Origin Protection</div>
                      <div className="mt-1 flex items-center gap-1.5 text-xs font-semibold text-emerald-700 dark:text-emerald-400">
                        <Check className="h-3.5 w-3.5" />
                        {securityStatus.enforceOriginCheck ? 'Enforced on Mutations' : 'Disabled'}
                      </div>
                    </div>
                    <div className="rounded-md border border-black/[0.07] bg-[#FBFBFA] p-3 dark:border-white/[0.08] dark:bg-[#191919]">
                      <div className="text-[11px] text-[#787774]">API Rate Limiter</div>
                      <div className="mt-1 font-mono text-xs font-semibold text-[#37352F] dark:text-white">
                        {securityStatus.rateLimitPerMinute} req / min
                      </div>
                    </div>
                    <div className="rounded-md border border-black/[0.07] bg-[#FBFBFA] p-3 dark:border-white/[0.08] dark:bg-[#191919]">
                      <div className="text-[11px] text-[#787774]">Encrypted Secrets &amp; OAuth</div>
                      <div className="mt-1 font-mono text-xs font-semibold text-[#37352F] dark:text-white">
                        {securityStatus.encryptedSecretsCount} secrets · {securityStatus.activeOAuthClients} clients
                      </div>
                    </div>
                    <div className="rounded-md border border-black/[0.07] bg-[#FBFBFA] p-3 dark:border-white/[0.08] dark:bg-[#191919]">
                      <div className="text-[11px] text-[#787774]">Blocked Requests (24h)</div>
                      <div className="mt-1 font-mono text-xs font-semibold tabular-nums text-[#37352F] dark:text-white">
                        {securityStatus.recentBlockedRequests}
                      </div>
                    </div>
                  </div>

                  <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1 border-t border-black/[0.06] pt-3 font-mono text-[11px] text-[#787774] dark:border-white/[0.08]">
                    <span>Active HTTP Headers:</span>
                    {securityStatus.securityHeadersActive.map((hdr) => (
                      <span key={hdr} className="text-[#37352F] dark:text-[#D5D4D0]">
                        {hdr}
                      </span>
                    ))}
                  </div>
                </section>

                {/* Optional Workspace Admin Passcode Lock */}
                <section className="rounded-lg border border-black/[0.08] bg-white p-5 dark:border-white/[0.09] dark:bg-[#202020]">
                  <div className="flex flex-wrap items-start justify-between gap-4">
                    <div className="max-w-xl">
                      <div className="flex items-center gap-2 text-sm font-semibold text-[#37352F] dark:text-white">
                        <KeyRound className="h-4 w-4 text-[#2383E2]" />
                        Workspace Admin Control-Plane Lock
                      </div>
                      <p className="mt-1 text-xs leading-relaxed text-[#787774] dark:text-[#9B9A97]">
                        Protect high-privilege actions (external database routing, encrypted secrets, OAuth client creation, and Board Clerk policy edits) with a salted scrypt Admin Passcode. Unlock tokens are kept strictly in browser memory.
                      </p>
                    </div>
                    <span className="font-mono text-xs text-[#5A5852] dark:text-[#B4B3AE]">
                      {securityStatus.adminLockEnabled
                        ? securityStatus.sessionAuthenticated
                          ? 'Protected · Session Unlocked'
                          : 'Protected · Locked'
                        : 'Open (Local Dev Default)'}
                    </span>
                  </div>

                  {!securityStatus.adminPasscodeConfigured ? (
                    <form onSubmit={handleClaimAdminPasscode} className="mt-4 flex flex-wrap gap-2">
                      <input
                        type="password"
                        required
                        minLength={8}
                        value={passcodeDraft}
                        onChange={(e) => setPasscodeDraft(e.target.value)}
                        placeholder="Create Admin Passcode (8+ chars)..."
                        className="h-8 w-72 rounded-md border border-black/[0.12] bg-transparent px-3 text-xs outline-none focus:border-[#2383E2] dark:border-white/[0.14]"
                      />
                      <button
                        type="submit"
                        disabled={securityBusy}
                        className="flex h-8 items-center gap-1.5 rounded-md bg-[#37352F] px-3.5 text-xs font-medium text-white hover:bg-[#22211D] disabled:opacity-50 dark:bg-[#E6E5E1] dark:text-[#191919]"
                      >
                        <Lock className="h-3.5 w-3.5" />
                        Claim Admin Passcode
                      </button>
                    </form>
                  ) : securityStatus.sessionAuthenticated ? (
                    <div className="mt-4 flex items-center gap-3">
                      <span className="text-xs text-emerald-700 dark:text-emerald-400">
                        Your browser session is unlocked to modify security, secrets, and storage routing.
                      </span>
                      <button
                        type="button"
                        onClick={handleLockAdminSession}
                        className="flex h-8 items-center gap-1.5 rounded-md border border-black/[0.12] px-3 text-xs font-medium hover:bg-black/[0.04] dark:border-white/[0.14]"
                      >
                        <Lock className="h-3.5 w-3.5" />
                        Lock Session Now
                      </button>
                    </div>
                  ) : (
                    <form onSubmit={handleUnlockAdminSession} className="mt-4 flex flex-wrap gap-2">
                      <input
                        type="password"
                        required
                        value={passcodeDraft}
                        onChange={(e) => setPasscodeDraft(e.target.value)}
                        placeholder="Enter Admin Passcode to unlock..."
                        className="h-8 w-72 rounded-md border border-black/[0.12] bg-transparent px-3 text-xs outline-none focus:border-[#2383E2] dark:border-white/[0.14]"
                      />
                      <button
                        type="submit"
                        disabled={securityBusy}
                        className="flex h-8 items-center gap-1.5 rounded-md bg-[#2383E2] px-3.5 text-xs font-medium text-white hover:bg-[#1A73CC] disabled:opacity-50"
                      >
                        <Unlock className="h-3.5 w-3.5" />
                        Unlock Admin Session
                      </button>
                    </form>
                  )}
                </section>

                {/* Live Audit Trail */}
                <section className="rounded-lg border border-black/[0.08] bg-white dark:border-white/[0.09] dark:bg-[#202020]">
                  <div className="border-b border-black/[0.07] px-5 py-3 dark:border-white/[0.08]">
                    <h3 className="text-xs font-semibold text-[#37352F] dark:text-white">
                      API, OAuth &amp; Security Audit Log ({auditLogs.length})
                    </h3>
                  </div>
                  {auditLogs.length === 0 ? (
                    <div className="px-5 py-6 text-center text-xs text-[#787774]">
                      No audit events recorded yet.
                    </div>
                  ) : (
                    <div className="divide-y divide-black/[0.06] dark:divide-white/[0.07]">
                      {auditLogs.slice(0, 15).map((log) => (
                        <div
                          key={log.id}
                          className="flex flex-wrap items-center justify-between gap-2 px-5 py-2.5 text-xs"
                        >
                          <div className="min-w-0 flex-1">
                            <span className="font-mono font-semibold text-[#37352F] dark:text-white">
                              {log.method} {log.path}
                            </span>{' '}
                            <span className="font-mono text-[11px] text-[#787774]">
                              [{log.provider}]
                            </span>
                            <div className="mt-0.5 text-[11px] text-[#5A5852] dark:text-[#B4B3AE]">
                              {log.summary}
                            </div>
                          </div>
                          <div className="flex items-center gap-3 font-mono text-[11px] tabular-nums">
                            <span
                              className={
                                log.statusCode >= 400
                                  ? 'font-semibold text-red-600 dark:text-red-400'
                                  : 'text-emerald-700 dark:text-emerald-400'
                              }
                            >
                              HTTP {log.statusCode}
                            </span>
                            <span className="text-[#787774]">{log.latencyMs}ms</span>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </section>
              </div>
            )}

            {activeTab === 'files' && (
              <StorageFileManagerPanel
                authHeaders={authHeaders}
                onNotice={flash}
              />
            )}
          </>
        )}
      </div>

      {/* Explicit Confirmation Modal for Google Drive Overwrite / Restore / Delete */}
      {pendingDriveConfirm && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Confirm Google Drive Action"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4"
        >
          <div className="w-full max-w-md rounded-xl border border-black/[0.1] bg-white p-5 shadow-2xl dark:border-white/[0.12] dark:bg-[#242424]">
            <div className="flex items-center gap-2 text-sm font-semibold text-[#37352F] dark:text-white">
              <AlertTriangle className="h-4 w-4 text-amber-500" />
              {pendingDriveConfirm.kind === 'delete'
                ? 'Confirm Google Drive Deletion'
                : pendingDriveConfirm.kind === 'restore'
                  ? 'Confirm Encrypted Vault Restore'
                  : 'Confirm Google Drive File Update'}
            </div>
            <p className="mt-2 text-xs leading-relaxed text-[#5A5852] dark:text-[#B4B3AE]">
              {pendingDriveConfirm.description}
            </p>
            <div className="mt-3 rounded border border-black/[0.07] bg-[#FBFBFA] px-3 py-2 font-mono text-[11px] text-[#37352F] dark:border-white/[0.08] dark:bg-[#191919] dark:text-[#E6E5E1]">
              File: {pendingDriveConfirm.fileName}
            </div>
            <div className="mt-4 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setPendingDriveConfirm(null)}
                className="h-8 rounded-md border border-black/[0.12] px-3 text-xs font-medium text-[#37352F] hover:bg-black/[0.04] dark:border-white/[0.14] dark:text-white"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => void handleConfirmDriveAction()}
                className={`h-8 rounded-md px-3.5 text-xs font-medium text-white ${
                  pendingDriveConfirm.kind === 'delete'
                    ? 'bg-red-600 hover:bg-red-700'
                    : 'bg-[#2383E2] hover:bg-[#1A73CC]'
                }`}
              >
                {pendingDriveConfirm.kind === 'delete'
                  ? 'Delete from Drive'
                  : pendingDriveConfirm.kind === 'restore'
                    ? 'Restore Snapshot'
                    : 'Overwrite Drive Snapshot'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
