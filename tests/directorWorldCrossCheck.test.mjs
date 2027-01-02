import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { computeWorldTransforms, projectToNdc } from '../lib/engine/director/lint.ts';

function assertVecClose(a, b, eps = 1e-4, label = '') {
  assert.ok(Math.abs(a[0] - b[0]) < eps, `${label} x mismatch: ${a[0]} vs ${b[0]}`);
  assert.ok(Math.abs(a[1] - b[1]) < eps, `${label} y mismatch: ${a[1]} vs ${b[1]}`);
  assert.ok(Math.abs(a[2] - b[2]) < eps, `${label} z mismatch: ${a[2]} vs ${b[2]}`);
}

test('lint.ts computeWorldTransforms matches Three.js Object3D world positions for nested TRS transforms', () => {
  const nodes = [
    {
      id: 'root',
      parentId: null,
      module: 'group',
      props: {},
      pos: [1.2, -0.5, 0.8],
      rotDeg: [15, 42, -23],
      scale: [1.2, 0.8, 1.5],
      visible: true,
    },
    {
      id: 'mid',
      parentId: 'root',
      module: 'group',
      props: {},
      pos: [-0.7, 1.3, -0.4],
      rotDeg: [-30, 18, 55],
      scale: [0.9, 1.1, 0.7],
      visible: true,
    },
    {
      id: 'leaf',
      parentId: 'mid',
      module: 'prim',
      props: { shape: 'box', size: [1, 1, 1], color: '#ffffff' },
      pos: [0.5, 0.4, -1.1],
      rotDeg: [10, -65, 25],
      scale: [1.3, 1.3, 1.3],
      visible: true,
    },
  ];

  const pureMap = computeWorldTransforms(nodes);

  // Build equivalent Three.js hierarchy
  const threeMap = new Map();
  const deg = Math.PI / 180;
  for (const n of nodes) {
    const obj = new THREE.Object3D();
    obj.position.set(n.pos[0], n.pos[1], n.pos[2]);
    obj.rotation.set(n.rotDeg[0] * deg, n.rotDeg[1] * deg, n.rotDeg[2] * deg, 'XYZ');
    obj.scale.set(n.scale[0], n.scale[1], n.scale[2]);
    if (n.parentId) threeMap.get(n.parentId).add(obj);
    threeMap.set(n.id, obj);
  }
  threeMap.get('root').updateMatrixWorld(true);

  const wp = new THREE.Vector3();
  const ws = new THREE.Vector3();
  for (const n of nodes) {
    const obj = threeMap.get(n.id);
    obj.getWorldPosition(wp);
    obj.getWorldScale(ws);
    const pure = pureMap.get(n.id);
    assertVecClose(pure.worldPos, [wp.x, wp.y, wp.z], 1e-4, `${n.id}.worldPos`);
    assertVecClose(pure.worldScale, [ws.x, ws.y, ws.z], 1e-4, `${n.id}.worldScale`);
  }
});

test('lint.ts projectToNdc matches Three.js PerspectiveCamera projection including camera roll', () => {
  const aspect = 9 / 16;
  const cases = [
    { pos: [0, 1.6, 5.0], target: [0, 1.0, 0], fovDeg: 40, roll: 0, point: [0.6, 1.3, -0.4] },
    { pos: [-1.4, 2.2, 4.5], target: [0.2, 0.9, -0.2], fovDeg: 44, roll: 22, point: [-0.4, 1.5, 0.3] },
    { pos: [1.1, 1.1, 5.2], target: [-0.3, 1.2, 0], fovDeg: 38, roll: -35, point: [0.2, 0.8, -0.7] },
  ];

  const deg = Math.PI / 180;
  for (const c of cases) {
    const cam = new THREE.PerspectiveCamera(c.fovDeg, aspect, 0.1, 100);
    cam.position.set(c.pos[0], c.pos[1], c.pos[2]);
    cam.up.set(0, 1, 0);
    cam.lookAt(c.target[0], c.target[1], c.target[2]);
    if (c.roll !== 0) {
      const forward = new THREE.Vector3();
      cam.getWorldDirection(forward);
      const rollQ = new THREE.Quaternion().setFromAxisAngle(forward, c.roll * deg);
      cam.quaternion.premultiply(rollQ);
    }
    cam.updateMatrixWorld(true);
    cam.updateProjectionMatrix();

    const pThree = new THREE.Vector3(c.point[0], c.point[1], c.point[2]).project(cam);
    const pPure = projectToNdc(
      { pos: c.pos, target: c.target, fovDeg: c.fovDeg, roll: c.roll },
      aspect,
      c.point
    );
    assert.equal(pPure.inFront, true);
    assert.ok(Math.abs(pPure.x - pThree.x) < 1e-3, `ndc.x mismatch: ${pPure.x} vs ${pThree.x}`);
    assert.ok(Math.abs(pPure.y - pThree.y) < 1e-3, `ndc.y mismatch: ${pPure.y} vs ${pThree.y}`);
  }
});
