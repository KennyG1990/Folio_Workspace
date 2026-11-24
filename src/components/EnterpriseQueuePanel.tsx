import React, { useEffect, useRef, useState } from 'react';
import {
  Check,
  CheckCircle2,
  Clock,
  Download,
  FileCheck2,
  HardDrive,
  Play,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  Upload,
  Webhook,
  X,
} from 'lucide-react';
import type {
  BackupSnapshotLogRecord,
  PendingAgentApprovalRecord,
  ScheduledWorkflowJobRecord,
} from '../types/notion';

interface EnterpriseQueuePanelProps {
  displayName: string;
  onBoardChanged?: () => void;
}

export const EnterpriseQueuePanel: React.FC<EnterpriseQueuePanelProps> = ({
  displayName,
  onBoardChanged,
}) => {
  const [jobs, setJobs] = useState<ScheduledWorkflowJobRecord[]>([]);
  const [approvals, setApprovals] = useState<PendingAgentApprovalRecord[]>([]);
  const [backups, setBackups] = useState<BackupSnapshotLogRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [notice, setNotice] = useState<string | null>(null);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [retainDaily, setRetainDaily] = useState(7);
  const [retainWeekly, setRetainWeekly] = useState(4);
  const [pendingBundle, setPendingBundle] = useState<Record<string, unknown> | null>(null);
  const [verifiedReport, setVerifiedReport] = useState<{
    format: string;
    schemaVersion: number;
    exportedAt: string;
    verifiedSha256: string;
    includesVaultMetadata: boolean;
    excludesSecrets: boolean;
    tableCounts: Record<string, number>;
    totalRows: number;
  } | null>(null);
  const bundleFileInputRef = useRef<HTMLInputElement | null>(null);

  const loadAll = async () => {
    setLoading(true);
    try {
      const [jRes, aRes, bRes] = await Promise.all([
        fetch('/api/scheduler/jobs'),
        fetch('/api/approvals'),
        fetch('/api/storage/backups'),
      ]);
      if (jRes.ok) {
        const d = await jRes.json();
        setJobs(d.jobs || []);
      }
      if (aRes.ok) {
        const d = await aRes.json();
        setApprovals(d.approvals || []);
      }
      if (bRes.ok) {
        const d = await bRes.json();
        setBackups(d.backups || []);
      }
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadAll();
  }, []);

  const handleRunJobNow = async (jobId: string) => {
    setBusyKey(`job:${jobId}`);
    try {
      const res = await fetch(`/api/scheduler/jobs/${jobId}/run-now`, { method: 'POST' });
      const data = await res.json();
      if (res.ok) {
        setJobs(data.jobs || []);
        setNotice(`Executed scheduled job: ${data.job?.resultSummary || 'completed'}`);
        onBoardChanged?.();
      } else {
        setNotice(data.error || 'Failed to execute scheduled job');
      }
    } finally {
      setBusyKey(null);
    }
  };

  const handleCancelJob = async (jobId: string) => {
    setBusyKey(`cancel:${jobId}`);
    try {
      const res = await fetch(`/api/scheduler/jobs/${jobId}/cancel`, { method: 'POST' });
      if (res.ok) {
        const data = await res.json();
        setJobs(data.jobs || []);
        setNotice('Scheduled hold job cancelled.');
      }
    } finally {
      setBusyKey(null);
    }
  };

  const handleDecideApproval = async (id: string, decision: 'approved' | 'rejected') => {
    setBusyKey(`app:${id}`);
    try {
      const res = await fetch(`/api/approvals/${id}/decide`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ decision, decidedBy: displayName || 'Workspace Owner' }),
      });
      if (res.ok) {
        const data = await res.json();
        setApprovals(data.approvals || []);
        setNotice(`Agent request ${decision}.`);
        onBoardChanged?.();
      }
    } finally {
      setBusyKey(null);
    }
  };

  const handleSimulateWebhook = async (eventType: 'pull_request' | 'issues') => {
    setBusyKey(`wh:${eventType}`);
    try {
      const res = await fetch('/api/webhooks/github/simulate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ eventType }),
      });
      const data = await res.json();
      if (res.ok) {
        setNotice(
          `HMAC-SHA256 verified (${data.signaturePreview}): ${data.summary} · ${data.triggeredCount} automation(s) triggered.`
        );
        onBoardChanged?.();
      } else {
        setNotice(data.error || 'Webhook verification failed');
      }
    } finally {
      setBusyKey(null);
    }
  };

  const handleCreateVerifiedBackup = async (retentionTier: 'daily' | 'weekly') => {
    setBusyKey(`bak:${retentionTier}`);
    try {
      const res = await fetch('/api/storage/backups/snapshot', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ destination: 'encrypted_vault', retentionTier }),
      });
      const data = await res.json();
      if (res.ok) {
        setBackups(data.backups || []);
        setNotice(
          `Created & verified ${retentionTier} encrypted backup (${data.backup?.sha256?.slice(0, 12)}…).`
        );
      }
    } finally {
      setBusyKey(null);
    }
  };

  const handleRotateBackups = async () => {
    setBusyKey('bak:rotate');
    try {
      const res = await fetch('/api/storage/backups/rotate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ retainDaily, retainWeekly }),
      });
      const data = await res.json();
      if (res.ok) {
        setBackups(data.backups || []);
        setNotice(`Backup retention applied: kept ${data.kept}, pruned ${data.pruned} old snapshot(s).`);
      }
    } finally {
      setBusyKey(null);
    }
  };

  const handleDownloadPortableBundle = async () => {
    setBusyKey('bak:export');
    try {
      const res = await fetch('/api/storage/export');
      const data = await res.json();
      if (!res.ok || !data.bundle) {
        setNotice(data.error || 'Failed to export encrypted portable backup.');
        return;
      }
      const bundle = data.bundle;
      const blob = new Blob([JSON.stringify(bundle, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `folio-portable-v2-${new Date().toISOString().slice(0, 10)}-${String(bundle.sha256 || '').slice(0, 8)}.folio.json`;
      a.click();
      URL.revokeObjectURL(url);
      setNotice(
        `Exported portable v2 encrypted backup (SHA-256 ${String(bundle.sha256 || '').slice(0, 12)}…) with manifest and vault metadata.`
      );
    } finally {
      setBusyKey(null);
    }
  };

  const handleVerifyUploadedBundle = async (file: File) => {
    setBusyKey('bak:verify');
    setVerifiedReport(null);
    setPendingBundle(null);
    try {
      const text = await file.text();
      const parsed = JSON.parse(text) as Record<string, unknown>;
      const res = await fetch('/api/storage/verify-bundle', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ bundle: parsed }),
      });
      const data = await res.json();
      if (!res.ok || !data.report) {
        setNotice(`Backup verification failed: ${data.error || 'Invalid or tampered bundle.'}`);
        return;
      }
      setPendingBundle(parsed);
      setVerifiedReport(data.report);
      setNotice(
        `Dry-run verified ${data.report.format}: ${data.report.totalRows} rows across tables · SHA-256 ${String(data.report.verifiedSha256).slice(0, 12)}…`
      );
    } catch {
      setNotice('Could not parse backup file as JSON.');
    } finally {
      setBusyKey(null);
    }
  };

  const handleRestoreVerifiedBundle = async () => {
    if (!pendingBundle) return;
    setBusyKey('bak:restore');
    try {
      const res = await fetch('/api/storage/import', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ bundle: pendingBundle }),
      });
      const data = await res.json();
      if (!res.ok || !data.result) {
        setNotice(`Restore failed: ${data.error || 'Unable to apply backup bundle.'}`);
        return;
      }
      setNotice(
        `Atomically restored ${data.result.totalRestored} rows (${data.result.restoredRecords} E2EE records, ${data.result.restoredCounts?.pageVersionSnapshots ?? 0} page snapshots) · SHA-256 ${String(data.result.verifiedSha256).slice(0, 12)}…`
      );
      setPendingBundle(null);
      setVerifiedReport(null);
      onBoardChanged?.();
      await loadAll();
    } finally {
      setBusyKey(null);
    }
  };

  const webhookUrl =
    typeof window !== 'undefined' ? `${window.location.origin}/api/webhooks/github` : '/api/webhooks/github';

  return (
    <div className="space-y-6">
      {notice && (
        <div className="flex items-center justify-between rounded-md border border-[#E9E9E7] bg-[#FBFBFA] px-3.5 py-2 text-xs text-[#37352F] dark:border-[#2F2F2F] dark:bg-[#202020] dark:text-[#E6E5E1]">
          <span>{notice}</span>
          <button type="button" onClick={() => setNotice(null)} className="text-[#787774]">
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {/* 1. Background Scheduler & Persistent Hold Queue */}
      <div className="rounded-lg border border-[#E9E9E7] bg-white p-4 dark:border-[#2F2F2F] dark:bg-[#1E1E1E]">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#E9E9E7] pb-3 dark:border-[#2F2F2F]">
          <div>
            <div className="flex items-center gap-2 text-xs font-semibold text-[#37352F] dark:text-[#E6E5E1]">
              <Clock className="h-4 w-4 text-[#2383E2]" />
              <span>Background Scheduler & Persistent Hold Queue ({jobs.length})</span>
            </div>
            <p className="mt-0.5 text-[11px] text-[#787774]">
              Delayed 6-hour Board Clerk holds and interval workflows persisted in SQLite and processed every 30s.
            </p>
          </div>
          <button
            type="button"
            onClick={() => void loadAll()}
            className="inline-flex items-center gap-1 rounded border border-[#E9E9E7] px-2.5 py-1 text-xs text-[#5C5A54] hover:bg-[#F7F6F3] dark:border-[#333] dark:text-[#A3A29E]"
          >
            <RefreshCw className="h-3 w-3" />
            Refresh
          </button>
        </div>

        <div className="mt-3 divide-y divide-[#E9E9E7] dark:divide-[#2F2F2F]">
          {loading ? (
            <div className="py-4 text-xs text-[#787774]">Loading queue...</div>
          ) : jobs.length === 0 ? (
            <div className="py-4 text-xs text-[#787774]">No queued workflow holds at this time.</div>
          ) : (
            jobs.map((job) => (
              <div key={job.id} className="flex flex-wrap items-center justify-between gap-3 py-2.5 text-xs">
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <span
                      className={`font-mono text-[10px] font-semibold uppercase ${
                        job.status === 'queued'
                          ? 'text-[#D9730D]'
                          : job.status === 'completed'
                            ? 'text-[#0F7B6C]'
                            : 'text-[#787774]'
                      }`}
                    >
                      {job.status}
                    </span>
                    <span className="font-medium text-[#37352F] dark:text-[#E6E5E1]">{job.ruleName}</span>
                    <span className="text-[11px] text-[#787774]">· {job.jobType}</span>
                  </div>
                  <div className="mt-0.5 text-[11px] text-[#787774]">
                    Scheduled: {new Date(job.runAt).toLocaleString()} · {job.resultSummary}
                  </div>
                </div>
                {job.status === 'queued' && (
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      disabled={busyKey === `job:${job.id}`}
                      onClick={() => void handleRunJobNow(job.id)}
                      className="inline-flex items-center gap-1 rounded bg-[#37352F] px-2.5 py-1 text-[11px] font-medium text-white dark:bg-[#E6E5E1] dark:text-[#191919]"
                    >
                      <Play className="h-3 w-3" />
                      Run Now
                    </button>
                    <button
                      type="button"
                      disabled={busyKey === `cancel:${job.id}`}
                      onClick={() => void handleCancelJob(job.id)}
                      className="rounded border border-[#E9E9E7] px-2 py-1 text-[11px] text-[#787774] hover:text-[#E03E3E] dark:border-[#333]"
                    >
                      Cancel
                    </button>
                  </div>
                )}
              </div>
            ))
          )}
        </div>
      </div>

      {/* 2. Human-in-the-Loop Agent Approval Queue */}
      <div className="rounded-lg border border-[#E9E9E7] bg-white p-4 dark:border-[#2F2F2F] dark:bg-[#1E1E1E]">
        <div className="flex items-center gap-2 border-b border-[#E9E9E7] pb-3 dark:border-[#2F2F2F]">
          <ShieldCheck className="h-4 w-4 text-[#0F7B6C]" />
          <div>
            <div className="text-xs font-semibold text-[#37352F] dark:text-[#E6E5E1]">
              Human-in-the-Loop Agent Approval Queue ({approvals.filter((a) => a.status === 'pending').length} pending)
            </div>
            <p className="text-[11px] text-[#787774]">
              High-impact MCP calls paused by per-client guardrails wait here for your explicit Approve or Reject.
            </p>
          </div>
        </div>
        <div className="mt-3 divide-y divide-[#E9E9E7] dark:divide-[#2F2F2F]">
          {approvals.length === 0 ? (
            <div className="py-4 text-xs text-[#787774]">
              No pending agent approvals. When an OAuth agent requests a destructive action (e.g. Board Clerk execute or archive), it appears here.
            </div>
          ) : (
            approvals.map((item) => (
              <div key={item.id} className="flex flex-wrap items-center justify-between gap-3 py-2.5 text-xs">
                <div>
                  <div className="flex items-center gap-2">
                    <span className="font-mono text-[10px] font-semibold uppercase text-[#D9730D]">
                      {item.status}
                    </span>
                    <span className="font-medium text-[#37352F] dark:text-[#E6E5E1]">
                      {item.clientName} ({item.providerType})
                    </span>
                    <span className="font-mono text-[11px] text-[#2383E2]">{item.actionType}</span>
                  </div>
                  <div className="mt-0.5 text-[11px] text-[#787774]">{item.targetSummary}</div>
                </div>
                {item.status === 'pending' ? (
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      disabled={busyKey === `app:${item.id}`}
                      onClick={() => void handleDecideApproval(item.id, 'approved')}
                      className="inline-flex items-center gap-1 rounded bg-[#0F7B6C] px-2.5 py-1 text-[11px] font-medium text-white"
                    >
                      <Check className="h-3 w-3" />
                      Approve
                    </button>
                    <button
                      type="button"
                      disabled={busyKey === `app:${item.id}`}
                      onClick={() => void handleDecideApproval(item.id, 'rejected')}
                      className="rounded border border-[#E9E9E7] px-2.5 py-1 text-[11px] text-[#E03E3E] dark:border-[#333]"
                    >
                      Reject
                    </button>
                  </div>
                ) : (
                  <span className="text-[11px] text-[#787774]">
                    {item.status} by {item.decidedBy}
                  </span>
                )}
              </div>
            ))
          )}
        </div>
      </div>

      {/* 3. Inbound GitHub HMAC-SHA256 Webhook Receiver & Simulator */}
      <div className="rounded-lg border border-[#E9E9E7] bg-white p-4 dark:border-[#2F2F2F] dark:bg-[#1E1E1E]">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#E9E9E7] pb-3 dark:border-[#2F2F2F]">
          <div>
            <div className="flex items-center gap-2 text-xs font-semibold text-[#37352F] dark:text-[#E6E5E1]">
              <Webhook className="h-4 w-4 text-[#9065B0]" />
              <span>Inbound GitHub Webhook Receiver (HMAC-SHA256 Verified)</span>
            </div>
            <p className="mt-0.5 text-[11px] text-[#787774]">
              Endpoint: <code className="font-mono text-[#37352F] dark:text-[#E6E5E1]">{webhookUrl}</code> · Verifies{' '}
              <code className="font-mono">X-Hub-Signature-256</code> with constant-time comparison before triggering automations.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={busyKey === 'wh:pull_request'}
              onClick={() => void handleSimulateWebhook('pull_request')}
              className="rounded-md bg-[#37352F] px-2.5 py-1.5 text-xs font-medium text-white dark:bg-[#E6E5E1] dark:text-[#191919]"
            >
              Test Signed PR Merge
            </button>
            <button
              type="button"
              disabled={busyKey === 'wh:issues'}
              onClick={() => void handleSimulateWebhook('issues')}
              className="rounded-md border border-[#E9E9E7] px-2.5 py-1.5 text-xs font-medium text-[#37352F] hover:bg-[#F7F6F3] dark:border-[#333] dark:text-[#E6E5E1]"
            >
              Test Signed Issue
            </button>
          </div>
        </div>
        <p className="mt-2.5 text-xs text-[#5C5A54] dark:text-[#A3A29E]">
          Store <code className="font-mono">GITHUB_WEBHOOK_SECRET</code> in your Encrypted Secrets Vault (or per-connector
          webhook secret). Unsigned or tampered webhook requests automatically receive HTTP 401.
        </p>
      </div>

      {/* 4. Encrypted Backup Rotation & SHA-256 Integrity Verification */}
      <div className="rounded-lg border border-[#E9E9E7] bg-white p-4 dark:border-[#2F2F2F] dark:bg-[#1E1E1E]">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#E9E9E7] pb-3 dark:border-[#2F2F2F]">
          <div>
            <div className="flex items-center gap-2 text-xs font-semibold text-[#37352F] dark:text-[#E6E5E1]">
              <HardDrive className="h-4 w-4 text-[#0F7B6C]" />
              <span>Encrypted Backup Rotation & SHA-256 Integrity Log ({backups.length})</span>
            </div>
            <p className="mt-0.5 text-[11px] text-[#787774]">
              Every snapshot is AES-256-GCM encrypted, dry-run decrypted to confirm integrity, and pruned by daily/weekly policy.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              data-testid="backup-export-v2-btn"
              disabled={busyKey === 'bak:export'}
              onClick={() => void handleDownloadPortableBundle()}
              className="inline-flex items-center gap-1.5 rounded-md border border-[#E9E9E7] px-2.5 py-1.5 text-xs font-medium text-[#37352F] hover:bg-[#F7F6F3] dark:border-[#333] dark:text-[#E6E5E1] dark:hover:bg-[#252525]"
            >
              <Download className="h-3.5 w-3.5" />
              Export Portable v2 (.json)
            </button>
            <input
              ref={bundleFileInputRef}
              type="file"
              accept=".json,.enc"
              className="hidden"
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) void handleVerifyUploadedBundle(f);
                e.target.value = '';
              }}
            />
            <button
              type="button"
              data-testid="backup-verify-upload-btn"
              disabled={busyKey === 'bak:verify'}
              onClick={() => bundleFileInputRef.current?.click()}
              className="inline-flex items-center gap-1.5 rounded-md border border-[#E9E9E7] px-2.5 py-1.5 text-xs font-medium text-[#37352F] hover:bg-[#F7F6F3] dark:border-[#333] dark:text-[#E6E5E1] dark:hover:bg-[#252525]"
            >
              <Upload className="h-3.5 w-3.5" />
              Verify &amp; Restore File
            </button>
            <button
              type="button"
              disabled={busyKey === 'bak:daily'}
              onClick={() => void handleCreateVerifiedBackup('daily')}
              className="rounded-md bg-[#37352F] px-2.5 py-1.5 text-xs font-medium text-white dark:bg-[#E6E5E1] dark:text-[#191919]"
            >
              Create & Verify Daily Backup
            </button>
            <div className="flex items-center gap-1 text-[11px] text-[#787774]">
              <span>Keep D:</span>
              <input
                type="number"
                min={1}
                max={90}
                value={retainDaily}
                onChange={(e) => setRetainDaily(Number(e.target.value) || 7)}
                className="w-12 rounded border border-[#E9E9E7] px-1.5 py-1 font-mono text-xs dark:border-[#333] dark:bg-[#191919]"
              />
              <span>W:</span>
              <input
                type="number"
                min={1}
                max={52}
                value={retainWeekly}
                onChange={(e) => setRetainWeekly(Number(e.target.value) || 4)}
                className="w-12 rounded border border-[#E9E9E7] px-1.5 py-1 font-mono text-xs dark:border-[#333] dark:bg-[#191919]"
              />
              <button
                type="button"
                disabled={busyKey === 'bak:rotate'}
                onClick={() => void handleRotateBackups()}
                className="rounded border border-[#E9E9E7] px-2 py-1 text-xs font-medium text-[#37352F] hover:bg-[#F7F6F3] dark:border-[#333] dark:text-[#E6E5E1]"
              >
                Apply Rotation
              </button>
            </div>
          </div>
        </div>

        {verifiedReport && (
          <div
            data-testid="backup-verified-manifest"
            className="mt-3 rounded-md border border-[#0F7B6C]/30 bg-[#0F7B6C]/5 p-3 text-xs dark:border-[#4DAA95]/30 dark:bg-[#0F7B6C]/10"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 font-medium text-[#0F7B6C] dark:text-[#4DAA95]">
                <FileCheck2 className="h-4 w-4" />
                <span>
                  Verified {verifiedReport.format} · {verifiedReport.totalRows} portable rows · SHA-256{' '}
                  <code className="font-mono">{verifiedReport.verifiedSha256.slice(0, 14)}…</code>
                </span>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  data-testid="backup-apply-restore-btn"
                  disabled={busyKey === 'bak:restore'}
                  onClick={() => void handleRestoreVerifiedBundle()}
                  className="inline-flex items-center gap-1 rounded-md bg-[#0F7B6C] px-2.5 py-1 text-xs font-medium text-white hover:bg-[#0c6659] disabled:opacity-50"
                >
                  <RotateCcw className="h-3.5 w-3.5" />
                  {busyKey === 'bak:restore' ? 'Restoring...' : 'Apply Atomic Restore'}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setVerifiedReport(null);
                    setPendingBundle(null);
                  }}
                  className="rounded px-2 py-1 text-xs text-[#787774] hover:bg-black/5"
                >
                  Dismiss
                </button>
              </div>
            </div>
            <div className="mt-1.5 flex flex-wrap gap-x-3 gap-y-1 font-mono text-[10.5px] text-[#5C5A54] dark:text-[#A3A29E]">
              <span>Vault metadata: {verifiedReport.includesVaultMetadata ? 'included' : 'none'}</span>
              <span>Server secrets: excluded</span>
              {Object.entries(verifiedReport.tableCounts)
                .filter(([, count]) => count > 0)
                .map(([tbl, count]) => (
                  <span key={tbl}>
                    {tbl}: {count}
                  </span>
                ))}
            </div>
          </div>
        )}

        <div className="mt-3 divide-y divide-[#E9E9E7] dark:divide-[#2F2F2F]">
          {backups.length === 0 ? (
            <div className="py-4 text-xs text-[#787774]">
              No backup logs recorded yet. Click "Create & Verify Daily Backup" to generate a SHA-256 verified snapshot.
            </div>
          ) : (
            backups.map((b) => (
              <div key={b.id} className="flex flex-wrap items-center justify-between gap-2 py-2 text-xs">
                <div className="flex items-center gap-2">
                  <CheckCircle2 className={`h-3.5 w-3.5 ${b.verifiedOk ? 'text-[#0F7B6C]' : 'text-[#E03E3E]'}`} />
                  <span className="font-mono text-[#37352F] dark:text-[#E6E5E1]">{b.fileName}</span>
                  <span className="text-[11px] text-[#787774]">· {b.retentionTier}</span>
                </div>
                <div className="font-mono text-[11px] text-[#787774]">
                  {(b.byteSize / 1024).toFixed(1)} KB · SHA-256 {b.sha256.slice(0, 12)} ·{' '}
                  {new Date(b.createdAt).toLocaleString()}
                </div>
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  );
};
