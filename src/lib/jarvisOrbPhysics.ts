import type { AppViewId } from '../types/notion';

export type JarvisOrbMode = 'idle' | 'listening' | 'thinking' | 'speaking';

export interface OrbSpherePoint {
  x: number;
  y: number;
  z: number;
  latRatio: number;
  size: number;
}

export interface OrbRotationAngles {
  coreYaw: number;
  corePitch: number;
  shellSpin: number;
  innerRingSpin: number;
}

export interface OrbMotionStep {
  angles: OrbRotationAngles;
  spinVelocityRadPerSec: number;
  spikeFactor: number;
  corePulse: number;
}

/**
 * Generates deterministic 3D latitude/longitude points on a unit sphere
 * matching the luminous cyan dotted core globe in the reference orb.
 */
export function buildInnerCoreSpherePoints(
  latRings = 11,
  equatorPoints = 24
): OrbSpherePoint[] {
  const points: OrbSpherePoint[] = [];
  const safeRings = Math.max(3, Math.min(24, Math.floor(latRings)));
  const safeEq = Math.max(8, Math.min(48, Math.floor(equatorPoints)));

  for (let r = 0; r < safeRings; r += 1) {
    // Span from -78 deg to +78 deg so poles aren't overcrowded
    const u = safeRings === 1 ? 0 : (r / (safeRings - 1)) * 2 - 1;
    const lat = u * 1.36;
    const cosLat = Math.cos(lat);
    const sinLat = Math.sin(lat);
    const ringCount = Math.max(6, Math.round(safeEq * Math.max(0.28, cosLat)));

    for (let k = 0; k < ringCount; k += 1) {
      const lon = (k / ringCount) * Math.PI * 2 + (r % 2 === 1 ? Math.PI / ringCount : 0);
      points.push({
        x: Math.cos(lon) * cosLat,
        y: sinLat,
        z: Math.sin(lon) * cosLat,
        latRatio: Math.abs(u),
        size: 1.05 + (1 - Math.abs(u)) * 0.45,
      });
    }
  }

  return points;
}

/**
 * Computes 3D rotation increments, angular spin velocity, and radial spike intensity.
 * When `mode === 'speaking'`, spin velocity and radial spike amplitude surge with live audio energy.
 */
export function computeOrbMotionParams(input: {
  mode: JarvisOrbMode;
  audioEnergy: number;
  dtSec: number;
  prevAngles: OrbRotationAngles;
  reducedMotion?: boolean;
}): OrbMotionStep {
  const safeEnergy = Number.isFinite(input.audioEnergy)
    ? Math.max(0, Math.min(1, input.audioEnergy))
    : 0;
  const safeDt = Number.isFinite(input.dtSec) ? Math.max(0, Math.min(0.1, input.dtSec)) : 0.016;

  if (input.reducedMotion) {
    return {
      angles: { ...input.prevAngles },
      spinVelocityRadPerSec: 0,
      spikeFactor: input.mode === 'speaking' ? 0.22 + safeEnergy * 0.25 : 0.06,
      corePulse: 1 + safeEnergy * 0.08,
    };
  }

  let spinVelocityRadPerSec = 0.42;
  let coreYawRate = 0.38;
  let corePitchRate = 0.16;
  let spikeFactor = 0.055;
  let corePulse = 1.0;

  switch (input.mode) {
    case 'speaking': {
      spinVelocityRadPerSec = 1.85 + safeEnergy * 3.4;
      coreYawRate = 1.65 + safeEnergy * 2.6;
      corePitchRate = 0.72 + safeEnergy * 1.35;
      spikeFactor = 0.24 + safeEnergy * 0.68;
      corePulse = 1.04 + safeEnergy * 0.18;
      break;
    }
    case 'listening': {
      spinVelocityRadPerSec = 0.95 + safeEnergy * 1.45;
      coreYawRate = 0.85 + safeEnergy * 0.9;
      corePitchRate = 0.34;
      spikeFactor = 0.11 + safeEnergy * 0.34;
      corePulse = 1.02 + safeEnergy * 0.1;
      break;
    }
    case 'thinking': {
      spinVelocityRadPerSec = 2.15;
      coreYawRate = -1.75;
      corePitchRate = 0.65;
      spikeFactor = 0.13;
      corePulse = 1.05;
      break;
    }
    case 'idle':
    default: {
      spinVelocityRadPerSec = 0.38;
      coreYawRate = 0.34;
      corePitchRate = 0.12;
      spikeFactor = 0.055;
      corePulse = 1.0;
      break;
    }
  }

  const wrapAngle = (a: number) => {
    const twoPi = Math.PI * 2;
    const mod = a % twoPi;
    return mod < 0 ? mod + twoPi : mod;
  };

  return {
    angles: {
      coreYaw: wrapAngle(input.prevAngles.coreYaw + coreYawRate * safeDt),
      corePitch: wrapAngle(input.prevAngles.corePitch + corePitchRate * safeDt),
      shellSpin: wrapAngle(input.prevAngles.shellSpin + spinVelocityRadPerSec * safeDt),
      innerRingSpin: wrapAngle(
        input.prevAngles.innerRingSpin - spinVelocityRadPerSec * 0.55 * safeDt
      ),
    },
    spinVelocityRadPerSec,
    spikeFactor,
    corePulse,
  };
}

/**
 * Samples the normalized radius (~0.72..1.25) of an outer holographic waveform ring at `angleRad`.
 * Uses strictly integer angular harmonics + circular frequency bin wrapping so `f(0) === f(2*PI)`
 * with zero seam discontinuity around the 360-degree contour.
 */
export function sampleSpikedShellRadius(input: {
  angleRad: number;
  layerIdx: number;
  shellSpin: number;
  audioBins: ArrayLike<number>;
  spikeFactor: number;
  mode: JarvisOrbMode;
}): number {
  const { angleRad, layerIdx, shellSpin, audioBins, mode } = input;
  const clampedSpike = Number.isFinite(input.spikeFactor)
    ? Math.max(0, Math.min(1.2, input.spikeFactor))
    : 0.05;
  const layerOffset = layerIdx * 1.0471975512; // 60 deg phase shift per membrane layer
  const baseRadius = 0.82 - layerIdx * 0.048;

  // Organic integer-harmonic plasma undulation (matches smooth wavy crests at rest)
  const waveLow =
    Math.sin(3 * angleRad + shellSpin + layerOffset) * 0.028 +
    Math.cos(5 * angleRad - shellSpin * 1.3 + layerOffset) * 0.022 +
    Math.sin(8 * angleRad + shellSpin * 0.7 - layerOffset) * 0.014;

  // High-frequency radial spikes when speaking / listening
  let binAmp = 0;
  const binLen = audioBins ? audioBins.length : 0;
  if (binLen > 0) {
    const twoPi = Math.PI * 2;
    const normAngle = (((angleRad + shellSpin * 0.65) % twoPi) + twoPi) % twoPi;
    // Mirror across 0..PI -> PI..2PI so circular wrap at 0 === 2PI is 100% continuous
    const mirroredUnit = 1 - Math.abs(normAngle / Math.PI - 1); // 0 -> 1 -> 0 smoothly
    const exactIdx = mirroredUnit * Math.min(23, binLen - 1);
    const i0 = Math.floor(exactIdx);
    const i1 = Math.min(binLen - 1, i0 + 1);
    const frac = exactIdx - i0;
    const v0 = Number.isFinite(audioBins[i0]) ? Math.max(0, Math.min(255, audioBins[i0])) / 255 : 0;
    const v1 = Number.isFinite(audioBins[i1]) ? Math.max(0, Math.min(255, audioBins[i1])) / 255 : 0;
    binAmp = v0 * (1 - frac) + v1 * frac;
  }

  // Sharp cresting radial spikes using raised integer cosine lobes
  const lobe12 = Math.pow(0.5 + 0.5 * Math.cos(12 * angleRad - shellSpin * 2.0 + layerOffset), 2.4);
  const lobe19 = Math.pow(0.5 + 0.5 * Math.sin(19 * angleRad + shellSpin * 2.6 - layerOffset), 3.0);
  const dynamicSpike =
    mode === 'speaking' || mode === 'listening'
      ? clampedSpike * (0.38 * lobe12 + 0.44 * lobe19) * (0.42 + binAmp * 0.95)
      : clampedSpike * 0.22 * lobe12;

  return baseRadius + waveLow + dynamicSpike;
}

/**
 * Ambient floating orb appears across Projects, Home, Pages, Databases, etc. with zero UI chrome,
 * and hides on the dedicated Notion-style `'jarvis-agent'` screen (which renders its own stage orb).
 */
export function shouldShowAmbientOrb(activeView: AppViewId): boolean {
  return activeView !== 'jarvis-agent';
}
