import type { SetHour } from '../sets/types';
import type { ExportDurationId, ExportResolutionId } from './mp4Helpers';

export const EXPORT_IDB_NAME = 'jexra-export';
export const EXPORT_IDB_VERSION = 1;
export const EXPORT_TTL_MS = 24 * 60 * 60 * 1000;

export interface SerializedEncodedChunk {
  type: 'key' | 'delta';
  timestamp: number;
  duration: number;
  data: ArrayBuffer;
}

export interface ExportJobConfig {
  setId: string;
  demoId: string | null;
  hour: SetHour;
  resId: ExportResolutionId;
  durationPreset: ExportDurationId;
  scale: number;
  width: number;
  height: number;
  bitrate: number;
  fps: number;
  totalFrames: number;
  gentle: boolean;
  sky2k: boolean;
}

export interface ExportJobRecord {
  jobId: string;
  createdAt: number;
  updatedAt: number;
  config: ExportJobConfig;
  codec: string;
  decoderDescription: ArrayBuffer | null;
  totalSegments: number;
  completedSegments: number[];
}

export interface ExportSegmentRecord {
  key: string; // `${jobId}:${segmentIndex}`
  jobId: string;
  segmentIndex: number;
  f0: number;
  f1: number;
  chunks: SerializedEncodedChunk[];
  decoderDescription: ArrayBuffer | null;
  createdAt: number;
}

/**
 * Copies bytes into a fresh standalone ArrayBuffer safe for IndexedDB structured clone.
 */
export function serializeChunkBytes(bytes: AllowSharedBufferSource): ArrayBuffer {
  if (ArrayBuffer.isView(bytes)) {
    const view = new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const copy = new Uint8Array(view.byteLength);
    copy.set(view);
    return copy.buffer;
  }
  const src = new Uint8Array(bytes);
  const copy = new Uint8Array(src.byteLength);
  copy.set(src);
  return copy.buffer;
}

/**
 * Byte-by-byte comparison for AVCC / decoderConfig.description checks when resuming.
 */
export function bytesEqual(
  a: AllowSharedBufferSource | null | undefined,
  b: AllowSharedBufferSource | null | undefined
): boolean {
  if (!a && !b) return true;
  if (!a || !b) return false;
  const va = ArrayBuffer.isView(a)
    ? new Uint8Array(a.buffer, a.byteOffset, a.byteLength)
    : new Uint8Array(a);
  const vb = ArrayBuffer.isView(b)
    ? new Uint8Array(b.buffer, b.byteOffset, b.byteLength)
    : new Uint8Array(b);
  if (va.byteLength !== vb.byteLength) return false;
  for (let i = 0; i < va.byteLength; i++) {
    if (va[i] !== vb[i]) return false;
  }
  return true;
}

export function isExpiredExportJob(
  updatedAt: number,
  nowMs = Date.now(),
  ttlMs = EXPORT_TTL_MS
): boolean {
  return !Number.isFinite(updatedAt) || nowMs - updatedAt > ttlMs;
}

export function sortSegmentsForMux<T extends { segmentIndex: number }>(
  segs: readonly T[]
): T[] {
  return [...segs].sort((a, b) => a.segmentIndex - b.segmentIndex);
}

export function makeSegmentKey(jobId: string, segmentIndex: number): string {
  return `${jobId}:${segmentIndex}`;
}

function openExportDb(): Promise<IDBDatabase> {
  if (typeof indexedDB === 'undefined') {
    return Promise.reject(new Error('IndexedDB is unavailable in this environment.'));
  }
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(EXPORT_IDB_NAME, EXPORT_IDB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains('jobs')) {
        db.createObjectStore('jobs', { keyPath: 'jobId' });
      }
      if (!db.objectStoreNames.contains('segments')) {
        const segStore = db.createObjectStore('segments', { keyPath: 'key' });
        segStore.createIndex('byJob', 'jobId', { unique: false });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('Failed to open IndexedDB.'));
  });
}

function txDone(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error('IndexedDB transaction error.'));
    tx.onabort = () => reject(tx.error ?? new Error('IndexedDB transaction aborted.'));
  });
}

function reqPromise<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('IndexedDB request failed.'));
  });
}

export async function saveExportJob(job: ExportJobRecord): Promise<void> {
  const db = await openExportDb();
  try {
    const tx = db.transaction('jobs', 'readwrite');
    tx.objectStore('jobs').put(job);
    await txDone(tx);
  } finally {
    db.close();
  }
}

export async function getExportJob(jobId: string): Promise<ExportJobRecord | null> {
  const db = await openExportDb();
  try {
    const tx = db.transaction('jobs', 'readonly');
    const res = await reqPromise(tx.objectStore('jobs').get(jobId));
    return (res as ExportJobRecord | undefined) ?? null;
  } finally {
    db.close();
  }
}

export async function saveExportSegment(seg: ExportSegmentRecord): Promise<void> {
  const db = await openExportDb();
  try {
    const tx = db.transaction('segments', 'readwrite');
    tx.objectStore('segments').put(seg);
    await txDone(tx);
  } finally {
    db.close();
  }
}

export async function getExportSegments(jobId: string): Promise<ExportSegmentRecord[]> {
  const db = await openExportDb();
  try {
    const tx = db.transaction('segments', 'readonly');
    const idx = tx.objectStore('segments').index('byJob');
    const res = await reqPromise(idx.getAll(jobId));
    return sortSegmentsForMux((res as ExportSegmentRecord[] | undefined) ?? []);
  } finally {
    db.close();
  }
}

export async function deleteExportSegments(jobId: string): Promise<void> {
  const db = await openExportDb();
  try {
    const tx = db.transaction('segments', 'readwrite');
    const store = tx.objectStore('segments');
    const idx = store.index('byJob');
    const keys = await reqPromise(idx.getAllKeys(jobId));
    for (const k of keys) {
      store.delete(k);
    }
    await txDone(tx);
  } finally {
    db.close();
  }
}

export async function deleteExportJob(jobId: string): Promise<void> {
  const db = await openExportDb();
  try {
    const tx = db.transaction(['jobs', 'segments'], 'readwrite');
    tx.objectStore('jobs').delete(jobId);
    const segStore = tx.objectStore('segments');
    const keys = await reqPromise(segStore.index('byJob').getAllKeys(jobId));
    for (const k of keys) {
      segStore.delete(k);
    }
    await txDone(tx);
  } finally {
    db.close();
  }
}

export async function cleanupExpiredExports(
  nowMs = Date.now(),
  ttlMs = EXPORT_TTL_MS
): Promise<number> {
  if (typeof indexedDB === 'undefined') return 0;
  const db = await openExportDb();
  try {
    const txRead = db.transaction('jobs', 'readonly');
    const allJobs = (await reqPromise(txRead.objectStore('jobs').getAll())) as ExportJobRecord[];
    const expiredIds = allJobs
      .filter((j) => isExpiredExportJob(j.updatedAt, nowMs, ttlMs))
      .map((j) => j.jobId);

    if (expiredIds.length === 0) return 0;

    const txDel = db.transaction(['jobs', 'segments'], 'readwrite');
    const jobStore = txDel.objectStore('jobs');
    const segStore = txDel.objectStore('segments');
    const segIdx = segStore.index('byJob');

    for (const jobId of expiredIds) {
      jobStore.delete(jobId);
      const keys = await reqPromise(segIdx.getAllKeys(jobId));
      for (const k of keys) {
        segStore.delete(k);
      }
    }
    await txDone(txDel);
    return expiredIds.length;
  } catch {
    return 0;
  } finally {
    db.close();
  }
}
