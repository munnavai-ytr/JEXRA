import * as THREE from 'three';

const TEXTURE_KEYS = [
  'map',
  'normalMap',
  'bumpMap',
  'roughnessMap',
  'metalnessMap',
  'alphaMap',
  'emissiveMap',
  'envMap',
] as const;

function disposeMaterial(mat: THREE.Material) {
  const rec = mat as unknown as Record<string, unknown>;
  for (const key of TEXTURE_KEYS) {
    const val = rec[key];
    if (val && typeof (val as THREE.Texture).dispose === 'function') {
      (val as THREE.Texture).dispose();
    }
  }
  // Dispose custom ShaderMaterial uniform textures (e.g. skyBlend tA / tB Float32 textures)
  const uniforms = (mat as THREE.ShaderMaterial).uniforms;
  if (uniforms) {
    for (const u of Object.values(uniforms)) {
      const v = u?.value;
      if (v && typeof (v as THREE.Texture).dispose === 'function' && (v as THREE.Texture).isTexture) {
        (v as THREE.Texture).dispose();
      }
    }
  }
  mat.dispose();
}

/**
 * Releases geometries, materials, textures, sky/PMREM env, shadow maps, render lists,
 * and forces WebGL context loss + canvas resize to 0x0 to return GPU RAM immediately.
 */
export function disposeSceneResources(
  scene: THREE.Scene,
  gl: THREE.WebGLRenderer,
  canvas?: HTMLCanvasElement | null
): void {
  scene.traverse((obj) => {
    const mesh = obj as THREE.Mesh;
    if (mesh.geometry && typeof mesh.geometry.dispose === 'function') {
      mesh.geometry.dispose();
    }
    if (mesh.material) {
      if (Array.isArray(mesh.material)) {
        for (const m of mesh.material) disposeMaterial(m);
      } else {
        disposeMaterial(mesh.material);
      }
    }
  });

  if (scene.environment && typeof scene.environment.dispose === 'function') {
    scene.environment.dispose();
    scene.environment = null;
  }
  const bg = scene.background as THREE.Texture | null;
  if (bg && typeof (bg as THREE.Texture).dispose === 'function' && (bg as THREE.Texture).isTexture) {
    bg.dispose();
  }
  scene.background = null;
  scene.clear();

  try {
    gl.renderLists?.dispose?.();
    gl.dispose();
    gl.forceContextLoss();
  } catch {
    // ignore GL disposal errors if already lost
  }

  if (canvas) {
    canvas.width = 0;
    canvas.height = 0;
  }
}
