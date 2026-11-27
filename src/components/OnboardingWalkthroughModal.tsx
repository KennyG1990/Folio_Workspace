import React, { useEffect, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  Check,
  CheckCircle2,
  Circle,
  Cloud,
  Database,
  GitBranch,
  KeyRound,
  Layers,
  Lock,
  Network,
  ShieldCheck,
  Sparkles,
  X,
} from 'lucide-react';
import type { GuideTargetDestination } from './GuideHubView';

interface OnboardingWalkthroughModalProps {
  isOpen: boolean;
  onClose: () => void;
  onNavigate: (dest: GuideTargetDestination) => void;
}

interface LiveChecklistStatus {
  githubConnected: boolean;
  driveConfigured: boolean;
  antigravityConnected: boolean;
  adminLockEnabled: boolean;
  externalDbCount: number;
}

const STORAGE_KEY = 'folio_onboarding_completed_steps_v1';

interface WalkthroughStep {
  id: string;
  number: number;
  title: string;
  subtitle: string;
  icon: React.ReactNode;
  summary: string;
  highlights: Array<{ heading: string; detail: string }>;
  setupSteps: string[];
  securityNote: string;
  actionLabel: string;
  destination: GuideTargetDestination;
  secondaryActionLabel?: string;
  secondaryDestination?: GuideTargetDestination;
}

const STEPS: WalkthroughStep[] = [
  {
    id: 'workspace-core',
    number: 1,
    title: 'Welcome to Folio — Local-First Docs, Databases & Agent Board',
    subtitle: 'Instant local-first block editing, connected databases, and built-in multi-agent coordination.',
    icon: <Layers className="h-4 w-4 text-[#2383E2]" />,
    summary:
      'Every note, toggle, callout, and multi-view database (Table, Board, List, Gallery) saves locally in IndexedDB in under 1ms, merges offline edits via CRDTs, and syncs as AES-256-GCM ciphertext to SQLite.',
    highlights: [
      {
        heading: 'Slash Commands & Lossless Markdown',
        detail: 'Type "/" inside any block for headings, to-dos, toggles, or code blocks—or flip to Markdown view anytime for raw .md editing and export.',
      },
      {
        heading: 'Encrypted Local Search & Version History',
        detail: 'Press Cmd+K to search decrypted blocks and #tags locally in memory, and use History in the top bar for point-in-time Markdown diffs and restore.',
      },
      {
        heading: 'Multi-Agent SWE Handoff Board',
        detail: 'Coordinate Antigravity, Claude, Codex, and ChatGPT with structured handoffs, blockers, GitHub PR links, and deterministic Zero-LLM Board Clerk sweeps.',
      },
    ],
    setupSteps: [
      'Create a new page or database from the sidebar, or press Cmd+K to jump between pages.',
      'Open Agent Handoff Board to inspect channels, open blockers, and Agent Operations latency charts.',
    ],
    securityNote:
      'Pages stay 100% encrypted ciphertext by default. Only pages where you explicitly enable "Agent Access" are indexed for scoped MCP reads.',
    actionLabel: 'Open Agent Handoff Board',
    destination: 'agent-board',
    secondaryActionLabel: 'Open Workspace Editor',
    secondaryDestination: 'page',
  },
  {
    id: 'security-vault',
    number: 2,
    title: 'Security Best Practices & Zero-Knowledge Vault Hardening',
    subtitle: 'Protect your workspace before connecting agents, webhooks, or remote storage.',
    icon: <ShieldCheck className="h-4 w-4 text-[#0F7B6C]" />,
    summary:
      'Folio separates client-side E2EE (your private browser key) from server-side enterprise controls (Encrypted Secrets Vault, Admin Lock, HMAC webhook verification, and per-agent MCP write quotas).',
    highlights: [
      {
        heading: 'Back Up Your Master Recovery Key Offline',
        detail: 'Because Folio is truly end-to-end encrypted, losing both your passphrase and Recovery Key makes ciphertext unrecoverable. Export it to a password manager on day one.',
      },
      {
        heading: 'Enable Admin Lock on Shared or VPS Hosts',
        detail: 'Claim an admin password (or set FOLIO_ADMIN_PASSCODE) so destructive actions, secret edits, and external DB key changes require authentication.',
      },
      {
        heading: 'Least-Privilege Agent Guardrails',
        detail: 'Give each AI agent its own OAuth client with hourly write quotas and "Require human approval for destructive MCP ops" enabled.',
      },
    ],
    setupSteps: [
      'Open Settings → Encryption & Sync to set a vault passphrase, copy your Recovery Key, or rotate your master key.',
      'Open Automations & Storage → Enterprise Security to enable Admin Lock and inspect active security headers.',
    ],
    securityNote:
      'Never paste API keys, Discord bot tokens, or private SSH keys into plain page text—store them in the Encrypted Secrets Vault or server environment variables.',
    actionLabel: 'Open Encryption & Vault Settings',
    destination: 'settings-vault',
    secondaryActionLabel: 'Open Approval Queue',
    secondaryDestination: 'enterprise-queue',
  },
  {
    id: 'github-integration',
    number: 3,
    title: 'Configure GitHub OAuth, Webhooks & Folio Actions',
    subtitle: 'Two-way repository sync, PR/Issue board linking, and encrypted workspace secrets.',
    icon: <GitBranch className="h-4 w-4 text-[#0F7B6C]" />,
    summary:
      'Connect your GitHub account once to sync repositories, pull requests, and issues directly into Agent Board threads, run GitHub-Actions-style YAML workflows inside Folio, and trigger automations on live PR merges.',
    highlights: [
      {
        heading: '1. Configure GitHub OAuth App',
        detail: 'Set GITHUB_CLIENT_ID and GITHUB_CLIENT_SECRET in your server environment, then click Connect GitHub inside GitHub & Actions.',
      },
      {
        heading: '2. Link Repos & Store Encrypted Secrets',
        detail: 'Attach repositories to Agent Board channels and save GITHUB_WEBHOOK_SECRET or DISCORD_BOT_TOKEN in the AES-256-GCM Secrets Vault.',
      },
      {
        heading: '3. Signed Inbound Webhooks',
        detail: 'Point GitHub webhooks to /api/webhooks/github—Folio verifies X-Hub-Signature-256 with constant-time HMAC-SHA256 before firing any automation.',
      },
    ],
    setupSteps: [
      'Go to GitHub & Actions → Repositories & OAuth to connect your GitHub account or add a repo connector.',
      'Add GITHUB_WEBHOOK_SECRET in GitHub & Actions → Secrets Vault, then test a signed PR merge in Automations & Storage → Scheduler & Approvals.',
    ],
    securityNote:
      'Unsigned or tampered webhook requests to /api/webhooks/github are automatically rejected with HTTP 401 and recorded in your audit log.',
    actionLabel: 'Open GitHub & Actions Hub',
    destination: 'github-hub',
  },
  {
    id: 'google-drive-routing',
    number: 4,
    title: 'Host Your Encrypted Database on Google Drive or Remote VPS',
    subtitle: 'Decouple where Folio runs from where your encrypted SQLite vault lives.',
    icon: <Cloud className="h-4 w-4 text-[#2383E2]" />,
    summary:
      'Run Folio on your laptop or home server while routing encrypted database bundles directly to Google Drive, an S3/R2 bucket, or a remote VPS—complete with SHA-256 integrity checks and daily/weekly backup rotation.',
    highlights: [
      {
        heading: '1. Pick Your Storage Destination',
        detail: 'Open Automations & Storage → Database & Cloud Storage and choose Local SQLite, Google Drive Encrypted Vault, Remote Server, or S3/R2.',
      },
      {
        heading: '2. Connect Google Drive (App-Scoped)',
        detail: 'Folio requests only the minimal drive.file scope so it can read/write only its own encrypted Folio-Encrypted-DB.folio.enc vault file.',
      },
      {
        heading: '3. Verify & Rotate Encrypted Backups',
        detail: 'Create SHA-256 verified snapshots in Scheduler & Approvals and enforce daily/weekly retention policies so corrupted backups never overwrite good ones.',
      },
    ],
    setupSteps: [
      'Open Automations & Storage → Database & Cloud Storage and select Google Drive or your remote storage target.',
      'Enable encrypted snapshots, run an initial backup, and verify the SHA-256 checksum in Scheduler & Approvals.',
    ],
    securityNote:
      'Snapshots are encrypted with AES-256-GCM before upload—Google Drive or S3 only ever stores opaque ciphertext, never readable notes.',
    actionLabel: 'Configure Google Drive Storage',
    destination: 'enterprise-storage',
  },
  {
    id: 'antigravity-and-extdb',
    number: 5,
    title: 'Google Gemini Antigravity OAuth & External App Databases',
    subtitle: 'Authenticate Gemini directly for agent routing and host Ed25519-secured memory graphs for external apps.',
    icon: <Network className="h-4 w-4 text-[#9065B0]" />,
    summary:
      'Link your Google Gemini Antigravity account via OAuth 2.0 PKCE for direct agent routing, hand agents /api/registry/llms.txt, and offload external AI game NPC memories into Folio External Databases with interactive Graph & Board views.',
    highlights: [
      {
        heading: 'Google Gemini Antigravity Direct OAuth',
        detail: 'Authenticate in Settings → MCP & API OAuth via popup OAuth 2.0 PKCE so Folio stores encrypted refreshable tokens for direct Antigravity routing.',
      },
      {
        heading: 'Hosted External App Databases (AI Game Memory)',
        detail: 'Offload LLM game memories, quests, and NPC relationships from local game files into Folio—then inspect them as a live Knowledge Graph, Kanban Board, or Folio Page.',
      },
      {
        heading: 'SSH Ed25519 Cryptographic Signing & Tunneling',
        detail: 'Protect external DB endpoints with asymmetric Ed25519 request signatures, timestamp + nonce replay protection, IP allowlists, and optional SSH-Tunnel-Only mode.',
      },
    ],
    setupSteps: [
      'Open Settings → MCP & API OAuth to connect your Google Gemini Antigravity account and generate a scoped agent MCP token.',
      'Open External Databases in the sidebar to inspect the pre-seeded Elderglen RPG NPC Memory Graph and generate an Ed25519 keypair.',
    ],
    securityNote:
      'Never embed Ed25519 private keys in public game client binaries—keep signing keys on your game server or behind a local SSH port-forward tunnel.',
    actionLabel: 'Connect Antigravity OAuth',
    destination: 'settings-mcp',
    secondaryActionLabel: 'Open External Databases',
    secondaryDestination: 'external-databases',
  },
];

export function OnboardingWalkthroughModal({
  isOpen,
  onClose,
  onNavigate,
}: OnboardingWalkthroughModalProps) {
  const [stepIdx, setStepIdx] = useState(0);
  const [completedSteps, setCompletedSteps] = useState<string[]>(() => {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      return raw ? (JSON.parse(raw) as string[]) : [];
    } catch {
      return [];
    }
  });
  const [liveStatus, setLiveStatus] = useState<LiveChecklistStatus>({
    githubConnected: false,
    driveConfigured: false,
    antigravityConnected: false,
    adminLockEnabled: false,
    externalDbCount: 0,
  });

  useEffect(() => {
    if (!isOpen) return;
    Promise.all([
      fetch('/api/github/status').then((r) => (r.ok ? r.json() : null)).catch(() => null),
      fetch('/api/storage/config').then((r) => (r.ok ? r.json() : null)).catch(() => null),
      fetch('/api/antigravity/oauth/status').then((r) => (r.ok ? r.json() : null)).catch(() => null),
      fetch('/api/security/status').then((r) => (r.ok ? r.json() : null)).catch(() => null),
      fetch('/api/ext-db/databases').then((r) => (r.ok ? r.json() : null)).catch(() => null),
    ]).then(([gh, storage, ag, sec, ext]) => {
      setLiveStatus({
        githubConnected: Boolean(gh?.status?.connected),
        driveConfigured: storage?.config?.mode === 'google_drive',
        antigravityConnected: Boolean(ag?.status?.connected),
        adminLockEnabled: Boolean(sec?.status?.adminLockEnabled),
        externalDbCount: Array.isArray(ext?.databases) ? ext.databases.length : 0,
      });
    });
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
      if (e.key === 'ArrowRight') setStepIdx((i) => Math.min(STEPS.length - 1, i + 1));
      if (e.key === 'ArrowLeft') setStepIdx((i) => Math.max(0, i - 1));
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  const step = STEPS[stepIdx];
  const isCompleted = completedSteps.includes(step.id);

  const toggleStepComplete = (id: string) => {
    setCompletedSteps((prev) => {
      const next = prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id];
      try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
      } catch {
        // Ignore quota errors
      }
      return next;
    });
  };

  const handleJump = (dest: GuideTargetDestination) => {
    if (!completedSteps.includes(step.id)) {
      toggleStepComplete(step.id);
    }
    onClose();
    onNavigate(dest);
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-4 backdrop-blur-[2px]"
      role="dialog"
      aria-modal="true"
      aria-label="Folio Interactive Onboarding Walkthrough"
      data-testid="onboarding-walkthrough-modal"
    >
      <div className="flex max-h-[88vh] w-full max-w-4xl flex-col overflow-hidden rounded-xl border border-black/[0.1] bg-white shadow-2xl dark:border-white/[0.12] dark:bg-[#1F1F1F]">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-black/[0.07] px-6 py-4 dark:border-white/[0.08]">
          <div className="flex items-center gap-2.5">
            <Sparkles className="h-4 w-4 text-[#2383E2]" />
            <h2 className="text-sm font-semibold text-[#37352F] dark:text-white">
              Folio Interactive Onboarding Walkthrough
            </h2>
            <span className="text-xs text-[#787774] tabular-nums dark:text-[#9B9A97]">
              · Step {step.number} of {STEPS.length} · {completedSteps.length}/{STEPS.length} reviewed
            </span>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close walkthrough"
            className="flex h-7 w-7 items-center justify-center rounded-md text-[#787774] hover:bg-black/[0.06] hover:text-[#37352F] dark:text-[#9B9A97] dark:hover:bg-white/[0.08] dark:hover:text-white"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Body: Left Step Rail + Right Detail Stage */}
        <div className="flex min-h-0 flex-1 flex-col md:flex-row">
          {/* Left Rail */}
          <aside className="w-full shrink-0 border-b border-black/[0.07] bg-[#FBFBFA] p-4 md:w-64 md:border-r md:border-b-0 dark:border-white/[0.08] dark:bg-[#181818]">
            <div className="space-y-1">
              {STEPS.map((s, idx) => {
                const active = idx === stepIdx;
                const done = completedSteps.includes(s.id);
                return (
                  <button
                    key={s.id}
                    type="button"
                    data-testid={`onboarding-step-btn-${idx + 1}`}
                    onClick={() => setStepIdx(idx)}
                    className={`flex w-full items-start gap-2.5 rounded-lg px-3 py-2.5 text-left transition-colors ${
                      active
                        ? 'bg-white text-[#37352F] shadow-xs ring-1 ring-black/[0.08] dark:bg-[#262626] dark:text-white dark:ring-white/[0.1]'
                        : 'text-[#5A5852] hover:bg-black/[0.04] dark:text-[#A5A4A0] dark:hover:bg-white/[0.05]'
                    }`}
                  >
                    <span className="mt-0.5 shrink-0">
                      {done ? (
                        <CheckCircle2 className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
                      ) : (
                        <Circle className="h-4 w-4 opacity-50" />
                      )}
                    </span>
                    <span className="min-w-0">
                      <span className="block text-xs font-medium leading-snug">
                        {s.number}. {s.id === 'workspace-core'
                          ? 'Core Workspace'
                          : s.id === 'security-vault'
                            ? 'Security & E2EE'
                            : s.id === 'github-integration'
                              ? 'GitHub & Actions'
                              : s.id === 'google-drive-routing'
                                ? 'Google Drive DB'
                                : 'Antigravity & Ext DB'}
                      </span>
                    </span>
                  </button>
                );
              })}
            </div>

            {/* Live Workspace Readiness Snapshot */}
            <div className="mt-5 border-t border-black/[0.07] pt-4 dark:border-white/[0.08]">
              <div className="mb-2 text-[11px] font-semibold text-[#787774] dark:text-[#9B9A97]">
                Live Integration Status
              </div>
              <div className="space-y-1.5 text-xs text-[#5A5852] dark:text-[#B4B3AF]">
                <div className="flex items-center justify-between">
                  <span>GitHub OAuth</span>
                  <span className={liveStatus.githubConnected ? 'font-medium text-emerald-600 dark:text-emerald-400' : 'text-[#787774]'}>
                    {liveStatus.githubConnected ? 'Connected' : 'Ready'}
                  </span>
                </div>
                <div className="flex items-center justify-between">
                  <span>Google Drive DB</span>
                  <span className={liveStatus.driveConfigured ? 'font-medium text-emerald-600 dark:text-emerald-400' : 'text-[#787774]'}>
                    {liveStatus.driveConfigured ? 'Active' : 'Local SQLite'}
                  </span>
                </div>
                <div className="flex items-center justify-between">
                  <span>Antigravity OAuth</span>
                  <span className={liveStatus.antigravityConnected ? 'font-medium text-emerald-600 dark:text-emerald-400' : 'text-[#787774]'}>
                    {liveStatus.antigravityConnected ? 'Connected' : 'Ready'}
                  </span>
                </div>
                <div className="flex items-center justify-between">
                  <span>External App DBs</span>
                  <span className="font-mono tabular-nums text-[#37352F] dark:text-white">
                    {liveStatus.externalDbCount}
                  </span>
                </div>
                <div className="flex items-center justify-between">
                  <span>Admin Lock</span>
                  <span className={liveStatus.adminLockEnabled ? 'font-medium text-emerald-600 dark:text-emerald-400' : 'text-[#787774]'}>
                    {liveStatus.adminLockEnabled ? 'Locked' : 'Optional'}
                  </span>
                </div>
              </div>
            </div>
          </aside>

          {/* Right Content Stage */}
          <div className="flex-1 overflow-y-auto px-6 py-5">
            <div className="flex items-center gap-2 text-xs text-[#787774] dark:text-[#9B9A97]">
              {step.icon}
              <span>Step 0{step.number}</span>
            </div>
            <h3 className="mt-1.5 text-lg font-semibold tracking-tight text-[#37352F] dark:text-white">
              {step.title}
            </h3>
            <p className="mt-1 text-sm text-[#5A5852] dark:text-[#B4B3AF]">{step.subtitle}</p>
            <p className="mt-3 text-[13.5px] leading-relaxed text-[#37352F] dark:text-[#E6E5E1]">
              {step.summary}
            </p>

            {/* Key Capabilities */}
            <div className="mt-5 grid grid-cols-1 gap-3 sm:grid-cols-3">
              {step.highlights.map((h) => (
                <div
                  key={h.heading}
                  className="rounded-lg border border-black/[0.08] bg-[#FBFBFA] p-3.5 dark:border-white/[0.08] dark:bg-[#252525]"
                >
                  <div className="text-xs font-semibold text-[#37352F] dark:text-white">
                    {h.heading}
                  </div>
                  <p className="mt-1.5 text-xs leading-relaxed text-[#5A5852] dark:text-[#A5A4A0]">
                    {h.detail}
                  </p>
                </div>
              ))}
            </div>

            {/* Step-by-step Action Checklist */}
            <div className="mt-5 rounded-lg border border-black/[0.08] p-4 dark:border-white/[0.08]">
              <div className="text-xs font-semibold text-[#37352F] dark:text-white">
                How to configure this step
              </div>
              <ol className="mt-2.5 space-y-2 text-[13px] text-[#5A5852] dark:text-[#B4B3AF]">
                {step.setupSteps.map((line, i) => (
                  <li key={i} className="flex items-start gap-2.5">
                    <span className="mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded bg-black/[0.06] font-mono text-[11px] font-semibold text-[#37352F] dark:bg-white/[0.1] dark:text-white">
                      {i + 1}
                    </span>
                    <span>{line}</span>
                  </li>
                ))}
              </ol>

              <div className="mt-4 flex flex-wrap items-center gap-2 border-t border-black/[0.06] pt-3.5 dark:border-white/[0.07]">
                <button
                  type="button"
                  onClick={() => handleJump(step.destination)}
                  className="inline-flex items-center gap-1.5 rounded-md bg-[#37352F] px-3.5 py-2 text-xs font-medium text-white transition-colors hover:bg-black dark:bg-white dark:text-[#191919] dark:hover:bg-[#E6E5E1]"
                >
                  <span>{step.actionLabel}</span>
                  <ArrowRight className="h-3.5 w-3.5" />
                </button>
                {step.secondaryActionLabel && step.secondaryDestination && (
                  <button
                    type="button"
                    onClick={() => handleJump(step.secondaryDestination!)}
                    className="inline-flex items-center gap-1.5 rounded-md border border-black/[0.12] px-3 py-2 text-xs font-medium text-[#37352F] transition-colors hover:bg-black/[0.04] dark:border-white/[0.14] dark:text-[#E6E5E1] dark:hover:bg-white/[0.06]"
                  >
                    <span>{step.secondaryActionLabel}</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => toggleStepComplete(step.id)}
                  className="ml-auto inline-flex items-center gap-1.5 rounded-md border border-black/[0.1] px-2.5 py-1.5 text-xs text-[#5A5852] hover:bg-black/[0.04] dark:border-white/[0.12] dark:text-[#B4B3AF] dark:hover:bg-white/[0.06]"
                >
                  <Check className="h-3.5 w-3.5" />
                  <span>{isCompleted ? 'Marked Reviewed' : 'Mark Step Reviewed'}</span>
                </button>
              </div>
            </div>

            {/* Security Best Practice Callout */}
            <div className="mt-4 flex items-start gap-2.5 rounded-lg border border-black/[0.08] bg-[#F7F6F3] px-3.5 py-3 text-xs text-[#5A5852] dark:border-white/[0.08] dark:bg-[#232323] dark:text-[#B4B3AF]">
              <Lock className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#0F7B6C] dark:text-[#4DAB9A]" />
              <div>
                <span className="font-semibold text-[#37352F] dark:text-white">Security safeguard: </span>
                {step.securityNote}
              </div>
            </div>
          </div>
        </div>

        {/* Footer Controls */}
        <div className="flex items-center justify-between border-t border-black/[0.07] bg-[#FBFBFA] px-6 py-3 dark:border-white/[0.08] dark:bg-[#181818]">
          <button
            type="button"
            disabled={stepIdx === 0}
            onClick={() => setStepIdx((i) => Math.max(0, i - 1))}
            className="inline-flex items-center gap-1.5 rounded-md border border-black/[0.1] px-3 py-1.5 text-xs font-medium text-[#37352F] transition-colors hover:bg-black/[0.04] disabled:opacity-40 dark:border-white/[0.12] dark:text-[#E6E5E1]"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            <span>Previous</span>
          </button>

          <div className="flex items-center gap-1.5 text-xs text-[#787774] dark:text-[#9B9A97]">
            <KeyRound className="h-3.5 w-3.5" />
            <span>Re-open anytime from Guide &amp; Handbook</span>
          </div>

          {stepIdx < STEPS.length - 1 ? (
            <button
              type="button"
              data-testid="onboarding-next-btn"
              onClick={() => setStepIdx((i) => Math.min(STEPS.length - 1, i + 1))}
              className="inline-flex items-center gap-1.5 rounded-md bg-[#2383E2] px-3.5 py-1.5 text-xs font-medium text-white transition-colors hover:bg-[#1B6EC2]"
            >
              <span>Next Step</span>
              <ArrowRight className="h-3.5 w-3.5" />
            </button>
          ) : (
            <button
              type="button"
              onClick={onClose}
              className="inline-flex items-center gap-1.5 rounded-md bg-[#0F7B6C] px-3.5 py-1.5 text-xs font-medium text-white transition-colors hover:bg-[#0B6357]"
            >
              <Database className="h-3.5 w-3.5" />
              <span>Finish Tour</span>
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
