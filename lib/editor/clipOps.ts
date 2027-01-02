import {
  ENGINE_LIMITS,
  getClipOutputDuration,
  initClips,
  isDefaultSpeed,
  normalizeClipSpeed,
  outputToSourceTime,
  resolveClips,
  SPEC_BOUNDS,
  TRANSITION_TYPE_IDS,
  type EditClip,
  type EditClipKey,
  type EditSpec,
  type ResolvedClip,
  type TransitionIn,
  type VideoSpec,
} from '@/lib/engine';

export type ClipTransitionType = TransitionIn['type'];

export const CLIP_TRANSITION_TYPES: readonly ClipTransitionType[] = TRANSITION_TYPE_IDS;

export const MIN_CLIP_TRANSITION_DUR_SEC = 0.1;
export const DEFAULT_CLIP_TRANSITION_DUR_SEC = 0.5;
export const KEYFRAME_SNAP_SEC = 0.1;
const EPSILON = 1e-6;
export const MAX_TRANSITION_RATIO = 0.4;

export type ClipOp =
  | { kind: 'split'; clipId: string; playheadTimeSec: number }
  | { kind: 'delete'; clipId: string }
  | { kind: 'trim'; clipId: string; in: number; out: number }
  | { kind: 'move'; clipId: string; toIndex: number }
  | {
      kind: 'upsert_key';
      clipId: string;
      t: number;
      zoom: number;
      x: number;
      y: number;
      label?: string;
    }
  | { kind: 'remove_key'; clipId: string; t: number }
  | { kind: 'set_transition'; clipId: string; type: ClipTransitionType; dur?: number }
  | { kind: 'apply_transition_all'; type: ClipTransitionType; dur?: number }
  | { kind: 'reset_all' };

export interface ClipTrimBounds {
  minIn: number;
  maxOut: number;
  sceneDur: number;
  curIn: number;
  curOut: number;
  speed: number;
}

export interface ClipOpResult {
  spec: VideoSpec;
  label: string;
  selectedClipId?: string | null;
  playFromSec?: number;
}

function round4(val: number): number {
  return Math.round(val * 10000) / 10000;
}

function cloneEditClip(clip: EditClip | ResolvedClip): EditClip {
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

function buildEditWithClips(spec: VideoSpec, nextClips: EditClip[]): EditSpec {
  return {
    clips: nextClips,
    ...(spec.edit?.voiceClips !== undefined
      ? { voiceClips: spec.edit.voiceClips.map((v) => ({ ...v })) }
      : {}),
    ...(spec.edit?.globalSpeed !== undefined ? { globalSpeed: spec.edit.globalSpeed } : {}),
    ...(spec.edit?.speedBaseline !== undefined ? { speedBaseline: spec.edit.speedBaseline } : {}),
  };
}

function makeUniqueClipId(existing: readonly EditClip[]): string {
  const used = new Set(existing.map((c) => c.id));
  let maxNum = existing.length;
  for (const c of existing) {
    const match = /^clip_(\d+)$/.exec(c.id);
    if (match) {
      const n = Number.parseInt(match[1], 10);
      if (Number.isFinite(n) && n > maxNum) maxNum = n;
    }
  }
  let next = maxNum + 1;
  while (used.has(`clip_${next}`)) {
    next += 1;
  }
  return `clip_${next}`;
}

export function computeMaxTransitionDurSec(prevDur: number, curDur: number): number {
  const safePrev = Number.isFinite(prevDur) && prevDur > 0 ? prevDur : 0;
  const safeCur = Number.isFinite(curDur) && curDur > 0 ? curDur : 0;
  return Math.min(
    SPEC_BOUNDS.transitionDurMax,
    round4(Math.min(safePrev, safeCur) * MAX_TRANSITION_RATIO)
  );
}

export function getMaxTransitionDurSec(spec: VideoSpec, clipId: string): number {
  const effective = getEffectiveClips(spec);
  const idx = effective.findIndex((c) => c.id === clipId);
  if (idx <= 0) return 0;
  return computeMaxTransitionDurSec(effective[idx - 1].dur, effective[idx].dur);
}

function buildTransitionForPair(
  type: ClipTransitionType,
  prevDur: number,
  curDur: number,
  requestedDur: number = DEFAULT_CLIP_TRANSITION_DUR_SEC
): TransitionIn {
  if (type === 'cut') {
    return { type: 'cut', dur: 0 };
  }
  const maxAllowed = computeMaxTransitionDurSec(prevDur, curDur);
  const safeRequested = Number.isFinite(requestedDur)
    ? requestedDur
    : DEFAULT_CLIP_TRANSITION_DUR_SEC;
  const minAllowed = Math.min(MIN_CLIP_TRANSITION_DUR_SEC, maxAllowed);
  const dur =
    maxAllowed > 0
      ? round4(Math.max(minAllowed, Math.min(safeRequested, maxAllowed)))
      : 0;
  const needsDir = type === 'slide' || type === 'wipe';
  return {
    type,
    dur,
    ...(needsDir ? { dir: 'l' as const } : {}),
  };
}

/**
 * Returns the active clip list in output order.
 * Uses `resolveClips(spec)` when `spec.edit` has valid clips; otherwise
 * synthesizes equivalent clip entries from `spec.scenes` without mutating `spec`.
 */
export function getEffectiveClips(spec: VideoSpec): ResolvedClip[] {
  const resolved = resolveClips(spec);
  if (resolved) return resolved;

  const fallback: ResolvedClip[] = [];
  let cursor = 0;
  for (let i = 0; i < spec.scenes.length; i += 1) {
    const sc = spec.scenes[i];
    const dur = Number.isFinite(sc.dur) && sc.dur > 0 ? round4(sc.dur) : 0;
    const start = round4(cursor);
    const end = round4(start + dur);
    cursor = end;
    fallback.push({
      id: `clip_${i + 1}`,
      sceneId: sc.id,
      sceneIndex: i,
      in: 0,
      out: dur,
      speed: 1,
      dur,
      start,
      end,
      ...(i > 0 && sc.transitionIn ? { transition: { ...sc.transitionIn } } : {}),
    });
  }
  return fallback;
}

function getEditableClips(spec: VideoSpec): EditClip[] {
  const resolved = resolveClips(spec);
  if (resolved) return resolved.map(cloneEditClip);
  return initClips(spec).map(cloneEditClip);
}

/**
 * Checks whether the given clip can be split at `playheadTimeSec`
 * with both resulting halves at least 0.5s long.
 */
export function canSplitClip(
  spec: VideoSpec,
  clipId: string,
  playheadTimeSec: number
): boolean {
  if (!Number.isFinite(playheadTimeSec)) return false;
  const clips = getEffectiveClips(spec);
  if (clips.length >= ENGINE_LIMITS.editClips) return false;
  const target = clips.find((c) => c.id === clipId);
  if (!target) return false;
  const within = playheadTimeSec - target.start;
  const minSrcDur = SPEC_BOUNDS.clipDurMin - EPSILON;
  if (within <= EPSILON || target.dur - within <= EPSILON) return false;
  const cutLocal = outputToSourceTime(target.start, target.in, target.speed, playheadTimeSec);
  const leftSrc = cutLocal - target.in;
  const rightSrc = target.out - cutLocal;
  const minOut = Math.min(SPEC_BOUNDS.clipDurMin, getClipOutputDuration(0, SPEC_BOUNDS.clipDurMin, target.speed)) - EPSILON;
  return within >= minOut && target.dur - within >= minOut && leftSrc >= minSrcDur && rightSrc >= minSrcDur;
}

export function splitClipAtTime(
  spec: VideoSpec,
  clipId: string,
  playheadTimeSec: number
): ClipOpResult | null {
  if (!Number.isFinite(playheadTimeSec)) return null;
  const effective = getEffectiveClips(spec);
  if (effective.length >= ENGINE_LIMITS.editClips) return null;

  const idx = effective.findIndex((c) => c.id === clipId);
  if (idx < 0) return null;

  const target = effective[idx];
  const within = playheadTimeSec - target.start;
  if (within <= EPSILON || target.dur - within <= EPSILON) {
    return null;
  }

  const editable = getEditableClips(spec);
  const cur = editable[idx];
  if (!cur) return null;

  const speed = normalizeClipSpeed(cur.speed);
  const cutLocal = round4(outputToSourceTime(target.start, cur.in, speed, playheadTimeSec));
  if (
    cutLocal - cur.in < SPEC_BOUNDS.clipDurMin - EPSILON ||
    cur.out - cutLocal < SPEC_BOUNDS.clipDurMin - EPSILON
  ) {
    return null;
  }

  const rightId = makeUniqueClipId(editable);
  const leftKeys = cur.keys ? cur.keys.map((k) => ({ ...k })) : undefined;
  const rightKeys = cur.keys ? cur.keys.map((k) => ({ ...k })) : undefined;
  const speedField = !isDefaultSpeed(speed) ? { speed } : {};

  const leftClip: EditClip = {
    id: cur.id,
    sceneId: cur.sceneId,
    in: cur.in,
    out: cutLocal,
    ...speedField,
    ...(idx > 0 && cur.transition ? { transition: { ...cur.transition } } : {}),
    ...(leftKeys ? { keys: leftKeys } : {}),
  };
  const rightClip: EditClip = {
    id: rightId,
    sceneId: cur.sceneId,
    in: cutLocal,
    out: cur.out,
    ...speedField,
    transition: { type: 'cut', dur: 0 },
    ...(rightKeys ? { keys: rightKeys } : {}),
  };

  const nextClips = [
    ...editable.slice(0, idx),
    leftClip,
    rightClip,
    ...editable.slice(idx + 1),
  ];

  return {
    spec: {
      ...spec,
      edit: buildEditWithClips(spec, nextClips),
    },
    label: 'Split clip',
    selectedClipId: rightId,
  };
}

export function deleteClipById(
  spec: VideoSpec,
  clipId: string
): ClipOpResult | null {
  const effective = getEffectiveClips(spec);
  if (effective.length <= 1) return null;

  const idx = effective.findIndex((c) => c.id === clipId);
  if (idx < 0) return null;

  const editable = getEditableClips(spec);
  if (editable.length <= 1) return null;

  const nextClips = editable.filter((_, i) => i !== idx);
  if (nextClips.length === 0) return null;
  if (idx === 0 && nextClips[0].transition) {
    const { transition: _drop, ...firstWithoutTr } = nextClips[0];
    void _drop;
    nextClips[0] = firstWithoutTr;
  }

  const nextSelected = nextClips[Math.min(idx, nextClips.length - 1)]?.id ?? null;

  return {
    spec: {
      ...spec,
      edit: buildEditWithClips(spec, nextClips),
    },
    label: 'Delete clip',
    selectedClipId: nextSelected,
  };
}

export function setClipTransition(
  spec: VideoSpec,
  clipId: string,
  type: ClipTransitionType,
  defaultDur: number = DEFAULT_CLIP_TRANSITION_DUR_SEC
): ClipOpResult | null {
  const effective = getEffectiveClips(spec);
  const idx = effective.findIndex((c) => c.id === clipId);
  if (idx <= 0) return null;

  const prevEff = effective[idx - 1];
  const curEff = effective[idx];
  const editable = getEditableClips(spec);
  if (!editable[idx]) return null;

  const transition = buildTransitionForPair(type, prevEff.dur, curEff.dur, defaultDur);
  const nextClips = editable.map((clip, i) =>
    i === idx ? { ...clip, transition } : clip
  );

  return {
    spec: {
      ...spec,
      edit: buildEditWithClips(spec, nextClips),
    },
    label: 'Change transition',
    selectedClipId: clipId,
    playFromSec: Math.max(0, round4(curEff.start - 0.5)),
  };
}

export function applyTransitionToAllClips(
  spec: VideoSpec,
  type: ClipTransitionType,
  defaultDur: number = DEFAULT_CLIP_TRANSITION_DUR_SEC,
  focusClipId?: string | null
): ClipOpResult | null {
  const effective = getEffectiveClips(spec);
  if (effective.length <= 1) return null;

  const editable = getEditableClips(spec);
  const nextClips = editable.map((clip, i) => {
    if (i === 0) {
      if (!clip.transition) return clip;
      const { transition: _drop, ...rest } = clip;
      void _drop;
      return rest;
    }
    const transition = buildTransitionForPair(
      type,
      effective[i - 1].dur,
      effective[i].dur,
      defaultDur
    );
    return { ...clip, transition };
  });

  const focusEff = focusClipId
    ? effective.find((c, i) => i > 0 && c.id === focusClipId)
    : effective[1];

  return {
    spec: {
      ...spec,
      edit: buildEditWithClips(spec, nextClips),
    },
    label: 'Apply transition to all',
    playFromSec: focusEff ? Math.max(0, round4(focusEff.start - 0.5)) : undefined,
  };
}

export function resetAllClipEdits(spec: VideoSpec): ClipOpResult | null {
  if (!spec.edit?.clips || spec.edit.clips.length === 0) return null;
  if (spec.edit.voiceClips !== undefined) {
    return {
      spec: {
        ...spec,
        edit: {
          voiceClips: spec.edit.voiceClips.map((v) => ({ ...v })),
        },
      },
      label: 'Reset edits',
      selectedClipId: null,
    };
  }
  const { edit: _drop, ...rest } = spec;
  void _drop;
  return {
    spec: rest,
    label: 'Reset edits',
    selectedClipId: null,
  };
}

function clampNum(val: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, val));
}

/**
 * Computes the legal scene-local `[minIn, maxOut]` trim bounds for a clip
 * so it stays inside its original scene and never overlaps another clip of the same scene.
 */
export function getClipTrimBounds(
  spec: VideoSpec,
  clipId: string
): ClipTrimBounds | null {
  const effective = getEffectiveClips(spec);
  const target = effective.find((c) => c.id === clipId);
  if (!target) return null;
  const scene = spec.scenes[target.sceneIndex];
  if (!scene || !Number.isFinite(scene.dur) || scene.dur <= 0) return null;

  let minIn = 0;
  let maxOut = scene.dur;
  for (let i = 0; i < effective.length; i += 1) {
    const other = effective[i];
    if (other.id === target.id || other.sceneId !== target.sceneId) continue;
    if (other.out <= target.in + EPSILON && other.out > minIn) {
      minIn = other.out;
    }
    if (other.in >= target.out - EPSILON && other.in < maxOut) {
      maxOut = other.in;
    }
  }

  return {
    minIn: round4(clampNum(minIn, 0, scene.dur)),
    maxOut: round4(clampNum(maxOut, 0, scene.dur)),
    sceneDur: round4(scene.dur),
    curIn: round4(target.in),
    curOut: round4(target.out),
    speed: normalizeClipSpeed(target.speed),
  };
}

/**
 * Trims a clip's scene-local `[in, out]` within legal scene and non-overlap bounds
 * with a minimum length of 0.5s. Returns `null` when unchanged or invalid.
 */
export function trimClipRange(
  spec: VideoSpec,
  clipId: string,
  nextIn: number,
  nextOut: number
): ClipOpResult | null {
  if (!Number.isFinite(nextIn) || !Number.isFinite(nextOut)) return null;
  const bounds = getClipTrimBounds(spec, clipId);
  if (!bounds) return null;

  const minDur = SPEC_BOUNDS.clipDurMin;
  if (bounds.maxOut - bounds.minIn < minDur - EPSILON) return null;

  const inChanged = Math.abs(nextIn - bounds.curIn) >= 1e-4;
  const outChanged = Math.abs(nextOut - bounds.curOut) >= 1e-4;
  if (!inChanged && !outChanged) return null;

  let clampedIn = bounds.curIn;
  let clampedOut = bounds.curOut;

  if (inChanged && !outChanged) {
    clampedIn = round4(clampNum(nextIn, bounds.minIn, Math.max(bounds.minIn, bounds.curOut - minDur)));
  } else if (outChanged && !inChanged) {
    clampedOut = round4(clampNum(nextOut, Math.min(bounds.maxOut, bounds.curIn + minDur), bounds.maxOut));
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

  const effective = getEffectiveClips(spec);
  const idx = effective.findIndex((c) => c.id === clipId);
  if (idx < 0) return null;

  const editable = getEditableClips(spec);
  if (!editable[idx]) return null;

  const nextClips = editable.map((clip, i) =>
    i === idx ? { ...clip, in: clampedIn, out: clampedOut } : clip
  );

  return {
    spec: {
      ...spec,
      edit: buildEditWithClips(spec, nextClips),
    },
    label: 'Trim clip',
    selectedClipId: clipId,
  };
}

/**
 * Moves a clip to `toIndex` in output order without modifying scenes, captions, or voice.
 * Clears transition on the first clip if a clip moves to index 0 or becomes the first clip.
 */
export function moveClipToIndex(
  spec: VideoSpec,
  clipId: string,
  toIndex: number
): ClipOpResult | null {
  if (!Number.isFinite(toIndex)) return null;
  const effective = getEffectiveClips(spec);
  if (effective.length <= 1) return null;

  const fromIndex = effective.findIndex((c) => c.id === clipId);
  if (fromIndex < 0) return null;

  const targetIndex = clampNum(Math.trunc(toIndex), 0, effective.length - 1);
  if (fromIndex === targetIndex) return null;

  const editable = getEditableClips(spec);
  const nextClips = editable.slice();
  const [moved] = nextClips.splice(fromIndex, 1);
  if (!moved) return null;
  nextClips.splice(targetIndex, 0, moved);

  if (nextClips[0]?.transition) {
    const { transition: _drop, ...firstClean } = nextClips[0];
    void _drop;
    nextClips[0] = firstClean;
  }

  return {
    spec: {
      ...spec,
      edit: buildEditWithClips(spec, nextClips),
    },
    label: 'Reorder clips',
    selectedClipId: clipId,
  };
}

/**
 * Finds the index of the closest keyframe within `thresholdSec` (inclusive) of `localT`,
 * or returns `-1` if none is close enough.
 */
export function findNearestKeyIndex(
  keys: readonly EditClipKey[] | undefined,
  localT: number,
  thresholdSec: number = KEYFRAME_SNAP_SEC
): number {
  if (!keys || keys.length === 0 || !Number.isFinite(localT)) return -1;
  let bestIdx = -1;
  let bestDist = thresholdSec + EPSILON;
  for (let i = 0; i < keys.length; i += 1) {
    const k = keys[i];
    if (!k || !Number.isFinite(k.t)) continue;
    const d = Math.abs(k.t - localT);
    if (d <= bestDist) {
      bestDist = d;
      bestIdx = i;
    }
  }
  return bestIdx;
}

/**
 * Adds a keyframe at scene-local `localT`, or updates the existing keyframe if within 0.1s.
 * Enforces max `ENGINE_LIMITS.keysPerClip` (10) and clamps values to spec bounds.
 * Returns `null` when unchanged or invalid.
 */
export function upsertClipKey(
  spec: VideoSpec,
  clipId: string,
  localT: number,
  zoom: number,
  x: number,
  y: number,
  label?: string
): ClipOpResult | null {
  if (
    !Number.isFinite(localT) ||
    !Number.isFinite(zoom) ||
    !Number.isFinite(x) ||
    !Number.isFinite(y)
  ) {
    return null;
  }

  const effective = getEffectiveClips(spec);
  const idx = effective.findIndex((c) => c.id === clipId);
  if (idx < 0) return null;

  const target = effective[idx];
  const clampedT = round4(clampNum(localT, target.in, target.out));
  const clampedZoom = round4(clampNum(zoom, SPEC_BOUNDS.clipZoomMin, SPEC_BOUNDS.clipZoomMax));
  const clampedX = round4(clampNum(x, -SPEC_BOUNDS.clipOffsetMax, SPEC_BOUNDS.clipOffsetMax));
  const clampedY = round4(clampNum(y, -SPEC_BOUNDS.clipOffsetMax, SPEC_BOUNDS.clipOffsetMax));

  const editable = getEditableClips(spec);
  const cur = editable[idx];
  if (!cur) return null;

  const existingKeys = cur.keys ? cur.keys.map((k) => ({ ...k })) : [];
  const nearIdx = findNearestKeyIndex(existingKeys, clampedT, KEYFRAME_SNAP_SEC);

  let nextKeys: EditClipKey[];
  if (nearIdx >= 0) {
    const prev = existingKeys[nearIdx];
    if (
      Math.abs(prev.zoom - clampedZoom) < 1e-4 &&
      Math.abs(prev.x - clampedX) < 1e-4 &&
      Math.abs(prev.y - clampedY) < 1e-4
    ) {
      return null;
    }
    nextKeys = existingKeys.map((k, i) =>
      i === nearIdx ? { t: prev.t, zoom: clampedZoom, x: clampedX, y: clampedY } : k
    );
  } else {
    if (existingKeys.length >= ENGINE_LIMITS.keysPerClip) {
      return null;
    }
    nextKeys = [...existingKeys, { t: clampedT, zoom: clampedZoom, x: clampedX, y: clampedY }];
  }

  nextKeys.sort((a, b) => a.t - b.t);

  const nextClips = editable.map((clip, i) =>
    i === idx ? { ...clip, keys: nextKeys } : clip
  );

  return {
    spec: {
      ...spec,
      edit: buildEditWithClips(spec, nextClips),
    },
    label: label ?? (nearIdx >= 0 ? 'Update keyframe' : 'Add keyframe'),
    selectedClipId: clipId,
  };
}

/**
 * Removes the keyframe within 0.1s of scene-local `localT` on the specified clip.
 * Returns `null` if no matching keyframe exists.
 */
export function removeClipKey(
  spec: VideoSpec,
  clipId: string,
  localT: number
): ClipOpResult | null {
  if (!Number.isFinite(localT)) return null;
  const effective = getEffectiveClips(spec);
  const idx = effective.findIndex((c) => c.id === clipId);
  if (idx < 0) return null;

  const editable = getEditableClips(spec);
  const cur = editable[idx];
  if (!cur || !cur.keys || cur.keys.length === 0) return null;

  const nearIdx = findNearestKeyIndex(cur.keys, localT, KEYFRAME_SNAP_SEC);
  if (nearIdx < 0) return null;

  const remaining = cur.keys.filter((_, i) => i !== nearIdx).map((k) => ({ ...k }));
  const nextClips = editable.map((clip, i) => {
    if (i !== idx) return clip;
    if (remaining.length === 0) {
      const { keys: _drop, ...withoutKeys } = clip;
      void _drop;
      return withoutKeys;
    }
    return { ...clip, keys: remaining };
  });

  return {
    spec: {
      ...spec,
      edit: buildEditWithClips(spec, nextClips),
    },
    label: 'Remove keyframe',
    selectedClipId: clipId,
  };
}

export function applyClipOp(spec: VideoSpec, op: ClipOp): ClipOpResult | null {
  switch (op.kind) {
    case 'split':
      return splitClipAtTime(spec, op.clipId, op.playheadTimeSec);
    case 'delete':
      return deleteClipById(spec, op.clipId);
    case 'trim':
      return trimClipRange(spec, op.clipId, op.in, op.out);
    case 'move':
      return moveClipToIndex(spec, op.clipId, op.toIndex);
    case 'upsert_key':
      return upsertClipKey(spec, op.clipId, op.t, op.zoom, op.x, op.y, op.label);
    case 'remove_key':
      return removeClipKey(spec, op.clipId, op.t);
    case 'set_transition':
      return setClipTransition(spec, op.clipId, op.type, op.dur);
    case 'apply_transition_all':
      return applyTransitionToAllClips(spec, op.type, op.dur);
    case 'reset_all':
      return resetAllClipEdits(spec);
  }
}
