import type { V2, WorldNode } from '../types';
import {
  ball,
  blendHex,
  box,
  clampNum,
  cone,
  cyl,
  flatMat,
  lathe,
  microStud,
  patMat,
  pick,
  rbox,
  round3,
  torus,
  varyHex,
} from './helpers';
import type { GeneratorDef } from './types';

const BOULDER_PROFILE: V2[] = [
  [0.2, 0],
  [0.92, 0.18],
  [1.0, 0.52],
  [0.68, 0.88],
  [0.08, 1.0],
];

// ==================== 1. POND ====================

interface PondParams extends Record<string, unknown> {
  radius: number;
  lilyPads: number;
  reeds: boolean;
  stones: number;
}

export const pondGenerator: GeneratorDef<PondParams> = {
  id: 'pond',
  version: 1,
  category: 'nature',
  name: 'Garden Pond',
  blurb: 'Shallow natural pond with pebbled rim, water surface, lily pads, lotus blossoms, cattail reeds, and shore rocks.',
  tags: ['pond', 'water', 'nature', 'park'],
  params: {
    radius: { type: 'number', label: 'Radius (m)', min: 2.2, max: 5.0, step: 0.4, default: 3.4 },
    lilyPads: { type: 'number', label: 'Lily pads', min: 2, max: 8, int: true, default: 5 },
    reeds: { type: 'boolean', label: 'Cattail reeds', default: true },
    stones: { type: 'number', label: 'Rim stones', min: 6, max: 14, int: true, default: 10 },
  },
  defaults: { radius: 3.4, lilyPads: 5, reeds: true, stones: 10 },
  generate(p, ctx) {
    const pal = ctx.palette;
    const R = round3(clampNum(p.radius * (0.94 + ctx.rand(1, 1) * 0.12), 2.0, 5.4));
    const bankMat = patMat(ctx, 'bank', varyHex(pal.ground, ctx, 10, 12, 0.06), 'sand', { role: 'ground', scale: 3.0, rough: 0.94 });
    const stoneMat = patMat(ctx, 'stone', varyHex(pal.ground2, ctx, 11, 12, 0.07), 'stone', { role: 'ground2', scale: 2.2, rough: 0.92 });
    const leafMat = flatMat(ctx, 'leaf', varyHex(pal.foliage, ctx, 12, 16, 0.07), { role: 'foliage', rough: 0.84, sway: { amp: 0.03, speed: 1.5 } });
    const leaf2Mat = flatMat(ctx, 'leaf2', varyHex(pal.foliage2, ctx, 13, 16, 0.07), { role: 'foliage2', rough: 0.86 });
    const blossomMat = flatMat(ctx, 'blossom', varyHex(pick([pal.accent, '#E88AA5', '#F2E5C4'], ctx.rand(14, 1)), ctx, 15, 16, 0.06), { rough: 0.72 });
    const woodMat = flatMat(ctx, 'wood', varyHex(pal.wood, ctx, 16, 10, 0.06), { role: 'wood', rough: 0.9 });

    const nodes: WorldNode[] = [
      // Outer sandy bank + shallow pebble bed
      cyl(bankMat, R + 0.65, 0.1, R + 0.58, [0, -0.04, 0], { solid: false, cast: false }),
      { t: 'water', rect: { center: [0, 0], size: [round3(R * 1.9), round3(R * 1.78)] }, color: blendHex(pal.glass, '#3E91AB', 0.45), level: 0.03, waveAmp: 0.025, waveSpeed: 1.0 },
    ];

    // Ring of shore stones
    for (let i = 0; i < p.stones; i++) {
      const a = (i / p.stones) * Math.PI * 2 + (ctx.rand(20 + i, 1) - 0.5) * 0.25;
      const dist = R * (0.94 + ctx.rand(20 + i, 2) * 0.14);
      const sx = 0.36 + ctx.rand(20 + i, 3) * 0.38;
      const sy = 0.18 + ctx.rand(20 + i, 4) * 0.22;
      if (i % 3 === 0) {
        nodes.push(lathe(stoneMat, sx, sy, sx * 0.85, BOULDER_PROFILE, [Math.cos(a) * dist, -0.02, Math.sin(a) * dist], { tint: (ctx.rand(20 + i, 5) - 0.5) * 0.14, solid: false }));
      } else {
        nodes.push(rbox(stoneMat, [sx * 1.4, sy, sx * 1.1], [Math.cos(a) * dist, sy * 0.35, Math.sin(a) * dist], { rot: [0, a, 0], round: sy * 0.4, tint: (ctx.rand(20 + i, 5) - 0.5) * 0.12, solid: false }));
      }
      if (i % 2 === 0) {
        nodes.push(microStud(i % 4 === 0 ? stoneMat : leaf2Mat, 0.12 + ctx.rand(20 + i, 6) * 0.07, [Math.cos(a + 0.16) * (dist + 0.3), 0.05, Math.sin(a + 0.16) * (dist + 0.3)], { tint: (i - 4) * 0.03 }));
      }
    }

    // Lily pads & blossoms
    for (let i = 0; i < p.lilyPads; i++) {
      const a = (i / p.lilyPads) * Math.PI * 2 + ctx.rand(40 + i, 1) * 0.8;
      const d = R * (0.28 + ctx.rand(40 + i, 2) * 0.42);
      const r = 0.2 + ctx.rand(40 + i, 3) * 0.14;
      nodes.push(cyl(i % 2 === 0 ? leafMat : leaf2Mat, r, 0.04, r, [Math.cos(a) * d, 0.04, Math.sin(a) * d], { tint: (i - 2) * 0.04, solid: false, cast: false }));
      if (i % 2 === 0) {
        nodes.push(rbox(blossomMat, [0.13, 0.09, 0.13], [Math.cos(a) * d, 0.09, Math.sin(a) * d], { round: 0.04, solid: false, cast: false, ink: false }));
      }
    }

    if (p.reeds) {
      for (let i = 0; i < 6; i++) {
        const a = 0.4 + i * 0.28 + ctx.rand(60 + i, 1) * 0.2;
        const d = R * 0.88;
        const h = 0.85 + ctx.rand(60 + i, 2) * 0.48;
        nodes.push(cyl(leaf2Mat, 0.03, h, 0.02, [Math.cos(a) * d, h * 0.48, Math.sin(a) * d], { rot: [0.08, 0, -0.06], solid: false }));
        nodes.push(cyl(woodMat, 0.045, 0.22, 0.04, [Math.cos(a) * d, h * 0.78, Math.sin(a) * d], { solid: false }));
      }
    }

    return {
      nodes,
      materials: {},
      anchors: [{ id: 'bank', label: 'Pond Bank', pos: [0, 0, R + 1.0], face: Math.PI }],
      tags: ['pond', 'water', 'nature'],
      footprint: { w: round3((R + 0.8) * 2), d: round3((R + 0.8) * 2) },
    };
  },
};

// ==================== 2. LANDSCAPE ====================

interface LandscapeParams extends Record<string, unknown> {
  size: number;
  hills: number;
  trees: number;
  rocks: boolean;
}

export const landscapeGenerator: GeneratorDef<LandscapeParams> = {
  id: 'landscape',
  version: 1,
  category: 'nature',
  name: 'Rolling Hills',
  blurb: 'Low rolling meadow terrain with scattered boulders, wildflowers, shrubs, and background tree tufts.',
  tags: ['landscape', 'meadow', 'nature', 'hills'],
  params: {
    size: { type: 'number', label: 'Span (m)', min: 14, max: 28, step: 2, default: 20 },
    hills: { type: 'number', label: 'Hill height', min: 0.5, max: 2.4, step: 0.2, default: 1.2 },
    trees: { type: 'number', label: 'Edge trees', min: 2, max: 6, int: true, default: 4 },
    rocks: { type: 'boolean', label: 'Field stones', default: true },
  },
  defaults: { size: 20, hills: 1.2, trees: 4, rocks: true },
  generate(p, ctx) {
    const pal = ctx.palette;
    const S = round3(clampNum(p.size, 12, 30));
    const grassMat = patMat(ctx, 'grass', varyHex(pal.foliage, ctx, 10, 12, 0.06), 'grass', { role: 'foliage', scale: 4.5, rough: 0.94, seed: ctx.seed });
    const leaf2Mat = flatMat(ctx, 'leaf2', varyHex(pal.foliage2, ctx, 11, 16, 0.07), { role: 'foliage2', rough: 0.88, sway: { amp: 0.035, speed: 1.3 } });
    const barkMat = flatMat(ctx, 'bark', varyHex(pal.wood, ctx, 12, 10, 0.06), { role: 'wood', rough: 0.92 });
    const stoneMat = patMat(ctx, 'stone', varyHex(pal.ground2, ctx, 13, 10, 0.06), 'stone', { role: 'ground2', scale: 2.4, rough: 0.92 });
    const flowerMat = flatMat(ctx, 'flower', varyHex(pick([pal.accent, pal.accent2, '#F2C94C'], ctx.rand(14, 1)), ctx, 15, 18, 0.06), { rough: 0.78 });

    const nodes: WorldNode[] = [
      {
        t: 'terrain',
        size: [S, S],
        res: 20,
        amp: p.hills,
        freq: round3(0.14 + ctx.rand(1, 1) * 0.05),
        octaves: 2,
        seed: ctx.seed,
        mat: grassMat,
        flat: [{ center: [0, 0], radius: 4.5, blend: 2.0 }],
        pos: [0, 0, 0],
      },
    ];

    // Stylized mound shrubs & wildflower dots
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2 + ctx.rand(20 + i, 1) * 0.4;
      const d = 4.2 + ctx.rand(20 + i, 2) * (S * 0.24);
      const sx = 0.65 + ctx.rand(20 + i, 3) * 0.4;
      nodes.push(rbox(leaf2Mat, [sx, 0.42, sx * 0.85], [Math.cos(a) * d, 0.18, Math.sin(a) * d], { round: 0.18, tint: (i - 3.5) * 0.03, solid: false }));
      nodes.push(microStud(flowerMat, 0.12, [Math.cos(a) * (d - 0.5), 0.08, Math.sin(a) * (d - 0.5)], { tint: (i - 3) * 0.04 }));
    }

    // Distant perimeter trees
    for (let i = 0; i < p.trees; i++) {
      const a = Math.PI + (i / Math.max(1, p.trees - 1)) * Math.PI * 0.9 - Math.PI * 0.45 + (ctx.rand(40 + i, 1) - 0.5) * 0.25;
      const d = S * 0.36;
      const tx = Math.cos(a) * d;
      const tz = Math.sin(a) * d;
      nodes.push(cyl(barkMat, 0.24, 2.2, 0.16, [tx, 1.1, tz], { solid: true, tag: 'tree' }));
      nodes.push(cone(leaf2Mat, 1.35, 2.6, [tx, 3.0, tz], { tint: (i - 1.5) * 0.05, solid: false }));
    }

    if (p.rocks) {
      for (let i = 0; i < 4; i++) {
        const a = ctx.rand(50 + i, 1) * Math.PI * 2;
        const d = 3.6 + ctx.rand(50 + i, 2) * 3.8;
        nodes.push(lathe(stoneMat, 0.52, 0.44, 0.46, BOULDER_PROFILE, [Math.cos(a) * d, -0.02, Math.sin(a) * d], { tint: (i - 1.5) * 0.06, solid: false }));
        nodes.push(microStud(stoneMat, 0.14, [Math.cos(a) * (d + 0.55), 0.06, Math.sin(a) * (d + 0.55)], { tint: 0.05 }));
      }
    }

    return {
      nodes,
      materials: {},
      anchors: [{ id: 'meadow', label: 'Meadow Spot', pos: [0, 0, 0], face: 0 }],
      tags: ['landscape', 'nature', 'meadow'],
      footprint: { w: S, d: S },
    };
  },
};

// ==================== 3. CROP FIELD ====================

interface CropFieldParams extends Record<string, unknown> {
  width: number;
  depth: number;
  rows: number;
  crop: 'wheat' | 'corn' | 'veg';
  scarecrow: boolean;
}

export const cropFieldGenerator: GeneratorDef<CropFieldParams> = {
  id: 'cropField',
  version: 1,
  category: 'nature',
  name: 'Crop Field',
  blurb: 'Furrowed farm plot with neat rows of wheat, corn, or vegetables, wooden edge posts, watering can, and scarecrow.',
  tags: ['farm', 'crop', 'field', 'nature', 'village'],
  params: {
    width: { type: 'number', label: 'Width (m)', min: 6, max: 14, step: 1, default: 9 },
    depth: { type: 'number', label: 'Depth (m)', min: 5, max: 11, step: 1, default: 7 },
    rows: { type: 'number', label: 'Crop rows', min: 3, max: 7, int: true, default: 5 },
    crop: { type: 'enum', label: 'Crop', options: ['wheat', 'corn', 'veg'], default: 'wheat' },
    scarecrow: { type: 'boolean', label: 'Scarecrow', default: true },
  },
  defaults: { width: 9, depth: 7, rows: 5, crop: 'wheat', scarecrow: true },
  generate(p, ctx) {
    const pal = ctx.palette;
    const W = round3(clampNum(p.width * (0.94 + ctx.rand(1, 1) * 0.12), 5.5, 15));
    const D = round3(clampNum(p.depth * (0.94 + ctx.rand(2, 1) * 0.12), 4.5, 12));
    const soilMat = patMat(ctx, 'soil', varyHex(pal.ground2, ctx, 10, 10, 0.06), 'noise', { role: 'ground2', scale: 3.0, rough: 0.96, seed: ctx.seed });
    const woodMat = flatMat(ctx, 'wood', varyHex(pal.wood, ctx, 11, 10, 0.06), { role: 'wood', rough: 0.86 });
    const cropHex = p.crop === 'wheat' ? '#D6AE4B' : p.crop === 'corn' ? pal.foliage : pal.foliage2;
    const cropMat = flatMat(ctx, 'crop', varyHex(cropHex, ctx, 12, 14, 0.07), { rough: 0.88, sway: { amp: 0.04, speed: 1.6 } });
    const accentMat = flatMat(ctx, 'accent', varyHex(pal.accent, ctx, 13, 18, 0.07), { role: 'accent', rough: 0.78 });
    const trimMat = flatMat(ctx, 'trim', varyHex(pal.trim, ctx, 14, 8, 0.05), { role: 'trim', rough: 0.84 });

    const nodes: WorldNode[] = [
      rbox(soilMat, [W, 0.14, D], [0, -0.02, 0], { round: 0.03, solid: false, cast: false }),
    ];

    const rowH = p.crop === 'corn' ? 1.25 : p.crop === 'wheat' ? 0.82 : 0.36;
    for (let i = 0; i < p.rows; i++) {
      const rz = -D * 0.38 + (p.rows > 1 ? (i / (p.rows - 1)) * (D * 0.76) : 0);
      // Tilled soil mound
      nodes.push(rbox(soilMat, [W - 0.6, 0.16, 0.62], [0, 0.08, rz], { round: 0.06, tint: (i % 2 === 0 ? -0.06 : 0.03), solid: false, cast: false }));
      // Crop tufts
      const tufts = Math.max(4, Math.floor(W / 1.5));
      for (let j = 0; j < tufts; j++) {
        const tx = -W * 0.4 + (tufts > 1 ? (j / (tufts - 1)) * (W * 0.8) : 0);
        const h = rowH * (0.86 + ctx.rand(i * 20 + j, 1) * 0.26);
        nodes.push(rbox(cropMat, [p.crop === 'veg' ? 0.42 : 0.32, h, p.crop === 'veg' ? 0.38 : 0.28], [tx, 0.12 + h * 0.5, rz], { round: 0.1, tint: (ctx.rand(i * 20 + j, 2) - 0.5) * 0.12, solid: false }));
        if (p.crop === 'veg' && (i + j) % 2 === 0) {
          nodes.push(microStud(accentMat, 0.13, [tx + 0.1, 0.24, rz + 0.08], { tint: (j - 2) * 0.04 }));
        }
      }
    }

    // Corner wooden fence posts
    for (const sx of [-1, 1]) {
      for (const sz of [-1, 1]) {
        nodes.push(cyl(woodMat, 0.09, 0.92, 0.08, [sx * (W * 0.5 - 0.18), 0.46, sz * (D * 0.5 - 0.18)], { solid: false }));
      }
    }

    if (p.scarecrow) {
      const scSide = ctx.rand(30, 1) > 0.5 ? 1 : -1;
      const sx = scSide * 1.4;
      const sz = -0.2;
      nodes.push(cyl(woodMat, 0.06, 1.9, 0.05, [sx, 0.95, sz], { solid: true }));
      nodes.push(rbox(woodMat, [1.35, 0.08, 0.08], [sx, 1.38, sz], { round: 0.02, solid: false }));
      nodes.push(rbox(accentMat, [0.58, 0.56, 0.22], [sx, 1.24, sz], { round: 0.06, solid: false }));
      nodes.push(ball(trimMat, 0.2, 0.22, 0.2, [sx, 1.72, sz], { solid: false }));
      nodes.push(cone(woodMat, 0.36, 0.32, [sx, 1.98, sz], { tint: -0.05, solid: false }));
    }

    // Small clods/pebbles for micro detail
    for (let i = 0; i < 6; i++) {
      nodes.push(microStud(i % 2 === 0 ? soilMat : trimMat, 0.12, [-W * 0.4 + i * (W * 0.15), 0.06, D * 0.46], { tint: (i - 2.5) * 0.04 }));
    }

    return {
      nodes,
      materials: {},
      anchors: [{ id: 'edge', label: 'Field Edge', pos: [0, 0, D * 0.5 + 0.9], face: Math.PI }],
      tags: ['farm', 'crop', 'nature'],
      footprint: { w: W, d: D },
    };
  },
};

// ==================== 4. CAMPSITE ====================

interface CampsiteParams extends Record<string, unknown> {
  radius: number;
  tentStyle: 'aframe' | 'dome' | 'canvas';
  logs: boolean;
  trees: boolean;
}

export const campsiteGenerator: GeneratorDef<CampsiteParams> = {
  id: 'campsite',
  version: 1,
  category: 'nature',
  name: 'Campsite',
  blurb: 'Cozy camp clearing composing a tent, stone-ring campfire with glowing embers, log benches, and pine backdrop.',
  tags: ['camp', 'nature', 'forest', 'night'],
  params: {
    radius: { type: 'number', label: 'Radius (m)', min: 4.5, max: 7.5, step: 0.5, default: 5.5 },
    tentStyle: { type: 'enum', label: 'Tent style', options: ['aframe', 'dome', 'canvas'], default: 'aframe' },
    logs: { type: 'boolean', label: 'Log seats', default: true },
    trees: { type: 'boolean', label: 'Pine edge', default: true },
  },
  defaults: { radius: 5.5, tentStyle: 'aframe', logs: true, trees: true },
  generate(p, ctx) {
    const pal = ctx.palette;
    const R = round3(clampNum(p.radius, 4.2, 8.0));
    const dirtMat = patMat(ctx, 'dirt', varyHex(pal.ground2, ctx, 10, 10, 0.06), 'sand', { role: 'ground2', scale: 3.0, rough: 0.95 });
    const stoneMat = flatMat(ctx, 'stone', varyHex(pal.ground, ctx, 11, 10, 0.06), { role: 'ground', rough: 0.92 });
    const woodMat = patMat(ctx, 'wood', varyHex(pal.wood, ctx, 12, 10, 0.06), 'planks', { role: 'wood', scale: 1.8, rough: 0.9 });
    const fireMat = flatMat(ctx, 'fire', '#F29132', {
      rough: 0.35,
      emissive: { color: '#FF9838', intensity: 0.95, night: 2.6 },
    });
    const leafMat = flatMat(ctx, 'leaf', varyHex(pal.foliage, ctx, 13, 14, 0.06), { role: 'foliage', rough: 0.88 });

    const tentX = (ctx.rand(1, 1) > 0.5 ? -1 : 1) * 2.1;
    const nodes: WorldNode[] = [
      // Packed dirt clearing
      cyl(dirtMat, R, 0.08, R - 0.1, [0, -0.02, 0], { solid: false, cast: false }),
      // Campfire stone ring
      ...Array.from({ length: 8 }, (_, i) => {
        const a = (i / 8) * Math.PI * 2;
        return rbox(stoneMat, [0.28, 0.2, 0.24], [Math.cos(a) * 0.65, 0.09, Math.sin(a) * 0.65], { rot: [0, a, 0], round: 0.08, tint: (i - 3.5) * 0.04, solid: false });
      }),
      // Crossed firewood + flame core + night point light
      cyl(woodMat, 0.06, 0.8, 0.05, [0, 0.12, 0], { rot: [0.4, 0.3, Math.PI * 0.5], solid: false }),
      cyl(woodMat, 0.06, 0.8, 0.05, [0, 0.14, 0], { rot: [-0.4, -0.5, Math.PI * 0.5], solid: false }),
      cone(fireMat, 0.24, 0.46, [0, 0.32, 0], { solid: false }),
      cone(fireMat, 0.16, 0.32, [0.06, 0.38, -0.04], { tint: 0.1, solid: false }),
      { t: 'light', kind: 'point', color: '#FFA447', intensity: 2.2, reach: 10, nightOnly: true, pos: [0, 0.58, 0] },
      // Nested tent via ctx.call
      ctx.call('tent', { style: p.tentStyle, size: 1.0, stakes: true, lantern: false }, { pos: [tentX, 0, -1.85], rot: [0, tentX > 0 ? -0.55 : 0.55, 0] }),
    ];

    if (p.logs) {
      nodes.push(cyl(woodMat, 0.22, 1.85, 0.2, [-0.1, 0.2, 1.9], { rot: [0, 0.05, Math.PI * 0.5], solid: true, tag: 'bench' }));
      nodes.push(cyl(woodMat, 0.2, 1.5, 0.19, [-tentX * 0.9, 0.19, 0.15], { rot: [Math.PI * 0.5, 0, 0.25], solid: true }));
    }

    if (p.trees) {
      for (const [tx, tz] of [[-R * 0.72, -R * 0.55], [R * 0.7, -R * 0.58]]) {
        nodes.push(cyl(woodMat, 0.24, 2.2, 0.16, [tx, 1.1, tz], { solid: true, tag: 'tree' }));
        nodes.push(cone(leafMat, 1.35, 2.4, [tx, 2.9, tz], { tint: tx > 0 ? 0.05 : -0.04, solid: false }));
      }
    }

    for (let i = 0; i < 6; i++) {
      const a = ctx.rand(30 + i, 1) * Math.PI * 2;
      nodes.push(microStud(i % 2 === 0 ? stoneMat : woodMat, 0.12, [Math.cos(a) * 1.4, 0.06, Math.sin(a) * 1.4], { tint: (i - 2.5) * 0.04 }));
    }

    return {
      nodes,
      materials: {},
      anchors: [
        { id: 'fire', label: 'By Fire', pos: [0, 0, 1.2], face: Math.PI },
        { id: 'tentFront', label: 'Outside Tent', pos: [tentX * 0.7, 0, -0.2], face: 0 },
      ],
      tags: ['camp', 'nature', 'night'],
      footprint: { w: round3(R * 2), d: round3(R * 2) },
    };
  },
};

// ==================== 5. BEACH ====================

interface BeachParams extends Record<string, unknown> {
  width: number;
  depth: number;
  palms: number;
  umbrella: boolean;
}

export const beachGenerator: GeneratorDef<BeachParams> = {
  id: 'beach',
  version: 1,
  category: 'nature',
  name: 'Beach Cove',
  blurb: 'Sunny sandy shore curving into turquoise sea water, with palm trees, beach umbrella, lounge mat, and seashells.',
  tags: ['beach', 'sand', 'water', 'nature'],
  params: {
    width: { type: 'number', label: 'Width (m)', min: 10, max: 20, step: 2, default: 14 },
    depth: { type: 'number', label: 'Depth (m)', min: 8, max: 14, step: 1, default: 10 },
    palms: { type: 'number', label: 'Palm trees', min: 1, max: 4, int: true, default: 2 },
    umbrella: { type: 'boolean', label: 'Beach umbrella', default: true },
  },
  defaults: { width: 14, depth: 10, palms: 2, umbrella: true },
  generate(p, ctx) {
    const pal = ctx.palette;
    const W = round3(clampNum(p.width, 9, 22));
    const D = round3(clampNum(p.depth, 7, 16));
    const sandMat = patMat(ctx, 'sand', varyHex(blendHex(pal.ground, '#DFC48C', 0.6), ctx, 10, 10, 0.05), 'sand', { role: 'ground', scale: 4.0, rough: 0.94, seed: ctx.seed });
    const barkMat = patMat(ctx, 'bark', varyHex(pal.wood, ctx, 11, 10, 0.05), 'planks', { role: 'wood', scale: 1.4, rough: 0.9 });
    const leafMat = flatMat(ctx, 'leaf', varyHex(pal.foliage, ctx, 12, 16, 0.07), { role: 'foliage', rough: 0.85, sway: { amp: 0.04, speed: 1.4 } });
    const accentMat = flatMat(ctx, 'accent', varyHex(pal.accent, ctx, 13, 18, 0.07), { role: 'accent', rough: 0.82 });
    const trimMat = flatMat(ctx, 'trim', varyHex(pal.trim, ctx, 14, 8, 0.05), { role: 'trim', rough: 0.82 });
    const stoneMat = flatMat(ctx, 'stone', varyHex(pal.ground2, ctx, 15, 10, 0.05), { role: 'ground2', rough: 0.92 });

    const nodes: WorldNode[] = [
      // Sand beach slope + shallow water
      rbox(sandMat, [W, 0.24, D * 0.68], [0, -0.02, -D * 0.16], { round: 0.08, solid: false, cast: false }),
      { t: 'water', rect: { center: [0, round3(D * 0.34)], size: [W + 4, round3(D * 0.56)] }, color: blendHex(pal.glass, '#3A8FB2', 0.6), level: 0.02, waveAmp: 0.04, waveSpeed: 1.1 },
      // Foam stripe line
      rbox(trimMat, [W, 0.03, 0.32], [0, 0.03, D * 0.14], { round: 0.015, tint: 0.06, solid: false, cast: false }),
    ];

    // Palms along back edge
    for (let i = 0; i < p.palms; i++) {
      const px = -W * 0.32 + (p.palms > 1 ? (i / (p.palms - 1)) * (W * 0.64) : 0) + (ctx.rand(20 + i, 1) - 0.5) * 0.8;
      const pz = -D * 0.3 + (ctx.rand(20 + i, 2) - 0.5) * 0.8;
      const lean = (i % 2 === 0 ? 1 : -1) * 0.18;
      nodes.push(cyl(barkMat, 0.22, 3.6, 0.14, [px, 1.8, pz], { rot: [0.06, 0, lean], solid: true, tag: 'tree' }));
      for (let f = 0; f < 5; f++) {
        const a = (f / 5) * Math.PI * 2 + ctx.rand(30 + i, f) * 0.3;
        nodes.push(rbox(leafMat, [1.6, 0.1, 0.42], [px - lean * 1.8 + Math.cos(a) * 0.72, 3.55, pz + Math.sin(a) * 0.72], { rot: [0, -a, -0.35], round: 0.04, tint: (f - 2) * 0.04, solid: false }));
      }
    }

    if (p.umbrella) {
      const ux = (ctx.rand(40, 1) > 0.5 ? 1 : -1) * 1.8;
      const uz = -0.6;
      nodes.push(cyl(trimMat, 0.04, 2.2, 0.035, [ux, 1.1, uz], { rot: [0.08, 0, 0.1], solid: false }));
      nodes.push(cone(accentMat, 1.25, 0.52, [ux - 0.1, 2.15, uz + 0.08], { rot: [0.08, 0, 0.1], solid: false }));
      nodes.push(rbox(trimMat, [0.95, 0.05, 1.65], [ux + 0.65, 0.12, uz + 0.1], { round: 0.02, solid: false, cast: false }));
    }

    // Coastal boulders & seashells (< 0.25 m)
    nodes.push(lathe(stoneMat, 0.75, 0.6, 0.62, BOULDER_PROFILE, [-W * 0.4, 0, -0.4], { tint: -0.04, solid: true }));
    for (let i = 0; i < 6; i++) {
      nodes.push(microStud(i % 2 === 0 ? trimMat : accentMat, 0.11, [-W * 0.34 + i * (W * 0.13), 0.11, D * 0.04 + (ctx.rand(50 + i, 1) - 0.5) * 0.6], { tint: (i - 2.5) * 0.04 }));
    }

    return {
      nodes,
      materials: {},
      anchors: [
        { id: 'shore', label: 'Shoreline', pos: [0, 0.1, 0.2], face: 0 },
        { id: 'backSand', label: 'Under Palms', pos: [-1.4, 0.1, -1.8], face: 0 },
      ],
      tags: ['beach', 'nature', 'water'],
      footprint: { w: W, d: D },
    };
  },
};
