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

export const PROP_SHAPES = ['box', 'cyl', 'ball', 'cone', 'torus'] as const;
export type PropShape = (typeof PROP_SHAPES)[number];

export const PROP_GRIP_MODES = ['one', 'two'] as const;
export type PropGripMode = (typeof PROP_GRIP_MODES)[number];

export const PROP_SOURCES = ['builtin', 'user', 'ai'] as const;
export type PropSource = (typeof PROP_SOURCES)[number];

export interface PropPart {
  shape: PropShape;
  /**
   * Shape dimensions:
   * - box: [w, h, d]
   * - cyl: [rBottom, h, rTop]
   * - ball: [rx, ry, rz]
   * - cone: [r, h, _]
   * - torus: [R, r, _]
   */
  size: V3;
  pos: V3;
  rot?: V3;
  color: string;
  sheen?: number;
  ink?: boolean;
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

export const PropPartSchema: z.ZodType<PropPart> = z
  .object({
    shape: z.enum(PROP_SHAPES),
    size: z.tuple([posSizeNum, posSizeNum, posSizeNum]),
    pos: v3Any,
    rot: v3Rot.optional(),
    color: z.string().regex(PROP_HEX_RE, 'Color must be #RRGGBB hex'),
    sheen: finiteNum(0, 1).optional(),
    ink: z.boolean().optional(),
  })
  .strict();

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
      .max(24, 'Prop can have at most 24 parts'),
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
  return issues;
}
