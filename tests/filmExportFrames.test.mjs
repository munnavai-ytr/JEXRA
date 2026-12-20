import test from 'node:test';
import assert from 'node:assert/strict';

import {
  FILM_FPS,
  areFrameRangesContiguous,
  computeSceneFrameRanges,
  computeTotalFrames,
  globalFrameDurationUs,
  globalFrameTimestampUs,
} from '../lib/film/export/frames.ts';

test('computeSceneFrameRanges stays contiguous, sums to totalFrames, and has zero drift over 60 s', () => {
  const plan = {
    timeline: { offsetSec: 0.4, totalSec: 60.0 },
    scenes: [
      { sceneId: 'sc1', start: 0, end: 7.3, seconds: 7.3 },
      { sceneId: 'sc2', start: 7.3, end: 18.7, seconds: 11.4 },
      { sceneId: 'sc3', start: 18.7, end: 31.1, seconds: 12.4 },
      { sceneId: 'sc4', start: 31.1, end: 44.9, seconds: 13.8 },
      { sceneId: 'sc5', start: 44.9, end: 60.0, seconds: 15.1 },
    ],
  };

  const { totalFrames, scenes } = computeSceneFrameRanges(plan, FILM_FPS);
  assert.equal(totalFrames, computeTotalFrames(60.0, FILM_FPS));
  assert.equal(totalFrames, 1800);
  assert.equal(areFrameRangesContiguous(scenes, totalFrames), true);

  const sum = scenes.reduce((acc, s) => acc + s.frameCount, 0);
  assert.equal(sum, totalFrames);
  assert.equal(scenes[0].startFrame, 0);
  assert.equal(scenes[scenes.length - 1].endFrame, 1800);

  // Verify global timestamps are strictly monotonic and end at exactly 60,000,000 us
  assert.equal(globalFrameTimestampUs(0, FILM_FPS), 0);
  assert.equal(globalFrameTimestampUs(1800, FILM_FPS), 60_000_000);
  let sumDurUs = 0;
  for (let f = 0; f < 1800; f += 1) {
    sumDurUs += globalFrameDurationUs(f, FILM_FPS);
    assert.ok(globalFrameTimestampUs(f + 1, FILM_FPS) > globalFrameTimestampUs(f, FILM_FPS));
  }
  assert.equal(sumDurUs, 60_000_000);
});

test('computeSceneFrameRanges handles decimal durations and empty plans safely', () => {
  const empty = computeSceneFrameRanges({ timeline: { offsetSec: 0, totalSec: 0 }, scenes: [] });
  assert.equal(empty.totalFrames, 0);
  assert.deepEqual(empty.scenes, []);
  assert.equal(areFrameRangesContiguous([], 0), true);

  const decimal = computeSceneFrameRanges({
    timeline: { offsetSec: 0.2, totalSec: 12.7 },
    scenes: [
      { sceneId: 's1', start: 0, end: 4.5, seconds: 4.5 },
      { sceneId: 's2', start: 4.5, end: 8.6, seconds: 4.1 },
      { sceneId: 's3', start: 8.6, end: 12.7, seconds: 4.1 },
    ],
  });
  assert.equal(decimal.totalFrames, 381);
  assert.equal(areFrameRangesContiguous(decimal.scenes, 381), true);
});
