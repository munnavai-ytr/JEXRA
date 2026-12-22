import { describe, expect, it } from 'bun:test';
import * as THREE from 'three';
import {
  ANIM_PROPS,
  BUILTIN_PROPS,
  PropDefSchema,
  buildProp,
  checkProp,
  clearLibraryPropCaches,
  disposeProp,
  libraryPropCacheSize,
  parsePropDef,
  propAttachTransform,
  propsForHint,
  renderPropCatalogText,
} from '../lib/shortkit/library/index';
import { clearPropCaches, propCacheSize } from '../lib/shortkit/kit/character/props3';
import { solvePose } from '../lib/shortkit/kit/character/skeleton';

const neutralPose = {
  hips: [0, 1.21, 0],
  turn: 0,
  footR: { p: [0.28, 0.034, 0], heading: -0.45, toe: 0 },
  footL: { p: [-0.28, 0.034, 0], heading: 0.45, toe: 0 },
  handR: [0.5, 1.55, 0.14],
  handL: [-0.5, 1.55, 0.14],
  face: { eyes: 'moon', mouth: 'smirk' },
};

describe('props library (Part A)', () => {
  it('has 24 valid unique builtin props passing checkProp', () => {
    expect(BUILTIN_PROPS.length).toBe(24);
    const ids = new Set();
    for (const p of BUILTIN_PROPS) {
      expect(ids.has(p.id)).toBe(false);
      ids.add(p.id);
      expect(p.storyReady).toBe(true);
      expect(p.source).toBe('builtin');
      expect(p.parts.length).toBeGreaterThanOrEqual(1);
      // updated in E4.1: max parts raised from 24 to 32
      expect(p.parts.length).toBeLessThanOrEqual(32);
      expect(p.height).toBeGreaterThanOrEqual(0.15);
      expect(p.height).toBeLessThanOrEqual(3.2);
      expect(checkProp(p)).toEqual([]);
    }
  });

  it('satisfies every AnimPropHint via propsForHint', () => {
    for (const hint of ANIM_PROPS) {
      const matches = propsForHint(hint);
      expect(matches.length).toBeGreaterThanOrEqual(1);
    }
  });

  it('rejects invalid PropDef inputs strictly and validates lathe & depth rules', () => {
    const base = BUILTIN_PROPS[0];
    // unknown key
    expect(parsePropDef({ ...base, extra: true }).ok).toBe(false);
    // updated in E4.1: > 32 parts rejected
    const tooMany = Array.from({ length: 33 }, () => base.parts[0]);
    expect(parsePropDef({ ...base, parts: tooMany }).ok).toBe(false);
    // NaN / Infinity
    expect(parsePropDef({ ...base, height: NaN }).ok).toBe(false);
    expect(parsePropDef({ ...base, height: Infinity }).ok).toBe(false);
    // size <= 0
    expect(
      parsePropDef({
        ...base,
        parts: [{ ...base.parts[0], size: [0, 0.2, 0.2] }],
      }).ok
    ).toBe(false);
    // non-hex color
    expect(
      parsePropDef({
        ...base,
        parts: [{ ...base.parts[0], color: 'red' }],
      }).ok
    ).toBe(false);
    // height out of range
    expect(parsePropDef({ ...base, height: 0.1 }).ok).toBe(false);
    expect(parsePropDef({ ...base, height: 4.0 }).ok).toBe(false);
    expect(PropDefSchema.safeParse(base).success).toBe(true);

    // Lathe validation: non-ascending y, negative r, > 16 points
    const validLathe = {
      ...base,
      id: 'latheTest',
      parts: [
        {
          shape: 'lathe',
          size: [1, 1, 1],
          pos: [0, 0, 0],
          color: '#D4924A',
          profile: [
            [0, 0],
            [0.12, 0],
            [0.15, 0.2],
            [0.1, 0.4],
            [0, 0.4],
          ],
        },
      ],
    };
    expect(parsePropDef(validLathe).ok).toBe(true);
    const builtLathe = buildProp(validLathe, [0.5, 0.8, 0.6]);
    const latheBox = new THREE.Box3().setFromObject(builtLathe);
    const latheSize = new THREE.Vector3();
    latheBox.getSize(latheSize);
    expect(Math.abs(latheSize.y - base.height)).toBeLessThan(base.height * 0.01);
    disposeProp(builtLathe);

    expect(
      parsePropDef({
        ...validLathe,
        parts: [{ ...validLathe.parts[0], profile: [[0, 0.3], [0.1, 0.1], [0, 0.4]] }],
      }).ok
    ).toBe(false);
    expect(
      parsePropDef({
        ...validLathe,
        parts: [{ ...validLathe.parts[0], profile: [[-0.05, 0], [0.1, 0.2], [0, 0.3]] }],
      }).ok
    ).toBe(false);
    expect(
      parsePropDef({
        ...validLathe,
        parts: [
          {
            ...validLathe.parts[0],
            profile: Array.from({ length: 17 }, (_, i) => [0.1, i * 0.02]),
          },
        ],
      }).ok
    ).toBe(false);

    // Depth warning when depth < 0.25 * width and not tagged flat
    const flatProp = {
      ...base,
      id: 'thinPanel',
      tags: ['test'],
      parts: [{ shape: 'rbox', size: [0.8, 0.4, 0.05], pos: [0, 0.2, 0], color: '#C85B45' }],
    };
    expect(checkProp(flatProp).length).toBeGreaterThan(0);
    expect(checkProp({ ...flatProp, tags: ['test', 'flat'] })).toEqual([]);
  });

  it('builds every builtin prop without DOM with y=0 base, 1% height accuracy, <= 12 meshes, and finite positions', () => {
    clearPropCaches();
    expect(libraryPropCacheSize()).toBe(0);
    const light = [0.6, 0.7, 0.5];
    for (const def of BUILTIN_PROPS) {
      const obj = buildProp(def, light);
      obj.updateMatrixWorld(true);

      let meshCount = 0;
      obj.traverse((child) => {
        if (child instanceof THREE.Mesh) {
          meshCount++;
          const pos = child.geometry.attributes.position;
          expect(pos.count).toBeGreaterThan(0);
          for (let i = 0; i < pos.count; i++) {
            expect(Number.isFinite(pos.getX(i))).toBe(true);
            expect(Number.isFinite(pos.getY(i))).toBe(true);
            expect(Number.isFinite(pos.getZ(i))).toBe(true);
          }
        }
      });
      expect(meshCount).toBeGreaterThanOrEqual(2);
      expect(meshCount).toBeLessThanOrEqual(12);

      const box = new THREE.Box3().setFromObject(obj);
      const size = new THREE.Vector3();
      box.getSize(size);
      expect(Number.isFinite(size.y)).toBe(true);
      expect(Math.abs(box.min.y)).toBeLessThan(0.02);
      expect(Math.abs(size.y - def.height)).toBeLessThanOrEqual(def.height * 0.01);
      disposeProp(obj);
    }
    expect(libraryPropCacheSize()).toBe(BUILTIN_PROPS.length);
    expect(propCacheSize()).toBeGreaterThanOrEqual(BUILTIN_PROPS.length);
    clearPropCaches();
    expect(libraryPropCacheSize()).toBe(0);
  });

  it('attaches every builtin prop accurately in neutral pose', () => {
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
      const mode = def.grip?.mode ?? 'one';
      const hand = mode === 'two' ? 'both' : 'R';
      const tf = propAttachTransform(jointsLike, hand, def.grip, def.height, 1);
      if (mode === 'one') {
        const dist = tf.gripWorldPos.distanceTo(jt.handR);
        expect(dist).toBeLessThan(0.02);
        if (!def.grip?.rot) {
          const forearm = jt.handR.clone().sub(jt.elbowR).normalize();
          const deg = (Math.acos(Math.min(1, Math.max(-1, tf.upAxis.dot(forearm)))) * 180) / Math.PI;
          expect(deg).toBeLessThan(35);
        }
      } else {
        const mid = jt.handR.clone().add(jt.handL).multiplyScalar(0.5);
        expect(tf.gripWorldPos.distanceTo(mid)).toBeLessThan(0.02);
      }
    }
  });

  it('keeps renderPropCatalogText compact (<= 700 chars)', () => {
    const text = renderPropCatalogText();
    expect(text.length).toBeGreaterThan(20);
    expect(text.length).toBeLessThanOrEqual(700);
    expect(text).toContain('loaf=');
    expect(text).toContain('hammer=');
    expect(text).toContain('phone=');
  });
});
