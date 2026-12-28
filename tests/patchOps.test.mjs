import test from 'node:test';
import assert from 'node:assert/strict';
import { createRegistry, registerCoreModules } from '../lib/engine/index.ts';
import {
  applyPatchOps,
  isForbiddenPatchTarget,
  MAX_PATCH_OPS,
  PatchOpSchema,
} from '../lib/edit/patchOps.ts';

function makeRegistry() {
  const reg = createRegistry();
  registerCoreModules(reg);
  return reg;
}

function makeBaseSpec() {
  return {
    v: 1,
    meta: {
      title: 'Patch Test',
      aspect: '9:16',
      width: 720,
      height: 1280,
      fps: 30,
      durationSec: 8,
      seed: 1,
    },
    palette: { bg: '#111827', primary: '#38bdf8', accent: '#f59e0b' },
    scenes: [
      {
        id: 's1',
        beatId: 'b1',
        start: 0,
        dur: 4,
        background: '#111827',
        camera: { pos: [0, 1.5, 5], lookAt: [0, 0.5, 0], fov: 42 },
        nodes: [
          {
            id: 'amb',
            module: 'light',
            props: { kind: 'ambient', color: '#ffffff', intensity: 0.6 },
          },
          {
            id: 'key',
            module: 'light',
            props: { kind: 'dir', color: '#ffffff', intensity: 1.5, castShadow: true },
            transform: { pos: [3, 5, 4] },
          },
          {
            id: 'floor',
            module: 'ground',
            props: { color: '#1f2937', size: 12 },
          },
          {
            id: 'hero_box',
            module: 'prim',
            props: { shape: 'box', size: [1.2, 1.2, 1.2], color: '#38bdf8' },
            transform: { pos: [0, 0.8, 0], scale: [1, 1, 1] },
            behaviors: [{ type: 'spin', axis: 'y', rps: 1.0 }],
          },
          {
            id: 'prop_orb',
            module: 'prim',
            props: { shape: 'sphere', size: [0.5, 0.5, 0.5], color: '#f59e0b' },
            transform: { pos: [1.8, 0.6, -0.5] },
          },
        ],
      },
      {
        id: 's2',
        beatId: 'b2',
        start: 4,
        dur: 4,
        background: '#1e293b',
        camera: { pos: [0, 1.2, 5], lookAt: [0, 0.5, 0], fov: 42 },
        nodes: [
          {
            id: 'amb2',
            module: 'light',
            props: { kind: 'ambient', color: '#ffffff', intensity: 0.6 },
          },
          {
            id: 'hero2',
            module: 'prim',
            props: { shape: 'cylinder', size: [1, 1.5, 1], color: '#22c55e' },
            transform: { pos: [0, 0.8, 0] },
          },
        ],
      },
    ],
    captions: { mode: 'words', stylePreset: 'default', words: [{ t0: 0, t1: 0.4, text: 'Hi' }] },
    audio: {},
  };
}

test('isForbiddenPatchTarget blocks protected spec paths', () => {
  assert.equal(isForbiddenPatchTarget('audio'), true);
  assert.equal(isForbiddenPatchTarget('audio.voice'), true);
  assert.equal(isForbiddenPatchTarget('captions.words'), true);
  assert.equal(isForbiddenPatchTarget('meta.durationSec'), true);
  assert.equal(isForbiddenPatchTarget('dur'), true);
  assert.equal(isForbiddenPatchTarget('start'), true);
  assert.equal(isForbiddenPatchTarget('hero_box'), false);
});

test('applyPatchOps applies color, light, camera, move, scale, spin speed, effects, transition deterministically', () => {
  const reg = makeRegistry();
  const base = makeBaseSpec();
  const ops = [
    { op: 'set_color', sceneId: 'b1', target: 'node', nodeId: 'hero_box', color: '#ef4444' },
    { op: 'move_node', sceneId: 'b1', nodeId: 'hero_box', dx: -0.6 },
    { op: 'scale_node', sceneId: 'b1', nodeId: 'hero_box', factor: 1.25 },
    { op: 'set_behavior_speed', sceneId: 'b1', nodeId: 'hero_box', factor: 0.5 },
    { op: 'set_light', sceneId: 'b1', mood: 'night' },
    { op: 'set_camera', sceneId: 'b1', framing: 'close', move: 'orbit', speed: 'slow' },
    { op: 'set_effects', sceneId: 'b1', bloom: true, vignette: true },
    { op: 'set_transition', sceneId: 's2', type: 'fade' },
  ];

  const res = applyPatchOps(base, ops, reg);
  assert.equal(res.ok, true, res.error);
  assert.equal(res.applied.length, ops.length);

  const s1 = res.spec.scenes[0];
  const hero = s1.nodes.find((n) => n.id === 'hero_box');
  assert.equal(hero.props.color, '#ef4444');
  assert.equal(hero.transform.pos[0], -0.6);
  assert.equal(hero.transform.scale[0], 1.25);
  assert.equal(hero.behaviors[0].rps, 0.5);
  assert.equal(s1.transitionIn, undefined);
  assert.equal(res.spec.scenes[1].transitionIn?.type, 'fade');

  // Protected fields untouched
  assert.deepEqual(res.spec.captions, base.captions);
  assert.equal(res.spec.scenes[0].start, base.scenes[0].start);
  assert.equal(res.spec.scenes[0].dur, base.scenes[0].dur);
  assert.equal(res.spec.meta.durationSec, base.meta.durationSec);
});

test('applyPatchOps rejects hiding the only visible subject (NO_SUBJECT lint error) and supports duplicate/remove', () => {
  const reg = makeRegistry();
  const base = makeBaseSpec();

  const hideOnly = applyPatchOps(
    base,
    [{ op: 'set_visible', sceneId: 's2', nodeId: 'hero2', visible: false }],
    reg
  );
  assert.equal(hideOnly.ok, false);

  const dup = applyPatchOps(
    base,
    [{ op: 'duplicate_node', sceneId: 's1', nodeId: 'prop_orb', offset: [0.5, 0, 0] }],
    reg
  );
  assert.equal(dup.ok, true, dup.error);
  assert.equal(dup.spec.scenes[0].nodes.length, base.scenes[0].nodes.length + 1);

  const rem = applyPatchOps(
    base,
    [{ op: 'remove_node', sceneId: 's1', nodeId: 'prop_orb' }],
    reg
  );
  assert.equal(rem.ok, true, rem.error);
  assert.equal(rem.spec.scenes[0].nodes.find((n) => n.id === 'prop_orb'), undefined);
});

test('PatchOpSchema enforces strict shapes and MAX_PATCH_OPS limit', () => {
  assert.equal(
    PatchOpSchema.safeParse({
      op: 'set_color',
      sceneId: 's1',
      target: 'node',
      nodeId: 'hero_box',
      color: 'red',
    }).success,
    false
  );
  assert.equal(
    PatchOpSchema.safeParse({
      op: 'set_color',
      sceneId: 's1',
      target: 'audio',
      color: '#ff0000',
    }).success,
    false
  );

  const reg = makeRegistry();
  const base = makeBaseSpec();
  const tooMany = Array.from({ length: MAX_PATCH_OPS + 1 }, () => ({
    op: 'set_light',
    sceneId: 's1',
    mood: 'day',
  }));
  const res = applyPatchOps(base, tooMany, reg);
  assert.equal(res.ok, false);
});
