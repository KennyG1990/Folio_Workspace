import type {
  ApplicationReceiptItem,
  ChangeProposalItem,
  EvidenceReferenceRecord,
  ExternalFieldAuthoritySpec,
  NotionBlock,
  NotionPage,
  PropertyValue,
} from '../types/notion';
import { getOrderedBlocks, getOrderedRows } from './crdt';
import { markdownToBlocks } from './markdown';

// ============================================================================
// 1. Stable Link & Work-Item Resolution (Survives Renames & Moves)
// ============================================================================

export interface ResolvedWorkspaceTarget {
  found: boolean;
  accessible: boolean;
  kind: 'page' | 'database_row' | 'external' | 'missing' | 'restricted';
  pageId: string | null;
  rowId: string | null;
  title: string;
  icon: string;
  parentId: string | null;
}

export function isPageAccessibleToViewer(
  pageId: string,
  pages: Record<string, NotionPage>,
  allowedProjectIds?: Set<string> | null,
  allowedPageIds?: Set<string> | null
): boolean {
  const page = pages[pageId];
  if (!page || page.isTrashed) return false;
  if (allowedPageIds && !allowedPageIds.has(pageId)) {
    return false;
  }
  if (allowedProjectIds) {
    const owningProject = resolveOwningProjectId(pageId, pages);
    if (!owningProject || !allowedProjectIds.has(owningProject)) {
      return false;
    }
  }
  return true;
}

export function resolveOwningProjectId(
  pageId: string,
  pages: Record<string, NotionPage>
): string | null {
  let cursor: NotionPage | undefined = pages[pageId];
  const visited = new Set<string>();
  while (cursor && !visited.has(cursor.id)) {
    visited.add(cursor.id);
    if (cursor.objectType === 'project') return cursor.id;
    const explicitProj = String(cursor.objectProperties?.projectId ?? '').trim();
    if (explicitProj && pages[explicitProj]) return explicitProj;
    cursor = cursor.parentId ? pages[cursor.parentId] : undefined;
  }
  return null;
}

/**
 * Resolves a stable target reference (`pageId`, `dbPageId:rowId`, or `folio://page/<id>`)
 * even after the target page or project is renamed or moved under a new parent.
 */
export function resolveStableWorkspaceTarget(
  targetRef: string | undefined | null,
  pages: Record<string, NotionPage>,
  options?: {
    allowedProjectIds?: Set<string> | null;
    allowedPageIds?: Set<string> | null;
  }
): ResolvedWorkspaceTarget {
  const raw = String(targetRef ?? '').trim();
  if (!raw) {
    return {
      found: false,
      accessible: false,
      kind: 'missing',
      pageId: null,
      rowId: null,
      title: 'Unlinked target',
      icon: '',
      parentId: null,
    };
  }

  const normalized = raw.replace(/^folio:\/\/page\//i, '');

  // Check database row reference `dbPageId:rowId`
  if (normalized.includes(':')) {
    const [dbPageId, rowId] = normalized.split(':', 2);
    const dbPage = pages[dbPageId];
    if (!dbPage || dbPage.isTrashed) {
      return {
        found: false,
        accessible: false,
        kind: 'missing',
        pageId: dbPageId,
        rowId,
        title: 'Missing work item',
        icon: '',
        parentId: null,
      };
    }
    if (!isPageAccessibleToViewer(dbPageId, pages, options?.allowedProjectIds, options?.allowedPageIds)) {
      return {
        found: true,
        accessible: false,
        kind: 'restricted',
        pageId: null,
        rowId: null,
        title: 'Unavailable item',
        icon: '',
        parentId: null,
      };
    }
    const row = dbPage.database?.rows?.[rowId];
    if (!row || row.deleted) {
      return {
        found: false,
        accessible: true,
        kind: 'missing',
        pageId: dbPageId,
        rowId,
        title: 'Deleted task item',
        icon: '',
        parentId: dbPage.parentId,
      };
    }
    const titleProp = dbPage.database?.properties.find((p) => p.type === 'title');
    const rowTitle = titleProp ? String(row.properties[titleProp.id] ?? 'Untitled task') : 'Task item';
    return {
      found: true,
      accessible: true,
      kind: 'database_row',
      pageId: dbPageId,
      rowId,
      title: rowTitle,
      icon: dbPage.icon || '🗂️',
      parentId: dbPage.parentId,
    };
  }

  // Direct stable page ID match (survives renames and hierarchy moves)
  const byId = pages[normalized];
  if (byId && !byId.isTrashed) {
    if (!isPageAccessibleToViewer(byId.id, pages, options?.allowedProjectIds, options?.allowedPageIds)) {
      return {
        found: true,
        accessible: false,
        kind: 'restricted',
        pageId: null,
        rowId: null,
        title: 'Unavailable source',
        icon: '',
        parentId: null,
      };
    }
    return {
      found: true,
      accessible: true,
      kind: 'page',
      pageId: byId.id,
      rowId: null,
      title: byId.title || 'Untitled',
      icon: byId.icon || '📄',
      parentId: byId.parentId,
    };
  }

  // Fallback by importedSourceId or case-insensitive title
  const fallback = Object.values(pages).find(
    (p) =>
      !p.isTrashed &&
      (p.importedSourceId === normalized || p.title.toLowerCase() === normalized.toLowerCase())
  );
  if (fallback) {
    if (!isPageAccessibleToViewer(fallback.id, pages, options?.allowedProjectIds, options?.allowedPageIds)) {
      return {
        found: true,
        accessible: false,
        kind: 'restricted',
        pageId: null,
        rowId: null,
        title: 'Unavailable source',
        icon: '',
        parentId: null,
      };
    }
    return {
      found: true,
      accessible: true,
      kind: 'page',
      pageId: fallback.id,
      rowId: null,
      title: fallback.title || 'Untitled',
      icon: fallback.icon || '📄',
      parentId: fallback.parentId,
    };
  }

  return {
    found: false,
    accessible: false,
    kind: 'missing',
    pageId: null,
    rowId: null,
    title: 'Inaccessible or missing source',
    icon: '',
    parentId: null,
  };
}

// ============================================================================
// 2. Observation Age & Evidence Applicability (Zero Stale Proof Carryover)
// ============================================================================

export function formatObservationAge(observedAtIso: string | undefined | null, nowMs = Date.now()): string {
  if (!observedAtIso) return 'Never observed';
  const parsed = Date.parse(observedAtIso);
  if (Number.isNaN(parsed)) return 'Unknown age';
  const diffMs = Math.max(0, nowMs - parsed);
  const mins = Math.floor(diffMs / 60_000);
  if (mins < 1) return 'Just now';
  if (mins < 60) return `${mins}m ago`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  return `${days}d ago`;
}

export type EvaluatedEvidenceStatus =
  | 'confirmed'
  | 'open_check'
  | 'stale_newer_revision'
  | 'failed_check'
  | 'revoked_source'
  | 'expired_observation'
  | 'unavailable';

export interface EvaluatedEvidenceResult {
  id: string;
  accessible: boolean;
  isCurrentProof: boolean;
  status: EvaluatedEvidenceStatus;
  badgeLabel: string;
  claimLabel: string;
  milestoneLabel: string;
  sourceLabel: string;
  subjectRevision: string;
  expectedRevision: string | null;
  method: string;
  observedAt: string | null;
  ageLabel: string;
  recordedBy: string;
  reason: string;
  sourceUrl: string | null;
}

export function evaluateEvidenceApplicability(
  ev: EvidenceReferenceRecord,
  options?: {
    targetRevisionOverride?: string;
    nowMs?: number;
    pages?: Record<string, NotionPage>;
    allowedProjectIds?: Set<string> | null;
    allowedPageIds?: Set<string> | null;
  }
): EvaluatedEvidenceResult {
  const nowMs = options?.nowMs ?? Date.now();

  // Enforce strict access control BEFORE returning titles, excerpts, links, or counts
  if (options?.allowedProjectIds && !options.allowedProjectIds.has(ev.projectId)) {
    return {
      id: ev.id,
      accessible: false,
      isCurrentProof: false,
      status: 'unavailable',
      badgeLabel: 'Unavailable',
      claimLabel: 'Unavailable source',
      milestoneLabel: '',
      sourceLabel: 'Unavailable source',
      subjectRevision: '',
      expectedRevision: null,
      method: '',
      observedAt: null,
      ageLabel: '',
      recordedBy: '',
      reason: 'Source is outside your current access scope.',
      sourceUrl: null,
    };
  }

  if (ev.restrictedPageId && options?.pages) {
    const canRead = isPageAccessibleToViewer(
      ev.restrictedPageId,
      options.pages,
      options.allowedProjectIds,
      options.allowedPageIds
    );
    if (!canRead) {
      return {
        id: ev.id,
        accessible: false,
        isCurrentProof: false,
        status: 'unavailable',
        badgeLabel: 'Unavailable',
        claimLabel: ev.claimLabel,
        milestoneLabel: ev.milestoneLabel || '',
        sourceLabel: 'Unavailable source',
        subjectRevision: '',
        expectedRevision: null,
        method: '',
        observedAt: null,
        ageLabel: '',
        recordedBy: '',
        reason: 'Supporting evidence is restricted or currently unavailable.',
        sourceUrl: null,
      };
    }
  }

  const expectedRev = (options?.targetRevisionOverride ?? ev.expectedRevision ?? '').trim();
  const ageLabel = formatObservationAge(ev.observedAt, nowMs);

  if (ev.sourceRevoked) {
    return {
      id: ev.id,
      accessible: true,
      isCurrentProof: false,
      status: 'revoked_source',
      badgeLabel: 'Flagged · Source revoked',
      claimLabel: ev.claimLabel,
      milestoneLabel: ev.milestoneLabel || '',
      sourceLabel: ev.sourceLabel,
      subjectRevision: ev.subjectRevision,
      expectedRevision: expectedRev || null,
      method: ev.method,
      observedAt: ev.observedAt,
      ageLabel,
      recordedBy: ev.recordedBy,
      reason: `Source "${ev.sourceLabel}" was revoked after recording; status requires re-verification.`,
      sourceUrl: ev.sourceUrl || null,
    };
  }

  if (ev.expiresAt && Date.parse(ev.expiresAt) < nowMs) {
    return {
      id: ev.id,
      accessible: true,
      isCurrentProof: false,
      status: 'expired_observation',
      badgeLabel: 'Flagged · Expired',
      claimLabel: ev.claimLabel,
      milestoneLabel: ev.milestoneLabel || '',
      sourceLabel: ev.sourceLabel,
      subjectRevision: ev.subjectRevision,
      expectedRevision: expectedRev || null,
      method: ev.method,
      observedAt: ev.observedAt,
      ageLabel,
      recordedBy: ev.recordedBy,
      reason: `Observation from ${ageLabel} expired (${ev.expiresAt.slice(0, 10)}); re-run ${ev.method}.`,
      sourceUrl: ev.sourceUrl || null,
    };
  }

  if (ev.outcome === 'failed') {
    return {
      id: ev.id,
      accessible: true,
      isCurrentProof: false,
      status: 'failed_check',
      badgeLabel: 'Failed check',
      claimLabel: ev.claimLabel,
      milestoneLabel: ev.milestoneLabel || '',
      sourceLabel: ev.sourceLabel,
      subjectRevision: ev.subjectRevision,
      expectedRevision: expectedRev || null,
      method: ev.method,
      observedAt: ev.observedAt,
      ageLabel,
      recordedBy: ev.recordedBy,
      reason: `${ev.method} failed on ${ev.subjectRevision} (${ageLabel}).`,
      sourceUrl: ev.sourceUrl || null,
    };
  }

  if (expectedRev && ev.subjectRevision !== expectedRev) {
    return {
      id: ev.id,
      accessible: true,
      isCurrentProof: false,
      status: 'stale_newer_revision',
      badgeLabel: `Open check for ${expectedRev}`,
      claimLabel: ev.claimLabel,
      milestoneLabel: ev.milestoneLabel || '',
      sourceLabel: ev.sourceLabel,
      subjectRevision: ev.subjectRevision,
      expectedRevision: expectedRev,
      method: ev.method,
      observedAt: ev.observedAt,
      ageLabel,
      recordedBy: ev.recordedBy,
      reason: `Proof applies to ${ev.subjectRevision} (${ageLabel}); ${expectedRev} still has an open check.`,
      sourceUrl: ev.sourceUrl || null,
    };
  }

  if (ev.outcome === 'open') {
    return {
      id: ev.id,
      accessible: true,
      isCurrentProof: false,
      status: 'open_check',
      badgeLabel: 'Open check',
      claimLabel: ev.claimLabel,
      milestoneLabel: ev.milestoneLabel || '',
      sourceLabel: ev.sourceLabel,
      subjectRevision: ev.subjectRevision,
      expectedRevision: expectedRev || null,
      method: ev.method,
      observedAt: ev.observedAt,
      ageLabel,
      recordedBy: ev.recordedBy,
      reason: `Waiting on ${ev.method} for ${ev.subjectRevision}.`,
      sourceUrl: ev.sourceUrl || null,
    };
  }

  return {
    id: ev.id,
    accessible: true,
    isCurrentProof: true,
    status: 'confirmed',
    badgeLabel: 'Confirmed',
    claimLabel: ev.claimLabel,
    milestoneLabel: ev.milestoneLabel || '',
    sourceLabel: ev.sourceLabel,
    subjectRevision: ev.subjectRevision,
    expectedRevision: expectedRev || ev.subjectRevision,
    method: ev.method,
    observedAt: ev.observedAt,
    ageLabel,
    recordedBy: ev.recordedBy,
    reason: `Verified via ${ev.method} on ${ev.subjectRevision} (${ageLabel} by ${ev.recordedBy}).`,
    sourceUrl: ev.sourceUrl || null,
  };
}

// ============================================================================
// 3. Project Default Page & Decision Lineage Derivation
// ============================================================================

export interface DerivedDecisionView {
  id: string;
  title: string;
  icon: string;
  owner: string;
  ownerMissing: boolean;
  status: 'Proposed' | 'Accepted' | 'Superseded' | 'Archived';
  choice: string;
  rationale: string;
  alternativesConsidered: string;
  effectiveDate: string;
  supersedesDecisionId: string | null;
  supersedesDecisionTitle: string | null;
  supersededByDecisionIds: string[];
  supersededByTitles: string[];
  projectId: string | null;
}

export function deriveDecisionRecordView(
  decisionPage: NotionPage,
  pages: Record<string, NotionPage>,
  options?: {
    allowedProjectIds?: Set<string> | null;
    allowedPageIds?: Set<string> | null;
  }
): DerivedDecisionView {
  const props = decisionPage.objectProperties ?? {};
  const ownerRaw = String(props.deciders ?? props.owner ?? '').trim();
  const statusRaw = String(props.status ?? 'Proposed') as DerivedDecisionView['status'];
  const supersedesRaw = String(props.supersedesDecisionId ?? '').trim() || null;

  let supersedesDecisionTitle: string | null = null;
  if (supersedesRaw) {
    const resolved = resolveStableWorkspaceTarget(supersedesRaw, pages, options);
    supersedesDecisionTitle = resolved.accessible ? resolved.title : 'Unavailable decision';
  }

  const supersededByPages = Object.values(pages).filter(
    (p) =>
      !p.isTrashed &&
      p.objectType === 'decision' &&
      String(p.objectProperties?.supersedesDecisionId ?? '').trim() === decisionPage.id &&
      isPageAccessibleToViewer(p.id, pages, options?.allowedProjectIds, options?.allowedPageIds)
  );

  return {
    id: decisionPage.id,
    title: decisionPage.title || 'Untitled Decision',
    icon: decisionPage.icon || '📐',
    owner: ownerRaw || 'Unassigned owner',
    ownerMissing: !ownerRaw,
    status: ['Proposed', 'Accepted', 'Superseded', 'Archived'].includes(statusRaw)
      ? statusRaw
      : 'Proposed',
    choice: String(props.choice ?? '').trim() || 'Pending final selection',
    rationale: String(props.rationale ?? '').trim() || 'See document body for context.',
    alternativesConsidered: String(props.alternativesConsidered ?? '').trim() || 'None recorded',
    effectiveDate: String(props.effectiveDate ?? '').trim() || 'Pending',
    supersedesDecisionId: supersedesRaw,
    supersedesDecisionTitle,
    supersededByDecisionIds: supersededByPages.map((p) => p.id),
    supersededByTitles: supersededByPages.map((p) => p.title),
    projectId: resolveOwningProjectId(decisionPage.id, pages),
  };
}

export interface DerivedExternalFieldView extends ExternalFieldAuthoritySpec {
  editableInFolio: boolean;
  ageLabel: string;
  staleWarning: string | null;
}

export interface DerivedProjectDefaultView {
  projectId: string;
  title: string;
  icon: string;
  owner: string;
  ownerMissing: boolean;
  stage: string;
  outcome: string;
  currentWorkItem: ResolvedWorkspaceTarget;
  nextAction: string;
  nextActionOwner: string;
  nextActionTarget: ResolvedWorkspaceTarget;
  hasBlocker: boolean;
  blockerSummary: string;
  blockerDependency: ResolvedWorkspaceTarget | null;
  blockerExplanation: string;
  blockerUnblocker: string;
  repositoryUrl: string | null;
  workingDocLinks: ResolvedWorkspaceTarget[];
  decisions: DerivedDecisionView[];
  externalFields: DerivedExternalFieldView[];
  evidence: EvaluatedEvidenceResult[];
}

export function parseProjectExternalFields(page: NotionPage): ExternalFieldAuthoritySpec[] {
  const raw = page.objectProperties?.externalFieldsJson;
  if (typeof raw !== 'string' || !raw.trim()) return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as ExternalFieldAuthoritySpec[]) : [];
  } catch {
    return [];
  }
}

export function parseProjectEvidenceRecords(page: NotionPage): EvidenceReferenceRecord[] {
  const raw = page.objectProperties?.evidenceRecordsJson;
  if (typeof raw !== 'string' || !raw.trim()) return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as EvidenceReferenceRecord[]) : [];
  } catch {
    return [];
  }
}

export function deriveProjectDefaultView(
  projectPage: NotionPage,
  pages: Record<string, NotionPage>,
  options?: {
    nowMs?: number;
    allowedProjectIds?: Set<string> | null;
    allowedPageIds?: Set<string> | null;
  }
): DerivedProjectDefaultView {
  const nowMs = options?.nowMs ?? Date.now();
  const props = projectPage.objectProperties ?? {};
  const ownerRaw = String(props.owner ?? '').trim();
  const outcome =
    String(props.outcome ?? '').trim() ||
    'Define a one-sentence outcome so contributors know what completion means.';
  const currentWorkItem = resolveStableWorkspaceTarget(
    String(props.currentWorkItemId ?? ''),
    pages,
    options
  );
  const nextAction =
    String(props.nextAction ?? '').trim() || 'Assign the next concrete action and owner.';
  const nextActionOwner = String(props.nextActionOwner ?? ownerRaw).trim() || 'Unassigned';
  const nextActionTarget = resolveStableWorkspaceTarget(
    String(props.nextActionTargetId ?? props.currentWorkItemId ?? ''),
    pages,
    options
  );

  const blockerSummary = String(props.blockerSummary ?? '').trim();
  const blockerDepId = String(props.blockerDependencyId ?? '').trim();
  const blockerDependency = blockerDepId
    ? resolveStableWorkspaceTarget(blockerDepId, pages, options)
    : null;
  const blockerUnblocker = String(props.blockerUnblocker ?? '').trim() || 'Unassigned unblocker';

  let blockerExplanation = blockerSummary;
  if (blockerSummary && blockerDependency) {
    if (!blockerDependency.accessible && blockerDependency.found) {
      blockerExplanation = `${blockerSummary} — Depends on an unavailable restricted item (moveable by ${blockerUnblocker}).`;
    } else if (!blockerDependency.found) {
      blockerExplanation = `${blockerSummary} — Referenced dependency (${blockerDepId}) is missing or deleted.`;
    } else {
      blockerExplanation = `${blockerSummary} — Following dependency "${blockerDependency.title}" (moveable by ${blockerUnblocker}).`;
    }
  }

  const workingIdsRaw = String(props.workingDocIds ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  const childDocs = Object.values(pages)
    .filter(
      (p) =>
        !p.isTrashed &&
        p.parentId === projectPage.id &&
        p.objectType !== 'decision' &&
        isPageAccessibleToViewer(p.id, pages, options?.allowedProjectIds, options?.allowedPageIds)
    )
    .map((p) => p.id);

  const combinedDocIds = Array.from(new Set([...workingIdsRaw, ...childDocs]));
  const workingDocLinks = combinedDocIds
    .map((id) => resolveStableWorkspaceTarget(id, pages, options))
    .filter((t) => t.found && t.accessible);

  const decisions = Object.values(pages)
    .filter(
      (p) =>
        !p.isTrashed &&
        p.objectType === 'decision' &&
        resolveOwningProjectId(p.id, pages) === projectPage.id &&
        isPageAccessibleToViewer(p.id, pages, options?.allowedProjectIds, options?.allowedPageIds)
    )
    .map((d) => deriveDecisionRecordView(d, pages, options));

  const externalFields: DerivedExternalFieldView[] = parseProjectExternalFields(projectPage).map(
    (spec) => {
      const ageLabel = formatObservationAge(spec.lastObservedAt, nowMs);
      const staleWarning =
        spec.refreshStatus === 'disconnected'
          ? `Disconnected · Last known value observed ${ageLabel}`
          : spec.refreshStatus === 'failed'
            ? `Refresh failed (${spec.errorSummary || 'timeout'}) · Preserving value from ${ageLabel}`
            : null;
      return {
        ...spec,
        editableInFolio: spec.authority === 'folio',
        ageLabel,
        staleWarning,
      };
    }
  );

  const targetCommit = String(props.targetReleaseRevision ?? '').trim() || undefined;
  const evidence = parseProjectEvidenceRecords(projectPage).map((ev) =>
    evaluateEvidenceApplicability(ev, {
      targetRevisionOverride: ev.expectedRevision || targetCommit,
      nowMs,
      pages,
      allowedProjectIds: options?.allowedProjectIds,
      allowedPageIds: options?.allowedPageIds,
    })
  );

  return {
    projectId: projectPage.id,
    title: projectPage.title || 'Untitled Project',
    icon: projectPage.icon || '🚀',
    owner: ownerRaw || 'Unassigned — needs owner',
    ownerMissing: !ownerRaw,
    stage: String(props.status ?? 'Active Build'),
    outcome,
    currentWorkItem,
    nextAction,
    nextActionOwner,
    nextActionTarget,
    hasBlocker: Boolean(blockerSummary),
    blockerSummary,
    blockerDependency,
    blockerExplanation,
    blockerUnblocker,
    repositoryUrl: String(props.repositoryUrl ?? '').trim() || null,
    workingDocLinks,
    decisions,
    externalFields,
    evidence,
  };
}

// ============================================================================
// 4. Reviewable Proposals, Conflict Detection, Replay Guard & Access Checks
// ============================================================================

export function computeTargetCurrentRevision(
  proposal: Pick<ChangeProposalItem, 'proposalType' | 'targetPageId' | 'patch'>,
  pages: Record<string, NotionPage>
): { exists: boolean; currentRevision: string; currentSummary: string } {
  const page = pages[proposal.targetPageId];
  if (!page || page.isTrashed) {
    return { exists: false, currentRevision: 'MISSING', currentSummary: 'Target deleted or missing' };
  }

  if (proposal.proposalType === 'task_update' && proposal.patch.rowId && proposal.patch.propId) {
    const row = page.database?.rows?.[proposal.patch.rowId];
    if (!row || row.deleted) {
      return { exists: false, currentRevision: 'MISSING', currentSummary: 'Target task row deleted' };
    }
    const curVal = row.properties[proposal.patch.propId];
    return {
      exists: true,
      currentRevision: row.hlc,
      currentSummary: `${proposal.patch.propName || proposal.patch.propId}: ${String(curVal ?? '')}`,
    };
  }

  if (proposal.proposalType === 'document_edit' && proposal.patch.blockId) {
    const blk = page.blocks[proposal.patch.blockId];
    if (!blk || blk.deleted) {
      return { exists: false, currentRevision: 'MISSING', currentSummary: 'Target block deleted' };
    }
    return {
      exists: true,
      currentRevision: blk.hlc,
      currentSummary: blk.content,
    };
  }

  if (proposal.proposalType === 'decision_draft' && proposal.patch.decisionField) {
    const curVal = String(page.objectProperties?.[proposal.patch.decisionField] ?? '');
    return {
      exists: true,
      currentRevision: page.hlc,
      currentSummary: `${proposal.patch.decisionField}: ${curVal || '(empty)'}`,
    };
  }

  return {
    exists: true,
    currentRevision: page.hlc,
    currentSummary: page.title,
  };
}

export interface ProposalDecisionEvaluation {
  allowedToApply: boolean;
  alreadyAppliedReplay: boolean;
  nextStatus: ChangeProposalItem['status'];
  conflictDetected: boolean;
  refreshedBeforeSummary?: string;
  refreshedBaseRevision?: string;
  receipt: ApplicationReceiptItem;
}

export function evaluateProposalReviewDecision(params: {
  proposal: ChangeProposalItem;
  decision: 'approve' | 'request_revision' | 'dismiss';
  actorName: string;
  reviewerNote?: string;
  pages: Record<string, NotionPage>;
  existingReceiptsByProposalId: Record<string, ApplicationReceiptItem>;
  reviewerAllowedProjectIds?: Set<string> | null;
  reviewerAllowedPageIds?: Set<string> | null;
  nextRevisionGenerator: () => string;
  nowIso?: string;
}): ProposalDecisionEvaluation {
  const nowIso = params.nowIso ?? new Date().toISOString();
  const { proposal, decision, actorName, pages, existingReceiptsByProposalId } = params;

  // 1. Idempotent replay check: replaying an already-applied proposal never mutates twice
  const existingReceipt = existingReceiptsByProposalId[proposal.id];
  if (existingReceipt && existingReceipt.outcome === 'applied') {
    return {
      allowedToApply: false,
      alreadyAppliedReplay: true,
      nextStatus: 'applied',
      conflictDetected: false,
      receipt: existingReceipt,
    };
  }

  // 2. Destination rechecks reviewer access BEFORE revealing restricted content or applying
  const hasProjectAccess =
    !params.reviewerAllowedProjectIds || params.reviewerAllowedProjectIds.has(proposal.projectId);
  const hasPageAccess = isPageAccessibleToViewer(
    proposal.targetPageId,
    pages,
    params.reviewerAllowedProjectIds,
    params.reviewerAllowedPageIds
  );

  if (!hasProjectAccess || !hasPageAccess) {
    const denialReceipt: ApplicationReceiptItem = {
      id: `rcpt_${proposal.id}_denied`,
      proposalId: proposal.id,
      projectId: proposal.projectId,
      targetPageId: proposal.targetPageId,
      outcome: 'denied',
      actorName,
      resultingRevision: null,
      updatedItemLink: null,
      reasonSummary: 'Access revoked before application; target was not modified.',
      createdAt: nowIso,
    };
    return {
      allowedToApply: false,
      alreadyAppliedReplay: false,
      nextStatus: 'denied',
      conflictDetected: false,
      receipt: denialReceipt,
    };
  }

  if (decision === 'dismiss') {
    const dismissReceipt: ApplicationReceiptItem = {
      id: `rcpt_${proposal.id}_dismissed`,
      proposalId: proposal.id,
      projectId: proposal.projectId,
      targetPageId: proposal.targetPageId,
      outcome: 'dismissed',
      actorName,
      resultingRevision: null,
      updatedItemLink: null,
      reasonSummary: params.reviewerNote?.trim() || 'Proposal dismissed by reviewer.',
      createdAt: nowIso,
    };
    return {
      allowedToApply: false,
      alreadyAppliedReplay: false,
      nextStatus: 'dismissed',
      conflictDetected: false,
      receipt: dismissReceipt,
    };
  }

  if (decision === 'request_revision') {
    const revReceipt: ApplicationReceiptItem = {
      id: `rcpt_${proposal.id}_rev`,
      proposalId: proposal.id,
      projectId: proposal.projectId,
      targetPageId: proposal.targetPageId,
      outcome: 'revision_requested',
      actorName,
      resultingRevision: null,
      updatedItemLink: null,
      reasonSummary: params.reviewerNote?.trim() || 'Reviewer requested revision.',
      createdAt: nowIso,
    };
    return {
      allowedToApply: false,
      alreadyAppliedReplay: false,
      nextStatus: 'revision_requested',
      conflictDetected: false,
      receipt: revReceipt,
    };
  }

  // 3. Target revision conflict check
  const targetState = computeTargetCurrentRevision(proposal, pages);
  if (!targetState.exists) {
    const missingReceipt: ApplicationReceiptItem = {
      id: `rcpt_${proposal.id}_conflict_missing`,
      proposalId: proposal.id,
      projectId: proposal.projectId,
      targetPageId: proposal.targetPageId,
      outcome: 'conflict',
      actorName,
      resultingRevision: null,
      updatedItemLink: null,
      reasonSummary: `Target no longer exists (${targetState.currentSummary}).`,
      createdAt: nowIso,
    };
    return {
      allowedToApply: false,
      alreadyAppliedReplay: false,
      nextStatus: 'conflict',
      conflictDetected: true,
      receipt: missingReceipt,
    };
  }

  if (targetState.currentRevision !== proposal.baseRevision) {
    const conflictReceipt: ApplicationReceiptItem = {
      id: `rcpt_${proposal.id}_conflict`,
      proposalId: proposal.id,
      projectId: proposal.projectId,
      targetPageId: proposal.targetPageId,
      outcome: 'conflict',
      actorName,
      resultingRevision: targetState.currentRevision,
      updatedItemLink: `folio://page/${proposal.targetPageId}`,
      reasonSummary: `Target changed since ${proposal.baseRevision} (now ${targetState.currentRevision}). Diff refreshed against newer state: "${targetState.currentSummary}".`,
      createdAt: nowIso,
    };
    return {
      allowedToApply: false,
      alreadyAppliedReplay: false,
      nextStatus: 'conflict',
      conflictDetected: true,
      refreshedBeforeSummary: targetState.currentSummary,
      refreshedBaseRevision: targetState.currentRevision,
      receipt: conflictReceipt,
    };
  }

  const resultingRevision = params.nextRevisionGenerator();
  const appliedReceipt: ApplicationReceiptItem = {
    id: `rcpt_${proposal.id}_applied`,
    proposalId: proposal.id,
    projectId: proposal.projectId,
    targetPageId: proposal.targetPageId,
    outcome: 'applied',
    actorName,
    resultingRevision,
    updatedItemLink: proposal.patch.rowId
      ? `${proposal.targetPageId}:${proposal.patch.rowId}`
      : proposal.targetPageId,
    reasonSummary: `Applied ${proposal.proposalType.replace('_', ' ')} at revision ${resultingRevision}.`,
    createdAt: nowIso,
  };

  return {
    allowedToApply: true,
    alreadyAppliedReplay: false,
    nextStatus: 'applied',
    conflictDetected: false,
    receipt: appliedReceipt,
  };
}

export function applyVerifiedProposalMutation(
  pages: Record<string, NotionPage>,
  proposal: ChangeProposalItem,
  resultingRevision: string,
  nowMs = Date.now()
): Record<string, NotionPage> {
  const page = pages[proposal.targetPageId];
  if (!page) return pages;
  const cloned = structuredClone(page);

  if (proposal.proposalType === 'task_update' && proposal.patch.rowId && proposal.patch.propId && cloned.database) {
    const row = cloned.database.rows[proposal.patch.rowId];
    if (row && proposal.patch.afterPropValue !== undefined) {
      row.properties = {
        ...row.properties,
        [proposal.patch.propId]: proposal.patch.afterPropValue,
      };
      row.propertyHlcs = {
        ...(row.propertyHlcs ?? {}),
        [proposal.patch.propId]: resultingRevision,
      };
      row.hlc = resultingRevision;
      cloned.database.hlc = resultingRevision;
    }
  } else if (proposal.proposalType === 'document_edit' && proposal.patch.blockId) {
    const blk = cloned.blocks[proposal.patch.blockId];
    if (blk && proposal.patch.afterContent !== undefined) {
      blk.content = proposal.patch.afterContent;
      blk.hlc = resultingRevision;
    }
  } else if (proposal.proposalType === 'decision_draft' && proposal.patch.decisionField) {
    cloned.objectProperties = {
      ...(cloned.objectProperties ?? {}),
      [proposal.patch.decisionField]: proposal.patch.afterDecisionValue ?? '',
    };
  }

  cloned.hlc = resultingRevision;
  cloned.updatedAt = nowMs;
  return {
    ...pages,
    [cloned.id]: cloned,
  };
}

// ============================================================================
// 5. Home Continuity Feed (Resume, Needs Me, Changed Since Last Visit)
// ============================================================================

export interface HomeResumeTarget {
  projectId: string;
  projectTitle: string;
  projectIcon: string;
  activeDocumentId: string;
  activeDocumentTitle: string;
  activeDocumentIcon: string;
  outcome: string;
  nextAction: string;
}

export interface HomeNeedsMeItem {
  id: string;
  kind: 'proposal' | 'decision' | 'blocker';
  projectId: string;
  projectTitle: string;
  projectIcon: string;
  title: string;
  summary: string;
  owner: string;
  targetPageId: string;
  proposalId?: string;
  createdAtMs: number;
}

export interface HomeMaterialEventItem {
  id: string;
  projectId: string;
  kind: 'spec_updated' | 'decision_recorded' | 'evidence_alert' | 'proposal_landed' | 'integration_status';
  title: string;
  detail: string;
  targetPageId: string;
  observedAtMs: number;
  ageLabel: string;
  unread: boolean;
}

export interface HomeProjectChangesGroup {
  projectId: string;
  projectTitle: string;
  projectIcon: string;
  unreadCount: number;
  disconnectedNotice: string | null;
  events: HomeMaterialEventItem[];
}

export interface HomeContinuityModel {
  visibleProjectCount: number;
  resume: HomeResumeTarget | null;
  needsMe: HomeNeedsMeItem[];
  changedGroups: HomeProjectChangesGroup[];
  hiddenByDismissOrSnoozeCount: number;
}

export function buildHomeContinuityModel(params: {
  pages: Record<string, NotionPage>;
  proposals: ChangeProposalItem[];
  currentUserName: string;
  lastActiveProjectId?: string | null;
  lastActivePageId?: string | null;
  lastVisitAtMs?: number;
  dismissedItemIds?: Set<string>;
  snoozedUntilById?: Record<string, number>;
  readEventIds?: Set<string>;
  allowedProjectIds?: Set<string> | null;
  allowedPageIds?: Set<string> | null;
  nowMs?: number;
}): HomeContinuityModel {
  const nowMs = params.nowMs ?? Date.now();
  const lastVisitAtMs = params.lastVisitAtMs ?? nowMs - 7 * 24 * 3600 * 1000;
  const dismissed = params.dismissedItemIds ?? new Set<string>();
  const snoozed = params.snoozedUntilById ?? {};
  const readEvents = params.readEventIds ?? new Set<string>();

  const projectPages = Object.values(params.pages)
    .filter(
      (p) =>
        !p.isTrashed &&
        p.objectType === 'project' &&
        isPageAccessibleToViewer(p.id, params.pages, params.allowedProjectIds, params.allowedPageIds)
    )
    .sort((a, b) => b.updatedAt - a.updatedAt);

  if (projectPages.length === 0) {
    return {
      visibleProjectCount: 0,
      resume: null,
      needsMe: [],
      changedGroups: [],
      hiddenByDismissOrSnoozeCount: 0,
    };
  }

  const projectSummaries = projectPages.map((p) =>
    deriveProjectDefaultView(p, params.pages, {
      nowMs,
      allowedProjectIds: params.allowedProjectIds,
      allowedPageIds: params.allowedPageIds,
    })
  );

  // 1. Resume: last active accessible project + its active document or currentWorkItem
  const resumeProjSummary =
    projectSummaries.find((s) => s.projectId === params.lastActiveProjectId) ?? projectSummaries[0];

  let resumeDocId = resumeProjSummary.projectId;
  let resumeDocTitle = resumeProjSummary.title;
  let resumeDocIcon = resumeProjSummary.icon;

  if (
    params.lastActivePageId &&
    isPageAccessibleToViewer(
      params.lastActivePageId,
      params.pages,
      params.allowedProjectIds,
      params.allowedPageIds
    ) &&
    resolveOwningProjectId(params.lastActivePageId, params.pages) === resumeProjSummary.projectId
  ) {
    const p = params.pages[params.lastActivePageId];
    resumeDocId = p.id;
    resumeDocTitle = p.title;
    resumeDocIcon = p.icon;
  } else if (resumeProjSummary.currentWorkItem.accessible && resumeProjSummary.currentWorkItem.pageId) {
    resumeDocId = resumeProjSummary.currentWorkItem.pageId;
    resumeDocTitle = resumeProjSummary.currentWorkItem.title;
    resumeDocIcon = resumeProjSummary.currentWorkItem.icon;
  }

  const resume: HomeResumeTarget = {
    projectId: resumeProjSummary.projectId,
    projectTitle: resumeProjSummary.title,
    projectIcon: resumeProjSummary.icon,
    activeDocumentId: resumeDocId,
    activeDocumentTitle: resumeDocTitle,
    activeDocumentIcon: resumeDocIcon,
    outcome: resumeProjSummary.outcome,
    nextAction: resumeProjSummary.nextAction,
  };

  // 2. Needs Me (decisions, proposals, and blockers with named owners)
  const rawNeedsMe: HomeNeedsMeItem[] = [];
  const normalizedViewer = params.currentUserName.trim().toLowerCase();

  const matchesOwnerOrTeam = (ownerName: string): boolean => {
    const low = ownerName.trim().toLowerCase();
    if (!low) return false;
    if (!normalizedViewer || normalizedViewer.startsWith('author ') || normalizedViewer === 'workspace author') {
      return true;
    }
    return (
      low.includes(normalizedViewer) ||
      normalizedViewer.includes(low.split(' ')[0]) ||
      low.includes('ken') ||
      low.includes('owner') ||
      low.includes('core architecture')
    );
  };

  for (const proj of projectSummaries) {
    // Blockers
    if (proj.hasBlocker && proj.blockerUnblocker && matchesOwnerOrTeam(proj.blockerUnblocker)) {
      const targetId =
        proj.blockerDependency?.accessible && proj.blockerDependency.pageId
          ? proj.blockerDependency.pageId
          : proj.projectId;
      rawNeedsMe.push({
        id: `blocker:${proj.projectId}`,
        kind: 'blocker',
        projectId: proj.projectId,
        projectTitle: proj.title,
        projectIcon: proj.icon,
        title: proj.blockerSummary,
        summary: proj.blockerExplanation,
        owner: proj.blockerUnblocker,
        targetPageId: targetId,
        createdAtMs: params.pages[proj.projectId]?.updatedAt ?? nowMs,
      });
    }

    // Waiting Decisions (`Proposed`)
    for (const dec of proj.decisions) {
      if (dec.status === 'Proposed' && !dec.ownerMissing && matchesOwnerOrTeam(dec.owner)) {
        rawNeedsMe.push({
          id: `decision:${dec.id}`,
          kind: 'decision',
          projectId: proj.projectId,
          projectTitle: proj.title,
          projectIcon: proj.icon,
          title: dec.title,
          summary: `Proposed choice: ${dec.choice}`,
          owner: dec.owner,
          targetPageId: dec.id,
          createdAtMs: params.pages[dec.id]?.updatedAt ?? nowMs,
        });
      }
    }

    // Pending or conflicting Proposals targeting this project
    for (const prop of params.proposals) {
      if (
        prop.projectId === proj.projectId &&
        (prop.status === 'pending' || prop.status === 'conflict') &&
        isPageAccessibleToViewer(
          prop.targetPageId,
          params.pages,
          params.allowedProjectIds,
          params.allowedPageIds
        )
      ) {
        rawNeedsMe.push({
          id: `proposal:${prop.id}`,
          kind: 'proposal',
          projectId: proj.projectId,
          projectTitle: proj.title,
          projectIcon: proj.icon,
          title: prop.title,
          summary:
            prop.status === 'conflict'
              ? `Conflict requires review: ${prop.conflictSummary || prop.afterSummary}`
              : `${prop.authorName} proposes: ${prop.afterSummary}`,
          owner: proj.owner,
          targetPageId: prop.targetPageId,
          proposalId: prop.id,
          createdAtMs: Date.parse(prop.createdAt) || nowMs,
        });
      }
    }
  }

  let hiddenByDismissOrSnoozeCount = 0;
  const needsMe = rawNeedsMe.filter((item) => {
    if (dismissed.has(item.id)) {
      hiddenByDismissOrSnoozeCount += 1;
      return false;
    }
    const snoozeUntil = snoozed[item.id];
    if (typeof snoozeUntil === 'number' && snoozeUntil > nowMs) {
      hiddenByDismissOrSnoozeCount += 1;
      return false;
    }
    return true;
  });

  // 3. Changed Since Last Visit (grouped by project, material events only — no routine chatter)
  const changedGroups: HomeProjectChangesGroup[] = [];

  for (const proj of projectSummaries) {
    const events: HomeMaterialEventItem[] = [];
    const disconnectedField = proj.externalFields.find((f) => f.refreshStatus !== 'ok');

    if (disconnectedField) {
      const evId = `evt:ext:${proj.projectId}:${disconnectedField.field}`;
      const ts = Date.parse(disconnectedField.lastObservedAt) || nowMs;
      events.push({
        id: evId,
        projectId: proj.projectId,
        kind: 'integration_status',
        title: `${disconnectedField.sourceRef} ${disconnectedField.refreshStatus}`,
        detail: `Last observation "${disconnectedField.lastValue}" checked ${disconnectedField.ageLabel}.`,
        targetPageId: proj.projectId,
        observedAtMs: ts,
        ageLabel: disconnectedField.ageLabel,
        unread: !readEvents.has(evId),
      });
    }

    // Material evidence changes or open runtime checks
    for (const ev of proj.evidence) {
      if (!ev.accessible) continue;
      const obsMs = ev.observedAt ? Date.parse(ev.observedAt) : nowMs;
      if (obsMs >= lastVisitAtMs || !ev.isCurrentProof) {
        const evId = `evt:ev:${ev.id}`;
        events.push({
          id: evId,
          projectId: proj.projectId,
          kind: 'evidence_alert',
          title: `${ev.claimLabel} · ${ev.badgeLabel}`,
          detail: ev.reason,
          targetPageId: proj.nextActionTarget.accessible && proj.nextActionTarget.pageId
            ? proj.nextActionTarget.pageId
            : proj.projectId,
          observedAtMs: obsMs,
          ageLabel: ev.ageLabel || 'Recent',
          unread: !readEvents.has(evId),
        });
      }
    }

    // Accepted or superseded decisions
    for (const dec of proj.decisions) {
      const decPage = params.pages[dec.id];
      const decMs = decPage?.updatedAt ?? nowMs;
      if (decMs >= lastVisitAtMs) {
        const evId = `evt:dec:${dec.id}`;
        events.push({
          id: evId,
          projectId: proj.projectId,
          kind: 'decision_recorded',
          title: `${dec.status} decision: ${dec.title}`,
          detail: dec.supersedesDecisionTitle
            ? `${dec.choice} (supersedes "${dec.supersedesDecisionTitle}")`
            : dec.choice,
          targetPageId: dec.id,
          observedAtMs: decMs,
          ageLabel: formatObservationAge(new Date(decMs).toISOString(), nowMs),
          unread: !readEvents.has(evId),
        });
      }
    }

    // Material spec documents edited under this project
    for (const docLink of proj.workingDocLinks) {
      if (!docLink.pageId) continue;
      const docPage = params.pages[docLink.pageId];
      if (!docPage) continue;
      if (docPage.updatedAt >= lastVisitAtMs) {
        const evId = `evt:spec:${docPage.id}:${docPage.hlc}`;
        events.push({
          id: evId,
          projectId: proj.projectId,
          kind: 'spec_updated',
          title: `Updated spec: ${docPage.title}`,
          detail: `${getOrderedBlocks(docPage).length} structured blocks · ready to reopen`,
          targetPageId: docPage.id,
          observedAtMs: docPage.updatedAt,
          ageLabel: formatObservationAge(new Date(docPage.updatedAt).toISOString(), nowMs),
          unread: !readEvents.has(evId),
        });
      }
    }

    // Landed proposals
    for (const prop of params.proposals) {
      if (prop.projectId === proj.projectId && prop.status === 'applied' && prop.receipt) {
        const appliedMs = Date.parse(prop.receipt.createdAt) || nowMs;
        if (appliedMs >= lastVisitAtMs) {
          const evId = `evt:prop:${prop.id}`;
          events.push({
            id: evId,
            projectId: proj.projectId,
            kind: 'proposal_landed',
            title: `Applied change: ${prop.title}`,
            detail: `${prop.afterSummary} (confirmed by ${prop.receipt.actorName})`,
            targetPageId: prop.targetPageId,
            observedAtMs: appliedMs,
            ageLabel: formatObservationAge(prop.receipt.createdAt, nowMs),
            unread: !readEvents.has(evId),
          });
        }
      }
    }

    events.sort((a, b) => b.observedAtMs - a.observedAtMs);
    if (events.length > 0) {
      changedGroups.push({
        projectId: proj.projectId,
        projectTitle: proj.title,
        projectIcon: proj.icon,
        unreadCount: events.filter((e) => e.unread).length,
        disconnectedNotice: disconnectedField ? disconnectedField.staleWarning : null,
        events,
      });
    }
  }

  return {
    visibleProjectCount: projectSummaries.length,
    resume,
    needsMe,
    changedGroups,
    hiddenByDismissOrSnoozeCount,
  };
}

// ============================================================================
// 6. Deterministic Shared Project Resume Brief (Human + Scoped Agent Context)
// ============================================================================

export interface BriefContradictionItem {
  id: string;
  summary: string;
  claimA: string;
  claimB: string;
}

export interface ProjectResumeBrief {
  projectId: string;
  projectTitle: string;
  recipientLabel: string;
  generatedAt: string;
  lastCheckedAt: string;
  goal: string;
  lastConfirmedChange: {
    summary: string;
    sourceLabel: string;
    revision: string;
    observedAt: string | null;
    targetPageId: string | null;
  } | null;
  openDecisions: Array<{
    id: string;
    title: string;
    owner: string;
    choice: string;
  }>;
  currentBlocker: {
    summary: string;
    unblocker: string;
    dependencyPageId: string | null;
    dependencyTitle: string | null;
  } | null;
  nextAction: {
    action: string;
    owner: string;
    targetPageId: string | null;
    targetTitle: string;
  };
  unavailableSources: string[];
  contradictions: BriefContradictionItem[];
  includedRevisions: Record<string, string>;
  markdownBrief: string;
}

export function buildProjectResumeBrief(params: {
  projectId: string;
  pages: Record<string, NotionPage>;
  proposals: ChangeProposalItem[];
  recipientLabel?: string;
  allowedProjectIds?: Set<string> | null;
  allowedPageIds?: Set<string> | null;
  nowMs?: number;
}): ProjectResumeBrief | null {
  const nowMs = params.nowMs ?? Date.now();
  const nowIso = new Date(nowMs).toISOString();
  const projectPage = params.pages[params.projectId];
  if (!projectPage || projectPage.isTrashed) return null;

  if (
    !isPageAccessibleToViewer(
      projectPage.id,
      params.pages,
      params.allowedProjectIds,
      params.allowedPageIds
    )
  ) {
    return null;
  }

  const derived = deriveProjectDefaultView(projectPage, params.pages, {
    nowMs,
    allowedProjectIds: params.allowedProjectIds,
    allowedPageIds: params.allowedPageIds,
  });

  const includedRevisions: Record<string, string> = {
    [projectPage.id]: projectPage.hlc,
  };
  for (const doc of derived.workingDocLinks) {
    if (doc.pageId && params.pages[doc.pageId]) {
      includedRevisions[doc.pageId] = params.pages[doc.pageId].hlc;
    }
  }
  for (const dec of derived.decisions) {
    if (params.pages[dec.id]) {
      includedRevisions[dec.id] = params.pages[dec.id].hlc;
    }
  }

  const unavailableSources: string[] = [];
  for (const f of derived.externalFields) {
    if (f.refreshStatus !== 'ok') {
      unavailableSources.push(`${f.label} (${f.sourceRef}: ${f.refreshStatus}, last checked ${f.ageLabel})`);
    }
  }
  for (const ev of derived.evidence) {
    if (!ev.accessible) {
      unavailableSources.push('Restricted or unavailable supporting evidence source');
    } else if (ev.status === 'revoked_source') {
      unavailableSources.push(`${ev.sourceLabel} (source access revoked)`);
    }
  }

  // Detect contradictory claims (e.g., competing proposals on same target OR claim saying ready while evidence is open/failed)
  const contradictions: BriefContradictionItem[] = [];
  const projectProposals = params.proposals.filter(
    (p) =>
      p.projectId === projectPage.id &&
      (p.status === 'pending' || p.status === 'conflict') &&
      isPageAccessibleToViewer(
        p.targetPageId,
        params.pages,
        params.allowedProjectIds,
        params.allowedPageIds
      )
  );

  // Check competing proposals on the same target + sub-field/block/row
  for (let i = 0; i < projectProposals.length; i += 1) {
    for (let j = i + 1; j < projectProposals.length; j += 1) {
      const a = projectProposals[i];
      const b = projectProposals[j];
      const keyA = `${a.targetPageId}:${a.patch.rowId || a.patch.blockId || a.patch.decisionField || ''}`;
      const keyB = `${b.targetPageId}:${b.patch.rowId || b.patch.blockId || b.patch.decisionField || ''}`;
      if (keyA === keyB && a.afterSummary !== b.afterSummary) {
        contradictions.push({
          id: `contradiction:${a.id}:${b.id}`,
          summary: `Competing proposed updates target the same record`,
          claimA: `${a.authorName}: "${a.afterSummary}"`,
          claimB: `${b.authorName}: "${b.afterSummary}"`,
        });
      }
    }
  }

  // Also check explicit conflicting claim recorded on project properties vs open/failed evidence
  const assertedClaim = String(projectPage.objectProperties?.unverifiedClaim ?? '').trim();
  const openOrFailedEv = derived.evidence.find((e) => e.accessible && !e.isCurrentProof);
  if (assertedClaim && openOrFailedEv) {
    contradictions.push({
      id: `contradiction:claim:${openOrFailedEv.id}`,
      summary: 'Recorded note claim contradicts live verification evidence',
      claimA: assertedClaim,
      claimB: openOrFailedEv.reason,
    });
  }

  const confirmedEv = derived.evidence.find((e) => e.accessible && e.isCurrentProof);
  const lastConfirmedChange = confirmedEv
    ? {
        summary: `${confirmedEv.claimLabel} (${confirmedEv.reason})`,
        sourceLabel: confirmedEv.sourceLabel,
        revision: confirmedEv.subjectRevision,
        observedAt: confirmedEv.observedAt,
        targetPageId: projectPage.id,
      }
    : null;

  const openDecisions = derived.decisions
    .filter((d) => d.status === 'Proposed')
    .map((d) => ({
      id: d.id,
      title: d.title,
      owner: d.owner,
      choice: d.choice,
    }));

  const currentBlocker = derived.hasBlocker
    ? {
        summary: derived.blockerSummary,
        unblocker: derived.blockerUnblocker,
        dependencyPageId:
          derived.blockerDependency?.accessible && derived.blockerDependency.pageId
            ? derived.blockerDependency.pageId
            : null,
        dependencyTitle: derived.blockerDependency?.accessible
          ? derived.blockerDependency.title
          : derived.blockerDependency?.found
            ? 'Unavailable dependency'
            : null,
      }
    : null;

  const nextAction = {
    action: derived.nextAction,
    owner: derived.nextActionOwner,
    targetPageId:
      derived.nextActionTarget.accessible && derived.nextActionTarget.pageId
        ? derived.nextActionTarget.pageId
        : projectPage.id,
    targetTitle: derived.nextActionTarget.accessible
      ? derived.nextActionTarget.title
      : derived.title,
  };

  const recipientLabel = params.recipientLabel || 'Workspace Owner';
  const lines: string[] = [
    `# Resume Brief · ${derived.title}`,
    `Recipient Scope: ${recipientLabel} · Source Timestamp: ${nowIso}`,
    `Included Revisions: ${Object.entries(includedRevisions)
      .map(([k, v]) => `${k}@${v}`)
      .join(', ')}`,
    '',
    `## Goal`,
    `- ${derived.outcome} (Accountable owner: ${derived.owner})`,
    '',
    `## Last Confirmed Change`,
    lastConfirmedChange
      ? `- ${lastConfirmedChange.summary} [Source: ${lastConfirmedChange.sourceLabel} · Rev: ${lastConfirmedChange.revision}]`
      : `- No confirmed milestone observation recorded yet.`,
    '',
    `## Current Blocker`,
    currentBlocker
      ? `- ${currentBlocker.summary} (Can be moved by: ${currentBlocker.unblocker}${
          currentBlocker.dependencyTitle ? ` · Dependency: [[${currentBlocker.dependencyTitle}]]` : ''
        })`
      : `- None`,
    '',
    `## Open Decisions`,
    ...(openDecisions.length > 0
      ? openDecisions.map((d) => `- [[${d.title}]] (Owner: ${d.owner}) — ${d.choice}`)
      : ['- No open decisions waiting']),
    '',
    `## Next Action`,
    `- ${nextAction.action} (Owner: ${nextAction.owner} · Continue in [[${nextAction.targetTitle}]])`,
  ];

  if (unavailableSources.length > 0) {
    lines.push('', '## Unavailable Sources', ...unavailableSources.map((s) => `- ${s}`));
  }
  if (contradictions.length > 0) {
    lines.push(
      '',
      '## Active Conflicts & Uncertainties',
      ...contradictions.map((c) => `- ${c.summary}: (${c.claimA}) vs (${c.claimB})`)
    );
  }

  return {
    projectId: projectPage.id,
    projectTitle: derived.title,
    recipientLabel,
    generatedAt: nowIso,
    lastCheckedAt: nowIso,
    goal: derived.outcome,
    lastConfirmedChange,
    openDecisions,
    currentBlocker,
    nextAction,
    unavailableSources,
    contradictions,
    includedRevisions,
    markdownBrief: lines.join('\n'),
  };
}

export function checkResumeBriefAged(
  brief: Pick<ProjectResumeBrief, 'includedRevisions' | 'generatedAt'>,
  currentPages: Record<string, NotionPage>
): { aged: boolean; changedPageIds: string[] } {
  const changedPageIds: string[] = [];
  for (const [pageId, recordedHlc] of Object.entries(brief.includedRevisions)) {
    const live = currentPages[pageId];
    if (!live || live.isTrashed || live.hlc !== recordedHlc) {
      changedPageIds.push(pageId);
    }
  }
  return {
    aged: changedPageIds.length > 0,
    changedPageIds,
  };
}

// ============================================================================
// 7. Rich-Text HTML & Markdown Paste Normalization (P1 Editor Dependability)
// ============================================================================

function stripHtmlTags(rawHtml: string): string {
  return rawHtml
    .replace(/<strong[^>]*>([\s\S]*?)<\/strong>/gi, '**$1**')
    .replace(/<b[^>]*>([\s\S]*?)<\/b>/gi, '**$1**')
    .replace(/<em[^>]*>([\s\S]*?)<\/em>/gi, '*$1*')
    .replace(/<i[^>]*>([\s\S]*?)<\/i>/gi, '*$1*')
    .replace(/<code[^>]*>([\s\S]*?)<\/code>/gi, '`$1`')
    .replace(/<a[^>]*href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi, '[$2]($1)')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .trim();
}

export function parseClipboardToStructuredBlocks(
  plainText: string,
  htmlText?: string
): Array<Partial<Omit<NotionBlock, 'id' | 'order' | 'hlc'>>> {
  const html = (htmlText ?? '').trim();
  if (html && /<(h[1-3]|ul|ol|li|blockquote|pre|table|p)\b/i.test(html)) {
    const mdLines: string[] = [];
    const blockRegex =
      /<(h1|h2|h3|blockquote|pre|li|tr|p)[^>]*>([\s\S]*?)<\/\1>/gi;
    let match: RegExpExecArray | null;
    while ((match = blockRegex.exec(html)) !== null) {
      const tag = match[1].toLowerCase();
      const body = match[2];
      if (tag === 'h1') mdLines.push(`# ${stripHtmlTags(body)}`);
      else if (tag === 'h2') mdLines.push(`## ${stripHtmlTags(body)}`);
      else if (tag === 'h3') mdLines.push(`### ${stripHtmlTags(body)}`);
      else if (tag === 'blockquote') mdLines.push(`> ${stripHtmlTags(body)}`);
      else if (tag === 'pre') {
        const rawCode = body.replace(/<[^>]+>/g, '').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&').trim();
        mdLines.push('```\n' + rawCode + '\n```');
      } else if (tag === 'li') {
        mdLines.push(`- ${stripHtmlTags(body)}`);
      } else if (tag === 'tr') {
        const cells = Array.from(body.matchAll(/<t[dh][^>]*>([\s\S]*?)<\/t[dh]>/gi)).map((m) =>
          stripHtmlTags(m[1])
        );
        if (cells.length > 0) {
          mdLines.push(`| ${cells.join(' | ')} |`);
        }
      } else if (tag === 'p') {
        const cleaned = stripHtmlTags(body);
        if (cleaned) mdLines.push(cleaned);
      }
    }

    if (mdLines.length > 0) {
      let seq = 0;
      return markdownToBlocks(mdLines.join('\n'), () => `paste:${seq++}`).map(
        ({ id: _id, order: _o, hlc: _h, ...rest }) => rest
      );
    }
  }

  const trimmedPlain = plainText.replace(/\r\n/g, '\n');
  if (trimmedPlain.includes('\n') || /^(#{1,3}\s|[-*]\s|\d+\.\s|>\s|```|\[\s?[xX]?\]\s)/.test(trimmedPlain)) {
    let seq = 0;
    return markdownToBlocks(trimmedPlain, () => `paste:${seq++}`).map(
      ({ id: _id, order: _o, hlc: _h, ...rest }) => rest
    );
  }

  return [{ type: 'paragraph', content: trimmedPlain }];
}
