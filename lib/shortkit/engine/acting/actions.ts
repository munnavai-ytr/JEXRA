import {
  DIM,
  local,
  type Face,
  type Foot,
  type Pose3,
  type V3,
} from '../../kit/character/skeleton';
import {
  STEP_F,
  blinkAt,
  clamp,
  faceChange,
  mix,
  mix3,
  ramp,
  stepWalk,
  talk,
} from '../../kit/character/motion';
import type { WordCue } from '../types';
import { applyClip, sampleClip, type AnimClipDef } from '../../library/animations/clip';
import { getAnimClip } from '../../library/animations/registry';

export type Action =
  | { type: 'stand'; f0: number; f1: number; at: V3; face?: number }
  | {
      type: 'walk';
      f0: number;
      f1: number;
      from: V3;
      to: V3;
      steps?: number;
      width?: number;
    }
  | { type: 'turn'; f0: number; f1: number; toFace: number }
  | { type: 'look'; f0: number; f1: number; at: V3; amount?: number }
  | { type: 'point'; f0: number; f1: number; at: V3; side?: 'R' | 'L' }
  | { type: 'wave'; f0: number; f1: number; side?: 'R' | 'L' }
  | { type: 'nod'; f0: number; f1: number; cycles?: number }
  | { type: 'shakeHead'; f0: number; f1: number; cycles?: number }
  | { type: 'sit'; f0: number; f1: number; seat: V3; face?: number; seatHeight?: number }
  | { type: 'carry'; f0: number; f1: number; side?: 'R' | 'L' }
  | { type: 'idle'; f0: number; f1: number }
  | { type: 'blink'; f0: number; f1?: number }
  | { type: 'talk'; f0: number; f1: number; words: WordCue[] }
  | { type: 'face'; f0: number; f1: number; to: Face }
  | {
      type: 'clip';
      f0: number;
      f1: number;
      id: string;
      loop?: boolean;
      speed?: number;
      from?: V3;
      to?: V3;
      at?: V3;
      face?: number;
    };

export interface ActorTrack {
  id: string;
  castId: string;
  baseFace: Face;
  defaultAt: V3; // metres in stage space
  /** Default yaw in rad. Omit to aim smoothly toward `camMid` (keeps face readable). */
  defaultTurn?: number;
  /** Optional offset added when facing `camMid` (rad). */
  camMidBias?: number;
  dScale?: number;
  phaseSeed?: number;
  actions: Action[];
  /** Optional library props held by this actor over frame intervals [f0, f1). */
  held?: { f0: number; f1: number; prop: string; hand: 'R' | 'L' | 'both'; scale?: number }[];
}

const ANKLE_D = 0.034;
const FREE_TOE = 0.45;
const FREE_TOE_LIFT = DIM.foot * Math.sin(FREE_TOE);

function towardsXZ(from: [number, number], to: [number, number]): number {
  const dx = to[0] - from[0];
  const dz = to[1] - from[1];
  if (Math.hypot(dx, dz) < 1e-5) return 0;
  return Math.atan2(dx, dz);
}

function wrapRad(a: number): number {
  return Math.atan2(Math.sin(a), Math.cos(a));
}

function mixAngle(a: number, b: number, t: number): number {
  return a + wrapRad(b - a) * clamp(t);
}

function hashSeed(id: string): number {
  let h = 17;
  for (let i = 0; i < id.length; i++) h = (h * 31 + id.charCodeAt(i)) % 997;
  return h * 0.37;
}

/** Envelope with quick anticipation/settle inside [f0, f1]. */
function beatEnvelope(F: number, f0: number, f1: number, pad = 6): number {
  if (F <= f0 || F >= f1) return 0;
  const span = Math.max(2, f1 - f0);
  const edge = Math.min(pad, span * 0.3);
  return ramp(F, f0, f0 + edge) * (1 - ramp(F, f1 - edge, f1));
}

export function actionEnd(track: ActorTrack): number {
  let end = 0;
  for (const a of track.actions) {
    const f1 = a.type === 'blink' ? (a.f1 ?? a.f0 + 4) : a.f1;
    if (f1 > end) end = f1;
  }
  return end;
}

/** Pure function: surface y in character D units under the actor at frame F. */
export function actorGroundD(track: ActorTrack, F: number): number {
  const f = Number.isFinite(F) ? F : 0;
  const dScale = track.dScale ?? 0.5;
  let groundM = track.defaultAt[1];
  const sorted = [...track.actions].sort((a, b) => a.f0 - b.f0);
  for (const act of sorted) {
    if (act.type === 'stand' && f >= act.f0) {
      groundM = act.at[1];
    } else if (act.type === 'walk') {
      if (f >= act.f0 && f <= act.f1) {
        const u = clamp((f - act.f0) / Math.max(1, act.f1 - act.f0));
        groundM = mix(act.from[1], act.to[1], u);
      } else if (f > act.f1) {
        groundM = act.to[1];
      }
    } else if (act.type === 'sit' && f >= act.f0) {
      groundM = act.seat[1];
    } else if (act.type === 'clip') {
      if (act.from && act.to) {
        if (f >= act.f0 && f <= act.f1) {
          const u = clamp((f - act.f0) / Math.max(1, act.f1 - act.f0));
          groundM = mix(act.from[1], act.to[1], u);
        } else if (f > act.f1) {
          groundM = act.to[1];
        }
      } else if (act.at && f >= act.f0) {
        groundM = act.at[1];
      }
    }
  }
  return groundM / dScale;
}

function computeWalkAt(
  action: Extract<Action, { type: 'walk' }>,
  F: number,
  dScale: number
) {
  const m2d = (m: number) => m / dScale;
  const fromD: [number, number] = [m2d(action.from[0]), m2d(action.from[2])];
  const toD: [number, number] = [m2d(action.to[0]), m2d(action.to[2])];
  const distD = Math.hypot(toD[0] - fromD[0], toD[1] - fromD[1]);
  const heading = towardsXZ(fromD, toD);
  const steps = action.steps ?? Math.max(2, Math.round(distD / 1.05) + 1);
  const closeD = 0.06;
  // stepWalk puts hips & midpoint of final feet at origin + u * ((steps - 1) * L + closeD / 2)
  const L =
    distD < 1e-4
      ? 0.01
      : Math.max(0.01, (distD - closeD * 0.5) / Math.max(1, steps - 1));
  const totalWalkF = steps * STEP_F;
  const span = Math.max(1, action.f1 - action.f0);
  const u = clamp((F - action.f0) / span);
  const fWalk = u * totalWalkF;

  const w = stepWalk(
    {
      f0: 0,
      origin: fromD,
      heading,
      L,
      width: action.width ?? 0.17,
      steps,
      height: 1.21,
      drop: 0.11,
      close: closeD,
      splay: 0.32,
    },
    fWalk
  );

  const groundM = mix(action.from[1], action.to[1], u);
  const groundD = m2d(groundM);
  const footR: Foot = {
    p: [w.footR.p[0], w.footR.p[1] + groundD, w.footR.p[2]],
    heading: w.footR.heading,
    toe: w.footR.toe,
  };
  const footL: Foot = {
    p: [w.footL.p[0], w.footL.p[1] + groundD, w.footL.p[2]],
    heading: w.footL.heading,
    toe: w.footL.toe,
  };
  const hips: V3 = [w.hips[0], w.hips[1] + groundD, w.hips[2]];

  return {
    hips,
    footR,
    footL,
    heading,
    env: w.env,
    forwardR: w.forwardR,
    groundM,
  };
}

/**
 * Pure function of frame `F`: computes an actor's full `Pose3` in `chars`-local `D` units.
 * Uses fixed `camMid` (in metres) so characters maintain readable facing without camera-spin artifacts.
 * Includes continuous alive micro-motion on every frame so no pose freezes across >12 frames.
 */
export function actorPose(track: ActorTrack, F: number, camMid: V3): Pose3 {
  const f = Number.isFinite(F) ? F : 0;
  const dScale = track.dScale ?? 0.5;
  const m2d = (m: number) => m / dScale;
  const seed = track.phaseSeed ?? hashSeed(track.id);

  // Determine spatial position & base orientation sequentially from actions up to F
  let posM: V3 = [...track.defaultAt];
  let baseTurn =
    track.defaultTurn ??
    towardsXZ([posM[0], posM[2]], [camMid[0], camMid[2]]) +
      (track.camMidBias ?? 0);

  const sorted = [...track.actions].sort((a, b) => a.f0 - b.f0);

  let activeWalk: ReturnType<typeof computeWalkAt> | null = null;
  let activeSit: Extract<Action, { type: 'sit' }> | null = null;
  let activeClip: {
    act: Extract<Action, { type: 'clip' }>;
    def: AnimClipDef;
    heldAtEnd: boolean;
  } | null = null;

  for (const act of sorted) {
    if (act.type === 'stand') {
      if (f >= act.f0) {
        posM = [...act.at];
        if (act.face !== undefined) baseTurn = act.face;
      }
    } else if (act.type === 'walk') {
      if (f >= act.f0 && f <= act.f1) {
        activeWalk = computeWalkAt(act, f, dScale);
        const u = clamp((f - act.f0) / Math.max(1, act.f1 - act.f0));
        posM = mix3(act.from, act.to, u);
        // Smooth turn into walk heading & hold it during the walk
        const turnIn = ramp(f, act.f0, act.f0 + Math.min(8, (act.f1 - act.f0) * 0.2));
        baseTurn = mixAngle(baseTurn, activeWalk.heading, turnIn);
      } else if (f > act.f1) {
        posM = [...act.to];
        baseTurn = towardsXZ([act.from[0], act.from[2]], [act.to[0], act.to[2]]);
      }
    } else if (act.type === 'sit') {
      if (f >= act.f0 && f <= act.f1) {
        activeSit = act;
        posM = [...act.seat];
        if (act.face !== undefined) baseTurn = act.face;
      } else if (f > act.f1) {
        posM = [...act.seat];
        if (act.face !== undefined) baseTurn = act.face;
      }
    } else if (act.type === 'turn') {
      if (f >= act.f0) {
        const k = ramp(f, act.f0, Math.max(act.f0 + 1, act.f1));
        baseTurn = mixAngle(baseTurn, act.toFace, k);
      }
    } else if (act.type === 'clip') {
      const def = getAnimClip(act.id);
      if (def) {
        if (f >= act.f0 && f <= act.f1) {
          if (def.travel && act.from && act.to) {
            const u = clamp((f - act.f0) / Math.max(1, act.f1 - act.f0));
            posM = mix3(act.from, act.to, u);
            const heading = towardsXZ([act.from[0], act.from[2]], [act.to[0], act.to[2]]);
            const turnIn = ramp(f, act.f0, act.f0 + Math.min(8, (act.f1 - act.f0) * 0.2));
            baseTurn = mixAngle(baseTurn, heading, turnIn);
          } else if (act.at) {
            posM = [...act.at];
          }
          if (act.face !== undefined) baseTurn = act.face;
          activeClip = { act, def, heldAtEnd: false };
        } else if (f > act.f1) {
          if (def.travel && act.from && act.to) {
            posM = [...act.to];
            baseTurn = towardsXZ([act.from[0], act.from[2]], [act.to[0], act.to[2]]);
          } else if (act.at) {
            posM = [...act.at];
          }
          if (act.face !== undefined) baseTurn = act.face;
          if (!def.loop && !def.endsNeutral) {
            activeClip = { act, def, heldAtEnd: true };
          }
        }
      }
    }
  }

  // Alive continuous micro-motion (ensures never > 12 frozen frames & organic breathing)
  const breath = Math.sin(f * 0.14 + seed);
  const sway = Math.sin(f * 0.08 + seed * 1.3);
  const microHead = Math.cos(f * 0.11 + seed * 0.7);

  let hips: V3;
  let footR: Foot;
  let footL: Foot;
  let lean: [number, number] = [0.01 * sway, 0.012 * breath];
  const bend: [number, number] = [0.015 * sway, -0.01];
  let handRLocal: V3 = [0.5, 0.34 + 0.018 * breath, 0.14];
  let handLLocal: V3 = [-0.5, 0.34 + 0.018 * breath, 0.14];
  let coat = 0.08 * sway;

  if (activeWalk) {
    hips = [
      activeWalk.hips[0],
      activeWalk.hips[1] + 0.008 * breath,
      activeWalk.hips[2],
    ];
    footR = activeWalk.footR;
    footL = activeWalk.footL;
    const sw = 0.32 * activeWalk.forwardR;
    handRLocal = [0.48, 0.34, 0.12 - sw];
    handLLocal = [-0.48, 0.34, 0.12 + sw];
    lean = [0.01 * sway, 0.05 * activeWalk.env + 0.01 * breath];
    coat = -0.35 * activeWalk.env * Math.cos(f * 0.3);
  } else if (activeSit) {
    const seatY = m2d(activeSit.seatHeight ?? 0.44);
    const groundD = m2d(activeSit.seat[1]);
    const atD: [number, number] = [m2d(activeSit.seat[0]), m2d(activeSit.seat[2])];
    hips = [atD[0], seatY + 0.01 * breath, atD[1]];
    footR = {
      p: local([atD[0], groundD + ANKLE_D, atD[1]], baseTurn, 0.24, 0, 0.62),
      heading: baseTurn - 0.15,
      toe: 0,
    };
    footL = {
      p: local([atD[0], groundD + ANKLE_D, atD[1]], baseTurn, -0.24, 0, 0.62),
      heading: baseTurn + 0.15,
      toe: 0,
    };
    handRLocal = [0.44, 0.24 + 0.012 * breath, 0.32];
    handLLocal = [-0.44, 0.24 + 0.012 * breath, 0.32];
    lean = [0.01 * sway, -0.03 + 0.01 * breath];
  } else {
    const atD: [number, number] = [m2d(posM[0]), m2d(posM[2])];
    const groundD = m2d(posM[1]);
    const hipBase = local([atD[0], groundD + 1.21 + 0.012 * breath, atD[1]], baseTurn, 0.08, 0, 0);
    hips = hipBase;
    const floorBase: V3 = [atD[0], groundD + ANKLE_D, atD[1]];
    footR = {
      p: local(floorBase, baseTurn, 0.28, 0, 0),
      heading: baseTurn - 0.45,
      toe: 0,
    };
    footL = {
      p: local(floorBase, baseTurn, -0.34, FREE_TOE_LIFT, 0.2),
      heading: baseTurn + 0.48,
      toe: FREE_TOE,
    };
  }

  // Gesture overlays (pure additive / blended envelopes)
  let headTurnOffset = 0.04 * sway;
  let headTilt = 0.014 * microHead;
  let headDy = 0.01 * breath;
  const headSwing = 0.05 * Math.sin(f * 0.12 + seed);

  let face: Face = { ...track.baseFace };
  const autoBlinks = [
    Math.round(24 + (seed % 15)),
    Math.round(98 + (seed % 19)),
    Math.round(176 + (seed % 17)),
    Math.round(248 + (seed % 13)),
  ];
  let blinkVal = blinkAt(f, autoBlinks);
  const explicitBlinks: number[] = [];

  for (const act of sorted) {
    if (act.type === 'look') {
      const k = beatEnvelope(f, act.f0, act.f1, 6);
      if (k > 0) {
        const targetYaw = towardsXZ([posM[0], posM[2]], [act.at[0], act.at[2]]);
        const rel = clamp(wrapRad(targetYaw - baseTurn), -0.95, 0.95);
        headTurnOffset = mix(headTurnOffset, rel * (act.amount ?? 0.85), k);
      }
    } else if (act.type === 'point') {
      const k = beatEnvelope(f, act.f0, act.f1, 7);
      if (k > 0) {
        const s = act.side === 'L' ? -1 : 1;
        // Anticipation dip on entry, then crisp extend toward direction
        const targetYaw = towardsXZ([posM[0], posM[2]], [act.at[0], act.at[2]]);
        const rel = clamp(wrapRad(targetYaw - baseTurn), -1.1, 1.1);
        const strike: V3 = [
          s * 0.65 + 0.45 * Math.sin(rel),
          1.34,
          0.62 * Math.cos(rel) + 0.15,
        ];
        if (s > 0) handRLocal = mix3(handRLocal, strike, k);
        else handLLocal = mix3(handLLocal, strike, k);
        headTurnOffset = mix(headTurnOffset, rel * 0.6, k);
      }
    } else if (act.type === 'wave') {
      const k = beatEnvelope(f, act.f0, act.f1, 6);
      if (k > 0) {
        const s = act.side === 'L' ? -1 : 1;
        const wag = Math.sin((f - act.f0) * 0.48) * 0.24;
        const upPose: V3 = [s * (0.68 + wag), 1.62 + 0.06 * Math.cos((f - act.f0) * 0.48), 0.22];
        if (s > 0) handRLocal = mix3(handRLocal, upPose, k);
        else handLLocal = mix3(handLLocal, upPose, k);
        headTilt += 0.05 * k * Math.sin((f - act.f0) * 0.24);
      }
    } else if (act.type === 'nod') {
      const k = beatEnvelope(f, act.f0, act.f1, 4);
      if (k > 0) {
        const cyc = act.cycles ?? 2;
        const u = (f - act.f0) / Math.max(1, act.f1 - act.f0);
        const wave = Math.sin(u * Math.PI * 2 * cyc);
        headTilt += 0.09 * k * wave;
        headDy -= 0.05 * k * Math.abs(wave);
      }
    } else if (act.type === 'shakeHead') {
      const k = beatEnvelope(f, act.f0, act.f1, 4);
      if (k > 0) {
        const cyc = act.cycles ?? 2;
        const u = (f - act.f0) / Math.max(1, act.f1 - act.f0);
        headTurnOffset += 0.28 * k * Math.sin(u * Math.PI * 2 * cyc);
      }
    } else if (act.type === 'carry') {
      const k = beatEnvelope(f, act.f0, act.f1, 5);
      if (k > 0) {
        const s = act.side === 'L' ? -1 : 1;
        const hold: V3 = [s * 0.34, 0.78 + 0.02 * breath, 0.36];
        if (s > 0) handRLocal = mix3(handRLocal, hold, k);
        else handLLocal = mix3(handLLocal, hold, k);
        lean[0] += -s * 0.04 * k;
      }
    } else if (act.type === 'blink') {
      explicitBlinks.push(act.f0);
    } else if (act.type === 'face') {
      if (f >= act.f0) {
        const q = ramp(f, act.f0, Math.max(act.f0 + 1, act.f1));
        face = faceChange(face, act.to, q);
      }
    } else if (act.type === 'talk') {
      if (f >= act.f0 && f <= act.f1) {
        const tk = talk(f, act.words);
        if (tk.talking) {
          face = { ...face, mouth: 'talk', talk: tk.mouth };
          headDy += 0.014 * Math.sin(f * 0.85);
        }
      }
    }
  }

  if (explicitBlinks.length > 0) {
    blinkVal = Math.max(blinkVal, blinkAt(f, explicitBlinks));
  }
  face = { ...face, blink: Math.max(face.blink ?? 0, blinkVal) };

  const dl = (r: number, u: number, fr: number): V3 =>
    local([0, 0, 0], baseTurn, r, u, fr);

  const pose: Pose3 = {
    hips,
    turn: baseTurn,
    lean,
    bend,
    head: {
      turn: headTurnOffset,
      tilt: headTilt,
      dy: headDy,
      swing: headSwing,
    },
    footR,
    footL,
    handR: local(hips, baseTurn, handRLocal[0], handRLocal[1], handRLocal[2]),
    handL: local(hips, baseTurn, handLLocal[0], handLLocal[1], handLLocal[2]),
    coat,
    elbowPoleR: dl(1, -0.25, -0.35),
    elbowPoleL: dl(-1, -0.25, -0.35),
    kneePoleR: dl(0.25, 0, 1),
    kneePoleL: dl(-0.25, 0, 1),
    face,
  };

  const activeHeld = track.held?.length
    ? track.held
        .filter((h) => f >= h.f0 && f < h.f1)
        .slice(0, 2)
        .map((h) => ({
          prop: h.prop,
          hand: h.hand,
          ...(h.scale !== undefined ? { scale: h.scale } : {}),
        }))
    : undefined;

  if (activeClip) {
    const { act, def, heldAtEnd } = activeClip;
    const speed = act.speed ?? 1;
    const loop = heldAtEnd ? false : (act.loop ?? def.loop);
    const localF = heldAtEnd ? def.frames : (f - act.f0) * speed;
    const clipPose = sampleClip(def, localF, { loop });
    const atD: [number, number] = [m2d(posM[0]), m2d(posM[2])];
    const groundD = m2d(posM[1]);
    const applied = applyClip(pose, clipPose, {
      turn0: baseTurn,
      hips0: [atD[0], groundD + 1.21, atD[1]],
      floorY: groundD,
      baseFace: face,
    });
    const mergedFace =
      face.mouth === 'talk'
        ? { ...applied.face, mouth: 'talk' as const, talk: face.talk }
        : applied.face;
    return {
      ...applied,
      ...(activeHeld && activeHeld.length > 0 ? { held: activeHeld } : {}),
      face: { ...mergedFace, blink: Math.max(mergedFace.blink ?? 0, blinkVal) },
    };
  }

  if (activeHeld && activeHeld.length > 0) {
    return { ...pose, held: activeHeld };
  }
  return pose;
}
