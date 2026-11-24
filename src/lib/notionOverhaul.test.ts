import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildLibraryRows,
  clampSidebarWidth,
  commitCategoryOption,
  filterAndSuggestCategoryOptions,
  formatCompactSidebarEvents,
  resolveCategoryColorKey,
  SIDEBAR_DEFAULT_WIDTH,
} from './notionOverhaul';
import { createInitialWorkspace } from './seedData';

test('clampSidebarWidth enforces min 200px, max 420px, and fallback 248px', () => {
  assert.equal(clampSidebarWidth(120), 200);
  assert.equal(clampSidebarWidth(264.4), 264);
  assert.equal(clampSidebarWidth(600), 420);
  assert.equal(clampSidebarWidth(Number.NaN), SIDEBAR_DEFAULT_WIDTH);
});

test('category option filtering and creation deduplicates case-insensitively and assigns Notion colors', () => {
  const initial = [
    'Government and politics',
    'Economy',
    'Military and personnel',
    'Systems and LLM',
  ];
  assert.equal(resolveCategoryColorKey('Military and personnel'), 'orange');
  assert.equal(resolveCategoryColorKey('Systems and LLM'), 'blue');
  assert.equal(resolveCategoryColorKey('Government and politics'), 'purple');

  const existingMatch = filterAndSuggestCategoryOptions(initial, 'economy');
  assert.deepEqual(existingMatch.filtered, ['Economy']);
  assert.equal(existingMatch.canCreate, false);

  const brandNew = filterAndSuggestCategoryOptions(initial, 'Diplomacy and trade');
  assert.equal(brandNew.canCreate, true);

  const committed = commitCategoryOption(initial, undefined, '  Diplomacy and trade  ');
  assert.equal(committed.created, true);
  assert.equal(committed.option, 'Diplomacy and trade');
  assert.equal(committed.options.includes('Diplomacy and trade'), true);
  assert.ok(committed.optionColors['Diplomacy and trade']);

  const duplicateCommit = commitCategoryOption(committed.options, committed.optionColors, 'ECONOMY');
  assert.equal(duplicateCommit.created, false);
  assert.equal(duplicateCommit.option, 'Economy');
  assert.equal(duplicateCommit.options.length, committed.options.length);
});

test('formatCompactSidebarEvents shows weekday on first event of day and omits weekday on same-day follow-ups', () => {
  const formatted = formatCompactSidebarEvents(
    [
      {
        id: 'ev2',
        title: 'Aprv',
        startIso: '2026-11-25T10:00:00Z',
        colorHex: '#C85A89',
      },
      {
        id: 'ev1',
        title: 'Remind Lee to pick his Friend of the Day item',
        startIso: '2026-11-25T08:00:00Z',
        colorHex: '#448361',
      },
      {
        id: 'ev3',
        title: 'Portes Ouvertes — L’Équinoxe',
        startIso: '2026-11-26T17:30:00Z',
        colorHex: '#448361',
      },
      {
        id: 'ev4',
        title: 'Supper — Portes Ouvertes',
        startIso: '2026-11-26T17:30:00Z',
        colorHex: '#448361',
      },
    ],
    'UTC'
  );

  assert.equal(formatted[0].id, 'ev1');
  assert.equal(formatted[0].compactTimeLabel, 'Wed 8:00 AM');
  assert.equal(formatted[1].id, 'ev2');
  assert.equal(formatted[1].compactTimeLabel, '10:00 AM');
  assert.equal(formatted[2].compactTimeLabel, 'Thu 5:30 PM');
  assert.equal(formatted[3].compactTimeLabel, '5:30 PM');
});

test('buildLibraryRows filters across recents, favorites, shared, private, and boards', () => {
  const ws = createInitialWorkspace('test');
  const now = 1795334420000;

  const recents = buildLibraryRows(ws.pages, 'recents', '', now);
  assert.ok(recents.length >= 10);

  const favorites = buildLibraryRows(ws.pages, 'favorites', '', now);
  assert.ok(favorites.every((r) => r.page.isFavorite));

  const privateOnly = buildLibraryRows(ws.pages, 'private', '', now);
  assert.ok(privateOnly.some((r) => r.page.id === 'page_vault'));
  assert.ok(privateOnly.every((r) => !r.page.mcpExposed));

  const boards = buildLibraryRows(ws.pages, 'boards', 'roadmap', now);
  assert.ok(boards.some((r) => r.page.id === 'page_roadmap'));

  const skillsTab = buildLibraryRows(ws.pages, 'skills', '', now);
  assert.ok(skillsTab.length >= 2);
});

test('buildSkillLibraryRows and computeColumnCalculation compute skill filters and column aggregates', async () => {
  const { buildSkillLibraryRows, computeColumnCalculation } = await import('./notionOverhaul');
  const ws = createInitialWorkspace('test');

  const enabledSkills = buildSkillLibraryRows(ws.pages, 'enabled', '');
  assert.ok(enabledSkills.some((s) => s.page.id === 'page_skill_ailive_research'));
  assert.ok(enabledSkills.every((s) => s.enabled));

  const discoverSkills = buildSkillLibraryRows(ws.pages, 'discover', '');
  assert.ok(discoverSkills.length >= enabledSkills.length);
  assert.ok(discoverSkills.some((s) => s.page.id === 'page_skill_release_gate'));

  const ledger = ws.pages.page_decision_ledger?.database;
  assert.ok(ledger);
  const rows = Object.values(ledger.rows);
  const openCountProp = ledger.properties.find((p) => p.id === 'dl_open_count');
  assert.ok(openCountProp);
  const sumRes = computeColumnCalculation(rows, openCountProp, 'sum');
  assert.equal(sumRes?.label, 'Sum');
  assert.ok(Number(sumRes?.value) >= 5);
});

