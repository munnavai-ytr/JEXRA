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
      expect(p.parts.length).toBeLessThanOrEqual(24);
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

  it('rejects invalid PropDef inputs strictly', () => {
    const base = BUILTIN_PROPS[0];
    // unknown key
    expect(parsePropDef({ ...base, extra: true }).ok).toBe(false);
    // > 24 parts
    const tooMany = Array.from({ length: 25 }, () => base.parts[0]);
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
  });

  it('builds every builtin prop without DOM with y=0 base and matching height', () => {
    clearPropCaches();
    expect(libraryPropCacheSize()).toBe(0);
    const light = [0.6, 0.7, 0.5];
    for (const def of BUILTIN_PROPS) {
      const obj = buildProp(def, light);
      obj.updateMatrixWorld(true);
      const box = new THREE.Box3().setFromObject(obj);
      const size = new THREE.Vector3();
      box.getSize(size);
      expect(Number.isFinite(size.y)).toBe(true);
      expect(Math.abs(box.min.y)).toBeLessThan(0.02);
      expect(Math.abs(size.y - def.height)).toBeLessThan(0.02);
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
        // Check forearm alignment (unless explicit large rot like coin)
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
