import test from 'node:test';
import assert from 'node:assert/strict';
import { computeCaptionLayout, getCaptionPreset } from '../lib/render3d/index.ts';

test('computeCaptionLayout positions captions using preset metrics and clamps dx/dy to visible stage', () => {
  const preset = getCaptionPreset('default');
  const measure = (_fontCss, text) => ({
    width: text.length * 24,
    actualBoundingBoxAscent: 32,
    actualBoundingBoxDescent: 8,
  });

  const base = computeCaptionLayout(measure, 'Hello', 1000, 1000, 'default');
  assert.equal(base.cx, 500);
  assert.equal(base.cy, 1000 * preset.yRatio);
  assert.equal(base.fontPx, 1000 * preset.baseHeightRatio);
  assert.equal(base.textH, 40);
  assert.ok(Math.abs(base.boxW - (5 * 24 + base.fontPx * 0.7)) < 1e-6);
  assert.ok(Math.abs(base.boxH - (40 + base.fontPx * 0.4)) < 1e-6);
  assert.equal(base.zoom, 1);
  assert.equal(base.rotationRad, 0);

  const clamped = computeCaptionLayout(measure, 'বাংলা', 1000, 1000, 'default', {
    dx: -0.45,
    dy: 0.45,
    zoom: 1.5,
    rotate: -30,
  });
  assert.equal(clamped.cx, 50); // clamped to 0.05 * width
  assert.equal(clamped.cy, 950); // clamped to 0.95 * height
  assert.equal(clamped.zoom, 1.5);
  assert.ok(Math.abs(clamped.rotationRad - (-30 * Math.PI) / 180) < 1e-9);
});

test('computeCaptionLayout falls back to 1.15 * fontPx when text metrics lack ascent/descent', () => {
  const layout = computeCaptionLayout(() => 120, 'Short', 720, 1280, 'default');
  assert.equal(layout.textW, 120);
  assert.ok(Math.abs(layout.textH - layout.fontPx * 1.15) < 1e-6);
  assert.ok(Math.abs(layout.boxW - (120 + layout.fontPx * 0.7)) < 1e-6);
  assert.ok(Math.abs(layout.boxH - (layout.textH + layout.fontPx * 0.4)) < 1e-6);
});
