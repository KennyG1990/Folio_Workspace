import React, { useEffect, useRef, useState } from 'react';
import { Headphones, Maximize2, Radio, Send, X } from 'lucide-react';
import {
  buildInnerCoreSpherePoints,
  computeOrbMotionParams,
  sampleSpikedShellRadius,
  type JarvisOrbMode,
  type OrbRotationAngles,
} from '../lib/jarvisOrbPhysics';

const CORE_POINTS = buildInnerCoreSpherePoints(11, 24);
const DUST_COUNT = 34;

interface DustParticle {
  baseAngle: number;
  radiusNorm: number;
  speed: number;
  size: number;
  alpha: number;
}

function buildDustParticles(): DustParticle[] {
  const out: DustParticle[] = [];
  let seed = 42;
  const nextRand = () => {
    seed = (seed * 16807) % 2147483647;
    return (seed - 1) / 2147483646;
  };
  for (let i = 0; i < DUST_COUNT; i += 1) {
    out.push({
      baseAngle: nextRand() * Math.PI * 2,
      radiusNorm: 0.78 + nextRand() * 0.2,
      speed: (nextRand() > 0.5 ? 1 : -1) * (0.14 + nextRand() * 0.32),
      size: 0.7 + nextRand() * 1.15,
      alpha: 0.18 + nextRand() * 0.42,
    });
  }
  return out;
}

const DUST_PARTICLES = buildDustParticles();

interface JarvisEnergyOrbCanvasProps {
  mode: JarvisOrbMode;
  analyserRef: React.MutableRefObject<AnalyserNode | null>;
  size?: number;
  testId?: string;
  ariaLabel?: string;
}

/**
 * Pure transparent-alpha HTML5 `<canvas>` Holographic Energy Orb matching the reference sphere:
 * - Rotating 3D dotted cyan inner sphere core
 * - Subtle concentric 12-arch scalloped geometric middle ring
 * - Multi-layered undulating cyan/aquamarine plasma outer membrane that spikes radially and spins
 *   rapidly in 3D when speaking or listening
 * - Delicate orbiting micro-stardust particles
 */
export function JarvisEnergyOrbCanvas({
  mode,
  analyserRef,
  size = 88,
  testId = 'jarvis-orb-canvas',
  ariaLabel = 'Animated voice agent energy orb',
}: JarvisEnergyOrbCanvasProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const modeRef = useRef<JarvisOrbMode>(mode);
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
    let smoothedEnergy = 0;
    let angles: OrbRotationAngles = {
      coreYaw: 0.35,
      corePitch: 0.22,
      shellSpin: 0,
      innerRingSpin: 0,
    };
    let lastMs = performance.now();
    let timerId: number | null = null;
    let cancelled = false;

    const renderFrame = (nowMs: number) => {
      if (cancelled) return;
      const currentMode = modeRef.current;
      const dtSec = Math.max(0.012, Math.min(0.08, (nowMs - lastMs) * 0.001));
      lastMs = nowMs;
      const t = prefersReducedMotion ? 0 : nowMs * 0.001;

      const dpr = Math.min(2, window.devicePixelRatio || 1);
      const cssSize = size;
      if (
        canvas.width !== Math.round(cssSize * dpr) ||
        canvas.height !== Math.round(cssSize * dpr)
      ) {
        canvas.width = Math.round(cssSize * dpr);
        canvas.height = Math.round(cssSize * dpr);
      }
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, cssSize, cssSize);

      // Sample real Web Audio frequency energy (or procedural envelope fallback)
      let targetEnergy = 0.03;
      const analyser = analyserRef.current;
      if (analyser && (currentMode === 'speaking' || currentMode === 'listening')) {
        analyser.getByteFrequencyData(freqBuffer);
        let sum = 0;
        for (let i = 1; i < 28; i += 1) {
          sum += freqBuffer[i] || 0;
        }
        targetEnergy = Math.min(1, sum / (27 * 165));
        // If SpeechSynthesis fallback is active (analyser silent), synthesize crisp speech cadence
        if (targetEnergy < 0.04 && currentMode === 'speaking' && !prefersReducedMotion) {
          targetEnergy =
            0.38 +
            0.34 * Math.abs(Math.sin(t * 10.2)) +
            0.22 * Math.abs(Math.cos(t * 16.4));
          for (let b = 0; b < 28; b += 1) {
            freqBuffer[b] = Math.round(
              255 *
                Math.min(
                  1,
                  targetEnergy * (0.55 + 0.45 * Math.abs(Math.sin(t * 12 + b * 0.6)))
                )
            );
          }
        }
      } else if (currentMode === 'speaking' && !prefersReducedMotion) {
        targetEnergy =
          0.38 +
          0.34 * Math.abs(Math.sin(t * 10.2)) +
          0.22 * Math.abs(Math.cos(t * 16.4));
        for (let b = 0; b < 28; b += 1) {
          freqBuffer[b] = Math.round(
            255 *
              Math.min(
                1,
                targetEnergy * (0.55 + 0.45 * Math.abs(Math.sin(t * 12 + b * 0.6)))
              )
          );
        }
      } else if (currentMode === 'thinking' && !prefersReducedMotion) {
        targetEnergy = 0.22 + 0.14 * Math.sin(t * 5.2);
      } else {
        freqBuffer.fill(0);
      }

      smoothedEnergy += (targetEnergy - smoothedEnergy) * 0.38;

      const step = computeOrbMotionParams({
        mode: currentMode,
        audioEnergy: smoothedEnergy,
        dtSec,
        prevAngles: angles,
        reducedMotion: prefersReducedMotion,
      });
      angles = step.angles;

      const cx = cssSize * 0.5;
      const cy = cssSize * 0.5;
      const maxR = cssSize * 0.385;

      // 1. Deep bioluminescent teal-obsidian spherical interior + soft outer halo (fades to 0 inside 0.49 * cssSize)
      const haloOuterR = cssSize * 0.485;
      const ambientGrad = ctx.createRadialGradient(cx, cy, maxR * 0.08, cx, cy, haloOuterR);
      ambientGrad.addColorStop(0, 'rgba(6, 38, 42, 0.92)');
      ambientGrad.addColorStop(0.48, 'rgba(4, 24, 29, 0.86)');
      ambientGrad.addColorStop(0.76, `rgba(20, 184, 166, ${(0.18 + smoothedEnergy * 0.24).toFixed(3)})`);
      ambientGrad.addColorStop(1, 'rgba(20, 184, 166, 0)');
      ctx.fillStyle = ambientGrad;
      ctx.beginPath();
      ctx.arc(cx, cy, haloOuterR, 0, Math.PI * 2);
      ctx.fill();

      // 2. Subtle inner 12-arch scalloped geometric ring (matches inner aura in reference image)
      const scallopR = maxR * 0.47;
      ctx.save();
      ctx.strokeStyle =
        currentMode === 'listening'
          ? 'rgba(56, 189, 248, 0.26)'
          : 'rgba(94, 234, 212, 0.22)';
      ctx.lineWidth = Math.max(0.8, cssSize * 0.01);
      ctx.beginPath();
      const scallopSteps = 96;
      for (let s = 0; s <= scallopSteps; s += 1) {
        const theta = (s / scallopSteps) * Math.PI * 2;
        const arch = Math.abs(Math.sin(6 * theta + angles.innerRingSpin)) * (maxR * 0.036);
        const r = scallopR + arch;
        const px = cx + Math.cos(theta) * r;
        const py = cy + Math.sin(theta) * r;
        if (s === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      }
      ctx.closePath();
      ctx.stroke();

      // Faint outer boundary of inner geometric ring
      ctx.strokeStyle = 'rgba(45, 212, 191, 0.14)';
      ctx.beginPath();
      ctx.arc(cx, cy, scallopR + maxR * 0.052, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();

      // 3. Multi-layered undulating + radially spiking holographic outer plasma shells
      const sampleCount = 108;
      const layerContours: Array<Array<{ x: number; y: number }>> = [];

      for (let layer = 0; layer < 3; layer += 1) {
        const contour: Array<{ x: number; y: number }> = [];
        for (let i = 0; i < sampleCount; i += 1) {
          const theta = (i / sampleCount) * Math.PI * 2;
          const normR = sampleSpikedShellRadius({
            angleRad: theta,
            layerIdx: layer,
            shellSpin: angles.shellSpin,
            audioBins: freqBuffer,
            spikeFactor: step.spikeFactor,
            mode: currentMode,
          });
          const r = normR * maxR;
          contour.push({
            x: cx + Math.cos(theta) * r,
            y: cy + Math.sin(theta) * r,
          });
        }
        layerContours.push(contour);
      }

      // Gossamer cross-filament mesh between outer shell layers (gives 3D translucent membrane feel)
      ctx.strokeStyle =
        currentMode === 'listening'
          ? `rgba(56, 189, 248, ${(0.11 + smoothedEnergy * 0.16).toFixed(3)})`
          : `rgba(94, 234, 212, ${(0.11 + smoothedEnergy * 0.18).toFixed(3)})`;
      ctx.lineWidth = Math.max(0.55, cssSize * 0.007);
      ctx.beginPath();
      for (let i = 0; i < sampleCount; i += 2) {
        const p0 = layerContours[0][i];
        const p1 = layerContours[1][(i + 2) % sampleCount];
        const p2 = layerContours[2][(i + 4) % sampleCount];
        ctx.moveTo(p0.x, p0.y);
        ctx.lineTo(p1.x, p1.y);
        ctx.lineTo(p2.x, p2.y);
      }
      ctx.stroke();

      // Stroke & subtle rim-shade each plasma shell contour
      const layerAlphas = [0.84, 0.54, 0.34];
      for (let layer = 2; layer >= 0; layer -= 1) {
        const contour = layerContours[layer];
        ctx.beginPath();
        for (let i = 0; i < contour.length; i += 1) {
          const pt = contour[i];
          if (i === 0) ctx.moveTo(pt.x, pt.y);
          else ctx.lineTo(pt.x, pt.y);
        }
        ctx.closePath();

        if (layer === 0) {
          const shellGrad = ctx.createRadialGradient(cx, cy, maxR * 0.5, cx, cy, maxR * 1.05);
          shellGrad.addColorStop(0, 'rgba(20, 184, 166, 0.01)');
          shellGrad.addColorStop(0.76, 'rgba(45, 212, 191, 0.08)');
          shellGrad.addColorStop(
            1,
            currentMode === 'listening'
              ? 'rgba(56, 189, 248, 0.24)'
              : 'rgba(94, 234, 212, 0.25)'
          );
          ctx.fillStyle = shellGrad;
          ctx.fill();
        }

        const strokeAlpha = Math.min(1, layerAlphas[layer] + smoothedEnergy * 0.18);
        ctx.strokeStyle =
          currentMode === 'listening'
            ? `rgba(125, 211, 252, ${strokeAlpha.toFixed(3)})`
            : layer === 0
              ? `rgba(153, 246, 228, ${strokeAlpha.toFixed(3)})`
              : `rgba(45, 212, 191, ${strokeAlpha.toFixed(3)})`;
        ctx.lineWidth =
          layer === 0
            ? Math.max(1.25, cssSize * 0.017)
            : Math.max(0.85, cssSize * 0.011);
        ctx.stroke();
      }

      // 4. Inner 3D Rotating Dotted Sphere Core
      const coreR = maxR * 0.33 * step.corePulse;
      const coreGlow = ctx.createRadialGradient(cx, cy, 1, cx, cy, coreR * 1.25);
      coreGlow.addColorStop(0, 'rgba(45, 212, 191, 0.22)');
      coreGlow.addColorStop(0.78, 'rgba(20, 184, 166, 0.14)');
      coreGlow.addColorStop(1, 'rgba(20, 184, 166, 0)');
      ctx.fillStyle = coreGlow;
      ctx.beginPath();
      ctx.arc(cx, cy, coreR * 1.25, 0, Math.PI * 2);
      ctx.fill();

      // Crisp luminous rim around the inner dotted sphere
      ctx.strokeStyle =
        currentMode === 'listening'
          ? 'rgba(125, 211, 252, 0.58)'
          : 'rgba(153, 246, 228, 0.56)';
      ctx.lineWidth = Math.max(0.95, cssSize * 0.012);
      ctx.beginPath();
      ctx.arc(cx, cy, coreR, 0, Math.PI * 2);
      ctx.stroke();

      const cosY = Math.cos(angles.coreYaw);
      const sinY = Math.sin(angles.coreYaw);
      const cosP = Math.cos(angles.corePitch);
      const sinP = Math.sin(angles.corePitch);

      const projectedDots: Array<{ sx: number; sy: number; rz: number; r: number }> = [];
      for (let i = 0; i < CORE_POINTS.length; i += 1) {
        const pt = CORE_POINTS[i];
        const rx = pt.x * cosY + pt.z * sinY;
        const rz1 = -pt.x * sinY + pt.z * cosY;
        const ry = pt.y * cosP - rz1 * sinP;
        const rz = pt.y * sinP + rz1 * cosP;

        projectedDots.push({
          sx: cx + rx * coreR * 0.94,
          sy: cy + ry * coreR * 0.94,
          rz,
          r: pt.size * Math.max(0.55, cssSize / 110),
        });
      }

      projectedDots.sort((a, b) => a.rz - b.rz);

      for (const dot of projectedDots) {
        const depthAlpha = Math.max(0.12, Math.min(0.96, (dot.rz + 1.15) * 0.45));
        ctx.fillStyle =
          dot.rz > 0.25
            ? `rgba(204, 251, 241, ${Math.min(1, depthAlpha + smoothedEnergy * 0.2).toFixed(3)})`
            : `rgba(45, 212, 191, ${depthAlpha.toFixed(3)})`;
        ctx.beginPath();
        ctx.arc(dot.sx, dot.sy, dot.r * (dot.rz > 0 ? 1.05 : 0.78), 0, Math.PI * 2);
        ctx.fill();
      }

      // 5. Perimeter Stardust Micro-Particles
      for (let i = 0; i < DUST_PARTICLES.length; i += 1) {
        const d = DUST_PARTICLES[i];
        const theta = d.baseAngle + t * d.speed + angles.shellSpin * 0.22;
        const rad = maxR * (d.radiusNorm + smoothedEnergy * 0.08);
        const dx = cx + Math.cos(theta) * rad;
        const dy = cy + Math.sin(theta) * rad;
        ctx.fillStyle = `rgba(153, 246, 228, ${(d.alpha * (0.65 + smoothedEnergy * 0.5)).toFixed(3)})`;
        ctx.beginPath();
        ctx.arc(dx, dy, d.size * Math.max(0.65, cssSize / 115), 0, Math.PI * 2);
        ctx.fill();
      }

      if (!prefersReducedMotion) {
        const isSoftwareRenderer =
          typeof navigator !== 'undefined' && Boolean(navigator.webdriver);
        const delayMs = document.hidden
          ? 600
          : currentMode === 'idle'
            ? isSoftwareRenderer
              ? 320
              : 55
            : 28;
        timerId = window.setTimeout(() => renderFrame(performance.now()), delayMs);
      }
    };

    renderFrame(performance.now());

    return () => {
      cancelled = true;
      if (timerId !== null) {
        window.clearTimeout(timerId);
      }
    };
  }, [analyserRef, size]);

  return (
    <canvas
      ref={canvasRef}
      data-testid={testId}
      data-orb-mode={mode}
      aria-label={ariaLabel}
      style={{ width: `${size}px`, height: `${size}px` }}
      className="pointer-events-none block contain-strict transform-gpu select-none"
    />
  );
}

interface JarvisFloatingOrbProps {
  agentName: string;
  mode: JarvisOrbMode;
  isRecordingStt: boolean;
  liveConnected: boolean;
  sendingTurn: boolean;
  ambientCommentBubble: string | null;
  errorBanner: string | null;
  analyserRef: React.MutableRefObject<AnalyserNode | null>;
  onPrimaryOrbClick: () => void;
  onToggleLiveVoice: () => void;
  onOpenAgentScreen: () => void;
  onOpenCommuteMode?: () => void;
  onQuickSendText: (text: string) => Promise<boolean>;
  onDismissAmbientComment: () => void;
  onDismissError: () => void;
}

/**
 * Frameless Zero-UI Floating Holographic Energy Orb for Projects, Home, and Page views.
 * - At rest: zero cards, zero borders, zero text—only the animated cyan holographic orb.
 * - When Jarvis notices a live UI change (e.g. Daytime/Nighttime or Aero Glass), he speaks and
 *   briefly floats a whisper-light caption above the orb (`jarvis-ambient-comment`).
 * - Click the orb directly to speak naturally (or tap while speaking to interrupt).
 */
export function JarvisFloatingOrb({
  agentName,
  mode,
  isRecordingStt,
  liveConnected,
  sendingTurn,
  ambientCommentBubble,
  errorBanner,
  analyserRef,
  onPrimaryOrbClick,
  onToggleLiveVoice,
  onOpenAgentScreen,
  onOpenCommuteMode,
  onQuickSendText,
  onDismissAmbientComment,
  onDismissError,
}: JarvisFloatingOrbProps) {
  const [quickPromptOpen, setQuickPromptOpen] = useState(false);
  const [quickDraft, setQuickDraft] = useState('');

  const orbAriaLabel =
    mode === 'speaking'
      ? `${agentName} is speaking — click orb to interrupt`
      : isRecordingStt
        ? `Listening to you — click orb to finish and send`
        : liveConnected
          ? `${agentName} live voice active — click orb to end stream`
          : `Talk to ${agentName}`;

  return (
    <div
      data-testid="jarvis-floating-orb-root"
      data-orb-mode={mode}
      className="group fixed right-5 bottom-5 z-40 hidden flex-col items-end gap-2 md:flex"
    >
      {ambientCommentBubble && (
        <div
          role="status"
          aria-live="polite"
          data-testid="jarvis-ambient-comment"
          className="flex max-w-[276px] items-start gap-2 rounded-2xl border border-teal-400/25 bg-[#071518]/90 px-3.5 py-2 text-[12px] leading-snug text-teal-50 shadow-xl backdrop-blur-xl"
        >
          <span className="flex-1">{ambientCommentBubble}</span>
          <button
            type="button"
            onClick={onDismissAmbientComment}
            aria-label="Dismiss agent comment"
            className="mt-0.5 text-teal-200/70 transition-colors hover:text-white"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {/* Only shown if user explicitly opens quick text fallback or a mic permission error occurs */}
      {errorBanner && (
        <div
          role="alert"
          data-testid="jarvis-orb-error"
          className="flex max-w-[260px] items-start gap-2 rounded-xl border border-white/12 bg-[#0B1517]/92 px-3 py-2 text-[11.5px] text-teal-100 shadow-xl backdrop-blur-md"
        >
          <span className="flex-1 leading-snug">{errorBanner}</span>
          <button
            type="button"
            onClick={onDismissError}
            aria-label="Dismiss voice notice"
            className="mt-0.5 text-teal-300/70 hover:text-white"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {quickPromptOpen && (
        <form
          data-testid="jarvis-orb-quick-form"
          onSubmit={async (e) => {
            e.preventDefault();
            const text = quickDraft.trim();
            if (!text || sendingTurn) return;
            setQuickDraft('');
            setQuickPromptOpen(false);
            await onQuickSendText(text);
          }}
          className="flex w-[272px] items-center gap-1.5 rounded-2xl border border-teal-400/25 bg-[#071316]/92 p-1.5 shadow-2xl backdrop-blur-xl"
        >
          <label htmlFor="jarvis-orb-quick-input" className="sr-only">
            Ask {agentName}
          </label>
          <input
            id="jarvis-orb-quick-input"
            data-testid="jarvis-orb-quick-input"
            type="text"
            autoFocus
            value={quickDraft}
            onChange={(e) => setQuickDraft(e.target.value)}
            placeholder={`Say something to ${agentName}...`}
            className="h-8 min-w-0 flex-1 bg-transparent px-2.5 text-[12.5px] text-teal-50 placeholder:text-teal-200/45 outline-none"
          />
          <button
            type="submit"
            disabled={!quickDraft.trim() || sendingTurn}
            aria-label={`Send to ${agentName}`}
            className="flex h-7 w-7 shrink-0 items-center justify-center rounded-xl bg-teal-500/85 text-[#041214] transition-colors hover:bg-teal-400 disabled:opacity-40"
          >
            <Send className="h-3.5 w-3.5" />
          </button>
        </form>
      )}

      <div className="flex items-center gap-2">
        {/* Whisper-quiet hover/focus micro-controls (completely invisible at rest so Projects has zero UI clutter) */}
        <div className="pointer-events-none flex items-center gap-1 opacity-0 transition-opacity duration-150 group-hover:pointer-events-auto group-hover:opacity-100 group-focus-within:pointer-events-auto group-focus-within:opacity-100">
          <button
            type="button"
            data-testid="jarvis-orb-live-btn"
            onClick={onToggleLiveVoice}
            aria-pressed={liveConnected}
            aria-label={liveConnected ? 'End continuous live voice' : 'Start continuous live voice'}
            title={liveConnected ? 'End continuous live voice' : 'Continuous live voice'}
            className={`flex h-8 w-8 items-center justify-center rounded-full border backdrop-blur-md transition-colors ${
              liveConnected
                ? 'border-teal-300/60 bg-teal-500/30 text-teal-100'
                : 'border-white/12 bg-[#081518]/80 text-teal-200/80 hover:border-teal-400/40 hover:text-white'
            }`}
          >
            <Radio className="h-3.5 w-3.5" />
          </button>

          <button
            type="button"
            data-testid="jarvis-orb-quick-prompt-btn"
            onClick={() => setQuickPromptOpen((v) => !v)}
            aria-expanded={quickPromptOpen}
            aria-label={`Type quick request to ${agentName}`}
            title={`Quick message to ${agentName}`}
            className="flex h-8 w-8 items-center justify-center rounded-full border border-white/12 bg-[#081518]/80 text-teal-200/80 backdrop-blur-md transition-colors hover:border-teal-400/40 hover:text-white"
          >
            <Send className="h-3.5 w-3.5" />
          </button>

          {onOpenCommuteMode && (
            <button
              type="button"
              data-testid="jarvis-orb-commute-btn"
              onClick={onOpenCommuteMode}
              aria-label={`Open ${agentName} hands-free voice mode`}
              title="Hands-free voice mode"
              className="flex h-8 w-8 items-center justify-center rounded-full border border-white/12 bg-[#081518]/80 text-teal-200/80 backdrop-blur-md transition-colors hover:border-teal-400/40 hover:text-white"
            >
              <Headphones className="h-3.5 w-3.5" />
            </button>
          )}

          <button
            type="button"
            data-testid="jarvis-orb-open-screen-btn"
            onClick={onOpenAgentScreen}
            aria-label={`Open ${agentName} workspace screen`}
            title={`Open ${agentName} screen`}
            className="flex h-8 w-8 items-center justify-center rounded-full border border-white/12 bg-[#081518]/80 text-teal-200/80 backdrop-blur-md transition-colors hover:border-teal-400/40 hover:text-white"
          >
            <Maximize2 className="h-3.5 w-3.5" />
          </button>
        </div>

        {/* The Frameless Animated Holographic Energy Orb */}
        <button
          type="button"
          data-testid="jarvis-floating-orb"
          onClick={onPrimaryOrbClick}
          aria-label={orbAriaLabel}
          title={orbAriaLabel}
          className="relative flex h-[96px] w-[96px] cursor-pointer items-center justify-center rounded-full bg-transparent p-0 transition-transform duration-200 hover:scale-105 focus-visible:ring-2 focus-visible:ring-teal-400 focus-visible:outline-none active:scale-95"
        >
          <JarvisEnergyOrbCanvas
            mode={mode}
            analyserRef={analyserRef}
            size={96}
            testId="jarvis-floating-orb-canvas"
            ariaLabel={`${agentName} animated holographic voice orb`}
          />
        </button>
      </div>
    </div>
  );
}
