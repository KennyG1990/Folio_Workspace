import React, { useMemo, useState } from 'react';
import { ArrowRight, CalendarCheck2, Check, Plus, RotateCcw, X } from 'lucide-react';
import {
  formatDurationCompact,
  type TodayScheduledBlock,
  type WorkspaceActionableTask,
} from '../lib/todayAndLinearEngine';
import {
  applyRolloverTriageAction,
  buildWeeklyResetSummary,
  resolveNextMondayDateKey,
  type RolloverTriageAction,
} from '../lib/saasSuiteEngine';

interface WeeklyResetCoachModalProps {
  isOpen: boolean;
  todayKey: string;
  blocksByDate: Record<string, TodayScheduledBlock[]>;
  actionableTasks: WorkspaceActionableTask[];
  onClose: () => void;
  onSeedSampleRollover?: () => void;
  onCompleteReset: (payload: {
    mondayDateKey: string;
    triagedBlocksById: Record<string, TodayScheduledBlock | null>;
    triageDecisions: Array<{ title: string; decisionLabel: string }>;
    mondayPriorities: string[];
    completedTitles: string[];
  }) => void;
}

const ACTION_LABELS: Record<RolloverTriageAction, string> = {
  split_30m: 'Split into 30m first step on Monday',
  move_monday: 'Move cleanly to Monday',
  drop: 'Let go and clear from schedule',
};

export function WeeklyResetCoachModal({
  isOpen,
  todayKey,
  blocksByDate,
  actionableTasks,
  onClose,
  onSeedSampleRollover,
  onCompleteReset,
}: WeeklyResetCoachModalProps) {
  const [step, setStep] = useState<1 | 2 | 3>(1);
  const [decisionsById, setDecisionsById] = useState<Record<string, RolloverTriageAction>>({});
  const [selectedPriorities, setSelectedPriorities] = useState<string[]>([]);
  const [customPriorityDraft, setCustomPriorityDraft] = useState('');

  const summary = useMemo(
    () => buildWeeklyResetSummary(blocksByDate, actionableTasks),
    [actionableTasks, blocksByDate]
  );

  const mondayDateKey = useMemo(() => resolveNextMondayDateKey(todayKey), [todayKey]);

  if (!isOpen) return null;

  const rolloverList =
    summary.chronicRollovers.length > 0
      ? summary.chronicRollovers
      : summary.gentleRollovers;

  const togglePriority = (title: string) => {
    setSelectedPriorities((prev) => {
      if (prev.includes(title)) {
        return prev.filter((item) => item !== title);
      }
      if (prev.length >= 3) return prev;
      return [...prev, title];
    });
  };

  const handleAddCustomPriority = () => {
    const clean = customPriorityDraft.trim();
    if (!clean) return;
    if (!selectedPriorities.includes(clean) && selectedPriorities.length < 3) {
      setSelectedPriorities((prev) => [...prev, clean]);
    }
    setCustomPriorityDraft('');
  };

  const handleFinishReset = () => {
    const triagedBlocksById: Record<string, TodayScheduledBlock | null> = {};
    const triageDecisions: Array<{ title: string; decisionLabel: string }> = [];

    for (const block of rolloverList) {
      const action = decisionsById[block.id];
      if (!action) continue;
      triagedBlocksById[block.id] = applyRolloverTriageAction(block, action, mondayDateKey);
      triageDecisions.push({
        title: block.title,
        decisionLabel: ACTION_LABELS[action],
      });
    }

    const finalMondayPriorities =
      selectedPriorities.length > 0
        ? selectedPriorities
        : summary.suggestedMondayPriorities.slice(0, 2).length > 0
          ? summary.suggestedMondayPriorities.slice(0, 2)
          : ['Protect 60 minutes for top project deliverable'];

    onCompleteReset({
      mondayDateKey,
      triagedBlocksById,
      triageDecisions,
      mondayPriorities: finalMondayPriorities,
      completedTitles: summary.completedTitles,
    });
    onClose();
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="weekly-reset-title"
      data-testid="weekly-reset-modal"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-xs"
    >
      <div className="w-full max-w-xl rounded-2xl border border-black/[0.08] bg-white p-6 shadow-2xl sm:p-7 dark:border-white/[0.1] dark:bg-[#1E1E1D]">
        <div className="flex items-start justify-between gap-4">
          <div>
            <p className="text-xs font-medium text-[#5A5852] dark:text-[#A5A4A0]">
              3-minute Friday review · Step <span className="tabular-nums">{step}</span> of 3
            </p>
            <h2
              id="weekly-reset-title"
              className="mt-1 text-xl font-bold tracking-tight text-[#2C2B28] dark:text-[#F1F1EF]"
            >
              Weekly Reset with Jarvis
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close Weekly Reset"
            className="flex h-8 w-8 items-center justify-center rounded-lg text-[#757470] hover:bg-black/[0.05] hover:text-[#2C2B28] dark:text-[#9B9A97] dark:hover:bg-white/[0.07] dark:hover:text-white"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Step tabs */}
        <div className="mt-4 grid grid-cols-3 gap-1 rounded-xl bg-[#F5F5F3] p-1 dark:bg-[#262625]">
          {[
            { id: 1 as const, label: '1. Finished wins' },
            { id: 2 as const, label: '2. Rolled-over tasks' },
            { id: 3 as const, label: '3. Monday Top 3' },
          ].map((tab) => (
            <button
              key={tab.id}
              type="button"
              data-testid={`weekly-reset-step-${tab.id}`}
              onClick={() => setStep(tab.id)}
              className={`h-8 rounded-lg px-2.5 text-xs font-medium whitespace-nowrap shrink-0 transition-colors ${
                step === tab.id
                  ? 'bg-white text-[#2C2B28] shadow-2xs dark:bg-[#1E1E1D] dark:text-[#F1F1EF]'
                  : 'text-[#757470] hover:text-[#2C2B28] dark:text-[#9B9A97] dark:hover:text-white'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        {step === 1 && (
          <div data-testid="weekly-reset-panel-wins" className="mt-5 space-y-4">
            <div className="grid grid-cols-2 gap-3">
              <div className="rounded-xl border border-black/[0.07] bg-[#F8F8F6] p-3.5 dark:border-white/[0.08] dark:bg-[#252524]">
                <div className="text-xs text-[#757470] dark:text-[#9B9A97]">Completed focus blocks</div>
                <div className="mt-1 text-2xl font-bold tabular-nums text-[#2C2B28] dark:text-[#F1F1EF]">
                  {summary.completedBlocksCount}
                </div>
              </div>
              <div className="rounded-xl border border-black/[0.07] bg-[#F8F8F6] p-3.5 dark:border-white/[0.08] dark:bg-[#252524]">
                <div className="text-xs text-[#757470] dark:text-[#9B9A97]">Focused work protected</div>
                <div className="mt-1 text-2xl font-bold tabular-nums text-[#2C2B28] dark:text-[#F1F1EF]">
                  {formatDurationCompact(summary.completedMinutes)}
                </div>
              </div>
            </div>

            <div>
              <h3 className="text-xs font-semibold text-[#5A5852] dark:text-[#B4B3AE]">
                What you moved forward
              </h3>
              {summary.completedTitles.length === 0 ? (
                <p className="mt-2 text-xs text-[#757470] dark:text-[#9B9A97]">
                  No checked-off blocks yet this week—that&apos;s fine. Let&apos;s clear any stuck tasks and set a calm plan for Monday.
                </p>
              ) : (
                <ul className="mt-2 space-y-1.5">
                  {summary.completedTitles.slice(0, 6).map((title) => (
                    <li
                      key={title}
                      className="flex items-center gap-2 text-xs text-[#2C2B28] dark:text-[#E6E5E1]"
                    >
                      <Check className="h-3.5 w-3.5 shrink-0 text-[#0F7B6C] dark:text-[#4DAB9A]" />
                      <span className="truncate">{title}</span>
                    </li>
                  ))}
                </ul>
              )}
            </div>

            <div className="flex justify-end border-t border-black/[0.06] pt-4 dark:border-white/[0.08]">
              <button
                type="button"
                data-testid="weekly-reset-next-to-2"
                onClick={() => setStep(2)}
                className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-[#2383E2] px-4 text-xs font-semibold text-white whitespace-nowrap shrink-0 hover:bg-[#1B6EC2]"
              >
                <span>Review rolled-over tasks</span>
                <ArrowRight className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>
        )}

        {step === 2 && (
          <div data-testid="weekly-reset-panel-rollovers" className="mt-5 space-y-4">
            <p className="text-xs leading-relaxed text-[#5A5852] dark:text-[#B4B3AE]">
              Tasks rolled over 3+ times usually mean the task is too big or no longer matters. Pick how to clear each one—no guilt, no broken streaks.
            </p>

            {rolloverList.length === 0 ? (
              <div className="rounded-xl border border-black/[0.07] bg-[#F8F8F6] p-4 dark:border-white/[0.08] dark:bg-[#252524]">
                <p className="text-xs font-medium text-[#2C2B28] dark:text-[#E6E5E1]">
                  Zero tasks stuck rolling over right now.
                </p>
                <p className="mt-1 text-xs text-[#757470] dark:text-[#9B9A97]">
                  Your schedule has no overdue carry-overs. Want to preview how 3-time rollover triage works?
                </p>
                {onSeedSampleRollover && (
                  <button
                    type="button"
                    data-testid="weekly-reset-seed-rollover-btn"
                    onClick={onSeedSampleRollover}
                    className="mt-3 inline-flex h-8 items-center gap-1.5 rounded-lg border border-black/[0.1] bg-white px-3 text-xs font-medium text-[#37352F] whitespace-nowrap shrink-0 hover:bg-black/[0.03] dark:border-white/[0.12] dark:bg-[#1E1E1D] dark:text-[#E6E5E1]"
                  >
                    <RotateCcw className="h-3.5 w-3.5" />
                    <span>Add sample 3x rolled-over task to try triage</span>
                  </button>
                )}
              </div>
            ) : (
              <div className="max-h-60 space-y-2.5 overflow-y-auto pr-1">
                {rolloverList.map((block) => {
                  const chosen = decisionsById[block.id] || 'split_30m';
                  return (
                    <div
                      key={block.id}
                      data-testid={`rollover-item-${block.id}`}
                      className="rounded-xl border border-black/[0.08] p-3.5 dark:border-white/[0.1]"
                    >
                      <div className="flex items-baseline justify-between gap-2">
                        <span className="text-[13px] font-medium text-[#2C2B28] dark:text-[#F1F1EF]">
                          {block.title}
                        </span>
                        <span className="text-xs tabular-nums text-amber-700 dark:text-amber-400 shrink-0">
                          Rolled over {block.rolledOverCount}x · {block.durationMinutes}m
                        </span>
                      </div>
                      <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
                        {(
                          [
                            { id: 'split_30m', label: 'Split into 30m step' },
                            { id: 'move_monday', label: 'Move to Monday' },
                            { id: 'drop', label: 'Let go' },
                          ] as const
                        ).map((opt) => (
                          <button
                            key={opt.id}
                            type="button"
                            data-testid={`rollover-action-${opt.id}`}
                            onClick={() =>
                              setDecisionsById((prev) => ({ ...prev, [block.id]: opt.id }))
                            }
                            className={`h-7 rounded-lg px-2.5 text-xs font-medium whitespace-nowrap shrink-0 transition-colors ${
                              chosen === opt.id
                                ? 'bg-[#2C2B28] text-white dark:bg-[#EAE9E5] dark:text-[#191919]'
                                : 'bg-[#F5F5F3] text-[#5A5852] hover:bg-black/[0.07] dark:bg-[#2A2A28] dark:text-[#C8C7C3]'
                            }`}
                          >
                            {opt.label}
                          </button>
                        ))}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}

            <div className="flex items-center justify-between border-t border-black/[0.06] pt-4 dark:border-white/[0.08]">
              <button
                type="button"
                onClick={() => setStep(1)}
                className="h-9 rounded-xl px-3 text-xs font-medium text-[#757470] whitespace-nowrap shrink-0 hover:text-[#2C2B28] dark:text-[#9B9A97] dark:hover:text-white"
              >
                Back
              </button>
              <button
                type="button"
                data-testid="weekly-reset-next-to-3"
                onClick={() => {
                  // Default any untriaged rollover to split_30m so user doesn't miss it
                  const next = { ...decisionsById };
                  for (const b of rolloverList) {
                    if (!next[b.id]) next[b.id] = 'split_30m';
                  }
                  setDecisionsById(next);
                  setStep(3);
                }}
                className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-[#2383E2] px-4 text-xs font-semibold text-white whitespace-nowrap shrink-0 hover:bg-[#1B6EC2]"
              >
                <span>Choose Monday Top 3</span>
                <ArrowRight className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>
        )}

        {step === 3 && (
          <div data-testid="weekly-reset-panel-monday" className="mt-5 space-y-4">
            <p className="text-xs text-[#5A5852] dark:text-[#B4B3AE]">
              Pick up to 3 calm priorities for Monday (<span className="tabular-nums">{mondayDateKey}</span>). Jarvis will save your Weekly Reset note and protect morning focus blocks.
            </p>

            {summary.suggestedMondayPriorities.length > 0 && (
              <div className="space-y-1.5">
                {summary.suggestedMondayPriorities.map((title) => {
                  const checked = selectedPriorities.includes(title);
                  return (
                    <button
                      key={title}
                      type="button"
                      onClick={() => togglePriority(title)}
                      className={`flex w-full items-center justify-between gap-2 rounded-xl border px-3 py-2 text-left text-xs transition-colors ${
                        checked
                          ? 'border-[#0F7B6C] bg-[#0F7B6C]/[0.08] font-medium text-[#0F7B6C] dark:border-[#4DAB9A] dark:text-[#6AD1BE]'
                          : 'border-black/[0.08] text-[#2C2B28] hover:bg-black/[0.03] dark:border-white/[0.1] dark:text-[#E6E5E1]'
                      }`}
                    >
                      <span className="truncate">{title}</span>
                      <span className="whitespace-nowrap shrink-0">
                        {checked ? 'Selected' : 'Add'}
                      </span>
                    </button>
                  );
                })}
              </div>
            )}

            <div className="flex items-center gap-2">
              <input
                type="text"
                data-testid="weekly-reset-custom-priority-input"
                value={customPriorityDraft}
                onChange={(e) => setCustomPriorityDraft(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    handleAddCustomPriority();
                  }
                }}
                placeholder="Add a custom Monday priority..."
                className="h-9 flex-1 rounded-xl border border-black/[0.12] bg-white px-3 text-xs text-[#2C2B28] outline-none focus:border-[#2383E2] dark:border-white/[0.14] dark:bg-[#161615] dark:text-[#F1F1EF]"
              />
              <button
                type="button"
                data-testid="weekly-reset-add-priority-btn"
                onClick={handleAddCustomPriority}
                className="inline-flex h-9 items-center gap-1 rounded-xl border border-black/[0.1] px-3 text-xs font-medium text-[#37352F] whitespace-nowrap shrink-0 hover:bg-black/[0.04] dark:border-white/[0.12] dark:text-[#E6E5E1]"
              >
                <Plus className="h-3.5 w-3.5" />
                <span>Add</span>
              </button>
            </div>

            {selectedPriorities.length > 0 && (
              <div className="text-xs text-[#5A5852] dark:text-[#B4B3AE]">
                Monday deck (<span className="tabular-nums">{selectedPriorities.length}/3</span>):{' '}
                {selectedPriorities.join(' · ')}
              </div>
            )}

            <div className="flex items-center justify-between border-t border-black/[0.06] pt-4 dark:border-white/[0.08]">
              <button
                type="button"
                onClick={() => setStep(2)}
                className="h-9 rounded-xl px-3 text-xs font-medium text-[#757470] whitespace-nowrap shrink-0 hover:text-[#2C2B28] dark:text-[#9B9A97] dark:hover:text-white"
              >
                Back
              </button>
              <button
                type="button"
                data-testid="weekly-reset-complete-btn"
                onClick={handleFinishReset}
                className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-[#0F7B6C] px-4 text-xs font-semibold text-white whitespace-nowrap shrink-0 transition-colors hover:bg-[#0B6256]"
              >
                <CalendarCheck2 className="h-3.5 w-3.5" />
                <span>Lock Monday Deck &amp; Save Reset Note</span>
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
