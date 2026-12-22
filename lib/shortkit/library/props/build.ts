import * as THREE from 'three';
import { INK, inkMat, paintMat } from '../../kit/character/paint';
import { registerExtraPropCache } from '../../kit/character/props3';
import type { V3 } from '../../kit/character/skeleton';
import type { PropDef, PropPart } from './types';

const propCache = new Map<string, THREE.Object3D>();
const DEFAULT_INK_T = 0.028;

function makePartGeometry(part: PropPart, extra: number): THREE.BufferGeometry {
  const [a, b, c] = part.size;
  switch (part.shape) {
    case 'box':
      return new THREE.BoxGeometry(a + extra * 2, b + extra * 2, c + extra * 2);
    case 'cyl':
      return new THREE.CylinderGeometry(c + extra, a + extra, b + extra * 2, 16);
    case 'ball': {
      const g = new THREE.SphereGeometry(1, 16, 12);
      g.scale(a + extra, b + extra, c + extra);
      g.computeVertexNormals();
      return g;
    }
    case 'cone':
      return new THREE.ConeGeometry(a + extra, b + extra * 2, 16);
    case 'torus':
      return new THREE.TorusGeometry(a, Math.max(0.005, b + extra), 8, 22);
  }
}

function buildPropPrototype(def: PropDef, light: V3): THREE.Group {
  const outer = new THREE.Group();
  outer.name = `prop:${def.id}`;
  const inner = new THREE.Group();
  const ink = inkMat(INK, THREE.BackSide);
  const matCache = new Map<string, THREE.Material>();

  const getPaint = (color: string, sheen: number) => {
    const mk = `${color}|${sheen.toFixed(2)}`;
    const existing = matCache.get(mk);
    if (existing) return existing;
    const m = paintMat({
      color,
      shade: [0.72, 0.65, 0.72],
      bright: 0.05,
      rim: 0.1,
      sheen,
      paint: sheen > 0 ? 1 : 0.6,
      light,
    });
    matCache.set(mk, m);
    return m;
  };

  for (let i = 0; i < def.parts.length; i++) {
    const part = def.parts[i];
    const sheen = part.sheen ?? 0;
    const useInk = part.ink !== false;

    const mesh = new THREE.Mesh(makePartGeometry(part, 0), getPaint(part.color, sheen));
    mesh.position.set(part.pos[0], part.pos[1], part.pos[2]);
    if (part.rot) mesh.rotation.set(part.rot[0], part.rot[1], part.rot[2]);
    inner.add(mesh);

    if (useInk) {
      const maxDim = Math.max(part.size[0], part.size[1], part.size[2]);
      const t = Math.min(DEFAULT_INK_T, Math.max(0.008, maxDim * 0.09));
      const hull = new THREE.Mesh(makePartGeometry(part, t), ink);
      hull.position.copy(mesh.position);
      hull.rotation.copy(mesh.rotation);
      inner.add(hull);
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
 * Cached by `id|light`; returns a clone like `kit/character/props3.ts`.
 */
export function buildProp(def: PropDef, light: V3): THREE.Object3D {
  const key = `${def.id}|${def.height.toFixed(3)}|${def.parts.length}|${light[0]},${light[1]},${light[2]}`;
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
