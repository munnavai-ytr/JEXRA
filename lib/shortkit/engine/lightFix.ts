import * as THREE from 'three';

export const LIGHT_KEY_STEP = 0.1;

function snapCoord(n: number, step: number): number {
  const rounded = Math.round(n / step) * step;
  const fixed = Number(rounded.toFixed(3));
  return fixed === 0 ? 0 : fixed;
}

/**
 * Quantizes a directional light vector to a canonical grid step so character
 * shader caches stay bounded even when a stage (such as a rolling ship) rocks.
 */
export function quantizeLight(
  v: readonly [number, number, number] | THREE.Vector3,
  step = LIGHT_KEY_STEP
): [number, number, number] {
  const safeStep = step > 0 ? step : LIGHT_KEY_STEP;
  if (Array.isArray(v)) {
    return [
      snapCoord(v[0], safeStep),
      snapCoord(v[1], safeStep),
      snapCoord(v[2], safeStep),
    ];
  }
  const vec = v as THREE.Vector3;
  return [
    snapCoord(vec.x, safeStep),
    snapCoord(vec.y, safeStep),
    snapCoord(vec.z, safeStep),
  ];
}

/**
 * Updates `uLight` (and neutralizes missing site fields if needed) across every
 * painted material under `group`, including cloned cached hats, hair, and props.
 */
export function applyCharacterLight(
  group: THREE.Object3D,
  env: { light: readonly [number, number, number] }
): number {
  let updated = 0;
  const [lx, ly, lz] = env.light;

  group.traverse((obj) => {
    const mesh = obj as THREE.Mesh;
    const rawMat = mesh.material;
    if (!rawMat) return;

    const mats = Array.isArray(rawMat) ? rawMat : [rawMat];
    for (const mat of mats) {
      const uniforms = (mat as THREE.ShaderMaterial | undefined)?.uniforms;
      if (!uniforms?.uLight) continue;
      const val = uniforms.uLight.value as THREE.Vector3 | undefined;
      if (val && typeof val.set === 'function') {
        val.set(lx, ly, lz);
        updated += 1;
      }
    }
  });

  return updated;
}
