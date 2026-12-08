import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import {
  MAX_CHANGESET_FILES,
  MAX_CHANGESET_FILE_BYTES,
  assertSuperfanRepoBoundary,
  buildIntentTriageDigest,
  classifyChangesetIntentAndRisk,
  computeChangesetPayloadHash,
  computeGitBlobSha1,
  computeLineDiffStats,
  computeSha256Hex,
  detectEmbeddedSecrets,
  evaluateCasShaGuard,
  evaluateDocWipeGuard,
  evaluateSuperfanSweep,
  extractDiffStatsAndFiles,
  generateUnifiedFileDiff,
  normalizeRepoFilePath,
  validateChangesetFileEntries,
  type ExistingDocStateForGuard,
} from './githubAgentScaleEngine';

test('computeGitBlobSha1 matches canonical Git hash-object vectors across ASCII, CRLF, CJK, and emoji', () => {
  // Known official Git blob SHA-1 vectors
  assert.equal(computeGitBlobSha1(''), 'e69de29bb2d1d6434b8b29ae775ad8c2e48c5391');
  assert.equal(computeGitBlobSha1('hello world\n'), '3b18e512dba79e4c8300dd08aeb37f8e728b8dad');

  const complexSamples = [
    '# X4_Forge Architecture 🚀\n\n日本語と絵文字のドキュメント整合性テスト\n- Bullet 1\n- Bullet 2\n',
    'Line 1\r\nLine 2\r\nLine 3\r\n',
    'Null-free high-Unicode: 𝄞 𝌆 🧪 ⚙️ — 99.99999% durability\n',
  ];

  for (const sample of complexSamples) {
    const actual = computeGitBlobSha1(sample);
    const gitExpected = execFileSync('git', ['hash-object', '-t', 'blob', '--stdin'], {
      input: Buffer.from(sample, 'utf8'),
    })
      .toString('utf8')
      .trim();
    assert.equal(actual, gitExpected);
  }
});

test('normalizeRepoFilePath blocks traversal, .git internals, control chars, drive prefixes, and malformed paths', () => {
  const maliciousOrInvalid: unknown[] = [
    '',
    '   ',
    null,
    undefined,
    123,
    '/etc/passwd',
    '/README.md',
    'docs/',
    '../secret.md',
    'docs/../../etc/passwd',
    './README.md',
    'docs/./ARCH.md',
    'docs\\ARCHITECTURE.md',
    'C:/Users/admin/notes.md',
    'D:secret.txt',
    '.git/config',
    '.GIT/HEAD',
    'docs/.git/hooks/post-checkout',
    'README.md\0.txt',
    'docs/line\nbreak.md',
    'docs/\ttab.md',
    'docs/ leading-space.md',
    'docs/trailing-space /file.md',
    'docs/trailing-dot.',
    'docs/README..md',
    'docs/CON.md',
    'docs/NUL.xml',
    'extensions/COM1/ship.xml',
    'docs//double-slash.md',
    'a/'.repeat(21) + 'deep.md',
    'a'.repeat(261) + '.md',
    'docs/bad$char.md',
    'docs/semi;colon.md',
  ];

  for (const bad of maliciousOrInvalid) {
    assert.equal(
      normalizeRepoFilePath(bad),
      null,
      `Expected malicious/invalid path ${JSON.stringify(bad)} to be rejected`
    );
  }

  assert.equal(normalizeRepoFilePath('README.md'), 'README.md');
  assert.equal(normalizeRepoFilePath('  docs/ARCHITECTURE.md  '), 'docs/ARCHITECTURE.md');
  assert.equal(
    normalizeRepoFilePath('extensions/x4_forge/macros/ship_xl_01.xml'),
    'extensions/x4_forge/macros/ship_xl_01.xml'
  );
  assert.equal(normalizeRepoFilePath('.github/workflows/ci.yml'), '.github/workflows/ci.yml');
});

test('detectEmbeddedSecrets & validateChangesetFileEntries catch all 8 credential families in files and commit messages', () => {
  // Built dynamically so static secret scanners never flag test fixtures as real keys
  const fakeSecrets = [
    'ghp_' + 'A1b2C3d4E5f6G7h8I9j0K1l2M3n4O5p6',
    'github_pat_' + '11ABCDEFG0123456789_abcdefghijklmnopqrstuvwxyz',
    'gho_' + 'Z9y8X7w6V5u4T3s2R1q0P9o8N7m6L5k4',
    'AIza' + 'SyA1B2C3D4E5F6G7H8I9J0K1L2M3N4O5P6Q',
    'sk-proj-' + 'AbCdEfGhIjKlMnOpQrStUvWxYz0123456789',
    'sk-ant-' + 'api03-AbCdEfGhIjKlMnOpQrStUvWxYz012345',
    'AKIA' + 'IOSFODNN7EXAMPLE',
    '-----BEGIN ' + 'OPENSSH PRIVATE KEY-----\nb3BlbnNzaC1rZXktdjEAAAAABG5vbmU=\n',
    'xoxb-' + '123456789012-1234567890123-AbCdEfGhIjKlMnOpQrStUvWx',
  ];

  for (const token of fakeSecrets) {
    assert.ok(detectEmbeddedSecrets(`Config:\nTOKEN=${token}\n`).length > 0);

    const inFile = validateChangesetFileEntries({
      commitMessage: 'docs: update config',
      files: [{ filePath: 'docs/CONFIG.md', content: `# Config\n${token}\n`, expectedBaseSha: 'CREATE_ONLY' }],
    });
    assert.equal(inFile.ok, false);
    assert.equal(inFile.errorCode, 'SECRET_LEAK_DETECTED');

    const inCommitMsg = validateChangesetFileEntries({
      commitMessage: `chore: test key ${token}`,
      files: [{ filePath: 'docs/CONFIG.md', content: '# Safe doc\n', expectedBaseSha: 'CREATE_ONLY' }],
    });
    assert.equal(inCommitMsg.ok, false);
    assert.equal(inCommitMsg.errorCode, 'SECRET_LEAK_DETECTED');
  }
});

test('validateChangesetFileEntries enforces batch limits, byte ceilings, NUL firewall, and case-insensitive duplicate paths', () => {
  assert.equal(
    validateChangesetFileEntries({ commitMessage: 'hi', files: [{ filePath: 'a.md', content: 'ok' }] }).errorCode,
    'INVALID_COMMIT_MESSAGE'
  );

  assert.equal(
    validateChangesetFileEntries({ commitMessage: 'docs: valid\0nul', files: [{ filePath: 'a.md', content: 'ok' }] })
      .errorCode,
    'INVALID_COMMIT_MESSAGE'
  );

  assert.equal(
    validateChangesetFileEntries({ commitMessage: 'docs: empty batch', files: [] }).errorCode,
    'EMPTY_CHANGESET'
  );

  const tooMany = Array.from({ length: MAX_CHANGESET_FILES + 1 }, (_, i) => ({
    filePath: `docs/file_${i}.md`,
    content: '# Doc\n',
  }));
  assert.equal(
    validateChangesetFileEntries({ commitMessage: 'docs: too many', files: tooMany }).errorCode,
    'TOO_MANY_FILES'
  );

  // Case-insensitive duplicate collision (macOS/Windows git checkout hazard)
  const dup = validateChangesetFileEntries({
    commitMessage: 'docs: duplicate case',
    files: [
      { filePath: 'docs/README.md', content: '# Upper\n' },
      { filePath: 'docs/readme.md', content: '# Lower\n' },
    ],
  });
  assert.equal(dup.ok, false);
  assert.equal(dup.errorCode, 'DUPLICATE_FILE_PATH');

  // NUL byte inside content
  const nulBody = validateChangesetFileEntries({
    commitMessage: 'docs: binary corruption',
    files: [{ filePath: 'README.md', content: '# Title\n\0corrupted' }],
  });
  assert.equal(nulBody.ok, false);
  assert.equal(nulBody.errorCode, 'BINARY_NUL_CONTENT');

  // Exact 512 KB passes; 512 KB + 1 byte rejects
  const exactMax = validateChangesetFileEntries({
    commitMessage: 'docs: exact ceiling',
    files: [{ filePath: 'docs/LARGE.md', content: 'a'.repeat(MAX_CHANGESET_FILE_BYTES) }],
  });
  assert.equal(exactMax.ok, true);

  const overMax = validateChangesetFileEntries({
    commitMessage: 'docs: over ceiling',
    files: [{ filePath: 'docs/TOO_LARGE.md', content: 'a'.repeat(MAX_CHANGESET_FILE_BYTES + 1) }],
  });
  assert.equal(overMax.ok, false);
  assert.equal(overMax.errorCode, 'FILE_TOO_LARGE');
});

test('evaluateCasShaGuard enforces strict optimistic concurrency on existing and newly created files', () => {
  const realSha = computeGitBlobSha1('# Existing Architecture\nDetails here.\n');
  const existingMap = new Map<string, ExistingDocStateForGuard>([
    [
      'docs/ARCHITECTURE.md',
      {
        filePath: 'docs/ARCHITECTURE.md',
        exists: true,
        currentSha: realSha,
        currentContent: '# Existing Architecture\nDetails here.\n',
      },
    ],
  ]);

  const makeValidated = (filePath: string, expectedBaseSha: string | null) => {
    const res = validateChangesetFileEntries({
      commitMessage: 'docs: test cas',
      files: [{ filePath, content: '# Updated Architecture\nMore details.\n', expectedBaseSha }],
    });
    assert.ok(res.ok);
    return res.files;
  };

  // 1. Missing expectedBaseSha on existing file -> blocked
  assert.equal(
    evaluateCasShaGuard(makeValidated('docs/ARCHITECTURE.md', null), existingMap).errorCode,
    'CAS_MISSING_BASE_SHA'
  );

  // 2. Short <7 char SHA -> blocked
  assert.equal(
    evaluateCasShaGuard(makeValidated('docs/ARCHITECTURE.md', realSha.slice(0, 6)), existingMap).errorCode,
    'CAS_INVALID_BASE_SHA'
  );

  // 3. CREATE_ONLY on existing file -> blocked
  assert.equal(
    evaluateCasShaGuard(makeValidated('docs/ARCHITECTURE.md', 'CREATE_ONLY'), existingMap).errorCode,
    'CAS_CREATE_ONLY_EXISTS'
  );

  // 4. Stale SHA on existing file -> blocked
  assert.equal(
    evaluateCasShaGuard(
      makeValidated('docs/ARCHITECTURE.md', 'ffffffffffffffffffffffffffffffffffffffff'),
      existingMap
    ).errorCode,
    'CAS_SHA_CONFLICT'
  );

  // 5. Non-CREATE_ONLY SHA on non-existent file -> blocked
  assert.equal(
    evaluateCasShaGuard(makeValidated('docs/BRAND_NEW.md', realSha), existingMap).errorCode,
    'CAS_SHA_CONFLICT'
  );

  // 6. Exact 40-char SHA and 8-char hex prefix match -> allowed
  assert.equal(evaluateCasShaGuard(makeValidated('docs/ARCHITECTURE.md', realSha), existingMap).ok, true);
  assert.equal(
    evaluateCasShaGuard(makeValidated('docs/ARCHITECTURE.md', realSha.slice(0, 8).toUpperCase()), existingMap).ok,
    true
  );

  // 7. CREATE_ONLY (or omitted base) on brand-new file -> allowed
  assert.equal(evaluateCasShaGuard(makeValidated('docs/BRAND_NEW.md', 'CREATE_ONLY'), existingMap).ok, true);
  assert.equal(evaluateCasShaGuard(makeValidated('docs/BRAND_NEW.md', null), existingMap).ok, true);
});

test('evaluateDocWipeGuard blocks >50% shrink, empty wipes, heading collapse, lazy LLM placeholders, and partial override flags', () => {
  const baseDoc = [
    '# System Architecture',
    'This specification documents the 640 MB Node heap ceiling and SQLite WAL safety invariants.',
    '## 01. Storage Layer',
    'Every pre-write snapshot is hashed with SHA-256 and verified before mutation.',
    '## 02. Runner Topology',
    'Self-hosted 3x3 Mini-PC executes private builds at $0 GitHub overage.',
    '## 03. Rollback Contract',
    'Atomic restore recovers verbatim Markdown byte-for-byte.',
    '## 04. Blast Radius',
    'Repo-scoped Superfans reject cross-repository reads and writes with HTTP 403.',
  ].join('\n');

  const existingMap = new Map<string, ExistingDocStateForGuard>([
    [
      'docs/ARCHITECTURE.md',
      {
        filePath: 'docs/ARCHITECTURE.md',
        exists: true,
        currentSha: computeGitBlobSha1(baseDoc),
        currentContent: baseDoc,
      },
    ],
  ]);

  const checkDoc = (
    content: string,
    filePath = 'docs/ARCHITECTURE.md',
    opts?: { allowDestructiveShrink?: boolean; humanConfirmedDestructive?: boolean }
  ) => {
    const v = validateChangesetFileEntries({
      commitMessage: 'docs: update spec',
      files: [{ filePath, content, expectedBaseSha: 'CREATE_ONLY' }],
    });
    assert.ok(v.ok);
    return evaluateDocWipeGuard(v.files, existingMap, opts);
  };

  // 1. Empty wipe (whitespace only)
  const emptyRes = checkDoc('   \n  ');
  assert.equal(emptyRes.ok, false);
  assert.equal(emptyRes.errorCode, 'DOC_WIPE_GUARD_BLOCKED');

  // 2. Exact 50% char boundary test on a heading-free 200-char doc
  const plain200 = 'A'.repeat(200);
  const map200 = new Map<string, ExistingDocStateForGuard>([
    ['NOTES.md', { filePath: 'NOTES.md', exists: true, currentSha: computeGitBlobSha1(plain200), currentContent: plain200 }],
  ]);
  const v100 = validateChangesetFileEntries({
    commitMessage: 'docs: 50 percent exact',
    files: [{ filePath: 'NOTES.md', content: 'A'.repeat(100) }],
  });
  const v99 = validateChangesetFileEntries({
    commitMessage: 'docs: 49.5 percent shrink',
    files: [{ filePath: 'NOTES.md', content: 'A'.repeat(99) }],
  });
  assert.equal(evaluateDocWipeGuard(v100.files, map200).ok, true);
  assert.equal(evaluateDocWipeGuard(v99.files, map200).ok, false);

  // 3. Heading structure wipe (5 headings -> 1 heading even when padded > 60% length!)
  const paddedNoHeadings = '# System Architecture\n' + 'Plain prose without sections. '.repeat(20);
  const headingWipe = checkDoc(paddedNoHeadings);
  assert.equal(headingWipe.ok, false);
  assert.match(headingWipe.blockedFiles[0].reason, /Markdown structure wiped/);

  // 4. Lazy LLM elision / JS serialization corruption (blocked on BOTH existing AND brand-new files!)
  const lazyPayloads = [
    `${baseDoc}\n[rest of document]\n`,
    `${baseDoc}\n[truncated]\n`,
    `${baseDoc}\n<!-- ... existing sections ... -->\n`,
    `// ... rest of file unchanged\n`,
    'undefined',
    'null',
    '[object Object]',
    'TODO',
    '...',
  ];
  for (const lazy of lazyPayloads) {
    assert.equal(checkDoc(lazy, 'docs/ARCHITECTURE.md').ok, false, `Expected existing doc to block: ${lazy}`);
    assert.equal(checkDoc(lazy, 'docs/NEW_SPEC.md').ok, false, `Expected new doc to block lazy stub: ${lazy}`);
  }

  // 5. Partial override flag (`allowDestructiveShrink: true` WITHOUT `humanConfirmedDestructive: true`) MUST STILL BLOCK!
  assert.equal(
    checkDoc('# Short replacement\nIntentionally brief.', 'docs/ARCHITECTURE.md', {
      allowDestructiveShrink: true,
      humanConfirmedDestructive: false,
    }).ok,
    false
  );
  assert.equal(
    checkDoc('# Short replacement\nIntentionally brief.', 'docs/ARCHITECTURE.md', {
      allowDestructiveShrink: false,
      humanConfirmedDestructive: true,
    }).ok,
    false
  );
  // Dual confirmation succeeds when genuinely authorized by human admin
  assert.equal(
    checkDoc('# Short replacement\nIntentionally brief.', 'docs/ARCHITECTURE.md', {
      allowDestructiveShrink: true,
      humanConfirmedDestructive: true,
    }).ok,
    true
  );
});

test('classifyChangesetIntentAndRisk & buildIntentTriageDigest deterministically separate critical, logic, docs, and collapsible routine changes', () => {
  // 1. Critical paths
  const criticalPaths = [
    'prisma/schema.prisma',
    'deploy/rollout.py',
    '.github/workflows/ci.yml',
    'src/lib/agentPermissions.ts',
    'package.json',
    'bun.lock',
    '.env.example',
  ];
  for (const p of criticalPaths) {
    const verdict = classifyChangesetIntentAndRisk({
      title: `update ${p}`,
      touchedFiles: [p],
    });
    assert.equal(verdict.riskTier, 'critical_surface', `Expected ${p} to classify as critical_surface`);
    assert.equal(verdict.requiresHumanApproval, true);
    assert.equal(verdict.autoCollapsible, false);
  }

  // 2. Destructive diff hazards escalate even innocent-looking filenames to critical_surface
  const destructiveDiffs = [
    `diff --git a/src/cleanup.ts b/src/cleanup.ts\n+++ b/src/cleanup.ts\n+await prisma.page.deleteMany({});`,
    `diff --git a/scripts/db.ts b/scripts/db.ts\n+++ b/scripts/db.ts\n+db.exec("DROP TABLE users;");`,
    `diff --git a/scripts/clean.sh b/scripts/clean.sh\n+++ b/scripts/clean.sh\n+rm -rf /tmp/build`,
    `diff --git a/src/git.ts b/src/git.ts\n+++ b/src/git.ts\n+body: JSON.stringify({ force: true })`,
    `diff --git a/docs/ci.md b/docs/ci.md\n+++ b/docs/ci.md\n+on: pull_request_target`,
  ];
  for (const diffText of destructiveDiffs) {
    const verdict = classifyChangesetIntentAndRisk({
      title: 'chore: small cleanup',
      diffText,
    });
    assert.equal(verdict.riskTier, 'critical_surface');
    assert.ok(verdict.hazardFlags.length > 0);
    assert.equal(verdict.autoCollapsible, false);
  }

  // 3. Comment-only TypeScript diff auto-collapses as routine_bookkeeping
  const commentOnlyTs = classifyChangesetIntentAndRisk({
    title: 'chore: clarify CAS comment',
    diffText: [
      'diff --git a/src/engine.ts b/src/engine.ts',
      '--- a/src/engine.ts',
      '+++ b/src/engine.ts',
      '@@ -1,2 +1,3 @@',
      ' // CAS check invariant',
      '+// Verified against UTF-8 git hash-object',
    ].join('\n'),
  });
  assert.equal(commentOnlyTs.riskTier, 'routine_bookkeeping');
  assert.equal(commentOnlyTs.autoCollapsible, true);

  // 4. Real executable code diff requires human intent review
  const execTs = classifyChangesetIntentAndRisk({
    title: 'feat(sync): adjust retry backoff',
    diffText: [
      'diff --git a/src/sync.ts b/src/sync.ts',
      '--- a/src/sync.ts',
      '+++ b/src/sync.ts',
      '@@ -10,1 +10,1 @@',
      '-const maxRetries = 2;',
      '+const maxRetries = 5;',
    ].join('\n'),
  });
  assert.equal(execTs.riskTier, 'executable_logic');
  assert.equal(execTs.requiresHumanApproval, true);
  assert.equal(execTs.autoCollapsible, false);

  // 5. Digest sorting & noise collapse ratio
  const digest = buildIntentTriageDigest([
    {
      id: '1',
      repoFullName: 'KennyG1990/Folio_Workspace',
      kind: 'pull_request',
      number: 1,
      title: 'chore(sync): bump STATUS.md heartbeat',
      author: 'bot',
      state: 'open',
      touchedFiles: ['STATUS.md'],
      diffText: 'diff --git a/STATUS.md b/STATUS.md\n+++ b/STATUS.md\n+Heartbeat ok',
      updatedAt: '2026-12-07T01:00:00Z',
    },
    {
      id: '2',
      repoFullName: 'KennyG1990/Deckwright',
      kind: 'pull_request',
      number: 2,
      title: 'ci: update runner workflow',
      author: 'bot',
      state: 'open',
      touchedFiles: ['.github/workflows/ci.yml'],
      updatedAt: '2026-12-07T00:30:00Z',
    },
  ]);
  assert.equal(digest.totalCount, 2);
  assert.equal(digest.criticalCount, 1);
  assert.equal(digest.routineBookkeepingCount, 1);
  assert.equal(digest.collapsedNoisePercent, 50);
  assert.equal(digest.needsReviewItems[0].id, '2');
  assert.equal(digest.routineCollapsedItems[0].id, '1');
});

test('assertSuperfanRepoBoundary & evaluateSuperfanSweep strictly isolate repositories and catch doc/runner hazards', () => {
  assert.equal(
    assertSuperfanRepoBoundary('KennyG1990/X4_Forge', 'kennyg1990/x4_forge').allowed,
    true
  );
  const cross = assertSuperfanRepoBoundary('KennyG1990/X4_Forge', 'KennyG1990/Deckwright');
  assert.equal(cross.allowed, false);
  assert.equal(cross.statusCode, 403);

  const malformed = assertSuperfanRepoBoundary('KennyG1990/X4_Forge', '../escape');
  assert.equal(malformed.allowed, false);
  assert.equal(malformed.statusCode, 400);

  // Sweep must ignore critical hazards belonging to OTHER repositories
  const sweep = evaluateSuperfanSweep({
    superfanName: 'X4 Superfan',
    repoFullName: 'KennyG1990/X4_Forge',
    watchedPaths: ['README.md', 'docs/BALANCE.md'],
    mirroredDocs: [
      {
        id: 'd1',
        repoFullName: 'KennyG1990/X4_Forge',
        filePath: 'README.md',
        title: 'X4_Forge',
        docKind: 'markdown',
        sha: computeGitBlobSha1('# X4_Forge\n' + 'Detailed fleet balance documentation. '.repeat(6)),
        rawMarkdown: '# X4_Forge\n' + 'Detailed fleet balance documentation. '.repeat(6),
        lastSyncedAt: '2026-12-07T00:00:00Z',
      },
      // Poison truncated doc on DIFFERENT repo — must be completely ignored!
      {
        id: 'd2',
        repoFullName: 'KennyG1990/Deckwright',
        filePath: 'README.md',
        title: 'Truncated',
        docKind: 'markdown',
        sha: '123',
        rawMarkdown: 'short',
        lastSyncedAt: '2026-12-07T00:00:00Z',
      },
    ],
    triageItems: [
      // Poison critical PR on DIFFERENT repo — must be completely ignored!
      {
        id: 'pr99',
        repoFullName: 'KennyG1990/Deckwright',
        kind: 'pull_request',
        title: 'prisma migration',
        author: 'bot',
        state: 'open',
        touchedFiles: ['prisma/schema.prisma'],
        updatedAt: '2026-12-07T00:00:00Z',
      },
    ],
    workflowSignals: [
      // Poison T10 trigger on DIFFERENT repo — must be ignored!
      {
        repoFullName: 'KennyG1990/Deckwright',
        workflowName: 'Unsafe',
        workflowPath: '.github/workflows/unsafe.yml',
        hasUntrustedPrTrigger: true,
        runnerLabels: ['self-hosted'],
        latestConclusion: 'failure',
      },
    ],
  });

  assert.equal(sweep.healthStatus, 'nominal');
  assert.equal(sweep.docsCheckedCount, 1);
  assert.equal(sweep.healthyDocsCount, 1);
  assert.equal(sweep.criticalPendingCount, 0);
  // Info finding for unmirrored watched path docs/BALANCE.md is present, without elevating healthStatus
  assert.ok(sweep.findings.some((f) => f.code === 'WATCHED_DOC_UNMIRRORED'));

  // Now verify T10 + truncated doc on the SAME repo elevates to critical
  const critSweep = evaluateSuperfanSweep({
    superfanName: 'Deckwright Superfan',
    repoFullName: 'KennyG1990/Deckwright',
    watchedPaths: ['README.md'],
    mirroredDocs: [
      {
        id: 'd2',
        repoFullName: 'KennyG1990/Deckwright',
        filePath: 'README.md',
        title: 'Truncated',
        docKind: 'markdown',
        sha: '123',
        rawMarkdown: 'tiny',
        lastSyncedAt: '2026-12-07T00:00:00Z',
      },
    ],
    triageItems: [],
    workflowSignals: [
      {
        repoFullName: 'KennyG1990/Deckwright',
        workflowName: 'Unsafe PR Target',
        workflowPath: '.github/workflows/unsafe.yml',
        hasUntrustedPrTrigger: true,
        runnerLabels: ['self-hosted', 'folio-mini-pc'],
        latestConclusion: 'failure',
      },
    ],
  });
  assert.equal(critSweep.healthStatus, 'critical');
  assert.ok(critSweep.findings.some((f) => f.code === 'TRUNCATED_OR_EMPTY_DOC'));
  assert.ok(critSweep.findings.some((f) => f.code === 'T10_UNTRUSTED_PR_ON_SELF_HOSTED'));
  assert.ok(critSweep.findings.some((f) => f.code === 'WORKFLOW_FAILING'));
});

test('1,000-iteration deterministic PRNG fuzz & property suite: zero uncaught exceptions and strict invariant preservation', () => {
  // Deterministic Mulberry32 PRNG so failures are 100% reproducible
  let seed = 0x20261207;
  const rand = () => {
    seed |= 0;
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };

  const alphabet = [
    'a',
    'Z',
    '0',
    '/',
    '..',
    '\\',
    '\0',
    '\n',
    '\r\n',
    '# ',
    '## ',
    '🚀',
    '日本語',
    '[truncated]',
    'DROP TABLE',
    'ghp_' + '12345678901234567890123456',
    'README.md',
    '.git',
    'prisma/schema.prisma',
    '// comment',
  ];

  const randomStr = (maxTokens: number) => {
    const len = Math.floor(rand() * maxTokens);
    let out = '';
    for (let i = 0; i < len; i += 1) {
      out += alphabet[Math.floor(rand() * alphabet.length)];
    }
    return out;
  };

  const existingBody =
    '# Production Spec\n\n## Overview\n' +
    'Important project documentation line that must never be silently lost.\n'.repeat(8) +
    '## Invariants\n- Pre-write SHA-256 vault\n## Recovery\n- One-click restore\n';
  const existingSha = computeGitBlobSha1(existingBody);
  const existingMap = new Map<string, ExistingDocStateForGuard>([
    [
      'README.md',
      {
        filePath: 'README.md',
        exists: true,
        currentSha: existingSha,
        currentContent: existingBody,
      },
    ],
  ]);

  for (let iter = 0; iter < 1000; iter += 1) {
    const rawPath = rand() < 0.35 ? 'README.md' : randomStr(6);
    const content = randomStr(24);
    const commitMsg = rand() < 0.8 ? `docs: fuzz iteration ${iter}` : randomStr(5);
    const baseSha =
      rand() < 0.4 ? existingSha : rand() < 0.7 ? 'CREATE_ONLY' : randomStr(3);

    // 1. Validation must never throw and must enforce invariants when ok === true
    const val1 = validateChangesetFileEntries({
      commitMessage: commitMsg,
      files: [{ filePath: rawPath, content, expectedBaseSha: baseSha }],
    });
    const val2 = validateChangesetFileEntries({
      commitMessage: commitMsg,
      files: [{ filePath: rawPath, content, expectedBaseSha: baseSha }],
    });
    assert.deepEqual(val1, val2, `Non-deterministic validation at iter ${iter}`);

    if (val1.ok) {
      for (const f of val1.files) {
        assert.equal(f.content.includes('\0'), false);
        assert.equal(f.filePath.includes('..'), false);
        assert.equal(f.filePath.toLowerCase().split('/').includes('.git'), false);
        assert.equal(detectEmbeddedSecrets(f.content).length, 0);
        assert.equal(f.gitBlobSha1.length, 40);
        assert.equal(f.contentSha256.length, 64);
      }

      // 2. CAS & Doc-Wipe guards must never throw and must enforce >50% shrink protection
      const cas = evaluateCasShaGuard(val1.files, existingMap);
      if (val1.files[0].filePath === 'README.md' && val1.files[0].expectedBaseSha !== existingSha) {
        assert.equal(cas.ok, false);
      }

      const wipe = evaluateDocWipeGuard(val1.files, existingMap);
      if (
        val1.files[0].filePath === 'README.md' &&
        val1.files[0].content.trim().length < existingBody.trim().length * 0.5
      ) {
        assert.equal(
          wipe.ok,
          false,
          `Doc-wipe guard failed to block <50% shrink at iter ${iter}`
        );
      }
    }

    // 3. Diff, payload hash, and triage must never throw on arbitrary strings
    const stats = computeLineDiffStats(existingBody, content);
    assert.ok(stats.additions >= 0 && stats.deletions >= 0);
    const diff = generateUnifiedFileDiff('README.md', existingBody, content);
    const parsed = extractDiffStatsAndFiles(diff);
    assert.ok(parsed.additions >= 0 && parsed.deletions >= 0);

    const h1 = computeChangesetPayloadHash({
      repoFullName: 'KennyG1990/X4_Forge',
      branch: 'main',
      commitMessage: commitMsg,
      files: [{ filePath: rawPath, content, expectedBaseSha: baseSha }],
    });
    assert.equal(h1.length, 64);

    const triage1 = classifyChangesetIntentAndRisk({
      title: commitMsg,
      diffText: diff,
      touchedFiles: [rawPath],
    });
    const triage2 = classifyChangesetIntentAndRisk({
      title: commitMsg,
      diffText: diff,
      touchedFiles: [rawPath],
    });
    assert.deepEqual(triage1, triage2);
    if (triage1.hazardFlags.length > 0) {
      assert.equal(triage1.riskTier, 'critical_surface');
      assert.equal(triage1.autoCollapsible, false);
    }
  }
});
