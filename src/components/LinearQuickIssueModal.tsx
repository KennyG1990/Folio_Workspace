import React, { useEffect, useRef, useState } from 'react';
import { FolderKanban, Plus, X } from 'lucide-react';
import type { NotionPage } from '../types/notion';
import {
  cycleLinearPriority,
  cycleLinearStatus,
  LINEAR_PRIORITIES,
  LINEAR_STATUSES,
  validateLinearQuickIssueInput,
  type LinearPriorityId,
  type LinearQuickIssueDraft,
  type LinearStatusLabel,
} from '../lib/todayAndLinearEngine';

interface LinearQuickIssueModalProps {
  isOpen: boolean;
  projects: NotionPage[];
  defaultProjectId: string | null;
  onClose: () => void;
  onCreateIssue: (issue: LinearQuickIssueDraft) => void;
}

export function LinearQuickIssueModal({
  isOpen,
  projects,
  defaultProjectId,
  onClose,
  onCreateIssue,
}: LinearQuickIssueModalProps) {
  const titleInputRef = useRef<HTMLInputElement | null>(null);
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [projectId, setProjectId] = useState<string>(defaultProjectId || projects[0]?.id || '');
  const [status, setStatus] = useState<LinearStatusLabel>('Todo');
  const [priority, setPriority] = useState<LinearPriorityId>('high');
  const [scheduleToday, setScheduleToday] = useState<boolean>(true);
  const [todayDurationMinutes, setTodayDurationMinutes] = useState<number>(60);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    setProjectId((prev) => {
      if (defaultProjectId && projects.some((p) => p.id === defaultProjectId)) {
        return defaultProjectId;
      }
      if (prev && projects.some((p) => p.id === prev)) return prev;
      return projects[0]?.id || '';
    });
    setError(null);
    const t = window.setTimeout(() => titleInputRef.current?.focus(), 30);
    return () => window.clearTimeout(t);
  }, [defaultProjectId, isOpen, projects]);

  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
        return;
      }
      // Alt+S cycles status, Alt+P cycles priority even while typing
      if (e.altKey && e.key.toLowerCase() === 's') {
        e.preventDefault();
        setStatus((cur) => cycleLinearStatus(cur, 1));
      } else if (e.altKey && e.key.toLowerCase() === 'p') {
        e.preventDefault();
        setPriority((cur) => cycleLinearPriority(cur, 1));
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const verdict = validateLinearQuickIssueInput({
      title,
      description,
      projectId,
      status,
      priority,
      scheduleToday,
      todayDurationMinutes,
    });
    if (!verdict.ok) {
      setError(verdict.error);
      return;
    }
    onCreateIssue(verdict.value);
    setTitle('');
    setDescription('');
    setError(null);
    onClose();
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="linear-quick-issue-title"
      data-testid="linear-quick-issue-modal"
      className="fixed inset-0 z-50 flex items-start justify-center bg-black/40 px-4 pt-[12vh]"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <form
        onSubmit={handleSubmit}
        className="w-full max-w-[560px] overflow-hidden rounded-2xl border border-black/[0.08] bg-white shadow-2xl dark:border-white/[0.11] dark:bg-[#222221]"
      >
        <div className="flex items-center justify-between border-b border-black/[0.06] px-5 py-3.5 dark:border-white/[0.08]">
          <div className="flex items-center gap-2 text-[13px] font-semibold text-[#2C2B28] dark:text-[#F1F1EF]">
            <FolderKanban className="h-4 w-4 text-[#2383E2]" />
            <span id="linear-quick-issue-title">New project issue</span>
          </div>
          <button
            type="button"
            aria-label="Close issue composer"
            onClick={onClose}
            className="flex h-7 w-7 items-center justify-center rounded-lg text-[#787774] hover:bg-black/[0.05] hover:text-[#2C2B28] dark:text-[#9B9A97] dark:hover:bg-white/[0.08] dark:hover:text-white"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="space-y-3.5 px-5 py-4">
          <div>
            <label htmlFor="linear-issue-title-input" className="sr-only">
              Issue title
            </label>
            <input
              id="linear-issue-title-input"
              ref={titleInputRef}
              type="text"
              data-testid="linear-issue-title-input"
              value={title}
              onChange={(e) => {
                setTitle(e.target.value);
                if (error) setError(null);
              }}
              placeholder="Issue title (e.g. Wire GitHub commit status to task row)"
              className="w-full bg-transparent text-[16px] font-semibold text-[#2C2B28] placeholder-[#9B9A97] outline-none dark:text-[#F1F1EF]"
            />
          </div>

          <div>
            <label htmlFor="linear-issue-desc-input" className="sr-only">
              Description or acceptance note
            </label>
            <textarea
              id="linear-issue-desc-input"
              data-testid="linear-issue-desc-input"
              rows={2}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Optional acceptance criteria or context..."
              className="w-full resize-none bg-transparent text-[13px] leading-relaxed text-[#5A5852] placeholder-[#9B9A97] outline-none dark:text-[#B4B3AE]"
            />
          </div>

          <div className="flex flex-wrap items-center gap-2 pt-1">
            <select
              aria-label="Target project"
              data-testid="linear-issue-project-select"
              value={projectId}
              onChange={(e) => setProjectId(e.target.value)}
              className="h-8 max-w-[210px] truncate rounded-lg border border-black/[0.09] bg-[#F7F7F5] px-2.5 text-[12px] font-medium text-[#2C2B28] outline-none dark:border-white/[0.11] dark:bg-[#2B2B2A] dark:text-[#EAE9E5]"
            >
              {projects.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.icon || '📁'} {p.title || 'Untitled Project'}
                </option>
              ))}
            </select>

            <select
              aria-label="Issue status (Alt+S)"
              data-testid="linear-issue-status-select"
              value={status}
              onChange={(e) => setStatus(e.target.value as LinearStatusLabel)}
              className="h-8 rounded-lg border border-black/[0.09] bg-[#F7F7F5] px-2.5 text-[12px] font-medium text-[#2C2B28] outline-none dark:border-white/[0.11] dark:bg-[#2B2B2A] dark:text-[#EAE9E5]"
            >
              {LINEAR_STATUSES.map((st) => (
                <option key={st} value={st}>
                  Status: {st}
                </option>
              ))}
            </select>

            <select
              aria-label="Issue priority (Alt+P)"
              data-testid="linear-issue-priority-select"
              value={priority}
              onChange={(e) => setPriority(e.target.value as LinearPriorityId)}
              className="h-8 rounded-lg border border-black/[0.09] bg-[#F7F7F5] px-2.5 text-[12px] font-medium text-[#2C2B28] outline-none dark:border-white/[0.11] dark:bg-[#2B2B2A] dark:text-[#EAE9E5]"
            >
              {LINEAR_PRIORITIES.map((pr) => (
                <option key={pr} value={pr}>
                  Priority: {pr.charAt(0).toUpperCase() + pr.slice(1)}
                </option>
              ))}
            </select>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-black/[0.06] bg-[#F7F7F5] px-3 py-2 text-[12px] dark:border-white/[0.08] dark:bg-[#1B1B1A]">
            <label className="flex cursor-pointer items-center gap-2 text-[#2C2B28] dark:text-[#E6E5E1]">
              <input
                type="checkbox"
                data-testid="linear-issue-schedule-today"
                checked={scheduleToday}
                onChange={(e) => setScheduleToday(e.target.checked)}
                className="h-3.5 w-3.5 accent-[#2383E2]"
              />
              <span>Block focus time on Today&apos;s timeline</span>
            </label>

            {scheduleToday && (
              <select
                aria-label="Today focus duration"
                value={todayDurationMinutes}
                onChange={(e) => setTodayDurationMinutes(Number(e.target.value))}
                className="h-7 rounded-md border border-black/[0.08] bg-white px-2 font-mono text-[11.5px] tabular-nums text-[#2C2B28] outline-none dark:border-white/[0.1] dark:bg-[#252524] dark:text-[#EAE9E5]"
              >
                <option value={30}>30m</option>
                <option value={45}>45m</option>
                <option value={60}>1h</option>
                <option value={90}>1h 30m</option>
              </select>
            )}
          </div>

          {error && (
            <p
              role="alert"
              data-testid="linear-issue-error"
              className="text-[12px] font-medium text-[#DC2626] dark:text-red-400"
            >
              {error}
            </p>
          )}
        </div>

        <div className="flex items-center justify-between border-t border-black/[0.06] bg-[#FBFBFA] px-5 py-3 text-[11.5px] text-[#757470] dark:border-white/[0.08] dark:bg-[#1D1D1C] dark:text-[#9B9A97]">
          <span>Alt+S status · Alt+P priority · Esc cancel</span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="h-8 rounded-lg px-3 text-[12px] font-medium text-[#5A5852] whitespace-nowrap shrink-0 hover:bg-black/[0.05] dark:text-[#B4B3AE] dark:hover:bg-white/[0.07]"
            >
              Cancel
            </button>
            <button
              type="submit"
              data-testid="linear-issue-submit-btn"
              className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-[#2383E2] px-3.5 text-[12px] font-semibold text-white whitespace-nowrap shrink-0 transition-colors hover:bg-[#1B6EC2]"
            >
              <Plus className="h-3.5 w-3.5" />
              <span>Create issue</span>
            </button>
          </div>
        </div>
      </form>
    </div>
  );
}
