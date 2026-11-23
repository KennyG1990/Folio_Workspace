import type { NotionBlock, NotionDatabase, NotionPage, WorkspaceState } from '../types/notion';
import { createHlcState, generateSequentialOrderKeys, tickHlc } from './crdt';

export const COVER_GALLERY = [
  {
    id: 'alpine-mist',
    label: 'Alpine Mist',
    url: '/src/assets/images/cover_alpine_mist_1795406611267.jpg',
  },
  {
    id: 'studio-stone',
    label: 'Travertine Studio',
    url: '/src/assets/images/cover_studio_desk_1795406611202.jpg',
  },
  {
    id: 'conservatory',
    label: 'Glass Conservatory',
    url: '/src/assets/images/cover_botanical_glass_1795406610480.jpg',
  },
];

export const ICON_CHOICES = [
  '📄', '📘', '🗂️', '🧭', '⚡', '🔐', '🧪', '📋', '📐', '🧩', '🌿', '🏔️', '📌', '⚙️', '🔖', '🧠',
];

function makeBlocks(
  items: Array<Omit<NotionBlock, 'id' | 'order' | 'hlc'>>,
  prefix: string,
  nextHlc: () => string
): Record<string, NotionBlock> {
  const keys = generateSequentialOrderKeys(items.length);
  const record: Record<string, NotionBlock> = {};
  items.forEach((item, idx) => {
    const id = `${prefix}_b${idx + 1}`;
    record[id] = {
      ...item,
      id,
      order: keys[idx],
      hlc: nextHlc(),
    };
  });
  return record;
}

export function createInitialWorkspace(deviceId = 'seed'): WorkspaceState {
  const SEED_TS = 1795334400000;
  let clock = createHlcState(deviceId, SEED_TS);
  const nextHlc = () => {
    const res = tickHlc(clock, SEED_TS);
    clock = res.next;
    return res.hlc;
  };

  const pageOrder = generateSequentialOrderKeys(6);
  const dbRowOrders = generateSequentialOrderKeys(6);

  const roadmapDb: NotionDatabase = {
    id: 'db_roadmap',
    title: 'Product Roadmap',
    icon: '🗂️',
    description: 'CRDT-synced engineering milestones with Table, Board, List, and Gallery views.',
    defaultView: 'table',
    groupByPropertyId: 'prop_status',
    hlc: nextHlc(),
    properties: [
      { id: 'prop_title', name: 'Feature', type: 'title', width: 340 },
      {
        id: 'prop_status',
        name: 'Status',
        type: 'status',
        options: ['Backlog', 'In Progress', 'In Review', 'Shipped'],
        width: 130,
      },
      {
        id: 'prop_priority',
        name: 'Priority',
        type: 'select',
        options: ['Critical', 'High', 'Medium', 'Low'],
        width: 110,
      },
      { id: 'prop_owner', name: 'Owner', type: 'person', width: 120 },
      { id: 'prop_due', name: 'Target Date', type: 'date', width: 125 },
      { id: 'prop_points', name: 'Effort', type: 'number', width: 85 },
      { id: 'prop_e2ee', name: 'Verified', type: 'checkbox', width: 85 },
    ],
    rows: {
      row_1: {
        id: 'row_1',
        cover: COVER_GALLERY[0].url,
        order: dbRowOrders[0],
        hlc: nextHlc(),
        properties: {
          prop_title: 'AES-256-GCM Client Vault Encryption',
          prop_status: 'Shipped',
          prop_priority: 'Critical',
          prop_owner: 'Elena M.',
          prop_due: '2026-11-10',
          prop_points: 8,
          prop_e2ee: true,
        },
      },
      row_2: {
        id: 'row_2',
        cover: COVER_GALLERY[1].url,
        order: dbRowOrders[1],
        hlc: nextHlc(),
        properties: {
          prop_title: 'Hybrid Logical Clock CRDT Sync Engine',
          prop_status: 'Shipped',
          prop_priority: 'Critical',
          prop_owner: 'Marcus T.',
          prop_due: '2026-11-15',
          prop_points: 13,
          prop_e2ee: true,
        },
      },
      row_3: {
        id: 'row_3',
        cover: COVER_GALLERY[2].url,
        order: dbRowOrders[2],
        hlc: nextHlc(),
        properties: {
          prop_title: 'MCP JSON-RPC 2.0 Server for Claude & Codex',
          prop_status: 'In Progress',
          prop_priority: 'High',
          prop_owner: 'Priya K.',
          prop_due: '2026-11-28',
          prop_points: 5,
          prop_e2ee: true,
        },
      },
      row_4: {
        id: 'row_4',
        order: dbRowOrders[3],
        hlc: nextHlc(),
        properties: {
          prop_title: 'OAuth 2.0 PKCE & Scoped Token Rotation',
          prop_status: 'In Review',
          prop_priority: 'High',
          prop_owner: 'Elena M.',
          prop_due: '2026-12-02',
          prop_points: 5,
          prop_e2ee: false,
        },
      },
      row_5: {
        id: 'row_5',
        order: dbRowOrders[4],
        hlc: nextHlc(),
        properties: {
          prop_title: 'Lossless Bidirectional Markdown Import/Export',
          prop_status: 'Shipped',
          prop_priority: 'Medium',
          prop_owner: 'Devon R.',
          prop_due: '2026-11-18',
          prop_points: 3,
          prop_e2ee: true,
        },
      },
      row_6: {
        id: 'row_6',
        order: dbRowOrders[5],
        hlc: nextHlc(),
        properties: {
          prop_title: 'Custom Outbound Webhook Routing Rules',
          prop_status: 'Backlog',
          prop_priority: 'Medium',
          prop_owner: 'Marcus T.',
          prop_due: '2026-12-12',
          prop_points: 5,
          prop_e2ee: false,
        },
      },
    },
  };

  const pages: Record<string, NotionPage> = {
    page_welcome: {
      id: 'page_welcome',
      title: 'Workspace Home',
      icon: '🧭',
      cover: COVER_GALLERY[0].url,
      parentId: null,
      pageType: 'page',
      isFavorite: true,
      isTrashed: false,
      mcpExposed: true,
      tags: ['Architecture', 'Handbook'],
      style: { font: 'sans', smallText: false, fullWidth: false },
      order: pageOrder[0],
      createdAt: SEED_TS,
      updatedAt: SEED_TS,
      hlc: nextHlc(),
      blocks: makeBlocks(
        [
          {
            type: 'callout',
            icon: '🔐',
            content:
              'Zero-latency local-first workspace. Every block is stored locally in IndexedDB, merged with conflict-free CRDTs, and encrypted with **AES-256-GCM** before syncing to your self-hosted **SQLite + Prisma** database.',
          },
          {
            type: 'heading2',
            content: 'Quick Navigation',
          },
          {
            type: 'paragraph',
            content:
              'Jump directly to [[Product Roadmap]] for multi-view databases (Table, Board, List, Gallery), review [[Engineering RFC: CRDT Sync]], or inspect your private [[Personal Security Vault]].',
          },
          {
            type: 'heading2',
            content: 'Editor Shortcuts & Full Markdown',
          },
          {
            type: 'bulleted_list',
            content: 'Type `/` on any line to insert headings, lists, to-dos, toggles, callouts, code blocks, or dividers.',
          },
          {
            type: 'bulleted_list',
            content: 'Use native Markdown triggers like `# `, `## `, `- `, `1. `, `[] `, `> `, and `---` as you write.',
          },
          {
            type: 'bulleted_list',
            content: 'Switch to **Markdown** view in the top bar for live split/raw `.md` editing, import, or lossless export.',
          },
          {
            type: 'heading2',
            content: 'Self-Hosted Readiness Checklist',
          },
          {
            type: 'todo',
            checked: true,
            content: 'SQLite database managed via type-safe Prisma schema',
          },
          {
            type: 'todo',
            checked: true,
            content: 'Client-side AES-256-GCM end-to-end encryption with exportable Recovery Key',
          },
          {
            type: 'todo',
            checked: true,
            content: 'Offline-first CRDT replication across browser tabs and devices',
          },
          {
            type: 'todo',
            checked: false,
            content: 'Connect Claude, Codex, or ChatGPT via Settings -> MCP & OAuth',
          },
          {
            type: 'toggle',
            collapsed: false,
            content: 'How MCP & OAuth 2.0 work alongside End-to-End Encryption',
            toggleBody:
              'By default, private pages stay 100% encrypted ciphertext inside SQLite. When you toggle "Agent Access" on a page, an explicit scoped projection is indexed so your authorized Codex, ChatGPT, Claude, or Custom Routing OAuth tokens can read or append Markdown without ever exposing your private vault key.',
          },
          {
            type: 'code',
            language: 'json',
            content: `{\n  "mcpServers": {\n    "folio": {\n      "url": "http://localhost:3000/api/mcp",\n      "headers": { "Authorization": "Bearer fl_live_..." }\n    }\n  }\n}`,
          },
        ],
        'welcome',
        nextHlc
      ),
    },

    page_roadmap: {
      id: 'page_roadmap',
      title: 'Product Roadmap',
      icon: '🗂️',
      cover: COVER_GALLERY[1].url,
      parentId: null,
      pageType: 'database',
      isFavorite: true,
      isTrashed: false,
      mcpExposed: true,
      tags: ['Engineering', 'Q4'],
      style: { font: 'sans', smallText: false, fullWidth: true },
      order: pageOrder[1],
      createdAt: SEED_TS + 1000,
      updatedAt: SEED_TS + 1000,
      hlc: nextHlc(),
      blocks: makeBlocks(
        [
          {
            type: 'paragraph',
            content:
              'Track every release milestone across **Table**, **Board**, **List**, and **Gallery** views. All cell edits replicate via CRDTs with sub-millisecond local response.',
          },
        ],
        'roadmap',
        nextHlc
      ),
      database: roadmapDb,
    },

    page_rfc: {
      id: 'page_rfc',
      title: 'Engineering RFC: CRDT Sync',
      icon: '📐',
      cover: COVER_GALLERY[2].url,
      parentId: 'page_welcome',
      pageType: 'page',
      isFavorite: false,
      isTrashed: false,
      mcpExposed: true,
      tags: ['RFC', 'Distributed Systems'],
      style: { font: 'serif', smallText: false, fullWidth: false },
      order: pageOrder[2],
      createdAt: SEED_TS + 2000,
      updatedAt: SEED_TS + 2000,
      hlc: nextHlc(),
      blocks: makeBlocks(
        [
          {
            type: 'quote',
            content:
              'Local writes must never block on the network. Convergence across offline devices must be mathematically deterministic.',
          },
          {
            type: 'heading2',
            content: '1. Hybrid Logical Clocks (HLC)',
          },
          {
            type: 'paragraph',
            content:
              'Each mutation stamps a monotonic `physical-counter-deviceId` vector. Because HLCs combine wall-clock proximity with logical causality, concurrent offline edits from two laptops always resolve to a single canonical winner with zero clock-drift ambiguity.',
          },
          {
            type: 'heading2',
            content: '2. Fractional Block Indexing',
          },
          {
            type: 'paragraph',
            content:
              'Blocks and database rows use base-62 lexicographic order keys. Reordering a block updates only that single block key rather than rewriting the entire document array, keeping encrypted delta payloads tiny.',
          },
          {
            type: 'divider',
            content: '',
          },
          {
            type: 'heading3',
            content: 'Related Documents',
          },
          {
            type: 'bulleted_list',
            content: 'Back to [[Workspace Home]]',
          },
          {
            type: 'bulleted_list',
            content: 'Track implementation progress in [[Product Roadmap]]',
          },
        ],
        'rfc',
        nextHlc
      ),
    },

    page_meetings: {
      id: 'page_meetings',
      title: 'Meeting Notes',
      icon: '📋',
      cover: null,
      parentId: null,
      pageType: 'page',
      isFavorite: false,
      isTrashed: false,
      mcpExposed: true,
      tags: ['Team', 'Sync'],
      style: { font: 'sans', smallText: false, fullWidth: false },
      order: pageOrder[3],
      createdAt: SEED_TS + 3000,
      updatedAt: SEED_TS + 3000,
      hlc: nextHlc(),
      blocks: makeBlocks(
        [
          {
            type: 'heading2',
            content: 'Weekly Systems Sync',
          },
          {
            type: 'paragraph',
            content:
              'Focus areas: SQLite WAL throughput, CRDT Sync latency benchmarks, Product Roadmap Q4 milestones, and Security Vault offline recovery verification.',
          },
          {
            type: 'heading3',
            content: 'Decisions',
          },
          {
            type: 'numbered_list',
            content: 'Keep Prisma SQLite schema strictly normalized with indexed HLC delta logs.',
          },
          {
            type: 'numbered_list',
            content: 'Limit external integrations strictly to Codex, ChatGPT, Claude MCP, and custom HTTP routing.',
          },
          {
            type: 'heading3',
            content: 'Action Items',
          },
          {
            type: 'todo',
            checked: true,
            content: 'Verify AES-256-GCM authentication tag rejection on tampered ciphertext',
          },
          {
            type: 'todo',
            checked: false,
            content: 'Publish OpenAPI schema for ChatGPT Custom Actions at /api/v1/openapi.json',
          },
        ],
        'meetings',
        nextHlc
      ),
    },

    page_vault: {
      id: 'page_vault',
      title: 'Personal Security Vault',
      icon: '🔐',
      cover: null,
      parentId: null,
      pageType: 'page',
      isFavorite: false,
      isTrashed: false,
      mcpExposed: false,
      tags: ['Private', 'Zero-Knowledge'],
      style: { font: 'mono', smallText: false, fullWidth: false },
      order: pageOrder[4],
      createdAt: SEED_TS + 4000,
      updatedAt: SEED_TS + 4000,
      hlc: nextHlc(),
      blocks: makeBlocks(
        [
          {
            type: 'callout',
            icon: '🛡️',
            content:
              'Agent Access is **disabled** on this page. It exists exclusively as AES-256-GCM ciphertext in SQLite and is never indexed for MCP or OAuth API queries.',
          },
          {
            type: 'heading2',
            content: 'Server Backup Procedures',
          },
          {
            type: 'bulleted_list',
            content: 'Snapshot `prisma/folio.db` nightly using `sqlite3 .backup` into encrypted off-site storage.',
          },
          {
            type: 'bulleted_list',
            content: 'Store your Folio Recovery Key in an offline password manager — without it, encrypted SQLite rows cannot be decrypted.',
          },
        ],
        'vault',
        nextHlc
      ),
    },
  };

  return {
    workspaceId: 'default',
    workspaceName: 'Folio Workspace',
    pages,
    lastHlc: nextHlc(),
    lastServerSeq: 0,
  };
}

export interface PageTemplate {
  id: string;
  name: string;
  icon: string;
  description: string;
  pageType: 'page' | 'database';
  cover?: string;
  blocks: Array<Omit<NotionBlock, 'id' | 'order' | 'hlc'>>;
}

export const PAGE_TEMPLATES: PageTemplate[] = [
  {
    id: 'tpl_meeting',
    name: 'Meeting Notes',
    icon: '📋',
    description: 'Structured agenda, discussion notes, and checkbox action items.',
    pageType: 'page',
    blocks: [
      { type: 'callout', icon: '🗓️', content: 'Attendees: · Date: · Facilitator:' },
      { type: 'heading2', content: 'Agenda' },
      { type: 'numbered_list', content: 'Review prior milestones' },
      { type: 'numbered_list', content: 'Unblock open engineering risks' },
      { type: 'heading2', content: 'Action Items' },
      { type: 'todo', checked: false, content: 'Assign owner and target date for next sprint' },
    ],
  },
  {
    id: 'tpl_rfc',
    name: 'Engineering RFC',
    icon: '📐',
    description: 'Context, proposed design, trade-offs, and rollout checklist.',
    pageType: 'page',
    cover: COVER_GALLERY[2].url,
    blocks: [
      { type: 'quote', content: 'One-sentence summary of the architectural problem and proposed solution.' },
      { type: 'heading2', content: 'Background & Goals' },
      { type: 'paragraph', content: 'Describe current system bottlenecks and measurable acceptance criteria.' },
      { type: 'heading2', content: 'Technical Design' },
      { type: 'code', language: 'typescript', content: 'interface SyncEnvelope {\n  hlc: string;\n  ciphertext: string;\n}' },
      { type: 'heading2', content: 'Rollout & Verification' },
      { type: 'todo', checked: false, content: 'Add deterministic unit tests and negative-path checks' },
    ],
  },
  {
    id: 'tpl_tracker',
    name: 'Project Tracker Database',
    icon: '🗂️',
    description: 'Multi-view database pre-configured with Table, Board, List, and Gallery views.',
    pageType: 'database',
    cover: COVER_GALLERY[1].url,
    blocks: [
      { type: 'paragraph', content: 'Use the view tabs below to organize deliverables by table, kanban board, list, or gallery.' },
    ],
  },
  {
    id: 'tpl_wiki',
    name: 'Knowledge Base Article',
    icon: '📘',
    description: 'Clean documentation page with collapsible toggles and callouts.',
    pageType: 'page',
    cover: COVER_GALLERY[0].url,
    blocks: [
      { type: 'callout', icon: '💡', content: 'Summary takeaway for readers scanning this document.' },
      { type: 'heading2', content: 'Overview' },
      { type: 'paragraph', content: 'Write clear, self-contained documentation with full Markdown support.' },
      { type: 'toggle', collapsed: false, content: 'Frequently Asked Questions', toggleBody: 'Add deep-dive details inside collapsible toggle blocks.' },
    ],
  },
];
