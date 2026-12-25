import { z } from 'zod';
import { ColorSchema, Vec2Schema, Vec3Schema } from '../spec/types';
import type { ModuleDef, ModuleRegistry } from './registry';

const EmptyPropsSchema = z.object({}).strict();

const PrimShapeSchema = z.enum([
  'box',
  'sphere',
  'cylinder',
  'cone',
  'torus',
  'plane',
  'capsule',
]);

const PrimPropsSchema = z
  .object({
    shape: PrimShapeSchema,
    size: Vec3Schema,
    color: ColorSchema,
    rough: z.number().finite().min(0).max(1).optional(),
    metal: z.number().finite().min(0).max(1).optional(),
    emissive: z
      .object({
        color: ColorSchema,
        intensity: z.number().finite().min(0).max(5),
      })
      .strict()
      .optional(),
    outline: z.boolean().optional(),
    segments: z.number().int().min(6).max(48).optional(),
  })
  .strict();

const LightPropsSchema = z
  .object({
    kind: z.enum(['ambient', 'dir', 'point', 'spot']),
    color: ColorSchema,
    intensity: z.number().finite().min(0).max(8),
    castShadow: z.boolean().optional(),
  })
  .strict();

const ImagePropsSchema = z
  .object({
    assetId: z.string().min(1).max(64),
    size: Vec2Schema,
    billboard: z.boolean().optional(),
  })
  .strict();

const GroundPropsSchema = z
  .object({
    color: ColorSchema,
    size: Vec2Schema,
    grid: z.boolean().optional(),
  })
  .strict();

const FxAmountPropsSchema = z
  .object({
    amount: z.number().finite().min(0).max(1),
  })
  .strict();

const FxBloomPropsSchema = z
  .object({
    amount: z.number().finite().min(0).max(1),
    threshold: z.number().finite().min(0).max(2),
  })
  .strict();

const FxTintPropsSchema = z
  .object({
    color: ColorSchema,
    amount: z.number().finite().min(0).max(1),
  })
  .strict();

function estimatePrimTriangles(props: z.infer<typeof PrimPropsSchema>): number {
  const seg = props.segments ?? 16;
  switch (props.shape) {
    case 'box':
      return 12;
    case 'plane':
      return 2;
    case 'cylinder':
    case 'cone':
      return seg * 4;
    case 'sphere':
    case 'capsule':
      return seg * seg * 2;
    case 'torus':
      return seg * seg * 2;
  }
}

export const CORE_MODULE_DEFS: readonly ModuleDef[] = [
  {
    id: 'group',
    kind: 'node',
    version: 1,
    schema: EmptyPropsSchema,
    defaults: {},
    docs: {
      summary: 'Empty container node used to group and animate child nodes together.',
      props: '(none)',
      example: {},
    },
    cost: () => ({ nodes: 1, triangles: 0, draws: 0 }),
    tags: ['core', 'container'],
    packId: 'core',
  },
  {
    id: 'prim',
    kind: 'node',
    version: 1,
    schema: PrimPropsSchema,
    defaults: {
      shape: 'box',
      size: [1, 1, 1],
      color: '$0',
      rough: 0.6,
      metal: 0.05,
    },
    docs: {
      summary: 'Basic 3D primitive mesh (metres) with PBR colour, roughness, metalness, and optional emissive glow.',
      props: 'shape(box|sphere|cylinder|cone|torus|plane|capsule); size:[w,h,d]; color; rough?(0..1); metal?(0..1); emissive?({color,intensity}); outline?; segments?(6..48)',
      example: { shape: 'box', size: [1, 1, 1], color: '$0', rough: 0.4 },
    },
    cost: (raw) => {
      const p = raw as z.infer<typeof PrimPropsSchema>;
      const tris = estimatePrimTriangles(p);
      return { nodes: 1, triangles: p.outline ? tris * 2 : tris, draws: p.outline ? 2 : 1 };
    },
    tags: ['core', 'mesh'],
    packId: 'core',
  },
  {
    id: 'light',
    kind: 'node',
    version: 1,
    schema: LightPropsSchema,
    defaults: {
      kind: 'dir',
      color: '#ffffff',
      intensity: 1.5,
      castShadow: false,
    },
    docs: {
      summary: 'Scene light source (ambient, directional, point, or spot).',
      props: 'kind(ambient|dir|point|spot); color; intensity(0..8); castShadow?',
      example: { kind: 'dir', color: '#ffffff', intensity: 1.8, castShadow: true },
    },
    cost: () => ({ nodes: 1, triangles: 0, draws: 0 }),
    tags: ['core', 'lighting'],
    packId: 'core',
  },
  {
    id: 'image',
    kind: 'node',
    version: 1,
    schema: ImagePropsSchema,
    defaults: {
      assetId: 'img_0',
      size: [1, 1],
      billboard: false,
    },
    docs: {
      summary: 'Flat image plane referencing an entry in spec.assets (no text rendering).',
      props: 'assetId; size:[w,h]; billboard?',
      example: { assetId: 'hero_img', size: [1.5, 1.5], billboard: true },
    },
    cost: () => ({ nodes: 1, triangles: 2, draws: 1 }),
    tags: ['core', 'media'],
    packId: 'core',
  },
  {
    id: 'ground',
    kind: 'node',
    version: 1,
    schema: GroundPropsSchema,
    defaults: {
      color: '$bg',
      size: [12, 12],
      grid: true,
    },
    docs: {
      summary: 'Horizontal floor plane at local origin with optional subtle grid lines.',
      props: 'color; size:[w,d]; grid?',
      example: { color: '#1e293b', size: [10, 10], grid: true },
    },
    cost: (raw) => {
      const p = raw as z.infer<typeof GroundPropsSchema>;
      return { nodes: 1, triangles: 2, draws: p.grid ? 2 : 1 };
    },
    tags: ['core', 'stage'],
    packId: 'core',
  },
  {
    id: 'fx.vignette',
    kind: 'effect',
    version: 1,
    schema: FxAmountPropsSchema,
    defaults: { amount: 0.35 },
    docs: {
      summary: 'Subtle darkening around frame edges.',
      props: 'amount(0..1)',
      example: { amount: 0.35 },
    },
    cost: () => ({ draws: 1 }),
    tags: ['core', 'post'],
    packId: 'core',
  },
  {
    id: 'fx.grain',
    kind: 'effect',
    version: 1,
    schema: FxAmountPropsSchema,
    defaults: { amount: 0.12 },
    docs: {
      summary: 'Fine film grain overlay.',
      props: 'amount(0..1)',
      example: { amount: 0.12 },
    },
    cost: () => ({ draws: 1 }),
    tags: ['core', 'post'],
    packId: 'core',
  },
  {
    id: 'fx.bloom',
    kind: 'effect',
    version: 1,
    schema: FxBloomPropsSchema,
    defaults: { amount: 0.3, threshold: 0.85 },
    docs: {
      summary: 'Glow halo around bright emissive surfaces.',
      props: 'amount(0..1); threshold(0..2)',
      example: { amount: 0.3, threshold: 0.85 },
    },
    cost: () => ({ draws: 2 }),
    tags: ['core', 'post'],
    packId: 'core',
  },
  {
    id: 'fx.tint',
    kind: 'effect',
    version: 1,
    schema: FxTintPropsSchema,
    defaults: { color: '$0', amount: 0.15 },
    docs: {
      summary: 'Full-frame colour wash tint.',
      props: 'color; amount(0..1)',
      example: { color: '$0', amount: 0.15 },
    },
    cost: () => ({ draws: 1 }),
    tags: ['core', 'post'],
    packId: 'core',
  },
];

export function registerCoreModules(registry: ModuleRegistry): void {
  for (const def of CORE_MODULE_DEFS) {
    registry.register(def);
  }
}
