import React, { useEffect, useRef, useState } from 'react';
import { CalendarDays, CheckSquare, CornerDownLeft, Inbox, Link2, List, X, Zap } from 'lucide-react';

interface QuickCaptureModalProps {
  isOpen: boolean;
  onClose: () => void;
  onCapture: (
    text: string,
    mode: 'note' | 'todo' | 'link',
    destination: 'inbox' | 'daily_today'
  ) => string;
  onOpenInbox: (targetPageId: string) => void;
}

export function QuickCaptureModal({
  isOpen,
  onClose,
  onCapture,
  onOpenInbox,
}: QuickCaptureModalProps) {
  const [text, setText] = useState('');
  const [mode, setMode] = useState<'note' | 'todo' | 'link'>('todo');
  const [destination, setDestination] = useState<'inbox' | 'daily_today'>('inbox');
  const [capturedTargetId, setCapturedTargetId] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (isOpen) {
      setText('');
      setCapturedTargetId(null);
      requestAnimationFrame(() => inputRef.current?.focus());
    }
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!text.trim()) return;
    const targetId = onCapture(text, mode, destination);
    setCapturedTargetId(targetId);
    setText('');
    requestAnimationFrame(() => inputRef.current?.focus());
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/35 px-3 pb-3 sm:items-start sm:px-4 sm:pt-[14vh] sm:pb-0"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-label="Instant Quick Capture"
        data-testid="quick-capture-modal"
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-lg overflow-hidden rounded-xl border border-black/[0.1] bg-white shadow-2xl dark:border-white/[0.12] dark:bg-[#222222]"
      >
        <div className="flex items-center justify-between border-b border-black/[0.08] px-4 py-3 dark:border-white/[0.08]">
          <div className="flex items-center gap-2">
            <Zap className="h-4 w-4 text-amber-500" />
            <span className="text-sm font-semibold text-[#37352F] dark:text-white">
              Quick Capture → {destination === 'inbox' ? '📥 Daily Inbox' : "📅 Today's Note"}
            </span>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close quick capture"
            className="rounded p-1 text-[#787774] hover:bg-black/[0.06] dark:hover:bg-white/[0.08]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-4">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-1.5">
              {(
                [
                  { id: 'todo', label: 'To-Do', icon: <CheckSquare className="h-3.5 w-3.5" /> },
                  { id: 'note', label: 'Note', icon: <List className="h-3.5 w-3.5" /> },
                  { id: 'link', label: 'Link', icon: <Link2 className="h-3.5 w-3.5" /> },
                ] as const
              ).map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setMode(opt.id)}
                  className={`flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-medium whitespace-nowrap transition-colors ${
                    mode === opt.id
                      ? 'bg-[#37352F] text-white dark:bg-[#E6E5E1] dark:text-[#191919]'
                      : 'bg-black/[0.04] text-[#5C5A54] hover:bg-black/[0.08] dark:bg-white/[0.06] dark:text-[#A3A29E]'
                  }`}
                >
                  {opt.icon}
                  {opt.label}
                </button>
              ))}
            </div>

            <div className="flex items-center rounded-md bg-black/[0.045] p-0.5 dark:bg-white/[0.07]">
              <button
                type="button"
                data-testid="capture-dest-inbox"
                onClick={() => setDestination('inbox')}
                className={`inline-flex items-center gap-1 rounded px-2 py-1 text-xs font-medium whitespace-nowrap transition-colors ${
                  destination === 'inbox'
                    ? 'bg-white text-[#37352F] shadow-2xs dark:bg-[#2E2E2E] dark:text-white'
                    : 'text-[#787774]'
                }`}
              >
                <Inbox className="h-3 w-3" />
                Inbox
              </button>
              <button
                type="button"
                data-testid="capture-dest-today"
                onClick={() => setDestination('daily_today')}
                className={`inline-flex items-center gap-1 rounded px-2 py-1 text-xs font-medium whitespace-nowrap transition-colors ${
                  destination === 'daily_today'
                    ? 'bg-white text-[#37352F] shadow-2xs dark:bg-[#2E2E2E] dark:text-white'
                    : 'text-[#787774]'
                }`}
              >
                <CalendarDays className="h-3 w-3" />
                Today
              </button>
            </div>
          </div>

          <div className="flex items-center gap-2 rounded-lg border border-black/[0.12] bg-[#FAFAFA] px-3 py-2.5 focus-within:border-[#2383E2] dark:border-white/[0.14] dark:bg-[#1B1B1B]">
            <input
              ref={inputRef}
              type="text"
              data-testid="quick-capture-input"
              aria-label="Capture thought, task, or URL"
              value={text}
              onChange={(e) => setText(e.target.value)}
              placeholder={
                mode === 'todo'
                  ? 'Capture a task before you forget it...'
                  : mode === 'link'
                    ? 'Paste a URL or reference note...'
                    : 'Jot down an instant thought...'
              }
              className="flex-1 bg-transparent text-sm text-[#37352F] outline-none placeholder:text-[#9B9A97] dark:text-white"
            />
            <button
              type="submit"
              data-testid="quick-capture-submit-btn"
              disabled={!text.trim()}
              className="inline-flex items-center gap-1 rounded-md bg-[#2383E2] px-3 py-1.5 text-xs font-medium text-white whitespace-nowrap hover:bg-[#1A73CC] disabled:opacity-40"
            >
              Save <CornerDownLeft className="h-3 w-3" />
            </button>
          </div>

          {capturedTargetId && (
            <div
              data-testid="quick-capture-saved-banner"
              className="mt-3 flex items-center justify-between rounded-md border border-emerald-600/25 bg-emerald-500/10 px-3 py-2 text-xs text-emerald-700 dark:text-emerald-300"
            >
              <span>
                Saved locally to {destination === 'inbox' ? '📥 Daily Inbox' : "📅 Today's Note"} (E2EE queued)
              </span>
              <button
                type="button"
                data-testid="quick-capture-open-inbox-btn"
                onClick={() => {
                  onOpenInbox(capturedTargetId);
                  onClose();
                }}
                className="font-semibold underline underline-offset-2"
              >
                Open Page →
              </button>
            </div>
          )}
        </form>

        <div className="flex items-center justify-between border-t border-black/[0.07] bg-[#FBFBFA] px-4 py-2 text-[11px] text-[#787774] dark:border-white/[0.08] dark:bg-[#1D1D1D]">
          <span>Works 100% offline · Instant IndexedDB write</span>
          <span>Shortcut: ⌘⇧N</span>
        </div>
      </div>
    </div>
  );
}
