import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildCaptionChips,
  buildEditMarks,
  buildSceneBlocks,
  EDITOR_MIN_PX_PER_SEC_LONG,
  formatTime,
  pxPerSecond,
  timelineWidthPx,
  timeToX,
  xToTime,
} from '../lib/editor/timeline.ts';

function sampleSpec(durs = [4, 6, 5]) {
  let cursor = 0;
  return {
    v: 1,
    meta: {
      title: 'Test Video',
      aspect: '9:16',
      width: 720,
      height: 1280,
      fps: 30,
      durationSec: durs.reduce((a, b) => a + b, 0),
      seed: 1,
    },
    palette: { bg: '#223344', primary: '#e3a63f', accent: '#38bdf8' },
    scenes: durs.map((dur, idx) => {
      const start = cursor;
      cursor += dur;
      return {
        id: `s${idx + 1}`,
        beatId: `b${idx + 1}`,
        start,
        dur,
        background:
          idx === 1
            ? { kind: 'gradient', a: '#336699', b: '#112233', angleDeg: 180 }
            : { kind: 'color', a: '#112233' },
        camera: { pos: [0, 1.5, 5], lookAt: [0, 0.5, 0], fov: 42 },
        nodes: [],
      };
    }),
    captions: {
      mode: 'words',
      stylePreset: 'default',
      words: [
        { t0: 0.2, t1: 0.5, text: 'হ্যালো' },
        { t0: 0.55, t1: 0.9, text: 'বন্ধুরা।' },
        { t0: 2.0, t1: 2.4, text: 'নতুন' },
        { t0: 2.45, t1: 2.9, text: 'ভিডিও' },
      ],
    },
    audio: {},
  };
}

test('buildSceneBlocks sums to total duration with deterministic darkened fills and plan titles', () => {
  const spec = sampleSpec([4, 6, 5]);
  const plan = {
    beats: [
      { id: 'b1', title: 'Hook' },
      { id: 'b2', title: 'Main point' },
      { id: 'b3', title: 'Outro' },
    ],
  };
  const blocks = buildSceneBlocks(spec, plan);
  assert.equal(blocks.length, 3);
  assert.equal(blocks.reduce((sum, b) => sum + b.dur, 0), 15);
  assert.deepEqual(blocks.map((b) => b.start), [0, 4, 10]);
  assert.deepEqual(blocks.map((b) => b.end), [4, 10, 15]);
  assert.deepEqual(blocks.map((b) => b.title), ['Hook', 'Main point', 'Outro']);
  assert.match(blocks[0].bgHex, /^#[0-9a-f]{6}$/);
  assert.notEqual(blocks[0].bgHex, blocks[1].bgHex);
});

test('buildCaptionChips reuses sentence/gap grouping and preserves Bengali text', () => {
  const spec = sampleSpec([4, 4]);
  const chips = buildCaptionChips(spec);
  assert.equal(chips.length, 2);
  assert.equal(chips[0].text, 'হ্যালো বন্ধুরা।');
  assert.equal(chips[1].text, 'নতুন ভিডিও');
  assert.ok(chips[0].t0 >= 0 && chips[0].t1 <= 8);

  const hidden = { ...spec, captions: { ...spec.captions, mode: 'none' } };
  assert.deepEqual(buildCaptionChips(hidden), []);
});

test('buildEditMarks maps changeLog ranges and ignores zero duration safely', () => {
  const log = [
    {
      id: 'c1',
      atIso: '2026-12-28T00:00:00.000Z',
      kind: 'look',
      title: 'Make box red',
      request: 'Make box red',
      range: { t0: 5, t1: 10, sceneIndex: 1 },
    },
  ];
  const marks = buildEditMarks(log, 20);
  assert.equal(marks.length, 1);
  assert.equal(marks[0].leftPct, 25);
  assert.equal(marks[0].widthPct, 25);
  assert.deepEqual(buildEditMarks(log, 0), []);
});

test('timeToX / xToTime round trip, clamp bounds, and stay finite for zero inputs', () => {
  const dur = 30;
  const width = 360;
  const x = timeToX(12.5, dur, width);
  assert.ok(Math.abs(x - 150) < 0.001);
  assert.ok(Math.abs(xToTime(x, dur, width) - 12.5) < 0.001);

  assert.equal(timeToX(-5, dur, width), 0);
  assert.equal(timeToX(99, dur, width), width);
  assert.equal(xToTime(-10, dur, width), 0);
  assert.equal(xToTime(999, dur, width), dur);

  assert.equal(timeToX(5, 0, width), 0);
  assert.equal(xToTime(50, dur, 0), 0);
  assert.equal(timeToX(Number.NaN, 0, 0), 0);
  assert.equal(xToTime(Number.NaN, 0, 0), 0);
});

test('pxPerSecond fits <= 60s and enforces 14 px/s minimum above 60s', () => {
  assert.equal(pxPerSecond(0, 300), 0);
  assert.equal(pxPerSecond(30, 0), 0);
  assert.equal(pxPerSecond(30, 300), 10);
  assert.equal(pxPerSecond(90, 360), EDITOR_MIN_PX_PER_SEC_LONG);
  assert.equal(timelineWidthPx(90, 360), 90 * EDITOR_MIN_PX_PER_SEC_LONG);
  assert.equal(timelineWidthPx(30, 360), 360);
});

test('formatTime formats m:ss safely', () => {
  assert.equal(formatTime(0), '0:00');
  assert.equal(formatTime(3.9), '0:03');
  assert.equal(formatTime(65), '1:05');
  assert.equal(formatTime(-4), '0:00');
  assert.equal(formatTime(Number.NaN), '0:00');
});
