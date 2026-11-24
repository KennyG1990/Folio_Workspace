import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import type { NotionPage } from '../types/notion';
import {
  addPageTag,
  buildTagCloudItems,
  collectWorkspaceTagStats,
  filterPagesByTag,
  normalizePageTag,
  removePageTag,
  suggestTagsForInput,
} from './pageTags';

function makePage(id: string, tags: string[], isTrashed = false): NotionPage {
  return {
    id,
    title: `Page ${id}`,
    icon: '📄',
    cover: null,
    parentId: null,
    pageType: 'page',
    isFavorite: false,
    isTrashed,
    mcpExposed: false,
    tags,
    style: { font: 'sans', smallText: false, fullWidth: false },
    blocks: {},
    order: id,
    createdAt: 1700000000000,
    updatedAt: 1700000000000,
    hlc: '0001700000000-0000-devA',
  };
}

describe('pageTags pure helpers', () => {
  it('normalizes tags by stripping #, collapsing whitespace, and capping length', () => {
    assert.equal(normalizePageTag('  ##Architecture  '), 'Architecture');
    assert.equal(normalizePageTag('product   roadmap'), 'product roadmap');
    assert.equal(normalizePageTag('   ###   '), '');
    assert.equal(normalizePageTag('a'.repeat(50)).length, 32);
  });

  it('adds and removes tags with case-insensitive deduplication', () => {
    const t1 = addPageTag(['Architecture'], '#architecture');
    assert.deepEqual(t1, ['Architecture']);
    const t2 = addPageTag(t1, 'Q4 Launch');
    assert.deepEqual(t2, ['Architecture', 'Q4 Launch']);
    const t3 = removePageTag(t2, 'architecture');
    assert.deepEqual(t3, ['Q4 Launch']);
  });

  it('collects workspace tag counts ignoring trashed pages and duplicates on a single page', () => {
    const pages: Record<string, NotionPage> = {
      p1: makePage('p1', ['Engineering', 'Q4', 'engineering']),
      p2: makePage('p2', ['Engineering', 'Security']),
      p3: makePage('p3', ['TrashedOnly'], true),
    };
    const stats = collectWorkspaceTagStats(pages);
    assert.deepEqual(stats, [
      { tag: 'Engineering', count: 2 },
      { tag: 'Q4', count: 1 },
      { tag: 'Security', count: 1 },
    ]);
  });

  it('filters pages case-insensitively by active tag and suggests unused workspace tags', () => {
    const list = [
      makePage('p1', ['Engineering', 'RFC']),
      makePage('p2', ['Personal']),
      makePage('p3', ['rfc']),
    ];
    const matched = filterPagesByTag(list, '#RFC');
    assert.deepEqual(
      matched.map((p) => p.id),
      ['p1', 'p3']
    );
    assert.equal(filterPagesByTag(list, null).length, 3);

    const stats = collectWorkspaceTagStats({ p1: list[0], p2: list[1], p3: list[2] });
    assert.deepEqual(suggestTagsForInput('en', ['RFC'], stats), ['Engineering']);
    assert.deepEqual(suggestTagsForInput('', ['RFC'], stats), ['Engineering', 'Personal']);
  });

  it('builds weighted Tag Cloud items with frequency tiers, sorting, and query filtering', () => {
    const stats = [
      { tag: 'Roadmap', count: 5 },
      { tag: 'Architecture', count: 3 },
      { tag: 'Zebra', count: 1 },
      { tag: 'Alpha', count: 1 },
    ];
    const byCount = buildTagCloudItems(stats, { sort: 'count' });
    assert.deepEqual(
      byCount.map((i) => [i.tag, i.weightTier]),
      [
        ['Roadmap', 3],
        ['Architecture', 2],
        ['Alpha', 1],
        ['Zebra', 1],
      ]
    );

    const byAlpha = buildTagCloudItems(stats, { sort: 'alpha' });
    assert.deepEqual(
      byAlpha.map((i) => i.tag),
      ['Alpha', 'Architecture', 'Roadmap', 'Zebra']
    );

    const searched = buildTagCloudItems(stats, { sort: 'count', query: '#arch' });
    assert.deepEqual(
      searched.map((i) => i.tag),
      ['Architecture']
    );
  });
});
