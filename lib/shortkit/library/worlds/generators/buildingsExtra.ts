import type { V2, WorldNode } from '../types';
import {
  ball,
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
  wedge,
  windowUnit,
} from './helpers';
import type { GeneratorDef } from './types';

const CANOPY_PROFILE: V2[] = [
  [0.04, 0],
  [0.72, 0.16],
  [1.0, 0.5],
  [0.76, 0.85],
  [0.05, 1.0],
];

// ==================== 1. WAREHOUSE ====================

interface WarehouseParams extends Record<string, unknown> {
  width: number;
  depth: number;
  height: number;
  bays: number;
  dock: boolean;
}

export const warehouseGenerator: GeneratorDef<WarehouseParams> = {
  id: 'warehouse',
  version: 1,
  category: 'building',
  name: 'Warehouse',
  blurb: 'Corrugated industrial warehouse with roller doors, high clerestory windows, vents, loading apron, and crates.',
  tags: ['warehouse', 'industrial', 'building', 'storage'],
  params: {
    width: { type: 'number', label: 'Width (m)', min: 7, max: 14, step: 1, default: 10 },
    depth: { type: 'number', label: 'Depth (m)', min: 5, max: 10, step: 1, default: 7 },
    height: { type: 'number', label: 'Height (m)', min: 4, max: 6.5, step: 0.5, default: 4.8 },
    bays: { type: 'number', label: 'Roller bays', min: 1, max: 3, int: true, default: 2 },
    dock: { type: 'boolean', label: 'Loading dock', default: true },
  },
  defaults: { width: 10, depth: 7, height: 4.8, bays: 2, dock: true },
  generate(p, ctx) {
    const pal = ctx.palette;
    const W = round3(clampNum(p.width * (0.95 + ctx.rand(1, 1) * 0.1), 6.5, 15));
    const D = round3(clampNum(p.depth * (0.95 + ctx.rand(2, 1) * 0.1), 4.8, 11));
    const H = round3(clampNum(p.height * (0.95 + ctx.rand(3, 1) * 0.1), 3.8, 7));

    const wallMat = patMat(ctx, 'wall', varyHex(blendHex(pal.base2, pal.metal, 0.35), ctx, 10, 14, 0.06), 'stripes', { role: 'base2', scale: 2.0, rough: 0.72, seed: ctx.seed });
    const plinthMat = patMat(ctx, 'plinth', varyHex(pal.ground2, ctx, 11, 10, 0.05), 'stone', { role: 'ground2', scale: 2.2, rough: 0.92 });
    const roofMat = patMat(ctx, 'roof', varyHex(pal.roof, ctx, 12, 14, 0.06), 'stripes', { role: 'roof', scale: 1.6, rough: 0.56 });
    const metalMat = flatMat(ctx, 'metal', varyHex(pal.metal, ctx, 13, 10, 0.06), { role: 'metal', rough: 0.45 });
    const trimMat = flatMat(ctx, 'trim', varyHex(pal.trim, ctx, 14, 8, 0.05), { role: 'trim', rough: 0.78 });
    const accentMat = flatMat(ctx, 'accent', varyHex(pal.accent, ctx, 15, 18, 0.08), { role: 'accent', rough: 0.62 });
    const woodMat = patMat(ctx, 'wood', varyHex(pal.wood, ctx, 16, 10, 0.06), 'planks', { role: 'wood', scale: 2.0, rough: 0.84 });
    const glowMat = flatMat(ctx, 'glow', varyHex(pal.glow, ctx, 17, 10, 0.06), {
      role: 'glow',
      rough: 0.28,
      emissive: { color: pal.glow, intensity: 0.18, night: 1.6 },
    });

    const nodes: WorldNode[] = [
      // Concrete slab plinth
      rbox(plinthMat, [W + 0.5, 0.36, D + 0.5], [0, 0.18, 0], { round: 0.03, solid: true }),
      // Main shell
      rbox(wallMat, [W, H, D], [0, 0.36 + H * 0.5, 0], { round: 0.05, solid: true, tag: 'building' }),
      // Corner pilasters
      ...([-1, 1] as const).flatMap((sx) =>
        ([-1, 1] as const).map((sz) =>
          rbox(trimMat, [0.34, H + 0.08, 0.34], [sx * (W * 0.5), 0.36 + H * 0.5, sz * (D * 0.5)], { round: 0.03, solid: false })
        )
      ),
      // Low gable roof + fascia band
      rbox(trimMat, [W + 0.44, 0.2, D + 0.44], [0, 0.36 + H, 0], { round: 0.03, tag: 'roofEdge', solid: false }),
      wedge(roofMat, [D + 0.4, 1.15, W + 0.4], [0, 0.46 + H + 0.57, 0], { rot: [0, Math.PI * 0.5, 0], solid: false }),
      rbox(metalMat, [W + 0.46, 0.14, 0.22], [0, 0.46 + H + 1.14, 0], { round: 0.03, solid: false }),
    ];

    // Roof vents
    const ventCount = 2 + (ctx.rand(20, 1) > 0.5 ? 1 : 0);
    for (let i = 0; i < ventCount; i++) {
      const vx = -W * 0.32 + (i / Math.max(1, ventCount - 1)) * (W * 0.64);
      nodes.push(cyl(metalMat, 0.28, 0.38, 0.24, [vx, 0.46 + H + 1.18, 0], { tint: (i - 1) * 0.05, solid: false }));
      nodes.push(cone(metalMat, 0.36, 0.18, [vx, 0.46 + H + 1.44, 0], { solid: false }));
    }

    // Roller bay doors along +z face
    const baySpan = Math.min(2.6, (W - 2.2) / Math.max(1, p.bays) - 0.5);
    const doorH = Math.min(3.0, H - 1.1);
    for (let i = 0; i < p.bays; i++) {
      const bx = -W * 0.5 + ((i + 0.5) / p.bays) * W;
      nodes.push(rbox(metalMat, [baySpan, doorH, 0.12], [bx, 0.36 + doorH * 0.5, D * 0.5 + 0.04], { round: 0.02, tint: -0.05, solid: false }));
      // Horizontal slats
      for (let s = 1; s <= 4; s++) {
        nodes.push(box(trimMat, [baySpan - 0.1, 0.05, 0.05], [bx, 0.36 + (s / 5) * doorH, D * 0.5 + 0.1], { solid: false, cast: false }));
      }
      // Accent frame lintel + safety bollards
      nodes.push(rbox(accentMat, [baySpan + 0.3, 0.18, 0.2], [bx, 0.36 + doorH + 0.09, D * 0.5 + 0.08], { round: 0.025, solid: false }));
      nodes.push(cyl(accentMat, 0.09, 0.78, 0.08, [bx - baySpan * 0.5 - 0.22, 0.39, D * 0.5 + 0.65], { solid: false }));
      nodes.push(cyl(accentMat, 0.09, 0.78, 0.08, [bx + baySpan * 0.5 + 0.22, 0.39, D * 0.5 + 0.65], { solid: false }));
      nodes.push(rbox(glowMat, [0.46, 0.16, 0.16], [bx, 0.36 + doorH + 0.42, D * 0.5 + 0.22], { round: 0.03, solid: false, cast: false }));
    }

    // High clerestory windows on front + side
    const winCount = Math.max(2, Math.floor(W / 3.2));
    for (let i = 0; i < winCount; i++) {
      const wx = -W * 0.38 + (i / Math.max(1, winCount - 1)) * (W * 0.76);
      nodes.push(...windowUnit(trimMat, glowMat, 1.3, 0.62, [wx, 0.36 + H - 0.62, D * 0.5 + 0.04], 0));
    }
    nodes.push(...doorUnit(accentMat, trimMat, metalMat, glowMat, [W * 0.5 + 0.03, 0.36, 0.6], { width: 0.94, height: 2.08, rotY: Math.PI * 0.5 }));

    if (p.dock) {
      nodes.push(rbox(plinthMat, [W + 0.2, 0.32, 1.6], [0, 0.16, D * 0.5 + 0.95], { round: 0.03, solid: true }));
      const crateSide = ctx.rand(25, 1) > 0.5 ? 1 : -1;
      nodes.push(rbox(woodMat, [0.85, 0.72, 0.78], [crateSide * (W * 0.38), 0.68, D * 0.5 + 1.05], { round: 0.03, tint: -0.04, solid: true }));
      nodes.push(rbox(woodMat, [0.58, 0.52, 0.58], [crateSide * (W * 0.38 - 0.12), 1.3, D * 0.5 + 1.0], { rot: [0, 0.28, 0], round: 0.03, tint: 0.06, solid: false }));
      // Corner rivets & pebbles
      for (let i = 0; i < 6; i++) {
        nodes.push(microStud(i % 2 === 0 ? metalMat : plinthMat, 0.1, [-W * 0.42 + i * (W * 0.16), 0.34, D * 0.5 + 1.55], { tint: (i - 2.5) * 0.04 }));
      }
    }

    return {
      nodes,
      materials: {},
      anchors: [
        { id: 'loading', label: 'Loading Dock', pos: [0, 0, D * 0.5 + 2.4], face: Math.PI },
        { id: 'sideDoor', label: 'Side Door', pos: [W * 0.5 + 1.5, 0, 0.6], face: -Math.PI * 0.5 },
      ],
      tags: ['warehouse', 'industrial', 'building'],
      footprint: { w: round3(W + 1.0), d: round3(D + (p.dock ? 2.4 : 0.8)) },
    };
  },
};

// ==================== 2. BARN ====================

interface BarnParams extends Record<string, unknown> {
  width: number;
  depth: number;
  silo: boolean;
  hayBales: boolean;
}

export const barnGenerator: GeneratorDef<BarnParams> = {
  id: 'barn',
  version: 1,
  category: 'building',
  name: 'Farm Barn',
  blurb: 'Classic gambrel-style farm barn with white cross-braced double doors, hayloft, side silo, and hay bales.',
  tags: ['barn', 'farm', 'building', 'village'],
  params: {
    width: { type: 'number', label: 'Width (m)', min: 6, max: 11, step: 1, default: 8 },
    depth: { type: 'number', label: 'Depth (m)', min: 5, max: 9, step: 1, default: 6.5 },
    silo: { type: 'boolean', label: 'Grain silo', default: true },
    hayBales: { type: 'boolean', label: 'Hay bales', default: true },
  },
  defaults: { width: 8, depth: 6.5, silo: true, hayBales: true },
  generate(p, ctx) {
    const pal = ctx.palette;
    const W = round3(clampNum(p.width * (0.94 + ctx.rand(1, 1) * 0.12), 5.8, 12));
    const D = round3(clampNum(p.depth * (0.94 + ctx.rand(2, 1) * 0.12), 4.8, 10));
    const H = round3(3.6 + ctx.rand(3, 1) * 0.45);

    const wallMat = patMat(ctx, 'barnWall', varyHex(blendHex(pal.accent, '#B34131', 0.55), ctx, 10, 12, 0.06), 'planks', { role: 'accent', scale: 2.0, rough: 0.86, seed: ctx.seed });
    const trimMat = flatMat(ctx, 'trim', varyHex(pal.trim, ctx, 11, 8, 0.05), { role: 'trim', rough: 0.8 });
    const roofMat = patMat(ctx, 'roof', varyHex(pal.roof, ctx, 12, 12, 0.06), 'tiles', { role: 'roof', scale: 2.0, rough: 0.85 });
    const stoneMat = patMat(ctx, 'stone', varyHex(pal.ground2, ctx, 13, 10, 0.05), 'stone', { role: 'ground2', scale: 2.5, rough: 0.94 });
    const metalMat = flatMat(ctx, 'metal', varyHex(pal.metal, ctx, 14, 10, 0.06), { role: 'metal', rough: 0.44 });
    const hayMat = patMat(ctx, 'hay', varyHex('#D6B25E', ctx, 15, 14, 0.07), 'stripes', { scale: 2.2, rough: 0.94 });
    const glowMat = flatMat(ctx, 'glow', varyHex(pal.glow, ctx, 16, 10, 0.06), {
      role: 'glow',
      rough: 0.28,
      emissive: { color: pal.glow, intensity: 0.2, night: 1.8 },
    });

    const nodes: WorldNode[] = [
      // Stone foundation
      rbox(stoneMat, [W + 0.36, 0.3, D + 0.36], [0, 0.15, 0], { round: 0.03, solid: true }),
      // Main barn body
      rbox(wallMat, [W, H, D], [0, 0.3 + H * 0.5, 0], { round: 0.04, solid: true, tag: 'building' }),
      // White corner trims
      ...([-1, 1] as const).flatMap((sx) =>
        ([-1, 1] as const).map((sz) =>
          rbox(trimMat, [0.22, H + 0.05, 0.22], [sx * (W * 0.5), 0.3 + H * 0.5, sz * (D * 0.5)], { round: 0.02, solid: false })
        )
      ),
      // Gable roof + ridge cap + cupola
      rbox(trimMat, [W + 0.5, 0.18, D + 0.5], [0, 0.3 + H, 0], { round: 0.03, tag: 'roofEdge', solid: false }),
      wedge(roofMat, [D + 0.5, 2.2, W + 0.5], [0, 0.38 + H + 1.1, 0], { rot: [0, Math.PI * 0.5, 0], solid: false }),
      rbox(trimMat, [W + 0.54, 0.14, 0.2], [0, 0.38 + H + 2.18, 0], { round: 0.025, solid: false }),
      // Cupola vent
      rbox(trimMat, [1.05, 0.82, 1.05], [0, 0.38 + H + 2.45, 0], { round: 0.03, solid: false }),
      cone(roofMat, 0.9, 0.55, [0, 0.38 + H + 3.12, 0], { solid: false }),
      // Double barn doors with white X cross-braces
      rbox(wallMat, [2.35, 2.35, 0.12], [0, 0.3 + 1.175, D * 0.5 + 0.04], { round: 0.02, tint: -0.06, tag: 'door', solid: false }),
      rbox(trimMat, [2.58, 0.14, 0.16], [0, 0.3 + 2.4, D * 0.5 + 0.06], { round: 0.02, solid: false }),
      rbox(trimMat, [0.14, 2.4, 0.16], [-1.22, 0.3 + 1.2, D * 0.5 + 0.06], { round: 0.02, solid: false }),
      rbox(trimMat, [0.14, 2.4, 0.16], [1.22, 0.3 + 1.2, D * 0.5 + 0.06], { round: 0.02, solid: false }),
      box(trimMat, [0.1, 2.35, 0.08], [0, 0.3 + 1.175, D * 0.5 + 0.11], { solid: false, cast: false }),
      box(trimMat, [2.3, 0.1, 0.08], [0, 0.3 + 1.18, D * 0.5 + 0.11], { rot: [0, 0, 0.72], solid: false, cast: false }),
      box(trimMat, [2.3, 0.1, 0.08], [0, 0.3 + 1.18, D * 0.5 + 0.11], { rot: [0, 0, -0.72], solid: false, cast: false }),
      // Hayloft window + lantern
      ...windowUnit(trimMat, glowMat, 1.0, 0.9, [0, 0.3 + H - 0.8, D * 0.5 + 0.06], 0),
      rbox(glowMat, [0.22, 0.28, 0.22], [1.55, 2.45, D * 0.5 + 0.2], { round: 0.05, solid: false, cast: false }),
      microStud(metalMat, 0.14, [1.55, 2.62, D * 0.5 + 0.2]),
      // Side windows
      ...windowUnit(trimMat, glowMat, 1.0, 0.85, [-W * 0.5 - 0.04, 1.9, 0.9], -Math.PI * 0.5),
      ...windowUnit(trimMat, glowMat, 1.0, 0.85, [-W * 0.5 - 0.04, 1.9, -0.9], -Math.PI * 0.5),
    ];

    if (p.silo) {
      const siloSide = ctx.rand(20, 1) > 0.5 ? 1 : -1;
      const sx = siloSide * (W * 0.5 + 1.35);
      nodes.push(cyl(stoneMat, 1.28, 0.5, 1.22, [sx, 0.25, -0.6], { solid: true }));
      nodes.push(cyl(metalMat, 1.18, H + 1.9, 1.16, [sx, 0.5 + (H + 1.9) * 0.5, -0.6], { tint: 0.05, solid: true }));
      nodes.push(ball(metalMat, 1.18, 0.95, 1.18, [sx, 0.5 + H + 1.9, -0.6], { tint: 0.08, solid: false }));
      // Silo bands
      for (let i = 1; i <= 3; i++) {
        nodes.push(torus(trimMat, 1.19, 0.045, [sx, i * 1.4, -0.6], { rot: [Math.PI * 0.5, 0, 0], solid: false }));
      }
    }

    if (p.hayBales) {
      const baleSide = ctx.rand(21, 1) > 0.5 ? 1 : -1;
      nodes.push(cyl(hayMat, 0.52, 0.95, 0.52, [baleSide * (W * 0.34), 0.52, D * 0.5 + 1.1], { rot: [0, 0.2, Math.PI * 0.5], solid: true }));
      nodes.push(cyl(hayMat, 0.5, 0.9, 0.5, [baleSide * (W * 0.34 + 0.9), 0.5, D * 0.5 + 1.25], { rot: [0, -0.35, Math.PI * 0.5], tint: -0.06, solid: true }));
      nodes.push(rbox(hayMat, [0.85, 0.48, 0.52], [-baleSide * (W * 0.32), 0.24, D * 0.5 + 0.95], { round: 0.06, tint: 0.06, solid: false }));
    }

    // Small ground pebbles & hardware studs
    for (let i = 0; i < 6; i++) {
      const a = ctx.rand(30 + i, 1) * Math.PI * 2;
      nodes.push(microStud(i % 2 === 0 ? stoneMat : hayMat, 0.12, [Math.cos(a) * (W * 0.5 + 0.65), 0.05, Math.sin(a) * (D * 0.5 + 0.65)], { tint: (i - 2.5) * 0.04 }));
    }

    return {
      nodes,
      materials: {},
      anchors: [
        { id: 'frontDoor', label: 'Barn Doors', pos: [0, 0, D * 0.5 + 2.2], face: Math.PI },
        { id: 'side', label: 'Yard Side', pos: [-W * 0.5 - 1.8, 0, 0], face: Math.PI * 0.5 },
      ],
      tags: ['barn', 'farm', 'building'],
      footprint: { w: round3(W + (p.silo ? 3.2 : 0.8)), d: round3(D + 2.0) },
    };
  },
};

// ==================== 3. OFFICE BLOCK ====================

interface OfficeBlockParams extends Record<string, unknown> {
  width: number;
  depth: number;
  floors: number;
  bays: number;
  lobby: boolean;
}

export const officeBlockGenerator: GeneratorDef<OfficeBlockParams> = {
  id: 'officeBlock',
  version: 1,
  category: 'building',
  name: 'Office Block',
  blurb: 'Multi-storey city office building with curtain-wall window grid, cornice parapet, canopy lobby, and rooftop AC units.',
  tags: ['office', 'building', 'city', 'urban'],
  params: {
    width: { type: 'number', label: 'Width (m)', min: 6, max: 12, step: 1, default: 8.5 },
    depth: { type: 'number', label: 'Depth (m)', min: 5, max: 9, step: 1, default: 6 },
    floors: { type: 'number', label: 'Floors', min: 2, max: 5, int: true, default: 3 },
    bays: { type: 'number', label: 'Window bays', min: 2, max: 4, int: true, default: 3 },
    lobby: { type: 'boolean', label: 'Lobby canopy', default: true },
  },
  defaults: { width: 8.5, depth: 6, floors: 3, bays: 3, lobby: true },
  generate(p, ctx) {
    const pal = ctx.palette;
    const W = round3(clampNum(p.width * (0.94 + ctx.rand(1, 1) * 0.12), 5.6, 13));
    const D = round3(clampNum(p.depth * (0.94 + ctx.rand(2, 1) * 0.12), 4.6, 9.6));
    const fH = 2.95 + (ctx.rand(3, 1) - 0.5) * 0.25;
    const H = round3(p.floors * fH);

    const wallMat = patMat(ctx, 'wall', varyHex(blendHex(pal.base, pal.trim, 0.2), ctx, 10, 14, 0.06), 'noise', { role: 'base', scale: 3.0, rough: 0.78, seed: ctx.seed });
    const trimMat = flatMat(ctx, 'trim', varyHex(pal.trim, ctx, 11, 8, 0.05), { role: 'trim', rough: 0.72 });
    const stoneMat = patMat(ctx, 'stone', varyHex(pal.ground2, ctx, 12, 10, 0.05), 'stone', { role: 'ground2', scale: 2.2, rough: 0.9 });
    const metalMat = flatMat(ctx, 'metal', varyHex(pal.metal, ctx, 13, 12, 0.06), { role: 'metal', rough: 0.4 });
    const accentMat = flatMat(ctx, 'accent', varyHex(pal.accent2, ctx, 14, 18, 0.07), { role: 'accent2', rough: 0.58 });
    const glassMat = flatMat(ctx, 'glass', varyHex(pal.glass, ctx, 15, 10, 0.06), {
      role: 'glass',
      rough: 0.2,
      opacity: 0.9,
      emissive: { color: pal.glow, intensity: 0.16, night: 1.45 },
    });
    const leafMat = flatMat(ctx, 'leaf', varyHex(pal.foliage, ctx, 16, 14, 0.06), { role: 'foliage', rough: 0.88 });

    const nodes: WorldNode[] = [
      // Podium base + core tower
      rbox(stoneMat, [W + 0.4, 0.34, D + 0.4], [0, 0.17, 0], { round: 0.03, solid: true }),
      rbox(wallMat, [W, H, D], [0, 0.34 + H * 0.5, 0], { round: 0.05, solid: true, tag: 'building' }),
      // Roof parapet & coping
      rbox(trimMat, [W + 0.36, 0.24, D + 0.36], [0, 0.34 + H + 0.1, 0], { round: 0.03, tag: 'roofEdge', solid: false }),
      rbox(accentMat, [W + 0.24, 0.12, D + 0.24], [0, 0.34 + H + 0.28, 0], { round: 0.025, solid: false }),
      // Rooftop HVAC unit + stair bulkhead
      rbox(metalMat, [1.5, 0.72, 1.15], [-W * 0.22, 0.34 + H + 0.58, -D * 0.15], { round: 0.04, solid: false }),
      rbox(trimMat, [2.0, 1.6, 1.8], [W * 0.24, 0.34 + H + 1.0, -D * 0.12], { round: 0.04, solid: false }),
      cyl(metalMat, 0.04, 1.8, 0.025, [W * 0.24, 0.34 + H + 2.6, -D * 0.12], { solid: false }),
    ];

    // Floor belt bands & window bays
    for (let f = 0; f < p.floors; f++) {
      const fy = 0.34 + f * fH;
      if (f > 0) {
        nodes.push(rbox(trimMat, [W + 0.18, 0.16, D + 0.18], [0, fy, 0], { round: 0.02, solid: false }));
      }
      for (let b = 0; b < p.bays; b++) {
        const bx = -W * 0.38 + (p.bays > 1 ? (b / (p.bays - 1)) * (W * 0.76) : 0);
        if (f === 0 && b === Math.floor(p.bays / 2)) continue; // reserve for entrance
        nodes.push(...windowUnit(metalMat, glassMat, Math.min(1.55, W / (p.bays + 0.9)), 1.45, [bx, fy + fH * 0.56, D * 0.5 + 0.03], 0));
      }
    }

    // Lobby entrance & cantilevered canopy
    nodes.push(...doorUnit(glassMat, metalMat, accentMat, glassMat, [0, 0.34, D * 0.5 + 0.04], { width: 1.32, height: 2.25, hasWindow: true, stepMat: stoneMat }));
    if (p.lobby) {
      nodes.push(rbox(accentMat, [3.2, 0.18, 1.45], [0, 2.95, D * 0.5 + 0.72], { round: 0.03, solid: false }));
      nodes.push(cyl(metalMat, 0.07, 2.65, 0.07, [-1.35, 1.65, D * 0.5 + 1.25], { solid: false }));
      nodes.push(cyl(metalMat, 0.07, 2.65, 0.07, [1.35, 1.65, D * 0.5 + 1.25], { solid: false }));
    }

    // Flanking lobby planters & small details
    for (const sx of [-2.2, 2.2]) {
      nodes.push(rbox(stoneMat, [0.58, 0.44, 0.58], [sx, 0.22, D * 0.5 + 0.92], { round: 0.03, solid: true }));
      nodes.push(ball(leafMat, 0.32, 0.34, 0.32, [sx, 0.68, D * 0.5 + 0.92], { tint: sx > 0 ? 0.06 : -0.05, solid: false }));
    }
    for (let i = 0; i < 6; i++) {
      nodes.push(microStud(i % 2 === 0 ? accentMat : metalMat, 0.11, [-W * 0.4 + i * (W * 0.16), 0.36, D * 0.5 + 0.38], { tint: (i - 2.5) * 0.04 }));
    }

    return {
      nodes,
      materials: {},
      anchors: [
        { id: 'lobby', label: 'Main Lobby', pos: [0, 0, D * 0.5 + 2.4], face: Math.PI },
        { id: 'corner', label: 'Street Corner', pos: [W * 0.5 + 1.2, 0, D * 0.5 + 1.4], face: -2.35 },
      ],
      tags: ['office', 'building', 'city'],
      footprint: { w: round3(W + 0.8), d: round3(D + 2.2) },
    };
  },
};

// ==================== 4. TENT ====================

interface TentParams extends Record<string, unknown> {
  style: 'aframe' | 'dome' | 'canvas';
  size: number;
  stakes: boolean;
  lantern: boolean;
}

export const tentGenerator: GeneratorDef<TentParams> = {
  id: 'tent',
  version: 1,
  category: 'building',
  name: 'Camp Tent',
  blurb: 'Stylized camping tent (A-frame, dome, or canvas) with groundsheet, zipped door flap, stakes, and lantern.',
  tags: ['tent', 'camp', 'nature', 'shelter'],
  params: {
    style: { type: 'enum', label: 'Style', options: ['aframe', 'dome', 'canvas'], default: 'aframe' },
    size: { type: 'number', label: 'Scale', min: 0.85, max: 1.4, step: 0.05, default: 1.0 },
    stakes: { type: 'boolean', label: 'Stakes & ropes', default: true },
    lantern: { type: 'boolean', label: 'Camp lantern', default: true },
  },
  defaults: { style: 'aframe', size: 1.0, stakes: true, lantern: true },
  generate(p, ctx) {
    const pal = ctx.palette;
    const S = clampNum(p.size * (0.94 + ctx.rand(1, 1) * 0.12), 0.8, 1.5);
    const fabricBase = pick([pal.accent, pal.accent2, blendHex(pal.base, pal.accent, 0.45)], ctx.rand(2, 1));
    const tentMat = flatMat(ctx, 'fabric', varyHex(fabricBase, ctx, 10, 16, 0.07), { role: 'accent', rough: 0.9 });
    const trimMat = flatMat(ctx, 'trim', varyHex(pal.trim, ctx, 11, 10, 0.05), { role: 'trim', rough: 0.88 });
    const floorMat = flatMat(ctx, 'floor', varyHex(pal.ground2, ctx, 12, 10, 0.05), { role: 'ground2', rough: 0.94 });
    const poleMat = flatMat(ctx, 'pole', varyHex(pal.wood, ctx, 13, 10, 0.05), { role: 'wood', rough: 0.82 });
    const metalMat = flatMat(ctx, 'metal', varyHex(pal.metal, ctx, 14, 10, 0.06), { role: 'metal', rough: 0.45 });
    const glowMat = flatMat(ctx, 'glow', varyHex(pal.glow, ctx, 15, 10, 0.05), {
      role: 'glow',
      rough: 0.28,
      emissive: { color: pal.glow, intensity: p.lantern ? 0.45 : 0.05, night: p.lantern ? 2.1 : 0 },
    });

    const W = round3(2.2 * S);
    const D = round3(2.6 * S);
    const H = round3(1.65 * S);

    const nodes: WorldNode[] = [
      // Ground tarp
      rbox(floorMat, [W + 0.28, 0.08, D + 0.34], [0, 0.04, 0], { round: 0.02, solid: false, cast: false }),
    ];

    if (p.style === 'dome') {
      nodes.push(lathe(tentMat, W * 0.56, H, D * 0.54, CANOPY_PROFILE, [0, 0.06, 0], { color2Mix: 0.4, solid: true, tag: 'building' }));
      nodes.push(rbox(trimMat, [W * 0.42, H * 0.56, 0.14], [0, H * 0.32, D * 0.48], { round: 0.05, tint: -0.06, solid: false }));
      nodes.push(torus(metalMat, W * 0.52, 0.03, [0, 0.08, 0], { rot: [Math.PI * 0.5, 0, 0], solid: false }));
    } else if (p.style === 'canvas') {
      nodes.push(rbox(tentMat, [W, H * 0.56, D], [0, 0.08 + H * 0.28, 0], { round: 0.05, solid: true, tag: 'building' }));
      nodes.push(wedge(tentMat, [W + 0.18, H * 0.55, D + 0.22], [0, 0.08 + H * 0.56 + H * 0.27, 0], { tint: 0.06, solid: false }));
      nodes.push(rbox(poleMat, [0.1, 0.1, D + 0.3], [0, 0.08 + H * 1.1, 0], { round: 0.02, solid: false }));
      nodes.push(rbox(trimMat, [0.82, H * 0.72, 0.1], [0, 0.08 + H * 0.36, D * 0.5 + 0.03], { round: 0.03, tint: -0.08, solid: false }));
    } else {
      // Classic A-frame
      nodes.push(wedge(tentMat, [W, H, D], [0, 0.06 + H * 0.5, 0], { solid: true, tag: 'building' }));
      nodes.push(cyl(poleMat, 0.04, H + 0.12, 0.035, [0, H * 0.5 + 0.08, D * 0.5 + 0.05], { solid: false }));
      nodes.push(cyl(poleMat, 0.04, H + 0.12, 0.035, [0, H * 0.5 + 0.08, -D * 0.5 - 0.05], { solid: false }));
      // Rolled door flaps & inner dark cloth
      nodes.push(rbox(floorMat, [0.68, H * 0.58, 0.08], [0, H * 0.32, D * 0.5 + 0.02], { round: 0.02, tint: -0.1, solid: false }));
      nodes.push(rbox(trimMat, [0.22, H * 0.52, 0.12], [-0.42, H * 0.34, D * 0.5 + 0.04], { rot: [0, 0, -0.35], round: 0.04, solid: false }));
      nodes.push(rbox(trimMat, [0.22, H * 0.52, 0.12], [0.42, H * 0.34, D * 0.5 + 0.04], { rot: [0, 0, 0.35], round: 0.04, solid: false }));
    }

    if (p.stakes) {
      for (const sx of [-1, 1]) {
        for (const sz of [-1, 1]) {
          nodes.push(cyl(metalMat, 0.03, 0.24, 0.025, [sx * (W * 0.62), 0.1, sz * (D * 0.56)], { rot: [0, 0, sx * 0.25], solid: false }));
          nodes.push(microStud(floorMat, 0.1, [sx * (W * 0.68), 0.05, sz * (D * 0.62)], { tint: sz * 0.05 }));
        }
      }
    }

    if (p.lantern) {
      const lx = (ctx.rand(20, 1) > 0.5 ? 1 : -1) * 0.58 * S;
      nodes.push(rbox(metalMat, [0.16, 0.06, 0.16], [lx, 0.09, D * 0.5 + 0.42], { round: 0.02, solid: false }));
      nodes.push(rbox(glowMat, [0.14, 0.18, 0.14], [lx, 0.2, D * 0.5 + 0.42], { round: 0.04, solid: false, cast: false }));
      nodes.push(rbox(metalMat, [0.18, 0.05, 0.18], [lx, 0.31, D * 0.5 + 0.42], { round: 0.02, solid: false }));
      nodes.push({ t: 'light', kind: 'point', color: pal.glow, intensity: 1.4, reach: 6, nightOnly: true, pos: [lx, 0.28, D * 0.5 + 0.42] });
    }

    // Small backpack / water bottle / pebbles micro-clutter
    nodes.push(rbox(trimMat, [0.36, 0.42, 0.22], [-W * 0.52 - 0.18, 0.21, D * 0.2], { rot: [0, 0.4, 0], round: 0.08, tint: -0.06, solid: false }));
    nodes.push(microStud(tentMat, 0.12, [W * 0.56, 0.06, 0.2], { tint: 0.08 }));
    nodes.push(microStud(floorMat, 0.1, [-0.25, 0.05, D * 0.5 + 0.55], { tint: 0.05 }));

    return {
      nodes,
      materials: {},
      anchors: [{ id: 'entry', label: 'Tent Door', pos: [0, 0, D * 0.5 + 1.0], face: Math.PI }],
      tags: ['tent', 'camp', 'nature'],
      footprint: { w: round3(W + 0.9), d: round3(D + 1.0) },
    };
  },
};

// ==================== 5. GAZEBO ====================

interface GazeboParams extends Record<string, unknown> {
  radius: number;
  railing: boolean;
  benches: boolean;
  lantern: boolean;
}

export const gazeboGenerator: GeneratorDef<GazeboParams> = {
  id: 'gazebo',
  version: 1,
  category: 'building',
  name: 'Park Gazebo',
  blurb: 'Elevated wooden park gazebo with stepped entry, corner posts, carved railings, domed pavilion roof, and benches.',
  tags: ['gazebo', 'park', 'pavilion', 'building'],
  params: {
    radius: { type: 'number', label: 'Radius (m)', min: 2.0, max: 3.4, step: 0.2, default: 2.5 },
    railing: { type: 'boolean', label: 'Railings', default: true },
    benches: { type: 'boolean', label: 'Inner benches', default: true },
    lantern: { type: 'boolean', label: 'Hanging lantern', default: true },
  },
  defaults: { radius: 2.5, railing: true, benches: true, lantern: true },
  generate(p, ctx) {
    const pal = ctx.palette;
    const R = round3(clampNum(p.radius * (0.94 + ctx.rand(1, 1) * 0.12), 1.9, 3.6));
    const H = round3(2.85 + ctx.rand(2, 1) * 0.3);

    const woodMat = patMat(ctx, 'wood', varyHex(pal.wood, ctx, 10, 12, 0.06), 'planks', { role: 'wood', scale: 2.2, rough: 0.82, seed: ctx.seed });
    const trimMat = flatMat(ctx, 'trim', varyHex(pal.trim, ctx, 11, 8, 0.05), { role: 'trim', rough: 0.78 });
    const roofMat = patMat(ctx, 'roof', varyHex(pal.roof, ctx, 12, 14, 0.06), 'tiles', { role: 'roof', scale: 2.2, rough: 0.82 });
    const stoneMat = patMat(ctx, 'stone', varyHex(pal.ground, ctx, 13, 10, 0.05), 'stone', { role: 'ground', scale: 2.4, rough: 0.92 });
    const accentMat = flatMat(ctx, 'accent', varyHex(pal.accent, ctx, 14, 16, 0.07), { role: 'accent', rough: 0.72 });
    const glowMat = flatMat(ctx, 'glow', varyHex(pal.glow, ctx, 15, 10, 0.05), {
      role: 'glow',
      rough: 0.28,
      emissive: { color: pal.glow, intensity: p.lantern ? 0.45 : 0.05, night: p.lantern ? 2.2 : 0 },
    });

    const nodes: WorldNode[] = [
      // Raised stone & wood deck platform
      cyl(stoneMat, R + 0.22, 0.26, R + 0.18, [0, 0.13, 0], { solid: true }),
      cyl(woodMat, R, 0.14, R, [0, 0.32, 0], { solid: false }),
      // Front entry steps
      rbox(stoneMat, [1.6, 0.16, 0.42], [0, 0.08, R + 0.32], { round: 0.02, solid: false, tag: 'stairs' }),
      rbox(stoneMat, [1.5, 0.24, 0.38], [0, 0.2, R + 0.04], { round: 0.02, solid: false }),
      // Pavillion roof + trim + finial
      cone(roofMat, R + 0.48, 1.55, [0, 0.38 + H + 0.78, 0], { tint: -0.04, solid: false }),
      torus(trimMat, R + 0.18, 0.09, [0, 0.38 + H, 0], { rot: [Math.PI * 0.5, 0, 0], solid: false }),
      cyl(accentMat, 0.12, 0.4, 0.05, [0, 0.38 + H + 1.65, 0], { solid: false }),
      ball(trimMat, 0.11, 0.11, 0.11, [0, 0.38 + H + 1.9, 0], { solid: false }),
    ];

    const sides = 6;
    for (let i = 0; i < sides; i++) {
      const a = (i / sides) * Math.PI * 2 + Math.PI / 6;
      const px = Math.cos(a) * (R - 0.18);
      const pz = Math.sin(a) * (R - 0.18);
      nodes.push(rbox(trimMat, [0.18, H, 0.18], [px, 0.38 + H * 0.5, pz], { round: 0.03, solid: true }));
      nodes.push(microStud(accentMat, 0.12, [px, 0.46, pz], { tint: (i - 2.5) * 0.04 }));
      if (p.railing && i !== 1) {
        const na = ((i + 1) / sides) * Math.PI * 2 + Math.PI / 6;
        const mx = (px + Math.cos(na) * (R - 0.18)) * 0.5;
        const mz = (pz + Math.sin(na) * (R - 0.18)) * 0.5;
        const len = Math.hypot(Math.cos(na) * (R - 0.18) - px, Math.sin(na) * (R - 0.18) - pz);
        const rotY = -Math.atan2(Math.sin(na) * (R - 0.18) - pz, Math.cos(na) * (R - 0.18) - px);
        nodes.push(rbox(trimMat, [len, 0.08, 0.1], [mx, 1.18, mz], { rot: [0, rotY, 0], round: 0.02, solid: false }));
        nodes.push(rbox(woodMat, [len, 0.06, 0.08], [mx, 0.54, mz], { rot: [0, rotY, 0], round: 0.015, solid: false }));
        for (let b = -1; b <= 1; b++) {
          const t = 0.5 + b * 0.25;
          nodes.push(cyl(trimMat, 0.03, 0.62, 0.03, [px + (Math.cos(na) * (R - 0.18) - px) * t, 0.86, pz + (Math.sin(na) * (R - 0.18) - pz) * t], { solid: false }));
        }
      }
    }

    if (p.benches) {
      for (const sx of [-1, 1]) {
        nodes.push(rbox(woodMat, [0.42, 0.09, 1.35], [sx * (R * 0.54), 0.78, -0.35], { round: 0.02, tint: sx * 0.04, tag: 'bench', solid: false }));
        nodes.push(rbox(trimMat, [0.1, 0.34, 0.1], [sx * (R * 0.54), 0.56, -0.82], { round: 0.02, solid: false }));
        nodes.push(rbox(trimMat, [0.1, 0.34, 0.1], [sx * (R * 0.54), 0.56, 0.12], { round: 0.02, solid: false }));
      }
    }

    if (p.lantern) {
      nodes.push(cyl(trimMat, 0.03, 0.55, 0.03, [0, 0.38 + H - 0.25, 0], { solid: false }));
      nodes.push(rbox(glowMat, [0.28, 0.3, 0.28], [0, 0.38 + H - 0.6, 0], { round: 0.08, solid: false, cast: false }));
      nodes.push({ t: 'light', kind: 'point', color: pal.glow, intensity: 1.8, reach: 8, nightOnly: true, pos: [0, 0.38 + H - 0.65, 0] });
    }

    // Surrounding small stepping stones
    for (let i = 0; i < 4; i++) {
      nodes.push(microStud(stoneMat, 0.15, [(i - 1.5) * 0.48, 0.04, R + 0.72 + (i % 2) * 0.12], { tint: (i - 1.5) * 0.04 }));
    }

    return {
      nodes,
      materials: {},
      anchors: [
        { id: 'center', label: 'Inside Gazebo', pos: [0, 0.38, 0], face: 0 },
        { id: 'steps', label: 'Gazebo Steps', pos: [0, 0, R + 1.0], face: Math.PI },
      ],
      tags: ['gazebo', 'park', 'building'],
      footprint: { w: round3(R * 2 + 0.6), d: round3(R * 2 + 1.4) },
    };
  },
};
