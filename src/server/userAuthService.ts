import crypto from 'node:crypto';
import type { PrismaClient, UserAccount } from '@prisma/client';
import type { Request, Response } from 'express';
import { hashPasscodeScrypt, verifyPasscodeScrypt } from './security';
import {
  normalizeEmail,
  pickAvatarColor,
  sanitizeDisplayName,
  validateRegistrationInput,
} from '../lib/authValidation';
import type { AuthUserProfile } from '../types/notion';

const SESSION_COOKIE_NAME = 'folio_session';
const SESSION_TTL_MS = 14 * 24 * 60 * 60 * 1000; // 14 days
const DUMMY_PASSWORD_HASH = hashPasscodeScrypt('folio-timing-equalizer-placeholder');

function hashSessionToken(token: string): string {
  return crypto.createHash('sha256').update(token).digest('hex');
}

function generateSessionToken(): string {
  return `fl_usr_${crypto.randomBytes(32).toString('base64url')}`;
}

export function serializeUserAccount(user: UserAccount): AuthUserProfile {
  return {
    id: user.id,
    email: user.email,
    displayName: user.displayName,
    role: user.role === 'owner' ? 'owner' : 'member',
    avatarColor: user.avatarColor,
    createdAt: user.createdAt.toISOString(),
    lastLoginAt: user.lastLoginAt ? user.lastLoginAt.toISOString() : null,
  };
}

export function parseCookieHeader(cookieHeader: string | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  if (!cookieHeader) return out;
  for (const part of cookieHeader.split(';')) {
    const idx = part.indexOf('=');
    if (idx <= 0) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    if (key) {
      try {
        out[key] = decodeURIComponent(val);
      } catch {
        out[key] = val;
      }
    }
  }
  return out;
}

export function extractSessionTokenFromRequest(req: Request): string | null {
  const auth = req.headers.authorization;
  if (typeof auth === 'string' && auth.startsWith('Bearer fl_usr_')) {
    return auth.slice(7).trim();
  }
  const cookies = parseCookieHeader(req.headers.cookie);
  const fromCookie = cookies[SESSION_COOKIE_NAME];
  if (fromCookie && fromCookie.startsWith('fl_usr_')) {
    return fromCookie.trim();
  }
  return null;
}

export function setSessionCookie(res: Response, token: string): void {
  const maxAgeSec = Math.floor(SESSION_TTL_MS / 1000);
  // Iframe-safe HttpOnly cookie (Chromium treats both HTTPS iframes and http://localhost as secure contexts)
  res.setHeader(
    'Set-Cookie',
    `${SESSION_COOKIE_NAME}=${encodeURIComponent(token)}; Path=/; Max-Age=${maxAgeSec}; HttpOnly; Secure; SameSite=None; Partitioned`
  );
}

export function clearSessionCookie(res: Response): void {
  res.setHeader(
    'Set-Cookie',
    `${SESSION_COOKIE_NAME}=; Path=/; Max-Age=0; HttpOnly; Secure; SameSite=None; Partitioned`
  );
}

export async function getAuthBootstrapStatus(prisma: PrismaClient): Promise<{
  accountCount: number;
  hasAccounts: boolean;
}> {
  const accountCount = await prisma.userAccount.count();
  return { accountCount, hasAccounts: accountCount > 0 };
}

export async function createUserSession(
  prisma: PrismaClient,
  userId: string,
  userAgent: string
): Promise<{ token: string; expiresAt: string }> {
  const token = generateSessionToken();
  const tokenHash = hashSessionToken(token);
  const expiresAt = new Date(Date.now() + SESSION_TTL_MS);

  await prisma.userSession.create({
    data: {
      userId,
      tokenHash,
      userAgent: userAgent.slice(0, 220),
      expiresAt,
    },
  });

  return { token, expiresAt: expiresAt.toISOString() };
}

export async function registerUserAccount(
  prisma: PrismaClient,
  input: {
    email: string;
    displayName: string;
    password: string;
    userAgent?: string;
  }
): Promise<
  | { ok: true; user: AuthUserProfile; sessionToken: string; expiresAt: string }
  | { ok: false; status: number; error: string }
> {
  const validated = validateRegistrationInput(input);
  if (!validated.ok) {
    return { ok: false, status: 400, error: validated.error };
  }

  const existing = await prisma.userAccount.findUnique({
    where: { email: validated.email },
  });
  if (existing) {
    return { ok: false, status: 409, error: 'An account with this email already exists.' };
  }

  const totalAccounts = await prisma.userAccount.count();
  const role = totalAccounts === 0 ? 'owner' : 'member';
  const passwordHash = hashPasscodeScrypt(input.password);
  const avatarColor = pickAvatarColor(validated.email);
  const now = new Date();

  const created = await prisma.userAccount.create({
    data: {
      email: validated.email,
      displayName: validated.displayName,
      passwordHash,
      role,
      avatarColor,
      lastLoginAt: now,
    },
  });

  const session = await createUserSession(prisma, created.id, input.userAgent || '');
  return {
    ok: true,
    user: serializeUserAccount(created),
    sessionToken: session.token,
    expiresAt: session.expiresAt,
  };
}

export async function loginUserAccount(
  prisma: PrismaClient,
  input: {
    email: string;
    password: string;
    userAgent?: string;
  }
): Promise<
  | { ok: true; user: AuthUserProfile; sessionToken: string; expiresAt: string }
  | { ok: false; status: number; error: string }
> {
  const email = normalizeEmail(input.email || '');
  const password = input.password || '';
  if (!email || !password) {
    return { ok: false, status: 400, error: 'Email and password are required.' };
  }

  const account = await prisma.userAccount.findUnique({
    where: { email },
  });

  if (!account) {
    // Constant-work timing equalizer to prevent email enumeration
    verifyPasscodeScrypt(password, DUMMY_PASSWORD_HASH);
    return { ok: false, status: 401, error: 'Invalid email or password.' };
  }

  const valid = verifyPasscodeScrypt(password, account.passwordHash);
  if (!valid) {
    return { ok: false, status: 401, error: 'Invalid email or password.' };
  }

  const updated = await prisma.userAccount.update({
    where: { id: account.id },
    data: { lastLoginAt: new Date() },
  });

  const session = await createUserSession(prisma, updated.id, input.userAgent || '');
  return {
    ok: true,
    user: serializeUserAccount(updated),
    sessionToken: session.token,
    expiresAt: session.expiresAt,
  };
}

export async function loginOrRegisterGoogleAccount(
  prisma: PrismaClient,
  input: {
    email: string;
    displayName: string;
    userAgent?: string;
  }
): Promise<
  | { ok: true; user: AuthUserProfile; sessionToken: string; expiresAt: string }
  | { ok: false; status: number; error: string }
> {
  const email = normalizeEmail(input.email || '');
  if (!email || !email.includes('@')) {
    return { ok: false, status: 400, error: 'Google account did not provide a valid email address.' };
  }
  const cleanName = sanitizeDisplayName(input.displayName || email.split('@')[0] || 'Workspace User');
  const displayName = cleanName.length >= 2 ? cleanName : 'Workspace User';
  const now = new Date();

  const existing = await prisma.userAccount.findUnique({
    where: { email },
  });

  if (existing) {
    const updated = await prisma.userAccount.update({
      where: { id: existing.id },
      data: { lastLoginAt: now },
    });
    const session = await createUserSession(prisma, updated.id, input.userAgent || '');
    return {
      ok: true,
      user: serializeUserAccount(updated),
      sessionToken: session.token,
      expiresAt: session.expiresAt,
    };
  }

  const totalAccounts = await prisma.userAccount.count();
  const role = totalAccounts === 0 ? 'owner' : 'member';
  const randomPassword = `GAuth_${crypto.randomBytes(32).toString('base64url')}9a`;
  const passwordHash = hashPasscodeScrypt(randomPassword);
  const avatarColor = pickAvatarColor(email);

  const created = await prisma.userAccount.create({
    data: {
      email,
      displayName,
      passwordHash,
      role,
      avatarColor,
      lastLoginAt: now,
    },
  });

  const session = await createUserSession(prisma, created.id, input.userAgent || '');
  return {
    ok: true,
    user: serializeUserAccount(created),
    sessionToken: session.token,
    expiresAt: session.expiresAt,
  };
}

export async function authenticateUserRequest(
  prisma: PrismaClient,
  req: Request
): Promise<{ user: AuthUserProfile; sessionId: string } | null> {
  const rawToken = extractSessionTokenFromRequest(req);
  if (!rawToken) return null;
  const tokenHash = hashSessionToken(rawToken);
  const session = await prisma.userSession.findUnique({
    where: { tokenHash },
    include: { user: true },
  });
  if (!session || session.revoked) return null;
  if (session.expiresAt.getTime() < Date.now()) {
    await prisma.userSession.update({
      where: { id: session.id },
      data: { revoked: true },
    });
    return null;
  }

  // Update lastSeenAt asynchronously without blocking response
  void prisma.userSession
    .update({
      where: { id: session.id },
      data: { lastSeenAt: new Date() },
    })
    .catch(() => {});

  return {
    user: serializeUserAccount(session.user),
    sessionId: session.id,
  };
}

export async function logoutUserSession(prisma: PrismaClient, req: Request): Promise<void> {
  const rawToken = extractSessionTokenFromRequest(req);
  if (!rawToken) return;
  const tokenHash = hashSessionToken(rawToken);
  await prisma.userSession.updateMany({
    where: { tokenHash },
    data: { revoked: true },
  });
}

export async function updateUserProfile(
  prisma: PrismaClient,
  userId: string,
  displayNameRaw: string
): Promise<{ ok: true; user: AuthUserProfile } | { ok: false; error: string }> {
  const displayName = sanitizeDisplayName(displayNameRaw);
  if (displayName.length < 2) {
    return { ok: false, error: 'Display name must be at least 2 characters.' };
  }
  const updated = await prisma.userAccount.update({
    where: { id: userId },
    data: { displayName },
  });
  return { ok: true, user: serializeUserAccount(updated) };
}

export async function changeUserPassword(
  prisma: PrismaClient,
  userId: string,
  currentPassword: string,
  newPassword: string
): Promise<{ ok: true } | { ok: false; status: number; error: string }> {
  const account = await prisma.userAccount.findUnique({ where: { id: userId } });
  if (!account) return { ok: false, status: 404, error: 'Account not found.' };
  if (!verifyPasscodeScrypt(currentPassword, account.passwordHash)) {
    return { ok: false, status: 401, error: 'Current password is incorrect.' };
  }
  const validated = validateRegistrationInput({
    email: account.email,
    displayName: account.displayName,
    password: newPassword,
  });
  if (!validated.ok) {
    return { ok: false, status: 400, error: validated.error };
  }
  await prisma.userAccount.update({
    where: { id: userId },
    data: { passwordHash: hashPasscodeScrypt(newPassword) },
  });
  return { ok: true };
}
