import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DAY_NIGHT_TRANSITION_MS,
  INITIAL_DAY_NIGHT_TRANSITION_STATE,
  advanceDayNightTransition,
  completeDayNightTransitionIfCurrent,
  resolveDayNightDirection,
} from './dayNightTransition';

test('resolveDayNightDirection maps Light->Dark to dusk and Dark->Light to dawn', () => {
  assert.equal(resolveDayNightDirection(false, true), 'dusk');
  assert.equal(resolveDayNightDirection(true, false), 'dawn');
  assert.equal(resolveDayNightDirection(true, true), null);
  assert.equal(resolveDayNightDirection(false, false), null);
});

test('advanceDayNightTransition schedules multi-second dusk and dawn transitions with monotonic runId', () => {
  const dusk = advanceDayNightTransition(INITIAL_DAY_NIGHT_TRANSITION_STATE, {
    fromDark: false,
    toDark: true,
    prefersReducedMotion: false,
    nowMs: 10_000,
  });

  assert.equal(dusk.active, true);
  assert.equal(dusk.direction, 'dusk');
  assert.equal(dusk.runId, 1);
  assert.equal(dusk.durationMs, DAY_NIGHT_TRANSITION_MS);
  assert.equal(dusk.endsAtMs, 10_000 + DAY_NIGHT_TRANSITION_MS);

  const dawn = advanceDayNightTransition(dusk, {
    fromDark: true,
    toDark: false,
    prefersReducedMotion: false,
    nowMs: 11_200,
  });

  assert.equal(dawn.active, true);
  assert.equal(dawn.direction, 'dawn');
  assert.equal(dawn.runId, 2);
  assert.equal(dawn.endsAtMs, 11_200 + DAY_NIGHT_TRANSITION_MS);
});

test('negative checks: reduced motion, no-op same theme, and stale mid-flight timer completion', () => {
  // 1. Same theme is a strict no-op
  const noop = advanceDayNightTransition(INITIAL_DAY_NIGHT_TRANSITION_STATE, {
    fromDark: true,
    toDark: true,
    prefersReducedMotion: false,
    nowMs: 5_000,
  });
  assert.deepEqual(noop, INITIAL_DAY_NIGHT_TRANSITION_STATE);

  // 2. prefers-reduced-motion bypasses multi-second animation immediately
  const reduced = advanceDayNightTransition(INITIAL_DAY_NIGHT_TRANSITION_STATE, {
    fromDark: true,
    toDark: false,
    prefersReducedMotion: true,
    nowMs: 6_000,
  });
  assert.equal(reduced.active, false);
  assert.equal(reduced.direction, null);
  assert.equal(reduced.durationMs, 0);
  assert.equal(reduced.runId, 1);

  // 3. Stale completion timer from superseded dusk must NOT cancel newer dawn transition
  const duskRun1 = advanceDayNightTransition(INITIAL_DAY_NIGHT_TRANSITION_STATE, {
    fromDark: false,
    toDark: true,
    prefersReducedMotion: false,
    nowMs: 20_000,
  });
  const dawnRun2 = advanceDayNightTransition(duskRun1, {
    fromDark: true,
    toDark: false,
    prefersReducedMotion: false,
    nowMs: 20_900,
  });

  const afterStaleTimer = completeDayNightTransitionIfCurrent(dawnRun2, duskRun1.runId);
  assert.equal(afterStaleTimer.active, true);
  assert.equal(afterStaleTimer.direction, 'dawn');
  assert.equal(afterStaleTimer.runId, dawnRun2.runId);

  const afterMatchingTimer = completeDayNightTransitionIfCurrent(dawnRun2, dawnRun2.runId);
  assert.equal(afterMatchingTimer.active, false);
  assert.equal(afterMatchingTimer.direction, null);
});
