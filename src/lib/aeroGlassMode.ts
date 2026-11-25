export const FOLIO_AERO_GLASS_STORAGE_KEY = 'folio_aero_glass_v1';

/**
 * Glass panels are enabled by default so the layered Aero background and
 * translucent frosted foreground panes are active out of the box, while
 * remaining 1-click toggleable at any time.
 */
export const DEFAULT_AERO_GLASS_ENABLED = true;

export type AeroBackdropVariant = 'win7-harmony' | 'vista-aurora';

export interface AeroGlassRootAttributes {
  active: boolean;
  rootClassName: 'folio-aero-glass';
  backdropVariant: AeroBackdropVariant;
}

export function parseAeroGlassStorageValue(
  raw: string | null | undefined
): boolean {
  if (raw == null) return DEFAULT_AERO_GLASS_ENABLED;
  const normalized = raw.trim().toLowerCase();
  if (!normalized) return DEFAULT_AERO_GLASS_ENABLED;
  if (normalized === 'off' || normalized === 'false' || normalized === '0') {
    return false;
  }
  if (normalized === 'on' || normalized === 'true' || normalized === '1') {
    return true;
  }
  return DEFAULT_AERO_GLASS_ENABLED;
}

export function serializeAeroGlassStorageValue(enabled: boolean): 'on' | 'off' {
  return enabled ? 'on' : 'off';
}

export function resolveAeroGlassRootAttributes(
  enabled: boolean,
  darkMode: boolean
): AeroGlassRootAttributes {
  return {
    active: enabled,
    rootClassName: 'folio-aero-glass',
    backdropVariant: darkMode ? 'vista-aurora' : 'win7-harmony',
  };
}
