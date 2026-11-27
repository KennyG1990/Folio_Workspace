import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { ThinkingLevel, Type } from '@google/genai';
import type {
  FlowchartEdgeSpec,
  FlowchartNodeSpec,
  ProposalEstimateBlockConfig,
  ProposalSignatureReceipt,
} from '../types/notion';
import { containsUnsafeScheme, sanitizePlainInput } from '../lib/saasSuiteEngine';
import {
  normalizeGeneratedFlowchartPayload,
  sanitizeClientPortalPublishInput,
  sanitizeProposalConfigInput,
  validateClientPortalGuestResponse,
  validateGuestProposalSignInput,
  type ClientPortalGuestFeedbackItem,
  type SanitizedClientPortalSnapshot,
} from '../lib/clientsAndFlowchartEngine';
import {
  checkAndRecordJarvisQuota,
  formatGeminiApiError,
  getServerGeminiClient,
  JARVIS_MODELS,
} from './jarvisEngine';
import { listOwnedFormsAndBookingProfiles } from './saasSuiteStore';

// ============================================================================
// Persisted Store Types (Proposals, Estimates & Client Portals)
// ============================================================================

export interface PublishedProposalRecord {
  token: string;
  ownerKeyHash: string;
  senderName: string;
  sourcePageId: string | null;
  sourceBlockId: string | null;
  config: Omit<ProposalEstimateBlockConfig, 'publishedToken' | 'status' | 'signatureReceipt'>;
  status: 'sent' | 'signed';
  viewCount: number;
  signatureReceipt: ProposalSignatureReceipt | null;
  createdAt: string;
  updatedAt: string;
}

export interface QueuedProposalSignEvent {
  id: string;
  token: string;
  proposalTitle: string;
  clientName: string;
  currency: ProposalEstimateBlockConfig['currency'];
  linkedProjectId: string | null;
  sourcePageId: string | null;
  sourceBlockId: string | null;
  receipt: ProposalSignatureReceipt;
  drainedAt: string | null;
}

export interface PublishedClientPortalRecord {
  token: string;
  ownerKeyHash: string;
  hostName: string;
  snapshot: SanitizedClientPortalSnapshot;
  feedbackItems: ClientPortalGuestFeedbackItem[];
  viewCount: number;
  createdAt: string;
  updatedAt: string;
}

export interface QueuedClientPortalResponseEvent {
  id: string;
  token: string;
  projectId: string;
  portalTitle: string;
  item: ClientPortalGuestFeedbackItem;
  drainedAt: string | null;
}

interface ClientsHubPersistedStore {
  version: 1;
  proposals: Record<string, PublishedProposalRecord>;
  proposalSignEvents: QueuedProposalSignEvent[];
  portals: Record<string, PublishedClientPortalRecord>;
  portalResponseEvents: QueuedClientPortalResponseEvent[];
}

const PRISMA_DIR = path.resolve(process.cwd(), 'prisma');
const STORE_PATH = path.resolve(PRISMA_DIR, 'clients-hub-store.json');

function ensureDir(): void {
  if (!fs.existsSync(PRISMA_DIR)) {
    fs.mkdirSync(PRISMA_DIR, { recursive: true });
  }
}

function defaultStore(): ClientsHubPersistedStore {
  return {
    version: 1,
    proposals: {},
    proposalSignEvents: [],
    portals: {},
    portalResponseEvents: [],
  };
}

function readStore(): ClientsHubPersistedStore {
  ensureDir();
  if (!fs.existsSync(STORE_PATH)) {
    return defaultStore();
  }
  try {
    const raw = fs.readFileSync(STORE_PATH, 'utf8');
    const parsed = JSON.parse(raw) as Partial<ClientsHubPersistedStore>;
    return {
      version: 1,
      proposals: parsed.proposals && typeof parsed.proposals === 'object' ? parsed.proposals : {},
      proposalSignEvents: Array.isArray(parsed.proposalSignEvents) ? parsed.proposalSignEvents : [],
      portals: parsed.portals && typeof parsed.portals === 'object' ? parsed.portals : {},
      portalResponseEvents: Array.isArray(parsed.portalResponseEvents)
        ? parsed.portalResponseEvents
        : [],
    };
  } catch {
    return defaultStore();
  }
}

function writeStore(data: ClientsHubPersistedStore): void {
  ensureDir();
  const tmpPath = `${STORE_PATH}.tmp-${process.pid}-${Date.now()}`;
  fs.writeFileSync(tmpPath, JSON.stringify(data, null, 2), 'utf8');
  fs.renameSync(tmpPath, STORE_PATH);
}

function hashOwnerKey(ownerKey: string): string {
  return crypto.createHash('sha256').update(ownerKey).digest('hex');
}

function verifyOwnerKey(ownerKey: string, expectedHash: string): boolean {
  if (!ownerKey || ownerKey.length < 16 || !expectedHash) return false;
  const candidate = Buffer.from(hashOwnerKey(ownerKey), 'hex');
  const expected = Buffer.from(expectedHash, 'hex');
  if (candidate.length !== expected.length) return false;
  return crypto.timingSafeEqual(candidate, expected);
}

// ============================================================================
// 1. Public Proposals & Estimates (Publish, Guest Read, Immutable Sign, Drain)
// ============================================================================

export function publishPublicProposal(params: {
  ownerKey: string;
  senderName: string;
  existingToken?: string;
  sourcePageId?: string | null;
  sourceBlockId?: string | null;
  rawConfig: Record<string, unknown>;
}):
  | { ok: true; proposal: Omit<PublishedProposalRecord, 'ownerKeyHash'> }
  | { ok: false; status: number; error: string } {
  if (!params.ownerKey || params.ownerKey.trim().length < 16) {
    return { ok: false, status: 401, error: 'Missing workspace owner verification key.' };
  }

  const sanitized = sanitizeProposalConfigInput(params.rawConfig);
  if (!sanitized.ok) {
    return { ok: false, status: 400, error: sanitized.error };
  }

  const trimmedKey = params.ownerKey.trim();
  const ownerHash = hashOwnerKey(trimmedKey);
  const store = readStore();

  let token = '';
  if (params.existingToken && /^[a-zA-Z0-9_-]{12,64}$/.test(params.existingToken)) {
    const existing = store.proposals[params.existingToken];
    if (existing) {
      if (!verifyOwnerKey(trimmedKey, existing.ownerKeyHash)) {
        return { ok: false, status: 403, error: 'Not authorized to modify this proposal.' };
      }
      if (existing.status === 'signed' || existing.signatureReceipt) {
        return {
          ok: false,
          status: 409,
          error:
            'This proposal has already been signed and locked. Create a new revision instead of altering signed terms.',
        };
      }
      token = existing.token;
    }
  }

  if (!token) {
    token = `prp_${crypto.randomBytes(12).toString('base64url')}`;
  }

  const nowIso = new Date().toISOString();
  const prev = store.proposals[token];
  const record: PublishedProposalRecord = {
    token,
    ownerKeyHash: ownerHash,
    senderName: sanitizePlainInput(params.senderName, 100) || 'Workspace Owner',
    sourcePageId: params.sourcePageId ? sanitizePlainInput(params.sourcePageId, 120) : null,
    sourceBlockId: params.sourceBlockId ? sanitizePlainInput(params.sourceBlockId, 120) : null,
    config: sanitized.config,
    status: 'sent',
    viewCount: prev?.viewCount ?? 0,
    signatureReceipt: null,
    createdAt: prev?.createdAt || nowIso,
    updatedAt: nowIso,
  };

  store.proposals[token] = record;
  writeStore(store);

  const { ownerKeyHash: _unused, ...safeRecord } = record;
  return { ok: true, proposal: safeRecord };
}

export function getPublicProposalByToken(token: string): {
  token: string;
  senderName: string;
  config: Omit<ProposalEstimateBlockConfig, 'publishedToken' | 'status' | 'signatureReceipt'>;
  status: 'sent' | 'signed';
  signatureReceipt: ProposalSignatureReceipt | null;
  updatedAt: string;
} | null {
  if (!/^[a-zA-Z0-9_-]{8,64}$/.test(token)) return null;
  const store = readStore();
  const record = store.proposals[token];
  if (!record) return null;

  record.viewCount = (record.viewCount || 0) + 1;
  writeStore(store);

  // Never expose ownerKeyHash, sourcePageId, or internal workspace identifiers
  return {
    token: record.token,
    senderName: record.senderName,
    config: record.config,
    status: record.status,
    signatureReceipt: record.signatureReceipt,
    updatedAt: record.updatedAt,
  };
}

export function signPublicProposal(
  token: string,
  rawBody: Record<string, unknown>
):
  | { ok: true; receipt: ProposalSignatureReceipt }
  | { ok: false; status: number; error: string } {
  if (!/^[a-zA-Z0-9_-]{8,64}$/.test(token)) {
    return { ok: false, status: 404, error: 'Proposal link not found.' };
  }
  const store = readStore();
  const record = store.proposals[token];
  if (!record) {
    return { ok: false, status: 404, error: 'This proposal link is no longer active.' };
  }

  if (record.status === 'signed' || record.signatureReceipt) {
    return {
      ok: false,
      status: 409,
      error: 'This proposal has already been signed and locked.',
    };
  }

  const validated = validateGuestProposalSignInput({
    rawBody,
    lineItems: record.config.lineItems,
    discountPercent: record.config.discountPercent,
    taxPercent: record.config.taxPercent,
  });
  if (!validated.ok) {
    return { ok: false, status: 400, error: validated.error };
  }

  record.status = 'signed';
  record.signatureReceipt = validated.receipt;
  record.updatedAt = validated.receipt.signedAtIso;

  store.proposalSignEvents.push({
    id: `psig_${crypto.randomBytes(10).toString('base64url')}`,
    token: record.token,
    proposalTitle: record.config.title,
    clientName: record.config.clientName,
    currency: record.config.currency,
    linkedProjectId: record.config.linkedProjectId ?? null,
    sourcePageId: record.sourcePageId,
    sourceBlockId: record.sourceBlockId,
    receipt: validated.receipt,
    drainedAt: null,
  });

  if (store.proposalSignEvents.length > 500) {
    store.proposalSignEvents = store.proposalSignEvents.slice(-500);
  }
  writeStore(store);

  return { ok: true, receipt: validated.receipt };
}

export function drainProposalSignEvents(ownerKey: string):
  | { ok: true; events: QueuedProposalSignEvent[] }
  | { ok: false; status: number; error: string } {
  if (!ownerKey || ownerKey.trim().length < 16) {
    return { ok: false, status: 401, error: 'Owner verification key required.' };
  }
  const trimmedKey = ownerKey.trim();
  const store = readStore();
  const ownedTokens = new Set(
    Object.values(store.proposals)
      .filter((p) => verifyOwnerKey(trimmedKey, p.ownerKeyHash))
      .map((p) => p.token)
  );

  if (ownedTokens.size === 0) {
    return { ok: true, events: [] };
  }

  const nowIso = new Date().toISOString();
  const drained: QueuedProposalSignEvent[] = [];
  let mutated = false;

  for (const ev of store.proposalSignEvents) {
    if (!ev.drainedAt && ownedTokens.has(ev.token)) {
      ev.drainedAt = nowIso;
      drained.push({ ...ev });
      mutated = true;
    }
  }

  if (mutated) {
    writeStore(store);
  }
  return { ok: true, events: drained };
}

// ============================================================================
// 2. 1-Click Clean Project Client Portals (Publish, Guest View, Respond, Drain)
// ============================================================================

export function publishClientPortal(params: {
  ownerKey: string;
  hostName: string;
  existingToken?: string;
  rawSnapshot: Record<string, unknown>;
}):
  | { ok: true; portal: Omit<PublishedClientPortalRecord, 'ownerKeyHash'> }
  | { ok: false; status: number; error: string } {
  if (!params.ownerKey || params.ownerKey.trim().length < 16) {
    return { ok: false, status: 401, error: 'Missing workspace owner verification key.' };
  }

  const sanitized = sanitizeClientPortalPublishInput(params.rawSnapshot);
  if (!sanitized.ok) {
    return { ok: false, status: 400, error: sanitized.error };
  }

  const trimmedKey = params.ownerKey.trim();
  const ownerHash = hashOwnerKey(trimmedKey);
  const store = readStore();

  let token = '';
  if (params.existingToken && /^[a-zA-Z0-9_-]{12,64}$/.test(params.existingToken)) {
    const existing = store.portals[params.existingToken];
    if (existing) {
      if (!verifyOwnerKey(trimmedKey, existing.ownerKeyHash)) {
        return { ok: false, status: 403, error: 'Not authorized to update this client portal.' };
      }
      token = existing.token;
    }
  }
  if (!token) {
    // Reuse existing portal for same owner + projectId if one exists
    const found = Object.values(store.portals).find(
      (p) =>
        p.snapshot.projectId === sanitized.snapshot.projectId &&
        verifyOwnerKey(trimmedKey, p.ownerKeyHash)
    );
    token = found ? found.token : `prt_${crypto.randomBytes(12).toString('base64url')}`;
  }

  const prev = store.portals[token];
  const nowIso = new Date().toISOString();

  // Preserve guest milestone approval stamps if a milestone ID was already approved on the portal
  const prevApprovedById = new Map(
    (prev?.snapshot.milestones || [])
      .filter((m) => m.approvedAtIso)
      .map((m) => [m.id, { approvedAtIso: m.approvedAtIso, approvedBy: m.approvedBy }])
  );
  const mergedMilestones = sanitized.snapshot.milestones.map((m) => {
    const priorStamp = prevApprovedById.get(m.id);
    if (priorStamp && !m.approvedAtIso) {
      return {
        ...m,
        status: 'completed' as const,
        approvedAtIso: priorStamp.approvedAtIso,
        approvedBy: priorStamp.approvedBy,
      };
    }
    return m;
  });

  const record: PublishedClientPortalRecord = {
    token,
    ownerKeyHash: ownerHash,
    hostName: sanitizePlainInput(params.hostName, 100) || 'Project Lead',
    snapshot: {
      ...sanitized.snapshot,
      milestones: mergedMilestones,
    },
    feedbackItems: prev?.feedbackItems || [],
    viewCount: prev?.viewCount ?? 0,
    createdAt: prev?.createdAt || nowIso,
    updatedAt: nowIso,
  };

  store.portals[token] = record;
  writeStore(store);

  const { ownerKeyHash: _unused, ...safePortal } = record;
  return { ok: true, portal: safePortal };
}

export function getPublicClientPortalByToken(token: string): {
  token: string;
  hostName: string;
  snapshot: Omit<SanitizedClientPortalSnapshot, 'projectId'>;
  feedbackItems: ClientPortalGuestFeedbackItem[];
  updatedAt: string;
} | null {
  if (!/^[a-zA-Z0-9_-]{8,64}$/.test(token)) return null;
  const store = readStore();
  const record = store.portals[token];
  if (!record) return null;

  record.viewCount = (record.viewCount || 0) + 1;
  writeStore(store);

  const { projectId: _internalProjectId, ...guestSafeSnapshot } = record.snapshot;
  return {
    token: record.token,
    hostName: record.hostName,
    snapshot: guestSafeSnapshot,
    feedbackItems: record.feedbackItems.slice(-30),
    updatedAt: record.updatedAt,
  };
}

export function respondToPublicClientPortal(
  token: string,
  rawBody: Record<string, unknown>
):
  | {
      ok: true;
      item: ClientPortalGuestFeedbackItem;
      snapshot: Omit<SanitizedClientPortalSnapshot, 'projectId'>;
    }
  | { ok: false; status: number; error: string } {
  if (!/^[a-zA-Z0-9_-]{8,64}$/.test(token)) {
    return { ok: false, status: 404, error: 'Client portal not found.' };
  }
  const store = readStore();
  const record = store.portals[token];
  if (!record) {
    return { ok: false, status: 404, error: 'This client portal link is no longer active.' };
  }

  const validated = validateClientPortalGuestResponse({
    rawBody,
    milestones: record.snapshot.milestones,
  });
  if (!validated.ok) {
    return { ok: false, status: 400, error: validated.error };
  }

  const nowIso = new Date().toISOString();
  if (validated.response.kind === 'approve_milestone' && validated.response.milestoneId) {
    const targetMilestone = record.snapshot.milestones.find(
      (m) => m.id === validated.response.milestoneId
    );
    if (targetMilestone?.approvedAtIso) {
      return {
        ok: false,
        status: 409,
        error: 'This milestone has already been approved.',
      };
    }
    record.snapshot.milestones = record.snapshot.milestones.map((m) =>
      m.id === validated.response.milestoneId
        ? {
            ...m,
            status: 'completed',
            approvedAtIso: nowIso,
            approvedBy: validated.response.authorName,
          }
        : m
    );
  }

  const feedbackItem: ClientPortalGuestFeedbackItem = {
    id: `pfb_${crypto.randomBytes(8).toString('base64url')}`,
    kind: validated.response.kind,
    milestoneId: validated.response.milestoneId,
    milestoneTitle: validated.response.milestoneTitle,
    authorName: validated.response.authorName,
    authorEmail: validated.response.authorEmail,
    message: validated.response.message,
    createdAtIso: nowIso,
  };

  record.feedbackItems.push(feedbackItem);
  if (record.feedbackItems.length > 100) {
    record.feedbackItems = record.feedbackItems.slice(-100);
  }
  record.updatedAt = nowIso;

  store.portalResponseEvents.push({
    id: `pev_${crypto.randomBytes(10).toString('base64url')}`,
    token: record.token,
    projectId: record.snapshot.projectId,
    portalTitle: record.snapshot.clientTitle,
    item: feedbackItem,
    drainedAt: null,
  });
  if (store.portalResponseEvents.length > 500) {
    store.portalResponseEvents = store.portalResponseEvents.slice(-500);
  }

  writeStore(store);

  const { projectId: _internalProjectId, ...guestSafeSnapshot } = record.snapshot;
  return {
    ok: true,
    item: feedbackItem,
    snapshot: guestSafeSnapshot,
  };
}

export function drainClientPortalResponses(ownerKey: string):
  | { ok: true; events: QueuedClientPortalResponseEvent[] }
  | { ok: false; status: number; error: string } {
  if (!ownerKey || ownerKey.trim().length < 16) {
    return { ok: false, status: 401, error: 'Owner verification key required.' };
  }
  const trimmedKey = ownerKey.trim();
  const store = readStore();
  const ownedTokens = new Set(
    Object.values(store.portals)
      .filter((p) => verifyOwnerKey(trimmedKey, p.ownerKeyHash))
      .map((p) => p.token)
  );

  if (ownedTokens.size === 0) {
    return { ok: true, events: [] };
  }

  const nowIso = new Date().toISOString();
  const drained: QueuedClientPortalResponseEvent[] = [];
  let mutated = false;

  for (const ev of store.portalResponseEvents) {
    if (!ev.drainedAt && ownedTokens.has(ev.token)) {
      ev.drainedAt = nowIso;
      drained.push({ ...ev });
      mutated = true;
    }
  }

  if (mutated) {
    writeStore(store);
  }
  return { ok: true, events: drained };
}

// ============================================================================
// 3. Unified Clients Hub Overview (Owner-Scoped Only)
// ============================================================================

export function getClientsHubOverview(ownerKey: string):
  | {
      ok: true;
      proposals: Array<Omit<PublishedProposalRecord, 'ownerKeyHash'>>;
      portals: Array<Omit<PublishedClientPortalRecord, 'ownerKeyHash'>>;
      forms: ReturnType<typeof listOwnedFormsAndBookingProfiles>['forms'];
      bookingProfiles: ReturnType<typeof listOwnedFormsAndBookingProfiles>['bookingProfiles'];
    }
  | { ok: false; status: number; error: string } {
  if (!ownerKey || ownerKey.trim().length < 16) {
    return { ok: false, status: 401, error: 'Owner verification key required.' };
  }
  const trimmedKey = ownerKey.trim();
  const store = readStore();

  const proposals = Object.values(store.proposals)
    .filter((p) => verifyOwnerKey(trimmedKey, p.ownerKeyHash))
    .map(({ ownerKeyHash: _unused, ...rest }) => rest)
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));

  const portals = Object.values(store.portals)
    .filter((p) => verifyOwnerKey(trimmedKey, p.ownerKeyHash))
    .map(({ ownerKeyHash: _unused, ...rest }) => rest)
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));

  const { forms, bookingProfiles } = listOwnedFormsAndBookingProfiles(trimmedKey);

  return {
    ok: true,
    proposals,
    portals,
    forms,
    bookingProfiles,
  };
}

// ============================================================================
// 4. Server-Side Gemini Flowchart Generator (@google/genai, gemini-4-hydrogen)
// ============================================================================

export async function generateFlowchartWithGemini(params: {
  actorKey: string;
  prompt: string;
  direction?: 'LR' | 'TB';
}): Promise<
  | {
      ok: true;
      flowchart: {
        title: string;
        direction: 'LR' | 'TB';
        nodes: FlowchartNodeSpec[];
        edges: FlowchartEdgeSpec[];
        shorthand: string;
      };
    }
  | { ok: false; status: number; error: string }
> {
  const rawPrompt = typeof params.prompt === 'string' ? params.prompt : '';
  if (containsUnsafeScheme(rawPrompt)) {
    return { ok: false, status: 400, error: 'Prompt cannot contain script or unsafe link schemes.' };
  }
  const prompt = sanitizePlainInput(rawPrompt, 1200);
  if (prompt.length < 3) {
    return {
      ok: false,
      status: 400,
      error: 'Describe the workflow or process you want mapped (at least a few words).',
    };
  }

  const quota = checkAndRecordJarvisQuota(params.actorKey);
  if (!quota.allowed) {
    return { ok: false, status: 429, error: quota.reason || 'Rate limit reached.' };
  }

  const clientRes = getServerGeminiClient();
  if (!clientRes.ok) {
    return { ok: false, status: clientRes.status, error: clientRes.error };
  }

  const preferredDir: 'LR' | 'TB' = params.direction === 'TB' ? 'TB' : 'LR';

  try {
    const response = await clientRes.ai.models.generateContent({
      model: JARVIS_MODELS.reasoning, // 'gemini-4-hydrogen'
      contents: `Create a clean, concise process flowchart for: "${prompt}". Keep it between 4 and 9 nodes with clear short labels (2 to 5 words per node) and include decision branches (Yes/No) where appropriate.`,
      config: {
        systemInstruction:
          'You are a process diagramming architect inside Folio. Return a clear directed acyclic flowchart as JSON with short, human-friendly node labels.',
        thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
        responseMimeType: 'application/json',
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            title: {
              type: Type.STRING,
              description: 'Concise 2-6 word title for the flowchart.',
            },
            nodes: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {
                  id: { type: Type.STRING, description: 'Unique short ID like n1, n2, n3.' },
                  label: {
                    type: Type.STRING,
                    description: 'Concise 2-5 word step or question label.',
                  },
                  kind: {
                    type: Type.STRING,
                    description: 'One of: start, step, decision, outcome.',
                  },
                },
              },
            },
            edges: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {
                  fromId: { type: Type.STRING, description: 'Source node id.' },
                  toId: { type: Type.STRING, description: 'Target node id.' },
                  label: {
                    type: Type.STRING,
                    description: 'Optional short branch label such as Yes or No (empty if direct).',
                  },
                },
              },
            },
          },
        },
      },
    });

    const rawText = (response.text ?? '').trim();
    if (!rawText) {
      return { ok: false, status: 502, error: 'Gemini returned an empty flowchart response.' };
    }

    const parsedJson = JSON.parse(rawText) as Record<string, unknown>;
    const normalized = normalizeGeneratedFlowchartPayload(
      { ...parsedJson, direction: preferredDir },
      preferredDir
    );
    if (!normalized) {
      return {
        ok: false,
        status: 502,
        error: 'Generated diagram did not contain enough valid steps. Try rephrasing your prompt.',
      };
    }

    checkAndRecordJarvisQuota(params.actorKey, 650);
    return { ok: true, flowchart: normalized };
  } catch (err) {
    const formatted = formatGeminiApiError(err);
    return { ok: false, status: formatted.status, error: formatted.message };
  }
}
