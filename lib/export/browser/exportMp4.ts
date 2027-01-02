import { getOutputDurationSec, type ModuleRegistry, type VideoSpec } from '@/lib/engine';
import { applyFadeEnvelope } from '@/lib/engine/voice';
import { ensureFontLoaded, type FontLoadResult } from '@/lib/fonts/store';
import {
  collectRequiredCaptionFontLoads,
  drawCaptions,
  ensureCaptionFontsLoaded,
  getCaptionDrawOptions,
  type RenderLook,
} from '@/lib/render3d';
import {
  applyGainAndLimit,
  mixVoiceClips,
  packPlanarFloat32,
  placeWithOffset,
  resampleLinear,
  splitIntoChunks,
  VOICE_EXPORT_CUT_FADE_SEC,
  type VoiceMixPiece,
} from '../audioMix';
import type { CopyStrategyId } from '../chain';
import { classifyExportRuntimeError, ExportError } from '../errors';
import { runExportFrameLoop } from '../loop';
import { fallbackExportTier, planExport, type ExportTier } from '../plan';
import {
  formatProbeSummary,
  SENTINEL_INTERVAL,
  shouldFailSentinels,
  type ProbeClassification,
} from '../probe';
import { recordExportTimings } from './calibrate';
import { createExportFrameSource, runSerializedGpuWork } from './frameSource';
import {
  getUserAgentFamily,
  pickAudioEncoderConfig,
  pickVideoEncoderConfig,
} from './support';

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

export class CaptionFontLoadError extends Error {
  readonly result: FontLoadResult;
  constructor(result: FontLoadResult) {
    super(
      result.failedFont
        ? 'Caption font could not be loaded. Check your connection or export with a fallback font.'
        : 'Language font could not be loaded. Check your connection or export with a fallback font.'
    );
    this.name = 'CaptionFontLoadError';
    this.result = result;
  }
}

export interface ExportMp4Input {
  spec: VideoSpec;
  registry: ModuleRegistry;
  quality: ExportTier;
  look?: RenderLook;
  language?: string;
  allowFontFallback?: boolean;
  voiceBlob?: Blob | null;
  signal?: AbortSignal;
  onProgress?: (p: ExportProgress) => void;
}

export interface ExportDiagnostics {
  strategy: CopyStrategyId | 'none';
  probeText: string;
  sentinelText: string;
  tier: ExportTier;
  resolution: string;
  fps: number;
  frames: number;
  videoCodec: string;
  hardwareAcceleration: string;
  audioCodec: 'aac' | 'opus' | 'none';
  muxerBytes: number;
  measuredRenderMs: number;
  measuredEncodeMs: number;
  uaFamily: string;
  fallbacks: string[];
  summaryText: string;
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
  verifiedPictureOk: boolean;
  diagnostics: ExportDiagnostics;
}

function yieldTick(): Promise<void> {
  return new Promise((resolve) => {
    window.setTimeout(resolve, 0);
  });
}

function formatDiagnosticsSummary(d: Omit<ExportDiagnostics, 'summaryText'>): string {
  const lines = [
    `strategy: ${d.strategy}`,
    `probe: ${d.probeText}`,
    `sentinel: ${d.sentinelText}`,
    `tier: ${d.tier} (${d.resolution} @ ${d.fps} fps, ${d.frames} frames)`,
    `video: ${d.videoCodec} (${d.hardwareAcceleration})`,
    `audio: ${d.audioCodec}`,
    `muxerBytes: ${d.muxerBytes}`,
    `timing: render=${d.measuredRenderMs.toFixed(1)}ms encode=${d.measuredEncodeMs.toFixed(1)}ms`,
    `browser: ${d.uaFamily}`,
  ];
  if (d.fallbacks.length > 0) {
    lines.push(`fallbacks: ${d.fallbacks.join(' -> ')}`);
  }
  return lines.join('\n');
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

async function warmCaptionFonts(
  spec: VideoSpec,
  width: number,
  height: number,
  language?: string,
  allowFontFallback?: boolean
): Promise<void> {
  const fontLoads = collectRequiredCaptionFontLoads(spec.captions, language);
  for (const req of fontLoads) {
    const loadResult = await ensureFontLoaded(req.fontId, req.text, {
      projectLanguage: language,
    });
    if (!loadResult.ok && !allowFontFallback) {
      throw new CaptionFontLoadError(loadResult);
    }

    const reqLook = req.fontId
      ? { ...(spec.captions.look ?? {}), font: req.fontId }
      : spec.captions.look;
    await ensureCaptionFontsLoaded(
      reqLook,
      typeof document !== 'undefined' ? document.fonts : undefined,
      req.text,
      language,
      req.phraseStyle
    );
  }
  const sampleText =
    spec.captions.words?.find((w) => w.text.trim().length > 0)?.text ?? 'Sample বাংলা';

  // Warm up on a scratch 2D canvas so no stray text can remain on the composite canvas
  let scratch: OffscreenCanvas | HTMLCanvasElement | null = null;
  let scratchCtx: OffscreenCanvasRenderingContext2D | CanvasRenderingContext2D | null = null;
  if (typeof OffscreenCanvas !== 'undefined') {
    scratch = new OffscreenCanvas(width, height);
    scratchCtx = scratch.getContext('2d');
  } else if (typeof document !== 'undefined') {
    const el = document.createElement('canvas');
    el.width = width;
    el.height = height;
    scratch = el;
    scratchCtx = el.getContext('2d');
  }
  if (!scratchCtx) return;

  drawCaptions(
    scratchCtx,
    [{ text: sampleText, progress: 1, wordIndex: 0 }],
    getCaptionDrawOptions(width, height, spec, false, language)
  );
  scratchCtx.clearRect(0, 0, width, height);
  if (scratch && 'width' in scratch) {
    scratch.width = 0;
    scratch.height = 0;
  }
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
  targetDurationSec: number,
  fadeInSec = 0,
  fadeOutSec = 0,
  voiceClips?: readonly VoiceMixPiece[]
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
      if (voiceClips !== undefined) {
        const resampled = resampleLinear(raw, decoded.sampleRate, audioCfg.sampleRate);
        const placed = mixVoiceClips(resampled, audioCfg.sampleRate, voiceClips, {
          offsetSec,
          totalSec: targetDurationSec,
          defaultGain: gain,
          defaultFadeInSec: fadeInSec,
          defaultFadeOutSec: fadeOutSec,
          cutFadeSec: VOICE_EXPORT_CUT_FADE_SEC,
        });
        channels.push(placed);
      } else {
        const faded = applyFadeEnvelope(raw, decoded.sampleRate, fadeInSec, fadeOutSec);
        const limited = applyGainAndLimit(faded, gain);
        const resampled = resampleLinear(limited, decoded.sampleRate, audioCfg.sampleRate);
        const placed = placeWithOffset(resampled, audioCfg.sampleRate, offsetSec, targetDurationSec, 0.15);
        channels.push(placed);
      }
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
  const { spec, registry, look = 'standard', language, allowFontFallback = false, voiceBlob, signal, onProgress } = input;
  const plan = planExport({
    durationSec: getOutputDurationSec(spec),
    fps: spec.meta.fps,
    quality: tier,
  });

  onProgress?.({ phase: 'preparing', done: 0, total: plan.frames, ratio: 0.02, etaSec: null });

  const videoSupport = await pickVideoEncoderConfig(plan);
  if (!videoSupport) {
    throw new ExportError(
      'encoder_config',
      `No supported H.264 encoder for ${plan.width}x${plan.height}`
    );
  }
  if (signal?.aborted) {
    throw new ExportError('cancelled');
  }

  // Lazy-load mp4-muxer only on actual export start
  const { Muxer, ArrayBufferTarget } = await import('mp4-muxer');

  // Prepare voice audio track if attached (empty voiceClips means all voice was deleted)
  const hasVoiceSpec = Boolean(spec.audio.voice);
  const voiceClips = spec.edit?.voiceClips;
  const allVoiceDeleted = voiceClips !== undefined && voiceClips.length === 0;
  let audioMissing = false;
  let preparedAudio: PreparedAudio | null = null;
  if (hasVoiceSpec && !allVoiceDeleted) {
    if (voiceBlob) {
      preparedAudio = await prepareVoiceAudio(
        voiceBlob,
        spec.audio.voice!.gain,
        spec.audio.voice!.offsetSec,
        plan.durationSec,
        spec.audio.voice!.fadeInSec ?? 0,
        spec.audio.voice!.fadeOutSec ?? 0,
        voiceClips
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

  return runSerializedGpuWork(async () => {
    if (signal?.aborted) {
      throw new ExportError('cancelled');
    }

    let videoEncoder: VideoEncoder | null = null;
    let audioEncoder: AudioEncoder | null = null;
    let videoError: unknown = null;
    let audioError: unknown = null;
    let source: Awaited<ReturnType<typeof createExportFrameSource>> | null = null;

    let measuredRenderMs = 0;
    let measuredEncodeMs = 0;
    let blankSentinels = 0;
    let totalSentinels = 0;
    let usedStrategy: CopyStrategyId | 'none' = 'none';
    let fallbacks: string[] = fellBackFrom ? [`tier_fallback:${fellBackFrom}->${tier}`] : [];
    let firstProbe: ProbeClassification | null = null;
    let midProbe: ProbeClassification | null = null;

    const buildDiagnostics = (muxerBytes: number): ExportDiagnostics => {
      const probeText =
        firstProbe && midProbe
          ? `pre-caption first=${formatProbeSummary(firstProbe)} mid=${formatProbeSummary(midProbe)}`
          : 'pre-caption none';
      const sentinelText = `post-caption blank=${blankSentinels}/${totalSentinels}`;
      const base: Omit<ExportDiagnostics, 'summaryText'> = {
        strategy: usedStrategy,
        probeText,
        sentinelText,
        tier,
        resolution: `${plan.width}x${plan.height}`,
        fps: plan.fps,
        frames: plan.frames,
        videoCodec: videoSupport.codec,
        hardwareAcceleration: videoSupport.hardwareAcceleration,
        audioCodec: preparedAudio ? preparedAudio.muxerCodec : 'none',
        muxerBytes,
        measuredRenderMs,
        measuredEncodeMs,
        uaFamily: getUserAgentFamily(),
        fallbacks,
      };
      return {
        ...base,
        summaryText: formatDiagnosticsSummary(base),
      };
    };

    try {
      source = await createExportFrameSource({
        spec,
        registry,
        tier,
        width: plan.width,
        height: plan.height,
        look,
        language,
        signal,
        onContextLost: () => {
          videoError = new ExportError('context_lost');
        },
      });

      usedStrategy = source.strategy;
      firstProbe = source.initialProbes.first;
      midProbe = source.initialProbes.mid;
      if (source.fallbacks.length > 0) {
        fallbacks = [...fallbacks, ...source.fallbacks];
      }

      await warmCaptionFonts(spec, plan.width, plan.height, language, allowFontFallback);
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
        getEncoderError: () => videoError,
        renderFrame: async (idx, t, timestampUs, durationUs) => {
          const r0 = performance.now();
          const isSentinel = idx === 0 || idx % SENTINEL_INTERVAL === 0;
          const rendered = await source!.renderFrame(t, {
            drawCaptions: true,
            sampleSentinel: isSentinel,
          });
          if (isSentinel && rendered.sentinelBlank !== null) {
            totalSentinels += 1;
            if (rendered.sentinelBlank) {
              blankSentinels += 1;
            }
            if (idx === 0 && rendered.sentinelBlank) {
              const diag = buildDiagnostics(0);
              throw new ExportError(
                'render_blank',
                'First frame became blank after compositing captions',
                diag.summaryText
              );
            }
          }
          renderSumMs += performance.now() - r0;
          return new VideoFrame(rendered.canvas, {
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

      // Mid-export blank collapse check: never deliver an empty file as success
      const initialNonBlank = !firstProbe.blank || !midProbe.blank;
      if (shouldFailSentinels(blankSentinels, totalSentinels, initialNonBlank)) {
        const diag = buildDiagnostics(0);
        throw new ExportError(
          'render_blank',
          `Export sentinels failed (${blankSentinels}/${totalSentinels} blank)`,
          diag.summaryText
        );
      }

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
      const diagnostics = buildDiagnostics(blob.size);

      console.info(
        `[jexra-export] ok strategy=${diagnostics.strategy} tier=${diagnostics.tier} size=${blob.size} renderMs=${measuredRenderMs.toFixed(1)} encodeMs=${measuredEncodeMs.toFixed(1)} sentinel=post-caption:${blankSentinels}/${totalSentinels} codec=${diagnostics.videoCodec}`
      );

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
        verifiedPictureOk: true,
        diagnostics,
      };
    } catch (err) {
      if (err instanceof CaptionFontLoadError) {
        throw err;
      }
      const classified = err instanceof ExportError ? err : classifyExportRuntimeError(err);
      const diag = buildDiagnostics(0);
      if (classified.kind !== 'cancelled') {
        console.info(
          `[jexra-export] fail kind=${classified.kind} strategy=${diag.strategy} tier=${diag.tier} sentinel=post-caption:${blankSentinels}/${totalSentinels} fallbacks=${diag.fallbacks.join('|') || 'none'}`
        );
      }
      if (!classified.diagnostics && classified.kind !== 'cancelled') {
        throw new ExportError(classified.kind, classified.message, diag.summaryText);
      }
      throw classified;
    } finally {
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
      source?.dispose();
    }
  });
}

/**
 * Full in-browser MP4 export pipeline with:
 * - Self-verifying 4-strategy WebGL -> 2D copy chain (`S1 -> S2 -> S3 -> S4`)
 * - Periodic mid-export blank sentinels (never delivers a blank file)
 * - Automatic one-step resolution fallback (`1080p -> 720p -> 540p`) on encoder config error
 */
export async function exportVideoToMp4(input: ExportMp4Input): Promise<ExportMp4Result> {
  try {
    return await runSingleTierExport(input, input.quality, null);
  } catch (err) {
    if (err instanceof CaptionFontLoadError) {
      throw err;
    }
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
