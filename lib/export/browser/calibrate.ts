import { getOutputDurationSec, type ModuleRegistry, type VideoSpec } from '@/lib/engine';
import { planExport, type ExportTier } from '../plan';
import { createExportFrameSource, runSerializedGpuWork } from './frameSource';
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

/**
 * Short GPU-synced calibration for an export tier:
 * - Uses the exact verified copy-strategy frameSource (S1->S4) so copy cost is measured
 * - Renders 20 frames (first 5 discarded as warm-up) wrapped with `syncGpu()`
 * - Runs 6 test encodes via WebCodecs when supported
 * - Serializes with export GPU tasks and always disposes resources cleanly
 */
export async function calibrateExportTier(
  spec: VideoSpec,
  registry: ModuleRegistry,
  tier: ExportTier,
  signal?: AbortSignal
): Promise<CalibrationResult> {
  const outputDurationSec = getOutputDurationSec(spec);
  const plan = planExport({
    durationSec: outputDurationSec,
    fps: spec.meta.fps,
    quality: tier,
  });

  const videoSupport = await pickVideoEncoderConfig(plan);
  if (signal?.aborted) {
    return {
      supported: Boolean(videoSupport),
      msPerFrameRender: 0,
      msPerFrameEncode: 0,
      achievableFps: 0,
    };
  }

  return runSerializedGpuWork(async () => {
    if (signal?.aborted) {
      return {
        supported: Boolean(videoSupport),
        msPerFrameRender: 0,
        msPerFrameEncode: 0,
        achievableFps: 0,
      };
    }

    let source: Awaited<ReturnType<typeof createExportFrameSource>> | null = null;
    let testEncoder: VideoEncoder | null = null;

    try {
      source = await createExportFrameSource({
        spec,
        registry,
        tier,
        width: plan.width,
        height: plan.height,
        look: 'standard',
        signal,
      });

      const totalCalFrames = 20;
      const warmupFrames = 5;
      const measuredFrames = totalCalFrames - warmupFrames;
      const dur = Math.max(0.1, outputDurationSec);

      // Warm-up batch (discarded)
      for (let i = 0; i < warmupFrames; i += 1) {
        if (signal?.aborted) break;
        const t = (i / totalCalFrames) * dur;
        await source.renderFrame(t, { drawCaptions: true, sampleSentinel: false });
      }
      source.syncGpu();

      // Measured GPU-synced batch (includes exact copy strategy + caption draw cost)
      const t0 = performance.now();
      for (let i = warmupFrames; i < totalCalFrames; i += 1) {
        if (signal?.aborted) break;
        const t = (i / totalCalFrames) * dur;
        await source.renderFrame(t, { drawCaptions: true, sampleSentinel: false });
      }
      source.syncGpu();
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
            const vf = new VideoFrame(source.compCanvas as CanvasImageSource, {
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
      source?.dispose();
    }
  });
}
