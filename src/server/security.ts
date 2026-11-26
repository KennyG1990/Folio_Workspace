import crypto from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import type { PrismaClient } from '@prisma/client';
import type { EnterpriseSecurityStatus } from '../types/notion';

// ---------------------------------------------------------------------------
// 1. Enterprise Security Headers (iframe-safe for AI Studio & self-hosted VPS)
// ---------------------------------------------------------------------------
export const ACTIVE_SECURITY_HEADERS = [
  'X-Content-Type-Options: nosniff',
  'Referrer-Policy: strict-origin-when-cross-origin',
  'Permissions-Policy: camera=(self), microphone=(self), display-capture=(self), geolocation=()',
  'Cross-Origin-Opener-Policy: same-origin-allow-popups',
  'X-DNS-Prefetch-Control: off',
  'Cache-Control: no-store (API routes)',
];

export function applyEnterpriseSecurityHeaders(
  req: Request,
  res: Response,
  next: NextFunction
): void {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader(
    'Permissions-Policy',
    'camera=(self), microphone=(self), display-capture=(self), geolocation=()'
  );
  res.setHeader('Cross-Origin-Opener-Policy', 'same-origin-allow-popups');
  res.setHeader('X-DNS-Prefetch-Control', 'off');
  if (req.secure || req.headers['x-forwarded-proto'] === 'https') {
    res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
  }
  if (req.path.startsWith('/api/')) {
    res.setHeader('Cache-Control', 'no-store, private');
  }
  next();
}

// ---------------------------------------------------------------------------
// 2. Sliding-Window Rate Limiter (DoS & Credential-Stuffing Defense)
// ---------------------------------------------------------------------------
const rateBuckets = new Map<string, number[]>();
let blockedRequestCounter = 0;

export function getBlockedRequestCount(): number {
  return blockedRequestCounter;
}

export function createSlidingWindowRateLimiter(options: {
  maxRequests: number;
  windowMs: number;
  bucketPrefix: string;
}) {
  return (req: Request, res: Response, next: NextFunction): void => {
    const now = Date.now();
    const clientIp = req.ip || req.socket.remoteAddress || 'unknown';
    const key = `${options.bucketPrefix}:${clientIp}`;
    const windowStart = now - options.windowMs;

    const existing = (rateBuckets.get(key) || []).filter((ts) => ts > windowStart);
    if (existing.length >= options.maxRequests) {
      blockedRequestCounter += 1;
      res.setHeader('Retry-After', String(Math.ceil(options.windowMs / 1000)));
      res.status(429).json({
        error: 'Too many requests. Please retry shortly.',
      });
      return;
    }

    existing.push(now);
    rateBuckets.set(key, existing);

    // Periodic pruning to prevent unbounded memory growth
    if (rateBuckets.size > 2000) {
      for (const [k, list] of rateBuckets.entries()) {
        if (list.length === 0 || list[list.length - 1] < windowStart) {
          rateBuckets.delete(k);
        }
      }
    }

    next();
  };
}

// ---------------------------------------------------------------------------
// 3. Same-Origin Enforcement for Browser Mutations (CSRF Defense)
// ---------------------------------------------------------------------------
export function enforceSameOriginOnMutations(
  req: Request,
  res: Response,
  next: NextFunction
): void {
  const method = req.method.toUpperCase();
  if (method === 'GET' || method === 'HEAD' || method === 'OPTIONS') {
    next();
    return;
  }

  // External OAuth Bearer clients & HMAC-signed webhooks authenticate independently
  if (
    req.headers.authorization?.startsWith('Bearer ') ||
    req.path === '/api/github/webhook' ||
    req.path === '/api/oauth/token'
  ) {
    next();
    return;
  }

  const originHeader = req.headers.origin;
  if (!originHeader) {
    next();
    return;
  }

  const expectedHost = String(req.headers['x-forwarded-host'] || req.headers.host || '')
    .split(',')[0]
    .trim()
    .toLowerCase();

  try {
    const parsedOrigin = new URL(originHeader);
    const originHost = parsedOrigin.host.toLowerCase();
    const isLocalAllowed =
      (originHost.startsWith('localhost:') || originHost.startsWith('127.0.0.1:')) &&
      (expectedHost.startsWith('localhost:') || expectedHost.startsWith('127.0.0.1:'));

    if (originHost !== expectedHost && !isLocalAllowed) {
      blockedRequestCounter += 1;
      res.status(403).json({ error: 'Cross-origin mutation blocked by Folio security policy.' });
      return;
    }
  } catch {
    blockedRequestCounter += 1;
    res.status(403).json({ error: 'Malformed Origin header rejected.' });
    return;
  }

  next();
}

// ---------------------------------------------------------------------------
// 4. Optional Enterprise Admin Lock (scrypt hashing + In-Memory Bearer Sessions)
// ---------------------------------------------------------------------------
interface AdminSession {
  tokenHash: string;
  createdAt: number;
  expiresAt: number;
}

const adminSessions = new Map<string, AdminSession>();

export function hashPasscodeScrypt(passcode: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(passcode, salt, 32).toString('hex');
  return `${salt}:${derived}`;
}

export function verifyPasscodeScrypt(passcode: string, storedHash: string): boolean {
  const [salt, expectedHex] = storedHash.split(':');
  if (!salt || !expectedHex) return false;
  const computed = crypto.scryptSync(passcode, salt, 32);
  const expected = Buffer.from(expectedHex, 'hex');
  if (computed.length !== expected.length) return false;
  return crypto.timingSafeEqual(computed, expected);
}

export function verifyEnvPasscode(candidate: string, envPasscode: string): boolean {
  const a = crypto.createHash('sha256').update(candidate).digest();
  const b = crypto.createHash('sha256').update(envPasscode).digest();
  return crypto.timingSafeEqual(a, b);
}

export function issueAdminSessionToken(): { token: string; expiresAt: string } {
  const token = `fl_adm_${crypto.randomBytes(28).toString('base64url')}`;
  const tokenHash = crypto.createHash('sha256').update(token).digest('hex');
  const now = Date.now();
  const expiresAt = now + 8 * 60 * 60 * 1000; // 8 hours
  adminSessions.set(tokenHash, { tokenHash, createdAt: now, expiresAt });
  return { token, expiresAt: new Date(expiresAt).toISOString() };
}

export function isValidAdminSessionHeader(req: Request): boolean {
  const header = req.headers['x-folio-admin-token'];
  const raw =
    typeof header === 'string'
      ? header.trim()
      : req.headers.authorization?.startsWith('Bearer fl_adm_')
        ? req.headers.authorization.slice(7).trim()
        : '';
  if (!raw) return false;
  const hash = crypto.createHash('sha256').update(raw).digest('hex');
  const sess = adminSessions.get(hash);
  if (!sess) return false;
  if (sess.expiresAt < Date.now()) {
    adminSessions.delete(hash);
    return false;
  }
  return true;
}

export function revokeAdminSessionHeader(req: Request): void {
  const header = req.headers['x-folio-admin-token'];
  const raw = typeof header === 'string' ? header.trim() : '';
  if (!raw) return;
  const hash = crypto.createHash('sha256').update(raw).digest('hex');
  adminSessions.delete(hash);
}

export async function getWorkspaceSecurityConfig(prisma: PrismaClient) {
  return prisma.workspaceSecurityConfig.upsert({
    where: { id: 'default' },
    update: {},
    create: {
      id: 'default',
      requireAdminLock: false,
      enforceOriginCheck: true,
      rateLimitPerMinute: 120,
    },
  });
}

export async function getEnterpriseSecurityStatus(
  prisma: PrismaClient,
  req: Request
): Promise<EnterpriseSecurityStatus> {
  const [config, activeOAuthClients, encryptedSecretsCount] = await Promise.all([
    getWorkspaceSecurityConfig(prisma),
    prisma.oAuthClient.count({ where: { enabled: true } }),
    prisma.workspaceSecret.count(),
  ]);

  const envPass = (process.env.FOLIO_ADMIN_PASSCODE || '').trim();
  const source: 'env' | 'claimed' | 'none' = envPass
    ? 'env'
    : config.adminPasscodeHash
      ? 'claimed'
      : 'none';

  return {
    adminLockEnabled: Boolean(config.requireAdminLock || envPass),
    adminPasscodeConfigured: source !== 'none',
    adminPasscodeSource: source,
    sessionAuthenticated: isValidAdminSessionHeader(req),
    enforceOriginCheck: config.enforceOriginCheck,
    rateLimitPerMinute: config.rateLimitPerMinute,
    securityHeadersActive: ACTIVE_SECURITY_HEADERS,
    activeOAuthClients,
    encryptedSecretsCount,
    recentBlockedRequests: blockedRequestCounter,
  };
}

/**
 * Enforces Admin Session token on sensitive control-plane mutations ONLY when
 * Enterprise Admin Lock is enabled or FOLIO_ADMIN_PASSCODE is configured.
 */
export function createAdminLockGuard(prisma: PrismaClient) {
  return async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    const envPass = (process.env.FOLIO_ADMIN_PASSCODE || '').trim();
    const config = await getWorkspaceSecurityConfig(prisma);
    const lockActive = Boolean(envPass || config.requireAdminLock);
    if (!lockActive) {
      next();
      return;
    }
    if (isValidAdminSessionHeader(req)) {
      next();
      return;
    }
    blockedRequestCounter += 1;
    res.status(401).json({
      error: 'Enterprise Admin Lock is active. Unlock with your Admin Passcode in Automations & Storage -> Enterprise Security.',
      code: 'ADMIN_LOCK_REQUIRED',
    });
  };
}
