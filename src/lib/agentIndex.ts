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
  consentHlc?: string;
}

export type AgentIndexSyncRecord = AgentIndexRemovalRecord | AgentIndexExposedRecord;

export interface AgentIndexConsentState {
  mcpExposed: boolean;
  lastHlc: string | null;
}

export interface AgentIndexTransitionInput {
  mcpExposed: boolean;
  consentHlc?: string | null;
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
}

/**
 * Serializes workspace pages for POST /api/agent-index/sync.
 *
 * Privacy invariant:
 * - For any private (`!page.mcpExposed`) or trashed (`page.isTrashed`) page,
 *   this function branches BEFORE reading title, blocks, database, tags, icon,
 *   cover, or parentId, emitting an ID-only removal record.
 * - Plaintext content is serialized ONLY for explicitly opted-in, non-trashed pages.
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
    const consentHlc = typeof page.hlc === 'string' && page.hlc.length > 0 ? page.hlc : undefined;

    if (!isExposed || isTrashed) {
      const removal: AgentIndexRemovalRecord = consentHlc
        ? { id, mcpExposed: false, consentHlc }
        : { id, mcpExposed: false };
      records.push(removal);
      continue;
    }

    const exposed: AgentIndexExposedRecord = {
      id,
      title: page.title,
      icon: page.icon,
      pageType: page.pageType,
      parentId: page.parentId ?? null,
      markdown: pageToMarkdown(page),
      dbJson: page.database ? JSON.stringify(page.database) : null,
      tags: Array.isArray(page.tags) ? [...page.tags] : [],
      mcpExposed: true,
      isTrashed: false,
      ...(consentHlc ? { consentHlc } : {}),
    };
    records.push(exposed);
  }

  return records;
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
 * Monotonic server-side consent ordering for AgentDocumentIndex writes.
 *
 * Guarantees that a stale browser tab or offline device reconnecting with an
 * older HLC (or an unversioned legacy request) cannot resurrect a page whose
 * agent access was already revoked, while still allowing intentional newer
 * opt-ins (strictly newer HLC) to re-index cleanly.
 */
export function shouldAcceptIndexTransition(
  existing: AgentIndexConsentState | null | undefined,
  incoming: AgentIndexTransitionInput
): AgentIndexTransitionDecision {
  const incomingHlc = normalizeHlc(incoming.consentHlc);

  if (!existing) {
    return {
      accept: true,
      reason: 'initial',
      nextHlc: incomingHlc,
    };
  }

  const existingHlc = normalizeHlc(existing.lastHlc);

  if (!incoming.mcpExposed) {
    // Revocation / removal request
    if (existing.mcpExposed && existingHlc && incomingHlc && compareHlc(incomingHlc, existingHlc) < 0) {
      // Older revocation arriving after a strictly newer opt-in
      return {
        accept: false,
        reason: 'stale_revocation_older_than_opt_in',
        nextHlc: existingHlc,
      };
    }
    return {
      accept: true,
      reason: 'revocation_accepted',
      nextHlc: maxHlc(existingHlc, incomingHlc),
    };
  }

  // Opt-in or content update (incoming.mcpExposed === true)
  if (!existing.mcpExposed) {
    // Previously revoked — require a strictly newer HLC to re-index
    if (existingHlc && !incomingHlc) {
      return {
        accept: false,
        reason: 'unversioned_write_after_revocation',
        nextHlc: existingHlc,
      };
    }
    if (existingHlc && incomingHlc && compareHlc(incomingHlc, existingHlc) <= 0) {
      return {
        accept: false,
        reason: 'stale_write_older_than_revocation',
        nextHlc: existingHlc,
      };
    }
    return {
      accept: true,
      reason: 'opt_in_accepted',
      nextHlc: maxHlc(existingHlc, incomingHlc),
    };
  }

  // Already exposed — reject older content overwrites
  if (existingHlc && incomingHlc && compareHlc(incomingHlc, existingHlc) < 0) {
    return {
      accept: false,
      reason: 'stale_content_update',
      nextHlc: existingHlc,
    };
  }

  return {
    accept: true,
    reason: 'content_update_accepted',
    nextHlc: maxHlc(existingHlc, incomingHlc),
  };
}
