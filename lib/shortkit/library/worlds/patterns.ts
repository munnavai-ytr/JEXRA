import { worldRand } from './rand';
import type { WorldPattern } from './types';

export interface Canvas2DLike {
  fillStyle: string;
  strokeStyle: string;
  lineWidth: number;
  globalAlpha?: number;
  fillRect(x: number, y: number, w: number, h: number): void;
  beginPath(): void;
  moveTo(x: number, y: number): void;
  lineTo(x: number, y: number): void;
  arc(x: number, y: number, r: number, startAngle: number, endAngle: number): void;
  stroke(): void;
  fill(): void;
}

export interface PatternSpec {
  color: string;
  color2?: string;
  pattern: WorldPattern;
  seed?: number;
}

function parseHexRgb(hex: string): [number, number, number] {
  const clean = hex.startsWith('#') ? hex.slice(1) : hex;
  const n = parseInt(clean, 16);
  if (!Number.isFinite(n)) return [160, 160, 160];
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function toHexRgb(r: number, g: number, b: number): string {
  const clampByte = (v: number) => Math.max(0, Math.min(255, Math.round(v)));
  const hex = (v: number) => clampByte(v).toString(16).padStart(2, '0');
  return `#${hex(r)}${hex(g)}${hex(b)}`;
}

function shadeHex(hex: string, mul: number, add = 0): string {
  const [r, g, b] = parseHexRgb(hex);
  return toHexRgb(r * mul + add, g * mul + add, b * mul + add);
}

function blendHex(a: string, b: string, t: number): string {
  const [r0, g0, b0] = parseHexRgb(a);
  const [r1, g1, b1] = parseHexRgb(b);
  const k = Math.max(0, Math.min(1, t));
  return toHexRgb(r0 + (r1 - r0) * k, g0 + (g1 - g0) * k, b0 + (b1 - b0) * k);
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
}

function boundedRect(
  ctx: Canvas2DLike,
  x: number,
  y: number,
  w: number,
  h: number,
  size: number
): void {
  const x0 = clamp(x, 0, size);
  const y0 = clamp(y, 0, size);
  const x1 = clamp(x + w, 0, size);
  const y1 = clamp(y + h, 0, size);
  if (x1 > x0 && y1 > y0) {
    ctx.fillRect(x0, y0, x1 - x0, y1 - y0);
  }
}

/**
 * Pure deterministic procedural pattern drawer.
 * All drawing stays strictly inside [0, size] x [0, size] using only fillRect/arc/lineTo/stroke/fill.
 */
export function drawPattern(ctx: Canvas2DLike, spec: PatternSpec, size: number): void {
  const s = Math.max(8, Math.round(size));
  const seed = spec.seed ?? 13;
  const c1 = spec.color;
  const c2 = spec.color2 ?? shadeHex(c1, 0.78);
  const dark = shadeHex(c1, 0.56);
  const light = blendHex(c1, '#ffffff', 0.22);

  ctx.fillStyle = c1;
  ctx.fillRect(0, 0, s, s);

  switch (spec.pattern) {
    case 'none':
      return;

    case 'checker': {
      const cells = 4;
      const cell = s / cells;
      ctx.fillStyle = c2;
      for (let r = 0; r < cells; r += 1) {
        for (let c = 0; c < cells; c += 1) {
          if ((r + c) % 2 === 1) {
            boundedRect(ctx, c * cell, r * cell, cell, cell, s);
          }
        }
      }
      return;
    }

    case 'stripes': {
      const bands = 6;
      const bw = s / bands;
      ctx.fillStyle = c2;
      for (let i = 0; i < bands; i += 2) {
        boundedRect(ctx, i * bw, 0, bw, s, s);
      }
      ctx.fillStyle = light;
      for (let i = 0; i < bands; i += 2) {
        boundedRect(ctx, i * bw, 0, Math.max(1, bw * 0.14), s, s);
      }
      return;
    }

    case 'bricks': {
      const rows = 6;
      const cols = 3;
      const rh = s / rows;
      const cw = s / cols;
      const mortar = Math.max(2, Math.round(s * 0.025));
      ctx.fillStyle = spec.color2 ?? shadeHex(c1, 0.45);
      ctx.fillRect(0, 0, s, s);

      for (let r = 0; r < rows; r += 1) {
        const shift = (r % 2) * (cw * 0.5);
        for (let c = -1; c <= cols; c += 1) {
          const x = c * cw + shift + mortar * 0.5;
          const y = r * rh + mortar * 0.5;
          const w = cw - mortar;
          const h = rh - mortar;
          if (x + w <= 0 || x >= s) continue;
          const tone = 0.88 + worldRand(seed, r * 17 + c + 4, 1) * 0.24;
          ctx.fillStyle = shadeHex(c1, tone);
          boundedRect(ctx, x, y, w, h, s);
          ctx.fillStyle = light;
          boundedRect(ctx, x, y, w, Math.max(1, mortar * 0.6), s);
        }
      }
      return;
    }

    case 'tiles': {
      const grid = 4;
      const step = s / grid;
      const grout = Math.max(2, Math.round(s * 0.025));
      ctx.fillStyle = dark;
      ctx.fillRect(0, 0, s, s);

      for (let r = 0; r < grid; r += 1) {
        for (let c = 0; c < grid; c += 1) {
          const t = worldRand(seed, r * 19 + c, 2);
          ctx.fillStyle = blendHex(c1, c2, t * 0.55);
          const x = c * step + grout * 0.5;
          const y = r * step + grout * 0.5;
          const tw = step - grout;
          const th = step - grout;
          boundedRect(ctx, x, y, tw, th, s);
          ctx.fillStyle = light;
          boundedRect(ctx, x, y, tw, Math.max(1, grout * 0.65), s);
        }
      }
      return;
    }

    case 'grass': {
      const tufts = 48;
      for (let i = 0; i < tufts; i += 1) {
        const bx = clamp(worldRand(seed, i, 1) * (s - 8) + 4, 4, s - 4);
        const by = clamp(worldRand(seed, i, 2) * (s - 12) + 8, 8, s - 4);
        const h = clamp(s * (0.04 + worldRand(seed, i, 3) * 0.05), 3, by - 1);
        const lean = (worldRand(seed, i, 4) - 0.5) * h * 0.9;
        ctx.strokeStyle = worldRand(seed, i, 5) > 0.45 ? c2 : light;
        ctx.lineWidth = Math.max(1, s * 0.01);
        ctx.beginPath();
        ctx.moveTo(bx, by);
        ctx.lineTo(clamp(bx + lean, 1, s - 1), clamp(by - h, 1, s - 1));
        ctx.stroke();
      }
      return;
    }

    case 'sand': {
      const bands = 5;
      for (let i = 0; i < bands; i += 1) {
        const yBase = ((i + 0.5) / bands) * s;
        ctx.strokeStyle = i % 2 === 0 ? c2 : light;
        ctx.lineWidth = Math.max(1.5, s * 0.016);
        ctx.beginPath();
        const segs = 12;
        for (let k = 0; k <= segs; k += 1) {
          const x = (k / segs) * s;
          const y = clamp(yBase + Math.sin((k / segs) * Math.PI * 2 + i * 1.1) * (s * 0.03), 1, s - 1);
          if (k === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        }
        ctx.stroke();
      }
      for (let i = 0; i < 36; i += 1) {
        const r = clamp(s * (0.005 + worldRand(seed, i, 10) * 0.008), 1, s * 0.02);
        const cx = clamp(worldRand(seed, i, 11) * (s - r * 2) + r, r, s - r);
        const cy = clamp(worldRand(seed, i, 12) * (s - r * 2) + r, r, s - r);
        ctx.fillStyle = i % 3 === 0 ? dark : c2;
        ctx.beginPath();
        ctx.arc(cx, cy, r, 0, Math.PI * 2);
        ctx.fill();
      }
      return;
    }

    case 'noise': {
      const cells = 12;
      const cell = s / cells;
      for (let r = 0; r < cells; r += 1) {
        for (let c = 0; c < cells; c += 1) {
          const t = worldRand(seed, r * 31 + c, 7);
          ctx.fillStyle = blendHex(c1, c2, t * 0.7);
          boundedRect(ctx, c * cell, r * cell, cell, cell, s);
        }
      }
      return;
    }

    case 'planks': {
      const planks = 5;
      const pw = s / planks;
      const seam = Math.max(2, Math.round(s * 0.02));
      for (let i = 0; i < planks; i += 1) {
        const tone = 0.92 + worldRand(seed, i, 1) * 0.16;
        ctx.fillStyle = shadeHex(c1, tone);
        boundedRect(ctx, 0, i * pw, s, pw - seam, s);
        ctx.fillStyle = dark;
        boundedRect(ctx, 0, (i + 1) * pw - seam, s, seam, s);
      }
      return;
    }

    case 'stone': {
      const cracks = 8;
      ctx.fillStyle = c2;
      for (let i = 0; i < 4; i += 1) {
        boundedRect(ctx, 0, (i * 0.25 + 0.05) * s, s, s * 0.08, s);
      }
      ctx.strokeStyle = dark;
      ctx.lineWidth = Math.max(1.5, s * 0.015);
      for (let i = 0; i < cracks; i += 1) {
        const x0 = clamp(worldRand(seed, i, 1) * s, 2, s - 2);
        const y0 = clamp(worldRand(seed, i, 2) * (s * 0.5), 2, s - 10);
        const x1 = clamp(x0 + (worldRand(seed, i, 3) - 0.5) * s * 0.25, 2, s - 2);
        const y1 = clamp(y0 + s * (0.2 + worldRand(seed, i, 4) * 0.25), 2, s - 2);
        ctx.beginPath();
        ctx.moveTo(x0, y0);
        ctx.lineTo(x1, y1);
        ctx.stroke();
      }
      return;
    }

    case 'metal': {
      const sheen = blendHex(c1, '#ffffff', 0.16);
      ctx.fillStyle = sheen;
      boundedRect(ctx, 0, s * 0.12, s, s * 0.14, s);
      boundedRect(ctx, 0, s * 0.62, s, s * 0.08, s);
      ctx.strokeStyle = dark;
      ctx.lineWidth = Math.max(1, s * 0.012);
      ctx.beginPath();
      ctx.moveTo(0, s * 0.5);
      ctx.lineTo(s, s * 0.5);
      ctx.stroke();
      return;
    }
  }
}
