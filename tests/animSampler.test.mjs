import { describe, expect, test } from 'bun:test';
import {
  ANIM_NEUTRAL_BASE,
  applyClip,
  easeValue,
  sampleClip,
} from '../lib/shortkit/library/animations/clip';

const sampleDef = {
  version: 1,
  id: 'armLift',
  name: 'Arm Lift',
  blurb: 'Raises right hand smoothly',
  category: 'gesture',
  tags: ['test'],
  frames: 30,
  loop: false,
  startsNeutral: true,
  endsNeutral: true,
  source: 'custom',
  keys: [
    { t: 0 },
    { t: 0.5, ease: 'smooth', handR: [0.6, 1.1, 0.25], hips: { up: -0.1 }, face: 'grin' },
    { t: 1, ease: 'smooth' },
  ],
};

describe('animSampler', () => {
  test('is deterministic for the same frame', () => {
    const a = sampleClip(sampleDef, 12);
    const b = sampleClip(sampleDef, 12);
    expect(a).toEqual(b);
  });

  test('easeValue stays bounded and back overshoot <= 8%', () => {
    for (const ease of ['smooth', 'linear', 'in', 'out', 'back', 'hold']) {
      expect(easeValue(0, ease)).toBeCloseTo(0, 5);
      expect(easeValue(1, ease)).toBeCloseTo(1, 5);
      for (let i = 0; i <= 20; i++) {
        const v = easeValue(i / 20, ease);
        expect(Number.isFinite(v)).toBe(true);
        expect(v).toBeGreaterThanOrEqual(-0.081);
        expect(v).toBeLessThanOrEqual(1.081);
      }
    }
    expect(easeValue(0.5, 'hold')).toBe(0);
  });

  test('auto-blends neutral edges when startsNeutral/endsNeutral are true', () => {
    const p0 = sampleClip(sampleDef, 0);
    expect(p0.handR).toEqual([...ANIM_NEUTRAL_BASE.handR]);
    const pEnd = sampleClip(sampleDef, 30);
    expect(pEnd.handR).toEqual([...ANIM_NEUTRAL_BASE.handR]);
  });

  test('wraps cleanly when loop is true', () => {
    const loopDef = { ...sampleDef, loop: true };
    const a = sampleClip(loopDef, 5);
    const b = sampleClip(loopDef, 35);
    expect(a.handR[1]).toBeCloseTo(b.handR[1], 5);
  });

  test('applyClip produces finite Pose3 and rotates lean with turn0', () => {
    const base = {
      hips: [0, ANIM_NEUTRAL_BASE.hipY, 0],
      turn: 0,
      footR: { p: [0.28, 0.034, 0], heading: -0.45, toe: 0 },
      footL: { p: [-0.28, 0.034, 0], heading: 0.45, toe: 0 },
      handR: [...ANIM_NEUTRAL_BASE.handR],
      handL: [...ANIM_NEUTRAL_BASE.handL],
      face: { eyes: 'O', mouth: 'smile' },
    };
    const cp = sampleClip(
      {
        ...sampleDef,
        keys: [
          { t: 0 },
          { t: 0.5, lean: [0, 0.4], handR: [0.6, 0.9, 0.2], face: 'shocked' },
          { t: 1 },
        ],
      },
      15
    );
    const posed = applyClip(base, cp, {
      turn0: Math.PI / 2,
      hips0: [0, ANIM_NEUTRAL_BASE.hipY, 0],
      floorY: 0,
      baseFace: base.face,
    });
    expect(posed.lean[0]).toBeGreaterThan(0.2);
    expect(Math.abs(posed.lean[1])).toBeLessThan(0.05);
    expect(posed.face.mouth).toBe('o');
  });
});
