import type { NotionPage } from '../types/notion';
import { getOrderedBlocks, getOrderedRows } from './crdt';
import { resolveOwningProjectId } from './workspaceSwitchContinuity';

export type LinearPriorityId = 'urgent' | 'high' | 'medium' | 'low';
export type LinearStatusLabel = 'Backlog' | 'Todo' | 'In Progress' | 'Blocked' | 'Done';

export const LINEAR_PRIORITIES: readonly LinearPriorityId[] = [
  'urgent',
  'high',
  'medium',
  'low',
] as const;

export const LINEAR_STATUSES: readonly LinearStatusLabel[] = [
  'Backlog',
  'Todo',
  'In Progress',
  'Blocked',
  'Done',
] as const;

export interface WorkspaceActionableTask {
  id: string;
  sourceKind: 'todo_block' | 'database_row';
  pageId: string;
  pageTitle: string;
  blockId?: string;
  rowId?: string;
  statusPropId?: string;
  priorityPropId?: string;
  doneStatusValue?: string;
  projectId: string;
  projectTitle: string;
  projectIcon: string;
  title: string;
  statusLabel: LinearStatusLabel;
  priority: LinearPriorityId;
  completed: boolean;
  updatedAt: number;
}

export interface TodayScheduledBlock {
  id: string;
  dateKey: string; // YYYY-MM-DD
  taskId: string | null;
  pageId: string | null;
  blockId?: string;
  rowId?: string;
  statusPropId?: string;
  doneStatusValue?: string;
  projectId: string | null;
  projectTitle: string;
  projectIcon: string;
  title: string;
  startMinutes: number; // minutes from 00:00 (e.g. 540 = 09:00)
  durationMinutes: number; // 15..240
  priority: LinearPriorityId;
  completed: boolean;
  rolledOverCount: number;
}

export interface TodayPlannerPersistedState {
  dailyCapacityMinutes: number;
  blocksByDate: Record<string, TodayScheduledBlock[]>;
}

export interface CalendarSlotInput {
  id: string;
  title: string;
  startIso: string;
  endIso?: string;
}

export interface TodayFocusSummary {
  plannedMinutes: number;
  completedMinutes: number;
  remainingMinutes: number;
  meetingMinutes: number;
  capacityMinutes: number;
  isOverCapacity: boolean;
  overloadMinutes: number;
  completionRatio: number;
}

export function formatDateKeyLocal(date: Date = new Date()): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function addDaysToDateKey(dateKey: string, deltaDays: number): string {
  const parts = dateKey.split('-').map(Number);
  if (parts.length !== 3 || parts.some((n) => Number.isNaN(n))) {
    const fallback = new Date();
    fallback.setDate(fallback.getDate() + deltaDays);
    return formatDateKeyLocal(fallback);
  }
  const dt = new Date(parts[0], parts[1] - 1, parts[2], 12, 0, 0);
  dt.setDate(dt.getDate() + deltaDays);
  return formatDateKeyLocal(dt);
}

export function formatMinutesAsClock(totalMinutes: number): string {
  const clamped = Math.max(0, Math.min(23 * 60 + 59, Math.round(totalMinutes)));
  const h = Math.floor(clamped / 60);
  const m = clamped % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

export function formatDurationCompact(minutes: number): string {
  const clean = Math.max(0, Math.round(minutes));
  const h = Math.floor(clean / 60);
  const m = clean % 60;
  if (h > 0 && m > 0) return `${h}h ${m}m`;
  if (h > 0) return `${h}h`;
  return `${m}m`;
}

export function normalizePriorityLabel(raw: unknown): LinearPriorityId {
  const text = String(raw ?? '').trim().toLowerCase();
  if (text.includes('urgent') || text === 'p0' || text === 'critical') return 'urgent';
  if (text.includes('high') || text === 'p1') return 'high';
  if (text.includes('low') || text === 'p3') return 'low';
  return 'medium';
}

export function normalizeLinearStatus(raw: unknown, completedFallback = false): LinearStatusLabel {
  if (completedFallback) return 'Done';
  const text = String(raw ?? '').trim().toLowerCase();
  if (!text) return 'Todo';
  if (text.includes('done') || text.includes('complete') || text.includes('shipped') || text.includes('resolved')) {
    return 'Done';
  }
  if (text.includes('block')) return 'Blocked';
  if (text.includes('progress') || text.includes('active') || text.includes('doing') || text.includes('review')) {
    return 'In Progress';
  }
  if (text.includes('backlog') || text.includes('icebox') || text.includes('later')) {
    return 'Backlog';
  }
  return 'Todo';
}

export function cycleLinearPriority(
  current: LinearPriorityId,
  direction: 1 | -1 = 1
): LinearPriorityId {
  const idx = LINEAR_PRIORITIES.indexOf(current);
  const base = idx === -1 ? 2 : idx;
  const next = (base + direction + LINEAR_PRIORITIES.length) % LINEAR_PRIORITIES.length;
  return LINEAR_PRIORITIES[next];
}

export function cycleLinearStatus(
  current: LinearStatusLabel,
  direction: 1 | -1 = 1
): LinearStatusLabel {
  const idx = LINEAR_STATUSES.indexOf(current);
  const base = idx === -1 ? 1 : idx;
  const next = (base + direction + LINEAR_STATUSES.length) % LINEAR_STATUSES.length;
  return LINEAR_STATUSES[next];
}

export function extractActionableWorkspaceTasks(
  pages: Record<string, NotionPage>,
  allowedProjectIds: Set<string> | null = null
): WorkspaceActionableTask[] {
  const tasks: WorkspaceActionableTask[] = [];
  const allPages = Object.values(pages)
    .filter((p) => !p.isTrashed && !p.isDatabaseRowPage)
    .sort((a, b) => b.updatedAt - a.updatedAt);

  for (const page of allPages) {
    const resolvedProjectId = resolveOwningProjectId(page.id, pages) ?? page.id;
    if (allowedProjectIds && !allowedProjectIds.has(resolvedProjectId)) continue;

    const projPage = pages[resolvedProjectId] ?? page;
    const projectTitle = projPage.title || 'Workspace';
    const projectIcon = projPage.icon || '📁';

    // 1. Database rows (prioritized structured tasks/issues)
    if (page.database) {
      const titleProp = page.database.properties.find((prop) => prop.type === 'title');
      const statusProp = page.database.properties.find(
        (prop) => prop.type === 'status' || (prop.type === 'select' && /status|state/i.test(prop.name))
      );
      const priorityProp = page.database.properties.find(
        (prop) => prop.type === 'select' && /priority|severity|urgency/i.test(prop.name)
      );
      const doneOptions = statusProp?.statusGroups?.complete ?? ['Done', 'Completed', 'Shipped'];
      const doneSet = new Set(doneOptions.map((s) => s.toLowerCase()));
      const doneStatusValue = doneOptions[0] ?? 'Done';

      const orderedRows = getOrderedRows(page.database);

      for (const row of orderedRows) {
        const rawTitle = titleProp
          ? String(row.properties[titleProp.id] ?? '').trim()
          : '';
        if (!rawTitle) continue;
        const rawStatus = statusProp ? String(row.properties[statusProp.id] ?? '') : '';
        const isDone = doneSet.has(rawStatus.trim().toLowerCase()) || normalizeLinearStatus(rawStatus) === 'Done';
        const statusLabel = normalizeLinearStatus(rawStatus, isDone);
        const rawPriority = priorityProp ? row.properties[priorityProp.id] : 'medium';
        const priority = normalizePriorityLabel(rawPriority);

        tasks.push({
          id: `dbrow_${page.id}_${row.id}`,
          sourceKind: 'database_row',
          pageId: page.id,
          pageTitle: page.title || 'Untitled Database',
          rowId: row.id,
          statusPropId: statusProp?.id,
          priorityPropId: priorityProp?.id,
          doneStatusValue,
          projectId: projPage.id,
          projectTitle,
          projectIcon,
          title: rawTitle,
          statusLabel,
          priority,
          completed: isDone,
          updatedAt: page.updatedAt,
        });
      }
    }

    // 2. Page checklist (`todo`) blocks
    const blocks = getOrderedBlocks(page);
    for (const blk of blocks) {
      if (blk.type !== 'todo') continue;
      const cleanText = blk.content.replace(/\s+/g, ' ').trim();
      if (!cleanText) continue;
      const completed = Boolean(blk.checked);
      const inferredPriority: LinearPriorityId = /\b(urgent|blocker|critical|p0)\b/i.test(cleanText)
        ? 'urgent'
        : /\b(high|important|p1|cutover|security)\b/i.test(cleanText)
          ? 'high'
          : 'medium';

      tasks.push({
        id: `todo_${page.id}_${blk.id}`,
        sourceKind: 'todo_block',
        pageId: page.id,
        pageTitle: page.title || 'Untitled',
        blockId: blk.id,
        projectId: projPage.id,
        projectTitle,
        projectIcon,
        title: cleanText,
        statusLabel: completed ? 'Done' : 'Todo',
        priority: inferredPriority,
        completed,
        updatedAt: page.updatedAt,
      });
    }
  }

  const priorityRank: Record<LinearPriorityId, number> = {
    urgent: 0,
    high: 1,
    medium: 2,
    low: 3,
  };

  return tasks.sort((a, b) => {
    if (a.completed !== b.completed) return a.completed ? 1 : -1;
    if (priorityRank[a.priority] !== priorityRank[b.priority]) {
      return priorityRank[a.priority] - priorityRank[b.priority];
    }
    return b.updatedAt - a.updatedAt;
  });
}

export function findNextAvailableSlotMinutes(
  existingBlocks: readonly TodayScheduledBlock[],
  durationMinutes: number,
  preferredStartMinutes = 9 * 60,
  calendarBusyRanges: ReadonlyArray<{ startMinutes: number; endMinutes: number }> = []
): number {
  const cleanDuration = Math.max(15, Math.min(240, Math.round(durationMinutes / 15) * 15));
  const occupied = [
    ...existingBlocks.map((b) => ({
      start: b.startMinutes,
      end: b.startMinutes + b.durationMinutes,
    })),
    ...calendarBusyRanges.map((r) => ({
      start: r.startMinutes,
      end: r.endMinutes,
    })),
  ].sort((a, b) => a.start - b.start);

  let candidate = Math.max(6 * 60, Math.min(22 * 60, Math.round(preferredStartMinutes / 15) * 15));
  const latestStart = 22 * 60;

  while (candidate <= latestStart) {
    const candidateEnd = candidate + cleanDuration;
    const conflict = occupied.find(
      (interval) => candidate < interval.end && candidateEnd > interval.start
    );
    if (!conflict) {
      return candidate;
    }
    candidate = Math.ceil(conflict.end / 15) * 15;
  }

  return Math.min(latestStart, Math.max(8 * 60, preferredStartMinutes));
}

export interface ScheduleTodayInput {
  id?: string;
  taskId?: string | null;
  pageId?: string | null;
  blockId?: string;
  rowId?: string;
  statusPropId?: string;
  doneStatusValue?: string;
  projectId?: string | null;
  projectTitle?: string;
  projectIcon?: string;
  title: string;
  durationMinutes?: number;
  preferredStartMinutes?: number;
  explicitStartMinutes?: number;
  priority?: LinearPriorityId;
  calendarBusyRanges?: ReadonlyArray<{ startMinutes: number; endMinutes: number }>;
}

export function scheduleTaskIntoToday(
  state: TodayPlannerPersistedState,
  dateKey: string,
  input: ScheduleTodayInput
): TodayPlannerPersistedState {
  const cleanTitle = input.title.trim();
  if (!cleanTitle) return state;

  const existing = state.blocksByDate[dateKey] ?? [];
  if (input.taskId && existing.some((b) => b.taskId === input.taskId)) {
    return state;
  }

  const durationMinutes = Math.max(
    15,
    Math.min(240, Math.round((input.durationMinutes ?? 60) / 15) * 15)
  );
  const startMinutes =
    typeof input.explicitStartMinutes === 'number'
      ? Math.max(6 * 60, Math.min(22 * 60, Math.round(input.explicitStartMinutes / 15) * 15))
      : findNextAvailableSlotMinutes(
          existing,
          durationMinutes,
          input.preferredStartMinutes ?? 9 * 60,
          input.calendarBusyRanges ?? []
        );

  const nextBlock: TodayScheduledBlock = {
    id: input.id || `tblock_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`,
    dateKey,
    taskId: input.taskId ?? null,
    pageId: input.pageId ?? null,
    blockId: input.blockId,
    rowId: input.rowId,
    statusPropId: input.statusPropId,
    doneStatusValue: input.doneStatusValue,
    projectId: input.projectId ?? null,
    projectTitle: input.projectTitle?.trim() || 'Workspace',
    projectIcon: input.projectIcon || '📁',
    title: cleanTitle.slice(0, 200),
    startMinutes,
    durationMinutes,
    priority: input.priority ?? 'medium',
    completed: false,
    rolledOverCount: 0,
  };

  const nextDayBlocks = [...existing, nextBlock].sort((a, b) => a.startMinutes - b.startMinutes);
  return {
    ...state,
    blocksByDate: {
      ...state.blocksByDate,
      [dateKey]: nextDayBlocks,
    },
  };
}

export function rolloverUnfinishedBlocks(
  state: TodayPlannerPersistedState,
  fromDateKey: string,
  toDateKey: string
): { nextState: TodayPlannerPersistedState; movedCount: number } {
  if (fromDateKey === toDateKey) {
    return { nextState: state, movedCount: 0 };
  }
  const sourceBlocks = state.blocksByDate[fromDateKey] ?? [];
  const unfinished = sourceBlocks.filter((b) => !b.completed);
  if (unfinished.length === 0) {
    return { nextState: state, movedCount: 0 };
  }

  const keptCompleted = sourceBlocks.filter((b) => b.completed);
  let targetBlocks = [...(state.blocksByDate[toDateKey] ?? [])];
  let movedCount = 0;

  for (const blk of unfinished) {
    const duplicate = blk.taskId && targetBlocks.some((tb) => tb.taskId === blk.taskId);
    if (duplicate) continue;

    const nextStart = findNextAvailableSlotMinutes(
      targetBlocks,
      blk.durationMinutes,
      Math.max(9 * 60, blk.startMinutes)
    );
    targetBlocks.push({
      ...blk,
      dateKey: toDateKey,
      startMinutes: nextStart,
      rolledOverCount: (blk.rolledOverCount || 0) + 1,
    });
    movedCount += 1;
  }

  targetBlocks = targetBlocks.sort((a, b) => a.startMinutes - b.startMinutes);

  return {
    movedCount,
    nextState: {
      ...state,
      blocksByDate: {
        ...state.blocksByDate,
        [fromDateKey]: keptCompleted,
        [toDateKey]: targetBlocks,
      },
    },
  };
}

export function computeTodayFocusSummary(
  blocks: readonly TodayScheduledBlock[],
  calendarEvents: readonly CalendarSlotInput[] = [],
  capacityMinutes = 360
): TodayFocusSummary {
  const safeCapacity = Math.max(60, Math.min(720, capacityMinutes));
  let plannedMinutes = 0;
  let completedMinutes = 0;

  for (const blk of blocks) {
    plannedMinutes += blk.durationMinutes;
    if (blk.completed) {
      completedMinutes += blk.durationMinutes;
    }
  }

  let meetingMinutes = 0;
  for (const ev of calendarEvents) {
    const startMs = Date.parse(ev.startIso);
    const endMs = ev.endIso ? Date.parse(ev.endIso) : startMs + 30 * 60 * 1000;
    if (!Number.isNaN(startMs) && !Number.isNaN(endMs) && endMs > startMs) {
      meetingMinutes += Math.min(240, Math.round((endMs - startMs) / 60000));
    }
  }

  const totalCommitted = plannedMinutes + meetingMinutes;
  const remainingMinutes = Math.max(0, plannedMinutes - completedMinutes);
  const overloadMinutes = Math.max(0, totalCommitted - safeCapacity);

  return {
    plannedMinutes,
    completedMinutes,
    remainingMinutes,
    meetingMinutes,
    capacityMinutes: safeCapacity,
    isOverCapacity: overloadMinutes > 0,
    overloadMinutes,
    completionRatio: plannedMinutes > 0 ? Math.min(1, completedMinutes / plannedMinutes) : 0,
  };
}

export interface LinearQuickIssueDraft {
  title: string;
  description?: string;
  projectId: string;
  status: LinearStatusLabel;
  priority: LinearPriorityId;
  scheduleToday: boolean;
  todayDurationMinutes?: number;
}

export function validateLinearQuickIssueInput(
  raw: Partial<LinearQuickIssueDraft>
): { ok: true; value: LinearQuickIssueDraft } | { ok: false; error: string } {
  const title = typeof raw.title === 'string' ? raw.title.trim() : '';
  if (!title) {
    return { ok: false, error: 'Enter an issue or task title.' };
  }
  if (title.length > 200) {
    return { ok: false, error: 'Keep the issue title under 200 characters.' };
  }
  const projectId = typeof raw.projectId === 'string' ? raw.projectId.trim() : '';
  if (!projectId) {
    return { ok: false, error: 'Select a target project.' };
  }
  const status: LinearStatusLabel =
    raw.status && (LINEAR_STATUSES as readonly string[]).includes(raw.status)
      ? raw.status
      : 'Todo';
  const priority: LinearPriorityId =
    raw.priority && (LINEAR_PRIORITIES as readonly string[]).includes(raw.priority)
      ? raw.priority
      : 'medium';
  const duration = Math.max(15, Math.min(240, Number(raw.todayDurationMinutes || 60)));

  return {
    ok: true,
    value: {
      title,
      description: typeof raw.description === 'string' ? raw.description.trim().slice(0, 2000) : '',
      projectId,
      status,
      priority,
      scheduleToday: Boolean(raw.scheduleToday),
      todayDurationMinutes: duration,
    },
  };
}

function decodeHtmlEntities(input: string): string {
  return input
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&#(\d+);/g, (_m, dec) => {
      const code = Number(dec);
      return Number.isFinite(code) && code > 31 && code < 127000
        ? String.fromCodePoint(code)
        : '';
    });
}

function sanitizeHttpHref(rawHref: string, baseUrl: string): string | null {
  const trimmed = rawHref.trim();
  if (!trimmed) return null;
  if (/^(javascript|data|vbscript|file):/i.test(trimmed)) return null;
  try {
    const resolved = new URL(trimmed, baseUrl);
    if (resolved.protocol !== 'https:' && resolved.protocol !== 'http:') return null;
    return resolved.toString();
  } catch {
    return null;
  }
}

export interface ExtractedWebArticle {
  title: string;
  siteName: string;
  excerpt: string;
  markdown: string;
  wordCount: number;
}

export function extractReadableMarkdownFromHtml(
  rawHtml: string,
  sourceUrl: string
): ExtractedWebArticle {
  const safeUrl = sanitizeHttpHref(sourceUrl, 'https://example.com') ?? 'https://example.com';
  const host = (() => {
    try {
      return new URL(safeUrl).hostname.replace(/^www\./i, '');
    } catch {
      return 'web';
    }
  })();

  const titleMatch = rawHtml.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  const ogTitleMatch =
    rawHtml.match(/<meta[^>]+property=["']og:title["'][^>]+content=["']([^"']+)["']/i) ??
    rawHtml.match(/<meta[^>]+content=["']([^"']+)["'][^>]+property=["']og:title["']/i);
  const descMatch =
    rawHtml.match(/<meta[^>]+name=["']description["'][^>]+content=["']([^"']+)["']/i) ??
    rawHtml.match(/<meta[^>]+property=["']og:description["'][^>]+content=["']([^"']+)["']/i);

  const rawTitle = decodeHtmlEntities((ogTitleMatch?.[1] || titleMatch?.[1] || host).trim())
    .replace(/\s+/g, ' ')
    .slice(0, 160);

  // Focus on <article> or <main> when available, otherwise <body>
  const articleRegionMatch =
    rawHtml.match(/<article\b[^>]*>([\s\S]*?)<\/article>/i) ??
    rawHtml.match(/<main\b[^>]*>([\s\S]*?)<\/main>/i) ??
    rawHtml.match(/<body\b[^>]*>([\s\S]*?)<\/body>/i);

  let bodyHtml = articleRegionMatch ? articleRegionMatch[1] : rawHtml;

  // Strip dangerous / noisy containers completely
  bodyHtml = bodyHtml
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<(script|style|noscript|iframe|object|embed|svg|canvas|form|nav|footer|aside)\b[^>]*>[\s\S]*?<\/\1>/gi, ' ');

  // Convert safe inline links before stripping tags
  bodyHtml = bodyHtml.replace(
    /<a\b[^>]*href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi,
    (_full, href: string, inner: string) => {
      const text = decodeHtmlEntities(inner.replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim();
      const validHref = sanitizeHttpHref(href, safeUrl);
      if (!text) return '';
      return validHref ? `[${text}](${validHref})` : text;
    }
  );

  // Convert block tags into clean Markdown markers
  bodyHtml = bodyHtml
    .replace(/<pre\b[^>]*>([\s\S]*?)<\/pre>/gi, (_m, code: string) => {
      const cleanCode = decodeHtmlEntities(code.replace(/<[^>]+>/g, '')).trim();
      return cleanCode ? `\n\n\`\`\`\n${cleanCode}\n\`\`\`\n\n` : '\n';
    })
    .replace(/<h1\b[^>]*>([\s\S]*?)<\/h1>/gi, '\n\n# $1\n\n')
    .replace(/<h2\b[^>]*>([\s\S]*?)<\/h2>/gi, '\n\n## $1\n\n')
    .replace(/<h3\b[^>]*>([\s\S]*?)<\/h3>/gi, '\n\n### $1\n\n')
    .replace(/<li\b[^>]*>([\s\S]*?)<\/li>/gi, '\n- $1')
    .replace(/<blockquote\b[^>]*>([\s\S]*?)<\/blockquote>/gi, '\n\n> $1\n\n')
    .replace(/<(p|div|section|br|tr)\b[^>]*>/gi, '\n\n')
    .replace(/<code\b[^>]*>([\s\S]*?)<\/code>/gi, '`$1`')
    .replace(/<(strong|b)\b[^>]*>([\s\S]*?)<\/\1>/gi, '**$2**')
    .replace(/<[^>]+>/g, ' ');

  const decoded = decodeHtmlEntities(bodyHtml);
  const lines = decoded
    .split(/\r?\n/)
    .map((line) => line.replace(/[ \t]+/g, ' ').trim())
    .filter((line, idx, arr) => {
      if (!line) return idx > 0 && arr[idx - 1] !== '';
      return true;
    });

  const cleanBody = lines.join('\n').replace(/\n{3,}/g, '\n\n').trim();
  const rawExcerpt = decodeHtmlEntities(descMatch?.[1] ?? '')
    .replace(/\s+/g, ' ')
    .trim();
  const excerpt =
    rawExcerpt ||
    cleanBody
      .replace(/^#+\s+/gm, '')
      .replace(/\s+/g, ' ')
      .slice(0, 240);

  const headerMd = [
    `> Clipped from [${host}](${safeUrl})`,
    excerpt ? `> ${excerpt}` : '',
  ]
    .filter(Boolean)
    .join('\n');

  const combinedMd = [headerMd, cleanBody || excerpt || `Saved link: ${safeUrl}`]
    .filter(Boolean)
    .join('\n\n')
    .slice(0, 24000);

  const words = combinedMd.split(/\s+/).filter(Boolean);

  return {
    title: rawTitle || host,
    siteName: host,
    excerpt: excerpt.slice(0, 260),
    markdown: combinedMd,
    wordCount: words.length,
  };
}
