'use client';

import type { ProjectRecord } from './types';

const DB_NAME = 'jexra-secure-db';
const DB_VERSION = 7;
const KEYSTORE_NAME = 'crypto_keys';
const VAULT_NAME = 'encrypted_vault';
const CACHE_NAME = 'app_cache';
const IMAGES_NAME = 'uploaded_images';
const LOCAL_PROJECTS_NAME = 'local_projects';
const THUMBNAILS_NAME = 'project_thumbnails';
const EXPORTS_NAME = 'exports';
const SKILLS_NAME = 'skills';
const SKILL_SECTIONS_NAME = 'skill_sections';
const CHECKPOINTS_NAME = 'generation_checkpoints';
const MUSIC_IMAGE_CACHE_NAME = 'music_image_cache';

const MASTER_KEY_ID = 'jexra-byok-master-key';
const GEMINI_KEY_ID = 'gemini-api-key';

export interface LocalProjectRecord extends ProjectRecord {
  synced: boolean;
  updatedAt: string;
  syncError?: string;
}

function openVaultDB(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof window === 'undefined' || !window.indexedDB) {
      reject(new Error('IndexedDB is unavailable in this browser.'));
      return;
    }

    const request = window.indexedDB.open(DB_NAME, DB_VERSION);

    request.onupgradeneeded = () => {
      const db = request.result;
      const tx = request.transaction;

      if (!db.objectStoreNames.contains(KEYSTORE_NAME)) {
        db.createObjectStore(KEYSTORE_NAME, { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains(VAULT_NAME)) {
        db.createObjectStore(VAULT_NAME, { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains(CACHE_NAME)) {
        db.createObjectStore(CACHE_NAME, { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains(IMAGES_NAME)) {
        db.createObjectStore(IMAGES_NAME, { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains(LOCAL_PROJECTS_NAME)) {
        db.createObjectStore(LOCAL_PROJECTS_NAME, { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains(THUMBNAILS_NAME)) {
        db.createObjectStore(THUMBNAILS_NAME, { keyPath: 'projectId' });
      }
      if (!db.objectStoreNames.contains(EXPORTS_NAME)) {
        db.createObjectStore(EXPORTS_NAME, { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains(SKILLS_NAME)) {
        db.createObjectStore(SKILLS_NAME, { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains(SKILL_SECTIONS_NAME)) {
        const secStore = db.createObjectStore(SKILL_SECTIONS_NAME, { keyPath: 'key' });
        secStore.createIndex('by_skillId', 'skillId', { unique: false });
      } else if (tx) {
        const secStore = tx.objectStore(SKILL_SECTIONS_NAME);
        if (!secStore.indexNames.contains('by_skillId')) {
          secStore.createIndex('by_skillId', 'skillId', { unique: false });
        }
      }
      if (!db.objectStoreNames.contains(CHECKPOINTS_NAME)) {
        const cpStore = db.createObjectStore(CHECKPOINTS_NAME, { keyPath: 'jobId' });
        cpStore.createIndex('by_updatedAt', 'updatedAt', { unique: false });
      } else if (tx) {
        const cpStore = tx.objectStore(CHECKPOINTS_NAME);
        if (!cpStore.indexNames.contains('by_updatedAt')) {
          cpStore.createIndex('by_updatedAt', 'updatedAt', { unique: false });
        }
      }
      if (!db.objectStoreNames.contains(MUSIC_IMAGE_CACHE_NAME)) {
        const cacheStore = db.createObjectStore(MUSIC_IMAGE_CACHE_NAME, { keyPath: 'cacheKey' });
        cacheStore.createIndex('by_updatedAt', 'updatedAt', { unique: false });
      }
    };

    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error('Failed to open IndexedDB.'));
  });
}

function idbPut<T>(db: IDBDatabase, storeName: string, value: T): Promise<void> {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, 'readwrite');
    const store = tx.objectStore(storeName);
    const req = store.put(value);
    req.onsuccess = () => resolve();
    req.onerror = () => reject(req.error);
  });
}

function idbDelete(db: IDBDatabase, storeName: string, key: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, 'readwrite');
    const store = tx.objectStore(storeName);
    const req = store.delete(key);
    req.onsuccess = () => resolve();
    req.onerror = () => reject(req.error);
  });
}

function idbGetAll<T>(db: IDBDatabase, storeName: string): Promise<T[]> {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, 'readonly');
    const store = tx.objectStore(storeName);
    const req = store.getAll();
    req.onsuccess = () => resolve((req.result as T[]) ?? []);
    req.onerror = () => reject(req.error);
  });
}

function idbClear(db: IDBDatabase, storeName: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, 'readwrite');
    const store = tx.objectStore(storeName);
    const req = store.clear();
    req.onsuccess = () => resolve();
    req.onerror = () => reject(req.error);
  });
}

/**
 * Deletes any legacy encrypted Gemini API key and its wrapping AES-GCM master key
 * from IndexedDB (`jexra-secure-db`). Never throws.
 */
export async function purgeLegacyApiKey(): Promise<void> {
  if (typeof window === 'undefined' || !window.indexedDB) return;
  let db: IDBDatabase | null = null;
  try {
    db = await openVaultDB();
    if (db.objectStoreNames.contains(VAULT_NAME)) {
      await idbDelete(db, VAULT_NAME, GEMINI_KEY_ID).catch(() => undefined);
    }
    if (db.objectStoreNames.contains(KEYSTORE_NAME)) {
      await idbDelete(db, KEYSTORE_NAME, MASTER_KEY_ID).catch(() => undefined);
    }
  } catch {
    // Never throw during legacy key cleanup
  } finally {
    try {
      db?.close();
    } catch {
      // Ignore close error
    }
  }
}

export async function getStorageMetrics(): Promise<{
  usedBytes: number;
  quotaBytes: number;
  localStorageBytes: number;
}> {
  let localStorageBytes = 0;
  if (typeof window !== 'undefined' && window.localStorage) {
    for (let i = 0; i < window.localStorage.length; i++) {
      const k = window.localStorage.key(i) ?? '';
      const v = window.localStorage.getItem(k) ?? '';
      localStorageBytes += (k.length + v.length) * 2;
    }
  }

  if (typeof navigator !== 'undefined' && navigator.storage?.estimate) {
    try {
      const estimate = await navigator.storage.estimate();
      return {
        usedBytes: estimate.usage ?? localStorageBytes,
        quotaBytes: estimate.quota ?? 0,
        localStorageBytes,
      };
    } catch {
      // Fallback below
    }
  }

  return {
    usedBytes: localStorageBytes,
    quotaBytes: 0,
    localStorageBytes,
  };
}

export async function clearAppCache(): Promise<void> {
  if (typeof window === 'undefined') return;

  const db = await openVaultDB();
  try {
    if (db.objectStoreNames.contains(CACHE_NAME)) {
      await idbClear(db, CACHE_NAME);
    }
    if (db.objectStoreNames.contains(THUMBNAILS_NAME)) {
      await idbClear(db, THUMBNAILS_NAME);
    }
  } finally {
    db.close();
  }

  if ('caches' in window) {
    const keys = await window.caches.keys();
    await Promise.all(keys.map((k) => window.caches.delete(k)));
  }
}

// ============================================================================
// Local Projects Store (Offline / Sync Queue Backup)
// ============================================================================

export async function saveLocalProject(record: LocalProjectRecord): Promise<void> {
  if (typeof window === 'undefined' || !window.indexedDB) return;
  const db = await openVaultDB();
  try {
    await idbPut(db, LOCAL_PROJECTS_NAME, record);
  } finally {
    db.close();
  }
}

export async function loadLocalProjects(userId: string): Promise<LocalProjectRecord[]> {
  if (typeof window === 'undefined' || !window.indexedDB || !userId) return [];
  const db = await openVaultDB();
  try {
    const all = await idbGetAll<LocalProjectRecord>(db, LOCAL_PROJECTS_NAME);
    return all
      .filter((p) => p.user_id === userId)
      .sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime());
  } catch {
    return [];
  } finally {
    db.close();
  }
}

export async function deleteLocalProject(projectId: string): Promise<void> {
  if (typeof window === 'undefined' || !window.indexedDB || !projectId) return;
  const db = await openVaultDB();
  try {
    await idbDelete(db, LOCAL_PROJECTS_NAME, projectId);
  } finally {
    db.close();
  }
}

export async function deleteProjectThumbnail(projectId: string): Promise<void> {
  if (typeof window === 'undefined' || !window.indexedDB || !projectId) return;
  const db = await openVaultDB();
  try {
    if (db.objectStoreNames.contains(THUMBNAILS_NAME)) {
      await idbDelete(db, THUMBNAILS_NAME, projectId);
    }
  } finally {
    db.close();
  }
}

export async function migrateExportsProjectId(oldId: string, newId: string): Promise<void> {
  if (typeof window === 'undefined' || !window.indexedDB || !oldId || !newId || oldId === newId) {
    return;
  }
  const db = await openVaultDB();
  try {
    if (!db.objectStoreNames.contains(EXPORTS_NAME)) return;
    const all = await idbGetAll<{ id: string; projectId?: string }>(db, EXPORTS_NAME);
    for (const item of all) {
      if (item.projectId === oldId) {
        await idbPut(db, EXPORTS_NAME, { ...item, projectId: newId });
      }
    }
  } finally {
    db.close();
  }
}
