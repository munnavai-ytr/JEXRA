/// <reference lib="webworker" />

import { ArrayBufferTarget, Muxer } from 'mp4-muxer';
import type { SceneDocument } from '@/lib/sceneSchema';
import {
  AnyImageSource,
  createRendererCache,
  renderFrame,
} from '@/src/lib/renderer';

export interface WorkerStartMessage {
  type: 'start';
  sceneDoc: SceneDocument;
  width: number;
  height: number;
  fps: number;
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
    }
  | {
      type: 'cancelled';
    }
  | {
      type: 'error';
      message: string;
    };

let cancelled = false;

async function tryLoadWorkerFonts(): Promise<void> {
  if (typeof navigator !== 'undefined' && !navigator.onLine) return;
  const fontSet = (self as unknown as { fonts?: FontFaceSet }).fonts;
  if (!fontSet || typeof FontFace === 'undefined') return;

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 3500);
    const cssUrl =
      'https://fonts.googleapis.com/css2?family=Hind+Siliguri:wght@600;700&family=Inter:wght@400;600;700;800&family=Noto+Naskh+Arabic:wght@400;600;700&family=Noto+Sans+Bengali:wght@400;600;700;800&family=Noto+Sans+Devanagari:wght@400;600;700&display=swap';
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
      if (loads.length >= 48) break;
    }
    await Promise.allSettled(loads);
    if ('ready' in fontSet) {
      await fontSet.ready.catch(() => undefined);
    }
  } catch {
    // Fallback cleanly to built-in system fonts when offline
  }
}

self.onmessage = async (event: MessageEvent<WorkerInboundMessage>) => {
  const msg = event.data;
  if (msg.type === 'cancel') {
    cancelled = true;
    return;
  }

  if (msg.type !== 'start') return;
  cancelled = false;

  const { sceneDoc, width, height, fps, codecConfig, imageEntries } = msg;
  const imageMap = new Map<string, AnyImageSource>();
  for (const entry of imageEntries) {
    imageMap.set(entry.id, entry.bitmap);
  }

  let encoder: VideoEncoder | null = null;

  try {
    await tryLoadWorkerFonts();

    if (typeof OffscreenCanvas === 'undefined') {
      throw new Error('OffscreenCanvas is not supported in this browser worker.');
    }

    const canvas = new OffscreenCanvas(width, height);
    const ctx = canvas.getContext('2d', { alpha: false });
    if (!ctx) {
      throw new Error('Could not acquire 2D context on OffscreenCanvas.');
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

    encoder = new VideoEncoder({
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
    let lastProgressReportMs = 0;

    for (let i = 0; i < totalFrames; i++) {
      if (cancelled) {
        try {
          encoder.close();
        } catch {
          // Ignore close errors on cancel
        }
        self.postMessage({ type: 'cancelled' } satisfies WorkerOutboundMessage);
        return;
      }

      if (encoderError) {
        throw encoderError;
      }

      // Respect VideoEncoder backpressure
      while (encoder.encodeQueueSize >= 4) {
        if (cancelled) {
          try {
            encoder.close();
          } catch {
            // Ignore
          }
          self.postMessage({ type: 'cancelled' } satisfies WorkerOutboundMessage);
          return;
        }
        if (encoderError) {
          throw encoderError;
        }
        await new Promise((resolve) => setTimeout(resolve, 4));
      }

      const timeSec = i / fps;
      renderFrame(ctx, sceneDoc, timeSec, width, height, {
        images: imageMap,
        cache,
      });

      const timestampUs = Math.round((i * 1_000_000) / fps);
      const frame = new VideoFrame(canvas, {
        timestamp: timestampUs,
        duration: frameDurationUs,
      });

      const isKeyFrame = i % (fps * 2) === 0;
      encoder.encode(frame, { keyFrame: isKeyFrame });
      frame.close();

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

    await encoder.flush();
    encoder.close();
    encoder = null;

    if (encoderError) {
      throw encoderError;
    }

    muxer.finalize();
    const buffer = muxer.target.buffer;
    self.postMessage(
      { type: 'done', buffer } satisfies WorkerOutboundMessage,
      [buffer]
    );
  } catch (err) {
    if (encoder) {
      try {
        encoder.close();
      } catch {
        // Ignore cleanup error
      }
    }
    self.postMessage({
      type: 'error',
      message: err instanceof Error ? err.message : 'MP4 worker encoding failed.',
    } satisfies WorkerOutboundMessage);
  } finally {
    for (const entry of imageEntries) {
      try {
        entry.bitmap.close();
      } catch {
        // Ignore
      }
    }
  }
};
