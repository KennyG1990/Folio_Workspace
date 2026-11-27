import type { NotionBlock, NotionDatabase, NotionPage, WorkspaceState } from '../types/notion';
import { createHlcState, generateSequentialOrderKeys, tickHlc } from './crdt';
import { COMPETITOR_TOOLS_CATALOG } from './saasSwitchingEngine';

// ============================================================================
// 1. Self-Hosted Launch Promotion Editions & Impulse-Buy Ownership Calculator
// ============================================================================

export const CURRENT_FOLIO_VERSION = '1.4.0';

export type LaunchLicenseEditionId = 'personal_launch' | 'pro_studio_launch';

export interface LaunchLicenseEdition {
  id: LaunchLicenseEditionId;
  name: string;
  badge: string;
  audienceSubtitle: string;
  launchPriceUsd: number;
  regularPriceUsd: number;
  discountPercent: number;
  seatLimit: number;
  summary: string;
  highlights: string[];
}

export const LAUNCH_LICENSE_EDITIONS: Record<LaunchLicenseEditionId, LaunchLicenseEdition> = {
  personal_launch: {
    id: 'personal_launch',
    name: 'Personal & Everyday Edition',
    badge: 'Launch Special · 72% Off',
    audienceSubtitle: 'For individuals, students, creators & everyday planning',
    launchPriceUsd: 19,
    regularPriceUsd: 69,
    discountPercent: 72,
    seatLimit: 2,
    summary:
      'Own your private notes, tasks, daily time-blocking, and voice assistant forever for less than one month of Sunsama.',
    highlights: [
      'One-time $19 payment — $0/month forever (no subscriptions)',
      'Run on your own PC/Mac, home server, NAS, or a $5/mo VPS',
      '1-click automatic updates when online + manual .tar.gz updates offline',
      'Client-side AES-256-GCM encryption + 1-click Markdown & CSV export',
      'Bring your own Gemini, OpenAI, Claude, or local Ollama model with zero caps',
    ],
  },
  pro_studio_launch: {
    id: 'pro_studio_launch',
    name: 'Pro & Client Studio Edition',
    badge: 'Most Popular · 74% Off',
    audienceSubtitle: 'For freelancers, consultants & small teams (up to 10 seats)',
    launchPriceUsd: 39,
    regularPriceUsd: 149,
    discountPercent: 74,
    seatLimit: 10,
    summary:
      'Everything in Personal plus interactive client proposals, e-signatures, booking pages, client portals, and team roles.',
    highlights: [
      'One-time $39 payment — replaces Notion + Sunsama + Calendly + HoneyBook',
      'Up to 10 team seats + unlimited external client portals & proposals',
      '1-click automatic & offline updates with automatic SQLite pre-update backup',
      'Import from Notion, Linear, Trello, Todoist & Obsidian in minutes',
      'Outbound client email alerts & HMAC-signed webhooks included',
    ],
  },
};

export interface LaunchOwnershipSavingsResult {
  seats: number;
  recommendedEdition: LaunchLicenseEditionId;
  oneTimeLaunchPriceUsd: number;
  regularOneTimePriceUsd: number;
  incumbentMonthlyUsd: number;
  incumbentAnnualUsd: number;
  incumbentThreeYearUsd: number;
  yearOneNetSavingsUsd: number;
  threeYearNetSavingsUsd: number;
  paybackDays: number | null;
  weeklyHoursReclaimed: number;
}

export function calculateLaunchOwnershipSavings(params: {
  selectedToolIds: string[];
  seats: number;
}): LaunchOwnershipSavingsResult {
  const seats = Math.max(1, Math.min(25, Math.round(params.seats || 1)));
  const selected = new Set(params.selectedToolIds);

  let incumbentMonthlyUsd = 0;
  let weeklyMinutesSaved = 0;
  const usesClientTools = selected.has('honeybook') || selected.has('calendly') || seats > 1;

  for (const tool of COMPETITOR_TOOLS_CATALOG) {
    if (!selected.has(tool.id)) continue;
    incumbentMonthlyUsd +=
      (tool.flatBaseMonthlyUsd ?? 0) + tool.pricePerSeatMonthlyUsd * seats;
    weeklyMinutesSaved += tool.weeklyGlueMinutesSavedPerSeat * seats;
  }

  const recommendedEdition: LaunchLicenseEditionId = usesClientTools
    ? 'pro_studio_launch'
    : 'personal_launch';
  const edition = LAUNCH_LICENSE_EDITIONS[recommendedEdition];

  const incumbentAnnualUsd = incumbentMonthlyUsd * 12;
  const incumbentThreeYearUsd = incumbentMonthlyUsd * 36;
  const yearOneNetSavingsUsd = incumbentAnnualUsd - edition.launchPriceUsd;
  const threeYearNetSavingsUsd = incumbentThreeYearUsd - edition.launchPriceUsd;

  const dailyIncumbentSpend = incumbentMonthlyUsd / 30;
  const paybackDays =
    dailyIncumbentSpend > 0
      ? Math.max(1, Math.ceil(edition.launchPriceUsd / dailyIncumbentSpend))
      : null;

  return {
    seats,
    recommendedEdition,
    oneTimeLaunchPriceUsd: edition.launchPriceUsd,
    regularOneTimePriceUsd: edition.regularPriceUsd,
    incumbentMonthlyUsd,
    incumbentAnnualUsd,
    incumbentThreeYearUsd,
    yearOneNetSavingsUsd,
    threeYearNetSavingsUsd,
    paybackDays,
    weeklyHoursReclaimed: Math.round((weeklyMinutesSaved / 60) * 10) / 10,
  };
}

// ============================================================================
// 2. Pure Version Comparison & Update Archive Security Allowlist
// ============================================================================

export function parseVersionSegments(raw: string): number[] | null {
  const cleaned = raw.trim().replace(/^v/i, '').split(/[-+]/)[0] ?? '';
  if (!cleaned || !/^\d+(\.\d+){1,3}$/.test(cleaned)) {
    return null;
  }
  const nums = cleaned.split('.').map((part) => Number.parseInt(part, 10));
  if (nums.some((n) => !Number.isFinite(n) || n < 0)) {
    return null;
  }
  return nums;
}

/**
 * Compares two version strings (`1.4.0` vs `1.5.0` or `2026.11.26` vs `2026.11.27`).
 * Returns:
 *  - `1` if `candidateVersion` is strictly newer than `currentVersion`
 *  - `0` if equal or unparseable
 *  - `-1` if `candidateVersion` is older than `currentVersion`
 */
export function compareReleaseVersions(
  currentVersion: string,
  candidateVersion: string
): -1 | 0 | 1 {
  const cur = parseVersionSegments(currentVersion);
  const cand = parseVersionSegments(candidateVersion);
  if (!cur || !cand) return 0;

  const len = Math.max(cur.length, cand.length);
  for (let i = 0; i < len; i += 1) {
    const a = cur[i] ?? 0;
    const b = cand[i] ?? 0;
    if (b > a) return 1;
    if (b < a) return -1;
  }
  return 0;
}

const ALLOWED_ROOT_ARCHIVE_FILES = new Set([
  'bun.lock',
  'firebase-applet-config.json',
  'index.html',
  'metadata.json',
  'package.json',
  'package-lock.json',
  'prisma/schema.prisma',
  'server.ts',
  'tsconfig.json',
  'vite.config.ts',
  'release-manifest.json',
]);

/**
 * Enforces the exact same path-traversal & secret/DB isolation contract as `deploy/pack.py`.
 * Rejects `..`, absolute paths, hidden dotfiles (`.env`, `.git`), `node_modules`, and `.db` files.
 */
export function isAllowedReleaseArchivePath(rawPath: string): boolean {
  if (!rawPath || typeof rawPath !== 'string') return false;
  const trimmed = rawPath.trim().replace(/^\.\//, '');
  if (!trimmed || trimmed.startsWith('/') || trimmed.includes('\\') || trimmed.includes('\0')) {
    return false;
  }

  const parts = trimmed.split('/');
  if (parts.some((p) => !p || p === '.' || p === '..' || p.startsWith('.') || p === 'node_modules')) {
    return false;
  }

  const lower = trimmed.toLowerCase();
  if (lower.endsWith('.db') || lower.endsWith('.db-journal') || lower.endsWith('.db-wal')) {
    return false;
  }

  if (ALLOWED_ROOT_ARCHIVE_FILES.has(trimmed)) {
    return true;
  }

  return parts[0] === 'src' || parts[0] === 'public' || parts[0] === 'dist';
}

export function generateSelfHostedDockerComposeYaml(params: {
  licenseKey?: string;
  updateFeedUrl?: string;
}): string {
  const licensePlaceholder = params.licenseKey?.trim() || 'FOLIO-SOV-PASTE_YOUR_KEY_HERE';
  const feedUrl = (params.updateFeedUrl?.trim() || 'https://updates.folio.local').replace(/\/+$/, '');
  return [
    'services:',
    '  folio:',
    '    build: .',
    '    container_name: folio-workspace',
    '    restart: unless-stopped',
    '    ports:',
    '      - "3000:3000"',
    '    volumes:',
    '      - ./folio-data:/data',
    '    environment:',
    '      NODE_ENV: "production"',
    '      DATABASE_URL: "file:/data/folio.db"',
    '      APP_URL: "http://localhost:3000"',
    `      FOLIO_LICENSE_KEY: "${licensePlaceholder}"`,
    `      FOLIO_UPDATE_FEED_URL: "${feedUrl}"`,
    '      # Optional: plug in your own AI or email keys (100% private, zero caps)',
    '      GEMINI_API_KEY: ""',
    '      RESEND_API_KEY: ""',
    '    healthcheck:',
    '      test: ["CMD", "node", "-e", "fetch(\'http://127.0.0.1:3000/api/health\').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"]',
    '      interval: 30s',
    '      timeout: 5s',
    '      retries: 3',
    '',
  ].join('\n');
}

// ============================================================================
// 3. Clean, Relatable Sandbox Showcase Workspace (Isolated from Owner Data)
// ============================================================================

function makeSandboxBlocks(
  items: Array<Omit<NotionBlock, 'id' | 'order' | 'hlc'>>,
  prefix: string,
  nextHlc: () => string
): Record<string, NotionBlock> {
  const keys = generateSequentialOrderKeys(items.length);
  const out: Record<string, NotionBlock> = {};
  items.forEach((item, idx) => {
    const id = `${prefix}_b${idx + 1}`;
    out[id] = {
      ...item,
      id,
      order: keys[idx],
      hlc: nextHlc(),
    };
  });
  return out;
}

export function createSandboxShowcaseWorkspace(deviceId = 'sandbox'): WorkspaceState {
  const SEED_TS = 1764180000000;
  let clock = createHlcState(deviceId, SEED_TS);
  const nextHlc = () => {
    const res = tickHlc(clock, SEED_TS);
    clock = res.next;
    return res.hlc;
  };

  const pageKeys = generateSequentialOrderKeys(4);
  const rowKeys = generateSequentialOrderKeys(4);

  const tasksDb: NotionDatabase = {
    id: 'db_sandbox_projects',
    title: 'Active Projects & Client Deliverables',
    icon: '🗂️',
    description: 'Track everyday projects, client milestones, and priorities in one board or table.',
    defaultView: 'table',
    groupByPropertyId: 'prop_status',
    hlc: nextHlc(),
    properties: [
      { id: 'prop_title', name: 'Task', type: 'title' },
      {
        id: 'prop_status',
        name: 'Status',
        type: 'select',
        options: ['Todo', 'In Progress', 'Review', 'Done'],
      },
      {
        id: 'prop_priority',
        name: 'Priority',
        type: 'select',
        options: ['High', 'Medium', 'Low'],
      },
      { id: 'prop_due', name: 'Target Date', type: 'date' },
    ],
    rows: {
      sb_r1: {
        id: 'sb_r1',
        order: rowKeys[0],
        hlc: nextHlc(),
        properties: {
          prop_title: 'Send website redesign proposal & kickoff timeline',
          prop_status: 'In Progress',
          prop_priority: 'High',
          prop_due: '2026-12-01',
        },
      },
      sb_r2: {
        id: 'sb_r2',
        order: rowKeys[1],
        hlc: nextHlc(),
        properties: {
          prop_title: 'Plan weekly grocery, workout & deep-focus blocks',
          prop_status: 'Todo',
          prop_priority: 'Medium',
          prop_due: '2026-12-02',
        },
      },
      sb_r3: {
        id: 'sb_r3',
        order: rowKeys[2],
        hlc: nextHlc(),
        properties: {
          prop_title: 'Import old Notion & Trello boards into private vault',
          prop_status: 'Todo',
          prop_priority: 'High',
          prop_due: '2026-12-03',
        },
      },
      sb_r4: {
        id: 'sb_r4',
        order: rowKeys[3],
        hlc: nextHlc(),
        properties: {
          prop_title: 'Publish read-only Client Portal snapshot for Q1 retainer',
          prop_status: 'Done',
          prop_priority: 'Medium',
          prop_due: '2026-11-26',
        },
      },
    },
  };

  const pages: Record<string, NotionPage> = {
    page_welcome: {
      id: 'page_welcome',
      title: 'Welcome to Your Private Workspace',
      icon: '🏡',
      cover: null,
      parentId: null,
      pageType: 'page',
      objectType: 'project',
      objectProperties: {
        status: 'Active',
        owner: 'You',
        nextAction: 'Try dragging a task onto Today’s timeline on Home',
      },
      isFavorite: true,
      isTrashed: false,
      style: { font: 'sans', smallText: false, fullWidth: false },
      tags: ['getting-started', 'private'],
      mcpExposed: false,
      order: pageKeys[0],
      createdAt: SEED_TS,
      updatedAt: SEED_TS,
      hlc: nextHlc(),
      blocks: makeSandboxBlocks(
        [
          {
            type: 'callout',
            icon: '✨',
            content:
              'Everything in this Live Sandbox runs privately in your browser. Edit pages, schedule tasks on Home, or test importing from Notion, Linear, Trello, and Todoist.',
          },
          {
            type: 'heading2',
            content: 'Quick things to try right now',
          },
          {
            type: 'todo',
            checked: false,
            content: 'Click +30m or +1h on Home to block focus time on Today’s schedule',
          },
          {
            type: 'todo',
            checked: false,
            content: 'Open Active Projects & Client Deliverables to switch between Table and Board views',
          },
          {
            type: 'todo',
            checked: true,
            content: 'Test 1-Click Portable Export (clean Markdown + CSV + SHA-256 manifest)',
          },
        ],
        'sb_welcome',
        nextHlc
      ),
    },
    page_sandbox_db: {
      id: 'page_sandbox_db',
      title: 'Active Projects & Client Deliverables',
      icon: '🗂️',
      cover: null,
      parentId: null,
      pageType: 'database',
      isFavorite: true,
      isTrashed: false,
      style: { font: 'sans', smallText: false, fullWidth: true },
      tags: ['projects', 'tasks'],
      mcpExposed: false,
      order: pageKeys[1],
      createdAt: SEED_TS,
      updatedAt: SEED_TS,
      hlc: nextHlc(),
      blocks: {},
      database: tasksDb,
    },
    page_sandbox_client: {
      id: 'page_sandbox_client',
      title: 'Brightside Studio — Retainer & Proposal',
      icon: '🤝',
      cover: null,
      parentId: null,
      pageType: 'page',
      objectType: 'project',
      objectProperties: {
        status: 'In Progress',
        owner: 'Studio Lead',
        nextAction: 'Finalize Q1 scope & share client portal link',
      },
      isFavorite: true,
      isTrashed: false,
      style: { font: 'sans', smallText: false, fullWidth: false },
      tags: ['client', 'retainer'],
      mcpExposed: false,
      order: pageKeys[2],
      createdAt: SEED_TS,
      updatedAt: SEED_TS,
      hlc: nextHlc(),
      blocks: makeSandboxBlocks(
        [
          {
            type: 'heading2',
            content: 'Scope Summary',
          },
          {
            type: 'paragraph',
            content:
              'When a client signs a proposal or books a call, Folio automatically adds kickoff action items into your Home backlog—no manual copy-pasting between apps.',
          },
          {
            type: 'todo',
            checked: false,
            content: 'Prepare kickoff agenda & design milestone checklist',
          },
          {
            type: 'todo',
            checked: false,
            content: 'Share read-only Client Portal link for weekly status updates',
          },
        ],
        'sb_client',
        nextHlc
      ),
    },
    page_sandbox_notes: {
      id: 'page_sandbox_notes',
      title: 'Personal Notes, Reading & Ideas',
      icon: '📓',
      cover: null,
      parentId: null,
      pageType: 'page',
      isFavorite: false,
      isTrashed: false,
      style: { font: 'serif', smallText: false, fullWidth: false },
      tags: ['personal', 'vault'],
      mcpExposed: false,
      order: pageKeys[3],
      createdAt: SEED_TS,
      updatedAt: SEED_TS,
      hlc: nextHlc(),
      blocks: makeSandboxBlocks(
        [
          {
            type: 'quote',
            content:
              'Your private pages are encrypted with AES-256-GCM before sync, and you can export 100% of your notes to standard Markdown anytime.',
          },
          {
            type: 'bulleted_list',
            content: 'Home renovation budget & contractor quotes',
          },
          {
            type: 'bulleted_list',
            content: 'Book highlights & weekend trip itinerary',
          },
        ],
        'sb_notes',
        nextHlc
      ),
    },
  };

  return {
    workspaceId: 'public_sandbox_demo',
    workspaceName: 'Demo Workspace',
    pages,
    lastHlc: nextHlc(),
    lastServerSeq: 0,
  };
}
