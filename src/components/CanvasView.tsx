import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowDown,
  CornerDownRight,
  ExternalLink,
  FileText,
  GitBranch,
  Grid3X3,
  GripHorizontal,
  LayoutGrid,
  Link2,
  ListTree,
  Lock,
  Maximize2,
  Minus,
  Move,
  PenTool,
  Plus,
  RotateCcw,
  Table2,
  Trash2,
  X,
} from 'lucide-react';
import type {
  BlockColor,
  CanvasEdge,
  CanvasInkPoint,
  CanvasInkStroke,
  CanvasNodeStyle,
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
import {
  computeFitToScreenViewport,
  computeHiddenByCollapsedBranches,
  computeMindMapBranchPath,
  computeMindMapTreeLayout,
  extractWikiLinkTargets,
  getSubtreeNodeIds,
  inferBlockMindMapEdges,
  inferDatabaseMindMapEdges,
  parseOutlineTextToMindMapSpec,
  type MindMapDirection,
} from '../lib/mindMapEngine';

interface CanvasViewProps {
  page: NotionPage;
  allPages?: Record<string, NotionPage>;
  readOnly?: boolean;
  onExitCanvas: () => void;
  onOpenLinkedPage?: (pageId: string) => void;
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
  onAddEdge: (
    fromId: string,
    toId: string,
    label?: string,
    kind?: 'manual' | 'mindmap'
  ) => void;
  onSetEdges?: (edges: CanvasEdge[]) => void;
  onUpdateEdgeLabel?: (edgeId: string, label: string) => void;
  onRemoveEdge: (edgeId: string) => void;
}

const CARD_TINT_CLASSES: Record<BlockColor, string> = {
  default: 'bg-white border-black/[0.11] dark:bg-[#1F1F1F] dark:border-white/[0.12]',
  gray: 'bg-[#F7F6F3] border-black/[0.12] dark:bg-[#242424] dark:border-white/[0.14]',
  amber: 'bg-[#FFFDF5] border-[#D9730D]/35 dark:bg-[#2B2419] dark:border-[#D9730D]/40',
  blue: 'bg-[#F5F9FF] border-[#2383E2]/35 dark:bg-[#192330] dark:border-[#2383E2]/40',
  green: 'bg-[#F4FBF8] border-[#0F7B6C]/35 dark:bg-[#172824] dark:border-[#0F7B6C]/40',
  rose: 'bg-[#FFF7F8] border-[#D44C47]/35 dark:bg-[#2C1B1E] dark:border-[#D44C47]/40',
};

const STICKY_TINT_CLASSES: Record<BlockColor, string> = {
  default: 'bg-[#FFF9DB] border-[#E5C453]/55 dark:bg-[#332B14] dark:border-[#D9A520]/45',
  gray: 'bg-[#F3F2EE] border-black/[0.14] dark:bg-[#2A2A28] dark:border-white/[0.16]',
  amber: 'bg-[#FFF3BF] border-[#D9730D]/40 dark:bg-[#362912] dark:border-[#D9730D]/45',
  blue: 'bg-[#E7F5FF] border-[#2383E2]/38 dark:bg-[#16283B] dark:border-[#2383E2]/45',
  green: 'bg-[#E6FCF5] border-[#0F7B6C]/38 dark:bg-[#142D26] dark:border-[#0F7B6C]/45',
  rose: 'bg-[#FFF0F3] border-[#D44C47]/38 dark:bg-[#351B20] dark:border-[#D44C47]/45',
};

const TINT_OPTIONS: Array<{ key: BlockColor; swatch: string; label: string }> = [
  { key: 'default', swatch: '#FFFFFF', label: 'White' },
  { key: 'gray', swatch: '#EDEDEA', label: 'Warm Gray' },
  { key: 'blue', swatch: '#D6E8FB', label: 'Blue' },
  { key: 'green', swatch: '#D3EFE9', label: 'Green' },
  { key: 'amber', swatch: '#FBE8C8', label: 'Amber' },
  { key: 'rose', swatch: '#FAD8DA', label: 'Rose' },
];

const NODE_STYLE_OPTIONS: Array<{ key: CanvasNodeStyle; label: string }> = [
  { key: 'card', label: 'Card' },
  { key: 'pill', label: 'Pill' },
  { key: 'sticky', label: 'Sticky' },
  { key: 'frame', label: 'Frame' },
];

type InteractionState =
  | {
      kind: 'drag-card';
      itemId: string;
      startClientX: number;
      startClientY: number;
      originBoxes: Record<string, SpatialBox>;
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

function formatFormulaOutput(
  value: string | number,
  format?: 'number' | 'currency' | 'percent'
): string {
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
  allPages,
  readOnly = false,
  onExitCanvas,
  onOpenLinkedPage,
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
  onSetEdges,
  onUpdateEdgeLabel,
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
  const [mindMapDirection, setMindMapDirection] = useState<MindMapDirection>('LR');
  const [moveSubtreeTogether, setMoveSubtreeTogether] = useState<boolean>(true);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [editingEdgeId, setEditingEdgeId] = useState<string | null>(null);
  const [edgeLabelDraft, setEdgeLabelDraft] = useState<string>('');
  const [outlineModalOpen, setOutlineModalOpen] = useState<boolean>(false);
  const [outlineDraft, setOutlineDraft] = useState<string>('');
  const [outlineError, setOutlineError] = useState<string | null>(null);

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
    setEditingEdgeId(null);
    setOutlineModalOpen(false);
    setOutlineError(null);
  }, [page.id, Boolean(page.database)]);

  const orderedBlocks = useMemo(() => getOrderedBlocks(page), [page]);
  const orderedRows = useMemo(
    () => (page.database ? getOrderedRows(page.database) : []),
    [page.database]
  );

  const isDatabaseCanvas = surfaceSource === 'database' && Boolean(page.database);

  const orderedItemIds = useMemo(
    () => (isDatabaseCanvas ? orderedRows.map((r) => r.id) : orderedBlocks.map((b) => b.id)),
    [isDatabaseCanvas, orderedBlocks, orderedRows]
  );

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

  const allValidEdges: CanvasEdge[] = useMemo(() => {
    const raw = page.canvasEdges ?? [];
    return raw.filter((e) => Boolean(activeBoxes[e.fromId]) && Boolean(activeBoxes[e.toId]));
  }, [page.canvasEdges, activeBoxes]);

  const { hiddenNodeIds, descendantCountByNode, parentByNode } = useMemo(
    () => computeHiddenByCollapsedBranches(orderedItemIds, allValidEdges, activeBoxes),
    [orderedItemIds, allValidEdges, activeBoxes]
  );

  const visibleBoxesList = useMemo(
    () =>
      orderedItemIds
        .filter((id) => !hiddenNodeIds.has(id) && Boolean(activeBoxes[id]))
        .map((id) => activeBoxes[id]),
    [orderedItemIds, hiddenNodeIds, activeBoxes]
  );

  const visibleEdges = useMemo(
    () =>
      allValidEdges.filter(
        (e) => !hiddenNodeIds.has(e.fromId) && !hiddenNodeIds.has(e.toId)
      ),
    [allValidEdges, hiddenNodeIds]
  );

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

  // Page lookup by title for `[[Page Title]]` portal chips inside spatial nodes
  const pageIdByLowerTitle = useMemo(() => {
    const map = new Map<string, { id: string; title: string; icon: string }>();
    if (!allPages) return map;
    for (const pg of Object.values(allPages)) {
      if (!pg.isTrashed && pg.title.trim()) {
        map.set(pg.title.trim().toLowerCase(), {
          id: pg.id,
          title: pg.title,
          icon: pg.icon || '📄',
        });
      }
    }
    return map;
  }, [allPages]);

  const persistBatchBoxes = (updates: Record<string, SpatialBox>) => {
    if (isDatabaseCanvas && onBatchUpdateRowsSpatial) {
      onBatchUpdateRowsSpatial(updates);
    } else {
      onBatchUpdateBlocksSpatial(updates);
    }
  };

  const persistSingleBox = (itemId: string, box: SpatialBox) => {
    if (isDatabaseCanvas && onUpdateDatabaseRowSpatial) {
      onUpdateDatabaseRowSpatial(itemId, box);
    } else {
      onUpdateBlockSpatial(itemId, box);
    }
  };

  // Global pointer move/up listeners for smooth 60fps drag (including connected subtree!), resize, and pan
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
        const nextOverrides: Record<string, SpatialBox> = { ...liveOverridesRef.current };
        for (const [id, origin] of Object.entries(active.originBoxes)) {
          nextOverrides[id] = clampSpatialBox(
            {
              ...origin,
              x: snapCoordinate(origin.x + dx, snapToGrid, CANVAS_GRID_SIZE),
              y: snapCoordinate(origin.y + dy, snapToGrid, CANVAS_GRID_SIZE),
            },
            false
          );
        }
        liveOverridesRef.current = nextOverrides;
        setLiveOverrides(nextOverrides);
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

      if (active.kind === 'drag-card') {
        const movedIds = Object.keys(active.originBoxes);
        const batch: Record<string, SpatialBox> = {};
        for (const id of movedIds) {
          const finalBox = liveOverridesRef.current[id];
          if (finalBox) batch[id] = finalBox;
        }
        if (Object.keys(batch).length === 1) {
          const singleId = Object.keys(batch)[0];
          persistSingleBox(singleId, batch[singleId]);
        } else if (Object.keys(batch).length > 1) {
          persistBatchBoxes(batch);
        }
        const rest = { ...liveOverridesRef.current };
        for (const id of movedIds) delete rest[id];
        liveOverridesRef.current = rest;
        setLiveOverrides(rest);
        return;
      }

      const finalBox = liveOverridesRef.current[active.itemId];
      if (finalBox) {
        persistSingleBox(active.itemId, finalBox);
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
    onBatchUpdateBlocksSpatial,
    onBatchUpdateRowsSpatial,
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

    const movedIds =
      moveSubtreeTogether && !e.altKey
        ? getSubtreeNodeIds(itemId, allValidEdges)
        : [itemId];

    const originBoxes: Record<string, SpatialBox> = {};
    movedIds.forEach((id, idx) => {
      const b = activeBoxes[id];
      if (b) {
        originBoxes[id] = {
          ...b,
          zIndex: b.nodeStyle === 'frame' ? 0 : maxZIndex + 1 + idx,
        };
      }
    });

    interactionRef.current = {
      kind: 'drag-card',
      itemId,
      startClientX: e.clientX,
      startClientY: e.clientY,
      originBoxes,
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
      originBox: { ...box, zIndex: box.nodeStyle === 'frame' ? 0 : maxZIndex + 1 },
    };
  };

  const startPanCanvas = (e: React.PointerEvent) => {
    if (e.button !== 0) return;
    if (e.target !== e.currentTarget) return;
    setSelectedId(null);
    setEditingEdgeId(null);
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
      onAddEdge(pendingConnectFrom, itemId, undefined, 'manual');
    }
    setPendingConnectFrom(null);
  };

  const handleFitView = (overrideBoxes?: SpatialBox[]) => {
    const targetList = overrideBoxes ?? visibleBoxesList;
    if (targetList.length === 0) {
      const fallback: CanvasViewport = { panX: 0, panY: 0, zoom: 1 };
      setViewport(fallback);
      onUpdateViewport(fallback);
      return;
    }
    const rect = surfaceRef.current?.getBoundingClientRect();
    const w = rect?.width || 1120;
    const h = rect?.height || 720;
    const fitted = computeFitToScreenViewport(targetList, w, h);
    setViewport(fitted);
    onUpdateViewport(fitted);
  };

  const handleAutoMindMap = (direction: MindMapDirection) => {
    if (readOnly || orderedItemIds.length === 0) return;
    setMindMapDirection(direction);

    const inferredEdges =
      isDatabaseCanvas && page.database
        ? inferDatabaseMindMapEdges(orderedRows, page.database.properties, allValidEdges)
        : inferBlockMindMapEdges(orderedBlocks, allValidEdges);

    if (onSetEdges) {
      onSetEdges(inferredEdges);
    } else {
      for (const edge of inferredEdges) {
        if (!allValidEdges.some((e) => e.fromId === edge.fromId && e.toId === edge.toId)) {
          onAddEdge(edge.fromId, edge.toId, edge.label, edge.kind ?? 'mindmap');
        }
      }
    }

    // Expand collapsed branches when running full auto-layout so the complete tree is framed
    const uncollapsedCurrent: Record<string, SpatialBox> = {};
    for (const [id, b] of Object.entries(activeBoxes)) {
      uncollapsedCurrent[id] = { ...b, collapsedBranch: false };
    }

    const arranged = computeMindMapTreeLayout(orderedItemIds, inferredEdges, uncollapsedCurrent, {
      direction,
      applyPillStyle: !isDatabaseCanvas,
    });
    persistBatchBoxes(arranged);
    handleFitView(Object.values(arranged));
  };

  const handleTidyGrid = () => {
    if (readOnly) return;
    const resetStyleBoxes: Record<string, SpatialBox> = {};
    for (const [id, b] of Object.entries(activeBoxes)) {
      resetStyleBoxes[id] = {
        ...b,
        nodeStyle: b.nodeStyle === 'pill' ? 'card' : b.nodeStyle,
        height: Math.max(120, b.height),
      };
    }
    const arranged = autoArrangeSpatialBoxes(orderedItemIds, resetStyleBoxes, 3);
    persistBatchBoxes(arranged);
    handleFitView(Object.values(arranged));
  };

  const handleAddSpatialCard = (initialStyle: CanvasNodeStyle = 'card') => {
    if (readOnly) return;
    const offset = Object.keys(activeBoxes).length % 6;
    const targetBox = clampSpatialBox(
      {
        x: Math.max(48, Math.round(-viewport.panX / (viewport.zoom || 1)) + 80 + offset * 28),
        y: Math.max(48, Math.round(-viewport.panY / (viewport.zoom || 1)) + 80 + offset * 24),
        width: initialStyle === 'frame' ? 520 : initialStyle === 'pill' ? 250 : 320,
        height:
          initialStyle === 'frame'
            ? 340
            : initialStyle === 'pill'
              ? 74
              : isDatabaseCanvas
                ? 216
                : 148,
        zIndex: initialStyle === 'frame' ? 0 : maxZIndex + 1,
        nodeStyle: initialStyle,
        color: initialStyle === 'sticky' ? 'amber' : 'default',
      },
      snapToGrid
    );

    if (isDatabaseCanvas && onAddDatabaseRow && onUpdateDatabaseRowSpatial) {
      const newRowId = onAddDatabaseRow();
      onUpdateDatabaseRowSpatial(newRowId, targetBox);
      setSelectedId(newRowId);
    } else {
      const lastBlockId =
        orderedBlocks.length > 0 ? orderedBlocks[orderedBlocks.length - 1].id : null;
      const newBlockId = onAddBlock(lastBlockId, {
        type: initialStyle === 'frame' ? 'heading2' : 'paragraph',
        content: initialStyle === 'frame' ? 'Section Frame' : 'New node...',
        canvas: targetBox,
      });
      onUpdateBlockSpatial(newBlockId, targetBox);
      setSelectedId(newBlockId);
    }
  };

  const handleSpawnChildNode = (parentIdOverride?: string) => {
    if (readOnly) return;
    const parentId = parentIdOverride ?? selectedId;
    if (!parentId || !activeBoxes[parentId]) {
      handleAddSpatialCard('pill');
      return;
    }

    const parentBox = activeBoxes[parentId];
    if (parentBox.collapsedBranch) {
      persistSingleBox(parentId, { ...parentBox, collapsedBranch: false });
    }

    const existingChildren = allValidEdges
      .filter((e) => e.fromId === parentId)
      .map((e) => activeBoxes[e.toId])
      .filter(Boolean);

    const childStyle: CanvasNodeStyle =
      isDatabaseCanvas ? 'card' : parentBox.nodeStyle === 'sticky' ? 'sticky' : 'pill';
    const childW = childStyle === 'pill' ? 250 : 300;
    const childH = childStyle === 'pill' ? 74 : isDatabaseCanvas ? 216 : 132;

    let targetX = parentBox.x + parentBox.width + 108;
    let targetY = parentBox.y;

    if (mindMapDirection === 'TB') {
      targetY = parentBox.y + parentBox.height + 92;
      if (existingChildren.length > 0) {
        const maxRight = Math.max(...existingChildren.map((c) => c.x + c.width));
        targetX = maxRight + 28;
      } else {
        targetX = parentBox.x;
      }
    } else if (existingChildren.length > 0) {
      const maxBottom = Math.max(...existingChildren.map((c) => c.y + c.height));
      targetY = maxBottom + 24;
    }

    const childBox = clampSpatialBox(
      {
        x: targetX,
        y: targetY,
        width: childW,
        height: childH,
        zIndex: maxZIndex + 1,
        nodeStyle: childStyle,
        color: parentBox.color && parentBox.color !== 'default' ? parentBox.color : 'blue',
      },
      snapToGrid
    );

    if (isDatabaseCanvas && onAddDatabaseRow && onUpdateDatabaseRowSpatial) {
      const newRowId = onAddDatabaseRow();
      onUpdateDatabaseRowSpatial(newRowId, childBox);
      onAddEdge(parentId, newRowId, undefined, 'mindmap');
      setSelectedId(newRowId);
    } else {
      const parentBlock = page.blocks[parentId];
      const nextIndent = Math.min(6, (parentBlock?.indent ?? 0) + 1);
      const newBlockId = onAddBlock(parentId, {
        type: 'bulleted_list',
        content: 'New child branch',
        indent: nextIndent,
        bgColor: childBox.color,
        canvas: childBox,
      });
      onUpdateBlockSpatial(newBlockId, childBox);
      onAddEdge(parentId, newBlockId, undefined, 'mindmap');
      setSelectedId(newBlockId);
    }
  };

  const handleSpawnSiblingNode = () => {
    if (readOnly || !selectedId) return;
    const parentId = parentByNode[selectedId];
    if (parentId && activeBoxes[parentId]) {
      handleSpawnChildNode(parentId);
      return;
    }
    const anchor = activeBoxes[selectedId];
    if (!anchor) return;
    const sibBox = clampSpatialBox(
      {
        ...anchor,
        x: mindMapDirection === 'TB' ? anchor.x + anchor.width + 32 : anchor.x,
        y: mindMapDirection === 'TB' ? anchor.y : anchor.y + anchor.height + 28,
        zIndex: maxZIndex + 1,
      },
      snapToGrid
    );

    if (isDatabaseCanvas && onAddDatabaseRow && onUpdateDatabaseRowSpatial) {
      const newRowId = onAddDatabaseRow();
      onUpdateDatabaseRowSpatial(newRowId, sibBox);
      setSelectedId(newRowId);
    } else {
      const newBlockId = onAddBlock(selectedId, {
        type: 'heading2',
        content: 'New sibling topic',
        bgColor: sibBox.color,
        canvas: sibBox,
      });
      onUpdateBlockSpatial(newBlockId, sibBox);
      setSelectedId(newBlockId);
    }
  };

  const handleSetSelectedNodeStyle = (style: CanvasNodeStyle) => {
    if (readOnly || !selectedId || !activeBoxes[selectedId]) return;
    const curr = activeBoxes[selectedId];
    const updated = clampSpatialBox(
      {
        ...curr,
        nodeStyle: style,
        width:
          style === 'frame'
            ? Math.max(460, curr.width)
            : style === 'pill'
              ? Math.min(320, Math.max(220, curr.width))
              : Math.max(260, curr.width),
        height:
          style === 'frame'
            ? Math.max(300, curr.height)
            : style === 'pill'
              ? 76
              : Math.max(128, curr.height),
        zIndex: style === 'frame' ? 0 : curr.zIndex || maxZIndex + 1,
      },
      false
    );
    persistSingleBox(selectedId, updated);
  };

  const handleToggleCollapseBranch = (nodeId: string) => {
    if (!activeBoxes[nodeId]) return;
    const curr = activeBoxes[nodeId];
    persistSingleBox(nodeId, {
      ...curr,
      collapsedBranch: !curr.collapsedBranch,
    });
  };

  const handleSubmitOutlineToMindMap = (e: React.FormEvent) => {
    e.preventDefault();
    if (readOnly) return;
    const parsed = parseOutlineTextToMindMapSpec(outlineDraft);
    if (!parsed.ok) {
      setOutlineError(parsed.error);
      return;
    }

    setOutlineError(null);
    if (isDatabaseCanvas) {
      setSurfaceSource('blocks');
    }

    const tempToRealId = new Map<string, string>();
    let prevBlockId =
      orderedBlocks.length > 0 ? orderedBlocks[orderedBlocks.length - 1].id : null;

    for (const item of parsed.nodes) {
      const createdId = onAddBlock(prevBlockId, {
        type: item.blockType,
        content: item.text,
        checked: item.checked,
        indent: Math.max(0, item.depth - 1),
      });
      tempToRealId.set(item.tempId, createdId);
      prevBlockId = createdId;
    }

    const newEdges: CanvasEdge[] = [...allValidEdges];
    for (const edgeSpec of parsed.edges) {
      const realFrom = tempToRealId.get(edgeSpec.fromTempId);
      const realTo = tempToRealId.get(edgeSpec.toTempId);
      if (realFrom && realTo) {
        newEdges.push({
          id: `mm_imp_${realFrom}_${realTo}`,
          fromId: realFrom,
          toId: realTo,
          kind: 'mindmap',
          routing: 'curved',
        });
      }
    }

    const combinedIds = [
      ...orderedBlocks.map((b) => b.id),
      ...Array.from(tempToRealId.values()),
    ];
    const arranged = computeMindMapTreeLayout(combinedIds, newEdges, activeBoxes, {
      direction: mindMapDirection,
      applyPillStyle: true,
    });

    onBatchUpdateBlocksSpatial(arranged);
    if (onSetEdges) {
      onSetEdges(newEdges);
    } else {
      for (const edge of newEdges) {
        onAddEdge(edge.fromId, edge.toId, edge.label, 'mindmap');
      }
    }

    setOutlineDraft('');
    setOutlineModalOpen(false);
    const firstNew = parsed.nodes[0] ? tempToRealId.get(parsed.nodes[0].tempId) : null;
    if (firstNew) setSelectedId(firstNew);
    handleFitView(Object.values(arranged));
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

  const handleStageKeyDown = (e: React.KeyboardEvent) => {
    if (readOnly || !selectedId) return;
    const targetTag = (e.target as HTMLElement)?.tagName;
    const isTypingInField =
      targetTag === 'INPUT' || targetTag === 'TEXTAREA' || targetTag === 'SELECT';

    if (e.key === 'Tab' && !isTypingInField) {
      e.preventDefault();
      handleSpawnChildNode();
      return;
    }
    if (e.key === 'Enter' && e.altKey) {
      e.preventDefault();
      handleSpawnSiblingNode();
      return;
    }
    if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
      e.preventDefault();
      handleSpawnChildNode();
    }
  };

  const itemCount = isDatabaseCanvas ? orderedRows.length : orderedBlocks.length;
  const selectedBox = selectedId ? activeBoxes[selectedId] ?? null : null;
  const selectedStyle: CanvasNodeStyle = selectedBox?.nodeStyle ?? 'card';
  const editingEdge = editingEdgeId
    ? visibleEdges.find((e) => e.id === editingEdgeId) ?? null
    : null;

  return (
    <div
      data-testid="spatial-canvas-view"
      onKeyDown={handleStageKeyDown}
      tabIndex={-1}
      className="flex h-full flex-col overflow-hidden bg-[#F7F6F3] outline-none dark:bg-[#141414]"
    >
      {/* Edgeless & Mind Map Primary Toolbar (Single-row on 1440px desktop) */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-black/[0.08] bg-white px-3 py-1.5 dark:border-white/[0.09] dark:bg-[#1C1C1C]">
        <div className="flex min-w-0 items-center gap-1.5 text-xs text-[#787774] whitespace-nowrap shrink-0 dark:text-[#9B9A97]">
          <span>
            <span className="font-mono font-medium tabular-nums text-[#37352F] dark:text-[#F1F1EF]">
              {itemCount}
            </span>{' '}
            {isDatabaseCanvas ? 'records' : 'nodes'}
          </span>
          <span aria-hidden="true">·</span>
          <span>
            <span className="font-mono font-medium tabular-nums text-[#37352F] dark:text-[#F1F1EF]">
              {allValidEdges.length}
            </span>{' '}
            links
          </span>
          {hiddenNodeIds.size > 0 && (
            <>
              <span aria-hidden="true">·</span>
              <span className="text-[#0F7B6C] dark:text-[#4DAB9A]">
                <span className="font-mono tabular-nums">{hiddenNodeIds.size}</span> hidden
              </span>
            </>
          )}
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
              className="text-xs font-medium text-amber-800 whitespace-nowrap shrink-0 dark:text-amber-300"
            >
              <Lock className="mr-1 inline h-3 w-3" />
              Read-only · Pan &amp; zoom active
            </span>
          ) : (
            <>
              <button
                type="button"
                data-testid="canvas-add-card-btn"
                onClick={() => handleAddSpatialCard('card')}
                className="inline-flex h-7 items-center gap-1 rounded-md bg-[#2383E2] px-2.5 text-xs font-medium text-white whitespace-nowrap shrink-0 transition-colors hover:bg-[#1B6EC2]"
              >
                <Plus className="h-3.5 w-3.5" />
                {isDatabaseCanvas ? 'Record' : 'Node'}
              </button>

              {/* AFFiNE-style Deterministic Mind Map Tree Generators */}
              <div className="flex items-center rounded-md border border-black/[0.1] bg-[#FBFBFA] p-0.5 dark:border-white/[0.12] dark:bg-[#232323]">
                <button
                  type="button"
                  data-testid="canvas-mindmap-lr-btn"
                  onClick={() => handleAutoMindMap('LR')}
                  title="Auto-arrange document hierarchy into a horizontal Mind Map ($0 tokens)"
                  className="inline-flex h-6 items-center gap-1 rounded px-2 text-xs font-medium text-[#37352F] whitespace-nowrap shrink-0 transition-colors hover:bg-black/[0.05] dark:text-[#E6E5E1] dark:hover:bg-white/[0.07]"
                >
                  <GitBranch className="h-3.5 w-3.5 text-[#2383E2]" />
                  <span>Mind Map</span>
                </button>
                <button
                  type="button"
                  data-testid="canvas-mindmap-tb-btn"
                  onClick={() => handleAutoMindMap('TB')}
                  title="Auto-arrange into a top-down tree hierarchy"
                  className="inline-flex h-6 items-center gap-1 border-l border-black/[0.08] px-2 text-xs font-medium text-[#37352F] whitespace-nowrap shrink-0 transition-colors hover:bg-black/[0.05] dark:border-white/[0.1] dark:text-[#E6E5E1] dark:hover:bg-white/[0.07]"
                >
                  <ArrowDown className="h-3 w-3 text-[#0F7B6C]" />
                  <span>Top-Down</span>
                </button>
              </div>

              <button
                type="button"
                data-testid="canvas-outline-import-btn"
                onClick={() => {
                  setOutlineError(null);
                  setOutlineModalOpen((v) => !v);
                }}
                aria-expanded={outlineModalOpen}
                className="inline-flex h-7 items-center gap-1 rounded-md border border-black/[0.1] px-2 text-xs font-medium text-[#45433D] whitespace-nowrap shrink-0 transition-colors hover:bg-black/[0.04] dark:border-white/[0.12] dark:text-[#D1D0CB] dark:hover:bg-white/[0.06]"
              >
                <ListTree className="h-3.5 w-3.5" />
                Outline
              </button>

              <button
                type="button"
                data-testid="canvas-subtree-drag-toggle"
                onClick={() => setMoveSubtreeTogether((v) => !v)}
                aria-pressed={moveSubtreeTogether}
                title="When active, dragging a parent node moves all connected child branches together (hold Alt to drag single node)"
                className={`inline-flex h-7 items-center gap-1 rounded-md border px-2 text-xs font-medium whitespace-nowrap shrink-0 transition-colors ${
                  moveSubtreeTogether
                    ? 'border-[#2383E2]/45 bg-[#2383E2]/10 text-[#1A5FA8] dark:text-[#7EB9F0]'
                    : 'border-black/[0.1] text-[#787774] hover:bg-black/[0.04] dark:border-white/[0.12]'
                }`}
              >
                <Move className="h-3.5 w-3.5" />
                Branch
              </button>

              <div className="flex items-center rounded-md border border-black/[0.1] bg-[#FBFBFA] p-0.5 dark:border-white/[0.12] dark:bg-[#232323]">
                <button
                  type="button"
                  data-testid="canvas-connect-toggle"
                  onClick={() => {
                    setConnectMode((v) => !v);
                    setInkMode(false);
                    setPendingConnectFrom(null);
                  }}
                  aria-pressed={connectMode}
                  className={`inline-flex h-6 items-center gap-1 rounded px-2 text-xs font-medium whitespace-nowrap shrink-0 transition-colors ${
                    connectMode
                      ? 'bg-[#2383E2]/15 text-[#1A5FA8] dark:text-[#7EB9F0]'
                      : 'text-[#45433D] hover:bg-black/[0.05] dark:text-[#D1D0CB] dark:hover:bg-white/[0.06]'
                  }`}
                >
                  <Link2 className="h-3.5 w-3.5" />
                  {connectMode ? (pendingConnectFrom ? 'Target…' : 'Linking') : 'Link'}
                </button>
                <button
                  type="button"
                  data-testid="canvas-routing-toggle"
                  aria-label="Toggle curved or orthogonal connector routing"
                  title={`Connector style: ${connectorRouting}`}
                  onClick={() =>
                    setConnectorRouting((r) => (r === 'curved' ? 'orthogonal' : 'curved'))
                  }
                  className="inline-flex h-6 items-center border-l border-black/[0.08] px-1.5 text-[11px] font-medium text-[#787774] whitespace-nowrap shrink-0 hover:text-[#37352F] dark:border-white/[0.1] dark:text-[#9B9A97] dark:hover:text-[#E6E5E1]"
                >
                  {connectorRouting === 'curved' ? 'Curve' : 'Ortho'}
                </button>
              </div>

              <button
                type="button"
                data-testid="canvas-ink-toggle"
                onClick={() => {
                  setInkMode((v) => !v);
                  setConnectMode(false);
                  setPendingConnectFrom(null);
                }}
                aria-pressed={inkMode}
                aria-label="Toggle freehand ink annotation"
                title="Freehand ink annotation"
                className={`inline-flex h-7 items-center gap-1 rounded-md border px-2 text-xs font-medium whitespace-nowrap shrink-0 transition-colors ${
                  inkMode
                    ? 'border-[#2383E2] bg-[#2383E2]/10 text-[#1A5FA8] dark:text-[#7EB9F0]'
                    : 'border-black/[0.1] text-[#45433D] hover:bg-black/[0.04] dark:border-white/[0.12] dark:text-[#D1D0CB] dark:hover:bg-white/[0.06]'
                }`}
              >
                <PenTool className="h-3.5 w-3.5" />
                Ink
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
                        inkColor === sw.color
                          ? 'scale-110 border-black dark:border-white'
                          : 'border-black/20'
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

              <div className="flex items-center rounded-md border border-black/[0.1] bg-[#FBFBFA] p-0.5 dark:border-white/[0.12] dark:bg-[#232323]">
                <button
                  type="button"
                  data-testid="canvas-tidy-grid-btn"
                  aria-label="Arrange nodes in tidy grid"
                  title="Arrange nodes in tidy grid"
                  onClick={handleTidyGrid}
                  className="inline-flex h-6 items-center gap-1 rounded px-1.5 text-xs font-medium text-[#45433D] whitespace-nowrap shrink-0 hover:bg-black/[0.05] dark:text-[#D1D0CB] dark:hover:bg-white/[0.06]"
                >
                  <LayoutGrid className="h-3.5 w-3.5" />
                </button>
                <button
                  type="button"
                  aria-label="Toggle snap to grid"
                  title="Snap nodes to grid"
                  onClick={() => setSnapToGrid((s) => !s)}
                  aria-pressed={snapToGrid}
                  className={`inline-flex h-6 items-center gap-1 border-l border-black/[0.08] px-1.5 text-xs font-medium whitespace-nowrap shrink-0 transition-colors dark:border-white/[0.1] ${
                    snapToGrid
                      ? 'text-[#0F7B6C] dark:text-[#4DAB9A]'
                      : 'text-[#787774] hover:text-[#37352F]'
                  }`}
                >
                  <Grid3X3 className="h-3.5 w-3.5" />
                </button>
              </div>
            </>
          )}

          <div className="flex items-center rounded-md border border-black/[0.1] bg-[#FBFBFA] dark:border-white/[0.12] dark:bg-[#232323]">
            <button
              type="button"
              onClick={() => adjustZoom(-0.1)}
              aria-label="Zoom out"
              className="flex h-7 w-6.5 items-center justify-center text-[#5A5852] hover:bg-black/[0.05] dark:text-[#B4B3AE]"
            >
              <Minus className="h-3.5 w-3.5" />
            </button>
            <span className="min-w-[40px] text-center font-mono text-[11px] tabular-nums text-[#37352F] dark:text-[#E6E5E1]">
              {Math.round(viewport.zoom * 100)}%
            </span>
            <button
              type="button"
              onClick={() => adjustZoom(0.1)}
              aria-label="Zoom in"
              className="flex h-7 w-6.5 items-center justify-center text-[#5A5852] hover:bg-black/[0.05] dark:text-[#B4B3AE]"
            >
              <Plus className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              data-testid="canvas-fit-view-btn"
              onClick={() => handleFitView()}
              aria-label="Fit all nodes in view"
              title="Fit all nodes in view"
              className="flex h-7 w-6.5 items-center justify-center border-l border-black/[0.08] text-[#5A5852] hover:bg-black/[0.05] dark:border-white/[0.1] dark:text-[#B4B3AE]"
            >
              <Maximize2 className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onClick={resetViewport}
              aria-label="Reset canvas view"
              title="Reset zoom and pan to 100%"
              className="flex h-7 w-6.5 items-center justify-center border-l border-black/[0.08] text-[#5A5852] hover:bg-black/[0.05] dark:border-white/[0.1] dark:text-[#B4B3AE]"
            >
              <RotateCcw className="h-3.5 w-3.5" />
            </button>
          </div>

          <button
            type="button"
            data-testid="canvas-exit-btn"
            onClick={onExitCanvas}
            className="inline-flex h-7 items-center gap-1 rounded-md border border-black/[0.12] bg-[#37352F] px-2.5 text-xs font-medium text-white whitespace-nowrap shrink-0 transition-colors hover:bg-[#262520] dark:bg-[#E6E5E1] dark:text-[#191919] dark:hover:bg-white"
          >
            {hasDatabase ? 'Table' : 'Doc'}
          </button>
        </div>
      </div>

      {/* Selected Node Mind Map, Shape & Color Contextual Bar */}
      {!readOnly && selectedId && selectedBox && (
        <div
          data-testid="canvas-selected-node-bar"
          className="flex flex-wrap items-center justify-between gap-3 border-b border-black/[0.06] bg-[#FBFBFA] px-3.5 py-1.5 text-xs dark:border-white/[0.07] dark:bg-[#202020]"
        >
          <div className="flex items-center gap-2">
            <span className="font-medium text-[#37352F] dark:text-[#E6E5E1]">Selected node</span>
            <span aria-hidden="true" className="text-[#9B9A97]">
              ·
            </span>
            <button
              type="button"
              data-testid="canvas-spawn-child-btn"
              onClick={() => handleSpawnChildNode()}
              className="inline-flex h-6.5 items-center gap-1 rounded-md bg-[#2383E2]/12 px-2.5 text-xs font-medium text-[#1A5FA8] whitespace-nowrap shrink-0 transition-colors hover:bg-[#2383E2]/20 dark:text-[#7EB9F0]"
            >
              <CornerDownRight className="h-3.5 w-3.5" />
              <span>Add Child (Tab)</span>
            </button>
            <button
              type="button"
              data-testid="canvas-spawn-sibling-btn"
              onClick={handleSpawnSiblingNode}
              className="inline-flex h-6.5 items-center gap-1 rounded-md border border-black/[0.1] bg-white px-2.5 text-xs font-medium text-[#37352F] whitespace-nowrap shrink-0 transition-colors hover:bg-black/[0.04] dark:border-white/[0.12] dark:bg-[#292929] dark:text-[#E6E5E1]"
            >
              <Plus className="h-3.5 w-3.5" />
              <span>Add Sibling (Alt+Enter)</span>
            </button>
          </div>

          <div className="flex items-center gap-3">
            {!isDatabaseCanvas && page.blocks[selectedId] && (
              <div className="flex items-center gap-1.5">
                <span className="text-[#787774] dark:text-[#9B9A97]">Color</span>
                <div className="flex items-center gap-1">
                  {TINT_OPTIONS.map((t) => {
                    const currentTint = page.blocks[selectedId]?.bgColor ?? selectedBox.color ?? 'default';
                    return (
                      <button
                        key={t.key}
                        type="button"
                        aria-label={`Set selected node color ${t.label}`}
                        onClick={() => {
                          onUpdateBlock(selectedId, { bgColor: t.key });
                          persistSingleBox(selectedId, { ...selectedBox, color: t.key });
                        }}
                        className={`h-3.5 w-3.5 rounded-full border transition-transform ${
                          currentTint === t.key
                            ? 'scale-115 border-[#2383E2]'
                            : 'border-black/20 dark:border-white/25'
                        }`}
                        style={{ backgroundColor: t.swatch }}
                      />
                    );
                  })}
                </div>
              </div>
            )}

            <div className="flex items-center gap-1.5">
              <span className="text-[#787774] dark:text-[#9B9A97]">Shape</span>
              <div
                role="group"
                aria-label="Node shape style"
                className="flex items-center rounded-md bg-black/[0.05] p-0.5 dark:bg-white/[0.08]"
              >
                {NODE_STYLE_OPTIONS.map((opt) => (
                  <button
                    key={opt.key}
                    type="button"
                    data-testid={`canvas-style-${opt.key}`}
                    aria-pressed={selectedStyle === opt.key}
                    onClick={() => handleSetSelectedNodeStyle(opt.key)}
                    className={`rounded px-2 py-0.5 text-[11px] font-medium whitespace-nowrap shrink-0 transition-colors ${
                      selectedStyle === opt.key
                        ? 'bg-white text-[#37352F] shadow-2xs dark:bg-[#323232] dark:text-white'
                        : 'text-[#787774] hover:text-[#37352F] dark:text-[#9B9A97] dark:hover:text-white'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>

            <button
              type="button"
              aria-label="Delete selected node"
              onClick={() => {
                if (isDatabaseCanvas && onDeleteDatabaseRow) {
                  onDeleteDatabaseRow(selectedId);
                } else {
                  onDeleteBlock(selectedId);
                }
                setSelectedId(null);
              }}
              className="inline-flex h-6.5 items-center gap-1 rounded-md px-2 text-xs font-medium text-red-600 whitespace-nowrap shrink-0 transition-colors hover:bg-red-50 dark:text-red-400 dark:hover:bg-red-950/40"
            >
              <Trash2 className="h-3.5 w-3.5" />
              <span>Delete</span>
            </button>
          </div>
        </div>
      )}

      {/* Outline -> Mind Map Importer Panel */}
      {!readOnly && outlineModalOpen && (
        <form
          onSubmit={handleSubmitOutlineToMindMap}
          data-testid="canvas-outline-modal"
          className="border-b border-black/[0.08] bg-white px-4 py-3 dark:border-white/[0.1] dark:bg-[#1E1E1E]"
        >
          <div className="mx-auto max-w-4xl space-y-2">
            <div className="flex items-center justify-between gap-2">
              <div>
                <h2 className="text-xs font-semibold text-[#37352F] dark:text-[#F1F1EF]">
                  Convert Markdown or Indented Outline into Connected Mind Map Nodes
                </h2>
                <p className="text-[11px] text-[#787774] dark:text-[#9B9A97]">
                  Use # / ## / ### headings or 2-space indented bullets (- item, - [ ] task). Runs locally with $0 token cost.
                </p>
              </div>
              <button
                type="button"
                aria-label="Close outline converter"
                onClick={() => {
                  setOutlineModalOpen(false);
                  setOutlineError(null);
                }}
                className="rounded p-1 text-[#787774] hover:bg-black/[0.05] dark:hover:bg-white/[0.08]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <textarea
              data-testid="canvas-outline-textarea"
              aria-label="Markdown or indented outline"
              rows={4}
              value={outlineDraft}
              onChange={(e) => {
                setOutlineDraft(e.target.value);
                if (outlineError) setOutlineError(null);
              }}
              placeholder={`# Engineering Cockpit\n## GitHub Sync\n- Zero-token webhook mirror\n- Incident deduplication\n## Self-Hosted Runners\n- [x] College 3x3 Mini-PC`}
              className="w-full rounded-lg border border-black/[0.12] bg-[#FBFBFA] p-2.5 font-mono text-xs text-[#37352F] outline-none focus:border-[#2383E2] dark:border-white/[0.14] dark:bg-[#161616] dark:text-[#E6E5E1]"
            />
            {outlineError && (
              <p
                role="alert"
                data-testid="canvas-outline-error"
                className="text-xs font-medium text-red-600 dark:text-red-400"
              >
                {outlineError}
              </p>
            )}
            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => {
                  setOutlineModalOpen(false);
                  setOutlineError(null);
                }}
                className="rounded-md px-3 py-1.5 text-xs font-medium text-[#787774] hover:bg-black/[0.05] dark:text-[#9B9A97]"
              >
                Cancel
              </button>
              <button
                type="submit"
                data-testid="canvas-outline-submit-btn"
                className="inline-flex items-center gap-1.5 rounded-md bg-[#2383E2] px-3 py-1.5 text-xs font-medium text-white whitespace-nowrap shrink-0 hover:bg-[#1B6EC2]"
              >
                <GitBranch className="h-3.5 w-3.5" />
                Generate Mind Map
              </button>
            </div>
          </div>
        </form>
      )}

      {/* Spatial Dot-Grid Stage */}
      <div className="relative flex min-h-0 flex-1 overflow-hidden">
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
              <marker
                id="folio-mindmap-arrow"
                viewBox="0 0 10 10"
                refX="8"
                refY="5"
                markerWidth="5"
                markerHeight="5"
                orient="auto-start-reverse"
              >
                <path d="M 0 1.5 L 9 5 L 0 8.5 z" fill="#0F7B6C" />
              </marker>
            </defs>
            {visibleEdges.map((edge) => {
              const from = activeBoxes[edge.fromId];
              const to = activeBoxes[edge.toId];
              if (!from || !to) return null;

              const isMindMapEdge = edge.kind === 'mindmap';
              const { pathD, midX, midY } = isMindMapEdge
                ? computeMindMapBranchPath(from, to, mindMapDirection)
                : computeSmartConnectorPath(from, to, edge.routing ?? connectorRouting);

              const strokeColor = isMindMapEdge ? '#0F7B6C' : '#2383E2';
              const hasLabel = Boolean(edge.label && edge.label.trim());
              const labelText = edge.label?.trim() || '';
              const badgeWidth = hasLabel ? Math.min(148, Math.max(46, labelText.length * 6.8 + 18)) : 20;

              return (
                <g key={edge.id}>
                  <path
                    d={pathD}
                    fill="none"
                    stroke={strokeColor}
                    strokeWidth={isMindMapEdge ? '2.2' : '2'}
                    strokeOpacity={isMindMapEdge ? '0.78' : '0.68'}
                    markerEnd={
                      isMindMapEdge ? 'url(#folio-mindmap-arrow)' : 'url(#folio-canvas-arrow)'
                    }
                  />
                  {(!readOnly || hasLabel) && (
                    <g
                      data-testid={`canvas-edge-badge-${edge.id}`}
                      className={readOnly ? 'pointer-events-none' : 'pointer-events-auto cursor-pointer'}
                      onClick={(ev) => {
                        ev.stopPropagation();
                        if (readOnly) return;
                        setEditingEdgeId(edge.id);
                        setEdgeLabelDraft(edge.label ?? '');
                      }}
                    >
                      <rect
                        x={midX - badgeWidth / 2}
                        y={midY - 10}
                        width={badgeWidth}
                        height={20}
                        rx={10}
                        className="fill-white dark:fill-[#1D2226]"
                        stroke={strokeColor}
                        strokeWidth="1.35"
                      />
                      <text
                        x={midX}
                        y={midY + 3.5}
                        textAnchor="middle"
                        fontSize="10"
                        className={
                          isMindMapEdge
                            ? 'fill-[#0F7B6C] dark:fill-[#52BCA9]'
                            : 'fill-[#2383E2] dark:fill-[#7EB9F0]'
                        }
                        fontFamily="Plus Jakarta Sans, sans-serif"
                        fontWeight={hasLabel ? '600' : '500'}
                      >
                        {hasLabel
                          ? labelText.length > 19
                            ? `${labelText.slice(0, 18)}…`
                            : labelText
                          : '···'}
                      </text>
                    </g>
                  )}
                </g>
              );
            })}
          </svg>

          {/* Inline Edge Label & Unlink Popover */}
          {!readOnly && editingEdge && activeBoxes[editingEdge.fromId] && activeBoxes[editingEdge.toId] && (
            (() => {
              const from = activeBoxes[editingEdge.fromId];
              const to = activeBoxes[editingEdge.toId];
              const coords =
                editingEdge.kind === 'mindmap'
                  ? computeMindMapBranchPath(from, to, mindMapDirection)
                  : computeSmartConnectorPath(from, to, editingEdge.routing ?? connectorRouting);
              return (
                <div
                  data-testid="canvas-edge-label-popover"
                  onPointerDown={(e) => e.stopPropagation()}
                  className="absolute z-40 flex items-center gap-1.5 rounded-xl border border-black/[0.12] bg-white p-1.5 shadow-lg dark:border-white/[0.15] dark:bg-[#252524]"
                  style={{
                    left: `${Math.max(16, coords.midX - 110)}px`,
                    top: `${Math.max(16, coords.midY + 14)}px`,
                  }}
                >
                  <input
                    type="text"
                    data-testid="canvas-edge-label-input"
                    aria-label="Connection label"
                    value={edgeLabelDraft}
                    onChange={(e) => setEdgeLabelDraft(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        onUpdateEdgeLabel?.(editingEdge.id, edgeLabelDraft);
                        setEditingEdgeId(null);
                      } else if (e.key === 'Escape') {
                        setEditingEdgeId(null);
                      }
                    }}
                    placeholder="Label link..."
                    className="w-32 rounded-md border border-black/[0.1] bg-[#FBFBFA] px-2 py-1 text-xs text-[#37352F] outline-none focus:border-[#2383E2] dark:border-white/[0.12] dark:bg-[#1A1A1A] dark:text-[#E6E5E1]"
                  />
                  <button
                    type="button"
                    data-testid="canvas-edge-label-save-btn"
                    onClick={() => {
                      onUpdateEdgeLabel?.(editingEdge.id, edgeLabelDraft);
                      setEditingEdgeId(null);
                    }}
                    className="rounded-md bg-[#2383E2] px-2 py-1 text-[11px] font-medium text-white hover:bg-[#1B6EC2]"
                  >
                    Save
                  </button>
                  <button
                    type="button"
                    data-testid="canvas-edge-unlink-btn"
                    aria-label="Remove connection"
                    onClick={() => {
                      onRemoveEdge(editingEdge.id);
                      setEditingEdgeId(null);
                    }}
                    className="rounded-md px-2 py-1 text-[11px] font-medium text-red-600 hover:bg-red-50 dark:text-red-400 dark:hover:bg-red-950/40"
                  >
                    Unlink
                  </button>
                </div>
              );
            })()
          )}

          {/* Database Row Spatial Cards */}
          {isDatabaseCanvas &&
            page.database &&
            orderedRows.map((row: DatabaseRow) => {
              if (hiddenNodeIds.has(row.id)) return null;
              const box = activeBoxes[row.id];
              if (!box) return null;
              const isSelected = selectedId === row.id;
              const isSource = pendingConnectFrom === row.id;
              const descendantCount = descendantCountByNode[row.id] ?? 0;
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
                  data-node-style={box.nodeStyle ?? 'card'}
                  onClick={() => {
                    setSelectedId(row.id);
                    handleCardConnectClick(row.id);
                  }}
                  className={`group absolute flex flex-col overflow-visible rounded-lg border bg-white shadow-xs transition-shadow dark:bg-[#1F1F1F] ${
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
                    className={`flex h-8 shrink-0 select-none items-center justify-between gap-2 rounded-t-lg border-b border-black/[0.06] bg-[#FBFBFA] px-2.5 dark:border-white/[0.08] dark:bg-[#262626] ${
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
                          onChange={(e) =>
                            onUpdateDatabaseRow(row.id, statusProp.id, e.target.value)
                          }
                          className="max-w-[120px] truncate bg-transparent text-[11px] font-medium text-[#5A5852] outline-none dark:text-[#C5C4BF]"
                        >
                          {(statusProp.options ?? []).map((opt) => (
                            <option
                              key={opt}
                              value={opt}
                              className="bg-white text-[#37352F] dark:bg-[#222] dark:text-white"
                            >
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
                        {box.x},{box.y}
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
                          onChange={(e) =>
                            onUpdateDatabaseRow(row.id, titleProp.id, e.target.value)
                          }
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
                                  if (!readOnly)
                                    onUpdateDatabaseRow(row.id, prop.id, e.target.checked);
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

                  {/* Branch Collapse & Quick-Spawn Child Port */}
                  {(descendantCount > 0 || (!readOnly && isSelected)) && (
                    <div
                      onPointerDown={(e) => e.stopPropagation()}
                      className={`absolute z-20 flex items-center gap-1 ${
                        mindMapDirection === 'TB'
                          ? 'bottom-[-13px] left-1/2 -translate-x-1/2'
                          : 'top-1/2 right-[-14px] -translate-y-1/2 flex-col'
                      }`}
                    >
                      {descendantCount > 0 && (
                        <button
                          type="button"
                          data-testid={`canvas-collapse-${row.id}`}
                          aria-label={
                            box.collapsedBranch
                              ? `Expand ${descendantCount} hidden child records`
                              : `Collapse ${descendantCount} child records`
                          }
                          onClick={(e) => {
                            e.stopPropagation();
                            handleToggleCollapseBranch(row.id);
                          }}
                          className="inline-flex h-5 min-w-5 items-center justify-center rounded-full border border-[#0F7B6C] bg-white px-1 font-mono text-[10px] font-semibold tabular-nums text-[#0F7B6C] shadow-xs hover:bg-[#0F7B6C] hover:text-white dark:bg-[#1E2826] dark:text-[#4DAB9A]"
                        >
                          {box.collapsedBranch ? `+${descendantCount}` : '−'}
                        </button>
                      )}
                      {!readOnly && (
                        <button
                          type="button"
                          data-testid={`canvas-quick-child-${row.id}`}
                          aria-label={`Add child record from ${row.id}`}
                          onClick={(e) => {
                            e.stopPropagation();
                            handleSpawnChildNode(row.id);
                          }}
                          className={`inline-flex h-5 w-5 items-center justify-center rounded-full border border-[#2383E2] bg-white text-xs font-bold text-[#2383E2] shadow-xs transition-opacity hover:bg-[#2383E2] hover:text-white dark:bg-[#1D2530] ${
                            isSelected ? 'opacity-100' : 'opacity-0 group-hover:opacity-100'
                          }`}
                        >
                          +
                        </button>
                      )}
                    </div>
                  )}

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

          {/* Markdown / Document Block & Mind Map Nodes */}
          {!isDatabaseCanvas &&
            orderedBlocks.map((block: NotionBlock) => {
              if (hiddenNodeIds.has(block.id)) return null;
              const box = activeBoxes[block.id];
              if (!box) return null;
              const isSelected = selectedId === block.id;
              const isSource = pendingConnectFrom === block.id;
              const tint = block.bgColor ?? box.color ?? 'default';
              const nodeStyle: CanvasNodeStyle = box.nodeStyle ?? 'card';
              const descendantCount = descendantCountByNode[block.id] ?? 0;

              const wikiLinks = extractWikiLinkTargets(block.content)
                .map((title) => pageIdByLowerTitle.get(title.toLowerCase()))
                .filter((pg): pg is { id: string; title: string; icon: string } => Boolean(pg));

              const surfaceClasses =
                nodeStyle === 'frame'
                  ? 'rounded-2xl border-2 border-dashed border-black/[0.16] bg-black/[0.015] dark:border-white/[0.18] dark:bg-white/[0.02]'
                  : nodeStyle === 'pill'
                    ? `rounded-2xl border shadow-xs ${CARD_TINT_CLASSES[tint]}`
                    : nodeStyle === 'sticky'
                      ? `rounded-xl border shadow-sm ${STICKY_TINT_CLASSES[tint]}`
                      : `rounded-lg border shadow-xs ${CARD_TINT_CLASSES[tint]}`;

              return (
                <article
                  key={block.id}
                  data-testid={`canvas-card-${block.id}`}
                  data-x={box.x}
                  data-y={box.y}
                  data-width={box.width}
                  data-height={box.height}
                  data-node-style={nodeStyle}
                  onClick={() => {
                    setSelectedId(block.id);
                    handleCardConnectClick(block.id);
                  }}
                  className={`group absolute flex flex-col overflow-visible transition-shadow ${surfaceClasses} ${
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
                    zIndex: nodeStyle === 'frame' ? 0 : box.zIndex ?? 1,
                  }}
                >
                  {nodeStyle === 'pill' ? (
                    /* Compact AFFiNE-style Mind Map Pill Node */
                    <div className="flex flex-1 items-center gap-2 px-3 py-2">
                      {!readOnly && (
                        <div
                          data-testid={`canvas-drag-${block.id}`}
                          onPointerDown={(e) => startDragCard(e, block.id)}
                          title="Drag node (or branch)"
                          className="flex h-6 w-4 shrink-0 cursor-move items-center justify-center text-[#9B9A97] hover:text-[#37352F] dark:hover:text-white"
                        >
                          <GripHorizontal className="h-3.5 w-3.5 rotate-90" />
                        </div>
                      )}
                      {block.type === 'todo' && (
                        <input
                          type="checkbox"
                          disabled={readOnly}
                          checked={Boolean(block.checked)}
                          onPointerDown={(e) => e.stopPropagation()}
                          onChange={(e) => {
                            if (!readOnly) onUpdateBlock(block.id, { checked: e.target.checked });
                          }}
                          className="h-4 w-4 shrink-0 accent-[#2383E2]"
                        />
                      )}
                      <div className="flex min-w-0 flex-1 flex-col justify-center">
                        <input
                          type="text"
                          aria-label="Mind map node title"
                          readOnly={readOnly}
                          value={block.content}
                          onPointerDown={(e) => e.stopPropagation()}
                          onChange={(e) => {
                            if (!readOnly) onUpdateBlock(block.id, { content: e.target.value });
                          }}
                          placeholder="Topic..."
                          className={`w-full bg-transparent text-xs font-semibold outline-none ${
                            block.checked
                              ? 'line-through text-[#9B9A97]'
                              : 'text-[#2F2E2B] dark:text-[#F1F1EF]'
                          }`}
                        />
                        {wikiLinks.length > 0 && onOpenLinkedPage && (
                          <div className="mt-1 flex flex-wrap items-center gap-1.5">
                            {wikiLinks.map((target) => (
                              <button
                                key={target.id}
                                type="button"
                                data-testid={`canvas-portal-link-${target.id}`}
                                onPointerDown={(e) => e.stopPropagation()}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  onOpenLinkedPage(target.id);
                                }}
                                className="inline-flex items-center gap-1 text-[10.5px] font-medium text-[#2383E2] hover:underline dark:text-[#7EB9F0]"
                              >
                                <span>{target.icon}</span>
                                <span className="max-w-[160px] truncate">{target.title}</span>
                                <ExternalLink className="h-2.5 w-2.5 shrink-0" />
                              </button>
                            ))}
                          </div>
                        )}
                      </div>
                    </div>
                  ) : (
                    /* Full Card / Sticky Note / Section Frame Layout */
                    <>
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
                            {nodeStyle === 'frame'
                              ? 'Section Frame'
                              : nodeStyle === 'sticky'
                                ? 'Sticky Note'
                                : block.type.replace('_', ' ')}
                          </span>
                        </div>
                        <div className="flex items-center gap-1.5">
                          {!readOnly && isSelected && (
                            <div
                              className="flex items-center gap-0.5"
                              onPointerDown={(e) => e.stopPropagation()}
                            >
                              {TINT_OPTIONS.map((t) => (
                                <button
                                  key={t.key}
                                  type="button"
                                  aria-label={`Set card tint ${t.label}`}
                                  onClick={() => {
                                    onUpdateBlock(block.id, { bgColor: t.key });
                                    persistSingleBox(block.id, { ...box, color: t.key });
                                  }}
                                  className={`h-3 w-3 rounded-full border ${
                                    tint === t.key
                                      ? 'scale-110 border-[#2383E2]'
                                      : 'border-black/20'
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

                      <div className="flex flex-1 flex-col overflow-hidden p-3">
                        {block.type === 'todo' ? (
                          <div className="flex flex-1 items-start gap-2">
                            <input
                              type="checkbox"
                              disabled={readOnly}
                              checked={Boolean(block.checked)}
                              onPointerDown={(e) => e.stopPropagation()}
                              onChange={(e) => {
                                if (!readOnly)
                                  onUpdateBlock(block.id, { checked: e.target.checked });
                              }}
                              className="mt-1 h-4 w-4 accent-[#2383E2]"
                            />
                            <textarea
                              aria-label="Checklist block text"
                              readOnly={readOnly}
                              value={block.content}
                              onPointerDown={(e) => e.stopPropagation()}
                              onChange={(e) => {
                                if (!readOnly)
                                  onUpdateBlock(block.id, { content: e.target.value });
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
                            placeholder={readOnly ? '' : 'Write note or [[Page Link]]...'}
                            className={`h-full w-full flex-1 resize-none bg-transparent outline-none ${
                              nodeStyle === 'frame' || block.type === 'heading1'
                                ? 'text-base font-bold text-[#37352F] dark:text-white'
                                : block.type === 'heading2' || block.type === 'heading3'
                                  ? 'text-sm font-semibold text-[#37352F] dark:text-white'
                                  : block.type === 'code'
                                    ? 'font-mono text-[11.5px] leading-relaxed text-[#37352F] dark:text-[#E6E5E1]'
                                    : 'text-xs leading-relaxed text-[#37352F] dark:text-[#E6E5E1]'
                            }`}
                          />
                        )}

                        {wikiLinks.length > 0 && onOpenLinkedPage && (
                          <div className="mt-2 flex flex-wrap items-center gap-2 border-t border-black/[0.06] pt-1.5 dark:border-white/[0.08]">
                            {wikiLinks.map((target) => (
                              <button
                                key={target.id}
                                type="button"
                                data-testid={`canvas-portal-link-${target.id}`}
                                onPointerDown={(e) => e.stopPropagation()}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  onOpenLinkedPage(target.id);
                                }}
                                className="inline-flex items-center gap-1 text-[11px] font-medium text-[#2383E2] hover:underline dark:text-[#7EB9F0]"
                              >
                                <span>{target.icon}</span>
                                <span className="max-w-[180px] truncate">Open {target.title}</span>
                                <ExternalLink className="h-3 w-3 shrink-0" />
                              </button>
                            ))}
                          </div>
                        )}
                      </div>
                    </>
                  )}

                  {/* Mind Map Outgoing Port: Collapse/Expand Subtree Badge + Quick Child Spawn */}
                  {nodeStyle !== 'frame' && (descendantCount > 0 || (!readOnly && isSelected)) && (
                    <div
                      onPointerDown={(e) => e.stopPropagation()}
                      className={`absolute z-20 flex items-center gap-1 ${
                        mindMapDirection === 'TB'
                          ? 'bottom-[-13px] left-1/2 -translate-x-1/2'
                          : 'top-1/2 right-[-14px] -translate-y-1/2 flex-col'
                      }`}
                    >
                      {descendantCount > 0 && (
                        <button
                          type="button"
                          data-testid={`canvas-collapse-${block.id}`}
                          aria-label={
                            box.collapsedBranch
                              ? `Expand ${descendantCount} hidden child nodes`
                              : `Collapse ${descendantCount} child nodes`
                          }
                          onClick={(e) => {
                            e.stopPropagation();
                            handleToggleCollapseBranch(block.id);
                          }}
                          className="inline-flex h-5 min-w-5 items-center justify-center rounded-full border border-[#0F7B6C] bg-white px-1 font-mono text-[10px] font-semibold tabular-nums text-[#0F7B6C] shadow-xs hover:bg-[#0F7B6C] hover:text-white dark:bg-[#1E2826] dark:text-[#4DAB9A]"
                        >
                          {box.collapsedBranch ? `+${descendantCount}` : '−'}
                        </button>
                      )}
                      {!readOnly && (
                        <button
                          type="button"
                          data-testid={`canvas-quick-child-${block.id}`}
                          aria-label={`Add child branch from ${block.id}`}
                          onClick={(e) => {
                            e.stopPropagation();
                            handleSpawnChildNode(block.id);
                          }}
                          className={`inline-flex h-5 w-5 items-center justify-center rounded-full border border-[#2383E2] bg-white text-xs font-bold text-[#2383E2] shadow-xs transition-opacity hover:bg-[#2383E2] hover:text-white dark:bg-[#1D2530] ${
                            isSelected ? 'opacity-100' : 'opacity-0 group-hover:opacity-100'
                          }`}
                        >
                          +
                        </button>
                      )}
                    </div>
                  )}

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
                This edgeless canvas is empty
              </p>
              <p className="mt-1 text-xs text-[#787774]">
                {readOnly
                  ? 'Unlock this page to add spatial nodes.'
                  : 'Add a node or paste an outline to generate a connected Mind Map.'}
              </p>
              {!readOnly && (
                <div className="mt-3 flex items-center justify-center gap-2">
                  <button
                    type="button"
                    onClick={() => handleAddSpatialCard('pill')}
                    className="inline-flex items-center gap-1.5 rounded-md bg-[#2383E2] px-3 py-1.5 text-xs font-medium text-white"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    Add Root Node
                  </button>
                  <button
                    type="button"
                    onClick={() => setOutlineModalOpen(true)}
                    className="inline-flex items-center gap-1.5 rounded-md border border-black/[0.12] px-3 py-1.5 text-xs font-medium text-[#37352F] dark:border-white/[0.15] dark:text-[#E6E5E1]"
                  >
                    <ListTree className="h-3.5 w-3.5" />
                    Paste Outline
                  </button>
                </div>
              )}
            </div>
          )}
          </div>
        </div>

        {/* Connect Mode Guidance Banner */}
        {connectMode && (
          <div className="pointer-events-none absolute bottom-5 left-1/2 z-30 -translate-x-1/2 rounded-md border border-[#2383E2]/35 bg-white px-3.5 py-2 text-xs font-medium text-[#1A5FA8] shadow-md dark:bg-[#1E242E] dark:text-[#7EB9F0]">
            {pendingConnectFrom
              ? 'Select a second node to connect (click any link badge to label or unlink)'
              : 'Click a starting node to draw a connection'}
          </div>
        )}

        {/* Interactive Bottom-Left Spatial Minimap */}
        {visibleBoxesList.length >= 2 && (
          <div
            data-testid="canvas-minimap"
            onPointerDown={(e) => e.stopPropagation()}
            onClick={(e) => {
              const rect = e.currentTarget.getBoundingClientRect();
              const relX = (e.clientX - rect.left) / rect.width;
              const relY = (e.clientY - rect.top) / rect.height;
              const targetX = relX * contentBounds.width;
              const targetY = relY * contentBounds.height;
              const stageRect = surfaceRef.current?.getBoundingClientRect();
              const sw = stageRect?.width || 1000;
              const sh = stageRect?.height || 680;
              const next = clampViewport({
                panX: Math.round(sw / 2 - targetX * viewport.zoom),
                panY: Math.round(sh / 2 - targetY * viewport.zoom),
                zoom: viewport.zoom,
              });
              setViewport(next);
              onUpdateViewport(next);
            }}
            title="Click minimap to jump viewport"
            className=" absolute bottom-4 left-4 z-20 hidden h-24 w-36 cursor-pointer overflow-hidden rounded-lg border border-black/[0.1] bg-white/92 shadow-sm backdrop-blur-xs sm:block dark:border-white/[0.12] dark:bg-[#1E1E1E]/92"
          >
            <svg
              viewBox={`0 0 ${contentBounds.width} ${contentBounds.height}`}
              className="h-full w-full"
              preserveAspectRatio="xMidYMid meet"
            >
              {visibleEdges.map((e) => {
                const f = activeBoxes[e.fromId];
                const t = activeBoxes[e.toId];
                if (!f || !t) return null;
                return (
                  <line
                    key={e.id}
                    x1={f.x + f.width / 2}
                    y1={f.y + f.height / 2}
                    x2={t.x + t.width / 2}
                    y2={t.y + t.height / 2}
                    stroke="#0F7B6C"
                    strokeOpacity="0.45"
                    strokeWidth={Math.max(6, contentBounds.width / 160)}
                  />
                );
              })}
              {orderedItemIds
                .filter((id) => !hiddenNodeIds.has(id) && Boolean(activeBoxes[id]))
                .map((id) => {
                  const b = activeBoxes[id];
                  const sel = id === selectedId;
                  return (
                    <rect
                      key={id}
                      x={b.x}
                      y={b.y}
                      width={b.width}
                      height={b.height}
                      rx={14}
                      fill={sel ? '#2383E2' : b.nodeStyle === 'frame' ? 'none' : '#787774'}
                      fillOpacity={sel ? '0.85' : '0.35'}
                      stroke={sel ? '#2383E2' : '#787774'}
                      strokeWidth={Math.max(4, contentBounds.width / 220)}
                    />
                  );
                })}
            </svg>
          </div>
        )}
      </div>
    </div>
  );
}
