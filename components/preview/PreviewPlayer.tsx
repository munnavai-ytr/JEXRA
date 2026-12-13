'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  Download,
  Maximize2,
  Minimize2,
  Pause,
  Play,
  Repeat,
  RotateCcw,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { isThreeVideoCode } from '@/lib/codeVideo/codeValidator';
import type { GeneratedVideoCode } from '@/lib/codeVideo/types';
import {
  loadApprovedCodeVideoImageBitmaps,
  SandboxVideoHost,
} from '@/lib/codeVideo/sandboxHost';
import type { SceneDocument } from '@/lib/sceneSchema';
import {
  AnyImageSource,
  createRendererCache,
  ensureRendererFontsLoaded,
  preloadSceneImages,
  renderFrame,
} from '@/src/lib/renderer';
import { useAppStore } from '@/store/useAppStore';
import {
  createDefaultProjectAudioSettings,
  derivePreviewVoiceChipState,
  getAudioKeyForProject,
  hasPlayableProjectVoice,
  loadProjectAudioSettings,
  type PreviewVoiceChipState,
  type ProjectAudioSettings,
  subscribeProjectAudioChanges,
} from '@/lib/audio/audioStore';
import {
  createWebAudioContext,
  decodeAudioBytes,
} from '@/lib/audio/mixer';
import {
  buildSceneSfxCues,
  createSfxAudioBuffer,
  extractSceneStartTimes,
} from '@/lib/audio/sfx';
import { ExportModal } from './ExportModal';
import type { VoiceTimeline } from '@/lib/sync/voiceTimeline';
import {
  drawCaptionOverlay,
  resolveCaptionTimeline,
} from '@/lib/captions/captionOverlay';
import {
  type CaptionSettings,
  normalizeCaptionSettings,
} from '@/lib/captions/types';

interface PreviewPlayerProps {
  projectId?: string;
  sceneDoc?: SceneDocument | null;
  videoCode?: GeneratedVideoCode | null;
  captionSettings?: Partial<CaptionSettings> | null;
  timeline?: VoiceTimeline | null;
  currentTime: number;
  onTimeChange: (timeSec: number) => void;
  onExportSaved?: () => void;
  onRenderTiming?: (renderMs: number) => void;
  onThreeFallback?: (reason: string) => void;
  voiceExpectedOn?: boolean;
  onRetryVoice?: () => void;
  exportActive?: boolean;
}

function formatTime(sec: number): string {
  const safe = Math.max(0, sec);
  const mins = Math.floor(safe / 60);
  const secs = Math.floor(safe % 60);
  const tenths = Math.floor((safe % 1) * 10);
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}.${tenths}`;
}

export function PreviewPlayer({
  projectId,
  sceneDoc,
  videoCode,
  captionSettings,
  timeline,
  currentTime,
  onTimeChange,
  onExportSaved,
  onRenderTiming,
  onThreeFallback,
  voiceExpectedOn,
  onRetryVoice,
  exportActive,
}: PreviewPlayerProps) {
  const lowEndMode = useAppStore((s) => s.settings.lowEndMode);
  const globalAutoVoiceOnCreate = useAppStore((s) => s.settings.autoVoiceOnCreate !== false);
  const effectiveVoiceExpectedOn = voiceExpectedOn ?? globalAutoVoiceOnCreate;
  const storeDraftId = useAppStore((s) => s.draft.id);
  const storeDraftCaptions = useAppStore((s) => s.draft.captions);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const cacheRef = useRef(createRendererCache());
  const imagesRef = useRef<Map<string, AnyImageSource>>(new Map());
  const sandboxHostRef = useRef<SandboxVideoHost | null>(null);
  const renderInFlightRef = useRef(false);
  const queuedTimeRef = useRef<number | null>(null);
  const renderGenerationRef = useRef(0);

  const [isPlaying, setIsPlaying] = useState(false);
  const [loop, setLoop] = useState(true);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [assetsReady, setAssetsReady] = useState(false);
  const [sandboxError, setSandboxError] = useState('');
  const [sandboxRetryNonce, setSandboxRetryNonce] = useState(0);
  const [fallbackKey, setFallbackKey] = useState<{
    videoCode: GeneratedVideoCode;
    retryNonce: number;
  } | null>(null);
  const [exportOpen, setExportOpen] = useState(false);
  const isExportActive = exportOpen || Boolean(exportActive);

  useEffect(() => {
    if (isExportActive) {
      setIsPlaying(false);
    }
  }, [isExportActive]);

  const timeRef = useRef(currentTime);
  useEffect(() => {
    timeRef.current = currentTime;
  }, [currentTime]);

  const activeMeta = useMemo(() => {
    if (videoCode) {
      return {
        title: videoCode.meta.title,
        aspect: videoCode.meta.aspect,
        width: videoCode.meta.width,
        height: videoCode.meta.height,
        fps: videoCode.meta.fps,
        sceneCount: Math.max(1, videoCode.scenesSummary.length),
      };
    }
    if (sceneDoc) {
      return {
        title: sceneDoc.meta.title,
        aspect: sceneDoc.meta.aspect,
        width: sceneDoc.meta.width,
        height: sceneDoc.meta.height,
        fps: sceneDoc.meta.fps,
        sceneCount: Math.max(1, sceneDoc.scenes.length),
      };
    }
    return {
      title: 'Preview',
      aspect: '9:16' as const,
      width: 720,
      height: 1280,
      fps: 30 as const,
      sceneCount: 1,
    };
  }, [videoCode, sceneDoc]);

  const [audioDurationSec, setAudioDurationSec] = useState(0);
  const [voiceChipState, setVoiceChipState] = useState<PreviewVoiceChipState>(() =>
    derivePreviewVoiceChipState(
      createDefaultProjectAudioSettings(projectId),
      effectiveVoiceExpectedOn
    )
  );

  const audioKey = useMemo(() => getAudioKeyForProject(projectId), [projectId]);
  const audioSettingsRef = useRef<ProjectAudioSettings>(createDefaultProjectAudioSettings(audioKey));
  const audioCtxRef = useRef<AudioContext | null>(null);
  const voiceBufferRef = useRef<AudioBuffer | null>(null);
  const decodedBytesRef = useRef<ArrayBuffer | null>(null);
  const sfxBufferCacheRef = useRef<Map<string, AudioBuffer>>(new Map());
  const activeAudioSourcesRef = useRef<AudioBufferSourceNode[]>([]);
  const voiceGainNodeRef = useRef<GainNode | null>(null);
  const sfxGainNodeRef = useRef<GainNode | null>(null);

  const sceneStartTimes = useMemo(
    () => extractSceneStartTimes({ videoCode, sceneDoc }),
    [videoCode, sceneDoc]
  );

  const baseVideoDuration = useMemo(() => {
    if (videoCode) {
      return Math.max(0.5, videoCode.meta.totalDuration);
    }
    if (sceneDoc) {
      return Math.max(
        0.5,
        sceneDoc.scenes.reduce((acc, s) => acc + s.duration, 0)
      );
    }
    return 0.5;
  }, [videoCode, sceneDoc]);

  const totalDuration = useMemo(
    () => Math.max(baseVideoDuration, audioDurationSec),
    [baseVideoDuration, audioDurationSec]
  );

  const effectiveCaptions = useMemo(
    () =>
      normalizeCaptionSettings(
        captionSettings ?? (projectId && projectId === storeDraftId ? storeDraftCaptions : undefined)
      ),
    [captionSettings, projectId, storeDraftId, storeDraftCaptions]
  );

  const effectiveTimeline = useMemo(
    () =>
      resolveCaptionTimeline({
        timeline,
        videoCode,
        sceneDoc,
        durationSec: totalDuration,
      }),
    [timeline, videoCode, sceneDoc, totalDuration]
  );

  const fallbackTo2DScene = Boolean(
    videoCode &&
      fallbackKey &&
      fallbackKey.videoCode === videoCode &&
      fallbackKey.retryNonce === sandboxRetryNonce
  );

  const effectiveVideoCode = fallbackTo2DScene ? null : videoCode;

  // Load Google fonts & assets OR initialize isolated Code-to-Video sandbox
  useEffect(() => {
    let active = true;
    const myGen = ++renderGenerationRef.current;
    renderInFlightRef.current = false;
    queuedTimeRef.current = null;

    if (effectiveVideoCode) {
      if (isExportActive) {
        sandboxHostRef.current?.dispose();
        sandboxHostRef.current = null;
        return () => {
          active = false;
        };
      }
      let createdHost: SandboxVideoHost | null = null;
      let loadedBitmaps: { id: string; bitmap: ImageBitmap }[] = [];
      const enable3D =
        (effectiveVideoCode.meta.renderMode ??
          (isThreeVideoCode(effectiveVideoCode.code) ? '3d' : '2d')) === '3d';

      const boot = async () => {
        try {
          await Promise.resolve();
          if (!active || renderGenerationRef.current !== myGen) return;
          setAssetsReady(false);
          setSandboxError('');

          const [bitmaps] = await Promise.all([
            loadApprovedCodeVideoImageBitmaps(effectiveVideoCode.meta.uploadedImageId),
            ensureRendererFontsLoaded(),
          ]);
          loadedBitmaps = bitmaps;
          if (!active) {
            for (const item of bitmaps) {
              try {
                item.bitmap.close();
              } catch {
                // Ignore
              }
            }
            return;
          }

          createdHost = await SandboxVideoHost.create({ enable3D });
          if (!active) {
            createdHost.dispose();
            for (const item of bitmaps) {
              try {
                item.bitmap.close();
              } catch {
                // Ignore
              }
            }
            return;
          }

          await createdHost.init(effectiveVideoCode, {
            width: effectiveVideoCode.meta.width,
            height: effectiveVideoCode.meta.height,
            fps: lowEndMode ? 24 : effectiveVideoCode.meta.fps,
            imageEntries: bitmaps,
          });
          // Bitmaps were transferred into sandbox
          loadedBitmaps = [];

          if (!active || renderGenerationRef.current !== myGen) {
            createdHost.dispose();
            return;
          }

          sandboxHostRef.current?.dispose();
          sandboxHostRef.current = createdHost;
          setAssetsReady(true);
        } catch (err) {
          createdHost?.dispose();
          for (const item of loadedBitmaps) {
            try {
              item.bitmap.close();
            } catch {
              // Ignore
            }
          }
          if (active && renderGenerationRef.current === myGen) {
            const msg =
              err instanceof Error ? err.message : 'Failed to initialize video runtime.';
            if (enable3D && /3D is not supported/i.test(msg)) {
              onThreeFallback?.(msg);
              if (sceneDoc && effectiveVideoCode) {
                setFallbackKey({
                  videoCode: effectiveVideoCode,
                  retryNonce: sandboxRetryNonce,
                });
                return;
              }
            }
            setSandboxError(msg);
          }
        }
      };

      void boot();

      return () => {
        active = false;
        renderGenerationRef.current += 1;
        sandboxHostRef.current?.dispose();
        sandboxHostRef.current = null;
      };
    }

    if (sceneDoc) {
      Promise.resolve()
        .then(() => {
          if (!active) return;
          setAssetsReady(false);
          setSandboxError('');
          return Promise.all([
            ensureRendererFontsLoaded(),
            preloadSceneImages(sceneDoc, imagesRef.current),
          ]);
        })
        .then((res) => {
          if (active && res) setAssetsReady(true);
        });
    }

    return () => {
      active = false;
    };
  }, [effectiveVideoCode, sceneDoc, lowEndMode, sandboxRetryNonce, onThreeFallback, isExportActive]);

  const computeSurfaceSize = useCallback(() => {
    const dprCap =
      typeof window !== 'undefined'
        ? Math.min(lowEndMode ? 1 : 1.5, window.devicePixelRatio || 1)
        : 1;
    const scale = lowEndMode ? 0.65 * dprCap : Math.min(1, 0.85 * dprCap);
    const targetW = Math.max(2, Math.round((activeMeta.width * scale) / 2) * 2);
    const targetH = Math.max(2, Math.round((activeMeta.height * scale) / 2) * 2);
    return { targetW, targetH };
  }, [activeMeta.width, activeMeta.height, lowEndMode]);

  const drawSandboxTime = useCallback(
    async (t: number) => {
      const host = sandboxHostRef.current;
      if (!host || !effectiveVideoCode) return;

      if (renderInFlightRef.current) {
        queuedTimeRef.current = t;
        return;
      }

      renderInFlightRef.current = true;
      const activeGen = renderGenerationRef.current;

      try {
        let nextT: number | null = t;
        while (nextT !== null) {
          const targetT = nextT;
          queuedTimeRef.current = null;

          if (
            renderGenerationRef.current !== activeGen ||
            !sandboxHostRef.current ||
            (typeof document !== 'undefined' && document.visibilityState === 'hidden')
          ) {
            break;
          }

          const canvas = canvasRef.current;
          if (!canvas) break;
          const ctx = canvas.getContext('2d');
          if (!ctx) break;

          const { targetW, targetH } = computeSurfaceSize();
          if (canvas.width !== targetW || canvas.height !== targetH) {
            canvas.width = targetW;
            canvas.height = targetH;
          }

          const clampedTargetT =
            targetT >= baseVideoDuration
              ? Math.max(0, baseVideoDuration - 0.001)
              : targetT;
          const effectiveFps = lowEndMode ? 24 : activeMeta.fps;
          const t0 = typeof performance !== 'undefined' ? performance.now() : 0;
          const bitmap = await sandboxHostRef.current.renderFrameBitmap({
            timeSec: clampedTargetT,
            width: targetW,
            height: targetH,
            duration: baseVideoDuration,
            fps: effectiveFps,
            frameIndex: Math.floor(clampedTargetT * effectiveFps),
          });
          const hostRenderMs = sandboxHostRef.current.getLastFrameRenderMs();
          if (hostRenderMs !== null) {
            onRenderTiming?.(hostRenderMs);
          } else if (t0 > 0 && typeof performance !== 'undefined') {
            onRenderTiming?.(performance.now() - t0);
          }

          try {
            if (renderGenerationRef.current === activeGen) {
              ctx.fillStyle = '#09090b';
              ctx.fillRect(0, 0, targetW, targetH);
              ctx.drawImage(bitmap, 0, 0, targetW, targetH);
              const captionDuration = Math.max(
                baseVideoDuration,
                totalDuration,
                effectiveTimeline?.duration ?? 0
              );
              const captionT =
                targetT >= captionDuration ? Math.max(0, captionDuration - 0.001) : targetT;
              drawCaptionOverlay(ctx, {
                width: targetW,
                height: targetH,
                t: captionT,
                timeline: effectiveTimeline,
                captions: effectiveCaptions,
              });
            }
          } finally {
            try {
              bitmap.close();
            } catch {
              // Ignore bitmap close error
            }
          }

          nextT = queuedTimeRef.current;
        }
      } catch (err) {
        if (!(err instanceof DOMException && err.name === 'AbortError')) {
          const msg = err instanceof Error ? err.message : 'Frame render error.';
          if (/3D is not supported/i.test(msg)) {
            onThreeFallback?.(msg);
            if (sceneDoc && effectiveVideoCode) {
              setFallbackKey({
                videoCode: effectiveVideoCode,
                retryNonce: sandboxRetryNonce,
              });
              return;
            }
          }
          setSandboxError(msg);
          setIsPlaying(false);
        }
      } finally {
        renderInFlightRef.current = false;
      }
    },
    [
      effectiveVideoCode,
      computeSurfaceSize,
      lowEndMode,
      activeMeta.fps,
      baseVideoDuration,
      totalDuration,
      effectiveTimeline,
      effectiveCaptions,
      onRenderTiming,
      onThreeFallback,
      sceneDoc,
      sandboxRetryNonce,
    ]
  );

  const drawAtTime = useCallback(
    (t: number) => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') {
        return;
      }
      if (effectiveVideoCode) {
        void drawSandboxTime(t);
        return;
      }
      if (!sceneDoc) return;

      const safeT =
        t >= baseVideoDuration ? Math.max(0, baseVideoDuration - 0.001) : t;
      const canvas = canvasRef.current;
      if (!canvas) return;
      const ctx = canvas.getContext('2d');
      if (!ctx) return;

      const { targetW, targetH } = computeSurfaceSize();
      if (canvas.width !== targetW || canvas.height !== targetH) {
        canvas.width = targetW;
        canvas.height = targetH;
      }

      renderFrame(ctx, sceneDoc, safeT, targetW, targetH, {
        images: imagesRef.current,
        cache: cacheRef.current,
        lowEndMode,
      });

      const captionDuration = Math.max(
        baseVideoDuration,
        totalDuration,
        effectiveTimeline?.duration ?? 0
      );
      const captionT = t >= captionDuration ? Math.max(0, captionDuration - 0.001) : t;
      drawCaptionOverlay(ctx, {
        width: targetW,
        height: targetH,
        t: captionT,
        timeline: effectiveTimeline,
        captions: effectiveCaptions,
      });
    },
    [
      effectiveVideoCode,
      sceneDoc,
      computeSurfaceSize,
      lowEndMode,
      drawSandboxTime,
      baseVideoDuration,
      totalDuration,
      effectiveTimeline,
      effectiveCaptions,
    ]
  );

  const stopPreviewAudio = useCallback(() => {
    const sources = activeAudioSourcesRef.current;
    activeAudioSourcesRef.current = [];
    for (const src of sources) {
      try {
        src.onended = null;
        src.stop();
        src.disconnect();
      } catch {
        // Ignore stopped node errors
      }
    }
  }, []);

  const ensureAudioContext = useCallback((): AudioContext | null => {
    if (!audioCtxRef.current || audioCtxRef.current.state === 'closed') {
      const ctx = createWebAudioContext();
      if (!ctx) return null;
      audioCtxRef.current = ctx;
      sfxBufferCacheRef.current.clear();
      voiceGainNodeRef.current = ctx.createGain();
      voiceGainNodeRef.current.connect(ctx.destination);
      sfxGainNodeRef.current = ctx.createGain();
      sfxGainNodeRef.current.connect(ctx.destination);
    }
    return audioCtxRef.current;
  }, []);

  const startPreviewAudioAt = useCallback(
    async (offsetSec: number) => {
      stopPreviewAudio();
      const cfg = audioSettingsRef.current;
      const hasVoice = hasPlayableProjectVoice(cfg);
      const hasSfx = cfg.sfxEnabled && cfg.sfxStyle !== 'off';
      if (!hasVoice && !hasSfx) return;

      const ctx = ensureAudioContext();
      if (!ctx) return;

      if (ctx.state === 'suspended') {
        await ctx.resume().catch(() => undefined);
      }

      if (voiceGainNodeRef.current) {
        voiceGainNodeRef.current.gain.value = Math.max(0, Math.min(1.5, cfg.voiceGain));
      }
      if (sfxGainNodeRef.current) {
        sfxGainNodeRef.current.gain.value = Math.max(0, Math.min(1.5, cfg.sfxGain));
      }

      if (hasVoice && cfg.voiceBytes && !voiceBufferRef.current) {
        try {
          voiceBufferRef.current = await decodeAudioBytes(ctx, cfg.voiceBytes);
          decodedBytesRef.current = cfg.voiceBytes;
        } catch {
          voiceBufferRef.current = null;
        }
      }

      const startAtCtxTime = ctx.currentTime + 0.015;
      const safeOffset = Math.max(0, offsetSec);

      if (hasVoice && voiceBufferRef.current && voiceGainNodeRef.current) {
        if (safeOffset < voiceBufferRef.current.duration) {
          const src = ctx.createBufferSource();
          src.buffer = voiceBufferRef.current;
          src.connect(voiceGainNodeRef.current);
          src.start(startAtCtxTime, safeOffset);
          activeAudioSourcesRef.current.push(src);
        }
      }

      if (hasSfx && sfxGainNodeRef.current) {
        const cues = buildSceneSfxCues({
          sceneStartTimes,
          totalDuration,
          style: cfg.sfxStyle,
        });
        for (const cue of cues) {
          if (cue.timeSec + 0.02 < safeOffset) continue;
          const cacheId = `${cue.type}:${cue.seed}`;
          let sfxBuf = sfxBufferCacheRef.current.get(cacheId);
          if (!sfxBuf) {
            sfxBuf = createSfxAudioBuffer(ctx, cue.type, cue.seed);
            sfxBufferCacheRef.current.set(cacheId, sfxBuf);
          }
          const src = ctx.createBufferSource();
          src.buffer = sfxBuf;
          const cueGain = ctx.createGain();
          cueGain.gain.value = cue.gain;
          src.connect(cueGain);
          cueGain.connect(sfxGainNodeRef.current);
          const delaySec = Math.max(0, cue.timeSec - safeOffset);
          src.start(startAtCtxTime + delaySec);
          activeAudioSourcesRef.current.push(src);
        }
      }
    },
    [stopPreviewAudio, ensureAudioContext, sceneStartTimes, totalDuration]
  );

  // Sync per-project audio settings from IndexedDB
  useEffect(() => {
    let active = true;

    const loadAudio = () => {
      void loadProjectAudioSettings(audioKey).then(async (loaded) => {
        if (!active) return;
        audioSettingsRef.current = loaded;
        const hasV = hasPlayableProjectVoice(loaded, effectiveVoiceExpectedOn);
        setVoiceChipState(derivePreviewVoiceChipState(loaded, effectiveVoiceExpectedOn));

        if (voiceGainNodeRef.current) {
          voiceGainNodeRef.current.gain.value = Math.max(0, Math.min(1.5, loaded.voiceGain));
        }
        if (sfxGainNodeRef.current) {
          sfxGainNodeRef.current.gain.value = Math.max(0, Math.min(1.5, loaded.sfxGain));
        }

        if (!hasV || !loaded.voiceBytes || loaded.voiceBytes.byteLength === 0) {
          voiceBufferRef.current = null;
          decodedBytesRef.current = null;
          setAudioDurationSec(0);
          return;
        }

        if (decodedBytesRef.current !== loaded.voiceBytes) {
          const ctx = audioCtxRef.current ?? createWebAudioContext();
          if (ctx) {
            const tempCtx = audioCtxRef.current ? null : ctx;
            try {
              const decoded = await decodeAudioBytes(ctx, loaded.voiceBytes);
              if (active) {
                voiceBufferRef.current = decoded;
                decodedBytesRef.current = loaded.voiceBytes;
                setAudioDurationSec(decoded.duration);
              }
            } catch {
              if (active) {
                setAudioDurationSec(loaded.voiceDurationSec ?? 0);
              }
            } finally {
              if (tempCtx) {
                void tempCtx.close().catch(() => undefined);
              }
            }
          } else {
            setAudioDurationSec(loaded.voiceDurationSec ?? 0);
          }
        } else {
          setAudioDurationSec(voiceBufferRef.current?.duration ?? loaded.voiceDurationSec ?? 0);
        }
      });
    };

    loadAudio();
    const unsub = subscribeProjectAudioChanges((changedKey) => {
      if (changedKey === audioKey) {
        loadAudio();
      }
    });

    return () => {
      active = false;
      unsub();
    };
  }, [audioKey, effectiveVoiceExpectedOn]);

  useEffect(() => {
    return () => {
      stopPreviewAudio();
      if (audioCtxRef.current) {
        void audioCtxRef.current.close().catch(() => undefined);
        audioCtxRef.current = null;
      }
    };
  }, [stopPreviewAudio]);

  // Instant redraw whenever videoCode/sceneDoc, currentTime, or assetsReady updates while paused
  useEffect(() => {
    if (!assetsReady || isPlaying) return;
    const raf = requestAnimationFrame(() => {
      drawAtTime(currentTime);
    });
    return () => cancelAnimationFrame(raf);
  }, [assetsReady, isPlaying, currentTime, drawAtTime]);

  // Pause preview automatically when tab is hidden
  useEffect(() => {
    const onVisibility = () => {
      if (document.visibilityState === 'hidden') {
        setIsPlaying(false);
      }
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => document.removeEventListener('visibilitychange', onVisibility);
  }, []);

  // Playback RAF loop (throttled to 24fps in low-end mode) + WebAudio sync
  useEffect(() => {
    if (!isPlaying || !assetsReady) {
      stopPreviewAudio();
      return;
    }

    let rafId = 0;
    let lastTs = performance.now();
    let lastRenderTs = 0;
    let localCursor = timeRef.current >= totalDuration - 0.05 ? 0 : timeRef.current;
    const minFrameGapMs = lowEndMode ? 1000 / 24 : 0;

    void startPreviewAudioAt(localCursor);

    const tick = (now: number) => {
      if (document.visibilityState === 'hidden') {
        stopPreviewAudio();
        setIsPlaying(false);
        return;
      }

      const dt = Math.min(0.1, Math.max(0, (now - lastTs) / 1000));
      lastTs = now;
      localCursor += dt;

      if (localCursor >= totalDuration) {
        if (loop) {
          localCursor = localCursor % totalDuration;
          void startPreviewAudioAt(localCursor);
        } else {
          localCursor = totalDuration;
          drawAtTime(localCursor);
          onTimeChange(localCursor);
          stopPreviewAudio();
          setIsPlaying(false);
          return;
        }
      }

      if (now - lastRenderTs >= minFrameGapMs) {
        lastRenderTs = now;
        drawAtTime(localCursor);
        onTimeChange(localCursor);
      }

      rafId = requestAnimationFrame(tick);
    };

    rafId = requestAnimationFrame(tick);
    return () => {
      cancelAnimationFrame(rafId);
      stopPreviewAudio();
    };
  }, [
    isPlaying,
    assetsReady,
    totalDuration,
    loop,
    lowEndMode,
    drawAtTime,
    onTimeChange,
    startPreviewAudioAt,
    stopPreviewAudio,
  ]);

  // Sync fullscreen state
  useEffect(() => {
    const onFsChange = () => {
      setIsFullscreen(Boolean(document.fullscreenElement));
    };
    document.addEventListener('fullscreenchange', onFsChange);
    return () => document.removeEventListener('fullscreenchange', onFsChange);
  }, []);

  const togglePlay = () => {
    if (!isPlaying) {
      const ctx = ensureAudioContext();
      if (ctx && ctx.state === 'suspended') {
        void ctx.resume().catch(() => undefined);
      }
      if (currentTime >= totalDuration - 0.05) {
        onTimeChange(0);
      }
    } else {
      stopPreviewAudio();
    }
    setIsPlaying((p) => !p);
  };

  const toggleFullscreen = async () => {
    const el = containerRef.current;
    if (!el) return;
    try {
      if (document.fullscreenElement) {
        await document.exitFullscreen();
      } else {
        await el.requestFullscreen();
      }
    } catch {
      // Ignore fullscreen denial on restricted iOS Safari/iframes
    }
  };

  const aspectStyle = useMemo(() => {
    switch (activeMeta.aspect) {
      case '9:16':
        return 'aspect-[9/16] max-h-[540px]';
      case '16:9':
        return 'aspect-video w-full';
      case '1:1':
        return 'aspect-square max-h-[480px]';
      case '4:5':
        return 'aspect-[4/5] max-h-[520px]';
    }
  }, [activeMeta.aspect]);

  if (!videoCode && !sceneDoc) {
    return null;
  }

  return (
    <div
      ref={containerRef}
      className="rounded-[20px] bg-white dark:bg-[#13141a] border border-zinc-200 dark:border-white/[0.08] p-4 sm:p-5 space-y-4 shadow-sm"
    >
      {/* Header row */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <h2 className="text-base sm:text-lg font-display font-semibold text-zinc-900 dark:text-zinc-50 truncate">
            {activeMeta.title}
          </h2>
          <p className="text-xs text-zinc-500 dark:text-zinc-400 font-mono tabular-nums">
            {activeMeta.aspect} · {activeMeta.width}×{activeMeta.height} ·{' '}
            {activeMeta.sceneCount} {activeMeta.sceneCount === 1 ? 'scene' : 'scenes'}
          </p>
          {voiceChipState.status === 'ready' ? (
            <span className="mt-1 inline-flex items-center gap-1 rounded-md bg-emerald-500/15 border border-emerald-500/30 px-2 py-0.5 text-[11px] font-medium text-emerald-400">
              <Volume2 className="w-3 h-3 shrink-0" />
              <span>{voiceChipState.label}</span>
            </span>
          ) : voiceChipState.status === 'failed' ? (
            onRetryVoice ? (
              <button
                type="button"
                onClick={onRetryVoice}
                title={voiceChipState.errorMessage || undefined}
                className="mt-1 inline-flex items-center gap-1 rounded-md bg-amber-500/15 border border-amber-500/35 hover:bg-amber-500/25 px-2 py-0.5 text-[11px] font-medium text-amber-300 transition-colors"
              >
                <RotateCcw className="w-3 h-3 shrink-0" />
                <span>{voiceChipState.label}</span>
              </button>
            ) : (
              <span
                title={voiceChipState.errorMessage || undefined}
                className="mt-1 inline-flex items-center gap-1 rounded-md bg-amber-500/15 border border-amber-500/35 px-2 py-0.5 text-[11px] font-medium text-amber-300"
              >
                <AlertCircle className="w-3 h-3 shrink-0" />
                <span>Voice failed</span>
              </span>
            )
          ) : (
            <span className="mt-1 inline-flex items-center gap-1 rounded-md bg-zinc-500/10 border border-zinc-500/25 px-2 py-0.5 text-[11px] font-medium text-zinc-400">
              <VolumeX className="w-3 h-3 shrink-0" />
              <span>{voiceChipState.label}</span>
            </span>
          )}
        </div>

        <button
          type="button"
          onClick={() => {
            setIsPlaying(false);
            setExportOpen(true);
          }}
          className="min-h-[44px] px-4 py-2 rounded-xl jexra-gradient text-zinc-950 text-xs sm:text-sm font-semibold inline-flex items-center gap-2 hover:opacity-90 transition-opacity whitespace-nowrap shrink-0"
        >
          <Download className="w-4 h-4" />
          <span>Export MP4</span>
        </button>
      </div>

      {/* Canvas Viewport */}
      <div className="w-full rounded-2xl bg-[#060608] border border-zinc-200 dark:border-white/[0.06] p-2 sm:p-4 flex items-center justify-center overflow-hidden relative">
        <canvas
          ref={canvasRef}
          onClick={togglePlay}
          className={`${aspectStyle} w-auto max-w-full rounded-xl shadow-2xl cursor-pointer bg-[#09090b]`}
        />
        {sandboxError && (
          <div
            role="alert"
            className="absolute inset-4 rounded-xl bg-black/85 border border-rose-500/30 p-4 flex flex-col items-center justify-center gap-3 text-center"
          >
            <AlertCircle className="w-5 h-5 text-rose-400" />
            <p className="text-xs text-rose-200 max-w-xs">{sandboxError}</p>
            <button
              type="button"
              onClick={() => {
                setSandboxError('');
                setSandboxRetryNonce((n) => n + 1);
              }}
              className="min-h-[44px] px-4 rounded-xl bg-white/10 hover:bg-white/20 border border-white/15 text-xs font-semibold text-white inline-flex items-center gap-1.5 transition-colors"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>Try again</span>
            </button>
          </div>
        )}
      </div>

      {/* Scrubber */}
      <div className="space-y-2">
        <input
          type="range"
          min={0}
          max={totalDuration}
          step={0.033}
          aria-label="Timeline scrubber"
          value={Math.min(currentTime, totalDuration)}
          onChange={(e) => {
            stopPreviewAudio();
            setIsPlaying(false);
            onTimeChange(Number(e.target.value));
          }}
          className="w-full h-2 rounded-lg appearance-none bg-zinc-200 dark:bg-white/[0.1] accent-[#F5C451] cursor-pointer"
        />

        {/* Controls */}
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={togglePlay}
              aria-label={isPlaying ? 'Pause preview' : 'Play preview'}
              className="min-h-[44px] min-w-[44px] px-3.5 rounded-xl jexra-gradient text-zinc-950 font-semibold text-xs inline-flex items-center justify-center gap-1.5 hover:opacity-90 transition-opacity"
            >
              {isPlaying ? <Pause className="w-4 h-4 fill-zinc-950" /> : <Play className="w-4 h-4 fill-zinc-950" />}
              <span>{isPlaying ? 'Pause' : 'Play'}</span>
            </button>

            <button
              type="button"
              onClick={() => {
                stopPreviewAudio();
                setIsPlaying(false);
                onTimeChange(0);
              }}
              aria-label="Restart from beginning"
              className="min-h-[44px] min-w-[44px] rounded-xl bg-zinc-100 dark:bg-white/[0.06] hover:bg-zinc-200 dark:hover:bg-white/[0.1] text-zinc-700 dark:text-zinc-200 flex items-center justify-center transition-colors"
            >
              <RotateCcw className="w-4 h-4" />
            </button>

            <span className="ml-1 text-xs font-mono tabular-nums text-zinc-600 dark:text-zinc-300 whitespace-nowrap">
              {formatTime(currentTime)} / {formatTime(totalDuration)}
            </span>
          </div>

          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => setLoop((l) => !l)}
              aria-label={loop ? 'Disable loop' : 'Enable loop'}
              aria-pressed={loop}
              className={`min-h-[44px] min-w-[44px] px-3 rounded-xl text-xs font-medium inline-flex items-center justify-center gap-1.5 border transition-colors ${
                loop
                  ? 'bg-zinc-900 dark:bg-white text-white dark:text-zinc-950 border-zinc-900 dark:border-white'
                  : 'bg-zinc-100 dark:bg-white/[0.05] text-zinc-600 dark:text-zinc-400 border-zinc-200 dark:border-white/[0.08]'
              }`}
            >
              <Repeat className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Loop</span>
            </button>

            <button
              type="button"
              onClick={toggleFullscreen}
              aria-label={isFullscreen ? 'Exit fullscreen' : 'Enter fullscreen'}
              className="min-h-[44px] min-w-[44px] rounded-xl bg-zinc-100 dark:bg-white/[0.06] hover:bg-zinc-200 dark:hover:bg-white/[0.1] text-zinc-700 dark:text-zinc-200 flex items-center justify-center transition-colors"
            >
              {isFullscreen ? (
                <Minimize2 className="w-4 h-4" />
              ) : (
                <Maximize2 className="w-4 h-4" />
              )}
            </button>
          </div>
        </div>
      </div>

      <ExportModal
        open={exportOpen}
        projectId={projectId}
        sceneDoc={sceneDoc}
        videoCode={effectiveVideoCode}
        captionSettings={effectiveCaptions}
        timeline={effectiveTimeline}
        voiceExpectedOn={effectiveVoiceExpectedOn}
        onRetryVoice={onRetryVoice}
        onClose={() => setExportOpen(false)}
        onExportSaved={() => onExportSaved?.()}
      />
    </div>
  );
}
