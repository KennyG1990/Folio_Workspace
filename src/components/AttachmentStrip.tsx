import React, { useRef, useState } from 'react';
import {
  AlertOctagon,
  Bot,
  Check,
  Cloud,
  CloudOff,
  Download,
  Eye,
  FileCode2,
  FileSpreadsheet,
  FileText,
  Image as ImageIcon,
  Loader2,
  Paperclip,
  RefreshCw,
  Trash2,
  Upload,
  User,
  X,
} from 'lucide-react';
import type {
  AttachmentCategory,
  AttachmentTargetType,
  PostAttachmentRecord,
} from '../types/notion';
import { formatFileSize, getAttachmentPreviewKind } from '../lib/attachments';
import { useAttachments, type AttachmentPreviewData } from '../hooks/useAttachments';

interface AttachmentStripProps {
  targetType: AttachmentTargetType;
  targetId: string;
  wsEventTick?: number;
  defaultUploaderName?: string;
  defaultUploaderType?: 'user' | 'agent';
  compact?: boolean;
  allowReportPaste?: boolean;
  heading?: string;
  readOnly?: boolean;
}

const CATEGORY_META: Record<
  AttachmentCategory,
  { label: string; icon: React.ReactNode; accent: string }
> = {
  error_report: {
    label: 'Error Report',
    icon: <AlertOctagon className="h-3.5 w-3.5 text-red-600 dark:text-red-400" />,
    accent: 'text-red-700 dark:text-red-400',
  },
  log: {
    label: 'Log',
    icon: <FileText className="h-3.5 w-3.5 text-amber-700 dark:text-amber-400" />,
    accent: 'text-amber-700 dark:text-amber-400',
  },
  diff: {
    label: 'Diff',
    icon: <FileCode2 className="h-3.5 w-3.5 text-[#2383E2]" />,
    accent: 'text-[#2383E2]',
  },
  screenshot: {
    label: 'Image',
    icon: <ImageIcon className="h-3.5 w-3.5 text-purple-600 dark:text-purple-400" />,
    accent: 'text-purple-700 dark:text-purple-400',
  },
  data: {
    label: 'Data',
    icon: <FileSpreadsheet className="h-3.5 w-3.5 text-emerald-700 dark:text-emerald-400" />,
    accent: 'text-emerald-700 dark:text-emerald-400',
  },
  file: {
    label: 'File',
    icon: <Paperclip className="h-3.5 w-3.5 text-[#787774]" />,
    accent: 'text-[#5A5852] dark:text-[#B4B3AE]',
  },
};

export function AttachmentStrip({
  targetType,
  targetId,
  wsEventTick = 0,
  defaultUploaderName = 'workspace-user',
  defaultUploaderType = 'user',
  compact = false,
  allowReportPaste = true,
  heading = 'Attachments & Reports',
  readOnly = false,
}: AttachmentStripProps) {
  const {
    attachments,
    uploading,
    syncing,
    error,
    setError,
    isOnline,
    pendingCount,
    syncNow,
    attachFiles,
    attachTextReport,
    removeAttachment,
    loadPreview,
    downloadAttachment,
  } = useAttachments(targetType, targetId, wsEventTick);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [isDragging, setIsDragging] = useState(false);
  const [showReportModal, setShowReportModal] = useState(false);
  const [reportFileName, setReportFileName] = useState('error-report.log');
  const [reportCategory, setReportCategory] = useState<AttachmentCategory>('error_report');
  const [reportDescription, setReportDescription] = useState('');
  const [reportUploader, setReportUploader] = useState(defaultUploaderName);
  const [reportUploaderType, setReportUploaderType] = useState<'user' | 'agent'>(defaultUploaderType);
  const [reportBody, setReportBody] = useState('');

  const [previewData, setPreviewData] = useState<AttachmentPreviewData | null>(null);
  const [previewLoadingId, setPreviewLoadingId] = useState<string | null>(null);

  const handleFilePick = async (fileList: FileList | null) => {
    if (!fileList || fileList.length === 0) return;
    await attachFiles(Array.from(fileList), {
      uploadedBy: defaultUploaderName,
      uploaderType: defaultUploaderType,
    });
    if (fileInputRef.current) {
      fileInputRef.current.value = '';
    }
  };

  const handleDrop = async (e: React.DragEvent) => {
    e.preventDefault();
    setIsDragging(false);
    if (readOnly) return;
    if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
      await handleFilePick(e.dataTransfer.files);
    }
  };

  const handleCreateReport = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!reportBody.trim()) return;
    const created = await attachTextReport({
      fileName: reportFileName.trim() || 'error-report.log',
      textContent: reportBody,
      category: reportCategory,
      description: reportDescription,
      uploadedBy: reportUploader.trim() || defaultUploaderName,
      uploaderType: reportUploaderType,
    });
    if (created) {
      setReportBody('');
      setReportDescription('');
      setShowReportModal(false);
    }
  };

  const handleOpenPreview = async (record: PostAttachmentRecord) => {
    setPreviewLoadingId(record.id);
    setError(null);
    try {
      const data = await loadPreview(record);
      setPreviewData(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to preview attachment.');
    } finally {
      setPreviewLoadingId(null);
    }
  };

  if (readOnly && attachments.length === 0) {
    return null;
  }

  return (
    <div
      data-testid={`attachment-strip-${targetType}`}
      onDragOver={(e) => {
        if (readOnly) return;
        e.preventDefault();
        setIsDragging(true);
      }}
      onDragLeave={() => setIsDragging(false)}
      onDrop={(e) => void handleDrop(e)}
      className={`rounded-lg border transition-colors ${
        isDragging && !readOnly
          ? 'border-[#2383E2] bg-[#2383E2]/[0.05]'
          : 'border-black/[0.08] bg-[#FBFBFA] dark:border-white/[0.09] dark:bg-[#202020]'
      } ${compact ? 'px-3 py-2' : 'px-3.5 py-2.5'}`}
    >
      <input
        ref={fileInputRef}
        type="file"
        multiple
        data-testid={`attachment-file-input-${targetType}`}
        aria-label="Attach files to post"
        onChange={(e) => void handleFilePick(e.target.files)}
        className="hidden"
      />

      {/* Header Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 text-xs">
          <Paperclip className="h-3.5 w-3.5 text-[#787774]" />
          <span className="font-medium text-[#37352F] dark:text-[#E6E5E1]">{heading}</span>
          <span className="font-mono text-[11px] tabular-nums text-[#787774]">
            ({attachments.length})
          </span>

          {!isOnline && (
            <span
              data-testid="attachment-offline-indicator"
              className="inline-flex items-center gap-1 rounded border border-amber-500/35 bg-amber-50/70 px-1.5 py-0.5 text-[10.5px] font-medium text-amber-800 dark:bg-amber-950/40 dark:text-amber-300"
            >
              <CloudOff className="h-3 w-3" />
              Offline Mode
            </span>
          )}

          {pendingCount > 0 && (
            <button
              type="button"
              data-testid="attachment-sync-pending-btn"
              disabled={!isOnline || syncing}
              onClick={() => void syncNow()}
              className="inline-flex items-center gap-1 rounded border border-[#2383E2]/30 bg-[#2383E2]/[0.08] px-1.5 py-0.5 text-[10.5px] font-medium text-[#2383E2] hover:bg-[#2383E2]/[0.14] disabled:opacity-60"
            >
              <RefreshCw className={`h-2.5 w-2.5 ${syncing ? 'animate-spin' : ''}`} />
              {pendingCount} queued offline
            </button>
          )}
        </div>

        {!readOnly && (
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              data-testid={`attach-file-btn-${targetType}`}
              disabled={uploading}
              onClick={() => fileInputRef.current?.click()}
              className="inline-flex h-7 items-center gap-1.5 whitespace-nowrap rounded-md border border-black/[0.1] bg-white px-2.5 text-[11.5px] font-medium text-[#37352F] hover:bg-black/[0.04] disabled:opacity-50 dark:border-white/[0.12] dark:bg-[#191919] dark:text-[#E6E5E1] dark:hover:bg-white/[0.06]"
            >
              {uploading ? (
                <Loader2 className="h-3 w-3 animate-spin" />
              ) : (
                <Upload className="h-3 w-3" />
              )}
              Attach File
            </button>

            {allowReportPaste && (
              <button
                type="button"
                data-testid={`attach-report-btn-${targetType}`}
                onClick={() => setShowReportModal(true)}
                className="inline-flex h-7 items-center gap-1.5 whitespace-nowrap rounded-md border border-black/[0.1] bg-white px-2.5 text-[11.5px] font-medium text-[#37352F] hover:bg-black/[0.04] dark:border-white/[0.12] dark:bg-[#191919] dark:text-[#E6E5E1] dark:hover:bg-white/[0.06]"
              >
                <AlertOctagon className="h-3 w-3 text-red-500" />
                Attach Report
              </button>
            )}
          </div>
        )}
      </div>

      {error && (
        <div
          role="alert"
          data-testid="attachment-error-banner"
          className="mt-2 flex items-center justify-between gap-2 rounded border border-red-500/30 bg-red-50/70 px-2.5 py-1.5 text-[11.5px] text-red-700 dark:bg-red-950/35 dark:text-red-300"
        >
          <span>{error}</span>
          <button
            type="button"
            aria-label="Dismiss attachment error"
            onClick={() => setError(null)}
            className="opacity-70 hover:opacity-100"
          >
            <X className="h-3 w-3" />
          </button>
        </div>
      )}

      {/* Attachments List */}
      {attachments.length === 0 ? (
        <div className="mt-2 flex items-center justify-between text-[11.5px] text-[#787774] dark:text-[#9B9A97]">
          <span>
            Drop files here or attach error reports, logs, diffs, JSON dumps, or screenshots (works offline &amp; auto-syncs).
          </span>
        </div>
      ) : (
        <div className="mt-2.5 grid grid-cols-1 gap-1.5 sm:grid-cols-2">
          {attachments.map((att) => {
            const cat = CATEGORY_META[att.category] ?? CATEGORY_META.file;
            const previewKind = getAttachmentPreviewKind(att.fileName, att.mimeType);
            const isPending = att.syncState === 'pending_upload';
            const isError = att.syncState === 'sync_error';

            return (
              <div
                key={att.id}
                data-testid={`attachment-item-${att.fileName}`}
                data-sync-state={att.syncState}
                className="flex items-center justify-between gap-2 rounded-md border border-black/[0.07] bg-white px-2.5 py-2 text-xs dark:border-white/[0.08] dark:bg-[#191919]"
              >
                <div className="flex min-w-0 flex-1 items-start gap-2">
                  <div className="mt-0.5 shrink-0">{cat.icon}</div>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5">
                      <span className="truncate font-mono text-[12px] font-medium text-[#37352F] dark:text-white">
                        {att.fileName}
                      </span>
                      <span className="shrink-0 font-mono text-[10.5px] tabular-nums text-[#787774]">
                        {formatFileSize(att.sizeBytes)}
                      </span>
                    </div>
                    <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[10.5px] text-[#787774] dark:text-[#9B9A97]">
                      <span className={`font-medium ${cat.accent}`}>{cat.label}</span>
                      <span className="inline-flex items-center gap-0.5 font-mono">
                        {att.uploaderType === 'agent' ? (
                          <Bot className="h-2.5 w-2.5 text-[#2383E2]" />
                        ) : (
                          <User className="h-2.5 w-2.5" />
                        )}
                        {att.uploadedBy}
                      </span>
                      {isPending ? (
                        <span
                          data-testid="attachment-status-pending"
                          className="inline-flex items-center gap-0.5 font-medium text-amber-700 dark:text-amber-400"
                        >
                          <CloudOff className="h-2.5 w-2.5" />
                          Offline · Queued
                        </span>
                      ) : isError ? (
                        <span className="text-red-600 dark:text-red-400">
                          Sync failed
                        </span>
                      ) : (
                        <span
                          data-testid="attachment-status-synced"
                          className="inline-flex items-center gap-0.5 text-emerald-700 dark:text-emerald-400"
                        >
                          {att.cachedOffline ? (
                            <Check className="h-2.5 w-2.5" />
                          ) : (
                            <Cloud className="h-2.5 w-2.5" />
                          )}
                          Synced
                        </span>
                      )}
                    </div>
                  </div>
                </div>

                <div className="flex shrink-0 items-center gap-0.5">
                  {previewKind !== 'none' && (
                    <button
                      type="button"
                      data-testid={`attachment-preview-btn-${att.fileName}`}
                      aria-label={`Preview ${att.fileName}`}
                      disabled={previewLoadingId === att.id}
                      onClick={() => void handleOpenPreview(att)}
                      className="flex h-6.5 w-6.5 items-center justify-center rounded text-[#5A5852] hover:bg-black/[0.06] hover:text-[#37352F] dark:text-[#A3A29E] dark:hover:bg-white/[0.08] dark:hover:text-white"
                    >
                      {previewLoadingId === att.id ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <Eye className="h-3.5 w-3.5" />
                      )}
                    </button>
                  )}
                  <button
                    type="button"
                    data-testid={`attachment-download-btn-${att.fileName}`}
                    aria-label={`Download ${att.fileName}`}
                    onClick={() => void downloadAttachment(att)}
                    className="flex h-6.5 w-6.5 items-center justify-center rounded text-[#5A5852] hover:bg-black/[0.06] hover:text-[#37352F] dark:text-[#A3A29E] dark:hover:bg-white/[0.08] dark:hover:text-white"
                  >
                    <Download className="h-3.5 w-3.5" />
                  </button>
                  {!readOnly && (
                    <button
                      type="button"
                      data-testid={`attachment-delete-btn-${att.fileName}`}
                      aria-label={`Remove ${att.fileName}`}
                      onClick={() => void removeAttachment(att)}
                      className="flex h-6.5 w-6.5 items-center justify-center rounded text-[#787774] hover:bg-red-50 hover:text-red-600 dark:hover:bg-red-950/35 dark:hover:text-red-400"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Attach Error Report / Structured Text File Modal */}
      {showReportModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4"
          onClick={() => setShowReportModal(false)}
        >
          <div
            role="dialog"
            aria-label="Attach error report or diagnostic file"
            data-testid="attach-report-modal"
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-xl overflow-hidden rounded-xl border border-black/[0.1] bg-white shadow-2xl dark:border-white/[0.12] dark:bg-[#1E1E1E]"
          >
            <div className="flex items-center justify-between border-b border-black/[0.07] px-4 py-3 dark:border-white/[0.08]">
              <div className="flex items-center gap-2">
                <AlertOctagon className="h-4 w-4 text-red-500" />
                <h3 className="text-sm font-semibold text-[#37352F] dark:text-white">
                  Attach Error Report / Diagnostic File
                </h3>
              </div>
              <button
                type="button"
                aria-label="Close attach report modal"
                onClick={() => setShowReportModal(false)}
                className="flex h-7 w-7 items-center justify-center rounded-md text-[#787774] hover:bg-black/[0.06]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <form onSubmit={(e) => void handleCreateReport(e)} className="space-y-3 p-4">
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block text-xs text-[#787774]">File Name</label>
                  <input
                    type="text"
                    required
                    data-testid="report-filename-input"
                    value={reportFileName}
                    onChange={(e) => setReportFileName(e.target.value)}
                    placeholder="ci-failure-report.log"
                    className="h-8.5 w-full rounded-md border border-black/[0.12] bg-transparent px-2.5 font-mono text-xs outline-none focus:border-[#2383E2] dark:border-white/[0.14]"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs text-[#787774]">Category</label>
                  <select
                    aria-label="Report category"
                    value={reportCategory}
                    onChange={(e) => setReportCategory(e.target.value as AttachmentCategory)}
                    className="h-8.5 w-full rounded-md border border-black/[0.12] bg-transparent px-2 text-xs outline-none dark:border-white/[0.14]"
                  >
                    <option value="error_report" className="bg-white dark:bg-[#252525]">Error Report</option>
                    <option value="log" className="bg-white dark:bg-[#252525]">Execution Log</option>
                    <option value="diff" className="bg-white dark:bg-[#252525]">Patch / Diff</option>
                    <option value="data" className="bg-white dark:bg-[#252525]">JSON / CSV Data</option>
                    <option value="file" className="bg-white dark:bg-[#252525]">General File</option>
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block text-xs text-[#787774]">Attached By</label>
                  <input
                    type="text"
                    value={reportUploader}
                    onChange={(e) => setReportUploader(e.target.value)}
                    placeholder="codex-swe or workspace-user"
                    className="h-8.5 w-full rounded-md border border-black/[0.12] bg-transparent px-2.5 font-mono text-xs outline-none focus:border-[#2383E2] dark:border-white/[0.14]"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs text-[#787774]">Source</label>
                  <select
                    aria-label="Uploader type"
                    value={reportUploaderType}
                    onChange={(e) => setReportUploaderType(e.target.value as 'user' | 'agent')}
                    className="h-8.5 w-full rounded-md border border-black/[0.12] bg-transparent px-2 text-xs outline-none dark:border-white/[0.14]"
                  >
                    <option value="user" className="bg-white dark:bg-[#252525]">User</option>
                    <option value="agent" className="bg-white dark:bg-[#252525]">Agent</option>
                  </select>
                </div>
              </div>

              <div>
                <label className="mb-1 block text-xs text-[#787774]">Short Summary (optional)</label>
                <input
                  type="text"
                  value={reportDescription}
                  onChange={(e) => setReportDescription(e.target.value)}
                  placeholder="e.g. Stack trace captured during nightly sync test"
                  className="h-8.5 w-full rounded-md border border-black/[0.12] bg-transparent px-2.5 text-xs outline-none focus:border-[#2383E2] dark:border-white/[0.14]"
                />
              </div>

              <div>
                <label className="mb-1 block text-xs text-[#787774]">Report Content</label>
                <textarea
                  required
                  rows={7}
                  data-testid="report-content-textarea"
                  value={reportBody}
                  onChange={(e) => setReportBody(e.target.value)}
                  placeholder="Paste stack trace, JSON error payload, test output, or diff..."
                  className="w-full rounded-md border border-black/[0.12] bg-[#FAFAFA] p-2.5 font-mono text-xs leading-relaxed outline-none focus:border-[#2383E2] dark:border-white/[0.14] dark:bg-[#151515]"
                />
              </div>

              <div className="flex items-center justify-between pt-1">
                <span className="text-[11px] text-[#787774]">
                  {isOnline
                    ? 'Saves to IndexedDB and syncs immediately.'
                    : 'Offline detected — saves locally and syncs automatically when back online.'}
                </span>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setShowReportModal(false)}
                    className="h-8 rounded-md border border-black/[0.12] px-3 text-xs font-medium"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    data-testid="submit-report-attachment-btn"
                    disabled={uploading || !reportBody.trim()}
                    className="h-8 rounded-md bg-[#37352F] px-3.5 text-xs font-medium text-white hover:bg-[#24231F] disabled:opacity-50 dark:bg-[#E6E5E1] dark:text-[#191919]"
                  >
                    Attach Report
                  </button>
                </div>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Safe Sandboxed Preview Modal (Text rendered strictly as React text; Raster images only) */}
      {previewData && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-4"
          onClick={() => setPreviewData(null)}
        >
          <div
            role="dialog"
            aria-label={`Preview of ${previewData.record.fileName}`}
            data-testid="attachment-preview-modal"
            onClick={(e) => e.stopPropagation()}
            className="flex max-h-[84vh] w-full max-w-3xl flex-col overflow-hidden rounded-xl border border-black/[0.1] bg-white shadow-2xl dark:border-white/[0.12] dark:bg-[#1E1E1E]"
          >
            <div className="flex items-center justify-between border-b border-black/[0.08] px-4 py-3 dark:border-white/[0.08]">
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <span className="truncate font-mono text-sm font-semibold text-[#37352F] dark:text-white">
                    {previewData.record.fileName}
                  </span>
                  <span className="font-mono text-xs tabular-nums text-[#787774]">
                    {formatFileSize(previewData.record.sizeBytes)}
                  </span>
                  {previewData.loadedFromOfflineCache && (
                    <span className="rounded border border-emerald-500/30 bg-emerald-50/70 px-1.5 py-0.5 text-[10px] font-medium text-emerald-700 dark:bg-emerald-950/35 dark:text-emerald-300">
                      Available Offline
                    </span>
                  )}
                </div>
                {previewData.record.description && (
                  <p className="mt-0.5 text-xs text-[#787774]">{previewData.record.description}</p>
                )}
              </div>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => void downloadAttachment(previewData.record)}
                  className="inline-flex h-7.5 items-center gap-1.5 rounded-md border border-black/[0.12] px-2.5 text-xs font-medium hover:bg-black/[0.05] dark:border-white/[0.14] dark:hover:bg-white/[0.06]"
                >
                  <Download className="h-3.5 w-3.5" />
                  Download
                </button>
                <button
                  type="button"
                  aria-label="Close preview"
                  onClick={() => setPreviewData(null)}
                  className="flex h-7.5 w-7.5 items-center justify-center rounded-md text-[#787774] hover:bg-black/[0.06]"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            </div>

            <div className="flex-1 overflow-auto bg-[#FAFAFA] p-4 dark:bg-[#141414]">
              {previewData.kind === 'text' ? (
                <>
                  <pre
                    data-testid="attachment-preview-text"
                    className="whitespace-pre-wrap break-words font-mono text-xs leading-relaxed text-[#2F2E2A] dark:text-[#E6E5E1]"
                  >
                    {previewData.text}
                  </pre>
                  {previewData.truncated && (
                    <p className="mt-3 text-xs text-amber-700 dark:text-amber-400">
                      Preview truncated at 120 KB — click Download for the full file.
                    </p>
                  )}
                </>
              ) : previewData.kind === 'image' && previewData.imageDataUrl ? (
                <div className="flex justify-center">
                  <img
                    src={previewData.imageDataUrl}
                    alt={previewData.record.fileName}
                    className="max-h-[64vh] max-w-full rounded-md border border-black/[0.08] object-contain dark:border-white/[0.1]"
                  />
                </div>
              ) : (
                <p className="py-8 text-center text-xs text-[#787774]">
                  Binary file preview is disabled for safety. Click Download to save locally.
                </p>
              )}
            </div>

            <div className="flex items-center justify-between border-t border-black/[0.07] px-4 py-2 font-mono text-[10.5px] text-[#787774] dark:border-white/[0.08]">
              <span>SHA-256: {previewData.record.sha256.slice(0, 24)}…</span>
              <span>
                Uploaded by {previewData.record.uploadedBy} ({previewData.record.uploaderType})
              </span>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
