import type {
  DatabaseProperty,
  DatabaseRow,
  ExternalAppDatabaseRecord,
  ExternalDbCategory,
  ExternalDbEdgeItem,
  ExternalDbNodeType,
  ExternalDbRecordItem,
  ExternalDbRecordStatus,
  NotionBlock,
  NotionDatabase,
} from '../types/notion';
import { generateSequentialOrderKeys } from './crdt';

export interface GraphNodeDatum {
  id: string;
  externalKey: string;
  title: string;
  nodeType: ExternalDbNodeType;
  category: ExternalDbCategory;
  status: ExternalDbRecordStatus;
  importance: number;
  degree: number;
  radius: number;
  color: string;
  payloadPreview: string;
  record: ExternalDbRecordItem;
}

export interface GraphLinkDatum {
  id: string;
  source: string;
  target: string;
  relation: string;
  weight: number;
}

export interface ExternalDbGraphData {
  nodes: GraphNodeDatum[];
  links: GraphLinkDatum[];
}

export const NODE_TYPE_COLORS: Record<ExternalDbNodeType, string> = {
  character: '#2383E2',
  location: '#0F7B6C',
  memory: '#9065B0',
  quest: '#D9730D',
  faction: '#E03E3E',
  item: '#0EA5E9',
  fact: '#64748B',
};

export const NODE_TYPE_LABELS: Record<ExternalDbNodeType, string> = {
  character: 'Character / NPC',
  location: 'Location',
  memory: 'LLM Memory',
  quest: 'Quest / Goal',
  faction: 'Faction',
  item: 'Item / Artifact',
  fact: 'World Fact',
};

export const STATUS_LABELS: Record<ExternalDbRecordStatus, string> = {
  active: 'Active',
  pinned: 'Pinned Core',
  consolidated: 'Consolidated',
  forgotten: 'Decayed / Archived',
};

export const CATEGORY_LABELS: Record<ExternalDbCategory, string> = {
  episodic: 'Episodic Event',
  semantic: 'Semantic Fact',
  relationship: 'Relationship',
  quest_state: 'Quest State',
  secret: 'Hidden / Secret',
};

export function buildGraphFromExternalDb(
  records: ExternalDbRecordItem[],
  edges: ExternalDbEdgeItem[],
  filters?: {
    query?: string;
    nodeType?: string;
    status?: string;
  }
): ExternalDbGraphData {
  const q = (filters?.query || '').trim().toLowerCase();
  const typeFilter = filters?.nodeType && filters.nodeType !== 'all' ? filters.nodeType : null;
  const statusFilter = filters?.status && filters.status !== 'all' ? filters.status : null;

  const filteredRecords = records.filter((r) => {
    if (typeFilter && r.nodeType !== typeFilter) return false;
    if (statusFilter && r.status !== statusFilter) return false;
    if (q) {
      const hay = `${r.title} ${r.externalKey} ${r.payloadPreview} ${r.tags.join(' ')} ${r.category} ${r.nodeType}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });

  const visibleIds = new Set(filteredRecords.map((r) => r.id));
  const degreeMap = new Map<string, number>();

  const links: GraphLinkDatum[] = [];
  for (const edge of edges) {
    if (!visibleIds.has(edge.sourceRecordId) || !visibleIds.has(edge.targetRecordId)) continue;
    links.push({
      id: edge.id,
      source: edge.sourceRecordId,
      target: edge.targetRecordId,
      relation: edge.relation,
      weight: edge.weight,
    });
    degreeMap.set(edge.sourceRecordId, (degreeMap.get(edge.sourceRecordId) || 0) + 1);
    degreeMap.set(edge.targetRecordId, (degreeMap.get(edge.targetRecordId) || 0) + 1);
  }

  const nodes: GraphNodeDatum[] = filteredRecords.map((r) => {
    const degree = degreeMap.get(r.id) || 0;
    const clampedImp = Math.max(0.1, Math.min(1, Number.isFinite(r.importance) ? r.importance : 0.6));
    const radius = Math.round(13 + clampedImp * 11 + Math.min(degree, 6) * 1.5);
    return {
      id: r.id,
      externalKey: r.externalKey,
      title: r.title,
      nodeType: r.nodeType,
      category: r.category,
      status: r.status,
      importance: clampedImp,
      degree,
      radius,
      color: NODE_TYPE_COLORS[r.nodeType] || '#64748B',
      payloadPreview: r.payloadPreview,
      record: r,
    };
  });

  return { nodes, links };
}

export interface BoardColumnGroup {
  key: string;
  label: string;
  records: ExternalDbRecordItem[];
}

export function groupExternalDbForBoard(
  records: ExternalDbRecordItem[],
  groupBy: 'status' | 'category' | 'nodeType'
): BoardColumnGroup[] {
  const orderedKeys: Array<{ key: string; label: string }> =
    groupBy === 'status'
      ? [
          { key: 'pinned', label: STATUS_LABELS.pinned },
          { key: 'active', label: STATUS_LABELS.active },
          { key: 'consolidated', label: STATUS_LABELS.consolidated },
          { key: 'forgotten', label: STATUS_LABELS.forgotten },
        ]
      : groupBy === 'category'
        ? [
            { key: 'episodic', label: CATEGORY_LABELS.episodic },
            { key: 'relationship', label: CATEGORY_LABELS.relationship },
            { key: 'quest_state', label: CATEGORY_LABELS.quest_state },
            { key: 'semantic', label: CATEGORY_LABELS.semantic },
            { key: 'secret', label: CATEGORY_LABELS.secret },
          ]
        : [
            { key: 'character', label: NODE_TYPE_LABELS.character },
            { key: 'memory', label: NODE_TYPE_LABELS.memory },
            { key: 'location', label: NODE_TYPE_LABELS.location },
            { key: 'quest', label: NODE_TYPE_LABELS.quest },
            { key: 'faction', label: NODE_TYPE_LABELS.faction },
            { key: 'item', label: NODE_TYPE_LABELS.item },
            { key: 'fact', label: NODE_TYPE_LABELS.fact },
          ];

  const buckets = new Map<string, ExternalDbRecordItem[]>();
  for (const col of orderedKeys) buckets.set(col.key, []);

  for (const r of records) {
    const val = String(r[groupBy] || 'active');
    if (!buckets.has(val)) {
      buckets.set(val, []);
      orderedKeys.push({ key: val, label: val });
    }
    buckets.get(val)!.push(r);
  }

  return orderedKeys.map((c) => ({
    key: c.key,
    label: c.label,
    records: (buckets.get(c.key) || []).sort((a, b) => b.importance - a.importance),
  }));
}

export function convertExternalDbToFolioDatabase(
  db: ExternalAppDatabaseRecord,
  records: ExternalDbRecordItem[],
  edges: ExternalDbEdgeItem[]
): {
  title: string;
  icon: string;
  blocks: Array<Omit<NotionBlock, 'id' | 'order' | 'hlc'>>;
  database: NotionDatabase;
} {
  const properties: DatabaseProperty[] = [
    { id: 'prop_title', name: 'Record / Entity', type: 'title', width: 240 },
    {
      id: 'prop_type',
      name: 'Node Type',
      type: 'select',
      options: ['character', 'memory', 'location', 'quest', 'faction', 'item', 'fact'],
      width: 120,
    },
    {
      id: 'prop_status',
      name: 'Status',
      type: 'status',
      options: ['pinned', 'active', 'consolidated', 'forgotten'],
      width: 125,
    },
    {
      id: 'prop_category',
      name: 'Category',
      type: 'select',
      options: ['episodic', 'relationship', 'quest_state', 'semantic', 'secret'],
      width: 130,
    },
    { id: 'prop_importance', name: 'Importance', type: 'number', width: 100 },
    {
      id: 'prop_tags',
      name: 'Tags & Links',
      type: 'multi_select',
      options: Array.from(new Set(records.flatMap((r) => r.tags))).slice(0, 24),
      width: 180,
    },
  ];

  const titleById = new Map(records.map((r) => [r.id, r.title]));
  const hlc = `ext_${Date.now()}`;
  const orderKeys = generateSequentialOrderKeys(Math.max(1, records.length));
  const rows: Record<string, DatabaseRow> = {};

  records.forEach((r, idx) => {
    const connected = edges
      .filter((e) => e.sourceRecordId === r.id || e.targetRecordId === r.id)
      .map((e) =>
        e.sourceRecordId === r.id
          ? `${e.relation}:${titleById.get(e.targetRecordId) || 'record'}`
          : `${titleById.get(e.sourceRecordId) || 'record'}:${e.relation}`
      )
      .slice(0, 3);

    const rowId = `extrow_${r.id}`;
    rows[rowId] = {
      id: rowId,
      order: orderKeys[idx],
      hlc,
      properties: {
        prop_title: r.title,
        prop_type: r.nodeType,
        prop_status: r.status,
        prop_category: r.category,
        prop_importance: Number(r.importance.toFixed(2)),
        prop_tags: [...r.tags, ...connected].slice(0, 6),
      },
    };
  });

  const blocks: Array<Omit<NotionBlock, 'id' | 'order' | 'hlc'>> = [
    {
      type: 'callout',
      icon: '🧠',
      content: `Synced snapshot of External App Database **${db.name}** (\`${db.slug}\`) — ${records.length} encrypted records and ${edges.length} semantic graph edges. Security mode: **${db.securityMode}**.`,
    },
    {
      type: 'paragraph',
      content:
        db.description ||
        'Converted into an encrypted Folio Database Page for Board, Table, List, and Gallery tracking.',
    },
  ];

  return {
    title: `${db.name} (Board Snapshot)`,
    icon: '🕸️',
    blocks,
    database: {
      id: `db_ext_${db.id}_${Date.now().toString(36)}`,
      title: `${db.name} — Memory Board`,
      icon: '🕸️',
      description: db.description,
      defaultView: 'board',
      groupByPropertyId: 'prop_status',
      properties,
      rows,
      hlc,
    },
  };
}

export function generateExternalDbClientSnippets(
  originInput: string,
  slug: string,
  keyId: string
): {
  sshTunnelCommand: string;
  mtlsNginxSnippet: string;
  typescriptSdk: string;
  pythonSdk: string;
} {
  const origin = (originInput || 'http://localhost:3000').replace(/\/$/, '');
  const endpointPath = `/api/ext-db/v1/${slug}/records`;
  const effectiveKeyId = keyId || '<YOUR_KEY_ID>';

  const sshTunnelCommand = [
    '# 1. Open an encrypted SSH tunnel so Folio stays bound to 127.0.0.1 (never exposed publicly)',
    'ssh -i ~/.ssh/folio_game_ed25519 -N -L 127.0.0.1:3000:127.0.0.1:3000 folio-ops@your-vps.example.com',
    '',
    '# 2. Your game backend then writes strictly to http://127.0.0.1:3000' + endpointPath,
  ].join('\n');

  const mtlsNginxSnippet = [
    '# Optional Mutual TLS (mTLS) reverse proxy layer in front of Folio',
    'server {',
    '  listen 443 ssl http2;',
    '  server_name db.your-domain.com;',
    '  ssl_client_certificate /etc/nginx/certs/game-clients-ca.crt;',
    '  ssl_verify_client on;',
    '  location /api/ext-db/v1/ {',
    '    proxy_pass http://127.0.0.1:3000;',
    '    proxy_set_header X-Forwarded-For $remote_addr;',
    '  }',
    '}',
  ].join('\n');

  const typescriptSdk = `import crypto from 'node:crypto';
import fs from 'node:fs';

// Load your Ed25519 private key from server/game-host env or secure file (NEVER ship in public client builds)
const PRIVATE_KEY_PEM = fs.readFileSync(process.env.FOLIO_EXTDB_PRIVATE_KEY_PATH!, 'utf8');
const KEY_ID = '${effectiveKeyId}';
const BASE_URL = '${origin}'; // Or http://127.0.0.1:3000 over SSH tunnel

export async function upsertGameMemory(record: {
  externalKey: string;
  title: string;
  nodeType: 'character' | 'location' | 'memory' | 'quest' | 'faction' | 'item' | 'fact';
  category: 'episodic' | 'semantic' | 'relationship' | 'quest_state' | 'secret';
  importance: number;
  payload: Record<string, unknown>;
}) {
  const path = '${endpointPath}';
  const body = JSON.stringify(record);
  const timestamp = String(Math.floor(Date.now() / 1000));
  const nonce = crypto.randomBytes(16).toString('hex');
  const bodyHash = crypto.createHash('sha256').update(body).digest('hex');
  const canonical = ['POST', path, timestamp, nonce, bodyHash].join('\\n');
  const signature = crypto.sign(null, Buffer.from(canonical, 'utf8'), PRIVATE_KEY_PEM).toString('base64');

  const res = await fetch(\`\${BASE_URL}\${path}\`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Folio-Key-Id': KEY_ID,
      'X-Folio-Timestamp': timestamp,
      'X-Folio-Nonce': nonce,
      'X-Folio-Signature': signature,
    },
    body,
  });
  if (!res.ok) throw new Error(\`Folio DB rejected write (\${res.status}): \${await res.text()}\`);
  return res.json();
}`;

  const pythonSdk = `import base64, hashlib, json, os, secrets, time, urllib.request
from cryptography.hazmat.primitives.serialization import load_pem_private_key

KEY_ID = "${effectiveKeyId}"
BASE_URL = "${origin}"  # Or http://127.0.0.1:3000 via SSH tunnel
PRIVATE_KEY = load_pem_private_key(open(os.environ["FOLIO_EXTDB_PRIVATE_KEY_PATH"], "rb").read(), password=None)

def upsert_npc_memory(external_key: str, title: str, payload: dict, importance: float = 0.8):
    path = "${endpointPath}"
    body = json.dumps({
        "externalKey": external_key,
        "title": title,
        "nodeType": "memory",
        "category": "episodic",
        "importance": importance,
        "payload": payload,
    }).encode("utf-8")
    ts = str(int(time.time()))
    nonce = secrets.token_hex(16)
    body_hash = hashlib.sha256(body).hexdigest()
    canonical = f"POST\\n{path}\\n{ts}\\n{nonce}\\n{body_hash}".encode("utf-8")
    sig = base64.b64encode(PRIVATE_KEY.sign(canonical)).decode("ascii")

    req = urllib.request.Request(
        f"{BASE_URL}{path}",
        data=body,
        method="POST",
        headers={
            "Content-Type": "application/json",
            "X-Folio-Key-Id": KEY_ID,
            "X-Folio-Timestamp": ts,
            "X-Folio-Nonce": nonce,
            "X-Folio-Signature": sig,
        },
    )
    with urllib.request.urlopen(req, timeout=10) as resp:
        return json.loads(resp.read().decode("utf-8"))`;

  return { sshTunnelCommand, mtlsNginxSnippet, typescriptSdk, pythonSdk };
}
