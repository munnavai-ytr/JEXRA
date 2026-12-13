import { callGeminiJsonWithRecovery } from '../../services/engine/reliableGemini';
import { ANALYSIS_SAMPLE_RATE, buildMono16kWavBase64ForSync } from './audioIntake';
import type {
  LyricConfidence,
  LyricLineTiming,
  LyricWordTiming,
  MusicAnalysis,
  MusicLyricLanguage,
  MusicVocalPhrase,
} from './types';

export const MIN_LYRIC_LINE_SEC = 0.4;
export const LYRIC_SNAP_WINDOW_SEC = 0.6;
export const DEFAULT_TAP_REACTION_OFFSET_SEC = 0.25;
export const LYRIC_SYNC_TIMEOUT_MS = 45_000;

function round3(v: number): number {
  return Math.round(v * 1000) / 1000;
}

export function buildApproxWordsForLine(
  text: string,
  startSec: number,
  endSec: number
): LyricWordTiming[] {
  const words = text
    .trim()
    .split(/\s+/)
    .map((w) => w.trim())
    .filter(Boolean);
  if (words.length === 0) return [];

  const totalSpan = Math.max(0.05, endSec - startSec);
  const weights = words.map((w) => Math.max(1, Array.from(w).length));
  const totalWeight = weights.reduce((a, b) => a + b, 0);

  let cursor = startSec;
  return words.map((word, idx) => {
    const share = (weights[idx] / Math.max(1, totalWeight)) * totalSpan;
    const nextEnd = idx === words.length - 1 ? endSec : Math.min(endSec, cursor + share);
    const entry: LyricWordTiming = {
      text: word,
      start: round3(cursor),
      end: round3(Math.max(cursor, nextEnd)),
      approximate: true,
    };
    cursor = nextEnd;
    return entry;
  });
}

function findNearestAnchorWithin(
  targetSec: number,
  anchors: number[],
  maxDistSec: number
): { value: number; dist: number } | null {
  if (!anchors || anchors.length === 0) return null;
  let bestVal = targetSec;
  let bestDist = maxDistSec + 1;
  for (let i = 0; i < anchors.length; i++) {
    const d = Math.abs(anchors[i] - targetSec);
    if (d <= maxDistSec && d < bestDist) {
      bestDist = d;
      bestVal = anchors[i];
    }
  }
  return bestDist <= maxDistSec ? { value: bestVal, dist: bestDist } : null;
}

function overlapsVocalPhrase(
  start: number,
  end: number,
  vocalPhrases: MusicVocalPhrase[]
): boolean {
  for (const p of vocalPhrases) {
    const ovStart = Math.max(start, p.start);
    const ovEnd = Math.min(end, p.end);
    if (ovEnd - ovStart > 0.1) return true;
  }
  return false;
}

export interface RawAiLyricTimingItem {
  index: number;
  startSec: number;
  endSec: number;
}

export interface ValidateSnapStats {
  matchedCount: number;
  snappedCount: number;
  repairedCount: number;
  highCount: number;
  mediumCount: number;
  lowCount: number;
}

/**
 * Validates AI-returned lyric timings against `[0, durationSec]`, enforces monotonicity
 * and >= 0.4 s per line (where song duration allows), snaps starts to nearest vocal phrase
 * boundary or beat within 0.6 s, resolves overlaps, computes per-line confidence, and adds
 * character-proportional approximate word timings.
 */
export function validateAndSnapLyricTiming(params: {
  lines: string[];
  rawItems: RawAiLyricTimingItem[];
  durationSec: number;
  vocalPhrases?: MusicVocalPhrase[];
  beats?: number[];
}): { timing: LyricLineTiming[]; stats: ValidateSnapStats } {
  const { lines } = params;
  const durationSec = Math.max(0.5, Number.isFinite(params.durationSec) ? params.durationSec : 30);
  const n = lines.length;
  if (n === 0) {
    return {
      timing: [],
      stats: {
        matchedCount: 0,
        snappedCount: 0,
        repairedCount: 0,
        highCount: 0,
        mediumCount: 0,
        lowCount: 0,
      },
    };
  }

  const minLineDur = Math.min(MIN_LYRIC_LINE_SEC, (durationSec * 0.9) / Math.max(1, n));
  const vocalPhrases = params.vocalPhrases ?? [];
  const phraseStarts = vocalPhrases.map((p) => p.start);
  const beats = params.beats ?? [];

  const byIndex = new Map<number, RawAiLyricTimingItem>();
  for (const item of params.rawItems) {
    if (
      item &&
      typeof item.index === 'number' &&
      Number.isInteger(item.index) &&
      item.index >= 0 &&
      item.index < n &&
      Number.isFinite(item.startSec) &&
      Number.isFinite(item.endSec) &&
      !byIndex.has(item.index)
    ) {
      byIndex.set(item.index, item);
    }
  }

  let matchedCount = 0;
  let snappedCount = 0;
  let repairedCount = 0;

  interface WorkingLine {
    index: number;
    text: string;
    start: number;
    end: number;
    repaired: boolean;
    snappedDist: number;
    snapped: boolean;
  }

  const working: WorkingLine[] = [];

  for (let i = 0; i < n; i++) {
    const raw = byIndex.get(i);
    const hasValidRaw =
      Boolean(raw) &&
      raw!.startSec >= -0.25 &&
      raw!.startSec < durationSec &&
      raw!.endSec > raw!.startSec;

    if (hasValidRaw && raw) {
      matchedCount++;
      let start = Math.max(0, Math.min(durationSec - minLineDur, raw.startSec));
      let end = Math.max(start + minLineDur, Math.min(durationSec, raw.endSec));
      let snapped = false;
      let snappedDist = 0;

      // Snap start to nearest vocal phrase start first (within 0.6s), else beat (within 0.6s)
      const phraseSnap = findNearestAnchorWithin(start, phraseStarts, LYRIC_SNAP_WINDOW_SEC);
      const beatSnap = findNearestAnchorWithin(start, beats, LYRIC_SNAP_WINDOW_SEC);
      if (phraseSnap && (!beatSnap || phraseSnap.dist <= beatSnap.dist + 0.15)) {
        start = Math.max(0, Math.min(durationSec - minLineDur, phraseSnap.value));
        snapped = true;
        snappedDist = phraseSnap.dist;
        snappedCount++;
      } else if (beatSnap) {
        start = Math.max(0, Math.min(durationSec - minLineDur, beatSnap.value));
        snapped = true;
        snappedDist = beatSnap.dist;
        snappedCount++;
      }

      if (end < start + minLineDur) {
        end = Math.min(durationSec, start + minLineDur);
      }

      working.push({
        index: i,
        text: lines[i],
        start,
        end,
        repaired: false,
        snappedDist,
        snapped,
      });
    } else {
      repairedCount++;
      const fallbackStart = (i / n) * Math.max(minLineDur, durationSec - minLineDur);
      const fallbackEnd = Math.min(durationSec, ((i + 1) / n) * durationSec);
      working.push({
        index: i,
        text: lines[i],
        start: fallbackStart,
        end: Math.max(fallbackStart + minLineDur, fallbackEnd),
        repaired: true,
        snappedDist: 99,
        snapped: false,
      });
    }
  }

  // Forward pass: enforce strict monotonic starts and interpolate inverted raw lines
  for (let i = 0; i < n; i++) {
    const remainingMin = (n - 1 - i) * minLineDur;
    const maxStart = Math.max(0, durationSec - minLineDur - remainingMin);

    if (i > 0) {
      const prev = working[i - 1];
      const minAllowedStart = prev.start + minLineDur;
      if (working[i].start < minAllowedStart) {
        working[i].repaired = true;
        repairedCount++;
        working[i].start = minAllowedStart;
      }
    }
    if (working[i].start > maxStart) {
      working[i].start = maxStart;
      working[i].repaired = true;
    }
  }

  // End pass: clamp ends cleanly so there are zero overlaps and >= minLineDur per line
  for (let i = 0; i < n; i++) {
    const cur = working[i];
    const nextStart = i < n - 1 ? working[i + 1].start : durationSec;
    if (cur.end > nextStart) {
      cur.end = Math.max(cur.start + minLineDur, nextStart);
    }
    if (i < n - 1 && cur.end > working[i + 1].start) {
      // Shift next line start if clamping cur.end to minLineDur still overlapped
      working[i + 1].start = Math.min(
        durationSec - (n - 1 - i) * minLineDur,
        cur.end
      );
      working[i + 1].repaired = true;
    }
    if (cur.end - cur.start < minLineDur) {
      cur.end = Math.min(durationSec, cur.start + minLineDur);
    }
    if (cur.end > durationSec) {
      cur.end = durationSec;
      cur.start = Math.max(0, Math.min(cur.start, cur.end - minLineDur));
    }
  }

  // Re-ensure zero overlap from any tail clamping
  for (let i = n - 2; i >= 0; i--) {
    if (working[i].end > working[i + 1].start) {
      working[i].end = working[i + 1].start;
      if (working[i].end - working[i].start < minLineDur) {
        working[i].start = Math.max(
          i === 0 ? 0 : working[i - 1].start + minLineDur,
          working[i].end - minLineDur
        );
      }
    }
  }

  let highCount = 0;
  let mediumCount = 0;
  let lowCount = 0;

  const timing: LyricLineTiming[] = working.map((w) => {
    const start = round3(Math.max(0, w.start));
    const end = round3(Math.min(durationSec, Math.max(start + minLineDur, w.end)));
    const inVocal =
      vocalPhrases.length === 0 || overlapsVocalPhrase(start, end, vocalPhrases);

    let confidence: LyricConfidence;
    if (w.repaired) {
      confidence = 'low';
      lowCount++;
    } else if (inVocal && (!w.snapped || w.snappedDist <= 0.35)) {
      confidence = 'high';
      highCount++;
    } else if (w.snapped || inVocal) {
      confidence = 'medium';
      mediumCount++;
    } else {
      confidence = 'low';
      lowCount++;
    }

    return {
      index: w.index,
      text: w.text,
      start,
      end,
      confidence,
      words: buildApproxWordsForLine(w.text, start, end),
    };
  });

  return {
    timing,
    stats: {
      matchedCount,
      snappedCount,
      repairedCount,
      highCount,
      mediumCount,
      lowCount,
    },
  };
}

/**
 * Guaranteed local seed timeline when user skips/fails auto sync before tapping.
 */
export function createSeededFallbackLyricTiming(
  lines: string[],
  durationSec: number,
  analysis?: MusicAnalysis | null
): LyricLineTiming[] {
  const n = lines.length;
  if (n === 0) return [];
  const duration = Math.max(1, durationSec);
  const phrases = analysis?.vocalPhrases ?? [];
  const activeStart =
    phrases.length > 0 ? Math.max(0, phrases[0].start) : Math.min(1, duration * 0.05);
  const activeEnd =
    phrases.length > 0
      ? Math.min(duration, phrases[phrases.length - 1].end)
      : Math.max(activeStart + 1, duration * 0.95);
  const span = Math.max(n * MIN_LYRIC_LINE_SEC, activeEnd - activeStart);

  const rawItems: RawAiLyricTimingItem[] = lines.map((_, idx) => ({
    index: idx,
    startSec: activeStart + (idx / n) * span,
    endSec: activeStart + ((idx + 1) / n) * span,
  }));

  const validated = validateAndSnapLyricTiming({
    lines,
    rawItems,
    durationSec: duration,
    vocalPhrases: phrases,
    beats: analysis?.beats ?? [],
  });

  return validated.timing.map((item) => ({
    ...item,
    confidence: 'low',
  }));
}

/**
 * Tap-to-sync pure math: subtracts adjustable reaction offset (default 0.25s),
 * fills end times from next line starts and detected vocalPhrase ends,
 * preserves >= 0.4s per line and monotonic ordering.
 */
export function computeTapSyncTimings(params: {
  lines: string[];
  tappedStarts: Array<number | null | undefined>;
  durationSec: number;
  reactionOffsetSec?: number;
  vocalPhrases?: MusicVocalPhrase[];
}): LyricLineTiming[] {
  const { lines, tappedStarts } = params;
  const durationSec = Math.max(0.5, Number.isFinite(params.durationSec) ? params.durationSec : 30);
  const reactionOffset = Math.max(
    0,
    Math.min(1.0, params.reactionOffsetSec ?? DEFAULT_TAP_REACTION_OFFSET_SEC)
  );
  const vocalPhrases = params.vocalPhrases ?? [];
  const n = lines.length;
  if (n === 0) return [];

  const minLineDur = Math.min(MIN_LYRIC_LINE_SEC, (durationSec * 0.9) / Math.max(1, n));
  const adjustedStarts: number[] = [];

  for (let i = 0; i < n; i++) {
    const raw = tappedStarts[i];
    let s: number;
    if (typeof raw === 'number' && Number.isFinite(raw)) {
      s = Math.max(0, raw - reactionOffset);
    } else if (i === 0) {
      s = 0;
    } else {
      const prev = adjustedStarts[i - 1];
      const remaining = Math.max(minLineDur, durationSec - prev);
      s = prev + remaining / (n - i + 1);
    }

    if (i > 0 && s < adjustedStarts[i - 1] + minLineDur) {
      s = adjustedStarts[i - 1] + minLineDur;
    }
    const maxAllowed = Math.max(0, durationSec - (n - i) * minLineDur);
    adjustedStarts.push(Math.min(maxAllowed, s));
  }

  return lines.map((text, i) => {
    const start = round3(adjustedStarts[i]);
    const nextStart = i < n - 1 ? adjustedStarts[i + 1] : durationSec;
    let end = Math.max(start + minLineDur, nextStart);

    // If a vocal phrase clearly concludes well before the next line, trim instrumental tail
    const matchingPhrase = vocalPhrases.find(
      (p) => p.start <= start + 0.5 && p.end >= start + minLineDur
    );
    if (
      matchingPhrase &&
      matchingPhrase.end >= start + minLineDur &&
      matchingPhrase.end < nextStart - 0.2
    ) {
      end = matchingPhrase.end;
    }

    end = round3(Math.min(durationSec, Math.max(start + minLineDur, end)));
    const wasTapped = typeof tappedStarts[i] === 'number' && Number.isFinite(tappedStarts[i]);
    return {
      index: i,
      text,
      start,
      end,
      confidence: wasTapped ? 'high' : 'low',
      words: buildApproxWordsForLine(text, start, end),
    };
  });
}

/**
 * Updates a line's start time (e.g. from "Set to current time" or +/- 0.1s nudge)
 * while preserving monotonic order and >= 0.4s line length.
 */
export function adjustLyricLineStart(
  timing: LyricLineTiming[],
  lineIndex: number,
  targetStartSec: number,
  durationSec: number
): LyricLineTiming[] {
  const n = timing.length;
  if (lineIndex < 0 || lineIndex >= n) return timing;
  const minLineDur = Math.min(MIN_LYRIC_LINE_SEC, (durationSec * 0.9) / Math.max(1, n));

  const next = timing.map((t) => ({ ...t }));
  const prevStart = lineIndex > 0 ? next[lineIndex - 1].start + minLineDur : 0;
  const maxStart =
    lineIndex < n - 1
      ? Math.max(prevStart, next[lineIndex + 1].start - minLineDur)
      : Math.max(prevStart, durationSec - minLineDur);

  const clampedStart = round3(Math.max(prevStart, Math.min(maxStart, targetStartSec)));
  const cur = next[lineIndex];
  const oldDur = Math.max(minLineDur, cur.end - cur.start);
  const nextLineBoundary = lineIndex < n - 1 ? next[lineIndex + 1].start : durationSec;

  cur.start = clampedStart;
  cur.end = round3(
    Math.min(
      nextLineBoundary,
      Math.max(clampedStart + minLineDur, clampedStart + oldDur)
    )
  );
  cur.confidence = 'high';
  cur.words = buildApproxWordsForLine(cur.text, cur.start, cur.end);

  if (lineIndex > 0 && next[lineIndex - 1].end > cur.start) {
    const prev = next[lineIndex - 1];
    prev.end = round3(Math.max(prev.start + minLineDur, cur.start));
    prev.words = buildApproxWordsForLine(prev.text, prev.start, prev.end);
  }

  return next;
}

const LYRIC_SYNC_SCHEMA: Record<string, unknown> = {
  type: 'object',
  properties: {
    lines: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          index: { type: 'integer' },
          startSec: { type: 'number' },
          endSec: { type: 'number' },
        },
        required: ['index', 'startSec', 'endSec'],
      },
    },
  },
  required: ['lines'],
};

function extractRawTimingItems(parsed: unknown): RawAiLyricTimingItem[] {
  const list = Array.isArray(parsed)
    ? parsed
    : parsed && typeof parsed === 'object' && Array.isArray((parsed as { lines?: unknown[] }).lines)
      ? (parsed as { lines: unknown[] }).lines
      : null;
  if (!list) {
    throw new Error('Lyric sync response missing lines array.');
  }
  return list
    .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object'))
    .map((item) => ({
      index: Number(item.index),
      startSec: Number(item.startSec),
      endSec: Number(item.endSec),
    }))
    .filter(
      (item) =>
        Number.isInteger(item.index) &&
        Number.isFinite(item.startSec) &&
        Number.isFinite(item.endSec)
    );
}

export type AutoLyricSyncResult =
  | {
      ok: true;
      timing: LyricLineTiming[];
      stats: ValidateSnapStats;
      modelUsed: string;
    }
  | {
      ok: false;
      reason: 'audio_too_large' | 'ai_error' | 'empty_lyrics';
      message: string;
      fallbackToTap: boolean;
    };

export async function autoSyncLyricsWithGemini(params: {
  lines: string[];
  durationSec: number;
  mono22k: Float32Array;
  sampleRate?: number;
  analysis: MusicAnalysis;
  language?: MusicLyricLanguage;
  model?: string;
  signal?: AbortSignal;
}): Promise<AutoLyricSyncResult> {
  if (!params.lines || params.lines.length === 0) {
    return {
      ok: false,
      reason: 'empty_lyrics',
      message: 'No lyrics to sync.',
      fallbackToTap: false,
    };
  }

  const wav = buildMono16kWavBase64ForSync(
    params.mono22k,
    params.sampleRate ?? ANALYSIS_SAMPLE_RATE
  );
  if (!wav.ok) {
    return {
      ok: false,
      reason: 'audio_too_large',
      message:
        'This song is too long for automatic inline upload. Use Tap to sync to time your lyrics in real time.',
      fallbackToTap: true,
    };
  }

  const controller = new AbortController();
  const timer = setTimeout(() => {
    controller.abort(new DOMException('Lyric sync timed out', 'TimeoutError'));
  }, LYRIC_SYNC_TIMEOUT_MS);

  const onAbort = () => {
    controller.abort(params.signal?.reason ?? new DOMException('Aborted', 'AbortError'));
  };
  if (params.signal) {
    if (params.signal.aborted) onAbort();
    else params.signal.addEventListener('abort', onAbort, { once: true });
  }

  try {
    const indexedLines = params.lines
      .map((line, i) => `${i}: ${line}`)
      .join('\n');

    const prompt = `Listen carefully to the song audio (total duration: ${params.durationSec.toFixed(2)} seconds, language hint: ${params.language ?? 'unknown'}) and align every numbered lyric line below to when it is sung.

LYRIC LINES:
${indexedLines}

Return JSON object { "lines": [{ "index": number, "startSec": number, "endSec": number }] } containing ALL ${params.lines.length} indices from 0 to ${params.lines.length - 1}, strictly ordered in time within [0, ${params.durationSec.toFixed(2)}].`;

    const res = await callGeminiJsonWithRecovery<RawAiLyricTimingItem[]>({
      label: 'music-lyric-sync',
      prompt,
      systemInstruction:
        'You align sung song lyrics to exact audio timestamps in seconds. Output valid JSON only.',
      model: params.model,
      maxOutputTokens: 4096,
      temperature: 0.1,
      responseSchema: LYRIC_SYNC_SCHEMA,
      parts: [
        {
          inlineData: {
            mimeType: wav.mimeType,
            data: wav.base64,
          },
        },
        { text: prompt },
      ],
      signal: controller.signal,
      suppressToast: true,
      validate: extractRawTimingItems,
    });

    const validated = validateAndSnapLyricTiming({
      lines: params.lines,
      rawItems: res.data,
      durationSec: params.durationSec,
      vocalPhrases: params.analysis.vocalPhrases,
      beats: params.analysis.beats,
    });

    return {
      ok: true,
      timing: validated.timing,
      stats: validated.stats,
      modelUsed: res.modelUsed,
    };
  } catch (err) {
    if (params.signal?.aborted) {
      throw err instanceof DOMException && err.name === 'AbortError'
        ? err
        : new DOMException('Aborted', 'AbortError');
    }
    const msg =
      err instanceof Error ? err.message : 'Automatic lyric sync could not finish.';
    return {
      ok: false,
      reason: 'ai_error',
      message: msg,
      fallbackToTap: true,
    };
  } finally {
    clearTimeout(timer);
    params.signal?.removeEventListener('abort', onAbort);
  }
}
