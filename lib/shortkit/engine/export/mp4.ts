import { ArrayBufferTarget, Muxer } from 'mp4-muxer';
import { createCompositor, type ComposeDrawOpts } from '../compose';
import type { ShortScene } from '../types';
import {
  H264_CODEC_CANDIDATES,
  bitrateForResolution,
  createEtaTracker,
  ensureEvenSize,
  estimateFileSizeMb,
} from './mp4Helpers';

export interface ExportProgress {
  frame: number;
  total: number;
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
  onProgress?: (p: ExportProgress) => void;
  signal?: AbortSignal;
}

export interface ExportMp4Result {
  blob: Blob;
  codec: string;
  width: number;
  height: number;
  frames: number;
  fps: number;
  bitrate: number;
  elapsedMs: number;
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
  let scene: ShortScene | null = null;
  let encoder: VideoEncoder | null = null;
  let wakeLock: { release?: () => Promise<void> } | null = null;

  try {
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

    let encodeCanvas = comp.canvas;
    let encodeCtx: CanvasRenderingContext2D | null = null;
    if (comp.canvas.width !== width || comp.canvas.height !== height) {
      encodeCanvas = document.createElement('canvas');
      encodeCanvas.width = width;
      encodeCanvas.height = height;
      encodeCtx = encodeCanvas.getContext('2d');
    }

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

    let encoderError: Error | null = null;
    encoder = new VideoEncoder({
      output: (chunk, meta) => {
        muxer.addVideoChunk(chunk, meta);
      },
      error: (err) => {
        encoderError = err instanceof Error ? err : new Error(String(err));
      },
    });

    encoder.configure({
      codec: selected.codec,
      width,
      height,
      bitrate,
      framerate: fps,
      hardwareAcceleration: selected.hardwareAcceleration,
    });

    const eta = createEtaTracker(10);
    const frameDurationUs = Math.round(1_000_000 / fps);

    for (let f = 0; f < total; f++) {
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
        encoder.encode(videoFrame, { keyFrame: f % fps === 0 });
      } finally {
        videoFrame.close();
      }

      const frameElapsed = performance.now() - fStart;
      const { avgFrameMs, etaSec } = eta.push(frameElapsed, total - 1 - f);

      opts.onProgress?.({
        frame: f + 1,
        total,
        etaSec,
        msPerFrame: avgFrameMs,
        estimatedSizeMb,
        codec: selected.codec,
      });

      await sleep(0);
    }

    throwIfAborted(opts.signal);
    if (encoderError) throw encoderError;

    await encoder.flush();
    if (encoderError) throw encoderError;

    muxer.finalize();
    const blob = new Blob([target.buffer], { type: 'video/mp4' });

    return {
      blob,
      codec: selected.codec,
      width,
      height,
      frames: total,
      fps,
      bitrate,
      elapsedMs: performance.now() - startTime,
    };
  } finally {
    if (encoder && encoder.state !== 'closed') {
      try {
        encoder.close();
      } catch {
        // ignore close failure
      }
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
