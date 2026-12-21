import { z } from 'zod';
import type { Hanging, Style3 } from '../kit/character/build';
import type { Hair, Hat } from '../kit/character/hats';
import type { Layer, Mark } from '../kit/character/paint';
import type { Eyes, Face, Mouth } from '../kit/character/skeleton';
import { EXPRESSION_IDS, type ExpressionId } from './expressions';

export const CHARACTER_DEF_VERSION = 1 as const;
export const CHARACTER_ID_RE = /^[a-z][a-z0-9_]{1,23}$/;
export const HEX_COLOR_RE = /^#[0-9A-Fa-f]{6}$/;

export const BODY_PRESET_IDS = [
  'average',
  'tall',
  'short',
  'wide',
  'kid',
  'elder',
  'strong',
] as const;

export type BodyPreset = (typeof BODY_PRESET_IDS)[number];

export interface BodyPresetSpec {
  id: BodyPreset;
  label: string;
  width: number;
  size: number;
}

/** Label + default scale values only (skeleton proportions remain unchanged in E1). */
export const BODY_PRESETS: Record<BodyPreset, BodyPresetSpec> = {
  average: { id: 'average', label: 'Average', width: 1.0, size: 1.0 },
  tall: { id: 'tall', label: 'Tall', width: 0.92, size: 1.1 },
  short: { id: 'short', label: 'Short', width: 1.04, size: 0.9 },
  wide: { id: 'wide', label: 'Wide', width: 1.25, size: 1.0 },
  kid: { id: 'kid', label: 'Kid', width: 0.95, size: 0.78 },
  elder: { id: 'elder', label: 'Elder', width: 0.98, size: 0.95 },
  strong: { id: 'strong', label: 'Strong', width: 1.2, size: 1.08 },
};

export const CHARACTER_TAGS = [
  'hero',
  'villain',
  'kid',
  'elder',
  'worker',
  'official',
  'military',
  'pirate',
  'comic',
] as const;

export type CharacterTag = (typeof CHARACTER_TAGS)[number];

export interface CharacterDef {
  version: 1;
  id: string;
  name: string;
  blurb: string;
  tags: string[];
  body: BodyPreset;
  style: Style3;
  face: Face;
  expressions?: Partial<Record<ExpressionId, Partial<Face>>>;
  source: 'builtin' | 'custom';
}

export interface CharacterIssue {
  path: string;
  message: string;
}

const hexColor = z.string().regex(HEX_COLOR_RE, 'Color must be #RRGGBB');
const finiteNum = (min: number, max: number) => z.number().finite().min(min).max(max);

const LayerSchema: z.ZodType<Layer> = z.discriminatedUnion('t', [
  z.object({ t: z.literal('plain'), color: hexColor }).strict(),
  z.object({ t: z.literal('stripes'), a: hexColor, b: hexColor }).strict(),
  z.object({ t: z.literal('band'), s0: finiteNum(-0.5, 1.8), s1: finiteNum(-0.5, 1.8), color: hexColor }).strict(),
  z
    .object({
      t: z.literal('open'),
      s0: finiteNum(-0.5, 1.8),
      s1: finiteNum(-0.5, 1.8),
      a0: finiteNum(0, Math.PI),
      a1: finiteNum(0, Math.PI),
      inner: hexColor,
    })
    .strict(),
  z
    .object({
      t: z.literal('panel'),
      s0: finiteNum(-0.5, 1.8),
      s1: finiteNum(-0.5, 1.8),
      a: finiteNum(0.02, Math.PI),
      color: hexColor,
    })
    .strict(),
  z
    .object({
      t: z.literal('tail'),
      ang: finiteNum(-Math.PI, Math.PI),
      s0: finiteNum(-0.5, 1.8),
      s1: finiteNum(-0.5, 1.8),
      width: finiteNum(0.01, 1.0),
      color: hexColor,
    })
    .strict(),
  z
    .object({
      t: z.literal('buttons'),
      ang: finiteNum(-Math.PI, Math.PI),
      s0: finiteNum(-0.5, 1.8),
      s1: finiteNum(-0.5, 1.8),
      n: z.number().int().min(1).max(12),
      r: finiteNum(0.005, 0.2),
      color: hexColor,
    })
    .strict(),
  z
    .object({
      t: z.literal('ribs'),
      s0: finiteNum(-0.5, 1.8),
      s1: finiteNum(-0.5, 1.8),
      n: z.number().int().min(1).max(12),
      color: hexColor,
    })
    .strict(),
]);

const HatSchema: z.ZodType<Hat> = z.discriminatedUnion('t', [
  z.object({ t: z.literal('straw'), color: hexColor, band: hexColor }).strict(),
  z.object({ t: z.literal('tricorn'), color: hexColor, trim: hexColor }).strict(),
]);

const HairSchema: z.ZodType<Hair> = z
  .object({
    color: hexColor,
    theta: finiteNum(0.1, Math.PI),
    amp: finiteNum(0, 0.5).optional(),
    spikes: z.number().int().min(0).max(24).optional(),
    tufts: z.number().int().min(0).max(16).optional(),
    vol: finiteNum(0, 0.3).optional(),
    fall: z
      .object({
        phi: finiteNum(-Math.PI, Math.PI),
        width: finiteNum(0.02, 2.0),
        length: finiteNum(0.02, 1.5),
      })
      .strict()
      .optional(),
  })
  .strict();

const MarkSchema: z.ZodType<Mark> = z.discriminatedUnion('t', [
  z.object({ t: z.literal('scar'), side: z.union([z.literal(1), z.literal(-1)]) }).strict(),
  z.object({ t: z.literal('slash'), side: z.union([z.literal(1), z.literal(-1)]) }).strict(),
  z.object({ t: z.literal('patch'), side: z.union([z.literal(1), z.literal(-1)]) }).strict(),
  z.object({ t: z.literal('noEye'), side: z.union([z.literal(1), z.literal(-1)]) }).strict(),
  z.object({ t: z.literal('slashV'), side: z.union([z.literal(1), z.literal(-1)]) }).strict(),
  z.object({ t: z.literal('mustache') }).strict(),
  z.object({ t: z.literal('stitched') }).strict(),
]);

const HangingSchema: z.ZodType<Hanging> = z
  .object({
    t: z.literal('sword'),
    sheath: hexColor,
    grip: hexColor,
    s: finiteNum(-0.2, 1.6),
    ang: finiteNum(-Math.PI, Math.PI),
    out: finiteNum(0, 0.6),
    el: finiteNum(-Math.PI, Math.PI),
    az: finiteNum(-Math.PI, Math.PI).optional(),
  })
  .strict();

export const Style3Schema: z.ZodType<Style3> = z
  .object({
    stripeA: hexColor,
    stripeB: hexColor,
    bandana: hexColor,
    dots: hexColor,
    skin: hexColor,
    skinShade: z.tuple([finiteNum(0, 1.5), finiteNum(0, 1.5), finiteNum(0, 1.5)]),
    button: hexColor.optional(),
    width: finiteNum(0.6, 1.6).optional(),
    clothes: z.array(LayerSchema).max(16).optional(),
    hat: HatSchema.nullable().optional(),
    hair: HairSchema.optional(),
    mark: MarkSchema.optional(),
    seed: z.number().int().min(0).max(999999).optional(),
    hangings: z.array(HangingSchema).max(4).optional(),
    furCollar: z
      .object({
        color: hexColor,
        s: finiteNum(0.4, 1.4).optional(),
        thick: finiteNum(0.05, 0.35).optional(),
      })
      .strict()
      .optional(),
    hook: z.object({ color: hexColor.optional() }).strict().optional(),
    hairs: z.number().int().min(0).max(12).optional(),
    coatTail: z
      .object({
        color: hexColor,
        lining: hexColor.optional(),
        length: finiteNum(0.2, 1.3).optional(),
      })
      .strict()
      .optional(),
    earring: z
      .object({
        side: z.union([z.literal(1), z.literal(-1)]),
        color: hexColor.optional(),
      })
      .strict()
      .optional(),
    size: finiteNum(0.55, 1.45).optional(),
    ponytail: z
      .object({
        color: hexColor,
        band: hexColor,
        az: finiteNum(-Math.PI, Math.PI).optional(),
        length: finiteNum(0.1, 1.0).optional(),
      })
      .strict()
      .optional(),
  })
  .strict();

const EYES_ENUM: [Eyes, ...Eyes[]] = ['moon', 'line', 'chevron', 'O', 'arc', 'blank', 'ring', 'big'];
const MOUTH_ENUM: [Mouth, ...Mouth[]] = ['smirk', 'line', 'wavy', 'teeth', 'o', 'laugh', 'smile', 'talk'];

const MouthShapeSchema = z
  .object({
    w: finiteNum(0.02, 0.4),
    h: finiteNum(0, 0.3),
    teeth: finiteNum(0, 1).optional(),
    tongue: finiteNum(0, 1).optional(),
    round: finiteNum(0, 1).optional(),
  })
  .strict();

const FacePatchFields = {
  eyes: z.enum(EYES_ENUM),
  lid: finiteNum(0, 1).optional(),
  blink: finiteNum(0, 1).optional(),
  mouth: z.enum(MOUTH_ENUM),
  mouthScale: finiteNum(0.2, 2.0).optional(),
  mouthTilt: finiteNum(-0.8, 0.8).optional(),
  mouthX: finiteNum(-0.35, 0.35).optional(),
  mouthOpen: finiteNum(0, 1).optional(),
  brows: z
    .object({
      ang: finiteNum(-0.8, 0.8),
      height: finiteNum(-0.15, 0.2),
    })
    .strict()
    .nullable()
    .optional(),
  eyesY: finiteNum(-0.25, 0.25).optional(),
  talk: MouthShapeSchema.optional(),
  patch: z
    .object({
      p: finiteNum(-1, 1),
      raise: finiteNum(-0.2, 0.2).optional(),
      tilt: finiteNum(-0.8, 0.8).optional(),
    })
    .strict()
    .optional(),
  markEye: z
    .object({
      open: finiteNum(0, 1),
      glow: finiteNum(0, 1).optional(),
      scale: finiteNum(0.3, 2.0).optional(),
      side: z.union([z.literal(1), z.literal(-1)]).optional(),
    })
    .strict()
    .optional(),
  locks: hexColor.optional(),
  cigar: z
    .object({
      t: finiteNum(0, 100000),
      side: z.union([z.literal(1), z.literal(-1)]).optional(),
      ang: finiteNum(-1.0, 1.0).optional(),
      smoke: finiteNum(0, 1).optional(),
      ember: finiteNum(0, 1).optional(),
      nose: finiteNum(0, 1).optional(),
      kind: z.enum(['cigar', 'cigarette']).optional(),
      unlit: z.boolean().optional(),
    })
    .strict()
    .optional(),
  look: z.tuple([finiteNum(-1, 1), finiteNum(-1, 1)]).optional(),
};

export const FaceSchema: z.ZodType<Face> = z.object(FacePatchFields).strict();
const PartialFaceSchema = z.object(FacePatchFields).partial().strict();

const ExpressionsRecordSchema = z
  .object(
    Object.fromEntries(EXPRESSION_IDS.map((id) => [id, PartialFaceSchema.optional()])) as Record<
      ExpressionId,
      z.ZodOptional<typeof PartialFaceSchema>
    >
  )
  .strict();

export const CharacterDefSchema: z.ZodType<CharacterDef> = z
  .object({
    version: z.literal(CHARACTER_DEF_VERSION),
    id: z.string().regex(CHARACTER_ID_RE, 'ID must be 2–24 lowercase chars, digits, or underscore'),
    name: z.string().trim().min(1).max(40),
    blurb: z.string().trim().min(1).max(120),
    tags: z.array(z.string().trim().min(1).max(24)).max(8),
    body: z.enum(BODY_PRESET_IDS),
    style: Style3Schema,
    face: FaceSchema,
    expressions: ExpressionsRecordSchema.optional(),
    source: z.enum(['builtin', 'custom']),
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

export function parseCharacterDef(
  raw: unknown
): { ok: true; def: CharacterDef } | { ok: false; issues: CharacterIssue[] } {
  const res = CharacterDefSchema.safeParse(raw);
  if (res.success) {
    return { ok: true, def: res.data };
  }
  const issues: CharacterIssue[] = res.error.issues.map((zi) => ({
    path: formatPath(zi.path),
    message: zi.message,
  }));
  return { ok: false, issues };
}

/** Deterministic FNV-1a 32-bit hex hash of a character's visual JSON for thumbnail caching. */
export function hashCharacterVisual(def: Pick<CharacterDef, 'style' | 'face' | 'body'>): string {
  const json = JSON.stringify({ body: def.body, style: def.style, face: def.face });
  let h = 0x811c9dc5;
  for (let i = 0; i < json.length; i++) {
    h ^= json.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(16).padStart(8, '0');
}
