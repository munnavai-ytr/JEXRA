import type { WorldNode } from '../types';
import {
  ball,
  blendHex,
  box,
  clampNum,
  cyl,
  flatMat,
  microStud,
  patMat,
  pick,
  rbox,
  round3,
  varyHex,
} from './helpers';
import type { GeneratorDef } from './types';

// ==================== 1. OFFICE SET ====================

interface OfficeSetParams extends Record<string, unknown> {
  desks: number;
  bookshelf: boolean;
  plants: boolean;
  rug: boolean;
}

export const officeSetGenerator: GeneratorDef<OfficeSetParams> = {
  id: 'officeSet',
  version: 1,
  category: 'interior',
  name: 'Office Set',
  blurb: 'Interior office furniture set with desks, monitors, rolling chairs, filing cabinet, bookshelf, and coffee mugs.',
  tags: ['office', 'interior', 'desk', 'furniture'],
  params: {
    desks: { type: 'number', label: 'Desks', min: 1, max: 3, int: true, default: 2 },
    bookshelf: { type: 'boolean', label: 'Bookshelf', default: true },
    plants: { type: 'boolean', label: 'Potted plant', default: true },
    rug: { type: 'boolean', label: 'Floor rug', default: true },
  },
  defaults: { desks: 2, bookshelf: true, plants: true, rug: true },
  generate(p, ctx) {
    const pal = ctx.palette;
    const woodMat = patMat(ctx, 'wood', varyHex(pal.wood, ctx, 10, 12, 0.06), 'planks', { role: 'wood', scale: 2.2, rough: 0.72, seed: ctx.seed });
    const metalMat = flatMat(ctx, 'metal', varyHex(pal.metal, ctx, 11, 10, 0.06), { role: 'metal', rough: 0.42 });
    const chairMat = flatMat(ctx, 'chair', varyHex(pick([pal.accent2, pal.accent, pal.metal], ctx.rand(12, 1)), ctx, 13, 16, 0.07), { role: 'accent2', rough: 0.86 });
    const trimMat = flatMat(ctx, 'trim', varyHex(pal.trim, ctx, 14, 8, 0.05), { role: 'trim', rough: 0.8 });
    const screenMat = flatMat(ctx, 'screen', '#3A6B8A', {
      rough: 0.22,
      emissive: { color: '#7AC4E8', intensity: 0.45, night: 1.5 },
    });
    const rugMat = patMat(ctx, 'rug', varyHex(blendHex(pal.base2, pal.accent2, 0.35), ctx, 15, 16, 0.06), 'stripes', { role: 'base2', scale: 1.8, rough: 0.94 });
    const leafMat = flatMat(ctx, 'leaf', varyHex(pal.foliage, ctx, 16, 16, 0.06), { role: 'foliage', rough: 0.86 });
    const accentMat = flatMat(ctx, 'accent', varyHex(pal.accent, ctx, 17, 18, 0.07), { role: 'accent', rough: 0.76 });

    const nodes: WorldNode[] = [];
    if (p.rug) {
      nodes.push(rbox(rugMat, [4.6, 0.04, 3.2], [0, 0.02, 0.2], { round: 0.015, solid: false, cast: false }));
    }

    const deskCount = Math.round(clampNum(p.desks, 1, 3));
    const spacing = 2.05;
    for (let i = 0; i < deskCount; i++) {
      const dx = (i - (deskCount - 1) * 0.5) * spacing;
      const dz = -0.55 + (ctx.rand(20 + i, 1) - 0.5) * 0.14;
      const deskW = round3(1.48 * (0.94 + ctx.rand(20 + i, 2) * 0.12));
      // Desk top + steel legs
      nodes.push(rbox(woodMat, [deskW, 0.07, 0.76], [dx, 0.74, dz], { round: 0.02, tag: 'table', solid: true }));
      for (const lx of [-deskW * 0.44, deskW * 0.44]) {
        for (const lz of [-0.3, 0.3]) {
          nodes.push(rbox(metalMat, [0.07, 0.72, 0.07], [dx + lx, 0.36, dz + lz], { round: 0.015, solid: false }));
        }
      }
      // Monitor + stand + keyboard + coffee mug + papers
      nodes.push(rbox(metalMat, [0.22, 0.03, 0.18], [dx, 0.79, dz - 0.16], { round: 0.01, solid: false, cast: false }));
      nodes.push(rbox(metalMat, [0.06, 0.16, 0.05], [dx, 0.87, dz - 0.18], { round: 0.01, solid: false, cast: false }));
      nodes.push(rbox(screenMat, [0.58, 0.34, 0.04], [dx, 1.05, dz - 0.15], { round: 0.015, solid: false }));
      nodes.push(rbox(trimMat, [0.34, 0.025, 0.12], [dx, 0.79, dz + 0.1], { round: 0.008, solid: false, cast: false }));
      nodes.push(microStud(accentMat, 0.09, [dx + deskW * 0.32, 0.82, dz + 0.12], { tint: i * 0.05 }));
      nodes.push(rbox(trimMat, [0.2, 0.02, 0.24], [dx - deskW * 0.3, 0.79, dz + 0.08], { rot: [0, (ctx.rand(25 + i, 1) - 0.5) * 0.4, 0], round: 0.005, solid: false, cast: false }));
      // Office chair
      const cx = dx + (ctx.rand(30 + i, 1) - 0.5) * 0.18;
      const cz = dz + 0.78;
      const crot = (ctx.rand(30 + i, 2) - 0.5) * 0.35;
      nodes.push(cyl(metalMat, 0.24, 0.08, 0.08, [cx, 0.08, cz], { solid: false }));
      nodes.push(cyl(metalMat, 0.05, 0.34, 0.05, [cx, 0.26, cz], { solid: false }));
      nodes.push(rbox(chairMat, [0.5, 0.1, 0.48], [cx, 0.46, cz], { rot: [0, crot, 0], round: 0.035, tag: 'chair', solid: true }));
      nodes.push(rbox(chairMat, [0.46, 0.52, 0.09], [cx, 0.76, cz + 0.2], { rot: [0, crot, 0], round: 0.03, solid: false }));
    }

    if (p.bookshelf) {
      const side = ctx.rand(40, 1) > 0.5 ? 1 : -1;
      const bx = side * 2.55;
      nodes.push(rbox(woodMat, [1.25, 1.85, 0.4], [bx, 0.925, -1.65], { round: 0.03, solid: true }));
      for (let s = 0; s < 3; s++) {
        nodes.push(rbox(trimMat, [1.08, 0.05, 0.38], [bx, 0.42 + s * 0.46, -1.62], { round: 0.01, solid: false }));
        nodes.push(rbox(s % 2 === 0 ? accentMat : chairMat, [0.18, 0.28, 0.22], [bx - 0.32 + s * 0.24, 0.58 + s * 0.46, -1.58], { round: 0.02, tint: (s - 1) * 0.05, solid: false }));
      }
      nodes.push(microStud(trimMat, 0.14, [bx + 0.34, 1.92, -1.62]));
    }

    if (p.plants) {
      const px = ctx.rand(41, 1) > 0.5 ? -2.4 : 2.4;
      nodes.push(cyl(trimMat, 0.18, 0.38, 0.24, [px, 0.19, 1.15], { solid: true }));
      nodes.push(ball(leafMat, 0.28, 0.38, 0.26, [px, 0.62, 1.15], { solid: false }));
      nodes.push(microStud(leafMat, 0.14, [px + 0.18, 0.72, 1.12], { tint: 0.08 }));
    }

    return {
      nodes,
      materials: {},
      anchors: [
        { id: 'deskFront', label: 'At Desk', pos: [0, 0, 1.25], face: Math.PI },
        { id: 'beside', label: 'Beside Desks', pos: [-1.8, 0, 0.4], face: -Math.PI * 0.5 },
      ],
      tags: ['office', 'interior', 'furniture'],
      footprint: { w: 5.8, d: 4.0 },
    };
  },
};

// ==================== 2. CLASSROOM SET ====================

interface ClassroomSetParams extends Record<string, unknown> {
  rows: number;
  cols: number;
  board: boolean;
  globe: boolean;
}

export const classroomSetGenerator: GeneratorDef<ClassroomSetParams> = {
  id: 'classroomSet',
  version: 1,
  category: 'interior',
  name: 'Classroom Set',
  blurb: 'Classroom furniture layout with chalkboard, teacher podium, rows of student desks and chairs, notebooks, and globe.',
  tags: ['school', 'classroom', 'interior', 'furniture'],
  params: {
    rows: { type: 'number', label: 'Desk rows', min: 1, max: 3, int: true, default: 2 },
    cols: { type: 'number', label: 'Columns', min: 2, max: 3, int: true, default: 2 },
    board: { type: 'boolean', label: 'Chalkboard', default: true },
    globe: { type: 'boolean', label: 'Desk globe', default: true },
  },
  defaults: { rows: 2, cols: 2, board: true, globe: true },
  generate(p, ctx) {
    const pal = ctx.palette;
    const woodMat = patMat(ctx, 'wood', varyHex(pal.wood, ctx, 10, 10, 0.06), 'planks', { role: 'wood', scale: 2.2, rough: 0.78, seed: ctx.seed });
    const metalMat = flatMat(ctx, 'metal', varyHex(pal.metal, ctx, 11, 10, 0.06), { role: 'metal', rough: 0.46 });
    const trimMat = flatMat(ctx, 'trim', varyHex(pal.trim, ctx, 12, 8, 0.05), { role: 'trim', rough: 0.82 });
    const boardMat = flatMat(ctx, 'board', varyHex('#2D4B3D', ctx, 13, 12, 0.05), { rough: 0.88 });
    const accentMat = flatMat(ctx, 'accent', varyHex(pal.accent, ctx, 14, 18, 0.07), { role: 'accent', rough: 0.78 });
    const blueMat = flatMat(ctx, 'globe', varyHex(pal.accent2, ctx, 15, 16, 0.07), { role: 'accent2', rough: 0.56 });

    const nodes: WorldNode[] = [];

    if (p.board) {
      // Standing chalkboard easel/panel along -z
      nodes.push(rbox(woodMat, [3.8, 1.45, 0.12], [0, 1.65, -2.55], { round: 0.025, solid: false }));
      nodes.push(box(boardMat, [3.5, 1.2, 0.05], [0, 1.65, -2.47], { solid: false, cast: false }));
      nodes.push(rbox(woodMat, [3.5, 0.08, 0.16], [0, 1.0, -2.42], { round: 0.015, solid: false }));
      // Chalk pieces & eraser
      nodes.push(microStud(trimMat, 0.08, [-0.5, 1.07, -2.38]));
      nodes.push(microStud(accentMat, 0.1, [0.4, 1.07, -2.38]));
    }

    // Teacher desk
    const tSide = ctx.rand(1, 1) > 0.5 ? -0.9 : 0.9;
    nodes.push(rbox(woodMat, [1.45, 0.74, 0.7], [tSide, 0.37, -1.65], { round: 0.03, tag: 'table', solid: true }));
    nodes.push(rbox(trimMat, [0.28, 0.04, 0.2], [tSide - 0.35, 0.76, -1.6], { round: 0.008, solid: false, cast: false }));
    nodes.push(microStud(accentMat, 0.1, [tSide + 0.42, 0.79, -1.52]));
    if (p.globe) {
      nodes.push(cyl(metalMat, 0.1, 0.14, 0.06, [tSide + 0.25, 0.81, -1.78], { solid: false }));
      nodes.push(ball(blueMat, 0.15, 0.15, 0.15, [tSide + 0.25, 0.98, -1.78], { solid: false }));
    }

    // Student desk & chair grid
    const rows = Math.round(clampNum(p.rows, 1, 3));
    const cols = Math.round(clampNum(p.cols, 2, 3));
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const dx = (c - (cols - 1) * 0.5) * 1.95 + (ctx.rand(r * 10 + c, 1) - 0.5) * 0.12;
        const dz = -0.1 + r * 1.45 + (ctx.rand(r * 10 + c, 2) - 0.5) * 0.1;
        nodes.push(rbox(woodMat, [1.05, 0.06, 0.56], [dx, 0.7, dz], { round: 0.015, tint: (r - 0.5) * 0.04, solid: true }));
        for (const lx of [-0.46, 0.46]) {
          nodes.push(rbox(metalMat, [0.05, 0.68, 0.05], [dx + lx, 0.34, dz - 0.22], { round: 0.01, solid: false }));
          nodes.push(rbox(metalMat, [0.05, 0.68, 0.05], [dx + lx, 0.34, dz + 0.22], { round: 0.01, solid: false }));
        }
        // Notebook & pencil
        nodes.push(rbox((r + c) % 2 === 0 ? accentMat : blueMat, [0.22, 0.03, 0.17], [dx - 0.18, 0.745, dz], { rot: [0, (ctx.rand(r * 10 + c, 3) - 0.5) * 0.35, 0], round: 0.008, solid: false, cast: false }));
        nodes.push(microStud(trimMat, 0.06, [dx + 0.2, 0.74, dz + 0.08]));
        // Student chair
        nodes.push(rbox(woodMat, [0.42, 0.06, 0.4], [dx, 0.44, dz + 0.56], { round: 0.02, tag: 'chair', solid: false }));
        nodes.push(rbox(woodMat, [0.42, 0.36, 0.06], [dx, 0.68, dz + 0.74], { round: 0.02, solid: false }));
        nodes.push(rbox(metalMat, [0.04, 0.44, 0.04], [dx - 0.17, 0.22, dz + 0.56], { round: 0.01, solid: false }));
        nodes.push(rbox(metalMat, [0.04, 0.44, 0.04], [dx + 0.17, 0.22, dz + 0.56], { round: 0.01, solid: false }));
      }
    }

    return {
      nodes,
      materials: {},
      anchors: [
        { id: 'teacher', label: 'At Board', pos: [-tSide * 0.7, 0, -1.65], face: 0 },
        { id: 'aisle', label: 'Center Aisle', pos: [0, 0, 1.3], face: Math.PI },
      ],
      tags: ['school', 'classroom', 'interior'],
      footprint: { w: round3(cols * 2.1 + 0.8), d: round3(rows * 1.5 + 3.0) },
    };
  },
};

// ==================== 3. SHOP INTERIOR ====================

interface ShopInteriorParams extends Record<string, unknown> {
  shelves: number;
  counter: boolean;
  produce: boolean;
}

export const shopInteriorGenerator: GeneratorDef<ShopInteriorParams> = {
  id: 'shopInterior',
  version: 1,
  category: 'interior',
  name: 'Shop Interior',
  blurb: 'Small neighborhood shop interior with checkout counter, stocked display shelves, jars, crates, and warm pendant.',
  tags: ['shop', 'store', 'interior', 'market'],
  params: {
    shelves: { type: 'number', label: 'Shelf units', min: 1, max: 3, int: true, default: 2 },
    counter: { type: 'boolean', label: 'Checkout counter', default: true },
    produce: { type: 'boolean', label: 'Display boxes', default: true },
  },
  defaults: { shelves: 2, counter: true, produce: true },
  generate(p, ctx) {
    const pal = ctx.palette;
    const woodMat = patMat(ctx, 'wood', varyHex(pal.wood, ctx, 10, 12, 0.06), 'planks', { role: 'wood', scale: 2.2, rough: 0.8, seed: ctx.seed });
    const trimMat = flatMat(ctx, 'trim', varyHex(pal.trim, ctx, 11, 8, 0.05), { role: 'trim', rough: 0.76 });
    const accentMat = flatMat(ctx, 'accent', varyHex(pal.accent, ctx, 12, 18, 0.07), { role: 'accent', rough: 0.72 });
    const accent2Mat = flatMat(ctx, 'accent2', varyHex(pal.accent2, ctx, 13, 18, 0.07), { role: 'accent2', rough: 0.72 });
    const leafMat = flatMat(ctx, 'leaf', varyHex(pal.foliage, ctx, 14, 16, 0.07), { role: 'foliage', rough: 0.86 });
    const metalMat = flatMat(ctx, 'metal', varyHex(pal.metal, ctx, 15, 10, 0.06), { role: 'metal', rough: 0.44 });
    const glowMat = flatMat(ctx, 'glow', varyHex(pal.glow, ctx, 16, 10, 0.05), {
      role: 'glow',
      rough: 0.25,
      emissive: { color: pal.glow, intensity: 0.55, night: 2.2 },
    });

    const nodes: WorldNode[] = [];
    const cSide = ctx.rand(1, 1) > 0.5 ? 1 : -1;

    const counterJitX = (ctx.rand(2, 1) - 0.5) * 0.14;
    const matJitX = (ctx.rand(3, 1) - 0.5) * 0.35;
    const jarY = 1.07 + (ctx.rand(3, 2) - 0.5) * 0.03;

    if (p.counter) {
      const cx = cSide * 1.4;
      nodes.push(rbox(woodMat, [2.1, 0.92, 0.76], [cx, 0.46, 0.8], { round: 0.03, tag: 'counter', solid: true }));
      nodes.push(rbox(trimMat, [2.2, 0.07, 0.86], [cx, 0.94, 0.8], { round: 0.02, solid: false }));
      // Cash register & jars
      nodes.push(rbox(metalMat, [0.38, 0.26, 0.34], [cx - 0.5 + counterJitX, 1.1, 0.8], { round: 0.03, solid: false }));
      nodes.push(rbox(glowMat, [0.2, 0.08, 0.06], [cx - 0.5 + counterJitX, 1.24, 0.78], { round: 0.015, solid: false, cast: false }));
      nodes.push(cyl(accentMat, 0.09, 0.2, 0.08, [cx + 0.52 + counterJitX * 0.5, jarY, 0.78], { solid: false }));
      nodes.push(microStud(accent2Mat, 0.12, [cx + 0.24 - counterJitX * 0.5, 1.03, 0.84]));
      nodes.push(microStud(trimMat, 0.11, [cx + 0.72, 1.03, 0.9], { tint: -0.06 + (ctx.rand(4, 1) - 0.5) * 0.08 }));
    }

    // Back shelves stocked with colorful boxes/jars
    const shelfCount = Math.round(clampNum(p.shelves, 1, 3));
    for (let s = 0; s < shelfCount; s++) {
      const sx = (s - (shelfCount - 1) * 0.5) * 1.95;
      nodes.push(rbox(woodMat, [1.65, 1.95, 0.46], [sx, 0.975, -1.75], { round: 0.025, solid: true }));
      for (let lvl = 0; lvl < 3; lvl++) {
        const y = 0.48 + lvl * 0.5;
        nodes.push(rbox(trimMat, [1.56, 0.05, 0.48], [sx, y - 0.14, -1.72], { round: 0.01, solid: false }));
        for (let b = 0; b < 4; b++) {
          const itemSeed = s * 20 + lvl * 5 + b;
          const m = (b + lvl + s + Math.floor(ctx.rand(itemSeed, 2) * 3)) % 3 === 0 ? accentMat : (b + lvl) % 3 === 1 ? accent2Mat : leafMat;
          const jx = (ctx.rand(itemSeed, 3) - 0.5) * 0.05;
          const jrot = (ctx.rand(itemSeed, 4) - 0.5) * 0.24;
          nodes.push(
            rbox(m, [0.22, 0.22 + ctx.rand(itemSeed, 1) * 0.08, 0.22], [sx - 0.52 + b * 0.35 + jx, y + 0.01, -1.66], {
              round: 0.025,
              rot: [0, jrot, 0],
              tint: (b - 1.5) * 0.05 + (ctx.rand(itemSeed, 5) - 0.5) * 0.06,
              solid: false,
            })
          );
        }
      }
    }

    if (p.produce) {
      const px = -cSide * 1.55;
      for (let i = 0; i < 2; i++) {
        nodes.push(rbox(woodMat, [0.82, 0.42, 0.68], [px, 0.21, 0.45 + i * 0.9], { round: 0.03, tint: i * 0.06, solid: true }));
        for (let j = 0; j < 3; j++) {
          const pj = (ctx.rand(30 + i * 5 + j, 1) - 0.5) * 0.04;
          nodes.push(microStud(i === 0 ? accentMat : leafMat, 0.16, [px - 0.22 + j * 0.22 + pj, 0.48, 0.45 + i * 0.9], { tint: (j - 1) * 0.05 }));
        }
      }
    }

    // Small floor mat & night light
    nodes.push(rbox(accent2Mat, [1.4, 0.04, 0.72], [matJitX, 0.02, 1.85], { round: 0.015, rot: [0, (ctx.rand(41, 1) - 0.5) * 0.08, 0], solid: false, cast: false }));
    if (ctx.rand(42, 1) > 0.4) {
      nodes.push(cyl(accentMat, 0.18, 0.24, 0.15, [-cSide * 2.25, 0.12, -0.5 + (ctx.rand(42, 2) - 0.5) * 0.25], { solid: false }));
    }
    nodes.push({ t: 'light', kind: 'point', color: pal.glow, intensity: 1.5, reach: 7, nightOnly: true, pos: [0, 2.5, 0] });

    return {
      nodes,
      materials: {},
      anchors: [
        { id: 'shopper', label: 'In Aisle', pos: [-cSide * 0.25, 0, 1.0], face: Math.PI },
        { id: 'clerk', label: 'Behind Counter', pos: [cSide * 1.4, 0, -0.35], face: 0 },
      ],
      tags: ['shop', 'store', 'interior'],
      footprint: { w: 5.4, d: 4.2 },
    };
  },
};
