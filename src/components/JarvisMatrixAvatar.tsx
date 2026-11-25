import React, { useEffect, useRef } from 'react';

export type JarvisAvatarMode = 'idle' | 'listening' | 'thinking' | 'speaking';

interface JarvisMatrixAvatarProps {
  mode: JarvisAvatarMode;
  agentName: string;
  voiceName: string;
  analyserRef: React.MutableRefObject<AnalyserNode | null>;
  darkMode?: boolean;
}

interface FacePoint {
  x: number;
  y: number;
  z: number;
  region: 'cranium' | 'brow' | 'eye_l' | 'eye_r' | 'nose' | 'cheek' | 'upper_lip' | 'jaw' | 'dissolve';
  glyph: string;
  phase: number;
  driftSpeed: number;
  size: number;
}

const MATRIX_GLYPHS = '0179428ｱｲｳｴｵｶｷｸｹｺｻｼｽｾｿﾀﾁﾂﾃﾄﾅﾆﾇﾈﾉﾊﾋﾌﾍﾎﾏﾐﾑﾒﾓ';

function pickGlyph(seed: number): string {
  const idx = Math.abs(Math.floor(seed * 9973)) % MATRIX_GLYPHS.length;
  return MATRIX_GLYPHS[idx] || '1';
}

function buildDissolvedFacePointCloud(): FacePoint[] {
  const points: FacePoint[] = [];
  let seed = 1;
  const nextRand = () => {
    seed = (seed * 16807) % 2147483647;
    return (seed - 1) / 2147483646;
  };

  // 1. Cranial & facial ovoid shell (forehead, temples, cheeks)
  for (let lat = -0.95; lat <= 0.62; lat += 0.12) {
    const rowWidth = Math.cos(lat * 1.15) * 0.86;
    const stepLon = 0.13;
    for (let lon = -1.15; lon <= 1.15; lon += stepLon) {
      const x = Math.sin(lon) * rowWidth;
      let y = lat * 0.98;
      let z = Math.cos(lon) * Math.cos(lat * 0.85) * 0.72;

      // Sculpt cheekbones & temple taper
      if (y > 0.15) {
        const taper = Math.max(0.46, 1 - (y - 0.15) * 0.62);
        y *= 1.04;
        z *= taper + 0.18;
      }

      const isJaw = y > 0.28 && Math.abs(x) < 0.48;
      const isEdge = Math.abs(lon) > 0.92 || lat < -0.78;

      points.push({
        x: x * (isJaw ? 0.82 : 1),
        y,
        z,
        region: isEdge ? 'dissolve' : isJaw ? 'jaw' : 'cranium',
        glyph: pickGlyph(nextRand()),
        phase: nextRand() * Math.PI * 2,
        driftSpeed: 0.4 + nextRand() * 0.9,
        size: isEdge ? 1.3 : 1.75,
      });
    }
  }

  // 2. Brow ridge
  for (let side = -1; side <= 1; side += 2) {
    for (let t = 0.08; t <= 0.46; t += 0.055) {
      points.push({
        x: side * t,
        y: -0.24 - Math.sin(((t - 0.08) / 0.38) * Math.PI) * 0.045,
        z: 0.74 - t * 0.22,
        region: 'brow',
        glyph: pickGlyph(nextRand()),
        phase: nextRand() * Math.PI * 2,
        driftSpeed: 0.5,
        size: 2.0,
      });
    }
  }

  // 3. Eyes (orbital rings + luminous data iris)
  for (const side of [-1, 1] as const) {
    const cx = side * 0.26;
    const cy = -0.13;
    for (let a = 0; a < Math.PI * 2; a += Math.PI / 7) {
      points.push({
        x: cx + Math.cos(a) * 0.095,
        y: cy + Math.sin(a) * 0.042,
        z: 0.68,
        region: side < 0 ? 'eye_l' : 'eye_r',
        glyph: pickGlyph(nextRand()),
        phase: a,
        driftSpeed: 0.6,
        size: 1.9,
      });
    }
    // Iris core
    for (let r = 0; r < 4; r += 1) {
      points.push({
        x: cx + (nextRand() - 0.5) * 0.025,
        y: cy + (nextRand() - 0.5) * 0.02,
        z: 0.73,
        region: side < 0 ? 'eye_l' : 'eye_r',
        glyph: '0',
        phase: nextRand() * 6,
        driftSpeed: 0.3,
        size: 2.5,
      });
    }
  }

  // 4. Nasal bridge & tip
  for (let y = -0.2; y <= 0.14; y += 0.045) {
    const progress = (y + 0.2) / 0.34;
    const z = 0.74 + progress * 0.13;
    points.push({
      x: 0,
      y,
      z,
      region: 'nose',
      glyph: pickGlyph(nextRand()),
      phase: nextRand() * 6,
      driftSpeed: 0.4,
      size: 1.9,
    });
    if (progress > 0.65) {
      for (const side of [-1, 1]) {
        points.push({
          x: side * 0.065 * progress,
          y: y + 0.01,
          z: z - 0.05,
          region: 'nose',
          glyph: pickGlyph(nextRand()),
          phase: nextRand() * 6,
          driftSpeed: 0.4,
          size: 1.7,
        });
      }
    }
  }

  // 5. Upper & lower lips + articulated chin/jawline
  for (let x = -0.22; x <= 0.22; x += 0.032) {
    const curve = Math.cos((x / 0.22) * (Math.PI / 2));
    points.push({
      x,
      y: 0.255 - curve * 0.018,
      z: 0.72 + curve * 0.07,
      region: 'upper_lip',
      glyph: pickGlyph(nextRand()),
      phase: nextRand() * 6,
      driftSpeed: 0.5,
      size: 2.0,
    });
    points.push({
      x,
      y: 0.285 + curve * 0.022,
      z: 0.71 + curve * 0.065,
      region: 'jaw',
      glyph: pickGlyph(nextRand()),
      phase: nextRand() * 6,
      driftSpeed: 0.5,
      size: 2.0,
    });
  }

  // Chin contour
  for (let x = -0.34; x <= 0.34; x += 0.045) {
    const arch = Math.pow(Math.abs(x) / 0.34, 1.6);
    points.push({
      x,
      y: 0.54 - arch * 0.14,
      z: 0.62 - arch * 0.2,
      region: 'jaw',
      glyph: pickGlyph(nextRand()),
      phase: nextRand() * 6,
      driftSpeed: 0.55,
      size: 1.85,
    });
  }

  // 6. Dissolving Matrix data halo particles (temples, crown, neck)
  for (let i = 0; i < 95; i += 1) {
    const angle = nextRand() * Math.PI * 2;
    const radius = 0.62 + nextRand() * 0.42;
    points.push({
      x: Math.cos(angle) * radius * 0.88,
      y: Math.sin(angle) * radius * 0.82 - 0.05,
      z: (nextRand() - 0.5) * 0.5,
      region: 'dissolve',
      glyph: pickGlyph(nextRand()),
      phase: nextRand() * Math.PI * 2,
      driftSpeed: 0.7 + nextRand() * 1.5,
      size: 1.4,
    });
  }

  return points;
}

const FACE_CLOUD = buildDissolvedFacePointCloud();
const BAR_COUNT = 24;

export function JarvisMatrixAvatar({
  mode,
  agentName,
  voiceName,
  analyserRef,
}: JarvisMatrixAvatarProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const modeRef = useRef<JarvisAvatarMode>(mode);
  modeRef.current = mode;

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const prefersReducedMotion =
      typeof window !== 'undefined' &&
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    const freqBuffer = new Uint8Array(64);
    const smoothedBars = new Float32Array(BAR_COUNT);
    let smoothedMouth = 0;
    let timerId: number | null = null;
    let cancelled = false;

    const renderFrame = (nowMs: number) => {
      if (cancelled) return;
      const currentMode = modeRef.current;
      const t = prefersReducedMotion ? 0 : nowMs * 0.001;

      const dpr = Math.min(2, window.devicePixelRatio || 1);
      const cssW = canvas.clientWidth || 320;
      const cssH = canvas.clientHeight || 228;
      if (canvas.width !== Math.round(cssW * dpr) || canvas.height !== Math.round(cssH * dpr)) {
        canvas.width = Math.round(cssW * dpr);
        canvas.height = Math.round(cssH * dpr);
      }
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

      // Deep obsidian-emerald stage backdrop
      const bgGrad = ctx.createRadialGradient(
        cssW * 0.5,
        cssH * 0.42,
        12,
        cssW * 0.5,
        cssH * 0.46,
        cssW * 0.62
      );
      bgGrad.addColorStop(0, '#071914');
      bgGrad.addColorStop(0.58, '#040D0B');
      bgGrad.addColorStop(1, '#020605');
      ctx.fillStyle = bgGrad;
      ctx.fillRect(0, 0, cssW, cssH);

      // Subtle scanline / data grid texture
      ctx.fillStyle = 'rgba(16, 185, 129, 0.025)';
      for (let sy = 0; sy < cssH; sy += 4) {
        ctx.fillRect(0, sy, cssW, 1);
      }

      // Read live audio frequencies from Web Audio AnalyserNode when active
      let avgEnergy = 0;
      const analyser = analyserRef.current;
      if (analyser && (currentMode === 'speaking' || currentMode === 'listening')) {
        analyser.getByteFrequencyData(freqBuffer);
        let sum = 0;
        for (let i = 1; i < 28; i += 1) {
          sum += freqBuffer[i] || 0;
        }
        avgEnergy = Math.min(1, sum / (27 * 175));
      } else if (currentMode === 'speaking' && !prefersReducedMotion) {
        // Fallback speech envelope when browser SpeechSynthesis is active without raw PCM node
        avgEnergy =
          0.32 +
          0.28 * Math.abs(Math.sin(t * 9.5)) +
          0.2 * Math.abs(Math.cos(t * 14.3));
      } else if (currentMode === 'thinking' && !prefersReducedMotion) {
        avgEnergy = 0.12 + 0.08 * Math.sin(t * 4.2);
      } else {
        avgEnergy = 0.02;
      }

      smoothedMouth += (avgEnergy - smoothedMouth) * 0.36;

      // Subtle head rotation & breathing
      const yaw = prefersReducedMotion
        ? 0
        : Math.sin(t * (currentMode === 'thinking' ? 1.5 : 0.65)) * 0.16;
      const pitch = prefersReducedMotion ? 0 : Math.cos(t * 0.5) * 0.06;
      const cosY = Math.cos(yaw);
      const sinY = Math.sin(yaw);
      const cosP = Math.cos(pitch);
      const sinP = Math.sin(pitch);

      // Periodic natural blink
      const blinkCycle = prefersReducedMotion ? 1 : (t % 4.6);
      const eyeOpenFactor = blinkCycle > 4.42 ? 0.12 : 1;

      const centerX = cssW * 0.5;
      const centerY = cssH * 0.41;
      const headScale = Math.min(cssW, cssH) * 0.42;

      ctx.font = '9px "JetBrains Mono", "IBM Plex Mono", monospace';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';

      // Project & depth-sort points back-to-front
      const projected: Array<{
        sx: number;
        sy: number;
        sz: number;
        alpha: number;
        size: number;
        glyph: string;
        isGlyph: boolean;
        hue: 'emerald' | 'cyan' | 'bright';
      }> = [];

      for (let i = 0; i < FACE_CLOUD.length; i += 1) {
        const pt = FACE_CLOUD[i];
        let px = pt.x;
        let py = pt.y;
        const pz = pt.z;

        if (pt.region === 'jaw') {
          py += smoothedMouth * 0.15;
        } else if (pt.region === 'eye_l' || pt.region === 'eye_r') {
          const localDy = py - -0.13;
          py = -0.13 + localDy * eyeOpenFactor;
        } else if (pt.region === 'dissolve' && !prefersReducedMotion) {
          const drift = ((t * pt.driftSpeed * 0.28 + pt.phase) % 1) - 0.5;
          py += drift * 0.28;
          px += Math.sin(t * pt.driftSpeed + pt.phase) * 0.035;
        }

        // 3D Yaw + Pitch transform
        const rx = px * cosY + pz * sinY;
        const rz1 = -px * sinY + pz * cosY;
        const ry = py * cosP - rz1 * sinP;
        const rz = py * sinP + rz1 * cosP;

        const perspective = 1.9 / (2.35 - rz);
        const sx = centerX + rx * headScale * perspective;
        const sy = centerY + ry * headScale * perspective;

        let alpha = Math.max(0.08, Math.min(0.96, (rz + 0.65) * 0.72));
        if (pt.region === 'dissolve') {
          alpha *= 0.42 + 0.25 * Math.sin(t * 2.2 + pt.phase);
        } else if (pt.region === 'eye_l' || pt.region === 'eye_r') {
          alpha = Math.min(1, alpha + 0.32);
        } else if (pt.region === 'jaw' || pt.region === 'upper_lip') {
          alpha = Math.min(1, alpha + smoothedMouth * 0.35);
        }

        const isGlyph =
          pt.region === 'dissolve' ||
          i % 6 === 0 ||
          (currentMode === 'thinking' && i % 3 === 0);

        const hue: 'emerald' | 'cyan' | 'bright' =
          pt.region === 'eye_l' || pt.region === 'eye_r'
            ? 'bright'
            : currentMode === 'listening' && (pt.region === 'brow' || pt.region === 'jaw')
              ? 'cyan'
              : 'emerald';

        projected.push({
          sx,
          sy,
          sz: rz,
          alpha,
          size: pt.size * perspective,
          glyph: pt.glyph,
          isGlyph,
          hue,
        });
      }

      projected.sort((a, b) => a.sz - b.sz);

      for (const p of projected) {
        if (p.alpha <= 0.04) continue;
        if (p.hue === 'bright') {
          ctx.fillStyle = `rgba(167, 243, 208, ${p.alpha.toFixed(3)})`;
        } else if (p.hue === 'cyan') {
          ctx.fillStyle = `rgba(56, 189, 248, ${p.alpha.toFixed(3)})`;
        } else {
          ctx.fillStyle = `rgba(52, 211, 153, ${p.alpha.toFixed(3)})`;
        }

        if (p.isGlyph) {
          ctx.fillText(p.glyph, p.sx, p.sy);
        } else {
          ctx.beginPath();
          ctx.arc(p.sx, p.sy, Math.max(0.9, p.size * 0.72), 0, Math.PI * 2);
          ctx.fill();
        }
      }

      // ---------------------------------------------------------------------
      // Symmetric 24-Bar Audio Equalizer Directly Underneath Chin
      // ---------------------------------------------------------------------
      const barAreaWidth = Math.min(cssW - 48, 224);
      const barStartX = (cssW - barAreaWidth) / 2;
      const barCenterY = cssH - 24;
      const maxBarHeight = 28;
      const slotW = barAreaWidth / BAR_COUNT;
      const barW = Math.max(2.5, slotW - 3);
      const half = BAR_COUNT / 2;

      for (let i = 0; i < BAR_COUNT; i += 1) {
        const distFromCenter = Math.abs(i - (half - 0.5)) / half;
        let targetLevel = 0.07;

        if (analyser && (currentMode === 'speaking' || currentMode === 'listening')) {
          const binIdx = Math.min(freqBuffer.length - 1, 1 + Math.floor(distFromCenter * 22));
          const rawVal = (freqBuffer[binIdx] || 0) / 255;
          targetLevel = Math.max(0.08, rawVal * (1.08 - distFromCenter * 0.35));
        } else if (currentMode === 'speaking' && !prefersReducedMotion) {
          const wave =
            Math.abs(Math.sin(t * 11 - distFromCenter * 4.2)) *
            (1 - distFromCenter * 0.55) *
            smoothedMouth *
            1.45;
          targetLevel = Math.max(0.08, Math.min(1, wave));
        } else if (currentMode === 'thinking' && !prefersReducedMotion) {
          const pulse = 0.18 * Math.max(0, Math.sin(t * 5 - distFromCenter * 5));
          targetLevel = 0.08 + pulse;
        }

        smoothedBars[i] += (targetLevel - smoothedBars[i]) * 0.42;
        const h = Math.max(2.5, smoothedBars[i] * maxBarHeight);
        const bx = barStartX + i * slotW + (slotW - barW) / 2;
        const by = barCenterY - h / 2;

        const activeGlow = smoothedBars[i] > 0.22;
        ctx.fillStyle =
          currentMode === 'listening'
            ? activeGlow
              ? 'rgba(56, 189, 248, 0.92)'
              : 'rgba(56, 189, 248, 0.36)'
            : activeGlow
              ? 'rgba(52, 211, 153, 0.95)'
              : 'rgba(52, 211, 153, 0.32)';

        ctx.beginPath();
        ctx.roundRect(bx, by, barW, h, 1.5);
        ctx.fill();
      }

      if (!prefersReducedMotion) {
        const nextDelayMs = currentMode === 'idle' ? 140 : 42;
        timerId = window.setTimeout(() => renderFrame(performance.now()), nextDelayMs);
      }
    };

    renderFrame(performance.now());

    return () => {
      cancelled = true;
      if (timerId !== null) {
        window.clearTimeout(timerId);
      }
    };
  }, [analyserRef]);

  const statusText =
    mode === 'speaking'
      ? `Speaking · ${voiceName}`
      : mode === 'listening'
        ? 'Listening'
        : mode === 'thinking'
          ? 'Compiling context'
          : 'Standby';

  return (
    <div
      data-testid="jarvis-avatar-stage"
      data-avatar-state={mode}
      className="relative h-[224px] w-full shrink-0 overflow-hidden border-b border-emerald-500/15 bg-[#030A08]"
    >
      <canvas
        ref={canvasRef}
        data-testid="jarvis-matrix-canvas"
        aria-label={`${agentName} dissolved-data digital avatar and audio visualizer`}
        className="block h-full w-full"
      />

      <div className="pointer-events-none absolute top-2.5 right-3 left-3 flex items-center justify-between text-[11px] font-medium tracking-wide text-emerald-200/80">
        <span data-testid="jarvis-stage-name" className="truncate font-semibold text-emerald-100">
          {agentName}
        </span>
        <span
          data-testid="jarvis-stage-status"
          className="font-mono text-[10.5px] tabular-nums text-emerald-300/75"
        >
          {statusText}
        </span>
      </div>
    </div>
  );
}
