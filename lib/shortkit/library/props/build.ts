import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { INK, inkMat, paintMat } from '../../kit/character/paint';
import { registerExtraPropCache } from '../../kit/character/props3';
import type { V3 } from '../../kit/character/skeleton';
import type { PropDef, PropPart, PropTone } from './types';

const propCache = new Map<string, THREE.Object3D>();

const TONE_SHADE: Record<PropTone, { shade: [number, number, number]; paint: number }> = {
  soft: { shade: [0.56, 0.5, 0.64], paint: 1 },
  deep: { shade: [0.42, 0.37, 0.52], paint: 1 },
  flat: { shade: [0.8, 0.76, 0.84], paint: 0 },
};

function hexToSrgbTuple(hex: string): [number, number, number] {
  const c = parseInt(hex.slice(1), 16);
  return [((c >> 16) & 255) / 255, ((c >> 8) & 255) / 255, (c & 255) / 255];
}

function hashStringFnv1a(text: string): string {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0).toString(36);
}

function buildLatheProfile(
  profile: readonly [number, number][],
  scaleX: number,
  scaleY: number,
  scaleZ: number,
  extra: number
): THREE.BufferGeometry {
  const scaled: [number, number][] = profile.map(([r, y]) => [r * scaleX, y * scaleY]);
  let pts2: THREE.Vector2[];

  if (extra > 0 && scaled.length >= 2) {
    const n = scaled.length;
    const normals: [number, number][] = [];
    for (let i = 0; i < n - 1; i++) {
      const dr = scaled[i + 1][0] - scaled[i][0];
      const dy = scaled[i + 1][1] - scaled[i][1];
      const len = Math.hypot(dr, dy);
      if (len > 1e-6) {
        normals.push([dy / len, -dr / len]);
      } else {
        normals.push([1, 0]);
      }
    }

    pts2 = [];
    for (let i = 0; i < n; i++) {
      const [r, y] = scaled[i];
      let nr = 0;
      let ny = 0;
      if (i === 0) {
        nr = normals[0][0];
        ny = normals[0][1];
      } else if (i === n - 1) {
        nr = normals[n - 2][0];
        ny = normals[n - 2][1];
      } else {
        nr = normals[i - 1][0] + normals[i][0];
        ny = normals[i - 1][1] + normals[i][1];
        const l = Math.hypot(nr, ny);
        if (l > 1e-6) {
          nr /= l;
          ny /= l;
        } else {
          nr = 1;
          ny = 0;
        }
      }
      // Keep bottom/top center axis caps locked to r = 0 while pushing vertically along Y
      const isCenterCap = (i === 0 || i === n - 1) && scaled[i][0] <= 1e-5;
      const outR = isCenterCap ? 0 : Math.max(0, r + nr * extra);
      const outY = isCenterCap ? y + (i === 0 ? -extra : extra) : y + ny * extra;
      pts2.push(new THREE.Vector2(outR, outY));
    }
  } else {
    pts2 = scaled.map(([r, y]) => new THREE.Vector2(r, y));
  }

  const g = new THREE.LatheGeometry(pts2, 24);
  if (Math.abs(scaleZ - scaleX) > 1e-5) {
    g.scale(1, 1, scaleZ / scaleX);
    g.computeVertexNormals();
  }
  return g;
}

function makePartGeometry(part: PropPart, extra: number): THREE.BufferGeometry {
  const [a, b, c] = part.size;
  switch (part.shape) {
    case 'box':
      return new THREE.BoxGeometry(a + extra * 2, b + extra * 2, c + extra * 2);
    case 'rbox': {
      const w = a + extra * 2;
      const h = b + extra * 2;
      const d = c + extra * 2;
      const baseRound = part.round ?? Math.min(a, b, c) * 0.22;
      const radius = Math.min(baseRound + extra, Math.min(w, h, d) * 0.25);
      return new RoundedBoxGeometry(w, h, d, 3, Math.max(0.002, radius));
    }
    case 'cyl': {
      if (part.bevel && part.bevel > 0) {
        const rBot = a + extra;
        const h = b + extra * 2;
        const rTop = c + extra;
        const bev = Math.min(part.bevel, h * 0.3, Math.min(rBot, rTop) * 0.45);
        const pts: THREE.Vector2[] = [
          new THREE.Vector2(0, -h * 0.5),
          new THREE.Vector2(Math.max(0.001, rBot - bev), -h * 0.5),
          new THREE.Vector2(rBot, -h * 0.5 + bev),
          new THREE.Vector2(rTop, h * 0.5 - bev),
          new THREE.Vector2(Math.max(0.001, rTop - bev), h * 0.5),
          new THREE.Vector2(0, h * 0.5),
        ];
        return new THREE.LatheGeometry(pts, 24);
      }
      return new THREE.CylinderGeometry(c + extra, a + extra, b + extra * 2, 24);
    }
    case 'ball': {
      const g = new THREE.SphereGeometry(1, 24, 16);
      g.scale(a + extra, b + extra, c + extra);
      g.computeVertexNormals();
      return g;
    }
    case 'cone':
      return new THREE.ConeGeometry(a + extra, b + extra * 2, 24);
    case 'torus':
      return new THREE.TorusGeometry(a, Math.max(0.005, b + extra), 12, 32);
    case 'capsule':
      return new THREE.CapsuleGeometry(Math.max(0.005, a + extra), b, 6, 20);
    case 'lathe':
      return buildLatheProfile(part.profile ?? [[0, 0], [0.1, 0.2], [0, 0.2]], a, b, c, extra);
  }
}

function normalizeGeometryForMerge(
  raw: THREE.BufferGeometry,
  pos: V3,
  rot: V3 | undefined,
  gradient?: { bottomHex: string; topHex: string }
): THREE.BufferGeometry {
  const g = raw.index ? raw.toNonIndexed() : raw.clone();
  if (raw !== g) raw.dispose();

  for (const k of Object.keys(g.attributes)) {
    if (k !== 'position' && k !== 'normal' && k !== 'uv') {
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
  g.clearGroups();

  if (gradient) {
    const posAttr = g.attributes.position;
    let minY = Infinity;
    let maxY = -Infinity;
    for (let i = 0; i < posAttr.count; i++) {
      const y = posAttr.getY(i);
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
    }
    const span = maxY - minY;
    const [r0, g0, b0] = hexToSrgbTuple(gradient.bottomHex);
    const [r1, g1, b1] = hexToSrgbTuple(gradient.topHex);
    const colors = new Float32Array(posAttr.count * 3);
    for (let i = 0; i < posAttr.count; i++) {
      const t = span > 1e-5 ? Math.min(1, Math.max(0, (posAttr.getY(i) - minY) / span)) : 0.5;
      colors[i * 3] = r0 + (r1 - r0) * t;
      colors[i * 3 + 1] = g0 + (g1 - g0) * t;
      colors[i * 3 + 2] = b0 + (b1 - b0) * t;
    }
    g.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  }

  const m = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  if (rot) {
    q.setFromEuler(new THREE.Euler(rot[0], rot[1], rot[2], 'XYZ'));
  }
  m.compose(
    new THREE.Vector3(pos[0], pos[1], pos[2]),
    q,
    new THREE.Vector3(1, 1, 1)
  );
  g.applyMatrix4(m);
  return g;
}

function makeGradientPaintMat(mat: THREE.ShaderMaterial): THREE.ShaderMaterial {
  if (
    typeof mat.vertexShader === 'string' &&
    typeof mat.fragmentShader === 'string' &&
    mat.vertexShader.includes('varying vec3 vN;') &&
    mat.fragmentShader.includes('varying vec3 vN;') &&
    mat.fragmentShader.includes('texture2D(uMap, vUv).rgb : uColor;')
  ) {
    mat.vertexColors = true;
    mat.vertexShader = mat.vertexShader
      .replace('varying vec3 vN;', 'varying vec3 vN; varying vec3 vGradColor;')
      .replace('vUv = uv;', 'vUv = uv;\n  vGradColor = color;');
    mat.fragmentShader = mat.fragmentShader
      .replace('varying vec3 vN;', 'varying vec3 vN; varying vec3 vGradColor;')
      .replace(
        'vec3 base = uUseMap > 0.5 ? texture2D(uMap, vUv).rgb : uColor;',
        'vec3 base = vGradColor;'
      );
    mat.needsUpdate = true;
  }
  return mat;
}

function buildPropPrototype(def: PropDef, light: V3): THREE.Group {
  const outer = new THREE.Group();
  outer.name = `prop:${def.id}`;
  const inner = new THREE.Group();
  const ink = inkMat(INK, THREE.BackSide);
  const matCache = new Map<string, THREE.Material>();
  const batches = new Map<THREE.Material, THREE.BufferGeometry[]>();

  const getPaint = (color: string, tone: PropTone, sheen: number, isGradient: boolean) => {
    const mk = isGradient
      ? `grad|${tone}|${sheen.toFixed(2)}`
      : `${color}|${tone}|${sheen.toFixed(2)}`;
    const existing = matCache.get(mk);
    if (existing) return existing;
    const preset = TONE_SHADE[tone];
    const m = paintMat({
      color,
      shade: preset.shade,
      bright: 0.08,
      rim: 0.16,
      sheen,
      paint: preset.paint,
      light,
    });
    if (isGradient) {
      makeGradientPaintMat(m);
    }
    matCache.set(mk, m);
    return m;
  };

  // First pass: build paint geometries and measure raw vertical height so ink thickness scales cleanly
  const paintBox = new THREE.Box3();
  for (let i = 0; i < def.parts.length; i++) {
    const part = def.parts[i];
    const sheen = part.sheen ?? 0;
    const tone: PropTone = part.tone ?? 'soft';
    const isGradient = Boolean(part.shade2);
    const mat = getPaint(part.color, tone, sheen, isGradient);
    const rawGeo = makePartGeometry(part, 0);
    const geo = normalizeGeometryForMerge(
      rawGeo,
      part.pos,
      part.rot,
      part.shade2 ? { bottomHex: part.color, topHex: part.shade2 } : undefined
    );
    geo.computeBoundingBox();
    if (geo.boundingBox) paintBox.union(geo.boundingBox);

    const list = batches.get(mat);
    if (list) list.push(geo);
    else batches.set(mat, [geo]);
  }

  for (const [mat, geos] of batches.entries()) {
    if (geos.length === 0) continue;
    const merged = geos.length === 1 ? geos[0] : mergeGeometries(geos, false);
    if (geos.length > 1) {
      for (const g of geos) g.dispose();
    }
    if (merged) {
      inner.add(new THREE.Mesh(merged, mat));
    }
  }

  // Second pass: one merged back-face ink hull for all parts with ink !== false
  const paintSize = new THREE.Vector3();
  paintBox.getSize(paintSize);
  const approxS = def.height / (paintSize.y > 1e-4 ? paintSize.y : 1);
  const inkNorm = Math.min(0.03, Math.max(0.008, 0.012 * def.height));
  const inkRaw = inkNorm / (approxS > 1e-4 ? approxS : 1);

  const inkGeos: THREE.BufferGeometry[] = [];
  for (let i = 0; i < def.parts.length; i++) {
    const part = def.parts[i];
    if (part.ink === false) continue;
    const rawHull = makePartGeometry(part, inkRaw);
    inkGeos.push(normalizeGeometryForMerge(rawHull, part.pos, part.rot));
  }
  if (inkGeos.length > 0) {
    const mergedInk = inkGeos.length === 1 ? inkGeos[0] : mergeGeometries(inkGeos, false);
    if (inkGeos.length > 1) {
      for (const g of inkGeos) g.dispose();
    }
    if (mergedInk) {
      const inkMesh = new THREE.Mesh(mergedInk, ink);
      inkMesh.name = 'inkHull';
      inner.add(inkMesh);
    }
  }

  // Normalize so origin is bottom centre (y = 0 at lowest point) and total bounding height = def.height
  outer.add(inner);
  outer.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(inner);
  const size = new THREE.Vector3();
  const center = new THREE.Vector3();
  box.getSize(size);
  box.getCenter(center);

  const rawH = size.y > 1e-4 ? size.y : 1;
  const s = def.height / rawH;
  inner.scale.setScalar(s);
  inner.position.set(-center.x * s, -box.min.y * s, -center.z * s);
  outer.updateMatrixWorld(true);

  return outer;
}

/**
 * Builds a procedural 3D prop with plain paint materials (no canvas textures).
 * Origin is at the bottom centre (y = 0), scaled so bounding height === `def.height` (D units).
 * Cached by `id|height|partsHash|light`; returns a clone like `kit/character/props3.ts`.
 */
export function buildProp(def: PropDef, light: V3): THREE.Object3D {
  const partsHash = hashStringFnv1a(JSON.stringify(def.parts));
  const key = `${def.id}|${def.height.toFixed(3)}|${partsHash}|${light[0]},${light[1]},${light[2]}`;
  const cached = propCache.get(key);
  if (cached) return cached.clone();
  const proto = buildPropPrototype(def, light);
  propCache.set(key, proto);
  return proto.clone();
}

/** Disposes a prop clone (cached geometries/materials are cleared via `clearPropCaches`). */
export function disposeProp(obj: THREE.Object3D): void {
  if (obj.parent) obj.parent.remove(obj);
}

export function libraryPropCacheSize(): number {
  return propCache.size;
}

export function clearLibraryPropCaches(): void {
  const disposed = new Set<{ dispose: () => void }>();
  const disposeOnce = (res: unknown) => {
    if (!res || typeof res !== 'object') return;
    const item = res as { dispose?: () => void };
    if (typeof item.dispose === 'function' && !disposed.has(item as { dispose: () => void })) {
      disposed.add(item as { dispose: () => void });
      item.dispose();
    }
  };
  for (const root of propCache.values()) {
    root.traverse((obj) => {
      const mesh = obj as THREE.Mesh;
      disposeOnce(mesh.geometry);
      const rawMat = mesh.material;
      if (!rawMat) return;
      const mats = Array.isArray(rawMat) ? rawMat : [rawMat];
      for (const mat of mats) disposeOnce(mat);
    });
  }
  propCache.clear();
}

registerExtraPropCache(libraryPropCacheSize, clearLibraryPropCaches);
