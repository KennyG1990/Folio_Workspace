import React, { useMemo, useState } from 'react';
import {
  ArrowRight,
  Calendar,
  Check,
  Clock,
  Minus,
  Plus,
  RotateCcw,
  Trash2,
} from 'lucide-react';
import type { NotionPage } from '../types/notion';
import {
  addDaysToDateKey,
  computeTodayFocusSummary,
  cycleLinearPriority,
  extractActionableWorkspaceTasks,
  formatDateKeyLocal,
  formatDurationCompact,
  formatMinutesAsClock,
  type CalendarSlotInput,
  type TodayPlannerPersistedState,
  type TodayScheduledBlock,
  type WorkspaceActionableTask,
} from '../lib/todayAndLinearEngine';

interface TodayTimeboxSectionProps {
  pages: Record<string, NotionPage>;
  allowedProjectIds: Set<string> | null;
  plannerState: TodayPlannerPersistedState;
  calendarEvents?: CalendarSlotInput[];
  onScheduleTask: (task: WorkspaceActionableTask, durationMinutes: number) => void;
  onAddCustomBlock: (title: string, durationMinutes: number) => void;
  onToggleBlockComplete: (block: TodayScheduledBlock, nextCompleted: boolean) => void;
  onAdjustBlockTiming: (
    blockId: string,
    patch: { startMinutes?: number; durationMinutes?: number }
  ) => void;
  onRemoveBlock: (blockId: string) => void;
  onRolloverUnfinished: (fromDateKey: string, toDateKey: string) => void;
  onCycleTaskPriority?: (task: WorkspaceActionableTask) => void;
  onOpenPage: (pageId: string, projectId?: string | null) => void;
  onOpenQuickIssue?: () => void;
}

const PRIORITY_TEXT: Record<string, { label: string; className: string }> = {
  urgent: {
    label: 'Urgent',
    className: 'text-[#DC2626] dark:text-red-400 font-semibold',
  },
  high: {
    label: 'High',
    className: 'text-[#D97706] dark:text-amber-400 font-medium',
  },
  medium: {
    label: 'Medium',
    className: 'text-[#5A5852] dark:text-[#A8A7A2]',
  },
  low: {
    label: 'Low',
    className: 'text-[#8E8D89] dark:text-[#787774]',
  },
};

export function TodayTimeboxSection({
  pages,
  allowedProjectIds,
  plannerState,
  calendarEvents = [],
  onScheduleTask,
  onAddCustomBlock,
  onToggleBlockComplete,
  onAdjustBlockTiming,
  onRemoveBlock,
  onRolloverUnfinished,
  onCycleTaskPriority,
  onOpenPage,
  onOpenQuickIssue,
}: TodayTimeboxSectionProps) {
  const todayKey = formatDateKeyLocal();
  const tomorrowKey = addDaysToDateKey(todayKey, 1);

  const [selectedDay, setSelectedDay] = useState<'today' | 'tomorrow'>('today');
  const [backlogFilter, setBacklogFilter] = useState('');
  const [customBlockTitle, setCustomBlockTitle] = useState('');
  const [customDuration, setCustomDuration] = useState<number>(60);

  const activeDateKey = selectedDay === 'today' ? todayKey : tomorrowKey;
  const activeBlocks = useMemo(
    () => plannerState.blocksByDate[activeDateKey] ?? [],
    [activeDateKey, plannerState.blocksByDate]
  );

  const scheduledBlocksOpen = useMemo(() => {
    const openBlocks: TodayScheduledBlock[] = [];
    for (const list of Object.values(plannerState.blocksByDate)) {
      for (const blk of list) {
        if (!blk.completed) {
          openBlocks.push(blk);
        }
      }
    }
    return openBlocks;
  }, [plannerState.blocksByDate]);

  const scheduledTaskIds = useMemo(() => {
    const ids = new Set<string>();
    for (const blk of scheduledBlocksOpen) {
      if (blk.taskId) {
        ids.add(blk.taskId);
      }
    }
    return ids;
  }, [scheduledBlocksOpen]);

  const allTasks = useMemo(
    () => extractActionableWorkspaceTasks(pages, allowedProjectIds),
    [allowedProjectIds, pages]
  );

  const unscheduledTasks = useMemo(() => {
    const q = backlogFilter.trim().toLowerCase();
    return allTasks
      .filter((t) => {
        if (t.completed || scheduledTaskIds.has(t.id)) return false;
        const lowerTaskTitle = t.title.trim().toLowerCase();
        const matchedByPageAndTitle = scheduledBlocksOpen.some((blk) => {
          const lowerBlkTitle = blk.title.trim().toLowerCase();
          return (
            Boolean(lowerBlkTitle) &&
            blk.pageId === t.pageId &&
            (lowerTaskTitle === lowerBlkTitle || lowerTaskTitle.startsWith(`${lowerBlkTitle} (`))
          );
        });
        return !matchedByPageAndTitle;
      })
      .filter((t) => {
        if (!q) return true;
        return (
          t.title.toLowerCase().includes(q) ||
          t.projectTitle.toLowerCase().includes(q)
        );
      })
      .slice(0, 12);
  }, [allTasks, backlogFilter, scheduledBlocksOpen, scheduledTaskIds]);

  const summary = useMemo(
    () =>
      computeTodayFocusSummary(
        activeBlocks,
        selectedDay === 'today' ? calendarEvents : [],
        plannerState.dailyCapacityMinutes || 360
      ),
    [activeBlocks, calendarEvents, plannerState.dailyCapacityMinutes, selectedDay]
  );

  const unfinishedTodayCount = useMemo(
    () => (plannerState.blocksByDate[todayKey] ?? []).filter((b) => !b.completed).length,
    [plannerState.blocksByDate, todayKey]
  );

  const handleCustomSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const clean = customBlockTitle.trim();
    if (!clean) return;
    onAddCustomBlock(clean, customDuration);
    setCustomBlockTitle('');
  };

  return (
    <section
      aria-labelledby="today-timebox-heading"
      data-testid="today-timebox-section"
      className="space-y-3"
    >
      <div className="flex flex-wrap items-center justify-between gap-3 px-0.5">
        <div className="flex flex-wrap items-center gap-2">
          <h2
            id="today-timebox-heading"
            className="text-[13px] font-semibold text-[#5A5852] dark:text-[#B4B3AE]"
          >
            Daily time-blocking
          </h2>
          <span aria-hidden="true" className="text-xs text-[#9B9A97]">
            ·
          </span>
          <span
            data-testid="today-capacity-readout"
            className={`font-mono text-[12px] tabular-nums ${
              summary.isOverCapacity
                ? 'font-semibold text-[#D97706] dark:text-amber-400'
                : 'text-[#757470] dark:text-[#9B9A97]'
            }`}
          >
            {formatDurationCompact(summary.plannedMinutes)} planned /{' '}
            {formatDurationCompact(summary.capacityMinutes)} focus cap
            {summary.completedMinutes > 0
              ? ` · ${formatDurationCompact(summary.completedMinutes)} done`
              : ''}
            {summary.isOverCapacity
              ? ` · +${formatDurationCompact(summary.overloadMinutes)} over realistic cap`
              : ''}
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {selectedDay === 'today' && unfinishedTodayCount > 0 && (
            <button
              type="button"
              data-testid="today-rollover-btn"
              onClick={() => onRolloverUnfinished(todayKey, tomorrowKey)}
              className="inline-flex h-7.5 items-center gap-1.5 rounded-lg px-2.5 text-[12px] font-medium text-[#5A5852] whitespace-nowrap shrink-0 transition-colors hover:bg-black/[0.05] hover:text-[#2C2B28] dark:text-[#B4B3AE] dark:hover:bg-white/[0.07] dark:hover:text-white"
            >
              <RotateCcw className="h-3.5 w-3.5 opacity-80" />
              <span>Roll over {unfinishedTodayCount} to tomorrow</span>
            </button>
          )}

          {onOpenQuickIssue && (
            <button
              type="button"
              data-testid="today-open-quick-issue-btn"
              onClick={onOpenQuickIssue}
              className="inline-flex h-7.5 items-center gap-1.5 rounded-lg border border-black/[0.08] bg-white px-2.5 text-[12px] font-medium text-[#2C2B28] whitespace-nowrap shrink-0 transition-colors hover:bg-black/[0.03] dark:border-white/[0.1] dark:bg-[#262626] dark:text-[#EAE9E5] dark:hover:bg-white/[0.06]"
            >
              <Plus className="h-3.5 w-3.5" />
              <span>New issue</span>
              <kbd className="font-mono text-[10.5px] text-[#787774] dark:text-[#9B9A97]">
                C
              </kbd>
            </button>
          )}

          <div className="inline-flex items-center gap-0.5 rounded-lg bg-[#F2F2EF] p-0.5 dark:bg-[#252524]">
            <button
              type="button"
              data-testid="today-tab-today"
              onClick={() => setSelectedDay('today')}
              className={`h-7 rounded-md px-2.5 text-[12px] font-medium whitespace-nowrap shrink-0 transition-colors ${
                selectedDay === 'today'
                  ? 'bg-white text-[#2C2B28] shadow-2xs dark:bg-[#323230] dark:text-white'
                  : 'text-[#757470] hover:text-[#2C2B28] dark:text-[#9B9A97] dark:hover:text-white'
              }`}
            >
              Today
            </button>
            <button
              type="button"
              data-testid="today-tab-tomorrow"
              onClick={() => setSelectedDay('tomorrow')}
              className={`h-7 rounded-md px-2.5 text-[12px] font-medium whitespace-nowrap shrink-0 transition-colors ${
                selectedDay === 'tomorrow'
                  ? 'bg-white text-[#2C2B28] shadow-2xs dark:bg-[#323230] dark:text-white'
                  : 'text-[#757470] hover:text-[#2C2B28] dark:text-[#9B9A97] dark:hover:text-white'
              }`}
            >
              Tomorrow
            </button>
          </div>
        </div>
      </div>

      {/* Two-Column Sunsama-Style Split: Unscheduled Project Backlog (Left) + Daily Schedule (Right) */}
      <div className="folio-aero-card grid grid-cols-1 divide-y divide-black/[0.06] overflow-hidden rounded-2xl border border-black/[0.06] bg-[#FBFBFA] lg:grid-cols-[minmax(0,1fr)_minmax(0,1.15fr)] lg:divide-x lg:divide-y-0 dark:divide-white/[0.07] dark:border-white/[0.07] dark:bg-[#202020]">
        {/* Left Column: Pull from Active Projects */}
        <div className="flex flex-col p-4 sm:p-5">
          <div className="flex items-center justify-between gap-2 pb-3">
            <div className="text-[12.5px] font-semibold text-[#2C2B28] dark:text-[#ECEBE8]">
              Ready to schedule
            </div>
            <span className="font-mono text-[11.5px] tabular-nums text-[#757470] dark:text-[#9B9A97]">
              {unscheduledTasks.length} open
            </span>
          </div>

          <input
            type="text"
            aria-label="Filter unscheduled project tasks"
            data-testid="today-backlog-filter"
            value={backlogFilter}
            onChange={(e) => setBacklogFilter(e.target.value)}
            placeholder="Filter open project tasks..."
            className="mb-3 h-8 w-full rounded-lg border border-black/[0.08] bg-white px-2.5 text-[12.5px] text-[#2C2B28] outline-none transition-colors focus:border-[#2383E2] dark:border-white/[0.1] dark:bg-[#191918] dark:text-[#EAE9E5]"
          />

          {unscheduledTasks.length === 0 ? (
            <div className="py-6 text-center text-[12.5px] text-[#757470] dark:text-[#9B9A97]">
              Every open task in this scope is scheduled or complete.
            </div>
          ) : (
            <div className="divide-y divide-black/[0.05] dark:divide-white/[0.06]">
              {unscheduledTasks.slice(0, 6).map((task) => {
                const prioMeta = PRIORITY_TEXT[task.priority] ?? PRIORITY_TEXT.medium;
                return (
                  <div
                    key={task.id}
                    data-testid={`unscheduled-task-${task.id}`}
                    className="group flex items-center justify-between gap-3 py-2.5"
                  >
                    <div className="min-w-0 flex-1">
                      <button
                        type="button"
                        onClick={() => onOpenPage(task.pageId, task.projectId)}
                        className="block max-w-full truncate text-left text-[13px] font-medium text-[#2C2B28] hover:text-[#2383E2] hover:underline dark:text-[#EAE9E5]"
                      >
                        {task.title}
                      </button>
                      <div className="mt-0.5 flex min-w-0 items-center gap-1.5 text-[11px] text-[#757470] dark:text-[#9B9A97]">
                        <span className="min-w-0 truncate">
                          {task.projectIcon} {task.projectTitle}
                        </span>
                        <span aria-hidden="true" className="shrink-0">·</span>
                        {onCycleTaskPriority && task.sourceKind === 'database_row' ? (
                          <button
                            type="button"
                            onClick={() => onCycleTaskPriority(task)}
                            title={`Cycle priority (currently ${prioMeta.label}, next ${cycleLinearPriority(task.priority)})`}
                            className={`shrink-0 whitespace-nowrap ${prioMeta.className} hover:underline`}
                          >
                            {prioMeta.label}
                          </button>
                        ) : (
                          <span className={`shrink-0 whitespace-nowrap ${prioMeta.className}`}>{prioMeta.label}</span>
                        )}
                      </div>
                    </div>

                    <div className="flex shrink-0 items-center gap-1">
                      <button
                        type="button"
                        data-testid={`schedule-30m-${task.id}`}
                        onClick={() => onScheduleTask(task, 30)}
                        className="h-7 rounded-md px-2 font-mono text-[11px] font-medium tabular-nums text-[#5A5852] whitespace-nowrap shrink-0 transition-colors hover:bg-black/[0.06] hover:text-[#2C2B28] dark:text-[#B4B3AE] dark:hover:bg-white/[0.08] dark:hover:text-white"
                      >
                        +30m
                      </button>
                      <button
                        type="button"
                        data-testid={`schedule-60m-${task.id}`}
                        onClick={() => onScheduleTask(task, 60)}
                        className="inline-flex h-7 items-center gap-1 rounded-md bg-[#2383E2]/[0.1] px-2.5 font-mono text-[11px] font-semibold tabular-nums text-[#2383E2] whitespace-nowrap shrink-0 transition-colors hover:bg-[#2383E2]/[0.18] dark:bg-[#2383E2]/[0.2] dark:text-[#6CB2F7]"
                      >
                        <span>+1h</span>
                        <ArrowRight className="h-3 w-3" />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* Right Column: Time-Blocked Schedule */}
        <div className="flex flex-col p-4 sm:p-5">
          <div className="flex items-center justify-between gap-2 pb-3">
            <div className="flex items-center gap-2 text-[12.5px] font-semibold text-[#2C2B28] dark:text-[#ECEBE8]">
              <Clock className="h-3.5 w-3.5 text-[#2383E2]" />
              <span>
                {selectedDay === 'today' ? 'Today timeline' : 'Tomorrow timeline'}
              </span>
              <span className="font-mono text-[11.5px] font-normal tabular-nums text-[#757470] dark:text-[#9B9A97]">
                {activeDateKey}
              </span>
            </div>
            <div className="h-1.5 w-24 overflow-hidden rounded-full bg-black/[0.07] dark:bg-white/[0.09]">
              <div
                className={`h-full transition-transform duration-150 origin-left ${
                  summary.isOverCapacity ? 'bg-[#D97706]' : 'bg-[#16A34A]'
                }`}
                style={{
                  transform: `scaleX(${Math.min(
                    1,
                    (summary.plannedMinutes + summary.meetingMinutes) /
                      Math.max(1, summary.capacityMinutes)
                  )})`,
                }}
              />
            </div>
          </div>

          {/* Merged Calendar Meetings Indicator when present */}
          {selectedDay === 'today' && calendarEvents.length > 0 && (
            <div className="mb-2.5 space-y-1 border-b border-black/[0.05] pb-2.5 dark:border-white/[0.06]">
              {calendarEvents.slice(0, 3).map((ev) => {
                const dt = new Date(ev.startIso);
                const startLabel = Number.isNaN(dt.getTime())
                  ? 'All day'
                  : `${String(dt.getHours()).padStart(2, '0')}:${String(dt.getMinutes()).padStart(2, '0')}`;
                return (
                  <div
                    key={ev.id}
                    className="flex items-center justify-between gap-2 text-[12px] text-[#5A5852] dark:text-[#B4B3AE]"
                  >
                    <span className="flex min-w-0 items-center gap-2">
                      <Calendar className="h-3.5 w-3.5 shrink-0 text-[#2383E2]" />
                      <span className="truncate">{ev.title}</span>
                    </span>
                    <span className="shrink-0 font-mono text-[11px] tabular-nums text-[#757470] dark:text-[#9B9A97]">
                      {startLabel}
                    </span>
                  </div>
                );
              })}
            </div>
          )}

          {activeBlocks.length === 0 ? (
            <div
              data-testid="today-empty-timeline"
              className="py-5 text-[12.5px] leading-relaxed text-[#757470] dark:text-[#9B9A97]"
            >
              No focus blocks scheduled for {selectedDay} yet. Click <strong className="font-medium text-[#2C2B28] dark:text-[#EAE9E5]">+1h</strong> on an open project task or add a custom focus block below.
            </div>
          ) : (
            <div
              data-testid="today-scheduled-list"
              className="divide-y divide-black/[0.055] dark:divide-white/[0.065]"
            >
              {activeBlocks.map((blk) => {
                const endMinutes = blk.startMinutes + blk.durationMinutes;
                return (
                  <div
                    key={blk.id}
                    data-testid={`today-block-${blk.id}`}
                    className="group/blk flex items-center justify-between gap-2.5 py-2.5"
                  >
                    <div className="flex min-w-0 flex-1 items-start gap-2.5">
                      <button
                        type="button"
                        role="checkbox"
                        aria-checked={blk.completed}
                        aria-label={`Mark "${blk.title}" ${blk.completed ? 'incomplete' : 'complete'}`}
                        data-testid={`toggle-today-block-${blk.id}`}
                        onClick={() => onToggleBlockComplete(blk, !blk.completed)}
                        className={`mt-0.5 flex h-4.5 w-4.5 shrink-0 items-center justify-center rounded border transition-colors ${
                          blk.completed
                            ? 'border-[#16A34A] bg-[#16A34A] text-white'
                            : 'border-black/[0.22] bg-white hover:border-[#2383E2] dark:border-white/[0.25] dark:bg-[#191918]'
                        }`}
                      >
                        {blk.completed && <Check className="h-3 w-3" />}
                      </button>

                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-2">
                          <span className="shrink-0 font-mono text-[11.5px] font-medium tabular-nums text-[#2383E2] dark:text-[#6CB2F7]">
                            {formatMinutesAsClock(blk.startMinutes)}–{formatMinutesAsClock(endMinutes)}
                          </span>
                          <span
                            className={`truncate text-[13px] font-medium ${
                              blk.completed
                                ? 'line-through text-[#8E8D89] dark:text-[#787774]'
                                : 'text-[#2C2B28] dark:text-[#F1F1EF]'
                            }`}
                          >
                            {blk.title}
                          </span>
                        </div>

                        <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[11px] text-[#757470] dark:text-[#9B9A97]">
                          {blk.pageId ? (
                            <button
                              type="button"
                              onClick={() => onOpenPage(blk.pageId!, blk.projectId)}
                              className="truncate max-w-[160px] hover:text-[#2C2B28] hover:underline dark:hover:text-white"
                            >
                              {blk.projectIcon} {blk.projectTitle}
                            </button>
                          ) : (
                            <span>{blk.projectIcon} {blk.projectTitle}</span>
                          )}
                          <span aria-hidden="true">·</span>
                          <span className="font-mono tabular-nums">
                            {formatDurationCompact(blk.durationMinutes)}
                          </span>
                          {blk.rolledOverCount > 0 && (
                            <>
                              <span aria-hidden="true">·</span>
                              <span className="tabular-nums text-[#D97706] dark:text-amber-400">
                                Rolled over {blk.rolledOverCount}×
                              </span>
                            </>
                          )}
                        </div>
                      </div>
                    </div>

                    <div className="flex shrink-0 items-center gap-0.5 opacity-100 transition-opacity sm:opacity-0 sm:group-hover/blk:opacity-100 sm:focus-within/blk:opacity-100">
                      <button
                        type="button"
                        aria-label={`Shorten "${blk.title}" by 15 minutes`}
                        onClick={() =>
                          onAdjustBlockTiming(blk.id, {
                            durationMinutes: Math.max(15, blk.durationMinutes - 15),
                          })
                        }
                        className="flex h-6 w-6 items-center justify-center rounded text-[#757470] hover:bg-black/[0.06] hover:text-[#2C2B28] dark:text-[#9B9A97] dark:hover:bg-white/[0.08] dark:hover:text-white"
                      >
                        <Minus className="h-3 w-3" />
                      </button>
                      <button
                        type="button"
                        aria-label={`Extend "${blk.title}" by 15 minutes`}
                        onClick={() =>
                          onAdjustBlockTiming(blk.id, {
                            durationMinutes: Math.min(240, blk.durationMinutes + 15),
                          })
                        }
                        className="flex h-6 w-6 items-center justify-center rounded text-[#757470] hover:bg-black/[0.06] hover:text-[#2C2B28] dark:text-[#9B9A97] dark:hover:bg-white/[0.08] dark:hover:text-white"
                      >
                        <Plus className="h-3 w-3" />
                      </button>
                      <button
                        type="button"
                        aria-label={`Remove "${blk.title}" from schedule`}
                        onClick={() => onRemoveBlock(blk.id)}
                        className="flex h-6 w-6 items-center justify-center rounded text-[#757470] hover:bg-red-500/10 hover:text-[#DC2626] dark:text-[#9B9A97] dark:hover:text-red-400"
                      >
                        <Trash2 className="h-3 w-3" />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          {/* Fast Inline Custom Focus Block Composer */}
          <form onSubmit={handleCustomSubmit} className="mt-auto flex items-center gap-2 pt-3">
            <input
              type="text"
              aria-label="Add focus block title"
              data-testid="today-custom-block-input"
              value={customBlockTitle}
              onChange={(e) => setCustomBlockTitle(e.target.value)}
              placeholder="Add a focus block..."
              className="h-8 min-w-0 flex-1 rounded-lg border border-black/[0.08] bg-white px-2.5 text-[12.5px] text-[#2C2B28] outline-none transition-colors focus:border-[#2383E2] dark:border-white/[0.1] dark:bg-[#191918] dark:text-[#EAE9E5]"
            />
            <select
              aria-label="Focus block duration"
              value={customDuration}
              onChange={(e) => setCustomDuration(Number(e.target.value))}
              className="h-8 rounded-lg border border-black/[0.08] bg-white px-2 font-mono text-[12px] tabular-nums text-[#2C2B28] outline-none dark:border-white/[0.1] dark:bg-[#191918] dark:text-[#EAE9E5]"
            >
              <option value={30}>30m</option>
              <option value={45}>45m</option>
              <option value={60}>1h</option>
              <option value={90}>1h 30m</option>
              <option value={120}>2h</option>
            </select>
            <button
              type="submit"
              disabled={!customBlockTitle.trim()}
              data-testid="today-add-custom-block-btn"
              className="inline-flex h-8 items-center gap-1 rounded-lg bg-[#2383E2] px-3 text-[12px] font-semibold text-white whitespace-nowrap shrink-0 transition-colors hover:bg-[#1B6EC2] disabled:opacity-45"
            >
              <Plus className="h-3.5 w-3.5" />
              <span>Block</span>
            </button>
          </form>
        </div>
      </div>
    </section>
  );
}
