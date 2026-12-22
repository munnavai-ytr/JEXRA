import { shiftHexLightness } from '../color';
import type { AnchorDef, RoofNode, WorldNode } from '../types';
import {
  box,
  clampNum,
  cyl,
  doorUnit,
  flatMat,
  patMat,
  rbox,
  round3,
  windowUnit,
} from './helpers';
import type { GeneratorDef } from './types';

// ==================== 1. HOUSE ====================

interface HouseParams extends Record<string, unknown> {
  width: number;
  depth: number;
  floors: number;
  roofStyle: 'gable' | 'hip' | 'shed' | 'flat';
  wallStyle: 'plaster' | 'brick' | 'wood';
  porch: boolean;
  chimney: boolean;
  shutters: boolean;
}

export const houseGenerator: GeneratorDef<HouseParams> = {
  id: 'house',
  version: 1,
  category: 'building',
  name: 'House',
  blurb: 'Detailed multi-floor house with plinth, trims, framed windows, door, roof, porch, and chimney.',
  tags: ['house', 'building', 'home', 'exterior'],
  params: {
    width: { type: 'number', label: 'Width (m)', min: 4, max: 10, step: 0.5, default: 6 },
    depth: { type: 'number', label: 'Depth (m)', min: 3.5, max: 8, step: 0.5, default: 5 },
    floors: { type: 'number', label: 'Floors', min: 1, max: 3, int: true, default: 2 },
    roofStyle: { type: 'enum', label: 'Roof', options: ['gable', 'hip', 'shed', 'flat'], default: 'gable' },
    wallStyle: { type: 'enum', label: 'Wall', options: ['plaster', 'brick', 'wood'], default: 'plaster' },
    porch: { type: 'boolean', label: 'Front porch', default: true },
    chimney: { type: 'boolean', label: 'Chimney', default: true },
    shutters: { type: 'boolean', label: 'Shutters', default: true },
  },
  defaults: {
    width: 6,
    depth: 5,
    floors: 2,
    roofStyle: 'gable',
    wallStyle: 'plaster',
    porch: true,
    chimney: true,
    shutters: true,
  },
  generate(p, ctx) {
    const pal = ctx.palette;
    const jW = (ctx.rand(1, 1) - 0.5) * 0.24;
    const W = round3(clampNum(p.width + jW, 4, 10.5));
    const D = round3(clampNum(p.depth, 3.5, 8.5));
    const floorH = 2.85;
    const plinthH = 0.34;
    const bodyH = floorH * p.floors;
    const wallTop = plinthH + bodyH;
    const tintBody = (ctx.rand(2, 1) - 0.5) * 0.08;
    const tintRoof = (ctx.rand(3, 1) - 0.5) * 0.08;

    const wallMat =
      p.wallStyle === 'brick'
        ? patMat(ctx, 'wall', pal.base2, 'bricks', { role: 'base2', scale: 2, rough: 0.9, seed: ctx.seed })
        : p.wallStyle === 'wood'
          ? patMat(ctx, 'wall', pal.wood, 'planks', { role: 'wood', scale: 2, rough: 0.82, seed: ctx.seed })
          : flatMat(ctx, 'wall', pal.base, { role: 'base', rough: 0.88 });

    const trimMat = flatMat(ctx, 'trim', pal.trim, { role: 'trim', rough: 0.78 });
    const plinthMat = flatMat(ctx, 'plinth', pal.ground2, { role: 'ground2', rough: 0.92 });
    const roofMat = patMat(ctx, 'roof', pal.roof, 'tiles', { role: 'roof', scale: 1.8, rough: 0.84, seed: ctx.seed + 3 });
    const accentMat = flatMat(ctx, 'accent', ctx.rand(4, 1) > 0.5 ? pal.accent : pal.accent2, { role: 'accent', rough: 0.65 });
    const woodMat = flatMat(ctx, 'wood', pal.wood, { role: 'wood', rough: 0.78 });
    const metalMat = flatMat(ctx, 'metal', pal.metal, { role: 'metal', rough: 0.45 });
    const glassMat = flatMat(ctx, 'glass', pal.glass, {
      role: 'glow',
      rough: 0.25,
      emissive: { color: pal.glow, intensity: 0.12, night: 1.5 },
    });
    const foliageMat = flatMat(ctx, 'foliage', pal.foliage, { role: 'foliage', rough: 0.88 });

    const nodes: WorldNode[] = [];

    // Stone plinth / foundation
    nodes.push(rbox(plinthMat, [W + 0.24, plinthH, D + 0.24], [0, plinthH * 0.5, 0], { round: 0.04, solid: true, tag: 'building' }));

    // Main wall body (chunky solid mass)
    nodes.push(rbox(wallMat, [W, bodyH, D], [0, plinthH + bodyH * 0.5, 0], { round: 0.06, tint: tintBody, color2Mix: 0.45, solid: true, tag: 'building' }));

    // Corner quoins / vertical pilasters
    for (const sx of [-1, 1]) {
      for (const sz of [-1, 1]) {
        nodes.push(rbox(trimMat, [0.22, bodyH + 0.04, 0.22], [sx * (W * 0.5 - 0.03), plinthH + bodyH * 0.5, sz * (D * 0.5 - 0.03)], { round: 0.03, solid: false }));
      }
    }

    // Horizontal belly belt between floors + cornice band at eaves
    for (let f = 1; f < p.floors; f++) {
      nodes.push(rbox(trimMat, [W + 0.22, 0.16, D + 0.22], [0, plinthH + f * floorH, 0], { round: 0.03, solid: false }));
    }
    nodes.push(rbox(trimMat, [W + 0.34, 0.18, D + 0.34], [0, wallTop - 0.02, 0], { round: 0.03, solid: false }));

    // Door offset subtly by seed
    const doorX = p.width >= 5.5 && ctx.rand(5, 1) > 0.5 ? -0.9 : 0;
    nodes.push(
      ...doorUnit(accentMat, trimMat, metalMat, glassMat, [doorX, plinthH, D * 0.5 + 0.03], {
        stepMat: plinthMat,
        hasWindow: true,
      })
    );

    // Windows on front and back + side windows
    const frontCount = W >= 7 ? 3 : 2;
    for (let f = 0; f < p.floors; f++) {
      const wy = plinthH + f * floorH + 1.5;
      for (let i = 0; i < frontCount; i++) {
        const wx = -W * 0.32 + (i / (frontCount - 1)) * (W * 0.64);
        if (f === 0 && Math.abs(wx - doorX) < 1.05) continue;
        nodes.push(
          ...windowUnit(trimMat, glassMat, 0.96, 1.12, [wx, wy, D * 0.5 + 0.02], 0, {
            shutterMat: p.shutters ? accentMat : undefined,
            flowerBox: f === 0 || ctx.rand(6 + i, f) > 0.45,
            foliageMat,
            accentMat,
          })
        );
      }
      // Back windows (simpler, keeps sides finished)
      nodes.push(
        ...windowUnit(trimMat, glassMat, 0.96, 1.06, [-W * 0.22, wy, -D * 0.5 - 0.02], Math.PI, {
          shutterMat: p.shutters ? accentMat : undefined,
        })
      );
      if (W >= 5.5) {
        nodes.push(...windowUnit(trimMat, glassMat, 0.96, 1.06, [W * 0.22, wy, -D * 0.5 - 0.02], Math.PI));
      }
      // Left & right side windows
      nodes.push(...windowUnit(trimMat, glassMat, 0.9, 1.05, [-W * 0.5 - 0.02, wy, 0], -Math.PI * 0.5));
      nodes.push(...windowUnit(trimMat, glassMat, 0.9, 1.05, [W * 0.5 + 0.02, wy, 0], Math.PI * 0.5));
    }

    // Porch canopy + posts + deck
    if (p.porch) {
      const pw = Math.min(W - 0.6, 2.8);
      const pd = 1.25;
      const pz = D * 0.5 + pd * 0.5;
      nodes.push(rbox(woodMat, [pw, 0.16, pd], [doorX * 0.5, plinthH * 0.5 + 0.06, pz], { round: 0.03, solid: false }));
      nodes.push(rbox(roofMat, [pw + 0.34, 0.12, pd + 0.3], [doorX * 0.5, plinthH + 2.48, pz + 0.06], { rot: [0.22, 0, 0], round: 0.03, tint: tintRoof, solid: false }));
      for (const sx of [-1, 1]) {
        nodes.push(rbox(trimMat, [0.14, 2.4, 0.14], [doorX * 0.5 + sx * (pw * 0.5 - 0.14), plinthH + 1.2, D * 0.5 + pd - 0.14], { round: 0.02, solid: false }));
      }
      // Small porch lantern
      const glowMat = flatMat(ctx, 'glow', pal.glow, {
        role: 'glow',
        rough: 0.35,
        emissive: { color: pal.glow, intensity: 0.3, night: 2.0 },
      });
      nodes.push(rbox(glowMat, [0.16, 0.22, 0.16], [doorX + 0.72, plinthH + 1.86, D * 0.5 + 0.16], { round: 0.04, solid: false, cast: false }));
      nodes.push({ t: 'light', kind: 'point', color: pal.glow, intensity: 1.4, reach: 7, nightOnly: true, pos: [doorX + 0.72, plinthH + 1.86, D * 0.5 + 0.5] });
    }

    // Roof
    const rise = p.roofStyle === 'flat' ? 0.18 : p.roofStyle === 'shed' ? 1.15 : Math.min(2.4, D * 0.38);
    const roof: RoofNode = {
      t: 'roof',
      kind: p.roofStyle,
      rect: { center: [0, 0], size: [W, D] },
      baseY: wallTop + 0.04,
      rise: round3(rise),
      overhang: 0.42,
      mat: roofMat,
      ridgeMat: trimMat,
      tint: tintRoof,
      tag: 'roofEdge',
    };
    nodes.push(roof);

    // Gable end triangular filler panels so gable roof has zero gap
    if (p.roofStyle === 'gable') {
      const steps = 3;
      for (let i = 0; i < steps; i++) {
        const frac = (i + 0.5) / steps;
        const gh = rise / steps + 0.08;
        const gd = Math.max(0.4, D * (1 - frac));
        nodes.push(box(wallMat, [W - 0.06, gh, gd], [0, wallTop + 0.04 + frac * rise, 0], { tint: tintBody, solid: false }));
      }
    }
    if (p.roofStyle === 'flat') {
      // Parapet lip
      nodes.push(rbox(trimMat, [W + 0.38, 0.28, 0.2], [0, wallTop + 0.32, D * 0.5 + 0.08], { round: 0.03, solid: false }));
      nodes.push(rbox(trimMat, [W + 0.38, 0.28, 0.2], [0, wallTop + 0.32, -D * 0.5 - 0.08], { round: 0.03, solid: false }));
    }

    // Chimney
    if (p.chimney) {
      const chSide = ctx.rand(8, 1) > 0.5 ? 1 : -1;
      const cx = chSide * (W * 0.28);
      const cz = -D * 0.18;
      const chH = rise + 1.1;
      nodes.push(rbox(plinthMat, [0.68, chH, 0.68], [cx, wallTop + chH * 0.5 - 0.15, cz], { round: 0.03, tint: -0.05, solid: false }));
      nodes.push(rbox(trimMat, [0.84, 0.14, 0.84], [cx, wallTop + chH - 0.12, cz], { round: 0.025, solid: false }));
      nodes.push(cyl(roofMat, 0.14, 0.26, 0.12, [cx, wallTop + chH + 0.04, cz], { solid: false }));
    }

    // Base hedge / shrub contact detail
    nodes.push(rbox(foliageMat, [1.2, 0.56, 0.56], [-W * 0.36, 0.28, D * 0.5 + 0.36], { round: 0.18, tint: -0.04, solid: false }));
    nodes.push(rbox(foliageMat, [1.1, 0.5, 0.54], [W * 0.34, 0.25, D * 0.5 + 0.36], { round: 0.16, tint: 0.05, solid: false }));

    const anchors: AnchorDef[] = [
      { id: 'frontDoor', label: 'Front Door', pos: [doorX, 0, D * 0.5 + 1.7], face: 0 },
      { id: 'yard', label: 'Front Yard', pos: [W * 0.32, 0, D * 0.5 + 2.3], face: Math.PI },
    ];

    return {
      nodes,
      materials: {},
      anchors,
      tags: ['building', 'house'],
      footprint: { w: W + 1.0, d: D + (p.porch ? 2.0 : 1.0) },
    };
  },
};

// ==================== 2. SHOP FRONT ====================

interface ShopFrontParams extends Record<string, unknown> {
  width: number;
  floors: number;
  awningColor: string;
  signWidth: number;
  planters: boolean;
}

export const shopFrontGenerator: GeneratorDef<ShopFrontParams> = {
  id: 'shopFront',
  version: 1,
  category: 'building',
  name: 'Shop Front',
  blurb: 'Corner storefront with big display window, striped awning, signboard, cornice, and planters.',
  tags: ['shop', 'store', 'building', 'street'],
  params: {
    width: { type: 'number', label: 'Width (m)', min: 4.5, max: 9, step: 0.5, default: 6 },
    floors: { type: 'number', label: 'Floors', min: 1, max: 3, int: true, default: 2 },
    awningColor: { type: 'enum', label: 'Awning', options: ['accent', 'accent2', 'roof'], default: 'accent' },
    signWidth: { type: 'number', label: 'Sign width', min: 1.8, max: 4.2, step: 0.2, default: 2.8 },
    planters: { type: 'boolean', label: 'Planters', default: true },
  },
  defaults: {
    width: 6,
    floors: 2,
    awningColor: 'accent',
    signWidth: 2.8,
    planters: true,
  },
  generate(p, ctx) {
    const pal = ctx.palette;
    const W = round3(clampNum(p.width + (ctx.rand(1, 1) - 0.5) * 0.2, 4.5, 9.2));
    const D = 4.6;
    const shopH = 3.2;
    const upperH = 2.75 * Math.max(0, p.floors - 1);
    const totalH = shopH + upperH;

    const wallMat = flatMat(ctx, 'wall', pal.base, { role: 'base', rough: 0.86 });
    const baseMat = flatMat(ctx, 'base2', pal.base2, { role: 'base2', rough: 0.9 });
    const trimMat = flatMat(ctx, 'trim', pal.trim, { role: 'trim', rough: 0.78 });
    const awColor = p.awningColor === 'accent2' ? pal.accent2 : p.awningColor === 'roof' ? pal.roof : pal.accent;
    const awMat = patMat(ctx, 'awning', awColor, 'stripes', { role: p.awningColor, color2: pal.trim, scale: 0.7, rough: 0.82 });
    const woodMat = flatMat(ctx, 'wood', pal.wood, { role: 'wood', rough: 0.78 });
    const metalMat = flatMat(ctx, 'metal', pal.metal, { role: 'metal', rough: 0.45 });
    const glassMat = flatMat(ctx, 'glass', pal.glass, {
      role: 'glow',
      rough: 0.22,
      emissive: { color: pal.glow, intensity: 0.18, night: 1.6 },
    });
    const foliageMat = flatMat(ctx, 'foliage', pal.foliage, { role: 'foliage', rough: 0.88 });
    const signAccent = flatMat(ctx, 'signAcc', shiftHexLightness(pal.accent2, 0.05), { role: 'accent2', rough: 0.65 });

    const nodes: WorldNode[] = [];
    // Plinth & main block
    nodes.push(rbox(baseMat, [W + 0.2, 0.24, D + 0.2], [0, 0.12, 0], { round: 0.03, solid: true, tag: 'building' }));
    nodes.push(rbox(wallMat, [W, totalH, D], [0, 0.24 + totalH * 0.5, 0], { round: 0.06, color2Mix: 0.4, tint: (ctx.rand(2, 1) - 0.5) * 0.06, solid: true, tag: 'building' }));

    // Corner pilasters
    for (const sx of [-1, 1]) {
      nodes.push(rbox(trimMat, [0.34, totalH + 0.06, 0.34], [sx * (W * 0.5 - 0.06), 0.24 + totalH * 0.5, D * 0.5 - 0.06], { round: 0.03, solid: false }));
    }

    // Large shopfront display window (left side) + recessed entrance door (right side)
    const doorX = W * 0.28;
    const winW = Math.max(1.8, W * 0.5);
    const winX = -W * 0.18;
    nodes.push(rbox(baseMat, [winW + 0.14, 0.58, 0.2], [winX, 0.52, D * 0.5 + 0.02], { round: 0.025, solid: false }));
    nodes.push(...windowUnit(trimMat, glassMat, winW, 1.85, [winX, 1.72, D * 0.5 + 0.03], 0));
    nodes.push(...doorUnit(woodMat, trimMat, metalMat, glassMat, [doorX, 0.24, D * 0.5 + 0.03], { width: 1.0, height: 2.15, hasWindow: true }));

    // Striped angled awning
    nodes.push(rbox(awMat, [W - 0.35, 0.12, 1.35], [0, 2.75, D * 0.5 + 0.62], { rot: [0.36, 0, 0], round: 0.04, solid: false }));
    nodes.push(rbox(trimMat, [W - 0.32, 0.18, 0.08], [0, 2.48, D * 0.5 + 1.24], { round: 0.02, solid: false }));
    for (const sx of [-1, 1]) {
      nodes.push(cyl(metalMat, 0.035, 0.72, 0.035, [sx * (W * 0.44), 2.52, D * 0.5 + 0.35], { rot: [0.7, 0, 0], solid: false }));
    }

    // Fascia signboard above awning
    const sw = Math.min(W - 0.6, p.signWidth);
    nodes.push(rbox(woodMat, [sw, 0.58, 0.14], [0, 3.24, D * 0.5 + 0.14], { round: 0.03, solid: false }));
    nodes.push(rbox(trimMat, [sw - 0.18, 0.42, 0.06], [0, 3.24, D * 0.5 + 0.21], { round: 0.02, solid: false, cast: false }));
    nodes.push(rbox(signAccent, [sw * 0.62, 0.14, 0.04], [0, 3.24, D * 0.5 + 0.24], { round: 0.01, solid: false, cast: false }));

    // Upper floor windows & trims
    for (let f = 1; f < p.floors; f++) {
      const fy = 0.24 + shopH + (f - 1) * 2.75;
      nodes.push(rbox(trimMat, [W + 0.26, 0.14, D + 0.26], [0, fy + 0.1, 0], { round: 0.025, solid: false }));
      const cnt = W >= 6.5 ? 3 : 2;
      for (let i = 0; i < cnt; i++) {
        const wx = -W * 0.3 + (i / (cnt - 1)) * (W * 0.6);
        nodes.push(...windowUnit(trimMat, glassMat, 0.92, 1.15, [wx, fy + 1.45, D * 0.5 + 0.02], 0, { flowerBox: ctx.rand(10 + i, f) > 0.4, foliageMat }));
      }
    }

    // Stepped decorative parapet cornice
    nodes.push(rbox(trimMat, [W + 0.42, 0.24, D + 0.42], [0, 0.24 + totalH + 0.08, 0], { round: 0.03, solid: false, tag: 'roofEdge' }));
    nodes.push(rbox(baseMat, [W + 0.16, 0.42, D + 0.16], [0, 0.24 + totalH + 0.34, 0], { round: 0.03, solid: false }));
    nodes.push(rbox(trimMat, [W + 0.28, 0.12, D + 0.28], [0, 0.24 + totalH + 0.56, 0], { round: 0.025, solid: false }));

    // Side planters with bushes
    if (p.planters) {
      for (const sx of [-1, 1]) {
        const px = sx * (W * 0.5 - 0.55);
        const pz = D * 0.5 + 0.55;
        nodes.push(rbox(woodMat, [0.68, 0.42, 0.58], [px, 0.21, pz], { round: 0.03, solid: false }));
        nodes.push(rbox(foliageMat, [0.56, 0.46, 0.48], [px, 0.58, pz], { round: 0.18, tint: sx * 0.04, solid: false }));
      }
    }

    return {
      nodes,
      materials: {},
      anchors: [
        { id: 'entry', label: 'Shop Door', pos: [doorX, 0, D * 0.5 + 1.5], face: 0 },
        { id: 'windowSpot', label: 'Display Window', pos: [winX, 0, D * 0.5 + 1.6], face: Math.PI },
      ],
      tags: ['building', 'shop'],
      footprint: { w: W + 0.8, d: D + 1.6 },
    };
  },
};

// ==================== 3. ROOM ====================

interface RoomParams extends Record<string, unknown> {
  width: number;
  depth: number;
  height: number;
  floorStyle: 'wood' | 'tile' | 'checker';
  windowWall: 'back' | 'left' | 'right';
  rug: boolean;
}

export const roomGenerator: GeneratorDef<RoomParams> = {
  id: 'room',
  version: 1,
  category: 'interior',
  name: 'Room',
  blurb: 'Open-front interior room shell with floor, wainscoting, baseboards, door, window, ceiling light, and rug.',
  tags: ['room', 'interior', 'indoor'],
  params: {
    width: { type: 'number', label: 'Width (m)', min: 5, max: 11, step: 0.5, default: 7 },
    depth: { type: 'number', label: 'Depth (m)', min: 4.5, max: 9, step: 0.5, default: 6 },
    height: { type: 'number', label: 'Height (m)', min: 2.8, max: 4.2, step: 0.2, default: 3.2 },
    floorStyle: { type: 'enum', label: 'Floor', options: ['wood', 'tile', 'checker'], default: 'wood' },
    windowWall: { type: 'enum', label: 'Window wall', options: ['back', 'left', 'right'], default: 'back' },
    rug: { type: 'boolean', label: 'Center rug', default: true },
  },
  defaults: {
    width: 7,
    depth: 6,
    height: 3.2,
    floorStyle: 'wood',
    windowWall: 'back',
    rug: true,
  },
  generate(p, ctx) {
    const pal = ctx.palette;
    const W = round3(clampNum(p.width, 5, 11));
    const D = round3(clampNum(p.depth, 4.5, 9));
    const H = round3(clampNum(p.height, 2.8, 4.2));
    const th = 0.22;

    const floorMat =
      p.floorStyle === 'checker'
        ? patMat(ctx, 'floor', pal.trim, 'checker', { role: 'trim', color2: pal.ground2, scale: 1.6, rough: 0.62 })
        : p.floorStyle === 'tile'
          ? patMat(ctx, 'floor', pal.ground, 'tiles', { role: 'ground', scale: 1.8, rough: 0.58 })
          : patMat(ctx, 'floor', pal.wood, 'planks', { role: 'wood', scale: 2.2, rough: 0.72 });

    const wallMat = flatMat(ctx, 'wall', pal.base, { role: 'base', rough: 0.9 });
    const wainscotMat = flatMat(ctx, 'wainscot', pal.base2, { role: 'base2', rough: 0.85 });
    const trimMat = flatMat(ctx, 'trim', pal.trim, { role: 'trim', rough: 0.75 });
    const woodMat = flatMat(ctx, 'wood', pal.wood, { role: 'wood', rough: 0.78 });
    const metalMat = flatMat(ctx, 'metal', pal.metal, { role: 'metal', rough: 0.45 });
    const accentMat = flatMat(ctx, 'accent', ctx.rand(1, 1) > 0.5 ? pal.accent : pal.accent2, { role: 'accent', rough: 0.92 });
    const glassMat = flatMat(ctx, 'glass', pal.sky, {
      role: 'sky',
      rough: 0.2,
      emissive: { color: pal.glow, intensity: 0.25, night: 0.4 },
    });
    const glowMat = flatMat(ctx, 'glow', pal.glow, {
      role: 'glow',
      rough: 0.3,
      emissive: { color: pal.glow, intensity: 0.45, night: 1.8 },
    });

    const nodes: WorldNode[] = [
      // Solid thick floor slab
      box(floorMat, [W + th * 2, 0.2, D + th * 2], [0, -0.1, 0], { solid: false, cast: false, receive: true }),
      // Back wall
      box(wallMat, [W + th * 2, H, th], [0, H * 0.5, -D * 0.5 - th * 0.5], { solid: true, color2Mix: 0.35 }),
      // Left wall
      box(wallMat, [th, H, D], [-W * 0.5 - th * 0.5, H * 0.5, 0], { solid: true, color2Mix: 0.35 }),
      // Right wall
      box(wallMat, [th, H, D], [W * 0.5 + th * 0.5, H * 0.5, 0], { solid: true, color2Mix: 0.35 }),

      // Wainscoting lower bands
      rbox(wainscotMat, [W, 0.92, 0.05], [0, 0.46, -D * 0.5 + 0.025], { round: 0.01, solid: false, cast: false }),
      rbox(wainscotMat, [0.05, 0.92, D], [-W * 0.5 + 0.025, 0.46, 0], { round: 0.01, solid: false, cast: false }),
      rbox(wainscotMat, [0.05, 0.92, D], [W * 0.5 - 0.025, 0.46, 0], { round: 0.01, solid: false, cast: false }),

      // Chair rail & baseboards & crown molding
      rbox(trimMat, [W, 0.07, 0.08], [0, 0.94, -D * 0.5 + 0.04], { round: 0.01, solid: false }),
      rbox(trimMat, [0.08, 0.07, D], [-W * 0.5 + 0.04, 0.94, 0], { round: 0.01, solid: false }),
      rbox(trimMat, [0.08, 0.07, D], [W * 0.5 - 0.04, 0.94, 0], { round: 0.01, solid: false }),

      rbox(trimMat, [W, 0.14, 0.08], [0, 0.07, -D * 0.5 + 0.04], { round: 0.01, solid: false }),
      rbox(trimMat, [0.08, 0.14, D], [-W * 0.5 + 0.04, 0.07, 0], { round: 0.01, solid: false }),
      rbox(trimMat, [0.08, 0.14, D], [W * 0.5 - 0.04, 0.07, 0], { round: 0.01, solid: false }),

      rbox(trimMat, [W + 0.1, 0.14, 0.16], [0, H - 0.07, -D * 0.5 + 0.06], { round: 0.02, solid: false }),
      rbox(trimMat, [0.16, 0.14, D], [-W * 0.5 + 0.06, H - 0.07, 0], { round: 0.02, solid: false }),
      rbox(trimMat, [0.16, 0.14, D], [W * 0.5 - 0.06, H - 0.07, 0], { round: 0.02, solid: false }),
    ];

    // Window on chosen wall
    if (p.windowWall === 'back') {
      nodes.push(...windowUnit(trimMat, glassMat, 1.5, 1.25, [-W * 0.2, 1.75, -D * 0.5 + 0.06], 0));
    } else if (p.windowWall === 'left') {
      nodes.push(...windowUnit(trimMat, glassMat, 1.4, 1.2, [-W * 0.5 + 0.06, 1.75, -0.2], Math.PI * 0.5));
    } else {
      nodes.push(...windowUnit(trimMat, glassMat, 1.4, 1.2, [W * 0.5 - 0.06, 1.75, -0.2], -Math.PI * 0.5));
    }

    // Interior door on opposite/back wall
    if (p.windowWall === 'right') {
      nodes.push(...doorUnit(woodMat, trimMat, metalMat, glassMat, [-W * 0.5 + 0.05, 0, 0.8], { rotY: Math.PI * 0.5, width: 0.92, height: 2.08 }));
    } else {
      nodes.push(...doorUnit(woodMat, trimMat, metalMat, glassMat, [W * 0.28, 0, -D * 0.5 + 0.05], { width: 0.92, height: 2.08 }));
    }

    // Framed wall art on back wall
    const artX = p.windowWall === 'back' ? 0.25 : -W * 0.18;
    nodes.push(rbox(woodMat, [1.1, 0.78, 0.06], [artX, 1.88, -D * 0.5 + 0.04], { round: 0.015, solid: false, cast: false }));
    nodes.push(rbox(accentMat, [0.94, 0.62, 0.05], [artX, 1.88, -D * 0.5 + 0.065], { round: 0.01, solid: false, cast: false }));
    nodes.push(rbox(trimMat, [0.42, 0.28, 0.04], [artX + 0.12, 1.92, -D * 0.5 + 0.085], { round: 0.01, solid: false, cast: false }));

    // Center rug with border
    if (p.rug) {
      nodes.push(rbox(accentMat, [Math.min(W * 0.58, 3.6), 0.03, Math.min(D * 0.52, 2.4)], [0, 0.015, 0.3], { round: 0.01, solid: false, cast: false }));
      nodes.push(rbox(trimMat, [Math.min(W * 0.58, 3.6) - 0.34, 0.035, Math.min(D * 0.52, 2.4) - 0.34], [0, 0.018, 0.3], { round: 0.01, tint: -0.05, solid: false, cast: false }));
    }

    // Ceiling pendant lamp + warm point light
    nodes.push(cyl(metalMat, 0.025, 0.52, 0.025, [0, H - 0.26, 0], { solid: false, cast: false }));
    nodes.push(cyl(trimMat, 0.28, 0.22, 0.12, [0, H - 0.55, 0], { solid: false, cast: false }));
    nodes.push(rbox(glowMat, [0.16, 0.16, 0.16], [0, H - 0.62, 0], { round: 0.07, solid: false, cast: false }));
    nodes.push({ t: 'light', kind: 'point', color: pal.glow, intensity: 1.5, reach: 10, pos: [0, H - 0.72, 0] });

    return {
      nodes,
      materials: {},
      anchors: [
        { id: 'center', label: 'Room Center', pos: [0, 0, 0.35], face: 0 },
        { id: 'leftSpot', label: 'Left Corner', pos: [-W * 0.26, 0, 0.2], face: 0.5 },
        { id: 'rightSpot', label: 'Right Corner', pos: [W * 0.26, 0, 0.2], face: -0.5 },
      ],
      tags: ['room', 'interior'],
      footprint: { w: W + 0.5, d: D + 0.5 },
    };
  },
};
