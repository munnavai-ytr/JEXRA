import type { AnchorDef, V2, WorldNode } from '../types';
import {
  blendHex,
  box,
  clampNum,
  cone,
  cyl,
  doorUnit,
  flatMat,
  lathe,
  microStud,
  patMat,
  pick,
  rbox,
  round3,
  torus,
  varyHex,
  windowUnit,
} from './helpers';
import type { GeneratorDef } from './types';

const CROWN_PROFILE: V2[] = [
  [0.05, 0],
  [0.72, 0.14],
  [1.0, 0.48],
  [0.78, 0.84],
  [0.04, 1.0],
];

// ==================== 10. ROAD ====================

interface RoadParams extends Record<string, unknown> {
  length: number;
  width: number;
  sidewalks: boolean;
  crosswalk: boolean;
  kind?: 'asphalt' | 'dirt' | 'rail';
}

export const roadGenerator: GeneratorDef<RoadParams> = {
  id: 'road',
  version: 1,
  category: 'urban',
  name: 'Road Segment',
  blurb: 'Street segment (asphalt, dirt lane, or rail track) with raised sidewalks, curbstones, markings, and wear.',
  tags: ['road', 'street', 'urban', 'asphalt', 'rail'],
  params: {
    length: { type: 'number', label: 'Length (m)', min: 6, max: 20, step: 2, default: 12 },
    width: { type: 'number', label: 'Lane width', min: 3.6, max: 7, step: 0.4, default: 5.2 },
    sidewalks: { type: 'boolean', label: 'Sidewalks', default: true },
    crosswalk: { type: 'boolean', label: 'Crosswalk', default: true },
    kind: { type: 'enum', label: 'Kind', options: ['asphalt', 'dirt', 'rail'], default: 'asphalt' },
  },
  defaults: {
    length: 12,
    width: 5.2,
    sidewalks: true,
    crosswalk: true,
    kind: 'asphalt',
  },
  generate(p, ctx) {
    const pal = ctx.palette;
    const L = round3(clampNum(p.length, 6, 22));
    const W = round3(clampNum(p.width, 3.6, 8));
    const swW = 1.65;
    const kind = p.kind ?? 'asphalt';

    const curbMat = flatMat(ctx, 'curb', varyHex(pal.trim, ctx, 4, 8, 0.05), { role: 'trim', rough: 0.86 });
    const nodes: WorldNode[] = [];

    if (kind === 'rail') {
      const dirtMat = patMat(ctx, 'dirt', varyHex(pal.ground2, ctx, 2, 12, 0.07), 'sand', { role: 'ground2', scale: 2.5, rough: 0.96, seed: ctx.seed });
      const metalMat = flatMat(ctx, 'metal', varyHex(pal.metal, ctx, 7, 10, 0.06), { role: 'metal', rough: 0.45 });
      const woodMat = flatMat(ctx, 'wood', varyHex(pal.wood, ctx, 8, 10, 0.06), { role: 'wood', rough: 0.88 });
      // Gravel ballast bed + wooden sleepers + twin steel rails
      nodes.push(box(dirtMat, [L, 0.16, Math.min(W, 3.6)], [0, -0.06, 0], { solid: false, cast: false, receive: true }));
      const sleeperCount = Math.max(8, Math.round(L / 0.7));
      for (let i = 0; i < sleeperCount; i++) {
        const sx = -L * 0.5 + (i + 0.5) * (L / sleeperCount);
        nodes.push(rbox(woodMat, [0.22, 0.08, 2.3], [sx, 0.04, 0], { round: 0.015, tint: (ctx.rand(10 + i, 1) - 0.5) * 0.08, solid: false, cast: false }));
      }
      for (const sz of [-0.72, 0.72]) {
        nodes.push(rbox(metalMat, [L, 0.11, 0.1], [0, 0.12, sz], { round: 0.015, solid: false }));
      }
      // Small gravel pebbles along edge
      for (let i = 0; i < 4; i++) {
        const px = (ctx.rand(30 + i, 1) - 0.5) * L * 0.85;
        const pz = (i % 2 === 0 ? 1 : -1) * (1.25 + ctx.rand(30 + i, 2) * 0.35);
        nodes.push(microStud(curbMat, 0.14, [px, 0.04, pz]));
      }
      return {
        nodes,
        materials: {},
        anchors: [
          { id: 'laneCenter', label: 'Track Center', pos: [0, 0, 0], face: 0 },
          { id: 'walkway', label: 'Track Side', pos: [0, 0, 2.2], face: Math.PI },
        ],
        tags: ['rail', 'track', 'urban'],
        footprint: { w: L, d: 3.6 },
      };
    }

    if (kind === 'dirt') {
      const dirtMat = patMat(ctx, 'dirt', varyHex(pal.ground2, ctx, 2, 12, 0.07), 'sand', { role: 'ground2', scale: 2.5, rough: 0.96, seed: ctx.seed });
      nodes.push(box(dirtMat, [L, 0.12, W], [0, -0.06, 0], { solid: false, cast: false, receive: true }));
      for (const sz of [-W * 0.24, W * 0.24]) {
        nodes.push(box(curbMat, [L * 0.96, 0.02, 0.5], [0, 0.006, sz], { tint: -0.09, solid: false, cast: false }));
      }
      for (let i = 0; i < 6; i++) {
        const px = (ctx.rand(40 + i, 1) - 0.5) * L * 0.9;
        const pz = (i % 2 === 0 ? -1 : 1) * (W * 0.42 + ctx.rand(40 + i, 2) * 0.25);
        nodes.push(microStud(curbMat, 0.12 + ctx.rand(40 + i, 3) * 0.1, [px, 0.05, pz]));
      }
      return {
        nodes,
        materials: {},
        anchors: [
          { id: 'laneCenter', label: 'Lane Center', pos: [0, 0, 0], face: 0 },
          { id: 'walkway', label: 'Road Edge', pos: [0, 0, W * 0.5 + 0.8], face: Math.PI },
        ],
        tags: ['road', 'dirt', 'village'],
        footprint: { w: L, d: W },
      };
    }

    const asphaltMat = patMat(ctx, 'asphalt', varyHex('#44484F', ctx, 1, 10, 0.06), 'noise', { role: 'ground2', scale: 3, rough: 0.94, seed: ctx.seed });
    const walkMat = patMat(ctx, 'sidewalk', varyHex(pal.ground, ctx, 3, 12, 0.06), 'tiles', { role: 'ground', scale: 2.2, rough: 0.88, seed: ctx.seed + 2 });
    const stripeHex = ctx.rand(5, 1) > 0.7 ? '#E8C95A' : '#F0ECE0';
    const stripeMat = flatMat(ctx, 'stripe', varyHex(stripeHex, ctx, 6, 8, 0.05), { rough: 0.72 });
    const metalMat = flatMat(ctx, 'metal', varyHex(pal.metal, ctx, 7, 10, 0.06), { role: 'metal', rough: 0.45 });

    // Asphalt road bed
    nodes.push(box(asphaltMat, [L, 0.14, W], [0, -0.07, 0], { solid: false, cast: false, receive: true }));

    // Seeded road wear patch / crack strip
    const patchX = (ctx.rand(12, 1) - 0.5) * L * 0.55;
    const patchZ = (ctx.rand(13, 1) - 0.5) * W * 0.5;
    nodes.push(box(asphaltMat, [1.2 + ctx.rand(14, 1) * 1.4, 0.015, 0.7 + ctx.rand(15, 1) * 0.7], [patchX, 0.004, patchZ], { tint: -0.09, solid: false, cast: false }));
    if (ctx.rand(16, 1) > 0.35) {
      nodes.push(box(asphaltMat, [0.9, 0.015, 0.55], [-patchX * 0.7, 0.004, -patchZ * 0.6], { tint: 0.06, solid: false, cast: false }));
    }

    // Dashed center line (seeded dash count / offset)
    const dashOffset = (ctx.rand(17, 1) - 0.5) * 0.45;
    const dashes = Math.max(2, Math.floor(L / (2.0 + ctx.rand(18, 1) * 0.5)));
    for (let i = 0; i < dashes; i++) {
      const dx = -L * 0.5 + (i + 0.5) * (L / dashes) + dashOffset * 0.2;
      nodes.push(box(stripeMat, [1.05, 0.02, 0.16], [dx, 0.008, 0], { solid: false, cast: false }));
    }

    // Crosswalk zebra bars (seeded side shift)
    if (p.crosswalk) {
      const bars = Math.max(4, Math.floor(W / 0.85));
      const bx = (ctx.rand(19, 1) > 0.5 ? 1 : -1) * (L * 0.24);
      for (let i = 0; i < bars; i++) {
        const bz = -W * 0.4 + (i / (bars - 1)) * (W * 0.8);
        nodes.push(box(stripeMat, [1.65, 0.02, 0.36], [bx, 0.01, bz], { solid: false, cast: false }));
      }
    }

    if (p.sidewalks) {
      const drainSide = ctx.rand(20, 1) > 0.5 ? 1 : -1;
      for (const sz of [-1, 1]) {
        const zc = sz * (W * 0.5 + swW * 0.5);
        nodes.push(rbox(walkMat, [L, 0.16, swW], [0, 0.06, zc], { round: 0.02, solid: false, cast: false, receive: true }));
        nodes.push(rbox(curbMat, [L, 0.18, 0.2], [0, 0.07, sz * (W * 0.5 + 0.1)], { round: 0.025, tint: -0.06, solid: false }));
        nodes.push(rbox(metalMat, [0.58, 0.02, 0.32], [drainSide * (-L * 0.2 + ctx.rand(21, 1) * 1.4), 0.01, sz * (W * 0.5 - 0.26)], { round: 0.008, solid: false, cast: false }));
      }
      // Small sidewalk bollard/pebble micro detail
      if (ctx.rand(22, 1) > 0.35) {
        nodes.push(microStud(curbMat, 0.16, [-L * 0.35, 0.18, W * 0.5 + 0.42]));
        nodes.push(microStud(metalMat, 0.12, [L * 0.35, 0.16, -W * 0.5 - 0.42]));
      }
      // Subtle edge stones & sidewalk expansion caps
      for (let i = 0; i < 4; i++) {
        const sx = -L * 0.38 + i * (L * 0.25);
        nodes.push(microStud(curbMat, 0.11, [sx, 0.15, (i % 2 === 0 ? 1 : -1) * (W * 0.5 + 0.9)], { tint: (i - 1.5) * 0.04 }));
      }
    }

    // Reflective cat-eye lane studs (micro-detail < 0.25 m)
    const studCount = Math.max(4, Math.floor(L / 2.2));
    for (let i = 0; i < studCount; i++) {
      const sx = -L * 0.42 + (i / (studCount - 1)) * (L * 0.84);
      nodes.push(rbox(stripeMat, [0.14, 0.04, 0.12], [sx, 0.02, 0], { round: 0.015, tint: i % 2 === 0 ? 0.04 : -0.05, solid: false, cast: false, ink: false }));
    }

    return {
      nodes,
      materials: {},
      anchors: [
        { id: 'laneCenter', label: 'Road Center', pos: [0, 0, 0], face: 0 },
        { id: 'walkway', label: 'Sidewalk', pos: [0, 0.14, W * 0.5 + 0.8], face: Math.PI },
      ],
      tags: ['road', 'urban'],
      footprint: { w: L, d: W + (p.sidewalks ? swW * 2 : 0) },
    };
  },
};

// ==================== 11. FENCE ====================

interface FenceParams extends Record<string, unknown> {
  length: number;
  style: 'picket' | 'rail' | 'stoneWall';
  posts: boolean;
}

export const fenceGenerator: GeneratorDef<FenceParams> = {
  id: 'fence',
  version: 1,
  category: 'urban',
  name: 'Fence',
  blurb: 'Chunky fence run (picket, ranch rail, or stone wall) with capped posts, plinth, and accents.',
  tags: ['fence', 'barrier', 'urban', 'yard'],
  params: {
    length: { type: 'number', label: 'Length (m)', min: 3, max: 12, step: 1, default: 6 },
    style: { type: 'enum', label: 'Style', options: ['picket', 'rail', 'stoneWall'], default: 'picket' },
    posts: { type: 'boolean', label: 'Post caps', default: true },
  },
  defaults: {
    length: 6,
    style: 'picket',
    posts: true,
  },
  generate(p, ctx) {
    const pal = ctx.palette;
    const L = round3(clampNum(p.length, 3, 12));
    const woodMat = flatMat(ctx, 'wood', varyHex(p.style === 'picket' ? pal.trim : pal.wood, ctx, 41, 10, 0.06), { role: p.style === 'picket' ? 'trim' : 'wood', rough: 0.78 });
    const stoneMat = patMat(ctx, 'stone', varyHex(pal.ground2, ctx, 42, 12, 0.06), 'stone', { role: 'ground2', scale: 2.2, rough: 0.92, seed: ctx.seed });
    const capMat = flatMat(ctx, 'cap', varyHex(pal.trim, ctx, 43, 8, 0.04), { role: 'trim', rough: 0.82 });
    const foliageMat = flatMat(ctx, 'foliage', varyHex(pal.foliage, ctx, 44, 15, 0.07), { role: 'foliage', rough: 0.88 });

    const nodes: WorldNode[] = [];
    const postCount = Math.max(2, Math.round(L / 2.0) + 1);

    if (p.style === 'stoneWall') {
      nodes.push(rbox(stoneMat, [L, 0.24, 0.44], [0, 0.12, 0], { round: 0.03, tint: -0.06, solid: true, tag: 'fence' }));
      nodes.push(rbox(stoneMat, [L - 0.08, 0.82, 0.34], [0, 0.62, 0], { round: 0.04, solid: true, tag: 'fence' }));
      nodes.push(rbox(capMat, [L + 0.08, 0.12, 0.44], [0, 1.08, 0], { round: 0.025, solid: false }));
      for (let i = 0; i < postCount; i++) {
        const px = -L * 0.5 + (i / (postCount - 1)) * L;
        nodes.push(rbox(stoneMat, [0.46, 1.24, 0.46], [px, 0.62, 0], { round: 0.04, tint: -0.04, solid: false }));
        if (p.posts) nodes.push(rbox(capMat, [0.56, 0.12, 0.56], [px, 1.28, 0], { round: 0.025, solid: false }));
      }
    } else if (p.style === 'rail') {
      for (let i = 0; i < postCount; i++) {
        const px = -L * 0.5 + (i / (postCount - 1)) * L;
        nodes.push(rbox(woodMat, [0.16, 1.12, 0.16], [px, 0.56, 0], { round: 0.025, tint: (ctx.rand(i, 1) - 0.5) * 0.08, solid: true, tag: 'fence' }));
        if (p.posts) nodes.push(rbox(capMat, [0.22, 0.09, 0.22], [px, 1.15, 0], { round: 0.02, solid: false }));
      }
      nodes.push(rbox(woodMat, [L, 0.11, 0.08], [0, 0.88, 0], { round: 0.02, tint: -0.04, solid: false }));
      nodes.push(rbox(woodMat, [L, 0.11, 0.08], [0, 0.46, 0], { round: 0.02, tint: -0.04, solid: false }));
    } else {
      // Picket fence
      for (let i = 0; i < postCount; i++) {
        const px = -L * 0.5 + (i / (postCount - 1)) * L;
        nodes.push(rbox(woodMat, [0.16, 1.16, 0.16], [px, 0.58, 0], { round: 0.025, solid: true, tag: 'fence' }));
        if (p.posts) nodes.push(rbox(capMat, [0.22, 0.09, 0.22], [px, 1.2, 0], { round: 0.02, tint: -0.05, solid: false }));
      }
      nodes.push(rbox(woodMat, [L, 0.09, 0.08], [0, 0.82, -0.03], { round: 0.015, tint: -0.06, solid: false }));
      nodes.push(rbox(woodMat, [L, 0.09, 0.08], [0, 0.3, -0.03], { round: 0.015, tint: -0.06, solid: false }));
      const pickets = Math.min(28, Math.floor(L / 0.28));
      for (let i = 0; i < pickets; i++) {
        const px = -L * 0.5 + 0.16 + (i / Math.max(1, pickets - 1)) * (L - 0.32);
        const h = 1.02 + (ctx.rand(i, 2) - 0.5) * 0.06;
        nodes.push(rbox(woodMat, [0.13, h, 0.06], [px, h * 0.5 + 0.05, 0.03], { round: 0.015, tint: (ctx.rand(i, 3) - 0.5) * 0.06, solid: false }));
      }
    }

    // Small contact shrub near one end
    nodes.push(rbox(foliageMat, [0.7, 0.42, 0.52], [-L * 0.36, 0.21, 0.32], { round: 0.16, solid: false }));

    return {
      nodes,
      materials: {},
      tags: ['fence', 'urban'],
      footprint: { w: L + 0.3, d: 0.8 },
    };
  },
};

// ==================== 12. LAMP POST ====================

interface LampPostParams extends Record<string, unknown> {
  height: number;
  style: 'classic' | 'modern' | 'double';
  lit: boolean;
}

export const lampPostGenerator: GeneratorDef<LampPostParams> = {
  id: 'lampPost',
  version: 1,
  category: 'urban',
  name: 'Lamp Post',
  blurb: 'Street lamp post with cast base, fluted pole, collar, curved arm, lantern cap, glowing glass, and night light.',
  tags: ['lamp', 'light', 'street', 'urban'],
  params: {
    height: { type: 'number', label: 'Height (m)', min: 2.8, max: 4.8, step: 0.2, default: 3.6 },
    style: { type: 'enum', label: 'Style', options: ['classic', 'modern', 'double'], default: 'classic' },
    lit: { type: 'boolean', label: 'Night light', default: true },
  },
  defaults: {
    height: 3.6,
    style: 'classic',
    lit: true,
  },
  generate(p, ctx) {
    const pal = ctx.palette;
    const H = round3(clampNum(p.height * (0.94 + ctx.rand(1, 1) * 0.12), 2.6, 5.1));
    const metalMat = flatMat(ctx, 'metal', varyHex(pal.metal, ctx, 2, 14, 0.07), { role: 'metal', rough: 0.42 });
    const trimBase = ctx.rand(3, 1) > 0.5 ? pal.accent2 : blendHex(pal.accent, pal.metal, 0.35);
    const trimMat = flatMat(ctx, 'accent', varyHex(trimBase, ctx, 4, 18, 0.07), { role: 'accent2', rough: 0.48 });
    const glowMat = flatMat(ctx, 'glow', varyHex(pal.glow, ctx, 5, 10, 0.06), {
      role: 'glow',
      rough: 0.28,
      emissive: { color: pal.glow, intensity: p.lit ? 0.4 : 0.05, night: p.lit ? 2.4 : 0 },
    });
    const stoneMat = patMat(ctx, 'stone', varyHex(pal.ground, ctx, 10, 10, 0.05), 'stone', { role: 'ground', scale: 2.0, rough: 0.92 });
    const collarY = round3(0.66 + ctx.rand(6, 1) * 0.18);

    const nodes: WorldNode[] = [
      // Stepped stone plinth + cast pedestal base
      rbox(stoneMat, [0.58, 0.12, 0.58], [0, 0.06, 0], { round: 0.025, solid: true, tag: 'lamp' }),
      cyl(metalMat, 0.25, 0.14, 0.2, [0, 0.19, 0], { solid: true, tint: -0.05 }),
      cyl(metalMat, 0.19, 0.54, 0.14, [0, 0.52, 0], { solid: true, tint: 0.03 }),
      torus(trimMat, 0.13, 0.035, [0, collarY, 0], { rot: [Math.PI * 0.5, 0, 0], solid: false, tint: 0.05 }),
      // Main pole
      cyl(metalMat, 0.09, H - 0.72, 0.065, [0, 0.72 + (H - 0.72) * 0.5, 0], { solid: true }),
    ];

    // Four anchor bolts + curb pebble micro-details
    for (let i = 0; i < 4; i++) {
      const a = (i / 4) * Math.PI * 2 + Math.PI * 0.25;
      nodes.push(microStud(i % 2 === 0 ? trimMat : metalMat, 0.07, [Math.cos(a) * 0.24, 0.14, Math.sin(a) * 0.24], { tint: (i - 1.5) * 0.05 }));
    }
    if (ctx.rand(7, 1) > 0.35) {
      nodes.push(microStud(stoneMat, 0.11, [0.36, 0.05, -0.22], { tint: 0.07 }));
      nodes.push(microStud(stoneMat, 0.09, [-0.34, 0.04, 0.25], { tint: -0.06 }));
    }

    if (p.style === 'modern') {
      const armLen = 0.85 + ctx.rand(8, 1) * 0.25;
      nodes.push(rbox(metalMat, [0.1, 0.1, armLen], [0, H, armLen * 0.44], { round: 0.03, solid: false }));
      nodes.push(rbox(glowMat, [0.22, 0.08, 0.42], [0, H - 0.06, armLen * 0.8], { round: 0.025, solid: false, cast: false }));
      if (p.lit) {
        nodes.push({ t: 'light', kind: 'point', color: pal.glow, intensity: 1.8, reach: 9, nightOnly: true, pos: [0, H - 0.22, armLen * 0.8] });
      }
    } else if (p.style === 'double') {
      const span = 1.16 + ctx.rand(8, 1) * 0.24;
      nodes.push(rbox(metalMat, [span, 0.08, 0.08], [0, H - 0.12, 0], { round: 0.025, solid: false }));
      for (const sx of [-span * 0.45, span * 0.45]) {
        nodes.push(cyl(metalMat, 0.05, 0.14, 0.05, [sx, H - 0.04, 0], { solid: false }));
        nodes.push(rbox(glowMat, [0.22, 0.28, 0.22], [sx, H + 0.14, 0], { round: 0.06, solid: false, cast: false }));
        nodes.push(cone(metalMat, 0.22, 0.16, [sx, H + 0.34, 0], { solid: false }));
      }
      if (p.lit) {
        nodes.push({ t: 'light', kind: 'point', color: pal.glow, intensity: 2.0, reach: 10, nightOnly: true, pos: [0, H + 0.1, 0] });
      }
    } else {
      // Classic single lantern with seeded globe/hex/boxy head variant
      const headVariant = pick(['box', 'globe', 'taper'] as const, ctx.rand(9, 1));
      nodes.push(torus(trimMat, 0.09, 0.028, [0, H - 0.16, 0], { rot: [Math.PI * 0.5, 0, 0], solid: false }));
      nodes.push(rbox(metalMat, [0.3, 0.08, 0.3], [0, H - 0.04, 0], { round: 0.02, solid: false }));
      if (headVariant === 'globe') {
        nodes.push(rbox(glowMat, [0.3, 0.3, 0.3], [0, H + 0.14, 0], { round: 0.14, solid: false, cast: false }));
        nodes.push(torus(trimMat, 0.16, 0.025, [0, H + 0.14, 0], { rot: [Math.PI * 0.5, 0, 0], solid: false }));
      } else if (headVariant === 'taper') {
        nodes.push(cyl(glowMat, 0.12, 0.32, 0.18, [0, H + 0.15, 0], { solid: false, cast: false }));
        nodes.push(cone(metalMat, 0.28, 0.2, [0, H + 0.4, 0], { solid: false }));
      } else {
        nodes.push(rbox(glowMat, [0.26, 0.34, 0.26], [0, H + 0.15, 0], { round: 0.06, solid: false, cast: false }));
        nodes.push(cone(metalMat, 0.28, 0.2, [0, H + 0.4, 0], { solid: false }));
      }
      nodes.push(rbox(trimMat, [0.08, 0.12, 0.08], [0, H + 0.54, 0], { round: 0.03, solid: false }));
      if (p.lit) {
        nodes.push({ t: 'light', kind: 'point', color: pal.glow, intensity: 1.9, reach: 10, nightOnly: true, pos: [0, H + 0.1, 0] });
      }
    }

    return {
      nodes,
      materials: {},
      tags: ['lamp', 'urban'],
      footprint: { w: 0.8, d: p.style === 'modern' ? 1.2 : 0.8 },
    };
  },
};

// ==================== 13. CAR ====================

interface CarParams extends Record<string, unknown> {
  style: 'sedan' | 'hatch' | 'van';
  roofRack: boolean;
}

export const carGenerator: GeneratorDef<CarParams> = {
  id: 'car',
  version: 1,
  category: 'vehicle',
  name: 'Car',
  blurb: 'Chunky stylized car (sedan, hatchback, or van) with torus tires, rims, cabin glass, bumpers, headlights, and mirrors.',
  tags: ['car', 'vehicle', 'street', 'urban'],
  params: {
    style: { type: 'enum', label: 'Body style', options: ['sedan', 'hatch', 'van'], default: 'sedan' },
    roofRack: { type: 'boolean', label: 'Roof rack', default: false },
  },
  defaults: {
    style: 'sedan',
    roofRack: false,
  },
  generate(p, ctx) {
    const pal = ctx.palette;
    const paintPool = [pal.accent, pal.accent2, pal.base2, pal.trim, pal.roof, blendHex(pal.glass, pal.metal, 0.3)];
    const bodyBase = pick(paintPool, ctx.rand(1, 1));
    const bodyMat = flatMat(ctx, 'body', varyHex(bodyBase, ctx, 2, 18, 0.07), { role: 'accent', rough: 0.42 });
    const tireMat = flatMat(ctx, 'tire', '#2B2E33', { rough: 0.92 });
    const rimMat = flatMat(ctx, 'rim', varyHex(pal.trim, ctx, 3, 6, 0.05), { role: 'trim', rough: 0.36 });
    const glassMat = flatMat(ctx, 'glass', varyHex(pal.glass, ctx, 4, 10, 0.05), { role: 'glass', rough: 0.22 });
    const metalMat = flatMat(ctx, 'metal', varyHex(pal.metal, ctx, 5, 10, 0.05), { role: 'metal', rough: 0.38 });
    const headMat = flatMat(ctx, 'headlight', pal.glow, {
      role: 'glow',
      rough: 0.25,
      emissive: { color: pal.glow, intensity: 0.35, night: 2.2 },
    });
    const tailMat = flatMat(ctx, 'taillight', '#D93B32', {
      rough: 0.35,
      emissive: { color: '#FF4A3D', intensity: 0.2, night: 1.4 },
    });

    const jL = 0.95 + ctx.rand(6, 1) * 0.1;
    const jW = 0.96 + ctx.rand(7, 1) * 0.08;
    const baseL = p.style === 'van' ? 4.3 : p.style === 'hatch' ? 3.7 : 4.05;
    const L = round3(baseL * jL);
    const W = round3(1.78 * jW);
    const cabL = round3((p.style === 'van' ? 2.95 : p.style === 'hatch' ? 2.05 : 1.95) * (0.94 + ctx.rand(8, 1) * 0.12));
    const cabH = round3((p.style === 'van' ? 0.88 : 0.62) * (0.94 + ctx.rand(9, 1) * 0.12));
    const cabZ = p.style === 'van' ? -0.25 : p.style === 'hatch' ? -0.35 : -0.15;
    const wheelZ = L * 0.31;

    const nodes: WorldNode[] = [
      // Lower chassis
      rbox(bodyMat, [W, 0.56, L], [0, 0.58, 0], { round: 0.14, color2Mix: 0.35, solid: true, tag: 'car' }),
      // Upper cabin greenhouse
      rbox(bodyMat, [W - 0.18, cabH, cabL], [0, 0.86 + cabH * 0.5 - 0.06, cabZ], { round: 0.12, tint: 0.05, solid: false, tag: 'car' }),
      // Windshield & rear window
      rbox(glassMat, [W - 0.34, cabH * 0.68, 0.08], [0, 0.86 + cabH * 0.5, cabZ + cabL * 0.5 - 0.02], { rot: [-0.22, 0, 0], round: 0.03, solid: false, cast: false }),
      rbox(glassMat, [W - 0.34, cabH * 0.62, 0.08], [0, 0.86 + cabH * 0.5, cabZ - cabL * 0.5 + 0.02], { rot: [0.22, 0, 0], round: 0.03, solid: false, cast: false }),
      // Side windows
      rbox(glassMat, [0.06, cabH * 0.58, cabL * 0.72], [-W * 0.5 + 0.09, 0.86 + cabH * 0.5, cabZ], { round: 0.02, solid: false, cast: false }),
      rbox(glassMat, [0.06, cabH * 0.58, cabL * 0.72], [W * 0.5 - 0.09, 0.86 + cabH * 0.5, cabZ], { round: 0.02, solid: false, cast: false }),
      // Front & rear bumpers
      rbox(metalMat, [W + 0.06, 0.22, 0.24], [0, 0.4, L * 0.5 + 0.02], { round: 0.06, solid: false }),
      rbox(metalMat, [W + 0.06, 0.22, 0.24], [0, 0.4, -L * 0.5 - 0.02], { round: 0.06, solid: false }),
      // Radiator grille + license plates
      rbox(tireMat, [W * 0.48, 0.22, 0.08], [0, 0.58, L * 0.5 + 0.01], { round: 0.02, solid: false, cast: false }),
      rbox(rimMat, [0.46, 0.12, 0.04], [0, 0.4, L * 0.5 + 0.14], { round: 0.01, solid: false, cast: false }),
      rbox(rimMat, [0.46, 0.12, 0.04], [0, 0.4, -L * 0.5 - 0.14], { round: 0.01, solid: false, cast: false }),
      // Headlights & taillights
      rbox(headMat, [0.34, 0.18, 0.08], [-W * 0.32, 0.64, L * 0.5 + 0.01], { round: 0.04, solid: false, cast: false }),
      rbox(headMat, [0.34, 0.18, 0.08], [W * 0.32, 0.64, L * 0.5 + 0.01], { round: 0.04, solid: false, cast: false }),
      rbox(tailMat, [0.36, 0.16, 0.08], [-W * 0.32, 0.64, -L * 0.5 - 0.01], { round: 0.03, solid: false, cast: false }),
      rbox(tailMat, [0.36, 0.16, 0.08], [W * 0.32, 0.64, -L * 0.5 - 0.01], { round: 0.03, solid: false, cast: false }),
      // Side mirrors & door handles
      rbox(bodyMat, [0.18, 0.12, 0.14], [-W * 0.5 - 0.04, 0.94, cabZ + cabL * 0.32], { round: 0.03, solid: false }),
      rbox(bodyMat, [0.18, 0.12, 0.14], [W * 0.5 + 0.04, 0.94, cabZ + cabL * 0.32], { round: 0.03, solid: false }),
      microStud(metalMat, 0.08, [-W * 0.5 - 0.01, 0.72, cabZ]),
      microStud(metalMat, 0.08, [W * 0.5 + 0.01, 0.72, cabZ]),
    ];

    // Seeded optional antenna or hood stripe
    if (ctx.rand(10, 1) > 0.45) {
      nodes.push(cyl(metalMat, 0.02, 0.45, 0.015, [W * 0.25, 0.86 + cabH + 0.16, cabZ - cabL * 0.35], { rot: [-0.25, 0, 0], solid: false, cast: false }));
    }
    if (ctx.rand(11, 1) > 0.55) {
      nodes.push(rbox(rimMat, [0.22, 0.02, L * 0.32], [0, 0.87, cabZ + cabL * 0.5 + L * 0.12], { round: 0.008, solid: false, cast: false }));
    }

    // 4 torus tires + rims
    for (const sx of [-1, 1]) {
      for (const sz of [-1, 1]) {
        const wx = sx * (W * 0.5 - 0.04);
        const wz = sz * wheelZ;
        nodes.push(torus(tireMat, 0.25, 0.11, [wx, 0.34, wz], { rot: [0, Math.PI * 0.5, 0], solid: false }));
        nodes.push(cyl(rimMat, 0.17, 0.16, 0.17, [wx, 0.34, wz], { rot: [0, 0, Math.PI * 0.5], solid: false }));
      }
    }

    if (p.roofRack) {
      const ry = 0.86 + cabH - 0.01;
      nodes.push(rbox(metalMat, [0.06, 0.06, cabL * 0.7], [-W * 0.34, ry, cabZ], { round: 0.015, solid: false }));
      nodes.push(rbox(metalMat, [0.06, 0.06, cabL * 0.7], [W * 0.34, ry, cabZ], { round: 0.015, solid: false }));
      nodes.push(rbox(metalMat, [W * 0.7, 0.06, 0.06], [0, ry + 0.03, cabZ - 0.4], { round: 0.015, solid: false }));
      nodes.push(rbox(metalMat, [W * 0.7, 0.06, 0.06], [0, ry + 0.03, cabZ + 0.4], { round: 0.015, solid: false }));
    }

    return {
      nodes,
      materials: {},
      anchors: [{ id: 'doorSide', label: 'Car Door', pos: [W * 0.5 + 0.65, 0, 0.1], face: -Math.PI * 0.5 }],
      tags: ['car', 'vehicle'],
      footprint: { w: W + 0.4, d: L + 0.4 },
    };
  },
};

// ==================== 14. STREET BLOCK ====================

interface StreetBlockParams extends Record<string, unknown> {
  length: number;
  buildings: number;
  trees: boolean;
  parkedCar: boolean;
}

export const streetBlockGenerator: GeneratorDef<StreetBlockParams> = {
  id: 'streetBlock',
  version: 1,
  category: 'urban',
  name: 'Street Block',
  blurb: 'Complete town street slice: road, crosswalk, sidewalks, row buildings with awnings, trees, lamps, bench, fence, and car.',
  tags: ['street', 'town', 'urban', 'block'],
  params: {
    length: { type: 'number', label: 'Length (m)', min: 12, max: 20, step: 2, default: 16 },
    buildings: { type: 'number', label: 'Buildings', min: 2, max: 3, int: true, default: 2 },
    trees: { type: 'boolean', label: 'Street trees', default: true },
    parkedCar: { type: 'boolean', label: 'Parked car', default: true },
  },
  defaults: {
    length: 16,
    buildings: 2,
    trees: true,
    parkedCar: true,
  },
  generate(p, ctx) {
    const pal = ctx.palette;
    const L = round3(clampNum(p.length, 12, 20));
    const asphaltMat = patMat(ctx, 'asphalt', '#44484F', 'noise', { role: 'ground2', scale: 3, rough: 0.94 });
    const walkMat = patMat(ctx, 'sidewalk', pal.ground, 'tiles', { role: 'ground', scale: 2.2, rough: 0.88 });
    const wallMat = flatMat(ctx, 'wall', varyHex(pal.base, ctx, 51, 14, 0.07), { role: 'base', rough: 0.86 });
    const wall2Mat = flatMat(ctx, 'wall2', varyHex(pal.base2, ctx, 52, 14, 0.07), { role: 'base2', rough: 0.88 });
    const trimMat = flatMat(ctx, 'trim', varyHex(pal.trim, ctx, 53, 8, 0.04), { role: 'trim', rough: 0.78 });
    const roofMat = patMat(ctx, 'roof', varyHex(pal.roof, ctx, 54, 12, 0.07), 'tiles', { role: 'roof', scale: 2, rough: 0.84, seed: ctx.seed });
    const accentMat = flatMat(ctx, 'accent', varyHex(pal.accent, ctx, 55, 18, 0.07), { role: 'accent', rough: 0.65 });
    const accent2Mat = flatMat(ctx, 'accent2', varyHex(pal.accent2, ctx, 56, 18, 0.07), { role: 'accent2', rough: 0.65 });
    const woodMat = flatMat(ctx, 'wood', varyHex(pal.wood, ctx, 57, 10, 0.05), { role: 'wood', rough: 0.78 });
    const metalMat = flatMat(ctx, 'metal', pal.metal, { role: 'metal', rough: 0.42 });
    const foliageMat = flatMat(ctx, 'foliage', varyHex(pal.foliage, ctx, 58, 12, 0.06), { role: 'foliage', rough: 0.86, color2: pal.foliage2, sway: { amp: 0.03, speed: 1.3 } });
    const glassMat = flatMat(ctx, 'glass', pal.glass, {
      role: 'glow',
      rough: 0.25,
      emissive: { color: pal.glow, intensity: 0.14, night: 1.5 },
    });
    const glowMat = flatMat(ctx, 'glow', pal.glow, {
      role: 'glow',
      rough: 0.3,
      emissive: { color: pal.glow, intensity: 0.35, night: 2.2 },
    });
    const stripeMat = flatMat(ctx, 'stripe', '#F0ECE0', { rough: 0.72 });
    const tireMat = flatMat(ctx, 'tire', '#2B2E33', { rough: 0.92 });

    const nodes: WorldNode[] = [
      // Asphalt road + far sidewalk + near sidewalk
      box(asphaltMat, [L, 0.16, 4.8], [0, -0.08, 2.2], { solid: false, cast: false, receive: true }),
      rbox(walkMat, [L, 0.18, 2.6], [0, 0.06, -1.5], { round: 0.02, solid: false, cast: false, receive: true }),
      rbox(trimMat, [L, 0.2, 0.18], [0, 0.08, -0.2], { round: 0.02, tint: -0.05, solid: false }),
      rbox(walkMat, [L, 0.18, 2.0], [0, 0.06, 5.5], { round: 0.02, solid: false, cast: false, receive: true }),
      rbox(trimMat, [L, 0.2, 0.18], [0, 0.08, 4.55], { round: 0.02, tint: -0.05, solid: false }),
    ];

    // Center road dashes
    for (let i = 0; i < 4; i++) {
      nodes.push(box(stripeMat, [1.5, 0.02, 0.16], [-L * 0.36 + i * (L * 0.24), 0.008, 2.2], { solid: false, cast: false }));
    }

    // Row buildings along far side (-Z)
    const bCount = clampNum(p.buildings, 2, 3);
    const bW = Math.min(5.6, (L - 1.6) / bCount - 0.5);
    const bD = 4.2;
    for (let i = 0; i < bCount; i++) {
      const bx = -((bCount - 1) * (bW + 0.55)) * 0.5 + i * (bW + 0.55);
      const floors = i % 2 === 0 ? 2 : ctx.rand(i, 1) > 0.45 ? 2 : 1;
      const bh = floors * 2.85 + 0.3;
      const bz = -4.65;
      const wMat = i % 2 === 0 ? wallMat : wall2Mat;
      const awMat = i % 2 === 0 ? accentMat : accent2Mat;

      nodes.push(rbox(wMat, [bW, bh, bD], [bx, bh * 0.5 + 0.15, bz], { round: 0.05, tint: (ctx.rand(i, 2) - 0.5) * 0.07, color2Mix: 0.35, solid: true, tag: 'building' }));
      nodes.push(rbox(trimMat, [bW + 0.26, 0.2, bD + 0.26], [bx, bh + 0.16, bz], { round: 0.03, solid: false, tag: 'roofEdge' }));
      nodes.push(rbox(roofMat, [bW + 0.4, 0.28, bD + 0.4], [bx, bh + 0.4, bz], { round: 0.05, solid: false }));
      // Door + awning
      nodes.push(...doorUnit(woodMat, trimMat, metalMat, glassMat, [bx - bW * 0.22, 0.15, bz + bD * 0.5 + 0.03], { width: 0.94, height: 2.08, hasWindow: true }));
      nodes.push(rbox(awMat, [bW - 0.5, 0.12, 1.05], [bx, 2.58, bz + bD * 0.5 + 0.5], { rot: [0.32, 0, 0], round: 0.04, solid: false }));
      // Ground & upper windows (keep simplified so streetBlock <= 160 pieces!)
      nodes.push(...windowUnit(trimMat, glassMat, 1.2, 1.15, [bx + bW * 0.2, 1.55, bz + bD * 0.5 + 0.02], 0));
      if (floors >= 2) {
        nodes.push(...windowUnit(trimMat, glassMat, 0.92, 1.05, [bx - bW * 0.22, 4.35, bz + bD * 0.5 + 0.02], 0));
        nodes.push(...windowUnit(trimMat, glassMat, 0.92, 1.05, [bx + bW * 0.22, 4.35, bz + bD * 0.5 + 0.02], 0));
      }
    }

    // Two street lamps
    for (const lx of [-L * 0.34, L * 0.34]) {
      nodes.push(cyl(metalMat, 0.2, 0.26, 0.14, [lx, 0.28, -0.52], { solid: true, tag: 'lamp' }));
      nodes.push(cyl(metalMat, 0.07, 3.05, 0.055, [lx, 1.9, -0.52], { solid: true }));
      nodes.push(rbox(glowMat, [0.22, 0.3, 0.22], [lx, 3.55, -0.52], { round: 0.05, solid: false, cast: false }));
      nodes.push(cone(metalMat, 0.24, 0.16, [lx, 3.78, -0.52], { solid: false }));
      nodes.push({ t: 'light', kind: 'point', color: pal.glow, intensity: 1.7, reach: 9, nightOnly: true, pos: [lx, 3.45, -0.2] });
    }

    // Street bench (seat height 0.46m)
    nodes.push(rbox(woodMat, [1.55, 0.08, 0.46], [0, 0.46, -0.76], { round: 0.02, solid: true, tag: 'bench' }));
    nodes.push(rbox(woodMat, [1.55, 0.42, 0.07], [0, 0.72, -0.98], { rot: [-0.14, 0, 0], round: 0.02, solid: false }));
    nodes.push(rbox(metalMat, [0.08, 0.44, 0.44], [-0.62, 0.24, -0.76], { round: 0.02, solid: false }));
    nodes.push(rbox(metalMat, [0.08, 0.44, 0.44], [0.62, 0.24, -0.76], { round: 0.02, solid: false }));

    // Street trees along outer edges (compact lathe crowns keep tris low!)
    if (p.trees) {
      for (const tx of [-L * 0.44, L * 0.44]) {
        nodes.push(cyl(woodMat, 0.22, 2.0, 0.16, [tx, 1.15, -1.6], { solid: true, tag: 'tree' }));
        nodes.push(lathe(foliageMat, 1.18, 2.1, 1.15, CROWN_PROFILE, [tx, 1.85, -1.6], { color2Mix: 0.55, solid: false }));
      }
    }

    // Low parked car on road edge (using cyl tires keeps streetBlock well under 6,000 tris!)
    if (p.parkedCar) {
      const cx = L * 0.2;
      const cz = 3.15;
      nodes.push(rbox(accent2Mat, [3.7, 0.54, 1.72], [cx, 0.56, cz], { round: 0.14, solid: true, tag: 'car' }));
      nodes.push(rbox(accent2Mat, [1.85, 0.58, 1.54], [cx - 0.1, 1.08, cz], { round: 0.11, tint: 0.05, solid: false }));
      nodes.push(rbox(glassMat, [1.45, 0.36, 1.58], [cx - 0.1, 1.08, cz], { round: 0.04, solid: false, cast: false }));
      nodes.push(rbox(metalMat, [0.22, 0.2, 1.76], [cx + 1.85, 0.38, cz], { round: 0.05, solid: false }));
      nodes.push(rbox(metalMat, [0.22, 0.2, 1.76], [cx - 1.85, 0.38, cz], { round: 0.05, solid: false }));
      nodes.push(rbox(glowMat, [0.08, 0.16, 0.32], [cx + 1.84, 0.62, cz - 0.55], { round: 0.03, solid: false, cast: false }));
      nodes.push(rbox(glowMat, [0.08, 0.16, 0.32], [cx + 1.84, 0.62, cz + 0.55], { round: 0.03, solid: false, cast: false }));
      for (const sx of [-1.15, 1.15]) {
        for (const sz of [-0.82, 0.82]) {
          nodes.push(cyl(tireMat, 0.32, 0.22, 0.32, [cx + sx, 0.32, cz + sz], { rot: [Math.PI * 0.5, 0, 0], solid: false }));
        }
      }
    }

    const anchors: AnchorDef[] = [
      { id: 'sidewalk', label: 'Sidewalk', pos: [-1.4, 0.15, -1.2], face: 0 },
      { id: 'roadMid', label: 'Street Center', pos: [-1.8, 0, 1.8], face: Math.PI },
    ];

    return {
      nodes,
      materials: {},
      anchors,
      tags: ['street', 'town', 'urban'],
      footprint: { w: L, d: 13.5 },
    };
  },
};
