import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowUpCircle,
  CheckCircle2,
  Copy,
  Download,
  HardDriveDownload,
  KeyRound,
  Loader2,
  RefreshCw,
  ShieldCheck,
  Upload,
  Wifi,
  WifiOff,
  X,
} from 'lucide-react';
import { generateSelfHostedDockerComposeYaml } from '../lib/selfHostedReleaseEngine';

export interface ClientUpdateStatusDto {
  installedVersion: string;
  publicDemoMode: boolean;
  updateFeedConfigured: boolean;
  updateFeedUrl: string;
  connectivity: 'online' | 'offline' | 'unconfigured';
  latestVersion: string | null;
  updateAvailable: boolean;
  releaseNotes: string | null;
  latestSha256: string | null;
  licensed: boolean;
  licensePreview: string | null;
  stagedUpdate: {
    targetVersion: string;
    bundleSha256: string;
    fileCount: number;
    backupPath: string | null;
    stagedDir: string;
    stagedAt: string;
    sourceLabel: 'online_auto' | 'manual_upload';
  } | null;
  envReadiness: {
    geminiConfigured: boolean;
    emailConfigured: boolean;
    stripeConfigured: boolean;
    githubBrokerConfigured: boolean;
  };
}

interface SelfHostedUpdateModalProps {
  isOpen: boolean;
  initialTab?: 'updates' | 'license' | 'setup';
  authToken: string | null;
  isAuthenticated: boolean;
  onClose: () => void;
  onStatusUpdated?: (status: ClientUpdateStatusDto) => void;
  onDownloadPortableExport?: () => void;
}

export function SelfHostedUpdateModal({
  isOpen,
  initialTab = 'updates',
  authToken,
  isAuthenticated,
  onClose,
  onStatusUpdated,
  onDownloadPortableExport,
}: SelfHostedUpdateModalProps) {
  const [activeTab, setActiveTab] = useState<'updates' | 'license' | 'setup'>(initialTab);
  const [status, setStatus] = useState<ClientUpdateStatusDto | null>(null);
  const [loading, setLoading] = useState(false);
  const [checking, setChecking] = useState(false);
  const [applyingOnline, setApplyingOnline] = useState(false);
  const [uploadingManual, setUploadingManual] = useState(false);
  const [licenseInput, setLicenseInput] = useState('');
  const [savingLicense, setSavingLicense] = useState(false);
  const [copiedCompose, setCopiedCompose] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (isOpen) {
      setActiveTab(initialTab);
      setError(null);
      setNotice(null);
    }
  }, [initialTab, isOpen]);

  const authHeaders = useCallback((): Record<string, string> => {
    const h: Record<string, string> = { 'Content-Type': 'application/json' };
    if (authToken) h.Authorization = `Bearer ${authToken}`;
    return h;
  }, [authToken]);

  const fetchStatus = useCallback(
    async (forceCheck = false) => {
      if (forceCheck) setChecking(true);
      else setLoading(true);
      setError(null);
      try {
        const resp = await fetch(
          forceCheck ? '/api/system/update/check' : '/api/system/update/status',
          {
            method: forceCheck ? 'POST' : 'GET',
            credentials: 'same-origin',
            headers: authToken ? { Authorization: `Bearer ${authToken}` } : {},
          }
        );
        const data = (await resp.json().catch(() => ({}))) as ClientUpdateStatusDto & {
          error?: string;
        };
        if (!resp.ok) {
          setError(data.error || 'Could not inspect update status.');
          return;
        }
        setStatus(data);
        onStatusUpdated?.(data);
        if (forceCheck) {
          setNotice(
            data.updateAvailable && data.latestVersion
              ? `Update v${data.latestVersion} is ready to install.`
              : data.connectivity === 'offline'
                ? 'No internet connection to update server — manual .tar.gz upload is ready below.'
                : data.connectivity === 'unconfigured'
                  ? 'Running in standalone mode — upload any downloaded .tar.gz release below or set FOLIO_UPDATE_FEED_URL.'
                  : `You are running the latest version (v${data.installedVersion}).`
          );
        }
      } catch {
        setError('Could not reach local update service.');
      } finally {
        setLoading(false);
        setChecking(false);
      }
    },
    [authToken, onStatusUpdated]
  );

  useEffect(() => {
    if (!isOpen) return;
    void fetchStatus(false);
  }, [isOpen, fetchStatus]);

  if (!isOpen) return null;

  const handleApplyOnlineUpdate = async () => {
    setError(null);
    setNotice(null);
    setApplyingOnline(true);
    try {
      const resp = await fetch('/api/system/update/apply-online', {
        method: 'POST',
        credentials: 'same-origin',
        headers: authHeaders(),
      });
      const data = (await resp.json().catch(() => ({}))) as {
        ok?: boolean;
        error?: string;
        record?: ClientUpdateStatusDto['stagedUpdate'];
      };
      if (!resp.ok || !data.ok || !data.record) {
        setError(data.error || 'Automatic update could not be staged.');
        return;
      }
      setNotice(
        `Update v${data.record.targetVersion} verified (SHA-256 ${data.record.bundleSha256.slice(0, 12)}…), SQLite backed up, and ${data.record.fileCount} files staged cleanly. Restart your Folio container/process to activate.`
      );
      await fetchStatus(false);
    } catch {
      setError('Network error while downloading update.');
    } finally {
      setApplyingOnline(false);
    }
  };

  const handleManualFileChosen = async (file: File | null) => {
    if (!file) return;
    setError(null);
    setNotice(null);
    if (file.size > 30 * 1024 * 1024) {
      setError('Update bundle must be smaller than 30 MB.');
      return;
    }
    setUploadingManual(true);
    try {
      const buf = await file.arrayBuffer();
      const bytes = new Uint8Array(buf);
      let binary = '';
      const chunkSize = 0x8000;
      for (let i = 0; i < bytes.length; i += chunkSize) {
        binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
      }
      const base64Payload = btoa(binary);

      const resp = await fetch('/api/system/update/upload-manual', {
        method: 'POST',
        credentials: 'same-origin',
        headers: authHeaders(),
        body: JSON.stringify({
          fileName: file.name,
          base64Payload,
        }),
      });
      const data = (await resp.json().catch(() => ({}))) as {
        ok?: boolean;
        error?: string;
        record?: ClientUpdateStatusDto['stagedUpdate'];
      };
      if (!resp.ok || !data.ok || !data.record) {
        setError(data.error || 'Manual update verification failed.');
        return;
      }
      setNotice(
        `Manual update v${data.record.targetVersion} verified offline (SHA-256 ${data.record.bundleSha256.slice(0, 12)}…), SQLite database backed up, and ${data.record.fileCount} files staged. Restart Folio to finish applying.`
      );
      await fetchStatus(false);
    } catch {
      setError('Could not read or upload the .tar.gz update package.');
    } finally {
      setUploadingManual(false);
    }
  };

  const handleSaveLicense = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setNotice(null);
    if (!licenseInput.trim()) {
      setError('Paste your FOLIO-SOV-... license key first.');
      return;
    }
    setSavingLicense(true);
    try {
      const resp = await fetch('/api/system/update/license', {
        method: 'POST',
        credentials: 'same-origin',
        headers: authHeaders(),
        body: JSON.stringify({ licenseKey: licenseInput.trim() }),
      });
      const data = (await resp.json().catch(() => ({}))) as {
        ok?: boolean;
        preview?: string;
        error?: string;
      };
      if (!resp.ok || !data.ok) {
        setError(data.error || 'License verification failed.');
        return;
      }
      setLicenseInput('');
      setNotice(`Perpetual license activated (${data.preview}). Automatic online updates are unlocked.`);
      await fetchStatus(false);
    } catch {
      setError('Could not save license key.');
    } finally {
      setSavingLicense(false);
    }
  };

  const composeText = generateSelfHostedDockerComposeYaml({
    updateFeedUrl:
      status?.updateFeedUrl ||
      (typeof window !== 'undefined' ? window.location.origin : 'https://updates.folio.local'),
  });

  const handleCopyCompose = () => {
    navigator.clipboard?.writeText(composeText).catch(() => {});
    setCopiedCompose(true);
    setTimeout(() => setCopiedCompose(false), 2000);
  };

  const handleDownloadCompose = () => {
    const blob = new Blob([composeText], { type: 'text/yaml;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'docker-compose.yml';
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-[2px]"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Self-Hosted Updates, License and Setup"
        data-testid="self-hosted-update-modal"
        onClick={(e) => e.stopPropagation()}
        className="flex max-h-[88vh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border border-black/[0.1] bg-white text-[#2C2B28] shadow-2xl dark:border-white/[0.12] dark:bg-[#1E1E1D] dark:text-[#ECEBE7]"
      >
        {/* Header */}
        <div className="flex items-start justify-between gap-3 border-b border-black/[0.08] px-5 py-4 dark:border-white/[0.09]">
          <div className="flex items-center gap-2.5">
            <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-[#0F7B6C]/12 text-[#0F7B6C] dark:bg-[#0F7B6C]/20 dark:text-[#4DAB9A]">
              <ArrowUpCircle className="h-4 w-4" />
            </span>
            <div>
              <h2 className="text-sm font-semibold text-[#2C2B28] dark:text-white">
                Updates, Perpetual License &amp; Self-Hosted Setup
              </h2>
              <p className="text-xs text-[#6E6C66] dark:text-[#9E9D98]">
                Installed v{status?.installedVersion || '1.4.0'} · Auto-update online or install .tar.gz updates offline
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close updates and setup modal"
            className="rounded-lg p-1.5 text-[#787774] hover:bg-black/[0.05] dark:hover:bg-white/[0.08]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Segmented Tabs */}
        <div className="border-b border-black/[0.07] px-5 py-2.5 dark:border-white/[0.08]">
          <div
            role="tablist"
            aria-label="Self-hosted administration sections"
            className="grid grid-cols-3 gap-1 rounded-xl bg-black/[0.05] p-1 dark:bg-white/[0.07]"
          >
            {(
              [
                { id: 'updates', label: 'Software Updates' },
                { id: 'license', label: 'License Key' },
                { id: 'setup', label: 'Docker & Backup' },
              ] as const
            ).map((t) => (
              <button
                key={t.id}
                type="button"
                role="tab"
                data-testid={`selfhost-tab-${t.id}`}
                aria-selected={activeTab === t.id}
                onClick={() => {
                  setActiveTab(t.id);
                  setError(null);
                  setNotice(null);
                }}
                className={`rounded-lg py-1.5 text-xs font-semibold transition-colors ${
                  activeTab === t.id
                    ? 'bg-white text-[#2C2B28] shadow-2xs dark:bg-[#2C2C2A] dark:text-white'
                    : 'text-[#6E6C66] hover:text-[#2C2B28] dark:text-[#A3A29D] dark:hover:text-white'
                }`}
              >
                {t.label}
              </button>
            ))}
          </div>
        </div>

        {/* Body */}
        <div className="flex-1 space-y-4 overflow-y-auto p-5">
          {loading && !status && (
            <div className="flex items-center gap-2 text-xs text-[#6E6C66]">
              <Loader2 className="h-4 w-4 animate-spin" />
              <span>Checking local Folio instance…</span>
            </div>
          )}

          {notice && (
            <div
              role="status"
              data-testid="selfhost-update-notice"
              className="flex items-start gap-2 rounded-xl border border-[#0F7B6C]/30 bg-[#0F7B6C]/[0.08] px-3.5 py-2.5 text-xs text-[#0F7B6C] dark:text-[#4DAB9A]"
            >
              <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />
              <span>{notice}</span>
            </div>
          )}

          {error && (
            <div
              role="alert"
              data-testid="selfhost-update-error"
              className="flex items-start gap-2 rounded-xl border border-red-500/30 bg-red-500/[0.08] px-3.5 py-2.5 text-xs text-red-700 dark:text-red-300"
            >
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
              <span>{error}</span>
            </div>
          )}

          {activeTab === 'updates' && (
            <div className="space-y-4">
              {/* 1. Online Auto-Update Card */}
              <div className="rounded-xl border border-black/[0.08] bg-[#F9F9F7] p-4 dark:border-white/[0.09] dark:bg-[#252523]">
                <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-center">
                  <div className="space-y-1">
                    <div className="flex items-center gap-2 text-xs font-semibold">
                      {status?.connectivity === 'online' ? (
                        <Wifi className="h-3.5 w-3.5 text-[#0F7B6C] dark:text-[#4DAB9A]" />
                      ) : (
                        <WifiOff className="h-3.5 w-3.5 text-amber-600 dark:text-amber-400" />
                      )}
                      <span>
                        {status?.updateAvailable && status.latestVersion
                          ? `Update v${status.latestVersion} Available`
                          : status?.connectivity === 'online'
                            ? `Up to Date (v${status.installedVersion})`
                            : status?.connectivity === 'offline'
                              ? 'Offline Mode — Cannot Reach Update Server'
                              : `Standalone Mode (v${status?.installedVersion || '1.4.0'})`}
                      </span>
                    </div>
                    <p className="text-xs leading-relaxed text-[#6E6C66] dark:text-[#A8A7A2]">
                      {status?.updateAvailable && status.releaseNotes
                        ? status.releaseNotes
                        : 'When connected to the internet, Folio checks your release feed and backs up SQLite automatically before staging any update.'}
                    </p>
                  </div>

                  <div className="flex shrink-0 items-center gap-2">
                    <button
                      type="button"
                      data-testid="selfhost-check-updates-btn"
                      disabled={checking}
                      onClick={() => void fetchStatus(true)}
                      className="inline-flex h-8.5 items-center gap-1.5 rounded-lg border border-black/[0.12] bg-white px-3 text-xs font-medium text-[#2C2B28] hover:bg-black/[0.03] disabled:opacity-50 dark:border-white/[0.14] dark:bg-[#1E1E1D] dark:text-white"
                    >
                      <RefreshCw className={`h-3.5 w-3.5 ${checking ? 'animate-spin' : ''}`} />
                      <span>{checking ? 'Checking…' : 'Check Now'}</span>
                    </button>

                    {status?.updateAvailable && (
                      <button
                        type="button"
                        data-testid="selfhost-apply-online-btn"
                        disabled={applyingOnline || !isAuthenticated}
                        onClick={() => void handleApplyOnlineUpdate()}
                        className="inline-flex h-8.5 items-center gap-1.5 rounded-lg bg-[#0F7B6C] px-3.5 text-xs font-semibold text-white hover:bg-[#0B6256] disabled:opacity-50"
                      >
                        {applyingOnline ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        ) : (
                          <HardDriveDownload className="h-3.5 w-3.5" />
                        )}
                        <span>{applyingOnline ? 'Updating…' : 'Click to Update'}</span>
                      </button>
                    )}
                  </div>
                </div>
              </div>

              {/* 2. Offline / Air-Gapped Manual .tar.gz Upload */}
              <div className="rounded-xl border border-black/[0.08] p-4 dark:border-white/[0.09]">
                <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-center">
                  <div className="space-y-1">
                    <div className="text-xs font-semibold text-[#2C2B28] dark:text-white">
                      Offline or Manual Update (.tar.gz)
                    </div>
                    <p className="text-xs leading-relaxed text-[#6E6C66] dark:text-[#A8A7A2]">
                      Running on a private LAN or laptop without update-server access? Download a release bundle on any device and upload it here. Folio verifies its SHA-256 checksum and backs up <code className="font-mono">folio.db</code> before staging.
                    </p>
                  </div>

                  <div className="shrink-0">
                    <input
                      ref={fileInputRef}
                      data-testid="selfhost-manual-tar-input"
                      type="file"
                      accept=".tar.gz,.tgz,application/gzip"
                      className="hidden"
                      onChange={(e) => {
                        const f = e.target.files?.[0] ?? null;
                        void handleManualFileChosen(f);
                        e.target.value = '';
                      }}
                    />
                    <button
                      type="button"
                      data-testid="selfhost-upload-manual-btn"
                      disabled={uploadingManual || !isAuthenticated}
                      onClick={() => fileInputRef.current?.click()}
                      className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-[#2C2B28] px-3.5 text-xs font-semibold text-white hover:bg-black disabled:opacity-50 dark:bg-white dark:text-[#191919] dark:hover:bg-neutral-200"
                    >
                      {uploadingManual ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <Upload className="h-3.5 w-3.5" />
                      )}
                      <span>
                        {uploadingManual ? 'Verifying Bundle…' : 'Upload Update (.tar.gz)'}
                      </span>
                    </button>
                  </div>
                </div>

                {!isAuthenticated && (
                  <p className="mt-2.5 text-[11px] text-amber-700 dark:text-amber-300">
                    Sign in as the instance owner to apply automatic or manual updates.
                  </p>
                )}
              </div>

              {/* 3. Staged Update Receipt */}
              {status?.stagedUpdate && (
                <div
                  data-testid="selfhost-staged-update-card"
                  className="rounded-xl border border-[#2383E2]/30 bg-[#2383E2]/[0.06] p-3.5 text-xs"
                >
                  <div className="font-semibold text-[#2383E2] dark:text-[#68B5F8]">
                    Staged Update Ready: v{status.stagedUpdate.targetVersion} ({status.stagedUpdate.fileCount} verified files)
                  </div>
                  <div className="mt-1 font-mono text-[11px] tabular-nums text-[#5A5852] dark:text-[#B4B3AE]">
                    SHA-256: {status.stagedUpdate.bundleSha256.slice(0, 24)}… · Source:{' '}
                    {status.stagedUpdate.sourceLabel === 'online_auto'
                      ? 'Automatic Online Pull'
                      : 'Manual Offline Upload'}
                  </div>
                  {status.stagedUpdate.backupPath && (
                    <div className="mt-1 font-mono text-[11px] text-[#0F7B6C] dark:text-[#4DAB9A]">
                      SQLite safety backup saved: {status.stagedUpdate.backupPath}
                    </div>
                  )}
                </div>
              )}
            </div>
          )}

          {activeTab === 'license' && (
            <div className="space-y-4">
              <div className="rounded-xl border border-black/[0.08] bg-[#F9F9F7] p-4 dark:border-white/[0.09] dark:bg-[#252523]">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 text-xs font-semibold">
                    <ShieldCheck className="h-4 w-4 text-[#0F7B6C] dark:text-[#4DAB9A]" />
                    <span>
                      {status?.licensed
                        ? `Perpetual License Active (${status.licensePreview})`
                        : 'No License Key Saved Yet'}
                    </span>
                  </div>
                  <span className="font-mono text-[11px] text-[#6E6C66] dark:text-[#A8A7A2]">
                    Unlimited BYO AI Keys
                  </span>
                </div>
                <p className="mt-1.5 text-xs leading-relaxed text-[#6E6C66] dark:text-[#A8A7A2]">
                  Your perpetual <code className="font-mono">FOLIO-SOV-…</code> key authenticates automatic 1-click updates from the Folio release server without ever exposing private repository credentials.
                </p>
              </div>

              <form onSubmit={handleSaveLicense} className="space-y-3">
                <div>
                  <label
                    htmlFor="selfhost-license-input"
                    className="mb-1 block text-xs font-semibold text-[#2C2B28] dark:text-white"
                  >
                    Activate Perpetual License Key
                  </label>
                  <input
                    id="selfhost-license-input"
                    data-testid="selfhost-license-input"
                    type="text"
                    value={licenseInput}
                    onChange={(e) => setLicenseInput(e.target.value)}
                    placeholder="FOLIO-SOV-..."
                    className="h-10 w-full rounded-lg border border-black/[0.14] bg-transparent px-3 font-mono text-xs outline-none focus:border-[#2383E2] dark:border-white/[0.16]"
                  />
                </div>
                <button
                  type="submit"
                  data-testid="selfhost-activate-license-btn"
                  disabled={savingLicense || !isAuthenticated}
                  className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-[#0F7B6C] px-4 text-xs font-semibold text-white hover:bg-[#0B6256] disabled:opacity-50"
                >
                  <KeyRound className="h-3.5 w-3.5" />
                  <span>{savingLicense ? 'Verifying…' : 'Save & Activate License'}</span>
                </button>
              </form>
            </div>
          )}

          {activeTab === 'setup' && (
            <div className="space-y-4">
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                <div className="rounded-xl border border-black/[0.08] p-3 text-xs dark:border-white/[0.09]">
                  <div className="font-semibold">AI Provider (BYO Key)</div>
                  <div className="mt-1 font-mono text-[11px] text-[#0F7B6C] dark:text-[#4DAB9A]">
                    {status?.envReadiness.geminiConfigured
                      ? 'GEMINI_API_KEY configured'
                      : 'Optional — set GEMINI_API_KEY or Ollama'}
                  </div>
                </div>
                <div className="rounded-xl border border-black/[0.08] p-3 text-xs dark:border-white/[0.09]">
                  <div className="font-semibold">Outbound Email Alerts</div>
                  <div className="mt-1 font-mono text-[11px] text-[#6E6C66] dark:text-[#A8A7A2]">
                    {status?.envReadiness.emailConfigured
                      ? 'RESEND_API_KEY configured'
                      : 'Optional — set RESEND_API_KEY'}
                  </div>
                </div>
              </div>

              <div className="rounded-xl border border-black/[0.08] bg-[#F9F9F7] p-3.5 dark:border-white/[0.09] dark:bg-[#161615]">
                <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs font-semibold">
                    1-Command <code className="font-mono">docker-compose.yml</code>
                  </span>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={handleCopyCompose}
                      className="inline-flex items-center gap-1 rounded-md border border-black/[0.12] bg-white px-2.5 py-1 text-[11px] font-medium hover:bg-black/[0.03] dark:border-white/[0.14] dark:bg-[#252524]"
                    >
                      <Copy className="h-3 w-3" />
                      <span>{copiedCompose ? 'Copied' : 'Copy'}</span>
                    </button>
                    <button
                      type="button"
                      onClick={handleDownloadCompose}
                      className="inline-flex items-center gap-1 rounded-md bg-[#2383E2] px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-[#1B6EC2]"
                    >
                      <Download className="h-3 w-3" />
                      <span>Download</span>
                    </button>
                  </div>
                </div>
                <pre className="max-h-44 overflow-auto rounded-lg bg-black/[0.04] p-2.5 font-mono text-[10.5px] leading-relaxed dark:bg-black/40">
                  {composeText}
                </pre>
              </div>

              {onDownloadPortableExport && (
                <div className="flex items-center justify-between gap-3 rounded-xl border border-black/[0.08] p-3.5 text-xs dark:border-white/[0.09]">
                  <div>
                    <div className="font-semibold">1-Click Full Portable Backup</div>
                    <div className="text-[11.5px] text-[#6E6C66] dark:text-[#A8A7A2]">
                      Export every page, database, and schedule with a SHA-256 manifest anytime.
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={onDownloadPortableExport}
                    className="shrink-0 rounded-lg border border-black/[0.14] px-3 py-1.5 text-xs font-semibold hover:bg-black/[0.04] dark:border-white/[0.16] dark:hover:bg-white/[0.06]"
                  >
                    Export Backup (.json)
                  </button>
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
