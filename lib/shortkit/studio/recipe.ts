import { z } from 'zod';
import { checkWorld } from '../library/worlds/check';
import { expandWorld, type AABB } from '../library/worlds/expand';
import { resolveRefs } from '../library/worlds/generators';
import { recolorWithPalette } from '../library/worlds/materialPresets';
import { getPalette, resolvePalette } from '../library/worlds/palettes';
import { applyWorldPatch, PatchOpSchema, type PatchOp } from '../library/worlds/patch';
import { scoreWorld, type QualityReport } from '../library/worlds/quality';
import { getTemplate } from '../library/worlds/templates';
import {
  AnchorDefSchema,
  MAT_ID_RE,
  MaterialDefSchema,
  PaletteSchema,
  StillCamDefSchema,
  WORLD_DEF_VERSION,
  WORLD_HEX_RE,
  WORLD_HOURS,
  WORLD_LIGHTING_BASES,
  WORLD_LIMITS,
  WORLD_PLACE_KEY_RE,
  WORLD_WEATHERS,
  WorldNodeLooseSchema,
  type AnchorDef,
  type MaterialDef,
  type Palette,
  type StillCamDef,
  type V3,
  type WorldDef,
  type WorldHour,
  type WorldIssue,
  type WorldMeta,
  type WorldNode,
} from '../library/worlds/types';
import { STUDIO_LIMITS } from './host';

const finiteNum = (min: number, max: number) => z.number().finite().min(min).max(max);
const V2Schema = z.tuple([finiteNum(-200, 200), finiteNum(-200, 200)]);
const V3Schema = z.tuple([finiteNum(-200, 200), finiteNum(-200, 200), finiteNum(-200, 200)]);
const HexSchema = z.string().regex(WORLD_HEX_RE);

const LightOverrideSchema = z
  .object({
    fog: z.tuple([finiteNum(0, 2000), finiteNum(1, 5000)]).optional(),
    fogColor: HexSchema.optional(),
    sun: V3Schema.optional(),
    sunStrength: finiteNum(0, 12).optional(),
    sunColor: HexSchema.optional(),
    skyFill: finiteNum(0, 6).optional(),
    paintedTop: HexSchema.optional(),
    paintedHor: HexSchema.optional(),
  })
  .strict();

function countRefNodes(nodes: readonly WorldNode[]): number {
  let count = 0;
  for (const n of nodes) {
    if (n.t === 'ref') count += 1;
    else if (n.t === 'group') count += countRefNodes(n.children);
    else if (n.t === 'array' || n.t === 'scatter') count += countRefNodes([n.child]);
  }
  return count;
}

function countRawNodes(nodes: readonly WorldNode[]): number {
  let count = 0;
  for (const n of nodes) {
    count += 1;
    if (n.t === 'group') count += countRawNodes(n.children);
    else if (n.t === 'array' || n.t === 'scatter') count += countRawNodes([n.child]);
  }
  return count;
}

export const StudioWorldRecipeSchema = z
  .object({
    mode: z.enum(['customise', 'compose']),
    base: z.string().regex(/^[a-z][a-z0-9_-]{1,39}$/).optional(),
    name: z.string().trim().min(1).max(40),
    blurb: z.string().trim().min(1).max(160),
    tags: z.array(z.string().trim().min(1).max(24)).min(1).max(8),
    hours: z.array(z.enum(WORLD_HOURS)).min(1).max(3),
    bounds: z
      .object({
        x: V2Schema,
        z: V2Schema,
      })
      .strict()
      .optional(),
    palette: z.union([z.string().min(1).max(40), PaletteSchema]).optional(),
    lighting: z
      .object({
        base: z.enum(WORLD_LIGHTING_BASES),
        weather: z.enum(WORLD_WEATHERS).optional(),
        overrides: z
          .object({
            afternoon: LightOverrideSchema.optional(),
            night: LightOverrideSchema.optional(),
            dawn: LightOverrideSchema.optional(),
          })
          .strict()
          .optional(),
      })
      .strict()
      .optional(),
    camera: z
      .object({
        box: z
          .object({
            x: V2Schema,
            y: V2Schema,
            z: V2Schema,
          })
          .strict()
          .optional(),
        inside: z.boolean().optional(),
      })
      .strict()
      .optional(),
    materials: z.record(z.string().regex(MAT_ID_RE), MaterialDefSchema).optional(),
    nodes: z.array(WorldNodeLooseSchema).max(STUDIO_LIMITS.maxRecipeNodes).optional(),
    patch: z.array(PatchOpSchema).max(STUDIO_LIMITS.maxRecipePatchOps).optional(),
    anchors: z.array(AnchorDefSchema).max(WORLD_LIMITS.maxAnchors).optional(),
    stillCams: z.array(StillCamDefSchema).max(WORLD_LIMITS.maxStillCams).optional(),
  })
  .strict()
  .superRefine((rec, ctx) => {
    if (rec.mode === 'customise') {
      if (!rec.base) {
        ctx.addIssue({
          code: 'custom',
          path: ['base'],
          message: 'customise mode requires a base template id',
        });
      }
    } else {
      if (!rec.nodes || rec.nodes.length === 0) {
        ctx.addIssue({
          code: 'custom',
          path: ['nodes'],
          message: 'compose mode requires at least 1 node',
        });
      }
      if (!rec.bounds) {
        ctx.addIssue({
          code: 'custom',
          path: ['bounds'],
          message: 'compose mode requires bounds { x: [min,max], z: [min,max] }',
        });
      }
    }

    if (rec.bounds) {
      const sx = rec.bounds.x[1] - rec.bounds.x[0];
      const sz = rec.bounds.z[1] - rec.bounds.z[0];
      if (sx < WORLD_LIMITS.minSpan || sx > WORLD_LIMITS.maxSpan) {
        ctx.addIssue({
          code: 'custom',
          path: ['bounds', 'x'],
          message: `bounds.x span must be ${WORLD_LIMITS.minSpan}..${WORLD_LIMITS.maxSpan} m`,
        });
      }
      if (sz < WORLD_LIMITS.minSpan || sz > WORLD_LIMITS.maxSpan) {
        ctx.addIssue({
          code: 'custom',
          path: ['bounds', 'z'],
          message: `bounds.z span must be ${WORLD_LIMITS.minSpan}..${WORLD_LIMITS.maxSpan} m`,
        });
      }
    }

    if (rec.materials && Object.keys(rec.materials).length > WORLD_LIMITS.maxMaterials) {
      ctx.addIssue({
        code: 'custom',
        path: ['materials'],
        message: `At most ${WORLD_LIMITS.maxMaterials} materials allowed`,
      });
    }

    if (rec.nodes) {
      const refs = countRefNodes(rec.nodes);
      const raw = countRawNodes(rec.nodes);
      if (refs > STUDIO_LIMITS.maxRecipeRefs) {
        ctx.addIssue({
          code: 'custom',
          path: ['nodes'],
          message: `Recipe has ${refs} ref nodes (max ${STUDIO_LIMITS.maxRecipeRefs})`,
        });
      }
      if (raw > STUDIO_LIMITS.maxRecipeNodes) {
        ctx.addIssue({
          code: 'custom',
          path: ['nodes'],
          message: `Recipe has ${raw} raw nodes (max ${STUDIO_LIMITS.maxRecipeNodes})`,
        });
      }
    }

    if (rec.anchors) {
      const seen = new Set<string>();
      rec.anchors.forEach((a, i) => {
        if (seen.has(a.id)) {
          ctx.addIssue({
            code: 'custom',
            path: ['anchors', i, 'id'],
            message: `Duplicate anchor id "${a.id}"`,
          });
        }
        seen.add(a.id);
      });
    }
  });

export type StudioWorldRecipe = z.infer<typeof StudioWorldRecipeSchema>;
export type WorldRecipe = StudioWorldRecipe;

export function hashRecipe(value: unknown): string {
  const str = typeof value === 'string' ? value : JSON.stringify(value) ?? '';
  let h1 = 0x811c9dc5;
  let h2 = 0x01000193;
  for (let i = 0; i < str.length; i++) {
    const c = str.charCodeAt(i);
    h1 ^= c;
    h1 = Math.imul(h1, 0x01000193);
    h2 ^= c + (i & 0xff);
    h2 = Math.imul(h2, 0x85ebca6b);
  }
  const part1 = (h1 >>> 0).toString(36).padStart(6, '0').slice(0, 6);
  const part2 = (h2 >>> 0).toString(36).padStart(6, '0').slice(0, 6);
  return `${part1}${part2}`;
}

export function makeStudioId(prefix: string, seed: string): string {
  const cleanPrefix = prefix.toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 4) || 'ai';
  const start = /^[a-z]/.test(cleanPrefix) ? cleanPrefix : `w${cleanPrefix}`;
  const hash = hashRecipe(seed).slice(0, 12);
  return `${start}_${hash}`.slice(0, 24);
}

export function sanitizePlaceKey(raw?: string): string | undefined {
  if (!raw) return undefined;
  const cleaned = raw
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9_-]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 40);
  return WORLD_PLACE_KEY_RE.test(cleaned) ? cleaned : undefined;
}

function hasGroundLikeNode(nodes: readonly WorldNode[]): boolean {
  for (const n of nodes) {
    if (n.t === 'terrain') return true;
    if (n.t === 'prim' && n.shape === 'plane' && n.size[0] >= 4 && n.size[2] >= 4 && (n.pos?.[1] ?? 0) <= 0.15) {
      return true;
    }
    if (n.t === 'prim' && n.shape === 'box' && n.size[0] >= 4 && n.size[2] >= 4 && n.size[1] <= 0.4 && (n.pos?.[1] ?? 0) <= 0.1) {
      return true;
    }
    if (n.t === 'ref') {
      const g = n.gen ?? n.generator;
      if (g === 'room' || g === 'landscape' || g === 'beach' || g === 'forest' || g === 'plaza' || g === 'parkingLot' || g === 'rooftop') {
        return true;
      }
    }
    if (n.t === 'group' && hasGroundLikeNode(n.children)) return true;
  }
  return false;
}

function uniqueMatId(mats: Record<string, MaterialDef>, base: string): string {
  if (!mats[base]) return base;
  for (let i = 1; i <= 20; i++) {
    const candidate = `${base}${i}`;
    if (!mats[candidate]) return candidate;
  }
  return 'groundBase';
}

export function ensureGround(world: WorldDef): { world: WorldDef; fixed: string[] } {
  if (hasGroundLikeNode(world.nodes)) {
    return { world, fixed: [] };
  }
  const pal = resolvePalette(world.palette);
  const materials = { ...world.materials };
  const matId = uniqueMatId(materials, 'ground');
  const isIndoor = world.lighting?.base === 'indoor' || world.tags.includes('indoor');
  materials[matId] = {
    color: isIndoor ? pal.wood : pal.ground,
    color2: isIndoor ? pal.base2 : pal.ground2,
    pattern: isIndoor ? 'planks' : 'grass',
    scale: isIndoor ? 2.4 : 4,
    rough: 0.9,
  };
  const spanX = Math.max(8, world.bounds.x[1] - world.bounds.x[0] + (isIndoor ? 1 : 12));
  const spanZ = Math.max(8, world.bounds.z[1] - world.bounds.z[0] + (isIndoor ? 1 : 12));
  const cx = (world.bounds.x[0] + world.bounds.x[1]) * 0.5;
  const cz = (world.bounds.z[0] + world.bounds.z[1]) * 0.5;
  const groundNode: WorldNode = {
    t: 'prim',
    id: 'auto_ground',
    shape: 'plane',
    size: [Number(spanX.toFixed(2)), 0.05, Number(spanZ.toFixed(2))],
    pos: [Number(cx.toFixed(2)), -0.025, Number(cz.toFixed(2))],
    mat: matId,
    solid: false,
    cast: false,
    ink: false,
  };
  return {
    world: {
      ...world,
      materials,
      nodes: [groundNode, ...world.nodes],
    },
    fixed: ['Added ground plane matching bounds.'],
  };
}

function hasEmissiveOrNightLight(world: WorldDef): boolean {
  for (const mat of Object.values(world.materials)) {
    if (mat.emissive && (mat.emissive.intensity > 0 || (mat.emissive.night ?? 0) > 0)) {
      return true;
    }
  }
  const visit = (nodes: readonly WorldNode[]): boolean => {
    for (const n of nodes) {
      if (n.t === 'light') return true;
      if (n.t === 'group' && visit(n.children)) return true;
      if ((n.t === 'array' || n.t === 'scatter') && visit([n.child])) return true;
    }
    return false;
  };
  return visit(world.nodes);
}

export function ensureNightLife(world: WorldDef): { world: WorldDef; fixed: string[] } {
  const needsNight = world.hours.includes('night') || world.lighting?.base === 'night';
  if (!needsNight || hasEmissiveOrNightLight(world)) {
    return { world, fixed: [] };
  }
  const pal = resolvePalette(world.palette);
  const cx = Number(((world.bounds.x[0] + world.bounds.x[1]) * 0.5).toFixed(2));
  const cz = Number(((world.bounds.z[0] + world.bounds.z[1]) * 0.5).toFixed(2));
  const materials = { ...world.materials };
  const glowMatId = uniqueMatId(materials, 'glow');
  materials[glowMatId] = {
    color: pal.glow,
    rough: 0.4,
    emissive: { color: pal.glow, intensity: 0.4, night: 2.0 },
  };
  const lightNode: WorldNode = {
    t: 'light',
    id: 'auto_night_light',
    kind: 'point',
    color: pal.glow,
    intensity: 2.0,
    reach: 9,
    nightOnly: true,
    pos: [cx, 3.2, Math.min(world.bounds.z[1] - 1, cz + 1.2)],
  };
  return {
    world: {
      ...world,
      materials,
      nodes: [...world.nodes, lightNode],
    },
    fixed: ['Added warm night-only light and emissive glow material.'],
  };
}

function pointHitsSolid(x: number, z: number, solids: readonly AABB[], pad = 0.45): boolean {
  for (const b of solids) {
    if (b.max[1] < 0.25 || b.min[1] > 1.8) continue;
    const dx = b.max[0] - b.min[0];
    const dz = b.max[2] - b.min[2];
    if (dx > 20 && dz > 20) continue; // ignore huge ground slabs
    if (x >= b.min[0] - pad && x <= b.max[0] + pad && z >= b.min[2] - pad && z <= b.max[2] + pad) {
      return true;
    }
  }
  return false;
}

export function autoAnchors(world: WorldDef, minCount = 6): { world: WorldDef; fixed: string[] } {
  const bx0 = world.bounds.x[0] + 0.9;
  const bx1 = world.bounds.x[1] - 0.9;
  const bz0 = world.bounds.z[0] + 0.9;
  const bz1 = world.bounds.z[1] - 0.9;

  // Keep existing valid in-bounds unique anchors
  const kept: AnchorDef[] = [];
  const usedIds = new Set<string>();
  for (const a of world.anchors) {
    if (usedIds.has(a.id)) continue;
    const px = Math.min(bx1, Math.max(bx0, a.pos[0]));
    const pz = Math.min(bz1, Math.max(bz0, a.pos[2]));
    const py = Math.max(0, Math.min(3, a.pos[1]));
    kept.push({ ...a, pos: [Number(px.toFixed(2)), Number(py.toFixed(2)), Number(pz.toFixed(2))] });
    usedIds.add(a.id);
  }

  if (kept.length >= minCount) {
    return { world: { ...world, anchors: kept.slice(0, WORLD_LIMITS.maxAnchors) }, fixed: [] };
  }

  let solids: AABB[] = [];
  try {
    const exp = expandWorld(world);
    solids = exp.solids;
  } catch {
    solids = [];
  }

  const cx = (bx0 + bx1) * 0.5;
  const cz = (bz0 + bz1) * 0.5;
  const rx = Math.max(0.8, (bx1 - bx0) * 0.34);
  const rz = Math.max(0.8, (bz1 - bz0) * 0.34);

  const candidates: { id: string; label: string; pos: V3; face: number }[] = [
    { id: 'center', label: 'Center Spot', pos: [cx, 0, Math.min(bz1, cz + rz * 0.4)], face: Math.PI },
    { id: 'frontLeft', label: 'Front Left', pos: [Math.max(bx0, cx - rx), 0, Math.min(bz1, cz + rz)], face: Math.PI },
    { id: 'frontRight', label: 'Front Right', pos: [Math.min(bx1, cx + rx), 0, Math.min(bz1, cz + rz)], face: Math.PI },
    { id: 'midLeft', label: 'Left Side', pos: [Math.max(bx0, cx - rx * 1.1), 0, cz], face: -Math.PI * 0.5 },
    { id: 'midRight', label: 'Right Side', pos: [Math.min(bx1, cx + rx * 1.1), 0, cz], face: Math.PI * 0.5 },
    { id: 'backCenter', label: 'Back Spot', pos: [cx, 0, Math.max(bz0, cz - rz * 0.6)], face: 0 },
    { id: 'backLeft', label: 'Back Left', pos: [Math.max(bx0, cx - rx * 0.8), 0, Math.max(bz0, cz - rz * 0.8)], face: 0.4 },
    { id: 'backRight', label: 'Back Right', pos: [Math.min(bx1, cx + rx * 0.8), 0, Math.max(bz0, cz - rz * 0.8)], face: -0.4 },
  ];

  const added: string[] = [];
  const farEnough = (x: number, z: number) =>
    kept.every((k) => Math.hypot(k.pos[0] - x, k.pos[2] - z) >= 1.2);

  for (const c of candidates) {
    if (kept.length >= minCount) break;
    if (usedIds.has(c.id)) continue;
    const x = Number(c.pos[0].toFixed(2));
    const z = Number(c.pos[2].toFixed(2));
    if (!farEnough(x, z)) continue;
    if (pointHitsSolid(x, z, solids)) continue;
    kept.push({ id: c.id, label: c.label, pos: [x, 0, z], face: c.face });
    usedIds.add(c.id);
    added.push(c.id);
  }

  // Fallback pass if solids were dense
  for (const c of candidates) {
    if (kept.length >= Math.min(minCount, WORLD_LIMITS.minAnchors + 2)) break;
    if (usedIds.has(c.id)) continue;
    kept.push({
      id: c.id,
      label: c.label,
      pos: [Number(c.pos[0].toFixed(2)), 0, Number(c.pos[2].toFixed(2))],
      face: c.face,
    });
    usedIds.add(c.id);
    added.push(c.id);
  }

  return {
    world: { ...world, anchors: kept.slice(0, WORLD_LIMITS.maxAnchors) },
    fixed: added.length > 0 ? [`Added ${added.length} auto anchor(s): ${added.join(', ')}.`] : [],
  };
}

export function ensureDefaultStillCams(world: WorldDef): { world: WorldDef; fixed: string[] } {
  if (world.stillCams && world.stillCams.length >= 3) {
    return { world, fixed: [] };
  }
  const bx0 = world.bounds.x[0];
  const bx1 = world.bounds.x[1];
  const bz0 = world.bounds.z[0];
  const bz1 = world.bounds.z[1];
  const cx = (bx0 + bx1) * 0.5;
  const cz = (bz0 + bz1) * 0.5;
  const halfX = (bx1 - bx0) * 0.5;
  const halfZ = (bz1 - bz0) * 0.5;
  const isIndoor = world.lighting?.base === 'indoor' || world.tags.includes('indoor');

  const wideZ = isIndoor ? bz1 - 0.6 : bz1 - 0.4;
  const wideY = isIndoor ? 2.25 : Math.min(5.2, Math.max(2.8, halfZ * 0.48));
  const medX = Math.min(bx1 - 0.5, cx + halfX * 0.68);
  const medZ = Math.min(bz1 - 0.5, cz + halfZ * 0.68);
  const lowX = Math.max(bx0 + 0.5, cx - halfX * 0.58);
  const lowZ = Math.min(bz1 - 0.5, cz + halfZ * 0.72);

  const r = (v: number) => Number(v.toFixed(2));
  const defaults: StillCamDef[] = [
    {
      id: 'wide',
      label: 'Wide Shot',
      pos: [r(cx + 0.3), r(wideY), r(wideZ)],
      target: [r(cx), r(isIndoor ? 1.0 : 1.3), r(cz - halfZ * 0.18)],
      fov: 50,
    },
    {
      id: 'medium',
      label: 'Medium Angle',
      pos: [r(medX), r(isIndoor ? 1.55 : 2.2), r(medZ)],
      target: [r(cx - halfX * 0.08), r(isIndoor ? 0.95 : 1.2), r(cz - halfZ * 0.1)],
      fov: 45,
    },
    {
      id: 'low',
      label: 'Low Angle',
      pos: [r(lowX), r(isIndoor ? 0.9 : 1.1), r(lowZ)],
      target: [r(cx + halfX * 0.1), r(isIndoor ? 1.0 : 1.25), r(cz - halfZ * 0.1)],
      fov: 48,
    },
  ];

  const existing = world.stillCams ?? [];
  const used = new Set(existing.map((c) => c.id));
  const next: StillCamDef[] = [...existing];
  for (const d of defaults) {
    if (next.length >= 3) break;
    if (!used.has(d.id)) {
      next.push(d);
      used.add(d.id);
    }
  }
  return {
    world: { ...world, stillCams: next.slice(0, WORLD_LIMITS.maxStillCams) },
    fixed: ['Added default still cameras (wide/medium/low).'],
  };
}

export interface RecipeToWorldOptions {
  id?: string;
  placeKey?: string;
  createdBy?: 'ai' | 'user' | 'builtin';
  overrideBaseTemplate?: string;
}

export interface RecipeToWorldResult {
  ok: boolean;
  world?: WorldDef;
  recipe?: StudioWorldRecipe;
  quality?: QualityReport;
  issues: WorldIssue[];
  fixed: string[];
}

export function recipeToWorld(
  rawRecipe: unknown,
  opts?: RecipeToWorldOptions
): RecipeToWorldResult {
  const parsed = StudioWorldRecipeSchema.safeParse(rawRecipe);
  if (!parsed.success) {
    return {
      ok: false,
      issues: parsed.error.issues.map((zi) => ({
        code: 'RECIPE_INVALID',
        severity: 'error',
        path: zi.path.join('.') || 'recipe',
        message: zi.message,
      })),
      fixed: [],
    };
  }

  const recipe = parsed.data;
  const fixed: string[] = [];
  const recipeHash = hashRecipe(recipe);
  const worldId = opts?.id
    ? opts.id.toLowerCase().replace(/[^a-z0-9_]/g, '_').slice(0, 24)
    : makeStudioId('ai', `${recipe.name}:${recipeHash}`);

  let working: WorldDef;

  if (recipe.mode === 'customise') {
    const baseId = opts?.overrideBaseTemplate ?? recipe.base;
    const baseTpl = baseId ? getTemplate(baseId) : undefined;
    if (!baseTpl) {
      return {
        ok: false,
        recipe,
        issues: [
          {
            code: 'BASE_TEMPLATE_MISSING',
            severity: 'error',
            path: 'base',
            message: `Unknown base template "${baseId ?? ''}"`,
          },
        ],
        fixed: [],
      };
    }

    working = {
      ...baseTpl,
      id: worldId,
      name: recipe.name,
      blurb: recipe.blurb,
      tags: recipe.tags,
      hours: recipe.hours,
      source: 'ai',
      storyReady: false,
      ...(recipe.bounds ? { bounds: recipe.bounds } : {}),
      ...(recipe.camera ? { camera: recipe.camera } : {}),
      ...(recipe.lighting ? { lighting: recipe.lighting } : {}),
    };

    if (recipe.palette) {
      const pal = typeof recipe.palette === 'string'
        ? getPalette(recipe.palette)
        : recipe.palette;
      if (pal) {
        working = recolorWithPalette({ ...working, palette: recipe.palette }, pal);
        fixed.push(`Applied palette "${pal.id}".`);
      }
    }

    if (recipe.materials) {
      working.materials = { ...working.materials, ...recipe.materials };
    }

    if (recipe.patch && recipe.patch.length > 0) {
      const patched = applyWorldPatch(working, recipe.patch as PatchOp[]);
      if (!patched.ok || !patched.world) {
        return {
          ok: false,
          recipe,
          issues: patched.issues,
          fixed,
        };
      }
      working = {
        ...patched.world,
        id: worldId,
        name: recipe.name,
        blurb: recipe.blurb,
        tags: recipe.tags,
        hours: recipe.hours,
        source: 'ai',
        storyReady: false,
      };
      if (patched.fixed.length > 0) {
        fixed.push(...patched.fixed.map((f) => f.message));
      }
    }

    if (recipe.nodes && recipe.nodes.length > 0) {
      working = {
        ...working,
        nodes: [...working.nodes, ...recipe.nodes],
      };
    }

    if (recipe.anchors && recipe.anchors.length >= 2) {
      working = { ...working, anchors: recipe.anchors };
    }
    if (recipe.stillCams && recipe.stillCams.length > 0) {
      working = { ...working, stillCams: recipe.stillCams };
    }
  } else {
    const pal = resolvePalette(recipe.palette);
    const materials: Record<string, MaterialDef> = { ...(recipe.materials ?? {}) };
    if (Object.keys(materials).length === 0) {
      materials.ground = { color: pal.ground, color2: pal.ground2, pattern: 'grass', scale: 4, rough: 0.9 };
    }
    working = {
      version: WORLD_DEF_VERSION,
      id: worldId,
      name: recipe.name,
      blurb: recipe.blurb,
      tags: recipe.tags,
      hours: recipe.hours,
      bounds: recipe.bounds ?? { x: [-10, 10], z: [-8, 8] },
      palette: recipe.palette ?? pal.id,
      lighting: recipe.lighting ?? { base: recipe.tags.includes('indoor') ? 'indoor' : 'day', weather: 'clear' },
      ...(recipe.camera ? { camera: recipe.camera } : {}),
      materials,
      nodes: recipe.nodes ?? [],
      anchors: recipe.anchors ?? [],
      ...(recipe.stillCams ? { stillCams: recipe.stillCams } : {}),
      source: 'ai',
      storyReady: false,
    };
  }

  // Pure auto-completion steps before ref resolution
  const groundRes = ensureGround(working);
  working = groundRes.world;
  fixed.push(...groundRes.fixed);

  const nightRes = ensureNightLife(working);
  working = nightRes.world;
  fixed.push(...nightRes.fixed);

  // Resolve generator refs if any remain
  const refRes = resolveRefs(working);
  if (refRes.issues.some((i) => i.severity === 'error')) {
    return {
      ok: false,
      recipe,
      issues: refRes.issues,
      fixed,
    };
  }
  working = refRes.world;

  // Ensure anchors and stillCams are valid
  const anchorRes = autoAnchors(working, 6);
  working = anchorRes.world;
  fixed.push(...anchorRes.fixed);

  const camRes = ensureDefaultStillCams(working);
  working = camRes.world;
  fixed.push(...camRes.fixed);

  const meta: WorldMeta = {
    createdBy: opts?.createdBy ?? 'ai',
    recipeHash,
    ...(opts?.placeKey ? { placeKey: sanitizePlaceKey(opts.placeKey) } : {}),
    ...(recipe.mode === 'customise' && (opts?.overrideBaseTemplate ?? recipe.base)
      ? { baseTemplate: opts?.overrideBaseTemplate ?? recipe.base }
      : {}),
  };
  working = {
    ...working,
    id: worldId,
    source: 'ai',
    storyReady: false,
    meta,
  };

  const checked = checkWorld(working);
  if (!checked.ok || !checked.world) {
    return {
      ok: false,
      recipe,
      issues: checked.issues,
      fixed: [...fixed, ...checked.fixed.map((f) => f.message)],
    };
  }

  const finalWorld: WorldDef = {
    ...checked.world,
    source: 'ai',
    storyReady: false,
    meta,
  };
  const quality = scoreWorld(finalWorld);

  return {
    ok: true,
    world: finalWorld,
    recipe,
    quality,
    issues: checked.issues,
    fixed: [...fixed, ...checked.fixed.map((f) => f.message)],
  };
}
