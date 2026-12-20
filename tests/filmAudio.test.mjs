import test from 'node:test';
import assert from 'node:assert/strict';

import { rmsEnvelopeDb } from '../lib/film/audio/envelope.ts';
import { detectSpeech } from '../lib/film/audio/pauses.ts';
import { buildPeaks } from '../lib/film/audio/peaks.ts';
import { alignScript } from '../lib/film/audio/align.ts';
import { moveBoundary, snapBoundaryToNearestPause } from '../lib/film/audio/nudge.ts';

function synthSignal(sampleRate, totalSec, segments, noiseAmp = 0.002) {
  const total = Math.round(sampleRate * totalSec);
  const buf = new Float32Array(total);
  // Deterministic pseudo-random low-level background noise
  let seed = 1337;
  for (let i = 0; i < total; i += 1) {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    const r = (seed / 0xffffffff) * 2 - 1;
    buf[i] = r * noiseAmp;
  }
  for (const seg of segments) {
    const start = Math.round(seg.start * sampleRate);
    const end = Math.min(total, Math.round(seg.end * sampleRate));
    const amp = seg.amp ?? 0.3;
    const freq = seg.freq ?? 220;
    for (let i = start; i < end; i += 1) {
      buf[i] += Math.sin((2 * Math.PI * freq * i) / sampleRate) * amp;
    }
  }
  return buf;
}

test('rmsEnvelopeDb + detectSpeech finds pauses within ±60 ms on synthetic bursts', () => {
  const sr = 8000;
  const bursts = [
    { start: 0.4, end: 2.0 },
    { start: 2.6, end: 4.4 },
    { start: 5.1, end: 7.0 },
    { start: 7.5, end: 9.2 },
  ];
  const mono = synthSignal(sr, 10.0, bursts, 0.001);
  const env = rmsEnvelopeDb(mono, sr, 20);
  const res = detectSpeech(env, 20, 10.0);

  assert.equal(res.continuous, false);
  assert.ok(Math.abs(res.speechStart - 0.4) <= 0.06, `speechStart=${res.speechStart}`);
  assert.ok(Math.abs(res.speechEnd - 9.2) <= 0.06, `speechEnd=${res.speechEnd}`);
  assert.equal(res.pauses.length, 3);

  const expectedPauses = [
    { start: 2.0, end: 2.6 },
    { start: 4.4, end: 5.1 },
    { start: 7.0, end: 7.5 },
  ];
  for (let i = 0; i < expectedPauses.length; i += 1) {
    assert.ok(
      Math.abs(res.pauses[i].start - expectedPauses[i].start) <= 0.06,
      `pause ${i} start=${res.pauses[i].start}`
    );
    assert.ok(
      Math.abs(res.pauses[i].end - expectedPauses[i].end) <= 0.06,
      `pause ${i} end=${res.pauses[i].end}`
    );
  }
});

test('continuous tone yields no pauses and rough alignment; silent signal stays below -55 dB', () => {
  const sr = 8000;
  const continuous = synthSignal(sr, 6.0, [{ start: 0, end: 6.0, amp: 0.25 }], 0.001);
  const envC = rmsEnvelopeDb(continuous, sr, 20);
  const detC = detectSpeech(envC, 20, 6.0);
  assert.equal(detC.continuous, true);
  assert.equal(detC.pauses.length, 0);

  const silent = new Float32Array(sr * 6);
  const envS = rmsEnvelopeDb(silent, sr, 20);
  const detS = detectSpeech(envS, 20, 6.0);
  assert.ok(detS.speechDb < -55);

  const peaks = buildPeaks(continuous, 300);
  assert.equal(peaks.length, 300);
  assert.ok(peaks.every((p) => p >= 0 && p <= 1));
});

test('alignScript recovers 8 designed sentence breaks within ±120 ms and keeps word invariants', () => {
  // 8 equal-length English sentences (~6 words each), spoken for 2.2 s with 0.55 s pauses
  const sentences = Array.from({ length: 8 }, (_, i) => ({
    id: `s${i + 1}`,
    text: 'Every morning our friend walks outside.',
  }));

  const speechStart = 0.3;
  const segLen = 2.2;
  const pauseLen = 0.55;
  const pauses = [];
  const trueBounds = [];
  let cursor = speechStart;
  for (let i = 0; i < sentences.length; i += 1) {
    cursor += segLen;
    if (i < sentences.length - 1) {
      pauses.push({ start: cursor, end: cursor + pauseLen });
      trueBounds.push(cursor + pauseLen / 2);
      cursor += pauseLen;
    }
  }
  const speechEnd = cursor;
  const durationSec = speechEnd + 0.3;

  const analysis = {
    durationSec,
    speechStart,
    speechEnd,
    pauses,
    peaks: Array.from({ length: 300 }, () => 0.5),
    noiseFloorDb: -65,
    speechDb: -18,
  };

  const result = alignScript(sentences, analysis, 'en');
  assert.equal(result.sentences.length, 8);
  assert.equal(result.quality, 'good');

  for (let i = 0; i < trueBounds.length; i += 1) {
    const got = result.sentences[i + 1].start;
    assert.ok(
      Math.abs(got - trueBounds[i]) <= 0.12,
      `boundary ${i}: got ${got}, expected ${trueBounds[i]}`
    );
    assert.equal(result.sentences[i + 1].snapped, true);
  }

  // Monotonic sentences >= 0.6 s and non-overlapping words covering each sentence
  for (let i = 0; i < result.sentences.length; i += 1) {
    const s = result.sentences[i];
    assert.ok(s.end - s.start >= 0.6);
    if (i > 0) {
      assert.ok(Math.abs(s.start - result.sentences[i - 1].end) <= 0.002);
    }
    assert.ok(s.words.length > 0);
    assert.ok(Math.abs(s.words[0].start - s.start) <= 0.002);
    assert.ok(Math.abs(s.words[s.words.length - 1].end - s.end) <= 0.002);
    for (let w = 1; w < s.words.length; w += 1) {
      assert.ok(s.words[w].start >= s.words[w - 1].end - 0.002);
    }
  }
});

test('alignScript falls back to proportional rough timing with no pauses and flags duration mismatch', () => {
  const sentences = [
    { id: 's1', text: 'First short line here today.' },
    { id: 's2', text: 'Second short line here today.' },
    { id: 's3', text: 'Third short line here today.' },
  ];

  // No pauses -> rough
  const noPause = alignScript(
    sentences,
    {
      durationSec: 6.0,
      speechStart: 0.2,
      speechEnd: 5.8,
      pauses: [],
      peaks: [0.5],
      noiseFloorDb: -40,
      speechDb: -32,
    },
    'en'
  );
  assert.equal(noPause.quality, 'rough');
  assert.equal(noPause.sentences.length, 3);
  assert.ok(noPause.sentences[0].start < noPause.sentences[1].start);
  assert.ok(noPause.sentences[1].start < noPause.sentences[2].start);

  // Voice 2x+ longer than script -> mismatch note
  const mismatch = alignScript(
    sentences,
    {
      durationSec: 30.0,
      speechStart: 0.5,
      speechEnd: 29.5,
      pauses: [],
      peaks: [0.5],
      noiseFloorDb: -60,
      speechDb: -20,
    },
    'en'
  );
  assert.equal(mismatch.quality, 'rough');
  assert.match(mismatch.qualityNote.toLowerCase(), /longer/);
});

test('moveBoundary and snapBoundaryToNearestPause enforce invariants and confirm confidence', () => {
  const sentences = [
    { id: 's1', text: 'One morning Rafiq walked toward the sunny river.' },
    { id: 's2', text: 'He saw a wooden boat floating gently beside the shore.' },
  ];
  const analysis = {
    durationSec: 10,
    speechStart: 0.5,
    speechEnd: 9.5,
    pauses: [{ start: 4.1, end: 4.7 }],
    peaks: Array.from({ length: 100 }, () => 0.4),
    noiseFloorDb: -65,
    speechDb: -18,
  };
  const initial = alignScript(sentences, analysis, 'en');
  const moved = moveBoundary(initial, analysis, 1, 0.1); // attempt below min gap
  assert.ok(moved.sentences[0].end - moved.sentences[0].start >= 0.6);
  assert.equal(moved.sentences[1].confidence, 1);
  assert.equal(moved.sentences[1].snapped, false);

  const snapped = snapBoundaryToNearestPause(moved, analysis, 1);
  assert.ok(Math.abs(snapped.sentences[1].start - 4.4) <= 0.01);
  assert.equal(snapped.sentences[1].snapped, true);
  assert.equal(snapped.sentences[1].confidence, 1);
});

test('detectSpeech ignores 60 ms intra-word gaps while detecting 0.20 s pauses surrounded by speech', () => {
  const sr = 8000;
  // Sentence 1: 0.3..2.1 with a 60 ms micro-gap at 1.0..1.06; pause 2.1..2.32 (0.22 s); Sentence 2: 2.32..4.2 with 60 ms micro-gap at 3.2..3.26
  const bursts = [
    { start: 0.3, end: 1.0 },
    { start: 1.06, end: 2.1 },
    { start: 2.32, end: 3.2 },
    { start: 3.26, end: 4.2 },
  ];
  const mono = synthSignal(sr, 4.5, bursts, 0.001);
  const env = rmsEnvelopeDb(mono, sr, 20);
  const det = detectSpeech(env, 20, 4.5);

  assert.equal(det.pauses.length, 1);
  assert.ok(Math.abs(det.pauses[0].start - 2.1) <= 0.06);
  assert.ok(Math.abs(det.pauses[0].end - 2.32) <= 0.06);

  // Word-gap-only signal (80 ms gaps between words) -> 0 false pauses
  const wordGapBursts = [
    { start: 0.2, end: 0.9 },
    { start: 0.98, end: 1.7 },
    { start: 1.78, end: 2.5 },
    { start: 2.58, end: 3.4 },
  ];
  const monoWords = synthSignal(sr, 3.6, wordGapBursts, 0.001);
  const detWords = detectSpeech(rmsEnvelopeDb(monoWords, sr, 20), 20, 3.6);
  assert.equal(detWords.pauses.length, 0);
});

test('alignScript with 0.20-0.25 s pauses + word gaps achieves good/fair quality and tight boundary error', () => {
  const sr = 8000;
  const sentences = [
    { id: 's1', text: 'One bright morning Rafiq walked slowly down the quiet village path.' },
    { id: 's2', text: 'He carried a heavy basket filled with sweet mangoes and bananas.' },
    { id: 's3', text: 'At the market his old friend greeted him with a warm smile.' },
    { id: 's4', text: 'Together they shared hot tea before returning home before sunset.' },
  ];
  // 4 spoken blocks separated by 0.22 s pauses, with a 60 ms word gap inside each block
  const blocks = [
    { s: 0.3, e: 2.5 },
    { s: 2.72, e: 4.9 },
    { s: 5.12, e: 7.3 },
    { s: 7.52, e: 9.7 },
  ];
  const bursts = [];
  for (const b of blocks) {
    const mid = (b.s + b.e) / 2;
    bursts.push({ start: b.s, end: mid - 0.03 });
    bursts.push({ start: mid + 0.03, end: b.e });
  }
  const mono = synthSignal(sr, 10.0, bursts, 0.001);
  const env = rmsEnvelopeDb(mono, sr, 20);
  const det = detectSpeech(env, 20, 10.0);

  const analysis = {
    durationSec: 10.0,
    speechStart: det.speechStart,
    speechEnd: det.speechEnd,
    pauses: det.pauses,
    peaks: buildPeaks(mono, 200),
    noiseFloorDb: det.noiseFloorDb,
    speechDb: det.speechDb,
  };
  const aligned = alignScript(sentences, analysis, 'en');
  assert.ok(aligned.quality === 'good' || aligned.quality === 'fair', `quality=${aligned.quality}`);

  const trueBounds = [2.61, 5.01, 7.41];
  const errors = trueBounds.map((tb, idx) => Math.abs(aligned.sentences[idx + 1].start - tb));
  const meanErr = errors.reduce((a, b) => a + b, 0) / errors.length;
  const maxErr = Math.max(...errors);
  assert.ok(meanErr <= 0.12, `meanErr=${meanErr}`);
  assert.ok(maxErr <= 0.25, `maxErr=${maxErr}`);
});

