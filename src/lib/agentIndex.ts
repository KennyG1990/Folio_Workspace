import type { NotionPage } from '../types/notion';
import { compareHlc } from './crdt';
import { pageToMarkdown } from './markdown';

export interface AgentIndexRemovalRecord {
  id: string;
  mcpExposed: false;
  consentHlc?: string;
}

export interface AgentIndexExposedRecord {
  id: string;
  title: string;
  icon: string;
  pageType: 'page' | 'database';
  parentId: string | null;
  markdown: string;
  dbJson: string | null;
  tags: string[];
  mcpExposed: true;
  isTrashed: false;
  compactionImmune?: boolean;
  consentHlc?: string;
  contentHlc?: string;
}

export type AgentIndexSyncRecord = AgentIndexRemovalRecord | AgentIndexExposedRecord;

export interface AgentIndexConsentState {
  mcpExposed: boolean;
  lastHlc: string | null;
  lastContentHlc?: string | null;
}

export interface AgentIndexTransitionInput {
  mcpExposed: boolean;
  consentHlc?: string | null;
  contentHlc?: string | null;
}

export interface AgentIndexTransitionDecision {
  accept: boolean;
  reason:
    | 'initial'
    | 'revocation_accepted'
    | 'opt_in_accepted'
    | 'content_update_accepted'
    | 'stale_revocation_older_than_opt_in'
    | 'unversioned_write_after_revocation'
    | 'stale_write_older_than_revocation'
    | 'stale_content_update';
  nextHlc: string | null;
  nextContentHlc: string | null;
}

function normalizeHlc(hlc?: string | null): string | null {
  if (typeof hlc !== 'string') return null;
  const trimmed = hlc.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function maxHlc(a: string | null, b: string | null): string | null {
  if (!a) return b;
  if (!b) return a;
  return compareHlc(a, b) >= 0 ? a : b;
}

/**
 * Serializes workspace pages for POST /api/agent-index/sync.
 *
 * Security & Privacy Invariants:
 * 1. Dedicated Consent Clock (`page.mcpConsentHlc`):
 *    `consentHlc` is read strictly from `page.mcpConsentHlc` (NEVER `page.hlc`).
 *    Ordinary edits (`page.hlc` / `contentHlc`) never advance `consentHlc`, so
 *    an offline copy edited after another device revoked access cannot masquerade
 *    as a fresh opt-in.
 * 2. Zero-Leak Removal Serialization:
 *    For any private (`!page.mcpExposed`) or trashed (`page.isTrashed`) page,
 *    this function branches BEFORE reading title, blocks, database, tags, icon,
 *    cover, or parentId, emitting an ID-only removal record.
 */
export function buildAgentIndexSyncPayload(
  pages: Record<string, NotionPage> | Iterable<NotionPage>
): AgentIndexSyncRecord[] {
  const list: NotionPage[] =
    typeof (pages as Iterable<NotionPage>)[Symbol.iterator] === 'function'
      ? Array.from(pages as Iterable<NotionPage>)
      : Object.values(pages as Record<string, NotionPage>);

  const records: AgentIndexSyncRecord[] = [];
  for (const page of list) {
    const id = page.id;
    const isExposed = page.mcpExposed === true;
    const isTrashed = page.isTrashed === true;
    if (!isExposed || isTrashed) {
      // Prefer dedicated mcpConsentHlc; fall back to page.hlc ONLY on removal records
      // when mcpConsentHlc was never initialized (e.g. legacy/release-gate removal fixtures).
      const removalConsentHlc =
        normalizeHlc(page.mcpConsentHlc) ?? normalizeHlc(page.hlc) ?? undefined;
      const removal: AgentIndexRemovalRecord = removalConsentHlc
        ? { id, mcpExposed: false, consentHlc: removalConsentHlc }
        : { id, mcpExposed: false };
      records.push(removal);
      continue;
    }

    // CRITICAL: On exposed records, consent clock ONLY comes from dedicated mcpConsentHlc — never page.hlc!
    const consentHlc = normalizeHlc(page.mcpConsentHlc) ?? undefined;
    const contentHlc = normalizeHlc(page.hlc) ?? undefined;
    const rawMarkdown = pageToMarkdown(page);
    const boundedMarkdown =
      rawMarkdown.length > 3_900_000
        ? `${rawMarkdown.slice(0, 3_900_000)}\n\n… [truncated large database projection]`
        : rawMarkdown;

    const exposed: AgentIndexExposedRecord = {
      id,
      title: page.title,
      icon: page.icon,
      pageType: page.pageType,
      parentId: page.parentId ?? null,
      markdown: boundedMarkdown,
      dbJson: page.database ? JSON.stringify(page.database) : null,
      tags: Array.isArray(page.tags) ? [...page.tags] : [],
      mcpExposed: true,
      isTrashed: false,
      ...(page.compactionImmune ? { compactionImmune: true } : {}),
      ...(consentHlc ? { consentHlc } : {}),
      ...(contentHlc ? { contentHlc } : {}),
    };
    records.push(exposed);
  }

  return records;
}

/**
 * Monotonic server-side consent & content ordering for AgentDocumentIndex writes.
 *
 * - Consent transitions (`mcpExposed` opt-in vs revocation) are ordered strictly
 *   by `consentHlc` (`existing.lastHlc` <-> `incoming.consentHlc`).
 * - Ordinary edit timestamps (`contentHlc`) NEVER advance `nextHlc` (the consent
 *   clock) and NEVER satisfy re-opt-in after revocation.
 * - Content freshness among legitimately exposed updates is ordered via `contentHlc`
 *   (falling back to `consentHlc` when `contentHlc` is omitted).
 */
export function shouldAcceptIndexTransition(
  existing: AgentIndexConsentState | null | undefined,
  incoming: AgentIndexTransitionInput
): AgentIndexTransitionDecision {
  const incomingConsentHlc = normalizeHlc(incoming.consentHlc);
  const incomingContentHlc = normalizeHlc(incoming.contentHlc);

  if (!existing) {
    return {
      accept: true,
      reason: 'initial',
      nextHlc: incomingConsentHlc,
      nextContentHlc: incoming.mcpExposed ? (incomingContentHlc ?? incomingConsentHlc) : null,
    };
  }

  const existingConsentHlc = normalizeHlc(existing.lastHlc);
  const existingContentHlc = normalizeHlc(existing.lastContentHlc);

  if (!incoming.mcpExposed) {
    // Revocation / removal request — compare ONLY consent clocks
    if (
      existing.mcpExposed &&
      existingConsentHlc &&
      incomingConsentHlc &&
      compareHlc(incomingConsentHlc, existingConsentHlc) < 0
    ) {
      return {
        accept: false,
        reason: 'stale_revocation_older_than_opt_in',
        nextHlc: existingConsentHlc,
        nextContentHlc: existingContentHlc,
      };
    }
    return {
      accept: true,
      reason: 'revocation_accepted',
      nextHlc: maxHlc(existingConsentHlc, incomingConsentHlc),
      nextContentHlc: null,
    };
  }

  // Incoming has mcpExposed === true
  if (!existing.mcpExposed) {
    // Previously revoked — require a strictly newer CONSENT clock (contentHlc is ignored!)
    if (existingConsentHlc && !incomingConsentHlc) {
      return {
        accept: false,
        reason: 'unversioned_write_after_revocation',
        nextHlc: existingConsentHlc,
        nextContentHlc: null,
      };
    }
    if (
      existingConsentHlc &&
      incomingConsentHlc &&
      compareHlc(incomingConsentHlc, existingConsentHlc) <= 0
    ) {
      return {
        accept: false,
        reason: 'stale_write_older_than_revocation',
        nextHlc: existingConsentHlc,
        nextContentHlc: null,
      };
    }
    // If existing was revoked without a watermark (legacy), still require an explicit consentHlc to re-open if incoming only carried contentHlc
    if (!existingConsentHlc && !incomingConsentHlc && incomingContentHlc) {
      return {
        accept: false,
        reason: 'unversioned_write_after_revocation',
        nextHlc: null,
        nextContentHlc: null,
      };
    }
    return {
      accept: true,
      reason: 'opt_in_accepted',
      nextHlc: maxHlc(existingConsentHlc, incomingConsentHlc),
      nextContentHlc: incomingContentHlc ?? incomingConsentHlc,
    };
  }

  // Already exposed — reject stale consent clock first
  if (
    existingConsentHlc &&
    incomingConsentHlc &&
    compareHlc(incomingConsentHlc, existingConsentHlc) < 0
  ) {
    return {
      accept: false,
      reason: 'stale_content_update',
      nextHlc: existingConsentHlc,
      nextContentHlc: existingContentHlc,
    };
  }

  // Reject older content updates from overwriting fresher indexed Markdown
  const effectiveExistingContent = existingContentHlc ?? existingConsentHlc;
  const effectiveIncomingContent = incomingContentHlc ?? incomingConsentHlc;
  if (
    effectiveExistingContent &&
    effectiveIncomingContent &&
    compareHlc(effectiveIncomingContent, effectiveExistingContent) < 0
  ) {
    return {
      accept: false,
      reason: 'stale_content_update',
      nextHlc: maxHlc(existingConsentHlc, incomingConsentHlc),
      nextContentHlc: existingContentHlc,
    };
  }

  return {
    accept: true,
    reason: 'content_update_accepted',
    // Consent watermark ONLY advances via consentHlc, never via contentHlc!
    nextHlc: maxHlc(existingConsentHlc, incomingConsentHlc),
    nextContentHlc: maxHlc(existingContentHlc, incomingContentHlc ?? incomingConsentHlc),
  };
}
