import * as THREE from 'three';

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
