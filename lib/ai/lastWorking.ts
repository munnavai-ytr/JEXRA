export const LAST_WORKING_STORAGE_KEY = 'jexra_ai_last_working_v1';

let memoryMap: Record<string, string> = {};

function getStorage(): Storage | null {
  if (typeof window === 'undefined') return null;
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

function loadMap(): Record<string, string> {
  const storage = getStorage();
  if (!storage) return memoryMap;
  try {
    const raw = storage.getItem(LAST_WORKING_STORAGE_KEY);
    if (!raw) return memoryMap;
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    const clean: Record<string, string> = {};
    for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
      if (typeof k === 'string' && typeof v === 'string' && v.trim()) {
        clean[k] = v.trim();
      }
    }
    memoryMap = clean;
    return clean;
  } catch {
    return memoryMap;
  }
}

function saveMap(map: Record<string, string>): void {
  memoryMap = { ...map };
  const storage = getStorage();
  if (!storage) return;
  try {
    storage.setItem(LAST_WORKING_STORAGE_KEY, JSON.stringify(memoryMap));
  } catch {
    // Ignore storage quota or private-mode errors
  }
}

export function recordLastWorkingModel(keyId: string, modelId: string): void {
  const k = keyId.trim();
  const m = modelId.trim();
  if (!k || !m) return;
  const current = loadMap();
  if (current[k] === m) return;
  saveMap({ ...current, [k]: m });
}

export function getLastWorkingModel(keyId: string | null | undefined): string | null {
  if (!keyId) return null;
  const current = loadMap();
  return current[keyId.trim()] ?? null;
}

export function clearLastWorkingModel(keyId?: string): void {
  if (!keyId) {
    memoryMap = {};
    const storage = getStorage();
    if (!storage) return;
    try {
      storage.removeItem(LAST_WORKING_STORAGE_KEY);
    } catch {
      // Ignore storage errors
    }
    return;
  }
  const current = { ...loadMap() };
  delete current[keyId.trim()];
  saveMap(current);
}
