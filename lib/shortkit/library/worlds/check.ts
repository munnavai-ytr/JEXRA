import { hexColorDist } from './color';
import {
  expandWorld,
  isSimplePolygon,
  matFromTRS,
  matIdentity,
  matMul,
  sampleTerrainHeight,
  shadingClassKey,
  transformBoxToAABB,
  wallPieces,
  type AABB,
} from './expand';
import { ensureBuiltinGenerators, resolveRefs } from './generators';
import { recolorWithPalette, resolveMaterialPresets } from './materialPresets';
import {
  WORLD_LIMITS,
  WorldDefLooseSchema,
  WorldDefSchema,
  formatWorldZodPath,
  type ArrayNode,
  type ScatterNode,
  type TerrainNode,
  type V3,
  type WallNode,
  type WallOpeningDef,
  type WorldDef,
  type WorldIssue,
  type WorldNode,
  type WorldStats,
} from './types';

export interface CheckWorldResult {
  ok: boolean;
  world?: WorldDef;
  issues: WorldIssue[];
  fixed: WorldIssue[];
  stats: WorldStats;
}

const EMPTY_STATS: WorldStats = {
  pieces: 0,
  triangles: 0,
  materials: 0,
  lights: 0,
  draws: 0,
};

const FALLBACK_MAT_DEF = {
  color: '#9aa0a6',
  pattern: 'noise' as const,
  scale: 2,
  rough: 0.85,
  seed: 1,
};

function cloneWorld(w: WorldDef): WorldDef {
  return JSON.parse(JSON.stringify(w)) as WorldDef;
}

function round3(n: number): number {
  return Math.round(n * 1000) / 1000;
}

function primVolume(node: WorldNode): number {
  if (node.t !== 'prim') return Infinity;
  return node.size[0] * node.size[1] * node.size[2];
}

function collectUsedMats(nodes: readonly WorldNode[], out = new Set<string>()): Set<string> {
  for (const n of nodes) {
    if ('mat' in n && typeof n.mat === 'string') out.add(n.mat);
    if (n.t === 'extrude' && n.capMat) out.add(n.capMat);
    if (n.t === 'wall' && n.trimMat) out.add(n.trimMat);
    if (n.t === 'roof' && n.ridgeMat) out.add(n.ridgeMat);
    if (n.t === 'group') collectUsedMats(n.children, out);
    else if (n.t === 'array' || n.t === 'scatter') collectUsedMats([n.child], out);
  }
  return out;
}

function countMatUsage(nodes: readonly WorldNode[], counts = new Map<string, number>()): Map<string, number> {
  const bump = (id?: string) => {
    if (!id) return;
    counts.set(id, (counts.get(id) ?? 0) + 1);
  };
  for (const n of nodes) {
    if ('mat' in n && typeof n.mat === 'string') bump(n.mat);
    if (n.t === 'extrude') bump(n.capMat);
    if (n.t === 'wall') bump(n.trimMat);
    if (n.t === 'roof') bump(n.ridgeMat);
    if (n.t === 'group') countMatUsage(n.children, counts);
    else if (n.t === 'array' || n.t === 'scatter') countMatUsage([n.child], counts);
  }
  return counts;
}

function replaceMatRefInNodes(nodes: WorldNode[], fromId: string, toId: string): void {
  for (const n of nodes) {
    if ('mat' in n && n.mat === fromId) n.mat = toId;
    if (n.t === 'extrude' && n.capMat === fromId) n.capMat = toId;
    if (n.t === 'wall' && n.trimMat === fromId) n.trimMat = toId;
    if (n.t === 'roof' && n.ridgeMat === fromId) n.ridgeMat = toId;
    if (n.t === 'group') replaceMatRefInNodes(n.children, fromId, toId);
    else if (n.t === 'array' || n.t === 'scatter') replaceMatRefInNodes([n.child], fromId, toId);
  }
}

function estimateNodeWorldYRange(node: WorldNode, parentM: number[]): [number, number] | null {
  const worldM = matMul(
    parentM,
    matFromTRS(node.pos ?? [0, 0, 0], node.rot ?? [0, 0, 0], node.t === 'scatter' ? 1 : (node.scale ?? 1))
  );

  const boxRange = (minY: number, maxY: number, r = 0): [number, number] => {
    const aabb = transformBoxToAABB(worldM, [-r, minY, -r], [r, maxY, r]);
    return [aabb.min[1], aabb.max[1]];
  };

  switch (node.t) {
    case 'prim': {
      if (node.shape === 'plane') return boxRange(-0.02, 0.02);
      if (node.shape === 'ball') return boxRange(-node.size[1], node.size[1]);
      if (node.shape === 'capsule') {
        const h = node.size[1] * 0.5 + node.size[0];
        return boxRange(-h, h);
      }
      if (node.shape === 'torus') {
        const h = node.size[0] + node.size[1];
        return boxRange(-h, h);
      }
      if (node.shape === 'lathe') {
        const pts = node.profile ?? [[0, 0], [0.5, 1]];
        let y0 = pts[0][1];
        let y1 = pts[pts.length - 1][1];
        for (const [, py] of pts) {
          if (py < y0) y0 = py;
          if (py > y1) y1 = py;
        }
        return boxRange(y0 * node.size[1], y1 * node.size[1]);
      }
      return boxRange(-node.size[1] * 0.5, node.size[1] * 0.5);
    }
    case 'wall':
      return boxRange(0, node.height);
    case 'extrude':
      return boxRange(0, node.height);
    case 'roof':
      return boxRange(node.baseY, node.baseY + node.rise);
    case 'stairs':
      return boxRange(0, node.steps * node.rise);
    case 'terrain':
      return boxRange(0, node.amp);
    case 'sweep': {
      let minY = Infinity;
      let maxY = -Infinity;
      for (const pt of node.path) {
        const r = boxRange(pt[1] - node.size[1] * 0.5, pt[1] + node.size[1] * 0.5);
        if (r[0] < minY) minY = r[0];
        if (r[1] > maxY) maxY = r[1];
      }
      return Number.isFinite(minY) ? [minY, maxY] : null;
    }
    case 'light': {
      const p = transformBoxToAABB(worldM, node.pos, node.pos);
      return [p.min[1], p.max[1]];
    }
    case 'array':
    case 'scatter':
      return estimateNodeWorldYRange(node.child, worldM);
    case 'group': {
      if (node.children.length === 0) return null;
      let lo = Infinity;
      let hi = -Infinity;
      for (const ch of node.children) {
        const r = estimateNodeWorldYRange(ch, worldM);
        if (!r) continue;
        if (r[0] < lo) lo = r[0];
        if (r[1] > hi) hi = r[1];
      }
      return Number.isFinite(lo) ? [lo, hi] : null;
    }
    case 'water':
    case 'backdrop':
    case 'prop':
    case 'ref':
      return null;
  }
}

function collectTerrains(
  nodes: readonly WorldNode[],
  out: TerrainNode[] = []
): TerrainNode[] {
  for (const n of nodes) {
    if (n.t === 'terrain') out.push(n);
    else if (n.t === 'group') collectTerrains(n.children, out);
    else if (n.t === 'array' || n.t === 'scatter') collectTerrains([n.child], out);
  }
  return out;
}

function pointBlockedBySolids(
  x: number,
  y: number,
  z: number,
  solids: readonly AABB[]
): boolean {
  // Actor capsule check: radius 0.22 m around torso height [y + 0.15, y + 1.35]
  const rad = 0.22;
  const yLo = y + 0.15;
  const yHi = y + 1.35;
  for (const s of solids) {
    if (
      x + rad > s.min[0] &&
      x - rad < s.max[0] &&
      z + rad > s.min[2] &&
      z - rad < s.max[2] &&
      yHi > s.min[1] &&
      yLo < s.max[1]
    ) {
      return true;
    }
  }
  return false;
}

function dropSmallestPrim(nodes: WorldNode[]): boolean {
  let bestIdx = -1;
  let bestVol = Infinity;
  nodes.forEach((n, idx) => {
    if (n.t === 'prim' && n.shape !== 'plane') {
      const v = primVolume(n);
      if (v < bestVol) {
        bestVol = v;
        bestIdx = idx;
      }
    }
  });
  if (bestIdx >= 0) {
    nodes.splice(bestIdx, 1);
    return true;
  }
  for (const n of nodes) {
    if (n.t === 'group' && dropSmallestPrim(n.children)) {
      return true;
    }
  }
  return false;
}

export function checkWorld(raw: unknown): CheckWorldResult {
  const pre = WorldDefLooseSchema.safeParse(raw);
  if (!pre.success) {
    return {
      ok: false,
      issues: pre.error.issues.map((zi) => ({
        code: 'SCHEMA_INVALID',
        severity: 'error',
        path: formatWorldZodPath(zi.path),
        message: zi.message,
      })),
      fixed: [],
      stats: { ...EMPTY_STATS },
    };
  }

  ensureBuiltinGenerators();
  let world = cloneWorld(pre.data as WorldDef);
  const fixed: WorldIssue[] = [];
  const issues: WorldIssue[] = [];

  // 0a. Resolve material presets + palette role recoloring on authored materials first
  world = resolveMaterialPresets(world);
  if (world.palette) {
    world = recolorWithPalette(world);
  }

  // 0b. Resolve generator `ref` and static `prop` nodes (generators read ctx.palette
  // and may intentionally apply seeded varyHex within palette roles without being clobbered)
  const hasRefOrProp = (nodes: readonly WorldNode[]): boolean =>
    nodes.some(
      (n) =>
        n.t === 'ref' ||
        n.t === 'prop' ||
        (n.t === 'group' && hasRefOrProp(n.children)) ||
        ((n.t === 'array' || n.t === 'scatter') && hasRefOrProp([n.child]))
    );
  if (hasRefOrProp(world.nodes)) {
    const resolved = resolveRefs(world);
    world = resolved.world;
    fixed.push(...resolved.fixed);
    issues.push(...resolved.issues);
  }

  // 1. Material fallback repair
  const matKeys = new Set(Object.keys(world.materials));
  let fallbackId: string | null = null;
  const getOrCreateFallbackMat = (): string => {
    if (fallbackId) return fallbackId;
    if (!matKeys.has('matFallback') && matKeys.size < WORLD_LIMITS.maxMaterials) {
      world.materials.matFallback = { ...FALLBACK_MAT_DEF };
      matKeys.add('matFallback');
      fallbackId = 'matFallback';
      return fallbackId;
    }
    const usedBefore = collectUsedMats(world.nodes);
    for (const k of matKeys) {
      if (!usedBefore.has(k)) {
        world.materials[k] = { ...FALLBACK_MAT_DEF };
        fallbackId = k;
        return fallbackId;
      }
    }
    fallbackId = Object.keys(world.materials)[0]!;
    return fallbackId;
  };

  const fixMaterials = (nodes: WorldNode[], basePath: string) => {
    nodes.forEach((n, idx) => {
      const p = `${basePath}[${idx}]`;
      if ('mat' in n && typeof n.mat === 'string' && !matKeys.has(n.mat)) {
        const missing = n.mat;
        n.mat = getOrCreateFallbackMat();
        fixed.push({
          code: 'MAT_FALLBACK',
          severity: 'fix',
          path: `${p}.mat`,
          message: `Replaced undefined material "${missing}" with "${n.mat}".`,
        });
      }
      if (n.t === 'extrude' && n.capMat && !matKeys.has(n.capMat)) {
        const missing = n.capMat;
        n.capMat = getOrCreateFallbackMat();
        fixed.push({
          code: 'MAT_FALLBACK',
          severity: 'fix',
          path: `${p}.capMat`,
          message: `Replaced undefined capMat "${missing}" with "${n.capMat}".`,
        });
      }
      if (n.t === 'wall' && n.trimMat && !matKeys.has(n.trimMat)) {
        const missing = n.trimMat;
        n.trimMat = getOrCreateFallbackMat();
        fixed.push({
          code: 'MAT_FALLBACK',
          severity: 'fix',
          path: `${p}.trimMat`,
          message: `Replaced undefined trimMat "${missing}" with "${n.trimMat}".`,
        });
      }
      if (n.t === 'roof' && n.ridgeMat && !matKeys.has(n.ridgeMat)) {
        const missing = n.ridgeMat;
        n.ridgeMat = getOrCreateFallbackMat();
        fixed.push({
          code: 'MAT_FALLBACK',
          severity: 'fix',
          path: `${p}.ridgeMat`,
          message: `Replaced undefined ridgeMat "${missing}" with "${n.ridgeMat}".`,
        });
      }
      if (n.t === 'group') fixMaterials(n.children, `${p}.children`);
      else if (n.t === 'array' || n.t === 'scatter') fixMaterials([n.child], `${p}.child`);
    });
  };
  fixMaterials(world.nodes, 'nodes');

  // 2. Sanitize nodes: BAD_Y, BAD_POLYGON, OPENING_FIX, hard clamp scatter/array/terrain caps
  let waterSeen = 0;
  let backdropSeen = 0;
  const sanitizeNodes = (
    nodes: WorldNode[],
    parentM: number[],
    basePath: string
  ): WorldNode[] => {
    const out: WorldNode[] = [];
    nodes.forEach((node, idx) => {
      const path = `${basePath}[${idx}]`;

      if (node.t === 'extrude' && !isSimplePolygon(node.outline)) {
        fixed.push({
          code: 'BAD_POLYGON',
          severity: 'fix',
          path: `${path}.outline`,
          message: 'Dropped extrude node with non-simple or degenerate polygon.',
        });
        return;
      }

      const yRange = estimateNodeWorldYRange(node, parentM);
      if (yRange && (yRange[1] < WORLD_LIMITS.minY || yRange[0] > WORLD_LIMITS.maxY)) {
        fixed.push({
          code: 'BAD_Y',
          severity: 'fix',
          path,
          message: `Dropped node outside valid vertical range [${WORLD_LIMITS.minY}, ${WORLD_LIMITS.maxY}] m.`,
        });
        return;
      }

      if (node.t === 'water') {
        if (waterSeen >= WORLD_LIMITS.maxWater) {
          fixed.push({
            code: 'OVER_BUDGET',
            severity: 'fix',
            path,
            message: `Dropped extra water node beyond limit of ${WORLD_LIMITS.maxWater}.`,
          });
          return;
        }
        waterSeen += 1;
        node.rect.size = [
          Math.max(0.5, Math.min(80, node.rect.size[0])),
          Math.max(0.5, Math.min(80, node.rect.size[1])),
        ];
        if (node.waveAmp !== undefined) {
          node.waveAmp = Math.max(0, Math.min(0.25, node.waveAmp));
        }
        if (node.waveSpeed !== undefined) {
          node.waveSpeed = Math.max(0.3, Math.min(3, node.waveSpeed));
        }
        if (node.opacity !== undefined) {
          node.opacity = Math.max(0.25, Math.min(1, node.opacity));
        }
        out.push(node);
        return;
      }

      if (node.t === 'backdrop') {
        if (backdropSeen >= WORLD_LIMITS.maxBackdrop) {
          fixed.push({
            code: 'OVER_BUDGET',
            severity: 'fix',
            path,
            message: `Dropped extra backdrop node beyond limit of ${WORLD_LIMITS.maxBackdrop}.`,
          });
          return;
        }
        backdropSeen += 1;
        node.radius = Math.max(10, Math.min(120, node.radius));
        node.height = Math.max(1, Math.min(50, node.height));
        out.push(node);
        return;
      }

      if (node.t === 'wall' && node.openings && node.openings.length > 0) {
        const wNode: WallNode = node;
        const origCount = wNode.openings?.length ?? 0;
        if (origCount > WORLD_LIMITS.maxWallOpenings) {
          wNode.openings = wNode.openings!.slice(0, WORLD_LIMITS.maxWallOpenings);
        }
        const wp = wallPieces(wNode);
        if (wp.hadFix || origCount > WORLD_LIMITS.maxWallOpenings) {
          wNode.openings = wp.openings.map((op): WallOpeningDef => {
            const base: WallOpeningDef = {
              kind: op.kind,
              at: round3(op.at),
              width: round3(op.width),
              height: round3(op.height),
            };
            if (op.kind === 'window') base.sill = round3(op.sill);
            return base;
          });
          fixed.push({
            code: 'OPENING_FIX',
            severity: 'fix',
            path: `${path}.openings`,
            message: 'Clamped/dropped overlapping or out-of-wall openings.',
          });
        }
      }

      if (node.t === 'scatter' && node.count > WORLD_LIMITS.maxScatterCount) {
        node.count = WORLD_LIMITS.maxScatterCount;
        fixed.push({
          code: 'OVER_BUDGET',
          severity: 'fix',
          path: `${path}.count`,
          message: `Clamped scatter count to ${WORLD_LIMITS.maxScatterCount}.`,
        });
      }
      if (node.t === 'terrain' && node.res > WORLD_LIMITS.maxTerrainRes) {
        node.res = WORLD_LIMITS.maxTerrainRes;
        fixed.push({
          code: 'OVER_BUDGET',
          severity: 'fix',
          path: `${path}.res`,
          message: `Clamped terrain resolution to ${WORLD_LIMITS.maxTerrainRes}.`,
        });
      }
      if (node.t === 'array') {
        const total = Array.isArray(node.count)
          ? node.count[0] * node.count[1]
          : node.count;
        if (total > WORLD_LIMITS.maxArrayInstances) {
          if (Array.isArray(node.count)) {
            const ratio = Math.sqrt(WORLD_LIMITS.maxArrayInstances / total);
            node.count = [
              Math.max(1, Math.floor(node.count[0] * ratio)),
              Math.max(1, Math.floor(node.count[1] * ratio)),
            ];
          } else {
            node.count = WORLD_LIMITS.maxArrayInstances;
          }
          fixed.push({
            code: 'OVER_BUDGET',
            severity: 'fix',
            path: `${path}.count`,
            message: `Clamped array instances to <= ${WORLD_LIMITS.maxArrayInstances}.`,
          });
        }
      }

      const worldM = matMul(
        parentM,
        matFromTRS(node.pos ?? [0, 0, 0], node.rot ?? [0, 0, 0], node.t === 'scatter' ? 1 : (node.scale ?? 1))
      );
      if (node.t === 'group') {
        node.children = sanitizeNodes(node.children, worldM, `${path}.children`);
      } else if (node.t === 'array' || node.t === 'scatter') {
        const resChild = sanitizeNodes([node.child], worldM, `${path}.child`);
        if (resChild.length === 0) return;
        node.child = resChild[0];
      }
      out.push(node);
    });
    return out;
  };

  world.nodes = sanitizeNodes(world.nodes, matIdentity(), 'nodes');

  // 2b. Material / patterned / shading-class caps with MAT_MERGED auto-repair
  const usage = countMatUsage(world.nodes);
  // First drop unused materials if over maxMaterials
  if (Object.keys(world.materials).length > WORLD_LIMITS.maxMaterials) {
    for (const k of Object.keys(world.materials)) {
      if (Object.keys(world.materials).length <= WORLD_LIMITS.maxMaterials) break;
      if ((usage.get(k) ?? 0) === 0) {
        delete world.materials[k];
        fixed.push({
          code: 'MAT_MERGED',
          severity: 'fix',
          path: `materials.${k}`,
          message: `Dropped unused material "${k}" to stay within maxMaterials (${WORLD_LIMITS.maxMaterials}).`,
        });
      }
    }
  }
  // If still over maxMaterials, merge nearest-color pair
  while (Object.keys(world.materials).length > WORLD_LIMITS.maxMaterials) {
    const keys = Object.keys(world.materials);
    let bestA = keys[0]!;
    let bestB = keys[1]!;
    let bestDist = Infinity;
    for (let i = 0; i < keys.length; i++) {
      for (let j = i + 1; j < keys.length; j++) {
        const ma = world.materials[keys[i]!]!;
        const mb = world.materials[keys[j]!]!;
        const d = hexColorDist(ma.color, mb.color) + ((ma.pattern ?? 'none') === (mb.pattern ?? 'none') ? 0 : 0.35);
        if (d < bestDist) {
          bestDist = d;
          bestA = keys[i]!;
          bestB = keys[j]!;
        }
      }
    }
    const useA = usage.get(bestA) ?? 0;
    const useB = usage.get(bestB) ?? 0;
    const keep = useA >= useB ? bestA : bestB;
    const drop = keep === bestA ? bestB : bestA;
    replaceMatRefInNodes(world.nodes, drop, keep);
    usage.set(keep, useA + useB);
    usage.delete(drop);
    delete world.materials[drop];
    fixed.push({
      code: 'MAT_MERGED',
      severity: 'fix',
      path: `materials.${drop}`,
      message: `Merged material "${drop}" into nearest match "${keep}" to stay within maxMaterials (${WORLD_LIMITS.maxMaterials}).`,
    });
  }

  // Patterned cap (maxPatterned = 10): drop least-used patterns to 'none'
  const patKeys = Object.keys(world.materials)
    .filter((k) => {
      const pat = world.materials[k]?.pattern;
      return pat !== undefined && pat !== 'none' && (usage.get(k) ?? 0) > 0;
    })
    .sort((a, b) => (usage.get(a) ?? 0) - (usage.get(b) ?? 0));
  while (patKeys.length > WORLD_LIMITS.maxPatterned) {
    const k = patKeys.shift()!;
    world.materials[k] = { ...world.materials[k]!, pattern: 'none' };
    fixed.push({
      code: 'MAT_MERGED',
      severity: 'fix',
      path: `materials.${k}.pattern`,
      message: `Flattened pattern on "${k}" to stay within maxPatterned (${WORLD_LIMITS.maxPatterned}).`,
    });
  }

  // Shading-class cap (maxShadingClasses = 12): snap least-used flat rough/opacity buckets to top class
  const getFlatClassCounts = () => {
    const map = new Map<string, { count: number; matIds: string[]; rough: number; opacity: number }>();
    for (const [id, m] of Object.entries(world.materials)) {
      if ((m.pattern ?? 'none') !== 'none') continue;
      const u = usage.get(id) ?? 0;
      if (u <= 0) continue;
      const key = shadingClassKey(id, m, true, true, true, false);
      const entry = map.get(key) ?? { count: 0, matIds: [], rough: Math.round((m.rough ?? 0.78) * 4) / 4, opacity: 1 };
      entry.count += u;
      entry.matIds.push(id);
      map.set(key, entry);
    }
    return map;
  };
  let scGuard = 0;
  while (scGuard < 24) {
    scGuard += 1;
    const classes = getFlatClassCounts();
    if (classes.size <= WORLD_LIMITS.maxShadingClasses) break;
    const sorted = [...classes.entries()].sort((a, b) => b[1].count - a[1].count);
    const target = sorted[0]![1];
    const least = sorted[sorted.length - 1]![1];
    const matId = least.matIds[0]!;
    world.materials[matId] = {
      ...world.materials[matId]!,
      rough: target.rough,
      opacity: undefined,
    };
    fixed.push({
      code: 'MAT_MERGED',
      severity: 'fix',
      path: `materials.${matId}`,
      message: `Snapped shading class of "${matId}" to reduce draw calls within maxShadingClasses (${WORLD_LIMITS.maxShadingClasses}).`,
    });
  }

  // 3. Budget thinning if expanded world exceeds WORLD_LIMITS
  const collectThinTargets = (
    nodes: WorldNode[],
    scatters: ScatterNode[] = [],
    arrays: ArrayNode[] = [],
    terrains: TerrainNode[] = []
  ) => {
    for (const n of nodes) {
      if (n.t === 'scatter') scatters.push(n);
      if (n.t === 'array') arrays.push(n);
      if (n.t === 'terrain') terrains.push(n);
      if (n.t === 'group') collectThinTargets(n.children, scatters, arrays, terrains);
      else if (n.t === 'array' || n.t === 'scatter') {
        collectThinTargets([n.child], scatters, arrays, terrains);
      }
    }
    return { scatters, arrays, terrains };
  };

  let expanded = expandWorld(world);
  let budgetPasses = 0;
  let recordedOverBudget = false;

  while (
    (expanded.stats.pieces > WORLD_LIMITS.maxPieces ||
      expanded.stats.triangles > WORLD_LIMITS.maxTriangles ||
      expanded.stats.draws > WORLD_LIMITS.maxDraws) &&
    budgetPasses < 16
  ) {
    budgetPasses += 1;
    let changed = false;
    const { scatters, arrays, terrains } = collectThinTargets(world.nodes);

    for (const sc of scatters) {
      if (sc.count > 1) {
        sc.count = Math.max(1, Math.floor(sc.count * 0.65));
        changed = true;
      }
    }
    for (const ar of arrays) {
      if (Array.isArray(ar.count)) {
        if (ar.count[0] > 1 || ar.count[1] > 1) {
          ar.count = [
            Math.max(1, Math.floor(ar.count[0] * 0.7)),
            Math.max(1, Math.floor(ar.count[1] * 0.7)),
          ];
          changed = true;
        }
      } else if (ar.count > 1) {
        ar.count = Math.max(1, Math.floor(ar.count * 0.65));
        changed = true;
      }
    }
    if (expanded.stats.triangles > WORLD_LIMITS.maxTriangles) {
      for (const tr of terrains) {
        if (tr.res > 6) {
          tr.res = Math.max(4, Math.floor(tr.res * 0.7));
          changed = true;
        }
      }
    }

    if (!changed) {
      if (!dropSmallestPrim(world.nodes)) {
        break;
      }
    }

    if (!recordedOverBudget) {
      recordedOverBudget = true;
      fixed.push({
        code: 'OVER_BUDGET',
        severity: 'fix',
        path: 'nodes',
        message: 'Thinned procedural scatter/array/terrain/prim counts to stay inside phone budgets.',
      });
    }
    expanded = expandWorld(world);
  }

  // 4. Anchors: clamp to bounds, snap to terrain if applicable, nudge out of solids
  const minX = world.bounds.x[0] + 0.3;
  const maxX = world.bounds.x[1] - 0.3;
  const minZ = world.bounds.z[0] + 0.3;
  const maxZ = world.bounds.z[1] - 0.3;
  const terrains = collectTerrains(world.nodes);

  const terrainYAt = (x: number, z: number): number | null => {
    if (terrains.length === 0) return null;
    for (const tr of terrains) {
      const lx = x - (tr.pos?.[0] ?? 0);
      const lz = z - (tr.pos?.[2] ?? 0);
      if (Math.abs(lx) <= tr.size[0] * 0.5 && Math.abs(lz) <= tr.size[1] * 0.5) {
        return (tr.pos?.[1] ?? 0) + sampleTerrainHeight(tr, lx, lz);
      }
    }
    return null;
  };

  for (let i = 0; i < world.anchors.length; i += 1) {
    const a = world.anchors[i];
    const cx = Math.max(minX, Math.min(maxX, a.pos[0]));
    const cz = Math.max(minZ, Math.min(maxZ, a.pos[2]));
    if (Math.abs(cx - a.pos[0]) > 1e-4 || Math.abs(cz - a.pos[2]) > 1e-4) {
      a.pos[0] = round3(cx);
      a.pos[2] = round3(cz);
      fixed.push({
        code: 'ANCHOR_CLAMP',
        severity: 'fix',
        path: `anchors[${i}].pos`,
        message: `Clamped anchor "${a.id}" inside world bounds.`,
      });
    }

    const ty = terrainYAt(a.pos[0], a.pos[2]);
    if (ty !== null && Math.abs(a.pos[1] - ty) > 0.02) {
      const onSolidPlatform = expanded.solids.some(
        (s) =>
          a.pos[0] >= s.min[0] - 0.1 &&
          a.pos[0] <= s.max[0] + 0.1 &&
          a.pos[2] >= s.min[2] - 0.1 &&
          a.pos[2] <= s.max[2] + 0.1 &&
          Math.abs(a.pos[1] - s.max[1]) <= 0.15
      );
      if (!onSolidPlatform) {
        a.pos[1] = round3(ty);
        fixed.push({
          code: 'ANCHOR_TERRAIN_SNAP',
          severity: 'fix',
          path: `anchors[${i}].pos[1]`,
          message: `Snapped anchor "${a.id}" vertically to terrain surface.`,
        });
      }
    }

    if (pointBlockedBySolids(a.pos[0], a.pos[1], a.pos[2], expanded.solids)) {
      let foundSpot: V3 | null = null;
      const dirs: [number, number][] = [
        [1, 0],
        [-1, 0],
        [0, 1],
        [0, -1],
        [0.7071, 0.7071],
        [-0.7071, 0.7071],
        [0.7071, -0.7071],
        [-0.7071, -0.7071],
      ];

      outer: for (let r = 0.25; r <= 3.001; r += 0.25) {
        for (const [dx, dz] of dirs) {
          const nx = round3(a.pos[0] + dx * r);
          const nz = round3(a.pos[2] + dz * r);
          if (nx < minX || nx > maxX || nz < minZ || nz > maxZ) continue;
          const nty = terrainYAt(nx, nz);
          const ny = nty !== null ? round3(nty) : a.pos[1];
          if (!pointBlockedBySolids(nx, ny, nz, expanded.solids)) {
            foundSpot = [nx, ny, nz];
            break outer;
          }
        }
      }

      if (!foundSpot) {
        let bestDist = Infinity;
        for (let gx = minX; gx <= maxX; gx += 0.5) {
          for (let gz = minZ; gz <= maxZ; gz += 0.5) {
            const gty = terrainYAt(gx, gz);
            const gy = gty !== null ? round3(gty) : a.pos[1];
            if (!pointBlockedBySolids(gx, gy, gz, expanded.solids)) {
              const d = Math.hypot(gx - a.pos[0], gz - a.pos[2]);
              if (d < bestDist) {
                bestDist = d;
                foundSpot = [round3(gx), gy, round3(gz)];
              }
            }
          }
        }
      }

      if (foundSpot) {
        a.pos = foundSpot;
        fixed.push({
          code: 'ANCHOR_UNBLOCKED',
          severity: 'fix',
          path: `anchors[${i}].pos`,
          message: `Moved anchor "${a.id}" clear of solid geometry.`,
        });
      } else {
        issues.push({
          code: 'ANCHOR_BLOCKED',
          severity: 'error',
          path: `anchors[${i}].pos`,
          message: `Anchor "${a.id}" is trapped inside solid geometry with no free floor space in bounds.`,
        });
      }
    }
  }

  // 5. Warnings (unused materials, close anchors, expander warnings)
  const finalUsedMats = collectUsedMats(world.nodes);
  for (const key of Object.keys(world.materials)) {
    if (!finalUsedMats.has(key)) {
      issues.push({
        code: 'UNUSED_MATERIAL',
        severity: 'warning',
        path: `materials.${key}`,
        message: `Material "${key}" is unused.`,
      });
    }
  }

  for (let i = 0; i < world.anchors.length; i += 1) {
    for (let j = i + 1; j < world.anchors.length; j += 1) {
      const dist = Math.hypot(
        world.anchors[i].pos[0] - world.anchors[j].pos[0],
        world.anchors[i].pos[2] - world.anchors[j].pos[2]
      );
      if (dist < 0.8) {
        issues.push({
          code: 'ANCHORS_TOO_CLOSE',
          severity: 'warning',
          path: `anchors[${j}]`,
          message: `Anchors "${world.anchors[i].id}" and "${world.anchors[j].id}" are ${dist.toFixed(2)} m apart (< 0.8 m).`,
        });
      }
    }
  }

  for (const w of expanded.warnings) {
    issues.push(w);
  }

  // 6. Final strict validation
  const strictCheck = WorldDefSchema.safeParse(world);
  if (!strictCheck.success) {
    for (const zi of strictCheck.error.issues) {
      issues.push({
        code: 'SCHEMA_INVALID',
        severity: 'error',
        path: formatWorldZodPath(zi.path),
        message: zi.message,
      });
    }
  }

  const hasError = issues.some((i) => i.severity === 'error');
  return {
    ok: !hasError && strictCheck.success,
    world: !hasError && strictCheck.success ? strictCheck.data : undefined,
    issues,
    fixed,
    stats: expanded.stats,
  };
}
