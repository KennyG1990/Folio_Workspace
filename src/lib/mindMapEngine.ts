import type {
  BlockColor,
  CanvasEdge,
  CanvasNodeStyle,
  CanvasViewport,
  DatabaseProperty,
  DatabaseRow,
  NotionBlock,
  SpatialBox,
} from '../types/notion';
import { clampSpatialBox, clampViewport } from './spatialCanvas';

export type MindMapDirection = 'LR' | 'TB';

export interface ParsedOutlineNode {
  tempId: string;
  text: string;
  depth: number;
  blockType: 'heading1' | 'heading2' | 'heading3' | 'bulleted_list' | 'todo';
  checked?: boolean;
}

export interface ParsedOutlineEdge {
  fromTempId: string;
  toTempId: string;
}

export type ParseOutlineResult =
  | {
      ok: true;
      nodes: ParsedOutlineNode[];
      edges: ParsedOutlineEdge[];
    }
  | {
      ok: false;
      error: string;
    };

const BRANCH_PALETTE: BlockColor[] = ['blue', 'green', 'amber', 'rose', 'gray'];

function blockOutlineRank(block: NotionBlock): number {
  const indent = Math.max(0, Math.min(6, block.indent ?? 0));
  switch (block.type) {
    case 'heading1':
    case 'toggle_h1':
      return 0;
    case 'heading2':
    case 'toggle_h2':
      return 1;
    case 'heading3':
    case 'toggle_h3':
      return 2;
    case 'callout':
    case 'quote':
      return 3 + indent;
    default:
      return 4 + indent;
  }
}

/**
 * Deterministically derives hierarchical Mind Map edges from a page's ordered blocks
 * (headings + indentation hierarchy) while preserving any user-created manual edges.
 * Runs in O(N) with $0 LLM token cost.
 */
export function inferBlockMindMapEdges(
  orderedBlocks: NotionBlock[],
  existingEdges: CanvasEdge[] = []
): CanvasEdge[] {
  const liveBlocks = orderedBlocks.filter((b) => !b.deleted && b.type !== 'divider');
  const validIds = new Set(liveBlocks.map((b) => b.id));

  const validExisting = existingEdges.filter(
    (e) => validIds.has(e.fromId) && validIds.has(e.toId) && e.fromId !== e.toId
  );
  const existingLabelByPair = new Map<string, string>();
  for (const e of validExisting) {
    if (e.label && e.label.trim()) {
      existingLabelByPair.set(`${e.fromId}->${e.toId}`, e.label.trim());
    }
  }

  // Preserve manual edges (and user-labeled mindmap edges) so semantic links are never lost
  const preservedManual = validExisting.filter(
    (e) => e.kind !== 'mindmap' || Boolean(e.label && e.label.trim())
  );
  const existingPairs = new Set(preservedManual.map((e) => `${e.fromId}->${e.toId}`));
  const hasIncomingManual = new Set(preservedManual.map((e) => e.toId));

  if (liveBlocks.length <= 1) {
    return preservedManual;
  }

  const hasAnyHeading = liveBlocks.some(
    (b) =>
      b.type === 'heading1' ||
      b.type === 'heading2' ||
      b.type === 'heading3' ||
      b.type === 'toggle_h1' ||
      b.type === 'toggle_h2' ||
      b.type === 'toggle_h3'
  );

  const generated: CanvasEdge[] = [];
  const stack: Array<{ id: string; rank: number }> = [];

  liveBlocks.forEach((block, idx) => {
    const rank = hasAnyHeading
      ? blockOutlineRank(block)
      : idx === 0
        ? 0
        : 1 + Math.max(0, Math.min(6, block.indent ?? 0));

    while (stack.length > 0 && stack[stack.length - 1].rank >= rank) {
      stack.pop();
    }

    const parent = stack[stack.length - 1];
    if (parent && parent.id !== block.id && !hasIncomingManual.has(block.id)) {
      const pairKey = `${parent.id}->${block.id}`;
      if (!existingPairs.has(pairKey)) {
        existingPairs.add(pairKey);
        generated.push({
          id: `mm_edge_${parent.id}_${block.id}`,
          fromId: parent.id,
          toId: block.id,
          label: existingLabelByPair.get(pairKey),
          kind: 'mindmap',
          routing: 'curved',
        });
      }
    }

    stack.push({ id: block.id, rank });
  });

  return [...preservedManual, ...generated];
}

/**
 * Derives hierarchical Mind Map edges for Database records using `parentRowId` first,
 * then status/category grouping hubs, while preserving manual user edges.
 */
export function inferDatabaseMindMapEdges(
  orderedRows: DatabaseRow[],
  properties: DatabaseProperty[],
  existingEdges: CanvasEdge[] = []
): CanvasEdge[] {
  const liveRows = orderedRows.filter((r) => !r.deleted);
  const validIds = new Set(liveRows.map((r) => r.id));

  const validExisting = existingEdges.filter(
    (e) => validIds.has(e.fromId) && validIds.has(e.toId) && e.fromId !== e.toId
  );
  const existingLabelByPair = new Map<string, string>();
  for (const e of validExisting) {
    if (e.label && e.label.trim()) {
      existingLabelByPair.set(`${e.fromId}->${e.toId}`, e.label.trim());
    }
  }

  const preservedManual = validExisting.filter(
    (e) => e.kind !== 'mindmap' || Boolean(e.label && e.label.trim())
  );
  const existingPairs = new Set(preservedManual.map((e) => `${e.fromId}->${e.toId}`));
  const hasIncoming = new Set(preservedManual.map((e) => e.toId));

  if (liveRows.length <= 1) {
    return preservedManual;
  }

  const generated: CanvasEdge[] = [];

  // 1. Honor explicit parentRowId hierarchy when present
  for (const row of liveRows) {
    if (row.parentRowId && validIds.has(row.parentRowId) && row.parentRowId !== row.id && !hasIncoming.has(row.id)) {
      const key = `${row.parentRowId}->${row.id}`;
      if (!existingPairs.has(key)) {
        existingPairs.add(key);
        hasIncoming.add(row.id);
        generated.push({
          id: `mm_row_${row.parentRowId}_${row.id}`,
          fromId: row.parentRowId,
          toId: row.id,
          label: existingLabelByPair.get(key),
          kind: 'mindmap',
          routing: 'curved',
        });
      }
    }
  }

  // 2. Group remaining unparented rows under the root record -> status lead records
  const rootRow = liveRows[0];
  const groupProp = properties.find((p) => p.type === 'status' || p.type === 'select');
  const laneLeadByStatus = new Map<string, string>();

  for (let i = 1; i < liveRows.length; i += 1) {
    const row = liveRows[i];
    if (hasIncoming.has(row.id)) continue;

    const statusLabel = groupProp
      ? String(row.properties[groupProp.id] ?? '').trim()
      : '';

    if (statusLabel) {
      const leadId = laneLeadByStatus.get(statusLabel);
      if (!leadId) {
        laneLeadByStatus.set(statusLabel, row.id);
        const key = `${rootRow.id}->${row.id}`;
        if (!existingPairs.has(key)) {
          existingPairs.add(key);
          hasIncoming.add(row.id);
          generated.push({
            id: `mm_row_${rootRow.id}_${row.id}`,
            fromId: rootRow.id,
            toId: row.id,
            label: existingLabelByPair.get(key) ?? statusLabel,
            kind: 'mindmap',
            routing: 'curved',
          });
        }
      } else if (leadId !== row.id) {
        const key = `${leadId}->${row.id}`;
        if (!existingPairs.has(key)) {
          existingPairs.add(key);
          hasIncoming.add(row.id);
          generated.push({
            id: `mm_row_${leadId}_${row.id}`,
            fromId: leadId,
            toId: row.id,
            label: existingLabelByPair.get(key),
            kind: 'mindmap',
            routing: 'curved',
          });
        }
      }
    } else {
      const key = `${rootRow.id}->${row.id}`;
      if (!existingPairs.has(key)) {
        existingPairs.add(key);
        hasIncoming.add(row.id);
        generated.push({
          id: `mm_row_${rootRow.id}_${row.id}`,
          fromId: rootRow.id,
          toId: row.id,
          label: existingLabelByPair.get(key),
          kind: 'mindmap',
          routing: 'curved',
        });
      }
    }
  }

  return [...preservedManual, ...generated];
}

function buildCycleSafeForest(orderedIds: string[], edges: CanvasEdge[]): {
  roots: string[];
  childrenMap: Map<string, string[]>;
  parentMap: Map<string, string>;
} {
  const idSet = new Set(orderedIds);
  const rawChildren = new Map<string, string[]>();
  const incomingCount = new Map<string, number>();

  for (const id of orderedIds) {
    rawChildren.set(id, []);
    incomingCount.set(id, 0);
  }

  for (const edge of edges) {
    if (!idSet.has(edge.fromId) || !idSet.has(edge.toId) || edge.fromId === edge.toId) continue;
    const list = rawChildren.get(edge.fromId)!;
    if (!list.includes(edge.toId)) {
      list.push(edge.toId);
      incomingCount.set(edge.toId, (incomingCount.get(edge.toId) ?? 0) + 1);
    }
  }

  const candidateRoots = orderedIds.filter((id) => (incomingCount.get(id) ?? 0) === 0);
  const visited = new Set<string>();
  const childrenMap = new Map<string, string[]>();
  const parentMap = new Map<string, string>();
  const roots: string[] = [];

  for (const id of orderedIds) {
    childrenMap.set(id, []);
  }

  const dfs = (nodeId: string) => {
    visited.add(nodeId);
    const kids = rawChildren.get(nodeId) ?? [];
    for (const childId of kids) {
      if (!visited.has(childId)) {
        childrenMap.get(nodeId)!.push(childId);
        parentMap.set(childId, nodeId);
        dfs(childId);
      }
    }
  };

  for (const rootId of candidateRoots) {
    if (!visited.has(rootId)) {
      roots.push(rootId);
      dfs(rootId);
    }
  }

  // Break any pure cycles (e.g. A -> B -> A where every node had incomingCount >= 1)
  for (const id of orderedIds) {
    if (!visited.has(id)) {
      roots.push(id);
      dfs(id);
    }
  }

  return { roots, childrenMap, parentMap };
}

/**
 * Computes a collision-free hierarchical Mind Map layout (`LR` Horizontal or `TB` Top-Down).
 * Guarantees sibling subtrees never overlap and centers parent nodes across child spans.
 */
export function computeMindMapTreeLayout(
  orderedIds: string[],
  edges: CanvasEdge[],
  currentBoxes: Record<string, SpatialBox>,
  options: {
    direction?: MindMapDirection;
    applyPillStyle?: boolean;
  } = {}
): Record<string, SpatialBox> {
  if (orderedIds.length === 0) return {};

  const direction: MindMapDirection = options.direction ?? 'LR';
  const applyPillStyle = Boolean(options.applyPillStyle);
  const { roots, childrenMap } = buildCycleSafeSafeForestWrapper(orderedIds, edges);

  const gapCross = direction === 'LR' ? 26 : 32;
  const gapMain = direction === 'LR' ? 112 : 96;
  const rootGap = 56;
  const startX = 72;
  const startY = 72;

  const resolvedSize = new Map<string, { width: number; height: number; style?: CanvasNodeStyle }>();
  for (const id of orderedIds) {
    const prev = currentBoxes[id];
    const kids = childrenMap.get(id) ?? [];
    const style: CanvasNodeStyle | undefined = applyPillStyle
      ? 'pill'
      : prev?.nodeStyle;

    if (style === 'pill') {
      const width = prev ? Math.min(360, Math.max(240, prev.width)) : kids.length > 0 ? 292 : 276;
      const height = kids.length > 0 ? 82 : 72;
      resolvedSize.set(id, { width, height, style });
    } else {
      const width = prev ? Math.min(380, Math.max(240, prev.width)) : 290;
      const height = prev ? Math.min(280, Math.max(112, prev.height)) : 124;
      resolvedSize.set(id, { width, height, style });
    }
  }

  // Bottom-up subtree cross-axis span calculation
  const subtreeSpan = new Map<string, number>();
  const measureSpan = (nodeId: string): number => {
    const size = resolvedSize.get(nodeId)!;
    const ownCross = direction === 'LR' ? size.height : size.width;
    const kids = childrenMap.get(nodeId) ?? [];
    if (kids.length === 0) {
      subtreeSpan.set(nodeId, ownCross);
      return ownCross;
    }
    let childrenTotal = 0;
    kids.forEach((kidId, idx) => {
      childrenTotal += measureSpan(kidId);
      if (idx > 0) childrenTotal += gapCross;
    });
    const span = Math.max(ownCross, childrenTotal);
    subtreeSpan.set(nodeId, span);
    return span;
  };

  for (const r of roots) {
    measureSpan(r);
  }

  const nextBoxes: Record<string, SpatialBox> = {};
  let zCounter = 1;

  const placeSubtree = (
    nodeId: string,
    mainCoord: number,
    crossStart: number,
    depth: number,
    branchColor: BlockColor
  ) => {
    const size = resolvedSize.get(nodeId)!;
    const prev = currentBoxes[nodeId];
    const span = subtreeSpan.get(nodeId) ?? (direction === 'LR' ? size.height : size.width);
    const ownCross = direction === 'LR' ? size.height : size.width;
    const centeredCross = crossStart + (span - ownCross) / 2;

    const x = direction === 'LR' ? mainCoord : centeredCross;
    const y = direction === 'LR' ? centeredCross : mainCoord;

    nextBoxes[nodeId] = clampSpatialBox(
      {
        ...prev,
        x: Math.round(x),
        y: Math.round(y),
        width: size.width,
        height: size.height,
        zIndex: zCounter++,
        nodeStyle: size.style ?? prev?.nodeStyle,
        color: prev?.color && prev.color !== 'default' ? prev.color : depth === 0 ? 'blue' : branchColor,
      },
      false
    );

    const kids = childrenMap.get(nodeId) ?? [];
    if (kids.length === 0) return;

    let totalKidsCross = 0;
    kids.forEach((kidId, idx) => {
      totalKidsCross += subtreeSpan.get(kidId) ?? 0;
      if (idx > 0) totalKidsCross += gapCross;
    });

    let childCrossCursor = crossStart + (span - totalKidsCross) / 2;
    const nextMain =
      mainCoord + (direction === 'LR' ? size.width : size.height) + gapMain;

    kids.forEach((kidId, idx) => {
      const inheritedColor =
        depth === 0
          ? BRANCH_PALETTE[(idx + 1) % BRANCH_PALETTE.length]
          : branchColor;
      placeSubtree(kidId, nextMain, childCrossCursor, depth + 1, inheritedColor);
      childCrossCursor += (subtreeSpan.get(kidId) ?? 0) + gapCross;
    });
  };

  let rootCursor = direction === 'LR' ? startY : startX;
  const fixedMain = direction === 'LR' ? startX : startY;

  roots.forEach((rootId, idx) => {
    const rootColor = idx === 0 ? 'blue' : BRANCH_PALETTE[idx % BRANCH_PALETTE.length];
    placeSubtree(rootId, fixedMain, rootCursor, 0, rootColor);
    rootCursor += (subtreeSpan.get(rootId) ?? 120) + rootGap;
  });

  return nextBoxes;
}

function buildCycleSafeSafeForestWrapper(orderedIds: string[], edges: CanvasEdge[]) {
  return buildCycleSafeForest(orderedIds, edges);
}

/**
 * Returns `[rootId, ...allConnectedDescendants]` using cycle-safe BFS so dragging a parent
 * branch moves its entire mind-map subtree without looping on cyclic graphs.
 */
export function getSubtreeNodeIds(rootId: string, edges: CanvasEdge[]): string[] {
  const adj = new Map<string, string[]>();
  for (const e of edges) {
    if (e.fromId === e.toId) continue;
    const list = adj.get(e.fromId) ?? [];
    list.push(e.toId);
    adj.set(e.fromId, list);
  }

  const visited = new Set<string>([rootId]);
  const queue: string[] = [rootId];
  const order: string[] = [];

  while (queue.length > 0) {
    const curr = queue.shift()!;
    order.push(curr);
    for (const next of adj.get(curr) ?? []) {
      if (!visited.has(next)) {
        visited.add(next);
        queue.push(next);
      }
    }
  }

  return order;
}

/**
 * Computes hidden descendant IDs for collapsed Mind Map parent branches (`box.collapsedBranch === true`)
 * along with exact total descendant counts for `+N` branch badges.
 */
export function computeHiddenByCollapsedBranches(
  orderedIds: string[],
  edges: CanvasEdge[],
  boxes: Record<string, SpatialBox>
): {
  hiddenNodeIds: Set<string>;
  descendantCountByNode: Record<string, number>;
  parentByNode: Record<string, string>;
} {
  const { childrenMap, parentMap } = buildCycleSafeForest(orderedIds, edges);
  const descendantCountByNode: Record<string, number> = {};
  const hiddenNodeIds = new Set<string>();
  const parentByNode: Record<string, string> = {};

  for (const [child, parent] of parentMap.entries()) {
    parentByNode[child] = parent;
  }

  const countDescendants = (nodeId: string): number => {
    const kids = childrenMap.get(nodeId) ?? [];
    let total = 0;
    for (const k of kids) {
      total += 1 + countDescendants(k);
    }
    descendantCountByNode[nodeId] = total;
    return total;
  };

  for (const id of orderedIds) {
    if (descendantCountByNode[id] === undefined) {
      countDescendants(id);
    }
  }

  const propagateCollapsed = (nodeId: string, ancestorCollapsed: boolean) => {
    if (ancestorCollapsed) {
      hiddenNodeIds.add(nodeId);
    }
    const nextCollapsed = ancestorCollapsed || Boolean(boxes[nodeId]?.collapsedBranch);
    for (const kid of childrenMap.get(nodeId) ?? []) {
      propagateCollapsed(kid, nextCollapsed);
    }
  };

  for (const id of orderedIds) {
    if (!parentMap.has(id)) {
      propagateCollapsed(id, false);
    }
  }

  return { hiddenNodeIds, descendantCountByNode, parentByNode };
}

/**
 * Organic cubic-Bezier branch connector anchored cleanly to node side ports (`LR`) or top/bottom ports (`TB`).
 */
export function computeMindMapBranchPath(
  from: SpatialBox,
  to: SpatialBox,
  direction: MindMapDirection = 'LR'
): { pathD: string; midX: number; midY: number } {
  if (direction === 'TB') {
    const startX = from.x + from.width / 2;
    const startY = from.y + from.height;
    const endX = to.x + to.width / 2;
    const endY = to.y;
    const dy = Math.max(36, Math.abs(endY - startY) * 0.5);
    const c1x = startX;
    const c1y = startY + dy;
    const c2x = endX;
    const c2y = endY - dy;
    return {
      pathD: `M ${Math.round(startX)} ${Math.round(startY)} C ${Math.round(c1x)} ${Math.round(c1y)}, ${Math.round(c2x)} ${Math.round(c2y)}, ${Math.round(endX)} ${Math.round(endY)}`,
      midX: Math.round((startX + endX) / 2),
      midY: Math.round((startY + endY) / 2),
    };
  }

  const goingRight = to.x + to.width / 2 >= from.x + from.width / 2;
  const startX = goingRight ? from.x + from.width : from.x;
  const startY = from.y + from.height / 2;
  const endX = goingRight ? to.x : to.x + to.width;
  const endY = to.y + to.height / 2;
  const dx = Math.max(44, Math.abs(endX - startX) * 0.48);
  const c1x = goingRight ? startX + dx : startX - dx;
  const c2x = goingRight ? endX - dx : endX + dx;

  return {
    pathD: `M ${Math.round(startX)} ${Math.round(startY)} C ${Math.round(c1x)} ${Math.round(startY)}, ${Math.round(c2x)} ${Math.round(endY)}, ${Math.round(endX)} ${Math.round(endY)}`,
    midX: Math.round((startX + endX) / 2),
    midY: Math.round((startY + endY) / 2),
  };
}

/**
 * Parses Markdown headings (`#`, `##`, `###`) and indented bullets/checkboxes into a
 * connected Mind Map node & edge specification with $0 LLM cost.
 * Rejects empty or whitespace-only input.
 */
export function parseOutlineTextToMindMapSpec(outlineText: string): ParseOutlineResult {
  const rawLines = outlineText
    .split(/\r?\n/)
    .map((line) => line.replace(/\t/g, '  '))
    .filter((line) => line.trim().length > 0);

  if (rawLines.length === 0) {
    return {
      ok: false,
      error: 'Paste at least one heading or indented bullet line to generate a mind map.',
    };
  }

  const nodes: ParsedOutlineNode[] = [];
  const edges: ParsedOutlineEdge[] = [];
  const stack: Array<{ tempId: string; rank: number }> = [];

  rawLines.slice(0, 120).forEach((line, idx) => {
    const trimmed = line.trim();
    const leadingSpaces = line.length - line.trimStart().length;
    const indentLevel = Math.floor(leadingSpaces / 2);

    let text = trimmed;
    let rank = 3 + indentLevel;
    let blockType: ParsedOutlineNode['blockType'] = 'bulleted_list';
    let checked: boolean | undefined;

    const headingMatch = trimmed.match(/^(#{1,3})\s+(.+)$/);
    const todoMatch = trimmed.match(/^[-*+]\s+\[([ xX])\]\s+(.+)$/);
    const bulletMatch = trimmed.match(/^(?:[-*+]|\d+\.)\s+(.+)$/);

    if (headingMatch) {
      const hashes = headingMatch[1].length;
      text = headingMatch[2].trim();
      rank = hashes - 1;
      blockType = hashes === 1 ? 'heading1' : hashes === 2 ? 'heading2' : 'heading3';
    } else if (todoMatch) {
      checked = todoMatch[1].toLowerCase() === 'x';
      text = todoMatch[2].trim();
      rank = 3 + indentLevel;
      blockType = 'todo';
    } else if (bulletMatch) {
      text = bulletMatch[1].trim();
      rank = 3 + indentLevel;
      blockType = 'bulleted_list';
    } else if (idx === 0) {
      rank = 0;
      blockType = 'heading1';
    }

    if (!text) return;

    const tempId = `outline_${idx + 1}`;
    while (stack.length > 0 && stack[stack.length - 1].rank >= rank) {
      stack.pop();
    }

    const parent = stack[stack.length - 1];
    if (parent) {
      edges.push({ fromTempId: parent.tempId, toTempId: tempId });
    }

    nodes.push({
      tempId,
      text,
      depth: stack.length,
      blockType,
      checked,
    });

    stack.push({ tempId, rank });
  });

  if (nodes.length === 0) {
    return {
      ok: false,
      error: 'No readable node titles were found in that outline.',
    };
  }

  return { ok: true, nodes, edges };
}

/**
 * Extracts unique `[[Page Title]]` wiki-links inside spatial node text so nodes can
 * render 1-click portal buttons to linked workspace pages or mirrored GitHub docs.
 */
export function extractWikiLinkTargets(text: string): string[] {
  if (!text || !text.includes('[[')) return [];
  const matches = text.matchAll(/\[\[([^\[\]|]+)(?:\|[^\[\]]+)?\]\]/g);
  const seen = new Set<string>();
  const targets: string[] = [];
  for (const m of matches) {
    const clean = m[1].trim();
    if (clean && !seen.has(clean.toLowerCase())) {
      seen.add(clean.toLowerCase());
      targets.push(clean);
    }
  }
  return targets;
}

/**
 * Computes a centered `CanvasViewport` (`panX`, `panY`, `zoom`) framing all visible boxes.
 */
export function computeFitToScreenViewport(
  boxes: SpatialBox[],
  containerWidth: number,
  containerHeight: number
): CanvasViewport {
  if (boxes.length === 0 || containerWidth <= 0 || containerHeight <= 0) {
    return { panX: 0, panY: 0, zoom: 1 };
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

  const pad = 64;
  const contentW = Math.max(240, maxX - minX + pad * 2);
  const contentH = Math.max(180, maxY - minY + pad * 2);
  const rawZoom = Math.min(containerWidth / contentW, containerHeight / contentH, 1.15);
  const zoom = Math.max(0.4, Math.min(1.15, Number(rawZoom.toFixed(2))));

  const contentCenterX = (minX + maxX) / 2;
  const contentCenterY = (minY + maxY) / 2;
  const panX = Math.round(containerWidth / 2 - contentCenterX * zoom);
  const panY = Math.round(containerHeight / 2 - contentCenterY * zoom);

  return clampViewport({ panX, panY, zoom });
}

export interface CompiledMindMapNode {
  id: string;
  text: string;
  depth: number;
  blockType: 'heading1' | 'heading2' | 'heading3' | 'bulleted_list' | 'todo' | 'callout';
  checked?: boolean;
  box: SpatialBox;
}

export type CompileMarkdownMindMapResult =
  | {
      ok: true;
      direction: MindMapDirection;
      nodes: CompiledMindMapNode[];
      edges: CanvasEdge[];
      bounds: { width: number; height: number };
      blocks: Array<Omit<NotionBlock, 'order' | 'hlc'>>;
    }
  | {
      ok: false;
      error: string;
    };

function cleanInlineMarkdownLabel(raw: string, maxChars = 112): string {
  const cleaned = raw
    // Preserve [[WikiLink]] while stripping external [Label](https://...) URLs to Label
    .replace(/\[([^\]]+)\]\(https?:\/\/[^)]+\)/g, '$1')
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/(?<!\w)_([^_]+)_(?!\w)/g, '$1')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/\s+/g, ' ')
    .trim();

  if (cleaned.length <= maxChars) return cleaned;
  return `${cleaned.slice(0, maxChars - 1).trimEnd()}…`;
}

/**
 * Deterministically compiles any full Markdown document (mirrored GitHub README, SPEC, ADR,
 * or Jarvis outline) into positioned Mind Map nodes, Bezier edges, canvas bounds, and
 * CRDT-ready NotionBlocks with $0.00 LLM token cost.
 */
export function compileMarkdownToMindMapGraph(
  markdown: string,
  options: {
    direction?: MindMapDirection;
    fallbackTitle?: string;
    maxNodes?: number;
    idPrefix?: string;
  } = {}
): CompileMarkdownMindMapResult {
  const direction: MindMapDirection = options.direction === 'TB' ? 'TB' : 'LR';
  const maxNodes = Math.max(4, Math.min(120, options.maxNodes ?? 72));
  const idPrefix = (options.idPrefix || 'mm_doc').replace(/[^a-zA-Z0-9_-]/g, '_');

  const lines = String(markdown || '').split(/\r?\n/);
  const rawItems: Array<{
    id: string;
    text: string;
    rank: number;
    blockType: CompiledMindMapNode['blockType'];
    checked?: boolean;
  }> = [];

  let i = 0;
  // Skip leading YAML frontmatter if present
  if (lines[0]?.trim() === '---') {
    let closeIdx = -1;
    for (let j = 1; j < Math.min(lines.length, 30); j += 1) {
      if (lines[j].trim() === '---') {
        closeIdx = j;
        break;
      }
    }
    if (closeIdx > 0) {
      i = closeIdx + 1;
    }
  }

  let inCodeFence = false;
  let paragraphRecordedUnderCurrentSection = false;

  while (i < lines.length && rawItems.length < maxNodes) {
    const rawLine = lines[i].replace(/\t/g, '  ');
    const trimmed = rawLine.trim();
    i += 1;

    if (!trimmed) continue;

    if (trimmed.startsWith('```') || trimmed.startsWith('~~~')) {
      inCodeFence = !inCodeFence;
      continue;
    }
    if (inCodeFence) continue;

    // Skip horizontal dividers, HTML comments, and Markdown table separator rows
    if (
      /^(-{3,}|\*{3,}|_{3,})$/.test(trimmed) ||
      trimmed.startsWith('<!--') ||
      /^\|[\s:|-]+\|$/.test(trimmed)
    ) {
      continue;
    }

    const headingMatch = trimmed.match(/^(#{1,4})\s+(.+)$/);
    if (headingMatch) {
      const hashes = headingMatch[1].length;
      const label = cleanInlineMarkdownLabel(headingMatch[2], 96);
      if (label) {
        rawItems.push({
          id: `${idPrefix}_${rawItems.length + 1}`,
          text: label,
          rank: Math.min(2, hashes - 1),
          blockType: hashes === 1 ? 'heading1' : hashes === 2 ? 'heading2' : 'heading3',
        });
        paragraphRecordedUnderCurrentSection = false;
      }
      continue;
    }

    if (trimmed.startsWith('>')) {
      const quoteText = cleanInlineMarkdownLabel(trimmed.replace(/^>+\s*/, ''), 108);
      if (quoteText && !quoteText.toLowerCase().startsWith('auto-mirrored from')) {
        rawItems.push({
          id: `${idPrefix}_${rawItems.length + 1}`,
          text: quoteText,
          rank: 3,
          blockType: 'callout',
        });
      }
      continue;
    }

    const leadingSpaces = rawLine.length - rawLine.trimStart().length;
    const indentLevel = Math.min(4, Math.floor(leadingSpaces / 2));

    const todoMatch = trimmed.match(/^[-*+]\s+\[([ xX])\]\s+(.+)$/);
    if (todoMatch) {
      const label = cleanInlineMarkdownLabel(todoMatch[2], 104);
      if (label) {
        rawItems.push({
          id: `${idPrefix}_${rawItems.length + 1}`,
          text: label,
          rank: 3 + indentLevel,
          blockType: 'todo',
          checked: todoMatch[1].toLowerCase() === 'x',
        });
      }
      continue;
    }

    const bulletMatch = trimmed.match(/^(?:[-*+]|\d+\.)\s+(.+)$/);
    if (bulletMatch) {
      const label = cleanInlineMarkdownLabel(bulletMatch[1], 104);
      if (label) {
        rawItems.push({
          id: `${idPrefix}_${rawItems.length + 1}`,
          text: label,
          rank: 3 + indentLevel,
          blockType: 'bulleted_list',
        });
      }
      continue;
    }

    // Include at most 1 concise summary paragraph per heading section so README prose doesn't bloat leaf nodes
    if (!paragraphRecordedUnderCurrentSection && !trimmed.startsWith('|')) {
      const label = cleanInlineMarkdownLabel(trimmed, 108);
      if (label) {
        const isFirstItem = rawItems.length === 0 && !options.fallbackTitle;
        rawItems.push({
          id: `${idPrefix}_${rawItems.length + 1}`,
          text: label,
          rank: isFirstItem ? 0 : 3,
          blockType: isFirstItem ? 'heading1' : 'bulleted_list',
        });
        paragraphRecordedUnderCurrentSection = true;
      }
    }
  }

  if (rawItems.length === 0) {
    return {
      ok: false,
      error: 'No readable Markdown headings, bullets, or summary lines were found to build a Mind Map.',
    };
  }

  // Synthesize a single root H1 from fallbackTitle when the doc has no top-level H1 or has multiple H1s
  const h1Count = rawItems.filter((it) => it.rank === 0).length;
  const fallbackRoot = options.fallbackTitle ? cleanInlineMarkdownLabel(options.fallbackTitle, 92) : '';
  if (fallbackRoot && (h1Count === 0 || h1Count > 1)) {
    for (const item of rawItems) {
      item.rank += 1;
    }
    rawItems.unshift({
      id: `${idPrefix}_root`,
      text: fallbackRoot,
      rank: 0,
      blockType: 'heading1',
    });
  } else if (h1Count === 0) {
    rawItems[0].rank = 0;
    rawItems[0].blockType = 'heading1';
  }

  const edges: CanvasEdge[] = [];
  const depthById = new Map<string, number>();
  const stack: Array<{ id: string; rank: number }> = [];

  for (const item of rawItems) {
    while (stack.length > 0 && stack[stack.length - 1].rank >= item.rank) {
      stack.pop();
    }
    const parent = stack[stack.length - 1];
    if (parent) {
      edges.push({
        id: `mm_edge_${parent.id}_${item.id}`,
        fromId: parent.id,
        toId: item.id,
        kind: 'mindmap',
        routing: 'curved',
      });
    }
    depthById.set(item.id, stack.length);
    stack.push({ id: item.id, rank: item.rank });
  }

  const orderedIds = rawItems.map((it) => it.id);
  const boxes = computeMindMapTreeLayout(orderedIds, edges, {}, {
    direction,
    applyPillStyle: true,
  });

  let maxX = 480;
  let maxY = 320;
  for (const box of Object.values(boxes)) {
    maxX = Math.max(maxX, box.x + box.width + 88);
    maxY = Math.max(maxY, box.y + box.height + 88);
  }

  const nodes: CompiledMindMapNode[] = rawItems.map((it) => ({
    id: it.id,
    text: it.text,
    depth: depthById.get(it.id) ?? 0,
    blockType: it.blockType,
    checked: it.checked,
    box: boxes[it.id],
  }));

  const blocks: Array<Omit<NotionBlock, 'order' | 'hlc'>> = nodes.map((node) => ({
    id: node.id,
    type: node.blockType,
    content: node.text,
    checked: node.checked,
    indent: Math.max(0, Math.min(4, node.depth - 1)),
    canvas: node.box,
  }));

  return {
    ok: true,
    direction,
    nodes,
    edges,
    bounds: { width: Math.round(maxX), height: Math.round(maxY) },
    blocks,
  };
}

