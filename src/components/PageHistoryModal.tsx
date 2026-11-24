import React, { useEffect, useMemo, useState } from 'react';
import { Clock, History, Lock, RotateCcw, Save, ShieldCheck, X } from 'lucide-react';
import { computeLineDiff } from '../lib/platformClientUtils';
import { diffPageMetadata } from '../lib/backupAndHistory';
import { pageToMarkdown } from '../lib/markdown';
import type { NotionPage, PageVersionSnapshotRecord } from '../types/notion';

interface PageHistoryModalProps {
  isOpen: boolean;
  page: NotionPage | null;
  authorName: string;
  onClose: () => void;
  onRestoreMarkdown: (markdown: string) => void;
  onSaveEncryptedSnapshot?: (
    page: NotionPage,
    options?: { reason?: string; triggerKind?: 'auto' | 'manual' | 'pre_restore' | 'pre_trash' }
  ) => Promise<{
    ok: boolean;
    deduplicated?: boolean;
    versions?: PageVersionSnapshotRecord[];
    snapshot?: PageVersionSnapshotRecord;
  }>;
  onDecryptSnapshot?: (snapshot: PageVersionSnapshotRecord) => Promise<NotionPage | null>;
  onRestoreFullPage?: (pageId: string, restoredPage: NotionPage) => Promise<void> | void;
}

const TRIGGER_LABELS: Record<PageVersionSnapshotRecord['triggerKind'], string> = {
  auto: 'Auto',
  manual: 'Manual',
  pre_restore: 'Pre-Restore',
  pre_trash: 'Pre-Trash',
};

export const PageHistoryModal: React.FC<PageHistoryModalProps> = ({
  isOpen,
  page,
  authorName,
  onClose,
  onRestoreMarkdown,
  onSaveEncryptedSnapshot,
  onDecryptSnapshot,
  onRestoreFullPage,
}) => {
  const [versions, setVersions] = useState<PageVersionSnapshotRecord[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [decryptedPages, setDecryptedPages] = useState<Record<string, NotionPage | null>>({});
  const [reason, setReason] = useState('');
  const [saving, setSaving] = useState(false);
  const [restoring, setRestoring] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  const currentMarkdown = useMemo(() => (page ? pageToMarkdown(page) : ''), [page]);

  const loadVersions = async (pageId: string) => {
    const res = await fetch(`/api/pages/${encodeURIComponent(pageId)}/versions`);
    if (res.ok) {
      const data = await res.json();
      const list = (data.versions || []) as PageVersionSnapshotRecord[];
      setVersions(list);
      if (list.length > 0) {
        setSelectedId((prev) => (prev && list.some((v) => v.id === prev) ? prev : list[0].id));
      } else {
        setSelectedId(null);
      }
    }
  };

  useEffect(() => {
    if (isOpen && page) {
      setNotice(null);
      setDecryptedPages({});
      void loadVersions(page.id);
    }
  }, [isOpen, page?.id]);

  const selectedVersion = useMemo(
    () => versions.find((v) => v.id === selectedId) || versions[0] || null,
    [versions, selectedId]
  );

  // Decrypt selected encrypted full-page snapshot on demand in browser memory
  useEffect(() => {
    if (!isOpen || !selectedVersion) return;
    if (selectedVersion.snapshotMode !== 'encrypted_full') return;
    if (selectedVersion.id in decryptedPages) return;
    if (!onDecryptSnapshot) return;

    let cancelled = false;
    void onDecryptSnapshot(selectedVersion).then((decoded) => {
      if (!cancelled) {
        setDecryptedPages((prev) => ({ ...prev, [selectedVersion.id]: decoded }));
      }
    });
    return () => {
      cancelled = true;
    };
  }, [isOpen, selectedVersion, decryptedPages, onDecryptSnapshot]);

  const selectedDecryptedPage =
    selectedVersion && selectedVersion.snapshotMode === 'encrypted_full'
      ? decryptedPages[selectedVersion.id] ?? null
      : null;

  const selectedMarkdown = useMemo(() => {
    if (!selectedVersion) return '';
    if (selectedVersion.snapshotMode === 'encrypted_full') {
      return selectedDecryptedPage ? pageToMarkdown(selectedDecryptedPage) : '';
    }
    return selectedVersion.markdown;
  }, [selectedVersion, selectedDecryptedPage]);

  const diff = useMemo(() => {
    if (!selectedVersion) return null;
    if (selectedVersion.snapshotMode === 'encrypted_full' && !selectedDecryptedPage) return null;
    return computeLineDiff(selectedMarkdown, currentMarkdown);
  }, [selectedVersion, selectedDecryptedPage, selectedMarkdown, currentMarkdown]);

  const metadataDiffs = useMemo(() => {
    if (!page || !selectedDecryptedPage) return [];
    return diffPageMetadata(selectedDecryptedPage, page);
  }, [page, selectedDecryptedPage]);

  if (!isOpen || !page) return null;

  const handleSaveCheckpoint = async () => {
    setSaving(true);
    setNotice(null);
    try {
      if (onSaveEncryptedSnapshot) {
        const result = await onSaveEncryptedSnapshot(page, {
          reason: reason.trim() || 'Manual checkpoint',
          triggerKind: 'manual',
        });
        if (result.ok) {
          if (result.versions) setVersions(result.versions);
          if (result.snapshot?.id) setSelectedId(result.snapshot.id);
          setReason('');
          setNotice(
            result.deduplicated
              ? 'Current full page matches the latest encrypted checkpoint.'
              : 'Saved encrypted full-page checkpoint (blocks, database, canvas, and tags).'
          );
          return;
        }
      }

      // Fallback for unlocked legacy environments
      const res = await fetch(`/api/pages/${encodeURIComponent(page.id)}/versions`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          snapshotMode: 'plaintext_markdown',
          triggerKind: 'manual',
          title: page.title || 'Untitled',
          icon: page.icon || '📄',
          markdown: currentMarkdown,
          authorName: authorName || 'Workspace Author',
          reason: reason.trim() || 'Manual checkpoint',
        }),
      });
      if (res.ok) {
        const data = await res.json();
        setVersions(data.versions || []);
        if (data.snapshot?.id) setSelectedId(data.snapshot.id);
        setReason('');
        setNotice(
          data.deduplicated
            ? 'Current content matches the latest saved checkpoint.'
            : 'Saved new version checkpoint.'
        );
      }
    } finally {
      setSaving(false);
    }
  };

  const handleRestore = async () => {
    if (!selectedVersion) return;
    setRestoring(true);
    try {
      if (selectedVersion.snapshotMode === 'encrypted_full' && selectedDecryptedPage && onRestoreFullPage) {
        await onRestoreFullPage(page.id, selectedDecryptedPage);
        await loadVersions(page.id);
        setNotice(
          `Losslessly restored full page from ${new Date(selectedVersion.createdAt).toLocaleString()} (saved pre-restore safety checkpoint).`
        );
      } else {
        onRestoreMarkdown(selectedVersion.markdown);
        setNotice(`Restored Markdown checkpoint from ${new Date(selectedVersion.createdAt).toLocaleString()}.`);
      }
    } finally {
      setRestoring(false);
    }
  };

  const canRestoreSelected =
    Boolean(selectedVersion) &&
    (selectedVersion!.snapshotMode !== 'encrypted_full' || Boolean(selectedDecryptedPage));

  return (
    <div
      data-testid="page-history-modal"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4 backdrop-blur-[1px]"
      onClick={onClose}
    >
      <div
        className="flex max-h-[85vh] w-full max-w-4xl flex-col overflow-hidden rounded-xl border border-[#E9E9E7] bg-white shadow-xl dark:border-[#2F2F2F] dark:bg-[#1E1E1E]"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center justify-between border-b border-[#E9E9E7] px-5 py-3.5 dark:border-[#2F2F2F]">
          <div className="flex items-center gap-2">
            <History className="h-4 w-4 text-[#2383E2]" />
            <h2 className="text-sm font-semibold text-[#37352F] dark:text-[#E6E5E1]">
              Version History · {page.icon} {page.title || 'Untitled'}
            </h2>
            <span className="hidden items-center gap-1 font-mono text-[10.5px] text-[#0F7B6C] sm:inline-flex dark:text-[#4DAA95]">
              <ShieldCheck className="h-3 w-3" />
              Auto E2EE Full-Page Snapshots
            </span>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close version history"
            className="rounded p-1 text-[#787774] hover:bg-[#EFEFEE] dark:hover:bg-[#2F2F2F]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Save Checkpoint Bar */}
        <div className="flex flex-wrap items-center gap-2 border-b border-[#E9E9E7] bg-[#FBFBFA] px-5 py-2.5 dark:border-[#2F2F2F] dark:bg-[#202020]">
          <input
            type="text"
            data-testid="history-checkpoint-label"
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            placeholder="Optional checkpoint label (e.g. Before schema edit)..."
            className="min-w-[200px] flex-1 rounded border border-[#E9E9E7] bg-white px-2.5 py-1.5 text-xs outline-none focus:border-[#2383E2] dark:border-[#333] dark:bg-[#191919]"
          />
          <button
            type="button"
            data-testid="history-save-checkpoint-btn"
            onClick={() => void handleSaveCheckpoint()}
            disabled={saving}
            className="inline-flex items-center gap-1.5 rounded-md bg-[#37352F] px-3 py-1.5 text-xs font-medium text-white hover:bg-[#2F2D28] disabled:opacity-50 dark:bg-[#E6E5E1] dark:text-[#191919]"
          >
            <Save className="h-3.5 w-3.5" />
            {saving ? 'Encrypting & Saving...' : 'Save Checkpoint'}
          </button>
          {notice && (
            <span
              data-testid="history-notice"
              className="w-full text-[11px] text-[#0F7B6C] dark:text-[#4DAA95]"
            >
              {notice}
            </span>
          )}
        </div>

        {/* Split Body */}
        <div className="grid min-h-0 flex-1 grid-cols-1 md:grid-cols-12">
          {/* Left Snapshot List */}
          <div className="overflow-y-auto border-b border-[#E9E9E7] md:col-span-4 md:border-b-0 md:border-r dark:border-[#2F2F2F]">
            {versions.length === 0 ? (
              <div className="p-5 text-xs text-[#787774]">
                No checkpoints saved for this page yet. Edits automatically snapshot after brief pauses, or click &ldquo;Save Checkpoint&rdquo; now.
              </div>
            ) : (
              <div className="divide-y divide-[#E9E9E7] dark:divide-[#2F2F2F]">
                {versions.map((v) => {
                  const active = selectedVersion?.id === v.id;
                  return (
                    <button
                      key={v.id}
                      type="button"
                      data-testid={`history-item-${v.triggerKind}`}
                      onClick={() => setSelectedId(v.id)}
                      className={`w-full px-4 py-3 text-left transition-colors ${
                        active
                          ? 'bg-[#EFEFEE] dark:bg-[#2A2A2A]'
                          : 'hover:bg-[#F7F6F3] dark:hover:bg-[#252525]'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="truncate text-xs font-medium text-[#37352F] dark:text-[#E6E5E1]">
                          {v.reason}
                        </span>
                        <span className="shrink-0 font-mono text-[10px] uppercase text-[#787774]">
                          {TRIGGER_LABELS[v.triggerKind] || 'Manual'}
                        </span>
                      </div>
                      <div className="mt-1 flex items-center gap-1.5 text-[11px] text-[#787774]">
                        <Clock className="h-3 w-3" />
                        <span>{new Date(v.createdAt).toLocaleString()}</span>
                      </div>
                      <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[10.5px] text-[#787774]">
                        <span>{v.authorName}</span>
                        <span>·</span>
                        {v.snapshotMode === 'encrypted_full' ? (
                          <span className="inline-flex items-center gap-0.5 text-[#0F7B6C] dark:text-[#4DAA95]">
                            <Lock className="h-2.5 w-2.5" />
                            E2EE Full ({v.blockCount ?? 0}b{v.rowCount ? `/${v.rowCount}r` : ''})
                          </span>
                        ) : (
                          <span>Markdown</span>
                        )}
                        <span>·</span>
                        <span className="font-mono">{v.contentHash.slice(0, 8)}</span>
                      </div>
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          {/* Right Diff Viewer */}
          <div className="flex min-h-0 flex-col md:col-span-8">
            {selectedVersion && diff ? (
              <>
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#E9E9E7] px-4 py-2.5 text-xs dark:border-[#2F2F2F]">
                  <div className="flex items-center gap-2 text-[#787774]">
                    <span>Diff vs current page:</span>
                    <span className="font-mono text-[#0F7B6C]">+{diff.addedCount}</span>
                    <span className="font-mono text-[#E03E3E]">-{diff.removedCount}</span>
                    {selectedVersion.snapshotMode === 'encrypted_full' && (
                      <span className="text-[11px] text-[#0F7B6C] dark:text-[#4DAA95]">
                        · Lossless restore (blocks, DB, canvas &amp; tags)
                      </span>
                    )}
                  </div>
                  <button
                    type="button"
                    data-testid="history-restore-btn"
                    disabled={!canRestoreSelected || restoring}
                    onClick={() => void handleRestore()}
                    className="inline-flex items-center gap-1.5 rounded-md border border-[#E9E9E7] px-2.5 py-1 text-xs font-medium text-[#37352F] hover:bg-[#F7F6F3] disabled:opacity-50 dark:border-[#333] dark:text-[#E6E5E1] dark:hover:bg-[#252525]"
                  >
                    <RotateCcw className="h-3.5 w-3.5" />
                    {restoring ? 'Restoring...' : 'Restore This Version'}
                  </button>
                </div>

                {metadataDiffs.length > 0 && (
                  <div className="border-b border-[#E9E9E7] bg-[#FBFBFA] px-4 py-2 text-[11px] dark:border-[#2F2F2F] dark:bg-[#202020]">
                    <div className="mb-1 font-medium text-[#37352F] dark:text-[#E6E5E1]">
                      Structural changes included in full-page restore:
                    </div>
                    <div className="space-y-0.5 text-[#5C5A54] dark:text-[#A3A29E]">
                      {metadataDiffs.map((item) => (
                        <div key={item.field} className="flex flex-wrap gap-1.5">
                          <span className="font-medium">{item.field}:</span>
                          <span className="line-through opacity-75">{item.before}</span>
                          <span>→</span>
                          <span>{item.after}</span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                <div className="flex-1 overflow-y-auto p-4 font-mono text-[11px] leading-relaxed">
                  {diff.lines.map((line, idx) => (
                    <div
                      key={idx}
                      className={`whitespace-pre-wrap px-2 py-0.5 ${
                        line.kind === 'added'
                          ? 'bg-[#0F7B6C]/10 text-[#0F7B6C] dark:text-[#6EE7B7]'
                          : line.kind === 'removed'
                            ? 'bg-[#E03E3E]/10 text-[#E03E3E] dark:text-[#FCA5A5]'
                            : 'text-[#5C5A54] dark:text-[#A3A29E]'
                      }`}
                    >
                      <span className="mr-2 inline-block w-3 select-none opacity-60">
                        {line.kind === 'added' ? '+' : line.kind === 'removed' ? '-' : ' '}
                      </span>
                      {line.text || ' '}
                    </div>
                  ))}
                </div>
              </>
            ) : selectedVersion && selectedVersion.snapshotMode === 'encrypted_full' ? (
              <div className="flex flex-1 items-center justify-center p-8 text-xs text-[#787774]">
                Decrypting full-page snapshot with your local vault key...
              </div>
            ) : (
              <div className="flex flex-1 items-center justify-center p-8 text-xs text-[#787774]">
                Save a checkpoint or pick a snapshot on the left to inspect changes and restore.
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
