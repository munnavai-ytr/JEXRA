import type { ModuleRegistry, VideoSpec } from '@/lib/engine';
import {
  createVideoRenderer,
  drawCaptions,
  getCaptionDrawOptions,
  type RenderLook,
} from '@/lib/render3d';
import {
  applyGainAndLimit,
  packPlanarFloat32,
  placeWithOffset,
  resampleLinear,
  splitIntoChunks,
} from '../audioMix';
import { classifyExportRuntimeError, ExportError } from '../errors';
import { runExportFrameLoop } from '../loop';
import { fallbackExportTier, planExport, type ExportTier } from '../plan';
import { recordExportTimings } from './calibrate';
import { pickAudioEncoderConfig, pickVideoEncoderConfig } from './support';

export type ExportPhase = 'preparing' | 'rendering' | 'audio' | 'finishing';

export interface ExportProgress {
  phase: ExportPhase;
  done: number;
  total: number;
  /** Ratio 0..1 across the entire export. */
  ratio: number;
  /** Estimated remaining seconds based on live measured pace. */
  etaSec: number | null;
}

export interface ExportMp4Input {
  spec: VideoSpec;
  registry: ModuleRegistry;
  quality: ExportTier;
  look?: RenderLook;
  voiceBlob?: Blob | null;
  signal?: AbortSignal;
  onProgress?: (p: ExportProgress) => void;
}

export interface ExportMp4Result {
  blob: Blob;
  width: number;
  height: number;
  fps: number;
  durationSec: number;
  qualityUsed: ExportTier;
  fellBackFrom: ExportTier | null;
  audioCodec: 'aac' | 'opus' | null;
  audioMissing: boolean;
  measuredRenderMs: number;
  measuredEncodeMs: number;
}

function yieldTick(): Promise<void> {
  return new Promise((resolve) => {
    window.setTimeout(resolve, 0);
  });
}

function decodeAudioBuffer(ctx: AudioContext, buf: ArrayBuffer): Promise<AudioBuffer> {
  return new Promise((resolve, reject) => {
    let settled = false;
    const onOk = (decoded: AudioBuffer) => {
      if (settled) return;
      settled = true;
      resolve(decoded);
    };
    const onErr = (err: unknown) => {
      if (settled) return;
      settled = true;
      reject(err);
    };
    try {
      const maybePromise = ctx.decodeAudioData(buf, onOk, onErr);
      if (maybePromise && typeof (maybePromise as Promise<AudioBuffer>).then === 'function') {
        (maybePromise as Promise<AudioBuffer>).then(onOk, onErr);
      }
    } catch (err) {
      onErr(err);
    }
  });
}

function createCompositeCanvas(width: number, height: number): {
  canvas: OffscreenCanvas | HTMLCanvasElement;
  ctx: OffscreenCanvasRenderingContext2D | CanvasRenderingContext2D | null;
} {
  if (typeof OffscreenCanvas !== 'undefined') {
    const oc = new OffscreenCanvas(width, height);
    return { canvas: oc, ctx: oc.getContext('2d') };
  }
  const el = document.createElement('canvas');
  el.width = width;
  el.height = height;
  return { canvas: el, ctx: el.getContext('2d') };
}

async function warmCaptionFonts(
  ctx: OffscreenCanvasRenderingContext2D | CanvasRenderingContext2D | null,
  spec: VideoSpec,
  width: number,
  height: number
): Promise<void> {
  if (typeof document !== 'undefined' && document.fonts?.ready) {
    try {
      await document.fonts.ready;
    } catch {
      // ignore font loading failures
    }
  }
  if (!ctx) return;
  const sampleText =
    spec.captions.words?.find((w) => w.text.trim().length > 0)?.text ?? 'Sample বাংলা';
  drawCaptions(ctx, [{ text: sampleText, progress: 1, wordIndex: 0 }], getCaptionDrawOptions(width, height, spec));
  ctx.clearRect(0, 0, width, height);
}

interface PreparedAudio {
  channels: Float32Array[];
  sampleRate: number;
  numberOfChannels: number;
  muxerCodec: 'aac' | 'opus';
  encoderConfig: AudioEncoderConfig;
}

async function prepareVoiceAudio(
  blob: Blob,
  gain: number,
  offsetSec: number,
  targetDurationSec: number
): Promise<PreparedAudio | null> {
  const win = window as unknown as {
    AudioContext?: typeof AudioContext;
    webkitAudioContext?: typeof AudioContext;
  };
  const Ctor = win.AudioContext ?? win.webkitAudioContext;
  if (!Ctor) return null;

  let ctx: AudioContext | null = null;
  try {
    const buf = await blob.arrayBuffer();
    ctx = new Ctor();
    const decoded = await decodeAudioBuffer(ctx, buf.slice(0));
    const numberOfChannels = Math.max(1, Math.min(2, decoded.numberOfChannels));
    const audioCfg = await pickAudioEncoderConfig(numberOfChannels);
    if (!audioCfg) return null;

    const channels: Float32Array[] = [];
    for (let ch = 0; ch < numberOfChannels; ch += 1) {
      const raw = decoded.getChannelData(ch);
      const limited = applyGainAndLimit(raw, gain);
      const resampled = resampleLinear(limited, decoded.sampleRate, audioCfg.sampleRate);
      const placed = placeWithOffset(resampled, audioCfg.sampleRate, offsetSec, targetDurationSec);
      channels.push(placed);
    }

    return {
      channels,
      sampleRate: audioCfg.sampleRate,
      numberOfChannels,
      muxerCodec: audioCfg.muxerCodec,
      encoderConfig: audioCfg.config,
    };
  } catch {
    return null;
  } finally {
    if (ctx) {
      try {
        await ctx.close();
      } catch {
        // ignore
      }
    }
  }
}

async function runSingleTierExport(
  input: ExportMp4Input,
  tier: ExportTier,
  fellBackFrom: ExportTier | null
): Promise<ExportMp4Result> {
  const { spec, registry, look = 'standard', voiceBlob, signal, onProgress } = input;
  const plan = planExport({
    durationSec: spec.meta.durationSec,
    fps: spec.meta.fps,
    quality: tier,
  });

  onProgress?.({ phase: 'preparing', done: 0, total: plan.frames, ratio: 0.02, etaSec: null });

  const videoSupport = await pickVideoEncoderConfig(plan);
  if (!videoSupport) {
    throw new ExportError('encoder_config', `No supported H.264 encoder for ${plan.width}x${plan.height}`);
  }
  if (signal?.aborted) {
    throw new ExportError('cancelled');
  }

  // Lazy-load mp4-muxer only on actual export start
  const { Muxer, ArrayBufferTarget } = await import('mp4-muxer');

  // Prepare voice audio track if attached
  const hasVoiceSpec = Boolean(spec.audio.voice);
  let audioMissing = false;
  let preparedAudio: PreparedAudio | null = null;
  if (hasVoiceSpec) {
    if (voiceBlob) {
      preparedAudio = await prepareVoiceAudio(
        voiceBlob,
        spec.audio.voice!.gain,
        spec.audio.voice!.offsetSec,
        plan.durationSec
      );
      if (!preparedAudio) {
        audioMissing = true;
      }
    } else {
      audioMissing = true;
    }
  }
  if (signal?.aborted) {
    throw new ExportError('cancelled');
  }

  const target = new ArrayBufferTarget();
  const muxer = new Muxer({
    target,
    fastStart: 'in-memory',
    video: {
      codec: 'avc',
      width: plan.width,
      height: plan.height,
      frameRate: plan.fps,
    },
    ...(preparedAudio
      ? {
          audio: {
            codec: preparedAudio.muxerCodec,
            numberOfChannels: preparedAudio.numberOfChannels,
            sampleRate: preparedAudio.sampleRate,
          },
        }
      : {}),
  });

  let videoEncoder: VideoEncoder | null = null;
  let audioEncoder: AudioEncoder | null = null;
  let videoError: unknown = null;
  let audioError: unknown = null;

  const glCanvas = document.createElement('canvas');
  glCanvas.width = plan.width;
  glCanvas.height = plan.height;
  let renderer: ReturnType<typeof createVideoRenderer> | null = null;
  const { canvas: compCanvas, ctx: compCtx } = createCompositeCanvas(plan.width, plan.height);
  const captionOpts = getCaptionDrawOptions(plan.width, plan.height, spec);

  const handleContextLost = (e: Event) => {
    e.preventDefault();
    videoError = new ExportError('context_lost');
  };
  glCanvas.addEventListener('webglcontextlost', handleContextLost);

  let measuredRenderMs = 0;
  let measuredEncodeMs = 0;

  try {
    renderer = createVideoRenderer({
      canvas: glCanvas,
      registry,
      quality: tier,
      look,
    });
    renderer.setSpec(spec);
    renderer.resize(plan.width, plan.height, 1);

    await warmCaptionFonts(compCtx, spec, plan.width, plan.height);
    if (signal?.aborted) {
      throw new ExportError('cancelled');
    }

    videoEncoder = new VideoEncoder({
      output: (chunk, meta) => {
        muxer.addVideoChunk(chunk, meta);
      },
      error: (err) => {
        videoError = classifyExportRuntimeError(err);
      },
    });
    try {
      videoEncoder.configure(videoSupport.config);
    } catch (err) {
      throw new ExportError('encoder_config', err instanceof Error ? err.message : undefined);
    }

    const startMs = performance.now();
    let renderSumMs = 0;

    await runExportFrameLoop({
      plan,
      encoder: videoEncoder,
      signal,
      yieldTick,
      getEncoderError: () => {
        if (renderer?.contextLost) return new ExportError('context_lost');
        return videoError;
      },
      renderFrame: (_idx, t, timestampUs, durationUs) => {
        const r0 = performance.now();
        const frame = renderer!.renderAt(t);
        if (compCtx) {
          compCtx.drawImage(glCanvas, 0, 0, plan.width, plan.height);
          drawCaptions(compCtx, frame.caption, captionOpts);
        }
        renderSumMs += performance.now() - r0;
        return new VideoFrame(compCanvas as CanvasImageSource, {
          timestamp: timestampUs,
          duration: durationUs,
        });
      },
      onProgress: (done, total) => {
        const elapsedSec = Math.max(0.05, (performance.now() - startMs) / 1000);
        const rate = done / elapsedSec;
        const remaining = total - done;
        const etaSec = rate > 0 ? Math.ceil(remaining / rate) : null;
        const videoShare = preparedAudio ? 0.82 : 0.92;
        onProgress?.({
          phase: 'rendering',
          done,
          total,
          ratio: 0.05 + (done / Math.max(1, total)) * videoShare,
          etaSec,
        });
      },
    });

    await videoEncoder.flush();
    if (videoError) throw videoError;

    const totalLoopMs = Math.max(1, performance.now() - startMs);
    measuredRenderMs = renderSumMs / Math.max(1, plan.frames);
    measuredEncodeMs = Math.max(0, (totalLoopMs - renderSumMs) / Math.max(1, plan.frames));

    // Encode voice audio track in 1 s chunks
    if (preparedAudio) {
      if (signal?.aborted) throw new ExportError('cancelled');
      onProgress?.({ phase: 'audio', done: 0, total: 1, ratio: 0.88, etaSec: 2 });

      audioEncoder = new AudioEncoder({
        output: (chunk, meta) => {
          muxer.addAudioChunk(chunk, meta);
        },
        error: (err) => {
          audioError = classifyExportRuntimeError(err);
        },
      });
      audioEncoder.configure(preparedAudio.encoderConfig);

      const channelChunks = preparedAudio.channels.map((ch) =>
        splitIntoChunks(ch, preparedAudio!.sampleRate, 1)
      );
      const chunkCount = channelChunks[0]?.length ?? 0;
      let frameCursor = 0;

      for (let i = 0; i < chunkCount; i += 1) {
        if (signal?.aborted) throw new ExportError('cancelled');
        if (audioError) throw audioError;

        const slicePerChannel = channelChunks.map((cc) => cc[i]);
        const numberOfFrames = slicePerChannel[0].length;
        const planar = packPlanarFloat32(slicePerChannel);
        const timestampUs = Math.round((frameCursor * 1_000_000) / preparedAudio.sampleRate);

        const audioBuf = new ArrayBuffer(planar.byteLength);
        new Uint8Array(audioBuf).set(
          new Uint8Array(planar.buffer, planar.byteOffset, planar.byteLength)
        );
        const audioData = new AudioData({
          format: 'f32-planar',
          sampleRate: preparedAudio.sampleRate,
          numberOfFrames,
          numberOfChannels: preparedAudio.numberOfChannels,
          timestamp: timestampUs,
          data: audioBuf,
        });
        try {
          audioEncoder.encode(audioData);
        } finally {
          audioData.close();
        }
        frameCursor += numberOfFrames;
        onProgress?.({
          phase: 'audio',
          done: i + 1,
          total: chunkCount,
          ratio: 0.88 + ((i + 1) / Math.max(1, chunkCount)) * 0.08,
          etaSec: 1,
        });
        await yieldTick();
      }

      await audioEncoder.flush();
      if (audioError) throw audioError;
    }

    if (signal?.aborted) throw new ExportError('cancelled');
    onProgress?.({ phase: 'finishing', done: 1, total: 1, ratio: 0.98, etaSec: 0 });
    await yieldTick();

    muxer.finalize();
    const blob = new Blob([target.buffer], { type: 'video/mp4' });

    recordExportTimings(tier, measuredRenderMs, measuredEncodeMs);

    return {
      blob,
      width: plan.width,
      height: plan.height,
      fps: plan.fps,
      durationSec: plan.durationSec,
      qualityUsed: tier,
      fellBackFrom,
      audioCodec: preparedAudio ? preparedAudio.muxerCodec : null,
      audioMissing,
      measuredRenderMs,
      measuredEncodeMs,
    };
  } finally {
    glCanvas.removeEventListener('webglcontextlost', handleContextLost);
    if (videoEncoder) {
      try {
        if (videoEncoder.state !== 'closed') videoEncoder.close();
      } catch {
        // ignore
      }
    }
    if (audioEncoder) {
      try {
        if (audioEncoder.state !== 'closed') audioEncoder.close();
      } catch {
        // ignore
      }
    }
    renderer?.dispose();
    glCanvas.width = 0;
    glCanvas.height = 0;
    if ('width' in compCanvas) {
      compCanvas.width = 0;
      compCanvas.height = 0;
    }
  }
}

/**
 * Full in-browser MP4 export pipeline with automatic one-step resolution fallback
 * (1080p -> 720p -> 540p) when encoder configuration fails on a device.
 */
export async function exportVideoToMp4(input: ExportMp4Input): Promise<ExportMp4Result> {
  try {
    return await runSingleTierExport(input, input.quality, null);
  } catch (err) {
    const classified = err instanceof ExportError ? err : classifyExportRuntimeError(err);
    if (classified.kind === 'encoder_config') {
      const nextTier = fallbackExportTier(input.quality);
      if (nextTier && !input.signal?.aborted) {
        return await runSingleTierExport(input, nextTier, input.quality);
      }
    }
    throw classified;
  }
}
