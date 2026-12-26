import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createRegistry,
  registerCoreModules,
  SAMPLE_ORBIT_CUBE,
  SAMPLE_THREE_SCENE,
  VideoSpecSchema,
} from '../lib/engine/index.ts';

test('samples 1 and 2 parse cleanly under strict VideoSpecSchema', () => {
  assert.equal(VideoSpecSchema.safeParse(SAMPLE_ORBIT_CUBE).success, true);
  assert.equal(VideoSpecSchema.safeParse(SAMPLE_THREE_SCENE).success, true);
});

test('schema rejects unknown keys, NaN, out-of-range, non-increasing keys, depth > 6, and > 150 nodes', () => {
  // Unknown key
  const unknown = { ...SAMPLE_ORBIT_CUBE, unexpected: true };
  assert.equal(VideoSpecSchema.safeParse(unknown).success, false);

  // NaN
  const nanSpec = structuredClone(SAMPLE_ORBIT_CUBE);
  nanSpec.scenes[0].camera.fovDeg = Number.NaN;
  assert.equal(VideoSpecSchema.safeParse(nanSpec).success, false);

  // Out of range
  const oor = structuredClone(SAMPLE_ORBIT_CUBE);
  oor.scenes[0].camera.fovDeg = 120;
  assert.equal(VideoSpecSchema.safeParse(oor).success, false);

  // Non-increasing keyframes
  const badKeys = structuredClone(SAMPLE_ORBIT_CUBE);
  badKeys.scenes[0].camera.pos = {
    keys: [
      { t: 1, v: [0, 1, 3] },
      { t: 1, v: [1, 1, 3] },
    ],
  };
  assert.equal(VideoSpecSchema.safeParse(badKeys).success, false);

  // Depth > 6
  const deep = structuredClone(SAMPLE_ORBIT_CUBE);
  let node = { id: 'd7', module: 'group', props: {} };
  for (let i = 6; i >= 1; i -= 1) {
    node = { id: `d${i}`, module: 'group', props: {}, children: [node] };
  }
  deep.scenes[0].nodes = [node];
  assert.equal(VideoSpecSchema.safeParse(deep).success, false);

  // > 150 nodes
  const tooMany = structuredClone(SAMPLE_ORBIT_CUBE);
  tooMany.scenes[0].nodes = Array.from({ length: 151 }, (_, i) => ({
    id: `n${i}`,
    module: 'group',
    props: {},
  }));
  assert.equal(VideoSpecSchema.safeParse(tooMany).success, false);
});

test('product rules: no text/title/label modules, no sfx/music fields, and only 9:16 aspect', () => {
  const reg = createRegistry();
  registerCoreModules(reg);
  for (const forbidden of ['text', 'title', 'label', 'heading', 'subtitle']) {
    assert.equal(reg.has(forbidden), false);
  }

  const withMusic = structuredClone(SAMPLE_ORBIT_CUBE);
  withMusic.audio = { music: { assetId: 'm1' } };
  assert.equal(VideoSpecSchema.safeParse(withMusic).success, false);

  const withSfx = structuredClone(SAMPLE_ORBIT_CUBE);
  withSfx.audio = { sfx: [{ assetId: 's1' }] };
  assert.equal(VideoSpecSchema.safeParse(withSfx).success, false);

  const wrongAspect = structuredClone(SAMPLE_ORBIT_CUBE);
  wrongAspect.meta.aspect = '16:9';
  assert.equal(VideoSpecSchema.safeParse(wrongAspect).success, false);
});
