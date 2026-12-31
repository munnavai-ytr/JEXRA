import { getOutputDurationSec, type FrameState, type ModuleRegistry, type VideoSpec } from '@/lib/engine';
import {
  createVideoRenderer,
  drawCaptions,
  getCaptionDrawOptions,
  type AssetResolver,
  type RenderLook,
  type VideoRenderer,
} from '@/lib/render3d';
import { selectCopyStrategy, type CopyStrategyId } from '../chain';
import { ExportError } from '../errors';
import type { ExportTier } from '../plan';
import {
  classifyProbe,
  finalizeCompositeFrame,
  hexColorLuma,
  sampleGridCoords,
  sentinelCoords,
  type ProbeClassification,
  type ProbePoint,
} from '../probe';

type Composite2DContext = OffscreenCanvasRenderingContext2D | CanvasRenderingContext2D;

export interface ExportFrameSourceOptions {
  spec: VideoSpec;
  registry: ModuleRegistry;
  tier: ExportTier;
  width: number;
  height: number;
  look?: RenderLook;
  language?: string;
  assets?: AssetResolver;
  signal?: AbortSignal;
  onContextLost?: () => void;
}

export interface RenderedExportFrame {
  frameState: FrameState;
  canvas: CanvasImageSource;
  sentinelBlank: boolean | null;
}

export interface ExportFrameSource {
  readonly strategy: CopyStrategyId;
  readonly usedCachedStrategy: boolean;
  readonly fallbacks: string[];
  readonly initialProbes: {
    first: ProbeClassification;
    mid: ProbeClassification;
  };
  readonly compCanvas: OffscreenCanvas | HTMLCanvasElement;
  readonly compCtx: Composite2DContext | null;
  renderFrame(
    t: number,
    opts?: { drawCaptions?: boolean; sampleSentinel?: boolean }
  ): Promise<RenderedExportFrame>;
  syncGpu(): void;
  dispose(): void;
}

// Per-tier working copy strategy cache (in-memory for current session only)
const strategyCache = new Map<ExportTier, CopyStrategyId>();

export function getCachedCopyStrategy(tier: ExportTier): CopyStrategyId | null {
  return strategyCache.get(tier) ?? null;
}

export function setCachedCopyStrategy(tier: ExportTier, strategy: CopyStrategyId): void {
  strategyCache.set(tier, strategy);
}

export function clearCachedCopyStrategy(tier?: ExportTier): void {
  if (tier) {
    strategyCache.delete(tier);
  } else {
    strategyCache.clear();
  }
}

// Global GPU export/calibration serializer so calibration and export WebGL contexts never overlap
let gpuLockTail: Promise<void> = Promise.resolve();

export async function runSerializedGpuWork<T>(fn: () => Promise<T>): Promise<T> {
  const prev = gpuLockTail;
  let release!: () => void;
  gpuLockTail = new Promise<void>((resolve) => {
    release = resolve;
  });
  await prev;
  try {
    return await fn();
  } finally {
    release();
  }
}

/**
 * Releases a temporary WebGL canvas cleanly by forcing context loss, detaching
 * from the DOM (if attached), and zeroing its dimensions so mobile GPUs reclaim VRAM fast.
 */
export function releaseWebGLContext(canvas: HTMLCanvasElement): void {
  try {
    const gl = canvas.getContext('webgl2');
    const loseExt = gl?.getExtension('WEBGL_lose_context');
    loseExt?.loseContext();
  } catch {
    // ignore context release errors
  }

  try {
    if (canvas.parentNode) {
      canvas.parentNode.removeChild(canvas);
    }
  } catch {
    // ignore detach errors
  }

  try {
    canvas.width = 0;
    canvas.height = 0;
  } catch {
    // ignore sizing errors
  }
}

function createCompositeSurface(
  width: number,
  height: number
): { canvas: OffscreenCanvas | HTMLCanvasElement; ctx: Composite2DContext | null } {
  if (typeof OffscreenCanvas !== 'undefined') {
    const oc = new OffscreenCanvas(width, height);
    const ctx = oc.getContext('2d', { willReadFrequently: true });
    if (ctx) return { canvas: oc, ctx };
  }
  const el = document.createElement('canvas');
  el.width = width;
  el.height = height;
  return { canvas: el, ctx: el.getContext('2d', { willReadFrequently: true }) };
}

function readCompositePoints(
  ctx: Composite2DContext,
  points: readonly ProbePoint[]
): Uint8ClampedArray {
  const out = new Uint8ClampedArray(points.length * 4);
  for (let i = 0; i < points.length; i += 1) {
    const pt = points[i];
    try {
      const px = ctx.getImageData(pt.x, pt.y, 1, 1).data;
      const base = i * 4;
      out[base] = px[0];
      out[base + 1] = px[1];
      out[base + 2] = px[2];
      out[base + 3] = px[3];
    } catch {
      // leave zeros so unreadable surface classifies as blank
    }
  }
  return out;
}

function readGlPoints(
  gl: WebGL2RenderingContext,
  height: number,
  points: readonly ProbePoint[]
): Uint8ClampedArray {
  const out = new Uint8ClampedArray(points.length * 4);
  const px = new Uint8Array(4);
  gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  for (let i = 0; i < points.length; i += 1) {
    const pt = points[i];
    // GL bottom-origin Y coordinate
    const glY = Math.max(0, Math.min(height - 1, height - 1 - pt.y));
    try {
      gl.readPixels(pt.x, glY, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px);
      const base = i * 4;
      out[base] = px[0];
      out[base + 1] = px[1];
      out[base + 2] = px[2];
      out[base + 3] = px[3];
    } catch {
      // leave zeros
    }
  }
  return out;
}

function attachHiddenGlCanvas(width: number, height: number): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  canvas.setAttribute('aria-hidden', 'true');
  canvas.tabIndex = -1;
  canvas.style.position = 'fixed';
  canvas.style.left = '0';
  canvas.style.top = '0';
  canvas.style.width = '1px';
  canvas.style.height = '1px';
  canvas.style.opacity = '0.01';
  canvas.style.pointerEvents = 'none';
  canvas.style.zIndex = '-1';
  if (document.body) {
    document.body.appendChild(canvas);
  }
  return canvas;
}

interface CandidateHandle {
  strategy: CopyStrategyId;
  glCanvas: HTMLCanvasElement;
  renderer: VideoRenderer;
  compCanvas: OffscreenCanvas | HTMLCanvasElement;
  compCtx: Composite2DContext;
  copyToComposite(): Promise<void>;
  sampleGlRefAt(tFirst: number, tMid: number): {
    firstProbe: ProbeClassification;
    midProbe: ProbeClassification;
  } | null;
  dispose(): void;
}

/**
 * Builds and verifies an export WebGL -> composite 2D pipeline using the 4-strategy
 * fallback chain (`S1` attached drawImage -> `S2` detached drawImage ->
 * `S3` createImageBitmap -> `S4` gl.readPixels Y-flip), committing to the first
 * verified non-blank strategy and caching it per tier for the session.
 */
export async function createExportFrameSource(
  opts: ExportFrameSourceOptions
): Promise<ExportFrameSource> {
  const { spec, registry, tier, width, height, look = 'standard', language, assets, signal, onContextLost } =
    opts;

  if (signal?.aborted) {
    throw new ExportError('cancelled');
  }

  const probePoints = sampleGridCoords(width, height);
  const sentinelPoints = sentinelCoords(width, height);
  // Composite canvas must NOT clearRect before drawing captions (clear: false)
  const captionOpts = getCaptionDrawOptions(width, height, spec, false, language);

  const outputDurationSec = getOutputDurationSec(spec);
  const firstScene = spec.scenes[0];
  const firstSceneMid = firstScene
    ? Math.max(0, Math.min(outputDurationSec, firstScene.start + firstScene.dur * 0.5))
    : Math.min(0.5, outputDurationSec * 0.5);
  const midVideo = Math.max(0, outputDurationSec * 0.5);
  const expectedBgNonBlank = hexColorLuma(spec.palette?.bg) > 0.08;

  let latestGlRefProbes: {
    firstProbe: ProbeClassification;
    midProbe: ProbeClassification;
  } | null = null;

  const createCandidateHandle = (strategy: CopyStrategyId): CandidateHandle => {
    if (signal?.aborted) {
      throw new ExportError('cancelled');
    }

    const attached = strategy === 'S1';
    const glCanvas = attached
      ? attachHiddenGlCanvas(width, height)
      : (() => {
          const el = document.createElement('canvas');
          el.width = width;
          el.height = height;
          return el;
        })();

    const { canvas: compCanvas, ctx: compCtx } = createCompositeSurface(width, height);
    if (!compCtx) {
      releaseWebGLContext(glCanvas);
      throw new ExportError('unsupported', '2D composite canvas unavailable');
    }

    let renderer: VideoRenderer;
    try {
      renderer = createVideoRenderer({
        canvas: glCanvas,
        registry,
        quality: tier,
        look,
        assets,
      });
    } catch (err) {
      releaseWebGLContext(glCanvas);
      if ('width' in compCanvas) {
        compCanvas.width = 0;
        compCanvas.height = 0;
      }
      throw err;
    }

    const handleLost = (e: Event) => {
      e.preventDefault();
      onContextLost?.();
    };
    glCanvas.addEventListener('webglcontextlost', handleLost);

    renderer.setSpec(spec);
    renderer.resize(width, height, 1);

    let readBuf: Uint8Array | null = null;
    let putData: ImageData | null = null;
    if (strategy === 'S4') {
      readBuf = new Uint8Array(width * height * 4);
      putData = compCtx.createImageData(width, height);
    }

    const copyToComposite = async () => {
      if (strategy === 'S1' || strategy === 'S2') {
        compCtx.drawImage(glCanvas, 0, 0, width, height);
        return;
      }

      if (strategy === 'S3') {
        if (typeof createImageBitmap !== 'function') {
          throw new ExportError('unsupported', 'createImageBitmap unavailable');
        }
        const bitmap = await createImageBitmap(glCanvas);
        try {
          compCtx.drawImage(bitmap, 0, 0, width, height);
        } finally {
          bitmap.close();
        }
        return;
      }

      const gl = renderer.getContext();
      if (!gl || !readBuf || !putData) {
        throw new ExportError('context_lost');
      }
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.readPixels(0, 0, width, height, gl.RGBA, gl.UNSIGNED_BYTE, readBuf);
      const rowBytes = width * 4;
      const dst = putData.data;
      for (let y = 0; y < height; y += 1) {
        const srcRow = height - 1 - y;
        const srcStart = srcRow * rowBytes;
        dst.set(readBuf.subarray(srcStart, srcStart + rowBytes), y * rowBytes);
      }
      compCtx.putImageData(putData, 0, 0);
    };

    const sampleGlRefAt = (tFirst: number, tMid: number) => {
      const gl = renderer.getContext();
      if (!gl) return null;
      renderer.renderAt(tFirst);
      const firstSamples = readGlPoints(gl, height, probePoints);
      renderer.renderAt(tMid);
      const midSamples = readGlPoints(gl, height, probePoints);
      return {
        firstProbe: classifyProbe(firstSamples),
        midProbe: classifyProbe(midSamples),
      };
    };

    const dispose = () => {
      glCanvas.removeEventListener('webglcontextlost', handleLost);
      renderer.dispose();
      releaseWebGLContext(glCanvas);
      if ('width' in compCanvas) {
        compCanvas.width = 0;
        compCanvas.height = 0;
      }
      readBuf = null;
      putData = null;
    };

    return {
      strategy,
      glCanvas,
      renderer,
      compCanvas,
      compCtx,
      copyToComposite,
      sampleGlRefAt,
      dispose,
    };
  };

  const cachedStrategy = getCachedCopyStrategy(tier);

  const selection = await selectCopyStrategy<CandidateHandle>({
    cachedStrategy,
    onInvalidateCache: () => clearCachedCopyStrategy(tier),
    expectedBgNonBlank,
    createAndProbe: async (strategy) => {
      const handle = createCandidateHandle(strategy);
      try {
        handle.compCtx.clearRect(0, 0, width, height);
        handle.renderer.renderAt(firstSceneMid);
        await handle.copyToComposite();
        const firstProbe = classifyProbe(readCompositePoints(handle.compCtx, probePoints));

        handle.compCtx.clearRect(0, 0, width, height);
        handle.renderer.renderAt(midVideo);
        await handle.copyToComposite();
        const midProbe = classifyProbe(readCompositePoints(handle.compCtx, probePoints));

        if (firstProbe.blank && midProbe.blank && strategy !== 'S4' && !latestGlRefProbes) {
          latestGlRefProbes = handle.sampleGlRefAt(firstSceneMid, midVideo);
        }

        return { handle, firstProbe, midProbe };
      } catch (err) {
        handle.dispose();
        throw err;
      }
    },
    disposeHandle: (handle) => handle.dispose(),
    probeS4Reference: async () => latestGlRefProbes,
  });

  setCachedCopyStrategy(tier, selection.strategy);

  const active = selection.handle;
  let disposed = false;

  return {
    strategy: selection.strategy,
    usedCachedStrategy: selection.usedCached,
    fallbacks: selection.fallbacks,
    initialProbes: {
      first: selection.firstProbe,
      mid: selection.midProbe,
    },
    compCanvas: active.compCanvas,
    compCtx: active.compCtx,

    async renderFrame(
      t: number,
      frameOpts?: { drawCaptions?: boolean; sampleSentinel?: boolean }
    ): Promise<RenderedExportFrame> {
      if (disposed) {
        throw new ExportError('context_lost');
      }
      if (active.renderer.contextLost) {
        throw new ExportError('context_lost');
      }

      const wantSentinel = Boolean(frameOpts?.sampleSentinel);
      if (wantSentinel) {
        active.compCtx.clearRect(0, 0, width, height);
      }

      const frameState = active.renderer.renderAt(t);
      await active.copyToComposite();

      const { sentinelBlank } = finalizeCompositeFrame({
        ctx: active.compCtx,
        drawCaptionsFn: (ctx) => {
          if (frameOpts?.drawCaptions !== false) {
            drawCaptions(ctx, frameState.caption, captionOpts);
          }
        },
        sampleSentinel: wantSentinel,
        readSentinelProbe: (ctx) => classifyProbe(readCompositePoints(ctx, sentinelPoints)),
      });

      return {
        frameState,
        canvas: active.compCanvas as CanvasImageSource,
        sentinelBlank,
      };
    },

    syncGpu() {
      if (!disposed) {
        active.renderer.syncGpu();
      }
    },

    dispose() {
      if (disposed) return;
      disposed = true;
      active.dispose();
    },
  };
}
