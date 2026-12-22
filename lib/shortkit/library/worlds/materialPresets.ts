import { shiftHexLightness } from './color';
import { resolvePalette } from './palettes';
import type { MaterialDef, Palette, WorldDef, WorldPattern } from './types';

export interface MaterialPreset {
  id: string;
  color: string;
  color2?: string;
  pattern?: WorldPattern;
  scale?: number;
  rough?: number;
  emissive?: { color: string; intensity: number; night?: number };
  opacity?: number;
  role?: keyof Omit<Palette, 'id' | 'name'>;
}

const RAW_PRESETS: Record<string, Omit<MaterialPreset, 'id'>> = {
  // Wood (4)
  'wood.oak': { color: '#9C6B3F', color2: '#7D532E', pattern: 'planks', scale: 2, rough: 0.78, role: 'wood' },
  'wood.dark': { color: '#5C3B24', color2: '#422918', pattern: 'planks', scale: 2, rough: 0.82, role: 'wood' },
  'wood.pine': { color: '#C29563', color2: '#A37949', pattern: 'planks', scale: 2, rough: 0.75, role: 'wood' },
  'wood.painted': { color: '#8A5D3B', color2: '#6B472C', pattern: 'none', rough: 0.68, role: 'wood' },

  // Plaster (4)
  'plaster.cream': { color: '#E8D8BA', color2: '#D4BF9B', pattern: 'noise', scale: 3, rough: 0.88, role: 'base' },
  'plaster.white': { color: '#F0ECE3', color2: '#DDD6C8', pattern: 'none', rough: 0.85, role: 'trim' },
  'plaster.clay': { color: '#CFA078', color2: '#B38259', pattern: 'noise', scale: 3, rough: 0.9, role: 'base2' },
  'plaster.blue': { color: '#A8BFD1', color2: '#89A3B8', pattern: 'none', rough: 0.86, role: 'base' },

  // Brick (3)
  'brick.red': { color: '#B55840', color2: '#8F422E', pattern: 'bricks', scale: 2, rough: 0.9, role: 'base2' },
  'brick.brown': { color: '#855843', color2: '#664130', pattern: 'bricks', scale: 2, rough: 0.92, role: 'base2' },
  'brick.grey': { color: '#8A8D91', color2: '#6D7075', pattern: 'bricks', scale: 2, rough: 0.9, role: 'ground2' },

  // Stone (3)
  'stone.grey': { color: '#8C9096', color2: '#6D7178', pattern: 'stone', scale: 3, rough: 0.92, role: 'ground2' },
  'stone.sand': { color: '#C9B18A', color2: '#AD946D', pattern: 'stone', scale: 3, rough: 0.9, role: 'ground' },
  'stone.cobble': { color: '#7D7A72', color2: '#5E5B54', pattern: 'stone', scale: 2.5, rough: 0.92, role: 'ground2' },

  // Tile (4)
  'tile.white': { color: '#E8E6DF', color2: '#CFCBC0', pattern: 'tiles', scale: 1.8, rough: 0.55, role: 'trim' },
  'tile.checker': { color: '#E8E4DA', color2: '#5C5F66', pattern: 'checker', scale: 1.5, rough: 0.6, role: 'trim' },
  'tile.terracotta': { color: '#BD6B48', color2: '#995234', pattern: 'tiles', scale: 1.8, rough: 0.78, role: 'roof' },
  'tile.blue': { color: '#6E9DB8', color2: '#527E96', pattern: 'tiles', scale: 1.8, rough: 0.5, role: 'accent2' },

  // Metal (4)
  'metal.steel': { color: '#6D7680', color2: '#4F5761', pattern: 'metal', scale: 2, rough: 0.42, role: 'metal' },
  'metal.rust': { color: '#8F543D', color2: '#663828', pattern: 'metal', scale: 2, rough: 0.78, role: 'metal' },
  'metal.brass': { color: '#C49A45', color2: '#99752E', pattern: 'metal', scale: 2, rough: 0.35, role: 'accent2' },
  'metal.dark': { color: '#3E434A', color2: '#2A2E33', pattern: 'none', rough: 0.45, role: 'metal' },

  // Roof (4)
  'roof.tile': { color: '#A84E32', color2: '#823A24', pattern: 'tiles', scale: 2, rough: 0.85, role: 'roof' },
  'roof.slate': { color: '#4E5863', color2: '#39414A', pattern: 'tiles', scale: 2, rough: 0.8, role: 'roof' },
  'roof.thatch': { color: '#BFA05E', color2: '#997C42', pattern: 'stripes', scale: 1.8, rough: 0.95, role: 'roof' },
  'roof.metalSheet': { color: '#637585', color2: '#4B5B69', pattern: 'stripes', scale: 1.5, rough: 0.52, role: 'roof' },

  // Ground (7)
  'ground.grass': { color: '#6E9A4E', color2: '#537838', pattern: 'grass', scale: 4, rough: 0.92, role: 'foliage' },
  'ground.lush': { color: '#55873D', color2: '#3D662A', pattern: 'grass', scale: 4, rough: 0.92, role: 'foliage' },
  'ground.dry': { color: '#A89B5B', color2: '#877B42', pattern: 'grass', scale: 4, rough: 0.94, role: 'ground' },
  'ground.dirt': { color: '#8F6D4A', color2: '#6E5135', pattern: 'noise', scale: 4, rough: 0.95, role: 'ground2' },
  'ground.sand': { color: '#D4B882', color2: '#B59965', pattern: 'sand', scale: 4, rough: 0.92, role: 'ground' },
  'ground.gravel': { color: '#99968F', color2: '#7A7770', pattern: 'noise', scale: 3, rough: 0.94, role: 'ground' },
  'ground.snowless': { color: '#A39C8F', color2: '#827C70', pattern: 'none', rough: 0.92, role: 'ground' },

  // Roads / concrete (2)
  asphalt: { color: '#45484F', color2: '#34373D', pattern: 'noise', scale: 3, rough: 0.92, role: 'ground2' },
  concrete: { color: '#A8AAAD', color2: '#8A8D91', pattern: 'none', rough: 0.88, role: 'ground' },

  // Glass (2)
  'glass.day': { color: '#8AC2D9', rough: 0.25, opacity: 0.72, pattern: 'none', role: 'glass' },
  'glass.night': {
    color: '#A8D0E0',
    rough: 0.25,
    opacity: 0.92,
    pattern: 'none',
    emissive: { color: '#FFD47D', intensity: 0.2, night: 1.5 },
    role: 'glow',
  },

  // Fabric (4)
  'fabric.red': { color: '#C94D40', color2: '#A33A30', pattern: 'none', rough: 0.92, role: 'accent' },
  'fabric.blue': { color: '#4A7BA8', color2: '#375E82', pattern: 'none', rough: 0.92, role: 'accent2' },
  'fabric.green': { color: '#568C58', color2: '#3E6B40', pattern: 'none', rough: 0.92, role: 'foliage' },
  'fabric.beige': { color: '#D9CCB4', color2: '#BFB095', pattern: 'none', rough: 0.92, role: 'trim' },

  // Paint (4)
  'paint.white': { color: '#F2EFE9', pattern: 'none', rough: 0.65, role: 'trim' },
  'paint.black': { color: '#2F3338', pattern: 'none', rough: 0.62, role: 'metal' },
  'paint.red': { color: '#D94838', pattern: 'none', rough: 0.55, role: 'accent' },
  'paint.yellow': { color: '#E3B23C', pattern: 'none', rough: 0.55, role: 'accent2' },

  // Water (2)
  'water.pond': { color: '#4A9AB5', color2: '#2A627A', pattern: 'none', rough: 0.25, opacity: 0.85 },
  'water.sea': { color: '#337DA3', color2: '#1B4B6B', pattern: 'none', rough: 0.22, opacity: 0.9 },
};

export const MATERIAL_PRESETS: Record<string, MaterialPreset> = Object.fromEntries(
  Object.entries(RAW_PRESETS).map(([id, def]) => [id, { id, ...def }])
);

export const MATERIAL_PRESET_IDS = Object.keys(MATERIAL_PRESETS);

export function getMaterialPreset(id: string): MaterialPreset | undefined {
  return MATERIAL_PRESETS[id];
}

export function listMaterialPresets(): MaterialPreset[] {
  return Object.values(MATERIAL_PRESETS);
}

/**
 * Expands `mat.preset` defaults onto materials (explicit material fields always win).
 * Leaves worlds without presets unchanged.
 */
export function resolveMaterialPresets(def: WorldDef): WorldDef {
  let changed = false;
  const nextMats: Record<string, MaterialDef> = {};
  for (const [id, rawMat] of Object.entries(def.materials)) {
    const preset = rawMat.preset ? getMaterialPreset(rawMat.preset) : undefined;
    if (!preset) {
      nextMats[id] = {
        ...rawMat,
        color: rawMat.color ?? '#9aa0a6',
      };
      continue;
    }
    changed = true;
    const merged: MaterialDef = {
      color: rawMat.color ?? preset.color,
      pattern: rawMat.pattern ?? preset.pattern,
      scale: rawMat.scale ?? preset.scale,
      rough: rawMat.rough ?? preset.rough,
      opacity: rawMat.opacity ?? preset.opacity,
      seed: rawMat.seed,
      sway: rawMat.sway,
      emissive: rawMat.emissive ?? (preset.emissive ? { ...preset.emissive } : undefined),
      preset: rawMat.preset,
      role: rawMat.role ?? preset.role,
    };
    const c2 = rawMat.color2 ?? preset.color2;
    if (c2) merged.color2 = c2;
    if (merged.scale === undefined) delete merged.scale;
    if (merged.rough === undefined) delete merged.rough;
    if (merged.opacity === undefined) delete merged.opacity;
    if (merged.pattern === undefined) delete merged.pattern;
    if (merged.seed === undefined) delete merged.seed;
    if (merged.sway === undefined) delete merged.sway;
    if (merged.emissive === undefined) delete merged.emissive;
    if (merged.role === undefined) delete merged.role;
    nextMats[id] = merged;
  }
  if (!changed) return def;
  return { ...def, materials: nextMats };
}

const PALETTE_ROLE_KEYS = new Set<keyof Omit<Palette, 'id' | 'name'>>([
  'base',
  'base2',
  'trim',
  'roof',
  'accent',
  'accent2',
  'ground',
  'ground2',
  'foliage',
  'foliage2',
  'wood',
  'metal',
  'glass',
  'glow',
  'sky',
]);

/**
 * Pure, deterministic, idempotent palette recoloring.
 * Recolors materials carrying a palette `role` (or inheriting one via `preset`).
 * Derives `color2` by shifting lightness -12% from the role color.
 */
export function recolorWithPalette(
  def: WorldDef,
  paletteOverride?: string | Palette
): WorldDef {
  const target = paletteOverride ?? def.palette;
  if (!target) return def;
  const pal = resolvePalette(target);
  const nextMats: Record<string, MaterialDef> = {};
  for (const [id, mat] of Object.entries(def.materials)) {
    const presetRole = mat.preset ? getMaterialPreset(mat.preset)?.role : undefined;
    const role = (mat.role ?? presetRole) as keyof Omit<Palette, 'id' | 'name'> | undefined;
    if (!role || !PALETTE_ROLE_KEYS.has(role)) {
      nextMats[id] = { ...mat };
      continue;
    }
    const baseHex = pal[role];
    const updated: MaterialDef = {
      ...mat,
      color: baseHex,
      role,
    };
    if (mat.color2 !== undefined) {
      updated.color2 = shiftHexLightness(baseHex, -0.12);
    }
    if (mat.emissive && role === 'glow') {
      updated.emissive = { ...mat.emissive, color: pal.glow };
    }
    nextMats[id] = updated;
  }
  return {
    ...def,
    palette: typeof target === 'string' ? target : { ...pal },
    materials: nextMats,
  };
}
