import type {
  FlowchartBlockConfig,
  FlowchartEdgeSpec,
  FlowchartNodeKind,
  FlowchartNodeSpec,
  NotionPage,
  ProposalCurrencyCode,
  ProposalEstimateBlockConfig,
  ProposalLineItemSpec,
  ProposalSignatureReceipt,
} from '../types/notion';
import { containsUnsafeScheme, sanitizePlainInput } from './saasSuiteEngine';

// ============================================================================
// 1. Interactive Proposals, Estimates & Immutable Sign-Off Math Engine
// ============================================================================

export const SUPPORTED_PROPOSAL_CURRENCIES: readonly ProposalCurrencyCode[] = [
  'USD',
  'EUR',
  'GBP',
  'CAD',
  'AUD',
] as const;

const CURRENCY_SYMBOLS: Record<ProposalCurrencyCode, string> = {
  USD: '$',
  EUR: '€',
  GBP: '£',
  CAD: 'CA$',
  AUD: 'A$',
};

export function formatProposalMoney(
  amount: number,
  currency: ProposalCurrencyCode = 'USD'
): string {
  const safeAmount = Number.isFinite(amount) ? amount : 0;
  const symbol = CURRENCY_SYMBOLS[currency] || '$';
  const sign = safeAmount < 0 ? '-' : '';
  const absFixed = Math.abs(safeAmount).toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
  return `${sign}${symbol}${absFixed}`;
}

export function roundMoneyCents(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

export interface ProposalComputedTotals {
  coreSubtotal: number;
  selectedAddOnsSubtotal: number;
  subtotalBeforeDiscount: number;
  discountAmount: number;
  taxableSubtotal: number;
  taxAmount: number;
  grandTotal: number;
  includedItemIds: string[];
  selectedOptionalIds: string[];
}

export function computeProposalTotals(params: {
  lineItems: ProposalLineItemSpec[];
  selectedOptionalIds?: Iterable<string> | null;
  discountPercent?: number;
  taxPercent?: number;
}): ProposalComputedTotals {
  const items = Array.isArray(params.lineItems) ? params.lineItems : [];
  const explicitSet = params.selectedOptionalIds ? new Set(params.selectedOptionalIds) : null;

  let coreSubtotal = 0;
  let selectedAddOnsSubtotal = 0;
  const includedItemIds: string[] = [];
  const selectedOptionalIds: string[] = [];

  for (const item of items) {
    if (!item) continue;
    const qty = Math.max(0, Math.min(100_000, Number(item.quantity) || 0));
    const unitPrice = Math.max(0, Math.min(10_000_000, Number(item.unitPrice) || 0));
    const rowTotal = roundMoneyCents(qty * unitPrice);

    if (!item.optional) {
      coreSubtotal = roundMoneyCents(coreSubtotal + rowTotal);
      includedItemIds.push(item.id);
    } else {
      const isSelected = explicitSet ? explicitSet.has(item.id) : Boolean(item.selectedByDefault);
      if (isSelected) {
        selectedAddOnsSubtotal = roundMoneyCents(selectedAddOnsSubtotal + rowTotal);
        includedItemIds.push(item.id);
        selectedOptionalIds.push(item.id);
      }
    }
  }

  const subtotalBeforeDiscount = roundMoneyCents(coreSubtotal + selectedAddOnsSubtotal);
  const clampedDiscountPct = Math.max(0, Math.min(100, Number(params.discountPercent) || 0));
  const clampedTaxPct = Math.max(0, Math.min(100, Number(params.taxPercent) || 0));

  const discountAmount = roundMoneyCents(subtotalBeforeDiscount * (clampedDiscountPct / 100));
  const taxableSubtotal = roundMoneyCents(Math.max(0, subtotalBeforeDiscount - discountAmount));
  const taxAmount = roundMoneyCents(taxableSubtotal * (clampedTaxPct / 100));
  const grandTotal = roundMoneyCents(taxableSubtotal + taxAmount);

  return {
    coreSubtotal,
    selectedAddOnsSubtotal,
    subtotalBeforeDiscount,
    discountAmount,
    taxableSubtotal,
    taxAmount,
    grandTotal,
    includedItemIds,
    selectedOptionalIds,
  };
}

export function createDefaultProposalEstimateConfig(
  overrides?: Partial<ProposalEstimateBlockConfig>
): ProposalEstimateBlockConfig {
  const validDate = new Date(Date.now() + 14 * 86_400_000).toISOString().slice(0, 10);
  return {
    title: 'Phase 1 Strategy & Implementation Proposal',
    clientName: 'Northstar Studio',
    clientOrganization: 'Northstar Partners',
    currency: 'USD',
    validUntilDate: validDate,
    scopeSummary:
      'Deliver discovery architecture, core implementation milestones, and verified launch handoff on an agreed fixed schedule.',
    lineItems: [
      {
        id: 'li_discovery',
        description: 'Discovery, Scope Alignment & System Blueprint',
        quantity: 1,
        unitPrice: 1200,
        optional: false,
        selectedByDefault: true,
      },
      {
        id: 'li_delivery',
        description: 'Core Build, Quality Verification & Handoff',
        quantity: 1,
        unitPrice: 2800,
        optional: false,
        selectedByDefault: true,
      },
      {
        id: 'li_addon_retainer',
        description: '30-Day Post-Launch Priority Support & Tuning',
        quantity: 1,
        unitPrice: 650,
        optional: true,
        selectedByDefault: false,
      },
    ],
    discountPercent: 0,
    taxPercent: 0,
    linkedProjectId: null,
    publishedToken: null,
    status: 'draft',
    signatureReceipt: null,
    ...overrides,
  };
}

export function sanitizeProposalConfigInput(
  raw: Record<string, unknown>
):
  | { ok: true; config: Omit<ProposalEstimateBlockConfig, 'publishedToken' | 'status' | 'signatureReceipt'> }
  | { ok: false; error: string } {
  const rawTitle = typeof raw.title === 'string' ? raw.title : '';
  const rawClient = typeof raw.clientName === 'string' ? raw.clientName : '';
  const rawScope = typeof raw.scopeSummary === 'string' ? raw.scopeSummary : '';

  if (
    containsUnsafeScheme(rawTitle) ||
    containsUnsafeScheme(rawClient) ||
    containsUnsafeScheme(rawScope)
  ) {
    return { ok: false, error: 'Proposal fields cannot contain scripts or unsafe link schemes.' };
  }

  const title = sanitizePlainInput(rawTitle, 140);
  if (title.length < 2) {
    return { ok: false, error: 'Proposal title is required.' };
  }

  const clientName = sanitizePlainInput(rawClient, 120) || 'Valued Client';
  const clientOrganization = sanitizePlainInput(raw.clientOrganization, 120);
  const rawCurrency = typeof raw.currency === 'string' ? raw.currency.toUpperCase() : 'USD';
  const currency: ProposalCurrencyCode = (
    SUPPORTED_PROPOSAL_CURRENCIES as readonly string[]
  ).includes(rawCurrency)
    ? (rawCurrency as ProposalCurrencyCode)
    : 'USD';

  const rawValidDate = typeof raw.validUntilDate === 'string' ? raw.validUntilDate.trim() : '';
  const validUntilDate = /^\d{4}-\d{2}-\d{2}$/.test(rawValidDate)
    ? rawValidDate
    : new Date(Date.now() + 14 * 86_400_000).toISOString().slice(0, 10);

  const scopeSummary =
    sanitizePlainInput(rawScope, 2000) ||
    'Scope items and pricing outlined below for review and sign-off.';

  const rawItems = Array.isArray(raw.lineItems) ? raw.lineItems : [];
  const lineItems: ProposalLineItemSpec[] = [];

  for (let i = 0; i < Math.min(rawItems.length, 40); i += 1) {
    const entry = rawItems[i];
    if (!entry || typeof entry !== 'object') continue;
    const rec = entry as Record<string, unknown>;
    if (typeof rec.description === 'string' && containsUnsafeScheme(rec.description)) {
      return { ok: false, error: 'Line item description contains unsupported script content.' };
    }
    const description = sanitizePlainInput(rec.description, 220);
    if (!description) continue;
    const quantity = Math.max(0, Math.min(100_000, Number(rec.quantity) || 0));
    const unitPrice = roundMoneyCents(Math.max(0, Math.min(10_000_000, Number(rec.unitPrice) || 0)));
    if (quantity <= 0) continue;
    lineItems.push({
      id: sanitizePlainInput(rec.id, 64) || `li_${i + 1}`,
      description,
      quantity,
      unitPrice,
      optional: Boolean(rec.optional),
      selectedByDefault: rec.optional ? Boolean(rec.selectedByDefault) : true,
    });
  }

  if (lineItems.length === 0) {
    return { ok: false, error: 'Add at least one line item with a positive quantity before publishing.' };
  }

  const discountPercent = roundMoneyCents(
    Math.max(0, Math.min(100, Number(raw.discountPercent) || 0))
  );
  const taxPercent = roundMoneyCents(Math.max(0, Math.min(100, Number(raw.taxPercent) || 0)));
  const linkedProjectId =
    typeof raw.linkedProjectId === 'string' && raw.linkedProjectId.trim()
      ? sanitizePlainInput(raw.linkedProjectId, 120)
      : null;

  return {
    ok: true,
    config: {
      title,
      clientName,
      clientOrganization: clientOrganization || undefined,
      currency,
      validUntilDate,
      scopeSummary,
      lineItems,
      discountPercent,
      taxPercent,
      linkedProjectId,
    },
  };
}

export function validateGuestProposalSignInput(params: {
  rawBody: Record<string, unknown>;
  lineItems: ProposalLineItemSpec[];
  discountPercent: number;
  taxPercent: number;
  signedAtIso?: string;
}): { ok: true; receipt: ProposalSignatureReceipt } | { ok: false; error: string } {
  const rawName = typeof params.rawBody.signerName === 'string' ? params.rawBody.signerName : '';
  const rawEmail = typeof params.rawBody.signerEmail === 'string' ? params.rawBody.signerEmail : '';
  const rawNote = typeof params.rawBody.clientNote === 'string' ? params.rawBody.clientNote : '';

  if (
    containsUnsafeScheme(rawName) ||
    containsUnsafeScheme(rawEmail) ||
    containsUnsafeScheme(rawNote)
  ) {
    return { ok: false, error: 'Sign-off fields cannot contain scripts or unsafe link schemes.' };
  }

  const signerName = sanitizePlainInput(rawName, 120);
  if (signerName.length < 2) {
    return { ok: false, error: 'Please type your full name to sign and accept this proposal.' };
  }

  const signerEmail = sanitizePlainInput(rawEmail, 160);
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(signerEmail)) {
    return { ok: false, error: 'Please enter a valid email address for your signed receipt.' };
  }

  const allowedOptionalIds = new Set(
    params.lineItems.filter((item) => item.optional).map((item) => item.id)
  );
  const rawSelected = Array.isArray(params.rawBody.selectedAddOnIds)
    ? params.rawBody.selectedAddOnIds
    : null;
  const validatedAddOnIds = rawSelected
    ? rawSelected
        .map((id) => sanitizePlainInput(id, 64))
        .filter((id) => allowedOptionalIds.has(id))
    : params.lineItems
        .filter((item) => item.optional && item.selectedByDefault)
        .map((item) => item.id);

  // Recompute accepted total strictly on the server/validator — never trust a guest-supplied total
  const totals = computeProposalTotals({
    lineItems: params.lineItems,
    selectedOptionalIds: validatedAddOnIds,
    discountPercent: params.discountPercent,
    taxPercent: params.taxPercent,
  });

  const clientNote = sanitizePlainInput(rawNote, 800);

  return {
    ok: true,
    receipt: {
      signerName,
      signerEmail,
      signedAtIso: params.signedAtIso || new Date().toISOString(),
      acceptedTotal: totals.grandTotal,
      selectedAddOnIds: totals.selectedOptionalIds,
      clientNote: clientNote || undefined,
    },
  };
}

// ============================================================================
// 2. 1-Click Clean Project Client Portal Sanitization & Milestone Engine
// ============================================================================

export type ClientPortalMilestoneStatus = 'completed' | 'in_progress' | 'awaiting_approval' | 'upcoming';

export interface ClientPortalMilestoneItem {
  id: string;
  title: string;
  status: ClientPortalMilestoneStatus;
  dueLabel?: string;
  requiresApproval: boolean;
  approvedAtIso?: string | null;
  approvedBy?: string | null;
}

export interface ClientPortalWalkthroughEmbed {
  id: string;
  title: string;
  mediaUrl: string;
  mediaKind: 'video' | 'audio';
  caption?: string;
}

export interface ClientPortalGuestFeedbackItem {
  id: string;
  kind: 'approve_milestone' | 'ask_question';
  milestoneId?: string | null;
  milestoneTitle?: string | null;
  authorName: string;
  authorEmail: string;
  message: string;
  createdAtIso: string;
}

export interface SanitizedClientPortalSnapshot {
  projectId: string;
  clientTitle: string;
  clientName: string;
  welcomeNote: string;
  statusHeadline: string;
  milestones: ClientPortalMilestoneItem[];
  walkthroughs: ClientPortalWalkthroughEmbed[];
}

const SAFE_PORTAL_MEDIA_URL_RE = /^\/api\/walkthroughs\/media\/clip_[a-zA-Z0-9_-]{8,40}\.(webm|wav)$/;

export function isSafePortalMediaUrl(rawUrl: string): boolean {
  const trimmed = rawUrl.trim();
  if (!trimmed || containsUnsafeScheme(trimmed)) return false;
  if (SAFE_PORTAL_MEDIA_URL_RE.test(trimmed)) return true;
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

/**
 * Extracts a clean, guest-safe starter portal draft from a Folio Project page,
 * stripping internal blocker notes, agent metadata, and private pages.
 */
export function buildClientPortalDraftFromProject(projectPage: NotionPage): SanitizedClientPortalSnapshot {
  const blocks = Object.values(projectPage.blocks || {})
    .filter((b) => b && !b.deleted)
    .sort((a, b) => a.order.localeCompare(b.order));

  const milestones: ClientPortalMilestoneItem[] = [];
  const walkthroughs: ClientPortalWalkthroughEmbed[] = [];

  for (const blk of blocks) {
    if (blk.type === 'todo' && blk.content.trim()) {
      const cleanTitle = sanitizePlainInput(blk.content, 160);
      if (!cleanTitle) continue;
      milestones.push({
        id: `ms_${blk.id}`,
        title: cleanTitle,
        status: blk.checked ? 'completed' : milestones.length === 0 ? 'awaiting_approval' : 'in_progress',
        requiresApproval: !blk.checked && milestones.length === 0,
        approvedAtIso: null,
        approvedBy: null,
      });
    } else if (blk.type === 'embed' && blk.embedMeta?.url && isSafePortalMediaUrl(blk.embedMeta.url)) {
      const mediaKind = blk.embedMeta.mediaKind === 'video' ? 'video' : 'audio';
      walkthroughs.push({
        id: `wt_${blk.id}`,
        title: sanitizePlainInput(blk.embedMeta.title || 'Project Walkthrough', 140),
        mediaUrl: blk.embedMeta.url.trim(),
        mediaKind,
        caption: blk.embedMeta.caption ? sanitizePlainInput(blk.embedMeta.caption, 200) : undefined,
      });
    }
  }

  if (milestones.length === 0) {
    milestones.push(
      {
        id: 'ms_kickoff',
        title: 'Kickoff & Scope Alignment',
        status: 'completed',
        requiresApproval: false,
        approvedAtIso: null,
        approvedBy: null,
      },
      {
        id: 'ms_deliverable_1',
        title: `First Deliverable Review — ${sanitizePlainInput(projectPage.title, 80) || 'Project'}`,
        status: 'awaiting_approval',
        requiresApproval: true,
        approvedAtIso: null,
        approvedBy: null,
      },
      {
        id: 'ms_handoff',
        title: 'Final Polish & Launch Handoff',
        status: 'upcoming',
        requiresApproval: true,
        approvedAtIso: null,
        approvedBy: null,
      }
    );
  }

  const rawOutcome =
    typeof projectPage.objectProperties?.outcome === 'string'
      ? projectPage.objectProperties.outcome
      : '';
  const rawStatus =
    typeof projectPage.objectProperties?.status === 'string'
      ? projectPage.objectProperties.status
      : 'On Track';

  return {
    projectId: projectPage.id,
    clientTitle: sanitizePlainInput(projectPage.title, 120) || 'Client Project Portal',
    clientName: 'Client Team',
    welcomeNote:
      sanitizePlainInput(rawOutcome, 360) ||
      'Track milestone progress, watch recorded walkthrough updates, and approve completed deliverables in one calm place.',
    statusHeadline: sanitizePlainInput(rawStatus, 60) || 'On Track',
    milestones: milestones.slice(0, 20),
    walkthroughs: walkthroughs.slice(0, 8),
  };
}

export function sanitizeClientPortalPublishInput(
  raw: Record<string, unknown>
): { ok: true; snapshot: SanitizedClientPortalSnapshot } | { ok: false; error: string } {
  const rawTitle = typeof raw.clientTitle === 'string' ? raw.clientTitle : '';
  const rawWelcome = typeof raw.welcomeNote === 'string' ? raw.welcomeNote : '';
  const rawClientName = typeof raw.clientName === 'string' ? raw.clientName : '';

  if (
    containsUnsafeScheme(rawTitle) ||
    containsUnsafeScheme(rawWelcome) ||
    containsUnsafeScheme(rawClientName)
  ) {
    return { ok: false, error: 'Client portal fields cannot contain scripts or unsafe links.' };
  }

  const projectId = sanitizePlainInput(raw.projectId, 120);
  if (!projectId) {
    return { ok: false, error: 'Linked project identifier is required.' };
  }

  const clientTitle = sanitizePlainInput(rawTitle, 140);
  if (clientTitle.length < 2) {
    return { ok: false, error: 'Portal title is required.' };
  }

  const rawMilestones = Array.isArray(raw.milestones) ? raw.milestones : [];
  const milestones: ClientPortalMilestoneItem[] = [];
  for (let i = 0; i < Math.min(rawMilestones.length, 24); i += 1) {
    const item = rawMilestones[i];
    if (!item || typeof item !== 'object') continue;
    const rec = item as Record<string, unknown>;
    if (typeof rec.title === 'string' && containsUnsafeScheme(rec.title)) {
      return { ok: false, error: 'Milestone title contains unsupported script content.' };
    }
    const title = sanitizePlainInput(rec.title, 180);
    if (!title) continue;
    const stRaw = typeof rec.status === 'string' ? rec.status : 'in_progress';
    const status: ClientPortalMilestoneStatus =
      stRaw === 'completed' ||
      stRaw === 'in_progress' ||
      stRaw === 'awaiting_approval' ||
      stRaw === 'upcoming'
        ? stRaw
        : 'in_progress';
    milestones.push({
      id: sanitizePlainInput(rec.id, 64) || `ms_${i + 1}`,
      title,
      status,
      dueLabel: rec.dueLabel ? sanitizePlainInput(rec.dueLabel, 60) : undefined,
      requiresApproval: Boolean(rec.requiresApproval),
      approvedAtIso:
        typeof rec.approvedAtIso === 'string' ? sanitizePlainInput(rec.approvedAtIso, 40) : null,
      approvedBy:
        typeof rec.approvedBy === 'string' ? sanitizePlainInput(rec.approvedBy, 120) : null,
    });
  }

  if (milestones.length === 0) {
    return { ok: false, error: 'Include at least one client-visible milestone in the portal.' };
  }

  const rawWalkthroughs = Array.isArray(raw.walkthroughs) ? raw.walkthroughs : [];
  const walkthroughs: ClientPortalWalkthroughEmbed[] = [];
  for (let i = 0; i < Math.min(rawWalkthroughs.length, 10); i += 1) {
    const w = rawWalkthroughs[i];
    if (!w || typeof w !== 'object') continue;
    const rec = w as Record<string, unknown>;
    const rawUrl = typeof rec.mediaUrl === 'string' ? rec.mediaUrl.trim() : '';
    if (!isSafePortalMediaUrl(rawUrl)) continue;
    walkthroughs.push({
      id: sanitizePlainInput(rec.id, 64) || `wt_${i + 1}`,
      title: sanitizePlainInput(rec.title, 140) || 'Walkthrough Clip',
      mediaUrl: rawUrl,
      mediaKind: rec.mediaKind === 'video' ? 'video' : 'audio',
      caption: rec.caption ? sanitizePlainInput(rec.caption, 200) : undefined,
    });
  }

  return {
    ok: true,
    snapshot: {
      projectId,
      clientTitle,
      clientName: sanitizePlainInput(rawClientName, 120) || 'Client Team',
      welcomeNote:
        sanitizePlainInput(rawWelcome, 500) ||
        'Review current milestones, shared walkthroughs, and deliverables awaiting your approval.',
      statusHeadline: sanitizePlainInput(raw.statusHeadline, 60) || 'On Track',
      milestones,
      walkthroughs,
    },
  };
}

export function computeClientPortalProgress(milestones: ClientPortalMilestoneItem[]): {
  completedCount: number;
  totalCount: number;
  awaitingApprovalCount: number;
  percentComplete: number;
} {
  const totalCount = milestones.length;
  if (totalCount === 0) {
    return { completedCount: 0, totalCount: 0, awaitingApprovalCount: 0, percentComplete: 0 };
  }
  const completedCount = milestones.filter(
    (m) => m.status === 'completed' || Boolean(m.approvedAtIso)
  ).length;
  const awaitingApprovalCount = milestones.filter(
    (m) => (m.requiresApproval || m.status === 'awaiting_approval') && !m.approvedAtIso && m.status !== 'completed'
  ).length;
  const percentComplete = Math.round((completedCount / totalCount) * 100);
  return {
    completedCount,
    totalCount,
    awaitingApprovalCount,
    percentComplete,
  };
}

export function validateClientPortalGuestResponse(params: {
  rawBody: Record<string, unknown>;
  milestones: ClientPortalMilestoneItem[];
}):
  | {
      ok: true;
      response: {
        kind: 'approve_milestone' | 'ask_question';
        milestoneId: string | null;
        milestoneTitle: string | null;
        authorName: string;
        authorEmail: string;
        message: string;
      };
    }
  | { ok: false; error: string } {
  const rawName = typeof params.rawBody.authorName === 'string' ? params.rawBody.authorName : '';
  const rawEmail = typeof params.rawBody.authorEmail === 'string' ? params.rawBody.authorEmail : '';
  const rawMsg = typeof params.rawBody.message === 'string' ? params.rawBody.message : '';

  if (
    containsUnsafeScheme(rawName) ||
    containsUnsafeScheme(rawEmail) ||
    containsUnsafeScheme(rawMsg)
  ) {
    return { ok: false, error: 'Response cannot contain scripts or unsafe link schemes.' };
  }

  const kind: 'approve_milestone' | 'ask_question' =
    params.rawBody.kind === 'approve_milestone' ? 'approve_milestone' : 'ask_question';

  const authorName = sanitizePlainInput(rawName, 120);
  if (authorName.length < 2) {
    return { ok: false, error: 'Please enter your name.' };
  }

  const authorEmail = sanitizePlainInput(rawEmail, 160);
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(authorEmail)) {
    return { ok: false, error: 'Please enter a valid email address.' };
  }

  if (kind === 'approve_milestone') {
    const milestoneId = sanitizePlainInput(params.rawBody.milestoneId, 64);
    const target = params.milestones.find((m) => m.id === milestoneId);
    if (!target) {
      return { ok: false, error: 'Selected milestone could not be found.' };
    }
    return {
      ok: true,
      response: {
        kind: 'approve_milestone',
        milestoneId: target.id,
        milestoneTitle: target.title,
        authorName,
        authorEmail,
        message: sanitizePlainInput(rawMsg, 600) || `Approved milestone "${target.title}".`,
      },
    };
  }

  const message = sanitizePlainInput(rawMsg, 1200);
  if (message.length < 3) {
    return { ok: false, error: 'Please enter your question or feedback note.' };
  }

  return {
    ok: true,
    response: {
      kind: 'ask_question',
      milestoneId: null,
      milestoneTitle: null,
      authorName,
      authorEmail,
      message,
    },
  };
}

// ============================================================================
// 3. Whimsical-Style Instant Flowchart Shorthand & Deterministic SVG Layout
// ============================================================================

function inferNodeKindFromRawToken(rawToken: string, isFirst: boolean, isLast: boolean): {
  label: string;
  kind: FlowchartNodeKind;
} {
  const trimmed = rawToken.trim();
  // [Decision?] or {Decision?} or trailing '?' => decision diamond/pill
  if (
    (trimmed.startsWith('[') && trimmed.endsWith(']')) ||
    (trimmed.startsWith('{') && trimmed.endsWith('}'))
  ) {
    const inner = sanitizePlainInput(trimmed.slice(1, -1), 80) || 'Decision?';
    return {
      label: inner,
      kind: inner.endsWith('?') || trimmed.startsWith('{') ? 'decision' : 'step',
    };
  }
  if (trimmed.startsWith('(') && trimmed.endsWith(')')) {
    const inner = sanitizePlainInput(trimmed.slice(1, -1), 80) || 'Step';
    return {
      label: inner,
      kind: isFirst ? 'start' : isLast ? 'outcome' : 'step',
    };
  }
  const clean = sanitizePlainInput(trimmed, 80) || 'Step';
  if (clean.endsWith('?')) {
    return { label: clean, kind: 'decision' };
  }
  if (isFirst) return { label: clean, kind: 'start' };
  if (isLast) return { label: clean, kind: 'outcome' };
  return { label: clean, kind: 'step' };
}

/**
 * Parses clean human shorthand into a structured node + edge graph in 0ms:
 * Examples:
 *   Lead Form -> Discovery Call -> Signed Estimate -> Project Kickoff
 *   Discovery Call -> [Scope Approved?]
 *   [Scope Approved?] -> Yes: Project Kickoff
 *   [Scope Approved?] -> No: Revise Estimate
 */
export function parseFlowchartShorthand(shorthand: string): {
  nodes: FlowchartNodeSpec[];
  edges: FlowchartEdgeSpec[];
} {
  const lines = (shorthand || '')
    .replace(/\r\n/g, '\n')
    .split(/(?:\n|;)+/)
    .map((line) => line.trim())
    .filter(Boolean);

  const nodesByKey = new Map<string, FlowchartNodeSpec>();
  const edges: FlowchartEdgeSpec[] = [];
  const seenEdges = new Set<string>();

  const getOrCreateNode = (rawToken: string, isFirst: boolean, isLast: boolean): FlowchartNodeSpec => {
    const inferred = inferNodeKindFromRawToken(rawToken, isFirst, isLast);
    const normKey = inferred.label.toLowerCase();
    const existing = nodesByKey.get(normKey);
    if (existing) {
      if (inferred.kind === 'decision' && existing.kind !== 'decision') {
        existing.kind = 'decision';
      }
      return existing;
    }
    const created: FlowchartNodeSpec = {
      id: `fn_${nodesByKey.size + 1}`,
      label: inferred.label,
      kind: inferred.kind,
    };
    nodesByKey.set(normKey, created);
    return created;
  };

  for (const line of lines) {
    const segments = line
      .split(/\s*(?:->|→|=>)\s*/)
      .map((s) => s.trim())
      .filter(Boolean);

    if (segments.length === 1) {
      getOrCreateNode(segments[0], nodesByKey.size === 0, false);
      continue;
    }

    let prevNode: FlowchartNodeSpec | null = null;
    for (let idx = 0; idx < segments.length; idx += 1) {
      const seg = segments[idx];
      let edgeLabel: string | undefined;
      let nodeToken = seg;

      // Support labeled transitions: `A -> Yes: B` or `A -> Approved | B`
      if (idx > 0) {
        const colonMatch = /^([^:[\]{}()]{1,24}):\s+(.+)$/.exec(seg);
        if (colonMatch) {
          edgeLabel = sanitizePlainInput(colonMatch[1], 24);
          nodeToken = colonMatch[2].trim();
        }
      }

      const currentNode = getOrCreateNode(
        nodeToken,
        nodesByKey.size === 0 && idx === 0,
        idx === segments.length - 1 && lines.length === 1
      );

      if (prevNode && prevNode.id !== currentNode.id) {
        const edgeKey = `${prevNode.id}->${currentNode.id}:${edgeLabel || ''}`;
        if (!seenEdges.has(edgeKey)) {
          seenEdges.add(edgeKey);
          edges.push({
            id: `fe_${edges.length + 1}`,
            fromId: prevNode.id,
            toId: currentNode.id,
            label: edgeLabel || undefined,
          });
        }
      }
      prevNode = currentNode;
    }
  }

  const nodeList = Array.from(nodesByKey.values()).slice(0, 28);
  // Upgrade terminal leaf nodes to 'outcome' if they aren't decisions or start
  const outgoingCounts = new Map<string, number>();
  for (const edge of edges) {
    outgoingCounts.set(edge.fromId, (outgoingCounts.get(edge.fromId) || 0) + 1);
  }
  for (let i = 0; i < nodeList.length; i += 1) {
    const node = nodeList[i];
    if (i === 0 && node.kind === 'step') {
      node.kind = 'start';
    } else if (
      i > 0 &&
      node.kind === 'step' &&
      (outgoingCounts.get(node.id) || 0) === 0 &&
      edges.some((e) => e.toId === node.id)
    ) {
      node.kind = 'outcome';
    }
  }

  return {
    nodes: nodeList,
    edges: edges.filter(
      (e) => nodeList.some((n) => n.id === e.fromId) && nodeList.some((n) => n.id === e.toId)
    ),
  };
}

export function serializeFlowchartToShorthand(
  nodes: FlowchartNodeSpec[],
  edges: FlowchartEdgeSpec[]
): string {
  const nodeMap = new Map(nodes.map((n) => [n.id, n]));
  const formatNode = (n: FlowchartNodeSpec): string =>
    n.kind === 'decision' ? `[${n.label.endsWith('?') ? n.label : `${n.label}?`}]` : n.label;

  if (edges.length === 0) {
    return nodes.map(formatNode).join(' -> ');
  }

  const lines: string[] = [];
  for (const edge of edges) {
    const from = nodeMap.get(edge.fromId);
    const to = nodeMap.get(edge.toId);
    if (!from || !to) continue;
    const rightSide = edge.label ? `${edge.label}: ${formatNode(to)}` : formatNode(to);
    lines.push(`${formatNode(from)} -> ${rightSide}`);
  }
  return lines.join('\n');
}

export function createDefaultFlowchartConfig(
  overrides?: Partial<FlowchartBlockConfig>
): FlowchartBlockConfig {
  const shorthand =
    overrides?.shorthand ||
    [
      'Client Inquiry -> Discovery Call -> [Estimate Approved?]',
      '[Estimate Approved?] -> Yes: Kickoff & Client Portal',
      '[Estimate Approved?] -> Revise: Adjust Scope Add-Ons',
    ].join('\n');
  const parsed = parseFlowchartShorthand(shorthand);
  return {
    title: 'Client Intake to Delivery Flow',
    direction: 'LR',
    shorthand,
    nodes: parsed.nodes,
    edges: parsed.edges,
    ...overrides,
  };
}

export interface PositionedFlowchartNode extends FlowchartNodeSpec {
  rank: number;
  lane: number;
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface PositionedFlowchartEdge extends FlowchartEdgeSpec {
  pathD: string;
  labelX: number;
  labelY: number;
}

export interface FlowchartSvgLayout {
  width: number;
  height: number;
  nodes: PositionedFlowchartNode[];
  edges: PositionedFlowchartEdge[];
}

export function computeFlowchartSvgLayout(
  nodes: FlowchartNodeSpec[],
  edges: FlowchartEdgeSpec[],
  direction: 'LR' | 'TB' = 'LR'
): FlowchartSvgLayout {
  if (!nodes || nodes.length === 0) {
    return { width: 520, height: 160, nodes: [], edges: [] };
  }

  const nodeIds = new Set(nodes.map((n) => n.id));
  const validEdges = (edges || []).filter((e) => nodeIds.has(e.fromId) && nodeIds.has(e.toId));

  // Compute longest-path DAG rank with cycle guard
  const incomingCount = new Map<string, number>();
  const adj = new Map<string, string[]>();
  for (const n of nodes) {
    incomingCount.set(n.id, 0);
    adj.set(n.id, []);
  }
  for (const e of validEdges) {
    adj.get(e.fromId)?.push(e.toId);
    incomingCount.set(e.toId, (incomingCount.get(e.toId) || 0) + 1);
  }

  const ranks = new Map<string, number>();
  const roots = nodes.filter((n) => (incomingCount.get(n.id) || 0) === 0);
  const queue: Array<{ id: string; rank: number }> =
    roots.length > 0
      ? roots.map((r) => ({ id: r.id, rank: 0 }))
      : [{ id: nodes[0].id, rank: 0 }];

  const maxRankCap = nodes.length;
  while (queue.length > 0) {
    const curr = queue.shift()!;
    const existing = ranks.get(curr.id);
    if (existing !== undefined && existing >= curr.rank) continue;
    ranks.set(curr.id, curr.rank);
    if (curr.rank >= maxRankCap) continue;
    for (const nextId of adj.get(curr.id) || []) {
      if (nextId === curr.id) continue;
      queue.push({ id: nextId, rank: curr.rank + 1 });
    }
  }

  for (let i = 0; i < nodes.length; i += 1) {
    if (!ranks.has(nodes[i].id)) {
      ranks.set(nodes[i].id, i);
    }
  }

  const byRank = new Map<number, FlowchartNodeSpec[]>();
  let maxRank = 0;
  for (const n of nodes) {
    const r = ranks.get(n.id) ?? 0;
    if (r > maxRank) maxRank = r;
    const arr = byRank.get(r) || [];
    arr.push(n);
    byRank.set(r, arr);
  }

  let maxLaneCount = 1;
  for (const arr of byRank.values()) {
    if (arr.length > maxLaneCount) maxLaneCount = arr.length;
  }

  const nodeW = 176;
  const nodeH = 54;
  const gapMain = direction === 'LR' ? 76 : 64;
  const gapCross = direction === 'LR' ? 36 : 42;
  const padX = 32;
  const padY = 32;

  const totalMainSpan =
    direction === 'LR'
      ? (maxRank + 1) * nodeW + maxRank * gapMain + padX * 2
      : (maxRank + 1) * nodeH + maxRank * gapMain + padY * 2;
  const totalCrossSpan =
    direction === 'LR'
      ? maxLaneCount * nodeH + Math.max(0, maxLaneCount - 1) * gapCross + padY * 2
      : maxLaneCount * nodeW + Math.max(0, maxLaneCount - 1) * gapCross + padX * 2;

  const svgWidth = direction === 'LR' ? Math.max(520, totalMainSpan) : Math.max(420, totalCrossSpan);
  const svgHeight = direction === 'LR' ? Math.max(160, totalCrossSpan) : Math.max(220, totalMainSpan);

  const positionedNodes: PositionedFlowchartNode[] = [];
  const posById = new Map<string, PositionedFlowchartNode>();

  for (let r = 0; r <= maxRank; r += 1) {
    const group = byRank.get(r) || [];
    if (group.length === 0) continue;

    if (direction === 'LR') {
      const groupHeight = group.length * nodeH + (group.length - 1) * gapCross;
      const startY = Math.round((svgHeight - groupHeight) / 2);
      const x = padX + r * (nodeW + gapMain);
      group.forEach((n, lane) => {
        const y = startY + lane * (nodeH + gapCross);
        const p: PositionedFlowchartNode = {
          ...n,
          rank: r,
          lane,
          x,
          y,
          width: nodeW,
          height: nodeH,
        };
        positionedNodes.push(p);
        posById.set(n.id, p);
      });
    } else {
      const groupWidth = group.length * nodeW + (group.length - 1) * gapCross;
      const startX = Math.round((svgWidth - groupWidth) / 2);
      const y = padY + r * (nodeH + gapMain);
      group.forEach((n, lane) => {
        const x = startX + lane * (nodeW + gapCross);
        const p: PositionedFlowchartNode = {
          ...n,
          rank: r,
          lane,
          x,
          y,
          width: nodeW,
          height: nodeH,
        };
        positionedNodes.push(p);
        posById.set(n.id, p);
      });
    }
  }

  const positionedEdges: PositionedFlowchartEdge[] = validEdges
    .map((edge): PositionedFlowchartEdge | null => {
      const from = posById.get(edge.fromId);
      const to = posById.get(edge.toId);
      if (!from || !to) return null;

      if (direction === 'LR') {
        const startX = from.x + from.width;
        const startY = from.y + from.height / 2;
        const endX = to.x;
        const endY = to.y + to.height / 2;
        const midX = Math.round((startX + endX) / 2);
        const pathD =
          endX >= startX
            ? `M ${startX} ${startY} C ${midX} ${startY}, ${midX} ${endY}, ${endX} ${endY}`
            : `M ${startX} ${startY} C ${startX + 48} ${startY - 42}, ${endX - 48} ${endY - 42}, ${endX} ${endY}`;
        return {
          ...edge,
          pathD,
          labelX: midX,
          labelY: Math.round((startY + endY) / 2) - 8,
        };
      }

      const startX = from.x + from.width / 2;
      const startY = from.y + from.height;
      const endX = to.x + to.width / 2;
      const endY = to.y;
      const midY = Math.round((startY + endY) / 2);
      const pathD =
        endY >= startY
          ? `M ${startX} ${startY} C ${startX} ${midY}, ${endX} ${midY}, ${endX} ${endY}`
          : `M ${startX} ${startY} C ${startX + 56} ${startY + 36}, ${endX + 56} ${endY - 36}, ${endX} ${endY}`;
      return {
        ...edge,
        pathD,
        labelX: Math.round((startX + endX) / 2) + 12,
        labelY: midY,
      };
    })
    .filter((e): e is PositionedFlowchartEdge => e !== null);

  return {
    width: svgWidth,
    height: svgHeight,
    nodes: positionedNodes,
    edges: positionedEdges,
  };
}

export function normalizeGeneratedFlowchartPayload(
  raw: Record<string, unknown>,
  fallbackDirection: 'LR' | 'TB' = 'LR'
): {
  title: string;
  direction: 'LR' | 'TB';
  nodes: FlowchartNodeSpec[];
  edges: FlowchartEdgeSpec[];
  shorthand: string;
} | null {
  const rawNodes = Array.isArray(raw.nodes) ? raw.nodes : [];
  const rawEdges = Array.isArray(raw.edges) ? raw.edges : [];
  const nodes: FlowchartNodeSpec[] = [];
  const validNodeIds = new Set<string>();

  for (let i = 0; i < Math.min(rawNodes.length, 20); i += 1) {
    const item = rawNodes[i];
    if (!item || typeof item !== 'object') continue;
    const rec = item as Record<string, unknown>;
    const label = sanitizePlainInput(rec.label, 72);
    if (!label) continue;
    const id = sanitizePlainInput(rec.id, 40) || `fn_${i + 1}`;
    if (validNodeIds.has(id)) continue;
    const kRaw = typeof rec.kind === 'string' ? rec.kind.toLowerCase() : 'step';
    const kind: FlowchartNodeKind =
      kRaw === 'start' || kRaw === 'step' || kRaw === 'decision' || kRaw === 'outcome'
        ? kRaw
        : 'step';
    validNodeIds.add(id);
    nodes.push({ id, label, kind });
  }

  if (nodes.length < 2) return null;

  const edges: FlowchartEdgeSpec[] = [];
  for (let i = 0; i < Math.min(rawEdges.length, 28); i += 1) {
    const item = rawEdges[i];
    if (!item || typeof item !== 'object') continue;
    const rec = item as Record<string, unknown>;
    const fromId = sanitizePlainInput(rec.fromId, 40);
    const toId = sanitizePlainInput(rec.toId, 40);
    if (!validNodeIds.has(fromId) || !validNodeIds.has(toId) || fromId === toId) continue;
    const label = rec.label ? sanitizePlainInput(rec.label, 24) : undefined;
    edges.push({
      id: `fe_${edges.length + 1}`,
      fromId,
      toId,
      label: label || undefined,
    });
  }

  // Ensure connected chain if model omitted edges
  if (edges.length === 0) {
    for (let i = 0; i < nodes.length - 1; i += 1) {
      edges.push({
        id: `fe_${i + 1}`,
        fromId: nodes[i].id,
        toId: nodes[i + 1].id,
      });
    }
  }

  const direction: 'LR' | 'TB' =
    raw.direction === 'TB' || raw.direction === 'LR' ? raw.direction : fallbackDirection;
  const title = sanitizePlainInput(raw.title, 100) || 'Generated Process Flow';
  const shorthand = serializeFlowchartToShorthand(nodes, edges);

  return {
    title,
    direction,
    nodes,
    edges,
    shorthand,
  };
}
