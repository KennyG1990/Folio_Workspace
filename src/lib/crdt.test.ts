import test from 'node:test';
import assert from 'node:assert/strict';
import {
  compareHlc,
  createHlcState,
  generateOrderKey,
  getOrderedBlocks,
  mergePage,
  mergeWorkspaces,
  receiveHlc,
  tickHlc,
} from './crdt';
import { createInitialWorkspace } from './seedData';

test('HLC remains strictly monotonic and merges remote future clocks', () => {
  const c1 = createHlcState('laptopA', 1000);
  const t1 = tickHlc(c1, 1000);
  const t2 = tickHlc(t1.next, 1000);
  assert.equal(compareHlc(t1.hlc, t2.hlc), -1);

  const remote = tickHlc(createHlcState('phoneB', 5000), 5000);
  const merged = receiveHlc(t2.next, remote.hlc, 1005);
  assert.equal(compareHlc(remote.hlc, merged.hlc), -1);
  assert.equal(merged.next.physical, 5000);
});

test('Fractional indexing generates strictly ordered intermediate keys', () => {
  const first = generateOrderKey(null, null);
  const third = generateOrderKey(first, null);
  const second = generateOrderKey(first, third);
  const betweenFirstAndSecond = generateOrderKey(first, second);

  assert.ok(first < betweenFirstAndSecond);
  assert.ok(betweenFirstAndSecond < second);
  assert.ok(second < third);
});

test('Offline concurrent edits to different blocks merge without data loss and satisfy CRDT commutativity', () => {
  const base = createInitialWorkspace('seed');
  const pageA = structuredClone(base.pages.page_welcome);
  const pageB = structuredClone(base.pages.page_welcome);

  let clockA = createHlcState('deviceA', 2_000_000_000_000);
  let clockB = createHlcState('deviceB', 2_000_000_000_000);

  // Device A edits block 1 offline
  const tickA = tickHlc(clockA, 2_000_000_000_100);
  clockA = tickA.next;
  pageA.blocks.welcome_b1 = {
    ...pageA.blocks.welcome_b1,
    content: 'Edited on Laptop A while offline',
    hlc: tickA.hlc,
  };
  pageA.hlc = tickA.hlc;

  // Device B adds a brand-new block offline
  const tickB = tickHlc(clockB, 2_000_000_000_200);
  clockB = tickB.next;
  const orderedB = getOrderedBlocks(pageB);
  const lastOrder = orderedB[orderedB.length - 1].order;
  pageB.blocks.offline_b_new = {
    id: 'offline_b_new',
    type: 'todo',
    checked: false,
    content: 'Added on Phone B during flight',
    order: generateOrderKey(lastOrder, null),
    hlc: tickB.hlc,
  };
  pageB.hlc = tickB.hlc;

  const ab = mergePage(pageA, pageB);
  const ba = mergePage(pageB, pageA);

  // Both concurrent changes survive
  assert.equal(ab.blocks.welcome_b1.content, 'Edited on Laptop A while offline');
  assert.equal(ab.blocks.offline_b_new.content, 'Added on Phone B during flight');

  // Commutativity: merge(A, B) === merge(B, A)
  assert.deepEqual(ab, ba);

  // Idempotency: merge(AB, AB) === AB
  assert.deepEqual(mergePage(ab, ab), ab);
});

test('Workspace-level CRDT merge preserves independent database row edits across devices', () => {
  const wsA = createInitialWorkspace('devA');
  const wsB = createInitialWorkspace('devB');

  const hlcA = tickHlc(createHlcState('devA', 2_100_000_000_000), 2_100_000_000_000).hlc;
  const hlcB = tickHlc(createHlcState('devB', 2_100_000_000_500), 2_100_000_000_500).hlc;

  wsA.pages.page_roadmap.database!.rows.row_3.properties.prop_status = 'Shipped';
  wsA.pages.page_roadmap.database!.rows.row_3.hlc = hlcA;

  wsB.pages.page_roadmap.database!.rows.row_6.properties.prop_status = 'In Progress';
  wsB.pages.page_roadmap.database!.rows.row_6.hlc = hlcB;

  const merged = mergeWorkspaces(wsA, wsB);
  assert.equal(merged.pages.page_roadmap.database!.rows.row_3.properties.prop_status, 'Shipped');
  assert.equal(merged.pages.page_roadmap.database!.rows.row_6.properties.prop_status, 'In Progress');
});
