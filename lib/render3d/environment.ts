import * as THREE from 'three';

/**
 * Neutral studio environment intensity for standard PBR look.
 * Balances unlit sides and metal reflections without washing out scene key lights.
 */
export const ENV_INTENSITY = 0.5;

/**
 * Fallback HemisphereLight intensity used only when a scene has zero light nodes.
 * Re-balanced downward from 1.2 to account for ENV_INTENSITY = 0.5.
 */
export const FALLBACK_LIGHT_INTENSITY = 0.6;

export const ENV_WIDTH = 128;
export const ENV_HEIGHT = 64;

const TOP_RGB: readonly [number, number, number] = [0xf8, 0xfa, 0xfc]; // #f8fafc
const HORIZON_RGB: readonly [number, number, number] = [0xcb, 0xd5, 0xe1]; // #cbd5e1
const BOTTOM_RGB: readonly [number, number, number] = [0x47, 0x55, 0x69]; // #475569

function lerpByte(a: number, b: number, t: number): number {
  return Math.max(0, Math.min(255, Math.round(a + (b - a) * t)));
}

/**
 * Pure deterministic equirectangular studio gradient generator (RGBA Uint8Array).
 * With DataTexture default `flipY = false`, row `y = 0` corresponds to `v = 0` (bottom/#475569),
 * `y = height / 2` to horizon (`#cbd5e1`), and `y = height - 1` to top (`#f8fafc`).
 * Adds one soft upper-left softbox highlight so metallic materials catch a clean specular sheen.
 */
export function buildStudioEnvPixels(
  width = ENV_WIDTH,
  height = ENV_HEIGHT
): Uint8Array<ArrayBuffer> {
  const w = Math.max(2, Math.trunc(width));
  const h = Math.max(2, Math.trunc(height));
  const data = new Uint8Array(new ArrayBuffer(w * h * 4));

  const blobU = 0.28;
  const blobV = 0.78;
  const blobSigmaU = 0.12;
  const blobSigmaV = 0.16;

  for (let y = 0; y < h; y += 1) {
    const v = h > 1 ? y / (h - 1) : 0.5;
    let baseR: number;
    let baseG: number;
    let baseB: number;

    if (v >= 0.5) {
      const t = (v - 0.5) * 2;
      baseR = lerpByte(HORIZON_RGB[0], TOP_RGB[0], t);
      baseG = lerpByte(HORIZON_RGB[1], TOP_RGB[1], t);
      baseB = lerpByte(HORIZON_RGB[2], TOP_RGB[2], t);
    } else {
      const t = v * 2;
      baseR = lerpByte(BOTTOM_RGB[0], HORIZON_RGB[0], t);
      baseG = lerpByte(BOTTOM_RGB[1], HORIZON_RGB[1], t);
      baseB = lerpByte(BOTTOM_RGB[2], HORIZON_RGB[2], t);
    }

    for (let x = 0; x < w; x += 1) {
      const u = w > 1 ? x / (w - 1) : 0.5;
      // Circular horizontal distance for seamless wrap
      let du = Math.abs(u - blobU);
      if (du > 0.5) du = 1 - du;
      const dv = v - blobV;
      const g2 =
        (du * du) / (2 * blobSigmaU * blobSigmaU) +
        (dv * dv) / (2 * blobSigmaV * blobSigmaV);
      const softbox = Math.exp(-g2);
      const boost = softbox * 0.45;

      const idx = (y * w + x) * 4;
      data[idx] = Math.min(255, Math.round(baseR + (255 - baseR) * boost));
      data[idx + 1] = Math.min(255, Math.round(baseG + (255 - baseG) * boost));
      data[idx + 2] = Math.min(255, Math.round(baseB + (255 - baseB) * boost));
      data[idx + 3] = 255;
    }
  }

  return data;
}

/**
 * Generates a prefiltered PMREM studio environment render target from the procedural gradient.
 * Caller owns the returned WebGLRenderTarget and must call `.dispose()` on shutdown/context reset.
 */
export function createStudioEnvironmentTarget(
  renderer: THREE.WebGLRenderer
): THREE.WebGLRenderTarget {
  const pixels = buildStudioEnvPixels(ENV_WIDTH, ENV_HEIGHT);
  const equirect = new THREE.DataTexture(
    pixels,
    ENV_WIDTH,
    ENV_HEIGHT,
    THREE.RGBAFormat,
    THREE.UnsignedByteType
  );
  equirect.mapping = THREE.EquirectangularReflectionMapping;
  equirect.colorSpace = THREE.SRGBColorSpace;
  equirect.minFilter = THREE.LinearFilter;
  equirect.magFilter = THREE.LinearFilter;
  equirect.flipY = false;
  equirect.needsUpdate = true;

  const pmrem = new THREE.PMREMGenerator(renderer);
  try {
    pmrem.compileEquirectangularShader();
    return pmrem.fromEquirectangular(equirect);
  } finally {
    equirect.dispose();
    pmrem.dispose();
  }
}
