import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  Check,
  Clock,
  EyeOff,
  FileText,
  FolderKanban,
  GitPullRequest,
  Plus,
  RefreshCw,
  RotateCcw,
  ShieldAlert,
  Sparkles,
  X,
} from 'lucide-react';
import type {
  ApplicationReceiptItem,
  ChangeProposalItem,
  NotionPage,
  PageCommentThreadRecord,
  WorkspaceNotificationRecord,
} from '../types/notion';
import {
  buildHomeContinuityModel,
  resolveOwningProjectId,
  type HomeNeedsMeItem,
} from '../lib/workspaceSwitchContinuity';

export interface ProposalReviewOutcome {
  ok: boolean;
  status: number;
  conflict?: boolean;
  denied?: boolean;
  alreadyAppliedReplay?: boolean;
  proposal?: ChangeProposalItem;
  receipt?: ApplicationReceiptItem;
  message: string;
}

interface HomeContinuityViewProps {
  pages: Record<string, NotionPage>;
  proposals: ChangeProposalItem[];
  currentUserName: string;
  lastActiveProjectId: string | null;
  lastActivePageId: string | null;
  onOpenPage: (pageId: string, projectId?: string | null) => void;
  onOpenProjectsDirectory: () => void;
  onCreateProject: () => void;
  onStartEmptyWorkspace: () => void;
  onLoadSampleProjects: () => void;
  onReviewProposal: (
    proposal: ChangeProposalItem,
    decision: 'approve' | 'request_revision' | 'dismiss',
    reviewerNote?: string
  ) => Promise<ProposalReviewOutcome>;
  onRefreshProposals: () => void;
  openCommentThreads?: PageCommentThreadRecord[];
  unreadMentions?: WorkspaceNotificationRecord[];
  onOpenCommentsOnPage?: (pageId: string, projectId?: string | null) => void;
}

interface PersistedHomeTriageState {
  dismissedIds: string[];
  snoozedUntilById: Record<string, number>;
  readEventIds: string[];
  lastVisitAtMs: number;
}

const HOME_TRIAGE_STORAGE_KEY = 'folio_home_triage_v1';

function loadHomeTriageState(): PersistedHomeTriageState {
  if (typeof window === 'undefined') {
    return {
      dismissedIds: [],
      snoozedUntilById: {},
      readEventIds: [],
      lastVisitAtMs: Date.now() - 7 * 24 * 3600 * 1000,
    };
  }
  try {
    const raw = window.localStorage.getItem(HOME_TRIAGE_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<PersistedHomeTriageState>;
      return {
        dismissedIds: Array.isArray(parsed.dismissedIds) ? parsed.dismissedIds : [],
        snoozedUntilById:
          parsed.snoozedUntilById && typeof parsed.snoozedUntilById === 'object'
            ? parsed.snoozedUntilById
            : {},
        readEventIds: Array.isArray(parsed.readEventIds) ? parsed.readEventIds : [],
        lastVisitAtMs:
          typeof parsed.lastVisitAtMs === 'number'
            ? parsed.lastVisitAtMs
            : Date.now() - 7 * 24 * 3600 * 1000,
      };
    }
  } catch {
    // Ignore storage read failure
  }
  return {
    dismissedIds: [],
    snoozedUntilById: {},
    readEventIds: [],
    lastVisitAtMs: Date.now() - 7 * 24 * 3600 * 1000,
  };
}

export function HomeContinuityView({
  pages,
  proposals,
  currentUserName,
  lastActiveProjectId,
  lastActivePageId,
  onOpenPage,
  onOpenProjectsDirectory,
  onCreateProject,
  onStartEmptyWorkspace,
  onLoadSampleProjects,
  onReviewProposal,
  onRefreshProposals,
  openCommentThreads = [],
  unreadMentions = [],
  onOpenCommentsOnPage,
}: HomeContinuityViewProps) {
  const [triage, setTriage] = useState<PersistedHomeTriageState>(() => loadHomeTriageState());
  const [scopeProjectId, setScopeProjectId] = useState<string>('all');
  const [expandedProposalIds, setExpandedProposalIds] = useState<Record<string, boolean>>({
    prop_seed_doc_1: true,
  });
  const [noteByProposalId, setNoteByProposalId] = useState<Record<string, string>>({});
  const [busyProposalId, setBusyProposalId] = useState<string | null>(null);
  const [reviewFeedback, setReviewFeedback] = useState<Record<string, ProposalReviewOutcome>>({});

  useEffect(() => {
    try {
      window.localStorage.setItem(HOME_TRIAGE_STORAGE_KEY, JSON.stringify(triage));
    } catch {
      // Ignore storage quota failure
    }
  }, [triage]);

  const allProjects = useMemo(
    () =>
      Object.values(pages)
        .filter((p) => !p.isTrashed && p.objectType === 'project')
        .sort((a, b) => b.updatedAt - a.updatedAt),
    [pages]
  );

  // Reset scope if selected project was trashed or removed
  useEffect(() => {
    if (scopeProjectId !== 'all' && !allProjects.some((p) => p.id === scopeProjectId)) {
      setScopeProjectId('all');
    }
  }, [allProjects, scopeProjectId]);

  const allowedProjectIds = useMemo(
    () => (scopeProjectId === 'all' ? null : new Set([scopeProjectId])),
    [scopeProjectId]
  );

  const dismissedSet = useMemo(() => new Set(triage.dismissedIds), [triage.dismissedIds]);
  const readEventSet = useMemo(() => new Set(triage.readEventIds), [triage.readEventIds]);

  const model = useMemo(
    () =>
      buildHomeContinuityModel({
        pages,
        proposals,
        currentUserName,
        lastActiveProjectId,
        lastActivePageId,
        lastVisitAtMs: triage.lastVisitAtMs,
        dismissedItemIds: dismissedSet,
        snoozedUntilById: triage.snoozedUntilById,
        readEventIds: readEventSet,
        allowedProjectIds,
      }),
    [
      allowedProjectIds,
      currentUserName,
      dismissedSet,
      lastActivePageId,
      lastActiveProjectId,
      pages,
      proposals,
      readEventSet,
      triage.lastVisitAtMs,
      triage.snoozedUntilById,
    ]
  );

  const liveSignalItems = useMemo(() => {
    const nowMs = Date.now();
    const extra: Array<
      HomeNeedsMeItem & { signalKind: 'comment_thread' | 'mention' }
    > = [];
    let hiddenExtra = 0;

    for (const thread of openCommentThreads) {
      if (thread.status !== 'open') continue;
      const targetPage = pages[thread.pageId];
      if (!targetPage || targetPage.isTrashed) continue;
      const projId = resolveOwningProjectId(targetPage.id, pages) ?? targetPage.id;
      if (allowedProjectIds && !allowedProjectIds.has(projId)) continue;
      const proj = pages[projId] ?? targetPage;
      const itemId = `needs_thread_${thread.id}`;
      const snoozedUntil = triage.snoozedUntilById[itemId] ?? 0;
      if (dismissedSet.has(itemId) || snoozedUntil > nowMs) {
        hiddenExtra += 1;
        continue;
      }
      const lastMsg = thread.messages[thread.messages.length - 1];
      extra.push({
        id: itemId,
        kind: 'decision',
        signalKind: 'comment_thread',
        projectId: proj.id,
        projectTitle: proj.title,
        projectIcon: proj.icon,
        title: `Unresolved thread on ${targetPage.title}`,
        summary: lastMsg
          ? `${lastMsg.authorName}: "${lastMsg.bodyMarkdown}"${thread.anchorQuote ? ` · Anchor: "${thread.anchorQuote}"` : ''}`
          : thread.anchorQuote || 'Open inline discussion awaiting resolution',
        owner: currentUserName || 'Riley',
        targetPageId: targetPage.id,
        createdAtMs: Date.parse(thread.updatedAt) || targetPage.updatedAt,
      });
    }

    for (const mention of unreadMentions) {
      if (!mention.pageId) continue;
      if (
        mention.threadId &&
        openCommentThreads.some((t) => t.id === mention.threadId && t.status === 'open')
      ) {
        continue;
      }
      const targetPage = pages[mention.pageId];
      if (!targetPage || targetPage.isTrashed) continue;
      const projId = resolveOwningProjectId(targetPage.id, pages) ?? targetPage.id;
      if (allowedProjectIds && !allowedProjectIds.has(projId)) continue;
      const proj = pages[projId] ?? targetPage;
      const itemId = `needs_mention_${mention.id}`;
      const snoozedUntil = triage.snoozedUntilById[itemId] ?? 0;
      if (dismissedSet.has(itemId) || snoozedUntil > nowMs) {
        hiddenExtra += 1;
        continue;
      }
      extra.push({
        id: itemId,
        kind: 'decision',
        signalKind: 'mention',
        projectId: proj.id,
        projectTitle: proj.title,
        projectIcon: proj.icon,
        title: mention.title,
        summary: mention.body,
        owner: mention.recipient || currentUserName || 'Riley',
        targetPageId: targetPage.id,
        createdAtMs: Date.parse(mention.createdAt) || targetPage.updatedAt,
      });
    }

    return { items: extra, hiddenExtra };
  }, [
    allowedProjectIds,
    currentUserName,
    dismissedSet,
    openCommentThreads,
    pages,
    triage.snoozedUntilById,
    unreadMentions,
  ]);

  const combinedNeedsMe = useMemo(
    () => [...model.needsMe, ...liveSignalItems.items],
    [liveSignalItems.items, model.needsMe]
  );
  const totalHiddenCount = model.hiddenByDismissOrSnoozeCount + liveSignalItems.hiddenExtra;

  const proposalsById = useMemo(() => {
    const map: Record<string, ChangeProposalItem> = {};
    for (const p of proposals) {
      map[p.id] = p;
    }
    return map;
  }, [proposals]);

  const recentReceipts = useMemo(() => {
    return proposals
      .filter(
        (p) =>
          p.receipt &&
          (!allowedProjectIds || allowedProjectIds.has(p.projectId)) &&
          (p.status === 'applied' ||
            p.status === 'conflict' ||
            p.status === 'revision_requested' ||
            p.status === 'denied')
      )
      .slice(0, 4);
  }, [allowedProjectIds, proposals]);

  const handleDismissItem = (itemId: string) => {
    setTriage((prev) => ({
      ...prev,
      dismissedIds: Array.from(new Set([...prev.dismissedIds, itemId])),
    }));
  };

  const handleSnoozeItem = (itemId: string) => {
    const until = Date.now() + 4 * 3600 * 1000;
    setTriage((prev) => ({
      ...prev,
      snoozedUntilById: {
        ...prev.snoozedUntilById,
        [itemId]: until,
      },
    }));
  };

  const handleRestoreHidden = () => {
    setTriage((prev) => ({
      ...prev,
      dismissedIds: [],
      snoozedUntilById: {},
    }));
  };

  const handleMarkEventRead = (eventId: string) => {
    setTriage((prev) => ({
      ...prev,
      readEventIds: Array.from(new Set([...prev.readEventIds, eventId])),
    }));
  };

  const handleMarkGroupRead = (eventIds: string[]) => {
    setTriage((prev) => ({
      ...prev,
      readEventIds: Array.from(new Set([...prev.readEventIds, ...eventIds])),
    }));
  };

  const handleProposalAction = async (
    proposal: ChangeProposalItem,
    decision: 'approve' | 'request_revision' | 'dismiss'
  ) => {
    setBusyProposalId(proposal.id);
    try {
      const outcome = await onReviewProposal(
        proposal,
        decision,
        noteByProposalId[proposal.id]
      );
      setReviewFeedback((prev) => ({ ...prev, [proposal.id]: outcome }));
      if (outcome.conflict) {
        setExpandedProposalIds((prev) => ({ ...prev, [proposal.id]: true }));
      }
    } finally {
      setBusyProposalId(null);
    }
  };

  const totalUnreadChanges = useMemo(
    () => model.changedGroups.reduce((sum, g) => sum + g.unreadCount, 0),
    [model.changedGroups]
  );

  return (
    <div
      data-testid="home-continuity-view"
      className="mx-auto w-full max-w-[1080px] px-4 py-7 sm:px-8 sm:py-9"
    >
      {/* Workspace Header & Scope Bar */}
      <div className="flex flex-col gap-4 border-b border-black/[0.08] pb-6 sm:flex-row sm:items-end sm:justify-between dark:border-white/[0.09]">
        <div className="min-w-0">
          <div className="text-xs font-medium text-[#787774] dark:text-[#9B9A97]">
            Daily Workspace · {currentUserName || 'Riley'}
          </div>
          <h1 className="mt-1 text-2xl font-bold tracking-[-0.02em] text-[#37352F] sm:text-[28px] dark:text-[#ECEBE8]">
            Home
          </h1>
          <p className="mt-1 max-w-2xl text-sm text-[#5A5852] dark:text-[#A5A4A0]">
            Resume active work in one click, clear decisions and agent proposals waiting on you, and inspect material changes since your last session.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {allProjects.length > 0 && (
            <label className="flex items-center gap-1.5 text-xs text-[#787774] dark:text-[#9B9A97]">
              <span className="whitespace-nowrap">Scope:</span>
              <select
                aria-label="Filter Home by accessible project scope"
                data-testid="home-project-scope-select"
                value={scopeProjectId}
                onChange={(e) => setScopeProjectId(e.target.value)}
                className="h-8 max-w-[220px] truncate rounded-md border border-black/[0.1] bg-white px-2.5 text-xs font-medium text-[#37352F] outline-none focus:border-[#2383E2] dark:border-white/[0.12] dark:bg-[#222222] dark:text-[#E6E5E1]"
              >
                <option value="all">All Accessible Projects ({allProjects.length})</option>
                {allProjects.map((proj) => (
                  <option key={proj.id} value={proj.id}>
                    {proj.icon} {proj.title} (Single-project scope)
                  </option>
                ))}
              </select>
            </label>
          )}

          <button
            type="button"
            data-testid="home-create-project-btn"
            onClick={onCreateProject}
            className="inline-flex h-8 items-center gap-1.5 rounded-md bg-[#37352F] px-3 text-xs font-medium text-white whitespace-nowrap shrink-0 transition-colors hover:bg-[#262520] dark:bg-[#E6E5E1] dark:text-[#191919] dark:hover:bg-white"
          >
            <Plus className="h-3.5 w-3.5" />
            Create Project
          </button>
        </div>
      </div>

      {/* Empty Workspace Onboarding State */}
      {model.visibleProjectCount === 0 ? (
        <section
          data-testid="home-empty-workspace"
          className="mt-8 rounded-lg border border-black/[0.08] bg-[#FBFBFA] p-6 sm:p-8 dark:border-white/[0.09] dark:bg-[#202020]"
        >
          <div className="max-w-xl">
            <h2 className="text-lg font-semibold text-[#37352F] dark:text-[#ECEBE8]">
              Start your first active project
            </h2>
            <p className="mt-1.5 text-sm leading-relaxed text-[#5A5852] dark:text-[#A5A4A0]">
              Projects in Folio connect a clear accountable owner, one-sentence outcome, verified milestone evidence, decisions, and reviewable agent proposals on one screen.
            </p>
            <div className="mt-5 flex flex-wrap items-center gap-3">
              <button
                type="button"
                data-testid="empty-create-project-btn"
                onClick={onCreateProject}
                className="inline-flex h-9 items-center gap-1.5 rounded-md bg-[#2383E2] px-4 text-xs font-semibold text-white whitespace-nowrap shrink-0 transition-colors hover:bg-[#1B6EC2]"
              >
                <Plus className="h-4 w-4" />
                Create Project
              </button>
              <button
                type="button"
                data-testid="empty-load-samples-btn"
                onClick={onLoadSampleProjects}
                className="inline-flex h-9 items-center gap-1.5 rounded-md border border-black/[0.12] bg-white px-4 text-xs font-medium text-[#37352F] whitespace-nowrap shrink-0 transition-colors hover:bg-black/[0.04] dark:border-white/[0.14] dark:bg-[#262626] dark:text-[#E6E5E1] dark:hover:bg-white/[0.06]"
              >
                <Sparkles className="h-3.5 w-3.5 text-[#2383E2]" />
                Load Sample Projects (Explicit Demo Data)
              </button>
            </div>
          </div>
        </section>
      ) : (
        <div className="mt-8 space-y-10">
          {/* 01. Resume */}
          {model.resume && (
            <section aria-labelledby="home-resume-heading" data-testid="home-resume-section">
              <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                <h2
                  id="home-resume-heading"
                  className="text-sm font-semibold text-[#37352F] dark:text-[#ECEBE8]"
                >
                  01. Resume Where You Left Off
                </h2>
                <button
                  type="button"
                  onClick={onOpenProjectsDirectory}
                  className="text-xs font-medium text-[#2383E2] whitespace-nowrap shrink-0 hover:underline"
                >
                  View all {model.visibleProjectCount} project{model.visibleProjectCount === 1 ? '' : 's'}
                </button>
              </div>

              <div className="rounded-lg border border-black/[0.08] bg-[#FBFBFA] p-5 dark:border-white/[0.09] dark:bg-[#202020]">
                <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
                  <div className="min-w-0 space-y-1.5">
                    <div className="flex flex-wrap items-center gap-2 text-xs text-[#787774] dark:text-[#9B9A97]">
                      <span>Active project</span>
                      <span aria-hidden="true">·</span>
                      <button
                        type="button"
                        data-testid="home-resume-project-btn"
                        onClick={() => onOpenPage(model.resume!.projectId, model.resume!.projectId)}
                        className="font-medium text-[#37352F] underline decoration-black/20 underline-offset-2 hover:text-[#2383E2] dark:text-[#E6E5E1] dark:decoration-white/20"
                      >
                        {model.resume.projectIcon} {model.resume.projectTitle}
                      </button>
                    </div>

                    <div className="text-base font-semibold text-[#37352F] dark:text-[#ECEBE8]">
                      {model.resume.activeDocumentIcon} {model.resume.activeDocumentTitle}
                    </div>

                    <p className="text-xs leading-relaxed text-[#5A5852] dark:text-[#A5A4A0]">
                      <span className="font-medium text-[#37352F] dark:text-[#E6E5E1]">Next action:</span>{' '}
                      {model.resume.nextAction}
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    <button
                      type="button"
                      data-testid="home-resume-continue-btn"
                      onClick={() =>
                        onOpenPage(model.resume!.activeDocumentId, model.resume!.projectId)
                      }
                      className="inline-flex h-9 items-center gap-2 rounded-md bg-[#2383E2] px-4 text-xs font-semibold text-white whitespace-nowrap shrink-0 transition-colors hover:bg-[#1B6EC2]"
                    >
                      <span>Continue Active Document</span>
                      <ArrowRight className="h-3.5 w-3.5" />
                    </button>
                    <button
                      type="button"
                      data-testid="home-open-project-overview-btn"
                      onClick={() => onOpenPage(model.resume!.projectId, model.resume!.projectId)}
                      className="inline-flex h-9 items-center gap-1.5 rounded-md border border-black/[0.1] bg-white px-3.5 text-xs font-medium text-[#37352F] whitespace-nowrap shrink-0 transition-colors hover:bg-black/[0.04] dark:border-white/[0.12] dark:bg-[#262626] dark:text-[#E6E5E1] dark:hover:bg-white/[0.06]"
                    >
                      <FolderKanban className="h-3.5 w-3.5 opacity-75" />
                      Project Page
                    </button>
                  </div>
                </div>
              </div>
            </section>
          )}

          {/* 02. Waiting on You */}
          <section aria-labelledby="home-needs-me-heading" data-testid="home-needs-me-section">
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <h2
                  id="home-needs-me-heading"
                  className="text-sm font-semibold text-[#37352F] dark:text-[#ECEBE8]"
                >
                  02. Waiting on You
                </h2>
                <span className="font-mono text-xs tabular-nums text-[#787774] dark:text-[#9B9A97]">
                  ({combinedNeedsMe.length})
                </span>
              </div>

              <div className="flex items-center gap-3 text-xs">
                {totalHiddenCount > 0 && (
                  <button
                    type="button"
                    data-testid="home-restore-hidden-btn"
                    onClick={handleRestoreHidden}
                    className="inline-flex items-center gap-1 text-[#787774] whitespace-nowrap shrink-0 hover:text-[#37352F] dark:text-[#9B9A97] dark:hover:text-white"
                  >
                    <RotateCcw className="h-3 w-3" />
                    <span className="tabular-nums">
                      Restore {totalHiddenCount} snoozed/dismissed
                    </span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={onRefreshProposals}
                  className="inline-flex items-center gap-1 text-[#787774] whitespace-nowrap shrink-0 hover:text-[#37352F] dark:text-[#9B9A97] dark:hover:text-white"
                >
                  <RefreshCw className="h-3 w-3" />
                  Refresh queue
                </button>
              </div>
            </div>

            {combinedNeedsMe.length === 0 ? (
              <div className="rounded-lg border border-black/[0.08] bg-white px-5 py-6 text-xs text-[#787774] dark:border-white/[0.09] dark:bg-[#191919] dark:text-[#9B9A97]">
                No open blockers, unresolved comment threads, @mentions, proposed decisions, or agent change proposals waiting on you in this scope.
              </div>
            ) : (
              <div className="divide-y divide-black/[0.07] rounded-lg border border-black/[0.08] bg-white dark:divide-white/[0.08] dark:border-white/[0.09] dark:bg-[#191919]">
                {combinedNeedsMe.map((item) => {
                  const signalKind = (item as { signalKind?: 'comment_thread' | 'mention' }).signalKind;
                  const linkedProposal = item.proposalId
                    ? proposalsById[item.proposalId]
                    : undefined;
                  const isDiffOpen = linkedProposal
                    ? Boolean(
                        expandedProposalIds[linkedProposal.id] ||
                          linkedProposal.status === 'conflict'
                      )
                    : false;
                  const feedback = linkedProposal
                    ? reviewFeedback[linkedProposal.id]
                    : undefined;

                  const kindLabel =
                    signalKind === 'comment_thread'
                      ? 'Unresolved thread (@mention)'
                      : signalKind === 'mention'
                        ? 'Unread @mention'
                        : item.kind === 'blocker'
                          ? 'Blocker'
                          : item.kind === 'decision'
                            ? 'Decision awaiting sign-off'
                            : linkedProposal?.status === 'conflict'
                              ? 'Proposal conflict'
                              : 'Agent change proposal';

                  const kindTone =
                    item.kind === 'blocker' || linkedProposal?.status === 'conflict'
                      ? 'text-[#DC2626] dark:text-red-400 font-medium'
                      : signalKind === 'comment_thread' || signalKind === 'mention'
                        ? 'text-[#2383E2] font-medium'
                        : item.kind === 'decision'
                          ? 'text-[#D97706] dark:text-amber-400 font-medium'
                          : 'text-[#2383E2] font-medium';

                  return (
                    <div
                      key={item.id}
                      data-testid={`needs-me-item-${item.id}`}
                      className="p-4 sm:px-5"
                    >
                      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                        <div className="min-w-0 space-y-1">
                          <div className="flex flex-wrap items-center gap-1.5 text-xs text-[#787774] dark:text-[#9B9A97]">
                            <span className={kindTone}>{kindLabel}</span>
                            <span aria-hidden="true">·</span>
                            <button
                              type="button"
                              onClick={() => onOpenPage(item.projectId, item.projectId)}
                              className="hover:text-[#37352F] hover:underline dark:hover:text-white"
                            >
                              {item.projectIcon} {item.projectTitle}
                            </button>
                            <span aria-hidden="true">·</span>
                            <span>Owner: {item.owner}</span>
                          </div>

                          <div className="text-sm font-semibold text-[#37352F] dark:text-[#ECEBE8]">
                            {item.title}
                          </div>

                          <p className="text-xs leading-relaxed text-[#5A5852] dark:text-[#A5A4A0]">
                            {item.summary}
                          </p>
                        </div>

                        <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                          {linkedProposal && (
                            <button
                              type="button"
                              data-testid={`toggle-proposal-diff-${linkedProposal.id}`}
                              aria-expanded={isDiffOpen}
                              onClick={() =>
                                setExpandedProposalIds((prev) => ({
                                  ...prev,
                                  [linkedProposal.id]: !isDiffOpen,
                                }))
                              }
                              className="inline-flex h-7 items-center gap-1 rounded border border-[#2383E2]/35 bg-[#2383E2]/[0.07] px-2.5 text-xs font-medium text-[#2383E2] whitespace-nowrap shrink-0 transition-colors hover:bg-[#2383E2]/[0.14]"
                            >
                              <GitPullRequest className="h-3.5 w-3.5" />
                              {isDiffOpen ? 'Hide Diff' : 'Review Diff'}
                            </button>
                          )}

                          <button
                            type="button"
                            data-testid={`open-needs-me-${item.id}`}
                            onClick={() => {
                              if (signalKind === 'comment_thread' && onOpenCommentsOnPage) {
                                onOpenCommentsOnPage(item.targetPageId, item.projectId);
                              } else {
                                onOpenPage(item.targetPageId, item.projectId);
                              }
                            }}
                            className="inline-flex h-7 items-center gap-1 rounded border border-black/[0.1] px-2.5 text-xs font-medium text-[#37352F] whitespace-nowrap shrink-0 transition-colors hover:bg-black/[0.04] dark:border-white/[0.12] dark:text-[#E6E5E1] dark:hover:bg-white/[0.06]"
                          >
                            <FileText className="h-3.5 w-3.5 opacity-70" />
                            {signalKind === 'comment_thread' ? 'Open Thread' : 'Open'}
                          </button>

                          <button
                            type="button"
                            data-testid={`snooze-needs-me-${item.id}`}
                            onClick={() => handleSnoozeItem(item.id)}
                            title="Snooze for 4 hours without changing item status"
                            className="inline-flex h-7 items-center gap-1 rounded px-2 text-xs text-[#787774] whitespace-nowrap shrink-0 transition-colors hover:bg-black/[0.05] hover:text-[#37352F] dark:text-[#9B9A97] dark:hover:bg-white/[0.07] dark:hover:text-white"
                          >
                            <Clock className="h-3 w-3" />
                            Snooze
                          </button>

                          <button
                            type="button"
                            data-testid={`dismiss-needs-me-${item.id}`}
                            onClick={() => handleDismissItem(item.id)}
                            title="Dismiss from Home without mutating underlying status"
                            className="inline-flex h-7 items-center gap-1 rounded px-2 text-xs text-[#787774] whitespace-nowrap shrink-0 transition-colors hover:bg-black/[0.05] hover:text-[#37352F] dark:text-[#9B9A97] dark:hover:bg-white/[0.07] dark:hover:text-white"
                          >
                            <EyeOff className="h-3 w-3" />
                            Dismiss
                          </button>
                        </div>
                      </div>

                      {/* Inline Proposal Diff & Approval Controls */}
                      {linkedProposal && isDiffOpen && (
                        <div
                          data-testid={`proposal-review-panel-${linkedProposal.id}`}
                          className="mt-3.5 border-t border-black/[0.07] pt-3.5 dark:border-white/[0.08]"
                        >
                          <div className="flex flex-wrap items-center gap-2 text-[11.5px] text-[#787774] dark:text-[#9B9A97]">
                            <span>
                              Author: <strong className="font-medium text-[#37352F] dark:text-[#E6E5E1]">{linkedProposal.authorName}</strong>
                            </span>
                            <span aria-hidden="true">·</span>
                            <span>Type: {linkedProposal.proposalType.replace('_', ' ')}</span>
                            <span aria-hidden="true">·</span>
                            <span className="font-mono tabular-nums">
                              Base rev: {linkedProposal.baseRevision}
                            </span>
                            {linkedProposal.sourceRefs.length > 0 && (
                              <>
                                <span aria-hidden="true">·</span>
                                <span>
                                  Sources: {linkedProposal.sourceRefs.map((s) => s.label).join(', ')}
                                </span>
                              </>
                            )}
                          </div>

                          {linkedProposal.status === 'conflict' && (
                            <div
                              data-testid={`proposal-conflict-banner-${linkedProposal.id}`}
                              className="mt-2.5 flex items-start gap-2 rounded-md bg-red-500/[0.07] px-3 py-2 text-xs text-[#DC2626] dark:text-red-300"
                            >
                              <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                              <div>
                                <span className="font-semibold">Target changed since proposal was drafted.</span>{' '}
                                {linkedProposal.conflictSummary ||
                                  'Diff below has been refreshed against the current page revision.'}
                              </div>
                            </div>
                          )}

                          <div className="mt-2.5 grid grid-cols-1 gap-3 md:grid-cols-2">
                            <div className="rounded-md bg-[#F7F7F5] p-3 text-xs dark:bg-[#222222]">
                              <div className="mb-1 font-medium text-[#787774] dark:text-[#9B9A97]">
                                Current / Before
                              </div>
                              <div className="font-mono text-[11.5px] leading-relaxed whitespace-pre-wrap text-[#37352F] dark:text-[#E6E5E1]">
                                {linkedProposal.beforeSummary}
                              </div>
                            </div>
                            <div className="rounded-md bg-[#2383E2]/[0.06] p-3 text-xs dark:bg-[#2383E2]/[0.11]">
                              <div className="mb-1 font-medium text-[#2383E2] dark:text-[#7EB9F0]">
                                Proposed Change
                              </div>
                              <div className="font-mono text-[11.5px] leading-relaxed whitespace-pre-wrap text-[#37352F] dark:text-[#E6E5E1]">
                                {linkedProposal.afterSummary}
                              </div>
                            </div>
                          </div>

                          <div className="mt-3 flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                            <input
                              type="text"
                              aria-label={`Review note for ${linkedProposal.title}`}
                              value={noteByProposalId[linkedProposal.id] ?? ''}
                              onChange={(e) =>
                                setNoteByProposalId((prev) => ({
                                  ...prev,
                                  [linkedProposal.id]: e.target.value,
                                }))
                              }
                              placeholder="Optional note for agent or audit receipt..."
                              className="h-8 flex-1 rounded-md border border-black/[0.1] bg-transparent px-2.5 text-xs text-[#37352F] outline-none focus:border-[#2383E2] dark:border-white/[0.12] dark:text-[#E6E5E1]"
                            />

                            <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                              <button
                                type="button"
                                data-testid={`approve-proposal-btn-${linkedProposal.id}`}
                                disabled={busyProposalId === linkedProposal.id}
                                onClick={() => void handleProposalAction(linkedProposal, 'approve')}
                                className="inline-flex h-8 items-center gap-1.5 rounded-md bg-[#16A34A] px-3 text-xs font-semibold text-white whitespace-nowrap shrink-0 transition-colors hover:bg-[#15803D] disabled:opacity-50"
                              >
                                <Check className="h-3.5 w-3.5" />
                                Approve &amp; Apply
                              </button>
                              <button
                                type="button"
                                data-testid={`revise-proposal-btn-${linkedProposal.id}`}
                                disabled={busyProposalId === linkedProposal.id}
                                onClick={() =>
                                  void handleProposalAction(linkedProposal, 'request_revision')
                                }
                                className="inline-flex h-8 items-center gap-1 rounded-md border border-black/[0.12] px-2.5 text-xs font-medium text-[#37352F] whitespace-nowrap shrink-0 transition-colors hover:bg-black/[0.04] disabled:opacity-50 dark:border-white/[0.14] dark:text-[#E6E5E1] dark:hover:bg-white/[0.06]"
                              >
                                Request Revision
                              </button>
                              <button
                                type="button"
                                data-testid={`dismiss-proposal-btn-${linkedProposal.id}`}
                                disabled={busyProposalId === linkedProposal.id}
                                onClick={() => void handleProposalAction(linkedProposal, 'dismiss')}
                                className="inline-flex h-8 items-center gap-1 rounded-md px-2.5 text-xs text-[#787774] whitespace-nowrap shrink-0 transition-colors hover:bg-black/[0.05] hover:text-[#37352F] disabled:opacity-50 dark:text-[#9B9A97] dark:hover:bg-white/[0.07] dark:hover:text-white"
                              >
                                <X className="h-3.5 w-3.5" />
                                Dismiss Proposal
                              </button>
                            </div>
                          </div>

                          {feedback && (
                            <div
                              role="status"
                              className={`mt-2 text-xs ${
                                feedback.ok
                                  ? 'text-[#16A34A] dark:text-emerald-400'
                                  : 'text-[#DC2626] dark:text-red-400'
                              }`}
                            >
                              {feedback.message}
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}

            {/* Recent Proposal Receipts (confirming durable application or conflict history) */}
            {recentReceipts.length > 0 && (
              <div
                data-testid="home-proposal-receipts"
                className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1.5 text-xs text-[#787774] dark:text-[#9B9A97]"
              >
                <span className="font-medium text-[#37352F] dark:text-[#E6E5E1]">
                  Recent review receipts:
                </span>
                {recentReceipts.map((p) => (
                  <button
                    key={p.id}
                    type="button"
                    data-testid={`receipt-link-${p.id}`}
                    onClick={() => onOpenPage(p.targetPageId, p.projectId)}
                    className="inline-flex items-center gap-1 text-left underline decoration-black/20 underline-offset-2 hover:text-[#2383E2] dark:decoration-white/20"
                  >
                    <span>{p.title}</span>
                    <span aria-hidden="true">·</span>
                    <span className="font-mono tabular-nums">
                      {p.receipt?.outcome}
                      {p.receipt?.resultingRevision ? ` @ ${p.receipt.resultingRevision.slice(0, 16)}` : ''}
                    </span>
                  </button>
                ))}
              </div>
            )}
          </section>

          {/* 03. Changed Since Last Visit */}
          <section aria-labelledby="home-changed-heading" data-testid="home-changed-section">
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <h2
                  id="home-changed-heading"
                  className="text-sm font-semibold text-[#37352F] dark:text-[#ECEBE8]"
                >
                  03. Changed Since Last Visit
                </h2>
                <span className="font-mono text-xs tabular-nums text-[#787774] dark:text-[#9B9A97]">
                  ({totalUnreadChanges} unread)
                </span>
              </div>
              <span className="text-xs text-[#787774] dark:text-[#9B9A97]">
                Material specs, decisions, milestone checks &amp; landed proposals only
              </span>
            </div>

            {model.changedGroups.length === 0 ? (
              <div className="rounded-lg border border-black/[0.08] bg-white px-5 py-6 text-xs text-[#787774] dark:border-white/[0.09] dark:bg-[#191919] dark:text-[#9B9A97]">
                No material changes recorded since your last check-in.
              </div>
            ) : (
              <div className="space-y-4">
                {model.changedGroups.map((group) => (
                  <div
                    key={group.projectId}
                    data-testid={`changed-group-${group.projectId}`}
                    className="rounded-lg border border-black/[0.08] bg-white dark:border-white/[0.09] dark:bg-[#191919]"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2 border-b border-black/[0.07] px-4 py-3 sm:px-5 dark:border-white/[0.08]">
                      <div className="flex flex-wrap items-center gap-2">
                        <button
                          type="button"
                          onClick={() => onOpenPage(group.projectId, group.projectId)}
                          className="text-sm font-semibold text-[#37352F] hover:text-[#2383E2] dark:text-[#ECEBE8]"
                        >
                          {group.projectIcon} {group.projectTitle}
                        </button>
                        <span aria-hidden="true" className="text-[#B4B3AE]">·</span>
                        <span className="font-mono text-xs tabular-nums text-[#787774] dark:text-[#9B9A97]">
                          {group.unreadCount} unread
                        </span>
                      </div>

                      {group.unreadCount > 0 && (
                        <button
                          type="button"
                          onClick={() => handleMarkGroupRead(group.events.map((e) => e.id))}
                          className="text-xs text-[#787774] whitespace-nowrap shrink-0 hover:text-[#37352F] dark:text-[#9B9A97] dark:hover:text-white"
                        >
                          Mark group read
                        </button>
                      )}
                    </div>

                    {group.disconnectedNotice && (
                      <div
                        data-testid={`disconnected-notice-${group.projectId}`}
                        className="flex items-center gap-2 border-b border-black/[0.06] bg-amber-500/[0.06] px-4 py-2 text-xs text-[#D97706] sm:px-5 dark:border-white/[0.07] dark:text-amber-300"
                      >
                        <ShieldAlert className="h-3.5 w-3.5 shrink-0" />
                        <span>{group.disconnectedNotice}</span>
                      </div>
                    )}

                    <div className="divide-y divide-black/[0.06] dark:divide-white/[0.07]">
                      {group.events.map((ev) => (
                        <div
                          key={ev.id}
                          className={`flex flex-col gap-2 px-4 py-3 sm:flex-row sm:items-center sm:justify-between sm:px-5 ${
                            ev.unread ? 'bg-[#2383E2]/[0.025] dark:bg-[#2383E2]/[0.05]' : ''
                          }`}
                        >
                          <div className="min-w-0">
                            <div className="flex flex-wrap items-center gap-2 text-xs">
                              {ev.unread && (
                                <span className="font-semibold text-[#2383E2]">Unread</span>
                              )}
                              <span
                                className={`font-medium ${
                                  ev.unread
                                    ? 'text-[#37352F] dark:text-[#ECEBE8]'
                                    : 'text-[#5A5852] dark:text-[#A5A4A0]'
                                }`}
                              >
                                {ev.title}
                              </span>
                              <span aria-hidden="true" className="text-[#B4B3AE]">·</span>
                              <span className="font-mono tabular-nums text-[#787774] dark:text-[#9B9A97]">
                                {ev.ageLabel}
                              </span>
                            </div>
                            <p className="mt-0.5 text-xs text-[#787774] dark:text-[#9B9A97]">
                              {ev.detail}
                            </p>
                          </div>

                          <div className="flex items-center gap-2 shrink-0">
                            <button
                              type="button"
                              onClick={() => {
                                handleMarkEventRead(ev.id);
                                onOpenPage(ev.targetPageId, group.projectId);
                              }}
                              className="inline-flex h-7 items-center gap-1 rounded border border-black/[0.09] px-2.5 text-xs font-medium text-[#37352F] whitespace-nowrap shrink-0 transition-colors hover:bg-black/[0.04] dark:border-white/[0.12] dark:text-[#E6E5E1] dark:hover:bg-white/[0.06]"
                            >
                              Open
                            </button>
                            {ev.unread && (
                              <button
                                type="button"
                                onClick={() => handleMarkEventRead(ev.id)}
                                className="text-xs text-[#787774] whitespace-nowrap shrink-0 hover:text-[#37352F] dark:text-[#9B9A97] dark:hover:text-white"
                              >
                                Mark read
                              </button>
                            )}
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>

          {/* Quiet Workspace Reset / Sample Controls Footer */}
          <footer className="flex flex-wrap items-center justify-between gap-3 border-t border-black/[0.07] pt-5 text-xs text-[#787774] dark:border-white/[0.08] dark:text-[#9B9A97]">
            <span>
              Routine block saves and cursor sync are excluded from Home so you only review material project events.
            </span>
            <div className="flex flex-wrap items-center gap-3">
              <button
                type="button"
                data-testid="home-switch-empty-workspace-btn"
                onClick={onStartEmptyWorkspace}
                className="underline decoration-black/20 underline-offset-2 whitespace-nowrap shrink-0 hover:text-[#37352F] dark:decoration-white/20 dark:hover:text-white"
              >
                Switch to Empty Workspace
              </button>
              <span aria-hidden="true">·</span>
              <button
                type="button"
                data-testid="home-reload-samples-btn"
                onClick={onLoadSampleProjects}
                className="underline decoration-black/20 underline-offset-2 whitespace-nowrap shrink-0 hover:text-[#37352F] dark:decoration-white/20 dark:hover:text-white"
              >
                Restore Sample Projects
              </button>
            </div>
          </footer>
        </div>
      )}
    </div>
  );
}
