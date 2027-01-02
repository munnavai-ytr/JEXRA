import {
  applySafeGfxToDocument,
  readSafeGfxMode,
  writeSafeGfxMode,
  type SimpleStorageLike,
} from './safeMode';
import { writePreviewSleepEnabled } from './previewSleepPref';

export const PERF_MERGE_FLAG_KEY = 'jexra_perf_merge_v1';

export interface DocumentRootLike {
  classList: {
    toggle(token: string, force?: boolean): boolean | void;
  };
  dataset: Record<string, string | undefined>;
}

export interface PerformanceModeDeps {
  storage?: SimpleStorageLike | null;
  root?: DocumentRootLike | null;
  dispatch?: (eventName: string) => void;
}

export function applyPerformanceMode(
  enabled: boolean,
  deps: PerformanceModeDeps = {}
): void {
  const storage =
    deps.storage !== undefined
      ? deps.storage
      : typeof window !== 'undefined'
        ? window.localStorage
        : null;

  const root =
    deps.root !== undefined
      ? deps.root
      : typeof document !== 'undefined'
        ? document.documentElement
        : null;

  if (root) {
    root.classList.toggle('low-end-mode', enabled);
    if (deps.root !== undefined) {
      if (enabled) {
        root.dataset.gfx = 'safe';
      } else {
        delete root.dataset.gfx;
      }
    } else {
      applySafeGfxToDocument(enabled);
    }
  }

  writeSafeGfxMode(enabled, storage);
  writePreviewSleepEnabled(enabled, storage);

  const dispatch =
    deps.dispatch !== undefined
      ? deps.dispatch
      : typeof window !== 'undefined'
        ? (name: string) => {
            window.dispatchEvent(new Event(name));
          }
        : null;

  if (dispatch) {
    dispatch('jexra:safegfx');
    dispatch('jexra:previewsleep');
  }
}

/**
 * One-time migration from legacy Safe graphics mode to the single Performance mode flag.
 * Returns `true` if Performance mode should be turned ON, or `null` for no change.
 * Never forces Performance mode OFF.
 */
export function runPerformanceModeMigration(
  currentLowEndMode: boolean,
  storage?: SimpleStorageLike | null
): boolean | null {
  const store =
    storage !== undefined
      ? storage
      : typeof window !== 'undefined'
        ? window.localStorage
        : null;
  if (!store) return null;

  try {
    if (store.getItem(PERF_MERGE_FLAG_KEY) === '1') {
      return null;
    }
  } catch {
    return null;
  }

  const safeWasEnabled = readSafeGfxMode(store);

  try {
    store.setItem(PERF_MERGE_FLAG_KEY, '1');
  } catch {
    // Ignore storage write errors
  }

  if (safeWasEnabled && !currentLowEndMode) {
    return true;
  }

  return null;
}
