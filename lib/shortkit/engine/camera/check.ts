import { checkCamera, type CamFrame as CheckerCamFrame } from '../../checkers/camera_check';
import type { CamFrame } from '../types';
import { evalTrack, isFastMoveFrame, trackCuts, trackSweeps, type CameraTrack } from './moves';
import { pointInSolid, type SolidBox } from './solids';

export interface CameraBoxBounds {
  x: readonly [number, number];
  y: readonly [number, number];
  z: readonly [number, number];
}

export interface CameraTrackCheckResult {
  pass: boolean;
  lines: string[];
  errors: string[];
}

export function checkShot(
  shot: (F: number) => CamFrame,
  frames: number,
  height: number
): { lines: string[]; pass: boolean } {
  return checkCamera({
    frames,
    height,
    shot: (F) => shot(F) as CheckerCamFrame,
    cuts: [],
    sweeps: [],
  });
}

export function checkTrack(
  track: CameraTrack,
  frames: number,
  height: number
): { lines: string[]; pass: boolean } {
  const result = checkCamera({
    frames,
    height,
    shot: (F) => evalTrack(track, F) as CheckerCamFrame,
    cuts: trackCuts(track),
    sweeps: trackSweeps(track),
  });

  const whipViolations: string[] = [];
  for (const m of track.moves) {
    if (m.type === 'whip') {
      const dur = m.f1 - m.f0;
      if (dur < 3 || dur > 17) {
        whipViolations.push(
          `WHIP: f${m.f0}-f${m.f1} duration ${dur} f (must be 3–17) → FAIL`
        );
      }
    }
  }

  if (whipViolations.length > 0) {
    return {
      lines: [...result.lines, ...whipViolations],
      pass: false,
    };
  }

  return result;
}

/**
 * Checks a CameraTrack frame-by-frame against physical box limits, ground clearance,
 * FOV range (28-70), roll limit (|roll| <= 12°), and per-frame speed/FOV delta
 * (excluding cut, whip, and punch frames).
 */
export function checkCameraTrack(
  track: CameraTrack,
  box: CameraBoxBounds,
  frames?: number,
  solids?: readonly SolidBox[]
): CameraTrackCheckResult {
  const inferredFrames =
    track.moves.reduce((maxF, m) => Math.max(maxF, 'f1' in m ? m.f1 + 1 : m.f0 + 1), 30);
  const totalFrames = Math.max(1, frames ?? inferredFrames);
  const cuts = new Set(trackCuts(track));
  const errors: string[] = [];
  const boxEps = 0.02;

  let prev: CamFrame | null = null;
  let maxSpeed = 0;
  let maxFovDelta = 0;
  let maxAbsRoll = 0;

  for (let f = 0; f < totalFrames; f += 1) {
    const c = evalTrack(track, f);
    const nums = [c.pos[0], c.pos[1], c.pos[2], c.target[0], c.target[1], c.target[2], c.fov, c.roll ?? 0];
    if (!nums.every((n) => Number.isFinite(n))) {
      errors.push(`f${f}: non-finite camera value`);
      prev = null;
      continue;
    }

    if (
      c.pos[0] < box.x[0] - boxEps ||
      c.pos[0] > box.x[1] + boxEps ||
      c.pos[1] < box.y[0] - boxEps ||
      c.pos[1] > box.y[1] + boxEps ||
      c.pos[2] < box.z[0] - boxEps ||
      c.pos[2] > box.z[1] + boxEps
    ) {
      errors.push(
        `f${f}: camera pos (${c.pos[0].toFixed(2)}, ${c.pos[1].toFixed(2)}, ${c.pos[2].toFixed(2)}) outside box`
      );
    }

    if (c.pos[1] < 0.3) {
      errors.push(`f${f}: camera y=${c.pos[1].toFixed(2)} below ground clearance 0.30 m`);
    }

    if (solids && solids.length > 0) {
      for (const s of solids) {
        if (pointInSolid(c.pos, s, 0.05)) {
          errors.push(
            `f${f}: CAMERA_IN_SOLID camera pos (${c.pos[0].toFixed(2)}, ${c.pos[1].toFixed(2)}, ${c.pos[2].toFixed(2)}) inside solid`
          );
          break;
        }
      }
    }

    if (c.fov < 28 - 1e-3 || c.fov > 70 + 1e-3) {
      errors.push(`f${f}: fov=${c.fov.toFixed(1)} outside [28, 70]`);
    }

    const absRoll = Math.abs(c.roll ?? 0);
    if (absRoll > maxAbsRoll) maxAbsRoll = absRoll;
    if (absRoll > 12 + 1e-3) {
      errors.push(`f${f}: |roll|=${absRoll.toFixed(1)}° exceeds 12°`);
    }

    if (prev && !cuts.has(f) && !isFastMoveFrame(track, f) && !isFastMoveFrame(track, f - 1)) {
      const spd = Math.hypot(
        c.pos[0] - prev.pos[0],
        c.pos[1] - prev.pos[1],
        c.pos[2] - prev.pos[2]
      );
      if (spd > maxSpeed) maxSpeed = spd;
      if (spd > 0.45) {
        errors.push(`f${f}: speed=${spd.toFixed(3)} m/f exceeds 0.45 m/f`);
      }

      const dFov = Math.abs(c.fov - prev.fov);
      if (dFov > maxFovDelta) maxFovDelta = dFov;
      if (dFov > 2.5) {
        errors.push(`f${f}: fov delta=${dFov.toFixed(2)}°/f exceeds 2.5°/f`);
      }
    }

    prev = c;
  }

  const lines = [
    `FRAMES: ${totalFrames} · MAX SPEED: ${maxSpeed.toFixed(3)} m/f · MAX FOV DELTA: ${maxFovDelta.toFixed(2)}°/f · MAX ROLL: ${maxAbsRoll.toFixed(1)}°`,
    errors.length === 0 ? 'CHECK: PASS' : `CHECK: FAIL (${errors.length} issue${errors.length === 1 ? '' : 's'})`,
    ...errors.slice(0, 12),
  ];

  return {
    pass: errors.length === 0,
    lines,
    errors,
  };
}
