import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { GripVertical, MoreHorizontal, Plus, Trash2, X } from 'lucide-react';
import type { CategoryColorKey } from '../types/notion';
import {
  CATEGORY_COLOR_ORDER,
  CATEGORY_COLOR_THEMES,
  commitCategoryOption,
  filterAndSuggestCategoryOptions,
  resolveCategoryColorKey,
} from '../lib/notionOverhaul';

interface CategorySelectPopoverProps {
  value: string;
  options: string[];
  optionColors?: Record<string, CategoryColorKey>;
  readOnly?: boolean;
  ariaLabel: string;
  placeholder?: string;
  testIdPrefix?: string;
  onChange: (nextValue: string) => void;
  onUpdateOptions?: (
    nextOptions: string[],
    nextColors: Record<string, CategoryColorKey>
  ) => void;
}

export function CategorySelectPopover({
  value,
  options,
  optionColors,
  readOnly = false,
  ariaLabel,
  placeholder = 'Empty',
  testIdPrefix = 'category-select',
  onChange,
  onUpdateOptions,
}: CategorySelectPopoverProps) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [optionMenuFor, setOptionMenuFor] = useState<string | null>(null);
  const [coords, setCoords] = useState<{ top: number; left: number }>({ top: 0, left: 0 });

  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const popoverRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);

  const normalizedOptions = useMemo(() => {
    const base = options.length > 0 ? [...options] : [];
    if (value && !base.some((o) => o === value)) {
      base.push(value);
    }
    return base;
  }, [options, value]);

  const { filtered, canCreate, trimmedQuery } = useMemo(
    () => filterAndSuggestCategoryOptions(normalizedOptions, query),
    [normalizedOptions, query]
  );

  const updatePosition = useCallback(() => {
    const btn = triggerRef.current;
    if (!btn || typeof window === 'undefined') return;
    const rect = btn.getBoundingClientRect();
    const menuWidth = 264;
    const estimatedHeight = 320;
    let left = rect.left;
    if (left + menuWidth > window.innerWidth - 12) {
      left = Math.max(12, window.innerWidth - menuWidth - 12);
    }
    let top = rect.bottom + 4;
    if (top + estimatedHeight > window.innerHeight - 12 && rect.top > estimatedHeight) {
      top = Math.max(12, rect.top - estimatedHeight - 4);
    }
    setCoords({ top, left });
  }, []);

  useLayoutEffect(() => {
    if (!open) return;
    updatePosition();
  }, [open, updatePosition]);

  useEffect(() => {
    if (!open) return;
    const focusTimer = window.setTimeout(() => {
      inputRef.current?.focus();
    }, 10);
    const onPointerDown = (e: MouseEvent) => {
      const target = e.target as Node;
      if (
        triggerRef.current?.contains(target) ||
        popoverRef.current?.contains(target)
      ) {
        return;
      }
      setOpen(false);
      setOptionMenuFor(null);
      setQuery('');
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setOpen(false);
        setOptionMenuFor(null);
        setQuery('');
      }
    };
    const onScrollOrResize = () => updatePosition();

    document.addEventListener('mousedown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    window.addEventListener('resize', onScrollOrResize);
    window.addEventListener('scroll', onScrollOrResize, true);
    return () => {
      window.clearTimeout(focusTimer);
      document.removeEventListener('mousedown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('resize', onScrollOrResize);
      window.removeEventListener('scroll', onScrollOrResize, true);
    };
  }, [open, updatePosition]);

  const activeColorKey = value ? resolveCategoryColorKey(value, optionColors) : 'gray';
  const activeChipCls = CATEGORY_COLOR_THEMES[activeColorKey].chipClass;

  const handleSelectExisting = (opt: string) => {
    onChange(opt);
    setQuery('');
    setOptionMenuFor(null);
    setOpen(false);
  };

  const handleCreateOption = () => {
    if (!trimmedQuery) return;
    const res = commitCategoryOption(normalizedOptions, optionColors, trimmedQuery);
    if (!res.option) return;
    if (res.created && onUpdateOptions) {
      onUpdateOptions(res.options, res.optionColors);
    }
    onChange(res.option);
    setQuery('');
    setOptionMenuFor(null);
    setOpen(false);
  };

  const handleRecolorOption = (opt: string, color: CategoryColorKey) => {
    if (!onUpdateOptions) return;
    const nextColors: Record<string, CategoryColorKey> = {
      ...(optionColors ?? {}),
      [opt]: color,
    };
    onUpdateOptions(normalizedOptions, nextColors);
    setOptionMenuFor(null);
  };

  const handleDeleteOption = (opt: string) => {
    if (!onUpdateOptions) return;
    const nextOpts = normalizedOptions.filter((o) => o !== opt);
    const nextColors = { ...(optionColors ?? {}) };
    delete nextColors[opt];
    onUpdateOptions(nextOpts, nextColors);
    if (value === opt) {
      onChange('');
    }
    setOptionMenuFor(null);
  };

  if (readOnly) {
    if (!value) {
      return <span className="text-[12px] text-[#787774] dark:text-[#7F7E7A]">—</span>;
    }
    return (
      <span
        className={`inline-flex max-w-full items-center truncate rounded-[4px] px-1.5 py-0.5 text-[12px] font-medium leading-tight ${activeChipCls}`}
      >
        {value}
      </span>
    );
  }

  const popoverNode =
    open && typeof document !== 'undefined'
      ? createPortal(
          <div
            ref={popoverRef}
            role="dialog"
            aria-label={`${ariaLabel} options`}
            data-testid={`${testIdPrefix}-popover`}
            style={{ top: `${coords.top}px`, left: `${coords.left}px` }}
            className="fixed z-[90] w-[264px] overflow-hidden rounded-lg border border-black/[0.1] bg-[#FFFFFF] shadow-2xl dark:border-white/[0.11] dark:bg-[#252525]"
          >
            {/* Top Input Bar with Current Selected Chip */}
            <div className="flex flex-wrap items-center gap-1.5 border-b border-black/[0.08] bg-[#F7F7F5] px-2.5 py-2 dark:border-white/[0.08] dark:bg-[#2C2C2B]">
              {value && (
                <span
                  className={`inline-flex max-w-[205px] items-center gap-1 rounded-[4px] px-1.5 py-0.5 text-[12px] font-medium leading-tight ${activeChipCls}`}
                >
                  <span className="truncate">{value}</span>
                  <button
                    type="button"
                    aria-label={`Remove ${value}`}
                    onClick={(e) => {
                      e.stopPropagation();
                      onChange('');
                    }}
                    className="rounded p-0.5 opacity-75 hover:bg-black/10 hover:opacity-100 dark:hover:bg-white/15"
                  >
                    <X className="h-3 w-3" />
                  </button>
                </span>
              )}
              <input
                ref={inputRef}
                type="text"
                data-testid={`${testIdPrefix}-input`}
                aria-label="Search or create category option"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    if (canCreate) {
                      handleCreateOption();
                    } else if (filtered[0]) {
                      handleSelectExisting(filtered[0]);
                    }
                  }
                }}
                placeholder={value ? 'Search or create...' : 'Select an option or create one'}
                className="min-w-[84px] flex-1 bg-transparent text-[12.5px] text-[#37352F] outline-none placeholder:text-[#9B9A97] dark:text-[#E6E5E1] dark:placeholder:text-[#7F7E7A]"
              />
            </div>

            <div className="px-2.5 pt-2 pb-1 text-[11px] font-medium text-[#787774] dark:text-[#9B9A97]">
              Select an option or create one
            </div>

            {/* Options List */}
            <div role="listbox" className="max-h-60 overflow-y-auto px-1.5 pb-1.5">
              {filtered.map((opt) => {
                const cKey = resolveCategoryColorKey(opt, optionColors);
                const chipCls = CATEGORY_COLOR_THEMES[cKey].chipClass;
                const isCurrent = opt === value;
                return (
                  <div key={opt} className="relative">
                    <div
                      className={`group flex items-center justify-between gap-1.5 rounded-md px-1.5 py-1 transition-colors ${
                        isCurrent
                          ? 'bg-black/[0.055] dark:bg-white/[0.08]'
                          : 'hover:bg-black/[0.04] dark:hover:bg-white/[0.055]'
                      }`}
                    >
                      <button
                        type="button"
                        role="option"
                        aria-selected={isCurrent}
                        data-testid={`${testIdPrefix}-option-${opt}`}
                        onClick={() => handleSelectExisting(opt)}
                        className="flex min-w-0 flex-1 items-center gap-2 text-left"
                      >
                        <GripVertical
                          aria-hidden="true"
                          className="h-3.5 w-3.5 shrink-0 text-[#9B9A97] opacity-65 dark:text-[#787774]"
                        />
                        <span
                          className={`inline-flex max-w-[185px] items-center truncate rounded-[4px] px-1.5 py-0.5 text-[12px] font-medium leading-tight ${chipCls}`}
                        >
                          {opt}
                        </span>
                      </button>

                      {onUpdateOptions && (
                        <button
                          type="button"
                          aria-label={`Customize ${opt}`}
                          onClick={(e) => {
                            e.stopPropagation();
                            setOptionMenuFor((cur) => (cur === opt ? null : opt));
                          }}
                          className={`flex h-5 w-5 shrink-0 items-center justify-center rounded text-[#787774] transition-opacity hover:bg-black/[0.08] dark:text-[#9B9A97] dark:hover:bg-white/[0.1] ${
                            isCurrent ? 'opacity-100' : 'opacity-0 group-hover:opacity-100'
                          }`}
                        >
                          <MoreHorizontal className="h-3.5 w-3.5" />
                        </button>
                      )}
                    </div>

                    {optionMenuFor === opt && onUpdateOptions && (
                      <div className="my-1 rounded-md border border-black/[0.08] bg-[#FBFBFA] p-2 text-[11px] dark:border-white/[0.09] dark:bg-[#1F1F1F]">
                        <div className="mb-1.5 text-[#787774] dark:text-[#9B9A97]">Color</div>
                        <div className="mb-2 flex flex-wrap gap-1.5">
                          {CATEGORY_COLOR_ORDER.map((ck) => (
                            <button
                              key={ck}
                              type="button"
                              aria-label={`Set ${opt} color to ${CATEGORY_COLOR_THEMES[ck].label}`}
                              onClick={() => handleRecolorOption(opt, ck)}
                              className={`h-4 w-4 rounded-sm ${CATEGORY_COLOR_THEMES[ck].swatchClass} ${
                                cKey === ck
                                  ? 'ring-2 ring-[#2383E2] ring-offset-1 dark:ring-offset-[#1F1F1F]'
                                  : ''
                              }`}
                            />
                          ))}
                        </div>
                        <button
                          type="button"
                          onClick={() => handleDeleteOption(opt)}
                          className="flex w-full items-center gap-1.5 rounded px-1.5 py-1 text-left text-red-600 hover:bg-red-50 dark:text-red-400 dark:hover:bg-red-950/40"
                        >
                          <Trash2 className="h-3 w-3" />
                          Delete option
                        </button>
                      </div>
                    )}
                  </div>
                );
              })}

              {canCreate && (
                <button
                  type="button"
                  data-testid={`${testIdPrefix}-create-btn`}
                  onClick={handleCreateOption}
                  className="mt-0.5 flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-[12px] text-[#37352F] transition-colors hover:bg-black/[0.05] dark:text-[#E6E5E1] dark:hover:bg-white/[0.07]"
                >
                  <Plus className="h-3.5 w-3.5 shrink-0 text-[#787774]" />
                  <span className="text-[#787774] dark:text-[#9B9A97]">Create</span>
                  <span
                    className={`inline-flex max-w-[165px] items-center truncate rounded-[4px] px-1.5 py-0.5 text-[12px] font-medium leading-tight ${
                      CATEGORY_COLOR_THEMES[
                        CATEGORY_COLOR_ORDER[normalizedOptions.length % CATEGORY_COLOR_ORDER.length]
                      ].chipClass
                    }`}
                  >
                    {trimmedQuery}
                  </span>
                </button>
              )}

              {filtered.length === 0 && !canCreate && (
                <div className="px-2 py-2 text-[11.5px] text-[#787774]">
                  Type a name above to create a category.
                </div>
              )}
            </div>
          </div>,
          document.body
        )
      : null;

  return (
    <div className="relative inline-flex w-full items-center">
      <button
        ref={triggerRef}
        type="button"
        data-testid={`${testIdPrefix}-trigger`}
        aria-label={`${ariaLabel}: ${value || placeholder}`}
        aria-haspopup="listbox"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
        className="flex min-h-[24px] w-full items-center rounded px-1 py-0.5 text-left transition-colors hover:bg-black/[0.04] dark:hover:bg-white/[0.05]"
      >
        {value ? (
          <span
            className={`inline-flex max-w-full items-center truncate rounded-[4px] px-1.5 py-0.5 text-[12px] font-medium leading-tight ${activeChipCls}`}
          >
            {value}
          </span>
        ) : (
          <span className="text-[12px] text-[#9B9A97] dark:text-[#6E6D69]">{placeholder}</span>
        )}
      </button>
      {popoverNode}
    </div>
  );
}
