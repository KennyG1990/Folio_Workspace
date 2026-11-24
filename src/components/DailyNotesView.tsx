import React, { useMemo, useState } from 'react';
import { ArrowRight, CalendarDays, CheckSquare, FileText, Plus } from 'lucide-react';
import type { NotionPage } from '../types/notion';
import { getOrderedBlocks } from '../lib/crdt';
import {
  collectDailyTimeline,
  formatDailyDateKey,
  formatDailyNoteTitle,
  getRecentDateKeys,
} from '../lib/beyondNotion';

interface DailyNotesViewProps {
  pages: Record<string, NotionPage>;
  onOpenOrCreateDailyNote: (dateKey: string) => string;
  onAppendToDailyNote: (dateKey: string, text: string, asTodo: boolean) => string;
  onSelectPage: (pageId: string) => void;
}

export function DailyNotesView({
  pages,
  onOpenOrCreateDailyNote,
  onAppendToDailyNote,
  onSelectPage,
}: DailyNotesViewProps) {
  const todayKey = useMemo(() => formatDailyDateKey(new Date()), []);
  const [selectedDate, setSelectedDate] = useState<string>(todayKey);
  const [quickEntry, setQuickEntry] = useState('');
  const [asTodo, setAsTodo] = useState(true);

  const dateKeys = useMemo(() => getRecentDateKeys(todayKey, 5, 2), [todayKey]);
  const timeline = useMemo(
    () => collectDailyTimeline(pages, selectedDate),
    [pages, selectedDate]
  );

  const noteBlocks = useMemo(
    () => (timeline.dailyPage ? getOrderedBlocks(timeline.dailyPage) : []),
    [timeline.dailyPage]
  );

  const handleQuickLog = (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = quickEntry.trim();
    if (!cleaned) return;
    onAppendToDailyNote(selectedDate, cleaned, asTodo);
    setQuickEntry('');
  };

  return (
    <div
      data-testid="daily-notes-view"
      className="mx-auto max-w-[1060px] px-6 py-8 sm:px-10"
    >
      {/* Header */}
      <div className="flex flex-wrap items-end justify-between gap-4 border-b border-black/[0.07] pb-5 dark:border-white/[0.08]">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-[#37352F] dark:text-[#ECEBE8]">
            Daily Notes &amp; Timeline
          </h1>
          <p className="mt-1 text-sm text-[#787774] dark:text-[#9B9A97]">
            Zero-friction daily journal paired with every page update and database milestone scheduled on that day.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            data-testid="daily-jump-today-btn"
            onClick={() => setSelectedDate(todayKey)}
            className="h-8 rounded-md border border-black/[0.1] px-3 text-xs font-medium text-[#37352F] whitespace-nowrap shrink-0 transition-colors hover:bg-black/[0.04] dark:border-white/[0.12] dark:text-[#E6E5E1] dark:hover:bg-white/[0.06]"
          >
            Today ({todayKey})
          </button>
          <button
            type="button"
            data-testid="daily-open-note-btn"
            onClick={() => {
              const id = onOpenOrCreateDailyNote(selectedDate);
              onSelectPage(id);
            }}
            className="inline-flex h-8 items-center gap-1.5 rounded-md bg-[#2383E2] px-3.5 text-xs font-medium text-white whitespace-nowrap shrink-0 transition-colors hover:bg-[#1A73CC]"
          >
            <CalendarDays className="h-3.5 w-3.5" />
            {timeline.dailyPage ? 'Open Daily Note in Editor' : 'Create Daily Note'}
          </button>
        </div>
      </div>

      {/* Horizontal Date Strip */}
      <div
        role="tablist"
        aria-label="Select journal date"
        className="mt-4 flex items-center gap-1.5 overflow-x-auto pb-2"
      >
        {dateKeys.map((dk) => {
          const isSelected = dk === selectedDate;
          const isToday = dk === todayKey;
          const hasNote = Object.values(pages).some(
            (p) => !p.isTrashed && p.dailyDate === dk
          );
          const parsed = new Date(`${dk}T12:00:00`);
          const weekday = parsed.toLocaleDateString('en-US', { weekday: 'short' });
          const monthDay = parsed.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
          return (
            <button
              key={dk}
              type="button"
              role="tab"
              aria-selected={isSelected}
              data-testid={`daily-date-tab-${dk}`}
              onClick={() => setSelectedDate(dk)}
              className={`flex shrink-0 flex-col items-start rounded-lg border px-3 py-2 text-left transition-colors ${
                isSelected
                  ? 'border-[#2383E2] bg-[#2383E2]/[0.08] text-[#1A5FA8] dark:text-[#7EB9F0]'
                  : 'border-black/[0.08] bg-white text-[#5A5852] hover:bg-black/[0.03] dark:border-white/[0.09] dark:bg-[#202020] dark:text-[#B4B3AE] dark:hover:bg-white/[0.05]'
              }`}
            >
              <span className="text-[11px] font-medium">
                {weekday}
                {isToday ? ' · Today' : ''}
              </span>
              <span className="mt-0.5 font-mono text-xs font-semibold tabular-nums text-[#37352F] dark:text-white">
                {monthDay}
              </span>
              <span className="mt-0.5 text-[10.5px] text-[#787774] dark:text-[#9B9A97]">
                {hasNote ? 'Note active' : 'Empty'}
              </span>
            </button>
          );
        })}
      </div>

      {/* Two-Column Split: Daily Note Stream + Scheduled & Modified Timeline */}
      <div className="mt-6 grid grid-cols-1 gap-8 lg:grid-cols-12">
        {/* Left: Selected Day Journal & Instant Capture */}
        <section className="lg:col-span-7">
          <div className="flex items-center justify-between">
            <h2 className="text-lg font-semibold text-[#37352F] dark:text-white">
              {formatDailyNoteTitle(selectedDate)}
            </h2>
            <span className="font-mono text-xs tabular-nums text-[#787774]">
              {selectedDate} · {noteBlocks.length} {noteBlocks.length === 1 ? 'block' : 'blocks'}
            </span>
          </div>

          <form onSubmit={handleQuickLog} className="mt-3 flex flex-wrap items-center gap-2">
            <div className="flex items-center rounded-md bg-black/[0.045] p-0.5 dark:bg-white/[0.07]">
              <button
                type="button"
                onClick={() => setAsTodo(true)}
                className={`rounded px-2.5 py-1 text-xs font-medium whitespace-nowrap transition-colors ${
                  asTodo
                    ? 'bg-white text-[#37352F] shadow-2xs dark:bg-[#2E2E2E] dark:text-white'
                    : 'text-[#787774]'
                }`}
              >
                Task
              </button>
              <button
                type="button"
                onClick={() => setAsTodo(false)}
                className={`rounded px-2.5 py-1 text-xs font-medium whitespace-nowrap transition-colors ${
                  !asTodo
                    ? 'bg-white text-[#37352F] shadow-2xs dark:bg-[#2E2E2E] dark:text-white'
                    : 'text-[#787774]'
                }`}
              >
                Bullet
              </button>
            </div>
            <input
              type="text"
              data-testid="daily-quick-log-input"
              aria-label={`Log entry to ${selectedDate}`}
              value={quickEntry}
              onChange={(e) => setQuickEntry(e.target.value)}
              placeholder={`Append ${asTodo ? 'task' : 'journal entry'} to ${selectedDate}...`}
              className="h-9 min-w-[220px] flex-1 rounded-md border border-black/[0.1] bg-white px-3 text-sm text-[#37352F] outline-none focus:border-[#2383E2] dark:border-white/[0.12] dark:bg-[#1E1E1E] dark:text-white"
            />
            <button
              type="submit"
              data-testid="daily-quick-log-submit"
              disabled={!quickEntry.trim()}
              className="inline-flex h-9 items-center gap-1 rounded-md bg-[#37352F] px-3.5 text-xs font-medium text-white whitespace-nowrap transition-colors hover:bg-[#262520] disabled:opacity-40 dark:bg-[#E6E5E1] dark:text-[#191919]"
            >
              <Plus className="h-3.5 w-3.5" />
              Log Entry
            </button>
          </form>

          <div className="mt-4 rounded-lg border border-black/[0.08] bg-white p-5 dark:border-white/[0.09] dark:bg-[#1E1E1E]">
            {timeline.dailyPage ? (
              <div className="space-y-2.5 text-sm leading-relaxed text-[#37352F] dark:text-[#E6E5E1]">
                {noteBlocks.map((b) => (
                  <div key={b.id} className="flex items-start gap-2">
                    {b.type === 'todo' ? (
                      <CheckSquare
                        className={`mt-0.5 h-4 w-4 shrink-0 ${
                          b.checked ? 'text-emerald-600' : 'text-[#9B9A97]'
                        }`}
                      />
                    ) : (
                      <span className="mt-0.5 text-[#9B9A97]">•</span>
                    )}
                    <span className={b.checked ? 'line-through text-[#9B9A97]' : ''}>
                      {b.content || 'Empty entry'}
                    </span>
                  </div>
                ))}
                <div className="border-t border-black/[0.06] pt-3 dark:border-white/[0.08]">
                  <button
                    type="button"
                    onClick={() => onSelectPage(timeline.dailyPage!.id)}
                    className="inline-flex items-center gap-1 text-xs font-medium text-[#2383E2] hover:underline"
                  >
                    Edit full page with slash commands &amp; attachments
                    <ArrowRight className="h-3 w-3" />
                  </button>
                </div>
              </div>
            ) : (
              <div className="py-6 text-center">
                <p className="text-sm font-medium text-[#37352F] dark:text-white">
                  No daily note created for {selectedDate} yet
                </p>
                <p className="mt-1 text-xs text-[#787774]">
                  Log a quick item above or initialize a structured Daily Note page in one click.
                </p>
                <button
                  type="button"
                  onClick={() => {
                    const id = onOpenOrCreateDailyNote(selectedDate);
                    onSelectPage(id);
                  }}
                  className="mt-3 inline-flex items-center gap-1.5 rounded-md bg-[#2383E2] px-3.5 py-1.5 text-xs font-medium text-white hover:bg-[#1A73CC]"
                >
                  <Plus className="h-3.5 w-3.5" />
                  Initialize {selectedDate} Note
                </button>
              </div>
            )}
          </div>
        </section>

        {/* Right: Auto-Surfaced Context (Due Database Rows + Pages Touched on Date) */}
        <aside className="space-y-6 lg:col-span-5">
          <div>
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-semibold text-[#37352F] dark:text-white">
                Database Milestones on {selectedDate}
              </h3>
              <span className="font-mono text-xs tabular-nums text-[#787774]">
                {timeline.dueRows.length}
              </span>
            </div>

            <div className="mt-2.5 divide-y divide-black/[0.06] rounded-lg border border-black/[0.08] bg-white dark:divide-white/[0.07] dark:border-white/[0.09] dark:bg-[#1E1E1E]">
              {timeline.dueRows.length === 0 ? (
                <div className="px-4 py-5 text-xs text-[#787774]">
                  No database rows have a date matching {selectedDate}.
                </div>
              ) : (
                timeline.dueRows.map((item) => (
                  <button
                    key={`${item.pageId}_${item.rowId}`}
                    type="button"
                    onClick={() => onSelectPage(item.pageId)}
                    className="flex w-full items-center justify-between gap-3 px-3.5 py-2.5 text-left transition-colors hover:bg-black/[0.025] dark:hover:bg-white/[0.04]"
                  >
                    <div className="min-w-0">
                      <div className="truncate text-xs font-medium text-[#37352F] dark:text-[#E6E5E1]">
                        {item.rowTitle}
                      </div>
                      <div className="mt-0.5 truncate text-[11px] text-[#787774]">
                        {item.pageIcon} {item.pageTitle}
                        {item.status ? ` · ${item.status}` : ''}
                      </div>
                    </div>
                    <span className="shrink-0 font-mono text-[11px] tabular-nums text-[#787774]">
                      {selectedDate}
                    </span>
                  </button>
                ))
              )}
            </div>
          </div>

          <div>
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-semibold text-[#37352F] dark:text-white">
                Pages Touched on {selectedDate}
              </h3>
              <span className="font-mono text-xs tabular-nums text-[#787774]">
                {timeline.touchedPages.length}
              </span>
            </div>

            <div className="mt-2.5 divide-y divide-black/[0.06] rounded-lg border border-black/[0.08] bg-white dark:divide-white/[0.07] dark:border-white/[0.09] dark:bg-[#1E1E1E]">
              {timeline.touchedPages.length === 0 ? (
                <div className="px-4 py-5 text-xs text-[#787774]">
                  No workspace documents were created or edited on {selectedDate}.
                </div>
              ) : (
                timeline.touchedPages.map((p) => (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => onSelectPage(p.id)}
                    className="flex w-full items-center justify-between gap-3 px-3.5 py-2.5 text-left transition-colors hover:bg-black/[0.025] dark:hover:bg-white/[0.04]"
                  >
                    <span className="flex min-w-0 items-center gap-2 text-xs font-medium text-[#37352F] dark:text-[#E6E5E1]">
                      <FileText className="h-3.5 w-3.5 shrink-0 text-[#787774]" />
                      <span className="truncate">
                        {p.icon} {p.title || 'Untitled'}
                      </span>
                    </span>
                    <span className="shrink-0 font-mono text-[11px] tabular-nums text-[#787774]">
                      {new Date(p.updatedAt).toLocaleTimeString([], {
                        hour: '2-digit',
                        minute: '2-digit',
                      })}
                    </span>
                  </button>
                ))
              )}
            </div>
          </div>
        </aside>
      </div>
    </div>
  );
}
