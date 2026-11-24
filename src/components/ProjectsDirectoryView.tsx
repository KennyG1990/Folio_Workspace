import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  Clock,
  FolderKanban,
  Plus,
  Search,
  Sparkles,
} from 'lucide-react';
import type { ChangeProposalItem, NotionPage } from '../types/notion';
import { deriveProjectDefaultView } from '../lib/workspaceSwitchContinuity';

interface ProjectsDirectoryViewProps {
  pages: Record<string, NotionPage>;
  proposals: ChangeProposalItem[];
  onOpenPage: (pageId: string, projectId?: string | null) => void;
  onCreateProject: () => void;
  onLoadSampleProjects?: () => void;
}

export function ProjectsDirectoryView({
  pages,
  proposals,
  onOpenPage,
  onCreateProject,
  onLoadSampleProjects,
}: ProjectsDirectoryViewProps) {
  const [query, setQuery] = useState('');
  const [filterMode, setFilterMode] = useState<'all' | 'blocked' | 'needs_owner'>('all');

  const projects = useMemo(() => {
    const raw = Object.values(pages)
      .filter((p) => !p.isTrashed && p.objectType === 'project')
      .sort((a, b) => b.updatedAt - a.updatedAt);

    return raw.map((page) => {
      const summary = deriveProjectDefaultView(page, pages);
      const pendingProposals = proposals.filter(
        (prop) =>
          prop.projectId === page.id &&
          (prop.status === 'pending' || prop.status === 'conflict')
      ).length;
      const confirmedEvidence = summary.evidence.filter(
        (ev) => ev.accessible && ev.isCurrentProof
      ).length;
      const openChecks = summary.evidence.filter(
        (ev) => ev.accessible && !ev.isCurrentProof
      ).length;
      return {
        page,
        summary,
        pendingProposals,
        confirmedEvidence,
        openChecks,
      };
    });
  }, [pages, proposals]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return projects.filter((item) => {
      if (filterMode === 'blocked' && !item.summary.hasBlocker) return false;
      if (filterMode === 'needs_owner' && !item.summary.ownerMissing) return false;
      if (!q) return true;
      return (
        item.summary.title.toLowerCase().includes(q) ||
        item.summary.owner.toLowerCase().includes(q) ||
        item.summary.outcome.toLowerCase().includes(q) ||
        item.summary.nextAction.toLowerCase().includes(q)
      );
    });
  }, [filterMode, projects, query]);

  return (
    <div
      data-testid="projects-directory-view"
      className="mx-auto w-full max-w-[1140px] px-4 py-7 sm:px-8 sm:py-9"
    >
      <div className="flex flex-col gap-4 border-b border-black/[0.08] pb-6 sm:flex-row sm:items-end sm:justify-between dark:border-white/[0.09]">
        <div>
          <div className="text-xs font-medium text-[#787774] dark:text-[#9B9A97]">
            Workspace Portfolio
          </div>
          <h1 className="mt-1 text-2xl font-bold tracking-[-0.02em] text-[#37352F] sm:text-[28px] dark:text-[#ECEBE8]">
            Projects
          </h1>
          <p className="mt-1 text-sm text-[#5A5852] dark:text-[#A5A4A0]">
            Accountable ownership, one-sentence outcomes, verified evidence, and exact next actions across active work.
          </p>
        </div>

        <button
          type="button"
          data-testid="projects-new-project-btn"
          onClick={onCreateProject}
          className="inline-flex h-8 items-center gap-1.5 rounded-md bg-[#37352F] px-3.5 text-xs font-medium text-white whitespace-nowrap shrink-0 transition-colors hover:bg-[#262520] dark:bg-[#E6E5E1] dark:text-[#191919] dark:hover:bg-white"
        >
          <Plus className="h-3.5 w-3.5" />
          New Project
        </button>
      </div>

      {/* Filter Bar */}
      <div className="mt-5 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-center gap-1 rounded-lg bg-black/[0.045] p-1 dark:bg-white/[0.06]">
          {(
            [
              { id: 'all', label: `All (${projects.length})` },
              {
                id: 'blocked',
                label: `Blocked (${projects.filter((p) => p.summary.hasBlocker).length})`,
              },
              {
                id: 'needs_owner',
                label: `Needs Owner (${projects.filter((p) => p.summary.ownerMissing).length})`,
              },
            ] as const
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setFilterMode(tab.id)}
              className={`rounded-md px-3 py-1 text-xs font-medium tabular-nums whitespace-nowrap shrink-0 transition-colors ${
                filterMode === tab.id
                  ? 'bg-white text-[#37352F] shadow-2xs dark:bg-[#2A2A2A] dark:text-white'
                  : 'text-[#787774] hover:text-[#37352F] dark:text-[#9B9A97] dark:hover:text-white'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        <div className="flex h-8 w-full items-center gap-2 rounded-md border border-black/[0.1] bg-white px-2.5 sm:w-64 dark:border-white/[0.12] dark:bg-[#202020]">
          <Search className="h-3.5 w-3.5 text-[#787774]" />
          <input
            type="text"
            aria-label="Filter projects"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search projects or owners..."
            className="w-full bg-transparent text-xs text-[#37352F] outline-none placeholder:text-[#9B9A97] dark:text-[#E6E5E1]"
          />
        </div>
      </div>

      {projects.length === 0 ? (
        <div className="mt-6 rounded-lg border border-black/[0.08] bg-[#FBFBFA] p-7 dark:border-white/[0.09] dark:bg-[#202020]">
          <div className="flex items-center gap-2 text-sm font-semibold text-[#37352F] dark:text-[#ECEBE8]">
            <FolderKanban className="h-4 w-4 text-[#2383E2]" />
            <span>No active projects yet</span>
          </div>
          <p className="mt-1.5 max-w-lg text-xs leading-relaxed text-[#5A5852] dark:text-[#A5A4A0]">
            Create a blank project to define an outcome and next action.
            {onLoadSampleProjects && ' Load sample projects to explore evidence and proposal reviews.'}
          </p>
          <div className="mt-4 flex flex-wrap items-center gap-2.5">
            <button
              type="button"
              onClick={onCreateProject}
              className="inline-flex h-8 items-center gap-1.5 rounded-md bg-[#2383E2] px-3.5 text-xs font-semibold text-white whitespace-nowrap shrink-0 hover:bg-[#1B6EC2]"
            >
              <Plus className="h-3.5 w-3.5" />
              Create Project
            </button>
            {onLoadSampleProjects && <button
              type="button"
              onClick={onLoadSampleProjects}
              className="inline-flex h-8 items-center gap-1.5 rounded-md border border-black/[0.12] bg-white px-3.5 text-xs font-medium text-[#37352F] whitespace-nowrap shrink-0 hover:bg-black/[0.04] dark:border-white/[0.14] dark:bg-[#262626] dark:text-[#E6E5E1]"
            >
              <Sparkles className="h-3.5 w-3.5 text-[#2383E2]" />
              Load Sample Projects
            </button>}
          </div>
        </div>
      ) : filtered.length === 0 ? (
        <div className="mt-6 rounded-lg border border-black/[0.08] bg-white p-6 text-xs text-[#787774] dark:border-white/[0.09] dark:bg-[#191919] dark:text-[#9B9A97]">
          No projects match the current filter.
        </div>
      ) : (
        <div className="mt-5 divide-y divide-black/[0.07] rounded-lg border border-black/[0.08] bg-white dark:divide-white/[0.08] dark:border-white/[0.09] dark:bg-[#191919]">
          {filtered.map(({ page, summary, pendingProposals, confirmedEvidence, openChecks }) => (
            <div
              key={page.id}
              data-testid={`project-directory-row-${page.id}`}
              className="p-4 transition-colors hover:bg-black/[0.015] sm:px-5 dark:hover:bg-white/[0.02]"
            >
              <div className="flex flex-col gap-3 lg:flex-row lg:items-start lg:justify-between">
                <div className="min-w-0 flex-1 space-y-1.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => onOpenPage(page.id, page.id)}
                      className="text-base font-semibold text-[#37352F] hover:text-[#2383E2] dark:text-[#ECEBE8]"
                    >
                      {summary.icon} {summary.title}
                    </button>
                    <span aria-hidden="true" className="text-[#B4B3AE]">·</span>
                    <span className="text-xs text-[#787774] dark:text-[#9B9A97]">
                      {summary.stage}
                    </span>
                    <span aria-hidden="true" className="text-[#B4B3AE]">·</span>
                    {summary.ownerMissing ? (
                      <span className="inline-flex items-center gap-1 text-xs font-medium text-[#DC2626] dark:text-red-400">
                        <AlertTriangle className="h-3 w-3" />
                        {summary.owner}
                      </span>
                    ) : (
                      <span className="text-xs text-[#5A5852] dark:text-[#A5A4A0]">
                        Owner: {summary.owner}
                      </span>
                    )}
                  </div>

                  <p className="text-xs leading-relaxed text-[#5A5852] dark:text-[#A5A4A0]">
                    {summary.outcome}
                  </p>

                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1 pt-0.5 text-xs text-[#787774] dark:text-[#9B9A97]">
                    <span>
                      <strong className="font-medium text-[#37352F] dark:text-[#E6E5E1]">Next:</strong>{' '}
                      {summary.nextAction} ({summary.nextActionOwner})
                    </span>
                    {summary.hasBlocker && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span className="text-[#DC2626] dark:text-red-400">
                          Blocker: {summary.blockerSummary}
                        </span>
                      </>
                    )}
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-3 shrink-0 lg:flex-col lg:items-end">
                  <div className="flex items-center gap-2.5 text-xs tabular-nums text-[#787774] dark:text-[#9B9A97]">
                    <span className="inline-flex items-center gap-1 text-[#16A34A] dark:text-emerald-400">
                      <CheckCircle2 className="h-3.5 w-3.5" />
                      {confirmedEvidence} confirmed
                    </span>
                    <span aria-hidden="true">·</span>
                    <span className="inline-flex items-center gap-1 text-[#D97706] dark:text-amber-400">
                      <Clock className="h-3.5 w-3.5" />
                      {openChecks} open
                    </span>
                    {pendingProposals > 0 && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span className="font-medium text-[#2383E2]">
                          {pendingProposals} proposal{pendingProposals === 1 ? '' : 's'}
                        </span>
                      </>
                    )}
                  </div>

                  <div className="flex items-center gap-2">
                    {summary.nextActionTarget.accessible && summary.nextActionTarget.pageId && (
                      <button
                        type="button"
                        onClick={() =>
                          onOpenPage(summary.nextActionTarget.pageId!, page.id)
                        }
                        className="inline-flex h-7 items-center gap-1 rounded border border-black/[0.1] px-2.5 text-xs font-medium text-[#37352F] whitespace-nowrap shrink-0 hover:bg-black/[0.04] dark:border-white/[0.12] dark:text-[#E6E5E1] dark:hover:bg-white/[0.06]"
                      >
                        Continue Work Item
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => onOpenPage(page.id, page.id)}
                      className="inline-flex h-7 items-center gap-1 rounded bg-[#2383E2] px-2.5 text-xs font-medium text-white whitespace-nowrap shrink-0 hover:bg-[#1B6EC2]"
                    >
                      Open Project
                      <ArrowRight className="h-3 w-3" />
                    </button>
                  </div>
                </div>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
