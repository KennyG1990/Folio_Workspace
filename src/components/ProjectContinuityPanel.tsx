import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  Check,
  CheckCircle2,
  ChevronUp,
  Clock,
  Copy,
  ExternalLink,
  FileText,
  GitPullRequest,
  Link2,
  Lock,
  Plus,
  RefreshCw,
  Send,
  ShieldAlert,
  X,
} from 'lucide-react';
import type {
  ChangeProposalItem,
  NotionPage,
  PropertyValue,
} from '../types/notion';
import {
  buildProjectResumeBrief,
  checkResumeBriefAged,
  deriveDecisionRecordView,
  deriveProjectDefaultView,
  type ProjectResumeBrief,
} from '../lib/workspaceSwitchContinuity';
import {
  computeProjectInspectorSummary,
  formatFriendlyRevisionLabel,
  type ProjectInspectorTabId,
} from '../lib/friendlyUi';
import { isSafeUrl } from '../lib/markdown';
import type { ProposalReviewOutcome } from './HomeContinuityView';

interface ProjectContinuityPanelProps {
  page: NotionPage;
  allPages: Record<string, NotionPage>;
  proposals: ChangeProposalItem[];
  currentUserName: string;
  readOnly?: boolean;
  onNavigatePage: (pageId: string) => void;
  onUpdatePageMeta: (
    patch: Partial<Pick<NotionPage, 'objectProperties' | 'title'>>
  ) => void;
  onReviewProposal?: (
    proposal: ChangeProposalItem,
    decision: 'approve' | 'request_revision' | 'dismiss',
    reviewerNote?: string
  ) => Promise<ProposalReviewOutcome>;
  onCreateDecisionForProject?: (
    projectId: string,
    supersedesDecisionId?: string | null
  ) => void;
  onHandBriefToAgentBoard?: (markdown: string, summaryTitle: string) => void;
  onOpenClientPortal?: () => void;
}

type BriefRecipientScope = 'owner' | 'collaborator' | 'scoped_agent';

export function ProjectContinuityPanel({
  page,
  allPages,
  proposals,
  currentUserName,
  readOnly = false,
  onNavigatePage,
  onUpdatePageMeta,
  onReviewProposal,
  onCreateDecisionForProject,
  onHandBriefToAgentBoard,
  onOpenClientPortal,
}: ProjectContinuityPanelProps) {
  const [ownerInput, setOwnerInput] = useState('');
  const [briefScope, setBriefScope] = useState<BriefRecipientScope>('owner');
  const [assembledBrief, setAssembledBrief] = useState<ProjectResumeBrief | null>(null);
  const [copiedBrief, setCopiedBrief] = useState(false);
  const [handedBrief, setHandedBrief] = useState(false);
  const [busyProposalId, setBusyProposalId] = useState<string | null>(null);
  const [proposalNotes, setProposalNotes] = useState<Record<string, string>>({});
  const [proposalFeedback, setProposalFeedback] = useState<
    Record<string, ProposalReviewOutcome>
  >({});
  const [editingFolioField, setEditingFolioField] = useState<string | null>(null);
  const [folioFieldDraft, setFolioFieldDraft] = useState('');
  const [activeInspectorTab, setActiveInspectorTab] =
    useState<ProjectInspectorTabId | null>(null);
  const [userTouchedTabForPageId, setUserTouchedTabForPageId] = useState<string | null>(null);

  // Compute scope sets when testing collaborator vs MCP-exposed agent access
  const briefAccessFilter = useMemo(() => {
    if (briefScope === 'owner') {
      return {
        recipientLabel: `Workspace Owner (${currentUserName || 'Riley'})`,
        allowedProjectIds: null,
        allowedPageIds: null,
      };
    }
    if (briefScope === 'collaborator') {
      const nonRestrictedIds = new Set(
        Object.values(allPages)
          .filter((p) => !p.isTrashed && !p.tags?.includes('restricted-private'))
          .map((p) => p.id)
      );
      nonRestrictedIds.add(page.id);
      return {
        recipientLabel: 'Single-Project Collaborator',
        allowedProjectIds: new Set([page.id]),
        allowedPageIds: nonRestrictedIds,
      };
    }
    // scoped_agent: strictly pages explicitly exposed to MCP (`mcpExposed: true`) + this project if exposed
    const mcpIds = new Set(
      Object.values(allPages)
        .filter((p) => !p.isTrashed && Boolean(p.mcpExposed))
        .map((p) => p.id)
    );
    mcpIds.add(page.id);
    return {
      recipientLabel: 'Scoped Agent (MCP-Consented Pages Only)',
      allowedProjectIds: new Set([page.id]),
      allowedPageIds: mcpIds,
    };
  }, [allPages, briefScope, currentUserName, page.id]);

  // Assemble deterministic Resume Brief when project or scope changes (keeps snapshot to detect subsequent HLC aging)
  useEffect(() => {
    if (page.objectType !== 'project') {
      setAssembledBrief(null);
      return;
    }
    const fresh = buildProjectResumeBrief({
      projectId: page.id,
      pages: allPages,
      proposals,
      recipientLabel: briefAccessFilter.recipientLabel,
      allowedProjectIds: briefAccessFilter.allowedProjectIds,
      allowedPageIds: briefAccessFilter.allowedPageIds,
    });
    setAssembledBrief(fresh);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [page.id, page.objectType, briefScope, proposals.length]);

  const refreshBriefNow = () => {
    const fresh = buildProjectResumeBrief({
      projectId: page.id,
      pages: allPages,
      proposals,
      recipientLabel: briefAccessFilter.recipientLabel,
      allowedProjectIds: briefAccessFilter.allowedProjectIds,
      allowedPageIds: briefAccessFilter.allowedPageIds,
    });
    setAssembledBrief(fresh);
  };

  const briefAgeCheck = useMemo(() => {
    if (!assembledBrief) return { aged: false, changedPageIds: [] as string[] };
    return checkResumeBriefAged(assembledBrief, allPages);
  }, [allPages, assembledBrief]);

  const projView = useMemo(
    () => (page.objectType === 'project' ? deriveProjectDefaultView(page, allPages) : null),
    [allPages, page]
  );

  const projectProposals = useMemo(
    () => (page.objectType === 'project' ? proposals.filter((p) => p.projectId === page.id) : []),
    [page.id, page.objectType, proposals]
  );

  const inspectorSummary = useMemo(() => {
    if (!projView) {
      return { tabs: [], recommendedInitialTab: null, totalAttentionCount: 0 };
    }
    return computeProjectInspectorSummary({
      evidenceCount: projView.evidence.length,
      openEvidenceCount: projView.evidence.filter((ev) => !ev.isCurrentProof).length,
      proposalCount: projectProposals.length,
      actionableProposalCount: projectProposals.filter(
        (p) => p.status === 'pending' || p.status === 'conflict'
      ).length,
      conflictProposalCount: projectProposals.filter((p) => p.status === 'conflict').length,
      externalFieldCount: projView.externalFields.length,
      staleExternalCount: projView.externalFields.filter((f) => Boolean(f.staleWarning)).length,
      hasResumeBrief: Boolean(assembledBrief),
      briefContradictionCount: assembledBrief?.contradictions.length ?? 0,
      briefAged: briefAgeCheck.aged,
    });
  }, [assembledBrief, briefAgeCheck.aged, projView, projectProposals]);

  // Reset inspector tab when navigating to a new project page
  useEffect(() => {
    if (userTouchedTabForPageId !== page.id) {
      setActiveInspectorTab(inspectorSummary.recommendedInitialTab);
    }
  }, [inspectorSummary.recommendedInitialTab, page.id, userTouchedTabForPageId]);

  // ==========================================================================
  // Decision Object View (`page.objectType === 'decision'`)
  // ==========================================================================
  if (page.objectType === 'decision') {
    const dec = deriveDecisionRecordView(page, allPages);
    const statusColor =
      dec.status === 'Accepted'
        ? 'text-[#16A34A] dark:text-emerald-400 font-semibold'
        : dec.status === 'Proposed'
          ? 'text-[#D97706] dark:text-amber-400 font-semibold'
          : 'text-[#757470] dark:text-[#9B9A97] font-medium';

    return (
      <section
        data-testid="decision-continuity-panel"
        aria-label="Decision record and lineage"
        className="mt-4 rounded-2xl border border-black/[0.06] bg-[#F7F7F5]/90 p-5 dark:border-white/[0.075] dark:bg-[#202020]"
      >
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-black/[0.06] pb-3.5 dark:border-white/[0.07]">
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <span className="font-semibold text-[#2C2B28] dark:text-[#ECEBE8]">
              Decision
            </span>
            <span aria-hidden="true" className="text-[#B4B3AE]">·</span>
            <span data-testid="decision-status-label" className={statusColor}>
              {dec.status}
            </span>
            <span aria-hidden="true" className="text-[#B4B3AE]">·</span>
            {dec.ownerMissing ? (
              <span className="inline-flex items-center gap-1 font-medium text-[#DC2626] dark:text-red-400">
                <AlertTriangle className="h-3 w-3" />
                Needs owner
              </span>
            ) : (
              <span className="text-[#5A5852] dark:text-[#A5A4A0]">
                {dec.owner}
              </span>
            )}
            <span aria-hidden="true" className="text-[#B4B3AE]">·</span>
            <span className="font-mono tabular-nums text-[#757470] dark:text-[#9B9A97]">
              {dec.effectiveDate}
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {dec.projectId && allPages[dec.projectId] && (
              <button
                type="button"
                onClick={() => onNavigatePage(dec.projectId!)}
                className="text-xs font-medium text-[#2383E2] whitespace-nowrap shrink-0 hover:underline"
              >
                {allPages[dec.projectId].icon} {allPages[dec.projectId].title}
              </button>
            )}
            {!readOnly && dec.status === 'Proposed' && (
              <button
                type="button"
                data-testid="decision-accept-btn"
                onClick={() =>
                  onUpdatePageMeta({
                    objectProperties: {
                      ...(page.objectProperties ?? {}),
                      status: 'Accepted',
                      effectiveDate: new Date().toISOString().slice(0, 10),
                    },
                  })
                }
                className="inline-flex h-8 items-center gap-1.5 rounded-xl bg-[#16A34A] px-3 text-xs font-semibold text-white whitespace-nowrap shrink-0 transition-colors hover:bg-[#15803D]"
              >
                <Check className="h-3.5 w-3.5" />
                Accept Decision
              </button>
            )}
            {!readOnly && onCreateDecisionForProject && dec.projectId && (
              <button
                type="button"
                data-testid="decision-supersede-btn"
                onClick={() => onCreateDecisionForProject(dec.projectId!, page.id)}
                className="inline-flex h-8 items-center gap-1 rounded-xl border border-black/[0.09] bg-white px-3 text-xs font-medium text-[#2C2B28] whitespace-nowrap shrink-0 transition-colors hover:bg-black/[0.03] dark:border-white/[0.12] dark:bg-[#282828] dark:text-[#E6E5E1]"
              >
                Supersede…
              </button>
            )}
          </div>
        </div>

        <div className="mt-4 grid grid-cols-1 gap-4 text-xs sm:grid-cols-3">
          <div>
            <div className="font-medium text-[#757470] dark:text-[#9B9A97]">Chosen approach</div>
            <p className="mt-1 leading-relaxed font-medium text-[#2C2B28] dark:text-[#E6E5E1]">
              {dec.choice}
            </p>
          </div>
          <div>
            <div className="font-medium text-[#757470] dark:text-[#9B9A97]">Why</div>
            <p className="mt-1 leading-relaxed text-[#5A5852] dark:text-[#A5A4A0]">
              {dec.rationale}
            </p>
          </div>
          <div>
            <div className="font-medium text-[#757470] dark:text-[#9B9A97]">
              Alternatives considered
            </div>
            <p className="mt-1 leading-relaxed text-[#5A5852] dark:text-[#A5A4A0]">
              {dec.alternativesConsidered}
            </p>
          </div>
        </div>

        {/* Decision Supersession Lineage */}
        {(dec.supersedesDecisionId || dec.supersededByDecisionIds.length > 0) && (
          <div
            data-testid="decision-lineage-bar"
            className="mt-4 flex flex-wrap items-center gap-x-4 gap-y-1.5 border-t border-black/[0.06] pt-3 text-xs text-[#757470] dark:border-white/[0.07] dark:text-[#9B9A97]"
          >
            <span className="font-medium text-[#2C2B28] dark:text-[#E6E5E1]">History:</span>
            {dec.supersedesDecisionId && (
              <span>
                Replaces{' '}
                <button
                  type="button"
                  data-testid="decision-supersedes-link"
                  onClick={() => onNavigatePage(dec.supersedesDecisionId!)}
                  className="font-medium text-[#2383E2] underline underline-offset-2 hover:opacity-80"
                >
                  {dec.supersedesDecisionTitle || dec.supersedesDecisionId}
                </button>
              </span>
            )}
            {dec.supersededByDecisionIds.length > 0 && (
              <span>
                Replaced by{' '}
                {dec.supersededByDecisionIds.map((id, idx) => (
                  <React.Fragment key={id}>
                    {idx > 0 && ', '}
                    <button
                      type="button"
                      data-testid={`decision-superseded-by-link-${id}`}
                      onClick={() => onNavigatePage(id)}
                      className="font-medium text-[#D97706] underline underline-offset-2 hover:opacity-80 dark:text-amber-400"
                    >
                      {dec.supersededByTitles[idx] || id}
                    </button>
                  </React.Fragment>
                ))}
              </span>
            )}
          </div>
        )}
      </section>
    );
  }

  // ==========================================================================
  // Project Default Page Continuity View (`page.objectType === 'project'`)
  // ==========================================================================
  if (page.objectType !== 'project' || !projView) {
    return null;
  }

  const proj = projView;

  const handleAssignOwner = (e: React.FormEvent) => {
    e.preventDefault();
    if (!ownerInput.trim()) return;
    const nextProps: Record<string, PropertyValue> = {
      ...(page.objectProperties ?? {}),
      owner: ownerInput.trim(),
    };
    onUpdatePageMeta({ objectProperties: nextProps });
    setOwnerInput('');
  };

  const handleSaveFolioAuthorityField = (fieldKey: string) => {
    const specs = proj.externalFields.map(
      ({ editableInFolio: _e, ageLabel: _a, staleWarning: _s, ...raw }) =>
        raw.field === fieldKey
          ? {
              ...raw,
              lastValue: folioFieldDraft,
              lastObservedAt: new Date().toISOString(),
            }
          : raw
    );
    onUpdatePageMeta({
      objectProperties: {
        ...(page.objectProperties ?? {}),
        externalFieldsJson: JSON.stringify(specs),
      },
    });
    setEditingFolioField(null);
  };

  const triggerProposalReview = async (
    proposal: ChangeProposalItem,
    decision: 'approve' | 'request_revision' | 'dismiss'
  ) => {
    if (!onReviewProposal) return;
    setBusyProposalId(proposal.id);
    try {
      const res = await onReviewProposal(
        proposal,
        decision,
        proposalNotes[proposal.id]
      );
      setProposalFeedback((prev) => ({ ...prev, [proposal.id]: res }));
    } finally {
      setBusyProposalId(null);
    }
  };

  const toggleInspectorTab = (tabId: ProjectInspectorTabId) => {
    setUserTouchedTabForPageId(page.id);
    setActiveInspectorTab((prev) => (prev === tabId ? null : tabId));
  };

  return (
    <section
      data-testid="project-continuity-panel"
      aria-label="Project continuity overview, evidence, proposals, and resume brief"
      className="mt-5 overflow-hidden rounded-2xl border border-black/[0.06] bg-[#F7F7F5]/90 p-5 sm:p-6 dark:border-white/[0.075] dark:bg-[#202020]"
    >
      {/* 1. Calm Project Summary Card */}
      <div className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-black/[0.06] pb-3.5 dark:border-white/[0.07]">
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <span className="font-semibold text-[#2C2B28] dark:text-[#ECEBE8]">
              {proj.stage}
            </span>
            <span aria-hidden="true" className="text-[#B4B3AE]">·</span>
            {proj.ownerMissing ? (
              <span
                data-testid="project-missing-owner-alert"
                className="inline-flex items-center gap-1 font-semibold text-[#DC2626] dark:text-red-400"
              >
                <AlertTriangle className="h-3.5 w-3.5" />
                Needs accountable owner
              </span>
            ) : (
              <span className="text-[#5A5852] dark:text-[#B4B3AE]">
                Owner: <strong className="font-medium text-[#2C2B28] dark:text-[#EAE9E5]">{proj.owner}</strong>
              </span>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {proj.repositoryUrl && isSafeUrl(proj.repositoryUrl) && (
              <a
                href={proj.repositoryUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex h-8 items-center gap-1 rounded-xl px-2.5 text-xs font-medium text-[#5A5852] whitespace-nowrap shrink-0 transition-colors hover:bg-black/[0.04] hover:text-[#2383E2] dark:text-[#B4B3AE] dark:hover:bg-white/[0.06]"
              >
                <span>Repository</span>
                <ExternalLink className="h-3 w-3" />
              </a>
            )}
            {page.objectType === 'project' && onOpenClientPortal && (
              <button
                type="button"
                data-testid="project-client-portal-btn"
                onClick={onOpenClientPortal}
                className="inline-flex h-8 items-center gap-1.5 rounded-xl border border-black/[0.09] bg-white px-3 text-xs font-medium text-[#2C2B28] whitespace-nowrap shrink-0 transition-colors hover:bg-black/[0.03] dark:border-white/[0.12] dark:bg-[#282828] dark:text-[#E6E5E1]"
              >
                <Link2 className="h-3.5 w-3.5" />
                <span>Client Portal</span>
              </button>
            )}
            {!readOnly && onCreateDecisionForProject && (
              <button
                type="button"
                data-testid="project-new-decision-btn"
                onClick={() => onCreateDecisionForProject(page.id, null)}
                className="inline-flex h-8 items-center gap-1 rounded-xl border border-black/[0.09] bg-white px-3 text-xs font-medium text-[#2C2B28] whitespace-nowrap shrink-0 transition-colors hover:bg-black/[0.03] dark:border-white/[0.12] dark:bg-[#282828] dark:text-[#E6E5E1]"
              >
                <Plus className="h-3.5 w-3.5" />
                New Decision
              </button>
            )}
          </div>
        </div>

        {proj.ownerMissing && !readOnly && (
          <form onSubmit={handleAssignOwner} className="flex flex-wrap items-center gap-2">
            <input
              type="text"
              aria-label="Assign project owner"
              value={ownerInput}
              onChange={(e) => setOwnerInput(e.target.value)}
              placeholder="Assign owner (e.g., Riley)..."
              className="h-8.5 w-60 rounded-xl border border-black/[0.1] bg-white px-3 text-xs text-[#2C2B28] outline-none focus:border-[#2383E2] dark:border-white/[0.14] dark:bg-[#191919] dark:text-[#E6E5E1]"
            />
            <button
              type="submit"
              className="h-8.5 rounded-xl bg-[#2C2B28] px-3.5 text-xs font-medium text-white whitespace-nowrap shrink-0 dark:bg-[#EAE9E5] dark:text-[#191919]"
            >
              Assign Owner
            </button>
          </form>
        )}

        <p className="text-[14px] font-medium leading-relaxed text-[#2C2B28] dark:text-[#ECEBE8]">
          {proj.outcome}
        </p>

        <div className="grid grid-cols-1 gap-4 border-t border-black/[0.055] pt-4 md:grid-cols-2 dark:border-white/[0.065]">
          {/* Next Step */}
          <div className="space-y-2">
            <div className="text-xs font-medium text-[#757470] dark:text-[#9B9A97]">
              Next step · {proj.nextActionOwner}
            </div>
            <p className="text-[13px] leading-relaxed font-medium text-[#2C2B28] dark:text-[#E6E5E1]">
              {proj.nextAction}
            </p>
            <div className="flex flex-wrap items-center gap-2 pt-0.5">
              {proj.nextActionTarget.accessible && proj.nextActionTarget.pageId && (
                <button
                  type="button"
                  data-testid="project-continue-next-action-btn"
                  onClick={() => onNavigatePage(proj.nextActionTarget.pageId!)}
                  className="inline-flex h-8.5 items-center gap-1.5 rounded-xl bg-[#2383E2] px-3.5 text-xs font-semibold text-white whitespace-nowrap shrink-0 transition-colors hover:bg-[#1B6EC2]"
                >
                  <span>Continue in {proj.nextActionTarget.title}</span>
                  <ArrowRight className="h-3.5 w-3.5" />
                </button>
              )}
              {proj.currentWorkItem.accessible &&
                proj.currentWorkItem.pageId &&
                proj.currentWorkItem.pageId !== proj.nextActionTarget.pageId && (
                  <button
                    type="button"
                    onClick={() => onNavigatePage(proj.currentWorkItem.pageId!)}
                    className="inline-flex h-8.5 items-center gap-1 rounded-xl border border-black/[0.09] bg-white px-3 text-xs font-medium text-[#2C2B28] whitespace-nowrap shrink-0 hover:bg-black/[0.03] dark:border-white/[0.12] dark:bg-[#282828] dark:text-[#E6E5E1]"
                  >
                    <FileText className="h-3.5 w-3.5 opacity-70" />
                    {proj.currentWorkItem.title}
                  </button>
                )}
            </div>
          </div>

          {/* Current Blocker */}
          <div className="space-y-1.5">
            <div className="text-xs font-medium text-[#757470] dark:text-[#9B9A97]">
              Status &amp; blockers
            </div>
            {proj.hasBlocker ? (
              <div data-testid="project-blocker-box" className="space-y-1 text-xs">
                <p className="leading-relaxed font-medium text-[#DC2626] dark:text-red-400">
                  {proj.blockerSummary}
                </p>
                <div className="flex flex-wrap items-center gap-1.5 text-[#5A5852] dark:text-[#A5A4A0]">
                  <span>Unblocked by <strong>{proj.blockerUnblocker}</strong></span>
                  {proj.blockerDependency && (
                    <>
                      <span aria-hidden="true">·</span>
                      {proj.blockerDependency.accessible && proj.blockerDependency.pageId ? (
                        <button
                          type="button"
                          data-testid="project-blocker-dependency-link"
                          onClick={() => onNavigatePage(proj.blockerDependency!.pageId!)}
                          className="font-medium text-[#2383E2] underline underline-offset-2 hover:opacity-80"
                        >
                          {proj.blockerDependency.title}
                        </button>
                      ) : (
                        <span className="italic text-[#757470]">
                          {proj.blockerDependency.title}
                        </span>
                      )}
                    </>
                  )}
                </div>
              </div>
            ) : (
              <p className="text-xs text-[#16A34A] dark:text-emerald-400">
                Clear — no active blockers.
              </p>
            )}
          </div>
        </div>

        {/* Related Docs & Decisions */}
        {(proj.workingDocLinks.length > 0 || proj.decisions.length > 0) && (
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 border-t border-black/[0.055] pt-3 text-xs dark:border-white/[0.065]">
            {proj.workingDocLinks.length > 0 && (
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-[#757470] dark:text-[#9B9A97]">Docs:</span>
                {proj.workingDocLinks.map((doc, idx) => (
                  <React.Fragment key={`${doc.pageId}-${idx}`}>
                    {idx > 0 && <span aria-hidden="true" className="text-[#B4B3AE]">·</span>}
                    <button
                      type="button"
                      onClick={() => doc.pageId && onNavigatePage(doc.pageId)}
                      className="font-medium text-[#2C2B28] underline decoration-black/20 underline-offset-2 hover:text-[#2383E2] dark:text-[#E6E5E1] dark:decoration-white/20"
                    >
                      {doc.icon} {doc.title}
                    </button>
                  </React.Fragment>
                ))}
              </div>
            )}

            {proj.decisions.length > 0 && (
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-[#757470] dark:text-[#9B9A97]">Decisions:</span>
                {proj.decisions.map((d, idx) => (
                  <React.Fragment key={d.id}>
                    {idx > 0 && <span aria-hidden="true" className="text-[#B4B3AE]">·</span>}
                    <button
                      type="button"
                      onClick={() => onNavigatePage(d.id)}
                      className="font-medium text-[#2C2B28] underline decoration-black/20 underline-offset-2 hover:text-[#2383E2] dark:text-[#E6E5E1] dark:decoration-white/20"
                    >
                      {d.icon} {d.title} ({d.status})
                    </button>
                  </React.Fragment>
                ))}
              </div>
            )}
          </div>
        )}
      </div>

      {/* 2. macOS-Style Segmented Power Bar (Keeps deep tools 1 click away without crowding the document) */}
      {inspectorSummary.tabs.length > 0 && (
        <div className="mt-4 border-t border-black/[0.055] pt-3.5 dark:border-white/[0.065]">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div
              role="tablist"
              aria-label="Project engineering details"
              data-testid="project-inspector-tablist"
              className="inline-flex flex-wrap items-center gap-1 rounded-xl bg-black/[0.045] p-1 dark:bg-white/[0.06]"
            >
              {inspectorSummary.tabs.map((tab) => {
                const isSelected = activeInspectorTab === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    role="tab"
                    data-testid={`project-tab-${tab.id}`}
                    aria-selected={isSelected}
                    onClick={() => toggleInspectorTab(tab.id)}
                    className={`inline-flex h-7.5 items-center gap-1.5 rounded-lg px-3 text-xs font-medium whitespace-nowrap shrink-0 transition-colors ${
                      isSelected
                        ? 'bg-white text-[#2C2B28] shadow-2xs dark:bg-[#2E2E2E] dark:text-white'
                        : 'text-[#666560] hover:text-[#2C2B28] dark:text-[#A5A4A0] dark:hover:text-white'
                    }`}
                  >
                    <span>{tab.label}</span>
                    {tab.badgeCount > 0 && (
                      <span
                        className={`font-mono text-[11px] tabular-nums ${
                          tab.needsAttention
                            ? 'font-semibold text-[#D97706] dark:text-amber-400'
                            : 'opacity-70'
                        }`}
                      >
                        {tab.badgeCount}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>

            {activeInspectorTab && (
              <button
                type="button"
                onClick={() => {
                  setUserTouchedTabForPageId(page.id);
                  setActiveInspectorTab(null);
                }}
                className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-xs text-[#757470] whitespace-nowrap shrink-0 transition-colors hover:bg-black/[0.04] hover:text-[#2C2B28] dark:text-[#9B9A97] dark:hover:bg-white/[0.06] dark:hover:text-white"
              >
                <ChevronUp className="h-3.5 w-3.5" />
                Hide details
              </button>
            )}
          </div>

          {/* Active Segmented Panel Content */}
          {activeInspectorTab === 'verification' && proj.evidence.length > 0 && (
            <div
              data-testid="project-evidence-table"
              className="mt-3.5 space-y-2"
            >
              <div className="flex flex-wrap items-center justify-between gap-2 px-0.5 text-[11.5px] text-[#757470] dark:text-[#9B9A97]">
                <span>Milestone proof &amp; version checks</span>
                <span>Proof on an earlier commit never marks a newer release as confirmed</span>
              </div>

              <div className="overflow-x-auto rounded-xl bg-white dark:bg-[#191919]">
                <table className="w-full min-w-[560px] border-collapse text-left text-xs">
                  <thead>
                    <tr className="border-b border-black/[0.06] text-[11px] font-medium text-[#757470] dark:border-white/[0.07] dark:text-[#9B9A97]">
                      <th className="px-4 py-2.5">Milestone</th>
                      <th className="px-4 py-2.5">Source &amp; check</th>
                      <th className="px-4 py-2.5">Version</th>
                      <th className="px-4 py-2.5">Observed</th>
                      <th className="px-4 py-2.5">Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-black/[0.05] dark:divide-white/[0.06]">
                    {proj.evidence.map((ev) => {
                      const friendlySubject = formatFriendlyRevisionLabel(ev.subjectRevision);
                      const friendlyExpected = ev.expectedRevision
                        ? formatFriendlyRevisionLabel(ev.expectedRevision)
                        : null;
                      return (
                        <tr key={ev.id} data-testid={`evidence-row-${ev.id}`}>
                          <td className="px-4 py-2.5 font-medium text-[#2C2B28] dark:text-[#E6E5E1]">
                            <div>{ev.claimLabel}</div>
                            {ev.milestoneLabel && (
                              <div className="text-[11px] font-normal text-[#757470] dark:text-[#9B9A97]">
                                {ev.milestoneLabel}
                              </div>
                            )}
                          </td>
                          <td className="px-4 py-2.5 text-[#5A5852] dark:text-[#A5A4A0]">
                            {ev.accessible ? (
                              <div>
                                <div>{ev.sourceLabel}</div>
                                <div className="text-[11px] text-[#757470] dark:text-[#9B9A97]">
                                  {ev.method}
                                </div>
                              </div>
                            ) : (
                              <span className="inline-flex items-center gap-1 text-[#757470]">
                                <Lock className="h-3 w-3" />
                                Restricted source
                              </span>
                            )}
                          </td>
                          <td className="px-4 py-2.5 font-mono text-[11px] tabular-nums text-[#5A5852] dark:text-[#A5A4A0]">
                            {ev.accessible ? (
                              <>
                                <span title={friendlySubject.technicalDetail}>
                                  {friendlySubject.shortLabel}
                                </span>
                                {friendlyExpected &&
                                  ev.expectedRevision !== ev.subjectRevision && (
                                    <span
                                      title={friendlyExpected.technicalDetail}
                                      className="block text-[#D97706] dark:text-amber-400"
                                    >
                                      target: {friendlyExpected.shortLabel}
                                    </span>
                                  )}
                              </>
                            ) : (
                              '—'
                            )}
                          </td>
                          <td className="px-4 py-2.5 font-mono text-[11px] tabular-nums text-[#757470] dark:text-[#9B9A97]">
                            {ev.accessible ? `${ev.ageLabel} · ${ev.recordedBy}` : '—'}
                          </td>
                          <td className="px-4 py-2.5">
                            {!ev.accessible ? (
                              <span className="inline-flex items-center gap-1 text-[#757470] dark:text-[#9B9A97]">
                                <Lock className="h-3.5 w-3.5" />
                                Unavailable
                              </span>
                            ) : ev.isCurrentProof ? (
                              <span className="inline-flex items-center gap-1 font-medium text-[#16A34A] dark:text-emerald-400">
                                <CheckCircle2 className="h-3.5 w-3.5" />
                                {ev.badgeLabel}
                              </span>
                            ) : (
                              <div>
                                <span className="inline-flex items-center gap-1 font-medium text-[#D97706] dark:text-amber-400">
                                  <Clock className="h-3.5 w-3.5" />
                                  {ev.badgeLabel}
                                </span>
                                <div className="mt-0.5 text-[11px] text-[#757470] dark:text-[#9B9A97]">
                                  {ev.reason}
                                </div>
                              </div>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {activeInspectorTab === 'proposals' && projectProposals.length > 0 && (
            <div
              data-testid="project-proposals-section"
              className="mt-3.5 divide-y divide-black/[0.055] overflow-hidden rounded-xl bg-white dark:divide-white/[0.065] dark:bg-[#191919]"
            >
              {projectProposals.map((prop) => {
                const isActionable = prop.status === 'pending' || prop.status === 'conflict';
                const fb = proposalFeedback[prop.id];
                const friendlyReceiptRev = prop.receipt?.resultingRevision
                  ? formatFriendlyRevisionLabel(prop.receipt.resultingRevision)
                  : null;
                return (
                  <div
                    key={prop.id}
                    data-testid={`project-proposal-card-${prop.id}`}
                    className="p-4 text-xs"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <GitPullRequest className="h-3.5 w-3.5 text-[#2383E2]" />
                        <span className="font-semibold text-[#2C2B28] dark:text-[#ECEBE8]">
                          {prop.title}
                        </span>
                        <span aria-hidden="true" className="text-[#B4B3AE]">·</span>
                        <span className="text-[#757470] dark:text-[#9B9A97]">
                          by {prop.authorName}
                        </span>
                      </div>

                      <button
                        type="button"
                        onClick={() => onNavigatePage(prop.targetPageId)}
                        className="font-medium text-[#2383E2] whitespace-nowrap shrink-0 hover:underline"
                      >
                        Open target page
                      </button>
                    </div>

                    {prop.status === 'conflict' && (
                      <div className="mt-2.5 rounded-xl bg-red-500/[0.07] px-3 py-2 text-[11.5px] text-[#DC2626] dark:text-red-300">
                        <strong>Needs review:</strong>{' '}
                        {prop.conflictSummary ||
                          'Target page changed after this proposal was drafted; compare below.'}
                      </div>
                    )}

                    <div className="mt-2.5 grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                      <div className="rounded-xl bg-[#F7F7F5] p-3 font-mono text-[11px] whitespace-pre-wrap text-[#5A5852] dark:bg-[#222222] dark:text-[#A5A4A0]">
                        <span className="mb-1 block font-sans font-medium text-[#757470]">
                          Current
                        </span>
                        {prop.beforeSummary}
                      </div>
                      <div className="rounded-xl bg-[#2383E2]/[0.07] p-3 font-mono text-[11px] whitespace-pre-wrap text-[#2C2B28] dark:bg-[#2383E2]/[0.14] dark:text-[#E6E5E1]">
                        <span className="mb-1 block font-sans font-medium text-[#2383E2] dark:text-[#7EB9F0]">
                          Proposed change
                        </span>
                        {prop.afterSummary}
                      </div>
                    </div>

                    {isActionable && !readOnly && onReviewProposal && (
                      <div className="mt-3 flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                        <input
                          type="text"
                          aria-label={`Note for ${prop.title}`}
                          value={proposalNotes[prop.id] ?? ''}
                          onChange={(e) =>
                            setProposalNotes((prev) => ({ ...prev, [prop.id]: e.target.value }))
                          }
                          placeholder="Add an optional note..."
                          className="h-8 flex-1 rounded-xl border border-black/[0.09] bg-transparent px-3 text-xs outline-none focus:border-[#2383E2] dark:border-white/[0.12]"
                        />
                        <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                          <button
                            type="button"
                            data-testid={`project-approve-proposal-${prop.id}`}
                            disabled={busyProposalId === prop.id}
                            onClick={() => void triggerProposalReview(prop, 'approve')}
                            className="inline-flex h-8 items-center gap-1 rounded-xl bg-[#16A34A] px-3 text-xs font-semibold text-white whitespace-nowrap shrink-0 hover:bg-[#15803D] disabled:opacity-50"
                          >
                            <Check className="h-3.5 w-3.5" />
                            Approve &amp; Apply
                          </button>
                          <button
                            type="button"
                            disabled={busyProposalId === prop.id}
                            onClick={() => void triggerProposalReview(prop, 'request_revision')}
                            className="inline-flex h-8 items-center rounded-xl border border-black/[0.1] px-3 text-xs font-medium text-[#2C2B28] whitespace-nowrap shrink-0 hover:bg-black/[0.03] dark:border-white/[0.14] dark:text-[#E6E5E1]"
                          >
                            Request Revision
                          </button>
                          <button
                            type="button"
                            disabled={busyProposalId === prop.id}
                            onClick={() => void triggerProposalReview(prop, 'dismiss')}
                            className="inline-flex h-8 items-center gap-1 rounded-xl px-2.5 text-xs text-[#757470] whitespace-nowrap shrink-0 hover:bg-black/[0.05] dark:text-[#9B9A97]"
                          >
                            <X className="h-3.5 w-3.5" />
                            Dismiss
                          </button>
                        </div>
                      </div>
                    )}

                    {prop.receipt && (
                      <div className="mt-2 flex flex-wrap items-center gap-2 text-[11px] text-[#757470] dark:text-[#9B9A97]">
                        <span>{prop.receipt.reasonSummary}</span>
                        {friendlyReceiptRev && (
                          <button
                            type="button"
                            title={friendlyReceiptRev.technicalDetail}
                            onClick={() => onNavigatePage(prop.targetPageId)}
                            className="tabular-nums text-[#2383E2] underline underline-offset-2"
                          >
                            Confirmed ({friendlyReceiptRev.shortLabel})
                          </button>
                        )}
                      </div>
                    )}

                    {fb && (
                      <div
                        className={`mt-1.5 text-[11.5px] ${
                          fb.ok
                            ? 'text-[#16A34A] dark:text-emerald-400'
                            : 'text-[#DC2626] dark:text-red-400'
                        }`}
                      >
                        {fb.message}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}

          {activeInspectorTab === 'sync' && proj.externalFields.length > 0 && (
            <div
              data-testid="project-external-authority-section"
              className="mt-3.5 divide-y divide-black/[0.055] overflow-hidden rounded-xl bg-white dark:divide-white/[0.065] dark:bg-[#191919]"
            >
              {proj.externalFields.map((field) => (
                <div
                  key={field.field}
                  className="flex flex-col gap-1.5 px-4 py-3 text-xs sm:flex-row sm:items-center sm:justify-between"
                >
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="font-medium text-[#2C2B28] dark:text-[#E6E5E1]">
                        {field.label}:
                      </span>
                      {editingFolioField === field.field ? (
                        <span className="inline-flex items-center gap-1.5">
                          <input
                            type="text"
                            aria-label={`Edit ${field.label}`}
                            value={folioFieldDraft}
                            onChange={(e) => setFolioFieldDraft(e.target.value)}
                            className="h-7 rounded-lg border border-[#2383E2] bg-transparent px-2.5 text-xs outline-none"
                          />
                          <button
                            type="button"
                            onClick={() => handleSaveFolioAuthorityField(field.field)}
                            className="rounded-lg bg-[#2383E2] px-2.5 py-1 text-[11px] font-medium text-white"
                          >
                            Save
                          </button>
                        </span>
                      ) : (
                        <span className="font-mono text-[11.5px] text-[#2C2B28] dark:text-[#E6E5E1]">
                          {field.lastValue}
                        </span>
                      )}
                    </div>
                    {field.staleWarning && (
                      <div className="mt-0.5 flex items-center gap-1 text-[11px] text-[#D97706] dark:text-amber-300">
                        <ShieldAlert className="h-3 w-3 shrink-0" />
                        <span>{field.staleWarning}</span>
                      </div>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center gap-2 text-[11px] text-[#757470] shrink-0 dark:text-[#9B9A97]">
                    <span>
                      Source: <strong className="font-medium text-[#2C2B28] dark:text-[#E6E5E1]">{field.authority}</strong> ·{' '}
                      {field.editableInFolio ? 'Editable here' : 'Synced read-only'}
                    </span>
                    <span aria-hidden="true">·</span>
                    <span className="font-mono tabular-nums">{field.ageLabel}</span>
                    {field.editableInFolio && !readOnly && editingFolioField !== field.field && (
                      <button
                        type="button"
                        onClick={() => {
                          setFolioFieldDraft(field.lastValue);
                          setEditingFolioField(field.field);
                        }}
                        className="font-medium text-[#2383E2] hover:underline"
                      >
                        Edit
                      </button>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}

          {activeInspectorTab === 'brief' && assembledBrief && (
            <div
              data-testid="project-resume-brief"
              className="mt-3.5 space-y-2.5"
            >
              <div className="flex flex-col gap-2.5 sm:flex-row sm:items-center sm:justify-between">
                <div className="text-[11.5px] text-[#757470] dark:text-[#9B9A97]">
                  Live context assembled automatically for teammates or scoped MCP agents
                </div>

                <div className="flex flex-wrap items-center gap-1.5">
                  <div className="flex items-center rounded-xl bg-black/[0.045] p-0.5 dark:bg-white/[0.07]">
                    {(
                      [
                        { id: 'owner', label: 'Owner' },
                        { id: 'collaborator', label: 'Collaborator' },
                        { id: 'scoped_agent', label: 'Scoped Agent' },
                      ] as const
                    ).map((opt) => (
                      <button
                        key={opt.id}
                        type="button"
                        data-testid={`brief-scope-${opt.id}`}
                        onClick={() => setBriefScope(opt.id)}
                        className={`rounded-lg px-2.5 py-1 text-[11px] font-medium whitespace-nowrap shrink-0 transition-colors ${
                          briefScope === opt.id
                            ? 'bg-white text-[#2C2B28] shadow-2xs dark:bg-[#2E2E2E] dark:text-white'
                            : 'text-[#757470] hover:text-[#2C2B28] dark:text-[#9B9A97] dark:hover:text-white'
                        }`}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>

                  <button
                    type="button"
                    data-testid="copy-resume-brief-btn"
                    onClick={async () => {
                      try {
                        await navigator.clipboard.writeText(assembledBrief.markdownBrief);
                        setCopiedBrief(true);
                        window.setTimeout(() => setCopiedBrief(false), 1800);
                      } catch {
                        // Ignore clipboard permission failure
                      }
                    }}
                    className="inline-flex h-8 items-center gap-1 rounded-xl border border-black/[0.09] bg-white px-3 text-xs font-medium text-[#2C2B28] whitespace-nowrap shrink-0 hover:bg-black/[0.03] dark:border-white/[0.12] dark:bg-[#282828] dark:text-[#E6E5E1]"
                  >
                    <Copy className="h-3 w-3" />
                    {copiedBrief ? 'Copied' : 'Copy'}
                  </button>

                  {onHandBriefToAgentBoard && (
                    <button
                      type="button"
                      data-testid="hand-brief-to-agents-btn"
                      onClick={() => {
                        onHandBriefToAgentBoard(
                          assembledBrief.markdownBrief,
                          `Resume Brief: ${proj.title}`
                        );
                        setHandedBrief(true);
                        window.setTimeout(() => setHandedBrief(false), 2000);
                      }}
                      className="inline-flex h-8 items-center gap-1 rounded-xl bg-[#2C2B28] px-3 text-xs font-medium text-white whitespace-nowrap shrink-0 hover:opacity-90 dark:bg-[#EAE9E5] dark:text-[#191919]"
                    >
                      <Send className="h-3 w-3" />
                      {handedBrief ? 'Sent to Chat' : 'Send to Chat'}
                    </button>
                  )}
                </div>
              </div>

              {briefAgeCheck.aged && (
                <div
                  data-testid="resume-brief-aged-banner"
                  className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-amber-500/[0.08] px-3.5 py-2 text-xs text-[#D97706] dark:text-amber-300"
                >
                  <span>
                    <strong>Out of date:</strong> {briefAgeCheck.changedPageIds.length} source page
                    {briefAgeCheck.changedPageIds.length === 1 ? '' : 's'} changed since{' '}
                    <span className="font-mono tabular-nums">
                      {assembledBrief.generatedAt.slice(11, 19)}
                    </span>
                    .
                  </span>
                  <button
                    type="button"
                    data-testid="refresh-aged-brief-btn"
                    onClick={refreshBriefNow}
                    className="inline-flex items-center gap-1 font-semibold underline underline-offset-2 whitespace-nowrap shrink-0"
                  >
                    <RefreshCw className="h-3 w-3" />
                    Refresh Brief
                  </button>
                </div>
              )}

              {assembledBrief.contradictions.length > 0 && (
                <div
                  data-testid="resume-brief-contradictions"
                  className="space-y-1 rounded-xl bg-red-500/[0.06] px-3.5 py-2.5 text-xs text-[#DC2626] dark:text-red-300"
                >
                  <div className="font-semibold">
                    Competing updates ({assembledBrief.contradictions.length})
                  </div>
                  {assembledBrief.contradictions.map((c) => (
                    <div key={c.id} className="text-[11.5px]">
                      {c.summary}: <span className="font-mono">{c.claimA}</span>
                      {' vs '}
                      <span className="font-mono">{c.claimB}</span>
                    </div>
                  ))}
                </div>
              )}

              {assembledBrief.unavailableSources.length > 0 && (
                <div
                  data-testid="resume-brief-unavailable-sources"
                  className="text-xs text-[#757470] dark:text-[#9B9A97]"
                >
                  <strong className="font-medium text-[#2C2B28] dark:text-[#E6E5E1]">
                    Filtered out for this viewer ({assembledBrief.unavailableSources.length}):
                  </strong>{' '}
                  {assembledBrief.unavailableSources.join(' · ')}
                </div>
              )}

              <pre
                data-testid="resume-brief-markdown"
                className="max-h-56 overflow-y-auto rounded-xl bg-white p-3.5 font-mono text-[11px] leading-relaxed whitespace-pre-wrap text-[#2C2B28] dark:bg-[#191919] dark:text-[#E6E5E1]"
              >
                {assembledBrief.markdownBrief}
              </pre>
            </div>
          )}
        </div>
      )}
    </section>
  );
}
