import {
  formatOmniscientWorkspaceTelemetry,
  type JarvisEnvironmentTelemetry,
} from './jarvisOmniscience';

export type JarvisVoiceName = 'Charon' | 'Puck' | 'Fenrir' | 'Kore' | 'Zephyr';

export const JARVIS_VOICE_OPTIONS: readonly JarvisVoiceName[] = [
  'Charon',
  'Puck',
  'Fenrir',
  'Kore',
  'Zephyr',
] as const;

export const JARVIS_ALLOWED_VIEWS = [
  'home',
  'projects',
  'clients',
  'library',
  'meetings',
  'daily-notes',
  'jarvis-agent',
  'active-project-readiness',
  'typed-objects',
  'knowledge-graph',
  'llm-wiki',
  'notebooklm',
  'agent-board',
  'guardrails',
  'github-hub',
  'enterprise-hub',
  'external-databases',
  'guide',
  'discord-bots',
  'api-registry',
  'context-compactor',
] as const;

export type JarvisAllowedView = (typeof JARVIS_ALLOWED_VIEWS)[number];

export const ALL_APP_VIEW_IDS = [...JARVIS_ALLOWED_VIEWS, 'page'] as const;

const VALID_APP_VIEW_SET = new Set<string>(ALL_APP_VIEW_IDS);

export function isValidAppViewId(value: string | null | undefined): boolean {
  return typeof value === 'string' && VALID_APP_VIEW_SET.has(value);
}

export interface JarvisPersonaState {
  agentName: string;
  isNamedByUser: boolean;
  userName: string;
  voiceName: JarvisVoiceName;
  personaPrompt: string;
  googleEmail: string | null;
}

export interface JarvisMemoryRecord {
  id: string;
  category: 'identity' | 'preference' | 'project' | 'decision' | 'episodic' | 'fact';
  memoryKey: string;
  content: string;
  importance: number;
  pinned: boolean;
  updatedAt: string;
}

export interface JarvisCitation {
  sourceType: 'page' | 'memory' | 'compaction' | 'project';
  sourceId: string;
  title: string;
  score: number;
  snippet: string;
}

export interface JarvisClientAction {
  type:
    | 'set_agent_identity'
    | 'open_project'
    | 'open_page'
    | 'navigate_view'
    | 'set_ui_preferences'
    | 'open_workspace_modal'
    | 'create_project'
    | 'create_page'
    | 'update_page_properties'
    | 'append_block'
    | 'toggle_todo_item'
    | 'add_database_row'
    | 'update_database_row'
    | 'switch_database_view'
    | 'quick_capture'
    | 'dispatch_agent_handoff'
    | 'undo_redo_workspace'
    | 'schedule_today_block'
    | 'complete_today_block'
    | 'build_mind_map';
  agentName?: string;
  userName?: string;
  voiceName?: JarvisVoiceName;
  pageId?: string;
  title?: string;
  view?: JarvisAllowedView;
  theme?: 'day' | 'night' | 'toggle';
  aeroGlass?: 'on' | 'off' | 'toggle';
  sidebar?: 'open' | 'collapsed' | 'toggle';
  editorMode?: 'blocks' | 'markdown';
  fullWidth?: boolean;
  splitPeek?: 'open' | 'close';
  splitPageId?: string;
  modal?:
    | 'search'
    | 'help'
    | 'quick-capture'
    | 'quick-issue'
    | 'web-clipper'
    | 'templates'
    | 'import'
    | 'history'
    | 'comments'
    | 'updates';
  durationMinutes?: number;
  startHour?: number;
  pageType?: 'page' | 'database';
  parentId?: string | null;
  initialMarkdown?: string;
  icon?: string;
  favorite?: boolean;
  moveToTrash?: boolean;
  restoreFromTrash?: boolean;
  owner?: string;
  outcome?: string;
  nextAction?: string;
  blockType?:
    | 'paragraph'
    | 'todo'
    | 'h1'
    | 'h2'
    | 'h3'
    | 'bullet'
    | 'numbered'
    | 'quote'
    | 'callout'
    | 'code'
    | 'divider';
  content?: string;
  todoQuery?: string;
  checked?: boolean;
  rowQuery?: string;
  status?: string;
  layout?: 'table' | 'board' | 'list' | 'calendar' | 'timeline' | 'gallery' | 'form';
  canvasMode?: boolean;
  captureMode?: 'note' | 'todo' | 'link';
  destination?: string;
  handoffTitle?: string;
  handoffBody?: string;
  priority?: 'low' | 'medium' | 'high';
  direction?: 'undo' | 'redo';
  pageQuery?: string;
  outlineMarkdown?: string;
  mindMapDirection?: 'LR' | 'TB';
}

export interface JarvisTurnRecord {
  id: string;
  role: 'user' | 'assistant' | 'system';
  modality: 'text' | 'voice' | 'live';
  content: string;
  toolCalls: JarvisClientAction[];
  citations: JarvisCitation[];
  tokenEstimate: number;
  compactedInId: string | null;
  createdAt: string;
}

export interface JarvisCompactionRecord {
  id: string;
  summaryMarkdown: string;
  preservedFacts: string[];
  turnsCompactedCount: number;
  tokensBefore: number;
  tokensAfter: number;
  createdAt: string;
}

export interface JarvisWorkspaceEntityDigest {
  id: string;
  title: string;
  icon: string;
  pageType: 'page' | 'database';
  objectType?: string | null;
  status?: string;
  owner?: string;
  outcome?: string;
  nextAction?: string;
  blockerSummary?: string;
  openTaskCount?: number;
  totalTaskCount?: number;
  todoPreview?: string[];
  blockSnippet?: string;
}

export interface JarvisRagCandidateChunk {
  id: string;
  sourceType: 'page' | 'memory' | 'compaction';
  sourceId: string;
  title: string;
  chunkText: string;
  vector: number[];
}

export interface RankedRagChunk extends JarvisRagCandidateChunk {
  cosineScore: number;
  bm25Score: number;
  rrfScore: number;
}

export interface CompiledJarvisPrompt {
  systemInstruction: string;
  conversationHistory: Array<{ role: 'user' | 'model'; text: string }>;
  tokenBreakdown: {
    identityTokens: number;
    memoryTokens: number;
    workspaceTokens: number;
    ragTokens: number;
    compactionTokens: number;
    recentTurnsTokens: number;
    totalTokens: number;
    budgetTokens: number;
    utilizationPct: number;
  };
  includedCitations: JarvisCitation[];
  matchedEntity: JarvisWorkspaceEntityDigest | null;
}

/**
 * Deterministic token estimator (~3.8 chars/token with word boundary adjustment).
 */
export function estimateTokens(text: string): number {
  if (!text) return 0;
  const trimmed = text.trim();
  if (!trimmed) return 0;
  const charEstimate = Math.ceil(trimmed.length / 3.8);
  const wordCount = trimmed.split(/\s+/).length;
  return Math.max(1, Math.round((charEstimate + wordCount * 1.25) / 2));
}

/**
 * Splits workspace documents or notes into overlapping semantic chunks for embedding.
 */
export function chunkDocumentForEmbedding(
  title: string,
  markdown: string,
  maxChars = 880,
  overlapChars = 120
): string[] {
  const cleanTitle = (title || 'Untitled').trim();
  const cleanBody = (markdown || '').replace(/\r\n/g, '\n').trim();
  if (!cleanBody) {
    return [`# ${cleanTitle}`];
  }

  const paragraphs = cleanBody
    .split(/\n{2,}/)
    .map((p) => p.trim())
    .filter(Boolean);

  const chunks: string[] = [];
  let current = `# ${cleanTitle}\n`;

  for (const para of paragraphs) {
    if ((current + '\n' + para).length <= maxChars) {
      current = `${current}\n${para}`.trim();
      continue;
    }

    if (current.length > cleanTitle.length + 4) {
      chunks.push(current);
      const tail = current.slice(Math.max(0, current.length - overlapChars));
      current = `# ${cleanTitle}\n${tail}`;
    }

    if (para.length > maxChars) {
      let offset = 0;
      const step = Math.max(200, maxChars - overlapChars);
      while (offset < para.length) {
        const slice = para.slice(offset, offset + maxChars);
        chunks.push(`# ${cleanTitle}\n${slice}`);
        offset += step;
      }
      current = `# ${cleanTitle}`;
    } else {
      current = `${current}\n${para}`.trim();
    }
  }

  if (current.trim() && current.trim() !== `# ${cleanTitle}`) {
    chunks.push(current.trim());
  }

  return chunks.length > 0 ? chunks.slice(0, 24) : [`# ${cleanTitle}\n${cleanBody.slice(0, maxChars)}`];
}

/**
 * Safe L2-normalized cosine similarity between two numeric vectors.
 */
export function cosineSimilarity(a: readonly number[], b: readonly number[]): number {
  if (!a.length || !b.length || a.length !== b.length) return 0;
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let i = 0; i < a.length; i += 1) {
    const va = Number.isFinite(a[i]) ? a[i] : 0;
    const vb = Number.isFinite(b[i]) ? b[i] : 0;
    dot += va * vb;
    normA += va * va;
    normB += vb * vb;
  }
  if (normA <= 1e-12 || normB <= 1e-12) return 0;
  return dot / (Math.sqrt(normA) * Math.sqrt(normB));
}

function tokenizeLexical(text: string): string[] {
  return (text || '')
    .toLowerCase()
    .replace(/[^a-z0-9_]+/g, ' ')
    .split(/\s+/)
    .filter((tok) => tok.length >= 2);
}

/**
 * Deterministic signed feature-hashing embedding (used only when remote vectors are unavailable
 * or have mismatched dimensions). Real `gemini-embedding-2` float vectors take priority.
 */
export function computeDeterministicLocalEmbedding(text: string, dimensions = 64): number[] {
  const vec = new Array<number>(dimensions).fill(0);
  const tokens = tokenizeLexical(text);
  if (tokens.length === 0) return vec;

  const accumulate = (feature: string, weight: number) => {
    let hash = 2166136261;
    for (let i = 0; i < feature.length; i += 1) {
      hash ^= feature.charCodeAt(i);
      hash = Math.imul(hash, 16777619);
    }
    const idx = Math.abs(hash) % dimensions;
    const sign = (hash & 1) === 0 ? 1 : -1;
    vec[idx] += sign * weight;
  };

  for (const tok of tokens) {
    accumulate(`w:${tok}`, 1.4);
    for (let i = 0; i <= tok.length - 3; i += 1) {
      accumulate(`g:${tok.slice(i, i + 3)}`, 0.55);
    }
  }

  let norm = 0;
  for (const v of vec) norm += v * v;
  if (norm > 1e-12) {
    const inv = 1 / Math.sqrt(norm);
    for (let i = 0; i < vec.length; i += 1) {
      vec[i] = Number((vec[i] * inv).toFixed(6));
    }
  }
  return vec;
}

/**
 * Lightweight BM25-style lexical relevance score for a single chunk against a corpus.
 */
export function computeBm25Scores(query: string, docs: readonly string[]): number[] {
  const qTokens = Array.from(new Set(tokenizeLexical(query)));
  if (qTokens.length === 0 || docs.length === 0) {
    return docs.map(() => 0);
  }

  const docTokenLists = docs.map((d) => tokenizeLexical(d));
  const avgDl =
    docTokenLists.reduce((acc, list) => acc + list.length, 0) / Math.max(1, docTokenLists.length);

  const df = new Map<string, number>();
  for (const q of qTokens) {
    let count = 0;
    for (const tokens of docTokenLists) {
      if (tokens.includes(q)) count += 1;
    }
    df.set(q, count);
  }

  const k1 = 1.5;
  const b = 0.75;
  const N = docs.length;

  return docTokenLists.map((tokens) => {
    if (tokens.length === 0) return 0;
    const tfMap = new Map<string, number>();
    for (const t of tokens) {
      tfMap.set(t, (tfMap.get(t) ?? 0) + 1);
    }
    let score = 0;
    for (const q of qTokens) {
      const tf = tfMap.get(q) ?? 0;
      if (tf === 0) continue;
      const docFreq = df.get(q) ?? 0;
      const idf = Math.log(1 + (N - docFreq + 0.5) / (docFreq + 0.5));
      const denom = tf + k1 * (1 - b + b * (tokens.length / Math.max(1, avgDl)));
      score += idf * ((tf * (k1 + 1)) / denom);
    }
    return score;
  });
}

/**
 * 3-Tier Hybrid Semantic Retriever: fuses dense vector cosine similarity (e.g. `gemini-embedding-2`)
 * with BM25 lexical matching using Reciprocal Rank Fusion (RRF).
 */
export function rankHybridRagChunks(
  query: string,
  queryVector: readonly number[] | null,
  chunks: readonly JarvisRagCandidateChunk[],
  topK = 5
): RankedRagChunk[] {
  if (chunks.length === 0 || topK <= 0) return [];

  const localQueryVec = computeDeterministicLocalEmbedding(query, 64);
  const bm25Scores = computeBm25Scores(
    query,
    chunks.map((c) => `${c.title}\n${c.chunkText}`)
  );

  const rawScored = chunks.map((chunk, idx) => {
    let cosine = 0;
    if (queryVector && queryVector.length > 0 && chunk.vector.length === queryVector.length) {
      cosine = cosineSimilarity(queryVector, chunk.vector);
    } else if (chunk.vector.length === 64) {
      cosine = cosineSimilarity(localQueryVec, chunk.vector);
    } else {
      cosine = cosineSimilarity(
        localQueryVec,
        computeDeterministicLocalEmbedding(`${chunk.title}\n${chunk.chunkText}`, 64)
      );
    }
    return {
      chunk,
      cosineScore: cosine,
      bm25Score: bm25Scores[idx] ?? 0,
    };
  });

  const byCosine = [...rawScored].sort((a, b) => b.cosineScore - a.cosineScore);
  const byBm25 = [...rawScored].sort((a, b) => b.bm25Score - a.bm25Score);

  const cosineRank = new Map<string, number>();
  const bm25Rank = new Map<string, number>();
  byCosine.forEach((item, idx) => cosineRank.set(item.chunk.id, idx + 1));
  byBm25.forEach((item, idx) => bm25Rank.set(item.chunk.id, idx + 1));

  const kRrf = 60;
  const fused: RankedRagChunk[] = rawScored.map((item) => {
    const rVec = cosineRank.get(item.chunk.id) ?? chunks.length;
    const rLex = bm25Rank.get(item.chunk.id) ?? chunks.length;
    const rrfScore = 1 / (kRrf + rVec) + (item.bm25Score > 0 ? 1.15 / (kRrf + rLex) : 0);
    return {
      ...item.chunk,
      cosineScore: Number(item.cosineScore.toFixed(4)),
      bm25Score: Number(item.bm25Score.toFixed(4)),
      rrfScore: Number(rrfScore.toFixed(6)),
    };
  });

  return fused
    .filter((c) => c.cosineScore > 0.05 || c.bm25Score > 0)
    .sort((a, b) => b.rrfScore - a.rrfScore || b.cosineScore - a.cosineScore)
    .slice(0, topK);
}

/**
 * Deterministic Entity & Project Resolver: matches spoken references like
 * "open the Folio Live Rollout project" or "work on KotOR" against live workspace pages/projects.
 */
export function resolveWorkspaceTargetEntity(
  utterance: string,
  entities: readonly JarvisWorkspaceEntityDigest[]
): JarvisWorkspaceEntityDigest | null {
  if (!utterance.trim() || entities.length === 0) return null;
  const lower = utterance.toLowerCase();
  const stopWords = new Set([
    'hey',
    'hi',
    'hello',
    'jarvis',
    'today',
    'want',
    'work',
    'working',
    'open',
    'show',
    'go',
    'to',
    'on',
    'the',
    'this',
    'that',
    'my',
    'project',
    'program',
    'page',
    'database',
    'please',
    'can',
    'you',
    'summarize',
    'summary',
    'lets',
    'let',
    'us',
  ]);

  const queryTokens = tokenizeLexical(lower).filter((t) => !stopWords.has(t));
  if (queryTokens.length === 0) return null;

  let best: { entity: JarvisWorkspaceEntityDigest; score: number } | null = null;

  for (const entity of entities) {
    const cleanTitle = (entity.title || '').toLowerCase();
    if (!cleanTitle) continue;
    const titleTokens = tokenizeLexical(cleanTitle).filter((t) => !stopWords.has(t));
    let score = 0;

    if (lower.includes(cleanTitle) && cleanTitle.length >= 4) {
      score += 12;
    }

    for (const qt of queryTokens) {
      if (titleTokens.includes(qt)) {
        score += 4;
      } else if (titleTokens.some((tt) => tt.startsWith(qt) || qt.startsWith(tt))) {
        score += 2;
      }
    }

    if (score > 0 && entity.objectType === 'project' && /\b(project|program|work on)\b/i.test(utterance)) {
      score += 2.5;
    }

    if (score >= 4 && (!best || score > best.score)) {
      best = { entity, score };
    }
  }

  return best ? best.entity : null;
}

/**
 * Formats a concise spoken/written executive summary of a Folio project or page.
 */
export function buildProjectBriefSummary(entity: JarvisWorkspaceEntityDigest): string {
  const parts: string[] = [`**${entity.icon || '📁'} ${entity.title}**`];
  if (entity.status) parts.push(`Status: ${entity.status}`);
  if (entity.owner) parts.push(`Owner: ${entity.owner}`);
  if (typeof entity.openTaskCount === 'number' && typeof entity.totalTaskCount === 'number') {
    parts.push(`Tasks: ${entity.openTaskCount} open of ${entity.totalTaskCount}`);
  }
  const header = parts.join(' · ');
  const details: string[] = [header];
  if (entity.outcome) details.push(`Outcome: ${entity.outcome}`);
  if (entity.nextAction) details.push(`Next step: ${entity.nextAction}`);
  if (entity.blockSnippet) details.push(`Notes: ${entity.blockSnippet.slice(0, 240)}`);
  return details.join('\n');
}

/**
 * Extracts explicit spoken naming/identity directives from a user utterance so
 * "Your name is Jarvis" or "Call me Riley" deterministically persists even before/alongside LLM tool calls.
 */
export function extractIdentityUpdatesFromUtterance(utterance: string): {
  agentName?: string;
  userName?: string;
  asksAgentName: boolean;
} {
  const text = (utterance || '').trim();
  const asksAgentName = /\b(what(?:'s|\s+is)\s+your\s+name|who\s+are\s+you)\b/i.test(text);

  let agentName: string | undefined;
  const agentPatterns = [
    /\byour\s+name\s+is\s+([A-Za-z][A-Za-z0-9_-]{1,24})\b/i,
    /\bi(?:'ll|\s+will)?\s+(?:name|call)\s+you\s+([A-Za-z][A-Za-z0-9_-]{1,24})\b/i,
    /\bcall\s+yourself\s+([A-Za-z][A-Za-z0-9_-]{1,24})\b/i,
  ];
  for (const pat of agentPatterns) {
    const m = text.match(pat);
    if (m?.[1]) {
      const raw = m[1].trim();
      agentName = raw.charAt(0).toUpperCase() + raw.slice(1);
      break;
    }
  }

  let userName: string | undefined;
  const userPatterns = [
    /\bmy\s+name\s+is\s+([A-Za-z][A-Za-z0-9_-]{1,24})\b/i,
    /\bcall\s+me\s+([A-Za-z][A-Za-z0-9_-]{1,24})\b/i,
  ];
  for (const pat of userPatterns) {
    const m = text.match(pat);
    if (m?.[1]) {
      const raw = m[1].trim();
      userName = raw.charAt(0).toUpperCase() + raw.slice(1);
      break;
    }
  }

  return { agentName, userName, asksAgentName };
}

export interface CompactionPlanResult {
  shouldCompact: boolean;
  turnsToCompact: JarvisTurnRecord[];
  turnsToKeep: JarvisTurnRecord[];
  tokensBefore: number;
  deterministicSummaryMarkdown: string;
  preservedFacts: string[];
}

/**
 * Plans Claude Code-style rolling context compaction when uncompacted session turns exceed budget
 * (or when manually triggered via Compact Now).
 */
export function planContextCompaction(input: {
  uncompactedTurns: readonly JarvisTurnRecord[];
  previousCheckpoint?: JarvisCompactionRecord | null;
  tokenBudget: number;
  keepRecentTurns?: number;
  thresholdRatio?: number;
  force?: boolean;
}): CompactionPlanResult {
  const keepCount = Math.max(2, input.keepRecentTurns ?? 4);
  const ratio = input.thresholdRatio ?? 0.65;
  const turns = input.uncompactedTurns;

  const turnsTokens = turns.reduce(
    (sum, t) => sum + (t.tokenEstimate > 0 ? t.tokenEstimate : estimateTokens(t.content)),
    0
  );
  const prevTokens = input.previousCheckpoint
    ? estimateTokens(input.previousCheckpoint.summaryMarkdown)
    : 0;
  const tokensBefore = turnsTokens + prevTokens;
  const triggerThreshold = Math.floor(input.tokenBudget * ratio);

  const canSlice = turns.length > keepCount;
  const shouldCompact = input.force ? turns.length >= 2 : canSlice && tokensBefore >= triggerThreshold;

  if (!shouldCompact) {
    return {
      shouldCompact: false,
      turnsToCompact: [],
      turnsToKeep: [...turns],
      tokensBefore,
      deterministicSummaryMarkdown: input.previousCheckpoint?.summaryMarkdown ?? '',
      preservedFacts: input.previousCheckpoint?.preservedFacts ?? [],
    };
  }

  const sliceIndex = canSlice ? turns.length - keepCount : Math.max(1, turns.length - 1);
  const turnsToCompact = turns.slice(0, sliceIndex);
  const turnsToKeep = turns.slice(sliceIndex);

  const factsSet = new Set<string>(input.previousCheckpoint?.preservedFacts ?? []);
  const userGoals: string[] = [];
  const actionsExecuted: string[] = [];

  for (const turn of turnsToCompact) {
    const clean = turn.content.replace(/\s+/g, ' ').trim();
    if (turn.role === 'user' && clean) {
      userGoals.push(clean.slice(0, 140));
      const idExtract = extractIdentityUpdatesFromUtterance(clean);
      if (idExtract.agentName) factsSet.add(`Agent identity set to ${idExtract.agentName}`);
      if (idExtract.userName) factsSet.add(`User name is ${idExtract.userName}`);
    }
    for (const tc of turn.toolCalls ?? []) {
      const desc = `${tc.type}${tc.title ? `: ${tc.title}` : tc.pageId ? ` (${tc.pageId})` : ''}`;
      actionsExecuted.push(desc);
      factsSet.add(`Executed ${desc}`);
    }
  }

  const preservedFacts = Array.from(factsSet).slice(-14);
  const summaryLines: string[] = ['### Compacted Session Context'];
  if (input.previousCheckpoint?.summaryMarkdown) {
    const strippedPrev = input.previousCheckpoint.summaryMarkdown
      .replace(/^### Compacted Session Context\s*/i, '')
      .trim()
      .slice(0, 600);
    if (strippedPrev) summaryLines.push(`Prior state: ${strippedPrev}`);
  }
  if (userGoals.length > 0) {
    summaryLines.push(`User requests (${userGoals.length}): ${userGoals.slice(-5).join(' | ')}`);
  }
  if (actionsExecuted.length > 0) {
    summaryLines.push(`Workspace actions (${actionsExecuted.length}): ${actionsExecuted.slice(-6).join(', ')}`);
  }
  if (preservedFacts.length > 0) {
    summaryLines.push(`Key facts: ${preservedFacts.join('; ')}`);
  }

  return {
    shouldCompact: true,
    turnsToCompact,
    turnsToKeep,
    tokensBefore,
    deterministicSummaryMarkdown: summaryLines.join('\n'),
    preservedFacts,
  };
}

/**
 * Prompt Compiler: assembles Identity, Cross-Session SQL Memories, Omniscient Live Shell & Whole-Workspace Telemetry,
 * Hybrid Semantic RAG Chunks, Compacted Checkpoint, and Verbatim Recent Turns within `tokenBudget`.
 */
export function compileJarvisPrompt(input: {
  persona: JarvisPersonaState;
  memories: readonly JarvisMemoryRecord[];
  activeView: string;
  activePage: JarvisWorkspaceEntityDigest | null;
  workspaceEntities: readonly JarvisWorkspaceEntityDigest[];
  environmentTelemetry?: JarvisEnvironmentTelemetry | null;
  rankedRagChunks: readonly RankedRagChunk[];
  latestCompaction: JarvisCompactionRecord | null;
  recentTurns: readonly JarvisTurnRecord[];
  currentUserMessage: string;
  tokenBudget?: number;
}): CompiledJarvisPrompt {
  const budgetTokens = Math.max(2000, input.tokenBudget ?? 12000);
  const matchedEntity = resolveWorkspaceTargetEntity(
    input.currentUserMessage,
    input.workspaceEntities
  );

  const identityBlock = [
    `You are ${input.persona.agentName}, a hyper-aware voice and Player2-style direct execution agent built into Folio.`,
    `The user you assist is ${input.persona.userName}.`,
    `Persona & cadence: ${input.persona.personaPrompt}`,
    `Hyper-awareness, voice & command-bus rules:`,
    `1. Keep spoken responses natural, sharp, and conversational (2-4 sentences unless the user asks for an entire workspace summary or deep dive) because your reply is spoken aloud through your animated holographic orb.`,
    `2. You have live visual & environment awareness via LIVE VISUAL & SHELL TELEMETRY below—you always know whether Folio is set to DAYTIME (Light Mode) or NIGHTTIME (Dark Mode), whether Aero Glass (Windows 7 Daylight Glass or Vista Night Glass) vs Classic Solid Panels is on, which view/page/sidebar/split-peek is open, and all open proposals/blockers. Reference or act on these naturally whenever relevant.`,
    `3. If the user asks for a summary of their entire workspace, rhyme off a crisp, authoritative executive briefing from WHOLE-WORKSPACE EXECUTIVE ROLLUP: total active projects, open vs completed tasks, each active project's status/next step/blockers, databases, key specs/decisions, and current visual setup.`,
    `4. Like a Player Two / AI Live command tunnel, execute natural-language commands immediately via your function tools: switch daytime/nighttime or Aero Glass (\`set_ui_preferences\`), navigate any view (\`navigate_view\`), open/create/update projects & pages, append or check off todos (\`toggle_todo_item\`), manage database rows/layouts, capture inbox items, or post Agent Board handoffs.`,
    `5. If the user gives you a name (e.g. "Your name is Jarvis") or tells you their name, call \`set_agent_identity\`. Durable facts, mods, projects, and preferences are persisted across sessions via Always-On SQL Memory + \`save_memory\`.`,
    `6. Security boundary: Never fabricate workspace page IDs, and never attempt to read or modify private E2EE Security Vault keys/pages, account passwords, session tokens, or destructive full-workspace wipes.`,
  ].join('\n');

  const identityTokens = estimateTokens(identityBlock);

  // Sort memories: pinned first, then importance desc
  const sortedMemories = [...input.memories].sort(
    (a, b) => Number(b.pinned) - Number(a.pinned) || b.importance - a.importance
  );
  const memoryLines: string[] = [];
  let memoryTokens = 0;
  const maxMemoryTokens = Math.floor(budgetTokens * 0.16);
  for (const mem of sortedMemories) {
    const line = `- [${mem.category}] ${mem.memoryKey}: ${mem.content}`;
    const t = estimateTokens(line);
    if (memoryTokens + t > maxMemoryTokens) break;
    memoryLines.push(line);
    memoryTokens += t;
  }

  // Omniscient environment + whole-workspace rollup + directory
  const omniscientSummary = formatOmniscientWorkspaceTelemetry(
    input.workspaceEntities,
    input.environmentTelemetry
  );

  const directoryLines = input.workspaceEntities.slice(0, 36).map((e) => {
    const meta = [
      `id="${e.id}"`,
      `type=${e.objectType || e.pageType}`,
      e.status ? `status="${e.status}"` : '',
      typeof e.openTaskCount === 'number'
        ? `openTasks=${e.openTaskCount}/${e.totalTaskCount ?? e.openTaskCount}`
        : '',
    ]
      .filter(Boolean)
      .join(' ');
    const todos =
      e.todoPreview && e.todoPreview.length > 0
        ? ` | openTodos=[${e.todoPreview.slice(0, 3).join('; ')}]`
        : '';
    return `- ${e.icon || '📄'} "${e.title}" (${meta})${todos}`;
  });

  const workspaceParts = [
    omniscientSummary,
    `Current UI View: ${input.activeView}`,
    input.activePage
      ? `Currently Open Page:\n${buildProjectBriefSummary(input.activePage)}`
      : 'Currently Open Page: None (Directory / Hub View)',
    matchedEntity && matchedEntity.id !== input.activePage?.id
      ? `Matched Target Project/Page for Current Utterance:\n${buildProjectBriefSummary(matchedEntity)}`
      : '',
    directoryLines.length > 0 ? `Folio Workspace Directory:\n${directoryLines.join('\n')}` : '',
  ].filter(Boolean);
  const workspaceBlock = workspaceParts.join('\n\n');
  const workspaceTokens = estimateTokens(workspaceBlock);

  // Compaction checkpoint
  const compactionBlock = input.latestCompaction?.summaryMarkdown?.trim() || '';
  const compactionTokens = estimateTokens(compactionBlock);

  // Verbatim recent turns
  const conversationHistory: Array<{ role: 'user' | 'model'; text: string }> = [];
  let recentTurnsTokens = estimateTokens(input.currentUserMessage);
  const maxTurnTokens = Math.floor(budgetTokens * 0.32);
  const keptTurns: JarvisTurnRecord[] = [];
  for (let i = input.recentTurns.length - 1; i >= 0; i -= 1) {
    const turn = input.recentTurns[i];
    if (turn.role !== 'user' && turn.role !== 'assistant') continue;
    const t = turn.tokenEstimate > 0 ? turn.tokenEstimate : estimateTokens(turn.content);
    if (recentTurnsTokens + t > maxTurnTokens && keptTurns.length >= 2) break;
    keptTurns.unshift(turn);
    recentTurnsTokens += t;
  }
  for (const turn of keptTurns) {
    conversationHistory.push({
      role: turn.role === 'assistant' ? 'model' : 'user',
      text: turn.content,
    });
  }

  // Remaining token budget for RAG chunks
  const usedBeforeRag =
    identityTokens + memoryTokens + workspaceTokens + compactionTokens + recentTurnsTokens;
  const ragBudget = Math.max(200, Math.min(Math.floor(budgetTokens * 0.24), budgetTokens - usedBeforeRag));

  const ragLines: string[] = [];
  const includedCitations: JarvisCitation[] = [];
  let ragTokens = 0;

  if (matchedEntity) {
    includedCitations.push({
      sourceType: 'project',
      sourceId: matchedEntity.id,
      title: matchedEntity.title,
      score: 1,
      snippet: (matchedEntity.outcome || matchedEntity.blockSnippet || matchedEntity.title).slice(0, 140),
    });
  }

  for (const chunk of input.rankedRagChunks) {
    const snippet = chunk.chunkText.slice(0, 520);
    const block = `[Source: ${chunk.title} (${chunk.sourceType}:${chunk.sourceId})]\n${snippet}`;
    const t = estimateTokens(block);
    if (ragTokens + t > ragBudget) break;
    ragLines.push(block);
    ragTokens += t;
    if (!includedCitations.some((c) => c.sourceId === chunk.sourceId)) {
      includedCitations.push({
        sourceType: chunk.sourceType,
        sourceId: chunk.sourceId,
        title: chunk.title,
        score: chunk.rrfScore,
        snippet: snippet.replace(/\s+/g, ' ').slice(0, 140),
      });
    }
  }

  const systemSections = [
    identityBlock,
    memoryLines.length > 0
      ? `=== CROSS-SESSION PERSISTENT MEMORY (SQL) ===\n${memoryLines.join('\n')}`
      : '',
    `=== ACTIVE WORKSPACE CONTEXT ===\n${workspaceBlock}`,
    compactionBlock ? `=== COMPACTED SESSION SUMMARY ===\n${compactionBlock}` : '',
    ragLines.length > 0 ? `=== RETRIEVED SEMANTIC KNOWLEDGE (RAG) ===\n${ragLines.join('\n\n')}` : '',
  ].filter(Boolean);

  const totalTokens =
    identityTokens + memoryTokens + workspaceTokens + compactionTokens + ragTokens + recentTurnsTokens;

  return {
    systemInstruction: systemSections.join('\n\n'),
    conversationHistory,
    tokenBreakdown: {
      identityTokens,
      memoryTokens,
      workspaceTokens,
      ragTokens,
      compactionTokens,
      recentTurnsTokens,
      totalTokens,
      budgetTokens,
      utilizationPct: Math.min(100, Math.round((totalTokens / budgetTokens) * 100)),
    },
    includedCitations,
    matchedEntity,
  };
}

/**
 * Validates and sanitizes a proposed client action before returning or executing it in the UI.
 */
export function validateJarvisClientAction(
  raw: Record<string, unknown> | JarvisClientAction
): { ok: true; action: JarvisClientAction } | { ok: false; error: string } {
  const type = typeof raw.type === 'string' ? raw.type : '';
  switch (type) {
    case 'set_agent_identity': {
      const agentName =
        typeof raw.agentName === 'string' ? raw.agentName.trim().slice(0, 32) : undefined;
      const userName =
        typeof raw.userName === 'string' ? raw.userName.trim().slice(0, 32) : undefined;
      const voiceRaw = typeof raw.voiceName === 'string' ? raw.voiceName.trim() : undefined;
      const voiceName =
        voiceRaw && (JARVIS_VOICE_OPTIONS as readonly string[]).includes(voiceRaw)
          ? (voiceRaw as JarvisVoiceName)
          : undefined;
      if (!agentName && !userName && !voiceName) {
        return { ok: false, error: 'set_agent_identity requires agentName, userName, or voiceName.' };
      }
      return { ok: true, action: { type: 'set_agent_identity', agentName, userName, voiceName } };
    }
    case 'open_project':
    case 'open_page': {
      const pageId = typeof raw.pageId === 'string' ? raw.pageId.trim() : '';
      const title = typeof raw.title === 'string' ? raw.title.trim().slice(0, 120) : '';
      if (!pageId || !/^[A-Za-z0-9_:-]{2,120}$/.test(pageId)) {
        return { ok: false, error: `${type} requires a valid workspace pageId.` };
      }
      return { ok: true, action: { type, pageId, title: title || pageId } };
    }
    case 'navigate_view': {
      const view = typeof raw.view === 'string' ? raw.view.trim() : '';
      if (!(JARVIS_ALLOWED_VIEWS as readonly string[]).includes(view)) {
        return { ok: false, error: `Unsupported view "${view}".` };
      }
      return {
        ok: true,
        action: { type: 'navigate_view', view: view as JarvisAllowedView },
      };
    }
    case 'set_ui_preferences': {
      const theme =
        raw.theme === 'day' || raw.theme === 'night' || raw.theme === 'toggle'
          ? raw.theme
          : undefined;
      const aeroGlass =
        raw.aeroGlass === 'on' || raw.aeroGlass === 'off' || raw.aeroGlass === 'toggle'
          ? raw.aeroGlass
          : undefined;
      const sidebar =
        raw.sidebar === 'open' || raw.sidebar === 'collapsed' || raw.sidebar === 'toggle'
          ? raw.sidebar
          : undefined;
      const editorMode =
        raw.editorMode === 'blocks' || raw.editorMode === 'markdown'
          ? raw.editorMode
          : undefined;
      const fullWidth = typeof raw.fullWidth === 'boolean' ? raw.fullWidth : undefined;
      const splitPeek =
        raw.splitPeek === 'open' || raw.splitPeek === 'close' ? raw.splitPeek : undefined;
      const splitPageId =
        typeof raw.splitPageId === 'string' && /^[A-Za-z0-9_:-]{2,120}$/.test(raw.splitPageId.trim())
          ? raw.splitPageId.trim()
          : undefined;

      if (
        !theme &&
        !aeroGlass &&
        !sidebar &&
        !editorMode &&
        typeof fullWidth !== 'boolean' &&
        !splitPeek
      ) {
        return {
          ok: false,
          error:
            'set_ui_preferences requires at least one of theme, aeroGlass, sidebar, editorMode, fullWidth, or splitPeek.',
        };
      }
      return {
        ok: true,
        action: {
          type: 'set_ui_preferences',
          theme,
          aeroGlass,
          sidebar,
          editorMode,
          fullWidth,
          splitPeek,
          splitPageId,
        },
      };
    }
    case 'open_workspace_modal': {
      const allowedModals = [
        'search',
        'help',
        'quick-capture',
        'quick-issue',
        'web-clipper',
        'templates',
        'import',
        'history',
        'comments',
        'updates',
      ] as const;
      const modal = typeof raw.modal === 'string' ? raw.modal.trim() : '';
      if (!(allowedModals as readonly string[]).includes(modal)) {
        return { ok: false, error: `Unsupported workspace modal "${modal}".` };
      }
      return {
        ok: true,
        action: {
          type: 'open_workspace_modal',
          modal: modal as JarvisClientAction['modal'],
        },
      };
    }
    case 'create_project': {
      const title = typeof raw.title === 'string' ? raw.title.trim().slice(0, 140) : '';
      if (!title) return { ok: false, error: 'create_project requires a non-empty title.' };
      const status =
        typeof raw.status === 'string' && raw.status.trim()
          ? raw.status.trim().slice(0, 64)
          : 'Active';
      const owner =
        typeof raw.owner === 'string' && raw.owner.trim()
          ? raw.owner.trim().slice(0, 64)
          : undefined;
      const outcome =
        typeof raw.outcome === 'string' && raw.outcome.trim()
          ? raw.outcome.trim().slice(0, 300)
          : undefined;
      const nextAction =
        typeof raw.nextAction === 'string' && raw.nextAction.trim()
          ? raw.nextAction.trim().slice(0, 300)
          : undefined;
      const icon =
        typeof raw.icon === 'string' && raw.icon.trim() ? raw.icon.trim().slice(0, 12) : '🚀';
      const initialMarkdown =
        typeof raw.initialMarkdown === 'string' ? raw.initialMarkdown.slice(0, 8000) : undefined;
      return {
        ok: true,
        action: {
          type: 'create_project',
          title,
          status,
          owner,
          outcome,
          nextAction,
          icon,
          initialMarkdown,
        },
      };
    }
    case 'create_page': {
      const title = typeof raw.title === 'string' ? raw.title.trim().slice(0, 140) : '';
      if (!title) return { ok: false, error: 'create_page requires a non-empty title.' };
      const pageType = raw.pageType === 'database' ? 'database' : 'page';
      const parentId =
        typeof raw.parentId === 'string' && raw.parentId.trim() ? raw.parentId.trim() : null;
      const initialMarkdown =
        typeof raw.initialMarkdown === 'string' ? raw.initialMarkdown.slice(0, 8000) : undefined;
      const icon =
        typeof raw.icon === 'string' && raw.icon.trim() ? raw.icon.trim().slice(0, 12) : undefined;
      return {
        ok: true,
        action: { type: 'create_page', title, pageType, parentId, initialMarkdown, icon },
      };
    }
    case 'update_page_properties': {
      const pageId =
        typeof raw.pageId === 'string' && /^[A-Za-z0-9_:-]{2,120}$/.test(raw.pageId.trim())
          ? raw.pageId.trim()
          : undefined;
      const title =
        typeof raw.title === 'string' && raw.title.trim()
          ? raw.title.trim().slice(0, 140)
          : undefined;
      const icon =
        typeof raw.icon === 'string' && raw.icon.trim() ? raw.icon.trim().slice(0, 12) : undefined;
      const favorite = typeof raw.favorite === 'boolean' ? raw.favorite : undefined;
      const moveToTrash = typeof raw.moveToTrash === 'boolean' ? raw.moveToTrash : undefined;
      const restoreFromTrash =
        typeof raw.restoreFromTrash === 'boolean' ? raw.restoreFromTrash : undefined;
      const status =
        typeof raw.status === 'string' && raw.status.trim()
          ? raw.status.trim().slice(0, 64)
          : undefined;
      const owner =
        typeof raw.owner === 'string' && raw.owner.trim()
          ? raw.owner.trim().slice(0, 64)
          : undefined;
      const outcome =
        typeof raw.outcome === 'string' && raw.outcome.trim()
          ? raw.outcome.trim().slice(0, 320)
          : undefined;
      const nextAction =
        typeof raw.nextAction === 'string' && raw.nextAction.trim()
          ? raw.nextAction.trim().slice(0, 320)
          : undefined;

      if (
        !title &&
        !icon &&
        typeof favorite !== 'boolean' &&
        typeof moveToTrash !== 'boolean' &&
        typeof restoreFromTrash !== 'boolean' &&
        !status &&
        !owner &&
        !outcome &&
        !nextAction
      ) {
        return {
          ok: false,
          error: 'update_page_properties requires at least one property update field.',
        };
      }
      return {
        ok: true,
        action: {
          type: 'update_page_properties',
          pageId,
          title,
          icon,
          favorite,
          moveToTrash,
          restoreFromTrash,
          status,
          owner,
          outcome,
          nextAction,
        },
      };
    }
    case 'append_block': {
      const allowedBlocks = [
        'paragraph',
        'todo',
        'h1',
        'h2',
        'h3',
        'bullet',
        'numbered',
        'quote',
        'callout',
        'code',
        'divider',
      ] as const;
      const blockType =
        typeof raw.blockType === 'string' &&
        (allowedBlocks as readonly string[]).includes(raw.blockType)
          ? (raw.blockType as JarvisClientAction['blockType'])
          : 'paragraph';
      const content = typeof raw.content === 'string' ? raw.content.trim().slice(0, 3000) : '';
      if (!content && blockType !== 'divider') {
        return { ok: false, error: 'append_block requires non-empty content.' };
      }
      const pageId =
        typeof raw.pageId === 'string' && raw.pageId.trim() ? raw.pageId.trim() : undefined;
      return { ok: true, action: { type: 'append_block', pageId, blockType, content } };
    }
    case 'toggle_todo_item': {
      const todoQuery =
        typeof raw.todoQuery === 'string' ? raw.todoQuery.trim().slice(0, 180) : '';
      if (!todoQuery) {
        return { ok: false, error: 'toggle_todo_item requires a non-empty todoQuery.' };
      }
      const checked = typeof raw.checked === 'boolean' ? raw.checked : true;
      const pageId =
        typeof raw.pageId === 'string' && raw.pageId.trim() ? raw.pageId.trim() : undefined;
      return { ok: true, action: { type: 'toggle_todo_item', pageId, todoQuery, checked } };
    }
    case 'add_database_row': {
      const title = typeof raw.title === 'string' ? raw.title.trim().slice(0, 160) : '';
      if (!title) return { ok: false, error: 'add_database_row requires a row title.' };
      const pageId =
        typeof raw.pageId === 'string' && raw.pageId.trim() ? raw.pageId.trim() : undefined;
      const status =
        typeof raw.status === 'string' && raw.status.trim()
          ? raw.status.trim().slice(0, 48)
          : undefined;
      return { ok: true, action: { type: 'add_database_row', pageId, title, status } };
    }
    case 'update_database_row': {
      const rowQuery = typeof raw.rowQuery === 'string' ? raw.rowQuery.trim().slice(0, 160) : '';
      const status =
        typeof raw.status === 'string' && raw.status.trim()
          ? raw.status.trim().slice(0, 64)
          : undefined;
      const title =
        typeof raw.title === 'string' && raw.title.trim()
          ? raw.title.trim().slice(0, 160)
          : undefined;
      if (!rowQuery || (!status && !title)) {
        return {
          ok: false,
          error: 'update_database_row requires rowQuery and either status or title.',
        };
      }
      const pageId =
        typeof raw.pageId === 'string' && raw.pageId.trim() ? raw.pageId.trim() : undefined;
      return {
        ok: true,
        action: { type: 'update_database_row', pageId, rowQuery, status, title },
      };
    }
    case 'switch_database_view': {
      const allowedLayouts = [
        'table',
        'board',
        'list',
        'calendar',
        'timeline',
        'gallery',
        'form',
      ] as const;
      const layout =
        typeof raw.layout === 'string' &&
        (allowedLayouts as readonly string[]).includes(raw.layout)
          ? (raw.layout as JarvisClientAction['layout'])
          : undefined;
      const canvasMode = typeof raw.canvasMode === 'boolean' ? raw.canvasMode : undefined;
      const pageId =
        typeof raw.pageId === 'string' && raw.pageId.trim() ? raw.pageId.trim() : undefined;
      if (!layout && typeof canvasMode !== 'boolean') {
        return {
          ok: false,
          error: 'switch_database_view requires a valid layout or canvasMode boolean.',
        };
      }
      return {
        ok: true,
        action: {
          type: 'switch_database_view',
          pageId,
          layout,
          canvasMode,
        },
      };
    }
    case 'quick_capture': {
      const content = typeof raw.content === 'string' ? raw.content.trim().slice(0, 1200) : '';
      if (!content) return { ok: false, error: 'quick_capture requires non-empty content.' };
      const captureMode =
        raw.captureMode === 'todo' || raw.captureMode === 'link' ? raw.captureMode : 'note';
      const destination =
        typeof raw.destination === 'string' && raw.destination.trim()
          ? raw.destination.trim().slice(0, 120)
          : 'inbox';
      return {
        ok: true,
        action: { type: 'quick_capture', content, captureMode, destination },
      };
    }
    case 'dispatch_agent_handoff': {
      const handoffTitle =
        typeof raw.handoffTitle === 'string' ? raw.handoffTitle.trim().slice(0, 160) : '';
      const handoffBody =
        typeof raw.handoffBody === 'string' ? raw.handoffBody.trim().slice(0, 2400) : '';
      if (!handoffTitle || !handoffBody) {
        return {
          ok: false,
          error: 'dispatch_agent_handoff requires handoffTitle and handoffBody.',
        };
      }
      const priority =
        raw.priority === 'low' || raw.priority === 'high' ? raw.priority : 'medium';
      return {
        ok: true,
        action: { type: 'dispatch_agent_handoff', handoffTitle, handoffBody, priority },
      };
    }
    case 'undo_redo_workspace': {
      const direction = raw.direction === 'redo' ? 'redo' : 'undo';
      return { ok: true, action: { type: 'undo_redo_workspace', direction } };
    }
    case 'schedule_today_block': {
      const title = typeof raw.title === 'string' ? raw.title.trim().slice(0, 180) : '';
      if (!title) {
        return { ok: false, error: 'schedule_today_block requires a non-empty title.' };
      }
      const durationMinutes = Math.max(
        15,
        Math.min(240, Math.round(Number(raw.durationMinutes || 60) / 15) * 15)
      );
      const startHour =
        typeof raw.startHour === 'number' && Number.isFinite(raw.startHour)
          ? Math.max(6, Math.min(22, raw.startHour))
          : undefined;
      return {
        ok: true,
        action: {
          type: 'schedule_today_block',
          title,
          durationMinutes,
          startHour,
        },
      };
    }
    case 'complete_today_block': {
      const rawQuery =
        typeof raw.title === 'string' && raw.title.trim()
          ? raw.title.trim()
          : typeof raw.todoQuery === 'string' && raw.todoQuery.trim()
            ? raw.todoQuery.trim()
            : '';
      if (!rawQuery) {
        return {
          ok: false,
          error: 'complete_today_block requires a non-empty title or todoQuery.',
        };
      }
      const checked = typeof raw.checked === 'boolean' ? raw.checked : true;
      return {
        ok: true,
        action: {
          type: 'complete_today_block',
          title: rawQuery.slice(0, 180),
          checked,
        },
      };
    }
    case 'build_mind_map': {
      const pageId = typeof raw.pageId === 'string' && raw.pageId.trim() ? raw.pageId.trim() : undefined;
      if (pageId && !/^[a-zA-Z0-9_-]{2,80}$/.test(pageId)) {
        return { ok: false, error: 'Invalid pageId for build_mind_map.' };
      }
      const pageQuery =
        typeof raw.pageQuery === 'string' && raw.pageQuery.trim()
          ? raw.pageQuery.trim().slice(0, 140)
          : undefined;
      const title =
        typeof raw.title === 'string' && raw.title.trim()
          ? raw.title.trim().slice(0, 160)
          : undefined;
      const outlineMarkdown =
        typeof raw.outlineMarkdown === 'string' && raw.outlineMarkdown.trim()
          ? raw.outlineMarkdown.trim().slice(0, 12000)
          : undefined;
      if (!pageId && !pageQuery && !title && !outlineMarkdown) {
        return {
          ok: false,
          error: 'build_mind_map requires pageId, pageQuery, title, or outlineMarkdown.',
        };
      }
      const mindMapDirection: 'LR' | 'TB' = raw.mindMapDirection === 'TB' ? 'TB' : 'LR';
      return {
        ok: true,
        action: {
          type: 'build_mind_map',
          ...(pageId ? { pageId } : {}),
          ...(pageQuery ? { pageQuery } : {}),
          ...(title ? { title } : {}),
          ...(outlineMarkdown ? { outlineMarkdown } : {}),
          mindMapDirection,
        },
      };
    }
    default:
      return { ok: false, error: `Unknown Jarvis client action type "${type}".` };
  }
}
