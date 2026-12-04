'use client';

/**
 * BYOK Security Vault
 * Encrypts the user's Gemini API key with Web Crypto (AES-GCM, 256-bit)
 * using a non-extractable CryptoKey stored in IndexedDB.
 * Plaintext keys are never written to localStorage or sent to Supabase.
 */

import type { ExportedVideoRecord, ProjectRecord, SkillRecord } from './types';

const DB_NAME = 'jexra-secure-db';
const DB_VERSION = 4;
const KEYSTORE_NAME = 'crypto_keys';
const VAULT_NAME = 'encrypted_vault';
const CACHE_NAME = 'app_cache';
const IMAGES_NAME = 'uploaded_images';
const LOCAL_PROJECTS_NAME = 'local_projects';
const THUMBNAILS_NAME = 'project_thumbnails';
const EXPORTS_NAME = 'exports';
const SKILLS_NAME = 'skills';

const MASTER_KEY_ID = 'jexra-byok-master-key';
const GEMINI_KEY_ID = 'gemini-api-key';

interface StoredImageRecord {
  id: string;
  blob: Blob;
  name: string;
  mimeType: string;
  updatedAt: string;
}

export interface LocalProjectRecord extends ProjectRecord {
  synced: boolean;
  updatedAt: string;
  syncError?: string;
}

interface StoredThumbnailRecord {
  projectId: string;
  dataUrl: string;
  updatedAt: string;
}

export interface StoredExportRecord extends ExportedVideoRecord {
  blob: Blob;
}

interface EncryptedPayload {
  id: string;
  iv: Uint8Array;
  ciphertext: ArrayBuffer;
  updatedAt: string;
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
    };

    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error('Failed to open IndexedDB.'));
  });
}

function idbGet<T>(db: IDBDatabase, storeName: string, key: string): Promise<T | undefined> {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, 'readonly');
    const store = tx.objectStore(storeName);
    const req = store.get(key);
    req.onsuccess = () => resolve(req.result as T | undefined);
    req.onerror = () => reject(req.error);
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

async function getOrCreateMasterKey(db: IDBDatabase): Promise<CryptoKey> {
  if (!window.crypto?.subtle) {
    throw new Error('Web Crypto API is unavailable in this context (HTTPS required).');
  }

  const existing = await idbGet<{ id: string; key: CryptoKey }>(db, KEYSTORE_NAME, MASTER_KEY_ID);
  if (existing?.key) {
    return existing.key;
  }

  const key = await window.crypto.subtle.generateKey(
    { name: 'AES-GCM', length: 256 },
    false, // non-extractable
    ['encrypt', 'decrypt']
  );

  await idbPut(db, KEYSTORE_NAME, { id: MASTER_KEY_ID, key });
  return key;
}

export async function saveEncryptedApiKey(rawKey: string): Promise<void> {
  const trimmed = rawKey.trim();
  if (!trimmed) {
    throw new Error('API key cannot be empty.');
  }

  const db = await openVaultDB();
  try {
    const masterKey = await getOrCreateMasterKey(db);
    const iv = window.crypto.getRandomValues(new Uint8Array(12));
    const encoded = new TextEncoder().encode(trimmed);
    const ciphertext = await window.crypto.subtle.encrypt(
      { name: 'AES-GCM', iv },
      masterKey,
      encoded
    );

    const payload: EncryptedPayload = {
      id: GEMINI_KEY_ID,
      iv,
      ciphertext,
      updatedAt: new Date().toISOString(),
    };

    await idbPut(db, VAULT_NAME, payload);
  } finally {
    db.close();
  }
}

export async function loadEncryptedApiKey(): Promise<string | null> {
  if (typeof window === 'undefined' || !window.indexedDB || !window.crypto?.subtle) {
    return null;
  }

  const db = await openVaultDB();
  try {
    const payload = await idbGet<EncryptedPayload>(db, VAULT_NAME, GEMINI_KEY_ID);
    if (!payload) return null;

    const keyRecord = await idbGet<{ id: string; key: CryptoKey }>(db, KEYSTORE_NAME, MASTER_KEY_ID);
    if (!keyRecord?.key) return null;

    const iv = payload.iv instanceof Uint8Array ? payload.iv : new Uint8Array(payload.iv);
    const decrypted = await window.crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: iv as BufferSource },
      keyRecord.key,
      payload.ciphertext
    );

    return new TextDecoder().decode(decrypted);
  } catch {
    return null;
  } finally {
    db.close();
  }
}

export async function hasStoredApiKey(): Promise<{ exists: boolean; updatedAt: string | null }> {
  if (typeof window === 'undefined' || !window.indexedDB) {
    return { exists: false, updatedAt: null };
  }
  const db = await openVaultDB();
  try {
    const payload = await idbGet<EncryptedPayload>(db, VAULT_NAME, GEMINI_KEY_ID);
    return {
      exists: Boolean(payload?.ciphertext),
      updatedAt: payload?.updatedAt ?? null,
    };
  } catch {
    return { exists: false, updatedAt: null };
  } finally {
    db.close();
  }
}

export async function clearEncryptedApiKey(): Promise<void> {
  const db = await openVaultDB();
  try {
    await idbDelete(db, VAULT_NAME, GEMINI_KEY_ID);
  } finally {
    db.close();
  }
}

export async function saveCachedValue<T>(id: string, value: T): Promise<void> {
  if (typeof window === 'undefined' || !window.indexedDB) return;
  const db = await openVaultDB();
  try {
    await idbPut(db, CACHE_NAME, { id, value, updatedAt: new Date().toISOString() });
  } finally {
    db.close();
  }
}

export async function loadCachedValue<T>(id: string): Promise<T | null> {
  if (typeof window === 'undefined' || !window.indexedDB) return null;
  const db = await openVaultDB();
  try {
    const row = await idbGet<{ id: string; value: T }>(db, CACHE_NAME, id);
    return row?.value ?? null;
  } catch {
    return null;
  } finally {
    db.close();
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

export async function clearAppCache(options?: { clearApiKey?: boolean }): Promise<void> {
  if (typeof window === 'undefined') return;

  const db = await openVaultDB();
  try {
    await idbClear(db, CACHE_NAME);
    await idbClear(db, THUMBNAILS_NAME);
    if (options?.clearApiKey) {
      await idbClear(db, VAULT_NAME);
    }
  } finally {
    db.close();
  }

  if ('caches' in window) {
    const keys = await window.caches.keys();
    await Promise.all(keys.map((k) => window.caches.delete(k)));
  }
}

export async function saveUploadedImageBlob(
  imageId: string,
  blob: Blob,
  name: string
): Promise<void> {
  if (typeof window === 'undefined' || !window.indexedDB) return;
  const db = await openVaultDB();
  try {
    const record: StoredImageRecord = {
      id: imageId,
      blob,
      name,
      mimeType: blob.type || 'image/png',
      updatedAt: new Date().toISOString(),
    };
    await idbPut(db, IMAGES_NAME, record);
  } finally {
    db.close();
  }
}

export async function loadUploadedImageBlob(
  imageId: string
): Promise<{ blob: Blob; name: string; mimeType: string } | null> {
  if (typeof window === 'undefined' || !window.indexedDB || !imageId) return null;
  const db = await openVaultDB();
  try {
    const row = await idbGet<StoredImageRecord>(db, IMAGES_NAME, imageId);
    if (!row?.blob) return null;
    return {
      blob: row.blob,
      name: row.name,
      mimeType: row.mimeType,
    };
  } catch {
    return null;
  } finally {
    db.close();
  }
}

export async function deleteUploadedImageBlob(imageId: string): Promise<void> {
  if (typeof window === 'undefined' || !window.indexedDB || !imageId) return;
  const db = await openVaultDB();
  try {
    await idbDelete(db, IMAGES_NAME, imageId);
  } finally {
    db.close();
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

// ============================================================================
// Project Thumbnails Cache
// ============================================================================

export async function saveProjectThumbnail(projectId: string, dataUrl: string): Promise<void> {
  if (typeof window === 'undefined' || !window.indexedDB || !projectId || !dataUrl) return;
  const db = await openVaultDB();
  try {
    const row: StoredThumbnailRecord = {
      projectId,
      dataUrl,
      updatedAt: new Date().toISOString(),
    };
    await idbPut(db, THUMBNAILS_NAME, row);
  } finally {
    db.close();
  }
}

export async function loadProjectThumbnail(projectId: string): Promise<string | null> {
  if (typeof window === 'undefined' || !window.indexedDB || !projectId) return null;
  const db = await openVaultDB();
  try {
    const row = await idbGet<StoredThumbnailRecord>(db, THUMBNAILS_NAME, projectId);
    return row?.dataUrl ?? null;
  } catch {
    return null;
  } finally {
    db.close();
  }
}

export async function loadAllProjectThumbnails(): Promise<Record<string, string>> {
  if (typeof window === 'undefined' || !window.indexedDB) return {};
  const db = await openVaultDB();
  try {
    const all = await idbGetAll<StoredThumbnailRecord>(db, THUMBNAILS_NAME);
    const map: Record<string, string> = {};
    for (const row of all) {
      map[row.projectId] = row.dataUrl;
    }
    return map;
  } catch {
    return {};
  } finally {
    db.close();
  }
}

export async function deleteProjectThumbnail(projectId: string): Promise<void> {
  if (typeof window === 'undefined' || !window.indexedDB || !projectId) return;
  const db = await openVaultDB();
  try {
    await idbDelete(db, THUMBNAILS_NAME, projectId);
  } finally {
    db.close();
  }
}

// ============================================================================
// Exported Videos Store ("Exports")
// ============================================================================

export async function saveExportedVideo(record: StoredExportRecord): Promise<void> {
  if (typeof window === 'undefined' || !window.indexedDB) return;
  const db = await openVaultDB();
  try {
    await idbPut(db, EXPORTS_NAME, record);
  } finally {
    db.close();
  }
}

export async function loadExportsForProject(
  projectId: string
): Promise<ExportedVideoRecord[]> {
  if (typeof window === 'undefined' || !window.indexedDB || !projectId) return [];
  const db = await openVaultDB();
  try {
    const all = await idbGetAll<StoredExportRecord>(db, EXPORTS_NAME);
    return all
      .filter((item) => item.projectId === projectId)
      .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime())
      .map((item) => ({
        id: item.id,
        projectId: item.projectId,
        title: item.title,
        filename: item.filename,
        mimeType: item.mimeType,
        sizeBytes: item.sizeBytes,
        width: item.width,
        height: item.height,
        fps: item.fps,
        duration: item.duration,
        engine: item.engine,
        createdAt: item.createdAt,
      }));
  } catch {
    return [];
  } finally {
    db.close();
  }
}

export async function loadAllExports(): Promise<ExportedVideoRecord[]> {
  if (typeof window === 'undefined' || !window.indexedDB) return [];
  const db = await openVaultDB();
  try {
    const all = await idbGetAll<StoredExportRecord>(db, EXPORTS_NAME);
    return all
      .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime())
      .map((item) => ({
        id: item.id,
        projectId: item.projectId,
        title: item.title,
        filename: item.filename,
        mimeType: item.mimeType,
        sizeBytes: item.sizeBytes,
        width: item.width,
        height: item.height,
        fps: item.fps,
        duration: item.duration,
        engine: item.engine,
        createdAt: item.createdAt,
      }));
  } catch {
    return [];
  } finally {
    db.close();
  }
}

export async function loadExportedVideoBlob(exportId: string): Promise<StoredExportRecord | null> {
  if (typeof window === 'undefined' || !window.indexedDB || !exportId) return null;
  const db = await openVaultDB();
  try {
    const row = await idbGet<StoredExportRecord>(db, EXPORTS_NAME, exportId);
    return row ?? null;
  } catch {
    return null;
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
    const all = await idbGetAll<StoredExportRecord>(db, EXPORTS_NAME);
    for (const item of all) {
      if (item.projectId === oldId) {
        await idbPut(db, EXPORTS_NAME, { ...item, projectId: newId });
      }
    }
  } finally {
    db.close();
  }
}

export async function deleteExportedVideo(exportId: string): Promise<void> {
  if (typeof window === 'undefined' || !window.indexedDB || !exportId) return;
  const db = await openVaultDB();
  try {
    await idbDelete(db, EXPORTS_NAME, exportId);
  } finally {
    db.close();
  }
}

// ============================================================================
// Skills Store (Local-first + Sync Tombstones)
// ============================================================================

export async function loadLocalSkillsRaw(userId?: string | null): Promise<SkillRecord[]> {
  if (typeof window === 'undefined' || !window.indexedDB) return [];
  const db = await openVaultDB();
  try {
    const all = await idbGetAll<SkillRecord>(db, SKILLS_NAME);
    const filtered = userId
      ? all.filter((s) => !s.userId || s.userId === 'guest' || s.userId === userId)
      : all;
    return filtered.sort(
      (a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime()
    );
  } catch {
    return [];
  } finally {
    db.close();
  }
}

export async function saveLocalSkill(record: SkillRecord): Promise<void> {
  if (typeof window === 'undefined' || !window.indexedDB) return;
  const db = await openVaultDB();
  try {
    await idbPut(db, SKILLS_NAME, record);
  } finally {
    db.close();
  }
}

export async function saveLocalSkillsBulk(records: SkillRecord[]): Promise<void> {
  if (typeof window === 'undefined' || !window.indexedDB || records.length === 0) return;
  const db = await openVaultDB();
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(SKILLS_NAME, 'readwrite');
      const store = tx.objectStore(SKILLS_NAME);
      for (const rec of records) {
        store.put(rec);
      }
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error('Failed to save skills locally.'));
    });
  } finally {
    db.close();
  }
}

export async function deleteLocalSkillHard(skillId: string): Promise<void> {
  if (typeof window === 'undefined' || !window.indexedDB || !skillId) return;
  const db = await openVaultDB();
  try {
    await idbDelete(db, SKILLS_NAME, skillId);
  } finally {
    db.close();
  }
}


