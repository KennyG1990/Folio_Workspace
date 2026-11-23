import React, { useEffect, useMemo, useState } from 'react';
import { Clock, History, RotateCcw, Save, X } from 'lucide-react';
import { computeLineDiff } from '../lib/platformClientUtils';
import { pageToMarkdown } from '../lib/markdown';
import type { NotionPage, PageVersionSnapshotRecord } from '../types/notion';

interface PageHistoryModalProps {
  isOpen: boolean;
  page: NotionPage | null;
  authorName: string;
  onClose: () => void;
  onRestoreMarkdown: (markdown: string) => void;
}

export const PageHistoryModal: React.FC<PageHistoryModalProps> = ({
  isOpen,
  page,
  authorName,
  onClose,
  onRestoreMarkdown,
}) => {
  const [versions, setVersions] = useState<PageVersionSnapshotRecord[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [reason, setReason] = useState('');
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  const currentMarkdown = useMemo(() => (page ? pageToMarkdown(page) : ''), [page]);

  const loadVersions = async (pageId: string) => {
    const res = await fetch(`/api/pages/${encodeURIComponent(pageId)}/versions`);
    if (res.ok) {
      const data = await res.json();
      const list = (data.versions || []) as PageVersionSnapshotRecord[];
      setVersions(list);
      if (list.length > 0 && !selectedId) {
        setSelectedId(list[0].id);
      }
    }
  };

  useEffect(() => {
    if (isOpen && page) {
      setNotice(null);
      void loadVersions(page.id);
    }
  }, [isOpen, page?.id]);

  const selectedVersion = useMemo(
    () => versions.find((v) => v.id === selectedId) || versions[0] || null,
    [versions, selectedId]
  );

  const diff = useMemo(() => {
    if (!selectedVersion) return null;
    return computeLineDiff(selectedVersion.markdown, currentMarkdown);
  }, [selectedVersion, currentMarkdown]);

  if (!isOpen || !page) return null;

  const handleSaveCheckpoint = async () => {
    setSaving(true);
    setNotice(null);
    try {
      const res = await fetch(`/api/pages/${encodeURIComponent(page.id)}/versions`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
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

  const handleRestore = () => {
    if (!selectedVersion) return;
    onRestoreMarkdown(selectedVersion.markdown);
    setNotice(`Restored checkpoint from ${new Date(selectedVersion.createdAt).toLocaleString()}.`);
  };

  return (
    <div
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
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded p-1 text-[#787774] hover:bg-[#EFEFEE] dark:hover:bg-[#2F2F2F]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Save Checkpoint Bar */}
        <div className="flex flex-wrap items-center gap-2 border-b border-[#E9E9E7] bg-[#FBFBFA] px-5 py-2.5 dark:border-[#2F2F2F] dark:bg-[#202020]">
          <input
            type="text"
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            placeholder="Optional checkpoint label (e.g. Before API refactor)..."
            className="min-w-[200px] flex-1 rounded border border-[#E9E9E7] bg-white px-2.5 py-1.5 text-xs outline-none focus:border-[#2383E2] dark:border-[#333] dark:bg-[#191919]"
          />
          <button
            type="button"
            onClick={() => void handleSaveCheckpoint()}
            disabled={saving}
            className="inline-flex items-center gap-1.5 rounded-md bg-[#37352F] px-3 py-1.5 text-xs font-medium text-white hover:bg-[#2F2D28] disabled:opacity-50 dark:bg-[#E6E5E1] dark:text-[#191919]"
          >
            <Save className="h-3.5 w-3.5" />
            {saving ? 'Saving...' : 'Save Checkpoint'}
          </button>
          {notice && <span className="w-full text-[11px] text-[#0F7B6C] dark:text-[#4DAA95]">{notice}</span>}
        </div>

        {/* Split Body */}
        <div className="grid min-h-0 flex-1 grid-cols-1 md:grid-cols-12">
          {/* Left Snapshot List */}
          <div className="overflow-y-auto border-b border-[#E9E9E7] md:col-span-4 md:border-b-0 md:border-r dark:border-[#2F2F2F]">
            {versions.length === 0 ? (
              <div className="p-5 text-xs text-[#787774]">
                No checkpoints saved for this page yet. Click "Save Checkpoint" to record a point-in-time snapshot.
              </div>
            ) : (
              <div className="divide-y divide-[#E9E9E7] dark:divide-[#2F2F2F]">
                {versions.map((v) => {
                  const active = selectedVersion?.id === v.id;
                  return (
                    <button
                      key={v.id}
                      type="button"
                      onClick={() => setSelectedId(v.id)}
                      className={`w-full px-4 py-3 text-left transition-colors ${
                        active
                          ? 'bg-[#EFEFEE] dark:bg-[#2A2A2A]'
                          : 'hover:bg-[#F7F6F3] dark:hover:bg-[#252525]'
                      }`}
                    >
                      <div className="text-xs font-medium text-[#37352F] dark:text-[#E6E5E1]">{v.reason}</div>
                      <div className="mt-1 flex items-center gap-1.5 text-[11px] text-[#787774]">
                        <Clock className="h-3 w-3" />
                        <span>{new Date(v.createdAt).toLocaleString()}</span>
                      </div>
                      <div className="mt-0.5 text-[11px] text-[#787774]">
                        {v.authorName} · <span className="font-mono">{v.contentHash.slice(0, 8)}</span>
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
                  </div>
                  <button
                    type="button"
                    onClick={handleRestore}
                    className="inline-flex items-center gap-1.5 rounded-md border border-[#E9E9E7] px-2.5 py-1 text-xs font-medium text-[#37352F] hover:bg-[#F7F6F3] dark:border-[#333] dark:text-[#E6E5E1] dark:hover:bg-[#252525]"
                  >
                    <RotateCcw className="h-3.5 w-3.5" />
                    Restore This Version
                  </button>
                </div>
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
            ) : (
              <div className="flex flex-1 items-center justify-center p-8 text-xs text-[#787774]">
                Save a checkpoint or pick a snapshot on the left to inspect Markdown diffs.
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
