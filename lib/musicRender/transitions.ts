import type { MusicTransitionType } from '@/lib/music/types';
import { get2dContext } from './canvasUtil';

function clamp01(v: number): number {
  if (!Number.isFinite(v)) return 0;
  return Math.max(0, Math.min(1, v));
}

function easeInOutQuad(t: number): number {
  const x = clamp01(t);
  return x < 0.5 ? 2 * x * x : 1 - Math.pow(-2 * x + 2, 2) / 2;
}

/**
 * Draws deterministic transition between prevCanvas (outgoing scene) and nextCanvas (incoming scene).
 * Supports all 11 transitions without ctx.filter and guarantees finite valid pixels over p in [0, 1].
 */
export function drawSceneTransition(params: {
  ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;
  prevCanvas: CanvasImageSource;
  nextCanvas: CanvasImageSource;
  transitionIn: MusicTransitionType;
  progress01: number;
  width: number;
  height: number;
  palette: [string, string, string, string, string];
  scratchCanvas?: HTMLCanvasElement | OffscreenCanvas;
}): void {
  const {
    ctx,
    prevCanvas,
    nextCanvas,
    transitionIn,
    progress01,
    width,
    height,
    palette,
    scratchCanvas,
  } = params;
  const p = clamp01(progress01);
  const eased = easeInOutQuad(p);

  if (p <= 0.0001) {
    ctx.drawImage(prevCanvas, 0, 0, width, height);
    return;
  }
  if (p >= 0.9999) {
    ctx.drawImage(nextCanvas, 0, 0, width, height);
    return;
  }

  switch (transitionIn) {
    case 'crossfade': {
      ctx.drawImage(prevCanvas, 0, 0, width, height);
      ctx.save();
      ctx.globalAlpha = eased;
      ctx.drawImage(nextCanvas, 0, 0, width, height);
      ctx.restore();
      break;
    }
    case 'blur-dissolve': {
      const peak = Math.sin(p * Math.PI);
      ctx.drawImage(prevCanvas, 0, 0, width, height);
      ctx.save();
      ctx.globalAlpha = eased;
      ctx.drawImage(nextCanvas, 0, 0, width, height);

      if (scratchCanvas && 'getContext' in scratchCanvas) {
        const sCtx = get2dContext(scratchCanvas);
        if (sCtx && scratchCanvas.width > 0 && scratchCanvas.height > 0) {
          sCtx.clearRect(0, 0, scratchCanvas.width, scratchCanvas.height);
          sCtx.globalAlpha = 1;
          sCtx.drawImage(prevCanvas, 0, 0, scratchCanvas.width, scratchCanvas.height);
          sCtx.globalAlpha = eased;
          sCtx.drawImage(nextCanvas, 0, 0, scratchCanvas.width, scratchCanvas.height);
          sCtx.globalAlpha = 1;
          ctx.globalAlpha = peak * 0.58;
          ctx.drawImage(scratchCanvas, 0, 0, width, height);
          ctx.restore();
          break;
        }
      }

      // Multi-tap soft dissolve fallback when no scratch buffer is supplied
      const dx = peak * Math.max(4, width * 0.012);
      ctx.globalAlpha = peak * 0.22;
      ctx.drawImage(nextCanvas, -dx, 0, width, height);
      ctx.drawImage(nextCanvas, dx, 0, width, height);
      ctx.restore();
      break;
    }
    case 'dip-to-black': {
      if (p < 0.5) {
        const outAlpha = 1 - easeInOutQuad(p * 2);
        ctx.fillStyle = '#050608';
        ctx.fillRect(0, 0, width, height);
        ctx.save();
        ctx.globalAlpha = outAlpha;
        ctx.drawImage(prevCanvas, 0, 0, width, height);
        ctx.restore();
      } else {
        const inAlpha = easeInOutQuad((p - 0.5) * 2);
        ctx.fillStyle = '#050608';
        ctx.fillRect(0, 0, width, height);
        ctx.save();
        ctx.globalAlpha = inAlpha;
        ctx.drawImage(nextCanvas, 0, 0, width, height);
        ctx.restore();
      }
      break;
    }
    case 'flash': {
      const showNext = p >= 0.42;
      ctx.drawImage(showNext ? nextCanvas : prevCanvas, 0, 0, width, height);
      const flashAlpha =
        p < 0.42 ? Math.pow(p / 0.42, 1.5) * 0.92 : Math.pow(1 - (p - 0.42) / 0.58, 1.4) * 0.92;
      ctx.save();
      ctx.fillStyle = `rgba(255, 250, 240, ${clamp01(flashAlpha).toFixed(3)})`;
      ctx.fillRect(0, 0, width, height);
      ctx.restore();
      break;
    }
    case 'whip-blur': {
      const slide = eased * width;
      ctx.save();
      // Multi-tap horizontal motion streak (zero ctx.filter)
      const motion = Math.sin(p * Math.PI);
      const tapOffset = motion * Math.max(12, width * 0.035);

      ctx.globalAlpha = 1;
      ctx.drawImage(prevCanvas, -slide, 0, width, height);
      ctx.drawImage(nextCanvas, width - slide, 0, width, height);

      if (motion > 0.05) {
        ctx.globalAlpha = motion * 0.35;
        ctx.drawImage(prevCanvas, -slide - tapOffset, 0, width, height);
        ctx.drawImage(nextCanvas, width - slide + tapOffset, 0, width, height);
      }
      ctx.restore();
      break;
    }
    case 'zoom-through': {
      ctx.save();
      if (p < 0.5) {
        const k = p * 2;
        const s = 1 + k * 0.35;
        ctx.translate(width * 0.5, height * 0.5);
        ctx.scale(s, s);
        ctx.globalAlpha = 1 - k * 0.4;
        ctx.drawImage(prevCanvas, -width * 0.5, -height * 0.5, width, height);
      } else {
        const k = (p - 0.5) * 2;
        const s = 0.88 + easeInOutQuad(k) * 0.12;
        ctx.drawImage(prevCanvas, 0, 0, width, height);
        ctx.translate(width * 0.5, height * 0.5);
        ctx.scale(s, s);
        ctx.globalAlpha = clamp01(k * 1.15);
        ctx.drawImage(nextCanvas, -width * 0.5, -height * 0.5, width, height);
      }
      ctx.restore();
      break;
    }
    case 'push': {
      const dx = eased * width;
      ctx.drawImage(prevCanvas, -dx, 0, width, height);
      ctx.drawImage(nextCanvas, width - dx, 0, width, height);
      break;
    }
    case 'glitch': {
      ctx.drawImage(p < 0.5 ? prevCanvas : nextCanvas, 0, 0, width, height);
      const strength = Math.sin(p * Math.PI);
      const bands = 6;
      const bandH = height / bands;
      for (let b = 0; b < bands; b++) {
        const dir = b % 2 === 0 ? 1 : -1;
        const jitter = dir * strength * width * (0.025 + ((b * 17) % 10) * 0.005);
        const sy = Math.floor(b * bandH);
        const sh = Math.ceil(bandH);
        ctx.save();
        ctx.beginPath();
        ctx.rect(0, sy, width, sh);
        ctx.clip();
        ctx.globalAlpha = 0.72;
        ctx.drawImage(nextCanvas, jitter, 0, width, height);
        ctx.restore();
      }
      break;
    }
    case 'luma-wipe': {
      ctx.drawImage(prevCanvas, 0, 0, width, height);
      const edgeX = eased * (width + width * 0.24) - width * 0.12;
      ctx.save();
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.lineTo(edgeX + height * 0.14, 0);
      ctx.lineTo(edgeX - height * 0.14, height);
      ctx.lineTo(0, height);
      ctx.closePath();
      ctx.clip();
      ctx.drawImage(nextCanvas, 0, 0, width, height);
      ctx.restore();
      break;
    }
    case 'iris': {
      ctx.drawImage(prevCanvas, 0, 0, width, height);
      const maxR = Math.hypot(width * 0.5, height * 0.5) * 1.05;
      const r = Math.max(1, eased * maxR);
      ctx.save();
      ctx.beginPath();
      ctx.arc(width * 0.5, height * 0.5, r, 0, Math.PI * 2);
      ctx.clip();
      ctx.drawImage(nextCanvas, 0, 0, width, height);
      ctx.restore();
      break;
    }
    case 'light-leak': {
      ctx.drawImage(prevCanvas, 0, 0, width, height);
      ctx.save();
      ctx.globalAlpha = eased;
      ctx.drawImage(nextCanvas, 0, 0, width, height);

      // Warm golden/palette flare bloom peaking at mid-transition
      const leakAlpha = Math.sin(p * Math.PI) * 0.62;
      const lx = width * (0.15 + p * 0.7);
      const ly = height * 0.35;
      const grad = ctx.createRadialGradient(lx, ly, 0, lx, ly, Math.max(width, height) * 0.65);
      grad.addColorStop(0, palette[4] || '#F5C451');
      grad.addColorStop(0.45, palette[2] || '#D97706');
      grad.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.globalCompositeOperation = 'screen';
      ctx.globalAlpha = clamp01(leakAlpha);
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, width, height);
      ctx.restore();
      break;
    }
  }
}
