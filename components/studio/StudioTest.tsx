'use client';

import '@fontsource/montserrat/800.css';
import '@fontsource/noto-sans-bengali/800.css';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import {
  Activity,
  AlertTriangle,
  Check,
  Copy,
  Loader2,
  Play,
  Power,
} from 'lucide-react';
import { skyRes } from '@/lib/shortkit/examples/pirate_ship/world';
import {
  createSetScene,
  type SetSceneActor,
} from '@/lib/shortkit/engine/scenes/setScene';
import { getSet } from '@/lib/shortkit/engine/sets/registry';
import type { SetHour } from '@/lib/shortkit/engine/sets/types';
import { getDemo, listDemos } from '@/lib/shortkit/engine/demos';
import { loadGeneratedDemo } from '@/lib/shortkit/spec/storage';
import { getCastMember } from '@/lib/shortkit/engine/cast/cast';
import { actorGroundD, actorPose } from '@/lib/shortkit/engine/acting/actions';
import { createCompositor, type Compositor } from '@/lib/shortkit/engine/compose';
import { createPlayer, type Player } from '@/lib/shortkit/engine/player';
import { evalTrack } from '@/lib/shortkit/engine/camera/moves';
import { pirateDemoTrack } from '@/lib/shortkit/engine/camera/demo';
import { checkShot, checkTrack } from '@/lib/shortkit/engine/camera/check';
import {
  createLeakGuard,
  type LeakCheckResult,
} from '@/lib/shortkit/engine/leakGuard';
import {
  PERF_FRAMES,
  PERF_LAB_CONFIGS,
  PERF_LAB_CONFIGS_PHONE,
  LAYER_DETERMINISM_PRESETS,
  SHIP_SUBLAYER_DETERMINISM_PRESETS,
  aggregatePerfSamples,
  formatPerfTable,
  type LayerDeterminismPreset,
  type PerfRow,
  type PerfSample,
} from '@/lib/shortkit/engine/perf';
import { checkResourceBudget } from '@/lib/shortkit/engine/budget';
import { diagLog } from '@/lib/shortkit/engine/diag';
import { releaseAllCharacterCaches } from '@/lib/shortkit/engine/kitCaches';
import {
  explainLeakWarning,
  runDeterminismCheck,
  type DeterminismRunResult,
} from '@/lib/shortkit/engine/determinism';
import {
  EXPORT_RESOLUTIONS,
  estimateFileSizeMb,
  resolveExportFrames,
  type ExportDurationId,
  type ExportResolutionId,
} from '@/lib/shortkit/engine/export/mp4Helpers';
import {
  exportMp4,
  isWebCodecsMp4Supported,
  type ExportProgress,
} from '@/lib/shortkit/engine/export/mp4';
import { createSafetyGuard } from '@/lib/shortkit/engine/safetyBrowser';
import type { Heat } from '@/lib/shortkit/engine/safety';
import {
  clearJobHeartbeat,
  readInterruptedJob,
  writeJobHeartbeat,
  type ActiveJobRecord,
  type HeavyJobKind,
} from '@/lib/shortkit/engine/jobStorage';
import { withTimeout } from '@/lib/shortkit/engine/async';
import type { CamFrame, ShortScene, WordCue } from '@/lib/shortkit/engine/types';
import {
  CrashRecoveryBanner,
  HeatBanner,
  SlowPreviewBanner,
} from './StudioBanners';
import { StudioSelectors } from './StudioSelectors';
import {
  CameraCheckPanel,
  OptionsPanel,
  SetStillsPanel,
  StatusPanel,
  TransportPanel,
  type CameraChoice,
  type PreviewScaleId,
  type SetStillThumb,
  type StatusInfo,
} from './StudioPanels';
import {
  StudioExportPanel,
  type ExportEstimateInfo,
  type ExportResultInfo,
} from './StudioExportPanel';
import {
  StudioDeterminismPanel,
  type LayerPresetCheckResult,
} from './StudioDeterminismPanel';
import { StudioDiagnosticsPanel } from './StudioDiagnosticsPanel';

const PHONE_HOT_MESSAGE = 'Phone is hot — let it cool for a few minutes';

const BANGLA_WORDS: WordCue[] = [
  { t: 'আমি', f0: 92, f1: 110 },
  { t: 'একটা', f0: 110, f1: 130 },
  { t: 'গল্প', f0: 130, f1: 150 },
  { t: 'বলছি', f0: 150, f1: 175 },
];

const IDLE_AUTO_STOP_MS = 90_000;
const STILLS_COOLDOWN_MS = 1_500;
const ENGINE_WATCHDOG_MS = 45_000;
const ASSET_LOAD_TIMEOUT_MS = 30_000;

type SetupStep = 'idle' | 'teardown' | 'createSetScene' | 'scene.load' | 'fonts' | 'player';

const PREVIEW_SCALE_MAP: Record<PreviewScaleId, number> = {
  '360p': 0.35,
  '540p': 0.5,
  '1080p': 1,
};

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

const yieldMs = (ms = 0) =>
  new Promise<void>((resolve) => {
    window.setTimeout(resolve, ms);
  });

function canvasToBlob(canvas: HTMLCanvasElement): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => {
        if (blob) resolve(blob);
        else reject(new Error('Failed to encode still JPEG Blob.'));
      },
      'image/jpeg',
      0.85
    );
  });
}

function buildDemoSceneActors(demoId: string): {
  actors: SetSceneActor[];
  words: WordCue[];
  defaultCam: (F: number) => CamFrame;
  frames: number;
} {
  const demo = getDemo(demoId);
  const actors: SetSceneActor[] = demo.actors.map((track) => {
    const member = getCastMember(track.castId);
    return {
      id: track.id,
      style: member.style,
      pose: (F: number) => actorPose(track, F, demo.camMid),
      ground: (F: number) => actorGroundD(track, F),
    };
  });
  return {
    actors,
    words: demo.words,
    defaultCam: (F: number) => evalTrack(demo.track, F) as CamFrame,
    frames: demo.frames,
  };
}

const EMPTY_STATUS: StatusInfo = {
  skyOk: null,
  skyResolution: '1k',
  fps: 0,
  avgMs: null,
  dropped: 0,
  geometries: 0,
  textures: 0,
  calls: 0,
  triangles: 0,
  buildMs: null,
  heapMb: null,
};

export function StudioTest() {
  const mountRef = useRef<HTMLDivElement | null>(null);
  const sceneRef = useRef<ShortScene | null>(null);
  const compRef = useRef<Compositor | null>(null);
  const playerRef = useRef<Player | null>(null);
  const setupCancelRef = useRef<(() => void) | null>(null);
  const setupStepRef = useRef<SetupStep>('idle');
  const initQueueRef = useRef<Promise<void>>(Promise.resolve());
  const leakGuardRef = useRef(createLeakGuard());
  const safetyGuardRef = useRef<ReturnType<typeof createSafetyGuard> | null>(null);
  const exportAbortRef = useRef<AbortController | null>(null);
  const stillsRef = useRef<SetStillThumb[]>([]);
  const lastStatusPollAtRef = useRef<number>(0);

  const [webgl2Available] = useState<boolean>(() => probeWebGL2());
  const [webcodecsSupported] = useState<boolean>(() =>
    typeof window === 'undefined' ? true : isWebCodecsMp4Supported()
  );

  // Engine starts OFF (idle) to keep the phone cool and at 0 WebGL contexts until requested
  const [engineRunning, setEngineRunning] = useState<boolean>(false);
  const [engineStopNotice, setEngineStopNotice] = useState<string | null>(null);
  const [autoPauseNotice, setAutoPauseNotice] = useState<string | null>(null);
  const [activeJob, setActiveJob] = useState<HeavyJobKind | null>(null);
  const [interruptedJob, setInterruptedJob] = useState<ActiveJobRecord | null>(() =>
    readInterruptedJob()
  );

  const [demoRevision, setDemoRevision] = useState<number>(0);
  const [scriptLoadError, setScriptLoadError] = useState<string | null>(null);
  const [activeDemoId, setActiveDemoId] = useState<string | null>(null);
  const [selectedSetId, setSelectedSetId] = useState<string>('pirate-deck');
  const selectedSet = useMemo(() => getSet(selectedSetId), [selectedSetId]);
  const demos = useMemo(() => {
    void demoRevision;
    return listDemos();
  }, [demoRevision]);
  const activeDemo = useMemo(() => {
    void demoRevision;
    return activeDemoId ? getDemo(activeDemoId) : null;
  }, [activeDemoId, demoRevision]);
  const storyFrames = activeDemo ? activeDemo.frames : 300;

  const [frame, setFrame] = useState<number>(120);
  const [playing, setPlaying] = useState<boolean>(false);
  const [loop, setLoop] = useState<boolean>(false);
  const [hour, setHour] = useState<SetHour>('afternoon');
  const [cameraMode, setCameraMode] = useState<CameraChoice>('original');
  const [subtitlesOn, setSubtitlesOn] = useState<boolean>(true);
  const [banglaSample, setBanglaSample] = useState<boolean>(false);
  const [previewScaleId, setPreviewScaleId] = useState<PreviewScaleId>('540p');
  const [sky2k, setSky2k] = useState<boolean>(false);

  const [heat, setHeat] = useState<Heat>('cool');
  const [isTouchDevice, setIsTouchDevice] = useState<boolean>(false);
  const [coolingSec, setCoolingSec] = useState<number>(0);
  const [hotPaused, setHotPaused] = useState<boolean>(false);
  const hotPauseResolverRef = useRef<((decision: 'resume' | 'cancel') => void) | null>(
    null
  );

  const [loading, setLoading] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(() =>
    webgl2Available ? null : 'WebGL2 is unavailable in this browser/device.'
  );
  const [setStills, setSetStills] = useState<SetStillThumb[]>([]);
  const [capturingStills, setCapturingStills] = useState<boolean>(false);

  const [detResult, setDetResult] = useState<DeterminismRunResult | null>(null);
  const [runningDeterminism, setRunningDeterminism] = useState<boolean>(false);
  const [layerDeterminism, setLayerDeterminism] = useState<
    LayerPresetCheckResult[] | null
  >(null);
  const [runningLayerDet, setRunningLayerDet] = useState<boolean>(false);
  const [shipSubDeterminism, setShipSubDeterminism] = useState<
    LayerPresetCheckResult[] | null
  >(null);
  const [runningShipSubDet, setRunningShipSubDet] = useState<boolean>(false);
  const [leakResult, setLeakResult] = useState<LeakCheckResult | null>(null);

  const [perfRows, setPerfRows] = useState<PerfRow[] | null>(null);
  const [perfProgress, setPerfProgress] = useState<string | null>(null);
  const [runningPerf, setRunningPerf] = useState<boolean>(false);
  const [copiedPerf, setCopiedPerf] = useState<boolean>(false);

  const [exportResId, setExportResId] = useState<ExportResolutionId>('360p');
  const [exportDurationId, setExportDurationId] = useState<ExportDurationId>('2s');
  const [exportGentle, setExportGentle] = useState<boolean>(true);
  const [exportLock, setExportLock] = useState<boolean>(false);
  const [estimatingExport, setEstimatingExport] = useState<boolean>(false);
  const [exportEstimate, setExportEstimate] = useState<ExportEstimateInfo | null>(null);
  const [exportProgress, setExportProgress] = useState<ExportProgress | null>(null);
  const [exportNotice, setExportNotice] = useState<string | null>(null);
  const [exportError, setExportError] = useState<string | null>(null);
  const [exportResult, setExportResult] = useState<ExportResultInfo | null>(null);
  const [videoDecodeError, setVideoDecodeError] = useState<string | null>(null);

  const [status, setStatus] = useState<StatusInfo>(EMPTY_STATUS);

  const frameRef = useRef(frame);
  const loopRef = useRef(loop);
  const engineRunningRef = useRef(engineRunning);
  const playingRef = useRef(playing);
  const activeJobRef = useRef(activeJob);
  const sky2kRef = useRef(sky2k);
  const previewScaleRef = useRef(previewScaleId);
  const heatRef = useRef<Heat>(heat);

  useEffect(() => {
    engineRunningRef.current = engineRunning;
    playingRef.current = playing;
    activeJobRef.current = activeJob;
    sky2kRef.current = sky2k;
    previewScaleRef.current = previewScaleId;
    heatRef.current = heat;
  }, [engineRunning, playing, activeJob, sky2k, previewScaleId, heat]);

  const updateHeat = useCallback((nextHeat: Heat) => {
    if (heatRef.current !== nextHeat) {
      heatRef.current = nextHeat;
      setHeat(nextHeat);
      diagLog('heat', `Thermal state changed to ${nextHeat}`, { heat: nextHeat });
    }
  }, []);

  const optsRef = useRef({
    setId: selectedSetId,
    demoId: activeDemoId,
    hour,
    cameraMode,
    subtitlesOn,
    banglaSample,
  });

  // Load any saved generated ShortSpec once on mount & detect touch device post-mount
  useEffect(() => {
    let cancelled = false;
    queueMicrotask(() => {
      if (cancelled) return;
      setIsTouchDevice(typeof navigator !== 'undefined' && navigator.maxTouchPoints > 0);
      const res = loadGeneratedDemo();
      if (res.error) {
        setScriptLoadError(res.error);
        diagLog('error', 'Failed to load generated story', { detail: res.error });
      } else if (res.story) {
        setDemoRevision((v) => v + 1);
        diagLog('story', 'Loaded generated story', {
          id: res.story.id,
          title: res.story.title,
          setId: res.story.setId,
          frames: res.story.frames,
        });
      }
    });
    return () => {
      cancelled = true;
    };
  }, []);

  // Lazily instantiate SafetyGuard on mount & dispose on unmount
  useEffect(() => {
    const guard = createSafetyGuard();
    safetyGuardRef.current = guard;
    return () => {
      guard.dispose();
      safetyGuardRef.current = null;
    };
  }, []);

  // Revoke any Blob URLs on unmount
  useEffect(() => {
    return () => {
      for (const s of stillsRef.current) {
        URL.revokeObjectURL(s.blobUrl);
      }
      stillsRef.current = [];
    };
  }, []);

  useEffect(() => {
    const url = exportResult?.url;
    return () => {
      if (url) URL.revokeObjectURL(url);
    };
  }, [exportResult?.url]);

  const revokeAndSetStills = useCallback((next: SetStillThumb[]) => {
    for (const old of stillsRef.current) {
      URL.revokeObjectURL(old.blobUrl);
    }
    stillsRef.current = next;
    setSetStills(next);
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
      exportAbortRef.current?.abort();
      engineRunningRef.current = false;
      setEngineRunning(false);
      setPlaying(false);
      setLoading(false);
      void teardownPreview({ waitQueue: false, clearLoading: true });
      releaseAllCharacterCaches();
      setStatus(EMPTY_STATUS);
      const msg =
        'GPU context was lost (phone out of GPU memory or too hot). Engine stopped — let the phone cool, then Start engine.';
      diagLog('context-lost', msg, { source });
      setError(msg);
      if (activeJobRef.current === 'export') {
        setExportError(msg);
      }
    },
    [teardownPreview]
  );

  const getDynamicDrawOpts = useCallback((F: number) => {
    const o = optsRef.current;
    const demo = o.demoId ? getDemo(o.demoId) : null;
    return {
      hour: o.hour,
      cam: demo
        ? (evalTrack(demo.track, F) as CamFrame)
        : o.setId === 'pirate-deck' && o.cameraMode === 'demo'
          ? (evalTrack(pirateDemoTrack, F) as CamFrame)
          : undefined,
      subtitles: o.subtitlesOn,
      words: o.banglaSample ? BANGLA_WORDS : demo?.words,
    };
  }, []);

  const cameraCheck = useMemo(() => {
    if (activeDemo) {
      return checkTrack(activeDemo.track, activeDemo.frames, 1920);
    }
    if (selectedSetId === 'pirate-deck' && cameraMode === 'demo') {
      return checkTrack(pirateDemoTrack, 300, 1920);
    }
    return checkShot((F) => selectedSet.defaultCam(F) as CamFrame, 300, 1920);
  }, [activeDemo, selectedSetId, selectedSet, cameraMode]);

  const startOrReloadPreview = useCallback(() => {
    if (!webgl2Available || !engineRunningRef.current || activeJobRef.current !== null) {
      return;
    }
    const container = mountRef.current;
    if (!container) return;

    setupCancelRef.current?.();
    let cancelled = false;
    let activeScene: ShortScene | null = null;
    let activePlayer: Player | null = null;
    let unsubTick: (() => void) | null = null;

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

    const scale = PREVIEW_SCALE_MAP[previewScaleRef.current];
    const targetSky: '1k' | '2k' = sky2kRef.current ? '2k' : '1k';
    const currentSetId = optsRef.current.setId;
    const currentDemoId = optsRef.current.demoId;

    setLoading(true);
    setError(null);
    setEngineStopNotice(null);

    setupStepRef.current = 'teardown';
    watchdogTimer = window.setTimeout(() => {
      watchdogTimer = null;
      if (cancelled) return;
      const stalledStep = setupStepRef.current;
      diagLog('engine', 'Engine start timed out (45s)', { step: stalledStep });
      console.error(
        `[StudioTest] Engine start timed out (45 s) while waiting in step: ${stalledStep}`
      );
      cleanupLocal();
      setupCancelRef.current = null;
      setupStepRef.current = 'idle';
      engineRunningRef.current = false;
      setEngineRunning(false);
      setLoading(false);
      setStatus(EMPTY_STATUS);
      setError(
        `Engine start timed out (45 s). Tap Start engine to try again. (Step: ${stalledStep})`
      );
    }, ENGINE_WATCHDOG_MS);

    const runSetup = async () => {
      setupStepRef.current = 'teardown';
      await teardownPreview({ waitQueue: false, clearLoading: false, cancelPending: false });
      if (cancelled || !engineRunningRef.current || activeJobRef.current !== null) return;

      skyRes.v = targetSky;
      const demoConfig = currentDemoId ? buildDemoSceneActors(currentDemoId) : null;

      setupStepRef.current = 'createSetScene';
      const scene = await createSetScene({
        setId: currentSetId,
        scale,
        frames: demoConfig?.frames,
        actors: demoConfig?.actors,
        words: demoConfig?.words,
        defaultCam: demoConfig?.defaultCam,
        onContextLost: () => handleContextLost('preview'),
      });
      if (cancelled) {
        scene.dispose();
        return;
      }
      activeScene = scene;

      setupStepRef.current = 'scene.load';
      let sceneLoaded = false;
      let fontsLoaded = false;
      let skyOk = false;
      try {
        const [{ skyOk: loadedSkyOk }] = await Promise.all([
          withTimeout(scene.load(), ASSET_LOAD_TIMEOUT_MS, 'scene.load').then((res) => {
            sceneLoaded = true;
            if (!fontsLoaded) setupStepRef.current = 'fonts';
            return res;
          }),
          withTimeout(
            Promise.all([
              document.fonts.load('800 78px Montserrat'),
              document.fonts.load('800 78px "Noto Sans Bengali"', 'আমি'),
            ]),
            ASSET_LOAD_TIMEOUT_MS,
            'fonts'
          )
            .catch((fontErr) => {
              console.warn('[StudioTest] Subtitle font load skipped:', fontErr);
              return undefined;
            })
            .finally(() => {
              fontsLoaded = true;
              if (!sceneLoaded) setupStepRef.current = 'scene.load';
            }),
        ]);
        skyOk = loadedSkyOk;
      } catch (loadErr) {
        if (!cancelled) {
          scene.dispose();
          activeScene = null;
        }
        throw loadErr;
      }

      if (cancelled) {
        scene.dispose();
        activeScene = null;
        return;
      }

      setupStepRef.current = 'player';
      const comp = createCompositor(scene, scale);
      comp.canvas.className = 'block w-full h-full';
      container.replaceChildren(comp.canvas);

      const guard = safetyGuardRef.current;
      guard?.beforeJob('preview');

      const player = createPlayer(
        comp,
        scene,
        () => {
          const o = optsRef.current;
          const currentF = activePlayer ? activePlayer.frame : frameRef.current;
          const demo = o.demoId ? getDemo(o.demoId) : null;
          return {
            hour: o.hour,
            cam: demo
              ? (evalTrack(demo.track, currentF) as CamFrame)
              : o.setId === 'pirate-deck' && o.cameraMode === 'demo'
                ? (evalTrack(pirateDemoTrack, currentF) as CamFrame)
                : undefined,
            subtitles: o.subtitlesOn,
            words: o.banglaSample ? BANGLA_WORDS : demo?.words,
          };
        },
        {
          emitIntervalMs: 250, // <= 4 Hz UI transport updates
          maxPlaySec: 20, // 20s continuous playback cap
          onAutoPause: () => {
            setAutoPauseNotice('Auto-paused after 20s playback to save battery & heat.');
          },
        }
      );
      player.loop = loopRef.current;
      activePlayer = player;
      lastStatusPollAtRef.current = 0;

      unsubTick = player.onTick((tick) => {
        if (cancelled) return;
        frameRef.current = tick.frame;
        setFrame(tick.frame);
        setPlaying(tick.playing);

        if (tick.avgMs > 0 && guard) {
          const h = guard.report(tick.avgMs, tick.dropped);
          updateHeat(h);
        }

        // Poll heavy stats + JS heap at most 1 Hz while playing (or immediately when paused/seeking)
        const now = performance.now();
        if (!tick.playing || now - lastStatusPollAtRef.current >= 1000) {
          lastStatusPollAtRef.current = now;
          const mem = scene.stats();
          const budget = checkResourceBudget(mem);
          if (!budget.ok) {
            const budgetMsg = `${budget.reason}. Stopped to protect the phone. Press Reset engine.`;
            diagLog('budget', budgetMsg, {
              textures: budget.textures,
              geometries: budget.geometries,
            });
            activePlayer?.pause();
            engineRunningRef.current = false;
            setEngineRunning(false);
            setPlaying(false);
            setStatus(EMPTY_STATUS);
            setError(budgetMsg);
            void teardownPreview({ waitQueue: false, clearLoading: true });
            return;
          }
          setStatus({
            skyOk,
            skyResolution: targetSky,
            fps: tick.fps,
            avgMs: tick.avgMs,
            dropped: tick.dropped,
            geometries: mem.geometries,
            textures: mem.textures,
            calls: mem.calls ?? 0,
            triangles: mem.triangles ?? 0,
            buildMs: mem.buildMs ?? null,
            heapMb: readHeapMb(),
          });
        }
      });

      sceneRef.current = scene;
      compRef.current = comp;
      playerRef.current = player;

      player.seek(frameRef.current);
      clearWatchdog();
      setupStepRef.current = 'idle';
      setError(null);
      setLoading(false);
    };

    initQueueRef.current = initQueueRef.current
      .catch(() => undefined)
      .then(runSetup)
      .catch((err) => {
        clearWatchdog();
        setupStepRef.current = 'idle';
        if (cancelled) return;
        const msg = err instanceof Error ? err.message : String(err);
        diagLog('error', `Engine setup error: ${msg}`);
        setLoading(false);
        setError(msg);
      });
  }, [teardownPreview, webgl2Available, handleContextLost, updateHeat]);

  // Trigger preview reload when active settings change while engine is ON
  useEffect(() => {
    if (!engineRunning || activeJob !== null) return;
    startOrReloadPreview();
    return () => {
      setupCancelRef.current?.();
      setupCancelRef.current = null;
    };
  }, [engineRunning, activeJob, selectedSetId, activeDemoId, previewScaleId, sky2k, startOrReloadPreview]);

  // Cleanup everything on unmount
  useEffect(() => {
    return () => {
      teardownPreview().catch(() => undefined);
    };
  }, [teardownPreview]);

  // Pause immediately when tab goes background / hidden / frozen
  useEffect(() => {
    const pauseNow = () => {
      if (playerRef.current?.playing) {
        playerRef.current.pause();
        diagLog('engine', 'Playback paused (tab hidden/background)');
      }
    };
    const onVisibility = () => {
      if (document.hidden) pauseNow();
    };
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('pagehide', pauseNow);
    document.addEventListener('freeze', pauseNow);
    return () => {
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('pagehide', pauseNow);
      document.removeEventListener('freeze', pauseNow);
    };
  }, []);

  // Auto-stop engine after 90s of paused inactivity
  useEffect(() => {
    if (!engineRunning || playing || loading || activeJob !== null) return;
    const timer = window.setTimeout(() => {
      teardownPreview().then(() => {
        engineRunningRef.current = false;
        setEngineRunning(false);
        setStatus(EMPTY_STATUS);
        setEngineStopNotice('Paused 90s — engine stopped to free GPU & RAM.');
        diagLog('engine', 'Engine stopped (idle 90s)');
      });
    }, IDLE_AUTO_STOP_MS);
    return () => window.clearTimeout(timer);
  }, [engineRunning, playing, loading, activeJob, frame, teardownPreview]);

  /**
   * Serializes heavy WebGL jobs: guarantees the preview WebGL context is completely disposed
   * BEFORE the job allocates its own context, and restores preview only if it was previously running.
   */
  const runHeavyJob = useCallback(
    async <T,>(
      kind: HeavyJobKind,
      fn: () => Promise<T>,
      opts?: { cooldownMs?: number }
    ): Promise<T> => {
      if (activeJobRef.current !== null) {
        throw new Error(`Another job (${activeJobRef.current}) is already running.`);
      }
      const wasRunning = engineRunningRef.current;
      activeJobRef.current = kind;
      setActiveJob(kind);
      setCoolingSec(0);

      await teardownPreview();
      safetyGuardRef.current?.beforeJob(kind);

      const jobId = `${kind}-${Date.now()}`;
      writeJobHeartbeat({
        id: jobId,
        kind,
        ts: Date.now(),
        setId: optsRef.current.setId,
        demoId: optsRef.current.demoId,
        hour: optsRef.current.hour,
        sky2k: sky2kRef.current,
      });

      try {
        const out = await fn();
        clearJobHeartbeat();
        setInterruptedJob(null);
        return out;
      } finally {
        clearJobHeartbeat();
        if (opts?.cooldownMs && opts.cooldownMs > 0) {
          await yieldMs(opts.cooldownMs);
        }
        activeJobRef.current = null;
        setActiveJob(null);
        setCoolingSec(0);
        if (wasRunning && engineRunningRef.current) {
          // Effect watching [engineRunning, activeJob] will re-mount preview
        } else if (!wasRunning) {
          setStatus(EMPTY_STATUS);
        }
      }
    },
    [teardownPreview]
  );

  const handleStartEngine = () => {
    if (!webgl2Available || activeJob !== null) return;
    setEngineStopNotice(null);
    setAutoPauseNotice(null);
    setError(null);
    diagLog('engine', 'Engine started (user)', {
      setId: optsRef.current.setId,
      demoId: optsRef.current.demoId ?? 'none',
      scale: previewScaleRef.current,
    });
    engineRunningRef.current = true;
    setEngineRunning(true);
  };

  const handleStopEngine = async () => {
    engineRunningRef.current = false;
    setEngineRunning(false);
    setAutoPauseNotice(null);
    await teardownPreview();
    setStatus(EMPTY_STATUS);
    setEngineStopNotice('Engine stopped — 0 WebGL contexts active.');
    diagLog('engine', 'Engine stopped (user)');
  };

  const handleResetEngine = useCallback(async () => {
    if (activeJobRef.current !== null) return;
    playerRef.current?.pause();
    engineRunningRef.current = false;
    setEngineRunning(false);
    setAutoPauseNotice(null);
    setEngineStopNotice(null);
    setError(null);
    await teardownPreview();
    const released = releaseAllCharacterCaches();
    setStatus(EMPTY_STATUS);
    diagLog('engine', 'Reset engine', { releasedCaches: released.total });
    if (webgl2Available) {
      engineRunningRef.current = true;
      setEngineRunning(true);
    }
  }, [teardownPreview, webgl2Available]);

  const captureSetStillsInternal = useCallback(
    async (setId: string, captureHour: SetHour, targetSky: '1k' | '2k') => {
      const def = getSet(setId);
      skyRes.v = targetSky;
      const stillScene = await createSetScene({
        setId,
        scale: 0.35,
        shadow: 1024,
        includeDefaultActors: false,
        onContextLost: () => handleContextLost('stills'),
      });
      try {
        await stillScene.load();
        const thumbs: SetStillThumb[] = [];
        for (const angle of def.stillCams) {
          stillScene.renderFrame(120, { hour: captureHour, cam: angle.cam });
          const blob = await canvasToBlob(stillScene.canvas);
          thumbs.push({
            id: angle.id,
            label: angle.label,
            blobUrl: URL.createObjectURL(blob),
          });
        }
        return thumbs;
      } finally {
        stillScene.dispose();
      }
    },
    [handleContextLost]
  );

  const redrawIfPaused = useCallback(() => {
    const player = playerRef.current;
    if (player && !player.playing) {
      player.seek(frameRef.current);
    }
  }, []);

  const handleSetChange = (nextSetId: string) => {
    const def = getSet(nextSetId);
    const nextHour = def.hours.includes(optsRef.current.hour)
      ? optsRef.current.hour
      : def.hours[0];

    playerRef.current?.pause();
    setPlaying(false);
    setError(null);
    revokeAndSetStills([]);
    setDetResult(null);
    setLayerDeterminism(null);
    setShipSubDeterminism(null);
    setExportEstimate(null);

    optsRef.current = {
      ...optsRef.current,
      setId: nextSetId,
      demoId: null,
      hour: nextHour,
    };
    setActiveDemoId(null);
    setHour(nextHour);
    setSelectedSetId(nextSetId);
  };

  const handleDemoSelect = (nextDemoId: string | null) => {
    if (nextDemoId === activeDemoId) return;
    playerRef.current?.pause();
    setPlaying(false);
    setError(null);
    setDetResult(null);
    setLayerDeterminism(null);
    setShipSubDeterminism(null);
    setExportEstimate(null);

    if (nextDemoId === null) {
      optsRef.current = { ...optsRef.current, demoId: null };
      setActiveDemoId(null);
      if (exportDurationId === 'full') setExportDurationId('10s');
      return;
    }

    const demo = getDemo(nextDemoId);
    if (demo.setId !== selectedSetId) {
      revokeAndSetStills([]);
    }
    frameRef.current = 0;
    setFrame(0);
    if ((demo.generated || demo.frames !== 300) && exportDurationId === '10s') {
      setExportDurationId('full');
    } else if (!demo.generated && demo.frames === 300 && exportDurationId === 'full') {
      setExportDurationId('10s');
    }
    optsRef.current = {
      ...optsRef.current,
      setId: demo.setId,
      demoId: demo.id,
      hour: demo.hour,
    };
    setHour(demo.hour);
    setSelectedSetId(demo.setId);
    setActiveDemoId(demo.id);
  };

  const handleTogglePlay = () => {
    setAutoPauseNotice(null);
    playerRef.current?.toggle();
  };

  const handleLoopToggle = (next: boolean) => {
    loopRef.current = next;
    setLoop(next);
    if (playerRef.current) {
      playerRef.current.loop = next;
    }
  };

  const handleSeek = (nextFrame: number) => {
    frameRef.current = nextFrame;
    setFrame(nextFrame);
    playerRef.current?.seek(nextFrame);
  };

  const handleHourChange = (nextHour: SetHour) => {
    optsRef.current = { ...optsRef.current, hour: nextHour };
    setHour(nextHour);
    redrawIfPaused();
  };

  const handleCaptureStills = async () => {
    if (!webgl2Available || activeJobRef.current !== null) return;
    if (heatRef.current === 'hot' || heatRef.current === 'critical') {
      setError(PHONE_HOT_MESSAGE);
      return;
    }
    setCapturingStills(true);
    setError(null);

    try {
      const thumbs = await runHeavyJob(
        'stills',
        () =>
          captureSetStillsInternal(
            selectedSetId,
            optsRef.current.hour,
            sky2k ? '2k' : '1k'
          ),
        { cooldownMs: STILLS_COOLDOWN_MS }
      );
      revokeAndSetStills(thumbs);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      diagLog('error', `Capture stills failed: ${msg}`);
      setError(msg);
    } finally {
      setCapturingStills(false);
    }
  };

  const handleCameraModeChange = (nextCam: CameraChoice) => {
    optsRef.current = { ...optsRef.current, cameraMode: nextCam };
    setCameraMode(nextCam);
    redrawIfPaused();
  };

  const handleSubtitlesToggle = (checked: boolean) => {
    optsRef.current = { ...optsRef.current, subtitlesOn: checked };
    setSubtitlesOn(checked);
    redrawIfPaused();
  };

  const handleBanglaToggle = (checked: boolean) => {
    optsRef.current = { ...optsRef.current, banglaSample: checked };
    setBanglaSample(checked);
    redrawIfPaused();
  };

  const handlePreviewScaleChange = (next: PreviewScaleId) => {
    if (next === previewScaleId) return;
    playerRef.current?.pause();
    setPlaying(false);
    setError(null);
    setDetResult(null);
    setLayerDeterminism(null);
    setShipSubDeterminism(null);
    previewScaleRef.current = next;
    setPreviewScaleId(next);
  };

  const handleSky2kChange = (checked: boolean) => {
    if (checked === sky2k) return;
    playerRef.current?.pause();
    setPlaying(false);
    setError(null);
    setDetResult(null);
    setLayerDeterminism(null);
    setShipSubDeterminism(null);
    sky2kRef.current = checked;
    setSky2k(checked);
  };

  const createCurrentConfiguredScene = useCallback(
    async (
      scale: number,
      extra?: { antialias?: boolean; shadow?: 0 | 1024 | 2048 | 4096; source?: string }
    ) => {
      const o = optsRef.current;
      const demoConfig = o.demoId ? buildDemoSceneActors(o.demoId) : null;
      return createSetScene({
        setId: o.setId,
        scale,
        antialias: extra?.antialias,
        shadow: extra?.shadow,
        frames: demoConfig?.frames,
        actors: demoConfig?.actors,
        words: demoConfig?.words,
        defaultCam: demoConfig?.defaultCam,
        onContextLost: () => handleContextLost(extra?.source ?? 'heavy-job'),
      });
    },
    [handleContextLost]
  );

  const handleRunDeterminism = useCallback(async () => {
    if (!webgl2Available || activeJobRef.current !== null) return;
    if (heatRef.current === 'hot' || heatRef.current === 'critical') {
      setError(PHONE_HOT_MESSAGE);
      return;
    }
    setRunningDeterminism(true);
    setError(null);

    try {
      await runHeavyJob('determinism', async () => {
        const prevSky = skyRes.v;
        skyRes.v = sky2kRef.current ? '2k' : '1k';
        const detScene = await createCurrentConfiguredScene(0.35, { source: 'determinism' });
        try {
          await detScene.load();
          const comp = createCompositor(detScene, 0.35);
          const result = await runDeterminismCheck({
            scene: detScene,
            comp,
            drawOpts: getDynamicDrawOpts,
            leakGuard: leakGuardRef.current,
            safetyGuard: safetyGuardRef.current,
            onCooling: (sec, h) => {
              setCoolingSec(sec);
              updateHeat(h);
            },
          });
          setDetResult(result);
          if (result.worstLeak) setLeakResult(result.worstLeak);
        } finally {
          detScene.dispose();
          skyRes.v = prevSky;
        }
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      diagLog('error', `Determinism check failed: ${msg}`);
      setError(msg);
    } finally {
      setRunningDeterminism(false);
    }
  }, [webgl2Available, runHeavyJob, getDynamicDrawOpts, createCurrentConfiguredScene, updateHeat]);

  const runPresetDeterminismSweep = useCallback(
    async (
      presets: readonly LayerDeterminismPreset[],
      onComplete: (rows: LayerPresetCheckResult[]) => void,
      setBusy: (busy: boolean) => void
    ) => {
      if (!webgl2Available || activeJobRef.current !== null) return;
      if (heatRef.current === 'hot' || heatRef.current === 'critical') {
        setError(PHONE_HOT_MESSAGE);
        return;
      }
      setBusy(true);
      setError(null);

      try {
        await runHeavyJob('determinism', async () => {
          const prevSky = skyRes.v;
          skyRes.v = sky2kRef.current ? '2k' : '1k';
          const detScene = await createCurrentConfiguredScene(0.35, { source: 'determinism-sweep' });
          try {
            await detScene.load();
            const comp = createCompositor(detScene, 0.35);
            const results: LayerPresetCheckResult[] = [];
            let worstLeak: LeakCheckResult | null = null;

            for (const preset of presets) {
              detScene.setLayers?.(preset.layers);
              const run = await runDeterminismCheck({
                scene: detScene,
                comp,
                drawOpts: getDynamicDrawOpts,
                leakGuard: leakGuardRef.current,
                safetyGuard: safetyGuardRef.current,
                onCooling: (sec, h) => {
                  setCoolingSec(sec);
                  updateHeat(h);
                },
              });

              if (
                run.worstLeak &&
                (!worstLeak ||
                  run.worstLeak.deltaGeometries + run.worstLeak.deltaTextures >
                    worstLeak.deltaGeometries + worstLeak.deltaTextures)
              ) {
                worstLeak = run.worstLeak;
              }

              const failedFrames = run.rows
                .filter((r) => r.stats.verdict !== 'DETERMINISTIC')
                .map((r) => r.frame);
              const worstBadPercent = run.rows.reduce(
                (m, r) => Math.max(m, r.stats.badPercent),
                0
              );
              const maxDiff = run.rows.reduce(
                (m, r) => Math.max(m, r.stats.maxDiff),
                0
              );

              results.push({
                id: preset.id,
                label: preset.label,
                verdict: run.overallVerdict,
                failedFrames,
                worstBadPercent,
                maxDiff,
              });
            }

            onComplete(results);
            if (worstLeak) setLeakResult(worstLeak);
          } finally {
            detScene.dispose();
            skyRes.v = prevSky;
          }
        });
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        diagLog('error', `Determinism sweep failed: ${msg}`);
        setError(msg);
      } finally {
        setBusy(false);
      }
    },
    [webgl2Available, runHeavyJob, getDynamicDrawOpts, createCurrentConfiguredScene, updateHeat]
  );

  const handleRunLayerDeterminism = useCallback(() => {
    void runPresetDeterminismSweep(
      LAYER_DETERMINISM_PRESETS,
      setLayerDeterminism,
      setRunningLayerDet
    );
  }, [runPresetDeterminismSweep]);

  const handleRunShipSubDeterminism = useCallback(() => {
    void runPresetDeterminismSweep(
      SHIP_SUBLAYER_DETERMINISM_PRESETS,
      setShipSubDeterminism,
      setRunningShipSubDet
    );
  }, [runPresetDeterminismSweep]);

  const handleRunPerfLab = async () => {
    if (!webgl2Available || activeJobRef.current !== null) return;
    if (heatRef.current === 'hot' || heatRef.current === 'critical') {
      setError(PHONE_HOT_MESSAGE);
      return;
    }
    const labConfigs = isTouchDevice ? PERF_LAB_CONFIGS_PHONE : PERF_LAB_CONFIGS;
    setRunningPerf(true);
    setPerfRows(null);
    setPerfProgress('Preparing Perf Lab…');

    try {
      await runHeavyJob('perf', async () => {
        const prevSkyRes = skyRes.v;
        const rows: PerfRow[] = [];
        const guard = safetyGuardRef.current;

        try {
          skyRes.v = sky2k ? '2k' : '1k';

          let activeKey = '';
          let labScene: ShortScene | null = null;
          let labComp: Compositor | null = null;

          const disposeLabScene = () => {
            if (labScene) {
              labScene.dispose();
              labScene = null;
            }
            labComp = null;
          };

          try {
            for (let i = 0; i < labConfigs.length; i++) {
              const cfg = labConfigs[i];
              setPerfProgress(
                `Running ${i + 1}/${labConfigs.length}: ${cfg.label}`
              );
              await yieldMs(0);

              const key = `${selectedSetId}|${activeDemoId ?? 'free'}|${cfg.scale}|${cfg.antialias ? 1 : 0}`;
              if (key !== activeKey || !labScene || !labComp) {
                disposeLabScene();
                labScene = await createCurrentConfiguredScene(cfg.scale, {
                  antialias: cfg.antialias,
                  shadow: cfg.shadow,
                  source: 'perf-lab',
                });
                await labScene.load();
                labScene.setTiming?.(true);
                labComp = createCompositor(labScene, cfg.scale);
                activeKey = key;
              } else {
                labScene.setQuality?.({ shadow: cfg.shadow });
              }

              labScene.setLayers?.(cfg.layers);

              const samples: PerfSample[] = [];
              for (const f of PERF_FRAMES) {
                const { ms } = labComp.draw(f, getDynamicDrawOpts(f));
                guard?.report(ms);
                samples.push({
                  totalMs: ms,
                  timings: labScene.lastTimings?.() ?? null,
                });
              }

              rows.push(aggregatePerfSamples(cfg.id, cfg.label, samples));
              setPerfRows([...rows]);

              if (guard) {
                await guard.burst({
                  onCoolingTick: (sec, h) => {
                    setCoolingSec(sec);
                    updateHeat(h);
                  },
                });
              }
            }
          } finally {
            disposeLabScene();
          }
        } finally {
          skyRes.v = prevSkyRes;
        }
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      diagLog('error', `Perf lab failed: ${msg}`);
      setError(msg);
    } finally {
      setPerfProgress(null);
      setRunningPerf(false);
    }
  };

  const handleEstimateExport = useCallback(async () => {
    if (!webgl2Available || activeJobRef.current !== null) return;
    const preset = EXPORT_RESOLUTIONS[exportResId];
    const currentStoryFrames = optsRef.current.demoId
      ? getDemo(optsRef.current.demoId).frames
      : 300;
    const hotNow = heatRef.current === 'hot' || heatRef.current === 'critical';
    const effectiveDurId: ExportDurationId = hotNow
      ? '2s'
      : exportDurationId === '2s'
        ? '2s'
        : currentStoryFrames !== 300
          ? 'full'
          : exportDurationId;
    const targetFrames = resolveExportFrames(effectiveDurId, currentStoryFrames);
    setEstimatingExport(true);
    setExportError(null);
    setExportNotice(null);
    setExportLock(true);

    try {
      await runHeavyJob('export', async () => {
        const prevSky = skyRes.v;
        let tempScene: ShortScene | null = null;
        try {
          skyRes.v = sky2k ? '2k' : '1k';
          tempScene = await createCurrentConfiguredScene(preset.scale, { source: 'export-estimate' });
          await tempScene.load();
          const comp = createCompositor(tempScene, preset.scale);

          const maxIdx = Math.max(0, tempScene.frames - 1);
          const sampleFrames = [100, 101, 102, 103, 104].map((f) => Math.min(maxIdx, f));
          const times: number[] = [];
          for (const f of sampleFrames) {
            const { ms } = comp.draw(f, getDynamicDrawOpts(f));
            times.push(ms);
          }
          const warm = times.slice(1);
          const msPerFrame = warm.reduce((a, b) => a + b, 0) / warm.length;
          const totalF = Math.min(tempScene.frames, targetFrames);
          const estSec = (msPerFrame * totalF) / 1000;
          const estMb = estimateFileSizeMb(totalF, tempScene.fps, preset.bitrate);

          setExportEstimate({
            resId: exportResId,
            durationId: effectiveDurId,
            estSec,
            estMb,
            msPerFrame,
          });
        } finally {
          if (tempScene) tempScene.dispose();
          skyRes.v = prevSky;
        }
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      diagLog('error', `Export estimate failed: ${msg}`);
      setExportError(msg);
    } finally {
      setEstimatingExport(false);
      setExportLock(false);
    }
  }, [exportResId, exportDurationId, sky2k, webgl2Available, runHeavyJob, getDynamicDrawOpts, createCurrentConfiguredScene]);

  const runExportJob = useCallback(
    async (overrides?: {
      resumeJobId?: string;
      setId?: string;
      demoId?: string | null;
      hour?: SetHour;
      resId?: ExportResolutionId;
      durationId?: ExportDurationId;
      gentle?: boolean;
      useSky2k?: boolean;
    }) => {
      if (!webgl2Available || activeJobRef.current !== null) return;
      const hotNow = heatRef.current === 'hot' || heatRef.current === 'critical';
      const targetResId = overrides?.resId ?? exportResId;
      const targetDurId: ExportDurationId = hotNow ? '2s' : (overrides?.durationId ?? exportDurationId);
      const targetGentle = hotNow ? true : (overrides?.gentle ?? exportGentle);
      const targetSky2k = overrides?.useSky2k ?? sky2k;
      const targetSetId = overrides?.setId ?? optsRef.current.setId;
      const targetDemoId =
        overrides && 'demoId' in overrides ? (overrides.demoId ?? null) : optsRef.current.demoId;
      const targetHour = overrides?.hour ?? optsRef.current.hour;

      const preset = EXPORT_RESOLUTIONS[targetResId];
      const targetDemo = targetDemoId ? getDemo(targetDemoId) : null;
      const targetFrames = resolveExportFrames(targetDurId, targetDemo?.frames ?? 300);

      setExportError(null);
      setExportNotice(null);
      setVideoDecodeError(null);
      setExportProgress(null);
      setExportLock(true);

      const controller = new AbortController();
      exportAbortRef.current = controller;

      try {
        await runHeavyJob('export', async () => {
          const prevSky = skyRes.v;
          try {
            skyRes.v = targetSky2k ? '2k' : '1k';
            const demoConfig = targetDemoId ? buildDemoSceneActors(targetDemoId) : null;
            let activeExportJobId = overrides?.resumeJobId ?? '';
            let latestSeg = 0;
            let totalSegs = Math.ceil(targetFrames / 60);

            const drawOptsForExport = (F: number) => {
              const demo = targetDemoId ? getDemo(targetDemoId) : null;
              return {
                hour: targetHour,
                cam: demo
                  ? (evalTrack(demo.track, F) as CamFrame)
                  : targetSetId === 'pirate-deck' && optsRef.current.cameraMode === 'demo'
                    ? (evalTrack(pirateDemoTrack, F) as CamFrame)
                    : undefined,
                subtitles: optsRef.current.subtitlesOn,
                words: optsRef.current.banglaSample ? BANGLA_WORDS : demo?.words,
              };
            };

            const result = await exportMp4({
              createScene: (sc) =>
                createSetScene({
                  setId: targetSetId,
                  scale: sc,
                  frames: demoConfig?.frames,
                  actors: demoConfig?.actors,
                  words: demoConfig?.words,
                  defaultCam: demoConfig?.defaultCam,
                  onContextLost: () => handleContextLost('export'),
                }),
              scale: preset.scale,
              frames: targetFrames,
              bitrate: preset.bitrate,
              gentle: targetGentle,
              segmentFrames: 60,
              guard: safetyGuardRef.current ?? undefined,
              resumeJobId: overrides?.resumeJobId,
              jobMeta: {
                setId: targetSetId,
                demoId: targetDemoId,
                hour: targetHour,
                resId: targetResId,
                durationPreset: targetDurId,
                sky2k: targetSky2k,
              },
              drawOpts: drawOptsForExport,
              onJobCreated: (jid, segCount) => {
                activeExportJobId = jid;
                totalSegs = segCount;
              },
              onSegment: (segIdx, segTotal, jid) => {
                latestSeg = segIdx;
                totalSegs = segTotal;
                activeExportJobId = jid;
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
              onBudgetExceeded: (msg) => {
                setError(msg);
              },
              onNotice: (msg) => setExportNotice(msg),
              onProgress: (p) => {
                setExportProgress(p);
                if (p.frame % 10 === 0 || p.frame === p.total) {
                  writeJobHeartbeat({
                    id: activeExportJobId || `export-${Date.now()}`,
                    exportJobId: activeExportJobId || undefined,
                    kind: 'export',
                    ts: Date.now(),
                    setId: targetSetId,
                    demoId: targetDemoId,
                    hour: targetHour,
                    resId: targetResId,
                    durationPreset: targetDurId,
                    gentle: targetGentle,
                    sky2k: targetSky2k,
                    frame: p.frame,
                    totalFrames: p.total,
                    segmentIndex: p.segmentIndex ?? latestSeg,
                    totalSegments: p.totalSegments ?? totalSegs,
                  });
                }
              },
              signal: controller.signal,
            });

            if (result.notice) setExportNotice(result.notice);

            const nextUrl = URL.createObjectURL(result.blob);
            const tag = targetDemoId ?? targetSetId;
            setExportResult({
              url: nextUrl,
              sizeMb: result.blob.size / (1024 * 1024),
              codec: result.codec,
              label: preset.label,
              elapsedSec: result.elapsedMs / 1000,
              filename: `jexra-${tag}-${targetHour}-${preset.id}.mp4`,
              resumed: result.resumed,
            });
          } finally {
            skyRes.v = prevSky;
          }
        });
      } catch (err) {
        const e = err as { name?: string; message?: string };
        if (e?.name === 'AbortError') {
          setExportError('Export cancelled.');
        } else {
          setExportError(e?.message || String(err));
        }
      } finally {
        hotPauseResolverRef.current = null;
        setHotPaused(false);
        exportAbortRef.current = null;
        setExportLock(false);
      }
    },
    [exportResId, exportDurationId, exportGentle, sky2k, webgl2Available, runHeavyJob, handleContextLost, updateHeat]
  );

  const handleStartExport = useCallback(() => {
    void runExportJob();
  }, [runExportJob]);

  const handleResumeInterruptedExport = useCallback(
    (job: ActiveJobRecord) => {
      const resId = (job.resId as ExportResolutionId | undefined) ?? '360p';
      const durationId = job.durationPreset ?? '2s';
      const gentle = job.gentle ?? true;
      const useSky2k = job.sky2k ?? false;

      setInterruptedJob(null);
      optsRef.current = {
        ...optsRef.current,
        setId: job.setId,
        demoId: job.demoId ?? null,
        hour: job.hour,
      };
      setSelectedSetId(job.setId);
      setActiveDemoId(job.demoId ?? null);
      setHour(job.hour);
      setExportResId(resId);
      setExportDurationId(durationId);
      setExportGentle(gentle);
      setSky2k(useSky2k);

      void runExportJob({
        resumeJobId: job.exportJobId ?? job.id,
        setId: job.setId,
        demoId: job.demoId ?? null,
        hour: job.hour,
        resId,
        durationId,
        gentle,
        useSky2k,
      });
    },
    [runExportJob]
  );

  const handleCancelExport = useCallback(() => {
    if (hotPauseResolverRef.current) {
      hotPauseResolverRef.current('cancel');
      hotPauseResolverRef.current = null;
      setHotPaused(false);
    }
    exportAbortRef.current?.abort();
  }, []);

  const handleResumeHotPause = useCallback(() => {
    if (hotPauseResolverRef.current) {
      hotPauseResolverRef.current('resume');
      hotPauseResolverRef.current = null;
    }
    setHotPaused(false);
  }, []);

  const perfTableText = useMemo(
    () => (perfRows && perfRows.length > 0 ? formatPerfTable(perfRows) : ''),
    [perfRows]
  );

  const handleCopyPerfTable = async () => {
    if (!perfTableText) return;
    try {
      await navigator.clipboard.writeText(perfTableText);
      setCopiedPerf(true);
      window.setTimeout(() => setCopiedPerf(false), 1800);
    } catch {
      // ignore clipboard errors
    }
  };

  const anyBusy =
    loading ||
    activeJob !== null ||
    capturingStills ||
    runningDeterminism ||
    runningLayerDet ||
    runningShipSubDet ||
    runningPerf ||
    exportLock;

  const isPhoneHot = heat === 'hot' || heat === 'critical';
  const hotReason = isPhoneHot ? PHONE_HOT_MESSAGE : null;
  const perfConfigCount = isTouchDevice
    ? PERF_LAB_CONFIGS_PHONE.length
    : PERF_LAB_CONFIGS.length;

  const showSlowPreviewBanner =
    engineRunning &&
    !loading &&
    previewScaleId !== '360p' &&
    status.avgMs !== null &&
    status.avgMs > 150;

  return (
    <div className="mx-auto w-full max-w-md px-4 py-6 space-y-4">
      <header className="space-y-1">
        <div className="flex items-center justify-between gap-2">
          <h1 className="text-xl font-display font-bold text-[var(--jx-text)]">
            Story Engine Test
          </h1>
          <Link
            href="/studio-test/script"
            className="rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] px-3 py-1.5 text-xs font-semibold text-[var(--jx-text)] hover:opacity-90 shrink-0"
          >
            Script lab →
          </Link>
        </div>
        <p className="text-xs text-[var(--jx-text-2)]">
          ডেভেলপার টেস্ট পেজ — ফোন-সেফ ইঞ্জিন কন্ট্রোল
        </p>
      </header>

      {scriptLoadError && (
        <div
          role="alert"
          className="rounded-xl border border-amber-500/40 bg-amber-500/10 px-4 py-3 text-xs text-amber-800 dark:text-amber-300 flex items-start justify-between gap-2"
        >
          <div className="flex items-start gap-2">
            <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
            <span className="break-words">{scriptLoadError}</span>
          </div>
          <button
            type="button"
            onClick={() => setScriptLoadError(null)}
            className="text-[11px] font-semibold underline shrink-0"
          >
            Dismiss
          </button>
        </div>
      )}

      {interruptedJob && (
        <CrashRecoveryBanner
          job={interruptedJob}
          onResume={() => handleResumeInterruptedExport(interruptedJob)}
          onDismiss={() => {
            setInterruptedJob(null);
            clearJobHeartbeat();
          }}
        />
      )}

      <HeatBanner
        heat={heat}
        coolingSec={coolingSec}
        hotPaused={hotPaused}
        onResumeHot={handleResumeHotPause}
        onCancelHot={handleCancelExport}
      />

      {showSlowPreviewBanner && status.avgMs !== null && (
        <SlowPreviewBanner
          avgMs={status.avgMs}
          onSwitch360={() => handlePreviewScaleChange('360p')}
        />
      )}

      <StudioSelectors
        demos={demos}
        activeDemoId={activeDemoId}
        selectedSetId={selectedSetId}
        disabled={activeJob !== null}
        onDemoSelect={handleDemoSelect}
        onSetChange={handleSetChange}
      />

      {error && (
        <div
          role="alert"
          className="rounded-xl border border-red-500/40 bg-red-500/10 px-4 py-3 text-sm text-red-600 dark:text-red-400 flex items-start gap-2.5"
        >
          <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
          <div className="break-words">{error}</div>
        </div>
      )}

      {/* Preview canvas or Idle gate */}
      <div className="mx-auto w-full max-w-[360px]">
        <div className="relative w-full aspect-[9/16] overflow-hidden rounded-2xl border border-[var(--jx-border)] bg-[var(--jx-surface)]">
          <div ref={mountRef} className="w-full h-full" />

          {!engineRunning && activeJob === null && (
            <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 p-6 text-center bg-[var(--jx-surface)]">
              <div className="w-11 h-11 rounded-2xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] flex items-center justify-center">
                <Power className="w-5 h-5 text-[var(--jx-text-2)]" />
              </div>
              <div className="space-y-1">
                <div className="text-sm font-semibold text-[var(--jx-text)]">
                  Engine is off — nothing heavy is running
                </div>
                <div className="text-xs text-[var(--jx-text-2)]">
                  {engineStopNotice ??
                    'Pick a set, demo, or option below, then start preview when ready.'}
                </div>
              </div>
              <button
                type="button"
                disabled={!webgl2Available}
                onClick={handleStartEngine}
                className="min-h-[42px] rounded-xl jexra-gradient px-5 py-2.5 text-sm font-semibold inline-flex items-center gap-2 disabled:opacity-50"
              >
                <Play className="w-4 h-4" />
                <span>Start engine</span>
              </button>
            </div>
          )}

          {(loading || activeJob !== null) && !error && (
            <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 bg-black/45 text-white text-xs font-medium px-4 text-center">
              <Loader2 className="w-5 h-5 animate-spin" />
              <span>
                {activeJob === 'stills'
                  ? 'Capturing set stills (0.35)…'
                  : activeJob === 'export'
                    ? estimatingExport
                      ? 'Estimating export…'
                      : 'Exporting MP4 (preview stopped to save RAM)…'
                    : activeJob === 'perf'
                      ? perfProgress ?? 'Running Perf Lab…'
                      : activeJob === 'determinism'
                        ? 'Running Determinism check…'
                        : `Loading ${activeDemo ? activeDemo.title : selectedSet.name}…`}
              </span>
            </div>
          )}
        </div>
      </div>

      <SetStillsPanel
        setName={selectedSet.name}
        stillCams={selectedSet.stillCams}
        stills={setStills}
        capturing={capturingStills}
        disabled={anyBusy || isPhoneHot || !webgl2Available}
        hotReason={hotReason}
        onCapture={handleCaptureStills}
      />

      <TransportPanel
        engineRunning={engineRunning}
        playing={playing}
        loop={loop}
        frame={frame}
        totalFrames={storyFrames}
        disabled={anyBusy || Boolean(error)}
        resetDisabled={activeJob !== null}
        autoPauseNotice={autoPauseNotice}
        onTogglePlay={handleTogglePlay}
        onLoopToggle={handleLoopToggle}
        onSeek={handleSeek}
        onStopEngine={handleStopEngine}
        onResetEngine={handleResetEngine}
      />

      <OptionsPanel
        availableHours={selectedSet.hours}
        hour={hour}
        showCameraMode={!activeDemo}
        cameraMode={cameraMode}
        canPresetDemoCam={selectedSetId === 'pirate-deck'}
        subtitlesOn={subtitlesOn}
        banglaSample={banglaSample}
        previewScaleId={previewScaleId}
        sky2k={sky2k}
        disabled={activeJob !== null}
        onHourChange={handleHourChange}
        onCameraModeChange={handleCameraModeChange}
        onSubtitlesToggle={handleSubtitlesToggle}
        onBanglaToggle={handleBanglaToggle}
        onPreviewScaleChange={handlePreviewScaleChange}
        onSky2kChange={handleSky2kChange}
      />

      <StudioExportPanel
        resId={exportResId}
        durationId={exportDurationId}
        storyFrames={storyFrames}
        hasGeneratedStory={Boolean(activeDemo?.generated)}
        gentle={exportGentle}
        anyBusy={anyBusy}
        isPhoneHot={isPhoneHot}
        hotReason={hotReason}
        webgl2Available={webgl2Available}
        webcodecsSupported={webcodecsSupported}
        exportLock={exportLock}
        estimatingExport={estimatingExport}
        exportEstimate={exportEstimate}
        exportProgress={exportProgress}
        coolingSec={coolingSec}
        exportNotice={exportNotice}
        exportError={exportError}
        exportResult={exportResult}
        videoDecodeError={videoDecodeError}
        onResChange={setExportResId}
        onDurationChange={setExportDurationId}
        onGentleChange={setExportGentle}
        onEstimate={handleEstimateExport}
        onStartExport={handleStartExport}
        onCancelExport={handleCancelExport}
        onVideoDecodeError={setVideoDecodeError}
      />

      <CameraCheckPanel
        title={
          activeDemo
            ? activeDemo.title
            : selectedSetId === 'pirate-deck' && cameraMode === 'demo'
              ? 'Preset demo'
              : `${selectedSet.name} default`
        }
        pass={cameraCheck.pass}
        lines={cameraCheck.lines}
      />

      <StudioDeterminismPanel
        anyBusy={anyBusy}
        hotDisabled={isPhoneHot}
        hotReason={hotReason}
        webgl2Available={webgl2Available}
        runningDeterminism={runningDeterminism}
        runningLayerDet={runningLayerDet}
        runningShipSubDet={runningShipSubDet}
        canShipSubLayers={selectedSetId === 'pirate-deck'}
        detResult={detResult}
        layerDeterminism={layerDeterminism}
        shipSubDeterminism={shipSubDeterminism}
        onRunDeterminism={handleRunDeterminism}
        onRunLayerDeterminism={handleRunLayerDeterminism}
        onRunShipSubDeterminism={handleRunShipSubDeterminism}
      />

      {/* Perf lab */}
      <section className="rounded-2xl bg-[var(--jx-surface)] border border-[var(--jx-border)] p-4 space-y-3">
        <div className="flex items-center justify-between gap-2">
          <button
            type="button"
            disabled={anyBusy || isPhoneHot || !webgl2Available}
            onClick={handleRunPerfLab}
            className="flex-1 min-h-[40px] rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] px-3 py-2 text-xs font-semibold text-[var(--jx-text)] inline-flex items-center justify-center gap-2 hover:opacity-90 disabled:opacity-50"
          >
            {runningPerf ? (
              <Loader2 className="w-4 h-4 animate-spin" />
            ) : (
              <Activity className="w-4 h-4" />
            )}
            <span>
              {runningPerf ? 'Profiling…' : `Perf lab (${perfConfigCount} configs)`}
            </span>
          </button>

          {perfTableText && (
            <button
              type="button"
              onClick={handleCopyPerfTable}
              className="min-h-[40px] rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] px-3 py-2 text-xs font-semibold text-[var(--jx-text)] inline-flex items-center justify-center gap-1.5"
            >
              {copiedPerf ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
              <span>{copiedPerf ? 'Copied' : 'Copy as text'}</span>
            </button>
          )}
        </div>

        {isPhoneHot && hotReason && (
          <div className="text-[11px] font-medium text-amber-700 dark:text-amber-300">
            {hotReason}
          </div>
        )}

        {perfProgress && (
          <div className="text-[11px] font-mono text-[var(--jx-text-2)]">
            {perfProgress}
          </div>
        )}

        {perfTableText && (
          <pre className="rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] p-3 font-mono text-[10px] leading-relaxed text-[var(--jx-text)] overflow-x-auto whitespace-pre">
            {perfTableText}
          </pre>
        )}
      </section>

      <StatusPanel
        webgl2Available={webgl2Available}
        webcodecsSupported={webcodecsSupported}
        engineRunning={engineRunning}
        sky2k={sky2k}
        heat={heat}
        status={status}
        leakResult={leakResult}
        leakNote={explainLeakWarning(leakResult, selectedSetId)}
      />

      <StudioDiagnosticsPanel
        textures={status.textures}
        geometries={status.geometries}
        heapMb={status.heapMb}
      />
    </div>
  );
}
