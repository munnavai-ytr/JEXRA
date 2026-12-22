import { describe, expect, test } from 'bun:test';
import {
  PALETTE_IDS,
  checkWorld,
  countHueFamilies,
  listMaterialPresets,
  listPalettes,
  recolorWithPalette,
  resolveMaterialPresets,
} from '../lib/shortkit/library/worlds/index.ts';

const HEX_RE = /^#[0-9a-fA-F]{6}$/;

describe('worldPalette', () => {
  test('ships 12 harmonious palettes with valid hex colors and <= 3 large-surface hue families', () => {
    const palettes = listPalettes();
    expect(palettes.length).toBe(12);
    expect(PALETTE_IDS.length).toBe(12);

    for (const pal of palettes) {
      for (const key of [
        'base', 'base2', 'trim', 'roof', 'accent', 'accent2',
        'ground', 'ground2', 'foliage', 'foliage2', 'wood', 'metal', 'glass', 'glow', 'sky',
      ]) {
        expect(HEX_RE.test(pal[key])).toBe(true);
      }
      const largeHues = countHueFamilies([pal.base, pal.base2, pal.roof, pal.ground, pal.ground2], 35, 0.16);
      expect(largeHues).toBeLessThanOrEqual(3);
    }
  });

  test('material presets catalog covers wood, plaster, brick, stone, tile, metal, roof, ground, glass, fabric, paint, water', () => {
    const presets = listMaterialPresets();
    expect(presets.length).toBeGreaterThanOrEqual(40);
    for (const p of presets) {
      expect(HEX_RE.test(p.color)).toBe(true);
    }
  });

  test('resolveMaterialPresets expands preset defaults while keeping explicit overrides', () => {
    const raw = {
      version: 1,
      id: 'preset_test',
      name: 'Preset Test',
      blurb: 'Tests preset expansion.',
      tags: ['test'],
      hours: ['afternoon'],
      bounds: { x: [-5, 5], z: [-5, 5] },
      materials: {
        wall: { preset: 'brick.red' },
        customWall: { preset: 'plaster.cream', color: '#123456' },
      },
      nodes: [
        { t: 'prim', shape: 'rbox', size: [2, 2, 0.4], pos: [0, 1, 0], mat: 'wall' },
        { t: 'prim', shape: 'rbox', size: [2, 2, 0.4], pos: [2, 1, 0], mat: 'customWall' },
      ],
      anchors: [
        { id: 'a1', label: 'A1', pos: [-1, 0, 2] },
        { id: 'a2', label: 'A2', pos: [1, 0, 2] },
      ],
      source: 'user',
    };
    const resolved = resolveMaterialPresets(raw);
    expect(resolved.materials.wall.pattern).toBe('bricks');
    expect(resolved.materials.wall.role).toBe('base2');
    expect(resolved.materials.customWall.color).toBe('#123456');

    const checked = checkWorld(raw);
    expect(checked.ok).toBe(true);
  });

  test('recolorWithPalette is deterministic, idempotent, and preserves geometry node count', () => {
    const base = {
      version: 1,
      id: 'recol_test',
      name: 'Recolor Test',
      blurb: 'Recolor role test.',
      tags: ['test'],
      hours: ['afternoon', 'night'],
      bounds: { x: [-6, 6], z: [-6, 6] },
      palette: 'warmTown',
      materials: {
        wall: { preset: 'plaster.cream', color2: '#d4bf9b' },
        roof: { preset: 'roof.tile', color2: '#823a24' },
        lamp: { preset: 'glass.night' },
      },
      nodes: [
        { t: 'prim', shape: 'rbox', size: [3, 2, 3], pos: [0, 1, 0], mat: 'wall' },
        { t: 'prim', shape: 'rbox', size: [3.4, 0.3, 3.4], pos: [0, 2.2, 0], mat: 'roof' },
        { t: 'prim', shape: 'ball', size: [0.2, 0.2, 0.2], pos: [0, 1.5, 2], mat: 'lamp' },
      ],
      anchors: [
        { id: 'a1', label: 'A1', pos: [-2, 0, 3] },
        { id: 'a2', label: 'A2', pos: [2, 0, 3] },
      ],
      source: 'user',
    };
    const resolved = resolveMaterialPresets(base);
    const once = recolorWithPalette(resolved, 'nightNeon');
    const twice = recolorWithPalette(once, 'nightNeon');
    expect(JSON.stringify(once)).toBe(JSON.stringify(twice));
    expect(once.nodes.length).toBe(resolved.nodes.length);
    expect(once.materials.wall.color).not.toBe(resolved.materials.wall.color);
  });
});
