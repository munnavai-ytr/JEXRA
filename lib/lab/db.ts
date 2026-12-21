import { hashCharacterVisual, type CharacterDef } from '../shortkit/library/character';

export const LAB_DB_NAME = 'jexra-lab';
export const LAB_DB_VERSION = 1;
export const LAB_CHARS_STORE = 'characters';
export const LAB_THUMBS_STORE = 'thumbs';

interface ThumbRecord {
  key: string;
  blob: Blob;
  updatedAt: number;
}

const memChars = new Map<string, CharacterDef>();
const memThumbs = new Map<string, Blob>();

let dbPromise: Promise<IDBDatabase | null> | null = null;

function openLabDb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') {
    return Promise.resolve(null);
  }
  if (dbPromise) return dbPromise;

  dbPromise = new Promise((resolve) => {
    try {
      const req = indexedDB.open(LAB_DB_NAME, LAB_DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(LAB_CHARS_STORE)) {
          db.createObjectStore(LAB_CHARS_STORE, { keyPath: 'id' });
        }
        if (!db.objectStoreNames.contains(LAB_THUMBS_STORE)) {
          db.createObjectStore(LAB_THUMBS_STORE, { keyPath: 'key' });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
      req.onblocked = () => resolve(null);
    } catch {
      resolve(null);
    }
  });

  return dbPromise;
}

function idbReq<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('IndexedDB request failed'));
  });
}

export function thumbCacheKey(def: Pick<CharacterDef, 'id' | 'style' | 'face' | 'body'>): string {
  return `${def.id}:${hashCharacterVisual(def)}`;
}

export async function loadStoredCustomCharacters(): Promise<CharacterDef[]> {
  const db = await openLabDb();
  if (!db) return [...memChars.values()];
  try {
    const tx = db.transaction(LAB_CHARS_STORE, 'readonly');
    const all = await idbReq<CharacterDef[]>(tx.objectStore(LAB_CHARS_STORE).getAll());
    return Array.isArray(all) ? all : [];
  } catch {
    return [...memChars.values()];
  }
}

export async function saveStoredCustomCharacter(def: CharacterDef): Promise<void> {
  memChars.set(def.id, def);
  const db = await openLabDb();
  if (!db) return;
  try {
    const tx = db.transaction(LAB_CHARS_STORE, 'readwrite');
    await idbReq(tx.objectStore(LAB_CHARS_STORE).put(def));
  } catch {
    // keep in-memory fallback
  }
}

export async function deleteStoredCustomCharacter(id: string): Promise<void> {
  memChars.delete(id);
  const db = await openLabDb();
  if (!db) return;
  try {
    const tx = db.transaction([LAB_CHARS_STORE, LAB_THUMBS_STORE], 'readwrite');
    tx.objectStore(LAB_CHARS_STORE).delete(id);
    const thumbStore = tx.objectStore(LAB_THUMBS_STORE);
    const keys = await idbReq<IDBValidKey[]>(thumbStore.getAllKeys());
    const prefix = `${id}:`;
    for (const k of keys) {
      if (typeof k === 'string' && k.startsWith(prefix)) {
        thumbStore.delete(k);
        memThumbs.delete(k);
      }
    }
  } catch {
    // ignore storage errors
  }
}

export async function getCachedThumb(key: string): Promise<Blob | null> {
  const mem = memThumbs.get(key);
  if (mem) return mem;
  const db = await openLabDb();
  if (!db) return null;
  try {
    const tx = db.transaction(LAB_THUMBS_STORE, 'readonly');
    const rec = await idbReq<ThumbRecord | undefined>(tx.objectStore(LAB_THUMBS_STORE).get(key));
    if (rec?.blob) {
      memThumbs.set(key, rec.blob);
      return rec.blob;
    }
    return null;
  } catch {
    return null;
  }
}

export async function putCachedThumb(key: string, blob: Blob): Promise<void> {
  memThumbs.set(key, blob);
  const db = await openLabDb();
  if (!db) return;
  try {
    const tx = db.transaction(LAB_THUMBS_STORE, 'readwrite');
    const rec: ThumbRecord = { key, blob, updatedAt: Date.now() };
    await idbReq(tx.objectStore(LAB_THUMBS_STORE).put(rec));
  } catch {
    // ignore quota errors; memory cache still holds blob
  }
}
