import {
  loadCachedMusicImage,
  loadEncryptedApiKey,
  loadUploadedImageBlob,
  saveCachedMusicImage,
} from '@/lib/cryptoVault';
import { stableHashString } from '@/lib/codeVideo/checkpoint';
import type {
  AiImagesUnavailableNotice,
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

export const GEMINI_IMAGE_MODELS = [
  'gemini-3.1-flash-image',
  'gemini-3.1-flash-lite-image',
  'gemini-2.5-flash-image',
] as const;

export const GEMINI_IMAGE_PREFLIGHT_MODEL = 'gemini-3.1-flash-lite-image' as const;

export const BILLING_UNAVAILABLE_NOTICE =
  'AI images need a Gemini key with billing; code-made visuals were used';

export type { AiImagesUnavailableNotice };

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
  aiImagesUnavailable: boolean;
  aiImagesNotice: AiImagesUnavailableNotice | null;
}

let sessionWorkingImageModel: string | null = null;
let sessionAiImagesUnavailable = false;
let sessionAiImagesUnavailableReason: string | null = null;

export function resetImageProviderSessionState(): void {
  sessionWorkingImageModel = null;
  sessionAiImagesUnavailable = false;
  sessionAiImagesUnavailableReason = null;
}

export function isAiImagesUnavailableInSession(): boolean {
  return sessionAiImagesUnavailable;
}

export function getSessionAiImagesUnavailableReason(): string | null {
  return sessionAiImagesUnavailableReason;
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

function base64ToBlob(base64: string, mimeType: string): Blob {
  const bin = atob(base64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) {
    bytes[i] = bin.charCodeAt(i);
  }
  return new Blob([bytes], { type: mimeType || 'image/png' });
}

export function isBillingOrPermissionImageError(status: number, bodyText: string): boolean {
  if (status === 403 || status === 404) return true;
  if (status === 429) {
    const lower = bodyText.toLowerCase();
    if (
      lower.includes('limit: 0') ||
      lower.includes('limit": 0') ||
      lower.includes('billing') ||
      lower.includes('quota exceeded') ||
      lower.includes('free tier') ||
      lower.includes('not available')
    ) {
      return true;
    }
  }
  return false;
}

export type ImageFetchFn = (
  input: string,
  init: {
    method: string;
    headers: Record<string, string>;
    body: string;
    signal?: AbortSignal;
  }
) => Promise<{ ok: boolean; status: number; text: () => Promise<string> }>;

function extractInlineImageFromGeminiJson(data: unknown): { data: string; mimeType: string } | null {
  if (!data || typeof data !== 'object') return null;
  const candidates = (data as { candidates?: unknown[] }).candidates;
  if (!Array.isArray(candidates)) return null;

  for (const cand of candidates) {
    const parts = (cand as { content?: { parts?: unknown[] } })?.content?.parts;
    if (!Array.isArray(parts)) continue;
    for (const part of parts) {
      if (!part || typeof part !== 'object') continue;
      const p = part as {
        thought?: boolean;
        inlineData?: { data?: string; mimeType?: string };
      };
      if (p.thought) continue;
      if (p.inlineData?.data) {
        return {
          data: p.inlineData.data,
          mimeType: p.inlineData.mimeType || 'image/png',
        };
      }
    }
  }
  return null;
}

async function requestSingleGeminiImageModel(params: {
  model: string;
  prompt: string;
  aspectRatio: MusicRatio;
  apiKey: string;
  signal?: AbortSignal;
  timeoutMs: number;
  fetcher: ImageFetchFn;
}): Promise<
  | { ok: true; blob: Blob; modelUsed: string }
  | {
      ok: false;
      billingUnavailable: boolean;
      retryable: boolean;
      reason: string;
    }
> {
  const { model, prompt, aspectRatio, apiKey, signal, timeoutMs, fetcher } = params;
  let includeModalities = true;

  for (let modPass = 0; modPass < 2; modPass++) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    const forwardAbort = () => controller.abort();
    signal?.addEventListener('abort', forwardAbort, { once: true });

    try {
      const generationConfig: Record<string, unknown> = {
        imageConfig: { aspectRatio },
      };
      if (includeModalities) {
        generationConfig.responseModalities = ['IMAGE'];
      }

      const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
        model
      )}:generateContent`;

      const res = await fetcher(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-goog-api-key': apiKey,
        },
        body: JSON.stringify({
          contents: [{ parts: [{ text: prompt }] }],
          generationConfig,
        }),
        signal: controller.signal,
      });

      const rawText = await res.text();
      if (res.ok) {
        const json = JSON.parse(rawText) as unknown;
        const inline = extractInlineImageFromGeminiJson(json);
        if (inline) {
          return {
            ok: true,
            blob: base64ToBlob(inline.data, inline.mimeType),
            modelUsed: model,
          };
        }
        return {
          ok: false,
          billingUnavailable: false,
          retryable: false,
          reason: `${model}: empty image response`,
        };
      }

      // If responseModalities triggers HTTP 400, strip it on immediate second pass
      if (
        res.status === 400 &&
        includeModalities &&
        rawText.toLowerCase().includes('responsemodalities')
      ) {
        includeModalities = false;
        continue;
      }

      if (isBillingOrPermissionImageError(res.status, rawText)) {
        const snippet = rawText.replace(/\s+/g, ' ').trim().slice(0, 140);
        return {
          ok: false,
          billingUnavailable: true,
          retryable: false,
          reason: snippet ? `${model}: HTTP ${res.status} (${snippet})` : `${model}: HTTP ${res.status}`,
        };
      }

      return {
        ok: false,
        billingUnavailable: false,
        retryable: res.status >= 500 || res.status === 429,
        reason: `${model}: HTTP ${res.status}`,
      };
    } catch (err) {
      if (signal?.aborted) {
        throw new DOMException('Aborted', 'AbortError');
      }
      return {
        ok: false,
        billingUnavailable: false,
        retryable: true,
        reason: err instanceof Error ? err.message : 'Network error',
      };
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener('abort', forwardAbort);
    }
  }

  return {
    ok: false,
    billingUnavailable: false,
    retryable: false,
    reason: `${model}: HTTP 400`,
  };
}

/**
 * Cheap pre-flight check using a single call to the lowest-cost Gemini image model
 * (`gemini-3.1-flash-lite-image`) before committing to full per-scene visual generation.
 * Does not lock session state so the caller can confirm with the user first.
 */
export async function preflightGeminiImageKey(params: {
  apiKey: string;
  aspectRatio?: MusicRatio;
  signal?: AbortSignal;
  timeoutMs?: number;
  fetchFn?: ImageFetchFn;
}): Promise<
  | { ok: true; modelUsed: string }
  | { ok: false; billingUnavailable: boolean; reason: string }
> {
  if (params.signal?.aborted) {
    throw new DOMException('Aborted', 'AbortError');
  }
  const fetcher: ImageFetchFn =
    params.fetchFn ?? ((url, init) => fetch(url, init));
  const res = await requestSingleGeminiImageModel({
    model: GEMINI_IMAGE_PREFLIGHT_MODEL,
    prompt: 'Minimal warm dusk gradient sky, no text',
    aspectRatio: params.aspectRatio ?? '16:9',
    apiKey: params.apiKey,
    signal: params.signal,
    timeoutMs: params.timeoutMs ?? 15_000,
    fetcher,
  });
  if (res.ok) {
    sessionWorkingImageModel = res.modelUsed;
    return { ok: true, modelUsed: res.modelUsed };
  }
  return {
    ok: false,
    billingUnavailable: res.billingUnavailable,
    reason: res.reason,
  };
}

export async function generateGeminiImageBlob(params: {
  prompt: string;
  aspectRatio: MusicRatio;
  apiKey: string;
  signal?: AbortSignal;
  timeoutMs?: number;
  fetchFn?: ImageFetchFn;
}): Promise<
  | { ok: true; blob: Blob; modelUsed: string }
  | { ok: false; billingUnavailable: boolean; reason: string }
> {
  const fetcher: ImageFetchFn =
    params.fetchFn ?? ((url, init) => fetch(url, init));
  const timeoutMs = params.timeoutMs ?? 60_000;

  // Prefer remembered working model first, followed by remaining fallback chain
  const orderedModels = sessionWorkingImageModel
    ? [
        sessionWorkingImageModel,
        ...GEMINI_IMAGE_MODELS.filter((m) => m !== sessionWorkingImageModel),
      ]
    : [...GEMINI_IMAGE_MODELS];

  let lastReason = 'No Gemini image model returned an image.';
  let allModelsUnavailableOrBilling = true;

  modelLoop: for (const model of orderedModels) {
    if (params.signal?.aborted) {
      throw new DOMException('Aborted', 'AbortError');
    }

    for (let attempt = 0; attempt < 2; attempt++) {
      const res = await requestSingleGeminiImageModel({
        model,
        prompt: params.prompt,
        aspectRatio: params.aspectRatio,
        apiKey: params.apiKey,
        signal: params.signal,
        timeoutMs,
        fetcher,
      });

      if (res.ok) {
        sessionWorkingImageModel = res.modelUsed;
        return {
          ok: true,
          blob: res.blob,
          modelUsed: res.modelUsed,
        };
      }

      lastReason = res.reason;
      if (res.billingUnavailable) {
        continue modelLoop; // immediately try next model in orderedModels
      }

      allModelsUnavailableOrBilling = false;
      if (res.retryable && attempt === 0) {
        const delayMs = res.reason.includes('HTTP') ? 900 : 600;
        await new Promise((r) => setTimeout(r, delayMs));
        continue;
      }
      continue modelLoop;
    }
  }

  if (allModelsUnavailableOrBilling) {
    sessionAiImagesUnavailable = true;
    sessionAiImagesUnavailableReason = lastReason;
  }

  return {
    ok: false,
    billingUnavailable: allModelsUnavailableOrBilling,
    reason: lastReason,
  };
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
  ratio: MusicRatio;
  width: number;
  height: number;
  preferProceduralOnly: boolean;
  skipProceduralSurface?: boolean;
  apiKey: string | null;
  forceRegenerate?: boolean;
  preferredCacheKey?: string;
  promptBlobCache: Map<string, Promise<Blob | null>>;
  signal?: AbortSignal;
  fetchFn?: ImageFetchFn;
}): Promise<{
  visual: ResolvedSceneVisual;
  billingTriggeredNow: boolean;
  billingReason?: string;
}> {
  const {
    scene,
    sceneIndex,
    plan,
    ratio,
    width,
    height,
    preferProceduralOnly,
    skipProceduralSurface,
    apiKey,
    forceRegenerate,
    preferredCacheKey,
    promptBlobCache,
    signal,
    fetchFn,
  } = params;

  // 1. Uploaded picture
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
          visual: {
            sceneId: scene.id,
            sourceKind: 'upload',
            cacheKey: scene.imageSource,
            avgZoneLum: prepped.avgZoneLum,
            thumbDataUrl: prepped.thumbDataUrl,
            surface: prepped.canvas,
            width,
            height,
          },
          billingTriggeredNow: false,
        };
      }
    } catch {
      // Fall through cleanly
    }
  }

  // 2. IndexedDB cache (skip if forced regeneration)
  const cacheKey = forceRegenerate
    ? computeImageCacheKey(`${scene.imagePrompt}::regen_${Date.now()}`, ratio)
    : preferredCacheKey || computeImageCacheKey(scene.imagePrompt, ratio);

  if (!forceRegenerate) {
    try {
      const cached = await loadCachedMusicImage(cacheKey);
      if (cached?.blob) {
        const decoded = await decodeBlobToBitmap(cached.blob);
        const prepped = prepareFittedSceneVisual(decoded, width, height);
        if ('close' in decoded && typeof decoded.close === 'function') {
          try {
            decoded.close();
          } catch {
            // Ignore
          }
        }
        return {
          visual: {
            sceneId: scene.id,
            sourceKind: 'ai',
            cacheKey,
            modelUsed: cached.modelUsed,
            avgZoneLum: prepped.avgZoneLum,
            thumbDataUrl: prepped.thumbDataUrl,
            surface: prepped.canvas,
            width,
            height,
          },
          billingTriggeredNow: false,
        };
      }
    } catch {
      // Fall through
    }
  }

  // 3. Gemini BYOK Image API (share in-flight promise per cacheKey so reused chorus prompts only call once)
  if (!preferProceduralOnly && !sessionAiImagesUnavailable && apiKey) {
    let billingTriggered = false;
    let billingReason: string | undefined;
    let blobPromise = forceRegenerate ? undefined : promptBlobCache.get(cacheKey);
    let modelUsed: string | undefined;

    if (!blobPromise) {
      blobPromise = (async () => {
        const res = await generateGeminiImageBlob({
          prompt: `${scene.imagePrompt}. ${plan.characterNotes}. Cinematic film still, no text, no watermark.`,
          aspectRatio: ratio,
          apiKey,
          signal,
          fetchFn,
        });
        if (res.ok) {
          modelUsed = res.modelUsed;
          await saveCachedMusicImage({
            cacheKey,
            promptHash: cacheKey,
            ratio,
            modelUsed: res.modelUsed,
            mimeType: res.blob.type || 'image/png',
            blob: res.blob,
            updatedAt: new Date().toISOString(),
          }).catch(() => undefined);
          return res.blob;
        }
        if (res.billingUnavailable) {
          billingTriggered = true;
          billingReason = res.reason;
        }
        return null;
      })();
      if (!forceRegenerate) {
        promptBlobCache.set(cacheKey, blobPromise);
      }
    }

    const blob = await blobPromise;
    if (blob) {
      try {
        const decoded = await decodeBlobToBitmap(blob);
        const prepped = prepareFittedSceneVisual(decoded, width, height);
        if ('close' in decoded && typeof decoded.close === 'function') {
          try {
            decoded.close();
          } catch {
            // Ignore
          }
        }
        return {
          visual: {
            sceneId: scene.id,
            sourceKind: 'ai',
            cacheKey,
            modelUsed: modelUsed ?? sessionWorkingImageModel ?? GEMINI_IMAGE_MODELS[0],
            avgZoneLum: prepped.avgZoneLum,
            thumbDataUrl: prepped.thumbDataUrl,
            surface: prepped.canvas,
            width,
            height,
          },
          billingTriggeredNow: false,
        };
      } catch {
        // Fall through to procedural art
      }
    }

    if (billingTriggered) {
      return {
        visual: buildProceduralVisualForScene({
          scene,
          sceneIndex,
          plan,
          width,
          height,
          seedSalt: forceRegenerate ? String(Date.now()) : undefined,
          skipSurface: skipProceduralSurface,
        }),
        billingTriggeredNow: true,
        billingReason,
      };
    }
  }

  // 4. Deterministic procedural seeded Canvas 2D art (never blank, never throws)
  return {
    visual: buildProceduralVisualForScene({
      scene,
      sceneIndex,
      plan,
      width,
      height,
      seedSalt: forceRegenerate ? String(Date.now()) : undefined,
      skipSurface: skipProceduralSurface,
    }),
    billingTriggeredNow: false,
  };
}

export async function resolveSceneVisuals(params: {
  plan: MusicVideoPlan;
  ratio: MusicRatio;
  width: number;
  height: number;
  preferProceduralOnly?: boolean;
  skipProceduralSurface?: boolean;
  existingSummaries?: MusicSceneVisualSummary[];
  apiKeyOverride?: string | null;
  signal?: AbortSignal;
  fetchFn?: ImageFetchFn;
  onProgress?: (completed: number, total: number, lastSceneId: string) => void;
}): Promise<ResolveSceneVisualsResult> {
  const {
    plan,
    ratio,
    width,
    height,
    preferProceduralOnly = false,
    skipProceduralSurface = false,
    existingSummaries,
    apiKeyOverride,
    signal,
    fetchFn,
    onProgress,
  } = params;

  const summaryCacheKeyBySceneId = new Map<string, string>();
  if (existingSummaries) {
    for (const s of existingSummaries) {
      if (s.cacheKey) {
        summaryCacheKeyBySceneId.set(s.sceneId, s.cacheKey);
      }
    }
  }

  const apiKey =
    apiKeyOverride !== undefined
      ? apiKeyOverride
      : preferProceduralOnly
        ? null
        : await loadEncryptedApiKey().catch(() => null);

  const visualsMap = new Map<string, ResolvedSceneVisual>();
  const summaries: MusicSceneVisualSummary[] = new Array(plan.scenes.length);
  const notices: string[] = [];
  const promptBlobCache = new Map<string, Promise<Blob | null>>();

  let completed = 0;
  const total = plan.scenes.length;
  let nextIdx = 0;
  let notifiedBilling = false;
  let capturedBillingReason: string | null = null;

  const workerCount = Math.min(2, Math.max(1, total));
  const runWorker = async () => {
    while (nextIdx < total) {
      if (signal?.aborted) {
        throw new DOMException('Aborted', 'AbortError');
      }
      const idx = nextIdx++;
      const scene = plan.scenes[idx];

      const { visual, billingTriggeredNow, billingReason } = await resolveOneSceneVisual({
        scene,
        sceneIndex: idx,
        plan,
        ratio,
        width,
        height,
        preferProceduralOnly: preferProceduralOnly || sessionAiImagesUnavailable,
        skipProceduralSurface,
        apiKey,
        preferredCacheKey: summaryCacheKeyBySceneId.get(scene.id),
        promptBlobCache,
        signal,
        fetchFn,
      });

      if (billingReason && !capturedBillingReason) {
        capturedBillingReason = billingReason;
      }

      if (billingTriggeredNow && !notifiedBilling) {
        notifiedBilling = true;
        if (!notices.includes(BILLING_UNAVAILABLE_NOTICE)) {
          notices.push(BILLING_UNAVAILABLE_NOTICE);
        }
      }

      visualsMap.set(scene.id, visual);
      summaries[idx] = {
        sceneId: scene.id,
        sourceKind: visual.sourceKind,
        ...(visual.cacheKey ? { cacheKey: visual.cacheKey } : {}),
        ...(visual.modelUsed ? { modelUsed: visual.modelUsed } : {}),
        ...(visual.thumbDataUrl ? { thumbDataUrl: visual.thumbDataUrl } : {}),
      };

      completed += 1;
      onProgress?.(completed, total, scene.id);
    }
  };

  await Promise.all(Array.from({ length: workerCount }, () => runWorker()));

  let scenesAffected = 0;
  for (let i = 0; i < plan.scenes.length; i++) {
    const sc = plan.scenes[i];
    const sum = summaries[i];
    if (!sc.imageSource.startsWith('upload:') && sum?.sourceKind === 'procedural') {
      scenesAffected += 1;
    }
  }

  const resolvedReason = capturedBillingReason ?? sessionAiImagesUnavailableReason;
  const aiImagesNotice: AiImagesUnavailableNotice | null =
    (notifiedBilling || sessionAiImagesUnavailable) && scenesAffected > 0
      ? {
          code: 'ai_images_unavailable',
          reason: resolvedReason || BILLING_UNAVAILABLE_NOTICE,
          scenesAffected,
        }
      : null;

  return {
    visualsMap,
    summaries,
    notices,
    aiImagesUnavailable: sessionAiImagesUnavailable,
    aiImagesNotice,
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
  signal?: AbortSignal;
}): Promise<{
  visual: ResolvedSceneVisual;
  summary: MusicSceneVisualSummary;
  notice?: string;
  billingReason?: string;
}> {
  const apiKey = params.preferProceduralOnly
    ? null
    : await loadEncryptedApiKey().catch(() => null);

  const { visual, billingTriggeredNow, billingReason } = await resolveOneSceneVisual({
    scene: params.scene,
    sceneIndex: params.sceneIndex,
    plan: params.plan,
    ratio: params.ratio,
    width: params.width,
    height: params.height,
    preferProceduralOnly: Boolean(params.preferProceduralOnly) || sessionAiImagesUnavailable,
    apiKey,
    forceRegenerate: !params.scene.imageSource.startsWith('upload:'),
    promptBlobCache: new Map(),
    signal: params.signal,
  });

  const reasonOut = billingReason ?? (sessionAiImagesUnavailable ? sessionAiImagesUnavailableReason ?? undefined : undefined);

  return {
    visual,
    summary: {
      sceneId: params.scene.id,
      sourceKind: visual.sourceKind,
      ...(visual.cacheKey ? { cacheKey: visual.cacheKey } : {}),
      ...(visual.modelUsed ? { modelUsed: visual.modelUsed } : {}),
      ...(visual.thumbDataUrl ? { thumbDataUrl: visual.thumbDataUrl } : {}),
    },
    ...(billingTriggeredNow ? { notice: BILLING_UNAVAILABLE_NOTICE } : {}),
    ...(reasonOut ? { billingReason: reasonOut } : {}),
  };
}
