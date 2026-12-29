import type { CaptionLine } from './captionOps';

export const DEFAULT_ADDED_CAPTION_SEC = 2.0;
export const MIN_ADDED_CAPTION_SEC = 0.3;
export const DEFAULT_CAPTION_COALESCE_MS = 8000;

function round3(n: number): number {
  return Math.round(n * 1000) / 1000;
}

/**
 * Returns the index of the line active at time `t`, or the nearest line
 * when `t` sits in a gap between lines. Returns null if there are no lines.
 */
export function pickCurrentLineIndex(
  lines: readonly CaptionLine[],
  t: number
): number | null {
  if (!lines.length) return null;
  const safeT = Number.isFinite(t) ? t : 0;

  let bestIdx = lines[0].index;
  let bestDist = Infinity;

  for (const line of lines) {
    if (safeT >= line.t0 && safeT <= line.t1) {
      return line.index;
    }
    const dist = safeT < line.t0 ? line.t0 - safeT : safeT - line.t1;
    if (dist < bestDist) {
      bestDist = dist;
      bestIdx = line.index;
    }
  }
  return bestIdx;
}

/**
 * Plans a new caption line at the playhead without overlapping existing lines
 * or exceeding `total`. Default length is 2s, shortened to fit the gap.
 * If `t` is inside an existing line, starts right after that line.
 * Returns null if there is less than 0.3s of free space.
 */
export function planAddAtPlayhead(
  lines: readonly CaptionLine[],
  t: number,
  total: number
): { t0: number; t1: number } | null {
  if (!Number.isFinite(total) || total < MIN_ADDED_CAPTION_SEC) return null;
  const sorted = [...lines].sort((a, b) => a.t0 - b.t0 || a.t1 - b.t1);
  let start = Math.max(0, Math.min(total, Number.isFinite(t) ? t : 0));

  for (const line of sorted) {
    if (line.t1 <= start + 0.001) continue;
    if (line.t0 <= start + 0.001 && start < line.t1) {
      start = line.t1;
      continue;
    }
    break;
  }

  let limit = total;
  for (const line of sorted) {
    if (line.t0 > start + 0.001) {
      limit = Math.min(total, line.t0);
      break;
    }
  }

  const gap = limit - start;
  if (gap < MIN_ADDED_CAPTION_SEC - 1e-6) return null;

  const end = Math.min(limit, start + DEFAULT_ADDED_CAPTION_SEC);
  return {
    t0: round3(start),
    t1: round3(end),
  };
}

/**
 * Steps a caption timing value by `delta`, snapped cleanly to 0.1s increments
 * while never violating `min` or `max`.
 */
export function nextTimingValue(
  current: number,
  delta: number,
  min: number,
  max: number
): number {
  const safeMin = Number.isFinite(min) ? min : 0;
  const safeMax = Number.isFinite(max) ? Math.max(safeMin, max) : safeMin;
  const base = Number.isFinite(current) ? current : safeMin;
  const step = Number.isFinite(delta) ? delta : 0;
  const raw = Math.round((base + step) * 10) / 10;
  if (raw <= safeMin) return round3(safeMin);
  if (raw >= safeMax) return round3(safeMax);
  return round3(raw);
}

/**
 * Computes valid start/end bounds for editing a caption line without overlapping
 * neighbors or going below 0.3s duration (when space allows).
 */
export function getLineTimingBounds(
  lines: readonly CaptionLine[],
  lineIndex: number,
  total: number
): { minStart: number; maxStart: number; minEnd: number; maxEnd: number } | null {
  const target = lines[lineIndex];
  if (!target || !Number.isFinite(total) || total <= 0) return null;
  const prevEnd = lineIndex > 0 ? lines[lineIndex - 1].t1 : 0;
  const nextStart =
    lineIndex < lines.length - 1 ? Math.min(total, lines[lineIndex + 1].t0) : total;
  const minSpan = Math.min(MIN_ADDED_CAPTION_SEC, Math.max(0.01, nextStart - prevEnd));
  return {
    minStart: round3(prevEnd),
    maxStart: round3(Math.max(prevEnd, target.t1 - minSpan)),
    minEnd: round3(Math.min(nextStart, target.t0 + minSpan)),
    maxEnd: round3(nextStart),
  };
}

/**
 * Returns true if a new edit with `key` at `nowMs` should reuse the previous
 * undo snapshot created for the same `lastKey` within `windowMs` (default 8s).
 */
export function shouldCoalesceUndo(
  lastKey: string | null | undefined,
  lastAtMs: number | null | undefined,
  key: string,
  nowMs: number,
  windowMs: number = DEFAULT_CAPTION_COALESCE_MS
): boolean {
  if (!key || !lastKey || lastKey !== key) return false;
  if (typeof lastAtMs !== 'number' || !Number.isFinite(lastAtMs)) return false;
  if (!Number.isFinite(nowMs) || !Number.isFinite(windowMs) || windowMs <= 0) return false;
  const elapsed = nowMs - lastAtMs;
  return elapsed >= 0 && elapsed <= windowMs;
}

/**
 * Formats seconds as `m:ss.s` for compact caption timing readouts.
 */
export function formatCaptionTime(sec: number): string {
  const safe = Number.isFinite(sec) ? Math.max(0, sec) : 0;
  const totalTenths = Math.round(safe * 10);
  const mins = Math.floor(totalTenths / 600);
  const remTenths = totalTenths % 600;
  const wholeSecs = Math.floor(remTenths / 10);
  const tenths = remTenths % 10;
  return `${mins}:${String(wholeSecs).padStart(2, '0')}.${tenths}`;
}
