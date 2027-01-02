import type { SimpleStorageLike } from './safeMode';

export const PREVIEW_SLEEP_STORAGE_KEY = 'jexra_preview_sleep_v1';

/**
 * Preview GPU sleep defaults to ON so affected GPUs release WebGL memory
 * while generating AI voice, choosing voices, or exporting.
 */
export function readPreviewSleepEnabled(storage?: SimpleStorageLike | null): boolean {
  const store =
    storage !== undefined
      ? storage
      : typeof window !== 'undefined'
        ? window.localStorage
        : null;
  if (!store) return true;
  try {
    return store.getItem(PREVIEW_SLEEP_STORAGE_KEY) !== '0';
  } catch {
    return true;
  }
}

export function writePreviewSleepEnabled(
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
    store.setItem(PREVIEW_SLEEP_STORAGE_KEY, enabled ? '1' : '0');
    return true;
  } catch {
    return false;
  }
}
