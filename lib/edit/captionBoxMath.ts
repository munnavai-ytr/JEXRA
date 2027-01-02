import type { CaptionLook } from '@/lib/engine';

export const CAPTION_DX_MIN = -0.45;
export const CAPTION_DX_MAX = 0.45;
export const CAPTION_DY_MIN = -0.45;
export const CAPTION_DY_MAX = 0.45;
export const CAPTION_ZOOM_MIN = 0.5;
export const CAPTION_ZOOM_MAX = 2.0;
export const CAPTION_ROTATE_MIN = -180;
export const CAPTION_ROTATE_MAX = 180;

function clamp(n: number, min: number, max: number): number {
  if (!Number.isFinite(n)) return min;
  if (n < min) return min;
  if (n > max) return max;
  return n;
}

function round3(n: number): number {
  return Math.round(n * 1000) / 1000;
}

function round1(n: number): number {
  return Math.round(n * 10) / 10;
}

export function clampCaptionDx(dx: number): number {
  return Number.isFinite(dx) ? round3(clamp(dx, CAPTION_DX_MIN, CAPTION_DX_MAX)) : 0;
}

export function clampCaptionDy(dy: number): number {
  return Number.isFinite(dy) ? round3(clamp(dy, CAPTION_DY_MIN, CAPTION_DY_MAX)) : 0;
}

export function clampCaptionZoom(zoom: number): number {
  return Number.isFinite(zoom) ? round3(clamp(zoom, CAPTION_ZOOM_MIN, CAPTION_ZOOM_MAX)) : 1;
}

export function normalizeCaptionRotateDeg(deg: number): number {
  if (!Number.isFinite(deg)) return 0;
  let out = deg % 360;
  if (out > 180) out -= 360;
  if (out < -180) out += 360;
  return out === 0 ? 0 : out;
}

export function clampCaptionRotate(deg: number): number {
  return Number.isFinite(deg) ? round1(clamp(deg, CAPTION_ROTATE_MIN, CAPTION_ROTATE_MAX)) : 0;
}

/**
 * Converts normalized `dx` (-0.45..0.45) to slider range (-100..100).
 */
export function dxToSliderValue(dx: number): number {
  return Math.round((clampCaptionDx(dx) / CAPTION_DX_MAX) * 100);
}

export function sliderValueToDx(slider: number): number {
  if (!Number.isFinite(slider)) return 0;
  const clamped = clamp(slider, -100, 100);
  if (clamped === 0) return 0;
  return clampCaptionDx((clamped / 100) * CAPTION_DX_MAX);
}

/**
 * Converts normalized `dy` (-0.45..0.45) to slider range (-100..100).
 */
export function dyToSliderValue(dy: number): number {
  return Math.round((clampCaptionDy(dy) / CAPTION_DY_MAX) * 100);
}

export function sliderValueToDy(slider: number): number {
  if (!Number.isFinite(slider)) return 0;
  const clamped = clamp(slider, -100, 100);
  if (clamped === 0) return 0;
  return clampCaptionDy((clamped / 100) * CAPTION_DY_MAX);
}

export function zoomToPercent(zoom: number): number {
  return Math.round(clampCaptionZoom(zoom) * 100);
}

export function percentToZoom(percent: number): number {
  if (!Number.isFinite(percent)) return 1;
  return clampCaptionZoom(percent / 100);
}

export function formatSignedInt(value: number): string {
  const rounded = Math.round(Number.isFinite(value) ? value : 0);
  if (rounded === 0) return '0';
  return rounded > 0 ? `+${rounded}` : `${rounded}`;
}

/**
 * Updates `dx` / `dy` from a screen-pixel drag delta on a stage of `(stageWidthPx, stageHeightPx)`.
 * Optional `baseYRatio` clamps `dy` so `baseYRatio + dy` stays inside the visible `[0.05, 0.95]` band.
 */
export function moveCaptionLookByDeltaPx(
  startDx: number,
  startDy: number,
  deltaPxX: number,
  deltaPxY: number,
  stageWidthPx: number,
  stageHeightPx: number,
  baseYRatio?: number
): { dx: number; dy: number } {
  const safeW = Number.isFinite(stageWidthPx) && stageWidthPx > 0 ? stageWidthPx : 1;
  const safeH = Number.isFinite(stageHeightPx) && stageHeightPx > 0 ? stageHeightPx : 1;
  const dnx = Number.isFinite(deltaPxX) ? deltaPxX / safeW : 0;
  const dny = Number.isFinite(deltaPxY) ? deltaPxY / safeH : 0;

  const dx = clampCaptionDx((Number.isFinite(startDx) ? startDx : 0) + dnx);
  let dy = clampCaptionDy((Number.isFinite(startDy) ? startDy : 0) + dny);

  if (baseYRatio !== undefined && Number.isFinite(baseYRatio)) {
    const minDy = Math.max(CAPTION_DY_MIN, round3(0.05 - baseYRatio));
    const maxDy = Math.min(CAPTION_DY_MAX, round3(0.95 - baseYRatio));
    dy = round3(clamp(dy, minDy, maxDy));
  }

  return { dx, dy };
}

function normalizeAngleRad(rad: number): number {
  let out = rad;
  while (out > Math.PI) out -= Math.PI * 2;
  while (out < -Math.PI) out += Math.PI * 2;
  return out;
}

/**
 * Computes new `zoom` and `rotate` when dragging the bottom-right corner handle
 * around the caption box center `(centerPxX, centerPxY)`.
 */
export function transformCaptionLookFromCornerHandle(params: {
  startZoom: number;
  startRotate: number;
  centerPxX: number;
  centerPxY: number;
  startClientX: number;
  startClientY: number;
  curClientX: number;
  curClientY: number;
}): { zoom: number; rotate: number } {
  const startVecX = params.startClientX - params.centerPxX;
  const startVecY = params.startClientY - params.centerPxY;
  const startDist = Math.max(8, Math.hypot(startVecX, startVecY));
  const startAngle = Math.atan2(startVecY, startVecX);

  const curVecX = params.curClientX - params.centerPxX;
  const curVecY = params.curClientY - params.centerPxY;
  const curDist = Math.max(4, Math.hypot(curVecX, curVecY));
  const curAngle = Math.atan2(curVecY, curVecX);

  const safeStartZoom = Number.isFinite(params.startZoom) ? params.startZoom : 1;
  const safeStartRotate = Number.isFinite(params.startRotate) ? params.startRotate : 0;

  const zoom = clampCaptionZoom(safeStartZoom * (curDist / startDist));
  const deltaDeg = (normalizeAngleRad(curAngle - startAngle) * 180) / Math.PI;
  const rotate = clampCaptionRotate(Math.round(normalizeCaptionRotateDeg(safeStartRotate + deltaDeg)));

  return { zoom, rotate };
}

export function isCaptionBasicModified(look?: CaptionLook): boolean {
  if (!look) return false;
  return (
    (look.dx !== undefined && Math.abs(look.dx) >= 0.0005) ||
    (look.dy !== undefined && Math.abs(look.dy) >= 0.0005) ||
    (look.zoom !== undefined && Math.abs(look.zoom - 1) >= 0.0005) ||
    (look.rotate !== undefined && Math.abs(look.rotate) >= 0.05)
  );
}

export const CAPTION_OVERLAY_TOUCH_SIZE_PX = 44;
export const CAPTION_OVERLAY_CIRCLE_SIZE_PX = 28;
export const CAPTION_OVERLAY_BUTTON_GAP_PX = 2;
export const CAPTION_OVERLAY_CORNER_OFFSET_PX =
  CAPTION_OVERLAY_CIRCLE_SIZE_PX * 0.5 + CAPTION_OVERLAY_BUTTON_GAP_PX;

export interface CaptionOverlayButtonPositions {
  reset: { x: number; y: number };
  edit: { x: number; y: number };
  transform: { x: number; y: number };
}

/**
 * Places the three 28px button circles fully outside the caption adjust box corners
 * (`14px` circle radius + `2px` gap beyond each edge along X and Y) while clamping each
 * 44px touch target's center inside `[edgePad, stageSize - edgePad]` so buttons stay
 * visible and tappable near video edges.
 */
export function computeCaptionOverlayButtonPositions(params: {
  cx: number;
  cy: number;
  boxW: number;
  boxH: number;
  rotationRad: number;
  stageW: number;
  stageH: number;
}): CaptionOverlayButtonPositions {
  const { cx, cy, boxW, boxH, rotationRad, stageW, stageH } = params;
  const halfW = Math.max(0, boxW) * 0.5;
  const halfH = Math.max(0, boxH) * 0.5;
  const offset = CAPTION_OVERLAY_CORNER_OFFSET_PX;

  const cos = rotationRad === 0 ? 1 : Math.cos(rotationRad);
  const sin = rotationRad === 0 ? 0 : Math.sin(rotationRad);
  const touchHalf = CAPTION_OVERLAY_TOUCH_SIZE_PX * 0.5;
  const padX = Math.min(touchHalf, Math.max(0, stageW * 0.5));
  const padY = Math.min(touchHalf, Math.max(0, stageH * 0.5));
  const maxX = Math.max(padX, stageW - padX);
  const maxY = Math.max(padY, stageH - padY);

  const place = (lx: number, ly: number): { x: number; y: number } => {
    const rx = cx + lx * cos - ly * sin;
    const ry = cy + lx * sin + ly * cos;
    return {
      x: clamp(rx, padX, maxX),
      y: clamp(ry, padY, maxY),
    };
  };

  return {
    reset: place(-halfW - offset, -halfH - offset),
    edit: place(halfW + offset, -halfH - offset),
    transform: place(halfW + offset, halfH + offset),
  };
}

