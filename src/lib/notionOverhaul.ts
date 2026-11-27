import type {
  CategoryColorKey,
  ColumnCalculationType,
  DatabaseProperty,
  DatabaseRow,
  NotionPage,
} from '../types/notion';

export const SIDEBAR_MIN_WIDTH = 200;
export const SIDEBAR_MAX_WIDTH = 420;
export const SIDEBAR_DEFAULT_WIDTH = 248;

export function clampSidebarWidth(width: number): number {
  if (!Number.isFinite(width)) return SIDEBAR_DEFAULT_WIDTH;
  return Math.max(SIDEBAR_MIN_WIDTH, Math.min(SIDEBAR_MAX_WIDTH, Math.round(width)));
}

export const CATEGORY_COLOR_ORDER: CategoryColorKey[] = [
  'purple',
  'amber',
  'orange',
  'rose',
  'blue',
  'brown',
  'green',
  'gray',
];

export interface CategoryChipTheme {
  key: CategoryColorKey;
  label: string;
  chipClass: string;
  swatchClass: string;
}

export const CATEGORY_COLOR_THEMES: Record<CategoryColorKey, CategoryChipTheme> = {
  purple: {
    key: 'purple',
    label: 'Purple',
    chipClass:
      'bg-[#EBE4F7] text-[#58398A] dark:bg-[#493864] dark:text-[#EAE2F8]',
    swatchClass: 'bg-[#8A63D2]',
  },
  amber: {
    key: 'amber',
    label: 'Yellow',
    chipClass:
      'bg-[#F6E8C6] text-[#735116] dark:bg-[#5E4A24] dark:text-[#F6E7C4]',
    swatchClass: 'bg-[#CA9828]',
  },
  orange: {
    key: 'orange',
    label: 'Orange',
    chipClass:
      'bg-[#F5DEC9] text-[#7A3E14] dark:bg-[#6A4329] dark:text-[#F7E3D2]',
    swatchClass: 'bg-[#D9730D]',
  },
  rose: {
    key: 'rose',
    label: 'Pink',
    chipClass:
      'bg-[#F5DCE6] text-[#782B4B] dark:bg-[#5E3647] dark:text-[#F6DFE9]',
    swatchClass: 'bg-[#C85A89]',
  },
  blue: {
    key: 'blue',
    label: 'Blue',
    chipClass:
      'bg-[#DCEBF8] text-[#1D517A] dark:bg-[#2E5476] dark:text-[#DFEFFC]',
    swatchClass: 'bg-[#337EA9]',
  },
  brown: {
    key: 'brown',
    label: 'Brown',
    chipClass:
      'bg-[#EAE0D7] text-[#5D4330] dark:bg-[#524034] dark:text-[#EDE2D9]',
    swatchClass: 'bg-[#9F6B53]',
  },
  green: {
    key: 'green',
    label: 'Green',
    chipClass:
      'bg-[#DCEEE3] text-[#1E5B3A] dark:bg-[#2F5740] dark:text-[#DFF1E6]',
    swatchClass: 'bg-[#448361]',
  },
  gray: {
    key: 'gray',
    label: 'Gray',
    chipClass:
      'bg-[#E6E5E3] text-[#4A4843] dark:bg-[#434341] dark:text-[#E4E3DF]',
    swatchClass: 'bg-[#787774]',
  },
};

const CANONICAL_CATEGORY_HINTS: Record<string, CategoryColorKey> = {
  'government and politics': 'purple',
  economy: 'amber',
  'military and personnel': 'orange',
  'news and social': 'rose',
  'systems and llm': 'blue',
  'ui and design': 'brown',
  release: 'green',
  testing: 'gray',
  shipped: 'green',
  completed: 'green',
  done: 'green',
  accepted: 'green',
  'in progress': 'blue',
  active: 'blue',
  'in review': 'amber',
  proposed: 'amber',
  planned: 'purple',
  backlog: 'gray',
  superseded: 'gray',
  critical: 'rose',
  high: 'orange',
  medium: 'amber',
  low: 'gray',
};

export function resolveCategoryColorKey(
  optionName: string,
  explicitColors?: Record<string, CategoryColorKey>
): CategoryColorKey {
  if (explicitColors && explicitColors[optionName]) {
    return explicitColors[optionName];
  }
  const normalized = optionName.trim().toLowerCase();
  if (CANONICAL_CATEGORY_HINTS[normalized]) {
    return CANONICAL_CATEGORY_HINTS[normalized];
  }
  let hash = 0;
  for (let i = 0; i < normalized.length; i += 1) {
    hash = (hash * 31 + normalized.charCodeAt(i)) >>> 0;
  }
  return CATEGORY_COLOR_ORDER[hash % CATEGORY_COLOR_ORDER.length];
}

export function filterAndSuggestCategoryOptions(
  options: string[],
  query: string
): {
  filtered: string[];
  canCreate: boolean;
  trimmedQuery: string;
} {
  const trimmedQuery = query.trim().replace(/\s+/g, ' ');
  const lower = trimmedQuery.toLowerCase();
  const filtered = lower
    ? options.filter((opt) => opt.toLowerCase().includes(lower))
    : [...options];
  const exactExists = trimmedQuery
    ? options.some((opt) => opt.trim().toLowerCase() === lower)
    : true;
  return {
    filtered,
    canCreate: Boolean(trimmedQuery) && !exactExists,
    trimmedQuery,
  };
}

export function commitCategoryOption(
  existingOptions: string[],
  existingColors: Record<string, CategoryColorKey> | undefined,
  rawName: string
): {
  option: string;
  options: string[];
  optionColors: Record<string, CategoryColorKey>;
  created: boolean;
} {
  const cleaned = rawName.trim().replace(/\s+/g, ' ');
  const colors: Record<string, CategoryColorKey> = { ...(existingColors ?? {}) };
  if (!cleaned) {
    return {
      option: '',
      options: [...existingOptions],
      optionColors: colors,
      created: false,
    };
  }
  const match = existingOptions.find(
    (opt) => opt.trim().toLowerCase() === cleaned.toLowerCase()
  );
  if (match) {
    if (!colors[match]) {
      colors[match] = resolveCategoryColorKey(match, colors);
    }
    return {
      option: match,
      options: [...existingOptions],
      optionColors: colors,
      created: false,
    };
  }
  const nextColor =
    CANONICAL_CATEGORY_HINTS[cleaned.toLowerCase()] ??
    CATEGORY_COLOR_ORDER[existingOptions.length % CATEGORY_COLOR_ORDER.length];
  colors[cleaned] = nextColor;
  return {
    option: cleaned,
    options: [...existingOptions, cleaned],
    optionColors: colors,
    created: true,
  };
}

export interface SidebarCalendarEvent {
  id: string;
  title: string;
  startIso: string;
  endIso?: string;
  allDay?: boolean;
  calendarName?: string;
  colorHex: string;
  htmlLink?: string;
  location?: string;
  description?: string;
}

export interface FormattedSidebarEvent extends SidebarCalendarEvent {
  compactTimeLabel: string;
  dayKey: string;
}

/**
 * Formats upcoming events into Notion's compact sidebar style:
 * First event on a day shows "Wed 8:00 AM", subsequent events on the same day show "10:00 AM".
 */
export function formatCompactSidebarEvents(
  events: SidebarCalendarEvent[],
  timeZone?: string
): FormattedSidebarEvent[] {
  const sorted = [...events].sort(
    (a, b) => Date.parse(a.startIso) - Date.parse(b.startIso)
  );
  const weekdayFmt = new Intl.DateTimeFormat('en-US', {
    weekday: 'short',
    ...(timeZone ? { timeZone } : {}),
  });
  const dayKeyFmt = new Intl.DateTimeFormat('en-CA', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    ...(timeZone ? { timeZone } : {}),
  });
  const timeFmt = new Intl.DateTimeFormat('en-US', {
    hour: 'numeric',
    minute: '2-digit',
    hour12: true,
    ...(timeZone ? { timeZone } : {}),
  });

  let prevDayKey = '';
  return sorted.map((ev) => {
    const dt = new Date(ev.startIso);
    if (Number.isNaN(dt.getTime())) {
      return { ...ev, compactTimeLabel: '', dayKey: '' };
    }
    const dayKey = dayKeyFmt.format(dt);
    const weekday = weekdayFmt.format(dt);
    const showWeekday = dayKey !== prevDayKey;
    prevDayKey = dayKey;

    if (ev.allDay) {
      return {
        ...ev,
        dayKey,
        compactTimeLabel: showWeekday ? `${weekday} All day` : 'All day',
      };
    }

    const timePart = timeFmt.format(dt);
    return {
      ...ev,
      dayKey,
      compactTimeLabel: showWeekday ? `${weekday} ${timePart}` : timePart,
    };
  });
}

export type LibraryTabId =
  | 'recents'
  | 'favorites'
  | 'shared'
  | 'private'
  | 'meetings'
  | 'skills'
  | 'boards';

export interface LibraryRowItem {
  page: NotionPage;
  sourceLabel: string;
  sourceIcon: string;
  isPrivateRoot: boolean;
  childIds: string[];
  editedAgo: string;
  visitedAgo: string;
}

export function formatNotionRelativeTime(targetMs: number, nowMs = Date.now()): string {
  if (!Number.isFinite(targetMs) || targetMs <= 0) return '—';
  const diffSec = Math.max(0, Math.floor((nowMs - targetMs) / 1000));
  if (diffSec < 60) return 'Just now';
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h ago`;
  const diffDays = Math.floor(diffHr / 24);
  if (diffDays < 7) return `${diffDays}d ago`;
  const diffWeeks = Math.floor(diffDays / 7);
  if (diffWeeks <= 3) return `${diffWeeks}w ago`;
  return new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric' }).format(
    new Date(targetMs)
  );
}

export function buildLibraryRows(
  pages: Record<string, NotionPage>,
  tab: LibraryTabId,
  searchQuery: string,
  nowMs = Date.now()
): LibraryRowItem[] {
  const allVisible = Object.values(pages).filter((p) => !p.isTrashed);
  const childrenByParent: Record<string, string[]> = {};
  for (const p of allVisible) {
    if (p.parentId && pages[p.parentId] && !pages[p.parentId].isTrashed) {
      if (!childrenByParent[p.parentId]) childrenByParent[p.parentId] = [];
      childrenByParent[p.parentId].push(p.id);
    }
  }

  const q = searchQuery.trim().toLowerCase();

  const filtered = allVisible.filter((p) => {
    if (tab === 'favorites' && !p.isFavorite) return false;
    if (tab === 'shared' && !p.mcpExposed) return false;
    if (tab === 'private' && p.mcpExposed) return false;
    if (tab === 'meetings' && p.objectType !== 'meeting' && p.objectType !== 'daily_note') {
      return false;
    }
    if (tab === 'skills' && p.objectType !== 'skill') {
      return false;
    }
    if (
      tab === 'boards' &&
      p.pageType !== 'database' &&
      !p.database &&
      p.objectType !== 'project'
    ) {
      return false;
    }
    if (!q) return true;
    const parentTitle = p.parentId ? pages[p.parentId]?.title ?? '' : '';
    return (
      p.title.toLowerCase().includes(q) ||
      parentTitle.toLowerCase().includes(q) ||
      (p.tags ?? []).some((t) => t.toLowerCase().includes(q))
    );
  });

  filtered.sort((a, b) => {
    const aScore = a.lastVisitedAt ?? a.updatedAt;
    const bScore = b.lastVisitedAt ?? b.updatedAt;
    if (bScore !== aScore) return bScore - aScore;
    return b.updatedAt - a.updatedAt;
  });

  return filtered.map((page) => {
    const parent = page.parentId ? pages[page.parentId] : undefined;
    const hasLiveParent = Boolean(parent && !parent.isTrashed);
    const sourceLabel = hasLiveParent
      ? parent!.title || 'Untitled'
      : page.mcpExposed
        ? 'Shared'
        : 'Private';
    const sourceIcon = hasLiveParent ? parent!.icon || '📄' : page.mcpExposed ? '👥' : '🔒';
    const visitedTs = page.lastVisitedAt ?? page.updatedAt;
    return {
      page,
      sourceLabel,
      sourceIcon,
      isPrivateRoot: !hasLiveParent && !page.mcpExposed,
      childIds: childrenByParent[page.id] ?? [],
      editedAgo: formatNotionRelativeTime(page.updatedAt, nowMs),
      visitedAgo: formatNotionRelativeTime(visitedTs, nowMs),
    };
  });
}

export interface SkillLibraryRowItem {
  page: NotionPage;
  description: string;
  databaseLabel: string;
  databaseIcon: string;
  createdBy: string;
  uses: number;
  enabled: boolean;
}

export function buildSkillLibraryRows(
  pages: Record<string, NotionPage>,
  filterMode: 'enabled' | 'discover',
  searchQuery: string
): SkillLibraryRowItem[] {
  const q = searchQuery.trim().toLowerCase();
  const skills = Object.values(pages).filter(
    (p) => !p.isTrashed && p.objectType === 'skill'
  );

  const filtered = skills.filter((p) => {
    const isEnabled = Boolean(p.skillEnabled ?? true);
    if (filterMode === 'enabled' && !isEnabled) return false;
    if (!q) return true;
    const desc = String(p.skillDescription ?? p.objectProperties?.description ?? '').toLowerCase();
    return p.title.toLowerCase().includes(q) || desc.includes(q);
  });

  filtered.sort((a, b) => (b.skillUses ?? 0) - (a.skillUses ?? 0) || b.updatedAt - a.updatedAt);

  return filtered.map((page) => {
    const dbPage = page.skillDatabaseId
      ? pages[page.skillDatabaseId]
      : page.parentId
        ? pages[page.parentId]
        : undefined;
    const desc = String(
      page.skillDescription ??
        page.objectProperties?.description ??
        ''
    ).trim();
    return {
      page,
      description: desc,
      databaseLabel: dbPage && !dbPage.isTrashed ? dbPage.title : 'Workspace',
      databaseIcon: dbPage && !dbPage.isTrashed ? dbPage.icon || '🗂️' : '⚡',
      createdBy: 'Workspace Owner',
      uses: page.skillUses ?? 0,
      enabled: Boolean(page.skillEnabled ?? true),
    };
  });
}

export function computeColumnCalculation(
  rows: DatabaseRow[],
  prop: DatabaseProperty,
  overrideCalc?: ColumnCalculationType
): { label: string; value: string } | null {
  const calc = overrideCalc ?? prop.calculation ?? 'none';
  if (!calc || calc === 'none') return null;

  const liveRows = rows.filter((r) => !r.deleted);
  if (calc === 'count_all') {
    return { label: 'Count', value: String(liveRows.length) };
  }

  const nonEmpty = liveRows.filter((r) => {
    const v = r.properties[prop.id];
    if (v === undefined || v === null || v === '') return false;
    if (typeof v === 'boolean') return v === true;
    if (Array.isArray(v)) return v.length > 0;
    return true;
  });

  if (calc === 'count_values') {
    return { label: 'Values', value: String(nonEmpty.length) };
  }
  if (calc === 'count_empty') {
    return { label: 'Empty', value: String(liveRows.length - nonEmpty.length) };
  }

  const nums = liveRows
    .map((r) => Number(r.properties[prop.id]))
    .filter((n) => Number.isFinite(n));

  if (calc === 'sum') {
    const sum = nums.reduce((acc, n) => acc + n, 0);
    return { label: 'Sum', value: Number.isInteger(sum) ? String(sum) : sum.toFixed(1) };
  }
  if (calc === 'avg') {
    if (nums.length === 0) return { label: 'Avg', value: '0' };
    const avg = nums.reduce((acc, n) => acc + n, 0) / nums.length;
    return { label: 'Avg', value: Number.isInteger(avg) ? String(avg) : avg.toFixed(1) };
  }
  return null;
}

