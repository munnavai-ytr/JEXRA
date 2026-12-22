import { afterEach, describe, expect, test } from 'bun:test';
import {
  clearWorldSets,
  registerBuiltinWorlds,
} from '../lib/shortkit/engine/sets/registry';
import {
  pointInSolid,
  pushOutOfSolids,
  segmentIntersectsAABB,
} from '../lib/shortkit/engine/camera/solids';
import { checkCameraTrack } from '../lib/shortkit/engine/camera/check';
import {
  worldCameraBox,
  worldCameraLimitsFromDef,
} from '../lib/shortkit/engine/sets/worldSet';
import {
  sampleCorner,
  sampleForest,
  sampleRoom,
} from '../lib/shortkit/library/worlds';
import { runWorldCameraStoryTest } from '../lib/shortkit/spec/cameraTest';

afterEach(() => {
  clearWorldSets();
});

describe('worldCamera', () => {
  test('computes distinct indoor vs outdoor camera boxes and honors valid camera.box override', () => {
    const indoor = worldCameraBox(sampleRoom);
    const indoorLim = worldCameraLimitsFromDef(sampleRoom);
    expect(indoor.min[1]).toBe(1.0);
    expect(indoor.max[1]).toBeGreaterThanOrEqual(2.0);
    expect(indoorLim.minDist).toBe(1.2);
    expect(indoorLim.maxDist).toBeLessThanOrEqual(7.5);

    const outdoor = worldCameraBox(sampleForest);
    const outdoorLim = worldCameraLimitsFromDef(sampleForest);
    expect(outdoor.min[1]).toBe(0.9);
    expect(outdoor.max[1]).toBeGreaterThanOrEqual(3.0);
    expect(outdoor.min[0]).toBeLessThan(sampleForest.bounds.x[0]);
    expect(outdoorLim.minDist).toBe(2.0);
    expect(outdoorLim.maxDist).toBe(7.5);

    const overridden = structuredClone(sampleRoom);
    overridden.camera = {
      inside: true,
      box: { x: [-3, 3], y: [1.1, 2.6], z: [-3, 3] },
    };
    const ob = worldCameraBox(overridden);
    expect(ob.min).toEqual([-3, 1.1, -3]);
    expect(ob.max).toEqual([3, 2.6, 3]);

    // Invalid override far outside bounds is ignored
    const badOverride = structuredClone(sampleRoom);
    badOverride.camera = {
      box: { x: [-100, 100], y: [1, 5], z: [-100, 100] },
    };
    const bb = worldCameraBox(badOverride);
    expect(bb.min[0]).toBeGreaterThan(-10);
  });

  test('solid helpers detect containment, push out cleanly, and intersect segments', () => {
    const solid = { min: [-1, 0, -1], max: [1, 2, 1] };
    const solids = [solid];
    const box = { x: [-10, 10], y: [0, 6], z: [-10, 10] };
    expect(pointInSolid([0, 1, 0], solid)).toBe(true);
    expect(pointInSolid([2, 1, 0], solid)).toBe(false);

    const res = pushOutOfSolids([0.6, 1, 0], solids, box, 0.2);
    expect(res.pushed).toBe(true);
    expect(pointInSolid(res.pos, solid, 0.05)).toBe(false);
    expect(res.pos[0]).toBeGreaterThan(1.0);

    expect(segmentIntersectsAABB([-3, 1, 0], [3, 1, 0], solid)).toBe(true);
    expect(segmentIntersectsAABB([-3, 4, 0], [3, 4, 0], solid)).toBe(false);
  });

  test('checkCameraTrack flags CAMERA_IN_SOLID when solids are provided', () => {
    const solids = [{ min: [-1, 0, -1], max: [1, 3, 1] }];
    const limits = { x: [-10, 10], y: [0.5, 8], z: [-10, 10], minDist: 1, maxDist: 12 };
    const track = {
      base: { pos: [0, 1.5, 0], target: [2, 1.5, 0], fov: 46, roll: 0 },
      moves: [],
    };
    const res = checkCameraTrack(track, limits, 30, solids);
    expect(res.pass).toBe(false);
    expect(res.errors.some((e) => e.includes('CAMERA_IN_SOLID'))).toBe(true);
  });

  test('runWorldCameraStoryTest runs all FRAMING x MOVE combos on sampleRoom, sampleForest, sampleCorner', () => {
    registerBuiltinWorlds();
    for (const w of [sampleRoom, sampleForest, sampleCorner]) {
      const res = runWorldCameraStoryTest(w.id);
      expect(res.tested).toBe(102);
      expect(res.pass).toBe(true);
      expect(res.failed).toBe(0);
    }
  });
});
