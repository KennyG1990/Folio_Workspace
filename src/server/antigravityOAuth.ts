import crypto from 'node:crypto';
import type { Request } from 'express';
import type { PrismaClient } from '@prisma/client';
import type { AntigravityOAuthStatus } from '../types/notion';
import { decryptSecretValue, encryptSecretValue } from './secretsVault';

interface PendingAntigravityState {
  codeVerifier: string;
  redirectUri: string;
  createdAt: number;
}

const pendingOAuthStates = new Map<string, PendingAntigravityState>();
const STATE_TTL_MS = 10 * 60_000;

const ANTIGRAVITY_SCOPES = [
  'openid',
  'email',
  'profile',
  'https://www.googleapis.com/auth/generative-language.retriever',
];

export function resolveAntigravityOrigin(req?: Request): string {
  const envUrl = (process.env.APP_URL || '').trim();
  if (envUrl && !envUrl.includes('MY_APP_URL') && /^https?:\/\//i.test(envUrl)) {
    return envUrl.replace(/\/$/, '');
  }
  if (req) {
    const proto = req.get('x-forwarded-proto') || req.protocol || 'http';
    const host = req.get('host') || 'localhost:3000';
    return `${proto}://${host}`.replace(/\/$/, '');
  }
  return 'http://localhost:3000';
}

export function getAntigravityCallbackUrl(req?: Request): string {
  return `${resolveAntigravityOrigin(req)}/api/oauth/antigravity/callback`;
}

export function isAntigravityOAuthConfigured(): boolean {
  const cid = (process.env.GOOGLE_ANTIGRAVITY_CLIENT_ID || '').trim();
  const csec = (process.env.GOOGLE_ANTIGRAVITY_CLIENT_SECRET || '').trim();
  return cid.length > 8 && csec.length > 6;
}

function pruneExpiredStates(): void {
  const now = Date.now();
  for (const [k, v] of pendingOAuthStates.entries()) {
    if (now - v.createdAt > STATE_TTL_MS) {
      pendingOAuthStates.delete(k);
    }
  }
}

export async function getAntigravityOAuthStatus(
  prisma: PrismaClient,
  req?: Request
): Promise<AntigravityOAuthStatus> {
  const callbackUrl = getAntigravityCallbackUrl(req);
  const configured = isAntigravityOAuthConfigured();
  const conn = await prisma.antigravityConnection.findUnique({ where: { id: 'default' } });

  if (!conn) {
    return {
      configured,
      connected: false,
      callbackUrl,
      email: null,
      name: null,
      avatarUrl: null,
      scopes: [],
      expiresAt: null,
      connectedAt: null,
      hasRefreshToken: false,
      routingActive: Boolean(
        (process.env.GEMINI_ANTIGRAVITY_API_KEY && process.env.GEMINI_ANTIGRAVITY_API_KEY.trim().length > 8) ||
          (process.env.GEMINI_API_KEY &&
            process.env.GEMINI_API_KEY.trim().length > 8 &&
            process.env.GEMINI_API_KEY !== 'MY_GEMINI_API_KEY')
      ),
    };
  }

  return {
    configured,
    connected: true,
    callbackUrl,
    email: conn.email,
    name: conn.name || conn.email,
    avatarUrl: conn.avatarUrl || null,
    scopes: conn.scopes ? conn.scopes.split(/\s+/).filter(Boolean) : ANTIGRAVITY_SCOPES,
    expiresAt: conn.expiresAt ? conn.expiresAt.toISOString() : null,
    connectedAt: conn.connectedAt.toISOString(),
    hasRefreshToken: Boolean(conn.encryptedRefreshToken),
    routingActive: true,
  };
}

export function createAntigravityAuthorizeUrl(req: Request): {
  url: string;
  callbackUrl: string;
  state: string;
} {
  if (!isAntigravityOAuthConfigured()) {
    throw new Error(
      'Google Gemini Antigravity OAuth requires GOOGLE_ANTIGRAVITY_CLIENT_ID and GOOGLE_ANTIGRAVITY_CLIENT_SECRET in server environment secrets.'
    );
  }

  pruneExpiredStates();
  const redirectUri = getAntigravityCallbackUrl(req);
  const state = crypto.randomBytes(24).toString('base64url');
  const codeVerifier = crypto.randomBytes(32).toString('base64url');
  const codeChallenge = crypto
    .createHash('sha256')
    .update(codeVerifier)
    .digest('base64url');

  pendingOAuthStates.set(state, {
    codeVerifier,
    redirectUri,
    createdAt: Date.now(),
  });

  const params = new URLSearchParams({
    client_id: process.env.GOOGLE_ANTIGRAVITY_CLIENT_ID!.trim(),
    redirect_uri: redirectUri,
    response_type: 'code',
    scope: ANTIGRAVITY_SCOPES.join(' '),
    access_type: 'offline',
    prompt: 'consent',
    include_granted_scopes: 'true',
    state,
    code_challenge: codeChallenge,
    code_challenge_method: 'S256',
  });

  return {
    url: `https://accounts.google.com/o/oauth2/v2/auth?${params.toString()}`,
    callbackUrl: redirectUri,
    state,
  };
}

export function consumeAntigravityOAuthState(state: string): PendingAntigravityState | null {
  pruneExpiredStates();
  const found = pendingOAuthStates.get(state);
  if (!found) return null;
  pendingOAuthStates.delete(state);
  return found;
}

export async function completeAntigravityOAuthCallback(
  prisma: PrismaClient,
  code: string,
  stateMeta: PendingAntigravityState
): Promise<{ email: string; name: string }> {
  const clientId = (process.env.GOOGLE_ANTIGRAVITY_CLIENT_ID || '').trim();
  const clientSecret = (process.env.GOOGLE_ANTIGRAVITY_CLIENT_SECRET || '').trim();
  if (!clientId || !clientSecret) {
    throw new Error('Google Antigravity OAuth client credentials are not configured on the server.');
  }

  const tokenRes = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      code,
      client_id: clientId,
      client_secret: clientSecret,
      redirect_uri: stateMeta.redirectUri,
      grant_type: 'authorization_code',
      code_verifier: stateMeta.codeVerifier,
    }).toString(),
  });

  const tokenJson = (await tokenRes.json().catch(() => ({}))) as {
    access_token?: string;
    refresh_token?: string;
    expires_in?: number;
    scope?: string;
    token_type?: string;
    error_description?: string;
    error?: string;
  };

  if (!tokenRes.ok || !tokenJson.access_token) {
    throw new Error(
      tokenJson.error_description || tokenJson.error || 'Google OAuth token exchange failed.'
    );
  }

  // Fetch authenticated Google account identity
  let googleSub = `google_${crypto.randomBytes(6).toString('hex')}`;
  let email = 'gemini-account@google.com';
  let name = 'Gemini Antigravity User';
  let avatarUrl = '';

  const userInfoRes = await fetch('https://openidconnect.googleapis.com/v1/userinfo', {
    headers: { Authorization: `Bearer ${tokenJson.access_token}` },
  });
  if (userInfoRes.ok) {
    const info = (await userInfoRes.json().catch(() => ({}))) as {
      sub?: string;
      email?: string;
      name?: string;
      picture?: string;
    };
    if (info.sub) googleSub = info.sub;
    if (info.email) email = info.email;
    if (info.name) name = info.name;
    if (info.picture) avatarUrl = info.picture;
  }

  const encAccess = encryptSecretValue(tokenJson.access_token);
  const encRefresh = tokenJson.refresh_token ? encryptSecretValue(tokenJson.refresh_token) : null;
  const expiresAt = tokenJson.expires_in
    ? new Date(Date.now() + tokenJson.expires_in * 1000)
    : new Date(Date.now() + 3600 * 1000);

  await prisma.antigravityConnection.upsert({
    where: { id: 'default' },
    update: {
      googleSub,
      email,
      name,
      avatarUrl,
      scopes: tokenJson.scope || ANTIGRAVITY_SCOPES.join(' '),
      tokenType: tokenJson.token_type || 'Bearer',
      expiresAt,
      encryptedAccessToken: encAccess.encryptedValue,
      accessIv: encAccess.iv,
      accessAuthTag: encAccess.authTag,
      ...(encRefresh
        ? {
            encryptedRefreshToken: encRefresh.encryptedValue,
            refreshIv: encRefresh.iv,
            refreshAuthTag: encRefresh.authTag,
          }
        : {}),
      connectedAt: new Date(),
    },
    create: {
      id: 'default',
      googleSub,
      email,
      name,
      avatarUrl,
      scopes: tokenJson.scope || ANTIGRAVITY_SCOPES.join(' '),
      tokenType: tokenJson.token_type || 'Bearer',
      expiresAt,
      encryptedAccessToken: encAccess.encryptedValue,
      accessIv: encAccess.iv,
      accessAuthTag: encAccess.authTag,
      encryptedRefreshToken: encRefresh?.encryptedValue ?? null,
      refreshIv: encRefresh?.iv ?? null,
      refreshAuthTag: encRefresh?.authTag ?? null,
    },
  });

  return { email, name };
}

export async function disconnectAntigravityOAuth(prisma: PrismaClient): Promise<void> {
  await prisma.antigravityConnection.delete({ where: { id: 'default' } }).catch(() => null);
}

export async function getDecryptedAntigravityAccessToken(
  prisma: PrismaClient
): Promise<{ accessToken: string; email: string } | null> {
  const conn = await prisma.antigravityConnection.findUnique({ where: { id: 'default' } });
  if (!conn) return null;

  const accessToken = decryptSecretValue({
    encryptedValue: conn.encryptedAccessToken,
    iv: conn.accessIv,
    authTag: conn.accessAuthTag,
  });
  if (!accessToken) return null;

  // Attempt refresh automatically if token is expiring within 2 minutes and refresh token exists
  const isExpiring = conn.expiresAt && conn.expiresAt.getTime() < Date.now() + 120_000;
  if (
    isExpiring &&
    conn.encryptedRefreshToken &&
    conn.refreshIv &&
    conn.refreshAuthTag &&
    isAntigravityOAuthConfigured()
  ) {
    const refreshToken = decryptSecretValue({
      encryptedValue: conn.encryptedRefreshToken,
      iv: conn.refreshIv,
      authTag: conn.refreshAuthTag,
    });
    if (refreshToken) {
      try {
        const refreshRes = await fetch('https://oauth2.googleapis.com/token', {
          method: 'POST',
          headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
          body: new URLSearchParams({
            client_id: process.env.GOOGLE_ANTIGRAVITY_CLIENT_ID!.trim(),
            client_secret: process.env.GOOGLE_ANTIGRAVITY_CLIENT_SECRET!.trim(),
            refresh_token: refreshToken,
            grant_type: 'refresh_token',
          }).toString(),
        });
        if (refreshRes.ok) {
          const data = (await refreshRes.json()) as { access_token?: string; expires_in?: number };
          if (data.access_token) {
            const enc = encryptSecretValue(data.access_token);
            await prisma.antigravityConnection.update({
              where: { id: 'default' },
              data: {
                encryptedAccessToken: enc.encryptedValue,
                accessIv: enc.iv,
                accessAuthTag: enc.authTag,
                expiresAt: new Date(Date.now() + (data.expires_in || 3600) * 1000),
              },
            });
            return { accessToken: data.access_token, email: conn.email };
          }
        }
      } catch {
        // Return existing token if refresh network call fails
      }
    }
  }

  return { accessToken, email: conn.email };
}
