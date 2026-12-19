export const CLEANUP_HINT_BYTES = 300 * 1024 * 1024; // 300 MB
export const CLEANUP_HINT_COUNT = 5;
export const PERSIST_REQUESTED_KEY = 'jexra.story.persistRequested.v1';

export interface StorageInfo {
  usage: number | null;
  quota: number | null;
  persisted: boolean | null;
}

export interface VideoMetaSortable {
  projectId: string;
  createdAt: string;
  sizeBytes: number;
  resId: string;
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${Math.round(bytes)} B`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${kb < 10 ? kb.toFixed(1) : Math.round(kb)} KB`;
  const mb = kb / 1024;
  if (mb < 1024) return `${mb < 10 ? mb.toFixed(1) : Math.round(mb)} MB`;
  const gb = mb / 1024;
  return `${gb.toFixed(2)} GB`;
}

/**
 * Returns true when remaining browser quota is below 2.5x the estimated export size.
 * Returns false when quota/usage are unavailable so exports are never falsely warned.
 */
export function isLowStorageForExport(
  info: StorageInfo,
  estimatedBytes: number
): boolean {
  if (
    info.quota === null ||
    info.usage === null ||
    !Number.isFinite(info.quota) ||
    !Number.isFinite(info.usage) ||
    !Number.isFinite(estimatedBytes) ||
    estimatedBytes <= 0
  ) {
    return false;
  }
  const free = Math.max(0, info.quota - info.usage);
  return free < estimatedBytes * 2.5;
}

export function totalStoryVideoBytes(videos: readonly VideoMetaSortable[]): number {
  let total = 0;
  for (const v of videos) {
    if (Number.isFinite(v.sizeBytes) && v.sizeBytes > 0) {
      total += v.sizeBytes;
    }
  }
  return total;
}

export function shouldShowCleanupHint(videos: readonly VideoMetaSortable[]): boolean {
  if (videos.length > CLEANUP_HINT_COUNT) return true;
  return totalStoryVideoBytes(videos) > CLEANUP_HINT_BYTES;
}

export function sortStoryVideosNewest<T extends VideoMetaSortable>(videos: readonly T[]): T[] {
  return [...videos].sort((a, b) => {
    const ta = Date.parse(a.createdAt || '');
    const tb = Date.parse(b.createdAt || '');
    const validA = Number.isFinite(ta) ? ta : 0;
    const validB = Number.isFinite(tb) ? tb : 0;
    return tb === ta ? 0 : validB - validA;
  });
}

export async function getStorageInfo(): Promise<StorageInfo> {
  if (typeof navigator === 'undefined' || !navigator.storage) {
    return { usage: null, quota: null, persisted: null };
  }
  let usage: number | null = null;
  let quota: number | null = null;
  let persisted: boolean | null = null;

  try {
    if (typeof navigator.storage.estimate === 'function') {
      const est = await navigator.storage.estimate();
      if (typeof est.usage === 'number' && Number.isFinite(est.usage)) usage = est.usage;
      if (typeof est.quota === 'number' && Number.isFinite(est.quota)) quota = est.quota;
    }
  } catch {
    // ignore
  }

  try {
    if (typeof navigator.storage.persisted === 'function') {
      persisted = await navigator.storage.persisted();
    }
  } catch {
    // ignore
  }

  return { usage, quota, persisted };
}

/**
 * Requests persistent browser storage once silently after the first successful save.
 * Never throws, never blocks UI, never prompts twice.
 */
export async function requestPersistOnce(): Promise<boolean> {
  if (typeof window === 'undefined' || typeof navigator === 'undefined') return false;
  try {
    if (window.localStorage.getItem(PERSIST_REQUESTED_KEY) === '1') {
      return false;
    }
  } catch {
    // ignore
  }

  try {
    window.localStorage.setItem(PERSIST_REQUESTED_KEY, '1');
  } catch {
    // ignore
  }

  try {
    if (navigator.storage && typeof navigator.storage.persist === 'function') {
      return await navigator.storage.persist();
    }
  } catch {
    // ignore
  }
  return false;
}
