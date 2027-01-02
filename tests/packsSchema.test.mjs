import test from 'node:test';
import assert from 'node:assert/strict';
import { PackV1Schema } from '../lib/packs/types.ts';
import { PACK_EXPLAINER } from '../lib/packs/builtin/explainer.ts';

function clone(obj) {
  return JSON.parse(JSON.stringify(obj));
}

test('valid pack passes strict PackV1Schema', () => {
  const res = PackV1Schema.safeParse(PACK_EXPLAINER);
  assert.equal(res.success, true);
});

test('extra keys are rejected at root, defaults, plan, and director levels', () => {
  const extraRoot = { ...clone(PACK_EXPLAINER), origin: 'builtin' };
  assert.equal(PackV1Schema.safeParse(extraRoot).success, false);

  const extraDefaults = clone(PACK_EXPLAINER);
  extraDefaults.defaults.extra = true;
  assert.equal(PackV1Schema.safeParse(extraDefaults).success, false);

  const extraPlan = clone(PACK_EXPLAINER);
  extraPlan.plan.extra = 'x';
  assert.equal(PackV1Schema.safeParse(extraPlan).success, false);

  const extraDirector = clone(PACK_EXPLAINER);
  extraDirector.director.extra = 'x';
  assert.equal(PackV1Schema.safeParse(extraDirector).success, false);
});

test('slug, length, palette, and structure bounds are enforced', () => {
  for (const badSlug of ['AB', 'HasCaps', 'a', '-start', 'a'.repeat(41), 'bad_slug']) {
    const p = clone(PACK_EXPLAINER);
    p.id = badSlug;
    assert.equal(PackV1Schema.safeParse(p).success, false, `slug should fail: ${badSlug}`);
  }

  const badHex = clone(PACK_EXPLAINER);
  badHex.defaults.palette = ['#fff'];
  assert.equal(PackV1Schema.safeParse(badHex).success, false);

  const tooManyColors = clone(PACK_EXPLAINER);
  tooManyColors.defaults.palette = ['#000000', '#111111', '#222222', '#333333', '#444444', '#555555'];
  assert.equal(PackV1Schema.safeParse(tooManyColors).success, false);

  const tooManyGuides = clone(PACK_EXPLAINER);
  tooManyGuides.director.guides = ['a', 'b', 'c', 'd'];
  assert.equal(PackV1Schema.safeParse(tooManyGuides).success, false);

  const tooManyAvoid = clone(PACK_EXPLAINER);
  tooManyAvoid.director.avoid = ['aa', 'bb', 'cc', 'dd', 'ee', 'ff', 'gg'];
  assert.equal(PackV1Schema.safeParse(tooManyAvoid).success, false);

  const tooLongGuide = clone(PACK_EXPLAINER);
  tooLongGuide.plan.guide = 'x'.repeat(1201);
  assert.equal(PackV1Schema.safeParse(tooLongGuide).success, false);

  const revZero = clone(PACK_EXPLAINER);
  revZero.rev = 0;
  assert.equal(PackV1Schema.safeParse(revZero).success, false);
});

test('non-empty structure shares must sum to 100 and empty structure is valid', () => {
  const empty = clone(PACK_EXPLAINER);
  empty.plan.structure = [];
  assert.equal(PackV1Schema.safeParse(empty).success, true);

  const badSum = clone(PACK_EXPLAINER);
  badSum.plan.structure = [
    { role: 'hook', share: 30 },
    { role: 'body', share: 60 },
  ];
  assert.equal(PackV1Schema.safeParse(badSum).success, false);
});
