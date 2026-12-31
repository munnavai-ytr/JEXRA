import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createRegistry,
  evaluateFrame,
  getOutputDurationSec,
  initClips,
  locateTime,
  registerCoreModules,
  resolveClips,
  validateSpec,
  VideoSpecSchema,
} from '../lib/engine/index.ts';
import { placeWithOffset } from '../lib/export/audioMix.ts';

function makeRegistry() {
  const reg = createRegistry();
  registerCoreModules(reg);
  return reg;
}

function makeThreeSceneSpec() {
  return {
    v: 1,
    meta: {
      id: 'spec_clips_test',
      title: 'Clip Layer Test',
      aspect: '9:16',
      width: 1080,
      height: 1920,
      fps: 30,
      durationSec: 12,
      seed: 42,
    },
    palette: {
      bg: '#0f172a',
      colors: ['#38bdf8', '#f59e0b', '#22c55e'],
    },
    scenes: [
      {
        id: 's1',
        beatId: 'b1',
        start: 0,
        dur: 4,
        background: { kind: 'color', a: '$0' },
        camera: { fovDeg: 40, pos: [0, 1, 4], target: [0, 0, 0] },
        nodes: [
          { id: 'l1', module: 'light', props: { kind: 'ambient', color: '#ffffff', intensity: 0.7 } },
          { id: 'n1', module: 'prim', props: { shape: 'box', size: [1, 1, 1], color: '$0' } },
        ],
      },
      {
        id: 's2',
        beatId: 'b2',
        start: 4,
        dur: 4,
        transitionIn: { type: 'fade', dur: 0.6 },
        background: { kind: 'color', a: '$1' },
        camera: { fovDeg: 40, pos: [0, 1, 4], target: [0, 0, 0] },
        nodes: [
          { id: 'l2', module: 'light', props: { kind: 'ambient', color: '#ffffff', intensity: 0.7 } },
          { id: 'n2', module: 'prim', props: { shape: 'sphere', size: [1, 1, 1], color: '$1' } },
        ],
      },
      {
        id: 's3',
        beatId: 'b3',
        start: 8,
        dur: 4,
        transitionIn: { type: 'slide', dur: 0.5, dir: 'l' },
        background: { kind: 'color', a: '$2' },
        camera: { fovDeg: 40, pos: [0, 1, 4], target: [0, 0, 0] },
        nodes: [
          { id: 'l3', module: 'light', props: { kind: 'ambient', color: '#ffffff', intensity: 0.7 } },
          { id: 'n3', module: 'prim', props: { shape: 'cone', size: [1, 1, 1], color: '$2' } },
        ],
      },
    ],
    captions: {
      mode: 'words',
      words: [
        { t0: 0.5, t1: 1.5, text: 'First' },
        { t0: 4.5, t1: 5.5, text: 'Second' },
        { t0: 9.0, t1: 10.0, text: 'Third' },
      ],
    },
    audio: {},
  };
}

test('no spec.edit produces identical locateTime, evaluateFrame, and getOutputDurationSec', () => {
  const spec = makeThreeSceneSpec();
  const reg = makeRegistry();

  assert.equal(resolveClips(spec), null);
  assert.equal(getOutputDurationSec(spec), 12);

  const l0 = locateTime(spec, 0);
  assert.deepEqual(l0, { t: 0, sceneIndex: 0, local: 0 });

  const lTr = locateTime(spec, 4.3);
  assert.equal(lTr.sceneIndex, 1);
  assert.ok(Math.abs(lTr.local - 0.3) < 1e-6);
  assert.ok(lTr.transition);
  assert.equal(lTr.transition.fromIndex, 0);
  assert.equal(lTr.transition.fromLocal, undefined);
  assert.ok(Math.abs(lTr.transition.progress - 0.5) < 1e-6);

  const f = evaluateFrame(spec, reg, 4.3);
  assert.ok(Math.abs(f.t - 4.3) < 1e-6);
  assert.equal(f.sceneIndex, 1);
  assert.equal(f.transition?.fromScene, 0);
  assert.equal(f.transition?.fromLocal, undefined);

  const fCap = evaluateFrame(spec, reg, 9.5);
  assert.equal(fCap.caption?.[0]?.text, 'Third');
});

test('initClips copies one clip per scene with scene transitions', () => {
  const spec = makeThreeSceneSpec();
  const clips = initClips(spec);
  assert.equal(clips.length, 3);
  assert.deepEqual(clips[0], { id: 'clip_1', sceneId: 's1', in: 0, out: 4 });
  assert.deepEqual(clips[1], {
    id: 'clip_2',
    sceneId: 's2',
    in: 0,
    out: 4,
    transition: { type: 'fade', dur: 0.6 },
  });
  assert.deepEqual(clips[2], {
    id: 'clip_3',
    sceneId: 's3',
    in: 0,
    out: 4,
    transition: { type: 'slide', dur: 0.5, dir: 'l' },
  });
});

test('reorder, split, and trim map to the right sceneIndex, local time, fromLocal, and output captions', () => {
  const base = makeThreeSceneSpec();
  const reg = makeRegistry();

  // Reorder s3 [1..3] (2s), split s1 [0..1.5] (1.5s) then s1 [2..3.5] (1.5s), transition on clip 2
  const edited = {
    ...base,
    edit: {
      clips: [
        {
          id: 'c1',
          sceneId: 's3',
          in: 1,
          out: 3,
          // First clip transition must be ignored
          transition: { type: 'fade', dur: 0.8 },
        },
        {
          id: 'c2',
          sceneId: 's1',
          in: 0,
          out: 1.5,
          // Shorter neighbour is 1.5s -> max allowed transition is 0.4 * 1.5 = 0.6s
          transition: { type: 'fade', dur: 1.2 },
        },
        {
          id: 'c3',
          sceneId: 's1',
          in: 2,
          out: 3.5,
          transition: { type: 'slide', dur: 0.5, dir: 'r' },
        },
      ],
    },
  };

  assert.equal(getOutputDurationSec(edited), 5);
  const resolved = resolveClips(edited);
  assert.ok(resolved && resolved.length === 3);
  assert.equal(resolved[0].transition, undefined);
  assert.equal(resolved[1].transition?.dur, 0.6);

  // Output t=0.5 -> c1 (s3), local = 1 + 0.5 = 1.5
  const at05 = locateTime(edited, 0.5);
  assert.equal(at05.sceneIndex, 2);
  assert.ok(Math.abs(at05.local - 1.5) < 1e-6);
  assert.equal(at05.transition, undefined);

  // Output t=2.3 -> c2 (s1), 0.3s inside c2, in transition from c1 (s3, fromLocal = 3)
  const at23 = locateTime(edited, 2.3);
  assert.equal(at23.sceneIndex, 0);
  assert.ok(Math.abs(at23.local - 0.3) < 1e-6);
  assert.equal(at23.transition?.fromIndex, 2);
  assert.equal(at23.transition?.fromLocal, 3);
  assert.ok(Math.abs((at23.transition?.progress ?? 0) - 0.5) < 1e-6);

  // Output t=4.2 -> c3 (s1), 0.7s inside c3, local = 2 + 0.7 = 2.7
  const at42 = locateTime(edited, 4.2);
  assert.equal(at42.sceneIndex, 0);
  assert.ok(Math.abs(at42.local - 2.7) < 1e-6);

  // evaluateFrame keeps frame.t at output time and evaluates captions at output time
  const frameAt1 = evaluateFrame(edited, reg, 1.0);
  assert.ok(Math.abs(frameAt1.t - 1.0) < 1e-6);
  assert.equal(frameAt1.sceneIndex, 2);
  assert.ok(Math.abs(frameAt1.localT - 2.0) < 1e-6);
  assert.equal(frameAt1.caption?.[0]?.text, 'First');

  const frameAtTr = evaluateFrame(edited, reg, 2.3);
  assert.equal(frameAtTr.transition?.fromScene, 2);
  assert.equal(frameAtTr.transition?.fromLocal, 3);

  // Spec captions are never mutated or dropped when output duration is shorter
  assert.equal(edited.captions.words?.length, 3);
  assert.equal(edited.meta.durationSec, 12);
});

test('resolveClips drops invalid sceneIds, clamps in/out, drops <0.5s, and prevents same-scene overlap', () => {
  const base = makeThreeSceneSpec();
  const messy = {
    ...base,
    edit: {
      clips: [
        { id: 'bad_scene', sceneId: 'missing', in: 0, out: 2 },
        { id: 'too_short', sceneId: 's1', in: 1, out: 1.3 },
        { id: 'ok1', sceneId: 's1', in: 0, out: 2.5 },
        // Overlaps ok1 [0..2.5] completely -> dropped
        { id: 'dup_full', sceneId: 's1', in: 0.5, out: 2.0 },
        // Partially overlaps ok1 [0..2.5] -> trimmed to [2.5..4]
        { id: 'dup_part', sceneId: 's1', in: 1.5, out: 9 },
        // Out beyond scene dur (4) -> clamped to [2..4]
        { id: 'clamped', sceneId: 's2', in: 2, out: 9 },
      ],
    },
  };

  const resolved = resolveClips(messy);
  assert.ok(resolved);
  assert.equal(resolved.length, 3);
  assert.equal(resolved[0].id, 'ok1');
  assert.deepEqual([resolved[0].in, resolved[0].out], [0, 2.5]);
  assert.equal(resolved[1].id, 'dup_part');
  assert.deepEqual([resolved[1].in, resolved[1].out], [2.5, 4]);
  assert.equal(resolved[2].id, 'clamped');
  assert.deepEqual([resolved[2].in, resolved[2].out], [2, 4]);
  assert.equal(getOutputDurationSec(messy), 6);

  // If nothing valid remains, behave as if there is no edit
  const allInvalid = {
    ...base,
    edit: {
      clips: [{ id: 'x', sceneId: 'nope', in: 0, out: 2 }],
    },
  };
  assert.equal(resolveClips(allInvalid), null);
  assert.equal(getOutputDurationSec(allInvalid), 12);
});

test('validateSpec keeps valid spec.edit intact and leaves scenes, captions, and meta.durationSec unchanged', () => {
  const reg = makeRegistry();
  const base = makeThreeSceneSpec();
  const specWithEdit = {
    ...base,
    edit: {
      clips: [
        {
          id: 'c1',
          sceneId: 's2',
          in: 0.5,
          out: 2.5,
          keys: [
            { t: 0.5, zoom: 1, x: 0, y: 0 },
            { t: 2.0, zoom: 1.5, x: 0.1, y: -0.1 },
          ],
        },
        {
          id: 'c2',
          sceneId: 's1',
          in: 0,
          out: 3,
          transition: { type: 'fade', dur: 0.5 },
        },
      ],
    },
  };

  assert.equal(VideoSpecSchema.safeParse(specWithEdit).success, true);
  const res = validateSpec(specWithEdit, reg);
  assert.equal(res.ok, true);
  assert.ok(res.spec);
  assert.deepEqual(res.fixed, []);
  assert.deepEqual(res.spec.edit, specWithEdit.edit);
  assert.equal(res.spec.meta.durationSec, 12);
  assert.equal(res.spec.captions.words?.length, 3);
  assert.equal(getOutputDurationSec(res.spec), 5);
  assert.equal(res.spec.captions.words?.[2]?.text, 'Third');
});

test('placeWithOffset applies 150ms fade at the end only when voice is cut', () => {
  const sr = 1000;
  // 2.0s constant 1.0 audio cut down to 1.0s with 0.15s fade
  const longSrc = new Float32Array(2000).fill(1);
  const cut = placeWithOffset(longSrc, sr, 0, 1.0, 0.15);
  assert.equal(cut.length, 1000);
  assert.equal(cut[0], 1);
  assert.equal(cut[849], 1);
  assert.ok(cut[925] > 0.4 && cut[925] < 0.6);
  assert.equal(cut[999], 0);

  // 0.5s audio fits cleanly inside 1.0s -> NO cut fade applied
  const shortSrc = new Float32Array(500).fill(1);
  const uncut = placeWithOffset(shortSrc, sr, 0, 1.0, 0.15);
  assert.equal(uncut.length, 1000);
  assert.equal(uncut[499], 1);
  assert.equal(uncut[500], 0);
});
