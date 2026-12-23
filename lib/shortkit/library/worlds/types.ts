import { z } from 'zod';

export type V2 = [number, number];
export type V3 = [number, number, number];

export const WORLD_DEF_VERSION = 1 as const;
export const WORLD_ID_RE = /^[a-z][a-z0-9_]{1,23}$/;
export const WORLD_PLACE_KEY_RE = /^[a-z0-9_-]{1,40}$/;
export const MAT_ID_RE = /^[a-z][a-zA-Z0-9]{0,15}$/;
export const WORLD_HEX_RE = /^#[0-9a-fA-F]{6}$/;

export const WORLD_HOURS = ['afternoon', 'night', 'dawn'] as const;
export type WorldHour = (typeof WORLD_HOURS)[number];

export const WORLD_PATTERNS = [
  'none',
  'planks',
  'bricks',
  'tiles',
  'stone',
  'grass',
  'sand',
  'checker',
  'stripes',
  'noise',
  'metal',
] as const;
export type WorldPattern = (typeof WORLD_PATTERNS)[number];

export const WORLD_PRIM_SHAPES = [
  'box',
  'rbox',
  'cyl',
  'cone',
  'ball',
  'capsule',
  'torus',
  'lathe',
  'wedge',
  'plane',
] as const;
export type WorldPrimShape = (typeof WORLD_PRIM_SHAPES)[number];

export const WORLD_LIGHTING_BASES = ['day', 'night', 'dawn', 'indoor'] as const;
export type WorldLightingBase = (typeof WORLD_LIGHTING_BASES)[number];

export const WORLD_WEATHERS = ['clear', 'overcast', 'foggy', 'dusk', 'storm'] as const;
export type WorldWeather = (typeof WORLD_WEATHERS)[number];

export const WORLD_BACKDROP_KINDS = [
  'mountains',
  'hills',
  'city',
  'trees',
  'dunes',
  'sea',
] as const;
export type WorldBackdropKind = (typeof WORLD_BACKDROP_KINDS)[number];

export const WORLD_SOURCES = ['builtin', 'user', 'ai'] as const;
export type WorldSource = (typeof WORLD_SOURCES)[number];

export const WORLD_LIMITS = {
  maxNodes: 60,
  maxGroupDepth: 4,
  minAnchors: 2,
  maxAnchors: 16,
  minMaterials: 1,
  maxMaterials: 32, // updated in E6a
  maxShadingClasses: 12,
  maxPatterned: 10,
  maxStillCams: 6,
  maxPieces: 700,
  maxTriangles: 150_000,
  maxDraws: 90,
  maxLights: 6,
  maxRealLights: 4,
  maxArrayInstances: 200,
  maxScatterCount: 120,
  maxWallOpenings: 6,
  maxPolyPts: 24,
  minSpan: 4,
  maxSpan: 120,
  maxTerrainRes: 48,
  maxWater: 2,
  maxBackdrop: 2,
  maxBackdropTris: 4000,
  maxRefs: 40,
  maxRefDepth: 3,
  maxPatchOps: 40,
  minY: -0.3,
  maxY: 40,
} as const;

export const WORLD_NODE_TAGS = [
  'door',
  'window',
  'table',
  'chair',
  'bed',
  'sofa',
  'counter',
  'car',
  'lamp',
  'tree',
  'building',
  'fence',
  'bench',
  'stairs',
  'roofEdge',
] as const;
export type WorldNodeTag = (typeof WORLD_NODE_TAGS)[number];

export interface Palette {
  id: string;
  name: string;
  base: string;
  base2: string;
  trim: string;
  roof: string;
  accent: string;
  accent2: string;
  ground: string;
  ground2: string;
  foliage: string;
  foliage2: string;
  wood: string;
  metal: string;
  glass: string;
  glow: string;
  sky: string;
}

export interface WorldRecipe {
  generator: string;
  params?: Record<string, unknown>;
  seed: number;
  palette?: string | Palette;
  pos?: V3;
  rot?: V3;
  scale?: number;
  anchors?: boolean;
}

export interface MaterialEmissiveDef {
  color: string;
  intensity: number;
  night?: number;
}

export interface MaterialSwayDef {
  amp: number;
  speed: number;
}

export interface MaterialDef {
  color: string;
  color2?: string;
  pattern?: WorldPattern;
  scale?: number;
  rough?: number;
  emissive?: MaterialEmissiveDef;
  opacity?: number;
  seed?: number;
  sway?: MaterialSwayDef;
  preset?: string;
  role?: string;
}

export interface AnchorDef {
  id: string;
  label: string;
  pos: V3;
  face?: number;
}

export interface StillCamDef {
  id: string;
  label: string;
  pos: V3;
  target: V3;
  fov: number;
}

export interface LightOverrideDef {
  fog?: [number, number];
  fogColor?: string;
  sun?: V3;
  sunStrength?: number;
  sunColor?: string;
  skyFill?: number;
  paintedTop?: string;
  paintedHor?: string;
}

export interface WorldLightingDef {
  base: WorldLightingBase;
  weather?: WorldWeather;
  overrides?: Partial<Record<WorldHour, LightOverrideDef>>;
}

export interface WorldCameraDef {
  box?: {
    x: V2;
    y: V2;
    z: V2;
  };
  inside?: boolean;
}

export interface WorldNodeBase {
  id?: string;
  pos?: V3;
  rot?: V3;
  scale?: number;
  tint?: number;
  tag?: string;
}

export interface GroupNode extends WorldNodeBase {
  t: 'group';
  children: WorldNode[];
}

export interface PrimNode extends WorldNodeBase {
  t: 'prim';
  shape: WorldPrimShape;
  size: V3;
  mat: string;
  round?: number;
  profile?: V2[];
  cast?: boolean;
  receive?: boolean;
  ink?: boolean;
  solid?: boolean;
  color2Mix?: number;
}

export interface ExtrudeNode extends WorldNodeBase {
  t: 'extrude';
  outline: V2[];
  height: number;
  mat: string;
  capMat?: string;
  bevel?: number;
}

export interface SweepNode extends WorldNodeBase {
  t: 'sweep';
  path: V3[];
  profile: 'rect' | 'round';
  size: V2;
  mat: string;
  closed?: boolean;
  segmentsPerUnit?: number;
}

export interface ArrayJitterDef {
  pos?: number;
  rot?: number;
  scale?: number;
  tint?: number;
  seed: number;
}

export interface ArrayNode extends WorldNodeBase {
  t: 'array';
  kind: 'linear' | 'grid' | 'radial';
  count: number | [number, number];
  step?: V3 | V2;
  radius?: number;
  jitter?: ArrayJitterDef;
  child: WorldNode;
}

export interface ScatterRegionDef {
  shape: 'rect' | 'circle';
  center: V2;
  size: V2;
}

export interface ScatterNode extends Omit<WorldNodeBase, 'scale'> {
  t: 'scatter';
  region: ScatterRegionDef;
  count: number;
  seed: number;
  minDist?: number;
  scale?: [number, number];
  yaw?: boolean;
  jitter?: { tint?: number };
  avoid?: ScatterRegionDef[];
  child: WorldNode;
}

export interface TerrainFlatZone {
  center: V2;
  radius: number;
  blend: number;
}

export interface TerrainNode extends WorldNodeBase {
  t: 'terrain';
  size: V2;
  res: number;
  amp: number;
  freq: number;
  octaves: number;
  seed: number;
  flat?: TerrainFlatZone[];
  mat: string;
}

export interface WallOpeningDef {
  kind: 'door' | 'window' | 'arch';
  at: number;
  width: number;
  height: number;
  sill?: number;
}

export interface WallNode extends WorldNodeBase {
  t: 'wall';
  from: V2;
  to: V2;
  height: number;
  thickness: number;
  mat: string;
  trimMat?: string;
  openings?: WallOpeningDef[];
}

export interface RoofNode extends WorldNodeBase {
  t: 'roof';
  kind: 'gable' | 'hip' | 'shed' | 'flat';
  rect: {
    center: V2;
    size: V2;
  };
  baseY: number;
  rise: number;
  overhang: number;
  mat: string;
  ridgeMat?: string;
}

export interface StairsNode extends WorldNodeBase {
  t: 'stairs';
  steps: number;
  width: number;
  rise: number;
  run: number;
  mat: string;
  dir?: number;
}

export interface LightNode extends WorldNodeBase {
  t: 'light';
  kind: 'point' | 'spot';
  color: string;
  intensity: number;
  reach: number;
  nightOnly?: boolean;
  pos: V3;
}

export interface RefNode extends WorldNodeBase {
  t: 'ref';
  gen?: string;
  generator?: string;
  params?: Record<string, unknown>;
  seed?: number;
  palette?: string | Palette;
  anchors?: boolean;
  mat?: string;
}

export interface PropNode extends WorldNodeBase {
  t: 'prop';
  prop: string;
}

export interface WaterNode extends WorldNodeBase {
  t: 'water';
  rect: {
    center: V2;
    size: V2;
  };
  level: number;
  color: string;
  deepColor?: string;
  waveAmp?: number;
  waveSpeed?: number;
  opacity?: number;
}

export interface BackdropNode extends WorldNodeBase {
  t: 'backdrop';
  kind: WorldBackdropKind;
  radius: number;
  height: number;
  color: string;
  seed: number;
}

export type WorldNode =
  | GroupNode
  | PrimNode
  | ExtrudeNode
  | SweepNode
  | ArrayNode
  | ScatterNode
  | TerrainNode
  | WallNode
  | RoofNode
  | StairsNode
  | LightNode
  | WaterNode
  | BackdropNode
  | PropNode
  | RefNode;

export interface WorldMeta {
  placeKey?: string;
  createdBy?: 'ai' | 'user' | 'builtin';
  baseTemplate?: string;
  recipeHash?: string;
}

export interface WorldDef {
  version: typeof WORLD_DEF_VERSION;
  id: string;
  name: string;
  blurb: string;
  tags: string[];
  hours: WorldHour[];
  bounds: {
    x: [number, number];
    z: [number, number];
  };
  palette?: string | Palette;
  lighting?: WorldLightingDef;
  camera?: WorldCameraDef;
  materials: Record<string, MaterialDef>;
  nodes: WorldNode[];
  anchors: AnchorDef[];
  stillCams?: StillCamDef[];
  source: WorldSource;
  storyReady?: boolean;
  generatorVersions?: Record<string, number>;
  recipes?: Record<string, WorldRecipe>;
  meta?: WorldMeta;
}

export type WorldIssueSeverity = 'error' | 'warning' | 'fix';

export interface WorldIssue {
  code: string;
  severity: WorldIssueSeverity;
  path: string;
  message: string;
}

export interface WorldStats {
  pieces: number;
  triangles: number;
  materials: number;
  lights: number;
  draws: number;
  shadingClasses?: number;
  patterned?: number;
}

// ---------- Zod Schemas ----------

const finiteNum = (min: number, max: number) =>
  z.number().finite().min(min).max(max);

const V2Schema = z.tuple([finiteNum(-200, 200), finiteNum(-200, 200)]);
const V3Schema = z.tuple([
  finiteNum(-200, 200),
  finiteNum(-200, 200),
  finiteNum(-200, 200),
]);
const HexSchema = z.string().regex(WORLD_HEX_RE, 'Expected #RRGGBB hex color');
const MatIdSchema = z.string().regex(MAT_ID_RE, 'Invalid material id');

export const PaletteSchema = z
  .object({
    id: z.string().regex(/^[a-zA-Z][a-zA-Z0-9_]{0,31}$/),
    name: z.string().min(1).max(40),
    base: HexSchema,
    base2: HexSchema,
    trim: HexSchema,
    roof: HexSchema,
    accent: HexSchema,
    accent2: HexSchema,
    ground: HexSchema,
    ground2: HexSchema,
    foliage: HexSchema,
    foliage2: HexSchema,
    wood: HexSchema,
    metal: HexSchema,
    glass: HexSchema,
    glow: HexSchema,
    sky: HexSchema,
  })
  .strict();

export const MaterialDefSchema = z
  .object({
    color: HexSchema,
    color2: HexSchema.optional(),
    pattern: z.enum(WORLD_PATTERNS).optional(),
    scale: finiteNum(0.2, 20).optional(),
    rough: finiteNum(0.2, 1).optional(),
    emissive: z
      .object({
        color: HexSchema,
        intensity: finiteNum(0, 5),
        night: finiteNum(0, 5).optional(),
      })
      .strict()
      .optional(),
    opacity: finiteNum(0.1, 1).optional(),
    seed: z.number().int().min(0).max(999_999).optional(),
    sway: z
      .object({
        amp: finiteNum(0, 0.25),
        speed: finiteNum(0.3, 3),
      })
      .strict()
      .optional(),
    preset: z.string().min(1).max(40).optional(),
    role: z.string().min(1).max(24).optional(),
  })
  .strict();

export const MaterialDefLooseSchema = MaterialDefSchema.extend({
  color: HexSchema.optional(),
});

export const AnchorDefSchema = z
  .object({
    id: z.string().regex(/^[a-zA-Z][a-zA-Z0-9_]{0,23}$/),
    label: z.string().min(1).max(36),
    pos: V3Schema,
    face: finiteNum(-Math.PI * 2, Math.PI * 2).optional(),
  })
  .strict();

export const StillCamDefSchema = z
  .object({
    id: z.string().regex(/^[a-zA-Z][a-zA-Z0-9_]{0,23}$/),
    label: z.string().min(1).max(36),
    pos: V3Schema,
    target: V3Schema,
    fov: finiteNum(22, 80),
  })
  .strict();

const NodeBaseFields = {
  id: z.string().regex(/^[a-zA-Z][a-zA-Z0-9_:]{0,47}$/).optional(),
  pos: V3Schema.optional(),
  rot: z
    .tuple([
      finiteNum(-Math.PI * 4, Math.PI * 4),
      finiteNum(-Math.PI * 4, Math.PI * 4),
      finiteNum(-Math.PI * 4, Math.PI * 4),
    ])
    .optional(),
  scale: finiteNum(0.05, 20).optional(),
  tint: finiteNum(-0.12, 0.12).optional(),
  tag: z.string().min(1).max(24).optional(),
};

const ScatterBaseFields = {
  id: NodeBaseFields.id,
  pos: NodeBaseFields.pos,
  rot: NodeBaseFields.rot,
  tint: NodeBaseFields.tint,
  tag: NodeBaseFields.tag,
};

const ScatterRegionSchema = z
  .object({
    shape: z.enum(['rect', 'circle']),
    center: V2Schema,
    size: z.tuple([finiteNum(0.5, 200), finiteNum(0.5, 200)]),
  })
  .strict();

function makeWorldNodeSchema(depth: number, loose: boolean): z.ZodType<WorldNode> {
  const leafNodes = [
    z
      .object({
        t: z.literal('prim'),
        ...NodeBaseFields,
        shape: z.enum(WORLD_PRIM_SHAPES),
        size: z.tuple([finiteNum(0.02, 120), finiteNum(0.005, 80), finiteNum(0.02, 120)]),
        mat: MatIdSchema,
        round: finiteNum(0.002, 1).optional(),
        profile: z
          .array(z.tuple([finiteNum(0, 5), finiteNum(-5, 5)]))
          .min(2)
          .max(24)
          .optional(),
        cast: z.boolean().optional(),
        receive: z.boolean().optional(),
        ink: z.boolean().optional(),
        solid: z.boolean().optional(),
        color2Mix: finiteNum(0, 1).optional(),
      })
      .strict(),
    z
      .object({
        t: z.literal('extrude'),
        ...NodeBaseFields,
        outline: z.array(V2Schema).min(3).max(WORLD_LIMITS.maxPolyPts),
        height: finiteNum(0.02, 40),
        mat: MatIdSchema,
        capMat: MatIdSchema.optional(),
        bevel: finiteNum(0, 0.2).optional(),
      })
      .strict(),
    z
      .object({
        t: z.literal('sweep'),
        ...NodeBaseFields,
        path: z.array(V3Schema).min(2).max(24),
        profile: z.enum(['rect', 'round']),
        size: z.tuple([finiteNum(0.02, 20), finiteNum(0.02, 20)]),
        mat: MatIdSchema,
        closed: z.boolean().optional(),
        segmentsPerUnit: finiteNum(0.5, 8).optional(),
      })
      .strict(),
    z
      .object({
        t: z.literal('terrain'),
        ...NodeBaseFields,
        size: z.tuple([finiteNum(2, 140), finiteNum(2, 140)]),
        res: loose
          ? z.number().int().min(4).max(160)
          : z.number().int().min(4).max(WORLD_LIMITS.maxTerrainRes),
        amp: finiteNum(0, 16),
        freq: finiteNum(0.01, 2),
        octaves: z.number().int().min(1).max(4),
        seed: z.number().int().min(0).max(999_999),
        flat: z
          .array(
            z
              .object({
                center: V2Schema,
                radius: finiteNum(0.2, 60),
                blend: finiteNum(0, 20),
              })
              .strict()
          )
          .max(6)
          .optional(),
        mat: MatIdSchema,
      })
      .strict(),
    z
      .object({
        t: z.literal('wall'),
        ...NodeBaseFields,
        from: V2Schema,
        to: V2Schema,
        height: finiteNum(0.2, 20),
        thickness: finiteNum(0.05, 3),
        mat: MatIdSchema,
        trimMat: MatIdSchema.optional(),
        openings: z
          .array(
            z
              .object({
                kind: z.enum(['door', 'window', 'arch']),
                at: finiteNum(-0.5, 1.5),
                width: finiteNum(0.1, 20),
                height: finiteNum(0.1, 15),
                sill: finiteNum(-1, 15).optional(),
              })
              .strict()
          )
          .max(loose ? 16 : WORLD_LIMITS.maxWallOpenings)
          .optional(),
      })
      .strict(),
    z
      .object({
        t: z.literal('roof'),
        ...NodeBaseFields,
        kind: z.enum(['gable', 'hip', 'shed', 'flat']),
        rect: z
          .object({
            center: V2Schema,
            size: z.tuple([finiteNum(0.5, 60), finiteNum(0.5, 60)]),
          })
          .strict(),
        baseY: finiteNum(0, 35),
        rise: finiteNum(0, 12),
        overhang: finiteNum(0, 2),
        mat: MatIdSchema,
        ridgeMat: MatIdSchema.optional(),
      })
      .strict(),
    z
      .object({
        t: z.literal('stairs'),
        ...NodeBaseFields,
        steps: z.number().int().min(1).max(32),
        width: finiteNum(0.4, 8),
        rise: finiteNum(0.05, 0.5),
        run: finiteNum(0.1, 1.0),
        mat: MatIdSchema,
        dir: finiteNum(-Math.PI * 2, Math.PI * 2).optional(),
      })
      .strict(),
    z
      .object({
        t: z.literal('light'),
        ...NodeBaseFields,
        kind: z.enum(['point', 'spot']),
        color: HexSchema,
        intensity: finiteNum(0.05, 12),
        reach: finiteNum(1, 50),
        nightOnly: z.boolean().optional(),
        pos: V3Schema,
      })
      .strict(),
    z
      .object({
        t: z.literal('water'),
        ...NodeBaseFields,
        rect: z
          .object({
            center: V2Schema,
            size: z.tuple([finiteNum(0.5, 120), finiteNum(0.5, 120)]),
          })
          .strict(),
        level: finiteNum(-2, 20),
        color: HexSchema,
        deepColor: HexSchema.optional(),
        waveAmp: finiteNum(0, 0.25).optional(),
        waveSpeed: finiteNum(0.3, 3).optional(),
        opacity: finiteNum(0.25, 1).optional(),
      })
      .strict(),
    z
      .object({
        t: z.literal('backdrop'),
        ...NodeBaseFields,
        kind: z.enum(WORLD_BACKDROP_KINDS),
        radius: finiteNum(10, 120),
        height: finiteNum(1, 50),
        color: HexSchema,
        seed: z.number().int().min(0).max(999_999),
      })
      .strict(),
    z
      .object({
        t: z.literal('prop'),
        ...NodeBaseFields,
        prop: z.string().min(1).max(40),
      })
      .strict(),
    z
      .object({
        t: z.literal('ref'),
        ...NodeBaseFields,
        gen: z.string().min(1).max(40).optional(),
        generator: z.string().min(1).max(40).optional(),
        params: z.record(z.string(), z.unknown()).optional(),
        seed: z.number().int().min(0).max(999_999).optional(),
        palette: z.union([z.string().min(1).max(40), PaletteSchema]).optional(),
        anchors: z.boolean().optional(),
        mat: MatIdSchema.optional(),
      })
      .strict(),
  ] as const;

  if (depth >= WORLD_LIMITS.maxGroupDepth) {
    return z.discriminatedUnion('t', leafNodes) as unknown as z.ZodType<WorldNode>;
  }

  const childSchema = z.lazy(() => makeWorldNodeSchema(depth + 1, loose));
  const containerNodes = [
    z
      .object({
        t: z.literal('group'),
        ...NodeBaseFields,
        children: z.array(childSchema).max(160),
      })
      .strict(),
    z
      .object({
        t: z.literal('array'),
        ...NodeBaseFields,
        kind: z.enum(['linear', 'grid', 'radial']),
        count: z.union([
          z.number().int().min(1).max(loose ? 1000 : WORLD_LIMITS.maxArrayInstances),
          z.tuple([
            z.number().int().min(1).max(loose ? 100 : WORLD_LIMITS.maxArrayInstances),
            z.number().int().min(1).max(loose ? 100 : WORLD_LIMITS.maxArrayInstances),
          ]),
        ]),
        step: z.union([V3Schema, V2Schema]).optional(),
        radius: finiteNum(0.1, 80).optional(),
        jitter: z
          .object({
            pos: finiteNum(0, 5).optional(),
            rot: finiteNum(0, Math.PI).optional(),
            scale: finiteNum(0, 0.8).optional(),
            tint: finiteNum(0, 0.12).optional(),
            seed: z.number().int().min(0).max(999_999),
          })
          .strict()
          .optional(),
        child: childSchema,
      })
      .strict(),
    z
      .object({
        t: z.literal('scatter'),
        ...ScatterBaseFields,
        region: ScatterRegionSchema,
        count: z
          .number()
          .int()
          .min(1)
          .max(loose ? 1000 : WORLD_LIMITS.maxScatterCount),
        seed: z.number().int().min(0).max(999_999),
        minDist: finiteNum(0, 20).optional(),
        scale: z.tuple([finiteNum(0.2, 5), finiteNum(0.2, 5)]).optional(),
        yaw: z.boolean().optional(),
        jitter: z
          .object({
            tint: finiteNum(0, 0.12).optional(),
          })
          .strict()
          .optional(),
        avoid: z.array(ScatterRegionSchema).max(8).optional(),
        child: childSchema,
      })
      .strict(),
  ] as const;

  return z.discriminatedUnion('t', [
    ...leafNodes,
    ...containerNodes,
  ]) as unknown as z.ZodType<WorldNode>;
}

export const WorldNodeSchema = makeWorldNodeSchema(0, false);
export const WorldNodeLooseSchema = makeWorldNodeSchema(0, true);

function collectMaterialRefs(node: WorldNode, refs: { path: string; id: string }[], path: string) {
  if ('mat' in node && typeof node.mat === 'string') {
    refs.push({ path: `${path}.mat`, id: node.mat });
  }
  if (node.t === 'extrude' && node.capMat) {
    refs.push({ path: `${path}.capMat`, id: node.capMat });
  }
  if (node.t === 'wall' && node.trimMat) {
    refs.push({ path: `${path}.trimMat`, id: node.trimMat });
  }
  if (node.t === 'roof' && node.ridgeMat) {
    refs.push({ path: `${path}.ridgeMat`, id: node.ridgeMat });
  }
  if (node.t === 'group') {
    node.children.forEach((c, idx) => collectMaterialRefs(c, refs, `${path}.children[${idx}]`));
  } else if (node.t === 'array' || node.t === 'scatter') {
    collectMaterialRefs(node.child, refs, `${path}.child`);
  }
}

function makeWorldDefSchema(loose: boolean) {
  const base = z
    .object({
      version: z.literal(WORLD_DEF_VERSION),
      id: z.string().regex(WORLD_ID_RE, 'id must match /^[a-z][a-z0-9_]{1,23}$/'),
      name: z.string().min(1).max(40),
      blurb: z.string().min(1).max(160),
      tags: z.array(z.string().min(1).max(24)).max(8),
      hours: z.array(z.enum(WORLD_HOURS)).min(1).max(3),
      bounds: z
        .object({
          x: V2Schema,
          z: V2Schema,
        })
        .strict()
        .superRefine((b, ctx) => {
          const sx = b.x[1] - b.x[0];
          const sz = b.z[1] - b.z[0];
          if (sx < WORLD_LIMITS.minSpan || sx > WORLD_LIMITS.maxSpan) {
            ctx.addIssue({
              code: 'custom',
              path: ['x'],
              message: `bounds.x span must be between ${WORLD_LIMITS.minSpan} and ${WORLD_LIMITS.maxSpan} m`,
            });
          }
          if (sz < WORLD_LIMITS.minSpan || sz > WORLD_LIMITS.maxSpan) {
            ctx.addIssue({
              code: 'custom',
              path: ['z'],
              message: `bounds.z span must be between ${WORLD_LIMITS.minSpan} and ${WORLD_LIMITS.maxSpan} m`,
            });
          }
        }),
      palette: z.union([z.string().min(1).max(40), PaletteSchema]).optional(),
      lighting: z
        .object({
          base: z.enum(WORLD_LIGHTING_BASES),
          weather: z.enum(WORLD_WEATHERS).optional(),
          overrides: z
            .object({
              afternoon: z
                .object({
                  fog: z.tuple([finiteNum(0, 2000), finiteNum(1, 5000)]).optional(),
                  fogColor: HexSchema.optional(),
                  sun: V3Schema.optional(),
                  sunStrength: finiteNum(0, 12).optional(),
                  sunColor: HexSchema.optional(),
                  skyFill: finiteNum(0, 6).optional(),
                  paintedTop: HexSchema.optional(),
                  paintedHor: HexSchema.optional(),
                })
                .strict()
                .optional(),
              night: z
                .object({
                  fog: z.tuple([finiteNum(0, 2000), finiteNum(1, 5000)]).optional(),
                  fogColor: HexSchema.optional(),
                  sun: V3Schema.optional(),
                  sunStrength: finiteNum(0, 12).optional(),
                  sunColor: HexSchema.optional(),
                  skyFill: finiteNum(0, 6).optional(),
                  paintedTop: HexSchema.optional(),
                  paintedHor: HexSchema.optional(),
                })
                .strict()
                .optional(),
              dawn: z
                .object({
                  fog: z.tuple([finiteNum(0, 2000), finiteNum(1, 5000)]).optional(),
                  fogColor: HexSchema.optional(),
                  sun: V3Schema.optional(),
                  sunStrength: finiteNum(0, 12).optional(),
                  sunColor: HexSchema.optional(),
                  skyFill: finiteNum(0, 6).optional(),
                  paintedTop: HexSchema.optional(),
                  paintedHor: HexSchema.optional(),
                })
                .strict()
                .optional(),
            })
            .strict()
            .optional(),
        })
        .strict()
        .optional(),
      camera: z
        .object({
          box: z
            .object({
              x: V2Schema,
              y: V2Schema,
              z: V2Schema,
            })
            .strict()
            .optional(),
          inside: z.boolean().optional(),
        })
        .strict()
        .optional(),
      materials: z
        .record(MatIdSchema, loose ? MaterialDefLooseSchema : MaterialDefSchema)
        .superRefine((mats, ctx) => {
          const count = Object.keys(mats).length;
          if (count < WORLD_LIMITS.minMaterials || count > (loose ? 96 : WORLD_LIMITS.maxMaterials)) {
            ctx.addIssue({
              code: 'custom',
              message: `materials count must be between ${WORLD_LIMITS.minMaterials} and ${WORLD_LIMITS.maxMaterials}`,
            });
          }
        }),
      nodes: z
        .array(loose ? WorldNodeLooseSchema : WorldNodeSchema)
        .min(1)
        .max(loose ? 120 : WORLD_LIMITS.maxNodes),
      anchors: z
        .array(AnchorDefSchema)
        .min(WORLD_LIMITS.minAnchors)
        .max(WORLD_LIMITS.maxAnchors)
        .superRefine((anchors, ctx) => {
          const seen = new Set<string>();
          anchors.forEach((a, i) => {
            if (seen.has(a.id)) {
              ctx.addIssue({
                code: 'custom',
                path: [i, 'id'],
                message: `Duplicate anchor id "${a.id}"`,
              });
            }
            seen.add(a.id);
          });
        }),
      stillCams: z.array(StillCamDefSchema).max(WORLD_LIMITS.maxStillCams).optional(),
      source: z.enum(WORLD_SOURCES),
      storyReady: z.boolean().optional(),
      generatorVersions: z.record(z.string(), z.number().int().min(1)).optional(),
      recipes: z
        .record(
          z.string(),
          z
            .object({
              generator: z.string().min(1).max(40),
              params: z.record(z.string(), z.unknown()).optional(),
              seed: z.number().int().min(0).max(999_999),
              palette: z.union([z.string().min(1).max(40), PaletteSchema]).optional(),
              pos: V3Schema.optional(),
              rot: z
                .tuple([
                  finiteNum(-Math.PI * 4, Math.PI * 4),
                  finiteNum(-Math.PI * 4, Math.PI * 4),
                  finiteNum(-Math.PI * 4, Math.PI * 4),
                ])
                .optional(),
              scale: finiteNum(0.05, 20).optional(),
              anchors: z.boolean().optional(),
            })
            .strict()
        )
        .optional(),
      meta: z
        .object({
          placeKey: z.string().regex(WORLD_PLACE_KEY_RE, 'placeKey must match /^[a-z0-9_-]{1,40}$/').optional(),
          createdBy: z.enum(['ai', 'user', 'builtin']).optional(),
          baseTemplate: z.string().regex(/^[a-z][a-z0-9_-]{1,39}$/).optional(),
          recipeHash: z.string().regex(/^[a-z0-9]{4,32}$/).optional(),
        })
        .strict()
        .optional(),
    })
    .strict();

  if (loose) {
    return base;
  }

  return base.superRefine((world, ctx) => {
    const matKeys = new Set(Object.keys(world.materials));
    const refs: { path: string; id: string }[] = [];
    world.nodes.forEach((n, idx) => collectMaterialRefs(n, refs, `nodes[${idx}]`));
    for (const r of refs) {
      if (!matKeys.has(r.id)) {
        ctx.addIssue({
          code: 'custom',
          path: [r.path],
          message: `Undefined material "${r.id}"`,
        });
      }
    }
  });
}

export const WorldDefSchema = makeWorldDefSchema(false) as unknown as z.ZodType<WorldDef>;
export const WorldDefLooseSchema = makeWorldDefSchema(true) as unknown as z.ZodType<WorldDef>;

export function formatWorldZodPath(path: readonly PropertyKey[]): string {
  if (path.length === 0) return 'world';
  return path.map((seg) => (typeof seg === 'number' ? `[${seg}]` : String(seg))).join('.');
}

export function parseWorldDef(
  raw: unknown
): { ok: true; world: WorldDef } | { ok: false; issues: WorldIssue[] } {
  const res = WorldDefSchema.safeParse(raw);
  if (res.success) {
    return { ok: true, world: res.data };
  }
  return {
    ok: false,
    issues: res.error.issues.map((zi) => ({
      code: 'SCHEMA_INVALID',
      severity: 'error',
      path: formatWorldZodPath(zi.path),
      message: zi.message,
    })),
  };
}
