export const UI_MOTION_STORAGE_KEY = 'jexra_ui_motion_v1';

export interface StorageLike {
  getItem: (key: string) => string | null;
  setItem: (key: string, value: string) => void;
}

function getDefaultStorage(): StorageLike | null {
  if (typeof window === 'undefined') return null;
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

export function readUiMotionEnabled(storage?: StorageLike | null): boolean {
  const s = storage === undefined ? getDefaultStorage() : storage;
  if (!s) return true;
  try {
    return s.getItem(UI_MOTION_STORAGE_KEY) !== '0';
  } catch {
    return true;
  }
}

export function writeUiMotionEnabled(
  enabled: boolean,
  storage?: StorageLike | null
): boolean {
  const s = storage === undefined ? getDefaultStorage() : storage;
  if (!s) return false;
  try {
    s.setItem(UI_MOTION_STORAGE_KEY, enabled ? '1' : '0');
    return true;
  } catch {
    return false;
  }
}

export function applyUiMotionToDocument(enabled: boolean): void {
  if (typeof document === 'undefined') return;
  const root = document.documentElement;
  if (enabled) {
    delete root.dataset.motion;
  } else {
    root.dataset.motion = 'off';
  }
}

export function isUiMotionActive(): boolean {
  if (typeof window === 'undefined' || typeof document === 'undefined') {
    return true;
  }
  if (document.documentElement.dataset.motion === 'off') {
    return false;
  }
  try {
    if (
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches
    ) {
      return false;
    }
  } catch {
    // Ignore media query errors
  }
  return true;
}
