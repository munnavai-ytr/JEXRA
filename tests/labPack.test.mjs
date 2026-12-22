import { describe, expect, test } from 'bun:test';
import {
  PACK_MAX_BYTES,
  PACK_MAX_ITEMS,
  exportCharactersPack,
  exportPropsPack,
  parseAndValidateCharactersPack,
  parseAndValidatePropsPack,
  serializeCharactersPack,
  serializePropsPack,
} from '../lib/lab/pack';
import { LAB_DB_STORES, LAB_DB_VERSION, LAB_PROPS_STORE } from '../lib/lab/db';
import { BUILTIN_CHARACTER_DEFS, BUILTIN_PROPS } from '../lib/shortkit/library';

function makeCustom(id = 'custom_hero') {
  const base = structuredClone(BUILTIN_CHARACTER_DEFS[1]);
  return {
    ...base,
    id,
    name: 'Custom Hero',
    source: 'custom',
  };
}

describe('labPack', () => {
  const builtinIds = new Set(BUILTIN_CHARACTER_DEFS.map((d) => d.id));

  test('export excludes builtin by default and round-trips custom items cleanly', () => {
    const custom = makeCustom('sailor_bob');
    const packNoBuiltin = exportCharactersPack([...BUILTIN_CHARACTER_DEFS, custom]);
    expect(packNoBuiltin.items.length).toBe(1);
    expect(packNoBuiltin.items[0].id).toBe('sailor_bob');

    const imported = parseAndValidateCharactersPack(serializeCharactersPack(packNoBuiltin), {
      builtinIds,
      existingCustomIds: new Set(),
    });
    expect(imported.ok).toBe(true);
    expect(imported.valid.length).toBe(1);
    expect(imported.valid[0].id).toBe('sailor_bob');
    expect(imported.skipped.length).toBe(0);
  });

  test('skips builtin collisions, duplicate IDs, and invalid items with readable reasons', () => {
    const pack = {
      format: 'jexra-library-pack',
      version: 1,
      kind: 'characters',
      createdAt: new Date().toISOString(),
      items: [
        BUILTIN_CHARACTER_DEFS[0],
        makeCustom('dup_one'),
        makeCustom('dup_one'),
        { ...makeCustom('bad_color'), style: { ...makeCustom('bad_color').style, stripeA: 'nope' } },
        makeCustom('good_one'),
      ],
    };

    const res = parseAndValidateCharactersPack(JSON.stringify(pack), {
      builtinIds,
      existingCustomIds: new Set(),
    });
    expect(res.ok).toBe(true);
    expect(res.valid.map((v) => v.id)).toEqual(['dup_one', 'good_one']);
    expect(res.skipped.map((s) => s.reason)).toEqual([
      'builtin_collision',
      'duplicate',
      'invalid',
    ]);
  });

  test('rejects malformed JSON, oversized file, and too many items', () => {
    const badJson = parseAndValidateCharactersPack('{not json', {
      builtinIds,
      existingCustomIds: new Set(),
    });
    expect(badJson.ok).toBe(false);

    const tooBig = parseAndValidateCharactersPack('{}', {
      builtinIds,
      existingCustomIds: new Set(),
      fileSizeBytes: PACK_MAX_BYTES + 1,
    });
    expect(tooBig.ok).toBe(false);

    const tooMany = parseAndValidateCharactersPack(
      JSON.stringify({
        format: 'jexra-library-pack',
        version: 1,
        kind: 'characters',
        createdAt: new Date().toISOString(),
        items: Array.from({ length: PACK_MAX_ITEMS + 1 }, (_, i) => makeCustom(`hero_${i}`)),
      }),
      { builtinIds, existingCustomIds: new Set() }
    );
    expect(tooMany.ok).toBe(false);
  });

  test('exports and imports user props pack cleanly and skips collisions/invalid items', () => {
    const customProp = {
      ...structuredClone(BUILTIN_PROPS[0]),
      id: 'goldenLoaf',
      name: 'Golden Loaf',
      source: 'user',
    };
    const pack = exportPropsPack([...BUILTIN_PROPS, customProp]);
    expect(pack.kind).toBe('props');
    expect(pack.items.length).toBe(1);
    expect(pack.items[0].id).toBe('goldenLoaf');

    const builtinIds = new Set(BUILTIN_PROPS.map((p) => p.id));
    const roundTrip = parseAndValidatePropsPack(serializePropsPack(pack), {
      builtinIds,
      existingUserIds: new Set(),
    });
    expect(roundTrip.ok).toBe(true);
    expect(roundTrip.valid.length).toBe(1);
    expect(roundTrip.valid[0].source).toBe('user');
    expect(roundTrip.skipped.length).toBe(0);

    const mixed = parseAndValidatePropsPack(
      JSON.stringify({
        format: 'jexra-library-pack',
        version: 1,
        kind: 'props',
        createdAt: new Date().toISOString(),
        items: [
          BUILTIN_PROPS[0],
          customProp,
          customProp,
          { ...customProp, id: 'badParts', parts: [] },
        ],
      }),
      { builtinIds, existingUserIds: new Set() }
    );
    expect(mixed.ok).toBe(true);
    expect(mixed.valid.map((p) => p.id)).toEqual(['goldenLoaf']);
    expect(mixed.skipped.map((s) => s.reason)).toEqual([
      'builtin_collision',
      'duplicate',
      'invalid',
    ]);
  });

  test('LAB_DB_VERSION is upgraded additively to v4 with props store intact alongside existing stores', () => {
    expect(LAB_DB_VERSION).toBe(4);
    const names = LAB_DB_STORES.map((s) => s.name);
    expect(names).toContain('characters');
    expect(names).toContain('thumbs');
    expect(names).toContain('animations');
    expect(names).toContain('animNotes');
    expect(names).toContain('labNotes');
    expect(names).toContain(LAB_PROPS_STORE);
  });
});
