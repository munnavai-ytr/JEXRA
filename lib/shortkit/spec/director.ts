import { evalTrack, type CameraTrack, type Move } from '../engine/camera/moves';
import { SETS } from '../engine/sets/registry';
import type { CamFrame, V3 } from '../engine/types';
import { getCameraLimits, isPointInCameraBox, type SetCameraLimits } from './limits';
import type { ActSpec, ShortSpec, ShotSpec } from './schema';

export interface ShotFrameSpan {
  index: number;
  f0: number;
  f1: number; // exclusive end for this shot (next shot f0 or totalFrames)
}

export interface DirectedCamera {
  track: CameraTrack;
  cuts: number[];
  sweeps: { f0: number; f1: number }[];
  midPositions: V3[];
  shotSpans: ShotFrameSpan[];
}

const FRAMING_PRESETS: Record<
  ShotSpec['framing'],
  { dist: number; y: number; fov: number }
> = {
  wide: { dist: 5.4, y: 1.9, fov: 50 },
  medium: { dist: 3.8, y: 1.55, fov: 46 },
  close: { dist: 2.5, y: 1.3, fov: 42 },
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

interface WalkSegment {
  actor: string;
  f0: number;
  f1: number;
  from: V3;
  to: V3;
}

export function buildActorPositionLookup(
  spec: ShortSpec,
  shotSpans: ShotFrameSpan[]
): (actorId: string, frame: number) => V3 {
  const setDef = SETS[spec.setId];
  const anchors = setDef?.anchors ?? {};
  const initial = new Map<string, V3>();
  const walks = new Map<string, WalkSegment[]>();

  for (const c of spec.cast) {
    const a = anchors[c.start];
    initial.set(c.id, a ? [...a.pos] : [0, 0, 0]);
    walks.set(c.id, []);
  }

  const runningPos = new Map<string, V3>();
  for (const [id, p] of initial.entries()) {
    runningPos.set(id, [...p]);
  }

  for (let i = 0; i < spec.shots.length; i++) {
    const shot = spec.shots[i];
    const span = shotSpans[i];
    const len = Math.max(1, span.f1 - span.f0);
    for (const act of shot.acts as ActSpec[]) {
      if (act.do === 'walk' && act.to && anchors[act.to]) {
        const at = act.at ?? 0;
        const wSpan = act.span ?? 0.9;
        const f0 = span.f0 + Math.round(at * len);
        const f1 = Math.max(f0 + 1, span.f0 + Math.round(Math.min(1, at + wSpan) * len));
        const from = runningPos.get(act.actor) ?? [0, 0, 0];
        const to: V3 = [...anchors[act.to].pos];
        walks.get(act.actor)?.push({ actor: act.actor, f0, f1, from: [...from], to });
        runningPos.set(act.actor, [...to]);
      }
    }
  }

  return (actorId: string, frame: number): V3 => {
    let pos = [...(initial.get(actorId) ?? [0, 0, 0])] as V3;
    const list = walks.get(actorId) ?? [];
    for (const w of list) {
      if (frame < w.f0) break;
      if (frame >= w.f1) {
        pos = [...w.to];
      } else {
        const u = clamp((frame - w.f0) / Math.max(1, w.f1 - w.f0), 0, 1);
        pos = [
          w.from[0] + (w.to[0] - w.from[0]) * u,
          w.from[1] + (w.to[1] - w.from[1]) * u,
          w.from[2] + (w.to[2] - w.from[2]) * u,
        ];
      }
    }
    return pos;
  };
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
 * Evaluates a candidate list of moves on `cam` over `[fStart, fEnd]` (the visible shot span)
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
  const step = Math.max(1, Math.floor((fEnd - fStart) / 10));
  for (let f = fStart; f <= fEnd; f += step) {
    const c = evalTrack(simTrack, f);
    if (!isPointInCameraBox(c.pos, box, 1e-3)) return false;
    if (horizDist(c.pos, c.target) < box.minDist - 0.05) return false;
    if (dist3(c.pos, c.target) > box.maxDist + 0.05) return false;
  }
  const last = evalTrack(simTrack, fEnd);
  if (!isPointInCameraBox(last.pos, box, 1e-3)) return false;
  if (horizDist(last.pos, last.target) < box.minDist - 0.05) return false;
  if (dist3(last.pos, last.target) > box.maxDist + 0.05) return false;
  return true;
}

function clampMoveToBox(
  cam: CamFrame,
  type: ShotSpec['move'],
  moveStart: number,
  moveEnd: number,
  visibleEnd: number,
  box: SetCameraLimits
): Move[] {
  const fits = (ms: Move[]) => movesStayInBox(cam, ms, moveStart, visibleEnd, box);

  const tryArcList = (degs: number[]): Move | null => {
    for (const d of degs) {
      const m: Move = { type: 'arc', f0: moveStart, f1: moveEnd, deg: round3(d) };
      if (fits([m])) return m;
    }
    return null;
  };

  const tryScaleList = (kind: 'push' | 'pull', targets: number[]): Move | null => {
    for (const to of targets) {
      const m: Move = { type: kind, f0: moveStart, f1: moveEnd, to: round3(to) };
      if (fits([m])) return m;
    }
    return null;
  };

  const tryComposed = (primary: Move | null, secondaryDegs: number[]): Move[] | null => {
    if (!primary) return null;
    for (const d of secondaryDegs) {
      const arc: Move = { type: 'arc', f0: moveStart, f1: moveEnd, deg: round3(d) };
      if (fits([primary, arc])) return [primary, arc];
    }
    if (fits([primary])) return [primary];
    return null;
  };

  if (type === 'arcL') {
    const m = tryArcList([-24, -18, -12, -8, 24, 18, 12, 8]);
    return m ? [m] : [{ type: 'hold', f0: moveStart, f1: moveEnd }];
  }

  if (type === 'arcR') {
    const m = tryArcList([24, 18, 12, 8, -24, -18, -12, -8]);
    return m ? [m] : [{ type: 'hold', f0: moveStart, f1: moveEnd }];
  }

  if (type === 'push') {
    const p = tryScaleList('push', [0.85, 0.88, 0.91, 0.94]);
    const comp = tryComposed(p, [12, -12, 8, -8]);
    if (comp) return comp;
    const altArc = tryArcList([16, -16, 12, -12, 8, -8]);
    if (altArc) return [altArc];
    const altPull = tryScaleList('pull', [1.22, 1.16]);
    const pullComp = tryComposed(altPull, [-12, 12, -8, 8]);
    return pullComp ?? [{ type: 'hold', f0: moveStart, f1: moveEnd }];
  }

  if (type === 'pull') {
    const p = tryScaleList('pull', [1.25, 1.2, 1.14, 1.08]);
    const comp = tryComposed(p, [-12, 12, -8, 8]);
    if (comp) return comp;
    const altArc = tryArcList([-18, 18, -14, 14, -10, 10]);
    if (altArc) return [altArc];
    const altPush = tryScaleList('push', [0.78, 0.84, 0.88]);
    const pushComp = tryComposed(altPush, [-12, 12, -8, 8]);
    return pushComp ?? [{ type: 'hold', f0: moveStart, f1: moveEnd }];
  }

  if (type === 'drift') {
    const p = tryScaleList('push', [0.92, 0.95]);
    const comp = tryComposed(p, [14, -14, 10, -10]);
    if (comp) return comp;
    const altArc = tryArcList([16, -16, 10, -10]);
    return altArc ? [altArc] : [{ type: 'hold', f0: moveStart, f1: moveEnd }];
  }

  // 'shake': 10-frame decay shake + gentle arc/push/pull
  const shakeEnd = Math.min(visibleEnd, moveStart + 10);
  const shakeMove: Move | null =
    shakeEnd > moveStart + 2
      ? { type: 'shake', f0: moveStart, f1: shakeEnd, amp: 0.05, axis: 'y' }
      : null;
  for (const d of [14, -14, 9, -9, 6, -6]) {
    const arc: Move = { type: 'arc', f0: moveStart, f1: moveEnd, deg: d };
    const candidate = shakeMove ? [shakeMove, arc] : [arc];
    if (fits(candidate)) return candidate;
  }
  const altScale =
    tryScaleList('pull', [1.14, 1.09]) ?? tryScaleList('push', [0.86, 0.91]);
  if (altScale) {
    const cand = shakeMove ? [shakeMove, altScale] : [altScale];
    if (fits(cand)) return cand;
    return [altScale];
  }
  return shakeMove ? [shakeMove] : [{ type: 'hold', f0: moveStart, f1: moveEnd }];
}

export function buildCameraTrack(
  spec: ShortSpec,
  shotSpans: ShotFrameSpan[]
): DirectedCamera {
  const setDef = SETS[spec.setId];
  const anchors = setDef?.anchors ?? {};
  const box = getCameraLimits(spec.setId);
  const actorPosAt = buildActorPositionLookup(spec, shotSpans);

  const actorIds = new Set(spec.cast.map((c) => c.id));

  const baseCams: CamFrame[] = [];
  const midPositions: V3[] = [];
  const shotFocuses: V3[] = [];

  for (let i = 0; i < spec.shots.length; i++) {
    const shot = spec.shots[i];
    const span = shotSpans[i];
    const midF = (span.f0 + span.f1) * 0.5;

    let focus: V3 = [0, 1.0, 0];
    let focusAnchorId: string | null = null;

    if (shot.focus === 'group') {
      let sx = 0;
      let sy = 0;
      let sz = 0;
      for (const c of spec.cast) {
        const p = actorPosAt(c.id, midF);
        sx += p[0];
        sy += p[1];
        sz += p[2];
      }
      const n = Math.max(1, spec.cast.length);
      focus = [sx / n, sy / n + 1.0, sz / n];
    } else if (actorIds.has(shot.focus)) {
      const p = actorPosAt(shot.focus, midF);
      focus = [p[0], p[1] + 1.0, p[2]];
    } else if (anchors[shot.focus]) {
      const a = anchors[shot.focus];
      focus = [a.pos[0], (a.ground ?? 0) + 0.9, a.pos[2]];
      focusAnchorId = shot.focus;
    }

    const nonFocusAnchors: V3[] = Object.values(anchors)
      .filter((a) => a.id !== focusAnchorId)
      .map((a) => a.pos);

    const baseAz = setBaseAzimuth(box, focus);
    const desiredAz = baseAz + SIDE_AZIMUTH_RAD[shot.side];
    const preset = FRAMING_PRESETS[shot.framing];

    let pos = positionForShotAngle(
      focus,
      shot.framing,
      shot.height,
      desiredAz,
      box,
      nonFocusAnchors
    );

    if (i > 0) {
      const prevCam = baseCams[i - 1];
      const candidate: CamFrame = { pos, target: focus, fov: preset.fov, roll: 0 };
      if (
        dist3(prevCam.pos, candidate.pos) <= 3.05 &&
        viewAngDeg(prevCam, candidate) <= 20.5
      ) {
        for (const offsetDeg of [28, -28, 42, -42, 60, -60]) {
          const altAz = desiredAz + (offsetDeg * Math.PI) / 180;
          const altPos = positionForShotAngle(
            focus,
            shot.framing,
            shot.height,
            altAz,
            box,
            nonFocusAnchors
          );
          const altCam: CamFrame = { pos: altPos, target: focus, fov: preset.fov, roll: 0 };
          if (
            dist3(prevCam.pos, altCam.pos) > 3.05 ||
            viewAngDeg(prevCam, altCam) > 20.5
          ) {
            pos = altPos;
            break;
          }
        }
      }
    }

    const cam = roundCam({
      pos,
      target: focus,
      fov: preset.fov,
      roll: 0,
    });

    baseCams.push(cam);
    shotFocuses.push(focus);
    midPositions.push([...cam.pos]);
  }

  const moves: Move[] = [];
  const cuts: number[] = [];
  const sweeps: { f0: number; f1: number }[] = [];

  for (let i = 0; i < spec.shots.length; i++) {
    const shot = spec.shots[i];
    const span = shotSpans[i];
    const shotLen = Math.max(1, span.f1 - span.f0);
    const hasNextWhip =
      i + 1 < spec.shots.length &&
      spec.shots[i + 1].transition === 'whip' &&
      span.f1 - span.f0 >= 14;

    if (i > 0) {
      cuts.push(span.f0);
      moves.push({ type: 'cut', f0: span.f0, cam: baseCams[i] });
    }

    // Small lead-in on shot 0 avoids dead frames at f=0..4; tail extension avoids cut plateaus.
    const moveStart = i === 0 ? -4 : span.f0;
    const padTail = hasNextWhip ? 0 : Math.max(6, Math.round(shotLen * 0.2));
    const visibleEnd = hasNextWhip ? span.f1 - 9 : span.f1 - 1;
    const moveEnd = hasNextWhip
      ? Math.max(span.f0 + 2, span.f1 - 9)
      : span.f1 + padTail;

    if (visibleEnd > span.f0) {
      const shotMoves = clampMoveToBox(
        baseCams[i],
        shot.move,
        moveStart,
        moveEnd,
        visibleEnd,
        box
      );
      for (const m of shotMoves) {
        moves.push(m);
      }
    }

    if (hasNextWhip) {
      const wf0 = span.f1 - 9;
      const wf1 = span.f1 - 1;
      const nextFocus = shotFocuses[i + 1];
      const curCam = baseCams[i];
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
      moves.push({ type: 'whip', f0: wf0, f1: wf1, deg });
      sweeps.push({ f0: wf0, f1: wf1 });
    }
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
  };
}
