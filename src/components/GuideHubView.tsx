import React, { useMemo, useState } from 'react';
import {
  ArrowRight,
  BookOpen,
  Bot,
  CheckCircle2,
  Clock,
  Cpu,
  Database,
  FileText,
  GitBranch,
  HardDrive,
  KeyRound,
  Lock,
  Network,
  PlayCircle,
  Search,
  ShieldAlert,
  Sparkles,
  Terminal,
  Workflow,
  Zap,
} from 'lucide-react';

export type GuideTargetDestination =
  | 'page'
  | 'agent-board'
  | 'github-hub'
  | 'enterprise-storage'
  | 'enterprise-clerk'
  | 'enterprise-builder'
  | 'enterprise-logs'
  | 'enterprise-queue'
  | 'discord-bots'
  | 'api-registry'
  | 'external-databases'
  | 'settings-mcp'
  | 'settings-vault';

interface GuideHubViewProps {
  onNavigate: (dest: GuideTargetDestination) => void;
  onStartOnboarding?: () => void;
}

interface FeatureGuideCard {
  id: string;
  category: 'workspace' | 'agents' | 'automation' | 'security';
  title: string;
  tagline: string;
  icon: React.ReactNode;
  goodFor: string;
  howToSetup: string[];
  realExample: string;
  timeSaved: string;
  actionLabel: string;
  destination: GuideTargetDestination;
}

const FEATURE_GUIDES: FeatureGuideCard[] = [
  {
    id: 'editor-e2ee',
    category: 'workspace',
    title: 'Encrypted Block Editor, Markdown & Databases',
    tagline: 'Zero-latency local-first writing with client-side AES-256-GCM encryption and CRDT sync.',
    icon: <FileText className="h-4 w-4 text-[#2383E2]" />,
    goodFor:
      'Architecture specs, personal knowledge bases, kanban/table/gallery databases, and private notes where the server must never read your plaintext.',
    howToSetup: [
      'Click "+ New page" in the sidebar or press "/" inside any block to insert toggles, callouts, code blocks, or inline databases.',
      'Open Settings → Encryption & Sync to set a master passphrase and copy your offline recovery key.',
      'Use Cmd+K / Ctrl+K for instant full-text search across decrypted blocks, database rows, and #tags without ever sending search terms to the server.',
      'Click History in the top bar anytime to save checkpoints, inspect line-by-line Markdown diffs, and restore prior versions.',
    ],
    realExample:
      'Draft an API migration spec offline on a flight, tag blocks with #security, switch between Blocks and raw Markdown view, and have CRDT sync merge cleanly across your laptop and VPS once reconnected.',
    timeSaved: 'Saves 20–40 min/day eliminating cloud lag, broken copy-paste Markdown, and manual merge conflicts.',
    actionLabel: 'Open Workspace Editor',
    destination: 'page',
  },
  {
    id: 'agent-board',
    category: 'agents',
    title: 'Multi-Agent SWE Handoff Board & Operations Analytics',
    tagline: 'Structured chat & handoff board built specifically for Antigravity, Claude, Codex, and ChatGPT.',
    icon: <Cpu className="h-4 w-4 text-[#0F7B6C]" />,
    goodFor:
      'Coordinating multiple coding agents on the same repository without losing context, duplicating work, or burying blockers in chat transcripts.',
    howToSetup: [
      'Open Agent Handoff Board from the sidebar and create channels per subsystem (e.g. #backend-architecture, #ci-and-blockers).',
      'Create or let agents post threads with Git branch, file paths, repro steps, acceptance criteria, and linked GitHub PRs.',
      'Switch to the Agent Operations tab to monitor handoff success rates, response latency charts, and export CSV reports.',
    ],
    realExample:
      'Codex hits a WebSocket deduplication bug, posts a structured Blocker thread with the failing diff and linked PR #42, assigns it to Claude Architect, and Claude claims and resolves it with a verified patch note.',
    timeSaved: 'Saves 1–2 hours/day of copy-pasting prompts and re-explaining repo state between different AI coding tools.',
    actionLabel: 'Open Agent Board',
    destination: 'agent-board',
  },
  {
    id: 'antigravity-oauth',
    category: 'agents',
    title: 'Google Gemini Antigravity, Claude, Codex & ChatGPT OAuth + MCP',
    tagline: 'One-click OAuth 2.0 PKCE + Streamable HTTP MCP with per-agent write quotas and approval gates.',
    icon: <KeyRound className="h-4 w-4 text-[#9065B0]" />,
    goodFor:
      'Giving external AI agents live read/write access to specific pages and the Agent Board without sharing your master encryption key or full workspace.',
    howToSetup: [
      'Open Settings → MCP & API OAuth and select the Google Gemini Antigravity preset (or Claude / Codex / ChatGPT).',
      'Choose minimal scopes (e.g. pages:read, mcp:execute), set a max writes/hour budget, and keep "Require human approval for destructive actions" enabled.',
      'Click Register Client to generate an instant Bearer token + copy-paste MCP JSON config.',
      'Only pages you explicitly toggle "Agent Indexed" on the top bar are visible to agents—everything else remains private E2EE.',
    ],
    realExample:
      'Connect Google Gemini Antigravity via /api/mcp with a 60 writes/hr cap so it can read architecture docs, claim handoff rows, and queue high-impact retirements for your one-click approval.',
    timeSaved: 'Eliminates manual context uploads and custom glue scripts—agents discover tools automatically in seconds.',
    actionLabel: 'Configure Antigravity OAuth',
    destination: 'settings-mcp',
  },
  {
    id: 'api-registry',
    category: 'agents',
    title: 'Unified API & MCP Registry + Agent llms.txt',
    tagline: 'Single machine- and human-readable discovery hub so agents learn every Folio API in one fetch.',
    icon: <Terminal className="h-4 w-4 text-[#D9730D]" />,
    goodFor:
      'Onboarding new AI agents, debugging REST/MCP payloads, and testing live endpoints without digging through source code.',
    howToSetup: [
      'Open API & MCP Registry from the sidebar to browse every REST route, MCP tool, webhook receiver, and template variable.',
      'Copy the /api/registry/llms.txt URL and drop it into an agent system prompt or Antigravity instructions.',
      'Click "Try Live" on any read endpoint to inspect real server JSON output directly inside Folio.',
    ],
    realExample:
      'Paste your Folio /api/registry/llms.txt link into a brand-new coding agent session—within one HTTP call it knows how to query /api/v1/board/summary, post handoffs, and respect protected rows.',
    timeSaved: 'Saves 30+ minutes per new agent integration by removing hand-written API docs and guesswork.',
    actionLabel: 'Open API & MCP Registry',
    destination: 'api-registry',
  },
  {
    id: 'visual-workflows',
    category: 'automation',
    title: 'Visual Drag-and-Drop Workflow Builder, Variables & Hold Queue',
    tagline: 'Chain triggers, 6-hour holds, board moves, page updates, and webhooks with zero scripts or LLM cost.',
    icon: <Workflow className="h-4 w-4 text-[#2383E2]" />,
    goodFor:
      'Automating repetitive board hygiene, PR-merge notifications, tag-based routing, and delayed retirement holds deterministically.',
    howToSetup: [
      'Open Enterprise Hub → Workflow Builder (or Settings → Automations for quick low-code rules).',
      'Drag a Trigger, Condition, Wait/Hold block, and Action blocks onto the canvas—or load a one-click preset.',
      'Insert dynamic variables like {page.title}, {author.name}, {thread.title}, or {pr.number} into messages and page updates.',
      'Inspect every triggered run in Workflow Execution Logs and manage active delayed holds in Scheduler & Approvals.',
    ],
    realExample:
      'When a thread is marked VERIFIED and Awaiting: Nobody, wait 6 hours (persisted in SQLite), verify no edits occurred in the last 30 minutes, save a SHA-256 verbatim archive copy, and retire the row automatically.',
    timeSaved: 'Replaces expensive recurring LLM Clerk prompts—saves $50–$200/month in token costs and hours of manual cleanup.',
    actionLabel: 'Open Workflow Builder',
    destination: 'enterprise-builder',
  },
  {
    id: 'external-databases',
    category: 'workspace',
    title: 'Hosted External App Databases & AI Game Memory Graph',
    tagline: 'Offload LLM NPC memories, quests, and telemetry into AES-256-GCM storage with Ed25519 SSH-key auth.',
    icon: <Network className="h-4 w-4 text-[#0F7B6C]" />,
    goodFor:
      'AI-powered games, local agents, and external apps that need an observable, graph- and board-viewable database hosted on your Folio server instead of fragile local JSON files.',
    howToSetup: [
      'Open External Databases in the sidebar and explore the pre-seeded AI game memory graph or click "+ New Database".',
      'Open the SSH Security & SDK tab to generate an Ed25519 keypair, enforce SSH-Tunnel-Only loopback mode or CIDR allowlists, and copy the TypeScript/Python signing SDK.',
      'Switch instantly between Interactive Knowledge Graph, Kanban Board, and Structured Table—or click "Convert to Folio Page" to materialize a live Notion-style database page.',
    ],
    realExample:
      'Your AI RPG posts NPC faction memories and dialogue outcomes over an SSH local port-forward tunnel with Ed25519 request signatures; you inspect emerging NPC relationships in the D3 force graph and curate active quest threads on the Kanban board.',
    timeSaved: 'Replaces ad-hoc game save JSON parsers and custom admin dashboards with one encrypted, graph-ready backend.',
    actionLabel: 'Open External Databases',
    destination: 'external-databases',
  },
  {
    id: 'discord-bots',
    category: 'automation',
    title: 'Self-Hosted Discord Bot Runner (GitHub-Actions Style)',
    tagline: 'Run slash-command and event-driven Discord bots directly from Folio using encrypted vault secrets.',
    icon: <Bot className="h-4 w-4 text-[#5865F2]" />,
    goodFor:
      'Posting instant blocker alerts, PR merges, daily workspace digests, and interactive /status, /handoff, and /clerk slash commands in Discord.',
    howToSetup: [
      'Add your bot token as DISCORD_BOT_TOKEN inside GitHub & Actions → Encrypted Secrets (AES-256-GCM at rest).',
      'Open Discord Bots in the sidebar, enter your Channel ID and declarative slash commands using {board.activeCount} or {thread.title}.',
      'Run a safe Dry-Run test immediately, switch to Live Send when ready, or point Discord Developer Portal to /api/discord/interactions/:botId.',
      'Optionally export the generated GitHub-Actions-compatible YAML workflow anytime.',
    ],
    realExample:
      'Run /status in your team Discord server to get live active handoff counts and open blockers, while critical Agent Board blockers automatically alert #engineering-ops without deploying a separate bot server.',
    timeSaved: 'Eliminates provisioning a separate cloud container/VPS just to host ops Discord bots.',
    actionLabel: 'Open Discord Bot Runner',
    destination: 'discord-bots',
  },
  {
    id: 'github-actions',
    category: 'automation',
    title: 'GitHub OAuth, Actions Workflows, HMAC Webhooks & Secrets Vault',
    tagline: 'Bi-directional GitHub issue/PR sync, verified HMAC-SHA256 webhooks, and encrypted workspace secrets.',
    icon: <GitBranch className="h-4 w-4 text-[#37352F] dark:text-[#E6E5E1]" />,
    goodFor:
      'Linking GitHub PRs and issues directly to Agent Board rows so agents have 100% visibility into CI checks, diffs, and merge state.',
    howToSetup: [
      'Open GitHub & Actions to connect your GitHub account or manage repository connectors and YAML workflows.',
      'Store API keys, webhook secrets, and Discord bot tokens in the Encrypted Secrets tab (values are masked and never shown again).',
      'Point your GitHub repo webhook to POST /api/webhooks/github with X-Hub-Signature-256 enabled, or test HMAC verification in Enterprise Hub → Scheduler & Approvals.',
    ],
    realExample:
      'When PR #42 merges on GitHub, the HMAC-verified webhook updates the linked Agent Board row, posts a merge note with {pr.number}, and dispatches a release changelog workflow automatically.',
    timeSaved: 'Stops context-switching between GitHub tabs, CI logs, and your docs—everything stays linked automatically.',
    actionLabel: 'Open GitHub & Actions',
    destination: 'github-hub',
  },
  {
    id: 'db-routing-clerk',
    category: 'security',
    title: 'External Database Routing (Google Drive / VPS / S3) & Backup Rotation',
    tagline: 'Run the Folio app anywhere while routing AES-256-GCM encrypted snapshots to your own storage.',
    icon: <HardDrive className="h-4 w-4 text-[#0F7B6C]" />,
    goodFor:
      'Full data sovereignty: host Folio locally on your laptop or VPS while storing encrypted database backups in Google Drive, S3/R2, or another server.',
    howToSetup: [
      'Open Enterprise Hub → Database Routing and pick Local SQLite, Google Drive, Remote Server, or S3-Compatible.',
      'Follow the guided 3-step setup—even non-engineers can link Google Drive in two clicks.',
      'Use Scheduler & Approvals → Backup Rotation to verify SHA-256 checksums and automatically prune old daily/weekly snapshots.',
    ],
    realExample:
      'Run Folio on your local workstation for 0ms editing speed while pushing AES-256-GCM encrypted snapshots to your Google Drive vault every 15 minutes with automatic SHA-256 verification.',
    timeSaved: 'Zero database administration overhead with verifiable, portable encrypted backups you control.',
    actionLabel: 'Open Database Routing',
    destination: 'enterprise-storage',
  },
];

interface SecurityRiskItem {
  severity: 'Critical' | 'High' | 'Medium';
  title: string;
  risk: string;
  mitigation: string;
  actionLabel?: string;
  destination?: GuideTargetDestination;
}

const SECURITY_RISKS: SecurityRiskItem[] = [
  {
    severity: 'Critical',
    title: 'Losing Your E2EE Master Passphrase & Recovery Key',
    risk:
      'Because Folio encrypts pages client-side with AES-256-GCM before syncing, the server never sees your key. If you forget your passphrase and lose your recovery key, encrypted pages cannot be decrypted by anyone.',
    mitigation:
      'Immediately store your Recovery Key in a password manager or printed offline backup. When rotating your master key in Settings → Encryption & Sync, save the new key right away.',
    actionLabel: 'Check Vault Settings',
    destination: 'settings-vault',
  },
  {
    severity: 'High',
    title: 'Agent-Indexed Pages vs. Private E2EE Pages',
    risk:
      'Any page where you toggle "Agent Indexed" on the top bar is mirrored into the server-side index so AI agents (Antigravity, Claude, Codex) can search and read it via MCP.',
    mitigation:
      'Keep sensitive credentials, private personal journals, and unredacted keys on standard E2EE pages (Agent Indexed OFF). Never paste raw secrets into public or Agent-Indexed pages—use the Secrets Vault instead.',
    actionLabel: 'Review OAuth Scopes',
    destination: 'settings-mcp',
  },
  {
    severity: 'High',
    title: 'Over-Scoped AI Agent Tokens or Runaway Agent Loops',
    risk:
      'A misconfigured AI agent with unrestricted write permissions could spam threads, overwrite specs, or retire active rows prematurely.',
    mitigation:
      'Issue separate OAuth clients per agent (Antigravity, Claude, Codex), restrict allowed pages/channels, set an hourly write cap (e.g. 60 writes/hr), and keep "Require human approval for destructive ops" enabled.',
    actionLabel: 'Open Approval Queue',
    destination: 'enterprise-queue',
  },
  {
    severity: 'Medium',
    title: 'Discord Bot Tokens, GitHub Tokens & Webhook Spoofing',
    risk:
      'Exposing a Discord Bot Token or accepting unsigned webhooks allows unauthorized parties to trigger workflows or message your Discord server.',
    mitigation:
      'Always store bot tokens and webhook secrets inside the AES-256-GCM Encrypted Secrets Vault (never inside workflow YAML or markdown). Always configure a webhook secret so Folio enforces cryptographic signature checks on /api/webhooks/github.',
    actionLabel: 'Manage Secrets Vault',
    destination: 'github-hub',
  },
  {
    severity: 'Medium',
    title: 'Self-Hosting on a Shared Network or Public VPS',
    risk:
      'If you expose Folio over the internet without an Admin Passcode Lock or HTTPS reverse proxy, unauthorized visitors could alter automations or routing settings.',
    mitigation:
      'Enable the Admin Passcode Lock in Enterprise Hub → Security, put Folio behind HTTPS (Caddy, Nginx, or Tailscale/Cloudflare Tunnel), and keep Same-Origin protection enabled.',
    actionLabel: 'Review Security Posture',
    destination: 'enterprise-storage',
  },
];

export const GuideHubView: React.FC<GuideHubViewProps> = ({ onNavigate, onStartOnboarding }) => {
  const [section, setSection] = useState<'overview' | 'features' | 'security'>('overview');
  const [categoryFilter, setCategoryFilter] = useState<'all' | FeatureGuideCard['category']>('all');
  const [query, setQuery] = useState('');

  const filteredFeatures = useMemo(() => {
    const q = query.trim().toLowerCase();
    return FEATURE_GUIDES.filter((f) => {
      if (categoryFilter !== 'all' && f.category !== categoryFilter) return false;
      if (!q) return true;
      return (
        f.title.toLowerCase().includes(q) ||
        f.tagline.toLowerCase().includes(q) ||
        f.goodFor.toLowerCase().includes(q) ||
        f.realExample.toLowerCase().includes(q) ||
        f.howToSetup.some((s) => s.toLowerCase().includes(q))
      );
    });
  }, [categoryFilter, query]);

  return (
    <div className="mx-auto max-w-5xl px-6 py-8 sm:px-10">
      {/* Header */}
      <div className="border-b border-[#E9E9E7] pb-6 dark:border-[#2F2F2F]">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <div className="flex items-center gap-2 text-xs font-medium text-[#787774]">
              <BookOpen className="h-3.5 w-3.5" />
              <span>Folio Field Guide & Operator Handbook</span>
              <span>·</span>
              <span>Always available in the sidebar</span>
            </div>
            <h1 className="mt-2 text-2xl font-semibold tracking-tight text-[#37352F] dark:text-[#E6E5E1]">
              Welcome to Folio — Your Sovereign Workspace & Agent Command Center
            </h1>
            <p className="mt-2 max-w-3xl text-sm leading-relaxed text-[#5C5A54] dark:text-[#A3A29E]">
              Folio gives you the complete block-based writing and database experience of Notion with zero cloud latency,
              end-to-end encryption, a native multi-agent SWE handoff board, visual no-code automations, self-hosted
              Discord bots, and a unified API/MCP registry—all running on hardware and storage you control.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {onStartOnboarding && (
              <button
                type="button"
                data-testid="guide-start-onboarding-btn"
                onClick={onStartOnboarding}
                className="inline-flex items-center gap-1.5 rounded-md bg-[#2383E2] px-3 py-1.5 text-xs font-medium text-white hover:bg-[#1A73CC]"
              >
                <PlayCircle className="h-3.5 w-3.5" />
                Start Interactive Walkthrough
              </button>
            )}
            <button
              type="button"
              onClick={() => onNavigate('settings-mcp')}
              className="inline-flex items-center gap-1.5 rounded-md bg-[#37352F] px-3 py-1.5 text-xs font-medium text-white hover:bg-[#2F2D28] dark:bg-[#E6E5E1] dark:text-[#191919] dark:hover:bg-white"
            >
              <Sparkles className="h-3.5 w-3.5" />
              Connect Antigravity OAuth
            </button>
            <button
              type="button"
              onClick={() => onNavigate('api-registry')}
              className="inline-flex items-center gap-1.5 rounded-md border border-[#E9E9E7] px-3 py-1.5 text-xs font-medium text-[#37352F] hover:bg-[#F7F6F3] dark:border-[#2F2F2F] dark:text-[#E6E5E1] dark:hover:bg-[#252525]"
            >
              <Terminal className="h-3.5 w-3.5" />
              API & MCP Registry
            </button>
          </div>
        </div>

        {/* Section Tabs */}
        <div className="mt-5 flex flex-wrap items-center gap-1 border-t border-[#E9E9E7] pt-3 dark:border-[#2F2F2F]">
          {[
            { id: 'overview', label: 'Why Folio & Quick Start', icon: Zap },
            { id: 'features', label: `Feature Playbook (${FEATURE_GUIDES.length})`, icon: BookOpen },
            { id: 'security', label: `Security Risks & Hardening (${SECURITY_RISKS.length})`, icon: ShieldAlert },
          ].map((tab) => {
            const Icon = tab.icon;
            const active = section === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setSection(tab.id as typeof section)}
                className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition-colors ${
                  active
                    ? 'bg-[#EFEFEE] text-[#37352F] dark:bg-[#2B2B2B] dark:text-[#E6E5E1]'
                    : 'text-[#787774] hover:bg-[#F7F6F3] hover:text-[#37352F] dark:hover:bg-[#252525] dark:hover:text-[#E6E5E1]'
                }`}
              >
                <Icon className="h-3.5 w-3.5" />
                {tab.label}
              </button>
            );
          })}
        </div>
      </div>

      {/* SECTION 1: OVERVIEW & VALUE PROP */}
      {section === 'overview' && (
        <div className="mt-6 space-y-8">
          {/* Why You Would Use Folio */}
          <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
            <div className="rounded-lg border border-[#E9E9E7] p-4 dark:border-[#2F2F2F]">
              <div className="flex items-center gap-2 text-xs font-semibold text-[#37352F] dark:text-[#E6E5E1]">
                <Lock className="h-4 w-4 text-[#0F7B6C]" />
                <span>Why Use Folio</span>
              </div>
              <p className="mt-2 text-xs leading-relaxed text-[#5C5A54] dark:text-[#A3A29E]">
                Own 100% of your notes, databases, secrets, and agent handoffs. Every keystroke writes to local IndexedDB
                in under 1ms, encrypts with AES-256-GCM, and syncs via CRDTs to SQLite or your own Google Drive / VPS.
              </p>
            </div>
            <div className="rounded-lg border border-[#E9E9E7] p-4 dark:border-[#2F2F2F]">
              <div className="flex items-center gap-2 text-xs font-semibold text-[#37352F] dark:text-[#E6E5E1]">
                <Clock className="h-4 w-4 text-[#2383E2]" />
                <span>How It Saves You Time</span>
              </div>
              <p className="mt-2 text-xs leading-relaxed text-[#5C5A54] dark:text-[#A3A29E]">
                Stop manually shuttling context between Notion, GitHub, Discord, and AI coding agents. Deterministic
                workflows, the Zero-LLM Board Clerk, and `/api/registry/llms.txt` automate board hygiene and handoffs for free.
              </p>
            </div>
            <div className="rounded-lg border border-[#E9E9E7] p-4 dark:border-[#2F2F2F]">
              <div className="flex items-center gap-2 text-xs font-semibold text-[#37352F] dark:text-[#E6E5E1]">
                <Database className="h-4 w-4 text-[#9065B0]" />
                <span>How The Site Serves You</span>
              </div>
              <p className="mt-2 text-xs leading-relaxed text-[#5C5A54] dark:text-[#A3A29E]">
                One quiet workspace replaces five fragmented tools: Notion docs & databases, multi-agent SWE chat board,
                GitHub Actions sync, Discord ops bot hosting, and a unified OAuth 2.0 + MCP gateway.
              </p>
            </div>
          </div>

          {/* 5-Minute First-Run Checklist */}
          <div className="rounded-lg border border-[#E9E9E7] bg-[#FBFBFA] p-5 dark:border-[#2F2F2F] dark:bg-[#202020]">
            <h2 className="text-sm font-semibold text-[#37352F] dark:text-[#E6E5E1]">
              5-Minute Setup Checklist (If You Ever Forget Where To Start)
            </h2>
            <p className="mt-1 text-xs text-[#787774]">
              Follow these five steps in order—each button jumps straight to the exact screen.
            </p>
            <div className="mt-4 divide-y divide-[#E9E9E7] dark:divide-[#2F2F2F]">
              {[
                {
                  step: '1',
                  title: 'Lock in your E2EE Passphrase & Save Your Recovery Key',
                  detail: 'Settings → Encryption & Sync. Protects your workspace at rest and lets you rotate keys cleanly.',
                  cta: 'Open Vault',
                  dest: 'settings-vault' as GuideTargetDestination,
                },
                {
                  step: '2',
                  title: 'Connect Google Gemini Antigravity, Claude, Codex, or ChatGPT via OAuth',
                  detail: 'Generate scoped Bearer tokens with hourly write caps and human approval gates.',
                  cta: 'Setup OAuth',
                  dest: 'settings-mcp' as GuideTargetDestination,
                },
                {
                  step: '3',
                  title: 'Hand Your Agents the Unified API Registry (/api/registry/llms.txt)',
                  detail: 'One URL teaches any coding agent all MCP tools, REST endpoints, and protected-row rules.',
                  cta: 'Open Registry',
                  dest: 'api-registry' as GuideTargetDestination,
                },
                {
                  step: '4',
                  title: 'Configure Visual Automations & Background 6-Hour Holds',
                  detail: 'Chain triggers with {page.title} / {author.name} variables and inspect execution logs.',
                  cta: 'Open Builder',
                  dest: 'enterprise-builder' as GuideTargetDestination,
                },
                {
                  step: '5',
                  title: 'Launch a Discord Bot or Link Google Drive Encrypted Backups',
                  detail: 'Store DISCORD_BOT_TOKEN in Secrets Vault and test /status or route encrypted SQLite snapshots to Drive.',
                  cta: 'Open Discord Bots',
                  dest: 'discord-bots' as GuideTargetDestination,
                },
              ].map((item) => (
                <div key={item.step} className="flex flex-wrap items-center justify-between gap-3 py-3 first:pt-0 last:pb-0">
                  <div className="flex items-start gap-3">
                    <span className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded border border-[#E9E9E7] bg-white font-mono text-[11px] font-semibold text-[#37352F] dark:border-[#3A3A3A] dark:bg-[#191919] dark:text-[#E6E5E1]">
                      {item.step}
                    </span>
                    <div>
                      <div className="text-xs font-medium text-[#37352F] dark:text-[#E6E5E1]">{item.title}</div>
                      <div className="text-xs text-[#787774]">{item.detail}</div>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => onNavigate(item.dest)}
                    className="inline-flex items-center gap-1 rounded border border-[#E9E9E7] bg-white px-2.5 py-1 text-xs font-medium text-[#37352F] hover:bg-[#F7F6F3] dark:border-[#3A3A3A] dark:bg-[#191919] dark:text-[#E6E5E1] dark:hover:bg-[#2A2A2A]"
                  >
                    {item.cta}
                    <ArrowRight className="h-3 w-3" />
                  </button>
                </div>
              ))}
            </div>
          </div>

          {/* Quick Jump to Playbook & Security */}
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-[#E9E9E7] p-4 dark:border-[#2F2F2F]">
            <div className="text-xs text-[#5C5A54] dark:text-[#A3A29E]">
              Want concrete examples for every feature or a clear checklist of security risks?
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setSection('features')}
                className="rounded-md bg-[#37352F] px-3 py-1.5 text-xs font-medium text-white hover:bg-[#2F2D28] dark:bg-[#E6E5E1] dark:text-[#191919]"
              >
                Browse Feature Playbook →
              </button>
              <button
                type="button"
                onClick={() => setSection('security')}
                className="rounded-md border border-[#E9E9E7] px-3 py-1.5 text-xs font-medium text-[#37352F] hover:bg-[#F7F6F3] dark:border-[#2F2F2F] dark:text-[#E6E5E1] dark:hover:bg-[#252525]"
              >
                Read Security Risks
              </button>
            </div>
          </div>
        </div>
      )}

      {/* SECTION 2: FEATURE PLAYBOOK */}
      {section === 'features' && (
        <div className="mt-6 space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="relative min-w-[240px] flex-1">
              <Search className="pointer-events-none absolute left-3 top-2.5 h-3.5 w-3.5 text-[#787774]" />
              <input
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search features, examples, or setup steps (e.g. Antigravity, Discord, Drive, Clerk)..."
                className="w-full rounded-md border border-[#E9E9E7] bg-white py-2 pl-8 pr-3 text-xs text-[#37352F] outline-none focus:border-[#2383E2] dark:border-[#2F2F2F] dark:bg-[#202020] dark:text-[#E6E5E1]"
              />
            </div>
            <div className="flex flex-wrap items-center gap-1">
              {[
                { id: 'all', label: 'All' },
                { id: 'workspace', label: 'Workspace' },
                { id: 'agents', label: 'Agents & MCP' },
                { id: 'automation', label: 'Automations & Bots' },
                { id: 'security', label: 'Storage & Security' },
              ].map((cat) => (
                <button
                  key={cat.id}
                  type="button"
                  onClick={() => setCategoryFilter(cat.id as typeof categoryFilter)}
                  className={`rounded-md px-2.5 py-1.5 text-xs font-medium transition-colors ${
                    categoryFilter === cat.id
                      ? 'bg-[#37352F] text-white dark:bg-[#E6E5E1] dark:text-[#191919]'
                      : 'border border-[#E9E9E7] text-[#5C5A54] hover:bg-[#F7F6F3] dark:border-[#2F2F2F] dark:text-[#A3A29E] dark:hover:bg-[#252525]'
                  }`}
                >
                  {cat.label}
                </button>
              ))}
            </div>
          </div>

          <div className="space-y-4">
            {filteredFeatures.map((feat) => (
              <div
                key={feat.id}
                className="rounded-lg border border-[#E9E9E7] bg-white p-5 dark:border-[#2F2F2F] dark:bg-[#1E1E1E]"
              >
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="flex items-start gap-2.5">
                    <div className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-md border border-[#E9E9E7] bg-[#FBFBFA] dark:border-[#333] dark:bg-[#252525]">
                      {feat.icon}
                    </div>
                    <div>
                      <h3 className="text-sm font-semibold text-[#37352F] dark:text-[#E6E5E1]">{feat.title}</h3>
                      <p className="mt-0.5 text-xs text-[#787774]">{feat.tagline}</p>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => onNavigate(feat.destination)}
                    className="inline-flex items-center gap-1 rounded-md border border-[#E9E9E7] px-2.5 py-1.5 text-xs font-medium text-[#37352F] hover:bg-[#F7F6F3] dark:border-[#333] dark:text-[#E6E5E1] dark:hover:bg-[#2A2A2A]"
                  >
                    {feat.actionLabel}
                    <ArrowRight className="h-3 w-3" />
                  </button>
                </div>

                <div className="mt-4 grid grid-cols-1 gap-4 border-t border-[#E9E9E7] pt-4 text-xs dark:border-[#2F2F2F] md:grid-cols-2">
                  <div className="space-y-2.5">
                    <div>
                      <div className="font-semibold text-[#37352F] dark:text-[#E6E5E1]">What it’s good for</div>
                      <p className="mt-0.5 leading-relaxed text-[#5C5A54] dark:text-[#A3A29E]">{feat.goodFor}</p>
                    </div>
                    <div>
                      <div className="font-semibold text-[#37352F] dark:text-[#E6E5E1]">Real-world example</div>
                      <p className="mt-0.5 leading-relaxed text-[#5C5A54] dark:text-[#A3A29E]">{feat.realExample}</p>
                    </div>
                    <div className="flex items-start gap-1.5 text-[#0F7B6C] dark:text-[#4DAA95]">
                      <Clock className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                      <span className="font-medium">{feat.timeSaved}</span>
                    </div>
                  </div>

                  <div>
                    <div className="font-semibold text-[#37352F] dark:text-[#E6E5E1]">How to set up & use it</div>
                    <ol className="mt-1.5 space-y-1.5 text-[#5C5A54] dark:text-[#A3A29E]">
                      {feat.howToSetup.map((step, i) => (
                        <li key={i} className="flex items-start gap-2 leading-relaxed">
                          <span className="mt-0.5 font-mono text-[10px] font-semibold text-[#787774]">{i + 1}.</span>
                          <span>{step}</span>
                        </li>
                      ))}
                    </ol>
                  </div>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* SECTION 3: SECURITY RISKS & BEST PRACTICES */}
      {section === 'security' && (
        <div className="mt-6 space-y-4">
          <div className="rounded-lg border border-[#E9E9E7] bg-[#FBFBFA] p-4 dark:border-[#2F2F2F] dark:bg-[#202020]">
            <div className="flex items-start gap-2.5">
              <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-[#D9730D]" />
              <div className="text-xs leading-relaxed text-[#5C5A54] dark:text-[#A3A29E]">
                <span className="font-semibold text-[#37352F] dark:text-[#E6E5E1]">
                  Plain-English Security Model:
                </span>{' '}
                Self-hosting gives you full sovereignty—and full responsibility for your keys and tokens. Below are the
                exact operational risks to watch out for and the built-in Folio safeguards that protect you.
              </div>
            </div>
          </div>

          <div className="space-y-3">
            {SECURITY_RISKS.map((item) => (
              <div
                key={item.title}
                className="rounded-lg border border-[#E9E9E7] bg-white p-4 dark:border-[#2F2F2F] dark:bg-[#1E1E1E]"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2 text-sm font-semibold text-[#37352F] dark:text-[#E6E5E1]">
                    <span
                      className={`font-mono text-[11px] font-semibold uppercase ${
                        item.severity === 'Critical'
                          ? 'text-[#E03E3E]'
                          : item.severity === 'High'
                            ? 'text-[#D9730D]'
                            : 'text-[#2383E2]'
                      }`}
                    >
                      [{item.severity}]
                    </span>
                    <span>{item.title}</span>
                  </div>
                  {item.actionLabel && item.destination && (
                    <button
                      type="button"
                      onClick={() => onNavigate(item.destination!)}
                      className="inline-flex items-center gap-1 rounded border border-[#E9E9E7] px-2.5 py-1 text-xs font-medium text-[#37352F] hover:bg-[#F7F6F3] dark:border-[#333] dark:text-[#E6E5E1] dark:hover:bg-[#2A2A2A]"
                    >
                      {item.actionLabel}
                      <ArrowRight className="h-3 w-3" />
                    </button>
                  )}
                </div>

                <div className="mt-3 grid grid-cols-1 gap-3 text-xs md:grid-cols-2">
                  <div>
                    <div className="font-medium text-[#787774]">The Risk</div>
                    <p className="mt-1 leading-relaxed text-[#5C5A54] dark:text-[#A3A29E]">{item.risk}</p>
                  </div>
                  <div>
                    <div className="flex items-center gap-1 font-medium text-[#0F7B6C] dark:text-[#4DAA95]">
                      <CheckCircle2 className="h-3.5 w-3.5" />
                      <span>How To Stay Safe</span>
                    </div>
                    <p className="mt-1 leading-relaxed text-[#5C5A54] dark:text-[#A3A29E]">{item.mitigation}</p>
                  </div>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
};
