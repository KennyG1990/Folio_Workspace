import test from 'node:test';
import assert from 'node:assert/strict';
import type { NotionBlock } from '../types/notion';
import {
  computeMarqueeSelectedIds,
  computeShiftSelectionRange,
  normalizeMarqueeRect,
  planBatchMoveOrders,
  planBatchStylePatch,
  toggleBlockInSelection,
} from './blockSelection';
import { generateSequentialOrderKeys } from './crdt';

function makeBlocks(count: number): NotionBlock[] {
  const keys = generateSequentialOrderKeys(count);
  return keys.map((order, idx) => ({
    id: `b${idx + 1}`,
    type: 'paragraph',
    content: `Block ${idx + 1}`,
    order,
    hlc: `000000000000${idx + 1}-0000-test`,
  }));
}

function applyOrders(blocks: NotionBlock[], updates: Record<string, string>): string[] {
  return blocks
    .map((b) => (updates[b.id] ? { ...b, order: updates[b.id] } : b))
    .sort((a, b) => (a.order < b.order ? -1 : a.order > b.order ? 1 : 0))
    .map((b) => b.id);
}

test('computeShiftSelectionRange selects contiguous range forward and backward', () => {
  const ids = ['b1', 'b2', 'b3', 'b4', 'b5'];
  assert.deepEqual(computeShiftSelectionRange(ids, 'b2', 'b4'), ['b2', 'b3', 'b4']);
  assert.deepEqual(computeShiftSelectionRange(ids, 'b4', 'b2'), ['b2', 'b3', 'b4']);
  assert.deepEqual(computeShiftSelectionRange(ids, null, 'b3'), ['b3']);
  // Negative path: unknown target returns empty selection
  assert.deepEqual(computeShiftSelectionRange(ids, 'b1', 'missing'), []);
});

test('toggleBlockInSelection preserves document order when toggling non-contiguous blocks', () => {
  const ids = ['b1', 'b2', 'b3', 'b4'];
  const afterAdd = toggleBlockInSelection(ids, ['b4'], 'b2');
  assert.deepEqual(afterAdd, ['b2', 'b4']);
  const afterRemove = toggleBlockInSelection(ids, afterAdd, 'b4');
  assert.deepEqual(afterRemove, ['b2']);
});

test('computeMarqueeSelectedIds matches intersecting block boxes and ignores misses', () => {
  const rects = [
    { id: 'b1', rect: { left: 100, top: 100, right: 600, bottom: 140 } },
    { id: 'b2', rect: { left: 100, top: 150, right: 600, bottom: 190 } },
    { id: 'b3', rect: { left: 100, top: 200, right: 600, bottom: 240 } },
    { id: 'b4', rect: { left: 100, top: 250, right: 600, bottom: 290 } },
  ];
  // Drag upwards from bottom-right to top-left across b2 and b3
  const marquee = normalizeMarqueeRect(500, 220, 120, 160);
  assert.deepEqual(computeMarqueeSelectedIds(rects, marquee), ['b2', 'b3']);

  // Negative path: marquee completely outside all blocks returns empty
  const miss = normalizeMarqueeRect(10, 10, 80, 80);
  assert.deepEqual(computeMarqueeSelectedIds(rects, miss), []);
});

test('planBatchMoveOrders moves contiguous and non-contiguous selections cleanly', () => {
  const blocks = makeBlocks(5);

  // Move [b3, b4] up by 1 -> [b1, b3, b4, b2, b5]
  const upUpdates = planBatchMoveOrders(blocks, ['b3', 'b4'], { kind: 'up' });
  assert.deepEqual(applyOrders(blocks, upUpdates), ['b1', 'b3', 'b4', 'b2', 'b5']);

  // Move [b2, b4] (non-contiguous) down -> gathers below b5 -> [b1, b3, b5, b2, b4]
  const downUpdates = planBatchMoveOrders(blocks, ['b2', 'b4'], { kind: 'down' });
  assert.deepEqual(applyOrders(blocks, downUpdates), ['b1', 'b3', 'b5', 'b2', 'b4']);

  // Move [b4, b5] to top -> [b4, b5, b1, b2, b3]
  const topUpdates = planBatchMoveOrders(blocks, ['b4', 'b5'], { kind: 'top' });
  assert.deepEqual(applyOrders(blocks, topUpdates), ['b4', 'b5', 'b1', 'b2', 'b3']);

  // Move [b1, b2] to bottom -> [b3, b4, b5, b1, b2]
  const bottomUpdates = planBatchMoveOrders(blocks, ['b1', 'b2'], { kind: 'bottom' });
  assert.deepEqual(applyOrders(blocks, bottomUpdates), ['b3', 'b4', 'b5', 'b1', 'b2']);
});

test('planBatchStylePatch handles turn_into, tint color, inline toggle, and safe skips', () => {
  const [p] = makeBlocks(1);

  assert.deepEqual(planBatchStylePatch(p, { kind: 'bg_color', color: 'amber' }), {
    bgColor: 'amber',
  });
  assert.deepEqual(planBatchStylePatch(p, { kind: 'bg_color', color: 'default' }), {
    bgColor: undefined,
  });

  const boldPatch = planBatchStylePatch(p, { kind: 'inline_format', format: 'bold' });
  assert.deepEqual(boldPatch, { content: '**Block 1**' });

  // Toggling bold again unwraps cleanly
  const unboldPatch = planBatchStylePatch(
    { ...p, content: '**Block 1**' },
    { kind: 'inline_format', format: 'bold' }
  );
  assert.deepEqual(unboldPatch, { content: 'Block 1' });

  const todoPatch = planBatchStylePatch(p, { kind: 'turn_into', blockType: 'todo' });
  assert.equal(todoPatch?.type, 'todo');
  assert.equal(todoPatch?.checked, false);

  // Negative path: inline formatting skips divider and code blocks safely
  const divider: NotionBlock = { ...p, type: 'divider', content: '' };
  const codeBlock: NotionBlock = { ...p, type: 'code', content: 'const x = 1;' };
  assert.equal(planBatchStylePatch(divider, { kind: 'inline_format', format: 'italic' }), null);
  assert.equal(planBatchStylePatch(codeBlock, { kind: 'inline_format', format: 'bold' }), null);
});
