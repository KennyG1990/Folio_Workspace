import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  generateEd25519KeyPair,
  ipMatchesAllowlist,
  NonceReplayCache,
  parseOpenSshEd25519ToPem,
  signExternalDbRequest,
  verifyExternalDbSignedRequest,
} from './externalDbSecurity';
import {
  buildGraphFromExternalDb,
  convertExternalDbToFolioDatabase,
  groupExternalDbForBoard,
} from './externalDbGraph';
import type {
  ExternalAppDatabaseRecord,
  ExternalDbEdgeItem,
  ExternalDbRecordItem,
} from '../types/notion';

describe('External App Database Ed25519 SSH-Style Security', () => {
  it('generates Ed25519 keypairs, round-trips OpenSSH public keys, and verifies signed requests', () => {
    const { publicKeyRecord, privateKeyPem } = generateEd25519KeyPair('elderglen-game-server', [
      'read',
      'write',
    ]);
    assert.ok(publicKeyRecord.sshPublicKey.startsWith('ssh-ed25519 '));
    assert.ok(publicKeyRecord.fingerprint.startsWith('SHA256:'));

    // Round-trip OpenSSH public key back to PEM
    const parsedPem = parseOpenSshEd25519ToPem(publicKeyRecord.sshPublicKey);
    assert.ok(parsedPem.includes('BEGIN PUBLIC KEY'));

    const replayCache = new NonceReplayCache();
    const nowMs = 1_750_000_000_000;
    const timestamp = String(Math.floor(nowMs / 1000));
    const nonce = 'nonce_abc1234567890';
    const bodyRaw = JSON.stringify({ externalKey: 'npc_lyra', title: 'Lyra remembers betrayal' });
    const path = '/api/ext-db/v1/elderglen/records';

    const signature = signExternalDbRequest({
      privateKeyPem,
      method: 'POST',
      path,
      timestamp,
      nonce,
      bodyRaw,
    });

    const okRes = verifyExternalDbSignedRequest({
      securityMode: 'ed25519_ssh_sig',
      allowedPublicKeys: [publicKeyRecord],
      ipAllowlist: ['127.0.0.1', '10.0.0.0/8'],
      requireTimestampWindowSec: 300,
      requiredScope: 'write',
      clientIp: '127.0.0.1',
      method: 'POST',
      path,
      bodyRaw,
      headers: { keyId: publicKeyRecord.id, timestamp, nonce, signature },
      replayCache,
      nowMs,
    });
    assert.equal(okRes.ok, true);
    assert.equal(okRes.statusCode, 200);

    // Negative path 1: Replay of exact same nonce must be rejected (401)
    const replayRes = verifyExternalDbSignedRequest({
      securityMode: 'ed25519_ssh_sig',
      allowedPublicKeys: [publicKeyRecord],
      ipAllowlist: ['127.0.0.1'],
      requireTimestampWindowSec: 300,
      requiredScope: 'write',
      clientIp: '127.0.0.1',
      method: 'POST',
      path,
      bodyRaw,
      headers: { keyId: publicKeyRecord.id, timestamp, nonce, signature },
      replayCache,
      nowMs: nowMs + 1000,
    });
    assert.equal(replayRes.ok, false);
    assert.equal(replayRes.statusCode, 401);
    assert.match(replayRes.reason, /Replay attack/i);

    // Negative path 2: Tampered request body must be rejected (401)
    const tamperedRes = verifyExternalDbSignedRequest({
      securityMode: 'ed25519_ssh_sig',
      allowedPublicKeys: [publicKeyRecord],
      ipAllowlist: ['127.0.0.1'],
      requireTimestampWindowSec: 300,
      requiredScope: 'write',
      clientIp: '127.0.0.1',
      method: 'POST',
      path,
      bodyRaw: bodyRaw.replace('betrayal', 'trust'),
      headers: { keyId: publicKeyRecord.id, timestamp, nonce: 'nonce_fresh_999999', signature },
      replayCache,
      nowMs,
    });
    assert.equal(tamperedRes.ok, false);
    assert.equal(tamperedRes.statusCode, 401);

    // Negative path 3: Stale timestamp outside 300s window rejected (401)
    const staleTs = String(Math.floor(nowMs / 1000) - 900);
    const staleSig = signExternalDbRequest({
      privateKeyPem,
      method: 'POST',
      path,
      timestamp: staleTs,
      nonce: 'nonce_stale_123456',
      bodyRaw,
    });
    const staleRes = verifyExternalDbSignedRequest({
      securityMode: 'ed25519_ssh_sig',
      allowedPublicKeys: [publicKeyRecord],
      ipAllowlist: ['127.0.0.1'],
      requireTimestampWindowSec: 300,
      requiredScope: 'write',
      clientIp: '127.0.0.1',
      method: 'POST',
      path,
      bodyRaw,
      headers: { keyId: publicKeyRecord.id, timestamp: staleTs, nonce: 'nonce_stale_123456', signature: staleSig },
      replayCache,
      nowMs,
    });
    assert.equal(staleRes.ok, false);
    assert.equal(staleRes.statusCode, 401);

    // Negative path 4: SSH-Tunnel-Only blocks non-loopback IP (403)
    const nonLoopback = verifyExternalDbSignedRequest({
      securityMode: 'ssh_tunnel_only',
      allowedPublicKeys: [publicKeyRecord],
      ipAllowlist: ['*'],
      requireTimestampWindowSec: 300,
      requiredScope: 'read',
      clientIp: '203.0.113.42',
      method: 'GET',
      path,
      bodyRaw: '',
      headers: { keyId: publicKeyRecord.id, timestamp, nonce: 'nonce_loop_123456', signature },
      replayCache,
      nowMs,
    });
    assert.equal(nonLoopback.ok, false);
    assert.equal(nonLoopback.statusCode, 403);
  });

  it('matches IPv4 CIDR ranges and IPv6-mapped loopback cleanly', () => {
    assert.equal(ipMatchesAllowlist('::ffff:127.0.0.1', ['127.0.0.1']), true);
    assert.equal(ipMatchesAllowlist('10.24.1.9', ['10.0.0.0/8']), true);
    assert.equal(ipMatchesAllowlist('192.168.5.12', ['10.0.0.0/8']), false);
  });
});

describe('External DB Graph, Board & Folio Page Conversion', () => {
  const sampleRecords: ExternalDbRecordItem[] = [
    {
      id: 'rec_1',
      databaseId: 'db_1',
      saveSlot: 'main',
      gameTurn: 22,
      externalKey: 'npc_lyra',
      title: 'Lyra the Alchemist',
      nodeType: 'character',
      category: 'relationship',
      status: 'pinned',
      importance: 0.95,
      tags: ['npc', 'guild'],
      payload: { trust: -0.6, faction: 'Iron Compass' },
      payloadPreview: 'Alchemist at Shattered Lantern; distrusts player.',
      sourceApp: 'elderglen-rpg',
      createdAt: '2026-11-22T00:00:00Z',
      updatedAt: '2026-11-22T00:00:00Z',
    },
    {
      id: 'rec_2',
      databaseId: 'db_1',
      saveSlot: 'main',
      gameTurn: 42,
      externalKey: 'mem_betrayal',
      title: 'Player stole Moonstone vial',
      nodeType: 'memory',
      category: 'episodic',
      status: 'active',
      importance: 0.88,
      tags: ['crime'],
      payload: { turn: 42, witness: 'Lyra' },
      payloadPreview: 'Witnessed on turn 42 inside Shattered Lantern.',
      sourceApp: 'elderglen-rpg',
      createdAt: '2026-11-22T01:00:00Z',
      updatedAt: '2026-11-22T01:00:00Z',
    },
  ];
  const sampleEdges: ExternalDbEdgeItem[] = [
    {
      id: 'edge_1',
      databaseId: 'db_1',
      saveSlot: 'main',
      gameTurn: 42,
      sourceRecordId: 'rec_1',
      targetRecordId: 'rec_2',
      relation: 'remembers',
      weight: 0.9,
      metadata: {},
      createdAt: '2026-11-22T01:00:00Z',
    },
  ];

  it('builds D3 graph data, groups Kanban board columns, and converts to a Folio Database Page', () => {
    const graph = buildGraphFromExternalDb(sampleRecords, sampleEdges);
    assert.equal(graph.nodes.length, 2);
    assert.equal(graph.links.length, 1);
    assert.equal(graph.nodes[0].degree, 1);

    const boardCols = groupExternalDbForBoard(sampleRecords, 'status');
    const pinnedCol = boardCols.find((c) => c.key === 'pinned');
    assert.equal(pinnedCol?.records.length, 1);

    const fakeDb: ExternalAppDatabaseRecord = {
      id: 'db_1',
      slug: 'elderglen-rpg',
      name: 'Elderglen RPG',
      appType: 'ai_game_memory',
      description: 'NPC memories',
      encryptionMode: 'aes_256_gcm_at_rest',
      securityMode: 'ed25519_ssh_sig',
      allowedPublicKeys: [],
      ipAllowlist: ['127.0.0.1'],
      requireTimestampWindowSec: 300,
      rateLimitPerMinute: 120,
      defaultView: 'graph',
      boardGroupField: 'status',
      recordCount: 2,
      edgeCount: 1,
      lastWriteAt: null,
      createdAt: '2026-11-22T00:00:00Z',
      updatedAt: '2026-11-22T00:00:00Z',
    };

    const converted = convertExternalDbToFolioDatabase(fakeDb, sampleRecords, sampleEdges);
    const convertedRows = Object.values(converted.database.rows);
    assert.equal(convertedRows.length, 2);
    assert.equal(converted.database.defaultView, 'board');
    assert.ok(
      Array.isArray(convertedRows[0].properties.prop_tags) &&
        convertedRows[0].properties.prop_tags.some((t) => String(t).includes('remembers'))
    );
  });
});
