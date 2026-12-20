import test from 'node:test';
import assert from 'node:assert/strict';

import { computeSceneFrameRanges } from '../lib/film/export/frames.ts';
import {
  filmTimeToSceneFrame,
  sceneIndexAtTime,
  shouldPrebuildNextScene,
} from '../lib/film/export/previewClock.ts';

const { scenes } = computeSceneFrameRanges({
  timeline: { offsetSec: 0, totalSec: 18 },
  scenes: [
    { sceneId: 'sc1', start: 0, end: 6, seconds: 6 },
    { sceneId: 'sc2', start: 6, end: 12, seconds: 6 },
    { sceneId: 'sc3', start: 12, end: 18, seconds: 6 },
  ],
});

test('sceneIndexAtTime maps boundaries accurately and clamps out-of-range times', () => {
  assert.equal(sceneIndexAtTime(scenes, -1), 0);
  assert.equal(sceneIndexAtTime(scenes, 0), 0);
  assert.equal(sceneIndexAtTime(scenes, 5.99), 0);
  assert.equal(sceneIndexAtTime(scenes, 6.0), 1);
  assert.equal(sceneIndexAtTime(scenes, 12.0), 2);
  assert.equal(sceneIndexAtTime(scenes, 99), 2);
});

test('filmTimeToSceneFrame maps seek positions to exact scene-relative frames', () => {
  const m1 = filmTimeToSceneFrame(scenes, 0);
  assert.deepEqual(m1, { sceneIndex: 0, sceneFrame: 0, localTimeSec: 0, globalFrame: 0 });

  const m2 = filmTimeToSceneFrame(scenes, 6.5);
  assert.equal(m2.sceneIndex, 1);
  assert.equal(m2.globalFrame, 195);
  assert.equal(m2.sceneFrame, 15);
  assert.equal(m2.localTimeSec, 0.5);

  const mEnd = filmTimeToSceneFrame(scenes, 25);
  assert.equal(mEnd.sceneIndex, 2);
  assert.equal(mEnd.globalFrame, 539);
  assert.equal(mEnd.sceneFrame, 179);
});

test('shouldPrebuildNextScene disables prebuild on low tier and triggers within 1.5 s on mid/high', () => {
  assert.equal(shouldPrebuildNextScene(scenes, 5.0, 'low'), false);
  assert.equal(shouldPrebuildNextScene(scenes, 3.0, 'mid'), false);
  assert.equal(shouldPrebuildNextScene(scenes, 4.8, 'mid'), true);
  assert.equal(shouldPrebuildNextScene(scenes, 17.5, 'high'), false); // last scene has no next scene
});
