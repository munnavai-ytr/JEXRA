import { diagLog } from '@/lib/shortkit/engine/diag';

export const STORY_VIDEO_DB_NAME = 'jexra-story-videos';
export const STORY_VIDEO_DB_VERSION = 1;
const STORE_NAME = 'videos';

export interface StoryVideoRecord {
  projectId: string;
  blob: Blob;
  mime: 'video/mp4';
  createdAt: string;
  sizeBytes: number;
  resId: string;
  source?: 'story' | 'film';
  title?: string;
}

export type PutStoryVideoResult =
  | { ok: true }
  | { ok: false; reason: 'quota' | 'unavailable' | 'error' };

function openDb(): Promise<IDBDatabase> {
  if (typeof indexedDB === 'undefined') {
    return Promise.reject(new Error('IndexedDB unavailable'));
  }
  return new Promise((resolve, reject) => {
    try {
      const req = indexedDB.open(STORY_VIDEO_DB_NAME, STORY_VIDEO_DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          db.createObjectStore(STORE_NAME, { keyPath: 'projectId' });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error ?? new Error('Failed to open story video store'));
      req.onblocked = () => reject(new Error('Story video store blocked'));
    } catch (err) {
      reject(err);
    }
  });
}

function isQuotaError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const e = err as { name?: string; code?: number };
  return (
    e.name === 'QuotaExceededError' ||
    e.name === 'NS_ERROR_DOM_QUOTA_REACHED' ||
    e.code === 22
  );
}

export async function putStoryVideo(args: {
  projectId: string;
  blob: Blob;
  resId: string;
  createdAt?: string;
  source?: 'story' | 'film';
  title?: string;
}): Promise<PutStoryVideoResult> {
  if (!args.projectId) return { ok: false, reason: 'error' };
  if (typeof indexedDB === 'undefined') {
    return { ok: false, reason: 'unavailable' };
  }

  let db: IDBDatabase | null = null;
  try {
    db = await openDb();
    const record: StoryVideoRecord = {
      projectId: args.projectId,
      blob: args.blob,
      mime: 'video/mp4',
      createdAt: args.createdAt ?? new Date().toISOString(),
      sizeBytes: args.blob.size,
      resId: args.resId,
      ...(args.source ? { source: args.source } : {}),
      ...(args.title ? { title: args.title.slice(0, 80) } : {}),
    };

    await new Promise<void>((resolve, reject) => {
      const tx = db!.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).put(record);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error('Write failed'));
      tx.onabort = () => reject(tx.error ?? new Error('Write aborted'));
    });

    diagLog('export', 'Saved story MP4 to device storage', {
      sizeBytes: args.blob.size,
      resId: args.resId,
    });
    return { ok: true };
  } catch (err) {
    const quota = isQuotaError(err);
    diagLog('error', quota ? 'Story video storage full' : 'Story video save failed', {
      reason: quota ? 'quota' : 'error',
    });
    return { ok: false, reason: quota ? 'quota' : 'error' };
  } finally {
    db?.close();
  }
}

export async function getStoryVideo(projectId: string): Promise<Blob | null> {
  if (!projectId || typeof indexedDB === 'undefined') return null;
  let db: IDBDatabase | null = null;
  try {
    db = await openDb();
    const record = await new Promise<StoryVideoRecord | undefined>((resolve, reject) => {
      const tx = db!.transaction(STORE_NAME, 'readonly');
      const req = tx.objectStore(STORE_NAME).get(projectId);
      req.onsuccess = () => resolve(req.result as StoryVideoRecord | undefined);
      req.onerror = () => reject(req.error ?? new Error('Read failed'));
    });
    return record?.blob ?? null;
  } catch {
    diagLog('error', 'Failed to read story video from device storage');
    return null;
  } finally {
    db?.close();
  }
}

export async function hasStoryVideo(projectId: string): Promise<boolean> {
  if (!projectId || typeof indexedDB === 'undefined') return false;
  let db: IDBDatabase | null = null;
  try {
    db = await openDb();
    const key = await new Promise<IDBValidKey | undefined>((resolve, reject) => {
      const tx = db!.transaction(STORE_NAME, 'readonly');
      const req = tx.objectStore(STORE_NAME).getKey(projectId);
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error ?? new Error('Key lookup failed'));
    });
    return key !== undefined;
  } catch {
    return false;
  } finally {
    db?.close();
  }
}

export async function deleteStoryVideo(projectId: string): Promise<boolean> {
  if (!projectId || typeof indexedDB === 'undefined') return false;
  let db: IDBDatabase | null = null;
  try {
    db = await openDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db!.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).delete(projectId);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error('Delete failed'));
    });
    return true;
  } catch {
    return false;
  } finally {
    db?.close();
  }
}

export async function migrateStoryVideoId(oldId: string, newId: string): Promise<boolean> {
  if (!oldId || !newId || oldId === newId || typeof indexedDB === 'undefined') {
    return false;
  }
  let db: IDBDatabase | null = null;
  try {
    db = await openDb();
    const moved = await new Promise<boolean>((resolve, reject) => {
      const tx = db!.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      const getReq = store.get(oldId);
      let found = false;

      getReq.onsuccess = () => {
        const rec = getReq.result as StoryVideoRecord | undefined;
        if (!rec) return;
        found = true;
        store.put({ ...rec, projectId: newId });
        store.delete(oldId);
      };
      getReq.onerror = () => reject(getReq.error ?? new Error('Migration read failed'));
      tx.oncomplete = () => resolve(found);
      tx.onerror = () => reject(tx.error ?? new Error('Migration write failed'));
      tx.onabort = () => reject(tx.error ?? new Error('Migration aborted'));
    });
    return moved;
  } catch {
    diagLog('error', 'Failed to migrate story video ID');
    return false;
  } finally {
    db?.close();
  }
}

export async function listStoryVideoIds(): Promise<string[]> {
  if (typeof indexedDB === 'undefined') return [];
  let db: IDBDatabase | null = null;
  try {
    db = await openDb();
    const keys = await new Promise<IDBValidKey[]>((resolve, reject) => {
      const tx = db!.transaction(STORE_NAME, 'readonly');
      const req = tx.objectStore(STORE_NAME).getAllKeys();
      req.onsuccess = () => resolve(req.result ?? []);
      req.onerror = () => reject(req.error ?? new Error('Key list failed'));
    });
    return keys.filter((k): k is string => typeof k === 'string');
  } catch {
    return [];
  } finally {
    db?.close();
  }
}

export interface StoryVideoMetaItem {
  projectId: string;
  createdAt: string;
  sizeBytes: number;
  resId: string;
  mime: 'video/mp4';
  source?: 'story' | 'film';
  title?: string;
}

/**
 * Lists metadata for stored MP4 videos via an IndexedDB cursor so blobs are
 * never accumulated in memory.
 */
export async function listStoryVideos(): Promise<StoryVideoMetaItem[]> {
  if (typeof indexedDB === 'undefined') return [];
  let db: IDBDatabase | null = null;
  try {
    db = await openDb();
    return await new Promise<StoryVideoMetaItem[]>((resolve, reject) => {
      const items: StoryVideoMetaItem[] = [];
      const tx = db!.transaction(STORE_NAME, 'readonly');
      const req = tx.objectStore(STORE_NAME).openCursor();
      req.onsuccess = () => {
        const cursor = req.result;
        if (!cursor) {
          resolve(items);
          return;
        }
        const rec = cursor.value as Partial<StoryVideoRecord> | undefined;
        if (rec && typeof rec.projectId === 'string') {
          items.push({
            projectId: rec.projectId,
            createdAt: typeof rec.createdAt === 'string' ? rec.createdAt : '',
            sizeBytes:
              typeof rec.sizeBytes === 'number' && Number.isFinite(rec.sizeBytes)
                ? rec.sizeBytes
                : 0,
            resId: typeof rec.resId === 'string' ? rec.resId : '',
            mime: 'video/mp4',
            ...(rec.source === 'story' || rec.source === 'film' ? { source: rec.source } : {}),
            ...(typeof rec.title === 'string' && rec.title.trim() ? { title: rec.title } : {}),
          });
        }
        cursor.continue();
      };
      req.onerror = () => reject(req.error ?? new Error('Video list failed'));
    });
  } catch {
    return [];
  } finally {
    db?.close();
  }
}
