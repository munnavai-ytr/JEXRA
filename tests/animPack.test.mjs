import { describe, expect, test } from 'bun:test';
import {
  PACK_MAX_BYTES,
  PACK_MAX_ITEMS,
  exportAnimationsPack,
  parseAndValidateAnimationsPack,
  serializeAnimationsPack,
} from '../lib/lab/pack';
import { BUILTIN_ANIM_CLIPS } from '../lib/shortkit/library/animations';

function makeCustomClip(id = 'customHop') {
  return {
    version: 1,
    id,
    name: 'Custom Hop',
    blurb: 'Quick playful hop for pack tests',
    category: 'reaction',
    tags: ['test'],
    frames: 24,
    loop: false,
    startsNeutral: true,
    endsNeutral: true,
    priority: 'B',
    source: 'custom',
    keys: [
      { t: 0 },
      { t: 0.5, hips: { up: 0.25 } },
      { t: 1 },
    ],
  };
}

describe('animPack', () => {
  const builtinIds = new Set(BUILTIN_ANIM_CLIPS.map((c) => c.id));

  test('exports custom clips by default and round-trips cleanly', () => {
    const custom = makeCustomClip('happyHop');
    const pack = exportAnimationsPack([...BUILTIN_ANIM_CLIPS, custom]);
    expect(pack.kind).toBe('animations');
    expect(pack.items.length).toBe(1);

    const parsed = parseAndValidateAnimationsPack(serializeAnimationsPack(pack), {
      builtinIds,
      existingCustomIds: new Set(),
    });
    expect(parsed.ok).toBe(true);
    expect(parsed.valid.map((c) => c.id)).toEqual(['happyHop']);
    expect(parsed.skipped.length).toBe(0);
  });

  test('skips builtin collisions, duplicate IDs, and invalid clips', () => {
    const pack = {
      format: 'jexra-library-pack',
      version: 1,
      kind: 'animations',
      createdAt: new Date().toISOString(),
      items: [
        BUILTIN_ANIM_CLIPS[0],
        makeCustomClip('dupClip'),
        makeCustomClip('dupClip'),
        { ...makeCustomClip('badClip'), frames: 2 },
        makeCustomClip('goodClip'),
      ],
    };

    const res = parseAndValidateAnimationsPack(JSON.stringify(pack), {
      builtinIds,
      existingCustomIds: new Set(),
    });
    expect(res.ok).toBe(true);
    expect(res.valid.map((c) => c.id)).toEqual(['dupClip', 'goodClip']);
    expect(res.skipped.map((s) => s.reason)).toEqual([
      'builtin_collision',
      'duplicate',
      'invalid',
    ]);
  });

  test('rejects wrong kind, oversized files, and >200 items', () => {
    const wrongKind = parseAndValidateAnimationsPack(
      JSON.stringify({
        format: 'jexra-library-pack',
        version: 1,
        kind: 'characters',
        createdAt: new Date().toISOString(),
        items: [],
      }),
      { builtinIds, existingCustomIds: new Set() }
    );
    expect(wrongKind.ok).toBe(false);

    const tooBig = parseAndValidateAnimationsPack('{}', {
      builtinIds,
      existingCustomIds: new Set(),
      fileSizeBytes: PACK_MAX_BYTES + 1,
    });
    expect(tooBig.ok).toBe(false);

    const tooMany = parseAndValidateAnimationsPack(
      JSON.stringify({
        format: 'jexra-library-pack',
        version: 1,
        kind: 'animations',
        createdAt: new Date().toISOString(),
        items: Array.from({ length: PACK_MAX_ITEMS + 1 }, (_, i) => makeCustomClip(`clip_${i}`)),
      }),
      { builtinIds, existingCustomIds: new Set() }
    );
    expect(tooMany.ok).toBe(false);
  });
});
