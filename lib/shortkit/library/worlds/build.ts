import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { inkOutline } from '../../kit/ink';
import { roundedBox } from '../../kit/materials';
import { flatPaint, paintedMetal, paintedStone, paintedWood } from '../../kit/painted_wood';
import { applyLinearTint, hexToLinear } from './color';
import { shadingClassKey, type BackdropPiece, type ExpandedWorld, type Piece, type WaterPiece } from './expand';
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
    const [r0, g0, b0] = hexToLinear(matDef.color);
    const [r1, g1, b1] = hexToLinear(matDef.color2);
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
  needColor: boolean,
  isFlat: boolean,
  matDef: MaterialDef,
  tint: number,
  color2Mix: number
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
  if (needColor) {
    const pos = g.attributes.position;
    const count = pos.count;
    const existingColor = g.attributes.color;
    const cols = new Float32Array(count * 3);

    if (existingColor) {
      // Terrain height gradient already in linear RGB; just apply piece tint if present.
      for (let i = 0; i < count; i += 1) {
        const rgb = applyLinearTint(
          [existingColor.getX(i), existingColor.getY(i), existingColor.getZ(i)],
          tint
        );
        cols[i * 3] = rgb[0];
        cols[i * 3 + 1] = rgb[1];
        cols[i * 3 + 2] = rgb[2];
      }
    } else if (isFlat) {
      const c1 = hexToLinear(matDef.color);
      const useMix = color2Mix > 0 && Boolean(matDef.color2);
      const c2 = useMix ? hexToLinear(matDef.color2!) : c1;
      let minY = 0;
      let spanY = 1;
      if (useMix) {
        minY = Infinity;
        let maxY = -Infinity;
        for (let i = 0; i < count; i += 1) {
          const y = pos.getY(i);
          if (y < minY) minY = y;
          if (y > maxY) maxY = y;
        }
        spanY = Math.max(1e-4, maxY - minY);
      }
      const flatTinted = applyLinearTint(c1, tint);
      for (let i = 0; i < count; i += 1) {
        if (useMix) {
          const k = Math.max(0, Math.min(1, ((pos.getY(i) - minY) / spanY) * color2Mix));
          const blended: [number, number, number] = [
            c1[0] + (c2[0] - c1[0]) * k,
            c1[1] + (c2[1] - c1[1]) * k,
            c1[2] + (c2[2] - c1[2]) * k,
          ];
          const rgb = applyLinearTint(blended, tint);
          cols[i * 3] = rgb[0];
          cols[i * 3 + 1] = rgb[1];
          cols[i * 3 + 2] = rgb[2];
        } else {
          cols[i * 3] = flatTinted[0];
          cols[i * 3 + 1] = flatTinted[1];
          cols[i * 3 + 2] = flatTinted[2];
        }
      }
    } else {
      // Patterned batch with at least one tinted piece: multiply texture by tinted white.
      const rgb = applyLinearTint([1, 1, 1], tint);
      for (let i = 0; i < count; i += 1) {
        cols[i * 3] = rgb[0];
        cols[i * 3 + 1] = rgb[1];
        cols[i * 3 + 2] = rgb[2];
      }
    }
    g.setAttribute('color', new THREE.BufferAttribute(cols, 3));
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

  const getMaterial = (
    matId: string,
    matDef: MaterialDef,
    isFlat: boolean,
    useVertexColor: boolean
  ): THREE.Material => {
    const px = floorMatIds.has(matId) ? 512 : 256;
    const roughBucket = isFlat ? Math.round((matDef.rough ?? 0.78) * 4) / 4 : (matDef.rough ?? 0.78);
    const opVal = matDef.opacity ?? 1;
    const opBucket = isFlat ? (opVal < 0.999 ? Math.round(opVal * 10) / 10 : 1) : opVal;
    const key = isFlat
      ? `${shadingClassKey(matId, matDef, true, true, true, false)}@vc:1`
      : `${JSON.stringify(matDef)}@${px}@vc:${useVertexColor ? 1 : 0}`;
    const existing = matCache.get(key);
    if (existing) return existing;

    let mat: THREE.MeshStandardMaterial;
    const pattern = matDef.pattern ?? 'none';

    if (isFlat) {
      mat = flatPaint('#ffffff', roughBucket);
      mat.vertexColors = true;
    } else if (noTextures || pattern === 'none') {
      mat = flatPaint(useVertexColor ? '#ffffff' : matDef.color, roughBucket);
    } else if (pattern === 'metal') {
      mat = paintedMetal(useVertexColor ? '#ffffff' : matDef.color, { rough: matDef.rough ?? 0.42 });
    } else if (pattern === 'planks') {
      mat = paintedWood({
        base: matDef.color,
        metres: matDef.scale ?? 2,
        rough: roughBucket,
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
        roughness: roughBucket,
        metalness: 0,
      });
    }

    if (useVertexColor) {
      mat.vertexColors = true;
      mat.color.set('#ffffff');
    }

    if (opBucket < 0.999) {
      mat.transparent = true;
      mat.opacity = opBucket;
    }

    if (matDef.emissive && (matDef.emissive.intensity > 0 || (matDef.emissive.night ?? 0) > 0)) {
      mat.emissive = new THREE.Color(matDef.emissive.color);
      const base = isFlat ? Number(matDef.emissive.intensity.toFixed(1)) : matDef.emissive.intensity;
      const nightExtra = isFlat ? Number((matDef.emissive.night ?? 0).toFixed(1)) : (matDef.emissive.night ?? 0);
      mat.emissiveIntensity = base + (hour === 'night' ? nightExtra : 0);
      emissiveRecords.push({ mat, base, night: nightExtra });
    }

    if (matDef.sway && matDef.sway.amp > 0) {
      const swayAmp = isFlat ? Number(matDef.sway.amp.toFixed(2)) : matDef.sway.amp;
      const swaySpeed = isFlat ? Number(matDef.sway.speed.toFixed(1)) : matDef.sway.speed;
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

  interface BucketItem {
    rawGeo: THREE.BufferGeometry;
    matrixArr: readonly number[];
    matDef: MaterialDef;
    tint: number;
    color2Mix: number;
  }

  interface BatchBucket {
    matId: string;
    sampleMatDef: MaterialDef;
    isFlat: boolean;
    isTerrainVC: boolean;
    hasTint: boolean;
    cast: boolean;
    receive: boolean;
    ink: boolean;
    items: BucketItem[];
  }
  const buckets = new Map<string, BatchBucket>();

  const pushToBucket = (
    matId: string,
    cast: boolean,
    receive: boolean,
    ink: boolean,
    isTerrainColor: boolean,
    rawGeo: THREE.BufferGeometry,
    matrixArr: readonly number[],
    tint: number,
    color2Mix: number
  ) => {
    const matDef = def.materials[matId] ?? { color: '#9aa0a6' };
    const isFlat = (matDef.pattern ?? 'none') === 'none';
    const isTerrainVC = isTerrainColor && Boolean(matDef.color2);
    const bucketKey = shadingClassKey(matId, matDef, cast, receive, ink, isTerrainVC);
    let bucket = buckets.get(bucketKey);
    if (!bucket) {
      bucket = {
        matId,
        sampleMatDef: matDef,
        isFlat,
        isTerrainVC,
        hasTint: false,
        cast,
        receive,
        ink,
        items: [],
      };
      buckets.set(bucketKey, bucket);
    }
    if (Math.abs(tint) > 1e-6) bucket.hasTint = true;
    bucket.items.push({ rawGeo, matrixArr, matDef, tint, color2Mix });
  };

  for (const piece of expanded.pieces) {
    const matDef = def.materials[piece.matId] ?? { color: '#9aa0a6' };
    const tileScale = matDef.scale ?? 2;
    const pTint = piece.tint ?? 0;
    const pMix = piece.color2Mix ?? 0;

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
        piece.matrix,
        pTint,
        pMix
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
        piece.matrix,
        pTint,
        0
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
          piece.matrix,
          pTint,
          0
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
        piece.matrix,
        pTint,
        0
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
        piece.matrix,
        pTint,
        0
      );
    }
  }

  for (const bucket of buckets.values()) {
    if (bucket.items.length === 0) continue;
    const needColor = bucket.isFlat || bucket.isTerrainVC || bucket.hasTint;
    const mat = getMaterial(bucket.matId, bucket.sampleMatDef, bucket.isFlat, needColor);
    const geos = bucket.items.map((it) =>
      normalizeGeometry(
        it.rawGeo,
        it.matrixArr,
        needColor,
        bucket.isFlat,
        it.matDef,
        it.tint,
        it.color2Mix
      )
    );
    const merged = geos.length === 1 ? geos[0] : mergeGeometries(geos, false);
    if (geos.length > 1) {
      for (const g of geos) g.dispose();
    }
    if (!merged) continue;
    createdGeos.push(merged);
    const mesh = new THREE.Mesh(merged, mat);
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
