/// <reference lib="webworker" />

import { ArrayBufferTarget, Muxer } from 'mp4-muxer';
import type { SceneDocument } from '@/lib/sceneSchema';
import type { ExportPhase } from '@/lib/types';
import {
  AnyImageSource,
  createRendererCache,
  renderFrame,
} from '@/src/lib/renderer';

import type { PreEncodedMp4Audio } from '@/lib/audio/mixer';
import type { CaptionSettings } from '@/lib/captions/types';
import {
  drawCaptionOverlay,
  resolveCaptionTimeline,
} from '@/lib/captions/captionOverlay';
import type { VoiceTimeline } from '@/lib/sync/voiceTimeline';
import type { MusicExportWorkerPayload } from '@/lib/music/types';
import { ensureMusicRendererFontsLoaded } from '@/lib/musicRender/fonts';
import { createMusicRenderer } from '@/lib/musicRender/renderer';
import type { MusicRendererInstance } from '@/lib/musicRender/types';
import {
  computeAverageZoneLuminance,
  type ResolvedSceneVisual,
} from '@/services/images/imageProvider';

export interface WorkerStartMessage {
  type: 'start';
  sceneDoc?: SceneDocument;
  renderPort?: MessagePort;
  codeVideoMeta?: {
    totalDuration: number;
  };
  musicExport?: MusicExportWorkerPayload;
  videoDuration?: number;
  preEncodedAudio?: PreEncodedMp4Audio;
  captionSettings?: CaptionSettings;
  timeline?: VoiceTimeline;
  width: number;
  height: number;
  fps: number;
  lowEndMode: boolean;
  codecConfig: VideoEncoderConfig;
  imageEntries: { id: string; bitmap: ImageBitmap }[];
}

export interface WorkerCancelMessage {
  type: 'cancel';
}

export type WorkerInboundMessage = WorkerStartMessage | WorkerCancelMessage;

export type WorkerOutboundMessage =
  | {
      type: 'progress';
      currentFrame: number;
      totalFrames: number;
      etaSec: number;
    }
  | {
      type: 'done';
      buffer: ArrayBuffer;
      avgFrameMs?: number;
      totalExportMs?: number;
    }
  | {
      type: 'cancelled';
    }
  | {
      type: 'error';
      phase: ExportPhase;
      frameIndex: number;
      errorName: string;
      message: string;
    };

class WorkerPhaseError extends Error {
  phase: ExportPhase;
  frameIndex: number;
  errorName: string;

  constructor(phase: ExportPhase, frameIndex: number, errorName: string, message: string) {
    super(message);
    this.name = errorName;
    this.phase = phase;
    this.frameIndex = frameIndex;
    this.errorName = errorName;
  }
}

function toWorkerPhaseError(
  phase: ExportPhase,
  frameIndex: number,
  err: unknown
): WorkerPhaseError {
  if (err instanceof WorkerPhaseError) return err;
  if (err instanceof Error) {
    return new WorkerPhaseError(phase, frameIndex, err.name || 'Error', err.message || String(err));
  }
  return new WorkerPhaseError(phase, frameIndex, 'Error', String(err || 'Unknown worker error'));
}

let cancelled = false;
let activeReject: ((err: Error) => void) | null = null;

async function tryLoadWorkerFonts(): Promise<void> {
  if (typeof navigator !== 'undefined' && !navigator.onLine) return;
  const fontSet = (self as unknown as { fonts?: FontFaceSet }).fonts;
  if (!fontSet || typeof FontFace === 'undefined') return;

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 3500);
    const cssUrl =
      'https://fonts.googleapis.com/css2?family=Atma:wght@400;500;600;700&family=Hind+Siliguri:wght@600;700&family=Inter:wght@400;600;700;800&family=Noto+Naskh+Arabic:wght@400;600;700&family=Noto+Sans+Bengali:wght@400;600;700;800&family=Noto+Sans+Devanagari:wght@400;600;700&display=swap';
    const res = await fetch(cssUrl, { signal: controller.signal });
    clearTimeout(timer);
    if (!res.ok) return;
    const css = await res.text();

    const blocks = css.matchAll(/@font-face\s*\{([^}]+)\}/g);
    const loads: Promise<FontFace>[] = [];
    for (const match of blocks) {
      const body = match[1];
      const familyMatch = body.match(/font-family:\s*['"]?([^;'"]+)['"]?/i);
      const weightMatch = body.match(/font-weight:\s*(\d+)/i);
      const styleMatch = body.match(/font-style:\s*([a-z]+)/i);
      const rangeMatch = body.match(/unicode-range:\s*([^;]+)/i);
      const urlMatch = body.match(/url\((https:\/\/[^)]+\.woff2)\)/i);
      if (familyMatch && urlMatch) {
        const ff = new FontFace(familyMatch[1].trim(), `url(${urlMatch[1]})`, {
          weight: weightMatch ? weightMatch[1] : '400',
          style: styleMatch ? styleMatch[1] : 'normal',
          ...(rangeMatch ? { unicodeRange: rangeMatch[1].trim() } : {}),
        });
        fontSet.add(ff);
        loads.push(ff.load());
      }
      if (loads.length >= 96) break;
    }
    await Promise.allSettled(loads);
    if ('ready' in fontSet) {
      await fontSet.ready.catch(() => undefined);
    }
  } catch {
    // Fallback cleanly to built-in system fonts when offline
  }
}

function waitInterruptible(ms: number): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => {
      if (activeReject === onInterrupt) activeReject = null;
      resolve();
    }, ms);
    const onInterrupt = (err: Error) => {
      clearTimeout(timer);
      if (activeReject === onInterrupt) activeReject = null;
      reject(err);
    };
    activeReject = onInterrupt;
  });
}

self.onmessage = async (event: MessageEvent<WorkerInboundMessage>) => {
  const msg = event.data;
  if (msg.type === 'cancel') {
    cancelled = true;
    activeReject?.(new DOMException('Export cancelled', 'AbortError'));
    activeReject = null;
    return;
  }

  if (msg.type !== 'start') return;
  cancelled = false;
  activeReject = null;

  const {
    sceneDoc,
    renderPort,
    codeVideoMeta,
    musicExport,
    videoDuration,
    preEncodedAudio,
    captionSettings,
    timeline,
    width,
    height,
    fps,
    lowEndMode,
    codecConfig,
    imageEntries,
  } = msg;
  const imageMap = new Map<string, AnyImageSource>();
  for (const entry of imageEntries) {
    imageMap.set(entry.id, entry.bitmap);
  }

  let musicRenderer: MusicRendererInstance | null = null;

  let encoder: VideoEncoder | null = null;
  let currentPhase: ExportPhase = 'configure';
  let currentFrameIndex = -1;
  let encoderError: Error | null = null;

  let portSeq = 0;
  const portPending = new Map<
    number,
    {
      resolve: (bitmap: ImageBitmap) => void;
      reject: (err: Error) => void;
      timer: ReturnType<typeof setTimeout>;
    }
  >();

  const rejectAllPortRequests = (err: Error) => {
    for (const [reqId, entry] of portPending.entries()) {
      clearTimeout(entry.timer);
      entry.reject(err);
      portPending.delete(reqId);
    }
  };

  if (renderPort) {
    renderPort.onmessage = (ev: MessageEvent<Record<string, unknown>>) => {
      const data = ev.data;
      if (!data || data.type === 'sandbox-ready') return;
      const reqId = typeof data.reqId === 'number' ? data.reqId : -1;
      const entry = portPending.get(reqId);
      if (!entry) return;
      portPending.delete(reqId);
      clearTimeout(entry.timer);

      if (data.type === 'frame' && data.bitmap) {
        entry.resolve(data.bitmap as ImageBitmap);
        return;
      }
      const errMsg =
        typeof data.message === 'string' && data.message
          ? data.message
          : 'Sandbox render failed during export.';
      entry.reject(new WorkerPhaseError('encode', currentFrameIndex, 'SandboxRenderError', errMsg));
    };
    renderPort.start();
  }

  try {
    currentPhase = 'configure';
    if (musicExport) {
      await ensureMusicRendererFontsLoaded();
    } else {
      await tryLoadWorkerFonts();
    }

    if (cancelled) {
      self.postMessage({ type: 'cancelled' } satisfies WorkerOutboundMessage);
      return;
    }

    if (!renderPort && !sceneDoc && !musicExport) {
      throw new WorkerPhaseError(
        'configure',
        -1,
        'MissingSourceError',
        'No scene document, music plan, or sandbox render port provided to export worker.'
      );
    }

    if (typeof OffscreenCanvas === 'undefined') {
      throw new WorkerPhaseError(
        'configure',
        -1,
        'UnsupportedError',
        'OffscreenCanvas is not supported in this browser worker.'
      );
    }
    if (typeof VideoEncoder === 'undefined') {
      throw new WorkerPhaseError(
        'configure',
        -1,
        'UnsupportedError',
        'VideoEncoder is not available in this browser worker.'
      );
    }

    const canvas = new OffscreenCanvas(width, height);
    const ctx = canvas.getContext('2d', { alpha: false });
    if (!ctx) {
      throw new WorkerPhaseError(
        'configure',
        -1,
        'CanvasError',
        'Could not acquire 2D context on OffscreenCanvas.'
      );
    }

    const musicBitmapKeysBySceneIdx: Array<string | null> = [];
    const lastSceneUsingKey = new Map<string, number>();
    const closedMusicBitmapKeys = new Set<string>();

    if (musicExport) {
      // Compute 16x16 zone luminance once per deduplicated bitmap before entering frame loop
      const sampleCanvas = new OffscreenCanvas(16, 16);
      const sampleCtx = sampleCanvas.getContext('2d');
      const visualsMap = new Map<string, ResolvedSceneVisual>();
      const lumCache = new Map<string, { top: number; middle: number; bottom: number }>();

      for (let sIdx = 0; sIdx < musicExport.plan.scenes.length; sIdx++) {
        const scene = musicExport.plan.scenes[sIdx];
        const cacheMatch = musicExport.sceneVisualSummaries?.find(
          (sm) => sm.sceneId === scene.id
        )?.cacheKey;
        const lookupKey = imageMap.has(scene.id)
          ? scene.id
          : imageMap.has(scene.imageSource)
            ? scene.imageSource
            : cacheMatch && imageMap.has(cacheMatch)
              ? cacheMatch
              : null;

        musicBitmapKeysBySceneIdx.push(lookupKey);
        if (lookupKey) {
          lastSceneUsingKey.set(lookupKey, sIdx);
          const bmp = imageMap.get(lookupKey) as ImageBitmap | undefined;
          let avgZoneLum = lumCache.get(lookupKey);
          if (!avgZoneLum) {
            avgZoneLum = { top: 0.25, middle: 0.25, bottom: 0.25 };
            if (bmp && sampleCtx) {
              sampleCtx.clearRect(0, 0, 16, 16);
              sampleCtx.drawImage(bmp, 0, 0, 16, 16);
              const pixels = sampleCtx.getImageData(0, 0, 16, 16).data;
              avgZoneLum = computeAverageZoneLuminance(pixels, 16, 16);
            }
            lumCache.set(lookupKey, avgZoneLum);
          }
          if (bmp) {
            visualsMap.set(scene.id, {
              sceneId: scene.id,
              sourceKind: scene.imageSource.startsWith('upload:') ? 'upload' : 'ai',
              avgZoneLum,
              surface: bmp,
              width,
              height,
            });
          }
        }
      }

      musicRenderer = createMusicRenderer({
        plan: musicExport.plan,
        analysis: musicExport.analysis,
        beatMultiplier: musicExport.beatMultiplier,
        lyricTiming: musicExport.lyricTiming,
        lyricLanguage: musicExport.lyricLanguage,
        width,
        height,
        visualsMap,
        lowEndMode: musicExport.lowEndMode || lowEndMode,
        durationOverrideSec: musicExport.durationSec,
      });
    }

    const baseVideoDuration = Math.max(
      0.5,
      videoDuration ??
        (musicExport
          ? musicExport.durationSec
          : renderPort
            ? codeVideoMeta?.totalDuration || 30
            : sceneDoc!.scenes.reduce((acc, s) => acc + s.duration, 0))
    );
    const totalDuration = musicExport
      ? baseVideoDuration
      : Math.max(
          baseVideoDuration,
          renderPort ? codeVideoMeta?.totalDuration || baseVideoDuration : baseVideoDuration,
          preEncodedAudio?.durationSec ?? 0
        );
    const effectiveTimeline = musicExport
      ? undefined
      : resolveCaptionTimeline({
          timeline,
          sceneDoc,
          durationSec: totalDuration,
        });
    const totalFrames = Math.max(1, Math.ceil(totalDuration * fps));
    const frameDurationUs = Math.max(1, Math.round(1_000_000 / fps));
    const keyframeInterval = Math.max(1, Math.round(fps * 2));
    const maxQueueSize = lowEndMode ? 2 : 4;

    const requestSandboxFrameBitmap = (frameIdx: number, timeSec: number): Promise<ImageBitmap> => {
      if (!renderPort) {
        return Promise.reject(
          new WorkerPhaseError('encode', frameIdx, 'PortError', 'Sandbox render port missing.')
        );
      }
      const reqId = ++portSeq;
      return new Promise<ImageBitmap>((resolve, reject) => {
        const timer = setTimeout(() => {
          portPending.delete(reqId);
          if (activeReject === onInterrupt) activeReject = null;
          reject(
            new WorkerPhaseError(
              'encode',
              frameIdx,
              'TimeoutError',
              `Frame ${frameIdx} render timed out in sandbox (5000ms).`
            )
          );
        }, 5000);

        const onInterrupt = (err: Error) => {
          if (portPending.delete(reqId)) {
            clearTimeout(timer);
            reject(err);
          }
        };
        activeReject = onInterrupt;

        portPending.set(reqId, {
          resolve: (bmp) => {
            if (activeReject === onInterrupt) activeReject = null;
            resolve(bmp);
          },
          reject: (err) => {
            if (activeReject === onInterrupt) activeReject = null;
            reject(err);
          },
          timer,
        });

        try {
          renderPort.postMessage({
            type: 'render',
            reqId,
            timeSec,
            width,
            height,
            duration: baseVideoDuration,
            fps,
            frameIndex: frameIdx,
          });
        } catch (err) {
          portPending.delete(reqId);
          clearTimeout(timer);
          if (activeReject === onInterrupt) activeReject = null;
          reject(toWorkerPhaseError('encode', frameIdx, err));
        }
      });
    };

    const muxer = new Muxer({
      target: new ArrayBufferTarget(),
      video: {
        codec: 'avc',
        width,
        height,
        frameRate: fps,
      },
      ...(preEncodedAudio
        ? {
            audio: {
              codec: preEncodedAudio.codec,
              numberOfChannels: preEncodedAudio.numberOfChannels,
              sampleRate: preEncodedAudio.sampleRate,
            },
          }
        : {}),
      fastStart: 'in-memory',
      firstTimestampBehavior: 'offset',
    });

    const failFromCallback = (err: unknown) => {
      const wrapped = toWorkerPhaseError(currentPhase, currentFrameIndex, err);
      if (!encoderError) {
        encoderError = wrapped;
      }
      activeReject?.(wrapped);
      activeReject = null;
    };

    encoder = new VideoEncoder({
      output: (chunk, meta) => {
        try {
          muxer.addVideoChunk(chunk, meta);
        } catch (err) {
          failFromCallback(err);
        }
      },
      error: (err) => {
        failFromCallback(err);
      },
    });

    try {
      encoder.configure(codecConfig);
    } catch (err) {
      throw toWorkerPhaseError('configure', -1, err);
    }

    if (encoderError) {
      throw encoderError;
    }

    currentPhase = 'encode';
    const cache = createRendererCache();
    const startMs = performance.now();
    let lastProgressReportMs = 0;

    for (let i = 0; i < totalFrames; i++) {
      currentFrameIndex = i;

      if (cancelled) {
        self.postMessage({ type: 'cancelled' } satisfies WorkerOutboundMessage);
        return;
      }

      if (encoderError) {
        throw encoderError;
      }

      // Respect VideoEncoder backpressure (tighter queue threshold in low-end mode)
      while (encoder.encodeQueueSize >= maxQueueSize) {
        if (cancelled) {
          self.postMessage({ type: 'cancelled' } satisfies WorkerOutboundMessage);
          return;
        }
        if (encoderError) {
          throw encoderError;
        }
        await waitInterruptible(4);
      }

      if (cancelled) {
        self.postMessage({ type: 'cancelled' } satisfies WorkerOutboundMessage);
        return;
      }
      if (encoderError) {
        throw encoderError;
      }

      const rawTimeSec = i / fps;
      const timeSec =
        rawTimeSec >= baseVideoDuration
          ? Math.max(0, baseVideoDuration - 0.001)
          : rawTimeSec;
      if (musicRenderer && musicExport) {
        musicRenderer.renderFrame(ctx, timeSec);

        // Slow-device detection on long (>90s) 30fps music exports after warmup
        if (totalDuration > 90 && fps >= 28 && i === 44) {
          const avgMs = musicRenderer.getMetrics().avgFrameMs;
          if (avgMs > 125) {
            throw new WorkerPhaseError(
              'encode',
              i,
              'SlowDeviceFpsStepdown',
              `Average frame time (${avgMs.toFixed(1)}ms) is slow at ${fps}fps; stepping down to 24fps.`
            );
          }
        }

        // Progressively close bitmaps from scenes strictly behind active transition window
        const curSceneIdx = musicExport.plan.scenes.findIndex(
          (s) => timeSec >= s.start && timeSec < s.end
        );
        if (curSceneIdx > 1) {
          for (const [key, lastIdx] of lastSceneUsingKey.entries()) {
            if (lastIdx < curSceneIdx - 1 && !closedMusicBitmapKeys.has(key)) {
              closedMusicBitmapKeys.add(key);
              const bmp = imageMap.get(key) as ImageBitmap | undefined;
              try {
                bmp?.close();
              } catch {
                // Ignore
              }
            }
          }
        }
      } else if (musicRenderer) {
        musicRenderer.renderFrame(ctx, timeSec);
      } else if (renderPort) {
        const bitmap = await requestSandboxFrameBitmap(i, timeSec);
        try {
          ctx.fillStyle = '#09090b';
          ctx.fillRect(0, 0, width, height);
          ctx.drawImage(bitmap, 0, 0, width, height);
        } finally {
          try {
            bitmap.close();
          } catch {
            // Ignore bitmap close error
          }
        }
      } else if (sceneDoc) {
        renderFrame(ctx, sceneDoc, timeSec, width, height, {
          images: imageMap,
          cache,
          lowEndMode,
        });
      }

      if (!musicRenderer) {
        const captionDuration = Math.max(
          baseVideoDuration,
          totalDuration,
          effectiveTimeline?.duration ?? 0
        );
        const captionTimeSec =
          rawTimeSec >= captionDuration ? Math.max(0, captionDuration - 0.001) : rawTimeSec;
        drawCaptionOverlay(ctx, {
          width,
          height,
          t: captionTimeSec,
          timeline: effectiveTimeline,
          captions: captionSettings,
        });
      }

      const timestampUs = Math.trunc((i * 1_000_000) / fps);
      const isKeyFrame = i % keyframeInterval === 0;
      const frame = new VideoFrame(canvas, {
        timestamp: timestampUs,
        duration: frameDurationUs,
      });

      try {
        encoder.encode(frame, { keyFrame: isKeyFrame });
      } finally {
        try {
          frame.close();
        } catch {
          // Ignore frame close errors
        }
      }

      if (encoderError) {
        throw encoderError;
      }

      const now = performance.now();
      if (now - lastProgressReportMs >= 60 || i === totalFrames - 1) {
        lastProgressReportMs = now;
        const elapsedSec = (now - startMs) / 1000;
        const framesDone = i + 1;
        const rate = framesDone / Math.max(0.05, elapsedSec);
        const remainingFrames = totalFrames - framesDone;
        const etaSec = remainingFrames > 0 ? Math.max(0, remainingFrames / rate) : 0;

        self.postMessage({
          type: 'progress',
          currentFrame: framesDone,
          totalFrames,
          etaSec,
        } satisfies WorkerOutboundMessage);
      }
    }

    currentPhase = 'flush';
    currentFrameIndex = totalFrames - 1;

    if (cancelled) {
      self.postMessage({ type: 'cancelled' } satisfies WorkerOutboundMessage);
      return;
    }
    if (encoderError) {
      throw encoderError;
    }

    await new Promise<void>((resolve, reject) => {
      let settled = false;
      const flushTimer = setTimeout(() => {
        if (settled) return;
        settled = true;
        if (activeReject === onInterrupt) activeReject = null;
        reject(
          new WorkerPhaseError(
            'flush',
            currentFrameIndex,
            'TimeoutError',
            'VideoEncoder.flush() timed out after 30 seconds.'
          )
        );
      }, 30_000);

      const onInterrupt = (err: Error) => {
        if (settled) return;
        settled = true;
        clearTimeout(flushTimer);
        if (activeReject === onInterrupt) activeReject = null;
        reject(err);
      };
      activeReject = onInterrupt;

      encoder!
        .flush()
        .then(() => {
          if (settled) return;
          settled = true;
          clearTimeout(flushTimer);
          if (activeReject === onInterrupt) activeReject = null;
          resolve();
        })
        .catch((err) => {
          if (settled) return;
          settled = true;
          clearTimeout(flushTimer);
          if (activeReject === onInterrupt) activeReject = null;
          reject(toWorkerPhaseError('flush', currentFrameIndex, err));
        });
    });

    if (cancelled) {
      self.postMessage({ type: 'cancelled' } satisfies WorkerOutboundMessage);
      return;
    }
    if (encoderError) {
      throw encoderError;
    }

    try {
      encoder.close();
    } catch {
      // Ignore close error after flush
    }
    encoder = null;

    let buffer: ArrayBuffer;
    try {
      currentPhase = 'finalize';
      if (preEncodedAudio) {
        for (const pkt of preEncodedAudio.chunks) {
          muxer.addAudioChunkRaw(
            pkt.data,
            pkt.type,
            pkt.timestamp,
            pkt.duration,
            pkt.decoderConfig
              ? {
                  decoderConfig: {
                    codec: pkt.decoderConfig.codec,
                    sampleRate: pkt.decoderConfig.sampleRate,
                    numberOfChannels: pkt.decoderConfig.numberOfChannels,
                    ...(pkt.decoderConfig.description
                      ? { description: new Uint8Array(pkt.decoderConfig.description) }
                      : {}),
                  },
                }
              : undefined
          );
        }
      }
      muxer.finalize();
      buffer = muxer.target.buffer;
    } catch (err) {
      throw toWorkerPhaseError('finalize', currentFrameIndex, err);
    }

    try {
      currentPhase = 'transfer';
      const totalExportMs = Math.round(performance.now() - startMs);
      const avgFrameMs = musicRenderer ? musicRenderer.getMetrics().avgFrameMs : undefined;
      self.postMessage(
        {
          type: 'done',
          buffer,
          ...(avgFrameMs !== undefined ? { avgFrameMs } : {}),
          totalExportMs,
        } satisfies WorkerOutboundMessage,
        [buffer]
      );
    } catch (err) {
      throw toWorkerPhaseError('transfer', currentFrameIndex, err);
    }
  } catch (err) {
    if (cancelled || (err instanceof DOMException && err.name === 'AbortError')) {
      self.postMessage({ type: 'cancelled' } satisfies WorkerOutboundMessage);
      return;
    }

    const wrapped = toWorkerPhaseError(currentPhase, currentFrameIndex, err);
    self.postMessage({
      type: 'error',
      phase: wrapped.phase,
      frameIndex: wrapped.frameIndex,
      errorName: wrapped.errorName,
      message: wrapped.message,
    } satisfies WorkerOutboundMessage);
  } finally {
    activeReject = null;
    rejectAllPortRequests(new DOMException('Export worker finished', 'AbortError'));
    if (renderPort) {
      try {
        renderPort.close();
      } catch {
        // Ignore port close error
      }
    }
    if (encoder) {
      try {
        encoder.close();
      } catch {
        // Ignore cleanup error
      }
      encoder = null;
    }
    for (const entry of imageEntries) {
      try {
        entry.bitmap.close();
      } catch {
        // Ignore bitmap cleanup error
      }
    }
    musicRenderer?.dispose();
    musicRenderer = null;
  }
};
