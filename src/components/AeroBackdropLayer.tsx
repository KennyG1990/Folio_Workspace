import React, { useState } from 'react';
import dayHarmonyWallpaper from '../assets/images/aero_win7_day_harmony_1795565235585.jpg';
import nightAuroraWallpaper from '../assets/images/aero_vista_night_aurora_1795565233539.jpg';
import type { AeroBackdropVariant } from '../lib/aeroGlassMode';

interface AeroBackdropLayerProps {
  enabled: boolean;
  darkMode: boolean;
  variant: AeroBackdropVariant;
}

/**
 * Plane 0 — Windows Vista Aurora (Night) & Windows 7 Harmony (Day) Scenic Depth Layer.
 * Sits behind every floating frosted-glass workspace panel so light ribbons softly
 * refract through the sidebar, title bar, cards, and side-peek sheets.
 */
export function AeroBackdropLayer({
  enabled,
  darkMode,
  variant,
}: AeroBackdropLayerProps) {
  const [dayImgFailed, setDayImgFailed] = useState(false);
  const [nightImgFailed, setNightImgFailed] = useState(false);

  if (!enabled) {
    return null;
  }

  return (
    <div
      aria-hidden="true"
      data-testid="aero-backdrop-layer"
      data-aero-variant={variant}
      className="folio-aero-backdrop pointer-events-none fixed inset-0 z-0 overflow-hidden select-none"
    >
      {/* Resilient CSS Aurora & Harmony base canvases (Zero-Broken-Image fallback + smooth 3s cross-fade) */}
      <div
        className={`folio-aero-fallback-day absolute inset-0 transition-opacity duration-700 ${
          darkMode ? 'opacity-0' : 'opacity-100'
        }`}
      />
      <div
        className={`folio-aero-fallback-night absolute inset-0 transition-opacity duration-700 ${
          darkMode ? 'opacity-100' : 'opacity-0'
        }`}
      />

      {/* Daytime Windows 7 Harmony Silk Light-Ribbons Wallpaper */}
      {!dayImgFailed && (
        <img
          src={dayHarmonyWallpaper}
          alt=""
          referrerPolicy="no-referrer"
          decoding="async"
          onError={() => setDayImgFailed(true)}
          data-testid="aero-wallpaper-day"
          className={`folio-aero-wallpaper-img absolute inset-0 h-full w-full scale-[1.02] object-cover transition-opacity duration-700 ${
            darkMode ? 'opacity-0' : 'opacity-100'
          }`}
        />
      )}

      {/* Nighttime Windows Vista Aurora Borealis Silk Light-Ribbons Wallpaper */}
      {!nightImgFailed && (
        <img
          src={nightAuroraWallpaper}
          alt=""
          referrerPolicy="no-referrer"
          decoding="async"
          onError={() => setNightImgFailed(true)}
          data-testid="aero-wallpaper-night"
          className={`folio-aero-wallpaper-img absolute inset-0 h-full w-full scale-[1.02] object-cover transition-opacity duration-700 ${
            darkMode ? 'opacity-100' : 'opacity-0'
          }`}
        />
      )}

      {/* Subtle ambient glass atmospheric bloom so foreground panes read with crisp depth */}
      <div className="folio-aero-ambient-scrim absolute inset-0" />
    </div>
  );
}
