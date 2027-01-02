import type { ElevenCharAlignment } from '@/lib/engine/voice/charAlign';

const DB_NAME = 'jexra-ai-voice-cache-v1';
const DB_VERSION = 1;
const STORE_NAME = 'entries';
const MAX_CACHE_ENTRIES = 16;

export interface AiVoiceCacheKeyParams {
  projectId: string;
  script: string;
  voiceId: string;
  modelId: string;
  languageCode: string;
  speed: number;
}

export interface CachedAiVoiceEntry {
  cacheKey: string;
  projectId: string;
  blob: Blob;
  mime: string;
  alignment: ElevenCharAlignment | null;
  normalizedAlignment: ElevenCharAlignment | null;
  voiceId: string;
  voiceName: string;
  modelId: string;
  languageCode: string;
  speed: number;
  createdAt: number;
}

function fnv1aHex(str: string): string {
  let h = 2166136261;
  for (let i = 0; i < str.length; i += 1) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0).toString(16).padStart(8, '0');
}

export function buildAiVoiceCacheKey(params: AiVoiceCacheKeyParams): string {
  const safeScope = params.projectId.trim() || 'draft';
  const payload = JSON.stringify([
    params.script,
    params.voiceId,
    params.modelId,
    params.languageCode,
    Math.round(params.speed * 100) / 100,
  ]);
  return `${safeScope}::${fnv1aHex(payload)}::${payload.length}`;
}

function openCacheDb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') {
    return Promise.resolve(null);
  }
  return new Promise((resolve) => {
    try {
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          db.createObjectStore(STORE_NAME, { keyPath: 'cacheKey' });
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

export async function getCachedAiVoice(
  params: AiVoiceCacheKeyParams
): Promise<CachedAiVoiceEntry | null> {
  try {
    const db = await openCacheDb();
    if (!db) return null;
    const key = buildAiVoiceCacheKey(params);

    return await new Promise<CachedAiVoiceEntry | null>((resolve) => {
      try {
        const tx = db.transaction(STORE_NAME, 'readonly');
        const req = tx.objectStore(STORE_NAME).get(key);
        req.onsuccess = () => {
          const row = req.result as CachedAiVoiceEntry | undefined;
          db.close();
          if (row && row.blob instanceof Blob) {
            resolve(row);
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

export async function putCachedAiVoice(
  params: AiVoiceCacheKeyParams,
  entry: Omit<CachedAiVoiceEntry, 'cacheKey' | 'projectId' | 'createdAt'>
): Promise<boolean> {
  try {
    const db = await openCacheDb();
    if (!db) return false;
    const cacheKey = buildAiVoiceCacheKey(params);
    const projectId = params.projectId.trim() || 'draft';

    const row: CachedAiVoiceEntry = {
      cacheKey,
      projectId,
      ...entry,
      createdAt: Date.now(),
    };

    return await new Promise<boolean>((resolve) => {
      try {
        const tx = db.transaction(STORE_NAME, 'readwrite');
        const store = tx.objectStore(STORE_NAME);
        store.put(row);

        const allReq = store.getAll();
        allReq.onsuccess = () => {
          const all = Array.isArray(allReq.result)
            ? (allReq.result as CachedAiVoiceEntry[])
            : [];
          if (all.length > MAX_CACHE_ENTRIES) {
            const oldest = [...all].sort((a, b) => a.createdAt - b.createdAt);
            const excess = oldest.length - MAX_CACHE_ENTRIES;
            for (let i = 0; i < excess; i += 1) {
              store.delete(oldest[i].cacheKey);
            }
          }
        };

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
