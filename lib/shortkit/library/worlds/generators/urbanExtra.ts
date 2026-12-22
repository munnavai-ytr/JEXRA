import type { WorldNode } from '../types';
import {
  ball,
  blendHex,
  box,
  clampNum,
  cone,
  cyl,
  flatMat,
  microStud,
  patMat,
  pick,
  rbox,
  round3,
  torus,
  varyHex,
  wedge,
} from './helpers';
import type { GeneratorDef } from './types';

// ==================== 1. BUS STOP ====================

interface BusStopParams extends Record<string, unknown> {
  width: number;
  bench: boolean;
  sign: boolean;
  trash: boolean;
}

export const busStopGenerator: GeneratorDef<BusStopParams> = {
  id: 'busStop',
  version: 1,
  category: 'urban',
  name: 'Bus Stop',
  blurb: 'Street transit shelter with sidewalk slab, curved canopy, glass wind panels, bench, route sign pole, and night lamp.',
  tags: ['busStop', 'street', 'urban', 'transit'],
  params: {
    width: { type: 'number', label: 'Width (m)', min: 2.8, max: 4.8, step: 0.4, default: 3.6 },
    bench: { type: 'boolean', label: 'Bench', default: true },
    sign: { type: 'boolean', label: 'Stop pole', default: true },
    trash: { type: 'boolean', label: 'Trash bin', default: true },
  },
  defaults: { width: 3.6, bench: true, sign: true, trash: true },
  generate(p, ctx) {
    const pal = ctx.palette;
    const W = round3(clampNum(p.width * (0.94 + ctx.rand(1, 1) * 0.12), 2.6, 5.2));
    const walkMat = patMat(ctx, 'walk', varyHex(pal.ground, ctx, 10, 10, 0.05), 'tiles', { role: 'ground', scale: 2.2, rough: 0.88, seed: ctx.seed });
    const metalMat = flatMat(ctx, 'metal', varyHex(pal.metal, ctx, 11, 10, 0.06), { role: 'metal', rough: 0.42 });
    const accentMat = flatMat(ctx, 'accent', varyHex(pick([pal.accent, pal.accent2], ctx.rand(12, 1)), ctx, 13, 18, 0.07), { role: 'accent', rough: 0.56 });
    const woodMat = flatMat(ctx, 'wood', varyHex(pal.wood, ctx, 14, 10, 0.06), { role: 'wood', rough: 0.82 });
    const trimMat = flatMat(ctx, 'trim', varyHex(pal.trim, ctx, 15, 8, 0.05), { role: 'trim', rough: 0.72 });
    const glassMat = flatMat(ctx, 'glass', varyHex(pal.glass, ctx, 16, 10, 0.05), { role: 'glass', rough: 0.2, opacity: 0.78 });
    const glowMat = flatMat(ctx, 'glow', varyHex(pal.glow, ctx, 17, 10, 0.05), {
      role: 'glow',
      rough: 0.24,
      emissive: { color: pal.glow, intensity: 0.45, night: 2.2 },
    });

    const nodes: WorldNode[] = [
      // Raised sidewalk slab
      rbox(walkMat, [W + 1.8, 0.16, 2.6], [0, 0.08, 0], { round: 0.025, solid: false, cast: false }),
      rbox(trimMat, [W + 1.8, 0.18, 0.18], [0, 0.09, 1.25], { round: 0.02, solid: false }),
      // Shelter frame posts
      ...[-W * 0.44, 0, W * 0.44].map((px) =>
        rbox(metalMat, [0.1, 2.32, 0.1], [px, 1.32, -0.78], { round: 0.02, solid: true })
      ),
      ...[-W * 0.44, W * 0.44].map((px) =>
        rbox(metalMat, [0.09, 2.25, 0.09], [px, 1.28, 0.56], { round: 0.02, solid: false })
      ),
      // Glass back + side windscreens
      rbox(glassMat, [W * 0.86, 1.75, 0.06], [0, 1.32, -0.78], { round: 0.015, solid: false, cast: false }),
      rbox(glassMat, [0.06, 1.7, 1.2], [-W * 0.44, 1.3, -0.1], { round: 0.015, solid: false, cast: false }),
      // Roof canopy + light strip
      rbox(accentMat, [W + 0.34, 0.16, 1.85], [0, 2.52, -0.06], { rot: [0.08, 0, 0], round: 0.04, solid: false }),
      rbox(glowMat, [W * 0.72, 0.06, 0.18], [0, 2.4, -0.1], { round: 0.02, solid: false, cast: false }),
      { t: 'light', kind: 'point', color: pal.glow, intensity: 1.6, reach: 7, nightOnly: true, pos: [0, 2.28, 0] },
    ];

    if (p.bench) {
      nodes.push(rbox(woodMat, [W * 0.58, 0.08, 0.44], [0, 0.58, -0.34], { round: 0.02, tag: 'bench', solid: true }));
      nodes.push(rbox(metalMat, [0.08, 0.42, 0.08], [-W * 0.22, 0.36, -0.34], { round: 0.015, solid: false }));
      nodes.push(rbox(metalMat, [0.08, 0.42, 0.08], [W * 0.22, 0.36, -0.34], { round: 0.015, solid: false }));
    }

    if (p.sign) {
      const sx = ctx.rand(20, 1) > 0.5 ? W * 0.5 + 0.58 : -W * 0.5 - 0.58;
      nodes.push(cyl(metalMat, 0.05, 2.7, 0.045, [sx, 1.5, 0.75], { solid: true }));
      nodes.push(cyl(accentMat, 0.28, 0.08, 0.28, [sx, 2.72, 0.75], { rot: [Math.PI * 0.5, 0, 0], solid: false }));
      nodes.push(rbox(trimMat, [0.28, 0.44, 0.05], [sx, 1.85, 0.79], { round: 0.01, solid: false }));
    }

    if (p.trash) {
      const tx = W * 0.5 + 0.42;
      nodes.push(cyl(metalMat, 0.22, 0.72, 0.24, [tx, 0.52, -0.52], { tint: -0.06, solid: true }));
      nodes.push(torus(accentMat, 0.22, 0.035, [tx, 0.88, -0.52], { rot: [Math.PI * 0.5, 0, 0], solid: false }));
    }

    // Small base bolts & sidewalk studs
    for (let i = 0; i < 6; i++) {
      nodes.push(microStud(i % 2 === 0 ? metalMat : trimMat, 0.09, [-W * 0.45 + i * (W * 0.18), 0.18, 1.05], { tint: (i - 2.5) * 0.04 }));
    }

    return {
      nodes,
      materials: {},
      anchors: [
        { id: 'wait', label: 'Shelter Bench', pos: [0, 0.16, 0.35], face: 0 },
        { id: 'curb', label: 'At Curb', pos: [0, 0.16, 1.0], face: 0 },
      ],
      tags: ['busStop', 'street', 'urban'],
      footprint: { w: round3(W + 1.8), d: 2.6 },
    };
  },
};

// ==================== 2. MARKET STALL ====================

interface MarketStallParams extends Record<string, unknown> {
  width: number;
  style: 'fruit' | 'cloth' | 'tea';
  lanterns: boolean;
}

export const marketStallGenerator: GeneratorDef<MarketStallParams> = {
  id: 'marketStall',
  version: 1,
  category: 'urban',
  name: 'Market Stall',
  blurb: 'Colorful open-air market stall with striped awning, display counter, baskets of goods, side crates, and string lanterns.',
  tags: ['market', 'stall', 'shop', 'urban'],
  params: {
    width: { type: 'number', label: 'Width (m)', min: 2.4, max: 4.2, step: 0.3, default: 3.2 },
    style: { type: 'enum', label: 'Goods', options: ['fruit', 'cloth', 'tea'], default: 'fruit' },
    lanterns: { type: 'boolean', label: 'Hanging lanterns', default: true },
  },
  defaults: { width: 3.2, style: 'fruit', lanterns: true },
  generate(p, ctx) {
    const pal = ctx.palette;
    const W = round3(clampNum(p.width * (0.94 + ctx.rand(1, 1) * 0.12), 2.2, 4.5));
    const woodMat = patMat(ctx, 'wood', varyHex(pal.wood, ctx, 10, 12, 0.06), 'planks', { role: 'wood', scale: 2.2, rough: 0.84, seed: ctx.seed });
    const trimMat = flatMat(ctx, 'trim', varyHex(pal.trim, ctx, 11, 8, 0.05), { role: 'trim', rough: 0.8 });
    const awningBase = pick([pal.accent, pal.accent2, '#C85240', '#4D80A8'], ctx.rand(12, 1));
    const awningMat = patMat(ctx, 'awning', varyHex(awningBase, ctx, 13, 14, 0.06), 'stripes', { role: 'accent', scale: 1.8, rough: 0.86 });
    const good1Mat = flatMat(ctx, 'good1', varyHex(pal.accent, ctx, 14, 18, 0.07), { role: 'accent', rough: 0.72 });
    const good2Mat = flatMat(ctx, 'good2', varyHex(pal.foliage, ctx, 15, 16, 0.07), { role: 'foliage', rough: 0.8 });
    const good3Mat = flatMat(ctx, 'good3', varyHex('#E5B542', ctx, 16, 16, 0.06), { rough: 0.74 });
    const glowMat = flatMat(ctx, 'glow', varyHex(pal.glow, ctx, 17, 10, 0.05), {
      role: 'glow',
      rough: 0.28,
      emissive: { color: pal.glow, intensity: p.lanterns ? 0.5 : 0.05, night: p.lanterns ? 2.2 : 0 },
    });

    const nodes: WorldNode[] = [
      // Counter + timber skirt
      rbox(woodMat, [W, 0.88, 0.92], [0, 0.44, 0.1], { round: 0.03, tag: 'counter', solid: true }),
      rbox(trimMat, [W + 0.14, 0.08, 1.08], [0, 0.92, 0.1], { round: 0.02, solid: false }),
      // Four corner poles
      ...([-W * 0.45, W * 0.45] as const).flatMap((px) =>
        ([-0.68, 0.54] as const).map((pz) =>
          cyl(woodMat, 0.055, pz < 0 ? 2.45 : 2.15, 0.05, [px, (pz < 0 ? 2.45 : 2.15) * 0.5, pz], { solid: false })
        )
      ),
      // Sloped striped awning + valance
      rbox(awningMat, [W + 0.36, 0.14, 1.75], [0, 2.32, -0.02], { rot: [0.22, 0, 0], round: 0.04, solid: false }),
      rbox(awningMat, [W + 0.38, 0.22, 0.08], [0, 2.06, 0.82], { round: 0.02, solid: false }),
      // Side produce crate
      rbox(woodMat, [0.58, 0.4, 0.48], [W * 0.5 + 0.42, 0.2, 0.15], { rot: [0, 0.25, 0], round: 0.025, solid: true }),
    ];

    // Counter goods clusters (< 0.25 m micro items)
    for (let i = 0; i < 3; i++) {
      const gx = -W * 0.3 + i * (W * 0.3);
      nodes.push(rbox(trimMat, [0.68, 0.14, 0.52], [gx, 1.02, 0.14], { round: 0.02, solid: false }));
      const m = i === 0 ? good1Mat : i === 1 ? good2Mat : good3Mat;
      if (p.style === 'cloth') {
        nodes.push(rbox(m, [0.52, 0.18, 0.34], [gx, 1.16, 0.14], { round: 0.06, tint: (i - 1) * 0.05, solid: false }));
      } else if (p.style === 'tea') {
        nodes.push(cyl(m, 0.09, 0.18, 0.08, [gx - 0.12, 1.17, 0.14], { solid: false }));
        nodes.push(microStud(trimMat, 0.09, [gx + 0.14, 1.13, 0.18]));
        nodes.push(microStud(good3Mat, 0.08, [gx + 0.24, 1.12, 0.06]));
      } else {
        for (let k = 0; k < 4; k++) {
          nodes.push(microStud(m, 0.14, [gx - 0.16 + (k % 2) * 0.24, 1.15, 0.02 + Math.floor(k / 2) * 0.2], { tint: (k - 1.5) * 0.05 }));
        }
      }
    }

    if (p.lanterns) {
      for (const lx of [-W * 0.32, 0, W * 0.32]) {
        nodes.push(rbox(glowMat, [0.18, 0.22, 0.18], [lx, 1.88, 0.72], { round: 0.07, solid: false, cast: false }));
      }
      nodes.push({ t: 'light', kind: 'point', color: pal.glow, intensity: 1.5, reach: 6, nightOnly: true, pos: [0, 1.8, 0.7] });
    }

    return {
      nodes,
      materials: {},
      anchors: [
        { id: 'buyer', label: 'Customer', pos: [0, 0, 1.25], face: Math.PI },
        { id: 'seller', label: 'Vendor', pos: [0, 0, -0.78], face: 0 },
      ],
      tags: ['market', 'stall', 'urban'],
      footprint: { w: round3(W + 1.0), d: 2.0 },
    };
  },
};

// ==================== 3. PLAZA ====================

interface PlazaParams extends Record<string, unknown> {
  size: number;
  fountain: boolean;
  benches: number;
  lamps: boolean;
}

export const plazaGenerator: GeneratorDef<PlazaParams> = {
  id: 'plaza',
  version: 1,
  category: 'urban',
  name: 'Town Plaza',
  blurb: 'Cobblestone town square with tiered centerpiece fountain, park benches, flower planters, and corner lamp posts.',
  tags: ['plaza', 'square', 'park', 'urban'],
  params: {
    size: { type: 'number', label: 'Span (m)', min: 9, max: 16, step: 1, default: 12 },
    fountain: { type: 'boolean', label: 'Center fountain', default: true },
    benches: { type: 'number', label: 'Benches', min: 2, max: 4, int: true, default: 4 },
    lamps: { type: 'boolean', label: 'Lamp posts', default: true },
  },
  defaults: { size: 12, fountain: true, benches: 4, lamps: true },
  generate(p, ctx) {
    const pal = ctx.palette;
    const S = round3(clampNum(p.size, 8.5, 17));
    const cobbleMat = patMat(ctx, 'cobble', varyHex(pal.ground, ctx, 10, 10, 0.05), 'stone', { role: 'ground', scale: 3.0, rough: 0.9, seed: ctx.seed });
    const trimMat = flatMat(ctx, 'trim', varyHex(pal.trim, ctx, 11, 8, 0.05), { role: 'trim', rough: 0.8 });
    const woodMat = flatMat(ctx, 'wood', varyHex(pal.wood, ctx, 12, 10, 0.06), { role: 'wood', rough: 0.82 });
    const metalMat = flatMat(ctx, 'metal', varyHex(pal.metal, ctx, 13, 10, 0.06), { role: 'metal', rough: 0.45 });
    const leafMat = flatMat(ctx, 'leaf', varyHex(pal.foliage, ctx, 14, 16, 0.07), { role: 'foliage', rough: 0.86 });
    const accentMat = flatMat(ctx, 'accent', varyHex(pal.accent, ctx, 15, 18, 0.07), { role: 'accent', rough: 0.72 });

    const nodes: WorldNode[] = [
      // Paving base & compass ring
      rbox(cobbleMat, [S, 0.14, S], [0, -0.02, 0], { round: 0.03, solid: false, cast: false }),
      torus(trimMat, S * 0.34, 0.09, [0, 0.06, 0], { rot: [Math.PI * 0.5, 0, 0], solid: false }),
    ];

    if (p.fountain) {
      nodes.push(cyl(trimMat, 1.85, 0.46, 1.92, [0, 0.28, 0], { solid: true }));
      nodes.push({ t: 'water', rect: { center: [0, 0], size: [3.2, 3.2] }, color: blendHex(pal.glass, '#469AB8', 0.55), level: 0.44, waveAmp: 0.025, waveSpeed: 1.0 });
      nodes.push(cyl(trimMat, 0.38, 1.25, 0.28, [0, 0.9, 0], { solid: true }));
      nodes.push(cyl(trimMat, 0.82, 0.18, 0.62, [0, 1.48, 0], { solid: false }));
      nodes.push(ball(accentMat, 0.18, 0.22, 0.18, [0, 1.72, 0], { solid: false }));
    }

    const bCount = Math.round(clampNum(p.benches, 2, 4));
    for (let i = 0; i < bCount; i++) {
      const a = (i / bCount) * Math.PI * 2 + Math.PI * 0.25;
      const d = S * 0.32;
      const bx = Math.cos(a) * d;
      const bz = Math.sin(a) * d;
      nodes.push(rbox(woodMat, [1.55, 0.08, 0.46], [bx, 0.5, bz], { rot: [0, -a + Math.PI * 0.5, 0], round: 0.02, tag: 'bench', solid: true }));
      nodes.push(rbox(metalMat, [1.5, 0.34, 0.08], [bx, 0.72, bz], { rot: [0, -a + Math.PI * 0.5, 0], round: 0.02, solid: false }));
    }

    // Corner flower planters
    for (const sx of [-1, 1]) {
      for (const sz of [-1, 1]) {
        nodes.push(rbox(trimMat, [1.1, 0.46, 1.1], [sx * (S * 0.4), 0.28, sz * (S * 0.4)], { round: 0.04, solid: true }));
        nodes.push(ball(leafMat, 0.44, 0.34, 0.44, [sx * (S * 0.4), 0.62, sz * (S * 0.4)], { tint: sx * sz * 0.05, solid: false }));
        nodes.push(microStud(accentMat, 0.12, [sx * (S * 0.4) + 0.22, 0.72, sz * (S * 0.4) + 0.15]));
      }
    }

    if (p.lamps) {
      nodes.push(ctx.call('lampPost', { height: 3.4, style: 'classic', lit: true }, { pos: [S * 0.36, 0.05, 0] }));
      nodes.push(cyl(metalMat, 0.08, 3.2, 0.06, [-S * 0.36, 1.65, 0], { solid: true }));
      nodes.push(rbox(accentMat, [0.3, 0.34, 0.3], [-S * 0.36, 3.35, 0], { round: 0.08, solid: false }));
    }

    return {
      nodes,
      materials: {},
      anchors: [
        { id: 'fountain', label: 'By Fountain', pos: [0, 0.05, 2.7], face: Math.PI },
        { id: 'edge', label: 'Square Edge', pos: [0, 0.05, S * 0.4], face: Math.PI },
      ],
      tags: ['plaza', 'park', 'urban'],
      footprint: { w: S, d: S },
    };
  },
};

// ==================== 4. PARKING LOT ====================

interface ParkingLotParams extends Record<string, unknown> {
  width: number;
  depth: number;
  spots: number;
  cars: number;
}

export const parkingLotGenerator: GeneratorDef<ParkingLotParams> = {
  id: 'parkingLot',
  version: 1,
  category: 'urban',
  name: 'Parking Lot',
  blurb: 'Asphalt parking lot with painted stall lines, concrete wheel stops, light pole, curb island, and parked cars.',
  tags: ['parking', 'street', 'urban', 'car'],
  params: {
    width: { type: 'number', label: 'Width (m)', min: 10, max: 16, step: 1, default: 12 },
    depth: { type: 'number', label: 'Depth (m)', min: 8, max: 13, step: 1, default: 10 },
    spots: { type: 'number', label: 'Stalls', min: 3, max: 5, int: true, default: 4 },
    cars: { type: 'number', label: 'Parked cars', min: 0, max: 2, int: true, default: 1 },
  },
  defaults: { width: 12, depth: 10, spots: 4, cars: 1 },
  generate(p, ctx) {
    const pal = ctx.palette;
    const W = round3(clampNum(p.width, 9, 17));
    const D = round3(clampNum(p.depth, 7.5, 14));
    const asphaltMat = patMat(ctx, 'asphalt', varyHex('#43474E', ctx, 10, 10, 0.05), 'noise', { role: 'ground2', scale: 3.0, rough: 0.94, seed: ctx.seed });
    const stripeMat = flatMat(ctx, 'stripe', varyHex('#ECE6D5', ctx, 11, 8, 0.04), { rough: 0.72 });
    const curbMat = flatMat(ctx, 'curb', varyHex(pal.trim, ctx, 12, 8, 0.05), { role: 'trim', rough: 0.88 });
    const leafMat = flatMat(ctx, 'leaf', varyHex(pal.foliage, ctx, 13, 14, 0.06), { role: 'foliage', rough: 0.86 });
    const accentMat = flatMat(ctx, 'accent', varyHex(pal.accent, ctx, 14, 16, 0.06), { role: 'accent', rough: 0.6 });

    const nodes: WorldNode[] = [
      rbox(asphaltMat, [W, 0.14, D], [0, -0.02, 0], { round: 0.02, solid: false, cast: false }),
      rbox(curbMat, [W, 0.2, 0.45], [0, 0.08, -D * 0.5 + 0.25], { round: 0.03, solid: false }),
      // Side green planter island
      rbox(curbMat, [1.8, 0.22, 3.6], [W * 0.5 - 1.1, 0.1, -D * 0.22], { round: 0.04, solid: false }),
      ball(leafMat, 0.62, 0.48, 0.62, [W * 0.5 - 1.1, 0.42, -D * 0.22], { solid: false }),
    ];

    const spots = Math.round(clampNum(p.spots, 3, 5));
    const stallW = 2.45;
    const startX = -((spots * stallW) * 0.5) - 0.6;
    for (let i = 0; i <= spots; i++) {
      const lx = startX + i * stallW;
      nodes.push(box(stripeMat, [0.14, 0.02, 4.4], [lx, 0.055, -D * 0.24], { solid: false, cast: false }));
      if (i < spots) {
        // Concrete wheel stop bumper
        nodes.push(rbox(curbMat, [1.55, 0.14, 0.2], [lx + stallW * 0.5, 0.1, -D * 0.4], { round: 0.03, solid: false }));
      }
    }

    // Optional parked cars via ctx.call
    const carCount = Math.round(clampNum(p.cars, 0, Math.min(2, spots)));
    for (let i = 0; i < carCount; i++) {
      const slotIdx = Math.min(spots - 1, Math.floor((ctx.rand(30 + i, 1) * spots)));
      const cx = startX + (slotIdx + 0.5) * stallW;
      nodes.push(ctx.call('car', { roofRack: i === 0 }, { pos: [cx, 0.05, -D * 0.24], rot: [0, 0, 0], scale: 0.88 }));
    }

    // Small bollards & reflective studs (< 0.25 m)
    for (let i = 0; i < 6; i++) {
      nodes.push(microStud(i % 2 === 0 ? accentMat : curbMat, 0.12, [-W * 0.42 + i * (W * 0.16), 0.12, D * 0.44], { tint: (i - 2.5) * 0.04 }));
    }

    return {
      nodes,
      materials: {},
      anchors: [
        { id: 'lane', label: 'Drive Lane', pos: [0, 0.05, D * 0.24], face: Math.PI },
        { id: 'sidewalk', label: 'Lot Curb', pos: [-2.4, 0.05, D * 0.34], face: Math.PI },
      ],
      tags: ['parking', 'urban', 'car'],
      footprint: { w: W, d: D },
    };
  },
};

// ==================== 5. BRIDGE ====================

interface BridgeParams extends Record<string, unknown> {
  length: number;
  width: number;
  style: 'wood' | 'stone';
  lamps: boolean;
}

export const bridgeGenerator: GeneratorDef<BridgeParams> = {
  id: 'bridge',
  version: 1,
  category: 'urban',
  name: 'Foot Bridge',
  blurb: 'Gentle arched footbridge (wood or stone) with railings, end bollards, optional lanterns, and water channel beneath.',
  tags: ['bridge', 'water', 'park', 'urban'],
  params: {
    length: { type: 'number', label: 'Span (m)', min: 6, max: 12, step: 1, default: 8.5 },
    width: { type: 'number', label: 'Deck width', min: 2.2, max: 3.8, step: 0.4, default: 2.8 },
    style: { type: 'enum', label: 'Style', options: ['wood', 'stone'], default: 'wood' },
    lamps: { type: 'boolean', label: 'Post lanterns', default: true },
  },
  defaults: { length: 8.5, width: 2.8, style: 'wood', lamps: true },
  generate(p, ctx) {
    const pal = ctx.palette;
    const L = round3(clampNum(p.length * (0.95 + ctx.rand(1, 1) * 0.1), 5.5, 13));
    const W = round3(clampNum(p.width * (0.95 + ctx.rand(2, 1) * 0.1), 2.0, 4.2));
    const mainMat = patMat(ctx, 'main', varyHex(p.style === 'stone' ? pal.ground2 : pal.wood, ctx, 10, 12, 0.06), p.style === 'stone' ? 'stone' : 'planks', { role: p.style === 'stone' ? 'ground2' : 'wood', scale: 2.2, rough: 0.86, seed: ctx.seed });
    const trimMat = flatMat(ctx, 'trim', varyHex(pal.trim, ctx, 11, 8, 0.05), { role: 'trim', rough: 0.8 });
    const accentMat = flatMat(ctx, 'accent', varyHex(pal.accent, ctx, 12, 16, 0.06), { role: 'accent', rough: 0.72 });
    const glowMat = flatMat(ctx, 'glow', varyHex(pal.glow, ctx, 13, 10, 0.05), {
      role: 'glow',
      rough: 0.25,
      emissive: { color: pal.glow, intensity: p.lamps ? 0.5 : 0.05, night: p.lamps ? 2.2 : 0 },
    });

    const segs = 5;
    const nodes: WorldNode[] = [];

    for (let i = 0; i < segs; i++) {
      const t = (i + 0.5) / segs - 0.5;
      const sx = t * L;
      const y = 0.24 + Math.cos(t * Math.PI) * 0.65;
      const slope = -Math.sin(t * Math.PI) * 0.24;
      nodes.push(rbox(mainMat, [L / segs + 0.14, 0.24, W], [sx, y, 0], { rot: [0, 0, slope], round: 0.04, tint: (i % 2 === 0 ? -0.04 : 0.03), solid: true }));
      for (const sz of [-W * 0.46, W * 0.46]) {
        nodes.push(rbox(trimMat, [0.16, 1.02, 0.16], [sx, y + 0.56, sz], { round: 0.025, solid: false }));
        nodes.push(rbox(trimMat, [L / segs + 0.12, 0.1, 0.14], [sx, y + 1.0, sz], { rot: [0, 0, slope], round: 0.02, solid: false }));
      }
    }

    // End stone abutments + micro studs
    for (const sx of [-L * 0.5 - 0.28, L * 0.5 + 0.28]) {
      nodes.push(rbox(trimMat, [0.68, 0.42, W + 0.44], [sx, 0.2, 0], { round: 0.04, solid: true }));
      for (const sz of [-W * 0.46, W * 0.46]) {
        nodes.push(microStud(accentMat, 0.14, [sx, 0.46, sz]));
      }
    }

    if (p.lamps) {
      for (const sx of [-L * 0.48, L * 0.48]) {
        nodes.push(rbox(glowMat, [0.22, 0.26, 0.22], [sx, 1.38, W * 0.46], { round: 0.06, solid: false, cast: false }));
        nodes.push(microStud(trimMat, 0.14, [sx, 1.54, W * 0.46]));
      }
      nodes.push({ t: 'light', kind: 'point', color: pal.glow, intensity: 1.6, reach: 8, nightOnly: true, pos: [0, 2.0, 0] });
    }

    return {
      nodes,
      materials: {},
      anchors: [
        { id: 'center', label: 'Mid Bridge', pos: [0, 0.98, 0], face: 0 },
        { id: 'end', label: 'Bridge Entry', pos: [L * 0.5 + 0.9, 0, 0], face: -Math.PI * 0.5 },
      ],
      tags: ['bridge', 'urban', 'park'],
      footprint: { w: round3(L + 1.2), d: round3(W + 0.5) },
    };
  },
};

// ==================== 6. ROOFTOP ====================

interface RooftopParams extends Record<string, unknown> {
  width: number;
  depth: number;
  waterTank: boolean;
  lights: boolean;
}

export const rooftopGenerator: GeneratorDef<RooftopParams> = {
  id: 'rooftop',
  version: 1,
  category: 'urban',
  name: 'City Rooftop',
  blurb: 'Elevated flat rooftop terrace with parapet walls, stair bulkhead door, water tank, AC units, potted shrubs, and string lights.',
  tags: ['rooftop', 'city', 'night', 'urban'],
  params: {
    width: { type: 'number', label: 'Width (m)', min: 8, max: 14, step: 1, default: 10 },
    depth: { type: 'number', label: 'Depth (m)', min: 6, max: 12, step: 1, default: 8 },
    waterTank: { type: 'boolean', label: 'Water tank', default: true },
    lights: { type: 'boolean', label: 'String lights', default: true },
  },
  defaults: { width: 10, depth: 8, waterTank: true, lights: true },
  generate(p, ctx) {
    const pal = ctx.palette;
    const W = round3(clampNum(p.width * (0.95 + ctx.rand(1, 1) * 0.1), 7.5, 15));
    const D = round3(clampNum(p.depth * (0.95 + ctx.rand(2, 1) * 0.1), 5.5, 13));
    const deckMat = patMat(ctx, 'deck', varyHex(pal.ground2, ctx, 10, 10, 0.05), 'tiles', { role: 'ground2', scale: 2.5, rough: 0.9, seed: ctx.seed });
    const wallMat = patMat(ctx, 'wall', varyHex(pal.base, ctx, 11, 12, 0.06), 'noise', { role: 'base', scale: 3.0, rough: 0.88 });
    const trimMat = flatMat(ctx, 'trim', varyHex(pal.trim, ctx, 12, 8, 0.05), { role: 'trim', rough: 0.8 });
    const metalMat = flatMat(ctx, 'metal', varyHex(pal.metal, ctx, 13, 10, 0.06), { role: 'metal', rough: 0.44 });
    const woodMat = flatMat(ctx, 'wood', varyHex(pal.wood, ctx, 14, 10, 0.06), { role: 'wood', rough: 0.82 });
    const leafMat = flatMat(ctx, 'leaf', varyHex(pal.foliage, ctx, 15, 16, 0.07), { role: 'foliage', rough: 0.86 });
    const accentMat = flatMat(ctx, 'accent', varyHex(pal.accent, ctx, 16, 18, 0.07), { role: 'accent', rough: 0.72 });
    const glowMat = flatMat(ctx, 'glow', varyHex(pal.glow, ctx, 17, 10, 0.05), {
      role: 'glow',
      rough: 0.22,
      emissive: { color: pal.glow, intensity: p.lights ? 0.65 : 0.05, night: p.lights ? 2.4 : 0 },
    });

    const nodes: WorldNode[] = [
      // Deck slab & parapet walls
      rbox(deckMat, [W, 0.3, D], [0, -0.1, 0], { round: 0.03, solid: false, cast: false }),
      rbox(wallMat, [W, 0.96, 0.32], [0, 0.52, -D * 0.5 + 0.16], { round: 0.03, solid: true, tag: 'fence' }),
      rbox(wallMat, [W, 0.96, 0.32], [0, 0.52, D * 0.5 - 0.16], { round: 0.03, solid: true }),
      rbox(wallMat, [0.32, 0.96, D], [-W * 0.5 + 0.16, 0.52, 0], { round: 0.03, solid: true }),
      rbox(wallMat, [0.32, 0.96, D], [W * 0.5 - 0.16, 0.52, 0], { round: 0.03, solid: true }),
      // Coping caps
      rbox(trimMat, [W + 0.1, 0.12, 0.42], [0, 1.04, -D * 0.5 + 0.16], { round: 0.02, solid: false }),
      rbox(trimMat, [W + 0.1, 0.12, 0.42], [0, 1.04, D * 0.5 - 0.16], { round: 0.02, solid: false }),
      // Stairwell bulkhead + door
      rbox(wallMat, [2.4, 2.4, 2.0], [-W * 0.3, 1.25, -D * 0.28], { round: 0.04, solid: true }),
      rbox(trimMat, [2.56, 0.16, 2.16], [-W * 0.3, 2.5, -D * 0.28], { round: 0.025, solid: false }),
      rbox(accentMat, [0.9, 1.98, 0.08], [-W * 0.3, 1.04, -D * 0.28 + 1.02], { round: 0.02, tag: 'door', solid: false }),
      // AC condenser + duct box + terrace bench
      rbox(metalMat, [1.25, 0.78, 0.76], [W * 0.28, 0.44, -D * 0.32], { round: 0.04, solid: true }),
      rbox(woodMat, [1.65, 0.09, 0.48], [0.4, 0.5, D * 0.18], { round: 0.02, tag: 'bench', solid: true }),
      rbox(metalMat, [0.09, 0.4, 0.09], [-0.28, 0.25, D * 0.18], { round: 0.015, solid: false }),
      rbox(metalMat, [0.09, 0.4, 0.09], [1.08, 0.25, D * 0.18], { round: 0.015, solid: false }),
      // Potted shrubs
      rbox(trimMat, [0.68, 0.42, 0.68], [W * 0.36, 0.26, D * 0.26], { round: 0.03, solid: true }),
      ball(leafMat, 0.36, 0.34, 0.36, [W * 0.36, 0.64, D * 0.26], { solid: false }),
    ];

    if (p.waterTank) {
      const tx = W * 0.26;
      const tz = -D * 0.12;
      nodes.push(cyl(metalMat, 0.06, 0.9, 0.06, [tx - 0.52, 0.48, tz - 0.52], { solid: false }));
      nodes.push(cyl(metalMat, 0.06, 0.9, 0.06, [tx + 0.52, 0.48, tz + 0.52], { solid: false }));
      nodes.push(cyl(woodMat, 0.88, 1.45, 0.88, [tx, 1.58, tz], { solid: true }));
      nodes.push(cone(metalMat, 0.96, 0.42, [tx, 2.52, tz], { solid: false }));
    }

    if (p.lights) {
      for (const px of [-W * 0.38, W * 0.38]) {
        nodes.push(cyl(metalMat, 0.05, 2.5, 0.045, [px, 1.3, D * 0.32], { solid: false }));
      }
      for (let i = 0; i < 6; i++) {
        const bx = -W * 0.34 + (i / 5) * (W * 0.68);
        const sag = Math.sin((i / 5) * Math.PI) * 0.28;
        nodes.push(microStud(glowMat, 0.16, [bx, 2.48 - sag, D * 0.32]));
      }
      nodes.push({ t: 'light', kind: 'point', color: pal.glow, intensity: 1.8, reach: 10, nightOnly: true, pos: [0, 2.2, D * 0.15] });
    }

    return {
      nodes,
      materials: {},
      anchors: [
        { id: 'rail', label: 'At Railing', pos: [0, 0.05, D * 0.3], face: Math.PI },
        { id: 'door', label: 'By Door', pos: [-W * 0.3, 0.05, 0.1], face: 0 },
      ],
      tags: ['rooftop', 'city', 'night'],
      footprint: { w: W, d: D },
    };
  },
};

// ==================== 7. TRAIN PLATFORM ====================

interface TrainPlatformParams extends Record<string, unknown> {
  length: number;
  shelter: boolean;
  lamps: boolean;
}

export const trainPlatformGenerator: GeneratorDef<TrainPlatformParams> = {
  id: 'trainPlatform',
  version: 1,
  category: 'urban',
  name: 'Train Platform',
  blurb: 'Elevated station platform beside twin steel rail tracks, with yellow safety strip, canopy shelter, benches, and lamp posts.',
  tags: ['station', 'train', 'platform', 'urban'],
  params: {
    length: { type: 'number', label: 'Length (m)', min: 10, max: 18, step: 2, default: 14 },
    shelter: { type: 'boolean', label: 'Canopy shelter', default: true },
    lamps: { type: 'boolean', label: 'Lamp posts', default: true },
  },
  defaults: { length: 14, shelter: true, lamps: true },
  generate(p, ctx) {
    const pal = ctx.palette;
    const L = round3(clampNum(p.length, 9, 19));
    const deckMat = patMat(ctx, 'deck', varyHex(pal.ground, ctx, 10, 10, 0.05), 'tiles', { role: 'ground', scale: 2.4, rough: 0.88, seed: ctx.seed });
    const safetyMat = flatMat(ctx, 'safety', varyHex('#E5B83B', ctx, 11, 10, 0.05), { rough: 0.72 });
    const metalMat = flatMat(ctx, 'metal', varyHex(pal.metal, ctx, 12, 10, 0.06), { role: 'metal', rough: 0.44 });
    const roofMat = patMat(ctx, 'roof', varyHex(pal.roof, ctx, 13, 12, 0.06), 'stripes', { role: 'roof', scale: 1.8, rough: 0.62 });
    const woodMat = flatMat(ctx, 'wood', varyHex(pal.wood, ctx, 14, 10, 0.06), { role: 'wood', rough: 0.82 });
    const accentMat = flatMat(ctx, 'accent', varyHex(pal.accent, ctx, 15, 16, 0.06), { role: 'accent', rough: 0.65 });
    const trimMat = flatMat(ctx, 'trim', varyHex(pal.trim, ctx, 16, 8, 0.05), { role: 'trim', rough: 0.8 });

    const nodes: WorldNode[] = [
      // Elevated concrete platform + yellow safety edge stripe
      rbox(deckMat, [L, 0.68, 4.2], [0, 0.34, -2.0], { round: 0.03, solid: false, cast: false }),
      box(safetyMat, [L - 0.1, 0.03, 0.32], [0, 0.69, -0.18], { solid: false, cast: false }),
      // Rail track via ctx.call('road', { kind: 'rail' })
      ctx.call('road', { length: L, width: 3.6, sidewalks: false, crosswalk: false, kind: 'rail' }, { pos: [0, 0, 2.0] }),
      // Platform benches
      rbox(woodMat, [1.8, 0.09, 0.48], [-2.8, 1.12, -2.6], { round: 0.02, tag: 'bench', solid: true }),
      rbox(woodMat, [1.8, 0.09, 0.48], [2.8, 1.12, -2.6], { round: 0.02, solid: true }),
      // Blank station sign plate (no text)
      cyl(metalMat, 0.06, 2.1, 0.05, [0, 1.72, -3.55], { solid: false }),
      rbox(accentMat, [1.85, 0.48, 0.08], [0, 2.48, -3.55], { round: 0.02, solid: false }),
    ];

    if (p.shelter) {
      for (const sx of [-L * 0.28, 0, L * 0.28]) {
        nodes.push(cyl(metalMat, 0.09, 2.95, 0.08, [sx, 2.15, -2.85], { solid: true }));
      }
      nodes.push(rbox(roofMat, [L * 0.68, 0.18, 3.2], [0, 3.68, -2.3], { rot: [0.08, 0, 0], round: 0.03, solid: false }));
      nodes.push(rbox(trimMat, [L * 0.68 + 0.1, 0.12, 0.14], [0, 3.58, -0.72], { round: 0.02, solid: false }));
    }

    if (p.lamps) {
      nodes.push(ctx.call('lampPost', { height: 3.2, style: 'modern', lit: true }, { pos: [-L * 0.38, 0.68, -1.6] }));
      nodes.push(ctx.call('lampPost', { height: 3.2, style: 'modern', lit: true }, { pos: [L * 0.38, 0.68, -1.6] }));
    }

    // Small luggage & tactile micro-studs
    nodes.push(rbox(accentMat, [0.48, 0.56, 0.28], [-1.8, 0.96, -2.2], { round: 0.04, solid: false }));
    for (let i = 0; i < 8; i++) {
      nodes.push(microStud(i % 2 === 0 ? safetyMat : trimMat, 0.12, [-L * 0.42 + i * (L * 0.12), 0.72, -0.58], { tint: (i - 3.5) * 0.03 }));
    }

    return {
      nodes,
      materials: {},
      anchors: [
        { id: 'platform', label: 'Platform', pos: [0, 0.68, -1.4], face: 0 },
        { id: 'bench', label: 'By Bench', pos: [-2.8, 0.68, -1.8], face: 0 },
      ],
      tags: ['station', 'train', 'urban'],
      footprint: { w: L, d: 8.2 },
    };
  },
};

// ==================== 8. DOCK ====================

interface DockParams extends Record<string, unknown> {
  length: number;
  width: number;
  boat: boolean;
  lantern: boolean;
}

export const dockGenerator: GeneratorDef<DockParams> = {
  id: 'dock',
  version: 1,
  category: 'urban',
  name: 'Harbor Dock',
  blurb: 'Weathered timber pier extending over harbor water with pilings, rope bollards, crates, lantern post, and moored boat.',
  tags: ['dock', 'harbor', 'water', 'pier'],
  params: {
    length: { type: 'number', label: 'Length (m)', min: 6, max: 12, step: 1, default: 9 },
    width: { type: 'number', label: 'Width (m)', min: 2.6, max: 4.4, step: 0.4, default: 3.4 },
    boat: { type: 'boolean', label: 'Moored boat', default: true },
    lantern: { type: 'boolean', label: 'Pier lantern', default: true },
  },
  defaults: { length: 9, width: 3.4, boat: true, lantern: true },
  generate(p, ctx) {
    const pal = ctx.palette;
    const L = round3(clampNum(p.length, 5.5, 13));
    const W = round3(clampNum(p.width, 2.4, 4.8));
    const woodMat = patMat(ctx, 'wood', varyHex(pal.wood, ctx, 10, 12, 0.06), 'planks', { role: 'wood', scale: 2.2, rough: 0.88, seed: ctx.seed });
    const pilingMat = flatMat(ctx, 'piling', varyHex(blendHex(pal.wood, pal.ground2, 0.35), ctx, 11, 10, 0.05), { rough: 0.94 });
    const metalMat = flatMat(ctx, 'metal', varyHex(pal.metal, ctx, 12, 10, 0.06), { role: 'metal', rough: 0.48 });
    const trimMat = flatMat(ctx, 'trim', varyHex(pal.trim, ctx, 13, 8, 0.05), { role: 'trim', rough: 0.84 });
    const accentMat = flatMat(ctx, 'accent', varyHex(pal.accent, ctx, 14, 16, 0.07), { role: 'accent', rough: 0.72 });
    const glowMat = flatMat(ctx, 'glow', varyHex(pal.glow, ctx, 15, 10, 0.05), {
      role: 'glow',
      rough: 0.25,
      emissive: { color: pal.glow, intensity: p.lantern ? 0.5 : 0.05, night: p.lantern ? 2.2 : 0 },
    });

    const nodes: WorldNode[] = [
      // Water plane around pier
      { t: 'water', rect: { center: [0, 1.2], size: [L + 10, W + 12] }, color: blendHex(pal.glass, '#2B6E8C', 0.62), level: 0.02, waveAmp: 0.035, waveSpeed: 1.0 },
      // Timber pier deck
      rbox(woodMat, [W, 0.22, L], [0, 0.52, 0], { round: 0.03, solid: false, cast: false }),
      // Edge curb timbers
      rbox(pilingMat, [0.18, 0.14, L], [-W * 0.46, 0.66, 0], { round: 0.02, solid: false }),
      rbox(pilingMat, [0.18, 0.14, L], [W * 0.46, 0.66, 0], { round: 0.02, solid: false }),
      // Crates & barrels on pier
      rbox(woodMat, [0.68, 0.56, 0.62], [-W * 0.26, 0.91, -L * 0.28], { round: 0.03, tint: 0.06, solid: true }),
      cyl(accentMat, 0.28, 0.72, 0.26, [-W * 0.26, 0.98, -L * 0.16], { solid: true }),
    ];

    // Thick vertical pilings along pier sides
    const pairs = 4;
    for (let i = 0; i < pairs; i++) {
      const pz = -L * 0.42 + (i / (pairs - 1)) * (L * 0.84);
      for (const sx of [-1, 1]) {
        const ph = 1.45 + (ctx.rand(20 + i, sx > 0 ? 1 : 2) - 0.5) * 0.18;
        nodes.push(cyl(pilingMat, 0.18, ph, 0.16, [sx * (W * 0.5 + 0.08), ph * 0.5 - 0.18, pz], { solid: true }));
        nodes.push(cyl(trimMat, 0.2, 0.12, 0.2, [sx * (W * 0.5 + 0.08), 0.86, pz], { solid: false }));
      }
    }

    if (p.lantern) {
      nodes.push(cyl(metalMat, 0.05, 1.85, 0.04, [W * 0.42, 1.5, L * 0.4], { solid: false }));
      nodes.push(rbox(glowMat, [0.24, 0.28, 0.24], [W * 0.42, 2.48, L * 0.4], { round: 0.07, solid: false, cast: false }));
      nodes.push({ t: 'light', kind: 'point', color: pal.glow, intensity: 1.8, reach: 9, nightOnly: true, pos: [W * 0.42, 2.45, L * 0.4] });
    }

    if (p.boat) {
      nodes.push(ctx.call('boat', { style: 'fishing', length: 4.6, cabin: true }, { pos: [W * 0.5 + 1.8, -0.1, 0.8], rot: [0, 0.08, 0] }));
    }

    for (let i = 0; i < 6; i++) {
      nodes.push(microStud(i % 2 === 0 ? metalMat : trimMat, 0.1, [-W * 0.3 + (i % 2) * (W * 0.6), 0.66, -L * 0.35 + i * (L * 0.14)], { tint: (i - 2.5) * 0.04 }));
    }

    return {
      nodes,
      materials: {},
      anchors: [
        { id: 'pierMid', label: 'Pier Deck', pos: [0, 0.63, 0], face: 0 },
        { id: 'pierEnd', label: 'Pier End', pos: [0, 0.63, L * 0.36], face: 0 },
      ],
      tags: ['dock', 'harbor', 'water'],
      footprint: { w: round3(W + (p.boat ? 3.8 : 0.6)), d: L },
    };
  },
};

// ==================== 9. PLAYGROUND ====================

interface PlaygroundParams extends Record<string, unknown> {
  size: number;
  slide: boolean;
  swings: boolean;
  sandbox: boolean;
}

export const playgroundGenerator: GeneratorDef<PlaygroundParams> = {
  id: 'playground',
  version: 1,
  category: 'urban',
  name: 'Playground',
  blurb: 'Bright neighborhood park playground with soft turf pad, wooden slide tower, swing set, seesaw, and sandbox.',
  tags: ['playground', 'park', 'urban', 'kids'],
  params: {
    size: { type: 'number', label: 'Span (m)', min: 8, max: 14, step: 1, default: 10 },
    slide: { type: 'boolean', label: 'Slide tower', default: true },
    swings: { type: 'boolean', label: 'Swing set', default: true },
    sandbox: { type: 'boolean', label: 'Sandbox', default: true },
  },
  defaults: { size: 10, slide: true, swings: true, sandbox: true },
  generate(p, ctx) {
    const pal = ctx.palette;
    const S = round3(clampNum(p.size * (0.95 + ctx.rand(1, 1) * 0.1), 7.5, 15));
    const flip = ctx.rand(2, 1) > 0.5 ? 1 : -1;
    const turfMat = patMat(ctx, 'turf', varyHex(pal.foliage, ctx, 10, 12, 0.06), 'grass', { role: 'foliage', scale: 3.5, rough: 0.94, seed: ctx.seed });
    const sandMat = patMat(ctx, 'sand', varyHex('#DEC388', ctx, 11, 10, 0.05), 'sand', { scale: 3.0, rough: 0.94 });
    const woodMat = patMat(ctx, 'wood', varyHex(pal.wood, ctx, 12, 10, 0.06), 'planks', { role: 'wood', scale: 2.0, rough: 0.8 });
    const accentMat = flatMat(ctx, 'accent', varyHex(pal.accent, ctx, 13, 18, 0.07), { role: 'accent', rough: 0.56 });
    const accent2Mat = flatMat(ctx, 'accent2', varyHex(pal.accent2, ctx, 14, 18, 0.07), { role: 'accent2', rough: 0.56 });
    const metalMat = flatMat(ctx, 'metal', varyHex(pal.metal, ctx, 15, 10, 0.06), { role: 'metal', rough: 0.42 });
    const trimMat = flatMat(ctx, 'trim', varyHex(pal.trim, ctx, 16, 8, 0.05), { role: 'trim', rough: 0.78 });

    const nodes: WorldNode[] = [
      // Soft turf play surface
      rbox(turfMat, [S, 0.1, S], [0, -0.02, 0], { round: 0.04, solid: false, cast: false }),
      // Colorful seesaw
      rbox(metalMat, [0.22, 0.42, 0.28], [0, 0.24, 1.9], { round: 0.03, solid: true }),
      rbox(accent2Mat, [2.6, 0.1, 0.34], [0, 0.46, 1.9], { rot: [0, 0, 0.16], round: 0.025, solid: false }),
    ];

    if (p.slide) {
      const tx = -2.2;
      const tz = -1.6;
      // Slide tower posts + platform + pitched roof
      for (const sx of [-0.7, 0.7]) {
        for (const sz of [-0.7, 0.7]) {
          nodes.push(rbox(woodMat, [0.14, 2.35, 0.14], [tx + sx, 1.2, tz + sz], { round: 0.02, solid: true }));
        }
      }
      nodes.push(rbox(woodMat, [1.58, 0.14, 1.58], [tx, 1.35, tz], { round: 0.025, solid: false }));
      nodes.push(wedge(accentMat, [1.8, 0.85, 1.8], [tx, 2.75, tz], { solid: false }));
      // Chute slide + ladder
      nodes.push(rbox(accent2Mat, [0.76, 0.14, 2.35], [tx, 0.74, tz + 1.65], { rot: [0.56, 0, 0], round: 0.04, solid: false }));
      nodes.push(rbox(trimMat, [0.68, 1.45, 0.12], [tx - 0.92, 0.72, tz], { rot: [0, 0, -0.35], round: 0.02, solid: false }));
    }

    if (p.swings) {
      const sx = 2.4;
      const sz = -1.6;
      nodes.push(cyl(metalMat, 0.07, 2.4, 0.06, [sx - 1.5, 1.2, sz - 0.55], { rot: [0.22, 0, 0], solid: false }));
      nodes.push(cyl(metalMat, 0.07, 2.4, 0.06, [sx - 1.5, 1.2, sz + 0.55], { rot: [-0.22, 0, 0], solid: false }));
      nodes.push(cyl(metalMat, 0.07, 2.4, 0.06, [sx + 1.5, 1.2, sz - 0.55], { rot: [0.22, 0, 0], solid: false }));
      nodes.push(cyl(metalMat, 0.07, 2.4, 0.06, [sx + 1.5, 1.2, sz + 0.55], { rot: [-0.22, 0, 0], solid: false }));
      nodes.push(cyl(accentMat, 0.07, 3.2, 0.07, [sx, 2.35, sz], { rot: [0, 0, Math.PI * 0.5], solid: false }));
      for (const ox of [-0.65, 0.65]) {
        nodes.push(cyl(metalMat, 0.02, 1.75, 0.02, [sx + ox - 0.18, 1.48, sz], { solid: false }));
        nodes.push(cyl(metalMat, 0.02, 1.75, 0.02, [sx + ox + 0.18, 1.48, sz], { solid: false }));
        nodes.push(rbox(accent2Mat, [0.46, 0.07, 0.24], [sx + ox, 0.62, sz], { round: 0.02, solid: false }));
      }
    }

    if (p.sandbox) {
      nodes.push(rbox(woodMat, [2.4, 0.28, 2.0], [2.4, 0.14, 1.85], { round: 0.03, solid: false }));
      nodes.push(rbox(sandMat, [2.12, 0.22, 1.72], [2.4, 0.15, 1.85], { round: 0.02, solid: false, cast: false }));
      nodes.push(microStud(accentMat, 0.16, [2.1, 0.34, 1.7]));
      nodes.push(microStud(accent2Mat, 0.14, [2.7, 0.32, 2.05]));
    }

    // Small park border stones/toys
    for (let i = 0; i < 6; i++) {
      const jitterZ = (ctx.rand(30 + i, 1) - 0.5) * 0.35;
      nodes.push(microStud(i % 2 === 0 ? accentMat : trimMat, 0.12, [flip * (-S * 0.4 + i * (S * 0.16)), 0.08, S * 0.42 + jitterZ], { tint: (i - 2.5) * 0.04 }));
    }

    return {
      nodes,
      materials: {},
      anchors: [
        { id: 'center', label: 'Play Area', pos: [0, 0.05, 0.2], face: Math.PI },
        { id: 'slide', label: 'By Slide', pos: [-2.2, 0.05, 1.4], face: Math.PI },
      ],
      tags: ['playground', 'park', 'urban'],
      footprint: { w: S, d: S },
    };
  },
};
