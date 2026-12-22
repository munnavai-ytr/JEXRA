import type { WorldNode } from '../types';
import {
  ball,
  blendHex,
  clampNum,
  cyl,
  flatMat,
  microStud,
  patMat,
  rbox,
  round3,
  varyHex,
} from './helpers';
import type { GeneratorDef } from './types';

// ==================== 4. LIVING SET ====================

interface LivingSetParams extends Record<string, unknown> {
  sofaSeats: number;
  armchair: boolean;
  tvStand: boolean;
  plant: boolean;
}

export const livingSetGenerator: GeneratorDef<LivingSetParams> = {
  id: 'livingSet',
  version: 1,
  category: 'interior',
  name: 'Living Set',
  blurb: 'Cozy living room furniture set: sofa with cushions, coffee table, mug/books, armchair, floor lamp, and plant.',
  tags: ['furniture', 'living', 'interior', 'sofa'],
  params: {
    sofaSeats: { type: 'number', label: 'Sofa seats', min: 2, max: 3, int: true, default: 3 },
    armchair: { type: 'boolean', label: 'Armchair', default: true },
    tvStand: { type: 'boolean', label: 'Side table & lamp', default: true },
    plant: { type: 'boolean', label: 'Potted plant', default: true },
  },
  defaults: {
    sofaSeats: 3,
    armchair: true,
    tvStand: true,
    plant: true,
  },
  generate(p, ctx) {
    const pal = ctx.palette;
    const swap = ctx.rand(1, 1) > 0.5;
    const sofaMat = flatMat(ctx, 'sofa', varyHex(swap ? pal.accent : pal.accent2, ctx, 2, 18, 0.07), { role: 'accent', rough: 0.92 });
    const sofa2Mat = flatMat(ctx, 'sofa2', varyHex(swap ? pal.accent2 : pal.accent, ctx, 3, 18, 0.07), { role: 'accent2', rough: 0.92 });
    const woodMat = patMat(ctx, 'wood', varyHex(pal.wood, ctx, 4, 10, 0.06), 'planks', { role: 'wood', scale: 1.8, rough: 0.72, seed: ctx.seed });
    const trimMat = flatMat(ctx, 'trim', varyHex(pal.trim, ctx, 5, 8, 0.04), { role: 'trim', rough: 0.78 });
    const metalMat = flatMat(ctx, 'metal', pal.metal, { role: 'metal', rough: 0.42 });
    const foliageMat = flatMat(ctx, 'foliage', varyHex(pal.foliage, ctx, 6, 14, 0.06), { role: 'foliage', rough: 0.88 });
    const glowMat = flatMat(ctx, 'glow', pal.glow, {
      role: 'glow',
      rough: 0.35,
      emissive: { color: pal.glow, intensity: 0.3, night: 1.6 },
    });

    const swBase = p.sofaSeats === 3 ? 2.24 : 1.64;
    const sw = round3(swBase * (0.94 + ctx.rand(7, 1) * 0.12));
    const nodes: WorldNode[] = [];

    // Sofa (seat height ~0.45m)
    nodes.push(rbox(woodMat, [sw, 0.14, 0.82], [0, 0.18, -1.0], { round: 0.03, solid: true, tag: 'sofa' }));
    for (const sx of [-1, 1]) {
      for (const sz of [-1, 1]) {
        nodes.push(cyl(woodMat, 0.04, 0.14, 0.035, [sx * (sw * 0.5 - 0.14), 0.07, -1.0 + sz * 0.3], { solid: false }));
      }
    }
    // Seat cushions
    const cW = (sw - 0.28) / p.sofaSeats;
    for (let i = 0; i < p.sofaSeats; i++) {
      const cx = -((p.sofaSeats - 1) * cW) * 0.5 + i * cW;
      nodes.push(rbox(sofaMat, [cW - 0.04, 0.2, 0.72], [cx, 0.35, -0.96], { round: 0.07, tint: (i - 1) * 0.03, solid: false, tag: 'sofa' }));
      nodes.push(rbox(sofaMat, [cW - 0.04, 0.44, 0.22], [cx, 0.65, -1.26], { rot: [-0.14, 0, 0], round: 0.07, tint: (i - 1) * 0.02, solid: false }));
    }
    // Back frame + armrests + seeded throw pillows
    nodes.push(rbox(sofaMat, [sw, 0.68, 0.2], [0, 0.56, -1.36], { round: 0.07, tint: -0.06, solid: false }));
    nodes.push(rbox(sofaMat, [0.22, 0.46, 0.82], [-sw * 0.5 + 0.11, 0.46, -1.0], { round: 0.08, tint: -0.04, solid: false }));
    nodes.push(rbox(sofaMat, [0.22, 0.46, 0.82], [sw * 0.5 - 0.11, 0.46, -1.0], { round: 0.08, tint: -0.04, solid: false }));
    nodes.push(rbox(sofa2Mat, [0.34, 0.34, 0.14], [-sw * 0.33, 0.56, -1.14], { rot: [0.15, 0.2 + (ctx.rand(8, 1) - 0.5) * 0.3, 0.18], round: 0.06, solid: false }));
    nodes.push(rbox(trimMat, [0.32, 0.32, 0.13], [sw * 0.34, 0.55, -1.13], { rot: [0.12, -0.22 + (ctx.rand(9, 1) - 0.5) * 0.3, -0.15], round: 0.06, solid: false }));
    if (ctx.rand(10, 1) > 0.45) {
      nodes.push(rbox(sofa2Mat, [0.28, 0.28, 0.12], [(ctx.rand(11, 1) - 0.5) * 0.4, 0.53, -1.12], { rot: [0.1, (ctx.rand(12, 1) - 0.5) * 0.4, 0.08], round: 0.06, tint: 0.06, solid: false }));
    }

    // Coffee table (seeded shape proportion & clutter layout)
    const ctW = round3(1.18 + ctx.rand(13, 1) * 0.22);
    const ctD = round3(0.66 + ctx.rand(14, 1) * 0.14);
    nodes.push(rbox(woodMat, [ctW, 0.08, ctD], [0, 0.42, 0.12], { round: 0.03, solid: true }));
    for (const sx of [-1, 1]) {
      for (const sz of [-1, 1]) {
        nodes.push(rbox(woodMat, [0.08, 0.4, 0.08], [sx * (ctW * 0.4), 0.2, 0.12 + sz * (ctD * 0.36)], { round: 0.02, solid: false }));
      }
    }
    const flip = ctx.rand(15, 1) > 0.5 ? 1 : -1;
    nodes.push(rbox(woodMat, [ctW * 0.76, 0.05, ctD * 0.68], [0, 0.18, 0.12], { round: 0.015, tint: -0.05, solid: false }));
    nodes.push(rbox(sofa2Mat, [0.28, 0.05, 0.2], [-0.26 * flip, 0.485, 0.08], { rot: [0, 0.18 * flip, 0], round: 0.01, solid: false, cast: false }));
    nodes.push(rbox(trimMat, [0.24, 0.04, 0.18], [-0.25 * flip, 0.53, 0.09], { rot: [0, -0.12 * flip, 0], round: 0.01, solid: false, cast: false }));
    nodes.push(cyl(trimMat, 0.05, 0.1, 0.055, [0.28 * flip, 0.51, 0.18], { solid: false, cast: false }));
    nodes.push(microStud(sofaMat, 0.09, [0.1 * flip, 0.5, 0.02]));

    // Armchair (seat height ~0.46m, slightly angled by seed)
    if (p.armchair) {
      const side = ctx.rand(16, 1) > 0.25 ? 1 : -1;
      const ax = side * (sw * 0.5 + 0.66 + (ctx.rand(17, 1) - 0.5) * 0.14);
      const az = -0.18 + (ctx.rand(18, 1) - 0.5) * 0.18;
      const ry = side * (-0.62 + (ctx.rand(19, 1) - 0.5) * 0.2);
      nodes.push(rbox(sofa2Mat, [0.76, 0.2, 0.72], [ax, 0.36, az], { rot: [0, ry, 0], round: 0.07, solid: true, tag: 'chair' }));
      nodes.push(rbox(sofa2Mat, [0.76, 0.48, 0.22], [ax + side * 0.18, 0.68, az - 0.22], { rot: [-0.14, ry, 0], round: 0.07, solid: false }));
      nodes.push(rbox(woodMat, [0.1, 0.36, 0.7], [ax - 0.28, 0.36, az - 0.2], { rot: [0, ry, 0], round: 0.03, solid: false }));
      nodes.push(rbox(woodMat, [0.1, 0.36, 0.7], [ax + 0.28, 0.36, az + 0.2], { rot: [0, ry, 0], round: 0.03, solid: false }));
      nodes.push(cyl(woodMat, 0.04, 0.26, 0.03, [ax - 0.22, 0.13, az + 0.18], { solid: false }));
      nodes.push(cyl(woodMat, 0.04, 0.26, 0.03, [ax + 0.22, 0.13, az - 0.18], { solid: false }));
    }

    // Side table (human table height 0.75m) + glowing lamp
    if (p.tvStand) {
      const lx = -sw * 0.5 - 0.48;
      nodes.push(cyl(woodMat, 0.28, 0.06, 0.28, [lx, 0.72, -0.92], { solid: true, tag: 'table' }));
      nodes.push(cyl(metalMat, 0.05, 0.7, 0.05, [lx, 0.35, -0.92], { solid: false }));
      nodes.push(cyl(metalMat, 0.22, 0.04, 0.2, [lx, 0.02, -0.92], { solid: false }));
      nodes.push(cyl(metalMat, 0.09, 0.26, 0.07, [lx, 0.88, -0.92], { solid: false }));
      nodes.push(cyl(ctx.rand(20, 1) > 0.5 ? glowMat : trimMat, 0.2, 0.24, 0.14, [lx, 1.08, -0.92], { solid: false, cast: false }));
      nodes.push(microStud(glowMat, 0.1, [lx, 1.04, -0.92]));
    }

    // Potted floor plant
    if (p.plant) {
      const px = -sw * 0.5 - 0.65;
      const pz = 0.2 + (ctx.rand(21, 1) - 0.5) * 0.22;
      const pSc = 0.9 + ctx.rand(22, 1) * 0.24;
      nodes.push(cyl(ctx.rand(23, 1) > 0.5 ? sofaMat : trimMat, 0.18, 0.36, 0.24, [px, 0.18, pz], { tint: -0.05, solid: false }));
      nodes.push(cyl(woodMat, 0.045, 0.42 * pSc, 0.035, [px, 0.52, pz], { solid: false }));
      nodes.push(ball(foliageMat, 0.26 * pSc, 0.22 * pSc, 0.26 * pSc, [px, 0.76, pz], { solid: false }));
      nodes.push(ball(foliageMat, 0.18 * pSc, 0.16 * pSc, 0.18 * pSc, [px + 0.14, 0.88, pz + 0.08], { tint: 0.08, solid: false }));
      nodes.push(ball(foliageMat, 0.16 * pSc, 0.14 * pSc, 0.16 * pSc, [px - 0.12, 0.68, pz - 0.1], { tint: -0.07, solid: false }));
    }

    return {
      nodes,
      materials: {},
      anchors: [
        { id: 'frontSofa', label: 'By Sofa', pos: [0, 0, -0.38], face: 0 },
        { id: 'tableSide', label: 'By Table', pos: [0, 0, 0.92], face: Math.PI },
      ],
      tags: ['living', 'furniture'],
      footprint: { w: sw + 1.8, d: 2.6 },
    };
  },
};

// ==================== 5. BEDROOM SET ====================

interface BedroomSetParams extends Record<string, unknown> {
  bedSize: 'single' | 'double';
  nightstands: boolean;
  wardrobe: boolean;
}

export const bedroomSetGenerator: GeneratorDef<BedroomSetParams> = {
  id: 'bedroomSet',
  version: 1,
  category: 'interior',
  name: 'Bedroom Set',
  blurb: 'Bedroom furniture set with bed frame, headboard, mattress, pillows, blanket, nightstands, lamps, and wardrobe.',
  tags: ['furniture', 'bedroom', 'interior', 'bed'],
  params: {
    bedSize: { type: 'enum', label: 'Bed size', options: ['single', 'double'], default: 'double' },
    nightstands: { type: 'boolean', label: 'Nightstands', default: true },
    wardrobe: { type: 'boolean', label: 'Wardrobe', default: true },
  },
  defaults: {
    bedSize: 'double',
    nightstands: true,
    wardrobe: true,
  },
  generate(p, ctx) {
    const pal = ctx.palette;
    const bw = round3((p.bedSize === 'double' ? 1.72 : 1.15) * (0.95 + ctx.rand(1, 1) * 0.1));
    const bl = round3(2.08 * (0.96 + ctx.rand(2, 1) * 0.08));
    const swap = ctx.rand(3, 1) > 0.5;

    const woodMat = patMat(ctx, 'wood', varyHex(pal.wood, ctx, 4, 12, 0.07), 'planks', { role: 'wood', scale: 1.8, rough: 0.74, seed: ctx.seed });
    const sheetMat = flatMat(ctx, 'sheet', varyHex(pal.trim, ctx, 5, 8, 0.04), { role: 'trim', rough: 0.92 });
    const blanketMat = flatMat(ctx, 'blanket', varyHex(swap ? pal.accent2 : pal.accent, ctx, 6, 20, 0.08), { role: 'accent2', rough: 0.92 });
    const pillowMat = flatMat(ctx, 'pillow', varyHex(swap ? pal.accent : blendHex(pal.accent2, pal.base, 0.35), ctx, 7, 18, 0.08), { role: 'accent', rough: 0.92 });
    const metalMat = flatMat(ctx, 'metal', pal.metal, { role: 'metal', rough: 0.42 });
    const glowMat = flatMat(ctx, 'glow', pal.glow, {
      role: 'glow',
      rough: 0.35,
      emissive: { color: pal.glow, intensity: 0.25, night: 1.6 },
    });

    const hbH = 0.95 + ctx.rand(8, 1) * 0.22;
    const nodes: WorldNode[] = [
      // Bed frame (top height ~0.56m)
      rbox(woodMat, [bw + 0.14, 0.2, bl + 0.12], [0, 0.22, 0], { round: 0.03, solid: true, tag: 'bed' }),
      // Legs
      rbox(woodMat, [0.1, 0.16, 0.1], [-bw * 0.5, 0.08, -bl * 0.5 + 0.08], { round: 0.02, solid: false }),
      rbox(woodMat, [0.1, 0.16, 0.1], [bw * 0.5, 0.08, -bl * 0.5 + 0.08], { round: 0.02, solid: false }),
      rbox(woodMat, [0.1, 0.16, 0.1], [-bw * 0.5, 0.08, bl * 0.5 - 0.08], { round: 0.02, solid: false }),
      rbox(woodMat, [0.1, 0.16, 0.1], [bw * 0.5, 0.08, bl * 0.5 - 0.08], { round: 0.02, solid: false }),
      // Headboard & footboard
      rbox(woodMat, [bw + 0.18, hbH, 0.1], [0, hbH * 0.5 + 0.1, -bl * 0.5 - 0.03], { round: 0.04, tint: -0.05, solid: false }),
      rbox(woodMat, [bw + 0.12, 0.44 + ctx.rand(9, 1) * 0.1, 0.08], [0, 0.28, bl * 0.5 + 0.03], { round: 0.03, tint: -0.05, solid: false }),
      // Mattress
      rbox(sheetMat, [bw, 0.24, bl - 0.06], [0, 0.44, 0], { round: 0.06, solid: false, tag: 'bed' }),
      // Folded blanket & accent throw
      rbox(blanketMat, [bw + 0.06, 0.22, bl * (0.56 + ctx.rand(10, 1) * 0.12)], [0, 0.48, bl * 0.18], { round: 0.07, solid: false }),
      rbox(sheetMat, [bw + 0.07, 0.09, 0.22], [0, 0.57, -bl * 0.12], { round: 0.04, solid: false }),
      rbox(pillowMat, [bw + 0.08, 0.06, 0.34], [0, 0.58, bl * (0.3 + ctx.rand(11, 1) * 0.08)], { round: 0.03, solid: false }),
    ];

    // Pillows (seeded yaw angles)
    if (p.bedSize === 'double') {
      nodes.push(rbox(sheetMat, [0.58, 0.14, 0.38], [-0.38, 0.61, -bl * 0.34], { rot: [0.16, 0.08 * (ctx.rand(12, 1) - 0.5), 0], round: 0.06, solid: false }));
      nodes.push(rbox(sheetMat, [0.58, 0.14, 0.38], [0.38, 0.61, -bl * 0.34], { rot: [0.16, -0.08 * (ctx.rand(13, 1) - 0.5), 0], round: 0.06, solid: false }));
      if (ctx.rand(14, 1) > 0.45) {
        nodes.push(rbox(pillowMat, [0.34, 0.14, 0.28], [0, 0.64, -bl * 0.22], { rot: [0.22, (ctx.rand(15, 1) - 0.5) * 0.25, 0], round: 0.06, solid: false }));
      }
    } else {
      nodes.push(rbox(sheetMat, [0.64, 0.15, 0.38], [0, 0.61, -bl * 0.34], { rot: [0.16, (ctx.rand(12, 1) - 0.5) * 0.15, 0], round: 0.06, solid: false }));
    }

    // Optional foot bench
    if (ctx.rand(16, 1) > 0.5) {
      nodes.push(rbox(pillowMat, [bw * 0.72, 0.09, 0.38], [0, 0.42, bl * 0.5 + 0.36], { round: 0.04, solid: false, tag: 'bench' }));
      nodes.push(rbox(woodMat, [0.06, 0.38, 0.06], [-bw * 0.28, 0.19, bl * 0.5 + 0.36], { round: 0.015, solid: false }));
      nodes.push(rbox(woodMat, [0.06, 0.38, 0.06], [bw * 0.28, 0.19, bl * 0.5 + 0.36], { round: 0.015, solid: false }));
    }

    // Nightstands + lamps + small book/clock clutter
    if (p.nightstands) {
      for (const sx of [-1, 1]) {
        const nx = sx * (bw * 0.5 + 0.44);
        const nz = -bl * 0.5 + 0.28;
        nodes.push(rbox(woodMat, [0.5, 0.52, 0.44], [nx, 0.26, nz], { round: 0.03, solid: true }));
        nodes.push(rbox(woodMat, [0.42, 0.18, 0.04], [nx, 0.38, nz + 0.22], { round: 0.01, tint: 0.05, solid: false }));
        nodes.push(microStud(metalMat, 0.06, [nx, 0.38, nz + 0.25]));
        nodes.push(cyl(metalMat, 0.09, 0.2, 0.07, [nx, 0.62, nz], { solid: false }));
        nodes.push(cyl(glowMat, 0.16, 0.2, 0.11, [nx, 0.8, nz], { solid: false, cast: false }));
        if (sx === 1 && ctx.rand(17, 1) > 0.3) {
          nodes.push(microStud(pillowMat, 0.12, [nx - 0.14, 0.57, nz + 0.12]));
        } else if (sx === -1) {
          nodes.push(rbox(blanketMat, [0.18, 0.04, 0.14], [nx + 0.12, 0.54, nz + 0.1], { rot: [0, 0.25, 0], round: 0.01, solid: false, cast: false }));
        }
      }
    }

    // Wardrobe (seeded side)
    if (p.wardrobe) {
      const side = ctx.rand(18, 1) > 0.3 ? 1 : -1;
      const wx = side * (bw * 0.5 + 1.38);
      const wz = -bl * 0.5 + 0.28;
      nodes.push(rbox(woodMat, [1.05, 1.98, 0.58], [wx, 0.99, wz], { round: 0.035, tint: -0.06, solid: true }));
      nodes.push(rbox(woodMat, [1.14, 0.1, 0.64], [wx, 2.02, wz], { round: 0.025, solid: false }));
      nodes.push(rbox(woodMat, [0.46, 1.72, 0.04], [wx - 0.25, 0.98, wz + 0.3], { round: 0.015, tint: 0.04, solid: false }));
      nodes.push(rbox(woodMat, [0.46, 1.72, 0.04], [wx + 0.25, 0.98, wz + 0.3], { round: 0.015, tint: 0.04, solid: false }));
      nodes.push(rbox(metalMat, [0.04, 0.18, 0.06], [wx - 0.06, 1.0, wz + 0.34], { round: 0.015, solid: false, cast: false }));
      nodes.push(rbox(metalMat, [0.04, 0.18, 0.06], [wx + 0.06, 1.0, wz + 0.34], { round: 0.015, solid: false, cast: false }));
    }

    return {
      nodes,
      materials: {},
      anchors: [
        { id: 'besideBed', label: 'Beside Bed', pos: [-bw * 0.5 - 0.55, 0, 0.45], face: 1.57 },
        { id: 'footBed', label: 'Foot of Bed', pos: [0, 0, bl * 0.5 + 0.72], face: Math.PI },
      ],
      tags: ['bedroom', 'furniture'],
      footprint: { w: bw + 2.4, d: bl + 0.8 },
    };
  },
};

// ==================== 6. KITCHEN SET ====================

interface KitchenSetParams extends Record<string, unknown> {
  length: number;
  island: boolean;
  fridge: boolean;
}

export const kitchenSetGenerator: GeneratorDef<KitchenSetParams> = {
  id: 'kitchenSet',
  version: 1,
  category: 'interior',
  name: 'Kitchen Set',
  blurb: 'Compact kitchen run with counter cabinets, sink, stove, overhead cupboards, fridge, and optional island with stools.',
  tags: ['furniture', 'kitchen', 'interior', 'counter'],
  params: {
    length: { type: 'number', label: 'Counter length', min: 2.8, max: 5.2, step: 0.4, default: 3.6 },
    island: { type: 'boolean', label: 'Island & stools', default: true },
    fridge: { type: 'boolean', label: 'Fridge', default: true },
  },
  defaults: {
    length: 3.6,
    island: true,
    fridge: true,
  },
  generate(p, ctx) {
    const pal = ctx.palette;
    const L = round3(clampNum(p.length + (ctx.rand(1, 1) - 0.5) * 0.32, 2.8, 5.2));
    const cabHex = ctx.rand(2, 1) > 0.45 ? pal.base2 : blendHex(pal.base2, pal.wood, 0.35);
    const cabMat = flatMat(ctx, 'cabinet', varyHex(cabHex, ctx, 3, 14, 0.07), { role: 'base2', rough: 0.72 });
    const topMat = flatMat(ctx, 'top', varyHex(pal.trim, ctx, 4, 8, 0.04), { role: 'trim', rough: 0.48 });
    const metalMat = flatMat(ctx, 'metal', pal.metal, { role: 'metal', rough: 0.35 });
    const accentMat = flatMat(ctx, 'accent', varyHex(ctx.rand(5, 1) > 0.5 ? pal.accent : pal.accent2, ctx, 6, 18, 0.08), { role: 'accent', rough: 0.55 });
    const woodMat = flatMat(ctx, 'wood', varyHex(pal.wood, ctx, 7, 10, 0.06), { role: 'wood', rough: 0.76 });
    const tileMat = patMat(ctx, 'splash', varyHex(pal.trim, ctx, 8, 8, 0.05), 'tiles', { role: 'trim', scale: 0.9, rough: 0.52, seed: ctx.seed });

    const flip = ctx.rand(9, 1) > 0.5 ? 1 : -1;
    const nodes: WorldNode[] = [
      // Base cabinet run (counter height 0.90m)
      rbox(cabMat, [L, 0.84, 0.64], [0, 0.42, -0.9], { round: 0.025, solid: true, tag: 'counter' }),
      rbox(topMat, [L + 0.06, 0.06, 0.7], [0, 0.87, -0.89], { round: 0.015, solid: false, tag: 'counter' }),
      // Backsplash
      rbox(tileMat, [L, 0.62, 0.05], [0, 1.21, -1.2], { round: 0.01, solid: false, cast: false }),
      // Overhead cupboards
      rbox(cabMat, [L * 0.78, 0.68, 0.36], [-L * 0.08 * flip, 1.86, -1.04], { round: 0.025, tint: 0.04, solid: false }),
      rbox(topMat, [L * 0.78 + 0.04, 0.06, 0.4], [-L * 0.08 * flip, 2.22, -1.03], { round: 0.015, solid: false }),
    ];

    // Cabinet doors & handles
    const doors = Math.max(3, Math.round(L / 0.75));
    const dw = (L - 0.16) / doors;
    for (let i = 0; i < doors; i++) {
      const dx = -L * 0.5 + 0.08 + dw * (i + 0.5);
      nodes.push(rbox(cabMat, [dw - 0.05, 0.68, 0.04], [dx, 0.42, -0.57], { round: 0.01, tint: -0.05, solid: false }));
      nodes.push(rbox(metalMat, [0.03, 0.14, 0.04], [dx + dw * 0.28, 0.58, -0.54], { round: 0.01, solid: false, cast: false }));
    }

    // Stove burners + pot (swappable side by seed)
    const sx = -L * 0.22 * flip;
    nodes.push(rbox(metalMat, [0.68, 0.03, 0.54], [sx, 0.915, -0.88], { round: 0.01, solid: false, cast: false }));
    nodes.push(cyl(accentMat, 0.13, 0.16, 0.13, [sx - 0.16 * flip, 1.0, -0.86], { solid: false, cast: false }));
    nodes.push(cyl(metalMat, 0.15, 0.03, 0.14, [sx - 0.16 * flip, 1.09, -0.86], { solid: false, cast: false }));
    nodes.push(microStud(accentMat, 0.09, [sx + 0.16 * flip, 0.95, -0.78]));

    // Sink & faucet
    const skX = L * 0.2 * flip;
    nodes.push(rbox(metalMat, [0.56, 0.035, 0.42], [skX, 0.905, -0.88], { round: 0.01, tint: 0.06, solid: false, cast: false }));
    nodes.push(cyl(metalMat, 0.025, 0.24, 0.02, [skX, 1.02, -1.1], { solid: false, cast: false }));
    nodes.push(rbox(metalMat, [0.04, 0.04, 0.16], [skX, 1.13, -1.03], { round: 0.01, solid: false, cast: false }));
    // Countertop cutting board & jars
    nodes.push(rbox(woodMat, [0.34, 0.03, 0.24], [0, 0.915, -0.82], { rot: [0, (ctx.rand(10, 1) - 0.5) * 0.25, 0], round: 0.008, solid: false, cast: false }));
    if (ctx.rand(11, 1) > 0.4) {
      nodes.push(microStud(topMat, 0.1, [0.1, 0.98, -1.02]));
      nodes.push(microStud(accentMat, 0.09, [-0.04, 0.97, -1.04]));
    }

    // Fridge
    if (p.fridge) {
      const fx = L * 0.5 + 0.48;
      nodes.push(rbox(topMat, [0.78, 1.82, 0.74], [fx, 0.91, -0.85], { round: 0.05, solid: true }));
      nodes.push(rbox(topMat, [0.72, 0.56, 0.04], [fx, 1.48, -0.47], { round: 0.02, tint: 0.05, solid: false }));
      nodes.push(rbox(topMat, [0.72, 1.04, 0.04], [fx, 0.62, -0.47], { round: 0.02, tint: 0.05, solid: false }));
      nodes.push(rbox(metalMat, [0.03, 0.28, 0.06], [fx - 0.26, 1.44, -0.42], { round: 0.01, solid: false, cast: false }));
      nodes.push(rbox(metalMat, [0.03, 0.36, 0.06], [fx - 0.26, 0.86, -0.42], { round: 0.01, solid: false, cast: false }));
    }

    // Island + 2 bar stools
    if (p.island) {
      const iw = round3(1.7 + ctx.rand(12, 1) * 0.28);
      nodes.push(rbox(cabMat, [iw, 0.84, 0.78], [0, 0.42, 0.62], { round: 0.03, solid: true, tag: 'counter' }));
      nodes.push(rbox(woodMat, [iw + 0.16, 0.06, 0.94], [0, 0.87, 0.66], { round: 0.02, solid: false }));
      for (const sxi of [-0.48, 0.48]) {
        const sj = (ctx.rand(13 + sxi, 1) - 0.5) * 0.08;
        nodes.push(cyl(woodMat, 0.17, 0.06, 0.17, [sxi + sj, 0.48, 1.24], { solid: false, tag: 'chair' }));
        nodes.push(cyl(metalMat, 0.035, 0.46, 0.03, [sxi + sj, 0.23, 1.24], { solid: false }));
        nodes.push(cyl(metalMat, 0.18, 0.03, 0.16, [sxi + sj, 0.02, 1.24], { solid: false }));
      }
      nodes.push(cyl(accentMat, 0.14, 0.08, 0.16, [0.15 * flip, 0.94, 0.56], { solid: false, cast: false }));
      nodes.push(microStud(topMat, 0.1, [0.18 * flip, 1.0, 0.54]));
    }

    return {
      nodes,
      materials: {},
      anchors: [
        { id: 'atCounter', label: 'At Counter', pos: [0, 0, -0.1], face: Math.PI },
        { id: 'atIsland', label: 'At Island', pos: [0, 0, 1.75], face: Math.PI },
      ],
      tags: ['kitchen', 'furniture'],
      footprint: { w: L + (p.fridge ? 1.1 : 0.4), d: p.island ? 2.8 : 1.4 },
    };
  },
};
