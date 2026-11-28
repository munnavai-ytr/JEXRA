'use client';

import { ArrayBufferTarget, Muxer } from 'mp4-muxer';
import { getDimensionsForAspect, SceneDocument } from '@/lib/sceneSchema';
import { VideoFps, VideoResolution } from '@/lib/types';
import {
  createRendererCache,
  ensureRendererFontsLoaded,
  preloadSceneImageBitmaps,
  preloadSceneImages,
  renderFrame,
} from '@/src/lib/renderer';
import { saveExportedVideo } from '@/lib/cryptoVault';
import type {
  WorkerOutboundMessage,
  WorkerStartMessage,
} from '@/workers/mp4Export.worker';

export type ExportEngineKind = 'webcodecs' | 'mediarecorder';

export interface ExportProgress {
  engine: ExportEngineKind;
  isRealtimeFallback: boolean;
  percent: number;
  currentFrame: number;
  totalFrames: number;
  etaSec: number;
  width: number;
  height: number;
  fps: number;
  statusMessage: string;
}

export interface ExportResult {
  exportId: string;
  blob: Blob;
  filename: string;
  mimeType: string;
  sizeBytes: number;
  width: number;
  height: number;
  fps: number;
  duration: number;
  engine: ExportEngineKind;
}

export interface ExportOptions {
  projectId?: string;
  sceneDoc: SceneDocument;
  resolution: VideoResolution;
  fps: VideoFps;
  lowEndMode: boolean;
  signal: AbortSignal;
  onProgress: (progress: ExportProgress) => void;
}

function toEvenDimension(val: number): number {
  return Math.max(2, Math.floor(val / 2) * 2);
}

function getBitrateForResolution(res: VideoResolution): number {
  switch (res) {
    case '480p':
      return 1_800_000;
    case '1080p':
      return 8_000_000;
    case '720p':
    default:
      return 4_000_000;
  }
}

function sanitizeFilename(title: string, ext: string): string {
  const clean = title
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48);
  return `${clean || 'jexra-video'}.${ext}`;
}

async function findSupportedH264Config(
  width: number,
  height: number,
  fps: number,
  bitrate: number
): Promise<VideoEncoderConfig | null> {
  if (typeof VideoEncoder === 'undefined' || typeof VideoEncoder.isConfigSupported !== 'function') {
    return null;
  }

  // Try High, Main, and Baseline H.264 profiles across levels 4.2 -> 3.0
  const codecs =
    Math.max(width, height) > 1280
      ? [
          'avc1.64002a', // High L4.2
          'avc1.640028', // High L4.0
          'avc1.4d002a', // Main L4.2
          'avc1.4d0028', // Main L4.0
          'avc1.420028', // Baseline L4.0
          'avc1.4d001f', // Main L3.1
          'avc1.42001f', // Baseline L3.1
        ]
      : [
          'avc1.4d001f', // Main L3.1
          'avc1.42001f', // Baseline L3.1
          'avc1.64001f', // High L3.1
          'avc1.42E01E', // Constrained Baseline L3.0
          'avc1.640028', // High L4.0
          'avc1.4d0028', // Main L4.0
        ];

  for (const codec of codecs) {
    const candidate: VideoEncoderConfig = {
      codec,
      width,
      height,
      bitrate,
      framerate: fps,
      avc: { format: 'avc' },
    };

    try {
      const result = await VideoEncoder.isConfigSupported(candidate);
      if (result.supported) {
        return result.config ?? candidate;
      }
    } catch {
      // Try next profile
    }
  }

  return null;
}

async function encodeViaWorker(
  sceneDoc: SceneDocument,
  width: number,
  height: number,
  fps: number,
  codecConfig: VideoEncoderConfig,
  signal: AbortSignal,
  onProgress: (progress: ExportProgress) => void
): Promise<Blob> {
  const bitmapsMap = await preloadSceneImageBitmaps(sceneDoc);
  const imageEntries: { id: string; bitmap: ImageBitmap }[] = [];
  const transferables: Transferable[] = [];

  for (const [id, bitmap] of bitmapsMap.entries()) {
    imageEntries.push({ id, bitmap });
    transferables.push(bitmap);
  }

  return new Promise<Blob>((resolve, reject) => {
    let worker: Worker;
    try {
      worker = new Worker(new URL('../workers/mp4Export.worker.ts', import.meta.url), {
        type: 'module',
      });
    } catch (err) {
      for (const entry of imageEntries) {
        try {
          entry.bitmap.close();
        } catch {
          // Ignore
        }
      }
      reject(err instanceof Error ? err : new Error('Worker creation failed.'));
      return;
    }

    let settled = false;

    const cleanup = () => {
      signal.removeEventListener('abort', onAbort);
      worker.terminate();
    };

    const onAbort = () => {
      if (settled) return;
      settled = true;
      try {
        worker.postMessage({ type: 'cancel' });
      } catch {
        // Ignore
      }
      cleanup();
      reject(new DOMException('Export cancelled', 'AbortError'));
    };

    if (signal.aborted) {
      onAbort();
      return;
    }

    signal.addEventListener('abort', onAbort, { once: true });

    worker.onmessage = (event: MessageEvent<WorkerOutboundMessage>) => {
      if (settled) return;
      const msg = event.data;

      if (msg.type === 'progress') {
        const pct = Math.min(99, Math.round((msg.currentFrame / msg.totalFrames) * 100));
        onProgress({
          engine: 'webcodecs',
          isRealtimeFallback: false,
          percent: pct,
          currentFrame: msg.currentFrame,
          totalFrames: msg.totalFrames,
          etaSec: msg.etaSec,
          width,
          height,
          fps,
          statusMessage: 'Encoding H.264 MP4 frames in background worker...',
        });
        return;
      }

      if (msg.type === 'done') {
        settled = true;
        cleanup();
        resolve(new Blob([msg.buffer], { type: 'video/mp4' }));
        return;
      }

      if (msg.type === 'cancelled') {
        settled = true;
        cleanup();
        reject(new DOMException('Export cancelled', 'AbortError'));
        return;
      }

      if (msg.type === 'error') {
        settled = true;
        cleanup();
        reject(new Error(msg.message));
      }
    };

    worker.onerror = (err) => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(new Error(err.message || 'Background export worker failed.'));
    };

    const startPayload: WorkerStartMessage = {
      type: 'start',
      sceneDoc,
      width,
      height,
      fps,
      codecConfig,
      imageEntries,
    };

    worker.postMessage(startPayload, transferables);
  });
}

async function encodeViaMainThreadWebCodecs(
  sceneDoc: SceneDocument,
  width: number,
  height: number,
  fps: number,
  codecConfig: VideoEncoderConfig,
  signal: AbortSignal,
  onProgress: (progress: ExportProgress) => void
): Promise<Blob> {
  await ensureRendererFontsLoaded();
  const images = await preloadSceneImages(sceneDoc);

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d', { alpha: false });
  if (!ctx) {
    throw new Error('Could not create 2D canvas context for export.');
  }

  const totalDuration = Math.max(
    0.5,
    sceneDoc.scenes.reduce((acc, s) => acc + s.duration, 0)
  );
  const totalFrames = Math.max(1, Math.ceil(totalDuration * fps));
  const frameDurationUs = Math.round(1_000_000 / fps);

  const muxer = new Muxer({
    target: new ArrayBufferTarget(),
    video: {
      codec: 'avc',
      width,
      height,
      frameRate: fps,
    },
    fastStart: 'in-memory',
    firstTimestampBehavior: 'offset',
  });

  let encoderError: Error | null = null;
  const encoder = new VideoEncoder({
    output: (chunk, meta) => {
      muxer.addVideoChunk(chunk, meta);
    },
    error: (err) => {
      encoderError = err instanceof Error ? err : new Error(String(err));
    },
  });

  encoder.configure(codecConfig);
  const cache = createRendererCache();
  const startMs = performance.now();

  try {
    for (let i = 0; i < totalFrames; i++) {
      if (signal.aborted) {
        throw new DOMException('Export cancelled', 'AbortError');
      }
      if (encoderError) throw encoderError;

      while (encoder.encodeQueueSize >= 4) {
        if (signal.aborted) throw new DOMException('Export cancelled', 'AbortError');
        if (encoderError) throw encoderError;
        await new Promise((resolve) => setTimeout(resolve, 4));
      }

      const t = i / fps;
      renderFrame(ctx, sceneDoc, t, width, height, { images, cache });

      const frame = new VideoFrame(canvas, {
        timestamp: Math.round((i * 1_000_000) / fps),
        duration: frameDurationUs,
      });

      encoder.encode(frame, { keyFrame: i % (fps * 2) === 0 });
      frame.close();

      if (i % 4 === 0 || i === totalFrames - 1) {
        const elapsedSec = (performance.now() - startMs) / 1000;
        const rate = (i + 1) / Math.max(0.05, elapsedSec);
        const etaSec = Math.max(0, (totalFrames - (i + 1)) / rate);
        onProgress({
          engine: 'webcodecs',
          isRealtimeFallback: false,
          percent: Math.min(99, Math.round(((i + 1) / totalFrames) * 100)),
          currentFrame: i + 1,
          totalFrames,
          etaSec,
          width,
          height,
          fps,
          statusMessage: 'Encoding H.264 MP4 frames...',
        });
        // Yield to UI thread so Cancel button stays responsive
        await new Promise((resolve) => setTimeout(resolve, 0));
      }
    }

    await encoder.flush();
    if (encoderError) throw encoderError;
    muxer.finalize();
    return new Blob([muxer.target.buffer], { type: 'video/mp4' });
  } finally {
    try {
      encoder.close();
    } catch {
      // Ignore close errors
    }
  }
}

function pickMediaRecorderMimeType(): string {
  if (typeof MediaRecorder === 'undefined') return '';
  const candidates = [
    'video/mp4;codecs=avc1',
    'video/mp4',
    'video/webm;codecs=vp9',
    'video/webm;codecs=vp8',
    'video/webm',
  ];
  for (const mime of candidates) {
    if (MediaRecorder.isTypeSupported(mime)) return mime;
  }
  return '';
}

async function encodeViaMediaRecorderFallback(
  sceneDoc: SceneDocument,
  width: number,
  height: number,
  fps: number,
  bitrate: number,
  signal: AbortSignal,
  onProgress: (progress: ExportProgress) => void
): Promise<{ blob: Blob; mimeType: string }> {
  if (typeof MediaRecorder === 'undefined') {
    throw new Error('Neither WebCodecs nor MediaRecorder is supported in this browser.');
  }

  await ensureRendererFontsLoaded();
  const images = await preloadSceneImages(sceneDoc);

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d', { alpha: false });
  if (!ctx || typeof canvas.captureStream !== 'function') {
    throw new Error('Canvas stream capture is not supported in this browser.');
  }

  const totalDuration = Math.max(
    0.5,
    sceneDoc.scenes.reduce((acc, s) => acc + s.duration, 0)
  );
  const totalFrames = Math.max(1, Math.ceil(totalDuration * fps));

  const mimeType = pickMediaRecorderMimeType();
  const stream = canvas.captureStream(fps);
  const recorder = new MediaRecorder(
    stream,
    mimeType ? { mimeType, videoBitsPerSecond: bitrate } : { videoBitsPerSecond: bitrate }
  );

  const chunks: BlobPart[] = [];
  recorder.ondataavailable = (e) => {
    if (e.data && e.data.size > 0) chunks.push(e.data);
  };

  const cache = createRendererCache();
  renderFrame(ctx, sceneDoc, 0, width, height, { images, cache });

  return new Promise<{ blob: Blob; mimeType: string }>((resolve, reject) => {
    let rafId = 0;
    let settled = false;

    const cleanup = () => {
      if (rafId) cancelAnimationFrame(rafId);
      signal.removeEventListener('abort', onAbort);
      stream.getTracks().forEach((t) => t.stop());
    };

    const onAbort = () => {
      if (settled) return;
      settled = true;
      try {
        if (recorder.state !== 'inactive') recorder.stop();
      } catch {
        // Ignore
      }
      cleanup();
      reject(new DOMException('Export cancelled', 'AbortError'));
    };

    if (signal.aborted) {
      onAbort();
      return;
    }

    signal.addEventListener('abort', onAbort, { once: true });

    recorder.onerror = () => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(new Error('Real-time MediaRecorder fallback failed while recording canvas.'));
    };

    recorder.onstop = () => {
      if (settled) return;
      settled = true;
      cleanup();
      const outType = recorder.mimeType || mimeType || 'video/webm';
      resolve({
        blob: new Blob(chunks, { type: outType }),
        mimeType: outType,
      });
    };

    recorder.start(250);
    const startMs = performance.now();
    const minIntervalMs = 1000 / fps;
    let lastDrawMs = 0;

    const step = (now: number) => {
      if (settled || signal.aborted) return;

      const elapsedSec = (now - startMs) / 1000;
      if (now - lastDrawMs >= minIntervalMs - 2) {
        lastDrawMs = now;
        const clamped = Math.min(totalDuration, elapsedSec);
        renderFrame(ctx, sceneDoc, clamped, width, height, { images, cache });

        const currentFrame = Math.min(totalFrames, Math.max(1, Math.round(clamped * fps)));
        const percent = Math.min(99, Math.round((clamped / totalDuration) * 100));
        const etaSec = Math.max(0, totalDuration - clamped);

        onProgress({
          engine: 'mediarecorder',
          isRealtimeFallback: true,
          percent,
          currentFrame,
          totalFrames,
          etaSec,
          width,
          height,
          fps,
          statusMessage:
            'WebCodecs H.264 unavailable — recording in real time via MediaRecorder...',
        });
      }

      if (elapsedSec >= totalDuration) {
        renderFrame(ctx, sceneDoc, totalDuration - 0.001, width, height, { images, cache });
        if (recorder.state !== 'inactive') {
          recorder.stop();
        }
        return;
      }

      rafId = requestAnimationFrame(step);
    };

    rafId = requestAnimationFrame(step);
  });
}

export async function exportSceneToVideo(options: ExportOptions): Promise<ExportResult> {
  const { projectId, sceneDoc, resolution, fps, lowEndMode, signal, onProgress } = options;

  // Enforce Low-end mode caps: max 720p and max 24fps
  const effectiveResolution: VideoResolution =
    lowEndMode && resolution === '1080p' ? '720p' : resolution;
  const effectiveFps: VideoFps = lowEndMode ? 24 : fps;

  const rawDims = getDimensionsForAspect(sceneDoc.meta.aspect, effectiveResolution);
  const width = toEvenDimension(rawDims.width);
  const height = toEvenDimension(rawDims.height);
  const bitrate = getBitrateForResolution(effectiveResolution);

  const totalDuration = Math.max(
    0.5,
    sceneDoc.scenes.reduce((acc, s) => acc + s.duration, 0)
  );
  const totalFrames = Math.max(1, Math.ceil(totalDuration * effectiveFps));

  const h264Config = await findSupportedH264Config(width, height, effectiveFps, bitrate);

  let blob: Blob;
  let mimeType = 'video/mp4';
  let engine: ExportEngineKind = 'webcodecs';

  if (h264Config) {
    onProgress({
      engine: 'webcodecs',
      isRealtimeFallback: false,
      percent: 0,
      currentFrame: 0,
      totalFrames,
      etaSec: totalDuration,
      width,
      height,
      fps: effectiveFps,
      statusMessage: 'Initializing H.264 WebCodecs encoder...',
    });

    try {
      if (typeof Worker !== 'undefined' && typeof OffscreenCanvas !== 'undefined') {
        blob = await encodeViaWorker(
          sceneDoc,
          width,
          height,
          effectiveFps,
          h264Config,
          signal,
          onProgress
        );
      } else {
        blob = await encodeViaMainThreadWebCodecs(
          sceneDoc,
          width,
          height,
          effectiveFps,
          h264Config,
          signal,
          onProgress
        );
      }
    } catch (workerErr) {
      if (workerErr instanceof DOMException && workerErr.name === 'AbortError') {
        throw workerErr;
      }
      // Fallback to main-thread WebCodecs if Worker fails due to CSP/bundler
      try {
        blob = await encodeViaMainThreadWebCodecs(
          sceneDoc,
          width,
          height,
          effectiveFps,
          h264Config,
          signal,
          onProgress
        );
      } catch (webcodecsErr) {
        if (webcodecsErr instanceof DOMException && webcodecsErr.name === 'AbortError') {
          throw webcodecsErr;
        }
        engine = 'mediarecorder';
        const fallback = await encodeViaMediaRecorderFallback(
          sceneDoc,
          width,
          height,
          effectiveFps,
          bitrate,
          signal,
          onProgress
        );
        blob = fallback.blob;
        mimeType = fallback.mimeType;
      }
    }
  } else {
    engine = 'mediarecorder';
    onProgress({
      engine: 'mediarecorder',
      isRealtimeFallback: true,
      percent: 0,
      currentFrame: 0,
      totalFrames,
      etaSec: totalDuration,
      width,
      height,
      fps: effectiveFps,
      statusMessage:
        'WebCodecs H.264 unavailable — recording in real time via MediaRecorder...',
    });
    const fallback = await encodeViaMediaRecorderFallback(
      sceneDoc,
      width,
      height,
      effectiveFps,
      bitrate,
      signal,
      onProgress
    );
    blob = fallback.blob;
    mimeType = fallback.mimeType;
  }

  const ext = mimeType.includes('webm') ? 'webm' : 'mp4';
  const filename = sanitizeFilename(sceneDoc.meta.title, ext);
  const exportId = `exp_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;

  onProgress({
    engine,
    isRealtimeFallback: engine === 'mediarecorder',
    percent: 100,
    currentFrame: totalFrames,
    totalFrames,
    etaSec: 0,
    width,
    height,
    fps: effectiveFps,
    statusMessage: 'Saving export to IndexedDB...',
  });

  if (projectId) {
    await saveExportedVideo({
      id: exportId,
      projectId,
      title: sceneDoc.meta.title,
      filename,
      mimeType,
      sizeBytes: blob.size,
      width,
      height,
      fps: effectiveFps,
      duration: totalDuration,
      engine,
      createdAt: new Date().toISOString(),
      blob,
    });
  }

  return {
    exportId,
    blob,
    filename,
    mimeType,
    sizeBytes: blob.size,
    width,
    height,
    fps: effectiveFps,
    duration: totalDuration,
    engine,
  };
}
