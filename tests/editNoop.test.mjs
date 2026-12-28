import test from 'node:test';
import assert from 'node:assert/strict';
import { canonicalStableJson, isNoopChange } from '../lib/edit/noop.ts';

function makeSpec(overrides = {}) {
  return {
    v: 1,
    meta: {
      id: 'proj_1',
      title: 'Demo',
      aspect: '9:16',
      width: 720,
      height: 1280,
      fps: 30,
      durationSec: 8,
      seed: 42,
    },
    palette: { bg: '#0f172a', primary: '#38bdf8', accent: '#f59e0b' },
    scenes: [
      {
        id: 's1',
        beatId: 'b1',
        start: 0,
        dur: 4,
        background: '#0f172a',
        camera: { pos: [0, 1.5, 5], lookAt: [0, 0.5, 0], fov: 42 },
        nodes: [],
      },
    ],
    captions: { mode: 'words', stylePreset: 'default', words: [] },
    audio: {},
    ...overrides,
  };
}

function makePlan(overrides = {}) {
  return {
    v: 1,
    language: 'en',
    title: 'Demo',
    logline: 'Demo logline',
    format: { aspect: '9:16', durationSec: 8 },
    tone: 'calm',
    style: { look: 'Studio', palette: ['#0f172a'], pacing: 'medium' },
    beats: [
      {
        id: 'b1',
        title: 'Intro',
        seconds: 4,
        narration: 'Hello world.',
        visuals: 'Floating cube',
      },
    ],
    needs: { characters: false, voice: 'none' },
    assumptions: [],
    ...overrides,
  };
}

test('canonicalStableJson is invariant to key ordering and undefined fields', () => {
  const a = { z: 1, a: { y: 2, x: undefined, b: 3 } };
  const b = { a: { b: 3, y: 2 }, z: 1 };
  assert.equal(canonicalStableJson(a), canonicalStableJson(b));
});

test('isNoopChange detects identical states ignoring volatile meta ids', () => {
  const before = { spec: makeSpec(), plan: makePlan() };
  const after = {
    spec: makeSpec({
      meta: {
        id: 'proj_2_volatile',
        title: 'Demo',
        aspect: '9:16',
        width: 720,
        height: 1280,
        fps: 30,
        durationSec: 8,
        seed: 42,
      },
    }),
    plan: makePlan(),
  };
  assert.equal(isNoopChange(before, after), true);
});

test('isNoopChange treats undefined stylePreset as default and detects real changes', () => {
  const a = makeSpec({ captions: { mode: 'words', words: [] } });
  const b = makeSpec({ captions: { mode: 'words', stylePreset: 'default', words: [] } });
  assert.equal(isNoopChange({ spec: a }, { spec: b }), true);

  const c = makeSpec({ captions: { mode: 'words', stylePreset: 'l-yellow-lower', words: [] } });
  assert.equal(isNoopChange({ spec: a }, { spec: c }), false);

  const d = makeSpec();
  d.scenes[0].background = '#123456';
  assert.equal(isNoopChange({ spec: a }, { spec: d }), false);
});
