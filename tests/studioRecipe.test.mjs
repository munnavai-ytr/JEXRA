import { describe, expect, test } from 'bun:test';
import { checkWorld } from '../lib/shortkit/library/worlds/check.ts';
import { WORLD_LIMITS } from '../lib/shortkit/library/worlds/types.ts';
import {
  STUDIO_WORLD_EXAMPLES,
  StudioWorldRecipeSchema,
  autoAnchors,
  ensureDefaultStillCams,
  ensureGround,
  ensureNightLife,
  makeStudioId,
  recipeToWorld,
} from '../lib/shortkit/studio/index.ts';

describe('studioRecipe', () => {
  test('all 4 worked examples pass Zod, recipeToWorld, checkWorld, score >= 75, and WORLD_LIMITS', () => {
    expect(STUDIO_WORLD_EXAMPLES.length).toBe(4);
    for (const ex of STUDIO_WORLD_EXAMPLES) {
      const zRes = StudioWorldRecipeSchema.safeParse(ex.recipe);
      expect(zRes.success).toBe(true);

      const built = recipeToWorld(ex.recipe, { placeKey: ex.placeKey, createdBy: 'ai' });
      expect(built.ok).toBe(true);
      expect(built.world).toBeDefined();
      expect(built.quality).toBeDefined();
      expect(built.quality.score).toBeGreaterThanOrEqual(75);

      const checked = checkWorld(built.world);
      expect(checked.ok).toBe(true);
      expect(checked.issues.filter((i) => i.severity === 'error')).toEqual([]);
      expect(checked.stats.triangles).toBeLessThanOrEqual(WORLD_LIMITS.maxTriangles);
      expect(checked.stats.pieces).toBeLessThanOrEqual(WORLD_LIMITS.maxPieces);
      expect(built.world.source).toBe('ai');
      expect(built.world.storyReady).toBe(false);
      expect(built.world.meta?.placeKey).toBe(ex.placeKey);
      expect(built.world.meta?.recipeHash).toBeTruthy();
      expect(built.world.id).toMatch(/^[a-z][a-z0-9_]{1,23}$/);
    }
  });

  test('makeStudioId is deterministic and matches WORLD_ID_RE', () => {
    const a = makeStudioId('ai', 'bakery:abc');
    const b = makeStudioId('ai', 'bakery:abc');
    const c = makeStudioId('ai', 'alley:xyz');
    expect(a).toBe(b);
    expect(a).not.toBe(c);
    expect(a).toMatch(/^[a-z][a-z0-9_]{1,23}$/);
  });

  test('rejects unknown fields, excessive ref count, and missing compose bounds', () => {
    const badExtra = StudioWorldRecipeSchema.safeParse({
      ...STUDIO_WORLD_EXAMPLES[0].recipe,
      unexpectedScript: 'alert(1)',
    });
    expect(badExtra.success).toBe(false);

    const tooManyRefs = Array.from({ length: 42 }, (_, i) => ({
      t: 'ref',
      generator: 'tree',
      seed: i + 1,
    }));
    const badRefs = StudioWorldRecipeSchema.safeParse({
      mode: 'compose',
      name: 'Forest Flood',
      blurb: 'Too many refs test.',
      tags: ['outdoor', 'forest'],
      hours: ['afternoon'],
      bounds: { x: [-10, 10], z: [-10, 10] },
      nodes: tooManyRefs,
    });
    expect(badRefs.success).toBe(false);

    const missingBounds = StudioWorldRecipeSchema.safeParse({
      mode: 'compose',
      name: 'No Bounds',
      blurb: 'Missing bounds test.',
      tags: ['outdoor'],
      hours: ['afternoon'],
      nodes: [{ t: 'ref', generator: 'tree', seed: 1 }],
    });
    expect(missingBounds.success).toBe(false);
  });

  test('pure helpers ensureGround, ensureNightLife, autoAnchors, and ensureDefaultStillCams work cleanly', () => {
    const bare = {
      version: 1,
      id: 'bare_test',
      name: 'Bare',
      blurb: 'Minimal world.',
      tags: ['outdoor', 'night'],
      hours: ['night'],
      bounds: { x: [-8, 8], z: [-8, 8] },
      materials: { stone: { color: '#777777' } },
      nodes: [{ t: 'prim', shape: 'box', size: [1, 1, 1], pos: [0, 0.5, 0], mat: 'stone' }],
      anchors: [],
      source: 'ai',
    };
    const g = ensureGround(bare);
    expect(g.fixed.length).toBeGreaterThan(0);
    const n = ensureNightLife(g.world);
    expect(n.fixed.length).toBeGreaterThan(0);
    const a = autoAnchors(n.world, 6);
    expect(a.world.anchors.length).toBeGreaterThanOrEqual(4);
    const c = ensureDefaultStillCams(a.world);
    expect(c.world.stillCams?.length).toBe(3);
  });
});
