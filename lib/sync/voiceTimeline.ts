import { z } from 'zod';
import {
  type DetectedLanguage,
  detectLanguageByUnicode,
  stripScriptTimestamps,
} from '@/lib/engine/analysis';

export const SYNC_TOLERANCE_SEC = 0.15;
export const VOICE_WINDOW_SEC = 0.02; // 20ms RMS analysis windows
export const VOICE_MERGE_GAP_SEC = 0.18; // merge silence gaps < 180ms
export const VOICE_MIN_SEGMENT_SEC = 0.12; // ignore speech bursts < 120ms

export interface VoiceSegment {
  start: number;
  end: number;
}

export interface VoicePause {
  start: number;
  end: number;
}

export interface VoiceAnalysisResult {
  segments: VoiceSegment[];
  pauses: VoicePause[];
  duration: number;
  noiseFloorRms: number;
  thresholdRms: number;
}

export interface VoiceTimelineWord {
  text: string;
  start: number;
  end: number;
  approximate: true;
}

export interface VoiceTimelineSentence {
  index: number;
  text: string;
  start: number;
  end: number;
  confidence: 'high' | 'medium' | 'low';
  words?: VoiceTimelineSentenceWordList[number][];
}

type VoiceTimelineSentenceWordList = VoiceTimelineWord[];

export interface VoiceTimeline {
  schemaVersion: 1;
  duration: number;
  source: 'voice' | 'script';
  sentences: VoiceTimelineSentence[];
  pauses: VoicePause[];
}

export const VoiceTimelineWordSchema = z.object({
  text: z.string(),
  start: z.number().min(0),
  end: z.number().min(0),
  approximate: z.literal(true),
});

export const VoiceTimelineSentenceSchema = z.object({
  index: z.number().int().min(0),
  text: z.string(),
  start: z.number().min(0),
  end: z.number().min(0),
  confidence: z.enum(['high', 'medium', 'low']),
  words: z.array(VoiceTimelineWordSchema).optional(),
});

export const VoicePauseSchema = z.object({
  start: z.number().min(0),
  end: z.number().min(0),
});

export const VoiceTimelineSchema = z.object({
  schemaVersion: z.literal(1),
  duration: z.number().positive(),
  source: z.enum(['voice', 'script']),
  sentences: z.array(VoiceTimelineSentenceSchema),
  pauses: z.array(VoicePauseSchema),
});

export interface SyncSceneDrift {
  sceneId: string;
  label?: string;
  start: number;
  end: number;
  nearestStartBoundary: number;
  nearestEndBoundary: number;
  startDriftSec: number;
  endDriftSec: number;
  maxDriftSec: number;
  withinTolerance: boolean;
}

export interface SyncCheckResult {
  pass: boolean;
  toleranceSec: number;
  timelineDurationSec: number;
  totalSceneDurationSec: number;
  voiceDurationSec?: number;
  totalDurationDriftSec: number;
  voiceDurationDriftSec?: number;
  maxBoundaryDriftSec: number;
  sceneDrifts: SyncSceneDrift[];
  violations: string[];
  summary: string;
}

function roundTime(sec: number): number {
  if (!Number.isFinite(sec) || sec <= 0) return 0;
  return Number(sec.toFixed(3));
}

function clamp(val: number, min: number, max: number): number {
  if (!Number.isFinite(val)) return min;
  return Math.min(max, Math.max(min, val));
}

function percentile(sorted: number[], p: number): number {
  if (sorted.length === 0) return 0;
  const idx = clamp(p, 0, 1) * (sorted.length - 1);
  const lo = Math.floor(idx);
  const hi = Math.ceil(idx);
  if (lo === hi) return sorted[lo];
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (idx - lo);
}

/**
 * Pure deterministic PCM acoustic speech/silence detector using 20ms RMS windows,
 * adaptive noise-floor percentile thresholding, <180ms gap merging, and <120ms filtering.
 */
export function analyzeAudioPcm(
  samples: Float32Array | number[],
  sampleRate: number
): VoiceAnalysisResult {
  const safeRate = Number.isFinite(sampleRate) && sampleRate > 0 ? sampleRate : 24000;
  const totalSamples = samples.length;
  const duration = roundTime(totalSamples / safeRate);

  if (totalSamples === 0 || duration <= 0) {
    return {
      segments: [],
      pauses: [],
      duration: 0,
      noiseFloorRms: 0,
      thresholdRms: 0,
    };
  }

  const windowSamples = Math.max(1, Math.round(safeRate * VOICE_WINDOW_SEC));
  const windowRms: number[] = [];
  const windowStarts: number[] = [];
  const windowEnds: number[] = [];

  for (let offset = 0; offset < totalSamples; offset += windowSamples) {
    const end = Math.min(totalSamples, offset + windowSamples);
    let sumSq = 0;
    for (let i = offset; i < end; i++) {
      const s = samples[i];
      sumSq += s * s;
    }
    const rms = Math.sqrt(sumSq / Math.max(1, end - offset));
    windowRms.push(rms);
    windowStarts.push(offset / safeRate);
    windowEnds.push(end / safeRate);
  }

  const sorted = [...windowRms].sort((a, b) => a - b);
  const maxRms = sorted[sorted.length - 1] ?? 0;

  if (maxRms < 1e-4) {
    return {
      segments: [],
      pauses: duration >= 0.05 ? [{ start: 0, end: duration }] : [],
      duration,
      noiseFloorRms: roundTime(maxRms),
      thresholdRms: 0.005,
    };
  }

  const p10 = percentile(sorted, 0.1);
  const p20 = percentile(sorted, 0.2);
  const p90 = percentile(sorted, 0.9);

  // If almost the entire buffer has high energy (continuous speech with tiny pauses),
  // p10 can sit inside speech; guard against setting the noise floor too high.
  const effectiveNoiseFloor =
    p90 > 0.01 && p10 > p90 * 0.35 ? Math.min(p10 * 0.35, 0.012) : p10;

  const dynamicRange = Math.max(0, p90 - effectiveNoiseFloor);
  let thresholdRms = Math.max(
    effectiveNoiseFloor * 2.4,
    effectiveNoiseFloor + dynamicRange * 0.15,
    0.004
  );
  // Never push threshold above active speech reference unless the whole clip is pure low-level noise
  if (p90 > effectiveNoiseFloor * 1.4) {
    thresholdRms = Math.min(thresholdRms, Math.max(0.004, p90 * 0.55));
  }

  // Raw active windows
  const rawIntervals: VoiceSegment[] = [];
  let inSpeech = false;
  let segStart = 0;

  for (let i = 0; i < windowRms.length; i++) {
    const active = windowRms[i] >= thresholdRms;
    if (active && !inSpeech) {
      inSpeech = true;
      segStart = windowStarts[i];
    } else if (!active && inSpeech) {
      inSpeech = false;
      rawIntervals.push({ start: segStart, end: windowEnds[i - 1] });
    }
  }
  if (inSpeech) {
    rawIntervals.push({ start: segStart, end: duration });
  }

  // Merge gaps shorter than 180ms
  const merged: VoiceSegment[] = [];
  for (const seg of rawIntervals) {
    if (merged.length === 0) {
      merged.push({ start: seg.start, end: seg.end });
      continue;
    }
    const prev = merged[merged.length - 1];
    if (seg.start - prev.end < VOICE_MERGE_GAP_SEC) {
      prev.end = Math.max(prev.end, seg.end);
    } else {
      merged.push({ start: seg.start, end: seg.end });
    }
  }

  // Ignore segments shorter than 120ms and round cleanly
  const segments: VoiceSegment[] = merged
    .filter((seg) => seg.end - seg.start >= VOICE_MIN_SEGMENT_SEC)
    .map((seg) => ({
      start: roundTime(clamp(seg.start, 0, duration)),
      end: roundTime(clamp(seg.end, 0, duration)),
    }))
    .filter((seg) => seg.end > seg.start);

  // Derive complement pauses >= 40ms
  const pauses: VoicePause[] = [];
  let cursor = 0;
  for (const seg of segments) {
    if (seg.start - cursor >= 0.04) {
      pauses.push({ start: roundTime(cursor), end: roundTime(seg.start) });
    }
    cursor = Math.max(cursor, seg.end);
  }
  if (duration - cursor >= 0.04) {
    pauses.push({ start: roundTime(cursor), end: roundTime(duration) });
  }

  return {
    segments,
    pauses,
    duration,
    noiseFloorRms: Number(p20.toFixed(5)),
    thresholdRms: Number(thresholdRms.toFixed(5)),
  };
}

/**
 * Mixes multi-channel WebAudio AudioBuffer to mono and analyzes speech segments + pauses.
 */
export function analyzeVoice(audioBuffer: AudioBuffer): VoiceAnalysisResult {
  const channels = Math.max(1, audioBuffer.numberOfChannels || 1);
  const length = audioBuffer.length || 0;
  if (length === 0) {
    return analyzeAudioPcm(new Float32Array(0), audioBuffer.sampleRate || 24000);
  }
  if (channels === 1) {
    return analyzeAudioPcm(audioBuffer.getChannelData(0), audioBuffer.sampleRate);
  }
  const mono = new Float32Array(length);
  for (let ch = 0; ch < channels; ch++) {
    const chData = audioBuffer.getChannelData(ch);
    for (let i = 0; i < length; i++) {
      mono[i] += chData[i] / channels;
    }
  }
  return analyzeAudioPcm(mono, audioBuffer.sampleRate);
}

/**
 * Splits English, Bengali, Hindi, and Arabic scripts into clean speakable sentences.
 */
export function splitScriptIntoSentences(rawText: string): string[] {
  const cleaned = stripScriptTimestamps(rawText || '').text;
  if (!cleaned) return [];

  const out: string[] = [];
  const lines = cleaned
    .split(/\r?\n+/)
    .map((l) => l.trim())
    .filter(Boolean);

  for (const line of lines) {
    // Protect decimals (12.5) and ellipsis while splitting on . ! ? । ॥ ؟
    let start = 0;
    for (let i = 0; i < line.length; i++) {
      const ch = line[i];
      if (ch === '.' || ch === '!' || ch === '?' || ch === '।' || ch === '॥' || ch === '؟') {
        if (ch === '.') {
          const prev = i > 0 ? line[i - 1] : '';
          const next = i + 1 < line.length ? line[i + 1] : '';
          if (/\d/.test(prev) && /\d/.test(next)) continue;
          if (next === '.') continue;
          if (/[A-Za-z0-9]/.test(prev) && /[A-Za-z0-9]/.test(next)) continue;
        }
        let cursor = i + 1;
        while (cursor < line.length && /["'”’)\]]/.test(line[cursor])) {
          cursor += 1;
        }
        const piece = line.slice(start, cursor).trim();
        if (piece) out.push(piece);
        while (cursor < line.length && /\s/.test(line[cursor])) {
          cursor += 1;
        }
        start = cursor;
        i = cursor - 1;
      }
    }
    const tail = line.slice(start).trim();
    if (tail) out.push(tail);
  }

  return out;
}

function buildApproximateWords(
  sentenceText: string,
  start: number,
  end: number
): VoiceTimelineWord[] {
  const tokens = sentenceText.trim().split(/\s+/).filter(Boolean);
  if (tokens.length === 0) return [];
  const totalDur = Math.max(0.01, end - start);
  const weights = tokens.map((tok) => Math.max(2, tok.replace(/[.,!?।॥؟"']/g, '').length + 1));
  const totalWeight = weights.reduce((a, b) => a + b, 0) || tokens.length;

  const words: VoiceTimelineWord[] = [];
  let cursor = start;
  for (let i = 0; i < tokens.length; i++) {
    const isLast = i === tokens.length - 1;
    const wDur = isLast ? Math.max(0.005, end - cursor) : (totalDur * weights[i]) / totalWeight;
    const wStart = roundTime(cursor);
    const wEnd = isLast ? roundTime(end) : roundTime(Math.min(end, cursor + wDur));
    words.push({
      text: tokens[i],
      start: wStart,
      end: Math.max(wStart, wEnd),
      approximate: true,
    });
    cursor = wEnd;
  }
  return words;
}

function derivePausesFromSegments(
  segments: VoiceSegment[],
  duration: number
): VoicePause[] {
  const pauses: VoicePause[] = [];
  let cursor = 0;
  for (const seg of segments) {
    const sStart = clamp(seg.start, 0, duration);
    const sEnd = clamp(seg.end, sStart, duration);
    if (sStart - cursor >= 0.04) {
      pauses.push({ start: roundTime(cursor), end: roundTime(sStart) });
    }
    cursor = Math.max(cursor, sEnd);
  }
  if (duration - cursor >= 0.04) {
    pauses.push({ start: roundTime(cursor), end: roundTime(duration) });
  }
  return pauses;
}

function charWeightForSentence(text: string): number {
  const compact = text.replace(/\s+/g, '');
  const punctBonus = (text.match(/[,;—–:]/g)?.length ?? 0) * 3;
  return Math.max(4, compact.length + punctBonus);
}

/**
 * Deterministically maps script sentences to analyzed speech segments.
 * - Equal counts -> 1:1 segment mapping with boundaries placed cleanly at real pause midpoints.
 * - Unequal counts -> character-weighted distribution snapping internal boundaries to nearest real pauses.
 * - Zero gaps and zero overlaps across [0, duration].
 */
export function alignScript(
  sentences: string[],
  segments: VoiceSegment[],
  duration: number,
  opts?: { pauses?: VoicePause[] }
): VoiceTimeline {
  const cleanSentences = sentences.map((s) => s.trim()).filter(Boolean);
  const safeDuration = Math.max(0.5, roundTime(duration));
  const cleanSegments = [...segments]
    .map((s) => ({
      start: roundTime(clamp(s.start, 0, safeDuration)),
      end: roundTime(clamp(s.end, 0, safeDuration)),
    }))
    .filter((s) => s.end > s.start)
    .sort((a, b) => a.start - b.start);

  const pauses = opts?.pauses
    ? opts.pauses
        .map((p) => ({
          start: roundTime(clamp(p.start, 0, safeDuration)),
          end: roundTime(clamp(p.end, 0, safeDuration)),
        }))
        .filter((p) => p.end > p.start)
    : derivePausesFromSegments(cleanSegments, safeDuration);

  if (cleanSentences.length === 0) {
    return {
      schemaVersion: 1,
      duration: safeDuration,
      source: 'voice',
      sentences: [],
      pauses,
    };
  }

  const n = cleanSentences.length;
  const boundaries: number[] = new Array(n + 1);
  boundaries[0] = 0;
  boundaries[n] = safeDuration;

  let confidenceList: Array<'high' | 'medium' | 'low'>;

  if (n === 1) {
    confidenceList = [cleanSegments.length > 0 ? 'high' : 'low'];
  } else if (cleanSegments.length === n) {
    // 1:1 match: place each internal cut at the exact midpoint of the pause between segments[i] and segments[i+1]
    for (let i = 0; i < n - 1; i++) {
      const gapMid = (cleanSegments[i].end + cleanSegments[i + 1].start) * 0.5;
      boundaries[i + 1] = roundTime(
        clamp(gapMid, boundaries[i] + 0.05, safeDuration - (n - 1 - i) * 0.05)
      );
    }
    confidenceList = new Array(n).fill('high');
  } else {
    // Character-weighted distribution across speech window [firstSegStart..lastSegEnd] or [0..duration],
    // snapping internal cuts to nearest real pause midpoint.
    const weights = cleanSentences.map(charWeightForSentence);
    const totalWeight = weights.reduce((a, b) => a + b, 0) || n;

    const speechSpanStart = cleanSegments.length > 0 ? cleanSegments[0].start : 0;
    const speechSpanEnd =
      cleanSegments.length > 0 ? cleanSegments[cleanSegments.length - 1].end : safeDuration;
    const activeSpan = Math.max(0.5, speechSpanEnd - speechSpanStart);

    // Internal pause candidates (exclude leading/trailing silence)
    const internalPauseMids: number[] = [];
    for (let i = 0; i < cleanSegments.length - 1; i++) {
      internalPauseMids.push((cleanSegments[i].end + cleanSegments[i + 1].start) * 0.5);
    }
    for (const p of pauses) {
      if (p.start > 0.08 && p.end < safeDuration - 0.08) {
        const mid = (p.start + p.end) * 0.5;
        if (!internalPauseMids.some((m) => Math.abs(m - mid) < 0.05)) {
          internalPauseMids.push(mid);
        }
      }
    }
    internalPauseMids.sort((a, b) => a - b);

    const avgDur = safeDuration / n;
    const snapRadius = Math.max(0.8, Math.min(3.0, avgDur * 0.9));
    let cumWeight = 0;
    let snappedCount = 0;
    const usedPauseIndices = new Set<number>();

    for (let i = 0; i < n - 1; i++) {
      cumWeight += weights[i];
      const frac = cumWeight / totalWeight;
      const ideal = speechSpanStart + activeSpan * frac;
      const minBound = boundaries[i] + 0.25;
      const maxBound = safeDuration - (n - 1 - i) * 0.25;

      let chosen = clamp(ideal, minBound, maxBound);
      let bestIdx = -1;
      let bestDist = snapRadius;

      for (let pIdx = 0; pIdx < internalPauseMids.length; pIdx++) {
        if (usedPauseIndices.has(pIdx)) continue;
        const cand = internalPauseMids[pIdx];
        if (cand < minBound || cand > maxBound) continue;
        const dist = Math.abs(cand - ideal);
        if (dist <= bestDist) {
          bestDist = dist;
          bestIdx = pIdx;
        }
      }

      if (bestIdx >= 0) {
        chosen = internalPauseMids[bestIdx];
        usedPauseIndices.add(bestIdx);
        snappedCount += 1;
      }

      boundaries[i + 1] = roundTime(chosen);
    }

    const snapRatio = n > 1 ? snappedCount / (n - 1) : 1;
    const conf: 'medium' | 'low' =
      cleanSegments.length === 0
        ? 'low'
        : snapRatio >= 0.45 || Math.abs(cleanSegments.length - n) <= Math.ceil(n * 0.5)
          ? 'medium'
          : 'low';
    confidenceList = new Array(n).fill(conf);
  }

  // Final pass guarantees zero gaps, zero overlaps, exact [0, safeDuration] coverage
  const timelineSentences: VoiceTimelineSentence[] = [];
  for (let i = 0; i < n; i++) {
    const start = i === 0 ? 0 : timelineSentences[i - 1].end;
    const rawEnd = i === n - 1 ? safeDuration : Math.max(start + 0.05, boundaries[i + 1]);
    const end = i === n - 1 ? safeDuration : Math.min(safeDuration - (n - 1 - i) * 0.05, rawEnd);
    const roundedEnd = i === n - 1 ? safeDuration : roundTime(end);
    timelineSentences.push({
      index: i,
      text: cleanSentences[i],
      start,
      end: Math.max(start, roundedEnd),
      confidence: confidenceList[i],
      words: buildApproximateWords(cleanSentences[i], start, Math.max(start, roundedEnd)),
    });
  }

  return {
    schemaVersion: 1,
    duration: safeDuration,
    source: 'voice',
    sentences: timelineSentences,
    pauses,
  };
}

/**
 * Returns language-specific estimated speaking rate (words/sec) for script-only estimation.
 * Bengali (`bn`) speaks slightly fewer whitespace words/sec than English (`en`) due to heavier syllable density.
 */
export function getSpeakingRateWordsPerSec(language: DetectedLanguage): number {
  switch (language) {
    case 'bn':
      return 1.95;
    case 'ar':
      return 2.0;
    case 'hi':
      return 2.2;
    case 'en':
    default:
      return 2.55;
  }
}

export function getSpeakingRateCharsPerSec(language: DetectedLanguage): number {
  switch (language) {
    case 'bn':
      return 11.2;
    case 'ar':
      return 11.5;
    case 'hi':
      return 12.2;
    case 'en':
    default:
      return 14.8;
  }
}

/**
 * Deterministic fallback timeline built strictly from script text when no voice audio is available.
 * Uses distinct speaking rates for Bengali vs English and covers [0, duration] with zero gaps/overlaps.
 */
export function buildScriptOnlyTimeline(params: {
  text?: string;
  sentences?: string[];
  language?: DetectedLanguage;
  targetDuration?: number;
}): VoiceTimeline {
  const explicitSentences = (params.sentences ?? []).map((s) => s.trim()).filter(Boolean);
  const sentences =
    explicitSentences.length > 0
      ? explicitSentences
      : splitScriptIntoSentences(params.text || '');

  const joined = sentences.join(' ') || params.text || '';
  const language = params.language ?? detectLanguageByUnicode(joined);
  const wps = getSpeakingRateWordsPerSec(language);
  const cps = getSpeakingRateCharsPerSec(language);

  if (sentences.length === 0) {
    const dur = Math.max(1, roundTime(params.targetDuration ?? 30));
    return {
      schemaVersion: 1,
      duration: dur,
      source: 'script',
      sentences: [],
      pauses: [],
    };
  }

  const estimatedDurs = sentences.map((s) => {
    const words = s.split(/\s+/).filter(Boolean).length;
    const chars = s.replace(/\s+/g, '').length;
    const wordEst = words / wps;
    const charEst = chars / cps;
    const blended = Math.max(1.2, wordEst * 0.55 + charEst * 0.45 + 0.25);
    return blended;
  });

  const naturalTotal = estimatedDurs.reduce((a, b) => a + b, 0);
  const totalDuration =
    typeof params.targetDuration === 'number' &&
    Number.isFinite(params.targetDuration) &&
    params.targetDuration >= 1
      ? roundTime(params.targetDuration)
      : Math.max(2, roundTime(naturalTotal));

  const scale = naturalTotal > 0 ? totalDuration / naturalTotal : 1;
  const outSentences: VoiceTimelineSentence[] = [];
  let cursor = 0;

  for (let i = 0; i < sentences.length; i++) {
    const isLast = i === sentences.length - 1;
    const start = roundTime(cursor);
    const rawEnd = isLast ? totalDuration : roundTime(cursor + estimatedDurs[i] * scale);
    const minEnd = start + 0.25;
    const maxEnd = totalDuration - (sentences.length - 1 - i) * 0.25;
    const end = isLast
      ? totalDuration
      : roundTime(clamp(rawEnd, minEnd, Math.max(minEnd, maxEnd)));

    outSentences.push({
      index: i,
      text: sentences[i],
      start,
      end: Math.max(start, end),
      confidence:
        params.targetDuration && Math.abs(naturalTotal - totalDuration) > naturalTotal * 0.45
          ? 'low'
          : 'medium',
      words: buildApproximateWords(sentences[i], start, Math.max(start, end)),
    });
    cursor = Math.max(start, end);
  }

  return {
    schemaVersion: 1,
    duration: totalDuration,
    source: 'script',
    sentences: outSentences,
    pauses: [],
  };
}

/**
 * Stable deterministic hash of a VoiceTimeline for checkpoint invalidation.
 */
export function computeTimelineHash(timeline?: VoiceTimeline | null): string | undefined {
  if (!timeline) return undefined;
  const compact = {
    v: timeline.schemaVersion,
    src: timeline.source,
    dur: roundTime(timeline.duration),
    s: timeline.sentences.map((s) => [roundTime(s.start), roundTime(s.end), s.text]),
    p: timeline.pauses.map((p) => [roundTime(p.start), roundTime(p.end)]),
  };
  const str = JSON.stringify(compact);
  let h1 = 0xdeadbeef ^ str.length;
  let h2 = 0x41c6ce57 ^ str.length;
  for (let i = 0; i < str.length; i++) {
    const ch = str.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return `${(h2 >>> 0).toString(16).padStart(8, '0')}${(h1 >>> 0).toString(16).padStart(8, '0')}`;
}

export function getTimelineBoundaryPoints(timeline: VoiceTimeline): number[] {
  const pts = new Set<number>([0, roundTime(timeline.duration)]);
  for (const s of timeline.sentences) {
    pts.add(roundTime(s.start));
    pts.add(roundTime(s.end));
  }
  return Array.from(pts).sort((a, b) => a - b);
}

function findNearestBoundary(value: number, boundaries: number[]): { boundary: number; drift: number } {
  let bestB = boundaries[0] ?? 0;
  let bestDist = Infinity;
  for (const b of boundaries) {
    const d = Math.abs(value - b);
    if (d < bestDist) {
      bestDist = d;
      bestB = b;
    }
  }
  return { boundary: bestB, drift: roundTime(bestDist) };
}

/**
 * Deterministic sync verification command (`sync-check`):
 * verifies total duration alignment and per-scene boundary drift against `VoiceTimeline`.
 */
export function runSyncCheck(params: {
  timeline: VoiceTimeline;
  scenes: Array<{ id?: string; label?: string; start: number; end: number }>;
  voiceDurationSec?: number;
  toleranceSec?: number;
}): SyncCheckResult {
  const toleranceSec = params.toleranceSec ?? SYNC_TOLERANCE_SEC;
  const { timeline, scenes } = params;
  const boundaries = getTimelineBoundaryPoints(timeline);
  const timelineDurationSec = roundTime(timeline.duration);
  const totalSceneDurationSec =
    scenes.length > 0 ? roundTime(scenes[scenes.length - 1].end - scenes[0].start) : 0;
  const totalDurationDriftSec = roundTime(Math.abs(totalSceneDurationSec - timelineDurationSec));
  const voiceDurationDriftSec =
    typeof params.voiceDurationSec === 'number' && Number.isFinite(params.voiceDurationSec)
      ? roundTime(Math.abs(totalSceneDurationSec - params.voiceDurationSec))
      : undefined;

  const violations: string[] = [];
  let maxBoundaryDriftSec = totalDurationDriftSec;

  if (scenes.length === 0) {
    violations.push('No scenes present to check against timeline.');
  }
  if (totalDurationDriftSec > toleranceSec) {
    violations.push(
      `Total scene duration ${totalSceneDurationSec}s differs from timeline ${timelineDurationSec}s by ${totalDurationDriftSec}s (> ${toleranceSec}s).`
    );
  }
  if (voiceDurationDriftSec !== undefined && voiceDurationDriftSec > toleranceSec) {
    violations.push(
      `Total scene duration ${totalSceneDurationSec}s differs from voice duration ${roundTime(params.voiceDurationSec!)}s by ${voiceDurationDriftSec}s (> ${toleranceSec}s).`
    );
  }

  const sceneDrifts: SyncSceneDrift[] = scenes.map((sc, idx) => {
    const sceneId = sc.id || `scene_${idx + 1}`;
    const startHit = findNearestBoundary(sc.start, boundaries);
    const endHit = findNearestBoundary(sc.end, boundaries);
    const maxDriftSec = Math.max(startHit.drift, endHit.drift);
    if (maxDriftSec > maxBoundaryDriftSec) {
      maxBoundaryDriftSec = maxDriftSec;
    }
    const withinTolerance =
      startHit.drift <= toleranceSec && endHit.drift <= toleranceSec;
    if (!withinTolerance) {
      violations.push(
        `Scene ${sceneId} [${roundTime(sc.start)}..${roundTime(sc.end)}] drifts ${maxDriftSec}s from timeline boundary (> ${toleranceSec}s).`
      );
    }
    if (idx > 0 && Math.abs(sc.start - scenes[idx - 1].end) > 0.02) {
      violations.push(
        `Gap/overlap between ${scenes[idx - 1].id || `scene_${idx}`} end (${scenes[idx - 1].end}s) and ${sceneId} start (${sc.start}s).`
      );
    }

    return {
      sceneId,
      ...(sc.label ? { label: sc.label } : {}),
      start: roundTime(sc.start),
      end: roundTime(sc.end),
      nearestStartBoundary: startHit.boundary,
      nearestEndBoundary: endHit.boundary,
      startDriftSec: startHit.drift,
      endDriftSec: endHit.drift,
      maxDriftSec,
      withinTolerance,
    };
  });

  const pass = violations.length === 0;
  const summary = pass
    ? `PASS: ${scenes.length} scene(s) synced within ${Math.round(maxBoundaryDriftSec * 1000)}ms (limit ${Math.round(toleranceSec * 1000)}ms), total ${totalSceneDurationSec}s.`
    : `FAIL: ${violations.length} sync issue(s), max drift ${Math.round(maxBoundaryDriftSec * 1000)}ms (limit ${Math.round(toleranceSec * 1000)}ms).`;

  return {
    pass,
    toleranceSec,
    timelineDurationSec,
    totalSceneDurationSec,
    ...(params.voiceDurationSec !== undefined
      ? { voiceDurationSec: roundTime(params.voiceDurationSec) }
      : {}),
    totalDurationDriftSec,
    ...(voiceDurationDriftSec !== undefined ? { voiceDurationDriftSec } : {}),
    maxBoundaryDriftSec,
    sceneDrifts,
    violations,
    summary,
  };
}

/**
 * Deterministic planner boundary guard:
 * rejects/snaps any scene boundary further than `toleranceSec` (150ms) from a timeline boundary
 * onto the nearest timeline boundary while preserving strict chronological order & zero gaps.
 */
export function snapPlanScenesToTimeline<
  T extends { id: string; label?: string; start: number; end: number },
>(params: {
  scenes: T[];
  timeline: VoiceTimeline;
  toleranceSec?: number;
}): {
  scenes: T[];
  snappedCount: number;
  rejectedBoundaries: number;
  changes: string[];
  syncCheck: SyncCheckResult;
} {
  const toleranceSec = params.toleranceSec ?? SYNC_TOLERANCE_SEC;
  const { scenes, timeline } = params;
  if (scenes.length === 0) {
    return {
      scenes: [],
      snappedCount: 0,
      rejectedBoundaries: 0,
      changes: [],
      syncCheck: runSyncCheck({ timeline, scenes: [], toleranceSec }),
    };
  }

  const totalDur = Math.max(0.5, roundTime(timeline.duration));
  const boundaries = getTimelineBoundaryPoints(timeline);
  const working = scenes.map((sc) => ({ ...sc }));
  const changes: string[] = [];
  let snappedCount = 0;
  let rejectedBoundaries = 0;

  if (boundaries.length <= 2) {
    // Timeline has no internal sentence cuts; still pin 0..totalDur
    const prevDur = working[working.length - 1].end || totalDur;
    const scale = prevDur > 0 ? totalDur / prevDur : 1;
    let cur = 0;
    for (let i = 0; i < working.length; i++) {
      const isLast = i === working.length - 1;
      const start = roundTime(cur);
      const end = isLast
        ? totalDur
        : roundTime(Math.max(start + 0.1, working[i].end * scale));
      if (Math.abs(start - working[i].start) > 0.005 || Math.abs(end - working[i].end) > 0.005) {
        snappedCount += 1;
      }
      working[i].start = start;
      working[i].end = end;
      cur = end;
    }
    return {
      scenes: working,
      snappedCount,
      rejectedBoundaries: 0,
      changes,
      syncCheck: runSyncCheck({ timeline, scenes: working, toleranceSec }),
    };
  }

  // Internal boundaries count = boundaries.length - 2, scene cuts count = working.length - 1
  const rawTotal = working[working.length - 1].end - working[0].start;
  const scale = rawTotal > 0 ? totalDur / rawTotal : 1;

  // Compute monotonic internal cuts snapped to timeline boundaries
  const internalBounds = boundaries.slice(1, -1);
  const newEnds: number[] = new Array(working.length);
  let prevCut = 0;

  for (let i = 0; i < working.length - 1; i++) {
    const origEnd = working[i].end;
    const scaledEnd = origEnd * scale;
    const origHit = findNearestBoundary(origEnd, boundaries);
    if (origHit.drift > toleranceSec) {
      rejectedBoundaries += 1;
    }

    const remainingScenes = working.length - 1 - i;
    const maxAllowed = totalDur - remainingScenes * 0.2;
    const minAllowed = prevCut + 0.2;

    // Pick closest timeline boundary respecting strict monotonicity
    let bestB = clamp(scaledEnd, minAllowed, maxAllowed);
    let bestDist = Infinity;
    for (const b of internalBounds) {
      if (b < minAllowed - 1e-4 || b > maxAllowed + 1e-4) continue;
      const dist = Math.abs(b - scaledEnd);
      if (dist < bestDist) {
        bestDist = dist;
        bestB = b;
      }
    }

    // If no strictly unique internal boundary sits inside [minAllowed, maxAllowed] (more scenes than sentences),
    // choose the closest overall boundary or clean proportional sub-cut on a sentence boundary/fraction.
    if (!Number.isFinite(bestDist)) {
      const anyBound = findNearestBoundary(scaledEnd, boundaries);
      bestB = clamp(anyBound.boundary, minAllowed, maxAllowed);
      if (Math.abs(bestB - anyBound.boundary) > 0.05) {
        bestB = clamp(scaledEnd, minAllowed, maxAllowed);
      }
    }

    newEnds[i] = roundTime(bestB);
    prevCut = newEnds[i];
  }
  newEnds[working.length - 1] = totalDur;

  let curStart = 0;
  for (let i = 0; i < working.length; i++) {
    const nextEnd = newEnds[i];
    if (
      Math.abs(working[i].start - curStart) > 0.005 ||
      Math.abs(working[i].end - nextEnd) > 0.005
    ) {
      snappedCount += 1;
      changes.push(
        `Snapped ${working[i].id} [${roundTime(working[i].start)}..${roundTime(working[i].end)}] -> [${curStart}..${nextEnd}]s`
      );
    }
    working[i].start = curStart;
    working[i].end = nextEnd;
    curStart = nextEnd;
  }

  return {
    scenes: working,
    snappedCount,
    rejectedBoundaries,
    changes,
    syncCheck: runSyncCheck({ timeline, scenes: working, toleranceSec }),
  };
}
