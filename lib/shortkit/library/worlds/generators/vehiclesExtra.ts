import type { WorldNode } from '../types';
import {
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
  torus,
  varyHex,
  wedge,
} from './helpers';
import type { GeneratorDef } from './types';

// ==================== 1. BOAT ====================

interface BoatParams extends Record<string, unknown> {
  length: number;
  style: 'rowboat' | 'fishing' | 'sail';
  cabin: boolean;
}

export const boatGenerator: GeneratorDef<BoatParams> = {
  id: 'boat',
  version: 1,
  category: 'vehicle',
  name: 'Wooden Boat',
  blurb: 'Chunky harbor boat (rowboat, fishing boat, or small sailboat) with hull trim, benches, mast/cabin, and life ring.',
  tags: ['boat', 'harbor', 'vehicle', 'water'],
  params: {
    length: { type: 'number', label: 'Length (m)', min: 3.6, max: 6.8, step: 0.4, default: 4.8 },
    style: { type: 'enum', label: 'Style', options: ['rowboat', 'fishing', 'sail'], default: 'fishing' },
    cabin: { type: 'boolean', label: 'Wheelhouse / sail', default: true },
  },
  defaults: { length: 4.8, style: 'fishing', cabin: true },
  generate(p, ctx) {
    const pal = ctx.palette;
    const L = round3(clampNum(p.length * (0.94 + ctx.rand(1, 1) * 0.12), 3.4, 7.2));
    const W = round3(L * 0.38);

    const hullHex = pick([pal.wood, pal.accent2, pal.base2, '#3D6C8A'], ctx.rand(2, 1));
    const hullMat = patMat(ctx, 'hull', varyHex(hullHex, ctx, 10, 14, 0.06), 'planks', { role: 'wood', scale: 2.0, rough: 0.78, seed: ctx.seed });
    const trimMat = flatMat(ctx, 'trim', varyHex(pal.trim, ctx, 11, 8, 0.05), { role: 'trim', rough: 0.74 });
    const accentMat = flatMat(ctx, 'accent', varyHex(pal.accent, ctx, 12, 18, 0.07), { role: 'accent', rough: 0.65 });
    const deckMat = patMat(ctx, 'deck', varyHex(blendHex(pal.wood, pal.ground, 0.3), ctx, 13, 10, 0.05), 'planks', { scale: 2.2, rough: 0.86 });
    const metalMat = flatMat(ctx, 'metal', varyHex(pal.metal, ctx, 14, 10, 0.06), { role: 'metal', rough: 0.45 });
    const glowMat = flatMat(ctx, 'glow', varyHex(pal.glow, ctx, 15, 10, 0.05), {
      role: 'glow',
      rough: 0.25,
      emissive: { color: pal.glow, intensity: 0.35, night: 2.0 },
    });

    const nodes: WorldNode[] = [
      // Lower hull + raised deck + pointed bow wedge
      rbox(hullMat, [W, 0.56, L * 0.76], [0, 0.28, -L * 0.08], { round: 0.16, solid: true }),
      wedge(hullMat, [W, 0.56, L * 0.3], [0, 0.28, L * 0.42], { solid: true }),
      rbox(deckMat, [W * 0.88, 0.1, L * 0.72], [0, 0.58, -L * 0.06], { round: 0.03, solid: false }),
      // Colored gunwale stripe trim
      rbox(accentMat, [W + 0.08, 0.11, L * 0.76], [0, 0.5, -L * 0.08], { round: 0.04, solid: false }),
      // Side life ring
      torus(accentMat, 0.2, 0.06, [W * 0.52, 0.58, -L * 0.15], { rot: [0, Math.PI * 0.5, 0], solid: false }),
      // Cross benches & cleats
      rbox(deckMat, [W * 0.86, 0.08, 0.34], [0, 0.66, -L * 0.28], { round: 0.02, tag: 'bench', solid: false }),
      rbox(deckMat, [W * 0.86, 0.08, 0.34], [0, 0.66, L * 0.14], { round: 0.02, solid: false }),
    ];

    if (p.cabin && p.style === 'fishing') {
      nodes.push(rbox(trimMat, [W * 0.74, 1.15, L * 0.32], [0, 1.18, -L * 0.04], { round: 0.06, solid: false }));
      nodes.push(rbox(accentMat, [W * 0.8, 0.12, L * 0.36], [0, 1.8, -L * 0.04], { round: 0.03, solid: false }));
      nodes.push(rbox(glowMat, [W * 0.58, 0.42, 0.08], [0, 1.32, -L * 0.04 + L * 0.16], { round: 0.02, solid: false, cast: false }));
      nodes.push(cyl(metalMat, 0.04, 1.0, 0.03, [0, 2.3, -L * 0.04], { solid: false }));
      nodes.push(microStud(glowMat, 0.12, [0, 2.84, -L * 0.04]));
    } else if (p.cabin && p.style === 'sail') {
      nodes.push(cyl(metalMat, 0.055, 3.2, 0.04, [0, 2.15, L * 0.05], { solid: false }));
      nodes.push(rbox(trimMat, [0.06, 2.2, 1.45], [0, 2.25, -L * 0.12], { round: 0.025, tint: 0.04, solid: false }));
      nodes.push(rbox(accentMat, [0.08, 0.1, 1.55], [0, 1.12, -L * 0.12], { round: 0.02, solid: false }));
    } else {
      // Rowboat oars
      for (const sx of [-1, 1]) {
        nodes.push(cyl(trimMat, 0.03, 1.65, 0.025, [sx * (W * 0.55), 0.72, -0.15], { rot: [Math.PI * 0.5, sx * 0.18, 0], solid: false }));
      }
    }

    // Rivets, coiled rope & mooring cleats (< 0.25 m)
    for (let i = 0; i < 6; i++) {
      nodes.push(microStud(i % 2 === 0 ? metalMat : trimMat, 0.09, [(i % 2 === 0 ? -1 : 1) * (W * 0.36), 0.66, -L * 0.25 + i * (L * 0.1)], { tint: (i - 2.5) * 0.04 }));
    }

    return {
      nodes,
      materials: {},
      anchors: [{ id: 'deck', label: 'On Deck', pos: [0, 0.63, -L * 0.22], face: 0 }],
      tags: ['boat', 'harbor', 'vehicle'],
      footprint: { w: W, d: L },
    };
  },
};

// ==================== 2. BUS ====================

interface BusParams extends Record<string, unknown> {
  length: number;
  stripe: boolean;
  rack: boolean;
}

export const busGenerator: GeneratorDef<BusParams> = {
  id: 'bus',
  version: 1,
  category: 'vehicle',
  name: 'City Bus',
  blurb: 'Stylized boxy city transit bus with tinted windows, accent stripe, headlights, wheels, mirrors, and roof rack.',
  tags: ['bus', 'vehicle', 'street', 'urban'],
  params: {
    length: { type: 'number', label: 'Length (m)', min: 6.5, max: 9.5, step: 0.5, default: 7.8 },
    stripe: { type: 'boolean', label: 'Side stripe', default: true },
    rack: { type: 'boolean', label: 'Roof AC units', default: true },
  },
  defaults: { length: 7.8, stripe: true, rack: true },
  generate(p, ctx) {
    const pal = ctx.palette;
    const L = round3(clampNum(p.length * (0.95 + ctx.rand(1, 1) * 0.1), 6.2, 10));
    const W = 2.38;
    const bodyBase = pick([pal.accent, pal.accent2, '#D9A73B', '#4B7FA8', '#C45343'], ctx.rand(2, 1));
    const bodyMat = flatMat(ctx, 'body', varyHex(bodyBase, ctx, 10, 14, 0.07), { role: 'accent', rough: 0.42 });
    const trimMat = flatMat(ctx, 'trim', varyHex(pal.trim, ctx, 11, 8, 0.05), { role: 'trim', rough: 0.5 });
    const tyreMat = flatMat(ctx, 'tyre', varyHex('#2F3338', ctx, 12, 8, 0.05), { rough: 0.9 });
    const metalMat = flatMat(ctx, 'metal', varyHex(pal.metal, ctx, 13, 10, 0.06), { role: 'metal', rough: 0.38 });
    const glassMat = flatMat(ctx, 'glass', varyHex(pal.glass, ctx, 14, 10, 0.05), { role: 'glass', rough: 0.2, opacity: 0.88 });
    const glowMat = flatMat(ctx, 'glow', varyHex(pal.glow, ctx, 15, 10, 0.04), {
      role: 'glow',
      rough: 0.25,
      emissive: { color: pal.glow, intensity: 0.5, night: 2.2 },
    });
    const tailMat = flatMat(ctx, 'tail', '#D94338', {
      rough: 0.3,
      emissive: { color: '#FF4B3A', intensity: 0.35, night: 1.6 },
    });

    const nodes: WorldNode[] = [
      // Main chassis & rounded roof
      rbox(bodyMat, [W, 2.35, L], [0, 1.56, 0], { round: 0.22, solid: true }),
      rbox(trimMat, [W - 0.14, 0.22, L - 0.18], [0, 2.74, 0], { round: 0.09, solid: false }),
      // Bumpers
      rbox(metalMat, [W + 0.06, 0.24, 0.24], [0, 0.48, L * 0.5 + 0.04], { round: 0.06, solid: false }),
      rbox(metalMat, [W + 0.06, 0.24, 0.24], [0, 0.48, -L * 0.5 - 0.04], { round: 0.06, solid: false }),
      // Windshield + rear glass
      rbox(glassMat, [W - 0.34, 0.96, 0.1], [0, 1.92, L * 0.5 + 0.02], { round: 0.04, solid: false }),
      rbox(glassMat, [W - 0.4, 0.72, 0.08], [0, 1.96, -L * 0.5 - 0.02], { round: 0.03, solid: false }),
      // Side destination plate (no text)
      rbox(metalMat, [1.2, 0.26, 0.08], [0, 2.52, L * 0.5 + 0.03], { round: 0.02, solid: false }),
      // Headlights & taillights
      rbox(glowMat, [0.34, 0.2, 0.08], [-W * 0.34, 0.8, L * 0.5 + 0.04], { round: 0.03, solid: false, cast: false }),
      rbox(glowMat, [0.34, 0.2, 0.08], [W * 0.34, 0.8, L * 0.5 + 0.04], { round: 0.03, solid: false, cast: false }),
      rbox(tailMat, [0.3, 0.22, 0.08], [-W * 0.34, 0.84, -L * 0.5 - 0.04], { round: 0.03, solid: false, cast: false }),
      rbox(tailMat, [0.3, 0.22, 0.08], [W * 0.34, 0.84, -L * 0.5 - 0.04], { round: 0.03, solid: false, cast: false }),
      // Side mirrors
      rbox(metalMat, [0.18, 0.34, 0.1], [-W * 0.5 - 0.12, 1.85, L * 0.44], { round: 0.03, solid: false }),
      rbox(metalMat, [0.18, 0.34, 0.1], [W * 0.5 + 0.12, 1.85, L * 0.44], { round: 0.03, solid: false }),
    ];

    if (p.stripe) {
      nodes.push(box(trimMat, [W + 0.04, 0.22, L - 0.2], [0, 1.18, 0], { solid: false, cast: false }));
    }

    // Side passenger windows
    const winCount = 4;
    for (let i = 0; i < winCount; i++) {
      const wz = -L * 0.36 + (i / (winCount - 1)) * (L * 0.72);
      for (const sx of [-1, 1]) {
        nodes.push(rbox(glassMat, [0.08, 0.78, 1.15], [sx * (W * 0.5 + 0.01), 1.92, wz], { round: 0.03, solid: false, cast: false }));
      }
    }

    // 4 wheels + hubcaps + lug studs
    for (const sx of [-1, 1]) {
      for (const wz of [-L * 0.3, L * 0.3]) {
        nodes.push(cyl(tyreMat, 0.44, 0.3, 0.44, [sx * (W * 0.48), 0.44, wz], { rot: [0, 0, Math.PI * 0.5], solid: true }));
        nodes.push(cyl(metalMat, 0.24, 0.32, 0.24, [sx * (W * 0.48), 0.44, wz], { rot: [0, 0, Math.PI * 0.5], solid: false }));
        nodes.push(microStud(trimMat, 0.08, [sx * (W * 0.5 + 0.14), 0.44, wz]));
      }
    }

    if (p.rack) {
      nodes.push(rbox(trimMat, [1.25, 0.26, 1.55], [0, 2.94, 0.8], { round: 0.06, tint: -0.06, solid: false }));
      nodes.push(rbox(metalMat, [0.95, 0.18, 1.1], [0, 2.9, -1.6], { round: 0.04, solid: false }));
    }

    return {
      nodes,
      materials: {},
      anchors: [{ id: 'doorSide', label: 'Bus Door', pos: [W * 0.5 + 1.0, 0, L * 0.24], face: -Math.PI * 0.5 }],
      tags: ['bus', 'vehicle', 'urban'],
      footprint: { w: W + 0.4, d: L + 0.3 },
    };
  },
};

// ==================== 3. CART ====================

interface CartParams extends Record<string, unknown> {
  style: 'market' | 'wooden' | 'tea';
  awning: boolean;
  crates: boolean;
}

export const cartGenerator: GeneratorDef<CartParams> = {
  id: 'cart',
  version: 1,
  category: 'vehicle',
  name: 'Hand Cart',
  blurb: 'Charming wooden street cart (market, cargo, or tea cart) with spoked wheels, handles, optional awning, and produce crates.',
  tags: ['cart', 'market', 'village', 'vehicle'],
  params: {
    style: { type: 'enum', label: 'Style', options: ['market', 'wooden', 'tea'], default: 'market' },
    awning: { type: 'boolean', label: 'Awning canopy', default: true },
    crates: { type: 'boolean', label: 'Goods & crates', default: true },
  },
  defaults: { style: 'market', awning: true, crates: true },
  generate(p, ctx) {
    const pal = ctx.palette;
    const woodMat = patMat(ctx, 'wood', varyHex(pal.wood, ctx, 10, 12, 0.06), 'planks', { role: 'wood', scale: 2.2, rough: 0.82, seed: ctx.seed });
    const trimMat = flatMat(ctx, 'trim', varyHex(pal.trim, ctx, 11, 8, 0.05), { role: 'trim', rough: 0.78 });
    const metalMat = flatMat(ctx, 'metal', varyHex(pal.metal, ctx, 12, 10, 0.06), { role: 'metal', rough: 0.46 });
    const accentMat = patMat(ctx, 'awning', varyHex(pick([pal.accent, pal.accent2], ctx.rand(13, 1)), ctx, 14, 16, 0.06), 'stripes', { role: 'accent', scale: 2.0, rough: 0.86 });
    const leafMat = flatMat(ctx, 'leaf', varyHex(pal.foliage, ctx, 15, 16, 0.07), { role: 'foliage', rough: 0.84 });
    const goodsMat = flatMat(ctx, 'goods', varyHex(pal.accent2, ctx, 16, 18, 0.08), { role: 'accent2', rough: 0.72 });

    const nodes: WorldNode[] = [
      // Bed & side rails
      rbox(woodMat, [1.55, 0.24, 1.05], [0, 0.68, 0], { round: 0.03, solid: true }),
      rbox(woodMat, [1.62, 0.14, 0.09], [0, 0.88, -0.5], { round: 0.02, solid: false }),
      rbox(woodMat, [1.62, 0.14, 0.09], [0, 0.88, 0.5], { round: 0.02, solid: false }),
      // Pull handles
      cyl(woodMat, 0.04, 0.82, 0.035, [1.05, 0.72, -0.34], { rot: [0, 0, Math.PI * 0.48], solid: false }),
      cyl(woodMat, 0.04, 0.82, 0.035, [1.05, 0.72, 0.34], { rot: [0, 0, Math.PI * 0.48], solid: false }),
      // Rear stand legs
      cyl(metalMat, 0.04, 0.58, 0.035, [0.58, 0.29, -0.38], { solid: false }),
      cyl(metalMat, 0.04, 0.58, 0.035, [0.58, 0.29, 0.38], { solid: false }),
    ];

    // Large spoked wheels
    for (const sz of [-0.58, 0.58]) {
      nodes.push(torus(metalMat, 0.38, 0.05, [-0.18, 0.43, sz], { solid: true }));
      nodes.push(cyl(woodMat, 0.1, 0.1, 0.1, [-0.18, 0.43, sz], { rot: [Math.PI * 0.5, 0, 0], solid: false }));
      for (let s = 0; s < 4; s++) {
        nodes.push(box(woodMat, [0.05, 0.7, 0.04], [-0.18, 0.43, sz], { rot: [0, 0, (s * Math.PI) / 4], solid: false, cast: false }));
      }
    }

    if (p.awning) {
      for (const sx of [-0.7, 0.7]) {
        for (const sz of [-0.46, 0.46]) {
          nodes.push(cyl(trimMat, 0.035, 1.32, 0.03, [sx, 1.46, sz], { solid: false }));
        }
      }
      nodes.push(rbox(accentMat, [1.85, 0.14, 1.32], [0, 2.15, 0], { rot: [0.12, 0, 0], round: 0.04, solid: false }));
      nodes.push(rbox(trimMat, [1.88, 0.08, 0.08], [0, 2.04, 0.65], { round: 0.02, solid: false }));
    }

    if (p.crates) {
      nodes.push(rbox(trimMat, [0.56, 0.26, 0.44], [-0.32, 0.93, -0.15], { round: 0.025, solid: false }));
      nodes.push(rbox(woodMat, [0.52, 0.24, 0.42], [0.32, 0.92, 0.15], { round: 0.025, tint: 0.06, solid: false }));
      // Produce/tea micro-goods (< 0.25 m)
      for (let i = 0; i < 6; i++) {
        const m = i % 3 === 0 ? accentMat : i % 3 === 1 ? leafMat : goodsMat;
        const jx = (ctx.rand(20 + i, 1) - 0.5) * 0.08;
        const jz = (ctx.rand(20 + i, 2) - 0.5) * 0.08;
        nodes.push(microStud(m, 0.12 + ctx.rand(20 + i, 3) * 0.04, [-0.48 + (i % 3) * 0.18 + jx, 1.1, -0.16 + Math.floor(i / 3) * 0.28 + jz], { tint: (i - 2.5) * 0.04 }));
      }
      if (p.style === 'tea') {
        nodes.push(cyl(metalMat, 0.14, 0.24, 0.11, [0.32, 1.16, 0.15], { solid: false }));
      }
    }

    return {
      nodes,
      materials: {},
      anchors: [{ id: 'vendor', label: 'By Cart', pos: [0, 0, 1.1], face: Math.PI }],
      tags: ['cart', 'market', 'vehicle'],
      footprint: { w: 2.3, d: 1.5 },
    };
  },
};
