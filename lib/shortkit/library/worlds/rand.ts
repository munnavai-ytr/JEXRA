/**
 * Deterministic hash-based PRNG and 2D value noise for procedural world generation.
 * Pure integer avalanche mixing: zero Math.random calls, zero Date, zero mutable state.
 */

export function hashSeedString(str: string): number {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < str.length; i += 1) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

export function worldRand(seed: number, i: number, k = 0): number {
  let x = (Math.imul(seed | 0, 0x9e3779b1) ^ Math.imul(i | 0, 0x85ebca6b) ^ Math.imul(k | 0, 0xc2b2ae35)) >>> 0;
  x ^= x >>> 16;
  x = Math.imul(x, 0x7feb352d) >>> 0;
  x ^= x >>> 15;
  x = Math.imul(x, 0x846ca68b) >>> 0;
  x ^= x >>> 16;
  return x / 4294967296;
}

function hash2D(ix: number, iz: number, seed: number): number {
  let h = (Math.imul(ix | 0, 374761393) + Math.imul(iz | 0, 668265263) + Math.imul(seed | 0, 1442695041)) | 0;
  h = (h ^ (h >>> 13)) | 0;
  h = Math.imul(h, 1274126177);
  h = (h ^ (h >>> 16)) >>> 0;
  return h / 4294967295;
}

function smoothstep01(t: number): number {
  return t * t * (3 - 2 * t);
}

/**
 * Multi-octave deterministic 2D value noise returning values in [0, 1].
 */
export function valueNoise2D(
  x: number,
  z: number,
  seed: number,
  octaves = 2
): number {
  const octCount = Math.max(1, Math.min(4, Math.round(octaves)));
  let total = 0;
  let amp = 1;
  let norm = 0;
  let freq = 1;

  for (let o = 0; o < octCount; o += 1) {
    const fx = x * freq;
    const fz = z * freq;
    const ix = Math.floor(fx);
    const iz = Math.floor(fz);
    const tx = smoothstep01(fx - ix);
    const tz = smoothstep01(fz - iz);

    const octSeed = (seed + o * 1013) | 0;
    const v00 = hash2D(ix, iz, octSeed);
    const v10 = hash2D(ix + 1, iz, octSeed);
    const v01 = hash2D(ix, iz + 1, octSeed);
    const v11 = hash2D(ix + 1, iz + 1, octSeed);

    const a = v00 + (v10 - v00) * tx;
    const b = v01 + (v11 - v01) * tx;
    total += (a + (b - a) * tz) * amp;
    norm += amp;
    amp *= 0.5;
    freq *= 2.02;
  }

  return norm > 0 ? total / norm : 0;
}
