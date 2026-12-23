import { describe, expect, test } from 'bun:test';
import { LlmError } from '../lib/shortkit/llm/openrouter.ts';
import {
  STUDIO_LIMITS,
  STUDIO_WORLD_EXAMPLES,
  createWorld,
  recipeToWorld,
} from '../lib/shortkit/studio/index.ts';

function makeFakeLibrary(worlds = []) {
  const savedWorlds = [...worlds];
  return {
    savedWorlds,
    async listWorlds() {
      return [...savedWorlds];
    },
    async saveWorld(w) {
      savedWorlds.push(w);
    },
    async listProps() {
      return [];
    },
    async saveProp() {},
    async listPalettes() {
      return [];
    },
    async savePalette() {},
  };
}

function makeScriptedLlm(replies) {
  let i = 0;
  const requests = [];
  return {
    requests,
    async complete(req) {
      requests.push(req);
      const next = replies[Math.min(i, replies.length - 1)];
      i += 1;
      if (typeof next === 'function') return next(req);
      if (next instanceof Error) throw next;
      return String(next);
    },
  };
}

describe('studioCreateWorld', () => {
  test('reuses saved world matching placeKey with 0 LLM calls', async () => {
    const built = recipeToWorld(STUDIO_WORLD_EXAMPLES[0].recipe, {
      placeKey: 'bakery_saved',
    });
    const lib = makeFakeLibrary([built.world]);
    const llm = makeScriptedLlm([]);
    const res = await createWorld(
      { description: 'my bakery', placeKey: 'bakery_saved' },
      { llm, library: lib }
    );
    expect(res.reusedFromLibrary).toBe(true);
    expect(res.calls).toBe(0);
    expect(llm.requests.length).toBe(0);
    expect(res.world.id).toBe(built.world.id);
  });

  test('happy path: plan + compose returns valid high-scoring AI world within budget', async () => {
    const planJson = JSON.stringify({
      mode: 'compose',
      palette: 'nightNeon',
      lighting: { base: 'night', weather: 'storm' },
      hours: ['night'],
      generators: ['road', 'shopFront', 'fence', 'lampPost', 'tree'],
    });
    const composeJson = `<think>planning layout</think>\n\`\`\`json\n${JSON.stringify(STUDIO_WORLD_EXAMPLES[1].recipe)}\n\`\`\``;
    const llm = makeScriptedLlm([planJson, composeJson]);
    const res = await createWorld(
      { description: 'rainy neon alley at night', placeKey: 'test_alley' },
      { llm, library: makeFakeLibrary() }
    );
    expect(res.usedFallback).toBe(false);
    expect(res.calls).toBeLessThanOrEqual(STUDIO_LIMITS.maxTotalCallsPerWorld);
    expect(res.charsSent).toBeLessThanOrEqual(STUDIO_LIMITS.maxTotalCharsSentPerWorld);
    expect(res.quality.score).toBeGreaterThanOrEqual(75);
    expect(res.world.source).toBe('ai');
    expect(res.world.storyReady).toBe(false);
  });

  test('repair loop recovers from invalid compose JSON', async () => {
    const planJson = JSON.stringify({
      mode: 'compose',
      palette: 'deepForest',
      lighting: { base: 'night', weather: 'clear' },
      hours: ['night'],
      generators: ['campsite', 'tree', 'rockCluster', 'lampPost'],
    });
    const badCompose = '{"mode":"compose","name":"Broken","nodes":[';
    const fixedCompose = JSON.stringify(STUDIO_WORLD_EXAMPLES[3].recipe);
    const llm = makeScriptedLlm([planJson, badCompose, fixedCompose]);
    const res = await createWorld(
      { description: 'hilltop campsite under stars' },
      { llm, library: makeFakeLibrary() }
    );
    expect(res.usedFallback).toBe(false);
    expect(res.calls).toBe(3);
    expect(res.quality.score).toBeGreaterThanOrEqual(75);
  });

  test('falls back safely to built-in template when LLM always returns junk', async () => {
    const llm = makeScriptedLlm(['not json at all', 'still broken', 'nope', 'nope', 'nope', 'nope']);
    const res = await createWorld(
      { description: 'quiet indoor bakery room', indoor: true },
      { llm, library: makeFakeLibrary() }
    );
    expect(res.usedFallback).toBe(true);
    expect(res.mode).toBe('library');
    expect(res.world.id).toBe('home_living');
    expect(res.calls).toBeLessThanOrEqual(STUDIO_LIMITS.maxTotalCallsPerWorld);
  });

  test('rethrows fatal auth and credits errors without swallowing', async () => {
    const authLlm = makeScriptedLlm([new LlmError('auth', 'Invalid key', 401)]);
    await expect(
      createWorld({ description: 'a sunny park' }, { llm: authLlm, library: makeFakeLibrary() })
    ).rejects.toThrow();

    const creditLlm = makeScriptedLlm([new LlmError('credits', 'Out of credits', 402)]);
    await expect(
      createWorld({ description: 'a sunny park' }, { llm: creditLlm, library: makeFakeLibrary() })
    ).rejects.toThrow();
  });

  test('stops immediately when AbortSignal is aborted', async () => {
    const ac = new AbortController();
    ac.abort();
    const llm = makeScriptedLlm([JSON.stringify(STUDIO_WORLD_EXAMPLES[0].recipe)]);
    await expect(
      createWorld(
        { description: 'bakery morning', signal: ac.signal },
        { llm, library: makeFakeLibrary() }
      )
    ).rejects.toThrow();
    expect(llm.requests.length).toBe(0);
  });
});
