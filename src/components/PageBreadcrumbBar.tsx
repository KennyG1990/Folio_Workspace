import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowUpLeft,
  ChevronRight,
  FileText,
  FolderKanban,
  Home,
  MoreHorizontal,
  Network,
  Table2,
} from 'lucide-react';
import type { NotionPage } from '../types/notion';
import {
  buildPageBreadcrumbHierarchy,
  collapseBreadcrumbSegments,
  type BreadcrumbSegment,
} from '../lib/friendlyUi';

interface PageBreadcrumbBarProps {
  page: NotionPage;
  pages: Record<string, NotionPage>;
  onSelectHome: () => void;
  onSelectProjects: () => void;
  onSelectPage: (pageId: string) => void;
  onSetCanvasMode?: (mode: 'document' | 'canvas') => void;
}

/**
 * Subtle macOS Finder-inspired Path Bar rendered directly below TopBar when
 * viewing any page or database, showing the live page hierarchy and enabling
 * 1-click jumps to any parent page plus instant Document <-> Edgeless Mind Map switching.
 */
export function PageBreadcrumbBar({
  page,
  pages,
  onSelectHome,
  onSelectProjects,
  onSelectPage,
  onSetCanvasMode,
}: PageBreadcrumbBarProps) {
  const [overflowOpen, setOverflowOpen] = useState(false);
  const overflowRef = useRef<HTMLLIElement | null>(null);

  const hierarchy = useMemo(
    () => buildPageBreadcrumbHierarchy(page, pages),
    [page, pages]
  );

  const layout = useMemo(
    () => collapseBreadcrumbSegments(hierarchy.segments, 4),
    [hierarchy.segments]
  );

  useEffect(() => {
    setOverflowOpen(false);
  }, [page.id]);

  useEffect(() => {
    if (!overflowOpen) return;
    const onPointerDown = (e: MouseEvent) => {
      if (overflowRef.current && !overflowRef.current.contains(e.target as Node)) {
        setOverflowOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOverflowOpen(false);
    };
    window.addEventListener('mousedown', onPointerDown);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('mousedown', onPointerDown);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [overflowOpen]);

  if (hierarchy.segments.length === 0) return null;

  const activateSegment = (seg: BreadcrumbSegment) => {
    setOverflowOpen(false);
    if (seg.kind === 'home') {
      onSelectHome();
      return;
    }
    if (seg.kind === 'projects') {
      onSelectProjects();
      return;
    }
    if (seg.pageId && !seg.isCurrent) {
      onSelectPage(seg.pageId);
    }
  };

  const renderSegmentItem = (seg: BreadcrumbSegment) => {
    if (seg.isCurrent) {
      return (
        <span
          aria-current="page"
          data-testid="breadcrumb-current-page"
          title={seg.title}
          className="inline-flex max-w-[240px] items-center gap-1.5 truncate rounded-lg px-2 py-0.5 font-medium text-[#2F2E2B] dark:text-[#ECEBE8]"
        >
          {seg.icon && (
            <span aria-hidden="true" className="shrink-0 text-[12px] leading-none opacity-90">
              {seg.icon}
            </span>
          )}
          <span className="truncate">{seg.title}</span>
        </span>
      );
    }

    return (
      <button
        type="button"
        data-testid={
          seg.kind === 'home'
            ? 'breadcrumb-root-home'
            : seg.kind === 'projects'
              ? 'breadcrumb-root-projects'
              : `breadcrumb-parent-${seg.pageId}`
        }
        title={`Jump to ${seg.title}`}
        onClick={() => activateSegment(seg)}
        className="inline-flex max-w-[190px] items-center gap-1.5 truncate rounded-lg px-2 py-0.5 text-[#757470] whitespace-nowrap shrink-0 transition-colors hover:bg-black/[0.05] hover:text-[#2F2E2B] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#2383E2]/45 dark:text-[#9B9A97] dark:hover:bg-white/[0.07] dark:hover:text-[#F1F1EF]"
      >
        {seg.kind === 'home' ? (
          <Home className="h-3 w-3 shrink-0 opacity-80" />
        ) : seg.kind === 'projects' ? (
          <FolderKanban className="h-3 w-3 shrink-0 opacity-80" />
        ) : seg.icon ? (
          <span aria-hidden="true" className="shrink-0 text-[12px] leading-none opacity-85">
            {seg.icon}
          </span>
        ) : null}
        <span className="truncate">{seg.title}</span>
      </button>
    );
  };

  return (
    <nav
      aria-label="Page hierarchy"
      data-testid="macos-breadcrumb-bar"
      className="folio-aero-pathbar flex h-8 shrink-0 items-center justify-between gap-3 border-b border-black/[0.05] bg-[#FBFBFA]/90 px-3.5 text-[12px] backdrop-blur-xs dark:border-white/[0.06] dark:bg-[#1C1C1B]/90"
    >
      <ol className="flex min-w-0 flex-1 items-center gap-0.5 overflow-x-auto sm:overflow-visible">
        {layout.leading.map((seg, idx) => (
          <li key={seg.id} className="flex min-w-0 items-center gap-0.5">
            {idx > 0 && (
              <ChevronRight
                aria-hidden="true"
                className="h-3 w-3 shrink-0 text-[#B4B3AE] dark:text-[#5E5D59]"
              />
            )}
            {renderSegmentItem(seg)}
          </li>
        ))}

        {layout.collapsedMiddle.length > 0 && (
          <li ref={overflowRef} className="relative flex items-center gap-0.5 shrink-0">
            <ChevronRight
              aria-hidden="true"
              className="h-3 w-3 shrink-0 text-[#B4B3AE] dark:text-[#5E5D59]"
            />
            <button
              type="button"
              data-testid="breadcrumb-overflow-btn"
              aria-label={`Show ${layout.collapsedMiddle.length} intermediate parent pages`}
              aria-expanded={overflowOpen}
              onClick={() => setOverflowOpen((v) => !v)}
              className="inline-flex h-5.5 items-center justify-center rounded-md px-1.5 text-[#757470] transition-colors hover:bg-black/[0.05] hover:text-[#2F2E2B] dark:text-[#9B9A97] dark:hover:bg-white/[0.08] dark:hover:text-[#F1F1EF]"
            >
              <MoreHorizontal className="h-3.5 w-3.5" />
            </button>

            {overflowOpen && (
              <div
                role="menu"
                aria-label="Parent pages"
                data-testid="breadcrumb-overflow-menu"
                className="absolute left-2 top-7 z-40 w-56 rounded-xl border border-black/[0.08] bg-white p-1.5 shadow-xl dark:border-white/[0.11] dark:bg-[#252524]"
              >
                <div className="px-2 py-1 text-[10.5px] font-medium text-[#787774] dark:text-[#9B9A97]">
                  Jump to parent
                </div>
                {layout.collapsedMiddle.map((mid) => (
                  <button
                    key={mid.id}
                    type="button"
                    role="menuitem"
                    onClick={() => activateSegment(mid)}
                    className="flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left text-[12px] text-[#2F2E2B] transition-colors hover:bg-black/[0.05] dark:text-[#E6E5E1] dark:hover:bg-white/[0.07]"
                  >
                    {mid.kind === 'projects' ? (
                      <FolderKanban className="h-3.5 w-3.5 shrink-0 text-[#787774]" />
                    ) : (
                      <span className="shrink-0 text-[12.5px] leading-none">
                        {mid.icon || '📄'}
                      </span>
                    )}
                    <span className="truncate">{mid.title}</span>
                  </button>
                ))}
              </div>
            )}
          </li>
        )}

        {layout.trailing.map((seg) => (
          <li key={seg.id} className="flex min-w-0 items-center gap-0.5">
            <ChevronRight
              aria-hidden="true"
              className="h-3 w-3 shrink-0 text-[#B4B3AE] dark:text-[#5E5D59]"
            />
            {renderSegmentItem(seg)}
          </li>
        ))}
      </ol>

      <div className="flex shrink-0 items-center gap-2">
        {hierarchy.parentPageSegment?.pageId && (
          <button
            type="button"
            data-testid="breadcrumb-up-parent-btn"
            onClick={() => onSelectPage(hierarchy.parentPageSegment!.pageId!)}
            title={`Up to ${hierarchy.parentPageSegment.title}`}
            className="hidden md:inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[11.5px] font-medium text-[#757470] whitespace-nowrap shrink-0 transition-colors hover:bg-black/[0.05] hover:text-[#2F2E2B] dark:text-[#9B9A97] dark:hover:bg-white/[0.07] dark:hover:text-[#F1F1EF]"
          >
            <ArrowUpLeft className="h-3 w-3 shrink-0 opacity-80" />
            <span className="max-w-[140px] truncate">Up to {hierarchy.parentPageSegment.title}</span>
          </button>
        )}

        {onSetCanvasMode && (
          <div
            role="tablist"
            aria-label="Page modality"
            data-testid="breadcrumb-modality-switch"
            className="flex items-center rounded-lg bg-black/[0.05] p-0.5 dark:bg-white/[0.08]"
          >
            <button
              type="button"
              role="tab"
              data-testid="breadcrumb-mode-doc"
              aria-selected={page.canvasMode !== 'canvas'}
              onClick={() => onSetCanvasMode('document')}
              className={`inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[11px] font-medium whitespace-nowrap shrink-0 transition-colors ${
                page.canvasMode !== 'canvas'
                  ? 'bg-white text-[#2F2E2B] shadow-2xs dark:bg-[#2E2E2C] dark:text-white'
                  : 'text-[#757470] hover:text-[#2F2E2B] dark:text-[#9B9A97] dark:hover:text-white'
              }`}
            >
              {page.database ? (
                <Table2 className="h-3 w-3 shrink-0" />
              ) : (
                <FileText className="h-3 w-3 shrink-0" />
              )}
              <span>{page.database ? 'Table' : 'Document'}</span>
            </button>
            <button
              type="button"
              role="tab"
              data-testid="breadcrumb-mode-edgeless"
              aria-selected={page.canvasMode === 'canvas'}
              onClick={() => onSetCanvasMode('canvas')}
              className={`inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[11px] font-medium whitespace-nowrap shrink-0 transition-colors ${
                page.canvasMode === 'canvas'
                  ? 'bg-white text-[#2383E2] shadow-2xs dark:bg-[#2E2E2C] dark:text-[#7EB9F0]'
                  : 'text-[#757470] hover:text-[#2F2E2B] dark:text-[#9B9A97] dark:hover:text-white'
              }`}
            >
              <Network className="h-3 w-3 shrink-0" />
              <span>Edgeless</span>
            </button>
          </div>
        )}
      </div>
    </nav>
  );
}
