import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildEnvelope,
  computePeaks,
  detectSpeech,
} from '../lib/engine/index.ts';

const SR = 16_000;

function makePcm(durationSec) {
  return new Float32Array(Math.round(durationSec * SR));
}

function addTone(buf, t0, t1, amp, freq = 220) {
  const start = Math.max(0, Math.round(t0 * SR));
  const end = Math.min(buf.length, Math.round(t1 * SR));
  for (let i = start; i < end; i += 1) {
    buf[i] += amp * Math.sin((2 * Math.PI * freq * i) / SR);
  }
}

// Deterministic LCG hiss generator (no Math.random)
function addHiss(buf, amp) {
  let state = 0x12345678;
  for (let i = 0; i < buf.length; i += 1) {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    const n = (state / 0xffffffff) * 2 - 1;
    buf[i] += n * amp;
  }
}

test('silence produces empty segments and pauses', () => {
  const pcm = makePcm(4);
  const env = buildEnvelope(pcm, SR);
  const res = detectSpeech(env);
  assert.deepEqual(res.segments, []);
  assert.deepEqual(res.pauses, []);
});

test('single speech burst is detected with accurate bounds', () => {
  const pcm = makePcm(3);
  addTone(pcm, 0.5, 2.2, 0.25);
  const env = buildEnvelope(pcm, SR);
  const res = detectSpeech(env);

  assert.equal(res.segments.length, 1);
  assert.equal(res.pauses.length, 0);
  assert.ok(Math.abs(res.speechStart - 0.5) < 0.08, `speechStart=${res.speechStart}`);
  assert.ok(Math.abs(res.speechEnd - 2.2) < 0.08, `speechEnd=${res.speechEnd}`);
});

test('two bursts separated by a 0.5 s pause report 2 segments and 1 pause', () => {
  const pcm = makePcm(4);
  addTone(pcm, 0.3, 1.5, 0.2);
  addTone(pcm, 2.0, 3.4, 0.2);
  const env = buildEnvelope(pcm, SR);
  const res = detectSpeech(env);

  assert.equal(res.segments.length, 2);
  assert.equal(res.pauses.length, 1);
  assert.ok(Math.abs(res.pauses[0].t0 - 1.5) < 0.08, `pause t0=${res.pauses[0].t0}`);
  assert.ok(Math.abs(res.pauses[0].t1 - 2.0) < 0.08, `pause t1=${res.pauses[0].t1}`);
  assert.ok(Math.abs(res.pauses[0].dur - 0.5) < 0.12, `pause dur=${res.pauses[0].dur}`);
});

test('quiet -40 dB speech over steady background hiss is detected', () => {
  const pcm = makePcm(5);
  addHiss(pcm, 0.0012); // ~ -58 dB steady hiss
  addTone(pcm, 0.6, 2.1, 0.014); // ~ -40 dB RMS speech burst
  addTone(pcm, 2.7, 4.2, 0.014);
  const env = buildEnvelope(pcm, SR);
  const res = detectSpeech(env);

  assert.equal(res.segments.length, 2);
  assert.ok(Math.abs(res.pauses[0].t0 - 2.1) < 0.12);
  assert.ok(Math.abs(res.pauses[0].t1 - 2.7) < 0.12);
});

test('short blips under 0.08 s are ignored', () => {
  const pcm = makePcm(4);
  addTone(pcm, 0.4, 0.45, 0.3); // 0.05 s blip
  addTone(pcm, 1.0, 2.5, 0.2);
  addTone(pcm, 3.2, 3.24, 0.3); // 0.04 s blip
  const env = buildEnvelope(pcm, SR);
  const res = detectSpeech(env);

  assert.equal(res.segments.length, 1);
  assert.ok(Math.abs(res.segments[0].t0 - 1.0) < 0.08);
  assert.ok(Math.abs(res.segments[0].t1 - 2.5) < 0.08);
});

test('envelope, detection, and peaks are deterministic', () => {
  const pcm = makePcm(3.5);
  addHiss(pcm, 0.002);
  addTone(pcm, 0.4, 1.4, 0.15);
  addTone(pcm, 1.9, 3.0, 0.18);

  const envA = buildEnvelope(pcm, SR);
  const envB = buildEnvelope(pcm, SR);
  assert.deepEqual(Array.from(envA.rms), Array.from(envB.rms));
  assert.deepEqual(detectSpeech(envA), detectSpeech(envB));

  const peaksA = computePeaks(pcm, 300);
  const peaksB = computePeaks(pcm, 300);
  assert.equal(peaksA.length, 300);
  assert.deepEqual(Array.from(peaksA), Array.from(peaksB));
  assert.ok(peaksA.every((p) => p >= 0 && p <= 1));
});
