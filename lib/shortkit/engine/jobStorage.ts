import type { ExportDurationId } from './export/mp4Helpers';
import type { SetHour } from './sets/types';

export const JOB_STORAGE_KEY = 'jexra.job';
export const CRASH_STALE_MS = 5000;

export type HeavyJobKind = 'export' | 'perf' | 'determinism' | 'stills';

export interface ActiveJobRecord {
  id: string;
  kind: HeavyJobKind;
  ts: number;
  setId: string;
  demoId: string | null;
  hour: SetHour;
  sky2k?: boolean;
  resId?: string;
  durationPreset?: ExportDurationId;
  gentle?: boolean;
  totalFrames?: number;
  frame?: number;
  segmentIndex?: number;
  totalSegments?: number;
  exportJobId?: string;
}

/**
 * Pure parser for interrupted-job detection on page load.
 * Returns the parsed record only if its timestamp is older than CRASH_STALE_MS (default 5000ms).
 */
export function parseInterruptedJob(
  raw: string | null | undefined,
  nowMs = Date.now()
): ActiveJobRecord | null {
  if (!raw || typeof raw !== 'string') return null;
  try {
    const parsed = JSON.parse(raw) as Partial<ActiveJobRecord>;
    if (
      !parsed ||
      typeof parsed.id !== 'string' ||
      typeof parsed.kind !== 'string' ||
      typeof parsed.ts !== 'number' ||
      !Number.isFinite(parsed.ts) ||
      typeof parsed.setId !== 'string'
    ) {
      return null;
    }
    if (nowMs - parsed.ts <= CRASH_STALE_MS) {
      return null;
    }
    return parsed as ActiveJobRecord;
  } catch {
    return null;
  }
}

export function readInterruptedJob(nowMs = Date.now()): ActiveJobRecord | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(JOB_STORAGE_KEY);
    return parseInterruptedJob(raw, nowMs);
  } catch {
    return null;
  }
}

export function writeJobHeartbeat(job: ActiveJobRecord): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(JOB_STORAGE_KEY, JSON.stringify(job));
  } catch {
    // ignore quota errors
  }
}

export function clearJobHeartbeat(): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.removeItem(JOB_STORAGE_KEY);
  } catch {
    // ignore
  }
}
