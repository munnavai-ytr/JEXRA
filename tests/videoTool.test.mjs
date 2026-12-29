import test from 'node:test';
import assert from 'node:assert/strict';
import { createRegistry, HEX_REGEX, registerCoreModules } from '../lib/engine/index.ts';
import { applyPatchOps, MAX_PATCH_OPS, PatchOpSchema } from '../lib/edit/patchOps.ts';
import {
  buildVideoPatchOps,
  countDraftChanges,
  emptyVideoToolDraft,
  exceedsOpLimit,
  summarizeDraft,
  VIDEO_TOOL_SWATCHES,
} from '../lib/edit/videoTool.ts';

function makeSpec() {
  return {
    version: 1,
    meta: { title: 'Test', width: 540, height: 960, fps: 30, durationSec: 6 },
    scenes: [
      {
        id: 's1',
        beatId: 'b1',
        dur: 3,
        background: { kind: 'color', a: '#111827' },
        camera: { pos: [0, 1.4, 5], target: [0, 0.8, 0], fovDeg: 42 },
        nodes: [
          { id: 'l1', module: 'light', props: { kind: 'ambient', color: '#ffffff', intensity: 0.6 } },
          { id: 'l2', module: 'light', props: { kind: 'key', color: '#ffffff', intensity: 1.8 } },
          { id: 'g1', module: 'ground', props: { color: '#222222' } },
          { id: 'p1', module: 'prim', props: { shape: 'box', color: '#ffffff' } },
        ],
      },
      {
        id: 's2',
        beatId: 'b2',
        dur: 3,
        background: { kind: 'color', a: '#111827' },
        camera: { pos: [0, 1.4, 5], target: [0, 0.8, 0], fovDeg: 42 },
        nodes: [
          { id: 'l3', module: 'light', props: { kind: 'ambient', color: '#ffffff', intensity: 0.6 } },
          { id: 'l4', module: 'light', props: { kind: 'key', color: '#ffffff', intensity: 1.8 } },
          { id: 'g2', module: 'ground', props: { color: '#222222' } },
          { id: 'p2', module: 'prim', props: { shape: 'box', color: '#ffffff' } },
        ],
      },
    ],
    captions: { mode: 'none', words: [] },
    audio: {},
  };
}

test('all swatches match HEX_REGEX', () => {
  assert.equal(VIDEO_TOOL_SWATCHES.length, 8);
  for (const s of VIDEO_TOOL_SWATCHES) {
    assert.match(s.hex, HEX_REGEX, `Invalid swatch hex: ${s.hex}`);
  }
});

test('empty draft produces no ops and 0 changes', () => {
  const draft = emptyVideoToolDraft();
  assert.deepEqual(buildVideoPatchOps(draft, ['s1', 's2']), []);
  assert.equal(countDraftChanges(draft), 0);
  assert.equal(exceedsOpLimit(draft, 2), false);
});

test('combines camera framing, move, and speed into one op per scene', () => {
  const ops = buildVideoPatchOps(
    { framing: 'close', move: 'dolly_in', speed: 'slow' },
    ['s1', 's2', 's1']
  );
  assert.equal(ops.length, 2);
  assert.deepEqual(ops[0], {
    op: 'set_camera',
    sceneId: 's1',
    framing: 'close',
    move: 'dolly_in',
    speed: 'slow',
  });
  assert.deepEqual(ops[1], {
    op: 'set_camera',
    sceneId: 's2',
    framing: 'close',
    move: 'dolly_in',
    speed: 'slow',
  });
  for (const op of ops) {
    PatchOpSchema.parse(op);
  }
});

test('static move omits speed in set_camera op', () => {
  const ops = buildVideoPatchOps(
    { framing: 'wide', move: 'static', speed: 'fast' },
    ['s1']
  );
  assert.equal(ops.length, 1);
  assert.deepEqual(ops[0], {
    op: 'set_camera',
    sceneId: 's1',
    framing: 'wide',
    move: 'static',
  });
  PatchOpSchema.parse(ops[0]);
});

test('builds valid ops for every control and applies cleanly', () => {
  const draft = {
    framing: 'medium',
    move: 'orbit',
    speed: 'normal',
    light: 'warm',
    background: '#1D4ED8',
    ground: '#14532D',
    bloom: true,
    vignette: false,
    transition: 'fade',
  };
  const ops = buildVideoPatchOps(draft, ['s1']);
  assert.equal(ops.length, 6);
  for (const op of ops) {
    PatchOpSchema.parse(op);
  }
  assert.equal(countDraftChanges(draft), 7);

  const registry = createRegistry();
  registerCoreModules(registry);
  const res = applyPatchOps(makeSpec(), ops, registry);
  assert.equal(res.ok, true, res.error || 'applyPatchOps failed');
  assert.deepEqual(res.touchedSceneIds, ['s1']);
});

test('exceedsOpLimit respects MAX_PATCH_OPS', () => {
  const heavy = {
    framing: 'close',
    light: 'night',
    background: '#0B0F1A',
    ground: '#1E293B',
    bloom: true,
    transition: 'zoom',
  };
  // 6 ops per scene: 2 scenes = 12 (allowed), 3 scenes = 18 (over limit)
  assert.equal(MAX_PATCH_OPS, 12);
  assert.equal(exceedsOpLimit(heavy, 2), false);
  assert.equal(exceedsOpLimit(heavy, 3), true);
});

test('summarizeDraft returns short plain English without emoji', () => {
  const emojiRe = /[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}\u{2B50}\u{2B55}\u{FE0F}]/u;
  const s1 = summarizeDraft({ light: 'warm', move: 'dolly_in', speed: 'slow' });
  assert.equal(s1, 'Slow zoom in camera, warm light');
  assert.equal(emojiRe.test(s1), false);

  const s2 = summarizeDraft({ bloom: true, transition: 'cut' });
  assert.equal(s2, 'Glow on, cut transition');
  assert.equal(emojiRe.test(s2), false);

  const s3 = summarizeDraft({ move: 'static', speed: 'fast' });
  assert.equal(s3, 'Still camera');
});
