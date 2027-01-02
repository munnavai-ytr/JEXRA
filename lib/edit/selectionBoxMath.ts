import type { NormalizedRect } from './selectRegion';

export type ResizeCorner = 'nw' | 'ne' | 'sw' | 'se';

export const MIN_BOX_PX = 24;

function clamp(n: number, min: number, max: number): number {
  if (!Number.isFinite(n)) return min;
  if (n < min) return min;
  if (n > max) return max;
  return n;
}

export function clampRectToStage(rect: NormalizedRect): NormalizedRect {
  const a = clamp(Math.min(rect.nx0, rect.nx1), 0, 1);
  const b = clamp(Math.max(rect.nx0, rect.nx1), 0, 1);
  const c = clamp(Math.min(rect.ny0, rect.ny1), 0, 1);
  const d = clamp(Math.max(rect.ny0, rect.ny1), 0, 1);
  return { nx0: a, ny0: c, nx1: b, ny1: d };
}

export function moveRect(
  rect: NormalizedRect,
  dnx: number,
  dny: number
): NormalizedRect {
  const clean = clampRectToStage(rect);
  const w = clean.nx1 - clean.nx0;
  const h = clean.ny1 - clean.ny0;
  const dx = Number.isFinite(dnx) ? dnx : 0;
  const dy = Number.isFinite(dny) ? dny : 0;

  const maxX0 = Math.max(0, 1 - w);
  const maxY0 = Math.max(0, 1 - h);
  const nx0 = clamp(clean.nx0 + dx, 0, maxX0);
  const ny0 = clamp(clean.ny0 + dy, 0, maxY0);

  return {
    nx0,
    ny0,
    nx1: clamp(nx0 + w, 0, 1),
    ny1: clamp(ny0 + h, 0, 1),
  };
}

export function resizeRectFromCorner(
  rect: NormalizedRect,
  corner: ResizeCorner,
  pointerNx: number,
  pointerNy: number,
  stageWidthPx: number,
  stageHeightPx: number,
  minBoxPx: number = MIN_BOX_PX
): NormalizedRect {
  const clean = clampRectToStage(rect);
  const px = clamp(pointerNx, 0, 1);
  const py = clamp(pointerNy, 0, 1);

  const safeW = stageWidthPx > 0 ? stageWidthPx : 1;
  const safeH = stageHeightPx > 0 ? stageHeightPx : 1;
  const safeMinPx = Math.max(0, minBoxPx);

  const minW = Math.min(1, safeMinPx / safeW);
  const minH = Math.min(1, safeMinPx / safeH);

  let nx0 = clean.nx0;
  let ny0 = clean.ny0;
  let nx1 = clean.nx1;
  let ny1 = clean.ny1;

  if (corner === 'nw') {
    // Keep SE (nx1, ny1) fixed
    nx0 = clamp(px, 0, Math.max(0, nx1 - minW));
    ny0 = clamp(py, 0, Math.max(0, ny1 - minH));
  } else if (corner === 'ne') {
    // Keep SW (nx0, ny1) fixed
    nx1 = clamp(px, Math.min(1, nx0 + minW), 1);
    ny0 = clamp(py, 0, Math.max(0, ny1 - minH));
  } else if (corner === 'sw') {
    // Keep NE (nx1, ny0) fixed
    nx0 = clamp(px, 0, Math.max(0, nx1 - minW));
    ny1 = clamp(py, Math.min(1, ny0 + minH), 1);
  } else {
    // corner === 'se': keep NW (nx0, ny0) fixed
    nx1 = clamp(px, Math.min(1, nx0 + minW), 1);
    ny1 = clamp(py, Math.min(1, ny0 + minH), 1);
  }

  return clampRectToStage({ nx0, ny0, nx1, ny1 });
}
