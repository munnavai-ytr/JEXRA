import { describe, expect, test } from 'bun:test';
import { PaletteSchema } from '../lib/shortkit/library/worlds/types.ts';
import {
  STUDIO_PALETTE_EXAMPLE,
  checkPaletteHarmony,
  createPalette,
} from '../lib/shortkit/studio/index.ts';

describe('studioPalette', () => {
  test('worked example palette passes PaletteSchema and harmony checks', () => {
    const parsed = PaletteSchema.safeParse(STUDIO_PALETTE_EXAMPLE);
    expect(parsed.success).toBe(true);
    const harm = checkPaletteHarmony(STUDIO_PALETTE_EXAMPLE);
    expect(harm.ok).toBe(true);
    expect(harm.hueFamilies).toBeLessThanOrEqual(3);
    expect(harm.maxLargeSurfaceSat).toBeLessThanOrEqual(0.65);
  });

  test('createPalette repairs overly saturated/clashing palette', async () => {
    const neonBad = JSON.stringify({
      ...STUDIO_PALETTE_EXAMPLE,
      id: 'badClash',
      base: '#FF0000',
      base2: '#00FF00',
      ground: '#FF0202',
      ground2: '#0000FF',
      roof: '#FF00FF',
      trim: '#FF0505',
    });
    const replies = [neonBad, JSON.stringify(STUDIO_PALETTE_EXAMPLE)];
    let idx = 0;
    const llm = {
      async complete() {
        return replies[idx++];
      },
    };
    const res = await createPalette({ description: 'monsoon dusk moody stone' }, { llm });
    expect(res.usedFallback).toBe(false);
    expect(res.calls).toBe(2);
    expect(res.harmony.ok).toBe(true);
  });

  test('createPalette falls back to mood-matched builtin palette on failure', async () => {
    const llm = {
      async complete() {
        return 'broken output';
      },
    };
    const night = await createPalette({ description: 'dark neon midnight city' }, { llm });
    expect(night.usedFallback).toBe(true);
    expect(night.palette.id).toBe('nightNeon');

    const forest = await createPalette({ description: 'deep pine forest moss' }, { llm });
    expect(forest.usedFallback).toBe(true);
    expect(forest.palette.id).toBe('deepForest');
  });
});
