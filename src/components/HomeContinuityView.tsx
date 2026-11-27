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
  Upload,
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
import {
  formatFriendlyOutcomeLabel,
  formatFriendlyRevisionLabel,
} from '../lib/friendlyUi';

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
  onOpenImport?: () => void;
  onOpenWeeklyReset?: () => void;
  onOpenStartFreshWithJarvis?: () => void;
  renderTodayPlanner?: (allowedProjectIds: Set<string> | null) => React.ReactNode;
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
  onOpenImport,
  onOpenWeeklyReset,
  onOpenStartFreshWithJarvis,
  renderTodayPlanner,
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
        owner: currentUserName || 'Owner',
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
        owner: mention.recipient || currentUserName || 'Owner',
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

  const recentJumpPages = useMemo(
    () =>
      Object.values(pages)
        .filter((p) => !p.isTrashed)
        .sort((a, b) => (b.lastVisitedAt ?? b.updatedAt) - (a.lastVisitedAt ?? a.updatedAt))
        .slice(0, 4),
    [pages]
  );

  const cleanUserName = currentUserName && currentUserName !== 'Owner' ? currentUserName : '';
  const firstName = cleanUserName.split(' ')[0] || 'there';

  return (
    <div
      data-testid="home-continuity-view"
      className="mx-auto w-full max-w-[900px] px-5 py-9 sm:px-10 sm:py-12"
    >
      {/* Friendly Greeting & Grouped Scope Controls */}
      <div className="flex flex-col gap-4 pb-8">
        <div className="max-w-2xl">
          <h1 className="text-[26px] font-bold tracking-[-0.025em] text-[#2C2B28] sm:text-[30px] dark:text-[#F1F1EF]">
            Good evening, {firstName}
          </h1>
          <p className="mt-1 text-[13.5px] leading-relaxed text-[#757470] dark:text-[#9B9A97]">
            Pick up right where you left off across your active projects, pages, and reviews.
          </p>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2">
          {allProjects.length > 0 ? (
            <select
              aria-label="Filter Home by accessible project scope"
              data-testid="home-project-scope-select"
              value={scopeProjectId}
              onChange={(e) => setScopeProjectId(e.target.value)}
              className="h-8 max-w-[240px] truncate rounded-lg border border-black/[0.08] bg-white px-2.5 text-[12px] font-medium text-[#37352F] outline-none transition-colors hover:bg-white/90 focus:ring-2 focus:ring-[#2383E2]/35 dark:border-white/[0.1] dark:bg-[#242423] dark:text-[#EAE9E5]"
            >
              <option value="all" className="bg-white dark:bg-[#222222]">
                All projects ({allProjects.length})
              </option>
              {allProjects.map((proj) => (
                <option key={proj.id} value={proj.id} className="bg-white dark:bg-[#222222]">
                  {proj.icon} {proj.title}
                </option>
              ))}
            </select>
          ) : (
            <div />
          )}

          <div className="inline-flex flex-wrap items-center gap-1.5 rounded-xl bg-[#F6F6F4] p-1 dark:bg-[#222222]">
            {onOpenWeeklyReset && (
              <button
                type="button"
                data-testid="home-weekly-reset-btn"
                onClick={onOpenWeeklyReset}
                className="inline-flex h-8 items-center gap-1.5 rounded-lg px-3 text-[12px] font-medium text-[#5A5852] whitespace-nowrap shrink-0 transition-colors hover:bg-black/[0.05] hover:text-[#2C2B28] dark:text-[#C8C7C3] dark:hover:bg-white/[0.07] dark:hover:text-[#F1F1EF]"
              >
                <RotateCcw className="h-3.5 w-3.5 opacity-80" />
                Weekly Reset
              </button>
            )}

            {onOpenStartFreshWithJarvis && (
              <button
                type="button"
                data-testid="home-start-fresh-jarvis-btn"
                onClick={onOpenStartFreshWithJarvis}
                className="inline-flex h-8 items-center gap-1.5 rounded-lg px-3 text-[12px] font-medium text-[#0F7B6C] whitespace-nowrap shrink-0 transition-colors hover:bg-[#0F7B6C]/[0.08] dark:text-[#4DAB9A]"
              >
                <Sparkles className="h-3.5 w-3.5" />
                Start Fresh
              </button>
            )}

            {onOpenImport && (
              <button
                type="button"
                data-testid="home-import-notion-btn"
                onClick={onOpenImport}
                className="inline-flex h-8 items-center gap-1.5 rounded-lg px-3 text-[12px] font-medium text-[#5A5852] whitespace-nowrap shrink-0 transition-colors hover:bg-black/[0.05] hover:text-[#2C2B28] dark:text-[#C8C7C3] dark:hover:bg-white/[0.07] dark:hover:text-[#F1F1EF]"
              >
                <Upload className="h-3.5 w-3.5 opacity-80" />
                Import from Notion
              </button>
            )}

            <button
              type="button"
              data-testid="home-create-project-btn"
              onClick={onCreateProject}
              className="inline-flex h-8 items-center gap-1.5 rounded-lg px-3 text-[12px] font-medium text-[#37352F] whitespace-nowrap shrink-0 transition-colors hover:bg-black/[0.05] dark:text-[#EAE9E5] dark:hover:bg-white/[0.07]"
            >
              <Plus className="h-3.5 w-3.5" />
              New project
            </button>
          </div>
        </div>
      </div>

      {/* Empty Workspace Onboarding State */}
      {model.visibleProjectCount === 0 ? (
        <section
          data-testid="home-empty-workspace"
          className="mt-4 rounded-2xl border border-black/[0.06] bg-[#F7F7F5] p-6 sm:p-8 dark:border-white/[0.07] dark:bg-[#202020]"
        >
          <div className="max-w-xl">
            <h2 className="text-base font-semibold text-[#2C2B28] dark:text-[#ECEBE8]">
              Start your first active project
            </h2>
            <p className="mt-1.5 text-[13.5px] leading-relaxed text-[#5A5852] dark:text-[#A5A4A0]">
              Projects keep accountable owners, verified milestone proof, decisions, and reviewable proposals together in one calm place.
            </p>
            <div className="mt-5 flex flex-wrap items-center gap-2.5">
              {onOpenStartFreshWithJarvis && (
                <button
                  type="button"
                  data-testid="empty-start-fresh-jarvis-btn"
                  onClick={onOpenStartFreshWithJarvis}
                  className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-[#0F7B6C] px-4 text-xs font-semibold text-white whitespace-nowrap shrink-0 transition-colors hover:bg-[#0B6256]"
                >
                  <Sparkles className="h-3.5 w-3.5" />
                  Start Fresh with Jarvis (30s)
                </button>
              )}
              <button
                type="button"
                data-testid="empty-create-project-btn"
                onClick={onCreateProject}
                className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-[#2383E2] px-4 text-xs font-semibold text-white whitespace-nowrap shrink-0 transition-colors hover:bg-[#1B6EC2]"
              >
                <Plus className="h-3.5 w-3.5" />
                Create Project
              </button>
              <button
                type="button"
                data-testid="empty-load-samples-btn"
                onClick={onLoadSampleProjects}
                className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-black/[0.08] bg-white px-4 text-xs font-medium text-[#37352F] whitespace-nowrap shrink-0 transition-colors hover:bg-black/[0.03] dark:border-white/[0.1] dark:bg-[#282828] dark:text-[#E6E5E1] dark:hover:bg-white/[0.06]"
              >
                <Sparkles className="h-3.5 w-3.5 text-[#2383E2]" />
                Load Sample Projects
              </button>
              {onOpenImport && (
                <button
                  type="button"
                  data-testid="empty-import-notion-btn"
                  onClick={onOpenImport}
                  className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-black/[0.08] bg-white px-4 text-xs font-medium text-[#37352F] whitespace-nowrap shrink-0 transition-colors hover:bg-black/[0.03] dark:border-white/[0.1] dark:bg-[#282828] dark:text-[#E6E5E1] dark:hover:bg-white/[0.06]"
                >
                  <Upload className="h-3.5 w-3.5 text-[#0F7B6C]" />
                  Import from Notion
                </button>
              )}
            </div>
          </div>
        </section>
      ) : (
        <div className="space-y-9">
          {renderTodayPlanner ? renderTodayPlanner(allowedProjectIds) : null}

          {/* Jump back in (Soft Hero Resume Island + Recent Pages Strip) */}
          {model.resume && (
            <section aria-labelledby="home-resume-heading" data-testid="home-resume-section">
              <div className="mb-2.5 flex items-center justify-between gap-2 px-0.5">
                <h2
                  id="home-resume-heading"
                  className="text-[13px] font-semibold text-[#5A5852] dark:text-[#B4B3AE]"
                >
                  Jump back in
                </h2>
                <button
                  type="button"
                  onClick={onOpenProjectsDirectory}
                  className="text-[12px] font-medium text-[#757470] whitespace-nowrap shrink-0 transition-colors hover:text-[#2C2B28] dark:text-[#9B9A97] dark:hover:text-[#F1F1EF]"
                >
                  All {model.visibleProjectCount} project{model.visibleProjectCount === 1 ? '' : 's'} →
                </button>
              </div>

              <div className="folio-aero-card flex flex-col justify-between gap-4 rounded-2xl border border-black/[0.06] bg-[#F7F7F5]/90 px-5 py-4 sm:flex-row sm:items-center dark:border-white/[0.07] dark:bg-[#202020]">
                <div className="min-w-0 space-y-1">
                  <div className="flex min-w-0 items-center gap-1.5 text-[12px] text-[#757470] dark:text-[#9B9A97]">
                    <button
                      type="button"
                      data-testid="home-resume-project-btn"
                      onClick={() => onOpenPage(model.resume!.projectId, model.resume!.projectId)}
                      className="shrink-0 font-medium text-[#5A5852] hover:text-[#2383E2] hover:underline dark:text-[#C8C7C3]"
                    >
                      {model.resume.projectIcon} {model.resume.projectTitle}
                    </button>
                    {model.resume.nextAction && (
                      <>
                        <span aria-hidden="true" className="shrink-0">
                          ·
                        </span>
                        <span className="min-w-0 truncate">{model.resume.nextAction}</span>
                      </>
                    )}
                  </div>

                  <div className="truncate text-[16px] font-semibold text-[#2C2B28] dark:text-[#F1F1EF]">
                    {model.resume.activeDocumentIcon} {model.resume.activeDocumentTitle}
                  </div>
                </div>

                <div className="flex shrink-0 items-center gap-2">
                  <button
                    type="button"
                    data-testid="home-open-project-overview-btn"
                    onClick={() => onOpenPage(model.resume!.projectId, model.resume!.projectId)}
                    className="inline-flex h-8.5 items-center gap-1.5 rounded-xl px-3 text-[12.5px] font-medium text-[#5A5852] whitespace-nowrap shrink-0 transition-colors hover:bg-black/[0.05] hover:text-[#2C2B28] dark:text-[#C8C7C3] dark:hover:bg-white/[0.07] dark:hover:text-white"
                  >
                    <FolderKanban className="h-3.5 w-3.5 opacity-75" />
                    Project
                  </button>
                  <button
                    type="button"
                    data-testid="home-resume-continue-btn"
                    onClick={() =>
                      onOpenPage(model.resume!.activeDocumentId, model.resume!.projectId)
                    }
                    className="inline-flex h-8.5 items-center gap-1.5 rounded-xl bg-[#2383E2] px-4 text-[12.5px] font-semibold text-white whitespace-nowrap shrink-0 transition-colors hover:bg-[#1B6EC2]"
                  >
                    <span>Continue</span>
                    <ArrowRight className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>

              {recentJumpPages.length > 0 && (
                <div className="mt-3 grid grid-cols-2 gap-2.5 sm:grid-cols-4">
                  {recentJumpPages.map((rp) => (
                    <button
                      key={rp.id}
                      type="button"
                      onClick={() =>
                        onOpenPage(rp.id, resolveOwningProjectId(rp.id, pages))
                      }
                      className="folio-aero-card group flex flex-col justify-between rounded-2xl border border-black/[0.055] bg-[#FBFBFA] p-3.5 text-left transition-colors hover:bg-[#F3F3F0] dark:border-white/[0.065] dark:bg-[#202020] dark:hover:bg-[#272727]"
                    >
                      <span className="text-lg leading-none">{rp.icon || '📄'}</span>
                      <div className="mt-3 min-w-0">
                        <div className="line-clamp-2 text-[12.5px] font-medium leading-snug text-[#2C2B28] dark:text-[#EAE9E5]">
                          {rp.title || 'Untitled'}
                        </div>
                        <div className="mt-1 text-[11px] tabular-nums text-[#757470] dark:text-[#8E8D89]">
                          {new Date(rp.updatedAt).toLocaleDateString(undefined, {
                            month: 'short',
                            day: 'numeric',
                          })}
                        </div>
                      </div>
                    </button>
                  ))}
                </div>
              )}
            </section>
          )}

          {/* Waiting on you — Grouped Soft Island with Hover-Revealed Secondary Triage */}
          <section aria-labelledby="home-needs-me-heading" data-testid="home-needs-me-section">
            <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2 px-0.5">
              <div className="flex items-center gap-2">
                <h2
                  id="home-needs-me-heading"
                  className="text-[13px] font-semibold text-[#5A5852] dark:text-[#B4B3AE]"
                >
                  Waiting on you
                </h2>
                <span className="font-mono text-[11.5px] tabular-nums text-[#757470] dark:text-[#8E8D89]">
                  {combinedNeedsMe.length}
                </span>
              </div>

              <div className="flex items-center gap-3 text-[12px]">
                {totalHiddenCount > 0 && (
                  <button
                    type="button"
                    data-testid="home-restore-hidden-btn"
                    onClick={handleRestoreHidden}
                    className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[#757470] whitespace-nowrap shrink-0 transition-colors hover:bg-black/[0.04] hover:text-[#2C2B28] dark:text-[#9B9A97] dark:hover:bg-white/[0.06] dark:hover:text-white"
                  >
                    <RotateCcw className="h-3 w-3" />
                    <span className="tabular-nums">
                      Restore {totalHiddenCount} hidden
                    </span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={onRefreshProposals}
                  className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[#757470] whitespace-nowrap shrink-0 transition-colors hover:bg-black/[0.04] hover:text-[#2C2B28] dark:text-[#9B9A97] dark:hover:bg-white/[0.06] dark:hover:text-white"
                >
                  <RefreshCw className="h-3 w-3" />
                  Refresh
                </button>
              </div>
            </div>

            {combinedNeedsMe.length === 0 ? (
              <div className="folio-aero-card rounded-2xl border border-black/[0.055] bg-[#FBFBFA] px-5 py-5 text-[13px] text-[#757470] dark:border-white/[0.065] dark:bg-[#202020] dark:text-[#9B9A97]">
                All caught up — nothing is waiting on your review right now.
              </div>
            ) : (
              <div className="folio-aero-card divide-y divide-black/[0.055] overflow-hidden rounded-2xl border border-black/[0.06] bg-[#FBFBFA] dark:divide-white/[0.065] dark:border-white/[0.07] dark:bg-[#202020]">
                {combinedNeedsMe.map((item) => {
                  const signalKind = (item as { signalKind?: 'comment_thread' | 'mention' })
                    .signalKind;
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
                      ? 'Discussion'
                      : signalKind === 'mention'
                        ? 'Mention'
                        : item.kind === 'blocker'
                          ? 'Blocker'
                          : item.kind === 'decision'
                            ? 'Decision'
                            : linkedProposal?.status === 'conflict'
                              ? 'Needs conflict review'
                              : 'Suggested change';

                  const kindTone =
                    item.kind === 'blocker' || linkedProposal?.status === 'conflict'
                      ? 'text-[#DC2626] dark:text-red-400 font-medium'
                      : signalKind === 'comment_thread' || signalKind === 'mention'
                        ? 'text-[#2383E2] font-medium'
                        : item.kind === 'decision'
                          ? 'text-[#D97706] dark:text-amber-400 font-medium'
                          : 'text-[#2383E2] font-medium';

                  const revDisplay = linkedProposal
                    ? formatFriendlyRevisionLabel(linkedProposal.baseRevision)
                    : null;

                  return (
                    <div
                      key={item.id}
                      data-testid={`needs-me-item-${item.id}`}
                      className="group/row px-4 py-3.5 transition-colors hover:bg-black/[0.015] sm:px-5 dark:hover:bg-white/[0.02]"
                    >
                      <div className="flex flex-col gap-2.5 sm:flex-row sm:items-center sm:justify-between">
                        <div className="min-w-0 space-y-0.5">
                          <div className="flex flex-wrap items-center gap-1.5 text-[11.5px] text-[#757470] dark:text-[#9B9A97]">
                            <span className={kindTone}>{kindLabel}</span>
                            <span aria-hidden="true">·</span>
                            <button
                              type="button"
                              onClick={() => onOpenPage(item.projectId, item.projectId)}
                              className="hover:text-[#2C2B28] hover:underline dark:hover:text-white"
                            >
                              {item.projectIcon} {item.projectTitle}
                            </button>
                            <span aria-hidden="true">·</span>
                            <span>{item.owner}</span>
                          </div>

                          <div className="text-[13.5px] font-semibold text-[#2C2B28] dark:text-[#ECEBE8]">
                            {item.title}
                          </div>

                          <p className="text-[12.5px] leading-relaxed text-[#5A5852] dark:text-[#A5A4A0]">
                            {item.summary}
                          </p>
                        </div>

                        <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                          {/* Secondary triage actions reveal smoothly on row hover or keyboard focus */}
                          <div className="flex items-center gap-1 opacity-100 transition-opacity sm:opacity-0 sm:group-hover/row:opacity-100 sm:focus-within/row:opacity-100">
                            {linkedProposal && (
                              <button
                                type="button"
                                data-testid={`open-needs-me-${item.id}`}
                                onClick={() => onOpenPage(item.targetPageId, item.projectId)}
                                className="inline-flex h-7.5 items-center gap-1 rounded-lg px-2 text-[12px] text-[#757470] whitespace-nowrap shrink-0 transition-colors hover:bg-black/[0.05] hover:text-[#2C2B28] dark:text-[#9B9A97] dark:hover:bg-white/[0.07] dark:hover:text-white"
                              >
                                <FileText className="h-3.5 w-3.5 opacity-70" />
                                Page
                              </button>
                            )}

                            <button
                              type="button"
                              data-testid={`snooze-needs-me-${item.id}`}
                              onClick={() => handleSnoozeItem(item.id)}
                              title="Snooze for 4 hours"
                              className="inline-flex h-7.5 items-center gap-1 rounded-lg px-2 text-[12px] text-[#757470] whitespace-nowrap shrink-0 transition-colors hover:bg-black/[0.05] hover:text-[#2C2B28] dark:text-[#9B9A97] dark:hover:bg-white/[0.07] dark:hover:text-white"
                            >
                              <Clock className="h-3 w-3" />
                              Later
                            </button>

                            <button
                              type="button"
                              data-testid={`dismiss-needs-me-${item.id}`}
                              onClick={() => handleDismissItem(item.id)}
                              title="Hide from Home"
                              className="inline-flex h-7.5 items-center gap-1 rounded-lg px-2 text-[12px] text-[#757470] whitespace-nowrap shrink-0 transition-colors hover:bg-black/[0.05] hover:text-[#2C2B28] dark:text-[#9B9A97] dark:hover:bg-white/[0.07] dark:hover:text-white"
                            >
                              <EyeOff className="h-3 w-3" />
                              Hide
                            </button>
                          </div>

                          {/* Single Primary Action Button */}
                          {linkedProposal ? (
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
                              className="inline-flex h-8 items-center gap-1.5 rounded-xl bg-[#2383E2]/[0.11] px-3 text-[12px] font-semibold text-[#2383E2] whitespace-nowrap shrink-0 transition-colors hover:bg-[#2383E2]/[0.18] dark:bg-[#2383E2]/[0.2] dark:text-[#6CB2F7]"
                            >
                              <GitPullRequest className="h-3.5 w-3.5" />
                              {isDiffOpen ? 'Hide changes' : 'Review'}
                            </button>
                          ) : (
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
                              className="inline-flex h-8 items-center gap-1.5 rounded-xl border border-black/[0.08] bg-white px-3 text-[12px] font-medium text-[#2C2B28] whitespace-nowrap shrink-0 transition-colors hover:bg-black/[0.03] dark:border-white/[0.1] dark:bg-[#292929] dark:text-[#EAE9E5] dark:hover:bg-white/[0.07]"
                            >
                              <FileText className="h-3.5 w-3.5 opacity-70" />
                              {signalKind === 'comment_thread' ? 'Reply' : 'Open'}
                            </button>
                          )}
                        </div>
                      </div>

                      {/* Soft Inline Proposal Diff & Approval Sheet */}
                      {linkedProposal && isDiffOpen && (
                        <div
                          data-testid={`proposal-review-panel-${linkedProposal.id}`}
                          className="mt-3.5 rounded-xl bg-black/[0.025] p-4 dark:bg-white/[0.03]"
                        >
                          <div className="flex flex-wrap items-center gap-2 text-[11.5px] text-[#757470] dark:text-[#9B9A97]">
                            <span>
                              Proposed by{' '}
                              <strong className="font-medium text-[#2C2B28] dark:text-[#E6E5E1]">
                                {linkedProposal.authorName}
                              </strong>
                            </span>
                            {revDisplay && (
                              <>
                                <span aria-hidden="true">·</span>
                                <span
                                  title={revDisplay.technicalDetail}
                                  className="tabular-nums underline decoration-dotted underline-offset-2"
                                >
                                  {revDisplay.shortLabel}
                                </span>
                              </>
                            )}
                            {linkedProposal.sourceRefs.length > 0 && (
                              <>
                                <span aria-hidden="true">·</span>
                                <span>
                                  {linkedProposal.sourceRefs.map((s) => s.label).join(', ')}
                                </span>
                              </>
                            )}
                          </div>

                          {linkedProposal.status === 'conflict' && (
                            <div
                              data-testid={`proposal-conflict-banner-${linkedProposal.id}`}
                              className="mt-2.5 flex items-start gap-2 rounded-xl bg-red-500/[0.08] px-3.5 py-2.5 text-xs text-[#DC2626] dark:text-red-300"
                            >
                              <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                              <div>
                                <span className="font-semibold">
                                  This page was updated after the suggestion was drafted.
                                </span>{' '}
                                {linkedProposal.conflictSummary ||
                                  'The comparison below reflects the latest version on the page.'}
                              </div>
                            </div>
                          )}

                          <div className="mt-3 grid grid-cols-1 gap-3 md:grid-cols-2">
                            <div className="rounded-xl bg-white p-3 text-xs dark:bg-[#191919]">
                              <div className="mb-1 text-[11px] font-medium text-[#757470] dark:text-[#9B9A97]">
                                Current
                              </div>
                              <div className="font-mono text-[11.5px] leading-relaxed whitespace-pre-wrap text-[#37352F] dark:text-[#E6E5E1]">
                                {linkedProposal.beforeSummary}
                              </div>
                            </div>
                            <div className="rounded-xl bg-[#2383E2]/[0.07] p-3 text-xs dark:bg-[#2383E2]/[0.14]">
                              <div className="mb-1 text-[11px] font-medium text-[#2383E2] dark:text-[#7EB9F0]">
                                Proposed change
                              </div>
                              <div className="font-mono text-[11.5px] leading-relaxed whitespace-pre-wrap text-[#2C2B28] dark:text-[#F1F1EF]">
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
                              placeholder="Add an optional note..."
                              className="h-8.5 flex-1 rounded-xl border border-black/[0.08] bg-white px-3 text-xs text-[#2C2B28] outline-none focus:border-[#2383E2] dark:border-white/[0.1] dark:bg-[#191919] dark:text-[#EAE9E5]"
                            />

                            <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                              <button
                                type="button"
                                data-testid={`approve-proposal-btn-${linkedProposal.id}`}
                                disabled={busyProposalId === linkedProposal.id}
                                onClick={() => void handleProposalAction(linkedProposal, 'approve')}
                                className="inline-flex h-8.5 items-center gap-1.5 rounded-xl bg-[#2383E2] px-3.5 text-xs font-semibold text-white whitespace-nowrap shrink-0 transition-colors hover:bg-[#1B6EC2] disabled:opacity-50"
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
                                className="inline-flex h-8.5 items-center gap-1 rounded-xl border border-black/[0.09] bg-white px-3 text-xs font-medium text-[#2C2B28] whitespace-nowrap shrink-0 transition-colors hover:bg-black/[0.03] disabled:opacity-50 dark:border-white/[0.12] dark:bg-[#282828] dark:text-[#E6E5E1] dark:hover:bg-white/[0.06]"
                              >
                                Request Revision
                              </button>
                              <button
                                type="button"
                                data-testid={`dismiss-proposal-btn-${linkedProposal.id}`}
                                disabled={busyProposalId === linkedProposal.id}
                                onClick={() => void handleProposalAction(linkedProposal, 'dismiss')}
                                className="inline-flex h-8.5 items-center gap-1 rounded-xl px-2.5 text-xs text-[#757470] whitespace-nowrap shrink-0 transition-colors hover:bg-black/[0.05] hover:text-[#2C2B28] disabled:opacity-50 dark:text-[#9B9A97] dark:hover:bg-white/[0.07] dark:hover:text-white"
                              >
                                <X className="h-3.5 w-3.5" />
                                Dismiss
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

            {/* Friendly Recent Receipts */}
            {recentReceipts.length > 0 && (
              <div
                data-testid="home-proposal-receipts"
                className="mt-2.5 flex flex-wrap items-center gap-x-4 gap-y-1.5 px-1 text-[11.5px] text-[#757470] dark:text-[#9B9A97]"
              >
                <span className="font-medium text-[#5A5852] dark:text-[#C8C7C3]">
                  Recently reviewed:
                </span>
                {recentReceipts.map((p) => {
                  const friendlyRev = p.receipt?.resultingRevision
                    ? formatFriendlyRevisionLabel(p.receipt.resultingRevision)
                    : null;
                  return (
                    <button
                      key={p.id}
                      type="button"
                      data-testid={`receipt-link-${p.id}`}
                      title={friendlyRev?.technicalDetail}
                      onClick={() => onOpenPage(p.targetPageId, p.projectId)}
                      className="inline-flex items-center gap-1 text-left underline decoration-black/20 underline-offset-2 hover:text-[#2383E2] dark:decoration-white/20"
                    >
                      <span>{p.title}</span>
                      <span aria-hidden="true">·</span>
                      <span className="tabular-nums">
                        {formatFriendlyOutcomeLabel(p.receipt?.outcome)}
                        {friendlyRev ? ` (${friendlyRev.shortLabel})` : ''}
                      </span>
                    </button>
                  );
                })}
              </div>
            )}
          </section>

          {/* Changed since last visit — Soft Grouped Project Islands */}
          <section aria-labelledby="home-changed-heading" data-testid="home-changed-section">
            <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2 px-0.5">
              <div className="flex items-center gap-2">
                <h2
                  id="home-changed-heading"
                  className="text-[13px] font-semibold text-[#5A5852] dark:text-[#B4B3AE]"
                >
                  Changed since last visit
                </h2>
                <span className="font-mono text-[11.5px] tabular-nums text-[#757470] dark:text-[#8E8D89]">
                  {totalUnreadChanges} unread
                </span>
              </div>
            </div>

            {model.changedGroups.length === 0 ? (
              <div className="folio-aero-card rounded-2xl border border-black/[0.055] bg-[#FBFBFA] px-5 py-5 text-[13px] text-[#757470] dark:border-white/[0.065] dark:bg-[#202020] dark:text-[#9B9A97]">
                Everything is up to date since your last check-in.
              </div>
            ) : (
              <div className="space-y-4">
                {model.changedGroups.map((group) => (
                  <div
                    key={group.projectId}
                    data-testid={`changed-group-${group.projectId}`}
                    className="folio-aero-card overflow-hidden rounded-2xl border border-black/[0.06] bg-[#FBFBFA] dark:border-white/[0.07] dark:bg-[#202020]"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2 border-b border-black/[0.055] bg-black/[0.015] px-4 py-2.5 sm:px-5 dark:border-white/[0.065] dark:bg-white/[0.02]">
                      <div className="flex flex-wrap items-center gap-2">
                        <button
                          type="button"
                          onClick={() => onOpenPage(group.projectId, group.projectId)}
                          className="text-[13px] font-semibold text-[#2C2B28] hover:text-[#2383E2] dark:text-[#EAE9E5]"
                        >
                          {group.projectIcon} {group.projectTitle}
                        </button>
                        <span aria-hidden="true" className="text-[#B4B3AE]">
                          ·
                        </span>
                        <span className="font-mono text-[11.5px] tabular-nums text-[#757470] dark:text-[#8E8D89]">
                          {group.unreadCount} unread
                        </span>
                      </div>

                      {group.unreadCount > 0 && (
                        <button
                          type="button"
                          onClick={() => handleMarkGroupRead(group.events.map((e) => e.id))}
                          className="rounded-lg px-2 py-0.5 text-[11.5px] font-medium text-[#757470] whitespace-nowrap shrink-0 transition-colors hover:bg-black/[0.05] hover:text-[#2C2B28] dark:text-[#9B9A97] dark:hover:bg-white/[0.07] dark:hover:text-white"
                        >
                          Mark all read
                        </button>
                      )}
                    </div>

                    {group.disconnectedNotice && (
                      <div
                        data-testid={`disconnected-notice-${group.projectId}`}
                        className="flex items-center gap-2 border-b border-black/[0.05] bg-amber-500/[0.07] px-4 py-2 text-xs text-[#D97706] sm:px-5 dark:border-white/[0.06] dark:text-amber-300"
                      >
                        <ShieldAlert className="h-3.5 w-3.5 shrink-0" />
                        <span>{group.disconnectedNotice}</span>
                      </div>
                    )}

                    <div className="divide-y divide-black/[0.05] dark:divide-white/[0.06]">
                      {group.events.map((ev) => (
                        <div
                          key={ev.id}
                          className="group/ev flex flex-col gap-1.5 px-4 py-2.5 transition-colors hover:bg-black/[0.015] sm:flex-row sm:items-center sm:justify-between sm:px-5 dark:hover:bg-white/[0.02]"
                        >
                          <div className="min-w-0">
                            <div className="flex flex-wrap items-center gap-2 text-[12.5px]">
                              {ev.unread && (
                                <span className="text-[11px] font-semibold text-[#2383E2]">
                                  New
                                </span>
                              )}
                              <button
                                type="button"
                                onClick={() => {
                                  handleMarkEventRead(ev.id);
                                  onOpenPage(ev.targetPageId, group.projectId);
                                }}
                                className={`text-left hover:underline ${
                                  ev.unread
                                    ? 'font-medium text-[#2C2B28] dark:text-[#F1F1EF]'
                                    : 'text-[#5A5852] dark:text-[#A5A4A0]'
                                }`}
                              >
                                {ev.title}
                              </button>
                              <span aria-hidden="true" className="text-[#B4B3AE]">
                                ·
                              </span>
                              <span className="font-mono text-[11px] tabular-nums text-[#757470] dark:text-[#8E8D89]">
                                {ev.ageLabel}
                              </span>
                            </div>
                            <p className="mt-0.5 text-[12px] text-[#757470] dark:text-[#9B9A97]">
                              {ev.detail}
                            </p>
                          </div>

                          <div className="flex items-center gap-1.5 shrink-0 opacity-100 transition-opacity sm:opacity-0 sm:group-hover/ev:opacity-100 sm:focus-within/ev:opacity-100">
                            <button
                              type="button"
                              onClick={() => {
                                handleMarkEventRead(ev.id);
                                onOpenPage(ev.targetPageId, group.projectId);
                              }}
                              className="rounded-lg px-2.5 py-1 text-[12px] font-medium text-[#5A5852] transition-colors hover:bg-black/[0.05] hover:text-[#2C2B28] dark:text-[#B4B3AE] dark:hover:bg-white/[0.07] dark:hover:text-white"
                            >
                              Open
                            </button>
                            {ev.unread && (
                              <button
                                type="button"
                                onClick={() => handleMarkEventRead(ev.id)}
                                className="rounded-lg px-2 py-1 text-[11.5px] text-[#757470] whitespace-nowrap shrink-0 transition-colors hover:bg-black/[0.05] hover:text-[#2C2B28] dark:text-[#9B9A97] dark:hover:bg-white/[0.07] dark:hover:text-white"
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
          <footer className="flex flex-wrap items-center justify-between gap-3 border-t border-black/[0.055] pt-4 text-[11.5px] text-[#757470] dark:border-white/[0.065] dark:text-[#8E8D89]">
            <span>Synced automatically across your workspace</span>
            <div className="flex flex-wrap items-center gap-3">
              <button
                type="button"
                data-testid="home-switch-empty-workspace-btn"
                onClick={onStartEmptyWorkspace}
                className="underline decoration-black/20 underline-offset-2 whitespace-nowrap shrink-0 hover:text-[#2C2B28] dark:decoration-white/20 dark:hover:text-white"
              >
                Switch to Empty Workspace
              </button>
              <span aria-hidden="true">·</span>
              <button
                type="button"
                data-testid="home-reload-samples-btn"
                onClick={onLoadSampleProjects}
                className="underline decoration-black/20 underline-offset-2 whitespace-nowrap shrink-0 hover:text-[#2C2B28] dark:decoration-white/20 dark:hover:text-white"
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
