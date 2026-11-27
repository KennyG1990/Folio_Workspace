import crypto from 'node:crypto';
import net from 'node:net';
import type { PrismaClient } from '@prisma/client';
import type { Request } from 'express';
import {
  canPerformWorkspaceAction,
  SAAS_PLAN_DEFINITIONS,
  type SaasPlanTierId,
  type WorkspaceMemberRole,
  type WorkspaceProtectedAction,
} from '../lib/saasSwitchingEngine';
import {
  normalizeEmail,
  pickAvatarColor,
  sanitizeDisplayName,
  validateRegistrationInput,
} from '../lib/authValidation';
import { hashPasscodeScrypt } from './security';
import {
  authenticateUserRequest,
  createUserSession,
  serializeUserAccount,
} from './userAuthService';
import type { AuthUserProfile } from '../types/notion';

const EPHEMERAL_LICENSE_SECRET = crypto.randomBytes(32).toString('hex');
const RECOVERY_TTL_MS = 15 * 60 * 1000; // 15 minutes

function getLicenseSigningSecret(): string {
  const configured = (process.env.FOLIO_LICENSE_SIGNING_SECRET || '').trim();
  return configured.length >= 16 ? configured : EPHEMERAL_LICENSE_SECRET;
}

function sha256Hex(value: string): string {
  return crypto.createHash('sha256').update(value).digest('hex');
}

export function currentBillingPeriodKey(now = new Date()): string {
  return `${now.getUTCFullYear()}-${String(now.getUTCMonth() + 1).padStart(2, '0')}`;
}

function normalizeWorkspaceId(raw: unknown): string {
  if (typeof raw !== 'string') return 'default';
  const cleaned = raw.trim().replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 64);
  return cleaned || 'default';
}

function slugifyWorkspaceName(name: string): string {
  const base = name
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 36);
  const suffix = crypto.randomBytes(3).toString('hex');
  return `${base || 'workspace'}-${suffix}`;
}

// ============================================================================
// 1. SSRF Validation for Outbound Webhook URLs
// ============================================================================

function isPrivateOrLoopbackIp(ip: string): boolean {
  const lower = ip.toLowerCase();
  if (
    lower === '::1' ||
    lower === '::' ||
    lower.startsWith('fe80:') ||
    lower.startsWith('fc') ||
    lower.startsWith('fd')
  ) {
    return true;
  }
  const v4Mapped = lower.startsWith('::ffff:') ? lower.slice(7) : lower;
  const parts = v4Mapped.split('.').map((p) => Number.parseInt(p, 10));
  if (parts.length !== 4 || parts.some((n) => Number.isNaN(n) || n < 0 || n > 255)) {
    return false;
  }
  const [a, b] = parts;
  if (a === 0 || a === 10 || a === 127) return true;
  if (a === 169 && b === 254) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  if (a === 100 && b >= 64 && b <= 127) return true;
  return false;
}

export function validateOutboundWebhookUrl(
  rawUrl: string
): { ok: true; normalizedUrl: string } | { ok: false; error: string } {
  const trimmed = rawUrl.trim();
  if (!trimmed) {
    return { ok: false, error: 'Webhook URL cannot be empty.' };
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { ok: false, error: 'Webhook URL must be a valid HTTPS URL.' };
  }

  if (parsed.protocol !== 'https:') {
    return { ok: false, error: 'Outbound webhooks must use https:// for transport security.' };
  }
  if (parsed.username || parsed.password) {
    return { ok: false, error: 'Webhook URL must not embed credentials.' };
  }

  const host = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (
    host === 'localhost' ||
    host.endsWith('.localhost') ||
    host.endsWith('.local') ||
    host.endsWith('.internal') ||
    host === 'metadata.google.internal'
  ) {
    return {
      ok: false,
      error: 'Loopback, local, and internal metadata hosts are blocked.',
    };
  }

  if (net.isIP(host) !== 0 && isPrivateOrLoopbackIp(host)) {
    return {
      ok: false,
      error: 'Private, link-local, and loopback IP addresses are blocked.',
    };
  }

  return { ok: true, normalizedUrl: parsed.toString() };
}

// ============================================================================
// 2. Multi-Tenant Workspace Bootstrap & RBAC Enforcement
// ============================================================================

export async function ensureDefaultSaasWorkspace(
  prisma: PrismaClient,
  ownerUser?: AuthUserProfile | null
) {
  const existing = await prisma.saasWorkspace.findUnique({
    where: { id: 'default' },
  });

  const ws =
    existing ??
    (await prisma.saasWorkspace.create({
      data: {
        id: 'default',
        slug: 'primary-workspace',
        name: ownerUser?.displayName ? `${ownerUser.displayName}'s Studio` : 'Primary Studio Workspace',
        ownerUserId: ownerUser?.id ?? null,
        planTier: 'free_trial',
        billingInterval: 'monthly',
        seatLimit: SAAS_PLAN_DEFINITIONS.free_trial.seatLimit,
        aiMonthlyQuota: SAAS_PLAN_DEFINITIONS.free_trial.aiMonthlyQuota,
        trialEndsAt: new Date(Date.now() + 14 * 24 * 60 * 60 * 1000),
      },
    }));

  if (ownerUser) {
    const existingMember = await prisma.workspaceMembership.findUnique({
      where: {
        workspaceId_email: {
          workspaceId: 'default',
          email: ownerUser.email,
        },
      },
    });

    if (!existingMember) {
      const anyOwnerCount = await prisma.workspaceMembership.count({
        where: { workspaceId: 'default', role: 'owner', status: 'active' },
      });
      const assignedRole: WorkspaceMemberRole =
        anyOwnerCount === 0 || ownerUser.role === 'owner' ? 'owner' : 'member';

      await prisma.workspaceMembership.create({
        data: {
          workspaceId: 'default',
          userId: ownerUser.id,
          email: ownerUser.email,
          displayName: ownerUser.displayName,
          role: assignedRole,
          status: 'active',
          invitedByEmail: ownerUser.email,
        },
      });

      if (assignedRole === 'owner' && !ws.ownerUserId) {
        await prisma.saasWorkspace.update({
          where: { id: 'default' },
          data: { ownerUserId: ownerUser.id },
        });
      }
    } else if (!existingMember.userId || existingMember.status === 'invited') {
      await prisma.workspaceMembership.update({
        where: { id: existingMember.id },
        data: {
          userId: ownerUser.id,
          displayName: ownerUser.displayName,
          status: 'active',
        },
      });
    }

    // Activate any pending email invitations across other workspaces for this user
    await prisma.workspaceMembership.updateMany({
      where: {
        email: ownerUser.email,
        status: 'invited',
      },
      data: {
        userId: ownerUser.id,
        displayName: ownerUser.displayName,
        status: 'active',
      },
    });
  }

  return ws;
}

export async function verifyWorkspaceAccess(
  prisma: PrismaClient,
  req: Request,
  rawWorkspaceId: unknown,
  requiredAction: WorkspaceProtectedAction
): Promise<
  | {
      ok: true;
      workspaceId: string;
      role: WorkspaceMemberRole;
      user: AuthUserProfile | null;
    }
  | {
      ok: false;
      status: number;
      error: string;
    }
> {
  const workspaceId = normalizeWorkspaceId(rawWorkspaceId);
  const auth = await authenticateUserRequest(prisma, req);

  if (workspaceId === 'default') {
    await ensureDefaultSaasWorkspace(prisma, auth?.user ?? null);
    if (!auth) {
      const totalUsers = await prisma.userAccount.count();
      if (totalUsers === 0) {
        // Unclaimed single-user / sandbox preview mode on default workspace
        return { ok: true, workspaceId: 'default', role: 'owner', user: null };
      }
      // Even when accounts exist, allow read/sync on default only if offline-first local mode is active,
      // EXCEPT sensitive admin/billing/member mutations which always require authentication!
      if (
        requiredAction === 'manage_members' ||
        requiredAction === 'manage_billing' ||
        requiredAction === 'configure_alerts' ||
        requiredAction === 'delete_workspace'
      ) {
        return {
          ok: false,
          status: 401,
          error: 'Sign in required to manage workspace team, billing, or alerts.',
        };
      }
      return { ok: true, workspaceId: 'default', role: 'member', user: null };
    }

    const membership = await prisma.workspaceMembership.findUnique({
      where: {
        workspaceId_email: {
          workspaceId: 'default',
          email: auth.user.email,
        },
      },
    });

    const role = (membership?.role as WorkspaceMemberRole | undefined) ?? 'member';
    if (membership?.status === 'revoked') {
      return { ok: false, status: 403, error: 'Your access to this workspace has been revoked.' };
    }
    if (!canPerformWorkspaceAction(role, requiredAction)) {
      return {
        ok: false,
        status: 403,
        error: `Role '${role}' cannot perform '${requiredAction}' in this workspace.`,
      };
    }
    return { ok: true, workspaceId: 'default', role, user: auth.user };
  }

  // Non-default isolated SaaS workspaces ALWAYS require authenticated membership
  if (!auth) {
    return {
      ok: false,
      status: 401,
      error: 'Sign in required to access isolated team workspaces.',
    };
  }

  const membership = await prisma.workspaceMembership.findUnique({
    where: {
      workspaceId_email: {
        workspaceId,
        email: auth.user.email,
      },
    },
  });

  if (!membership || membership.status !== 'active') {
    return {
      ok: false,
      status: 403,
      error: 'You are not an active member of this workspace.',
    };
  }

  const role = membership.role as WorkspaceMemberRole;
  if (!canPerformWorkspaceAction(role, requiredAction)) {
    return {
      ok: false,
      status: 403,
      error: `Role '${role}' does not have permission for '${requiredAction}'.`,
    };
  }

  return { ok: true, workspaceId, role, user: auth.user };
}

export async function listWorkspacesForCaller(prisma: PrismaClient, req: Request) {
  const auth = await authenticateUserRequest(prisma, req);
  await ensureDefaultSaasWorkspace(prisma, auth?.user ?? null);

  const periodKey = currentBillingPeriodKey();

  if (!auth) {
    const def = await prisma.saasWorkspace.findUnique({
      where: { id: 'default' },
      include: {
        memberships: { where: { status: { not: 'revoked' } } },
        usageLedgers: { where: { periodKey } },
      },
    });
    if (!def) return [];
    const usage = def.usageLedgers[0];
    return [
      {
        id: def.id,
        slug: def.slug,
        name: def.name,
        planTier: def.planTier as SaasPlanTierId,
        billingInterval: def.billingInterval,
        role: 'owner' as WorkspaceMemberRole,
        seatLimit: def.seatLimit,
        memberCount: Math.max(1, def.memberships.length),
        aiMonthlyQuota: def.aiMonthlyQuota,
        aiActionsUsed: (usage?.aiActionsUsed ?? 0) + (usage?.voiceTurnsUsed ?? 0),
        licenseKeyPreview: def.licenseKeyPreview,
      },
    ];
  }

  const memberships = await prisma.workspaceMembership.findMany({
    where: {
      email: auth.user.email,
      status: 'active',
    },
    include: {
      workspace: {
        include: {
          memberships: { where: { status: { not: 'revoked' } } },
          usageLedgers: { where: { periodKey } },
        },
      },
    },
    orderBy: { createdAt: 'asc' },
  });

  return memberships.map((m) => {
    const usage = m.workspace.usageLedgers[0];
    return {
      id: m.workspace.id,
      slug: m.workspace.slug,
      name: m.workspace.name,
      planTier: m.workspace.planTier as SaasPlanTierId,
      billingInterval: m.workspace.billingInterval,
      role: m.role as WorkspaceMemberRole,
      seatLimit: m.workspace.seatLimit,
      memberCount: m.workspace.memberships.length,
      aiMonthlyQuota: m.workspace.aiMonthlyQuota,
      aiActionsUsed: (usage?.aiActionsUsed ?? 0) + (usage?.voiceTurnsUsed ?? 0),
      licenseKeyPreview: m.workspace.licenseKeyPreview,
    };
  });
}

export async function createIsolatedWorkspace(
  prisma: PrismaClient,
  user: AuthUserProfile,
  input: { name: string; planTier?: SaasPlanTierId }
) {
  const cleanName = sanitizeDisplayName(input.name || '');
  if (cleanName.length < 2) {
    return { ok: false as const, status: 400, error: 'Workspace name must be at least 2 characters.' };
  }

  const tier: SaasPlanTierId =
    input.planTier && input.planTier in SAAS_PLAN_DEFINITIONS ? input.planTier : 'free_trial';
  const plan = SAAS_PLAN_DEFINITIONS[tier];
  const workspaceId = `ws_${crypto.randomBytes(8).toString('hex')}`;
  const slug = slugifyWorkspaceName(cleanName);

  const created = await prisma.saasWorkspace.create({
    data: {
      id: workspaceId,
      slug,
      name: cleanName,
      ownerUserId: user.id,
      planTier: tier,
      billingInterval: tier === 'sovereign_self_hosted' ? 'lifetime' : 'monthly',
      seatLimit: plan.seatLimit,
      aiMonthlyQuota: plan.aiMonthlyQuota,
      trialEndsAt: new Date(Date.now() + 14 * 24 * 60 * 60 * 1000),
      memberships: {
        create: {
          userId: user.id,
          email: user.email,
          displayName: user.displayName,
          role: 'owner',
          status: 'active',
          invitedByEmail: user.email,
        },
      },
    },
  });

  return { ok: true as const, workspace: created };
}

export async function inviteWorkspaceMember(
  prisma: PrismaClient,
  params: {
    workspaceId: string;
    actorEmail: string;
    email: string;
    displayName?: string;
    role: WorkspaceMemberRole;
    originUrl: string;
  }
) {
  const email = normalizeEmail(params.email || '');
  if (!email || !email.includes('@')) {
    return { ok: false as const, status: 400, error: 'Valid member email address is required.' };
  }

  const ws = await prisma.saasWorkspace.findUnique({
    where: { id: params.workspaceId },
    include: { memberships: { where: { status: { not: 'revoked' } } } },
  });
  if (!ws) {
    return { ok: false as const, status: 404, error: 'Workspace not found.' };
  }

  // Guests do not consume paid operator seats; owner/admin/member count against seatLimit
  if (params.role !== 'guest') {
    const activePaidSeats = ws.memberships.filter((m) => m.role !== 'guest' && m.email !== email).length;
    if (activePaidSeats >= ws.seatLimit) {
      return {
        ok: false as const,
        status: 402,
        error: `Seat limit reached (${ws.seatLimit} seat${ws.seatLimit === 1 ? '' : 's'} on ${ws.planTier}). Upgrade to Boutique Agency Cloud or Sovereign Self-Hosted to add more team seats.`,
      };
    }
  }

  const existingAccount = await prisma.userAccount.findUnique({ where: { email } });
  const rawInviteToken = `fl_inv_${crypto.randomBytes(24).toString('base64url')}`;
  const inviteTokenHash = sha256Hex(rawInviteToken);
  const displayName = sanitizeDisplayName(
    params.displayName || existingAccount?.displayName || email.split('@')[0] || 'Team Member'
  );

  const member = await prisma.workspaceMembership.upsert({
    where: {
      workspaceId_email: {
        workspaceId: params.workspaceId,
        email,
      },
    },
    update: {
      role: params.role,
      displayName,
      userId: existingAccount?.id ?? null,
      status: existingAccount ? 'active' : 'invited',
      inviteTokenHash,
      invitedByEmail: params.actorEmail,
    },
    create: {
      workspaceId: params.workspaceId,
      userId: existingAccount?.id ?? null,
      email,
      displayName,
      role: params.role,
      status: existingAccount ? 'active' : 'invited',
      inviteTokenHash,
      invitedByEmail: params.actorEmail,
    },
  });

  await sendTransactionalEmailOrLog(prisma, {
    workspaceId: params.workspaceId,
    eventType: 'workspace.invite',
    toEmail: email,
    subject: `You were invited to ${ws.name} on Folio (${params.role})`,
    textBody: `${params.actorEmail} invited you to collaborate in "${ws.name}" as ${params.role}.\n\nSign in at: ${params.originUrl}/?login=1`,
  });

  return { ok: true as const, member };
}

// ============================================================================
// 3. Billing, Stripe Checkout & Sovereign License Signing / Metering
// ============================================================================

export function issueSovereignLicenseKey(workspaceId: string, ownerEmail: string): string {
  const normalizedEmail = normalizeEmail(ownerEmail || 'selfhosted@folio.local');
  const payload = `${workspaceId}:${normalizedEmail}:perpetual_v1`;
  const sig = crypto
    .createHmac('sha256', getLicenseSigningSecret())
    .update(payload)
    .digest('hex')
    .slice(0, 20)
    .toUpperCase();
  const encodedMeta = Buffer.from(`${workspaceId}:${normalizedEmail}`, 'utf8').toString('base64url');
  return `FOLIO-SOV-${encodedMeta}.${sig}`;
}

export function verifySovereignLicenseKey(
  rawKey: string
): { ok: true; workspaceId: string; ownerEmail: string; preview: string } | { ok: false; error: string } {
  const trimmed = rawKey.trim();
  if (!trimmed.startsWith('FOLIO-SOV-') || !trimmed.includes('.')) {
    return {
      ok: false,
      error: 'License key must start with FOLIO-SOV- and include a cryptographic signature.',
    };
  }

  const body = trimmed.slice('FOLIO-SOV-'.length);
  const dotIdx = body.lastIndexOf('.');
  if (dotIdx <= 0) {
    return { ok: false, error: 'Malformed license key structure.' };
  }

  const encodedMeta = body.slice(0, dotIdx);
  const providedSig = body.slice(dotIdx + 1).toUpperCase();

  let decoded = '';
  try {
    decoded = Buffer.from(encodedMeta, 'base64url').toString('utf8');
  } catch {
    return { ok: false, error: 'Could not decode license payload.' };
  }

  const sepIdx = decoded.indexOf(':');
  if (sepIdx <= 0) {
    return { ok: false, error: 'Invalid license metadata.' };
  }

  const workspaceId = decoded.slice(0, sepIdx);
  const ownerEmail = decoded.slice(sepIdx + 1);
  const expectedSig = crypto
    .createHmac('sha256', getLicenseSigningSecret())
    .update(`${workspaceId}:${ownerEmail}:perpetual_v1`)
    .digest('hex')
    .slice(0, 20)
    .toUpperCase();

  const a = Buffer.from(providedSig, 'utf8');
  const b = Buffer.from(expectedSig, 'utf8');
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    return { ok: false, error: 'License signature verification failed.' };
  }

  return {
    ok: true,
    workspaceId,
    ownerEmail,
    preview: `FOLIO-SOV-••••${providedSig.slice(-6)}`,
  };
}

export async function initiateWorkspacePlanChangeOrStripeCheckout(
  prisma: PrismaClient,
  params: {
    workspaceId: string;
    planTier: SaasPlanTierId;
    billingInterval: 'monthly' | 'annual';
    customerEmail: string;
    originUrl: string;
  }
) {
  const plan = SAAS_PLAN_DEFINITIONS[params.planTier];
  if (!plan) {
    return { ok: false as const, status: 400, error: 'Unsupported plan tier.' };
  }

  const stripeSecret = (process.env.STRIPE_SECRET_KEY || '').trim();
  if (stripeSecret && params.planTier !== 'free_trial') {
    const isOneTime = params.planTier === 'sovereign_self_hosted';
    const unitAmountCents = isOneTime
      ? (plan.oneTimePriceUsd ?? 299) * 100
      : (params.billingInterval === 'annual'
          ? plan.annualMonthlyPriceUsd * 12
          : plan.monthlyPriceUsd) * 100;

    const form = new URLSearchParams();
    form.set('mode', isOneTime ? 'payment' : 'subscription');
    form.set('customer_email', params.customerEmail);
    form.set('success_url', `${params.originUrl}/?billing=success&workspace=${encodeURIComponent(params.workspaceId)}`);
    form.set('cancel_url', `${params.originUrl}/?billing=cancelled`);
    form.set('line_items[0][quantity]', '1');
    form.set('line_items[0][price_data][currency]', 'usd');
    form.set('line_items[0][price_data][unit_amount]', String(unitAmountCents));
    form.set('line_items[0][price_data][product_data][name]', `Folio — ${plan.name}`);
    if (!isOneTime) {
      form.set(
        'line_items[0][price_data][recurring][interval]',
        params.billingInterval === 'annual' ? 'year' : 'month'
      );
    }
    form.set('metadata[workspaceId]', params.workspaceId);
    form.set('metadata[planTier]', params.planTier);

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
    if (!resp.ok || !data.url) {
      return {
        ok: false as const,
        status: 502,
        error: data.error?.message || 'Stripe Checkout session could not be created.',
      };
    }

    return {
      ok: true as const,
      mode: 'stripe_redirect' as const,
      checkoutUrl: data.url,
      sessionId: data.id ?? null,
    };
  }

  // When STRIPE_SECRET_KEY is not configured (preview / self-hosted evaluation):
  if (params.planTier === 'sovereign_self_hosted') {
    return {
      ok: false as const,
      status: 400,
      error:
        'Sovereign Self-Hosted requires either Stripe Checkout (STRIPE_SECRET_KEY) or activating a signed FOLIO-SOV license key.',
    };
  }

  const updated = await prisma.saasWorkspace.update({
    where: { id: params.workspaceId },
    data: {
      planTier: params.planTier,
      billingInterval: params.billingInterval,
      seatLimit: plan.seatLimit,
      aiMonthlyQuota: plan.aiMonthlyQuota,
    },
  });

  return {
    ok: true as const,
    mode: 'preview_plan_applied' as const,
    workspace: updated,
    notice:
      'Plan entitlements updated in preview mode (configure STRIPE_SECRET_KEY in environment secrets to enforce live card checkout).',
  };
}

export async function recordAndCheckWorkspaceAiUsage(
  prisma: PrismaClient,
  rawWorkspaceId: string,
  kind: 'ai_action' | 'voice_turn'
): Promise<{
  allowed: boolean;
  used: number;
  quota: number;
  planTier: string;
  error?: string;
}> {
  const workspaceId = normalizeWorkspaceId(rawWorkspaceId);
  const ws = await ensureDefaultSaasWorkspace(prisma, null).then(async (def) =>
    workspaceId === 'default'
      ? def
      : (await prisma.saasWorkspace.findUnique({ where: { id: workspaceId } })) ?? def
  );

  const periodKey = currentBillingPeriodKey();
  const ledger = await prisma.workspaceUsageLedger.upsert({
    where: {
      workspaceId_periodKey: {
        workspaceId: ws.id,
        periodKey,
      },
    },
    update: {},
    create: {
      workspaceId: ws.id,
      periodKey,
    },
  });

  const currentUsed = ledger.aiActionsUsed + ledger.voiceTurnsUsed;
  const enforceCloudQuota =
    (process.env.FOLIO_ENFORCE_CLOUD_AI_QUOTA || '').trim().toLowerCase() === 'true';
  if (
    enforceCloudQuota &&
    ws.planTier !== 'sovereign_self_hosted' &&
    currentUsed >= ws.aiMonthlyQuota
  ) {
    return {
      allowed: false,
      used: currentUsed,
      quota: ws.aiMonthlyQuota,
      planTier: ws.planTier,
      error: `Monthly AI allowance reached (${currentUsed}/${ws.aiMonthlyQuota} actions on ${ws.planTier}). Upgrade your workspace plan or activate a Sovereign BYO-key license.`,
    };
  }

  const incremented = await prisma.workspaceUsageLedger.update({
    where: { id: ledger.id },
    data:
      kind === 'voice_turn'
        ? { voiceTurnsUsed: { increment: 1 } }
        : { aiActionsUsed: { increment: 1 } },
  });

  return {
    allowed: true,
    used: incremented.aiActionsUsed + incremented.voiceTurnsUsed,
    quota: ws.aiMonthlyQuota,
    planTier: ws.planTier,
  };
}

// ============================================================================
// 4. Outbound Transactional Email + HMAC-Signed Webhook Dispatcher
// ============================================================================

async function sendTransactionalEmailOrLog(
  prisma: PrismaClient,
  params: {
    workspaceId: string;
    eventType: string;
    toEmail: string;
    subject: string;
    textBody: string;
  }
): Promise<{ delivered: boolean; mode: 'resend' | 'logged_no_smtp'; detail: string }> {
  const resendKey = (process.env.RESEND_API_KEY || '').trim();
  const fromEmail =
    (process.env.RESEND_FROM_EMAIL || '').trim() || 'Folio Notifications <notifications@folio.app>';

  if (resendKey) {
    try {
      const resp = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${resendKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          from: fromEmail,
          to: [params.toEmail],
          subject: params.subject,
          text: params.textBody,
        }),
        signal: AbortSignal.timeout(6000),
      });

      const ok = resp.ok;
      const detail = ok ? 'Delivered via Resend HTTP API' : `Resend HTTP ${resp.status}`;
      await prisma.outboundDeliveryLog.create({
        data: {
          workspaceId: params.workspaceId,
          channel: 'email',
          eventType: params.eventType,
          recipient: params.toEmail,
          subject: params.subject,
          status: ok ? 'delivered' : 'failed',
          detail,
        },
      });
      return { delivered: ok, mode: 'resend', detail };
    } catch (err) {
      const detail = err instanceof Error ? err.message : 'Email network error';
      await prisma.outboundDeliveryLog.create({
        data: {
          workspaceId: params.workspaceId,
          channel: 'email',
          eventType: params.eventType,
          recipient: params.toEmail,
          subject: params.subject,
          status: 'failed',
          detail,
        },
      });
      return { delivered: false, mode: 'resend', detail };
    }
  }

  const detail = 'Recorded in server delivery log (set RESEND_API_KEY for live external email)';
  await prisma.outboundDeliveryLog.create({
    data: {
      workspaceId: params.workspaceId,
      channel: 'server_log',
      eventType: params.eventType,
      recipient: params.toEmail,
      subject: params.subject,
      status: 'logged_no_smtp',
      detail,
    },
  });
  return { delivered: false, mode: 'logged_no_smtp', detail };
}

export async function dispatchWorkspaceClientEvent(
  prisma: PrismaClient,
  params: {
    workspaceId?: string;
    eventType:
      | 'proposal.signed'
      | 'booking.confirmed'
      | 'form.submitted'
      | 'portal.comment'
      | 'alert.test';
    subject: string;
    summaryText: string;
    payload: Record<string, unknown>;
  }
) {
  const workspaceId = normalizeWorkspaceId(params.workspaceId ?? 'default');
  await ensureDefaultSaasWorkspace(prisma, null);

  const alertCfg = await prisma.workspaceAlertConfig.findUnique({
    where: { workspaceId },
  });

  // Also create an in-app WorkspaceNotification so Inbox updates immediately
  await prisma.workspaceNotification
    .create({
      data: {
        workspaceId,
        recipient: 'all',
        kind: 'db_automation',
        title: params.subject,
        body: params.summaryText.slice(0, 400),
        actorName: 'Client Portal & Alerts',
      },
    })
    .catch(() => {});

  if (alertCfg && !alertCfg.enabled && params.eventType !== 'alert.test') {
    return { dispatched: 0 };
  }

  if (alertCfg && params.eventType !== 'alert.test') {
    if (params.eventType === 'proposal.signed' && !alertCfg.notifyOnProposalSign) return { dispatched: 0 };
    if (params.eventType === 'booking.confirmed' && !alertCfg.notifyOnBooking) return { dispatched: 0 };
    if (params.eventType === 'form.submitted' && !alertCfg.notifyOnFormSubmit) return { dispatched: 0 };
    if (params.eventType === 'portal.comment' && !alertCfg.notifyOnPortalComment) return { dispatched: 0 };
  }

  let recipientEmails: string[] = [];
  if (alertCfg?.recipientEmailsJson) {
    try {
      const parsed = JSON.parse(alertCfg.recipientEmailsJson) as unknown;
      if (Array.isArray(parsed)) {
        recipientEmails = parsed
          .map((e) => normalizeEmail(String(e)))
          .filter((e) => e.includes('@'));
      }
    } catch {
      recipientEmails = [];
    }
  }

  if (recipientEmails.length === 0) {
    const owners = await prisma.workspaceMembership.findMany({
      where: { workspaceId, role: { in: ['owner', 'admin'] }, status: 'active' },
      select: { email: true },
    });
    recipientEmails = owners.map((o) => o.email).filter((e) => e.includes('@'));
  }

  let dispatched = 0;
  for (const email of recipientEmails.slice(0, 5)) {
    await sendTransactionalEmailOrLog(prisma, {
      workspaceId,
      eventType: params.eventType,
      toEmail: email,
      subject: params.subject,
      textBody: params.summaryText,
    });
    dispatched += 1;
  }

  if (alertCfg?.webhookUrl) {
    const check = validateOutboundWebhookUrl(alertCfg.webhookUrl);
    if (check.ok) {
      const bodyStr = JSON.stringify({
        event: params.eventType,
        workspaceId,
        timestamp: new Date().toISOString(),
        subject: params.subject,
        summary: params.summaryText,
        data: params.payload,
      });
      const secret = alertCfg.webhookSecret || getLicenseSigningSecret();
      const sig = crypto.createHmac('sha256', secret).update(bodyStr).digest('hex');

      try {
        const resp = await fetch(check.normalizedUrl, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'X-Folio-Event': params.eventType,
            'X-Folio-Signature-256': `sha256=${sig}`,
          },
          body: bodyStr,
          signal: AbortSignal.timeout(5000),
        });
        await prisma.outboundDeliveryLog.create({
          data: {
            workspaceId,
            channel: 'webhook',
            eventType: params.eventType,
            recipient: check.normalizedUrl,
            subject: params.subject,
            status: resp.ok ? 'delivered' : 'failed',
            detail: `Webhook HTTP ${resp.status}`,
          },
        });
        dispatched += 1;
      } catch (err) {
        await prisma.outboundDeliveryLog.create({
          data: {
            workspaceId,
            channel: 'webhook',
            eventType: params.eventType,
            recipient: check.normalizedUrl,
            subject: params.subject,
            status: 'failed',
            detail: err instanceof Error ? err.message : 'Webhook request failed',
          },
        });
      }
    }
  }

  if (dispatched > 0) {
    const periodKey = currentBillingPeriodKey();
    await prisma.workspaceUsageLedger
      .upsert({
        where: { workspaceId_periodKey: { workspaceId, periodKey } },
        update: { outboundAlertsSent: { increment: dispatched } },
        create: { workspaceId, periodKey, outboundAlertsSent: dispatched },
      })
      .catch(() => {});
  }

  return { dispatched };
}

// ============================================================================
// 5. Self-Serve Password Recovery & Passwordless Magic Link Sign-In
// ============================================================================

export interface LocalDevRecoveryOutboxItem {
  kind: 'password_reset' | 'magic_link';
  token: string;
  actionUrl: string;
  expiresInMinutes: number;
}

export async function requestAccountRecoveryToken(
  prisma: PrismaClient,
  params: {
    email: string;
    kind: 'password_reset' | 'magic_link';
    originUrl: string;
    requestIp: string;
    isStrictLocalhost?: boolean;
  }
): Promise<{
  ok: true;
  emailConfigured: boolean;
  message: string;
  localDevOutbox?: LocalDevRecoveryOutboxItem;
}> {
  const email = normalizeEmail(params.email || '');
  const emailConfigured = Boolean((process.env.RESEND_API_KEY || '').trim());
  const genericMessage = emailConfigured
    ? `If an account matches ${email || 'that email'}, a 15-minute ${
        params.kind === 'magic_link' ? 'sign-in link' : 'password reset link'
      } has been sent.`
    : `Recovery token generated (15-minute expiry). Because RESEND_API_KEY is not configured yet, delivery was routed to the local-dev outbox / server log.`;

  if (!email || !email.includes('@')) {
    return { ok: true, emailConfigured, message: genericMessage };
  }

  const account = await prisma.userAccount.findUnique({ where: { email } });
  // For magic_link, allow existing accounts (and new email onboarding);
  // for password_reset, require an existing account — while keeping response shape identical!
  if (!account && params.kind === 'password_reset') {
    return { ok: true, emailConfigured, message: genericMessage };
  }

  // Expire any previous unconsumed tokens of same kind for this email
  await prisma.authRecoveryToken.updateMany({
    where: { email, kind: params.kind, consumedAt: null },
    data: { consumedAt: new Date() },
  });

  const rawToken = `fl_rec_${crypto.randomBytes(32).toString('base64url')}`;
  const tokenHash = sha256Hex(rawToken);
  const expiresAt = new Date(Date.now() + RECOVERY_TTL_MS);

  await prisma.authRecoveryToken.create({
    data: {
      email,
      userId: account?.id ?? null,
      kind: params.kind,
      tokenHash,
      expiresAt,
      requestIp: params.requestIp.slice(0, 64),
    },
  });

  const queryParam = params.kind === 'magic_link' ? 'magicToken' : 'resetToken';
  const actionUrl = `${params.originUrl}/?${queryParam}=${encodeURIComponent(rawToken)}`;

  if (!emailConfigured) {
    console.info(`[Folio Auth Recovery] ${params.kind} for ${email} (valid 15m): ${actionUrl}`);
  }

  await sendTransactionalEmailOrLog(prisma, {
    workspaceId: 'default',
    eventType: 'auth.recovery',
    toEmail: email,
    subject:
      params.kind === 'magic_link'
        ? 'Your single-use Folio sign-in link (valid for 15 minutes)'
        : 'Reset your Folio password (valid for 15 minutes)',
    textBody:
      params.kind === 'magic_link'
        ? `Click below to sign in to Folio. This single-use link expires in 15 minutes:\n\n${actionUrl}`
        : `Click below to choose a new Folio password. This single-use link expires in 15 minutes:\n\n${actionUrl}`,
  });

  // Security gate: ONLY expose the local-dev outbox viewer on strict loopback localhost
  // (no X-Forwarded-For proxy header) OR for brand-new dev magic-link onboarding (!account)
  // which cannot hijack any existing user account.
  const canExposeLocalDevOutbox =
    !emailConfigured &&
    process.env.NODE_ENV !== 'production' &&
    (Boolean(params.isStrictLocalhost) || (params.kind === 'magic_link' && !account));

  return {
    ok: true,
    emailConfigured,
    message: genericMessage,
    ...(canExposeLocalDevOutbox
      ? {
          localDevOutbox: {
            kind: params.kind,
            token: rawToken,
            actionUrl,
            expiresInMinutes: 15,
          },
        }
      : {}),
  };
}

export async function verifyAndConsumeMagicLink(
  prisma: PrismaClient,
  params: { token: string; userAgent: string }
): Promise<
  | { ok: true; user: AuthUserProfile; sessionToken: string; expiresAt: string }
  | { ok: false; status: number; error: string }
> {
  const rawToken = (params.token || '').trim();
  if (!rawToken.startsWith('fl_rec_')) {
    return { ok: false, status: 400, error: 'Invalid sign-in link.' };
  }

  const tokenHash = sha256Hex(rawToken);
  const record = await prisma.authRecoveryToken.findUnique({ where: { tokenHash } });
  if (!record || record.kind !== 'magic_link' || record.consumedAt) {
    return { ok: false, status: 401, error: 'This sign-in link has already been used or is invalid.' };
  }
  if (record.expiresAt.getTime() < Date.now()) {
    return { ok: false, status: 401, error: 'This sign-in link has expired. Request a fresh one.' };
  }

  await prisma.authRecoveryToken.update({
    where: { id: record.id },
    data: { consumedAt: new Date() },
  });

  let account = await prisma.userAccount.findUnique({ where: { email: record.email } });
  const now = new Date();
  if (!account) {
    const totalAccounts = await prisma.userAccount.count();
    const role = totalAccounts === 0 ? 'owner' : 'member';
    const randomPw = `MLink_${crypto.randomBytes(32).toString('base64url')}9a`;
    account = await prisma.userAccount.create({
      data: {
        email: record.email,
        displayName: sanitizeDisplayName(record.email.split('@')[0] || 'Workspace Member'),
        passwordHash: hashPasscodeScrypt(randomPw),
        role,
        avatarColor: pickAvatarColor(record.email),
        lastLoginAt: now,
      },
    });
  } else {
    account = await prisma.userAccount.update({
      where: { id: account.id },
      data: { lastLoginAt: now },
    });
  }

  const profile = serializeUserAccount(account);
  await ensureDefaultSaasWorkspace(prisma, profile);
  const session = await createUserSession(prisma, account.id, params.userAgent);

  return {
    ok: true,
    user: profile,
    sessionToken: session.token,
    expiresAt: session.expiresAt,
  };
}

export async function verifyAndConsumePasswordReset(
  prisma: PrismaClient,
  params: { token: string; newPassword: string; userAgent: string }
): Promise<
  | { ok: true; user: AuthUserProfile; sessionToken: string; expiresAt: string }
  | { ok: false; status: number; error: string }
> {
  const rawToken = (params.token || '').trim();
  if (!rawToken.startsWith('fl_rec_')) {
    return { ok: false, status: 400, error: 'Invalid password reset token.' };
  }

  const tokenHash = sha256Hex(rawToken);
  const record = await prisma.authRecoveryToken.findUnique({ where: { tokenHash } });
  if (!record || record.kind !== 'password_reset' || record.consumedAt) {
    return {
      ok: false,
      status: 401,
      error: 'This password reset link has already been used or is invalid.',
    };
  }
  if (record.expiresAt.getTime() < Date.now()) {
    return {
      ok: false,
      status: 401,
      error: 'This password reset link has expired. Request a new reset link.',
    };
  }

  const account = await prisma.userAccount.findUnique({ where: { email: record.email } });
  if (!account) {
    return { ok: false, status: 404, error: 'Account not found.' };
  }

  const validated = validateRegistrationInput({
    email: account.email,
    displayName: account.displayName,
    password: params.newPassword,
  });
  if (!validated.ok) {
    return { ok: false, status: 400, error: validated.error };
  }

  const now = new Date();
  // Consume token, update password hash, and revoke ALL prior sessions atomically
  await prisma.$transaction([
    prisma.authRecoveryToken.update({
      where: { id: record.id },
      data: { consumedAt: now },
    }),
    prisma.userAccount.update({
      where: { id: account.id },
      data: {
        passwordHash: hashPasscodeScrypt(params.newPassword),
        lastLoginAt: now,
      },
    }),
    prisma.userSession.updateMany({
      where: { userId: account.id, revoked: false },
      data: { revoked: true },
    }),
  ]);

  const refreshed = await prisma.userAccount.findUniqueOrThrow({ where: { id: account.id } });
  const profile = serializeUserAccount(refreshed);
  await ensureDefaultSaasWorkspace(prisma, profile);
  const session = await createUserSession(prisma, refreshed.id, params.userAgent);

  return {
    ok: true,
    user: profile,
    sessionToken: session.token,
    expiresAt: session.expiresAt,
  };
}
