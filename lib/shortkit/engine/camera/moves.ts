import type { CamFrame, V3 } from '../types';

export type MoveEase = 'inOut' | 'linear' | 'out';

export type Move =
  | { type: 'hold'; f0: number; f1: number }
  | { type: 'push'; f0: number; f1: number; to: number; ease?: MoveEase } // dolly toward the target: distance becomes `to` * current (never changes fov)
  | { type: 'pull'; f0: number; f1: number; to: number; ease?: MoveEase } // reveal pull-back: same maths, `to` > 1
  | { type: 'arc'; f0: number; f1: number; deg: number; ease?: MoveEase } // orbit the target by `deg` degrees around the vertical axis at constant distance
  | { type: 'whip'; f0: number; f1: number; deg: number; ease?: MoveEase } // fast yaw of the VIEW by `deg` degrees (use f1 - f0 between 3 and 17)
  | { type: 'shake'; f0: number; f1: number; amp: number; axis: 'x' | 'y' } // decaying sine, amp in metres, 3-14 frames
  | { type: 'truck'; f0: number; f1: number; dx: number; ease?: MoveEase } // lateral slide keeping the target (+ = camera right)
  | { type: 'crane'; f0: number; f1: number; dy: number; ease?: MoveEase } // camera rises/falls while still looking at the target
  | { type: 'zoom'; f0: number; f1: number; to: number; ease?: MoveEase } // fov multiplier (0.6-1.5) without moving
  | { type: 'dollyZoom'; f0: number; f1: number; k: number } // Hitchcock effect: k in 0.15-0.5
  | { type: 'roll'; f0: number; f1: number; deg: number; ease?: MoveEase } // dutch tilt (+-12 deg)
  | { type: 'handheld'; f0: number; f1: number; amp: number } // deterministic 3-sine noise (0.005-0.03 m) + tiny roll (<=0.6 deg), faded at both ends
  | { type: 'punch'; f0: number; f1: number; to: number } // fast push-in over 5-8f then short hold + small shake
  | { type: 'cut'; f0: number; cam: CamFrame }; // hard cut at frame f0 to a new base camera

export interface CameraTrack {
  base: CamFrame;
  moves: Move[];
}

function clampNum(v: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, v));
}

function easeInOutCubic(t: number): number {
  const x = Math.min(1, Math.max(0, t));
  return x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2;
}

function applyEase(t: number, ease?: MoveEase): number {
  const x = Math.min(1, Math.max(0, t));
  if (ease === 'linear') return x;
  if (ease === 'out') return 1 - Math.pow(1 - x, 3);
  return easeInOutCubic(x);
}

function cloneCam(c: CamFrame): CamFrame {
  return {
    pos: [c.pos[0], c.pos[1], c.pos[2]],
    target: [c.target[0], c.target[1], c.target[2]],
    fov: c.fov,
    roll: c.roll ?? 0,
  };
}

function rotateY(v: V3, rad: number): V3 {
  const c = Math.cos(rad);
  const s = Math.sin(rad);
  return [v[0] * c + v[2] * s, v[1], -v[0] * s + v[2] * c];
}

function subV3(a: V3, b: V3): V3 {
  return [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
}

function addV3(a: V3, b: V3): V3 {
  return [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
}

function scaleV3(v: V3, s: number): V3 {
  return [v[0] * s, v[1] * s, v[2] * s];
}

function normalizeV3(v: V3): V3 {
  const l = Math.hypot(v[0], v[1], v[2]);
  return l > 1e-8 ? [v[0] / l, v[1] / l, v[2] / l] : [0, 0, -1];
}

function crossV3(a: V3, b: V3): V3 {
  return [
    a[1] * b[2] - a[2] * b[1],
    a[2] * b[0] - a[0] * b[2],
    a[0] * b[1] - a[1] * b[0],
  ];
}

export function evalTrack(track: CameraTrack, F: number): CamFrame {
  const f = Number.isFinite(F) ? F : 0;
  let state = cloneCam(track.base);
  let shakeOffset: V3 = [0, 0, 0];
  let rollOffset = 0;

  const ordered = [...track.moves].sort(
    (a, b) => a.f0 - b.f0 || (a.type === 'cut' ? -1 : b.type === 'cut' ? 1 : 0)
  );

  for (const m of ordered) {
    if (f < m.f0) break;

    if (m.type === 'cut') {
      state = cloneCam(m.cam);
      shakeOffset = [0, 0, 0];
      rollOffset = 0;
      continue;
    }

    if (m.type === 'hold') {
      continue;
    }

    if (m.type === 'shake') {
      if (f <= m.f1 && m.f1 > m.f0) {
        const u = (f - m.f0) / (m.f1 - m.f0);
        const env = 1 - u;
        const disp = Math.sin(u * Math.PI * 6) * env * m.amp;
        if (m.axis === 'x') {
          const fwd = normalizeV3(subV3(state.target, state.pos));
          const right = normalizeV3(crossV3(fwd, [0, 1, 0]));
          shakeOffset = addV3(shakeOffset, scaleV3(right, disp));
        } else {
          shakeOffset = addV3(shakeOffset, [0, disp, 0]);
        }
      }
      continue;
    }

    if (m.type === 'handheld') {
      if (f <= m.f1 && m.f1 > m.f0) {
        const span = m.f1 - m.f0;
        const u = (f - m.f0) / span;
        const ramp = Math.min(1, u / 0.14, (1 - u) / 0.14);
        const env = ramp * ramp * (3 - 2 * ramp);
        const amp = clampNum(m.amp, 0.005, 0.03);
        const lf = f - m.f0;
        const nx =
          (Math.sin(lf * 0.23 + 0.4) * 0.5 +
            Math.sin(lf * 0.57 + 1.9) * 0.32 +
            Math.sin(lf * 1.13 + 3.2) * 0.18) *
          amp *
          env;
        const ny =
          (Math.sin(lf * 0.29 + 1.1) * 0.5 +
            Math.sin(lf * 0.61 + 2.7) * 0.3 +
            Math.sin(lf * 1.27 + 0.8) * 0.2) *
          amp *
          0.7 *
          env;
        const nz =
          (Math.sin(lf * 0.19 + 2.3) * 0.55 +
            Math.sin(lf * 0.49 + 0.5) * 0.28 +
            Math.sin(lf * 0.97 + 4.1) * 0.17) *
          amp *
          0.5 *
          env;
        const nr =
          (Math.sin(lf * 0.21 + 0.9) * 0.55 +
            Math.sin(lf * 0.47 + 2.4) * 0.3 +
            Math.sin(lf * 0.89 + 1.5) * 0.15) *
          0.55 *
          env;
        const fwd = normalizeV3(subV3(state.target, state.pos));
        const right = normalizeV3(crossV3(fwd, [0, 1, 0]));
        const disp = addV3(addV3(scaleV3(right, nx), [0, ny, 0]), scaleV3(fwd, nz));
        shakeOffset = addV3(shakeOffset, disp);
        rollOffset += clampNum(nr, -0.6, 0.6);
      }
      continue;
    }

    const span = m.f1 - m.f0;
    const rawT = span <= 0 ? 1 : Math.min(1, Math.max(0, (f - m.f0) / span));

    if (m.type === 'punch') {
      const to = clampNum(m.to, 0.55, 0.85);
      const pushDur = span <= 0 ? 1 : Math.min(8, Math.max(5, Math.round(span * 0.25)));
      const lf = Math.max(0, f - m.f0);
      const p = Math.min(1, lf / pushDur);
      const pk = applyEase(p, 'out');
      const offset = subV3(state.pos, state.target);
      const factor = 1 + (to - 1) * pk;
      state.pos = addV3(state.target, scaleV3(offset, factor));
      if (f <= m.f1 && lf >= pushDur * 0.5 && lf <= pushDur + 10) {
        const su = (lf - pushDur * 0.5) / (pushDur * 0.5 + 10);
        const sDisp = Math.sin(su * Math.PI * 5) * (1 - su) * 0.032;
        shakeOffset = addV3(shakeOffset, [0, sDisp, 0]);
      }
      continue;
    }

    const k = applyEase(rawT, 'ease' in m ? m.ease : 'inOut');

    if (m.type === 'push' || m.type === 'pull') {
      const offset = subV3(state.pos, state.target);
      const factor = 1 + (m.to - 1) * k;
      state.pos = addV3(state.target, scaleV3(offset, factor));
    } else if (m.type === 'arc') {
      const rad = ((m.deg * Math.PI) / 180) * k;
      const offset = subV3(state.pos, state.target);
      state.pos = addV3(state.target, rotateY(offset, rad));
    } else if (m.type === 'whip') {
      const rad = ((m.deg * Math.PI) / 180) * k;
      const view = subV3(state.target, state.pos);
      state.target = addV3(state.pos, rotateY(view, rad));
    } else if (m.type === 'truck') {
      const fwd = normalizeV3(subV3(state.target, state.pos));
      const right = normalizeV3(crossV3(fwd, [0, 1, 0]));
      state.pos = addV3(state.pos, scaleV3(right, m.dx * k));
    } else if (m.type === 'crane') {
      state.pos = [state.pos[0], state.pos[1] + m.dy * k, state.pos[2]];
    } else if (m.type === 'zoom') {
      const mult = clampNum(m.to, 0.6, 1.5);
      state.fov = clampNum(state.fov * (1 + (mult - 1) * k), 20, 85);
    } else if (m.type === 'dollyZoom') {
      const amt = clampNum(m.k, -0.5, 0.5);
      const distFactor = clampNum(1 - amt * k, 0.45, 1.8);
      const offset = subV3(state.pos, state.target);
      state.pos = addV3(state.target, scaleV3(offset, distFactor));
      const halfRad = (clampNum(state.fov, 20, 85) * Math.PI) / 360;
      const newFov = (2 * Math.atan(Math.tan(halfRad) / distFactor) * 180) / Math.PI;
      state.fov = clampNum(newFov, 20, 85);
    } else if (m.type === 'roll') {
      const deg = clampNum(m.deg, -12, 12);
      state.roll = (state.roll ?? 0) + deg * k;
    }
  }

  const rawRoll = (state.roll ?? 0) + rollOffset;
  return {
    pos: addV3(state.pos, shakeOffset),
    target: addV3(state.target, shakeOffset),
    fov: Number.isFinite(state.fov) ? state.fov : 50,
    roll: Number.isFinite(rawRoll) ? clampNum(rawRoll, -12, 12) : 0,
  };
}

export function trackCuts(track: CameraTrack): number[] {
  return [...track.moves]
    .filter((m): m is Extract<Move, { type: 'cut' }> => m.type === 'cut')
    .map((m) => m.f0)
    .sort((a, b) => a - b);
}

export function trackSweeps(track: CameraTrack): { f0: number; f1: number }[] {
  return [...track.moves]
    .filter((m): m is Extract<Move, { type: 'whip' }> => m.type === 'whip')
    .map((m) => ({ f0: m.f0, f1: m.f1 }))
    .sort((a, b) => a.f0 - b.f0);
}

/** True on frames covered by punch or whip moves (exempt from slow-speed/fov checks). */
export function isFastMoveFrame(track: CameraTrack, F: number): boolean {
  for (const m of track.moves) {
    if ((m.type === 'punch' || m.type === 'whip') && F >= m.f0 && F <= m.f1) {
      return true;
    }
  }
  return false;
}
