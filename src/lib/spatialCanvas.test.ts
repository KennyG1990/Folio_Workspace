import test from 'node:test';
import assert from 'node:assert/strict';
import {
  autoArrangeSpatialBoxes,
  CANVAS_MIN_HEIGHT,
  CANVAS_MIN_WIDTH,
  clampSpatialBox,
  computeCanvasContentBounds,
  resolveBlockSpatialBoxes,
  resolveDatabaseRowSpatialBoxes,
  snapCoordinate,
} from './spatialCanvas';
import type { DatabaseProperty, DatabaseRow, NotionBlock } from '../types/notion';

test('snapCoordinate and clampSpatialBox enforce grid and minimum dimensions', () => {
  assert.equal(snapCoordinate(33, true, 20), 40);
  assert.equal(snapCoordinate(33, false, 20), 33);

  const clamped = clampSpatialBox({ x: -50, y: -12, width: 80, height: 40 }, true);
  assert.equal(clamped.x, 0);
  assert.equal(clamped.y, 0);
  assert.equal(clamped.width, CANVAS_MIN_WIDTH);
  assert.equal(clamped.height, CANVAS_MIN_HEIGHT);
});

test('resolveBlockSpatialBoxes preserves persisted coordinates and places new blocks cleanly', () => {
  const blocks: NotionBlock[] = [
    {
      id: 'b1',
      type: 'heading1',
      content: 'Architecture Overview',
      order: '1',
      hlc: '001',
      canvas: { x: 420, y: 180, width: 390, height: 145, zIndex: 4 },
    },
    {
      id: 'b2',
      type: 'paragraph',
      content: 'Unpositioned note block that needs initial layout',
      order: '2',
      hlc: '002',
    },
  ];

  const resolved = resolveBlockSpatialBoxes(blocks, 2);
  assert.deepEqual(resolved.b1, { x: 420, y: 180, width: 390, height: 145, zIndex: 4 });
  assert.ok(resolved.b2.x >= 48);
  assert.ok(resolved.b2.y >= 48);
  assert.ok(resolved.b2.width >= CANVAS_MIN_WIDTH);
  assert.ok(resolved.b2.height >= CANVAS_MIN_HEIGHT);
});

test('resolveDatabaseRowSpatialBoxes arranges rows into status lanes and keeps saved positions', () => {
  const props: DatabaseProperty[] = [
    { id: 'p_title', name: 'Name', type: 'title' },
    { id: 'p_status', name: 'Status', type: 'status', options: ['Backlog', 'In Progress', 'Done'] },
  ];
  const rows: DatabaseRow[] = [
    { id: 'r1', properties: { p_title: 'Item A', p_status: 'Backlog' }, order: '1', hlc: '001' },
    { id: 'r2', properties: { p_title: 'Item B', p_status: 'Done' }, order: '2', hlc: '002' },
    {
      id: 'r3',
      properties: { p_title: 'Pinned Item', p_status: 'In Progress' },
      order: '3',
      hlc: '003',
      canvas: { x: 777, y: 333, width: 340, height: 220, zIndex: 9 },
    },
  ];

  const boxes = resolveDatabaseRowSpatialBoxes(rows, props, 'p_status');
  assert.equal(boxes.r3.x, 777);
  assert.equal(boxes.r3.y, 333);
  assert.ok(boxes.r2.x > boxes.r1.x, 'Done lane should sit to the right of Backlog lane');
});

test('autoArrangeSpatialBoxes tidies overlapping cards and computeCanvasContentBounds fits them', () => {
  const messy = {
    a: { x: 10, y: 10, width: 300, height: 140, zIndex: 1 },
    b: { x: 15, y: 12, width: 300, height: 160, zIndex: 2 },
    c: { x: 20, y: 14, width: 300, height: 150, zIndex: 3 },
  };
  const arranged = autoArrangeSpatialBoxes(['a', 'b', 'c'], messy, 3);
  assert.notEqual(arranged.a.x, arranged.b.x);
  assert.notEqual(arranged.b.x, arranged.c.x);

  const bounds = computeCanvasContentBounds(Object.values(arranged));
  assert.ok(bounds.maxX >= arranged.c.x + arranged.c.width);
  assert.ok(bounds.width >= 1200);
});
