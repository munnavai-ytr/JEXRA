import type { SimpleStorageLike } from './safeMode';

export const ADVANCED_PREVIEW_STORAGE_KEY = 'jexra_advanced_preview_v1';

/**
 * Advanced preview controls (HUD stats, Loop, 0.5x speed, quality/look switcher,
 * and technical export details on success) default to OFF so Preview stays clean.
 */
export function readAdvancedPreviewEnabled(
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
    return store.getItem(ADVANCED_PREVIEW_STORAGE_KEY) === '1';
  } catch {
    return false;
  }
}

export function writeAdvancedPreviewEnabled(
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
    store.setItem(ADVANCED_PREVIEW_STORAGE_KEY, enabled ? '1' : '0');
    return true;
  } catch {
    return false;
  }
}
