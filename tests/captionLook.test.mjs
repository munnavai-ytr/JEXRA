import test from 'node:test';
import assert from 'node:assert/strict';
import {
  CaptionLookSchema,
  createRegistry,
  registerCoreModules,
  SAMPLE_ORBIT_CUBE,
  validateSpec,
} from '../lib/engine/index.ts';

function makeRegistry() {
  const r = createRegistry();
  registerCoreModules(r);
  return r;
}

test('CaptionLookSchema validates strict fields and rejects out-of-range or unknown keys', () => {
  assert.equal(
    CaptionLookSchema.safeParse({
      font: 'modern',
      anim: 'rise',
      outline: 'thick',
      box: 'dark',
      dx: -0.25,
      dy: 0.3,
      zoom: 1.4,
      rotate: -15,
    }).success,
    true
  );

  assert.equal(CaptionLookSchema.safeParse({ font: 'comic' }).success, false);
  assert.equal(CaptionLookSchema.safeParse({ dx: 0.9 }).success, false);
  assert.equal(CaptionLookSchema.safeParse({ zoom: 0.2 }).success, false);
  assert.equal(CaptionLookSchema.safeParse({ zoom: 2.5 }).success, false);
  assert.equal(CaptionLookSchema.safeParse({ rotate: 60 }).success, true);
  assert.equal(CaptionLookSchema.safeParse({ rotate: 180 }).success, true);
  assert.equal(CaptionLookSchema.safeParse({ rotate: -180 }).success, true);
  assert.equal(CaptionLookSchema.safeParse({ rotate: 181 }).success, false);
  assert.equal(CaptionLookSchema.safeParse({ rotate: -181 }).success, false);
  assert.equal(CaptionLookSchema.safeParse({ extraField: true }).success, false);
});

test('validateSpec clamps out-of-range look numbers, strips unknown keys, and drops invalid fields', () => {
  const reg = makeRegistry();
  const spec = structuredClone(SAMPLE_ORBIT_CUBE);
  spec.captions = {
    mode: 'words',
    words: [{ t0: 0, t1: 0.8, text: 'Hello' }],
    stylePreset: 'default',
    look: {
      font: 'clean',
      anim: 'bogus',
      dx: '0.8',
      dy: -0.9,
      zoom: 3.2,
      rotate: -90,
      unknownProp: 123,
    },
  };

  const first = validateSpec(spec, reg);
  assert.equal(first.ok, true);
  assert.ok(first.spec);
  assert.ok(first.fixed.length > 0);
  assert.deepEqual(first.spec.captions.look, {
    font: 'clean',
    dx: 0.45,
    dy: -0.45,
    zoom: 2,
    rotate: -45,
  });

  // Idempotent on second validation pass
  const second = validateSpec(first.spec, reg);
  assert.equal(second.ok, true);
  assert.deepEqual(second.fixed, []);
  assert.deepEqual(second.spec?.captions.look, first.spec.captions.look);
});

test('validateSpec omits captions.look when empty or completely invalid', () => {
  const reg = makeRegistry();
  const spec = structuredClone(SAMPLE_ORBIT_CUBE);
  spec.captions = {
    mode: 'words',
    words: [{ t0: 0, t1: 0.5, text: 'বাংলা' }],
    look: {
      font: 'nope',
      anim: 42,
      extra: 'x',
    },
  };

  const res = validateSpec(spec, reg);
  assert.equal(res.ok, true);
  assert.ok(res.spec);
  assert.equal('look' in res.spec.captions, false);
});
