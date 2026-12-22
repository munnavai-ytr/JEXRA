import * as THREE from 'three';
import { z } from 'zod';
import { ANIM_PROPS, type AnimPropHint } from '../animations/clip';
import type { V3 } from '../../kit/character/skeleton';

export const PROP_DEF_VERSION = 1 as const;
export const PROP_ID_RE = /^[a-z][a-zA-Z0-9]{1,23}$/;
export const PROP_HEX_RE = /^#[0-9a-fA-F]{6}$/;

export const PROP_CATEGORIES = [
  'hero',
  'tool',
  'food',
  'vehicle',
  'furniture',
  'sign',
  'money',
  'misc',
] as const;
export type PropCategory = (typeof PROP_CATEGORIES)[number];

export const PROP_SHAPES = [
  'box',
  'cyl',
  'ball',
  'cone',
  'torus',
  'rbox',
  'lathe',
  'capsule',
] as const;
export type PropShape = (typeof PROP_SHAPES)[number];

export const PROP_TONES = ['flat', 'soft', 'deep'] as const;
export type PropTone = (typeof PROP_TONES)[number];

export const PROP_GRIP_MODES = ['one', 'two'] as const;
export type PropGripMode = (typeof PROP_GRIP_MODES)[number];

export const PROP_SOURCES = ['builtin', 'user', 'ai'] as const;
export type PropSource = (typeof PROP_SOURCES)[number];

export interface PropPart {
  shape: PropShape;
  /**
   * Shape dimensions:
   * - box / rbox: [w, h, d]
   * - cyl: [rBottom, h, rTop]
   * - ball: [rx, ry, rz]
   * - cone: [r, h, _]
   * - torus: [R, r, _]
   * - capsule: [r, length, _]
   * - lathe: [scaleX, scaleY, scaleZ] applied to profile
   */
  size: V3;
  pos: V3;
  rot?: V3;
  color: string;
  sheen?: number;
  ink?: boolean;
  /** Rounded-box corner radius (rbox only, default min(w,h,d) * 0.22). */
  round?: number;
  /** Top/bottom rim bevel (cyl only). */
  bevel?: number;
  /** Surface-of-revolution profile `[r, y][]` around Y (lathe only, 3–16 points, r >= 0, ascending y). */
  profile?: [number, number][];
  /** Shading contrast preset (default 'soft'). */
  tone?: PropTone;
  /** Optional second hex color for vertical gradient (bottom `color` -> top `shade2`). */
  shade2?: string;
}

export interface PropGrip {
  mode: PropGripMode;
  pos?: V3;
  rot?: V3;
}

export interface PropDef {
  version: 1;
  id: string;
  name: string;
  blurb: string;
  category: PropCategory;
  tags: string[];
  /** Bounding height in character D units (0.15–3.2). */
  height: number;
  parts: PropPart[];
  grip?: PropGrip;
  hint?: AnimPropHint;
  storyReady: boolean;
  source: PropSource;
}

export interface PropIssue {
  path: string;
  message: string;
}

const finiteNum = (min: number, max: number) => z.number().finite().min(min).max(max);
const posSizeNum = z.number().finite().gt(0).max(10);
const v3Any = z.tuple([finiteNum(-10, 10), finiteNum(-10, 10), finiteNum(-10, 10)]);
const v3Rot = z.tuple([finiteNum(-6.3, 6.3), finiteNum(-6.3, 6.3), finiteNum(-6.3, 6.3)]);
const profilePt = z.tuple([finiteNum(0, 10), finiteNum(-10, 10)]);

export const PropPartSchema: z.ZodType<PropPart> = z
  .object({
    shape: z.enum(PROP_SHAPES),
    size: z.tuple([posSizeNum, posSizeNum, posSizeNum]),
    pos: v3Any,
    rot: v3Rot.optional(),
    color: z.string().regex(PROP_HEX_RE, 'Color must be #RRGGBB hex'),
    sheen: finiteNum(0, 1).optional(),
    ink: z.boolean().optional(),
    round: finiteNum(0.005, 0.3).optional(),
    bevel: finiteNum(0.001, 0.3).optional(),
    profile: z.array(profilePt).min(3).max(16).optional(),
    tone: z.enum(PROP_TONES).optional(),
    shade2: z.string().regex(PROP_HEX_RE, 'Color must be #RRGGBB hex').optional(),
  })
  .strict()
  .superRefine((part, ctx) => {
    if (part.shape === 'lathe') {
      if (!part.profile || part.profile.length < 3) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['profile'],
          message: 'Lathe part requires a profile with 3–16 [r, y] points',
        });
        return;
      }
      for (let i = 1; i < part.profile.length; i++) {
        if (part.profile[i][1] < part.profile[i - 1][1]) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            path: ['profile', i, 1],
            message: 'Lathe profile y values must be ascending',
          });
          break;
        }
      }
      const firstY = part.profile[0][1];
      const lastY = part.profile[part.profile.length - 1][1];
      if (lastY <= firstY) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['profile'],
          message: 'Lathe profile must span positive vertical height',
        });
      }
    } else if (part.profile !== undefined) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['profile'],
        message: 'profile is only valid for lathe parts',
      });
    }
  });

export const PropGripSchema: z.ZodType<PropGrip> = z
  .object({
    mode: z.enum(PROP_GRIP_MODES),
    pos: v3Any.optional(),
    rot: v3Rot.optional(),
  })
  .strict();

export const PropDefSchema: z.ZodType<PropDef> = z
  .object({
    version: z.literal(PROP_DEF_VERSION),
    id: z.string().regex(PROP_ID_RE, 'ID must be 2–24 alphanumeric chars starting with lowercase letter'),
    name: z.string().trim().min(1).max(40),
    blurb: z.string().trim().min(1).max(100),
    category: z.enum(PROP_CATEGORIES),
    tags: z.array(z.string().trim().min(1).max(24)).max(8),
    height: finiteNum(0.15, 3.2),
    parts: z
      .array(PropPartSchema)
      .min(1, 'Prop must have at least 1 part')
      .max(32, 'Prop can have at most 32 parts'),
    grip: PropGripSchema.optional(),
    hint: z.enum(ANIM_PROPS).optional(),
    storyReady: z.boolean(),
    source: z.enum(PROP_SOURCES),
  })
  .strict();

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

export function parsePropDef(
  raw: unknown
): { ok: true; prop: PropDef } | { ok: false; issues: PropIssue[] } {
  const res = PropDefSchema.safeParse(raw);
  if (res.success) return { ok: true, prop: res.data };
  return {
    ok: false,
    issues: res.error.issues.map((zi) => ({
      path: formatPath(zi.path),
      message: zi.message,
    })),
  };
}

function estimatePartsBounds(parts: readonly PropPart[]): { width: number; height: number; depth: number } {
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;

  const m = new THREE.Matrix4();
  const e = new THREE.Euler();
  const lc = new THREE.Vector3();

  for (const part of parts) {
    const [a, b, c] = part.size;
    let hx = a * 0.5;
    let hy = b * 0.5;
    let hz = c * 0.5;
    lc.set(0, 0, 0);

    switch (part.shape) {
      case 'box':
      case 'rbox':
        hx = a * 0.5;
        hy = b * 0.5;
        hz = c * 0.5;
        break;
      case 'cyl': {
        const r = Math.max(a, c);
        hx = r;
        hy = b * 0.5;
        hz = r;
        break;
      }
      case 'cone':
        hx = a;
        hy = b * 0.5;
        hz = a;
        break;
      case 'ball':
        hx = a;
        hy = b;
        hz = c;
        break;
      case 'torus':
        hx = a + b;
        hy = a + b;
        hz = b;
        break;
      case 'capsule':
        hx = a;
        hy = b * 0.5 + a;
        hz = a;
        break;
      case 'lathe': {
        const pts = part.profile ?? [];
        let maxR = 0;
        let ly0 = 0;
        let ly1 = 0;
        if (pts.length > 0) {
          ly0 = pts[0][1];
          ly1 = pts[pts.length - 1][1];
          for (const [r, y] of pts) {
            if (r > maxR) maxR = r;
            if (y < ly0) ly0 = y;
            if (y > ly1) ly1 = y;
          }
        }
        hx = maxR * a;
        hz = maxR * c;
        hy = (ly1 - ly0) * 0.5 * b;
        lc.set(0, (ly0 + ly1) * 0.5 * b, 0);
        break;
      }
    }

    if (part.rot) {
      e.set(part.rot[0], part.rot[1], part.rot[2], 'XYZ');
      m.makeRotationFromEuler(e);
      lc.applyMatrix4(m);
      const te = m.elements;
      const whx = Math.abs(te[0]) * hx + Math.abs(te[4]) * hy + Math.abs(te[8]) * hz;
      const why = Math.abs(te[1]) * hx + Math.abs(te[5]) * hy + Math.abs(te[9]) * hz;
      const whz = Math.abs(te[2]) * hx + Math.abs(te[6]) * hy + Math.abs(te[10]) * hz;
      hx = whx;
      hy = why;
      hz = whz;
    }

    const cx = part.pos[0] + lc.x;
    const cy = part.pos[1] + lc.y;
    const cz = part.pos[2] + lc.z;
    if (cx - hx < minX) minX = cx - hx;
    if (cx + hx > maxX) maxX = cx + hx;
    if (cy - hy < minY) minY = cy - hy;
    if (cy + hy > maxY) maxY = cy + hy;
    if (cz - hz < minZ) minZ = cz - hz;
    if (cz + hz > maxZ) maxZ = cz + hz;
  }

  return {
    width: Math.max(0, maxX - minX),
    height: Math.max(0, maxY - minY),
    depth: Math.max(0, maxZ - minZ),
  };
}

/** Validates a PropDef and returns a list of issues (empty array if valid). */
export function checkProp(def: PropDef | unknown): PropIssue[] {
  const parsed = parsePropDef(def);
  if (!parsed.ok) return parsed.issues;
  const issues: PropIssue[] = [];
  const p = parsed.prop;
  for (let i = 0; i < p.parts.length; i++) {
    const part = p.parts[i];
    if (part.shape === 'torus' && part.size[1] >= part.size[0] * 1.5) {
      issues.push({
        path: `parts[${i}].size`,
        message: 'Torus tube radius is very large compared to ring radius.',
      });
    }
  }
  if (p.grip?.pos) {
    const gy = p.grip.pos[1];
    const minY = p.grip.mode === 'two' ? -p.height - 0.5 : -0.5;
    if (gy < minY || gy > p.height + 0.5) {
      issues.push({
        path: 'grip.pos',
        message: 'Grip vertical position is far outside prop height bounds.',
      });
    }
  }
  if (!p.tags.includes('flat')) {
    const bounds = estimatePartsBounds(p.parts);
    if (bounds.width > 1e-4 && bounds.depth < 0.25 * bounds.width) {
      issues.push({
        path: 'parts',
        message: `Prop depth (${bounds.depth.toFixed(3)}) is less than 0.25 * width (${bounds.width.toFixed(3)}); give it chunky 3D depth or tag it "flat".`,
      });
    }
  }
  return issues;
}
