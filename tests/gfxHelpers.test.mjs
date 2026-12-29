import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computeDiscreteProgressPct,
  formatElapsedSec,
  quantizePercentStep,
  readSafeGfxMode,
  SAFE_GFX_STORAGE_KEY,
  writeSafeGfxMode,
} from '../lib/gfx/safeMode.ts';
import {
  formatGraphicsInfo,
  parseBrowserFamily,
} from '../lib/gfx/graphicsInfo.ts';
import {
  readTimelineThumbsEnabled,
  TIMELINE_THUMBS_STORAGE_KEY,
  writeTimelineThumbsEnabled,
} from '../lib/gfx/timelineThumbsPref.ts';
import {
  readUiMotionEnabled,
  UI_MOTION_STORAGE_KEY,
  writeUiMotionEnabled,
} from '../lib/gfx/uiMotionPref.ts';

test('formatElapsedSec formats non-negative whole seconds cleanly', () => {
  assert.equal(formatElapsedSec(0), '0 s');
  assert.equal(formatElapsedSec(7.8), '7 s');
  assert.equal(formatElapsedSec(-3), '0 s');
  assert.equal(formatElapsedSec(Number.NaN), '0 s');
});

test('computeDiscreteProgressPct and quantizePercentStep return monotonic discrete steps', () => {
  const s0 = computeDiscreteProgressPct(0, 18);
  const s6 = computeDiscreteProgressPct(6, 18);
  const s18 = computeDiscreteProgressPct(18, 18);
  assert.ok(s0 > 0 && s0 < s6);
  assert.ok(s6 <= s18 && s18 < 100);

  assert.equal(quantizePercentStep(0, 5), 0);
  assert.equal(quantizePercentStep(14, 5), 10);
  assert.equal(quantizePercentStep(99, 5), 95);
  assert.equal(quantizePercentStep(100, 5), 100);
});

test('readSafeGfxMode and writeSafeGfxMode handle normal and throwing storage safely', () => {
  const map = new Map();
  const store = {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(k, v),
    removeItem: (k) => map.delete(k),
  };

  assert.equal(readSafeGfxMode(store), false);
  assert.equal(writeSafeGfxMode(true, store), true);
  assert.equal(map.get(SAFE_GFX_STORAGE_KEY), '1');
  assert.equal(readSafeGfxMode(store), true);
  assert.equal(writeSafeGfxMode(false, store), true);
  assert.equal(readSafeGfxMode(store), false);

  const broken = {
    getItem: () => {
      throw new Error('blocked');
    },
    setItem: () => {
      throw new Error('quota');
    },
  };
  assert.equal(readSafeGfxMode(broken), false);
  assert.equal(writeSafeGfxMode(true, broken), false);
});

test('parseBrowserFamily and formatGraphicsInfo format device and GPU diagnostics cleanly', () => {
  const ua =
    'Mozilla/5.0 (Linux; Android 15; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/135.0.0.0 Mobile Safari/537.36';
  assert.equal(parseBrowserFamily(ua), 'Chrome 135.0.0.0');

  const text = formatGraphicsInfo({
    userAgent: ua,
    deviceMemory: 8,
    hardwareConcurrency: 8,
    devicePixelRatio: 2.625,
    screenWidth: 412,
    screenHeight: 915,
    webgl2Supported: true,
    webglVendor: 'Google Inc. (ARM)',
    webglRenderer: 'ANGLE (ARM, Mali-G715, OpenGL ES 3.2)',
    maxTextureSize: 16384,
    maxRenderbufferSize: 16384,
    offscreenCanvasSupported: true,
    videoEncoderSupported: true,
    audioEncoderSupported: false,
    contextLostCount: 1,
    contextRestoredCount: 1,
    safeModeEnabled: true,
  });

  assert.match(text, /Safe graphics mode: ON/);
  assert.match(text, /Chrome 135\.0\.0\.0/);
  assert.match(text, /Mali-G715/);
  assert.match(text, /MAX_TEXTURE_SIZE=16384/);
  assert.match(text, /AudioEncoder=no/);
  assert.match(text, /lost=1, restored=1/);
});

test('readTimelineThumbsEnabled and writeTimelineThumbsEnabled default ON and handle storage errors safely', () => {
  const map = new Map();
  const store = {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(k, v),
  };

  assert.equal(readTimelineThumbsEnabled(store), true);
  assert.equal(writeTimelineThumbsEnabled(false, store), true);
  assert.equal(map.get(TIMELINE_THUMBS_STORAGE_KEY), '0');
  assert.equal(readTimelineThumbsEnabled(store), false);
  assert.equal(writeTimelineThumbsEnabled(true, store), true);
  assert.equal(map.get(TIMELINE_THUMBS_STORAGE_KEY), '1');
  assert.equal(readTimelineThumbsEnabled(store), true);

  const broken = {
    getItem: () => {
      throw new Error('blocked');
    },
    setItem: () => {
      throw new Error('quota');
    },
  };
  assert.equal(readTimelineThumbsEnabled(broken), true);
  assert.equal(writeTimelineThumbsEnabled(false, broken), false);
});

test('readUiMotionEnabled and writeUiMotionEnabled default ON and handle storage errors safely', () => {
  const map = new Map();
  const store = {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(k, v),
  };

  assert.equal(readUiMotionEnabled(store), true);
  assert.equal(writeUiMotionEnabled(false, store), true);
  assert.equal(map.get(UI_MOTION_STORAGE_KEY), '0');
  assert.equal(readUiMotionEnabled(store), false);
  assert.equal(writeUiMotionEnabled(true, store), true);
  assert.equal(map.get(UI_MOTION_STORAGE_KEY), '1');
  assert.equal(readUiMotionEnabled(store), true);

  const broken = {
    getItem: () => {
      throw new Error('blocked');
    },
    setItem: () => {
      throw new Error('quota');
    },
  };
  assert.equal(readUiMotionEnabled(broken), true);
  assert.equal(writeUiMotionEnabled(false, broken), false);
});
