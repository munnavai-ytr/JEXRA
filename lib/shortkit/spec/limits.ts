import { evalTrack, type CameraTrack } from '../engine/camera/moves';
import { pirateDemoTrack } from '../engine/camera/demo';
import { canyonDemo } from '../engine/demos/canyonDemo';
import { townDemo } from '../engine/demos/townDemo';
import { getSet, getWorldCameraLimits } from '../engine/sets/registry';
import type { V3 } from '../engine/types';

export interface SetCameraLimits {
  x: readonly [number, number];
  y: readonly [number, number];
  z: readonly [number, number];
  minDist: number;
  maxDist: number;
}

/**
 * Derived from the union of each set's `stillCams`, `defaultCam(F)` sampled every 10f
 * over 0..299, and its reference demo track (`pirateDemoTrack`, `townDemo.track`,
 * `canyonDemo.track`) sampled every 10f over 0..299.
 * Expanded by max(0.4m, 12% of span) on x/z and -0.2/+0.35m on y (floored at 0.9m).
 */
export const CAMERA_LIMITS: Record<string, SetCameraLimits> = {
  'pirate-deck': {
    x: [1.998, 6.1],
    y: [1.15, 2.4],
    z: [-2.911, 2.803],
    minDist: 2.0,
    maxDist: 7.5,
  },
  'town-street': {
    x: [-6.979, 5.203],
    y: [1.05, 2.7],
    z: [0.599, 4.881],
    minDist: 2.0,
    maxDist: 7.5,
  },
  'canyon-railway': {
    x: [-7.251, 6.707],
    y: [0.95, 2.75],
    z: [-0.01, 5.928],
    minDist: 2.0,
    maxDist: 7.5,
  },
};

const REFERENCE_DEMO_TRACKS: Record<string, CameraTrack> = {
  'pirate-deck': pirateDemoTrack,
  'town-street': townDemo.track,
  'canyon-railway': canyonDemo.track,
};

export function collectKnownCameraPositions(setId: string): V3[] {
  const setDef = getSet(setId);
  const positions: V3[] = [];
  for (const sc of setDef.stillCams) {
    positions.push([...sc.cam.pos] as V3);
  }
  const demoTrack = REFERENCE_DEMO_TRACKS[setId];
  for (let f = 0; f <= 299; f += 10) {
    positions.push([...setDef.defaultCam(f).pos] as V3);
    if (demoTrack) {
      positions.push([...evalTrack(demoTrack, f).pos] as V3);
    }
  }
  return positions;
}

export function deriveSetCameraLimits(setId: string): SetCameraLimits {
  const pts = collectKnownCameraPositions(setId);
  const xs = pts.map((p) => p[0]);
  const ys = pts.map((p) => p[1]);
  const zs = pts.map((p) => p[2]);

  const minX = Math.min(...xs);
  const maxX = Math.max(...xs);
  const minY = Math.min(...ys);
  const maxY = Math.max(...ys);
  const minZ = Math.min(...zs);
  const maxZ = Math.max(...zs);

  const padX = Math.max(0.4, 0.12 * (maxX - minX));
  const padZ = Math.max(0.4, 0.12 * (maxZ - minZ));

  const r3 = (n: number) => Math.round(n * 1000) / 1000;

  return {
    x: [r3(minX - padX), r3(maxX + padX)],
    y: [r3(Math.max(0.9, minY - 0.2)), r3(maxY + 0.35)],
    z: [r3(minZ - padZ), r3(maxZ + padZ)],
    minDist: 2.0,
    maxDist: 7.5,
  };
}

export function getCameraLimits(setId: string): SetCameraLimits {
  return CAMERA_LIMITS[setId] ?? getWorldCameraLimits(setId) ?? deriveSetCameraLimits(setId);
}

export function isPointInCameraBox(
  pos: readonly [number, number, number],
  box: SetCameraLimits,
  eps = 1e-3
): boolean {
  return (
    pos[0] >= box.x[0] - eps &&
    pos[0] <= box.x[1] + eps &&
    pos[1] >= box.y[0] - eps &&
    pos[1] <= box.y[1] + eps &&
    pos[2] >= box.z[0] - eps &&
    pos[2] <= box.z[1] + eps
  );
}
