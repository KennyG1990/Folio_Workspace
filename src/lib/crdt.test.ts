import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  computeBlockMoveOrderKey,
  generateOrderKey,
  generateSequentialOrderKeys,
  getOrderedBlocks,
} from './crdt';
import type { NotionBlock, NotionPage } from '../types/notion';

function makeBlock(id: string, order: string, content = id): NotionBlock {
  return {
    id,
    type: 'paragraph',
    content,
    order,
    hlc: '0000000000001-0000-test',
  };
}

function makePage(blocks: NotionBlock[]): NotionPage {
  return {
    id: 'pg_test',
    title: 'Test Page',
    icon: '📄',
    parentId: null,
    pageType: 'page',
    isFavorite: false,
    isTrashed: false,
    mcpExposed: false,
    order: 'V',
    tags: [],
    style: { font: 'sans', smallText: false, fullWidth: false },
    blocks: Object.fromEntries(blocks.map((b) => [b.id, b])),
    createdAt: 1,
    updatedAt: 1,
    hlc: '0000000000001-0000-test',
  };
}

describe('CRDT fractional indexing & dnd-kit block reordering', () => {
  it('maintains strict prev < key < next across repeated start, end, and tight midpoint insertions', () => {
    // 50 consecutive prepends before the head
    let head = 'V';
    for (let i = 0; i < 50; i += 1) {
      const nextHead = generateOrderKey(null, head);
      assert.ok(nextHead < head, `Expected "${nextHead}" < "${head}" at prepend #${i}`);
      head = nextHead;
    }

    // 50 consecutive appends after the tail
    let tail = 'V';
    for (let i = 0; i < 50; i += 1) {
      const nextTail = generateOrderKey(tail, null);
      assert.ok(nextTail > tail, `Expected "${nextTail}" > "${tail}" at append #${i}`);
      tail = nextTail;
    }

    // Tight adjacent boundaries including 'null'..'1' and '0V'..'1' and 'A'..'B'
    const tightPairs: Array<[string | null, string]> = [
      [null, '1'],
      ['0V', '1'],
      ['A', 'B'],
      ['AV', 'AW'],
      ['001', '002'],
    ];
    for (const [lo, hi] of tightPairs) {
      const mid = generateOrderKey(lo, hi);
      if (lo !== null) {
        assert.ok(lo < mid, `Expected "${lo}" < "${mid}"`);
      }
      assert.ok(mid < hi, `Expected "${mid}" < "${hi}"`);
    }

    // 40 consecutive midpoint insertions between two keys
    let left = 'A';
    const right = 'B';
    for (let i = 0; i < 40; i += 1) {
      const mid = generateOrderKey(left, right);
      assert.ok(left < mid && mid < right, `Expected "${left}" < "${mid}" < "${right}" at step ${i}`);
      left = mid;
    }
  });

  it('computes accurate CRDT order keys when dragging blocks up, down, to top, and to bottom', () => {
    const keys = generateSequentialOrderKeys(5);
    const page = makePage([
      makeBlock('b0', keys[0]),
      makeBlock('b1', keys[1]),
      makeBlock('b2', keys[2]),
      makeBlock('b3', keys[3]),
      makeBlock('b4', keys[4]),
    ]);

    // Move b0 down onto b3 -> expected order: [b1, b2, b3, b0, b4]
    const moveDown = computeBlockMoveOrderKey(getOrderedBlocks(page), 'b0', 'b3');
    assert.ok(moveDown);
    assert.equal(moveDown.targetIndex, 3);
    page.blocks.b0 = { ...page.blocks.b0, order: moveDown.order };
    assert.deepEqual(
      getOrderedBlocks(page).map((b) => b.id),
      ['b1', 'b2', 'b3', 'b0', 'b4']
    );

    // Move b4 up onto b1 (index 0) -> expected order: [b4, b1, b2, b3, b0]
    const moveTop = computeBlockMoveOrderKey(getOrderedBlocks(page), 'b4', 'b1');
    assert.ok(moveTop);
    assert.equal(moveTop.targetIndex, 0);
    page.blocks.b4 = { ...page.blocks.b4, order: moveTop.order };
    assert.deepEqual(
      getOrderedBlocks(page).map((b) => b.id),
      ['b4', 'b1', 'b2', 'b3', 'b0']
    );

    // Move b2 down to bottom onto b0 -> expected order: [b4, b1, b3, b0, b2]
    const moveBottom = computeBlockMoveOrderKey(getOrderedBlocks(page), 'b2', 'b0');
    assert.ok(moveBottom);
    assert.equal(moveBottom.targetIndex, 4);
    page.blocks.b2 = { ...page.blocks.b2, order: moveBottom.order };
    assert.deepEqual(
      getOrderedBlocks(page).map((b) => b.id),
      ['b4', 'b1', 'b3', 'b0', 'b2']
    );

    // No-op when dragging onto self
    assert.equal(computeBlockMoveOrderKey(getOrderedBlocks(page), 'b2', 'b2'), null);
  });

  it('preserves revoked mcpExposed=false across CRDT mergePage when an offline copy has a newer content hlc', async () => {
    const { mergePage } = await import('./crdt');
    const HLC_OPT_IN = '0001700000010-0000-devA';
    const HLC_REVOKE = '0001700000020-0000-devB';
    const HLC_OFFLINE_EDIT = '0001700000030-0000-devA';

    const revokedDeviceB: NotionPage = {
      ...makePage([makeBlock('b1', 'V', 'Original text')]),
      mcpExposed: false,
      mcpConsentHlc: HLC_REVOKE,
      hlc: HLC_REVOKE,
    };

    const offlineEditedDeviceA: NotionPage = {
      ...makePage([
        {
          id: 'b1',
          type: 'paragraph',
          content: 'Edited while offline',
          order: 'V',
          hlc: HLC_OFFLINE_EDIT,
        },
      ]),
      title: 'Updated Title Offline',
      mcpExposed: true,
      mcpConsentHlc: HLC_OPT_IN, // Consent clock was NOT bumped by ordinary edit
      hlc: HLC_OFFLINE_EDIT, // Page hlc IS newer than HLC_REVOKE
    };

    // Commutative check: merge(B, A) and merge(A, B) both keep the offline content edit AND keep mcpExposed === false!
    const mergedBA = mergePage(revokedDeviceB, offlineEditedDeviceA);
    const mergedAB = mergePage(offlineEditedDeviceA, revokedDeviceB);

    assert.equal(mergedBA.title, 'Updated Title Offline');
    assert.equal(mergedBA.blocks.b1.content, 'Edited while offline');
    assert.equal(mergedBA.mcpExposed, false);
    assert.equal(mergedBA.mcpConsentHlc, HLC_REVOKE);

    assert.equal(mergedAB.title, 'Updated Title Offline');
    assert.equal(mergedAB.blocks.b1.content, 'Edited while offline');
    assert.equal(mergedAB.mcpExposed, false);
    assert.equal(mergedAB.mcpConsentHlc, HLC_REVOKE);
  });
});

