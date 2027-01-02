import type { SimpleStorageLike } from './safeMode';

export const TIMELINE_THUMBS_STORAGE_KEY = 'jexra_timeline_thumbs_v1';

/**
 * Timeline thumbnails default to ON so the editor Video track shows real
 * captured frames from the preview player. Users can turn this off in Settings
 * if opening the editor feels slow on older phones.
 */
export function readTimelineThumbsEnabled(
  storage?: SimpleStorageLike | null
): boolean {
  const store =
    storage !== undefined
      ? storage
      : typeof window !== 'undefined'
        ? window.localStorage
        : null;
  if (!store) return true;
  try {
    return store.getItem(TIMELINE_THUMBS_STORAGE_KEY) !== '0';
  } catch {
    return true;
  }
}

export function writeTimelineThumbsEnabled(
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
    store.setItem(TIMELINE_THUMBS_STORAGE_KEY, enabled ? '1' : '0');
    return true;
  } catch {
    return false;
  }
}
