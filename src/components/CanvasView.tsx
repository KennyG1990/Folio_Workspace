import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Grid3X3,
  GripHorizontal,
  LayoutGrid,
  Link2,
  Lock,
  Minus,
  PenTool,
  Plus,
  RotateCcw,
  Table2,
  Trash2,
  Unlink,
  FileText,
} from 'lucide-react';
import type {
  BlockColor,
  CanvasEdge,
  CanvasInkPoint,
  CanvasInkStroke,
  CanvasViewport,
  DatabaseRow,
  NotionBlock,
  NotionPage,
  PropertyValue,
  SpatialBox,
} from '../types/notion';
import { getOrderedBlocks, getOrderedRows } from '../lib/crdt';
import { evaluateDatabaseFormula } from '../lib/notionFeatures';
import { computeSmartConnectorPath, inkStrokeToSvgPath } from '../lib/beyondNotion';
import {
  autoArrangeSpatialBoxes,
  CANVAS_GRID_SIZE,
  clampSpatialBox,
  clampViewport,
  computeCanvasContentBounds,
  resolveBlockSpatialBoxes,
  resolveDatabaseRowSpatialBoxes,
  snapCoordinate,
} from '../lib/spatialCanvas';

interface CanvasViewProps {
  page: NotionPage;
  readOnly?: boolean;
  onExitCanvas: () => void;
  onAddBlock: (afterId: string | null, initial?: Partial<NotionBlock>) => string;
  onUpdateBlock: (blockId: string, patch: Partial<NotionBlock>) => void;
  onDeleteBlock: (blockId: string) => void;
  onUpdateBlockSpatial: (blockId: string, box: SpatialBox) => void;
  onBatchUpdateBlocksSpatial: (updates: Record<string, SpatialBox>) => void;
  onAddDatabaseRow?: (initialProps?: Record<string, PropertyValue>) => string;
  onUpdateDatabaseRow?: (rowId: string, propId: string, value: PropertyValue) => void;
  onDeleteDatabaseRow?: (rowId: string) => void;
  onUpdateDatabaseRowSpatial?: (rowId: string, box: SpatialBox) => void;
  onBatchUpdateRowsSpatial?: (updates: Record<string, SpatialBox>) => void;
  onUpdateViewport: (viewport: CanvasViewport) => void;
  onUpdateCanvasStrokes?: (strokes: CanvasInkStroke[]) => void;
  onAddEdge: (fromId: string, toId: string, label?: string) => void;
  onRemoveEdge: (edgeId: string) => void;
}

const CARD_TINT_CLASSES: Record<BlockColor, string> = {
  default: 'bg-white border-black/[0.11] dark:bg-[#1F1F1F] dark:border-white/[0.12]',
  gray: 'bg-[#F7F6F3] border-black/[0.12] dark:bg-[#242424] dark:border-white/[0.14]',
  amber: 'bg-[#FFFDF5] border-[#D9730D]/30 dark:bg-[#2B2419] dark:border-[#D9730D]/35',
  blue: 'bg-[#F5F9FF] border-[#2383E2]/30 dark:bg-[#192330] dark:border-[#2383E2]/35',
  green: 'bg-[#F4FBF8] border-[#0F7B6C]/30 dark:bg-[#172824] dark:border-[#0F7B6C]/35',
  rose: 'bg-[#FFF7F8] border-[#D44C47]/30 dark:bg-[#2C1B1E] dark:border-[#D44C47]/35',
};

const TINT_OPTIONS: Array<{ key: BlockColor; swatch: string; label: string }> = [
  { key: 'default', swatch: '#FFFFFF', label: 'White' },
  { key: 'gray', swatch: '#EDEDEA', label: 'Warm Gray' },
  { key: 'blue', swatch: '#D6E8FB', label: 'Blue' },
  { key: 'green', swatch: '#D3EFE9', label: 'Green' },
  { key: 'amber', swatch: '#FBE8C8', label: 'Amber' },
  { key: 'rose', swatch: '#FAD8DA', label: 'Rose' },
];

type InteractionState =
  | {
      kind: 'drag-card';
      itemId: string;
      startClientX: number;
      startClientY: number;
      originBox: SpatialBox;
    }
  | {
      kind: 'resize-card';
      itemId: string;
      startClientX: number;
      startClientY: number;
      originBox: SpatialBox;
    }
  | {
      kind: 'pan';
      startClientX: number;
      startClientY: number;
      originPanX: number;
      originPanY: number;
    };

function formatFormulaOutput(value: string | number, format?: 'number' | 'currency' | 'percent'): string {
  if (typeof value === 'number' && Number.isFinite(value)) {
    if (format === 'currency') {
      return new Intl.NumberFormat('en-US', {
        style: 'currency',
        currency: 'USD',
        maximumFractionDigits: Math.abs(value) >= 1000 ? 0 : 2,
      }).format(value);
    }
    if (format === 'percent') {
      return `${value >= 0 ? '+' : ''}${value.toFixed(1)}%`;
    }
    return value.toLocaleString('en-US', { maximumFractionDigits: 2 });
  }
  return String(value ?? '');
}

export function CanvasView({
  page,
  readOnly = false,
  onExitCanvas,
  onAddBlock,
  onUpdateBlock,
  onDeleteBlock,
  onUpdateBlockSpatial,
  onBatchUpdateBlocksSpatial,
  onAddDatabaseRow,
  onUpdateDatabaseRow,
  onDeleteDatabaseRow,
  onUpdateDatabaseRowSpatial,
  onBatchUpdateRowsSpatial,
  onUpdateViewport,
  onUpdateCanvasStrokes,
  onAddEdge,
  onRemoveEdge,
}: CanvasViewProps) {
  const hasDatabase = Boolean(page.database);
  const [surfaceSource, setSurfaceSource] = useState<'database' | 'blocks'>(
    hasDatabase ? 'database' : 'blocks'
  );
  const [snapToGrid, setSnapToGrid] = useState<boolean>(true);
  const [connectMode, setConnectMode] = useState<boolean>(false);
  const [pendingConnectFrom, setPendingConnectFrom] = useState<string | null>(null);
  const [inkMode, setInkMode] = useState<boolean>(false);
  const [inkColor, setInkColor] = useState<string>('#2383E2');
  const [draftPoints, setDraftPoints] = useState<CanvasInkPoint[] | null>(null);
  const [connectorRouting, setConnectorRouting] = useState<'curved' | 'orthogonal'>('curved');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [viewport, setViewport] = useState<CanvasViewport>(() =>
    clampViewport(page.canvasViewport ?? { panX: 0, panY: 0, zoom: 1 })
  );
  const [liveOverrides, setLiveOverrides] = useState<Record<string, SpatialBox>>({});
  const interactionRef = useRef<InteractionState | null>(null);
  const surfaceRef = useRef<HTMLDivElement | null>(null);
  const liveOverridesRef = useRef<Record<string, SpatialBox>>({});

  useEffect(() => {
    setSurfaceSource(page.database ? 'database' : 'blocks');
    setViewport(clampViewport(page.canvasViewport ?? { panX: 0, panY: 0, zoom: 1 }));
    setLiveOverrides({});
    liveOverridesRef.current = {};
    setSelectedId(null);
    setPendingConnectFrom(null);
    setDraftPoints(null);
  }, [page.id, Boolean(page.database)]);

  const orderedBlocks = useMemo(() => getOrderedBlocks(page), [page]);
  const orderedRows = useMemo(
    () => (page.database ? getOrderedRows(page.database) : []),
    [page.database]
  );

  const isDatabaseCanvas = surfaceSource === 'database' && Boolean(page.database);

  const baseBoxes = useMemo(() => {
    if (isDatabaseCanvas && page.database) {
      return resolveDatabaseRowSpatialBoxes(
        orderedRows,
        page.database.properties,
        page.database.groupByPropertyId
      );
    }
    return resolveBlockSpatialBoxes(orderedBlocks, 3);
  }, [isDatabaseCanvas, orderedBlocks, orderedRows, page.database]);

  // Persist initial default positions once when a page enters Canvas mode and has unpositioned items
  useEffect(() => {
    if (readOnly) return;
    if (isDatabaseCanvas && page.database && onBatchUpdateRowsSpatial) {
      const missing: Record<string, SpatialBox> = {};
      for (const row of orderedRows) {
        if (!row.canvas && baseBoxes[row.id]) {
          missing[row.id] = baseBoxes[row.id];
        }
      }
      if (Object.keys(missing).length > 0) {
        onBatchUpdateRowsSpatial(missing);
      }
    } else if (!isDatabaseCanvas) {
      const missing: Record<string, SpatialBox> = {};
      for (const blk of orderedBlocks) {
        if (!blk.canvas && baseBoxes[blk.id]) {
          missing[blk.id] = baseBoxes[blk.id];
        }
      }
      if (Object.keys(missing).length > 0) {
        onBatchUpdateBlocksSpatial(missing);
      }
    }
  }, [
    readOnly,
    isDatabaseCanvas,
    page.id,
    orderedBlocks,
    orderedRows,
    baseBoxes,
    page.database,
    onBatchUpdateBlocksSpatial,
    onBatchUpdateRowsSpatial,
  ]);

  const activeBoxes = useMemo(() => {
    const merged: Record<string, SpatialBox> = { ...baseBoxes };
    for (const [id, box] of Object.entries(liveOverrides)) {
      merged[id] = box;
    }
    return merged;
  }, [baseBoxes, liveOverrides]);

  const maxZIndex = useMemo(() => {
    let highest = 1;
    for (const box of Object.values(activeBoxes)) {
      if ((box.zIndex ?? 1) > highest) highest = box.zIndex ?? 1;
    }
    return highest;
  }, [activeBoxes]);

  const contentBounds = useMemo(
    () => computeCanvasContentBounds(Object.values(activeBoxes)),
    [activeBoxes]
  );

  const edges: CanvasEdge[] = useMemo(() => {
    const raw = page.canvasEdges ?? [];
    return raw.filter((e) => Boolean(activeBoxes[e.fromId]) && Boolean(activeBoxes[e.toId]));
  }, [page.canvasEdges, activeBoxes]);

  // Global pointer move/up listeners for smooth 60fps drag, resize, and pan
  useEffect(() => {
    const onPointerMove = (e: PointerEvent) => {
      const active = interactionRef.current;
      if (!active) return;

      if (active.kind === 'pan') {
        const dx = e.clientX - active.startClientX;
        const dy = e.clientY - active.startClientY;
        setViewport((prev) =>
          clampViewport({
            ...prev,
            panX: active.originPanX + dx,
            panY: active.originPanY + dy,
          })
        );
        return;
      }

      const scale = viewport.zoom || 1;
      const dx = (e.clientX - active.startClientX) / scale;
      const dy = (e.clientY - active.startClientY) / scale;

      if (active.kind === 'drag-card') {
        const nextBox = clampSpatialBox(
          {
            ...active.originBox,
            x: snapCoordinate(active.originBox.x + dx, snapToGrid, CANVAS_GRID_SIZE),
            y: snapCoordinate(active.originBox.y + dy, snapToGrid, CANVAS_GRID_SIZE),
          },
          false
        );
        liveOverridesRef.current = { ...liveOverridesRef.current, [active.itemId]: nextBox };
        setLiveOverrides({ ...liveOverridesRef.current });
      } else if (active.kind === 'resize-card') {
        const nextBox = clampSpatialBox(
          {
            ...active.originBox,
            width: snapCoordinate(active.originBox.width + dx, snapToGrid, CANVAS_GRID_SIZE),
            height: snapCoordinate(active.originBox.height + dy, snapToGrid, CANVAS_GRID_SIZE),
          },
          false
        );
        liveOverridesRef.current = { ...liveOverridesRef.current, [active.itemId]: nextBox };
        setLiveOverrides({ ...liveOverridesRef.current });
      }
    };

    const onPointerUp = () => {
      const active = interactionRef.current;
      if (!active) return;
      interactionRef.current = null;

      if (active.kind === 'pan') {
        setViewport((curr) => {
          onUpdateViewport(curr);
          return curr;
        });
        return;
      }

      const finalBox = liveOverridesRef.current[active.itemId];
      if (finalBox) {
        if (isDatabaseCanvas && onUpdateDatabaseRowSpatial) {
          onUpdateDatabaseRowSpatial(active.itemId, finalBox);
        } else {
          onUpdateBlockSpatial(active.itemId, finalBox);
        }
        const rest = { ...liveOverridesRef.current };
        delete rest[active.itemId];
        liveOverridesRef.current = rest;
        setLiveOverrides(rest);
      }
    };

    window.addEventListener('pointermove', onPointerMove);
    window.addEventListener('pointerup', onPointerUp);
    return () => {
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', onPointerUp);
    };
  }, [
    isDatabaseCanvas,
    onUpdateBlockSpatial,
    onUpdateDatabaseRowSpatial,
    onUpdateViewport,
    snapToGrid,
    viewport.zoom,
  ]);

  const startDragCard = (e: React.PointerEvent, itemId: string) => {
    if (readOnly || e.button !== 0) return;
    e.stopPropagation();
    const box = activeBoxes[itemId];
    if (!box) return;
    setSelectedId(itemId);
    const elevated: SpatialBox = { ...box, zIndex: maxZIndex + 1 };
    interactionRef.current = {
      kind: 'drag-card',
      itemId,
      startClientX: e.clientX,
      startClientY: e.clientY,
      originBox: elevated,
    };
  };

  const startResizeCard = (e: React.PointerEvent, itemId: string) => {
    if (readOnly || e.button !== 0) return;
    e.stopPropagation();
    const box = activeBoxes[itemId];
    if (!box) return;
    setSelectedId(itemId);
    interactionRef.current = {
      kind: 'resize-card',
      itemId,
      startClientX: e.clientX,
      startClientY: e.clientY,
      originBox: { ...box, zIndex: maxZIndex + 1 },
    };
  };

  const startPanCanvas = (e: React.PointerEvent) => {
    if (e.button !== 0) return;
    if (e.target !== e.currentTarget) return;
    setSelectedId(null);
    interactionRef.current = {
      kind: 'pan',
      startClientX: e.clientX,
      startClientY: e.clientY,
      originPanX: viewport.panX,
      originPanY: viewport.panY,
    };
  };

  const handleCardConnectClick = (itemId: string) => {
    if (readOnly || !connectMode) return;
    if (!pendingConnectFrom) {
      setPendingConnectFrom(itemId);
      setSelectedId(itemId);
      return;
    }
    if (pendingConnectFrom !== itemId) {
      onAddEdge(pendingConnectFrom, itemId);
    }
    setPendingConnectFrom(null);
  };

  const handleTidyGrid = () => {
    if (readOnly) return;
    if (isDatabaseCanvas && onBatchUpdateRowsSpatial) {
      const ids = orderedRows.map((r) => r.id);
      const arranged = autoArrangeSpatialBoxes(ids, activeBoxes, 3);
      onBatchUpdateRowsSpatial(arranged);
    } else {
      const ids = orderedBlocks.map((b) => b.id);
      const arranged = autoArrangeSpatialBoxes(ids, activeBoxes, 3);
      onBatchUpdateBlocksSpatial(arranged);
    }
  };

  const handleAddSpatialCard = () => {
    if (readOnly) return;
    const offset = Object.keys(activeBoxes).length % 6;
    const targetBox = clampSpatialBox(
      {
        x: Math.max(48, Math.round(-viewport.panX / viewport.zoom) + 80 + offset * 28),
        y: Math.max(48, Math.round(-viewport.panY / viewport.zoom) + 80 + offset * 24),
        width: 320,
        height: isDatabaseCanvas ? 216 : 150,
        zIndex: maxZIndex + 1,
      },
      snapToGrid
    );

    if (isDatabaseCanvas && onAddDatabaseRow && onUpdateDatabaseRowSpatial) {
      const newRowId = onAddDatabaseRow();
      onUpdateDatabaseRowSpatial(newRowId, targetBox);
      setSelectedId(newRowId);
    } else {
      const lastBlockId = orderedBlocks.length > 0 ? orderedBlocks[orderedBlocks.length - 1].id : null;
      const newBlockId = onAddBlock(lastBlockId, {
        type: 'paragraph',
        content: 'New spatial note...',
        canvas: targetBox,
      });
      onUpdateBlockSpatial(newBlockId, targetBox);
      setSelectedId(newBlockId);
    }
  };

  const adjustZoom = (delta: number) => {
    const next = clampViewport({ ...viewport, zoom: Number((viewport.zoom + delta).toFixed(2)) });
    setViewport(next);
    onUpdateViewport(next);
  };

  const resetViewport = () => {
    const next: CanvasViewport = { panX: 0, panY: 0, zoom: 1 };
    setViewport(next);
    onUpdateViewport(next);
  };

  const itemCount = isDatabaseCanvas ? orderedRows.length : orderedBlocks.length;

  return (
    <div
      data-testid="spatial-canvas-view"
      className="flex h-full flex-col overflow-hidden bg-[#F7F6F3] dark:bg-[#141414]"
    >
      {/* Spatial Canvas Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-black/[0.08] bg-white px-4 py-2 dark:border-white/[0.09] dark:bg-[#1C1C1C]">
        <div className="flex min-w-0 items-center gap-3">
          <div className="flex items-center gap-2">
            <span className="text-base leading-none">{page.icon}</span>
            <h1 className="truncate text-sm font-semibold text-[#37352F] dark:text-[#F1F1EF]">
              {page.title || 'Untitled'}
            </h1>
          </div>
          <span className="hidden text-xs text-[#787774] sm:inline dark:text-[#9B9A97]">
            Spatial Canvas · <span className="font-mono tabular-nums">{itemCount}</span>{' '}
            {isDatabaseCanvas ? 'records' : 'blocks'} · auto-saved
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {hasDatabase && (
            <div
              role="tablist"
              aria-label="Canvas source"
              className="flex items-center rounded-md bg-black/[0.045] p-0.5 dark:bg-white/[0.07]"
            >
              <button
                type="button"
                role="tab"
                aria-selected={isDatabaseCanvas}
                onClick={() => setSurfaceSource('database')}
                className={`inline-flex items-center gap-1 rounded px-2 py-1 text-xs font-medium whitespace-nowrap shrink-0 transition-colors ${
                  isDatabaseCanvas
                    ? 'bg-white text-[#37352F] shadow-xs dark:bg-[#2E2E2E] dark:text-white'
                    : 'text-[#787774] hover:text-[#37352F] dark:text-[#9B9A97]'
                }`}
              >
                <Table2 className="h-3.5 w-3.5" />
                Records
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={!isDatabaseCanvas}
                onClick={() => setSurfaceSource('blocks')}
                className={`inline-flex items-center gap-1 rounded px-2 py-1 text-xs font-medium whitespace-nowrap shrink-0 transition-colors ${
                  !isDatabaseCanvas
                    ? 'bg-white text-[#37352F] shadow-xs dark:bg-[#2E2E2E] dark:text-white'
                    : 'text-[#787774] hover:text-[#37352F] dark:text-[#9B9A97]'
                }`}
              >
                <FileText className="h-3.5 w-3.5" />
                Notes
              </button>
            </div>
          )}

          {readOnly ? (
            <span
              data-testid="canvas-readonly-badge"
              className="inline-flex h-7 items-center gap-1 rounded-md border border-amber-600/30 bg-amber-500/10 px-2.5 text-xs font-medium text-amber-800 dark:border-amber-400/30 dark:text-amber-300"
            >
              <Lock className="h-3 w-3" />
              Read-only · Pan &amp; zoom active
            </span>
          ) : (
            <>
              <button
                type="button"
                data-testid="canvas-add-card-btn"
                onClick={handleAddSpatialCard}
                className="inline-flex h-7 items-center gap-1.5 rounded-md bg-[#2383E2] px-2.5 text-xs font-medium text-white whitespace-nowrap shrink-0 transition-colors hover:bg-[#1B6EC2]"
              >
                <Plus className="h-3.5 w-3.5" />
                {isDatabaseCanvas ? 'Add Record' : 'Add Note'}
              </button>

              <button
                type="button"
                data-testid="canvas-connect-toggle"
                onClick={() => {
                  setConnectMode((v) => !v);
                  setInkMode(false);
                  setPendingConnectFrom(null);
                }}
                aria-pressed={connectMode}
                className={`inline-flex h-7 items-center gap-1.5 rounded-md border px-2.5 text-xs font-medium whitespace-nowrap shrink-0 transition-colors ${
                  connectMode
                    ? 'border-[#2383E2] bg-[#2383E2]/10 text-[#1A5FA8] dark:text-[#7EB9F0]'
                    : 'border-black/[0.1] text-[#45433D] hover:bg-black/[0.04] dark:border-white/[0.12] dark:text-[#D1D0CB] dark:hover:bg-white/[0.06]'
                }`}
              >
                <Link2 className="h-3.5 w-3.5" />
                {connectMode ? (pendingConnectFrom ? 'Click target...' : 'Connect On') : 'Connect'}
              </button>

              <button
                type="button"
                data-testid="canvas-routing-toggle"
                onClick={() =>
                  setConnectorRouting((r) => (r === 'curved' ? 'orthogonal' : 'curved'))
                }
                className="inline-flex h-7 items-center gap-1 rounded-md border border-black/[0.1] px-2 text-xs font-medium text-[#45433D] whitespace-nowrap shrink-0 transition-colors hover:bg-black/[0.04] dark:border-white/[0.12] dark:text-[#D1D0CB] dark:hover:bg-white/[0.06]"
              >
                {connectorRouting === 'curved' ? 'Curved' : 'Orthogonal'}
              </button>

              <button
                type="button"
                data-testid="canvas-ink-toggle"
                onClick={() => {
                  setInkMode((v) => !v);
                  setConnectMode(false);
                  setPendingConnectFrom(null);
                }}
                aria-pressed={inkMode}
                className={`inline-flex h-7 items-center gap-1.5 rounded-md border px-2.5 text-xs font-medium whitespace-nowrap shrink-0 transition-colors ${
                  inkMode
                    ? 'border-[#2383E2] bg-[#2383E2]/10 text-[#1A5FA8] dark:text-[#7EB9F0]'
                    : 'border-black/[0.1] text-[#45433D] hover:bg-black/[0.04] dark:border-white/[0.12] dark:text-[#D1D0CB] dark:hover:bg-white/[0.06]'
                }`}
              >
                <PenTool className="h-3.5 w-3.5" />
                {inkMode ? 'Ink On' : 'Draw Ink'}
              </button>

              {inkMode && (
                <div className="flex items-center gap-1 rounded-md border border-black/[0.1] bg-[#FBFBFA] px-1.5 py-0.5 dark:border-white/[0.12] dark:bg-[#232323]">
                  {(
                    [
                      { color: '#2383E2', name: 'Blue' },
                      { color: '#0F7B6C', name: 'Teal' },
                      { color: '#D9730D', name: 'Amber' },
                      { color: '#37352F', name: 'Charcoal' },
                    ] as const
                  ).map((sw) => (
                    <button
                      key={sw.color}
                      type="button"
                      aria-label={`Ink color ${sw.name}`}
                      onClick={() => setInkColor(sw.color)}
                      className={`h-4 w-4 rounded-full border ${
                        inkColor === sw.color ? 'scale-110 border-black dark:border-white' : 'border-black/20'
                      }`}
                      style={{ backgroundColor: sw.color }}
                    />
                  ))}
                  <button
                    type="button"
                    onClick={() => {
                      const live = (page.canvasStrokes ?? []).filter((s) => !s.deleted);
                      if (live.length === 0) return;
                      onUpdateCanvasStrokes?.(live.slice(0, -1));
                    }}
                    className="px-1.5 text-[11px] text-[#5A5852] hover:text-[#37352F] dark:text-[#B4B3AE]"
                  >
                    Undo
                  </button>
                  <button
                    type="button"
                    onClick={() => onUpdateCanvasStrokes?.([])}
                    className="px-1 text-[11px] text-red-600 hover:underline dark:text-red-400"
                  >
                    Clear
                  </button>
                </div>
              )}

              <button
                type="button"
                data-testid="canvas-tidy-grid-btn"
                onClick={handleTidyGrid}
                className="inline-flex h-7 items-center gap-1.5 rounded-md border border-black/[0.1] px-2.5 text-xs font-medium text-[#45433D] whitespace-nowrap shrink-0 transition-colors hover:bg-black/[0.04] dark:border-white/[0.12] dark:text-[#D1D0CB] dark:hover:bg-white/[0.06]"
              >
                <LayoutGrid className="h-3.5 w-3.5" />
                Tidy Grid
              </button>

              <button
                type="button"
                onClick={() => setSnapToGrid((s) => !s)}
                aria-pressed={snapToGrid}
                className={`inline-flex h-7 items-center gap-1 rounded-md border px-2 text-xs font-medium whitespace-nowrap shrink-0 transition-colors ${
                  snapToGrid
                    ? 'border-[#0F7B6C]/40 bg-[#0F7B6C]/10 text-[#0F7B6C] dark:text-[#4DAB9A]'
                    : 'border-black/[0.1] text-[#787774] hover:bg-black/[0.04] dark:border-white/[0.12]'
                }`}
              >
                <Grid3X3 className="h-3.5 w-3.5" />
                Snap
              </button>
            </>
          )}

          <div className="flex items-center rounded-md border border-black/[0.1] bg-[#FBFBFA] dark:border-white/[0.12] dark:bg-[#232323]">
            <button
              type="button"
              onClick={() => adjustZoom(-0.1)}
              aria-label="Zoom out"
              className="flex h-7 w-7 items-center justify-center text-[#5A5852] hover:bg-black/[0.05] dark:text-[#B4B3AE]"
            >
              <Minus className="h-3.5 w-3.5" />
            </button>
            <span className="min-w-[44px] text-center font-mono text-[11px] tabular-nums text-[#37352F] dark:text-[#E6E5E1]">
              {Math.round(viewport.zoom * 100)}%
            </span>
            <button
              type="button"
              onClick={() => adjustZoom(0.1)}
              aria-label="Zoom in"
              className="flex h-7 w-7 items-center justify-center text-[#5A5852] hover:bg-black/[0.05] dark:text-[#B4B3AE]"
            >
              <Plus className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onClick={resetViewport}
              aria-label="Reset canvas view"
              title="Reset zoom and pan"
              className="flex h-7 w-7 items-center justify-center border-l border-black/[0.08] text-[#5A5852] hover:bg-black/[0.05] dark:border-white/[0.1] dark:text-[#B4B3AE]"
            >
              <RotateCcw className="h-3.5 w-3.5" />
            </button>
          </div>

          <button
            type="button"
            data-testid="canvas-exit-btn"
            onClick={onExitCanvas}
            className="inline-flex h-7 items-center gap-1.5 rounded-md border border-black/[0.12] bg-[#37352F] px-2.5 text-xs font-medium text-white whitespace-nowrap shrink-0 transition-colors hover:bg-[#262520] dark:bg-[#E6E5E1] dark:text-[#191919] dark:hover:bg-white"
          >
            {hasDatabase ? 'Table View' : 'Document View'}
          </button>
        </div>
      </div>

      {/* Spatial Dot-Grid Stage */}
      <div
        ref={surfaceRef}
        data-testid="spatial-canvas-surface"
        onPointerDown={startPanCanvas}
        onWheel={(e) => {
          if (e.ctrlKey || e.metaKey) {
            e.preventDefault();
            adjustZoom(e.deltaY > 0 ? -0.08 : 0.08);
          }
        }}
        className="relative flex-1 cursor-grab overflow-auto active:cursor-grabbing"
        style={{
          backgroundImage:
            'radial-gradient(circle, rgba(55,53,47,0.16) 1px, transparent 1px)',
          backgroundSize: `${Math.max(12, Math.round(CANVAS_GRID_SIZE * viewport.zoom))}px ${Math.max(
            12,
            Math.round(CANVAS_GRID_SIZE * viewport.zoom)
          )}px`,
          backgroundPosition: `${viewport.panX}px ${viewport.panY}px`,
        }}
      >
        <div
          className="relative origin-top-left"
          style={{
            width: `${contentBounds.width}px`,
            height: `${contentBounds.height}px`,
            transform: `translate3d(${viewport.panX}px, ${viewport.panY}px, 0) scale(${viewport.zoom})`,
          }}
        >
          {/* SVG Connection Edges Layer */}
          <svg
            width={contentBounds.width}
            height={contentBounds.height}
            className="pointer-events-none absolute inset-0 overflow-visible"
          >
            <defs>
              <marker
                id="folio-canvas-arrow"
                viewBox="0 0 10 10"
                refX="8"
                refY="5"
                markerWidth="6"
                markerHeight="6"
                orient="auto-start-reverse"
              >
                <path d="M 0 1 L 10 5 L 0 9 z" fill="#2383E2" />
              </marker>
            </defs>
            {edges.map((edge) => {
              const from = activeBoxes[edge.fromId];
              const to = activeBoxes[edge.toId];
              if (!from || !to) return null;
              const { pathD, midX, midY } = computeSmartConnectorPath(
                from,
                to,
                edge.routing ?? connectorRouting
              );
              return (
                <g key={edge.id}>
                  <path
                    d={pathD}
                    fill="none"
                    stroke="#2383E2"
                    strokeWidth="2"
                    strokeOpacity="0.65"
                    markerEnd="url(#folio-canvas-arrow)"
                  />
                  {!readOnly && (
                    <g
                      className="pointer-events-auto cursor-pointer"
                      onClick={() => onRemoveEdge(edge.id)}
                    >
                      <circle cx={midX} cy={midY} r="9" fill="#FFFFFF" stroke="#2383E2" strokeWidth="1.5" />
                      <text
                        x={midX}
                        y={midY + 3.5}
                        textAnchor="middle"
                        fontSize="10"
                        fill="#2383E2"
                        fontFamily="monospace"
                      >
                        ×
                      </text>
                    </g>
                  )}
                </g>
              );
            })}
          </svg>

          {/* Database Row Spatial Cards */}
          {isDatabaseCanvas &&
            page.database &&
            orderedRows.map((row: DatabaseRow) => {
              const box = activeBoxes[row.id];
              if (!box) return null;
              const isSelected = selectedId === row.id;
              const isSource = pendingConnectFrom === row.id;
              const titleProp = page.database!.properties.find((p) => p.type === 'title');
              const statusProp = page.database!.properties.find(
                (p) => p.type === 'status' || p.type === 'select'
              );
              const extraProps = page.database!.properties.filter(
                (p) => p.id !== titleProp?.id && p.id !== statusProp?.id
              );

              return (
                <article
                  key={row.id}
                  data-testid={`canvas-card-${row.id}`}
                  data-x={box.x}
                  data-y={box.y}
                  data-width={box.width}
                  data-height={box.height}
                  onClick={() => {
                    setSelectedId(row.id);
                    handleCardConnectClick(row.id);
                  }}
                  className={`absolute flex flex-col overflow-hidden rounded-lg border bg-white shadow-xs transition-shadow dark:bg-[#1F1F1F] ${
                    isSource
                      ? 'border-[#2383E2] ring-2 ring-[#2383E2]/35'
                      : isSelected
                        ? 'border-[#2383E2] shadow-md'
                        : 'border-black/[0.11] hover:border-black/[0.22] dark:border-white/[0.12] dark:hover:border-white/[0.24]'
                  }`}
                  style={{
                    left: `${box.x}px`,
                    top: `${box.y}px`,
                    width: `${box.width}px`,
                    height: `${box.height}px`,
                    zIndex: box.zIndex ?? 1,
                  }}
                >
                  {/* Card Drag Handle Header */}
                  <div
                    data-testid={`canvas-drag-${row.id}`}
                    onPointerDown={(e) => startDragCard(e, row.id)}
                    className={`flex h-8 shrink-0 select-none items-center justify-between gap-2 border-b border-black/[0.06] bg-[#FBFBFA] px-2.5 dark:border-white/[0.08] dark:bg-[#262626] ${
                      readOnly ? 'cursor-default' : 'cursor-move'
                    }`}
                  >
                    <div className="flex min-w-0 items-center gap-1.5">
                      {!readOnly && <GripHorizontal className="h-3.5 w-3.5 shrink-0 text-[#9B9A97]" />}
                      {statusProp && onUpdateDatabaseRow && !readOnly ? (
                        <select
                          aria-label={`Change ${statusProp.name}`}
                          value={String(row.properties[statusProp.id] ?? '')}
                          onPointerDown={(e) => e.stopPropagation()}
                          onChange={(e) => onUpdateDatabaseRow(row.id, statusProp.id, e.target.value)}
                          className="max-w-[120px] truncate bg-transparent text-[11px] font-medium text-[#5A5852] outline-none dark:text-[#C5C4BF]"
                        >
                          {(statusProp.options ?? []).map((opt) => (
                            <option key={opt} value={opt} className="bg-white text-[#37352F] dark:bg-[#222] dark:text-white">
                              {opt}
                            </option>
                          ))}
                        </select>
                      ) : (
                        <span className="truncate text-[11px] font-medium text-[#787774]">
                          {statusProp ? String(row.properties[statusProp.id] ?? 'Record') : 'Record'}
                        </span>
                      )}
                    </div>
                    <div className="flex items-center gap-1.5">
                      <span className="font-mono text-[10px] tabular-nums text-[#9B9A97]">
                        {box.x},{box.y} · {box.width}×{box.height}
                      </span>
                      {!readOnly && onDeleteDatabaseRow && (
                        <button
                          type="button"
                          onPointerDown={(e) => e.stopPropagation()}
                          onClick={(e) => {
                            e.stopPropagation();
                            onDeleteDatabaseRow(row.id);
                          }}
                          aria-label="Delete database record"
                          className="rounded p-0.5 text-[#9B9A97] hover:bg-red-50 hover:text-red-600 dark:hover:bg-red-950/40 dark:hover:text-red-400"
                        >
                          <Trash2 className="h-3 w-3" />
                        </button>
                      )}
                    </div>
                  </div>

                  {/* Card Body: Inline Editable Database Properties */}
                  <div className="flex-1 space-y-2 overflow-y-auto p-3">
                    {titleProp &&
                      (readOnly || !onUpdateDatabaseRow ? (
                        <div className="text-sm font-semibold text-[#37352F] dark:text-[#F1F1EF]">
                          {String(row.properties[titleProp.id] ?? 'Untitled')}
                        </div>
                      ) : (
                        <input
                          type="text"
                          aria-label="Record title"
                          value={String(row.properties[titleProp.id] ?? '')}
                          onPointerDown={(e) => e.stopPropagation()}
                          onChange={(e) => onUpdateDatabaseRow(row.id, titleProp.id, e.target.value)}
                          className="w-full bg-transparent text-sm font-semibold text-[#37352F] outline-none focus:underline dark:text-[#F1F1EF]"
                        />
                      ))}

                    <div className="space-y-1.5 text-xs">
                      {extraProps.slice(0, 5).map((prop) => {
                        const rawVal = row.properties[prop.id];
                        if (prop.type === 'formula') {
                          const computed = evaluateDatabaseFormula(
                            prop.formula || '',
                            row,
                            page.database!.properties
                          );
                          return (
                            <div key={prop.id} className="flex items-center justify-between gap-2">
                              <span className="truncate text-[#787774]">{prop.name}</span>
                              <span className="font-mono font-medium tabular-nums text-[#37352F] dark:text-[#E6E5E1]">
                                {formatFormulaOutput(computed, prop.format)}
                              </span>
                            </div>
                          );
                        }
                        if (prop.type === 'checkbox' && onUpdateDatabaseRow) {
                          return (
                            <label
                              key={prop.id}
                              onPointerDown={(e) => e.stopPropagation()}
                              className="flex items-center justify-between gap-2"
                            >
                              <span className="truncate text-[#787774]">{prop.name}</span>
                              <input
                                type="checkbox"
                                disabled={readOnly}
                                checked={Boolean(rawVal)}
                                onChange={(e) => {
                                  if (!readOnly) onUpdateDatabaseRow(row.id, prop.id, e.target.checked);
                                }}
                                className="h-3.5 w-3.5 accent-[#2383E2]"
                              />
                            </label>
                          );
                        }
                        if (prop.type === 'number' && onUpdateDatabaseRow && !readOnly) {
                          return (
                            <div key={prop.id} className="flex items-center justify-between gap-2">
                              <span className="truncate text-[#787774]">{prop.name}</span>
                              <input
                                type="number"
                                aria-label={prop.name}
                                value={rawVal === '' || rawVal === undefined ? '' : Number(rawVal)}
                                onPointerDown={(e) => e.stopPropagation()}
                                onChange={(e) =>
                                  onUpdateDatabaseRow(
                                    row.id,
                                    prop.id,
                                    e.target.value === '' ? '' : Number(e.target.value)
                                  )
                                }
                                className="w-24 rounded border border-transparent bg-black/[0.03] px-1.5 py-0.5 text-right font-mono text-xs tabular-nums text-[#37352F] outline-none focus:border-[#2383E2] dark:bg-white/[0.06] dark:text-[#E6E5E1]"
                              />
                            </div>
                          );
                        }
                        return (
                          <div key={prop.id} className="flex items-center justify-between gap-2">
                            <span className="truncate text-[#787774]">{prop.name}</span>
                            <span className="max-w-[160px] truncate text-right text-[#37352F] dark:text-[#E6E5E1]">
                              {Array.isArray(rawVal) ? rawVal.join(', ') : String(rawVal ?? '—')}
                            </span>
                          </div>
                        );
                      })}
                    </div>
                  </div>

                  {/* Resize Corner Handle */}
                  {!readOnly && (
                    <button
                      type="button"
                      data-testid={`canvas-resize-${row.id}`}
                      aria-label={`Resize card ${row.id}`}
                      onPointerDown={(e) => startResizeCard(e, row.id)}
                      className="absolute right-0 bottom-0 flex h-5 w-5 cursor-nwse-resize items-end justify-end p-1 text-[#9B9A97] hover:text-[#2383E2]"
                    >
                      <span className="block h-2 w-2 border-r-2 border-b-2 border-current" />
                    </button>
                  )}
                </article>
              );
            })}

          {/* Markdown / Document Block Spatial Cards */}
          {!isDatabaseCanvas &&
            orderedBlocks.map((block: NotionBlock) => {
              const box = activeBoxes[block.id];
              if (!box) return null;
              const isSelected = selectedId === block.id;
              const isSource = pendingConnectFrom === block.id;
              const tint = block.bgColor ?? box.color ?? 'default';

              return (
                <article
                  key={block.id}
                  data-testid={`canvas-card-${block.id}`}
                  data-x={box.x}
                  data-y={box.y}
                  data-width={box.width}
                  data-height={box.height}
                  onClick={() => {
                    setSelectedId(block.id);
                    handleCardConnectClick(block.id);
                  }}
                  className={`absolute flex flex-col overflow-hidden rounded-lg border shadow-xs transition-shadow ${
                    CARD_TINT_CLASSES[tint]
                  } ${
                    isSource
                      ? 'border-[#2383E2] ring-2 ring-[#2383E2]/35'
                      : isSelected
                        ? 'border-[#2383E2] shadow-md'
                        : ''
                  }`}
                  style={{
                    left: `${box.x}px`,
                    top: `${box.y}px`,
                    width: `${box.width}px`,
                    height: `${box.height}px`,
                    zIndex: box.zIndex ?? 1,
                  }}
                >
                  {/* Drag Handle Header */}
                  <div
                    data-testid={`canvas-drag-${block.id}`}
                    onPointerDown={(e) => startDragCard(e, block.id)}
                    className={`flex h-8 shrink-0 select-none items-center justify-between gap-2 border-b border-black/[0.06] bg-black/[0.02] px-2.5 dark:border-white/[0.07] dark:bg-white/[0.03] ${
                      readOnly ? 'cursor-default' : 'cursor-move'
                    }`}
                  >
                    <div className="flex items-center gap-1.5">
                      {!readOnly && <GripHorizontal className="h-3.5 w-3.5 text-[#9B9A97]" />}
                      <span className="text-[11px] font-medium capitalize text-[#787774]">
                        {block.type.replace('_', ' ')}
                      </span>
                    </div>
                    <div className="flex items-center gap-1.5">
                      <span className="font-mono text-[10px] tabular-nums text-[#9B9A97]">
                        {box.x},{box.y} · {box.width}×{box.height}
                      </span>
                      {!readOnly && isSelected && (
                        <div className="flex items-center gap-0.5" onPointerDown={(e) => e.stopPropagation()}>
                          {TINT_OPTIONS.map((t) => (
                            <button
                              key={t.key}
                              type="button"
                              aria-label={`Set card tint ${t.label}`}
                              onClick={() => onUpdateBlock(block.id, { bgColor: t.key })}
                              className={`h-3 w-3 rounded-full border ${
                                tint === t.key ? 'border-[#2383E2] scale-110' : 'border-black/20'
                              }`}
                              style={{ backgroundColor: t.swatch }}
                            />
                          ))}
                        </div>
                      )}
                      {!readOnly && (
                        <button
                          type="button"
                          onPointerDown={(e) => e.stopPropagation()}
                          onClick={(e) => {
                            e.stopPropagation();
                            onDeleteBlock(block.id);
                          }}
                          aria-label={`Delete block ${block.id}`}
                          className="rounded p-0.5 text-[#9B9A97] hover:bg-red-50 hover:text-red-600 dark:hover:bg-red-950/40 dark:hover:text-red-400"
                        >
                          <Trash2 className="h-3 w-3" />
                        </button>
                      )}
                    </div>
                  </div>

                  {/* Block Card Editable Body */}
                  <div className="flex flex-1 flex-col overflow-hidden p-3">
                    {block.type === 'todo' ? (
                      <div className="flex items-start gap-2">
                        <input
                          type="checkbox"
                          disabled={readOnly}
                          checked={Boolean(block.checked)}
                          onPointerDown={(e) => e.stopPropagation()}
                          onChange={(e) => {
                            if (!readOnly) onUpdateBlock(block.id, { checked: e.target.checked });
                          }}
                          className="mt-1 h-4 w-4 accent-[#2383E2]"
                        />
                        <textarea
                          aria-label="Checklist block text"
                          readOnly={readOnly}
                          value={block.content}
                          onPointerDown={(e) => e.stopPropagation()}
                          onChange={(e) => {
                            if (!readOnly) onUpdateBlock(block.id, { content: e.target.value });
                          }}
                          className={`h-full w-full flex-1 resize-none bg-transparent text-xs leading-relaxed outline-none ${
                            block.checked
                              ? 'line-through text-[#9B9A97]'
                              : 'text-[#37352F] dark:text-[#E6E5E1]'
                          }`}
                        />
                      </div>
                    ) : block.type === 'divider' ? (
                      <div className="flex flex-1 items-center">
                        <hr className="w-full border-t border-black/[0.15] dark:border-white/[0.15]" />
                      </div>
                    ) : (
                      <textarea
                        aria-label="Spatial block content"
                        readOnly={readOnly}
                        value={block.content}
                        onPointerDown={(e) => e.stopPropagation()}
                        onChange={(e) => {
                          if (!readOnly) onUpdateBlock(block.id, { content: e.target.value });
                        }}
                        placeholder={readOnly ? '' : 'Write note...'}
                        className={`h-full w-full flex-1 resize-none bg-transparent outline-none ${
                          block.type === 'heading1'
                            ? 'text-base font-bold text-[#37352F] dark:text-white'
                            : block.type === 'heading2' || block.type === 'heading3'
                              ? 'text-sm font-semibold text-[#37352F] dark:text-white'
                              : block.type === 'code'
                                ? 'font-mono text-[11.5px] leading-relaxed text-[#37352F] dark:text-[#E6E5E1]'
                                : 'text-xs leading-relaxed text-[#37352F] dark:text-[#E6E5E1]'
                        }`}
                      />
                    )}
                  </div>

                  {/* Resize Handle */}
                  {!readOnly && (
                    <button
                      type="button"
                      data-testid={`canvas-resize-${block.id}`}
                      aria-label={`Resize block ${block.id}`}
                      onPointerDown={(e) => startResizeCard(e, block.id)}
                      className="absolute right-0 bottom-0 flex h-5 w-5 cursor-nwse-resize items-end justify-end p-1 text-[#9B9A97] hover:text-[#2383E2]"
                    >
                      <span className="block h-2 w-2 border-r-2 border-b-2 border-current" />
                    </button>
                  )}
                </article>
              );
            })}

          {/* Freehand Ink & Annotation SVG Layer */}
          <svg
            data-testid="canvas-ink-layer"
            data-stroke-count={(page.canvasStrokes ?? []).filter((s) => !s.deleted).length}
            width={contentBounds.width}
            height={contentBounds.height}
            onPointerDown={(e) => {
              if (!inkMode || readOnly || e.button !== 0 || !surfaceRef.current) return;
              e.stopPropagation();
              try {
                e.currentTarget.setPointerCapture(e.pointerId);
              } catch {
                // Synthetic mouse events in headless tests may lack pointerId capture
              }
              const rect = surfaceRef.current.getBoundingClientRect();
              const stageX =
                (e.clientX - rect.left + surfaceRef.current.scrollLeft - viewport.panX) /
                (viewport.zoom || 1);
              const stageY =
                (e.clientY - rect.top + surfaceRef.current.scrollTop - viewport.panY) /
                (viewport.zoom || 1);
              setDraftPoints([{ x: stageX, y: stageY }]);
            }}
            onPointerMove={(e) => {
              if (!draftPoints || !inkMode || readOnly || !surfaceRef.current) return;
              e.stopPropagation();
              const rect = surfaceRef.current.getBoundingClientRect();
              const stageX =
                (e.clientX - rect.left + surfaceRef.current.scrollLeft - viewport.panX) /
                (viewport.zoom || 1);
              const stageY =
                (e.clientY - rect.top + surfaceRef.current.scrollTop - viewport.panY) /
                (viewport.zoom || 1);
              setDraftPoints((prev) => (prev ? [...prev, { x: stageX, y: stageY }] : null));
            }}
            onPointerUp={(e) => {
              if (!draftPoints || !inkMode || readOnly) return;
              e.stopPropagation();
              if (draftPoints.length > 0) {
                const live = (page.canvasStrokes ?? []).filter((s) => !s.deleted);
                const nextStroke: CanvasInkStroke = {
                  id: `ink_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
                  points: draftPoints,
                  color: inkColor,
                  width: 2.5,
                  hlc: '',
                };
                onUpdateCanvasStrokes?.([...live, nextStroke]);
              }
              setDraftPoints(null);
            }}
            className={`absolute inset-0 overflow-visible ${
              inkMode && !readOnly
                ? 'pointer-events-auto z-30 cursor-crosshair'
                : 'pointer-events-none z-20'
            }`}
          >
            {(page.canvasStrokes ?? [])
              .filter((s) => !s.deleted)
              .map((stroke) => (
                <path
                  key={stroke.id}
                  d={inkStrokeToSvgPath(stroke.points)}
                  fill="none"
                  stroke={stroke.color || '#2383E2'}
                  strokeWidth={stroke.width || 2.5}
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              ))}
            {draftPoints && draftPoints.length > 0 && (
              <path
                d={inkStrokeToSvgPath(draftPoints)}
                fill="none"
                stroke={inkColor}
                strokeWidth={2.5}
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            )}
          </svg>

          {itemCount === 0 && (
            <div className="absolute top-24 left-24 max-w-sm rounded-lg border border-black/[0.1] bg-white p-6 text-center dark:border-white/[0.1] dark:bg-[#1E1E1E]">
              <p className="text-sm font-medium text-[#37352F] dark:text-white">
                This spatial canvas is empty
              </p>
              <p className="mt-1 text-xs text-[#787774]">
                {readOnly
                  ? 'Unlock this page to add spatial cards.'
                  : 'Add a card to start arranging ideas spatially. Positions and sizes persist automatically.'}
              </p>
              {!readOnly && (
                <button
                  type="button"
                  onClick={handleAddSpatialCard}
                  className="mt-3 inline-flex items-center gap-1.5 rounded-md bg-[#2383E2] px-3 py-1.5 text-xs font-medium text-white"
                >
                  <Plus className="h-3.5 w-3.5" />
                  Add First Card
                </button>
              )}
            </div>
          )}
        </div>

        {/* Quiet Edge Count Hint when Connect Mode Active */}
        {connectMode && (
          <div className="pointer-events-none fixed bottom-5 left-1/2 z-30 -translate-x-1/2 rounded-md border border-[#2383E2]/35 bg-white px-3.5 py-2 text-xs font-medium text-[#1A5FA8] shadow-md dark:bg-[#1E242E] dark:text-[#7EB9F0]">
            {pendingConnectFrom
              ? 'Select a second card to create a connection (click × on any line to unlink)'
              : 'Click a starting card to draw a connection'}
          </div>
        )}
        {edges.length > 0 && !connectMode && (
          <div className="pointer-events-none fixed right-5 bottom-5 z-20 flex items-center gap-1.5 rounded-md border border-black/[0.08] bg-white/90 px-2.5 py-1 text-[11px] text-[#787774] backdrop-blur-xs dark:border-white/[0.1] dark:bg-[#1E1E1E]/90">
            <Unlink className="h-3 w-3" />
            <span className="font-mono tabular-nums">{edges.length}</span> connection{edges.length === 1 ? '' : 's'}
          </div>
        )}
      </div>
    </div>
  );
}
