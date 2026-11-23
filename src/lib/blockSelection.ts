import type { BlockColor, BlockType, NotionBlock } from '../types/notion';
import { generateOrderKey } from './crdt';

export interface RectBox {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

export interface BlockRectEntry {
  id: string;
  rect: RectBox;
}

export type BatchInlineFormat = 'bold' | 'italic' | 'strike' | 'code';

export type BatchStyleAction =
  | { kind: 'turn_into'; blockType: BlockType }
  | { kind: 'bg_color'; color: BlockColor }
  | { kind: 'inline_format'; format: BatchInlineFormat }
  | { kind: 'indent'; delta: 1 | -1 };

export type BatchMoveTarget =
  | { kind: 'up' }
  | { kind: 'down' }
  | { kind: 'top' }
  | { kind: 'bottom' }
  | { kind: 'index'; targetIndex: number };

/**
 * Computes a contiguous inclusive block ID selection between anchorId and targetId
 * following document order. Falls back to [targetId] if anchor is missing.
 */
export function computeShiftSelectionRange(
  orderedIds: string[],
  anchorId: string | null,
  targetId: string
): string[] {
  const targetIdx = orderedIds.indexOf(targetId);
  if (targetIdx === -1) return [];
  if (!anchorId) return [targetId];
  const anchorIdx = orderedIds.indexOf(anchorId);
  if (anchorIdx === -1) return [targetId];
  const start = Math.min(anchorIdx, targetIdx);
  const end = Math.max(anchorIdx, targetIdx);
  return orderedIds.slice(start, end + 1);
}

/**
 * Toggles an individual block ID in a multi-selection while keeping document order.
 */
export function toggleBlockInSelection(
  orderedIds: string[],
  currentSelected: string[],
  targetId: string
): string[] {
  if (!orderedIds.includes(targetId)) return currentSelected;
  const nextSet = new Set(currentSelected);
  if (nextSet.has(targetId)) {
    nextSet.delete(targetId);
  } else {
    nextSet.add(targetId);
  }
  return orderedIds.filter((id) => nextSet.has(id));
}

/**
 * Normalizes raw drag start/end viewport coordinates into an axis-aligned RectBox.
 */
export function normalizeMarqueeRect(
  startX: number,
  startY: number,
  currentX: number,
  currentY: number
): RectBox {
  return {
    left: Math.min(startX, currentX),
    top: Math.min(startY, currentY),
    right: Math.max(startX, currentX),
    bottom: Math.max(startY, currentY),
  };
}

/**
 * Returns all block IDs whose bounding rectangle intersects the marquee rectangle.
 */
export function computeMarqueeSelectedIds(
  blockRects: BlockRectEntry[],
  marquee: RectBox
): string[] {
  if (marquee.right <= marquee.left && marquee.bottom <= marquee.top) {
    return [];
  }
  return blockRects
    .filter(
      ({ rect }) =>
        marquee.left < rect.right &&
        marquee.right > rect.left &&
        marquee.top < rect.bottom &&
        marquee.bottom > rect.top
    )
    .map((entry) => entry.id);
}

/**
 * Computes new lexicographic fractional-index `order` strings for a batch of selected blocks.
 * Preserves the relative document order of the selected blocks and generates strictly increasing
 * keys between the neighboring unselected blocks.
 */
export function planBatchMoveOrders(
  orderedBlocks: NotionBlock[],
  selectedIds: string[],
  target: BatchMoveTarget
): Record<string, string> {
  if (selectedIds.length === 0 || orderedBlocks.length <= 1) {
    return {};
  }

  const selectedSet = new Set(selectedIds);
  const selectedInOrder = orderedBlocks.filter((b) => selectedSet.has(b.id));
  if (selectedInOrder.length === 0) return {};

  const unselected = orderedBlocks.filter((b) => !selectedSet.has(b.id));
  if (unselected.length === 0) return {};

  // Find current span indices in orderedBlocks
  const selectedIndices = orderedBlocks
    .map((b, idx) => (selectedSet.has(b.id) ? idx : -1))
    .filter((idx) => idx !== -1);
  const firstSelectedIdx = selectedIndices[0];
  const lastSelectedIdx = selectedIndices[selectedIndices.length - 1];

  // Count how many unselected blocks sit before the insertion slot
  let insertAtUnselected = 0;

  if (target.kind === 'top') {
    insertAtUnselected = 0;
  } else if (target.kind === 'bottom') {
    insertAtUnselected = unselected.length;
  } else if (target.kind === 'up') {
    // Count unselected blocks strictly before firstSelectedIdx, then step back by 1
    const unselectedBeforeFirst = orderedBlocks
      .slice(0, firstSelectedIdx)
      .filter((b) => !selectedSet.has(b.id)).length;
    insertAtUnselected = Math.max(0, unselectedBeforeFirst - 1);
  } else if (target.kind === 'down') {
    // Count unselected blocks before lastSelectedIdx, then step forward by 1
    const unselectedBeforeLast = orderedBlocks
      .slice(0, lastSelectedIdx + 1)
      .filter((b) => !selectedSet.has(b.id)).length;
    insertAtUnselected = Math.min(unselected.length, unselectedBeforeLast + 1);
  } else {
    // Map targetIndex (index in original orderedBlocks) to unselected slot
    const clampedTarget = Math.max(0, Math.min(orderedBlocks.length, target.targetIndex));
    const unselectedBeforeTarget = orderedBlocks
      .slice(0, clampedTarget)
      .filter((b) => !selectedSet.has(b.id)).length;
    insertAtUnselected = Math.max(0, Math.min(unselected.length, unselectedBeforeTarget));
  }

  const prevOrder = insertAtUnselected > 0 ? unselected[insertAtUnselected - 1].order : null;
  const nextOrder =
    insertAtUnselected < unselected.length ? unselected[insertAtUnselected].order : null;

  const updates: Record<string, string> = {};
  let cursor = prevOrder;
  for (const blk of selectedInOrder) {
    const nextKey = generateOrderKey(cursor, nextOrder);
    updates[blk.id] = nextKey;
    cursor = nextKey;
  }
  return updates;
}

const INLINE_WRAPPERS: Record<BatchInlineFormat, { prefix: string; suffix: string }> = {
  bold: { prefix: '**', suffix: '**' },
  italic: { prefix: '*', suffix: '*' },
  strike: { prefix: '~~', suffix: '~~' },
  code: { prefix: '`', suffix: '`' },
};

/**
 * Computes a safe CRDT patch for a single block when applying a batch style action.
 * Returns null if the block should remain unchanged (e.g. inline bold on a divider or code block).
 */
export function planBatchStylePatch(
  block: NotionBlock,
  action: BatchStyleAction
): Partial<Omit<NotionBlock, 'id' | 'hlc'>> | null {
  if (action.kind === 'bg_color') {
    return { bgColor: action.color === 'default' ? undefined : action.color };
  }

  if (action.kind === 'indent') {
    if (block.type === 'divider' || block.type === 'image') return null;
    const nextIndent = Math.max(0, Math.min(3, (block.indent ?? 0) + action.delta));
    if (nextIndent === (block.indent ?? 0)) return null;
    return { indent: nextIndent };
  }

  if (action.kind === 'turn_into') {
    if (block.type === 'image' || block.type === 'database') return null;
    const targetType = action.blockType;
    return {
      type: targetType,
      checked: targetType === 'todo' ? Boolean(block.checked) : undefined,
      collapsed: targetType === 'toggle' ? Boolean(block.collapsed) : undefined,
      toggleBody: targetType === 'toggle' ? block.toggleBody ?? '' : block.toggleBody,
      language: targetType === 'code' ? block.language || 'typescript' : block.language,
      icon: targetType === 'callout' ? block.icon || '💡' : block.icon,
    };
  }

  if (action.kind === 'inline_format') {
    if (
      block.type === 'code' ||
      block.type === 'divider' ||
      block.type === 'image' ||
      block.type === 'database'
    ) {
      return null;
    }
    const trimmed = block.content.trim();
    if (!trimmed) return null;

    const { prefix, suffix } = INLINE_WRAPPERS[action.format];
    const alreadyWrapped =
      trimmed.startsWith(prefix) &&
      trimmed.endsWith(suffix) &&
      trimmed.length > prefix.length + suffix.length;

    const nextContent = alreadyWrapped
      ? trimmed.slice(prefix.length, trimmed.length - suffix.length)
      : `${prefix}${trimmed}${suffix}`;

    return { content: nextContent };
  }

  return null;
}

export const BLOCK_COLOR_OPTIONS: {
  id: BlockColor;
  label: string;
  swatchClass: string;
  surfaceClass: string;
}[] = [
  {
    id: 'default',
    label: 'Default',
    swatchClass: 'bg-white border-black/20 dark:bg-[#191919] dark:border-white/25',
    surfaceClass: '',
  },
  {
    id: 'gray',
    label: 'Gray',
    swatchClass: 'bg-[#F1F1EF] border-black/15 dark:bg-[#2C2C2A] dark:border-white/15',
    surfaceClass: 'bg-[#F1F1EF]/90 dark:bg-[#2A2A28]',
  },
  {
    id: 'amber',
    label: 'Amber',
    swatchClass: 'bg-[#FBF3DB] border-amber-400/50 dark:bg-amber-950/50 dark:border-amber-600/40',
    surfaceClass: 'bg-[#FBF3DB]/85 dark:bg-amber-950/35',
  },
  {
    id: 'blue',
    label: 'Blue',
    swatchClass: 'bg-[#E7F3F8] border-sky-400/50 dark:bg-sky-950/50 dark:border-sky-600/40',
    surfaceClass: 'bg-[#E7F3F8]/85 dark:bg-sky-950/35',
  },
  {
    id: 'green',
    label: 'Green',
    swatchClass: 'bg-[#EDF3EC] border-emerald-400/50 dark:bg-emerald-950/50 dark:border-emerald-600/40',
    surfaceClass: 'bg-[#EDF3EC]/85 dark:bg-emerald-950/35',
  },
  {
    id: 'rose',
    label: 'Rose',
    swatchClass: 'bg-[#FDEBEC] border-rose-400/50 dark:bg-rose-950/50 dark:border-rose-600/40',
    surfaceClass: 'bg-[#FDEBEC]/85 dark:bg-rose-950/35',
  },
];

export function getBlockTintClass(color?: BlockColor): string {
  if (!color || color === 'default') return '';
  return BLOCK_COLOR_OPTIONS.find((c) => c.id === color)?.surfaceClass ?? '';
}
