import { valueNoise2D, worldRand } from './rand';
import {
  WORLD_LIMITS,
  type ArrayNode,
  type BackdropNode,
  type ExtrudeNode,
  type LightNode,
  type PrimNode,
  type RoofNode,
  type ScatterNode,
  type ScatterRegionDef,
  type StairsNode,
  type SweepNode,
  type TerrainNode,
  type V2,
  type V3,
  type WallNode,
  type WallOpeningDef,
  type WaterNode,
  type WorldBackdropKind,
  type WorldDef,
  type WorldIssue,
  type WorldNode,
  type WorldPrimShape,
  type WorldStats,
} from './types';

export type PieceShape = WorldPrimShape | 'extrude' | 'sweep' | 'terrain';

export interface PieceFlags {
  cast: boolean;
  receive: boolean;
  ink: boolean;
}

export interface PrimPieceParams {
  kind: 'prim';
  shape: WorldPrimShape;
  size: V3;
  round?: number;
  profile?: V2[];
}

export interface ExtrudePieceParams {
  kind: 'extrude';
  outline: V2[];
  triangles: [number, number, number][];
  height: number;
  capMatId?: string;
  bevel: number;
}

export interface SweepFrame {
  pos: V3;
  tangent: V3;
  right: V3;
  up: V3;
}

export interface SweepPieceParams {
  kind: 'sweep';
  profile: 'rect' | 'round';
  size: V2;
  closed: boolean;
  frames: SweepFrame[];
}

export interface TerrainPieceParams {
  kind: 'terrain';
  size: V2;
  res: number;
  amp: number;
  heights: number[];
}

export type PieceParams =
  | PrimPieceParams
  | ExtrudePieceParams
  | SweepPieceParams
  | TerrainPieceParams;

export interface Piece {
  shape: PieceShape;
  matId: string;
  /** Column-major 4x4 transform matrix (16 numbers). */
  matrix: number[];
  params: PieceParams;
  flags: PieceFlags;
  tint?: number;
  color2Mix?: number;
  tag?: string;
}

/**
 * Pure draw-batch key combining material shading class and mesh flags.
 * Flat (non-patterned) materials share batches across colors using vertex colors.
 */
export function shadingClassKey(
  matId: string,
  matDef: {
    pattern?: string;
    rough?: number;
    opacity?: number;
    emissive?: { color: string; intensity: number; night?: number };
    sway?: { amp: number; speed: number };
  },
  cast: boolean,
  receive: boolean,
  ink: boolean,
  isTerrainVC = false
): string {
  const c = cast ? 1 : 0;
  const rx = receive ? 1 : 0;
  const i = ink ? 1 : 0;
  const pattern = matDef.pattern ?? 'none';
  if (pattern !== 'none') {
    return `pat|${matId}|c:${c}|rx:${rx}|i:${i}${isTerrainVC ? '|tc:1' : ''}`;
  }
  const roughBucket = Math.round((matDef.rough ?? 0.78) * 4) / 4;
  const op = matDef.opacity ?? 1;
  const opBucket = op < 0.999 ? Math.round(op * 10) / 10 : 1;
  const emKey =
    matDef.emissive && (matDef.emissive.intensity > 0 || (matDef.emissive.night ?? 0) > 0)
      ? `${matDef.emissive.color.toLowerCase()}:${matDef.emissive.intensity.toFixed(1)}:${(matDef.emissive.night ?? 0).toFixed(1)}`
      : 'none';
  const swayKey =
    matDef.sway && matDef.sway.amp > 0
      ? `${matDef.sway.amp.toFixed(2)}:${matDef.sway.speed.toFixed(1)}`
      : '0';
  return `flat|em:${emKey}|r:${roughBucket.toFixed(2)}|op:${opBucket.toFixed(1)}|sw:${swayKey}|c:${c}|rx:${rx}|i:${i}`;
}

export function clampTint(t: number): number {
  return Math.max(-0.12, Math.min(0.12, t));
}

export interface LightPiece {
  id?: string;
  kind: 'point' | 'spot';
  color: string;
  intensity: number;
  reach: number;
  nightOnly: boolean;
  pos: V3;
  active: boolean;
}

export interface AABB {
  min: V3;
  max: V3;
}

export interface WaterPiece {
  id?: string;
  center: V2;
  size: V2;
  segX: number;
  segZ: number;
  level: number;
  color: string;
  deepColor: string;
  waveAmp: number;
  waveSpeed: number;
  opacity: number;
}

export interface BackdropPiece {
  id?: string;
  kind: WorldBackdropKind;
  radius: number;
  height: number;
  color: string;
  seed: number;
  triangles: number;
}

export interface ExpandedWorld {
  pieces: Piece[];
  lights: LightPiece[];
  waters: WaterPiece[];
  backdrops: BackdropPiece[];
  solids: AABB[];
  stats: WorldStats;
  warnings: WorldIssue[];
}

// ---------- Pure 4x4 Matrix Math (Column-Major) ----------

export function matIdentity(): number[] {
  return [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
}

export function matMul(a: readonly number[], b: readonly number[]): number[] {
  const out = new Array<number>(16).fill(0);
  for (let col = 0; col < 4; col += 1) {
    for (let row = 0; row < 4; row += 1) {
      out[col * 4 + row] =
        a[0 * 4 + row] * b[col * 4 + 0] +
        a[1 * 4 + row] * b[col * 4 + 1] +
        a[2 * 4 + row] * b[col * 4 + 2] +
        a[3 * 4 + row] * b[col * 4 + 3];
    }
  }
  return out;
}

export function matFromTRS(
  pos: V3 = [0, 0, 0],
  rot: V3 = [0, 0, 0],
  scale: number | V3 = 1
): number[] {
  const [rx, ry, rz] = rot;
  const cx = Math.cos(rx);
  const sx = Math.sin(rx);
  const cy = Math.cos(ry);
  const sy = Math.sin(ry);
  const cz = Math.cos(rz);
  const sz = Math.sin(rz);

  // Intrinsic XYZ Euler -> M = Rx * Ry * Rz (matches Three.js Euler default 'XYZ')
  const m00 = cy * cz;
  const m01 = -cy * sz;
  const m02 = sy;

  const m10 = cx * sz + sx * sy * cz;
  const m11 = cx * cz - sx * sy * sz;
  const m12 = -sx * cy;

  const m20 = sx * sz - cx * sy * cz;
  const m21 = sx * cz + cx * sy * sz;
  const m22 = cx * cy;

  const [scX, scY, scZ] = typeof scale === 'number' ? [scale, scale, scale] : scale;

  return [
    m00 * scX, m10 * scX, m20 * scX, 0,
    m01 * scY, m11 * scY, m21 * scY, 0,
    m02 * scZ, m12 * scZ, m22 * scZ, 0,
    pos[0], pos[1], pos[2], 1,
  ];
}

export function transformPoint(m: readonly number[], p: V3): V3 {
  const [x, y, z] = p;
  return [
    m[0] * x + m[4] * y + m[8] * z + m[12],
    m[1] * x + m[5] * y + m[9] * z + m[13],
    m[2] * x + m[6] * y + m[10] * z + m[14],
  ];
}

export function transformBoxToAABB(m: readonly number[], minL: V3, maxL: V3): AABB {
  let minX = Infinity;
  let minY = Infinity;
  let minZ = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  let maxZ = -Infinity;

  for (let ix = 0; ix < 2; ix += 1) {
    const x = ix === 0 ? minL[0] : maxL[0];
    for (let iy = 0; iy < 2; iy += 1) {
      const y = iy === 0 ? minL[1] : maxL[1];
      for (let iz = 0; iz < 2; iz += 1) {
        const z = iz === 0 ? minL[2] : maxL[2];
        const [wx, wy, wz] = transformPoint(m, [x, y, z]);
        if (wx < minX) minX = wx;
        if (wy < minY) minY = wy;
        if (wz < minZ) minZ = wz;
        if (wx > maxX) maxX = wx;
        if (wy > maxY) maxY = wy;
        if (wz > maxZ) maxZ = wz;
      }
    }
  }
  return { min: [minX, minY, minZ], max: [maxX, maxY, maxZ] };
}

// ---------- 2D Polygon Geometry & Ear-Clipping ----------

export function polygonSignedArea2D(pts: readonly V2[]): number {
  let area = 0;
  for (let i = 0; i < pts.length; i += 1) {
    const [x0, y0] = pts[i];
    const [x1, y1] = pts[(i + 1) % pts.length];
    area += x0 * y1 - x1 * y0;
  }
  return area * 0.5;
}

function orient2D(a: V2, b: V2, c: V2): number {
  return (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
}

function onSegment(a: V2, b: V2, p: V2): boolean {
  const eps = 1e-8;
  return (
    Math.min(a[0], b[0]) - eps <= p[0] &&
    p[0] <= Math.max(a[0], b[0]) + eps &&
    Math.min(a[1], b[1]) - eps <= p[1] &&
    p[1] <= Math.max(a[1], b[1]) + eps
  );
}

function segmentsIntersect(a1: V2, a2: V2, b1: V2, b2: V2): boolean {
  const o1 = orient2D(a1, a2, b1);
  const o2 = orient2D(a1, a2, b2);
  const o3 = orient2D(b1, b2, a1);
  const o4 = orient2D(b1, b2, a2);
  const eps = 1e-8;

  if (
    ((o1 > eps && o2 < -eps) || (o1 < -eps && o2 > eps)) &&
    ((o3 > eps && o4 < -eps) || (o3 < -eps && o4 > eps))
  ) {
    return true;
  }
  if (Math.abs(o1) <= eps && onSegment(a1, a2, b1)) return true;
  if (Math.abs(o2) <= eps && onSegment(a1, a2, b2)) return true;
  if (Math.abs(o3) <= eps && onSegment(b1, b2, a1)) return true;
  if (Math.abs(o4) <= eps && onSegment(b1, b2, a2)) return true;
  return false;
}

export function isSimplePolygon(pts: readonly V2[]): boolean {
  const n = pts.length;
  if (n < 3) return false;
  if (Math.abs(polygonSignedArea2D(pts)) < 1e-5) return false;

  for (let i = 0; i < n; i += 1) {
    const a1 = pts[i];
    const a2 = pts[(i + 1) % n];
    if (Math.hypot(a2[0] - a1[0], a2[1] - a1[1]) < 1e-5) return false;
    for (let j = i + 1; j < n; j += 1) {
      if (j === i || j === (i + 1) % n || (j + 1) % n === i) continue;
      const b1 = pts[j];
      const b2 = pts[(j + 1) % n];
      if (segmentsIntersect(a1, a2, b1, b2)) return false;
    }
  }
  return true;
}

function pointInTri2D(p: V2, a: V2, b: V2, c: V2): boolean {
  const c1 = orient2D(a, b, p);
  const c2 = orient2D(b, c, p);
  const c3 = orient2D(c, a, p);
  return c1 >= -1e-9 && c2 >= -1e-9 && c3 >= -1e-9;
}

export function triangulatePolygon(pts: readonly V2[]): {
  ok: boolean;
  ccw: V2[];
  triangles: [number, number, number][];
} {
  if (!isSimplePolygon(pts)) {
    return { ok: false, ccw: [], triangles: [] };
  }
  const ccw: V2[] = polygonSignedArea2D(pts) >= 0 ? [...pts] : [...pts].reverse();
  const avail = ccw.map((_, i) => i);
  const triangles: [number, number, number][] = [];

  let guard = 0;
  while (avail.length > 3 && guard < 1000) {
    guard += 1;
    let clipped = false;
    const m = avail.length;
    for (let i = 0; i < m; i += 1) {
      const i0 = avail[(i - 1 + m) % m];
      const i1 = avail[i];
      const i2 = avail[(i + 1) % m];
      const a = ccw[i0];
      const b = ccw[i1];
      const c = ccw[i2];
      if (orient2D(a, b, c) <= 1e-8) continue;

      let containsOther = false;
      for (let j = 0; j < m; j += 1) {
        const idx = avail[j];
        if (idx === i0 || idx === i1 || idx === i2) continue;
        if (pointInTri2D(ccw[idx], a, b, c)) {
          containsOther = true;
          break;
        }
      }
      if (!containsOther) {
        triangles.push([i0, i1, i2]);
        avail.splice(i, 1);
        clipped = true;
        break;
      }
    }
    if (!clipped) {
      return { ok: false, ccw, triangles: [] };
    }
  }
  if (avail.length === 3) {
    triangles.push([avail[0], avail[1], avail[2]]);
  }
  return { ok: true, ccw, triangles };
}

// ---------- Wall Splitting Without CSG ----------

export interface WallBoxSpec {
  uCenter: number;
  yCenter: number;
  width: number;
  height: number;
  depth: number;
}

export interface ClampedWallOpening {
  kind: 'door' | 'window' | 'arch';
  u0: number;
  u1: number;
  y0: number;
  y1: number;
  at: number;
  width: number;
  height: number;
  sill: number;
}

export interface WallPiecesResult {
  wallLength: number;
  yaw: number;
  midX: number;
  midZ: number;
  wallArea: number;
  openingsArea: number;
  wallBoxes: WallBoxSpec[];
  trimBoxes: WallBoxSpec[];
  openings: ClampedWallOpening[];
  hadFix: boolean;
}

export function wallPieces(wall: WallNode): WallPiecesResult {
  const dx = wall.to[0] - wall.from[0];
  const dz = wall.to[1] - wall.from[1];
  const L = Math.hypot(dx, dz);
  const H = wall.height;
  const T = wall.thickness;
  const yaw = -Math.atan2(dz, dx);
  const midX = (wall.from[0] + wall.to[0]) * 0.5;
  const midZ = (wall.from[1] + wall.to[1]) * 0.5;

  const rawOpenings = wall.openings ?? [];
  let hadFix = false;

  const candidates: ClampedWallOpening[] = [];
  const margin = Math.min(0.06, L * 0.04);

  for (const op of rawOpenings) {
    const at = Math.max(0.05, Math.min(0.95, op.at));
    if (at !== op.at) hadFix = true;
    const maxW = Math.max(0.1, L - margin * 2);
    const width = Math.max(0.1, Math.min(op.width, maxW));
    if (Math.abs(width - op.width) > 1e-6) hadFix = true;

    const baseSill = op.kind === 'window' ? (op.sill ?? 0.9) : 0;
    const sill = Math.max(0, Math.min(baseSill, H - 0.15));
    if (op.kind === 'window' && Math.abs(sill - (op.sill ?? 0.9)) > 1e-6) hadFix = true;

    const height = Math.max(0.1, Math.min(op.height, H - sill));
    if (Math.abs(height - op.height) > 1e-6) hadFix = true;

    let u0 = at * L - width * 0.5;
    let u1 = at * L + width * 0.5;
    if (u0 < margin) {
      u1 += margin - u0;
      u0 = margin;
      hadFix = true;
    }
    if (u1 > L - margin) {
      u0 -= u1 - (L - margin);
      u1 = L - margin;
      hadFix = true;
    }
    u0 = Math.max(margin, u0);
    u1 = Math.min(L - margin, u1);
    if (u1 - u0 < 0.08) {
      hadFix = true;
      continue;
    }

    candidates.push({
      kind: op.kind,
      u0,
      u1,
      y0: sill,
      y1: sill + height,
      at: ((u0 + u1) * 0.5) / L,
      width: u1 - u0,
      height,
      sill,
    });
  }

  candidates.sort((a, b) => a.u0 - b.u0);
  const accepted: ClampedWallOpening[] = [];
  const gap = 0.06;
  for (const op of candidates) {
    const prev = accepted[accepted.length - 1];
    if (prev && op.u0 < prev.u1 + gap) {
      hadFix = true;
      continue;
    }
    accepted.push(op);
  }

  const wallBoxes: WallBoxSpec[] = [];
  const trimBoxes: WallBoxSpec[] = [];
  let cursor = 0;

  for (const op of accepted) {
    if (op.u0 - cursor > 1e-5) {
      const w = op.u0 - cursor;
      wallBoxes.push({
        uCenter: cursor + w * 0.5 - L * 0.5,
        yCenter: H * 0.5,
        width: w,
        height: H,
        depth: T,
      });
    }
    const opW = op.u1 - op.u0;
    const opMidU = (op.u0 + op.u1) * 0.5 - L * 0.5;
    if (op.y0 > 1e-5) {
      wallBoxes.push({
        uCenter: opMidU,
        yCenter: op.y0 * 0.5,
        width: opW,
        height: op.y0,
        depth: T,
      });
    }
    if (H - op.y1 > 1e-5) {
      const headH = H - op.y1;
      wallBoxes.push({
        uCenter: opMidU,
        yCenter: op.y1 + headH * 0.5,
        width: opW,
        height: headH,
        depth: T,
      });
    }

    if (wall.trimMat) {
      const trimW = Math.min(0.08, T * 0.45);
      const trimD = T + 0.05;
      const opH = op.y1 - op.y0;
      const opMidY = (op.y0 + op.y1) * 0.5;
      trimBoxes.push(
        {
          uCenter: op.u0 - L * 0.5 + trimW * 0.5,
          yCenter: opMidY,
          width: trimW,
          height: opH,
          depth: trimD,
        },
        {
          uCenter: op.u1 - L * 0.5 - trimW * 0.5,
          yCenter: opMidY,
          width: trimW,
          height: opH,
          depth: trimD,
        },
        {
          uCenter: opMidU,
          yCenter: Math.min(H - trimW * 0.5, op.y1 - trimW * 0.5),
          width: opW + trimW * 0.4,
          height: trimW,
          depth: trimD,
        }
      );
      if (op.y0 > 0.05) {
        trimBoxes.push({
          uCenter: opMidU,
          yCenter: Math.max(trimW * 0.5, op.y0 + trimW * 0.5),
          width: opW + trimW * 0.8,
          height: trimW * 1.15,
          depth: trimD + 0.04,
        });
      }
    }

    cursor = op.u1;
  }

  if (L - cursor > 1e-5) {
    const w = L - cursor;
    wallBoxes.push({
      uCenter: cursor + w * 0.5 - L * 0.5,
      yCenter: H * 0.5,
      width: w,
      height: H,
      depth: T,
    });
  }

  const wallArea = L * H;
  const openingsArea = accepted.reduce((sum, op) => sum + (op.u1 - op.u0) * (op.y1 - op.y0), 0);

  return {
    wallLength: L,
    yaw,
    midX,
    midZ,
    wallArea,
    openingsArea,
    wallBoxes,
    trimBoxes,
    openings: accepted,
    hadFix,
  };
}

// ---------- Terrain Sampling ----------

export function sampleTerrainHeight(
  node: Pick<TerrainNode, 'amp' | 'freq' | 'octaves' | 'seed' | 'flat'>,
  lx: number,
  lz: number
): number {
  const n = valueNoise2D(lx * node.freq, lz * node.freq, node.seed, node.octaves);
  let h = n * node.amp;

  if (node.flat && node.flat.length > 0) {
    let flatFactor = 1;
    for (const fz of node.flat) {
      const dist = Math.hypot(lx - fz.center[0], lz - fz.center[1]);
      if (dist <= fz.radius) {
        flatFactor = 0;
        break;
      }
      if (fz.blend > 0 && dist < fz.radius + fz.blend) {
        const t = (dist - fz.radius) / fz.blend;
        const smooth = t * t * (3 - 2 * t);
        flatFactor = Math.min(flatFactor, smooth);
      }
    }
    h *= flatFactor;
  }
  return h;
}

export function terrainHeights(node: TerrainNode): number[] {
  const res = Math.max(2, node.res);
  const [w, d] = node.size;
  const out = new Array<number>((res + 1) * (res + 1));
  let k = 0;
  for (let iz = 0; iz <= res; iz += 1) {
    const lz = -d * 0.5 + (iz / res) * d;
    for (let ix = 0; ix <= res; ix += 1) {
      const lx = -w * 0.5 + (ix / res) * w;
      out[k] = sampleTerrainHeight(node, lx, lz);
      k += 1;
    }
  }
  return out;
}

// ---------- Sweep Up-Aligned Frame Computation (No Twist) ----------

function norm3(v: V3): V3 {
  const len = Math.hypot(v[0], v[1], v[2]);
  if (len < 1e-8) return [0, 0, 1];
  return [v[0] / len, v[1] / len, v[2] / len];
}

function cross3(a: V3, b: V3): V3 {
  return [
    a[1] * b[2] - a[2] * b[1],
    a[2] * b[0] - a[0] * b[2],
    a[0] * b[1] - a[1] * b[0],
  ];
}

export function computeSweepFrames(node: SweepNode): SweepFrame[] {
  const pts = node.path;
  if (pts.length < 2) return [];
  const segPerUnit = node.segmentsPerUnit ?? 1.5;

  const sampled: V3[] = [];
  const count = node.closed ? pts.length : pts.length - 1;
  for (let i = 0; i < count; i += 1) {
    const a = pts[i];
    const b = pts[(i + 1) % pts.length];
    const len = Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
    const steps = Math.max(1, Math.min(8, Math.round(len * segPerUnit)));
    for (let s = 0; s < steps; s += 1) {
      const t = s / steps;
      sampled.push([
        a[0] + (b[0] - a[0]) * t,
        a[1] + (b[1] - a[1]) * t,
        a[2] + (b[2] - a[2]) * t,
      ]);
    }
  }
  if (!node.closed) {
    sampled.push([...pts[pts.length - 1]]);
  }

  return sampled.map((pos, i) => {
    const prev = sampled[node.closed ? (i - 1 + sampled.length) % sampled.length : Math.max(0, i - 1)];
    const next = sampled[node.closed ? (i + 1) % sampled.length : Math.min(sampled.length - 1, i + 1)];
    const tangent = norm3([next[0] - prev[0], next[1] - prev[1], next[2] - prev[2]]);
    const refUp: V3 = Math.abs(tangent[1]) > 0.94 ? [0, 0, 1] : [0, 1, 0];
    const right = norm3(cross3(tangent, refUp));
    const up = norm3(cross3(right, tangent));
    return { pos, tangent, right, up };
  });
}

// ---------- Triangle Budget Estimation ----------

export function estimateTriangles(piece: Piece): number {
  const p = piece.params;
  if (p.kind === 'prim') {
    switch (p.shape) {
      case 'plane':
        return 2;
      case 'wedge':
        return 8;
      case 'box':
        return 12;
      case 'rbox':
        return 48;
      case 'cyl':
        return 80;
      case 'cone':
        return 40;
      case 'ball':
        return 384;
      case 'capsule':
        return 256;
      case 'torus':
        return 480;
      case 'lathe':
        return Math.max(40, ((p.profile?.length ?? 4) - 1) * 40);
    }
  }
  if (p.kind === 'extrude') {
    const topBot = p.triangles.length * 2;
    const sides = p.outline.length * 2;
    return topBot + sides;
  }
  if (p.kind === 'sweep') {
    const segs = Math.max(1, p.frames.length - (p.closed ? 0 : 1));
    const sides = p.profile === 'rect' ? 4 : 8;
    return segs * sides * 2 + (p.closed ? 0 : sides * 2);
  }
  if (p.kind === 'terrain') {
    return p.res * p.res * 2;
  }
  return 12;
}

function pointInScatterRegion(x: number, z: number, region: ScatterRegionDef): boolean {
  const dx = x - region.center[0];
  const dz = z - region.center[1];
  if (region.shape === 'circle') {
    const r = region.size[0] * 0.5;
    return dx * dx + dz * dz <= r * r;
  }
  return Math.abs(dx) <= region.size[0] * 0.5 && Math.abs(dz) <= region.size[1] * 0.5;
}

function nodeTransformMatrix(node: WorldNode): number[] {
  const p = node.pos ?? [0, 0, 0];
  const r = node.rot ?? [0, 0, 0];
  const s = node.t === 'scatter' ? 1 : (node.scale ?? 1);
  return matFromTRS(p, r, s);
}

// ---------- Main Pure Expander ----------

function primLocalBounds(node: PrimNode): [V3, V3] {
  const [a, b, c] = node.size;
  switch (node.shape) {
    case 'box':
    case 'rbox':
    case 'wedge':
      return [
        [-a * 0.5, -b * 0.5, -c * 0.5],
        [a * 0.5, b * 0.5, c * 0.5],
      ];
    case 'plane':
      return [
        [-a * 0.5, -0.02, -c * 0.5],
        [a * 0.5, 0.02, c * 0.5],
      ];
    case 'cyl': {
      const r = Math.max(a, c);
      return [
        [-r, -b * 0.5, -r],
        [r, b * 0.5, r],
      ];
    }
    case 'cone':
      return [
        [-a, -b * 0.5, -a],
        [a, b * 0.5, a],
      ];
    case 'ball':
      return [
        [-a, -b, -c],
        [a, b, c],
      ];
    case 'capsule': {
      const hh = b * 0.5 + a;
      return [
        [-a, -hh, -a],
        [a, hh, a],
      ];
    }
    case 'torus': {
      const r = a + b;
      return [
        [-r, -r, -b],
        [r, r, b],
      ];
    }
    case 'lathe': {
      const pts = node.profile ?? [[0, 0], [0.5, 1]];
      let maxR = 0.5;
      let minY = pts[0][1];
      let maxY = pts[0][1];
      for (const [r, y] of pts) {
        if (r > maxR) maxR = r;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
      return [
        [-maxR * a, minY * b, -maxR * c],
        [maxR * a, maxY * b, maxR * c],
      ];
    }
  }
}

export function isPrimSolid(node: PrimNode): boolean {
  if (node.solid !== undefined) return node.solid;
  if (node.shape === 'plane') return false;
  return true;
}

export function expandWorld(def: WorldDef): ExpandedWorld {
  const pieces: Piece[] = [];
  const rawLights: LightPiece[] = [];
  const waters: WaterPiece[] = [];
  const backdrops: BackdropPiece[] = [];
  const solids: AABB[] = [];
  const warnings: WorldIssue[] = [];

  const terrains: { node: TerrainNode; pos: V3 }[] = [];
  const collectTerrains = (nodes: readonly WorldNode[], parentPos: V3) => {
    for (const n of nodes) {
      const p: V3 = [
        parentPos[0] + (n.pos?.[0] ?? 0),
        parentPos[1] + (n.pos?.[1] ?? 0),
        parentPos[2] + (n.pos?.[2] ?? 0),
      ];
      if (n.t === 'terrain') {
        terrains.push({ node: n, pos: p });
      } else if (n.t === 'group') {
        collectTerrains(n.children, p);
      }
    }
  };
  collectTerrains(def.nodes, [0, 0, 0]);

  const groundHeightAt = (wx: number, wz: number): number | null => {
    for (const tr of terrains) {
      const lx = wx - tr.pos[0];
      const lz = wz - tr.pos[2];
      if (Math.abs(lx) <= tr.node.size[0] * 0.5 && Math.abs(lz) <= tr.node.size[1] * 0.5) {
        return tr.pos[1] + sampleTerrainHeight(tr.node, lx, lz);
      }
    }
    return null;
  };

  const expandNode = (
    node: WorldNode,
    parentM: number[],
    path: string,
    parentTint = 0,
    parentTag?: string
  ) => {
    const worldM = matMul(parentM, nodeTransformMatrix(node));
    const curTint = clampTint(parentTint + (node.tint ?? 0));
    const curTag = node.tag ?? parentTag;

    switch (node.t) {
      case 'group': {
        node.children.forEach((c, idx) =>
          expandNode(c, worldM, `${path}.children[${idx}]`, curTint, curTag)
        );
        return;
      }

      case 'prim': {
        const flags: PieceFlags = {
          cast: node.cast ?? node.shape !== 'plane',
          receive: node.receive ?? true,
          ink: node.ink ?? node.shape !== 'plane',
        };
        const piece: Piece = {
          shape: node.shape,
          matId: node.mat,
          matrix: worldM,
          params: {
            kind: 'prim',
            shape: node.shape,
            size: [...node.size],
            round: node.round,
            profile: node.profile ? node.profile.map((p) => [...p]) : undefined,
          },
          flags,
        };
        if (Math.abs(curTint) > 1e-6) piece.tint = curTint;
        if (node.color2Mix !== undefined && node.color2Mix > 0) piece.color2Mix = node.color2Mix;
        if (curTag) piece.tag = curTag;
        pieces.push(piece);
        if (isPrimSolid(node)) {
          const [minL, maxL] = primLocalBounds(node);
          solids.push(transformBoxToAABB(worldM, minL, maxL));
        }
        return;
      }

      case 'extrude': {
        const ex = node as ExtrudeNode;
        const tri = triangulatePolygon(ex.outline);
        if (!tri.ok) return;
        const piece: Piece = {
          shape: 'extrude',
          matId: ex.mat,
          matrix: worldM,
          params: {
            kind: 'extrude',
            outline: tri.ccw,
            triangles: tri.triangles,
            height: ex.height,
            capMatId: ex.capMat,
            bevel: ex.bevel ?? 0,
          },
          flags: { cast: true, receive: true, ink: true },
        };
        if (Math.abs(curTint) > 1e-6) piece.tint = curTint;
        if (curTag) piece.tag = curTag;
        pieces.push(piece);
        let minX = Infinity;
        let minZ = Infinity;
        let maxX = -Infinity;
        let maxZ = -Infinity;
        for (const [ox, oz] of tri.ccw) {
          if (ox < minX) minX = ox;
          if (oz < minZ) minZ = oz;
          if (ox > maxX) maxX = ox;
          if (oz > maxZ) maxZ = oz;
        }
        solids.push(transformBoxToAABB(worldM, [minX, 0, minZ], [maxX, ex.height, maxZ]));
        return;
      }

      case 'sweep': {
        const sw = node as SweepNode;
        const frames = computeSweepFrames(sw);
        if (frames.length < 2) return;
        const piece: Piece = {
          shape: 'sweep',
          matId: sw.mat,
          matrix: worldM,
          params: {
            kind: 'sweep',
            profile: sw.profile,
            size: [...sw.size],
            closed: sw.closed ?? false,
            frames,
          },
          flags: { cast: false, receive: true, ink: false },
        };
        if (Math.abs(curTint) > 1e-6) piece.tint = curTint;
        if (curTag) piece.tag = curTag;
        pieces.push(piece);
        return;
      }

      case 'terrain': {
        const tr = node as TerrainNode;
        const piece: Piece = {
          shape: 'terrain',
          matId: tr.mat,
          matrix: worldM,
          params: {
            kind: 'terrain',
            size: [...tr.size],
            res: tr.res,
            amp: tr.amp,
            heights: terrainHeights(tr),
          },
          flags: { cast: false, receive: true, ink: false },
        };
        if (Math.abs(curTint) > 1e-6) piece.tint = curTint;
        if (curTag) piece.tag = curTag;
        pieces.push(piece);
        return;
      }

      case 'wall': {
        const w = node as WallNode;
        const wp = wallPieces(w);
        const wallBaseM = matMul(
          worldM,
          matFromTRS([wp.midX, 0, wp.midZ], [0, wp.yaw, 0], 1)
        );
        for (const b of wp.wallBoxes) {
          const boxM = matMul(wallBaseM, matFromTRS([b.uCenter, b.yCenter, 0], [0, 0, 0], 1));
          const bp: Piece = {
            shape: 'box',
            matId: w.mat,
            matrix: boxM,
            params: { kind: 'prim', shape: 'box', size: [b.width, b.height, b.depth] },
            flags: { cast: true, receive: true, ink: true },
          };
          if (Math.abs(curTint) > 1e-6) bp.tint = curTint;
          if (curTag) bp.tag = curTag;
          pieces.push(bp);
          solids.push(
            transformBoxToAABB(
              boxM,
              [-b.width * 0.5, -b.height * 0.5, -b.depth * 0.5],
              [b.width * 0.5, b.height * 0.5, b.depth * 0.5]
            )
          );
        }
        if (w.trimMat) {
          for (const tb of wp.trimBoxes) {
            const trimM = matMul(wallBaseM, matFromTRS([tb.uCenter, tb.yCenter, 0], [0, 0, 0], 1));
            const tp: Piece = {
              shape: 'rbox',
              matId: w.trimMat,
              matrix: trimM,
              params: { kind: 'prim', shape: 'rbox', size: [tb.width, tb.height, tb.depth], round: 0.015 },
              flags: { cast: true, receive: true, ink: true },
            };
            if (Math.abs(curTint) > 1e-6) tp.tint = curTint;
            if (curTag) tp.tag = curTag;
            pieces.push(tp);
          }
        }
        return;
      }

      case 'roof': {
        const rf = node as RoofNode;
        const [cx, cz] = rf.rect.center;
        const [rw, rd] = rf.rect.size;
        const W = rw + rf.overhang * 2;
        const D = rd + rf.overhang * 2;
        const thickness = 0.14;

        if (rf.kind === 'flat') {
          const m = matMul(worldM, matFromTRS([cx, rf.baseY + thickness * 0.5, cz], [0, 0, 0], 1));
          const p: Piece = {
            shape: 'rbox',
            matId: rf.mat,
            matrix: m,
            params: { kind: 'prim', shape: 'rbox', size: [W, thickness, D], round: 0.03 },
            flags: { cast: true, receive: true, ink: true },
          };
          if (Math.abs(curTint) > 1e-6) p.tint = curTint;
          if (curTag) p.tag = curTag;
          pieces.push(p);
          solids.push(transformBoxToAABB(m, [-W * 0.5, -thickness * 0.5, -D * 0.5], [W * 0.5, thickness * 0.5, D * 0.5]));
          return;
        }

        if (rf.kind === 'shed') {
          const slopeLen = Math.hypot(D, rf.rise);
          const angle = Math.atan2(rf.rise, D);
          const m = matMul(worldM, matFromTRS([cx, rf.baseY + rf.rise * 0.5, cz], [angle, 0, 0], 1));
          const p: Piece = {
            shape: 'rbox',
            matId: rf.mat,
            matrix: m,
            params: { kind: 'prim', shape: 'rbox', size: [W, thickness, slopeLen], round: 0.03 },
            flags: { cast: true, receive: true, ink: true },
          };
          if (Math.abs(curTint) > 1e-6) p.tint = curTint;
          if (curTag) p.tag = curTag;
          pieces.push(p);
          solids.push(transformBoxToAABB(worldM, [cx - W * 0.5, rf.baseY, cz - D * 0.5], [cx + W * 0.5, rf.baseY + rf.rise, cz + D * 0.5]));
          return;
        }

        if (rf.kind === 'gable') {
          const halfD = D * 0.5;
          const slopeLen = Math.hypot(halfD, rf.rise) + 0.04;
          const angle = Math.atan2(rf.rise, halfD);
          const m1 = matMul(worldM, matFromTRS([cx, rf.baseY + rf.rise * 0.5, cz - halfD * 0.5], [-angle, 0, 0], 1));
          const m2 = matMul(worldM, matFromTRS([cx, rf.baseY + rf.rise * 0.5, cz + halfD * 0.5], [angle, 0, 0], 1));
          const p1: Piece = {
            shape: 'rbox',
            matId: rf.mat,
            matrix: m1,
            params: { kind: 'prim', shape: 'rbox', size: [W, thickness, slopeLen], round: 0.03 },
            flags: { cast: true, receive: true, ink: true },
          };
          const p2: Piece = {
            shape: 'rbox',
            matId: rf.mat,
            matrix: m2,
            params: { kind: 'prim', shape: 'rbox', size: [W, thickness, slopeLen], round: 0.03 },
            flags: { cast: true, receive: true, ink: true },
          };
          if (Math.abs(curTint) > 1e-6) {
            p1.tint = curTint;
            p2.tint = curTint;
          }
          if (curTag) {
            p1.tag = curTag;
            p2.tag = curTag;
          }
          pieces.push(p1, p2);
          if (rf.ridgeMat) {
            const rm = matMul(worldM, matFromTRS([cx, rf.baseY + rf.rise + 0.03, cz], [0, 0, 0], 1));
            const rp: Piece = {
              shape: 'rbox',
              matId: rf.ridgeMat,
              matrix: rm,
              params: { kind: 'prim', shape: 'rbox', size: [W + 0.06, 0.14, 0.18], round: 0.03 },
              flags: { cast: true, receive: true, ink: true },
            };
            if (Math.abs(curTint) > 1e-6) rp.tint = curTint;
            if (curTag) rp.tag = curTag;
            pieces.push(rp);
          }
          solids.push(transformBoxToAABB(worldM, [cx - W * 0.5, rf.baseY, cz - D * 0.5], [cx + W * 0.5, rf.baseY + rf.rise, cz + D * 0.5]));
          return;
        }

        // hip roof: 4 pitched faces + optional ridge cap
        const halfMin = Math.min(W, D) * 0.5;
        const slopeH = Math.hypot(halfMin, rf.rise);
        const pitch = Math.atan2(rf.rise, halfMin);
        const alongX = W >= D;
        const ridgeLen = Math.max(0.2, Math.abs(W - D));

        const frontM = matMul(worldM, matFromTRS([cx, rf.baseY + rf.rise * 0.5, cz + D * 0.25], [pitch, 0, 0], 1));
        const backM = matMul(worldM, matFromTRS([cx, rf.baseY + rf.rise * 0.5, cz - D * 0.25], [-pitch, 0, 0], 1));
        const leftM = matMul(worldM, matFromTRS([cx - W * 0.25, rf.baseY + rf.rise * 0.5, cz], [0, 0, -pitch], 1));
        const rightM = matMul(worldM, matFromTRS([cx + W * 0.25, rf.baseY + rf.rise * 0.5, cz], [0, 0, pitch], 1));

        const hipFaces: Piece[] = [
          {
            shape: 'rbox',
            matId: rf.mat,
            matrix: frontM,
            params: { kind: 'prim', shape: 'rbox', size: [W * 0.92, thickness, slopeH], round: 0.03 },
            flags: { cast: true, receive: true, ink: true },
          },
          {
            shape: 'rbox',
            matId: rf.mat,
            matrix: backM,
            params: { kind: 'prim', shape: 'rbox', size: [W * 0.92, thickness, slopeH], round: 0.03 },
            flags: { cast: true, receive: true, ink: true },
          },
          {
            shape: 'rbox',
            matId: rf.mat,
            matrix: leftM,
            params: { kind: 'prim', shape: 'rbox', size: [slopeH, thickness, D * 0.92], round: 0.03 },
            flags: { cast: true, receive: true, ink: true },
          },
          {
            shape: 'rbox',
            matId: rf.mat,
            matrix: rightM,
            params: { kind: 'prim', shape: 'rbox', size: [slopeH, thickness, D * 0.92], round: 0.03 },
            flags: { cast: true, receive: true, ink: true },
          },
        ];
        for (const hf of hipFaces) {
          if (Math.abs(curTint) > 1e-6) hf.tint = curTint;
          if (curTag) hf.tag = curTag;
          pieces.push(hf);
        }

        if (rf.ridgeMat) {
          const rm = matMul(worldM, matFromTRS([cx, rf.baseY + rf.rise + 0.04, cz], [0, 0, 0], 1));
          const rp: Piece = {
            shape: 'rbox',
            matId: rf.ridgeMat,
            matrix: rm,
            params: {
              kind: 'prim',
              shape: 'rbox',
              size: alongX ? [ridgeLen + 0.3, 0.16, 0.22] : [0.22, 0.16, ridgeLen + 0.3],
              round: 0.03,
            },
            flags: { cast: true, receive: true, ink: true },
          };
          if (Math.abs(curTint) > 1e-6) rp.tint = curTint;
          if (curTag) rp.tag = curTag;
          pieces.push(rp);
        }
        solids.push(transformBoxToAABB(worldM, [cx - W * 0.5, rf.baseY, cz - D * 0.5], [cx + W * 0.5, rf.baseY + rf.rise, cz + D * 0.5]));
        return;
      }

      case 'stairs': {
        const st = node as StairsNode;
        const dirM = matMul(worldM, matFromTRS([0, 0, 0], [0, st.dir ?? 0, 0], 1));
        for (let i = 0; i < st.steps; i += 1) {
          const h = (i + 1) * st.rise;
          const zc = i * st.run + st.run * 0.5;
          const yc = h * 0.5;
          const stepM = matMul(dirM, matFromTRS([0, yc, zc], [0, 0, 0], 1));
          const sp: Piece = {
            shape: 'rbox',
            matId: st.mat,
            matrix: stepM,
            params: { kind: 'prim', shape: 'rbox', size: [st.width, h, st.run], round: 0.015 },
            flags: { cast: true, receive: true, ink: true },
          };
          if (Math.abs(curTint) > 1e-6) sp.tint = curTint;
          if (curTag) sp.tag = curTag;
          pieces.push(sp);
          solids.push(
            transformBoxToAABB(
              stepM,
              [-st.width * 0.5, -h * 0.5, -st.run * 0.5],
              [st.width * 0.5, h * 0.5, st.run * 0.5]
            )
          );
        }
        return;
      }

      case 'array': {
        const arr = node as ArrayNode;
        const jSeed = arr.jitter?.seed ?? 17;
        const jPos = arr.jitter?.pos ?? 0;
        const jRot = arr.jitter?.rot ?? 0;
        const jScale = arr.jitter?.scale ?? 0;
        const jTint = arr.jitter?.tint ?? 0;

        const emitInstance = (idx: number, lx: number, ly: number, lz: number, yaw = 0) => {
          const dx = jPos > 0 ? (worldRand(jSeed, idx, 1) - 0.5) * 2 * jPos : 0;
          const dy = jPos > 0 ? (worldRand(jSeed, idx, 2) - 0.5) * jPos * 0.3 : 0;
          const dz = jPos > 0 ? (worldRand(jSeed, idx, 3) - 0.5) * 2 * jPos : 0;
          const dry = jRot > 0 ? (worldRand(jSeed, idx, 4) - 0.5) * 2 * jRot : 0;
          const sc = jScale > 0 ? 1 + (worldRand(jSeed, idx, 5) - 0.5) * 2 * jScale : 1;
          const dt = jTint > 0 ? (worldRand(jSeed, idx, 6) - 0.5) * 2 * jTint : 0;
          const instM = matMul(
            worldM,
            matFromTRS([lx + dx, ly + dy, lz + dz], [0, yaw + dry, 0], sc)
          );
          expandNode(arr.child, instM, `${path}.array[${idx}]`, clampTint(curTint + dt), curTag);
        };

        if (arr.kind === 'linear') {
          const cnt = Array.isArray(arr.count) ? arr.count[0] : arr.count;
          const st = arr.step ?? [1, 0, 0];
          const sx = st[0];
          const sy = st.length === 3 ? st[1] : 0;
          const sz = st.length === 3 ? st[2] : st[1];
          for (let i = 0; i < cnt; i += 1) {
            emitInstance(i, sx * i, sy * i, sz * i);
          }
        } else if (arr.kind === 'grid') {
          const cx = Array.isArray(arr.count) ? arr.count[0] : arr.count;
          const cz = Array.isArray(arr.count) ? arr.count[1] : arr.count;
          const st = arr.step ?? [1, 1];
          const sx = st[0];
          const sz = st.length === 3 ? st[2] : st[1];
          let idx = 0;
          for (let ix = 0; ix < cx; ix += 1) {
            for (let iz = 0; iz < cz; iz += 1) {
              emitInstance(idx, ix * sx, 0, iz * sz);
              idx += 1;
            }
          }
        } else {
          const cnt = Array.isArray(arr.count) ? arr.count[0] : arr.count;
          const r = arr.radius ?? 2;
          for (let i = 0; i < cnt; i += 1) {
            const a = (i / cnt) * Math.PI * 2;
            emitInstance(i, Math.cos(a) * r, 0, Math.sin(a) * r, -a);
          }
        }
        return;
      }

      case 'scatter': {
        const sc = node as ScatterNode;
        const placed: V2[] = [];
        const minDist = sc.minDist ?? 0;
        const minD2 = minDist * minDist;
        const maxAttempts = Math.min(2000, sc.count * 25);

        for (let attempt = 0; attempt < maxAttempts && placed.length < sc.count; attempt += 1) {
          let lx = 0;
          let lz = 0;
          if (sc.region.shape === 'circle') {
            const ang = worldRand(sc.seed, attempt, 1) * Math.PI * 2;
            const rad = Math.sqrt(worldRand(sc.seed, attempt, 2)) * (sc.region.size[0] * 0.5);
            lx = sc.region.center[0] + Math.cos(ang) * rad;
            lz = sc.region.center[1] + Math.sin(ang) * rad;
          } else {
            lx = sc.region.center[0] + (worldRand(sc.seed, attempt, 1) - 0.5) * sc.region.size[0];
            lz = sc.region.center[1] + (worldRand(sc.seed, attempt, 2) - 0.5) * sc.region.size[1];
          }

          if (sc.avoid && sc.avoid.some((av) => pointInScatterRegion(lx, lz, av))) {
            continue;
          }
          if (minD2 > 0) {
            let tooClose = false;
            for (const [px, pz] of placed) {
              const dx = px - lx;
              const dz = pz - lz;
              if (dx * dx + dz * dz < minD2) {
                tooClose = true;
                break;
              }
            }
            if (tooClose) continue;
          }

          placed.push([lx, lz]);
          const idx = placed.length - 1;
          const [wx, wy, wz] = transformPoint(worldM, [lx, 0, lz]);
          const th = groundHeightAt(wx, wz);
          const localY = th !== null ? th - wy : 0;

          const yaw = sc.yaw ? worldRand(sc.seed, attempt, 3) * Math.PI * 2 : 0;
          const [sMin, sMax] = sc.scale ?? [1, 1];
          const sVal = sMin + worldRand(sc.seed, attempt, 4) * (sMax - sMin);
          const jTint = sc.jitter?.tint ?? 0;
          const dt = jTint > 0 ? (worldRand(sc.seed, attempt, 5) - 0.5) * 2 * jTint : 0;

          const instM = matMul(worldM, matFromTRS([lx, localY, lz], [0, yaw, 0], sVal));
          expandNode(sc.child, instM, `${path}.scatter[${idx}]`, clampTint(curTint + dt), curTag);
        }
        return;
      }

      case 'light': {
        const ln = node as LightNode;
        const wp = transformPoint(parentM, ln.pos);
        rawLights.push({
          id: ln.id,
          kind: ln.kind,
          color: ln.color,
          intensity: ln.intensity,
          reach: ln.reach,
          nightOnly: ln.nightOnly ?? false,
          pos: wp,
          active: true,
        });
        return;
      }

      case 'water': {
        const wn = node as WaterNode;
        if (waters.length >= WORLD_LIMITS.maxWater) {
          warnings.push({
            code: 'OVER_BUDGET',
            severity: 'warning',
            path,
            message: `Skipped extra water node beyond limit of ${WORLD_LIMITS.maxWater}.`,
          });
          return;
        }
        const w = Math.max(0.5, Math.min(80, wn.rect.size[0]));
        const d = Math.max(0.5, Math.min(80, wn.rect.size[1]));
        const segX = Math.max(4, Math.min(40, Math.round(w * 2)));
        const segZ = Math.max(4, Math.min(40, Math.round(d * 2)));
        waters.push({
          id: wn.id,
          center: [wn.rect.center[0], wn.rect.center[1]],
          size: [w, d],
          segX,
          segZ,
          level: wn.level,
          color: wn.color,
          deepColor: wn.deepColor ?? '#1e4d6b',
          waveAmp: wn.waveAmp ?? 0.05,
          waveSpeed: wn.waveSpeed ?? 1.2,
          opacity: wn.opacity ?? 0.88,
        });
        return;
      }

      case 'backdrop': {
        const bn = node as BackdropNode;
        if (backdrops.length >= WORLD_LIMITS.maxBackdrop) {
          warnings.push({
            code: 'OVER_BUDGET',
            severity: 'warning',
            path,
            message: `Skipped extra backdrop node beyond limit of ${WORLD_LIMITS.maxBackdrop}.`,
          });
          return;
        }
        const tris = bn.kind === 'city' ? 28 * 12 : 48 * 2;
        backdrops.push({
          id: bn.id,
          kind: bn.kind,
          radius: bn.radius,
          height: bn.height,
          color: bn.color,
          seed: bn.seed,
          triangles: Math.min(WORLD_LIMITS.maxBackdropTris, tris),
        });
        return;
      }

      case 'prop': {
        warnings.push({
          code: 'UNKNOWN_PROP',
          severity: 'warning',
          path,
          message: `Static prop "${node.prop}" was not resolved prior to expandWorld.`,
        });
        return;
      }

      case 'ref': {
        warnings.push({
          code: 'GENERATOR_UNAVAILABLE',
          severity: 'warning',
          path,
          message: `Generator ref "${node.gen ?? node.generator ?? '?'}" was not resolved prior to expandWorld.`,
        });
      }
    }
  };

  const ident = matIdentity();
  def.nodes.forEach((n, idx) => expandNode(n, ident, `nodes[${idx}]`, 0, undefined));

  // Enforce maxRealLights (4 active lights sorted by highest intensity)
  const sortedLightIndices = rawLights
    .map((l, i) => ({ i, intensity: l.intensity }))
    .sort((a, b) => b.intensity - a.intensity);
  const activeSet = new Set(
    sortedLightIndices.slice(0, WORLD_LIMITS.maxRealLights).map((x) => x.i)
  );
  const lights = rawLights.map((l, i) => ({
    ...l,
    active: activeSet.has(i),
  }));
  if (rawLights.length > WORLD_LIMITS.maxRealLights) {
    warnings.push({
      code: 'EXTRA_LIGHTS_IGNORED',
      severity: 'warning',
      path: 'nodes',
      message: `${rawLights.length} lights defined; keeping the top ${WORLD_LIMITS.maxRealLights} brightest real lights on mobile.`,
    });
  }

  let triangles = 0;
  const drawBuckets = new Set<string>();
  const flatClasses = new Set<string>();
  const patternedMats = new Set<string>();
  for (const p of pieces) {
    triangles += estimateTriangles(p);
    const matDef = def.materials[p.matId] ?? { color: '#9aa0a6' };
    const isTerrainVC = p.params.kind === 'terrain' && Boolean(matDef.color2);
    const inkOk = p.flags.ink && p.shape !== 'plane';
    const key = shadingClassKey(p.matId, matDef, p.flags.cast, p.flags.receive, inkOk, isTerrainVC);
    drawBuckets.add(key);
    if ((matDef.pattern ?? 'none') !== 'none') patternedMats.add(p.matId);
    else flatClasses.add(key);
    if (p.params.kind === 'extrude' && p.params.capMatId) {
      const capDef = def.materials[p.params.capMatId] ?? { color: '#9aa0a6' };
      const capKey = shadingClassKey(p.params.capMatId, capDef, p.flags.cast, p.flags.receive, p.flags.ink, false);
      drawBuckets.add(capKey);
      if ((capDef.pattern ?? 'none') !== 'none') patternedMats.add(p.params.capMatId);
      else flatClasses.add(capKey);
    }
  }

  for (const w of waters) {
    triangles += w.segX * w.segZ * 2;
  }
  for (const b of backdrops) {
    triangles += b.triangles;
  }

  const stats: WorldStats = {
    pieces: pieces.length,
    triangles,
    materials: Object.keys(def.materials).length,
    lights: lights.filter((l) => l.active).length,
    draws: drawBuckets.size + waters.length + backdrops.length,
    shadingClasses: flatClasses.size,
    patterned: patternedMats.size,
  };

  return {
    pieces,
    lights,
    waters,
    backdrops,
    solids,
    stats,
    warnings,
  };
}
