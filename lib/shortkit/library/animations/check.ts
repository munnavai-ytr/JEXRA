import * as THREE from 'three';
import { DIM, solvePose, type Pose3, type V3 } from '../../kit/character/skeleton';
import {
  ANIM_NEUTRAL_BASE,
  applyClip,
  parseAnimClip,
  sampleClip,
  type AnimClipDef,
} from './clip';

export interface RigProfile {
  id: 'average' | 'tall' | 'kid';
  label: string;
  size: number;
  width: number;
}

export const RIG_PROFILES: readonly RigProfile[] = [
  { id: 'average', label: 'Average', size: 1.0, width: 1.0 },
  { id: 'tall', label: 'Tall', size: 1.1, width: 0.92 },
  { id: 'kid', label: 'Kid', size: 0.78, width: 0.95 },
];

export interface CheckIssue {
  code: string;
  frame?: number;
  rig?: RigProfile['id'];
  message: string;
}

export interface CheckResult {
  ok: boolean;
  errors: CheckIssue[];
  warnings: CheckIssue[];
}

const ARM_MAX = (DIM.upperArm + DIM.forearm) * 0.985;
const LEG_MAX = (DIM.thigh + DIM.shin) * 0.985;
const NEUTRAL_POS_TOL = 0.05;
const NEUTRAL_ANG_TOL = 0.05;
const GROUND_PEN_ALLOW = 0.05;

function dist3(a: { x: number; y: number; z: number }, b: V3): number {
  return Math.hypot(a.x - b[0], a.y - b[1], a.z - b[2]);
}

function v3Dist(a: V3, b: V3): number {
  return Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
}

function isFinitePose(pose: Pose3): boolean {
  const nums = [
    ...pose.hips,
    pose.turn,
    ...(pose.lean ?? [0, 0]),
    ...(pose.bend ?? [0, 0]),
    ...pose.handR,
    ...pose.handL,
    ...pose.footR.p,
    pose.footR.heading,
    pose.footR.toe ?? 0,
    ...pose.footL.p,
    pose.footL.heading,
    pose.footL.toe ?? 0,
  ];
  return nums.every((n) => Number.isFinite(n));
}

function makeBasePose(): Pose3 {
  const hips0: V3 = [0, ANIM_NEUTRAL_BASE.hipY, 0];
  return {
    hips: hips0,
    turn: 0,
    footR: {
      p: [ANIM_NEUTRAL_BASE.footR.right, ANIM_NEUTRAL_BASE.ankleY, ANIM_NEUTRAL_BASE.footR.front],
      heading: ANIM_NEUTRAL_BASE.footR.heading,
      toe: 0,
    },
    footL: {
      p: [ANIM_NEUTRAL_BASE.footL.right, ANIM_NEUTRAL_BASE.ankleY, ANIM_NEUTRAL_BASE.footL.front],
      heading: ANIM_NEUTRAL_BASE.footL.heading,
      toe: 0,
    },
    handR: [...ANIM_NEUTRAL_BASE.handR],
    handL: [...ANIM_NEUTRAL_BASE.handL],
    face: { eyes: 'O', mouth: 'smile' },
  };
}

function neutralDelta(def: AnimClipDef, idx: number): { posErr: number; angErr: number } {
  const k = def.keys[idx];
  const h = k.hips ?? {};
  let posErr = Math.max(Math.abs(h.up ?? 0), Math.abs(h.front ?? 0), Math.abs(h.right ?? 0));
  if (k.handR) posErr = Math.max(posErr, v3Dist(k.handR, ANIM_NEUTRAL_BASE.handR));
  if (k.handL) posErr = Math.max(posErr, v3Dist(k.handL, ANIM_NEUTRAL_BASE.handL));
  if (k.footR) {
    posErr = Math.max(
      posErr,
      v3Dist(
        [k.footR.right, k.footR.up, k.footR.front],
        [ANIM_NEUTRAL_BASE.footR.right, 0, ANIM_NEUTRAL_BASE.footR.front]
      )
    );
  }
  if (k.footL) {
    posErr = Math.max(
      posErr,
      v3Dist(
        [k.footL.right, k.footL.up, k.footL.front],
        [ANIM_NEUTRAL_BASE.footL.right, 0, ANIM_NEUTRAL_BASE.footL.front]
      )
    );
  }
  const angErr = Math.max(
    Math.abs(k.turn ?? 0),
    Math.abs(k.lean?.[0] ?? 0),
    Math.abs(k.lean?.[1] ?? 0),
    Math.abs(k.head?.turn ?? 0),
    Math.abs(k.head?.tilt ?? 0)
  );
  return { posErr, angErr };
}

function pointToSegmentDist(
  p: V3,
  a: { x: number; y: number; z: number },
  b: { x: number; y: number; z: number }
): number {
  const abx = b.x - a.x;
  const aby = b.y - a.y;
  const abz = b.z - a.z;
  const len2 = abx * abx + aby * aby + abz * abz;
  if (len2 < 1e-8) return Math.hypot(p[0] - a.x, p[1] - a.y, p[2] - a.z);
  const t = Math.min(
    1,
    Math.max(0, ((p[0] - a.x) * abx + (p[1] - a.y) * aby + (p[2] - a.z) * abz) / len2)
  );
  return Math.hypot(p[0] - (a.x + abx * t), p[1] - (a.y + aby * t), p[2] - (a.z + abz * t));
}

export function checkClip(
  def: AnimClipDef,
  rigProfile: RigProfile = RIG_PROFILES[0]
): CheckResult {
  const errors: CheckIssue[] = [];
  const warnings: CheckIssue[] = [];

  const parsed = parseAnimClip(def);
  if (!parsed.ok) {
    for (const iss of parsed.issues) {
      errors.push({ code: 'SCHEMA', message: `${iss.path}: ${iss.message}` });
    }
    return { ok: false, errors, warnings };
  }

  // Neutral start/end checks
  if (def.startsNeutral) {
    const d0 = neutralDelta(def, 0);
    if (d0.posErr > NEUTRAL_POS_TOL || d0.angErr > NEUTRAL_ANG_TOL) {
      errors.push({
        code: 'START_NOT_NEUTRAL',
        frame: 0,
        rig: rigProfile.id,
        message: `First key deviates from neutral (pos ${d0.posErr.toFixed(2)} D, ang ${d0.angErr.toFixed(2)} rad).`,
      });
    }
  }
  if (def.endsNeutral) {
    const d1 = neutralDelta(def, def.keys.length - 1);
    if (d1.posErr > NEUTRAL_POS_TOL || d1.angErr > NEUTRAL_ANG_TOL) {
      errors.push({
        code: 'END_NOT_NEUTRAL',
        frame: def.frames,
        rig: rigProfile.id,
        message: `Last key deviates from neutral (pos ${d1.posErr.toFixed(2)} D, ang ${d1.angErr.toFixed(2)} rad).`,
      });
    }
  }

  // Loop seam check
  if (def.loop) {
    const p0 = sampleClip(def, 0, { loop: true, skipNeutralBlend: true });
    const pEnd = sampleClip(def, def.frames - 0.0001, { loop: true, skipNeutralBlend: true });
    const posGap = Math.max(
      Math.abs(p0.hips.up - pEnd.hips.up),
      Math.abs(p0.hips.front - pEnd.hips.front),
      Math.abs(p0.hips.right - pEnd.hips.right),
      v3Dist(p0.handR, pEnd.handR),
      v3Dist(p0.handL, pEnd.handL),
      v3Dist([p0.footR.right, p0.footR.up, p0.footR.front], [pEnd.footR.right, pEnd.footR.up, pEnd.footR.front]),
      v3Dist([p0.footL.right, p0.footL.up, p0.footL.front], [pEnd.footL.right, pEnd.footL.up, pEnd.footL.front])
    );
    const angGap = Math.max(
      Math.abs(p0.turn - pEnd.turn),
      Math.abs(p0.lean[0] - pEnd.lean[0]),
      Math.abs(p0.lean[1] - pEnd.lean[1])
    );
    if (posGap > NEUTRAL_POS_TOL || angGap > NEUTRAL_ANG_TOL) {
      errors.push({
        code: 'LOOP_SEAM',
        frame: def.frames,
        rig: rigProfile.id,
        message: `Loop seam mismatch (pos ${posGap.toFixed(2)} D, ang ${angGap.toFixed(2)} rad).`,
      });
    }
  }

  const base = makeBasePose();
  const hips0: V3 = [0, ANIM_NEUTRAL_BASE.hipY, 0];
  const allowGroundClip =
    def.category === 'fall' || def.id === 'crawl' || def.id === 'pickUp';
  const popLimit =
    def.id === 'hitDown' || def.id === 'throw' || def.id === 'jumpBack' ? 0.9 : 0.45;
  const isHold = def.tags.includes('hold');

  let overArmR = 0;
  let overArmL = 0;
  let overLegR = 0;
  let overLegL = 0;
  let overreachReported = false;
  let groundReported = false;
  let popReported = false;
  let slideReported = false;
  let torsoReported = false;
  let frozenStreak = 0;
  let frozenReported = false;

  let prevPose: Pose3 | null = null;
  const total = def.frames;

  for (let f = 0; f <= total; f++) {
    const cp = sampleClip(def, f, { loop: false });
    const pose = applyClip(base, cp, { turn0: 0, hips0, floorY: 0 });
    if (!isFinitePose(pose)) {
      errors.push({
        code: 'NON_FINITE',
        frame: f,
        rig: rigProfile.id,
        message: 'Pose contains NaN or Infinity.',
      });
      break;
    }

    const jt = solvePose(pose, new THREE.Vector3(0, 0, 1));

    // Reach beyond 98.5% for > 3 consecutive frames
    overArmR = dist3(jt.shoulderR, pose.handR) > ARM_MAX + 0.02 ? overArmR + 1 : 0;
    overArmL = dist3(jt.shoulderL, pose.handL) > ARM_MAX + 0.02 ? overArmL + 1 : 0;
    overLegR = dist3(jt.hipR, pose.footR.p) > LEG_MAX + 0.02 ? overLegR + 1 : 0;
    overLegL = dist3(jt.hipL, pose.footL.p) > LEG_MAX + 0.02 ? overLegL + 1 : 0;

    if (!overreachReported && (overArmR > 3 || overArmL > 3 || overLegR > 3 || overLegL > 3)) {
      overreachReported = true;
      const limb = overArmR > 3 ? 'handR' : overArmL > 3 ? 'handL' : overLegR > 3 ? 'footR' : 'footL';
      errors.push({
        code: 'OVERREACH',
        frame: f,
        rig: rigProfile.id,
        message: `${limb} exceeds 98.5% reach for more than 3 consecutive frames.`,
      });
    }

    // Ground penetration check (in scaled world Y)
    if (!allowGroundClip && !groundReported) {
      const minFootY = Math.min(pose.footR.p[1], pose.footL.p[1]);
      const minHandY = Math.min(pose.handR[1], pose.handL[1]);
      if (minFootY * rigProfile.size < -GROUND_PEN_ALLOW || minHandY * rigProfile.size < -GROUND_PEN_ALLOW) {
        groundReported = true;
        errors.push({
          code: 'GROUND_PENETRATION',
          frame: f,
          rig: rigProfile.id,
          message: `Limb dropped below ground (${Math.min(minFootY, minHandY).toFixed(2)} D).`,
        });
      }
    }

    // Torso clip warning (hands inside 0.2 D of spine segment)
    if (!torsoReported) {
      const p0 = jt.spine(0).p;
      const p1 = jt.spine(1).p;
      const dR = pointToSegmentDist(pose.handR, p0, p1);
      const dL = pointToSegmentDist(pose.handL, p0, p1);
      if (dR < 0.2 || dL < 0.2) {
        torsoReported = true;
        warnings.push({
          code: 'TORSO_CLIP',
          frame: f,
          rig: rigProfile.id,
          message: `Hand passes near spine centerline (${Math.min(dR, dL).toFixed(2)} D).`,
        });
      }
    }

    if (prevPose) {
      const stepDelta = Math.max(
        v3Dist(pose.handR, prevPose.handR),
        v3Dist(pose.handL, prevPose.handL),
        v3Dist(pose.footR.p, prevPose.footR.p),
        v3Dist(pose.footL.p, prevPose.footL.p)
      );
      if (!popReported && stepDelta > popLimit) {
        popReported = true;
        warnings.push({
          code: 'SPEED_POP',
          frame: f,
          rig: rigProfile.id,
          message: `Fast limb jump of ${stepDelta.toFixed(2)} D/frame (threshold ${popLimit}).`,
        });
      }

      // Planted-foot slide warning in looping locomotion clips
      if (!slideReported && def.loop && def.category === 'locomotion' && def.travel) {
        const travelPerFrame = def.travel.perCycleD / Math.max(1, def.frames);
        const rLow = pose.footR.p[1] <= 0.06 && prevPose.footR.p[1] <= 0.06;
        const lLow = pose.footL.p[1] <= 0.06 && prevPose.footL.p[1] <= 0.06;
        const rSlide = rLow ? Math.abs(pose.footR.p[2] - prevPose.footR.p[2] + travelPerFrame) : 0;
        const lSlide = lLow ? Math.abs(pose.footL.p[2] - prevPose.footL.p[2] + travelPerFrame) : 0;
        if (Math.max(rSlide, lSlide) > 0.08) {
          slideReported = true;
          warnings.push({
            code: 'FOOT_SLIDE',
            frame: f,
            rig: rigProfile.id,
            message: `Stance foot slides ${Math.max(rSlide, lSlide).toFixed(2)} D/frame.`,
          });
        }
      }

      if (!isHold) {
        if (stepDelta < 0.002 && v3Dist(pose.hips, prevPose.hips) < 0.002) {
          frozenStreak += 1;
          if (!frozenReported && frozenStreak > 12) {
            frozenReported = true;
            warnings.push({
              code: 'FROZEN',
              frame: f,
              rig: rigProfile.id,
              message: 'More than 12 consecutive frozen frames.',
            });
          }
        } else {
          frozenStreak = 0;
        }
      }
    }

    prevPose = pose;
  }

  return { ok: errors.length === 0, errors, warnings };
}

export function checkClipAllRigs(def: AnimClipDef): CheckResult {
  const errors: CheckIssue[] = [];
  const warnings: CheckIssue[] = [];
  const seenWarn = new Set<string>();
  const seenErr = new Set<string>();

  for (const rig of RIG_PROFILES) {
    const res = checkClip(def, rig);
    for (const e of res.errors) {
      const k = `${e.code}:${e.message}`;
      if (!seenErr.has(k)) {
        seenErr.add(k);
        errors.push(e);
      }
    }
    for (const w of res.warnings) {
      const k = `${w.code}:${w.message}`;
      if (!seenWarn.has(k)) {
        seenWarn.add(k);
        warnings.push(w);
      }
    }
  }

  return { ok: errors.length === 0, errors, warnings };
}
