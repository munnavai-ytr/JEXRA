'use client';

import type { StyleCard } from './styles';

export const STYLES_DB_NAME = 'jexra-styles-db';
export const STYLES_DB_VERSION = 1;
const STORE_STYLES = 'styles';

function openStylesDb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') {
    return Promise.resolve(null);
  }
  return new Promise((resolve) => {
    try {
      const req = indexedDB.open(STYLES_DB_NAME, STYLES_DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE_STYLES)) {
          db.createObjectStore(STORE_STYLES, { keyPath: 'id' });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

export function sortStylesNewestFirst(styles: StyleCard[]): StyleCard[] {
  return [...styles].sort((a, b) => {
    const tA = new Date(a.updatedAt || a.importedAt || 0).getTime();
    const tB = new Date(b.updatedAt || b.importedAt || 0).getTime();
    return tB - tA;
  });
}

export async function loadLocalStyles(): Promise<StyleCard[]> {
  const db = await openStylesDb();
  if (!db) return [];

  return new Promise<StyleCard[]>((resolve) => {
    try {
      const tx = db.transaction(STORE_STYLES, 'readonly');
      const store = tx.objectStore(STORE_STYLES);
      const req = store.getAll();
      req.onsuccess = () => {
        const rows = Array.isArray(req.result) ? (req.result as StyleCard[]) : [];
        resolve(
          sortStylesNewestFirst(
            rows.filter(
              (r) =>
                r &&
                typeof r === 'object' &&
                r.schemaVersion === 1 &&
                typeof r.id === 'string' &&
                typeof r.name === 'string' &&
                typeof r.description === 'string' &&
                typeof r.look === 'string'
            )
          )
        );
      };
      req.onerror = () => resolve([]);
    } catch {
      resolve([]);
    }
  });
}

export async function getLocalStyleById(id: string): Promise<StyleCard | null> {
  const clean = id.trim();
  if (!clean) return null;
  const db = await openStylesDb();
  if (!db) return null;

  return new Promise<StyleCard | null>((resolve) => {
    try {
      const tx = db.transaction(STORE_STYLES, 'readonly');
      const req = tx.objectStore(STORE_STYLES).get(clean);
      req.onsuccess = () => {
        const row = req.result as StyleCard | undefined;
        resolve(row && typeof row === 'object' ? row : null);
      };
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

export async function saveLocalStyle(style: StyleCard): Promise<StyleCard> {
  const now = new Date().toISOString();
  const record: StyleCard = {
    ...style,
    importedAt: style.importedAt || now,
    updatedAt: now,
  };

  const db = await openStylesDb();
  if (!db) return record;

  return new Promise<StyleCard>((resolve, reject) => {
    try {
      const tx = db.transaction(STORE_STYLES, 'readwrite');
      const req = tx.objectStore(STORE_STYLES).put(record);
      req.onsuccess = () => resolve(record);
      req.onerror = () => reject(req.error || new Error('Failed to save style.'));
    } catch (err) {
      reject(err instanceof Error ? err : new Error('Failed to save style.'));
    }
  });
}

export async function deleteLocalStyle(id: string): Promise<void> {
  const clean = id.trim();
  if (!clean) return;
  const db = await openStylesDb();
  if (!db) return;

  return new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(STORE_STYLES, 'readwrite');
      const req = tx.objectStore(STORE_STYLES).delete(clean);
      req.onsuccess = () => resolve();
      req.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}
