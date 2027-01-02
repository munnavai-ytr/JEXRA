export const SAFE_GFX_STORAGE_KEY = 'jexra_safe_gfx_v1';

export interface SimpleStorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem?(key: string): void;
}

export function readSafeGfxMode(storage?: SimpleStorageLike | null): boolean {
  const store =
    storage !== undefined
      ? storage
      : typeof window !== 'undefined'
        ? window.localStorage
        : null;
  if (!store) return false;
  try {
    return store.getItem(SAFE_GFX_STORAGE_KEY) === '1';
  } catch {
    return false;
  }
}

export function writeSafeGfxMode(
  enabled: boolean,
  storage?: SimpleStorageLike | null
): boolean {
  const store =
    storage !== undefined
      ? storage
      : typeof window !== 'undefined'
        ? window.localStorage
        : null;
  if (!store) return false;
  try {
    if (enabled) {
      store.setItem(SAFE_GFX_STORAGE_KEY, '1');
    } else if (typeof store.removeItem === 'function') {
      store.removeItem(SAFE_GFX_STORAGE_KEY);
    } else {
      store.setItem(SAFE_GFX_STORAGE_KEY, '0');
    }
    return true;
  } catch {
    return false;
  }
}

export function applySafeGfxToDocument(enabled: boolean): void {
  if (typeof document === 'undefined') return;
  if (enabled) {
    document.documentElement.dataset.gfx = 'safe';
  } else {
    delete document.documentElement.dataset.gfx;
  }
}

export function isSafeGfxActive(): boolean {
  if (typeof document === 'undefined') return false;
  return document.documentElement.dataset.gfx === 'safe';
}

export function formatElapsedSec(seconds: number): string {
  const safe = Number.isFinite(seconds) ? Math.max(0, Math.floor(seconds)) : 0;
  return `${safe} s`;
}

const DISCRETE_STEPS = [8, 20, 34, 48, 62, 74, 85, 92, 96] as const;

export function computeDiscreteProgressPct(elapsedSec: number, expectedSec = 18): number {
  const safeElapsed = Number.isFinite(elapsedSec) ? Math.max(0, elapsedSec) : 0;
  const safeExpected = Number.isFinite(expectedSec) && expectedSec > 1 ? expectedSec : 18;
  const ratio = Math.min(0.99, safeElapsed / safeExpected);
  const idx = Math.min(
    DISCRETE_STEPS.length - 1,
    Math.floor(ratio * DISCRETE_STEPS.length)
  );
  return DISCRETE_STEPS[idx];
}

export function quantizePercentStep(pct: number, stepSize = 5): number {
  const safe = Number.isFinite(pct) ? Math.max(0, Math.min(100, pct)) : 0;
  if (safe >= 100) return 100;
  if (safe <= 0) return 0;
  const step = Math.max(1, stepSize);
  return Math.min(99, Math.floor(safe / step) * step);
}
