import type { V2, WorldNode } from '../types';
import {
  ball,
  clampNum,
  cone,
  cyl,
  flatMat,
  lathe,
  patMat,
  rbox,
  round3,
  varyHex,
} from './helpers';
import type { GeneratorDef } from './types';

const CROWN_PROFILE: V2[] = [
  [0.05, 0],
  [0.72, 0.14],
  [1.0, 0.48],
  [0.78, 0.84],
  [0.04, 1.0],
];

const BOULDER_PROFILE: V2[] = [
  [0.2, 0],
  [0.92, 0.18],
  [1.0, 0.52],
  [0.68, 0.88],
  [0.08, 1.0],
];

// ==================== 7. TREE ====================

interface TreeParams extends Record<string, unknown> {
  kind: 'oak' | 'pine' | 'round' | 'palm';
  height: number;
  spread: number;
  sway: boolean;
}

export const treeGenerator: GeneratorDef<TreeParams> = {
  id: 'tree',
  version: 1,
  category: 'nature',
  name: 'Tree',
  blurb: 'Stylized chunky tree (oak, pine, round, or palm) with root flare, branching trunk, layered canopy, and ground pebbles.',
  tags: ['tree', 'nature', 'foliage', 'exterior'],
  params: {
    kind: { type: 'enum', label: 'Species', options: ['oak', 'pine', 'round', 'palm'], default: 'oak' },
    height: { type: 'number', label: 'Height (m)', min: 3, max: 8, step: 0.5, default: 4.8 },
    spread: { type: 'number', label: 'Crown spread', min: 0.8, max: 1.5, step: 0.1, default: 1.1 },
    sway: { type: 'boolean', label: 'Wind sway', default: true },
  },
  defaults: {
    kind: 'oak',
    height: 4.8,
    spread: 1.1,
    sway: true,
  },
  generate(p, ctx) {
    const pal = ctx.palette;
    const H = round3(clampNum(p.height + (ctx.rand(1, 1) - 0.5) * 0.6, 2.8, 8.6));
    const S = clampNum(p.spread, 0.75, 1.6);
    const leanX = (ctx.rand(2, 1) - 0.5) * 0.09;
    const leanZ = (ctx.rand(3, 1) - 0.5) * 0.09;
    const fTint = (ctx.rand(4, 1) - 0.5) * 0.1;

    const barkMat = patMat(ctx, 'bark', varyHex(pal.wood, ctx, 11, 10, 0.06), 'planks', { role: 'wood', scale: 1.2, rough: 0.92, seed: ctx.seed });
    const leafMat = flatMat(ctx, 'leaf', varyHex(pal.foliage, ctx, 12, 16, 0.07), {
      role: 'foliage',
      rough: 0.86,
      color2: pal.foliage2,
      sway: p.sway ? { amp: 0.04, speed: 1.4 } : undefined,
    });
    const leaf2Mat = flatMat(ctx, 'leaf2', varyHex(pal.foliage2, ctx, 13, 16, 0.07), {
      role: 'foliage2',
      rough: 0.88,
      color2: pal.foliage,
      sway: p.sway ? { amp: 0.04, speed: 1.4 } : undefined,
    });
    const stoneMat = flatMat(ctx, 'stone', varyHex(pal.ground2, ctx, 14, 10, 0.05), { role: 'ground2', rough: 0.92 });

    const nodes: WorldNode[] = [];

    if (p.kind === 'pine') {
      const trunkH = H * 0.42;
      nodes.push(cyl(barkMat, 0.34, 0.32, 0.24, [0, 0.16, 0], { solid: true, tag: 'tree' }));
      nodes.push(cyl(barkMat, 0.24, trunkH, 0.15, [0, trunkH * 0.5 + 0.1, 0], { rot: [leanZ * 0.4, 0, leanX * 0.4], solid: true }));
      const tiers = 4;
      for (let i = 0; i < tiers; i++) {
        const frac = i / (tiers - 1);
        const r = (1.45 - frac * 0.72) * S;
        const th = H * (0.34 - frac * 0.05);
        const y = H * (0.34 + frac * 0.48);
        nodes.push(
          cone(i % 2 === 0 ? leafMat : leaf2Mat, r, th, [leanX * i * 0.2, y, leanZ * i * 0.2], {
            tint: fTint + (i - 1.5) * 0.03,
            color2Mix: 0.55,
            solid: false,
          })
        );
      }
      nodes.push(rbox(stoneMat, [0.28, 0.14, 0.24], [0.42, 0.07, 0.28], { round: 0.06, solid: false }));
      nodes.push(rbox(stoneMat, [0.22, 0.11, 0.18], [-0.36, 0.055, -0.24], { round: 0.05, tint: 0.06, solid: false }));
    } else if (p.kind === 'palm') {
      const segs = 5;
      let cx = 0;
      let cz = 0;
      const segH = (H * 0.85) / segs;
      for (let i = 0; i < segs; i++) {
        const rB = 0.24 - i * 0.025;
        const rT = 0.22 - i * 0.025;
        const tilt = 0.1 + i * 0.04;
        const nx = cx + Math.sin(tilt) * segH * 0.45;
        nodes.push(cyl(barkMat, rB, segH + 0.06, rT, [cx + (nx - cx) * 0.5, segH * (i + 0.5), cz], { rot: [leanZ * 0.3, 0, -tilt], tint: i % 2 === 0 ? -0.04 : 0.03, solid: i < 2, tag: i === 0 ? 'tree' : undefined }));
        cx = nx;
      }
      const topY = H * 0.85;
      // Coconuts
      nodes.push(rbox(barkMat, [0.2, 0.18, 0.2], [cx + 0.1, topY - 0.1, cz + 0.08], { round: 0.08, tint: -0.08, solid: false }));
      nodes.push(rbox(barkMat, [0.18, 0.17, 0.18], [cx - 0.1, topY - 0.12, cz - 0.06], { round: 0.08, tint: -0.08, solid: false }));
      // Arching palm fronds
      const fronds = 6;
      for (let i = 0; i < fronds; i++) {
        const a = (i / fronds) * Math.PI * 2 + ctx.rand(6, i) * 0.3;
        const fLen = 1.65 * S;
        const fx = cx + Math.cos(a) * fLen * 0.45;
        const fz = cz + Math.sin(a) * fLen * 0.45;
        nodes.push(rbox(i % 2 === 0 ? leafMat : leaf2Mat, [fLen, 0.12, 0.44], [fx, topY + 0.16, fz], { rot: [0, -a, -0.35], round: 0.05, tint: fTint, solid: false }));
      }
    } else if (p.kind === 'round') {
      const trunkH = H * 0.48;
      nodes.push(cyl(barkMat, 0.36, 0.28, 0.24, [0, 0.14, 0], { solid: true, tag: 'tree' }));
      nodes.push(cyl(barkMat, 0.24, trunkH, 0.17, [0, trunkH * 0.5 + 0.1, 0], { rot: [leanZ, 0, leanX], solid: true }));
      nodes.push(lathe(leafMat, 1.38 * S, H * 0.56, 1.32 * S, CROWN_PROFILE, [leanX * 1.4, H * 0.4, leanZ * 1.4], { tint: fTint, color2Mix: 0.6, solid: false }));
      nodes.push(ball(leaf2Mat, 0.72 * S, 0.58 * S, 0.7 * S, [0.55 * S, H * 0.64, 0.35 * S], { tint: 0.06, solid: false }));
      nodes.push(ball(leafMat, 0.64 * S, 0.52 * S, 0.62 * S, [-0.5 * S, H * 0.68, -0.3 * S], { tint: -0.05, solid: false }));
      nodes.push(rbox(stoneMat, [0.3, 0.15, 0.24], [0.46, 0.075, 0.2], { round: 0.06, solid: false }));
    } else {
      // Oak: chunky spreading trunk + thick branches + layered multi-lobe canopy
      const trunkH = H * 0.48;
      nodes.push(cyl(barkMat, 0.42, 0.32, 0.28, [0, 0.16, 0], { solid: true, tag: 'tree' }));
      nodes.push(cyl(barkMat, 0.28, trunkH, 0.2, [0, trunkH * 0.5 + 0.1, 0], { rot: [leanZ * 0.6, 0, leanX * 0.6], solid: true }));
      // Root buttresses
      for (let i = 0; i < 3; i++) {
        const a = (i / 3) * Math.PI * 2 + ctx.rand(5, i) * 0.5;
        nodes.push(rbox(barkMat, [0.42, 0.24, 0.2], [Math.cos(a) * 0.28, 0.12, Math.sin(a) * 0.28], { rot: [0, -a, 0.3], round: 0.07, solid: false }));
      }
      // Two visible main branches
      nodes.push(cyl(barkMat, 0.12, 1.15, 0.08, [0.36, trunkH * 0.92, 0.12], { rot: [0.15, 0, -0.58], solid: false }));
      nodes.push(cyl(barkMat, 0.11, 1.05, 0.07, [-0.32, trunkH * 0.9, -0.18], { rot: [-0.22, 0, 0.54], solid: false }));

      // Layered sculpted crown (lathe + accent puffs keeps tris low and chunky!)
      const cy = H * 0.46;
      nodes.push(lathe(leafMat, 1.55 * S, H * 0.52, 1.48 * S, CROWN_PROFILE, [0, cy, 0], { tint: fTint, color2Mix: 0.65, solid: false }));
      nodes.push(lathe(leaf2Mat, 1.0 * S, H * 0.34, 0.95 * S, CROWN_PROFILE, [0.78 * S, cy + 0.22, 0.42 * S], { tint: -0.05, color2Mix: 0.5, solid: false }));
      nodes.push(lathe(leafMat, 0.92 * S, H * 0.32, 0.88 * S, CROWN_PROFILE, [-0.72 * S, cy + 0.28, -0.38 * S], { tint: 0.07, color2Mix: 0.5, solid: false }));
      nodes.push(ball(leaf2Mat, 0.72 * S, 0.52 * S, 0.68 * S, [0.12, cy + H * 0.36, -0.2], { tint: 0.08, solid: false }));

      // Ground contact stones + grass tuft + small fallen leaf/pebble micro-details
      nodes.push(rbox(stoneMat, [0.34, 0.16, 0.26], [0.54, 0.08, 0.28], { round: 0.06, solid: false }));
      nodes.push(rbox(leaf2Mat, [0.32, 0.2, 0.22], [-0.48, 0.1, 0.38], { round: 0.08, tint: 0.06, solid: false }));
      for (let i = 0; i < 6; i++) {
        const a = (i / 6) * Math.PI * 2 + ctx.rand(70 + i, 1) * 0.5;
        const d = 0.55 + ctx.rand(70 + i, 2) * 0.7;
        const m = i % 2 === 0 ? stoneMat : leaf2Mat;
        nodes.push(rbox(m, [0.14, 0.06, 0.11], [Math.cos(a) * d, 0.03, Math.sin(a) * d], { rot: [0, a, 0], round: 0.025, tint: (i - 2.5) * 0.04, solid: false, cast: false, ink: false }));
      }
      nodes.push(rbox(barkMat, [0.2, 0.07, 0.06], [0.68, 0.035, -0.34], { rot: [0, ctx.rand(77, 1) * 2, 0], round: 0.02, solid: false, cast: false, ink: false }));
    }

    return {
      nodes,
      materials: {},
      anchors: [{ id: 'shade', label: 'Under Tree', pos: [1.35, 0, 1.15], face: -0.7 }],
      tags: ['tree', 'nature'],
      footprint: { w: round3(2.8 * S), d: round3(2.8 * S) },
    };
  },
};

// ==================== 8. FOREST ====================

interface ForestParams extends Record<string, unknown> {
  radius: number;
  count: number;
  pineRatio: number;
  rocks: boolean;
}

export const forestGenerator: GeneratorDef<ForestParams> = {
  id: 'forest',
  version: 1,
  category: 'nature',
  name: 'Forest Grove',
  blurb: 'Wooded grove with mossy ground patch, scattered stylized trees, fallen log, boulders, and understory bushes.',
  tags: ['forest', 'nature', 'trees', 'woods'],
  params: {
    radius: { type: 'number', label: 'Radius (m)', min: 6, max: 14, step: 1, default: 9 },
    count: { type: 'number', label: 'Trees', min: 4, max: 10, int: true, default: 7 },
    pineRatio: { type: 'number', label: 'Pine mix', min: 0, max: 1, step: 0.25, default: 0.5 },
    rocks: { type: 'boolean', label: 'Rocks & log', default: true },
  },
  defaults: {
    radius: 9,
    count: 7,
    pineRatio: 0.5,
    rocks: true,
  },
  generate(p, ctx) {
    const pal = ctx.palette;
    const R = clampNum(p.radius, 5, 16);
    const groundMat = patMat(ctx, 'ground', varyHex(pal.ground, ctx, 21, 10, 0.06), 'grass', { role: 'ground', scale: 4, rough: 0.94, seed: ctx.seed });
    const barkMat = patMat(ctx, 'bark', varyHex(pal.wood, ctx, 22, 10, 0.06), 'planks', { role: 'wood', scale: 1.5, rough: 0.92 });
    const leafMat = flatMat(ctx, 'leaf', varyHex(pal.foliage, ctx, 23, 15, 0.07), { role: 'foliage', rough: 0.88, color2: pal.foliage2, sway: { amp: 0.035, speed: 1.3 } });
    const leaf2Mat = flatMat(ctx, 'leaf2', varyHex(pal.foliage2, ctx, 24, 15, 0.07), { role: 'foliage2', rough: 0.9, color2: pal.foliage, sway: { amp: 0.035, speed: 1.3 } });
    const rockMat = flatMat(ctx, 'rock', varyHex(pal.ground2, ctx, 25, 10, 0.05), { role: 'ground2', rough: 0.94 });
    const accentMat = flatMat(ctx, 'accent', varyHex(pal.accent, ctx, 26, 18, 0.08), { role: 'accent', rough: 0.78 });

    const nodes: WorldNode[] = [
      // Soft ground disc clearing
      cyl(groundMat, R + 0.6, 0.14, R + 0.4, [0, -0.07, 0], { solid: false, cast: false }),
    ];

    // Place trees deterministically around a central clearing so actors have space
    const placed: [number, number][] = [];
    for (let i = 0; i < p.count; i++) {
      let x = 0;
      let z = 0;
      for (let a = 0; a < 20; a++) {
        const ang = (i / p.count) * Math.PI * 2 + (ctx.rand(i * 10 + a, 1) - 0.5) * 0.8;
        const dist = 3.0 + ctx.rand(i * 10 + a, 2) * (R - 4.0);
        const tx = Math.cos(ang) * dist;
        const tz = Math.sin(ang) * dist;
        if (!placed.some(([px, pz]) => Math.hypot(px - tx, pz - tz) < 2.5)) {
          x = tx;
          z = tz;
          break;
        }
      }
      placed.push([x, z]);
      const sc = 0.85 + ctx.rand(i, 3) * 0.45;
      const isPine = ctx.rand(i, 4) < p.pineRatio;
      const jTint = (ctx.rand(i, 5) - 0.5) * 0.12;
      const trunkH = 2.0 * sc;

      nodes.push(cyl(barkMat, 0.24 * sc, trunkH, 0.16 * sc, [x, trunkH * 0.5, z], { solid: true, tag: 'tree' }));
      if (isPine) {
        nodes.push(cone(leaf2Mat, 1.35 * sc, 2.0 * sc, [x, trunkH + 0.6 * sc, z], { tint: jTint, color2Mix: 0.5, solid: false }));
        nodes.push(cone(leafMat, 1.0 * sc, 1.7 * sc, [x, trunkH + 1.6 * sc, z], { tint: jTint + 0.04, color2Mix: 0.5, solid: false }));
        nodes.push(cone(leaf2Mat, 0.65 * sc, 1.2 * sc, [x, trunkH + 2.4 * sc, z], { tint: jTint + 0.06, solid: false }));
      } else {
        nodes.push(lathe(leafMat, 1.38 * sc, 2.4 * sc, 1.32 * sc, CROWN_PROFILE, [x, trunkH * 0.72, z], { tint: jTint, color2Mix: 0.6, solid: false }));
        nodes.push(lathe(leaf2Mat, 0.82 * sc, 1.5 * sc, 0.8 * sc, CROWN_PROFILE, [x + 0.58 * sc, trunkH * 1.1, z + 0.3 * sc], { tint: jTint - 0.04, solid: false }));
      }
    }

    // Understory bushes + toadstool accents around clearing edge
    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * Math.PI * 2 + ctx.rand(50 + i, 1) * 0.5;
      const d = 2.6 + ctx.rand(50 + i, 2) * (R * 0.45);
      const bx = Math.cos(a) * d;
      const bz = Math.sin(a) * d;
      const s = 0.7 + ctx.rand(50 + i, 3) * 0.5;
      nodes.push(rbox(i % 2 === 0 ? leafMat : leaf2Mat, [0.95 * s, 0.52 * s, 0.8 * s], [bx, 0.24 * s, bz], { round: 0.22 * s, tint: (ctx.rand(50 + i, 4) - 0.5) * 0.1, solid: false }));
    }

    if (p.rocks) {
      // Fallen log + mossy rocks + small mushrooms
      nodes.push(cyl(barkMat, 0.24, 2.4, 0.2, [-1.9, 0.2, -1.6], { rot: [0, 0.42, Math.PI * 0.5], solid: true }));
      nodes.push(rbox(leafMat, [0.55, 0.14, 0.38], [-1.75, 0.36, -1.55], { rot: [0, 0.42, 0], round: 0.06, tint: 0.06, solid: false }));
      nodes.push(lathe(rockMat, 0.78, 0.68, 0.66, BOULDER_PROFILE, [2.1, 0, -1.8], { tint: -0.04, solid: true }));
      nodes.push(lathe(rockMat, 0.45, 0.42, 0.42, BOULDER_PROFILE, [2.65, 0, -1.4], { tint: 0.06, solid: false }));
      nodes.push(rbox(accentMat, [0.16, 0.1, 0.16], [-1.2, 0.16, -1.35], { round: 0.045, solid: false, cast: false }));
      nodes.push(rbox(accentMat, [0.12, 0.08, 0.12], [-1.02, 0.13, -1.2], { round: 0.035, solid: false, cast: false }));
    }

    return {
      nodes,
      materials: {},
      anchors: [
        { id: 'clearing', label: 'Clearing', pos: [0, 0, 0], face: 0 },
        { id: 'byLog', label: 'By Log', pos: [-1.4, 0, -0.5], face: 0.6 },
      ],
      tags: ['forest', 'nature'],
      footprint: { w: round3(R * 2), d: round3(R * 2) },
    };
  },
};

// ==================== 9. ROCK CLUSTER ====================

interface RockClusterParams extends Record<string, unknown> {
  size: number;
  count: number;
  moss: boolean;
}

export const rockClusterGenerator: GeneratorDef<RockClusterParams> = {
  id: 'rockCluster',
  version: 1,
  category: 'nature',
  name: 'Rock Cluster',
  blurb: 'Chunky sculpted boulders with smaller stones, pebbles, and optional moss caps.',
  tags: ['rock', 'stone', 'nature', 'boulder'],
  params: {
    size: { type: 'number', label: 'Scale', min: 0.6, max: 2.0, step: 0.2, default: 1.1 },
    count: { type: 'number', label: 'Rocks', min: 3, max: 8, int: true, default: 5 },
    moss: { type: 'boolean', label: 'Moss tufts', default: true },
  },
  defaults: {
    size: 1.1,
    count: 5,
    moss: true,
  },
  generate(p, ctx) {
    const pal = ctx.palette;
    const rockMat = patMat(ctx, 'rock', varyHex(pal.ground2, ctx, 31, 14, 0.08), 'stone', { role: 'ground2', scale: 2.4, rough: 0.94, seed: ctx.seed });
    const rock2Mat = flatMat(ctx, 'rock2', varyHex(pal.ground, ctx, 32, 14, 0.08), { role: 'ground', rough: 0.92 });
    const mossMat = flatMat(ctx, 'moss', varyHex(pal.foliage, ctx, 33, 16, 0.07), { role: 'foliage', rough: 0.9 });
    const S = clampNum(p.size * (0.92 + ctx.rand(34, 1) * 0.16), 0.5, 2.2);

    const nodes: WorldNode[] = [];
    for (let i = 0; i < p.count; i++) {
      const ang = (i / p.count) * Math.PI * 2 + ctx.rand(i, 1) * 0.7;
      const dist = i === 0 ? 0 : (0.5 + ctx.rand(i, 2) * 0.95) * S;
      const sx = (i === 0 ? 0.95 : 0.35 + ctx.rand(i, 3) * 0.45) * S;
      const sy = (i === 0 ? 0.85 : 0.28 + ctx.rand(i, 4) * 0.45) * S;
      const sz = (i === 0 ? 0.82 : 0.35 + ctx.rand(i, 5) * 0.42) * S;
      const rx = Math.cos(ang) * dist;
      const rz = Math.sin(ang) * dist;
      const tint = (ctx.rand(i, 6) - 0.5) * 0.12;
      const mat = i % 2 === 0 ? rockMat : rock2Mat;

      if (i < 3) {
        nodes.push(lathe(mat, sx, sy, sz, BOULDER_PROFILE, [rx, -0.02, rz], { rot: [0, ctx.rand(i, 7) * 3.14, 0], tint, color2Mix: 0.45, solid: i === 0 }));
      } else {
        nodes.push(rbox(mat, [sx * 1.6, sy * 1.2, sz * 1.5], [rx, sy * 0.5, rz], { rot: [(ctx.rand(i, 8) - 0.5) * 0.2, ctx.rand(i, 7) * 3.14, (ctx.rand(i, 9) - 0.5) * 0.2], round: Math.min(sx, sy, sz) * 0.38, tint, solid: false }));
      }
      if (p.moss && i < 3) {
        nodes.push(rbox(mossMat, [sx * 0.95, 0.16 * S, sz * 0.85], [rx, sy * 0.82, rz], { round: 0.08 * S, tint: i * 0.04, solid: false }));
      }
    }
    // Scattered ground pebbles & lichen chips (< 0.25 m micro-details)
    for (let i = 0; i < 6; i++) {
      const a = ctx.rand(30 + i, 1) * Math.PI * 2;
      const d = (0.75 + ctx.rand(30 + i, 2) * 0.85) * S;
      const ps = (0.11 + ctx.rand(30 + i, 3) * 0.08);
      nodes.push(rbox(i % 3 === 0 ? mossMat : rock2Mat, [ps, ps * 0.55, ps * 0.85], [Math.cos(a) * d, ps * 0.28, Math.sin(a) * d], { rot: [0, a, 0], round: ps * 0.25, tint: (i - 2.5) * 0.04, solid: false, cast: false, ink: false }));
    }

    return {
      nodes,
      materials: {},
      tags: ['rock', 'nature'],
      footprint: { w: round3(2.8 * S), d: round3(2.8 * S) },
    };
  },
};
