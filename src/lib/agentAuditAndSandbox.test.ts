import test from 'node:test';
import assert from 'node:assert/strict';
import {
  AUDIT_GENESIS_HASH,
  computeAuditEntryHash,
  createSandboxStore,
  executeSandboxRequest,
  redactSensitivePayload,
  verifyAuditHashChain,
  type VerifiableAuditEntry,
} from './agentAuditAndSandbox';

test('redactSensitivePayload masks Bearer tokens, PEM private keys, and secret fields', () => {
  const raw = {
    headers: {
      Authorization: 'Bearer eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.supersecret',
      'X-Custom': 'safe-header',
    },
    privateKeyPem: '-----BEGIN PRIVATE KEY-----\nMC4CAQAwBQYDK2VwBCIEIHFakeKeyData\n-----END PRIVATE KEY-----',
    client_secret: 'shh_top_secret_value',
    note: 'Called with sk-proj-1234567890abcdef1234',
  };

  const clean = redactSensitivePayload(raw) as Record<string, unknown>;
  const headers = clean.headers as Record<string, unknown>;
  assert.equal(headers.Authorization, '[REDACTED]');
  assert.equal(headers['X-Custom'], 'safe-header');
  assert.equal(clean.privateKeyPem, '[REDACTED]');
  assert.equal(clean.client_secret, '[REDACTED]');
  assert.equal(clean.note, 'Called with [REDACTED_API_KEY]');
});

test('verifyAuditHashChain validates intact chain and detects tampering on negative path', () => {
  const ts1 = '2026-11-22T10:00:00.000Z';
  const req1 = JSON.stringify({ method: 'tools/list' });
  const res1 = JSON.stringify({ tools: [] });
  const h1 = computeAuditEntryHash({
    seq: 1,
    prevHash: AUDIT_GENESIS_HASH,
    environment: 'production',
    protocol: 'MCP',
    actor: 'Claude Code',
    method: 'POST',
    path: '/api/mcp',
    toolName: 'tools/list',
    targetResource: 'mcp:tools',
    statusCode: 200,
    requestPayloadJson: req1,
    responsePayloadJson: res1,
    createdAtIso: ts1,
  });

  const ts2 = '2026-11-22T10:01:00.000Z';
  const req2 = JSON.stringify({ title: 'Mock' });
  const res2 = JSON.stringify({ ok: true });
  const h2 = computeAuditEntryHash({
    seq: 2,
    prevHash: h1,
    environment: 'sandbox',
    protocol: 'MCP',
    actor: 'Codex',
    method: 'POST',
    path: '/api/mcp',
    toolName: 'create_page',
    targetResource: 'page:sbx-3',
    statusCode: 200,
    requestPayloadJson: req2,
    responsePayloadJson: res2,
    createdAtIso: ts2,
  });

  const entries: VerifiableAuditEntry[] = [
    {
      id: 'e1',
      seq: 1,
      prevHash: AUDIT_GENESIS_HASH,
      entryHash: h1,
      environment: 'production',
      protocol: 'MCP',
      actor: 'Claude Code',
      method: 'POST',
      path: '/api/mcp',
      toolName: 'tools/list',
      targetResource: 'mcp:tools',
      statusCode: 200,
      requestPayloadJson: req1,
      responsePayloadJson: res1,
      createdAtIso: ts1,
    },
    {
      id: 'e2',
      seq: 2,
      prevHash: h1,
      entryHash: h2,
      environment: 'sandbox',
      protocol: 'MCP',
      actor: 'Codex',
      method: 'POST',
      path: '/api/mcp',
      toolName: 'create_page',
      targetResource: 'page:sbx-3',
      statusCode: 200,
      requestPayloadJson: req2,
      responsePayloadJson: res2,
      createdAtIso: ts2,
    },
  ];

  const okRes = verifyAuditHashChain(entries);
  assert.equal(okRes.valid, true);
  assert.equal(okRes.checkedCount, 2);
  assert.equal(okRes.latestHash, h2);

  // Negative path: tamper with entry 1 payload after logging
  const tampered = entries.map((e) =>
    e.seq === 1 ? { ...e, responsePayloadJson: JSON.stringify({ tools: ['injected'] }) } : e
  );
  const badRes = verifyAuditHashChain(tampered);
  assert.equal(badRes.valid, false);
  assert.equal(badRes.brokenAtSeq, 1);
  assert.equal(badRes.brokenEntryId, 'e1');
});

test('Sandbox store isolates MCP and REST mutations with productionRowsTouched === 0', () => {
  const store = createSandboxStore();
  const initialThreads = store.threads.length;
  const initialPages = store.pages.length;

  const mcpRes = executeSandboxRequest(store, {
    method: 'POST',
    path: '/api/mcp',
    actor: 'Codex',
    body: {
      jsonrpc: '2.0',
      id: 7,
      method: 'tools/call',
      params: {
        name: 'create_handoff_thread',
        arguments: {
          title: 'AWAITING CLAUDE: Verify sandbox isolation',
          toAgent: 'Claude',
        },
      },
    },
  });

  assert.equal(mcpRes.sandbox, true);
  assert.equal(mcpRes.productionRowsTouched, 0);
  assert.equal(mcpRes.statusCode, 200);
  assert.equal(mcpRes.toolName, 'create_handoff_thread');
  assert.equal(store.threads.length, initialThreads + 1);
  assert.equal(mcpRes.sandboxState.mutations.created, 1);

  const pageRes = executeSandboxRequest(store, {
    method: 'POST',
    path: '/api/v1/pages',
    body: { title: 'Sandbox Draft Note', markdown: '# Isolated' },
  });
  assert.equal(pageRes.statusCode, 201);
  assert.equal(store.pages.length, initialPages + 1);
  assert.equal(pageRes.sandboxState.mutations.created, 2);

  // Fresh reset returns clean baseline
  const fresh = createSandboxStore();
  assert.equal(fresh.threads.length, initialThreads);
  assert.equal(fresh.mutations.created, 0);
});
