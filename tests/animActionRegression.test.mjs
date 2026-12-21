import { describe, expect, test } from 'bun:test';
import { actorGroundD, actorPose } from '../lib/shortkit/engine/acting/actions';

describe('animActionRegression', () => {
  const camMid = [0, 1.2, 6];

  test('existing stand, walk, and wave actions remain unchanged and finite', () => {
    const track = {
      id: 'hero',
      castId: 'captain',
      baseFace: { eyes: 'O', mouth: 'smile' },
      defaultAt: [0, 0, 0],
      actions: [
        { type: 'stand', f0: 0, f1: 20, at: [0, 0, 0], face: 0.2 },
        { type: 'walk', f0: 20, f1: 60, from: [0, 0, 0], to: [1, 0, 0] },
        { type: 'wave', f0: 60, f1: 90, side: 'R' },
      ],
    };

    const p0 = actorPose(track, 10, camMid);
    const pWalk = actorPose(track, 40, camMid);
    const pWave = actorPose(track, 75, camMid);
    expect(p0.hips[1]).toBeCloseTo(1.21, 1);
    expect(pWalk.hips[0]).toBeGreaterThan(0);
    expect(pWave.handR[1]).toBeGreaterThan(1.5);
    expect(actorGroundD(track, 40)).toBe(0);
  });

  test('clip action plays a known builtin clip without throwing', () => {
    const track = {
      id: 'hero',
      castId: 'captain',
      baseFace: { eyes: 'O', mouth: 'smile' },
      defaultAt: [0, 0, 0],
      actions: [{ type: 'clip', f0: 10, f1: 40, id: 'cheer', face: 0 }],
    };

    const pBefore = actorPose(track, 5, camMid);
    const pMid = actorPose(track, 25, camMid);
    expect(Number.isFinite(pMid.handR[1])).toBe(true);
    expect(pMid.handR[1]).toBeGreaterThan(pBefore.handR[1] + 0.5);
  });

  test('unknown clip id falls back safely to neutral pose', () => {
    const track = {
      id: 'hero',
      castId: 'captain',
      baseFace: { eyes: 'O', mouth: 'smile' },
      defaultAt: [0, 0, 0],
      actions: [{ type: 'clip', f0: 0, f1: 30, id: 'doesNotExist' }],
    };
    const p = actorPose(track, 15, camMid);
    expect(Number.isFinite(p.hips[1])).toBe(true);
    expect(p.hips[1]).toBeCloseTo(1.21, 1);
  });

  test('terminal non-loop clip (fallBack) holds its final pose after f1', () => {
    const track = {
      id: 'hero',
      castId: 'captain',
      baseFace: { eyes: 'O', mouth: 'smile' },
      defaultAt: [0, 0, 0],
      actions: [{ type: 'clip', f0: 0, f1: 34, id: 'fallBack', face: 0 }],
    };
    const pEnd = actorPose(track, 34, camMid);
    const pAfter = actorPose(track, 50, camMid);
    expect(pAfter.hips[1]).toBeCloseTo(pEnd.hips[1], 3);
    expect(pAfter.hips[1]).toBeLessThan(0.5);
  });

  test('travel clip moves actor from -> to and interpolates ground elevation', () => {
    const track = {
      id: 'hero',
      castId: 'captain',
      baseFace: { eyes: 'O', mouth: 'smile' },
      defaultAt: [0, 0, 0],
      actions: [
        { type: 'clip', f0: 0, f1: 30, id: 'run', from: [0, 0, 0], to: [2, 1, 0] },
      ],
    };
    expect(actorGroundD(track, 15)).toBeCloseTo(1, 2);
    const pMid = actorPose(track, 15, camMid);
    expect(pMid.hips[0]).toBeGreaterThan(0.5);
  });
});
