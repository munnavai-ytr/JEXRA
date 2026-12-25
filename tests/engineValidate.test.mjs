import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createRegistry,
  ENGINE_LIMITS,
  registerCoreModules,
  SAMPLE_BUDGET_STRESS,
  SAMPLE_ORBIT_CUBE,
  SAMPLE_THREE_SCENE,
  summarizeIssues,
  validateSpec,
} from '../lib/engine/index.ts';

function makeRegistry() {
  const r = createRegistry();
  registerCoreModules(regOrEmpty(r));
  return r;
}

function regOrEmpty(r) {
  return r;
}

test('samples 1 and 2 validate with zero fixes', () => {
  const reg = makeRegistry();
  const r1 = validateSpec(SAMPLE_ORBIT_CUBE, reg);
  const r2 = validateSpec(SAMPLE_THREE_SCENE, reg);
  assert.equal(r1.ok, true);
  assert.deepEqual(r1.fixed, []);
  assert.equal(r2.ok, true);
  assert.deepEqual(r2.fixed, []);
});

test('budget stress sample repairs cleanly, keeps lights, and is idempotent & deterministic', () => {
  const reg = makeRegistry();
  const first = validateSpec(SAMPLE_BUDGET_STRESS, reg);
  const second = validateSpec(SAMPLE_BUDGET_STRESS, reg);

  assert.equal(first.ok, true);
  assert.deepEqual(first.spec, second.spec);
  assert.ok(first.fixed.length > 0);
  assert.ok(first.spec.scenes[0].nodes.length <= ENGINE_LIMITS.nodesPerScene);
  assert.ok(first.spec.scenes[0].nodes.some((n) => n.module === 'light'));
  assert.equal(first.spec.meta.aspect, '9:16');
  assert.equal('music' in first.spec.audio, false);

  const revalidated = validateSpec(first.spec, reg);
  assert.equal(revalidated.ok, true);
  assert.deepEqual(revalidated.fixed, []);

  const summary = summarizeIssues(first.issues);
  assert.ok(summary.length > 0 && summary.length <= 6);
});

test('validator repairs bad props, bad color ref, missing follow target, missing asset, and duplicate ids', () => {
  const reg = makeRegistry();
  const broken = structuredClone(SAMPLE_ORBIT_CUBE);
  broken.scenes[0].nodes = [
    { id: 'dup', module: 'prim', props: { shape: 'invalid_shape', size: [1, 1, 1], color: '$7' } },
    { id: 'dup', module: 'unknown.mod', props: {} },
    { id: 'img', module: 'image', props: { assetId: 'nope', size: [1, 1] } },
    { id: 'l1', module: 'light', props: { kind: 'dir', color: '#ffffff', intensity: 2 } },
  ];
  broken.scenes[0].camera.behaviors = [{ type: 'follow', nodeId: 'ghost', offset: [0, 1, 3] }];

  const res = validateSpec(broken, reg);
  assert.equal(res.ok, true);
  assert.ok(res.fixed.some((f) => f.includes('unknown module')));
  assert.ok(res.fixed.some((f) => f.includes('missing asset')));
  assert.ok(res.fixed.some((f) => f.includes('follow')));
  assert.ok(res.fixed.some((f) => f.includes('palette range')));
  assert.ok(res.fixed.some((f) => f.includes('Merged defaults')));
});

test('validator returns hard error for unsupported version, non-object, zero scenes, and > 200 KB JSON', () => {
  const reg = makeRegistry();
  assert.equal(validateSpec('not-an-object', reg).ok, false);
  assert.equal(validateSpec({ ...SAMPLE_ORBIT_CUBE, v: 2 }, reg).ok, false);
  assert.equal(validateSpec({ ...SAMPLE_ORBIT_CUBE, scenes: [] }, reg).ok, false);

  const huge = structuredClone(SAMPLE_ORBIT_CUBE);
  huge.meta.title = 'x'.repeat(210_000);
  const resHuge = validateSpec(huge, reg);
  assert.equal(resHuge.ok, false);
  assert.ok(resHuge.issues.some((i) => i.code === 'json_too_large'));
});
