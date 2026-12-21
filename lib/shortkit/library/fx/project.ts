import type { CamFrame, V3 } from '../../engine/types';
import type { ProjectedPoint } from './types';

function sub(a: V3, b: V3): V3 {
  return [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
}

function dot(a: V3, b: V3): number {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}

function cross(a: V3, b: V3): V3 {
  return [
    a[1] * b[2] - a[2] * b[1],
    a[2] * b[0] - a[0] * b[2],
    a[0] * b[1] - a[1] * b[0],
  ];
}

function norm(v: V3): V3 {
  const l = Math.hypot(v[0], v[1], v[2]);
  return l > 1e-8 ? [v[0] / l, v[1] / l, v[2] / l] : [0, 0, -1];
}

/**
 * Projects a 3D world point to 2D compositor canvas pixels.
 * Matches Three.js PerspectiveCamera(fov, width/height) + lookAt(target) + camera roll (deg).
 */
export function projectToScreen(
  cam: CamFrame,
  p: V3,
  width: number,
  height: number
): ProjectedPoint {
  if (
    !Number.isFinite(width) ||
    !Number.isFinite(height) ||
    width <= 0 ||
    height <= 0
  ) {
    return { x: 0, y: 0, scale: 0, visible: false };
  }

  const fwd = norm(sub(cam.target, cam.pos));
  const worldUp: V3 = Math.abs(fwd[1]) > 0.99 ? [0, 0, -1] : [0, 1, 0];
  const baseRight = norm(cross(fwd, worldUp));
  const baseUp = norm(cross(baseRight, fwd));

  const rollRad = ((cam.roll ?? 0) * Math.PI) / 180;
  const cr = Math.cos(rollRad);
  const sr = Math.sin(rollRad);
  const right: V3 = [
    baseRight[0] * cr + baseUp[0] * sr,
    baseRight[1] * cr + baseUp[1] * sr,
    baseRight[2] * cr + baseUp[2] * sr,
  ];
  const up: V3 = [
    baseUp[0] * cr - baseRight[0] * sr,
    baseUp[1] * cr - baseRight[1] * sr,
    baseUp[2] * cr - baseRight[2] * sr,
  ];

  const rel = sub(p, cam.pos);
  const cz = dot(rel, fwd);
  if (!Number.isFinite(cz) || cz <= 0.05) {
    return { x: width * 0.5, y: height * 0.5, scale: 0, visible: false };
  }

  const cx = dot(rel, right);
  const cy = dot(rel, up);

  const fov = Number.isFinite(cam.fov) ? Math.min(120, Math.max(10, cam.fov)) : 46;
  const tanHalfV = Math.tan((fov * Math.PI) / 360);
  const aspect = width / height;
  const tanHalfH = tanHalfV * aspect;

  const ndcX = cx / (cz * tanHalfH);
  const ndcY = cy / (cz * tanHalfV);

  const x = (ndcX * 0.5 + 0.5) * width;
  const y = (0.5 - ndcY * 0.5) * height;
  const scale = (height * 0.5) / (cz * tanHalfV);

  const visible =
    Number.isFinite(x) &&
    Number.isFinite(y) &&
    ndcX >= -1.25 &&
    ndcX <= 1.25 &&
    ndcY >= -1.25 &&
    ndcY <= 1.25;

  return { x, y, scale, visible };
}
