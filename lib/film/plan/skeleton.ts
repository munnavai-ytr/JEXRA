// Pure deterministic shot skeleton & 30 fps voice WordCue builder for a single scene.
import type { WordCue } from '../../shortkit/engine/types.ts';
import {
  FILM_PLAN_LIMITS,
  type FilmCharacter,
  type PlannedShot,
  type SentenceTag,
  type SentenceTime,
} from '../types.ts';

const FPS = 30;
const MIN_WORD_FRAMES = 4;
const MAX_PAUSE_EXT_FRAMES = Math.floor(0.25 * FPS); // 7 frames <= 0.25 s
const MIN_SHOT_TENTHS = Math.round(FILM_PLAN_LIMITS.minShotSec * 10); // 15
const MAX_SHOT_TENTHS = Math.round(FILM_PLAN_LIMITS.maxShotSec * 10); // 40

const PUNCT_PREF_RE = /[,;—–।?!.]['"’”)]*$/;
const CONJUNCTIONS = new Set([
  'and', 'but', 'or', 'so', 'because', 'while', 'when', 'then', 'yet', 'nor', 'if', 'although', 'though',
  'এবং', 'কিন্তু', 'তবে', 'আর', 'অথবা', 'কারণ', 'তাই', 'যখন', 'যদি', 'যেন', 'নাকি', 'তবু', 'ফলে',
]);

function normWordToken(raw: string): string {
  return raw
    .normalize('NFC')
    .replace(/^['"“‘(\[]+|['"”’),.;:!?।—–\]]+$/g, '')
    .toLowerCase();
}

function buildNamePairs(characters: FilmCharacter[]): Set<string> {
  const pairs = new Set<string>();
  for (const ch of characters) {
    const parts = ch.name
      .trim()
      .split(/\s+/)
      .map(normWordToken)
      .filter(Boolean);
    for (let i = 0; i < parts.length - 1; i += 1) {
      pairs.add(`${parts[i]}|${parts[i + 1]}`);
    }
  }
  return pairs;
}

function splitsCharacterNamePair(leftRaw: string, rightRaw: string, namePairs: Set<string>): boolean {
  if (namePairs.size === 0) return false;
  const l = normWordToken(leftRaw);
  const r = normWordToken(rightRaw);
  if (!l || !r) return false;
  if (namePairs.has(`${l}|${r}`)) return true;
  // Also tolerate common Bangla/English possessive/case suffixes on the second token (e.g., চাচার, চাচাকে)
  for (const pair of namePairs) {
    const [p1, p2] = pair.split('|');
    if (l === p1 && r.startsWith(p2) && r.length - p2.length <= 3) {
      return true;
    }
  }
  return false;
}

interface VideoWord {
  text: string;
  start: number; // video timeline seconds
  end: number;
  sentenceId: string;
}

interface SpeechUnit {
  start: number;
  end: number;
  kind: 'narration' | 'dialogue';
  speakerId?: string;
  sentenceIds: string[];
  words: VideoWord[];
  fallbackText: string;
}

export interface BuildSkeletonInput {
  sceneStart: number; // video timeline seconds (multiple of 0.1)
  sceneEnd: number; // video timeline seconds (multiple of 0.1)
  sentences: SentenceTime[]; // sentences belonging to this scene, in order
  tags: SentenceTag[];
  characters: FilmCharacter[];
  offsetSec: number;
}

function round1(n: number): number {
  return Math.round(n * 10) / 10;
}

function synthesizeWordsForSentence(s: SentenceTime, vStart: number, vEnd: number): VideoWord[] {
  const tokens = s.text.trim().split(/\s+/).filter(Boolean);
  if (tokens.length === 0) return [];
  const dur = Math.max(0.2, vEnd - vStart);
  const weights = tokens.map((t) => Math.max(1, Array.from(t).length));
  const totalW = weights.reduce((a, b) => a + b, 0);
  let cursor = vStart;
  return tokens.map((text, idx) => {
    const share = (dur * weights[idx]) / totalW;
    const end = idx === tokens.length - 1 ? vEnd : cursor + share;
    const w: VideoWord = { text, start: cursor, end, sentenceId: s.id };
    cursor = end;
    return w;
  });
}

function canMergeUnits(a: SpeechUnit, b: SpeechUnit): boolean {
  if (a.kind === 'dialogue' && b.kind === 'dialogue' && a.speakerId !== b.speakerId) {
    return false;
  }
  return true;
}

function mergeTwoUnits(a: SpeechUnit, b: SpeechUnit): SpeechUnit {
  const isDialogue = a.kind === 'dialogue' || b.kind === 'dialogue';
  const speakerId =
    a.kind === 'dialogue' ? a.speakerId : b.kind === 'dialogue' ? b.speakerId : undefined;
  const sentenceIds = Array.from(new Set([...a.sentenceIds, ...b.sentenceIds]));
  const words = [...a.words, ...b.words];
  const fallbackText =
    words.length > 0
      ? words.map((w) => w.text).join(' ')
      : [a.fallbackText, b.fallbackText].filter(Boolean).join(' ');
  return {
    start: a.start,
    end: b.end,
    kind: isDialogue ? 'dialogue' : 'narration',
    ...(speakerId ? { speakerId } : {}),
    sentenceIds,
    words,
    fallbackText,
  };
}

function splitUnitInto(unit: SpeechUnit, n: number, namePairs: Set<string> = new Set()): SpeechUnit[] {
  if (n <= 1) return [unit];
  const dur = unit.end - unit.start;
  const words = unit.words;

  // If not enough words to split at word boundaries, split time evenly keeping text on pieces
  if (words.length < n) {
    const out: SpeechUnit[] = [];
    for (let i = 0; i < n; i += 1) {
      const s = unit.start + (dur * i) / n;
      const e = i === n - 1 ? unit.end : unit.start + (dur * (i + 1)) / n;
      const sliceWords = words.slice(
        Math.floor((i * words.length) / n),
        Math.floor(((i + 1) * words.length) / n)
      );
      out.push({
        start: s,
        end: e,
        kind: unit.kind,
        ...(unit.speakerId ? { speakerId: unit.speakerId } : {}),
        sentenceIds: [...unit.sentenceIds],
        words: sliceWords,
        fallbackText: sliceWords.length > 0 ? sliceWords.map((w) => w.text).join(' ') : unit.fallbackText,
      });
    }
    return out;
  }

  // Pick n - 1 cut indices among words (gap before words[idx])
  const cutIndices: number[] = [];
  let prevCut = 0;
  for (let p = 1; p < n; p += 1) {
    const idealTime = unit.start + (dur * p) / n;
    const minIdx = prevCut + 1;
    const maxIdx = words.length - (n - p);

    // Check whether any non-splitting candidate exists within +-0.6 s of idealTime
    let hasSafeNearCandidate = false;
    for (let i = minIdx; i <= maxIdx; i += 1) {
      const gapTime = (words[i - 1].end + words[i].start) * 0.5;
      if (Math.abs(gapTime - idealTime) <= 0.6) {
        if (!splitsCharacterNamePair(words[i - 1].text, words[i].text, namePairs)) {
          hasSafeNearCandidate = true;
          break;
        }
      }
    }

    let bestIdx = minIdx;
    let bestScore = Infinity;

    for (let i = minIdx; i <= maxIdx; i += 1) {
      const gapTime = (words[i - 1].end + words[i].start) * 0.5;
      const dist = Math.abs(gapTime - idealTime);
      const splitsName = splitsCharacterNamePair(words[i - 1].text, words[i].text, namePairs);
      // Never split a two-word character name pair if another cut exists within +-0.6 s
      if (splitsName && hasSafeNearCandidate) continue;

      const hasPunct = PUNCT_PREF_RE.test(words[i - 1].text);
      const beforeConj = CONJUNCTIONS.has(normWordToken(words[i].text));
      const pauseBonus = Math.max(0, words[i].start - words[i - 1].end);
      // Prefer punctuation, conjunction starts, and longer gaps while staying close to ideal position
      const score =
        dist -
        (hasPunct ? 0.35 : 0) -
        (beforeConj ? 0.3 : 0) -
        Math.min(0.3, pauseBonus) +
        (splitsName ? 0.9 : 0);
      if (score < bestScore) {
        bestScore = score;
        bestIdx = i;
      }
    }
    cutIndices.push(bestIdx);
    prevCut = bestIdx;
  }

  const parts: SpeechUnit[] = [];
  let startIdx = 0;
  for (let p = 0; p < n; p += 1) {
    const endIdx = p < cutIndices.length ? cutIndices[p] : words.length;
    const chunkWords = words.slice(startIdx, endIdx);
    const s = p === 0 ? unit.start : (words[startIdx - 1].end + words[startIdx].start) * 0.5;
    const e = p === n - 1 ? unit.end : (words[endIdx - 1].end + words[endIdx].start) * 0.5;
    const chunkSentIds = Array.from(new Set(chunkWords.map((w) => w.sentenceId)));
    parts.push({
      start: s,
      end: e,
      kind: unit.kind,
      ...(unit.speakerId ? { speakerId: unit.speakerId } : {}),
      sentenceIds: chunkSentIds.length > 0 ? chunkSentIds : [...unit.sentenceIds],
      words: chunkWords,
      fallbackText: chunkWords.map((w) => w.text).join(' '),
    });
    startIdx = endIdx;
  }
  return parts;
}

/**
 * Quantizes shot durations in integer tenths of a second so:
 * - sum === totalTenths EXACTLY
 * - every duration is within [MIN_SHOT_TENTHS, MAX_SHOT_TENTHS]
 */
function quantizeDurationsToTenths(units: SpeechUnit[], totalTenths: number): number[] {
  const n = units.length;
  const minSum = n * MIN_SHOT_TENTHS;
  const maxSum = n * MAX_SHOT_TENTHS;

  // Start from exact cumulative boundaries
  const exactEnd = units.map((u) => u.end);
  const sceneStart = units[0].start;
  const rawDurs: number[] = [];
  let prev = sceneStart;
  for (let i = 0; i < n; i += 1) {
    const cur = i === n - 1 ? sceneStart + totalTenths / 10 : exactEnd[i];
    rawDurs.push(Math.max(1, Math.round((cur - prev) * 10)));
    prev = cur;
  }

  // Clamp each duration into [15, 40] (assuming feasible)
  const durs = rawDurs.map((d) =>
    minSum <= totalTenths && maxSum >= totalTenths
      ? Math.max(MIN_SHOT_TENTHS, Math.min(MAX_SHOT_TENTHS, d))
      : d
  );

  // Reconcile difference with totalTenths while staying inside [15, 40]
  let diff = totalTenths - durs.reduce((a, b) => a + b, 0);
  let safety = 0;
  while (diff !== 0 && safety < 500) {
    safety += 1;
    if (diff > 0) {
      // Add 1 tenth to the shot currently farthest below its ideal exact duration (or shortest < 40)
      let best = -1;
      let bestRoom = -Infinity;
      for (let i = 0; i < n; i += 1) {
        if (durs[i] >= MAX_SHOT_TENTHS) continue;
        const target = (units[i].end - units[i].start) * 10;
        const slack = target - durs[i];
        if (slack > bestRoom) {
          bestRoom = slack;
          best = i;
        }
      }
      if (best < 0) break;
      durs[best] += 1;
      diff -= 1;
    } else {
      // Subtract 1 tenth from the shot farthest above its ideal duration (or longest > 15)
      let best = -1;
      let bestExcess = -Infinity;
      for (let i = 0; i < n; i += 1) {
        if (durs[i] <= MIN_SHOT_TENTHS) continue;
        const target = (units[i].end - units[i].start) * 10;
        const excess = durs[i] - target;
        if (excess > bestExcess) {
          bestExcess = excess;
          best = i;
        }
      }
      if (best < 0) break;
      durs[best] -= 1;
      diff += 1;
    }
  }

  return durs;
}

function buildSceneWordCues(
  allWords: VideoWord[],
  sceneStart: number,
  sceneEnd: number
): WordCue[] {
  const totalFrames = Math.max(1, Math.round((sceneEnd - sceneStart) * FPS));
  if (allWords.length === 0) return [];

  const sorted = allWords.slice().sort((a, b) => a.start - b.start);
  const cues: WordCue[] = [];

  for (let i = 0; i < sorted.length; i += 1) {
    const w = sorted[i];
    let f0 = Math.round((w.start - sceneStart) * FPS);
    let f1 = Math.round((w.end - sceneStart) * FPS);

    const prevEnd = i > 0 ? cues[i - 1].f1 : 0;
    f0 = Math.max(prevEnd, Math.max(0, Math.min(totalFrames, f0)));
    f1 = Math.max(f0, Math.min(totalFrames, f1));

    // Next word start limit (never extend past next word's start)
    const nextRawStart =
      i < sorted.length - 1 ? Math.round((sorted[i + 1].start - sceneStart) * FPS) : totalFrames;
    const capEnd = Math.min(totalFrames, Math.max(f1, nextRawStart));

    // Extend up to 0.25 s (7 frames) into a trailing pause so subtitles don't flash off early
    if (capEnd > f1) {
      f1 = Math.min(capEnd, f1 + MAX_PAUSE_EXT_FRAMES);
    }

    // Enforce minimum 4 frames per word when space allows
    if (f1 - f0 < MIN_WORD_FRAMES) {
      const targetEnd = Math.min(totalFrames, f0 + MIN_WORD_FRAMES);
      if (targetEnd - f0 >= MIN_WORD_FRAMES) {
        f1 = targetEnd;
      } else {
        f1 = totalFrames;
        f0 = Math.max(prevEnd, Math.max(0, f1 - MIN_WORD_FRAMES));
      }
    }

    if (f0 < totalFrames) {
      cues.push({
        t: w.text,
        f0,
        f1: Math.max(f0 + 1, Math.min(totalFrames, f1)),
      });
    }
  }

  return cues;
}

/**
 * Pure, deterministic voice-driven shot skeleton builder.
 */
export function buildSkeleton(input: BuildSkeletonInput): {
  shots: PlannedShot[];
  words: WordCue[];
} {
  const { sceneStart, sceneEnd, sentences, tags, characters, offsetSec } = input;
  const totalTenths = Math.max(
    Math.round(FILM_PLAN_LIMITS.minSceneSec * 10),
    Math.round((sceneEnd - sceneStart) * 10)
  );
  const sceneSec = totalTenths / 10;
  const adjSceneEnd = round1(sceneStart + sceneSec);

  const validCharIds = new Set(characters.map((c) => c.id));
  const namePairs = buildNamePairs(characters);
  const tagBySent = new Map(tags.map((t) => [t.sentenceId, t]));

  const minShotsAllowed = Math.max(3, Math.ceil(sceneSec / FILM_PLAN_LIMITS.maxShotSec - 1e-9));
  const maxShotsAllowed = Math.min(
    FILM_PLAN_LIMITS.maxShotsPerScene,
    Math.floor(sceneSec / FILM_PLAN_LIMITS.minShotSec + 1e-9)
  );

  // 1. Build contiguous sentence units on the video timeline
  const allVideoWords: VideoWord[] = [];
  let units: SpeechUnit[] = [];

  if (sentences.length === 0) {
    units = [
      {
        start: sceneStart,
        end: adjSceneEnd,
        kind: 'narration',
        sentenceIds: [],
        words: [],
        fallbackText: '',
      },
    ];
  } else {
    for (let i = 0; i < sentences.length; i += 1) {
      const s = sentences[i];
      const uStart = i === 0 ? sceneStart : Math.max(sceneStart, Math.min(adjSceneEnd, s.start - offsetSec));
      const uEnd =
        i === sentences.length - 1
          ? adjSceneEnd
          : Math.max(uStart, Math.min(adjSceneEnd, sentences[i + 1].start - offsetSec));

      let vWords: VideoWord[];
      if (s.words && s.words.length > 0) {
        vWords = s.words.map((w) => ({
          text: w.text,
          start: Math.max(sceneStart, Math.min(adjSceneEnd, w.start - offsetSec)),
          end: Math.max(sceneStart, Math.min(adjSceneEnd, w.end - offsetSec)),
          sentenceId: s.id,
        }));
      } else {
        vWords = synthesizeWordsForSentence(s, uStart, uEnd);
      }
      allVideoWords.push(...vWords);

      const tag = tagBySent.get(s.id);
      const speakerId =
        tag?.speakerId && validCharIds.has(tag.speakerId) ? tag.speakerId : undefined;

      units.push({
        start: uStart,
        end: uEnd,
        kind: speakerId ? 'dialogue' : 'narration',
        ...(speakerId ? { speakerId } : {}),
        sentenceIds: [s.id],
        words: vWords,
        fallbackText: s.text.trim(),
      });
    }
  }

  // 2. Split any sentence unit longer than 4.0 s into ceil(dur / 3.6) word-aligned chunks
  const afterSplitLong: SpeechUnit[] = [];
  for (const u of units) {
    const dur = u.end - u.start;
    if (dur > FILM_PLAN_LIMITS.maxShotSec + 1e-6) {
      const chunks = Math.ceil(dur / 3.6);
      afterSplitLong.push(...splitUnitInto(u, chunks, namePairs));
    } else {
      afterSplitLong.push(u);
    }
  }
  units = afterSplitLong;

  // 3. Merge units shorter than 1.5 s with a compatible neighbour (never mix two different speakers)
  let guard = 0;
  while (units.length > 1 && guard < 100) {
    guard += 1;
    const shortIdx = units.findIndex((u) => u.end - u.start < FILM_PLAN_LIMITS.minShotSec - 1e-6);
    if (shortIdx < 0) break;

    const u = units[shortIdx];
    const hasPrev = shortIdx > 0;
    const hasNext = shortIdx < units.length - 1;
    const canNext = hasNext && canMergeUnits(u, units[shortIdx + 1]);
    const canPrev = hasPrev && canMergeUnits(units[shortIdx - 1], u);

    if (canNext && u.end - u.start + (units[shortIdx + 1].end - units[shortIdx + 1].start) <= FILM_PLAN_LIMITS.maxShotSec + 0.6) {
      const merged = mergeTwoUnits(u, units[shortIdx + 1]);
      units.splice(shortIdx, 2, merged);
    } else if (canPrev && u.end - u.start + (units[shortIdx - 1].end - units[shortIdx - 1].start) <= FILM_PLAN_LIMITS.maxShotSec + 0.6) {
      const merged = mergeTwoUnits(units[shortIdx - 1], u);
      units.splice(shortIdx - 1, 2, merged);
    } else if (canNext) {
      const merged = mergeTwoUnits(u, units[shortIdx + 1]);
      units.splice(shortIdx, 2, merged);
    } else if (canPrev) {
      const merged = mergeTwoUnits(units[shortIdx - 1], u);
      units.splice(shortIdx - 1, 2, merged);
    } else {
      // Surrounded by two DIFFERENT speakers -> extend the short unit by stealing from the longer neighbour
      const need = FILM_PLAN_LIMITS.minShotSec - (u.end - u.start);
      const prevDur = hasPrev ? units[shortIdx - 1].end - units[shortIdx - 1].start : 0;
      const nextDur = hasNext ? units[shortIdx + 1].end - units[shortIdx + 1].start : 0;
      if (hasNext && nextDur >= prevDur && nextDur - need >= 0.8) {
        u.end += need;
        units[shortIdx + 1].start += need;
      } else if (hasPrev && prevDur - need >= 0.8) {
        u.start -= need;
        units[shortIdx - 1].end -= need;
      } else {
        // Cannot merge or steal safely — exit loop and let tenths solver balance
        break;
      }
    }
  }

  // Re-split if a merge pushed any unit > 4.0 s
  const reSplit: SpeechUnit[] = [];
  for (const u of units) {
    const dur = u.end - u.start;
    if (dur > FILM_PLAN_LIMITS.maxShotSec + 1e-6) {
      reSplit.push(...splitUnitInto(u, Math.ceil(dur / 3.6), namePairs));
    } else {
      reSplit.push(u);
    }
  }
  units = reSplit;

  // 4. Enforce shot count within [minShotsAllowed, maxShotsAllowed]
  while (units.length > maxShotsAllowed && units.length > 1) {
    let bestIdx = -1;
    let bestSum = Infinity;
    for (let i = 0; i < units.length - 1; i += 1) {
      if (!canMergeUnits(units[i], units[i + 1])) continue;
      const sum = units[i].end - units[i].start + (units[i + 1].end - units[i + 1].start);
      if (sum < bestSum) {
        bestSum = sum;
        bestIdx = i;
      }
    }
    if (bestIdx < 0) {
      // Fallback: pick shortest adjacent pair even if different speakers (only happens on extreme rapid switching)
      bestIdx = 0;
      bestSum = Infinity;
      for (let i = 0; i < units.length - 1; i += 1) {
        const sum = units[i].end - units[i].start + (units[i + 1].end - units[i + 1].start);
        if (sum < bestSum) {
          bestSum = sum;
          bestIdx = i;
        }
      }
      // Keep the dominant speaker rather than mixing both
      const a = units[bestIdx];
      const b = units[bestIdx + 1];
      const dom = a.end - a.start >= b.end - b.start ? a : b;
      const merged: SpeechUnit = {
        start: a.start,
        end: b.end,
        kind: dom.kind,
        ...(dom.speakerId ? { speakerId: dom.speakerId } : {}),
        sentenceIds: Array.from(new Set([...a.sentenceIds, ...b.sentenceIds])),
        words: [...a.words, ...b.words],
        fallbackText: [...a.words, ...b.words].map((w) => w.text).join(' ') || dom.fallbackText,
      };
      units.splice(bestIdx, 2, merged);
    } else {
      const merged = mergeTwoUnits(units[bestIdx], units[bestIdx + 1]);
      units.splice(bestIdx, 2, merged);
    }
  }

  while (units.length < minShotsAllowed) {
    // Split the longest unit into 2
    let longestIdx = 0;
    let longestDur = -1;
    for (let i = 0; i < units.length; i += 1) {
      const d = units[i].end - units[i].start;
      if (d > longestDur) {
        longestDur = d;
        longestIdx = i;
      }
    }
    const split = splitUnitInto(units[longestIdx], 2, namePairs);
    units.splice(longestIdx, 1, ...split);
  }

  // Ensure durations sum to totalTenths exactly, each in [1.5, 4.0]
  const dursTenths = quantizeDurationsToTenths(units, totalTenths);
  const shots: PlannedShot[] = [];
  let cursorTenths = Math.round(sceneStart * 10);

  for (let i = 0; i < units.length; i += 1) {
    const u = units[i];
    const dT = dursTenths[i];
    const start = cursorTenths / 10;
    const end = (cursorTenths + dT) / 10;
    cursorTenths += dT;

    const text =
      u.words.length > 0 ? u.words.map((w) => w.text).join(' ') : u.fallbackText;

    shots.push({
      i,
      start: round1(start),
      end: round1(end),
      seconds: dT / 10,
      kind: u.kind,
      ...(u.kind === 'dialogue' && u.speakerId ? { speakerId: u.speakerId } : {}),
      sentenceIds: u.sentenceIds,
      text: text.trim(),
    });
  }

  const words = buildSceneWordCues(allVideoWords, sceneStart, adjSceneEnd);
  return { shots, words };
}
