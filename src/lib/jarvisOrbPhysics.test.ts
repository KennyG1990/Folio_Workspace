import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildInnerCoreSpherePoints,
  computeOrbMotionParams,
  sampleSpikedShellRadius,
  shouldShowAmbientOrb,
} from './jarvisOrbPhysics';

test('buildInnerCoreSpherePoints produces unit-sphere 3D points for the inner dotted globe', () => {
  const pts = buildInnerCoreSpherePoints(11, 24);
  assert.ok(pts.length >= 120, `expected dense 3D sphere lattice, got ${pts.length}`);
  for (const pt of pts) {
    const norm = Math.hypot(pt.x, pt.y, pt.z);
    assert.ok(Math.abs(norm - 1) < 1e-6, `point should lie on unit sphere, got norm=${norm}`);
    assert.ok(pt.size > 1);
  }
});

test('computeOrbMotionParams spins faster and spikes higher when speaking vs idle', () => {
  const initial = { coreYaw: 0, corePitch: 0, shellSpin: 0, innerRingSpin: 0 };
  const idle = computeOrbMotionParams({
    mode: 'idle',
    audioEnergy: 0.02,
    dtSec: 0.05,
    prevAngles: initial,
  });
  const speaking = computeOrbMotionParams({
    mode: 'speaking',
    audioEnergy: 0.78,
    dtSec: 0.05,
    prevAngles: initial,
  });

  assert.ok(
    speaking.spinVelocityRadPerSec > idle.spinVelocityRadPerSec * 4,
    'speaking mode should dramatically accelerate 3D spin'
  );
  assert.ok(
    speaking.spikeFactor > idle.spikeFactor * 5,
    'speaking mode should surge radial spike amplitude'
  );
  assert.ok(speaking.angles.shellSpin > idle.angles.shellSpin);
  assert.ok(speaking.corePulse > idle.corePulse);
});

test('computeOrbMotionParams respects prefersReducedMotion and clamps malformed inputs', () => {
  const initial = { coreYaw: 1.2, corePitch: 0.5, shellSpin: 2.1, innerRingSpin: 0.8 };
  const reduced = computeOrbMotionParams({
    mode: 'speaking',
    audioEnergy: Number.NaN,
    dtSec: 999,
    prevAngles: initial,
    reducedMotion: true,
  });

  assert.equal(reduced.spinVelocityRadPerSec, 0);
  assert.deepEqual(reduced.angles, initial);
  assert.ok(Number.isFinite(reduced.spikeFactor));
});

test('sampleSpikedShellRadius closes seamlessly at 0 and 2*PI with zero seam tear and spikes on speech', () => {
  const bins = new Uint8Array(32);
  for (let i = 0; i < bins.length; i += 1) {
    bins[i] = 180 + ((i * 23) % 70);
  }

  for (let layerIdx = 0; layerIdx < 3; layerIdx += 1) {
    const rStart = sampleSpikedShellRadius({
      angleRad: 0,
      layerIdx,
      shellSpin: 1.37,
      audioBins: bins,
      spikeFactor: 0.72,
      mode: 'speaking',
    });
    const rEnd = sampleSpikedShellRadius({
      angleRad: Math.PI * 2,
      layerIdx,
      shellSpin: 1.37,
      audioBins: bins,
      spikeFactor: 0.72,
      mode: 'speaking',
    });
    assert.ok(
      Math.abs(rStart - rEnd) < 1e-9,
      `closed contour seam mismatch on layer ${layerIdx}: ${rStart} vs ${rEnd}`
    );
  }

  const quietPeak = sampleSpikedShellRadius({
    angleRad: 0.52,
    layerIdx: 0,
    shellSpin: 0,
    audioBins: new Uint8Array(32),
    spikeFactor: 0.05,
    mode: 'idle',
  });
  const loudPeak = sampleSpikedShellRadius({
    angleRad: 0.52,
    layerIdx: 0,
    shellSpin: 0,
    audioBins: new Uint8Array(32).fill(255),
    spikeFactor: 0.85,
    mode: 'speaking',
  });
  assert.ok(loudPeak > quietPeak + 0.08, 'speaking waveform should spike radially beyond idle shell');
});

test('shouldShowAmbientOrb shows floating orb on workspace views and hides on jarvis-agent screen', () => {
  assert.equal(shouldShowAmbientOrb('projects'), true);
  assert.equal(shouldShowAmbientOrb('home'), true);
  assert.equal(shouldShowAmbientOrb('page'), true);
  assert.equal(shouldShowAmbientOrb('jarvis-agent'), false);
});
