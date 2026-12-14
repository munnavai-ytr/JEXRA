'use client';

import { ArrayBufferTarget, Muxer } from 'mp4-muxer';
import { isThreeVideoCode } from '@/lib/codeVideo/codeValidator';
import type { GeneratedVideoCode } from '@/lib/codeVideo/types';
import {
  loadApprovedCodeVideoImageBitmaps,
  SandboxVideoHost,
} from '@/lib/codeVideo/sandboxHost';
import { getDimensionsForAspect, SceneDocument } from '@/lib/sceneSchema';
import { ExportErrorInfo, ExportPhase, VideoFps, VideoResolution } from '@/lib/types';
import {
  createRendererCache,
  ensureRendererFontsLoaded,
  preloadSceneImageBitmaps,
  preloadSceneImages,
  renderFrame,
} from '@/src/lib/renderer';
import { saveExportedVideo } from '@/lib/cryptoVault';
import {
  hasPlayableProjectVoice,
  loadMusicBlob,
  loadProjectAudioSettings,
} from '@/lib/audio/audioStore';
import { extractSceneStartTimes } from '@/lib/audio/sfx';
import {
  createAudioFallbackWav,
  createWebAudioContext,
  decodeAudioBytes,
  encodeAudioForMp4,
  mixProjectAudioOffline,
  type PreEncodedMp4Audio,
} from '@/lib/audio/mixer';
import type {
  WorkerOutboundMessage,
  WorkerStartMessage,
} from '@/workers/mp4Export.worker';
import {
  type CaptionSettings,
  normalizeCaptionSettings,
} from '@/lib/captions/types';
import {
  drawCaptionOverlay,
  resolveCaptionTimeline,
} from '@/lib/captions/captionOverlay';
import type { VoiceTimeline } from '@/lib/sync/voiceTimeline';
import type { MusicExportSource, MusicRatio } from '@/lib/music/types';
import { ensureMusicRendererFontsLoaded } from '@/lib/musicRender/fonts';
import { createMusicRenderer } from '@/lib/musicRender/renderer';
import type { MusicRendererInstance } from '@/lib/musicRender/types';
import {
  resolveSceneVisuals,
  type ResolvedSceneVisual,
} from '@/services/images/imageProvider';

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
  attempt: number;
  totalAttempts: number;
  attemptLabel: string;
  lastFailureReason?: string;
  attemptErrors: ExportErrorInfo[];
  hasAudio?: boolean;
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
  attemptUsed: number;
  attemptErrors: ExportErrorInfo[];
  hasAudio?: boolean;
  audioFallbackWavBlob?: Blob;
  audioFallbackNotice?: string;
  avgFrameMs?: number;
  totalExportMs?: number;
  musicProceduralFallbackScenes?: number;
}

export interface ExportOptions {
  projectId?: string;
  sceneDoc?: SceneDocument | null;
  videoCode?: GeneratedVideoCode | null;
  musicExport?: MusicExportSource | null;
  captionSettings?: Partial<CaptionSettings> | null;
  timeline?: VoiceTimeline | null;
  resolution: VideoResolution;
  fps: VideoFps;
  lowEndMode: boolean;
  signal: AbortSignal;
  onProgress: (progress: ExportProgress) => void;
  onError?: (err: ExportErrorInfo) => void;
}

export interface DiagnosticDeviceInfo {
  userAgent: string;
  hardwareConcurrency: number | null;
  deviceMemory: number | null;
  chosenConfig: VideoEncoderConfig | null;
  isConfigSupported: {
    supported: boolean;
    config?: VideoEncoderConfig;
    error?: string;
  };
}

export interface DiagnosticExportResult {
  success: boolean;
  failingPhase: ExportPhase | null;
  frameIndex: number | null;
  errorName: string | null;
  errorMessage: string | null;
  timeTakenMs: number;
  engine: ExportEngineKind | null;
  attemptUsed: number | null;
  outputSizeBytes: number | null;
  attemptErrors: ExportErrorInfo[];
  deviceInfo: DiagnosticDeviceInfo;
}

export class ExportPhaseError extends Error {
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

export class ExportAggregateError extends Error {
  lastError: ExportErrorInfo;
  attemptErrors: ExportErrorInfo[];

  constructor(lastError: ExportErrorInfo, attemptErrors: ExportErrorInfo[]) {
    super(
      `Export failed at ${lastError.phase} (frame ${lastError.frameIndex >= 0 ? lastError.frameIndex : 'n/a'}): ${lastError.errorName}: ${lastError.errorMessage}`
    );
    this.name = 'ExportAggregateError';
    this.lastError = lastError;
    this.attemptErrors = attemptErrors;
  }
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

export function getMusicExportDimensions(
  ratio: MusicRatio,
  quality: '720p' | '1080p' = '720p'
): { width: number; height: number } {
  const raw = getDimensionsForAspect(ratio, quality);
  return {
    width: toEvenDimension(raw.width),
    height: toEvenDimension(raw.height),
  };
}

export function sliceMusicExportToDuration(
  source: MusicExportSource,
  maxSeconds = 20
): MusicExportSource {
  const cappedDur = Math.max(3, Math.min(source.durationSec, maxSeconds));
  const slicedScenes = source.plan.scenes
    .filter((s) => s.start < cappedDur - 0.05)
    .map((s, idx, arr) => ({
      ...s,
      end: idx === arr.length - 1 ? cappedDur : Math.min(cappedDur, s.end),
    }));
  const finalScenes =
    slicedScenes.length > 0
      ? slicedScenes
      : [{ ...source.plan.scenes[0], start: 0, end: cappedDur }];
  const slicedLyrics = source.lyricTiming
    .filter((l) => l.start < cappedDur)
    .map((l) => ({
      ...l,
      end: Math.min(cappedDur, l.end),
    }));
  return {
    ...source,
    durationSec: cappedDur,
    plan: {
      ...source.plan,
      scenes: finalScenes,
    },
    lyricTiming: slicedLyrics,
  };
}

export function sanitizeFilename(title: string, ext: string): string {
  const clean = title
    .trim()
    .replace(/[^a-zA-Z0-9 ._-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 56);
  return `${clean || 'JEXRA Video'}.${ext}`;
}

function toPhaseError(
  fallbackPhase: ExportPhase,
  fallbackFrameIndex: number,
  err: unknown
): ExportPhaseError {
  if (err instanceof ExportPhaseError) return err;
  if (err instanceof Error) {
    return new ExportPhaseError(
      fallbackPhase,
      fallbackFrameIndex,
      err.name || 'Error',
      err.message || String(err)
    );
  }
  return new ExportPhaseError(
    fallbackPhase,
    fallbackFrameIndex,
    'Error',
    String(err || 'Unknown export error')
  );
}

function formatShortReason(info: ExportErrorInfo): string {
  const framePart = info.frameIndex >= 0 ? ` @ frame ${info.frameIndex}` : '';
  const msg = info.errorMessage.length > 90
    ? `${info.errorMessage.slice(0, 87)}...`
    : info.errorMessage;
  return `${info.phase}${framePart}: ${msg}`;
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

async function findSafeSoftwareH264Config(
  width: number,
  height: number,
  fps: number,
  reducedBitrate: number
): Promise<VideoEncoderConfig | null> {
  if (typeof VideoEncoder === 'undefined' || typeof VideoEncoder.isConfigSupported !== 'function') {
    return null;
  }

  // Baseline-compatible AVC profiles with software encoder preference and 40% lower bitrate
  const baselineCodecs = [
    'avc1.42001f', // Baseline L3.1
    'avc1.42E01E', // Constrained Baseline L3.0
    'avc1.420028', // Baseline L4.0
    'avc1.42001e', // Baseline L3.0
  ];

  for (const codec of baselineCodecs) {
    const candidate: VideoEncoderConfig = {
      codec,
      width,
      height,
      bitrate: reducedBitrate,
      framerate: fps,
      hardwareAcceleration: 'prefer-software',
      avc: { format: 'avc' },
    };

    try {
      const result = await VideoEncoder.isConfigSupported(candidate);
      if (result.supported) {
        return {
          ...candidate,
          ...(result.config ?? {}),
          hardwareAcceleration: 'prefer-software',
          bitrate: reducedBitrate,
        };
      }
    } catch {
      // Try next baseline profile
    }
  }

  return null;
}

interface AttemptContext {
  attempt: number;
  totalAttempts: number;
  attemptLabel: string;
  lastFailureReason?: string;
  attemptErrors: ExportErrorInfo[];
}

async function encodeViaWorker(params: {
  sceneDoc?: SceneDocument | null;
  sandboxHost?: SandboxVideoHost | null;
  musicExport?: MusicExportSource | null;
  musicVisualsMap?: Map<string, ResolvedSceneVisual> | null;
  videoDuration: number;
  totalDuration: number;
  preEncodedAudio?: PreEncodedMp4Audio;
  captionSettings?: CaptionSettings;
  timeline?: VoiceTimeline | null;
  width: number;
  height: number;
  fps: number;
  lowEndMode: boolean;
  codecConfig: VideoEncoderConfig;
  attemptCtx: AttemptContext;
  signal: AbortSignal;
  onProgress: (progress: ExportProgress) => void;
}): Promise<{ blob: Blob; avgFrameMs?: number; totalExportMs?: number }> {
  const {
    sceneDoc,
    sandboxHost,
    musicExport,
    musicVisualsMap,
    videoDuration,
    totalDuration,
    preEncodedAudio,
    captionSettings,
    timeline,
    width,
    height,
    fps,
    lowEndMode,
    codecConfig,
    attemptCtx,
    signal,
    onProgress,
  } = params;

  let imageEntries: { id: string; bitmap: ImageBitmap }[] = [];
  const transferables: Transferable[] = [];
  let renderPortForWorker: MessagePort | undefined;

  if (musicExport && musicVisualsMap) {
    try {
      // Deduplicate uploaded / cached AI bitmaps by cacheKey/imageSource so 3-4 min tracks don't clone RAM bitmaps
      const seenKeys = new Set<string>();
      for (const scene of musicExport.plan.scenes) {
        const visual = musicVisualsMap.get(scene.id);
        if (!visual?.surface) continue;
        const dedupKey = visual.cacheKey || scene.id;
        if (seenKeys.has(dedupKey)) continue;
        seenKeys.add(dedupKey);
        const bitmap = await createImageBitmap(visual.surface);
        imageEntries.push({ id: dedupKey, bitmap });
        transferables.push(bitmap);
      }
    } catch (err) {
      throw toPhaseError('configure', -1, err);
    }
  } else if (sandboxHost) {
    try {
      const channel = new MessageChannel();
      sandboxHost.handoffRenderPort(channel.port1);
      renderPortForWorker = channel.port2;
      transferables.push(channel.port2);
    } catch (err) {
      throw toPhaseError('configure', -1, err);
    }
  } else if (sceneDoc) {
    try {
      const bitmapsMap = await preloadSceneImageBitmaps(sceneDoc);
      for (const [id, bitmap] of bitmapsMap.entries()) {
        imageEntries.push({ id, bitmap });
        transferables.push(bitmap);
      }
    } catch (err) {
      throw toPhaseError('configure', -1, err);
    }
  } else {
    throw new ExportPhaseError(
      'configure',
      -1,
      'MissingSourceError',
      'No scene document, music plan, or sandbox renderer available for worker export.'
    );
  }

  return new Promise<{ blob: Blob; avgFrameMs?: number; totalExportMs?: number }>((resolve, reject) => {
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
      imageEntries = [];
      reject(toPhaseError('configure', -1, err));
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
          statusMessage: pct >= 98 ? 'Finishing MP4...' : 'Rendering frames...',
          attempt: attemptCtx.attempt,
          totalAttempts: attemptCtx.totalAttempts,
          attemptLabel: attemptCtx.attemptLabel,
          lastFailureReason: attemptCtx.lastFailureReason,
          attemptErrors: attemptCtx.attemptErrors,
        });
        return;
      }

      if (msg.type === 'done') {
        settled = true;
        cleanup();
        resolve({
          blob: new Blob([msg.buffer], { type: 'video/mp4' }),
          ...(msg.avgFrameMs !== undefined ? { avgFrameMs: msg.avgFrameMs } : {}),
          ...(msg.totalExportMs !== undefined ? { totalExportMs: msg.totalExportMs } : {}),
        });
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
        reject(
          new ExportPhaseError(
            msg.phase,
            msg.frameIndex,
            msg.errorName || 'WorkerError',
            msg.message || 'Background export worker failed.'
          )
        );
      }
    };

    worker.onerror = (err) => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(
        new ExportPhaseError(
          'transfer',
          -1,
          'WorkerError',
          err.message || 'Background export worker crashed.'
        )
      );
    };

    worker.onmessageerror = () => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(
        new ExportPhaseError(
          'transfer',
          -1,
          'MessageError',
          'Failed to deserialize message from export worker.'
        )
      );
    };

    const startPayload: WorkerStartMessage = {
      type: 'start',
      ...(sceneDoc ? { sceneDoc } : {}),
      ...(musicExport
        ? {
            musicExport: {
              plan: musicExport.plan,
              analysis: musicExport.analysis,
              beatMultiplier: musicExport.beatMultiplier,
              lyricTiming: musicExport.lyricTiming,
              lyricLanguage: musicExport.lyricLanguage,
              durationSec: musicExport.durationSec,
              lowEndMode,
              ...(musicExport.sceneVisualSummaries
                ? { sceneVisualSummaries: musicExport.sceneVisualSummaries }
                : {}),
            },
          }
        : {}),
      ...(renderPortForWorker ? { renderPort: renderPortForWorker, codeVideoMeta: { totalDuration } } : {}),
      videoDuration,
      ...(preEncodedAudio ? { preEncodedAudio } : {}),
      ...(captionSettings ? { captionSettings } : {}),
      ...(timeline ? { timeline } : {}),
      width,
      height,
      fps,
      lowEndMode,
      codecConfig,
      imageEntries,
    };

    try {
      worker.postMessage(startPayload, transferables);
    } catch (err) {
      for (const entry of imageEntries) {
        try {
          entry.bitmap.close();
        } catch {
          // Ignore
        }
      }
      if (!settled) {
        settled = true;
        cleanup();
        reject(toPhaseError('transfer', -1, err));
      }
    }
  });
}

async function encodeViaMainThreadWebCodecs(params: {
  sceneDoc?: SceneDocument | null;
  sandboxHost?: SandboxVideoHost | null;
  musicExport?: MusicExportSource | null;
  musicVisualsMap?: Map<string, ResolvedSceneVisual> | null;
  videoDuration: number;
  totalDuration: number;
  preEncodedAudio?: PreEncodedMp4Audio;
  captionSettings?: CaptionSettings;
  timeline?: VoiceTimeline | null;
  width: number;
  height: number;
  fps: number;
  lowEndMode: boolean;
  codecConfig: VideoEncoderConfig;
  attemptCtx: AttemptContext;
  signal: AbortSignal;
  onProgress: (progress: ExportProgress) => void;
}): Promise<{ blob: Blob; avgFrameMs?: number; totalExportMs?: number }> {
  const {
    sceneDoc,
    sandboxHost,
    musicExport,
    musicVisualsMap,
    videoDuration,
    totalDuration,
    preEncodedAudio,
    captionSettings,
    timeline,
    width,
    height,
    fps,
    lowEndMode,
    codecConfig,
    attemptCtx,
    signal,
    onProgress,
  } = params;
  let currentPhase: ExportPhase = 'configure';
  let currentFrameIndex = -1;
  let encoder: VideoEncoder | null = null;
  let musicRenderer: MusicRendererInstance | null = null;
  let encoderError: ExportPhaseError | null = null;
  let activeReject: ((err: Error) => void) | null = null;

  const onSignalAbort = () => {
    activeReject?.(new DOMException('Export cancelled', 'AbortError'));
    activeReject = null;
  };

  if (signal.aborted) {
    throw new DOMException('Export cancelled', 'AbortError');
  }
  signal.addEventListener('abort', onSignalAbort, { once: true });

  const waitInterruptible = (ms: number) =>
    new Promise<void>((resolve, reject) => {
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

  try {
    currentPhase = 'configure';
    if (musicExport) {
      await ensureMusicRendererFontsLoaded();
    } else {
      await ensureRendererFontsLoaded();
    }
    if (signal.aborted) throw new DOMException('Export cancelled', 'AbortError');

    if (sandboxHost) {
      await sandboxHost.reclaimHostPort();
    }
    const images =
      !musicExport && !sandboxHost && sceneDoc ? await preloadSceneImages(sceneDoc) : new Map();
    if (signal.aborted) throw new DOMException('Export cancelled', 'AbortError');

    if (musicExport && musicVisualsMap) {
      const clonedMap = new Map<string, ResolvedSceneVisual>();
      for (const [k, v] of musicVisualsMap.entries()) {
        clonedMap.set(k, { ...v, dispose: undefined });
      }
      musicRenderer = createMusicRenderer({
        plan: musicExport.plan,
        analysis: musicExport.analysis,
        beatMultiplier: musicExport.beatMultiplier,
        lyricTiming: musicExport.lyricTiming,
        lyricLanguage: musicExport.lyricLanguage,
        width,
        height,
        visualsMap: clonedMap,
        lowEndMode,
        durationOverrideSec: musicExport.durationSec,
      });
    }

    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d', { alpha: false });
    if (!ctx) {
      throw new ExportPhaseError(
        'configure',
        -1,
        'CanvasError',
        'Could not create 2D canvas context for export.'
      );
    }

    const totalFrames = Math.max(1, Math.ceil(totalDuration * fps));
    const frameDurationUs = Math.max(1, Math.round(1_000_000 / fps));
    const keyframeInterval = Math.max(1, Math.round(fps * 2));
    const maxQueueSize = lowEndMode ? 2 : 4;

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
      const wrapped = toPhaseError(currentPhase, currentFrameIndex, err);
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
      throw toPhaseError('configure', -1, err);
    }
    if (encoderError) throw encoderError;

    currentPhase = 'encode';
    const cache = createRendererCache();
    const startMs = performance.now();

    for (let i = 0; i < totalFrames; i++) {
      currentFrameIndex = i;
      if (signal.aborted) throw new DOMException('Export cancelled', 'AbortError');
      if (encoderError) throw encoderError;

      while (encoder.encodeQueueSize >= maxQueueSize) {
        if (signal.aborted) throw new DOMException('Export cancelled', 'AbortError');
        if (encoderError) throw encoderError;
        await waitInterruptible(4);
      }

      if (signal.aborted) throw new DOMException('Export cancelled', 'AbortError');
      if (encoderError) throw encoderError;

      const rawT = i / fps;
      const t = rawT >= videoDuration ? Math.max(0, videoDuration - 0.001) : rawT;
      if (musicRenderer) {
        musicRenderer.renderFrame(ctx, t);
      } else if (sandboxHost) {
        const bitmap = await sandboxHost.renderFrameBitmap({
          timeSec: t,
          width,
          height,
          duration: videoDuration,
          fps,
          frameIndex: i,
        });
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
        renderFrame(ctx, sceneDoc, t, width, height, { images, cache, lowEndMode });
      }

      if (!musicRenderer) {
        const captionDuration = Math.max(
          videoDuration,
          totalDuration,
          timeline?.duration ?? 0
        );
        const captionT =
          rawT >= captionDuration ? Math.max(0, captionDuration - 0.001) : rawT;
        drawCaptionOverlay(ctx, {
          width,
          height,
          t: captionT,
          timeline,
          captions: captionSettings,
        });
      }

      const timestampUs = Math.trunc((i * 1_000_000) / fps);
      const frame = new VideoFrame(canvas, {
        timestamp: timestampUs,
        duration: frameDurationUs,
      });

      try {
        encoder.encode(frame, { keyFrame: i % keyframeInterval === 0 });
      } finally {
        try {
          frame.close();
        } catch {
          // Ignore frame close errors
        }
      }

      if (encoderError) throw encoderError;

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
          statusMessage: 'Encoding H.264 MP4 frames (main thread)...',
          attempt: attemptCtx.attempt,
          totalAttempts: attemptCtx.totalAttempts,
          attemptLabel: attemptCtx.attemptLabel,
          lastFailureReason: attemptCtx.lastFailureReason,
          attemptErrors: attemptCtx.attemptErrors,
        });
        // Yield to UI thread so Cancel button stays responsive
        await waitInterruptible(0);
      }
    }

    currentPhase = 'flush';
    currentFrameIndex = totalFrames - 1;
    if (signal.aborted) throw new DOMException('Export cancelled', 'AbortError');
    if (encoderError) throw encoderError;

    await new Promise<void>((resolve, reject) => {
      let settled = false;
      const flushTimer = setTimeout(() => {
        if (settled) return;
        settled = true;
        if (activeReject === onInterrupt) activeReject = null;
        reject(
          new ExportPhaseError(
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
          reject(toPhaseError('flush', currentFrameIndex, err));
        });
    });

    if (signal.aborted) throw new DOMException('Export cancelled', 'AbortError');
    if (encoderError) throw encoderError;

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
      throw toPhaseError('finalize', currentFrameIndex, err);
    }

    try {
      currentPhase = 'transfer';
      return {
        blob: new Blob([buffer], { type: 'video/mp4' }),
        ...(musicRenderer ? { avgFrameMs: musicRenderer.getMetrics().avgFrameMs } : {}),
        totalExportMs: Math.round(performance.now() - startMs),
      };
    } catch (err) {
      throw toPhaseError('transfer', currentFrameIndex, err);
    }
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      throw err;
    }
    throw toPhaseError(currentPhase, currentFrameIndex, err);
  } finally {
    activeReject = null;
    signal.removeEventListener('abort', onSignalAbort);
    musicRenderer?.dispose();
    musicRenderer = null;
    if (encoder) {
      try {
        encoder.close();
      } catch {
        // Ignore close errors
      }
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

async function encodeViaMediaRecorderFallback(params: {
  sceneDoc?: SceneDocument | null;
  sandboxHost?: SandboxVideoHost | null;
  musicExport?: MusicExportSource | null;
  musicVisualsMap?: Map<string, ResolvedSceneVisual> | null;
  videoDuration: number;
  totalDuration: number;
  captionSettings?: CaptionSettings;
  timeline?: VoiceTimeline | null;
  width: number;
  height: number;
  fps: number;
  bitrate: number;
  lowEndMode: boolean;
  attemptCtx: AttemptContext;
  signal: AbortSignal;
  onProgress: (progress: ExportProgress) => void;
}): Promise<{ blob: Blob; mimeType: string; avgFrameMs?: number; totalExportMs?: number }> {
  const {
    sceneDoc,
    sandboxHost,
    musicExport,
    musicVisualsMap,
    videoDuration,
    totalDuration,
    captionSettings,
    timeline,
    width,
    height,
    fps,
    bitrate,
    lowEndMode,
    attemptCtx,
    signal,
    onProgress,
  } = params;

  if (typeof MediaRecorder === 'undefined') {
    throw new ExportPhaseError(
      'configure',
      -1,
      'UnsupportedError',
      'MediaRecorder is not supported in this browser.'
    );
  }

  let currentFrameIndex = -1;

  if (musicExport) {
    await ensureMusicRendererFontsLoaded();
  } else {
    await ensureRendererFontsLoaded();
  }
  if (signal.aborted) throw new DOMException('Export cancelled', 'AbortError');

  if (sandboxHost) {
    await sandboxHost.reclaimHostPort();
  }
  const images =
    !musicExport && !sandboxHost && sceneDoc ? await preloadSceneImages(sceneDoc) : new Map();
  if (signal.aborted) throw new DOMException('Export cancelled', 'AbortError');

  let musicRenderer: MusicRendererInstance | null = null;
  if (musicExport && musicVisualsMap) {
    const clonedMap = new Map<string, ResolvedSceneVisual>();
    for (const [k, v] of musicVisualsMap.entries()) {
      clonedMap.set(k, { ...v, dispose: undefined });
    }
    musicRenderer = createMusicRenderer({
      plan: musicExport.plan,
      analysis: musicExport.analysis,
      beatMultiplier: musicExport.beatMultiplier,
      lyricTiming: musicExport.lyricTiming,
      lyricLanguage: musicExport.lyricLanguage,
      width,
      height,
      visualsMap: clonedMap,
      lowEndMode,
      durationOverrideSec: musicExport.durationSec,
    });
  }

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d', { alpha: false });
  if (!ctx || typeof canvas.captureStream !== 'function') {
    throw new ExportPhaseError(
      'configure',
      -1,
      'UnsupportedError',
      'Canvas stream capture is not supported in this browser.'
    );
  }

  const totalFrames = Math.max(1, Math.ceil(totalDuration * fps));

  const mimeType = pickMediaRecorderMimeType();
  const stream = canvas.captureStream(fps);
  let recorder: MediaRecorder;
  try {
    recorder = new MediaRecorder(
      stream,
      mimeType ? { mimeType, videoBitsPerSecond: bitrate } : { videoBitsPerSecond: bitrate }
    );
  } catch (err) {
    stream.getTracks().forEach((t) => t.stop());
    throw toPhaseError('configure', -1, err);
  }

  const chunks: BlobPart[] = [];
  recorder.ondataavailable = (e) => {
    if (e.data && e.data.size > 0) chunks.push(e.data);
  };

  const cache = createRendererCache();
  const drawExportCanvasAtTime = async (timeSec: number, frameIndex: number) => {
    const safeT =
      timeSec >= videoDuration ? Math.max(0, videoDuration - 0.001) : timeSec;
    if (musicRenderer) {
      musicRenderer.renderFrame(ctx, safeT);
    } else if (sandboxHost) {
      const bitmap = await sandboxHost.renderFrameBitmap({
        timeSec: safeT,
        width,
        height,
        duration: videoDuration,
        fps,
        frameIndex,
      });
      try {
        ctx.fillStyle = '#09090b';
        ctx.fillRect(0, 0, width, height);
        ctx.drawImage(bitmap, 0, 0, width, height);
      } finally {
        try {
          bitmap.close();
        } catch {
          // Ignore
        }
      }
    } else if (sceneDoc) {
      renderFrame(ctx, sceneDoc, safeT, width, height, { images, cache, lowEndMode });
    }

    if (!musicRenderer) {
      const captionDuration = Math.max(
        videoDuration,
        totalDuration,
        timeline?.duration ?? 0
      );
      const captionT =
        timeSec >= captionDuration ? Math.max(0, captionDuration - 0.001) : timeSec;
      drawCaptionOverlay(ctx, {
        width,
        height,
        t: captionT,
        timeline,
        captions: captionSettings,
      });
    }
  };

  await drawExportCanvasAtTime(0, 0);

  return new Promise<{ blob: Blob; mimeType: string; avgFrameMs?: number; totalExportMs?: number }>((resolve, reject) => {
    let rafId = 0;
    let settled = false;
    const recStartMs = performance.now();

    const cleanup = () => {
      if (rafId) cancelAnimationFrame(rafId);
      signal.removeEventListener('abort', onAbort);
      stream.getTracks().forEach((t) => t.stop());
      musicRenderer?.dispose();
      musicRenderer = null;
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

    recorder.onerror = (ev) => {
      if (settled) return;
      settled = true;
      cleanup();
      const recErr = (ev as unknown as { error?: Error }).error;
      reject(
        new ExportPhaseError(
          'encode',
          currentFrameIndex,
          recErr?.name || 'MediaRecorderError',
          recErr?.message || 'Real-time MediaRecorder fallback failed while recording canvas.'
        )
      );
    };

    recorder.onstop = () => {
      if (settled) return;
      settled = true;
      const metrics = musicRenderer?.getMetrics();
      cleanup();
      try {
        const outType = recorder.mimeType || mimeType || 'video/webm';
        resolve({
          blob: new Blob(chunks, { type: outType }),
          mimeType: outType,
          ...(metrics && metrics.framesRendered > 0 ? { avgFrameMs: metrics.avgFrameMs } : {}),
          totalExportMs: Math.round(performance.now() - recStartMs),
        });
      } catch (err) {
        reject(toPhaseError('finalize', currentFrameIndex, err));
      }
    };

    try {
      recorder.start(250);
    } catch (err) {
      settled = true;
      cleanup();
      reject(toPhaseError('configure', -1, err));
      return;
    }

    const startMs = performance.now();
    const minIntervalMs = 1000 / fps;
    let lastDrawMs = 0;
    let frameBusy = false;

    const step = async (now: number) => {
      if (settled || signal.aborted) return;
      if (frameBusy) {
        rafId = requestAnimationFrame((ts) => {
          void step(ts);
        });
        return;
      }

      const elapsedSec = (now - startMs) / 1000;
      if (now - lastDrawMs >= minIntervalMs - 2) {
        lastDrawMs = now;
        const clamped = Math.min(totalDuration, elapsedSec);
        const frameIdx = Math.min(totalFrames - 1, Math.max(0, Math.floor(clamped * fps)));
        currentFrameIndex = frameIdx;

        frameBusy = true;
        try {
          await drawExportCanvasAtTime(clamped, frameIdx);
        } catch (err) {
          settled = true;
          try {
            if (recorder.state !== 'inactive') recorder.stop();
          } catch {
            // Ignore
          }
          cleanup();
          reject(toPhaseError('encode', frameIdx, err));
          return;
        } finally {
          frameBusy = false;
        }

        if (settled || signal.aborted) return;

        const currentFrame = Math.min(totalFrames, frameIdx + 1);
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
          statusMessage: 'Real-time mode, takes as long as the video — keep this tab active.',
          attempt: attemptCtx.attempt,
          totalAttempts: attemptCtx.totalAttempts,
          attemptLabel: attemptCtx.attemptLabel,
          lastFailureReason: attemptCtx.lastFailureReason,
          attemptErrors: attemptCtx.attemptErrors,
        });
      }

      if (elapsedSec >= totalDuration) {
        try {
          await drawExportCanvasAtTime(Math.max(0, totalDuration - 0.001), totalFrames - 1);
        } catch {
          // Best-effort final frame
        }
        if (recorder.state !== 'inactive') {
          recorder.stop();
        }
        return;
      }

      rafId = requestAnimationFrame((ts) => {
        void step(ts);
      });
    };

    rafId = requestAnimationFrame((ts) => {
      void step(ts);
    });
  });
}

export async function exportSceneToVideo(options: ExportOptions): Promise<ExportResult> {
  const {
    projectId,
    sceneDoc,
    videoCode,
    musicExport,
    resolution,
    fps,
    lowEndMode,
    signal,
    onProgress,
    onError,
  } = options;

  if (!musicExport && !videoCode && !sceneDoc) {
    throw new ExportPhaseError(
      'configure',
      -1,
      'MissingSourceError',
      'No music plan, generated video code, or scene document provided for export.'
    );
  }

  // Enforce Low-end mode caps: max 720p and max 24fps
  const effectiveResolution: VideoResolution =
    lowEndMode && resolution === '1080p' ? '720p' : resolution;
  let effectiveFps: VideoFps = lowEndMode ? 24 : fps;

  const activeTitle = musicExport?.title ?? videoCode?.meta.title ?? sceneDoc!.meta.title;
  const activeAspect = musicExport?.ratio ?? videoCode?.meta.aspect ?? sceneDoc!.meta.aspect;
  const rawDims = getDimensionsForAspect(activeAspect, effectiveResolution);
  const width = toEvenDimension(rawDims.width);
  const height = toEvenDimension(rawDims.height);
  const bitrate = getBitrateForResolution(effectiveResolution);

  const baseVideoDuration = Math.max(
    0.5,
    musicExport
      ? musicExport.durationSec
      : videoCode
        ? videoCode.meta.totalDuration
        : sceneDoc!.scenes.reduce((acc, s) => acc + s.duration, 0)
  );

  // Load audio: either uploaded music blob (for music videos) or optional voice + procedural SFX
  let totalDuration = baseVideoDuration;
  let mixedAudioBuffer: AudioBuffer | null = null;
  let preEncodedAudio: PreEncodedMp4Audio | undefined;
  let audioFallbackWavBlob: Blob | undefined;
  let audioFallbackNotice: string | undefined;

  if (musicExport) {
    try {
      const musicRec = await loadMusicBlob(musicExport.track.blobId);
      if (musicRec?.blob) {
        const musicBytes = await musicRec.blob.arrayBuffer();
        const decodeCtx = createWebAudioContext();
        let musicBuffer: AudioBuffer | null = null;
        if (decodeCtx) {
          try {
            musicBuffer = await decodeAudioBytes(decodeCtx, musicBytes);
          } finally {
            void decodeCtx.close().catch(() => undefined);
          }
        }
        if (musicBuffer) {
          const isTrimmed = musicBuffer.duration > totalDuration + 0.15;
          mixedAudioBuffer = await mixProjectAudioOffline({
            targetDurationSec: totalDuration,
            voiceBuffer: musicBuffer,
            voiceGain: 1.0,
            sfxEnabled: false,
            sfxStyle: 'off',
            sfxGain: 0,
            sceneStartTimes: [],
            fadeOutSec: isTrimmed ? 0.85 : 0,
          });
          if (mixedAudioBuffer) {
            const encoded = await encodeAudioForMp4(mixedAudioBuffer);
            if (encoded.supported) {
              preEncodedAudio = encoded.audio;
            } else {
              audioFallbackWavBlob = createAudioFallbackWav(mixedAudioBuffer);
              audioFallbackNotice =
                'Could not encode audio inside MP4 on this device, so a silent MP4 and separate WAV audio were created.';
            }
          }
        }
      } else {
        audioFallbackNotice =
          'The music file is stored only on the original device, so this export does not include audio.';
      }
    } catch {
      preEncodedAudio = undefined;
      audioFallbackNotice =
        'Audio encoding failed, so the video was exported without audio.';
    }
  } else {
    const audioSettings = await loadProjectAudioSettings(projectId);
    const hasVoice = hasPlayableProjectVoice(audioSettings);
    const hasSfx = audioSettings.sfxEnabled && audioSettings.sfxStyle !== 'off';

    if (hasVoice || hasSfx) {
      try {
        let voiceBuffer: AudioBuffer | null = null;
        if (hasVoice && audioSettings.voiceBytes) {
          const decodeCtx = createWebAudioContext();
          if (decodeCtx) {
            try {
              voiceBuffer = await decodeAudioBytes(decodeCtx, audioSettings.voiceBytes);
            } finally {
              void decodeCtx.close().catch(() => undefined);
            }
          }
        }
        const voiceDurationSec = hasVoice
          ? voiceBuffer?.duration ?? audioSettings.voiceDurationSec ?? 0
          : 0;
        totalDuration = Math.max(baseVideoDuration, voiceDurationSec);

        const sceneStartTimes = extractSceneStartTimes({
          videoCode,
          sceneDoc,
        });

        mixedAudioBuffer = await mixProjectAudioOffline({
          targetDurationSec: totalDuration,
          voiceBuffer,
          voiceGain: audioSettings.voiceGain,
          sfxEnabled: audioSettings.sfxEnabled,
          sfxStyle: audioSettings.sfxStyle,
          sfxGain: audioSettings.sfxGain,
          sceneStartTimes,
        });

        if (mixedAudioBuffer) {
          const encoded = await encodeAudioForMp4(mixedAudioBuffer);
          if (encoded.supported) {
            preEncodedAudio = encoded.audio;
          } else {
            audioFallbackWavBlob = createAudioFallbackWav(mixedAudioBuffer);
            audioFallbackNotice =
              'Could not encode audio inside MP4 on this device, so a silent MP4 and separate WAV audio were created.';
          }
        }
      } catch {
        preEncodedAudio = undefined;
        audioFallbackNotice =
          'Audio mixing failed, so the video was exported without audio.';
      }
    }
  }

  const hasEncodedAudio = Boolean(preEncodedAudio);
  const effectiveCaptions = normalizeCaptionSettings(options.captionSettings);
  const effectiveTimeline = musicExport
    ? undefined
    : resolveCaptionTimeline({
        timeline: options.timeline,
        videoCode,
        sceneDoc,
        durationSec: totalDuration,
      });
  let totalFrames = Math.max(1, Math.ceil(totalDuration * effectiveFps));
  const totalAttempts = 4;

  const attemptErrors: ExportErrorInfo[] = [];
  let lastFailureReason = '';

  const recordFailure = (
    attempt: number,
    attemptLabel: string,
    codec: string | undefined,
    err: unknown
  ): ExportErrorInfo => {
    const phaseErr = toPhaseError('configure', -1, err);
    const info: ExportErrorInfo = {
      phase: phaseErr.phase,
      frameIndex: phaseErr.frameIndex,
      errorName: phaseErr.errorName,
      errorMessage: phaseErr.message,
      attempt,
      attemptLabel,
      codec,
      timestamp: new Date().toISOString(),
    };
    console.error('[JEXRA Export]', {
      attempt,
      attemptLabel,
      phase: info.phase,
      frameIndex: info.frameIndex,
      errorName: info.errorName,
      errorMessage: info.errorMessage,
      codec,
      error: err,
    });
    attemptErrors.push(info);
    onError?.(info);
    lastFailureReason = formatShortReason(info);
    return info;
  };

  let blob: Blob | null = null;
  let mimeType = 'video/mp4';
  let engine: ExportEngineKind = 'webcodecs';
  let attemptUsed = 1;
  let measuredAvgFrameMs: number | undefined;
  let measuredTotalExportMs: number | undefined;

  const hasWorkerSupport =
    typeof Worker !== 'undefined' && typeof OffscreenCanvas !== 'undefined';

  let musicVisualsMap: Map<string, ResolvedSceneVisual> | null = null;
  let musicProceduralFallbackScenes = 0;
  if (musicExport) {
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
      statusMessage: 'Preparing images...',
      attempt: 1,
      totalAttempts,
      attemptLabel: 'Preparing images',
      attemptErrors: [],
      hasAudio: hasEncodedAudio,
    });
    const resolved = await resolveSceneVisuals({
      plan: musicExport.plan,
      ratio: musicExport.ratio,
      width,
      height,
      preferProceduralOnly: true,
      skipProceduralSurface: true,
      existingSummaries: musicExport.sceneVisualSummaries,
      signal,
    });
    musicVisualsMap = resolved.visualsMap;
    musicProceduralFallbackScenes = musicExport.plan.scenes.filter((sc, idx) => {
      if (sc.imageSource.startsWith('upload:')) return false;
      const sum = resolved.summaries[idx];
      return !sum || sum.sourceKind === 'procedural';
    }).length;
  }

  let sandboxHost: SandboxVideoHost | null = null;
  if (!musicExport && videoCode) {
    const enable3D =
      (videoCode.meta.renderMode ??
        (isThreeVideoCode(videoCode.code) ? '3d' : '2d')) === '3d';
    const bitmaps = await loadApprovedCodeVideoImageBitmaps(videoCode.meta.uploadedImageId);
    try {
      sandboxHost = await SandboxVideoHost.create({ enable3D });
      await sandboxHost.init(videoCode, {
        width,
        height,
        fps: effectiveFps,
        imageEntries: bitmaps,
      });
    } catch (err) {
      sandboxHost?.dispose();
      sandboxHost = null;
      for (const b of bitmaps) {
        try {
          b.bitmap.close();
        } catch {
          // Ignore
        }
      }
      const errMsg = err instanceof Error ? err.message : String(err);
      if (enable3D && sceneDoc && /3D is not supported/i.test(errMsg)) {
        recordFailure(1, 'Attempt 1 — 3D unavailable; falling back to 2D renderer', undefined, err);
      } else {
        recordFailure(1, 'Attempt 1 — Initializing rendering sandbox', undefined, err);
        throw toPhaseError('configure', -1, err);
      }
    }
  }

  const attempt1Label = 'Attempt 1 of 4 — Background worker (H.264)';

  try {
    // -------------------------------------------------------------------------
    // ATTEMPT 1: Worker with current H.264 config
    // -------------------------------------------------------------------------
    const h264Config = await findSupportedH264Config(width, height, effectiveFps, bitrate);

    if (!hasWorkerSupport) {
      recordFailure(
        1,
        attempt1Label,
        h264Config?.codec,
        new ExportPhaseError(
          'configure',
          -1,
          'UnsupportedError',
          'Web Worker or OffscreenCanvas unavailable'
        )
      );
    } else if (!h264Config) {
      recordFailure(
        1,
        attempt1Label,
        undefined,
        new ExportPhaseError(
          'configure',
          -1,
          'NotSupportedError',
          'No supported WebCodecs H.264 profile found'
        )
      );
    } else {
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
        statusMessage: 'Initializing H.264 worker encoder...',
        attempt: 1,
        totalAttempts,
        attemptLabel: attempt1Label,
        attemptErrors: [...attemptErrors],
        hasAudio: hasEncodedAudio,
      });

      try {
        const res = await encodeViaWorker({
          sceneDoc,
          sandboxHost,
          musicExport,
          musicVisualsMap,
          videoDuration: baseVideoDuration,
          totalDuration,
          preEncodedAudio,
          captionSettings: effectiveCaptions,
          timeline: effectiveTimeline,
          width,
          height,
          fps: effectiveFps,
          lowEndMode,
          codecConfig: h264Config,
          attemptCtx: {
            attempt: 1,
            totalAttempts,
            attemptLabel: attempt1Label,
            attemptErrors: [...attemptErrors],
          },
          signal,
          onProgress: (p) => onProgress({ ...p, hasAudio: hasEncodedAudio }),
        });
        blob = res.blob;
        measuredAvgFrameMs = res.avgFrameMs;
        measuredTotalExportMs = res.totalExportMs;
        attemptUsed = 1;
        engine = 'webcodecs';
      } catch (err) {
        if (err instanceof DOMException && err.name === 'AbortError') throw err;
        const phaseErr = toPhaseError('encode', -1, err);
        if (phaseErr.errorName === 'SlowDeviceFpsStepdown' && effectiveFps > 24) {
          effectiveFps = 24;
          totalFrames = Math.max(1, Math.ceil(totalDuration * effectiveFps));
          const stepdownConfig = await findSupportedH264Config(width, height, effectiveFps, bitrate);
          if (stepdownConfig) {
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
              statusMessage: 'Stepping down to 24fps for smooth device export...',
              attempt: 1,
              totalAttempts,
              attemptLabel: 'Attempt 1 of 4 — Adjusted to 24fps',
              attemptErrors: [...attemptErrors],
              hasAudio: hasEncodedAudio,
            });
            try {
              const stepRes = await encodeViaWorker({
                sceneDoc,
                sandboxHost,
                musicExport,
                musicVisualsMap,
                videoDuration: baseVideoDuration,
                totalDuration,
                preEncodedAudio,
                captionSettings: effectiveCaptions,
                timeline: effectiveTimeline,
                width,
                height,
                fps: effectiveFps,
                lowEndMode,
                codecConfig: stepdownConfig,
                attemptCtx: {
                  attempt: 1,
                  totalAttempts,
                  attemptLabel: 'Attempt 1 of 4 — Adjusted to 24fps',
                  attemptErrors: [...attemptErrors],
                },
                signal,
                onProgress: (p) => onProgress({ ...p, hasAudio: hasEncodedAudio }),
              });
              blob = stepRes.blob;
              measuredAvgFrameMs = stepRes.avgFrameMs;
              measuredTotalExportMs = stepRes.totalExportMs;
              attemptUsed = 1;
              engine = 'webcodecs';
            } catch (stepErr) {
              if (stepErr instanceof DOMException && stepErr.name === 'AbortError') throw stepErr;
              recordFailure(1, 'Attempt 1 of 4 — Adjusted to 24fps', stepdownConfig.codec, stepErr);
            }
          } else {
            recordFailure(1, attempt1Label, h264Config.codec, err);
          }
        } else {
          const msg = err instanceof Error ? err.message : String(err);
          if (sandboxHost && /3D is not supported/i.test(msg)) {
            sandboxHost.dispose();
            sandboxHost = null;
            if (!sceneDoc) {
              recordFailure(1, attempt1Label, h264Config.codec, err);
              throw toPhaseError('encode', -1, err);
            }
          }
          recordFailure(1, attempt1Label, h264Config.codec, err);
        }
      }
    }

    // -------------------------------------------------------------------------
    // ATTEMPT 2: Worker with prefer-software, baseline AVC, bitrate -40%
    // -------------------------------------------------------------------------
    const reducedBitrate = Math.max(400_000, Math.round(bitrate * 0.6));
    let safeSoftwareConfig: VideoEncoderConfig | null = null;

    if (!blob) {
      if (signal.aborted) throw new DOMException('Export cancelled', 'AbortError');
      const attempt2Label = `Attempt 2 of 4 — switching to a safer mode because: ${lastFailureReason}`;
      safeSoftwareConfig = await findSafeSoftwareH264Config(
        width,
        height,
        effectiveFps,
        reducedBitrate
      );

      if (!hasWorkerSupport) {
        recordFailure(
          2,
          attempt2Label,
          safeSoftwareConfig?.codec,
          new ExportPhaseError(
            'configure',
            -1,
            'UnsupportedError',
            'Web Worker or OffscreenCanvas unavailable'
          )
        );
      } else if (!safeSoftwareConfig) {
        recordFailure(
          2,
          attempt2Label,
          undefined,
          new ExportPhaseError(
            'configure',
            -1,
            'NotSupportedError',
            'Software baseline H.264 config unsupported'
          )
        );
      } else {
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
          statusMessage: 'Trying software baseline H.264 in worker...',
          attempt: 2,
          totalAttempts,
          attemptLabel: attempt2Label,
          lastFailureReason,
          attemptErrors: [...attemptErrors],
          hasAudio: hasEncodedAudio,
        });

        try {
          const res = await encodeViaWorker({
            sceneDoc,
            sandboxHost,
            musicExport,
            musicVisualsMap,
            videoDuration: baseVideoDuration,
            totalDuration,
            preEncodedAudio,
            captionSettings: effectiveCaptions,
            timeline: effectiveTimeline,
            width,
            height,
            fps: effectiveFps,
            lowEndMode,
            codecConfig: safeSoftwareConfig,
            attemptCtx: {
              attempt: 2,
              totalAttempts,
              attemptLabel: attempt2Label,
              lastFailureReason,
              attemptErrors: [...attemptErrors],
            },
            signal,
            onProgress: (p) => onProgress({ ...p, hasAudio: hasEncodedAudio }),
          });
          blob = res.blob;
          measuredAvgFrameMs = res.avgFrameMs;
          measuredTotalExportMs = res.totalExportMs;
          attemptUsed = 2;
          engine = 'webcodecs';
        } catch (err) {
          if (err instanceof DOMException && err.name === 'AbortError') throw err;
          const msg = err instanceof Error ? err.message : String(err);
          if (sandboxHost && /3D is not supported/i.test(msg)) {
            sandboxHost.dispose();
            sandboxHost = null;
            if (!sceneDoc) {
              recordFailure(2, attempt2Label, safeSoftwareConfig.codec, err);
              throw toPhaseError('encode', -1, err);
            }
          }
          recordFailure(2, attempt2Label, safeSoftwareConfig.codec, err);
        }
      }
    }

    // -------------------------------------------------------------------------
    // ATTEMPT 3: Main-thread WebCodecs with the Attempt 2 config
    // -------------------------------------------------------------------------
    if (!blob) {
      if (signal.aborted) throw new DOMException('Export cancelled', 'AbortError');
      const attempt3Label = `Attempt 3 of 4 — switching to a safer mode because: ${lastFailureReason}`;

      if (!safeSoftwareConfig) {
        safeSoftwareConfig = await findSafeSoftwareH264Config(
          width,
          height,
          effectiveFps,
          reducedBitrate
        );
      }

      if (!safeSoftwareConfig) {
        recordFailure(
          3,
          attempt3Label,
          undefined,
          new ExportPhaseError(
            'configure',
            -1,
            'NotSupportedError',
            'Main-thread software baseline H.264 config unsupported'
          )
        );
      } else {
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
          statusMessage: 'Encoding software baseline H.264 on main thread...',
          attempt: 3,
          totalAttempts,
          attemptLabel: attempt3Label,
          lastFailureReason,
          attemptErrors: [...attemptErrors],
          hasAudio: hasEncodedAudio,
        });

        try {
          const res = await encodeViaMainThreadWebCodecs({
            sceneDoc,
            sandboxHost,
            musicExport,
            musicVisualsMap,
            videoDuration: baseVideoDuration,
            totalDuration,
            preEncodedAudio,
            captionSettings: effectiveCaptions,
            timeline: effectiveTimeline,
            width,
            height,
            fps: effectiveFps,
            lowEndMode,
            codecConfig: safeSoftwareConfig,
            attemptCtx: {
              attempt: 3,
              totalAttempts,
              attemptLabel: attempt3Label,
              lastFailureReason,
              attemptErrors: [...attemptErrors],
            },
            signal,
            onProgress: (p) => onProgress({ ...p, hasAudio: hasEncodedAudio }),
          });
          blob = res.blob;
          measuredAvgFrameMs = res.avgFrameMs;
          measuredTotalExportMs = res.totalExportMs;
          attemptUsed = 3;
          engine = 'webcodecs';
        } catch (err) {
          if (err instanceof DOMException && err.name === 'AbortError') throw err;
          const msg = err instanceof Error ? err.message : String(err);
          if (sandboxHost && /3D is not supported/i.test(msg)) {
            sandboxHost.dispose();
            sandboxHost = null;
            if (!sceneDoc) {
              recordFailure(3, attempt3Label, safeSoftwareConfig.codec, err);
              throw toPhaseError('encode', -1, err);
            }
          }
          recordFailure(3, attempt3Label, safeSoftwareConfig.codec, err);
        }
      }
    }

    // -------------------------------------------------------------------------
    // ATTEMPT 4: MediaRecorder real-time fallback
    // -------------------------------------------------------------------------
    if (!blob) {
      if (signal.aborted) throw new DOMException('Export cancelled', 'AbortError');
      const attempt4Label = `Attempt 4 of 4 — switching to a safer mode because: ${lastFailureReason} (real-time mode, takes as long as the video)`;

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
        statusMessage: 'Real-time mode, takes as long as the video — keep this tab active.',
        attempt: 4,
        totalAttempts,
        attemptLabel: attempt4Label,
        lastFailureReason,
        attemptErrors: [...attemptErrors],
      });

      try {
        const fallback = await encodeViaMediaRecorderFallback({
          sceneDoc,
          sandboxHost,
          musicExport,
          musicVisualsMap,
          videoDuration: baseVideoDuration,
          totalDuration,
          captionSettings: effectiveCaptions,
          timeline: effectiveTimeline,
          width,
          height,
          fps: effectiveFps,
          bitrate: reducedBitrate,
          lowEndMode,
          attemptCtx: {
            attempt: 4,
            totalAttempts,
            attemptLabel: attempt4Label,
            lastFailureReason,
            attemptErrors: [...attemptErrors],
          },
          signal,
          onProgress,
        });
        blob = fallback.blob;
        mimeType = fallback.mimeType;
        measuredAvgFrameMs = fallback.avgFrameMs;
        measuredTotalExportMs = fallback.totalExportMs;
        engine = 'mediarecorder';
        attemptUsed = 4;
        if (mixedAudioBuffer && !audioFallbackWavBlob) {
          audioFallbackWavBlob = createAudioFallbackWav(mixedAudioBuffer);
          audioFallbackNotice =
            'Safe mode (MediaRecorder) exported video only; download the separate WAV audio file.';
        }
      } catch (err) {
        if (err instanceof DOMException && err.name === 'AbortError') throw err;
        const last = recordFailure(4, attempt4Label, pickMediaRecorderMimeType() || undefined, err);
        throw new ExportAggregateError(last, attemptErrors);
      }
    }
  } finally {
    sandboxHost?.dispose();
    if (musicVisualsMap) {
      for (const v of musicVisualsMap.values()) {
        v.dispose?.();
      }
      musicVisualsMap.clear();
    }
  }

  if (!blob) {
    const last =
      attemptErrors[attemptErrors.length - 1] ?? {
        phase: 'configure' as ExportPhase,
        frameIndex: -1,
        errorName: 'ExportError',
        errorMessage: 'All export attempts failed.',
        timestamp: new Date().toISOString(),
      };
    throw new ExportAggregateError(last, attemptErrors);
  }

  const ext = mimeType.includes('webm') ? 'webm' : 'mp4';
  const filename = sanitizeFilename(activeTitle, ext);
  const exportId = `exp_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;

  const finalHasAudio = Boolean(preEncodedAudio && engine === 'webcodecs');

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
    attempt: attemptUsed,
    totalAttempts,
    attemptLabel:
      attemptUsed === 1
        ? attempt1Label
        : `Completed on Attempt ${attemptUsed} of ${totalAttempts}`,
    lastFailureReason: lastFailureReason || undefined,
    attemptErrors: [...attemptErrors],
    hasAudio: finalHasAudio,
  });

  if (projectId) {
    await saveExportedVideo({
      id: exportId,
      projectId,
      title: activeTitle,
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
    attemptUsed,
    attemptErrors,
    hasAudio: finalHasAudio,
    ...(audioFallbackWavBlob ? { audioFallbackWavBlob } : {}),
    ...(audioFallbackNotice ? { audioFallbackNotice } : {}),
    ...(measuredAvgFrameMs !== undefined ? { avgFrameMs: measuredAvgFrameMs } : {}),
    ...(measuredTotalExportMs !== undefined ? { totalExportMs: measuredTotalExportMs } : {}),
    ...(musicProceduralFallbackScenes > 0 ? { musicProceduralFallbackScenes } : {}),
  };
}

export function sliceSceneDocToDuration(
  sceneDoc: SceneDocument,
  maxSeconds = 3
): SceneDocument {
  const slicedScenes: SceneDocument['scenes'] = [];
  let remaining = Math.max(0.5, maxSeconds);

  for (const scene of sceneDoc.scenes) {
    if (remaining <= 0.05) break;
    const take = Math.min(scene.duration, remaining);
    const cloned = {
      ...scene,
      duration: Number(Math.max(0.5, take).toFixed(2)),
      transitionOut: {
        ...scene.transitionOut,
        duration: Math.min(scene.transitionOut.duration, Math.max(0.15, take * 0.25)),
      },
    };
    slicedScenes.push(cloned);
    remaining -= take;
  }

  if (slicedScenes.length === 0 && sceneDoc.scenes[0]) {
    slicedScenes.push({
      ...sceneDoc.scenes[0],
      duration: maxSeconds,
    });
  }

  const totalDuration = Number(
    slicedScenes.reduce((acc, s) => acc + s.duration, 0).toFixed(2)
  );

  return {
    ...sceneDoc,
    meta: {
      ...sceneDoc.meta,
      totalDuration,
    },
    scenes: slicedScenes,
  };
}

export function buildDiagnosticSampleScene(
  resolution: VideoResolution,
  fps: VideoFps
): SceneDocument {
  const { width, height } = getDimensionsForAspect('9:16', resolution);
  return {
    meta: {
      title: 'JEXRA 3s Diagnostic Export',
      aspect: '9:16',
      width,
      height,
      fps,
      totalDuration: 3,
      language: 'en',
      palette: ['#09090b', '#F5C451', '#60A5FA', '#F8FAFC'],
      fontFamily: 'Inter',
    },
    scenes: [
      {
        id: 'diag_scene_1',
        duration: 3,
        background: {
          type: 'gradient',
          colors: ['#09090b', '#171a26'],
          angle: 135,
          vignette: true,
        },
        narration: 'Diagnostic export test',
        transitionOut: { type: 'fade', duration: 0.3 },
        layers: [
          {
            id: 'diag_ring',
            type: 'shape',
            shape: 'roundRect',
            x: 0.5,
            y: 0.5,
            w: 0.78,
            h: 0.34,
            anchor: 'center',
            fill: '#13141a',
            stroke: '#F5C451',
            strokeWidth: 4,
            radius: 28,
            start: 0,
            end: 3,
            animations: [{ preset: 'popIn', start: 0, duration: 0.5, easing: 'backOut' }],
          },
          {
            id: 'diag_title',
            type: 'text',
            text: 'JEXRA Diagnostic Export',
            fontSize: 54,
            fontWeight: 800,
            color: '#F8FAFC',
            align: 'center',
            maxWidth: 0.7,
            x: 0.5,
            y: 0.47,
            anchor: 'center',
            start: 0,
            end: 3,
            animations: [{ preset: 'fadeIn', start: 0.1, duration: 0.4, easing: 'easeOut' }],
          },
          {
            id: 'diag_sub',
            type: 'text',
            text: '3 second H.264 pipeline check',
            fontSize: 30,
            fontWeight: 600,
            color: '#F5C451',
            align: 'center',
            maxWidth: 0.7,
            x: 0.5,
            y: 0.57,
            anchor: 'center',
            start: 0.15,
            end: 3,
            animations: [{ preset: 'slideUp', start: 0.15, duration: 0.4, easing: 'easeOut' }],
          },
        ],
      },
    ],
  };
}

export function sliceVideoCodeToDuration(
  videoCode: GeneratedVideoCode,
  maxSeconds = 3
): GeneratedVideoCode {
  return {
    ...videoCode,
    meta: {
      ...videoCode.meta,
      totalDuration: Number(Math.max(0.5, Math.min(videoCode.meta.totalDuration, maxSeconds)).toFixed(2)),
    },
  };
}

export async function runDiagnosticExport(params: {
  sceneDoc?: SceneDocument | null;
  videoCode?: GeneratedVideoCode | null;
  resolution: VideoResolution;
  fps: VideoFps;
  lowEndMode: boolean;
  signal: AbortSignal;
  onProgress?: (progress: ExportProgress) => void;
  onError?: (err: ExportErrorInfo) => void;
}): Promise<DiagnosticExportResult> {
  const { resolution, fps, lowEndMode, signal, onProgress, onError } = params;
  const slicedVideoCode = params.videoCode ? sliceVideoCodeToDuration(params.videoCode, 3) : null;
  const baseDoc = !slicedVideoCode ? params.sceneDoc ?? buildDiagnosticSampleScene(resolution, fps) : null;
  const slicedDoc = baseDoc ? sliceSceneDocToDuration(baseDoc, 3) : null;

  const effectiveResolution: VideoResolution =
    lowEndMode && resolution === '1080p' ? '720p' : resolution;
  const effectiveFps: VideoFps = lowEndMode ? 24 : fps;
  const diagAspect = slicedVideoCode?.meta.aspect ?? slicedDoc!.meta.aspect;
  const rawDims = getDimensionsForAspect(diagAspect, effectiveResolution);
  const width = toEvenDimension(rawDims.width);
  const height = toEvenDimension(rawDims.height);
  const bitrate = getBitrateForResolution(effectiveResolution);

  const nav = typeof navigator !== 'undefined'
    ? (navigator as Navigator & { deviceMemory?: number })
    : null;

  const candidateConfig: VideoEncoderConfig = {
    codec: Math.max(width, height) > 1280 ? 'avc1.64002a' : 'avc1.4d001f',
    width,
    height,
    bitrate,
    framerate: effectiveFps,
    avc: { format: 'avc' },
  };

  let supportedInfo: DiagnosticDeviceInfo['isConfigSupported'] = {
    supported: false,
    error: 'VideoEncoder unavailable',
  };
  let chosenConfig: VideoEncoderConfig | null = candidateConfig;

  if (typeof VideoEncoder !== 'undefined' && typeof VideoEncoder.isConfigSupported === 'function') {
    const found = await findSupportedH264Config(width, height, effectiveFps, bitrate);
    const configToCheck = found ?? candidateConfig;
    chosenConfig = configToCheck;
    try {
      const check = await VideoEncoder.isConfigSupported(configToCheck);
      supportedInfo = {
        supported: Boolean(check.supported),
        config: check.config,
      };
    } catch (err) {
      supportedInfo = {
        supported: false,
        error: err instanceof Error ? err.message : String(err),
      };
    }
  }

  const deviceInfo: DiagnosticDeviceInfo = {
    userAgent: nav?.userAgent ?? 'Unknown',
    hardwareConcurrency:
      typeof nav?.hardwareConcurrency === 'number' ? nav.hardwareConcurrency : null,
    deviceMemory: typeof nav?.deviceMemory === 'number' ? nav.deviceMemory : null,
    chosenConfig,
    isConfigSupported: supportedInfo,
  };

  const startedAt = performance.now();
  try {
    const res = await exportSceneToVideo({
      sceneDoc: slicedDoc,
      videoCode: slicedVideoCode,
      resolution,
      fps,
      lowEndMode,
      signal,
      onProgress: onProgress ?? (() => {}),
      onError,
    });
    const timeTakenMs = Math.round(performance.now() - startedAt);
    return {
      success: true,
      failingPhase: null,
      frameIndex: null,
      errorName: null,
      errorMessage: null,
      timeTakenMs,
      engine: res.engine,
      attemptUsed: res.attemptUsed,
      outputSizeBytes: res.sizeBytes,
      attemptErrors: res.attemptErrors,
      deviceInfo,
    };
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      throw err;
    }
    const timeTakenMs = Math.round(performance.now() - startedAt);
    if (err instanceof ExportAggregateError) {
      return {
        success: false,
        failingPhase: err.lastError.phase,
        frameIndex: err.lastError.frameIndex,
        errorName: err.lastError.errorName,
        errorMessage: err.lastError.errorMessage,
        timeTakenMs,
        engine: null,
        attemptUsed: null,
        outputSizeBytes: null,
        attemptErrors: err.attemptErrors,
        deviceInfo,
      };
    }
    const phaseErr = toPhaseError('configure', -1, err);
    return {
      success: false,
      failingPhase: phaseErr.phase,
      frameIndex: phaseErr.frameIndex,
      errorName: phaseErr.errorName,
      errorMessage: phaseErr.message,
      timeTakenMs,
      engine: null,
      attemptUsed: null,
      outputSizeBytes: null,
      attemptErrors: [],
      deviceInfo,
    };
  }
}
