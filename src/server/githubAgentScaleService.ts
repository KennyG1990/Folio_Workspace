import crypto from 'node:crypto';
import type { PrismaClient } from '@prisma/client';
import {
  formatMirroredDocPage,
  normalizeGitHubRepoInput,
} from '../lib/githubMirrorEngine';
import {
  assertSuperfanRepoBoundary,
  buildIntentTriageDigest,
  classifyChangesetIntentAndRisk,
  computeChangesetPayloadHash,
  computeGitBlobSha1,
  computeLineDiffStats,
  computeSha256Hex,
  evaluateCasShaGuard,
  evaluateDocWipeGuard,
  evaluateSuperfanSweep,
  generateUnifiedFileDiff,
  validateChangesetFileEntries,
  type ChangesetFileInput,
  type ExistingDocStateForGuard,
  type IntentRiskTier,
  type IntentTriageDigest,
  type IntentTriageVerdict,
  type SuperfanFinding,
  type SuperfanSweepVerdict,
  type TriageInputItem,
} from '../lib/githubAgentScaleEngine';
import { getDecryptedGitHubToken } from './githubHub';
import { evaluateMonolithDriftFirewall } from '../lib/recursiveWorkflowEngine';
import {
  DEFAULT_INDEPENDENT_VERIFIERS,
  DEFAULT_PROTECTED_PATHS,
  evaluateGatewayFenceCheck,
  evaluateProtectedPathGuard,
} from '../lib/recursiveAutonomyEngine';
import type { GatewayOutcomeId, ResourceLeaseModeId, ResourceLeaseStateId } from '../types/notion';

function safeJsonParse<T>(raw: string | null | undefined, fallback: T): T {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function stableMirrorAgentDocId(repoFullName: string, filePath: string): string {
  const hash = crypto
    .createHash('sha1')
    .update(`${repoFullName.toLowerCase()}::${filePath}`)
    .digest('hex')
    .slice(0, 14);
  return `gh_mirror_${hash}`;
}

// Per-repository in-process async mutex preventing read-validate-write CAS interleaving
// across concurrent agent HTTP/MCP calls within the Node process.
const repoMutexChains = new Map<string, Promise<void>>();

async function withRepoChangesetMutex<T>(repoFullName: string, fn: () => Promise<T>): Promise<T> {
  const key = repoFullName.trim().toLowerCase();
  const prev = repoMutexChains.get(key) ?? Promise.resolve();
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const chained = prev.then(() => gate);
  repoMutexChains.set(key, chained);

  await prev;
  try {
    return await fn();
  } finally {
    release();
    if (repoMutexChains.get(key) === chained) {
      repoMutexChains.delete(key);
    }
  }
}

export interface ChangesetFileReceiptEntry {
  filePath: string;
  existedBefore: boolean;
  beforeSha: string | null;
  afterSha: string;
  afterSha256: string;
  byteLength: number;
  additions: number;
  deletions: number;
}

export interface ChangesetBeforeSnapshotEntry {
  filePath: string;
  existedBefore: boolean;
  docId: string | null;
  docKind: string;
  beforeTitle: string;
  beforeSha: string;
  beforeSha256: string;
  beforeRawMarkdown: string;
  archiveEntryId: string | null;
}

export interface GitHubChangesetReceiptDto {
  id: string;
  idempotencyKey: string | null;
  repoFullName: string;
  branch: string;
  commitMessage: string;
  authorActor: string;
  executionMode: 'staged_local' | 'live_github';
  status: 'committed' | 'staged_local' | 'rolled_back';
  riskTier: IntentRiskTier;
  intentSummary: string;
  baseRefSha: string;
  resultCommitSha: string;
  filesChangedCount: number;
  additionsCount: number;
  deletionsCount: number;
  files: ChangesetFileReceiptEntry[];
  beforeArchiveIds: string[];
  hazardFlags: string[];
  externalCommitUrl: string | null;
  rolledBackAt: string | null;
  rolledBackBy: string | null;
  rollbackReceiptId: string | null;
  createdAt: string;
}

export interface GitHubSuperfanProfileDto {
  id: string;
  slug: string;
  name: string;
  repoFullName: string;
  branch: string;
  focusArea: string;
  watchedPaths: string[];
  invariants: string[];
  autoCollapseRoutine: boolean;
  escalateToChannelSlug: string;
  enabled: boolean;
  lastSweepAt: string | null;
  lastHealthStatus: 'nominal' | 'attention' | 'critical';
  lastSweepSummary: string;
  lastFindings: SuperfanFinding[];
  sweepCount: number;
  updatedAt: string;
}

export interface LandChangesetInput {
  repo: string;
  branch?: string;
  commitMessage: string;
  authorActor?: string;
  mode?: 'auto' | 'staged_local' | 'live_github';
  idempotencyKey?: string;
  leaseId?: string;
  fencingToken?: number;
  isDirectHumanAdmin?: boolean;
  files: ChangesetFileInput[];
  allowDestructiveShrink?: boolean;
  humanConfirmedDestructive?: boolean;
  superfanRepoLock?: string;
  fetchImpl?: typeof fetch;
}

export interface DryRunChangesetResult {
  ok: boolean;
  statusCode: number;
  gatewayOutcome?: GatewayOutcomeId;
  errorCode?: string;
  errorMessage?: string;
  repoFullName?: string;
  branch?: string;
  triage?: IntentTriageVerdict;
  files?: Array<{
    filePath: string;
    existedBefore: boolean;
    beforeSha: string | null;
    proposedGitBlobSha1: string;
    proposedSha256: string;
    additions: number;
    deletions: number;
    unifiedDiff: string;
  }>;
  blockedWipeFiles?: Array<{
    filePath: string;
    reason: string;
    beforeChars: number;
    afterChars: number;
    retainedRatio: number;
  }>;
}

export interface LandChangesetResult {
  ok: boolean;
  statusCode: number;
  gatewayOutcome?: GatewayOutcomeId;
  idempotentReplay?: boolean;
  errorCode?: string;
  errorMessage?: string;
  receipt?: GitHubChangesetReceiptDto;
  triage?: IntentTriageVerdict;
}

export interface RollbackChangesetResult {
  ok: boolean;
  statusCode: number;
  errorCode?: string;
  errorMessage?: string;
  restoredFilesCount?: number;
  originalReceipt?: GitHubChangesetReceiptDto;
  rollbackReceipt?: GitHubChangesetReceiptDto;
}

function mapReceiptRow(row: {
  id: string;
  idempotencyKey: string | null;
  repoFullName: string;
  branch: string;
  commitMessage: string;
  authorActor: string;
  executionMode: string;
  status: string;
  riskTier: string;
  intentSummary: string;
  baseRefSha: string;
  resultCommitSha: string;
  filesChangedCount: number;
  additionsCount: number;
  deletionsCount: number;
  filesJson: string;
  beforeArchiveIdsJson: string;
  hazardFlagsJson: string;
  externalCommitUrl: string | null;
  rolledBackAt: Date | null;
  rolledBackBy: string | null;
  rollbackReceiptId: string | null;
  createdAt: Date;
}): GitHubChangesetReceiptDto {
  return {
    id: row.id,
    idempotencyKey: row.idempotencyKey,
    repoFullName: row.repoFullName,
    branch: row.branch,
    commitMessage: row.commitMessage,
    authorActor: row.authorActor,
    executionMode: row.executionMode === 'live_github' ? 'live_github' : 'staged_local',
    status:
      row.status === 'committed'
        ? 'committed'
        : row.status === 'rolled_back'
          ? 'rolled_back'
          : 'staged_local',
    riskTier: (
      ['routine_bookkeeping', 'docs_architecture', 'executable_logic', 'critical_surface'].includes(
        row.riskTier
      )
        ? row.riskTier
        : 'docs_architecture'
    ) as IntentRiskTier,
    intentSummary: row.intentSummary,
    baseRefSha: row.baseRefSha,
    resultCommitSha: row.resultCommitSha,
    filesChangedCount: row.filesChangedCount,
    additionsCount: row.additionsCount,
    deletionsCount: row.deletionsCount,
    files: safeJsonParse<ChangesetFileReceiptEntry[]>(row.filesJson, []),
    beforeArchiveIds: safeJsonParse<string[]>(row.beforeArchiveIdsJson, []),
    hazardFlags: safeJsonParse<string[]>(row.hazardFlagsJson, []),
    externalCommitUrl: row.externalCommitUrl,
    rolledBackAt: row.rolledBackAt ? row.rolledBackAt.toISOString() : null,
    rolledBackBy: row.rolledBackBy,
    rollbackReceiptId: row.rollbackReceiptId,
    createdAt: row.createdAt.toISOString(),
  };
}

function mapSuperfanRow(row: {
  id: string;
  slug: string;
  name: string;
  repoFullName: string;
  branch: string;
  focusArea: string;
  watchedPathsJson: string;
  invariantsJson: string;
  autoCollapseRoutine: boolean;
  escalateToChannelSlug: string;
  enabled: boolean;
  lastSweepAt: Date | null;
  lastHealthStatus: string;
  lastSweepSummary: string;
  lastFindingsJson: string;
  sweepCount: number;
  updatedAt: Date;
}): GitHubSuperfanProfileDto {
  return {
    id: row.id,
    slug: row.slug,
    name: row.name,
    repoFullName: row.repoFullName,
    branch: row.branch,
    focusArea: row.focusArea,
    watchedPaths: safeJsonParse<string[]>(row.watchedPathsJson, []),
    invariants: safeJsonParse<string[]>(row.invariantsJson, []),
    autoCollapseRoutine: row.autoCollapseRoutine,
    escalateToChannelSlug: row.escalateToChannelSlug,
    enabled: row.enabled,
    lastSweepAt: row.lastSweepAt ? row.lastSweepAt.toISOString() : null,
    lastHealthStatus:
      row.lastHealthStatus === 'critical'
        ? 'critical'
        : row.lastHealthStatus === 'attention'
          ? 'attention'
          : 'nominal',
    lastSweepSummary: row.lastSweepSummary,
    lastFindings: safeJsonParse<SuperfanFinding[]>(row.lastFindingsJson, []),
    sweepCount: row.sweepCount,
    updatedAt: row.updatedAt.toISOString(),
  };
}

// ---------------------------------------------------------------------------
// 1. Idempotent Baseline Seeding (Superfan Profiles + Routine Bookkeeping Sample)
// ---------------------------------------------------------------------------

export async function ensureAgentScaleGitHubSeeded(prisma: PrismaClient): Promise<void> {
  // Ensure at least one collapsible routine bookkeeping PR exists alongside #42 & #41
  const existingRoutine = await prisma.gitHubTrackedItem.findUnique({
    where: {
      repoFullName_kind_number: {
        repoFullName: 'folio-hq/folio-workspace',
        kind: 'pull_request',
        number: 43,
      },
    },
  });
  if (!existingRoutine) {
    await prisma.gitHubTrackedItem
      .create({
        data: {
          repoFullName: 'folio-hq/folio-workspace',
          kind: 'pull_request',
          number: 43,
          title: 'chore(sync): update STATUS.md mirror heartbeat timestamp',
          bodyMarkdown:
            'Automated nightly bookkeeping tick updating `STATUS.md` sync watermark. Zero executable, schema, or workflow changes.',
          state: 'open',
          author: 'bookkeeping-bot',
          labelsJson: JSON.stringify(['bookkeeping', 'auto-sync']),
          headBranch: 'chore/nightly-status-tick',
          baseBranch: 'main',
          checksStatus: 'passing',
          reviewState: 'pending',
          diffText: `diff --git a/STATUS.md b/STATUS.md
--- a/STATUS.md
+++ b/STATUS.md
@@ -1,3 +1,3 @@
 # Mirror Sync Heartbeat
-Last verified mirror watermark: 2026-12-06T00:00:00Z
+Last verified mirror watermark: 2026-12-07T00:00:00Z
 All mirrored docs healthy.`,
        },
      })
      .catch(() => null);
  }

  // Ensure a critical-surface PR sample exists so operators see Critical vs Logic vs Routine immediately
  const existingCritical = await prisma.gitHubTrackedItem.findUnique({
    where: {
      repoFullName_kind_number: {
        repoFullName: 'KennyG1990/Deckwright',
        kind: 'pull_request',
        number: 19,
      },
    },
  });
  if (!existingCritical) {
    await prisma.gitHubTrackedItem
      .create({
        data: {
          repoFullName: 'KennyG1990/Deckwright',
          kind: 'pull_request',
          number: 19,
          title: 'ci(runner): route private quality gate workflow to 3x3 Mini-PC label',
          bodyMarkdown:
            'Updates `.github/workflows/ci.yml` runner label to `[self-hosted, linux, x64, folio-mini-pc]` with explicit push/pull_request isolation (no `pull_request_target`).',
          state: 'open',
          author: 'codex-swe',
          labelsJson: JSON.stringify(['runner', 'infrastructure']),
          headBranch: 'ops/mini-pc-runner-pin',
          baseBranch: 'main',
          checksStatus: 'passing',
          reviewState: 'pending',
          diffText: `diff --git a/.github/workflows/ci.yml b/.github/workflows/ci.yml
--- a/.github/workflows/ci.yml
+++ b/.github/workflows/ci.yml
@@ -4,5 +4,5 @@ on: [push, pull_request]
 jobs:
   verify:
-    runs-on: ubuntu-latest
+    runs-on: [self-hosted, linux, x64, folio-mini-pc]
     steps:
       - uses: actions/checkout@v4`,
        },
      })
      .catch(() => null);
  }

  const superfanCount = await prisma.gitHubSuperfanProfile.count();
  if (superfanCount === 0) {
    await prisma.gitHubSuperfanProfile.createMany({
      data: [
        {
          id: 'superfan_x4_forge',
          slug: 'x4-forge-superfan',
          name: 'X4_Forge Release & Doc Superfan',
          repoFullName: 'KennyG1990/X4_Forge',
          branch: 'main',
          focusArea: 'release_gate',
          watchedPathsJson: JSON.stringify(['README.md']),
          invariantsJson: JSON.stringify([
            'README.md must remain >= 300 chars with intact XML & Fleet headings',
            'Public repo workflows must never route to private home self-hosted runners (T10)',
          ]),
          autoCollapseRoutine: true,
          escalateToChannelSlug: 'backend-architecture',
          enabled: true,
        },
        {
          id: 'superfan_deckwright',
          slug: 'deckwright-runtime-superfan',
          name: 'Deckwright Runtime & 3x3 Runner Superfan',
          repoFullName: 'KennyG1990/Deckwright',
          branch: 'main',
          focusArea: 'doc_integrity_and_ci',
          watchedPathsJson: JSON.stringify(['docs/ARCHITECTURE.md']),
          invariantsJson: JSON.stringify([
            'docs/ARCHITECTURE.md must preserve 640 MB heap & zero-downtime SQLite rules',
            'Private CI runs on College 3x3 Mini-PC with $0 GitHub overage fallback',
          ]),
          autoCollapseRoutine: true,
          escalateToChannelSlug: 'backend-architecture',
          enabled: true,
        },
        {
          id: 'superfan_folio_workspace',
          slug: 'folio-zero-dataloss-superfan',
          name: 'Folio Zero-Data-Loss & Schema Superfan',
          repoFullName: 'KennyG1990/Folio_Workspace',
          branch: 'main',
          focusArea: 'security_and_schema',
          watchedPathsJson: JSON.stringify(['__OVERVIEW__.md']),
          invariantsJson: JSON.stringify([
            'Every changeset write archives SHA-256 verbatim pre-write backup before mutation',
            'Additive-only SQLite migrations verified via deploy/rollout.py',
          ]),
          autoCollapseRoutine: true,
          escalateToChannelSlug: 'backend-architecture',
          enabled: true,
        },
      ],
    });

    // Run initial $0-token sweep so every Superfan starts with live ground-truth telemetry
    await sweepAllRepoSuperfans(prisma).catch(() => null);
  }
}

// ---------------------------------------------------------------------------
// 2. `Antique`-Style Intent & Risk Triage Query Service
// ---------------------------------------------------------------------------

export async function getGitHubIntentTriageDigest(
  prisma: PrismaClient,
  filters?: { repo?: string; includeClosed?: boolean }
): Promise<IntentTriageDigest> {
  await ensureAgentScaleGitHubSeeded(prisma);

  const repoQuery = filters?.repo?.trim().toLowerCase() || '';
  const trackedRows = await prisma.gitHubTrackedItem.findMany({
    where: filters?.includeClosed ? {} : { state: 'open' },
    orderBy: [{ updatedAt: 'desc' }],
    take: 150,
  });

  const receiptRows = await prisma.gitHubChangesetReceipt.findMany({
    where: { status: { in: ['committed', 'staged_local'] } },
    orderBy: [{ createdAt: 'desc' }],
    take: 50,
  });

  const items: TriageInputItem[] = [];

  for (const row of trackedRows) {
    if (repoQuery && !row.repoFullName.toLowerCase().includes(repoQuery)) continue;
    items.push({
      id: row.id,
      repoFullName: row.repoFullName,
      kind: row.kind === 'issue' ? 'issue' : 'pull_request',
      number: row.number,
      title: row.title,
      author: row.author,
      state: row.state,
      bodyMarkdown: row.bodyMarkdown,
      diffText: row.diffText,
      labels: safeJsonParse<string[]>(row.labelsJson, []),
      checksStatus: row.checksStatus,
      reviewState: row.reviewState,
      updatedAt: row.updatedAt.toISOString(),
    });
  }

  for (const rec of receiptRows) {
    if (repoQuery && !rec.repoFullName.toLowerCase().includes(repoQuery)) continue;
    const files = safeJsonParse<ChangesetFileReceiptEntry[]>(rec.filesJson, []);
    items.push({
      id: rec.id,
      repoFullName: rec.repoFullName,
      kind: 'changeset',
      title: rec.commitMessage,
      author: rec.authorActor,
      state: rec.status,
      touchedFiles: files.map((f) => f.filePath),
      checksStatus: 'passing',
      reviewState: 'approved',
      updatedAt: rec.createdAt.toISOString(),
    });
  }

  return buildIntentTriageDigest(items);
}

// ---------------------------------------------------------------------------
// 3. Dry-Run & Atomic Checkout-Free Changeset Writer + Live GitHub Git Data API
// ---------------------------------------------------------------------------

async function loadExistingDocsMap(
  tx: Pick<PrismaClient, 'gitHubMirroredDoc'>,
  repoFullName: string
): Promise<{
  byPath: Map<string, ExistingDocStateForGuard & { docId: string; docKind: string; title: string }>;
}> {
  const rows = await tx.gitHubMirroredDoc.findMany({
    where: { repoFullName },
  });
  const byPath = new Map<
    string,
    ExistingDocStateForGuard & { docId: string; docKind: string; title: string }
  >();
  for (const row of rows) {
    const entry = {
      filePath: row.filePath,
      exists: true,
      currentSha: row.sha,
      currentContent: row.rawMarkdown,
      docId: row.id,
      docKind: row.docKind,
      title: row.title,
    };
    byPath.set(row.filePath, entry);
    byPath.set(row.filePath.toLowerCase(), entry);
  }
  return { byPath };
}

export async function dryRunCheckoutFreeChangeset(
  prisma: PrismaClient,
  input: Omit<LandChangesetInput, 'idempotencyKey' | 'mode'>
): Promise<DryRunChangesetResult> {
  const parsedRepo = normalizeGitHubRepoInput(input.repo);
  if (!parsedRepo) {
    return {
      ok: false,
      statusCode: 400,
      errorCode: 'INVALID_REPO',
      errorMessage: 'Invalid GitHub repository identifier (expected owner/repo).',
    };
  }

  if (input.superfanRepoLock) {
    const boundary = assertSuperfanRepoBoundary(input.superfanRepoLock, parsedRepo.fullName);
    if (!boundary.allowed) {
      return {
        ok: false,
        statusCode: boundary.statusCode,
        errorCode: 'REPO_SCOPE_VIOLATION',
        errorMessage: boundary.reason || 'Repository scope violation.',
      };
    }
  }

  const branch = String(input.branch || 'main').trim() || 'main';
  if (!/^[A-Za-z0-9._/-]{1,120}$/.test(branch) || branch.includes('..')) {
    return {
      ok: false,
      statusCode: 400,
      errorCode: 'INVALID_BRANCH',
      errorMessage: 'Invalid Git branch name.',
    };
  }

  const validated = validateChangesetFileEntries({
    commitMessage: input.commitMessage,
    files: input.files,
  });
  if (!validated.ok) {
    return {
      ok: false,
      statusCode: 400,
      errorCode: validated.errorCode,
      errorMessage: validated.errorMessage,
    };
  }

  if (!input.humanConfirmedDestructive) {
    for (const f of validated.files) {
      const fw = evaluateMonolithDriftFirewall({
        filePathOrTitle: f.filePath,
        markdownContent: f.content,
        action: 'land_github_changeset',
      });
      if (!fw.allowed) {
        return {
          ok: false,
          statusCode: 409,
          gatewayOutcome: 'denied',
          errorCode: 'MONOLITH_DRIFT_BLOCKED',
          errorMessage: `Anti-500KB Monolith Firewall blocked "${f.filePath}": ${fw.reasons.join('; ')}. ${fw.remediation}`,
        };
      }
    }
  }

  // BR-004: Protect acceptance tests & canonical workflow paths from builder modification
  const pilotCfgDry = await prisma.autonomyPilotConfig.findFirst({
    where: { workspaceId: 'default' },
  });
  const dryProtectedPaths = safeJsonParse<string[]>(
    pilotCfgDry?.protectedPathsJson,
    DEFAULT_PROTECTED_PATHS
  );
  const dryVerifiers = safeJsonParse<string[]>(
    pilotCfgDry?.independentVerifiersJson,
    DEFAULT_INDEPENDENT_VERIFIERS
  );
  const dryPathGuard = evaluateProtectedPathGuard({
    actor: String(input.authorActor || 'workspace-user'),
    filePaths: validated.files.map((f) => f.filePath),
    protectedPaths: dryProtectedPaths,
    independentVerifiers: dryVerifiers,
    isDirectHumanAdmin: input.isDirectHumanAdmin,
  });
  if (!dryPathGuard.allowed) {
    return {
      ok: false,
      statusCode: 409,
      gatewayOutcome: 'denied',
      errorCode: 'PROTECTED_PATH_DENIED',
      errorMessage: dryPathGuard.message,
    };
  }

  const { byPath } = await loadExistingDocsMap(prisma, parsedRepo.fullName);

  const cas = evaluateCasShaGuard(validated.files, byPath);
  if (!cas.ok) {
    return {
      ok: false,
      statusCode: 409,
      errorCode: cas.errorCode,
      errorMessage: cas.errorMessage,
    };
  }

  const wipe = evaluateDocWipeGuard(validated.files, byPath, {
    allowDestructiveShrink: input.allowDestructiveShrink,
    humanConfirmedDestructive: input.humanConfirmedDestructive,
  });

  const combinedDiffs: string[] = [];
  const filePreviews: NonNullable<DryRunChangesetResult['files']> = [];

  for (const f of validated.files) {
    const existing = byPath.get(f.filePath) ?? byPath.get(f.filePath.toLowerCase());
    const beforeContent = existing?.exists ? existing.currentContent : '';
    const stats = computeLineDiffStats(beforeContent, f.content);
    const unifiedDiff = generateUnifiedFileDiff(f.filePath, beforeContent, f.content);
    if (unifiedDiff) combinedDiffs.push(unifiedDiff);
    filePreviews.push({
      filePath: f.filePath,
      existedBefore: Boolean(existing?.exists),
      beforeSha: existing?.exists ? existing.currentSha : null,
      proposedGitBlobSha1: f.gitBlobSha1,
      proposedSha256: f.contentSha256,
      additions: stats.additions,
      deletions: stats.deletions,
      unifiedDiff,
    });
  }

  const triage = classifyChangesetIntentAndRisk({
    title: input.commitMessage.trim(),
    kind: 'changeset',
    diffText: combinedDiffs.join('\n'),
    touchedFiles: validated.files.map((f) => f.filePath),
  });

  if (!wipe.ok) {
    return {
      ok: false,
      statusCode: 409,
      gatewayOutcome: 'denied',
      errorCode: wipe.errorCode,
      errorMessage: wipe.errorMessage,
      repoFullName: parsedRepo.fullName,
      branch,
      triage,
      files: filePreviews,
      blockedWipeFiles: wipe.blockedFiles,
    };
  }

  return {
    ok: true,
    statusCode: 200,
    gatewayOutcome: 'accepted',
    repoFullName: parsedRepo.fullName,
    branch,
    triage,
    files: filePreviews,
  };
}

/**
 * Executes a checkout-free multi-file commit via GitHub's Git Data REST API
 * (`GET /git/ref` -> `GET /git/commits` -> `POST /git/blobs` -> `POST /git/trees` -> `POST /git/commits` -> `PATCH /git/refs` with `force: false`).
 * Never clones a working tree and NEVER force-pushes.
 */
async function executeLiveGitHubGitDataCommit(input: {
  owner: string;
  repo: string;
  branch: string;
  commitMessage: string;
  files: Array<{ filePath: string; content: string }>;
  token: string;
  fetchImpl: typeof fetch;
}): Promise<{
  baseRefSha: string;
  commitSha: string;
  htmlUrl: string;
}> {
  const baseApi = `https://api.github.com/repos/${encodeURIComponent(input.owner)}/${encodeURIComponent(input.repo)}`;
  const headers: Record<string, string> = {
    Accept: 'application/vnd.github+json',
    Authorization: `Bearer ${input.token}`,
    'Content-Type': 'application/json',
    'User-Agent': 'Folio-Workspace-Scion-Bridge',
  };

  const encodedBranch = input.branch.split('/').map(encodeURIComponent).join('/');

  // 1. Read current branch HEAD ref
  const refRes = await input.fetchImpl(`${baseApi}/git/ref/heads/${encodedBranch}`, {
    method: 'GET',
    headers,
    signal: AbortSignal.timeout(12_000),
  });
  if (!refRes.ok) {
    throw new Error(`GitHub Git Ref lookup failed (HTTP ${refRes.status}) on branch "${input.branch}".`);
  }
  const refJson = (await refRes.json()) as { object?: { sha?: string } };
  const baseRefSha = String(refJson.object?.sha || '').trim();
  if (!/^[0-9a-f]{40}$/i.test(baseRefSha)) {
    throw new Error('GitHub returned an invalid HEAD commit SHA.');
  }

  // 2. Read base commit's tree SHA
  const baseCommitRes = await input.fetchImpl(`${baseApi}/git/commits/${baseRefSha}`, {
    method: 'GET',
    headers,
    signal: AbortSignal.timeout(12_000),
  });
  if (!baseCommitRes.ok) {
    throw new Error(`GitHub base commit fetch failed (HTTP ${baseCommitRes.status}).`);
  }
  const baseCommitJson = (await baseCommitRes.json()) as { tree?: { sha?: string } };
  const baseTreeSha = String(baseCommitJson.tree?.sha || '').trim();
  if (!/^[0-9a-f]{40}$/i.test(baseTreeSha)) {
    throw new Error('GitHub returned an invalid base tree SHA.');
  }

  // 3. Create UTF-8 blobs for every file in the changeset
  const treeEntries: Array<{ path: string; mode: '100644'; type: 'blob'; sha: string }> = [];
  for (const file of input.files) {
    const blobRes = await input.fetchImpl(`${baseApi}/git/blobs`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ content: file.content, encoding: 'utf-8' }),
      signal: AbortSignal.timeout(12_000),
    });
    if (!blobRes.ok) {
      throw new Error(`GitHub blob creation failed for "${file.filePath}" (HTTP ${blobRes.status}).`);
    }
    const blobJson = (await blobRes.json()) as { sha?: string };
    const blobSha = String(blobJson.sha || '').trim();
    if (!/^[0-9a-f]{40}$/i.test(blobSha)) {
      throw new Error(`GitHub returned invalid blob SHA for "${file.filePath}".`);
    }
    treeEntries.push({
      path: file.filePath,
      mode: '100644',
      type: 'blob',
      sha: blobSha,
    });
  }

  // 4. Create derived tree off base_tree
  const treeRes = await input.fetchImpl(`${baseApi}/git/trees`, {
    method: 'POST',
    headers,
    body: JSON.stringify({
      base_tree: baseTreeSha,
      tree: treeEntries,
    }),
    signal: AbortSignal.timeout(12_000),
  });
  if (!treeRes.ok) {
    throw new Error(`GitHub tree creation failed (HTTP ${treeRes.status}).`);
  }
  const treeJson = (await treeRes.json()) as { sha?: string };
  const newTreeSha = String(treeJson.sha || '').trim();
  if (!/^[0-9a-f]{40}$/i.test(newTreeSha)) {
    throw new Error('GitHub returned invalid new tree SHA.');
  }

  // 5. Create commit object parented strictly on baseRefSha
  const commitRes = await input.fetchImpl(`${baseApi}/git/commits`, {
    method: 'POST',
    headers,
    body: JSON.stringify({
      message: input.commitMessage,
      tree: newTreeSha,
      parents: [baseRefSha],
    }),
    signal: AbortSignal.timeout(12_000),
  });
  if (!commitRes.ok) {
    throw new Error(`GitHub commit creation failed (HTTP ${commitRes.status}).`);
  }
  const commitJson = (await commitRes.json()) as { sha?: string; html_url?: string };
  const newCommitSha = String(commitJson.sha || '').trim();
  if (!/^[0-9a-f]{40}$/i.test(newCommitSha)) {
    throw new Error('GitHub returned invalid commit SHA.');
  }

  // 6. Fast-forward branch ref ONLY (`force: false` — never clobber concurrent remote pushes!)
  const updateRefRes = await input.fetchImpl(`${baseApi}/git/refs/heads/${encodedBranch}`, {
    method: 'PATCH',
    headers,
    body: JSON.stringify({
      sha: newCommitSha,
      force: false,
    }),
    signal: AbortSignal.timeout(12_000),
  });
  if (!updateRefRes.ok) {
    const status = updateRefRes.status;
    if (status === 422 || status === 409) {
      const err = new Error(
        `Remote branch "${input.branch}" advanced concurrently since ${baseRefSha.slice(0, 7)} (fast-forward CAS rejected, HTTP ${status}).`
      );
      (err as Error & { code?: string }).code = 'CAS_REMOTE_REF_CONFLICT';
      throw err;
    }
    throw new Error(`GitHub ref fast-forward failed (HTTP ${status}).`);
  }

  return {
    baseRefSha,
    commitSha: newCommitSha,
    htmlUrl:
      commitJson.html_url ||
      `https://github.com/${encodeURIComponent(input.owner)}/${encodeURIComponent(input.repo)}/commit/${newCommitSha}`,
  };
}

export async function landCheckoutFreeChangeset(
  prisma: PrismaClient,
  input: LandChangesetInput
): Promise<LandChangesetResult> {
  const parsedRepo = normalizeGitHubRepoInput(input.repo);
  if (!parsedRepo) {
    return {
      ok: false,
      statusCode: 400,
      errorCode: 'INVALID_REPO',
      errorMessage: 'Invalid GitHub repository identifier (expected owner/repo).',
    };
  }

  if (input.superfanRepoLock) {
    const boundary = assertSuperfanRepoBoundary(input.superfanRepoLock, parsedRepo.fullName);
    if (!boundary.allowed) {
      return {
        ok: false,
        statusCode: boundary.statusCode,
        errorCode: 'REPO_SCOPE_VIOLATION',
        errorMessage: boundary.reason || 'Repository scope violation.',
      };
    }
  }

  const branch = String(input.branch || 'main').trim() || 'main';
  if (!/^[A-Za-z0-9._/-]{1,120}$/.test(branch) || branch.includes('..')) {
    return {
      ok: false,
      statusCode: 400,
      errorCode: 'INVALID_BRANCH',
      errorMessage: 'Invalid Git branch name.',
    };
  }

  const validated = validateChangesetFileEntries({
    commitMessage: input.commitMessage,
    files: input.files,
  });
  if (!validated.ok) {
    return {
      ok: false,
      statusCode: 400,
      errorCode: validated.errorCode,
      errorMessage: validated.errorMessage,
    };
  }

  if (!input.humanConfirmedDestructive) {
    for (const f of validated.files) {
      const fw = evaluateMonolithDriftFirewall({
        filePathOrTitle: f.filePath,
        markdownContent: f.content,
        action: 'land_github_changeset',
      });
      if (!fw.allowed) {
        return {
          ok: false,
          statusCode: 409,
          gatewayOutcome: 'denied',
          errorCode: 'MONOLITH_DRIFT_BLOCKED',
          errorMessage: `Anti-500KB Monolith Firewall blocked "${f.filePath}": ${fw.reasons.join('; ')}. ${fw.remediation}`,
        };
      }
    }
  }

  // BR-004: Protect acceptance tests & canonical workflow paths from builder modification
  const pilotCfg = await prisma.autonomyPilotConfig.findFirst({
    where: { workspaceId: 'default' },
  });
  const protectedPaths = safeJsonParse<string[]>(
    pilotCfg?.protectedPathsJson,
    DEFAULT_PROTECTED_PATHS
  );
  const independentVerifiers = safeJsonParse<string[]>(
    pilotCfg?.independentVerifiersJson,
    DEFAULT_INDEPENDENT_VERIFIERS
  );
  const pathGuard = evaluateProtectedPathGuard({
    actor: String(input.authorActor || 'workspace-user'),
    filePaths: validated.files.map((f) => f.filePath),
    protectedPaths,
    independentVerifiers,
    isDirectHumanAdmin: input.isDirectHumanAdmin,
  });
  if (!pathGuard.allowed) {
    return {
      ok: false,
      statusCode: 409,
      gatewayOutcome: 'denied',
      errorCode: 'PROTECTED_PATH_DENIED',
      errorMessage: pathGuard.message,
    };
  }

  // BR-010: If leaseId or fencingToken is provided, deterministically enforce fenced claim before write
  if (input.leaseId || input.fencingToken !== undefined) {
    const leaseRow = input.leaseId
      ? await prisma.resourceLock.findUnique({ where: { id: input.leaseId } })
      : null;
    const fenceCheck = evaluateGatewayFenceCheck({
      lease: leaseRow
        ? {
            id: leaseRow.id,
            lockKey: leaseRow.lockKey,
            holderActor: leaseRow.holderActor,
            leaseToken: leaseRow.leaseToken,
            fencingToken: leaseRow.fencingToken ?? 1,
            leaseState: (leaseRow.leaseState as ResourceLeaseStateId) || 'active',
            leaseMode: (leaseRow.leaseMode as ResourceLeaseModeId) || 'exclusive',
            expiresAt: leaseRow.expiresAt.toISOString(),
          }
        : null,
      actor: String(input.authorActor || 'workspace-user'),
      providedLeaseId: input.leaseId ?? null,
      providedFencingToken: input.fencingToken ?? null,
    });
    if (!fenceCheck.allowed) {
      return {
        ok: false,
        statusCode: fenceCheck.statusCode,
        gatewayOutcome: fenceCheck.gatewayOutcome,
        errorCode: fenceCheck.errorCode,
        errorMessage: fenceCheck.message,
      };
    }
  }

  const idempotencyKey =
    typeof input.idempotencyKey === 'string' && input.idempotencyKey.trim()
      ? input.idempotencyKey.trim().slice(0, 140)
      : null;

  const payloadSha256 = computeChangesetPayloadHash({
    repoFullName: parsedRepo.fullName,
    branch,
    commitMessage: input.commitMessage,
    files: input.files,
  });

  // Serialize per-repo read-validate-backup-commit execution
  return withRepoChangesetMutex<LandChangesetResult>(parsedRepo.fullName, async () => {
    // 1. Check idempotency key before mutating anything
    if (idempotencyKey) {
      const existingReceipt = await prisma.gitHubChangesetReceipt.findUnique({
        where: { idempotencyKey },
      });
      if (existingReceipt) {
        if (existingReceipt.payloadSha256 !== payloadSha256) {
          return {
            ok: false,
            statusCode: 409,
            errorCode: 'IDEMPOTENCY_PAYLOAD_MISMATCH',
            errorMessage: `Idempotency key "${idempotencyKey}" was already used with a different changeset payload.`,
          };
        }
        return {
          ok: true,
          statusCode: 200,
          idempotentReplay: true,
          receipt: mapReceiptRow(existingReceipt),
        };
      }
    }

    // 2. Read current mirrored doc state & verify CAS + Doc-Wipe guards
    const { byPath } = await loadExistingDocsMap(prisma, parsedRepo.fullName);

    const cas = evaluateCasShaGuard(validated.files, byPath);
    if (!cas.ok) {
      return {
        ok: false,
        statusCode: 409,
        gatewayOutcome: 'conflict',
        errorCode: cas.errorCode,
        errorMessage: cas.errorMessage,
      };
    }

    const wipe = evaluateDocWipeGuard(validated.files, byPath, {
      allowDestructiveShrink: input.allowDestructiveShrink,
      humanConfirmedDestructive: input.humanConfirmedDestructive,
    });
    if (!wipe.ok) {
      return {
        ok: false,
        statusCode: 409,
        gatewayOutcome: 'denied',
        errorCode: wipe.errorCode,
        errorMessage: wipe.errorMessage,
      };
    }

    // 3. Determine execution mode (`live_github` vs `staged_local`)
    const requestedMode = input.mode || 'auto';
    const token = await getDecryptedGitHubToken(prisma);
    const connector = await prisma.gitHubRepoConnector.findUnique({
      where: {
        owner_repo: {
          owner: parsedRepo.owner,
          repo: parsedRepo.repo,
        },
      },
    });

    if (requestedMode === 'live_github' && !token) {
      return {
        ok: false,
        statusCode: 412,
        errorCode: 'GITHUB_TOKEN_REQUIRED',
        errorMessage:
          'Connect a GitHub Token or GitHub OAuth in GitHub Hub before executing live_github Git Data commits.',
      };
    }

    const shouldPushLive =
      requestedMode === 'live_github' ||
      (requestedMode === 'auto' &&
        Boolean(token) &&
        Boolean(connector?.enabled) &&
        connector?.direction !== 'github_to_folio');

    let liveCommitInfo: { baseRefSha: string; commitSha: string; htmlUrl: string } | null = null;
    if (shouldPushLive && token) {
      try {
        liveCommitInfo = await executeLiveGitHubGitDataCommit({
          owner: parsedRepo.owner,
          repo: parsedRepo.repo,
          branch,
          commitMessage: input.commitMessage.trim(),
          files: validated.files.map((f) => ({ filePath: f.filePath, content: f.content })),
          token,
          fetchImpl: input.fetchImpl ?? fetch,
        });
      } catch (err) {
        const code = (err as Error & { code?: string }).code;
        return {
          ok: false,
          statusCode: code === 'CAS_REMOTE_REF_CONFLICT' ? 409 : 502,
          gatewayOutcome: code === 'CAS_REMOTE_REF_CONFLICT' ? 'conflict' : 'unknown_outcome',
          errorCode: code || 'GITHUB_GIT_DATA_API_FAILED',
          errorMessage:
            err instanceof Error
              ? err.message
              : 'GitHub Git Data API commit failed; reconcile remote branch before retrying.',
        };
      }
    }

    // 4. Compute diffs & Antique triage metadata
    const combinedDiffs: string[] = [];
    let totalAdditions = 0;
    let totalDeletions = 0;
    const fileReceipts: ChangesetFileReceiptEntry[] = [];

    for (const file of validated.files) {
      const existing = byPath.get(file.filePath) ?? byPath.get(file.filePath.toLowerCase());
      const beforeContent = existing?.exists ? existing.currentContent : '';
      const stats = computeLineDiffStats(beforeContent, file.content);
      totalAdditions += stats.additions;
      totalDeletions += stats.deletions;
      const uDiff = generateUnifiedFileDiff(file.filePath, beforeContent, file.content);
      if (uDiff) combinedDiffs.push(uDiff);

      fileReceipts.push({
        filePath: file.filePath,
        existedBefore: Boolean(existing?.exists),
        beforeSha: existing?.exists ? existing.currentSha : null,
        afterSha: file.gitBlobSha1,
        afterSha256: file.contentSha256,
        byteLength: file.byteLength,
        additions: stats.additions,
        deletions: stats.deletions,
      });
    }

    const triage = classifyChangesetIntentAndRisk({
      title: input.commitMessage.trim(),
      kind: 'changeset',
      diffText: combinedDiffs.join('\n'),
      touchedFiles: validated.files.map((f) => f.filePath),
    });

    // 5. Atomic SQLite Transaction:
    //    (a) Re-verify CAS inside transaction
    //    (b) Persist SHA-256 verified pre-write verbatim backup in ClerkArchiveEntry
    //    (c) Upsert GitHubMirroredDoc & AgentDocumentIndex
    //    (d) Write immutable GitHubChangesetReceipt
    const nowIso = new Date().toISOString();
    const authorActor = String(input.authorActor || 'workspace-user').trim() || 'workspace-user';

    const savedReceipt = await prisma.$transaction(async (tx) => {
      const freshDocs = await loadExistingDocsMap(tx, parsedRepo.fullName);
      const txCas = evaluateCasShaGuard(validated.files, freshDocs.byPath);
      if (!txCas.ok) {
        const conflictErr = new Error(txCas.errorMessage || 'CAS SHA conflict inside transaction.');
        (conflictErr as Error & { errorCode?: string }).errorCode = txCas.errorCode || 'CAS_SHA_CONFLICT';
        throw conflictErr;
      }

      const beforeSnapshots: ChangesetBeforeSnapshotEntry[] = [];
      const beforeArchiveIds: string[] = [];

      for (const file of validated.files) {
        const existing =
          freshDocs.byPath.get(file.filePath) ?? freshDocs.byPath.get(file.filePath.toLowerCase());

        if (existing && existing.exists) {
          const beforeSha256 = computeSha256Hex(existing.currentContent);
          const archived = await tx.clerkArchiveEntry.upsert({
            where: {
              sourceType_sourceId_contentHash: {
                sourceType: 'github_changeset_prewrite',
                sourceId: existing.docId,
                contentHash: beforeSha256,
              },
            },
            create: {
              sourceType: 'github_changeset_prewrite',
              sourceId: existing.docId,
              sourceTitle: `${parsedRepo.fullName}:${existing.filePath}`,
              ownerAgent: authorActor,
              contentHash: beforeSha256,
              verbatimText: existing.currentContent,
              charLength: existing.currentContent.length,
              verifiedMatch: true,
              metadataJson: JSON.stringify({
                repoFullName: parsedRepo.fullName,
                branch,
                filePath: existing.filePath,
                beforeSha: existing.currentSha,
                archivedAt: nowIso,
              }),
            },
            update: {},
          });

          // Cryptographic read-back invariant: verify stored backup bytes match SHA-256 before overwriting!
          if (computeSha256Hex(archived.verbatimText) !== beforeSha256) {
            throw new Error(
              `CRITICAL_VAULT_MISMATCH: Pre-write backup SHA-256 verification failed for "${existing.filePath}"; aborting write.`
            );
          }

          beforeArchiveIds.push(archived.id);
          beforeSnapshots.push({
            filePath: existing.filePath,
            existedBefore: true,
            docId: existing.docId,
            docKind: existing.docKind,
            beforeTitle: existing.title,
            beforeSha: existing.currentSha,
            beforeSha256,
            beforeRawMarkdown: existing.currentContent,
            archiveEntryId: archived.id,
          });
        } else {
          beforeSnapshots.push({
            filePath: file.filePath,
            existedBefore: false,
            docId: null,
            docKind: 'markdown',
            beforeTitle: '',
            beforeSha: '',
            beforeSha256: '',
            beforeRawMarkdown: '',
            archiveEntryId: null,
          });
        }

        // Upsert mirrored document & AgentDocumentIndex
        const formatted = formatMirroredDocPage({
          owner: parsedRepo.owner,
          repo: parsedRepo.repo,
          branch,
          filePath: file.filePath,
          sha: file.gitBlobSha1,
          rawMarkdown: file.content,
          syncedAtIso: nowIso,
        });
        const agentDocId = stableMirrorAgentDocId(parsedRepo.fullName, file.filePath);

        await tx.gitHubMirroredDoc.upsert({
          where: {
            repoFullName_filePath: {
              repoFullName: parsedRepo.fullName,
              filePath: existing?.filePath || file.filePath,
            },
          },
          create: {
            connectorId: connector?.id || 'conn_checkout_free',
            repoFullName: parsedRepo.fullName,
            branch,
            filePath: file.filePath,
            title: formatted.title,
            docKind: existing?.docKind || 'markdown',
            sha: file.gitBlobSha1,
            rawMarkdown: file.content,
            formattedMarkdown: formatted.formattedMarkdown,
            htmlUrl: formatted.htmlUrl,
            agentDocId,
            lastSyncedAt: new Date(),
          },
          update: {
            branch,
            title: formatted.title,
            sha: file.gitBlobSha1,
            rawMarkdown: file.content,
            formattedMarkdown: formatted.formattedMarkdown,
            htmlUrl: formatted.htmlUrl,
            agentDocId,
            lastSyncedAt: new Date(),
          },
        });

        await tx.agentDocumentIndex.upsert({
          where: { id: agentDocId },
          create: {
            id: agentDocId,
            workspaceId: 'default',
            title: `${parsedRepo.repo}: ${formatted.title}`,
            icon: '📘',
            pageType: 'page',
            markdown: formatted.formattedMarkdown,
            tags: JSON.stringify(['github-mirror', parsedRepo.fullName, branch]),
            compactionImmune: true,
          },
          update: {
            title: `${parsedRepo.repo}: ${formatted.title}`,
            markdown: formatted.formattedMarkdown,
            tags: JSON.stringify(['github-mirror', parsedRepo.fullName, branch]),
          },
        });
      }

      const syntheticCommitSha =
        liveCommitInfo?.commitSha ||
        computeSha256Hex(`${parsedRepo.fullName}:${branch}:${nowIso}:${payloadSha256}`).slice(0, 40);

      const baseRefSha =
        liveCommitInfo?.baseRefSha ||
        beforeSnapshots.find((b) => b.existedBefore)?.beforeSha ||
        'initial-empty-tree';

      return tx.gitHubChangesetReceipt.create({
        data: {
          workspaceId: 'default',
          idempotencyKey,
          payloadSha256,
          repoFullName: parsedRepo.fullName,
          branch,
          commitMessage: input.commitMessage.trim(),
          authorActor,
          executionMode: liveCommitInfo ? 'live_github' : 'staged_local',
          status: liveCommitInfo ? 'committed' : 'staged_local',
          riskTier: triage.riskTier,
          intentSummary: triage.plainIntentSummary,
          baseRefSha,
          resultCommitSha: syntheticCommitSha,
          filesChangedCount: validated.files.length,
          additionsCount: totalAdditions,
          deletionsCount: totalDeletions,
          filesJson: JSON.stringify(fileReceipts),
          beforeSnapshotJson: JSON.stringify(beforeSnapshots),
          beforeArchiveIdsJson: JSON.stringify(beforeArchiveIds),
          hazardFlagsJson: JSON.stringify(triage.hazardFlags),
          externalCommitUrl: liveCommitInfo?.htmlUrl || null,
        },
      });
    });

    return {
      ok: true,
      statusCode: 201,
      gatewayOutcome: 'accepted',
      receipt: mapReceiptRow(savedReceipt),
      triage,
    };
  }).catch((err: unknown) => {
    const code = (err as Error & { errorCode?: string })?.errorCode;
    return {
      ok: false,
      statusCode: code?.startsWith('CAS_') ? 409 : 500,
      gatewayOutcome: code?.startsWith('CAS_') ? 'conflict' : 'unknown_outcome',
      errorCode: code || 'CHANGESET_TRANSACTION_FAILED',
      errorMessage: err instanceof Error ? err.message : 'Changeset transaction failed.',
    };
  });
}

// ---------------------------------------------------------------------------
// 4. Atomic SHA-256 Verified Verbatim Rollback (`rollbackCheckoutFreeChangeset`)
// ---------------------------------------------------------------------------

export async function listChangesetReceipts(
  prisma: PrismaClient,
  filters?: { repo?: string; limit?: number }
): Promise<GitHubChangesetReceiptDto[]> {
  const limit = Math.max(1, Math.min(100, Number(filters?.limit) || 30));
  const repoQuery = filters?.repo?.trim().toLowerCase() || '';
  const rows = await prisma.gitHubChangesetReceipt.findMany({
    orderBy: [{ createdAt: 'desc' }],
    take: limit,
  });
  return rows
    .filter((r) => !repoQuery || r.repoFullName.toLowerCase().includes(repoQuery))
    .map(mapReceiptRow);
}

export async function rollbackCheckoutFreeChangeset(
  prisma: PrismaClient,
  input: {
    receiptId: string;
    actorName?: string;
    forceOverrideNewerEdits?: boolean;
  }
): Promise<RollbackChangesetResult> {
  const receiptId = String(input.receiptId || '').trim();
  if (!receiptId) {
    return {
      ok: false,
      statusCode: 400,
      errorCode: 'MISSING_RECEIPT_ID',
      errorMessage: 'receiptId is required to roll back a changeset.',
    };
  }

  const targetRow = await prisma.gitHubChangesetReceipt.findUnique({
    where: { id: receiptId },
  });
  if (!targetRow) {
    return {
      ok: false,
      statusCode: 404,
      errorCode: 'RECEIPT_NOT_FOUND',
      errorMessage: `Changeset receipt "${receiptId}" was not found.`,
    };
  }

  return withRepoChangesetMutex(targetRow.repoFullName, async () => {
    const freshTarget = await prisma.gitHubChangesetReceipt.findUnique({
      where: { id: receiptId },
    });
    if (!freshTarget) {
      return {
        ok: false,
        statusCode: 404,
        errorCode: 'RECEIPT_NOT_FOUND',
        errorMessage: `Changeset receipt "${receiptId}" was not found.`,
      };
    }
    if (freshTarget.status === 'rolled_back') {
      return {
        ok: false,
        statusCode: 409,
        errorCode: 'ALREADY_ROLLED_BACK',
        errorMessage: `Changeset "${receiptId}" was already rolled back.`,
      };
    }

    const parsedRepo = normalizeGitHubRepoInput(freshTarget.repoFullName);
    if (!parsedRepo) {
      return {
        ok: false,
        statusCode: 400,
        errorCode: 'INVALID_REPO',
        errorMessage: 'Invalid repository on stored changeset receipt.',
      };
    }

    const fileEntries = safeJsonParse<ChangesetFileReceiptEntry[]>(freshTarget.filesJson, []);
    const beforeSnapshots = safeJsonParse<ChangesetBeforeSnapshotEntry[]>(
      freshTarget.beforeSnapshotJson,
      []
    );
    if (beforeSnapshots.length === 0) {
      return {
        ok: false,
        statusCode: 409,
        errorCode: 'MISSING_BEFORE_SNAPSHOT',
        errorMessage: 'Changeset receipt does not contain a restorable pre-write snapshot.',
      };
    }

    const actorName = String(input.actorName || 'workspace-user').trim() || 'workspace-user';
    const nowIso = new Date().toISOString();

    try {
      const txResult = await prisma.$transaction(async (tx) => {
        const { byPath } = await loadExistingDocsMap(tx, parsedRepo.fullName);
        const rollbackFileReceipts: ChangesetFileReceiptEntry[] = [];
        const rollbackArchiveIds: string[] = [];

        for (const snap of beforeSnapshots) {
          const current =
            byPath.get(snap.filePath) ?? byPath.get(snap.filePath.toLowerCase());
          const expectedAfterEntry = fileEntries.find(
            (f) => f.filePath.toLowerCase() === snap.filePath.toLowerCase()
          );

          // Prevent silent rollback clobber if a NEWER edit modified this file after `freshTarget`!
          if (
            expectedAfterEntry &&
            current?.exists &&
            current.currentSha !== expectedAfterEntry.afterSha &&
            input.forceOverrideNewerEdits !== true
          ) {
            const err = new Error(
              `Rollback safety guard on "${snap.filePath}": file was modified by a newer changeset (expected "${expectedAfterEntry.afterSha.slice(0, 8)}", found "${current.currentSha.slice(0, 8)}"). Roll back newer changesets first or pass forceOverrideNewerEdits=true.`
            );
            (err as Error & { errorCode?: string }).errorCode = 'ROLLBACK_NEWER_EDIT_CONFLICT';
            throw err;
          }

          // Archive current state prior to rollback so even a forced rollback is 100% lossless
          if (current?.exists) {
            const curSha256 = computeSha256Hex(current.currentContent);
            const preRollbackArchive = await tx.clerkArchiveEntry.upsert({
              where: {
                sourceType_sourceId_contentHash: {
                  sourceType: 'github_changeset_prerollback',
                  sourceId: current.docId,
                  contentHash: curSha256,
                },
              },
              create: {
                sourceType: 'github_changeset_prerollback',
                sourceId: current.docId,
                sourceTitle: `${parsedRepo.fullName}:${current.filePath}`,
                ownerAgent: actorName,
                contentHash: curSha256,
                verbatimText: current.currentContent,
                charLength: current.currentContent.length,
                verifiedMatch: true,
                metadataJson: JSON.stringify({
                  rollbackOfReceiptId: freshTarget.id,
                  archivedAt: nowIso,
                }),
              },
              update: {},
            });
            rollbackArchiveIds.push(preRollbackArchive.id);
          }

          if (snap.existedBefore) {
            // Retrieve verbatim bytes from ClerkArchiveEntry when linked, verifying exact SHA-256!
            let verbatimToRestore = snap.beforeRawMarkdown;
            if (snap.archiveEntryId) {
              const vaultEntry = await tx.clerkArchiveEntry.findUnique({
                where: { id: snap.archiveEntryId },
              });
              if (vaultEntry) {
                verbatimToRestore = vaultEntry.verbatimText;
              }
            }

            if (computeSha256Hex(verbatimToRestore) !== snap.beforeSha256) {
              const err = new Error(
                `VAULT_INTEGRITY_ERROR: Stored pre-write SHA-256 did not match restored text for "${snap.filePath}". Aborting rollback.`
              );
              (err as Error & { errorCode?: string }).errorCode = 'VAULT_INTEGRITY_ERROR';
              throw err;
            }

            const restoredSha = snap.beforeSha || computeGitBlobSha1(verbatimToRestore);
            const formatted = formatMirroredDocPage({
              owner: parsedRepo.owner,
              repo: parsedRepo.repo,
              branch: freshTarget.branch,
              filePath: snap.filePath,
              sha: restoredSha,
              rawMarkdown: verbatimToRestore,
              syncedAtIso: nowIso,
            });
            const agentDocId = stableMirrorAgentDocId(parsedRepo.fullName, snap.filePath);

            await tx.gitHubMirroredDoc.upsert({
              where: {
                repoFullName_filePath: {
                  repoFullName: parsedRepo.fullName,
                  filePath: snap.filePath,
                },
              },
              create: {
                 ...(snap.docId ? { id: snap.docId } : {}),
                connectorId: 'conn_checkout_free',
                repoFullName: parsedRepo.fullName,
                branch: freshTarget.branch,
                filePath: snap.filePath,
                title: snap.beforeTitle || formatted.title,
                docKind: snap.docKind || 'markdown',
                sha: restoredSha,
                rawMarkdown: verbatimToRestore,
                formattedMarkdown: formatted.formattedMarkdown,
                htmlUrl: formatted.htmlUrl,
                agentDocId,
                lastSyncedAt: new Date(),
              },
              update: {
                title: snap.beforeTitle || formatted.title,
                sha: restoredSha,
                rawMarkdown: verbatimToRestore,
                formattedMarkdown: formatted.formattedMarkdown,
                htmlUrl: formatted.htmlUrl,
                lastSyncedAt: new Date(),
              },
            });

            await tx.agentDocumentIndex.upsert({
              where: { id: agentDocId },
              create: {
                id: agentDocId,
                workspaceId: 'default',
                title: `${parsedRepo.repo}: ${snap.beforeTitle || formatted.title}`,
                icon: '📘',
                pageType: 'page',
                markdown: formatted.formattedMarkdown,
                tags: JSON.stringify(['github-mirror', parsedRepo.fullName, freshTarget.branch]),
                compactionImmune: true,
              },
              update: {
                title: `${parsedRepo.repo}: ${snap.beforeTitle || formatted.title}`,
                markdown: formatted.formattedMarkdown,
              },
            });

            const stats = computeLineDiffStats(
              current?.currentContent || '',
              verbatimToRestore
            );
            rollbackFileReceipts.push({
              filePath: snap.filePath,
              existedBefore: Boolean(current?.exists),
              beforeSha: current?.currentSha || null,
              afterSha: restoredSha,
              afterSha256: snap.beforeSha256,
              byteLength: Buffer.byteLength(verbatimToRestore, 'utf8'),
              additions: stats.additions,
              deletions: stats.deletions,
            });
          } else {
            // File did not exist prior to the changeset — remove newly created mirrored doc cleanly
            const agentDocId = stableMirrorAgentDocId(parsedRepo.fullName, snap.filePath);
            await tx.gitHubMirroredDoc.deleteMany({
              where: {
                repoFullName: parsedRepo.fullName,
                filePath: snap.filePath,
              },
            });
            await tx.agentDocumentIndex.deleteMany({
              where: { id: agentDocId },
            });
            rollbackFileReceipts.push({
              filePath: snap.filePath,
              existedBefore: Boolean(current?.exists),
              beforeSha: current?.currentSha || null,
              afterSha: 'deleted-restored-absent',
              afterSha256: '',
              byteLength: 0,
              additions: 0,
              deletions: current?.currentContent ? current.currentContent.split('\n').length : 0,
            });
          }
        }

        const rollbackCommitSha = computeSha256Hex(
          `rollback:${freshTarget.id}:${nowIso}`
        ).slice(0, 40);

        const createdRollbackReceipt = await tx.gitHubChangesetReceipt.create({
          data: {
            workspaceId: 'default',
            payloadSha256: computeSha256Hex(`rollback:${freshTarget.id}`),
            repoFullName: freshTarget.repoFullName,
            branch: freshTarget.branch,
            commitMessage: `revert: restore verbatim pre-write snapshot of "${freshTarget.commitMessage.slice(0, 120)}"`,
            authorActor: actorName,
            executionMode: 'staged_local',
            status: 'staged_local',
            riskTier: 'docs_architecture',
            intentSummary: `SHA-256 verified verbatim rollback of changeset ${freshTarget.resultCommitSha.slice(0, 8)}.`,
            baseRefSha: freshTarget.resultCommitSha,
            resultCommitSha: rollbackCommitSha,
            filesChangedCount: rollbackFileReceipts.length,
            additionsCount: rollbackFileReceipts.reduce((s, f) => s + f.additions, 0),
            deletionsCount: rollbackFileReceipts.reduce((s, f) => s + f.deletions, 0),
            filesJson: JSON.stringify(rollbackFileReceipts),
            beforeSnapshotJson: JSON.stringify([]),
            beforeArchiveIdsJson: JSON.stringify(rollbackArchiveIds),
            hazardFlagsJson: JSON.stringify([]),
          },
        });

        const updatedOriginal = await tx.gitHubChangesetReceipt.update({
          where: { id: freshTarget.id },
          data: {
            status: 'rolled_back',
            rolledBackAt: new Date(),
            rolledBackBy: actorName,
            rollbackReceiptId: createdRollbackReceipt.id,
          },
        });

        return { updatedOriginal, createdRollbackReceipt, count: beforeSnapshots.length };
      });

      return {
        ok: true,
        statusCode: 200,
        restoredFilesCount: txResult.count,
        originalReceipt: mapReceiptRow(txResult.updatedOriginal),
        rollbackReceipt: mapReceiptRow(txResult.createdRollbackReceipt),
      };
    } catch (err) {
      const code = (err as Error & { errorCode?: string })?.errorCode;
      return {
        ok: false,
        statusCode: code === 'ROLLBACK_NEWER_EDIT_CONFLICT' ? 409 : 500,
        errorCode: code || 'ROLLBACK_FAILED',
        errorMessage: err instanceof Error ? err.message : 'Rollback failed.',
      };
    }
  });
}

// ---------------------------------------------------------------------------
// 5. Repo-Scoped `Superfan` Watcher Profiles & Sweeps
// ---------------------------------------------------------------------------

export async function listRepoSuperfans(
  prisma: PrismaClient
): Promise<GitHubSuperfanProfileDto[]> {
  await ensureAgentScaleGitHubSeeded(prisma);
  const rows = await prisma.gitHubSuperfanProfile.findMany({
    orderBy: [{ createdAt: 'asc' }],
  });
  return rows.map(mapSuperfanRow);
}

export async function upsertRepoSuperfan(
  prisma: PrismaClient,
  input: {
    id?: string;
    name: string;
    repo: string;
    branch?: string;
    focusArea?: string;
    watchedPaths?: string[];
    invariants?: string[];
    autoCollapseRoutine?: boolean;
    escalateToChannelSlug?: string;
    enabled?: boolean;
  }
): Promise<GitHubSuperfanProfileDto> {
  const parsedRepo = normalizeGitHubRepoInput(input.repo);
  if (!parsedRepo) {
    throw new Error('Invalid repository format for Superfan (expected owner/repo).');
  }
  const cleanName = String(input.name || '').trim();
  if (cleanName.length < 2 || cleanName.length > 120) {
    throw new Error('Superfan name must be between 2 and 120 characters.');
  }

  const branch = String(input.branch || 'main').trim() || 'main';
  const focusArea = ['doc_integrity_and_ci', 'release_gate', 'security_and_schema'].includes(
    String(input.focusArea || '')
  )
    ? String(input.focusArea)
    : 'doc_integrity_and_ci';

  const watchedPaths = Array.isArray(input.watchedPaths)
    ? input.watchedPaths.map((p) => String(p || '').trim()).filter(Boolean).slice(0, 20)
    : ['README.md', 'docs/'];
  const invariants = Array.isArray(input.invariants)
    ? input.invariants.map((s) => String(s || '').trim()).filter(Boolean).slice(0, 12)
    : [];

  if (input.id) {
    const updated = await prisma.gitHubSuperfanProfile.update({
      where: { id: input.id },
      data: {
        name: cleanName,
        repoFullName: parsedRepo.fullName,
        branch,
        focusArea,
        watchedPathsJson: JSON.stringify(watchedPaths),
        invariantsJson: JSON.stringify(invariants),
        ...(typeof input.autoCollapseRoutine === 'boolean'
          ? { autoCollapseRoutine: input.autoCollapseRoutine }
          : {}),
        ...(input.escalateToChannelSlug
          ? { escalateToChannelSlug: input.escalateToChannelSlug.trim() }
          : {}),
        ...(typeof input.enabled === 'boolean' ? { enabled: input.enabled } : {}),
      },
    });
    return mapSuperfanRow(updated);
  }

  const slugBase = cleanName
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 48) || 'repo-superfan';
  const slug = `${slugBase}-${crypto.randomBytes(2).toString('hex')}`;

  const created = await prisma.gitHubSuperfanProfile.create({
    data: {
      slug,
      name: cleanName,
      repoFullName: parsedRepo.fullName,
      branch,
      focusArea,
      watchedPathsJson: JSON.stringify(watchedPaths),
      invariantsJson: JSON.stringify(invariants),
      autoCollapseRoutine: input.autoCollapseRoutine ?? true,
      escalateToChannelSlug: input.escalateToChannelSlug?.trim() || 'backend-architecture',
      enabled: input.enabled ?? true,
    },
  });
  return mapSuperfanRow(created);
}

export async function runSingleSuperfanSweep(
  prisma: PrismaClient,
  input: {
    superfanIdOrSlug: string;
    requestedRepo?: string;
    escalateCriticalToBoard?: boolean;
  }
): Promise<{
  ok: boolean;
  statusCode: number;
  errorCode?: string;
  errorMessage?: string;
  superfan?: GitHubSuperfanProfileDto;
  verdict?: SuperfanSweepVerdict;
  escalatedThreadId?: string | null;
}> {
  await ensureAgentScaleGitHubSeeded(prisma);

  const q = String(input.superfanIdOrSlug || '').trim();
  const row = await prisma.gitHubSuperfanProfile.findFirst({
    where: {
      OR: [
        { id: q },
        { slug: q },
        { repoFullName: q },
        { name: { contains: q } },
      ],
    },
  });

  if (!row) {
    return {
      ok: false,
      statusCode: 404,
      errorCode: 'SUPERFAN_NOT_FOUND',
      errorMessage: `Superfan profile "${q}" was not found.`,
    };
  }

  // Hard cross-repo boundary check if caller explicitly requested a target repo!
  if (input.requestedRepo && input.requestedRepo.trim()) {
    const boundary = assertSuperfanRepoBoundary(row.repoFullName, input.requestedRepo);
    if (!boundary.allowed) {
      return {
        ok: false,
        statusCode: boundary.statusCode,
        errorCode: 'REPO_SCOPE_VIOLATION',
        errorMessage: boundary.reason || 'Cross-repository access blocked.',
      };
    }
  }

  const [docsRows, trackedRows, catalogueRows, latestRuns] = await Promise.all([
    prisma.gitHubMirroredDoc.findMany({ where: { repoFullName: row.repoFullName } }),
    prisma.gitHubTrackedItem.findMany({
      where: { repoFullName: row.repoFullName, state: 'open' },
    }),
    prisma.gitHubWorkflowCatalogueItem.findMany({ where: { repoFullName: row.repoFullName } }),
    prisma.gitHubWorkflowRunRecord.findMany({
      where: { repoFullName: row.repoFullName },
      orderBy: [{ runCreatedAt: 'desc' }],
      take: 30,
    }),
  ]);

  const latestConclusionByWorkflow = new Map<string, string | null>();
  for (const run of latestRuns) {
    if (!latestConclusionByWorkflow.has(run.workflowPath)) {
      latestConclusionByWorkflow.set(run.workflowPath, run.conclusion);
    }
  }

  const verdict = evaluateSuperfanSweep({
    superfanName: row.name,
    repoFullName: row.repoFullName,
    watchedPaths: safeJsonParse<string[]>(row.watchedPathsJson, []),
    mirroredDocs: docsRows.map((d) => ({
      id: d.id,
      repoFullName: d.repoFullName,
      filePath: d.filePath,
      title: d.title,
      docKind: d.docKind === 'overview' ? 'overview' : 'markdown',
      sha: d.sha,
      rawMarkdown: d.rawMarkdown,
      lastSyncedAt: d.lastSyncedAt.toISOString(),
    })),
    triageItems: trackedRows.map((t) => ({
      id: t.id,
      repoFullName: t.repoFullName,
      kind: t.kind === 'issue' ? 'issue' : 'pull_request',
      number: t.number,
      title: t.title,
      author: t.author,
      state: t.state,
      bodyMarkdown: t.bodyMarkdown,
      diffText: t.diffText,
      labels: safeJsonParse<string[]>(t.labelsJson, []),
      checksStatus: t.checksStatus,
      reviewState: t.reviewState,
      updatedAt: t.updatedAt.toISOString(),
    })),
    workflowSignals: catalogueRows.map((wf) => ({
      repoFullName: wf.repoFullName,
      workflowName: wf.workflowName,
      workflowPath: wf.workflowPath,
      hasUntrustedPrTrigger: wf.hasUntrustedPrTrigger,
      runnerLabels: safeJsonParse<string[]>(wf.runnerLabelsJson, []),
      latestConclusion: latestConclusionByWorkflow.get(wf.workflowPath) ?? null,
    })),
  });

  const updated = await prisma.gitHubSuperfanProfile.update({
    where: { id: row.id },
    data: {
      lastSweepAt: new Date(),
      lastHealthStatus: verdict.healthStatus,
      lastSweepSummary: verdict.summaryLine,
      lastFindingsJson: JSON.stringify(verdict.findings),
      sweepCount: { increment: 1 },
    },
  });

  let escalatedThreadId: string | null = null;
  if (input.escalateCriticalToBoard && verdict.healthStatus === 'critical') {
    const channel =
      (await prisma.agentChannel.findUnique({ where: { slug: row.escalateToChannelSlug } })) ||
      (await prisma.agentChannel.findFirst());
    if (channel) {
      const alertTitle = `[Superfan Alert] ${row.repoFullName}: ${verdict.criticalPendingCount} critical surface item(s) require review`;
      const existingOpen = await prisma.agentThread.findFirst({
        where: {
          channelId: channel.id,
          title: alertTitle,
          status: { in: ['open', 'claimed', 'blocked'] },
        },
      });
      if (existingOpen) {
        escalatedThreadId = existingOpen.id;
      } else {
        const createdThread = await prisma.agentThread.create({
          data: {
            channelId: channel.id,
            title: alertTitle,
            kind: 'issue',
            priority: 'high',
            status: 'open',
            fromAgent: row.slug,
            toAgent: 'human-lead',
            awaitingActor: 'human-lead',
            summary: verdict.summaryLine.slice(0, 290),
            tagsJson: JSON.stringify(['superfan', row.repoFullName]),
          },
        });
        escalatedThreadId = createdThread.id;
      }
    }
  }

  return {
    ok: true,
    statusCode: 200,
    superfan: mapSuperfanRow(updated),
    verdict,
    escalatedThreadId,
  };
}

export async function sweepAllRepoSuperfans(
  prisma: PrismaClient
): Promise<{
  sweptCount: number;
  superfans: GitHubSuperfanProfileDto[];
}> {
  const rows = await prisma.gitHubSuperfanProfile.findMany({
    where: { enabled: true },
    orderBy: [{ createdAt: 'asc' }],
  });
  for (const r of rows) {
    await runSingleSuperfanSweep(prisma, { superfanIdOrSlug: r.id });
  }
  const refreshed = await prisma.gitHubSuperfanProfile.findMany({
    orderBy: [{ createdAt: 'asc' }],
  });
  return {
    sweptCount: rows.length,
    superfans: refreshed.map(mapSuperfanRow),
  };
}
