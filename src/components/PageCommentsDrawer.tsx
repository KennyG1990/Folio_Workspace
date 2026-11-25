import React from 'react';
import { CheckCircle2, MessageSquarePlus, RotateCcw, Send, X } from 'lucide-react';
import type { NotionPage, PageCommentThreadRecord } from '../types/notion';
import { reconcileCommentAnchor } from '../lib/activeProjectReadiness';

interface PageCommentsDrawerProps {
  isOpen: boolean;
  page: NotionPage | null;
  activeAuthorName: string;
  draftAnchorBlockId: string | null;
  draftAnchorQuote: string;
  onClearDraftAnchor: () => void;
  onClose: () => void;
  onNotificationsChanged?: () => void;
}

export const PageCommentsDrawer: React.FC<PageCommentsDrawerProps> = ({
  isOpen,
  page,
  activeAuthorName,
  draftAnchorBlockId,
  draftAnchorQuote,
  onClearDraftAnchor,
  onClose,
  onNotificationsChanged,
}) => {
  const [threads, setThreads] = React.useState<PageCommentThreadRecord[]>([]);
  const [loading, setLoading] = React.useState(false);
  const [filter, setFilter] = React.useState<'open' | 'resolved' | 'all'>('open');
  const [newBody, setNewBody] = React.useState('');
  const [replyBodies, setReplyBodies] = React.useState<Record<string, string>>({});
  const [submitting, setSubmitting] = React.useState(false);
  const [errorMsg, setErrorMsg] = React.useState<string | null>(null);

  const loadComments = React.useCallback(async (pageId: string) => {
    setLoading(true);
    setErrorMsg(null);
    try {
      const res = await fetch(`/api/pages/${encodeURIComponent(pageId)}/comments`);
      if (!res.ok) {
        throw new Error('Failed to load page comments.');
      }
      const data = (await res.json()) as { threads?: PageCommentThreadRecord[] };
      setThreads(data.threads ?? []);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Could not load comments.');
    } finally {
      setLoading(false);
    }
  }, []);

  React.useEffect(() => {
    if (isOpen && page?.id) {
      void loadComments(page.id);
    }
  }, [isOpen, loadComments, page?.id]);

  if (!isOpen || !page) return null;

  const handleCreateThread = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = newBody.trim();
    if (!trimmed) {
      setErrorMsg('Enter a comment before posting.');
      return;
    }
    setSubmitting(true);
    setErrorMsg(null);
    try {
      const res = await fetch(`/api/pages/${encodeURIComponent(page.id)}/comments`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          blockId: draftAnchorBlockId,
          anchorQuote: draftAnchorQuote,
          authorName: activeAuthorName || 'Workspace Author',
          bodyMarkdown: trimmed,
          pageTitle: page.title || 'Untitled',
        }),
      });
      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        throw new Error(body.error || 'Failed to create comment.');
      }
      setNewBody('');
      onClearDraftAnchor();
      await loadComments(page.id);
      onNotificationsChanged?.();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to create comment.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleReply = async (threadId: string) => {
    const text = (replyBodies[threadId] || '').trim();
    if (!text) return;
    setSubmitting(true);
    setErrorMsg(null);
    try {
      const res = await fetch(`/api/comments/${encodeURIComponent(threadId)}/messages`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          authorName: activeAuthorName || 'Workspace Author',
          bodyMarkdown: text,
          pageTitle: page.title || 'Untitled',
        }),
      });
      if (!res.ok) {
        throw new Error('Failed to post reply.');
      }
      setReplyBodies((prev) => ({ ...prev, [threadId]: '' }));
      await loadComments(page.id);
      onNotificationsChanged?.();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to post reply.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleToggleStatus = async (thread: PageCommentThreadRecord) => {
    const nextStatus = thread.status === 'open' ? 'resolved' : 'open';
    try {
      const res = await fetch(`/api/comments/${encodeURIComponent(thread.id)}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          status: nextStatus,
          resolvedBy: activeAuthorName || 'Workspace Author',
        }),
      });
      if (res.ok) {
        await loadComments(page.id);
      }
    } catch {
      // Ignore transient errors
    }
  };

  const openCount = threads.filter((t) => t.status === 'open').length;
  const resolvedCount = threads.filter((t) => t.status === 'resolved').length;
  const visibleThreads = threads.filter((t) =>
    filter === 'all' ? true : t.status === filter
  );

  return (
    <aside
      aria-label="Page discussions and inline comments"
      className="folio-aero-peek fixed inset-y-0 right-0 z-40 w-full max-w-sm lg:static lg:z-auto lg:w-[360px] lg:max-w-none lg:shrink-0 bg-white dark:bg-neutral-900 border-l border-neutral-200 dark:border-neutral-800 shadow-xl lg:shadow-none flex flex-col"
    >
      <div className="flex items-center justify-between px-5 py-4 border-b border-neutral-200 dark:border-neutral-800">
        <div>
          <h2 className="text-sm font-semibold text-neutral-900 dark:text-neutral-100">
            Decision Comments
          </h2>
          <p className="text-xs text-neutral-500 dark:text-neutral-400 tabular-nums">
            {openCount} open · {resolvedCount} resolved
          </p>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close comments drawer"
          className="p-1.5 rounded-md text-neutral-500 hover:text-neutral-900 dark:hover:text-neutral-100 hover:bg-neutral-100 dark:hover:bg-neutral-800"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      {/* New Comment Composer */}
      <form
        onSubmit={handleCreateThread}
        className="p-4 border-b border-neutral-200 dark:border-neutral-800 bg-neutral-50/70 dark:bg-neutral-950/50 space-y-2.5"
      >
        {draftAnchorBlockId && (
          <div className="flex items-start justify-between gap-2 p-2.5 rounded-md border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-900 text-xs">
            <div className="min-w-0">
              <div className="font-medium text-neutral-700 dark:text-neutral-300">
                Anchored to block
              </div>
              <div className="text-neutral-500 dark:text-neutral-400 truncate">
                “{draftAnchorQuote || 'Selected block'}”
              </div>
            </div>
            <button
              type="button"
              onClick={onClearDraftAnchor}
              className="text-neutral-400 hover:text-neutral-700 dark:hover:text-neutral-200 whitespace-nowrap shrink-0"
            >
              Clear
            </button>
          </div>
        )}

        <label className="block text-xs font-medium text-neutral-700 dark:text-neutral-300">
          Add comment (use @handle to notify Inbox)
          <textarea
            rows={2}
            value={newBody}
            onChange={(e) => setNewBody(e.target.value)}
            placeholder="Explain the decision or mention @qa-lead for review..."
            className="mt-1.5 w-full rounded-md border border-neutral-300 dark:border-neutral-700 bg-white dark:bg-neutral-900 px-3 py-2 text-xs text-neutral-900 dark:text-neutral-100 focus:outline-hidden focus:ring-1 focus:ring-blue-500"
          />
        </label>

        {errorMsg && (
          <div className="text-xs text-red-600 dark:text-red-400">{errorMsg}</div>
        )}

        <div className="flex items-center justify-between">
          <span className="text-[11px] text-neutral-500 dark:text-neutral-400">
            Posting as {activeAuthorName || 'Workspace Author'}
          </span>
          <button
            type="submit"
            disabled={submitting}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-neutral-900 dark:bg-neutral-100 text-white dark:text-neutral-900 text-xs font-medium hover:opacity-90 disabled:opacity-50 whitespace-nowrap shrink-0"
          >
            <MessageSquarePlus className="w-3.5 h-3.5" />
            Post Comment
          </button>
        </div>
      </form>

      {/* Filter Tabs */}
      <div className="flex items-center gap-1 p-2 border-b border-neutral-200 dark:border-neutral-800">
        {(['open', 'resolved', 'all'] as const).map((tab) => (
          <button
            key={tab}
            type="button"
            onClick={() => setFilter(tab)}
            className={`px-3 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
              filter === tab
                ? 'bg-neutral-900 dark:bg-neutral-100 text-white dark:text-neutral-900'
                : 'text-neutral-600 dark:text-neutral-400 hover:bg-neutral-100 dark:hover:bg-neutral-800'
            }`}
          >
            {tab === 'open'
              ? `Open (${openCount})`
              : tab === 'resolved'
              ? `Resolved (${resolvedCount})`
              : `All (${threads.length})`}
          </button>
        ))}
      </div>

      {/* Threads List */}
      <div className="flex-1 overflow-y-auto p-4 space-y-3">
        {loading ? (
          <div className="text-xs text-neutral-500 dark:text-neutral-400">
            Loading discussion threads...
          </div>
        ) : visibleThreads.length === 0 ? (
          <div className="text-xs text-neutral-500 dark:text-neutral-400 py-8 text-center">
            No {filter === 'all' ? '' : filter} comment threads on this page yet.
          </div>
        ) : (
          visibleThreads.map((thread) => {
            const anchor = reconcileCommentAnchor(
              page.blocks,
              thread.blockId,
              thread.anchorQuote || ''
            );
            return (
              <div
                key={thread.id}
                className="rounded-lg border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-900 p-3.5 space-y-2.5"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="text-xs text-neutral-500 dark:text-neutral-400">
                    <span className="font-medium text-neutral-900 dark:text-neutral-100">
                      {thread.createdBy}
                    </span>
                    <span aria-hidden="true"> · </span>
                    <span>
                      {anchor.anchorStatus === 'attached'
                        ? 'Block anchor active'
                        : anchor.anchorStatus === 'edited_block'
                        ? 'Block edited since quote'
                        : anchor.anchorStatus === 'block_deleted'
                        ? 'Original block removed (quote preserved)'
                        : 'Page-level thread'}
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => handleToggleStatus(thread)}
                    className="inline-flex items-center gap-1 px-2 py-1 rounded text-xs font-medium text-neutral-700 dark:text-neutral-300 hover:bg-neutral-100 dark:hover:bg-neutral-800 whitespace-nowrap shrink-0"
                  >
                    {thread.status === 'open' ? (
                      <>
                        <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                        Resolve
                      </>
                    ) : (
                      <>
                        <RotateCcw className="w-3.5 h-3.5" />
                        Reopen
                      </>
                    )}
                  </button>
                </div>

                {anchor.displayQuote && (
                  <div className="rounded border border-neutral-200 dark:border-neutral-800 bg-neutral-50 dark:bg-neutral-950/60 px-2.5 py-1.5 text-xs text-neutral-600 dark:text-neutral-300">
                    “{anchor.displayQuote}”
                  </div>
                )}

                <div className="space-y-2">
                  {thread.messages.map((msg) => (
                    <div key={msg.id} className="text-xs">
                      <div className="text-neutral-500 dark:text-neutral-400">
                        <span className="font-medium text-neutral-800 dark:text-neutral-200">
                          {msg.authorName}
                        </span>
                        <span aria-hidden="true"> · </span>
                        <span className="tabular-nums">
                          {new Date(msg.createdAt).toLocaleTimeString([], {
                            hour: '2-digit',
                            minute: '2-digit',
                          })}
                        </span>
                      </div>
                      <p className="mt-0.5 text-neutral-800 dark:text-neutral-200 whitespace-pre-wrap">
                        {msg.bodyMarkdown}
                      </p>
                    </div>
                  ))}
                </div>

                {thread.status === 'open' && (
                  <div className="flex items-center gap-1.5 pt-1">
                    <input
                      type="text"
                      aria-label={`Reply to ${thread.createdBy}`}
                      value={replyBodies[thread.id] || ''}
                      onChange={(e) =>
                        setReplyBodies((prev) => ({ ...prev, [thread.id]: e.target.value }))
                      }
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          void handleReply(thread.id);
                        }
                      }}
                      placeholder="Reply or @mention..."
                      className="flex-1 rounded border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-950 px-2.5 py-1.5 text-xs text-neutral-900 dark:text-neutral-100"
                    />
                    <button
                      type="button"
                      onClick={() => void handleReply(thread.id)}
                      aria-label="Send reply"
                      className="p-1.5 rounded bg-neutral-900 dark:bg-neutral-100 text-white dark:text-neutral-900 hover:opacity-90 shrink-0"
                    >
                      <Send className="w-3.5 h-3.5" />
                    </button>
                  </div>
                )}
              </div>
            );
          })
        )}
      </div>
    </aside>
  );
};
