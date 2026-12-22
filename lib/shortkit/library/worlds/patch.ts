import { z } from 'zod';
import { checkWorld } from './check';
import { resolveRefs } from './generators';
import { recolorWithPalette } from './materialPresets';
import {
  AnchorDefSchema,
  MAT_ID_RE,
  MaterialDefSchema,
  PaletteSchema,
  WORLD_HEX_RE,
  WORLD_LIGHTING_BASES,
  WORLD_LIMITS,
  WORLD_WEATHERS,
  WorldNodeLooseSchema,
  type V3,
  type WorldDef,
  type WorldIssue,
  type WorldNode,
  type WorldStats,
} from './types';

const V2Tuple = z.tuple([z.number().finite(), z.number().finite()]);
const V3Tuple = z.tuple([z.number().finite(), z.number().finite(), z.number().finite()]);

const LightOverridePartialSchema = z
  .object({
    fog: z.tuple([z.number().finite().min(1).max(200), z.number().finite().min(2).max(400)]).optional(),
    fogColor: z.string().regex(WORLD_HEX_RE).optional(),
    sun: V3Tuple.optional(),
    sunStrength: z.number().finite().min(0).max(5).optional(),
    sunColor: z.string().regex(WORLD_HEX_RE).optional(),
    skyFill: z.number().finite().min(0).max(5).optional(),
    paintedTop: z.string().regex(WORLD_HEX_RE).optional(),
    paintedHor: z.string().regex(WORLD_HEX_RE).optional(),
  })
  .strict();

export const PatchOpSchema = z.discriminatedUnion('op', [
  z
    .object({
      op: z.literal('setPalette'),
      palette: z.union([z.string().min(1).max(32), PaletteSchema]),
    })
    .strict(),
  z
    .object({
      op: z.literal('setMaterial'),
      id: z.string().regex(MAT_ID_RE),
      def: MaterialDefSchema.partial(),
    })
    .strict(),
  z
    .object({
      op: z.literal('replaceMaterial'),
      from: z.string().regex(MAT_ID_RE),
      to: z.string().regex(MAT_ID_RE),
    })
    .strict(),
  z
    .object({
      op: z.literal('setLighting'),
      lighting: z
        .object({
          base: z.enum(WORLD_LIGHTING_BASES).optional(),
          weather: z.enum(WORLD_WEATHERS).optional(),
          overrides: z
            .object({
              afternoon: LightOverridePartialSchema.optional(),
              night: LightOverridePartialSchema.optional(),
              dawn: LightOverridePartialSchema.optional(),
            })
            .strict()
            .optional(),
        })
        .strict(),
    })
    .strict(),
  z
    .object({
      op: z.literal('setBounds'),
      bounds: z.object({ x: V2Tuple, z: V2Tuple }).strict(),
    })
    .strict(),
  z
    .object({
      op: z.literal('addNode'),
      node: WorldNodeLooseSchema,
      parentId: z.string().min(1).max(48).optional(),
    })
    .strict(),
  z
    .object({
      op: z.literal('removeNode'),
      id: z.string().min(1).max(48),
    })
    .strict(),
  z
    .object({
      op: z.literal('moveNode'),
      id: z.string().min(1).max(48),
      pos: V3Tuple.optional(),
      rot: V3Tuple.optional(),
      scale: z.number().finite().min(0.05).max(20).optional(),
    })
    .strict(),
  z
    .object({
      op: z.literal('setGenParam'),
      id: z.string().min(1).max(48),
      key: z.string().min(1).max(32),
      value: z.unknown(),
    })
    .strict(),
  z
    .object({
      op: z.literal('addAnchor'),
      anchor: AnchorDefSchema,
    })
    .strict(),
  z
    .object({
      op: z.literal('removeAnchor'),
      id: z.string().min(1).max(24),
    })
    .strict(),
  z
    .object({
      op: z.literal('moveAnchor'),
      id: z.string().min(1).max(24),
      pos: V3Tuple,
      face: z.number().finite().min(-Math.PI * 2).max(Math.PI * 2).optional(),
    })
    .strict(),
]);

export type PatchOp = z.infer<typeof PatchOpSchema>;

export interface ApplyPatchResult {
  ok: boolean;
  world?: WorldDef;
  applied: number;
  skipped: number;
  issues: WorldIssue[];
  fixed: WorldIssue[];
  stats: WorldStats;
}

function replaceMaterialInNodes(nodes: WorldNode[], from: string, to: string): void {
  for (const n of nodes) {
    if ('mat' in n && n.mat === from) n.mat = to;
    if (n.t === 'extrude' && n.capMat === from) n.capMat = to;
    if (n.t === 'wall' && n.trimMat === from) n.trimMat = to;
    if (n.t === 'roof' && n.ridgeMat === from) n.ridgeMat = to;
    if (n.t === 'group') replaceMaterialInNodes(n.children, from, to);
    else if (n.t === 'array' || n.t === 'scatter') replaceMaterialInNodes([n.child], from, to);
  }
}

function findNodeById(nodes: WorldNode[], id: string): WorldNode | null {
  for (const n of nodes) {
    if (n.id === id) return n;
    if (n.t === 'group') {
      const hit = findNodeById(n.children, id);
      if (hit) return hit;
    } else if (n.t === 'array' || n.t === 'scatter') {
      const hit = findNodeById([n.child], id);
      if (hit) return hit;
    }
  }
  return null;
}

function removeNodeById(nodes: WorldNode[], id: string): boolean {
  const idx = nodes.findIndex((n) => n.id === id);
  if (idx >= 0) {
    nodes.splice(idx, 1);
    return true;
  }
  for (const n of nodes) {
    if (n.t === 'group' && removeNodeById(n.children, id)) return true;
  }
  return false;
}

function replaceNodeById(nodes: WorldNode[], id: string, replacement: WorldNode): boolean {
  const idx = nodes.findIndex((n) => n.id === id);
  if (idx >= 0) {
    nodes[idx] = replacement;
    return true;
  }
  for (const n of nodes) {
    if (n.t === 'group' && replaceNodeById(n.children, id, replacement)) return true;
  }
  return false;
}

/**
 * Applies up to 40 JSON patch ops cleanly without throwing.
 * Invalid ops are skipped with issues; final result is validated/repaired by `checkWorld`.
 */
export function applyWorldPatch(baseWorld: WorldDef, rawOps: unknown): ApplyPatchResult {
  const issues: WorldIssue[] = [];
  let applied = 0;
  let skipped = 0;

  let world: WorldDef;
  try {
    world = JSON.parse(JSON.stringify(baseWorld)) as WorldDef;
  } catch {
    return {
      ok: false,
      applied: 0,
      skipped: 1,
      issues: [{ code: 'PATCH_BAD_WORLD', severity: 'error', path: '(root)', message: 'Base world could not be cloned.' }],
      fixed: [],
      stats: { pieces: 0, triangles: 0, materials: 0, lights: 0, draws: 0 },
    };
  }

  if (!Array.isArray(rawOps)) {
    return {
      ok: false,
      world,
      applied: 0,
      skipped: 1,
      issues: [{ code: 'PATCH_NOT_ARRAY', severity: 'error', path: 'ops', message: 'Patch ops must be an array.' }],
      fixed: [],
      stats: { pieces: 0, triangles: 0, materials: 0, lights: 0, draws: 0 },
    };
  }

  const list = rawOps.slice(0, WORLD_LIMITS.maxPatchOps);
  if (rawOps.length > WORLD_LIMITS.maxPatchOps) {
    skipped += rawOps.length - WORLD_LIMITS.maxPatchOps;
    issues.push({
      code: 'PATCH_LIMIT',
      severity: 'warning',
      path: 'ops',
      message: `Truncated patch list to maxPatchOps (${WORLD_LIMITS.maxPatchOps}).`,
    });
  }

  list.forEach((rawOp, idx) => {
    const parsed = PatchOpSchema.safeParse(rawOp);
    if (!parsed.success) {
      skipped += 1;
      issues.push({
        code: 'PATCH_OP_INVALID',
        severity: 'warning',
        path: `ops[${idx}]`,
        message: parsed.error.issues[0]?.message ?? 'Invalid patch operation.',
      });
      return;
    }

    const op = parsed.data;
    switch (op.op) {
      case 'setPalette': {
        world = recolorWithPalette(world, op.palette);
        applied += 1;
        break;
      }
      case 'setMaterial': {
        const cur = world.materials[op.id];
        if (cur) {
          world.materials[op.id] = { ...cur, ...op.def };
        } else {
          world.materials[op.id] = {
            color: op.def.color ?? '#9aa0a6',
            ...op.def,
          };
        }
        applied += 1;
        break;
      }
      case 'replaceMaterial': {
        if (!world.materials[op.to]) {
          skipped += 1;
          issues.push({
            code: 'PATCH_MISSING_TARGET',
            severity: 'warning',
            path: `ops[${idx}]`,
            message: `Target material "${op.to}" does not exist.`,
          });
          return;
        }
        replaceMaterialInNodes(world.nodes, op.from, op.to);
        applied += 1;
        break;
      }
      case 'setLighting': {
        const base = op.lighting.base ?? world.lighting?.base ?? 'day';
        world.lighting = {
          ...world.lighting,
          base,
          ...(op.lighting.weather !== undefined ? { weather: op.lighting.weather } : {}),
          ...(op.lighting.overrides ? { overrides: { ...world.lighting?.overrides, ...op.lighting.overrides } } : {}),
        };
        applied += 1;
        break;
      }
      case 'setBounds': {
        world.bounds = {
          x: [Math.min(op.bounds.x[0], op.bounds.x[1]), Math.max(op.bounds.x[0], op.bounds.x[1])],
          z: [Math.min(op.bounds.z[0], op.bounds.z[1]), Math.max(op.bounds.z[0], op.bounds.z[1])],
        };
        applied += 1;
        break;
      }
      case 'addNode': {
        const node = JSON.parse(JSON.stringify(op.node)) as WorldNode;
        if (op.parentId) {
          const parent = findNodeById(world.nodes, op.parentId);
          if (parent && parent.t === 'group') {
            parent.children.push(node);
            applied += 1;
          } else {
            skipped += 1;
            issues.push({
              code: 'PATCH_MISSING_TARGET',
              severity: 'warning',
              path: `ops[${idx}]`,
              message: `Parent group "${op.parentId}" not found.`,
            });
          }
        } else {
          world.nodes.push(node);
          applied += 1;
        }
        break;
      }
      case 'removeNode': {
        if (removeNodeById(world.nodes, op.id)) applied += 1;
        else {
          skipped += 1;
          issues.push({
            code: 'PATCH_MISSING_TARGET',
            severity: 'warning',
            path: `ops[${idx}]`,
            message: `Node "${op.id}" not found.`,
          });
        }
        break;
      }
      case 'moveNode': {
        const node = findNodeById(world.nodes, op.id);
        if (!node) {
          skipped += 1;
          issues.push({
            code: 'PATCH_MISSING_TARGET',
            severity: 'warning',
            path: `ops[${idx}]`,
            message: `Node "${op.id}" not found.`,
          });
          return;
        }
        if (op.pos) node.pos = [...op.pos] as V3;
        if (op.rot) node.rot = [...op.rot] as V3;
        if (op.scale !== undefined && node.t !== 'scatter') node.scale = op.scale;
        applied += 1;
        break;
      }
      case 'setGenParam': {
        const recipe = world.recipes?.[op.id];
        if (!recipe) {
          skipped += 1;
          issues.push({
            code: 'PATCH_MISSING_RECIPE',
            severity: 'warning',
            path: `ops[${idx}]`,
            message: `No generator recipe stored for group "${op.id}".`,
          });
          return;
        }
        const nextRecipe = {
          ...recipe,
          params: { ...(recipe.params ?? {}), [op.key]: op.value },
        };
        const tempWorld: WorldDef = {
          ...world,
          nodes: [
            {
              t: 'ref',
              id: op.id,
              generator: nextRecipe.generator,
              params: nextRecipe.params,
              seed: nextRecipe.seed,
              palette: nextRecipe.palette,
              pos: nextRecipe.pos,
              rot: nextRecipe.rot,
              scale: nextRecipe.scale,
              anchors: false,
            },
          ],
          recipes: {},
        };
        const res = resolveRefs(tempWorld);
        if (res.world.nodes.length === 0) {
          skipped += 1;
          issues.push(...res.issues);
          return;
        }
        const replaced = replaceNodeById(world.nodes, op.id, res.world.nodes[0]!);
        if (!replaced) {
          skipped += 1;
          issues.push({
            code: 'PATCH_MISSING_TARGET',
            severity: 'warning',
            path: `ops[${idx}]`,
            message: `Group node "${op.id}" not found in world.`,
          });
          return;
        }
        world.materials = res.world.materials;
        world.recipes = { ...(world.recipes ?? {}), [op.id]: nextRecipe };
        applied += 1;
        break;
      }
      case 'addAnchor': {
        const exists = world.anchors.findIndex((a) => a.id === op.anchor.id);
        if (exists >= 0) world.anchors[exists] = { ...op.anchor };
        else if (world.anchors.length < WORLD_LIMITS.maxAnchors) world.anchors.push({ ...op.anchor });
        else {
          skipped += 1;
          issues.push({
            code: 'OVER_BUDGET',
            severity: 'warning',
            path: `ops[${idx}]`,
            message: `Cannot add anchor beyond maxAnchors (${WORLD_LIMITS.maxAnchors}).`,
          });
          return;
        }
        applied += 1;
        break;
      }
      case 'removeAnchor': {
        const idxA = world.anchors.findIndex((a) => a.id === op.id);
        if (idxA >= 0) {
          world.anchors.splice(idxA, 1);
          applied += 1;
        } else {
          skipped += 1;
          issues.push({
            code: 'PATCH_MISSING_TARGET',
            severity: 'warning',
            path: `ops[${idx}]`,
            message: `Anchor "${op.id}" not found.`,
          });
        }
        break;
      }
      case 'moveAnchor': {
        const anchor = world.anchors.find((a) => a.id === op.id);
        if (!anchor) {
          skipped += 1;
          issues.push({
            code: 'PATCH_MISSING_TARGET',
            severity: 'warning',
            path: `ops[${idx}]`,
            message: `Anchor "${op.id}" not found.`,
          });
          return;
        }
        anchor.pos = [...op.pos] as V3;
        if (op.face !== undefined) anchor.face = op.face;
        applied += 1;
        break;
      }
    }
  });

  const checked = checkWorld(world);
  return {
    ok: checked.ok,
    world: checked.world,
    applied,
    skipped,
    issues: [...issues, ...checked.issues],
    fixed: checked.fixed,
    stats: checked.stats,
  };
}
