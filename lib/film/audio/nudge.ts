import { detectLanguage } from '../text/lang.ts';
import { FILM_LIMITS, type TimingResult, type VoiceAnalysis } from '../types.ts';
import { buildSpeechAxis, fitWordsInSentence } from './align.ts';

function round3(n: number): number {
  return Math.round(n * 1000) / 1000;
}

/**
 * Moves the start boundary of sentence `index` (where 1 <= index < sentences.length)
 * to `newTimeSec`, clamping to preserve ordering and >= 0.6 s per sentence.
 * Re-fits words for sentences `index - 1` and `index`, marks boundary user-confirmed.
 */
export function moveBoundary(
  timing: TimingResult,
  analysis: VoiceAnalysis,
  index: number,
  newTimeSec: number,
  options?: { snapped?: boolean; confidence?: number }
): TimingResult {
  const list = timing.sentences;
  if (index <= 0 || index >= list.length) {
    return timing;
  }

  const prev = list[index - 1];
  const cur = list[index];
  const span = Math.max(0.01, cur.end - prev.start);
  const minGap = Math.min(FILM_LIMITS.minSentenceSec, span / 2);

  const clamped = round3(
    Math.max(prev.start + minGap, Math.min(cur.end - minGap, newTimeSec))
  );

  if (Math.abs(clamped - cur.start) < 0.001 && options?.snapped === undefined) {
    return timing;
  }

  const axis = buildSpeechAxis(analysis);
  const lang = detectLanguage(`${prev.text} ${cur.text}`);
  const isSnapped = options?.snapped ?? false;
  const conf = options?.confidence ?? 1;

  const updatedPrev = {
    ...prev,
    end: clamped,
    words: fitWordsInSentence(prev.text, prev.start, clamped, axis, lang),
    confidence: Math.max(prev.confidence, conf),
  };

  const updatedCur = {
    ...cur,
    start: clamped,
    words: fitWordsInSentence(cur.text, clamped, cur.end, axis, lang),
    snapped: isSnapped,
    confidence: conf,
  };

  const sentences = list.slice();
  sentences[index - 1] = updatedPrev;
  sentences[index] = updatedCur;

  return {
    ...timing,
    sentences,
  };
}

/**
 * Snaps the start boundary of sentence `index` to the nearest valid pause
 * midpoint between sentence `index - 1`'s start and sentence `index`'s end.
 */
export function snapBoundaryToNearestPause(
  timing: TimingResult,
  analysis: VoiceAnalysis,
  index: number
): TimingResult {
  const list = timing.sentences;
  if (index <= 0 || index >= list.length) return timing;

  const prev = list[index - 1];
  const cur = list[index];
  const span = Math.max(0.01, cur.end - prev.start);
  const minGap = Math.min(FILM_LIMITS.minSentenceSec, span / 2);
  const minT = prev.start + minGap;
  const maxT = cur.end - minGap;

  let bestMid: number | null = null;
  let bestDist = Infinity;
  for (const p of analysis.pauses) {
    const mid = (p.start + p.end) / 2;
    if (mid < minT || mid > maxT) continue;
    const dist = Math.abs(mid - cur.start);
    if (dist < bestDist) {
      bestDist = dist;
      bestMid = mid;
    }
  }

  if (bestMid === null) return timing;
  return moveBoundary(timing, analysis, index, bestMid, { snapped: true, confidence: 1 });
}
