import {
  ENGINE_LIMITS,
  initClips,
  resolveClips,
  SPEC_BOUNDS,
  type EditClip,
  type ResolvedClip,
  type TransitionIn,
  type VideoSpec,
} from '@/lib/engine';

export type ClipTransitionType = TransitionIn['type'];

export const CLIP_TRANSITION_TYPES: readonly ClipTransitionType[] = [
  'cut',
  'fade',
  'slide',
  'zoom',
  'wipe',
] as const;

export const DEFAULT_CLIP_TRANSITION_DUR_SEC = 0.5;
const EPSILON = 1e-6;
const MAX_TRANSITION_RATIO = 0.4;

export type ClipOp =
  | { kind: 'split'; clipId: string; playheadTimeSec: number }
  | { kind: 'delete'; clipId: string }
  | { kind: 'set_transition'; clipId: string; type: ClipTransitionType }
  | { kind: 'apply_transition_all'; type: ClipTransitionType }
  | { kind: 'reset_all' };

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
  return {
    id: clip.id,
    sceneId: clip.sceneId,
    in: clip.in,
    out: clip.out,
    ...(clip.transition ? { transition: { ...clip.transition } } : {}),
    ...(clip.keys && clip.keys.length > 0
      ? { keys: clip.keys.map((k) => ({ ...k })) }
      : {}),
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

function buildTransitionForPair(
  type: ClipTransitionType,
  prevDur: number,
  curDur: number,
  defaultDur: number = DEFAULT_CLIP_TRANSITION_DUR_SEC
): TransitionIn {
  if (type === 'cut') {
    return { type: 'cut', dur: 0 };
  }
  const maxAllowed = Math.min(
    SPEC_BOUNDS.transitionDurMax,
    round4(Math.min(prevDur, curDur) * MAX_TRANSITION_RATIO)
  );
  const dur = Math.max(0.05, round4(Math.min(defaultDur, Math.max(0.05, maxAllowed))));
  const needsDir = type === 'slide' || type === 'wipe';
  return {
    type,
    dur: maxAllowed > 0 ? Math.min(dur, maxAllowed) : 0,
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
  const minDur = SPEC_BOUNDS.clipDurMin - EPSILON;
  return within >= minDur && target.dur - within >= minDur;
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
  const leftDur = round4(within);
  const rightDur = round4(target.dur - leftDur);
  if (
    leftDur < SPEC_BOUNDS.clipDurMin - EPSILON ||
    rightDur < SPEC_BOUNDS.clipDurMin - EPSILON
  ) {
    return null;
  }

  const editable = getEditableClips(spec);
  const cur = editable[idx];
  if (!cur) return null;

  const cutLocal = round4(cur.in + leftDur);
  if (
    cutLocal - cur.in < SPEC_BOUNDS.clipDurMin - EPSILON ||
    cur.out - cutLocal < SPEC_BOUNDS.clipDurMin - EPSILON
  ) {
    return null;
  }

  const rightId = makeUniqueClipId(editable);
  const leftKeys = cur.keys ? cur.keys.map((k) => ({ ...k })) : undefined;
  const rightKeys = cur.keys ? cur.keys.map((k) => ({ ...k })) : undefined;

  const leftClip: EditClip = {
    id: cur.id,
    sceneId: cur.sceneId,
    in: cur.in,
    out: cutLocal,
    ...(idx > 0 && cur.transition ? { transition: { ...cur.transition } } : {}),
    ...(leftKeys ? { keys: leftKeys } : {}),
  };
  const rightClip: EditClip = {
    id: rightId,
    sceneId: cur.sceneId,
    in: cutLocal,
    out: cur.out,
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
      edit: { clips: nextClips },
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
      edit: { clips: nextClips },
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
      edit: { clips: nextClips },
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
      edit: { clips: nextClips },
    },
    label: 'Apply transition to all',
    playFromSec: focusEff ? Math.max(0, round4(focusEff.start - 0.5)) : undefined,
  };
}

export function resetAllClipEdits(spec: VideoSpec): ClipOpResult | null {
  if (!spec.edit) return null;
  const { edit: _drop, ...rest } = spec;
  void _drop;
  return {
    spec: rest,
    label: 'Reset edits',
    selectedClipId: null,
  };
}

export function applyClipOp(spec: VideoSpec, op: ClipOp): ClipOpResult | null {
  switch (op.kind) {
    case 'split':
      return splitClipAtTime(spec, op.clipId, op.playheadTimeSec);
    case 'delete':
      return deleteClipById(spec, op.clipId);
    case 'set_transition':
      return setClipTransition(spec, op.clipId, op.type);
    case 'apply_transition_all':
      return applyTransitionToAllClips(spec, op.type);
    case 'reset_all':
      return resetAllClipEdits(spec);
  }
}
