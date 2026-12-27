import test from 'node:test';
import assert from 'node:assert/strict';
import {
  defaultExportQuality,
  estimateExport,
  formatEstimateRange,
} from '../lib/export/index.ts';

test('estimateExport never returns below raw measured time and rounds up', () => {
  const frames = 900;
  const renderMs = 30;
  const encodeMs = 10;
  const audioSec = 30;
  const rawMeasured = (frames * (renderMs + encodeMs)) / 1000;

  const est = estimateExport({
    frames,
    msPerFrameRender: renderMs,
    msPerFrameEncode: encodeMs,
    audioSec,
  });

  assert.ok(est.lowSec >= Math.ceil(rawMeasured), `lowSec=${est.lowSec} < ${rawMeasured}`);
  assert.ok(est.highSec >= est.lowSec);
  assert.equal(Number.isInteger(est.lowSec), true);
  assert.equal(Number.isInteger(est.highSec), true);
  assert.ok(Math.abs(est.achievableFps - 25) < 0.01);
});

test('estimateExport handles zero and NaN inputs safely', () => {
  const zero = estimateExport({
    frames: 0,
    msPerFrameRender: 0,
    msPerFrameEncode: 0,
  });
  assert.ok(zero.lowSec >= 1);
  assert.ok(zero.highSec >= zero.lowSec);

  const bad = estimateExport({
    frames: Number.NaN,
    msPerFrameRender: -5,
    msPerFrameEncode: Number.POSITIVE_INFINITY,
    audioSec: Number.NaN,
  });
  assert.ok(Number.isFinite(bad.lowSec) && bad.lowSec >= 1);
  assert.ok(Number.isFinite(bad.highSec) && bad.highSec >= bad.lowSec);
});

test('formatEstimateRange formats seconds and minutes calmly', () => {
  assert.equal(formatEstimateRange(34, 52), 'about 35–55 s');
  assert.equal(formatEstimateRange(75, 110), 'about 1–2 min');
  assert.equal(formatEstimateRange(4, 4), 'about 4 s');
  assert.equal(formatEstimateRange(Number.NaN), 'about 1–2 s');
});

test('defaultExportQuality picks high only when achievable >= 20 fps', () => {
  assert.equal(defaultExportQuality(20), 'high');
  assert.equal(defaultExportQuality(28.5), 'high');
  assert.equal(defaultExportQuality(19.9), 'medium');
  assert.equal(defaultExportQuality(0), 'medium');
  assert.equal(defaultExportQuality(Number.NaN), 'medium');
});
