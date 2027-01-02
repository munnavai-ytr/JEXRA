import type { ModuleRegistry } from '../registry/registry';
import type { VideoSpec } from '../spec/types';
import { evaluateSceneAt, type FrameNode, type FrameState } from '../timeline/timeline';
import type { Vec3 } from '../util/rng';
import type { DirectorLintIssue } from './types';

const DEG2RAD = Math.PI / 180;
const EPS = 1e-6;
const DEFAULT_ASPECT = 9 / 16;

// Column-major 4x4 matrix matching Three.js Matrix4 layout.
export type Mat4 = [
  number, number, number, number,
  number, number, number, number,
  number, number, number, number,
  number, number, number, number,
];

function identityMat4(): Mat4 {
  return [
    1, 0, 0, 0,
    0, 1, 0, 0,
    0, 0, 1, 0,
    0, 0, 0, 1,
  ];
}

export function multiplyMat4(a: Mat4, b: Mat4): Mat4 {
  const out = new Array<number>(16) as Mat4;
  for (let col = 0; col < 4; col += 1) {
    const b0 = b[col * 4];
    const b1 = b[col * 4 + 1];
    const b2 = b[col * 4 + 2];
    const b3 = b[col * 4 + 3];
    for (let row = 0; row < 4; row += 1) {
      out[col * 4 + row] =
        a[row] * b0 +
        a[4 + row] * b1 +
        a[8 + row] * b2 +
        a[12 + row] * b3;
    }
  }
  return out;
}

/**
 * Composes TRS matrix using intrinsic Euler XYZ order (degrees),
 * matching Three.js `Object3D.position`, `rotation.set(..., 'XYZ')`, `scale`.
 */
export function composeTrsMatrix(pos: Vec3, rotDeg: Vec3, scale: Vec3): Mat4 {
  const x = rotDeg[0] * DEG2RAD;
  const y = rotDeg[1] * DEG2RAD;
  const z = rotDeg[2] * DEG2RAD;

  const a = Math.cos(x);
  const b = Math.sin(x);
  const c = Math.cos(y);
  const d = Math.sin(y);
  const e = Math.cos(z);
  const f = Math.sin(z);

  const ae = a * e;
  const af = a * f;
  const be = b * e;
  const bf = b * f;

  // R = Rx * Ry * Rz
  const r00 = c * e;
  const r01 = -c * f;
  const r02 = d;

  const r10 = af + be * d;
  const r11 = ae - bf * d;
  const r12 = -b * c;

  const r20 = bf - ae * d;
  const r21 = be + af * d;
  const r22 = a * c;

  const sx = scale[0];
  const sy = scale[1];
  const sz = scale[2];

  return [
    r00 * sx, r10 * sx, r20 * sx, 0,
    r01 * sy, r11 * sy, r21 * sy, 0,
    r02 * sz, r12 * sz, r22 * sz, 0,
    pos[0], pos[1], pos[2], 1,
  ];
}

export function transformPoint(m: Mat4, p: Vec3): Vec3 {
  return [
    m[0] * p[0] + m[4] * p[1] + m[8] * p[2] + m[12],
    m[1] * p[0] + m[5] * p[1] + m[9] * p[2] + m[13],
    m[2] * p[0] + m[6] * p[1] + m[10] * p[2] + m[14],
  ];
}

function subVec3(a: Vec3, b: Vec3): Vec3 {
  return [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
}

function dotVec3(a: Vec3, b: Vec3): number {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}

function crossVec3(a: Vec3, b: Vec3): Vec3 {
  return [
    a[1] * b[2] - a[2] * b[1],
    a[2] * b[0] - a[0] * b[2],
    a[0] * b[1] - a[1] * b[0],
  ];
}

function lenVec3(a: Vec3): number {
  return Math.hypot(a[0], a[1], a[2]);
}

function normVec3(a: Vec3, fallback: Vec3): Vec3 {
  const len = lenVec3(a);
  if (len <= EPS) return fallback;
  return [a[0] / len, a[1] / len, a[2] / len];
}

export interface WorldNodeTransform {
  matrix: Mat4;
  worldPos: Vec3;
  worldScale: Vec3;
}

export function computeWorldTransforms(
  nodes: readonly FrameNode[]
): Map<string, WorldNodeTransform> {
  const byId = new Map<string, FrameNode>();
  for (const n of nodes) byId.set(n.id, n);

  const cache = new Map<string, WorldNodeTransform>();

  const resolve = (node: FrameNode): WorldNodeTransform => {
    const existing = cache.get(node.id);
    if (existing) return existing;

    const localMat = composeTrsMatrix(node.pos, node.rotDeg, node.scale);
    let worldMat = localMat;
    if (node.parentId) {
      const parent = byId.get(node.parentId);
      if (parent) {
        worldMat = multiplyMat4(resolve(parent).matrix, localMat);
      }
    }

    const worldPos: Vec3 = [worldMat[12], worldMat[13], worldMat[14]];
    const worldScale: Vec3 = [
      Math.hypot(worldMat[0], worldMat[1], worldMat[2]),
      Math.hypot(worldMat[4], worldMat[5], worldMat[6]),
      Math.hypot(worldMat[8], worldMat[9], worldMat[10]),
    ];

    const out: WorldNodeTransform = { matrix: worldMat, worldPos, worldScale };
    cache.set(node.id, out);
    return out;
  };

  for (const n of nodes) {
    resolve(n);
  }
  return cache;
}

export interface ProjectedPoint {
  x: number;
  y: number;
  depth: number;
  inFront: boolean;
}

/**
 * Matches lib/render3d/math.ts `applyFrameCamera`:
 * up = [0,1,0], lookAt(target), then premultiply roll around view forward vector.
 */
export function projectToNdc(
  camera: FrameState['camera'],
  aspect: number,
  point: Vec3
): ProjectedPoint {
  const forward = normVec3(subVec3(camera.target, camera.pos), [0, 0, -1]);
  const worldUp: Vec3 =
    Math.abs(dotVec3(forward, [0, 1, 0])) > 0.999 ? [0, 0, 1] : [0, 1, 0];
  let right = normVec3(crossVec3(forward, worldUp), [1, 0, 0]);
  let up = normVec3(crossVec3(right, forward), [0, 1, 0]);

  if (Math.abs(camera.roll) > EPS) {
    const theta = camera.roll * DEG2RAD;
    const c = Math.cos(theta);
    const s = Math.sin(theta);
    // Rodrigues rotation around unit `forward` (right-handed basis: right, up, -forward):
    // forward × right = -up, forward × up = +right
    const nextRight: Vec3 = [
      right[0] * c - up[0] * s,
      right[1] * c - up[1] * s,
      right[2] * c - up[2] * s,
    ];
    const nextUp: Vec3 = [
      up[0] * c + right[0] * s,
      up[1] * c + right[1] * s,
      up[2] * c + right[2] * s,
    ];
    right = nextRight;
    up = nextUp;
  }

  const rel = subVec3(point, camera.pos);
  const camX = dotVec3(rel, right);
  const camY = dotVec3(rel, up);
  const depth = dotVec3(rel, forward);

  if (depth <= EPS) {
    return { x: 0, y: 0, depth, inFront: false };
  }

  const f = 1 / Math.tan((camera.fovDeg * DEG2RAD) / 2);
  const safeAspect = aspect > EPS ? aspect : DEFAULT_ASPECT;

  return {
    x: (camX * (f / safeAspect)) / depth,
    y: (camY * f) / depth,
    depth,
    inFront: true,
  };
}

function getLocalHalfExtents(node: FrameNode): Vec3 {
  if (node.module === 'prim') {
    const rawSize = node.props.size;
    if (Array.isArray(rawSize) && rawSize.length >= 3) {
      return [
        Math.max(0.05, Number(rawSize[0]) || 1) / 2,
        Math.max(0.05, Number(rawSize[1]) || 1) / 2,
        Math.max(0.05, Number(rawSize[2]) || 1) / 2,
      ];
    }
    return [0.5, 0.5, 0.5];
  }
  if (node.module === 'image') {
    const rawSize = node.props.size;
    if (Array.isArray(rawSize) && rawSize.length >= 2) {
      return [
        Math.max(0.05, Number(rawSize[0]) || 1) / 2,
        Math.max(0.05, Number(rawSize[1]) || 1) / 2,
        0.05,
      ];
    }
    return [0.5, 0.5, 0.05];
  }
  return [0, 0, 0];
}

function getNodeCornersWorld(
  half: Vec3,
  worldMat: Mat4
): Vec3[] {
  const [hx, hy, hz] = half;
  const localCorners: Vec3[] = [
    [-hx, -hy, -hz],
    [hx, -hy, -hz],
    [-hx, hy, -hz],
    [hx, hy, -hz],
    [-hx, -hy, hz],
    [hx, -hy, hz],
    [-hx, hy, hz],
    [hx, hy, hz],
  ];
  return localCorners.map((c) => transformPoint(worldMat, c));
}

function isCameraInsidePrim(cameraPos: Vec3, node: FrameNode, world: WorldNodeTransform): boolean {
  if (node.module !== 'prim') return false;
  const shape = typeof node.props.shape === 'string' ? node.props.shape : 'box';
  if (shape === 'plane') return false;

  const half = getLocalHalfExtents(node);
  const hx = half[0] * world.worldScale[0];
  const hy = half[1] * world.worldScale[1];
  const hz = half[2] * world.worldScale[2];
  const margin = 0.02;

  const d = subVec3(cameraPos, world.worldPos);
  if (shape === 'sphere') {
    const r = Math.max(hx, hy, hz);
    return lenVec3(d) < r - margin;
  }

  // Conservative rotated-safe sphere/AABB test around local axes derived from world matrix columns
  const m = world.matrix;
  const ax: Vec3 = normVec3([m[0], m[1], m[2]], [1, 0, 0]);
  const ay: Vec3 = normVec3([m[4], m[5], m[6]], [0, 1, 0]);
  const az: Vec3 = normVec3([m[8], m[9], m[10]], [0, 0, 1]);
  const px = Math.abs(dotVec3(d, ax));
  const py = Math.abs(dotVec3(d, ay));
  const pz = Math.abs(dotVec3(d, az));
  return px < Math.max(0, hx - margin) && py < Math.max(0, hy - margin) && pz < Math.max(0, hz - margin);
}

function projectBoundingRect(
  camera: FrameState['camera'],
  aspect: number,
  corners: Vec3[]
): {
  anyInFront: boolean;
  allBehind: boolean;
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
  overlapsFrame: boolean;
  insideFraction: number;
  span: number;
} {
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  let frontCount = 0;

  for (const c of corners) {
    const p = projectToNdc(camera, aspect, c);
    if (p.inFront) {
      frontCount += 1;
      if (p.x < minX) minX = p.x;
      if (p.x > maxX) maxX = p.x;
      if (p.y < minY) minY = p.y;
      if (p.y > maxY) maxY = p.y;
    }
  }

  if (frontCount === 0) {
    return {
      anyInFront: false,
      allBehind: true,
      minX: 0,
      maxX: 0,
      minY: 0,
      maxY: 0,
      overlapsFrame: false,
      insideFraction: 0,
      span: 0,
    };
  }

  const overlapsFrame = maxX >= -1 && minX <= 1 && maxY >= -1 && minY <= 1;
  const fullW = Math.max(EPS, maxX - minX);
  const fullH = Math.max(EPS, maxY - minY);
  const interW = Math.max(0, Math.min(1, maxX) - Math.max(-1, minX));
  const interH = Math.max(0, Math.min(1, maxY) - Math.max(-1, minY));
  const insideFraction = (interW * interH) / (fullW * fullH);
  const span = Math.max(fullW, fullH);

  return {
    anyInFront: true,
    allBehind: false,
    minX,
    maxX,
    minY,
    maxY,
    overlapsFrame,
    insideFraction,
    span,
  };
}

function hasMotionBetween(a: FrameState, b: FrameState): boolean {
  const thresh = 1e-3;
  const diffVec = (u: Vec3, v: Vec3) =>
    Math.abs(u[0] - v[0]) > thresh ||
    Math.abs(u[1] - v[1]) > thresh ||
    Math.abs(u[2] - v[2]) > thresh;

  if (diffVec(a.camera.pos, b.camera.pos)) return true;
  if (diffVec(a.camera.target, b.camera.target)) return true;
  if (Math.abs(a.camera.roll - b.camera.roll) > 0.05) return true;

  const mapB = new Map<string, FrameNode>();
  for (const n of b.nodes) mapB.set(n.id, n);

  for (const na of a.nodes) {
    if (na.module === 'ground' || !na.visible) continue;
    const nb = mapB.get(na.id);
    if (!nb || !nb.visible) return true;
    if (diffVec(na.pos, nb.pos)) return true;
    if (diffVec(na.rotDeg, nb.rotDeg)) return true;
    if (diffVec(na.scale, nb.scale)) return true;
  }
  return false;
}

/**
 * Pure geometric composition & visibility linter for a directed scene.
 */
export function lintDirectedScene(
  spec: VideoSpec,
  registry: ModuleRegistry,
  sceneIndex: number
): DirectorLintIssue[] {
  const scene = spec.scenes[sceneIndex];
  if (!scene) {
    return [{ code: 'NO_SUBJECT', severity: 'error', message: 'Scene index out of bounds.' }];
  }

  const aspect = spec.meta.width > 0 && spec.meta.height > 0
    ? spec.meta.width / spec.meta.height
    : DEFAULT_ASPECT;

  const fStart = evaluateSceneAt(spec, registry, sceneIndex, 0);
  const fMid = evaluateSceneAt(spec, registry, sceneIndex, scene.dur * 0.5);
  const fEnd = evaluateSceneAt(spec, registry, sceneIndex, scene.dur);

  const issues: DirectorLintIssue[] = [];
  const worldMap = computeWorldTransforms(fMid.nodes);

  const subjects = fMid.nodes.filter(
    (n) => n.visible && (n.module === 'prim' || n.module === 'image')
  );
  const lights = fMid.nodes.filter((n) => n.visible && n.module === 'light');

  if (subjects.length === 0) {
    issues.push({
      code: 'NO_SUBJECT',
      severity: 'error',
      message: 'Scene has no visible shapes or images.',
    });
    return issues;
  }

  if (subjects.length < 2) {
    issues.push({
      code: 'TOO_FEW_SHAPES',
      severity: 'warn',
      message: 'Scene has only one shape; add supporting shapes for depth.',
    });
  }

  if (lights.length === 0) {
    issues.push({
      code: 'NO_LIGHT',
      severity: 'warn',
      message: 'Scene has no visible light node.',
    });
  }

  if (!hasMotionBetween(fStart, fMid) && !hasMotionBetween(fMid, fEnd)) {
    issues.push({
      code: 'NO_MOTION',
      severity: 'warn',
      message: 'Scene has no camera or object motion.',
    });
  }

  // Pick hero subject: largest world-scaled bounding volume (prefer non-plane shapes).
  let hero: FrameNode = subjects[0];
  let heroScore = -1;

  for (const s of subjects) {
    const world = worldMap.get(s.id) ?? {
      matrix: identityMat4(),
      worldPos: s.pos,
      worldScale: s.scale,
    };

    if (isCameraInsidePrim(fMid.camera.pos, s, world)) {
      issues.push({
        code: 'CAMERA_INSIDE',
        severity: 'error',
        message: `Camera starts inside node "${s.id}". Move the camera back.`,
        nodeId: s.id,
      });
    }

    const half = getLocalHalfExtents(s);
    const sx = half[0] * world.worldScale[0];
    const sy = half[1] * world.worldScale[1];
    const sz = half[2] * world.worldScale[2];
    const isPlane = s.module === 'prim' && s.props.shape === 'plane';
    const score = (sx * 2) * (sy * 2) * Math.max(0.1, sz * 2) * (isPlane ? 0.25 : 1);
    if (score > heroScore) {
      heroScore = score;
      hero = s;
    }
  }

  const heroWorld = worldMap.get(hero.id) ?? {
    matrix: identityMat4(),
    worldPos: hero.pos,
    worldScale: hero.scale,
  };
  const heroHalf = getLocalHalfExtents(hero);
  const heroCorners = getNodeCornersWorld(heroHalf, heroWorld.matrix);
  const heroCenterProj = projectToNdc(fMid.camera, aspect, heroWorld.worldPos);
  const heroRect = projectBoundingRect(fMid.camera, aspect, heroCorners);

  if (heroRect.allBehind || !heroRect.overlapsFrame) {
    issues.push({
      code: 'HERO_OFF_FRAME',
      severity: 'error',
      message: `Hero "${hero.id}" is outside the 9:16 camera frame. Center it and adjust camera target/distance.`,
      nodeId: hero.id,
    });
  } else {
    const centerOutsideSafe =
      !heroCenterProj.inFront ||
      Math.abs(heroCenterProj.x) > 0.85 ||
      Math.abs(heroCenterProj.y) > 0.85;
    if (centerOutsideSafe || heroRect.insideFraction < 0.5) {
      issues.push({
        code: 'MOSTLY_OFF_FRAME',
        severity: 'warn',
        message: `Hero "${hero.id}" is near or cropped by the edge of the 9:16 frame.`,
        nodeId: hero.id,
      });
    }

    if (heroRect.span < 0.15) {
      issues.push({
        code: 'TOO_SMALL',
        severity: 'warn',
        message: `Hero "${hero.id}" appears very small in frame. Move camera closer or increase size.`,
        nodeId: hero.id,
      });
    }
  }

  return issues;
}
