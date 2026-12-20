import { detectLanguage } from '../text/lang.ts';
import { scriptStats } from '../text/stats.ts';
import { splitWords, textWeight } from '../text/weight.ts';
import {
  FILM_LIMITS,
  type FilmSentence,
  type Lang,
  type Pause,
  type SentenceTime,
  type TimingResult,
  type VoiceAnalysis,
  type WordTime,
} from '../types.ts';

function round3(n: number): number {
  return Math.round(n * 1000) / 1000;
}

export interface SpeechAxis {
  speechStart: number;
  speechEnd: number;
  totalSpeechSec: number;
  /** Real speech segments inside [speechStart, speechEnd] with pauses removed */
  segments: Array<{ rStart: number; rEnd: number; sStart: number; sEnd: number }>;
  pauses: Pause[];
  realToSpeech(t: number): number;
  speechToReal(s: number): number;
}

/**
 * Builds the piecewise-linear speech-only time axis S(t) and its inverse S^-1(s)
 * over [speechStart, speechEnd], removing interior pauses.
 */
export function buildSpeechAxis(analysis: VoiceAnalysis): SpeechAxis {
  const speechStart = Math.max(0, Math.min(analysis.speechStart, analysis.durationSec));
  const speechEnd = Math.max(speechStart, Math.min(analysis.speechEnd, analysis.durationSec));

  const interior = analysis.pauses
    .filter((p) => p.end > speechStart && p.start < speechEnd && p.end > p.start)
    .map((p) => ({
      start: Math.max(speechStart, p.start),
      end: Math.min(speechEnd, p.end),
    }))
    .sort((a, b) => a.start - b.start);

  // Merge any overlapping pauses defensively
  const merged: Pause[] = [];
  for (const p of interior) {
    const prev = merged[merged.length - 1];
    if (prev && p.start <= prev.end) {
      prev.end = Math.max(prev.end, p.end);
    } else {
      merged.push({ start: p.start, end: p.end });
    }
  }

  const segments: SpeechAxis['segments'] = [];
  let cursor = speechStart;
  let cum = 0;

  for (const p of merged) {
    if (p.start > cursor) {
      const len = p.start - cursor;
      segments.push({ rStart: cursor, rEnd: p.start, sStart: cum, sEnd: cum + len });
      cum += len;
    }
    cursor = Math.max(cursor, p.end);
  }
  if (speechEnd > cursor) {
    const len = speechEnd - cursor;
    segments.push({ rStart: cursor, rEnd: speechEnd, sStart: cum, sEnd: cum + len });
    cum += len;
  }

  // Defensive fallback if pauses ate the entire range
  if (segments.length === 0) {
    const len = Math.max(0, speechEnd - speechStart);
    segments.push({ rStart: speechStart, rEnd: speechEnd, sStart: 0, sEnd: len });
    cum = len;
  }

  const totalSpeechSec = cum;

  const realToSpeech = (t: number): number => {
    if (t <= speechStart) return 0;
    if (t >= speechEnd) return totalSpeechSec;
    for (let i = 0; i < segments.length; i += 1) {
      const seg = segments[i];
      if (t <= seg.rStart) return seg.sStart;
      if (t <= seg.rEnd) return seg.sStart + (t - seg.rStart);
    }
    return totalSpeechSec;
  };

  const speechToReal = (s: number): number => {
    if (s <= 0) return segments[0].rStart;
    if (s >= totalSpeechSec) return segments[segments.length - 1].rEnd;
    for (let i = 0; i < segments.length; i += 1) {
      const seg = segments[i];
      if (s <= seg.sEnd) return seg.rStart + (s - seg.sStart);
    }
    return segments[segments.length - 1].rEnd;
  };

  return {
    speechStart,
    speechEnd,
    totalSpeechSec,
    segments,
    pauses: merged,
    realToSpeech,
    speechToReal,
  };
}

function moveIfInsidePause(t: number, pauses: Pause[]): number {
  for (const p of pauses) {
    if (t > p.start && t < p.end) {
      return (p.start + p.end) / 2;
    }
  }
  return t;
}

/**
 * Distributes a sentence's words across its own speech-only time window
 * proportionally to textWeight (graphemes + 2), mapped back to real time.
 */
export function fitWordsInSentence(
  text: string,
  start: number,
  end: number,
  axis: SpeechAxis,
  lang: Lang
): WordTime[] {
  const words = splitWords(text);
  if (words.length === 0) return [];
  const span = Math.max(0, end - start);
  if (words.length === 1) {
    return [{ text: words[0], start: round3(start), end: round3(end) }];
  }

  const weights = words.map((w) => Math.max(1, textWeight(w, lang)));
  const totalW = weights.reduce((a, b) => a + b, 0);

  const sStart = axis.realToSpeech(start);
  const sEnd = axis.realToSpeech(end);
  const sSpan = sEnd - sStart;

  const minWord = Math.min(FILM_LIMITS.minWordSec, span / words.length);
  const rawStarts = new Array<number>(words.length);
  const rawEnds = new Array<number>(words.length);

  let cum = 0;
  for (let i = 0; i < words.length; i += 1) {
    const f0 = cum / totalW;
    cum += weights[i];
    const f1 = cum / totalW;

    let ws: number;
    let we: number;
    if (sSpan > 0.01) {
      ws = i === 0 ? start : axis.speechToReal(sStart + sSpan * f0);
      we = i === words.length - 1 ? end : axis.speechToReal(sStart + sSpan * f1);
    } else {
      ws = start + span * f0;
      we = start + span * f1;
    }
    rawStarts[i] = Math.max(start, Math.min(end, ws));
    rawEnds[i] = Math.max(rawStarts[i], Math.min(end, we));
  }

  // Enforce non-overlapping contiguous boundaries and minimum word duration
  const boundaries = new Array<number>(words.length + 1);
  boundaries[0] = start;
  boundaries[words.length] = end;
  for (let i = 1; i < words.length; i += 1) {
    boundaries[i] = Math.max(rawStarts[i], rawEnds[i - 1]);
  }

  // Forward pass for minWord
  for (let i = 1; i < words.length; i += 1) {
    const lo = boundaries[i - 1] + minWord;
    if (boundaries[i] < lo) boundaries[i] = lo;
  }
  // Backward pass to keep inside [start, end]
  for (let i = words.length - 1; i >= 1; i -= 1) {
    const hi = boundaries[i + 1] - minWord;
    if (boundaries[i] > hi) boundaries[i] = hi;
  }

  const out: WordTime[] = new Array(words.length);
  for (let i = 0; i < words.length; i += 1) {
    const ws = round3(boundaries[i]);
    const we = round3(Math.max(boundaries[i], boundaries[i + 1]));
    out[i] = { text: words[i], start: ws, end: we };
  }
  return out;
}

interface BoundaryChoice {
  time: number;
  snapped: boolean;
  pauseIdx: number; // -1 if unmatched
  drift: number;
}

/**
 * Monotonic DP matching K interior sentence boundaries to M candidate pauses.
 * Minimizes sum(|mid - t_k|) + UNMATCHED_PENALTY * unmatchedCount.
 * Runs in O(K * M) time.
 */
function snapBoundariesWithDp(
  targets: number[],
  candidatePauses: Pause[],
  allPauses: Pause[],
  speechStart: number,
  speechEnd: number,
  durationSec: number
): BoundaryChoice[] {
  const kCount = targets.length;
  if (kCount === 0) return [];

  const totalSpan = Math.max(0.01, speechEnd - speechStart);
  const minGap = Math.min(FILM_LIMITS.minSentenceSec, totalSpan / (kCount + 1));
  const windowSec = Math.max(1.2, 0.12 * durationSec);
  const unmatchedPenalty = windowSec;

  const mids = candidatePauses.map((p) => (p.start + p.end) / 2);
  const pauseLens = candidatePauses.map((p) => Math.max(0, p.end - p.start));
  const placedTimes = candidatePauses.map((p, idx) =>
    Math.max(p.start, Math.min(p.end, Math.max(mids[idx], p.end - 0.18)))
  );
  const mCount = mids.length;

  // Fallback times for unsnapped boundaries
  const unmatchedPos = targets.map((t) =>
    Math.max(speechStart + minGap, Math.min(speechEnd - minGap, moveIfInsidePause(t, allPauses)))
  );

  if (mCount === 0) {
    // Enforce minimum spacing on pure proportional targets
    const pos = [...unmatchedPos];
    for (let i = 1; i < pos.length; i += 1) {
      if (pos[i] < pos[i - 1] + minGap) pos[i] = pos[i - 1] + minGap;
    }
    for (let i = pos.length - 1; i >= 0; i -= 1) {
      const hi = i === pos.length - 1 ? speechEnd - minGap : pos[i + 1] - minGap;
      if (pos[i] > hi) pos[i] = hi;
    }
    return pos.map((time, i) => ({
      time: round3(time),
      snapped: false,
      pauseIdx: -1,
      drift: Math.abs(time - targets[i]),
    }));
  }

  // DP state:
  // State s = 0 means boundary k is unmatched
  // State s = j + 1 means boundary k is snapped to candidate pause j
  const stateCount = mCount + 1;
  const INF = 1e12;
  const dp: Float64Array[] = Array.from({ length: kCount }, () => {
    const arr = new Float64Array(stateCount);
    arr.fill(INF);
    return arr;
  });
  const back: Int16Array[] = Array.from({ length: kCount }, () => {
    const arr = new Int16Array(stateCount);
    arr.fill(-1);
    return arr;
  });

  // Base case k = 0
  dp[0][0] = unmatchedPenalty;
  for (let j = 0; j < mCount; j += 1) {
    const mid = mids[j];
    const placed = placedTimes[j];
    const dist = Math.abs(mid - targets[0]);
    const cost = dist - 0.6 * Math.min(pauseLens[j], 0.6);
    if (
      dist <= windowSec &&
      placed >= speechStart + minGap &&
      placed <= speechEnd - kCount * minGap
    ) {
      dp[0][j + 1] = cost;
    }
  }

  // Transitions O(K * M) using prefix-min over previous pause choices
  for (let k = 1; k < kCount; k += 1) {
    // 1. Best overall previous state for unmatched boundary k
    let bestPrevAll = INF;
    let bestPrevAllIdx = -1;
    const prevUnmatchedTime = unmatchedPos[k - 1];
    const curUnmatchedTime = unmatchedPos[k];

    // Best unmatched transition from previous unmatched
    if (dp[k - 1][0] < INF && curUnmatchedTime >= prevUnmatchedTime + minGap - 0.001) {
      bestPrevAll = dp[k - 1][0];
      bestPrevAllIdx = 0;
    }
    // Or from any previous snapped pause j whose placed time <= curUnmatchedTime - minGap
    for (let pj = 0; pj < mCount; pj += 1) {
      if (dp[k - 1][pj + 1] < bestPrevAll && placedTimes[pj] <= curUnmatchedTime - minGap) {
        bestPrevAll = dp[k - 1][pj + 1];
        bestPrevAllIdx = pj + 1;
      }
    }
    if (bestPrevAllIdx !== -1) {
      dp[k][0] = bestPrevAll + unmatchedPenalty;
      back[k][0] = bestPrevAllIdx;
    }

    // 2. Snapped transitions using monotonic pointer over previous pauses
    let prefixBestVal = INF;
    let prefixBestIdx = -1;
    let ptr = 0;
    const remainingAfter = (kCount - 1 - k) * minGap;

    for (let j = 0; j < mCount; j += 1) {
      const mid = mids[j];
      const placed = placedTimes[j];
      const dist = Math.abs(mid - targets[k]);
      const cost = dist - 0.6 * Math.min(pauseLens[j], 0.6);
      if (
        dist > windowSec ||
        placed < speechStart + (k + 1) * minGap ||
        placed > speechEnd - remainingAfter - minGap
      ) {
        continue;
      }

      while (ptr < j && placedTimes[ptr] <= placed - minGap) {
        const val = dp[k - 1][ptr + 1];
        if (val < prefixBestVal) {
          prefixBestVal = val;
          prefixBestIdx = ptr + 1;
        }
        ptr += 1;
      }

      let bestVal = prefixBestVal;
      let bestIdx = prefixBestIdx;

      // Also consider transitioning from previous unmatched
      if (dp[k - 1][0] < bestVal && prevUnmatchedTime <= placed - minGap) {
        bestVal = dp[k - 1][0];
        bestIdx = 0;
      }

      if (bestIdx !== -1) {
        dp[k][j + 1] = bestVal + cost;
        back[k][j + 1] = bestIdx;
      }
    }
  }

  // Fallback if gap constraints were super tight: find best final state, else unmatched
  let endState = 0;
  let endBest = dp[kCount - 1][0];
  for (let s = 1; s < stateCount; s += 1) {
    if (dp[kCount - 1][s] < endBest) {
      endBest = dp[kCount - 1][s];
      endState = s;
    }
  }

  if (endBest >= INF) {
    // Graceful fallback: purely proportional monotonic boundaries
    const pos = [...unmatchedPos];
    for (let i = 1; i < pos.length; i += 1) {
      if (pos[i] < pos[i - 1] + minGap) pos[i] = pos[i - 1] + minGap;
    }
    for (let i = pos.length - 1; i >= 0; i -= 1) {
      const hi = i === pos.length - 1 ? speechEnd - minGap : pos[i + 1] - minGap;
      if (pos[i] > hi) pos[i] = hi;
    }
    return pos.map((time, i) => ({
      time: round3(time),
      snapped: false,
      pauseIdx: -1,
      drift: Math.abs(time - targets[i]),
    }));
  }

  // Backtrack choices
  const choices: BoundaryChoice[] = new Array(kCount);
  let state = endState;
  for (let k = kCount - 1; k >= 0; k -= 1) {
    if (state === 0) {
      const time = unmatchedPos[k];
      choices[k] = {
        time,
        snapped: false,
        pauseIdx: -1,
        drift: Math.abs(time - targets[k]),
      };
    } else {
      const pIdx = state - 1;
      const time = placedTimes[pIdx];
      choices[k] = {
        time,
        snapped: true,
        pauseIdx: pIdx,
        drift: Math.abs(time - targets[k]),
      };
    }
    state = back[k][state];
    if (state < 0 && k > 0) state = 0;
  }

  // Enforce final monotonic ordering with >= minGap (never corrupting snapped pauses unless forced)
  const times = choices.map((c) => c.time);
  for (let i = 0; i < times.length; i += 1) {
    const lo = i === 0 ? speechStart + minGap : times[i - 1] + minGap;
    if (times[i] < lo) times[i] = lo;
  }
  for (let i = times.length - 1; i >= 0; i -= 1) {
    const hi = i === times.length - 1 ? speechEnd - minGap : times[i + 1] - minGap;
    if (times[i] > hi) times[i] = hi;
  }

  return choices.map((c, i) => ({
    ...c,
    time: round3(times[i]),
    drift: Math.abs(times[i] - targets[i]),
  }));
}

/**
 * Core pause-based alignment engine (pure, deterministic, O(n * m)).
 * Maps sentences onto a speech-only time axis, snaps interior breaks to real
 * pauses using monotonic DP, then distributes word timings inside each sentence.
 */
export function alignScript(
  sentences: FilmSentence[],
  analysis: VoiceAnalysis,
  langOverride?: Lang
): TimingResult {
  if (sentences.length === 0) {
    return {
      sentences: [],
      quality: 'rough',
      qualityNote: 'Add your script to calculate sentence timing.',
      analysisVersion: 1,
    };
  }

  const fullText = sentences.map((s) => s.text).join(' ');
  const lang = langOverride ?? detectLanguage(fullText);
  const stats = scriptStats(fullText);
  const axis = buildSpeechAxis(analysis);

  const weights = sentences.map((s) => Math.max(1, textWeight(s.text, lang)));
  const totalW = weights.reduce((a, b) => a + b, 0);

  // Target interior boundaries in real time via inverse speech axis
  const targets: number[] = [];
  let cumW = 0;
  for (let i = 0; i < sentences.length - 1; i += 1) {
    cumW += weights[i];
    const pK = axis.totalSpeechSec * (cumW / totalW);
    targets.push(axis.speechToReal(pK));
  }

  const snapCandidates = axis.pauses.filter(
    (p) => p.end - p.start >= FILM_LIMITS.snapPauseMinSec - 0.005
  );

  const interior = snapBoundariesWithDp(
    targets,
    snapCandidates,
    axis.pauses,
    axis.speechStart,
    axis.speechEnd,
    analysis.durationSec
  );

  const resultSentences: SentenceTime[] = sentences.map((s, i) => {
    const start = i === 0 ? round3(axis.speechStart) : interior[i - 1].time;
    const end = i === sentences.length - 1 ? round3(axis.speechEnd) : interior[i].time;

    const leftSnapped = i === 0 ? true : interior[i - 1].snapped;
    const rightSnapped = i === sentences.length - 1 ? true : interior[i].snapped;
    const localDrift = Math.max(
      i === 0 ? 0 : interior[i - 1].drift,
      i === sentences.length - 1 ? 0 : interior[i].drift
    );

    let confidence: number;
    if (leftSnapped && rightSnapped) {
      confidence = 1;
    } else if (leftSnapped || rightSnapped) {
      confidence = 0.75;
    } else if (localDrift < 0.4) {
      confidence = 0.5;
    } else {
      confidence = 0.35;
    }

    const snapped = i === 0 ? rightSnapped : interior[i - 1].snapped;
    const words = fitWordsInSentence(s.text, start, end, axis, lang);

    return {
      id: s.id,
      text: s.text,
      start,
      end,
      words,
      confidence,
      snapped,
    };
  });

  // Compute overall quality & short human note
  const interiorTotal = Math.max(0, sentences.length - 1);
  const snappedCount = interior.filter((c) => c.snapped).length;
  const snappedRatio = interiorTotal > 0 ? snappedCount / interiorTotal : 1;

  const expectedSec = stats.expectedSec;
  const ts = axis.totalSpeechSec;
  const lengthRatio = expectedSec > 0 ? (ts - expectedSec) / expectedSec : 0;
  const mismatch = expectedSec > 0 && Math.abs(lengthRatio) > 0.35;

  let quality: TimingResult['quality'];
  let qualityNote: string;

  if (interiorTotal > 0 && snapCandidates.length === 0) {
    quality = 'rough';
    qualityNote = mismatch
      ? lengthRatio > 0
        ? 'Your voice is much longer than the script — check the files match.'
        : 'Your voice is much shorter than the script — check the files match.'
      : 'Few pauses found — timing is estimated. You can fine-tune below.';
  } else if (snappedRatio >= 0.6 && !mismatch) {
    quality = 'good';
    qualityNote =
      interiorTotal === 0
        ? 'Timing looks good for your single sentence.'
        : `Timing looks good — ${snappedCount} of ${interiorTotal} sentence breaks matched real pauses.`;
  } else if (mismatch && snappedRatio < 0.6) {
    quality = 'rough';
    qualityNote =
      lengthRatio > 0
        ? 'Your voice is much longer than the script — check the files match.'
        : 'Your voice is much shorter than the script — check the files match.';
  } else if (snappedRatio >= 0.3) {
    quality = 'fair';
    qualityNote = mismatch
      ? lengthRatio > 0
        ? 'Your voice is much longer than the script — check the files match.'
        : 'Your voice is much shorter than the script — check the files match.'
      : `${snappedCount} of ${interiorTotal} sentence breaks matched pauses. Review below if needed.`;
  } else {
    quality = 'rough';
    qualityNote = 'Few pauses found — timing is estimated. You can fine-tune below.';
  }

  return {
    sentences: resultSentences,
    quality,
    qualityNote,
    analysisVersion: 1,
  };
}
