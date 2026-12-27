import test from 'node:test';
import assert from 'node:assert/strict';
import {
  classifyProbe,
  hexColorLuma,
  PROBE_COLS,
  PROBE_ROWS,
  sampleGridCoords,
  sentinelCoords,
  shouldFailSentinels,
} from '../lib/export/index.ts';

function makeRgbaFromPixels(pixels) {
  const out = new Uint8ClampedArray(pixels.length * 4);
  pixels.forEach(([r, g, b, a = 255], i) => {
    out[i * 4] = r;
    out[i * 4 + 1] = g;
    out[i * 4 + 2] = b;
    out[i * 4 + 3] = a;
  });
  return out;
}

test('sampleGridCoords and sentinelCoords stay strictly in top 62% of frame', () => {
  const width = 720;
  const height = 1280;
  const maxAllowedY = Math.floor(height * 0.62);

  const probe = sampleGridCoords(width, height);
  assert.equal(probe.length, PROBE_COLS * PROBE_ROWS);
  for (const pt of probe) {
    assert.ok(Number.isInteger(pt.x) && Number.isInteger(pt.y));
    assert.ok(pt.x >= 0 && pt.x < width);
    assert.ok(pt.y >= 0 && pt.y < maxAllowedY);
  }

  const sentinels = sentinelCoords(width, height);
  assert.equal(sentinels.length, 15);
  for (const pt of sentinels) {
    assert.ok(pt.x >= 0 && pt.x < width);
    assert.ok(pt.y >= 0 && pt.y < maxAllowedY);
  }
});

test('classifyProbe detects black, near-black noise, transparent, flat solid, and real gradient scenes', () => {
  assert.equal(classifyProbe(new Uint8ClampedArray(0)).blank, true);

  const pureBlack = makeRgbaFromPixels(Array.from({ length: 16 }, () => [0, 0, 0, 255]));
  assert.equal(classifyProbe(pureBlack).blank, true);

  const darkNoise = makeRgbaFromPixels([
    [0, 0, 0, 255],
    [2, 4, 6, 255],
    [5, 1, 3, 255],
    [6, 6, 6, 255],
  ]);
  assert.equal(classifyProbe(darkNoise).blank, true);

  const transparent = makeRgbaFromPixels([
    [255, 80, 40, 0],
    [120, 200, 90, 0],
    [40, 60, 240, 0],
  ]);
  const transRes = classifyProbe(transparent);
  assert.equal(transRes.blank, true);
  assert.equal(transRes.maxChannel, 0);

  const flatSolid = makeRgbaFromPixels(Array.from({ length: 20 }, () => [20, 40, 120, 255]));
  const flatRes = classifyProbe(flatSolid);
  assert.equal(flatRes.blank, true);
  assert.equal(flatRes.distinctColors, 1);

  const gradientScene = makeRgbaFromPixels([
    [15, 23, 42, 255],
    [56, 120, 210, 255],
    [220, 180, 110, 255],
    [245, 240, 230, 255],
  ]);
  const sceneRes = classifyProbe(gradientScene);
  assert.equal(sceneRes.blank, false);
  assert.equal(sceneRes.distinctColors, 4);
  assert.equal(sceneRes.maxChannel, 245);
  assert.ok(sceneRes.meanLuma > 0.3);
});

test('hexColorLuma and shouldFailSentinels behave accurately', () => {
  assert.equal(hexColorLuma('#000000'), 0);
  assert.ok(Math.abs(hexColorLuma('#ffffff') - 1) < 1e-6);
  assert.ok(hexColorLuma('#0f172a') > 0.08);
  assert.equal(hexColorLuma('invalid'), 0);

  assert.equal(shouldFailSentinels(12, 15, true), true);
  assert.equal(shouldFailSentinels(11, 15, true), false);
  assert.equal(shouldFailSentinels(15, 15, false), false);
  assert.equal(shouldFailSentinels(0, 0, true), false);
});
