import { drawFx } from '../library/fx/draw';
import type { FxEvent, FxTier } from '../library/fx/types';
import { drawInserts } from '../library/inserts/draw';
import type { InsertEvent } from '../library/inserts/types';
import { activeWord } from './subtitles';
import { drawSubtitle } from './subtitleDraw';
import type { CamFrame, RenderOpts, ShortScene, WordCue } from './types';

export interface ComposeDrawOpts {
  hour?: RenderOpts['hour'];
  cam?: CamFrame;
  subtitles?: boolean;
  words?: WordCue[];
  fx?: FxEvent[];
  inserts?: InsertEvent[];
  language?: 'en' | 'bn';
}

export interface CompositorOpts {
  fx?: FxEvent[];
  tier?: FxTier;
  inserts?: InsertEvent[];
  language?: 'en' | 'bn';
}

export interface Compositor {
  canvas: HTMLCanvasElement; // 2D output canvas = what the user sees AND what the exporter will encode later (S3)
  width: number;
  height: number; // scaled size
  draw: (F: number, o?: ComposeDrawOpts) => { ms: number };
}

export function createCompositor(
  scene: ShortScene,
  scale: number,
  opts?: CompositorOpts
): Compositor {
  const width = Math.round(scene.width * scale);
  const height = Math.round(scene.height * scale);
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Could not acquire 2D context for compositor canvas.');
  }

  const drawVignette = () => {
    const cx = width * 0.5;
    const cy = height * 0.48;
    const rx = width * 0.8;
    const ry = height * 0.7;

    ctx.save();
    ctx.translate(cx, cy);
    ctx.scale(rx, ry);
    const grad = ctx.createRadialGradient(0, 0, 0, 0, 0, 1);
    grad.addColorStop(0, 'rgba(40, 20, 10, 0)');
    grad.addColorStop(0.62, 'rgba(40, 20, 10, 0)');
    grad.addColorStop(1, 'rgba(40, 20, 10, 0.28)');
    ctx.fillStyle = grad;
    ctx.fillRect(-2, -2, 4, 4);
    ctx.restore();
  };

  const draw = (F: number, o?: ComposeDrawOpts) => {
    const t0 = performance.now();
    scene.renderFrame(F, { hour: o?.hour, cam: o?.cam });
    ctx.clearRect(0, 0, width, height);
    ctx.drawImage(scene.canvas, 0, 0, width, height);
    drawVignette();

    const fxEvents = o?.fx ?? opts?.fx;
    const cam = o?.cam ?? scene.defaultCam(F);
    if (fxEvents && fxEvents.length > 0) {
      drawFx(ctx, fxEvents, F, {
        width,
        height,
        cam,
        tier: opts?.tier ?? 'mid',
      });
    }

    const insertEvents = o?.inserts ?? opts?.inserts;
    if (insertEvents && insertEvents.length > 0) {
      drawInserts(ctx, insertEvents, F, {
        width,
        height,
        cam,
        aspect: width / Math.max(1, height),
        tier: opts?.tier ?? 'mid',
        language: o?.language ?? opts?.language,
      });
    }

    if (o?.subtitles !== false) {
      const cue = activeWord(o?.words ?? scene.words, F);
      if (cue) {
        drawSubtitle(ctx, cue.t, width, height);
      }
    }

    return { ms: performance.now() - t0 };
  };

  return {
    canvas,
    width,
    height,
    draw,
  };
}
