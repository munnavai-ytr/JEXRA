import type { MusicCameraMove } from '@/lib/music/types';
import type { CameraTransformState } from './types';

function easeInOutCubic(u: number): number {
  const x = Math.max(0, Math.min(1, u));
  return x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2;
}

function easeOutCubic(u: number): number {
  const x = Math.max(0, Math.min(1, u));
  return 1 - Math.pow(1 - x, 3);
}

/**
 * Pure deterministic evaluator for all 9 camera moves + beat-reactive subtle zoom pulse.
 * Guarantees visible scale span (>= 6% on every move) and strict geometric cover padding so edges never clip.
 */
export function evaluateSceneCamera(params: {
  move: MusicCameraMove;
  amount: number;
  u: number;
  t: number;
  beatPulse: number;
  energy: number;
  width: number;
  height: number;
}): CameraTransformState {
  const { move, amount, u, t, beatPulse, energy, width, height } = params;
  const safeU = Number.isFinite(u) ? Math.max(0, Math.min(1, u)) : 0;
  const amp = Number.isFinite(amount) ? Math.max(0.25, Math.min(1, amount)) : 0.5;
  const safePulse = Number.isFinite(beatPulse) ? Math.max(1, Math.min(1.03, beatPulse)) : 1;
  const eased = easeInOutCubic(safeU);

  let baseScale = 1.04;
  let txFrac = 0; // relative to canvas width
  let tyFrac = 0; // relative to canvas height
  let rotRad = 0;

  switch (move) {
    case 'push-in': {
      const span = 0.08 + amp * 0.14;
      baseScale = 1.02 + eased * span;
      break;
    }
    case 'pull-out': {
      const span = 0.08 + amp * 0.14;
      baseScale = 1.02 + (1 - eased) * span;
      break;
    }
    case 'drift-left': {
      const shift = 0.036 + amp * 0.048;
      baseScale = 1.04 + shift * 2.15 + eased * (0.065 + amp * 0.04);
      txFrac = shift * (1 - 2 * eased);
      break;
    }
    case 'drift-right': {
      const shift = 0.036 + amp * 0.048;
      baseScale = 1.04 + shift * 2.15 + (1 - eased) * (0.065 + amp * 0.04);
      txFrac = -shift * (1 - 2 * eased);
      break;
    }
    case 'tilt-up': {
      const shift = 0.035 + amp * 0.046;
      baseScale = 1.04 + shift * 2.15 + eased * (0.065 + amp * 0.04);
      tyFrac = shift * (1 - 2 * eased);
      break;
    }
    case 'tilt-down': {
      const shift = 0.035 + amp * 0.046;
      baseScale = 1.04 + shift * 2.15 + (1 - eased) * (0.065 + amp * 0.04);
      tyFrac = -shift * (1 - 2 * eased);
      break;
    }
    case 'orbit-slow': {
      const rad = 0.018 + amp * 0.025;
      const angle = safeU * Math.PI * 1.15;
      rotRad = Math.sin(angle) * (0.01 + amp * 0.018);
      txFrac = Math.cos(angle) * rad * 0.72;
      tyFrac = Math.sin(angle) * rad * 0.72;
      baseScale = 1.06 + eased * (0.075 + amp * 0.05);
      break;
    }
    case 'handheld': {
      const f = 1.6 + energy * 1.4;
      const mag = 0.01 + amp * 0.016;
      txFrac = Math.sin(t * f * 1.9) * mag + Math.cos(t * f * 0.7) * mag * 0.4;
      tyFrac = Math.cos(t * f * 1.5) * mag + Math.sin(t * f * 0.9) * mag * 0.4;
      rotRad = Math.sin(t * f * 1.1) * (0.008 + amp * 0.014);
      baseScale = 1.07 + eased * (0.07 + amp * 0.05);
      break;
    }
    case 'whip': {
      const whipIn = easeOutCubic(Math.min(1, safeU / 0.34));
      const remaining = 1 - whipIn;
      const dir = Math.floor(t * 0.2) % 2 === 0 ? 1 : -1;
      txFrac = dir * remaining * (0.055 + amp * 0.045);
      rotRad = dir * remaining * (0.016 + amp * 0.014);
      baseScale = 1.14 + amp * 0.08 - whipIn * (0.07 + amp * 0.03);
      break;
    }
  }

  // Clamp max rotation to +-2 degrees (0.0349 rad) for visual calm
  rotRad = Math.max(-0.0349, Math.min(0.0349, rotRad));

  // Enforce strict geometric cover-guarantee so rotated & translated source NEVER exposes edges
  const aspect = Math.max(width / Math.max(1, height), height / Math.max(1, width));
  const absRot = Math.abs(rotRad);
  const rotMargin = Math.cos(absRot) + Math.sin(absRot) * aspect;
  const panMargin = Math.max(Math.abs(txFrac), Math.abs(tyFrac)) * 2;
  const minSafeScale = rotMargin + panMargin + 0.015;

  const finalScale = Math.max(minSafeScale * 1.005, baseScale) * safePulse;

  return {
    scale: Number(finalScale.toFixed(5)),
    txPx: Number((txFrac * width).toFixed(3)),
    tyPx: Number((tyFrac * height).toFixed(3)),
    rotRad: Number(rotRad.toFixed(5)),
    beatPulse: safePulse,
  };
}

/**
 * Draws a pre-fitted scene surface with camera transform applied cleanly around canvas center.
 */
export function drawTransformedSceneSurface(
  ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D,
  surface: CanvasImageSource,
  width: number,
  height: number,
  camera: CameraTransformState
): void {
  ctx.save();
  ctx.translate(width * 0.5 + camera.txPx, height * 0.5 + camera.tyPx);
  if (camera.rotRad !== 0) {
    ctx.rotate(camera.rotRad);
  }
  ctx.scale(camera.scale, camera.scale);
  ctx.drawImage(surface, -width * 0.5, -height * 0.5, width, height);
  ctx.restore();
}
