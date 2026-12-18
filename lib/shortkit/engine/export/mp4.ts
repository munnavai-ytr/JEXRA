import { ArrayBufferTarget, Muxer } from 'mp4-muxer';
import { checkResourceBudget } from '../budget';
import { createCompositor, type ComposeDrawOpts } from '../compose';
import { diagLog } from '../diag';
import { nextSegment, planSegments, type Heat } from '../safety';
import type { SafetyGuard } from '../safetyBrowser';
import type { SetHour } from '../sets/types';
import type { ShortScene } from '../types';
import {
  bytesEqual,
  cleanupExpiredExports,
  deleteExportJob,
  deleteExportSegments,
  getExportJob,
  getExportSegments,
  makeSegmentKey,
  saveExportJob,
  saveExportSegment,
  serializeChunkBytes,
  sortSegmentsForMux,
  type ExportJobRecord,
  type ExportSegmentRecord,
  type SerializedEncodedChunk,
} from './idb';
import {
  H264_CODEC_CANDIDATES,
  bitrateForResolution,
  createEtaTracker,
  ensureEvenSize,
  estimateFileSizeMb,
  type ExportDurationId,
  type ExportResolutionId,
} from './mp4Helpers';

export interface ExportProgress {
  frame: number;
  total: number;
  segmentIndex: number;
  totalSegments: number;
  etaSec: number;
  msPerFrame: number;
  estimatedSizeMb: number;
  codec: string;
}

export interface ExportMp4Opts {
  createScene: (scale: number) => Promise<ShortScene>;
  scale: number;
  drawOpts?: (frame: number) => ComposeDrawOpts | undefined;
  frames?: number;
  bitrate?: number;
  gentle?: boolean;
  segmentFrames?: number;
  guard?: SafetyGuard;
  resumeJobId?: string;
  jobMeta?: {
    setId: string;
    demoId: string | null;
    hour: SetHour;
    resId: ExportResolutionId;
    durationPreset: ExportDurationId;
    sky2k: boolean;
  };
  onJobCreated?: (jobId: string, totalSegments: number) => void;
  onProgress?: (p: ExportProgress) => void;
  onSegment?: (segmentIndex: number, totalSegments: number, jobId: string) => void;
  onCooling?: (secondsLeft: number, heat: Heat) => void;
  onHotPause?: (heat: Heat) => Promise<'resume' | 'cancel'>;
  onNotice?: (message: string) => void;
  onBudgetExceeded?: (reason: string) => void;
  signal?: AbortSignal;
}

export interface ExportMp4Result {
  jobId: string;
  blob: Blob;
  codec: string;
  width: number;
  height: number;
  frames: number;
  fps: number;
  bitrate: number;
  elapsedMs: number;
  resumed: boolean;
  notice?: string;
}

const MAX_ENCODE_QUEUE = 6;

export function isWebCodecsMp4Supported(): boolean {
  return (
    typeof VideoEncoder !== 'undefined' &&
    typeof VideoFrame !== 'undefined' &&
    typeof EncodedVideoChunk !== 'undefined'
  );
}

async function selectSupportedH264Config(
  width: number,
  height: number,
  bitrate: number,
  framerate: number
): Promise<{ codec: string; hardwareAcceleration: 'prefer-hardware' | 'no-preference' }> {
  const hwModes: ('prefer-hardware' | 'no-preference')[] = [
    'prefer-hardware',
    'no-preference',
  ];

  for (const hardwareAcceleration of hwModes) {
    for (const codec of H264_CODEC_CANDIDATES) {
      try {
        const res = await VideoEncoder.isConfigSupported({
          codec,
          width,
          height,
          bitrate,
          framerate,
          hardwareAcceleration,
        });
        if (res.supported) {
          return { codec, hardwareAcceleration };
        }
      } catch {
        // try next codec
      }
    }
  }

  throw new Error(
    `No supported H.264 WebCodecs profile for ${width}×${height} @ ${framerate} fps (tried ${H264_CODEC_CANDIDATES.join(', ')}).`
  );
}

const sleep = (ms: number) =>
  new Promise<void>((resolve) => {
    window.setTimeout(resolve, ms);
  });

function throwIfAborted(signal?: AbortSignal) {
  if (signal?.aborted) {
    const err = new Error('Export cancelled');
    err.name = 'AbortError';
    throw err;
  }
}

export async function exportMp4(opts: ExportMp4Opts): Promise<ExportMp4Result> {
  if (!isWebCodecsMp4Supported()) {
    throw new Error(
      'WebCodecs H.264 export is unavailable in this browser (requires HTTPS and WebCodecs support).'
    );
  }
  throwIfAborted(opts.signal);

  const startTime = performance.now();
  const gentle = opts.gentle !== false;
  const segmentFrames = Math.max(15, opts.segmentFrames ?? 60);
  let scene: ShortScene | null = null;
  let activeEncoder: VideoEncoder | null = null;
  let wakeLock: { release?: () => Promise<void> } | null = null;
  let encodeCanvas: HTMLCanvasElement | null = null;
  let ownEncodeCanvas = false;

  try {
    await cleanupExpiredExports();

    try {
      const nav = navigator as Navigator & {
        wakeLock?: { request: (type: 'screen') => Promise<{ release: () => Promise<void> }> };
      };
      wakeLock = (await nav.wakeLock?.request('screen')) ?? null;
    } catch {
      wakeLock = null;
    }

    scene = await opts.createScene(opts.scale);
    throwIfAborted(opts.signal);
    await scene.load();
    throwIfAborted(opts.signal);

    const comp = createCompositor(scene, opts.scale);
    const { width, height } = ensureEvenSize(comp.width, comp.height);
    const total = Math.max(1, Math.min(scene.frames, opts.frames ?? scene.frames));
    const fps = scene.fps;
    const bitrate = bitrateForResolution(height, opts.bitrate);
    const estimatedSizeMb = estimateFileSizeMb(total, fps, bitrate);

    const selected = await selectSupportedH264Config(width, height, bitrate, fps);
    throwIfAborted(opts.signal);

    if (comp.canvas.width !== width || comp.canvas.height !== height) {
      encodeCanvas = document.createElement('canvas');
      encodeCanvas.width = width;
      encodeCanvas.height = height;
      ownEncodeCanvas = true;
    } else {
      encodeCanvas = comp.canvas;
    }
    const encodeCtx = ownEncodeCanvas ? encodeCanvas.getContext('2d') : null;

    const segments = planSegments(total, segmentFrames);
    const jobId = opts.resumeJobId || `mp4-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;

    let jobRecord: ExportJobRecord | null = null;
    let resumed = false;
    let notice: string | undefined;

    if (opts.resumeJobId) {
      const existing = await getExportJob(opts.resumeJobId);
      if (existing && existing.config.totalFrames === total && existing.config.width === width && existing.config.height === height) {
        jobRecord = existing;
        resumed = existing.completedSegments.length > 0;
      }
    }

    if (!jobRecord) {
      jobRecord = {
        jobId,
        createdAt: Date.now(),
        updatedAt: Date.now(),
        config: {
          setId: opts.jobMeta?.setId ?? scene.id,
          demoId: opts.jobMeta?.demoId ?? null,
          hour: opts.jobMeta?.hour ?? 'afternoon',
          resId: opts.jobMeta?.resId ?? '360p',
          durationPreset:
            opts.jobMeta?.durationPreset ??
            (total <= 60 ? '2s' : total === 300 ? '10s' : 'full'),
          scale: opts.scale,
          width,
          height,
          bitrate,
          fps,
          totalFrames: total,
          gentle,
          sky2k: opts.jobMeta?.sky2k ?? false,
        },
        codec: selected.codec,
        decoderDescription: null,
        totalSegments: segments.length,
        completedSegments: [],
      };
      await saveExportJob(jobRecord);
    }

    opts.onJobCreated?.(jobRecord.jobId, segments.length);
    diagLog('export', resumed ? 'Resuming MP4 export' : 'Starting MP4 export', {
      jobId: jobRecord.jobId,
      width,
      height,
      totalFrames: total,
      segments: segments.length,
      gentle,
      resumed,
    });

    const eta = createEtaTracker(10);
    const frameDurationUs = Math.round(1_000_000 / fps);
    const completedSet = new Set<number>(jobRecord.completedSegments);
    let completedFramesCount = 0;
    for (const seg of segments) {
      if (completedSet.has(seg.index)) {
        completedFramesCount += seg.count;
      }
    }

    while (true) {
      const seg = nextSegment(segments, completedSet);
      if (!seg) break;

      throwIfAborted(opts.signal);

      const segChunks: SerializedEncodedChunk[] = [];
      let segDecoderDesc: ArrayBuffer | null = null;
      let encoderError: Error | null = null;

      const encoder = new VideoEncoder({
        output: (chunk, meta) => {
          const buf = new ArrayBuffer(chunk.byteLength);
          chunk.copyTo(buf);
          segChunks.push({
            type: chunk.type,
            timestamp: chunk.timestamp,
            duration: chunk.duration ?? frameDurationUs,
            data: buf,
          });
          if (!segDecoderDesc && meta?.decoderConfig?.description) {
            segDecoderDesc = serializeChunkBytes(meta.decoderConfig.description);
          }
        },
        error: (err) => {
          encoderError = err instanceof Error ? err : new Error(String(err));
        },
      });
      activeEncoder = encoder;

      encoder.configure({
        codec: selected.codec,
        width,
        height,
        bitrate,
        framerate: fps,
        hardwareAcceleration: selected.hardwareAcceleration,
      });

      for (let f = seg.f0; f <= seg.f1; f++) {
        throwIfAborted(opts.signal);
        if (encoderError) throw encoderError;

        while (encoder.encodeQueueSize > MAX_ENCODE_QUEUE) {
          throwIfAborted(opts.signal);
          if (encoderError) throw encoderError;
          await sleep(8);
        }

        const fStart = performance.now();
        comp.draw(f, opts.drawOpts?.(f));

        if (encodeCtx) {
          encodeCtx.clearRect(0, 0, width, height);
          encodeCtx.drawImage(comp.canvas, 0, 0, width, height);
        }

        const timestamp = Math.round((f * 1_000_000) / fps);
        const videoFrame = new VideoFrame(encodeCanvas, {
          timestamp,
          duration: frameDurationUs,
        });

        try {
          const relIdx = f - seg.f0;
          encoder.encode(videoFrame, { keyFrame: relIdx === 0 || relIdx % fps === 0 });
        } finally {
          videoFrame.close();
        }

        const frameElapsed = performance.now() - fStart;
        opts.guard?.report(frameElapsed);
        completedFramesCount++;

        if (completedFramesCount % 10 === 0) {
          const budget = checkResourceBudget(scene.stats());
          if (!budget.ok) {
            const msg = `${budget.reason}. Stopped to protect the phone. Press Reset engine.`;
            diagLog('budget', msg, {
              textures: budget.textures,
              geometries: budget.geometries,
              frame: f,
            });
            opts.onBudgetExceeded?.(msg);
            throw new Error(msg);
          }
        }

        const remainingFrames = Math.max(0, total - completedFramesCount);
        const { avgFrameMs, etaSec } = eta.push(frameElapsed, remainingFrames);

        opts.onProgress?.({
          frame: completedFramesCount,
          total,
          segmentIndex: seg.index,
          totalSegments: segments.length,
          etaSec,
          msPerFrame: avgFrameMs,
          estimatedSizeMb,
          codec: selected.codec,
        });

        await sleep(gentle ? 1 : 0);
      }

      throwIfAborted(opts.signal);
      if (encoderError) throw encoderError;

      await encoder.flush();
      if (encoderError) throw encoderError;

      if (encoder.state !== 'closed') {
        encoder.close();
      }
      activeEncoder = null;

      // Verify AVCC decoderConfig.description consistency across resumed segments
      if (
        resumed &&
        jobRecord.decoderDescription &&
        segDecoderDesc &&
        !bytesEqual(jobRecord.decoderDescription, segDecoderDesc)
      ) {
        await deleteExportSegments(jobRecord.jobId);
        completedSet.clear();
        completedFramesCount = 0;
        resumed = false;
        jobRecord.decoderDescription = segDecoderDesc;
        jobRecord.completedSegments = [];
        jobRecord.updatedAt = Date.now();
        await saveExportJob(jobRecord);
        notice = 'Video encoder config changed after resume — restarted export cleanly from segment 1.';
        opts.onNotice?.(notice);
        continue;
      }

      if (!jobRecord.decoderDescription && segDecoderDesc) {
        jobRecord.decoderDescription = segDecoderDesc;
      }

      const segRecord: ExportSegmentRecord = {
        key: makeSegmentKey(jobRecord.jobId, seg.index),
        jobId: jobRecord.jobId,
        segmentIndex: seg.index,
        f0: seg.f0,
        f1: seg.f1,
        chunks: segChunks,
        decoderDescription: segDecoderDesc,
        createdAt: Date.now(),
      };
      await saveExportSegment(segRecord);

      completedSet.add(seg.index);
      jobRecord.completedSegments = Array.from(completedSet).sort((a, b) => a - b);
      jobRecord.updatedAt = Date.now();
      await saveExportJob(jobRecord);

      opts.onSegment?.(seg.index + 1, segments.length, jobRecord.jobId);
      diagLog('export', 'Saved export segment', {
        jobId: jobRecord.jobId,
        segment: seg.index + 1,
        totalSegments: segments.length,
      });

      // Gentle duty-cycle burst cooldown between segments (not needed after the final segment)
      if (gentle && opts.guard && nextSegment(segments, completedSet) !== null) {
        await opts.guard.burst({
          signal: opts.signal,
          onCoolingTick: opts.onCooling,
          onHotPause: opts.onHotPause,
        });
      }
    }

    throwIfAborted(opts.signal);

    // Final ordered muxing from IndexedDB segments
    const savedSegments = sortSegmentsForMux(await getExportSegments(jobRecord.jobId));
    const muxDescription =
      jobRecord.decoderDescription ??
      savedSegments.find((s) => s.decoderDescription)?.decoderDescription ??
      undefined;

    const target = new ArrayBufferTarget();
    const muxer = new Muxer({
      target,
      video: {
        codec: 'avc',
        width,
        height,
        frameRate: fps,
      },
      fastStart: 'in-memory',
      firstTimestampBehavior: 'strict',
    });

    let globalChunkIndex = 0;
    for (const seg of savedSegments) {
      for (const serialized of seg.chunks) {
        const chunk = new EncodedVideoChunk({
          type: serialized.type,
          timestamp: serialized.timestamp,
          duration: serialized.duration,
          data: serialized.data,
        });

        const meta: EncodedVideoChunkMetadata | undefined =
          globalChunkIndex === 0
            ? {
                decoderConfig: {
                  codec: selected.codec,
                  codedWidth: width,
                  codedHeight: height,
                  description: muxDescription,
                },
              }
            : undefined;

        muxer.addVideoChunk(chunk, meta);
        globalChunkIndex++;
      }
    }

    muxer.finalize();
    const blob = new Blob([target.buffer], { type: 'video/mp4' });

    // Clean up completed IDB job & segments
    await deleteExportJob(jobRecord.jobId);

    const elapsedMs = performance.now() - startTime;
    diagLog('export', 'Finished MP4 export', {
      jobId: jobRecord.jobId,
      frames: total,
      bytes: blob.size,
      elapsedMs: Math.round(elapsedMs),
    });

    return {
      jobId: jobRecord.jobId,
      blob,
      codec: selected.codec,
      width,
      height,
      frames: total,
      fps,
      bitrate,
      elapsedMs,
      resumed,
      notice,
    };
  } catch (err) {
    const e = err as { name?: string; message?: string };
    diagLog(
      e?.name === 'AbortError' ? 'export' : 'error',
      e?.name === 'AbortError'
        ? 'Export aborted'
        : `Export failed: ${e?.message ?? String(err)}`
    );
    throw err;
  } finally {
    if (activeEncoder && activeEncoder.state !== 'closed') {
      try {
        activeEncoder.close();
      } catch {
        // ignore close failure
      }
    }
    if (ownEncodeCanvas && encodeCanvas) {
      encodeCanvas.width = 0;
      encodeCanvas.height = 0;
    }
    if (scene) {
      scene.dispose();
    }
    if (wakeLock?.release) {
      try {
        await wakeLock.release();
      } catch {
        // ignore wakeLock release failure
      }
    }
  }
}
