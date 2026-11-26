import React, { useEffect, useRef, useState } from 'react';
import { Globe, Loader2, Plus, X } from 'lucide-react';
import type { NotionPage } from '../types/notion';

export interface ClippedArticlePayload {
  title: string;
  siteName: string;
  excerpt: string;
  markdown: string;
  wordCount: number;
  sourceUrl: string;
  targetProjectId: string | null;
}

interface WebClipperModalProps {
  isOpen: boolean;
  projects: NotionPage[];
  defaultProjectId: string | null;
  authToken?: string | null;
  onClose: () => void;
  onSaveClippedPage: (payload: ClippedArticlePayload) => void;
}

export function WebClipperModal({
  isOpen,
  projects,
  defaultProjectId,
  authToken,
  onClose,
  onSaveClippedPage,
}: WebClipperModalProps) {
  const urlInputRef = useRef<HTMLInputElement | null>(null);
  const [url, setUrl] = useState('');
  const [targetProjectId, setTargetProjectId] = useState<string>(defaultProjectId || '');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    setTargetProjectId(defaultProjectId || '');
    setError(null);
    const timer = window.setTimeout(() => urlInputRef.current?.focus(), 30);
    return () => window.clearTimeout(timer);
  }, [defaultProjectId, isOpen]);

  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = url.trim();
    if (!trimmed) {
      setError('Enter a web article or documentation URL to clip.');
      return;
    }

    setLoading(true);
    setError(null);
    try {
      const headers: Record<string, string> = {
        'Content-Type': 'application/json',
      };
      if (authToken) {
        headers['Authorization'] = `Bearer ${authToken}`;
      }

      const res = await fetch('/api/clipper/extract', {
        method: 'POST',
        credentials: 'same-origin',
        headers,
        body: JSON.stringify({ url: trimmed }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        error?: string;
        article?: {
          title: string;
          siteName: string;
          excerpt: string;
          markdown: string;
          wordCount: number;
          sourceUrl: string;
        };
      };

      if (!res.ok || !data.ok || !data.article) {
        setError(data.error || 'Could not extract readable Markdown from that URL.');
        return;
      }

      onSaveClippedPage({
        ...data.article,
        targetProjectId: targetProjectId || null,
      });
      setUrl('');
      onClose();
    } catch {
      setError('Network error while clipping URL.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="web-clipper-modal-title"
      data-testid="web-clipper-modal"
      className="fixed inset-0 z-50 flex items-start justify-center bg-black/40 px-4 pt-[14vh]"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <form
        onSubmit={handleSubmit}
        className="w-full max-w-[520px] overflow-hidden rounded-2xl border border-black/[0.08] bg-white shadow-2xl dark:border-white/[0.11] dark:bg-[#222221]"
      >
        <div className="flex items-center justify-between border-b border-black/[0.06] px-5 py-3.5 dark:border-white/[0.08]">
          <div className="flex items-center gap-2 text-[13px] font-semibold text-[#2C2B28] dark:text-[#F1F1EF]">
            <Globe className="h-4 w-4 text-[#2383E2]" />
            <span id="web-clipper-modal-title">Clip web page to Library</span>
          </div>
          <button
            type="button"
            aria-label="Close web clipper"
            onClick={onClose}
            className="flex h-7 w-7 items-center justify-center rounded-lg text-[#787774] hover:bg-black/[0.05] hover:text-[#2C2B28] dark:text-[#9B9A97] dark:hover:bg-white/[0.08] dark:hover:text-white"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="space-y-3.5 px-5 py-4">
          <p className="text-[12.5px] leading-relaxed text-[#5A5852] dark:text-[#B4B3AE]">
            Save technical docs, articles, or reference threads as clean Markdown in your Library and index them into Jarvis&apos;s semantic memory.
          </p>

          <div>
            <label
              htmlFor="web-clipper-url-input"
              className="mb-1 block text-[12px] font-medium text-[#37352F] dark:text-[#EAE9E5]"
            >
              Article or documentation URL
            </label>
            <input
              id="web-clipper-url-input"
              ref={urlInputRef}
              type="url"
              data-testid="web-clipper-url-input"
              value={url}
              onChange={(e) => {
                setUrl(e.target.value);
                if (error) setError(null);
              }}
              placeholder="https://example.com/docs/architecture"
              className="h-9 w-full rounded-lg border border-black/[0.1] bg-[#F7F7F5] px-3 text-[13px] text-[#2C2B28] outline-none focus:border-[#2383E2] dark:border-white/[0.12] dark:bg-[#191918] dark:text-[#F1F1EF]"
            />
          </div>

          <div>
            <label
              htmlFor="web-clipper-project-select"
              className="mb-1 block text-[12px] font-medium text-[#37352F] dark:text-[#EAE9E5]"
            >
              Attach to project (optional)
            </label>
            <select
              id="web-clipper-project-select"
              data-testid="web-clipper-project-select"
              value={targetProjectId}
              onChange={(e) => setTargetProjectId(e.target.value)}
              className="h-8.5 w-full rounded-lg border border-black/[0.1] bg-[#F7F7F5] px-2.5 text-[12.5px] text-[#2C2B28] outline-none dark:border-white/[0.12] dark:bg-[#191918] dark:text-[#EAE9E5]"
            >
              <option value="">Save at Library root (Shared)</option>
              {projects.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.icon || '📁'} {p.title || 'Untitled Project'}
                </option>
              ))}
            </select>
          </div>

          {error && (
            <p
              role="alert"
              data-testid="web-clipper-error"
              className="text-[12px] font-medium text-[#DC2626] dark:text-red-400"
            >
              {error}
            </p>
          )}
        </div>

        <div className="flex items-center justify-between border-t border-black/[0.06] bg-[#FBFBFA] px-5 py-3 text-[11.5px] text-[#757470] dark:border-white/[0.08] dark:bg-[#1D1D1C] dark:text-[#9B9A97]">
          <span>Shortcut: U anywhere · Esc cancel</span>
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
              disabled={loading}
              data-testid="web-clipper-submit-btn"
              className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-[#2383E2] px-3.5 text-[12px] font-semibold text-white whitespace-nowrap shrink-0 transition-colors hover:bg-[#1B6EC2] disabled:opacity-60"
            >
              {loading ? (
                <>
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  <span>Clipping...</span>
                </>
              ) : (
                <>
                  <Plus className="h-3.5 w-3.5" />
                  <span>Clip to Library</span>
                </>
              )}
            </button>
          </div>
        </div>
      </form>
    </div>
  );
}
