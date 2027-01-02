import test from 'node:test';
import assert from 'node:assert/strict';
import {
  clampExportFps,
  fallbackExportTier,
  planExport,
} from '../lib/export/index.ts';

test('planExport computes exact frame counts (30.2 s -> 906, 30.21 s -> 907 @ 30 fps), integer µs timestamps, and keyframe cadence', () => {
  const plan = planExport({ durationSec: 30.2, fps: 30, quality: 'high' });
  assert.equal(plan.frames, 906);
  assert.equal(planExport({ durationSec: 30.21, fps: 30, quality: 'high' }).frames, 907);
  assert.equal(plan.width, 1080);
  assert.equal(plan.height, 1920);
  assert.equal(plan.bitrate, 8_000_000);
  assert.equal(plan.fps, 30);
  assert.equal(plan.keyframeEvery, 60);

  let prevTs = -1;
  let prevT = -1;
  for (let i = 0; i < plan.frames; i += 1) {
    const ts = plan.timestampUs(i);
    assert.equal(Number.isInteger(ts), true);
    assert.ok(ts > prevTs, `timestamp must increase at frame ${i}`);
    prevTs = ts;

    const t = plan.frameTimes(i);
    assert.ok(t >= prevT, `sample time must be monotonic at frame ${i}`);
    assert.ok(t < plan.durationSec, `sample time must stay < duration at frame ${i}`);
    prevT = t;
  }
});

test('planExport clamps duration to 180 s and fps (< 27 -> 24, >= 27 -> 30)', () => {
  assert.equal(clampExportFps(24), 24);
  assert.equal(clampExportFps(25), 24);
  assert.equal(clampExportFps(26.9), 24);
  assert.equal(clampExportFps(27), 30);
  assert.equal(clampExportFps(60), 30);
  assert.equal(clampExportFps(Number.NaN), 30);

  const clamped = planExport({ durationSec: 240, fps: 25, quality: 'medium' });
  assert.equal(clamped.durationSec, 180);
  assert.equal(clamped.fps, 24);
  assert.equal(clamped.frames, 4320);
  assert.equal(clamped.width, 720);
  assert.equal(clamped.height, 1280);
  assert.equal(clamped.bitrate, 4_500_000);

  const low = planExport({ durationSec: 10, fps: 30, quality: 'low' });
  assert.equal(low.width, 540);
  assert.equal(low.height, 960);
  assert.equal(low.bitrate, 3_000_000);
});

test('fallbackExportTier steps down one tier at a time', () => {
  assert.equal(fallbackExportTier('high'), 'medium');
  assert.equal(fallbackExportTier('medium'), 'low');
  assert.equal(fallbackExportTier('low'), null);
});

test('planExport is deterministic', () => {
  const a = planExport({ durationSec: 18.7, fps: 30, quality: 'medium' });
  const b = planExport({ durationSec: 18.7, fps: 30, quality: 'medium' });
  assert.equal(a.frames, b.frames);
  assert.equal(a.bitrate, b.bitrate);
  assert.equal(a.frameTimes(123), b.frameTimes(123));
  assert.equal(a.timestampUs(123), b.timestampUs(123));
});
