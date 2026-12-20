import test from 'node:test';
import assert from 'node:assert/strict';

import {
  FILM_AUDIO_CHUNK_FRAMES,
  FILM_AUDIO_SAMPLE_RATE,
  applyLinearFade,
  audioChunkTimestampUs,
  chunkPlanarAudio,
  downmixToMaxStereo,
  sliceAndPadPlanar,
  validateVoiceDurationForExport,
} from '../lib/film/export/audio.ts';

test('sliceAndPadPlanar slices window accurately, pads trailing silence, and never exceeds totalSec', () => {
  const sr = 1000;
  const src = new Float32Array(2000);
  for (let i = 0; i < src.length; i += 1) src[i] = i / 2000;

  const sliced = sliceAndPadPlanar([src], sr, 0.5, 2.0);
  assert.equal(sliced.length, 1);
  assert.equal(sliced[0].length, 2000);
  assert.ok(Math.abs(sliced[0][0] - 0.25) < 1e-6);
  // Source ends at 1.5 s into slice -> trailing 500 samples must be silence (0)
  assert.equal(sliced[0][1499] > 0, true);
  assert.equal(sliced[0][1500], 0);
  assert.equal(sliced[0][1999], 0);

  // Shorter totalSec clamps cleanly
  const shorter = sliceAndPadPlanar([src], sr, 0, 0.4);
  assert.equal(shorter[0].length, 400);
});

test('applyLinearFade ramps edges to 0 and preserves interior samples', () => {
  const ch = new Float32Array(1000).fill(1);
  applyLinearFade([ch], 1000, 20); // 20 samples each edge
  assert.equal(ch[0], 0);
  assert.equal(ch[999], 0);
  assert.ok(ch[10] > 0.4 && ch[10] < 0.6);
  assert.equal(ch[500], 1);
});

test('downmixToMaxStereo keeps mono/stereo and downmixes >2 channels to stereo', () => {
  const a = new Float32Array([0.5, 0.5]);
  const b = new Float32Array([0.5, 0.5]);
  const c = new Float32Array([0.5, 0.5]);
  assert.equal(downmixToMaxStereo([a]).length, 1);
  assert.equal(downmixToMaxStereo([a, b]).length, 2);
  const mixed = downmixToMaxStereo([a, b, c]);
  assert.equal(mixed.length, 2);
  assert.ok(mixed[0][0] > 0 && mixed[1][0] > 0);
});

test('chunkPlanarAudio emits 1024-sample planar chunks with drift-free microsecond timestamps', () => {
  const totalSamples = 2500;
  const left = new Float32Array(totalSamples).fill(0.25);
  const right = new Float32Array(totalSamples).fill(-0.25);
  const chunks = chunkPlanarAudio([left, right], FILM_AUDIO_SAMPLE_RATE, FILM_AUDIO_CHUNK_FRAMES);

  assert.equal(chunks.length, 3); // 1024 + 1024 + 452
  assert.equal(chunks[0].frameCount, 1024);
  assert.equal(chunks[1].frameCount, 1024);
  assert.equal(chunks[2].frameCount, 452);
  assert.equal(chunks[0].timestampUs, 0);
  assert.equal(chunks[1].timestampUs, audioChunkTimestampUs(1024, FILM_AUDIO_SAMPLE_RATE));
  assert.equal(chunks[2].timestampUs, audioChunkTimestampUs(2048, FILM_AUDIO_SAMPLE_RATE));
  // Planar layout: first half left, second half right
  assert.equal(chunks[2].planar[0], 0.25);
  assert.equal(chunks[2].planar[452], -0.25);

  const sumFrames = chunks.reduce((acc, ch) => acc + ch.frameCount, 0);
  assert.equal(sumFrames, totalSamples);
  assert.equal(validateVoiceDurationForExport(60), true);
  assert.equal(validateVoiceDurationForExport(75), true);
  assert.equal(validateVoiceDurationForExport(75.1), false);
});
