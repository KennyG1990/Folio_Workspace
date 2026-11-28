import dns from 'node:dns/promises';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import type { PrismaClient } from '@prisma/client';
import { isSafeAiEndpointUrl } from './aiRouter';
import {
  extractReadableMarkdownFromHtml,
  type ExtractedWebArticle,
} from '../lib/todayAndLinearEngine';

export interface SqliteMaintenanceState {
  dbPath: string;
  dbBytes: number;
  walBytes: number;
  integrityOk: boolean;
  lastCheckpointAt: string | null;
  lastBackupAt: string | null;
  latestBackupFile: string | null;
  rollingBackupCount: number;
}

let lastCheckpointIso: string | null = null;
let lastBackupIso: string | null = null;
let latestBackupName: string | null = null;
let maintenanceInFlight = false;

function resolveActiveSqliteFilePath(): string {
  const rawUrl = process.env.DATABASE_URL || 'file:./folio.db';
  const stripped = rawUrl.replace(/^file:/i, '').split('?')[0] || './folio.db';
  const prismaDir = path.resolve(process.cwd(), 'prisma');
  if (path.isAbsolute(stripped)) {
    return stripped;
  }
  const candidateInPrisma = path.resolve(prismaDir, stripped);
  if (fs.existsSync(candidateInPrisma)) {
    return candidateInPrisma;
  }
  return path.resolve(process.cwd(), stripped);
}

function getBackupsDirectory(): string {
  return path.resolve(process.cwd(), 'prisma', 'backups');
}

function pruneOldRollingBackups(backupsDir: string, maxKeep = 3): string[] {
  if (!fs.existsSync(backupsDir)) return [];
  const entries = fs
    .readdirSync(backupsDir)
    .filter((f) => /^folio-rolling-[0-9]{8}-[0-9]{2}\.db$/.test(f))
    .map((name) => {
      const full = path.resolve(backupsDir, name);
      const stat = fs.statSync(full);
      return { name, full, mtimeMs: stat.mtimeMs };
    })
    .sort((a, b) => b.mtimeMs - a.mtimeMs);

  for (const stale of entries.slice(maxKeep)) {
    if (stale.full.startsWith(backupsDir + path.sep)) {
      try {
        fs.unlinkSync(stale.full);
      } catch {
        // Ignore transient unlink errors
      }
    }
  }

  return entries.slice(0, maxKeep).map((e) => e.name);
}

export async function ensureSqliteIntegrityOrRecover(
  prisma: PrismaClient
): Promise<{ recovered: boolean; sourceBackup: string | null }> {
  const dbPath = resolveActiveSqliteFilePath();
  const walPath = `${dbPath}-wal`;
  const shmPath = `${dbPath}-shm`;

  const checkHealthy = async (): Promise<boolean> => {
    try {
      const rows = await prisma.$queryRawUnsafe<Array<{ quick_check?: string }>>(
        'PRAGMA quick_check;'
      );
      const val = rows?.[0]?.quick_check ?? '';
      return String(val).toLowerCase() === 'ok';
    } catch {
      return false;
    }
  };

  if (await checkHealthy()) {
    return { recovered: false, sourceBackup: null };
  }

  console.warn('[SQLite Self-Heal] Detected malformed SQLite database on startup; attempting recovery from rolling backups...');
  await prisma.$disconnect().catch(() => {});

  const backupsDir = getBackupsDirectory();
  const quarantineDir = path.resolve(backupsDir, `corrupt-${Date.now()}`);
  fs.mkdirSync(quarantineDir, { recursive: true });

  for (const target of [dbPath, walPath, shmPath]) {
    if (fs.existsSync(target)) {
      const dest = path.resolve(quarantineDir, path.basename(target));
      try {
        fs.renameSync(target, dest);
      } catch {
        try {
          fs.copyFileSync(target, dest);
          fs.unlinkSync(target);
        } catch {
          // Best-effort quarantine
        }
      }
    }
  }

  const candidates = fs.existsSync(backupsDir)
    ? fs
        .readdirSync(backupsDir)
        .filter((f) => /^folio-rolling-[0-9]{8}-[0-9]{2}\.db$/.test(f))
        .sort()
        .reverse()
    : [];

  for (const candidateName of candidates) {
    const candidatePath = path.resolve(backupsDir, candidateName);
    if (!candidatePath.startsWith(backupsDir + path.sep) || !fs.existsSync(candidatePath)) {
      continue;
    }
    try {
      for (const sidecar of [walPath, shmPath]) {
        if (fs.existsSync(sidecar)) fs.unlinkSync(sidecar);
      }
      fs.copyFileSync(candidatePath, dbPath);
      await prisma.$connect();
      if (await checkHealthy()) {
        console.warn(`[SQLite Self-Heal] Successfully restored healthy database from ${candidateName}`);
        return { recovered: true, sourceBackup: candidateName };
      }
      await prisma.$disconnect().catch(() => {});
    } catch {
      await prisma.$disconnect().catch(() => {});
    }
  }

  // Last resort: reconnect so Prisma surfaces the underlying error cleanly if no healthy backup exists
  await prisma.$connect().catch(() => {});
  return { recovered: false, sourceBackup: null };
}

export async function runSqliteMaintenanceAndRollingBackup(
  prisma: PrismaClient,
  options: { forceSnapshot?: boolean } = {}
): Promise<SqliteMaintenanceState> {
  if (maintenanceInFlight) {
    return getSqliteHealthTelemetry(prisma);
  }
  maintenanceInFlight = true;
  try {
    await prisma.$queryRawUnsafe('PRAGMA busy_timeout = 10000;');
    try {
      await prisma.$queryRawUnsafe('PRAGMA wal_checkpoint(TRUNCATE);');
    } catch {
      // No-op when using DELETE journal mode
    }
    await prisma.$queryRawUnsafe('PRAGMA optimize;');
    lastCheckpointIso = new Date().toISOString();

    const backupsDir = getBackupsDirectory();
    fs.mkdirSync(backupsDir, { recursive: true });

    const now = new Date();
    const stamp = `${now.getUTCFullYear()}${String(now.getUTCMonth() + 1).padStart(2, '0')}${String(
      now.getUTCDate()
    ).padStart(2, '0')}-${String(now.getUTCHours()).padStart(2, '0')}`;
    const fileName = `folio-rolling-${stamp}.db`;

    if (/^[a-zA-Z0-9._-]+$/.test(fileName)) {
      const targetPath = path.resolve(backupsDir, fileName);
      if (
        targetPath.startsWith(backupsDir + path.sep) &&
        (options.forceSnapshot || !fs.existsSync(targetPath))
      ) {
        if (fs.existsSync(targetPath)) {
          fs.unlinkSync(targetPath);
        }
        const escapedPath = targetPath.replace(/'/g, "''");
        await prisma.$executeRawUnsafe(`VACUUM INTO '${escapedPath}';`);
        lastBackupIso = now.toISOString();
        latestBackupName = fileName;
      }
    }

    const retained = pruneOldRollingBackups(backupsDir, 3);
    if (!latestBackupName && retained.length > 0) {
      latestBackupName = retained[0];
    }
  } catch (err) {
    console.warn('[SQLite Maintenance Warning]:', err instanceof Error ? err.message : err);
  } finally {
    maintenanceInFlight = false;
  }

  return getSqliteHealthTelemetry(prisma);
}

export async function getSqliteHealthTelemetry(
  prisma: PrismaClient
): Promise<SqliteMaintenanceState> {
  const dbPath = resolveActiveSqliteFilePath();
  const walPath = `${dbPath}-wal`;
  const backupsDir = getBackupsDirectory();

  const dbBytes = fs.existsSync(dbPath) ? fs.statSync(dbPath).size : 0;
  const walBytes = fs.existsSync(walPath) ? fs.statSync(walPath).size : 0;

  let integrityOk = true;
  try {
    const checkRows = await prisma.$queryRawUnsafe<Array<{ quick_check?: string }>>(
      'PRAGMA quick_check;'
    );
    const val = checkRows?.[0]?.quick_check ?? 'ok';
    integrityOk = String(val).toLowerCase() === 'ok';
  } catch {
    integrityOk = false;
  }

  const backups = fs.existsSync(backupsDir)
    ? fs
        .readdirSync(backupsDir)
        .filter((f) => /^folio-rolling-[0-9]{8}-[0-9]{2}\.db$/.test(f))
        .sort()
        .reverse()
    : [];

  return {
    dbPath: path.basename(dbPath),
    dbBytes,
    walBytes,
    integrityOk,
    lastCheckpointAt: lastCheckpointIso,
    lastBackupAt: lastBackupIso,
    latestBackupFile: latestBackupName ?? backups[0] ?? null,
    rollingBackupCount: backups.length,
  };
}

export function isPrivateOrReservedIp(ip: string): boolean {
  const normalized = ip.trim().toLowerCase();
  if (!normalized) return true;

  // Handle IPv4-mapped IPv6 addresses like ::ffff:127.0.0.1
  if (normalized.startsWith('::ffff:')) {
    return isPrivateOrReservedIp(normalized.slice(7));
  }

  const version = net.isIP(normalized);
  if (version === 4) {
    const parts = normalized.split('.').map(Number);
    if (parts.length !== 4 || parts.some((n) => Number.isNaN(n))) return true;
    const [a, b] = parts;
    if (a === 0 || a === 10 || a === 127) return true;
    if (a === 169 && b === 254) return true; // link-local / cloud metadata
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT
    if (a >= 224) return true; // multicast / reserved
    return false;
  }

  if (version === 6) {
    if (normalized === '::' || normalized === '::1') return true;
    if (normalized.startsWith('fc') || normalized.startsWith('fd')) return true; // ULA fc00::/7
    if (
      normalized.startsWith('fe8') ||
      normalized.startsWith('fe9') ||
      normalized.startsWith('fea') ||
      normalized.startsWith('feb')
    ) {
      return true; // link-local fe80::/10
    }
    return false;
  }

  return true;
}

async function assertPublicSafeFetchTarget(rawUrl: string): Promise<URL> {
  if (!isSafeAiEndpointUrl(rawUrl)) {
    throw new Error('URL rejected: only public http/https addresses are allowed.');
  }
  const parsed = new URL(rawUrl);
  if (parsed.username || parsed.password) {
    throw new Error('URL rejected: embedded credentials are not allowed.');
  }

  const host = parsed.hostname;
  if (net.isIP(host)) {
    if (isPrivateOrReservedIp(host)) {
      throw new Error('URL rejected: private, loopback, and metadata IPs are blocked.');
    }
    return parsed;
  }

  const records = await dns.lookup(host, { all: true });
  if (!records || records.length === 0) {
    throw new Error('Could not resolve target hostname.');
  }
  for (const rec of records) {
    if (isPrivateOrReservedIp(rec.address)) {
      throw new Error('URL rejected: hostname resolves to a private or internal address.');
    }
  }
  return parsed;
}

export interface ClippedUrlResult extends ExtractedWebArticle {
  sourceUrl: string;
  clippedAt: string;
}

export async function clipExternalUrlToMarkdown(rawUrl: string): Promise<ClippedUrlResult> {
  let currentUrl = rawUrl.trim();
  const maxRedirects = 3;

  for (let hop = 0; hop <= maxRedirects; hop += 1) {
    const validatedUrl = await assertPublicSafeFetchTarget(currentUrl);
    const response = await fetch(validatedUrl.toString(), {
      method: 'GET',
      redirect: 'manual',
      headers: {
        Accept: 'text/html,text/markdown,text/plain;q=0.9,*/*;q=0.5',
        'User-Agent': 'FolioWorkspaceClipper/1.0',
      },
      signal: AbortSignal.timeout(8000),
    });

    if (response.status >= 300 && response.status < 400) {
      const loc = response.headers.get('location');
      if (!loc) {
        throw new Error('Redirect response missing Location header.');
      }
      currentUrl = new URL(loc, validatedUrl.toString()).toString();
      if (hop === maxRedirects) {
        throw new Error('Too many redirects while fetching URL.');
      }
      continue;
    }

    if (!response.ok) {
      throw new Error(`Target site returned HTTP ${response.status}.`);
    }

    const contentType = (response.headers.get('content-type') || '').toLowerCase();
    if (
      contentType &&
      !contentType.includes('text/') &&
      !contentType.includes('xml') &&
      !contentType.includes('json')
    ) {
      throw new Error('Only readable HTML, Markdown, or text documents can be clipped.');
    }

    // Stream-cap at 1.5 MB so oversized pages cannot exhaust memory
    const maxBytes = 1_500_000;
    const reader = response.body?.getReader();
    const chunks: Uint8Array[] = [];
    let totalBytes = 0;

    if (reader) {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (value) {
          totalBytes += value.byteLength;
          if (totalBytes > maxBytes) {
            await reader.cancel().catch(() => {});
            break;
          }
          chunks.push(value);
        }
      }
    }

    const rawText = Buffer.concat(chunks.map((c) => Buffer.from(c))).toString('utf8');
    const extracted =
      contentType.includes('markdown') || contentType.includes('text/plain')
        ? {
            title: validatedUrl.pathname.split('/').filter(Boolean).pop() || validatedUrl.hostname,
            siteName: validatedUrl.hostname.replace(/^www\./i, ''),
            excerpt: rawText.replace(/\s+/g, ' ').trim().slice(0, 220),
            markdown: `> Clipped from [${validatedUrl.hostname}](${validatedUrl.toString()})\n\n${rawText.slice(0, 22000)}`,
            wordCount: rawText.split(/\s+/).filter(Boolean).length,
          }
        : extractReadableMarkdownFromHtml(rawText, validatedUrl.toString());

    return {
      ...extracted,
      sourceUrl: validatedUrl.toString(),
      clippedAt: new Date().toISOString(),
    };
  }

  throw new Error('Could not fetch readable content from URL.');
}
