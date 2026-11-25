import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_AERO_GLASS_ENABLED,
  parseAeroGlassStorageValue,
  resolveAeroGlassRootAttributes,
  serializeAeroGlassStorageValue,
} from './aeroGlassMode';
import { filterCommandActions } from './commandActions';

test('parseAeroGlassStorageValue defaults to enabled (ON) when unset and round-trips on/off states', () => {
  assert.equal(DEFAULT_AERO_GLASS_ENABLED, true);
  assert.equal(parseAeroGlassStorageValue(null), true);
  assert.equal(parseAeroGlassStorageValue(undefined), true);
  assert.equal(parseAeroGlassStorageValue(''), true);

  assert.equal(parseAeroGlassStorageValue(serializeAeroGlassStorageValue(false)), false);
  assert.equal(parseAeroGlassStorageValue(serializeAeroGlassStorageValue(true)), true);
  assert.equal(parseAeroGlassStorageValue('false'), false);
  assert.equal(parseAeroGlassStorageValue('0'), false);
  assert.equal(parseAeroGlassStorageValue('true'), true);
  assert.equal(parseAeroGlassStorageValue('1'), true);
});

test('negative check: malformed storage values fall back safely to default Aero Glass state without throwing', () => {
  assert.equal(parseAeroGlassStorageValue('corrupted_json_{'), true);
  assert.equal(parseAeroGlassStorageValue('   '), true);
  assert.equal(parseAeroGlassStorageValue('OFF'), false);
});

test('resolveAeroGlassRootAttributes pairs Night mode with Vista Aurora and Day mode with Win7 Harmony', () => {
  const nightGlass = resolveAeroGlassRootAttributes(true, true);
  assert.deepEqual(nightGlass, {
    active: true,
    rootClassName: 'folio-aero-glass',
    backdropVariant: 'vista-aurora',
  });

  const dayGlass = resolveAeroGlassRootAttributes(true, false);
  assert.deepEqual(dayGlass, {
    active: true,
    rootClassName: 'folio-aero-glass',
    backdropVariant: 'win7-harmony',
  });

  const disabledGlass = resolveAeroGlassRootAttributes(false, true);
  assert.equal(disabledGlass.active, false);
});

test('QuickSearch /glass command is discoverable via slash and keyword queries without requiring an active page', () => {
  const slashMatches = filterCommandActions('/glass', false);
  assert.ok(slashMatches.some((item) => item.id === 'glass'));

  const aeroMatches = filterCommandActions('aero', false);
  assert.ok(aeroMatches.some((item) => item.id === 'glass'));
});
