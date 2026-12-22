// Orchestrates sequential multi-scene MP4 export with voice audio track, SafetyGuard, wake lock, and IDB resume.
import { ArrayBufferTarget, Muxer } from 'mp4-muxer';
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
  sortSegmentsForMux,
  type ExportJobRecord,
  type ExportSegmentRecord,
} from '../../shortkit/engine/export/idb';
import {
  EXPORT_RESOLUTIONS,
  H264_CODEC_CANDIDATES,
  bitrateForResolution,
  createEtaTracker,
  ensureEvenSize,
  estimateFileSizeMb,
  type ExportResolutionId,
} from '../../shortkit/engine/export/mp4Helpers';
import { createSafetyGuard } from '../../shortkit/engine/safetyBrowser';
import {
  detectTier,
  readBrowserTierInput,
  settingsForTier,
} from '../../story/deviceTier';
import {
  loadPerfHistory,
  recordPerfEntry,
  type PerfFailureReason,
  type StoryResId,
} from '../../story/perfHistory';
import { prepareFilmAudio } from './audio';
import { encodeFilmAudio, type EncodedFilmAudio } from './audioEncode';
import { FILM_FPS, computeSceneFrameRanges } from './frames';
import { computeResumeProgress, makeFilmJobId } from './plan';
import { runSceneEncode } from './sceneRunner';
import {
  FilmExportError,
  type FilmExportOptions,
  type FilmExportResult,
} from './types';

export function canExportFilm(): boolean {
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
        if (res.supported) return { codec, hardwareAcceleration };
      } catch {
        // try next profile
      }
    }
  }

  throw new FilmExportError(
    'unsupported',
    "This browser can't make MP4 here. Try Chrome on Android or a newer iPhone browser.",
    false
  );
}

function throwIfAborted(signal?: AbortSignal) {
  if (signal?.aborted) {
    throw new FilmExportError('cancelled', 'Export cancelled.', true);
  }
}

export async function getSavedFilmResumeInfo(
  draftId: string,
  basedOn: string,
  resolution: ExportResolutionId,
  totalScenes: number
): Promise<{ jobId: string; doneCount: number; totalScenes: number } | null> {
  if (!draftId || !basedOn || totalScenes <= 0) return null;
  const jobId = makeFilmJobId(draftId, basedOn, resolution);
  try {
    const job = await getExportJob(jobId);
    if (!job || job.totalSegments !== totalScenes || job.completedSegments.length === 0) {
      return null;
    }
    const { doneCount } = computeResumeProgress(job.completedSegments, totalScenes);
    if (doneCount <= 0 || doneCount >= totalScenes) return null;
    return { jobId, doneCount, totalScenes };
  } catch {
    return null;
  }
}

export async function clearFilmExportJob(
  draftId: string,
  basedOn: string,
  resolution: ExportResolutionId
): Promise<void> {
  if (!draftId || !basedOn) return;
  try {
    await deleteExportJob(makeFilmJobId(draftId, basedOn, resolution));
  } catch {
    // ignore cleanup failures
  }
}

function recordPerfSafely(
  resolution: ExportResolutionId,
  frames: number,
  msPerFrame: number,
  ok: boolean,
  reason?: PerfFailureReason
) {
  if (resolution !== '360p' && resolution !== '540p' && resolution !== '720p') return;
  recordPerfEntry({
    ts: Date.now(),
    resId: resolution as StoryResId,
    frames,
    msPerFrame,
    ok,
    ...(reason ? { reason } : {}),
  });
}

/**
 * Exports a complete multi-scene FilmPlan + user voice Blob into a single MP4 (H.264 + AAC/Opus).
 * Falls back cleanly to video-only MP4 with a warning when no audio encoder is available.
 */
export async function exportFilm(opts: FilmExportOptions): Promise<FilmExportResult> {
  if (!canExportFilm()) {
    throw new FilmExportError(
      'unsupported',
      "This browser can't make MP4 here. Try Chrome on Android or a newer iPhone browser.",
      false
    );
  }
  throwIfAborted(opts.signal);

  const startedAt = performance.now();
  const warnings: string[] = [];
  const pushWarning = (msg: string) => {
    warnings.push(msg);
    opts.onWarning?.(msg);
  };

  const preset = EXPORT_RESOLUTIONS[opts.resolution];
  const { width, height } = ensureEvenSize(preset.width, preset.height);
  const bitrate = bitrateForResolution(height, preset.bitrate);

  const { totalFrames, scenes: ranges } = computeSceneFrameRanges(opts.plan, FILM_FPS);
  if (ranges.length === 0 || totalFrames === 0) {
    throw new FilmExportError('encoder', 'No scenes are ready to export yet.', false);
  }

  const estimatedSizeMb = estimateFileSizeMb(totalFrames, FILM_FPS, bitrate);
  const tier = detectTier(readBrowserTierInput(false, loadPerfHistory()));
  const tierSettings = settingsForTier(tier);
  const shadowRes: 1024 | 2048 =
    opts.gentle || tierSettings.shadow !== 2048 ? 1024 : 2048;

  const jobId = makeFilmJobId(opts.draft.id, opts.plan.basedOn, opts.resolution);
  let storageOk = true;
  let wakeLock: { release?: () => Promise<void> } | null = null;
  const guard = createSafetyGuard();
  guard.beforeJob('film-export');

  let completedFrames = 0;
  let encodedAnyMs = 0;
  let encodedAnyFrames = 0;

  try {
    opts.onPhase?.('preparing');
    await cleanupExpiredExports().catch(() => 0);

    try {
      const nav = navigator as Navigator & {
        wakeLock?: { request: (type: 'screen') => Promise<{ release: () => Promise<void> }> };
      };
      wakeLock = (await nav.wakeLock?.request('screen')) ?? null;
    } catch {
      wakeLock = null;
    }

    const selectedVideo = await selectSupportedH264Config(width, height, bitrate, FILM_FPS);
    throwIfAborted(opts.signal);

    // Prepare and encode voice audio first (fail early on corrupt/undecodable voice)
    let encodedAudio: EncodedFilmAudio | null = null;
    if (!opts.videoOnly && opts.voiceBlob) {
      opts.onPhase?.('audio', 'Preparing your voice track…');
      opts.onProgress?.({
        phase: 'audio',
        frame: 0,
        totalFrames,
        percent: 1,
        sceneIndex: 0,
        totalScenes: ranges.length,
        etaSec: null,
        msPerFrame: 0,
        estimatedSizeMb,
        hasAudio: false,
        audioCodec: null,
      });

      const preparedAudio = await prepareFilmAudio(opts.voiceBlob, opts.plan.timeline);
      throwIfAborted(opts.signal);

      encodedAudio = await encodeFilmAudio(preparedAudio, {
        signal: opts.signal,
      });
      if (!encodedAudio) {
        pushWarning(
          'This browser cannot add voice audio to MP4. Exporting video only — you can download your voice separately.'
        );
      }
    }

    // Load or create IDB resume job
    let jobRecord: ExportJobRecord | null = null;
    let resumed = false;
    const inMemorySegments = new Map<number, ExportSegmentRecord>();

    try {
      const existing = await getExportJob(jobId);
      if (
        existing &&
        existing.config.totalFrames === totalFrames &&
        existing.config.width === width &&
        existing.config.height === height &&
        existing.totalSegments === ranges.length
      ) {
        jobRecord = existing;
        resumed = existing.completedSegments.length > 0;
      }
    } catch {
      storageOk = false;
      pushWarning('Device resume storage is unavailable — keeping export progress in memory.');
    }

    if (!jobRecord) {
      jobRecord = {
        jobId,
        createdAt: Date.now(),
        updatedAt: Date.now(),
        config: {
          setId: 'film',
          demoId: null,
          hour: 'afternoon',
          resId: opts.resolution,
          durationPreset: 'full',
          scale: preset.scale,
          width,
          height,
          bitrate,
          fps: FILM_FPS,
          totalFrames,
          gentle: opts.gentle,
          sky2k: false,
        },
        codec: selectedVideo.codec,
        decoderDescription: null,
        totalSegments: ranges.length,
        completedSegments: [],
      };
      if (storageOk) {
        try {
          await saveExportJob(jobRecord);
        } catch {
          storageOk = false;
          pushWarning('Device resume storage is full — keeping export progress in memory.');
        }
      }
    }

    const completedSet = new Set<number>(jobRecord.completedSegments);
    for (const r of ranges) {
      if (completedSet.has(r.sceneIndex)) {
        completedFrames += r.frameCount;
      }
    }

    const eta = createEtaTracker(18);
    let activeIdx = 0;

    while (activeIdx < ranges.length) {
      const range = ranges[activeIdx];
      if (completedSet.has(range.sceneIndex)) {
        activeIdx += 1;
        continue;
      }

      throwIfAborted(opts.signal);
      opts.onPhase?.('scene', `Scene ${range.sceneIndex + 1} of ${ranges.length}`);

      const scenePlan = opts.plan.scenes[range.sceneIndex];
      const baseCompletedFrames = completedFrames;
      const result = await runSceneEncode({
        scenePlan,
        worlds: opts.plan.worlds,
        range,
        scale: preset.scale,
        width,
        height,
        bitrate,
        codec: selectedVideo.codec,
        hardwareAcceleration: selectedVideo.hardwareAcceleration,
        shadowRes,
        gentle: opts.gentle,
        deviceTier: tier,
        guard,
        signal: opts.signal,
        onFrameEncoded: (localFrame, elapsedMs) => {
          const doneFrames = baseCompletedFrames + localFrame + 1;
          const remaining = Math.max(0, totalFrames - doneFrames);
          const { avgFrameMs, etaSec } = eta.push(elapsedMs, remaining);
          opts.onProgress?.({
            phase: 'scene',
            frame: doneFrames,
            totalFrames,
            percent: Math.min(96, Math.round((doneFrames / totalFrames) * 95)),
            sceneIndex: range.sceneIndex,
            totalScenes: ranges.length,
            etaSec: etaSec > 0 ? Math.ceil(etaSec) : null,
            msPerFrame: avgFrameMs,
            estimatedSizeMb,
            hasAudio: Boolean(encodedAudio),
            audioCodec: encodedAudio?.codec ?? null,
          });
        },
      });

      encodedAnyMs += result.avgFrameMs * result.encodedFrames;
      encodedAnyFrames += result.encodedFrames;
      completedFrames = baseCompletedFrames + result.encodedFrames;

      // Verify AVCC decoderConfig consistency across resumed scenes
      if (
        resumed &&
        jobRecord.decoderDescription &&
        result.decoderDescription &&
        !bytesEqual(jobRecord.decoderDescription, result.decoderDescription)
      ) {
        if (storageOk) {
          await deleteExportSegments(jobId).catch(() => undefined);
        }
        inMemorySegments.clear();
        completedSet.clear();
        completedFrames = 0;
        resumed = false;
        jobRecord.decoderDescription = result.decoderDescription;
        jobRecord.completedSegments = [];
        jobRecord.updatedAt = Date.now();
        if (storageOk) {
          await saveExportJob(jobRecord).catch(() => {
            storageOk = false;
          });
        }
        pushWarning('Video encoder settings changed after resume — restarted from scene 1.');
        activeIdx = 0;
        continue;
      }

      if (!jobRecord.decoderDescription && result.decoderDescription) {
        jobRecord.decoderDescription = result.decoderDescription;
      }

      const segRecord: ExportSegmentRecord = {
        key: makeSegmentKey(jobId, range.sceneIndex),
        jobId,
        segmentIndex: range.sceneIndex,
        f0: range.startFrame,
        f1: range.endFrame - 1,
        chunks: result.chunks,
        decoderDescription: result.decoderDescription,
        createdAt: Date.now(),
      };

      if (storageOk) {
        try {
          await saveExportSegment(segRecord);
        } catch {
          storageOk = false;
          inMemorySegments.set(range.sceneIndex, segRecord);
          pushWarning('Storage filled up during save — finishing export in memory.');
        }
      } else {
        inMemorySegments.set(range.sceneIndex, segRecord);
      }

      completedSet.add(range.sceneIndex);
      jobRecord.completedSegments = Array.from(completedSet).sort((a, b) => a - b);
      jobRecord.updatedAt = Date.now();

      if (storageOk) {
        try {
          await saveExportJob(jobRecord);
        } catch {
          storageOk = false;
        }
      }

      opts.onSceneSaved?.(completedSet.size, ranges.length, jobId);

      // Duty-cycle cooling pause between scenes when Gentle mode is on
      if (opts.gentle && range.sceneIndex < ranges.length - 1) {
        await guard.burst({
          signal: opts.signal,
          onCoolingTick: opts.onCooling,
          onHotPause: opts.onHotPause,
        });
      }

      activeIdx += 1;
    }

    throwIfAborted(opts.signal);
    opts.onPhase?.('muxing', 'Combining video and voice…');
    opts.onProgress?.({
      phase: 'muxing',
      frame: totalFrames,
      totalFrames,
      percent: 97,
      sceneIndex: ranges.length - 1,
      totalScenes: ranges.length,
      etaSec: 2,
      msPerFrame: encodedAnyFrames > 0 ? encodedAnyMs / encodedAnyFrames : 0,
      estimatedSizeMb,
      hasAudio: Boolean(encodedAudio),
      audioCodec: encodedAudio?.codec ?? null,
    });

    // Collect ordered segments (IDB + any in-memory fallback segments)
    const segByIdx = new Map<number, ExportSegmentRecord>();
    if (storageOk || resumed) {
      try {
        const stored = await getExportSegments(jobId);
        for (const s of stored) segByIdx.set(s.segmentIndex, s);
      } catch {
        // use whatever is in memory
      }
    }
    for (const [idx, s] of inMemorySegments.entries()) {
      segByIdx.set(idx, s);
    }
    const orderedSegments = sortSegmentsForMux(Array.from(segByIdx.values()));
    if (orderedSegments.length < ranges.length) {
      throw new FilmExportError(
        'storage',
        'Some finished scenes could not be read back from storage. Please retry the export.',
        true
      );
    }

    const muxVideoDesc =
      jobRecord.decoderDescription ??
      orderedSegments.find((s) => s.decoderDescription)?.decoderDescription ??
      undefined;

    const target = new ArrayBufferTarget();
    const muxer = new Muxer({
      target,
      video: {
        codec: 'avc',
        width,
        height,
        frameRate: FILM_FPS,
      },
      audio: encodedAudio
        ? {
            codec: encodedAudio.codec,
            numberOfChannels: encodedAudio.numberOfChannels,
            sampleRate: encodedAudio.sampleRate,
          }
        : undefined,
      fastStart: 'in-memory',
      firstTimestampBehavior: 'strict',
    });

    // Feed all video chunks sequentially with global timestamps
    let vIdx = 0;
    let totalVideoChunks = 0;
    for (const seg of orderedSegments) {
      for (const serialized of seg.chunks) {
        const chunk = new EncodedVideoChunk({
          type: serialized.type,
          timestamp: serialized.timestamp,
          duration: serialized.duration,
          data: serialized.data,
        });
        const meta: EncodedVideoChunkMetadata | undefined =
          vIdx === 0
            ? {
                decoderConfig: {
                  codec: selectedVideo.codec,
                  codedWidth: width,
                  codedHeight: height,
                  description: muxVideoDesc,
                },
              }
            : undefined;
        muxer.addVideoChunk(chunk, meta);
        vIdx += 1;
        totalVideoChunks += 1;
      }
    }

    // Feed buffered audio chunks with their drift-free microsecond timestamps
    if (encodedAudio) {
      for (let aIdx = 0; aIdx < encodedAudio.chunks.length; aIdx += 1) {
        const serialized = encodedAudio.chunks[aIdx];
        const chunk = new EncodedAudioChunk({
          type: serialized.type,
          timestamp: serialized.timestamp,
          duration: serialized.duration,
          data: serialized.data,
        });
        const meta: EncodedAudioChunkMetadata | undefined =
          aIdx === 0
            ? {
                decoderConfig: {
                  codec: encodedAudio.webCodecsCodec,
                  sampleRate: encodedAudio.sampleRate,
                  numberOfChannels: encodedAudio.numberOfChannels,
                  ...(encodedAudio.decoderDescription
                    ? { description: encodedAudio.decoderDescription }
                    : {}),
                },
              }
            : undefined;
        muxer.addAudioChunk(chunk, meta);
      }
    }

    muxer.finalize();
    const blob = new Blob([target.buffer], { type: 'video/mp4' });
    if (blob.size <= 0) {
      throw new FilmExportError('encoder', 'The finished MP4 file was empty. Please retry.', true);
    }

    const durationSec = totalVideoChunks / FILM_FPS;
    if (Math.abs(durationSec - opts.plan.timeline.totalSec) > 0.25) {
      pushWarning('Video length drifted slightly from plan timing.');
    }

    // Clean up resume job on success
    await deleteExportJob(jobId).catch(() => undefined);

    const avgMs = encodedAnyFrames > 0 ? encodedAnyMs / encodedAnyFrames : 0;
    if (encodedAnyFrames > 0) {
      recordPerfSafely(opts.resolution, totalFrames, avgMs, true);
    }

    return {
      blob,
      durationSec,
      totalFrames,
      hasAudio: Boolean(encodedAudio),
      audioCodec: encodedAudio?.codec ?? null,
      resolution: opts.resolution,
      width,
      height,
      elapsedMs: performance.now() - startedAt,
      resumed,
      warnings,
    };
  } catch (err) {
    const filmErr =
      err instanceof FilmExportError
        ? err
        : (err as { name?: string })?.name === 'AbortError'
          ? new FilmExportError('cancelled', 'Export cancelled.', true)
          : new FilmExportError('encoder', 'Could not finish making the MP4. Please retry.', true);

    if (filmErr.kind === 'cancelled') {
      // Explicit cancel clears the resume job so nothing stale lingers
      await deleteExportJob(jobId).catch(() => undefined);
    } else if (filmErr.kind === 'contextLost') {
      recordPerfSafely(opts.resolution, completedFrames, 0, false, 'context_lost');
    } else if (filmErr.kind === 'memory') {
      recordPerfSafely(opts.resolution, completedFrames, 0, false, 'budget');
    } else {
      recordPerfSafely(opts.resolution, completedFrames, 0, false, 'error');
    }
    throw filmErr;
  } finally {
    guard.dispose();
    if (wakeLock?.release) {
      try {
        await wakeLock.release();
      } catch {
        // ignore release failures
      }
    }
  }
}
