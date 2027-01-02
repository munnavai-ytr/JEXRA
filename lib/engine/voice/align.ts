import {
  graphemeCount,
  tokenizeNarration,
  trailingPauseFor,
} from '../director/captions';
import { estimateSpeechSeconds } from '../plan/types';
import { ENGINE_LIMITS, type CaptionWord } from '../spec/types';
import { clamp, roundNum } from '../util/rng';
import type { TimeSpan, VoicePause } from './segments';

export interface AlignBeatInput {
  id: string;
  narration: string;
}

export interface BeatSpan {
  id: string;
  t0: number;
  t1: number;
}

export interface AlignNarrationInput {
  beats: readonly AlignBeatInput[];
  segments: readonly TimeSpan[];
  pauses: readonly VoicePause[];
  speechStart: number;
  speechEnd: number;
  locale?: string;
  maxWords?: number;
}

export interface AlignNarrationResult {
  words: CaptionWord[];
  beatSpans: BeatSpan[];
  confidence: number;
  notes: string[];
}

const MAX_WORD_CHARS = 40;
const MIN_BEAT_SPAN_SEC = 0.5;
const MIN_WORD_SEC = 0.08;
const BOUNDARY_SNAP_RADIUS_SEC = 1.2;

function wordSpeechWeight(word: string): number {
  return clamp(graphemeCount(word), 1.5, 12);
}

/**
 * Maps a spoken-time coordinate `u ∈ [0, totalSpoken]` onto wall time across `spans`.
 */
function spokenToWall(spans: readonly TimeSpan[], u: number): number {
  if (spans.length === 0) return 0;
  let remaining = Math.max(0, u);
  for (let i = 0; i < spans.length; i += 1) {
    const seg = spans[i];
    const dur = Math.max(0, seg.t1 - seg.t0);
    if (remaining <= dur || i === spans.length - 1) {
      return clamp(seg.t0 + remaining, seg.t0, seg.t1);
    }
    remaining -= dur;
  }
  return spans[spans.length - 1].t1;
}

function sumSpans(spans: readonly TimeSpan[]): number {
  let total = 0;
  for (let i = 0; i < spans.length; i += 1) {
    total += Math.max(0, spans[i].t1 - spans[i].t0);
  }
  return total;
}

function clipSpans(spans: readonly TimeSpan[], t0: number, t1: number): TimeSpan[] {
  const out: TimeSpan[] = [];
  for (const s of spans) {
    const a = Math.max(t0, s.t0);
    const b = Math.min(t1, s.t1);
    if (b - a > 0.005) {
      out.push({ t0: a, t1: b });
    }
  }
  return out;
}

function pickBestPause(
  pauses: readonly VoicePause[],
  idealWall: number,
  minAllowed: number,
  maxAllowed: number
): VoicePause | null {
  let best: VoicePause | null = null;
  let bestMid = 0;

  for (const p of pauses) {
    const mid = (p.t0 + p.t1) * 0.5;
    if (Math.abs(mid - idealWall) > BOUNDARY_SNAP_RADIUS_SEC) continue;
    if (mid < minAllowed || mid > maxAllowed) continue;

    if (!best) {
      best = p;
      bestMid = mid;
      continue;
    }

    const durDiff = p.dur - best.dur;
    if (durDiff > 0.01) {
      best = p;
      bestMid = mid;
    } else if (Math.abs(durDiff) <= 0.01) {
      if (Math.abs(mid - idealWall) < Math.abs(bestMid - idealWall)) {
        best = p;
        bestMid = mid;
      }
    }
  }

  return best;
}

function mergeWordsToCap(words: CaptionWord[], maxWords: number, notes: string[]): CaptionWord[] {
  if (words.length <= maxWords) return words;
  const arr = words.map((w) => ({ ...w }));
  const initialCount = arr.length;

  while (arr.length > maxWords && arr.length >= 2) {
    // Merge the shortest adjacent pair deterministically (earliest wins ties)
    let bestIdx = 0;
    let bestDur = Infinity;
    for (let i = 0; i < arr.length - 1; i += 1) {
      const span = arr[i + 1].t1 - arr[i].t0;
      if (span < bestDur - 1e-6) {
        bestDur = span;
        bestIdx = i;
      }
    }
    const left = arr[bestIdx];
    const right = arr[bestIdx + 1];
    const mergedText = `${left.text} ${right.text}`.trim().slice(0, MAX_WORD_CHARS);
    arr.splice(bestIdx, 2, {
      t0: left.t0,
      t1: Math.max(left.t1, right.t1),
      text: mergedText || left.text,
    });
  }

  notes.push(`Merged captions from ${initialCount} to ${arr.length} entries (limit ${maxWords}).`);
  return arr;
}

function placeWordsInBeat(
  tokens: readonly string[],
  localSpans: readonly TimeSpan[],
  beatStart: number,
  beatEnd: number
): CaptionWord[] {
  if (tokens.length === 0) return [];
  const winStart = beatStart;
  const winEnd = beatEnd;
  const windowDur = Math.max(0.01, winEnd - winStart);
  const effectiveSpans = localSpans.length > 0 ? localSpans : [{ t0: winStart, t1: winEnd }];
  const totalSpoken = sumSpans(effectiveSpans);

  const weights = tokens.map((w) => wordSpeechWeight(w));
  const totalWeight = Math.max(0.001, weights.reduce((a, b) => a + b, 0));

  const out: CaptionWord[] = [];

  if (totalSpoken < tokens.length * MIN_WORD_SEC) {
    // Window too tight for 0.08s per word; pack evenly without overlap.
    const slot = windowDur / tokens.length;
    for (let i = 0; i < tokens.length; i += 1) {
      const t0 = roundNum(winStart + i * slot, 4);
      const t1 = roundNum(i === tokens.length - 1 ? winEnd : winStart + (i + 1) * slot, 4);
      if (t1 > t0) {
        out.push({ t0, t1, text: tokens[i].slice(0, MAX_WORD_CHARS) });
      }
    }
    return out;
  }

  // Distribute along the spoken-time axis so words never land inside long pauses.
  const minSpoken = tokens.length * MIN_WORD_SEC;
  const extraSpoken = Math.max(0, totalSpoken - minSpoken);
  let uCursor = 0;

  for (let i = 0; i < tokens.length; i += 1) {
    const uDur = MIN_WORD_SEC + extraSpoken * (weights[i] / totalWeight);
    const uStart = uCursor;
    const uEnd = i === tokens.length - 1 ? totalSpoken : uCursor + uDur;
    uCursor = uEnd;

    const rawT0 = spokenToWall(effectiveSpans, uStart);
    const rawT1 = spokenToWall(effectiveSpans, uEnd);
    const prevEnd = out.length > 0 ? out[out.length - 1].t1 : winStart;

    const t0 = roundNum(clamp(Math.max(rawT0, prevEnd), winStart, winEnd - 0.001), 4);
    let t1 = roundNum(clamp(Math.max(rawT1, t0 + MIN_WORD_SEC), t0 + 0.001, winEnd), 4);
    if (i === tokens.length - 1) {
      t1 = roundNum(Math.max(t0 + 0.001, winEnd), 4);
    }
    if (t1 > t0) {
      out.push({ t0, t1, text: tokens[i].slice(0, MAX_WORD_CHARS) });
    }
  }

  return out;
}

/**
 * Aligns beat narrations onto detected speech segments and pauses.
 * Pure, deterministic, Unicode-safe, and reuses `estimateCaptionWords` tokenization.
 */
export function alignNarration(input: AlignNarrationInput): AlignNarrationResult {
  const notes: string[] = [];
  const maxWords = clamp(
    Math.trunc(input.maxWords ?? ENGINE_LIMITS.captionWords),
    1,
    ENGINE_LIMITS.captionWords
  );

  const beats = input.beats;
  const speechStart = roundNum(Math.max(0, input.speechStart), 4);
  const speechEnd = roundNum(Math.max(speechStart, input.speechEnd), 4);
  const speechDur = Math.max(0, speechEnd - speechStart);

  if (beats.length === 0 || speechDur <= 0.01) {
    return { words: [], beatSpans: [], confidence: 0, notes: ['No speech detected for alignment.'] };
  }

  const activeSegments =
    input.segments.length > 0
      ? clipSpans(input.segments, speechStart, speechEnd)
      : [{ t0: speechStart, t1: speechEnd }];
  const totalSpoken = Math.max(0.01, sumSpans(activeSegments));

  // Tokenize each beat using the shared Unicode tokenizer
  const beatTokens = beats.map((b) => tokenizeNarration(b.narration || '', input.locale));
  const beatWeights = beatTokens.map((tokens) => {
    if (tokens.length === 0) return 1.5; // minimal weight for silent beat
    let w = 0;
    for (let i = 0; i < tokens.length; i += 1) {
      w += wordSpeechWeight(tokens[i]) + trailingPauseFor(tokens[i]) * 4;
    }
    return Math.max(1.5, w);
  });
  const totalWeight = beatWeights.reduce((a, b) => a + b, 0);

  // Compute ideal boundaries on the spoken-time axis, then snap each to best pause ±1.2 s
  const effectiveMinBeat = Math.min(MIN_BEAT_SPAN_SEC, speechDur / Math.max(1, beats.length));
  const boundaries: number[] = [speechStart];
  let cumWeight = 0;

  for (let i = 1; i < beats.length; i += 1) {
    cumWeight += beatWeights[i - 1];
    const frac = cumWeight / totalWeight;
    const idealWall = spokenToWall(activeSegments, frac * totalSpoken);
    const minAllowed = boundaries[i - 1] + effectiveMinBeat;
    const maxAllowed = speechEnd - effectiveMinBeat * (beats.length - i);

    const bestPause = pickBestPause(input.pauses, idealWall, minAllowed, maxAllowed);
    if (bestPause) {
      boundaries.push(roundNum((bestPause.t0 + bestPause.t1) * 0.5, 4));
    } else {
      boundaries.push(roundNum(clamp(idealWall, minAllowed, Math.max(minAllowed, maxAllowed)), 4));
    }
  }
  boundaries.push(speechEnd);

  const beatSpans: BeatSpan[] = beats.map((beat, i) => ({
    id: beat.id,
    t0: boundaries[i],
    t1: boundaries[i + 1],
  }));

  // Place words strictly inside each beat's clipped speech segments
  let allWords: CaptionWord[] = [];
  for (let i = 0; i < beats.length; i += 1) {
    const span = beatSpans[i];
    const localSpans = clipSpans(activeSegments, span.t0, span.t1);
    const beatWords = placeWordsInBeat(beatTokens[i], localSpans, span.t0, span.t1);
    // Ensure monotonic non-overlap across beat boundaries
    for (const w of beatWords) {
      const prevEnd = allWords.length > 0 ? allWords[allWords.length - 1].t1 : speechStart;
      const t0 = roundNum(Math.max(w.t0, prevEnd), 4);
      const t1 = roundNum(Math.min(speechEnd, w.t1), 4);
      if (t1 > t0) {
        allWords.push({ t0, t1, text: w.text });
      }
    }
  }

  // Enforce max 400 words cap deterministically
  allWords = mergeWordsToCap(allWords, maxWords, notes);

  // Confidence heuristic: duration match + punctuation pause match
  const fullNarration = beats.map((b) => b.narration || '').join(' ').trim();
  if (!fullNarration) {
    return { words: allWords, beatSpans, confidence: 0, notes };
  }

  const expectedSec = Math.max(0.5, estimateSpeechSeconds(fullNarration, input.locale));
  const durRatio = Math.min(totalSpoken, expectedSec) / Math.max(totalSpoken, expectedSec);
  const durationScore = clamp((durRatio - 0.15) / 0.75, 0, 1);

  let punctCues = 0;
  for (const tokens of beatTokens) {
    for (let i = 0; i < tokens.length; i += 1) {
      if (trailingPauseFor(tokens[i]) > 0) punctCues += 1;
    }
  }
  const detectedPauseCues = input.pauses.filter((p) => p.dur >= 0.15).length;
  const pauseScore =
    punctCues === 0
      ? 0.7
      : Math.min(detectedPauseCues, punctCues) / Math.max(detectedPauseCues, punctCues);

  const confidence = roundNum(clamp(0.68 * durationScore + 0.32 * pauseScore, 0, 1), 3);
  if (confidence < 0.35) {
    notes.push('Low alignment confidence: voice duration or pauses differ from script.');
  }

  return {
    words: allWords,
    beatSpans,
    confidence,
    notes,
  };
}
