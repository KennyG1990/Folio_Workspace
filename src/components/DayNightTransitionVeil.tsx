import React from 'react';
import type { DayNightTransitionState } from '../lib/dayNightTransition';

interface DayNightTransitionVeilProps {
  state: DayNightTransitionState;
}

const STAR_COORDS = [
  { left: '64%', top: '8%', size: 2.5, delay: '120ms' },
  { left: '71%', top: '14%', size: 2, delay: '260ms' },
  { left: '78%', top: '6%', size: 3, delay: '60ms' },
  { left: '84%', top: '16%', size: 2, delay: '340ms' },
  { left: '91%', top: '9%', size: 2.5, delay: '180ms' },
  { left: '95%', top: '19%', size: 2, delay: '410ms' },
  { left: '57%', top: '12%', size: 2, delay: '290ms' },
];

/**
 * Non-blocking atmospheric horizon & celestial arc rendered strictly during the
 * multi-second Day <-> Night transition (`dawn` sunrise or `dusk` sunset), then
 * cleanly unmounted so the workspace remains pure and zero-latency.
 */
export function DayNightTransitionVeil({ state }: DayNightTransitionVeilProps) {
  if (!state.active || !state.direction) {
    return null;
  }

  const isDusk = state.direction === 'dusk';

  return (
    <div
      key={state.runId}
      aria-hidden="true"
      data-testid="day-night-transition-veil"
      data-transition-direction={state.direction}
      className="pointer-events-none fixed inset-0 z-[45] overflow-hidden select-none"
    >
      {/* Atmospheric Horizon Sky Wash (Golden Hour -> Twilight Indigo on Dusk; Indigo -> Rose-Gold Morning on Dawn) */}
      <div
        className={
          isDusk
            ? 'folio-sky-wash-dusk absolute inset-0'
            : 'folio-sky-wash-dawn absolute inset-0'
        }
      />

      {/* Subtle Twilight Starfield in Upper Sky */}
      <div
        className={
          isDusk
            ? 'folio-starfield-dusk absolute inset-x-0 top-0 h-56'
            : 'folio-starfield-dawn absolute inset-x-0 top-0 h-56'
        }
      >
        {STAR_COORDS.map((star, idx) => (
          <span
            key={idx}
            style={{
              left: star.left,
              top: star.top,
              width: `${star.size}px`,
              height: `${star.size}px`,
              animationDelay: star.delay,
            }}
            className="absolute rounded-full bg-white/90 shadow-[0_0_6px_rgba(255,255,255,0.85)]"
          />
        ))}
      </div>

      {/* Celestial Horizon Arc (Upper-Right Window Sector): Setting/Rising Sun & Rising/Setting Crescent Moon */}
      <div className="absolute top-6 right-12 h-44 w-72 sm:right-20">
        {/* Warm Solar Orb */}
        <div
          className={`absolute right-10 top-6 flex h-11 w-11 items-center justify-center rounded-full ${
            isDusk ? 'folio-celestial-sun-dusk' : 'folio-celestial-sun-dawn'
          }`}
        >
          <div className="h-7 w-7 rounded-full bg-gradient-to-br from-amber-200 via-amber-400 to-orange-500 shadow-[0_0_32px_10px_rgba(251,146,60,0.48)]" />
        </div>

        {/* Crisp Lunar Crescent */}
        <div
          className={`absolute right-10 top-6 flex h-11 w-11 items-center justify-center rounded-full ${
            isDusk ? 'folio-celestial-moon-dusk' : 'folio-celestial-moon-dawn'
          }`}
        >
          <svg
            viewBox="0 0 28 28"
            className="h-7 w-7 drop-shadow-[0_0_18px_rgba(165,180,252,0.65)]"
            fill="none"
          >
            <path
              d="M21.4 17.6A8.6 8.6 0 0 1 10.4 6.6a8.6 8.6 0 1 0 11 11Z"
              fill="#EEF2FF"
            />
          </svg>
        </div>
      </div>
    </div>
  );
}
