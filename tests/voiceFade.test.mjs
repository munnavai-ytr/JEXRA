import test from 'node:test';
import assert from 'node:assert/strict';
import {
  applyFadeEnvelope,
  clampFadeSec,
  createRegistry,
  fadeGainAt,
  registerCoreModules,
  retimeSpec,
  skeletonFromPlan,
  updateVoiceFade,
  updateVoiceSync,
  validateSpec,
  VideoSpecSchema,
} from '../lib/engine/index.ts';
import { normalizePlan } from '../lib/engine/plan/index.ts';
import { isNoopChange } from '../lib/edit/noop.ts';
import { applyGainAndLimit, placeWithOffset } from '../lib/export/audioMix.ts';

function makeRegistry() {
  const r = createRegistry();
  registerCoreModules(r);
  return r;
}

function makeSpecWithVoice() {
  const plan = normalizePlan({
    v: 1,
    language: 'en',
    title: 'Fade Test',
    logline: 'A plan for testing voice fade.',
    format: { aspect: '9:16', durationSec: 15 },
    tone: 'calm',
    style: { look: 'minimal dark', palette: ['#6366f1', '#22d3ee'], pacing: 'medium' },
    beats: [
      { id: 'b1', title: 'Hook', seconds: 5, narration: 'Look at the sky.', visuals: 'Sky dome.' },
      { id: 'b2', title: 'Middle', seconds: 5, narration: 'Clouds drift slowly.', visuals: 'Moving clouds.' },
      { id: 'b3', title: 'Outro', seconds: 5, narration: 'Peaceful dusk.', visuals: 'Sunset shot.' },
    ],
    needs: { characters: false, voice: 'user' },
    assumptions: ['Simple geometry'],
  }).plan;
  const baseSpec = skeletonFromPlan(plan, { seed: 7 });
  const baseWords = [
    { t0: 1.0, t1: 1.6, text: 'Look' },
    { t0: 1.7, t1: 2.3, text: 'sky' },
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
    { assetId: 'voice-fade1234', mime: 'audio/wav', bytes: 12_000, audioDurationSec: 10, gain: 1.1, offsetSec: 0.2 }
  ).spec;
  return { baseSpec, withVoice, baseWords };
}

test('clampFadeSec clamps to 0..3 rounded to 0.1 and invalid values become 0', () => {
  assert.equal(clampFadeSec(Number.NaN), 0);
  assert.equal(clampFadeSec(undefined), 0);
  assert.equal(clampFadeSec(-2), 0);
  assert.equal(clampFadeSec(9), 3);
  assert.equal(clampFadeSec(1.26), 1.3);
  assert.equal(clampFadeSec(0), 0);
});

test('fadeGainAt computes linear fade-in, fade-out, unknown duration, and overlap', () => {
  assert.equal(fadeGainAt(0, 10, 2, 0), 0);
  assert.equal(fadeGainAt(1, 10, 2, 0), 0.5);
  assert.equal(fadeGainAt(2, 10, 2, 0), 1);
  assert.equal(fadeGainAt(5, 10, 2, 0), 1);

  assert.equal(fadeGainAt(8, 10, 0, 2), 1);
  assert.equal(fadeGainAt(9, 10, 0, 2), 0.5);
  assert.equal(fadeGainAt(10, 10, 0, 2), 0);

  assert.equal(fadeGainAt(0, 10, 0, 0), 1);
  assert.equal(fadeGainAt(5, 10, 0, 0), 1);
  assert.equal(fadeGainAt(10, 10, 0, 0), 1);

  // Unknown / NaN duration skips fade-out
  assert.equal(fadeGainAt(5, Number.NaN, 0, 2), 1);
  assert.equal(fadeGainAt(1, Number.NaN, 2, 2), 0.5);

  // Overlapping fades pick the smaller value
  assert.equal(fadeGainAt(0.5, 2, 1.5, 1.5), Math.min(0.5 / 1.5, 1.5 / 1.5));
  assert.equal(fadeGainAt(1.0, 2, 1.5, 1.5), 1.0 / 1.5);
  assert.equal(fadeGainAt(1.5, 2, 1.5, 1.5), Math.min(1.5 / 1.5, 0.5 / 1.5));
});

test('applyFadeEnvelope returns same instance when Off and matches naive loop on active fades', () => {
  const sr = 8000;
  const samples = new Float32Array(sr);
  for (let i = 0; i < samples.length; i += 1) {
    samples[i] = 0.2 + 0.6 * (i / (samples.length - 1));
  }

  // Zero fades return the exact same array instance
  assert.equal(applyFadeEnvelope(samples, sr, 0, 0), samples);

  // Active fade-in + fade-out without mutating input
  const copy = Float32Array.from(samples);
  const fin = 0.3;
  const fout = 0.4;
  const out = applyFadeEnvelope(samples, sr, fin, fout);
  assert.notEqual(out, samples);
  assert.equal(out.length, samples.length);
  assert.deepEqual(samples, copy);

  const dur = samples.length / sr;
  for (let i = 0; i < samples.length; i += 1) {
    const expected = samples[i] * fadeGainAt(i / sr, dur, fin, fout);
    assert.ok(Math.abs(out[i] - expected) < 1e-7, `mismatch at sample ${i}: ${out[i]} vs ${expected}`);
  }
  assert.equal(out[0], 0);
  assert.ok(Math.abs(out[out.length - 1]) < 0.001);

  // Overlapping head and tail (fadeIn + fadeOut > 1 s) never double-multiply
  const overlapIn = 0.8;
  const overlapOut = 0.8;
  const overlapOutArr = applyFadeEnvelope(samples, sr, overlapIn, overlapOut);
  for (let i = 0; i < samples.length; i += 1) {
    const expected = samples[i] * fadeGainAt(i / sr, dur, overlapIn, overlapOut);
    assert.ok(
      Math.abs(overlapOutArr[i] - expected) < 1e-7,
      `overlap mismatch at sample ${i}: ${overlapOutArr[i]} vs ${expected}`
    );
  }
});

test('updateVoiceFade preserves other fields, omits 0 keys, and survives updateVoiceSync', () => {
  const { baseSpec, withVoice, baseWords } = makeSpecWithVoice();

  // No voice returns exact same spec
  assert.equal(updateVoiceFade(baseSpec, { fadeInSec: 1 }), baseSpec);

  // Applies & clamps values without touching timing, gain, offset, or captions
  const faded = updateVoiceFade(withVoice, { fadeInSec: 1.26, fadeOutSec: 9 });
  assert.equal(faded.audio.voice?.fadeInSec, 1.3);
  assert.equal(faded.audio.voice?.fadeOutSec, 3);
  assert.equal(faded.audio.voice?.assetId, withVoice.audio.voice?.assetId);
  assert.equal(faded.audio.voice?.gain, withVoice.audio.voice?.gain);
  assert.equal(faded.audio.voice?.offsetSec, withVoice.audio.voice?.offsetSec);
  assert.deepEqual(faded.captions, withVoice.captions);
  assert.deepEqual(faded.scenes, withVoice.scenes);
  assert.equal(faded.meta.durationSec, withVoice.meta.durationSec);

  // Setting to 0 omits the key
  const clearedIn = updateVoiceFade(faded, { fadeInSec: 0 });
  assert.equal('fadeInSec' in (clearedIn.audio.voice ?? {}), false);
  assert.equal(clearedIn.audio.voice?.fadeOutSec, 3);

  // Calling updateVoiceSync afterwards preserves fade fields
  const synced = updateVoiceSync(faded, baseWords, { offsetSec: -0.1, gain: 0.9 });
  assert.equal(synced.audio.voice?.fadeInSec, 1.3);
  assert.equal(synced.audio.voice?.fadeOutSec, 3);
  assert.equal(synced.audio.voice?.offsetSec, -0.1);
  assert.equal(synced.audio.voice?.gain, 0.9);
});

test('VideoSpecSchema and validateSpec keep/clamp fades and strip unknown voice keys', () => {
  const registry = makeRegistry();
  const { withVoice } = makeSpecWithVoice();

  // Without fades: deep-equal before/after validate
  const baselineCheck = validateSpec(withVoice, { registry });
  assert.equal(baselineCheck.ok, true);
  assert.deepEqual(baselineCheck.spec.audio.voice, withVoice.audio.voice);

  // Valid fadeInSec parses with strict schema
  const validSpec = updateVoiceFade(withVoice, { fadeInSec: 1.5 });
  assert.equal(VideoSpecSchema.safeParse(validSpec).success, true);

  // Over-range fadeInSec clamped to 3 with a fixed entry; unknown key stripped
  const rawDirty = structuredClone(withVoice);
  rawDirty.audio.voice.fadeInSec = 9;
  rawDirty.audio.voice.bogusField = 'drop-me';
  const dirtyCheck = validateSpec(rawDirty, { registry });
  assert.equal(dirtyCheck.ok, true);
  assert.equal(dirtyCheck.spec.audio.voice?.fadeInSec, 3);
  assert.equal('bogusField' in (dirtyCheck.spec.audio.voice ?? {}), false);
  assert.ok(dirtyCheck.fixed.some((msg) => msg.toLowerCase().includes('fadein')));
});

test('isNoopChange detects fade changes and treats absent and 0 as equal', () => {
  const { withVoice } = makeSpecWithVoice();

  const fadeInChanged = updateVoiceFade(withVoice, { fadeInSec: 0.5 });
  assert.equal(isNoopChange({ spec: withVoice }, { spec: fadeInChanged }), false);

  const fadeOutChanged = updateVoiceFade(withVoice, { fadeOutSec: 0.5 });
  assert.equal(isNoopChange({ spec: withVoice }, { spec: fadeOutChanged }), false);

  const explicitZero = structuredClone(withVoice);
  explicitZero.audio.voice.fadeInSec = 0;
  explicitZero.audio.voice.fadeOutSec = 0;
  assert.equal(isNoopChange({ spec: withVoice }, { spec: explicitZero }), true);
  assert.equal(
    isNoopChange(
      { spec: fadeInChanged },
      { spec: updateVoiceFade(withVoice, { fadeInSec: 0.5 }) }
    ),
    true
  );
});

test('export parity: 0/0 fade through applyFadeEnvelope -> applyGainAndLimit -> placeWithOffset is identical', () => {
  const sr = 8000;
  const raw = new Float32Array(sr);
  for (let i = 0; i < raw.length; i += 1) {
    raw[i] = -0.8 + 1.6 * (i / (raw.length - 1));
  }
  const gain = 1.2;
  const offsetSec = 0.1;
  const totalSec = 1.2;

  const withFadeZero = placeWithOffset(
    applyGainAndLimit(applyFadeEnvelope(raw, sr, 0, 0), gain),
    sr,
    offsetSec,
    totalSec
  );
  const withoutFade = placeWithOffset(applyGainAndLimit(raw, gain), sr, offsetSec, totalSec);
  assert.deepEqual(withFadeZero, withoutFade);
});
