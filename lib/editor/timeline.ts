import type { VideoSpec } from '@/lib/engine';
import type { VideoPlan } from '@/lib/engine/plan';
import { groupCaptionLines } from '@/lib/edit/captionOps';
import { buildSeekBarMarkers, type ChangeLogEntry, type SeekBarMarker } from '@/lib/edit/changeLog';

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
