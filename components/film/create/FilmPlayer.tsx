'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Loader2, Pause, Play, RefreshCw, Volume2, VolumeX } from 'lucide-react';
import { createCompositor, type Compositor } from '@/lib/shortkit/engine/compose';
import { createSetScene } from '@/lib/shortkit/engine/scenes/setScene';
import { buildSetSceneProps } from '@/lib/shortkit/spec/propTimeline';
import type { ShortScene } from '@/lib/shortkit/engine/types';
import { compileSpec } from '@/lib/shortkit/spec/compile';
import { buildSceneConfigFromStory } from '@/lib/story/sceneConfig';
import type { DeviceTier } from '@/lib/story/deviceTier';
import {
  FILM_FPS,
  computeSceneFrameRanges,
  filmTimeToSceneFrame,
  shouldPrebuildNextScene,
} from '@/lib/film/export';
import { ensureWorldsRegistered } from '@/lib/film/worlds/ensureWorlds';
import { formatMmSs, type FilmPlan, type Lang } from '@/lib/film/types';

interface LoadedSceneHandle {
  sceneIndex: number;
  scene: ShortScene;
  comp: Compositor;
  storyFrames: number;
  hour: 'afternoon' | 'night' | 'dawn';
  words: FilmPlan['scenes'][number]['words'];
}

export interface FilmPlayerProps {
  plan: FilmPlan;
  voiceBlob: Blob | null;
  deviceTier: DeviceTier;
  language: Lang;
  /** When true, completely disposes the WebGL context so the MP4 exporter can own the GPU alone. */
  suspended?: boolean;
  onWebGLStateChange?: (active: boolean) => void;
}

export function FilmPlayer({
  plan,
  voiceBlob,
  deviceTier,
  language,
  suspended = false,
  onWebGLStateChange,
}: FilmPlayerProps) {
  const { totalFrames, scenes: ranges } = useMemo(
    () => computeSceneFrameRanges(plan, FILM_FPS),
    [plan]
  );
  const totalSec = plan.timeline.totalSec;
  const offsetSec = plan.timeline.offsetSec;
  const previewScale = deviceTier === 'low' ? 0.36 : 0.45;
  const previewShadow = deviceTier === 'low' ? 1024 : 1024;

  const displayCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const activeHandleRef = useRef<LoadedSceneHandle | null>(null);
  const prewarmedIdxRef = useRef<number | null>(null);
  const prewarmedStoryRef = useRef<ReturnType<typeof compileSpec> | null>(null);
  const buildGenRef = useRef(0);
  const rafRef = useRef<number | null>(null);
  const isPlayingRef = useRef(false);
  const playTimeRef = useRef(0);
  const lastWallRef = useRef(0);
  const switchingRef = useRef(false);
  const mountedRef = useRef(true);
  const suspendedRef = useRef(suspended);
  const voiceUrlRef = useRef<string | null>(null);

  const [voiceUrlEntry, setVoiceUrlEntry] = useState<{ blob: Blob; url: string } | null>(null);
  const voiceUrl = voiceBlob && voiceUrlEntry?.blob === voiceBlob ? voiceUrlEntry.url : null;
  const [playing, setPlaying] = useState(false);
  const [muted, setMuted] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [activeSceneIdx, setActiveSceneIdx] = useState(0);
  const [loadingScene, setLoadingScene] = useState(false);
  const [contextLost, setContextLost] = useState(false);
  const [sceneError, setSceneError] = useState<string | null>(null);

  useEffect(() => {
    suspendedRef.current = suspended;
  }, [suspended]);

  // Create & revoke voice object URL cleanly
  useEffect(() => {
    if (!voiceBlob) {
      voiceUrlRef.current = null;
      return;
    }
    const url = URL.createObjectURL(voiceBlob);
    voiceUrlRef.current = url;
    let cancelled = false;
    queueMicrotask(() => {
      if (!cancelled) {
        setVoiceUrlEntry({ blob: voiceBlob, url });
      }
    });
    return () => {
      cancelled = true;
      URL.revokeObjectURL(url);
      if (voiceUrlRef.current === url) voiceUrlRef.current = null;
    };
  }, [voiceBlob]);

  const disposeActiveScene = useCallback(() => {
    const h = activeHandleRef.current;
    activeHandleRef.current = null;
    if (h) {
      h.comp.canvas.width = 0;
      h.comp.canvas.height = 0;
      h.scene.dispose();
    }
    onWebGLStateChange?.(false);
  }, [onWebGLStateChange]);

  const drawHandleFrame = useCallback((handle: LoadedSceneHandle, sceneFrame: number) => {
    const clamped = Math.max(0, Math.min(handle.storyFrames - 1, sceneFrame));
    handle.comp.draw(clamped, {
      hour: handle.hour,
      subtitles: true,
      words: handle.words,
    });
    const out = displayCanvasRef.current;
    if (!out) return;
    if (out.width !== handle.comp.width || out.height !== handle.comp.height) {
      out.width = handle.comp.width;
      out.height = handle.comp.height;
    }
    const ctx = out.getContext('2d');
    if (ctx) {
      ctx.clearRect(0, 0, out.width, out.height);
      ctx.drawImage(handle.comp.canvas, 0, 0, out.width, out.height);
    }
  }, []);

  const ensureSceneLoaded = useCallback(
    async (targetIdx: number, initialSceneFrame: number): Promise<LoadedSceneHandle | null> => {
      if (suspendedRef.current || !mountedRef.current) return null;
      if (targetIdx < 0 || targetIdx >= plan.scenes.length) return null;
      const existing = activeHandleRef.current;
      if (existing && existing.sceneIndex === targetIdx) {
        return existing;
      }

      const gen = ++buildGenRef.current;
      const scenePlan = plan.scenes[targetIdx];
      if (!scenePlan?.spec) {
        setSceneError('This scene is missing its camera plan.');
        return null;
      }

      switchingRef.current = true;
      setLoadingScene(true);
      setSceneError(null);
      setContextLost(false);

      // Pause audio during scene switch so voice stays locked to visuals
      const audio = audioRef.current;
      const wasPlaying = isPlayingRef.current;
      if (audio && !audio.paused) {
        audio.pause();
      }

      // Strictly dispose previous scene BEFORE creating the next WebGL context
      disposeActiveScene();

      try {
        ensureWorldsRegistered(plan.worlds);
        const compiled =
          prewarmedIdxRef.current === targetIdx && prewarmedStoryRef.current
            ? prewarmedStoryRef.current
            : compileSpec(scenePlan.spec, { voice: { words: scenePlan.words } });
        prewarmedIdxRef.current = null;
        prewarmedStoryRef.current = null;

        const { story } = compiled;
        const cfg = buildSceneConfigFromStory(story);
        const range = ranges[targetIdx];

        const scene = await createSetScene({
          setId: story.setId,
          scale: previewScale,
          antialias: true,
          shadow: previewShadow,
          frames: range?.frameCount ?? story.frames,
          words: scenePlan.words,
          actors: cfg.actors,
          props: buildSetSceneProps(story.props),
          defaultCam: cfg.defaultCam,
          includeDefaultActors: false,
          onContextLost: () => {
            if (!mountedRef.current) return;
            setContextLost(true);
            isPlayingRef.current = false;
            setPlaying(false);
            audioRef.current?.pause();
          },
        });

        if (gen !== buildGenRef.current || suspendedRef.current || !mountedRef.current) {
          scene.dispose();
          return null;
        }

        await scene.load();
        if (gen !== buildGenRef.current || suspendedRef.current || !mountedRef.current) {
          scene.dispose();
          return null;
        }

        const comp = createCompositor(scene, previewScale, {
          fx: story.fx,
          inserts: story.inserts,
          language: story.lang,
          tier: deviceTier,
        });
        const handle: LoadedSceneHandle = {
          sceneIndex: targetIdx,
          scene,
          comp,
          storyFrames: story.frames,
          hour: scenePlan.spec.hour,
          words: scenePlan.words,
        };
        activeHandleRef.current = handle;
        onWebGLStateChange?.(true);
        setActiveSceneIdx(targetIdx);
        drawHandleFrame(handle, initialSceneFrame);

        switchingRef.current = false;
        setLoadingScene(false);

        if (wasPlaying && isPlayingRef.current && !suspendedRef.current) {
          const aud = audioRef.current;
          if (aud && voiceUrlRef.current) {
            aud.currentTime = Math.max(0, offsetSec + playTimeRef.current);
            void aud.play().catch(() => undefined);
          }
          lastWallRef.current = performance.now();
        }
        return handle;
      } catch {
        switchingRef.current = false;
        setLoadingScene(false);
        if (gen === buildGenRef.current && mountedRef.current) {
          setSceneError('Could not load this scene preview. Tap retry to try again.');
        }
        return null;
      }
    },
    [
      plan.scenes,
      ranges,
      previewScale,
      previewShadow,
      deviceTier,
      disposeActiveScene,
      drawHandleFrame,
      offsetSec,
      onWebGLStateChange,
    ]
  );

  // Stop rAF loop helper
  const stopLoop = useCallback(() => {
    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
  }, []);

  // Main preview animation loop (voice <audio> is master clock when loaded)
  const startLoop = useCallback(() => {
    stopLoop();
    lastWallRef.current = performance.now();

    const tick = () => {
      if (!mountedRef.current || !isPlayingRef.current || suspendedRef.current) {
        rafRef.current = null;
        return;
      }
      if (document.hidden) {
        isPlayingRef.current = false;
        setPlaying(false);
        audioRef.current?.pause();
        rafRef.current = null;
        return;
      }

      if (!switchingRef.current) {
        const audio = audioRef.current;
        let t = playTimeRef.current;
        if (audio && voiceUrlRef.current && !audio.paused && !audio.ended) {
          t = Math.max(0, audio.currentTime - offsetSec);
        } else {
          const now = performance.now();
          t = playTimeRef.current + (now - lastWallRef.current) / 1000;
          lastWallRef.current = now;
        }

        if (t >= totalSec) {
          playTimeRef.current = totalSec;
          setCurrentTime(totalSec);
          isPlayingRef.current = false;
          setPlaying(false);
          audio?.pause();
          rafRef.current = null;
          return;
        }

        playTimeRef.current = t;
        setCurrentTime(t);

        const mapped = filmTimeToSceneFrame(ranges, t, FILM_FPS);
        const curHandle = activeHandleRef.current;
        if (!curHandle || curHandle.sceneIndex !== mapped.sceneIndex) {
          void ensureSceneLoaded(mapped.sceneIndex, mapped.sceneFrame);
        } else {
          drawHandleFrame(curHandle, mapped.sceneFrame);
        }

        // Pure CPU pre-compile of next scene near boundary (never creates a second WebGL context)
        if (
          shouldPrebuildNextScene(ranges, t, deviceTier, 1.5, FILM_FPS) &&
          mapped.sceneIndex + 1 < plan.scenes.length &&
          prewarmedIdxRef.current !== mapped.sceneIndex + 1
        ) {
          const nextPlan = plan.scenes[mapped.sceneIndex + 1];
          if (nextPlan?.spec) {
            try {
              ensureWorldsRegistered(plan.worlds);
              prewarmedIdxRef.current = mapped.sceneIndex + 1;
              prewarmedStoryRef.current = compileSpec(nextPlan.spec, {
                voice: { words: nextPlan.words },
              });
            } catch {
              prewarmedIdxRef.current = null;
              prewarmedStoryRef.current = null;
            }
          }
        }
      }

      rafRef.current = requestAnimationFrame(tick);
    };

    rafRef.current = requestAnimationFrame(tick);
  }, [
    stopLoop,
    offsetSec,
    totalSec,
    ranges,
    deviceTier,
    plan.scenes,
    ensureSceneLoaded,
    drawHandleFrame,
  ]);

  // Initial scene load & suspend/unmount cleanup
  useEffect(() => {
    mountedRef.current = true;
    const audioEl = audioRef.current;
    let cancelled = false;
    if (suspended) {
      buildGenRef.current += 1;
      isPlayingRef.current = false;
      queueMicrotask(() => {
        if (!cancelled) setPlaying(false);
      });
      stopLoop();
      audioEl?.pause();
      disposeActiveScene();
      return () => {
        cancelled = true;
      };
    }

    const mapped = filmTimeToSceneFrame(ranges, playTimeRef.current, FILM_FPS);
    void ensureSceneLoaded(mapped.sceneIndex, mapped.sceneFrame);

    return () => {
      cancelled = true;
      mountedRef.current = false;
      buildGenRef.current += 1;
      stopLoop();
      audioEl?.pause();
      disposeActiveScene();
    };
  }, [suspended, ranges, ensureSceneLoaded, disposeActiveScene, stopLoop]);

  // Pause everything when tab becomes hidden
  useEffect(() => {
    const onVis = () => {
      if (document.hidden && isPlayingRef.current) {
        isPlayingRef.current = false;
        setPlaying(false);
        stopLoop();
        audioRef.current?.pause();
      }
    };
    document.addEventListener('visibilitychange', onVis);
    return () => document.removeEventListener('visibilitychange', onVis);
  }, [stopLoop]);

  const handleTogglePlay = () => {
    if (suspended || ranges.length === 0 || contextLost) return;
    if (isPlayingRef.current) {
      isPlayingRef.current = false;
      setPlaying(false);
      stopLoop();
      audioRef.current?.pause();
      return;
    }

    // Restart from 0 when at end
    if (playTimeRef.current >= totalSec - 0.05) {
      playTimeRef.current = 0;
      setCurrentTime(0);
    }

    isPlayingRef.current = true;
    setPlaying(true);
    const audio = audioRef.current;
    if (audio && voiceUrlRef.current && !switchingRef.current) {
      audio.currentTime = Math.max(0, offsetSec + playTimeRef.current);
      audio.muted = muted;
      void audio.play().catch(() => undefined);
    }
    startLoop();
  };

  const handleSeek = (nextTime: number) => {
    const clamped = Math.max(0, Math.min(totalSec, nextTime));
    playTimeRef.current = clamped;
    setCurrentTime(clamped);
    const audio = audioRef.current;
    if (audio && voiceUrlRef.current) {
      audio.currentTime = Math.max(0, offsetSec + clamped);
    }
    const mapped = filmTimeToSceneFrame(ranges, clamped, FILM_FPS);
    const cur = activeHandleRef.current;
    if (cur && cur.sceneIndex === mapped.sceneIndex) {
      drawHandleFrame(cur, mapped.sceneFrame);
    } else if (!suspended) {
      void ensureSceneLoaded(mapped.sceneIndex, mapped.sceneFrame);
    }
  };

  const handleToggleMute = () => {
    const next = !muted;
    setMuted(next);
    if (audioRef.current) {
      audioRef.current.muted = next;
    }
  };

  const handleRetryScene = () => {
    const mapped = filmTimeToSceneFrame(ranges, playTimeRef.current, FILM_FPS);
    void ensureSceneLoaded(mapped.sceneIndex, mapped.sceneFrame);
  };

  const langAttr = language === 'bn' ? 'bn' : undefined;

  return (
    <div className="space-y-3" lang={langAttr}>
      {/* Hidden master audio element */}
      {voiceUrl && (
        <audio
          ref={audioRef}
          src={voiceUrl}
          preload="auto"
          muted={muted}
          playsInline
        />
      )}

      {/* 9:16 Preview Stage */}
      <div className="relative mx-auto w-full max-w-[260px] aspect-[9/16] rounded-[20px] overflow-hidden bg-black border border-[var(--jx-border)] shadow-md">
        <canvas
          ref={displayCanvasRef}
          className="w-full h-full object-contain block"
          aria-label="Film preview"
        />

        {loadingScene && !contextLost && !sceneError && (
          <div className="absolute inset-x-3 bottom-3 rounded-xl bg-black/70 backdrop-blur-sm px-3 py-2 flex items-center gap-2 text-xs text-white/90">
            <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
            <span>Loading scene…</span>
          </div>
        )}

        {contextLost && (
          <div className="absolute inset-0 bg-black/80 p-4 flex flex-col items-center justify-center text-center gap-3">
            <p className="text-sm font-semibold text-white leading-[1.5]">
              Graphics paused on this phone.
            </p>
            <button
              type="button"
              onClick={handleRetryScene}
              className="min-h-[44px] px-4 rounded-xl jexra-gradient text-xs font-semibold flex items-center gap-2"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              Retry preview
            </button>
          </div>
        )}

        {sceneError && !contextLost && (
          <div className="absolute inset-0 bg-black/80 p-4 flex flex-col items-center justify-center text-center gap-3">
            <p className="text-xs text-white/90 leading-[1.5]">{sceneError}</p>
            <button
              type="button"
              onClick={handleRetryScene}
              className="min-h-[44px] px-4 rounded-xl bg-white/15 border border-white/25 text-xs font-semibold text-white flex items-center gap-2"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              Try again
            </button>
          </div>
        )}

        {/* Scene counter pill (top-left, subtle) */}
        {ranges.length > 0 && (
          <div className="absolute top-2.5 left-2.5 rounded-lg bg-black/55 backdrop-blur-sm px-2 py-1 text-[11px] font-medium text-white/90 tabular-nums">
            Scene {activeSceneIdx + 1} / {ranges.length}
          </div>
        )}
      </div>

      {/* Controls: Play/Pause, Seek bar, Time, Mute */}
      <div className="rounded-2xl bg-[var(--jx-surface)] border border-[var(--jx-border)] px-3 py-2.5 flex items-center gap-2.5">
        <button
          type="button"
          onClick={handleTogglePlay}
          disabled={suspended || totalFrames === 0 || contextLost}
          aria-label={playing && !suspended ? 'Pause preview' : 'Play preview'}
          className="min-w-[44px] min-h-[44px] rounded-xl jexra-gradient flex items-center justify-center shrink-0 disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
        >
          {playing && !suspended ? <Pause className="w-4 h-4" /> : <Play className="w-4 h-4 ml-0.5" />}
        </button>

        <div className="flex-1 min-w-0 space-y-1">
          <input
            type="range"
            min={0}
            max={Math.max(0.1, totalSec)}
            step={0.05}
            value={Math.min(currentTime, totalSec)}
            onChange={(e) => handleSeek(Number(e.target.value))}
            disabled={suspended || totalFrames === 0}
            aria-label="Seek preview"
            className="w-full accent-[var(--jx-accent)] cursor-pointer h-6"
          />
          <div className="flex items-center justify-between text-[11px] text-[var(--jx-text-2)] tabular-nums leading-none">
            <span>{formatMmSs(currentTime)}</span>
            <span>{formatMmSs(totalSec)}</span>
          </div>
        </div>

        <button
          type="button"
          onClick={handleToggleMute}
          disabled={!voiceUrl}
          aria-label={muted ? 'Unmute voice' : 'Mute voice'}
          className="min-w-[44px] min-h-[44px] rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] flex items-center justify-center shrink-0 text-[var(--jx-text-2)] hover:text-[var(--jx-text)] disabled:opacity-40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
        >
          {muted ? <VolumeX className="w-4 h-4" /> : <Volume2 className="w-4 h-4" />}
        </button>
      </div>
    </div>
  );
}
