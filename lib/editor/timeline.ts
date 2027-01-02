import type { EditClipKey, TransitionIn, VideoSpec } from '@/lib/engine';
import type { VideoPlan } from '@/lib/engine/plan';
import { groupCaptionLines } from '@/lib/edit/captionOps';
import { buildSeekBarMarkers, type ChangeLogEntry, type SeekBarMarker } from '@/lib/edit/changeLog';
import { getEffectiveClips } from './clipOps';

export const EDITOR_MIN_PX_PER_SEC_LONG = 14;
export const EDITOR_LONG_VIDEO_THRESHOLD_SEC = 60;

export interface TimelineSceneBlock {
  id: string;
  beatId?: string;
  index: number;
  number: number;
  title: string;
  start: number;
  dur: number;
  end: number;
  bgHex: string;
}

export interface TimelineClipBlock {
  id: string;
  clipIndex: number;
  sceneId: string;
  sceneIndex: number;
  number: number;
  title: string;
  in: number;
  out: number;
  speed: number;
  start: number;
  dur: number;
  end: number;
  bgHex: string;
  transition?: TransitionIn;
  keys?: EditClipKey[];
}

export interface TimelineCaptionChip {
  index: number;
  t0: number;
  t1: number;
  dur: number;
  text: string;
}

export interface TimelineEditMark {
  id: string;
  entry: ChangeLogEntry;
  t0: number;
  t1: number;
  leftPct: number;
  widthPct: number;
  ariaLabel: string;
}

function clampNum(val: number, min: number, max: number): number {
  if (!Number.isFinite(val)) return min;
  return Math.max(min, Math.min(max, val));
}

function darkenHex(hex: string | undefined, factor: number): string {
  const fallback = '#1c1f29';
  if (!hex || typeof hex !== 'string') return fallback;
  const clean = hex.trim().replace(/^#/, '');
  const full =
    clean.length === 3
      ? `${clean[0]}${clean[0]}${clean[1]}${clean[1]}${clean[2]}${clean[2]}`
      : clean;
  if (!/^[0-9a-fA-F]{6}$/.test(full)) return fallback;
  const f = clampNum(factor, 0.15, 0.95);
  const r = Math.round(parseInt(full.slice(0, 2), 16) * f);
  const g = Math.round(parseInt(full.slice(2, 4), 16) * f);
  const b = Math.round(parseInt(full.slice(4, 6), 16) * f);
  const toHex = (n: number) => clampNum(n, 0, 255).toString(16).padStart(2, '0');
  return `#${toHex(r)}${toHex(g)}${toHex(b)}`;
}

export function getSpecDurationSec(spec: VideoSpec): number {
  const sum = spec.scenes.reduce(
    (acc, s) => acc + (Number.isFinite(s.dur) && s.dur > 0 ? s.dur : 0),
    0
  );
  if (sum > 0) return sum;
  const metaDur = spec.meta?.durationSec ?? 0;
  return Number.isFinite(metaDur) && metaDur > 0 ? metaDur : 0;
}

export function buildSceneBlocks(
  spec: VideoSpec,
  plan?: VideoPlan
): TimelineSceneBlock[] {
  const beatTitleById = new Map<string, string>();
  if (plan?.beats) {
    for (const beat of plan.beats) {
      if (beat.id && beat.title) {
        beatTitleById.set(beat.id, beat.title.trim());
      }
    }
  }

  let cursor = 0;
  return spec.scenes.map((scene, index) => {
    const dur = Number.isFinite(scene.dur) && scene.dur > 0 ? scene.dur : 0;
    const start = cursor;
    const end = start + dur;
    cursor = end;

    const mappedTitle = scene.beatId ? beatTitleById.get(scene.beatId) : undefined;
    const fallbackPlanTitle = plan?.beats?.[index]?.title?.trim();
    const title = mappedTitle || fallbackPlanTitle || `Scene ${index + 1}`;
    const rawBg =
      typeof scene.background === 'string'
        ? scene.background
        : scene.background?.a || spec.palette?.bg;

    return {
      id: scene.id,
      ...(scene.beatId ? { beatId: scene.beatId } : {}),
      index,
      number: index + 1,
      title,
      start,
      dur,
      end,
      bgHex: darkenHex(rawBg, 0.58),
    };
  });
}

export function buildClipBlocks(
  spec: VideoSpec,
  plan?: VideoPlan
): TimelineClipBlock[] {
  const beatTitleById = new Map<string, string>();
  if (plan?.beats) {
    for (const beat of plan.beats) {
      if (beat.id && beat.title) {
        beatTitleById.set(beat.id, beat.title.trim());
      }
    }
  }

  const clips = getEffectiveClips(spec);
  return clips.map((clip, clipIndex) => {
    const scene = spec.scenes[clip.sceneIndex];
    const mappedTitle = scene?.beatId ? beatTitleById.get(scene.beatId) : undefined;
    const fallbackPlanTitle = plan?.beats?.[clip.sceneIndex]?.title?.trim();
    const title = mappedTitle || fallbackPlanTitle || `Scene ${clip.sceneIndex + 1}`;
    const rawBg =
      typeof scene?.background === 'string'
        ? scene.background
        : scene?.background?.a || spec.palette?.bg;

    return {
      id: clip.id,
      clipIndex,
      sceneId: clip.sceneId,
      sceneIndex: clip.sceneIndex,
      number: clip.sceneIndex + 1,
      title,
      in: clip.in,
      out: clip.out,
      speed: clip.speed,
      start: clip.start,
      dur: clip.dur,
      end: clip.end,
      bgHex: darkenHex(rawBg, 0.58),
      ...(clipIndex > 0 && clip.transition ? { transition: clip.transition } : {}),
      ...(clip.keys && clip.keys.length > 0 ? { keys: clip.keys } : {}),
    };
  });
}

export function buildCaptionChips(spec: VideoSpec): TimelineCaptionChip[] {
  const totalDur = getSpecDurationSec(spec);
  if (spec.captions?.mode === 'none' || !spec.captions?.words?.length) {
    return [];
  }

  const lines = groupCaptionLines(spec.captions.words);
  return lines
    .map((line) => {
      const t0 = clampNum(line.t0, 0, totalDur > 0 ? totalDur : Math.max(0, line.t0));
      const rawT1 = Math.max(t0 + 0.05, line.t1);
      const t1 = totalDur > 0 ? clampNum(rawT1, t0, totalDur) : rawT1;
      return {
        index: line.index,
        t0,
        t1,
        dur: Math.max(0, t1 - t0),
        text: line.text,
      };
    })
    .filter((chip) => chip.text.trim().length > 0);
}

export function buildEditMarks(
  changeLog: readonly ChangeLogEntry[] | undefined,
  durationSec: number
): TimelineEditMark[] {
  const safeDur = Number.isFinite(durationSec) && durationSec > 0 ? durationSec : 0;
  if (safeDur <= 0 || !changeLog || changeLog.length === 0) {
    return [];
  }

  const markers: SeekBarMarker[] = buildSeekBarMarkers(changeLog, safeDur);
  return markers.map((m) => {
    const t0 = clampNum(m.entry.range?.t0 ?? 0, 0, safeDur);
    const t1 = clampNum(m.entry.range?.t1 ?? t0, t0, safeDur);
    return {
      id: m.id,
      entry: m.entry,
      t0,
      t1,
      leftPct: clampNum(m.leftPct, 0, 100),
      widthPct: clampNum(m.widthPct, 0.5, 100),
      ariaLabel: m.ariaLabel,
    };
  });
}

export function pxPerSecond(durationSec: number, containerWidthPx: number): number {
  const safeDur = Number.isFinite(durationSec) && durationSec > 0 ? durationSec : 0;
  const safeWidth = Number.isFinite(containerWidthPx) && containerWidthPx > 0 ? containerWidthPx : 0;
  if (safeDur <= 0 || safeWidth <= 0) return 0;

  const fitPps = safeWidth / safeDur;
  if (safeDur > EDITOR_LONG_VIDEO_THRESHOLD_SEC) {
    return Math.max(EDITOR_MIN_PX_PER_SEC_LONG, fitPps);
  }
  return fitPps;
}

export function timelineWidthPx(durationSec: number, containerWidthPx: number): number {
  const safeDur = Number.isFinite(durationSec) && durationSec > 0 ? durationSec : 0;
  const safeWidth = Number.isFinite(containerWidthPx) && containerWidthPx > 0 ? containerWidthPx : 0;
  if (safeWidth <= 0) return 0;
  if (safeDur <= 0) return safeWidth;

  const pps = pxPerSecond(safeDur, safeWidth);
  return Math.max(safeWidth, Math.round(pps * safeDur));
}

export function timeToX(t: number, durationSec: number, widthPx: number): number {
  const safeDur = Number.isFinite(durationSec) && durationSec > 0 ? durationSec : 0;
  const safeWidth = Number.isFinite(widthPx) && widthPx > 0 ? widthPx : 0;
  if (safeDur <= 0 || safeWidth <= 0) return 0;
  return (clampNum(t, 0, safeDur) / safeDur) * safeWidth;
}

export function xToTime(x: number, durationSec: number, widthPx: number): number {
  const safeDur = Number.isFinite(durationSec) && durationSec > 0 ? durationSec : 0;
  const safeWidth = Number.isFinite(widthPx) && widthPx > 0 ? widthPx : 0;
  if (safeDur <= 0 || safeWidth <= 0) return 0;
  return (clampNum(x, 0, safeWidth) / safeWidth) * safeDur;
}

export function formatTime(t: number): string {
  const safe = Number.isFinite(t) ? Math.max(0, t) : 0;
  const totalSec = Math.floor(safe);
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  return `${mins}:${String(secs).padStart(2, '0')}`;
}

export const EDITOR_DEFAULT_PX_PER_SEC = 48;
export const EDITOR_MIN_PX_PER_SEC = 24;
export const EDITOR_MAX_PX_PER_SEC = 160;
export const EDITOR_MIN_LABEL_SPACING_PX = 56;

export interface TimelineRulerTick {
  t: number;
  label: string;
  isMajor: boolean;
}

export function clampPxPerSecond(v: number): number {
  if (!Number.isFinite(v) || v <= 0) return EDITOR_DEFAULT_PX_PER_SEC;
  return clampNum(v, EDITOR_MIN_PX_PER_SEC, EDITOR_MAX_PX_PER_SEC);
}

export function contentWidthPx(
  durationSec: number,
  pxPerSec: number,
  viewportWidth: number
): number {
  const safeDur = Number.isFinite(durationSec) && durationSec > 0 ? durationSec : 0;
  const safePps = clampPxPerSecond(pxPerSec);
  const safeVw = Number.isFinite(viewportWidth) && viewportWidth > 0 ? viewportWidth : 0;
  return safeDur * safePps + safeVw;
}

export function scrollLeftForTime(
  t: number,
  pxPerSec: number,
  durationSec?: number
): number {
  const safePps = clampPxPerSecond(pxPerSec);
  if (!Number.isFinite(t) || t <= 0) return 0;
  const maxT =
    durationSec !== undefined && Number.isFinite(durationSec) && durationSec >= 0
      ? durationSec
      : t;
  const clampedT = clampNum(t, 0, maxT);
  return clampedT * safePps;
}

export function timeForScrollLeft(
  scrollLeft: number,
  pxPerSec: number,
  durationSec: number
): number {
  const safeDur = Number.isFinite(durationSec) && durationSec > 0 ? durationSec : 0;
  const safePps = clampPxPerSecond(pxPerSec);
  if (safeDur <= 0 || !Number.isFinite(scrollLeft) || scrollLeft <= 0) return 0;
  return clampNum(scrollLeft / safePps, 0, safeDur);
}

export function pickRulerMajorStepSec(pxPerSec: number): number {
  const safePps = clampPxPerSecond(pxPerSec);
  const candidates = [1, 2, 5, 10];
  for (const step of candidates) {
    if (step * safePps >= EDITOR_MIN_LABEL_SPACING_PX) return step;
  }
  return 10;
}

export function rulerTicks(
  durationSec: number,
  pxPerSec: number
): TimelineRulerTick[] {
  const safeDur = Number.isFinite(durationSec) && durationSec > 0 ? durationSec : 0;
  if (safeDur <= 0) return [];
  const safePps = clampPxPerSecond(pxPerSec);
  const majorStep = pickRulerMajorStepSec(safePps);
  const minorStep = majorStep >= 2 ? majorStep / 2 : 0.5;
  const showMinor = minorStep * safePps >= 18;
  const tickStep = showMinor ? minorStep : majorStep;
  const epsilon = 1e-6;
  const ticks: TimelineRulerTick[] = [];

  for (let i = 0; ; i += 1) {
    const t = Number((i * tickStep).toFixed(4));
    if (t > safeDur + epsilon) break;
    const isMajor = Math.abs(t / majorStep - Math.round(t / majorStep)) < 1e-4;
    ticks.push({
      t,
      label: isMajor ? formatTime(t) : '',
      isMajor,
    });
  }
  return ticks;
}

export function pinchZoomPxPerSecond(
  startPxPerSec: number,
  startDistance: number,
  currentDistance: number
): number {
  const base = clampPxPerSecond(startPxPerSec);
  if (
    !Number.isFinite(startDistance) ||
    startDistance <= 0 ||
    !Number.isFinite(currentDistance) ||
    currentDistance <= 0
  ) {
    return base;
  }
  return clampPxPerSecond(base * (currentDistance / startDistance));
}

export function sceneGradientCss(bgHex: string): string {
  const base = darkenHex(bgHex, 0.95);
  const bottom = darkenHex(bgHex, 0.52);
  return `linear-gradient(180deg, ${base} 0%, ${bottom} 100%)`;
}

export const EDITOR_DRAG_THRESHOLD_PX = 6;
export const EDITOR_FLING_MIN_VELOCITY = 0.3;
export const EDITOR_FLING_FRICTION = 0.92;
export const EDITOR_FLING_FRAME_MS = 16;
export const EDITOR_FLING_MAX_MS = 350;
export const EDITOR_FLING_STOP_PX = 0.5;
export const EDITOR_THUMB_STEP_SEC = 1.5;
export const EDITOR_THUMB_MAX_COUNT = 24;

export interface TimelineThumbSlot {
  sceneIndex: number;
  sceneId: string;
  t: number;
  windowStart: number;
  windowEnd: number;
}

export function isHorizontalDrag(
  dx: number,
  dy: number,
  thresholdPx: number = EDITOR_DRAG_THRESHOLD_PX
): boolean {
  if (!Number.isFinite(dx) || !Number.isFinite(dy)) return false;
  const thr =
    Number.isFinite(thresholdPx) && thresholdPx > 0
      ? thresholdPx
      : EDITOR_DRAG_THRESHOLD_PX;
  const absX = Math.abs(dx);
  const absY = Math.abs(dy);
  return absX > thr && absX > absY;
}

export function flingSteps(
  velocityPxPerMs: number,
  friction: number = EDITOR_FLING_FRICTION,
  frameMs: number = EDITOR_FLING_FRAME_MS,
  maxMs: number = EDITOR_FLING_MAX_MS
): number[] {
  if (!Number.isFinite(velocityPxPerMs) || velocityPxPerMs === 0) return [];
  const safeFriction =
    Number.isFinite(friction) && friction > 0 && friction < 1
      ? friction
      : EDITOR_FLING_FRICTION;
  const safeFrameMs =
    Number.isFinite(frameMs) && frameMs > 0 ? frameMs : EDITOR_FLING_FRAME_MS;
  const safeMaxMs =
    Number.isFinite(maxMs) && maxMs > 0 ? maxMs : EDITOR_FLING_MAX_MS;
  const maxFrames = Math.max(1, Math.floor(safeMaxMs / safeFrameMs));

  const steps: number[] = [];
  let delta = velocityPxPerMs * safeFrameMs;
  for (let i = 0; i < maxFrames; i += 1) {
    if (!Number.isFinite(delta) || Math.abs(delta) < EDITOR_FLING_STOP_PX) break;
    steps.push(delta);
    delta *= safeFriction;
  }
  return steps;
}

export function flingDistance(
  velocityPxPerMs: number,
  friction: number = EDITOR_FLING_FRICTION,
  frameMs: number = EDITOR_FLING_FRAME_MS,
  maxMs: number = EDITOR_FLING_MAX_MS
): number {
  const steps = flingSteps(velocityPxPerMs, friction, frameMs, maxMs);
  let sum = 0;
  for (const s of steps) {
    sum += s;
  }
  return sum;
}

function fnv1aHex(input: string, seed = 0x811c9dc5): string {
  let hash = seed >>> 0;
  for (let i = 0; i < input.length; i += 1) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash.toString(16).padStart(8, '0');
}

export function sceneSignature(scene: VideoSpec['scenes'][number] | unknown): string {
  let raw = '';
  try {
    raw = JSON.stringify(scene) ?? '';
  } catch {
    raw = String(scene);
  }
  return `${fnv1aHex(raw, 0x811c9dc5)}${fnv1aHex(raw, 0x9e3779b1)}`;
}

export function thumbnailTimes(
  scenes: ReadonlyArray<{ id: string; dur: number }>,
  stepSec: number = EDITOR_THUMB_STEP_SEC,
  maxCount: number = EDITOR_THUMB_MAX_COUNT
): TimelineThumbSlot[] {
  if (!Array.isArray(scenes) || scenes.length === 0) return [];
  const valid: Array<{ index: number; id: string; start: number; dur: number }> = [];
  let cursor = 0;
  for (let i = 0; i < scenes.length; i += 1) {
    const s = scenes[i];
    const dur = Number.isFinite(s?.dur) && s.dur > 0 ? s.dur : 0;
    if (dur > 0) {
      valid.push({
        index: i,
        id: s.id || `scene_${i}`,
        start: cursor,
        dur,
      });
      cursor += dur;
    }
  }
  if (valid.length === 0) return [];

  const safeStep =
    Number.isFinite(stepSec) && stepSec > 0 ? stepSec : EDITOR_THUMB_STEP_SEC;
  const safeMax =
    Number.isFinite(maxCount) && maxCount >= 1
      ? Math.floor(maxCount)
      : EDITOR_THUMB_MAX_COUNT;

  const countForStep = (st: number) =>
    valid.reduce((sum, s) => sum + Math.max(1, Math.ceil(s.dur / st)), 0);

  let effectiveStep = safeStep;
  if (valid.length <= safeMax) {
    let guard = 0;
    while (countForStep(effectiveStep) > safeMax && guard < 48) {
      effectiveStep *= 1.25;
      guard += 1;
    }
  }

  const slots: TimelineThumbSlot[] = [];
  for (const s of valid) {
    const count =
      valid.length <= safeMax
        ? Math.max(1, Math.ceil(s.dur / effectiveStep))
        : 1;
    for (let j = 0; j < count; j += 1) {
      if (slots.length >= safeMax) break;
      const windowStart = s.start + (j * s.dur) / count;
      const windowEnd = s.start + ((j + 1) * s.dur) / count;
      const mid = Number(((windowStart + windowEnd) / 2).toFixed(3));
      slots.push({
        sceneIndex: s.index,
        sceneId: s.id,
        t: mid,
        windowStart,
        windowEnd,
      });
    }
    if (slots.length >= safeMax) break;
  }

  return slots;
}

export interface TimelineClipThumbSlice {
  slot: TimelineThumbSlot;
  leftPct: number;
  widthPct: number;
}

/**
 * Projects unedited base-spec thumbnail slots (whose `windowStart`/`windowEnd`
 * are in base scene-timeline seconds) onto a clip's scene-local `[clipIn, clipOut]` range.
 */
export function clipThumbSlices(
  slotsForScene: readonly TimelineThumbSlot[],
  sceneBaseStartSec: number,
  clipIn: number,
  clipOut: number
): TimelineClipThumbSlice[] {
  const clipDur = clipOut - clipIn;
  if (clipDur <= 1e-6 || slotsForScene.length === 0) return [];
  const out: TimelineClipThumbSlice[] = [];
  for (let i = 0; i < slotsForScene.length; i += 1) {
    const slot = slotsForScene[i];
    const slotLocalStart = slot.windowStart - sceneBaseStartSec;
    const slotLocalEnd = slot.windowEnd - sceneBaseStartSec;
    const overlapStart = Math.max(slotLocalStart, clipIn);
    const overlapEnd = Math.min(slotLocalEnd, clipOut);
    if (overlapEnd - overlapStart <= 1e-6) continue;
    out.push({
      slot,
      leftPct: ((overlapStart - clipIn) / clipDur) * 100,
      widthPct: ((overlapEnd - overlapStart) / clipDur) * 100,
    });
  }
  return out;
}

export const REORDER_SQUARE_PX = 56;
export const REORDER_GAP_PX = 6;
export const REORDER_LONG_PRESS_MS = 400;
export const REORDER_CANCEL_MOVE_PX = 8;

/**
 * Maps the dragged square clip's center X (relative to the start of the reorder row)
 * to a clamped target index in `[0, clipCount - 1]`.
 */
export function computeReorderTargetIndex(
  draggedCenterX: number,
  clipCount: number,
  squarePx: number = REORDER_SQUARE_PX,
  gapPx: number = REORDER_GAP_PX
): number {
  if (!Number.isFinite(draggedCenterX) || clipCount <= 1) return 0;
  const stride = Math.max(1, squarePx + gapPx);
  const rawIdx = Math.floor(draggedCenterX / stride);
  return Math.max(0, Math.min(clipCount - 1, rawIdx));
}
