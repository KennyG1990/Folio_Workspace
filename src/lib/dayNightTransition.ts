export type DayNightTransitionDirection = 'dawn' | 'dusk';

export const DAY_NIGHT_TRANSITION_MS = 3000;

export interface DayNightTransitionState {
  active: boolean;
  direction: DayNightTransitionDirection | null;
  runId: number;
  startedAtMs: number;
  endsAtMs: number;
  durationMs: number;
}

export const INITIAL_DAY_NIGHT_TRANSITION_STATE: DayNightTransitionState = {
  active: false,
  direction: null,
  runId: 0,
  startedAtMs: 0,
  endsAtMs: 0,
  durationMs: 0,
};

export function resolveDayNightDirection(
  fromDark: boolean,
  toDark: boolean
): DayNightTransitionDirection | null {
  if (fromDark === toDark) return null;
  return toDark ? 'dusk' : 'dawn';
}

export function advanceDayNightTransition(
  prev: DayNightTransitionState,
  params: {
    fromDark: boolean;
    toDark: boolean;
    prefersReducedMotion: boolean;
    nowMs: number;
    durationMs?: number;
  }
): DayNightTransitionState {
  const direction = resolveDayNightDirection(params.fromDark, params.toDark);
  const nextRunId = prev.runId + 1;

  if (!direction) {
    return prev;
  }

  if (params.prefersReducedMotion) {
    return {
      active: false,
      direction: null,
      runId: nextRunId,
      startedAtMs: params.nowMs,
      endsAtMs: params.nowMs,
      durationMs: 0,
    };
  }

  const durationMs = Math.max(400, params.durationMs ?? DAY_NIGHT_TRANSITION_MS);

  return {
    active: true,
    direction,
    runId: nextRunId,
    startedAtMs: params.nowMs,
    endsAtMs: params.nowMs + durationMs,
    durationMs,
  };
}

export function completeDayNightTransitionIfCurrent(
  current: DayNightTransitionState,
  completedRunId: number
): DayNightTransitionState {
  if (!current.active || current.runId !== completedRunId) {
    return current;
  }
  return {
    ...current,
    active: false,
    direction: null,
  };
}
