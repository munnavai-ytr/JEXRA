/**
 * Pure deterministic pseudo-random hash in [0, 1).
 * Uses integer avalanche mixing (no Math.random, no global state).
 */
export function fxRand(seed: number, i: number, k = 0): number {
  let h = (Math.imul(seed | 0, 374761393) + Math.imul(i | 0, 668265263) + Math.imul(k | 0, 2147483647)) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h = h ^ (h >>> 16);
  return (h >>> 0) / 4294967296;
}

/** Deterministic integer seed from shot index, fx index, and fx id. */
export function fxSeed(shotIdx: number, fxIdx: number, id: string): number {
  let h = Math.imul(shotIdx + 1, 73856093) ^ Math.imul(fxIdx + 1, 19349663);
  for (let i = 0; i < id.length; i += 1) {
    h = (Math.imul(h ^ id.charCodeAt(i), 16777619)) | 0;
  }
  return h >>> 0;
}
