import test from 'node:test';
import assert from 'node:assert/strict';
import {
  applyGainAndLimit,
  AUDIO_HARD_LIMIT,
  mixVoiceClips,
  packPlanarFloat32,
  placeWithOffset,
  resampleLinear,
  splitIntoChunks,
  VOICE_EXPORT_CUT_FADE_SEC,
} from '../lib/export/index.ts';

test('applyGainAndLimit scales and hard-limits strictly within ±0.98', () => {
  const input = new Float32Array([-1.0, -0.5, 0, 0.5, 1.0, Number.NaN]);
  const out = applyGainAndLimit(input, 1.5);
  assert.equal(out.length, input.length);
  for (let i = 0; i < out.length; i += 1) {
    assert.ok(out[i] <= AUDIO_HARD_LIMIT && out[i] >= -AUDIO_HARD_LIMIT);
  }
  assert.ok(Math.abs(out[0] - -0.98) < 1e-6);
  assert.ok(Math.abs(out[1] - -0.75) < 1e-6);
  assert.ok(Math.abs(out[3] - 0.75) < 1e-6);
  assert.ok(Math.abs(out[4] - 0.98) < 1e-6);
  assert.equal(out[5], 0);
});

test('placeWithOffset pads positive offsets, trims negative offsets, and returns exact length', () => {
  const sr = 1000;
  const src = new Float32Array([0.1, 0.2, 0.3, 0.4, 0.5]);

  const delayed = placeWithOffset(src, sr, 0.003, 0.01);
  assert.equal(delayed.length, 10);
  assert.equal(delayed[0], 0);
  assert.equal(delayed[1], 0);
  assert.equal(delayed[2], 0);
  assert.ok(Math.abs(delayed[3] - 0.1) < 1e-6);
  assert.ok(Math.abs(delayed[7] - 0.5) < 1e-6);
  assert.equal(delayed[8], 0);

  const trimmed = placeWithOffset(src, sr, -0.002, 0.006);
  assert.equal(trimmed.length, 6);
  assert.ok(Math.abs(trimmed[0] - 0.3) < 1e-6);
  assert.ok(Math.abs(trimmed[2] - 0.5) < 1e-6);
  assert.equal(trimmed[3], 0);
});

test('splitIntoChunks covers every sample with no overlap', () => {
  const src = Float32Array.from({ length: 25 }, (_, i) => i);
  const chunks = splitIntoChunks(src, 10, 1);
  assert.equal(chunks.length, 3);
  assert.equal(chunks[0].length, 10);
  assert.equal(chunks[1].length, 10);
  assert.equal(chunks[2].length, 5);

  const rebuilt = [];
  for (const c of chunks) {
    for (let i = 0; i < c.length; i += 1) rebuilt.push(c[i]);
  }
  assert.deepEqual(rebuilt, Array.from(src));
});

test('resampleLinear preserves endpoints, expected length, and determinism', () => {
  const src = new Float32Array([0, 0.5, 1.0, 0.5, 0]);
  const a = resampleLinear(src, 16_000, 48_000);
  const b = resampleLinear(src, 16_000, 48_000);
  assert.equal(a.length, 15);
  assert.deepEqual(Array.from(a), Array.from(b));
  assert.equal(a[0], 0);
  assert.equal(a[a.length - 1], 0);
  assert.equal(resampleLinear(new Float32Array(0), 16_000, 48_000).length, 0);
});

test('packPlanarFloat32 places channels contiguously', () => {
  const l = new Float32Array([1, 2, 3]);
  const r = new Float32Array([4, 5, 6]);
  const packed = packPlanarFloat32([l, r]);
  assert.deepEqual(Array.from(packed), [1, 2, 3, 4, 5, 6]);
});

test('mixVoiceClips mixes a split voice to exact same samples as unsplit voice', () => {
  const sr = 44_100;
  const srcLen = sr * 4;
  const source = new Float32Array(srcLen);
  for (let i = 0; i < srcLen; i += 1) {
    source[i] = 0.55 * Math.sin((2 * Math.PI * 220 * i) / sr);
  }

  const unsplit = mixVoiceClips(
    source,
    sr,
    [{ id: 'v1', in: 0, out: 3.0, at: 0 }],
    {
      offsetSec: 0.1233,
      totalSec: 3.5,
      cutFadeSec: VOICE_EXPORT_CUT_FADE_SEC,
    }
  );

  // Fractional split point + non-zero offset + unsorted order
  const splitTwice = mixVoiceClips(
    source,
    sr,
    [
      { id: 'v3', in: 2.15, out: 3.0, at: 2.15, lane: 0 },
      { id: 'v1', in: 0, out: 1.3673, at: 0 },
      { id: 'v2', in: 1.3673, out: 2.15, at: 1.3673, lane: 0 },
    ],
    {
      offsetSec: 0.1233,
      totalSec: 3.5,
      cutFadeSec: VOICE_EXPORT_CUT_FADE_SEC,
    }
  );

  assert.deepEqual(Array.from(splitTwice), Array.from(unsplit));
});

test('mixVoiceClips keeps 10ms cut fades on real cut, moved, and cross-lane edges', () => {
  const sr = 1000;
  const source = new Float32Array(3000).fill(0.5);

  // Gap between source segments (deleted middle chunk [1.0, 1.5])
  const deletedMiddle = mixVoiceClips(
    source,
    sr,
    [
      { id: 'a', in: 0, out: 1.0, at: 0 },
      { id: 'b', in: 1.5, out: 2.5, at: 1.0 },
    ],
    {
      offsetSec: 0,
      totalSec: 3.0,
      cutFadeSec: VOICE_EXPORT_CUT_FADE_SEC,
    }
  );
  assert.equal(deletedMiddle[999], 0);
  assert.equal(deletedMiddle[1000], 0);

  // Continuous timestamps placed across DIFFERENT lanes still fade each clip edge
  const crossLane = mixVoiceClips(
    source,
    sr,
    [
      { id: 'a', in: 0, out: 1.0, at: 0, lane: 0 },
      { id: 'b', in: 1.0, out: 2.0, at: 1.0, lane: 1 },
    ],
    {
      offsetSec: 0,
      totalSec: 2.5,
      cutFadeSec: VOICE_EXPORT_CUT_FADE_SEC,
    }
  );
  assert.equal(crossLane[999], 0);
  assert.equal(crossLane[1000], 0);
});

