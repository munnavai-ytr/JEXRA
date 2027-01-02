import {
  getClipOutputDuration,
  initClips,
  isDefaultSpeed,
  MAX_EDITED_VIDEO_SEC,
  normalizeClipSpeed,
  resolveClips,
  SPEC_BOUNDS,
  SPEED_TOO_LONG_MESSAGE,
  type EditClip,
  type EditSpec,
  type EditSpeedBaseline,
  type EditVoiceClip,
  type VideoSpec,
} from '@/lib/engine';
import { getEffectiveClips } from './clipOps';
import { getEffectiveVoiceClips, resolveVoiceFileDuration } from './voiceClipOps';

export interface SpeedOpOutcome {
  ok: true;
  spec: VideoSpec;
  label: string;
  selectedClipId?: string | null;
  selectedVoiceClipId?: string | null;
}

export interface SpeedOpRejected {
  ok: false;
  error: string;
}

export type SpeedOpResult = SpeedOpOutcome | SpeedOpRejected;

function round4(val: number): number {
  return Math.round(val * 10000) / 10000;
}

function clampCaptionTime(t: number): number {
  return round4(Math.max(0, Math.min(MAX_EDITED_VIDEO_SEC, t)));
}

function cloneEditClip(clip: EditClip): EditClip {
  const speed = normalizeClipSpeed(clip.speed);
  return {
    id: clip.id,
    sceneId: clip.sceneId,
    in: clip.in,
    out: clip.out,
    ...(!isDefaultSpeed(speed) ? { speed } : {}),
    ...(clip.transition ? { transition: { ...clip.transition } } : {}),
    ...(clip.keys && clip.keys.length > 0
      ? { keys: clip.keys.map((k) => ({ ...k })) }
      : {}),
  };
}

function cloneVoiceClip(v: EditVoiceClip): EditVoiceClip {
  const speed = normalizeClipSpeed(v.speed);
  return {
    id: v.id,
    in: v.in,
    out: v.out,
    at: v.at,
    ...(v.lane === 1 ? { lane: 1 as const } : {}),
    ...(!isDefaultSpeed(speed) ? { speed } : {}),
    ...(v.changePitch ? { changePitch: true } : {}),
    ...(v.gain !== undefined ? { gain: v.gain } : {}),
    ...(v.fadeInSec !== undefined ? { fadeInSec: v.fadeInSec } : {}),
    ...(v.fadeOutSec !== undefined ? { fadeOutSec: v.fadeOutSec } : {}),
  };
}

function getVoiceTrackMaxEndSec(
  voiceClips: readonly EditVoiceClip[],
  offsetSec: number
): number {
  let maxEnd = 0;
  for (let i = 0; i < voiceClips.length; i += 1) {
    const v = voiceClips[i];
    const end = Math.max(0, v.at + offsetSec + getClipOutputDuration(v.in, v.out, v.speed));
    if (end > maxEnd) maxEnd = end;
  }
  return maxEnd;
}

function getCaptionsMaxEndSec(spec: VideoSpec): number {
  const words = spec.captions.words;
  if (!words || words.length === 0) return 0;
  let maxEnd = 0;
  for (let i = 0; i < words.length; i += 1) {
    if (words[i].t1 > maxEnd) maxEnd = words[i].t1;
  }
  return maxEnd;
}

function getClipsTotalDurSec(clips: readonly EditClip[]): number {
  let total = 0;
  for (let i = 0; i < clips.length; i += 1) {
    total += getClipOutputDuration(clips[i].in, clips[i].out, clips[i].speed);
  }
  return round4(total);
}

function preserveEditExtras(
  spec: VideoSpec,
  patch: Pick<EditSpec, 'clips' | 'voiceClips'> & {
    keepBaseline?: boolean;
  }
): EditSpec {
  const next: EditSpec = {};
  if (patch.clips !== undefined) {
    next.clips = patch.clips;
  } else if (spec.edit?.clips !== undefined) {
    next.clips = spec.edit.clips.map(cloneEditClip);
  }
  if (patch.voiceClips !== undefined) {
    next.voiceClips = patch.voiceClips;
  } else if (spec.edit?.voiceClips !== undefined) {
    next.voiceClips = spec.edit.voiceClips.map(cloneVoiceClip);
  }
  if (patch.keepBaseline !== false) {
    if (spec.edit?.globalSpeed !== undefined) next.globalSpeed = spec.edit.globalSpeed;
    if (spec.edit?.speedBaseline !== undefined) {
      next.speedBaseline = {
        ...(spec.edit.speedBaseline.clips
          ? { clips: spec.edit.speedBaseline.clips.map((c) => ({ ...c })) }
          : {}),
        ...(spec.edit.speedBaseline.voiceClips
          ? { voiceClips: spec.edit.speedBaseline.voiceClips.map((v) => ({ ...v })) }
          : {}),
        ...(spec.edit.speedBaseline.captions
          ? { captions: spec.edit.speedBaseline.captions.map((w) => ({ ...w })) }
          : {}),
        ...(spec.edit.speedBaseline.voiceOffsetSec !== undefined
          ? { voiceOffsetSec: spec.edit.speedBaseline.voiceOffsetSec }
          : {}),
      };
    }
  }
  return next;
}

/**
 * Sets the playback speed of a single video clip (`[0.25, 4]`).
 * Rejects without modifying the spec if the resulting video exceeds 180s.
 */
export function setVideoClipSpeed(
  spec: VideoSpec,
  clipId: string,
  nextSpeedRaw: number
): SpeedOpResult | null {
  if (!Number.isFinite(nextSpeedRaw)) return null;
  const nextSpeed = normalizeClipSpeed(nextSpeedRaw);
  const effective = getEffectiveClips(spec);
  const idx = effective.findIndex((c) => c.id === clipId);
  if (idx < 0) return null;

  const curEff = effective[idx];
  if (Math.abs(curEff.speed - nextSpeed) < 1e-4) {
    return null;
  }

  const resolved = resolveClips(spec);
  const editable = resolved ? resolved.map(cloneEditClip) : initClips(spec).map(cloneEditClip);
  const nextClips = editable.map((clip, i) => {
    if (i !== idx) return clip;
    const base = cloneEditClip(clip);
    if (isDefaultSpeed(nextSpeed)) {
      delete base.speed;
    } else {
      base.speed = nextSpeed;
    }
    return base;
  });

  const nextTotalDur = getClipsTotalDurSec(nextClips);
  if (nextTotalDur > MAX_EDITED_VIDEO_SEC + 1e-4) {
    return { ok: false, error: SPEED_TOO_LONG_MESSAGE };
  }

  return {
    ok: true,
    spec: {
      ...spec,
      edit: preserveEditExtras(spec, { clips: nextClips }),
    },
    label: 'Change speed',
    selectedClipId: clipId,
  };
}

/**
 * Sets the playback speed and pitch-shift option of a single audio/voice clip.
 * - Retimes caption words inside the clip's timeline span so captions stay in sync.
 * - Shifts later clips in the same lane rightward if needed so they never overlap.
 * - Rejects without modifying the spec if total edited duration would exceed 180s.
 */
export function setAudioClipSpeed(
  spec: VideoSpec,
  voiceClipId: string,
  nextSpeedRaw: number,
  nextChangePitchRaw?: boolean,
  voiceDurationSec?: number
): SpeedOpResult | null {
  if (!spec.audio.voice || !Number.isFinite(nextSpeedRaw)) return null;
  const nextSpeed = normalizeClipSpeed(nextSpeedRaw);
  const fileDur = resolveVoiceFileDuration(spec, voiceDurationSec);
  const pieces = getEffectiveVoiceClips(spec, fileDur > 0 ? fileDur : undefined);
  const idx = pieces.findIndex((p) => p.id === voiceClipId);
  if (idx < 0) return null;

  const target = pieces[idx];
  const oldSpeed = normalizeClipSpeed(target.speed);
  const oldChangePitch = Boolean(target.changePitch);
  const nextChangePitch =
    nextChangePitchRaw !== undefined ? Boolean(nextChangePitchRaw) : oldChangePitch;

  if (
    Math.abs(oldSpeed - nextSpeed) < 1e-4 &&
    oldChangePitch === nextChangePitch
  ) {
    return null;
  }

  const offset = spec.audio.voice.offsetSec;
  const oldDur = getClipOutputDuration(target.in, target.out, oldSpeed);
  const newDur = getClipOutputDuration(target.in, target.out, nextSpeed);
  const oldStart = target.at + offset;
  const oldEnd = oldStart + oldDur;
  const lane: 0 | 1 = target.lane === 1 ? 1 : 0;

  // Build next pieces and shift later clips in the same lane to prevent overlaps
  const nextPieces: EditVoiceClip[] = pieces.map((p, i) => {
    const cloned = cloneVoiceClip(p);
    if (i !== idx) return cloned;
    if (isDefaultSpeed(nextSpeed)) {
      delete cloned.speed;
    } else {
      cloned.speed = nextSpeed;
    }
    if (nextChangePitch) {
      cloned.changePitch = true;
    } else {
      delete cloned.changePitch;
    }
    return cloned;
  });

  // Sort same-lane indices by `at` so we push only clips that would overlap
  const sameLaneIndices = nextPieces
    .map((p, i) => ({ p, i }))
    .filter(({ p }) => (p.lane === 1 ? 1 : 0) === lane)
    .sort((a, b) => a.p.at - b.p.at || a.p.in - b.p.in);

  const posInLane = sameLaneIndices.findIndex(({ i }) => i === idx);
  let shiftFromOldEnd = 0;
  let firstShiftedOldAt: number | null = null;
  if (posInLane >= 0) {
    let prevEnd = nextPieces[idx].at + newDur;
    for (let k = posInLane + 1; k < sameLaneIndices.length; k += 1) {
      const otherIdx = sameLaneIndices[k].i;
      const other = nextPieces[otherIdx];
      const otherOldAt = pieces[otherIdx].at;
      if (other.at < prevEnd - 1e-6) {
        const push = round4(prevEnd - other.at);
        if (firstShiftedOldAt === null) {
          firstShiftedOldAt = otherOldAt;
          shiftFromOldEnd = push;
        }
        other.at = round4(other.at + push);
      }
      prevEnd = other.at + getClipOutputDuration(other.in, other.out, other.speed);
    }
  }

  // Retime caption words inside the changed voice clip range, and shift words after any pushed neighbour
  let nextWords = spec.captions.words;
  if (nextWords && nextWords.length > 0 && oldDur > 1e-4) {
    const ratio = newDur / oldDur;
    const minWordSec = 0.04;
    const updated: typeof nextWords = [];
    for (let i = 0; i < nextWords.length; i += 1) {
      const w = nextWords[i];
      const mid = (w.t0 + w.t1) / 2;
      let t0 = w.t0;
      let t1 = w.t1;
      if (mid >= oldStart - 1e-4 && mid <= oldEnd + 1e-4) {
        const rel0 = Math.max(0, w.t0 - oldStart);
        const rel1 = Math.max(rel0 + minWordSec, w.t1 - oldStart);
        t0 = round4(Math.max(0, oldStart + rel0 * ratio));
        t1 = round4(Math.max(t0 + minWordSec, oldStart + rel1 * ratio));
      } else if (
        firstShiftedOldAt !== null &&
        shiftFromOldEnd > 0 &&
        w.t0 >= firstShiftedOldAt + offset - 1e-4
      ) {
        t0 = round4(Math.max(0, w.t0 + shiftFromOldEnd));
        t1 = round4(Math.max(t0 + minWordSec, w.t1 + shiftFromOldEnd));
      }
      updated.push({ ...w, t0, t1 });
    }
    // Check max word end before committing
    const maxWordEnd = updated.reduce((acc, w) => Math.max(acc, w.t1), 0);
    if (maxWordEnd > MAX_EDITED_VIDEO_SEC + 1e-4) {
      return { ok: false, error: SPEED_TOO_LONG_MESSAGE };
    }
    // Ensure strictly non-overlapping words
    for (let i = 0; i < updated.length; i += 1) {
      if (i > 0 && updated[i].t0 < updated[i - 1].t1) {
        if (updated[i].t0 >= updated[i - 1].t0 + minWordSec) {
          updated[i - 1] = { ...updated[i - 1], t1: updated[i].t0 };
        } else {
          updated[i] = {
            ...updated[i],
            t0: updated[i - 1].t1,
            t1: Math.max(updated[i - 1].t1 + minWordSec, updated[i].t1),
          };
        }
      }
      updated[i] = {
        ...updated[i],
        t0: clampCaptionTime(updated[i].t0),
        t1: clampCaptionTime(Math.max(updated[i].t0 + minWordSec, updated[i].t1)),
      };
    }
    nextWords = updated;
  }

  const maxVoiceEnd = getVoiceTrackMaxEndSec(nextPieces, offset);
  const videoEnd = getClipsTotalDurSec(getEffectiveClips(spec));
  if (Math.max(maxVoiceEnd, videoEnd) > MAX_EDITED_VIDEO_SEC + 1e-4) {
    return { ok: false, error: SPEED_TOO_LONG_MESSAGE };
  }

  nextPieces.sort(
    (a, b) => a.at - b.at || a.in - b.in || (a.lane === 1 ? 1 : 0) - (b.lane === 1 ? 1 : 0)
  );

  return {
    ok: true,
    spec: {
      ...spec,
      captions: {
        ...spec.captions,
        ...(nextWords ? { words: nextWords } : {}),
      },
      edit: preserveEditExtras(spec, { voiceClips: nextPieces }),
    },
    label: 'Change speed',
    selectedVoiceClipId: voiceClipId,
  };
}

export const setVoiceClipSpeed = setAudioClipSpeed;

/**
 * Scales every video clip, voice clip, caption word, and voice offset together
 * using an exact baseline snapshot (`edit.speedBaseline`), so repeated speed
 * changes and returning to `1x` restore the original timing with zero drift.
 */
export function applyWholeVideoSpeed(
  spec: VideoSpec,
  targetSpeedRaw: number,
  opts?: {
    changePitch?: boolean;
    voiceDurationSec?: number;
  }
): SpeedOpResult | null {
  if (!Number.isFinite(targetSpeedRaw)) return null;
  const targetSpeed = normalizeClipSpeed(targetSpeedRaw);
  const prevGlobal = normalizeClipSpeed(spec.edit?.globalSpeed);
  const existingBaseline = spec.edit?.speedBaseline;

  const hasVoice = Boolean(spec.audio.voice);
  const fileDur = resolveVoiceFileDuration(spec, opts?.voiceDurationSec);
  const currentClips = resolveClips(spec)?.map(cloneEditClip) ?? initClips(spec).map(cloneEditClip);
  const currentVoice = hasVoice
    ? getEffectiveVoiceClips(spec, fileDur > 0 ? fileDur : undefined)
    : undefined;

  // Check if returning to 1x with no baseline and already default
  if (
    isDefaultSpeed(targetSpeed) &&
    !existingBaseline &&
    isDefaultSpeed(prevGlobal) &&
    opts?.changePitch === undefined
  ) {
    return null;
  }

  // Case 1: Restore original timing when returning to 1x from a saved baseline
  if (isDefaultSpeed(targetSpeed) && existingBaseline) {
    const baseClipMap = new Map((existingBaseline.clips ?? []).map((c) => [c.id, c]));
    const restoredClips = currentClips.map((c) => {
      const base = baseClipMap.get(c.id);
      const next = cloneEditClip(c);
      if (base && base.speed !== undefined && !isDefaultSpeed(base.speed)) {
        next.speed = normalizeClipSpeed(base.speed);
      } else {
        delete next.speed;
      }
      return next;
    });

    const baseVoiceMap = new Map((existingBaseline.voiceClips ?? []).map((v) => [v.id, v]));
    const restoredVoice = currentVoice?.map((v) => {
      const base = baseVoiceMap.get(v.id);
      const next = cloneVoiceClip(v);
      if (base) {
        next.at = base.at;
        if (base.speed !== undefined && !isDefaultSpeed(base.speed)) {
          next.speed = normalizeClipSpeed(base.speed);
        } else {
          delete next.speed;
        }
        const pitch = opts?.changePitch !== undefined ? opts.changePitch : Boolean(base.changePitch);
        if (pitch) next.changePitch = true;
        else delete next.changePitch;
      } else if (opts?.changePitch !== undefined) {
        if (opts.changePitch) next.changePitch = true;
        else delete next.changePitch;
      }
      return next;
    });

    const restoredWords =
      spec.captions.words &&
      existingBaseline.captions &&
      existingBaseline.captions.length === spec.captions.words.length
        ? spec.captions.words.map((w, i) => ({
            ...w,
            t0: existingBaseline.captions![i].t0,
            t1: existingBaseline.captions![i].t1,
          }))
        : spec.captions.words;

    const restoredOffset =
      spec.audio.voice && existingBaseline.voiceOffsetSec !== undefined
        ? existingBaseline.voiceOffsetSec
        : spec.audio.voice?.offsetSec;

    const nextEdit: EditSpec = {
      clips: restoredClips,
      ...(restoredVoice !== undefined ? { voiceClips: restoredVoice } : {}),
    };

    return {
      ok: true,
      spec: {
        ...spec,
        captions: {
          ...spec.captions,
          ...(restoredWords ? { words: restoredWords } : {}),
        },
        audio: spec.audio.voice
          ? {
              ...spec.audio,
              voice: {
                ...spec.audio.voice,
                offsetSec: restoredOffset ?? spec.audio.voice.offsetSec,
              },
            }
          : spec.audio,
        edit: nextEdit,
      },
      label: 'Change speed',
    };
  }

  // Case 2: Scale relative to saved baseline (or snapshot current spec as baseline)
  const baseline: EditSpeedBaseline = existingBaseline ?? {
    clips: currentClips.map((c) => {
      const s = normalizeClipSpeed(c.speed);
      return {
        id: c.id,
        ...(!isDefaultSpeed(s) ? { speed: s } : {}),
      };
    }),
    ...(currentVoice !== undefined
      ? {
          voiceClips: currentVoice.map((v) => {
            const s = normalizeClipSpeed(v.speed);
            return {
              id: v.id,
              at: v.at,
              ...(!isDefaultSpeed(s) ? { speed: s } : {}),
              ...(v.changePitch ? { changePitch: true } : {}),
            };
          }),
        }
      : {}),
    ...(spec.captions.words && spec.captions.words.length > 0
      ? {
          captions: spec.captions.words.map((w) => ({
            t0: w.t0,
            t1: w.t1,
          })),
        }
      : {}),
    ...(spec.audio.voice ? { voiceOffsetSec: spec.audio.voice.offsetSec } : {}),
  };

  const baseClipMap = new Map((baseline.clips ?? []).map((c) => [c.id, c]));
  const scaledClips = currentClips.map((c) => {
    const baseSpeed = normalizeClipSpeed(baseClipMap.get(c.id)?.speed);
    const nextSpeed = normalizeClipSpeed(baseSpeed * targetSpeed);
    const next = cloneEditClip(c);
    if (isDefaultSpeed(nextSpeed)) delete next.speed;
    else next.speed = nextSpeed;
    return next;
  });

  const nextVideoDur = getClipsTotalDurSec(scaledClips);
  if (nextVideoDur > MAX_EDITED_VIDEO_SEC + 1e-4) {
    return { ok: false, error: SPEED_TOO_LONG_MESSAGE };
  }

  const baseOffset =
    baseline.voiceOffsetSec !== undefined
      ? baseline.voiceOffsetSec
      : (spec.audio.voice?.offsetSec ?? 0);
  const scaledOffset = round4(
    Math.max(-10, Math.min(SPEC_BOUNDS.totalDurMax, baseOffset / targetSpeed))
  );

  const baseVoiceMap = new Map((baseline.voiceClips ?? []).map((v) => [v.id, v]));
  const scaledVoice = currentVoice?.map((v) => {
    const base = baseVoiceMap.get(v.id);
    const baseSpeed = normalizeClipSpeed(base?.speed);
    const baseAt = base ? base.at : v.at * prevGlobal;
    const nextSpeed = normalizeClipSpeed(baseSpeed * targetSpeed);
    const next = cloneVoiceClip(v);
    next.at = round4(Math.max(0, baseAt / targetSpeed));
    if (isDefaultSpeed(nextSpeed)) delete next.speed;
    else next.speed = nextSpeed;
    const pitch =
      opts?.changePitch !== undefined
        ? opts.changePitch
        : Boolean(base?.changePitch ?? v.changePitch);
    if (pitch) next.changePitch = true;
    else delete next.changePitch;
    return next;
  });

  if (scaledVoice && getVoiceTrackMaxEndSec(scaledVoice, scaledOffset) > MAX_EDITED_VIDEO_SEC + 1e-4) {
    return { ok: false, error: SPEED_TOO_LONG_MESSAGE };
  }

  const scaledWords =
    spec.captions.words && spec.captions.words.length > 0
      ? spec.captions.words.map((w, i) => {
          const base =
            baseline.captions && baseline.captions.length === spec.captions.words!.length
              ? baseline.captions[i]
              : { t0: w.t0 * prevGlobal, t1: w.t1 * prevGlobal };
          const t0 = round4(Math.max(0, base.t0 / targetSpeed));
          const t1 = round4(Math.max(t0 + 0.04, base.t1 / targetSpeed));
          return { ...w, t0, t1 };
        })
      : spec.captions.words;

  if (scaledWords && scaledWords.some((w) => w.t1 > MAX_EDITED_VIDEO_SEC + 1e-4)) {
    return { ok: false, error: SPEED_TOO_LONG_MESSAGE };
  }

  // Enforce non-overlap on scaled caption words
  if (scaledWords) {
    for (let i = 1; i < scaledWords.length; i += 1) {
      if (scaledWords[i].t0 < scaledWords[i - 1].t1) {
        if (scaledWords[i].t0 >= scaledWords[i - 1].t0 + 0.04) {
          scaledWords[i - 1] = { ...scaledWords[i - 1], t1: scaledWords[i].t0 };
        } else {
          scaledWords[i] = {
            ...scaledWords[i],
            t0: scaledWords[i - 1].t1,
            t1: Math.max(scaledWords[i - 1].t1 + 0.04, scaledWords[i].t1),
          };
        }
      }
    }
  }

  const nextEdit: EditSpec = {
    clips: scaledClips,
    ...(scaledVoice !== undefined ? { voiceClips: scaledVoice } : {}),
    globalSpeed: targetSpeed,
    speedBaseline: baseline,
  };

  return {
    ok: true,
    spec: {
      ...spec,
      captions: {
        ...spec.captions,
        ...(scaledWords ? { words: scaledWords } : {}),
      },
      audio: spec.audio.voice
        ? {
            ...spec.audio,
            voice: {
              ...spec.audio.voice,
              offsetSec: scaledOffset,
            },
          }
        : spec.audio,
      edit: nextEdit,
    },
    label: 'Change speed',
  };
}

/**
 * Helper to estimate the new edited duration for live UI preview while dragging the slider.
 */
export function previewSpeedDuration(opts: {
  clipSourceDurSec: number;
  currentSpeed: number;
  nextSpeed: number;
  totalDurationSec: number;
  applyToAll: boolean;
  globalSpeedBaseline?: number;
}): { beforeSec: number; afterSec: number; exceedsLimit: boolean } {
  const nextS = normalizeClipSpeed(opts.nextSpeed);
  if (opts.applyToAll) {
    const baseGlobal = normalizeClipSpeed(opts.globalSpeedBaseline);
    const base1xSec = round4(Math.max(0, opts.totalDurationSec) * baseGlobal);
    const afterSec = round4(base1xSec / nextS);
    return {
      beforeSec: base1xSec,
      afterSec,
      exceedsLimit: afterSec > MAX_EDITED_VIDEO_SEC + 1e-4,
    };
  }
  const curS = normalizeClipSpeed(opts.currentSpeed);
  const base1xClipSec = Math.max(0, opts.clipSourceDurSec);
  const beforeClipSec = getClipOutputDuration(0, base1xClipSec, curS);
  const afterClipSec = getClipOutputDuration(0, base1xClipSec, nextS);
  const nextTotal = Math.max(0, opts.totalDurationSec - beforeClipSec + afterClipSec);
  return {
    beforeSec: base1xClipSec,
    afterSec: afterClipSec,
    exceedsLimit: nextTotal > MAX_EDITED_VIDEO_SEC + 1e-4,
  };
}

export { getCaptionsMaxEndSec };
