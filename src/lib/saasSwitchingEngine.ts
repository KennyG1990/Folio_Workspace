import type { DatabaseProperty, DatabaseRow, NotionDatabase, NotionPage } from '../types/notion';
import type { ImportedPagePayload } from './notionFeatures';
import { getOrderedRows } from './crdt';
import { markdownToBlocks, pageToMarkdown } from './markdown';
import type {
  TodayPlannerPersistedState,
  TodayScheduledBlock,
} from './todayAndLinearEngine';

// ============================================================================
// 1. SaaS Tiers, RBAC Permissions & ROI Tool-Consolidation Calculator
// ============================================================================

export type SaasPlanTierId =
  | 'free_trial'
  | 'solo_cloud'
  | 'agency_cloud'
  | 'sovereign_self_hosted';

export type WorkspaceMemberRole = 'owner' | 'admin' | 'member' | 'guest';

export type WorkspaceProtectedAction =
  | 'read'
  | 'comment'
  | 'edit_pages'
  | 'manage_members'
  | 'manage_billing'
  | 'configure_alerts'
  | 'delete_workspace';

export interface SaasPlanDefinition {
  id: SaasPlanTierId;
  name: string;
  audienceSubtitle: string;
  monthlyPriceUsd: number;
  annualMonthlyPriceUsd: number;
  oneTimePriceUsd: number | null;
  seatLimit: number;
  aiMonthlyQuota: number;
  byoApiKeyUnlimited: boolean;
  summary: string;
  highlights: string[];
}

export const SAAS_PLAN_DEFINITIONS: Record<SaasPlanTierId, SaasPlanDefinition> = {
  free_trial: {
    id: 'free_trial',
    name: '14-Day Cloud Evaluation',
    audienceSubtitle: 'For testing with live client workflows',
    monthlyPriceUsd: 0,
    annualMonthlyPriceUsd: 0,
    oneTimePriceUsd: null,
    seatLimit: 2,
    aiMonthlyQuota: 50,
    byoApiKeyUnlimited: false,
    summary: 'Full workspace evaluation with encrypted sync, 1 client portal, and 50 AI turns.',
    highlights: [
      'Up to 2 seats during 14-day evaluation',
      '50 monthly AI & voice chief-of-staff actions',
      '1-click full Markdown + CSV + JSON export anytime',
    ],
  },
  solo_cloud: {
    id: 'solo_cloud',
    name: 'Solo Consultant Cloud',
    audienceSubtitle: 'For independent consultants & freelancers',
    monthlyPriceUsd: 29,
    annualMonthlyPriceUsd: 24,
    oneTimePriceUsd: null,
    seatLimit: 1,
    aiMonthlyQuota: 200,
    byoApiKeyUnlimited: false,
    summary: 'Replaces docs, daily time-blocking, booking links, proposals, and client portals.',
    highlights: [
      '1 operator seat + unlimited external client portals & proposals',
      'Cross-device zero-knowledge AES-256-GCM page & planner sync',
      '200 monthly AI & voice actions + outbound client email alerts',
    ],
  },
  agency_cloud: {
    id: 'agency_cloud',
    name: 'Boutique Agency Cloud',
    audienceSubtitle: 'For 2–10 seat client studios & consultancies',
    monthlyPriceUsd: 79,
    annualMonthlyPriceUsd: 65,
    oneTimePriceUsd: null,
    seatLimit: 10,
    aiMonthlyQuota: 1000,
    byoApiKeyUnlimited: false,
    summary: 'Isolated multi-workspace client ops with role-based permissions and webhooks.',
    highlights: [
      'Up to 10 seats with Owner, Admin, Member & Guest RBAC',
      '1,000 monthly AI & voice actions across shared client projects',
      'HMAC-signed outbound webhooks + multi-recipient client alerts',
    ],
  },
  sovereign_self_hosted: {
    id: 'sovereign_self_hosted',
    name: 'Sovereign Self-Hosted',
    audienceSubtitle: 'For Docker, VPS & BYO-cloud operators',
    monthlyPriceUsd: 0,
    annualMonthlyPriceUsd: 0,
    oneTimePriceUsd: 299,
    seatLimit: 25,
    aiMonthlyQuota: 999999,
    byoApiKeyUnlimited: true,
    summary: 'Perpetual commercial Docker + SQLite license on your own infrastructure.',
    highlights: [
      'One-time $299 perpetual license — zero recurring seat tax',
      'Own your raw SQLite file on Fly.io, Hetzner, S3, or local disk',
      'Bring your own Gemini / OpenAI / Anthropic keys with zero markup',
    ],
  },
};

export function canPerformWorkspaceAction(
  role: WorkspaceMemberRole,
  action: WorkspaceProtectedAction
): boolean {
  switch (role) {
    case 'owner':
      return true;
    case 'admin':
      return action !== 'delete_workspace';
    case 'member':
      return action === 'read' || action === 'comment' || action === 'edit_pages';
    case 'guest':
      return action === 'read' || action === 'comment';
    default:
      return false;
  }
}

export interface CompetitorToolSpec {
  id: string;
  name: string;
  category: string;
  pricePerSeatMonthlyUsd: number;
  flatBaseMonthlyUsd?: number;
  weeklyGlueMinutesSavedPerSeat: number;
  replacedByFeature: string;
}

export const COMPETITOR_TOOLS_CATALOG: CompetitorToolSpec[] = [
  {
    id: 'notion',
    name: 'Notion Plus',
    category: 'Docs, Wikis & Databases',
    pricePerSeatMonthlyUsd: 12,
    weeklyGlueMinutesSavedPerSeat: 25,
    replacedByFeature: 'Encrypted CRDT Pages & Relational Boards',
  },
  {
    id: 'sunsama',
    name: 'Sunsama',
    category: 'Daily Time-Blocking',
    pricePerSeatMonthlyUsd: 20,
    weeklyGlueMinutesSavedPerSeat: 35,
    replacedByFeature: 'Today Timebox & Focus Follow-Through',
  },
  {
    id: 'calendly',
    name: 'Calendly Standard',
    category: 'Client Scheduling Links',
    pricePerSeatMonthlyUsd: 12,
    weeklyGlueMinutesSavedPerSeat: 15,
    replacedByFeature: 'Public Focus-Protected Booking Links',
  },
  {
    id: 'honeybook',
    name: 'HoneyBook / Bonsai',
    category: 'Proposals, Sign-Off & Portals',
    pricePerSeatMonthlyUsd: 19,
    flatBaseMonthlyUsd: 20,
    weeklyGlueMinutesSavedPerSeat: 45,
    replacedByFeature: 'Interactive Proposals & 1-Click Client Portals',
  },
  {
    id: 'otter',
    name: 'Otter / Fireflies Pro',
    category: 'Meeting Notes & Action Items',
    pricePerSeatMonthlyUsd: 17,
    weeklyGlueMinutesSavedPerSeat: 30,
    replacedByFeature: 'Meetings Hub & Jarvis Action Sync',
  },
  {
    id: 'linear',
    name: 'Linear Standard',
    category: 'Issue & Sprint Tracking',
    pricePerSeatMonthlyUsd: 10,
    weeklyGlueMinutesSavedPerSeat: 20,
    replacedByFeature: 'Keyboard-First Issue & Project Boards',
  },
];

export interface RoiCalculationInput {
  selectedToolIds: string[];
  seats: number;
  billingCadence: 'monthly' | 'annual';
  billableRateUsd: number;
}

export interface RoiCalculationResult {
  seats: number;
  recommendedTier: 'solo_cloud' | 'agency_cloud';
  incumbentMonthlyUsd: number;
  incumbentAnnualUsd: number;
  folioMonthlyUsd: number;
  folioAnnualUsd: number;
  netAnnualToolSavingsUsd: number;
  weeklyHoursReclaimed: number;
  annualHoursReclaimed: number;
  annualBillableValueRecoveredUsd: number;
  totalAnnualEconomicGainUsd: number;
  sovereignBreakevenMonths: number | null;
}

export function calculateSwitchingRoi(input: RoiCalculationInput): RoiCalculationResult {
  const seats = Math.max(1, Math.min(50, Math.round(input.seats || 1)));
  const billableRateUsd = Math.max(25, Math.min(1000, Math.round(input.billableRateUsd || 150)));
  const selectedSet = new Set(input.selectedToolIds);

  let incumbentMonthlyUsd = 0;
  let weeklyMinutesSaved = 0;

  for (const tool of COMPETITOR_TOOLS_CATALOG) {
    if (!selectedSet.has(tool.id)) continue;
    incumbentMonthlyUsd +=
      (tool.flatBaseMonthlyUsd ?? 0) + tool.pricePerSeatMonthlyUsd * seats;
    weeklyMinutesSaved += tool.weeklyGlueMinutesSavedPerSeat * seats;
  }

  const recommendedTier: 'solo_cloud' | 'agency_cloud' =
    seats === 1 ? 'solo_cloud' : 'agency_cloud';
  const plan = SAAS_PLAN_DEFINITIONS[recommendedTier];
  // Agency Cloud includes up to 10 seats; beyond 10 seats add $12/mo ($10 annual) per extra seat
  const extraSeats = Math.max(0, seats - plan.seatLimit);
  const baseMonthly =
    input.billingCadence === 'annual' ? plan.annualMonthlyPriceUsd : plan.monthlyPriceUsd;
  const extraPerSeat = input.billingCadence === 'annual' ? 10 : 12;
  const folioMonthlyUsd = baseMonthly + extraSeats * extraPerSeat;

  const incumbentAnnualUsd = incumbentMonthlyUsd * 12;
  const folioAnnualUsd = folioMonthlyUsd * 12;
  const netAnnualToolSavingsUsd = incumbentAnnualUsd - folioAnnualUsd;

  const weeklyHoursReclaimed = Math.round((weeklyMinutesSaved / 60) * 10) / 10;
  const annualHoursReclaimed = Math.round(((weeklyMinutesSaved * 50) / 60) * 10) / 10;
  const annualBillableValueRecoveredUsd = Math.round(annualHoursReclaimed * billableRateUsd);
  const totalAnnualEconomicGainUsd =
    Math.max(0, netAnnualToolSavingsUsd) + annualBillableValueRecoveredUsd;

  const sovereignCost = SAAS_PLAN_DEFINITIONS.sovereign_self_hosted.oneTimePriceUsd ?? 299;
  const sovereignBreakevenMonths =
    incumbentMonthlyUsd > 0
      ? Math.max(1, Math.ceil((sovereignCost / incumbentMonthlyUsd) * 10) / 10)
      : null;

  return {
    seats,
    recommendedTier,
    incumbentMonthlyUsd,
    incumbentAnnualUsd,
    folioMonthlyUsd,
    folioAnnualUsd,
    netAnnualToolSavingsUsd,
    weeklyHoursReclaimed,
    annualHoursReclaimed,
    annualBillableValueRecoveredUsd,
    totalAnnualEconomicGainUsd,
    sovereignBreakevenMonths,
  };
}

// ============================================================================
// 2. Competitor Importers: Linear (CSV/JSON), Trello (JSON), Todoist (CSV)
// ============================================================================

export type CompetitorPlatformId = 'linear' | 'trello' | 'todoist';

export interface NormalizedCompetitorTask {
  externalId: string;
  title: string;
  description: string;
  status: 'Todo' | 'In Progress' | 'Done' | 'Backlog';
  priority: 'High' | 'Medium' | 'Low';
  projectName: string;
  dueDate: string | null;
  estimateMinutes: number;
  labels: string[];
}

export interface CompetitorImportDryRunReport {
  platform: CompetitorPlatformId;
  sourceFileName: string;
  projectNames: string[];
  totalTasks: number;
  completedTasks: number;
  inProgressTasks: number;
  highPriorityTasks: number;
  warnings: string[];
  pagesToImport: ImportedPagePayload[];
  todayBacklogCandidates: Array<{
    title: string;
    projectName: string;
    durationMinutes: number;
    priority: 'high' | 'medium' | 'low';
  }>;
}

function parseCsvGrid(csvText: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;
  const text = csvText.replace(/\r\n/g, '\n');

  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(field.trim());
      field = '';
    } else if (ch === '\n') {
      row.push(field.trim());
      if (row.some((cell) => cell.length > 0)) {
        rows.push(row);
      }
      row = [];
      field = '';
    } else {
      field += ch;
    }
  }
  row.push(field.trim());
  if (row.some((cell) => cell.length > 0)) {
    rows.push(row);
  }
  return rows;
}

function normalizeStatusLabel(raw: string): NormalizedCompetitorTask['status'] {
  const lower = raw.trim().toLowerCase();
  if (
    lower.includes('done') ||
    lower.includes('complete') ||
    lower.includes('shipped') ||
    lower.includes('closed') ||
    lower === 'archived'
  ) {
    return 'Done';
  }
  if (
    lower.includes('progress') ||
    lower.includes('doing') ||
    lower.includes('review') ||
    lower.includes('active') ||
    lower.includes('started')
  ) {
    return 'In Progress';
  }
  if (lower.includes('backlog') || lower.includes('icebox') || lower.includes('triage')) {
    return 'Backlog';
  }
  return 'Todo';
}

function normalizePriorityLabel(raw: string | number | undefined): NormalizedCompetitorTask['priority'] {
  if (typeof raw === 'number') {
    // Linear: 1 = Urgent, 2 = High, 3 = Medium, 4 = Low; Todoist: 4 = P1 (Urgent) or 1 = P1
    if (raw === 1 || raw === 2) return 'High';
    if (raw === 3) return 'Medium';
    return 'Low';
  }
  const lower = String(raw ?? '').trim().toLowerCase();
  if (
    lower.includes('urgent') ||
    lower.includes('high') ||
    lower.includes('p1') ||
    lower === '1'
  ) {
    return 'High';
  }
  if (lower.includes('low') || lower.includes('p4') || lower === '4') {
    return 'Low';
  }
  return 'Medium';
}

function normalizeIsoDate(raw: unknown): string | null {
  if (typeof raw !== 'string' || !raw.trim()) return null;
  const match = raw.trim().match(/^(\d{4}-\d{2}-\d{2})/);
  if (match) return match[1];
  const parsed = Date.parse(raw.trim());
  if (!Number.isNaN(parsed)) {
    return new Date(parsed).toISOString().slice(0, 10);
  }
  return null;
}

function buildDatabaseFromTasks(
  boardTitle: string,
  tasks: NormalizedCompetitorTask[]
): NotionDatabase {
  const uniqueProjects = Array.from(new Set(tasks.map((t) => t.projectName).filter(Boolean)));
  const hlc = `${Date.now()}:0001:importer`;
  const properties: DatabaseProperty[] = [
    { id: 'prop_title', name: 'Task', type: 'title', width: 260 },
    {
      id: 'prop_status',
      name: 'Status',
      type: 'status',
      options: ['Backlog', 'Todo', 'In Progress', 'Done'],
      width: 130,
    },
    {
      id: 'prop_priority',
      name: 'Priority',
      type: 'select',
      options: ['High', 'Medium', 'Low'],
      width: 115,
    },
    {
      id: 'prop_project',
      name: 'Project',
      type: 'select',
      options: uniqueProjects.length > 0 ? uniqueProjects : [boardTitle],
      width: 160,
    },
    { id: 'prop_due', name: 'Due Date', type: 'date', width: 125 },
    { id: 'prop_estimate', name: 'Estimate (min)', type: 'number', width: 120 },
    { id: 'prop_done', name: 'Completed', type: 'checkbox', width: 100 },
  ];

  const rows: Record<string, DatabaseRow> = {};
  tasks.forEach((t, idx) => {
    const rowId = `imp_row_${idx + 1}_${t.externalId.replace(/[^a-zA-Z0-9]/g, '').slice(0, 10) || idx}`;
    const order = `a${String(idx + 1).padStart(4, '0')}`;
    rows[rowId] = {
      id: rowId,
      order,
      hlc,
      properties: {
        prop_title: t.title,
        prop_status: t.status,
        prop_priority: t.priority,
        prop_project: t.projectName,
        prop_due: t.dueDate ?? '',
        prop_estimate: t.estimateMinutes,
        prop_done: t.status === 'Done',
      },
    };
  });

  return {
    id: `db_${boardTitle.toLowerCase().replace(/[^a-z0-9]+/g, '_').slice(0, 24)}_${Date.now().toString(36)}`,
    title: boardTitle,
    icon: '🗂️',
    defaultView: 'board',
    groupByPropertyId: 'prop_status',
    properties,
    rows,
    hlc,
  };
}

export function parseAndDryRunCompetitorImport(
  fileName: string,
  rawContent: string
): CompetitorImportDryRunReport {
  const trimmed = rawContent.trim();
  const warnings: string[] = [];
  let platform: CompetitorPlatformId = 'linear';
  const tasks: NormalizedCompetitorTask[] = [];

  if (!trimmed) {
    throw new Error('Import file is empty.');
  }

  if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
    let parsedJson: unknown;
    try {
      parsedJson = JSON.parse(trimmed);
    } catch {
      throw new Error('Invalid JSON export file. Check that the file is complete.');
    }

    // Check Trello JSON shape: { name, lists: [...], cards: [...] }
    if (
      parsedJson &&
      typeof parsedJson === 'object' &&
      !Array.isArray(parsedJson) &&
      Array.isArray((parsedJson as Record<string, unknown>).cards)
    ) {
      platform = 'trello';
      const boardObj = parsedJson as Record<string, unknown>;
      const boardName =
        typeof boardObj.name === 'string' && boardObj.name.trim()
          ? boardObj.name.trim()
          : fileName.replace(/\.json$/i, '') || 'Trello Board';

      const listNameById = new Map<string, string>();
      if (Array.isArray(boardObj.lists)) {
        for (const list of boardObj.lists) {
          if (list && typeof list === 'object') {
            const l = list as Record<string, unknown>;
            if (typeof l.id === 'string' && typeof l.name === 'string') {
              listNameById.set(l.id, l.name);
            }
          }
        }
      }

      for (const rawCard of boardObj.cards as unknown[]) {
        if (!rawCard || typeof rawCard !== 'object') continue;
        const card = rawCard as Record<string, unknown>;
        if (card.closed === true) continue;
        const cardTitle = typeof card.name === 'string' ? card.name.trim() : '';
        if (!cardTitle) continue;
        const listName =
          typeof card.idList === 'string' ? listNameById.get(card.idList) ?? 'Todo' : 'Todo';
        const labels: string[] = Array.isArray(card.labels)
          ? card.labels
              .map((lb) =>
                lb && typeof lb === 'object' && typeof (lb as Record<string, unknown>).name === 'string'
                  ? String((lb as Record<string, unknown>).name).trim()
                  : ''
              )
              .filter(Boolean)
          : [];
        const priorityFromLabel = labels.some((l) => /urgent|high|p1|critical/i.test(l))
          ? 'High'
          : labels.some((l) => /low|minor|p4/i.test(l))
            ? 'Low'
            : 'Medium';

        tasks.push({
          externalId: typeof card.id === 'string' ? card.id : `trello_${tasks.length + 1}`,
          title: cardTitle,
          description: typeof card.desc === 'string' ? card.desc.trim() : '',
          status: normalizeStatusLabel(listName),
          priority: priorityFromLabel,
          projectName: boardName,
          dueDate: card.dueComplete === true ? normalizeIsoDate(card.due) : normalizeIsoDate(card.due),
          estimateMinutes: 45,
          labels,
        });
      }
    } else {
      // Linear JSON shape: array of issues or { issues: [...] }
      platform = 'linear';
      const issueList = Array.isArray(parsedJson)
        ? parsedJson
        : parsedJson &&
            typeof parsedJson === 'object' &&
            Array.isArray((parsedJson as Record<string, unknown>).issues)
          ? ((parsedJson as Record<string, unknown>).issues as unknown[])
          : [];

      for (const item of issueList) {
        if (!item || typeof item !== 'object') continue;
        const issue = item as Record<string, unknown>;
        const title = typeof issue.title === 'string' ? issue.title.trim() : '';
        if (!title) continue;
        const stateRaw =
          typeof issue.state === 'string'
            ? issue.state
            : issue.state &&
                typeof issue.state === 'object' &&
                typeof (issue.state as Record<string, unknown>).name === 'string'
              ? String((issue.state as Record<string, unknown>).name)
              : typeof issue.status === 'string'
                ? issue.status
                : 'Todo';
        const projectRaw =
          typeof issue.project === 'string'
            ? issue.project
            : issue.project &&
                typeof issue.project === 'object' &&
                typeof (issue.project as Record<string, unknown>).name === 'string'
              ? String((issue.project as Record<string, unknown>).name)
              : 'Linear Imported Issues';
        const estimatePts = Number(issue.estimate) || 0;
        const estimateMinutes = estimatePts > 0 ? Math.min(240, estimatePts * 30) : 45;

        tasks.push({
          externalId:
            typeof issue.identifier === 'string'
              ? issue.identifier
              : typeof issue.id === 'string'
                ? issue.id
                : `lin_${tasks.length + 1}`,
          title,
          description: typeof issue.description === 'string' ? issue.description.trim() : '',
          status: normalizeStatusLabel(stateRaw),
          priority: normalizePriorityLabel(
            issue.priority as string | number | undefined
          ),
          projectName: projectRaw.trim() || 'Linear Imported Issues',
          dueDate: normalizeIsoDate(issue.dueDate),
          estimateMinutes,
          labels: Array.isArray(issue.labels)
            ? issue.labels.map((l) => String(l)).filter(Boolean)
            : [],
        });
      }
    }
  } else {
    // CSV: Distinguish Todoist CSV vs Linear CSV
    const grid = parseCsvGrid(trimmed);
    if (grid.length < 2) {
      throw new Error('CSV file must include a header row and at least one task row.');
    }
    const headers = grid[0].map((h) => h.toLowerCase().trim());
    const idxOf = (...candidates: string[]) =>
      headers.findIndex((h) => candidates.some((c) => h === c || h.includes(c)));

    const isTodoist = headers.includes('type') && headers.includes('content');
    if (isTodoist) {
      platform = 'todoist';
      const typeIdx = idxOf('type');
      const contentIdx = idxOf('content');
      const descIdx = idxOf('description');
      const prioIdx = idxOf('priority');
      const dateIdx = idxOf('date');
      const projectFallback =
        fileName.replace(/\.csv$/i, '').trim() || 'Todoist Imported Project';

      for (let r = 1; r < grid.length; r += 1) {
        const row = grid[r];
        const rowType = (row[typeIdx] ?? '').toLowerCase();
        if (rowType && rowType !== 'task') continue;
        const title = (row[contentIdx] ?? '').trim();
        if (!title) continue;
        // Todoist priority: 4 is urgent (P1), 1 is natural/low (P4)
        const rawTodoistPrio = Number(row[prioIdx] ?? '2');
        const prio: NormalizedCompetitorTask['priority'] =
          rawTodoistPrio >= 4 ? 'High' : rawTodoistPrio === 3 ? 'Medium' : 'Low';
        tasks.push({
          externalId: `td_${r}`,
          title,
          description: descIdx >= 0 ? (row[descIdx] ?? '').trim() : '',
          status: 'Todo',
          priority: prio,
          projectName: projectFallback,
          dueDate: dateIdx >= 0 ? normalizeIsoDate(row[dateIdx]) : null,
          estimateMinutes: 30,
          labels: [],
        });
      }
    } else {
      platform = 'linear';
      const idIdx = idxOf('id', 'identifier', 'issue key');
      const titleIdx = idxOf('title', 'name', 'summary', 'task');
      const statusIdx = idxOf('status', 'state', 'list');
      const prioIdx = idxOf('priority');
      const projectIdx = idxOf('project', 'team', 'epic');
      const dueIdx = idxOf('due', 'target date', 'deadline');
      const estIdx = idxOf('estimate', 'points');
      const descIdx = idxOf('description', 'notes');

      if (titleIdx < 0) {
        throw new Error(
          'Could not locate a Title/Name/Summary column in CSV. Supported exports: Linear CSV, Todoist CSV, Trello JSON.'
        );
      }

      for (let r = 1; r < grid.length; r += 1) {
        const row = grid[r];
        const title = (row[titleIdx] ?? '').trim();
        if (!title) continue;
        const estRaw = estIdx >= 0 ? Number(row[estIdx] ?? '0') : 0;
        tasks.push({
          externalId: idIdx >= 0 && row[idIdx] ? row[idIdx] : `lin_${r}`,
          title,
          description: descIdx >= 0 ? (row[descIdx] ?? '').trim() : '',
          status: statusIdx >= 0 ? normalizeStatusLabel(row[statusIdx] ?? '') : 'Todo',
          priority: prioIdx >= 0 ? normalizePriorityLabel(row[prioIdx]) : 'Medium',
          projectName:
            projectIdx >= 0 && row[projectIdx]?.trim()
              ? row[projectIdx].trim()
              : fileName.replace(/\.csv$/i, '').trim() || 'Linear Imported Sprint',
          dueDate: dueIdx >= 0 ? normalizeIsoDate(row[dueIdx]) : null,
          estimateMinutes: estRaw > 0 ? Math.min(240, estRaw * 30) : 45,
          labels: [],
        });
      }
    }
  }

  if (tasks.length === 0) {
    throw new Error('No actionable tasks or cards were found in this export file.');
  }

  // Group tasks by projectName so each project becomes a cohesive Folio Project Page + Board
  const byProject = new Map<string, NormalizedCompetitorTask[]>();
  for (const t of tasks) {
    const bucket = byProject.get(t.projectName) ?? [];
    bucket.push(t);
    byProject.set(t.projectName, bucket);
  }

  const pagesToImport: ImportedPagePayload[] = [];
  for (const [projName, projTasks] of byProject.entries()) {
    const checklistLines = projTasks.map((t) => {
      const check = t.status === 'Done' ? 'x' : ' ';
      const metaParts = [t.priority, t.dueDate ? `Due ${t.dueDate}` : null].filter(Boolean);
      return `- [${check}] ${t.title}${metaParts.length ? ` (${metaParts.join(' · ')})` : ''}`;
    });
    const markdown = [
      `Imported from ${platform.toUpperCase()} (${fileName}) — ${projTasks.length} item${projTasks.length === 1 ? '' : 's'}.`,
      '',
      '## Action Checklist',
      ...checklistLines,
    ].join('\n');

    const importHlc = `${Date.now()}:0001:importer`;
    pagesToImport.push({
      title: projName,
      icon: platform === 'trello' ? '🗂️' : platform === 'todoist' ? '✅' : '📐',
      pageType: 'database',
      blocks: markdownToBlocks(markdown, () => importHlc).map(
        ({ id: _id, order: _order, hlc: _hlc, ...rest }) => rest
      ),
      database: buildDatabaseFromTasks(projName, projTasks),
      tags: ['imported', platform],
    });
  }

  if (tasks.length > 250) {
    warnings.push(`Large import (${tasks.length} tasks): Today backlog candidates capped at top 15 open items.`);
  }

  const openTasks = tasks.filter((t) => t.status !== 'Done');
  const todayBacklogCandidates = openTasks.slice(0, 15).map((t) => ({
    title: t.title,
    projectName: t.projectName,
    durationMinutes: t.estimateMinutes,
    priority: (t.priority.toLowerCase() as 'high' | 'medium' | 'low') || 'medium',
  }));

  return {
    platform,
    sourceFileName: fileName,
    projectNames: Array.from(byProject.keys()),
    totalTasks: tasks.length,
    completedTasks: tasks.filter((t) => t.status === 'Done').length,
    inProgressTasks: tasks.filter((t) => t.status === 'In Progress').length,
    highPriorityTasks: tasks.filter((t) => t.priority === 'High').length,
    warnings,
    pagesToImport,
    todayBacklogCandidates,
  };
}

export const COMPETITOR_SAMPLE_EXPORTS: Record<
  CompetitorPlatformId,
  { fileName: string; label: string; content: string }
> = {
  linear: {
    fileName: 'linear-agency-q4-issues.csv',
    label: 'Sample Linear Sprint CSV',
    content: [
      'ID,Title,Status,Priority,Project,Estimate,Due Date,Description',
      'CLN-101,Finalize brand positioning deck & pricing matrix,In Progress,High,Northstar Retainer,3,2026-12-02,Align executive summary before Thursday walkthrough',
      'CLN-102,Publish interactive Q1 scope proposal for sign-off,Todo,High,Northstar Retainer,2,2026-12-04,Include optional discovery workshop line item',
      'CLN-103,Audit onboarding intake form conversion drop-off,Backlog,Medium,Growth Funnel Audit,2,2026-12-08,Compare step 2 completion rates',
      'CLN-104,Ship client portal milestone receipts,Done,Medium,Northstar Retainer,1,2026-11-24,Verified with client lead',
    ].join('\n'),
  },
  trello: {
    fileName: 'trello-client-delivery-board.json',
    label: 'Sample Trello Board JSON',
    content: JSON.stringify(
      {
        name: 'Boutique Studio Delivery',
        lists: [
          { id: 'list_backlog', name: 'Backlog' },
          { id: 'list_doing', name: 'In Progress' },
          { id: 'list_done', name: 'Done' },
        ],
        cards: [
          {
            id: 'card_1',
            name: 'Homepage hero architecture & wireframes',
            desc: 'Deliver clean 1440px desktop + 390px mobile responsive frames.',
            idList: 'list_doing',
            due: '2026-12-03T17:00:00.000Z',
            labels: [{ name: 'High Priority' }],
          },
          {
            id: 'card_2',
            name: 'Prepare weekly client portal status update',
            desc: 'Summarize shipped deliverables and next week focus blocks.',
            idList: 'list_backlog',
            due: '2026-12-05T17:00:00.000Z',
            labels: [{ name: 'Client Ops' }],
          },
          {
            id: 'card_3',
            name: 'Kickoff call transcript & scope alignment',
            desc: 'Signed off on $14,500 retainer package.',
            idList: 'list_done',
            due: '2026-11-22T17:00:00.000Z',
            labels: [],
          },
        ],
      },
      null,
      2
    ),
  },
  todoist: {
    fileName: 'todoist-consultant-tasks.csv',
    label: 'Sample Todoist CSV',
    content: [
      'TYPE,CONTENT,DESCRIPTION,PRIORITY,INDENT,DATE',
      'task,Send signed retainer kickoff checklist to client,Attach portal link,4,1,2026-12-01',
      'task,Block 90m deep focus for Q1 architecture memo,Morning focus window,3,1,2026-12-02',
      'task,Reconcile November subcontractor invoices,Export CSV summary,2,1,2026-12-06',
    ].join('\n'),
  },
};

// ============================================================================
// 3. 1-Click Zero-Lock-In Portable Workspace Export Bundle
// ============================================================================

export interface PortableMarkdownEntry {
  path: string;
  pageId: string;
  title: string;
  content: string;
  byteLength: number;
  checksumHex: string;
}

export interface PortableCsvEntry {
  path: string;
  pageId: string;
  title: string;
  rowCount: number;
  csvContent: string;
  byteLength: number;
  checksumHex: string;
}

export interface PortableIntegrityFileEntry {
  path: string;
  byteLength: number;
  sha256: string;
}

export interface PortableIntegrityManifest {
  algorithm: 'SHA-256';
  generatedAt: string;
  fileCount: number;
  bundleSha256: string;
  files: PortableIntegrityFileEntry[];
}

export interface PortableWorkspaceExportBundle {
  format: 'folio-portable-export-v1';
  zeroLockInGuarantee: string;
  exportedAt: string;
  workspaceId: string;
  workspaceName: string;
  exportedBy: string;
  summary: {
    pageCount: number;
    databaseCount: number;
    scheduledDayCount: number;
    totalMarkdownBytes: number;
  };
  integrityManifest: PortableIntegrityManifest;
  markdownFiles: PortableMarkdownEntry[];
  csvDatabases: PortableCsvEntry[];
  todayPlanner: TodayPlannerPersistedState;
}

const SHA256_K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);

function rotr32(x: number, n: number): number {
  return (x >>> n) | (x << (32 - n));
}

export function sha256HexSync(input: string): string {
  const bytes = new TextEncoder().encode(input);
  const paddedLen = Math.ceil((bytes.length + 9) / 64) * 64;
  const padded = new Uint8Array(paddedLen);
  padded.set(bytes);
  padded[bytes.length] = 0x80;

  const view = new DataView(padded.buffer);
  const totalBits = bytes.length * 8;
  const bitLenHi = Math.floor(totalBits / 0x100000000);
  const bitLenLo = totalBits >>> 0;
  view.setUint32(paddedLen - 8, bitLenHi, false);
  view.setUint32(paddedLen - 4, bitLenLo, false);

  let h0 = 0x6a09e667;
  let h1 = 0xbb67ae85;
  let h2 = 0x3c6ef372;
  let h3 = 0xa54ff53a;
  let h4 = 0x510e527f;
  let h5 = 0x9b05688c;
  let h6 = 0x1f83d9ab;
  let h7 = 0x5be0cd19;

  const w = new Uint32Array(64);

  for (let offset = 0; offset < paddedLen; offset += 64) {
    for (let i = 0; i < 16; i += 1) {
      w[i] = view.getUint32(offset + i * 4, false);
    }
    for (let i = 16; i < 64; i += 1) {
      const s0 = rotr32(w[i - 15], 7) ^ rotr32(w[i - 15], 18) ^ (w[i - 15] >>> 3);
      const s1 = rotr32(w[i - 2], 17) ^ rotr32(w[i - 2], 19) ^ (w[i - 2] >>> 10);
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0;
    }

    let a = h0;
    let b = h1;
    let c = h2;
    let d = h3;
    let e = h4;
    let f = h5;
    let g = h6;
    let h = h7;

    for (let i = 0; i < 64; i += 1) {
      const S1 = rotr32(e, 6) ^ rotr32(e, 11) ^ rotr32(e, 25);
      const ch = (e & f) ^ (~e & g);
      const temp1 = (h + S1 + ch + SHA256_K[i] + w[i]) >>> 0;
      const S0 = rotr32(a, 2) ^ rotr32(a, 13) ^ rotr32(a, 22);
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const temp2 = (S0 + maj) >>> 0;

      h = g;
      g = f;
      f = e;
      e = (d + temp1) >>> 0;
      d = c;
      c = b;
      b = a;
      a = (temp1 + temp2) >>> 0;
    }

    h0 = (h0 + a) >>> 0;
    h1 = (h1 + b) >>> 0;
    h2 = (h2 + c) >>> 0;
    h3 = (h3 + d) >>> 0;
    h4 = (h4 + e) >>> 0;
    h5 = (h5 + f) >>> 0;
    h6 = (h6 + g) >>> 0;
    h7 = (h7 + h) >>> 0;
  }

  return [h0, h1, h2, h3, h4, h5, h6, h7]
    .map((word) => (word >>> 0).toString(16).padStart(8, '0'))
    .join('');
}

function safeFileSlug(title: string, fallback: string): string {
  const cleaned = title
    .trim()
    .replace(/[^a-zA-Z0-9-_ ]+/g, '')
    .replace(/\s+/g, '-')
    .slice(0, 64);
  return cleaned || fallback;
}

function escapeRfc4180CsvCell(val: unknown): string {
  const raw = Array.isArray(val)
    ? val.join('; ')
    : val === null || val === undefined
      ? ''
      : String(val);
  if (raw.includes(',') || raw.includes('"') || raw.includes('\n') || raw.includes('\r')) {
    return `"${raw.replace(/"/g, '""')}"`;
  }
  return raw;
}

function serializeDatabaseToCsv(db: NotionDatabase): string {
  const orderedRows = getOrderedRows(db);
  const headerLine = db.properties.map((p) => escapeRfc4180CsvCell(p.name)).join(',');
  const rowLines = orderedRows.map((row) =>
    db.properties.map((p) => escapeRfc4180CsvCell(row.properties[p.id])).join(',')
  );
  return [headerLine, ...rowLines].join('\n');
}

export function buildPortableWorkspaceExportBundle(params: {
  workspaceId: string;
  workspaceName: string;
  pages: Record<string, NotionPage>;
  todayPlannerState: TodayPlannerPersistedState;
  exportedBy: string;
  nowIso?: string;
}): PortableWorkspaceExportBundle {
  const exportedAt = params.nowIso ?? new Date().toISOString();
  const activePages = Object.values(params.pages)
    .filter((p) => !p.isTrashed)
    .sort((a, b) => a.title.localeCompare(b.title));

  const markdownFiles: PortableMarkdownEntry[] = [];
  const csvDatabases: PortableCsvEntry[] = [];
  const manifestFiles: PortableIntegrityFileEntry[] = [];
  let totalMarkdownBytes = 0;

  for (const page of activePages) {
    const slug = safeFileSlug(page.title, page.id);
    const bodyMd = pageToMarkdown(page);
    const frontmatter = [
      '---',
      `id: "${page.id}"`,
      `title: "${page.title.replace(/"/g, '\\"')}"`,
      `type: "${page.pageType}"`,
      page.objectType ? `objectType: "${page.objectType}"` : null,
      page.tags.length > 0 ? `tags: [${page.tags.map((t) => `"${t}"`).join(', ')}]` : null,
      `updatedAt: "${new Date(page.updatedAt).toISOString()}"`,
      '---',
      '',
      bodyMd,
    ]
      .filter((line) => line !== null)
      .join('\n');

    const byteLength = new TextEncoder().encode(frontmatter).length;
    const mdSha256 = sha256HexSync(frontmatter);
    const mdPath = `pages/${slug}.md`;
    totalMarkdownBytes += byteLength;
    markdownFiles.push({
      path: mdPath,
      pageId: page.id,
      title: page.title || 'Untitled',
      content: frontmatter,
      byteLength,
      checksumHex: mdSha256,
    });
    manifestFiles.push({
      path: mdPath,
      byteLength,
      sha256: mdSha256,
    });

    if (page.database) {
      const csvContent = serializeDatabaseToCsv(page.database);
      const csvBytes = new TextEncoder().encode(csvContent).length;
      const csvSha256 = sha256HexSync(csvContent);
      const csvPath = `databases/${slug}.csv`;
      csvDatabases.push({
        path: csvPath,
        pageId: page.id,
        title: page.title || 'Database',
        rowCount: Object.keys(page.database.rows ?? {}).length,
        csvContent,
        byteLength: csvBytes,
        checksumHex: csvSha256,
      });
      manifestFiles.push({
        path: csvPath,
        byteLength: csvBytes,
        sha256: csvSha256,
      });
    }
  }

  const plannerJson = JSON.stringify(params.todayPlannerState, null, 2);
  const plannerBytes = new TextEncoder().encode(plannerJson).length;
  manifestFiles.push({
    path: 'schedule/today-planner.json',
    byteLength: plannerBytes,
    sha256: sha256HexSync(plannerJson),
  });

  manifestFiles.sort((a, b) => a.path.localeCompare(b.path));
  const manifestInput = manifestFiles.map((f) => `${f.sha256}  ${f.path}`).join('\n');
  const bundleSha256 = sha256HexSync(manifestInput);

  return {
    format: 'folio-portable-export-v1',
    zeroLockInGuarantee:
      'Standard CommonMark Markdown with YAML frontmatter + RFC-4180 CSV tables + JSON schedule + SHA-256 checksum manifest. Readable directly in Obsidian, VS Code, Notion, Excel, or any Git repo.',
    exportedAt,
    workspaceId: params.workspaceId || 'default',
    workspaceName: params.workspaceName || 'Folio Workspace',
    exportedBy: params.exportedBy || 'Workspace Owner',
    summary: {
      pageCount: markdownFiles.length,
      databaseCount: csvDatabases.length,
      scheduledDayCount: Object.keys(params.todayPlannerState.blocksByDate ?? {}).length,
      totalMarkdownBytes,
    },
    integrityManifest: {
      algorithm: 'SHA-256',
      generatedAt: exportedAt,
      fileCount: manifestFiles.length,
      bundleSha256,
      files: manifestFiles,
    },
    markdownFiles,
    csvDatabases,
    todayPlanner: params.todayPlannerState,
  };
}

// ============================================================================
// 4. Cross-Device Encrypted TodayPlanner Sync Payload & Deterministic Merge
// ============================================================================

export interface SyncedTodayPlannerEnvelopePayload {
  schemaVersion: 1;
  updatedAtMs: number;
  deviceId: string;
  planner: TodayPlannerPersistedState;
}

function mergeDateTimeboxes(
  localItems: TodayScheduledBlock[],
  remoteItems: TodayScheduledBlock[],
  preferRemote: boolean
): TodayScheduledBlock[] {
  const byId = new Map<string, TodayScheduledBlock>();
  const first = preferRemote ? localItems : remoteItems;
  const second = preferRemote ? remoteItems : localItems;
  for (const item of first) {
    if (item && item.id) byId.set(item.id, item);
  }
  for (const item of second) {
    if (item && item.id) byId.set(item.id, item);
  }
  return Array.from(byId.values()).sort((a, b) => a.startMinutes - b.startMinutes);
}

export function mergeTodayPlannerStates(
  local: TodayPlannerPersistedState,
  localUpdatedAtMs: number,
  remote: SyncedTodayPlannerEnvelopePayload
): { merged: TodayPlannerPersistedState; mergedUpdatedAtMs: number; changed: boolean } {
  if (!remote || !remote.planner || typeof remote.planner !== 'object') {
    return { merged: local, mergedUpdatedAtMs: localUpdatedAtMs, changed: false };
  }

  const preferRemote = (remote.updatedAtMs || 0) >= (localUpdatedAtMs || 0);
  const nextCapacity = preferRemote
    ? remote.planner.dailyCapacityMinutes || local.dailyCapacityMinutes || 360
    : local.dailyCapacityMinutes || remote.planner.dailyCapacityMinutes || 360;

  const allDates = new Set<string>([
    ...Object.keys(local.blocksByDate ?? {}),
    ...Object.keys(remote.planner.blocksByDate ?? {}),
  ]);

  const nextBlocksByDate: Record<string, TodayScheduledBlock[]> = {};
  for (const dateKey of allDates) {
    const lList = local.blocksByDate?.[dateKey] ?? [];
    const rList = remote.planner.blocksByDate?.[dateKey] ?? [];
    nextBlocksByDate[dateKey] = mergeDateTimeboxes(lList, rList, preferRemote);
  }

  const merged: TodayPlannerPersistedState = {
    dailyCapacityMinutes: Math.max(60, Math.min(960, nextCapacity)),
    blocksByDate: nextBlocksByDate,
  };

  const prevSerialized = JSON.stringify(local);
  const nextSerialized = JSON.stringify(merged);

  return {
    merged,
    mergedUpdatedAtMs: Math.max(localUpdatedAtMs || 0, remote.updatedAtMs || 0),
    changed: prevSerialized !== nextSerialized,
  };
}
