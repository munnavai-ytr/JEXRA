import { hashCharacterVisual, type CharacterDef } from '../shortkit/library/character';
import type { AnimClipDef } from '../shortkit/library/animations/clip';
import type { PropDef } from '../shortkit/library/props/types';
import type { Palette, WorldDef } from '../shortkit/library/worlds/types';

export const LAB_DB_NAME = 'jexra-lab';
export const LAB_DB_VERSION = 6;
export const LAB_CHARS_STORE = 'characters';
export const LAB_THUMBS_STORE = 'thumbs';
export const LAB_ANIMS_STORE = 'animations';
export const LAB_ANIM_NOTES_STORE = 'animNotes';
export const LAB_NOTES_STORE = 'labNotes';
export const LAB_PROPS_STORE = 'props';
export const LAB_WORLDS_STORE = 'worlds';
export const LAB_PALETTES_STORE = 'palettes';

export const LAB_DB_STORES = [
  { name: LAB_CHARS_STORE, keyPath: 'id' },
  { name: LAB_THUMBS_STORE, keyPath: 'key' },
  { name: LAB_ANIMS_STORE, keyPath: 'id' },
  { name: LAB_ANIM_NOTES_STORE, keyPath: 'id' },
  { name: LAB_NOTES_STORE, keyPath: 'id' },
  { name: LAB_PROPS_STORE, keyPath: 'id' },
  { name: LAB_WORLDS_STORE, keyPath: 'id' },
  { name: LAB_PALETTES_STORE, keyPath: 'id' },
] as const;

interface ThumbRecord {
  key: string;
  blob: Blob;
  updatedAt: number;
}

export interface AnimNoteRecord {
  id: string;
  note: string;
  updatedAt: number;
}

const memChars = new Map<string, CharacterDef>();
const memThumbs = new Map<string, Blob>();
const memAnims = new Map<string, AnimClipDef>();
const memProps = new Map<string, PropDef>();
const memWorlds = new Map<string, WorldDef>();
const memPalettes = new Map<string, Palette>();
const memAnimNotes = new Map<string, AnimNoteRecord>();
const memLabNotes = new Map<string, AnimNoteRecord>();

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
        for (const store of LAB_DB_STORES) {
          if (!db.objectStoreNames.contains(store.name)) {
            db.createObjectStore(store.name, { keyPath: store.keyPath });
          }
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
  // v2 prefix invalidates E1 thumbnails that cropped tall hats before headroom fix
  return `v2:${def.id}:${hashCharacterVisual(def)}`;
}

export function propThumbCacheKey(def: Pick<PropDef, 'id' | 'parts' | 'height' | 'grip'>): string {
  const sig = JSON.stringify([def.height, def.grip, def.parts]);
  let h = 2166136261;
  for (let i = 0; i < sig.length; i++) {
    h ^= sig.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return `prop:v1:${def.id}:${(h >>> 0).toString(36)}`;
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
    const prefix = `v2:${id}:`;
    const legacyPrefix = `${id}:`;
    for (const k of keys) {
      if (typeof k === 'string' && (k.startsWith(prefix) || k.startsWith(legacyPrefix))) {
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

export async function loadStoredCustomAnims(): Promise<AnimClipDef[]> {
  const db = await openLabDb();
  if (!db) return [...memAnims.values()];
  try {
    const tx = db.transaction(LAB_ANIMS_STORE, 'readonly');
    const all = await idbReq<AnimClipDef[]>(tx.objectStore(LAB_ANIMS_STORE).getAll());
    return Array.isArray(all) ? all : [];
  } catch {
    return [...memAnims.values()];
  }
}

export async function saveStoredCustomAnim(def: AnimClipDef): Promise<void> {
  memAnims.set(def.id, def);
  const db = await openLabDb();
  if (!db) return;
  try {
    const tx = db.transaction(LAB_ANIMS_STORE, 'readwrite');
    await idbReq(tx.objectStore(LAB_ANIMS_STORE).put(def));
  } catch {
    // keep in-memory fallback
  }
}

export async function deleteStoredCustomAnim(id: string): Promise<void> {
  memAnims.delete(id);
  const db = await openLabDb();
  if (!db) return;
  try {
    const tx = db.transaction(LAB_ANIMS_STORE, 'readwrite');
    await idbReq(tx.objectStore(LAB_ANIMS_STORE).delete(id));
  } catch {
    // ignore storage errors
  }
}

export async function getAnimNote(id: string): Promise<string> {
  const mem = memAnimNotes.get(id);
  if (mem) return mem.note;
  const db = await openLabDb();
  if (!db) return '';
  try {
    const tx = db.transaction(LAB_ANIM_NOTES_STORE, 'readonly');
    const rec = await idbReq<AnimNoteRecord | undefined>(
      tx.objectStore(LAB_ANIM_NOTES_STORE).get(id)
    );
    if (rec) {
      memAnimNotes.set(id, rec);
      return rec.note;
    }
    return '';
  } catch {
    return '';
  }
}

export async function saveAnimNote(id: string, note: string): Promise<void> {
  const trimmed = note;
  const rec: AnimNoteRecord = { id, note: trimmed, updatedAt: Date.now() };
  if (trimmed.trim().length === 0) {
    memAnimNotes.delete(id);
  } else {
    memAnimNotes.set(id, rec);
  }
  const db = await openLabDb();
  if (!db) return;
  try {
    const tx = db.transaction(LAB_ANIM_NOTES_STORE, 'readwrite');
    if (trimmed.trim().length === 0) {
      await idbReq(tx.objectStore(LAB_ANIM_NOTES_STORE).delete(id));
    } else {
      await idbReq(tx.objectStore(LAB_ANIM_NOTES_STORE).put(rec));
    }
  } catch {
    // keep in-memory fallback
  }
}

export async function getAllAnimNotes(): Promise<AnimNoteRecord[]> {
  const db = await openLabDb();
  if (!db) {
    return [...memAnimNotes.values()].filter((r) => r.note.trim().length > 0);
  }
  try {
    const tx = db.transaction(LAB_ANIM_NOTES_STORE, 'readonly');
    const all = await idbReq<AnimNoteRecord[]>(tx.objectStore(LAB_ANIM_NOTES_STORE).getAll());
    if (!Array.isArray(all)) return [];
    return all
      .filter((r) => r && typeof r.id === 'string' && typeof r.note === 'string' && r.note.trim().length > 0)
      .sort((a, b) => a.id.localeCompare(b.id));
  } catch {
    return [...memAnimNotes.values()].filter((r) => r.note.trim().length > 0);
  }
}

export type LabNoteRecord = AnimNoteRecord;

export async function getLabNote(key: string): Promise<string> {
  const mem = memLabNotes.get(key);
  if (mem) return mem.note;
  const db = await openLabDb();
  if (!db) return '';
  try {
    const tx = db.transaction(LAB_NOTES_STORE, 'readonly');
    const rec = await idbReq<LabNoteRecord | undefined>(
      tx.objectStore(LAB_NOTES_STORE).get(key)
    );
    if (rec) {
      memLabNotes.set(key, rec);
      return rec.note;
    }
    return '';
  } catch {
    return '';
  }
}

export async function saveLabNote(key: string, note: string): Promise<void> {
  const rec: LabNoteRecord = { id: key, note, updatedAt: Date.now() };
  if (note.trim().length === 0) {
    memLabNotes.delete(key);
  } else {
    memLabNotes.set(key, rec);
  }
  const db = await openLabDb();
  if (!db) return;
  try {
    const tx = db.transaction(LAB_NOTES_STORE, 'readwrite');
    if (note.trim().length === 0) {
      await idbReq(tx.objectStore(LAB_NOTES_STORE).delete(key));
    } else {
      await idbReq(tx.objectStore(LAB_NOTES_STORE).put(rec));
    }
  } catch {
    // keep in-memory fallback
  }
}

export async function getAllLabNotes(prefix?: string): Promise<LabNoteRecord[]> {
  const match = (r: LabNoteRecord) =>
    r &&
    typeof r.id === 'string' &&
    typeof r.note === 'string' &&
    r.note.trim().length > 0 &&
    (!prefix || r.id.startsWith(prefix));
  const db = await openLabDb();
  if (!db) {
    return [...memLabNotes.values()].filter(match).sort((a, b) => a.id.localeCompare(b.id));
  }
  try {
    const tx = db.transaction(LAB_NOTES_STORE, 'readonly');
    const all = await idbReq<LabNoteRecord[]>(tx.objectStore(LAB_NOTES_STORE).getAll());
    if (!Array.isArray(all)) return [];
    return all.filter(match).sort((a, b) => a.id.localeCompare(b.id));
  } catch {
    return [...memLabNotes.values()].filter(match).sort((a, b) => a.id.localeCompare(b.id));
  }
}

export async function listUserProps(): Promise<PropDef[]> {
  const db = await openLabDb();
  if (!db) return [...memProps.values()];
  try {
    const tx = db.transaction(LAB_PROPS_STORE, 'readonly');
    const all = await idbReq<PropDef[]>(tx.objectStore(LAB_PROPS_STORE).getAll());
    return Array.isArray(all) ? all : [];
  } catch {
    return [...memProps.values()];
  }
}

export async function putUserProp(def: PropDef): Promise<void> {
  memProps.set(def.id, def);
  const db = await openLabDb();
  if (!db) return;
  try {
    const tx = db.transaction(LAB_PROPS_STORE, 'readwrite');
    await idbReq(tx.objectStore(LAB_PROPS_STORE).put(def));
  } catch {
    // keep in-memory fallback
  }
}

export async function deleteUserProp(id: string): Promise<void> {
  memProps.delete(id);
  const db = await openLabDb();
  if (!db) return;
  try {
    const tx = db.transaction([LAB_PROPS_STORE, LAB_THUMBS_STORE], 'readwrite');
    tx.objectStore(LAB_PROPS_STORE).delete(id);
    const thumbStore = tx.objectStore(LAB_THUMBS_STORE);
    const keys = await idbReq<IDBValidKey[]>(thumbStore.getAllKeys());
    const prefix = `prop:v1:${id}:`;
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

export async function listUserWorlds(): Promise<WorldDef[]> {
  const db = await openLabDb();
  if (!db) return [...memWorlds.values()];
  try {
    const tx = db.transaction(LAB_WORLDS_STORE, 'readonly');
    const all = await idbReq<WorldDef[]>(tx.objectStore(LAB_WORLDS_STORE).getAll());
    return Array.isArray(all) ? all : [];
  } catch {
    return [...memWorlds.values()];
  }
}

export async function putUserWorld(def: WorldDef): Promise<void> {
  memWorlds.set(def.id, def);
  const db = await openLabDb();
  if (!db) return;
  try {
    const tx = db.transaction(LAB_WORLDS_STORE, 'readwrite');
    await idbReq(tx.objectStore(LAB_WORLDS_STORE).put(def));
  } catch {
    // keep in-memory fallback
  }
}

export async function deleteUserWorld(id: string): Promise<void> {
  memWorlds.delete(id);
  const db = await openLabDb();
  if (!db) return;
  try {
    const tx = db.transaction(LAB_WORLDS_STORE, 'readwrite');
    await idbReq(tx.objectStore(LAB_WORLDS_STORE).delete(id));
  } catch {
    // ignore storage errors
  }
}

export async function listUserPalettes(): Promise<Palette[]> {
  const db = await openLabDb();
  if (!db) return [...memPalettes.values()];
  try {
    const tx = db.transaction(LAB_PALETTES_STORE, 'readonly');
    const all = await idbReq<Palette[]>(tx.objectStore(LAB_PALETTES_STORE).getAll());
    return Array.isArray(all) ? all : [];
  } catch {
    return [...memPalettes.values()];
  }
}

export async function putUserPalette(palette: Palette): Promise<void> {
  memPalettes.set(palette.id, palette);
  const db = await openLabDb();
  if (!db) return;
  try {
    const tx = db.transaction(LAB_PALETTES_STORE, 'readwrite');
    await idbReq(tx.objectStore(LAB_PALETTES_STORE).put(palette));
  } catch {
    // keep in-memory fallback
  }
}

export async function deleteUserPalette(id: string): Promise<void> {
  memPalettes.delete(id);
  const db = await openLabDb();
  if (!db) return;
  try {
    const tx = db.transaction(LAB_PALETTES_STORE, 'readwrite');
    await idbReq(tx.objectStore(LAB_PALETTES_STORE).delete(id));
  } catch {
    // ignore storage errors
  }
}

