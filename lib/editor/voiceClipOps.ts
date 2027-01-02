import {
  ENGINE_LIMITS,
  getClipOutputDuration,
  getClipSourceDuration,
  isDefaultSpeed,
  normalizeClipSpeed,
  outputToSourceTime,
  SPEC_BOUNDS,
  type EditSpec,
  type EditVoiceClip,
  type VideoSpec,
} from '@/lib/engine';

export const MIN_VOICE_CLIP_SEC = SPEC_BOUNDS.voiceClipDurMin;
export const MAX_VOICE_CLIPS = ENGINE_LIMITS.voiceClips;
export const VOICE_CUT_FADE_SEC = 0.01;
const EPSILON = 1e-6;

export type VoiceLane = 0 | 1;

export type VoiceClipOp =
  | { kind: 'split'; voiceClipId: string; playheadTimeSec: number }
  | { kind: 'delete'; voiceClipId: string }
  | { kind: 'trim'; voiceClipId: string; in: number; out: number }
  | { kind: 'move'; voiceClipId: string; at: number; lane?: VoiceLane }
  | { kind: 'set_gain'; voiceClipId?: string | null; gain: number; applyAll?: boolean }
  | {
      kind: 'set_fade';
      voiceClipId?: string | null;
      fadeInSec: number;
      fadeOutSec: number;
      applyAll?: boolean;
    }
  | { kind: 'reset_voice' };

export interface VoiceClipOpResult {
  spec: VideoSpec;
  label: string;
  selectedVoiceClipId?: string | null;
}

export interface VoiceClipTrimBounds {
  minIn: number;
  maxOut: number;
  fileDur: number;
  curIn: number;
  curOut: number;
  curAt: number;
  dur: number;
  speed: number;
}

export interface VoiceClipMoveBounds {
  dur: number;
  minAt: number;
  maxAt: number;
  curAt: number;
}

export interface ResolvedVoicePieceAtTime {
  piece: EditVoiceClip | null;
  pieceIndex: number;
  audioTimeSec: number;
  startSec: number;
  endSec: number;
  nextPieceStartSec: number | null;
}

function round4(val: number): number {
  return Math.round(val * 10000) / 10000;
}

function clampNum(val: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, val));
}

export function getVoiceClipLane(v: Pick<EditVoiceClip, 'lane'>): VoiceLane {
  return v.lane === 1 ? 1 : 0;
}

export function filterVoiceClipsByLane(
  pieces: readonly EditVoiceClip[],
  lane: VoiceLane
): EditVoiceClip[] {
  return pieces.filter((p) => getVoiceClipLane(p) === lane);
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

function buildEditWithVoiceClips(
  spec: VideoSpec,
  nextVoiceClips: EditVoiceClip[]
): EditSpec {
  return {
    ...(spec.edit?.clips && spec.edit.clips.length > 0
      ? {
          clips: spec.edit.clips.map((c) => ({
            ...c,
            ...(c.transition ? { transition: { ...c.transition } } : {}),
            ...(c.keys ? { keys: c.keys.map((k) => ({ ...k })) } : {}),
          })),
        }
      : {}),
    voiceClips: nextVoiceClips,
    ...(spec.edit?.globalSpeed !== undefined ? { globalSpeed: spec.edit.globalSpeed } : {}),
    ...(spec.edit?.speedBaseline !== undefined ? { speedBaseline: spec.edit.speedBaseline } : {}),
  };
}

function makeUniqueVoiceClipId(existing: readonly EditVoiceClip[]): string {
  const used = new Set(existing.map((c) => c.id));
  let maxNum = existing.length;
  for (const c of existing) {
    const match = /^voice_(\d+)$/.exec(c.id);
    if (match) {
      const n = Number.parseInt(match[1], 10);
      if (Number.isFinite(n) && n > maxNum) maxNum = n;
    }
  }
  let next = maxNum + 1;
  while (used.has(`voice_${next}`)) {
    next += 1;
  }
  return `voice_${next}`;
}

export function resolveVoiceFileDuration(
  spec: VideoSpec,
  voiceDurationSec?: number
): number {
  if (
    typeof voiceDurationSec === 'number' &&
    Number.isFinite(voiceDurationSec) &&
    voiceDurationSec > 0
  ) {
    return voiceDurationSec;
  }
  const voice = spec.audio.voice;
  if (!voice) return 0;
  const assetDur = spec.assets?.[voice.assetId]?.durationSec;
  if (typeof assetDur === 'number' && Number.isFinite(assetDur) && assetDur > 0) {
    return assetDur;
  }
  return 0;
}

/**
 * Returns the active sorted voice pieces for the timeline.
 * - Absent `spec.edit.voiceClips` synthesizes one whole voice piece `[0, voiceDur]` at `at: 0`.
 * - Empty array `[]` returns `[]` (all voice deleted).
 */
export function getEffectiveVoiceClips(
  spec: VideoSpec,
  voiceDurationSec?: number
): EditVoiceClip[] {
  if (!spec.audio.voice) return [];
  const raw = spec.edit?.voiceClips;
  if (raw !== undefined) {
    return raw
      .map(cloneVoiceClip)
      .sort((a, b) => a.at - b.at || a.in - b.in || getVoiceClipLane(a) - getVoiceClipLane(b));
  }
  const dur = resolveVoiceFileDuration(spec, voiceDurationSec);
  if (dur <= 0) return [];
  return [{ id: 'voice_1', in: 0, out: round4(dur), at: 0 }];
}

/**
 * Resolves which voice piece covers `timelineTimeSec` (after applying `offsetSec`),
 * plus the corresponding source-file playback time and next upcoming piece start.
 */
export function resolveVoicePieceAtTime(
  pieces: readonly EditVoiceClip[],
  offsetSec: number,
  timelineTimeSec: number
): ResolvedVoicePieceAtTime {
  const safeOff = Number.isFinite(offsetSec) ? offsetSec : 0;
  const safeT = Number.isFinite(timelineTimeSec) ? timelineTimeSec : 0;

  let nextPieceStartSec: number | null = null;
  for (let i = 0; i < pieces.length; i += 1) {
    const p = pieces[i];
    const dur = getClipOutputDuration(p.in, p.out, p.speed);
    if (dur <= EPSILON) continue;
    const startSec = p.at + safeOff;
    const endSec = startSec + dur;
    if (safeT >= startSec - 1e-4 && safeT < endSec - 1e-4) {
      const local = clampNum(safeT - startSec, 0, dur);
      return {
        piece: p,
        pieceIndex: i,
        audioTimeSec: clampNum(
          outputToSourceTime(startSec, p.in, p.speed, startSec + local),
          p.in,
          p.out
        ),
        startSec,
        endSec,
        nextPieceStartSec:
          i + 1 < pieces.length ? pieces[i + 1].at + safeOff : null,
      };
    }
    if (startSec > safeT && nextPieceStartSec === null) {
      nextPieceStartSec = startSec;
    }
  }

  return {
    piece: null,
    pieceIndex: -1,
    audioTimeSec: 0,
    startSec: 0,
    endSec: 0,
    nextPieceStartSec,
  };
}

export function canSplitVoiceClip(
  spec: VideoSpec,
  voiceClipId: string,
  playheadTimeSec: number,
  voiceDurationSec?: number
): { ok: true } | { ok: false; hint: string } {
  if (!spec.audio.voice) {
    return { ok: false, hint: 'No voice attached.' };
  }
  if (!Number.isFinite(playheadTimeSec)) {
    return { ok: false, hint: 'Move the playhead inside the voice piece to split.' };
  }
  const pieces = getEffectiveVoiceClips(spec, voiceDurationSec);
  if (pieces.length >= MAX_VOICE_CLIPS) {
    return { ok: false, hint: `Maximum of ${MAX_VOICE_CLIPS} voice pieces reached.` };
  }
  const target = pieces.find((p) => p.id === voiceClipId);
  if (!target) {
    return { ok: false, hint: 'Select a voice piece to split.' };
  }
  const offset = spec.audio.voice.offsetSec;
  const speed = normalizeClipSpeed(target.speed);
  const start = target.at + offset;
  const dur = getClipOutputDuration(target.in, target.out, speed);
  const within = playheadTimeSec - start;
  const cutIn = outputToSourceTime(start, target.in, speed, playheadTimeSec);
  const minSrcDur = MIN_VOICE_CLIP_SEC - EPSILON;
  if (
    within <= EPSILON ||
    dur - within <= EPSILON ||
    cutIn - target.in < minSrcDur ||
    target.out - cutIn < minSrcDur
  ) {
    return {
      ok: false,
      hint: 'Move the playhead inside the piece to leave at least 0.2s on each side.',
    };
  }
  return { ok: true };
}

export function splitVoiceClipAtTime(
  spec: VideoSpec,
  voiceClipId: string,
  playheadTimeSec: number,
  voiceDurationSec?: number
): VoiceClipOpResult | null {
  if (!spec.audio.voice || !Number.isFinite(playheadTimeSec)) return null;
  const pieces = getEffectiveVoiceClips(spec, voiceDurationSec);
  if (pieces.length >= MAX_VOICE_CLIPS) return null;

  const idx = pieces.findIndex((p) => p.id === voiceClipId);
  if (idx < 0) return null;

  const target = pieces[idx];
  const speed = normalizeClipSpeed(target.speed);
  const offset = spec.audio.voice.offsetSec;
  const start = target.at + offset;
  const outDur = getClipOutputDuration(target.in, target.out, speed);
  const leftOutDur = round4(playheadTimeSec - start);
  if (leftOutDur <= EPSILON || outDur - leftOutDur <= EPSILON) {
    return null;
  }

  const cutIn = round4(outputToSourceTime(start, target.in, speed, playheadTimeSec));
  if (
    cutIn - target.in < MIN_VOICE_CLIP_SEC - EPSILON ||
    target.out - cutIn < MIN_VOICE_CLIP_SEC - EPSILON
  ) {
    return null;
  }

  const targetLane = getVoiceClipLane(target);
  const sharedFields = {
    ...(targetLane === 1 ? { lane: 1 as const } : {}),
    ...(!isDefaultSpeed(speed) ? { speed } : {}),
    ...(target.changePitch ? { changePitch: true } : {}),
    ...(target.gain !== undefined ? { gain: target.gain } : {}),
  };
  const rightId = makeUniqueVoiceClipId(pieces);
  const leftPiece: EditVoiceClip = {
    id: target.id,
    in: target.in,
    out: cutIn,
    at: target.at,
    ...sharedFields,
    ...(target.fadeInSec !== undefined ? { fadeInSec: target.fadeInSec } : {}),
  };
  const rightPiece: EditVoiceClip = {
    id: rightId,
    in: cutIn,
    out: target.out,
    at: round4(target.at + getClipOutputDuration(target.in, cutIn, speed)),
    ...sharedFields,
    ...(target.fadeOutSec !== undefined ? { fadeOutSec: target.fadeOutSec } : {}),
  };

  const nextPieces = [
    ...pieces.slice(0, idx),
    leftPiece,
    rightPiece,
    ...pieces.slice(idx + 1),
  ];

  return {
    spec: {
      ...spec,
      edit: buildEditWithVoiceClips(spec, nextPieces),
    },
    label: 'Split voice',
    selectedVoiceClipId: rightId,
  };
}

export function deleteVoiceClipById(
  spec: VideoSpec,
  voiceClipId: string,
  voiceDurationSec?: number
): VoiceClipOpResult | null {
  if (!spec.audio.voice) return null;
  const pieces = getEffectiveVoiceClips(spec, voiceDurationSec);
  const idx = pieces.findIndex((p) => p.id === voiceClipId);
  if (idx < 0) return null;

  // Deleting leaves a silent gap; other pieces keep their `at` positions.
  const nextPieces = pieces.filter((_, i) => i !== idx);
  return {
    spec: {
      ...spec,
      edit: buildEditWithVoiceClips(spec, nextPieces),
    },
    label: 'Delete voice piece',
    selectedVoiceClipId: null,
  };
}

/**
 * Computes legal source-file `[minIn, maxOut]` trim bounds for a voice piece
 * so it stays inside the audio file, keeps `at >= 0`, and never overlaps neighbours.
 */
export function getVoiceClipTrimBounds(
  spec: VideoSpec,
  voiceClipId: string,
  voiceDurationSec?: number
): VoiceClipTrimBounds | null {
  if (!spec.audio.voice) return null;
  const pieces = getEffectiveVoiceClips(spec, voiceDurationSec);
  const idx = pieces.findIndex((p) => p.id === voiceClipId);
  if (idx < 0) return null;

  const target = pieces[idx];
  const targetLane = getVoiceClipLane(target);
  const sameLanePieces = pieces.filter((p) => getVoiceClipLane(p) === targetLane);
  const laneIdx = sameLanePieces.findIndex((p) => p.id === voiceClipId);

  const fileDur = Math.max(
    target.out,
    resolveVoiceFileDuration(spec, voiceDurationSec)
  );
  if (!Number.isFinite(fileDur) || fileDur <= 0) return null;

  // Trimming the left edge shifts `at` by `(nextIn - curIn)` so remaining audio stays synced.
  // So `nextIn >= curIn - curAt` keeps `at >= 0`, and if there is a previous piece ending at `prevEnd`
  // in the same lane, `nextIn >= curIn - (curAt - prevEnd)` prevents overlap.
  const speed = normalizeClipSpeed(target.speed);
  let minAtAllowed = 0;
  if (laneIdx > 0) {
    const prev = sameLanePieces[laneIdx - 1];
    minAtAllowed = Math.max(0, prev.at + getClipOutputDuration(prev.in, prev.out, prev.speed));
  }
  const minInFromTimeline =
    target.in - getClipSourceDuration(target.at - minAtAllowed, speed);
  const minIn = round4(clampNum(Math.max(0, minInFromTimeline), 0, target.out));

  let maxOutFromTimeline = fileDur;
  if (laneIdx >= 0 && laneIdx + 1 < sameLanePieces.length) {
    const next = sameLanePieces[laneIdx + 1];
    maxOutFromTimeline = Math.min(
      fileDur,
      target.in + getClipSourceDuration(next.at - target.at, speed)
    );
  }
  const maxOut = round4(clampNum(maxOutFromTimeline, target.in, fileDur));

  return {
    minIn,
    maxOut,
    fileDur: round4(fileDur),
    curIn: round4(target.in),
    curOut: round4(target.out),
    curAt: round4(target.at),
    dur: round4(getClipOutputDuration(target.in, target.out, speed)),
    speed,
  };
}

export function trimVoiceClipRange(
  spec: VideoSpec,
  voiceClipId: string,
  nextIn: number,
  nextOut: number,
  voiceDurationSec?: number
): VoiceClipOpResult | null {
  if (!spec.audio.voice || !Number.isFinite(nextIn) || !Number.isFinite(nextOut)) {
    return null;
  }
  const bounds = getVoiceClipTrimBounds(spec, voiceClipId, voiceDurationSec);
  if (!bounds) return null;

  const minDur = MIN_VOICE_CLIP_SEC;
  if (bounds.maxOut - bounds.minIn < minDur - EPSILON) return null;

  const inChanged = Math.abs(nextIn - bounds.curIn) >= 1e-4;
  const outChanged = Math.abs(nextOut - bounds.curOut) >= 1e-4;
  if (!inChanged && !outChanged) return null;

  let clampedIn = bounds.curIn;
  let clampedOut = bounds.curOut;

  if (inChanged && !outChanged) {
    clampedIn = round4(
      clampNum(nextIn, bounds.minIn, Math.max(bounds.minIn, bounds.curOut - minDur))
    );
  } else if (outChanged && !inChanged) {
    clampedOut = round4(
      clampNum(nextOut, Math.min(bounds.maxOut, bounds.curIn + minDur), bounds.maxOut)
    );
  } else {
    clampedIn = round4(clampNum(nextIn, bounds.minIn, bounds.maxOut - minDur));
    clampedOut = round4(clampNum(nextOut, clampedIn + minDur, bounds.maxOut));
  }

  if (
    Math.abs(clampedIn - bounds.curIn) < 1e-4 &&
    Math.abs(clampedOut - bounds.curOut) < 1e-4
  ) {
    return null;
  }

  const pieces = getEffectiveVoiceClips(spec, voiceDurationSec);
  const idx = pieces.findIndex((p) => p.id === voiceClipId);
  if (idx < 0) return null;

  const speed = normalizeClipSpeed(bounds.speed);
  const deltaOut =
    clampedIn >= bounds.curIn
      ? getClipOutputDuration(bounds.curIn, clampedIn, speed)
      : -getClipOutputDuration(clampedIn, bounds.curIn, speed);
  const nextAt = Math.max(0, round4(bounds.curAt + deltaOut));
  const nextPieces = pieces.map((p, i) =>
    i === idx
      ? {
          id: p.id,
          in: clampedIn,
          out: clampedOut,
          at: nextAt,
          ...(p.lane === 1 ? { lane: 1 as const } : {}),
          ...(!isDefaultSpeed(p.speed) ? { speed: normalizeClipSpeed(p.speed) } : {}),
          ...(p.changePitch ? { changePitch: true } : {}),
          ...(p.gain !== undefined ? { gain: p.gain } : {}),
          ...(p.fadeInSec !== undefined ? { fadeInSec: p.fadeInSec } : {}),
          ...(p.fadeOutSec !== undefined ? { fadeOutSec: p.fadeOutSec } : {}),
        }
      : p
  );

  return {
    spec: {
      ...spec,
      edit: buildEditWithVoiceClips(spec, nextPieces),
    },
    label: 'Trim voice',
    selectedVoiceClipId: voiceClipId,
  };
}

/**
 * Finds the nearest non-overlapping start time in `targetLane` for a piece of duration `dur`
 * trying to land near `desiredAt` within `[0, maxTimelineSec]`.
 * Returns `null` if no free space fits.
 */
export function resolveNearestFreeAtForLane(
  pieces: readonly EditVoiceClip[],
  movingId: string,
  dur: number,
  desiredAt: number,
  targetLane: VoiceLane,
  maxTimelineSec: number
): number | null {
  if (!Number.isFinite(dur) || dur <= 0 || !Number.isFinite(desiredAt)) return null;
  const safeMax =
    Number.isFinite(maxTimelineSec) && maxTimelineSec > 0 ? maxTimelineSec : 3600;
  if (safeMax + EPSILON < dur) return null;

  const blockers = pieces
    .filter((p) => p.id !== movingId && getVoiceClipLane(p) === targetLane)
    .sort((a, b) => a.at - b.at || a.in - b.in);

  const clampedDesired = clampNum(desiredAt, 0, Math.max(0, safeMax - dur));
  let bestAt: number | null = null;
  let bestDist = Infinity;

  let cursor = 0;
  const testGap = (gapStart: number, gapEnd: number) => {
    const start = Math.max(0, gapStart);
    const end = Math.min(safeMax, gapEnd);
    if (end - start < dur - EPSILON) return;
    const maxStart = Math.max(start, end - dur);
    const cand = clampNum(clampedDesired, start, maxStart);
    const dist = Math.abs(cand - clampedDesired);
    if (dist < bestDist - EPSILON || (Math.abs(dist - bestDist) <= EPSILON && (bestAt === null || cand < bestAt))) {
      bestDist = dist;
      bestAt = round4(cand);
    }
  };

  for (const b of blockers) {
    testGap(cursor, b.at);
    cursor = Math.max(cursor, b.at + getClipOutputDuration(b.in, b.out, b.speed));
  }
  testGap(cursor, safeMax);

  return bestAt;
}

/**
 * Computes legal timeline `[minAt, maxAt]` bounds for moving a voice piece
 * without overlapping neighbouring pieces in the same lane.
 */
export function getVoiceClipMoveBounds(
  spec: VideoSpec,
  voiceClipId: string,
  maxTimelineSec: number,
  voiceDurationSec?: number
): VoiceClipMoveBounds | null {
  if (!spec.audio.voice) return null;
  const pieces = getEffectiveVoiceClips(spec, voiceDurationSec);
  const idx = pieces.findIndex((p) => p.id === voiceClipId);
  if (idx < 0) return null;

  const target = pieces[idx];
  const targetLane = getVoiceClipLane(target);
  const sameLanePieces = pieces.filter((p) => getVoiceClipLane(p) === targetLane);
  const laneIdx = sameLanePieces.findIndex((p) => p.id === voiceClipId);

  const dur = round4(getClipOutputDuration(target.in, target.out, target.speed));
  const minAt =
    laneIdx > 0
      ? round4(
          Math.max(
            0,
            sameLanePieces[laneIdx - 1].at +
              getClipOutputDuration(
                sameLanePieces[laneIdx - 1].in,
                sameLanePieces[laneIdx - 1].out,
                sameLanePieces[laneIdx - 1].speed
              )
          )
        )
      : 0;
  const safeMax = Number.isFinite(maxTimelineSec) && maxTimelineSec > 0
    ? Math.max(maxTimelineSec, target.at + dur)
    : Math.max(3600, target.at + dur);
  const maxAt =
    laneIdx >= 0 && laneIdx + 1 < sameLanePieces.length
      ? round4(Math.max(minAt, sameLanePieces[laneIdx + 1].at - dur))
      : round4(Math.max(minAt, safeMax - dur));

  return {
    dur,
    minAt,
    maxAt,
    curAt: round4(target.at),
  };
}

export function moveVoiceClipAtTime(
  spec: VideoSpec,
  voiceClipId: string,
  nextAt: number,
  maxTimelineSec: number,
  voiceDurationSec?: number,
  nextLane?: VoiceLane
): VoiceClipOpResult | null {
  if (!spec.audio.voice || !Number.isFinite(nextAt)) return null;
  const pieces = getEffectiveVoiceClips(spec, voiceDurationSec);
  const idx = pieces.findIndex((p) => p.id === voiceClipId);
  if (idx < 0) return null;

  const target = pieces[idx];
  const currentLane = getVoiceClipLane(target);
  const targetLane: VoiceLane = nextLane === 1 ? 1 : nextLane === 0 ? 0 : currentLane;
  const dur = round4(getClipOutputDuration(target.in, target.out, target.speed));

  let resolvedAt: number | null = null;
  if (targetLane === currentLane) {
    const bounds = getVoiceClipMoveBounds(
      spec,
      voiceClipId,
      maxTimelineSec,
      voiceDurationSec
    );
    if (!bounds) return null;
    resolvedAt = round4(clampNum(nextAt, bounds.minAt, bounds.maxAt));
  } else {
    const safeMax =
      Number.isFinite(maxTimelineSec) && maxTimelineSec > 0
        ? Math.max(maxTimelineSec, target.at + dur)
        : Math.max(3600, target.at + dur);
    resolvedAt = resolveNearestFreeAtForLane(
      pieces,
      voiceClipId,
      dur,
      nextAt,
      targetLane,
      safeMax
    );
    if (resolvedAt === null) return null;
  }

  if (
    targetLane === currentLane &&
    Math.abs(resolvedAt - target.at) < 1e-4
  ) {
    return null;
  }

  const nextPieces = pieces
    .map((p, i) => {
      if (i !== idx) return p;
      const pSpeed = normalizeClipSpeed(p.speed);
      return {
        id: p.id,
        in: p.in,
        out: p.out,
        at: resolvedAt,
        ...(targetLane === 1 ? { lane: 1 as const } : {}),
        ...(!isDefaultSpeed(pSpeed) ? { speed: pSpeed } : {}),
        ...(p.changePitch ? { changePitch: true } : {}),
        ...(p.gain !== undefined ? { gain: p.gain } : {}),
        ...(p.fadeInSec !== undefined ? { fadeInSec: p.fadeInSec } : {}),
        ...(p.fadeOutSec !== undefined ? { fadeOutSec: p.fadeOutSec } : {}),
      };
    })
    .sort((a, b) => a.at - b.at || a.in - b.in || getVoiceClipLane(a) - getVoiceClipLane(b));

  return {
    spec: {
      ...spec,
      edit: buildEditWithVoiceClips(spec, nextPieces),
    },
    label: targetLane !== currentLane ? 'Move voice lane' : 'Move voice piece',
    selectedVoiceClipId: voiceClipId,
  };
}

export function resetVoiceClips(spec: VideoSpec): VoiceClipOpResult | null {
  if (spec.edit?.voiceClips === undefined) return null;
  const { voiceClips: _drop, ...restEdit } = spec.edit;
  void _drop;
  if (restEdit.clips && restEdit.clips.length > 0) {
    return {
      spec: {
        ...spec,
        edit: restEdit,
      },
      label: 'Reset voice',
      selectedVoiceClipId: null,
    };
  }
  const { edit: _dropEdit, ...restSpec } = spec;
  void _dropEdit;
  return {
    spec: restSpec,
    label: 'Reset voice',
    selectedVoiceClipId: null,
  };
}

export function setVoiceClipGain(
  spec: VideoSpec,
  gain: number,
  voiceClipId?: string | null,
  applyAll = false,
  voiceDurationSec?: number
): VoiceClipOpResult | null {
  const voice = spec.audio.voice;
  if (!voice || !Number.isFinite(gain)) return null;
  const clampedGain = round4(clampNum(gain, 0, SPEC_BOUNDS.voiceGainMax));

  if (applyAll || !voiceClipId) {
    const rawClips = spec.edit?.voiceClips;
    const anyClipDiff =
      rawClips !== undefined &&
      rawClips.some((c) => c.gain !== undefined);
    const trackDiff = Math.abs(voice.gain - clampedGain) >= 1e-4;
    if (!trackDiff && !anyClipDiff) return null;

    const nextVoice = { ...voice, gain: clampedGain };
    if (rawClips !== undefined) {
      const nextPieces = rawClips.map((c) => {
        const next = cloneVoiceClip(c);
        delete next.gain;
        return next;
      });
      return {
        spec: {
          ...spec,
          audio: { ...spec.audio, voice: nextVoice },
          edit: buildEditWithVoiceClips(spec, nextPieces),
        },
        label: 'Voice volume',
        selectedVoiceClipId: voiceClipId ?? null,
      };
    }
    return {
      spec: {
        ...spec,
        audio: { ...spec.audio, voice: nextVoice },
      },
      label: 'Voice volume',
      selectedVoiceClipId: voiceClipId ?? null,
    };
  }

  const pieces = getEffectiveVoiceClips(spec, voiceDurationSec);
  const idx = pieces.findIndex((p) => p.id === voiceClipId);
  if (idx < 0) return null;
  const target = pieces[idx];
  const currentGain = target.gain ?? voice.gain;
  if (Math.abs(currentGain - clampedGain) < 1e-4 && target.gain !== undefined) {
    return null;
  }

  const nextPieces = pieces.map((p, i) =>
    i === idx ? { ...cloneVoiceClip(p), gain: clampedGain } : cloneVoiceClip(p)
  );
  return {
    spec: {
      ...spec,
      edit: buildEditWithVoiceClips(spec, nextPieces),
    },
    label: 'Clip volume',
    selectedVoiceClipId: voiceClipId,
  };
}

export function setVoiceClipFade(
  spec: VideoSpec,
  fadeInSec: number,
  fadeOutSec: number,
  voiceClipId?: string | null,
  applyAll = false,
  voiceDurationSec?: number
): VoiceClipOpResult | null {
  const voice = spec.audio.voice;
  if (!voice || !Number.isFinite(fadeInSec) || !Number.isFinite(fadeOutSec)) return null;
  const clampedIn = round4(clampNum(fadeInSec, 0, SPEC_BOUNDS.voiceFadeMax));
  const clampedOut = round4(clampNum(fadeOutSec, 0, SPEC_BOUNDS.voiceFadeMax));

  const rawClips = spec.edit?.voiceClips;

  // Voice clip selected with "Apply to all" on: every clip gets its own fade
  // (clear track-level fade so the first/last clips are not faded twice).
  if (applyAll && voiceClipId && rawClips !== undefined && rawClips.length > 0) {
    const clearAll = clampedIn === 0 && clampedOut === 0;
    const trackHasFade = (voice.fadeInSec ?? 0) > 0 || (voice.fadeOutSec ?? 0) > 0;
    const anyClipDiff = rawClips.some((c) => {
      if (clearAll) {
        return c.fadeInSec !== undefined || c.fadeOutSec !== undefined;
      }
      return (
        c.fadeInSec === undefined ||
        c.fadeOutSec === undefined ||
        Math.abs(c.fadeInSec - clampedIn) >= 1e-4 ||
        Math.abs(c.fadeOutSec - clampedOut) >= 1e-4
      );
    });
    if (!trackHasFade && !anyClipDiff) return null;

    const { fadeInSec: _fi, fadeOutSec: _fo, ...restVoice } = voice;
    void _fi;
    void _fo;
    const nextPieces = rawClips.map((c) => {
      const next = cloneVoiceClip(c);
      if (clearAll) {
        delete next.fadeInSec;
        delete next.fadeOutSec;
      } else {
        next.fadeInSec = clampedIn;
        next.fadeOutSec = clampedOut;
      }
      return next;
    });
    return {
      spec: {
        ...spec,
        audio: { ...spec.audio, voice: restVoice },
        edit: buildEditWithVoiceClips(spec, nextPieces),
      },
      label: 'Voice fade',
      selectedVoiceClipId: voiceClipId,
    };
  }

  // No clip selected (or unsplit voice): set the track-level fade and clear per-clip fades.
  if (applyAll || !voiceClipId) {
    const anyClipDiff =
      rawClips !== undefined &&
      rawClips.some((c) => c.fadeInSec !== undefined || c.fadeOutSec !== undefined);
    const curIn = voice.fadeInSec ?? 0;
    const curOut = voice.fadeOutSec ?? 0;
    const trackDiff =
      Math.abs(curIn - clampedIn) >= 1e-4 || Math.abs(curOut - clampedOut) >= 1e-4;
    if (!trackDiff && !anyClipDiff) return null;

    const { fadeInSec: _fi, fadeOutSec: _fo, ...restVoice } = voice;
    void _fi;
    void _fo;
    const nextVoice = {
      ...restVoice,
      ...(clampedIn > 0 ? { fadeInSec: clampedIn } : {}),
      ...(clampedOut > 0 ? { fadeOutSec: clampedOut } : {}),
    };
    if (rawClips !== undefined) {
      const nextPieces = rawClips.map((c) => {
        const next = cloneVoiceClip(c);
        delete next.fadeInSec;
        delete next.fadeOutSec;
        return next;
      });
      return {
        spec: {
          ...spec,
          audio: { ...spec.audio, voice: nextVoice },
          edit: buildEditWithVoiceClips(spec, nextPieces),
        },
        label: 'Voice fade',
        selectedVoiceClipId: voiceClipId ?? null,
      };
    }
    return {
      spec: {
        ...spec,
        audio: { ...spec.audio, voice: nextVoice },
      },
      label: 'Voice fade',
      selectedVoiceClipId: voiceClipId ?? null,
    };
  }

  const pieces = getEffectiveVoiceClips(spec, voiceDurationSec);
  const idx = pieces.findIndex((p) => p.id === voiceClipId);
  if (idx < 0) return null;
  const target = pieces[idx];
  const curIn = target.fadeInSec ?? voice.fadeInSec ?? 0;
  const curOut = target.fadeOutSec ?? voice.fadeOutSec ?? 0;
  if (
    Math.abs(curIn - clampedIn) < 1e-4 &&
    Math.abs(curOut - clampedOut) < 1e-4 &&
    target.fadeInSec !== undefined &&
    target.fadeOutSec !== undefined
  ) {
    return null;
  }

  const nextPieces = pieces.map((p, i) => {
    if (i !== idx) return cloneVoiceClip(p);
    return {
      ...cloneVoiceClip(p),
      fadeInSec: clampedIn,
      fadeOutSec: clampedOut,
    };
  });
  return {
    spec: {
      ...spec,
      edit: buildEditWithVoiceClips(spec, nextPieces),
    },
    label: 'Clip fade',
    selectedVoiceClipId: voiceClipId,
  };
}

export function applyVoiceClipOp(
  spec: VideoSpec,
  op: VoiceClipOp,
  maxTimelineSec: number,
  voiceDurationSec?: number
): VoiceClipOpResult | null {
  switch (op.kind) {
    case 'split':
      return splitVoiceClipAtTime(spec, op.voiceClipId, op.playheadTimeSec, voiceDurationSec);
    case 'delete':
      return deleteVoiceClipById(spec, op.voiceClipId, voiceDurationSec);
    case 'trim':
      return trimVoiceClipRange(spec, op.voiceClipId, op.in, op.out, voiceDurationSec);
    case 'move':
      return moveVoiceClipAtTime(
        spec,
        op.voiceClipId,
        op.at,
        maxTimelineSec,
        voiceDurationSec,
        op.lane
      );
    case 'set_gain':
      return setVoiceClipGain(spec, op.gain, op.voiceClipId, op.applyAll, voiceDurationSec);
    case 'set_fade':
      return setVoiceClipFade(
        spec,
        op.fadeInSec,
        op.fadeOutSec,
        op.voiceClipId,
        op.applyAll,
        voiceDurationSec
      );
    case 'reset_voice':
      return resetVoiceClips(spec);
  }
}
