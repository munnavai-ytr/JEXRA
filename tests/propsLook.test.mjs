import { describe, expect, it } from 'bun:test';
import * as THREE from 'three';
import {
  BUILTIN_PROPS,
  buildProp,
  checkProp,
  clearLibraryPropCaches,
  disposeProp,
  propAttachTransform,
} from '../lib/shortkit/library/index';
import { solvePose } from '../lib/shortkit/kit/character/skeleton';

const HERO_IDS = new Set([
  'loaf',
  'bucket',
  'sack',
  'hammer',
  'pot',
  'phone',
  'binoculars',
  'crate',
  'ladder',
  'chair',
  'steeringWheel',
  'trophy',
  'torch',
  'umbrella',
  'shovel',
]);

const E4_HEIGHTS = {
  loaf: 0.42,
  sack: 0.72,
  moneyStack: 0.24,
  coin: 0.26,
  trophy: 0.68,
  bottle: 0.52,
  cup: 0.28,
  ball: 0.4,
  hammer: 0.66,
  phone: 0.36,
  binoculars: 0.24,
  key: 0.46,
  torch: 0.82,
  umbrella: 1.12,
  flag: 1.35,
  shovel: 1.24,
  bucket: 0.56,
  pot: 0.48,
  crate: 0.66,
  ladder: 3.0,
  chair: 1.08,
  steeringWheel: 0.72,
  signBoard: 1.85,
  ropeCoil: 0.34,
};

const neutralPose = {
  hips: [0, 1.21, 0],
  turn: 0,
  footR: { p: [0.28, 0.034, 0], heading: -0.45, toe: 0 },
  footL: { p: [-0.28, 0.034, 0], heading: 0.45, toe: 0 },
  handR: [0.5, 1.55, 0.14],
  handL: [-0.5, 1.55, 0.14],
  face: { eyes: 'moon', mouth: 'smirk' },
};

describe('props visual volume & look checks (E4.1)', () => {
  it('verifies every builtin prop passes chunky 3D rules, bounds, mesh count, and preserved heights', () => {
    clearLibraryPropCaches();
    const t0 = performance.now();
    const light = [0.65, 0.85, 0.72];

    const jt = solvePose(neutralPose, new THREE.Vector3(0, 0, 1));
    const jointsLike = {
      handR: jt.handR,
      handL: jt.handL,
      elbowR: jt.elbowR,
      elbowL: jt.elbowL,
      turn: neutralPose.turn,
      toCam: { x: 0, y: 0, z: 1 },
    };

    for (const def of BUILTIN_PROPS) {
      expect(checkProp(def)).toEqual([]);
      expect(def.height).toBe(E4_HEIGHTS[def.id]);

      const minParts = HERO_IDS.has(def.id) ? 10 : 6;
      expect(def.parts.length).toBeGreaterThanOrEqual(minParts);
      expect(def.parts.length).toBeLessThanOrEqual(32);

      const shapes = new Set(def.parts.map((p) => p.shape));
      expect(shapes.size).toBeGreaterThanOrEqual(3);

      const colors = new Set();
      for (const p of def.parts) {
        colors.add(p.color.toUpperCase());
        if (p.shade2) colors.add(p.shade2.toUpperCase());
      }
      expect(colors.size).toBeGreaterThanOrEqual(4);

      const built = buildProp(def, light);
      built.updateMatrixWorld(true);

      let meshCount = 0;
      built.traverse((obj) => {
        if (obj instanceof THREE.Mesh) meshCount++;
      });
      expect(meshCount).toBeLessThanOrEqual(12);

      const box = new THREE.Box3().setFromObject(built);
      const size = new THREE.Vector3();
      box.getSize(size);
      const minRatio = def.tags.includes('flat') ? 0.15 : 0.3;
      expect(size.z / size.x).toBeGreaterThanOrEqual(minRatio);

      const mode = def.grip?.mode ?? 'one';
      const tf = propAttachTransform(jointsLike, mode === 'two' ? 'both' : 'R', def.grip, def.height, 1);
      const targetPt =
        mode === 'two' ? jt.handR.clone().add(jt.handL).multiplyScalar(0.5) : jt.handR;
      expect(tf.gripWorldPos.distanceTo(targetPt)).toBeLessThan(0.02);

      disposeProp(built);
    }

    const elapsedMs = performance.now() - t0;
    expect(elapsedMs).toBeLessThan(2000);
    clearLibraryPropCaches();
  });
});
