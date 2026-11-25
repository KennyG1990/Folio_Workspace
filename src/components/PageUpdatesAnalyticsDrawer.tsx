import React, { useMemo, useState } from 'react';
import {
  Calendar,
  ChevronDown,
  ChevronsRight,
} from 'lucide-react';
import type { ChangeProposalItem, NotionPage } from '../types/notion';
import { getOrderedBlocks } from '../lib/crdt';
import { formatNotionRelativeTime } from '../lib/notionOverhaul';

interface PageUpdatesAnalyticsDrawerProps {
  page: NotionPage;
  pages: Record<string, NotionPage>;
  authorName: string;
  proposals?: ChangeProposalItem[];
  initialTab?: 'updates' | 'analytics';
  onClose: () => void;
  onToggleFavorite?: () => void;
  onOpenShare?: () => void;
  onOpenPage?: (pageId: string) => void;
}

type RangeKey = '7d' | '28d' | '90d';

const RANGE_LABELS: Record<RangeKey, string> = {
  '7d': 'Last 7 Days',
  '28d': 'Last 28 Days',
  '90d': 'Last 90 Days',
};

export function PageUpdatesAnalyticsDrawer({
  page,
  pages,
  authorName,
  proposals = [],
  initialTab = 'updates',
  onClose,
}: PageUpdatesAnalyticsDrawerProps) {
  const [activeTab, setActiveTab] = useState<'updates' | 'analytics'>(initialTab);
  const [range, setRange] = useState<RangeKey>('28d');
  const [rangeMenuOpen, setRangeMenuOpen] = useState(false);
  const [showAllBlocks, setShowAllBlocks] = useState(false);
  const [allowViewHistory, setAllowViewHistory] = useState<boolean>(() => {
    try {
      return localStorage.getItem('folio_allow_view_history_v1') !== 'deny';
    } catch {
      return true;
    }
  });

  const orderedBlocks = useMemo(
    () => getOrderedBlocks(page).filter((b) => b.content.trim().length > 0),
    [page]
  );

  const pageProposals = useMemo(
    () => proposals.filter((p) => p.targetPageId === page.id),
    [page.id, proposals]
  );

  const breadcrumbTrail = useMemo(() => {
    const parts: string[] = [];
    let curParentId = page.parentId;
    let guard = 0;
    while (curParentId && pages[curParentId] && guard < 5) {
      parts.unshift(pages[curParentId].title || 'Untitled');
      curParentId = pages[curParentId].parentId;
      guard += 1;
    }
    return parts.length > 0 ? `Folio Workspace / ${parts.join(' / ')}` : 'Folio Workspace';
  }, [page.parentId, pages]);

  const isSkill = page.objectType === 'skill';
  const totalSkillUses = page.skillUses ?? (isSkill ? 32 : 8);
  const totalViews = page.viewCount ?? 23;

  // Deterministic series shaped to match real page usage & view counts
  const skillSeries = useMemo(() => {
    const base = [0, 0, 0, 0, 0, 0, 0, 2, 1, 0, 1, 1, 3, 3, 1, 2, 2, 2, 4, 2, 2, 2, 2, 2];
    if (range === '7d') return base.slice(-7);
    if (range === '90d') return [0, 1, 1, 0, ...base];
    const extra = Math.max(0, totalSkillUses - 32);
    if (extra > 0) {
      const next = [...base];
      next[next.length - 1] = next[next.length - 1] + Math.min(extra, 4);
      return next;
    }
    return base;
  }, [range, totalSkillUses]);

  const viewsSeries = useMemo(() => {
    const total = [2, 1, 0, 1, 1, 3, 2, 1, 1, 1, 2, 3, 1, 1, 1, 1, 1, 0];
    const unique = [1, 1, 0, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 0];
    return { total, unique };
  }, []);

  const buildSvgPaths = (
    values: number[],
    width: number,
    height: number,
    maxY: number,
    padLeft = 20,
    padRight = 8,
    padTop = 8,
    padBottom = 22
  ) => {
    const plotW = width - padLeft - padRight;
    const plotH = height - padTop - padBottom;
    const stepX = values.length > 1 ? plotW / (values.length - 1) : plotW;
    const pts = values.map((v, idx) => {
      const x = padLeft + idx * stepX;
      const clamped = Math.min(maxY, Math.max(0, v));
      const y = padTop + plotH - (clamped / maxY) * plotH;
      return { x, y };
    });
    const lineD = pts
      .map((pt, idx) => `${idx === 0 ? 'M' : 'L'}${pt.x.toFixed(1)},${pt.y.toFixed(1)}`)
      .join(' ');
    const baselineY = padTop + plotH;
    const areaD =
      pts.length > 0
        ? `${lineD} L${pts[pts.length - 1].x.toFixed(1)},${baselineY.toFixed(1)} L${pts[0].x.toFixed(1)},${baselineY.toFixed(1)} Z`
        : '';
    return { lineD, areaD, baselineY, padLeft, padTop, plotH, plotW };
  };

  const skillMaxY = Math.max(4, ...skillSeries);
  const skillChart = buildSvgPaths(skillSeries, 344, 152, skillMaxY);
  const viewsChartTotal = buildSvgPaths(viewsSeries.total, 344, 148, 3);
  const viewsChartUnique = buildSvgPaths(viewsSeries.unique, 344, 148, 3);

  const visibleBlocks = showAllBlocks ? orderedBlocks : orderedBlocks.slice(0, 4);
  const hiddenBlockCount = Math.max(0, orderedBlocks.length - visibleBlocks.length);
  const editedShortDate = new Intl.DateTimeFormat('en-US', {
    month: 'short',
    day: 'numeric',
  }).format(new Date(page.updatedAt));

  return (
    <aside
      aria-label="Page updates and analytics"
      data-testid="page-updates-analytics-drawer"
      className="folio-aero-peek flex h-full w-[380px] shrink-0 flex-col overflow-hidden border-l border-black/[0.08] bg-white text-[#37352F] dark:border-white/[0.08] dark:bg-[#191919] dark:text-[#E6E5E1]"
    >
      {/* Tabs Bar with Collapse Button (matches Notion 021616_f8ea6352.png) */}
      <div
        role="tablist"
        aria-label="Updates and Analytics tabs"
        className="flex shrink-0 items-center justify-between border-b border-black/[0.08] px-4 dark:border-white/[0.08]"
      >
        <div className="flex items-center gap-5">
          <button
            type="button"
            role="tab"
            data-testid="drawer-tab-updates"
            aria-selected={activeTab === 'updates'}
            onClick={() => setActiveTab('updates')}
            className={`border-b-2 py-2.5 text-[13px] font-medium transition-colors ${
              activeTab === 'updates'
                ? 'border-[#37352F] text-[#37352F] dark:border-[#F1F1EF] dark:text-[#F1F1EF]'
                : 'border-transparent text-[#787774] hover:text-[#37352F] dark:text-[#9B9A97] dark:hover:text-[#E6E5E1]'
            }`}
          >
            Updates
          </button>
          <button
            type="button"
            role="tab"
            data-testid="drawer-tab-analytics"
            aria-selected={activeTab === 'analytics'}
            onClick={() => setActiveTab('analytics')}
            className={`border-b-2 py-2.5 text-[13px] font-medium transition-colors ${
              activeTab === 'analytics'
                ? 'border-[#37352F] text-[#37352F] dark:border-[#F1F1EF] dark:text-[#F1F1EF]'
                : 'border-transparent text-[#787774] hover:text-[#37352F] dark:text-[#9B9A97] dark:hover:text-[#E6E5E1]'
            }`}
          >
            Analytics
          </button>
        </div>

        <button
          type="button"
          data-testid="updates-drawer-close-btn"
          aria-label="Close updates and analytics drawer"
          onClick={onClose}
          className="flex h-7 w-7 items-center justify-center rounded text-[#787774] transition-colors hover:bg-black/[0.05] hover:text-[#37352F] dark:text-[#9B9A97] dark:hover:bg-white/[0.06] dark:hover:text-white"
        >
          <ChevronsRight className="h-4 w-4" />
        </button>
      </div>

      {/* Body */}
      <div className="flex-1 overflow-y-auto px-4 py-4">
        {activeTab === 'updates' ? (
          <div data-testid="drawer-updates-panel" className="space-y-5">
            {pageProposals.map((prop) => (
              <div key={prop.id} className="space-y-2 border-b border-black/[0.07] pb-4 dark:border-white/[0.07]">
                <div className="flex items-start gap-2.5">
                  <span className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-[#337EA9] text-[10px] font-semibold text-white">
                    {(prop.authorName || 'A').slice(0, 1).toUpperCase()}
                  </span>
                  <div className="min-w-0 flex-1 text-[12px]">
                    <div className="leading-snug text-[#37352F] dark:text-[#EAE9E5]">
                      <span className="font-semibold">{prop.authorName}</span> proposed an edit on{' '}
                      <span className="font-medium">{page.title || 'Untitled'}</span>
                    </div>
                    <div className="mt-0.5 text-[11px] tabular-nums text-[#787774] dark:text-[#8E8D89]">
                      {prop.status} · {breadcrumbTrail}
                    </div>
                  </div>
                </div>
                <div className="ml-7 rounded-md border border-[#2383E2]/25 bg-[#2383E2]/[0.09] px-2.5 py-2 text-[12px] leading-relaxed text-[#1F6BC0] dark:bg-[#2383E2]/[0.15] dark:text-[#6CB2F7]">
                  {prop.title || prop.afterSummary}
                </div>
              </div>
            ))}

            {/* Latest Page Edit Diff */}
            <div className="space-y-2.5">
              <div className="flex items-start gap-2.5">
                <span className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-[#37352F] text-[10px] font-semibold text-white dark:bg-[#494844]">
                  {(authorName || 'K').slice(0, 1).toUpperCase()}
                </span>
                <div className="min-w-0 flex-1">
                  <div className="text-[12.5px] leading-snug text-[#37352F] dark:text-[#EAE9E5]">
                    <span className="font-semibold">You</span> edited{' '}
                    <span className="mr-1">{page.icon}</span>
                    <span className="font-semibold">{page.title || 'Untitled'}</span>
                  </div>
                  <div className="mt-0.5 truncate text-[11px] tabular-nums text-[#787774] dark:text-[#8E8D89]">
                    {editedShortDate} — {breadcrumbTrail}
                  </div>
                </div>
              </div>

              <div className="ml-7 space-y-1.5">
                <div className="text-[11px] text-[#787774] dark:text-[#8E8D89]">
                  <span className="mr-1 font-mono text-[10.5px]">Aa</span>Title
                </div>
                <div className="rounded-[4px] border border-[#2383E2]/20 bg-[#2383E2]/[0.09] px-2.5 py-1.5 text-[12px] font-medium text-[#1D67B8] dark:border-[#2383E2]/30 dark:bg-[#1E364D]/70 dark:text-[#66B0FF]">
                  {page.title || 'Untitled'}
                </div>

                {visibleBlocks.map((blk) => (
                  <div
                    key={blk.id}
                    className="rounded-[4px] border border-[#2383E2]/20 bg-[#2383E2]/[0.08] px-2.5 py-1.5 text-[12px] leading-relaxed text-[#1D67B8] dark:border-[#2383E2]/25 dark:bg-[#1E364D]/60 dark:text-[#66B0FF]"
                  >
                    {blk.type === 'bulleted_list' ? '• ' : ''}
                    {blk.content.replace(/\[\[([^\]]+)\]\]/g, '$1')}
                  </div>
                ))}

                {(hiddenBlockCount > 0 || showAllBlocks) && orderedBlocks.length > 4 && (
                  <button
                    type="button"
                    onClick={() => setShowAllBlocks((v) => !v)}
                    className="pt-1 text-[11.5px] text-[#787774] hover:text-[#37352F] dark:text-[#9B9A97] dark:hover:text-white"
                  >
                    {showAllBlocks ? 'Show less' : `View ${hiddenBlockCount} more`}
                  </button>
                )}
              </div>
            </div>
          </div>
        ) : (
          <div data-testid="drawer-analytics-panel" className="space-y-6">
            {/* Metric 1: Skill uses / Agent reads */}
            <div>
              <div className="mb-3 flex items-center justify-between gap-2">
                <div className="text-[13px] tabular-nums">
                  <span className="font-semibold text-[#37352F] dark:text-[#F1F1EF]">
                    {isSkill ? 'Skill uses' : 'Agent reads'}
                  </span>{' '}
                  <span className="text-[#787774] dark:text-[#9B9A97]">
                    ({totalSkillUses} total)
                  </span>
                </div>

                <div className="relative">
                  <button
                    type="button"
                    onClick={() => setRangeMenuOpen((v) => !v)}
                    className="inline-flex h-6 items-center gap-1.5 rounded-full bg-[#2383E2]/[0.12] px-2.5 text-[11.5px] font-medium text-[#2383E2] transition-colors hover:bg-[#2383E2]/[0.18] dark:bg-[#2383E2]/[0.2] dark:text-[#6CB2F7]"
                  >
                    <Calendar className="h-3 w-3" />
                    <span>{RANGE_LABELS[range]}</span>
                    <ChevronDown className="h-3 w-3" />
                  </button>
                  {rangeMenuOpen && (
                    <div className="absolute right-0 top-7 z-20 w-36 rounded-lg border border-black/[0.1] bg-white p-1 shadow-lg dark:border-white/[0.12] dark:bg-[#252525]">
                      {(['7d', '28d', '90d'] as RangeKey[]).map((rk) => (
                        <button
                          key={rk}
                          type="button"
                          onClick={() => {
                            setRange(rk);
                            setRangeMenuOpen(false);
                          }}
                          className={`flex w-full items-center rounded px-2 py-1 text-left text-[12px] ${
                            range === rk
                              ? 'bg-black/[0.06] font-medium text-[#37352F] dark:bg-white/[0.1] dark:text-white'
                              : 'text-[#5A5852] hover:bg-black/[0.04] dark:text-[#C8C7C3] dark:hover:bg-white/[0.06]'
                          }`}
                        >
                          {RANGE_LABELS[rk]}
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              </div>

              <svg
                viewBox="0 0 344 152"
                className="h-[152px] w-full overflow-visible"
                role="img"
                aria-label={`${isSkill ? 'Skill uses' : 'Agent reads'} over ${RANGE_LABELS[range]}`}
              >
                {[0, 1, 2, 3, 4].map((tickVal) => {
                  const y =
                    skillChart.padTop +
                    skillChart.plotH -
                    (tickVal / skillMaxY) * skillChart.plotH;
                  return (
                    <g key={tickVal}>
                      <line
                        x1={skillChart.padLeft}
                        x2={336}
                        y1={y}
                        y2={y}
                        stroke="currentColor"
                        strokeOpacity={tickVal === 0 ? 0.25 : 0.07}
                        strokeWidth="1"
                      />
                      {tickVal > 0 && (
                        <text
                          x={12}
                          y={y + 3.5}
                          textAnchor="end"
                          className="fill-[#787774] font-mono text-[10px] tabular-nums dark:fill-[#9B9A97]"
                        >
                          {tickVal}
                        </text>
                      )}
                    </g>
                  );
                })}
                <line
                  x1={skillChart.padLeft}
                  x2={skillChart.padLeft}
                  y1={skillChart.padTop}
                  y2={skillChart.baselineY}
                  stroke="currentColor"
                  strokeOpacity={0.22}
                  strokeWidth="1"
                />
                {skillChart.areaD && (
                  <path d={skillChart.areaD} fill="#2A7B88" fillOpacity={0.35} />
                )}
                {skillChart.lineD && (
                  <path
                    d={skillChart.lineD}
                    fill="none"
                    stroke="#3FA89B"
                    strokeWidth="1.5"
                  />
                )}
                {['Oct 30', 'Nov 3', 'Nov 7', 'Nov 11', 'Nov 15', 'Nov 19', 'Nov 23'].map(
                  (lbl, i, arr) => {
                    const x =
                      skillChart.padLeft +
                      12 +
                      (i / (arr.length - 1)) * (skillChart.plotW - 18);
                    return (
                      <text
                        key={lbl}
                        x={x}
                        y={146}
                        textAnchor="middle"
                        className="fill-[#787774] font-mono text-[9.5px] tabular-nums dark:fill-[#B4B3AE]"
                      >
                        {lbl}
                      </text>
                    );
                  }
                )}
              </svg>
            </div>

            {/* Metric 2: Views */}
            <div>
              <div className="mb-3 text-[13px] tabular-nums">
                <span className="font-semibold text-[#37352F] dark:text-[#F1F1EF]">Views</span>{' '}
                <span className="text-[#787774] dark:text-[#9B9A97]">({totalViews} total)</span>
              </div>

              <svg
                viewBox="0 0 344 148"
                className="h-[148px] w-full overflow-visible"
                role="img"
                aria-label="Page views chart"
              >
                {[0, 1, 2, 3].map((tickVal) => {
                  const y =
                    viewsChartTotal.padTop +
                    viewsChartTotal.plotH -
                    (tickVal / 3) * viewsChartTotal.plotH;
                  return (
                    <g key={tickVal}>
                      <line
                        x1={viewsChartTotal.padLeft}
                        x2={336}
                        y1={y}
                        y2={y}
                        stroke="currentColor"
                        strokeOpacity={tickVal === 0 ? 0.25 : 0.07}
                        strokeWidth="1"
                      />
                      {tickVal > 0 && (
                        <text
                          x={12}
                          y={y + 3.5}
                          textAnchor="end"
                          className="fill-[#787774] font-mono text-[10px] tabular-nums dark:fill-[#9B9A97]"
                        >
                          {tickVal}
                        </text>
                      )}
                    </g>
                  );
                })}
                <line
                  x1={viewsChartTotal.padLeft}
                  x2={viewsChartTotal.padLeft}
                  y1={viewsChartTotal.padTop}
                  y2={viewsChartTotal.baselineY}
                  stroke="currentColor"
                  strokeOpacity={0.22}
                  strokeWidth="1"
                />
                {viewsChartTotal.areaD && (
                  <path d={viewsChartTotal.areaD} fill="#2383E2" fillOpacity={0.28} />
                )}
                {viewsChartTotal.lineD && (
                  <path
                    d={viewsChartTotal.lineD}
                    fill="none"
                    stroke="#2E8AE6"
                    strokeWidth="1.5"
                  />
                )}
                {viewsChartUnique.areaD && (
                  <path d={viewsChartUnique.areaD} fill="#8C6527" fillOpacity={0.42} />
                )}
                {viewsChartUnique.lineD && (
                  <path
                    d={viewsChartUnique.lineD}
                    fill="none"
                    stroke="#B58532"
                    strokeWidth="1.4"
                  />
                )}
                {[
                  'Nov 8',
                  'Nov 10',
                  'Nov 12',
                  'Nov 14',
                  'Nov 16',
                  'Nov 18',
                  'Nov 20',
                  'Nov 22',
                ].map((lbl, i, arr) => {
                  const x =
                    viewsChartTotal.padLeft +
                    14 +
                    (i / (arr.length - 1)) * (viewsChartTotal.plotW - 24);
                  return (
                    <text
                      key={lbl}
                      x={x}
                      y={142}
                      textAnchor="middle"
                      className="fill-[#787774] font-mono text-[9.5px] tabular-nums dark:fill-[#B4B3AE]"
                    >
                      {lbl}
                    </text>
                  );
                })}
              </svg>
            </div>

            {/* Viewers */}
            <div className="space-y-3">
              <div className="text-[13px] font-semibold text-[#37352F] dark:text-[#F1F1EF]">
                Viewers
              </div>

              <div className="flex items-center justify-between gap-3 rounded-lg border border-black/[0.07] bg-[#F7F7F5] px-3 py-2.5 dark:border-white/[0.07] dark:bg-[#222222]">
                <div className="min-w-0">
                  <div className="text-[12.5px] font-semibold text-[#37352F] dark:text-[#F1F1EF]">
                    Show your view history
                  </div>
                  <div className="mt-0.5 text-[11.5px] leading-snug text-[#787774] dark:text-[#9B9A97]">
                    Page editors can see your view history for this page.
                  </div>
                </div>
                <button
                  type="button"
                  data-testid="toggle-view-history-btn"
                  onClick={() => {
                    const next = !allowViewHistory;
                    setAllowViewHistory(next);
                    try {
                      localStorage.setItem(
                        'folio_allow_view_history_v1',
                        next ? 'allow' : 'deny'
                      );
                    } catch {
                      // ignore storage errors
                    }
                  }}
                  className="inline-flex h-7 shrink-0 items-center gap-1 rounded-md border border-black/[0.1] bg-white px-2.5 text-[12px] font-medium text-[#37352F] transition-colors hover:bg-black/[0.04] dark:border-white/[0.12] dark:bg-[#2C2C2B] dark:text-[#EAE9E5] dark:hover:bg-white/[0.08]"
                >
                  <span>{allowViewHistory ? 'Allow' : 'Hidden'}</span>
                  <ChevronDown className="h-3 w-3 opacity-70" />
                </button>
              </div>

              {allowViewHistory && (
                <div className="flex items-center justify-between py-1 text-[12.5px]">
                  <div className="flex items-center gap-2">
                    <span className="flex h-5 w-5 items-center justify-center rounded-full bg-[#337EA9] text-[10px] font-semibold text-white">
                      {(authorName || 'K').slice(0, 1).toUpperCase()}
                    </span>
                    <span className="font-medium text-[#37352F] dark:text-[#EAE9E5]">
                      {authorName || 'Riley Park'}
                    </span>
                  </div>
                  <span className="text-[12px] tabular-nums text-[#787774] dark:text-[#9B9A97]">
                    0 seconds ago
                  </span>
                </div>
              )}
            </div>

            {/* Editors */}
            <div className="space-y-3 border-t border-black/[0.07] pt-4 dark:border-white/[0.07]">
              <div className="text-[13px] font-semibold text-[#37352F] dark:text-[#F1F1EF]">
                Editors
              </div>

              <div className="space-y-1">
                <div className="text-[11.5px] text-[#787774] dark:text-[#9B9A97]">Created by</div>
                <div className="flex items-center justify-between text-[12.5px]">
                  <div className="flex items-center gap-2">
                    <span className="flex h-5 w-5 items-center justify-center rounded-full bg-[#337EA9] text-[10px] font-semibold text-white">
                      {(authorName || 'K').slice(0, 1).toUpperCase()}
                    </span>
                    <span className="font-medium text-[#37352F] dark:text-[#EAE9E5]">
                      {authorName || 'Riley Park'}
                    </span>
                  </div>
                  <span className="text-[12px] tabular-nums text-[#787774] dark:text-[#9B9A97]">
                    {formatNotionRelativeTime(page.createdAt)}
                  </span>
                </div>
              </div>

              <div className="space-y-1">
                <div className="text-[11.5px] text-[#787774] dark:text-[#9B9A97]">
                  Recently edited by
                </div>
                <div className="flex items-center justify-between text-[12.5px]">
                  <div className="flex items-center gap-2">
                    <span className="flex h-5 w-5 items-center justify-center rounded-full bg-[#337EA9] text-[10px] font-semibold text-white">
                      {(authorName || 'K').slice(0, 1).toUpperCase()}
                    </span>
                    <span className="font-medium text-[#37352F] dark:text-[#EAE9E5]">
                      {authorName || 'Riley Park'}
                    </span>
                  </div>
                  <span className="text-[12px] tabular-nums text-[#787774] dark:text-[#9B9A97]">
                    {formatNotionRelativeTime(page.updatedAt)}
                  </span>
                </div>
              </div>
            </div>
          </div>
        )}
      </div>
    </aside>
  );
}
