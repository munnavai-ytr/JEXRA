import { describe, expect, test } from 'bun:test';
import {
  BUILTIN_WORLDS,
  WORLD_LIMITS,
  WORLD_PATTERNS,
  clearCustomWorlds,
  getWorld,
  isBuiltinWorld,
  listWorlds,
  parseWorldDef,
  registerWorld,
  sampleCorner,
  sampleForest,
  sampleRoom,
  unregisterWorld,
} from '../lib/shortkit/library/worlds';

describe('worldFormat', () => {
  test('all 3 sample worlds pass strict WorldDefSchema', () => {
    for (const w of [sampleRoom, sampleForest, sampleCorner]) {
      const parsed = parseWorldDef(w);
      expect(parsed.ok).toBe(true);
      if (parsed.ok) {
        expect(parsed.world.id).toBe(w.id);
        expect(parsed.world.anchors.length).toBeGreaterThanOrEqual(WORLD_LIMITS.minAnchors);
        expect(parsed.world.nodes.length).toBeGreaterThanOrEqual(1);
      }
    }
    expect(BUILTIN_WORLDS.length).toBe(3);
  });

  test('rejects unknown fields, invalid hex colors, NaN/Infinity, and bad group depth', () => {
    const withUnknown = { ...structuredClone(sampleRoom), unexpected: 123 };
    expect(parseWorldDef(withUnknown).ok).toBe(false);

    const badHex = structuredClone(sampleRoom);
    badHex.materials.floorWood.color = 'brown';
    expect(parseWorldDef(badHex).ok).toBe(false);

    const withNaN = structuredClone(sampleRoom);
    withNaN.anchors[0].pos = [Number.NaN, 0, 0];
    expect(parseWorldDef(withNaN).ok).toBe(false);

    const withInf = structuredClone(sampleRoom);
    withInf.bounds.x = [-Infinity, 4];
    expect(parseWorldDef(withInf).ok).toBe(false);

    // Depth 5 (exceeds maxGroupDepth = 4)
    const deep = structuredClone(sampleRoom);
    let inner = { t: 'prim', shape: 'box', size: [1, 1, 1], mat: 'floorWood' };
    for (let i = 0; i < 6; i += 1) {
      inner = { t: 'group', children: [inner] };
    }
    deep.nodes = [inner];
    expect(parseWorldDef(deep).ok).toBe(false);
  });

  test('rejects missing material references and duplicate anchor IDs', () => {
    const missingMat = structuredClone(sampleRoom);
    missingMat.nodes.push({
      t: 'prim',
      shape: 'box',
      size: [1, 1, 1],
      mat: 'doesNotExist',
    });
    expect(parseWorldDef(missingMat).ok).toBe(false);

    const dupAnchors = structuredClone(sampleRoom);
    dupAnchors.anchors[1].id = dupAnchors.anchors[0].id;
    expect(parseWorldDef(dupAnchors).ok).toBe(false);
  });

  test('covers all 11 patterns and supports safe custom registration without overwriting builtins', () => {
    expect(WORLD_PATTERNS.length).toBe(11);

    const badReg = registerWorld({ ...structuredClone(sampleRoom), source: 'user' });
    expect(badReg.ok).toBe(false);
    expect(isBuiltinWorld('sample_room')).toBe(true);

    const custom = {
      ...structuredClone(sampleRoom),
      id: 'test_alley',
      name: 'Test Alley',
      source: 'user',
    };
    const okReg = registerWorld(custom);
    expect(okReg.ok).toBe(true);
    expect(getWorld('test_alley')?.name).toBe('Test Alley');
    expect(listWorlds().some((w) => w.id === 'test_alley')).toBe(true);

    expect(unregisterWorld('sample_room')).toBe(false);
    expect(unregisterWorld('test_alley')).toBe(true);
    clearCustomWorlds();
    expect(getWorld('test_alley')).toBeUndefined();
  });
});
