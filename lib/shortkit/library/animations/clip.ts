import { z } from 'zod';
import {
  local,
  type Face,
  type Foot,
  type Pose3,
  type V3,
} from '../../kit/character/skeleton';
import { faceChange } from '../../kit/character/motion';
import { EXPRESSION_IDS, applyExpression, type ExpressionId } from '../expressions';

export const ANIM_CLIP_VERSION = 1 as const;
export const ANIM_FPS = 30;
export const ANIM_ID_RE = /^[a-z][a-zA-Z0-9_]{1,23}$/;

export const ANIM_CATEGORIES = [
  'locomotion',
  'gesture',
  'reaction',
  'interaction',
  'posture',
  'fall',
] as const;
export type AnimCategory = (typeof ANIM_CATEGORIES)[number];

export const ANIM_EASES = ['smooth', 'linear', 'in', 'out', 'back', 'hold'] as const;
export type AnimEase = (typeof ANIM_EASES)[number];

export const ANIM_PROPS = [
  'bucket',
  'hammer',
  'bag',
  'phone',
  'binoculars',
  'ball',
  'pot',
  'steeringWheel',
  'ladder',
  'chair',
  'box',
] as const;
export type AnimPropHint = (typeof ANIM_PROPS)[number];

export const ANIM_NEUTRAL_BASE = {
  hipY: 1.21,
  ankleY: 0.034,
  handR: [0.5, 0.34, 0.14] as V3,
  handL: [-0.5, 0.34, 0.14] as V3,
  footR: { right: 0.28, up: 0, front: 0, heading: -0.45, toe: 0 },
  footL: { right: -0.28, up: 0, front: 0, heading: 0.45, toe: 0 },
  elbowPoleR: [1, -0.25, -0.35] as V3,
  elbowPoleL: [-1, -0.25, -0.35] as V3,
  kneePoleR: [0.25, 0, 1] as V3,
  kneePoleL: [-0.25, 0, 1] as V3,
} as const;

export interface AnimHipOffset {
  up?: number;
  front?: number;
  right?: number;
}

export interface AnimHeadOffset {
  turn?: number;
  tilt?: number;
  dx?: number;
  dy?: number;
}

export interface AnimFootTarget {
  right: number;
  up: number;
  front: number;
  heading?: number;
  toe?: number;
}

export interface AnimKey {
  t: number;
  ease?: AnimEase;
  hips?: AnimHipOffset;
  turn?: number;
  lean?: [number, number];
  bend?: [number, number];
  head?: AnimHeadOffset;
  handR?: V3;
  handL?: V3;
  footR?: AnimFootTarget;
  footL?: AnimFootTarget;
  elbowPoleR?: V3;
  elbowPoleL?: V3;
  kneePoleR?: V3;
  kneePoleL?: V3;
  face?: ExpressionId;
}

export interface AnimClipDef {
  version: 1;
  id: string;
  name: string;
  blurb: string;
  category: AnimCategory;
  tags: string[];
  frames: number;
  loop: boolean;
  startsNeutral: boolean;
  endsNeutral: boolean;
  travel?: { perCycleD: number };
  needsProp?: AnimPropHint | null;
  propEvents?: { grab?: number; release?: number };
  priority?: 'A' | 'B';
  keys: AnimKey[];
  source: 'builtin' | 'custom';
}

export interface AnimClipIssue {
  path: string;
  message: string;
}

const finiteNum = (min: number, max: number) => z.number().finite().min(min).max(max);
const v3Offset = z.tuple([finiteNum(-3, 3), finiteNum(-3, 3), finiteNum(-3, 3)]);
const angleRad = finiteNum(-3.2, 3.2);

const FootTargetSchema = z
  .object({
    right: finiteNum(-3, 3),
    up: finiteNum(-3, 3),
    front: finiteNum(-3, 3),
    heading: angleRad.optional(),
    toe: angleRad.optional(),
  })
  .strict();

const AnimKeySchema = z
  .object({
    t: finiteNum(0, 1),
    ease: z.enum(ANIM_EASES).optional(),
    hips: z
      .object({
        up: finiteNum(-3, 3).optional(),
        front: finiteNum(-3, 3).optional(),
        right: finiteNum(-3, 3).optional(),
      })
      .strict()
      .optional(),
    turn: angleRad.optional(),
    lean: z.tuple([angleRad, angleRad]).optional(),
    bend: z.tuple([finiteNum(-3, 3), finiteNum(-3, 3)]).optional(),
    head: z
      .object({
        turn: angleRad.optional(),
        tilt: angleRad.optional(),
        dx: finiteNum(-3, 3).optional(),
        dy: finiteNum(-3, 3).optional(),
      })
      .strict()
      .optional(),
    handR: v3Offset.optional(),
    handL: v3Offset.optional(),
    footR: FootTargetSchema.optional(),
    footL: FootTargetSchema.optional(),
    elbowPoleR: v3Offset.optional(),
    elbowPoleL: v3Offset.optional(),
    kneePoleR: v3Offset.optional(),
    kneePoleL: v3Offset.optional(),
    face: z.enum(EXPRESSION_IDS).optional(),
  })
  .strict();

export const AnimClipDefSchema: z.ZodType<AnimClipDef> = z
  .object({
    version: z.literal(ANIM_CLIP_VERSION),
    id: z.string().regex(ANIM_ID_RE, 'ID must be 2–24 chars starting with lowercase letter'),
    name: z.string().trim().min(1).max(40),
    blurb: z.string().trim().min(1).max(120),
    category: z.enum(ANIM_CATEGORIES),
    tags: z.array(z.string().trim().min(1).max(24)).max(8),
    frames: z.number().int().min(8).max(180),
    loop: z.boolean(),
    startsNeutral: z.boolean(),
    endsNeutral: z.boolean(),
    travel: z.object({ perCycleD: finiteNum(0, 12) }).strict().optional(),
    needsProp: z.enum(ANIM_PROPS).nullable().optional(),
    propEvents: z
      .object({
        grab: finiteNum(0, 1).optional(),
        release: finiteNum(0, 1).optional(),
      })
      .strict()
      .optional(),
    priority: z.enum(['A', 'B']).optional(),
    keys: z
      .array(AnimKeySchema)
      .min(2, 'Clip must have at least 2 keys')
      .max(24, 'Clip can have at most 24 keys'),
    source: z.enum(['builtin', 'custom']),
  })
  .strict()
  .superRefine((clip, ctx) => {
    if (clip.keys[0].t !== 0) {
      ctx.addIssue({
        code: 'custom',
        path: ['keys', 0, 't'],
        message: 'First key must have t = 0',
      });
    }
    const lastIdx = clip.keys.length - 1;
    if (clip.keys[lastIdx].t !== 1) {
      ctx.addIssue({
        code: 'custom',
        path: ['keys', lastIdx, 't'],
        message: 'Last key must have t = 1',
      });
    }
    for (let i = 1; i < clip.keys.length; i++) {
      if (clip.keys[i].t <= clip.keys[i - 1].t) {
        ctx.addIssue({
          code: 'custom',
          path: ['keys', i, 't'],
          message: 'Keys must be strictly sorted by t',
        });
      }
    }
  });

function formatPath(path: readonly PropertyKey[]): string {
  if (path.length === 0) return '(root)';
  let out = '';
  for (const seg of path) {
    if (typeof seg === 'number') out += `[${seg}]`;
    else {
      const k = String(seg);
      out += out.length === 0 ? k : `.${k}`;
    }
  }
  return out;
}

export function parseAnimClip(
  raw: unknown
): { ok: true; clip: AnimClipDef } | { ok: false; issues: AnimClipIssue[] } {
  const res = AnimClipDefSchema.safeParse(raw);
  if (res.success) return { ok: true, clip: res.data };
  return {
    ok: false,
    issues: res.error.issues.map((zi) => ({
      path: formatPath(zi.path),
      message: zi.message,
    })),
  };
}

export function easeValue(uRaw: number, ease: AnimEase = 'smooth'): number {
  const u = Math.min(1, Math.max(0, Number.isFinite(uRaw) ? uRaw : 0));
  switch (ease) {
    case 'linear':
      return u;
    case 'hold':
      return u >= 1 ? 1 : 0;
    case 'in':
      return u * u;
    case 'out':
      return 1 - (1 - u) * (1 - u);
    case 'back': {
      // Gentle overshoot capped cleanly around <= 8%
      const c1 = 1.0;
      const c3 = c1 + 1;
      const v = 1 + c3 * Math.pow(u - 1, 3) + c1 * Math.pow(u - 1, 2);
      return Math.min(1.08, Math.max(-0.08, v));
    }
    case 'smooth':
    default:
      return u * u * (3 - 2 * u);
  }
}

const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
const lerpV3 = (a: V3, b: V3, t: number): V3 => [
  lerp(a[0], b[0], t),
  lerp(a[1], b[1], t),
  lerp(a[2], b[2], t),
];
const lerpV2 = (a: [number, number], b: [number, number], t: number): [number, number] => [
  lerp(a[0], b[0], t),
  lerp(a[1], b[1], t),
];

function lerpFoot(a: Required<AnimFootTarget>, b: Required<AnimFootTarget>, t: number): Required<AnimFootTarget> {
  return {
    right: lerp(a.right, b.right, t),
    up: lerp(a.up, b.up, t),
    front: lerp(a.front, b.front, t),
    heading: lerp(a.heading, b.heading, t),
    toe: lerp(a.toe, b.toe, t),
  };
}

function resolveHips(k: AnimKey): { up: number; front: number; right: number } {
  return {
    up: k.hips?.up ?? 0,
    front: k.hips?.front ?? 0,
    right: k.hips?.right ?? 0,
  };
}

function resolveHead(k: AnimKey): { turn: number; tilt: number; dx: number; dy: number } {
  return {
    turn: k.head?.turn ?? 0,
    tilt: k.head?.tilt ?? 0,
    dx: k.head?.dx ?? 0,
    dy: k.head?.dy ?? 0,
  };
}

function resolveFoot(f: AnimFootTarget | undefined, fallback: Required<AnimFootTarget>): Required<AnimFootTarget> {
  if (!f) return { ...fallback };
  return {
    right: f.right,
    up: f.up,
    front: f.front,
    heading: f.heading ?? fallback.heading,
    toe: f.toe ?? fallback.toe,
  };
}

export interface ClipPose {
  hips: { up: number; front: number; right: number };
  turn: number;
  lean: [number, number];
  bend: [number, number];
  head: { turn: number; tilt: number; dx: number; dy: number };
  handR: V3;
  handL: V3;
  footR: Required<AnimFootTarget>;
  footL: Required<AnimFootTarget>;
  elbowPoleR: V3;
  elbowPoleL: V3;
  kneePoleR: V3;
  kneePoleL: V3;
  faceFrom?: ExpressionId;
  faceTo?: ExpressionId;
  faceBlend: number;
  neutralBlend: number;
}

const NEUTRAL_HIP = { up: 0, front: 0, right: 0 };
const NEUTRAL_HEAD = { turn: 0, tilt: 0, dx: 0, dy: 0 };
const NEUTRAL_FOOT_R: Required<AnimFootTarget> = { ...ANIM_NEUTRAL_BASE.footR };
const NEUTRAL_FOOT_L: Required<AnimFootTarget> = { ...ANIM_NEUTRAL_BASE.footL };

const AUTO_BLEND_FRAMES = 6;

function sampleRawClipPose(def: AnimClipDef, u: number): ClipPose {
  const keys = def.keys;
  let k0 = keys[0];
  let k1 = keys[keys.length - 1];
  for (let i = 0; i < keys.length - 1; i++) {
    if (u >= keys[i].t && u <= keys[i + 1].t) {
      k0 = keys[i];
      k1 = keys[i + 1];
      break;
    }
  }
  const span = Math.max(1e-6, k1.t - k0.t);
  const localU = Math.min(1, Math.max(0, (u - k0.t) / span));
  const e = easeValue(localU, k1.ease ?? 'smooth');

  const h0 = resolveHips(k0);
  const h1 = resolveHips(k1);
  const hd0 = resolveHead(k0);
  const hd1 = resolveHead(k1);

  // Track active face transitions across keys
  let faceFrom: ExpressionId | undefined;
  let faceTo: ExpressionId | undefined;
  let faceBlend = 1;
  for (let i = 0; i < keys.length; i++) {
    const f = keys[i].face;
    if (!f) continue;
    if (keys[i].t <= u) {
      faceFrom = faceTo ?? f;
      faceTo = f;
      const distFrames = (u - keys[i].t) * Math.max(1, def.frames);
      faceBlend = Math.min(1, Math.max(0, distFrames / 8));
    }
  }

  return {
    hips: {
      up: lerp(h0.up, h1.up, e),
      front: lerp(h0.front, h1.front, e),
      right: lerp(h0.right, h1.right, e),
    },
    turn: lerp(k0.turn ?? 0, k1.turn ?? 0, e),
    lean: lerpV2(k0.lean ?? [0, 0], k1.lean ?? [0, 0], e),
    bend: lerpV2(k0.bend ?? [0, 0], k1.bend ?? [0, 0], e),
    head: {
      turn: lerp(hd0.turn, hd1.turn, e),
      tilt: lerp(hd0.tilt, hd1.tilt, e),
      dx: lerp(hd0.dx, hd1.dx, e),
      dy: lerp(hd0.dy, hd1.dy, e),
    },
    handR: lerpV3(k0.handR ?? ANIM_NEUTRAL_BASE.handR, k1.handR ?? ANIM_NEUTRAL_BASE.handR, e),
    handL: lerpV3(k0.handL ?? ANIM_NEUTRAL_BASE.handL, k1.handL ?? ANIM_NEUTRAL_BASE.handL, e),
    footR: lerpFoot(resolveFoot(k0.footR, NEUTRAL_FOOT_R), resolveFoot(k1.footR, NEUTRAL_FOOT_R), e),
    footL: lerpFoot(resolveFoot(k0.footL, NEUTRAL_FOOT_L), resolveFoot(k1.footL, NEUTRAL_FOOT_L), e),
    elbowPoleR: lerpV3(k0.elbowPoleR ?? ANIM_NEUTRAL_BASE.elbowPoleR, k1.elbowPoleR ?? ANIM_NEUTRAL_BASE.elbowPoleR, e),
    elbowPoleL: lerpV3(k0.elbowPoleL ?? ANIM_NEUTRAL_BASE.elbowPoleL, k1.elbowPoleL ?? ANIM_NEUTRAL_BASE.elbowPoleL, e),
    kneePoleR: lerpV3(k0.kneePoleR ?? ANIM_NEUTRAL_BASE.kneePoleR, k1.kneePoleR ?? ANIM_NEUTRAL_BASE.kneePoleR, e),
    kneePoleL: lerpV3(k0.kneePoleL ?? ANIM_NEUTRAL_BASE.kneePoleL, k1.kneePoleL ?? ANIM_NEUTRAL_BASE.kneePoleL, e),
    faceFrom,
    faceTo,
    faceBlend,
    neutralBlend: 1,
  };
}

function blendWithNeutral(pose: ClipPose, w: number): ClipPose {
  if (w >= 0.9999) return pose;
  const k = easeValue(w, 'smooth');
  return {
    hips: {
      up: lerp(NEUTRAL_HIP.up, pose.hips.up, k),
      front: lerp(NEUTRAL_HIP.front, pose.hips.front, k),
      right: lerp(NEUTRAL_HIP.right, pose.hips.right, k),
    },
    turn: lerp(0, pose.turn, k),
    lean: lerpV2([0, 0], pose.lean, k),
    bend: lerpV2([0, 0], pose.bend, k),
    head: {
      turn: lerp(NEUTRAL_HEAD.turn, pose.head.turn, k),
      tilt: lerp(NEUTRAL_HEAD.tilt, pose.head.tilt, k),
      dx: lerp(NEUTRAL_HEAD.dx, pose.head.dx, k),
      dy: lerp(NEUTRAL_HEAD.dy, pose.head.dy, k),
    },
    handR: lerpV3(ANIM_NEUTRAL_BASE.handR, pose.handR, k),
    handL: lerpV3(ANIM_NEUTRAL_BASE.handL, pose.handL, k),
    footR: lerpFoot(NEUTRAL_FOOT_R, pose.footR, k),
    footL: lerpFoot(NEUTRAL_FOOT_L, pose.footL, k),
    elbowPoleR: lerpV3(ANIM_NEUTRAL_BASE.elbowPoleR, pose.elbowPoleR, k),
    elbowPoleL: lerpV3(ANIM_NEUTRAL_BASE.elbowPoleL, pose.elbowPoleL, k),
    kneePoleR: lerpV3(ANIM_NEUTRAL_BASE.kneePoleR, pose.kneePoleR, k),
    kneePoleL: lerpV3(ANIM_NEUTRAL_BASE.kneePoleL, pose.kneePoleL, k),
    faceFrom: pose.faceFrom,
    faceTo: pose.faceTo,
    faceBlend: pose.faceBlend,
    neutralBlend: k,
  };
}

/**
 * Pure deterministic sampler for an `AnimClipDef` at frame `frame` (30 fps).
 * Loops cleanly when `opts?.loop ?? def.loop` is true.
 * Auto-blends first/last 6 frames with neutral when `startsNeutral` / `endsNeutral` is true.
 */
export function sampleClip(
  def: AnimClipDef,
  frame: number,
  opts?: { loop?: boolean; skipNeutralBlend?: boolean }
): ClipPose {
  const safeFrame = Number.isFinite(frame) ? frame : 0;
  const maxF = Math.max(1, def.frames);
  const loop = opts?.loop ?? def.loop;
  const f = loop
    ? ((safeFrame % maxF) + maxF) % maxF
    : Math.min(maxF, Math.max(0, safeFrame));
  const u = loop ? f / maxF : f / maxF;

  const raw = sampleRawClipPose(def, u);
  if (opts?.skipNeutralBlend || loop) return raw;

  const blendSpan = Math.min(AUTO_BLEND_FRAMES, maxF * 0.25);
  let w = 1;
  if (def.startsNeutral && f < blendSpan) {
    w = Math.min(w, f / Math.max(1, blendSpan));
  }
  if (def.endsNeutral && f > maxF - blendSpan) {
    w = Math.min(w, (maxF - f) / Math.max(1, blendSpan));
  }
  return w < 1 ? blendWithNeutral(raw, w) : raw;
}

/**
 * Converts a sampled `ClipPose` into a world-space `Pose3` layered on top of a neutral base.
 * Body-relative hand/foot/pole offsets are transformed with `local()`.
 */
export function applyClip(
  base: Pose3,
  clipPose: ClipPose,
  ctx: {
    turn0: number;
    hips0: V3;
    floorY: number;
    baseFace?: Face;
    overrideFace?: Face;
  }
): Pose3 {
  const turn = ctx.turn0 + clipPose.turn;
  const hips = local(
    ctx.hips0,
    ctx.turn0,
    clipPose.hips.right,
    clipPose.hips.up,
    clipPose.hips.front
  );
  const floorBase: V3 = [ctx.hips0[0], ctx.floorY + ANIM_NEUTRAL_BASE.ankleY, ctx.hips0[2]];

  const footR: Foot = {
    p: local(floorBase, ctx.turn0, clipPose.footR.right, clipPose.footR.up, clipPose.footR.front),
    heading: ctx.turn0 + clipPose.footR.heading,
    toe: clipPose.footR.toe,
  };
  const footL: Foot = {
    p: local(floorBase, ctx.turn0, clipPose.footL.right, clipPose.footL.up, clipPose.footL.front),
    heading: ctx.turn0 + clipPose.footL.heading,
    toe: clipPose.footL.toe,
  };

  // Rotate body-local lean [side, forward] into world XZ axes for skeleton.ts
  const ct = Math.cos(turn);
  const st = Math.sin(turn);
  const leanSide = clipPose.lean[0];
  const leanFwd = clipPose.lean[1];
  const lean: [number, number] = [
    -ct * leanSide + st * leanFwd,
    st * leanSide + ct * leanFwd,
  ];
  const bend: [number, number] = [
    -ct * clipPose.bend[0] + st * clipPose.bend[1],
    st * clipPose.bend[0] + ct * clipPose.bend[1],
  ];

  const dl = (r: number, u: number, fr: number): V3 => local([0, 0, 0], turn, r, u, fr);

  // Compose face via existing `faceChange` in-between drawing
  let face: Face = ctx.overrideFace ? { ...ctx.overrideFace } : { ...(ctx.baseFace ?? base.face) };
  if (!ctx.overrideFace && clipPose.faceTo) {
    const restFace = ctx.baseFace ?? base.face;
    const targetFace = applyExpression(restFace, clipPose.faceTo);
    if (clipPose.faceFrom && clipPose.faceFrom !== clipPose.faceTo && clipPose.faceBlend < 1) {
      const prevFace = applyExpression(restFace, clipPose.faceFrom);
      face = faceChange(prevFace, targetFace, clipPose.faceBlend);
    } else if (clipPose.neutralBlend < 1) {
      face = faceChange(restFace, targetFace, clipPose.neutralBlend);
    } else {
      face = targetFace;
    }
  }

  return {
    ...base,
    hips,
    turn,
    lean,
    bend,
    head: {
      ...base.head,
      turn: (base.head?.turn ?? 0) + clipPose.head.turn,
      tilt: (base.head?.tilt ?? 0) + clipPose.head.tilt,
      dx: (base.head?.dx ?? 0) + clipPose.head.dx,
      dy: (base.head?.dy ?? 0) + clipPose.head.dy,
    },
    footR,
    footL,
    handR: local(ctx.hips0, ctx.turn0, clipPose.handR[0], clipPose.handR[1], clipPose.handR[2]),
    handL: local(ctx.hips0, ctx.turn0, clipPose.handL[0], clipPose.handL[1], clipPose.handL[2]),
    elbowPoleR: dl(clipPose.elbowPoleR[0], clipPose.elbowPoleR[1], clipPose.elbowPoleR[2]),
    elbowPoleL: dl(clipPose.elbowPoleL[0], clipPose.elbowPoleL[1], clipPose.elbowPoleL[2]),
    kneePoleR: dl(clipPose.kneePoleR[0], clipPose.kneePoleR[1], clipPose.kneePoleR[2]),
    kneePoleL: dl(clipPose.kneePoleL[0], clipPose.kneePoleL[1], clipPose.kneePoleL[2]),
    face,
  };
}
