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
  JARVIS_ALLOWED_VIEWS,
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
import {
  evaluateJarvisSecurityBoundary,
  extractAlwaysOnMemoriesFromUtterance,
  formatOmniscientWorkspaceTelemetry,
  type JarvisEnvironmentTelemetry,
} from '../lib/jarvisOmniscience';
import {
  normalizeMeetingSynthesisPayload,
  validateMeetingSynthesisInput,
  type MeetingSynthesisInput,
  type MeetingSynthesisResult,
} from '../lib/meetingAndPersonaEngine';
import {
  buildDeterministicStartFreshPlan,
  normalizeStartFreshPlan,
  validateStartFreshInput,
  type StartFreshWorkspacePlan,
} from '../lib/saasSuiteEngine';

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
        userName: 'Owner',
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
        content: 'Owner',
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
        'Updates your persistent agent name (e.g. "Jarvis"), the user name (e.g. "Alex"), or your spoken voice persona in SQL memory.',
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
            description: 'The user name to address them by, e.g. "Alex".',
          },
          voiceName: {
            type: Type.STRING,
            description: 'Optional voice name: Charon, Puck, Fenrir, Kore, or Zephyr.',
          },
        },
      },
    },
    {
      name: 'set_ui_preferences',
      description:
        'Changes Folio live visual & layout controls immediately: Daytime (light) vs Nighttime (dark) theme, Aero Glass translucent panels vs solid panels, sidebar open/collapsed, blocks vs markdown editor, full-width page mode, or split side-peek.',
      ...nonBlocking,
      parameters: {
        type: Type.OBJECT,
        properties: {
          theme: {
            type: Type.STRING,
            description: 'Set workspace lighting: "day", "night", or "toggle".',
          },
          aeroGlass: {
            type: Type.STRING,
            description: 'Set Aero Glass panels: "on", "off", or "toggle".',
          },
          sidebar: {
            type: Type.STRING,
            description: 'Set left sidebar: "open", "collapsed", or "toggle".',
          },
          editorMode: {
            type: Type.STRING,
            description: 'Set page editor mode: "blocks" or "markdown".',
          },
          fullWidth: {
            type: Type.BOOLEAN,
            description: 'Enable or disable full-width layout on the open page.',
          },
          splitPeek: {
            type: Type.STRING,
            description: 'Open or close split side-peek: "open" or "close".',
          },
          splitPageId: {
            type: Type.STRING,
            description: 'Optional pageId to open inside split side-peek.',
          },
        },
      },
    },
    {
      name: 'navigate_view',
      description:
        'Switches Folio to any top-level screen or hub view immediately.',
      ...nonBlocking,
      parameters: {
        type: Type.OBJECT,
        properties: {
          view: {
            type: Type.STRING,
            description: `One of: ${JARVIS_ALLOWED_VIEWS.join(', ')}.`,
          },
        },
        required: ['view'],
      },
    },
    {
      name: 'open_workspace_modal',
      description:
        'Opens a Folio productivity modal or drawer (search, help, quick-capture, templates, import, history, comments, or updates).',
      ...nonBlocking,
      parameters: {
        type: Type.OBJECT,
        properties: {
          modal: {
            type: Type.STRING,
            description:
              'One of: search, help, quick-capture, templates, import, history, comments, updates.',
          },
        },
        required: ['modal'],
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
      name: 'create_project',
      description:
        'Creates a new typed Folio Project with status, owner, outcome, next action, and optional starter Markdown, then opens it.',
      ...nonBlocking,
      parameters: {
        type: Type.OBJECT,
        properties: {
          title: {
            type: Type.STRING,
            description: 'Title of the new project.',
          },
          status: {
            type: Type.STRING,
            description: 'Project status (e.g. "Active", "Planning", "In Progress").',
          },
          owner: {
            type: Type.STRING,
            description: 'Project owner name.',
          },
          outcome: {
            type: Type.STRING,
            description: 'Target outcome or goal statement.',
          },
          nextAction: {
            type: Type.STRING,
            description: 'Immediate next concrete engineering or operational step.',
          },
          icon: {
            type: Type.STRING,
            description: 'Optional emoji icon (default "🚀").',
          },
          initialMarkdown: {
            type: Type.STRING,
            description: 'Optional starter Markdown body (tasks, headings, notes).',
          },
        },
        required: ['title'],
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
          parentId: {
            type: Type.STRING,
            description: 'Optional parent page/project ID.',
          },
          icon: {
            type: Type.STRING,
            description: 'Optional emoji icon.',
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
      name: 'update_page_properties',
      description:
        'Updates a consented page or project properties: rename title, change icon, favorite/unfavorite, update status/owner/outcome/nextAction, or move/restore a single page in Trash.',
      ...nonBlocking,
      parameters: {
        type: Type.OBJECT,
        properties: {
          pageId: {
            type: Type.STRING,
            description: 'Target pageId (defaults to currently open page if omitted).',
          },
          pageQuery: {
            type: Type.STRING,
            description: 'Optional title keywords to match a page if pageId is omitted.',
          },
          title: {
            type: Type.STRING,
            description: 'New title for the page/project.',
          },
          icon: {
            type: Type.STRING,
            description: 'New emoji icon.',
          },
          favorite: {
            type: Type.BOOLEAN,
            description: 'Pin/unpin page in Favorites.',
          },
          moveToTrash: {
            type: Type.BOOLEAN,
            description: 'Move this single page to Trash (recoverable via Undo/Trash).',
          },
          restoreFromTrash: {
            type: Type.BOOLEAN,
            description: 'Restore a trashed page.',
          },
          status: {
            type: Type.STRING,
            description: 'Updated project/object status.',
          },
          owner: {
            type: Type.STRING,
            description: 'Updated owner.',
          },
          outcome: {
            type: Type.STRING,
            description: 'Updated outcome summary.',
          },
          nextAction: {
            type: Type.STRING,
            description: 'Updated next step.',
          },
        },
      },
    },
    {
      name: 'append_block',
      description:
        'Appends a new content block (paragraph, todo, h1, h2, h3, bullet, numbered, quote, callout, code, or divider) to the open page or a specified pageId.',
      ...nonBlocking,
      parameters: {
        type: Type.OBJECT,
        properties: {
          blockType: {
            type: Type.STRING,
            description:
              'One of: paragraph, todo, h1, h2, h3, bullet, numbered, quote, callout, code, divider.',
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
      name: 'toggle_todo_item',
      description:
        'Checks off or unchecks a matching to-do item on a project or page.',
      ...nonBlocking,
      parameters: {
        type: Type.OBJECT,
        properties: {
          todoQuery: {
            type: Type.STRING,
            description: 'Text or keywords matching the to-do item to check/uncheck.',
          },
          checked: {
            type: Type.BOOLEAN,
            description: 'True to mark completed, false to mark open (defaults to true).',
          },
          pageId: {
            type: Type.STRING,
            description: 'Optional pageId containing the to-do.',
          },
        },
        required: ['todoQuery'],
      },
    },
    {
      name: 'add_database_row',
      description: 'Adds a new task or item row to a Folio database.',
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
      name: 'update_database_row',
      description: 'Updates the status or title of an existing row in a Folio database.',
      ...nonBlocking,
      parameters: {
        type: Type.OBJECT,
        properties: {
          rowQuery: {
            type: Type.STRING,
            description: 'Title keywords of the database row to update.',
          },
          status: {
            type: Type.STRING,
            description: 'New status value (e.g. "Done", "In Progress", "Blocked").',
          },
          title: {
            type: Type.STRING,
            description: 'Optional updated row title.',
          },
          pageId: {
            type: Type.STRING,
            description: 'Optional database pageId.',
          },
        },
        required: ['rowQuery'],
      },
    },
    {
      name: 'switch_database_view',
      description:
        'Switches the layout of a Folio database (table, board, list, calendar, timeline, gallery, or form) or toggles spatial canvas mode on a page.',
      ...nonBlocking,
      parameters: {
        type: Type.OBJECT,
        properties: {
          layout: {
            type: Type.STRING,
            description: 'One of: table, board, list, calendar, timeline, gallery, form.',
          },
          canvasMode: {
            type: Type.BOOLEAN,
            description: 'Optional boolean to enable/disable infinite spatial canvas mode.',
          },
          pageId: {
            type: Type.STRING,
            description: 'Optional target pageId.',
          },
        },
      },
    },
    {
      name: 'build_mind_map',
      description:
        'Converts an existing Folio page/database into an AFFiNE-style Edgeless Mind Map OR creates a brand-new Edgeless Mind Map page from a Markdown outline ($0 extra layout cost).',
      ...nonBlocking,
      parameters: {
        type: Type.OBJECT,
        properties: {
          pageId: {
            type: Type.STRING,
            description: 'Optional target pageId to convert into an Edgeless Mind Map.',
          },
          pageQuery: {
            type: Type.STRING,
            description: 'Optional page/project title query to convert (use "active" for the currently open page).',
          },
          title: {
            type: Type.STRING,
            description: 'Title when creating a brand-new Edgeless Mind Map page.',
          },
          outlineMarkdown: {
            type: Type.STRING,
            description: 'Optional Markdown outline (#/##/### headings, - bullets, - [ ] tasks) to compile into Mind Map branches.',
          },
          mindMapDirection: {
            type: Type.STRING,
            description: 'Either "LR" (horizontal branches, default) or "TB" (top-down hierarchy).',
          },
        },
      },
    },
    {
      name: 'quick_capture',
      description:
        'Captures a quick note, todo, or link directly into Daily Inbox, Today Daily Note, or a project.',
      ...nonBlocking,
      parameters: {
        type: Type.OBJECT,
        properties: {
          content: {
            type: Type.STRING,
            description: 'Text to capture.',
          },
          captureMode: {
            type: Type.STRING,
            description: 'One of: note, todo, link.',
          },
          destination: {
            type: Type.STRING,
            description: 'Target destination: "inbox", "daily_today", or "project:<pageId>".',
          },
        },
        required: ['content'],
      },
    },
    {
      name: 'dispatch_agent_handoff',
      description:
        'Posts a structured task handoff or issue thread onto the Folio Agent Board for downstream engineering agents.',
      ...nonBlocking,
      parameters: {
        type: Type.OBJECT,
        properties: {
          handoffTitle: {
            type: Type.STRING,
            description: 'Short title for the Agent Board thread.',
          },
          handoffBody: {
            type: Type.STRING,
            description: 'Markdown specification or instructions for the handoff.',
          },
          priority: {
            type: Type.STRING,
            description: 'One of: low, medium, high.',
          },
        },
        required: ['handoffTitle', 'handoffBody'],
      },
    },
    {
      name: 'undo_redo_workspace',
      description: 'Triggers Folio workspace Undo or Redo.',
      ...nonBlocking,
      parameters: {
        type: Type.OBJECT,
        properties: {
          direction: {
            type: Type.STRING,
            description: 'Either "undo" or "redo".',
          },
        },
        required: ['direction'],
      },
    },
    {
      name: 'get_workspace_executive_summary',
      description:
        'Retrieves the live whole-workspace executive rollup (all projects, tasks, blockers, databases, specs, and visual Day/Night + Aero Glass telemetry).',
      ...nonBlocking,
      parameters: {
        type: Type.OBJECT,
        properties: {
          includeDetails: {
            type: Type.BOOLEAN,
            description: 'Set true to include full project and doc details.',
          },
        },
      },
    },
    {
      name: 'save_memory',
      description:
        'Saves an important fact, user mod/project, preference, or architectural decision into Always-On cross-session SQL memory.',
      ...nonBlocking,
      parameters: {
        type: Type.OBJECT,
        properties: {
          category: {
            type: Type.STRING,
            description: 'One of: identity, preference, project, decision, episodic, fact.',
          },
          memoryKey: {
            type: Type.STRING,
            description: 'Short snake_case identifier for this memory (e.g. "mod_ai_live").',
          },
          content: {
            type: Type.STRING,
            description: 'Concise factual statement to remember across sessions.',
          },
          pinned: {
            type: Type.BOOLEAN,
            description: 'Set true for critical identity, active mods/projects, or workflow rules.',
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
    {
      name: 'schedule_today_block',
      description:
        'Schedules a time-blocked deep-work focus block onto the Home Today Timeline (Sunsama-style daily planner).',
      ...nonBlocking,
      parameters: {
        type: Type.OBJECT,
        properties: {
          title: {
            type: Type.STRING,
            description: 'Focus task or deliverable title to schedule today.',
          },
          durationMinutes: {
            type: Type.NUMBER,
            description: 'Duration in minutes (30, 45, 60, 90, or 120). Defaults to 60.',
          },
          startHour: {
            type: Type.NUMBER,
            description: 'Optional preferred 24-hour start time (e.g. 14 for 2:00 PM).',
          },
        },
        required: ['title'],
      },
    },
    {
      name: 'complete_today_block',
      description:
        'Marks a scheduled focus block on the Home Today Timeline complete (or reopens it) and syncs completion back to its linked project page or board.',
      ...nonBlocking,
      parameters: {
        type: Type.OBJECT,
        properties: {
          title: {
            type: Type.STRING,
            description: 'Title or partial match of the scheduled Today focus block.',
          },
          checked: {
            type: Type.BOOLEAN,
            description: 'True to mark complete (default), false to reopen.',
          },
        },
        required: ['title'],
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
  environmentTelemetry?: JarvisEnvironmentTelemetry | null;
  privateVaultTitles?: string[];
}

/**
 * Background Always-On LLM Memory Distiller:
 * Extracts subtle durable cross-session facts, external mods/tools, preferences, or project decisions
 * after a turn completes without adding latency to the user's spoken reply.
 */
async function distillAndPersistTurnMemoriesAsync(
  prisma: PrismaClient,
  workspaceId: string,
  sessionId: string,
  userMessage: string,
  assistantReply: string
): Promise<void> {
  if (userMessage.length < 28) return;
  const geminiRes = getServerGeminiClient();
  if (!geminiRes.ok) return;

  try {
    const resp = await geminiRes.ai.models.generateContent({
      model: JARVIS_MODELS.reasoning,
      contents: `Analyze this user message and assistant reply. Extract ONLY genuinely durable cross-session facts about the user's projects, mods, external tools/services, architecture decisions, or personal preferences (0 to 2 items max; return an empty array for routine navigation/status questions).\n\nUSER: ${userMessage.slice(0, 1200)}\nASSISTANT: ${assistantReply.slice(0, 800)}`,
      config: {
        thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
        responseMimeType: 'application/json',
        responseSchema: {
          type: Type.ARRAY,
          items: {
            type: Type.OBJECT,
            properties: {
              category: {
                type: Type.STRING,
                description: 'One of: preference, project, decision, fact.',
              },
              memoryKey: {
                type: Type.STRING,
                description: 'Concise snake_case key, e.g. "mod_ai_live" or "preferred_lighting".',
              },
              content: {
                type: Type.STRING,
                description: 'Single clear factual sentence.',
              },
              pinned: {
                type: Type.BOOLEAN,
                description: 'True if core project/mod or enduring user rule.',
              },
            },
            required: ['category', 'memoryKey', 'content'],
          },
        },
      },
    });
    const parsed = JSON.parse((resp.text ?? '[]').trim()) as unknown;
    if (!Array.isArray(parsed)) return;
    const allowedCats = new Set(['preference', 'project', 'decision', 'fact', 'identity']);
    for (const raw of parsed.slice(0, 2)) {
      if (!raw || typeof raw !== 'object') continue;
      const rec = raw as Record<string, unknown>;
      const key = typeof rec.memoryKey === 'string' ? rec.memoryKey.trim() : '';
      const content = typeof rec.content === 'string' ? rec.content.trim() : '';
      const cat =
        typeof rec.category === 'string' && allowedCats.has(rec.category)
          ? (rec.category as JarvisMemoryRecord['category'])
          : 'fact';
      if (key.length >= 3 && content.length >= 8) {
        await upsertJarvisMemory(prisma, {
          workspaceId,
          category: cat,
          memoryKey: key,
          content,
          importance: rec.pinned ? 5 : 4,
          pinned: Boolean(rec.pinned),
          sourceSessionId: sessionId,
        });
      }
    }
  } catch {
    // Non-blocking background memory distillation ignores transient upstream errors
  }
}

/**
 * Executes a full Claude Code-spec + Player2-command-bus compiled turn:
 * 1. Deterministic security boundary firewall (`evaluateJarvisSecurityBoundary`)
 * 2. Synchronous Always-On memory extraction + spoken identity updates + hybrid RAG retrieval
 * 3. Omniscient Prompt Compiler (`compileJarvisPrompt`) with live Day/Night + Aero Glass + Workspace Rollup
 * 4. `gemini-4-hydrogen` tool-calling loop executing SQL mutations & emitting validated UI `clientActions`
 * 5. Turn persistence + rolling context compaction + async post-turn memory distillation
 */
export async function runJarvisTurn(
  prisma: PrismaClient,
  input: RunJarvisTurnInput
): Promise<
  | {
      ok: true;
      sessionId: string;
      reply: string;
      blockedBySecurityPolicy?: boolean;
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

  let persona = await ensureJarvisPersonaAndSeedMemory(prisma, workspaceId);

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

  // 2. Hard Deterministic Security Boundary Firewall (blocks E2EE vault, credentials, API secrets, wipes, scripts)
  const securityVerdict = evaluateJarvisSecurityBoundary(
    userMessage,
    input.privateVaultTitles && input.privateVaultTitles.length > 0
      ? input.privateVaultTitles
      : ['Personal Security Vault']
  );
  if (!securityVerdict.allowed) {
    const refusalText =
      securityVerdict.safeRefusalReply ||
      "I can't touch E2EE Vault credentials, account passwords, server secrets, or destructive workspace wipes.";
    const uTok = estimateTokens(userMessage);
    const aTok = estimateTokens(refusalText);
    await runJarvisWrite(async () => {
      await prisma.jarvisTurn.create({
        data: {
          sessionId,
          role: 'user',
          modality: input.modality || 'text',
          content: userMessage,
          tokenEstimate: uTok,
        },
      });
      await prisma.jarvisTurn.create({
        data: {
          sessionId,
          role: 'assistant',
          modality: input.modality || 'text',
          content: refusalText,
          toolCallsJson: '[]',
          citationsJson: '[]',
          tokenEstimate: aTok,
        },
      });
      await prisma.jarvisSession.update({
        where: { id: sessionId },
        data: { tokenEstimate: { increment: uTok + aTok } },
      });
    });
    const memRows = await prisma.jarvisMemoryItem.findMany({
      where: { workspaceId },
      orderBy: [{ pinned: 'desc' }, { importance: 'desc' }, { updatedAt: 'desc' }],
      take: 40,
    });
    return {
      ok: true,
      sessionId,
      reply: refusalText,
      blockedBySecurityPolicy: true,
      persona,
      clientActions: [],
      citations: [],
      tokenBreakdown: {
        identityTokens: 0,
        memoryTokens: 0,
        workspaceTokens: 0,
        ragTokens: 0,
        compactionTokens: 0,
        recentTurnsTokens: uTok + aTok,
        totalTokens: uTok + aTok,
        budgetTokens: 12000,
        utilizationPct: 1,
      },
      compacted: false,
      memories: memRows.map((m) => ({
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

  const quota = checkAndRecordJarvisQuota(input.userEmail, 0);
  if (!quota.allowed) {
    return { ok: false, status: 429, error: quota.reason || 'Rate limit exceeded.' };
  }

  const geminiRes = getServerGeminiClient();
  if (!geminiRes.ok) {
    return { ok: false, status: geminiRes.status, error: geminiRes.error };
  }

  const clientActions: JarvisClientAction[] = [];

  // 3. Synchronous Always-On Memory Extraction (captures mods like AI Live + Player Two, preferences, rules)
  const autoExtractedMemories = extractAlwaysOnMemoriesFromUtterance(userMessage);
  for (const mem of autoExtractedMemories) {
    await upsertJarvisMemory(prisma, {
      workspaceId,
      category: mem.category,
      memoryKey: mem.memoryKey,
      content: mem.content,
      importance: mem.importance,
      pinned: mem.pinned,
      sourceSessionId: sessionId,
    });
  }
  if (input.environmentTelemetry) {
    await upsertJarvisMemory(prisma, {
      workspaceId,
      category: 'episodic',
      memoryKey: 'last_visual_environment',
      content: `Workspace lighting is ${input.environmentTelemetry.themeMode === 'day' ? 'Daytime (Light)' : 'Nighttime (Dark)'} with Aero Glass ${input.environmentTelemetry.aeroGlassEnabled ? `ON (${input.environmentTelemetry.aeroVariant})` : 'OFF (solid panels)'}.`,
      importance: 2,
      pinned: false,
      sourceSessionId: sessionId,
    });
  }

  // 4. Deterministic identity fast-path (so "Your name is Jarvis" updates SQL immediately before/with LLM)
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

  // 5. Sync consented semantic index (await on cold empty DB; 60s-throttled background delta sync thereafter)
  const existingChunkCount = await prisma.jarvisEmbeddingChunk.count({
    where: { workspaceId },
  });
  if (existingChunkCount === 0) {
    lastBackgroundIndexSyncAt = Date.now();
    await syncJarvisSemanticIndex(prisma, workspaceId);
  } else if (autoExtractedMemories.length > 0 || Date.now() - lastBackgroundIndexSyncAt > 60_000) {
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

  // 6. Run Omniscient Prompt Compiler
  const compiled = compileJarvisPrompt({
    persona,
    memories,
    activeView: input.activeView || 'home',
    activePage: activePageDigest,
    workspaceEntities: entities,
    environmentTelemetry: input.environmentTelemetry ?? null,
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
        } else if (call.name === 'get_workspace_executive_summary') {
          toolResult = {
            ok: true,
            executiveSummary: formatOmniscientWorkspaceTelemetry(
              entities,
              input.environmentTelemetry ?? null
            ),
          };
        } else if (call.name === 'update_page_properties') {
          const explicitId = typeof args.pageId === 'string' ? args.pageId.trim() : '';
          const queryStr = typeof args.pageQuery === 'string' ? args.pageQuery.trim() : '';
          const resolvedPage =
            entities.find((e) => e.id === explicitId) ??
            (queryStr ? resolveWorkspaceTargetEntity(queryStr, entities) : null) ??
            activePageDigest;
          const valid = validateJarvisClientAction({
            type: 'update_page_properties',
            ...args,
            pageId: resolvedPage?.id || explicitId || undefined,
          });
          if (valid.ok) {
            clientActions.push(valid.action);
            toolResult = {
              ok: true,
              updatedPageId: valid.action.pageId || 'active',
              queuedAction: valid.action,
            };
          } else {
            toolResult = { ok: false, error: valid.error };
          }
        } else if (call.name === 'build_mind_map') {
          const explicitId = typeof args.pageId === 'string' ? args.pageId.trim() : '';
          const queryStr = typeof args.pageQuery === 'string' ? args.pageQuery.trim() : '';
          const hasNewOutline =
            typeof args.outlineMarkdown === 'string' && args.outlineMarkdown.trim().length > 0;
          const resolvedPage =
            entities.find((e) => e.id === explicitId) ??
            (queryStr && queryStr.toLowerCase() !== 'active'
              ? resolveWorkspaceTargetEntity(queryStr, entities)
              : null) ??
            (!hasNewOutline ? activePageDigest : null);
          const valid = validateJarvisClientAction({
            type: 'build_mind_map',
            ...args,
            pageId: resolvedPage?.id || explicitId || undefined,
            pageQuery: queryStr || (resolvedPage ? undefined : 'active'),
          });
          if (valid.ok) {
            clientActions.push(valid.action);
            toolResult = {
              ok: true,
              targetPageId: valid.action.pageId || (hasNewOutline ? 'new_edgeless_page' : 'active'),
              queuedAction: valid.action,
            };
          } else {
            toolResult = { ok: false, error: valid.error };
          }
        } else {
          // Direct Player2-style UI & workspace command tools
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

  // 7. Persist both turns into SQLite & update session title if still generic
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

  // 8. Kick off non-blocking Always-On LLM fact distillation for subtle cross-session facts
  if (autoExtractedMemories.length === 0) {
    void distillAndPersistTurnMemoriesAsync(
      prisma,
      workspaceId,
      sessionId,
      userMessage,
      finalReplyText
    );
  }

  // 9. Auto-compact if session crossed threshold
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

const reactiveCooldownMap = new Map<string, number>();

/**
 * Generates a natural, 1-sentence reactive spoken remark when the user changes Folio's live
 * environment (e.g. toggling Daytime / Nighttime or Aero Glass), coalesced with a per-user cooldown.
 */
export async function runJarvisReactiveEvent(
  prisma: PrismaClient,
  input: {
    workspaceId?: string;
    sessionId?: string;
    userEmail: string;
    eventType: 'theme_changed' | 'glass_changed' | 'appearance_changed';
    humanSummary: string;
    fallbackComment: string;
    activeView?: string;
    environmentTelemetry?: JarvisEnvironmentTelemetry | null;
  }
): Promise<{
  ok: true;
  throttled: boolean;
  comment: string;
  voiceName: JarvisVoiceName;
}> {
  const workspaceId = input.workspaceId || 'default';
  const persona = await ensureJarvisPersonaAndSeedMemory(prisma, workspaceId);

  if (input.environmentTelemetry) {
    await upsertJarvisMemory(prisma, {
      workspaceId,
      category: 'episodic',
      memoryKey: 'last_visual_environment',
      content: `Workspace lighting is ${input.environmentTelemetry.themeMode === 'day' ? 'Daytime (Light)' : 'Nighttime (Dark)'} with Aero Glass ${input.environmentTelemetry.aeroGlassEnabled ? `ON (${input.environmentTelemetry.aeroVariant})` : 'OFF (solid panels)'}.`,
      importance: 2,
      pinned: false,
      sourceSessionId: input.sessionId || null,
    });
  }

  const now = Date.now();
  const prevAt = reactiveCooldownMap.get(input.userEmail) ?? 0;
  if (now - prevAt < 2800) {
    return {
      ok: true,
      throttled: true,
      comment: input.fallbackComment,
      voiceName: persona.voiceName,
    };
  }
  reactiveCooldownMap.set(input.userEmail, now);

  let comment = input.fallbackComment;
  const quota = checkAndRecordJarvisQuota(input.userEmail, 0);
  const geminiRes = getServerGeminiClient();

  if (quota.allowed && geminiRes.ok) {
    try {
      const resp = await geminiRes.ai.models.generateContent({
        model: JARVIS_MODELS.reasoning,
        contents: `Live UI Event inside Folio (current view: ${input.activeView || 'workspace'}): ${input.humanSummary}\n\nRespond as ${persona.agentName} speaking aloud to ${persona.userName} in ONE short, natural, observational sentence (max 20 words) noticing the visual change (e.g. noticing Daytime vs Nighttime or Aero Glass). No markdown, no quotes.`,
        config: {
          thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
          systemInstruction: `You are ${persona.agentName}, ${persona.userName}'s observant Jarvis-style partner inside Folio. Be warm, crisp, and understated—never robotic or verbose.`,
        },
      });
      const candidate = (resp.text ?? '').replace(/\s+/g, ' ').replace(/^["']|["']$/g, '').trim();
      if (candidate.length >= 6 && candidate.length <= 200) {
        comment = candidate;
      }
      checkAndRecordJarvisQuota(input.userEmail, estimateTokens(comment) + 45);
    } catch {
      comment = input.fallbackComment;
    }
  }

  return {
    ok: true,
    throttled: false,
    comment,
    voiceName: persona.voiceName,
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
  let liveEnvironmentTelemetry: JarvisEnvironmentTelemetry | null = null;
  let userTranscriptBuffer = '';
  let modelTranscriptBuffer = '';
  let liveSessionClosed = false;

  const memorySummary = memories
    .map((m) => `- [${m.category}] ${m.memoryKey}: ${m.content}`)
    .join('\n');

  const systemInstruction = [
    `You are ${persona.agentName}, a hyper-aware Jarvis-style real-time voice & Player2-style direct execution agent inside Folio.`,
    `Address the user as ${persona.userName}. Keep spoken responses crisp, natural, and helpful.`,
    `You know Folio's live visual state (Daytime vs Nighttime, Aero Glass vs solid panels) and every active project, database, and spec—call get_workspace_executive_summary anytime you need the full live workspace rollup, and call set_ui_preferences, navigate_view, open_project, create_project, toggle_todo_item, or other tools to execute commands directly.`,
    `Never touch private E2EE Security Vault keys/pages, account passwords, or permanent bulk wipes.`,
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
            } else if (call.name === 'get_workspace_executive_summary') {
              resultPayload = {
                ok: true,
                executiveSummary: formatOmniscientWorkspaceTelemetry(
                  workspaceEntities,
                  liveEnvironmentTelemetry
                ),
              };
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

        // Persist completed live turn transcripts + Always-On memories into SQLite session
        if (content?.turnComplete && activeSessionId) {
          const uText = userTranscriptBuffer.trim();
          const mText = modelTranscriptBuffer.trim();
          userTranscriptBuffer = '';
          modelTranscriptBuffer = '';
          if (uText || mText) {
            const sid = activeSessionId;
            if (uText) {
              for (const mem of extractAlwaysOnMemoriesFromUtterance(uText)) {
                void upsertJarvisMemory(prisma, {
                  workspaceId,
                  category: mem.category,
                  memoryKey: mem.memoryKey,
                  content: mem.content,
                  importance: mem.importance,
                  pinned: mem.pinned,
                  sourceSessionId: sid,
                }).catch(() => {});
              }
            }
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
      if (msg.type === 'init_context' || msg.type === 'update_context') {
        if (typeof msg.sessionId === 'string' && msg.sessionId.trim()) {
          activeSessionId = msg.sessionId.trim();
        }
        if (Array.isArray(msg.workspaceEntities)) {
          workspaceEntities = msg.workspaceEntities as JarvisWorkspaceEntityDigest[];
        }
        if (msg.environmentTelemetry && typeof msg.environmentTelemetry === 'object') {
          liveEnvironmentTelemetry = msg.environmentTelemetry as JarvisEnvironmentTelemetry;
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

/**
 * Granola-style Meeting Listener & Action Extractor (`gemini-4-hydrogen` with `gemini-3.1-flash-lite` failover).
 * Merges rough jotted notes with captured speech transcript into an executive summary, locked decisions,
 * and concrete follow-up action items ready for Folio projects and Today time-blocking.
 */
export async function synthesizeMeetingNotesWithGemini(
  userEmail: string,
  rawInput: MeetingSynthesisInput
): Promise<
  | { ok: true; synthesis: MeetingSynthesisResult }
  | { ok: false; status: number; error: string }
> {
  const validated = validateMeetingSynthesisInput(rawInput);
  if (!validated.ok) {
    return { ok: false, status: 400, error: validated.error };
  }

  const quota = checkAndRecordJarvisQuota(userEmail, 0);
  if (!quota.allowed) {
    return { ok: false, status: 429, error: quota.reason || 'Rate limit exceeded.' };
  }

  const geminiRes = getServerGeminiClient();
  if (!geminiRes.ok) {
    return { ok: false, status: geminiRes.status, error: geminiRes.error };
  }

  const responseSchema = {
    type: Type.OBJECT,
    properties: {
      title: {
        type: Type.STRING,
        description: 'Clear, natural meeting title in plain English.',
      },
      executiveSummary: {
        type: Type.STRING,
        description: 'Concise 2-3 sentence summary of what was discussed and agreed.',
      },
      keyDecisions: {
        type: Type.ARRAY,
        items: { type: Type.STRING },
        description: 'Concrete decisions or agreements reached during the meeting.',
      },
      keyTakeaways: {
        type: Type.ARRAY,
        items: { type: Type.STRING },
        description: 'Important context, constraints, or numbers mentioned.',
      },
      actionItems: {
        type: Type.ARRAY,
        items: {
          type: Type.OBJECT,
          properties: {
            title: {
              type: Type.STRING,
              description: 'Actionable task starting with a clear verb.',
            },
            owner: {
              type: Type.STRING,
              description: 'Person responsible (e.g. Alex, Client, Team).',
            },
            dueHint: {
              type: Type.STRING,
              description: 'Plain-English deadline or timeframe (e.g. Thursday 3 PM, Friday).',
            },
            durationMinutes: {
              type: Type.INTEGER,
              description: 'Estimated focus block duration in minutes (15, 30, 45, 60, or 90).',
            },
            priority: {
              type: Type.STRING,
              description: 'Priority level: Urgent, High, Medium, or Low.',
            },
          },
          required: ['title', 'owner', 'dueHint', 'durationMinutes', 'priority'],
        },
        description: 'Concrete follow-up action items promised during the meeting.',
      },
    },
    required: ['title', 'executiveSummary', 'keyDecisions', 'keyTakeaways', 'actionItems'],
  };

  const promptText = [
    `Meeting title hint: ${validated.meetingTitle}`,
    validated.projectName ? `Project context: ${validated.projectName}` : '',
    validated.roughNotes ? `User's rough jotted notes:\n${validated.roughNotes}` : '',
    validated.transcript ? `Captured call/meeting transcript:\n${validated.transcript}` : '',
  ]
    .filter(Boolean)
    .join('\n\n');

  const systemInstruction =
    'You are an executive meeting synthesizer like Granola. Combine the user’s rough jotted notes with the spoken transcript into a calm, accurate, plain-English summary, locked decisions, and concrete follow-up action items. Never invent facts that were not mentioned.';

  const callModel = async (modelName: string): Promise<GenerateContentResponse> => {
    return geminiRes.ai.models.generateContent({
      model: modelName,
      contents: promptText,
      config: {
        systemInstruction,
        responseMimeType: 'application/json',
        responseSchema,
        ...(modelName === JARVIS_MODELS.reasoning
          ? { thinkingConfig: { thinkingLevel: ThinkingLevel.LOW } }
          : {}),
      },
    });
  };

  try {
    let response: GenerateContentResponse;
    try {
      response = await callModel(JARVIS_MODELS.reasoning);
    } catch (primaryErr) {
      const msg = primaryErr instanceof Error ? primaryErr.message : String(primaryErr);
      if (/429|503|UNAVAILABLE|RESOURCE_EXHAUSTED/i.test(msg)) {
        response = await callModel(JARVIS_MODELS.reasoningFallback);
      } else {
        throw primaryErr;
      }
    }

    const rawText = (response.text ?? '{}').trim();
    const parsed = JSON.parse(rawText) as unknown;
    const synthesis = normalizeMeetingSynthesisPayload(parsed, validated.meetingTitle);
    checkAndRecordJarvisQuota(
      userEmail,
      estimateTokens(promptText) + estimateTokens(rawText) + 80
    );
    return { ok: true, synthesis };
  } catch (err) {
    const formatted = formatGeminiApiError(err);
    return { ok: false, status: formatted.status, error: formatted.message };
  }
}

/**
 * "Start Fresh with Jarvis" 30-second workspace builder (`gemini-4-hydrogen` + `ThinkingLevel.LOW`
 * with `gemini-3.1-flash-lite` failover). Turns two plain-English answers into clean projects,
 * actionable tasks, a shareable intake board title, and protected Today focus blocks.
 */
export async function generateStartFreshWorkspacePlanWithGemini(
  userEmail: string,
  rawBody: Record<string, unknown>
): Promise<
  | { ok: true; plan: StartFreshWorkspacePlan }
  | { ok: false; status: number; error: string }
> {
  const validated = validateStartFreshInput(rawBody);
  if (!validated.ok) {
    return { ok: false, status: 400, error: validated.error };
  }

  const quota = checkAndRecordJarvisQuota(userEmail, 0);
  if (!quota.allowed) {
    return { ok: false, status: 429, error: quota.reason || 'Rate limit exceeded.' };
  }

  const geminiRes = getServerGeminiClient();
  if (!geminiRes.ok) {
    return { ok: false, status: geminiRes.status, error: geminiRes.error };
  }

  const responseSchema = {
    type: Type.OBJECT,
    properties: {
      welcomeHeadline: {
        type: Type.STRING,
        description: 'Warm, plain-English headline welcoming the user to their clean workspace.',
      },
      jarvisSpokenSummary: {
        type: Type.STRING,
        description: 'Conversational 1-2 sentence spoken confirmation from Jarvis.',
      },
      intakeBoardTitle: {
        type: Type.STRING,
        description: 'Plain-English title for a shareable intake board matching their work.',
      },
      projects: {
        type: Type.ARRAY,
        items: {
          type: Type.OBJECT,
          properties: {
            title: { type: Type.STRING },
            icon: { type: Type.STRING },
            outcome: { type: Type.STRING },
            nextAction: { type: Type.STRING },
            tasks: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {
                  title: { type: Type.STRING },
                  priority: { type: Type.STRING },
                  durationMinutes: { type: Type.INTEGER },
                },
                required: ['title', 'priority', 'durationMinutes'],
              },
            },
          },
          required: ['title', 'icon', 'outcome', 'nextAction', 'tasks'],
        },
      },
      todayFocusBlocks: {
        type: Type.ARRAY,
        items: {
          type: Type.OBJECT,
          properties: {
            title: { type: Type.STRING },
            projectTitle: { type: Type.STRING },
            startMinutes: { type: Type.INTEGER },
            durationMinutes: { type: Type.INTEGER },
            priority: { type: Type.STRING },
          },
          required: ['title', 'projectTitle', 'startMinutes', 'durationMinutes', 'priority'],
        },
      },
    },
    required: [
      'welcomeHeadline',
      'jarvisSpokenSummary',
      'intakeBoardTitle',
      'projects',
      'todayFocusBlocks',
    ],
  };

  const promptText = [
    `Workspace persona style: ${validated.input.personaId}`,
    `User's 1-2 main projects right now: ${validated.input.projectsAnswer}`,
    `#1 thing to move forward today: ${
      validated.input.todayFocusAnswer || 'Pick the single highest-impact first step.'
    }`,
  ].join('\n');

  const systemInstruction =
    'You are Jarvis setting up a brand-new, calm, clutter-free workspace in 30 seconds. Use warm, everyday plain English (zero developer jargon unless persona is software). Create 1 or 2 focused projects based strictly on what the user shared, 2-3 clear tasks per project, a single emoji character for each project icon (e.g. 💼, 🏠, 🎬, 🚀), a matching intake board title, and 2 realistic Today focus blocks (startMinutes between 540 and 960).';

  const callModelWithTimeout = async (
    modelName: string,
    timeoutMs: number
  ): Promise<GenerateContentResponse> => {
    return Promise.race([
      geminiRes.ai.models.generateContent({
        model: modelName,
        contents: promptText,
        config: {
          systemInstruction,
          responseMimeType: 'application/json',
          responseSchema,
          ...(modelName === JARVIS_MODELS.reasoning
            ? { thinkingConfig: { thinkingLevel: ThinkingLevel.LOW } }
            : {}),
        },
      }),
      new Promise<never>((_, reject) =>
        setTimeout(() => reject(new Error(`Model ${modelName} timed out after ${timeoutMs}ms`)), timeoutMs)
      ),
    ]);
  };

  try {
    let response: GenerateContentResponse;
    try {
      response = await callModelWithTimeout(JARVIS_MODELS.reasoning, 9000);
    } catch {
      response = await callModelWithTimeout(JARVIS_MODELS.reasoningFallback, 9000);
    }

    const rawText = (response.text ?? '{}').trim();
    const parsed = JSON.parse(rawText) as Record<string, unknown>;
    const plan = normalizeStartFreshPlan(parsed, validated.input);
    checkAndRecordJarvisQuota(
      userEmail,
      estimateTokens(promptText) + estimateTokens(rawText) + 80
    );
    return { ok: true, plan };
  } catch {
    return {
      ok: true,
      plan: buildDeterministicStartFreshPlan(validated.input),
    };
  }
}

