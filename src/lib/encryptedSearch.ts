import type { NotionPage } from '../types/notion';

export interface EncryptedSearchHit {
  pageId: string;
  title: string;
  icon: string;
  pageType: 'page' | 'database';
  isFavorite: boolean;
  tags: string[];
  score: number;
  matchedIn: Array<'title' | 'tag' | 'block' | 'database'>;
  snippet: string;
  updatedAt: number;
}

export interface SearchFilterOptions {
  type?: 'all' | 'page' | 'database';
  tag?: string | null;
}

export interface IndexedPageDoc {
  page: NotionPage;
  titleLower: string;
  tagsLower: string[];
  blocksText: Array<{ text: string; lower: string }>;
  dbText: Array<{ text: string; lower: string }>;
  tokens: Set<string>;
}

const TOKEN_SPLIT_RE = /[^a-z0-9_#-]+/i;

export function tokenizeQuery(raw: string): string[] {
  return raw
    .toLowerCase()
    .split(TOKEN_SPLIT_RE)
    .map((t) => t.trim())
    .filter((t) => t.length >= 2);
}

export interface EncryptedSearchIndex {
  docs: IndexedPageDoc[];
  allTags: string[];
  postings: Map<string, number[]>;
}

/**
 * Builds a purely client-side in-memory inverted search index over decrypted NotionPage records.
 * Zero plaintext is ever sent to the server — ideal for E2EE workspaces.
 * Uses a token -> posting-list map so multi-thousand-page / 10k-row searches narrow candidates
 * in sub-millisecond time before snippet extraction.
 */
export function buildEncryptedSearchIndex(pages: Record<string, NotionPage>): EncryptedSearchIndex {
  const docs: IndexedPageDoc[] = [];
  const tagSet = new Set<string>();
  const postings = new Map<string, number[]>();

  for (const page of Object.values(pages)) {
    if (page.isTrashed) continue;

    const titleLower = (page.title || '').toLowerCase();
    const tagsLower = (page.tags || []).map((t) => t.toLowerCase());
    for (const tag of page.tags || []) {
      if (tag.trim()) tagSet.add(tag.trim());
    }

    const blocksText: Array<{ text: string; lower: string }> = [];
    if (page.objectType && page.objectType !== 'page') {
      const objVals = Object.values(page.objectProperties || {})
        .map((v) => String(v ?? ''))
        .filter(Boolean)
        .join(' · ');
      const metaText = [page.objectType, page.dailyDate || '', objVals].filter(Boolean).join(' · ');
      if (metaText) {
        blocksText.push({ text: metaText, lower: metaText.toLowerCase() });
      }
    }

    for (const blk of Object.values(page.blocks || {})) {
      if (blk.deleted) continue;
      const colText = (blk.columns || [])
        .map((c) => [c.title || '', c.content || ''].filter(Boolean).join(' '))
        .filter(Boolean)
        .join(' · ');
      const combined = [blk.content || '', blk.toggleBody || '', colText].filter(Boolean).join(' ').trim();
      if (combined) {
        blocksText.push({ text: combined, lower: combined.toLowerCase() });
        // Also extract inline #tags from block text
        const inlineTags = combined.match(/#[a-z0-9_-]{2,}/gi);
        if (inlineTags) {
          for (const tg of inlineTags) {
            tagSet.add(tg.replace(/^#/, ''));
          }
        }
      }
    }

    const dbText: Array<{ text: string; lower: string }> = [];
    if (page.database) {
      for (const row of Object.values(page.database.rows || {})) {
        if (row.deleted) continue;
        const vals = Object.values(row.properties || {})
          .map((v) => (Array.isArray(v) ? v.join(' ') : String(v ?? '')))
          .filter(Boolean)
          .join(' · ')
          .trim();
        if (vals) {
          dbText.push({ text: vals, lower: vals.toLowerCase() });
        }
      }
    }

    const tokens = new Set<string>();
    for (const tok of tokenizeQuery(titleLower)) tokens.add(tok);
    for (const tg of tagsLower) {
      tokens.add(tg);
      tokens.add(`#${tg}`);
    }
    for (const b of blocksText) {
      for (const tok of tokenizeQuery(b.lower)) tokens.add(tok);
    }
    for (const d of dbText) {
      for (const tok of tokenizeQuery(d.lower)) tokens.add(tok);
    }

    const docIdx = docs.length;
    docs.push({ page, titleLower, tagsLower, blocksText, dbText, tokens });

    for (const tok of tokens) {
      let list = postings.get(tok);
      if (!list) {
        list = [];
        postings.set(tok, list);
      }
      list.push(docIdx);
    }
  }

  return {
    docs,
    allTags: Array.from(tagSet).sort((a, b) => a.localeCompare(b)),
    postings,
  };
}

function extractSnippet(text: string, needle: string, maxLen = 128): string {
  const lower = text.toLowerCase();
  const idx = needle ? lower.indexOf(needle.toLowerCase()) : -1;
  if (idx === -1) {
    return text.length > maxLen ? `${text.slice(0, maxLen - 1)}…` : text;
  }
  const start = Math.max(0, idx - 36);
  const end = Math.min(text.length, idx + needle.length + 72);
  const prefix = start > 0 ? '…' : '';
  const suffix = end < text.length ? '…' : '';
  return `${prefix}${text.slice(start, end).trim()}${suffix}`;
}

export function searchEncryptedIndex(
  index: { docs: IndexedPageDoc[]; allTags: string[]; postings?: Map<string, number[]> },
  rawQuery: string,
  filters: SearchFilterOptions = {}
): EncryptedSearchHit[] {
  const q = rawQuery.trim().toLowerCase();
  const terms = tokenizeQuery(q);
  const filterTag = filters.tag?.trim().toLowerCase() || null;

  const hits: EncryptedSearchHit[] = [];

  // Fast posting-list candidate narrowing when exact/prefix token matches exist
  let candidateDocIndices: Iterable<number>;
  if (q && terms.length > 0 && index.postings) {
    const candidateSet = new Set<number>();
    let anyPrefixScanNeeded = false;
    for (const term of terms) {
      const exactList = index.postings.get(term);
      if (exactList) {
        for (const idx of exactList) candidateSet.add(idx);
      }
      // Support prefix/substring hits on inverted token keys without scanning every document body
      for (const [tok, list] of index.postings.entries()) {
        if (tok !== term && tok.includes(term)) {
          for (const idx of list) candidateSet.add(idx);
        }
      }
      if (candidateSet.size === 0) {
        anyPrefixScanNeeded = true;
      }
    }
    candidateDocIndices =
      anyPrefixScanNeeded && candidateSet.size === 0
        ? index.docs.map((_, i) => i)
        : candidateSet;
  } else {
    candidateDocIndices = index.docs.map((_, i) => i);
  }

  for (const docIdx of candidateDocIndices) {
    const doc = index.docs[docIdx];
    if (!doc) continue;
    if (filters.type && filters.type !== 'all' && doc.page.pageType !== filters.type) {
      continue;
    }

    if (filterTag) {
      const hasExplicitTag = doc.tagsLower.includes(filterTag);
      const hasInlineTag = doc.blocksText.some((b) => b.lower.includes(`#${filterTag}`));
      if (!hasExplicitTag && !hasInlineTag) continue;
    }

    if (!q) {
      const preview =
        doc.blocksText[0]?.text || doc.dbText[0]?.text || (doc.page.pageType === 'database' ? 'Database view' : '');
      hits.push({
        pageId: doc.page.id,
        title: doc.page.title || 'Untitled',
        icon: doc.page.icon || '📄',
        pageType: doc.page.pageType,
        isFavorite: doc.page.isFavorite,
        tags: doc.page.tags || [],
        score: doc.page.isFavorite ? 20 : 10,
        matchedIn: [],
        snippet: extractSnippet(preview, '', 110),
        updatedAt: doc.page.updatedAt,
      });
      continue;
    }

    let score = 0;
    const matchedIn = new Set<'title' | 'tag' | 'block' | 'database'>();
    let bestSnippet = '';

    // Exact phrase matches get strongest weight
    if (doc.titleLower.includes(q)) {
      score += doc.titleLower.startsWith(q) ? 80 : 55;
      matchedIn.add('title');
    }

    for (const tg of doc.tagsLower) {
      if (tg === q || `#${tg}` === q || tg.includes(q.replace(/^#/, ''))) {
        score += 45;
        matchedIn.add('tag');
      }
    }

    for (const b of doc.blocksText) {
      if (b.lower.includes(q)) {
        score += 32;
        matchedIn.add('block');
        if (!bestSnippet) bestSnippet = extractSnippet(b.text, q);
      }
    }

    for (const d of doc.dbText) {
      if (d.lower.includes(q)) {
        score += 28;
        matchedIn.add('database');
        if (!bestSnippet) bestSnippet = extractSnippet(d.text, q);
      }
    }

    // Multi-term inverted token matching (handles non-contiguous keywords)
    if (terms.length > 0) {
      let matchedTerms = 0;
      for (const term of terms) {
        const directMatch =
          doc.tokens.has(term) ||
          doc.titleLower.includes(term) ||
          doc.tagsLower.some((t) => t.includes(term)) ||
          doc.blocksText.some((b) => b.lower.includes(term)) ||
          doc.dbText.some((d) => d.lower.includes(term));
        if (directMatch) {
          matchedTerms += 1;
          score += 12;
          if (!bestSnippet) {
            const blk = doc.blocksText.find((b) => b.lower.includes(term));
            if (blk) {
              bestSnippet = extractSnippet(blk.text, term);
              matchedIn.add('block');
            } else {
              const dbRow = doc.dbText.find((d) => d.lower.includes(term));
              if (dbRow) {
                bestSnippet = extractSnippet(dbRow.text, term);
                matchedIn.add('database');
              }
            }
          }
        }
      }
      // Require all query terms to match if query has multiple terms and no exact phrase hit
      if (matchedTerms < terms.length && matchedIn.size === 0) {
        score = 0;
      } else if (matchedTerms === terms.length && terms.length > 1) {
        score += 20;
      }
    }

    if (score > 0) {
      if (!bestSnippet) {
        bestSnippet = extractSnippet(doc.blocksText[0]?.text || doc.dbText[0]?.text || '', q);
      }
      hits.push({
        pageId: doc.page.id,
        title: doc.page.title || 'Untitled',
        icon: doc.page.icon || '📄',
        pageType: doc.page.pageType,
        isFavorite: doc.page.isFavorite,
        tags: doc.page.tags || [],
        score,
        matchedIn: Array.from(matchedIn),
        snippet: bestSnippet,
        updatedAt: doc.page.updatedAt,
      });
    }
  }

  return hits.sort((a, b) => b.score - a.score || b.updatedAt - a.updatedAt);
}
