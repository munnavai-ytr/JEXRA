import { applyLinearTint, countHueFamilies, hexToHsl, hexToLinear, linearToHex, mixHex } from './color';
import { expandWorld, transformBoxToAABB, type Piece } from './expand';
import { WORLD_LIMITS, type WorldDef, type WorldIssueSeverity } from './types';

export interface QualityTargets {
  overall: number;
  detail: number;
  palette: number;
  proportion: number;
  clutter: number;
  composition: number;
  lighting: number;
  perf: number;
  richnessWorld: number;
  richnessGenerator: number;
  smallDetailMin: number;
  smallDetailMax: number;
}

export const QUALITY_TARGETS: QualityTargets = {
  overall: 70,
  detail: 60, // updated in E6b
  palette: 65,
  proportion: 85,
  clutter: 60,
  composition: 65,
  lighting: 60,
  perf: 70,
  richnessWorld: 14,
  richnessGenerator: 7,
  smallDetailMin: 0.2,
  smallDetailMax: 0.45,
};

export interface ProportionRule {
  tag: string;
  label: string;
  height?: [number, number];
  width?: [number, number];
}

export const PROPORTION_TABLE: Record<string, ProportionRule> = {
  door: { tag: 'door', label: 'Door', height: [1.7, 2.5], width: [0.65, 1.4] },
  window: { tag: 'window', label: 'Window', height: [0.04, 2.2], width: [0.5, 3.2] },
  table: { tag: 'table', label: 'Table', height: [0.02, 0.95] },
  chair: { tag: 'chair', label: 'Chair', height: [0.04, 1.25] },
  bed: { tag: 'bed', label: 'Bed', height: [0.1, 0.85] },
  sofa: { tag: 'sofa', label: 'Sofa', height: [0.1, 0.8] },
  counter: { tag: 'counter', label: 'Counter', height: [0.04, 1.05] },
  car: { tag: 'car', label: 'Car', height: [0.4, 2.1] },
  lamp: { tag: 'lamp', label: 'Lamp', height: [0.08, 5.4] },
  tree: { tag: 'tree', label: 'Tree', height: [0.2, 9.5] },
  building: { tag: 'building', label: 'Building', height: [0.18, 16.0] },
  fence: { tag: 'fence', label: 'Fence', height: [0.18, 2.0] },
  bench: { tag: 'bench', label: 'Bench', height: [0.04, 0.8] },
  stairs: { tag: 'stairs', label: 'Stairs', height: [0.1, 4.5] },
  roofEdge: { tag: 'roofEdge', label: 'Roof Edge', height: [0.08, 5.0] },
};

export interface QualityIssue {
  code: string;
  severity: WorldIssueSeverity;
  path: string;
  message: string;
  suggest: string;
}

export interface QualityParts {
  detail: number;
  palette: number;
  proportion: number;
  clutter: number;
  composition: number;
  lighting: number;
  perf: number;
}

export interface QualityMetrics {
  richness: number;
  smallDetailRatio: number;
}

export interface QualityReport {
  score: number;
  grade: 'A' | 'B' | 'C' | 'D';
  parts: QualityParts;
  metrics: QualityMetrics;
  issues: QualityIssue[];
}

function clamp100(x: number): number {
  return Math.max(0, Math.min(100, Math.round(x)));
}

function pieceWorldBounds(p: Piece): { w: number; h: number; d: number; minY: number; maxY: number } {
  let hx = 0.5;
  let hy = 0.5;
  let hz = 0.5;
  if (p.params.kind === 'prim') {
    const [a, b, c] = p.params.size;
    if (p.params.shape === 'ball') {
      hx = a;
      hy = b;
      hz = c;
    } else if (p.params.shape === 'capsule') {
      hx = a;
      hy = b * 0.5 + a;
      hz = a;
    } else if (p.params.shape === 'torus') {
      hx = a + b;
      hy = a + b;
      hz = b;
    } else if (p.params.shape === 'cyl' || p.params.shape === 'cone') {
      hx = Math.max(a, c);
      hy = b * 0.5;
      hz = Math.max(a, c);
    } else if (p.params.shape === 'lathe') {
      hx = a;
      hy = b * 0.5;
      hz = c;
    } else {
      hx = a * 0.5;
      hy = b * 0.5;
      hz = c * 0.5;
    }
  } else if (p.params.kind === 'terrain') {
    hx = p.params.size[0] * 0.5;
    hy = Math.max(0.1, p.params.amp);
    hz = p.params.size[1] * 0.5;
  } else if (p.params.kind === 'extrude') {
    hx = 1;
    hy = p.params.height * 0.5;
    hz = 1;
  }
  const aabb = transformBoxToAABB(p.matrix, [-hx, -hy, -hz], [hx, hy, hz]);
  return {
    w: aabb.max[0] - aabb.min[0],
    h: aabb.max[1] - aabb.min[1],
    d: aabb.max[2] - aabb.min[2],
    minY: aabb.min[1],
    maxY: aabb.max[1],
  };
}

/**
 * Pure world quality scorer (zero Three.js, < 30 ms on typical worlds).
 */
export function scoreWorld(def: WorldDef): QualityReport {
  const expanded = expandWorld(def);
  const issues: QualityIssue[] = [];
  const pieces = expanded.pieces;
  const matDefs = Object.values(def.materials);

  // 1. Detail (30%): piece craft + rounded/organic forms + shape/mat variety + colour richness + smallDetailRatio
  const shapeSet = new Set<string>();
  const resolvedColorSet = new Set<string>();
  const colorCache = new Map<string, string>();
  let roundedOrOrganic = 0;
  let plainBox = 0;
  let nonGroundCount = 0;
  let smallUnder25 = 0;
  let smallDetails = 0;
  let mediumProps = 0;
  let maxTopY = 0;

  for (const p of pieces) {
    shapeSet.add(p.shape);
    if (p.shape === 'plane' || p.shape === 'terrain') continue;
    nonGroundCount += 1;
    if (p.shape === 'box') plainBox += 1;
    else roundedOrOrganic += 1;

    const mat = def.materials[p.matId];
    if (mat) {
      const cKey = `${p.matId}|${p.color2Mix ? p.color2Mix.toFixed(2) : ''}|${p.tint ? p.tint.toFixed(2) : ''}`;
      let hex = colorCache.get(cKey);
      if (!hex) {
        let c = mat.color;
        if (p.color2Mix && p.color2Mix > 0 && mat.color2) {
          c = mixHex(c, mat.color2, p.color2Mix);
        }
        hex = linearToHex(applyLinearTint(hexToLinear(c), p.tint ?? 0));
        colorCache.set(cKey, hex);
      }
      resolvedColorSet.add(hex);
    }

    const b = pieceWorldBounds(p);
    if (b.maxY > maxTopY) maxTopY = b.maxY;
    const maxDim = Math.max(b.w, b.h, b.d);
    if (maxDim < 0.25) smallUnder25 += 1;
    if (maxDim <= 0.65) smallDetails += 1;
    else if (maxDim <= 1.8) mediumProps += 1;
  }

  const organicRatio = nonGroundCount > 0 ? roundedOrOrganic / nonGroundCount : 0;
  const richness = resolvedColorSet.size;
  const smallDetailRatio = nonGroundCount > 0 ? smallUnder25 / nonGroundCount : 0;
  const matCount = matDefs.length;
  const patternedCount = matDefs.filter((m) => (m.pattern ?? 'none') !== 'none').length;

  const richnessPts = Math.min(20, (richness / QUALITY_TARGETS.richnessWorld) * 20);
  const smallPts =
    smallDetailRatio >= QUALITY_TARGETS.smallDetailMin && smallDetailRatio <= QUALITY_TARGETS.smallDetailMax
      ? 16
      : smallDetailRatio < QUALITY_TARGETS.smallDetailMin
        ? (smallDetailRatio / QUALITY_TARGETS.smallDetailMin) * 16
        : Math.max(4, 16 - (smallDetailRatio - QUALITY_TARGETS.smallDetailMax) * 32);

  let detail =
    Math.min(20, nonGroundCount * 0.44) +
    Math.min(18, organicRatio * 19) +
    Math.min(12, shapeSet.size * 2.2) +
    Math.min(8, matCount * 0.8) +
    Math.min(6, patternedCount * 1.8) +
    richnessPts +
    smallPts;

  if (nonGroundCount < 4) {
    detail = Math.min(detail, 26);
    issues.push({
      code: 'LOW_DETAIL',
      severity: 'warning',
      path: 'nodes',
      message: `World has only ${nonGroundCount} solid/decorative pieces.`,
      suggest: 'Use a generator (house, room, streetBlock, forest) or add trims, frames, and secondary shapes.',
    });
  } else if (plainBox > roundedOrOrganic * 2 && nonGroundCount >= 5) {
    detail = Math.min(detail, 38);
    issues.push({
      code: 'FLAT_SHAPES',
      severity: 'warning',
      path: 'nodes',
      message: 'Most shapes are sharp-edged boxes.',
      suggest: 'Swap sharp boxes for rounded "rbox", "cyl", "lathe", or "capsule" forms.',
    });
  } else if (plainBox >= roundedOrOrganic * 2 && nonGroundCount >= 4) {
    detail = Math.min(detail, 38);
    issues.push({
      code: 'FLAT_SHAPES',
      severity: 'warning',
      path: 'nodes',
      message: 'Most shapes are sharp-edged boxes.',
      suggest: 'Swap sharp boxes for rounded "rbox", "cyl", "lathe", or "capsule" forms.',
    });
  } else if (richness < QUALITY_TARGETS.richnessGenerator) {
    issues.push({
      code: 'LOW_RICHNESS',
      severity: 'warning',
      path: 'materials',
      message: `Only ${richness} distinct colour shades after tint jitter (target >= ${QUALITY_TARGETS.richnessGenerator} generator, >= ${QUALITY_TARGETS.richnessWorld} world).`,
      suggest: 'Add tint variation across repeated parts or secondary accent/trim materials.',
    });
  }

  // 2. Palette harmony (14%)
  const hexes = matDefs.map((m) => m.color);
  const hueFamilies = countHueFamilies(hexes, 28, 0.16);
  let highSatCount = 0;
  let minL = 1;
  let maxL = 0;
  for (const m of matDefs) {
    const [, s, l] = hexToHsl(m.color);
    if (s > 0.85 && !m.emissive) highSatCount += 1;
    if (l < minL) minL = l;
    if (l > maxL) maxL = l;
  }
  const valueSpan = Math.max(0, maxL - minL);
  let palette = 88;
  if (hueFamilies > 5) palette -= (hueFamilies - 5) * 10;
  else if (hueFamilies === 4) palette -= 4;
  if (highSatCount > 2) palette -= (highSatCount - 2) * 12;
  if (valueSpan < 0.22 && matCount > 1) palette -= 22;
  if (matCount <= 1) palette -= 42;
  else if (matCount === 2) palette -= 26;
  if (def.palette) palette += 7;
  if (matCount >= 6 && valueSpan >= 0.35 && hueFamilies <= 5) palette += 3;

  if (hueFamilies > 5) {
    issues.push({
      code: 'PALETTE_BUSY',
      severity: 'warning',
      path: 'materials',
      message: `${hueFamilies} distinct hue families detected across materials.`,
      suggest: 'Assign one of the 12 built-in palettes and tag materials with palette roles.',
    });
  }
  if (valueSpan < 0.22 && matCount > 1) {
    issues.push({
      code: 'LOW_CONTRAST',
      severity: 'warning',
      path: 'materials',
      message: 'Materials share nearly the same lightness, reducing visual separation.',
      suggest: 'Add lighter trim/highlight colors and darker plinth/ground contrast.',
    });
  }

  // 3. Proportions (15%)
  let proportion = 96;
  const tagChecks = new Map<string, number>();
  for (const p of pieces) {
    if (!p.tag) continue;
    const rule = PROPORTION_TABLE[p.tag];
    if (!rule) continue;
    const b = pieceWorldBounds(p);
    if (tagChecks.has(p.tag)) continue;
    let bad = false;
    if (rule.height && (b.h < rule.height[0] || b.h > rule.height[1])) {
      bad = true;
      issues.push({
        code: `PROPORTION_${p.tag}`,
        severity: 'warning',
        path: `nodes[tag=${p.tag}]`,
        message: `${rule.label} height ${b.h.toFixed(2)}m is outside human range [${rule.height[0]}, ${rule.height[1]}]m.`,
        suggest: `Adjust ${p.tag} height into ${rule.height[0]}–${rule.height[1]}m.`,
      });
    }
    if (!bad && rule.width && Math.max(b.w, b.d) < rule.width[0]) {
      bad = true;
      issues.push({
        code: `PROPORTION_${p.tag}`,
        severity: 'warning',
        path: `nodes[tag=${p.tag}]`,
        message: `${rule.label} width ${Math.max(b.w, b.d).toFixed(2)}m is narrower than [${rule.width[0]}, ${rule.width[1]}]m.`,
        suggest: `Widen ${p.tag} to ${rule.width[0]}–${rule.width[1]}m.`,
      });
    }
    if (bad) {
      proportion -= 18;
      tagChecks.set(p.tag, 1);
    } else {
      tagChecks.set(p.tag, 0);
    }
  }
  if (tagChecks.size === 0) proportion = 88;

  // 4. Clutter & grounding contact (10%)
  let clutter = Math.min(55, smallDetails * 5.2) + Math.min(35, mediumProps * 4.5) + Math.min(10, smallUnder25 * 1.4);
  if (nonGroundCount >= 3 && smallDetails + mediumProps < 2) {
    clutter = Math.min(clutter, 28);
    issues.push({
      code: 'LOW_CLUTTER',
      severity: 'warning',
      path: 'nodes',
      message: 'Few small/medium grounding props or trim details.',
      suggest: 'Add shrubs, pebbles, cushions, cups, frames, or steps near contact edges.',
    });
  }

  // 5. Composition (15%)
  const spanX = Math.max(1, def.bounds.x[1] - def.bounds.x[0]);
  const spanZ = Math.max(1, def.bounds.z[1] - def.bounds.z[0]);
  const area = spanX * spanZ;
  const density = nonGroundCount / Math.max(12, area);
  let composition = 58;
  if (density >= 0.28) composition += 20;
  else if (density >= 0.14) composition += 12;
  else if (density < 0.035 && area >= 80) {
    composition -= 28;
    issues.push({
      code: 'BARE_AREA',
      severity: 'warning',
      path: 'bounds',
      message: `Only ${nonGroundCount} pieces fill a ${Math.round(area)} m² world.`,
      suggest: 'Tighten bounds or add background structures, trees, fences, or scatter props.',
    });
  }
  if (nonGroundCount <= 6 && smallDetails === 0) composition -= 18;
  if (maxTopY >= 1.2) composition += 7;
  if (def.anchors.length >= 4) composition += 8;
  else if (def.anchors.length >= 2) composition += 3;
  if (def.stillCams && def.stillCams.length >= 3) composition += 7;
  if (expanded.backdrops.length > 0 || expanded.waters.length > 0) composition += 4;
  if (expanded.warnings.some((w) => w.code === 'ANCHOR_BLOCKED')) composition -= 15;

  // 6. Lighting (10%)
  let lighting = 60;
  if (def.lighting) lighting += 20;
  if (def.lighting?.weather) lighting += 8;
  const hasNight = def.hours.includes('night');
  const hasEmissive = matDefs.some((m) => m.emissive && ((m.emissive.intensity ?? 0) > 0 || (m.emissive.night ?? 0) > 0));
  if (expanded.lights.length > 0 || hasEmissive) lighting += 12;
  else if (hasNight) {
    lighting -= 22;
    issues.push({
      code: 'DARK_NIGHT',
      severity: 'warning',
      path: 'lighting',
      message: 'World supports night hour but has no lamps or emissive windows.',
      suggest: 'Add a lampPost, room pendant, or emissive window glass.',
    });
  }

  // 7. Perf (5%)
  const pieceFrac = expanded.stats.pieces / WORLD_LIMITS.maxPieces;
  const triFrac = expanded.stats.triangles / WORLD_LIMITS.maxTriangles;
  const drawFrac = expanded.stats.draws / WORLD_LIMITS.maxDraws;
  const matFrac = expanded.stats.materials / WORLD_LIMITS.maxMaterials;
  let perf = 100;
  if (pieceFrac > 0.75) perf -= (pieceFrac - 0.75) * 80;
  if (triFrac > 0.75) perf -= (triFrac - 0.75) * 80;
  if (drawFrac > 0.7) perf -= (drawFrac - 0.7) * 90;
  if (matFrac > 0.85) perf -= (matFrac - 0.85) * 60;
  if (pieceFrac > 1 || triFrac > 1 || drawFrac > 1) {
    issues.push({
      code: 'PERF_HEAVY',
      severity: 'warning',
      path: 'nodes',
      message: `World approaches mobile limits (${expanded.stats.pieces} pcs, ${expanded.stats.triangles} tris, ${expanded.stats.draws} draws).`,
      suggest: 'Reduce scatter counts, reuse flat shading classes, or simplify distant parts.',
    });
  }

  const parts: QualityParts = {
    detail: clamp100(detail),
    palette: clamp100(palette),
    proportion: clamp100(proportion),
    clutter: clamp100(clutter),
    composition: clamp100(composition),
    lighting: clamp100(lighting),
    perf: clamp100(perf),
  };

  const score = clamp100(
    parts.detail * 0.3 +
      parts.palette * 0.14 +
      parts.proportion * 0.14 +
      parts.clutter * 0.12 +
      parts.composition * 0.15 +
      parts.lighting * 0.1 +
      parts.perf * 0.05
  );

  const grade: 'A' | 'B' | 'C' | 'D' =
    score >= 85 ? 'A' : score >= 70 ? 'B' : score >= 50 ? 'C' : 'D';

  if (score < 50) {
    issues.unshift({
      code: 'LOW_QUALITY',
      severity: 'warning',
      path: '(root)',
      message: `Overall quality score is low (${score}/100, grade ${grade}).`,
      suggest: 'Use rich generators, balanced palettes, varied rounded forms, and grounding details.',
    });
  }

  return {
    score,
    grade,
    parts,
    metrics: {
      richness,
      smallDetailRatio: Math.round(smallDetailRatio * 1000) / 1000,
    },
    issues,
  };
}
