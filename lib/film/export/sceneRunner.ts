// Renders and H.264-encodes ONE film scene, then fully disposes scene + compositor buffers.
import { checkResourceBudget } from '../../shortkit/engine/budget';
import { createCompositor } from '../../shortkit/engine/compose';
import { serializeChunkBytes, type SerializedEncodedChunk } from '../../shortkit/engine/export/idb';
import type { SafetyGuard } from '../../shortkit/engine/safetyBrowser';
import { createSetScene } from '../../shortkit/engine/scenes/setScene';
import type { ShortScene } from '../../shortkit/engine/types';
import type { WorldDef } from '../../shortkit/library/worlds/types';
import { compileSpec } from '../../shortkit/spec/compile';
import { buildSetSceneProps } from '../../shortkit/spec/propTimeline';
import { buildSceneConfigFromStory } from '../../story/sceneConfig';
import type { ScenePlan } from '../types';
import { ensureWorldsRegistered } from '../worlds/ensureWorlds';
import { FILM_FPS, globalFrameDurationUs, globalFrameTimestampUs } from './frames';
import { FilmExportError, type SceneFrameRange } from './types';

const MAX_ENCODE_QUEUE = 4;
const SCENE_KEYFRAME_INTERVAL = 60;

export interface RunSceneEncodeInput {
  scenePlan: ScenePlan;
  worlds?: readonly WorldDef[];
  range: SceneFrameRange;
  scale: number;
  width: number;
  height: number;
  bitrate: number;
  codec: string;
  hardwareAcceleration: 'prefer-hardware' | 'no-preference';
  shadowRes: 1024 | 2048;
  gentle: boolean;
  deviceTier?: 'low' | 'mid' | 'high';
  guard?: SafetyGuard;
  signal?: AbortSignal;
  onFrameEncoded?: (localFrame: number, frameElapsedMs: number) => void;
}

export interface RunSceneEncodeResult {
  chunks: SerializedEncodedChunk[];
  decoderDescription: ArrayBuffer | null;
  encodedFrames: number;
  avgFrameMs: number;
}

function throwIfAborted(signal?: AbortSignal) {
  if (signal?.aborted) {
    throw new FilmExportError('cancelled', 'Export cancelled.', true);
  }
}

const sleep = (ms: number) =>
  new Promise<void>((resolve) => {
    window.setTimeout(resolve, ms);
  });

/**
 * Compiles one scene spec with voice-synced word cues, renders frames `0..range.frameCount-1`
 * on a single WebGL context, encodes with **global** timestamps, and disposes everything in `finally`.
 */
export async function runSceneEncode(input: RunSceneEncodeInput): Promise<RunSceneEncodeResult> {
  const { scenePlan, range, scale, width, height, bitrate, codec, hardwareAcceleration, gentle } =
    input;

  if (!scenePlan.spec) {
    throw new FilmExportError('encoder', 'A scene is missing its camera plan.', false);
  }

  throwIfAborted(input.signal);

  ensureWorldsRegistered(input.worlds);
  const { story } = compileSpec(scenePlan.spec, { voice: { words: scenePlan.words } });
  const cfg = buildSceneConfigFromStory(story);

  let scene: ShortScene | null = null;
  let compCanvas: HTMLCanvasElement | null = null;
  let encodeCanvas: HTMLCanvasElement | null = null;
  let ownEncodeCanvas = false;
  let encoder: VideoEncoder | null = null;
  let contextLost = false;
  let encoderError: Error | null = null;

  const chunks: SerializedEncodedChunk[] = [];
  let decoderDescription: ArrayBuffer | null = null;

  try {
    scene = await createSetScene({
      setId: story.setId,
      scale,
      antialias: true,
      shadow: input.shadowRes,
      frames: range.frameCount,
      words: scenePlan.words,
      actors: cfg.actors,
      props: buildSetSceneProps(story.props),
      defaultCam: cfg.defaultCam,
      includeDefaultActors: false,
      onContextLost: () => {
        contextLost = true;
      },
    });
    throwIfAborted(input.signal);
    await scene.load();
    throwIfAborted(input.signal);

    const comp = createCompositor(scene, scale, {
      fx: story.fx,
      inserts: story.inserts,
      language: story.lang,
      tier: input.deviceTier ?? 'mid',
    });
    compCanvas = comp.canvas;

    if (comp.canvas.width !== width || comp.canvas.height !== height) {
      encodeCanvas = document.createElement('canvas');
      encodeCanvas.width = width;
      encodeCanvas.height = height;
      ownEncodeCanvas = true;
    } else {
      encodeCanvas = comp.canvas;
    }
    const encodeCtx = ownEncodeCanvas ? encodeCanvas.getContext('2d') : null;

    encoder = new VideoEncoder({
      output: (chunk, meta) => {
        const buf = new ArrayBuffer(chunk.byteLength);
        chunk.copyTo(buf);
        chunks.push({
          type: chunk.type,
          timestamp: chunk.timestamp,
          duration: chunk.duration ?? globalFrameDurationUs(range.startFrame, FILM_FPS),
          data: buf,
        });
        if (!decoderDescription && meta?.decoderConfig?.description) {
          decoderDescription = serializeChunkBytes(meta.decoderConfig.description);
        }
      },
      error: (err) => {
        encoderError = err instanceof Error ? err : new Error(String(err));
      },
    });

    encoder.configure({
      codec,
      width,
      height,
      bitrate,
      framerate: FILM_FPS,
      hardwareAcceleration,
    });

    let totalElapsedMs = 0;
    const hour = scenePlan.spec.hour;

    for (let f = 0; f < range.frameCount; f += 1) {
      if (f % 4 === 0) throwIfAborted(input.signal);
      if (contextLost) {
        throw new FilmExportError(
          'contextLost',
          'Graphics paused on this phone. Tap retry to continue from this scene.',
          true
        );
      }
      if (encoderError) {
        throw new FilmExportError(
          'encoder',
          'Video encoder stopped. Try a lower resolution and retry.',
          true
        );
      }

      while (encoder.encodeQueueSize > MAX_ENCODE_QUEUE) {
        throwIfAborted(input.signal);
        if (contextLost) {
          throw new FilmExportError(
            'contextLost',
            'Graphics paused on this phone. Tap retry to continue from this scene.',
            true
          );
        }
        if (encoderError) {
          throw new FilmExportError(
            'encoder',
            'Video encoder stopped. Try a lower resolution and retry.',
            true
          );
        }
        await sleep(8);
      }

      const f0 = performance.now();
      const clampedStoryFrame = Math.min(Math.max(0, story.frames - 1), f);
      comp.draw(clampedStoryFrame, {
        hour,
        subtitles: true,
        words: scenePlan.words,
      });

      if (encodeCtx) {
        encodeCtx.clearRect(0, 0, width, height);
        encodeCtx.drawImage(comp.canvas, 0, 0, width, height);
      }

      const globalFrame = range.startFrame + f;
      const timestamp = globalFrameTimestampUs(globalFrame, FILM_FPS);
      const duration = globalFrameDurationUs(globalFrame, FILM_FPS);

      const videoFrame = new VideoFrame(encodeCanvas, { timestamp, duration });
      try {
        encoder.encode(videoFrame, {
          keyFrame: f === 0 || f % SCENE_KEYFRAME_INTERVAL === 0,
        });
      } finally {
        videoFrame.close();
      }

      const elapsed = performance.now() - f0;
      totalElapsedMs += elapsed;
      input.guard?.report(elapsed);
      input.onFrameEncoded?.(f, elapsed);

      if ((f + 1) % 15 === 0) {
        const budget = checkResourceBudget(scene.stats());
        if (!budget.ok) {
          throw new FilmExportError(
            'memory',
            'Memory ran high on this phone. Try a lower resolution and retry.',
            true
          );
        }
      }

      await sleep(gentle ? 1 : 0);
    }

    throwIfAborted(input.signal);
    if (contextLost) {
      throw new FilmExportError(
        'contextLost',
        'Graphics paused on this phone. Tap retry to continue from this scene.',
        true
      );
    }
    if (encoderError) {
      throw new FilmExportError(
        'encoder',
        'Video encoder stopped. Try a lower resolution and retry.',
        true
      );
    }

    await encoder.flush();
    if (encoderError) {
      throw new FilmExportError(
        'encoder',
        'Video encoder failed to finish this scene. Try a lower resolution.',
        true
      );
    }

    return {
      chunks,
      decoderDescription,
      encodedFrames: range.frameCount,
      avgFrameMs: range.frameCount > 0 ? totalElapsedMs / range.frameCount : 0,
    };
  } catch (err) {
    if (err instanceof FilmExportError) throw err;
    if (contextLost) {
      throw new FilmExportError(
        'contextLost',
        'Graphics paused on this phone. Tap retry to continue from this scene.',
        true
      );
    }
    const msg = err instanceof Error ? err.message : String(err);
    if (/abort|cancel/i.test(msg)) {
      throw new FilmExportError('cancelled', 'Export cancelled.', true);
    }
    if (/memory|oom|alloc/i.test(msg)) {
      throw new FilmExportError(
        'memory',
        'Memory ran low while building this scene. Try a lower resolution.',
        true
      );
    }
    throw new FilmExportError(
      'encoder',
      'Could not render this scene. Try a lower resolution and retry.',
      true
    );
  } finally {
    if (encoder && encoder.state !== 'closed') {
      try {
        encoder.close();
      } catch {
        // ignore close failures
      }
    }
    if (ownEncodeCanvas && encodeCanvas) {
      encodeCanvas.width = 0;
      encodeCanvas.height = 0;
    }
    if (compCanvas) {
      compCanvas.width = 0;
      compCanvas.height = 0;
    }
    if (scene) {
      scene.dispose();
    }
  }
}
