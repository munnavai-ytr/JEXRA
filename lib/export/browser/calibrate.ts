import type { ModuleRegistry, VideoSpec } from '@/lib/engine';
import { createVideoRenderer, drawCaptions, getCaptionDrawOptions } from '@/lib/render3d';
import { planExport, type ExportTier } from '../plan';
import { pickVideoEncoderConfig } from './support';

export interface MeasuredTierTimings {
  msPerFrameRender: number;
  msPerFrameEncode: number;
  achievableFps: number;
}

export interface CalibrationResult extends MeasuredTierTimings {
  supported: boolean;
}

// Module-level in-memory cache (no persistence) updated after calibrations & real exports
const measuredCache = new Map<ExportTier, MeasuredTierTimings>();

export function getCachedExportTimings(tier: ExportTier): MeasuredTierTimings | null {
  return measuredCache.get(tier) ?? null;
}

export function recordExportTimings(
  tier: ExportTier,
  msPerFrameRender: number,
  msPerFrameEncode: number
): void {
  if (!Number.isFinite(msPerFrameRender) || msPerFrameRender < 0) return;
  const enc = Number.isFinite(msPerFrameEncode) && msPerFrameEncode >= 0 ? msPerFrameEncode : 0;
  const total = msPerFrameRender + enc;
  measuredCache.set(tier, {
    msPerFrameRender,
    msPerFrameEncode: enc,
    achievableFps: total > 0 ? 1000 / total : 0,
  });
}

function createCompositeCanvas(width: number, height: number): {
  canvas: OffscreenCanvas | HTMLCanvasElement;
  ctx: OffscreenCanvasRenderingContext2D | CanvasRenderingContext2D | null;
  isOffscreen: boolean;
} {
  if (typeof OffscreenCanvas !== 'undefined') {
    const oc = new OffscreenCanvas(width, height);
    return { canvas: oc, ctx: oc.getContext('2d'), isOffscreen: true };
  }
  const el = document.createElement('canvas');
  el.width = width;
  el.height = height;
  return { canvas: el, ctx: el.getContext('2d'), isOffscreen: false };
}

/**
 * Short GPU-synced calibration for an export tier:
 * - Renders 20 frames on a dedicated hidden export renderer (first 5 discarded as warm-up)
 * - Calls `syncGpu()` around the measured 15-frame batch
 * - Runs 6 test encodes via WebCodecs when supported
 * - Always disposes renderer and encoder
 */
export async function calibrateExportTier(
  spec: VideoSpec,
  registry: ModuleRegistry,
  tier: ExportTier,
  signal?: AbortSignal
): Promise<CalibrationResult> {
  const plan = planExport({
    durationSec: spec.meta.durationSec,
    fps: spec.meta.fps,
    quality: tier,
  });

  const videoSupport = await pickVideoEncoderConfig(plan);
  if (signal?.aborted) {
    return { supported: Boolean(videoSupport), msPerFrameRender: 0, msPerFrameEncode: 0, achievableFps: 0 };
  }

  const glCanvas = document.createElement('canvas');
  glCanvas.width = plan.width;
  glCanvas.height = plan.height;
  let renderer: ReturnType<typeof createVideoRenderer> | null = null;
  let testEncoder: VideoEncoder | null = null;

  try {
    renderer = createVideoRenderer({
      canvas: glCanvas,
      registry,
      quality: tier,
      look: 'standard',
    });
    renderer.setSpec(spec);
    renderer.resize(plan.width, plan.height, 1);

    const { canvas: compCanvas, ctx: compCtx } = createCompositeCanvas(plan.width, plan.height);
    const captionOpts = getCaptionDrawOptions(plan.width, plan.height, spec);

    const totalCalFrames = 20;
    const warmupFrames = 5;
    const measuredFrames = totalCalFrames - warmupFrames;
    const dur = Math.max(0.1, spec.meta.durationSec);

    // Warm-up batch (discarded)
    for (let i = 0; i < warmupFrames; i += 1) {
      if (signal?.aborted) break;
      const t = (i / totalCalFrames) * dur;
      const frame = renderer.renderAt(t);
      if (compCtx) {
        compCtx.drawImage(glCanvas, 0, 0, plan.width, plan.height);
        drawCaptions(compCtx, frame.caption, captionOpts);
      }
    }
    renderer.syncGpu();

    // Measured GPU-synced batch
    const t0 = performance.now();
    for (let i = warmupFrames; i < totalCalFrames; i += 1) {
      if (signal?.aborted) break;
      const t = (i / totalCalFrames) * dur;
      const frame = renderer.renderAt(t);
      if (compCtx) {
        compCtx.drawImage(glCanvas, 0, 0, plan.width, plan.height);
        drawCaptions(compCtx, frame.caption, captionOpts);
      }
    }
    renderer.syncGpu();
    const renderElapsedMs = Math.max(0, performance.now() - t0);
    const msPerFrameRender = renderElapsedMs / measuredFrames;

    // 6 test encodes via WebCodecs (only if supported)
    let msPerFrameEncode = 6;
    if (videoSupport && !signal?.aborted) {
      try {
        let encError: unknown = null;
        testEncoder = new VideoEncoder({
          output: () => {},
          error: (e) => {
            encError = e;
          },
        });
        testEncoder.configure(videoSupport.config);

        const encFrames = 6;
        const e0 = performance.now();
        for (let i = 0; i < encFrames; i += 1) {
          if (signal?.aborted || encError) break;
          const vf = new VideoFrame(compCanvas as CanvasImageSource, {
            timestamp: i * plan.frameDurationUs,
            duration: plan.frameDurationUs,
          });
          try {
            testEncoder.encode(vf, { keyFrame: i === 0 });
          } finally {
            vf.close();
          }
        }
        await testEncoder.flush();
        if (!encError) {
          msPerFrameEncode = Math.max(0.5, (performance.now() - e0) / encFrames);
        }
      } catch {
        // Fallback encode estimate if test encode rejects
        msPerFrameEncode = tier === 'high' ? 14 : tier === 'medium' ? 8 : 5;
      }
    }

    const totalMs = msPerFrameRender + msPerFrameEncode;
    const achievableFps = totalMs > 0 ? 1000 / totalMs : 0;

    if (!signal?.aborted) {
      recordExportTimings(tier, msPerFrameRender, msPerFrameEncode);
    }

    return {
      supported: Boolean(videoSupport),
      msPerFrameRender,
      msPerFrameEncode,
      achievableFps,
    };
  } catch {
    return {
      supported: Boolean(videoSupport),
      msPerFrameRender: tier === 'high' ? 35 : tier === 'medium' ? 18 : 12,
      msPerFrameEncode: tier === 'high' ? 14 : tier === 'medium' ? 8 : 5,
      achievableFps: tier === 'high' ? 20 : 38,
    };
  } finally {
    const enc: VideoEncoder | null = testEncoder;
    if (enc) {
      try {
        if (enc.state !== 'closed') enc.close();
      } catch {
        // ignore
      }
    }
    renderer?.dispose();
    glCanvas.width = 0;
    glCanvas.height = 0;
  }
}
