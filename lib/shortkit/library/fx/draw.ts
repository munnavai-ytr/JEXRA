import { projectToScreen } from './project';
import { fxRand } from './rand';
import { getFxDef, particleCountForFx } from './registry';
import type { FxEvent, FxId, FxTier, FxView } from './types';

function clamp(v: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, v));
}

function easeOut(t: number): number {
  const x = clamp(t, 0, 1);
  return 1 - Math.pow(1 - x, 3);
}

function smoothstep(t: number): number {
  const x = clamp(t, 0, 1);
  return x * x * (3 - 2 * x);
}

function gradeEnvelope(F: number, f0: number, f1: number): number {
  const dur = Math.max(1, f1 - f0);
  const fade = Math.min(6, dur * 0.35);
  if (F < f0 || F > f1) return 0;
  if (fade <= 0) return 1;
  const fin = smoothstep((F - f0) / fade);
  const fout = smoothstep((f1 - F) / fade);
  return Math.min(fin, fout);
}

function hexToRgba(hex: string, alpha: number): string {
  const a = clamp(alpha, 0, 1);
  const m = /^#?([0-9a-f]{6})$/i.exec(hex.trim());
  if (!m) return `rgba(255, 255, 255, ${a.toFixed(3)})`;
  const v = parseInt(m[1], 16);
  const r = (v >> 16) & 255;
  const g = (v >> 8) & 255;
  const b = v & 255;
  return `rgba(${r}, ${g}, ${b}, ${a.toFixed(3)})`;
}

function anchorPoint(ev: FxEvent, view: FxView): { x: number; y: number; scale: number; visible: boolean } {
  if (!ev.at) {
    return { x: view.width * 0.5, y: view.height * 0.5, scale: view.height / 4.2, visible: true };
  }
  const p = projectToScreen(view.cam, ev.at, view.width, view.height);
  if (!p.visible) {
    return { x: view.width * 0.5, y: view.height * 0.5, scale: view.height / 4.2, visible: false };
  }
  return {
    x: clamp(p.x, 0, view.width),
    y: clamp(p.y, 0, view.height),
    scale: clamp(p.scale, view.height * 0.08, view.height * 0.65),
    visible: true,
  };
}

function drawFlash(ctx: CanvasRenderingContext2D, ev: FxEvent, u: number, intensity: number, view: FxView) {
  const alpha = Math.pow(1 - u, 1.8) * 0.72 * intensity;
  if (alpha <= 0.005) return;
  ctx.save();
  ctx.fillStyle = hexToRgba(ev.color ?? '#fffdf5', alpha);
  ctx.fillRect(0, 0, view.width, view.height);
  ctx.restore();
}

function drawImpact(
  ctx: CanvasRenderingContext2D,
  ev: FxEvent,
  u: number,
  seed: number,
  intensity: number,
  view: FxView
) {
  const pt = anchorPoint(ev, view);
  if (!pt.visible) return;
  const k = view.width / 1080;
  const fade = Math.pow(1 - u, 1.3);
  const rays = 12;
  const innerR = (28 + 140 * easeOut(u)) * k * Math.sqrt(intensity);
  const outerR = (130 + 360 * easeOut(u)) * k * Math.sqrt(intensity);

  ctx.save();
  ctx.translate(pt.x, pt.y);
  ctx.strokeStyle = hexToRgba(ev.color ?? '#ffe066', 0.92 * fade * clamp(intensity, 0.2, 1.2));
  ctx.lineCap = 'round';
  for (let i = 0; i < rays; i += 1) {
    const ang = (i / rays) * Math.PI * 2 + (fxRand(seed, i, 1) - 0.5) * 0.25;
    const lenMul = 0.65 + fxRand(seed, i, 2) * 0.55;
    ctx.lineWidth = Math.max(1.5, (4 + fxRand(seed, i, 3) * 8) * k * fade);
    ctx.beginPath();
    ctx.moveTo(Math.cos(ang) * innerR, Math.sin(ang) * innerR);
    ctx.lineTo(Math.cos(ang) * outerR * lenMul, Math.sin(ang) * outerR * lenMul);
    ctx.stroke();
  }

  // Crisp inner white pop on early frames
  if (u < 0.45) {
    const coreA = (1 - u / 0.45) * 0.85 * clamp(intensity, 0.2, 1.1);
    const coreR = (90 + 110 * u) * k;
    const g = ctx.createRadialGradient(0, 0, 0, 0, 0, coreR);
    g.addColorStop(0, `rgba(255,255,245,${coreA.toFixed(3)})`);
    g.addColorStop(1, 'rgba(255,235,140,0)');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(0, 0, coreR, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();
}

function drawSpeedLines(
  ctx: CanvasRenderingContext2D,
  ev: FxEvent,
  F: number,
  u: number,
  seed: number,
  intensity: number,
  view: FxView
) {
  const k = view.width / 1080;
  const env = Math.min(smoothstep(u / 0.12), smoothstep((1 - u) / 0.16));
  if (env <= 0.01) return;
  const cx = view.width * 0.5;
  const cy = view.height * 0.48;
  const maxR = Math.hypot(cx, cy) * 1.05;
  const count = 34;
  const flicker = Math.floor(F * 0.5);

  ctx.save();
  ctx.translate(cx, cy);
  ctx.strokeStyle = hexToRgba(ev.color ?? '#ffffff', 0.46 * env * clamp(intensity, 0.2, 1.3));
  ctx.lineCap = 'butt';
  for (let i = 0; i < count; i += 1) {
    const ang = (i / count) * Math.PI * 2 + (fxRand(seed + flicker, i, 1) - 0.5) * 0.16;
    const r0 = maxR * (0.48 + fxRand(seed + flicker, i, 2) * 0.26);
    ctx.lineWidth = Math.max(1, (2 + fxRand(seed + flicker, i, 3) * 5.5) * k);
    ctx.beginPath();
    ctx.moveTo(Math.cos(ang) * r0, Math.sin(ang) * r0);
    ctx.lineTo(Math.cos(ang) * maxR, Math.sin(ang) * maxR);
    ctx.stroke();
  }
  ctx.restore();
}

function drawFocusVignette(
  ctx: CanvasRenderingContext2D,
  ev: FxEvent,
  u: number,
  intensity: number,
  view: FxView
) {
  const env = Math.min(smoothstep(u / 0.18), smoothstep((1 - u) / 0.18));
  if (env <= 0.01) return;
  const cx = view.width * 0.5;
  const cy = view.height * 0.48;
  const rx = view.width * 0.72;
  const ry = view.height * 0.62;
  const strength = clamp(0.68 * env * intensity, 0, 0.88);
  const col = ev.color ?? '#09090d';

  ctx.save();
  ctx.translate(cx, cy);
  ctx.scale(rx, ry);
  const g = ctx.createRadialGradient(0, 0, 0.26, 0, 0, 1.05);
  g.addColorStop(0, hexToRgba(col, 0));
  g.addColorStop(0.55, hexToRgba(col, strength * 0.22));
  g.addColorStop(1, hexToRgba(col, strength));
  ctx.fillStyle = g;
  ctx.fillRect(-2, -2, 4, 4);
  ctx.restore();
}

function drawGlow(
  ctx: CanvasRenderingContext2D,
  ev: FxEvent,
  u: number,
  intensity: number,
  view: FxView
) {
  const pt = anchorPoint(ev, view);
  if (!pt.visible) return;
  const env = Math.min(smoothstep(u / 0.2), smoothstep((1 - u) / 0.25));
  const r = clamp(pt.scale * 0.95 * (0.9 + 0.12 * Math.sin(u * Math.PI * 3)), view.width * 0.12, view.width * 0.65);
  const col = ev.color ?? '#ffd97d';

  ctx.save();
  ctx.globalCompositeOperation = 'lighter';
  const g = ctx.createRadialGradient(pt.x, pt.y, 0, pt.x, pt.y, r);
  g.addColorStop(0, hexToRgba(col, 0.52 * env * clamp(intensity, 0.2, 1.2)));
  g.addColorStop(0.45, hexToRgba(col, 0.2 * env * clamp(intensity, 0.2, 1.2)));
  g.addColorStop(1, hexToRgba(col, 0));
  ctx.fillStyle = g;
  ctx.beginPath();
  ctx.arc(pt.x, pt.y, r, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

function drawDust(
  ctx: CanvasRenderingContext2D,
  ev: FxEvent,
  u: number,
  seed: number,
  intensity: number,
  tier: FxTier,
  view: FxView
) {
  const pt = anchorPoint(ev, view);
  if (!pt.visible) return;
  const count = particleCountForFx('dust', tier);
  const k = view.width / 1080;
  const col = ev.color ?? '#d9c5a0';

  ctx.save();
  for (let i = 0; i < count; i += 1) {
    const startDelay = fxRand(seed, i, 1) * 0.22;
    const lu = clamp((u - startDelay) / (1 - startDelay), 0, 1);
    if (lu <= 0 || lu >= 1) continue;
    const dir = fxRand(seed, i, 2) < 0.5 ? -1 : 1;
    const speedX = (40 + fxRand(seed, i, 3) * 180) * k * dir;
    const speedY = (20 + fxRand(seed, i, 4) * 105) * k;
    const px = clamp(pt.x + speedX * easeOut(lu), 0, view.width);
    const py = clamp(pt.y - speedY * lu, 0, view.height);
    const r = (22 + fxRand(seed, i, 5) * 44) * k * (0.55 + lu * 0.9) * Math.sqrt(intensity);
    const a = (1 - lu) * 0.42 * clamp(intensity, 0.2, 1.3);
    ctx.fillStyle = hexToRgba(col, a);
    ctx.beginPath();
    ctx.arc(px, py, r, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();
}

function drawSparks(
  ctx: CanvasRenderingContext2D,
  ev: FxEvent,
  u: number,
  seed: number,
  intensity: number,
  tier: FxTier,
  view: FxView
) {
  const pt = anchorPoint(ev, view);
  if (!pt.visible) return;
  const count = particleCountForFx('sparks', tier);
  const k = view.width / 1080;
  const col = ev.color ?? '#ffb703';
  const gravity = 460 * k;

  ctx.save();
  ctx.globalCompositeOperation = 'lighter';
  ctx.lineCap = 'round';
  for (let i = 0; i < count; i += 1) {
    const delay = fxRand(seed, i, 1) * 0.14;
    const lu = clamp((u - delay) / (1 - delay), 0, 1);
    if (lu <= 0 || lu >= 1) continue;
    const ang = fxRand(seed, i, 2) * Math.PI * 2;
    const spd = (200 + fxRand(seed, i, 3) * 420) * k * Math.sqrt(intensity);
    const vx = Math.cos(ang) * spd;
    const vy = Math.sin(ang) * spd - 140 * k;
    const t0 = Math.max(0, lu - 0.09);
    const x1 = clamp(pt.x + vx * lu, 0, view.width);
    const y1 = clamp(pt.y + vy * lu + 0.5 * gravity * lu * lu, 0, view.height);
    const x0 = clamp(pt.x + vx * t0, 0, view.width);
    const y0 = clamp(pt.y + vy * t0 + 0.5 * gravity * t0 * t0, 0, view.height);
    const a = (1 - lu) * 0.95 * clamp(intensity, 0.2, 1.3);
    ctx.strokeStyle = i % 3 === 0 ? hexToRgba('#fff7d6', a) : hexToRgba(col, a);
    ctx.lineWidth = Math.max(1.5, (3 + fxRand(seed, i, 4) * 3.5) * k);
    ctx.beginPath();
    ctx.moveTo(x0, y0);
    ctx.lineTo(x1, y1);
    ctx.stroke();
  }
  ctx.restore();
}

function drawSplash(
  ctx: CanvasRenderingContext2D,
  ev: FxEvent,
  u: number,
  seed: number,
  intensity: number,
  tier: FxTier,
  view: FxView
) {
  const pt = anchorPoint(ev, view);
  if (!pt.visible) return;
  const count = particleCountForFx('splash', tier);
  const k = view.width / 1080;
  const col = ev.color ?? '#7fd8ff';
  const gravity = 820 * k;

  ctx.save();
  for (let i = 0; i < count; i += 1) {
    const spread = (fxRand(seed, i, 1) - 0.5) * 1.4;
    const ang = -Math.PI * 0.5 + spread;
    const spd = (240 + fxRand(seed, i, 2) * 340) * k * Math.sqrt(intensity);
    const vx = Math.cos(ang) * spd;
    const vy = Math.sin(ang) * spd;
    const px = clamp(pt.x + vx * u, 0, view.width);
    const py = clamp(pt.y + vy * u + 0.5 * gravity * u * u, 0, view.height);
    const r = Math.max(2, (6 + fxRand(seed, i, 3) * 10) * k * (1 - u * 0.35));
    const a = (1 - u * 0.9) * 0.8 * clamp(intensity, 0.2, 1.2);
    ctx.fillStyle = i % 4 === 0 ? hexToRgba('#eaf8ff', a) : hexToRgba(col, a);
    ctx.beginPath();
    ctx.arc(px, py, r, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();
}

function drawSmoke(
  ctx: CanvasRenderingContext2D,
  ev: FxEvent,
  u: number,
  seed: number,
  intensity: number,
  tier: FxTier,
  view: FxView
) {
  const pt = anchorPoint(ev, view);
  if (!pt.visible) return;
  const count = particleCountForFx('smoke', tier);
  const k = view.width / 1080;
  const col = ev.color ?? '#8d939e';

  ctx.save();
  for (let i = 0; i < count; i += 1) {
    const delay = fxRand(seed, i, 1) * 0.38;
    const lu = clamp((u - delay) / (1 - delay), 0, 1);
    if (lu <= 0 || lu >= 1) continue;
    const drift = (fxRand(seed, i, 2) - 0.5) * 160 * k + Math.sin(lu * 5 + i) * 18 * k;
    const rise = (90 + fxRand(seed, i, 3) * 260) * k;
    const px = clamp(pt.x + drift * lu, 0, view.width);
    const py = clamp(pt.y - rise * lu, 0, view.height);
    const r = (28 + fxRand(seed, i, 4) * 56) * k * (0.5 + lu * 1.15) * Math.sqrt(intensity);
    const a = smoothstep(lu / 0.18) * (1 - lu) * 0.44 * clamp(intensity, 0.2, 1.3);
    ctx.fillStyle = hexToRgba(col, a);
    ctx.beginPath();
    ctx.arc(px, py, r, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();
}

const CONFETTI_COLORS = ['#ff595e', '#ffca3a', '#8ac926', '#1982c4', '#ff9f1c', '#f72585'];

function drawConfetti(
  ctx: CanvasRenderingContext2D,
  ev: FxEvent,
  u: number,
  seed: number,
  intensity: number,
  tier: FxTier,
  view: FxView
) {
  const pt = anchorPoint(ev, view);
  if (!pt.visible) return;
  const count = particleCountForFx('confetti', tier);
  const k = view.width / 1080;

  ctx.save();
  for (let i = 0; i < count; i += 1) {
    const spreadX = (fxRand(seed, i, 1) - 0.5) * 620 * k;
    const lift = (180 + fxRand(seed, i, 2) * 320) * k;
    const fall = 680 * k;
    const flutter = Math.sin(u * (8 + fxRand(seed, i, 3) * 6) + i) * 26 * k;
    const px = clamp(pt.x + spreadX * easeOut(u) + flutter, 0, view.width);
    const py = clamp(pt.y - lift * u + 0.5 * fall * u * u, 0, view.height);
    const w = Math.max(3, (12 + fxRand(seed, i, 4) * 10) * k);
    const h = Math.max(2, w * 0.55);
    const rot = fxRand(seed, i, 5) * Math.PI * 2 + u * (6 + fxRand(seed, i, 6) * 8);
    const a = (u > 0.72 ? (1 - u) / 0.28 : 1) * 0.92 * clamp(intensity, 0.2, 1.2);
    const color = CONFETTI_COLORS[i % CONFETTI_COLORS.length];

    ctx.save();
    ctx.translate(px, py);
    ctx.rotate(rot);
    ctx.fillStyle = hexToRgba(color, a);
    ctx.fillRect(-w * 0.5, -h * 0.5, w, h);
    ctx.restore();
  }
  ctx.restore();
}

function drawExplosion(
  ctx: CanvasRenderingContext2D,
  ev: FxEvent,
  u: number,
  seed: number,
  intensity: number,
  tier: FxTier,
  view: FxView
) {
  const pt = anchorPoint(ev, view);
  if (!pt.visible) return;
  const k = view.width / 1080;

  // Brief overall punch flash
  if (u < 0.22) {
    const fa = (1 - u / 0.22) * 0.36 * clamp(intensity, 0.2, 1.2);
    ctx.save();
    ctx.fillStyle = `rgba(255, 232, 175, ${fa.toFixed(3)})`;
    ctx.fillRect(0, 0, view.width, view.height);
    ctx.restore();
  }

  // Shockwave ring
  ctx.save();
  const ringR = (30 + 360 * easeOut(u)) * k * Math.sqrt(intensity);
  const ringA = Math.pow(1 - u, 1.4) * 0.75 * clamp(intensity, 0.2, 1.2);
  ctx.strokeStyle = hexToRgba('#fff1b8', ringA);
  ctx.lineWidth = Math.max(2, (16 * (1 - u) + 2) * k);
  ctx.beginPath();
  ctx.arc(pt.x, pt.y, ringR, 0, Math.PI * 2);
  ctx.stroke();

  // Fire/smoke analytic puffs
  const count = particleCountForFx('explosion', tier);
  for (let i = 0; i < count; i += 1) {
    const ang = fxRand(seed, i, 1) * Math.PI * 2;
    const dist = (60 + fxRand(seed, i, 2) * 280) * k * easeOut(u) * Math.sqrt(intensity);
    const px = clamp(pt.x + Math.cos(ang) * dist, 0, view.width);
    const py = clamp(pt.y + Math.sin(ang) * dist - 60 * k * u, 0, view.height);
    const isSmoke = i % 3 === 0;
    const r = (isSmoke ? 44 : 32) * k * (0.5 + fxRand(seed, i, 3) * 0.7) * (0.6 + u * 0.7);
    const a = (1 - u) * (isSmoke ? 0.5 : 0.85) * clamp(intensity, 0.2, 1.2);
    const col = isSmoke
      ? '#4b4e57'
      : u < 0.35
        ? '#ffd166'
        : ev.color ?? '#ff7b00';
    ctx.fillStyle = hexToRgba(col, a);
    ctx.beginPath();
    ctx.arc(px, py, r, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();
}

function drawRain(
  ctx: CanvasRenderingContext2D,
  ev: FxEvent,
  F: number,
  u: number,
  seed: number,
  intensity: number,
  tier: FxTier,
  view: FxView
) {
  const count = particleCountForFx('rain', tier);
  const k = view.width / 1080;
  const env = Math.min(smoothstep(u / 0.12), smoothstep((1 - u) / 0.12));
  const col = ev.color ?? '#cbe4ff';
  const slantX = -0.18;

  ctx.save();
  ctx.strokeStyle = hexToRgba(col, 0.55 * env * clamp(intensity, 0.2, 1.3));
  ctx.lineCap = 'round';
  for (let i = 0; i < count; i += 1) {
    const xBase = fxRand(seed, i, 1) * (view.width * 1.25);
    const spd = 0.055 + fxRand(seed, i, 2) * 0.045;
    const phase = (fxRand(seed, i, 3) + F * spd) % 1;
    const len = (48 + fxRand(seed, i, 4) * 52) * k;
    const y1 = phase * (view.height + len) - len * 0.5;
    const x1 = xBase + slantX * y1;
    const x0 = x1 - slantX * len;
    const y0 = y1 - len;
    ctx.lineWidth = Math.max(1, (2 + fxRand(seed, i, 5) * 2) * k);
    ctx.beginPath();
    ctx.moveTo(x0, y0);
    ctx.lineTo(x1, y1);
    ctx.stroke();
  }
  ctx.restore();
}

function drawGrade(
  ctx: CanvasRenderingContext2D,
  id: FxId,
  ev: FxEvent,
  F: number,
  intensity: number,
  view: FxView
) {
  const env = gradeEnvelope(F, ev.f0, ev.f1);
  if (env <= 0.005) return;
  const pulse = id === 'gradeDanger' ? 0.85 + 0.15 * Math.sin(F * 0.35) : 1;
  const def = getFxDef(id);
  const col = ev.color ?? def.defaultColor ?? '#ff9e42';
  const baseAlpha = id === 'gradeNight' ? 0.34 : id === 'gradeDanger' ? 0.24 : 0.2;
  const alpha = clamp(baseAlpha * env * pulse * intensity, 0, 0.55);

  ctx.save();
  ctx.fillStyle = hexToRgba(col, alpha);
  ctx.fillRect(0, 0, view.width, view.height);

  if (id === 'gradeDanger') {
    const cx = view.width * 0.5;
    const cy = view.height * 0.5;
    const r = Math.hypot(cx, cy);
    const g = ctx.createRadialGradient(cx, cy, r * 0.35, cx, cy, r);
    g.addColorStop(0, 'rgba(180,0,20,0)');
    g.addColorStop(1, `rgba(180,0,20,${(alpha * 1.15).toFixed(3)})`);
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, view.width, view.height);
  }
  ctx.restore();
}

/**
 * Draws active FX events onto a 2D compositor canvas.
 * Pure function of (events, F, view): zero Math.random, zero Date/performance,
 * zero shadowBlur, zero getImageData. Draws at most 2 active events in full.
 */
export function drawFx(
  ctx: CanvasRenderingContext2D,
  events: readonly FxEvent[] | undefined,
  F: number,
  view: FxView
): number {
  if (!events || events.length === 0) return 0;
  if (!Number.isFinite(view.width) || !Number.isFinite(view.height) || view.width <= 0 || view.height <= 0) {
    return 0;
  }

  const active: FxEvent[] = [];
  for (const ev of events) {
    if (F >= ev.f0 && F <= ev.f1 && ev.f1 >= ev.f0) {
      active.push(ev);
      if (active.length === 2) break;
    }
  }
  if (active.length === 0) return 0;

  const tier: FxTier = view.tier ?? 'mid';
  for (const ev of active) {
    const dur = Math.max(1, ev.f1 - ev.f0);
    const u = clamp((F - ev.f0) / dur, 0, 1);
    const intensity = clamp(ev.intensity ?? 1, 0.2, 1.5);
    const seed = ev.seed ?? 1;

    switch (ev.id) {
      case 'flash':
        drawFlash(ctx, ev, u, intensity, view);
        break;
      case 'impact':
        drawImpact(ctx, ev, u, seed, intensity, view);
        break;
      case 'speedLines':
        drawSpeedLines(ctx, ev, F, u, seed, intensity, view);
        break;
      case 'focusVignette':
        drawFocusVignette(ctx, ev, u, intensity, view);
        break;
      case 'glow':
        drawGlow(ctx, ev, u, intensity, view);
        break;
      case 'dust':
        drawDust(ctx, ev, u, seed, intensity, tier, view);
        break;
      case 'sparks':
        drawSparks(ctx, ev, u, seed, intensity, tier, view);
        break;
      case 'splash':
        drawSplash(ctx, ev, u, seed, intensity, tier, view);
        break;
      case 'smoke':
        drawSmoke(ctx, ev, u, seed, intensity, tier, view);
        break;
      case 'confetti':
        drawConfetti(ctx, ev, u, seed, intensity, tier, view);
        break;
      case 'explosion':
        drawExplosion(ctx, ev, u, seed, intensity, tier, view);
        break;
      case 'rain':
        drawRain(ctx, ev, F, u, seed, intensity, tier, view);
        break;
      case 'gradeWarm':
      case 'gradeCold':
      case 'gradeDanger':
      case 'gradeNight':
        drawGrade(ctx, ev.id, ev, F, intensity, view);
        break;
    }
  }

  return active.length;
}
