import test from 'node:test';
import assert from 'node:assert/strict';
import { formatPickLabel, normalizedToNdc } from '../lib/render3d/picking.ts';

test('normalizedToNdc converts top-left normalized coordinates to WebGL NDC and clamps bounds', () => {
  assert.deepEqual(normalizedToNdc(0, 0), { x: -1, y: 1 });
  assert.deepEqual(normalizedToNdc(1, 1), { x: 1, y: -1 });
  assert.deepEqual(normalizedToNdc(0.5, 0.5), { x: 0, y: 0 });
  assert.deepEqual(normalizedToNdc(-2, 5), { x: -1, y: -1 });
  assert.deepEqual(normalizedToNdc(Number.NaN, Number.POSITIVE_INFINITY), { x: 0, y: 0 });
});

test('formatPickLabel produces clean human-readable labels from node metadata', () => {
  assert.equal(formatPickLabel('n1', 'solar_system', 'planet_sphere'), 'Solar System · Planet Sphere');
  assert.equal(formatPickLabel('n1', undefined, 'ring_mesh'), 'Ring Mesh');
  assert.equal(formatPickLabel('n1', 'backdrop_wall'), 'Backdrop Wall');
  assert.equal(formatPickLabel('hero_cube_01'), 'Hero Cube 01');
  assert.equal(formatPickLabel(''), 'Object');
});
