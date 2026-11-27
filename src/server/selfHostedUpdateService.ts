import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import type { PrismaClient } from '@prisma/client';
import {
  compareReleaseVersions,
  CURRENT_FOLIO_VERSION,
  isAllowedReleaseArchivePath,
  LAUNCH_LICENSE_EDITIONS,
  type LaunchLicenseEditionId,
} from '../lib/selfHostedReleaseEngine';
import {
  issueSovereignLicenseKey,
  verifySovereignLicenseKey,
} from './saasPlatformService';
import { decryptSecretValue, upsertWorkspaceSecret } from './secretsVault';

const LICENSE_SECRET_NAME = 'FOLIO_SOVEREIGN_LICENSE_KEY';
const ROOT_FILES_TO_PACK = [
  'bun.lock',
  'firebase-applet-config.json',
  'index.html',
  'metadata.json',
  'package.json',
  'prisma/schema.prisma',
  'server.ts',
  'tsconfig.json',
  'vite.config.ts',
];

export interface ReleaseManifestDto {
  version: string;
  publishedAt: string;
  releaseNotes: string;
  sha256: string;
  byteLength: number;
  channel: 'github_private_broker' | 'local_bundle';
  downloadRequiresLicense: boolean;
}

export interface StagedUpdateRecord {
  targetVersion: string;
  bundleSha256: string;
  fileCount: number;
  backupPath: string | null;
  stagedDir: string;
  stagedAt: string;
  sourceLabel: 'online_auto' | 'manual_upload';
}

export interface SystemUpdateStatusDto {
  installedVersion: string;
  publicDemoMode: boolean;
  updateFeedConfigured: boolean;
  updateFeedUrl: string;
  connectivity: 'online' | 'offline' | 'unconfigured';
  latestVersion: string | null;
  updateAvailable: boolean;
  releaseNotes: string | null;
  latestSha256: string | null;
  licensed: boolean;
  licensePreview: string | null;
  stagedUpdate: StagedUpdateRecord | null;
  envReadiness: {
    geminiConfigured: boolean;
    emailConfigured: boolean;
    stripeConfigured: boolean;
    githubBrokerConfigured: boolean;
  };
}

let cachedLocalBundle: {
  builtAtMs: number;
  version: string;
  sha256: string;
  buffer: Buffer;
} | null = null;

let cachedGithubRelease: {
  fetchedAtMs: number;
  version: string;
  publishedAt: string;
  notes: string;
  tarballUrl: string | null;
} | null = null;

export function getInstalledFolioVersion(): string {
  const fromEnv = (process.env.FOLIO_APP_VERSION || '').trim();
  return fromEnv || CURRENT_FOLIO_VERSION;
}

export function isPublicDemoModeEnabled(): boolean {
  return (process.env.PUBLIC_DEMO_MODE || '').trim().toLowerCase() === 'true';
}

function getWritableDataRoot(): string {
  try {
    if (fs.existsSync('/data')) {
      fs.accessSync('/data', fs.constants.W_OK);
      return '/data';
    }
  } catch {
    // Fall back below
  }
  const localDir = path.resolve(process.cwd(), 'prisma', '.folio-runtime');
  try {
    fs.mkdirSync(localDir, { recursive: true });
    return localDir;
  } catch {
    const tmpFallback = path.join(os.tmpdir(), 'folio-runtime');
    fs.mkdirSync(tmpFallback, { recursive: true });
    return tmpFallback;
  }
}

function resolveCurrentSqliteFilePath(): string | null {
  const dbUrl = (process.env.DATABASE_URL || 'file:./folio.db').trim();
  if (!dbUrl.startsWith('file:')) return null;
  const rawRel = dbUrl.slice('file:'.length);
  const candidates = [
    path.resolve(process.cwd(), 'prisma', rawRel),
    path.resolve(process.cwd(), rawRel),
  ];
  for (const c of candidates) {
    if (fs.existsSync(c)) return c;
  }
  return null;
}

// ============================================================================
// 1. Pure Node POSIX USTAR .tar.gz Builder & Safe Extractor
// ============================================================================

function writeOctalField(buf: Buffer, value: number, offset: number, length: number): void {
  const oct = Math.max(0, Math.floor(value)).toString(8).padStart(length - 1, '0');
  buf.write(oct.slice(0, length - 1), offset, length - 1, 'ascii');
  buf[offset + length - 1] = 0;
}

function createUstarHeader(posixRelPath: string, byteSize: number, mtimeSec: number): Buffer {
  const header = Buffer.alloc(512, 0);
  let namePart = posixRelPath;
  let prefixPart = '';

  if (Buffer.byteLength(posixRelPath, 'utf8') > 100) {
    const slashIdx = posixRelPath.lastIndexOf('/', 154);
    if (slashIdx <= 0) {
      throw new Error(`Archive path exceeds ustar name limit: ${posixRelPath}`);
    }
    prefixPart = posixRelPath.slice(0, slashIdx);
    namePart = posixRelPath.slice(slashIdx + 1);
  }

  header.write(namePart.slice(0, 100), 0, 100, 'utf8');
  writeOctalField(header, 0o644, 100, 8);
  writeOctalField(header, 1000, 108, 8);
  writeOctalField(header, 1000, 116, 8);
  writeOctalField(header, byteSize, 124, 12);
  writeOctalField(header, mtimeSec, 136, 12);

  // Fill checksum field with spaces prior to summing
  header.fill(0x20, 148, 156);
  header[156] = 0x30; // '0' regular file
  header.write('ustar\0', 257, 6, 'ascii');
  header.write('00', 263, 2, 'ascii');
  if (prefixPart) {
    header.write(prefixPart.slice(0, 155), 345, 155, 'utf8');
  }

  let sum = 0;
  for (let i = 0; i < 512; i += 1) {
    sum += header[i];
  }
  const chkOct = sum.toString(8).padStart(6, '0');
  header.write(chkOct, 148, 6, 'ascii');
  header[154] = 0;
  header[155] = 0x20;
  return header;
}

function walkAllowlistedFiles(rootDir: string, subDir: string, out: string[]): void {
  const absDir = path.join(rootDir, subDir);
  if (!fs.existsSync(absDir)) return;
  const entries = fs.readdirSync(absDir, { withFileTypes: true }).sort((a, b) =>
    a.name.localeCompare(b.name)
  );
  for (const entry of entries) {
    if (entry.name.startsWith('.') || entry.name === 'node_modules') continue;
    const rel = `${subDir}/${entry.name}`;
    if (rel === 'public/assets/aistudio') continue;
    if (entry.isDirectory()) {
      walkAllowlistedFiles(rootDir, rel, out);
    } else if (entry.isFile() && isAllowedReleaseArchivePath(rel)) {
      out.push(rel);
    }
  }
}

export function buildCleanApplicationReleaseTarGz(versionOverride?: string): {
  version: string;
  sha256: string;
  buffer: Buffer;
} {
  const version = versionOverride || getInstalledFolioVersion();
  const nowMs = Date.now();
  if (
    cachedLocalBundle &&
    cachedLocalBundle.version === version &&
    nowMs - cachedLocalBundle.builtAtMs < 60_000
  ) {
    return {
      version: cachedLocalBundle.version,
      sha256: cachedLocalBundle.sha256,
      buffer: cachedLocalBundle.buffer,
    };
  }

  const rootDir = process.cwd();
  const filesToInclude: string[] = [];
  for (const rf of ROOT_FILES_TO_PACK) {
    if (fs.existsSync(path.join(rootDir, rf)) && isAllowedReleaseArchivePath(rf)) {
      filesToInclude.push(rf);
    }
  }
  walkAllowlistedFiles(rootDir, 'src', filesToInclude);
  walkAllowlistedFiles(rootDir, 'public', filesToInclude);
  filesToInclude.sort();

  const chunks: Buffer[] = [];
  const fixedMtime = Math.floor(nowMs / 1000);

  const manifestPayload = Buffer.from(
    JSON.stringify(
      {
        version,
        builtAt: new Date(nowMs).toISOString(),
        fileCount: filesToInclude.length,
      },
      null,
      2
    ),
    'utf8'
  );
  chunks.push(createUstarHeader('release-manifest.json', manifestPayload.length, fixedMtime));
  chunks.push(manifestPayload);
  const manifestRem = manifestPayload.length % 512;
  if (manifestRem !== 0) {
    chunks.push(Buffer.alloc(512 - manifestRem, 0));
  }

  for (const relPath of filesToInclude) {
    const data = fs.readFileSync(path.join(rootDir, relPath));
    chunks.push(createUstarHeader(relPath, data.length, fixedMtime));
    chunks.push(data);
    const rem = data.length % 512;
    if (rem !== 0) {
      chunks.push(Buffer.alloc(512 - rem, 0));
    }
  }

  // End-of-archive marker (two 512-byte zero blocks)
  chunks.push(Buffer.alloc(1024, 0));
  const tarBuf = Buffer.concat(chunks);
  const gzBuf = zlib.gzipSync(tarBuf, { level: 6 });
  const sha256 = crypto.createHash('sha256').update(gzBuf).digest('hex');

  cachedLocalBundle = {
    builtAtMs: nowMs,
    version,
    sha256,
    buffer: gzBuf,
  };

  return { version, sha256, buffer: gzBuf };
}

function readNullTerminatedString(buf: Buffer, start: number, len: number): string {
  const slice = buf.subarray(start, start + len);
  const zeroIdx = slice.indexOf(0);
  const effective = zeroIdx >= 0 ? slice.subarray(0, zeroIdx) : slice;
  return effective.toString('utf8').trim();
}

export function parseAndValidateReleaseTarGz(rawGzipped: Buffer): {
  manifestVersion: string | null;
  entries: Array<{ path: string; content: Buffer }>;
} {
  if (!rawGzipped || rawGzipped.length < 32) {
    throw new Error('Update archive is empty or truncated.');
  }

  let tarBuf: Buffer;
  try {
    tarBuf = zlib.gunzipSync(rawGzipped, { maxOutputLength: 90 * 1024 * 1024 });
  } catch {
    throw new Error('Update archive is not a valid .tar.gz file.');
  }

  const entries: Array<{ path: string; content: Buffer }> = [];
  let manifestVersion: string | null = null;
  let offset = 0;
  let sawTopLevelRootPrefix: string | null = null;

  // Support GitHub release tarballs that wrap files inside a single top-level `<owner>-<repo>-<sha>/` folder
  const rawHeaders: Array<{ rawName: string; typeFlag: number; content: Buffer }> = [];

  while (offset + 512 <= tarBuf.length) {
    const header = tarBuf.subarray(offset, offset + 512);
    offset += 512;

    let allZero = true;
    for (let i = 0; i < 512; i += 1) {
      if (header[i] !== 0) {
        allZero = false;
        break;
      }
    }
    if (allZero) break;

    const name = readNullTerminatedString(header, 0, 100);
    const prefix = readNullTerminatedString(header, 345, 155);
    const sizeOctal = readNullTerminatedString(header, 124, 12);
    const size = Number.parseInt(sizeOctal || '0', 8);
    if (!Number.isFinite(size) || size < 0 || offset + size > tarBuf.length) {
      throw new Error('Malformed tar entry size in update bundle.');
    }

    const typeFlag = header[156];
    const fileData = Buffer.from(tarBuf.subarray(offset, offset + size));
    offset += Math.ceil(size / 512) * 512;

    // Ignore PAX extended headers ('x', 'g') and pure directory entries ('5')
    if (typeFlag === 0x78 || typeFlag === 0x67 || typeFlag === 0x35) {
      continue;
    }
    // Reject symlinks, hardlinks, FIFOs, block/char devices
    if (typeFlag !== 0 && typeFlag !== 0x30) {
      throw new Error('Update archive contains disallowed symlink or special file entry.');
    }

    const combined = prefix ? `${prefix}/${name}` : name;
    rawHeaders.push({ rawName: combined, typeFlag, content: fileData });
  }

  if (rawHeaders.length === 0) {
    throw new Error('Update archive contained zero application files.');
  }

  // Check if all entries share a single GitHub tarball root folder (e.g. `KennyG1990-Folio_Workspace-a1b2c3d/`)
  const firstSegs = new Set(
    rawHeaders
      .map((h) => h.rawName.replace(/^\.\//, '').split('/')[0] ?? '')
      .filter(Boolean)
  );
  if (
    firstSegs.size === 1 &&
    !isAllowedReleaseArchivePath(rawHeaders[0]?.rawName ?? '')
  ) {
    const candidateRoot = Array.from(firstSegs)[0];
    if (candidateRoot && !candidateRoot.startsWith('.')) {
      sawTopLevelRootPrefix = `${candidateRoot}/`;
    }
  }

  for (const item of rawHeaders) {
    let normalized = item.rawName.replace(/^\.\//, '');
    if (sawTopLevelRootPrefix && normalized.startsWith(sawTopLevelRootPrefix)) {
      normalized = normalized.slice(sawTopLevelRootPrefix.length);
    }

    // When pulling from a GitHub repo archive that also has a `deploy/` or `.env.example`, ignore non-app files ONLY if GitHub-wrapped,
    // EXCEPT always hard-reject path traversal (`..`), absolute paths, `.env`, or `.db` files!
    if (
      normalized.includes('..') ||
      normalized.startsWith('/') ||
      normalized.includes('\\') ||
      normalized === '.env' ||
      normalized.endsWith('/.env') ||
      normalized.toLowerCase().endsWith('.db')
    ) {
      throw new Error(`Security policy rejected unsafe path in update archive: ${normalized}`);
    }

    if (!isAllowedReleaseArchivePath(normalized)) {
      if (sawTopLevelRootPrefix) {
        // Safely skip non-runtime repo docs (e.g. README.md) from GitHub source tarballs
        continue;
      }
      throw new Error(`Security policy rejected disallowed update archive path: ${normalized}`);
    }

    if (normalized === 'release-manifest.json') {
      try {
        const parsed = JSON.parse(item.content.toString('utf8')) as { version?: string };
        if (typeof parsed.version === 'string' && parsed.version.trim()) {
          manifestVersion = parsed.version.trim();
        }
      } catch {
        // Ignore malformed optional manifest
      }
    } else if (normalized === 'package.json' && !manifestVersion) {
      try {
        const pkg = JSON.parse(item.content.toString('utf8')) as { version?: string };
        if (typeof pkg.version === 'string' && pkg.version.trim() && pkg.version !== '0.0.0') {
          manifestVersion = pkg.version.trim();
        }
      } catch {
        // Ignore
      }
    }

    entries.push({ path: normalized, content: item.content });
  }

  const entrySet = new Set(entries.map((e) => e.path));
  if (!entrySet.has('server.ts') || !entrySet.has('package.json')) {
    throw new Error('Update archive is missing required Folio core files (server.ts, package.json).');
  }

  return { manifestVersion, entries };
}

// ============================================================================
// 2. License Storage & Publisher Broker (Private GitHub Proxy -> Signed Feed)
// ============================================================================

export async function getStoredInstanceLicenseKey(prisma: PrismaClient): Promise<string | null> {
  const fromEnv = (process.env.FOLIO_LICENSE_KEY || '').trim();
  if (fromEnv && verifySovereignLicenseKey(fromEnv).ok) {
    return fromEnv;
  }
  try {
    const row = await prisma.workspaceSecret.findUnique({
      where: {
        scope_scopeId_name: {
          scope: 'workspace',
          scopeId: 'default',
          name: LICENSE_SECRET_NAME,
        },
      },
    });
    if (!row) return null;
    const decrypted = decryptSecretValue({
      encryptedValue: row.encryptedValue,
      iv: row.iv,
      authTag: row.authTag,
    });
    if (decrypted && verifySovereignLicenseKey(decrypted).ok) {
      return decrypted;
    }
  } catch {
    // Ignore DB errors
  }
  return null;
}

export async function saveInstanceLicenseKey(
  prisma: PrismaClient,
  rawKey: string
): Promise<{ ok: true; preview: string } | { ok: false; error: string }> {
  const verified = verifySovereignLicenseKey(rawKey);
  if (!verified.ok) {
    return { ok: false, error: verified.error };
  }

  await upsertWorkspaceSecret(prisma, {
    scope: 'workspace',
    scopeId: 'default',
    name: LICENSE_SECRET_NAME,
    value: rawKey.trim(),
    description: 'Self-hosted perpetual Folio license key for automatic updates',
  });

  await prisma.saasWorkspace
    .updateMany({
      where: { id: 'default' },
      data: {
        planTier: 'sovereign_self_hosted',
        billingInterval: 'lifetime',
        seatLimit: 25,
        aiMonthlyQuota: 999999,
        licenseKeyPreview: verified.preview,
      },
    })
    .catch(() => {});

  return { ok: true, preview: verified.preview };
}

async function fetchPrivateGithubReleaseServerSide(): Promise<{
  version: string;
  publishedAt: string;
  notes: string;
  tarballUrl: string | null;
} | null> {
  const token = (process.env.GITHUB_RELEASE_TOKEN || '').trim();
  const repo = (process.env.GITHUB_UPDATE_REPO || '').trim();
  if (!token || !repo || !/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(repo)) {
    return null;
  }

  const now = Date.now();
  if (cachedGithubRelease && now - cachedGithubRelease.fetchedAtMs < 60_000) {
    return cachedGithubRelease;
  }

  try {
    const resp = await fetch(`https://api.github.com/repos/${repo}/releases/latest`, {
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: 'application/vnd.github+json',
        'User-Agent': 'Folio-Update-Broker/1.0',
      },
      signal: AbortSignal.timeout(6000),
    });
    if (!resp.ok) return null;
    const data = (await resp.json()) as {
      tag_name?: string;
      published_at?: string;
      body?: string;
      tarball_url?: string;
    };
    const version = (data.tag_name || '').trim().replace(/^v/i, '');
    if (!version) return null;

    cachedGithubRelease = {
      fetchedAtMs: now,
      version,
      publishedAt: data.published_at || new Date().toISOString(),
      notes: (data.body || 'Latest verified Folio release from private GitHub repository.').slice(0, 1200),
      tarballUrl: data.tarball_url || null,
    };
    return cachedGithubRelease;
  } catch {
    return null;
  }
}

export async function getBrokerLatestReleaseManifest(): Promise<ReleaseManifestDto> {
  const gh = await fetchPrivateGithubReleaseServerSide();
  const local = buildCleanApplicationReleaseTarGz(gh?.version);

  return {
    version: gh?.version || local.version,
    publishedAt: gh?.publishedAt || new Date().toISOString(),
    releaseNotes:
      gh?.notes ||
      `Folio v${local.version} — Encrypted daily workspace, client portals, and 1-click self-hosted updater.`,
    sha256: local.sha256,
    byteLength: local.buffer.length,
    channel: gh ? 'github_private_broker' : 'local_bundle',
    downloadRequiresLicense: true,
  };
}

export async function buildBrokerLicensedReleaseArchive(rawLicenseKey: string): Promise<
  | { ok: true; version: string; sha256: string; buffer: Buffer }
  | { ok: false; status: number; error: string }
> {
  const check = verifySovereignLicenseKey(rawLicenseKey || '');
  if (!check.ok) {
    return {
      ok: false,
      status: 403,
      error: 'A valid FOLIO-SOV perpetual license key is required to download automatic updates.',
    };
  }

  const gh = await fetchPrivateGithubReleaseServerSide();
  const token = (process.env.GITHUB_RELEASE_TOKEN || '').trim();
  if (gh?.tarballUrl && token) {
    try {
      const resp = await fetch(gh.tarballUrl, {
        headers: {
          Authorization: `Bearer ${token}`,
          Accept: 'application/vnd.github+json',
          'User-Agent': 'Folio-Update-Broker/1.0',
        },
        signal: AbortSignal.timeout(15_000),
      });
      if (resp.ok) {
        const arr = await resp.arrayBuffer();
        const rawBuf = Buffer.from(arr);
        const sha256 = crypto.createHash('sha256').update(rawBuf).digest('hex');
        return { ok: true, version: gh.version, sha256, buffer: rawBuf };
      }
    } catch {
      // Fall back to clean local bundle below
    }
  }

  const local = buildCleanApplicationReleaseTarGz(gh?.version);
  return { ok: true, version: local.version, sha256: local.sha256, buffer: local.buffer };
}

// ============================================================================
// 3. Client / Endpoint Update Checker, Backup & Stager (Online + Offline)
// ============================================================================

function readStagedUpdateRecord(): StagedUpdateRecord | null {
  try {
    const markerPath = path.join(getWritableDataRoot(), 'staged-updates', 'ready-to-apply.json');
    if (!fs.existsSync(markerPath)) return null;
    return JSON.parse(fs.readFileSync(markerPath, 'utf8')) as StagedUpdateRecord;
  } catch {
    return null;
  }
}

export async function getSystemUpdateStatus(
  prisma: PrismaClient,
  forceUpstreamCheck = false
): Promise<SystemUpdateStatusDto> {
  const installedVersion = getInstalledFolioVersion();
  const feedUrl = (process.env.FOLIO_UPDATE_FEED_URL || '').trim().replace(/\/+$/, '');
  const savedKey = await getStoredInstanceLicenseKey(prisma);
  const verifiedKey = savedKey ? verifySovereignLicenseKey(savedKey) : null;
  const stagedUpdate = readStagedUpdateRecord();

  let connectivity: 'online' | 'offline' | 'unconfigured' = feedUrl ? 'online' : 'unconfigured';
  let latestVersion: string | null = null;
  let releaseNotes: string | null = null;
  let latestSha256: string | null = null;
  let updateAvailable = false;

  if (feedUrl && (forceUpstreamCheck || true)) {
    try {
      const resp = await fetch(`${feedUrl}/api/releases/latest`, {
        headers: { Accept: 'application/json' },
        signal: AbortSignal.timeout(4500),
      });
      if (resp.ok) {
        const manifest = (await resp.json()) as Partial<ReleaseManifestDto>;
        if (typeof manifest.version === 'string' && manifest.version.trim()) {
          latestVersion = manifest.version.trim();
          releaseNotes = manifest.releaseNotes ?? null;
          latestSha256 = manifest.sha256 ?? null;
          updateAvailable = compareReleaseVersions(installedVersion, latestVersion) === 1;
          connectivity = 'online';
        }
      } else {
        connectivity = 'offline';
      }
    } catch {
      connectivity = 'offline';
    }
  }

  return {
    installedVersion,
    publicDemoMode: isPublicDemoModeEnabled(),
    updateFeedConfigured: Boolean(feedUrl),
    updateFeedUrl: feedUrl,
    connectivity,
    latestVersion,
    updateAvailable,
    releaseNotes,
    latestSha256,
    licensed: Boolean(verifiedKey?.ok),
    licensePreview: verifiedKey && verifiedKey.ok ? verifiedKey.preview : null,
    stagedUpdate,
    envReadiness: {
      geminiConfigured: Boolean((process.env.GEMINI_API_KEY || '').trim()),
      emailConfigured: Boolean((process.env.RESEND_API_KEY || '').trim()),
      stripeConfigured: Boolean((process.env.STRIPE_SECRET_KEY || '').trim()),
      githubBrokerConfigured: Boolean(
        (process.env.GITHUB_RELEASE_TOKEN || '').trim() &&
          (process.env.GITHUB_UPDATE_REPO || '').trim()
      ),
    },
  };
}

export function stageVerifiedReleaseBundleToDisk(params: {
  rawGzipped: Buffer;
  sourceLabel: 'online_auto' | 'manual_upload';
  expectedSha256?: string | null;
  versionHint?: string | null;
}): StagedUpdateRecord {
  const actualSha256 = crypto.createHash('sha256').update(params.rawGzipped).digest('hex');
  if (
    params.expectedSha256 &&
    params.expectedSha256.trim() &&
    params.expectedSha256.trim().toLowerCase() !== actualSha256
  ) {
    throw new Error(
      `SHA-256 checksum mismatch: expected ${params.expectedSha256.slice(0, 12)}…, got ${actualSha256.slice(0, 12)}….`
    );
  }

  const parsed = parseAndValidateReleaseTarGz(params.rawGzipped);
  const targetVersion =
    (params.versionHint || parsed.manifestVersion || getInstalledFolioVersion())
      .replace(/[^a-zA-Z0-9._-]/g, '')
      .slice(0, 40) || 'staged';

  const dataRoot = getWritableDataRoot();

  // 1. Automatic pre-update SQLite backup
  let backupPath: string | null = null;
  const liveDbPath = resolveCurrentSqliteFilePath();
  if (liveDbPath && fs.existsSync(liveDbPath)) {
    const backupDir = path.join(dataRoot, 'backups');
    fs.mkdirSync(backupDir, { recursive: true });
    backupPath = path.join(backupDir, `pre-update-${targetVersion}-${Date.now()}.db`);
    fs.copyFileSync(liveDbPath, backupPath);
  }

  // 2. Write verified entries into isolated stage folder
  const stageBase = path.join(dataRoot, 'staged-updates');
  const versionDir = path.join(stageBase, targetVersion);
  fs.rmSync(versionDir, { recursive: true, force: true });
  fs.mkdirSync(versionDir, { recursive: true });

  for (const entry of parsed.entries) {
    const dest = path.resolve(versionDir, entry.path);
    if (!dest.startsWith(path.resolve(versionDir) + path.sep)) {
      throw new Error(`Blocked stage path escape: ${entry.path}`);
    }
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.writeFileSync(dest, entry.content, { mode: 0o644 });
  }

  const record: StagedUpdateRecord = {
    targetVersion,
    bundleSha256: actualSha256,
    fileCount: parsed.entries.length,
    backupPath,
    stagedDir: versionDir,
    stagedAt: new Date().toISOString(),
    sourceLabel: params.sourceLabel,
  };

  fs.writeFileSync(path.join(stageBase, 'ready-to-apply.json'), JSON.stringify(record, null, 2), {
    mode: 0o600,
  });

  return record;
}

export async function applyOnlineUpdateFromFeed(
  prisma: PrismaClient
): Promise<{ ok: true; record: StagedUpdateRecord } | { ok: false; status: number; error: string }> {
  const feedUrl = (process.env.FOLIO_UPDATE_FEED_URL || '').trim().replace(/\/+$/, '');
  if (!feedUrl) {
    return {
      ok: false,
      status: 400,
      error:
        'FOLIO_UPDATE_FEED_URL is not configured. Upload a downloaded .tar.gz release bundle manually instead.',
    };
  }

  const licenseKey = await getStoredInstanceLicenseKey(prisma);
  if (!licenseKey) {
    return {
      ok: false,
      status: 403,
      error: 'Activate your FOLIO-SOV perpetual license key first to pull automatic online updates.',
    };
  }

  try {
    const manifestResp = await fetch(`${feedUrl}/api/releases/latest`, {
      headers: { Accept: 'application/json' },
      signal: AbortSignal.timeout(6000),
    });
    if (!manifestResp.ok) {
      return {
        ok: false,
        status: 502,
        error: 'Could not reach the Folio update server. You can apply a .tar.gz update manually.',
      };
    }
    const manifest = (await manifestResp.json()) as Partial<ReleaseManifestDto>;

    const dlResp = await fetch(`${feedUrl}/api/releases/download`, {
      headers: { 'x-folio-license': licenseKey },
      signal: AbortSignal.timeout(20_000),
    });
    if (!dlResp.ok) {
      const errJson = (await dlResp.json().catch(() => ({}))) as { error?: string };
      return {
        ok: false,
        status: dlResp.status,
        error: errJson.error || 'Update download rejected by broker.',
      };
    }

    const buf = Buffer.from(await dlResp.arrayBuffer());
    const expectedSha = dlResp.headers.get('x-folio-sha256') || manifest.sha256 || null;
    const record = stageVerifiedReleaseBundleToDisk({
      rawGzipped: buf,
      sourceLabel: 'online_auto',
      expectedSha256: expectedSha,
      versionHint: manifest.version ?? null,
    });

    return { ok: true, record };
  } catch (err) {
    return {
      ok: false,
      status: 500,
      error: err instanceof Error ? err.message : 'Failed to download and verify update.',
    };
  }
}

// ============================================================================
// 4. Direct Storefront Launch-Promo Checkout & Instant License Fulfillment
// ============================================================================

export async function createPublicLaunchLicenseCheckout(params: {
  editionId: LaunchLicenseEditionId;
  buyerEmail: string;
  originUrl: string;
  isStrictLocalhost: boolean;
}): Promise<
  | {
      ok: true;
      mode: 'stripe_redirect';
      checkoutUrl: string;
      sessionId: string;
    }
  | {
      ok: true;
      mode: 'local_eval_issued';
      licenseKey: string;
      editionName: string;
      priceUsd: number;
    }
  | { ok: false; status: number; error: string }
> {
  const edition = LAUNCH_LICENSE_EDITIONS[params.editionId];
  if (!edition) {
    return { ok: false, status: 400, error: 'Invalid launch edition selected.' };
  }
  const email = params.buyerEmail.trim().toLowerCase();
  if (!email || !email.includes('@')) {
    return { ok: false, status: 400, error: 'Enter a valid email address to receive your license key.' };
  }

  const stripeSecret = (process.env.STRIPE_SECRET_KEY || '').trim();
  if (stripeSecret) {
    const form = new URLSearchParams();
    form.set('mode', 'payment');
    form.set('customer_email', email);
    form.set(
      'success_url',
      `${params.originUrl}/?purchased=1&edition=${encodeURIComponent(params.editionId)}&session_id={CHECKOUT_SESSION_ID}`
    );
    form.set('cancel_url', `${params.originUrl}/#pricing`);
    form.set('line_items[0][quantity]', '1');
    form.set('line_items[0][price_data][currency]', 'usd');
    form.set('line_items[0][price_data][unit_amount]', String(edition.launchPriceUsd * 100));
    form.set('line_items[0][price_data][product_data][name]', `Folio — ${edition.name} (Perpetual License)`);
    form.set('metadata[editionId]', params.editionId);
    form.set('metadata[buyerEmail]', email);

    const resp = await fetch('https://api.stripe.com/v1/checkout/sessions', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${stripeSecret}`,
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: form.toString(),
    });
    const data = (await resp.json().catch(() => ({}))) as {
      id?: string;
      url?: string;
      error?: { message?: string };
    };
    if (!resp.ok || !data.url || !data.id) {
      return {
        ok: false,
        status: 502,
        error: data.error?.message || 'Could not start Stripe Checkout session.',
      };
    }
    return {
      ok: true,
      mode: 'stripe_redirect',
      checkoutUrl: data.url,
      sessionId: data.id,
    };
  }

  // Strictly in non-production / local preview when STRIPE_SECRET_KEY is not yet configured:
  // let the founder test the full post-purchase license & download flow end-to-end!
  if (process.env.NODE_ENV !== 'production' || params.isStrictLocalhost) {
    const licenseKey = issueSovereignLicenseKey(params.editionId, email);
    return {
      ok: true,
      mode: 'local_eval_issued',
      licenseKey,
      editionName: edition.name,
      priceUsd: edition.launchPriceUsd,
    };
  }

  return {
    ok: false,
    status: 503,
    error: 'Online card checkout is being finalized. Set STRIPE_SECRET_KEY on the server to accept live payments.',
  };
}

export async function verifyStripeSessionAndIssueLicense(sessionId: string): Promise<
  | { ok: true; licenseKey: string; buyerEmail: string; editionId: string }
  | { ok: false; status: number; error: string }
> {
  const stripeSecret = (process.env.STRIPE_SECRET_KEY || '').trim();
  if (!stripeSecret) {
    return { ok: false, status: 400, error: 'STRIPE_SECRET_KEY is not configured.' };
  }
  const cleanId = sessionId.trim();
  if (!cleanId.startsWith('cs_')) {
    return { ok: false, status: 400, error: 'Invalid checkout session identifier.' };
  }

  const resp = await fetch(
    `https://api.stripe.com/v1/checkout/sessions/${encodeURIComponent(cleanId)}`,
    {
      headers: { Authorization: `Bearer ${stripeSecret}` },
    }
  );
  const data = (await resp.json().catch(() => ({}))) as {
    payment_status?: string;
    customer_email?: string;
    customer_details?: { email?: string };
    metadata?: { editionId?: string; buyerEmail?: string };
  };
  if (!resp.ok || data.payment_status !== 'paid') {
    return { ok: false, status: 402, error: 'Payment has not completed yet.' };
  }

  const buyerEmail =
    data.customer_details?.email || data.customer_email || data.metadata?.buyerEmail || 'owner@folio.local';
  const editionId = data.metadata?.editionId || 'pro_studio_launch';
  const licenseKey = issueSovereignLicenseKey(editionId, buyerEmail);

  return { ok: true, licenseKey, buyerEmail, editionId };
}
