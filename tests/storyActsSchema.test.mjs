import { describe, expect, test } from 'bun:test';
import { ACT, ActSchema, WALK_STYLE, parseSpec } from '../lib/shortkit/spec/schema';
import { SAMPLE_SPECS } from '../lib/shortkit/spec/samples';
import { isStoryReadyAnimClip, listStoryActClips } from '../lib/shortkit/library/animations/registry';

const CLASSIC_8 = ['walk', 'point', 'look', 'turn', 'wave', 'nod', 'shakeHead', 'carry'];
const PROP_CLIPS = [
  'pickUp',
  'holdUp',
  'throw',
  'hitDown',
  'pour',
  'lookThrough',
  'usePhone',
  'climbLadder',
];

describe('storyActsSchema', () => {
  test('keeps the classic 8 acts first in exact order and totals 35 acts', () => {
    expect(ACT.slice(0, 8)).toEqual(CLASSIC_8);
    expect(ACT.length).toBe(35);
    expect(WALK_STYLE).toEqual(['run', 'sneak', 'crawl']);
  });

  test('accepts every story-ready stationary clip and walk style', () => {
    const storyClips = listStoryActClips();
    for (const clip of storyClips) {
      expect(isStoryReadyAnimClip(clip.id)).toBe(true);
      if (clip.category === 'locomotion') {
        expect(WALK_STYLE).toContain(clip.id);
        expect(
          ActSchema.safeParse({ actor: 'a', do: 'walk', to: 'barrel', style: clip.id }).success
        ).toBe(true);
      } else {
        expect(ACT).toContain(clip.id);
        expect(ActSchema.safeParse({ actor: 'a', do: clip.id }).success).toBe(true);
      }
    }
  });

  test('rejects every prop-dependent clip ID and unknown walk style', () => {
    for (const propId of PROP_CLIPS) {
      expect(isStoryReadyAnimClip(propId)).toBe(false);
      expect(ACT).not.toContain(propId);
      expect(ActSchema.safeParse({ actor: 'a', do: propId }).success).toBe(false);
    }
    expect(
      ActSchema.safeParse({ actor: 'a', do: 'walk', to: 'barrel', style: 'climbLadder' }).success
    ).toBe(false);
  });

  test('all existing sample ShortSpecs still parse cleanly', () => {
    for (const sample of SAMPLE_SPECS) {
      const parsed = parseSpec(sample);
      expect(parsed.ok).toBe(true);
    }
  });
});
