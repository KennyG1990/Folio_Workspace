import React, { useEffect, useRef, useState } from 'react';
import {
  ArrowDown,
  ArrowDownToLine,
  ArrowUp,
  ArrowUpToLine,
  Bold,
  ChevronDown,
  Code,
  FolderInput,
  Italic,
  Palette,
  Strikethrough,
  Trash2,
  X,
} from 'lucide-react';
import type { BlockType, NotionPage } from '../types/notion';
import {
  BLOCK_COLOR_OPTIONS,
  type BatchMoveTarget,
  type BatchStyleAction,
} from '../lib/blockSelection';

interface BlockSelectionToolbarProps {
  selectedCount: number;
  canMoveUp: boolean;
  canMoveDown: boolean;
  otherPages: NotionPage[];
  onApplyStyle: (action: BatchStyleAction) => void;
  onMove: (target: BatchMoveTarget) => void;
  onMoveToPage: (targetPageId: string) => void;
  onDelete: () => void;
  onClear: () => void;
}

const TURN_INTO_OPTIONS: { type: BlockType; label: string }[] = [
  { type: 'paragraph', label: 'Text' },
  { type: 'heading1', label: 'Heading 1' },
  { type: 'heading2', label: 'Heading 2' },
  { type: 'heading3', label: 'Heading 3' },
  { type: 'todo', label: 'To-do list' },
  { type: 'bulleted_list', label: 'Bulleted list' },
  { type: 'numbered_list', label: 'Numbered list' },
  { type: 'callout', label: 'Callout' },
  { type: 'quote', label: 'Quote' },
  { type: 'code', label: 'Code block' },
];

export function BlockSelectionToolbar({
  selectedCount,
  canMoveUp,
  canMoveDown,
  otherPages,
  onApplyStyle,
  onMove,
  onMoveToPage,
  onDelete,
  onClear,
}: BlockSelectionToolbarProps) {
  const [openMenu, setOpenMenu] = useState<'style' | 'move' | null>(null);
  const toolbarRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (selectedCount === 0) {
      setOpenMenu(null);
    }
  }, [selectedCount]);

  useEffect(() => {
    const onPointerDown = (e: MouseEvent) => {
      if (toolbarRef.current && !toolbarRef.current.contains(e.target as Node)) {
        setOpenMenu(null);
      }
    };
    document.addEventListener('mousedown', onPointerDown);
    return () => document.removeEventListener('mousedown', onPointerDown);
  }, []);

  if (selectedCount === 0) return null;

  return (
    <div
      ref={toolbarRef}
      role="toolbar"
      aria-label="Selected blocks batch actions"
      data-testid="block-selection-toolbar"
      onMouseDown={(e) => e.stopPropagation()}
      className="fixed bottom-6 left-1/2 z-40 flex -translate-x-1/2 items-center gap-1 rounded-xl border border-black/[0.12] bg-white/95 px-2.5 py-1.5 shadow-xl backdrop-blur-sm dark:border-white/[0.14] dark:bg-[#232323]/95"
    >
      {/* Selected Count */}
      <div
        data-testid="selected-blocks-count"
        className="flex items-center gap-2 pr-2 text-xs font-semibold tabular-nums text-[#37352F] whitespace-nowrap shrink-0 dark:text-[#ECEBE8]"
      >
        <span className="flex h-5 min-w-5 items-center justify-center rounded bg-[#2383E2] px-1.5 text-[11px] font-semibold text-white">
          {selectedCount}
        </span>
        <span>{selectedCount === 1 ? 'block selected' : 'blocks selected'}</span>
      </div>

      <span className="h-4 w-px bg-black/[0.1] dark:bg-white/[0.12]" />

      {/* Style & Turn Into Popover */}
      <div className="relative">
        <button
          type="button"
          data-testid="batch-style-btn"
          aria-expanded={openMenu === 'style'}
          onClick={() => setOpenMenu((m) => (m === 'style' ? null : 'style'))}
          className={`flex items-center gap-1.5 rounded-md px-2.5 py-1.5 text-xs font-medium whitespace-nowrap shrink-0 transition-colors ${
            openMenu === 'style'
              ? 'bg-black/[0.08] text-[#37352F] dark:bg-white/[0.12] dark:text-white'
              : 'text-[#37352F] hover:bg-black/[0.06] dark:text-[#E6E5E1] dark:hover:bg-white/[0.08]'
          }`}
        >
          <Palette className="h-3.5 w-3.5 text-[#787774]" />
          <span>Style</span>
          <ChevronDown className="h-3 w-3 text-[#9B9A97]" />
        </button>

        {openMenu === 'style' && (
          <div
            role="menu"
            aria-label="Batch style options"
            data-testid="batch-style-menu"
            className="absolute bottom-full left-0 mb-2 w-72 rounded-xl border border-black/[0.12] bg-white p-3 shadow-2xl dark:border-white/[0.14] dark:bg-[#252525]"
          >
            {/* Inline Markdown Format Row */}
            <div className="mb-2 text-[11px] font-medium text-[#787774]">
              Inline formatting
            </div>
            <div className="mb-3 grid grid-cols-4 gap-1">
              <button
                type="button"
                data-testid="batch-inline-bold"
                onClick={() => onApplyStyle({ kind: 'inline_format', format: 'bold' })}
                className="flex items-center justify-center gap-1 rounded-md border border-black/[0.08] py-1.5 text-xs font-medium text-[#37352F] hover:bg-black/[0.05] dark:border-white/[0.1] dark:text-[#E6E5E1] dark:hover:bg-white/[0.08]"
              >
                <Bold className="h-3.5 w-3.5" />
                <span>Bold</span>
              </button>
              <button
                type="button"
                data-testid="batch-inline-italic"
                onClick={() => onApplyStyle({ kind: 'inline_format', format: 'italic' })}
                className="flex items-center justify-center gap-1 rounded-md border border-black/[0.08] py-1.5 text-xs font-medium text-[#37352F] hover:bg-black/[0.05] dark:border-white/[0.1] dark:text-[#E6E5E1] dark:hover:bg-white/[0.08]"
              >
                <Italic className="h-3.5 w-3.5" />
                <span>Italic</span>
              </button>
              <button
                type="button"
                data-testid="batch-inline-strike"
                onClick={() => onApplyStyle({ kind: 'inline_format', format: 'strike' })}
                className="flex items-center justify-center gap-1 rounded-md border border-black/[0.08] py-1.5 text-xs font-medium text-[#37352F] hover:bg-black/[0.05] dark:border-white/[0.1] dark:text-[#E6E5E1] dark:hover:bg-white/[0.08]"
              >
                <Strikethrough className="h-3.5 w-3.5" />
                <span>Strike</span>
              </button>
              <button
                type="button"
                data-testid="batch-inline-code"
                onClick={() => onApplyStyle({ kind: 'inline_format', format: 'code' })}
                className="flex items-center justify-center gap-1 rounded-md border border-black/[0.08] py-1.5 text-xs font-medium text-[#37352F] hover:bg-black/[0.05] dark:border-white/[0.1] dark:text-[#E6E5E1] dark:hover:bg-white/[0.08]"
              >
                <Code className="h-3.5 w-3.5" />
                <span>Code</span>
              </button>
            </div>

            {/* Background Tint Swatches */}
            <div className="mb-2 text-[11px] font-medium text-[#787774]">
              Block highlight
            </div>
            <div className="mb-3 grid grid-cols-3 gap-1">
              {BLOCK_COLOR_OPTIONS.map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  data-testid={`batch-color-${opt.id}`}
                  onClick={() => onApplyStyle({ kind: 'bg_color', color: opt.id })}
                  className="flex items-center gap-1.5 rounded-md border border-black/[0.07] px-2 py-1 text-left text-[11.5px] text-[#37352F] hover:bg-black/[0.04] dark:border-white/[0.09] dark:text-[#E6E5E1] dark:hover:bg-white/[0.06]"
                >
                  <span
                    className={`h-3.5 w-3.5 shrink-0 rounded-sm border ${opt.swatchClass}`}
                  />
                  <span className="truncate">{opt.label}</span>
                </button>
              ))}
            </div>

            {/* Turn Into Block Type */}
            <div className="mb-2 text-[11px] font-medium text-[#787774]">
              Turn selected into
            </div>
            <div className="grid grid-cols-2 gap-1">
              {TURN_INTO_OPTIONS.map((opt) => (
                <button
                  key={opt.type}
                  type="button"
                  data-testid={`batch-turn-${opt.type}`}
                  onClick={() => {
                    onApplyStyle({ kind: 'turn_into', blockType: opt.type });
                    setOpenMenu(null);
                  }}
                  className="rounded-md px-2 py-1 text-left text-xs text-[#37352F] hover:bg-black/[0.06] dark:text-[#E6E5E1] dark:hover:bg-white/[0.08]"
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>
        )}
      </div>

      {/* Quick Move Up / Down */}
      <button
        type="button"
        data-testid="batch-move-up-btn"
        disabled={!canMoveUp}
        onClick={() => onMove({ kind: 'up' })}
        aria-label="Move selected blocks up"
        title="Move up (Alt+Up)"
        className="flex h-7 w-7 items-center justify-center rounded-md text-[#37352F] transition-colors hover:bg-black/[0.06] disabled:opacity-35 dark:text-[#E6E5E1] dark:hover:bg-white/[0.08]"
      >
        <ArrowUp className="h-3.5 w-3.5" />
      </button>
      <button
        type="button"
        data-testid="batch-move-down-btn"
        disabled={!canMoveDown}
        onClick={() => onMove({ kind: 'down' })}
        aria-label="Move selected blocks down"
        title="Move down (Alt+Down)"
        className="flex h-7 w-7 items-center justify-center rounded-md text-[#37352F] transition-colors hover:bg-black/[0.06] disabled:opacity-35 dark:text-[#E6E5E1] dark:hover:bg-white/[0.08]"
      >
        <ArrowDown className="h-3.5 w-3.5" />
      </button>

      {/* Move To Menu (Top / Bottom / Another Page) */}
      <div className="relative">
        <button
          type="button"
          data-testid="batch-move-menu-btn"
          aria-expanded={openMenu === 'move'}
          onClick={() => setOpenMenu((m) => (m === 'move' ? null : 'move'))}
          className={`flex items-center gap-1.5 rounded-md px-2.5 py-1.5 text-xs font-medium whitespace-nowrap shrink-0 transition-colors ${
            openMenu === 'move'
              ? 'bg-black/[0.08] text-[#37352F] dark:bg-white/[0.12] dark:text-white'
              : 'text-[#37352F] hover:bg-black/[0.06] dark:text-[#E6E5E1] dark:hover:bg-white/[0.08]'
          }`}
        >
          <FolderInput className="h-3.5 w-3.5 text-[#787774]" />
          <span>Move</span>
          <ChevronDown className="h-3 w-3 text-[#9B9A97]" />
        </button>

        {openMenu === 'move' && (
          <div
            role="menu"
            aria-label="Move selected blocks"
            data-testid="batch-move-menu"
            className="absolute bottom-full right-0 mb-2 w-60 rounded-xl border border-black/[0.12] bg-white p-1.5 shadow-2xl dark:border-white/[0.14] dark:bg-[#252525]"
          >
            <div className="px-2 py-1 text-[11px] font-medium text-[#787774]">
              On this page
            </div>
            <button
              type="button"
              disabled={!canMoveUp}
              onClick={() => {
                onMove({ kind: 'top' });
                setOpenMenu(null);
              }}
              className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-xs text-[#37352F] hover:bg-black/[0.05] disabled:opacity-40 dark:text-[#E6E5E1] dark:hover:bg-white/[0.07]"
            >
              <ArrowUpToLine className="h-3.5 w-3.5 text-[#787774]" />
              Move to top of page
            </button>
            <button
              type="button"
              disabled={!canMoveDown}
              onClick={() => {
                onMove({ kind: 'bottom' });
                setOpenMenu(null);
              }}
              className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-xs text-[#37352F] hover:bg-black/[0.05] disabled:opacity-40 dark:text-[#E6E5E1] dark:hover:bg-white/[0.07]"
            >
              <ArrowDownToLine className="h-3.5 w-3.5 text-[#787774]" />
              Move to bottom of page
            </button>

            {otherPages.length > 0 && (
              <>
                <div className="my-1 border-t border-black/[0.07] dark:border-white/[0.08]" />
                <div className="px-2 py-1 text-[11px] font-medium text-[#787774]">
                  Move to another page
                </div>
                <div className="max-h-44 overflow-y-auto">
                  {otherPages.map((pg) => (
                    <button
                      key={pg.id}
                      type="button"
                      onClick={() => {
                        onMoveToPage(pg.id);
                        setOpenMenu(null);
                      }}
                      className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-xs text-[#37352F] hover:bg-black/[0.05] dark:text-[#E6E5E1] dark:hover:bg-white/[0.07]"
                    >
                      <span className="shrink-0 text-sm leading-none">{pg.icon}</span>
                      <span className="truncate">{pg.title || 'Untitled'}</span>
                    </button>
                  ))}
                </div>
              </>
            )}
          </div>
        )}
      </div>

      <span className="h-4 w-px bg-black/[0.1] dark:bg-white/[0.12]" />

      {/* Delete Selected */}
      <button
        type="button"
        data-testid="batch-delete-btn"
        onClick={onDelete}
        className="flex items-center gap-1.5 rounded-md px-2.5 py-1.5 text-xs font-medium text-red-600 whitespace-nowrap shrink-0 transition-colors hover:bg-red-50 dark:text-red-400 dark:hover:bg-red-950/40"
      >
        <Trash2 className="h-3.5 w-3.5" />
        <span>Delete</span>
      </button>

      {/* Clear Selection */}
      <button
        type="button"
        data-testid="batch-clear-btn"
        onClick={onClear}
        aria-label="Clear block selection"
        title="Clear selection (Esc)"
        className="flex h-7 w-7 items-center justify-center rounded-md text-[#787774] transition-colors hover:bg-black/[0.06] hover:text-[#37352F] dark:hover:bg-white/[0.08] dark:hover:text-white"
      >
        <X className="h-3.5 w-3.5" />
      </button>
    </div>
  );
}
