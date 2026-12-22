import { projectToScreen } from '../fx/project';
import { fxRand } from '../fx/rand';
import {
  INSERT_IN_FRAMES,
  INSERT_OUT_FRAMES,
  type InsertEvent,
  type InsertPos,
  type InsertTone,
  type InsertView,
} from './types';

const FONT_STACK = 'Montserrat, "Noto Sans Bengali", "Noto Sans", Arial, sans-serif';

const TONE_COLORS: Record<InsertTone, { bg: string; fg: string; border: string; accent: string }> = {
  info: { bg: '#1E2A3D', fg: '#FFFFFF', border: '#60A5FA', accent: '#3B82F6' },
  warn: { bg: '#3B1E1E', fg: '#FFF6ED', border: '#F59E0B', accent: '#EF4444' },
  good: { bg: '#183329', fg: '#F0FDF4', border: '#34D399', accent: '#10B981' },
};

function makeFont(size: number, weight = 800): string {
  return `${weight} ${Math.max(10, Math.round(size))}px ${FONT_STACK}`;
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, v));
}

function easeOutCubic(t: number): number {
  const u = clamp(t, 0, 1);
  return 1 - Math.pow(1 - u, 3);
}

function easeBackOut(t: number): number {
  const u = clamp(t, 0, 1);
  const c1 = 1.70158;
  const c3 = c1 + 1;
  return 1 + c3 * Math.pow(u - 1, 3) + c1 * Math.pow(u - 1, 2);
}

/** Deterministic envelope: pop-in 6f (scale 0.85 -> 1 with back ease), hold, pop-out 4f. */
function envelope(F: number, f0: number, f1: number): { alpha: number; scale: number } | null {
  if (F < f0 || F > f1 + INSERT_OUT_FRAMES) return null;
  if (F < f0 + INSERT_IN_FRAMES) {
    const u = (F - f0) / Math.max(1, INSERT_IN_FRAMES);
    const e = easeBackOut(u);
    return {
      alpha: clamp(u * 1.4, 0, 1),
      scale: 0.85 + 0.15 * e,
    };
  }
  if (F > f1) {
    const u = (F - f1) / Math.max(1, INSERT_OUT_FRAMES);
    return {
      alpha: clamp(1 - u, 0, 1),
      scale: 1 - 0.15 * u,
    };
  }
  return { alpha: 1, scale: 1 };
}

/** Safe vertical center keeping subtitle zone (y ≈ 0.7 * h) completely free. */
function posToY(pos: InsertPos | undefined, h: number, fallback: InsertPos): number {
  const p = pos ?? fallback;
  if (p === 'top') return h * 0.15;
  if (p === 'bottom') return h * 0.54;
  return h * 0.36;
}

function roundRectPath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
): void {
  const rad = Math.min(r, w * 0.5, h * 0.5);
  ctx.beginPath();
  if (typeof ctx.roundRect === 'function') {
    ctx.roundRect(x, y, w, h, rad);
    return;
  }
  ctx.moveTo(x + rad, y);
  ctx.lineTo(x + w - rad, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + rad);
  ctx.lineTo(x + w, y + h - rad);
  ctx.quadraticCurveTo(x + w, y + h, x + w - rad, y + h);
  ctx.lineTo(x + rad, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - rad);
  ctx.lineTo(x, y + rad);
  ctx.quadraticCurveTo(x, y, x + rad, y);
  ctx.closePath();
}

function measureWidth(ctx: CanvasRenderingContext2D, text: string, fallbackSize: number): number {
  const m = ctx.measureText(text);
  return Number.isFinite(m?.width) ? m.width : text.length * fallbackSize * 0.55;
}

function fitText(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number,
  startSize: number,
  minSize = 11
): number {
  let size = startSize;
  ctx.font = makeFont(size);
  let w = measureWidth(ctx, text, size);
  if (w > maxWidth && size > minSize) {
    size = Math.max(minSize, Math.floor((size * maxWidth) / Math.max(1, w)));
    ctx.font = makeFont(size);
    w = measureWidth(ctx, text, size);
    while (w > maxWidth && size > minSize) {
      size -= 1;
      ctx.font = makeFont(size);
      w = measureWidth(ctx, text, size);
    }
  }
  return size;
}

function formatNum(v: number): string {
  if (Math.abs(v) >= 100 || Number.isInteger(Math.round(v * 10) / 10)) {
    return Math.round(v).toLocaleString('en-US');
  }
  return (Math.round(v * 10) / 10).toString();
}

/** Pure numeric evaluator for `counter` / `bar` inserts (monotone ease-out from->to). */
export function counterValueAt(ev: InsertEvent, F: number): number {
  const from = ev.value?.from ?? 0;
  const to = ev.value?.to ?? 0;
  if (F <= ev.f0) return from;
  if (F >= ev.f1) return to;
  const span = Math.max(1, ev.f1 - ev.f0);
  const u = (F - ev.f0) / span;
  return from + (to - from) * easeOutCubic(u);
}

function drawLabel(ctx: CanvasRenderingContext2D, ev: InsertEvent, view: InsertView): void {
  const text = (ev.text ?? '').trim();
  if (!text) return;
  const { width: w, height: h, cam } = view;
  const tone = TONE_COLORS[ev.tone ?? 'info'];
  const proj = ev.anchor
    ? projectToScreen(cam, ev.anchor, w, h)
    : { x: w * 0.5, y: h * 0.42, scale: 1, visible: true };
  const margin = w * 0.06;
  const tx = clamp(proj.x, margin + 20, w - margin - 20);
  const ty = clamp(proj.y, margin + 20, h * 0.62);

  const fontSize = fitText(ctx, text, w * 0.68, Math.round(w * 0.056), 11);
  const tw = measureWidth(ctx, text, fontSize);
  const padX = Math.max(10, fontSize * 0.65);
  const padY = Math.max(6, fontSize * 0.42);
  const bw = Math.min(w - margin * 2, tw + padX * 2);
  const bh = fontSize + padY * 2;

  const boxX = clamp(tx - bw * 0.5, margin, w - margin - bw);
  const boxY = clamp(ty - bh - Math.max(20, h * 0.05), margin, h * 0.58 - bh);

  // Connector arrow
  const startX = clamp(tx, boxX + 12, boxX + bw - 12);
  const startY = boxY + bh;
  ctx.strokeStyle = tone.border;
  ctx.lineWidth = Math.max(2.5, w * 0.008);
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(startX, startY);
  ctx.lineTo(tx, ty);
  ctx.stroke();

  // Arrow head
  const ang = Math.atan2(ty - startY, tx - startX);
  const ah = Math.max(7, w * 0.022);
  ctx.fillStyle = tone.border;
  ctx.beginPath();
  ctx.moveTo(tx, ty);
  ctx.lineTo(tx - ah * Math.cos(ang - 0.55), ty - ah * Math.sin(ang - 0.55));
  ctx.lineTo(tx - ah * Math.cos(ang + 0.55), ty - ah * Math.sin(ang + 0.55));
  ctx.closePath();
  ctx.fill();

  // Rounded pill
  roundRectPath(ctx, boxX, boxY, bw, bh, bh * 0.35);
  ctx.fillStyle = tone.bg;
  ctx.fill();
  ctx.lineWidth = Math.max(2, w * 0.007);
  ctx.strokeStyle = tone.border;
  ctx.stroke();

  ctx.font = makeFont(fontSize);
  ctx.fillStyle = tone.fg;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, boxX + bw * 0.5, boxY + bh * 0.5);
}

function drawArrow(ctx: CanvasRenderingContext2D, ev: InsertEvent, F: number, view: InsertView): void {
  const { width: w, height: h, cam } = view;
  const tone = TONE_COLORS[ev.tone ?? 'warn'];
  const proj = ev.anchor
    ? projectToScreen(cam, ev.anchor, w, h)
    : { x: w * 0.5, y: h * 0.42, scale: 1, visible: true };
  const margin = w * 0.08;
  const tx = clamp(proj.x, margin, w - margin);
  const ty = clamp(proj.y, margin, h * 0.62);
  const pulse = 1 + 0.14 * Math.sin((F - ev.f0) * 0.35);
  const ringR = Math.max(12, w * 0.06) * pulse;

  // Pulsing ring
  ctx.strokeStyle = tone.accent;
  ctx.lineWidth = Math.max(3, w * 0.011);
  ctx.beginPath();
  ctx.arc(tx, ty, ringR, 0, Math.PI * 2);
  ctx.stroke();

  // Bold arrow pointing down-right toward ring
  const side = tx > w * 0.55 ? -1 : 1;
  const ax0 = clamp(tx + side * w * 0.16, margin, w - margin);
  const ay0 = clamp(ty - h * 0.11, margin, h * 0.58);
  const bob = Math.sin((F - ev.f0) * 0.38) * h * 0.012;
  const ax1 = tx + side * ringR * 0.9;
  const ay1 = ty - ringR * 0.7 + bob;

  ctx.strokeStyle = '#111827';
  ctx.lineWidth = Math.max(6, w * 0.022);
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(ax0, ay0 + bob);
  ctx.lineTo(ax1, ay1);
  ctx.stroke();

  ctx.strokeStyle = '#FACC15';
  ctx.lineWidth = Math.max(3.5, w * 0.013);
  ctx.beginPath();
  ctx.moveTo(ax0, ay0 + bob);
  ctx.lineTo(ax1, ay1);
  ctx.stroke();

  const ang = Math.atan2(ay1 - (ay0 + bob), ax1 - ax0);
  const ah = Math.max(11, w * 0.042);
  ctx.fillStyle = '#FACC15';
  ctx.strokeStyle = '#111827';
  ctx.lineWidth = Math.max(2, w * 0.006);
  ctx.beginPath();
  ctx.moveTo(ax1 + Math.cos(ang) * 4, ay1 + Math.sin(ang) * 4);
  ctx.lineTo(ax1 - ah * Math.cos(ang - 0.55), ay1 - ah * Math.sin(ang - 0.55));
  ctx.lineTo(ax1 - ah * Math.cos(ang + 0.55), ay1 - ah * Math.sin(ang + 0.55));
  ctx.closePath();
  ctx.fill();
  ctx.stroke();
}

function drawCounter(ctx: CanvasRenderingContext2D, ev: InsertEvent, F: number, view: InsertView): void {
  const { width: w, height: h } = view;
  const tone = TONE_COLORS[ev.tone ?? 'good'];
  const val = counterValueAt(ev, F);
  const label = `${ev.value?.prefix ?? ''}${formatNum(val)}${ev.value?.suffix ?? ''}`;
  const sub = (ev.text ?? '').trim();
  const cy = posToY(ev.pos, h, 'top');

  const numSize = fitText(ctx, label, w * 0.72, Math.round(w * 0.13), 18);
  const numW = measureWidth(ctx, label, numSize);
  const subSize = sub ? fitText(ctx, sub, w * 0.72, Math.round(w * 0.046), 11) : 0;
  const subW = sub ? measureWidth(ctx, sub, subSize) : 0;

  const bw = Math.min(w * 0.86, Math.max(numW, subW) + w * 0.1);
  const bh = numSize + (sub ? subSize + 14 : 0) + w * 0.065;
  const bx = (w - bw) * 0.5;
  const by = clamp(cy - bh * 0.5, h * 0.04, h * 0.58 - bh);

  roundRectPath(ctx, bx, by, bw, bh, Math.min(18, bh * 0.25));
  ctx.fillStyle = 'rgba(15, 23, 42, 0.86)';
  ctx.fill();
  ctx.lineWidth = Math.max(2.5, w * 0.008);
  ctx.strokeStyle = tone.border;
  ctx.stroke();

  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = makeFont(numSize);
  ctx.fillStyle = tone.fg;
  ctx.fillText(label, w * 0.5, by + w * 0.032 + numSize * 0.5);

  if (sub) {
    ctx.font = makeFont(subSize, 700);
    ctx.fillStyle = tone.border;
    ctx.fillText(sub, w * 0.5, by + bh - w * 0.025 - subSize * 0.5);
  }
}

function drawBar(ctx: CanvasRenderingContext2D, ev: InsertEvent, F: number, view: InsertView): void {
  const { width: w, height: h } = view;
  const tone = TONE_COLORS[ev.tone ?? 'info'];
  const pct = clamp(counterValueAt(ev, F), 0, 100);
  const cy = posToY(ev.pos, h, 'top');
  const bw = w * 0.78;
  const bh = Math.max(20, Math.round(h * 0.042));
  const sub = (ev.text ?? '').trim();
  const subSize = sub ? fitText(ctx, sub, bw, Math.round(w * 0.046), 11) : 0;
  const totalH = bh + (sub ? subSize + 10 : 0);
  const bx = (w - bw) * 0.5;
  const by = clamp(cy - totalH * 0.5, h * 0.04, h * 0.58 - totalH);

  if (sub) {
    ctx.font = makeFont(subSize, 800);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    ctx.lineWidth = Math.max(2.5, subSize * 0.22);
    ctx.strokeStyle = '#0F172A';
    ctx.strokeText(sub, w * 0.5, by);
    ctx.fillStyle = '#FFFFFF';
    ctx.fillText(sub, w * 0.5, by);
  }

  const barY = by + (sub ? subSize + 10 : 0);
  roundRectPath(ctx, bx, barY, bw, bh, bh * 0.45);
  ctx.fillStyle = 'rgba(15, 23, 42, 0.88)';
  ctx.fill();
  ctx.lineWidth = Math.max(2.5, w * 0.008);
  ctx.strokeStyle = '#E2E8F0';
  ctx.stroke();

  const pad = 4;
  const fillW = Math.max(0, (bw - pad * 2) * (pct / 100));
  if (fillW > 2) {
    roundRectPath(ctx, bx + pad, barY + pad, fillW, Math.max(4, bh - pad * 2), (bh - pad * 2) * 0.4);
    ctx.fillStyle = tone.accent;
    ctx.fill();
  }

  const pctLabel = `${Math.round(pct)}%`;
  const pf = Math.max(10, Math.round(bh * 0.56));
  ctx.font = makeFont(pf);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = '#FFFFFF';
  ctx.fillText(pctLabel, w * 0.5, barY + bh * 0.5);
}

function drawBoard(ctx: CanvasRenderingContext2D, ev: InsertEvent, view: InsertView): void {
  const { width: w, height: h } = view;
  const title = (ev.text ?? '').trim();
  const lines = (ev.lines ?? []).slice(0, 3);
  const bw = w * 0.84;
  const padX = Math.round(w * 0.06);
  const padY = Math.round(h * 0.024);

  const titleSize = fitText(ctx, title || ' ', bw - padX * 2, Math.round(w * 0.062), 12);
  const lineSizes = lines.map((l) => fitText(ctx, l, bw - padX * 2, Math.round(w * 0.044), 11));
  const gap = Math.round(h * 0.012);
  const bh =
    padY * 2 +
    titleSize +
    (lines.length > 0 ? gap * 1.4 + lines.reduce((a, _, i) => a + lineSizes[i] + gap * 0.7, 0) : 0);

  const cy = posToY(ev.pos, h, 'center');
  const safeY = clamp(cy, h * 0.06 + bh * 0.5, h * 0.58 - bh * 0.5);

  ctx.save();
  ctx.translate(w * 0.5, safeY);
  ctx.rotate(-0.025 + fxRand(ev.seed, 1) * 0.05);

  // Wooden frame
  roundRectPath(ctx, -bw * 0.5 - 5, -bh * 0.5 - 5, bw + 10, bh + 10, 14);
  ctx.fillStyle = '#8B5E34';
  ctx.fill();
  ctx.lineWidth = 2.5;
  ctx.strokeStyle = '#3B2314';
  ctx.stroke();

  // Slate chalkboard face
  roundRectPath(ctx, -bw * 0.5, -bh * 0.5, bw, bh, 10);
  ctx.fillStyle = '#1E3A34';
  ctx.fill();

  // Seeded chalk dust dashes (no image assets)
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.08)';
  ctx.lineWidth = 2;
  for (let i = 0; i < 6; i++) {
    const sx = (fxRand(ev.seed, i, 2) - 0.5) * bw * 0.75;
    const sy = (fxRand(ev.seed, i, 3) - 0.5) * bh * 0.75;
    ctx.beginPath();
    ctx.moveTo(sx, sy);
    ctx.lineTo(sx + 16 + fxRand(ev.seed, i, 4) * 24, sy + (fxRand(ev.seed, i, 5) - 0.5) * 4);
    ctx.stroke();
  }

  let curY = -bh * 0.5 + padY;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'top';
  ctx.font = makeFont(titleSize);
  ctx.fillStyle = '#FEF08A';
  ctx.fillText(title, 0, curY);
  curY += titleSize + gap * 1.1;

  if (lines.length > 0) {
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.25)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(-bw * 0.38, curY - gap * 0.3);
    ctx.lineTo(bw * 0.38, curY - gap * 0.3);
    ctx.stroke();

    for (let i = 0; i < lines.length; i++) {
      ctx.font = makeFont(lineSizes[i], 700);
      ctx.fillStyle = '#F8FAFC';
      ctx.fillText(lines[i], 0, curY);
      curY += lineSizes[i] + gap * 0.7;
    }
  }
  ctx.restore();
}

function drawFlow(ctx: CanvasRenderingContext2D, ev: InsertEvent, F: number, view: InsertView): void {
  const nodes = (ev.nodes ?? []).slice(0, 4);
  if (nodes.length < 2) return;
  const { width: w, height: h } = view;
  const tone = TONE_COLORS[ev.tone ?? 'info'];
  const span = Math.max(1, ev.f1 - ev.f0);
  const progress = clamp((F - ev.f0) / Math.max(1, span * 0.65), 0, 1);
  const revealed = Math.max(1, Math.min(nodes.length, Math.ceil(progress * nodes.length + 0.001)));

  const cy = posToY(ev.pos, h, 'center');
  const maxTotalW = w * 0.88;
  const gap = Math.max(10, Math.round(w * 0.045));
  const boxW = Math.floor((maxTotalW - gap * (nodes.length - 1)) / nodes.length);
  const boxH = Math.max(40, Math.round(h * 0.08));
  const startX = (w - (boxW * nodes.length + gap * (nodes.length - 1))) * 0.5;
  const boxY = clamp(cy - boxH * 0.5, h * 0.06, h * 0.58 - boxH);

  for (let i = 0; i < revealed; i++) {
    const x = startX + i * (boxW + gap);
    roundRectPath(ctx, x, boxY, boxW, boxH, 10);
    ctx.fillStyle = i === revealed - 1 ? tone.accent : tone.bg;
    ctx.fill();
    ctx.lineWidth = Math.max(2, w * 0.006);
    ctx.strokeStyle = tone.border;
    ctx.stroke();

    const fs = fitText(ctx, nodes[i], boxW - 10, Math.round(w * 0.04), 10);
    ctx.font = makeFont(fs);
    ctx.fillStyle = '#FFFFFF';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(nodes[i], x + boxW * 0.5, boxY + boxH * 0.5);

    if (i < revealed - 1) {
      const ax0 = x + boxW + 2;
      const ax1 = x + boxW + gap - 2;
      const ay = boxY + boxH * 0.5;
      ctx.strokeStyle = '#FFFFFF';
      ctx.lineWidth = Math.max(2.5, w * 0.007);
      ctx.beginPath();
      ctx.moveTo(ax0, ay);
      ctx.lineTo(ax1, ay);
      ctx.stroke();
      ctx.fillStyle = '#FFFFFF';
      ctx.beginPath();
      ctx.moveTo(ax1 + 2, ay);
      ctx.lineTo(ax1 - 6, ay - 5);
      ctx.lineTo(ax1 - 6, ay + 5);
      ctx.closePath();
      ctx.fill();
    }
  }
}

function drawStamp(ctx: CanvasRenderingContext2D, ev: InsertEvent, F: number, view: InsertView): void {
  const text = (ev.text ?? '').trim();
  if (!text) return;
  const { width: w, height: h } = view;
  const tone = TONE_COLORS[ev.tone ?? 'warn'];
  const cy = posToY(ev.pos, h, 'center');
  const shakeAge = F - ev.f0;
  const shakeAmp = shakeAge >= 0 && shakeAge < 3 ? (3 - shakeAge) * w * 0.012 : 0;
  const sx = shakeAmp * (fxRand(ev.seed, Math.floor(F), 1) - 0.5) * 2;
  const sy = shakeAmp * (fxRand(ev.seed, Math.floor(F), 2) - 0.5) * 2;

  const fontSize = fitText(ctx, text, w * 0.72, Math.round(w * 0.14), 20);
  const tw = measureWidth(ctx, text, fontSize);
  const bw = Math.min(w * 0.86, tw + w * 0.1);
  const bh = fontSize + w * 0.06;

  ctx.save();
  ctx.translate(w * 0.5 + sx, clamp(cy, bh * 0.7, h * 0.58 - bh * 0.5) + sy);
  ctx.rotate(-0.14 + fxRand(ev.seed, 7) * 0.08);

  roundRectPath(ctx, -bw * 0.5, -bh * 0.5, bw, bh, 12);
  ctx.fillStyle = tone.accent;
  ctx.fill();
  ctx.lineWidth = Math.max(4, w * 0.014);
  ctx.strokeStyle = '#111827';
  ctx.stroke();

  ctx.font = makeFont(fontSize);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.lineWidth = Math.max(3, fontSize * 0.14);
  ctx.strokeStyle = '#111827';
  ctx.strokeText(text, 0, 0);
  ctx.fillStyle = '#FFFFFF';
  ctx.fillText(text, 0, 0);
  ctx.restore();
}

function drawSign(ctx: CanvasRenderingContext2D, ev: InsertEvent, F: number, view: InsertView): void {
  const text = (ev.text ?? '').trim();
  if (!text) return;
  const { width: w, height: h } = view;
  const dropU = clamp((F - ev.f0) / 10, 0, 1);
  const bounce = easeBackOut(dropU);
  const targetY = posToY(ev.pos, h, 'top') + h * 0.04;
  const fontSize = fitText(ctx, text, w * 0.72, Math.round(w * 0.068), 12);
  const tw = measureWidth(ctx, text, fontSize);
  const bw = Math.min(w * 0.84, tw + w * 0.1);
  const bh = fontSize + w * 0.075;
  const cy = clamp(-bh * 0.5 + (targetY + bh * 0.5) * bounce, h * 0.04 + bh * 0.5, h * 0.56 - bh * 0.5);

  // Hanging ropes
  ctx.strokeStyle = '#5C3A21';
  ctx.lineWidth = Math.max(2.5, w * 0.008);
  for (const side of [-0.34, 0.34]) {
    ctx.beginPath();
    ctx.moveTo(w * 0.5 + bw * side, 0);
    ctx.lineTo(w * 0.5 + bw * side, cy - bh * 0.45);
    ctx.stroke();
  }

  // Wooden plaque
  const bx = (w - bw) * 0.5;
  const by = cy - bh * 0.5;
  roundRectPath(ctx, bx, by, bw, bh, 12);
  ctx.fillStyle = '#C9965B';
  ctx.fill();
  ctx.lineWidth = Math.max(3, w * 0.01);
  ctx.strokeStyle = '#5C3A21';
  ctx.stroke();

  // Plank grain lines
  ctx.strokeStyle = 'rgba(92, 58, 33, 0.25)';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(bx + 10, by + bh * 0.33);
  ctx.lineTo(bx + bw - 10, by + bh * 0.33);
  ctx.moveTo(bx + 10, by + bh * 0.67);
  ctx.lineTo(bx + bw - 10, by + bh * 0.67);
  ctx.stroke();

  ctx.font = makeFont(fontSize);
  ctx.fillStyle = '#2B1810';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, w * 0.5, cy);
}

/**
 * Pure deterministic 2D explainer insert renderer.
 * Draws after `drawFx` and before `drawSubtitle`, keeping the subtitle zone free.
 * Uses no `shadowBlur`, no `getImageData`, and no randomness outside seeded `fxRand`.
 */
export function drawInserts(
  ctx: CanvasRenderingContext2D,
  events: readonly InsertEvent[],
  F: number,
  view: InsertView
): void {
  if (!events || events.length === 0) return;
  const f = Number.isFinite(F) ? F : 0;

  for (const ev of events) {
    const env = envelope(f, ev.f0, ev.f1);
    if (!env) continue;

    ctx.save();
    ctx.globalAlpha = env.alpha;
    if (Math.abs(env.scale - 1) > 0.002 && ev.id !== 'label' && ev.id !== 'arrow') {
      const cx = view.width * 0.5;
      const cy = posToY(
        ev.pos,
        view.height,
        ev.id === 'counter' || ev.id === 'bar' || ev.id === 'sign' ? 'top' : 'center'
      );
      ctx.translate(cx, cy);
      ctx.scale(env.scale, env.scale);
      ctx.translate(-cx, -cy);
    }

    switch (ev.id) {
      case 'label':
        drawLabel(ctx, ev, view);
        break;
      case 'arrow':
        drawArrow(ctx, ev, f, view);
        break;
      case 'counter':
        drawCounter(ctx, ev, f, view);
        break;
      case 'bar':
        drawBar(ctx, ev, f, view);
        break;
      case 'board':
        drawBoard(ctx, ev, view);
        break;
      case 'flow':
        drawFlow(ctx, ev, f, view);
        break;
      case 'stamp':
        drawStamp(ctx, ev, f, view);
        break;
      case 'sign':
        drawSign(ctx, ev, f, view);
        break;
    }

    ctx.restore();
  }
}
