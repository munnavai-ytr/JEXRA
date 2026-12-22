import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { inkOutline } from '../../kit/ink';
import { roundedBox } from '../../kit/materials';
import { flatPaint, paintedMetal, paintedStone, paintedWood } from '../../kit/painted_wood';
import type { BackdropPiece, ExpandedWorld, Piece, WaterPiece } from './expand';
import { drawPattern, type Canvas2DLike } from './patterns';
import { worldRand } from './rand';
import type { MaterialDef, V2, V3, WorldDef, WorldHour } from './types';

export interface BuildWorldOpts {
  noTextures?: boolean;
}

export interface BuiltWorldGroup {
  group: THREE.Group;
  living: [];
  inkMeshes: THREE.Mesh[];
  updateHour: (night: number) => void;
  updateTime: (t: number) => void;
  dispose: () => void;
}

function hexToSrgb(hex: string): [number, number, number] {
  const n = parseInt(hex.slice(1), 16);
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
}

function makeWedgeGeometry(w: number, h: number, d: number): THREE.BufferGeometry {
  const hw = w * 0.5;
  const hh = h * 0.5;
  const hd = d * 0.5;
  const positions = new Float32Array([
    -hw, -hh, -hd,   hw, -hh, -hd,   hw, -hh,  hd,
    -hw, -hh, -hd,   hw, -hh,  hd,  -hw, -hh,  hd,
    -hw, -hh, -hd,  -hw,  hh, -hd,   hw,  hh, -hd,
    -hw, -hh, -hd,   hw,  hh, -hd,   hw, -hh, -hd,
    -hw, -hh,  hd,  -hw,  hh, -hd,  -hw, -hh, -hd,
     hw, -hh, -hd,   hw,  hh, -hd,   hw, -hh,  hd,
    -hw, -hh,  hd,   hw, -hh,  hd,   hw,  hh, -hd,
    -hw, -hh,  hd,   hw,  hh, -hd,  -hw,  hh, -hd,
  ]);
  const uvs = new Float32Array([
    0, 0,  1, 0,  1, 1,
    0, 0,  1, 1,  0, 1,
    0, 0,  0, 1,  1, 1,
    0, 0,  1, 1,  1, 0,
    0, 0,  1, 1,  1, 0,
    0, 0,  0, 1,  1, 0,
    0, 0,  1, 0,  1, 1,
    0, 0,  1, 1,  0, 1,
  ]);
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  g.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  g.computeVertexNormals();
  return g;
}

function makePlaneGeometry(w: number, d: number, tileScale: number): THREE.BufferGeometry {
  const g = new THREE.PlaneGeometry(w, d, 1, 1);
  g.rotateX(-Math.PI * 0.5);
  const uv = g.attributes.uv;
  const rx = w / Math.max(0.2, tileScale);
  const rz = d / Math.max(0.2, tileScale);
  for (let i = 0; i < uv.count; i += 1) {
    uv.setXY(i, uv.getX(i) * rx, uv.getY(i) * rz);
  }
  return g;
}

function makeExtrudeBodyGeometry(
  outline: readonly V2[],
  triangles: readonly [number, number, number][],
  height: number,
  tileScale: number,
  includeTopCap: boolean
): THREE.BufferGeometry {
  const pos: number[] = [];
  const uv: number[] = [];
  const s = 1 / Math.max(0.2, tileScale);

  for (const [i0, i1, i2] of triangles) {
    const a = outline[i0];
    const b = outline[i2];
    const c = outline[i1];
    pos.push(a[0], 0, a[1], b[0], 0, b[1], c[0], 0, c[1]);
    uv.push(a[0] * s, a[1] * s, b[0] * s, b[1] * s, c[0] * s, c[1] * s);
  }

  if (includeTopCap) {
    for (const [i0, i1, i2] of triangles) {
      const a = outline[i0];
      const b = outline[i1];
      const c = outline[i2];
      pos.push(a[0], height, a[1], c[0], height, c[1], b[0], height, b[1]);
      uv.push(a[0] * s, a[1] * s, c[0] * s, c[1] * s, b[0] * s, b[1] * s);
    }
  }

  const n = outline.length;
  for (let i = 0; i < n; i += 1) {
    const p0 = outline[i];
    const p1 = outline[(i + 1) % n];
    const edgeLen = Math.hypot(p1[0] - p0[0], p1[1] - p0[1]);
    const u1 = edgeLen * s;
    const v1 = height * s;

    pos.push(
      p0[0], 0, p0[1],
      p1[0], 0, p1[1],
      p1[0], height, p1[1],
      p0[0], 0, p0[1],
      p1[0], height, p1[1],
      p0[0], height, p0[1]
    );
    uv.push(0, 0, u1, 0, u1, v1, 0, 0, u1, v1, 0, v1);
  }

  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.computeVertexNormals();
  return g;
}

function makeExtrudeCapGeometry(
  outline: readonly V2[],
  triangles: readonly [number, number, number][],
  height: number,
  tileScale: number
): THREE.BufferGeometry {
  const pos: number[] = [];
  const uv: number[] = [];
  const s = 1 / Math.max(0.2, tileScale);
  for (const [i0, i1, i2] of triangles) {
    const a = outline[i0];
    const b = outline[i1];
    const c = outline[i2];
    pos.push(a[0], height, a[1], c[0], height, c[1], b[0], height, b[1]);
    uv.push(a[0] * s, a[1] * s, c[0] * s, c[1] * s, b[0] * s, b[1] * s);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.computeVertexNormals();
  return g;
}

function makeSweepGeometry(
  params: Extract<Piece['params'], { kind: 'sweep' }>,
  tileScale: number
): THREE.BufferGeometry {
  const { profile, size, closed, frames } = params;
  const hw = size[0] * 0.5;
  const hh = size[1] * 0.5;
  const ringPts: V2[] = [];

  if (profile === 'rect') {
    ringPts.push([-hw, -hh], [hw, -hh], [hw, hh], [-hw, hh]);
  } else {
    const sides = 8;
    for (let i = 0; i < sides; i += 1) {
      const a = (i / sides) * Math.PI * 2;
      ringPts.push([Math.cos(a) * hw, Math.sin(a) * hh]);
    }
  }

  const m = ringPts.length;
  const pos: number[] = [];
  const uv: number[] = [];
  const uScale = 1 / Math.max(0.2, tileScale);

  const ringWorld = (idx: number): V3[] => {
    const f = frames[idx];
    return ringPts.map(([lx, ly]) => [
      f.pos[0] + f.right[0] * lx + f.up[0] * ly,
      f.pos[1] + f.right[1] * lx + f.up[1] * ly,
      f.pos[2] + f.right[2] * lx + f.up[2] * ly,
    ]);
  };

  const ringList = frames.map((_, i) => ringWorld(i));
  const segCount = closed ? frames.length : frames.length - 1;
  let distAcc = 0;

  for (let s = 0; s < segCount; s += 1) {
    const i0 = s;
    const i1 = (s + 1) % frames.length;
    const r0 = ringList[i0];
    const r1 = ringList[i1];
    const segLen = Math.hypot(
      frames[i1].pos[0] - frames[i0].pos[0],
      frames[i1].pos[1] - frames[i0].pos[1],
      frames[i1].pos[2] - frames[i0].pos[2]
    );
    const v0 = distAcc * uScale;
    const v1 = (distAcc + segLen) * uScale;
    distAcc += segLen;

    for (let k = 0; k < m; k += 1) {
      const k1 = (k + 1) % m;
      const a = r0[k];
      const b = r0[k1];
      const c = r1[k1];
      const d = r1[k];

      pos.push(
        a[0], a[1], a[2],
        b[0], b[1], b[2],
        c[0], c[1], c[2],
        a[0], a[1], a[2],
        c[0], c[1], c[2],
        d[0], d[1], d[2]
      );
      const u0 = (k / m) * (size[0] * 2 * uScale);
      const u1 = ((k + 1) / m) * (size[0] * 2 * uScale);
      uv.push(u0, v0, u1, v0, u1, v1, u0, v0, u1, v1, u0, v1);
    }
  }

  if (!closed && ringList.length >= 2) {
    const start = ringList[0];
    for (let k = 1; k < m - 1; k += 1) {
      const a = start[0];
      const b = start[k + 1];
      const c = start[k];
      pos.push(a[0], a[1], a[2], b[0], b[1], b[2], c[0], c[1], c[2]);
      uv.push(0, 0, 1, 0, 1, 1);
    }
    const end = ringList[ringList.length - 1];
    for (let k = 1; k < m - 1; k += 1) {
      const a = end[0];
      const b = end[k];
      const c = end[k + 1];
      pos.push(a[0], a[1], a[2], b[0], b[1], b[2], c[0], c[1], c[2]);
      uv.push(0, 0, 1, 0, 1, 1);
    }
  }

  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.computeVertexNormals();
  return g;
}

function makeTerrainGeometry(
  params: Extract<Piece['params'], { kind: 'terrain' }>,
  matDef: MaterialDef,
  tileScale: number
): THREE.BufferGeometry {
  const { size, res, heights } = params;
  const [w, d] = size;
  const g = new THREE.PlaneGeometry(w, d, res, res);
  g.rotateX(-Math.PI * 0.5);

  const posAttr = g.attributes.position;
  const uvAttr = g.attributes.uv;
  let minH = Infinity;
  let maxH = -Infinity;

  for (let i = 0; i < posAttr.count; i += 1) {
    const h = heights[i] ?? 0;
    posAttr.setY(i, h);
    if (h < minH) minH = h;
    if (h > maxH) maxH = h;
    uvAttr.setXY(i, uvAttr.getX(i) * (w / tileScale), uvAttr.getY(i) * (d / tileScale));
  }

  if (matDef.color2) {
    const [r0, g0, b0] = hexToSrgb(matDef.color);
    const [r1, g1, b1] = hexToSrgb(matDef.color2);
    const span = Math.max(1e-4, maxH - minH);
    const cols = new Float32Array(posAttr.count * 3);
    for (let i = 0; i < posAttr.count; i += 1) {
      const t = Math.max(0, Math.min(1, ((heights[i] ?? 0) - minH) / span));
      cols[i * 3] = r0 + (r1 - r0) * t;
      cols[i * 3 + 1] = g0 + (g1 - g0) * t;
      cols[i * 3 + 2] = b0 + (b1 - b0) * t;
    }
    g.setAttribute('color', new THREE.BufferAttribute(cols, 3));
  }

  g.computeVertexNormals();
  return g;
}

function makePrimGeometry(
  params: Extract<Piece['params'], { kind: 'prim' }>,
  tileScale: number
): THREE.BufferGeometry {
  const [a, b, c] = params.size;
  switch (params.shape) {
    case 'box':
      return new THREE.BoxGeometry(a, b, c);
    case 'rbox':
      return roundedBox(a, b, c, params.round ?? Math.min(a, b, c) * 0.14);
    case 'cyl':
      return new THREE.CylinderGeometry(c, a, b, 20);
    case 'cone':
      return new THREE.ConeGeometry(a, b, 20);
    case 'ball': {
      const g = new THREE.SphereGeometry(1, 16, 12);
      g.scale(a, b, c);
      g.computeVertexNormals();
      return g;
    }
    case 'capsule':
      return new THREE.CapsuleGeometry(a, b, 4, 16);
    case 'torus':
      return new THREE.TorusGeometry(a, b, 10, 24);
    case 'lathe': {
      const pts = (params.profile ?? [[0, 0], [0.5, 1]]).map(
        ([r, y]) => new THREE.Vector2(r * a, y * b)
      );
      const g = new THREE.LatheGeometry(pts, 20);
      if (Math.abs(c - a) > 1e-5) {
        g.scale(1, 1, c / a);
        g.computeVertexNormals();
      }
      return g;
    }
    case 'wedge':
      return makeWedgeGeometry(a, b, c);
    case 'plane':
      return makePlaneGeometry(a, c, tileScale);
  }
}

function normalizeGeometry(
  raw: THREE.BufferGeometry,
  matrixArr: readonly number[],
  needColor: boolean
): THREE.BufferGeometry {
  const g = raw.index ? raw.toNonIndexed() : raw.clone();
  if (raw !== g) raw.dispose();

  for (const k of Object.keys(g.attributes)) {
    if (k !== 'position' && k !== 'normal' && k !== 'uv' && !(needColor && k === 'color')) {
      g.deleteAttribute(k);
    }
  }
  if (!g.attributes.normal) g.computeVertexNormals();
  if (!g.attributes.uv) {
    g.setAttribute(
      'uv',
      new THREE.Float32BufferAttribute(new Float32Array(g.attributes.position.count * 2), 2)
    );
  }
  if (needColor && !g.attributes.color) {
    const ones = new Float32Array(g.attributes.position.count * 3);
    ones.fill(1);
    g.setAttribute('color', new THREE.BufferAttribute(ones, 3));
  }
  g.clearGroups();

  const mat4 = new THREE.Matrix4().fromArray(matrixArr);
  g.applyMatrix4(mat4);
  return g;
}

export function buildWorldGroup(
  expanded: ExpandedWorld,
  def: WorldDef,
  hour: WorldHour = 'afternoon',
  opts?: BuildWorldOpts
): BuiltWorldGroup {
  const group = new THREE.Group();
  group.name = `world:${def.id}`;

  const noTextures = opts?.noTextures ?? typeof document === 'undefined';
  const matCache = new Map<string, THREE.Material>();
  const texCache = new Map<string, THREE.Texture>();
  const createdGeos: THREE.BufferGeometry[] = [];
  const extraMats: THREE.Material[] = [];
  const emissiveRecords: { mat: THREE.MeshStandardMaterial; base: number; night: number }[] = [];
  const sharedTime = { value: 0 };

  const floorMatIds = new Set<string>();
  for (const p of expanded.pieces) {
    if (p.shape === 'plane' || p.shape === 'terrain' || p.shape === 'sweep') {
      floorMatIds.add(p.matId);
    }
  }

  const getMaterial = (matId: string, isTerrainVertexColor = false): THREE.Material => {
    const matDef = def.materials[matId] ?? { color: '#9aa0a6', rough: 0.85 };
    const px = floorMatIds.has(matId) ? 512 : 256;
    const key = `${JSON.stringify(matDef)}@${px}@vc:${isTerrainVertexColor ? 1 : 0}`;
    const existing = matCache.get(key);
    if (existing) return existing;

    let mat: THREE.MeshStandardMaterial;
    const pattern = matDef.pattern ?? 'none';
    const rough = matDef.rough ?? 0.78;

    if (noTextures || pattern === 'none') {
      mat = flatPaint(matDef.color, rough);
    } else if (pattern === 'metal') {
      mat = paintedMetal(matDef.color, { rough: matDef.rough ?? 0.42 });
    } else if (pattern === 'planks') {
      mat = paintedWood({
        base: matDef.color,
        metres: matDef.scale ?? 2,
        rough,
        seed: matDef.seed ?? 7,
        px,
      });
      if (mat.map) mat.map.needsUpdate = true;
      if (mat.bumpMap) mat.bumpMap.needsUpdate = true;
    } else if (pattern === 'stone') {
      mat = paintedStone({
        base: matDef.color,
        metres: matDef.scale ?? 4,
        seed: matDef.seed ?? 5,
        px,
        rough: matDef.rough ?? 0.9,
      });
      if (mat.map) mat.map.needsUpdate = true;
    } else {
      let tex = texCache.get(key);
      if (!tex) {
        const canvas = document.createElement('canvas');
        canvas.width = px;
        canvas.height = px;
        const ctx = canvas.getContext('2d');
        if (ctx) {
          drawPattern(
            ctx as unknown as Canvas2DLike,
            { color: matDef.color, color2: matDef.color2, pattern, seed: matDef.seed },
            px
          );
        }
        const ctex = new THREE.CanvasTexture(canvas);
        ctex.wrapS = THREE.RepeatWrapping;
        ctex.wrapT = THREE.RepeatWrapping;
        ctex.colorSpace = THREE.SRGBColorSpace;
        ctex.anisotropy = 4;
        ctex.needsUpdate = true;
        tex = ctex;
        texCache.set(key, tex);
      }
      mat = new THREE.MeshStandardMaterial({
        map: tex,
        roughness: rough,
        metalness: 0,
      });
    }

    if (isTerrainVertexColor && matDef.color2) {
      mat.vertexColors = true;
      mat.color.set('#ffffff');
    }

    if (typeof matDef.opacity === 'number' && matDef.opacity < 0.999) {
      mat.transparent = true;
      mat.opacity = matDef.opacity;
    }

    if (matDef.emissive) {
      mat.emissive = new THREE.Color(matDef.emissive.color);
      const base = matDef.emissive.intensity;
      const nightExtra = matDef.emissive.night ?? 0;
      mat.emissiveIntensity = base + (hour === 'night' ? nightExtra : 0);
      emissiveRecords.push({ mat, base, night: nightExtra });
    }

    if (matDef.sway && matDef.sway.amp > 0) {
      const swayAmp = matDef.sway.amp;
      const swaySpeed = matDef.sway.speed;
      mat.onBeforeCompile = (shader) => {
        shader.uniforms.uSwayTime = sharedTime;
        shader.uniforms.uSwayAmp = { value: swayAmp };
        shader.uniforms.uSwaySpeed = { value: swaySpeed };
        shader.vertexShader =
          `uniform float uSwayTime;\nuniform float uSwayAmp;\nuniform float uSwaySpeed;\n` +
          shader.vertexShader.replace(
            '#include <begin_vertex>',
            `#include <begin_vertex>
            float _swayH = clamp(position.y, 0.0, 2.0);
            float _swayPhase = uSwayTime * uSwaySpeed + position.x * 1.7 + position.z * 1.3;
            transformed.x += sin(_swayPhase) * uSwayAmp * _swayH;
            transformed.z += cos(_swayPhase * 0.85) * uSwayAmp * 0.5 * _swayH;`
          );
      };
      mat.customProgramCacheKey = () => `sway:${swayAmp.toFixed(3)}:${swaySpeed.toFixed(3)}`;
    }

    matCache.set(key, mat);
    return mat;
  };

  interface BatchBucket {
    mat: THREE.Material;
    cast: boolean;
    receive: boolean;
    ink: boolean;
    needColor: boolean;
    geos: THREE.BufferGeometry[];
  }
  const buckets = new Map<string, BatchBucket>();

  const pushToBucket = (
    matId: string,
    cast: boolean,
    receive: boolean,
    ink: boolean,
    isTerrainColor: boolean,
    rawGeo: THREE.BufferGeometry,
    matrixArr: readonly number[]
  ) => {
    const matDef = def.materials[matId] ?? { color: '#9aa0a6' };
    const mat = getMaterial(matId, isTerrainColor && Boolean(matDef.color2));
    const needColor = isTerrainColor && Boolean(matDef.color2);
    const bucketKey = `${matId}|${cast ? 1 : 0}|${receive ? 1 : 0}|${ink ? 1 : 0}|${needColor ? 1 : 0}`;
    let bucket = buckets.get(bucketKey);
    if (!bucket) {
      bucket = { mat, cast, receive, ink, needColor, geos: [] };
      buckets.set(bucketKey, bucket);
    }
    bucket.geos.push(normalizeGeometry(rawGeo, matrixArr, needColor));
  };

  for (const piece of expanded.pieces) {
    const matDef = def.materials[piece.matId] ?? { color: '#9aa0a6' };
    const tileScale = matDef.scale ?? 2;

    if (piece.params.kind === 'prim') {
      const geo = makePrimGeometry(piece.params, tileScale);
      const inkOk = piece.flags.ink && piece.shape !== 'plane';
      pushToBucket(
        piece.matId,
        piece.flags.cast,
        piece.flags.receive,
        inkOk,
        false,
        geo,
        piece.matrix
      );
      continue;
    }

    if (piece.params.kind === 'extrude') {
      const capMat = piece.params.capMatId;
      const bodyGeo = makeExtrudeBodyGeometry(
        piece.params.outline,
        piece.params.triangles,
        piece.params.height,
        tileScale,
        !capMat
      );
      pushToBucket(
        piece.matId,
        piece.flags.cast,
        piece.flags.receive,
        piece.flags.ink,
        false,
        bodyGeo,
        piece.matrix
      );
      if (capMat) {
        const capScale = def.materials[capMat]?.scale ?? 2;
        const capGeo = makeExtrudeCapGeometry(
          piece.params.outline,
          piece.params.triangles,
          piece.params.height,
          capScale
        );
        pushToBucket(
          capMat,
          piece.flags.cast,
          piece.flags.receive,
          piece.flags.ink,
          false,
          capGeo,
          piece.matrix
        );
      }
      continue;
    }

    if (piece.params.kind === 'sweep') {
      const geo = makeSweepGeometry(piece.params, tileScale);
      pushToBucket(
        piece.matId,
        piece.flags.cast,
        piece.flags.receive,
        false,
        false,
        geo,
        piece.matrix
      );
      continue;
    }

    if (piece.params.kind === 'terrain') {
      const geo = makeTerrainGeometry(piece.params, matDef, tileScale);
      pushToBucket(
        piece.matId,
        piece.flags.cast,
        piece.flags.receive,
        false,
        true,
        geo,
        piece.matrix
      );
    }
  }

  for (const bucket of buckets.values()) {
    if (bucket.geos.length === 0) continue;
    const merged = bucket.geos.length === 1 ? bucket.geos[0] : mergeGeometries(bucket.geos, false);
    if (bucket.geos.length > 1) {
      for (const g of bucket.geos) g.dispose();
    }
    if (!merged) continue;
    createdGeos.push(merged);
    const mesh = new THREE.Mesh(merged, bucket.mat);
    mesh.castShadow = bucket.cast;
    mesh.receiveShadow = bucket.receive;
    if (!bucket.ink) {
      mesh.userData.noInk = true;
    }
    group.add(mesh);
  }

  const inkMeshes = inkOutline(group, { width: 0.018, min: 1.4, max: 4.5 });

  const nightLights: { pl: THREE.PointLight; intensity: number; nightOnly: boolean }[] = [];
  for (const lp of expanded.lights) {
    if (!lp.active) continue;
    const pl = new THREE.PointLight(lp.color, lp.nightOnly && hour !== 'night' ? 0 : lp.intensity, lp.reach, 1.8);
    pl.position.set(lp.pos[0], lp.pos[1], lp.pos[2]);
    group.add(pl);
    nightLights.push({ pl, intensity: lp.intensity, nightOnly: lp.nightOnly });
  }

  // Build animated water planes (non-solid, no ink, no shadow cast)
  const makeWaterMesh = (w: WaterPiece): THREE.Mesh => {
    const geo = new THREE.PlaneGeometry(w.size[0], w.size[1], w.segX, w.segZ);
    geo.rotateX(-Math.PI * 0.5);
    createdGeos.push(geo);

    const mat = new THREE.ShaderMaterial({
      transparent: w.opacity < 0.99,
      depthWrite: w.opacity >= 0.99,
      uniforms: {
        uTime: sharedTime,
        uColor: { value: new THREE.Color(w.color) },
        uDeepColor: { value: new THREE.Color(w.deepColor) },
        uWaveAmp: { value: w.waveAmp },
        uWaveSpeed: { value: w.waveSpeed },
        uOpacity: { value: w.opacity },
      },
      vertexShader: `
        uniform float uTime;
        uniform float uWaveAmp;
        uniform float uWaveSpeed;
        varying vec2 vUv;
        varying float vWave;
        void main() {
          vUv = uv;
          vec3 p = position;
          float w = sin(p.x * 1.6 + uTime * uWaveSpeed) * 0.6
                  + cos(p.z * 1.9 - uTime * uWaveSpeed * 0.85) * 0.4;
          p.y += w * uWaveAmp;
          vWave = w * 0.5 + 0.5;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
        }
      `,
      fragmentShader: `
        uniform vec3 uColor;
        uniform vec3 uDeepColor;
        uniform float uOpacity;
        varying vec2 vUv;
        varying float vWave;
        void main() {
          vec2 edgeDist = min(vUv, 1.0 - vUv);
          float rim = 1.0 - smoothstep(0.0, 0.14, min(edgeDist.x, edgeDist.y));
          vec3 col = mix(uDeepColor, uColor, vWave * 0.75 + 0.25);
          col = mix(col, vec3(0.95, 0.98, 1.0), rim * 0.35);
          gl_FragColor = vec4(col, uOpacity);
        }
      `,
    });
    extraMats.push(mat);

    const mesh = new THREE.Mesh(geo, mat);
    mesh.position.set(w.center[0], w.level, w.center[1]);
    mesh.castShadow = false;
    mesh.receiveShadow = false;
    mesh.userData.noInk = true;
    mesh.userData.isWater = true;
    return mesh;
  };

  for (const w of expanded.waters) {
    group.add(makeWaterMesh(w));
  }

  // Build horizon backdrop silhouettes (fog-tinted, no shadows, no ink, <= 4000 tris)
  const makeBackdropMesh = (b: BackdropPiece): THREE.Mesh => {
    let geo: THREE.BufferGeometry;
    if (b.kind === 'city') {
      const count = 28;
      const pos: number[] = [];
      for (let i = 0; i < count; i++) {
        const a0 = (i / count) * Math.PI * 2;
        const gap = worldRand(b.seed, i, 1) * 0.04;
        const widthAng = (Math.PI * 2) / count - gap;
        const a1 = a0 + Math.max(0.04, widthAng);
        const h = b.height * (0.4 + worldRand(b.seed, i, 2) * 0.65);
        const r = b.radius * (0.95 + worldRand(b.seed, i, 3) * 0.1);
        const x0 = Math.cos(a0) * r;
        const z0 = Math.sin(a0) * r;
        const x1 = Math.cos(a1) * r;
        const z1 = Math.sin(a1) * r;
        pos.push(
          x0, -1.5, z0,  x1, -1.5, z1,  x1, h, z1,
          x0, -1.5, z0,  x1, h, z1,     x0, h, z0
        );
      }
      geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
      geo.computeVertexNormals();
    } else {
      const segs = 48;
      const pos: number[] = [];
      const hAt = (idx: number): number => {
        const k = idx % segs;
        const t = (k / segs) * Math.PI * 2;
        const n =
          Math.sin(t * 3 + b.seed) * 0.35 +
          Math.sin(t * 7 + b.seed * 1.7) * 0.25 +
          Math.cos(t * 13 + b.seed * 0.6) * 0.15;
        if (b.kind === 'sea') return b.height * 0.18 + Math.max(0, n * 0.15);
        if (b.kind === 'dunes') return b.height * (0.35 + 0.35 * Math.sin(t * 4 + b.seed));
        if (b.kind === 'hills') return b.height * (0.45 + 0.35 * Math.abs(Math.sin(t * 3 + b.seed)));
        if (b.kind === 'trees') {
          const saw = (k % 2 === 0 ? 1.0 : 0.62) + worldRand(b.seed, k, 5) * 0.25;
          return b.height * Math.max(0.35, saw);
        }
        // mountains
        return b.height * Math.max(0.28, 0.65 + n);
      };
      for (let i = 0; i < segs; i++) {
        const a0 = (i / segs) * Math.PI * 2;
        const a1 = ((i + 1) / segs) * Math.PI * 2;
        const x0 = Math.cos(a0) * b.radius;
        const z0 = Math.sin(a0) * b.radius;
        const x1 = Math.cos(a1) * b.radius;
        const z1 = Math.sin(a1) * b.radius;
        const h0 = hAt(i);
        const h1 = hAt(i + 1);
        pos.push(
          x0, -2.0, z0,  x1, -2.0, z1,  x1, h1, z1,
          x0, -2.0, z0,  x1, h1, z1,    x0, h0, z0
        );
      }
      geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
      geo.computeVertexNormals();
    }
    createdGeos.push(geo);

    const mat = new THREE.MeshBasicMaterial({
      color: b.color,
      fog: true,
      side: THREE.DoubleSide,
    });
    extraMats.push(mat);

    const mesh = new THREE.Mesh(geo, mat);
    mesh.castShadow = false;
    mesh.receiveShadow = false;
    mesh.userData.noInk = true;
    mesh.userData.isBackdrop = true;
    return mesh;
  };

  for (const b of expanded.backdrops) {
    group.add(makeBackdropMesh(b));
  }

  const updateHour = (night: number) => {
    for (const rec of emissiveRecords) {
      rec.mat.emissiveIntensity = rec.base + rec.night * night;
    }
    for (const nl of nightLights) {
      nl.pl.intensity = nl.nightOnly ? nl.intensity * night : nl.intensity;
    }
  };

  const updateTime = (t: number) => {
    sharedTime.value = Number.isFinite(t) ? t : 0;
  };

  const dispose = () => {
    for (const g of createdGeos) {
      g.dispose();
    }
    createdGeos.length = 0;

    for (const im of inkMeshes) {
      const m = im.material;
      if (Array.isArray(m)) m.forEach((mm) => mm.dispose());
      else m.dispose();
    }
    for (const m of matCache.values()) {
      m.dispose();
    }
    matCache.clear();
    for (const m of extraMats) {
      m.dispose();
    }
    extraMats.length = 0;
    for (const t of texCache.values()) {
      t.dispose();
    }
    texCache.clear();
    group.clear();
  };

  return {
    group,
    living: [],
    inkMeshes,
    updateHour,
    updateTime,
    dispose,
  };
}
