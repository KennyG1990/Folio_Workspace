import crypto from 'node:crypto';
import type { PrismaClient } from '@prisma/client';
import type {
  ExternalAppDatabaseRecord,
  ExternalDbAccessLogItem,
  ExternalDbAppType,
  ExternalDbBranchSummary,
  ExternalDbCategory,
  ExternalDbConsolidationResult,
  ExternalDbEdgeItem,
  ExternalDbNodeType,
  ExternalDbPublicKey,
  ExternalDbRecallResult,
  ExternalDbRecordItem,
  ExternalDbRecordStatus,
  ExternalDbSecurityMode,
} from '../types/notion';
import { decryptSecretValue, encryptSecretValue } from './secretsVault';
import {
  formatEd25519SshKeyAndFingerprint,
  generateEd25519KeyPair,
  NonceReplayCache,
  normalizeClientIp,
  parseOpenSshEd25519ToPem,
  signExternalDbRequest,
  verifyExternalDbSignedRequest,
} from '../lib/externalDbSecurity';
import {
  hybridRecallMemories,
  planMemoryConsolidation,
  scanMemoryPromptInjection,
} from '../lib/externalDbMemory';

const externalDbReplayCache = new NonceReplayCache();
const externalDbRateBuckets = new Map<string, number[]>();

function safeJsonParse<T>(raw: string | null | undefined, fallback: T): T {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

export function checkExternalDbRateLimit(databaseId: string, limitPerMin: number): boolean {
  const now = Date.now();
  const windowStart = now - 60_000;
  const bucket = (externalDbRateBuckets.get(databaseId) || []).filter((ts) => ts > windowStart);
  if (bucket.length >= Math.max(10, limitPerMin)) {
    externalDbRateBuckets.set(databaseId, bucket);
    return false;
  }
  bucket.push(now);
  externalDbRateBuckets.set(databaseId, bucket);
  return true;
}

function serializeDatabase(
  row: {
    id: string;
    slug: string;
    name: string;
    appType: string;
    description: string;
    encryptionMode: string;
    securityMode: string;
    allowedPublicKeysJson: string;
    ipAllowlistJson: string;
    requireTimestampWindowSec: number;
    rateLimitPerMinute: number;
    defaultView: string;
    boardGroupField: string;
    lastWriteAt: Date | null;
    createdAt: Date;
    updatedAt: Date;
    _count?: { records: number; edges: number };
  }
): ExternalAppDatabaseRecord {
  return {
    id: row.id,
    slug: row.slug,
    name: row.name,
    appType: row.appType as ExternalDbAppType,
    description: row.description,
    encryptionMode: row.encryptionMode,
    securityMode: row.securityMode as ExternalDbSecurityMode,
    allowedPublicKeys: safeJsonParse<ExternalDbPublicKey[]>(row.allowedPublicKeysJson, []),
    ipAllowlist: safeJsonParse<string[]>(row.ipAllowlistJson, ['127.0.0.1', '::1']),
    requireTimestampWindowSec: row.requireTimestampWindowSec,
    rateLimitPerMinute: row.rateLimitPerMinute,
    defaultView: (row.defaultView as 'graph' | 'board' | 'table') || 'graph',
    boardGroupField: (row.boardGroupField as 'status' | 'category' | 'nodeType') || 'status',
    recordCount: row._count?.records ?? 0,
    edgeCount: row._count?.edges ?? 0,
    lastWriteAt: row.lastWriteAt ? row.lastWriteAt.toISOString() : null,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

function serializeRecord(row: {
  id: string;
  databaseId: string;
  saveSlot: string;
  gameTurn: number;
  externalKey: string;
  title: string;
  nodeType: string;
  category: string;
  status: string;
  importance: number;
  tagsJson: string;
  payloadEncrypted: string;
  payloadIv: string;
  payloadAuthTag: string;
  payloadPreview: string;
  sourceApp: string;
  createdAt: Date;
  updatedAt: Date;
}): ExternalDbRecordItem {
  const decryptedRaw = decryptSecretValue({
    encryptedValue: row.payloadEncrypted,
    iv: row.payloadIv,
    authTag: row.payloadAuthTag,
  });
  const payload = safeJsonParse<Record<string, unknown>>(decryptedRaw, {
    note: 'Encrypted payload (re-save to re-key with active server secret).',
  });
  const scan = scanMemoryPromptInjection(row.title, payload, row.payloadPreview);

  return {
    id: row.id,
    databaseId: row.databaseId,
    saveSlot: row.saveSlot || 'main',
    gameTurn: row.gameTurn ?? 1,
    externalKey: row.externalKey,
    title: row.title,
    nodeType: row.nodeType as ExternalDbNodeType,
    category: row.category as ExternalDbCategory,
    status: row.status as ExternalDbRecordStatus,
    importance: row.importance,
    tags: safeJsonParse<string[]>(row.tagsJson, []),
    payload,
    payloadPreview: row.payloadPreview,
    sourceApp: row.sourceApp,
    promptInjectionFlags: scan.flags,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

function serializeEdge(row: {
  id: string;
  databaseId: string;
  saveSlot: string;
  gameTurn: number;
  sourceRecordId: string;
  targetRecordId: string;
  relation: string;
  weight: number;
  metadataJson: string;
  createdAt: Date;
}): ExternalDbEdgeItem {
  return {
    id: row.id,
    databaseId: row.databaseId,
    saveSlot: row.saveSlot || 'main',
    gameTurn: row.gameTurn ?? 1,
    sourceRecordId: row.sourceRecordId,
    targetRecordId: row.targetRecordId,
    relation: row.relation,
    weight: row.weight,
    metadata: safeJsonParse<Record<string, unknown>>(row.metadataJson, {}),
    createdAt: row.createdAt.toISOString(),
  };
}

export async function seedDefaultExternalAppDatabases(prisma: PrismaClient): Promise<void> {
  const existing = await prisma.externalAppDatabase.findUnique({
    where: { slug: 'elderglen-npc-memory' },
    include: { records: { take: 1 } },
  });
  if (existing) {
    const sample = existing.records[0];
    if (!sample) return;
    const dec = decryptSecretValue({
      encryptedValue: sample.payloadEncrypted,
      iv: sample.payloadIv,
      authTag: sample.payloadAuthTag,
    });
    if (dec !== null) {
      // Backfill realistic progressive gameTurn values on existing Elderglen records if all are still default turn 1
      const allRecs = await prisma.externalDbRecord.findMany({
        where: { databaseId: existing.id },
        select: { id: true, externalKey: true, gameTurn: true },
      });
      const allTurnOne = allRecs.length > 0 && allRecs.every((r) => r.gameTurn <= 1);
      if (allTurnOne) {
        const turnMap: Record<string, number> = {
          loc_shattered_lantern: 12,
          faction_iron_compass: 15,
          npc_elder_vane: 18,
          npc_lyra: 22,
          mem_spared_scout: 31,
          quest_recover_core: 36,
          mem_moonstone_theft: 42,
          secret_vane_pact: 48,
        };
        for (const r of allRecs) {
          const t = turnMap[r.externalKey] ?? 25;
          await prisma.externalDbRecord.update({
            where: { id: r.id },
            data: { gameTurn: t },
          });
        }
        const recTurnById = new Map(allRecs.map((r) => [r.id, turnMap[r.externalKey] ?? 25]));
        const allEdges = await prisma.externalDbEdge.findMany({
          where: { databaseId: existing.id },
          select: { id: true, sourceRecordId: true, targetRecordId: true },
        });
        for (const e of allEdges) {
          const edgeTurn = Math.max(
            recTurnById.get(e.sourceRecordId) ?? 12,
            recTurnById.get(e.targetRecordId) ?? 12
          );
          await prisma.externalDbEdge.update({
            where: { id: e.id },
            data: { gameTurn: edgeTurn },
          });
        }
        // Add one more active low-importance episodic rumor memory at turn 27 so Consolidation is immediately runnable
        const rumorExists = allRecs.some((r) => r.externalKey === 'mem_dockside_rumor');
        if (!rumorExists) {
          const enc = encryptSecretValue(
            JSON.stringify({
              turn: 27,
              source: 'barkeep_tomas',
              rumor: 'Night watch doubled around Pier 4 after the Iron Compass barge arrived.',
            })
          );
          await prisma.externalDbRecord.create({
            data: {
              databaseId: existing.id,
              saveSlot: 'main',
              gameTurn: 27,
              externalKey: 'mem_dockside_rumor',
              title: 'Memory: Dockside Patrol Rumor (Turn 27)',
              nodeType: 'memory',
              category: 'episodic',
              status: 'active',
              importance: 0.52,
              tagsJson: JSON.stringify(['episodic', 'turn-27', 'rumor']),
              payloadEncrypted: enc.encryptedValue,
              payloadIv: enc.iv,
              payloadAuthTag: enc.authTag,
              payloadPreview: 'Barkeep Tomas warned that night patrols doubled near Pier 4.',
              sourceApp: 'elderglen-rpg-v0.9',
            },
          });
        }
      }
      return;
    }
    // Previously encrypted with an ephemeral dev key before persistent local key existed — re-seed cleanly
    await prisma.externalAppDatabase.delete({ where: { id: existing.id } });
  } else {
    const count = await prisma.externalAppDatabase.count();
    if (count > 0) return;
  }

  // Generate an initial example public key record (private key is discarded on seed; user generates their own keypair to get a private key)
  const { publicKeyRecord } = generateEd25519KeyPair('elderglen-game-server-prod', ['read', 'write']);

  const db = await prisma.externalAppDatabase.create({
    data: {
      slug: 'elderglen-npc-memory',
      name: 'Elderglen Chronicles — NPC & World Memory',
      appType: 'ai_game_memory',
      description:
        'Offloaded LLM long-term episodic & relationship memory vault for Elderglen RPG NPCs. Secured with Ed25519 SSH-style request signing and AES-256-GCM encryption at rest.',
      encryptionMode: 'aes_256_gcm_at_rest',
      securityMode: 'ed25519_ssh_sig',
      allowedPublicKeysJson: JSON.stringify([publicKeyRecord]),
      ipAllowlistJson: JSON.stringify(['127.0.0.1', '::1']),
      requireTimestampWindowSec: 300,
      rateLimitPerMinute: 120,
      defaultView: 'graph',
      boardGroupField: 'status',
      lastWriteAt: new Date(),
    },
  });

  const seedRecords: Array<{
    externalKey: string;
    title: string;
    nodeType: ExternalDbNodeType;
    category: ExternalDbCategory;
    status: ExternalDbRecordStatus;
    importance: number;
    tags: string[];
    preview: string;
    payload: Record<string, unknown>;
  }> = [
    {
      externalKey: 'npc_lyra',
      title: 'Lyra the Alchemist',
      nodeType: 'character',
      category: 'relationship',
      status: 'pinned',
      importance: 0.96,
      tags: ['npc', 'alchemist', 'guild'],
      preview: 'Trust: -0.45 · Suspects the player swapped the Moonstone vial at Shattered Lantern.',
      payload: {
        npcId: 'npc_lyra',
        trustScore: -0.45,
        mood: 'guarded',
        dialogueBias: 'sarcastic_cautious',
        lastSpokenTurn: 48,
        summary: 'Lyra values honesty above gold. Remembers the tavern betrayal vividly.',
      },
    },
    {
      externalKey: 'npc_elder_vane',
      title: 'Elder Vane',
      nodeType: 'character',
      category: 'relationship',
      status: 'pinned',
      importance: 0.92,
      tags: ['npc', 'council', 'quest-giver'],
      preview: 'Trust: +0.72 · Secretly signed a truce with the Iron Compass faction.',
      payload: {
        npcId: 'npc_elder_vane',
        trustScore: 0.72,
        mood: 'calculating',
        role: 'Harbor Council Elder',
        hiddenMotivation: 'Protect the harbor ledger from Guild auditors.',
      },
    },
    {
      externalKey: 'loc_shattered_lantern',
      title: 'Shattered Lantern Tavern',
      nodeType: 'location',
      category: 'semantic',
      status: 'active',
      importance: 0.78,
      tags: ['location', 'lower-ward'],
      preview: 'Neutral meeting house in Lower Ward; rumor hub for Iron Compass informants.',
      payload: {
        zone: 'lower_ward_02',
        dangerLevel: 'medium',
        activeNpcs: ['npc_lyra', 'barkeep_tomas'],
        worldState: 'patrols_doubled_after_heist',
      },
    },
    {
      externalKey: 'mem_moonstone_theft',
      title: 'Memory: Moonstone Vial Taken (Turn 42)',
      nodeType: 'memory',
      category: 'episodic',
      status: 'active',
      importance: 0.91,
      tags: ['episodic', 'turn-42', 'betrayal'],
      preview: 'Player pocketed the Moonstone reagent during the power outage while Lyra watched.',
      payload: {
        turn: 42,
        witnesses: ['npc_lyra'],
        emotionalImpact: { anger: 0.8, suspicion: 0.9 },
        verbatimExcerpt: 'You thought the lantern went out by accident? I saw your hand on the shelf.',
      },
    },
    {
      externalKey: 'mem_spared_scout',
      title: 'Memory: Player Spared Iron Compass Scout',
      nodeType: 'memory',
      category: 'episodic',
      status: 'consolidated',
      importance: 0.82,
      tags: ['episodic', 'mercy', 'reputation'],
      preview: 'Mercy at Whispering Fen earned quiet favor with Iron Compass lookouts.',
      payload: {
        turn: 31,
        location: 'loc_whispering_fen',
        reputationDelta: { iron_compass: +25, harbor_guard: -5 },
      },
    },
    {
      externalKey: 'quest_recover_core',
      title: 'Quest: Recover the Moonstone Core',
      nodeType: 'quest',
      category: 'quest_state',
      status: 'active',
      importance: 0.94,
      tags: ['main-quest', 'act-2'],
      preview: 'Stage 3/5 · Deliver intact Moonstone Core before the Harbor Council convenes.',
      payload: {
        questId: 'q_moonstone_core',
        stage: 3,
        maxStage: 5,
        deadlineTurns: 12,
        branchingOutcomes: ['return_to_lyra', 'sell_to_iron_compass', 'hand_to_vane'],
      },
    },
    {
      externalKey: 'faction_iron_compass',
      title: 'Faction: The Iron Compass',
      nodeType: 'faction',
      category: 'semantic',
      status: 'active',
      importance: 0.85,
      tags: ['faction', 'smugglers'],
      preview: 'Standing: Friendly (+25) · Controls night transit through Whispering Fen.',
      payload: {
        standing: 25,
        rank: 'Known Contact',
        leader: 'Quartermaster Soren',
        secretPactWith: 'npc_elder_vane',
      },
    },
    {
      externalKey: 'secret_vane_pact',
      title: 'Secret: Vane’s Midnight Ledger Pact',
      nodeType: 'fact',
      category: 'secret',
      status: 'pinned',
      importance: 0.89,
      tags: ['secret', 'lore', 'leverage'],
      preview: 'Undiscovered by Harbor Guard · Proves Elder Vane funded the Iron Compass.',
      payload: {
        discoveredByPlayer: true,
        sharedWithNpcs: [],
        evidenceItem: 'sealed_harbor_manifest',
      },
    },
  ];

  const turnByKey: Record<string, number> = {
    loc_shattered_lantern: 12,
    faction_iron_compass: 15,
    npc_elder_vane: 18,
    npc_lyra: 22,
    mem_dockside_rumor: 27,
    mem_spared_scout: 31,
    quest_recover_core: 36,
    mem_moonstone_theft: 42,
    secret_vane_pact: 48,
  };

  seedRecords.push({
    externalKey: 'mem_dockside_rumor',
    title: 'Memory: Dockside Patrol Rumor (Turn 27)',
    nodeType: 'memory',
    category: 'episodic',
    status: 'active',
    importance: 0.52,
    tags: ['episodic', 'turn-27', 'rumor'],
    preview: 'Barkeep Tomas warned that night patrols doubled near Pier 4.',
    payload: {
      turn: 27,
      source: 'barkeep_tomas',
      rumor: 'Night watch doubled around Pier 4 after the Iron Compass barge arrived.',
    },
  });

  const createdByKey = new Map<string, string>();
  for (const item of seedRecords) {
    const enc = encryptSecretValue(JSON.stringify(item.payload));
    const rec = await prisma.externalDbRecord.create({
      data: {
        databaseId: db.id,
        saveSlot: 'main',
        gameTurn: turnByKey[item.externalKey] ?? 25,
        externalKey: item.externalKey,
        title: item.title,
        nodeType: item.nodeType,
        category: item.category,
        status: item.status,
        importance: item.importance,
        tagsJson: JSON.stringify(item.tags),
        payloadEncrypted: enc.encryptedValue,
        payloadIv: enc.iv,
        payloadAuthTag: enc.authTag,
        payloadPreview: item.preview,
        sourceApp: 'elderglen-rpg-v0.9',
      },
    });
    createdByKey.set(item.externalKey, rec.id);
  }

  const seedEdges: Array<[string, string, string, number]> = [
    ['npc_lyra', 'mem_moonstone_theft', 'remembers', 0.95],
    ['mem_moonstone_theft', 'loc_shattered_lantern', 'occurred_at', 0.85],
    ['npc_lyra', 'loc_shattered_lantern', 'frequents', 0.72],
    ['mem_moonstone_theft', 'quest_recover_core', 'complicates', 0.9],
    ['npc_elder_vane', 'quest_recover_core', 'assigned', 0.88],
    ['npc_elder_vane', 'secret_vane_pact', 'hides', 0.96],
    ['secret_vane_pact', 'faction_iron_compass', 'implicates', 0.91],
    ['mem_spared_scout', 'faction_iron_compass', 'improved_standing', 0.84],
    ['npc_lyra', 'npc_elder_vane', 'distrusts', 0.78],
    ['faction_iron_compass', 'loc_shattered_lantern', 'operates_in', 0.74],
    ['mem_dockside_rumor', 'loc_shattered_lantern', 'heard_at', 0.68],
  ];

  for (const [src, dst, relation, weight] of seedEdges) {
    const sourceRecordId = createdByKey.get(src);
    const targetRecordId = createdByKey.get(dst);
    if (!sourceRecordId || !targetRecordId) continue;
    const edgeTurn = Math.max(turnByKey[src] ?? 12, turnByKey[dst] ?? 12);
    await prisma.externalDbEdge.create({
      data: {
        databaseId: db.id,
        saveSlot: 'main',
        gameTurn: edgeTurn,
        sourceRecordId,
        targetRecordId,
        relation,
        weight,
      },
    });
  }

  await prisma.externalDbAccessLog.create({
    data: {
      databaseId: db.id,
      keyLabel: publicKeyRecord.label,
      authMethod: 'ed25519_ssh_sig',
      clientIp: '127.0.0.1',
      method: 'POST',
      path: `/api/ext-db/v1/${db.slug}/records`,
      statusCode: 200,
      detail: 'Seeded 8 AES-256-GCM encrypted AI game memories and 10 semantic graph edges.',
    },
  });
}

export async function listExternalDatabases(
  prisma: PrismaClient
): Promise<ExternalAppDatabaseRecord[]> {
  const rows = await prisma.externalAppDatabase.findMany({
    orderBy: { createdAt: 'asc' },
    include: { _count: { select: { records: true, edges: true } } },
  });
  return rows.map(serializeDatabase);
}

export async function getExternalDatabaseSnapshot(
  prisma: PrismaClient,
  databaseId: string
): Promise<{
  database: ExternalAppDatabaseRecord;
  records: ExternalDbRecordItem[];
  edges: ExternalDbEdgeItem[];
  accessLogs: ExternalDbAccessLogItem[];
} | null> {
  const db = await prisma.externalAppDatabase.findUnique({
    where: { id: databaseId },
    include: { _count: { select: { records: true, edges: true } } },
  });
  if (!db) return null;

  const [records, edges, logs] = await Promise.all([
    prisma.externalDbRecord.findMany({
      where: { databaseId },
      orderBy: [{ importance: 'desc' }, { updatedAt: 'desc' }],
    }),
    prisma.externalDbEdge.findMany({
      where: { databaseId },
      orderBy: { createdAt: 'desc' },
    }),
    prisma.externalDbAccessLog.findMany({
      where: { databaseId },
      orderBy: { createdAt: 'desc' },
      take: 40,
    }),
  ]);

  return {
    database: serializeDatabase(db),
    records: records.map(serializeRecord),
    edges: edges.map(serializeEdge),
    accessLogs: logs.map((l) => ({
      id: l.id,
      databaseId: l.databaseId,
      keyLabel: l.keyLabel,
      authMethod: l.authMethod,
      clientIp: l.clientIp,
      method: l.method,
      path: l.path,
      statusCode: l.statusCode,
      detail: l.detail,
      createdAt: l.createdAt.toISOString(),
    })),
  };
}

export async function upsertEncryptedExternalRecord(
  prisma: PrismaClient,
  databaseId: string,
  input: {
    externalKey: string;
    title: string;
    saveSlot?: string;
    gameTurn?: number;
    nodeType: ExternalDbNodeType;
    category: ExternalDbCategory;
    status: ExternalDbRecordStatus;
    importance: number;
    tags: string[];
    payload: Record<string, unknown>;
    payloadPreview?: string;
    sourceApp?: string;
  }
): Promise<ExternalDbRecordItem> {
  const scan = scanMemoryPromptInjection(input.title, input.payload || {}, input.payloadPreview || '');
  if (scan.exceedsLimit) {
    throw new Error('Record payload exceeds 64 KB maximum per-memory limit.');
  }
  const payloadStr = JSON.stringify(input.payload || {});
  const enc = encryptSecretValue(payloadStr);
  const saveSlot = (input.saveSlot || 'main').trim().slice(0, 48) || 'main';
  const gameTurn = Math.max(1, Math.min(999999, Math.round(input.gameTurn ?? 1)));
  const autoPreview =
    (input.payloadPreview || '').trim() ||
    Object.entries(input.payload || {})
      .slice(0, 3)
      .map(([k, v]) => `${k}: ${typeof v === 'string' ? v : JSON.stringify(v)}`)
      .join(' · ')
      .slice(0, 180);

  const row = await prisma.externalDbRecord.upsert({
    where: {
      databaseId_saveSlot_externalKey: {
        databaseId,
        saveSlot,
        externalKey: input.externalKey.trim(),
      },
    },
    update: {
      title: input.title.trim().slice(0, 160),
      gameTurn,
      nodeType: input.nodeType,
      category: input.category,
      status: input.status,
      importance: Math.max(0, Math.min(1, input.importance)),
      tagsJson: JSON.stringify(input.tags.slice(0, 12)),
      payloadEncrypted: enc.encryptedValue,
      payloadIv: enc.iv,
      payloadAuthTag: enc.authTag,
      payloadPreview: autoPreview.slice(0, 220),
      sourceApp: (input.sourceApp || 'workspace-ui').slice(0, 64),
    },
    create: {
      databaseId,
      saveSlot,
      gameTurn,
      externalKey: input.externalKey.trim(),
      title: input.title.trim().slice(0, 160),
      nodeType: input.nodeType,
      category: input.category,
      status: input.status,
      importance: Math.max(0, Math.min(1, input.importance)),
      tagsJson: JSON.stringify(input.tags.slice(0, 12)),
      payloadEncrypted: enc.encryptedValue,
      payloadIv: enc.iv,
      payloadAuthTag: enc.authTag,
      payloadPreview: autoPreview.slice(0, 220),
      sourceApp: (input.sourceApp || 'workspace-ui').slice(0, 64),
    },
  });

  await prisma.externalAppDatabase.update({
    where: { id: databaseId },
    data: { lastWriteAt: new Date() },
  });

  return serializeRecord(row);
}

export async function recallExternalDbMemories(
  prisma: PrismaClient,
  databaseId: string,
  options: {
    query: string;
    saveSlot?: string;
    maxTurn?: number | null;
    topK?: number;
    includeForgotten?: boolean;
  }
): Promise<ExternalDbRecallResult> {
  const snapshot = await getExternalDatabaseSnapshot(prisma, databaseId);
  if (!snapshot) {
    throw new Error('Database not found');
  }
  return hybridRecallMemories(snapshot.records, snapshot.edges, options.query || '', {
    saveSlot: options.saveSlot || 'main',
    maxTurn: options.maxTurn ?? null,
    topK: options.topK ?? 6,
    includeForgotten: options.includeForgotten ?? false,
  });
}

export async function consolidateExternalDbMemories(
  prisma: PrismaClient,
  databaseId: string,
  options: { saveSlot?: string; importanceCeiling?: number } = {}
): Promise<ExternalDbConsolidationResult> {
  const saveSlot = (options.saveSlot || 'main').trim() || 'main';
  const snapshot = await getExternalDatabaseSnapshot(prisma, databaseId);
  if (!snapshot) {
    throw new Error('Database not found');
  }

  const plan = planMemoryConsolidation(snapshot.records, {
    saveSlot,
    importanceCeiling: options.importanceCeiling ?? 0.92,
    minRecords: 2,
  });

  if (!plan) {
    return {
      consolidated: false,
      saveSlot,
      mergedCount: 0,
      summaryRecord: null,
      supersededKeys: [],
      message: `No eligible pair of active episodic memories found in save slot "${saveSlot}" to consolidate (pinned records are preserved).`,
    };
  }

  const summaryRecord = await upsertEncryptedExternalRecord(prisma, databaseId, {
    externalKey: plan.summaryExternalKey,
    title: plan.summaryTitle,
    saveSlot,
    gameTurn: plan.maxTurn,
    nodeType: 'memory',
    category: 'semantic',
    status: 'consolidated',
    importance: 0.88,
    tags: ['consolidated', 'digest', saveSlot],
    payload: plan.summaryPayload,
    payloadPreview: plan.summaryPreview,
    sourceApp: 'folio-consolidation-engine',
  });

  const supersededIds = plan.eligibleRecords.map((r) => r.id);
  await prisma.externalDbRecord.updateMany({
    where: { id: { in: supersededIds }, databaseId },
    data: { status: 'consolidated' },
  });

  // Link the new consolidated digest to each source episodic memory
  for (const src of plan.eligibleRecords) {
    await prisma.externalDbEdge.create({
      data: {
        databaseId,
        saveSlot,
        gameTurn: plan.maxTurn,
        sourceRecordId: summaryRecord.id,
        targetRecordId: src.id,
        relation: 'summarizes',
        weight: 0.82,
      },
    });
  }

  await prisma.externalDbAccessLog.create({
    data: {
      databaseId,
      keyLabel: 'memory-consolidation-engine',
      authMethod: 'workspace_session',
      clientIp: '127.0.0.1',
      method: 'POST',
      path: `/api/ext-db/databases/${databaseId}/consolidate`,
      statusCode: 200,
      detail: `Consolidated ${plan.eligibleRecords.length} episodic memories in slot "${saveSlot}" into ${summaryRecord.externalKey}.`,
    },
  });

  return {
    consolidated: true,
    saveSlot,
    mergedCount: plan.eligibleRecords.length,
    summaryRecord,
    supersededKeys: plan.eligibleRecords.map((r) => r.externalKey),
    message: `Merged ${plan.eligibleRecords.length} active episodic memories into "${summaryRecord.title}".`,
  };
}

export async function listExternalDbBranches(
  prisma: PrismaClient,
  databaseId: string
): Promise<ExternalDbBranchSummary[]> {
  const [records, edges] = await Promise.all([
    prisma.externalDbRecord.findMany({
      where: { databaseId },
      select: { saveSlot: true, gameTurn: true, updatedAt: true },
    }),
    prisma.externalDbEdge.findMany({
      where: { databaseId },
      select: { saveSlot: true },
    }),
  ]);

  const map = new Map<
    string,
    { recordCount: number; edgeCount: number; maxTurn: number; latestUpdatedAt: Date | null }
  >();

  for (const r of records) {
    const slot = r.saveSlot || 'main';
    const cur = map.get(slot) || {
      recordCount: 0,
      edgeCount: 0,
      maxTurn: 1,
      latestUpdatedAt: null,
    };
    cur.recordCount += 1;
    cur.maxTurn = Math.max(cur.maxTurn, r.gameTurn || 1);
    if (!cur.latestUpdatedAt || r.updatedAt > cur.latestUpdatedAt) {
      cur.latestUpdatedAt = r.updatedAt;
    }
    map.set(slot, cur);
  }

  for (const e of edges) {
    const slot = e.saveSlot || 'main';
    const cur = map.get(slot) || {
      recordCount: 0,
      edgeCount: 0,
      maxTurn: 1,
      latestUpdatedAt: null,
    };
    cur.edgeCount += 1;
    map.set(slot, cur);
  }

  if (!map.has('main')) {
    map.set('main', { recordCount: 0, edgeCount: 0, maxTurn: 1, latestUpdatedAt: null });
  }

  return Array.from(map.entries())
    .map(([saveSlot, stats]) => ({
      saveSlot,
      recordCount: stats.recordCount,
      edgeCount: stats.edgeCount,
      maxTurn: stats.maxTurn,
      latestUpdatedAt: stats.latestUpdatedAt ? stats.latestUpdatedAt.toISOString() : null,
    }))
    .sort((a, b) => (a.saveSlot === 'main' ? -1 : b.saveSlot === 'main' ? 1 : a.saveSlot.localeCompare(b.saveSlot)));
}

export async function forkExternalDbBranch(
  prisma: PrismaClient,
  databaseId: string,
  sourceSlot: string,
  targetSlotRaw: string
): Promise<{ saveSlot: string; copiedRecords: number; copiedEdges: number }> {
  const targetSlot = targetSlotRaw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40);

  if (!targetSlot || targetSlot === sourceSlot) {
    throw new Error('Provide a unique target save-slot name (e.g. slot-2-heist).');
  }

  const existingTarget = await prisma.externalDbRecord.count({
    where: { databaseId, saveSlot: targetSlot },
  });
  if (existingTarget > 0) {
    throw new Error(`Save slot "${targetSlot}" already exists in this database.`);
  }

  const [srcRecords, srcEdges] = await Promise.all([
    prisma.externalDbRecord.findMany({ where: { databaseId, saveSlot: sourceSlot } }),
    prisma.externalDbEdge.findMany({ where: { databaseId, saveSlot: sourceSlot } }),
  ]);

  const idMap = new Map<string, string>();
  for (const rec of srcRecords) {
    const clone = await prisma.externalDbRecord.create({
      data: {
        databaseId,
        saveSlot: targetSlot,
        gameTurn: rec.gameTurn,
        externalKey: rec.externalKey,
        title: rec.title,
        nodeType: rec.nodeType,
        category: rec.category,
        status: rec.status,
        importance: rec.importance,
        tagsJson: rec.tagsJson,
        payloadEncrypted: rec.payloadEncrypted,
        payloadIv: rec.payloadIv,
        payloadAuthTag: rec.payloadAuthTag,
        payloadPreview: rec.payloadPreview,
        sourceApp: rec.sourceApp,
      },
    });
    idMap.set(rec.id, clone.id);
  }

  let copiedEdges = 0;
  for (const edge of srcEdges) {
    const newSrc = idMap.get(edge.sourceRecordId);
    const newDst = idMap.get(edge.targetRecordId);
    if (!newSrc || !newDst) continue;
    await prisma.externalDbEdge.create({
      data: {
        databaseId,
        saveSlot: targetSlot,
        gameTurn: edge.gameTurn,
        sourceRecordId: newSrc,
        targetRecordId: newDst,
        relation: edge.relation,
        weight: edge.weight,
        metadataJson: edge.metadataJson,
      },
    });
    copiedEdges += 1;
  }

  await prisma.externalDbAccessLog.create({
    data: {
      databaseId,
      keyLabel: 'save-slot-fork',
      authMethod: 'workspace_session',
      clientIp: '127.0.0.1',
      method: 'POST',
      path: `/api/ext-db/databases/${databaseId}/branches/fork`,
      statusCode: 201,
      detail: `Forked save slot "${sourceSlot}" → "${targetSlot}" (${srcRecords.length} records, ${copiedEdges} edges).`,
    },
  });

  return { saveSlot: targetSlot, copiedRecords: srcRecords.length, copiedEdges };
}

export async function generateAndAttachDatabaseKey(
  prisma: PrismaClient,
  databaseId: string,
  label: string,
  scopes: Array<'read' | 'write' | 'admin'>
): Promise<{ publicKey: ExternalDbPublicKey; privateKeyPem: string }> {
  const db = await prisma.externalAppDatabase.findUnique({ where: { id: databaseId } });
  if (!db) throw new Error('Database not found');
  const existing = safeJsonParse<ExternalDbPublicKey[]>(db.allowedPublicKeysJson, []);
  const { publicKeyRecord, privateKeyPem } = generateEd25519KeyPair(label, scopes);
  await prisma.externalAppDatabase.update({
    where: { id: databaseId },
    data: { allowedPublicKeysJson: JSON.stringify([publicKeyRecord, ...existing]) },
  });
  return { publicKey: publicKeyRecord, privateKeyPem };
}

export async function importPublicKeyForDatabase(
  prisma: PrismaClient,
  databaseId: string,
  label: string,
  publicKeyInput: string,
  scopes: Array<'read' | 'write' | 'admin'>
): Promise<ExternalDbPublicKey> {
  const db = await prisma.externalAppDatabase.findUnique({ where: { id: databaseId } });
  if (!db) throw new Error('Database not found');
  const publicKeyPem = parseOpenSshEd25519ToPem(publicKeyInput);
  const { sshPublicKey, fingerprint } = formatEd25519SshKeyAndFingerprint(publicKeyPem, label);
  const keyRecord: ExternalDbPublicKey = {
    id: `edk_${crypto.randomBytes(6).toString('hex')}`,
    label: label.trim().slice(0, 64) || 'Imported SSH Key',
    algorithm: 'ed25519',
    publicKeyPem,
    sshPublicKey,
    fingerprint,
    scopes,
    createdAt: new Date().toISOString(),
    lastUsedAt: null,
  };
  const existing = safeJsonParse<ExternalDbPublicKey[]>(db.allowedPublicKeysJson, []);
  await prisma.externalAppDatabase.update({
    where: { id: databaseId },
    data: { allowedPublicKeysJson: JSON.stringify([keyRecord, ...existing]) },
  });
  return keyRecord;
}

export async function authenticateExternalDbApiRequest(
  prisma: PrismaClient,
  slug: string,
  requiredScope: 'read' | 'write' | 'admin',
  reqMeta: {
    method: string;
    path: string;
    bodyRaw: string;
    clientIp: string;
    headers: {
      keyId?: string;
      timestamp?: string;
      nonce?: string;
      signature?: string;
    };
  }
): Promise<
  | { ok: true; databaseId: string; keyLabel: string }
  | { ok: false; statusCode: number; error: string }
> {
  const db = await prisma.externalAppDatabase.findUnique({ where: { slug } });
  if (!db) {
    return { ok: false, statusCode: 404, error: `Hosted database "${slug}" not found.` };
  }

  const normalizedIp = normalizeClientIp(reqMeta.clientIp);

  // Per-database rate limit before crypto verify to absorb floods
  if (!checkExternalDbRateLimit(db.id, db.rateLimitPerMinute)) {
    await prisma.externalDbAccessLog.create({
      data: {
        databaseId: db.id,
        keyLabel: reqMeta.headers.keyId || 'rate-limited',
        authMethod: db.securityMode,
        clientIp: normalizedIp,
        method: reqMeta.method,
        path: reqMeta.path,
        statusCode: 429,
        detail: `Exceeded ${db.rateLimitPerMinute} req/min rate limit.`,
      },
    });
    return { ok: false, statusCode: 429, error: 'Database rate limit exceeded. Slow down write loop.' };
  }

  const keys = safeJsonParse<ExternalDbPublicKey[]>(db.allowedPublicKeysJson, []);
  const ipAllowlist = safeJsonParse<string[]>(db.ipAllowlistJson, ['127.0.0.1', '::1']);

  const verifyRes = verifyExternalDbSignedRequest({
    securityMode: db.securityMode as ExternalDbSecurityMode,
    allowedPublicKeys: keys,
    ipAllowlist,
    requireTimestampWindowSec: db.requireTimestampWindowSec,
    requiredScope,
    clientIp: normalizedIp,
    method: reqMeta.method,
    path: reqMeta.path,
    bodyRaw: reqMeta.bodyRaw,
    headers: reqMeta.headers,
    replayCache: externalDbReplayCache,
  });

  await prisma.externalDbAccessLog.create({
    data: {
      databaseId: db.id,
      keyLabel: verifyRes.keyLabel || reqMeta.headers.keyId || 'unauthenticated',
      authMethod: db.securityMode,
      clientIp: normalizedIp,
      method: reqMeta.method,
      path: reqMeta.path,
      statusCode: verifyRes.statusCode,
      detail: verifyRes.reason,
    },
  });

  if (!verifyRes.ok) {
    return { ok: false, statusCode: verifyRes.statusCode, error: verifyRes.reason };
  }

  // Update key lastUsedAt timestamp
  if (verifyRes.keyId) {
    const updatedKeys = keys.map((k) =>
      k.id === verifyRes.keyId ? { ...k, lastUsedAt: new Date().toISOString() } : k
    );
    await prisma.externalAppDatabase.update({
      where: { id: db.id },
      data: { allowedPublicKeysJson: JSON.stringify(updatedKeys) },
    });
  }

  return { ok: true, databaseId: db.id, keyLabel: verifyRes.keyLabel || 'verified-key' };
}

export async function runExternalDbSecuritySelfTest(
  prisma: PrismaClient,
  databaseId: string
): Promise<{
  signedRequestPassed: boolean;
  tamperedRequestBlocked: boolean;
  replayRequestBlocked: boolean;
  summary: string;
}> {
  const db = await prisma.externalAppDatabase.findUnique({ where: { id: databaseId } });
  if (!db) throw new Error('Database not found');

  // Ephemeral Ed25519 keypair used strictly in memory for live verification proof
  const { publicKeyRecord, privateKeyPem } = generateEd25519KeyPair('ephemeral-self-test', [
    'read',
    'write',
  ]);
  const testCache = new NonceReplayCache();
  const ts = String(Math.floor(Date.now() / 1000));
  const nonce = crypto.randomBytes(12).toString('hex');
  const body = JSON.stringify({ externalKey: 'self_test_ping', title: 'Crypto verification ping' });
  const path = `/api/ext-db/v1/${db.slug}/records`;

  const sig = signExternalDbRequest({
    privateKeyPem,
    method: 'POST',
    path,
    timestamp: ts,
    nonce,
    bodyRaw: body,
  });

  const validCheck = verifyExternalDbSignedRequest({
    securityMode: db.securityMode as ExternalDbSecurityMode,
    allowedPublicKeys: [publicKeyRecord],
    ipAllowlist: ['127.0.0.1', '::1'],
    requireTimestampWindowSec: db.requireTimestampWindowSec,
    requiredScope: 'write',
    clientIp: '127.0.0.1',
    method: 'POST',
    path,
    bodyRaw: body,
    headers: { keyId: publicKeyRecord.id, timestamp: ts, nonce, signature: sig },
    replayCache: testCache,
  });

  const replayCheck = verifyExternalDbSignedRequest({
    securityMode: db.securityMode as ExternalDbSecurityMode,
    allowedPublicKeys: [publicKeyRecord],
    ipAllowlist: ['127.0.0.1', '::1'],
    requireTimestampWindowSec: db.requireTimestampWindowSec,
    requiredScope: 'write',
    clientIp: '127.0.0.1',
    method: 'POST',
    path,
    bodyRaw: body,
    headers: { keyId: publicKeyRecord.id, timestamp: ts, nonce, signature: sig },
    replayCache: testCache,
  });

  const tamperedCheck = verifyExternalDbSignedRequest({
    securityMode: db.securityMode as ExternalDbSecurityMode,
    allowedPublicKeys: [publicKeyRecord],
    ipAllowlist: ['127.0.0.1', '::1'],
    requireTimestampWindowSec: db.requireTimestampWindowSec,
    requiredScope: 'write',
    clientIp: '127.0.0.1',
    method: 'POST',
    path,
    bodyRaw: body.replace('ping', 'tampered'),
    headers: {
      keyId: publicKeyRecord.id,
      timestamp: ts,
      nonce: crypto.randomBytes(12).toString('hex'),
      signature: sig,
    },
    replayCache: testCache,
  });

  const summary = `Ed25519 self-test complete: valid signed write=${validCheck.statusCode}, tampered body=${tamperedCheck.statusCode}, replayed nonce=${replayCheck.statusCode}.`;

  await prisma.externalDbAccessLog.create({
    data: {
      databaseId: db.id,
      keyLabel: 'security-self-test',
      authMethod: db.securityMode,
      clientIp: '127.0.0.1',
      method: 'POST',
      path,
      statusCode: validCheck.ok && !tamperedCheck.ok && !replayCheck.ok ? 200 : 500,
      detail: summary,
    },
  });

  return {
    signedRequestPassed: validCheck.ok,
    tamperedRequestBlocked: !tamperedCheck.ok && tamperedCheck.statusCode === 401,
    replayRequestBlocked: !replayCheck.ok && replayCheck.statusCode === 401,
    summary,
  };
}
