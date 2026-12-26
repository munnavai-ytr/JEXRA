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

    return await new Promise<boolean>((resolve) => {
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
  } catch {
    return false;
  }
}

/**
 * Loads a stored voice Blob from IndexedDB. Returns `null` if missing or unavailable.
 */
export async function getVoice(
  scopeId: string,
  assetId: string
): Promise<StoredVoiceRecord | null> {
  try {
    const db = await openVoiceDb();
    if (!db) return null;

    const key = makeKey(scopeId, assetId);
    return await new Promise<StoredVoiceRecord | null>((resolve) => {
      try {
        const tx = db.transaction(STORE_NAME, 'readonly');
        const store = tx.objectStore(STORE_NAME);
        const req = store.get(key);
        req.onsuccess = () => {
          const result = req.result as StoredVoiceRecord | undefined;
          db.close();
          if (result && result.blob instanceof Blob) {
            resolve(result);
          } else {
            resolve(null);
          }
        };
        req.onerror = () => {
          db.close();
          resolve(null);
        };
      } catch {
        db.close();
        resolve(null);
      }
    });
  } catch {
    return null;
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
