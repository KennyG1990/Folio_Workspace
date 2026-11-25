import React, {
  forwardRef,
  useCallback,
  useEffect,
  useId,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
} from 'react';
import { ListTree, Pin, X } from 'lucide-react';
import {
  buildUrlWithTocHash,
  computeActiveHeadingIdByScroll,
  parseTocHashTarget,
  type MeasuredTocHeading,
  type TocHeadingEntry,
} from '../lib/tocOutline';

export interface TOCOutlineHeadingInput {
  id: string;
  text: string;
  level: number;
  indentDepth?: number;
}

export interface TOCOutlineProps {
  headings: TOCOutlineHeadingInput[];
  scrollContainer?: HTMLElement | Window | null;
  offsetMargin?: number;
  initialCollapsed?: boolean;
  indentOffset?: number;
  compact?: boolean;
  onToggle?: (expanded: boolean) => void;
  onActiveChange?: (id: string) => void;
  onNavigate?: (id: string) => void;
}

export interface TOCOutlineHandle {
  scrollTo: (id: string) => void;
  refresh: () => void;
  focus: () => void;
  toggle: (expanded?: boolean) => void;
}

const ITEM_ROW_HEIGHT = 28;

export const TOCOutline = forwardRef<TOCOutlineHandle, TOCOutlineProps>(function TOCOutline(
  {
    headings,
    scrollContainer,
    offsetMargin = 96,
    initialCollapsed = true,
    indentOffset = 12,
    compact = false,
    onToggle,
    onActiveChange,
    onNavigate,
  },
  ref
) {
  const navDomId = useId();
  const rootRef = useRef<HTMLDivElement | null>(null);
  const toggleBtnRef = useRef<HTMLButtonElement | null>(null);
  const measuredRef = useRef<MeasuredTocHeading[]>([]);
  const ignoreScrollRef = useRef(false);
  const ignoreTimerRef = useRef<number | null>(null);

  const [isPinnedOpen, setIsPinnedOpen] = useState(!initialCollapsed);
  const [isHovered, setIsHovered] = useState(false);
  const [isFocusWithin, setIsFocusWithin] = useState(false);
  const [activeId, setActiveId] = useState<string | null>(() => headings[0]?.id ?? null);

  const normalizedHeadings: TocHeadingEntry[] = useMemo(() => {
    if (headings.length === 0) return [];
    let minLevel = headings[0].level;
    for (const h of headings) {
      if (h.level < minLevel) minLevel = h.level;
    }
    return headings.map((h) => ({
      id: h.id,
      text: h.text,
      level: h.level,
      indentDepth:
        typeof h.indentDepth === 'number'
          ? h.indentDepth
          : Math.max(0, Math.min(5, h.level - minLevel)),
    }));
  }, [headings]);

  const isExpanded = isPinnedOpen || isHovered || isFocusWithin;

  const prevExpandedRef = useRef(isExpanded);
  useEffect(() => {
    if (prevExpandedRef.current !== isExpanded) {
      prevExpandedRef.current = isExpanded;
      onToggle?.(isExpanded);
    }
  }, [isExpanded, onToggle]);

  const resolveScrollElement = useCallback((): HTMLElement | Window => {
    if (scrollContainer) return scrollContainer;
    if (typeof window === 'undefined') return {} as Window;
    const closestScroller = rootRef.current?.closest(
      '[data-scroll-container="true"], .folio-peek-swap, main'
    );
    if (closestScroller instanceof HTMLElement) {
      return closestScroller;
    }
    return window;
  }, [scrollContainer]);

  const commitActiveId = useCallback(
    (nextId: string | null) => {
      if (!nextId) return;
      setActiveId((prev) => {
        if (prev === nextId) return prev;
        onActiveChange?.(nextId);
        return nextId;
      });
    },
    [onActiveChange]
  );

  const measureHeadingOffsets = useCallback(() => {
    if (typeof document === 'undefined' || normalizedHeadings.length === 0) {
      measuredRef.current = [];
      return;
    }
    const scroller = resolveScrollElement();
    const isWin = scroller === window || !(scroller instanceof HTMLElement);
    const scrollerRectTop = isWin ? 0 : scroller.getBoundingClientRect().top;
    const currentScrollTop = isWin ? window.scrollY : scroller.scrollTop;

    const measured: MeasuredTocHeading[] = [];
    for (const h of normalizedHeadings) {
      const el = document.getElementById(h.id);
      if (!el) continue;
      const offsetY = el.getBoundingClientRect().top - scrollerRectTop + currentScrollTop;
      measured.push({
        ...h,
        offsetY,
      });
    }
    measured.sort((a, b) => a.offsetY - b.offsetY);
    measuredRef.current = measured;

    if (!ignoreScrollRef.current && measured.length > 0) {
      const viewportH = isWin ? window.innerHeight : scroller.clientHeight;
      const scrollH = isWin ? document.documentElement.scrollHeight : scroller.scrollHeight;
      const computed = computeActiveHeadingIdByScroll(
        measured,
        currentScrollTop,
        offsetMargin,
        viewportH,
        scrollH
      );
      commitActiveId(computed);
    }
  }, [commitActiveId, normalizedHeadings, offsetMargin, resolveScrollElement]);

  // Keep activeId valid when headings mutate
  useEffect(() => {
    if (normalizedHeadings.length === 0) {
      setActiveId(null);
      return;
    }
    setActiveId((prev) => {
      if (prev && normalizedHeadings.some((h) => h.id === prev)) return prev;
      return normalizedHeadings[0].id;
    });
  }, [normalizedHeadings]);

  // Scrollspy: IntersectionObserver + ResizeObserver + rAF-throttled scroll listener
  useEffect(() => {
    if (typeof window === 'undefined' || normalizedHeadings.length === 0) return;

    const scroller = resolveScrollElement();
    const isWin = scroller === window || !(scroller instanceof HTMLElement);
    measureHeadingOffsets();

    let rafPending = false;
    const evaluateScrollPosition = () => {
      rafPending = false;
      if (ignoreScrollRef.current) return;
      if (measuredRef.current.length !== normalizedHeadings.length) {
        measureHeadingOffsets();
        return;
      }
      const scrollTop = isWin ? window.scrollY : scroller.scrollTop;
      const viewportH = isWin ? window.innerHeight : scroller.clientHeight;
      const scrollH = isWin ? document.documentElement.scrollHeight : scroller.scrollHeight;
      const next = computeActiveHeadingIdByScroll(
        measuredRef.current,
        scrollTop,
        offsetMargin,
        viewportH,
        scrollH
      );
      commitActiveId(next);
    };

    const onScroll = () => {
      if (ignoreScrollRef.current || rafPending) return;
      rafPending = true;
      window.requestAnimationFrame(evaluateScrollPosition);
    };

    scroller.addEventListener('scroll', onScroll, { passive: true });

    let io: IntersectionObserver | null = null;
    if (typeof IntersectionObserver !== 'undefined') {
      io = new IntersectionObserver(
        (entries) => {
          if (ignoreScrollRef.current) return;
          const visible = entries
            .filter((e) => e.isIntersecting && e.target.id)
            .sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top);
          if (visible.length > 0) {
            commitActiveId(visible[0].target.id);
          } else {
            onScroll();
          }
        },
        {
          root: isWin ? null : scroller,
          rootMargin: `-${Math.max(48, offsetMargin - 16)}px 0px -58% 0px`,
          threshold: [0, 1],
        }
      );

      for (const h of normalizedHeadings) {
        const el = document.getElementById(h.id);
        if (el) io.observe(el);
      }
    }

    let ro: ResizeObserver | null = null;
    if (typeof ResizeObserver !== 'undefined') {
      ro = new ResizeObserver(() => {
        measureHeadingOffsets();
      });
      if (!isWin) {
        ro.observe(scroller);
        if (scroller.firstElementChild) {
          ro.observe(scroller.firstElementChild);
        }
      } else if (document.body) {
        ro.observe(document.body);
      }
    }

    window.addEventListener('resize', measureHeadingOffsets);

    return () => {
      scroller.removeEventListener('scroll', onScroll);
      window.removeEventListener('resize', measureHeadingOffsets);
      io?.disconnect();
      ro?.disconnect();
    };
  }, [
    commitActiveId,
    measureHeadingOffsets,
    normalizedHeadings,
    offsetMargin,
    resolveScrollElement,
  ]);

  const releaseIgnoreLock = useCallback(() => {
    ignoreScrollRef.current = false;
    if (ignoreTimerRef.current !== null && typeof window !== 'undefined') {
      window.clearTimeout(ignoreTimerRef.current);
      ignoreTimerRef.current = null;
    }
  }, []);

  useEffect(() => {
    return () => {
      if (ignoreTimerRef.current !== null && typeof window !== 'undefined') {
        window.clearTimeout(ignoreTimerRef.current);
      }
    };
  }, []);

  const scrollToHeading = useCallback(
    (id: string) => {
      if (typeof document === 'undefined' || typeof window === 'undefined') return;
      const targetEl = document.getElementById(id);
      if (!targetEl) return;

      onNavigate?.(id);
      ignoreScrollRef.current = true;
      commitActiveId(id);

      const prefersReducedMotion =
        typeof window.matchMedia === 'function' &&
        window.matchMedia('(prefers-reduced-motion: reduce)').matches;

      targetEl.scrollIntoView({
        behavior: prefersReducedMotion ? 'auto' : 'smooth',
        block: 'start',
      });

      // Focus target section (`tabIndex={-1}`) for keyboard & screen reader continuity
      if (targetEl instanceof HTMLElement) {
        targetEl.focus({ preventScroll: true });
      }

      // Update URL `#hash` without breaking SPA query state (`?page=...`)
      const nextUrl = buildUrlWithTocHash(window.location.href, id);
      window.history.replaceState(null, '', nextUrl);

      const scroller = resolveScrollElement();
      const onScrollEnd = () => {
        releaseIgnoreLock();
      };
      scroller.addEventListener('scrollend', onScrollEnd, { once: true });

      if (ignoreTimerRef.current !== null) {
        window.clearTimeout(ignoreTimerRef.current);
      }
      ignoreTimerRef.current = window.setTimeout(() => {
        scroller.removeEventListener('scrollend', onScrollEnd);
        releaseIgnoreLock();
      }, prefersReducedMotion ? 80 : 750);
    },
    [commitActiveId, onNavigate, releaseIgnoreLock, resolveScrollElement]
  );

  // Honor initial URL `#heading-...` deep link when mounting or switching pages
  const handledInitialHashRef = useRef<string | null>(null);
  useEffect(() => {
    if (typeof window === 'undefined' || normalizedHeadings.length === 0) return;
    const hashTarget = parseTocHashTarget(window.location.hash);
    if (!hashTarget || handledInitialHashRef.current === hashTarget) return;
    if (normalizedHeadings.some((h) => h.id === hashTarget)) {
      handledInitialHashRef.current = hashTarget;
      const t = window.setTimeout(() => {
        scrollToHeading(hashTarget);
      }, 60);
      return () => window.clearTimeout(t);
    }
  }, [normalizedHeadings, scrollToHeading]);

  const handleToggle = useCallback((forced?: boolean) => {
    setIsPinnedOpen((prev) => {
      const next = typeof forced === 'boolean' ? forced : !prev;
      if (!next) {
        setIsHovered(false);
        setIsFocusWithin(false);
      }
      return next;
    });
  }, []);

  useImperativeHandle(
    ref,
    () => ({
      scrollTo: scrollToHeading,
      refresh: measureHeadingOffsets,
      focus: () => toggleBtnRef.current?.focus(),
      toggle: handleToggle,
    }),
    [handleToggle, measureHeadingOffsets, scrollToHeading]
  );

  if (normalizedHeadings.length === 0) {
    return null;
  }

  const activeIndex = Math.max(
    0,
    normalizedHeadings.findIndex((h) => h.id === activeId)
  );

  return (
    <div
      ref={rootRef}
      data-testid="toc-outline-rail"
      data-expanded={isExpanded ? 'true' : 'false'}
      onMouseEnter={() => setIsHovered(true)}
      onMouseLeave={() => setIsHovered(false)}
      onFocusCapture={() => setIsFocusWithin(true)}
      onBlurCapture={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
          setIsFocusWithin(false);
        }
      }}
      className="pointer-events-none sticky top-12 z-30 flex h-0 justify-end overflow-visible pr-2.5 sm:pr-4"
    >
      <div className="pointer-events-auto relative mt-2 flex flex-col items-end">
        {/* Collapsed Mini TOC Rail (always reachable via keyboard & touch toggle button) */}
        <div
          data-testid="toc-mini-rail"
          className={`flex flex-col items-end gap-1.5 rounded-2xl border px-2 py-2.5 transition-opacity duration-150 ${
            isExpanded
              ? 'pointer-events-none opacity-0'
              : 'border-black/[0.06] bg-white/75 opacity-90 shadow-2xs backdrop-blur-md hover:opacity-100 dark:border-white/[0.08] dark:bg-[#20201F]/75'
          }`}
        >
          <button
            ref={toggleBtnRef}
            type="button"
            data-testid="toc-toggle-btn"
            aria-label="Toggle Table of Contents"
            aria-expanded={isExpanded}
            aria-controls={navDomId}
            title="Table of Contents"
            onClick={() => handleToggle(true)}
            className="flex h-6 w-6 items-center justify-center rounded-lg text-[#6E6C66] transition-colors hover:bg-black/[0.06] hover:text-[#2C2B28] focus-visible:ring-2 focus-visible:ring-[#2383E2] dark:text-[#A3A29E] dark:hover:bg-white/[0.08] dark:hover:text-white"
          >
            <ListTree className="h-3.5 w-3.5" />
          </button>

          <div
            role="presentation"
            onClick={() => handleToggle(true)}
            className="flex max-h-[48vh] cursor-pointer flex-col items-end gap-1.5 overflow-hidden px-0.5 py-0.5"
          >
            {normalizedHeadings.slice(0, 32).map((h) => {
              const isCurrent = h.id === activeId;
              const widthClass =
                h.indentDepth === 0
                  ? isCurrent
                    ? 'w-4.5'
                    : 'w-4'
                  : h.indentDepth === 1
                    ? isCurrent
                      ? 'w-3.5'
                      : 'w-2.5'
                    : isCurrent
                      ? 'w-2.5'
                      : 'w-1.5';
              return (
                <span
                  key={`tick_${h.id}`}
                  data-testid={`toc-mini-tick-${h.id}`}
                  data-active={isCurrent ? 'true' : 'false'}
                  className={`block h-[2.5px] rounded-full transition-colors duration-150 ${widthClass} ${
                    isCurrent
                      ? 'bg-[#2383E2] dark:bg-[#68B5F8]'
                      : 'bg-black/[0.2] dark:bg-white/[0.24]'
                  }`}
                />
              );
            })}
          </div>
        </div>

        {/* Expanded Floating Hierarchical TOC Panel */}
        <nav
          id={navDomId}
          aria-label="Table of Contents"
          data-testid="toc-outline-nav"
          hidden={!isExpanded}
          className={`folio-aero-popover absolute top-0 right-0 ${
            compact ? 'w-[216px]' : 'w-[248px]'
          } origin-top-right rounded-2xl border border-black/[0.09] bg-white/95 p-3 shadow-xl backdrop-blur-xl transition-opacity duration-150 dark:border-white/[0.12] dark:bg-[#222221]/95 ${
            isExpanded ? 'opacity-100' : 'pointer-events-none opacity-0'
          }`}
        >
          <div className="mb-2 flex items-center justify-between gap-2 px-1">
            <span className="text-[11.5px] font-semibold text-[#5A5852] whitespace-nowrap dark:text-[#B4B3AE]">
              On this page
            </span>
            <div className="flex items-center gap-0.5 shrink-0">
              <button
                type="button"
                data-testid="toc-pin-btn"
                aria-pressed={isPinnedOpen}
                aria-label={
                  isPinnedOpen ? 'Unpin Table of Contents' : 'Pin Table of Contents open'
                }
                title={isPinnedOpen ? 'Unpin outline' : 'Keep outline open'}
                onClick={() => setIsPinnedOpen((v) => !v)}
                className={`flex h-6 w-6 items-center justify-center rounded-lg transition-colors focus-visible:ring-2 focus-visible:ring-[#2383E2] ${
                  isPinnedOpen
                    ? 'bg-[#2383E2]/14 text-[#2383E2] dark:bg-[#2383E2]/24 dark:text-[#68B5F8]'
                    : 'text-[#787774] hover:bg-black/[0.06] hover:text-[#2C2B28] dark:text-[#9B9A97] dark:hover:bg-white/[0.08] dark:hover:text-white'
                }`}
              >
                <Pin className="h-3 w-3" />
              </button>
              <button
                type="button"
                data-testid="toc-collapse-btn"
                aria-label="Collapse Table of Contents"
                title="Close outline"
                onClick={() => handleToggle(false)}
                className="flex h-6 w-6 items-center justify-center rounded-lg text-[#787774] transition-colors hover:bg-black/[0.06] hover:text-[#2C2B28] focus-visible:ring-2 focus-visible:ring-[#2383E2] dark:text-[#9B9A97] dark:hover:bg-white/[0.08] dark:hover:text-white"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>

          <div className="relative max-h-[min(58vh,392px)] overflow-y-auto pr-0.5">
            {/* Subtle structural guide rail + smooth 150ms compositor-animated active indicator bar */}
            <div
              aria-hidden="true"
              className="pointer-events-none absolute top-1 bottom-1 left-1.5 w-px bg-black/[0.08] dark:bg-white/[0.1]"
            />
            <div
              aria-hidden="true"
              data-testid="toc-active-indicator"
              style={{
                transform: `translateY(${activeIndex * ITEM_ROW_HEIGHT + 5}px)`,
              }}
              className="pointer-events-none absolute top-0 left-[5px] h-[18px] w-[2.5px] rounded-full bg-[#2383E2] transition-transform duration-150 ease-out dark:bg-[#68B5F8]"
            />

            <ul className="space-y-0">
              {normalizedHeadings.map((item) => {
                const isActive = item.id === activeId;
                return (
                  <li key={item.id} className="h-7">
                    <a
                      href={`#${item.id}`}
                      data-testid={`toc-link-${item.id}`}
                      data-level={item.level}
                      aria-current={isActive ? 'true' : undefined}
                      title={item.text}
                      onClick={(e) => {
                        e.preventDefault();
                        scrollToHeading(item.id);
                      }}
                      style={{
                        paddingLeft: `${14 + item.indentDepth * indentOffset}px`,
                      }}
                      className={`flex h-7 w-full items-center rounded-lg pr-2 text-[12.5px] whitespace-nowrap transition-colors focus-visible:ring-2 focus-visible:ring-[#2383E2] focus-visible:outline-none ${
                        isActive
                          ? 'bg-[#2383E2]/[0.08] font-semibold text-[#2383E2] dark:bg-[#2383E2]/[0.16] dark:text-[#68B5F8]'
                          : 'font-normal text-[#5C5A54] hover:bg-black/[0.04] hover:text-[#2C2B28] dark:text-[#A8A7A2] dark:hover:bg-white/[0.06] dark:hover:text-[#F1F1EF]'
                      }`}
                    >
                      <span className="truncate">{item.text}</span>
                    </a>
                  </li>
                );
              })}
            </ul>
          </div>
        </nav>
      </div>
    </div>
  );
});
