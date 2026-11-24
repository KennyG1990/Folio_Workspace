import type { NotionPage } from '../types/notion';

export interface EncryptedSearchHit {
  pageId: string;
  title: string;
  icon: string;
  pageType: 'page' | 'database';
  isFavorite: boolean;
  tags: string[];
  score: number;
  matchedIn: Array<'title' | 'tag' | 'block' | 'database' | 'phrase'>;
  snippet: string;
  updatedAt: number;
}

export interface SearchFilterOptions {
  type?: 'all' | 'page' | 'database';
  tag?: string | null;
  allowedPageIds?: string[] | null;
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

export interface ParsedSearchQuery {
  rawLower: string;
  exactPhrases: string[];
  terms: string[];
}

/**
 * Parses exact quoted phrases ("...") separately from free-form terms so
 * exact-phrase queries require contiguous substring presence and receive deterministic ranking boosts.
 */
export function parseSearchQuery(rawQuery: string): ParsedSearchQuery {
  const exactPhrases: string[] = [];
  const stripped = rawQuery.replace(/"([^"]+)"/g, (_match, inner: string) => {
    const cleaned = inner.trim().toLowerCase();
    if (cleaned.length > 0) {
      exactPhrases.push(cleaned);
    }
    return ' ';
  });
  return {
    rawLower: rawQuery.trim().toLowerCase(),
    exactPhrases,
    terms: tokenizeQuery(stripped),
  };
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
      const linkedDbNote = blk.linkedDbConfig?.titleOverride || '';
      const combined = [blk.content || '', blk.toggleBody || '', colText, linkedDbNote]
        .filter(Boolean)
        .join(' ')
        .trim();
      if (combined) {
        blocksText.push({ text: combined, lower: combined.toLowerCase() });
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
  const parsed = parseSearchQuery(rawQuery);
  const { rawLower: q, exactPhrases, terms } = parsed;
  const filterTag = filters.tag?.trim().toLowerCase() || null;
  const allowedSet =
    filters.allowedPageIds && !filters.allowedPageIds.includes('*')
      ? new Set(filters.allowedPageIds)
      : null;

  const hits: EncryptedSearchHit[] = [];

  // Candidate narrowing via inverted posting lists
  const allNarrowingTokens = [
    ...terms,
    ...exactPhrases.flatMap((ph) => tokenizeQuery(ph)),
  ];

  let candidateDocIndices: Iterable<number>;
  if (q && allNarrowingTokens.length > 0 && index.postings) {
    const candidateSet = new Set<number>();
    let anyPrefixScanNeeded = false;
    for (const term of allNarrowingTokens) {
      const exactList = index.postings.get(term);
      if (exactList) {
        for (const idx of exactList) candidateSet.add(idx);
      }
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
    if (allowedSet && !allowedSet.has(doc.page.id)) continue;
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
    const matchedIn = new Set<'title' | 'tag' | 'block' | 'database' | 'phrase'>();
    let bestSnippet = '';

    // 1. Strict Quoted Exact-Phrase Matching ("...")
    if (exactPhrases.length > 0) {
      let allPhrasesMatched = true;
      for (const phrase of exactPhrases) {
        let phraseFound = false;
        if (doc.titleLower.includes(phrase)) {
          score += 120;
          matchedIn.add('title');
          matchedIn.add('phrase');
          phraseFound = true;
        }
        const blkHit = doc.blocksText.find((b) => b.lower.includes(phrase));
        if (blkHit) {
          score += 95;
          matchedIn.add('block');
          matchedIn.add('phrase');
          if (!bestSnippet) bestSnippet = extractSnippet(blkHit.text, phrase);
          phraseFound = true;
        }
        const dbHit = doc.dbText.find((d) => d.lower.includes(phrase));
        if (dbHit) {
          score += 85;
          matchedIn.add('database');
          matchedIn.add('phrase');
          if (!bestSnippet) bestSnippet = extractSnippet(dbHit.text, phrase);
          phraseFound = true;
        }
        if (doc.tagsLower.some((t) => t === phrase || `#${t}` === phrase)) {
          score += 75;
          matchedIn.add('tag');
          matchedIn.add('phrase');
          phraseFound = true;
        }
        if (!phraseFound) {
          allPhrasesMatched = false;
          break;
        }
      }
      if (!allPhrasesMatched) {
        continue;
      }
    }

    // 2. Unquoted contiguous query match boost
    const unquotedQuery = q.replace(/"/g, '').trim();
    if (unquotedQuery && exactPhrases.length === 0) {
      if (doc.titleLower.includes(unquotedQuery)) {
        score += doc.titleLower.startsWith(unquotedQuery) ? 85 : 60;
        matchedIn.add('title');
      }
      for (const tg of doc.tagsLower) {
        if (tg === unquotedQuery || `#${tg}` === unquotedQuery || tg.includes(unquotedQuery.replace(/^#/, ''))) {
          score += 45;
          matchedIn.add('tag');
        }
      }
      for (const b of doc.blocksText) {
        if (b.lower.includes(unquotedQuery)) {
          score += 36;
          matchedIn.add('block');
          if (!bestSnippet) bestSnippet = extractSnippet(b.text, unquotedQuery);
        }
      }
      for (const d of doc.dbText) {
        if (d.lower.includes(unquotedQuery)) {
          score += 30;
          matchedIn.add('database');
          if (!bestSnippet) bestSnippet = extractSnippet(d.text, unquotedQuery);
        }
      }
    }

    // 3. Multi-term inverted token matching
    if (terms.length > 0) {
      let matchedTerms = 0;
      for (const term of terms) {
        const inTitle = doc.titleLower.includes(term);
        const inTag = doc.tagsLower.some((t) => t.includes(term));
        const inBlock = doc.blocksText.find((b) => b.lower.includes(term));
        const inDb = doc.dbText.find((d) => d.lower.includes(term));
        const directMatch = doc.tokens.has(term) || inTitle || inTag || Boolean(inBlock) || Boolean(inDb);

        if (directMatch) {
          matchedTerms += 1;
          score += inTitle ? 26 : inTag ? 18 : 12;
          if (inTitle) matchedIn.add('title');
          if (inTag) matchedIn.add('tag');
          if (!bestSnippet) {
            if (inBlock) {
              bestSnippet = extractSnippet(inBlock.text, term);
              matchedIn.add('block');
            } else if (inDb) {
              bestSnippet = extractSnippet(inDb.text, term);
              matchedIn.add('database');
            }
          }
        }
      }
      if (matchedTerms < terms.length && exactPhrases.length === 0 && matchedIn.size === 0) {
        score = 0;
      } else if (matchedTerms < terms.length && terms.length > 1) {
        // Penalize missing free-form terms when multiple terms are requested
        score = 0;
      } else if (matchedTerms === terms.length && terms.length > 1) {
        score += 24;
      }
    }

    if (score > 0) {
      if (!bestSnippet) {
        const needle = exactPhrases[0] || terms[0] || unquotedQuery;
        bestSnippet = extractSnippet(doc.blocksText[0]?.text || doc.dbText[0]?.text || '', needle);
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

export interface SearchBenchmarkCaseResult {
  id: string;
  query: string;
  expectedPageId: string;
  expectedTitle: string;
  rank: number | null; // 1-based rank, or null if absent
  topThreeIds: string[];
  passedTop3: boolean;
}

export interface SearchBenchmarkReport {
  totalQueries: number;
  passedTop3Count: number;
  passedThreshold: boolean; // >= 9 of 10
  durationMs: number;
  cases: SearchBenchmarkCaseResult[];
}

/**
 * Deterministic 10-query active-project search ranking benchmark (Order 9 · P2).
 * Evaluates exact quoted phrases, architectural decisions, database tracker items,
 * and handoff logs against a realistic active-project corpus (KotOR + Folio Engineering).
 */
export function runProjectSearchBenchmark(
  existingPages?: Record<string, NotionPage>
): SearchBenchmarkReport {
  const now = 1_763_940_000_000;
  const benchmarkCorpus: Record<string, NotionPage> = {
    ...(existingPages ?? {}),
    bench_kotor_home: {
      id: 'bench_kotor_home',
      title: 'KotOR Project Home',
      icon: '⚔️',
      parentId: null,
      pageType: 'page',
      isFavorite: true,
      isTrashed: false,
      mcpExposed: true,
      tags: ['kotor', 'active-project', 'roadmap'],
      style: { font: 'sans', smallText: false, fullWidth: false },
      blocks: {
        b1: {
          id: 'b1',
          type: 'paragraph',
          content: 'Central workspace hub for Star Wars: Knights of the Old Republic remaster milestone tracking and Odyssey Engine parity.',
          order: 'a0',
          hlc: '1:0:bench',
        },
      },
      order: 'a0',
      createdAt: now,
      updatedAt: now,
      hlc: '1:0:bench',
    },
    bench_kotor_combat: {
      id: 'bench_kotor_combat',
      title: 'KotOR d20 Combat & Force Power Spec',
      icon: '🎲',
      parentId: 'bench_kotor_home',
      pageType: 'page',
      isFavorite: false,
      isTrashed: false,
      mcpExposed: true,
      tags: ['kotor', 'spec', 'combat'],
      style: { font: 'sans', smallText: false, fullWidth: false },
      blocks: {
        b1: {
          id: 'b1',
          type: 'callout',
          content: 'Decision: Lock round-queue tick interval at 3000ms and record "force power telemetry" per feat roll.',
          order: 'a0',
          hlc: '1:0:bench',
        },
        b2: {
          id: 'b2',
          type: 'paragraph',
          content: 'Flurry, Power Attack, and Critical Strike resolve deterministically before defense Saving Throws.',
          order: 'a1',
          hlc: '1:0:bench',
        },
      },
      order: 'a1',
      createdAt: now,
      updatedAt: now,
      hlc: '1:0:bench',
    },
    bench_kotor_handoff: {
      id: 'bench_kotor_handoff',
      title: 'KotOR Taris Undercity Shader Handoff',
      icon: '🤝',
      parentId: 'bench_kotor_home',
      pageType: 'page',
      isFavorite: false,
      isTrashed: false,
      mcpExposed: true,
      tags: ['kotor', 'handoff', 'shaders'],
      style: { font: 'sans', smallText: false, fullWidth: false },
      blocks: {
        b1: {
          id: 'b1',
          type: 'paragraph',
          content: 'Completed volumetric fog pass for Taris Undercity elevator transition; verified "walkmesh lightmap seam" fix on Dantooine.',
          order: 'a0',
          hlc: '1:0:bench',
        },
      },
      order: 'a2',
      createdAt: now,
      updatedAt: now,
      hlc: '1:0:bench',
    },
    bench_kotor_db: {
      id: 'bench_kotor_db',
      title: 'KotOR Milestone Backlog',
      icon: '🗂️',
      parentId: 'bench_kotor_home',
      pageType: 'database',
      isFavorite: false,
      isTrashed: false,
      mcpExposed: false,
      tags: ['kotor', 'backlog'],
      style: { font: 'sans', smallText: false, fullWidth: true },
      blocks: {},
      database: {
        id: 'db_bench_kotor',
        title: 'KotOR Milestone Backlog',
        icon: '🗂️',
        defaultView: 'table',
        groupByPropertyId: 'p_status',
        hlc: '1:0:bench',
        properties: [
          { id: 'p_title', name: 'Task', type: 'title' },
          { id: 'p_status', name: 'Status', type: 'status', options: ['Backlog', 'In Review', 'Shipped'] },
          { id: 'p_owner', name: 'Assignee', type: 'person' },
        ],
        rows: {
          r1: {
            id: 'r1',
            order: 'a0',
            hlc: '1:0:bench',
            properties: {
              p_title: 'Fix Ebon Hawk galaxy map holo-shader clipping',
              p_status: 'In Review',
              p_owner: '@bastila-qa',
            },
          },
          r2: {
            id: 'r2',
            order: 'a1',
            hlc: '1:0:bench',
            properties: {
              p_title: 'Audit Pazaak side-deck RNG seed serialization',
              p_status: 'Backlog',
              p_owner: '@mission-dev',
            },
          },
        },
      },
      order: 'a3',
      createdAt: now,
      updatedAt: now,
      hlc: '1:0:bench',
    },
    bench_consent_adr: {
      id: 'bench_consent_adr',
      title: 'ADR-014 Dedicated Consent Clock',
      icon: '🔐',
      parentId: null,
      pageType: 'page',
      isFavorite: false,
      isTrashed: false,
      mcpExposed: false,
      tags: ['security', 'adr', 'e2ee'],
      style: { font: 'sans', smallText: false, fullWidth: false },
      blocks: {
        b1: {
          id: 'b1',
          type: 'paragraph',
          content: 'Why we separated "dedicated consent clock" (mcpConsentHlc) from page edit HLC so offline edits never restore revoked agent access.',
          order: 'a0',
          hlc: '1:0:bench',
        },
      },
      order: 'a4',
      createdAt: now,
      updatedAt: now,
      hlc: '1:0:bench',
    },
    bench_hetzner_ops: {
      id: 'bench_hetzner_ops',
      title: 'Hetzner Overlapping Release Runbook',
      icon: '🚀',
      parentId: null,
      pageType: 'page',
      isFavorite: false,
      isTrashed: false,
      mcpExposed: false,
      tags: ['ops', 'hetzner', 'deckwright'],
      style: { font: 'sans', smallText: false, fullWidth: false },
      blocks: {
        b1: {
          id: 'b1',
          type: 'paragraph',
          content: 'Zero-downtime blue/green cutover alongside Deckwright requires "additive sqlite schema" migrations and 640MB heap ceiling.',
          order: 'a0',
          hlc: '1:0:bench',
        },
      },
      order: 'a5',
      createdAt: now,
      updatedAt: now,
      hlc: '1:0:bench',
    },
    bench_restore_drill: {
      id: 'bench_restore_drill',
      title: 'Clean-Server Disaster Recovery Drill',
      icon: '🛡️',
      parentId: null,
      pageType: 'page',
      isFavorite: false,
      isTrashed: false,
      mcpExposed: false,
      tags: ['recovery', 'backup'],
      style: { font: 'sans', smallText: false, fullWidth: false },
      blocks: {
        b1: {
          id: 'b1',
          type: 'paragraph',
          content: 'Before overwriting SQLite records, verify SHA-256 attachment manifests and "vault key fingerprint" parity.',
          order: 'a0',
          hlc: '1:0:bench',
        },
      },
      order: 'a6',
      createdAt: now,
      updatedAt: now,
      hlc: '1:0:bench',
    },
    bench_audio_dialogue: {
      id: 'bench_audio_dialogue',
      title: 'KotOR Lip-Sync & VO Stream Pipeline',
      icon: '🎙️',
      parentId: 'bench_kotor_home',
      pageType: 'page',
      isFavorite: false,
      isTrashed: false,
      mcpExposed: false,
      tags: ['kotor', 'audio'],
      style: { font: 'sans', smallText: false, fullWidth: false },
      blocks: {
        b1: {
          id: 'b1',
          type: 'paragraph',
          content: 'Viseme keyframes stream from binary LIP archives synchronized to "ima adpcm voiceover" buffers.',
          order: 'a0',
          hlc: '1:0:bench',
        },
      },
      order: 'a7',
      createdAt: now,
      updatedAt: now,
      hlc: '1:0:bench',
    },
  };

  const start = performance.now();
  const index = buildEncryptedSearchIndex(benchmarkCorpus);

  const queries: Array<{ id: string; query: string; expectedPageId: string; expectedTitle: string }> = [
    {
      id: 'q1',
      query: '"force power telemetry"',
      expectedPageId: 'bench_kotor_combat',
      expectedTitle: 'KotOR d20 Combat & Force Power Spec',
    },
    {
      id: 'q2',
      query: '"walkmesh lightmap seam"',
      expectedPageId: 'bench_kotor_handoff',
      expectedTitle: 'KotOR Taris Undercity Shader Handoff',
    },
    {
      id: 'q3',
      query: 'Ebon Hawk holo-shader',
      expectedPageId: 'bench_kotor_db',
      expectedTitle: 'KotOR Milestone Backlog',
    },
    {
      id: 'q4',
      query: 'Pazaak RNG seed',
      expectedPageId: 'bench_kotor_db',
      expectedTitle: 'KotOR Milestone Backlog',
    },
    {
      id: 'q5',
      query: '"dedicated consent clock"',
      expectedPageId: 'bench_consent_adr',
      expectedTitle: 'ADR-014 Dedicated Consent Clock',
    },
    {
      id: 'q6',
      query: '"additive sqlite schema" Deckwright',
      expectedPageId: 'bench_hetzner_ops',
      expectedTitle: 'Hetzner Overlapping Release Runbook',
    },
    {
      id: 'q7',
      query: '"vault key fingerprint" SHA-256',
      expectedPageId: 'bench_restore_drill',
      expectedTitle: 'Clean-Server Disaster Recovery Drill',
    },
    {
      id: 'q8',
      query: '"ima adpcm voiceover"',
      expectedPageId: 'bench_audio_dialogue',
      expectedTitle: 'KotOR Lip-Sync & VO Stream Pipeline',
    },
    {
      id: 'q9',
      query: 'Odyssey Engine parity',
      expectedPageId: 'bench_kotor_home',
      expectedTitle: 'KotOR Project Home',
    },
    {
      id: 'q10',
      query: 'Flurry Saving Throws',
      expectedPageId: 'bench_kotor_combat',
      expectedTitle: 'KotOR d20 Combat & Force Power Spec',
    },
  ];

  const cases: SearchBenchmarkCaseResult[] = queries.map((item) => {
    const results = searchEncryptedIndex(index, item.query);
    const idx = results.findIndex((r) => r.pageId === item.expectedPageId);
    const rank = idx === -1 ? null : idx + 1;
    const passedTop3 = rank !== null && rank <= 3;
    return {
      id: item.id,
      query: item.query,
      expectedPageId: item.expectedPageId,
      expectedTitle: item.expectedTitle,
      rank,
      topThreeIds: results.slice(0, 3).map((r) => r.pageId),
      passedTop3,
    };
  });

  const passedTop3Count = cases.filter((c) => c.passedTop3).length;
  return {
    totalQueries: queries.length,
    passedTop3Count,
    passedThreshold: passedTop3Count >= 9,
    durationMs: Math.max(1, Math.round((performance.now() - start) * 100) / 100),
    cases,
  };
}
