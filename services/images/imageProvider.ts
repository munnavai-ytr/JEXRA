import { loadUploadedImageBlob } from '@/lib/cryptoVault';
import { stableHashString } from '@/lib/codeVideo/checkpoint';
import type {
  MusicRatio,
  MusicSceneVisualSummary,
  MusicVideoPlan,
  MusicVideoPlanScene,
} from '@/lib/music/types';
import {
  createProceduralArtCanvas,
  selectProceduralStyleForScene,
} from './proceduralArt';
import { get2dContext } from '@/lib/musicRender/canvasUtil';

export interface SceneZoneLuminance {
  top: number;
  middle: number;
  bottom: number;
}

export interface ResolvedSceneVisual {
  sceneId: string;
  sourceKind: 'upload' | 'ai' | 'procedural';
  cacheKey?: string;
  modelUsed?: string;
  thumbDataUrl?: string;
  avgZoneLum: SceneZoneLuminance;
  surface?: CanvasImageSource;
  width: number;
  height: number;
  dispose?: () => void;
}

export interface ResolveSceneVisualsResult {
  visualsMap: Map<string, ResolvedSceneVisual>;
  summaries: MusicSceneVisualSummary[];
  notices: string[];
}

export function computeImageCacheKey(prompt: string, ratio: MusicRatio): string {
  const norm = prompt.trim().replace(/\s+/g, ' ').toLowerCase();
  return `img_${ratio}_${stableHashString(`${ratio}::${norm}`)}`;
}

/**
 * Pure helper computing relative luminance [top, middle, bottom] in [0, 1] from RGBA pixels.
 * Exported directly so unit tests and pre-computed offscreen luminance share exact math without per-frame readback.
 */
export function computeAverageZoneLuminance(
  rgba: Uint8ClampedArray | Uint8Array,
  width: number,
  height: number
): SceneZoneLuminance {
  const w = Math.max(1, width);
  const h = Math.max(1, height);
  const topEnd = Math.max(1, Math.floor(h * 0.33));
  const midEnd = Math.max(topEnd + 1, Math.floor(h * 0.67));

  let topSum = 0;
  let topCount = 0;
  let midSum = 0;
  let midCount = 0;
  let botSum = 0;
  let botCount = 0;

  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const idx = (y * w + x) * 4;
      if (idx + 2 >= rgba.length) break;
      const r = rgba[idx] / 255;
      const g = rgba[idx + 1] / 255;
      const b = rgba[idx + 2] / 255;
      const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
      if (y < topEnd) {
        topSum += lum;
        topCount++;
      } else if (y < midEnd) {
        midSum += lum;
        midCount++;
      } else {
        botSum += lum;
        botCount++;
      }
    }
  }

  return {
    top: topCount > 0 ? Number((topSum / topCount).toFixed(3)) : 0.25,
    middle: midCount > 0 ? Number((midSum / midCount).toFixed(3)) : 0.25,
    bottom: botCount > 0 ? Number((botSum / botCount).toFixed(3)) : 0.25,
  };
}

function makeCanvas(w: number, h: number): HTMLCanvasElement | OffscreenCanvas {
  if (typeof document !== 'undefined') {
    const c = document.createElement('canvas');
    c.width = w;
    c.height = h;
    return c;
  }
  return new OffscreenCanvas(w, h);
}

function getSourceDims(src: ImageBitmap | HTMLCanvasElement | OffscreenCanvas): { w: number; h: number } {
  return {
    w: Math.max(1, src.width || 1),
    h: Math.max(1, src.height || 1),
  };
}

/**
 * Fits any source bitmap/canvas cleanly into (targetWidth, targetHeight):
 * - If aspect ratios match within 12%, performs centered cover-fit.
 * - Otherwise renders a soft blurred cover background (via downscale-upscale, ZERO ctx.filter!)
 *   + dark scrim + centered aspect-fit foreground image so portrait/square uploads never clip faces or show black bars.
 * - Also precomputes top/mid/bot zone luminance ONCE here so playback/export runs at 0ms readback overhead.
 */
export function prepareFittedSceneVisual(
  source: ImageBitmap | HTMLCanvasElement | OffscreenCanvas,
  targetWidth: number,
  targetHeight: number
): {
  canvas: HTMLCanvasElement | OffscreenCanvas;
  avgZoneLum: SceneZoneLuminance;
  thumbDataUrl?: string;
} {
  const tw = Math.max(64, Math.round(targetWidth));
  const th = Math.max(64, Math.round(targetHeight));
  const { w: sw, h: sh } = getSourceDims(source);

  const canvas = makeCanvas(tw, th);
  const ctx = get2dContext(canvas);
  if (!ctx) {
    throw new Error('Could not initialize 2D context for scene image prep.');
  }

  const srcRatio = sw / sh;
  const dstRatio = tw / th;
  const ratioDiff = Math.abs(srcRatio - dstRatio) / Math.max(srcRatio, dstRatio);

  if (ratioDiff <= 0.12) {
    const scale = Math.max(tw / sw, th / sh);
    const dw = sw * scale;
    const dh = sh * scale;
    const dx = (tw - dw) * 0.5;
    const dy = (th - dh) * 0.5;
    ctx.drawImage(source, dx, dy, dw, dh);
  } else {
    // Downscale to 28px intermediate canvas for crisp, fast, mobile-safe blur background (ZERO ctx.filter)
    const blurW = 28;
    const blurH = Math.max(16, Math.round((28 * th) / tw));
    const tiny = makeCanvas(blurW, blurH);
    const tCtx = get2dContext(tiny);
    if (tCtx) {
      const coverScale = Math.max(blurW / sw, blurH / sh);
      const cw = sw * coverScale;
      const ch = sh * coverScale;
      tCtx.imageSmoothingEnabled = true;
      tCtx.drawImage(source, (blurW - cw) * 0.5, (blurH - ch) * 0.5, cw, ch);
      ctx.imageSmoothingEnabled = true;
      ctx.drawImage(tiny, 0, 0, tw, th);
    } else {
      ctx.fillStyle = '#09090b';
      ctx.fillRect(0, 0, tw, th);
    }
    ctx.fillStyle = 'rgba(7, 8, 12, 0.38)';
    ctx.fillRect(0, 0, tw, th);

    // Centered aspect-fit crisp foreground
    const containScale = Math.min(tw / sw, th / sh);
    const fw = sw * containScale;
    const fh = sh * containScale;
    ctx.drawImage(source, (tw - fw) * 0.5, (th - fh) * 0.5, fw, fh);
  }

  // Precompute 16x16 zone luminance once (never in per-frame render loop!)
  let avgZoneLum: SceneZoneLuminance = { top: 0.25, middle: 0.25, bottom: 0.25 };
  try {
    const sampleCanvas = makeCanvas(16, 16);
    const sCtx = get2dContext(sampleCanvas);
    if (sCtx) {
      sCtx.drawImage(canvas, 0, 0, 16, 16);
      const data = sCtx.getImageData(0, 0, 16, 16).data;
      avgZoneLum = computeAverageZoneLuminance(data, 16, 16);
    }
  } catch {
    // Default safely
  }

  let thumbDataUrl: string | undefined;
  if ('toDataURL' in canvas && typeof canvas.toDataURL === 'function') {
    try {
      const thumbCanvas = makeCanvas(128, Math.max(72, Math.round((128 * th) / tw))) as HTMLCanvasElement;
      const thCtx = get2dContext(thumbCanvas);
      if (thCtx) {
        thCtx.drawImage(canvas, 0, 0, thumbCanvas.width, thumbCanvas.height);
        thumbDataUrl = thumbCanvas.toDataURL('image/jpeg', 0.72);
      }
    } catch {
      thumbDataUrl = undefined;
    }
  }

  return { canvas, avgZoneLum, thumbDataUrl };
}

async function decodeBlobToBitmap(blob: Blob): Promise<ImageBitmap | HTMLCanvasElement> {
  if (typeof createImageBitmap === 'function') {
    try {
      return await createImageBitmap(blob);
    } catch {
      // Fallback below
    }
  }
  if (typeof document === 'undefined') {
    throw new Error('Image decoding unavailable outside browser.');
  }
  return new Promise<HTMLCanvasElement>((resolve, reject) => {
    const url = URL.createObjectURL(blob);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      const c = document.createElement('canvas');
      c.width = img.naturalWidth || img.width || 640;
      c.height = img.naturalHeight || img.height || 640;
      const ctx = c.getContext('2d');
      ctx?.drawImage(img, 0, 0, c.width, c.height);
      resolve(c);
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error('Could not decode image blob.'));
    };
    img.src = url;
  });
}

function buildProceduralVisualForScene(params: {
  scene: MusicVideoPlanScene;
  sceneIndex: number;
  plan: MusicVideoPlan;
  width: number;
  height: number;
  seedSalt?: string;
  skipSurface?: boolean;
}): ResolvedSceneVisual {
  const { scene, sceneIndex, plan, width, height, seedSalt, skipSurface } = params;
  const style = scene.proceduralStyle ?? selectProceduralStyleForScene(scene.mood, scene.id, sceneIndex);
  const effectivePalette = scene.palette ?? plan.palette;
  const baseSeed = scene.sceneSeed || `${scene.id}:${scene.imagePrompt}`;
  const fullSeed = seedSalt ? `${baseSeed}:${seedSalt}` : baseSeed;

  // When rendering live per frame, sample a tiny 128px surface once for avgZoneLum + thumbnail (zero full-res RAM)
  const sampleW = skipSurface ? 128 : width;
  const sampleH = skipSurface ? Math.max(72, Math.round((128 * height) / Math.max(1, width))) : height;

  const { canvas } = createProceduralArtCanvas({
    seed: fullSeed,
    mood: scene.mood,
    palette: effectivePalette,
    width: sampleW,
    height: sampleH,
    style,
    sceneIndex,
  });
  const prepped = prepareFittedSceneVisual(canvas, sampleW, sampleH);
  return {
    sceneId: scene.id,
    sourceKind: 'procedural',
    avgZoneLum: prepped.avgZoneLum,
    thumbDataUrl: prepped.thumbDataUrl,
    surface: skipSurface ? undefined : prepped.canvas,
    width,
    height,
  };
}

async function resolveOneSceneVisual(params: {
  scene: MusicVideoPlanScene;
  sceneIndex: number;
  plan: MusicVideoPlan;
  width: number;
  height: number;
  skipProceduralSurface?: boolean;
  forceRegenerate?: boolean;
}): Promise<ResolvedSceneVisual> {
  const {
    scene,
    sceneIndex,
    plan,
    width,
    height,
    skipProceduralSurface,
    forceRegenerate,
  } = params;

  // 1. User-uploaded picture (keep untouched)
  if (scene.imageSource.startsWith('upload:') && !forceRegenerate) {
    const uploadId = scene.imageSource.slice('upload:'.length);
    try {
      const rec = await loadUploadedImageBlob(uploadId);
      if (rec?.blob) {
        const decoded = await decodeBlobToBitmap(rec.blob);
        const prepped = prepareFittedSceneVisual(decoded, width, height);
        if ('close' in decoded && typeof decoded.close === 'function') {
          try {
            decoded.close();
          } catch {
            // Ignore
          }
        }
        return {
          sceneId: scene.id,
          sourceKind: 'upload',
          cacheKey: scene.imageSource,
          avgZoneLum: prepped.avgZoneLum,
          thumbDataUrl: prepped.thumbDataUrl,
          surface: prepped.canvas,
          width,
          height,
        };
      }
    } catch {
      // Fall through cleanly to procedural backdrop
    }
  }

  // 2. Deterministic procedural seeded Canvas 2D backdrop (paired with the real-time 3D character layer)
  return buildProceduralVisualForScene({
    scene,
    sceneIndex,
    plan,
    width,
    height,
    seedSalt: forceRegenerate ? String(Date.now()) : undefined,
    skipSurface: skipProceduralSurface,
  });
}

export async function resolveSceneVisuals(params: {
  plan: MusicVideoPlan;
  ratio: MusicRatio;
  width: number;
  height: number;
  preferProceduralOnly?: boolean;
  skipProceduralSurface?: boolean;
  existingSummaries?: MusicSceneVisualSummary[];
  signal?: AbortSignal;
  onProgress?: (completed: number, total: number, lastSceneId: string) => void;
}): Promise<ResolveSceneVisualsResult> {
  const {
    plan,
    width,
    height,
    skipProceduralSurface = false,
    signal,
    onProgress,
  } = params;

  const visualsMap = new Map<string, ResolvedSceneVisual>();
  const summaries: MusicSceneVisualSummary[] = new Array(plan.scenes.length);
  const notices: string[] = [];

  for (let idx = 0; idx < plan.scenes.length; idx++) {
    if (signal?.aborted) {
      throw new DOMException('Aborted', 'AbortError');
    }
    const scene = plan.scenes[idx];
    const visual = await resolveOneSceneVisual({
      scene,
      sceneIndex: idx,
      plan,
      width,
      height,
      skipProceduralSurface,
    });

    visualsMap.set(scene.id, visual);
    summaries[idx] = {
      sceneId: scene.id,
      sourceKind: visual.sourceKind,
      ...(visual.cacheKey ? { cacheKey: visual.cacheKey } : {}),
      ...(visual.modelUsed ? { modelUsed: visual.modelUsed } : {}),
      ...(visual.thumbDataUrl ? { thumbDataUrl: visual.thumbDataUrl } : {}),
    };

    onProgress?.(idx + 1, plan.scenes.length, scene.id);
  }

  return {
    visualsMap,
    summaries,
    notices,
  };
}

export async function regenerateSingleSceneVisual(params: {
  scene: MusicVideoPlanScene;
  sceneIndex: number;
  plan: MusicVideoPlan;
  ratio: MusicRatio;
  width: number;
  height: number;
  preferProceduralOnly?: boolean;
  skipProceduralSurface?: boolean;
  signal?: AbortSignal;
}): Promise<{
  visual: ResolvedSceneVisual;
  summary: MusicSceneVisualSummary;
}> {
  if (params.signal?.aborted) {
    throw new DOMException('Aborted', 'AbortError');
  }

  const visual = await resolveOneSceneVisual({
    scene: params.scene,
    sceneIndex: params.sceneIndex,
    plan: params.plan,
    width: params.width,
    height: params.height,
    skipProceduralSurface: params.skipProceduralSurface,
    forceRegenerate: !params.scene.imageSource.startsWith('upload:'),
  });

  return {
    visual,
    summary: {
      sceneId: params.scene.id,
      sourceKind: visual.sourceKind,
      ...(visual.cacheKey ? { cacheKey: visual.cacheKey } : {}),
      ...(visual.modelUsed ? { modelUsed: visual.modelUsed } : {}),
      ...(visual.thumbDataUrl ? { thumbDataUrl: visual.thumbDataUrl } : {}),
    },
  };
}
