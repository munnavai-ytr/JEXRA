import { describe, expect, test } from 'bun:test';
import {
  applyWorldPatch,
  checkWorld,
  ensureBuiltinGenerators,
} from '../lib/shortkit/library/worlds/index.ts';

function makeBaseWorld() {
  ensureBuiltinGenerators();
  const checked = checkWorld({
    version: 1,
    id: 'patch_base',
    name: 'Patch Base',
    blurb: 'Base world with a house recipe.',
    tags: ['test'],
    hours: ['afternoon', 'night'],
    bounds: { x: [-10, 10], z: [-10, 10] },
    palette: 'warmTown',
    lighting: { base: 'day', weather: 'clear' },
    materials: {
      ground: { preset: 'ground.grass' },
      accent: { color: '#cc5544', role: 'accent' },
    },
    nodes: [
      { t: 'prim', id: 'floor', shape: 'plane', size: [22, 0.05, 22], pos: [0, -0.02, 0], mat: 'ground', solid: false },
      { t: 'ref', id: 'gen:house:0', generator: 'house', params: { floors: 1, width: 6 }, seed: 7 },
    ],
    anchors: [
      { id: 'front', label: 'Front', pos: [0, 0, 5] },
      { id: 'side', label: 'Side', pos: [4, 0, 3] },
    ],
    source: 'user',
  });
  if (!checked.ok || !checked.world) throw new Error('Base world failed checkWorld');
  return checked.world;
}

describe('worldPatch', () => {
  test('applies all 12 patch ops safely and re-validates through checkWorld', () => {
    const base = makeBaseWorld();
    const res = applyWorldPatch(base, [
      { op: 'setPalette', palette: 'nightNeon' },
      { op: 'setMaterial', id: 'crateMat', def: { color: '#8a623c', rough: 0.85 } },
      { op: 'setLighting', lighting: { weather: 'dusk' } },
      { op: 'setBounds', bounds: { x: [-12, 12], z: [-12, 12] } },
      { op: 'addNode', node: { t: 'prim', id: 'crate1', shape: 'rbox', size: [1, 1, 1], pos: [-4, 0.5, 4], mat: 'crateMat' } },
      { op: 'replaceMaterial', from: 'crateMat', to: 'accent' },
      { op: 'moveNode', id: 'crate1', pos: [-5, 0.5, 5], scale: 1.2 },
      { op: 'addAnchor', anchor: { id: 'spot3', label: 'Spot 3', pos: [-3, 0, 6] } },
      { op: 'moveAnchor', id: 'spot3', pos: [-2.5, 0, 6.2], face: 0.4 },
      { op: 'setGenParam', id: 'gen:house:0', key: 'floors', value: 2 },
      { op: 'removeAnchor', id: 'spot3' },
      { op: 'removeNode', id: 'crate1' },
    ]);

    expect(res.ok).toBe(true);
    expect(res.applied).toBe(12);
    expect(res.skipped).toBe(0);
    expect(res.world.palette).toBe('nightNeon');
    expect(res.world.lighting.weather).toBe('dusk');
    expect(res.world.bounds.x[1]).toBe(12);
    expect(res.world.recipes['gen:house:0'].params.floors).toBe(2);
    expect(res.world.anchors.some((a) => a.id === 'spot3')).toBe(false);
  });

  test('skips invalid ops cleanly without throwing and keeps world valid', () => {
    const base = makeBaseWorld();
    const res = applyWorldPatch(base, [
      { op: 'unknownOp', foo: 1 },
      { op: 'removeNode', id: 'does_not_exist' },
      { op: 'setPalette', palette: 'sunsetBeach' },
    ]);
    expect(res.ok).toBe(true);
    expect(res.applied).toBe(1);
    expect(res.skipped).toBe(2);
    expect(res.issues.length).toBeGreaterThanOrEqual(2);
  });

  test('setPalette keeps exact same geometry piece count', () => {
    const base = makeBaseWorld();
    const c0 = checkWorld(base);
    const patched = applyWorldPatch(base, [{ op: 'setPalette', palette: 'harbourBlue' }]);
    expect(patched.ok).toBe(true);
    expect(patched.stats.pieces).toBe(c0.stats.pieces);
  });
});
