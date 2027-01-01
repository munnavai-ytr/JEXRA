export const VOICE_ACCEPT_ATTR =
  'audio/*,.m4a,.mp3,.wav,.aac,.ogg,.webm,.opus';

const DB_NAME = 'jexra-voice';
const STORE_NAME = 'voices';
const DB_VERSION = 1;

export interface StoredVoiceMeta {
  fileName?: string;
  mime?: string;
  bytes?: number;
  durationSec?: number;
  updatedAt?: number;
}

export interface StoredVoiceRecord {
  key: string;
  scopeId: string;
  assetId: string;
  blob: Blob;
  meta?: StoredVoiceMeta;
}

function makeKey(scopeId: string, assetId: string): string {
  const safeScope = scopeId.trim() || 'draft';
  return `${safeScope}::${assetId}`;
}

function openVoiceDb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') {
    return Promise.resolve(null);
  }
  return new Promise((resolve) => {
    try {
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          db.createObjectStore(STORE_NAME, { keyPath: 'key' });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
      req.onblocked = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

let persistentStorageRequested = false;

/**
 * Stores a voice audio Blob strictly on-device in IndexedDB (`jexra-voice`).
 * Never throws; returns `false` if IndexedDB is blocked or unavailable.
 */
export async function putVoice(
  scopeId: string,
  assetId: string,
  blob: Blob,
  meta?: StoredVoiceMeta
): Promise<boolean> {
  try {
    const db = await openVoiceDb();
    if (!db) return false;

    const record: StoredVoiceRecord = {
      key: makeKey(scopeId, assetId),
      scopeId: scopeId.trim() || 'draft',
      assetId,
      blob,
      ...(meta ? { meta } : {}),
    };

    const stored = await new Promise<boolean>((resolve) => {
      try {
        const tx = db.transaction(STORE_NAME, 'readwrite');
        const store = tx.objectStore(STORE_NAME);
        store.put(record);
        tx.oncomplete = () => {
          db.close();
          resolve(true);
        };
        tx.onerror = () => {
          db.close();
          resolve(false);
        };
        tx.onabort = () => {
          db.close();
          resolve(false);
        };
      } catch {
        db.close();
        resolve(false);
      }
    });

    if (
      stored &&
      !persistentStorageRequested &&
      typeof navigator !== 'undefined' &&
      typeof navigator.storage?.persist === 'function'
    ) {
      persistentStorageRequested = true;
      void navigator.storage.persist().catch(() => {});
    }

    return stored;
  } catch {
    return false;
  }
}

function idbGetRecord(db: IDBDatabase, key: string): Promise<StoredVoiceRecord | null> {
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const store = tx.objectStore(STORE_NAME);
      const req = store.get(key);
      req.onsuccess = () => {
        const result = req.result as StoredVoiceRecord | undefined;
        resolve(result && result.blob instanceof Blob ? result : null);
      };
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

function idbGetAllRecords(db: IDBDatabase): Promise<StoredVoiceRecord[]> {
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const store = tx.objectStore(STORE_NAME);
      const req = store.getAll();
      req.onsuccess = () => {
        const rows = Array.isArray(req.result)
          ? (req.result as StoredVoiceRecord[])
          : [];
        resolve(rows);
      };
      req.onerror = () => resolve([]);
    } catch {
      resolve([]);
    }
  });
}

function idbPutRecord(db: IDBDatabase, record: StoredVoiceRecord): Promise<boolean> {
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      store.put(record);
      tx.oncomplete = () => resolve(true);
      tx.onerror = () => resolve(false);
      tx.onabort = () => resolve(false);
    } catch {
      resolve(false);
    }
  });
}

function idbDeleteRecord(db: IDBDatabase, key: string): Promise<boolean> {
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      store.delete(key);
      tx.oncomplete = () => resolve(true);
      tx.onerror = () => resolve(false);
      tx.onabort = () => resolve(false);
    } catch {
      resolve(false);
    }
  });
}

/**
 * Loads a stored voice Blob from IndexedDB. Self-heals if the same `assetId`
 * still lives under another scope (such as `'draft'` or a `local_*` id) by
 * copying it to `scopeId` without removing the original record. Never throws.
 */
export async function getVoice(
  scopeId: string,
  assetId: string
): Promise<StoredVoiceRecord | null> {
  try {
    const db = await openVoiceDb();
    if (!db) return null;

    try {
      const targetScope = scopeId.trim() || 'draft';
      const targetKey = makeKey(targetScope, assetId);
      const direct = await idbGetRecord(db, targetKey);
      if (direct) return direct;

      const all = await idbGetAllRecords(db);
      const matches = all.filter(
        (r) => r.assetId === assetId && r.blob instanceof Blob
      );
      if (matches.length === 0) return null;

      matches.sort((a, b) => (b.meta?.updatedAt ?? 0) - (a.meta?.updatedAt ?? 0));
      const best = matches[0];
      const healed: StoredVoiceRecord = {
        key: targetKey,
        scopeId: targetScope,
        assetId,
        blob: best.blob,
        ...(best.meta ? { meta: best.meta } : {}),
      };
      await idbPutRecord(db, healed);
      return healed;
    } finally {
      db.close();
    }
  } catch {
    return null;
  }
}

/**
 * Moves all voice Blobs from `oldId` scope to `newId` scope (e.g. when a local
 * project syncs to a cloud UUID). Writes the new record and awaits completion
 * before deleting the old record. Returns the count of migrated entries.
 */
export async function migrateVoiceScope(
  oldId: string,
  newId: string
): Promise<number> {
  try {
    const from = oldId.trim();
    const to = newId.trim();
    if (!from || !to || from === to) return 0;

    const db = await openVoiceDb();
    if (!db) return 0;

    try {
      const all = await idbGetAllRecords(db);
      const matches = all.filter(
        (r) => r.scopeId === from && r.blob instanceof Blob
      );
      if (matches.length === 0) return 0;

      let migrated = 0;
      for (const rec of matches) {
        const nextKey = makeKey(to, rec.assetId);
        const nextRecord: StoredVoiceRecord = {
          key: nextKey,
          scopeId: to,
          assetId: rec.assetId,
          blob: rec.blob,
          ...(rec.meta ? { meta: rec.meta } : {}),
        };
        const wrote = await idbPutRecord(db, nextRecord);
        if (!wrote) continue;
        if (rec.key !== nextKey) {
          await idbDeleteRecord(db, rec.key);
        }
        migrated += 1;
      }
      return migrated;
    } finally {
      db.close();
    }
  } catch {
    return 0;
  }
}

/**
 * Removes a stored voice Blob from IndexedDB. Never throws.
 */
export async function deleteVoice(
  scopeId: string,
  assetId: string
): Promise<boolean> {
  try {
    const db = await openVoiceDb();
    if (!db) return false;

    const key = makeKey(scopeId, assetId);
    return await new Promise<boolean>((resolve) => {
      try {
        const tx = db.transaction(STORE_NAME, 'readwrite');
        const store = tx.objectStore(STORE_NAME);
        store.delete(key);
        tx.oncomplete = () => {
          db.close();
          resolve(true);
        };
        tx.onerror = () => {
          db.close();
          resolve(false);
        };
        tx.onabort = () => {
          db.close();
          resolve(false);
        };
      } catch {
        db.close();
        resolve(false);
      }
    });
  } catch {
    return false;
  }
}

/**
 * Lists stored voice records (optionally filtered by scopeId). Never throws.
 */
export async function listVoices(scopeId?: string): Promise<StoredVoiceRecord[]> {
  try {
    const db = await openVoiceDb();
    if (!db) return [];

    const normalizedScope = scopeId ? scopeId.trim() || 'draft' : null;
    return await new Promise<StoredVoiceRecord[]>((resolve) => {
      try {
        const tx = db.transaction(STORE_NAME, 'readonly');
        const store = tx.objectStore(STORE_NAME);
        const req = store.getAll();
        req.onsuccess = () => {
          const rows = Array.isArray(req.result)
            ? (req.result as StoredVoiceRecord[])
            : [];
          db.close();
          if (normalizedScope) {
            resolve(rows.filter((r) => r.scopeId === normalizedScope));
          } else {
            resolve(rows);
          }
        };
        req.onerror = () => {
          db.close();
          resolve([]);
        };
      } catch {
        db.close();
        resolve([]);
      }
    });
  } catch {
    return [];
  }
}
