import React from 'react';
import { Bell, CheckCheck, X } from 'lucide-react';
import type { WorkspaceNotificationRecord } from '../types/notion';

interface InboxPopoverProps {
  refreshTick?: number;
  externalOpenTick?: number;
  onSelectPage: (pageId: string) => void;
}

export const InboxPopover: React.FC<InboxPopoverProps> = ({
  refreshTick = 0,
  externalOpenTick = 0,
  onSelectPage,
}) => {
  const [open, setOpen] = React.useState(false);
  const [unreadCount, setUnreadCount] = React.useState(0);
  const [items, setItems] = React.useState<WorkspaceNotificationRecord[]>([]);

  React.useEffect(() => {
    if (externalOpenTick > 0) {
      setOpen(true);
    }
  }, [externalOpenTick]);

  const fetchNotifications = React.useCallback(async () => {
    try {
      const res = await fetch('/api/notifications');
      if (!res.ok) return;
      const data = (await res.json()) as {
        unreadCount?: number;
        notifications?: WorkspaceNotificationRecord[];
      };
      setUnreadCount(data.unreadCount ?? 0);
      setItems(data.notifications ?? []);
    } catch {
      // Ignore offline fetch failures
    }
  }, []);

  React.useEffect(() => {
    void fetchNotifications();
  }, [fetchNotifications, refreshTick, open]);

  const handleMarkAllRead = async () => {
    try {
      await fetch('/api/notifications/mark-read', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
      });
      await fetchNotifications();
    } catch {
      // Ignore
    }
  };

  return (
    <div className="relative">
      <button
        type="button"
        onClick={() => setOpen((prev) => !prev)}
        aria-label={`Inbox notifications (${unreadCount} unread)`}
        aria-expanded={open}
        className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-medium text-neutral-600 dark:text-neutral-300 hover:bg-neutral-100 dark:hover:bg-neutral-800 transition-colors whitespace-nowrap shrink-0"
      >
        <Bell className="w-3.5 h-3.5" />
        <span>Inbox</span>
        {unreadCount > 0 && (
          <span className="tabular-nums font-semibold text-blue-600 dark:text-blue-400">
            ({unreadCount})
          </span>
        )}
      </button>

      {open && (
        <div
          role="dialog"
          aria-label="Workspace Inbox"
          className="absolute right-0 mt-2 w-96 max-w-[92vw] z-50 rounded-lg border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-900 shadow-xl overflow-hidden"
        >
          <div className="flex items-center justify-between px-4 py-3 border-b border-neutral-200 dark:border-neutral-800">
            <div>
              <div className="text-xs font-semibold text-neutral-900 dark:text-neutral-100">
                Workspace Inbox
              </div>
              <div className="text-[11px] text-neutral-500 dark:text-neutral-400 tabular-nums">
                Mentions · Automations · Agent Handoffs
              </div>
            </div>
            <div className="flex items-center gap-2">
              {unreadCount > 0 && (
                <button
                  type="button"
                  onClick={() => void handleMarkAllRead()}
                  className="inline-flex items-center gap-1 text-xs text-blue-600 dark:text-blue-400 hover:underline whitespace-nowrap shrink-0"
                >
                  <CheckCheck className="w-3.5 h-3.5" />
                  Mark read
                </button>
              )}
              <button
                type="button"
                onClick={() => setOpen(false)}
                aria-label="Close Inbox"
                className="p-1 rounded text-neutral-400 hover:text-neutral-700 dark:hover:text-neutral-200"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>

          <div className="max-h-80 overflow-y-auto divide-y divide-neutral-100 dark:divide-neutral-800">
            {items.length === 0 ? (
              <div className="p-6 text-center text-xs text-neutral-500 dark:text-neutral-400">
                No mentions, database automation alerts, or agent handoffs yet.
              </div>
            ) : (
              items.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => {
                    if (item.pageId) {
                      onSelectPage(item.pageId);
                    }
                    setOpen(false);
                  }}
                  className={`w-full text-left px-4 py-3 hover:bg-neutral-50 dark:hover:bg-neutral-800/60 transition-colors ${
                    !item.readAt ? 'bg-blue-50/40 dark:bg-blue-950/20' : ''
                  }`}
                >
                  <div className="flex items-center justify-between gap-2 text-[11px] text-neutral-500 dark:text-neutral-400">
                    <span>
                      @{item.recipient} · {item.actorName}
                    </span>
                    <span className="tabular-nums">
                      {new Date(item.createdAt).toLocaleTimeString([], {
                        hour: '2-digit',
                        minute: '2-digit',
                      })}
                    </span>
                  </div>
                  <div className="mt-0.5 text-xs font-medium text-neutral-900 dark:text-neutral-100">
                    {item.title}
                  </div>
                  {item.body && (
                    <div className="mt-0.5 text-xs text-neutral-600 dark:text-neutral-300 line-clamp-2">
                      {item.body}
                    </div>
                  )}
                </button>
              ))
            )}
          </div>
        </div>
      )}
    </div>
  );
};
