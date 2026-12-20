// Pure timeline builder: maps N2 voice-time scenes onto a quantized 0.1 s video timeline.
import {
  FILM_PLAN_LIMITS,
  type FilmScene,
  type ScriptAnalysis,
  type TimingResult,
} from '../types.ts';

export interface TimelineScene {
  sceneId: string;
  start: number; // video timeline seconds (multiple of 0.1)
  end: number; // video timeline seconds (multiple of 0.1)
  seconds: number; // end - start (multiple of 0.1, 4.5..30.0)
  sentenceIds: string[];
  source: FilmScene;
  sourceSceneIds: string[];
}

export interface TimelineResult {
  offsetSec: number;
  totalSec: number;
  scenes: TimelineScene[];
  notes: string[];
}

function round1(n: number): number {
  return Math.round(n * 10) / 10;
}

function round3(n: number): number {
  return Math.round(n * 1000) / 1000;
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
}

export interface TimelineBounds {
  speechStart?: number;
  speechEnd?: number;
  voiceDurationSec?: number;
}

/**
 * Builds the video timeline from voice timing and N2 scenes.
 * - `offsetSec = max(0, speechStart - 0.4)`
 * - `totalSec = min(voiceDuration, speechEnd + 0.6) - offsetSec` rounded UP to 0.1 (<= 61 s)
 * - Quantizes each boundary directly from its exact time (no cumulative drift)
 * - Merges scenes < 4.5 s and splits scenes > 30 s, recording notes
 */
export function buildTimeline(
  timing: TimingResult,
  analysis: ScriptAnalysis,
  scenesInput?: FilmScene[],
  bounds?: TimelineBounds
): TimelineResult {
  const notes: string[] = [];
  const rawScenes = (scenesInput ?? analysis.scenes).filter((s) => Boolean(s));
  const sentences = timing.sentences;
  const sentById = new Map(sentences.map((s) => [s.id, s]));

  const firstSentStart = sentences.length > 0 ? sentences[0].start : 0;
  const lastSentEnd = sentences.length > 0 ? sentences[sentences.length - 1].end : 6;
  const speechStart = bounds?.speechStart ?? firstSentStart;
  const speechEnd = bounds?.speechEnd ?? lastSentEnd;
  const voiceDuration = bounds?.voiceDurationSec ?? Math.max(speechEnd, lastSentEnd);

  const offsetSec = round3(Math.max(0, speechStart - 0.4));
  const rawEnd = Math.min(Math.max(voiceDuration, speechEnd), speechEnd + 0.6);
  const rawTotal = Math.max(0.1, rawEnd - offsetSec);

  let totalSec = round1(Math.ceil(rawTotal * 10 - 1e-9) / 10);
  if (totalSec > FILM_PLAN_LIMITS.maxTotalSec) {
    totalSec = FILM_PLAN_LIMITS.maxTotalSec;
    notes.push(`Trimmed timeline to ${FILM_PLAN_LIMITS.maxTotalSec} s engine limit.`);
  }
  if (totalSec < FILM_PLAN_LIMITS.minSceneSec) {
    totalSec = FILM_PLAN_LIMITS.minSceneSec;
    notes.push(`Extended short timeline to ${FILM_PLAN_LIMITS.minSceneSec} s minimum.`);
  }

  // Fallback if no scenes exist
  if (rawScenes.length === 0) {
    const fallbackScene: FilmScene = {
      id: 'sc1',
      title: 'Scene 1',
      start: offsetSec,
      end: offsetSec + totalSec,
      sentenceIds: sentences.map((s) => s.id),
      setId: 'town-street',
      hour: 'afternoon',
      characterIds: analysis.characters.slice(0, 3).map((c) => c.id),
      extras: [],
    };
    return {
      offsetSec,
      totalSec,
      scenes: splitLongScene({
        sceneId: fallbackScene.id,
        start: 0,
        end: totalSec,
        seconds: totalSec,
        sentenceIds: fallbackScene.sentenceIds,
        source: fallbackScene,
        sourceSceneIds: [],
      }, sentById, offsetSec, notes),
      notes,
    };
  }

  // Sort scenes chronologically by start time
  const sorted = rawScenes.slice().sort((a, b) => a.start - b.start);

  // Quantize each scene boundary directly from its exact time (no accumulation drift)
  const exactBounds: number[] = [0];
  for (let i = 1; i < sorted.length; i += 1) {
    const shifted = sorted[i].start - offsetSec;
    const quantized = round1(clamp(shifted, 0, totalSec));
    exactBounds.push(quantized);
  }
  exactBounds.push(totalSec);

  // Ensure monotonic boundaries before building mutable list
  let items: TimelineScene[] = sorted.map((sc, idx) => {
    const start = exactBounds[idx];
    const end = Math.max(start, exactBounds[idx + 1]);
    return {
      sceneId: sc.id,
      start,
      end,
      seconds: round1(end - start),
      sentenceIds: [...sc.sentenceIds],
      source: sc,
      sourceSceneIds: [sc.id],
    };
  });

  // 1. Merge scenes shorter than 4.5 s with a neighbour
  const minTenths = Math.round(FILM_PLAN_LIMITS.minSceneSec * 10);
  let guard = 0;
  while (items.length > 1 && guard < 32) {
    guard += 1;
    const shortIdx = items.findIndex((it) => Math.round(it.seconds * 10) < minTenths);
    if (shortIdx < 0) break;

    let mergeA: number;
    let mergeB: number;
    if (shortIdx === 0) {
      mergeA = 0;
      mergeB = 1;
    } else if (shortIdx === items.length - 1) {
      mergeA = items.length - 2;
      mergeB = items.length - 1;
    } else {
      const prevDur = items[shortIdx - 1].seconds;
      const nextDur = items[shortIdx + 1].seconds;
      if (prevDur <= nextDur) {
        mergeA = shortIdx - 1;
        mergeB = shortIdx;
      } else {
        mergeA = shortIdx;
        mergeB = shortIdx + 1;
      }
    }

    const a = items[mergeA];
    const b = items[mergeB];
    const keepPrimary = a.seconds >= b.seconds ? a.source : b.source;
    const mergedCharIds = Array.from(
      new Set([...keepPrimary.characterIds, ...a.source.characterIds, ...b.source.characterIds])
    ).slice(0, 3);
    const merged: TimelineScene = {
      sceneId: keepPrimary.id,
      start: a.start,
      end: b.end,
      seconds: round1(b.end - a.start),
      sentenceIds: Array.from(new Set([...a.sentenceIds, ...b.sentenceIds])),
      source: {
        ...keepPrimary,
        characterIds: mergedCharIds,
        start: offsetSec + a.start,
        end: offsetSec + b.end,
        sentenceIds: Array.from(new Set([...a.sentenceIds, ...b.sentenceIds])),
      },
      sourceSceneIds: Array.from(new Set([...a.sourceSceneIds, ...b.sourceSceneIds])),
    };
    notes.push(`Merged short scene (${a.sceneId}/${b.sceneId}) to stay above ${FILM_PLAN_LIMITS.minSceneSec} s.`);
    items.splice(mergeA, 2, merged);
  }

  // 2. Split any scene longer than 30.0 s at nearest sentence boundary (or midpoint)
  const expanded: TimelineScene[] = [];
  for (const sc of items) {
    const pieces = splitLongScene(sc, sentById, offsetSec, notes);
    expanded.push(...pieces);
  }
  items = expanded;

  // 3. Cap total scene count at maxScenes by merging the adjacent pair with the minimum sum
  while (items.length > FILM_PLAN_LIMITS.maxScenes) {
    let bestIdx = 0;
    let bestSum = Infinity;
    for (let i = 0; i < items.length - 1; i += 1) {
      const s = items[i].seconds + items[i + 1].seconds;
      if (s < bestSum) {
        bestSum = s;
        bestIdx = i;
      }
    }
    const a = items[bestIdx];
    const b = items[bestIdx + 1];
    const merged: TimelineScene = {
      sceneId: a.sceneId,
      start: a.start,
      end: b.end,
      seconds: round1(b.end - a.start),
      sentenceIds: Array.from(new Set([...a.sentenceIds, ...b.sentenceIds])),
      source: {
        ...a.source,
        start: offsetSec + a.start,
        end: offsetSec + b.end,
        sentenceIds: Array.from(new Set([...a.sentenceIds, ...b.sentenceIds])),
      },
      sourceSceneIds: Array.from(new Set([...a.sourceSceneIds, ...b.sourceSceneIds])),
    };
    notes.push(`Merged scenes to stay within ${FILM_PLAN_LIMITS.maxScenes} scenes max.`);
    items.splice(bestIdx, 2, merged);
  }

  // Final pass: guarantee exact start=0, end=totalSec, seconds = round1(end - start)
  if (items.length > 0) {
    items[0].start = 0;
    items[0].seconds = round1(items[0].end - items[0].start);
    const last = items[items.length - 1];
    last.end = totalSec;
    last.seconds = round1(last.end - last.start);
  }

  return {
    offsetSec,
    totalSec,
    scenes: items,
    notes,
  };
}

function splitLongScene(
  sc: TimelineScene,
  sentById: Map<string, { id: string; start: number; end: number }>,
  offsetSec: number,
  notes: string[]
): TimelineScene[] {
  const maxTenths = Math.round(FILM_PLAN_LIMITS.maxSceneSec * 10);
  if (Math.round(sc.seconds * 10) <= maxTenths) {
    return [sc];
  }

  const partsNeeded = Math.ceil(sc.seconds / 28);
  const idealMid = sc.start + sc.seconds / partsNeeded;

  // Try splitting at the sentence boundary closest to idealMid that keeps both sides >= 4.5s
  let splitBoundary = -1;
  let splitSentIdx = -1;
  let bestDist = Infinity;

  for (let i = 1; i < sc.sentenceIds.length; i += 1) {
    const sent = sentById.get(sc.sentenceIds[i]);
    if (!sent) continue;
    const t = round1(sent.start - offsetSec);
    if (t - sc.start >= FILM_PLAN_LIMITS.minSceneSec && sc.end - t >= FILM_PLAN_LIMITS.minSceneSec) {
      const dist = Math.abs(t - idealMid);
      if (dist < bestDist) {
        bestDist = dist;
        splitBoundary = t;
        splitSentIdx = i;
      }
    }
  }

  if (splitBoundary < 0) {
    // No sentence boundary fits -> split evenly at midpoint rounded to 0.1
    splitBoundary = round1(clamp(idealMid, sc.start + FILM_PLAN_LIMITS.minSceneSec, sc.end - FILM_PLAN_LIMITS.minSceneSec));
    splitSentIdx = Math.max(1, Math.floor(sc.sentenceIds.length / 2));
  }

  const firstIds = sc.sentenceIds.slice(0, splitSentIdx);
  const secondIds = sc.sentenceIds.slice(splitSentIdx);
  // Keep at least 1 sentence id on each half if source had >= 1
  if (sc.sentenceIds.length > 0 && secondIds.length === 0) {
    secondIds.push(sc.sentenceIds[sc.sentenceIds.length - 1]);
  }
  if (sc.sentenceIds.length > 0 && firstIds.length === 0) {
    firstIds.push(sc.sentenceIds[0]);
  }

  const first: TimelineScene = {
    sceneId: sc.sceneId,
    start: sc.start,
    end: splitBoundary,
    seconds: round1(splitBoundary - sc.start),
    sentenceIds: firstIds,
    source: {
      ...sc.source,
      start: offsetSec + sc.start,
      end: offsetSec + splitBoundary,
      sentenceIds: firstIds,
    },
    sourceSceneIds: [...sc.sourceSceneIds],
  };
  const second: TimelineScene = {
    sceneId: `${sc.sceneId}b`,
    start: splitBoundary,
    end: sc.end,
    seconds: round1(sc.end - splitBoundary),
    sentenceIds: secondIds,
    source: {
      ...sc.source,
      id: `${sc.sceneId}b`,
      start: offsetSec + splitBoundary,
      end: offsetSec + sc.end,
      sentenceIds: secondIds,
    },
    sourceSceneIds: [...sc.sourceSceneIds],
  };

  notes.push(`Split scene ${sc.sceneId} (${sc.seconds.toFixed(1)} s) to stay under ${FILM_PLAN_LIMITS.maxSceneSec} s.`);
  return [
    ...splitLongScene(first, sentById, offsetSec, notes),
    ...splitLongScene(second, sentById, offsetSec, notes),
  ];
}
