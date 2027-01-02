import test from 'node:test';
import assert from 'node:assert/strict';
import { applyBehaviors, evaluateBehavior } from '../lib/engine/index.ts';

const BASE = { pos: [0, 1, 0], rotDeg: [0, 0, 0], scale: [1, 1, 1] };

test('spin, bob, orbit, pulse, and follow compute expected values', () => {
  const spun = evaluateBehavior(
    { type: 'spin', axis: 'y', rps: 0.5 },
    BASE,
    { localT: 1, seed: 1, nodeId: 'n1' }
  );
  assert.equal(spun.rotDeg[1], 180);

  const bobbed = evaluateBehavior(
    { type: 'bob', axis: 'y', amp: 0.5, hz: 1 },
    BASE,
    { localT: 0.25, seed: 1, nodeId: 'n1' }
  );
  assert.ok(Math.abs(bobbed.pos[1] - 1.5) < 1e-6);

  const orbited = evaluateBehavior(
    { type: 'orbit', center: [0, 2, 0], radius: 4, rps: 0.25 },
    BASE,
    { localT: 1, seed: 1, nodeId: 'cam' }
  );
  assert.ok(Math.abs(orbited.pos[0] - 0) < 1e-6);
  assert.ok(Math.abs(orbited.pos[2] - 4) < 1e-6);

  const pulsed = evaluateBehavior(
    { type: 'pulse', amp: 0.2, hz: 1 },
    BASE,
    { localT: 0.25, seed: 1, nodeId: 'n1' }
  );
  assert.ok(Math.abs(pulsed.scale[0] - 1.2) < 1e-6);

  const followed = evaluateBehavior(
    { type: 'follow', nodeId: 'hero', offset: [0, 1, 3] },
    BASE,
    { localT: 1, seed: 1, nodeId: 'cam', lookupNodePos: (id) => (id === 'hero' ? [2, 0.5, -1] : undefined) }
  );
  assert.deepEqual(followed.pos, [2, 1.5, 2]);
});

test('shake is deterministic per (seed, id, t) and differs across ids', () => {
  const b = { type: 'shake', amp: 0.5, hz: 4 };
  const a1 = evaluateBehavior(b, BASE, { localT: 1.23, seed: 42, nodeId: 'cubeA' });
  const a2 = evaluateBehavior(b, BASE, { localT: 1.23, seed: 42, nodeId: 'cubeA' });
  const b1 = evaluateBehavior(b, BASE, { localT: 1.23, seed: 42, nodeId: 'cubeB' });

  assert.deepEqual(a1.pos, a2.pos);
  assert.notDeepEqual(a1.pos, b1.pos);
});

test('behaviors compose in array order on top of base transform', () => {
  const out = applyBehaviors(
    [
      { type: 'spin', axis: 'y', rps: 0.25 },
      { type: 'bob', axis: 'y', amp: 0.5, hz: 1 },
      { type: 'pulse', amp: 0.5, hz: 1 },
    ],
    { pos: [1, 2, 3], rotDeg: [0, 45, 0], scale: [2, 2, 2] },
    { localT: 0.25, seed: 7, nodeId: 'combo' }
  );
  assert.ok(Math.abs(out.rotDeg[1] - 67.5) < 1e-6);
  assert.ok(Math.abs(out.pos[1] - 2.5) < 1e-6);
  assert.ok(Math.abs(out.scale[0] - 3) < 1e-6);
});
