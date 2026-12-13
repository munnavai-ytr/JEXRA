'use client';

/**
 * BYOK Security Vault
 * Encrypts the user's Gemini API key with Web Crypto (AES-GCM, 256-bit)
 * using a non-extractable CryptoKey stored in IndexedDB.
 * Plaintext keys are never written to localStorage or sent to Supabase.
 */

import type {
  ExportedVideoRecord,
  ProjectRecord,
  SkillRecord,
  SkillSectionRecord,
} from './types';
import { parseSkillTextSync } from './skillChunker';
import { formatSkillBytes, normalizeSkillRecord } from './skills';

import type {
  CheckpointPersistenceAdapter,
  GenerationCheckpoint,
} from './codeVideo/checkpoint';
import {
  GenerationCheckpointSchema,
  sanitizeCheckpointForPersistence,
} from './codeVideo/checkpoint';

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

interface StoredImageRecord {
  id: string;
  blob: Blob;
  name: string;
  mimeType: string;
  updatedAt: string;
}

export interface CachedMusicImageRecord {
  cacheKey: string;
  blob: Blob;
  mimeType: string;
  ratio: string;
  modelUsed: string;
  promptHash: string;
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

    request.onupgradeneeded = (event) => {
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

      // Safely migrate legacy Skill records (with polishingPrompt) when upgrading < 5
      if (event.oldVersion > 0 && event.oldVersion < 5 && tx && db.objectStoreNames.contains(SKILLS_NAME)) {
        const skillsStore = tx.objectStore(SKILLS_NAME);
        const secStore = tx.objectStore(SKILL_SECTIONS_NAME);
        const cursorReq = skillsStore.openCursor();

        cursorReq.onsuccess = () => {
          const cursor = cursorReq.result;
          if (!cursor) return;
          const raw = cursor.value as Record<string, unknown>;

          if (raw && raw.deleted === true) {
            cursor.delete();
            cursor.continue();
            return;
          }

          if (
            raw &&
            typeof raw.polishingPrompt === 'string' &&
            typeof raw.sectionCount !== 'number'
          ) {
            const skillId = String(raw.id || '');
            const promptText = raw.polishingPrompt.trim();
            if (!skillId || !promptText) {
              cursor.delete();
              cursor.continue();
              return;
            }

            const parsed = parseSkillTextSync(skillId, [
              { name: 'migrated-skill.md', text: promptText },
            ]);
            for (const sec of parsed.sections) {
              secStore.put(sec);
            }

            const migrated: SkillRecord = normalizeSkillRecord({
              id: skillId,
              name: typeof raw.name === 'string' ? raw.name : 'Migrated Skill',
              fileNames: parsed.fileNames,
              totalBytes: parsed.totalBytes,
              totalChars: parsed.totalChars,
              sectionCount: parsed.sections.length,
              outline: parsed.outline,
              keywordIndex: parsed.keywordIndex,
              contentHash: parsed.contentHash,
              createdAt:
                typeof raw.createdAt === 'string' ? raw.createdAt : new Date().toISOString(),
              updatedAt:
                typeof raw.updatedAt === 'string' ? raw.updatedAt : new Date().toISOString(),
            });
            cursor.update(migrated);
          }

          cursor.continue();
        };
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
// Local-Only Skills Store (Metadata + Batched Section Chunks)
// ============================================================================

export interface StorageRoomCheckResult {
  ok: boolean;
  estimatedNeededBytes: number;
  availableBytes: number | null;
  message?: string;
}

export async function checkStorageRoomForBytes(
  rawBytes: number
): Promise<StorageRoomCheckResult> {
  const estimatedNeededBytes = Math.max(
    16 * 1024,
    Math.ceil(Math.max(0, rawBytes) * 1.45) + 64 * 1024
  );

  if (typeof navigator === 'undefined' || !navigator.storage?.estimate) {
    return {
      ok: true,
      estimatedNeededBytes,
      availableBytes: null,
    };
  }

  try {
    const est = await navigator.storage.estimate();
    const quota = typeof est.quota === 'number' ? est.quota : 0;
    const usage = typeof est.usage === 'number' ? est.usage : 0;

    if (quota > 0) {
      const availableBytes = Math.max(0, quota - usage);
      if (availableBytes < estimatedNeededBytes) {
        return {
          ok: false,
          estimatedNeededBytes,
          availableBytes,
          message: `Not enough storage space on this device (need about ${formatSkillBytes(
            estimatedNeededBytes
          )}, only ${formatSkillBytes(availableBytes)} free). Remove old exports or Skills and try again.`,
        };
      }
      return {
        ok: true,
        estimatedNeededBytes,
        availableBytes,
      };
    }
  } catch {
    // Allow save when browser cannot estimate storage
  }

  return {
    ok: true,
    estimatedNeededBytes,
    availableBytes: null,
  };
}

export async function loadLocalSkills(): Promise<SkillRecord[]> {
  if (typeof window === 'undefined' || !window.indexedDB) return [];
  const db = await openVaultDB();
  try {
    const all = await idbGetAll<SkillRecord & { polishingPrompt?: string }>(db, SKILLS_NAME);
    const active: SkillRecord[] = [];
    for (const row of all) {
      if (!row || row.deleted) continue;
      if (typeof row.sectionCount === 'number') {
        active.push(normalizeSkillRecord(row));
      } else if (typeof row.polishingPrompt === 'string' && row.polishingPrompt.trim()) {
        // Fallback normalize if a legacy row survived without migration
        const parsed = parseSkillTextSync(row.id, [
          { name: 'migrated-skill.md', text: row.polishingPrompt },
        ]);
        await saveSkillSectionsBatch(parsed.sections);
        const migrated = normalizeSkillRecord({
          id: row.id,
          name: row.name,
          fileNames: parsed.fileNames,
          totalBytes: parsed.totalBytes,
          totalChars: parsed.totalChars,
          sectionCount: parsed.sections.length,
          outline: parsed.outline,
          keywordIndex: parsed.keywordIndex,
          contentHash: parsed.contentHash,
          createdAt: row.createdAt,
          updatedAt: row.updatedAt,
        });
        await idbPut(db, SKILLS_NAME, migrated);
        active.push(migrated);
      }
    }
    return active.sort(
      (a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime()
    );
  } catch {
    return [];
  } finally {
    db.close();
  }
}

export async function loadLocalSkillMeta(skillId: string): Promise<SkillRecord | null> {
  if (typeof window === 'undefined' || !window.indexedDB || !skillId) return null;
  const db = await openVaultDB();
  try {
    const row = await idbGet<SkillRecord>(db, SKILLS_NAME, skillId);
    if (!row || row.deleted) return null;
    return normalizeSkillRecord(row);
  } catch {
    return null;
  } finally {
    db.close();
  }
}

export async function saveLocalSkillMeta(record: SkillRecord): Promise<void> {
  if (typeof window === 'undefined' || !window.indexedDB) return;
  const db = await openVaultDB();
  try {
    await idbPut(db, SKILLS_NAME, normalizeSkillRecord(record));
  } finally {
    db.close();
  }
}

export async function saveSkillSectionsBatch(
  sections: SkillSectionRecord[]
): Promise<void> {
  if (typeof window === 'undefined' || !window.indexedDB || sections.length === 0) return;
  const db = await openVaultDB();
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(SKILL_SECTIONS_NAME, 'readwrite');
      const store = tx.objectStore(SKILL_SECTIONS_NAME);
      for (const sec of sections) {
        store.put(sec);
      }
      tx.oncomplete = () => resolve();
      tx.onerror = () =>
        reject(tx.error ?? new Error('Failed to write Skill sections to local storage.'));
    });
  } finally {
    db.close();
  }
}

export async function loadSkillSections(
  skillId: string,
  sectionIds?: string[]
): Promise<SkillSectionRecord[]> {
  if (typeof window === 'undefined' || !window.indexedDB || !skillId) return [];
  const filterSet = sectionIds && sectionIds.length > 0 ? new Set(sectionIds) : null;
  const db = await openVaultDB();
  try {
    const results = await new Promise<SkillSectionRecord[]>((resolve, reject) => {
      const tx = db.transaction(SKILL_SECTIONS_NAME, 'readonly');
      const store = tx.objectStore(SKILL_SECTIONS_NAME);
      const index = store.index('by_skillId');
      const req = index.openCursor(IDBKeyRange.only(skillId));
      const matched: SkillSectionRecord[] = [];

      req.onsuccess = () => {
        const cursor = req.result;
        if (!cursor) {
          resolve(matched);
          return;
        }
        const rec = cursor.value as SkillSectionRecord;
        if (!filterSet || filterSet.has(rec.sectionId)) {
          matched.push(rec);
        }
        cursor.continue();
      };
      req.onerror = () => reject(req.error ?? new Error('Failed to load Skill sections.'));
    });
    return results.sort((a, b) => a.index - b.index);
  } catch {
    return [];
  } finally {
    db.close();
  }
}

export async function deleteSkillSectionsByPredicate(
  skillId: string,
  shouldDelete: (key: string) => boolean
): Promise<void> {
  if (typeof window === 'undefined' || !window.indexedDB || !skillId) return;
  const db = await openVaultDB();
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(SKILL_SECTIONS_NAME, 'readwrite');
      const store = tx.objectStore(SKILL_SECTIONS_NAME);
      const index = store.index('by_skillId');
      const req = index.openCursor(IDBKeyRange.only(skillId));

      req.onsuccess = () => {
        const cursor = req.result;
        if (!cursor) return;
        const key = String(cursor.primaryKey || '');
        if (shouldDelete(key)) {
          cursor.delete();
        }
        cursor.continue();
      };
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error('Failed to delete Skill sections.'));
    });
  } finally {
    db.close();
  }
}

export async function renameLocalSkill(
  skillId: string,
  newName: string
): Promise<SkillRecord | null> {
  if (typeof window === 'undefined' || !window.indexedDB || !skillId) return null;
  const trimmed = newName.trim().slice(0, 100);
  if (!trimmed) return null;

  const db = await openVaultDB();
  try {
    const existing = await idbGet<SkillRecord>(db, SKILLS_NAME, skillId);
    if (!existing) return null;
    const updated = normalizeSkillRecord({
      ...existing,
      name: trimmed,
      updatedAt: new Date().toISOString(),
    });
    await idbPut(db, SKILLS_NAME, updated);
    return updated;
  } finally {
    db.close();
  }
}

export async function deleteSkillAndSections(skillId: string): Promise<void> {
  if (typeof window === 'undefined' || !window.indexedDB || !skillId) return;
  const db = await openVaultDB();
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction([SKILLS_NAME, SKILL_SECTIONS_NAME], 'readwrite');
      const skillsStore = tx.objectStore(SKILLS_NAME);
      const secStore = tx.objectStore(SKILL_SECTIONS_NAME);

      skillsStore.delete(skillId);

      const index = secStore.index('by_skillId');
      const cursorReq = index.openCursor(IDBKeyRange.only(skillId));
      cursorReq.onsuccess = () => {
        const cursor = cursorReq.result;
        if (!cursor) return;
        cursor.delete();
        cursor.continue();
      };

      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error('Failed to delete Skill.'));
    });
  } finally {
    db.close();
  }
}

// ============================================================================
// Resumable Generation Checkpoints Store
// ============================================================================

const MAX_STORED_CHECKPOINTS = 10;

export async function pruneOldGenerationCheckpoints(
  maxKeep: number = MAX_STORED_CHECKPOINTS
): Promise<void> {
  if (typeof window === 'undefined' || !window.indexedDB) return;
  const db = await openVaultDB();
  try {
    const all = await idbGetAll<GenerationCheckpoint>(db, CHECKPOINTS_NAME);
    if (all.length <= maxKeep) return;
    const sorted = [...all].sort(
      (a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime()
    );
    const toRemove = sorted.slice(maxKeep);
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(CHECKPOINTS_NAME, 'readwrite');
      const store = tx.objectStore(CHECKPOINTS_NAME);
      for (const item of toRemove) {
        if (item?.jobId) store.delete(item.jobId);
      }
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error('Failed to prune checkpoints.'));
    });
  } catch {
    // Non-fatal cleanup error
  } finally {
    db.close();
  }
}

export async function saveGenerationCheckpoint(
  checkpoint: GenerationCheckpoint
): Promise<void> {
  if (typeof window === 'undefined' || !window.indexedDB) return;
  const sanitized = sanitizeCheckpointForPersistence(checkpoint);
  const db = await openVaultDB();
  try {
    await idbPut(db, CHECKPOINTS_NAME, sanitized);
  } finally {
    db.close();
  }
  void pruneOldGenerationCheckpoints(MAX_STORED_CHECKPOINTS);
}

export async function loadGenerationCheckpoint(
  jobId: string
): Promise<GenerationCheckpoint | null> {
  if (typeof window === 'undefined' || !window.indexedDB || !jobId) return null;
  const db = await openVaultDB();
  try {
    const raw = await idbGet<unknown>(db, CHECKPOINTS_NAME, jobId);
    if (!raw) return null;
    const parsed = GenerationCheckpointSchema.safeParse(raw);
    return parsed.success ? (parsed.data as GenerationCheckpoint) : null;
  } catch {
    return null;
  } finally {
    db.close();
  }
}

export async function loadLatestGenerationCheckpoint(): Promise<GenerationCheckpoint | null> {
  if (typeof window === 'undefined' || !window.indexedDB) return null;
  const db = await openVaultDB();
  try {
    const all = await idbGetAll<unknown>(db, CHECKPOINTS_NAME);
    let latest: GenerationCheckpoint | null = null;
    for (const row of all) {
      const parsed = GenerationCheckpointSchema.safeParse(row);
      if (!parsed.success) continue;
      const cp = parsed.data as GenerationCheckpoint;
      if (!latest || cp.updatedAt.localeCompare(latest.updatedAt) > 0) {
        latest = cp;
      }
    }
    return latest;
  } catch {
    return null;
  } finally {
    db.close();
  }
}

export async function deleteGenerationCheckpoint(jobId: string): Promise<void> {
  if (typeof window === 'undefined' || !window.indexedDB || !jobId) return;
  const db = await openVaultDB();
  try {
    await idbDelete(db, CHECKPOINTS_NAME, jobId);
  } finally {
    db.close();
  }
}

export function createIndexedDbCheckpointStore(): CheckpointPersistenceAdapter {
  return {
    save: saveGenerationCheckpoint,
    load: loadGenerationCheckpoint,
    loadLatest: loadLatestGenerationCheckpoint,
    remove: deleteGenerationCheckpoint,
  };
}

// ============================================================================
// Music Video AI Image Cache Store (keyed by hash of prompt + ratio)
// ============================================================================

const MAX_CACHED_MUSIC_IMAGES = 160;

export async function saveCachedMusicImage(record: CachedMusicImageRecord): Promise<void> {
  if (typeof window === 'undefined' || !window.indexedDB || !record.cacheKey) return;
  const db = await openVaultDB();
  try {
    await idbPut(db, MUSIC_IMAGE_CACHE_NAME, record);
    const all = await idbGetAll<CachedMusicImageRecord>(db, MUSIC_IMAGE_CACHE_NAME);
    if (all.length > MAX_CACHED_MUSIC_IMAGES) {
      const sorted = [...all].sort((a, b) => a.updatedAt.localeCompare(b.updatedAt));
      const excess = sorted.slice(0, all.length - MAX_CACHED_MUSIC_IMAGES);
      for (const old of excess) {
        if (old.cacheKey && old.cacheKey !== record.cacheKey) {
          await idbDelete(db, MUSIC_IMAGE_CACHE_NAME, old.cacheKey).catch(() => undefined);
        }
      }
    }
  } finally {
    db.close();
  }
}

export async function loadCachedMusicImage(
  cacheKey: string
): Promise<CachedMusicImageRecord | null> {
  if (typeof window === 'undefined' || !window.indexedDB || !cacheKey) return null;
  const db = await openVaultDB();
  try {
    const row = await idbGet<CachedMusicImageRecord>(db, MUSIC_IMAGE_CACHE_NAME, cacheKey);
    return row?.blob ? row : null;
  } catch {
    return null;
  } finally {
    db.close();
  }
}

export async function deleteCachedMusicImage(cacheKey: string): Promise<void> {
  if (typeof window === 'undefined' || !window.indexedDB || !cacheKey) return;
  const db = await openVaultDB();
  try {
    await idbDelete(db, MUSIC_IMAGE_CACHE_NAME, cacheKey);
  } finally {
    db.close();
  }
}
