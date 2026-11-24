import type { NotionPage } from '../types/notion';

export interface WorkspaceTagStat {
  tag: string;
  count: number;
}

/**
 * Normalizes a user-entered tag: strips leading `#`, collapses whitespace,
 * trims, and caps length at 32 characters.
 */
export function normalizePageTag(raw: string): string {
  const cleaned = raw
    .trim()
    .replace(/^#+/, '')
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 32);
  return cleaned;
}

/**
 * Adds a normalized tag with case-insensitive deduplication.
 */
export function addPageTag(existing: string[] | undefined, raw: string): string[] {
  const current = Array.isArray(existing) ? existing : [];
  const next = normalizePageTag(raw);
  if (!next) return current;
  const lower = next.toLowerCase();
  if (current.some((t) => t.toLowerCase() === lower)) {
    return current;
  }
  return [...current, next];
}

/**
 * Removes a tag case-insensitively.
 */
export function removePageTag(existing: string[] | undefined, target: string): string[] {
  const current = Array.isArray(existing) ? existing : [];
  const lower = normalizePageTag(target).toLowerCase();
  return current.filter((t) => t.toLowerCase() !== lower);
}

/**
 * Aggregates all explicit page metadata tags across non-trashed pages,
 * sorted by descending usage count, then alphabetically.
 */
export function collectWorkspaceTagStats(pages: Record<string, NotionPage>): WorkspaceTagStat[] {
  const counts = new Map<string, { display: string; count: number }>();

  for (const page of Object.values(pages)) {
    if (page.isTrashed) continue;
    const seenOnPage = new Set<string>();
    for (const raw of page.tags || []) {
      const tag = normalizePageTag(raw);
      if (!tag) continue;
      const key = tag.toLowerCase();
      if (seenOnPage.has(key)) continue;
      seenOnPage.add(key);
      const prev = counts.get(key);
      if (prev) {
        prev.count += 1;
      } else {
        counts.set(key, { display: tag, count: 1 });
      }
    }
  }

  return Array.from(counts.values())
    .map((entry) => ({ tag: entry.display, count: entry.count }))
    .sort((a, b) => (b.count !== a.count ? b.count - a.count : a.tag.localeCompare(b.tag)));
}

/**
 * Filters a page list by an active tag (case-insensitive).
 * Returns all pages when activeTag is null or empty.
 */
export function filterPagesByTag(pages: NotionPage[], activeTag: string | null): NotionPage[] {
  const needle = activeTag ? normalizePageTag(activeTag).toLowerCase() : '';
  if (!needle) return pages;
  return pages.filter((p) =>
    (p.tags || []).some((t) => normalizePageTag(t).toLowerCase() === needle)
  );
}

/**
 * Returns workspace tag autocomplete suggestions matching the user's draft input,
 * excluding tags already present on the page.
 */
export function suggestTagsForInput(
  draft: string,
  pageTags: string[] | undefined,
  workspaceTags: WorkspaceTagStat[],
  limit = 6
): string[] {
  const existingSet = new Set(
    (pageTags || []).map((t) => normalizePageTag(t).toLowerCase())
  );
  const q = normalizePageTag(draft).toLowerCase();
  return workspaceTags
    .filter((entry) => {
      const lower = entry.tag.toLowerCase();
      if (existingSet.has(lower)) return false;
      if (!q) return true;
      return lower.includes(q);
    })
    .slice(0, limit)
    .map((entry) => entry.tag);
}

export type TagCloudSortMode = 'count' | 'alpha';

export interface TagCloudItem extends WorkspaceTagStat {
  /** Proportional visual prominence tier: 1 (standard), 2 (elevated), 3 (top frequency) */
  weightTier: 1 | 2 | 3;
}

/**
 * Transforms workspace tag stats into weighted Tag Cloud items with
 * optional search filtering and sort ordering (frequency vs alphabetical).
 */
export function buildTagCloudItems(
  stats: readonly WorkspaceTagStat[],
  options: { sort?: TagCloudSortMode; query?: string } = {}
): TagCloudItem[] {
  const { sort = 'count', query = '' } = options;
  const q = normalizePageTag(query).toLowerCase();

  const filtered = q
    ? stats.filter((s) => s.tag.toLowerCase().includes(q))
    : [...stats];

  if (filtered.length === 0) return [];

  const counts = filtered.map((s) => s.count);
  const minCount = Math.min(...counts);
  const maxCount = Math.max(...counts);
  const span = maxCount - minCount;

  const weighted: TagCloudItem[] = filtered.map((stat) => {
    let weightTier: 1 | 2 | 3 = 1;
    if (span > 0) {
      const ratio = (stat.count - minCount) / span;
      if (ratio >= 0.66) weightTier = 3;
      else if (ratio >= 0.33) weightTier = 2;
    } else if (stat.count >= 3) {
      weightTier = 2;
    }
    return { ...stat, weightTier };
  });

  if (sort === 'alpha') {
    return weighted.sort((a, b) => a.tag.localeCompare(b.tag));
  }
  return weighted.sort((a, b) =>
    b.count !== a.count ? b.count - a.count : a.tag.localeCompare(b.tag)
  );
}

