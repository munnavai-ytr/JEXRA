import { describe, expect, test } from 'bun:test';
import { checkProp, parsePropDef } from '../lib/shortkit/library/props/types.ts';
import {
  STUDIO_PROP_EXAMPLES,
  checkPropLookRules,
  createProp,
} from '../lib/shortkit/studio/index.ts';

describe('studioProp', () => {
  test('worked teapot and lantern examples pass Zod, checkProp, and E4.1 look rules', () => {
    expect(STUDIO_PROP_EXAMPLES.length).toBe(2);
    for (const prop of STUDIO_PROP_EXAMPLES) {
      const zRes = parsePropDef(prop);
      expect(zRes.ok).toBe(true);
      const issues = checkProp(prop);
      expect(issues).toEqual([]);
      const look = checkPropLookRules(prop);
      expect(look.ok).toBe(true);
      expect(look.stats.parts).toBeGreaterThanOrEqual(6);
      expect(look.stats.shapes).toBeGreaterThanOrEqual(3);
      expect(look.stats.colors).toBeGreaterThanOrEqual(3);
      expect(look.stats.depthRatio).toBeGreaterThanOrEqual(0.25);
    }
  });

  test('createProp repairs a too-simple box prop into a valid rich prop', async () => {
    const simpleBad = JSON.stringify({
      version: 1,
      id: 'badCube',
      name: 'Bad Cube',
      blurb: 'Single flat cube.',
      category: 'misc',
      tags: ['test'],
      height: 0.4,
      storyReady: false,
      source: 'ai',
      parts: [{ shape: 'box', size: [0.4, 0.4, 0.02], pos: [0, 0.2, 0], color: '#888888' }],
    });
    const replies = [simpleBad, JSON.stringify(STUDIO_PROP_EXAMPLES[0])];
    let idx = 0;
    const llm = {
      async complete() {
        return replies[idx++];
      },
    };
    const res = await createProp({ description: 'ceramic teapot' }, { llm });
    expect(res.usedFallback).toBe(false);
    expect(res.calls).toBe(2);
    expect(res.look.ok).toBe(true);
    expect(res.prop.source).toBe('ai');
  });

  test('createProp falls back to builtin prop when LLM fails', async () => {
    const llm = {
      async complete() {
        return 'not json';
      },
    };
    const res = await createProp({ description: 'wooden bucket' }, { llm });
    expect(res.usedFallback).toBe(true);
    expect(res.prop.id).toBeTruthy();
  });
});
