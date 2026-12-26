import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createRegistry,
  evaluateFrame,
  registerCoreModules,
  SAMPLE_ORBIT_CUBE,
} from '../lib/engine/index.ts';

test('scene extended past authored animation keyframes holds final pose without looping or snapping back', () => {
  const registry = createRegistry();
  registerCoreModules(registry);

  const base = structuredClone(SAMPLE_ORBIT_CUBE);
  const scene = base.scenes[0];
  scene.dur = 12;
  base.meta.durationSec = 12;

  const targetNode = scene.nodes.find((n) => n.id === 'hero_cube') ?? scene.nodes[0];
  assert.ok(targetNode, 'sample scene must contain a hero node');

  targetNode.behaviors = [];
  targetNode.transform = {
    pos: [
      { t: 0, v: [0, 0, 0], ease: 'linear' },
      { t: 3, v: [2, 1, -1], ease: 'linear' },
    ],
    scale: [
      { t: 0, v: 1, ease: 'linear' },
      { t: 3, v: 1.8, ease: 'linear' },
    ],
    rot: [
      { t: 0, v: [0, 0, 0], ease: 'linear' },
      { t: 3, v: [0, 1.5, 0], ease: 'linear' },
    ],
  };

  base.scenes = [scene];

  const atEnd = evaluateFrame(base, registry, 3.0);
  const atMidHold = evaluateFrame(base, registry, 6.5);
  const atLateHold = evaluateFrame(base, registry, 11.9);

  const nEnd = atEnd.nodes.find((n) => n.id === targetNode.id);
  const nMid = atMidHold.nodes.find((n) => n.id === targetNode.id);
  const nLate = atLateHold.nodes.find((n) => n.id === targetNode.id);

  assert.ok(nEnd && nMid && nLate);
  assert.deepEqual(nMid.pos, nEnd.pos);
  assert.deepEqual(nLate.pos, nEnd.pos);
  assert.deepEqual(nMid.scale, nEnd.scale);
  assert.deepEqual(nLate.scale, nEnd.scale);
  assert.deepEqual(nMid.rotDeg, nEnd.rotDeg);
  assert.deepEqual(nLate.rotDeg, nEnd.rotDeg);
});
