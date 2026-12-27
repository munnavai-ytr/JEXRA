import test from 'node:test';
import assert from 'node:assert/strict';
import { digestProjectForTraining, MAX_VIDEO_DIGEST_CHARS } from '../lib/packs/train/digest.ts';

function makePlan(beatCount = 3) {
  return {
    v: 1,
    language: 'en',
    title: 'Solar Lantern Demo',
    logline: 'Quick look at how a collapsible lantern charges in daylight.',
    format: { aspect: '9:16', durationSec: 24 },
    tone: 'warm and crisp',
    style: {
      look: 'Clean matte dark tabletop with warm amber glow.',
      palette: ['#0b1220', '#f59e0b', '#f8fafc'],
      pacing: 'medium',
    },
    beats: Array.from({ length: beatCount }, (_, i) => ({
      id: `secret-beat-id-${i}`,
      title: `Beat ${i + 1}`,
      seconds: 4,
      narration: 'Here is a sample narration sentence that goes on long enough to test clipping at eighty characters safely.',
      visuals: 'A bright amber lantern unfolds at center frame while warm light rings expand outward over a clean dark studio pedestal surface.',
      camera: 'Gentle push-in',
    })),
    needs: { characters: false, voice: 'tts' },
    assumptions: ['Vertical framing'],
  };
}

function makeSpec(sceneCount = 3) {
  return {
    v: 1,
    meta: {
      id: 'proj_secret_12345',
      title: 'Solar Lantern Demo',
      aspect: '9:16',
      width: 1080,
      height: 1920,
      fps: 30,
      durationSec: 12,
      seed: 42,
      planRef: 'plan_secret_98765',
    },
    palette: { bg: '#0b1220', colors: ['#f59e0b', '#f8fafc'] },
    scenes: Array.from({ length: sceneCount }, (_, i) => ({
      id: `scene_secret_${i}`,
      beatId: `secret-beat-id-${i}`,
      start: i * 4,
      dur: 4,
      transitionIn: { type: 'fade', dur: 0.4 },
      camera: {
        fovDeg: 40,
        pos: {
          keys: [
            { t: 0, v: [0, 2, 10] },
            { t: 4, v: [0, 2, 5] },
          ],
        },
        target: [0, 0, 0],
      },
      nodes: [
        {
          id: `node_secret_${i}`,
          module: 'primitive',
          props: { shape: 'cylinder' },
          behaviors: [{ type: 'spin', axis: 'y', rps: 0.25 }],
        },
      ],
      effects: [{ module: 'fx.bloom', props: {} }],
    })),
    captions: { mode: 'none' },
    audio: {},
  };
}

test('digestProjectForTraining is deterministic, includes engine summary, and excludes IDs', () => {
  const plan = makePlan(2);
  const spec = makeSpec(2);
  const digestA = digestProjectForTraining(plan, spec);
  const digestB = digestProjectForTraining(plan, spec);

  assert.equal(digestA, digestB);
  assert.ok(digestA.includes('Solar Lantern Demo'));
  assert.ok(digestA.includes('primitivex1'));
  assert.ok(digestA.includes('cylinder'));
  assert.ok(digestA.includes('spin'));
  assert.ok(digestA.includes('fx.bloom'));
  assert.ok(digestA.includes('medium'));

  assert.equal(digestA.includes('proj_secret_12345'), false);
  assert.equal(digestA.includes('plan_secret_98765'), false);
  assert.equal(digestA.includes('scene_secret_0'), false);
  assert.equal(digestA.includes('node_secret_0'), false);
  assert.equal(digestA.includes('secret-beat-id-0'), false);
});

test('digestProjectForTraining clips long projects strictly within 2500 characters', () => {
  const bigPlan = makePlan(14);
  const bigSpec = makeSpec(14);
  const digest = digestProjectForTraining(bigPlan, bigSpec);

  assert.ok(digest.length <= MAX_VIDEO_DIGEST_CHARS, `Expected <= 2500, got ${digest.length}`);
});
