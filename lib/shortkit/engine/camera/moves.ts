import type { CamFrame, V3 } from '../types';

export type MoveEase = 'inOut' | 'linear' | 'out';

export type Move =
  | { type: 'hold'; f0: number; f1: number }
  | { type: 'push'; f0: number; f1: number; to: number; ease?: MoveEase } // dolly toward the target: distance becomes `to` * current (never changes fov)
  | { type: 'pull'; f0: number; f1: number; to: number; ease?: MoveEase } // reveal pull-back: same maths, `to` > 1
  | { type: 'arc'; f0: number; f1: number; deg: number; ease?: MoveEase } // orbit the target by `deg` degrees around the vertical axis at constant distance
  | { type: 'whip'; f0: number; f1: number; deg: number; ease?: MoveEase } // fast yaw of the VIEW by `deg` degrees (use f1 - f0 between 3 and 17)
  | { type: 'shake'; f0: number; f1: number; amp: number; axis: 'x' | 'y' } // decaying sine, amp in metres, 3-14 frames
  | { type: 'cut'; f0: number; cam: CamFrame }; // hard cut at frame f0 to a new base camera

export interface CameraTrack {
  base: CamFrame;
  moves: Move[];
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

  const ordered = [...track.moves].sort(
    (a, b) => a.f0 - b.f0 || (a.type === 'cut' ? -1 : b.type === 'cut' ? 1 : 0)
  );

  for (const m of ordered) {
    if (f < m.f0) break;

    if (m.type === 'cut') {
      state = cloneCam(m.cam);
      shakeOffset = [0, 0, 0];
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

    const span = m.f1 - m.f0;
    const rawT = span <= 0 ? 1 : Math.min(1, Math.max(0, (f - m.f0) / span));
    const k = applyEase(rawT, m.ease);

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
    }
  }

  return {
    pos: addV3(state.pos, shakeOffset),
    target: addV3(state.target, shakeOffset),
    fov: Number.isFinite(state.fov) ? state.fov : 50,
    roll: Number.isFinite(state.roll ?? 0) ? (state.roll ?? 0) : 0,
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
