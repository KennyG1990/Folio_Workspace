import type { NotionBlock } from '../types/notion';

export interface TocHeadingEntry {
  id: string;
  blockId?: string;
  text: string;
  level: number;
  indentDepth: number;
}

export interface MeasuredTocHeading extends TocHeadingEntry {
  offsetY: number;
}

/**
 * Produces a deterministic, HTML-safe heading anchor ID for a Folio block.
 */
export function toHeadingDomId(blockId: string): string {
  const cleaned = blockId.trim().replace(/[^a-zA-Z0-9_-]+/g, '-').replace(/^-+|-+$/g, '');
  return `heading-${cleaned || 'section'}`;
}

/**
 * Strips inline Markdown syntax (`**`, `*`, `~~`, `` ` ``, `[[Wiki]]`, `[label](url)`)
 * so Table of Contents entries display clean, readable prose.
 */
export function stripInlineMarkdownForToc(raw: string): string {
  if (!raw) return '';
  return raw
    .replace(/\[\[([^\]|]+)(?:\|([^\]]+))?\]\]/g, (_m, target: string, alias?: string) =>
      (alias || target).trim()
    )
    .replace(/\[([^\]]+)\]\(([^)]+)\)/g, '$1')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/__([^_]+)__/g, '$1')
    .replace(/~~([^~]+)~~/g, '$1')
    .replace(/(^|[\s(])\*([^*]+)\*(?=[\s).,!?:;]|$)/g, '$1$2')
    .replace(/\s+/g, ' ')
    .trim();
}

function normalizeHeadingIndentDepths<T extends { level: number }>(
  items: T[]
): Array<T & { indentDepth: number }> {
  if (items.length === 0) return [];
  let minLevel = items[0].level;
  for (const item of items) {
    if (item.level < minLevel) minLevel = item.level;
  }
  return items.map((item) => ({
    ...item,
    indentDepth: Math.max(0, Math.min(5, item.level - minLevel)),
  }));
}

/**
 * Extracts ordered H1–H3 headings (including toggleable headings) from Folio's CRDT block list.
 */
export function extractHeadingsFromBlocks(
  orderedBlocks: ReadonlyArray<Pick<NotionBlock, 'id' | 'type' | 'content'>>
): TocHeadingEntry[] {
  const rawEntries: Array<{ id: string; blockId: string; text: string; level: number }> = [];

  for (const block of orderedBlocks) {
    if (!block || typeof block.id !== 'string') continue;
    let level: number | null = null;
    if (block.type === 'heading1' || block.type === 'toggle_h1') level = 1;
    else if (block.type === 'heading2' || block.type === 'toggle_h2') level = 2;
    else if (block.type === 'heading3' || block.type === 'toggle_h3') level = 3;
    if (level === null) continue;

    const cleanText = stripInlineMarkdownForToc(block.content);
    if (!cleanText) continue;

    rawEntries.push({
      id: toHeadingDomId(block.id),
      blockId: block.id,
      text: cleanText,
      level,
    });
  }

  return normalizeHeadingIndentDepths(rawEntries);
}

/**
 * Extracts headings from raw Markdown (ignoring fenced code blocks) when
 * `BlockEditor` is in split Markdown editing mode.
 */
export function extractHeadingsFromMarkdown(
  rawMarkdown: string,
  idPrefix = 'md-heading'
): TocHeadingEntry[] {
  if (!rawMarkdown) return [];
  const lines = rawMarkdown.split(/\r?\n/);
  const rawEntries: Array<{ id: string; text: string; level: number }> = [];
  let inFence = false;

  for (let i = 0; i < lines.length; i += 1) {
    const trimmed = lines[i].trim();
    if (trimmed.startsWith('```')) {
      inFence = !inFence;
      continue;
    }
    if (inFence) continue;

    const match = trimmed.match(/^(#{1,6})\s+(.+)$/);
    if (!match) continue;
    const level = match[1].length;
    const text = stripInlineMarkdownForToc(match[2]);
    if (!text) continue;

    rawEntries.push({
      id: `${idPrefix}-${i}`,
      text,
      level,
    });
  }

  return normalizeHeadingIndentDepths(rawEntries);
}

/**
 * Binary-search scrollspy calculation over sorted `offsetY` heading positions.
 * Handles top-of-page, mid-section ranges, and bottom-of-scroll activation.
 */
export function computeActiveHeadingIdByScroll(
  headings: ReadonlyArray<MeasuredTocHeading>,
  scrollTop: number,
  offsetMargin = 96,
  viewportHeight?: number,
  scrollHeight?: number
): string | null {
  if (headings.length === 0) return null;
  if (headings.length === 1) return headings[0].id;

  // If the scroll container has reached the very bottom, activate the final heading
  if (
    typeof viewportHeight === 'number' &&
    typeof scrollHeight === 'number' &&
    viewportHeight > 0 &&
    scrollHeight > viewportHeight + 8 &&
    scrollTop + viewportHeight >= scrollHeight - 10
  ) {
    return headings[headings.length - 1].id;
  }

  const thresholdY = Math.max(0, scrollTop) + offsetMargin;

  // Binary search for last heading with `offsetY <= thresholdY`
  let lo = 0;
  let hi = headings.length - 1;
  let bestIdx = -1;

  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (headings[mid].offsetY <= thresholdY) {
      bestIdx = mid;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }

  return bestIdx >= 0 ? headings[bestIdx].id : headings[0].id;
}

/**
 * Updates URL fragment `#heading-...` while preserving current pathname & query params (`?page=...`).
 */
export function buildUrlWithTocHash(currentHref: string, headingId: string): string {
  const cleanId = headingId.replace(/^#/, '').trim();
  if (!cleanId) return currentHref;
  try {
    const parsed = new URL(currentHref, 'http://localhost:3000');
    parsed.hash = `#${encodeURIComponent(cleanId)}`;
    if (/^https?:\/\//i.test(currentHref)) {
      return parsed.toString();
    }
    return `${parsed.pathname}${parsed.search}${parsed.hash}`;
  } catch {
    const withoutHash = currentHref.split('#')[0] || '';
    return `${withoutHash}#${encodeURIComponent(cleanId)}`;
  }
}

export function parseTocHashTarget(rawHash: string | null | undefined): string | null {
  if (!rawHash || typeof rawHash !== 'string') return null;
  const trimmed = rawHash.replace(/^#/, '').trim();
  if (!trimmed) return null;
  try {
    return decodeURIComponent(trimmed);
  } catch {
    return trimmed;
  }
}
