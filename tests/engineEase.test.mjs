import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ease,
  interpolateColor,
  interpolateNumber,
  interpolateVec3,
  resolveColor,
} from '../lib/engine/index.ts';

const ALL_EASES = [
  'linear',
  'in',
  'out',
  'inOut',
  'inCubic',
  'outCubic',
  'inOutCubic',
  'outBack',
  'inBack',
  'outElastic',
  'outBounce',
  'step',
];

const MONOTONIC_EASES = ['linear', 'in', 'out', 'inOut', 'inCubic', 'outCubic', 'inOutCubic', 'outBounce'];

test('ease table evaluates endpoints and monotonicity cleanly', () => {
  const sampleXs = [0, 0.25, 0.5, 0.75, 1];
  for (const name of ALL_EASES) {
    const vals = sampleXs.map((x) => ease(name, x));
    assert.ok(Math.abs(vals[0] - 0) < 1e-6, `${name}(0) should be 0`);
    assert.ok(Math.abs(vals[4] - 1) < 1e-6, `${name}(1) should be 1`);
    for (const v of vals) {
      assert.ok(Number.isFinite(v), `${name} must return finite numbers`);
    }
    if (MONOTONIC_EASES.includes(name)) {
      for (let i = 1; i < vals.length; i += 1) {
        assert.ok(vals[i] >= vals[i - 1] - 1e-9, `${name} should be monotonic`);
      }
    }
  }

  assert.ok(ease('outBack', 0.5) > 1, 'outBack should overshoot > 1');
  assert.equal(ease('step', 0), 0);
  assert.equal(ease('step', 0.5), 0);
  assert.equal(ease('step', 0.99), 0);
  assert.equal(ease('step', 1), 1);
});

test('interpolation and palette ref resolution work deterministically', () => {
  const palette = { bg: '#000000', colors: ['#ff0000', '#0000ff'] };
  assert.equal(resolveColor('$bg', palette), '#000000');
  assert.equal(resolveColor('$0', palette), '#ff0000');
  assert.equal(resolveColor('$1', palette), '#0000ff');
  assert.equal(resolveColor('$7', palette), '#ff0000');

  assert.equal(interpolateNumber(10, 20, 0.5, 'linear'), 15);
  assert.deepEqual(interpolateVec3([0, 0, 0], [10, 20, 30], 0.25, 'linear'), [2.5, 5, 7.5]);
  assert.equal(interpolateColor('$0', '$1', 0.5, palette, 'linear'), '#800080');
});
