import { getProp } from '../../props';
import { matFromTRS, matIdentity, matMul, transformPoint } from '../expand';
import { resolvePalette } from '../palettes';
import { hashSeedString, worldRand } from '../rand';
import {
  MAT_ID_RE,
  WORLD_HEX_RE,
  WORLD_LIMITS,
  type AnchorDef,
  type GroupNode,
  type MaterialDef,
  type Palette,
  type PrimNode,
  type PropNode,
  type RefNode,
  type V3,
  type WorldDef,
  type WorldIssue,
  type WorldNode,
  type WorldPrimShape,
  type WorldRecipe,
} from '../types';
import { getGenerator } from './registry';
import type { GenCtx, GeneratorDef, ParamSpec } from './types';

export interface ResolveRefsResult {
  world: WorldDef;
  fixed: WorldIssue[];
  issues: WorldIssue[];
}

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

function sanitizeParams(
  gen: GeneratorDef,
  rawParams: Record<string, unknown> | undefined,
  basePath: string,
  fixed: WorldIssue[]
): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  const input = rawParams ?? {};

  for (const [key, spec] of Object.entries(gen.params) as [string, ParamSpec][]) {
    const val = input[key];
    if (val === undefined) {
      out[key] = gen.defaults[key] ?? spec.default;
      continue;
    }
    switch (spec.type) {
      case 'number': {
        if (typeof val !== 'number' || !Number.isFinite(val)) {
          out[key] = spec.default;
          fixed.push({
            code: 'GEN_PARAMS_FIX',
            severity: 'fix',
            path: `${basePath}.params.${key}`,
            message: `Replaced invalid number param "${key}" on generator "${gen.id}" with default ${spec.default}.`,
          });
        } else {
          let n = clamp(val, spec.min, spec.max);
          if (spec.int) n = Math.round(n);
          if (Math.abs(n - val) > 1e-6) {
            fixed.push({
              code: 'GEN_PARAMS_FIX',
              severity: 'fix',
              path: `${basePath}.params.${key}`,
              message: `Clamped param "${key}" on generator "${gen.id}" from ${val} to ${n}.`,
            });
          }
          out[key] = n;
        }
        break;
      }
      case 'enum': {
        if (typeof val !== 'string' || !spec.options.includes(val)) {
          out[key] = spec.default;
          fixed.push({
            code: 'GEN_PARAMS_FIX',
            severity: 'fix',
            path: `${basePath}.params.${key}`,
            message: `Replaced invalid enum param "${key}" on generator "${gen.id}" with "${spec.default}".`,
          });
        } else {
          out[key] = val;
        }
        break;
      }
      case 'boolean': {
        if (typeof val !== 'boolean') {
          out[key] = spec.default;
          fixed.push({
            code: 'GEN_PARAMS_FIX',
            severity: 'fix',
            path: `${basePath}.params.${key}`,
            message: `Replaced invalid boolean param "${key}" on generator "${gen.id}" with ${spec.default}.`,
          });
        } else {
          out[key] = val;
        }
        break;
      }
      case 'color': {
        if (typeof val !== 'string' || !WORLD_HEX_RE.test(val)) {
          out[key] = spec.default;
          fixed.push({
            code: 'GEN_PARAMS_FIX',
            severity: 'fix',
            path: `${basePath}.params.${key}`,
            message: `Replaced invalid color param "${key}" on generator "${gen.id}" with "${spec.default}".`,
          });
        } else {
          out[key] = val;
        }
        break;
      }
      case 'text': {
        if (typeof val !== 'string') {
          out[key] = spec.default;
          fixed.push({
            code: 'GEN_PARAMS_FIX',
            severity: 'fix',
            path: `${basePath}.params.${key}`,
            message: `Replaced invalid text param "${key}" on generator "${gen.id}" with default.`,
          });
        } else {
          const trimmed = val.slice(0, spec.max);
          if (trimmed.length !== val.length) {
            fixed.push({
              code: 'GEN_PARAMS_FIX',
              severity: 'fix',
              path: `${basePath}.params.${key}`,
              message: `Truncated text param "${key}" on generator "${gen.id}" to ${spec.max} chars.`,
            });
          }
          out[key] = trimmed;
        }
        break;
      }
    }
  }

  return out;
}

function canonicalMatSignature(m: MaterialDef): string {
  return JSON.stringify({
    c: m.color?.toLowerCase(),
    c2: m.color2?.toLowerCase(),
    p: m.pattern ?? 'none',
    s: m.scale,
    r: m.rough,
    o: m.opacity,
    em: m.emissive ? [m.emissive.color.toLowerCase(), m.emissive.intensity, m.emissive.night] : undefined,
    sw: m.sway ? [m.sway.amp, m.sway.speed] : undefined,
    rl: m.role,
    pr: m.preset,
    sd: m.seed,
  });
}

function remapNodeMaterials(node: WorldNode, mapFn: (matId: string) => string): WorldNode {
  switch (node.t) {
    case 'prim':
      return { ...node, mat: mapFn(node.mat) };
    case 'extrude':
      return {
        ...node,
        mat: mapFn(node.mat),
        capMat: node.capMat ? mapFn(node.capMat) : undefined,
      };
    case 'sweep':
      return { ...node, mat: mapFn(node.mat) };
    case 'terrain':
      return { ...node, mat: mapFn(node.mat) };
    case 'wall':
      return {
        ...node,
        mat: mapFn(node.mat),
        trimMat: node.trimMat ? mapFn(node.trimMat) : undefined,
      };
    case 'roof':
      return {
        ...node,
        mat: mapFn(node.mat),
        ridgeMat: node.ridgeMat ? mapFn(node.ridgeMat) : undefined,
      };
    case 'stairs':
      return { ...node, mat: mapFn(node.mat) };
    case 'group':
      return { ...node, children: node.children.map((ch) => remapNodeMaterials(ch, mapFn)) };
    case 'array':
      return { ...node, child: remapNodeMaterials(node.child, mapFn) };
    case 'scatter':
      return { ...node, child: remapNodeMaterials(node.child, mapFn) };
    case 'ref':
      return node.mat ? { ...node, mat: mapFn(node.mat) } : node;
    default:
      return node;
  }
}

function makeShortMatId(existing: Record<string, MaterialDef>, seedIdx: number, preferred?: string): string {
  if (preferred && MAT_ID_RE.test(preferred) && !(preferred in existing)) {
    return preferred;
  }
  let n = seedIdx;
  while (n < 10_000) {
    const candidate = `m${n.toString(36)}`;
    if (!(candidate in existing)) return candidate;
    n += 1;
  }
  return `mf${n.toString(36)}`;
}

/**
 * Resolves all `ref` (generator) and `prop` (static prop) nodes into plain WorldNodes,
 * deduplicating materials, stamping `generatorVersions` and `recipes`, and optionally merging anchors.
 */
export function resolveRefs(rawWorld: WorldDef): ResolveRefsResult {
  const world: WorldDef = JSON.parse(JSON.stringify(rawWorld)) as WorldDef;
  const fixed: WorldIssue[] = [];
  const issues: WorldIssue[] = [];

  const matSigToId = new Map<string, string>();
  let matCounter = 0;
  for (const [id, m] of Object.entries(world.materials)) {
    matSigToId.set(canonicalMatSignature(m), id);
  }

  const registerOrReuseMat = (m: MaterialDef, preferred?: string): string => {
    const sig = canonicalMatSignature(m);
    const hit = matSigToId.get(sig);
    if (hit) return hit;

    const isPat = (m.pattern ?? 'none') !== 'none';
    const keys = Object.keys(world.materials);
    const patCount = isPat
      ? keys.filter((k) => (world.materials[k].pattern ?? 'none') !== 'none').length
      : 0;

    // When a composed multi-generator world hits maxMaterials or maxPatterned,
    // reuse an existing matching material (preferring same role & pattern) instead of overflowing.
    if (isPat && patCount >= WORLD_LIMITS.maxPatterned) {
      const samePat = keys.filter((k) => (world.materials[k].pattern ?? 'none') === m.pattern);
      const pool = samePat.length > 0 ? samePat : keys.filter((k) => (world.materials[k].pattern ?? 'none') !== 'none');
      const roleHit = pool.find((k) => m.role && world.materials[k].role === m.role);
      if (roleHit) return roleHit;
      if (pool.length > 0) return pool[0];
    }

    if (keys.length >= WORLD_LIMITS.maxMaterials) {
      const rolePool = m.role ? keys.filter((k) => world.materials[k].role === m.role) : [];
      const patPool = rolePool.length > 0 ? rolePool : keys.filter((k) => (world.materials[k].pattern ?? 'none') === (m.pattern ?? 'none'));
      const pool = patPool.length > 0 ? patPool : keys;
      if (pool.length > 0) return pool[0];
    }

    const id = makeShortMatId(world.materials, matCounter++, preferred);
    world.materials[id] = { ...m };
    matSigToId.set(sig, id);
    return id;
  };

  const genVersions: Record<string, number> = { ...(world.generatorVersions ?? {}) };
  const recipes: Record<string, WorldRecipe> = { ...(world.recipes ?? {}) };
  const genCounts = new Map<string, number>();
  const existingAnchorIds = new Set(world.anchors.map((a) => a.id));
  let totalRefs = 0;

  const worldPalette: Palette = resolvePalette(world.palette);

  const expandPropNode = (node: PropNode, path: string): GroupNode | null => {
    const prop = getProp(node.prop);
    if (!prop) {
      fixed.push({
        code: 'UNKNOWN_PROP',
        severity: 'fix',
        path,
        message: `Dropped unknown static prop "${node.prop}".`,
      });
      return null;
    }

    // Scale prop parts so prop sits at y=0 and matches approximate real height (~0.5..1.8m based on prop.height D units)
    const parts: WorldNode[] = [];
    let minY = Infinity;
    for (const part of prop.parts) {
      const sy = part.size[1];
      const py = part.pos[1];
      const half = part.shape === 'ball' ? sy : part.shape === 'capsule' ? sy * 0.5 + part.size[0] : sy * 0.5;
      if (py - half < minY) minY = py - half;
    }
    const yOffset = Number.isFinite(minY) ? -minY : 0;

    for (let i = 0; i < prop.parts.length; i++) {
      const part = prop.parts[i];
      const rough = part.sheen !== undefined ? clamp(0.88 - part.sheen * 0.55, 0.25, 0.95) : 0.72;
      const matDef: MaterialDef = {
        color: part.color,
        pattern: 'none',
        rough,
      };
      if (part.shade2) matDef.color2 = part.shade2;
      const matId = registerOrReuseMat(matDef);

      const sz: V3 = [
        Math.max(0.02, part.size[0]),
        Math.max(0.005, part.size[1]),
        Math.max(0.02, part.size[2]),
      ];
      const prim: PrimNode = {
        t: 'prim',
        shape: part.shape as WorldPrimShape,
        size: sz,
        pos: [part.pos[0], part.pos[1] + yOffset, part.pos[2]],
        mat: matId,
        cast: true,
        receive: true,
        ink: part.ink ?? true,
        solid: i === 0,
      };
      if (part.rot) prim.rot = [part.rot[0], part.rot[1], part.rot[2]];
      if (part.round !== undefined) prim.round = Math.max(0.002, Math.min(1, part.round));
      if (part.profile) prim.profile = part.profile.map(([r, y]) => [r, y]);
      if (part.shade2) prim.color2Mix = 0.65;
      parts.push(prim);
    }

    const g: GroupNode = {
      t: 'group',
      id: node.id ?? `prop:${node.prop}`,
      pos: node.pos,
      rot: node.rot,
      scale: node.scale,
      tint: node.tint,
      tag: node.tag,
      children: parts,
    };
    return g;
  };

  const resolveList = (
    nodes: WorldNode[],
    basePath: string,
    depth: number,
    parentM: number[]
  ): WorldNode[] => {
    const out: WorldNode[] = [];

    nodes.forEach((node, idx) => {
      const path = `${basePath}[${idx}]`;

      if (node.t === 'prop') {
        const g = expandPropNode(node, path);
        if (g) out.push(g);
        return;
      }

      if (node.t === 'ref') {
        const r = node as RefNode;
        const genId = r.generator ?? r.gen ?? '';
        const gen = getGenerator(genId);
        if (!gen) {
          issues.push({
            code: 'GENERATOR_UNAVAILABLE',
            severity: 'warning',
            path,
            message: `Generator "${genId || '?'}" is not registered.`,
          });
          return;
        }
        if (totalRefs >= WORLD_LIMITS.maxRefs) {
          fixed.push({
            code: 'OVER_BUDGET',
            severity: 'fix',
            path,
            message: `Dropped ref "${genId}" beyond maxRefs (${WORLD_LIMITS.maxRefs}).`,
          });
          return;
        }
        if (depth >= WORLD_LIMITS.maxRefDepth) {
          fixed.push({
            code: 'OVER_BUDGET',
            severity: 'fix',
            path,
            message: `Stopped expanding nested ref "${genId}" at maxRefDepth (${WORLD_LIMITS.maxRefDepth}).`,
          });
          return;
        }

        totalRefs += 1;
        const genIdx = genCounts.get(genId) ?? 0;
        genCounts.set(genId, genIdx + 1);
        const groupId = r.id && r.id.startsWith('gen:') ? r.id : `gen:${genId}:${genIdx}`;

        const refSeed =
          typeof r.seed === 'number' && Number.isFinite(r.seed)
            ? Math.floor(r.seed)
            : hashSeedString(`${world.id}:${groupId}`);
        const refPalette = r.palette ? resolvePalette(r.palette) : worldPalette;
        const cleanParams = sanitizeParams(gen, r.params, path, fixed);

        const localMats: Record<string, MaterialDef> = {};
        const localToWorldMat = new Map<string, string>();
        let callIdx = 0;
        const ctx: GenCtx = {
          seed: refSeed,
          palette: refPalette,
          rand: (i, k = 0) => worldRand(refSeed, i, k),
          mat: (localId, def) => {
            localMats[localId] = def;
            return localId;
          },
          call: (childGenId, childParams, opts) => {
            const ci = callIdx++;
            const rawSeed =
              opts?.seed !== undefined
                ? Math.abs(Math.floor(opts.seed)) % 999999
                : Math.abs(hashSeedString(`${refSeed}:${groupId}:${ci}:${childGenId}`)) % 999999;
            const node: RefNode = {
              t: 'ref',
              generator: childGenId,
              seed: rawSeed,
            };
            if (childParams) node.params = childParams;
            if (opts?.palette !== undefined) node.palette = opts.palette;
            if (opts?.pos) node.pos = [...opts.pos];
            if (opts?.rot) node.rot = [...opts.rot];
            if (opts?.scale !== undefined) node.scale = opts.scale;
            if (opts?.anchors !== undefined) node.anchors = opts.anchors;
            if (opts?.tint !== undefined) node.tint = opts.tint;
            if (opts?.tag) node.tag = opts.tag;
            return node;
          },
        };

        const genOut = gen.generate(cleanParams, ctx);
        const allMats = { ...localMats, ...genOut.materials };
        for (const [lid, mdef] of Object.entries(allMats)) {
          const wid = registerOrReuseMat(mdef, lid);
          localToWorldMat.set(lid, wid);
        }

        const remapped = genOut.nodes.map((ch) =>
          remapNodeMaterials(ch, (m) => localToWorldMat.get(m) ?? registerOrReuseMat({ color: '#9aa0a6', pattern: 'none' }))
        );

        const localM = matFromTRS(r.pos ?? [0, 0, 0], r.rot ?? [0, 0, 0], r.scale ?? 1);
        const nextM = matMul(parentM, localM);

        // Recursively expand any nested refs or props produced by this generator.
        const resolvedChildren = resolveList(remapped, `${path}.ref`, depth + 1, nextM);

        // Record version & recipe for patch `setGenParam`
        genVersions[genId] = gen.version;
        recipes[groupId] = {
          generator: genId,
          params: cleanParams,
          seed: refSeed,
          palette: r.palette,
          pos: r.pos ? [...r.pos] : undefined,
          rot: r.rot ? [...r.rot] : undefined,
          scale: r.scale,
          anchors: r.anchors,
        };

        if (r.anchors && genOut.anchors) {
          for (const a of genOut.anchors) {
            if (world.anchors.length >= WORLD_LIMITS.maxAnchors) break;
            const wp = transformPoint(nextM, a.pos);
            let aid = a.id.replace(/[^a-zA-Z0-9_]/g, '').slice(0, 20) || 'a';
            if (!/^[a-zA-Z]/.test(aid)) aid = `a${aid}`.slice(0, 20);
            let suffix = 0;
            let uniqueId = aid;
            while (existingAnchorIds.has(uniqueId)) {
              suffix += 1;
              uniqueId = `${aid.slice(0, 18)}${suffix}`;
            }
            existingAnchorIds.add(uniqueId);
            const nextAnchor: AnchorDef = {
              id: uniqueId,
              label: a.label.slice(0, 36),
              pos: [
                Math.round(wp[0] * 1000) / 1000,
                Math.round(wp[1] * 1000) / 1000,
                Math.round(wp[2] * 1000) / 1000,
              ],
            };
            if (a.face !== undefined) {
              nextAnchor.face = a.face + (r.rot?.[1] ?? 0);
            }
            world.anchors.push(nextAnchor);
          }
        }

        const g: GroupNode = {
          t: 'group',
          id: groupId,
          children: resolvedChildren,
        };
        if (r.pos) g.pos = [...r.pos];
        if (r.rot) g.rot = [...r.rot];
        if (r.scale !== undefined) g.scale = r.scale;
        if (r.tint !== undefined) g.tint = r.tint;
        if (r.tag) g.tag = r.tag;
        out.push(g);
        return;
      }

      if (node.t === 'group') {
        const nextM = matMul(parentM, matFromTRS(node.pos ?? [0, 0, 0], node.rot ?? [0, 0, 0], node.scale ?? 1));
        out.push({
          ...node,
          children: resolveList(node.children, `${path}.children`, depth, nextM),
        });
        return;
      }

      if (node.t === 'array') {
        const nextM = matMul(parentM, matFromTRS(node.pos ?? [0, 0, 0], node.rot ?? [0, 0, 0], node.scale ?? 1));
        const res = resolveList([node.child], `${path}.child`, depth, nextM);
        if (res.length > 0) out.push({ ...node, child: res[0] });
        return;
      }

      if (node.t === 'scatter') {
        const nextM = matMul(parentM, matFromTRS(node.pos ?? [0, 0, 0], node.rot ?? [0, 0, 0], 1));
        const res = resolveList([node.child], `${path}.child`, depth, nextM);
        if (res.length > 0) out.push({ ...node, child: res[0] });
        return;
      }

      out.push(node);
    });

    return out;
  };

  world.nodes = resolveList(world.nodes, 'nodes', 0, matIdentity());
  // Prune any materials created solely by generator expansion that ended up unused.
  const authoredMatIds = new Set(Object.keys(rawWorld.materials));
  const usedMatIds = new Set<string>();
  const collectUsed = (list: readonly WorldNode[]): void => {
    for (const n of list) {
      if ('mat' in n && typeof n.mat === 'string') usedMatIds.add(n.mat);
      if (n.t === 'extrude' && n.capMat) usedMatIds.add(n.capMat);
      if (n.t === 'wall' && n.trimMat) usedMatIds.add(n.trimMat);
      if (n.t === 'roof' && n.ridgeMat) usedMatIds.add(n.ridgeMat);
      if (n.t === 'group') collectUsed(n.children);
      else if (n.t === 'array' || n.t === 'scatter') collectUsed([n.child]);
    }
  };
  collectUsed(world.nodes);
  for (const id of Object.keys(world.materials)) {
    if (!authoredMatIds.has(id) && !usedMatIds.has(id)) {
      delete world.materials[id];
    }
  }
  if (Object.keys(genVersions).length > 0) world.generatorVersions = genVersions;
  if (Object.keys(recipes).length > 0) world.recipes = recipes;

  return { world, fixed, issues };
}
