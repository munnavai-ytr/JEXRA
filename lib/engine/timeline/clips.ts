import {
  ENGINE_LIMITS,
  SPEC_BOUNDS,
  type EditClip,
  type EditClipKey,
  type Scene,
  type TransitionIn,
  type VideoSpec,
} from '../spec/types';
import { clamp, roundNum } from '../util/rng';
import { ease } from './ease';
import { getClipOutputDuration, normalizeClipSpeed } from './speed';

export interface FrameView {
  zoom: number;
  x: number;
  y: number;
}

export interface ResolvedClip {
  id: string;
  sceneId: string;
  sceneIndex: number;
  in: number;
  out: number;
  speed: number;
  dur: number;
  start: number;
  end: number;
  transition?: TransitionIn;
  keys?: EditClipKey[];
}

const EPSILON = 1e-6;
const MAX_TRANSITION_RATIO = 0.4;

type Interval = readonly [start: number, end: number];

/**
 * Subtracts all already-used intervals for the same scene from `[rawIn, rawOut]`
 * and returns the first remaining sub-interval whose length is >= `minDur`.
 * Returns `null` if no non-overlapping valid span remains.
 */
function pickNonOverlappingSpan(
  rawIn: number,
  rawOut: number,
  used: readonly Interval[],
  minDur: number
): Interval | null {
  let pieces: Interval[] = [[rawIn, rawOut]];
  for (let i = 0; i < used.length; i += 1) {
    const [u0, u1] = used[i];
    const nextPieces: Interval[] = [];
    for (let j = 0; j < pieces.length; j += 1) {
      const [p0, p1] = pieces[j];
      if (u1 <= p0 + EPSILON || u0 >= p1 - EPSILON) {
        nextPieces.push([p0, p1]);
        continue;
      }
      if (u0 > p0 + EPSILON) {
        nextPieces.push([p0, u0]);
      }
      if (u1 < p1 - EPSILON) {
        nextPieces.push([u1, p1]);
      }
    }
    pieces = nextPieces;
    if (pieces.length === 0) return null;
  }

  for (let i = 0; i < pieces.length; i += 1) {
    const s = roundNum(pieces[i][0], 4);
    const e = roundNum(pieces[i][1], 4);
    if (e - s >= minDur - EPSILON) {
      return [s, e];
    }
  }
  return null;
}

function sanitizeClipKeys(
  rawKeys: readonly EditClipKey[] | undefined,
  sceneDur: number
): EditClipKey[] | undefined {
  if (!rawKeys || rawKeys.length === 0) return undefined;
  const clamped: EditClipKey[] = [];
  const cap = Math.min(ENGINE_LIMITS.keysPerClip, rawKeys.length);
  for (let i = 0; i < cap; i += 1) {
    const k = rawKeys[i];
    if (
      !k ||
      !Number.isFinite(k.t) ||
      !Number.isFinite(k.zoom) ||
      !Number.isFinite(k.x) ||
      !Number.isFinite(k.y)
    ) {
      continue;
    }
    clamped.push({
      t: roundNum(clamp(k.t, 0, sceneDur), 4),
      zoom: roundNum(clamp(k.zoom, SPEC_BOUNDS.clipZoomMin, SPEC_BOUNDS.clipZoomMax), 4),
      x: roundNum(clamp(k.x, -SPEC_BOUNDS.clipOffsetMax, SPEC_BOUNDS.clipOffsetMax), 4),
      y: roundNum(clamp(k.y, -SPEC_BOUNDS.clipOffsetMax, SPEC_BOUNDS.clipOffsetMax), 4),
    });
  }
  return clamped.length > 0 ? clamped : undefined;
}

function clampClipTransition(
  tr: TransitionIn | undefined,
  prevDur: number,
  curDur: number
): TransitionIn | undefined {
  if (!tr || tr.type === 'cut') return tr ? { ...tr, dur: 0 } : undefined;
  if (!Number.isFinite(tr.dur) || tr.dur <= 0) return undefined;
  const maxAllowed = Math.min(
    SPEC_BOUNDS.transitionDurMax,
    roundNum(Math.min(prevDur, curDur) * MAX_TRANSITION_RATIO, 4)
  );
  if (maxAllowed <= 0) return undefined;
  const dur = roundNum(clamp(tr.dur, 0, maxAllowed), 4);
  if (dur <= 0) return undefined;
  return {
    type: tr.type,
    dur,
    ...(tr.dir ? { dir: tr.dir } : {}),
  };
}

/**
 * Resolves `spec.edit.clips` against the current `spec.scenes`.
 * - Drops clips whose `sceneId` no longer exists.
 * - Clamps `in` / `out` to the scene's duration.
 * - Drops clips shorter than 0.5s.
 * - Prevents two clips of the same scene from overlapping.
 * - Never puts a transition on the first clip; caps transition `dur` to 40% of the shorter neighbour.
 * - Returns `null` when there is no `spec.edit` or no valid clips remain.
 */
export function resolveClips(spec: VideoSpec): ResolvedClip[] | null {
  const rawClips = spec.edit?.clips;
  if (!Array.isArray(rawClips) || rawClips.length === 0) return null;

  const sceneById = new Map<string, { sceneIndex: number; scene: Scene }>();
  for (let i = 0; i < spec.scenes.length; i += 1) {
    const sc = spec.scenes[i];
    if (sc && !sceneById.has(sc.id)) {
      sceneById.set(sc.id, { sceneIndex: i, scene: sc });
    }
  }

  const usedByScene = new Map<string, Interval[]>();
  const resolved: ResolvedClip[] = [];
  const cap = Math.min(ENGINE_LIMITS.editClips, rawClips.length);
  let cursor = 0;

  for (let i = 0; i < cap; i += 1) {
    const clip = rawClips[i];
    if (!clip || typeof clip.sceneId !== 'string') continue;

    const info = sceneById.get(clip.sceneId);
    if (!info) continue;

    const sceneDur = info.scene.dur;
    if (!Number.isFinite(clip.in) || !Number.isFinite(clip.out)) continue;

    const rawIn = roundNum(clamp(clip.in, 0, sceneDur), 4);
    const rawOut = roundNum(clamp(clip.out, 0, sceneDur), 4);
    if (rawOut - rawIn < SPEC_BOUNDS.clipDurMin - EPSILON) continue;

    const used = usedByScene.get(clip.sceneId) ?? [];
    const span = pickNonOverlappingSpan(rawIn, rawOut, used, SPEC_BOUNDS.clipDurMin);
    if (!span) continue;

    const [clipIn, clipOut] = span;
    const clipSpeed = normalizeClipSpeed(clip.speed);
    const dur = roundNum(getClipOutputDuration(clipIn, clipOut, clipSpeed), 4);
    if (dur <= EPSILON) continue;

    used.push([clipIn, clipOut]);
    usedByScene.set(clip.sceneId, used);

    const start = roundNum(cursor, 4);
    const end = roundNum(start + dur, 4);
    cursor = end;

    const prevClip = resolved.length > 0 ? resolved[resolved.length - 1] : null;
    const transition = prevClip
      ? clampClipTransition(clip.transition, prevClip.dur, dur)
      : undefined;
    const keys = sanitizeClipKeys(clip.keys, sceneDur);

    const entry: ResolvedClip = {
      id: clip.id,
      sceneId: clip.sceneId,
      sceneIndex: info.sceneIndex,
      in: clipIn,
      out: clipOut,
      speed: clipSpeed,
      dur,
      start,
      end,
      ...(transition ? { transition } : {}),
      ...(keys ? { keys } : {}),
    };
    resolved.push(entry);
  }

  return resolved.length > 0 ? resolved : null;
}

/**
 * Returns the length of the edited output video (sum of resolved clip lengths),
 * or `spec.meta.durationSec` when there is no valid `spec.edit`.
 */
export function getOutputDurationSec(spec: VideoSpec): number {
  const clips = resolveClips(spec);
  if (!clips) return spec.meta.durationSec;
  let total = 0;
  for (let i = 0; i < clips.length; i += 1) {
    total += clips[i].dur;
  }
  return roundNum(total, 4);
}

/**
 * Builds an initial clip list with one clip per scene (`in: 0`, `out: scene.dur`,
 * `transition` copied from `scene.transitionIn`).
 */
export function initClips(spec: VideoSpec): EditClip[] {
  const clips: EditClip[] = [];
  const cap = Math.min(ENGINE_LIMITS.editClips, spec.scenes.length);
  for (let i = 0; i < cap; i += 1) {
    const sc = spec.scenes[i];
    clips.push({
      id: `clip_${i + 1}`,
      sceneId: sc.id,
      in: 0,
      out: sc.dur,
      ...(sc.transitionIn ? { transition: { ...sc.transitionIn } } : {}),
    });
  }
  return clips;
}

/**
 * Evaluates a clip's zoom/pan view at scene-local time `localT`.
 * Keys are sorted by `t`; values are held before the first key and after the last key,
 * and smoothly eased (inOutCubic) between adjacent keys.
 * Returns `undefined` when there are no keyframes.
 */
export function evaluateClipView(
  keys: readonly EditClipKey[] | undefined,
  localT: number
): FrameView | undefined {
  if (!keys || keys.length === 0) return undefined;

  const valid: EditClipKey[] = [];
  for (let i = 0; i < keys.length; i += 1) {
    const k = keys[i];
    if (
      k &&
      Number.isFinite(k.t) &&
      Number.isFinite(k.zoom) &&
      Number.isFinite(k.x) &&
      Number.isFinite(k.y)
    ) {
      valid.push(k);
    }
  }
  if (valid.length === 0) return undefined;

  valid.sort((a, b) => a.t - b.t);

  const clampView = (zoom: number, x: number, y: number): FrameView => ({
    zoom: roundNum(clamp(zoom, SPEC_BOUNDS.clipZoomMin, SPEC_BOUNDS.clipZoomMax), 4),
    x: roundNum(clamp(x, -SPEC_BOUNDS.clipOffsetMax, SPEC_BOUNDS.clipOffsetMax), 4),
    y: roundNum(clamp(y, -SPEC_BOUNDS.clipOffsetMax, SPEC_BOUNDS.clipOffsetMax), 4),
  });

  if (valid.length === 1 || localT <= valid[0].t) {
    const first = valid[0];
    return clampView(first.zoom, first.x, first.y);
  }
  const last = valid[valid.length - 1];
  if (localT >= last.t) {
    return clampView(last.zoom, last.x, last.y);
  }

  for (let i = 0; i < valid.length - 1; i += 1) {
    const k0 = valid[i];
    const k1 = valid[i + 1];
    if (localT >= k0.t && localT <= k1.t) {
      const span = k1.t - k0.t;
      if (span <= EPSILON) {
        return clampView(k1.zoom, k1.x, k1.y);
      }
      const u = clamp((localT - k0.t) / span, 0, 1);
      const e = ease('inOutCubic', u);
      return clampView(
        k0.zoom + (k1.zoom - k0.zoom) * e,
        k0.x + (k1.x - k0.x) * e,
        k0.y + (k1.y - k0.y) * e
      );
    }
  }

  return clampView(last.zoom, last.x, last.y);
}
