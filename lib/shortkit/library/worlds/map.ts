import { checkWorld } from './check';
import { applyLinearTint, hexToLinear, linearToHex, mixHex, shiftHexLightness } from './color';
import { expandWorld, transformPoint, type ExpandedWorld, type Piece } from './expand';
import { resolveMaterialPresets } from './materialPresets';
import type { V2, V3, WorldDef } from './types';

export const WORLD_MAP_FONT_FAMILY =
  'Montserrat, "Noto Sans Bengali", "Noto Sans", Arial, sans-serif';

export interface WorldMapCanvas2DLike {
  fillStyle: string;
  strokeStyle: string;
  lineWidth: number;
  font: string;
  textAlign: 'left' | 'center' | 'right' | 'start' | 'end';
  textBaseline: 'top' | 'hanging' | 'middle' | 'alphabetic' | 'ideographic' | 'bottom';
  globalAlpha?: number;
  save(): void;
  restore(): void;
  fillRect(x: number, y: number, w: number, h: number): void;
  beginPath(): void;
  closePath(): void;
  moveTo(x: number, y: number): void;
  lineTo(x: number, y: number): void;
  arc(x: number, y: number, r: number, startAngle: number, endAngle: number): void;
  stroke(): void;
  fill(): void;
  fillText(text: string, x: number, y: number): void;
}

export interface WorldMapOpts {
  /** Square output edge length in CSS/canvas pixels. */
  size: number;
  showAnchors?: boolean;
  showCams?: boolean;
  showGrid?: boolean;
  /** Optional XZ world-space focus box to frame instead of def.bounds. */
  focus?: { x: [number, number]; z: [number, number] };
}

const ANCHOR_COLORS = [
  '#ef4444',
  '#3b82f6',
  '#10b981',
  '#f59e0b',
  '#a855f7',
  '#ec4899',
  '#14b8a6',
  '#f97316',
];

const ROUND_SHAPES = new Set(['cyl', 'sphere', 'cone', 'dome', 'torus', 'icosa']);

function resolvePieceColor(
  piece: Piece,
  resolvedMats: Record<string, { color?: string; color2?: string }>
): string {
  const m = resolvedMats[piece.matId];
  let hex = m?.color ?? '#9aa4b2';
  if (m?.color2 && piece.color2Mix && piece.color2Mix > 0) {
    hex = mixHex(hex, m.color2, piece.color2Mix);
  }
  if (piece.tint && piece.tint !== 0) {
    hex = linearToHex(applyLinearTint(hexToLinear(hex), piece.tint));
  }
  return hex;
}

function getPieceHeightRange(piece: Piece): { minY: number; maxY: number; center: V3 } {
  const center = transformPoint(piece.matrix, [0, 0, 0]);
  if (piece.params.kind === 'prim') {
    const [sx, sy, sz] = piece.params.size;
    const corners: V3[] = [
      [-sx / 2, -sy / 2, -sz / 2],
      [sx / 2, -sy / 2, -sz / 2],
      [sx / 2, sy / 2, -sz / 2],
      [-sx / 2, sy / 2, -sz / 2],
      [-sx / 2, -sy / 2, sz / 2],
      [sx / 2, -sy / 2, sz / 2],
      [sx / 2, sy / 2, sz / 2],
      [-sx / 2, sy / 2, sz / 2],
    ];
    let minY = Infinity;
    let maxY = -Infinity;
    for (const c of corners) {
      const p = transformPoint(piece.matrix, c);
      if (p[1] < minY) minY = p[1];
      if (p[1] > maxY) maxY = p[1];
    }
    return { minY, maxY, center };
  }
  if (piece.params.kind === 'extrude') {
    const h = piece.params.height;
    return { minY: center[1], maxY: center[1] + Math.max(0.05, h), center };
  }
  if (piece.params.kind === 'terrain') {
    return { minY: center[1], maxY: center[1] + piece.params.amp, center };
  }
  return { minY: center[1] - 0.1, maxY: center[1] + 0.1, center };
}

function isFlatGroundPiece(piece: Piece, maxY: number, spanX: number, spanZ: number): boolean {
  if (piece.params.kind === 'terrain') return true;
  if (piece.params.kind !== 'prim') return false;
  const [sx, sy, sz] = piece.params.size;
  if (piece.params.shape === 'plane' && sy <= 0.2) return true;
  if (maxY <= 0.22 && (sx >= spanX * 0.4 || sz >= spanZ * 0.4)) return true;
  return false;
}

function chooseNiceScaleMeters(visibleSpan: number): number {
  const target = visibleSpan * 0.24;
  const steps = [1, 2, 5, 10, 20];
  let best = 2;
  for (const s of steps) {
    if (s <= target * 1.15) best = s;
  }
  return best;
}

function strokeAndFillPoly(
  ctx: WorldMapCanvas2DLike,
  pts: V2[],
  fill: string,
  stroke?: string,
  lineWidth = 1
): void {
  if (pts.length < 3) return;
  ctx.beginPath();
  ctx.moveTo(pts[0]![0], pts[0]![1]);
  for (let i = 1; i < pts.length; i += 1) {
    ctx.lineTo(pts[i]![0], pts[i]![1]);
  }
  ctx.closePath();
  ctx.fillStyle = fill;
  ctx.fill();
  if (stroke) {
    ctx.strokeStyle = stroke;
    ctx.lineWidth = lineWidth;
    ctx.stroke();
  }
}

/**
 * Pure 2D top-down architectural/layout renderer for an expanded WorldDef.
 * Uses only basic Canvas2D operations so it works in browsers and mock test contexts.
 */
export function drawWorldMap(
  ctx: WorldMapCanvas2DLike,
  expanded: ExpandedWorld,
  def: WorldDef,
  opts: WorldMapOpts
): void {
  const size = Math.max(64, Math.round(opts.size));
  const showAnchors = opts.showAnchors ?? true;
  const showCams = opts.showCams ?? true;
  const showGrid = opts.showGrid ?? true;

  const box = opts.focus ?? def.bounds;
  const minX = box.x[0];
  const maxX = box.x[1];
  const minZ = box.z[0];
  const maxZ = box.z[1];
  const spanX = Math.max(1, maxX - minX);
  const spanZ = Math.max(1, maxZ - minZ);

  const pad = Math.max(12, Math.round(size * 0.08));
  const inner = Math.max(16, size - pad * 2);
  const scale = Math.min(inner / spanX, inner / spanZ);
  const cx = (minX + maxX) * 0.5;
  const cz = (minZ + maxZ) * 0.5;
  const half = size * 0.5;

  const toX = (wx: number): number => half + (wx - cx) * scale;
  const toY = (wz: number): number => half + (wz - cz) * scale;

  const isIndoor = def.lighting?.base === 'indoor' || def.camera?.inside === true;
  const isNight = def.lighting?.base === 'night';
  const resolvedMats = resolveMaterialPresets(def).materials;

  const bg = isNight ? '#161b2a' : isIndoor ? '#edeae2' : '#e4eadf';
  const boundsFill = isNight ? '#1f2638' : isIndoor ? '#f6f3ec' : '#d8e3cd';
  const gridColor = isNight ? '#2d3752' : '#c6cfbe';
  const outlineColor = isNight ? '#0e1320' : '#263042';
  const inkText = isNight ? '#e8edf7' : '#1f2638';
  const labelBg = isNight ? 'rgba(14,19,32,0.82)' : 'rgba(255,255,255,0.84)';

  // 1. Background
  ctx.save();
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, size, size);

  // 2. Bounds rectangle
  const bx0 = toX(def.bounds.x[0]);
  const bz0 = toY(def.bounds.z[0]);
  const bw = (def.bounds.x[1] - def.bounds.x[0]) * scale;
  const bh = (def.bounds.z[1] - def.bounds.z[0]) * scale;
  ctx.fillStyle = boundsFill;
  ctx.fillRect(bx0, bz0, bw, bh);

  // 3. Optional 5 m grid
  if (showGrid) {
    const step = spanX <= 12 && spanZ <= 12 ? 2 : 5;
    const gxStart = Math.ceil(minX / step) * step;
    const gzStart = Math.ceil(minZ / step) * step;
    ctx.strokeStyle = gridColor;
    ctx.lineWidth = Math.max(0.75, size * 0.0022);
    ctx.beginPath();
    for (let gx = gxStart; gx <= maxX; gx += step) {
      const px = toX(gx);
      ctx.moveTo(px, toY(minZ));
      ctx.lineTo(px, toY(maxZ));
    }
    for (let gz = gzStart; gz <= maxZ; gz += step) {
      const py = toY(gz);
      ctx.moveTo(toX(minX), py);
      ctx.lineTo(toX(maxX), py);
    }
    ctx.stroke();
  }

  // 4. Water bodies
  for (const w of expanded.waters) {
    const wx = toX(w.center[0] - w.size[0] * 0.5);
    const wy = toY(w.center[1] - w.size[1] * 0.5);
    const ww = w.size[0] * scale;
    const wh = w.size[1] * scale;
    ctx.fillStyle = w.color;
    ctx.fillRect(wx, wy, ww, wh);
    ctx.strokeStyle = w.deepColor;
    ctx.lineWidth = Math.max(0.8, size * 0.003);
    const waveStep = Math.max(6, Math.min(18, wh * 0.28));
    ctx.beginPath();
    for (let y = wy + waveStep * 0.6; y < wy + wh - 2; y += waveStep) {
      const x1 = wx + ww * 0.14;
      const x2 = wx + ww * 0.46;
      const x3 = wx + ww * 0.58;
      const x4 = wx + ww * 0.86;
      ctx.moveTo(x1, y);
      ctx.lineTo(x2, y);
      ctx.moveTo(x3, y + Math.min(3, waveStep * 0.2));
      ctx.lineTo(x4, y + Math.min(3, waveStep * 0.2));
    }
    ctx.stroke();
  }

  // 5. Sort pieces: flat ground/roads first, then elevated pieces by top height
  const enriched = expanded.pieces.map((piece) => {
    const range = getPieceHeightRange(piece);
    const flat = isFlatGroundPiece(piece, range.maxY, spanX, spanZ);
    const color = resolvePieceColor(piece, resolvedMats);
    return { piece, ...range, flat, color };
  });

  enriched.sort((a, b) => {
    if (a.flat !== b.flat) return a.flat ? -1 : 1;
    if (Math.abs(a.maxY - b.maxY) > 0.01) return a.maxY - b.maxY;
    return a.center[1] - b.center[1];
  });

  const thinLine = Math.max(0.55, Math.min(1.15, size * 0.0024));

  for (const item of enriched) {
    const { piece, maxY, flat, color } = item;
    // Skip very huge backdrop base planes that swallow the map outside bounds
    if (piece.params.kind === 'prim' && piece.params.shape === 'plane' && piece.params.size[0] > spanX * 1.4 && piece.params.size[2] > spanZ * 1.4) {
      ctx.fillStyle = color;
      ctx.fillRect(bx0, bz0, bw, bh);
      continue;
    }

    // Darker tint for taller geometry so depth reads cleanly from above
    const hFactor = Math.max(0, Math.min(1, maxY / 6.5));
    const fillHex = flat
      ? shiftHexLightness(color, 0.04)
      : shiftHexLightness(color, -hFactor * 0.24);
    const strokeHex = flat ? undefined : outlineColor;

    if (piece.params.kind === 'prim') {
      const [sx, , sz] = piece.params.size;
      const hx = sx * 0.5;
      const hz = sz * 0.5;

      if (ROUND_SHAPES.has(piece.params.shape)) {
        const pCenter = transformPoint(piece.matrix, [0, 0, 0]);
        const pEdgeX = transformPoint(piece.matrix, [hx, 0, 0]);
        const pEdgeZ = transformPoint(piece.matrix, [0, 0, hz]);
        const rx = Math.hypot(pEdgeX[0] - pCenter[0], pEdgeX[2] - pCenter[2]);
        const rz = Math.hypot(pEdgeZ[0] - pCenter[0], pEdgeZ[2] - pCenter[2]);
        const rPx = Math.max(1.2, (rx + rz) * 0.5 * scale);
        ctx.beginPath();
        ctx.arc(toX(pCenter[0]), toY(pCenter[2]), rPx, 0, Math.PI * 2);
        ctx.fillStyle = fillHex;
        ctx.fill();
        if (strokeHex && rPx >= 2) {
          ctx.strokeStyle = strokeHex;
          ctx.lineWidth = thinLine;
          ctx.stroke();
        }
        continue;
      }

      const c0 = transformPoint(piece.matrix, [-hx, 0, -hz]);
      const c1 = transformPoint(piece.matrix, [hx, 0, -hz]);
      const c2 = transformPoint(piece.matrix, [hx, 0, hz]);
      const c3 = transformPoint(piece.matrix, [-hx, 0, hz]);
      const pts: V2[] = [
        [toX(c0[0]), toY(c0[2])],
        [toX(c1[0]), toY(c1[2])],
        [toX(c2[0]), toY(c2[2])],
        [toX(c3[0]), toY(c3[2])],
      ];
      strokeAndFillPoly(ctx, pts, fillHex, strokeHex, thinLine);
    } else if (piece.params.kind === 'extrude' && piece.params.outline.length >= 3) {
      const pts: V2[] = piece.params.outline.map(([ox, oz]) => {
        const p = transformPoint(piece.matrix, [ox, 0, oz]);
        return [toX(p[0]), toY(p[2])];
      });
      strokeAndFillPoly(ctx, pts, fillHex, strokeHex, thinLine);
    }
  }

  // Re-stroke bounds border cleanly on top of ground/floor geometry
  ctx.strokeStyle = isNight ? '#5c6e99' : '#58677e';
  ctx.lineWidth = Math.max(1.1, size * 0.004);
  ctx.beginPath();
  ctx.moveTo(bx0, bz0);
  ctx.lineTo(bx0 + bw, bz0);
  ctx.lineTo(bx0 + bw, bz0 + bh);
  ctx.lineTo(bx0, bz0 + bh);
  ctx.closePath();
  ctx.stroke();

  const fontSize = Math.max(8, Math.min(12, Math.round(size * 0.032)));
  ctx.font = `600 ${fontSize}px ${WORLD_MAP_FONT_FAMILY}`;
  ctx.textBaseline = 'middle';

  // 6. Camera FOV triangles (stillCams)
  if (showCams && size >= 150) {
    const fovDist = Math.max(1.8, Math.min(spanX, spanZ) * 0.24);
    for (const cam of def.stillCams ?? []) {
      const dx = cam.target[0] - cam.pos[0];
      const dz = cam.target[2] - cam.pos[2];
      const len = Math.max(0.001, Math.hypot(dx, dz));
      const ang = Math.atan2(dz, dx);
      const halfFov = ((cam.fov ?? 48) * Math.PI) / 360;
      const p0: V2 = [toX(cam.pos[0]), toY(cam.pos[2])];
      const p1: V2 = [
        toX(cam.pos[0] + Math.cos(ang - halfFov) * fovDist),
        toY(cam.pos[2] + Math.sin(ang - halfFov) * fovDist),
      ];
      const p2: V2 = [
        toX(cam.pos[0] + Math.cos(ang + halfFov) * fovDist),
        toY(cam.pos[2] + Math.sin(ang + halfFov) * fovDist),
      ];
      ctx.save();
      if (typeof ctx.globalAlpha === 'number') ctx.globalAlpha = 0.22;
      strokeAndFillPoly(ctx, [p0, p1, p2], '#0ea5e9');
      ctx.restore();

      ctx.strokeStyle = '#0284c7';
      ctx.lineWidth = Math.max(0.8, size * 0.0028);
      ctx.beginPath();
      ctx.moveTo(p0[0], p0[1]);
      ctx.lineTo(p1[0], p1[1]);
      ctx.lineTo(p2[0], p2[1]);
      ctx.closePath();
      ctx.stroke();

      ctx.beginPath();
      ctx.arc(p0[0], p0[1], Math.max(2.2, size * 0.009), 0, Math.PI * 2);
      ctx.fillStyle = '#0284c7';
      ctx.fill();
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = Math.max(0.8, size * 0.0022);
      ctx.stroke();

      if (len > 0.01 && size >= 220) {
        ctx.fillStyle = inkText;
        ctx.textAlign = 'center';
        ctx.fillText(cam.id, p0[0], p0[1] - Math.max(8, size * 0.028));
      }
    }
  }

  // 7. Labelled anchors with facing ticks
  if (showAnchors) {
    const dotR = Math.max(2.2, Math.min(5.5, size * 0.013));
    const tickLen = dotR * 2.1;
    def.anchors.forEach((a, idx) => {
      const ax = toX(a.pos[0]);
      const ay = toY(a.pos[2]);
      const col = ANCHOR_COLORS[idx % ANCHOR_COLORS.length]!;
      const face = a.face ?? 0;
      const fx = ax + Math.sin(face) * tickLen;
      const fy = ay + Math.cos(face) * tickLen;

      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = Math.max(1.8, size * 0.006);
      ctx.beginPath();
      ctx.moveTo(ax, ay);
      ctx.lineTo(fx, fy);
      ctx.stroke();

      ctx.strokeStyle = col;
      ctx.lineWidth = Math.max(1.1, size * 0.0038);
      ctx.beginPath();
      ctx.moveTo(ax, ay);
      ctx.lineTo(fx, fy);
      ctx.stroke();

      ctx.beginPath();
      ctx.arc(ax, ay, dotR, 0, Math.PI * 2);
      ctx.fillStyle = col;
      ctx.fill();
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = Math.max(0.9, size * 0.003);
      ctx.stroke();

      if (size >= 170) {
        const txt = a.label;
        const tw = Math.min(size * 0.34, Math.max(24, txt.length * fontSize * 0.56 + 6));
        ctx.fillStyle = labelBg;
        ctx.fillRect(ax - tw * 0.5, ay - dotR - fontSize - 2, tw, fontSize + 2);
        ctx.fillStyle = inkText;
        ctx.textAlign = 'center';
        ctx.fillText(txt, ax, ay - dotR - fontSize * 0.5 - 1);
      }
    });
  }

  // 8. Scale bar (bottom-left) & North arrow (top-right)
  if (size >= 140) {
    const scaleM = chooseNiceScaleMeters(Math.max(spanX, spanZ));
    const barPx = scaleM * scale;
    const bx = pad;
    const by = size - Math.max(10, Math.round(pad * 0.45));
    ctx.strokeStyle = inkText;
    ctx.lineWidth = Math.max(1.5, size * 0.005);
    ctx.beginPath();
    ctx.moveTo(bx, by - 4);
    ctx.lineTo(bx, by);
    ctx.lineTo(bx + barPx, by);
    ctx.lineTo(bx + barPx, by - 4);
    ctx.stroke();
    ctx.fillStyle = inkText;
    ctx.textAlign = 'left';
    ctx.font = `600 ${Math.max(8, Math.round(fontSize * 0.9))}px ${WORLD_MAP_FONT_FAMILY}`;
    ctx.fillText(`${scaleM} m`, bx + 2, by - Math.max(9, fontSize));

    // North arrow (-Z is up/north)
    const nx = size - pad - 8;
    const ny = pad + 10;
    const arm = Math.max(7, Math.min(14, size * 0.04));
    ctx.strokeStyle = inkText;
    ctx.lineWidth = Math.max(1.3, size * 0.004);
    ctx.beginPath();
    ctx.moveTo(nx, ny + arm * 0.7);
    ctx.lineTo(nx, ny - arm * 0.7);
    ctx.lineTo(nx - arm * 0.38, ny - arm * 0.15);
    ctx.moveTo(nx, ny - arm * 0.7);
    ctx.lineTo(nx + arm * 0.38, ny - arm * 0.15);
    ctx.stroke();
    ctx.fillStyle = inkText;
    ctx.textAlign = 'center';
    ctx.fillText('N', nx, ny + arm + 2);
  }

  ctx.restore();
}

/**
 * Convenience browser helper: checks, expands, and renders a WorldDef into an HTMLCanvasElement.
 */
export function renderWorldMapToCanvas(
  def: WorldDef,
  size: number,
  opts?: Omit<WorldMapOpts, 'size'>
): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    const clean = checkWorld(def).world ?? def;
    const expanded = expandWorld(clean);
    drawWorldMap(ctx as unknown as WorldMapCanvas2DLike, expanded, clean, { size, ...opts });
  }
  return canvas;
}
