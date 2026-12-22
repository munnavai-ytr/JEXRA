import { evalTrack, type CameraTrack, type Move } from '../engine/camera/moves';
import { isViewBlocked, pointInSolid, pushOutOfSolids } from '../engine/camera/solids';
import { findSet, getWorldSolids } from '../engine/sets/registry';
import type { CamFrame, V3 } from '../engine/types';
import type { SpecIssue } from './issues';
import {
  resolveActorLayout,
  type ActorLayout,
  type ShotFrameSpan,
} from './layout';
import { getCameraLimits, isPointInCameraBox, type SetCameraLimits } from './limits';
import type { ShortSpec, ShotSpec } from './schema';

export type { ShotFrameSpan };

export interface DirectedCamera {
  track: CameraTrack;
  cuts: number[];
  sweeps: { f0: number; f1: number }[];
  midPositions: V3[];
  shotSpans: ShotFrameSpan[];
  focusIssues: SpecIssue[];
}

const FRAMING_PRESETS: Record<
  ShotSpec['framing'],
  { dist: number; y: number; fov: number }
> = {
  wide: { dist: 5.4, y: 1.9, fov: 50 },
  medium: { dist: 3.8, y: 1.55, fov: 46 },
  close: { dist: 2.5, y: 1.3, fov: 42 },
  extreme: { dist: 1.5, y: 1.25, fov: 34 },
  drone: { dist: 8.5, y: 7.0, fov: 55 },
  ots: { dist: 2.2, y: 1.4, fov: 40 },
};

const HEIGHT_FACTORS: Record<ShotSpec['height'], number> = {
  low: 0.75,
  eye: 1.0,
  high: 1.25,
};

const SIDE_AZIMUTH_RAD: Record<ShotSpec['side'], number> = {
  left: (-40 * Math.PI) / 180,
  center: 0,
  right: (40 * Math.PI) / 180,
};

const EMPTY_ANCHOR_RADIUS_M = 2.0;

function clamp(v: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, v));
}

function clampToBox(p: V3, box: SetCameraLimits): V3 {
  return [
    clamp(p[0], box.x[0], box.x[1]),
    clamp(p[1], box.y[0], box.y[1]),
    clamp(p[2], box.z[0], box.z[1]),
  ];
}

function round3(n: number): number {
  return Math.round(n * 1000) / 1000;
}

function roundCam(c: CamFrame): CamFrame {
  return {
    pos: [round3(c.pos[0]), round3(c.pos[1]), round3(c.pos[2])],
    target: [round3(c.target[0]), round3(c.target[1]), round3(c.target[2])],
    fov: c.fov,
    roll: c.roll ?? 0,
  };
}

function horizDist(a: V3, b: V3): number {
  return Math.hypot(a[0] - b[0], a[2] - b[2]);
}

function dist3(a: V3, b: V3): number {
  return Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
}

function viewAngDeg(a: CamFrame, b: CamFrame): number {
  const ax = a.target[0] - a.pos[0];
  const ay = a.target[1] - a.pos[1];
  const az = a.target[2] - a.pos[2];
  const al = Math.hypot(ax, ay, az) || 1;
  const bx = b.target[0] - b.pos[0];
  const by = b.target[1] - b.pos[1];
  const bz = b.target[2] - b.pos[2];
  const bl = Math.hypot(bx, by, bz) || 1;
  const dot = clamp((ax * bx + ay * by + az * bz) / (al * bl), -1, 1);
  return (Math.acos(dot) * 180) / Math.PI;
}

function setBaseAzimuth(box: SetCameraLimits, focus: V3): number {
  const boxCenterX = (box.x[0] + box.x[1]) * 0.5;
  const boxCenterZ = (box.z[0] + box.z[1]) * 0.5;
  if (box.z[0] >= -0.05 && Math.abs(boxCenterX - focus[0]) < 8) {
    return 0;
  }
  if (box.x[0] >= 1.5) {
    return Math.PI / 2;
  }
  return Math.atan2(boxCenterX - focus[0], boxCenterZ - focus[2]);
}

/**
 * Shared single source of truth for actor positions, delegating directly to resolveActorLayout.
 */
export function buildActorPositionLookup(
  spec: ShortSpec,
  shotSpans: ShotFrameSpan[],
  layout?: ActorLayout
): (actorId: string, frame: number) => V3 {
  const resolved = layout ?? resolveActorLayout(spec, shotSpans);
  return (actorId: string, frame: number): V3 => resolved.posAt(actorId, frame);
}

function enforceMinMaxAndClearance(
  rawPos: V3,
  focus: V3,
  box: SetCameraLimits,
  nonFocusAnchors: V3[]
): V3 {
  let pos = clampToBox(rawPos, box);

  let dx = pos[0] - focus[0];
  let dz = pos[2] - focus[2];
  let hDist = Math.hypot(dx, dz);

  if (hDist < 1e-4) {
    dx = 0;
    dz = 1;
    hDist = 1;
  }

  if (hDist < box.minDist) {
    const scale = box.minDist / hDist;
    const stretched: V3 = [focus[0] + dx * scale, pos[1], focus[2] + dz * scale];
    pos = clampToBox(stretched, box);
    if (horizDist(pos, focus) < box.minDist) {
      const candidates: V3[] = [
        [box.x[0], pos[1], box.z[1]],
        [box.x[1], pos[1], box.z[1]],
        [box.x[0], pos[1], box.z[0]],
        [box.x[1], pos[1], box.z[0]],
      ];
      let best = pos;
      let bestDist = horizDist(pos, focus);
      for (const cand of candidates) {
        const d = horizDist(cand, focus);
        if (d > bestDist) {
          best = cand;
          bestDist = d;
        }
      }
      if (bestDist > horizDist(pos, focus)) {
        const need = Math.min(1, box.minDist / Math.max(0.01, bestDist));
        pos = clampToBox(
          [
            focus[0] + (best[0] - focus[0]) * need * 1.05,
            pos[1],
            focus[2] + (best[2] - focus[2]) * need * 1.05,
          ],
          box
        );
      }
    }
  }

  const d3 = dist3(pos, focus);
  if (d3 > box.maxDist) {
    const scale = box.maxDist / d3;
    pos = clampToBox(
      [
        focus[0] + (pos[0] - focus[0]) * scale,
        focus[1] + (pos[1] - focus[1]) * scale,
        focus[2] + (pos[2] - focus[2]) * scale,
      ],
      box
    );
  }

  for (let retry = 0; retry < 4; retry++) {
    const tooClose = nonFocusAnchors.some((a) => horizDist(pos, a) < 0.9);
    if (!tooClose) break;
    pos = clampToBox([pos[0], pos[1] + 0.5, pos[2]], box);
  }

  return pos;
}

function clampInsideWithMargin(p: V3, box: SetCameraLimits, marginXZ = 0.22, marginY = 0.06): V3 {
  const mx = Math.min(marginXZ, (box.x[1] - box.x[0]) * 0.2);
  const my = Math.min(marginY, (box.y[1] - box.y[0]) * 0.2);
  const mz = Math.min(marginXZ, (box.z[1] - box.z[0]) * 0.2);
  return [
    clamp(p[0], box.x[0] + mx, box.x[1] - mx),
    clamp(p[1], box.y[0] + my, box.y[1] - my),
    clamp(p[2], box.z[0] + mz, box.z[1] - mz),
  ];
}

function positionForShotAngle(
  focus: V3,
  framing: ShotSpec['framing'],
  height: ShotSpec['height'],
  azRad: number,
  box: SetCameraLimits,
  nonFocusAnchors: V3[]
): V3 {
  const preset = FRAMING_PRESETS[framing];
  const camY = preset.y * HEIGHT_FACTORS[height];
  const rawPos: V3 = [
    focus[0] + Math.sin(azRad) * preset.dist,
    camY,
    focus[2] + Math.cos(azRad) * preset.dist,
  ];
  const cleared = enforceMinMaxAndClearance(rawPos, focus, box, nonFocusAnchors);
  const margined = clampInsideWithMargin(cleared, box);
  return horizDist(margined, focus) >= box.minDist ? margined : cleared;
}

/**
 * Evaluates a candidate list of moves on `cam` over `[fStart, fEnd]`
 * to ensure EVERY frame stays strictly inside `box` and within [minDist, maxDist].
 */
function movesStayInBox(
  cam: CamFrame,
  candidateMoves: Move[],
  fStart: number,
  fEnd: number,
  box: SetCameraLimits
): boolean {
  const simTrack: CameraTrack = {
    base: cam,
    moves: candidateMoves,
  };
  const checkSample = (c: CamFrame): boolean => {
    if (!isPointInCameraBox(c.pos, box, 1e-3)) return false;
    if (c.pos[1] < 0.35) return false;
    if (c.fov < 28 - 1e-3 || c.fov > 70 + 1e-3) return false;
    if (Math.abs(c.roll ?? 0) > 12 + 1e-3) return false;
    if (horizDist(c.pos, c.target) < box.minDist - 0.05) return false;
    if (dist3(c.pos, c.target) > box.maxDist + 0.05) return false;
    return true;
  };
  const step = Math.max(1, Math.floor((fEnd - fStart) / 10));
  for (let f = fStart; f <= fEnd; f += step) {
    if (!checkSample(evalTrack(simTrack, f))) return false;
  }
  return checkSample(evalTrack(simTrack, fEnd));
}

function landOnPresetBase(
  cam: CamFrame,
  type: ShotSpec['move'],
  box: SetCameraLimits
): { cam: CamFrame; s0: number } {
  if (type !== 'push' && type !== 'pull') {
    return { cam, s0: 1.0 };
  }
  const factors = type === 'push' ? [1.3, 1.2, 1.1, 1.0] : [0.78, 0.85, 0.92, 1.0];
  const off: V3 = [
    cam.pos[0] - cam.target[0],
    cam.pos[1] - cam.target[1],
    cam.pos[2] - cam.target[2],
  ];
  for (const s0 of factors) {
    if (s0 === 1.0) return { cam, s0: 1.0 };
    const shiftedPos: V3 = [
      cam.target[0] + off[0] * s0,
      cam.target[1] + off[1] * s0,
      cam.target[2] + off[2] * s0,
    ];
    if (!isPointInCameraBox(shiftedPos, box, 1e-3)) continue;
    const h = horizDist(shiftedPos, cam.target);
    const d = dist3(shiftedPos, cam.target);
    if (h < box.minDist + 0.02 || d > box.maxDist - 0.02) continue;
    return { cam: roundCam({ ...cam, pos: shiftedPos }), s0 };
  }
  return { cam, s0: 1.0 };
}

function clampMoveToBox(
  cam: CamFrame,
  type: ShotSpec['move'],
  moveStart: number,
  moveEnd: number,
  visibleEnd: number,
  box: SetCameraLimits,
  landScale = 1.0,
  side: ShotSpec['side'] = 'center',
  framing: ShotSpec['framing'] = 'medium'
): Move[] {
  const fits = (ms: Move[]) => movesStayInBox(cam, ms, moveStart, visibleEnd, box);

  const tryArcList = (degs: number[]): Move | null => {
    for (const d of degs) {
      const m: Move = { type: 'arc', f0: moveStart, f1: moveEnd, deg: round3(d), ease: 'linear' };
      if (fits([m])) return m;
    }
    return null;
  };

  const tryScaleList = (
    kind: 'push' | 'pull',
    targets: number[],
    ease: 'out' | 'linear' = 'out'
  ): Move | null => {
    for (const to of targets) {
      const m: Move = { type: kind, f0: moveStart, f1: moveEnd, to: round3(to), ease };
      if (fits([m])) return m;
    }
    return null;
  };

  const tryComposedList = (
    kind: 'push' | 'pull',
    targets: number[],
    arcDegs: number[],
    primaryEase: 'out' | 'linear' = 'out',
    requireArc = false
  ): Move[] | null => {
    for (const to of targets) {
      const primary: Move = { type: kind, f0: moveStart, f1: moveEnd, to: round3(to), ease: primaryEase };
      for (const d of arcDegs) {
        const arc: Move = { type: 'arc', f0: moveStart, f1: moveEnd, deg: round3(d), ease: 'linear' };
        if (fits([primary, arc])) return [primary, arc];
      }
      if (!requireArc && fits([primary])) return [primary];
    }
    return null;
  };

  if (type === 'arcL') {
    const m = tryArcList([-38, -30, -24, -18, -12, -8, 38, 30, 24, 18, 12, 8, -6, 6, -4, 4]);
    if (m) return [m];
    const inward = tryComposedList('push', [0.86, 0.78, 0.70, 0.92], [-22, -16, -10, 22, 16, 10], 'out');
    if (inward) return inward;
    const outward = tryComposedList('pull', [1.18, 1.28, 1.4], [-22, -16, -10, 22, 16, 10], 'out');
    return outward ?? [{ type: 'hold', f0: moveStart, f1: moveEnd }];
  }

  if (type === 'arcR') {
    const m = tryArcList([38, 30, 24, 18, 12, 8, -38, -30, -24, -18, -12, -8, 6, -6, 4, -4]);
    if (m) return [m];
    const inward = tryComposedList('push', [0.86, 0.78, 0.70, 0.92], [22, 16, 10, -22, -16, -10], 'out');
    if (inward) return inward;
    const outward = tryComposedList('pull', [1.18, 1.28, 1.4], [22, 16, 10, -22, -16, -10], 'out');
    return outward ?? [{ type: 'hold', f0: moveStart, f1: moveEnd }];
  }

  if (type === 'push') {
    const baseTargets = [0.62, 0.68, 0.74, 0.80, 0.86, 0.92];
    const landTargets = landScale > 1.0 ? [round3(1 / landScale)] : [];
    const allTargets = [...landTargets, ...baseTargets];
    const compWithArc = tryComposedList(
      'push',
      allTargets,
      [22, -22, 16, -16, 10, -10],
      'out',
      true
    );
    if (compWithArc) return compWithArc;
    const compPlain = tryComposedList('push', allTargets, [], 'out', false);
    if (compPlain) return compPlain;
    const altArc = tryArcList([30, -30, 24, -24, 18, -18, 12, -12, 8, -8, 6, -6]);
    if (altArc) return [altArc];
    const altPull = tryComposedList('pull', [1.4, 1.28, 1.18], [-22, 22, -16, 16, -10, 10], 'out');
    return altPull ?? [{ type: 'hold', f0: moveStart, f1: moveEnd }];
  }

  if (type === 'pull') {
    const baseTargets = [1.7, 1.55, 1.4, 1.28, 1.18];
    const landTargets = landScale < 1.0 ? [round3(1 / landScale)] : [];
    const allTargets = [...landTargets, ...baseTargets];
    const compWithArc = tryComposedList(
      'pull',
      allTargets,
      [-22, 22, -16, 16, -10, 10],
      'out',
      true
    );
    if (compWithArc) return compWithArc;
    const compPlain = tryComposedList('pull', allTargets, [], 'out', false);
    if (compPlain) return compPlain;
    const altArc = tryArcList([-30, 30, -24, 24, -18, 18, -12, 12, -8, 8, -6, 6]);
    if (altArc) return [altArc];
    const altPush = tryComposedList('push', [0.74, 0.80, 0.86, 0.92], [-22, 22, -16, 16, -10, 10], 'out');
    return altPush ?? [{ type: 'hold', f0: moveStart, f1: moveEnd }];
  }

  if (type === 'drift') {
    const comp = tryComposedList(
      'push',
      [0.86, 0.9, 0.94],
      [26, -26, 18, -18, 12, -12],
      'linear',
      true
    );
    if (comp) return comp;
    const pullComp = tryComposedList(
      'pull',
      [1.18, 1.12],
      [26, -26, 18, -18, 12, -12],
      'linear',
      true
    );
    if (pullComp) return pullComp;
    const altArc = tryArcList([26, -26, 18, -18, 12, -12, 8, -8]);
    return altArc ? [altArc] : [{ type: 'hold', f0: moveStart, f1: moveEnd }];
  }

  if (type === 'truckL' || type === 'truckR') {
    const sgn = type === 'truckL' ? -1 : 1;
    for (const mag of [0.9, 0.7, 0.5, 0.35, 0.2]) {
      const m: Move = { type: 'truck', f0: moveStart, f1: moveEnd, dx: round3(sgn * mag), ease: 'inOut' };
      if (fits([m])) return [m];
    }
    const flip = tryArcList([sgn * 18, sgn * 12, -sgn * 12, sgn * 8]);
    return flip ? [flip] : [{ type: 'hold', f0: moveStart, f1: moveEnd }];
  }

  if (type === 'craneUp' || type === 'craneDown') {
    const sgn = type === 'craneUp' ? 1 : -1;
    for (const mag of [0.8, 0.6, 0.45, 0.3, 0.2]) {
      const m: Move = { type: 'crane', f0: moveStart, f1: moveEnd, dy: round3(sgn * mag), ease: 'inOut' };
      if (fits([m])) return [m];
    }
    const altPush = tryScaleList(sgn > 0 ? 'pull' : 'push', sgn > 0 ? [1.2, 1.12] : [0.86, 0.92], 'out');
    return altPush ? [altPush] : [{ type: 'hold', f0: moveStart, f1: moveEnd }];
  }

  if (type === 'zoomIn') {
    for (const to of [0.78, 0.84, 0.88, 0.92]) {
      const m: Move = { type: 'zoom', f0: moveStart, f1: moveEnd, to, ease: 'inOut' };
      if (fits([m])) return [m];
    }
    return [{ type: 'hold', f0: moveStart, f1: moveEnd }];
  }

  if (type === 'zoomOut') {
    for (const to of [1.25, 1.18, 1.12, 1.06]) {
      const m: Move = { type: 'zoom', f0: moveStart, f1: moveEnd, to, ease: 'inOut' };
      if (fits([m])) return [m];
    }
    return [{ type: 'hold', f0: moveStart, f1: moveEnd }];
  }

  if (type === 'dutch') {
    const deg = side === 'left' ? -7 : side === 'right' ? 7 : 6;
    const rollMove: Move = { type: 'roll', f0: moveStart, f1: moveEnd, deg, ease: 'inOut' };
    const driftArc = tryArcList([side === 'left' ? 14 : -14, 10, -10]);
    if (driftArc && fits([rollMove, driftArc])) return [rollMove, driftArc];
    if (fits([rollMove])) return [rollMove];
    return [{ type: 'hold', f0: moveStart, f1: moveEnd }];
  }

  if (type === 'handheld') {
    const amp = framing === 'close' || framing === 'extreme' ? 0.02 : 0.015;
    for (const a of [amp, 0.012, 0.008, 0.005]) {
      const hh: Move = { type: 'handheld', f0: moveStart, f1: moveEnd, amp: a };
      if (fits([hh])) return [hh];
    }
    return [{ type: 'hold', f0: moveStart, f1: moveEnd }];
  }

  if (type === 'orbit') {
    const dir = side === 'left' ? -1 : 1;
    const m = tryArcList([
      dir * 70,
      dir * 56,
      dir * 44,
      dir * 34,
      dir * 26,
      dir * 18,
      dir * 12,
      -dir * 56,
      -dir * 44,
      -dir * 34,
      -dir * 24,
      -dir * 16,
      -dir * 10,
      6,
      -6,
    ]);
    if (m) return [m];
    const inward = tryComposedList('push', [0.85, 0.9], [dir * 22, -dir * 22, dir * 12], 'out');
    return inward ?? [{ type: 'hold', f0: moveStart, f1: moveEnd }];
  }

  if (type === 'punch') {
    for (const to of [0.7, 0.76, 0.82, 0.85]) {
      const m: Move = { type: 'punch', f0: moveStart, f1: moveEnd, to };
      if (fits([m])) return [m];
    }
    const altPush = tryScaleList('push', [0.8, 0.86, 0.92], 'out');
    return altPush ? [altPush] : [{ type: 'hold', f0: moveStart, f1: moveEnd }];
  }

  if (type === 'dollyZoom') {
    for (const k of [0.3, 0.24, 0.18, 0.15, -0.25, -0.18, -0.15]) {
      const m: Move = { type: 'dollyZoom', f0: moveStart, f1: moveEnd, k };
      if (fits([m])) return [m];
    }
    const altZoom = tryScaleList('push', [0.86, 0.92], 'out');
    return altZoom ? [altZoom] : [{ type: 'hold', f0: moveStart, f1: moveEnd }];
  }

  // 'shake': decaying shake amp 0.07 over 12 frames + linear arc (or pull/push fallback)
  const shakeEnd = Math.min(visibleEnd, moveStart + 12);
  const shakeMove: Move | null =
    shakeEnd > moveStart + 2
      ? { type: 'shake', f0: moveStart, f1: shakeEnd, amp: 0.07, axis: 'y' }
      : null;
  for (const d of [24, -24, 18, -18, 12, -12, 8, -8]) {
    const arc: Move = { type: 'arc', f0: moveStart, f1: moveEnd, deg: d, ease: 'linear' };
    const candidate = shakeMove ? [shakeMove, arc] : [arc];
    if (fits(candidate)) return candidate;
  }
  const altScale =
    tryScaleList('pull', [1.3, 1.2], 'out') ?? tryScaleList('push', [0.74, 0.82, 0.88], 'out');
  if (altScale) {
    const cand = shakeMove ? [shakeMove, altScale] : [altScale];
    if (fits(cand)) return cand;
    return [altScale];
  }
  return shakeMove ? [shakeMove] : [{ type: 'hold', f0: moveStart, f1: moveEnd }];
}

function actorInHorizontalCone(cam: CamFrame, actorPos: V3): boolean {
  const dx = actorPos[0] - cam.pos[0];
  const dz = actorPos[2] - cam.pos[2];
  const d = Math.hypot(dx, dz);
  if (d < 1.0 || d > 7.5) return false;

  const fx = cam.target[0] - cam.pos[0];
  const fz = cam.target[2] - cam.pos[2];
  const fl = Math.hypot(fx, fz);
  if (fl < 1e-5) return false;

  const dot = clamp((dx * fx + dz * fz) / (d * fl), -1, 1);
  const yaw = Math.acos(dot);

  const halfVFov = ((cam.fov || 46) * Math.PI) / 180 * 0.5;
  const halfHFov = Math.atan(Math.tan(halfVFov) * (9 / 16));
  return yaw <= 0.8 * halfHFov;
}

function anyActorInFrame(
  cam: CamFrame,
  spec: ShortSpec,
  actorPosAt: (id: string, f: number) => V3,
  frame: number
): boolean {
  for (const c of spec.cast) {
    if (actorInHorizontalCone(cam, actorPosAt(c.id, frame))) {
      return true;
    }
  }
  return false;
}

function pickNearestActorId(
  spec: ShortSpec,
  target: V3,
  actorPosAt: (id: string, f: number) => V3,
  frame: number
): string | null {
  let bestId: string | null = null;
  let bestDist = Infinity;
  for (const c of spec.cast) {
    const d = horizDist(actorPosAt(c.id, frame), target);
    if (d < bestDist) {
      bestDist = d;
      bestId = c.id;
    }
  }
  return bestId;
}

function resolveFocusPoint(
  focusId: string,
  spec: ShortSpec,
  actorIds: Set<string>,
  anchors: Record<string, { id: string; pos: V3; ground?: number }>,
  actorPosAt: (id: string, f: number) => V3,
  frame: number
): { focus: V3; focusAnchorId: string | null } {
  if (focusId === 'group') {
    let sx = 0;
    let sy = 0;
    let sz = 0;
    for (const c of spec.cast) {
      const p = actorPosAt(c.id, frame);
      sx += p[0];
      sy += p[1];
      sz += p[2];
    }
    const n = Math.max(1, spec.cast.length);
    return { focus: [sx / n, sy / n + 1.0, sz / n], focusAnchorId: null };
  }
  if (actorIds.has(focusId)) {
    const p = actorPosAt(focusId, frame);
    return { focus: [p[0], p[1] + 1.0, p[2]], focusAnchorId: null };
  }
  if (anchors[focusId]) {
    const a = anchors[focusId];
    return { focus: [a.pos[0], (a.ground ?? 0) + 0.9, a.pos[2]], focusAnchorId: focusId };
  }
  return { focus: [0, 1.0, 0], focusAnchorId: null };
}

export function buildCameraTrack(
  spec: ShortSpec,
  shotSpans: ShotFrameSpan[],
  layout?: ActorLayout
): DirectedCamera {
  const setDef = findSet(spec.setId);
  const anchors = setDef?.anchors ?? {};
  const box = getCameraLimits(spec.setId);
  const worldSolids = getWorldSolids(spec.setId);
  const resolvedLayout = layout ?? resolveActorLayout(spec, shotSpans);
  const actorPosAt = (actorId: string, frame: number): V3 =>
    resolvedLayout.posAt(actorId, frame);

  const actorIds = new Set(spec.cast.map((c) => c.id));
  const focusIssues: SpecIssue[] = [];

  const baseCams: CamFrame[] = [];
  const landScales: number[] = [];
  const midPositions: V3[] = [];
  const shotFocuses: V3[] = [];

  const buildShotBaseCam = (
    i: number,
    focusId: string,
    prevCam: CamFrame | null,
    override?: { side?: ShotSpec['side']; framing?: ShotSpec['framing'] }
  ): { cam: CamFrame; focus: V3; s0: number } => {
    const shot = spec.shots[i];
    const effSide = override?.side ?? shot.side;
    const effFraming = override?.framing ?? shot.framing;
    const span = shotSpans[i];
    const sampleF = i === 0 ? span.f0 : (span.f0 + span.f1) * 0.5;
    const { focus, focusAnchorId } = resolveFocusPoint(
      focusId,
      spec,
      actorIds,
      anchors,
      actorPosAt,
      sampleF
    );

    const nonFocusAnchors: V3[] = Object.values(anchors)
      .filter((a) => a.id !== focusAnchorId)
      .map((a) => a.pos);

    const baseAz = setBaseAzimuth(box, focus);
    const desiredAz = baseAz + SIDE_AZIMUTH_RAD[effSide];
    const preset = FRAMING_PRESETS[effFraming];

    let pos: V3;
    if (
      effFraming === 'ots' &&
      shot.from &&
      actorIds.has(shot.from) &&
      shot.from !== focusId
    ) {
      const fromPos = actorPosAt(shot.from, sampleF);
      const backDx = fromPos[0] - focus[0];
      const backDz = fromPos[2] - focus[2];
      const backLen = Math.hypot(backDx, backDz) || 1;
      const bx = backDx / backLen;
      const bz = backDz / backLen;
      // Perpendicular shoulder offset based on side
      const shoulderSide = effSide === 'left' ? -1 : 1;
      const px = -bz * shoulderSide;
      const pz = bx * shoulderSide;
      const rawOts: V3 = [
        fromPos[0] + bx * 0.9 + px * 0.45,
        preset.y * HEIGHT_FACTORS[shot.height],
        fromPos[2] + bz * 0.9 + pz * 0.45,
      ];
      const cleared = enforceMinMaxAndClearance(rawOts, focus, box, nonFocusAnchors);
      const margined = clampInsideWithMargin(cleared, box);
      pos = horizDist(margined, focus) >= box.minDist ? margined : cleared;
    } else {
      pos = positionForShotAngle(
        focus,
        effFraming,
        shot.height,
        desiredAz,
        box,
        nonFocusAnchors
      );
    }

    const landed = landOnPresetBase(
      { pos, target: focus, fov: preset.fov, roll: 0 },
      shot.move,
      box
    );
    pos = landed.cam.pos;
    let chosenS0 = landed.s0;

    if (prevCam) {
      const candidate: CamFrame = { pos, target: focus, fov: preset.fov, roll: 0 };
      if (
        dist3(prevCam.pos, candidate.pos) <= 3.05 &&
        viewAngDeg(prevCam, candidate) <= 20.5
      ) {
        for (const offsetDeg of [28, -28, 42, -42, 60, -60]) {
          const altAz = desiredAz + (offsetDeg * Math.PI) / 180;
          const altPresetPos = positionForShotAngle(
            focus,
            shot.framing,
            shot.height,
            altAz,
            box,
            nonFocusAnchors
          );
          const altLanded = landOnPresetBase(
            { pos: altPresetPos, target: focus, fov: preset.fov, roll: 0 },
            shot.move,
            box
          );
          const altCam: CamFrame = {
            pos: altLanded.cam.pos,
            target: focus,
            fov: preset.fov,
            roll: 0,
          };
          if (
            dist3(prevCam.pos, altCam.pos) > 3.05 ||
            viewAngDeg(prevCam, altCam) > 20.5
          ) {
            pos = altLanded.cam.pos;
            chosenS0 = altLanded.s0;
            break;
          }
        }
      }
    }

    const cam = roundCam({ pos, target: focus, fov: preset.fov, roll: 0 });
    return { cam, focus, s0: chosenS0 };
  };

  for (let i = 0; i < spec.shots.length; i++) {
    const shot = spec.shots[i];
    const span = shotSpans[i];
    const sampleF = i === 0 ? span.f0 : (span.f0 + span.f1) * 0.5;
    let effectiveFocusId = shot.focus;

    // Defect C guard: if focus is an anchor and no actor is within 2.0m (XZ), retarget to speaker/actor
    if (
      effectiveFocusId !== 'group' &&
      !actorIds.has(effectiveFocusId) &&
      anchors[effectiveFocusId]
    ) {
      const aPos = anchors[effectiveFocusId].pos;
      const hasNearby = spec.cast.some((c) => horizDist(actorPosAt(c.id, sampleF), aPos) <= EMPTY_ANCHOR_RADIUS_M);
      if (!hasNearby) {
        const replacement =
          shot.line?.actor ??
          shot.acts[0]?.actor ??
          pickNearestActorId(spec, aPos, actorPosAt, sampleF) ??
          'group';
        effectiveFocusId = replacement;
        focusIssues.push({
          code: 'FOCUS_NO_ACTOR',
          severity: 'fixed',
          path: `shots[${i}].focus`,
          message: `Anchor "${shot.focus}" had no actor within ${EMPTY_ANCHOR_RADIUS_M} m; focused "${replacement}" instead.`,
        });
      }
    }

    const built = buildShotBaseCam(i, effectiveFocusId, i > 0 ? baseCams[i - 1] : null);
    baseCams.push(built.cam);
    landScales.push(built.s0);
    shotFocuses.push(built.focus);
    midPositions.push([...built.cam.pos]);
  }

  const moves: Move[] = [];
  const cuts: number[] = [];
  const sweeps: { f0: number; f1: number }[] = [];
  let prevEndCam: CamFrame | null = null;
  const effectiveFocusIds: string[] = [];

  for (let i = 0; i < spec.shots.length; i++) {
    const shot = spec.shots[i];
    const span = shotSpans[i];
    const sampleF = i === 0 ? span.f0 : (span.f0 + span.f1) * 0.5;
    let effectiveFocusId = shot.focus;

    // Defect C guard: if focus is an anchor and no actor is within 2.0m (XZ), retarget to speaker/actor
    if (
      effectiveFocusId !== 'group' &&
      !actorIds.has(effectiveFocusId) &&
      anchors[effectiveFocusId]
    ) {
      const aPos = anchors[effectiveFocusId].pos;
      const hasNearby = spec.cast.some(
        (c) => horizDist(actorPosAt(c.id, sampleF), aPos) <= EMPTY_ANCHOR_RADIUS_M
      );
      if (!hasNearby) {
        const replacement =
          shot.line?.actor ??
          shot.acts[0]?.actor ??
          pickNearestActorId(spec, aPos, actorPosAt, sampleF) ??
          'group';
        effectiveFocusId = replacement;
        focusIssues.push({
          code: 'FOCUS_NO_ACTOR',
          severity: 'fixed',
          path: `shots[${i}].focus`,
          message: `Anchor "${shot.focus}" had no actor within ${EMPTY_ANCHOR_RADIUS_M} m; focused "${replacement}" instead.`,
        });
      }
    }
    effectiveFocusIds.push(effectiveFocusId);
  }

  for (let i = 0; i < spec.shots.length; i++) {
    const shot = spec.shots[i];
    const span = shotSpans[i];
    const hasNextWhip =
      i + 1 < spec.shots.length &&
      spec.shots[i + 1].transition === 'whip' &&
      span.f1 - span.f0 >= 14;

    // No padTail: directed move spans exactly the visible shot window
    const moveStart = i === 0 ? -4 : span.f0;
    const visibleEnd = hasNextWhip ? span.f1 - 9 : Math.max(span.f0, span.f1 - 1);
    const moveEnd = hasNextWhip
      ? Math.max(span.f0 + 2, span.f1 - 9)
      : Math.max(span.f0 + 1, span.f1 - 1);

    // Ensure cut distinction against the PREVIOUS SHOT'S ACTUAL END FRAME (prevEndCam)
    let shotCam = baseCams[i];
    let shotS0 = landScales[i];
    let shotFocus = shotFocuses[i];
    if (prevEndCam) {
      if (
        dist3(prevEndCam.pos, shotCam.pos) <= 3.05 &&
        viewAngDeg(prevEndCam, shotCam) <= 20.5
      ) {
        const rebuiltCut = buildShotBaseCam(i, effectiveFocusIds[i], prevEndCam);
        shotCam = rebuiltCut.cam;
        shotS0 = rebuiltCut.s0;
        shotFocus = rebuiltCut.focus;
        baseCams[i] = shotCam;
        landScales[i] = shotS0;
        shotFocuses[i] = shotFocus;
        midPositions[i] = [...shotCam.pos];
      }
    }

    const directMovesFor = (cam: CamFrame, s0: number): Move[] =>
      visibleEnd > span.f0
        ? clampMoveToBox(
            cam,
            shot.move,
            moveStart,
            moveEnd,
            visibleEnd,
            box,
            s0,
            shot.side,
            shot.framing
          )
        : [];

    let shotMoves = directMovesFor(shotCam, shotS0);

    // Post-direct view-cone check at 25%, 60%, 95% (plus frame 0 strictly for shot 0)
    const sampleFrames = (
      i === 0
        ? [
            span.f0,
            span.f0 + Math.round(0.25 * (span.f1 - span.f0)),
            span.f0 + Math.round(0.6 * (span.f1 - span.f0)),
            Math.min(span.f1 - 1, span.f0 + Math.round(0.95 * (span.f1 - span.f0))),
          ]
        : [
            span.f0 + Math.round(0.25 * (span.f1 - span.f0)),
            span.f0 + Math.round(0.6 * (span.f1 - span.f0)),
            Math.min(span.f1 - 1, span.f0 + Math.round(0.95 * (span.f1 - span.f0))),
          ]
    ).map((f) => Math.max(span.f0, Math.min(span.f1 - 1, f)));

    const checkSamplesVisible = (cam: CamFrame, ms: Move[]): boolean => {
      const sim: CameraTrack = { base: cam, moves: ms };
      for (const sf of sampleFrames) {
        if (!anyActorInFrame(evalTrack(sim, sf), spec, actorPosAt, sf)) {
          return false;
        }
      }
      return true;
    };

    if (!checkSamplesVisible(shotCam, shotMoves)) {
      const fallbackFocusId = shot.line?.actor ?? 'group';
      const rebuilt = buildShotBaseCam(i, fallbackFocusId, prevEndCam);
      shotCam = rebuilt.cam;
      shotS0 = rebuilt.s0;
      shotFocus = rebuilt.focus;
      shotMoves = directMovesFor(shotCam, shotS0);
      baseCams[i] = shotCam;
      shotFocuses[i] = shotFocus;
      midPositions[i] = [...shotCam.pos];

      if (!checkSamplesVisible(shotCam, shotMoves)) {
        focusIssues.push({
          code: 'NO_ACTOR_IN_FRAME',
          severity: 'warning',
          path: `shots[${i}]`,
          message: `No actor stayed inside the horizontal frame cone across shot ${i}.`,
          hint: 'Use "wide" framing, focus on the speaking actor, or keep actors closer together.',
        });
      }
    }

    // World-only solid collision & sightline guard (builtin sets stay byte-identical)
    if (worldSolids && worldSolids.length > 0) {
      let usedSide: ShotSpec['side'] = shot.side;
      let usedFraming: ShotSpec['framing'] = shot.framing;
      let solidFixed = false;

      const pushedStart = pushOutOfSolids(shotCam.pos, worldSolids, box, 0.2);
      if (pushedStart.pushed) {
        shotCam = roundCam({ ...shotCam, pos: pushedStart.pos });
        solidFixed = true;
      }

      if (isViewBlocked(shotCam.pos, shotFocus, worldSolids, 0.3)) {
        const oppSide: ShotSpec['side'] =
          shot.side === 'left' ? 'right' : shot.side === 'right' ? 'left' : 'left';
        const tries: Array<{ side: ShotSpec['side']; framing: ShotSpec['framing'] }> = [
          { side: oppSide, framing: shot.framing },
          ...(shot.side === 'center' ? [{ side: 'right' as const, framing: shot.framing }] : []),
          { side: shot.side, framing: 'medium' },
          { side: oppSide, framing: 'medium' },
        ];
        let unblocked = false;
        for (const t of tries) {
          const alt = buildShotBaseCam(i, effectiveFocusIds[i], prevEndCam, t);
          const altPos = pushOutOfSolids(alt.cam.pos, worldSolids, box, 0.2).pos;
          if (!isViewBlocked(altPos, alt.focus, worldSolids, 0.3)) {
            shotCam = roundCam({ ...alt.cam, pos: altPos });
            shotS0 = alt.s0;
            shotFocus = alt.focus;
            usedSide = t.side;
            usedFraming = t.framing;
            unblocked = true;
            break;
          }
        }
        if (!unblocked) {
          focusIssues.push({
            code: 'VIEW_BLOCKED',
            severity: 'fixed',
            path: `shots[${i}]`,
            message: `Sightline on shot ${i} remained partially obstructed by a world solid.`,
          });
        }
      }

      const movesFor = (cam: CamFrame, s0: number, mv: ShotSpec['move']): Move[] =>
        visibleEnd > span.f0
          ? clampMoveToBox(cam, mv, moveStart, moveEnd, visibleEnd, box, s0, usedSide, usedFraming)
          : [];

      shotMoves = movesFor(shotCam, shotS0, shot.move);

      const isSolidFree = (cam: CamFrame, ms: Move[]): boolean => {
        const sim: CameraTrack = { base: cam, moves: ms };
        for (let f = span.f0; f <= visibleEnd; f += 5) {
          const p = evalTrack(sim, f).pos;
          if (worldSolids.some((s) => pointInSolid(p, s, 0.05))) return false;
        }
        if (visibleEnd > span.f0) {
          const endP = evalTrack(sim, visibleEnd).pos;
          if (worldSolids.some((s) => pointInSolid(endP, s, 0.05))) return false;
        }
        return true;
      };

      if (!isSolidFree(shotCam, shotMoves)) {
        const driftMoves = movesFor(shotCam, shotS0, 'drift');
        if (isSolidFree(shotCam, driftMoves)) {
          shotMoves = driftMoves;
        } else {
          shotMoves = [];
        }
        solidFixed = true;
      }

      if (solidFixed) {
        focusIssues.push({
          code: 'CAMERA_SOLID',
          severity: 'fixed',
          path: `shots[${i}]`,
          message: `Adjusted shot ${i} camera to stay clear of world solids.`,
        });
      }

      baseCams[i] = shotCam;
      shotFocuses[i] = shotFocus;
      midPositions[i] = [...shotCam.pos];
    }

    if (i > 0) {
      cuts.push(span.f0);
      moves.push({ type: 'cut', f0: span.f0, cam: shotCam });
    }

    for (const m of shotMoves) {
      moves.push(m);
    }

    const endSimMoves: Move[] = [...shotMoves];
    if (hasNextWhip) {
      const wf0 = span.f1 - 9;
      const wf1 = span.f1 - 1;
      const nextFocus = shotFocuses[i + 1];
      const curCam = shotCam;
      const dCur = Math.atan2(
        curCam.target[0] - curCam.pos[0],
        curCam.target[2] - curCam.pos[2]
      );
      const dNext = Math.atan2(
        nextFocus[0] - curCam.pos[0],
        nextFocus[2] - curCam.pos[2]
      );
      const delta = Math.atan2(Math.sin(dNext - dCur), Math.cos(dNext - dCur));
      const deg = delta >= 0 ? 25 : -25;
      const whipMove: Move = { type: 'whip', f0: wf0, f1: wf1, deg, ease: 'linear' };
      moves.push(whipMove);
      endSimMoves.push(whipMove);
      sweeps.push({ f0: wf0, f1: wf1 });
    }

    prevEndCam = evalTrack({ base: shotCam, moves: endSimMoves }, Math.max(span.f0, span.f1 - 1));
  }

  return {
    track: {
      base: baseCams[0] ?? { pos: [0, 1.55, 3.8], target: [0, 1, 0], fov: 46, roll: 0 },
      moves,
    },
    cuts,
    sweeps,
    midPositions,
    shotSpans,
    focusIssues,
  };
}
