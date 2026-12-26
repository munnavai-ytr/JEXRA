import test from 'node:test';
import assert from 'node:assert/strict';
import {
  alignNarration,
  clearVoice,
  createRegistry,
  registerCoreModules,
  retimeSpec,
  skeletonFromPlan,
  updateVoiceSync,
  validateSpec,
} from '../lib/engine/index.ts';
import { normalizePlan } from '../lib/engine/plan/index.ts';

function makeRegistry() {
  const r = createRegistry();
  registerCoreModules(r);
  return r;
}

function makePlan() {
  return normalizePlan({
    v: 1,
    language: 'en',
    title: 'Solar Test',
    logline: 'A quick three-beat test plan.',
    format: { aspect: '9:16', durationSec: 15 },
    tone: 'calm',
    style: { look: 'minimal dark', palette: ['#6366f1', '#22d3ee'], pacing: 'medium' },
    beats: [
      { id: 'b1', title: 'Hook', seconds: 5, narration: 'Look at the glowing sun.', visuals: 'Glowing sphere.' },
      { id: 'b2', title: 'Orbit', seconds: 5, narration: 'Three planets orbit smoothly.', visuals: 'Orbiting rings.' },
      { id: 'b3', title: 'Outro', seconds: 5, narration: 'Harmony in motion.', visuals: 'Wide shot.' },
    ],
    needs: { characters: false, voice: 'user' },
    assumptions: ['Simple geometry'],
  }).plan;
}

test('retimeSpec produces a valid spec with 0 fixes, <= 60 s, clamped transitions, and voice asset', () => {
  const registry = makeRegistry();
  const plan = makePlan();
  const baseSpec = skeletonFromPlan(plan, { seed: 42 });
  const originalDurations = baseSpec.scenes.map((s) => s.dur);

  // Add an intentionally long transition to confirm clamping <= 40%
  baseSpec.scenes[1].transitionIn = { type: 'fade', dur: 1.5 };

  const align = alignNarration({
    beats: plan.beats.map((b) => ({ id: b.id, narration: b.narration })),
    segments: [
      { t0: 0.2, t1: 2.2 },
      { t0: 2.7, t1: 4.9 },
      { t0: 5.4, t1: 6.2 },
    ],
    pauses: [
      { t0: 2.2, t1: 2.7, dur: 0.5 },
      { t0: 4.9, t1: 5.4, dur: 0.5 },
    ],
    speechStart: 0.2,
    speechEnd: 6.2,
    locale: 'en',
  });

  const { spec: retimed } = retimeSpec(baseSpec, align, {
    assetId: 'voice-deadbeef',
    mime: 'audio/mp4',
    bytes: 123_456,
    audioDurationSec: 6.4,
    offsetSec: 0,
    gain: 1.1,
  });

  const checked = validateSpec(retimed, { registry });
  assert.equal(checked.ok, true);
  assert.deepEqual(checked.fixed, [], `expected 0 fixes, got: ${checked.fixed.join(', ')}`);
  assert.ok(checked.spec.meta.durationSec <= 60);
  assert.equal(checked.spec.audio.voice?.assetId, 'voice-deadbeef');
  assert.equal(checked.spec.audio.voice?.gain, 1.1);
  assert.equal(checked.spec.assets?.['voice-deadbeef']?.kind, 'voice');

  const sceneSum = checked.spec.scenes.reduce((a, s) => a + s.dur, 0);
  assert.ok(Math.abs(sceneSum - checked.spec.meta.durationSec) < 0.01);

  for (let i = 1; i < checked.spec.scenes.length; i += 1) {
    const sc = checked.spec.scenes[i];
    if (sc.transitionIn) {
      const limit = 0.4 * Math.min(checked.spec.scenes[i - 1].dur, sc.dur);
      assert.ok(sc.transitionIn.dur <= limit + 0.002);
    }
  }

  // Test clearVoice restores original durations & removes voice/assets
  const cleared = clearVoice(checked.spec, { plan, originalDurations });
  assert.equal(cleared.audio.voice, undefined);
  assert.equal(cleared.assets, undefined);
  assert.deepEqual(
    cleared.scenes.map((s) => s.dur),
    originalDurations
  );
  assert.ok((cleared.captions.words ?? []).length > 0);
  assert.equal(validateSpec(cleared, { registry }).ok, true);
});

test('retimeSpec falls back to index order when beatId is missing', () => {
  const plan = makePlan();
  const baseSpec = skeletonFromPlan(plan, { seed: 42 });
  baseSpec.scenes = baseSpec.scenes.map((sc) => ({ ...sc, beatId: undefined }));

  const align = alignNarration({
    beats: plan.beats.map((b) => ({ id: b.id, narration: b.narration })),
    segments: [
      { t0: 0, t1: 3 },
      { t0: 3.5, t1: 6.5 },
      { t0: 7, t1: 10 },
    ],
    pauses: [
      { t0: 3, t1: 3.5, dur: 0.5 },
      { t0: 6.5, t1: 7, dur: 0.5 },
    ],
    speechStart: 0,
    speechEnd: 10,
  });

  const { spec, report } = retimeSpec(baseSpec, align, {
    assetId: 'voice-11223344',
    mime: 'audio/mpeg',
    bytes: 50_000,
    audioDurationSec: 10,
  });
  assert.equal(report.usedIndexFallback, true);
  assert.ok(spec.meta.durationSec <= 60);
  assert.equal(spec.scenes.length, 3);
});

test('updateVoiceSync shifts from baseWords without cumulative drift', () => {
  const plan = makePlan();
  const baseSpec = skeletonFromPlan(plan, { seed: 42 });
  const baseWords = [
    { t0: 1.0, t1: 1.5, text: 'Hello' },
    { t0: 1.6, t1: 2.2, text: 'world' },
  ];
  const withVoice = retimeSpec(
    baseSpec,
    {
      words: baseWords,
      beatSpans: [
        { id: 'b1', t0: 0, t1: 5 },
        { id: 'b2', t0: 5, t1: 10 },
        { id: 'b3', t0: 10, t1: 15 },
      ],
      confidence: 0.9,
      notes: [],
    },
    { assetId: 'voice-abcd1234', mime: 'audio/wav', bytes: 8000, audioDurationSec: 15 }
  ).spec;

  let cur = updateVoiceSync(withVoice, baseWords, { offsetSec: 0.25 });
  cur = updateVoiceSync(cur, baseWords, { offsetSec: -0.1 });
  cur = updateVoiceSync(cur, baseWords, { offsetSec: 0.2 });
  assert.equal(cur.captions.words?.[0].t0, 1.2);
  assert.equal(cur.captions.words?.[1].t1, 2.4);
});
