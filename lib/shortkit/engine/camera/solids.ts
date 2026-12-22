import type { V3 } from '../types';

export interface SolidBox {
  min: readonly [number, number, number];
  max: readonly [number, number, number];
}

export interface CameraBoxLimits {
  x: readonly [number, number];
  y: readonly [number, number];
  z: readonly [number, number];
}

/**
 * Returns true if point `p` lies strictly inside `solid` shrunk inward by `shrink` meters.
 */
export function pointInSolid(
  p: readonly [number, number, number],
  solid: SolidBox,
  shrink = 0.05
): boolean {
  const minX = solid.min[0] + shrink;
  const maxX = solid.max[0] - shrink;
  const minY = solid.min[1] + shrink;
  const maxY = solid.max[1] - shrink;
  const minZ = solid.min[2] + shrink;
  const maxZ = solid.max[2] - shrink;
  if (minX >= maxX || minY >= maxY || minZ >= maxZ) return false;
  return (
    p[0] > minX &&
    p[0] < maxX &&
    p[1] > minY &&
    p[1] < maxY &&
    p[2] > minZ &&
    p[2] < maxZ
  );
}

function clampToBox(p: V3, box: CameraBoxLimits): V3 {
  return [
    Math.max(box.x[0], Math.min(box.x[1], p[0])),
    Math.max(box.y[0], Math.min(box.y[1], p[1])),
    Math.max(box.z[0], Math.min(box.z[1], p[2])),
  ];
}

/**
 * Pushes a camera position out of any intersecting solid AABB along the shallowest axis,
 * keeping the result clamped inside `box`. Runs up to 3 iterations.
 */
export function pushOutOfSolids(
  pos: V3,
  solids: readonly SolidBox[],
  box: CameraBoxLimits,
  pad = 0.2
): { pos: V3; pushed: boolean } {
  let cur: V3 = [pos[0], pos[1], pos[2]];
  let pushed = false;

  for (let iter = 0; iter < 3; iter += 1) {
    let movedThisIter = false;
    for (const s of solids) {
      if (!pointInSolid(cur, s, 0)) continue;
      const dxMin = cur[0] - s.min[0];
      const dxMax = s.max[0] - cur[0];
      const dyMin = cur[1] - s.min[1];
      const dyMax = s.max[1] - cur[1];
      const dzMin = cur[2] - s.min[2];
      const dzMax = s.max[2] - cur[2];

      const candidates: Array<{ dist: number; next: V3 }> = [
        { dist: dxMin, next: [s.min[0] - pad, cur[1], cur[2]] },
        { dist: dxMax, next: [s.max[0] + pad, cur[1], cur[2]] },
        { dist: dzMin, next: [cur[0], cur[1], s.min[2] - pad] },
        { dist: dzMax, next: [cur[0], cur[1], s.max[2] + pad] },
        { dist: dyMax, next: [cur[0], s.max[1] + pad, cur[2]] },
        { dist: dyMin, next: [cur[0], s.min[1] - pad, cur[2]] },
      ];
      candidates.sort((a, b) => a.dist - b.dist);

      let chosen: V3 | null = null;
      for (const c of candidates) {
        const clamped = clampToBox(c.next, box);
        if (!pointInSolid(clamped, s, 0.01)) {
          chosen = clamped;
          break;
        }
      }
      if (!chosen) {
        chosen = clampToBox(candidates[0].next, box);
      }
      cur = chosen;
      movedThisIter = true;
      pushed = true;
    }
    if (!movedThisIter) break;
  }

  return { pos: cur, pushed };
}

/**
 * Slab-method segment-vs-AABB intersection test ignoring the first and last `margin` meters.
 */
export function segmentIntersectsAABB(
  a: readonly [number, number, number],
  b: readonly [number, number, number],
  solid: SolidBox,
  margin = 0.3
): boolean {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const dz = b[2] - a[2];
  const len = Math.hypot(dx, dy, dz);
  if (!Number.isFinite(len) || len <= margin * 2 + 1e-4) return false;

  const tStart = margin / len;
  const tEnd = 1 - margin / len;
  let tMin = tStart;
  let tMax = tEnd;

  const axes: Array<[number, number, number, number]> = [
    [a[0], dx, solid.min[0], solid.max[0]],
    [a[1], dy, solid.min[1], solid.max[1]],
    [a[2], dz, solid.min[2], solid.max[2]],
  ];

  for (const [origin, dir, minB, maxB] of axes) {
    if (Math.abs(dir) < 1e-8) {
      if (origin < minB || origin > maxB) return false;
      continue;
    }
    const inv = 1 / dir;
    let t1 = (minB - origin) * inv;
    let t2 = (maxB - origin) * inv;
    if (t1 > t2) {
      const tmp = t1;
      t1 = t2;
      t2 = tmp;
    }
    if (t1 > tMin) tMin = t1;
    if (t2 < tMax) tMax = t2;
    if (tMin > tMax) return false;
  }
  return tMax >= tMin;
}

export function isViewBlocked(
  pos: readonly [number, number, number],
  target: readonly [number, number, number],
  solids: readonly SolidBox[],
  margin = 0.3
): boolean {
  for (const s of solids) {
    if (segmentIntersectsAABB(pos, target, s, margin)) return true;
  }
  return false;
}
