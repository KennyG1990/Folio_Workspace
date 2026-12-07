import type {
  CanvasViewport,
  DatabaseProperty,
  DatabaseRow,
  NotionBlock,
  SpatialBox,
} from '../types/notion';

export const CANVAS_GRID_SIZE = 20;
export const CANVAS_MIN_WIDTH = 220;
export const CANVAS_MAX_WIDTH = 960;
export const CANVAS_MIN_HEIGHT = 100;
export const CANVAS_MAX_HEIGHT = 820;

export function snapCoordinate(value: number, enabled: boolean, gridSize = CANVAS_GRID_SIZE): number {
  if (!Number.isFinite(value)) return 0;
  if (!enabled || gridSize <= 1) return Math.round(value);
  return Math.round(value / gridSize) * gridSize;
}

export const CANVAS_PILL_MIN_HEIGHT = 64;
export const CANVAS_PILL_MIN_WIDTH = 180;

export function clampSpatialBox(box: SpatialBox, snap = false): SpatialBox {
  const minW = box.nodeStyle === 'pill' ? CANVAS_PILL_MIN_WIDTH : CANVAS_MIN_WIDTH;
  const minH = box.nodeStyle === 'pill' ? CANVAS_PILL_MIN_HEIGHT : CANVAS_MIN_HEIGHT;
  const width = Math.min(
    CANVAS_MAX_WIDTH,
    Math.max(minW, snapCoordinate(box.width, snap))
  );
  const height = Math.min(
    CANVAS_MAX_HEIGHT,
    Math.max(minH, snapCoordinate(box.height, snap))
  );
  const x = Math.max(0, snapCoordinate(box.x, snap));
  const y = Math.max(0, snapCoordinate(box.y, snap));
  return {
    ...box,
    x,
    y,
    width,
    height,
    zIndex: typeof box.zIndex === 'number' && Number.isFinite(box.zIndex) ? box.zIndex : 1,
  };
}

export function clampViewport(vp: CanvasViewport): CanvasViewport {
  const zoom = Math.min(2, Math.max(0.4, Number.isFinite(vp.zoom) ? vp.zoom : 1));
  return {
    panX: Number.isFinite(vp.panX) ? Math.round(vp.panX) : 0,
    panY: Number.isFinite(vp.panY) ? Math.round(vp.panY) : 0,
    zoom: Number(zoom.toFixed(2)),
  };
}

export function estimateDefaultBlockHeight(block: NotionBlock): number {
  if (block.type === 'divider') return 100;
  if (block.type === 'heading1' || block.type === 'heading2' || block.type === 'heading3') {
    return 116;
  }
  const lines = Math.max(1, Math.ceil((block.content.length + (block.toggleBody?.length ?? 0)) / 38));
  const base = block.type === 'code' ? 160 : 124;
  return Math.min(360, Math.max(CANVAS_MIN_HEIGHT, base + (lines - 1) * 20));
}

export function estimateDefaultBlockWidth(block: NotionBlock): number {
  if (block.type === 'heading1') return 420;
  if (block.type === 'code' || block.type === 'callout') return 380;
  return 320;
}

/**
 * Ensures every non-deleted block has deterministic spatial coordinates.
 * Blocks that already store persisted `block.canvas` keep their exact coordinates.
 */
export function resolveBlockSpatialBoxes(
  orderedBlocks: NotionBlock[],
  columns = 3
): Record<string, SpatialBox> {
  const result: Record<string, SpatialBox> = {};
  const colCount = Math.max(1, columns);
  const colWidth = 360;
  const gapX = 28;
  const gapY = 24;
  const startX = 48;
  const startY = 48;
  const colHeights = new Array<number>(colCount).fill(startY);

  orderedBlocks.forEach((block, idx) => {
    if (block.canvas) {
      result[block.id] = clampSpatialBox(block.canvas, false);
      return;
    }

    // Place unpositioned block into the shortest column for balanced initial layout
    let targetCol = 0;
    for (let c = 1; c < colCount; c += 1) {
      if (colHeights[c] < colHeights[targetCol]) targetCol = c;
    }

    const width = estimateDefaultBlockWidth(block);
    const height = estimateDefaultBlockHeight(block);
    const x = startX + targetCol * (colWidth + gapX);
    const y = colHeights[targetCol];
    colHeights[targetCol] = y + height + gapY;

    result[block.id] = clampSpatialBox({
      x,
      y,
      width: Math.min(colWidth, width),
      height,
      zIndex: idx + 1,
      color: block.bgColor,
    });
  });

  return result;
}

/**
 * Ensures every database row has deterministic spatial coordinates.
 * If rows have a status/select grouping property, unpositioned rows are arranged in swimlane columns.
 */
export function resolveDatabaseRowSpatialBoxes(
  orderedRows: DatabaseRow[],
  properties: DatabaseProperty[],
  groupByPropertyId?: string
): Record<string, SpatialBox> {
  const result: Record<string, SpatialBox> = {};
  const groupProp = properties.find((p) => p.id === groupByPropertyId) ??
    properties.find((p) => p.type === 'status' || p.type === 'select');

  const groupKeys: string[] = [];
  if (groupProp?.options?.length) {
    groupKeys.push(...groupProp.options);
  }
  for (const row of orderedRows) {
    if (groupProp) {
      const val = String(row.properties[groupProp.id] ?? 'Unassigned') || 'Unassigned';
      if (!groupKeys.includes(val)) groupKeys.push(val);
    }
  }
  if (groupKeys.length === 0) groupKeys.push('All');

  const cardWidth = 310;
  const cardHeight = 216;
  const gapX = 32;
  const gapY = 24;
  const startX = 48;
  const startY = 56;
  const laneCount = new Map<string, number>();

  orderedRows.forEach((row, idx) => {
    if (row.canvas) {
      result[row.id] = clampSpatialBox(row.canvas, false);
      return;
    }

    const laneKey = groupProp
      ? String(row.properties[groupProp.id] ?? 'Unassigned') || 'Unassigned'
      : 'All';
    const laneIdx = Math.max(0, groupKeys.indexOf(laneKey));
    const slotInLane = laneCount.get(laneKey) ?? 0;
    laneCount.set(laneKey, slotInLane + 1);

    const col = groupKeys.length > 1 ? laneIdx : idx % 3;
    const rowNum = groupKeys.length > 1 ? slotInLane : Math.floor(idx / 3);

    result[row.id] = clampSpatialBox({
      x: startX + col * (cardWidth + gapX),
      y: startY + rowNum * (cardHeight + gapY),
      width: cardWidth,
      height: cardHeight,
      zIndex: idx + 1,
    });
  });

  return result;
}

/**
 * Tidy auto-arrange into a clean multi-column grid while preserving each card's width/height.
 */
export function autoArrangeSpatialBoxes(
  orderedIds: string[],
  currentBoxes: Record<string, SpatialBox>,
  columns = 3
): Record<string, SpatialBox> {
  const colCount = Math.max(1, columns);
  const colWidth = 350;
  const gapX = 28;
  const gapY = 24;
  const startX = 48;
  const startY = 48;
  const colY = new Array<number>(colCount).fill(startY);
  const next: Record<string, SpatialBox> = {};

  orderedIds.forEach((id, idx) => {
    const prev = currentBoxes[id] ?? { x: startX, y: startY, width: 320, height: 150, zIndex: idx + 1 };
    let targetCol = 0;
    for (let c = 1; c < colCount; c += 1) {
      if (colY[c] < colY[targetCol]) targetCol = c;
    }
    const width = Math.min(colWidth, Math.max(CANVAS_MIN_WIDTH, prev.width));
    const height = Math.max(CANVAS_MIN_HEIGHT, prev.height);
    const x = startX + targetCol * (colWidth + gapX);
    const y = colY[targetCol];
    colY[targetCol] = y + height + gapY;

    next[id] = clampSpatialBox({
      ...prev,
      x,
      y,
      width,
      height,
      zIndex: idx + 1,
    });
  });

  return next;
}

export function computeCanvasContentBounds(boxes: SpatialBox[]): {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
  width: number;
  height: number;
} {
  if (boxes.length === 0) {
    return { minX: 0, minY: 0, maxX: 1200, maxY: 800, width: 1200, height: 800 };
  }
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const b of boxes) {
    if (b.x < minX) minX = b.x;
    if (b.y < minY) minY = b.y;
    if (b.x + b.width > maxX) maxX = b.x + b.width;
    if (b.y + b.height > maxY) maxY = b.y + b.height;
  }
  return {
    minX,
    minY,
    maxX,
    maxY,
    width: Math.max(1200, maxX + 160),
    height: Math.max(820, maxY + 180),
  };
}
