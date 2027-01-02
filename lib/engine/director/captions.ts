import type { VideoPlan } from '../plan/types';
import { ENGINE_LIMITS, type CaptionWord } from '../spec/types';
import { clamp, roundNum } from '../util/rng';

export interface EstimateCaptionOptions {
  leadInSec?: number;
  tailOutSec?: number;
  minWordSec?: number;
  maxWords?: number;
}

const DEFAULT_LEAD_IN = 0.12;
const DEFAULT_TAIL_OUT = 0.2;
const DEFAULT_MIN_WORD_SEC = 0.08;
const COMMA_PAUSE_SEC = 0.15;
const SENTENCE_PAUSE_SEC = 0.3;
const MAX_WORD_CHARS = 40;

const SENTENCE_END_RE = /[.!?।。！？]+$/u;
const COMMA_PAUSE_RE = /[,;،、，；:]+$/u;
const WHITESPACE_ONLY_RE = /^\s+$/u;
const HAS_SPACE_RE = /\s/u;

interface GraphemeSegmenter {
  segment(input: string): Iterable<{ segment: string }>;
}

interface WordSegmenter {
  segment(input: string): Iterable<{ segment: string; isWordLike?: boolean }>;
}

type IntlWithSegmenter = typeof Intl & {
  Segmenter?: new (
    locales?: string | string[],
    options?: { granularity: 'grapheme' | 'word' | 'sentence' }
  ) => GraphemeSegmenter & WordSegmenter;
};

function getSegmenterConstructor() {
  const intl = Intl as IntlWithSegmenter;
  return typeof intl.Segmenter === 'function' ? intl.Segmenter : null;
}

function splitGraphemes(text: string): string[] {
  const Segmenter = getSegmenterConstructor();
  if (Segmenter) {
    try {
      const seg = new Segmenter(undefined, { granularity: 'grapheme' });
      const out: string[] = [];
      for (const part of seg.segment(text)) {
        out.push(part.segment);
      }
      return out;
    } catch {
      // Fallback below
    }
  }
  return Array.from(text);
}

export function graphemeCount(text: string): number {
  return Math.max(1, splitGraphemes(text).length);
}

function isPauseOnlyPunctuation(text: string): boolean {
  return /^[,;.!?।。！？،、，；:…"'”’)\]]+$/u.test(text);
}

function splitWordsFallback(text: string): string[] {
  const trimmed = text.trim();
  if (!trimmed) return [];

  if (HAS_SPACE_RE.test(trimmed)) {
    return trimmed
      .split(/\s+/u)
      .map((t) => t.trim())
      .filter(Boolean);
  }

  // Spaceless script fallback (e.g., CJK / Thai when Intl.Segmenter is unavailable)
  const graphemes = splitGraphemes(trimmed);
  if (graphemes.length <= 3) return [trimmed];

  const chunks: string[] = [];
  for (let i = 0; i < graphemes.length; i += 2) {
    const remaining = graphemes.length - i;
    if (remaining === 3) {
      chunks.push(graphemes.slice(i, i + 3).join(''));
      break;
    }
    const piece = graphemes.slice(i, i + 2).join('');
    chunks.push(piece);
  }
  return chunks;
}

export function tokenizeNarration(narration: string, language?: string): string[] {
  const trimmed = narration.trim();
  if (!trimmed) return [];

  const Segmenter = getSegmenterConstructor();
  if (!Segmenter) {
    return splitWordsFallback(trimmed);
  }

  let segments: Array<{ segment: string; isWordLike?: boolean }> = [];
  try {
    const seg = new Segmenter(language || undefined, { granularity: 'word' });
    segments = Array.from(seg.segment(trimmed));
  } catch {
    return splitWordsFallback(trimmed);
  }

  const words: string[] = [];
  let pendingLeading = '';

  for (const part of segments) {
    const piece = part.segment;
    if (WHITESPACE_ONLY_RE.test(piece)) {
      continue;
    }

    if (part.isWordLike) {
      words.push(pendingLeading + piece);
      pendingLeading = '';
    } else if (words.length > 0 && isPauseOnlyPunctuation(piece)) {
      words[words.length - 1] += piece;
    } else if (words.length > 0) {
      // Keep non-whitespace connectors/symbols attached without losing bytes
      words[words.length - 1] += piece;
    } else {
      pendingLeading += piece;
    }
  }

  if (pendingLeading) {
    if (words.length > 0) {
      words[words.length - 1] += pendingLeading;
    } else {
      words.push(pendingLeading);
    }
  }

  // Guard against ultra-long unsegmented spaceless runs
  const normalized: string[] = [];
  for (const w of words) {
    if (w.length > MAX_WORD_CHARS && !HAS_SPACE_RE.test(w)) {
      const graphemes = splitGraphemes(w);
      for (let i = 0; i < graphemes.length; i += MAX_WORD_CHARS) {
        normalized.push(graphemes.slice(i, i + MAX_WORD_CHARS).join(''));
      }
    } else if (w.length > MAX_WORD_CHARS) {
      normalized.push(w.slice(0, MAX_WORD_CHARS));
    } else {
      normalized.push(w);
    }
  }

  return normalized.filter(Boolean);
}

export function trailingPauseFor(word: string): number {
  if (SENTENCE_END_RE.test(word)) return SENTENCE_PAUSE_SEC;
  if (COMMA_PAUSE_RE.test(word)) return COMMA_PAUSE_SEC;
  return 0;
}

/**
 * Estimates deterministic word-level caption timing from a VideoPlan's beats.
 * Preserves Unicode text (including Bengali and mixed scripts) byte-for-byte.
 */
export function estimateCaptionWords(
  plan: VideoPlan,
  opts: EstimateCaptionOptions = {}
): CaptionWord[] {
  const leadIn = clamp(opts.leadInSec ?? DEFAULT_LEAD_IN, 0, 1);
  const tailOut = clamp(opts.tailOutSec ?? DEFAULT_TAIL_OUT, 0, 1);
  const minWordSec = clamp(opts.minWordSec ?? DEFAULT_MIN_WORD_SEC, 0.02, 0.5);
  const maxWords = clamp(
    Math.trunc(opts.maxWords ?? ENGINE_LIMITS.captionWords),
    1,
    ENGINE_LIMITS.captionWords
  );

  const output: CaptionWord[] = [];
  let cursor = 0;

  for (let i = 0; i < plan.beats.length; i += 1) {
    const beat = plan.beats[i];
    const beatStart = roundNum(cursor, 4);
    const beatDur = Math.max(0.1, roundNum(beat.seconds, 4));
    const beatEnd = roundNum(beatStart + beatDur, 4);
    cursor = beatEnd;

    if (output.length >= maxWords) break;

    const tokens = tokenizeNarration(beat.narration || '', plan.language);
    if (tokens.length === 0) continue;

    const room = maxWords - output.length;
    const words = tokens.length > room ? tokens.slice(0, room) : tokens;

    // Fit window cleanly inside the beat even for very short beats.
    const effectiveLead = beatDur > leadIn + tailOut + 0.25 ? leadIn : Math.min(0.03, beatDur * 0.08);
    const effectiveTail = beatDur > leadIn + tailOut + 0.25 ? tailOut : Math.min(0.03, beatDur * 0.08);
    const winStart = roundNum(beatStart + effectiveLead, 4);
    const winEnd = roundNum(beatEnd - effectiveTail, 4);
    const windowDur = Math.max(0.02, winEnd - winStart);

    // If too many words for the beat window at minimum duration, pack evenly without overlap.
    const totalMin = words.length * minWordSec;
    if (totalMin >= windowDur) {
      const slot = windowDur / words.length;
      for (let wi = 0; wi < words.length; wi += 1) {
        const t0 = roundNum(winStart + wi * slot, 4);
        const t1 = roundNum(
          wi === words.length - 1 ? winEnd : winStart + (wi + 1) * slot,
          4
        );
        if (t1 > t0) {
          output.push({ t0, t1, text: words[wi] });
        }
      }
      continue;
    }

    // Weight words by grapheme count (clamped gently for natural rhythm).
    const weights = words.map((w) => Math.max(1.5, Math.min(12, graphemeCount(w))));
    const pauses = words.map((w, idx) => (idx === words.length - 1 ? 0 : trailingPauseFor(w)));
    const totalWeight = weights.reduce((a, b) => a + b, 0);
    const rawPauseSum = pauses.reduce((a, b) => a + b, 0);

    // Cap pauses so speaking time always gets at least 60% of the beat span.
    const maxPauseBudget = Math.max(0, (windowDur - totalMin) * 0.4);
    const pauseScale = rawPauseSum > maxPauseBudget && rawPauseSum > 0 ? maxPauseBudget / rawPauseSum : 1;
    const scaledPauses = pauses.map((p) => p * pauseScale);
    const totalPause = scaledPauses.reduce((a, b) => a + b, 0);
    const speakBudget = Math.max(totalMin, windowDur - totalPause);

    // Ensure every word receives at least minWordSec while keeping proportions.
    const extraBudget = Math.max(0, speakBudget - totalMin);
    let t = winStart;

    for (let wi = 0; wi < words.length; wi += 1) {
      const wDur = minWordSec + extraBudget * (weights[wi] / totalWeight);
      const t0 = roundNum(t, 4);
      const rawEnd = wi === words.length - 1 ? winEnd : t + wDur;
      const t1 = roundNum(clamp(rawEnd, t0 + 0.001, winEnd), 4);
      output.push({ t0, t1, text: words[wi] });
      t = t + wDur + scaledPauses[wi];
    }
  }

  return output;
}
