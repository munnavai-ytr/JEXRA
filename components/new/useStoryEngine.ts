'use client';

import '@fontsource/montserrat/800.css';
import '@fontsource/noto-sans-bengali/800.css';

import { useCallback, useEffect, useRef, useState, type RefObject } from 'react';
import { skyRes } from '@/lib/shortkit/examples/pirate_ship/world';
import { withTimeout } from '@/lib/shortkit/engine/async';
import { checkResourceBudget } from '@/lib/shortkit/engine/budget';
import { evalTrack } from '@/lib/shortkit/engine/camera/moves';
import { createCompositor, type Compositor } from '@/lib/shortkit/engine/compose';
import { diagLog } from '@/lib/shortkit/engine/diag';
import { registerDemo, unregisterDemo, type DemoStory } from '@/lib/shortkit/engine/demos';
import {
  exportMp4,
  isWebCodecsMp4Supported,
  type ExportProgress,
} from '@/lib/shortkit/engine/export/mp4';
import {
  EXPORT_RESOLUTIONS,
  resolveExportFrames,
  type ExportDurationId,
  type ExportResolutionId,
} from '@/lib/shortkit/engine/export/mp4Helpers';
import {
  clearJobHeartbeat,
  writeJobHeartbeat,
} from '@/lib/shortkit/engine/jobStorage';
import { releaseAllCharacterCaches } from '@/lib/shortkit/engine/kitCaches';
import { createPlayer, type Player } from '@/lib/shortkit/engine/player';
import type { Heat } from '@/lib/shortkit/engine/safety';
import { createSafetyGuard, type SafetyGuard } from '@/lib/shortkit/engine/safetyBrowser';
import { createSetScene } from '@/lib/shortkit/engine/scenes/setScene';
import { buildSetSceneProps } from '@/lib/shortkit/spec/propTimeline';
import type { CamFrame, ShadowRes, ShortScene } from '@/lib/shortkit/engine/types';
import type { DeviceTier } from '@/lib/story/deviceTier';
import { recordPerfEntry, type PerfFailureReason } from '@/lib/story/perfHistory';
import { buildSceneConfigFromStory } from '@/lib/story/sceneConfig';
import { logStoryEvent } from '@/lib/story/telemetry';
import { trackExport, trackFunnel } from '@/lib/ai/usage/share';

const DEFAULT_PREVIEW_SCALE = 0.5;
const IDLE_AUTO_STOP_MS = 90_000;
const ENGINE_WATCHDOG_MS = 45_000;
const ASSET_LOAD_TIMEOUT_MS = 30_000;

export const HOT_COOL_MESSAGE = 'Let the phone cool down for a minute';

function probeWebGL2(): boolean {
  if (typeof document === 'undefined') return false;
  try {
    const probe = document.createElement('canvas');
    const gl = probe.getContext('webgl2');
    if (!gl) return false;
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    probe.width = 0;
    probe.height = 0;
    return true;
  } catch {
    return false;
  }
}

function readHeapMb(): number | null {
  if (typeof performance === 'undefined') return null;
  const perfWithMem = performance as Performance & {
    memory?: { usedJSHeapSize?: number };
  };
  const bytes = perfWithMem.memory?.usedJSHeapSize;
  return typeof bytes === 'number' && Number.isFinite(bytes)
    ? bytes / (1024 * 1024)
    : null;
}

export interface ExportFinishedPayload {
  blob: Blob;
  width: number;
  height: number;
  frames: number;
  fps: number;
  resId: '360p' | '540p' | '720p';
  isQuickTest: boolean;
}

export interface EngineStats {
  textures: number;
  geometries: number;
  heapMb: number | null;
}

export interface EngineTierOptions {
  tier: DeviceTier;
  previewScale: number;
  shadow: ShadowRes;
}

/**
 * Mirrors StudioTest.tsx's phone-safe single-WebGL-context lifecycle without
 * importing or modifying StudioTest.tsx.
 */
export function useStoryEngine(
  story: DemoStory,
  mountRef: RefObject<HTMLDivElement | null>,
  tierOpts?: EngineTierOptions
) {
  const previewScale = tierOpts?.previewScale ?? DEFAULT_PREVIEW_SCALE;
  const shadowRes: ShadowRes = tierOpts?.shadow ?? 2048;
  const tierName: DeviceTier = tierOpts?.tier ?? 'mid';

  const sceneRef = useRef<ShortScene | null>(null);
  const compRef = useRef<Compositor | null>(null);
  const playerRef = useRef<Player | null>(null);
  const setupCancelRef = useRef<(() => void) | null>(null);
  const initQueueRef = useRef<Promise<void>>(Promise.resolve());
  const safetyGuardRef = useRef<SafetyGuard | null>(null);
  const exportAbortRef = useRef<AbortController | null>(null);
  const hotPauseResolverRef = useRef<((d: 'resume' | 'cancel') => void) | null>(null);
  const lastStatusPollRef = useRef<number>(0);
  const storyRef = useRef<DemoStory>(story);
  const heatBlockedLoggedRef = useRef(false);
  const exportFailureReasonRef = useRef<PerfFailureReason | null>(null);

  const [webgl2Available] = useState<boolean>(() =>
    typeof window === 'undefined' ? true : probeWebGL2()
  );
  const [webcodecsSupported] = useState<boolean>(() =>
    typeof window === 'undefined' ? true : isWebCodecsMp4Supported()
  );

  const [engineRunning, setEngineRunning] = useState(false);
  const [loading, setLoading] = useState(false);
  const [playing, setPlaying] = useState(false);
  const [frame, setFrame] = useState(0);
  const [error, setError] = useState<string | null>(() =>
    webgl2Available ? null : 'WebGL2 is unavailable on this browser/device.'
  );
  const [notice, setNotice] = useState<string | null>(null);
  const [heat, setHeat] = useState<Heat>('cool');
  const [coolingSec, setCoolingSec] = useState(0);
  const [hotPaused, setHotPaused] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [exportProgress, setExportProgress] = useState<ExportProgress | null>(null);
  const [exportNotice, setExportNotice] = useState<string | null>(null);
  const [exportError, setExportError] = useState<string | null>(null);
  const [lastExportFailureKind, setLastExportFailureKind] = useState<PerfFailureReason | null>(null);
  const [stats, setStats] = useState<EngineStats>({ textures: 0, geometries: 0, heapMb: null });

  const engineRunningRef = useRef(false);
  const exportingRef = useRef(false);
  const heatRef = useRef<Heat>('cool');
  const frameRef = useRef(0);

  useEffect(() => {
    storyRef.current = story;
  }, [story]);

  // Register compiled story only while this step is mounted
  useEffect(() => {
    registerDemo(story);
    return () => {
      unregisterDemo(story.id);
    };
  }, [story]);

  // Initialize SafetyGuard
  useEffect(() => {
    const guard = createSafetyGuard();
    safetyGuardRef.current = guard;
    return () => {
      guard.dispose();
      safetyGuardRef.current = null;
    };
  }, []);

  const updateHeat = useCallback((nextHeat: Heat) => {
    if (heatRef.current !== nextHeat) {
      heatRef.current = nextHeat;
      setHeat(nextHeat);
      diagLog('heat', `Thermal state changed to ${nextHeat}`, { heat: nextHeat });
    }
  }, []);

  const teardownPreview = useCallback(
    async ({
      waitQueue = true,
      clearLoading = true,
      cancelPending = true,
    }: {
      waitQueue?: boolean;
      clearLoading?: boolean;
      cancelPending?: boolean;
    } = {}) => {
      if (cancelPending) {
        setupCancelRef.current?.();
        setupCancelRef.current = null;
      }
      if (playerRef.current) {
        playerRef.current.dispose();
        playerRef.current = null;
      }
      if (sceneRef.current) {
        sceneRef.current.dispose();
        sceneRef.current = null;
      }
      compRef.current = null;
      if (mountRef.current) {
        mountRef.current.replaceChildren();
      }
      if (waitQueue) {
        await initQueueRef.current.catch(() => undefined);
      }
      if (clearLoading) {
        setPlaying(false);
        setLoading(false);
      }
    },
    []
  );

  const handleContextLost = useCallback(
    (source: string) => {
      playerRef.current?.pause();
      if (exportingRef.current) {
        exportFailureReasonRef.current = 'context_lost';
      }
      exportAbortRef.current?.abort();
      engineRunningRef.current = false;
      setEngineRunning(false);
      setPlaying(false);
      setLoading(false);
      void teardownPreview({ waitQueue: false, clearLoading: true });
      releaseAllCharacterCaches();
      setStats({ textures: 0, geometries: 0, heapMb: null });
      const msg =
        'Graphics memory was lost (phone got hot or low on RAM). Engine stopped — let the phone cool, then tap Reset engine.';
      diagLog('context-lost', msg, { source });
      logStoryEvent(
        source === 'story-export' ? 'story_export' : 'story_engine',
        'CONTEXT_LOST',
        'error',
        {
          setId: storyRef.current.setId,
          tier: tierName,
          heat: heatRef.current,
        },
        source
      );
      setError(msg);
      if (exportingRef.current) {
        setExportError(msg);
        setLastExportFailureKind('context_lost');
      }
    },
    [teardownPreview, tierName]
  );

  const logHeatBlockedOnce = useCallback(() => {
    if (heatBlockedLoggedRef.current) return;
    heatBlockedLoggedRef.current = true;
    logStoryEvent('story_engine', 'HEAT_BLOCKED', 'warn', {
      heat: heatRef.current,
      tier: tierName,
      setId: storyRef.current.setId,
    });
  }, [tierName]);

  const startPreview = useCallback(() => {
    if (!webgl2Available || exportingRef.current) return;
    if (heatRef.current === 'hot' || heatRef.current === 'critical') {
      setError(HOT_COOL_MESSAGE);
      logHeatBlockedOnce();
      return;
    }
    const container = mountRef.current;
    if (!container) return;

    setupCancelRef.current?.();
    let cancelled = false;
    let activeScene: ShortScene | null = null;
    let activePlayer: Player | null = null;
    let unsubTick: (() => void) | null = null;
    let step = 'teardown';
    let watchdogTimer: number | null = null;

    const clearWatchdog = () => {
      if (watchdogTimer !== null) {
        window.clearTimeout(watchdogTimer);
        watchdogTimer = null;
      }
    };

    const cleanupLocal = () => {
      cancelled = true;
      clearWatchdog();
      if (unsubTick) {
        unsubTick();
        unsubTick = null;
      }
      if (activePlayer) {
        if (playerRef.current === activePlayer) playerRef.current = null;
        activePlayer.dispose();
        activePlayer = null;
      }
      if (activeScene) {
        if (sceneRef.current === activeScene) sceneRef.current = null;
        activeScene.dispose();
        activeScene = null;
      }
      compRef.current = null;
      container.replaceChildren();
    };
    setupCancelRef.current = cleanupLocal;

    engineRunningRef.current = true;
    setEngineRunning(true);
    try {
      trackFunnel('preview', storyRef.current.id);
    } catch {
      // ignore
    }
    setLoading(true);
    setError(null);
    setNotice(null);
    diagLog('engine', 'Story preview started', {
      setId: storyRef.current.setId,
      frames: storyRef.current.frames,
    });

    watchdogTimer = window.setTimeout(() => {
      watchdogTimer = null;
      if (cancelled) return;
      diagLog('engine', 'Story preview timed out (45s)', { step });
      logStoryEvent(
        'story_engine',
        'ENGINE_WATCHDOG',
        'error',
        { setId: storyRef.current.setId, tier: tierName, heat: heatRef.current },
        `Timeout at ${step}`
      );
      cleanupLocal();
      setupCancelRef.current = null;
      engineRunningRef.current = false;
      setEngineRunning(false);
      setLoading(false);
      setStats({ textures: 0, geometries: 0, heapMb: null });
      setError(`Preview took too long to load (45s at "${step}"). Tap Start preview to try again.`);
    }, ENGINE_WATCHDOG_MS);

    const runSetup = async () => {
      const prevSky = skyRes.v;
      try {
        step = 'teardown';
        await teardownPreview({ waitQueue: false, clearLoading: false, cancelPending: false });
        if (cancelled || !engineRunningRef.current || exportingRef.current) return;

        skyRes.v = '1k';
        const curStory = storyRef.current;
        const cfg = buildSceneConfigFromStory(curStory);

        step = 'createSetScene';
        const scene = await createSetScene({
          setId: curStory.setId,
          scale: previewScale,
          shadow: shadowRes,
          frames: cfg.frames,
          actors: cfg.actors,
          props: buildSetSceneProps(curStory.props),
          words: cfg.words,
          defaultCam: cfg.defaultCam,
          onContextLost: () => handleContextLost('story-preview'),
        });
        if (cancelled) {
          scene.dispose();
          return;
        }
        activeScene = scene;

        step = 'scene.load';
        await Promise.all([
          withTimeout(scene.load(), ASSET_LOAD_TIMEOUT_MS, 'scene.load'),
          withTimeout(
            Promise.all([
              document.fonts.load('800 78px Montserrat'),
              document.fonts.load('800 78px "Noto Sans Bengali"', 'আমি'),
            ]),
            ASSET_LOAD_TIMEOUT_MS,
            'fonts'
          ).catch(() => undefined),
        ]);

        if (cancelled) {
          scene.dispose();
          activeScene = null;
          return;
        }

        step = 'player';
        const comp = createCompositor(scene, previewScale, {
          fx: curStory.fx,
          inserts: curStory.inserts,
          language: curStory.lang,
          tier: tierName,
        });
        comp.canvas.className = 'block w-full h-full';
        container.replaceChildren(comp.canvas);

        const guard = safetyGuardRef.current;
        guard?.beforeJob('preview');

        const player = createPlayer(
          comp,
          scene,
          () => {
            const s = storyRef.current;
            const currentF = activePlayer ? activePlayer.frame : frameRef.current;
            return {
              hour: s.hour,
              cam: evalTrack(s.track, currentF) as CamFrame,
              subtitles: true,
              words: s.words,
              fx: s.fx,
              inserts: s.inserts,
              language: s.lang,
            };
          },
          {
            emitIntervalMs: 250,
            maxPlaySec: 20,
            onAutoPause: () => {
              setNotice('Auto-paused after 20s to save battery and keep the phone cool.');
            },
          }
        );
        player.loop = false;
        activePlayer = player;
        lastStatusPollRef.current = 0;

        unsubTick = player.onTick((tick) => {
          if (cancelled) return;
          frameRef.current = tick.frame;
          setFrame(tick.frame);
          setPlaying(tick.playing);

          if (tick.avgMs > 0 && guard) {
            updateHeat(guard.report(tick.avgMs, tick.dropped));
          }

          const now = performance.now();
          if (!tick.playing || now - lastStatusPollRef.current >= 1000) {
            lastStatusPollRef.current = now;
            const mem = scene.stats();
            const budget = checkResourceBudget(mem);
            if (!budget.ok) {
              const msg = `${budget.reason}. Stopped to protect the phone. Press Reset engine.`;
              diagLog('budget', msg, {
                textures: budget.textures,
                geometries: budget.geometries,
              });
              logStoryEvent('story_engine', 'BUDGET_EXCEEDED', 'warn', {
                setId: storyRef.current.setId,
                tier: tierName,
                heat: heatRef.current,
                textures: budget.textures,
                geometries: budget.geometries,
              });
              activePlayer?.pause();
              engineRunningRef.current = false;
              setEngineRunning(false);
              setPlaying(false);
              setStats({ textures: 0, geometries: 0, heapMb: null });
              setError(msg);
              void teardownPreview({ waitQueue: false, clearLoading: true });
              releaseAllCharacterCaches();
              return;
            }
            setStats({
              textures: mem.textures,
              geometries: mem.geometries,
              heapMb: readHeapMb(),
            });
          }
        });

        sceneRef.current = scene;
        compRef.current = comp;
        playerRef.current = player;

        player.seek(Math.min(Math.max(0, frameRef.current), curStory.frames - 1));
        clearWatchdog();
        setLoading(false);
      } catch (err) {
        if (activeScene) {
          activeScene.dispose();
          activeScene = null;
        }
        throw err;
      } finally {
        skyRes.v = prevSky;
      }
    };

    initQueueRef.current = initQueueRef.current
      .catch(() => undefined)
      .then(runSetup)
      .catch((err) => {
        clearWatchdog();
        if (cancelled) return;
        const msg = err instanceof Error ? err.message : String(err);
        diagLog('error', `Story preview failed: ${msg}`);
        logStoryEvent(
          'story_engine',
          'ENGINE_START_FAILED',
          'error',
          { setId: storyRef.current.setId, tier: tierName, heat: heatRef.current },
          msg
        );
        engineRunningRef.current = false;
        setEngineRunning(false);
        setLoading(false);
        setError(msg);
        releaseAllCharacterCaches();
      });
  }, [handleContextLost, logHeatBlockedOnce, previewScale, shadowRes, teardownPreview, tierName, updateHeat, webgl2Available]);

  const stopPreview = useCallback(async () => {
    engineRunningRef.current = false;
    setEngineRunning(false);
    setPlaying(false);
    await teardownPreview();
    releaseAllCharacterCaches();
    setStats({ textures: 0, geometries: 0, heapMb: null });
    diagLog('engine', 'Story preview stopped');
  }, [teardownPreview]);

  const resetEngine = useCallback(async () => {
    if (exportingRef.current) return;
    playerRef.current?.pause();
    engineRunningRef.current = false;
    setEngineRunning(false);
    setPlaying(false);
    setError(null);
    setExportError(null);
    setLastExportFailureKind(null);
    setNotice(null);
    await teardownPreview();
    const released = releaseAllCharacterCaches();
    setStats({ textures: 0, geometries: 0, heapMb: null });
    diagLog('engine', 'Story engine reset', { releasedCaches: released.total });
  }, [teardownPreview]);

  const togglePlay = useCallback(() => {
    setNotice(null);
    playerRef.current?.toggle();
  }, []);

  const seek = useCallback((nextFrame: number) => {
    const clamped = Math.max(0, Math.min(storyRef.current.frames - 1, Math.round(nextFrame)));
    frameRef.current = clamped;
    setFrame(clamped);
    playerRef.current?.seek(clamped);
  }, []);

  const restart = useCallback(() => {
    setNotice(null);
    frameRef.current = 0;
    setFrame(0);
    playerRef.current?.seek(0);
  }, []);

  // Pause immediately when tab goes hidden
  useEffect(() => {
    const pauseNow = () => {
      if (playerRef.current?.playing) {
        playerRef.current.pause();
        diagLog('engine', 'Story playback paused (tab hidden)');
      }
    };
    const onVis = () => {
      if (document.hidden) pauseNow();
    };
    document.addEventListener('visibilitychange', onVis);
    window.addEventListener('pagehide', pauseNow);
    document.addEventListener('freeze', pauseNow);
    return () => {
      document.removeEventListener('visibilitychange', onVis);
      window.removeEventListener('pagehide', pauseNow);
      document.removeEventListener('freeze', pauseNow);
    };
  }, []);

  // Auto-stop after 90s idle pause
  useEffect(() => {
    if (!engineRunning || playing || loading || exporting) return;
    const timer = window.setTimeout(() => {
      void stopPreview().then(() => {
        setNotice('Paused 90s — preview stopped to keep the phone cool and free memory.');
      });
    }, IDLE_AUTO_STOP_MS);
    return () => window.clearTimeout(timer);
  }, [engineRunning, playing, loading, exporting, frame, stopPreview]);

  // Surface unhandled promise rejections while engine/export is active
  useEffect(() => {
    const onUnhandled = (event: PromiseRejectionEvent) => {
      if (!engineRunningRef.current && !exportingRef.current) return;
      const reason = event.reason as { message?: string } | undefined;
      const msg =
        typeof reason?.message === 'string' && reason.message.trim()
          ? reason.message.trim().slice(0, 160)
          : 'An unexpected error interrupted the preview.';
      if (exportingRef.current) {
        setExportError(msg);
        setLastExportFailureKind('error');
        logStoryEvent('story_export', 'EXPORT_FAILED', 'error', { tier: tierName }, msg);
      } else {
        setError(msg);
        logStoryEvent('story_engine', 'ENGINE_START_FAILED', 'error', { tier: tierName }, msg);
      }
    };
    window.addEventListener('unhandledrejection', onUnhandled);
    return () => window.removeEventListener('unhandledrejection', onUnhandled);
  }, [tierName]);

  // Dispose everything on unmount
  useEffect(() => {
    return () => {
      exportAbortRef.current?.abort();
      engineRunningRef.current = false;
      void teardownPreview({ waitQueue: false, clearLoading: false });
      releaseAllCharacterCaches();
    };
  }, [teardownPreview]);

  const startExport = useCallback(
    async (opts: {
      resId: '360p' | '540p' | '720p';
      durationId: ExportDurationId;
      gentle: boolean;
      onFinished: (res: ExportFinishedPayload) => Promise<void> | void;
    }) => {
      if (!webgl2Available || exportingRef.current) return;
      if (heatRef.current === 'hot' || heatRef.current === 'critical') {
        setExportError(HOT_COOL_MESSAGE);
        setLastExportFailureKind(null);
        logHeatBlockedOnce();
        return;
      }

      exportingRef.current = true;
      exportFailureReasonRef.current = null;
      setExporting(true);
      setExportError(null);
      setLastExportFailureKind(null);
      setExportNotice(null);
      setExportProgress(null);
      setError(null);
      setCoolingSec(0);
      try {
        trackFunnel('export_start', storyRef.current.id, { res_id: opts.resId, tier: tierName });
      } catch {
        // ignore
      }

      // Tear down preview first so only 1 WebGL context exists
      engineRunningRef.current = false;
      setEngineRunning(false);
      setPlaying(false);
      await teardownPreview();

      const curStory = storyRef.current;
      const preset = EXPORT_RESOLUTIONS[opts.resId as ExportResolutionId];
      const targetFrames = resolveExportFrames(opts.durationId, curStory.frames);
      const controller = new AbortController();
      exportAbortRef.current = controller;

      const jobId = `story-mp4-${Date.now()}`;
      writeJobHeartbeat({
        id: jobId,
        kind: 'export',
        ts: Date.now(),
        setId: curStory.setId,
        demoId: curStory.id,
        hour: curStory.hour,
        resId: opts.resId,
        durationPreset: opts.durationId,
        gentle: opts.gentle,
        sky2k: false,
        totalFrames: targetFrames,
      });

      const prevSky = skyRes.v;
      const exportStartMs = performance.now();
      let lastSegIdx = 0;
      let lastFramesDone = 0;
      try {
        skyRes.v = '1k';
        const cfg = buildSceneConfigFromStory(curStory);
        let activeJobId = jobId;

        const result = await exportMp4({
          createScene: (sc) =>
            createSetScene({
              setId: curStory.setId,
              scale: sc,
              shadow: shadowRes,
              frames: cfg.frames,
              actors: cfg.actors,
              props: buildSetSceneProps(curStory.props),
              words: cfg.words,
              defaultCam: cfg.defaultCam,
              onContextLost: () => handleContextLost('story-export'),
            }),
          scale: preset.scale,
          frames: targetFrames,
          bitrate: preset.bitrate,
          gentle: opts.gentle,
          segmentFrames: 60,
          guard: safetyGuardRef.current ?? undefined,
          jobMeta: {
            setId: curStory.setId,
            demoId: curStory.id,
            hour: curStory.hour,
            resId: opts.resId,
            durationPreset: opts.durationId,
            sky2k: false,
          },
          drawOpts: (F) => ({
            hour: curStory.hour,
            cam: evalTrack(curStory.track, F) as CamFrame,
            subtitles: true,
            words: curStory.words,
            fx: curStory.fx,
            inserts: curStory.inserts,
            language: curStory.lang,
          }),
          onJobCreated: (jid) => {
            activeJobId = jid;
          },
          onCooling: (sec, h) => {
            setCoolingSec(sec);
            updateHeat(h);
          },
          onHotPause: (h) => {
            updateHeat(h);
            setHotPaused(true);
            return new Promise<'resume' | 'cancel'>((resolve) => {
              hotPauseResolverRef.current = resolve;
            });
          },
          onBudgetExceeded: (reason) => {
            exportFailureReasonRef.current = 'budget';
            setExportError(reason);
            setLastExportFailureKind('budget');
            logStoryEvent(
              'story_export',
              'BUDGET_EXCEEDED',
              'warn',
              {
                setId: curStory.setId,
                resId: opts.resId,
                tier: tierName,
                heat: heatRef.current,
                segment: lastSegIdx,
              },
              reason
            );
          },
          onNotice: (msg) => setExportNotice(msg),
          onProgress: (p) => {
            lastSegIdx = p.segmentIndex;
            lastFramesDone = p.frame;
            setExportProgress(p);
            if (p.frame % 10 === 0 || p.frame === p.total) {
              writeJobHeartbeat({
                id: activeJobId,
                exportJobId: activeJobId,
                kind: 'export',
                ts: Date.now(),
                setId: curStory.setId,
                demoId: curStory.id,
                hour: curStory.hour,
                resId: opts.resId,
                durationPreset: opts.durationId,
                gentle: opts.gentle,
                sky2k: false,
                frame: p.frame,
                totalFrames: p.total,
                segmentIndex: p.segmentIndex,
                totalSegments: p.totalSegments,
              });
            }
          },
          signal: controller.signal,
        });

        clearJobHeartbeat();
        const elapsedMs = Math.max(1, Math.round(performance.now() - exportStartMs));
        const msPerFrame = result.frames > 0 ? Math.round((elapsedMs / result.frames) * 10) / 10 : 0;
        if (opts.durationId !== '2s') {
          recordPerfEntry({
            ts: Date.now(),
            resId: opts.resId,
            frames: result.frames,
            msPerFrame,
            ok: true,
          });
        }
        logStoryEvent('story_export', 'EXPORT_OK', 'info', {
          setId: curStory.setId,
          resId: opts.resId,
          frames: result.frames,
          ms: elapsedMs,
          tier: tierName,
          heat: heatRef.current,
        });
        try {
          trackFunnel('export_ok', curStory.id, { res_id: opts.resId, tier: tierName });
          trackExport({
            ok: true,
            ms: elapsedMs,
            resId: opts.resId,
            tier: tierName,
            setId: curStory.setId,
          });
        } catch {
          // ignore
        }
        await opts.onFinished({
          blob: result.blob,
          width: result.width,
          height: result.height,
          frames: result.frames,
          fps: result.fps,
          resId: opts.resId,
          isQuickTest: opts.durationId === '2s',
        });
      } catch (err) {
        clearJobHeartbeat();
        const elapsedMs = Math.max(1, Math.round(performance.now() - exportStartMs));
        const msPerFrame = lastFramesDone > 0 ? Math.round((elapsedMs / lastFramesDone) * 10) / 10 : 0;
        const e = err as { name?: string; message?: string };
        const forcedReason = exportFailureReasonRef.current;

        if (e?.name === 'AbortError' && !forcedReason) {
          setExportError('Video export cancelled.');
          setLastExportFailureKind(null);
          logStoryEvent('story_export', 'EXPORT_CANCELLED', 'info', {
            setId: curStory.setId,
            resId: opts.resId,
            frames: lastFramesDone,
            ms: elapsedMs,
            tier: tierName,
            segment: lastSegIdx,
          });
        } else {
          const reason: PerfFailureReason = forcedReason ?? 'error';
          if (opts.durationId !== '2s') {
            recordPerfEntry({
              ts: Date.now(),
              resId: opts.resId,
              frames: lastFramesDone,
              msPerFrame,
              ok: false,
              reason,
            });
          }
          setLastExportFailureKind(reason);
          if (!forcedReason) {
            setExportError(e?.message || 'Could not make the video. Please try again.');
          }
          logStoryEvent(
            'story_export',
            'EXPORT_FAILED',
            'error',
            {
              kind: reason,
              setId: curStory.setId,
              resId: opts.resId,
              frames: lastFramesDone,
              ms: elapsedMs,
              tier: tierName,
              heat: heatRef.current,
              segment: lastSegIdx,
            },
            e?.message || reason
          );
          try {
            trackExport({
              ok: false,
              ms: elapsedMs,
              resId: opts.resId,
              tier: tierName,
              setId: curStory.setId,
              reason,
            });
          } catch {
            // ignore
          }
        }
      } finally {
        skyRes.v = prevSky;
        hotPauseResolverRef.current = null;
        setHotPaused(false);
        setCoolingSec(0);
        exportAbortRef.current = null;
        exportingRef.current = false;
        exportFailureReasonRef.current = null;
        setExporting(false);
        releaseAllCharacterCaches();
      }
    },
    [handleContextLost, logHeatBlockedOnce, shadowRes, teardownPreview, tierName, updateHeat, webgl2Available]
  );

  const cancelExport = useCallback(() => {
    if (hotPauseResolverRef.current) {
      hotPauseResolverRef.current('cancel');
      hotPauseResolverRef.current = null;
      setHotPaused(false);
    }
    exportAbortRef.current?.abort();
  }, []);

  const resumeHotPause = useCallback(() => {
    if (hotPauseResolverRef.current) {
      hotPauseResolverRef.current('resume');
      hotPauseResolverRef.current = null;
    }
    setHotPaused(false);
  }, []);

  return {
    webgl2Available,
    webcodecsSupported,
    engineRunning,
    loading,
    playing,
    frame,
    error,
    notice,
    heat,
    coolingSec,
    hotPaused,
    exporting,
    exportProgress,
    exportNotice,
    exportError,
    lastExportFailureKind,
    stats,
    startPreview,
    stopPreview,
    resetEngine,
    togglePlay,
    seek,
    restart,
    startExport,
    cancelExport,
    resumeHotPause,
  };
}
