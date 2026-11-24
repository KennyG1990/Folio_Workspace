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

  const pageOrder = generateSequentialOrderKeys(16);
  const dbRowOrders = generateSequentialOrderKeys(6);

  const roadmapDb: NotionDatabase = {
    id: 'db_roadmap',
    title: 'Product Roadmap',
    icon: '🗂️',
    description: 'CRDT-synced engineering milestones with Table, Board, List, and Gallery views.',
    defaultView: 'table',
    groupByPropertyId: 'prop_status',
    activeViewId: 'view_roadmap_all',
    savedViews: [
      {
        id: 'view_roadmap_all',
        name: 'All milestones',
        layout: 'table',
        filterConjunction: 'and',
        filters: [],
        sorts: [],
        groupByPropertyId: 'prop_status',
      },
      {
        id: 'view_roadmap_active',
        name: 'Active & review',
        layout: 'board',
        filterConjunction: 'or',
        filters: [
          { id: 'rf_1', propId: 'prop_status', operator: 'equals', value: 'In Progress' },
          { id: 'rf_2', propId: 'prop_status', operator: 'equals', value: 'In Review' },
        ],
        sorts: [{ id: 'rs_1', propId: 'prop_points', direction: 'desc' }],
        groupByPropertyId: 'prop_status',
      },
      {
        id: 'view_roadmap_shipped',
        name: 'Verified shipped',
        layout: 'table',
        filterConjunction: 'and',
        filters: [
          { id: 'rf_3', propId: 'prop_status', operator: 'equals', value: 'Shipped' },
          { id: 'rf_4', propId: 'prop_e2ee', operator: 'is_checked' },
        ],
        sorts: [{ id: 'rs_2', propId: 'prop_due', direction: 'desc' }],
        groupByPropertyId: 'prop_status',
      },
    ],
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
      { id: 'prop_internal_cost', name: 'Internal Cost ($)', type: 'number', format: 'currency', sensitive: true, width: 135 },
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
          prop_internal_cost: 24000,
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
          prop_internal_cost: 39000,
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
          prop_internal_cost: 15000,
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
          prop_internal_cost: 16500,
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
          prop_internal_cost: 9000,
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
          prop_internal_cost: 14500,
          prop_e2ee: false,
        },
      },
    },
  };

  const sprintRowOrders = generateSequentialOrderKeys(3);
  const sprintsDb: NotionDatabase = {
    id: 'db_sprints',
    title: 'Sprint Execution',
    icon: '⚡',
    description: 'Cross-database relations, multi-hop rollups, formulas, and one-click conditional action buttons.',
    defaultView: 'table',
    groupByPropertyId: 'sp_status',
    hlc: nextHlc(),
    properties: [
      { id: 'sp_title', name: 'Sprint', type: 'title', width: 195 },
      {
        id: 'sp_status',
        name: 'Status',
        type: 'status',
        options: ['Planned', 'Active', 'Completed'],
        width: 110,
      },
      { id: 'sp_lead', name: 'Lead', type: 'person', width: 95 },
      {
        id: 'sp_milestones',
        name: 'Milestones',
        type: 'relation',
        relationDatabasePageId: 'page_roadmap',
        width: 205,
      },
      {
        id: 'sp_total_effort',
        name: 'Total Effort',
        type: 'rollup',
        rollupRelationPropId: 'sp_milestones',
        rollupTargetPropId: 'prop_points',
        rollupAggregation: 'sum',
        format: 'number',
        width: 95,
      },
      {
        id: 'sp_done_pct',
        name: 'Verified %',
        type: 'rollup',
        rollupRelationPropId: 'sp_milestones',
        rollupTargetPropId: 'prop_e2ee',
        rollupAggregation: 'percent_checked',
        format: 'percent',
        width: 90,
      },
      {
        id: 'sp_velocity',
        name: 'Velocity',
        type: 'formula',
        formula: 'round(prop("Total Effort") * 10, 0)',
        format: 'number',
        width: 95,
      },
      {
        id: 'sp_action',
        name: 'Action',
        type: 'button',
        buttonConfig: {
          label: 'Complete Sprint',
          style: 'emerald',
          condition: { operator: 'not_equals', propId: 'sp_status', value: 'Completed' },
          actions: [{ kind: 'set_row_property', propId: 'sp_status', value: 'Completed' }],
          elseActions: [{ kind: 'set_row_property', propId: 'sp_status', value: 'Active' }],
        },
        width: 135,
      },
    ],
    rows: {
      sp_row_1: {
        id: 'sp_row_1',
        order: sprintRowOrders[0],
        hlc: nextHlc(),
        properties: {
          sp_title: 'Sprint 42 · Vault & CRDT Core',
          sp_status: 'Completed',
          sp_lead: 'Elena M.',
          sp_milestones: ['row_1', 'row_2', 'row_5'],
        },
      },
      sp_row_2: {
        id: 'sp_row_2',
        order: sprintRowOrders[1],
        hlc: nextHlc(),
        properties: {
          sp_title: 'Sprint 43 · Agent Consent & MCP',
          sp_status: 'Active',
          sp_lead: 'Priya K.',
          sp_milestones: ['row_3', 'row_4'],
        },
      },
      sp_row_3: {
        id: 'sp_row_3',
        order: sprintRowOrders[2],
        hlc: nextHlc(),
        properties: {
          sp_title: 'Sprint 44 · Outbound Automation',
          sp_status: 'Planned',
          sp_lead: 'Marcus T.',
          sp_milestones: ['row_6'],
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
      mcpConsentHlc: nextHlc(),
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
            type: 'synced_block',
            syncGroupId: 'sync_release_guardrails',
            content:
              'Release Invariant: Private pages send ID-only consent clocks on revocation; sensitive columns are stripped in browser memory before AES-256-GCM snapshot encryption.',
          },
          {
            type: 'columns',
            content: '',
            columns: [
              { id: 'col_w1', content: 'Local-First CRDTs\nZero-latency offline edits with monotonic Hybrid Logical Clocks.' },
              { id: 'col_w2', content: 'Zero-Knowledge Sharing\nMask sensitive database columns in memory before encrypting links.' },
            ],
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
      mcpConsentHlc: nextHlc(),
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
      objectType: 'decision',
      objectProperties: {
        status: 'Accepted',
        deciders: 'Core Architecture Group',
        effectiveDate: '2026-11-15',
        impact: 'High',
      },
      isFavorite: false,
      isTrashed: false,
      mcpExposed: true,
      mcpConsentHlc: nextHlc(),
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
            type: 'synced_block',
            syncGroupId: 'sync_release_guardrails',
            content:
              'Release Invariant: Private pages send ID-only consent clocks on revocation; sensitive columns are stripped in browser memory before AES-256-GCM snapshot encryption.',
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
      objectType: 'meeting',
      objectProperties: {
        date: '2026-11-23',
        attendees: 'Elena M., Marcus T., Priya K.',
        facilitator: 'Elena M.',
        outcome: 'Aligned',
      },
      isFavorite: false,
      isTrashed: false,
      mcpExposed: true,
      mcpConsentHlc: nextHlc(),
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
      mcpConsentHlc: nextHlc(),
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

    page_sprints: {
      id: 'page_sprints',
      title: 'Sprint Execution & Deckwright Ops',
      icon: '⚡',
      cover: null,
      parentId: null,
      pageType: 'database',
      objectType: 'project',
      isPinnedProject: true,
      objectProperties: {
        owner: '',
        status: 'Active Build',
        outcome: 'Deliver Sprint 43 offline sync while keeping Deckwright shared proxy within 640MB heap.',
        currentWorkItemId: 'page_roadmap:row_2',
        nextAction: 'Reconnect expired Deckwright GitHub Actions feed token',
        nextActionOwner: 'Ken',
        nextActionTargetId: 'page_sprints',
        blockerSummary: 'Deckwright GitHub Actions deployment feed token expired 6h ago',
        blockerDependencyId: 'page_roadmap:row_6',
        blockerUnblocker: 'Ken',
        repositoryUrl: 'https://github.com/KennyG1990/Folio_Workspace',
        targetDate: '2026-12-05',
        horizon: 'Q4 2026',
        externalFieldsJson: JSON.stringify([
          {
            field: 'deckwright_actions_feed',
            label: 'Deckwright GitHub Feed',
            authority: 'github',
            sourceRef: 'GitHub Actions · Deckwright',
            lastValue: 'Release A (v1.4.1) healthy',
            lastObservedAt: new Date(SEED_TS - 6 * 3600 * 1000).toISOString(),
            refreshStatus: 'disconnected',
            errorSummary: 'OAuth refresh token expired',
          },
        ]),
        evidenceRecordsJson: JSON.stringify([
          {
            id: 'ev_deckwright_rel_a',
            projectId: 'page_sprints',
            claimKey: 'release_ci',
            claimLabel: 'Release A CI & Coexistence Gate',
            milestoneLabel: 'Release A (v1.4.1)',
            sourceKind: 'github_ci',
            sourceLabel: 'GitHub Actions #392',
            sourceId: 'gh_392',
            subjectRevision: 'v1.4.1',
            expectedRevision: 'v1.4.1',
            method: 'pack.py + 640MB heap suite',
            observedAt: new Date(SEED_TS - 22 * 3600 * 1000).toISOString(),
            recordedBy: 'github-actions',
            outcome: 'pass',
          },
          {
            id: 'ev_deckwright_rel_b',
            projectId: 'page_sprints',
            claimKey: 'release_b_gate',
            claimLabel: 'Release B Candidate Verification',
            milestoneLabel: 'Release B (v1.4.2-rc1)',
            sourceKind: 'github_ci',
            sourceLabel: 'GitHub Actions #392',
            sourceId: 'gh_392',
            subjectRevision: 'v1.4.1',
            expectedRevision: 'v1.4.2-rc1',
            method: 'Live rollout overlap check',
            observedAt: new Date(SEED_TS - 22 * 3600 * 1000).toISOString(),
            recordedBy: 'github-actions',
            outcome: 'pass',
          },
        ]),
      },
      isFavorite: true,
      isTrashed: false,
      mcpExposed: true,
      mcpConsentHlc: nextHlc(),
      tags: ['Engineering', 'Sprints'],
      style: { font: 'sans', smallText: false, fullWidth: true },
      order: pageOrder[5],
      createdAt: SEED_TS + 5000,
      updatedAt: SEED_TS + 5000,
      hlc: nextHlc(),
      blocks: makeBlocks(
        [
          {
            type: 'paragraph',
            content:
              'Cross-database execution board linked directly to [[Product Roadmap]]. Rollups sum milestone effort and verification rate automatically; click **Complete Sprint** to run conditional row rules.',
          },
        ],
        'sprints',
        nextHlc
      ),
      database: sprintsDb,
    },

    page_person_elena: {
      id: 'page_person_elena',
      title: 'Elena Rostova',
      icon: '👤',
      cover: null,
      parentId: null,
      pageType: 'page',
      objectType: 'person',
      objectProperties: {
        role: 'Principal Cryptography Engineer',
        organization: 'Folio Core Systems',
        email: 'elena@folio.local',
        timezone: 'UTC-08:00 (PST)',
      },
      isFavorite: false,
      isTrashed: false,
      mcpExposed: true,
      mcpConsentHlc: nextHlc(),
      tags: ['Team', 'Zero-Knowledge'],
      style: { font: 'sans', smallText: false, fullWidth: false },
      order: pageOrder[6],
      createdAt: SEED_TS + 6000,
      updatedAt: SEED_TS + 6000,
      hlc: nextHlc(),
      blocks: makeBlocks(
        [
          {
            type: 'paragraph',
            content:
              'Leads client-side AES-256-GCM vault encryption, dedicated consent clocks (`mcpConsentHlc`), and property-masked zero-knowledge snapshots across [[Product Roadmap]] and [[Sprint Execution & Deckwright Ops]].',
          },
        ],
        'person_elena',
        nextHlc
      ),
    },

    page_proj_folio_rollout: {
      id: 'page_proj_folio_rollout',
      title: 'Folio Live Rollout & Runtime Gate',
      icon: '🚀',
      cover: null,
      parentId: null,
      pageType: 'page',
      objectType: 'project',
      isPinnedProject: true,
      objectProperties: {
        owner: 'Ken',
        status: 'Stabilizing',
        outcome: 'Promote Folio as the daily technical workspace with verified evidence and zero-downtime overlapping deploys.',
        currentWorkItemId: 'page_runtime_check_spec',
        nextAction: 'Execute live runtime check for build 98bd68a once staging switches off 84c102e',
        nextActionOwner: 'Ken',
        nextActionTargetId: 'page_runtime_check_spec',
        blockerSummary: 'Test server is still running build 84c102e; live runtime check awaits deploy of 98bd68a',
        blockerDependencyId: 'page_runtime_check_spec',
        blockerUnblocker: 'Ken',
        workingDocIds: 'page_runtime_check_spec,page_rfc',
        repositoryUrl: 'https://github.com/KennyG1990/Folio_Workspace',
        targetDate: '2026-11-30',
        horizon: 'Q4 2026',
        unverifiedClaim: 'Draft summary claims 98bd68a live runtime check is already complete',
        externalFieldsJson: JSON.stringify([
          {
            field: 'github_ci_state',
            label: 'GitHub CI (Commit 98bd68a)',
            authority: 'github',
            sourceRef: 'KennyG1990/Folio_Workspace · Actions #418',
            sourceUrl: 'https://github.com/KennyG1990/Folio_Workspace/actions',
            lastValue: 'Passed CI on commit 98bd68a',
            lastObservedAt: new Date(SEED_TS - 2 * 3600 * 1000).toISOString(),
            refreshStatus: 'ok',
          },
          {
            field: 'staging_installed_build',
            label: 'Installed Staging Build',
            authority: 'github',
            sourceRef: 'Hetzner Release Probe',
            lastValue: 'Running build 84c102e (awaiting 98bd68a cutover)',
            lastObservedAt: new Date(SEED_TS - 45 * 60 * 1000).toISOString(),
            refreshStatus: 'ok',
          },
        ]),
        evidenceRecordsJson: JSON.stringify([
          {
            id: 'ev_folio_ci_98bd68a',
            projectId: 'page_proj_folio_rollout',
            claimKey: 'tested_commit',
            claimLabel: 'Tested Commit CI (98bd68a)',
            milestoneLabel: 'Release 98bd68a',
            sourceKind: 'github_ci',
            sourceLabel: 'GitHub Actions #418',
            sourceId: 'gh_run_418',
            sourceUrl: 'https://github.com/KennyG1990/Folio_Workspace/actions',
            subjectRevision: '98bd68a',
            expectedRevision: '98bd68a',
            method: '137 unit tests + tsc + rollout.py plan',
            observedAt: new Date(SEED_TS - 2 * 3600 * 1000).toISOString(),
            recordedBy: 'github-actions',
            outcome: 'pass',
          },
          {
            id: 'ev_folio_installed_84c102e',
            projectId: 'page_proj_folio_rollout',
            claimKey: 'installed_build',
            claimLabel: 'Installed Server Build (84c102e vs 98bd68a)',
            milestoneLabel: 'Release 98bd68a',
            sourceKind: 'deployment',
            sourceLabel: 'Hetzner Caddy X-Folio-Release',
            sourceId: 'hetzner_caddy_probe',
            subjectRevision: '84c102e',
            expectedRevision: '98bd68a',
            method: 'HTTPS header probe',
            observedAt: new Date(SEED_TS - 45 * 60 * 1000).toISOString(),
            recordedBy: 'rollout-monitor',
            outcome: 'open',
          },
          {
            id: 'ev_folio_live_check',
            projectId: 'page_proj_folio_rollout',
            claimKey: 'live_acceptance',
            claimLabel: 'Live Acceptance & WebSocket Coexistence Check',
            milestoneLabel: 'Release 98bd68a',
            sourceKind: 'runtime_check',
            sourceLabel: 'Runtime Verification Spec',
            sourceId: 'page_runtime_check_spec',
            restrictedPageId: 'page_runtime_check_spec',
            subjectRevision: '98bd68a',
            expectedRevision: '98bd68a',
            method: 'Live browser + WSS /ws/collab check',
            observedAt: new Date(SEED_TS - 30 * 60 * 1000).toISOString(),
            recordedBy: 'Ken',
            outcome: 'open',
          },
          {
            id: 'ev_folio_private_vault_audit',
            projectId: 'page_proj_folio_rollout',
            claimKey: 'vault_isolation',
            claimLabel: 'Private Vault Zero-Knowledge Audit',
            milestoneLabel: 'Release 98bd68a',
            sourceKind: 'folio_page',
            sourceLabel: 'Personal Security Vault — Ciphertext Audit',
            sourceId: 'page_vault',
            restrictedPageId: 'page_vault',
            subjectRevision: '98bd68a',
            expectedRevision: '98bd68a',
            method: 'Network payload inspection',
            observedAt: new Date(SEED_TS - 3 * 3600 * 1000).toISOString(),
            recordedBy: 'Ken',
            outcome: 'pass',
          },
        ]),
      },
      isFavorite: true,
      isTrashed: false,
      mcpExposed: true,
      mcpConsentHlc: nextHlc(),
      tags: ['Release', 'Continuity'],
      style: { font: 'sans', smallText: false, fullWidth: false },
      order: pageOrder[7],
      createdAt: SEED_TS + 7000,
      updatedAt: SEED_TS + 9500,
      hlc: nextHlc(),
      blocks: makeBlocks(
        [
          {
            type: 'paragraph',
            content:
              'Canonical rollout coordination page tying CI commit observations, installed server builds, [[Build 98bd68a Runtime Check Spec]], and [[Require Live Runtime Check Before Promotion]] together on one screen.',
          },
        ],
        'proj_folio',
        nextHlc
      ),
    },

    page_runtime_check_spec: {
      id: 'page_runtime_check_spec',
      title: 'Build 98bd68a Runtime Check Spec',
      icon: '🧪',
      cover: null,
      parentId: 'page_proj_folio_rollout',
      pageType: 'page',
      isFavorite: false,
      isTrashed: false,
      mcpExposed: true,
      mcpConsentHlc: nextHlc(),
      tags: ['Release', 'QA'],
      style: { font: 'sans', smallText: false, fullWidth: false },
      order: pageOrder[8],
      createdAt: SEED_TS + 7200,
      updatedAt: SEED_TS + 9600,
      hlc: '1795334409600-0001-seed',
      blocks: {
        rt_spec_b1: {
          id: 'rt_spec_b1',
          type: 'heading2',
          content: 'Live Cutover Verification Steps',
          order: 'a0',
          hlc: '1795334409600-0001-seed',
        },
        rt_spec_b2: {
          id: 'rt_spec_b2',
          type: 'todo',
          checked: true,
          content: 'Confirm CI green on commit 98bd68a and additive SQLite rollout plan',
          order: 'a1',
          hlc: '1795334409600-0001-seed',
        },
        rt_spec_b3: {
          id: 'rt_spec_b3',
          type: 'todo',
          checked: false,
          content: 'Verify browser rejoins /ws/collab and hmrPort = null after Hetzner switches off 84c102e',
          order: 'a2',
          hlc: '1795334409600-0001-seed',
        },
      },
    },

    page_dec_compile_only: {
      id: 'page_dec_compile_only',
      title: 'Gate Promotions on Compile & Unit Tests Only',
      icon: '📐',
      cover: null,
      parentId: 'page_proj_folio_rollout',
      pageType: 'page',
      objectType: 'decision',
      objectProperties: {
        status: 'Superseded',
        deciders: 'Ken',
        choice: 'Promote releases immediately once tsc and unit tests pass in CI',
        rationale: 'Minimized manual verification steps during early prototyping',
        alternativesConsidered: 'Staging browser smoke suite',
        effectiveDate: '2026-11-02',
        impact: 'High',
      },
      isFavorite: false,
      isTrashed: false,
      mcpExposed: true,
      mcpConsentHlc: nextHlc(),
      tags: ['Decision', 'Release'],
      style: { font: 'sans', smallText: false, fullWidth: false },
      order: pageOrder[9],
      createdAt: SEED_TS + 7400,
      updatedAt: SEED_TS + 7400,
      hlc: nextHlc(),
      blocks: makeBlocks(
        [
          {
            type: 'paragraph',
            content:
              'Superseded after a Vite middleware WebSocket port fallback passed static compilation yet threw an unhandled rejection behind the Cloud Run / Caddy reverse proxy.',
          },
        ],
        'dec_compile',
        nextHlc
      ),
    },

    page_dec_live_gate: {
      id: 'page_dec_live_gate',
      title: 'Require Live Runtime Check Before Promotion',
      icon: '📐',
      cover: null,
      parentId: 'page_proj_folio_rollout',
      pageType: 'page',
      objectType: 'decision',
      objectProperties: {
        status: 'Accepted',
        deciders: 'Ken',
        choice: 'Require an observed live browser + WebSocket handshake check on the deployed revision before marking a release complete',
        rationale: 'Static builds cannot prove reverse-proxy WebSocket upgrades or retained bundle availability across live rollouts',
        alternativesConsidered: 'Synthetic HTTP 200 /api/health check only',
        supersedesDecisionId: 'page_dec_compile_only',
        effectiveDate: '2026-11-23',
        impact: 'High',
      },
      isFavorite: false,
      isTrashed: false,
      mcpExposed: true,
      mcpConsentHlc: nextHlc(),
      tags: ['Decision', 'Release'],
      style: { font: 'sans', smallText: false, fullWidth: false },
      order: pageOrder[10],
      createdAt: SEED_TS + 7600,
      updatedAt: SEED_TS + 9400,
      hlc: nextHlc(),
      blocks: makeBlocks(
        [
          {
            type: 'paragraph',
            content:
              'Supersedes [[Gate Promotions on Compile & Unit Tests Only]]. Every production candidate must record tested commit CI, installed server build, and live browser acceptance separately.',
          },
        ],
        'dec_live_gate',
        nextHlc
      ),
    },

    page_proj_kotor_switch: {
      id: 'page_proj_kotor_switch',
      title: 'KotOR Module Continuity & Combat Engine',
      icon: '⚔️',
      cover: null,
      parentId: null,
      pageType: 'page',
      objectType: 'project',
      isPinnedProject: true,
      objectProperties: {
        owner: 'Ken',
        status: 'Active Build',
        outcome: 'Migrate KotOR engineering specs, preserve binary walkmesh checksums, and finalize the 3000ms combat queue.',
        currentWorkItemId: 'page_dec_kotor_round',
        nextAction: 'Decide on 3000ms server-authoritative combat round RFC',
        nextActionOwner: 'Ken',
        nextActionTargetId: 'page_dec_kotor_round',
        blockerSummary: 'Waiting on QA fixture walkmesh checksum sign-off before locking module importer',
        blockerDependencyId: 'page_dec_kotor_round',
        blockerUnblocker: 'Ken',
        workingDocIds: 'page_roadmap',
        repositoryUrl: 'https://github.com/KennyG1990/KotOR_Workspace',
        targetDate: '2026-12-12',
        horizon: 'Q4 2026',
        evidenceRecordsJson: JSON.stringify([
          {
            id: 'ev_kotor_importer_sha',
            projectId: 'page_proj_kotor_switch',
            claimKey: 'importer_idempotency',
            claimLabel: 'Idempotent Importer & Attachment SHA-256 Check',
            milestoneLabel: 'Milestone 1',
            sourceKind: 'github_ci',
            sourceLabel: 'KotOR Importer Suite',
            sourceId: 'kotor_ci_88',
            subjectRevision: 'd20-r4',
            expectedRevision: 'd20-r4',
            method: 'Double-import zero-duplicate + binary SHA-256 check',
            observedAt: new Date(SEED_TS - 4 * 3600 * 1000).toISOString(),
            recordedBy: 'ci-runner',
            outcome: 'pass',
          },
        ]),
      },
      isFavorite: false,
      isTrashed: false,
      mcpExposed: true,
      mcpConsentHlc: nextHlc(),
      tags: ['KotOR', 'GameDev'],
      style: { font: 'sans', smallText: false, fullWidth: false },
      order: pageOrder[11],
      createdAt: SEED_TS + 8000,
      updatedAt: SEED_TS + 9200,
      hlc: nextHlc(),
      blocks: makeBlocks(
        [
          {
            type: 'paragraph',
            content:
              'Tracks active KotOR engineering handoffs, [[Deterministic 3000ms Combat Round Decision]], and shared backlog items in [[Product Roadmap]].',
          },
        ],
        'proj_kotor',
        nextHlc
      ),
    },

    page_dec_kotor_round: {
      id: 'page_dec_kotor_round',
      title: 'Deterministic 3000ms Combat Round Decision',
      icon: '📐',
      cover: null,
      parentId: 'page_proj_kotor_switch',
      pageType: 'page',
      objectType: 'decision',
      objectProperties: {
        status: 'Proposed',
        deciders: 'Ken',
        choice: 'Enforce fixed 3000ms round boundaries independent of flurry animation length',
        rationale: 'Prevents dual-wield animation overlap from delaying Force power resolution',
        alternativesConsidered: 'Animation-callback driven action queue',
        effectiveDate: '2026-11-25',
        impact: 'High',
      },
      isFavorite: false,
      isTrashed: false,
      mcpExposed: true,
      mcpConsentHlc: nextHlc(),
      tags: ['KotOR', 'Decision'],
      style: { font: 'sans', smallText: false, fullWidth: false },
      order: pageOrder[12],
      createdAt: SEED_TS + 8200,
      updatedAt: SEED_TS + 9300,
      hlc: '1795334409300-0001-seed',
      blocks: makeBlocks(
        [
          {
            type: 'paragraph',
            content:
              'Open architecture decision awaiting final sign-off from Ken before the KotOR combat queue handoff merges.',
          },
        ],
        'dec_kotor',
        nextHlc
      ),
    },

    page_decision_ledger: {
      id: 'page_decision_ledger',
      title: 'AiLive - Decision ledger: questions waiting on Ken',
      icon: '🗂️',
      cover: null,
      parentId: 'page_proj_folio_rollout',
      pageType: 'database',
      isFavorite: true,
      isTrashed: false,
      mcpExposed: true,
      mcpConsentHlc: nextHlc(),
      viewCount: 41,
      tags: ['Decisions', 'Continuity'],
      style: { font: 'sans', smallText: true, fullWidth: true },
      order: pageOrder[13],
      createdAt: SEED_TS + 8600,
      updatedAt: SEED_TS + 9800,
      hlc: nextHlc(),
      blocks: makeBlocks(
        [
          {
            type: 'paragraph',
            content:
              'Every open architecture and workflow question waiting on a ruling. Rows stay open until answered; rulings are recorded and never deleted.',
          },
        ],
        'dec_ledger',
        nextHlc
      ),
      database: ((): NotionDatabase => {
        const ledgerRowKeys = generateSequentialOrderKeys(8);
        return {
          id: 'db_decision_ledger',
          title: 'AiLive - Decision ledger: questions waiting on Ken',
          icon: '🗂️',
          description: 'Open rulings categorized by Area with blocking status, default policy in force, and Codex recommendation.',
          defaultView: 'table',
          groupByPropertyId: 'dl_area',
          activeViewId: 'view_dl_all',
          savedViews: [
            {
              id: 'view_dl_all',
              name: 'All rulings',
              layout: 'table',
              filterConjunction: 'and',
              filters: [],
              sorts: [],
              groupByPropertyId: 'dl_area',
            },
            {
              id: 'view_dl_blockers',
              name: 'Open blockers',
              layout: 'table',
              filterConjunction: 'and',
              filters: [
                { id: 'dlf_1', propId: 'dl_status', operator: 'equals', value: 'Open' },
                { id: 'dlf_2', propId: 'dl_blocks_work', operator: 'is_checked' },
              ],
              sorts: [{ id: 'dls_1', propId: 'dl_asked', direction: 'desc' }],
              groupByPropertyId: 'dl_area',
            },
            {
              id: 'view_dl_board',
              name: 'By area board',
              layout: 'board',
              filterConjunction: 'and',
              filters: [],
              sorts: [],
              groupByPropertyId: 'dl_area',
            },
            {
              id: 'view_dl_answered',
              name: 'Answered',
              layout: 'table',
              filterConjunction: 'and',
              filters: [
                { id: 'dlf_3', propId: 'dl_status', operator: 'equals', value: 'Answered' },
              ],
              sorts: [{ id: 'dls_2', propId: 'dl_asked', direction: 'desc' }],
              groupByPropertyId: 'dl_area',
            },
          ],
          hlc: nextHlc(),
          properties: [
            { id: 'dl_decision', name: 'Decision', type: 'title', width: 340 },
            { id: 'dl_answered', name: 'Answered', type: 'person', width: 120 },
            {
              id: 'dl_area',
              name: 'Area',
              type: 'select',
              options: [
                'Government and politics',
                'Economy',
                'Military and personnel',
                'News and social',
                'Systems and LLM',
                'UI and design',
                'Release',
                'Testing',
              ],
              optionColors: {
                'Government and politics': 'purple',
                Economy: 'amber',
                'Military and personnel': 'orange',
                'News and social': 'rose',
                'Systems and LLM': 'blue',
                'UI and design': 'brown',
                Release: 'green',
                Testing: 'gray',
              },
              width: 175,
            },
            { id: 'dl_asked', name: 'Asked', type: 'date', width: 135 },
            { id: 'dl_blocks_work', name: 'Blocks work', type: 'checkbox', width: 100 },
            { id: 'dl_default', name: 'Default in force', type: 'person', width: 260 },
            { id: 'dl_kens_answer', name: "Ken's answer", type: 'person', width: 180 },
            { id: 'dl_recommendation', name: 'My recommendation', type: 'person', width: 280 },
            { id: 'dl_open_count', name: 'Open count', type: 'number', width: 105, calculation: 'sum' },
            { id: 'dl_ref', name: 'Ref', type: 'person', width: 95 },
            {
              id: 'dl_status',
              name: 'Status',
              type: 'status',
              options: ['Open', 'Answered', 'Deferred'],
              optionColors: {
                Open: 'rose',
                Answered: 'green',
                Deferred: 'gray',
              },
              width: 115,
            },
          ],
          rows: {
            dl_1: {
              id: 'dl_1',
              pageId: 'rowpage_page_decision_ledger_dl_1',
              order: ledgerRowKeys[0],
              hlc: nextHlc(),
              properties: {
                dl_decision: 'DEFECT-OWN-1 - Can your own officer defect during active siege?',
                dl_answered: '',
                dl_area: 'Military and personnel',
                dl_asked: '2026-11-23',
                dl_blocks_work: false,
                dl_default: 'Not built. Own officers never defect; turned moles stay in place until cleared.',
                dl_kens_answer: '',
                dl_recommendation: 'Keep own officers immune to unscripted defection until loyalty ledger ships.',
                dl_open_count: 1,
                dl_ref: 'DEC-242',
                dl_status: 'Open',
              },
            },
            dl_2: {
              id: 'dl_2',
              order: ledgerRowKeys[1],
              hlc: nextHlc(),
              properties: {
                dl_decision: 'DISPATCH-1 Stage B: should AUTO reader run on every connection?',
                dl_answered: 'Nov 23, 2026',
                dl_area: 'Systems and LLM',
                dl_asked: '2026-11-23',
                dl_blocks_work: false,
                dl_default: 'Ruled: AUTO = order reader on every connection once SAYDO-ROOT lands.',
                dl_kens_answer: 'Approved Stage B AUTO reader once SAYDO-ROOT lands.',
                dl_recommendation: 'Enable AUTO reader globally after SAYDO-ROOT verification.',
                dl_open_count: 0,
                dl_ref: 'DEC-241',
                dl_status: 'Answered',
              },
            },
            dl_3: {
              id: 'dl_3',
              pageId: 'rowpage_page_decision_ledger_dl_3',
              order: ledgerRowKeys[2],
              hlc: nextHlc(),
              notes: 'Council treasury ledger design notes — see X4 vanilla faction money invariants before enabling shipyard commissions.',
              properties: {
                dl_decision:
                  "COUNCIL-BUILD-1 funding: X4 gives NPC factions no money account - how should a realm's own council pay for the ships and station expansions it orders?",
                dl_answered: '',
                dl_area: 'Economy',
                dl_asked: '2026-11-22',
                dl_blocks_work: true,
                dl_default:
                  'No council orders ships or expansions until answered (vanilla X4 build AI unchanged).',
                dl_kens_answer: '',
                dl_recommendation:
                  'Real AiLive realm treasury ledger fed by actual trade tariffs and sector tax events, capped by shipyard hull slots.',
                dl_open_count: 1,
                dl_ref: 'DEC-240',
                dl_status: 'Open',
              },
            },
            dl_4: {
              id: 'dl_4',
              order: ledgerRowKeys[3],
              hlc: nextHlc(),
              properties: {
                dl_decision: 'COUNCIL-BUILD-2 - How can an NPC governor commission shipyard orders?',
                dl_answered: '',
                dl_area: 'Government and politics',
                dl_asked: '2026-11-22',
                dl_blocks_work: true,
                dl_default: 'Approved specification requires payment from a real faction account.',
                dl_kens_answer: '',
                dl_recommendation: 'Route governor orders through the same realm treasury account as COUNCIL-BUILD-1.',
                dl_open_count: 1,
                dl_ref: 'DEC-238',
                dl_status: 'Open',
              },
            },
            dl_5: {
              id: 'dl_5',
              order: ledgerRowKeys[4],
              hlc: nextHlc(),
              properties: {
                dl_decision: 'INBOX-1 - Where should reports go when side-peek board is open?',
                dl_answered: '',
                dl_area: 'UI and design',
                dl_asked: '2026-11-21',
                dl_blocks_work: false,
                dl_default: 'Current saves use the existing destination; docked board stays in view.',
                dl_kens_answer: '',
                dl_recommendation: 'Keep reports inline inside the docked side-peek discussions stream.',
                dl_open_count: 1,
                dl_ref: 'DEC-237',
                dl_status: 'Open',
              },
            },
            dl_6: {
              id: 'dl_6',
              order: ledgerRowKeys[5],
              hlc: nextHlc(),
              properties: {
                dl_decision: 'SPEC-ITEMS-01 S1 - Show a verified source citation on News feed?',
                dl_answered: '',
                dl_area: 'News and social',
                dl_asked: '2026-11-20',
                dl_blocks_work: true,
                dl_default: 'S1 presentation awaits the ruling. S2 stays parked.',
                dl_kens_answer: '',
                dl_recommendation: 'Attach compact sector + witness timestamp citation under each news dispatch.',
                dl_open_count: 1,
                dl_ref: 'DEC-236',
                dl_status: 'Open',
              },
            },
            dl_7: {
              id: 'dl_7',
              order: ledgerRowKeys[6],
              hlc: nextHlc(),
              properties: {
                dl_decision: 'WORKFLOW-1: cut handoff and test gate overhead on daily builds',
                dl_answered: 'Nov 19, 2026',
                dl_area: 'Testing',
                dl_asked: '2026-11-19',
                dl_blocks_work: false,
                dl_default: 'Current workflow continues with automated pre-cutover probe.',
                dl_kens_answer: 'Keep single automated probe; drop manual handoff copy.',
                dl_recommendation: 'Auto-assemble brief from live state and run single verification gate.',
                dl_open_count: 0,
                dl_ref: 'DEC-234',
                dl_status: 'Answered',
              },
            },
            dl_8: {
              id: 'dl_8',
              order: ledgerRowKeys[7],
              hlc: nextHlc(),
              properties: {
                dl_decision: 'NEXUS-AUTO-1: upload each verified release bundle automatically',
                dl_answered: 'Nov 18, 2026',
                dl_area: 'Release',
                dl_asked: '2026-11-18',
                dl_blocks_work: false,
                dl_default: 'APPROVED A AND SET UP 2026-11-18: pack.py + rollout.py.',
                dl_kens_answer: 'Approved A.',
                dl_recommendation: 'Run pack.py + verify hash before publishing release artifact.',
                dl_open_count: 0,
                dl_ref: 'DEC-233',
                dl_status: 'Answered',
              },
            },
          },
        };
      })(),
    },

    page_skill_ailive_research: {
      id: 'page_skill_ailive_research',
      title: "AiLive — Daily Research Proposition Standard | Five W's + Evidence Trail (adopted 2026-11-07)",
      icon: '📋',
      cover: null,
      parentId: 'page_proj_folio_rollout',
      pageType: 'page',
      objectType: 'skill',
      objectProperties: {
        description: '',
        files: '',
      },
      skillEnabled: true,
      skillUses: 32,
      skillDescription: 'Reusable research and documentation standard for x4 AiLive feature research and experience-gap checks.',
      skillDatabaseId: 'page_decision_ledger',
      viewCount: 23,
      isFavorite: true,
      isTrashed: false,
      mcpExposed: true,
      mcpConsentHlc: nextHlc(),
      tags: ['Skill', 'Research', 'AiLive'],
      style: { font: 'sans', smallText: false, fullWidth: false },
      order: pageOrder[14],
      createdAt: SEED_TS + 8800,
      updatedAt: SEED_TS + 9950,
      hlc: nextHlc(),
      blocks: makeBlocks(
        [
          {
            type: 'paragraph',
            content:
              'Reusable research and documentation standard for x4 AiLive feature research and experience-gap checks. Applies to each research run, scheduled or manually requested, including a repair/validation recommendation rather than a new feature. Does not change X4 Forge or other projects, implement code, or authorize gameplay/deployment. The Folio entry is an audit trail, not a substitute for the canonical feature candidate, owning handoff or proof record.',
          },
          {
            type: 'heading2',
            content: 'Fixed destination and required inputs',
          },
          {
            type: 'bulleted_list',
            content: 'Project Hub: [[Folio Continuity Rollout]] — canonical project brief and active contract.',
          },
          {
            type: 'bulleted_list',
            content: 'Canonical decision ledger: [[AiLive - Decision ledger: questions waiting on Ken]].',
          },
          {
            type: 'bulleted_list',
            content: 'Repository: inspect actual connected branch/commit instead of assuming a default; distinguish source-built vs live-proven state.',
          },
          {
            type: 'heading2',
            content: 'Mandatory procedure — every run',
          },
          {
            type: 'numbered_list',
            content:
              'Close previous feedback loop first. Fresh-read earlier propositions, their owned implementation/handoff status, current source, natural observations, and missing proofs.',
          },
          {
            type: 'numbered_list',
            content:
              'Reassess every pillar, not only military. Explain why the selected gap matters now and how much is already in active ownership. If evidence favors a repair, integration, or simplification of existing code, report that — do not invent a feature for novelty.',
          },
          {
            type: 'numbered_list',
            content:
              'Inspect real source, tests, persistence, settings, and producers/consumers. Explicitly record inspected branch, SHA, file path, and line ranges.',
          },
        ],
        'skill_ailive',
        nextHlc
      ),
    },

    page_skill_release_gate: {
      id: 'page_skill_release_gate',
      title: 'Folio — Pre-Cutover Runtime & Diff Verification Standard',
      icon: '⚡',
      cover: null,
      parentId: 'page_proj_folio_rollout',
      pageType: 'page',
      objectType: 'skill',
      objectProperties: {
        description: 'Zero-trust runtime & diff check before promoting any agent proposal to live pages.',
        files: 'deploy/pack.py',
      },
      skillEnabled: false,
      skillUses: 14,
      skillDescription: 'Zero-trust runtime & diff check before promoting any agent proposal to live pages.',
      skillDatabaseId: 'page_roadmap',
      viewCount: 19,
      isFavorite: false,
      isTrashed: false,
      mcpExposed: true,
      mcpConsentHlc: nextHlc(),
      tags: ['Skill', 'Verification'],
      style: { font: 'sans', smallText: false, fullWidth: false },
      order: pageOrder[15],
      createdAt: SEED_TS + 8900,
      updatedAt: SEED_TS + 9600,
      hlc: nextHlc(),
      blocks: makeBlocks(
        [
          {
            type: 'paragraph',
            content:
              'Runs unit tests, build checks, and before/after block diff inspection prior to applying any connected-agent mutation.',
          },
          {
            type: 'todo',
            content: 'Verify unit test suite passes cleanly before staging diff',
            checked: true,
          },
          {
            type: 'todo',
            content: 'Attach commit SHA or resolved decision thread to status claim',
            checked: true,
          },
        ],
        'skill_gate',
        nextHlc
      ),
    },

    rowpage_page_decision_ledger_dl_1: {
      id: 'rowpage_page_decision_ledger_dl_1',
      title: 'DEFECT-OWN-1 - Can your own officer defect during active siege?',
      icon: '🛡️',
      cover: null,
      parentId: 'page_decision_ledger',
      pageType: 'page',
      isDatabaseRowPage: true,
      sourceDatabasePageId: 'page_decision_ledger',
      sourceRowId: 'dl_1',
      isFavorite: false,
      isTrashed: false,
      mcpExposed: true,
      mcpConsentHlc: nextHlc(),
      tags: ['Decisions', 'Military'],
      style: { font: 'sans', smallText: true, fullWidth: true },
      order: 'A',
      createdAt: SEED_TS + 8650,
      updatedAt: SEED_TS + 9810,
      hlc: nextHlc(),
      blocks: makeBlocks(
        [
          {
            type: 'heading2',
            content: 'Engine & gameplay context',
          },
          {
            type: 'paragraph',
            content:
              'During active station sieges, enemy counter-intelligence can flip NPC moles, while player-hired bridge officers currently lack an explicit loyalty ledger in [[Folio Continuity Rollout]].',
          },
          {
            type: 'bulleted_list',
            content: 'Option A (Recommended): Keep player-owned officers immune to unscripted defection until the loyalty ledger lands.',
          },
          {
            type: 'bulleted_list',
            content: 'Option B: Allow defection only when unpaid wage arrears exceed 3 cycles.',
          },
          {
            type: 'todo',
            content: 'Confirm ruling with Ken before enabling siege mole events',
            checked: false,
          },
        ],
        'row_dl1',
        nextHlc
      ),
    },

    rowpage_page_decision_ledger_dl_3: {
      id: 'rowpage_page_decision_ledger_dl_3',
      title:
        "COUNCIL-BUILD-1 funding: X4 gives NPC factions no money account - how should a realm's own council pay for the ships and station expansions it orders?",
      icon: '🏛️',
      cover: null,
      parentId: 'page_decision_ledger',
      pageType: 'page',
      isDatabaseRowPage: true,
      sourceDatabasePageId: 'page_decision_ledger',
      sourceRowId: 'dl_3',
      isFavorite: false,
      isTrashed: false,
      mcpExposed: true,
      mcpConsentHlc: nextHlc(),
      tags: ['Decisions', 'Economy'],
      style: { font: 'sans', smallText: true, fullWidth: true },
      order: 'C',
      createdAt: SEED_TS + 8660,
      updatedAt: SEED_TS + 9820,
      hlc: nextHlc(),
      blocks: makeBlocks(
        [
          {
            type: 'heading2',
            content: 'Vanilla X4 faction credit constraint',
          },
          {
            type: 'paragraph',
            content:
              'Vanilla X4 NPC factions have infinite engine credits and are throttled strictly by shipyard hull bays and ware storage. Ordering council commissions without a real account risks free-ship inflation.',
          },
          {
            type: 'callout',
            icon: '⚖️',
            content:
              'Proposed mechanism: Maintain a real AiLive realm treasury ledger funded by trade tariffs and sector tax events, capped by physical shipyard hull slots. Linked to [[AiLive - Decision ledger: questions waiting on Ken]].',
          },
          {
            type: 'todo',
            content: 'Verify sector tariff event hooks in Lua/MD bridge',
            checked: true,
          },
          {
            type: 'todo',
            content: 'Record Ken’s ruling on deficit borrowing vs strict cash-on-hand',
            checked: false,
          },
        ],
        'row_dl3',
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
  mcpExposed?: boolean;
  blocks: Array<Omit<NotionBlock, 'id' | 'order' | 'hlc'>>;
  buildDatabase?: (hlc: string) => NotionDatabase;
}

function buildInvestmentPortfolioDatabase(hlc: string): NotionDatabase {
  const rowKeys = generateSequentialOrderKeys(7);
  return {
    id: `db_portfolio_${Date.now().toString(36)}`,
    title: 'Investment Portfolio Profile',
    icon: '📈',
    description: 'Private E2EE portfolio ledger with live formula rollups, allocation rebalance, and historical snapshots.',
    defaultView: 'split',
    groupByPropertyId: 'prop_asset_class',
    hlc,
    properties: [
      { id: 'prop_ticker', name: 'Ticker / Asset', type: 'title', width: 210 },
      {
        id: 'prop_asset_class',
        name: 'Asset Class',
        type: 'select',
        options: ['US Equities', 'Intl Equities', 'Fixed Income', 'Crypto', 'Cash'],
        width: 125,
      },
      {
        id: 'prop_account',
        name: 'Account',
        type: 'select',
        options: ['Taxable Brokerage', 'Roth IRA', '401(k)', 'Cold Vault', 'HYSA'],
        width: 135,
      },
      { id: 'prop_shares', name: 'Shares', type: 'number', format: 'number', width: 90 },
      { id: 'prop_avg_cost', name: 'Avg Cost', type: 'number', format: 'currency', sensitive: true, width: 105 },
      { id: 'prop_price', name: 'Current Price', type: 'number', format: 'currency', width: 115 },
      { id: 'prop_target_wt', name: 'Target Weight %', type: 'number', format: 'percent', width: 120 },
      {
        id: 'prop_cost_basis',
        name: 'Cost Basis',
        type: 'formula',
        formula: 'round(prop("Shares") * prop("Avg Cost"), 2)',
        format: 'currency',
        sensitive: true,
        width: 120,
      },
      {
        id: 'prop_market_value',
        name: 'Market Value',
        type: 'formula',
        formula: 'round(prop("Shares") * prop("Current Price"), 2)',
        format: 'currency',
        width: 125,
      },
      {
        id: 'prop_gain_loss',
        name: 'Gain / Loss',
        type: 'formula',
        formula: 'round((prop("Current Price") - prop("Avg Cost")) * prop("Shares"), 2)',
        format: 'currency',
        width: 120,
      },
      {
        id: 'prop_return_pct',
        name: 'Return %',
        type: 'formula',
        formula: 'round(((prop("Current Price") - prop("Avg Cost")) / max(prop("Avg Cost"), 0.01)) * 100, 1)',
        format: 'percent',
        width: 100,
      },
    ],
    rows: {
      port_voo: {
        id: 'port_voo',
        order: rowKeys[0],
        hlc,
        properties: {
          prop_ticker: 'VOO · Vanguard S&P 500',
          prop_asset_class: 'US Equities',
          prop_account: '401(k)',
          prop_shares: 95,
          prop_avg_cost: 442,
          prop_price: 538,
          prop_target_wt: 35,
        },
      },
      port_qqqm: {
        id: 'port_qqqm',
        order: rowKeys[1],
        hlc,
        properties: {
          prop_ticker: 'QQQM · Nasdaq 100 ETF',
          prop_asset_class: 'US Equities',
          prop_account: 'Roth IRA',
          prop_shares: 130,
          prop_avg_cost: 174,
          prop_price: 214,
          prop_target_wt: 20,
        },
      },
      port_vxus: {
        id: 'port_vxus',
        order: rowKeys[2],
        hlc,
        properties: {
          prop_ticker: 'VXUS · Total Intl Stock',
          prop_asset_class: 'Intl Equities',
          prop_account: 'Taxable Brokerage',
          prop_shares: 260,
          prop_avg_cost: 57,
          prop_price: 64,
          prop_target_wt: 12,
        },
      },
      port_nvda: {
        id: 'port_nvda',
        order: rowKeys[3],
        hlc,
        properties: {
          prop_ticker: 'NVDA · NVIDIA Corp',
          prop_asset_class: 'US Equities',
          prop_account: 'Taxable Brokerage',
          prop_shares: 120,
          prop_avg_cost: 96,
          prop_price: 142,
          prop_target_wt: 10,
        },
      },
      port_bnd: {
        id: 'port_bnd',
        order: rowKeys[4],
        hlc,
        properties: {
          prop_ticker: 'BND · Total Bond Market',
          prop_asset_class: 'Fixed Income',
          prop_account: '401(k)',
          prop_shares: 200,
          prop_avg_cost: 73,
          prop_price: 74,
          prop_target_wt: 10,
        },
      },
      port_btc: {
        id: 'port_btc',
        order: rowKeys[5],
        hlc,
        properties: {
          prop_ticker: 'BTC · Bitcoin',
          prop_asset_class: 'Crypto',
          prop_account: 'Cold Vault',
          prop_shares: 0.22,
          prop_avg_cost: 61500,
          prop_price: 89000,
          prop_target_wt: 8,
        },
      },
      port_cash: {
        id: 'port_cash',
        order: rowKeys[6],
        hlc,
        properties: {
          prop_ticker: 'HYSA · Treasury Reserve',
          prop_asset_class: 'Cash',
          prop_account: 'HYSA',
          prop_shares: 9500,
          prop_avg_cost: 1,
          prop_price: 1,
          prop_target_wt: 5,
        },
      },
    },
    snapshots: [
      { id: 'snap_p1', date: '2026-07-01', label: 'Jul', primaryTotal: 118400, secondaryTotal: 106200, deltaTotal: 12200, rowCount: 7 },
      { id: 'snap_p2', date: '2026-08-01', label: 'Aug', primaryTotal: 124900, secondaryTotal: 109500, deltaTotal: 15400, rowCount: 7 },
      { id: 'snap_p3', date: '2026-09-01', label: 'Sep', primaryTotal: 131200, secondaryTotal: 113400, deltaTotal: 17800, rowCount: 7 },
      { id: 'snap_p4', date: '2026-10-01', label: 'Oct', primaryTotal: 144800, secondaryTotal: 116800, deltaTotal: 28000, rowCount: 7 },
      { id: 'snap_p5', date: '2026-11-01', label: 'Nov', primaryTotal: 156490, secondaryTotal: 118570, deltaTotal: 37920, rowCount: 7 },
    ],
  };
}

function buildCostsVsSpendingDatabase(hlc: string): NotionDatabase {
  const rowKeys = generateSequentialOrderKeys(7);
  return {
    id: `db_spending_${Date.now().toString(36)}`,
    title: 'Costs vs. Spending & Cashflow',
    icon: '💳',
    description: 'Track monthly budgeted costs against actual spending with real-time variance and category share charts.',
    defaultView: 'split',
    groupByPropertyId: 'prop_category',
    hlc,
    properties: [
      { id: 'prop_item', name: 'Line Item', type: 'title', width: 220 },
      {
        id: 'prop_category',
        name: 'Category',
        type: 'select',
        options: ['Housing', 'AI & Cloud', 'Food & Dining', 'Software SaaS', 'Transport', 'Health', 'Savings'],
        width: 130,
      },
      {
        id: 'prop_type',
        name: 'Cost Type',
        type: 'status',
        options: ['Fixed', 'Variable', 'Subscription', 'Allocation'],
        width: 115,
      },
      { id: 'prop_budget', name: 'Budgeted', type: 'number', format: 'currency', width: 110 },
      { id: 'prop_actual', name: 'Actual', type: 'number', format: 'currency', width: 110 },
      {
        id: 'prop_variance',
        name: 'Variance',
        type: 'formula',
        formula: 'round(prop("Budgeted") - prop("Actual"), 2)',
        format: 'currency',
        width: 115,
      },
      {
        id: 'prop_pct_used',
        name: '% Used',
        type: 'formula',
        formula: 'round((prop("Actual") / max(prop("Budgeted"), 1)) * 100, 1)',
        format: 'percent',
        width: 95,
      },
      { id: 'prop_date', name: 'Date', type: 'date', width: 120 },
    ],
    rows: {
      spend_rent: {
        id: 'spend_rent',
        order: rowKeys[0],
        hlc,
        properties: {
          prop_item: 'Apartment Rent & Utilities',
          prop_category: 'Housing',
          prop_type: 'Fixed',
          prop_budget: 2650,
          prop_actual: 2620,
          prop_date: '2026-11-01',
        },
      },
      spend_cloud: {
        id: 'spend_cloud',
        order: rowKeys[1],
        hlc,
        properties: {
          prop_item: 'LLM APIs, GPU & Hosting',
          prop_category: 'AI & Cloud',
          prop_type: 'Variable',
          prop_budget: 450,
          prop_actual: 540,
          prop_date: '2026-11-05',
        },
      },
      spend_food: {
        id: 'spend_food',
        order: rowKeys[2],
        hlc,
        properties: {
          prop_item: 'Groceries & Dining Out',
          prop_category: 'Food & Dining',
          prop_type: 'Variable',
          prop_budget: 850,
          prop_actual: 790,
          prop_date: '2026-11-12',
        },
      },
      spend_saas: {
        id: 'spend_saas',
        order: rowKeys[3],
        hlc,
        properties: {
          prop_item: 'Dev Tools & Productivity SaaS',
          prop_category: 'Software SaaS',
          prop_type: 'Subscription',
          prop_budget: 180,
          prop_actual: 165,
          prop_date: '2026-11-03',
        },
      },
      spend_transit: {
        id: 'spend_transit',
        order: rowKeys[4],
        hlc,
        properties: {
          prop_item: 'Fuel, Transit & Parking',
          prop_category: 'Transport',
          prop_type: 'Variable',
          prop_budget: 320,
          prop_actual: 285,
          prop_date: '2026-11-15',
        },
      },
      spend_health: {
        id: 'spend_health',
        order: rowKeys[5],
        hlc,
        properties: {
          prop_item: 'Gym, Wellness & Insurance',
          prop_category: 'Health',
          prop_type: 'Fixed',
          prop_budget: 360,
          prop_actual: 360,
          prop_date: '2026-11-02',
        },
      },
      spend_invest: {
        id: 'spend_invest',
        order: rowKeys[6],
        hlc,
        properties: {
          prop_item: 'Automated Index Contribution',
          prop_category: 'Savings',
          prop_type: 'Allocation',
          prop_budget: 1800,
          prop_actual: 1800,
          prop_date: '2026-11-01',
        },
      },
    },
    snapshots: [
      { id: 'snap_s1', date: '2026-07-31', label: 'Jul', primaryTotal: 6420, secondaryTotal: 6500, deltaTotal: 80, rowCount: 7 },
      { id: 'snap_s2', date: '2026-08-31', label: 'Aug', primaryTotal: 6780, secondaryTotal: 6550, deltaTotal: -230, rowCount: 7 },
      { id: 'snap_s3', date: '2026-09-30', label: 'Sep', primaryTotal: 6390, secondaryTotal: 6600, deltaTotal: 210, rowCount: 7 },
      { id: 'snap_s4', date: '2026-10-31', label: 'Oct', primaryTotal: 6640, secondaryTotal: 6610, deltaTotal: -30, rowCount: 7 },
      { id: 'snap_s5', date: '2026-11-23', label: 'Nov', primaryTotal: 6560, secondaryTotal: 6610, deltaTotal: 50, rowCount: 7 },
    ],
  };
}

export const PAGE_TEMPLATES: PageTemplate[] = [
  {
    id: 'tpl_investment_portfolio',
    name: 'Investment Portfolio Profile',
    icon: '📈',
    description:
      'Spreadsheet + Live Data Canvas for stocks, ETFs, crypto & cash with cost basis, unrealized P&L, rebalance drift, stealth blur, and E2EE privacy.',
    pageType: 'database',
    cover: COVER_GALLERY[2].url,
    mcpExposed: false,
    blocks: [
      {
        type: 'callout',
        icon: '🔐',
        content:
          'Private E2EE Portfolio: Agent Access is turned OFF by default. Edit any Shares or Current Price cell in the spreadsheet to see every Canvas chart update live.',
      },
    ],
    buildDatabase: buildInvestmentPortfolioDatabase,
  },
  {
    id: 'tpl_costs_spending',
    name: 'Costs vs. Spending Tracker',
    icon: '💳',
    description:
      'Live Spreadsheet + Data Canvas comparing budgeted costs vs. actual spending with category share donuts, variance bars, and monthly velocity trends.',
    pageType: 'database',
    cover: COVER_GALLERY[1].url,
    mcpExposed: false,
    blocks: [
      {
        type: 'callout',
        icon: '📊',
        content:
          'Private E2EE Finance Sheet: Track fixed costs, subscriptions, AI/cloud spend, and monthly variance in Split (Spreadsheet + Canvas) mode.',
      },
    ],
    buildDatabase: buildCostsVsSpendingDatabase,
  },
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
    description: 'Multi-view database pre-configured with Table, Split Canvas, Board, List, and Gallery views.',
    pageType: 'database',
    cover: COVER_GALLERY[1].url,
    blocks: [
      { type: 'paragraph', content: 'Use the view tabs below to organize deliverables or convert this sheet into a Live Data Canvas.' },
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

