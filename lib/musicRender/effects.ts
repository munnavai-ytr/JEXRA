import type { MusicLookGrade, MusicVideoLook } from '@/lib/music/types';
import { get2dContext } from './canvasUtil';

function clamp01(v: number): number {
  if (!Number.isFinite(v)) return 0;
  return Math.max(0, Math.min(1, v));
}

export function createSurfaceCanvas(
  w: number,
  h: number
): HTMLCanvasElement | OffscreenCanvas {
  if (typeof OffscreenCanvas !== 'undefined') {
    return new OffscreenCanvas(Math.max(1, Math.round(w)), Math.max(1, Math.round(h)));
  }
  const el = document.createElement('canvas');
  el.width = Math.max(1, Math.round(w));
  el.height = Math.max(1, Math.round(h));
  return el;
}

export interface FilmGrainResources {
  pattern: CanvasPattern | null;
  tileCanvas: HTMLCanvasElement | OffscreenCanvas;
}

/**
 * Pre-renders a 128x128 monochrome noise tile once per renderer lifecycle.
 * Drawing uses CanvasPattern or tiled drawImage with zero per-frame pixel allocation.
 */
export function createFilmGrainResources(
  ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D,
  size = 128
): FilmGrainResources {
  const tile = createSurfaceCanvas(size, size);
  const tCtx = get2dContext(tile);
  if (tCtx) {
    const img = tCtx.createImageData(size, size);
    const data = img.data;
    let seed = 0x9e3779b9;
    for (let i = 0; i < data.length; i += 4) {
      seed ^= seed << 13;
      seed ^= seed >>> 17;
      seed ^= seed << 5;
      const val = (seed >>> 0) & 0xff;
      data[i] = val;
      data[i + 1] = val;
      data[i + 2] = val;
      data[i + 3] = 255;
    }
    tCtx.putImageData(img, 0, 0);
  }
  const pattern = ctx.createPattern(tile, 'repeat');
  return { pattern, tileCanvas: tile };
}

export function drawFilmGrain(params: {
  ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;
  grainAmount: number;
  resources: FilmGrainResources;
  width: number;
  height: number;
  frameSeed: number;
}): void {
  const { ctx, grainAmount, resources, width, height, frameSeed } = params;
  const amount = clamp01(grainAmount);
  if (amount <= 0.02) return;

  ctx.save();
  ctx.globalCompositeOperation = 'overlay';
  ctx.globalAlpha = Math.min(0.14, amount * 0.14);

  const shiftX = -((Math.abs(Math.floor(frameSeed * 37)) * 19) % 64);
  const shiftY = -((Math.abs(Math.floor(frameSeed * 53)) * 23) % 64);

  if (resources.pattern) {
    ctx.translate(shiftX, shiftY);
    ctx.fillStyle = resources.pattern;
    ctx.fillRect(-shiftX, -shiftY, width + 64, height + 64);
  } else {
    ctx.drawImage(resources.tileCanvas, 0, 0, width, height);
  }
  ctx.restore();
}

export function applyColorGrade(
  ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D,
  grade: MusicLookGrade,
  width: number,
  height: number
): void {
  if (grade === 'neutral') return;

  ctx.save();
  switch (grade) {
    case 'warm': {
      ctx.globalCompositeOperation = 'soft-light';
      ctx.fillStyle = 'rgba(255, 190, 118, 0.16)';
      ctx.fillRect(0, 0, width, height);
      break;
    }
    case 'cool': {
      ctx.globalCompositeOperation = 'soft-light';
      ctx.fillStyle = 'rgba(116, 178, 255, 0.16)';
      ctx.fillRect(0, 0, width, height);
      break;
    }
    case 'bleach': {
      // Desaturate slightly via neutral wash + crisp dark shadows
      ctx.globalCompositeOperation = 'saturation';
      ctx.fillStyle = 'rgba(128, 128, 128, 0.34)';
      ctx.fillRect(0, 0, width, height);
      ctx.globalCompositeOperation = 'multiply';
      ctx.fillStyle = 'rgba(218, 224, 232, 0.14)';
      ctx.fillRect(0, 0, width, height);
      break;
    }
    case 'vivid': {
      ctx.globalCompositeOperation = 'overlay';
      ctx.fillStyle = 'rgba(255, 240, 210, 0.08)';
      ctx.fillRect(0, 0, width, height);
      ctx.globalCompositeOperation = 'screen';
      ctx.fillStyle = 'rgba(245, 196, 81, 0.045)';
      ctx.fillRect(0, 0, width, height);
      break;
    }
  }
  ctx.restore();
}

export function drawVignette(
  ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D,
  amount: number,
  width: number,
  height: number
): void {
  const safe = clamp01(amount);
  if (safe <= 0.02) return;

  const cx = width * 0.5;
  const cy = height * 0.5;
  const innerR = Math.min(width, height) * 0.28;
  const outerR = Math.hypot(cx, cy) * 1.05;

  const grad = ctx.createRadialGradient(cx, cy, innerR, cx, cy, outerR);
  grad.addColorStop(0, 'rgba(0,0,0,0)');
  grad.addColorStop(0.62, `rgba(4,5,8,${(safe * 0.18).toFixed(3)})`);
  grad.addColorStop(1, `rgba(4,5,8,${Math.min(0.84, safe * 0.72).toFixed(3)})`);

  ctx.save();
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, width, height);
  ctx.restore();
}

export function drawLetterbox(
  ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D,
  width: number,
  height: number
): number {
  const barH = Math.round(height * 0.095);
  ctx.save();
  ctx.fillStyle = '#050608';
  ctx.fillRect(0, 0, width, barH);
  ctx.fillRect(0, height - barH, width, barH);
  ctx.restore();
  return barH;
}

/**
 * Downscale-upscale soft glow bloom (ZERO ctx.filter).
 */
export function drawSoftBloom(params: {
  ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;
  sourceCanvas: CanvasImageSource;
  glowCanvas: HTMLCanvasElement | OffscreenCanvas;
  intensity: number;
  width: number;
  height: number;
}): void {
  const { ctx, sourceCanvas, glowCanvas, intensity, width, height } = params;
  const alpha = clamp01(intensity) * 0.14;
  if (alpha <= 0.01) return;

  const gCtx = get2dContext(glowCanvas);
  if (!gCtx) return;

  const gw = glowCanvas.width;
  const gh = glowCanvas.height;
  gCtx.clearRect(0, 0, gw, gh);
  gCtx.imageSmoothingEnabled = true;
  gCtx.drawImage(sourceCanvas, 0, 0, gw, gh);

  ctx.save();
  ctx.globalCompositeOperation = 'screen';
  ctx.globalAlpha = alpha;
  ctx.imageSmoothingEnabled = true;
  ctx.drawImage(glowCanvas, 0, 0, width, height);
  ctx.restore();
}

export function drawLensFlare(params: {
  ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;
  t: number;
  beatPulse: number;
  width: number;
  height: number;
  accentHex: string;
}): void {
  const { ctx, t, beatPulse, width, height, accentHex } = params;
  const fx = width * (0.22 + 0.56 * (0.5 + 0.5 * Math.sin(t * 0.32)));
  const fy = height * (0.18 + 0.12 * Math.cos(t * 0.45));
  const r = Math.max(width, height) * (0.34 + Math.max(0, beatPulse - 1) * 4);

  ctx.save();
  ctx.globalCompositeOperation = 'screen';
  ctx.globalAlpha = 0.24;
  const grad = ctx.createRadialGradient(fx, fy, 0, fx, fy, r);
  grad.addColorStop(0, '#FFFBEB');
  grad.addColorStop(0.28, accentHex || '#F5C451');
  grad.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, width, height);

  // Subtle secondary anamorphic halo
  const gx = width - fx;
  const gy = height * 0.55;
  ctx.globalAlpha = 0.12;
  const halo = ctx.createRadialGradient(gx, gy, 0, gx, gy, r * 0.45);
  halo.addColorStop(0, accentHex || '#F5C451');
  halo.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = halo;
  ctx.fillRect(0, 0, width, height);
  ctx.restore();
}

export function drawLightSweep(params: {
  ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;
  t: number;
  width: number;
  height: number;
  accentHex: string;
}): void {
  const { ctx, t, width, height, accentHex } = params;
  const cycle = (t * 0.18) % 1;
  const x0 = -width * 0.4 + cycle * (width * 1.8);
  const bandW = width * 0.34;

  ctx.save();
  ctx.globalCompositeOperation = 'screen';
  ctx.globalAlpha = 0.16;
  const grad = ctx.createLinearGradient(x0, 0, x0 + bandW, height * 0.7);
  grad.addColorStop(0, 'rgba(255,255,255,0)');
  grad.addColorStop(0.5, accentHex || 'rgba(255,244,214,0.85)');
  grad.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, width, height);
  ctx.restore();
}

export function drawChromaticFringe(params: {
  ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;
  beatPulse: number;
  width: number;
  height: number;
}): void {
  const { ctx, beatPulse, width, height } = params;
  const boost = Math.max(0, beatPulse - 1) * 28;
  const alpha = Math.min(0.18, 0.05 + boost * 0.08);

  ctx.save();
  ctx.globalCompositeOperation = 'screen';
  ctx.globalAlpha = alpha;
  const edgeW = Math.max(8, Math.round(width * 0.035));

  const leftGrad = ctx.createLinearGradient(0, 0, edgeW, 0);
  leftGrad.addColorStop(0, 'rgba(244, 63, 94, 0.75)');
  leftGrad.addColorStop(1, 'rgba(244, 63, 94, 0)');
  ctx.fillStyle = leftGrad;
  ctx.fillRect(0, 0, edgeW, height);

  const rightGrad = ctx.createLinearGradient(width - edgeW, 0, width, 0);
  rightGrad.addColorStop(0, 'rgba(56, 189, 248, 0)');
  rightGrad.addColorStop(1, 'rgba(56, 189, 248, 0.75)');
  ctx.fillStyle = rightGrad;
  ctx.fillRect(width - edgeW, 0, edgeW, height);
  ctx.restore();
}

export function getBeatCoupledShakeOffset(params: {
  t: number;
  beatPulse: number;
  energy: number;
  maxShake: number;
  width: number;
  height: number;
}): { dx: number; dy: number } {
  const { t, beatPulse, energy, maxShake, width, height } = params;
  if (!Number.isFinite(maxShake) || maxShake <= 0) {
    return { dx: 0, dy: 0 };
  }
  const pulseFrac = Math.max(0, (beatPulse - 1) / 0.03);
  const ampPx =
    Math.min(width, height) * 0.008 * maxShake * (0.25 + pulseFrac * 0.75) * (0.5 + energy * 0.5);
  return {
    dx: Number((Math.sin(t * 29.3) * ampPx).toFixed(2)),
    dy: Number((Math.cos(t * 23.7) * ampPx * 0.8).toFixed(2)),
  };
}

/**
 * Analytically estimates the post-look background luminance in the lyric band
 * without reading pixels via ctx.getImageData during playback or export.
 */
export function adjustZoneLuminanceForLook(
  baseLuminance: number,
  look: MusicVideoLook,
  inLetterboxBand: boolean
): number {
  let lum = clamp01(baseLuminance);
  if (inLetterboxBand) {
    return 0.05;
  }
  if (look.grade === 'bleach') {
    lum *= 0.88;
  } else if (look.grade === 'vivid') {
    lum = Math.min(1, lum * 1.06);
  }
  // Bottom vignette darkens slightly toward the bottom edge
  lum *= 1 - clamp01(look.vignette) * 0.34;
  return clamp01(lum);
}
