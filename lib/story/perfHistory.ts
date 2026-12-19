export type StoryResId = '360p' | '540p' | '720p';

export type PerfFailureReason = 'context_lost' | 'budget' | 'error' | 'interrupted';

export interface PerfEntry {
  ts: number;
  resId: StoryResId;
  frames: number;
  msPerFrame: number;
  ok: boolean;
  reason?: PerfFailureReason;
}

export const PERF_HISTORY_KEY = 'jexra.story.perf.v1';
export const MAX_PERF_ENTRIES = 12;

function isValidResId(v: unknown): v is StoryResId {
  return v === '360p' || v === '540p' || v === '720p';
}

function isValidReason(v: unknown): v is PerfFailureReason {
  return v === 'context_lost' || v === 'budget' || v === 'error' || v === 'interrupted';
}

export function parsePerfHistory(raw: string | null | undefined): PerfEntry[] {
  if (!raw || typeof raw !== 'string') return [];
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    const out: PerfEntry[] = [];
    for (const item of parsed) {
      if (!item || typeof item !== 'object') continue;
      const e = item as Partial<PerfEntry>;
      if (
        typeof e.ts !== 'number' ||
        !Number.isFinite(e.ts) ||
        !isValidResId(e.resId) ||
        typeof e.frames !== 'number' ||
        !Number.isFinite(e.frames) ||
        typeof e.msPerFrame !== 'number' ||
        !Number.isFinite(e.msPerFrame) ||
        e.msPerFrame < 0 ||
        typeof e.ok !== 'boolean'
      ) {
        continue;
      }
      const entry: PerfEntry = {
        ts: e.ts,
        resId: e.resId,
        frames: Math.max(0, Math.round(e.frames)),
        msPerFrame: e.msPerFrame,
        ok: e.ok,
      };
      if (isValidReason(e.reason)) entry.reason = e.reason;
      out.push(entry);
    }
    return out.slice(-MAX_PERF_ENTRIES);
  } catch {
    return [];
  }
}

export function appendPerfEntry(
  history: readonly PerfEntry[],
  entry: PerfEntry,
  maxEntries = MAX_PERF_ENTRIES
): PerfEntry[] {
  return [...history, entry].slice(-maxEntries);
}

export function loadPerfHistory(): PerfEntry[] {
  if (typeof window === 'undefined') return [];
  try {
    return parsePerfHistory(window.localStorage.getItem(PERF_HISTORY_KEY));
  } catch {
    return [];
  }
}

export function recordPerfEntry(entry: PerfEntry): PerfEntry[] {
  const next = appendPerfEntry(loadPerfHistory(), entry);
  if (typeof window !== 'undefined') {
    try {
      window.localStorage.setItem(PERF_HISTORY_KEY, JSON.stringify(next));
    } catch {
      // ignore storage errors
    }
  }
  return next;
}

export function medianMsPerFrameForRes(
  history: readonly PerfEntry[],
  resId: StoryResId
): number | null {
  const samples = history
    .filter((e) => e.ok && e.resId === resId && e.msPerFrame > 0 && Number.isFinite(e.msPerFrame))
    .map((e) => e.msPerFrame)
    .sort((a, b) => a - b);

  if (samples.length === 0) return null;
  const mid = Math.floor(samples.length / 2);
  if (samples.length % 2 === 1) return samples[mid];
  return (samples[mid - 1] + samples[mid]) / 2;
}
