import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildCaptionChips,
  buildEditMarks,
  buildSceneBlocks,
  clampPxPerSecond,
  contentWidthPx,
  EDITOR_DEFAULT_PX_PER_SEC,
  EDITOR_MAX_PX_PER_SEC,
  EDITOR_MIN_LABEL_SPACING_PX,
  EDITOR_MIN_PX_PER_SEC,
  EDITOR_MIN_PX_PER_SEC_LONG,
  flingDistance,
  flingSteps,
  formatTime,
  isHorizontalDrag,
  pinchZoomPxPerSecond,
  pxPerSecond,
  rulerTicks,
  sceneGradientCss,
  sceneSignature,
  scrollLeftForTime,
  thumbnailTimes,
  timelineWidthPx,
  timeForScrollLeft,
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

test('clampPxPerSecond bounds values between 24 and 160 and defaults safely', () => {
  assert.equal(clampPxPerSecond(48), 48);
  assert.equal(clampPxPerSecond(10), EDITOR_MIN_PX_PER_SEC);
  assert.equal(clampPxPerSecond(500), EDITOR_MAX_PX_PER_SEC);
  assert.equal(clampPxPerSecond(0), EDITOR_DEFAULT_PX_PER_SEC);
  assert.equal(clampPxPerSecond(-20), EDITOR_DEFAULT_PX_PER_SEC);
  assert.equal(clampPxPerSecond(Number.NaN), EDITOR_DEFAULT_PX_PER_SEC);
  assert.equal(clampPxPerSecond(Number.POSITIVE_INFINITY), EDITOR_DEFAULT_PX_PER_SEC);
});

test('contentWidthPx adds viewport padding for centered playhead scrolling', () => {
  assert.equal(contentWidthPx(30, 48, 332), 30 * 48 + 332);
  assert.equal(contentWidthPx(0, 48, 300), 300);
  assert.equal(contentWidthPx(-10, 48, -50), 0);
  assert.equal(contentWidthPx(Number.NaN, 48, 200), 200);
});

test('scrollLeftForTime and timeForScrollLeft round trip and clamp safely', () => {
  const dur = 28;
  const pps = 48;
  const left = scrollLeftForTime(12.25, pps, dur);
  assert.equal(left, 12.25 * pps);
  assert.ok(Math.abs(timeForScrollLeft(left, pps, dur) - 12.25) < 0.0001);

  assert.equal(scrollLeftForTime(-5, pps, dur), 0);
  assert.equal(scrollLeftForTime(99, pps, dur), dur * pps);
  assert.equal(scrollLeftForTime(Number.NaN, pps, dur), 0);

  assert.equal(timeForScrollLeft(-20, pps, dur), 0);
  assert.equal(timeForScrollLeft(99999, pps, dur), dur);
  assert.equal(timeForScrollLeft(100, pps, 0), 0);
  assert.equal(timeForScrollLeft(Number.NaN, pps, dur), 0);
});

test('rulerTicks adapts major spacing to keep labels >= 56px apart', () => {
  for (const pps of [24, 36, 48, 60, 100, 160]) {
    const ticks = rulerTicks(30, pps);
    const majors = ticks.filter((tk) => tk.isMajor);
    assert.ok(majors.length >= 2);
    assert.equal(majors[0].t, 0);
    assert.equal(majors[0].label, '0:00');
    for (let i = 1; i < majors.length; i += 1) {
      const gapPx = (majors[i].t - majors[i - 1].t) * pps;
      assert.ok(
        gapPx >= EDITOR_MIN_LABEL_SPACING_PX,
        `expected gap >= ${EDITOR_MIN_LABEL_SPACING_PX}px at ${pps} px/s, got ${gapPx}`
      );
    }
  }
  assert.deepEqual(rulerTicks(0, 48), []);
  assert.deepEqual(rulerTicks(-5, 48), []);
  assert.deepEqual(rulerTicks(Number.NaN, 48), []);
});

test('pinchZoomPxPerSecond scales proportionally, clamps, and handles bad inputs', () => {
  assert.equal(pinchZoomPxPerSecond(48, 100, 200), 96);
  assert.equal(pinchZoomPxPerSecond(48, 100, 10), EDITOR_MIN_PX_PER_SEC);
  assert.equal(pinchZoomPxPerSecond(120, 100, 300), EDITOR_MAX_PX_PER_SEC);
  assert.equal(pinchZoomPxPerSecond(48, 0, 200), 48);
  assert.equal(pinchZoomPxPerSecond(48, 100, -50), 48);
  assert.equal(pinchZoomPxPerSecond(Number.NaN, 100, 150), 72);
});

test('sceneGradientCss produces a vertical dark-bottom linear gradient', () => {
  const css = sceneGradientCss('#336699');
  assert.match(css, /^linear-gradient\(180deg, #[0-9a-f]{6} 0%, #[0-9a-f]{6} 100%\)$/);
});

test('isHorizontalDrag requires > thresholdPx horizontal motion and horizontal dominance', () => {
  assert.equal(isHorizontalDrag(7, 2), true);
  assert.equal(isHorizontalDrag(-10, 4), true);
  assert.equal(isHorizontalDrag(6, 0), false);
  assert.equal(isHorizontalDrag(4, 1), false);
  assert.equal(isHorizontalDrag(8, 12), false);
  assert.equal(isHorizontalDrag(Number.NaN, 1), false);
  assert.equal(isHorizontalDrag(10, Number.POSITIVE_INFINITY), false);
});

test('flingSteps and flingDistance produce finite monotonically decaying steps stopping < 0.5px', () => {
  const steps = flingSteps(1.2, 0.92);
  assert.ok(steps.length > 0 && steps.length <= Math.floor(350 / 16));
  for (let i = 0; i < steps.length; i += 1) {
    assert.ok(Number.isFinite(steps[i]));
    assert.ok(Math.abs(steps[i]) >= 0.5);
    if (i > 0) {
      assert.ok(Math.abs(steps[i]) < Math.abs(steps[i - 1]));
    }
  }
  const negSteps = flingSteps(-1.0, 0.92);
  assert.ok(negSteps.every((s) => s < 0));
  assert.ok(flingDistance(1.2, 0.92) > 0);
  assert.ok(flingDistance(-1.2, 0.92) < 0);

  assert.deepEqual(flingSteps(0), []);
  assert.deepEqual(flingSteps(0.01), []);
  assert.deepEqual(flingSteps(Number.NaN), []);
  assert.equal(flingDistance(Number.NaN), 0);
});

test('sceneSignature hashes scene deterministically and detects changes', () => {
  const spec = sampleSpec([4, 6]);
  const sigA1 = sceneSignature(spec.scenes[0]);
  const sigA2 = sceneSignature({ ...spec.scenes[0] });
  const sigB = sceneSignature(spec.scenes[1]);
  assert.equal(sigA1, sigA2);
  assert.notEqual(sigA1, sigB);
});

test('thumbnailTimes samples >= 1 per scene, orders midpoints, grows step, and caps at maxCount', () => {
  const scenes30 = [
    { id: 's1', dur: 10 },
    { id: 's2', dur: 10 },
    { id: 's3', dur: 10 },
  ];
  const slots30 = thumbnailTimes(scenes30, 1.5, 24);
  assert.equal(slots30.length, 21);
  for (let i = 1; i < slots30.length; i += 1) {
    assert.ok(slots30[i].t > slots30[i - 1].t);
  }
  assert.equal(new Set(slots30.map((s) => s.sceneId)).size, 3);

  const scenesLong = [
    { id: 's1', dur: 30 },
    { id: 's2', dur: 30 },
    { id: 's3', dur: 30 },
  ];
  const slotsLong = thumbnailTimes(scenesLong, 1.5, 24);
  assert.ok(slotsLong.length <= 24 && slotsLong.length >= 3);
  assert.equal(new Set(slotsLong.map((s) => s.sceneId)).size, 3);

  const tiny = [
    { id: 'a', dur: 0.4 },
    { id: 'b', dur: 0.5 },
  ];
  const tinySlots = thumbnailTimes(tiny, 1.5, 24);
  assert.equal(tinySlots.length, 2);
  assert.equal(tinySlots[0].t, 0.2);
  assert.equal(tinySlots[1].t, 0.65);

  assert.deepEqual(thumbnailTimes([]), []);
  assert.deepEqual(thumbnailTimes([{ id: 'z', dur: 0 }]), []);
});
