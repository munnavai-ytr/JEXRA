import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  applyClipOp,
  findNearestKeyIndex,
  KEYFRAME_SNAP_SEC,
  removeClipKey,
  upsertClipKey,
} from '../lib/editor/clipOps.ts';
import { buildClipBlocks } from '../lib/editor/timeline.ts';
import {
  createRegistry,
  evaluateClipView,
  evaluateFrame,
  locateTime,
  registerCoreModules,
} from '../lib/engine/index.ts';
import {
  computeViewOffsetRect,
  VIEW_FRAME_H,
  VIEW_FRAME_W,
} from '../lib/render3d/math.ts';

function makeSpec(durs = [4, 4]) {
  let start = 0;
  const scenes = durs.map((dur, i) => {
    const sc = {
      id: `s${i + 1}`,
      beatId: `b${i + 1}`,
      start,
      dur,
      ...(i === 1 ? { transitionIn: { type: 'fade', dur: 0.5 } } : {}),
      background: { kind: 'color', a: '#112233' },
      camera: { fovDeg: 40, pos: [0, 1, 4], target: [0, 0, 0] },
      nodes: [],
    };
    start += dur;
    return sc;
  });
  return {
    v: 1,
    meta: {
      id: 'spec_keyframes',
      title: 'Keyframe Test',
      aspect: '9:16',
      width: 1080,
      height: 1920,
      fps: 30,
      durationSec: start,
      seed: 7,
    },
    palette: { bg: '#0f172a', colors: ['#38bdf8', '#f59e0b'] },
    scenes,
    captions: {
      mode: 'words',
      words: [{ t0: 0.5, t1: 2.0, text: 'Hello' }],
    },
    audio: {},
  };
}

test('evaluateClipView returns undefined when empty, holds ends, sorts keys, and uses ease in-out', () => {
  assert.equal(evaluateClipView(undefined, 1), undefined);
  assert.equal(evaluateClipView([], 1), undefined);

  // Unsorted input
  const keys = [
    { t: 3, zoom: 2.0, x: 0.4, y: -0.2 },
    { t: 1, zoom: 1.0, x: 0.0, y: 0.2 },
  ];

  // Held before first keyframe
  assert.deepEqual(evaluateClipView(keys, 0.2), { zoom: 1.0, x: 0.0, y: 0.2 });
  // Held after last keyframe
  assert.deepEqual(evaluateClipView(keys, 3.8), { zoom: 2.0, x: 0.4, y: -0.2 });

  // Midpoint (u = 0.5) => inOutCubic(0.5) = 0.5
  assert.deepEqual(evaluateClipView(keys, 2.0), { zoom: 1.5, x: 0.2, y: 0.0 });

  // Quarter point (u = 0.25) => inOutCubic(0.25) = 4 * 0.25^3 = 0.0625 (slow start, NOT linear 0.25)
  const q1 = evaluateClipView(keys, 1.5);
  assert.ok(q1);
  assert.ok(Math.abs(q1.zoom - 1.0625) < 1e-4, `expected eased zoom 1.0625, got ${q1.zoom}`);
  assert.ok(Math.abs(q1.x - 0.025) < 1e-4);

  // Three-quarter point (u = 0.75) => inOutCubic(0.75) = 0.9375 (slow end)
  const q3 = evaluateClipView(keys, 2.5);
  assert.ok(q3);
  assert.ok(Math.abs(q3.zoom - 1.9375) < 1e-4, `expected eased zoom 1.9375, got ${q3.zoom}`);

  // Single key holds forever
  assert.deepEqual(evaluateClipView([{ t: 2, zoom: 2.5, x: -0.5, y: 0.5 }], 0.1), {
    zoom: 2.5,
    x: -0.5,
    y: 0.5,
  });
});

test('evaluateFrame and locateTime omit view without spec.edit and populate view + transition.fromView with keys', () => {
  const reg = createRegistry();
  registerCoreModules(reg);
  const base = makeSpec([4, 4]);

  const baseLoc = locateTime(base, 4.1);
  assert.equal(baseLoc.view, undefined);
  assert.equal(baseLoc.transition?.fromView, undefined);

  const baseFrame = evaluateFrame(base, reg, 4.1);
  assert.equal('view' in baseFrame, false);
  assert.equal('fromView' in (baseFrame.transition ?? {}), false);

  const edited = {
    ...base,
    edit: {
      clips: [
        {
          id: 'c1',
          sceneId: 's1',
          in: 0,
          out: 4,
          keys: [
            { t: 0, zoom: 1.0, x: 0, y: 0 },
            { t: 4, zoom: 2.2, x: 0.25, y: -0.1 },
          ],
        },
        {
          id: 'c2',
          sceneId: 's2',
          in: 0,
          out: 4,
          transition: { type: 'fade', dur: 0.5 },
          keys: [{ t: 0, zoom: 1.5, x: -0.2, y: 0.3 }],
        },
      ],
    },
  };

  const trFrame = evaluateFrame(edited, reg, 4.1);
  assert.deepEqual(trFrame.view, { zoom: 1.5, x: -0.2, y: 0.3 });
  assert.ok(trFrame.transition);
  assert.deepEqual(trFrame.transition.fromView, { zoom: 2.2, x: 0.25, y: -0.1 });
});

test('computeViewOffsetRect clamps inside 1080x1920 so black edges can never appear', () => {
  assert.equal(computeViewOffsetRect(undefined), null);
  assert.equal(computeViewOffsetRect({ zoom: 1.0, x: 0.5, y: -0.5 }), null);

  // Zoom 2x centered
  const center = computeViewOffsetRect({ zoom: 2, x: 0, y: 0 });
  assert.ok(center);
  assert.equal(center.fullW, VIEW_FRAME_W);
  assert.equal(center.fullH, VIEW_FRAME_H);
  assert.equal(center.width, 540);
  assert.equal(center.height, 960);
  assert.equal(center.x, 270);
  assert.equal(center.y, 480);

  // Extreme pan stays strictly inside [0, fullW] x [0, fullH]
  for (const zoom of [1.05, 1.5, 2, 3]) {
    for (const x of [-2, -0.5, 0, 0.5, 2]) {
      for (const y of [-2, -0.5, 0, 0.5, 2]) {
        const r = computeViewOffsetRect({ zoom, x, y }, 1080, 1920);
        assert.ok(r);
        assert.ok(r.x >= -1e-6 && r.x + r.width <= 1080 + 1e-6);
        assert.ok(r.y >= -1e-6 && r.y + r.height <= 1920 + 1e-6);
      }
    }
  }
});

test('upsertClipKey, findNearestKeyIndex, and removeClipKey edit within 0.1s, sort, cap at 10, and preserve base spec', () => {
  const base = makeSpec([4, 4]);
  const add1 = upsertClipKey(base, 'clip_1', 1.0, 1.4, 0.1, -0.1, 'Add keyframe');
  assert.ok(add1);
  assert.equal(base.edit, undefined);
  assert.equal(add1.label, 'Add keyframe');
  assert.equal(add1.spec.edit.clips[0].keys.length, 1);

  // Within 0.1s updates the existing key instead of adding a duplicate
  assert.equal(findNearestKeyIndex(add1.spec.edit.clips[0].keys, 1.09, KEYFRAME_SNAP_SEC), 0);
  const edited = upsertClipKey(add1.spec, 'clip_1', 1.08, 2.0, -0.2, 0.3);
  assert.ok(edited);
  assert.equal(edited.label, 'Update keyframe');
  assert.equal(edited.spec.edit.clips[0].keys.length, 1);
  assert.deepEqual(edited.spec.edit.clips[0].keys[0], {
    t: 1.0,
    zoom: 2.0,
    x: -0.2,
    y: 0.3,
  });

  // No-op update returns null
  assert.equal(upsertClipKey(edited.spec, 'clip_1', 1.0, 2.0, -0.2, 0.3), null);

  // Adding a second key earlier keeps keys sorted by t
  const add2 = upsertClipKey(edited.spec, 'clip_1', 0.2, 1.1, 0, 0);
  assert.ok(add2);
  assert.deepEqual(
    add2.spec.edit.clips[0].keys.map((k) => k.t),
    [0.2, 1.0]
  );

  // Timeline clip blocks include keys
  const blocks = buildClipBlocks(add2.spec);
  assert.equal(blocks[0].keys?.length, 2);

  // Enforce max 10 keys per clip
  let curSpec = base;
  for (let i = 0; i < 10; i += 1) {
    const r = applyClipOp(curSpec, {
      kind: 'upsert_key',
      clipId: 'clip_1',
      t: i * 0.35,
      zoom: 1 + i * 0.1,
      x: 0,
      y: 0,
    });
    assert.ok(r, `expected key #${i + 1} to succeed`);
    curSpec = r.spec;
  }
  assert.equal(curSpec.edit.clips[0].keys.length, 10);
  assert.equal(upsertClipKey(curSpec, 'clip_1', 3.8, 2.0, 0, 0), null);

  // Remove nearest key within 0.1s
  const rm = removeClipKey(add2.spec, 'clip_1', 0.25);
  assert.ok(rm);
  assert.equal(rm.label, 'Remove keyframe');
  assert.deepEqual(
    rm.spec.edit.clips[0].keys.map((k) => k.t),
    [1.0]
  );
  const rmLast = removeClipKey(rm.spec, 'clip_1', 1.0);
  assert.ok(rmLast);
  assert.equal('keys' in rmLast.spec.edit.clips[0], false);
  assert.equal(removeClipKey(rmLast.spec, 'clip_1', 1.0), null);
});

test('KeyframePanel and EditorScreen honor Stage 4 UI rules (Lucide only, no SVG, DiamondPlus left of Undo)', () => {
  const panelSrc = fs.readFileSync('components/new/editor/KeyframePanel.tsx', 'utf8');
  const screenSrc = fs.readFileSync('components/new/editor/EditorScreen.tsx', 'utf8');

  assert.equal(/<svg/i.test(panelSrc), false);
  assert.equal(panelSrc.includes('Keyframe'), true);
  assert.equal(panelSrc.includes('Zoom'), true);
  assert.equal(panelSrc.includes('Left / Right'), true);
  assert.equal(panelSrc.includes('Up / Down'), true);
  assert.equal(panelSrc.includes('Remove this keyframe'), true);

  const diamondIdx = screenSrc.indexOf('<DiamondPlus');
  const undoIdx = screenSrc.indexOf('<Undo2');
  assert.ok(diamondIdx > 0 && undoIdx > 0 && diamondIdx < undoIdx, 'DiamondPlus must appear left of Undo');
});
