import test from 'node:test';
import assert from 'node:assert/strict';
import type { NotionPage } from '../types/notion';
import {
  filterCommandActions,
  getValidMoveTargets,
  isSlashCommandQuery,
} from './commandActions';

function makePage(id: string, title: string, parentId: string | null = null, isTrashed = false): NotionPage {
  return {
    id,
    title,
    icon: '📄',
    parentId,
    pageType: 'page',
    isFavorite: false,
    isTrashed,
    mcpExposed: true,
    tags: [],
    style: { font: 'sans', smallText: false, fullWidth: false },
    blocks: {},
    order: 'a',
    createdAt: 1,
    updatedAt: 1,
    hlc: '0000000000001-0000-test',
  };
}

test('isSlashCommandQuery detects leading slash commands accurately', () => {
  assert.equal(isSlashCommandQuery('/move'), true);
  assert.equal(isSlashCommandQuery(' /convert '), true);
  assert.equal(isSlashCommandQuery('move'), false);
  assert.equal(isSlashCommandQuery(''), false);
});

test('filterCommandActions matches /move, /convert, and respects activePage requirement', () => {
  const moveHits = filterCommandActions('/move', true);
  assert.ok(moveHits.some((c) => c.id === 'move'));

  const convertHits = filterCommandActions('/convert to database', true);
  assert.ok(convertHits.some((c) => c.id === 'convert'));

  // Negative path: without an active page, page-scoped commands are excluded
  const withoutPage = filterCommandActions('/move', false);
  assert.equal(withoutPage.some((c) => c.id === 'move'), false);
  assert.ok(filterCommandActions('/capture', false).some((c) => c.id === 'capture'));
});

test('getValidMoveTargets blocks self-parenting, descendants (cycles), and trashed pages', () => {
  const pages: Record<string, NotionPage> = {
    rootA: makePage('rootA', 'Root A', null),
    childA: makePage('childA', 'Child A', 'rootA'),
    grandchildA: makePage('grandchildA', 'Grandchild A', 'childA'),
    rootB: makePage('rootB', 'Root B', null),
    trashedC: makePage('trashedC', 'Trashed C', null, true),
  };

  const targets = getValidMoveTargets(pages, 'rootA');
  assert.deepEqual(
    targets.map((p) => p.id),
    ['rootB']
  );
});
