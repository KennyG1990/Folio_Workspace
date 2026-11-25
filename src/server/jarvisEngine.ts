import crypto from 'node:crypto';
import type { IncomingMessage } from 'node:http';
import {
  Behavior,
  FunctionDeclaration,
  FunctionResponseScheduling,
  GenerateContentResponse,
  GoogleGenAI,
  LiveServerMessage,
  Modality,
  ThinkingLevel,
  Type,
} from '@google/genai';
import type { PrismaClient } from '@prisma/client';
import type { WebSocket } from 'ws';
import firebaseAppletConfig from '../../firebase-applet-config.json';
import {
  buildProjectBriefSummary,
  chunkDocumentForEmbedding,
  compileJarvisPrompt,
  computeDeterministicLocalEmbedding,
  estimateTokens,
  extractIdentityUpdatesFromUtterance,
  JARVIS_VOICE_OPTIONS,
  planContextCompaction,
  rankHybridRagChunks,
  resolveWorkspaceTargetEntity,
  validateJarvisClientAction,
  type JarvisCitation,
  type JarvisClientAction,
  type JarvisCompactionRecord,
  type JarvisMemoryRecord,
  type JarvisPersonaState,
  type JarvisRagCandidateChunk,
  type JarvisTurnRecord,
  type JarvisVoiceName,
  type JarvisWorkspaceEntityDigest,
} from '../lib/jarvisHarness';

// Free-tier-eligible Gemini models per @google/genai source-of-truth
export const JARVIS_MODELS = {
  reasoning: 'gemini-4-hydrogen',
  reasoningFallback: 'gemini-3.1-flash-lite',
  liveVoice: 'gemini-3.8-live',
  tts: 'gemini-3.8-flash-lite-tts',
  stt: 'gemini-3.5-transcribe',
  embedding: 'gemini-embedding-2',
} as const;

// Serialized SQLite write queue to prevent SQLITE_BUSY / P2034 under rapid voice/tool bursts
let jarvisWriteChain: Promise<unknown> = Promise.resolve();
function runJarvisWrite<T>(fn: () => Promise<T>): Promise<T> {
  const next = jarvisWriteChain.then(fn, fn);
  jarvisWriteChain = next.then(
    () => undefined,
    () => undefined
  );
  return next;
}

// Per-user free-tier rate & daily token meter (Standing Hazard Sweep compliance)
interface RateBucket {
  minuteWindowStart: number;
  minuteRequests: number;
  dayWindowStart: number;
  dailyTokensUsed: number;
}
const MAX_REQUESTS_PER_MINUTE = 45;
const MAX_DAILY_FREE_TOKENS = 500_000;
const rateBuckets = new Map<string, RateBucket>();

export function checkAndRecordJarvisQuota(
  actorKey: string,
  tokensDelta = 0
): {
  allowed: boolean;
  reason?: string;
  remainingDailyTokens: number;
  dailyLimit: number;
} {
  const now = Date.now();
  const key = actorKey || 'anonymous-local';
  let bucket = rateBuckets.get(key);
  if (!bucket) {
    bucket = {
      minuteWindowStart: now,
      minuteRequests: 0,
      dayWindowStart: now,
      dailyTokensUsed: 0,
    };
    rateBuckets.set(key, bucket);
  }

  if (now - bucket.minuteWindowStart >= 60_000) {
    bucket.minuteWindowStart = now;
    bucket.minuteRequests = 0;
  }
  if (now - bucket.dayWindowStart >= 86_400_000) {
    bucket.dayWindowStart = now;
    bucket.dailyTokensUsed = 0;
  }

  if (tokensDelta === 0) {
    if (bucket.minuteRequests >= MAX_REQUESTS_PER_MINUTE) {
      return {
        allowed: false,
        reason: `Rate limit reached (${MAX_REQUESTS_PER_MINUTE} requests/min). Wait a few seconds and try again.`,
        remainingDailyTokens: Math.max(0, MAX_DAILY_FREE_TOKENS - bucket.dailyTokensUsed),
        dailyLimit: MAX_DAILY_FREE_TOKENS,
      };
    }
    if (bucket.dailyTokensUsed >= MAX_DAILY_FREE_TOKENS) {
      return {
        allowed: false,
        reason: 'Daily free Gemini workspace token budget reached. Resets automatically in 24 hours.',
        remainingDailyTokens: 0,
        dailyLimit: MAX_DAILY_FREE_TOKENS,
      };
    }
    bucket.minuteRequests += 1;
  } else {
    bucket.dailyTokensUsed += Math.max(0, tokensDelta);
  }

  return {
    allowed: true,
    remainingDailyTokens: Math.max(0, MAX_DAILY_FREE_TOKENS - bucket.dailyTokensUsed),
    dailyLimit: MAX_DAILY_FREE_TOKENS,
  };
}

// Cryptographic Firebase Google ID Token verifier using Google's public X.509 certs (zero IAM needed)
let cachedGoogleCerts: { certs: Record<string, string>; expiresAt: number } | null = null;

async function getGoogleSecureTokenCerts(): Promise<Record<string, string>> {
  if (cachedGoogleCerts && Date.now() < cachedGoogleCerts.expiresAt) {
    return cachedGoogleCerts.certs;
  }
  const resp = await fetch(
    'https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com'
  );
  if (!resp.ok) {
    throw new Error(`Unable to fetch Google public signing certificates (HTTP ${resp.status}).`);
  }
  const cacheControl = resp.headers.get('cache-control') || '';
  const maxAgeMatch = cacheControl.match(/max-age=(\d+)/i);
  const maxAgeSec = maxAgeMatch ? Number(maxAgeMatch[1]) : 3600;
  const certs = (await resp.json()) as Record<string, string>;
  cachedGoogleCerts = {
    certs,
    expiresAt: Date.now() + Math.max(300, maxAgeSec) * 1000,
  };
  return certs;
}

export interface VerifiedGoogleIdentity {
  uid: string;
  email: string;
  name: string;
  picture?: string;
}

export async function verifyFirebaseGoogleIdToken(
  idToken: string
): Promise<{ ok: true; identity: VerifiedGoogleIdentity } | { ok: false; error: string }> {
  try {
    const parts = idToken.split('.');
    if (parts.length !== 3) {
      return { ok: false, error: 'Malformed Google ID token.' };
    }
    const headerJson = JSON.parse(Buffer.from(parts[0], 'base64url').toString('utf8')) as {
      alg?: string;
      kid?: string;
    };
    const payloadJson = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8')) as {
      iss?: string;
      aud?: string;
      sub?: string;
      exp?: number;
      iat?: number;
      email?: string;
      name?: string;
      picture?: string;
    };

    if (headerJson.alg !== 'RS256' || !headerJson.kid) {
      return { ok: false, error: 'Unsupported token signature algorithm.' };
    }
    const expectedProjectId = firebaseAppletConfig.projectId;
    if (
      expectedProjectId &&
      expectedProjectId !== 'remixed-project-id' &&
      payloadJson.aud !== expectedProjectId
    ) {
      return { ok: false, error: 'Google ID token audience mismatch.' };
    }
    if (
      expectedProjectId &&
      expectedProjectId !== 'remixed-project-id' &&
      payloadJson.iss !== `https://securetoken.google.com/${expectedProjectId}`
    ) {
      return { ok: false, error: 'Google ID token issuer mismatch.' };
    }

    const nowSec = Math.floor(Date.now() / 1000);
    if (!payloadJson.exp || payloadJson.exp < nowSec - 30) {
      return { ok: false, error: 'Google ID token has expired. Please sign in again.' };
    }
    if (!payloadJson.sub) {
      return { ok: false, error: 'Google ID token is missing subject.' };
    }

    const certs = await getGoogleSecureTokenCerts();
    const pem = certs[headerJson.kid];
    if (!pem) {
      return { ok: false, error: 'Signing key ID not found in Google certificate registry.' };
    }

    const verifier = crypto.createVerify('RSA-SHA256');
    verifier.update(`${parts[0]}.${parts[1]}`);
    verifier.end();
    const signatureValid = verifier.verify(pem, Buffer.from(parts[2], 'base64url'));
    if (!signatureValid) {
      return { ok: false, error: 'Invalid Google ID token cryptographic signature.' };
    }

    return {
      ok: true,
      identity: {
        uid: payloadJson.sub,
        email: payloadJson.email || `${payloadJson.sub}@google.user`,
        name: payloadJson.name || payloadJson.email?.split('@')[0] || 'Google User',
        picture: payloadJson.picture,
      },
    };
  } catch {
    return {
      ok: false,
      error: 'Invalid or malformed Google ID token.',
    };
  }
}

export function getServerGeminiClient(
  apiVersion?: string
):
  | { ok: true; ai: GoogleGenAI }
  | { ok: false; status: number; error: string } {
  const apiKey =
    process.env.GEMINI_API_KEY?.trim() || process.env.GEMINI_ANTIGRAVITY_API_KEY?.trim() || '';
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
    return {
      ok: false,
      status: 503,
      error:
        'Gemini API key is not configured on the server. Check your attached key in the Settings > Secrets panel.',
    };
  }
  const ai = new GoogleGenAI({
    apiKey,
    ...(apiVersion ? { apiVersion } : {}),
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
  return { ok: true, ai };
}

export function formatGeminiApiError(err: unknown): { status: number; message: string } {
  const raw = err instanceof Error ? err.message : String(err || 'Gemini API error');
  if (/PERMISSION_DENIED|403|API_KEY_INVALID|invalid api key/i.test(raw)) {
    return {
      status: 403,
      message:
        'Gemini API authentication failed. Please check or select your API key in the Settings > Secrets panel.',
    };
  }
  if (/RESOURCE_EXHAUSTED|429|quota/i.test(raw)) {
    return {
      status: 429,
      message:
        'Gemini free-tier rate or quota limit reached. Wait briefly or upgrade to a billing-enabled key in Settings > Secrets for higher quota.',
    };
  }
  if (/NOT_FOUND|404/i.test(raw)) {
    return {
      status: 502,
      message: `Requested Gemini model was unavailable upstream: ${raw.slice(0, 180)}`,
    };
  }
  return { status: 502, message: raw.slice(0, 260) };
}

async function generateContentWithRetry(
  ai: GoogleGenAI,
  params: Parameters<GoogleGenAI['models']['generateContent']>[0],
  maxAttempts = 3
): Promise<GenerateContentResponse> {
  let lastErr: unknown;
  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    try {
      const useFallbackModel =
        attempt === maxAttempts && params.model === JARVIS_MODELS.reasoning;
      return await ai.models.generateContent(
        useFallbackModel ? { ...params, model: JARVIS_MODELS.reasoningFallback } : params
      );
    } catch (err) {
      lastErr = err;
      const msg = err instanceof Error ? err.message : String(err || '');
      const isTransient =
        /429|RESOURCE_EXHAUSTED|500|502|503|504|UNAVAILABLE|INTERNAL|DEADLINE_EXCEEDED|fetch failed|ECONNRESET/i.test(
          msg
        );
      if (!isTransient || attempt >= maxAttempts) {
        throw err;
      }
      const delayMs = /429|RESOURCE_EXHAUSTED/i.test(msg) ? 1400 * attempt : 650 * attempt;
      await new Promise((resolve) => setTimeout(resolve, delayMs));
    }
  }
  throw lastErr;
}

let lastBackgroundIndexSyncAt = 0;
const queryVectorCache = new Map<string, number[]>();

function sha256Hex(text: string): string {
  return crypto.createHash('sha256').update(text).digest('hex');
}

export async function ensureJarvisPersonaAndSeedMemory(
  prisma: PrismaClient,
  workspaceId = 'default'
): Promise<JarvisPersonaState> {
  const existing = await prisma.jarvisPersona.findUnique({ where: { id: workspaceId } });
  if (existing) {
    const voice = (JARVIS_VOICE_OPTIONS as readonly string[]).includes(existing.voiceName)
      ? (existing.voiceName as JarvisVoiceName)
      : 'Charon';
    return {
      agentName: existing.agentName,
      isNamedByUser: existing.isNamedByUser,
      userName: existing.userName,
      voiceName: voice,
      personaPrompt: existing.personaPrompt,
      googleEmail: existing.googleEmail,
    };
  }

  const created = await runJarvisWrite(async () => {
    const p = await prisma.jarvisPersona.upsert({
      where: { id: workspaceId },
      update: {},
      create: {
        id: workspaceId,
        workspaceId,
        agentName: 'Jarvis',
        isNamedByUser: false,
        userName: 'Riley',
        voiceName: 'Charon',
        personaPrompt:
          'Calm, sharp, loyal executive engineering partner inside Folio. Speaks concisely, executes actions directly in the workspace, and maintains rigorous project continuity.',
      },
    });
    await prisma.jarvisMemoryItem.upsert({
      where: {
        workspaceId_memoryKey: { workspaceId, memoryKey: 'user_name' },
      },
      update: {},
      create: {
        workspaceId,
        category: 'identity',
        memoryKey: 'user_name',
        content: 'Riley',
        importance: 5,
        pinned: true,
      },
    });
    await prisma.jarvisMemoryItem.upsert({
      where: {
        workspaceId_memoryKey: { workspaceId, memoryKey: 'agent_name' },
      },
      update: {},
      create: {
        workspaceId,
        category: 'identity',
        memoryKey: 'agent_name',
        content: 'Jarvis',
        importance: 5,
        pinned: true,
      },
    });
    return p;
  });

  return {
    agentName: created.agentName,
    isNamedByUser: created.isNamedByUser,
    userName: created.userName,
    voiceName: 'Charon',
    personaPrompt: created.personaPrompt,
    googleEmail: created.googleEmail,
  };
}

export async function upsertJarvisMemory(
  prisma: PrismaClient,
  input: {
    workspaceId?: string;
    category: JarvisMemoryRecord['category'];
    memoryKey: string;
    content: string;
    importance?: number;
    pinned?: boolean;
    sourceSessionId?: string | null;
  }
): Promise<JarvisMemoryRecord> {
  const workspaceId = input.workspaceId || 'default';
  const cleanKey = input.memoryKey
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_:-]+/g, '_')
    .slice(0, 64);
  const cleanContent = input.content.trim().slice(0, 1200);
  const importance = Math.max(1, Math.min(5, Math.round(input.importance ?? 3)));
  const pinned = Boolean(input.pinned);

  const saved = await runJarvisWrite(() =>
    prisma.jarvisMemoryItem.upsert({
      where: {
        workspaceId_memoryKey: { workspaceId, memoryKey: cleanKey },
      },
      update: {
        category: input.category,
        content: cleanContent,
        importance,
        pinned,
        sourceSessionId: input.sourceSessionId ?? undefined,
      },
      create: {
        workspaceId,
        category: input.category,
        memoryKey: cleanKey,
        content: cleanContent,
        importance,
        pinned,
        sourceSessionId: input.sourceSessionId ?? null,
      },
    })
  );

  return {
    id: saved.id,
    category: (saved.category as JarvisMemoryRecord['category']) || 'fact',
    memoryKey: saved.memoryKey,
    content: saved.content,
    importance: saved.importance,
    pinned: saved.pinned,
    updatedAt: saved.updatedAt.toISOString(),
  };
}

/**
 * Indexes ONLY consented AgentDocumentIndex pages (`mcpExposed: true`) + Jarvis cross-session memories
 * into `JarvisEmbeddingChunk` using `gemini-embedding-2` (with SHA-256 deduplication so unchanged
 * chunks never re-spend quota). Private E2EE pages remain strictly excluded.
 */
export async function syncJarvisSemanticIndex(
  prisma: PrismaClient,
  workspaceId = 'default'
): Promise<{
  indexedChunks: number;
  embeddedViaGemini: number;
  totalStoredChunks: number;
}> {
  const [consentedDocs, memories] = await Promise.all([
    prisma.agentDocumentIndex.findMany({
      where: { workspaceId },
      orderBy: { updatedAt: 'desc' },
      take: 60,
    }),
    prisma.jarvisMemoryItem.findMany({
      where: { workspaceId },
      orderBy: { updatedAt: 'desc' },
      take: 80,
    }),
  ]);

  const desiredChunks: Array<{
    sourceType: 'page' | 'memory';
    sourceId: string;
    chunkIndex: number;
    title: string;
    chunkText: string;
    contentHash: string;
  }> = [];

  for (const doc of consentedDocs) {
    const pieces = chunkDocumentForEmbedding(doc.title, doc.markdown, 880, 120);
    pieces.forEach((piece, idx) => {
      desiredChunks.push({
        sourceType: 'page',
        sourceId: doc.id,
        chunkIndex: idx,
        title: doc.title,
        chunkText: piece,
        contentHash: sha256Hex(piece),
      });
    });
  }

  for (const mem of memories) {
    const piece = `[${mem.category}] ${mem.memoryKey}: ${mem.content}`;
    desiredChunks.push({
      sourceType: 'memory',
      sourceId: mem.id,
      chunkIndex: 0,
      title: `Memory · ${mem.memoryKey}`,
      chunkText: piece,
      contentHash: sha256Hex(piece),
    });
  }

  const existingChunks = await prisma.jarvisEmbeddingChunk.findMany({
    where: { workspaceId },
    select: {
      sourceType: true,
      sourceId: true,
      chunkIndex: true,
      contentHash: true,
    },
  });
  const existingHashMap = new Map<string, string>();
  for (const ex of existingChunks) {
    existingHashMap.set(`${ex.sourceType}:${ex.sourceId}:${ex.chunkIndex}`, ex.contentHash);
  }

  const staleOrMissing = desiredChunks.filter(
    (c) => existingHashMap.get(`${c.sourceType}:${c.sourceId}:${c.chunkIndex}`) !== c.contentHash
  );

  let embeddedViaGemini = 0;
  const geminiRes = getServerGeminiClient();

  // Batch up to 24 changed chunks per sync pass
  const batchToProcess = staleOrMissing.slice(0, 24);
  if (batchToProcess.length > 0) {
    let vectors: number[][] = [];
    let modelName = 'local-fnv64';

    if (geminiRes.ok) {
      try {
        const embedResp = await geminiRes.ai.models.embedContent({
          model: JARVIS_MODELS.embedding,
          contents: batchToProcess.map((b) => b.chunkText),
        });
        if (embedResp.embeddings && embedResp.embeddings.length === batchToProcess.length) {
          vectors = embedResp.embeddings.map((e) => e.values ?? []);
          modelName = JARVIS_MODELS.embedding;
          embeddedViaGemini = vectors.filter((v) => v.length > 0).length;
        }
      } catch {
        // Fall back to deterministic local vectors for indexing if embedding call fails transiently
      }
    }

    await runJarvisWrite(async () => {
      for (let i = 0; i < batchToProcess.length; i += 1) {
        const item = batchToProcess[i];
        const vec =
          vectors[i] && vectors[i].length > 0
            ? vectors[i]
            : computeDeterministicLocalEmbedding(item.chunkText, 64);
        await prisma.jarvisEmbeddingChunk.upsert({
          where: {
            workspaceId_sourceType_sourceId_chunkIndex: {
              workspaceId,
              sourceType: item.sourceType,
              sourceId: item.sourceId,
              chunkIndex: item.chunkIndex,
            },
          },
          update: {
            title: item.title,
            chunkText: item.chunkText,
            contentHash: item.contentHash,
            modelName: vectors[i]?.length ? modelName : 'local-fnv64',
            dimensions: vec.length,
            vectorJson: JSON.stringify(vec),
          },
          create: {
            workspaceId,
            sourceType: item.sourceType,
            sourceId: item.sourceId,
            chunkIndex: item.chunkIndex,
            title: item.title,
            chunkText: item.chunkText,
            contentHash: item.contentHash,
            modelName: vectors[i]?.length ? modelName : 'local-fnv64',
            dimensions: vec.length,
            vectorJson: JSON.stringify(vec),
          },
        });
      }
    });
  }

  const totalStoredChunks = await prisma.jarvisEmbeddingChunk.count({ where: { workspaceId } });
  return {
    indexedChunks: batchToProcess.length,
    embeddedViaGemini,
    totalStoredChunks,
  };
}

async function retrieveTopRagChunksForQuery(
  prisma: PrismaClient,
  workspaceId: string,
  query: string,
  topK = 5
) {
  const stored = await prisma.jarvisEmbeddingChunk.findMany({
    where: { workspaceId },
    take: 200,
    orderBy: { updatedAt: 'desc' },
  });
  if (stored.length === 0) return [];

  let queryVec: number[] | null = null;
  const cacheKey = query.trim().toLowerCase();
  const cachedVec = queryVectorCache.get(cacheKey);
  const usesGeminiVectors = stored.some(
    (s) => s.modelName === JARVIS_MODELS.embedding && s.dimensions > 64
  );
  if (cachedVec) {
    queryVec = cachedVec;
  } else if (usesGeminiVectors) {
    const geminiRes = getServerGeminiClient();
    if (geminiRes.ok) {
      try {
        const qEmbed = await geminiRes.ai.models.embedContent({
          model: JARVIS_MODELS.embedding,
          contents: [query],
        });
        const vals = qEmbed.embeddings?.[0]?.values;
        if (vals && vals.length > 0) {
          queryVec = vals;
          if (queryVectorCache.size > 120) {
            const oldestKey = queryVectorCache.keys().next().value;
            if (oldestKey) queryVectorCache.delete(oldestKey);
          }
          queryVectorCache.set(cacheKey, vals);
        }
      } catch {
        queryVec = null;
      }
    }
  }

  const candidates: JarvisRagCandidateChunk[] = stored.map((row) => {
    let vec: number[] = [];
    try {
      const parsed = JSON.parse(row.vectorJson) as unknown;
      if (Array.isArray(parsed)) vec = parsed.map((n) => Number(n) || 0);
    } catch {
      vec = [];
    }
    return {
      id: row.id,
      sourceType: (row.sourceType as 'page' | 'memory' | 'compaction') || 'page',
      sourceId: row.sourceId,
      title: row.title,
      chunkText: row.chunkText,
      vector: vec,
    };
  });

  return rankHybridRagChunks(query, queryVec, candidates, topK);
}

export function buildJarvisFunctionDeclarations(forLiveApi = false): FunctionDeclaration[] {
  const nonBlocking = forLiveApi ? { behavior: Behavior.NON_BLOCKING } : {};

  return [
    {
      name: 'set_agent_identity',
      description:
        'Updates your persistent agent name (e.g. "Jarvis"), the user name (e.g. "Riley"), or your spoken voice persona in SQL memory.',
      ...nonBlocking,
      parameters: {
        type: Type.OBJECT,
        properties: {
          agentName: {
            type: Type.STRING,
            description: 'New name assigned to you by the user, e.g. "Jarvis".',
          },
          userName: {
            type: Type.STRING,
            description: 'The user name to address them by, e.g. "Riley".',
          },
          voiceName: {
            type: Type.STRING,
            description: 'Optional voice name: Charon, Puck, Fenrir, Kore, or Zephyr.',
          },
        },
      },
    },
    {
      name: 'open_project',
      description:
        'Opens a Folio project in the live workspace viewport and retrieves its current status, outcome, and open tasks so you can summarize it for the user.',
      ...nonBlocking,
      parameters: {
        type: Type.OBJECT,
        properties: {
          pageId: {
            type: Type.STRING,
            description: 'Exact workspace pageId of the project from the Folio Workspace Directory.',
          },
          projectQuery: {
            type: Type.STRING,
            description: 'Spoken title or keywords of the project if pageId is uncertain.',
          },
        },
      },
    },
    {
      name: 'open_page',
      description: 'Navigates Folio directly to a specific document or database page.',
      ...nonBlocking,
      parameters: {
        type: Type.OBJECT,
        properties: {
          pageId: {
            type: Type.STRING,
            description: 'Exact workspace pageId from the Folio Workspace Directory.',
          },
          pageQuery: {
            type: Type.STRING,
            description: 'Title or keywords of the page to open.',
          },
        },
      },
    },
    {
      name: 'navigate_view',
      description:
        'Switches the top-level Folio workspace view (home, projects, library, meetings, or daily-notes).',
      ...nonBlocking,
      parameters: {
        type: Type.OBJECT,
        properties: {
          view: {
            type: Type.STRING,
            description: 'One of: home, projects, library, meetings, daily-notes.',
          },
        },
        required: ['view'],
      },
    },
    {
      name: 'create_page',
      description: 'Creates a new Folio page or database inside the live workspace and opens it.',
      ...nonBlocking,
      parameters: {
        type: Type.OBJECT,
        properties: {
          title: {
            type: Type.STRING,
            description: 'Title of the new page or database.',
          },
          pageType: {
            type: Type.STRING,
            description: 'Either "page" or "database".',
          },
          initialMarkdown: {
            type: Type.STRING,
            description: 'Optional starter Markdown content for the new page.',
          },
        },
        required: ['title'],
      },
    },
    {
      name: 'append_block',
      description:
        'Appends a new content block (todo, bullet, paragraph, h2, or callout) to the currently open Folio page or a specified pageId.',
      ...nonBlocking,
      parameters: {
        type: Type.OBJECT,
        properties: {
          blockType: {
            type: Type.STRING,
            description: 'One of: paragraph, todo, bullet, h2, callout.',
          },
          content: {
            type: Type.STRING,
            description: 'Text content of the block to add.',
          },
          pageId: {
            type: Type.STRING,
            description: 'Optional target pageId; defaults to the currently open page.',
          },
        },
        required: ['content'],
      },
    },
    {
      name: 'add_database_row',
      description: 'Adds a new task or item row to the active Folio database.',
      ...nonBlocking,
      parameters: {
        type: Type.OBJECT,
        properties: {
          title: {
            type: Type.STRING,
            description: 'Title of the new database row/task.',
          },
          status: {
            type: Type.STRING,
            description: 'Optional initial status such as "In Progress" or "Todo".',
          },
          pageId: {
            type: Type.STRING,
            description: 'Optional database pageId.',
          },
        },
        required: ['title'],
      },
    },
    {
      name: 'switch_database_view',
      description:
        'Switches the layout of the currently open Folio database (table, board, list, calendar, timeline, gallery, or form).',
      ...nonBlocking,
      parameters: {
        type: Type.OBJECT,
        properties: {
          layout: {
            type: Type.STRING,
            description: 'One of: table, board, list, calendar, timeline, gallery, form.',
          },
        },
        required: ['layout'],
      },
    },
    {
      name: 'save_memory',
      description:
        'Saves an important fact, user preference, or project decision into cross-session SQL memory.',
      ...nonBlocking,
      parameters: {
        type: Type.OBJECT,
        properties: {
          category: {
            type: Type.STRING,
            description: 'One of: identity, preference, project, decision, episodic.',
          },
          memoryKey: {
            type: Type.STRING,
            description: 'Short snake_case identifier for this memory (e.g. "preferred_stack").',
          },
          content: {
            type: Type.STRING,
            description: 'Concise factual statement to remember across sessions.',
          },
          pinned: {
            type: Type.BOOLEAN,
            description: 'Set true for critical identity or workflow rules.',
          },
        },
        required: ['memoryKey', 'content'],
      },
    },
    {
      name: 'search_workspace_knowledge',
      description:
        'Searches indexed Folio pages and cross-session memories using hybrid semantic vector + BM25 retrieval.',
      ...nonBlocking,
      parameters: {
        type: Type.OBJECT,
        properties: {
          query: {
            type: Type.STRING,
            description: 'Natural-language search query.',
          },
        },
        required: ['query'],
      },
    },
  ];
}

function serializeTurnRow(row: {
  id: string;
  role: string;
  modality: string;
  content: string;
  toolCallsJson: string;
  citationsJson: string;
  tokenEstimate: number;
  compactedInId: string | null;
  createdAt: Date;
}): JarvisTurnRecord {
  let toolCalls: JarvisClientAction[] = [];
  let citations: JarvisCitation[] = [];
  try {
    const parsed = JSON.parse(row.toolCallsJson) as unknown;
    if (Array.isArray(parsed)) toolCalls = parsed as JarvisClientAction[];
  } catch {
    toolCalls = [];
  }
  try {
    const parsed = JSON.parse(row.citationsJson) as unknown;
    if (Array.isArray(parsed)) citations = parsed as JarvisCitation[];
  } catch {
    citations = [];
  }
  return {
    id: row.id,
    role: (row.role as JarvisTurnRecord['role']) || 'user',
    modality: (row.modality as JarvisTurnRecord['modality']) || 'text',
    content: row.content,
    toolCalls,
    citations,
    tokenEstimate: row.tokenEstimate,
    compactedInId: row.compactedInId,
    createdAt: row.createdAt.toISOString(),
  };
}

function serializeCompactionRow(row: {
  id: string;
  summaryMarkdown: string;
  preservedFactsJson: string;
  turnsCompactedCount: number;
  tokensBefore: number;
  tokensAfter: number;
  createdAt: Date;
}): JarvisCompactionRecord {
  let facts: string[] = [];
  try {
    const parsed = JSON.parse(row.preservedFactsJson) as unknown;
    if (Array.isArray(parsed)) facts = parsed.map((x) => String(x));
  } catch {
    facts = [];
  }
  return {
    id: row.id,
    summaryMarkdown: row.summaryMarkdown,
    preservedFacts: facts,
    turnsCompactedCount: row.turnsCompactedCount,
    tokensBefore: row.tokensBefore,
    tokensAfter: row.tokensAfter,
    createdAt: row.createdAt.toISOString(),
  };
}

export async function compactJarvisSessionNow(
  prisma: PrismaClient,
  sessionId: string,
  force = true
): Promise<{
  compacted: boolean;
  checkpoint: JarvisCompactionRecord | null;
  sessionTokenEstimate: number;
  compactionCount: number;
}> {
  const session = await prisma.jarvisSession.findUnique({
    where: { id: sessionId },
    include: {
      turns: {
        where: { compactedInId: null },
        orderBy: { createdAt: 'asc' },
      },
      compactionSnapshots: {
        orderBy: { createdAt: 'desc' },
        take: 1,
      },
    },
  });

  if (!session) {
    throw new Error('Jarvis session not found.');
  }

  const uncompactedTurns = session.turns.map(serializeTurnRow);
  const prevCp = session.compactionSnapshots[0]
    ? serializeCompactionRow(session.compactionSnapshots[0])
    : null;

  const plan = planContextCompaction({
    uncompactedTurns,
    previousCheckpoint: prevCp,
    tokenBudget: session.tokenBudget,
    keepRecentTurns: 4,
    thresholdRatio: 0.65,
    force,
  });

  if (!plan.shouldCompact || plan.turnsToCompact.length === 0) {
    return {
      compacted: false,
      checkpoint: prevCp,
      sessionTokenEstimate: session.tokenEstimate,
      compactionCount: session.compactionCount,
    };
  }

  let summaryMarkdown = plan.deterministicSummaryMarkdown;
  const geminiRes = getServerGeminiClient();
  if (geminiRes.ok) {
    try {
      const transcriptToCompress = plan.turnsToCompact
        .map((t) => `${t.role.toUpperCase()}: ${t.content}`)
        .join('\n\n')
        .slice(0, 14_000);
      const summaryResp = await geminiRes.ai.models.generateContent({
        model: JARVIS_MODELS.reasoning,
        contents: `Compress these older session turns into a dense Claude Code-style continuity checkpoint (max 160 words). Preserve all user names, agent names, project IDs/titles, decisions, and open tasks.\n\nPrior Checkpoint:\n${prevCp?.summaryMarkdown || 'None'}\n\nTurns to Compact:\n${transcriptToCompress}`,
        config: {
          thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
          systemInstruction:
            'Output concise Markdown starting with "### Compacted Session Context" followed by bullet points of durable facts, active project state, and open next steps.',
        },
      });
      if (summaryResp.text?.trim()) {
        summaryMarkdown = summaryResp.text.trim();
      }
    } catch {
      // Keep deterministic checkpoint summary if LLM compaction call errors transiently
    }
  }

  const tokensAfter =
    estimateTokens(summaryMarkdown) +
    plan.turnsToKeep.reduce((s, t) => s + t.tokenEstimate, 0);

  const createdCp = await runJarvisWrite(async () => {
    const cp = await prisma.jarvisCompactionCheckpoint.create({
      data: {
        sessionId: session.id,
        summaryMarkdown,
        preservedFactsJson: JSON.stringify(plan.preservedFacts),
        turnsCompactedCount: plan.turnsToCompact.length,
        tokensBefore: plan.tokensBefore,
        tokensAfter,
      },
    });
    await prisma.jarvisTurn.updateMany({
      where: {
        id: { in: plan.turnsToCompact.map((t) => t.id) },
      },
      data: { compactedInId: cp.id },
    });
    await prisma.jarvisSession.update({
      where: { id: session.id },
      data: {
        tokenEstimate: tokensAfter,
        compactionCount: { increment: 1 },
      },
    });
    return cp;
  });

  return {
    compacted: true,
    checkpoint: serializeCompactionRow(createdCp),
    sessionTokenEstimate: tokensAfter,
    compactionCount: session.compactionCount + 1,
  };
}

export async function getJarvisSessionDetail(prisma: PrismaClient, sessionId: string) {
  const session = await prisma.jarvisSession.findUnique({
    where: { id: sessionId },
    include: {
      turns: {
        orderBy: { createdAt: 'asc' },
        take: 120,
      },
      compactionSnapshots: {
        orderBy: { createdAt: 'desc' },
        take: 5,
      },
    },
  });
  if (!session) return null;
  return {
    id: session.id,
    workspaceId: session.workspaceId,
    userEmail: session.userEmail,
    title: session.title,
    activePageId: session.activePageId,
    activeProjectId: session.activeProjectId,
    tokenEstimate: session.tokenEstimate,
    tokenBudget: session.tokenBudget,
    compactionCount: session.compactionCount,
    createdAt: session.createdAt.toISOString(),
    updatedAt: session.updatedAt.toISOString(),
    turns: session.turns.map(serializeTurnRow),
    compactions: session.compactionSnapshots.map(serializeCompactionRow),
  };
}

export interface RunJarvisTurnInput {
  workspaceId?: string;
  sessionId?: string;
  userEmail: string;
  message: string;
  modality?: 'text' | 'voice';
  activeView?: string;
  activePageId?: string | null;
  workspaceEntities?: JarvisWorkspaceEntityDigest[];
}

/**
 * Executes a full Claude Code-spec compiled turn:
 * 1. Deterministic fast-extraction of spoken identity updates + hybrid RAG indexing/retrieval
 * 2. Prompt Compiler (`compileJarvisPrompt`) within strict token budget
 * 3. `gemini-4-hydrogen` tool-calling loop executing server SQL mutations & emitting validated UI `clientActions`
 * 4. Turn persistence + automatic context compaction checkpointing
 */
export async function runJarvisTurn(
  prisma: PrismaClient,
  input: RunJarvisTurnInput
): Promise<
  | {
      ok: true;
      sessionId: string;
      reply: string;
      persona: JarvisPersonaState;
      clientActions: JarvisClientAction[];
      citations: JarvisCitation[];
      tokenBreakdown: ReturnType<typeof compileJarvisPrompt>['tokenBreakdown'];
      compacted: boolean;
      memories: JarvisMemoryRecord[];
    }
  | { ok: false; status: number; error: string }
> {
  const workspaceId = input.workspaceId || 'default';
  const userMessage = (input.message || '').trim();
  if (!userMessage) {
    return { ok: false, status: 400, error: 'Message cannot be empty.' };
  }

  const quota = checkAndRecordJarvisQuota(input.userEmail, 0);
  if (!quota.allowed) {
    return { ok: false, status: 429, error: quota.reason || 'Rate limit exceeded.' };
  }

  const geminiRes = getServerGeminiClient();
  if (!geminiRes.ok) {
    return { ok: false, status: geminiRes.status, error: geminiRes.error };
  }

  let persona = await ensureJarvisPersonaAndSeedMemory(prisma, workspaceId);
  const clientActions: JarvisClientAction[] = [];

  // 1. Ensure or load active SQLite session
  let sessionId = input.sessionId?.trim() || '';
  if (sessionId) {
    const exists = await prisma.jarvisSession.findUnique({ where: { id: sessionId } });
    if (!exists) sessionId = '';
  }
  if (!sessionId) {
    const createdSession = await runJarvisWrite(() =>
      prisma.jarvisSession.create({
        data: {
          workspaceId,
          userEmail: input.userEmail,
          title: userMessage.slice(0, 56),
          activePageId: input.activePageId ?? null,
        },
      })
    );
    sessionId = createdSession.id;
  }

  // 2. Deterministic identity fast-path (so "Your name is Jarvis" updates SQL immediately before/with LLM)
  const idUpdates = extractIdentityUpdatesFromUtterance(userMessage);
  if (idUpdates.agentName || idUpdates.userName) {
    const nextAgentName = idUpdates.agentName || persona.agentName;
    const nextUserName = idUpdates.userName || persona.userName;
    await runJarvisWrite(() =>
      prisma.jarvisPersona.update({
        where: { id: workspaceId },
        data: {
          agentName: nextAgentName,
          isNamedByUser: idUpdates.agentName ? true : persona.isNamedByUser,
          userName: nextUserName,
        },
      })
    );
    persona = {
      ...persona,
      agentName: nextAgentName,
      isNamedByUser: idUpdates.agentName ? true : persona.isNamedByUser,
      userName: nextUserName,
    };
    if (idUpdates.agentName) {
      await upsertJarvisMemory(prisma, {
        workspaceId,
        category: 'identity',
        memoryKey: 'agent_name',
        content: idUpdates.agentName,
        importance: 5,
        pinned: true,
        sourceSessionId: sessionId,
      });
    }
    if (idUpdates.userName) {
      await upsertJarvisMemory(prisma, {
        workspaceId,
        category: 'identity',
        memoryKey: 'user_name',
        content: idUpdates.userName,
        importance: 5,
        pinned: true,
        sourceSessionId: sessionId,
      });
    }
    const validatedIdAction = validateJarvisClientAction({
      type: 'set_agent_identity',
      agentName: idUpdates.agentName,
      userName: idUpdates.userName,
    });
    if (validatedIdAction.ok) {
      clientActions.push(validatedIdAction.action);
    }
  }

  // 3. Sync consented semantic index (await on cold empty DB; 60s-throttled background delta sync thereafter)
  const existingChunkCount = await prisma.jarvisEmbeddingChunk.count({
    where: { workspaceId },
  });
  if (existingChunkCount === 0) {
    lastBackgroundIndexSyncAt = Date.now();
    await syncJarvisSemanticIndex(prisma, workspaceId);
  } else if (Date.now() - lastBackgroundIndexSyncAt > 60_000) {
    lastBackgroundIndexSyncAt = Date.now();
    void syncJarvisSemanticIndex(prisma, workspaceId).catch(() => {});
  }

  const [sessionRow, memoryRows, rankedRagChunks] = await Promise.all([
    prisma.jarvisSession.findUnique({
      where: { id: sessionId },
      include: {
        turns: {
          where: { compactedInId: null },
          orderBy: { createdAt: 'asc' },
        },
        compactionSnapshots: {
          orderBy: { createdAt: 'desc' },
          take: 1,
        },
      },
    }),
    prisma.jarvisMemoryItem.findMany({
      where: { workspaceId },
      orderBy: [{ pinned: 'desc' }, { importance: 'desc' }, { updatedAt: 'desc' }],
      take: 40,
    }),
    retrieveTopRagChunksForQuery(prisma, workspaceId, userMessage, 5),
  ]);

  const memories: JarvisMemoryRecord[] = memoryRows.map((m) => ({
    id: m.id,
    category: (m.category as JarvisMemoryRecord['category']) || 'fact',
    memoryKey: m.memoryKey,
    content: m.content,
    importance: m.importance,
    pinned: m.pinned,
    updatedAt: m.updatedAt.toISOString(),
  }));

  const recentTurns = (sessionRow?.turns ?? []).map(serializeTurnRow);
  const latestCompaction = sessionRow?.compactionSnapshots?.[0]
    ? serializeCompactionRow(sessionRow.compactionSnapshots[0])
    : null;

  const entities = input.workspaceEntities ?? [];
  const activePageDigest =
    (input.activePageId ? entities.find((e) => e.id === input.activePageId) : null) ?? null;

  // 4. Run Prompt Compiler
  const compiled = compileJarvisPrompt({
    persona,
    memories,
    activeView: input.activeView || 'home',
    activePage: activePageDigest,
    workspaceEntities: entities,
    rankedRagChunks,
    latestCompaction,
    recentTurns,
    currentUserMessage: userMessage,
    tokenBudget: sessionRow?.tokenBudget ?? 12000,
  });

  // 5. Execute Gemini 4 Hydrogen with tool calling (up to 2 tool-response rounds)
  const tools = [{ functionDeclarations: buildJarvisFunctionDeclarations(false) }];
  const contents: Array<Record<string, unknown>> = [
    ...compiled.conversationHistory.map((turn) => ({
      role: turn.role,
      parts: [{ text: turn.text }],
    })),
    { role: 'user', parts: [{ text: userMessage }] },
  ];

  let finalReplyText = '';
  try {
    let currentResp: GenerateContentResponse = await generateContentWithRetry(geminiRes.ai, {
      model: JARVIS_MODELS.reasoning,
      contents: contents as never,
      config: {
        systemInstruction: compiled.systemInstruction,
        thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
        tools,
      },
    });

    for (let round = 0; round < 2; round += 1) {
      const fCalls = currentResp.functionCalls;
      if (!fCalls || fCalls.length === 0) break;

      const modelContent = currentResp.candidates?.[0]?.content;
      if (modelContent) {
        contents.push(modelContent as unknown as Record<string, unknown>);
      }

      const functionResponseParts: Array<Record<string, unknown>> = [];

      for (const call of fCalls) {
        const args = (call.args ?? {}) as Record<string, unknown>;
        let toolResult: Record<string, unknown> = { ok: true };

        if (call.name === 'set_agent_identity') {
          const nextAgent =
            typeof args.agentName === 'string' && args.agentName.trim()
              ? args.agentName.trim().slice(0, 32)
              : undefined;
          const nextUser =
            typeof args.userName === 'string' && args.userName.trim()
              ? args.userName.trim().slice(0, 32)
              : undefined;
          const nextVoiceRaw = typeof args.voiceName === 'string' ? args.voiceName.trim() : '';
          const nextVoice = (JARVIS_VOICE_OPTIONS as readonly string[]).includes(nextVoiceRaw)
            ? (nextVoiceRaw as JarvisVoiceName)
            : undefined;

          await runJarvisWrite(() =>
            prisma.jarvisPersona.update({
              where: { id: workspaceId },
              data: {
                agentName: nextAgent ?? persona.agentName,
                isNamedByUser: nextAgent ? true : persona.isNamedByUser,
                userName: nextUser ?? persona.userName,
                voiceName: nextVoice ?? persona.voiceName,
              },
            })
          );
          persona = {
            ...persona,
            agentName: nextAgent ?? persona.agentName,
            isNamedByUser: nextAgent ? true : persona.isNamedByUser,
            userName: nextUser ?? persona.userName,
            voiceName: nextVoice ?? persona.voiceName,
          };
          if (nextAgent) {
            await upsertJarvisMemory(prisma, {
              workspaceId,
              category: 'identity',
              memoryKey: 'agent_name',
              content: nextAgent,
              importance: 5,
              pinned: true,
              sourceSessionId: sessionId,
            });
          }
          if (nextUser) {
            await upsertJarvisMemory(prisma, {
              workspaceId,
              category: 'identity',
              memoryKey: 'user_name',
              content: nextUser,
              importance: 5,
              pinned: true,
              sourceSessionId: sessionId,
            });
          }
          const valid = validateJarvisClientAction({
            type: 'set_agent_identity',
            agentName: nextAgent,
            userName: nextUser,
            voiceName: nextVoice,
          });
          if (valid.ok && !clientActions.some((a) => a.type === 'set_agent_identity')) {
            clientActions.push(valid.action);
          }
          toolResult = {
            ok: true,
            agentName: persona.agentName,
            userName: persona.userName,
            voiceName: persona.voiceName,
          };
        } else if (call.name === 'open_project' || call.name === 'open_page') {
          const explicitId = typeof args.pageId === 'string' ? args.pageId.trim() : '';
          const queryStr =
            typeof args.projectQuery === 'string'
              ? args.projectQuery
              : typeof args.pageQuery === 'string'
                ? args.pageQuery
                : userMessage;
          const target =
            entities.find((e) => e.id === explicitId) ??
            resolveWorkspaceTargetEntity(`${explicitId} ${queryStr}`, entities);

          if (target) {
            const actionType =
              call.name === 'open_project' || target.objectType === 'project'
                ? 'open_project'
                : 'open_page';
            const valid = validateJarvisClientAction({
              type: actionType,
              pageId: target.id,
              title: target.title,
            });
            if (valid.ok) clientActions.push(valid.action);

            await runJarvisWrite(() =>
              prisma.jarvisSession.update({
                where: { id: sessionId },
                data: {
                  activePageId: target.id,
                  activeProjectId: target.objectType === 'project' ? target.id : undefined,
                },
              })
            );
            await upsertJarvisMemory(prisma, {
              workspaceId,
              category: 'project',
              memoryKey: 'active_focus_project',
              content: `${target.title} (${target.id})${target.status ? ` — ${target.status}` : ''}`,
              importance: 4,
              pinned: true,
              sourceSessionId: sessionId,
            });
            toolResult = {
              ok: true,
              openedPageId: target.id,
              title: target.title,
              projectSummary: buildProjectBriefSummary(target),
            };
          } else {
            toolResult = {
              ok: false,
              error: 'No matching project or page found in workspace directory.',
              availableProjects: entities.slice(0, 10).map((e) => ({ id: e.id, title: e.title })),
            };
          }
        } else if (call.name === 'save_memory') {
          const memoryKey =
            typeof args.memoryKey === 'string' && args.memoryKey.trim()
              ? args.memoryKey.trim()
              : `fact_${Date.now()}`;
          const content = typeof args.content === 'string' ? args.content.trim() : '';
          if (content) {
            const catRaw = typeof args.category === 'string' ? args.category : 'fact';
            const allowedCats = ['identity', 'preference', 'project', 'decision', 'episodic', 'fact'];
            const category = allowedCats.includes(catRaw)
              ? (catRaw as JarvisMemoryRecord['category'])
              : 'fact';
            const saved = await upsertJarvisMemory(prisma, {
              workspaceId,
              category,
              memoryKey,
              content,
              importance: 4,
              pinned: Boolean(args.pinned),
              sourceSessionId: sessionId,
            });
            toolResult = { ok: true, savedMemory: saved };
          } else {
            toolResult = { ok: false, error: 'Memory content was empty.' };
          }
        } else if (call.name === 'search_workspace_knowledge') {
          const q = typeof args.query === 'string' ? args.query : userMessage;
          const hits = await retrieveTopRagChunksForQuery(prisma, workspaceId, q, 4);
          toolResult = {
            ok: true,
            matches: hits.map((h) => ({
              title: h.title,
              sourceType: h.sourceType,
              sourceId: h.sourceId,
              snippet: h.chunkText.slice(0, 380),
            })),
          };
        } else {
          // Direct UI mutation tools: navigate_view, create_page, append_block, add_database_row, switch_database_view
          const valid = validateJarvisClientAction({
            type: call.name as JarvisClientAction['type'],
            ...args,
          });
          if (valid.ok) {
            clientActions.push(valid.action);
            toolResult = { ok: true, queuedAction: valid.action };
          } else {
            toolResult = { ok: false, error: valid.error };
          }
        }

        functionResponseParts.push({
          functionResponse: {
            id: call.id,
            name: call.name,
            response: toolResult,
          },
        });
      }

      contents.push({
        role: 'user',
        parts: functionResponseParts,
      });

      currentResp = await generateContentWithRetry(geminiRes.ai, {
        model: JARVIS_MODELS.reasoning,
        contents: contents as never,
        config: {
          systemInstruction: compiled.systemInstruction,
          thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
          tools,
        },
      });
    }

    finalReplyText = (currentResp.text ?? '').trim();
    if (!finalReplyText && clientActions.length > 0) {
      finalReplyText = `Done, ${persona.userName}. I've updated the workspace for you. What would you like to focus on next?`;
    }
  } catch (err) {
    const formatted = formatGeminiApiError(err);
    return { ok: false, status: formatted.status, error: formatted.message };
  }

  // Record token spend against per-user daily free-tier meter
  const userTurnTokens = estimateTokens(userMessage);
  const assistantTurnTokens = estimateTokens(finalReplyText);
  checkAndRecordJarvisQuota(
    input.userEmail,
    compiled.tokenBreakdown.totalTokens + assistantTurnTokens
  );

  // 6. Persist both turns into SQLite & update session title if still generic
  const nextSessionTokens =
    (sessionRow?.tokenEstimate ?? 0) + userTurnTokens + assistantTurnTokens;

  await runJarvisWrite(async () => {
    await prisma.jarvisTurn.create({
      data: {
        sessionId,
        role: 'user',
        modality: input.modality || 'text',
        content: userMessage,
        tokenEstimate: userTurnTokens,
      },
    });
    await prisma.jarvisTurn.create({
      data: {
        sessionId,
        role: 'assistant',
        modality: input.modality || 'text',
        content: finalReplyText,
        toolCallsJson: JSON.stringify(clientActions),
        citationsJson: JSON.stringify(compiled.includedCitations),
        tokenEstimate: assistantTurnTokens,
      },
    });
    const shouldRetitle =
      !sessionRow || sessionRow.title === 'New Session' || sessionRow.turns.length === 0;
    await prisma.jarvisSession.update({
      where: { id: sessionId },
      data: {
        title: shouldRetitle ? userMessage.slice(0, 56) : undefined,
        tokenEstimate: nextSessionTokens,
      },
    });
  });

  // 7. Auto-compact if session crossed threshold
  const compactionResult = await compactJarvisSessionNow(prisma, sessionId, false);

  const refreshedMemories = await prisma.jarvisMemoryItem.findMany({
    where: { workspaceId },
    orderBy: [{ pinned: 'desc' }, { importance: 'desc' }, { updatedAt: 'desc' }],
    take: 40,
  });

  return {
    ok: true,
    sessionId,
    reply: finalReplyText,
    persona,
    clientActions,
    citations: compiled.includedCitations,
    tokenBreakdown: {
      ...compiled.tokenBreakdown,
      totalTokens: compactionResult.compacted
        ? compactionResult.sessionTokenEstimate
        : compiled.tokenBreakdown.totalTokens + assistantTurnTokens,
    },
    compacted: compactionResult.compacted,
    memories: refreshedMemories.map((m) => ({
      id: m.id,
      category: (m.category as JarvisMemoryRecord['category']) || 'fact',
      memoryKey: m.memoryKey,
      content: m.content,
      importance: m.importance,
      pinned: m.pinned,
      updatedAt: m.updatedAt.toISOString(),
    })),
  };
}

/**
 * Pre-recorded Speech-to-Text (`gemini-3.5-transcribe`)
 */
export async function transcribeJarvisAudio(
  userEmail: string,
  base64Audio: string,
  mimeType: string
): Promise<{ ok: true; transcript: string } | { ok: false; status: number; error: string }> {
  if (!base64Audio || base64Audio.length < 32) {
    return { ok: false, status: 400, error: 'Audio payload is empty or too short.' };
  }
  const quota = checkAndRecordJarvisQuota(userEmail, 0);
  if (!quota.allowed) {
    return { ok: false, status: 429, error: quota.reason || 'Rate limit exceeded.' };
  }
  const geminiRes = getServerGeminiClient();
  if (!geminiRes.ok) {
    return { ok: false, status: geminiRes.status, error: geminiRes.error };
  }

  try {
    const response = await geminiRes.ai.models.generateContent({
      model: JARVIS_MODELS.stt,
      contents: {
        parts: [
          {
            inlineData: {
              mimeType: mimeType || 'audio/webm',
              data: base64Audio,
            },
          },
          {
            text: 'Transcribe the spoken user utterance accurately as plain text without commentary.',
          },
        ],
      },
    });
    const transcript = (response.text ?? '').trim();
    checkAndRecordJarvisQuota(userEmail, estimateTokens(transcript) + 60);
    return { ok: true, transcript };
  } catch (err) {
    const formatted = formatGeminiApiError(err);
    return { ok: false, status: formatted.status, error: formatted.message };
  }
}

/**
 * Unary Text-to-Speech (`gemini-3.8-flash-lite-tts`) returning complete 24kHz mono 16-bit WAV base64.
 */
export async function synthesizeJarvisSpeech(
  userEmail: string,
  text: string,
  voiceName: JarvisVoiceName = 'Charon'
): Promise<
  | { ok: true; wavBase64: string; mimeType: 'audio/wav'; voiceName: JarvisVoiceName }
  | { ok: false; status: number; error: string }
> {
  const cleanText = (text || '').replace(/[*#`_~[\]]+/g, '').trim().slice(0, 1800);
  if (!cleanText) {
    return { ok: false, status: 400, error: 'Speech text cannot be empty.' };
  }
  const quota = checkAndRecordJarvisQuota(userEmail, 0);
  if (!quota.allowed) {
    return { ok: false, status: 429, error: quota.reason || 'Rate limit exceeded.' };
  }
  const geminiRes = getServerGeminiClient();
  if (!geminiRes.ok) {
    return { ok: false, status: geminiRes.status, error: geminiRes.error };
  }
  const safeVoice: JarvisVoiceName = (JARVIS_VOICE_OPTIONS as readonly string[]).includes(voiceName)
    ? voiceName
    : 'Charon';

  try {
    let response: GenerateContentResponse;
    const alphaClient = getServerGeminiClient('v1alpha');
    try {
      response = await (alphaClient.ok ? alphaClient.ai : geminiRes.ai).models.generateContent({
        model: JARVIS_MODELS.tts,
        contents: [
          {
            role: 'user',
            parts: [
              {
                text: cleanText,
                speechMetadata: {
                  style: 'Calm, crisp, intelligent executive AI assistant',
                },
              } as never,
            ],
          },
        ],
        config: {
          responseModalities: ['AUDIO'],
          speechConfig: {
            voiceConfig: {
              prebuiltVoiceConfig: { voiceName: safeVoice },
            },
          },
        },
      });
    } catch (ttsSchemaErr) {
      const msg = ttsSchemaErr instanceof Error ? ttsSchemaErr.message : String(ttsSchemaErr || '');
      if (/Unknown name|INVALID_ARGUMENT|400|404/i.test(msg)) {
        response = await geminiRes.ai.models.generateContent({
          model: JARVIS_MODELS.tts,
          contents: [
            {
              role: 'user',
              parts: [{ text: cleanText }],
            },
          ],
          config: {
            responseModalities: ['AUDIO'],
          },
        });
      } else {
        throw ttsSchemaErr;
      }
    }

    const wavBase64 = response.candidates?.[0]?.content?.parts?.[0]?.inlineData?.data;
    if (!wavBase64) {
      return { ok: false, status: 502, error: 'Gemini TTS returned no audio bytes.' };
    }
    checkAndRecordJarvisQuota(userEmail, estimateTokens(cleanText));
    return { ok: true, wavBase64, mimeType: 'audio/wav', voiceName: safeVoice };
  } catch (err) {
    const formatted = formatGeminiApiError(err);
    return { ok: false, status: formatted.status, error: formatted.message };
  }
}

/**
 * Real-time Bidirectional Live Voice WebSocket Bridge (`/ws/jarvis-live` -> `gemini-3.8-live`)
 * Hydrates persona + cross-session SQL memories + workspace tool calling on connect, streams
 * 16kHz PCM in / 24kHz PCM out, dispatches live UI `clientAction` messages, and logs turns to SQLite.
 */
export async function handleJarvisLiveWebSocketConnection(
  prisma: PrismaClient,
  clientWs: WebSocket,
  _req: IncomingMessage
): Promise<void> {
  const geminiRes = getServerGeminiClient();
  if (!geminiRes.ok) {
    clientWs.send(JSON.stringify({ type: 'error', error: geminiRes.error }));
    clientWs.close();
    return;
  }

  const workspaceId = 'default';
  let persona = await ensureJarvisPersonaAndSeedMemory(prisma, workspaceId);
  const memories = await prisma.jarvisMemoryItem.findMany({
    where: { workspaceId },
    orderBy: [{ pinned: 'desc' }, { importance: 'desc' }],
    take: 25,
  });

  let activeSessionId = '';
  let workspaceEntities: JarvisWorkspaceEntityDigest[] = [];
  let userTranscriptBuffer = '';
  let modelTranscriptBuffer = '';
  let liveSessionClosed = false;

  const memorySummary = memories
    .map((m) => `- [${m.category}] ${m.memoryKey}: ${m.content}`)
    .join('\n');

  const systemInstruction = [
    `You are ${persona.agentName}, a Jarvis-style real-time voice & workspace execution agent inside Folio.`,
    `Address the user as ${persona.userName}. Keep spoken responses crisp, natural, and helpful.`,
    `If the user gives you a name (e.g. "Your name is Jarvis") or updates their name, call set_agent_identity.`,
    `When the user asks to open or work on a project or page, call open_project or open_page and summarize it.`,
    memorySummary ? `Persistent Cross-Session Memories:\n${memorySummary}` : '',
  ]
    .filter(Boolean)
    .join('\n\n');

  const sessionPromise = geminiRes.ai.live.connect({
    model: JARVIS_MODELS.liveVoice,
    config: {
      responseModalities: [Modality.AUDIO],
      inputAudioTranscription: {},
      outputAudioTranscription: {},
      speechConfig: {
        voiceConfig: {
          prebuiltVoiceConfig: { voiceName: persona.voiceName },
        },
      },
      tools: [{ functionDeclarations: buildJarvisFunctionDeclarations(true) }],
      systemInstruction,
    },
    callbacks: {
      onmessage: async (message: LiveServerMessage) => {
        if (liveSessionClosed || clientWs.readyState !== 1) return;
        const content = message.serverContent;

        if (content?.inputTranscription?.text) {
          userTranscriptBuffer += content.inputTranscription.text;
          clientWs.send(
            JSON.stringify({
              type: 'input_transcript',
              text: content.inputTranscription.text,
            })
          );
        }

        if (content?.outputTranscription?.text) {
          modelTranscriptBuffer += content.outputTranscription.text;
          clientWs.send(
            JSON.stringify({
              type: 'output_transcript',
              text: content.outputTranscription.text,
            })
          );
        }

        for (const part of content?.modelTurn?.parts ?? []) {
          if (part.inlineData?.data) {
            clientWs.send(
              JSON.stringify({
                type: 'audio',
                audio: part.inlineData.data,
              })
            );
          }
        }

        if (content?.interrupted) {
          clientWs.send(JSON.stringify({ type: 'interrupted' }));
        }

        // Handle live non-blocking workspace tool calls
        const functionCalls = message.toolCall?.functionCalls ?? [];
        if (functionCalls.length > 0) {
          const liveSession = await sessionPromise;
          const responses: Array<Record<string, unknown>> = [];

          for (const call of functionCalls) {
            const args = (call.args ?? {}) as Record<string, unknown>;
            let resultPayload: Record<string, unknown> = { ok: true };

            if (call.name === 'set_agent_identity') {
              const nextAgent =
                typeof args.agentName === 'string' && args.agentName.trim()
                  ? args.agentName.trim().slice(0, 32)
                  : undefined;
              const nextUser =
                typeof args.userName === 'string' && args.userName.trim()
                  ? args.userName.trim().slice(0, 32)
                  : undefined;
              await runJarvisWrite(() =>
                prisma.jarvisPersona.update({
                  where: { id: workspaceId },
                  data: {
                    agentName: nextAgent ?? persona.agentName,
                    isNamedByUser: nextAgent ? true : persona.isNamedByUser,
                    userName: nextUser ?? persona.userName,
                  },
                })
              );
              persona = {
                ...persona,
                agentName: nextAgent ?? persona.agentName,
                isNamedByUser: nextAgent ? true : persona.isNamedByUser,
                userName: nextUser ?? persona.userName,
              };
              if (nextAgent) {
                await upsertJarvisMemory(prisma, {
                  workspaceId,
                  category: 'identity',
                  memoryKey: 'agent_name',
                  content: nextAgent,
                  importance: 5,
                  pinned: true,
                });
              }
              if (nextUser) {
                await upsertJarvisMemory(prisma, {
                  workspaceId,
                  category: 'identity',
                  memoryKey: 'user_name',
                  content: nextUser,
                  importance: 5,
                  pinned: true,
                });
              }
              const valid = validateJarvisClientAction({
                type: 'set_agent_identity',
                agentName: nextAgent,
                userName: nextUser,
              });
              if (valid.ok) {
                clientWs.send(JSON.stringify({ type: 'client_action', action: valid.action }));
              }
              resultPayload = { ok: true, agentName: persona.agentName, userName: persona.userName };
            } else if (call.name === 'open_project' || call.name === 'open_page') {
              const explicitId = typeof args.pageId === 'string' ? args.pageId.trim() : '';
              const queryStr =
                typeof args.projectQuery === 'string'
                  ? args.projectQuery
                  : typeof args.pageQuery === 'string'
                    ? args.pageQuery
                    : '';
              const target =
                workspaceEntities.find((e) => e.id === explicitId) ??
                resolveWorkspaceTargetEntity(`${explicitId} ${queryStr}`, workspaceEntities);
              if (target) {
                const valid = validateJarvisClientAction({
                  type: target.objectType === 'project' ? 'open_project' : 'open_page',
                  pageId: target.id,
                  title: target.title,
                });
                if (valid.ok) {
                  clientWs.send(JSON.stringify({ type: 'client_action', action: valid.action }));
                }
                resultPayload = {
                  ok: true,
                  openedPageId: target.id,
                  title: target.title,
                  summary: buildProjectBriefSummary(target),
                };
              } else {
                resultPayload = { ok: false, error: 'Project or page not found in directory.' };
              }
            } else if (call.name === 'save_memory') {
              const key = typeof args.memoryKey === 'string' ? args.memoryKey : 'live_note';
              const val = typeof args.content === 'string' ? args.content : '';
              if (val) {
                await upsertJarvisMemory(prisma, {
                  workspaceId,
                  category: 'fact',
                  memoryKey: key,
                  content: val,
                  importance: 4,
                  pinned: Boolean(args.pinned),
                });
              }
              resultPayload = { ok: true };
            } else {
              const valid = validateJarvisClientAction({
                type: call.name as JarvisClientAction['type'],
                ...args,
              });
              if (valid.ok) {
                clientWs.send(JSON.stringify({ type: 'client_action', action: valid.action }));
                resultPayload = { ok: true };
              } else {
                resultPayload = { ok: false, error: valid.error };
              }
            }

            responses.push({
              id: call.id,
              name: call.name,
              response: resultPayload,
              scheduling: FunctionResponseScheduling.WHEN_IDLE,
            });
          }

          liveSession.sendToolResponse({
            functionResponses: responses as never,
          });
        }

        // Persist completed live turn transcripts into SQLite session
        if (content?.turnComplete && activeSessionId) {
          const uText = userTranscriptBuffer.trim();
          const mText = modelTranscriptBuffer.trim();
          userTranscriptBuffer = '';
          modelTranscriptBuffer = '';
          if (uText || mText) {
            const sid = activeSessionId;
            void runJarvisWrite(async () => {
              if (uText) {
                await prisma.jarvisTurn.create({
                  data: {
                    sessionId: sid,
                    role: 'user',
                    modality: 'live',
                    content: uText,
                    tokenEstimate: estimateTokens(uText),
                  },
                });
              }
              if (mText) {
                await prisma.jarvisTurn.create({
                  data: {
                    sessionId: sid,
                    role: 'assistant',
                    modality: 'live',
                    content: mText,
                    tokenEstimate: estimateTokens(mText),
                  },
                });
              }
            }).catch(() => {});
            clientWs.send(JSON.stringify({ type: 'turn_persisted', sessionId: sid }));
          }
        }
      },
      onerror: (err: unknown) => {
        if (!liveSessionClosed && clientWs.readyState === 1) {
          const formatted = formatGeminiApiError(err);
          clientWs.send(JSON.stringify({ type: 'error', error: formatted.message }));
        }
      },
    },
  });

  sessionPromise
    .then(() => {
      if (!liveSessionClosed && clientWs.readyState === 1) {
        clientWs.send(
          JSON.stringify({
            type: 'live_ready',
            model: JARVIS_MODELS.liveVoice,
            voiceName: persona.voiceName,
          })
        );
      }
    })
    .catch((err) => {
      const formatted = formatGeminiApiError(err);
      if (clientWs.readyState === 1) {
        clientWs.send(JSON.stringify({ type: 'error', error: formatted.message }));
        clientWs.close();
      }
    });

  clientWs.on('message', (raw) => {
    try {
      const msg = JSON.parse(raw.toString()) as Record<string, unknown>;
      if (msg.type === 'init_context') {
        if (typeof msg.sessionId === 'string' && msg.sessionId.trim()) {
          activeSessionId = msg.sessionId.trim();
        }
        if (Array.isArray(msg.workspaceEntities)) {
          workspaceEntities = msg.workspaceEntities as JarvisWorkspaceEntityDigest[];
        }
        return;
      }

      if (msg.type === 'audio' && typeof msg.audio === 'string') {
        void sessionPromise.then((liveSession) => {
          if (!liveSessionClosed) {
            liveSession.sendRealtimeInput({
              audio: {
                data: msg.audio as string,
                mimeType: 'audio/pcm;rate=16000',
              },
            });
          }
        });
        return;
      }

      if (msg.type === 'text' && typeof msg.text === 'string' && msg.text.trim()) {
        const clean = msg.text.trim();
        userTranscriptBuffer += clean;
        void sessionPromise.then((liveSession) => {
          if (!liveSessionClosed) {
            liveSession.sendRealtimeInput({
              text: clean,
            });
          }
        });
      }
    } catch {
      // Ignore malformed JSON frames
    }
  });

  clientWs.on('close', () => {
    liveSessionClosed = true;
    void sessionPromise
      .then((liveSession) => {
        liveSession.close();
      })
      .catch(() => {});
  });
}
