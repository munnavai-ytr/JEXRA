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
} from 'lucide-react';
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
import { ExportModal } from './ExportModal';

interface PreviewPlayerProps {
  projectId?: string;
  sceneDoc?: SceneDocument | null;
  videoCode?: GeneratedVideoCode | null;
  currentTime: number;
  onTimeChange: (timeSec: number) => void;
  onExportSaved?: () => void;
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
  currentTime,
  onTimeChange,
  onExportSaved,
}: PreviewPlayerProps) {
  const lowEndMode = useAppStore((s) => s.settings.lowEndMode);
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
  const [exportOpen, setExportOpen] = useState(false);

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

  const totalDuration = useMemo(() => {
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

  // Load Google fonts & assets OR initialize isolated Code-to-Video sandbox
  useEffect(() => {
    let active = true;
    const myGen = ++renderGenerationRef.current;
    renderInFlightRef.current = false;
    queuedTimeRef.current = null;

    if (videoCode) {
      let createdHost: SandboxVideoHost | null = null;
      let loadedBitmaps: { id: string; bitmap: ImageBitmap }[] = [];

      const boot = async () => {
        try {
          await Promise.resolve();
          if (!active || renderGenerationRef.current !== myGen) return;
          setAssetsReady(false);
          setSandboxError('');

          const [bitmaps] = await Promise.all([
            loadApprovedCodeVideoImageBitmaps(videoCode.meta.uploadedImageId),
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

          createdHost = await SandboxVideoHost.create();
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

          await createdHost.init(videoCode, {
            width: videoCode.meta.width,
            height: videoCode.meta.height,
            fps: lowEndMode ? 24 : videoCode.meta.fps,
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
            setSandboxError(
              err instanceof Error ? err.message : 'Failed to initialize video runtime.'
            );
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
  }, [videoCode, sceneDoc, lowEndMode, sandboxRetryNonce]);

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
      if (!host || !videoCode) return;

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

          const effectiveFps = lowEndMode ? 24 : activeMeta.fps;
          const bitmap = await sandboxHostRef.current.renderFrameBitmap({
            timeSec: targetT,
            width: targetW,
            height: targetH,
            duration: totalDuration,
            fps: effectiveFps,
            frameIndex: Math.floor(targetT * effectiveFps),
          });

          try {
            if (renderGenerationRef.current === activeGen) {
              ctx.fillStyle = '#09090b';
              ctx.fillRect(0, 0, targetW, targetH);
              ctx.drawImage(bitmap, 0, 0, targetW, targetH);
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
          setSandboxError(err instanceof Error ? err.message : 'Frame render error.');
          setIsPlaying(false);
        }
      } finally {
        renderInFlightRef.current = false;
      }
    },
    [videoCode, computeSurfaceSize, lowEndMode, activeMeta.fps, totalDuration]
  );

  const drawAtTime = useCallback(
    (t: number) => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') {
        return;
      }
      if (videoCode) {
        void drawSandboxTime(t);
        return;
      }
      if (!sceneDoc) return;

      const canvas = canvasRef.current;
      if (!canvas) return;
      const ctx = canvas.getContext('2d');
      if (!ctx) return;

      const { targetW, targetH } = computeSurfaceSize();
      if (canvas.width !== targetW || canvas.height !== targetH) {
        canvas.width = targetW;
        canvas.height = targetH;
      }

      renderFrame(ctx, sceneDoc, t, targetW, targetH, {
        images: imagesRef.current,
        cache: cacheRef.current,
        lowEndMode,
      });
    },
    [videoCode, sceneDoc, computeSurfaceSize, lowEndMode, drawSandboxTime]
  );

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

  // Playback RAF loop (throttled to 24fps in low-end mode)
  useEffect(() => {
    if (!isPlaying || !assetsReady) return;

    let rafId = 0;
    let lastTs = performance.now();
    let lastRenderTs = 0;
    let localCursor = timeRef.current;
    const minFrameGapMs = lowEndMode ? 1000 / 24 : 0;

    const tick = (now: number) => {
      if (document.visibilityState === 'hidden') {
        setIsPlaying(false);
        return;
      }

      const dt = Math.min(0.1, Math.max(0, (now - lastTs) / 1000));
      lastTs = now;
      localCursor += dt;

      if (localCursor >= totalDuration) {
        if (loop) {
          localCursor = localCursor % totalDuration;
        } else {
          localCursor = totalDuration;
          drawAtTime(localCursor);
          onTimeChange(localCursor);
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
    return () => cancelAnimationFrame(rafId);
  }, [isPlaying, assetsReady, totalDuration, loop, lowEndMode, drawAtTime, onTimeChange]);

  // Sync fullscreen state
  useEffect(() => {
    const onFsChange = () => {
      setIsFullscreen(Boolean(document.fullscreenElement));
    };
    document.addEventListener('fullscreenchange', onFsChange);
    return () => document.removeEventListener('fullscreenchange', onFsChange);
  }, []);

  const togglePlay = () => {
    if (!isPlaying && currentTime >= totalDuration - 0.05) {
      onTimeChange(0);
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
        videoCode={videoCode}
        onClose={() => setExportOpen(false)}
        onExportSaved={() => onExportSaved?.()}
      />
    </div>
  );
}
