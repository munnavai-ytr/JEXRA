import { BUILTIN_PACK_IDS } from './builtinPacks';
import {
  MAX_CUSTOM_PACKS,
  MAX_PACKS_STORAGE_BYTES,
  StoredPackSchema,
  type StoredPack,
} from './types';

export const PACKS_STORAGE_KEY = 'jexra.packs.v1';
export const PACKS_LAST_USED_KEY = 'jexra.packs.lastUsed';

export interface PacksStorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem?(key: string): void;
}

export interface SaveUserPacksResult {
  ok: boolean;
  bytes: number;
  error?: string;
}

function getDefaultStorage(): PacksStorageLike | null {
  if (typeof window === 'undefined') return null;
  try {
    return window.localStorage ?? null;
  } catch {
    return null;
  }
}

function utf8ByteLength(str: string): number {
  return new TextEncoder().encode(str).byteLength;
}

export function loadUserPacks(storage?: PacksStorageLike | null): StoredPack[] {
  const store = storage !== undefined ? storage : getDefaultStorage();
  if (!store) return [];

  let raw: string | null = null;
  try {
    raw = store.getItem(PACKS_STORAGE_KEY);
  } catch {
    return [];
  }
  if (!raw) return [];

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return [];
  }

  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return [];
  }
  const obj = parsed as Record<string, unknown>;
  if (obj.v !== 1 || !Array.isArray(obj.packs)) {
    return [];
  }

  const out: StoredPack[] = [];
  const seenIds = new Set<string>(BUILTIN_PACK_IDS);

  for (const entry of obj.packs) {
    if (out.length >= MAX_CUSTOM_PACKS) break;
    const result = StoredPackSchema.safeParse(entry);
    if (!result.success) continue;
    const item = result.data;
    if (item.origin === 'builtin') continue;
    if (seenIds.has(item.pack.id)) continue;
    seenIds.add(item.pack.id);
    out.push(item);
  }

  return out;
}

export function saveUserPacks(
  packs: readonly StoredPack[],
  storage?: PacksStorageLike | null
): SaveUserPacksResult {
  const store = storage !== undefined ? storage : getDefaultStorage();
  const userOnly = packs
    .filter((item) => item.origin !== 'builtin' && !BUILTIN_PACK_IDS.has(item.pack.id))
    .slice(0, MAX_CUSTOM_PACKS);

  const payload = JSON.stringify({ v: 1, packs: userOnly });
  const bytes = utf8ByteLength(payload);

  if (bytes > MAX_PACKS_STORAGE_BYTES) {
    return {
      ok: false,
      bytes,
      error: `Video types storage exceeds the 400 KB limit (${Math.ceil(bytes / 1024)} KB).`,
    };
  }

  if (!store) {
    return { ok: false, bytes, error: 'Local storage is unavailable on this device.' };
  }

  try {
    store.setItem(PACKS_STORAGE_KEY, payload);
    return { ok: true, bytes };
  } catch {
    return {
      ok: false,
      bytes,
      error: 'Could not save video types on this device (storage full or blocked).',
    };
  }
}

export function loadLastUsedPackId(storage?: PacksStorageLike | null): string | null {
  const store = storage !== undefined ? storage : getDefaultStorage();
  if (!store) return null;
  try {
    const val = store.getItem(PACKS_LAST_USED_KEY);
    return typeof val === 'string' && val.trim() ? val.trim() : null;
  } catch {
    return null;
  }
}

export function saveLastUsedPackId(
  id: string | null,
  storage?: PacksStorageLike | null
): void {
  const store = storage !== undefined ? storage : getDefaultStorage();
  if (!store) return;
  try {
    if (!id) {
      store.removeItem?.(PACKS_LAST_USED_KEY);
    } else {
      store.setItem(PACKS_LAST_USED_KEY, id);
    }
  } catch {
    // Ignore storage errors
  }
}
