import { estimateCaptionWords } from '../director/captions';
import type { VideoPlan } from '../plan/types';
import {
  ENGINE_LIMITS,
  SPEC_BOUNDS,
  type AssetRef,
  type CaptionWord,
  type Scene,
  type VideoSpec,
} from '../spec/types';
import { layoutScenes } from '../timeline/timeline';
import { clamp, roundNum } from '../util/rng';
import type { AlignNarrationResult } from './align';

export interface RetimeSpecOptions {
  assetId: string;
  mime: string;
  bytes: number;
  audioDurationSec: number;
  offsetSec?: number;
  gain?: number;
}

export interface RetimeReport {
  redistributed: boolean;
  usedIndexFallback: boolean;
  targetDurationSec: number;
  finalDurationSec: number;
  notes: string[];
}

const TAIL_AFTER_SPEECH_SEC = 0.4;
const AUDIO_END_PAD_SEC = 0.5;
const MAX_TRANSITION_RATIO = 0.4;

function clampTransitionsToNeighbors(scenes: Scene[]): Scene[] {
  return scenes.map((sc, idx) => {
    if (idx === 0 || !sc.transitionIn) return sc;
    const prev = scenes[idx - 1];
    const maxDur = roundNum(
      Math.min(SPEC_BOUNDS.transitionDurMax, MAX_TRANSITION_RATIO * Math.min(prev.dur, sc.dur)),
      3
    );
    if (sc.transitionIn.dur > maxDur) {
      return {
        ...sc,
        transitionIn: {
          ...sc.transitionIn,
          dur: Math.max(0, maxDur),
        },
      };
    }
    return sc;
  });
}

function redistributeDurations(rawDurs: readonly number[], targetTotal: number): {
  durations: number[];
  redistributed: boolean;
} {
  const n = rawDurs.length;
  if (n === 0) return { durations: [], redistributed: false };

  const minSum = n * SPEC_BOUNDS.sceneDurMin;
  const maxSum = n * SPEC_BOUNDS.sceneDurMax;
  const goal = clamp(roundNum(targetTotal, 3), minSum, maxSum);

  let redistributed = false;
  const durs = rawDurs.map((d) => {
    const c = clamp(roundNum(d, 3), SPEC_BOUNDS.sceneDurMin, SPEC_BOUNDS.sceneDurMax);
    if (Math.abs(c - d) > 0.001) redistributed = true;
    return c;
  });

  // Iteratively adjust remaining delta across scenes with headroom
  let guard = 0;
  while (guard < 40) {
    guard += 1;
    const sum = durs.reduce((a, b) => a + b, 0);
    const delta = goal - sum;
    if (Math.abs(delta) < 0.002) break;
    redistributed = true;

    const flexIndices: number[] = [];
    let flexRoom = 0;
    for (let i = 0; i < n; i += 1) {
      const room =
        delta > 0
          ? SPEC_BOUNDS.sceneDurMax - durs[i]
          : durs[i] - SPEC_BOUNDS.sceneDurMin;
      if (room > 0.001) {
        flexIndices.push(i);
        flexRoom += room;
      }
    }
    if (flexIndices.length === 0 || flexRoom <= 0.001) break;

    for (const idx of flexIndices) {
      const room =
        delta > 0
          ? SPEC_BOUNDS.sceneDurMax - durs[idx]
          : durs[idx] - SPEC_BOUNDS.sceneDurMin;
      const share = delta * (room / flexRoom);
      durs[idx] = roundNum(
        clamp(durs[idx] + share, SPEC_BOUNDS.sceneDurMin, SPEC_BOUNDS.sceneDurMax),
        3
      );
    }
  }

  // Final rounding reconciliation on the last scene with room
  const roundedSum = durs.reduce((a, b) => a + b, 0);
  const residual = roundNum(goal - roundedSum, 3);
  if (Math.abs(residual) >= 0.001) {
    for (let i = n - 1; i >= 0; i -= 1) {
      const candidate = roundNum(durs[i] + residual, 3);
      if (candidate >= SPEC_BOUNDS.sceneDurMin && candidate <= SPEC_BOUNDS.sceneDurMax) {
        durs[i] = candidate;
        break;
      }
    }
  }

  return { durations: durs, redistributed };
}

function shiftWords(
  words: readonly CaptionWord[],
  offsetSec: number,
  totalDur: number
): CaptionWord[] {
  const out: CaptionWord[] = [];
  const cap = Math.min(words.length, ENGINE_LIMITS.captionWords);

  for (let i = 0; i < cap; i += 1) {
    const w = words[i];
    const prevEnd = out.length > 0 ? out[out.length - 1].t1 : 0;
    const t0 = roundNum(clamp(Math.max(w.t0 + offsetSec, prevEnd), 0, totalDur - 0.001), 4);
    const t1 = roundNum(clamp(w.t1 + offsetSec, t0 + 0.001, totalDur), 4);
    if (t1 > t0 && w.text.length > 0) {
      out.push({
        t0,
        t1,
        text: w.text.slice(0, 40),
        ...(w.brk === true ? { brk: true } : {}),
        ...(w.phraseStyle ? { phraseStyle: w.phraseStyle } : {}),
      });
    }
  }
  return out;
}

/**
 * Applies aligned voice spans and word timings to a VideoSpec while preserving
 * strict validator invariants (0 fixes, <= 60 s, clamped transitions).
 */
export function retimeSpec(
  spec: VideoSpec,
  align: AlignNarrationResult,
  opts: RetimeSpecOptions
): { spec: VideoSpec; report: RetimeReport } {
  const notes: string[] = [];
  const scenes = spec.scenes;
  const spansByBeatId = new Map(align.beatSpans.map((s) => [s.id, s]));
  const speechEnd =
    align.beatSpans.length > 0
      ? align.beatSpans[align.beatSpans.length - 1].t1
      : Math.max(SPEC_BOUNDS.totalDurMin, opts.audioDurationSec);

  const rawTargetEnd = Math.min(
    SPEC_BOUNDS.totalDurMax,
    Math.max(SPEC_BOUNDS.totalDurMin, opts.audioDurationSec + AUDIO_END_PAD_SEC),
    Math.max(SPEC_BOUNDS.totalDurMin, speechEnd + TAIL_AFTER_SPEECH_SEC)
  );
  const targetDurationSec = roundNum(rawTargetEnd, 3);

  let usedIndexFallback = false;
  const matchedSpans = scenes.map((sc, idx) => {
    const byId = sc.beatId ? spansByBeatId.get(sc.beatId) : undefined;
    if (byId) return byId;
    usedIndexFallback = true;
    return align.beatSpans[idx];
  });
  if (usedIndexFallback) {
    notes.push('One or more scenes lacked a matching beatId; aligned by scene index.');
  }

  // First scene starts at 0, each scene runs until next scene's start, last ends at targetDurationSec.
  const rawDurs: number[] = [];
  for (let i = 0; i < scenes.length; i += 1) {
    const start = i === 0 ? 0 : matchedSpans[i]?.t0 ?? (targetDurationSec * i) / scenes.length;
    const end =
      i === scenes.length - 1
        ? targetDurationSec
        : matchedSpans[i + 1]?.t0 ?? (targetDurationSec * (i + 1)) / scenes.length;
    rawDurs.push(Math.max(SPEC_BOUNDS.sceneDurMin, end - start));
  }

  const { durations, redistributed } = redistributeDurations(rawDurs, targetDurationSec);
  if (redistributed) {
    notes.push('Adjusted scene durations to stay within 0.5–30 s bounds.');
  }

  const resizedScenes: Scene[] = scenes.map((sc, idx) => ({
    ...sc,
    dur: durations[idx],
  }));
  const clampedScenes = clampTransitionsToNeighbors(resizedScenes);
  const laidOut = layoutScenes(clampedScenes);
  const finalDurationSec = roundNum(
    clamp(laidOut.totalDuration, SPEC_BOUNDS.totalDurMin, SPEC_BOUNDS.totalDurMax),
    3
  );

  const safeOffset = clamp(roundNum(opts.offsetSec ?? 0, 3), -10, SPEC_BOUNDS.totalDurMax);
  const safeGain = clamp(roundNum(opts.gain ?? 1, 3), 0, SPEC_BOUNDS.voiceGainMax);
  const safeWords = shiftWords(align.words, safeOffset, finalDurationSec);

  const nextAssets: Record<string, AssetRef> = {};
  if (spec.assets) {
    for (const [k, v] of Object.entries(spec.assets)) {
      if (v.kind !== 'voice') {
        nextAssets[k] = v;
      }
    }
  }
  nextAssets[opts.assetId] = {
    kind: 'voice',
    mime: (opts.mime || 'audio/mpeg').slice(0, 80),
    bytes: Math.max(0, Math.min(200_000_000, Math.round(opts.bytes))),
    durationSec: roundNum(Math.max(0, opts.audioDurationSec), 3),
  };

  const nextSpec: VideoSpec = {
    ...spec,
    meta: {
      ...spec.meta,
      durationSec: finalDurationSec,
    },
    scenes: laidOut.scenes,
    captions: {
      ...spec.captions,
      mode: 'words',
      words: safeWords,
    },
    audio: {
      voice: {
        assetId: opts.assetId,
        gain: safeGain,
        offsetSec: safeOffset,
      },
    },
    assets: nextAssets,
  };

  if (nextSpec.edit?.voiceClips !== undefined) {
    const { voiceClips: _dropVoiceClips, ...restEdit } = nextSpec.edit;
    void _dropVoiceClips;
    if (restEdit.clips && restEdit.clips.length > 0) {
      nextSpec.edit = restEdit;
    } else {
      delete nextSpec.edit;
    }
  }

  return {
    spec: nextSpec,
    report: {
      redistributed,
      usedIndexFallback,
      targetDurationSec,
      finalDurationSec,
      notes,
    },
  };
}

/**
 * Updates only the voice offset & gain cleanly without re-running full speech detection.
 */
export function updateVoiceSync(
  spec: VideoSpec,
  baseWords: readonly CaptionWord[],
  patch: { offsetSec?: number; gain?: number }
): VideoSpec {
  const voice = spec.audio.voice;
  if (!voice) return spec;

  const offsetSec = clamp(
    roundNum(patch.offsetSec ?? voice.offsetSec, 3),
    -1,
    1
  );
  const gain = clamp(
    roundNum(patch.gain ?? voice.gain, 3),
    0,
    SPEC_BOUNDS.voiceGainMax
  );
  const delta = offsetSec - voice.offsetSec;
  const sourceWords = baseWords.length > 0 ? baseWords : spec.captions.words ?? [];
  const nextWords =
    baseWords.length > 0
      ? shiftWords(sourceWords, offsetSec, spec.meta.durationSec)
      : shiftWords(sourceWords, delta, spec.meta.durationSec);

  return {
    ...spec,
    captions: {
      ...spec.captions,
      mode: 'words',
      words: nextWords,
    },
    audio: {
      voice: {
        ...voice,
        offsetSec,
        gain,
      },
    },
  };
}

/**
 * Removes the voice track and asset reference, restores original scene durations
 * when provided, and re-estimates captions deterministically.
 */
export function clearVoice(
  spec: VideoSpec,
  opts: { plan?: VideoPlan; originalDurations?: readonly number[] } = {}
): VideoSpec {
  const oldAssetId = spec.audio.voice?.assetId;
  const canRestore =
    opts.originalDurations && opts.originalDurations.length === spec.scenes.length;

  const restoredScenes: Scene[] = spec.scenes.map((sc, idx) => ({
    ...sc,
    dur: canRestore
      ? clamp(roundNum(opts.originalDurations![idx], 3), SPEC_BOUNDS.sceneDurMin, SPEC_BOUNDS.sceneDurMax)
      : sc.dur,
  }));

  const clampedScenes = clampTransitionsToNeighbors(restoredScenes);
  const laidOut = layoutScenes(clampedScenes);
  const totalDur = roundNum(
    clamp(laidOut.totalDuration, SPEC_BOUNDS.totalDurMin, SPEC_BOUNDS.totalDurMax),
    3
  );

  // Strip removed voice asset while preserving any non-voice assets
  let nextAssets: Record<string, AssetRef> | undefined;
  if (spec.assets) {
    const remaining: Record<string, AssetRef> = {};
    for (const [k, v] of Object.entries(spec.assets)) {
      if (k !== oldAssetId && v.kind !== 'voice') {
        remaining[k] = v;
      }
    }
    if (Object.keys(remaining).length > 0) {
      nextAssets = remaining;
    }
  }

  let nextWords: CaptionWord[] = spec.captions.words ?? [];
  if (opts.plan) {
    const durByBeatId = new Map<string, number>();
    laidOut.scenes.forEach((sc, idx) => {
      if (sc.beatId) durByBeatId.set(sc.beatId, sc.dur);
      else if (opts.plan!.beats[idx]) durByBeatId.set(opts.plan!.beats[idx].id, sc.dur);
    });
    const planWithDurations: VideoPlan = {
      ...opts.plan,
      beats: opts.plan.beats.map((b, idx) => ({
        ...b,
        seconds: durByBeatId.get(b.id) ?? laidOut.scenes[idx]?.dur ?? b.seconds,
      })),
    };
    nextWords = estimateCaptionWords(planWithDurations);
  }

  const nextSpec: VideoSpec = {
    ...spec,
    meta: {
      ...spec.meta,
      durationSec: totalDur,
    },
    scenes: laidOut.scenes,
    captions: {
      ...spec.captions,
      mode: 'words',
      words: nextWords,
    },
    audio: {},
  };

  if (nextAssets) {
    nextSpec.assets = nextAssets;
  } else {
    delete nextSpec.assets;
  }

  if (nextSpec.edit?.voiceClips !== undefined) {
    const { voiceClips: _dropVoiceClips, ...restEdit } = nextSpec.edit;
    void _dropVoiceClips;
    if (restEdit.clips && restEdit.clips.length > 0) {
      nextSpec.edit = restEdit;
    } else {
      delete nextSpec.edit;
    }
  }

  return nextSpec;
}
