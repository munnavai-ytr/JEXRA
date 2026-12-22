import { afterEach, describe, expect, test } from 'bun:test';
import {
  SETS,
  SET_LIST,
  clearWorldSets,
  findSet,
  getSet,
  listRegisteredSetIds,
  listStoryWorlds,
  listWorldSets,
  registerBuiltinWorlds,
  registerWorldSet,
  unregisterWorldSet,
} from '../lib/shortkit/engine/sets/registry';
import {
  sampleCorner,
  sampleForest,
  sampleRoom,
} from '../lib/shortkit/library/worlds';
import { getCatalog, renderCatalogText } from '../lib/shortkit/spec/catalog';

afterEach(() => {
  clearWorldSets();
});

describe('worldRegistry', () => {
  test('keeps SETS and SET_LIST builtin-only and leaves renderCatalogText unchanged when none registered', () => {
    const builtinIds = Object.keys(SETS).sort();
    expect(builtinIds).toEqual(['canyon-railway', 'pirate-deck', 'town-street']);
    expect(SET_LIST.map((s) => s.id).sort()).toEqual(builtinIds);

    const catalogBefore = renderCatalogText();
    expect(listWorldSets()).toEqual([]);
    expect(listStoryWorlds()).toEqual([]);
    expect(getCatalog().sets.map((s) => s.id).sort()).toEqual(builtinIds);
    expect(renderCatalogText()).toBe(catalogBefore);
  });

  test('rejects builtin set id collisions with ID_RESERVED', () => {
    const bad = structuredClone(sampleRoom);
    bad.id = 'town-street';
    const res = registerWorldSet(bad);
    expect(res.ok).toBe(false);
    expect(res.issues.some((i) => i.code === 'ID_RESERVED')).toBe(true);
    expect(findSet('town-street')?.id).toBe('town-street');
  });

  test('registers user world, skips identical hash, replaces on update, and respects storyReady filter', () => {
    const custom = structuredClone(sampleCorner);
    custom.id = 'user_bakery_01';
    custom.source = 'user';
    custom.storyReady = false;

    const r1 = registerWorldSet(custom);
    expect(r1.ok).toBe(true);
    expect(r1.changed).toBe(true);
    expect(findSet(custom.id)?.id).toBe(custom.id);
    expect(getSet(custom.id).id).toBe(custom.id);
    expect(listRegisteredSetIds()).toContain(custom.id);
    expect(listStoryWorlds().some((w) => w.id === custom.id)).toBe(false);

    // Same content -> skipped no-op
    const r2 = registerWorldSet(custom);
    expect(r2.ok).toBe(true);
    expect(r2.changed).toBe(false);

    // Update storyReady -> re-registers and enters catalog
    const updated = { ...custom, name: 'Bakery Corner v2', storyReady: true };
    const r3 = registerWorldSet(updated);
    expect(r3.ok).toBe(true);
    expect(r3.changed).toBe(true);
    expect(findSet(custom.id)?.name).toBe('Bakery Corner v2');
    expect(listStoryWorlds().some((w) => w.id === custom.id)).toBe(true);
    expect(getCatalog().sets.some((s) => s.id === custom.id)).toBe(true);

    expect(unregisterWorldSet(custom.id)).toBe(true);
    expect(findSet(custom.id)).toBeUndefined();
  });

  test('registerBuiltinWorlds registers all 3 samples + 16 templates as storyReady and clearWorldSets resets cleanly', () => {
    // updated in E6b
    const results = registerBuiltinWorlds();
    expect(results.length).toBe(19);
    expect(results.every((r) => r.ok)).toBe(true);

    const storyIds = listStoryWorlds().map((w) => w.id);
    expect(storyIds.length).toBe(19);
    expect(new Set(storyIds).size).toBe(19);
    for (const sid of [sampleCorner.id, sampleForest.id, sampleRoom.id]) {
      expect(storyIds.includes(sid)).toBe(true);
    }

    // Builtin SETS remain untouched
    expect(Object.keys(SETS).sort()).toEqual([
      'canyon-railway',
      'pirate-deck',
      'town-street',
    ]);

    clearWorldSets();
    expect(listWorldSets()).toEqual([]);
    expect(listStoryWorlds()).toEqual([]);
  });
});
