import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { execFileSync } from 'node:child_process';
import { PrismaClient } from '@prisma/client';
import {
  computeGitBlobSha1,
  computeSha256Hex,
} from './githubAgentScaleEngine';
import {
  dryRunCheckoutFreeChangeset,
  ensureAgentScaleGitHubSeeded,
  getGitHubIntentTriageDigest,
  landCheckoutFreeChangeset,
  listChangesetReceipts,
  listRepoSuperfans,
  rollbackCheckoutFreeChangeset,
  runSingleSuperfanSweep,
  sweepAllRepoSuperfans,
} from '../server/githubAgentScaleService';
import { executeDelegatedTool, type DelegationActorContext } from '../server/delegationService';
import { encryptSecretValue } from '../server/secretsVault';
import { seedDefaultGitHubHub } from '../server/githubHub';

let tmpDir = '';
let tmpDbPath = '';
let prisma: PrismaClient;

before(async () => {
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'folio-agent-scale-suite-'));
  tmpDbPath = path.join(tmpDir, 'folio-isolated.db');
  // Build a fresh database from the schema rather than copying a local
  // prisma/folio.db, which is per-install data and is not in the repo.
  execFileSync(
    process.execPath,
    [
      path.resolve(process.cwd(), 'node_modules/prisma/build/index.js'),
      'db',
      'push',
      '--schema',
      path.resolve(process.cwd(), 'prisma/schema.prisma'),
      '--skip-generate',
    ],
    {
      env: { ...process.env, DATABASE_URL: `file:${tmpDbPath}` },
      stdio: 'pipe',
    }
  );

  prisma = new PrismaClient({
    datasources: {
      db: {
        url: `file:${tmpDbPath}`,
      },
    },
  });
  await prisma.$connect();
  await seedDefaultGitHubHub(prisma);
  await ensureAgentScaleGitHubSeeded(prisma);
});

after(async () => {
  if (prisma) {
    await prisma.$disconnect();
  }
  if (tmpDir && fs.existsSync(tmpDir)) {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('25-way concurrent agent CAS race: exactly 1 writer commits, 24 reject cleanly with 409 CAS_SHA_CONFLICT, 0 lost updates', async () => {
  const targetDoc = await prisma.gitHubMirroredDoc.findUnique({
    where: {
      repoFullName_filePath: {
        repoFullName: 'KennyG1990/X4_Forge',
        filePath: 'README.md',
      },
    },
  });
  assert.ok(targetDoc, 'Expected seeded KennyG1990/X4_Forge README.md');

  const initialSha = targetDoc.sha;
  const initialMarkdown = targetDoc.rawMarkdown;
  const initialSha256 = computeSha256Hex(initialMarkdown);

  // Launch 25 simultaneous concurrent writes all holding the SAME base SHA
  const racers = Array.from({ length: 25 }, (_, idx) =>
    landCheckoutFreeChangeset(prisma, {
      repo: 'KennyG1990/X4_Forge',
      branch: 'main',
      commitMessage: `docs(race): concurrent agent update #${idx}`,
      authorActor: `agent-racer-${idx}`,
      mode: 'staged_local',
      files: [
        {
          filePath: 'README.md',
          content: `${initialMarkdown}\n\n## Concurrent Section by Agent #${idx}\nVerified atomic lock.\n`,
          expectedBaseSha: initialSha,
        },
      ],
    })
  );

  const outcomes = await Promise.all(racers);
  const winners = outcomes.filter((o) => o.ok);
  const conflicts = outcomes.filter((o) => !o.ok);

  assert.equal(winners.length, 1, `Expected exactly 1 CAS winner, got ${winners.length}`);
  assert.equal(conflicts.length, 24, `Expected 24 CAS losers, got ${conflicts.length}`);
  assert.equal(winners[0].statusCode, 201);

  for (const loser of conflicts) {
    assert.equal(loser.statusCode, 409);
    assert.equal(loser.errorCode, 'CAS_SHA_CONFLICT');
  }

  // Verify pre-write backup in ClerkArchiveEntry matches exact SHA-256 of initialMarkdown
  const archiveIds = winners[0].receipt!.beforeArchiveIds;
  assert.equal(archiveIds.length, 1);
  const vaultEntry = await prisma.clerkArchiveEntry.findUnique({
    where: { id: archiveIds[0] },
  });
  assert.ok(vaultEntry);
  assert.equal(vaultEntry.contentHash, initialSha256);
  assert.equal(vaultEntry.verbatimText, initialMarkdown);

  // Restore original state cleanly and verify byte-exact restoration
  const rb = await rollbackCheckoutFreeChangeset(prisma, {
    receiptId: winners[0].receipt!.id,
    actorName: 'race-cleanup',
  });
  assert.equal(rb.ok, true);

  const restoredDoc = await prisma.gitHubMirroredDoc.findUnique({
    where: {
      repoFullName_filePath: {
        repoFullName: 'KennyG1990/X4_Forge',
        filePath: 'README.md',
      },
    },
  });
  assert.ok(restoredDoc);
  assert.equal(restoredDoc.rawMarkdown, initialMarkdown);
  assert.equal(restoredDoc.sha, initialSha);
});

test('multi-revision chain (v0 -> v1 -> v2 -> v3): blocks out-of-order rollback clobber, then restores byte-for-byte Unicode & SHA chain', async () => {
  const v0 = await prisma.gitHubMirroredDoc.findUnique({
    where: {
      repoFullName_filePath: {
        repoFullName: 'KennyG1990/Deckwright',
        filePath: 'docs/ARCHITECTURE.md',
      },
    },
  });
  assert.ok(v0);

  const v1Text = `${v0.rawMarkdown}\n\n## Revision 1 — 日本語 & Emoji 🚀\nAdded first deterministic layer.\n`;
  const r1 = await landCheckoutFreeChangeset(prisma, {
    repo: 'KennyG1990/Deckwright',
    commitMessage: 'docs(arch): revision 1 unicode expansion',
    mode: 'staged_local',
    files: [{ filePath: 'docs/ARCHITECTURE.md', content: v1Text, expectedBaseSha: v0.sha }],
  });
  assert.equal(r1.ok, true);
  const sha1 = computeGitBlobSha1(v1Text);
  assert.equal(r1.receipt!.files[0].afterSha, sha1);

  const v2Text = `${v1Text}\n## Revision 2 — Runner Pinning\n3x3 Mini-PC runner verified.\n`;
  const r2 = await landCheckoutFreeChangeset(prisma, {
    repo: 'KennyG1990/Deckwright',
    commitMessage: 'docs(arch): revision 2 runner pinning',
    mode: 'staged_local',
    files: [{ filePath: 'docs/ARCHITECTURE.md', content: v2Text, expectedBaseSha: sha1 }],
  });
  assert.equal(r2.ok, true);
  const sha2 = computeGitBlobSha1(v2Text);

  const v3Text = `${v2Text}\n## Revision 3 — Zero Data Loss\n Vault SHA-256 check enabled.\n`;
  const r3 = await landCheckoutFreeChangeset(prisma, {
    repo: 'KennyG1990/Deckwright',
    commitMessage: 'docs(arch): revision 3 vault check',
    mode: 'staged_local',
    files: [{ filePath: 'docs/ARCHITECTURE.md', content: v3Text, expectedBaseSha: sha2 }],
  });
  assert.equal(r3.ok, true);

  // Attempting to roll back r1 while r3 is live MUST reject with 409 ROLLBACK_NEWER_EDIT_CONFLICT!
  const outOfOrder = await rollbackCheckoutFreeChangeset(prisma, {
    receiptId: r1.receipt!.id,
    actorName: 'operator',
  });
  assert.equal(outOfOrder.ok, false);
  assert.equal(outOfOrder.statusCode, 409);
  assert.equal(outOfOrder.errorCode, 'ROLLBACK_NEWER_EDIT_CONFLICT');

  // Sequential rollback r3 -> r2 -> r1 -> v0
  const rb3 = await rollbackCheckoutFreeChangeset(prisma, { receiptId: r3.receipt!.id });
  assert.equal(rb3.ok, true);
  const afterRb3 = await prisma.gitHubMirroredDoc.findUniqueOrThrow({ where: { id: v0.id } });
  assert.equal(afterRb3.rawMarkdown, v2Text);
  assert.equal(afterRb3.sha, sha2);

  // Re-rolling back an already rolled-back receipt rejects with 409 ALREADY_ROLLED_BACK
  const doubleRb = await rollbackCheckoutFreeChangeset(prisma, { receiptId: r3.receipt!.id });
  assert.equal(doubleRb.ok, false);
  assert.equal(doubleRb.statusCode, 409);
  assert.equal(doubleRb.errorCode, 'ALREADY_ROLLED_BACK');

  const rb2 = await rollbackCheckoutFreeChangeset(prisma, { receiptId: r2.receipt!.id });
  assert.equal(rb2.ok, true);
  const rb1 = await rollbackCheckoutFreeChangeset(prisma, { receiptId: r1.receipt!.id });
  assert.equal(rb1.ok, true);

  const finalDoc = await prisma.gitHubMirroredDoc.findUniqueOrThrow({ where: { id: v0.id } });
  assert.equal(finalDoc.rawMarkdown, v0.rawMarkdown);
  assert.equal(finalDoc.sha, v0.sha);
});

test('CREATE_ONLY new document creation, duplicate-create rejection, and clean rollback removal', async () => {
  const newPath = 'docs/LOAD_ORDER_SPEC.md';
  const body = '# Mod Load Order Specification\n\n## Deterministic Rules\n- Load core assets before fleet overrides.\n';

  const created = await landCheckoutFreeChangeset(prisma, {
    repo: 'KennyG1990/X4_Forge',
    commitMessage: 'docs(x4): add mod load order specification',
    mode: 'staged_local',
    files: [{ filePath: newPath, content: body, expectedBaseSha: 'CREATE_ONLY' }],
  });
  assert.equal(created.ok, true);
  assert.equal(created.statusCode, 201);

  const mirrored = await prisma.gitHubMirroredDoc.findUnique({
    where: {
      repoFullName_filePath: {
        repoFullName: 'KennyG1990/X4_Forge',
        filePath: newPath,
      },
    },
  });
  assert.ok(mirrored);
  assert.equal(mirrored.rawMarkdown, body);

  // Second CREATE_ONLY on the now-existing file MUST reject with 409 CAS_CREATE_ONLY_EXISTS
  const dupCreate = await landCheckoutFreeChangeset(prisma, {
    repo: 'KennyG1990/X4_Forge',
    commitMessage: 'docs(x4): accidental duplicate create',
    mode: 'staged_local',
    files: [{ filePath: newPath, content: body + '\nextra', expectedBaseSha: 'CREATE_ONLY' }],
  });
  assert.equal(dupCreate.ok, false);
  assert.equal(dupCreate.statusCode, 409);
  assert.equal(dupCreate.errorCode, 'CAS_CREATE_ONLY_EXISTS');

  // Rollback removes newly created file cleanly from both GitHubMirroredDoc & AgentDocumentIndex
  const rb = await rollbackCheckoutFreeChangeset(prisma, {
    receiptId: created.receipt!.id,
  });
  assert.equal(rb.ok, true);

  const afterMirror = await prisma.gitHubMirroredDoc.findUnique({
    where: {
      repoFullName_filePath: {
        repoFullName: 'KennyG1990/X4_Forge',
        filePath: newPath,
      },
    },
  });
  assert.equal(afterMirror, null);
  if (mirrored.agentDocId) {
    const afterIndex = await prisma.agentDocumentIndex.findUnique({
      where: { id: mirrored.agentDocId },
    });
    assert.equal(afterIndex, null);
  }
});

test('SHA-256 vault bit-rot detection aborts rollback rather than writing corrupted backup bytes', async () => {
  const doc = await prisma.gitHubMirroredDoc.findUniqueOrThrow({
    where: {
      repoFullName_filePath: {
        repoFullName: 'KennyG1990/Folio_Workspace',
        filePath: '__OVERVIEW__.md',
      },
    },
  });
  const originalContent = doc.rawMarkdown;
  const originalSha = doc.sha;

  const updatedText = `${originalContent}\n\n## Integrity Check Note\nTesting vault SHA-256 bit-rot guard.\n`;
  const landed = await landCheckoutFreeChangeset(prisma, {
    repo: 'KennyG1990/Folio_Workspace',
    commitMessage: 'docs(folio): test vault bit-rot guard',
    mode: 'staged_local',
    files: [{ filePath: '__OVERVIEW__.md', content: updatedText, expectedBaseSha: originalSha }],
  });
  assert.equal(landed.ok, true);
  const archiveId = landed.receipt!.beforeArchiveIds[0];
  assert.ok(archiveId);

  // Simulate disk/storage corruption on the archived verbatimText
  await prisma.clerkArchiveEntry.update({
    where: { id: archiveId },
    data: { verbatimText: 'CORRUPTED_BYTES_DO_NOT_RESTORE' },
  });

  const tamperedRollback = await rollbackCheckoutFreeChangeset(prisma, {
    receiptId: landed.receipt!.id,
  });
  assert.equal(tamperedRollback.ok, false);
  assert.equal(tamperedRollback.errorCode, 'VAULT_INTEGRITY_ERROR');

  // Verify live document was NOT overwritten with corrupted bytes!
  const stillIntact = await prisma.gitHubMirroredDoc.findUniqueOrThrow({ where: { id: doc.id } });
  assert.equal(stillIntact.rawMarkdown, updatedText);

  // Repair archive entry and verify clean rollback succeeds
  await prisma.clerkArchiveEntry.update({
    where: { id: archiveId },
    data: { verbatimText: originalContent },
  });
  const cleanRollback = await rollbackCheckoutFreeChangeset(prisma, {
    receiptId: landed.receipt!.id,
  });
  assert.equal(cleanRollback.ok, true);
});

test('idempotencyKey guarantees exact-once replay and rejects payload tampering with 409 IDEMPOTENCY_PAYLOAD_MISMATCH', async () => {
  const idemKey = 'idem-x4-new-doc-001';
  const payload = {
    repo: 'KennyG1990/X4_Forge',
    commitMessage: 'docs: add idempotent release note',
    idempotencyKey: idemKey,
    mode: 'staged_local' as const,
    files: [
      {
        filePath: 'docs/IDEMPOTENT_NOTE.md',
        content: '# Idempotent Release Note\n\nSafe against network retries.\n',
        expectedBaseSha: 'CREATE_ONLY',
      },
    ],
  };

  const first = await landCheckoutFreeChangeset(prisma, payload);
  assert.equal(first.ok, true);
  assert.equal(first.statusCode, 201);
  assert.equal(Boolean(first.idempotentReplay), false);

  // Exact retry returns 200 idempotentReplay: true with the exact same receipt ID
  const replay = await landCheckoutFreeChangeset(prisma, payload);
  assert.equal(replay.ok, true);
  assert.equal(replay.statusCode, 200);
  assert.equal(replay.idempotentReplay, true);
  assert.equal(replay.receipt!.id, first.receipt!.id);

  // Reusing same idempotencyKey with altered content rejects with 409
  const mismatch = await landCheckoutFreeChangeset(prisma, {
    ...payload,
    files: [
      {
        filePath: 'docs/IDEMPOTENT_NOTE.md',
        content: '# Altered Payload\n\nMust be rejected!\n',
        expectedBaseSha: 'CREATE_ONLY',
      },
    ],
  });
  assert.equal(mismatch.ok, false);
  assert.equal(mismatch.statusCode, 409);
  assert.equal(mismatch.errorCode, 'IDEMPOTENCY_PAYLOAD_MISMATCH');

  await rollbackCheckoutFreeChangeset(prisma, { receiptId: first.receipt!.id });
});

test('live_github Git Data API 6-step protocol enforces force:false and preserves local SQLite unmodified on mid-flight 500 or 422 remote race', async () => {
  // Store an encrypted test token in isolated test DB so live_github mode exercises executeLiveGitHubGitDataCommit
  const enc = encryptSecretValue('test_ephemeral_token_for_mock_fetch_only');
  await prisma.gitHubConnection.upsert({
    where: { id: 'default' },
    create: {
      id: 'default',
      githubUserId: '99999',
      login: 'KennyG1990',
      name: 'Kenny',
      avatarUrl: '',
      scopes: 'repo',
      encryptedAccessToken: enc.encryptedValue,
      iv: enc.iv,
      authTag: enc.authTag,
    },
    update: {
      encryptedAccessToken: enc.encryptedValue,
      iv: enc.iv,
      authTag: enc.authTag,
    },
  });

  const doc = await prisma.gitHubMirroredDoc.findUniqueOrThrow({
    where: {
      repoFullName_filePath: {
        repoFullName: 'KennyG1990/X4_Forge',
        filePath: 'README.md',
      },
    },
  });
  const beforeReceiptsCount = (await listChangesetReceipts(prisma, { repo: 'KennyG1990/X4_Forge', limit: 100 })).length;

  const baseHeadSha = '1111111111111111111111111111111111111111';
  const baseTreeSha = '2222222222222222222222222222222222222222';
  const newBlobSha = '3333333333333333333333333333333333333333';
  const newTreeSha = '4444444444444444444444444444444444444444';
  const newCommitSha = '5555555555555555555555555555555555555555';

  // Fault A: Mid-flight HTTP 500 on POST /git/trees -> local SQLite MUST remain untouched!
  const midFlight500Fetch: typeof fetch = async (input) => {
    const url = String(input);
    if (url.endsWith('/git/ref/heads/main')) {
      return new Response(JSON.stringify({ object: { sha: baseHeadSha } }), { status: 200 });
    }
    if (url.endsWith(`/git/commits/${baseHeadSha}`)) {
      return new Response(JSON.stringify({ tree: { sha: baseTreeSha } }), { status: 200 });
    }
    if (url.endsWith('/git/blobs')) {
      return new Response(JSON.stringify({ sha: newBlobSha }), { status: 201 });
    }
    if (url.endsWith('/git/trees')) {
      return new Response('Upstream GitHub 500', { status: 500 });
    }
    throw new Error(`Unexpected URL ${url}`);
  };

  const fail500 = await landCheckoutFreeChangeset(prisma, {
    repo: 'KennyG1990/X4_Forge',
    commitMessage: 'docs: mid-flight 500 fault test',
    mode: 'live_github',
    fetchImpl: midFlight500Fetch,
    files: [
      {
        filePath: 'README.md',
        content: `${doc.rawMarkdown}\n\n## Should Not Persist On 500\n`,
        expectedBaseSha: doc.sha,
      },
    ],
  });
  assert.equal(fail500.ok, false);
  assert.equal(fail500.statusCode, 502);
  assert.equal(fail500.errorCode, 'GITHUB_GIT_DATA_API_FAILED');

  // Fault B: Remote non-fast-forward race (HTTP 422 on PATCH /git/refs/heads/main) -> 409 CAS_REMOTE_REF_CONFLICT, local SQLite untouched!
  let observedPatchBody: { sha?: string; force?: boolean } | null = null;
  const race422Fetch: typeof fetch = async (input, init) => {
    const url = String(input);
    if (url.endsWith('/git/ref/heads/main')) {
      return new Response(JSON.stringify({ object: { sha: baseHeadSha } }), { status: 200 });
    }
    if (url.endsWith(`/git/commits/${baseHeadSha}`)) {
      return new Response(JSON.stringify({ tree: { sha: baseTreeSha } }), { status: 200 });
    }
    if (url.endsWith('/git/blobs')) {
      return new Response(JSON.stringify({ sha: newBlobSha }), { status: 201 });
    }
    if (url.endsWith('/git/trees')) {
      return new Response(JSON.stringify({ sha: newTreeSha }), { status: 201 });
    }
    if (url.endsWith('/git/commits')) {
      return new Response(JSON.stringify({ sha: newCommitSha }), { status: 201 });
    }
    if (url.endsWith('/git/refs/heads/main') && init?.method === 'PATCH') {
      observedPatchBody = JSON.parse(String(init.body));
      return new Response(JSON.stringify({ message: 'Update is not a fast forward' }), { status: 422 });
    }
    throw new Error(`Unexpected URL ${url}`);
  };

  const fail422 = await landCheckoutFreeChangeset(prisma, {
    repo: 'KennyG1990/X4_Forge',
    commitMessage: 'docs: remote branch race test',
    mode: 'live_github',
    fetchImpl: race422Fetch,
    files: [
      {
        filePath: 'README.md',
        content: `${doc.rawMarkdown}\n\n## Should Not Persist On 422\n`,
        expectedBaseSha: doc.sha,
      },
    ],
  });
  assert.equal(fail422.ok, false);
  assert.equal(fail422.statusCode, 409);
  assert.equal(fail422.errorCode, 'CAS_REMOTE_REF_CONFLICT');
  assert.deepEqual(observedPatchBody, { sha: newCommitSha, force: false });

  const afterFaultDoc = await prisma.gitHubMirroredDoc.findUniqueOrThrow({ where: { id: doc.id } });
  assert.equal(afterFaultDoc.rawMarkdown, doc.rawMarkdown);
  assert.equal(afterFaultDoc.sha, doc.sha);
  const afterFaultReceiptsCount = (await listChangesetReceipts(prisma, { repo: 'KennyG1990/X4_Forge', limit: 100 })).length;
  assert.equal(afterFaultReceiptsCount, beforeReceiptsCount);

  // Success path: All 6 Git Data steps succeed with force: false
  const okFetch: typeof fetch = async (input, init) => {
    const url = String(input);
    if (url.endsWith('/git/refs/heads/main') && init?.method === 'PATCH') {
      const parsed = JSON.parse(String(init.body));
      assert.equal(parsed.force, false, 'live_github must NEVER send force: true');
      return new Response(JSON.stringify({ object: { sha: newCommitSha } }), { status: 200 });
    }
    return race422Fetch(input, init);
  };

  const liveOk = await landCheckoutFreeChangeset(prisma, {
    repo: 'KennyG1990/X4_Forge',
    commitMessage: 'docs(live): verified 6-step Git Data commit',
    mode: 'live_github',
    fetchImpl: okFetch,
    files: [
      {
        filePath: 'README.md',
        content: `${doc.rawMarkdown}\n\n## Verified Git Data Commit\nLanded without git clone.\n`,
        expectedBaseSha: doc.sha,
      },
    ],
  });
  assert.equal(liveOk.ok, true);
  assert.equal(liveOk.statusCode, 201);
  assert.equal(liveOk.receipt!.executionMode, 'live_github');
  assert.equal(liveOk.receipt!.resultCommitSha, newCommitSha);

  await rollbackCheckoutFreeChangeset(prisma, { receiptId: liveOk.receipt!.id });
});

test('Folio Delegate RBAC, repo confinement, non-admin destructive override block, and Superfan 403 isolation', async () => {
  const readOnlyActor: DelegationActorContext = {
    id: 'actor_readonly',
    clientId: 'mcp_readonly',
    name: 'Read-Only Bot',
    providerType: 'custom',
    scopes: ['pages:read'],
    allowedPageIds: ['*'],
    allowedChannels: ['*'],
    maxWritesPerHour: 60,
    enabled: true,
    isDirectHumanAdmin: false,
  };

  const x4ScopedWriter: DelegationActorContext = {
    id: 'actor_x4_writer',
    clientId: 'mcp_x4_writer',
    name: 'X4 Scoped Agent',
    providerType: 'codex',
    scopes: ['pages:read', 'pages:write', 'compactor:restore', 'policy:write'],
    allowedPageIds: ['KennyG1990/X4_Forge'],
    allowedChannels: ['*'],
    maxWritesPerHour: 60,
    enabled: true,
    isDirectHumanAdmin: false,
  };

  // 1. Read-only actor can run Antique triage & Superfan sweep, but CANNOT land changesets (403)
  const triageRes = await executeDelegatedTool(prisma, {
    actor: readOnlyActor,
    toolName: 'triage_github_changes',
    args: {},
  });
  assert.equal(triageRes.ok, true);

  const blockedWrite = await executeDelegatedTool(prisma, {
    actor: readOnlyActor,
    toolName: 'land_github_changeset',
    args: {
      repo: 'KennyG1990/X4_Forge',
      commitMessage: 'docs: unauthorized write',
      files: [{ filePath: 'docs/UNAUTH.md', content: '# No\n', expectedBaseSha: 'CREATE_ONLY' }],
    },
  });
  assert.equal(blockedWrite.ok, false);
  assert.equal(blockedWrite.statusCode, 403);

  // 2. X4-scoped writer is blocked from writing, rolling back, or upserting Superfans on Deckwright (403)
  const crossRepoWrite = await executeDelegatedTool(prisma, {
    actor: x4ScopedWriter,
    toolName: 'land_github_changeset',
    args: {
      repo: 'KennyG1990/Deckwright',
      commitMessage: 'docs: cross-repo escape attempt',
      files: [{ filePath: 'docs/ESCAPE.md', content: '# Escape\n', expectedBaseSha: 'CREATE_ONLY' }],
    },
  });
  assert.equal(crossRepoWrite.ok, false);
  assert.equal(crossRepoWrite.statusCode, 403);

  const crossRepoSuperfanUpsert = await executeDelegatedTool(prisma, {
    actor: x4ScopedWriter,
    toolName: 'upsert_repo_superfan',
    args: {
      name: 'Unauthorized Deckwright Watcher',
      repo: 'KennyG1990/Deckwright',
    },
  });
  assert.equal(crossRepoSuperfanUpsert.ok, false);
  assert.equal(crossRepoSuperfanUpsert.statusCode, 403);

  // Create a valid Deckwright receipt directly, then prove X4-scoped key cannot roll it back!
  const dwReceipt = await landCheckoutFreeChangeset(prisma, {
    repo: 'KennyG1990/Deckwright',
    commitMessage: 'docs(dw): temporary note',
    mode: 'staged_local',
    files: [
      {
        filePath: 'docs/TEMP_DW.md',
        content: '# Temp Deckwright Doc\nSafe note.\n',
        expectedBaseSha: 'CREATE_ONLY',
      },
    ],
  });
  assert.equal(dwReceipt.ok, true);

  const crossRepoRollback = await executeDelegatedTool(prisma, {
    actor: x4ScopedWriter,
    toolName: 'rollback_github_changeset',
    args: { receiptId: dwReceipt.receipt!.id },
  });
  assert.equal(crossRepoRollback.ok, false);
  assert.equal(crossRepoRollback.statusCode, 403);
  await rollbackCheckoutFreeChangeset(prisma, { receiptId: dwReceipt.receipt!.id });

  // 3. Non-admin agent CANNOT bypass Zero-Data-Loss Doc-Wipe Guard even if it passes humanConfirmedDestructive: true!
  const x4Readme = await prisma.gitHubMirroredDoc.findUniqueOrThrow({
    where: {
      repoFullName_filePath: {
        repoFullName: 'KennyG1990/X4_Forge',
        filePath: 'README.md',
      },
    },
  });
  const spoofedOverrideAttempt = await executeDelegatedTool(prisma, {
    actor: x4ScopedWriter,
    toolName: 'land_github_changeset',
    args: {
      repo: 'KennyG1990/X4_Forge',
      commitMessage: 'docs: rogue agent attempting doc wipe with spoofed flag',
      allowDestructiveShrink: true,
      humanConfirmedDestructive: true,
      files: [
        {
          filePath: 'README.md',
          content: '# Wiped',
          expectedBaseSha: x4Readme.sha,
        },
      ],
    },
  });
  assert.equal(spoofedOverrideAttempt.ok, false);
  assert.equal(spoofedOverrideAttempt.statusCode, 409);

  // 4. Superfan cross-repo sweep request rejects with 403 REPO_SCOPE_VIOLATION
  const crossSweep = await runSingleSuperfanSweep(prisma, {
    superfanIdOrSlug: 'superfan_x4_forge',
    requestedRepo: 'KennyG1990/Deckwright',
  });
  assert.equal(crossSweep.ok, false);
  assert.equal(crossSweep.statusCode, 403);
  assert.equal(crossSweep.errorCode, 'REPO_SCOPE_VIOLATION');

  // 5. Digest & sweepAllRepoSuperfans succeed cleanly
  const digest = await getGitHubIntentTriageDigest(prisma);
  assert.ok(digest.totalCount >= 4);
  assert.ok(digest.criticalCount >= 1);
  assert.ok(digest.routineBookkeepingCount >= 1);

  const superfans = await listRepoSuperfans(prisma);
  assert.ok(superfans.length >= 3);
  const swept = await sweepAllRepoSuperfans(prisma);
  assert.equal(swept.sweptCount, superfans.length);
  const dryOk = await dryRunCheckoutFreeChangeset(prisma, {
    repo: 'KennyG1990/X4_Forge',
    commitMessage: 'docs: dry-run check',
    files: [
      {
        filePath: 'README.md',
        content: `${x4Readme.rawMarkdown}\n\n## Dry Run Verified\n`,
        expectedBaseSha: x4Readme.sha,
      },
    ],
  });
  assert.equal(dryOk.ok, true);
});
