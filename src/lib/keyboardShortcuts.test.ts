import test from 'node:test';
import assert from 'node:assert/strict';
import {
  filterShortcuts,
  isHelpCommandQuery,
  KEYBOARD_SHORTCUTS,
} from './keyboardShortcuts';

test('isHelpCommandQuery detects help, ?, shortcuts, and rejects unrelated page searches', () => {
  assert.equal(isHelpCommandQuery('help'), true);
  assert.equal(isHelpCommandQuery('HELP'), true);
  assert.equal(isHelpCommandQuery('/help'), true);
  assert.equal(isHelpCommandQuery('?'), true);
  assert.equal(isHelpCommandQuery('shortcuts'), true);
  assert.equal(isHelpCommandQuery('keyboard'), true);

  // Negative path: normal page queries do not trigger Help command takeover
  assert.equal(isHelpCommandQuery(''), false);
  assert.equal(isHelpCommandQuery('roadmap'), false);
  assert.equal(isHelpCommandQuery('architecture'), false);
});

test('filterShortcuts filters by keyword and category accurately', () => {
  const marqueeHits = filterShortcuts(KEYBOARD_SHORTCUTS, 'marquee');
  assert.equal(marqueeHits.length, 1);
  assert.equal(marqueeHits[0].id, 'cmd-drag-marquee');

  const selectionOnly = filterShortcuts(KEYBOARD_SHORTCUTS, '', 'selection');
  assert.ok(selectionOnly.length >= 4);
  assert.ok(selectionOnly.every((s) => s.category === 'selection'));

  // Negative path: unmatched query returns empty list
  assert.deepEqual(filterShortcuts(KEYBOARD_SHORTCUTS, 'nonexistent-hotkey-xyz'), []);
});
