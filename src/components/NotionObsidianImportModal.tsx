import React, { useRef, useState } from 'react';
import { CheckCircle2, Database, FileText, FolderGit2, Sparkles, Upload, X } from 'lucide-react';
import type { NotionPage } from '../types/notion';
import { parseImportedDocument, type ImportedPagePayload } from '../lib/notionFeatures';
import {
  buildKotorProjectMigrationBundle,
  planProjectMigration,
  type MigrationDryRunReport,
} from '../lib/activeProjectReadiness';

interface NotionObsidianImportModalProps {
  isOpen: boolean;
  existingPages?: Record<string, NotionPage>;
  onClose: () => void;
  onImportPages: (docs: ImportedPagePayload[]) => string[];
  onApplyMigrationPlan?: (
    report: MigrationDryRunReport
  ) => Promise<{ pageIds: string[]; attachmentsSaved: number }>;
}

const SAMPLE_BUNDLE: Array<{ fileName: string; content: string }> = [
  {
    fileName: 'Q4 Launch Architecture a1b2c3d4e5f60718293a4b5c6d7e8f90.md',
    content: `---
tags: [architecture, migration, obsidian]
---
# Q4 Launch Architecture

> [!tip] Zero-knowledge sync verified across offline SQLite and browser IndexedDB.

## Core Decisions
- Replace cloud lock-in with local-first encrypted CRDT storage
- Connect [[Welcome to Folio]] to our agent workflows
- [ ] Run end-to-end backup verification before cutover
`,
  },
  {
    fileName: 'Notion Sprint Tracker 9f8e7d6c5b4a3210fedcba9876543210.csv',
    content: `Task,Status,Points,Due Date,Done
Migrate Notion docs to Folio,Shipped,5,2026-11-28,true
Enable E2EE recovery key backup,In Progress,8,2026-12-03,false
Wire MCP agent handoff board,Backlog,3,2026-12-09,false`,
  },
];

export function NotionObsidianImportModal({
  isOpen,
  existingPages = {},
  onClose,
  onImportPages,
  onApplyMigrationPlan,
}: NotionObsidianImportModalProps) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [stagedDocs, setStagedDocs] = useState<ImportedPagePayload[]>([]);
  const [stagedMigrationReport, setStagedMigrationReport] =
    useState<MigrationDryRunReport | null>(null);
  const [pasteFileName, setPasteFileName] = useState('Imported Notes a1b2c3d4e5f60718293a4b5c6d7e8f90.md');
  const [pasteContent, setPasteContent] = useState('');
  const [isDragging, setIsDragging] = useState(false);

  if (!isOpen) return null;

  const hlc = `${Date.now()}:0000:imp`;

  const ingestFiles = async (fileList: FileList | File[]) => {
    const files = Array.from(fileList).slice(0, 20);
    const parsed: ImportedPagePayload[] = [];
    for (const file of files) {
      if (file.size > 2_000_000) continue;
      const text = await file.text();
      parsed.push(parseImportedDocument(file.name, text, hlc));
    }
    if (parsed.length > 0) {
      setStagedMigrationReport(null);
      setStagedDocs((prev) => [...prev, ...parsed]);
    }
  };

  const handleParsePaste = () => {
    if (!pasteContent.trim()) return;
    const parsed = parseImportedDocument(
      pasteFileName.trim() || 'Imported Note.md',
      pasteContent,
      hlc
    );
    setStagedMigrationReport(null);
    setStagedDocs((prev) => [...prev, parsed]);
    setPasteContent('');
  };

  const handleLoadSampleBundle = () => {
    const parsed = SAMPLE_BUNDLE.map((item) =>
      parseImportedDocument(item.fileName, item.content, hlc)
    );
    setStagedMigrationReport(null);
    setStagedDocs(parsed);
  };

  const handleStageKotorContinuityPack = () => {
    const bundle = buildKotorProjectMigrationBundle();
    const report = planProjectMigration(existingPages, bundle, hlc);
    setStagedDocs([]);
    setStagedMigrationReport(report);
  };

  const handleConfirmImport = async () => {
    if (stagedMigrationReport && onApplyMigrationPlan) {
      await onApplyMigrationPlan(stagedMigrationReport);
      setStagedMigrationReport(null);
      onClose();
      return;
    }
    if (stagedDocs.length === 0) return;
    onImportPages(stagedDocs);
    setStagedDocs([]);
    onClose();
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 px-4"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-label="Import from Notion or Obsidian"
        data-testid="notion-obsidian-import-modal"
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-2xl overflow-hidden rounded-xl border border-black/[0.1] bg-white shadow-2xl dark:border-white/[0.12] dark:bg-[#222222]"
      >
        <div className="flex items-center justify-between border-b border-black/[0.08] px-5 py-3.5 dark:border-white/[0.08]">
          <div className="flex items-center gap-2">
            <Upload className="h-4 w-4 text-[#2383E2]" />
            <h2 className="text-sm font-semibold text-[#37352F] dark:text-white">
              One-Click Notion &amp; Obsidian Importer
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close importer"
            className="rounded p-1 text-[#787774] hover:bg-black/[0.06] dark:hover:bg-white/[0.08]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="max-h-[75vh] space-y-4 overflow-y-auto p-5">
          {/* Dropzone */}
          <div
            onDragOver={(e) => {
              e.preventDefault();
              setIsDragging(true);
            }}
            onDragLeave={() => setIsDragging(false)}
            onDrop={(e) => {
              e.preventDefault();
              setIsDragging(false);
              if (e.dataTransfer.files?.length) {
                void ingestFiles(e.dataTransfer.files);
              }
            }}
            className={`flex flex-col items-center justify-center rounded-lg border-2 border-dashed px-4 py-6 text-center transition-colors ${
              isDragging
                ? 'border-[#2383E2] bg-[#2383E2]/[0.06]'
                : 'border-black/[0.12] bg-[#FBFBFA] dark:border-white/[0.14] dark:bg-[#1C1C1C]'
            }`}
          >
            <Upload className="h-6 w-6 text-[#787774]" />
            <p className="mt-2 text-xs font-medium text-[#37352F] dark:text-[#E6E5E1]">
              Drop Notion <code className="font-mono">.md</code> / <code className="font-mono">.csv</code> exports or Obsidian vault notes here
            </p>
            <p className="mt-0.5 text-[11px] text-[#787774]">
              Automatically strips Notion 32-char UUIDs, parses YAML frontmatter tags &amp; <code className="font-mono">&gt; [!callout]</code>, and converts CSVs into live E2EE Databases.
            </p>
            <div className="mt-3 flex flex-wrap items-center justify-center gap-2">
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="rounded-md bg-[#37352F] px-3 py-1.5 text-xs font-medium text-white hover:bg-[#262520] dark:bg-[#E6E5E1] dark:text-[#191919]"
              >
                Choose .md / .csv Files
              </button>
              <button
                type="button"
                data-testid="load-sample-import-btn"
                onClick={handleLoadSampleBundle}
                className="inline-flex items-center gap-1.5 rounded-md border border-[#2383E2]/35 bg-[#2383E2]/10 px-3 py-1.5 text-xs font-medium text-[#2383E2] whitespace-nowrap shrink-0 hover:bg-[#2383E2]/15"
              >
                <Sparkles className="h-3.5 w-3.5" />
                Load Notion + Obsidian Sample Bundle
              </button>
              {onApplyMigrationPlan && (
                <button
                  type="button"
                  data-testid="load-kotor-migration-pack-btn"
                  onClick={handleStageKotorContinuityPack}
                  className="inline-flex items-center gap-1.5 rounded-md border border-[#0F7B6C]/35 bg-[#0F7B6C]/10 px-3 py-1.5 text-xs font-medium text-[#0F7B6C] whitespace-nowrap shrink-0 hover:bg-[#0F7B6C]/15 dark:text-[#4DAB9A]"
                >
                  <FolderGit2 className="h-3.5 w-3.5" />
                  Load KotOR Active Project Pack
                </button>
              )}
            </div>
            <input
              ref={fileInputRef}
              type="file"
              accept=".md,.markdown,.csv,.txt"
              multiple
              className="hidden"
              onChange={(e) => {
                if (e.target.files) void ingestFiles(e.target.files);
                e.target.value = '';
              }}
            />
          </div>

          {/* Paste Markdown or CSV directly */}
          <div className="rounded-lg border border-black/[0.08] p-3.5 dark:border-white/[0.09]">
            <div className="mb-2 flex items-center justify-between gap-2">
              <span className="text-xs font-medium text-[#37352F] dark:text-[#E6E5E1]">
                Or paste Markdown / CSV directly
              </span>
              <input
                type="text"
                value={pasteFileName}
                onChange={(e) => setPasteFileName(e.target.value)}
                aria-label="Filename hint (.md or .csv)"
                className="h-7 w-64 rounded border border-black/[0.1] bg-transparent px-2 font-mono text-[11px] text-[#5C5A54] outline-none dark:border-white/[0.12] dark:text-[#A3A29E]"
              />
            </div>
            <textarea
              value={pasteContent}
              onChange={(e) => setPasteContent(e.target.value)}
              rows={3}
              placeholder="Paste Notion Markdown, Obsidian note with --- tags: [...] ---, or CSV rows..."
              className="w-full rounded-md border border-black/[0.09] bg-[#FAFAFA] p-2.5 font-mono text-xs text-[#37352F] outline-none focus:border-[#2383E2] dark:border-white/[0.1] dark:bg-[#1B1B1B] dark:text-[#E6E5E1]"
            />
            <div className="mt-2 flex justify-end">
              <button
                type="button"
                disabled={!pasteContent.trim()}
                onClick={handleParsePaste}
                className="rounded-md border border-black/[0.1] px-2.5 py-1 text-xs font-medium text-[#37352F] hover:bg-black/[0.04] disabled:opacity-40 dark:border-white/[0.12] dark:text-[#E6E5E1]"
              >
                Stage Pasted Document
              </button>
            </div>
          </div>

          {/* Staged Active-Project Migration Dry-Run Report */}
          {stagedMigrationReport && (
            <div
              data-testid="staged-migration-report"
              className="space-y-2.5 rounded-lg border border-[#0F7B6C]/30 bg-[#0F7B6C]/[0.05] p-3.5"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="flex items-center gap-1.5 text-xs font-semibold text-[#0F7B6C] dark:text-[#4DAB9A]">
                  <CheckCircle2 className="h-3.5 w-3.5" />
                  Dry-Run Continuity Report · {stagedMigrationReport.plannedPages.length} project artifacts
                </span>
                <button
                  type="button"
                  onClick={() => setStagedMigrationReport(null)}
                  className="text-[11px] text-[#787774] hover:text-[#37352F] dark:hover:text-white"
                >
                  Clear
                </button>
              </div>
              <div className="flex flex-wrap items-center gap-2 font-mono text-[11px] tabular-nums text-[#5A5852] dark:text-[#B4B3AE]">
                <span>Create: {stagedMigrationReport.createCount}</span>
                <span aria-hidden="true">·</span>
                <span>Idempotent update: {stagedMigrationReport.updateCount}</span>
                <span aria-hidden="true">·</span>
                <span>Duplicates: {stagedMigrationReport.duplicateCount}</span>
                <span aria-hidden="true">·</span>
                <span>Hierarchy edges: {stagedMigrationReport.preservedHierarchyLinks}</span>
                <span aria-hidden="true">·</span>
                <span>Remapped links: {stagedMigrationReport.remappedWikiLinksCount}</span>
                <span aria-hidden="true">·</span>
                <span>
                  Attachments SHA-256 verified: {stagedMigrationReport.verifiedAttachmentsCount}/
                  {stagedMigrationReport.verifiedAttachments.length}
                </span>
              </div>
              <div className="space-y-1.5">
                {stagedMigrationReport.plannedPages.map((p) => (
                  <div
                    key={p.targetPageId}
                    className="flex items-center justify-between gap-3 rounded-md border border-black/[0.07] bg-white px-3 py-2 text-xs dark:border-white/[0.08] dark:bg-[#252525]"
                  >
                    <span className="truncate font-medium text-[#37352F] dark:text-white">
                      {p.icon} {p.title}
                    </span>
                    <span className="shrink-0 font-mono text-[10.5px] tabular-nums text-[#787774]">
                      {p.action.toUpperCase()} ·{' '}
                      {p.resolvedParentPageId ? `child of ${p.resolvedParentPageId}` : 'root project'}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Staged Preview */}
          {stagedDocs.length > 0 && (
            <div
              data-testid="staged-import-list"
              className="space-y-2 rounded-lg border border-emerald-600/25 bg-emerald-500/[0.04] p-3.5"
            >
              <div className="flex items-center justify-between">
                <span className="flex items-center gap-1.5 text-xs font-semibold text-emerald-700 dark:text-emerald-300">
                  <CheckCircle2 className="h-3.5 w-3.5" />
                  Ready to encrypt &amp; import ({stagedDocs.length})
                </span>
                <button
                  type="button"
                  onClick={() => setStagedDocs([])}
                  className="text-[11px] text-[#787774] hover:text-[#37352F] dark:hover:text-white"
                >
                  Clear all
                </button>
              </div>
              <div className="space-y-1.5">
                {stagedDocs.map((doc, idx) => (
                  <div
                    key={`${doc.title}-${idx}`}
                    className="flex items-center justify-between gap-3 rounded-md border border-black/[0.07] bg-white px-3 py-2 text-xs dark:border-white/[0.08] dark:bg-[#252525]"
                  >
                    <div className="flex min-w-0 items-center gap-2">
                      {doc.pageType === 'database' ? (
                        <Database className="h-3.5 w-3.5 shrink-0 text-[#0F7B6C]" />
                      ) : (
                        <FileText className="h-3.5 w-3.5 shrink-0 text-[#2383E2]" />
                      )}
                      <span className="truncate font-medium text-[#37352F] dark:text-white">
                        {doc.icon} {doc.title}
                      </span>
                    </div>
                    <div className="flex shrink-0 items-center gap-2 font-mono text-[10.5px] text-[#787774]">
                      {doc.database
                        ? `${Object.keys(doc.database.rows).length} rows · ${doc.database.properties.length} cols`
                        : `${doc.blocks.length} blocks`}
                      {doc.tags.length > 0 && ` · #${doc.tags.join(' #')}`}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>

        <div className="flex items-center justify-between border-t border-black/[0.08] bg-[#FBFBFA] px-5 py-3 dark:border-white/[0.08] dark:bg-[#1D1D1D]">
          <span className="text-[11px] text-[#787774]">
            100% client-side parsing — imported pages are AES-256-GCM encrypted before syncing.
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="rounded-md px-3 py-1.5 text-xs text-[#787774] hover:bg-black/[0.05] dark:hover:bg-white/[0.07]"
            >
              Cancel
            </button>
            <button
              type="button"
              data-testid="confirm-import-btn"
              disabled={stagedDocs.length === 0 && !stagedMigrationReport}
              onClick={() => void handleConfirmImport()}
              className="rounded-md bg-[#2383E2] px-3.5 py-1.5 text-xs font-medium text-white hover:bg-[#1A73CC] disabled:opacity-40"
            >
              {stagedMigrationReport
                ? `Import Project Pack (${stagedMigrationReport.plannedPages.length})`
                : `Import ${stagedDocs.length > 0 ? `(${stagedDocs.length})` : ''} into Vault`}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
