'use client';

import '@fontsource/montserrat/800.css';
import '@fontsource/noto-sans-bengali/800.css';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  Camera,
  Check,
  CheckCircle2,
  Clapperboard,
  Copy,
  Download,
  Film,
  FlaskConical,
  Image as ImageIcon,
  Layers,
  Loader2,
  MapPin,
  Moon,
  Pause,
  Play,
  Repeat,
  Sun,
  Sunrise,
  X,
} from 'lucide-react';
import { skyRes } from '@/lib/shortkit/examples/pirate_ship/world';
import {
  createSetScene,
  type SetSceneActor,
} from '@/lib/shortkit/engine/scenes/setScene';
import { SET_LIST, getSet } from '@/lib/shortkit/engine/sets/registry';
import type { SetHour } from '@/lib/shortkit/engine/sets/types';
import { DEMO_LIST, getDemo } from '@/lib/shortkit/engine/demos';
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
  LAYER_DETERMINISM_PRESETS,
  aggregatePerfSamples,
  formatPerfTable,
  type PerfRow,
  type PerfSample,
} from '@/lib/shortkit/engine/perf';
import {
  EXPORT_RESOLUTIONS,
  estimateFileSizeMb,
  type ExportResolutionId,
} from '@/lib/shortkit/engine/export/mp4Helpers';
import {
  exportMp4,
  isWebCodecsMp4Supported,
  type ExportProgress,
} from '@/lib/shortkit/engine/export/mp4';
import type { CamFrame, ShortScene, WordCue } from '@/lib/shortkit/engine/types';

type CameraChoice = 'original' | 'demo';

interface DeterminismRow {
  frame: number;
  h1: string;
  h2: string;
  same: boolean;
}

interface LayerDeterminismResult {
  id: string;
  label: string;
  pass: boolean;
  failedFrames: number[];
}

interface SetStillThumb {
  id: string;
  label: string;
  dataUrl: string;
}

interface StatusInfo {
  skyOk: boolean | null;
  skyResolution: '1k' | '2k';
  fps: number;
  avgMs: number | null;
  dropped: number;
  geometries: number;
  textures: number;
  calls: number;
  triangles: number;
  buildMs: number | null;
  heapMb: number | null;
}

const BANGLA_WORDS: WordCue[] = [
  { t: 'আমি', f0: 92, f1: 110 },
  { t: 'একটা', f0: 110, f1: 130 },
  { t: 'গল্প', f0: 130, f1: 150 },
  { t: 'বলছি', f0: 150, f1: 175 },
];

const DETERMINISM_FRAMES = [0, 60, 120, 180, 240, 299];

function probeWebGL2(): boolean {
  if (typeof document === 'undefined') return false;
  try {
    const probe = document.createElement('canvas');
    const gl = probe.getContext('webgl2');
    if (!gl) return false;
    gl.getExtension('WEBGL_lose_context')?.loseContext();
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

function formatFrameTime(frame: number, fps = 30): string {
  const totalSeconds = Math.max(0, frame) / fps;
  const mins = Math.floor(totalSeconds / 60);
  const secs = (totalSeconds % 60).toFixed(1).padStart(4, '0');
  return `${mins}:${secs}`;
}

function fnv1aCanvasHash(canvas: HTMLCanvasElement): string {
  const ctx = canvas.getContext('2d');
  if (!ctx) return '00000000';
  const { data } = ctx.getImageData(0, 0, canvas.width, canvas.height);
  let hash = 0x811c9dc5;
  for (let i = 0; i < data.length; i += 11) {
    hash ^= data[i];
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, '0');
}

const yieldFrame = () =>
  new Promise<void>((resolve) => {
    window.setTimeout(resolve, 0);
  });

function hourIcon(h: SetHour) {
  if (h === 'night') return <Moon className="w-4 h-4" />;
  if (h === 'dawn') return <Sunrise className="w-4 h-4" />;
  return <Sun className="w-4 h-4" />;
}

function hourLabel(h: SetHour): string {
  if (h === 'night') return 'Night';
  if (h === 'dawn') return 'Dawn';
  return 'Afternoon';
}

function buildDemoSceneActors(demoId: string): {
  actors: SetSceneActor[];
  words: WordCue[];
  defaultCam: (F: number) => CamFrame;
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
  };
}

export function StudioTest() {
  const mountRef = useRef<HTMLDivElement | null>(null);
  const sceneRef = useRef<ShortScene | null>(null);
  const compRef = useRef<Compositor | null>(null);
  const playerRef = useRef<Player | null>(null);
  const initQueueRef = useRef<Promise<void>>(Promise.resolve());
  const leakGuardRef = useRef(createLeakGuard());
  const exportAbortRef = useRef<AbortController | null>(null);

  const [webgl2Available] = useState<boolean>(() => probeWebGL2());
  const [webcodecsSupported] = useState<boolean>(() =>
    typeof window === 'undefined' ? true : isWebCodecsMp4Supported()
  );

  const [activeDemoId, setActiveDemoId] = useState<string | null>(null);
  const [selectedSetId, setSelectedSetId] = useState<string>('pirate-deck');
  const selectedSet = useMemo(() => getSet(selectedSetId), [selectedSetId]);
  const activeDemo = useMemo(
    () => (activeDemoId ? getDemo(activeDemoId) : null),
    [activeDemoId]
  );

  const [frame, setFrame] = useState<number>(120);
  const [playing, setPlaying] = useState<boolean>(false);
  const [loop, setLoop] = useState<boolean>(true);
  const [hour, setHour] = useState<SetHour>('afternoon');
  const [cameraMode, setCameraMode] = useState<CameraChoice>('original');
  const [subtitlesOn, setSubtitlesOn] = useState<boolean>(true);
  const [banglaSample, setBanglaSample] = useState<boolean>(false);
  const [heavyScale, setHeavyScale] = useState<boolean>(false);
  const [sky2k, setSky2k] = useState<boolean>(false);

  const [loading, setLoading] = useState<boolean>(() => webgl2Available);
  const [error, setError] = useState<string | null>(() =>
    webgl2Available ? null : 'WebGL2 is unavailable in this browser/device.'
  );
  const [setStills, setSetStills] = useState<SetStillThumb[]>([]);
  const [capturingStills, setCapturingStills] = useState<boolean>(false);

  const [determinismRows, setDeterminismRows] = useState<DeterminismRow[] | null>(null);
  const [runningDeterminism, setRunningDeterminism] = useState<boolean>(false);
  const [layerDeterminism, setLayerDeterminism] = useState<
    LayerDeterminismResult[] | null
  >(null);
  const [runningLayerDet, setRunningLayerDet] = useState<boolean>(false);
  const [leakResult, setLeakResult] = useState<LeakCheckResult | null>(null);

  const [perfRows, setPerfRows] = useState<PerfRow[] | null>(null);
  const [perfProgress, setPerfProgress] = useState<string | null>(null);
  const [runningPerf, setRunningPerf] = useState<boolean>(false);
  const [copiedPerf, setCopiedPerf] = useState<boolean>(false);

  const [exportResId, setExportResId] = useState<ExportResolutionId>('540p');
  const [exportLock, setExportLock] = useState<boolean>(false);
  const [estimatingExport, setEstimatingExport] = useState<boolean>(false);
  const [exportEstimate, setExportEstimate] = useState<{
    resId: ExportResolutionId;
    estSec: number;
    estMb: number;
    msPerFrame: number;
  } | null>(null);
  const [exportProgress, setExportProgress] = useState<ExportProgress | null>(null);
  const [exportError, setExportError] = useState<string | null>(null);
  const [exportResult, setExportResult] = useState<{
    url: string;
    sizeMb: number;
    codec: string;
    label: string;
    elapsedSec: number;
    filename: string;
  } | null>(null);
  const [videoDecodeError, setVideoDecodeError] = useState<string | null>(null);

  const [status, setStatus] = useState<StatusInfo>({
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
  });

  const frameRef = useRef(frame);
  const loopRef = useRef(loop);
  const optsRef = useRef({
    setId: selectedSetId,
    demoId: activeDemoId,
    hour,
    cameraMode,
    subtitlesOn,
    banglaSample,
  });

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

  const captureSetStillsInternal = useCallback(
    async (setId: string, captureHour: SetHour, targetSky: '1k' | '2k') => {
      const def = getSet(setId);
      skyRes.v = targetSky;
      const stillScene = await createSetScene({
        setId,
        scale: 0.35,
        shadow: 1024,
        includeDefaultActors: false,
      });
      try {
        await stillScene.load();
        const thumbs: SetStillThumb[] = [];
        for (const angle of def.stillCams) {
          stillScene.renderFrame(120, { hour: captureHour, cam: angle.cam });
          thumbs.push({
            id: angle.id,
            label: angle.label,
            dataUrl: stillScene.canvas.toDataURL('image/jpeg', 0.86),
          });
        }
        return thumbs;
      } finally {
        stillScene.dispose();
      }
    },
    []
  );

  useEffect(() => {
    if (!webgl2Available || exportLock) return;
    const container = mountRef.current;
    if (!container) return;

    let cancelled = false;
    let activeScene: ShortScene | null = null;
    let activePlayer: Player | null = null;
    let unsubTick: (() => void) | null = null;

    const scale = heavyScale ? 1 : 0.5;
    const targetSky: '1k' | '2k' = sky2k ? '2k' : '1k';
    const currentSetId = selectedSetId;
    const currentDemoId = activeDemoId;
    const currentHour = optsRef.current.hour;

    const runSetup = async () => {
      if (cancelled) return;

      skyRes.v = targetSky;

      setCapturingStills(true);
      try {
        const thumbs = await captureSetStillsInternal(
          currentSetId,
          currentHour,
          targetSky
        );
        if (!cancelled) {
          setSetStills(thumbs);
        }
      } catch (err) {
        console.error('[shortkit] stills capture error', err);
      } finally {
        if (!cancelled) setCapturingStills(false);
      }

      if (cancelled) return;

      const demoConfig = currentDemoId
        ? buildDemoSceneActors(currentDemoId)
        : null;

      const scene = await createSetScene({
        setId: currentSetId,
        scale,
        actors: demoConfig?.actors,
        words: demoConfig?.words,
        defaultCam: demoConfig?.defaultCam,
      });
      if (cancelled) {
        scene.dispose();
        return;
      }
      activeScene = scene;

      const [{ skyOk }] = await Promise.all([
        scene.load(),
        Promise.all([
          document.fonts.load('800 78px Montserrat'),
          document.fonts.load('800 78px "Noto Sans Bengali"', 'আমি'),
        ]).catch(() => undefined),
      ]);

      if (cancelled) {
        scene.dispose();
        activeScene = null;
        return;
      }

      const comp = createCompositor(scene, scale);
      comp.canvas.className = 'block w-full h-full';
      container.replaceChildren(comp.canvas);

      const player = createPlayer(comp, scene, () => {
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
      });
      player.loop = loopRef.current;
      activePlayer = player;

      unsubTick = player.onTick((tick) => {
        if (cancelled) return;
        frameRef.current = tick.frame;
        setFrame(tick.frame);
        setPlaying(tick.playing);
        const mem = scene.stats();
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
      });

      sceneRef.current = scene;
      compRef.current = comp;
      playerRef.current = player;

      player.seek(frameRef.current);
      setError(null);
      setLoading(false);
    };

    initQueueRef.current = initQueueRef.current
      .catch(() => undefined)
      .then(runSetup)
      .catch((err) => {
        if (cancelled) return;
        setLoading(false);
        setError(err instanceof Error ? err.message : String(err));
      });

    return () => {
      cancelled = true;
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
  }, [
    selectedSetId,
    activeDemoId,
    heavyScale,
    sky2k,
    webgl2Available,
    exportLock,
    captureSetStillsInternal,
  ]);

  useEffect(() => {
    const url = exportResult?.url;
    return () => {
      if (url) URL.revokeObjectURL(url);
    };
  }, [exportResult?.url]);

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
    setLoading(true);
    setError(null);
    setSetStills([]);
    setDeterminismRows(null);
    setLayerDeterminism(null);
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
    setLoading(true);
    setError(null);
    setDeterminismRows(null);
    setLayerDeterminism(null);
    setExportEstimate(null);

    if (nextDemoId === null) {
      optsRef.current = { ...optsRef.current, demoId: null };
      setActiveDemoId(null);
      return;
    }

    const demo = getDemo(nextDemoId);
    if (demo.setId !== selectedSetId) {
      setSetStills([]);
    }
    frameRef.current = 0;
    setFrame(0);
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

  const handleRefreshStills = async () => {
    if (!webgl2Available || exportLock) return;
    playerRef.current?.pause();
    setPlaying(false);
    setCapturingStills(true);
    setExportLock(true);

    await initQueueRef.current.catch(() => undefined);
    await yieldFrame();

    try {
      const thumbs = await captureSetStillsInternal(
        selectedSetId,
        optsRef.current.hour,
        sky2k ? '2k' : '1k'
      );
      setSetStills(thumbs);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setCapturingStills(false);
      setExportLock(false);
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

  const handleHeavyScaleChange = (checked: boolean) => {
    if (webgl2Available) {
      playerRef.current?.pause();
      setPlaying(false);
      setLoading(true);
      setError(null);
      setDeterminismRows(null);
      setLayerDeterminism(null);
    }
    setHeavyScale(checked);
  };

  const handleSky2kChange = (checked: boolean) => {
    if (webgl2Available) {
      playerRef.current?.pause();
      setPlaying(false);
      setLoading(true);
      setError(null);
      setDeterminismRows(null);
      setLayerDeterminism(null);
    }
    setSky2k(checked);
  };

  const testSixFrames = useCallback(
    (
      scene: ShortScene,
      comp: Compositor
    ): { rows: DeterminismRow[]; worstLeak: LeakCheckResult | null } => {
      const rows: DeterminismRow[] = [];
      let worstLeak: LeakCheckResult | null = null;
      const lg = leakGuardRef.current;

      for (const f of DETERMINISM_FRAMES) {
        comp.draw(f, getDynamicDrawOpts(f));
        const h1 = fnv1aCanvasHash(comp.canvas);
        const before = scene.stats();

        const fOther1 = (f + 37) % 300;
        comp.draw(fOther1, getDynamicDrawOpts(fOther1));

        const fOther2 = (f - 5 + 300) % 300;
        comp.draw(fOther2, getDynamicDrawOpts(fOther2));

        comp.draw(f, getDynamicDrawOpts(f));
        const h2 = fnv1aCanvasHash(comp.canvas);
        const after = scene.stats();

        const chk = lg.check(before, after, `f${f}`);
        if (
          !worstLeak ||
          chk.status === 'WARNING' ||
          chk.deltaGeometries + chk.deltaTextures >
            worstLeak.deltaGeometries + worstLeak.deltaTextures
        ) {
          worstLeak = chk;
        }

        rows.push({ frame: f, h1, h2, same: h1 === h2 });
      }

      return { rows, worstLeak };
    },
    [getDynamicDrawOpts]
  );

  const handleRunDeterminism = () => {
    const scene = sceneRef.current;
    const comp = compRef.current;
    const player = playerRef.current;
    if (!scene || !comp || !player) return;

    player.pause();
    setPlaying(false);
    setRunningDeterminism(true);

    try {
      const savedFrame = frameRef.current;
      scene.setLayers?.({
        sky: true,
        sea: true,
        ship: true,
        chars: true,
        ink: true,
      });
      const { rows, worstLeak } = testSixFrames(scene, comp);
      setDeterminismRows(rows);
      if (worstLeak) setLeakResult(worstLeak);
      player.seek(savedFrame);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setRunningDeterminism(false);
    }
  };

  const handleRunLayerDeterminism = async () => {
    const scene = sceneRef.current;
    const comp = compRef.current;
    const player = playerRef.current;
    if (!scene || !comp || !player) return;

    player.pause();
    setPlaying(false);
    setRunningLayerDet(true);

    try {
      const savedFrame = frameRef.current;
      const results: LayerDeterminismResult[] = [];
      let worstLeak: LeakCheckResult | null = null;

      for (const preset of LAYER_DETERMINISM_PRESETS) {
        scene.setLayers?.(preset.layers);
        const { rows, worstLeak: layerLeak } = testSixFrames(scene, comp);
        if (
          layerLeak &&
          (!worstLeak ||
            layerLeak.status === 'WARNING' ||
            layerLeak.deltaGeometries + layerLeak.deltaTextures >
              worstLeak.deltaGeometries + worstLeak.deltaTextures)
        ) {
          worstLeak = layerLeak;
        }
        const failedFrames = rows.filter((r) => !r.same).map((r) => r.frame);
        results.push({
          id: preset.id,
          label: preset.label,
          pass: failedFrames.length === 0,
          failedFrames,
        });
        await yieldFrame();
      }

      scene.setLayers?.({
        sky: true,
        sea: true,
        ship: true,
        chars: true,
        ink: true,
      });
      setLayerDeterminism(results);
      if (worstLeak) setLeakResult(worstLeak);
      player.seek(savedFrame);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setRunningLayerDet(false);
    }
  };

  const createCurrentConfiguredScene = async (
    scale: number,
    extra?: { antialias?: boolean; shadow?: 0 | 1024 | 2048 | 4096 }
  ) => {
    const o = optsRef.current;
    const demoConfig = o.demoId ? buildDemoSceneActors(o.demoId) : null;
    return createSetScene({
      setId: o.setId,
      scale,
      antialias: extra?.antialias,
      shadow: extra?.shadow,
      actors: demoConfig?.actors,
      words: demoConfig?.words,
      defaultCam: demoConfig?.defaultCam,
    });
  };

  const handleRunPerfLab = async () => {
    const player = playerRef.current;
    if (player) {
      player.pause();
      setPlaying(false);
    }
    setRunningPerf(true);
    setPerfRows(null);
    setPerfProgress('Preparing Perf Lab…');

    const prevSkyRes = skyRes.v;
    const rows: PerfRow[] = [];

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
        for (let i = 0; i < PERF_LAB_CONFIGS.length; i++) {
          const cfg = PERF_LAB_CONFIGS[i];
          setPerfProgress(
            `Running ${i + 1}/${PERF_LAB_CONFIGS.length}: ${cfg.label}`
          );
          await yieldFrame();

          const key = `${selectedSetId}|${activeDemoId ?? 'free'}|${cfg.scale}|${cfg.antialias ? 1 : 0}`;
          if (key !== activeKey || !labScene || !labComp) {
            disposeLabScene();
            labScene = await createCurrentConfiguredScene(cfg.scale, {
              antialias: cfg.antialias,
              shadow: cfg.shadow,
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
            samples.push({
              totalMs: ms,
              timings: labScene.lastTimings?.() ?? null,
            });
          }

          rows.push(aggregatePerfSamples(cfg.id, cfg.label, samples));
          setPerfRows([...rows]);
        }
      } finally {
        disposeLabScene();
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      skyRes.v = prevSkyRes;
      setPerfProgress(null);
      setRunningPerf(false);
    }
  };

  const handleEstimateExport = async () => {
    const preset = EXPORT_RESOLUTIONS[exportResId];
    playerRef.current?.pause();
    setPlaying(false);
    setEstimatingExport(true);
    setExportError(null);
    setLoading(true);
    setExportLock(true);

    await initQueueRef.current.catch(() => undefined);
    await yieldFrame();

    const prevSky = skyRes.v;
    let tempScene: ShortScene | null = null;
    try {
      skyRes.v = sky2k ? '2k' : '1k';
      tempScene = await createCurrentConfiguredScene(preset.scale);
      await tempScene.load();
      const comp = createCompositor(tempScene, preset.scale);

      const sampleFrames = [100, 101, 102, 103, 104];
      const times: number[] = [];
      for (const f of sampleFrames) {
        const { ms } = comp.draw(f, getDynamicDrawOpts(f));
        times.push(ms);
      }
      const warm = times.slice(1);
      const msPerFrame = warm.reduce((a, b) => a + b, 0) / warm.length;
      const estSec = (msPerFrame * tempScene.frames) / 1000;
      const estMb = estimateFileSizeMb(
        tempScene.frames,
        tempScene.fps,
        preset.bitrate
      );

      setExportEstimate({
        resId: exportResId,
        estSec,
        estMb,
        msPerFrame,
      });
    } catch (err) {
      setExportError(err instanceof Error ? err.message : String(err));
    } finally {
      if (tempScene) tempScene.dispose();
      skyRes.v = prevSky;
      setEstimatingExport(false);
      setExportLock(false);
    }
  };

  const handleStartExport = async () => {
    const preset = EXPORT_RESOLUTIONS[exportResId];
    playerRef.current?.pause();
    setPlaying(false);
    setExportError(null);
    setVideoDecodeError(null);
    setExportProgress(null);
    setLoading(true);
    setExportLock(true);

    const controller = new AbortController();
    exportAbortRef.current = controller;

    await initQueueRef.current.catch(() => undefined);
    await yieldFrame();

    const prevSky = skyRes.v;
    try {
      skyRes.v = sky2k ? '2k' : '1k';
      const o = optsRef.current;
      const demoConfig = o.demoId ? buildDemoSceneActors(o.demoId) : null;
      const result = await exportMp4({
        createScene: (sc) =>
          createSetScene({
            setId: o.setId,
            scale: sc,
            actors: demoConfig?.actors,
            words: demoConfig?.words,
            defaultCam: demoConfig?.defaultCam,
          }),
        scale: preset.scale,
        bitrate: preset.bitrate,
        drawOpts: (f) => getDynamicDrawOpts(f),
        onProgress: (p) => setExportProgress(p),
        signal: controller.signal,
      });

      const nextUrl = URL.createObjectURL(result.blob);
      const tag = o.demoId ?? o.setId;
      setExportResult({
        url: nextUrl,
        sizeMb: result.blob.size / (1024 * 1024),
        codec: result.codec,
        label: preset.label,
        elapsedSec: result.elapsedMs / 1000,
        filename: `jexra-${tag}-${o.hour}-${preset.id}.mp4`,
      });
    } catch (err) {
      const e = err as { name?: string; message?: string };
      if (e?.name === 'AbortError') {
        setExportError('Export cancelled.');
      } else {
        setExportError(e?.message || String(err));
      }
    } finally {
      skyRes.v = prevSky;
      exportAbortRef.current = null;
      setExportLock(false);
    }
  };

  const handleCancelExport = () => {
    exportAbortRef.current?.abort();
  };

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
      // ignore clipboard permission errors
    }
  };

  const mismatchedFrames = determinismRows
    ? determinismRows.filter((r) => !r.same).map((r) => r.frame)
    : [];
  const differingLayers = layerDeterminism
    ? layerDeterminism.filter((r) => !r.pass).map((r) => r.label)
    : [];

  const anyBusy =
    loading ||
    capturingStills ||
    runningDeterminism ||
    runningLayerDet ||
    runningPerf ||
    exportLock;

  const selectedExportPreset = EXPORT_RESOLUTIONS[exportResId];
  const staticSizeMb = estimateFileSizeMb(300, 30, selectedExportPreset.bitrate);

  return (
    <div className="mx-auto w-full max-w-md px-4 py-6 space-y-4">
      <header className="space-y-1">
        <h1 className="text-xl font-display font-bold text-[var(--jx-text)]">
          Story Engine Test
        </h1>
        <p className="text-xs text-[var(--jx-text-2)]">
          ডেভেলপার টেস্ট পেজ — ভিডিও ইঞ্জিনের ভিত্তি
        </p>
      </header>

      {/* Demo stories (Cast + Acting + Camera + Set + Subtitles) */}
      <section className="rounded-2xl bg-[var(--jx-surface)] border border-[var(--jx-border)] p-3 space-y-2">
        <div className="flex items-center justify-between text-xs font-medium text-[var(--jx-text-2)]">
          <span className="flex items-center gap-1.5">
            <Clapperboard className="w-3.5 h-3.5" />
            <span>10s Demo Story</span>
          </span>
          <span className="font-mono text-[11px]">
            {activeDemo ? activeDemo.subtitle : 'Free set inspect'}
          </span>
        </div>
        <div className="grid grid-cols-2 gap-2">
          <button
            type="button"
            disabled={runningPerf || exportLock}
            onClick={() => handleDemoSelect(null)}
            className={`min-h-[36px] rounded-xl px-2.5 py-1.5 text-xs font-semibold border transition-colors disabled:opacity-50 ${
              activeDemoId === null
                ? 'jexra-gradient border-transparent'
                : 'bg-[var(--jx-surface-2)] border-[var(--jx-border)] text-[var(--jx-text)]'
            }`}
          >
            Free set
          </button>
          {DEMO_LIST.map((d) => (
            <button
              key={d.id}
              type="button"
              disabled={runningPerf || exportLock}
              onClick={() => handleDemoSelect(d.id)}
              className={`min-h-[36px] rounded-xl px-2.5 py-1.5 text-xs font-semibold border transition-colors disabled:opacity-50 truncate ${
                activeDemoId === d.id
                  ? 'jexra-gradient border-transparent'
                  : 'bg-[var(--jx-surface-2)] border-[var(--jx-border)] text-[var(--jx-text)]'
              }`}
            >
              {d.title}
            </button>
          ))}
        </div>
      </section>

      {/* Set selector */}
      <section className="rounded-2xl bg-[var(--jx-surface)] border border-[var(--jx-border)] p-3 space-y-2">
        <div className="flex items-center justify-between text-xs font-medium text-[var(--jx-text-2)]">
          <span className="flex items-center gap-1.5">
            <MapPin className="w-3.5 h-3.5" />
            <span>3D Set</span>
          </span>
          <span className="font-mono text-[11px]">
            {Object.keys(selectedSet.anchors).length} anchors
          </span>
        </div>
        <div className="grid grid-cols-3 gap-2">
          {SET_LIST.map((s) => (
            <button
              key={s.id}
              type="button"
              disabled={runningPerf || exportLock}
              onClick={() => handleSetChange(s.id)}
              className={`min-h-[38px] rounded-xl px-2 py-1.5 text-xs font-semibold border transition-colors disabled:opacity-50 ${
                selectedSetId === s.id
                  ? 'jexra-gradient border-transparent'
                  : 'bg-[var(--jx-surface-2)] border-[var(--jx-border)] text-[var(--jx-text)]'
              }`}
            >
              {s.name}
            </button>
          ))}
        </div>
      </section>

      {error && (
        <div
          role="alert"
          className="rounded-xl border border-red-500/40 bg-red-500/10 px-4 py-3 text-sm text-red-600 dark:text-red-400 flex items-start gap-2.5"
        >
          <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
          <div className="break-words">{error}</div>
        </div>
      )}

      <div className="mx-auto w-full max-w-[360px]">
        <div className="relative w-full aspect-[9/16] overflow-hidden rounded-2xl border border-[var(--jx-border)] bg-[#cfe3f2]">
          <div ref={mountRef} className="w-full h-full" />
          {loading && !error && (
            <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 bg-black/35 text-white text-xs font-medium">
              <Loader2 className="w-5 h-5 animate-spin" />
              <span>
                {capturingStills
                  ? 'Capturing set stills…'
                  : exportLock
                    ? estimatingExport
                      ? 'Estimating export…'
                      : 'Exporting MP4 (preview paused)…'
                    : `Loading ${activeDemo ? activeDemo.title : selectedSet.name}…`}
              </span>
            </div>
          )}
        </div>
      </div>

      {/* Set stills (3 angles @ scale 0.35) */}
      <section className="rounded-2xl bg-[var(--jx-surface)] border border-[var(--jx-border)] p-3.5 space-y-2.5">
        <div className="flex items-center justify-between">
          <h2 className="text-xs font-semibold uppercase tracking-wider text-[var(--jx-text-2)] flex items-center gap-1.5">
            <ImageIcon className="w-3.5 h-3.5" />
            <span>Set stills (3 angles · 0.35)</span>
          </h2>
          <button
            type="button"
            disabled={anyBusy || Boolean(error)}
            onClick={handleRefreshStills}
            className="rounded-lg bg-[var(--jx-surface-2)] border border-[var(--jx-border)] px-2.5 py-1 text-[11px] font-semibold text-[var(--jx-text)] disabled:opacity-50"
          >
            {capturingStills ? 'Capturing…' : 'Refresh'}
          </button>
        </div>

        <div className="grid grid-cols-3 gap-2">
          {selectedSet.stillCams.map((cam) => {
            const thumb = setStills.find((t) => t.id === cam.id);
            return (
              <div
                key={cam.id}
                className="rounded-xl overflow-hidden border border-[var(--jx-border)] bg-[var(--jx-surface-2)]"
              >
                <div className="aspect-[9/16] w-full bg-black/15 flex items-center justify-center">
                  {thumb ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img
                      src={thumb.dataUrl}
                      alt={`${selectedSet.name} ${cam.label}`}
                      className="w-full h-full object-cover"
                    />
                  ) : (
                    <Loader2 className="w-4 h-4 animate-spin text-[var(--jx-text-2)]" />
                  )}
                </div>
                <div className="px-1.5 py-1 text-[10px] font-mono text-center text-[var(--jx-text-2)] truncate">
                  {cam.label}
                </div>
              </div>
            );
          })}
        </div>
      </section>

      {/* Transport */}
      <section className="rounded-2xl bg-[var(--jx-surface)] border border-[var(--jx-border)] p-4 space-y-3">
        <div className="flex items-center gap-2">
          <button
            type="button"
            disabled={anyBusy || Boolean(error)}
            onClick={handleTogglePlay}
            className="flex-1 min-h-[42px] rounded-xl jexra-gradient px-3 py-2 text-sm font-semibold inline-flex items-center justify-center gap-2 disabled:opacity-50"
          >
            {playing ? <Pause className="w-4 h-4" /> : <Play className="w-4 h-4" />}
            <span>{playing ? 'Pause' : 'Play'}</span>
          </button>

          <button
            type="button"
            onClick={() => handleLoopToggle(!loop)}
            aria-pressed={loop}
            className={`min-h-[42px] rounded-xl px-3.5 py-2 text-sm font-medium inline-flex items-center justify-center gap-1.5 border transition-colors ${
              loop
                ? 'bg-[var(--jx-accent)]/15 border-[var(--jx-accent)] text-[var(--jx-text)]'
                : 'bg-[var(--jx-surface-2)] border-[var(--jx-border)] text-[var(--jx-text-2)]'
            }`}
          >
            <Repeat className="w-4 h-4" />
            <span>Loop</span>
          </button>
        </div>

        <div className="space-y-1.5">
          <div className="flex items-center justify-between text-xs font-medium text-[var(--jx-text)]">
            <label htmlFor="studio-frame-slider">Timeline</label>
            <span className="font-mono text-[var(--jx-text-2)]">
              {frame} / 299 · {formatFrameTime(frame, 30)}
            </span>
          </div>
          <input
            id="studio-frame-slider"
            type="range"
            min={0}
            max={299}
            step={1}
            value={frame}
            disabled={anyBusy || Boolean(error)}
            onChange={(e) => handleSeek(Number(e.target.value))}
            className="w-full accent-[var(--jx-accent)] cursor-pointer disabled:opacity-50"
          />
        </div>
      </section>

      {/* Options */}
      <section className="rounded-2xl bg-[var(--jx-surface)] border border-[var(--jx-border)] p-4 space-y-3">
        <div
          className={`grid gap-2 ${
            selectedSet.hours.length === 3 ? 'grid-cols-3' : 'grid-cols-2'
          }`}
        >
          {selectedSet.hours.map((hOption) => (
            <button
              key={hOption}
              type="button"
              onClick={() => handleHourChange(hOption)}
              className={`min-h-[40px] rounded-xl px-2.5 py-2 text-xs font-semibold inline-flex items-center justify-center gap-1.5 border transition-colors ${
                hour === hOption
                  ? 'jexra-gradient border-transparent'
                  : 'bg-[var(--jx-surface-2)] border-[var(--jx-border)] text-[var(--jx-text)]'
              }`}
            >
              {hourIcon(hOption)}
              <span>{hourLabel(hOption)}</span>
            </button>
          ))}
        </div>

        {!activeDemo && (
          <div className="space-y-1.5">
            <div className="text-xs font-medium text-[var(--jx-text-2)] flex items-center gap-1.5">
              <Camera className="w-3.5 h-3.5" />
              <span>Camera</span>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => handleCameraModeChange('original')}
                className={`min-h-[38px] rounded-xl px-3 py-1.5 text-xs font-semibold border transition-colors ${
                  cameraMode === 'original' || selectedSetId !== 'pirate-deck'
                    ? 'jexra-gradient border-transparent'
                    : 'bg-[var(--jx-surface-2)] border-[var(--jx-border)] text-[var(--jx-text)]'
                }`}
              >
                Set default
              </button>
              <button
                type="button"
                disabled={selectedSetId !== 'pirate-deck'}
                onClick={() => handleCameraModeChange('demo')}
                className={`min-h-[38px] rounded-xl px-3 py-1.5 text-xs font-semibold border transition-colors disabled:opacity-40 ${
                  selectedSetId === 'pirate-deck' && cameraMode === 'demo'
                    ? 'jexra-gradient border-transparent'
                    : 'bg-[var(--jx-surface-2)] border-[var(--jx-border)] text-[var(--jx-text)]'
                }`}
              >
                Preset demo
              </button>
            </div>
          </div>
        )}

        <div className="grid grid-cols-2 gap-2.5 pt-1 text-sm text-[var(--jx-text)]">
          <label className="flex items-center gap-2 cursor-pointer select-none">
            <input
              type="checkbox"
              checked={subtitlesOn}
              onChange={(e) => handleSubtitlesToggle(e.target.checked)}
              className="h-4 w-4 rounded accent-[var(--jx-accent)]"
            />
            <span>Subtitles</span>
          </label>

          <label className="flex items-center gap-2 cursor-pointer select-none">
            <input
              type="checkbox"
              checked={banglaSample}
              onChange={(e) => handleBanglaToggle(e.target.checked)}
              className="h-4 w-4 rounded accent-[var(--jx-accent)]"
            />
            <span>Bangla sample</span>
          </label>

          <label className="flex items-center gap-2 cursor-pointer select-none">
            <input
              type="checkbox"
              checked={heavyScale}
              onChange={(e) => handleHeavyScaleChange(e.target.checked)}
              className="h-4 w-4 rounded accent-[var(--jx-accent)]"
            />
            <span>1080×1920 (heavy)</span>
          </label>

          <label className="flex items-center gap-2 cursor-pointer select-none">
            <input
              type="checkbox"
              checked={sky2k}
              onChange={(e) => handleSky2kChange(e.target.checked)}
              className="h-4 w-4 rounded accent-[var(--jx-accent)]"
            />
            <span>Sky 2k</span>
          </label>
        </div>
      </section>

      {/* Export MP4 */}
      <section className="rounded-2xl bg-[var(--jx-surface)] border border-[var(--jx-border)] p-4 space-y-3">
        <div className="flex items-center justify-between">
          <h2 className="text-xs font-semibold uppercase tracking-wider text-[var(--jx-text-2)] flex items-center gap-1.5">
            <Film className="w-3.5 h-3.5" />
            <span>Export MP4 (WebCodecs H.264)</span>
          </h2>
          <span className="font-mono text-[11px] text-[var(--jx-text-2)]">
            ~{staticSizeMb.toFixed(1)} MB
          </span>
        </div>

        <div className="grid grid-cols-3 gap-2">
          {(['540p', '720p', '1080p'] as ExportResolutionId[]).map((id) => {
            const preset = EXPORT_RESOLUTIONS[id];
            return (
              <button
                key={id}
                type="button"
                disabled={anyBusy}
                onClick={() => setExportResId(id)}
                className={`min-h-[36px] rounded-xl px-2 py-1.5 text-xs font-mono font-semibold border transition-colors disabled:opacity-50 ${
                  exportResId === id
                    ? 'jexra-gradient border-transparent'
                    : 'bg-[var(--jx-surface-2)] border-[var(--jx-border)] text-[var(--jx-text)]'
                }`}
              >
                {preset.label}
              </button>
            );
          })}
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            disabled={anyBusy || Boolean(error) || !webcodecsSupported}
            onClick={handleEstimateExport}
            className="min-h-[40px] rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] px-3 py-2 text-xs font-semibold text-[var(--jx-text)] disabled:opacity-50"
          >
            {estimatingExport ? 'Sampling…' : 'Estimate (5f)'}
          </button>

          {exportLock && !estimatingExport ? (
            <button
              type="button"
              onClick={handleCancelExport}
              className="flex-1 min-h-[40px] rounded-xl border border-red-500/40 bg-red-500/10 px-3 py-2 text-xs font-semibold text-red-600 dark:text-red-400 inline-flex items-center justify-center gap-1.5"
            >
              <X className="w-4 h-4" />
              <span>Cancel export</span>
            </button>
          ) : (
            <button
              type="button"
              disabled={anyBusy || Boolean(error) || !webcodecsSupported}
              onClick={handleStartExport}
              className="flex-1 min-h-[40px] rounded-xl jexra-gradient px-3 py-2 text-xs font-semibold inline-flex items-center justify-center gap-1.5 disabled:opacity-50"
            >
              <Film className="w-4 h-4" />
              <span>Export MP4 (300f)</span>
            </button>
          )}
        </div>

        {!webcodecsSupported && (
          <div className="text-xs text-red-600 dark:text-red-400">
            WebCodecs VideoEncoder is not supported in this browser.
          </div>
        )}

        {exportEstimate && exportEstimate.resId === exportResId && (
          <div className="text-[11px] font-mono text-[var(--jx-text-2)]">
            5f estimate ({EXPORT_RESOLUTIONS[exportResId].label}): ~
            {exportEstimate.estSec.toFixed(1)}s ({exportEstimate.msPerFrame.toFixed(0)} ms/f) · ~
            {exportEstimate.estMb.toFixed(1)} MB
          </div>
        )}

        {exportLock && exportProgress && (
          <div className="space-y-1.5">
            <div className="flex items-center justify-between font-mono text-[11px] text-[var(--jx-text)]">
              <span>
                f{exportProgress.frame}/{exportProgress.total} (
                {Math.round((exportProgress.frame / exportProgress.total) * 100)}%)
              </span>
              <span>
                {exportProgress.msPerFrame.toFixed(0)} ms/f · ETA{' '}
                {exportProgress.etaSec.toFixed(1)}s
              </span>
            </div>
            <div className="h-2 w-full rounded-full bg-[var(--jx-surface-2)] overflow-hidden">
              <div
                className="h-full jexra-gradient transition-all duration-100"
                style={{
                  width: `${Math.min(100, (exportProgress.frame / exportProgress.total) * 100)}%`,
                }}
              />
            </div>
          </div>
        )}

        {exportError && (
          <div className="rounded-xl border border-red-500/40 bg-red-500/10 px-3 py-2 text-xs text-red-600 dark:text-red-400 break-words">
            {exportError}
          </div>
        )}

        {exportResult && (
          <div className="space-y-2.5 pt-1">
            <div className="flex items-center justify-between font-mono text-[11px] text-emerald-600 dark:text-emerald-400">
              <span>
                Ready: {exportResult.label} · {exportResult.sizeMb.toFixed(2)} MB
              </span>
              <span>
                {exportResult.codec} · {exportResult.elapsedSec.toFixed(1)}s
              </span>
            </div>

            <video
              controls
              playsInline
              src={exportResult.url}
              onError={(e) => {
                const mediaErr = e.currentTarget.error;
                setVideoDecodeError(
                  `Video playback error (code ${mediaErr?.code ?? 'unknown'}, codec ${exportResult.codec}). Try downloading the MP4 file directly.`
                );
              }}
              className="w-full max-w-[260px] mx-auto aspect-[9/16] rounded-xl border border-[var(--jx-border)] bg-black"
            />

            {videoDecodeError && (
              <div className="rounded-xl border border-red-500/40 bg-red-500/10 px-3 py-2 text-xs text-red-600 dark:text-red-400">
                {videoDecodeError}
              </div>
            )}

            <a
              href={exportResult.url}
              download={exportResult.filename}
              className="w-full min-h-[40px] rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] px-3 py-2 text-xs font-semibold text-[var(--jx-text)] inline-flex items-center justify-center gap-2 hover:opacity-90"
            >
              <Download className="w-4 h-4" />
              <span>Download MP4 ({exportResult.filename})</span>
            </a>
          </div>
        )}
      </section>

      {/* Camera check */}
      <section className="rounded-2xl bg-[var(--jx-surface)] border border-[var(--jx-border)] p-4 space-y-2">
        <div className="flex items-center justify-between">
          <h2 className="text-xs font-semibold uppercase tracking-wider text-[var(--jx-text-2)]">
            Camera check (
            {activeDemo
              ? activeDemo.title
              : selectedSetId === 'pirate-deck' && cameraMode === 'demo'
                ? 'Preset demo'
                : `${selectedSet.name} default`}
            )
          </h2>
          <span
            className={`text-xs font-mono font-bold ${
              cameraCheck.pass
                ? 'text-emerald-600 dark:text-emerald-400'
                : 'text-red-600 dark:text-red-400'
            }`}
          >
            {cameraCheck.pass ? 'PASS' : 'FAIL'}
          </span>
        </div>
        <div className="rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] p-3 font-mono text-[11px] leading-relaxed space-y-1 overflow-x-auto">
          {cameraCheck.lines.map((line, idx) => {
            const isFail = line.includes('FAIL');
            const isPass = line.includes('PASS');
            const cls = isFail
              ? 'text-red-600 dark:text-red-400'
              : isPass
                ? 'text-emerald-600 dark:text-emerald-400'
                : 'text-[var(--jx-text-2)]';
            return (
              <div key={idx} className={cls}>
                {line}
              </div>
            );
          })}
        </div>
      </section>

      {/* Determinism test + by layer */}
      <section className="rounded-2xl bg-[var(--jx-surface)] border border-[var(--jx-border)] p-4 space-y-3">
        <div className="grid grid-cols-2 gap-2">
          <button
            type="button"
            disabled={anyBusy || Boolean(error)}
            onClick={handleRunDeterminism}
            className="min-h-[40px] rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] px-3 py-2 text-xs font-semibold text-[var(--jx-text)] inline-flex items-center justify-center gap-1.5 hover:opacity-90 disabled:opacity-50"
          >
            <FlaskConical className="w-3.5 h-3.5" />
            <span>{runningDeterminism ? 'Testing…' : 'Determinism test'}</span>
          </button>

          <button
            type="button"
            disabled={anyBusy || Boolean(error)}
            onClick={handleRunLayerDeterminism}
            className="min-h-[40px] rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] px-3 py-2 text-xs font-semibold text-[var(--jx-text)] inline-flex items-center justify-center gap-1.5 hover:opacity-90 disabled:opacity-50"
          >
            <Layers className="w-3.5 h-3.5" />
            <span>{runningLayerDet ? 'Testing…' : 'By layer'}</span>
          </button>
        </div>

        {determinismRows && (
          <div className="space-y-2">
            <div
              className={`flex items-center gap-1.5 text-xs font-mono font-bold ${
                mismatchedFrames.length === 0
                  ? 'text-emerald-600 dark:text-emerald-400'
                  : 'text-red-600 dark:text-red-400'
              }`}
            >
              {mismatchedFrames.length === 0 ? (
                <>
                  <CheckCircle2 className="w-4 h-4" />
                  <span>DETERMINISTIC</span>
                </>
              ) : (
                <>
                  <AlertTriangle className="w-4 h-4" />
                  <span>NOT DETERMINISTIC ({mismatchedFrames.join(', ')})</span>
                </>
              )}
            </div>

            <div className="rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] overflow-hidden">
              <table className="w-full text-left font-mono text-[11px]">
                <thead>
                  <tr className="border-b border-[var(--jx-border)] text-[var(--jx-text-2)]">
                    <th className="px-3 py-1.5">Frame</th>
                    <th className="px-3 py-1.5">Hash 1 → 2</th>
                    <th className="px-3 py-1.5 text-right">Result</th>
                  </tr>
                </thead>
                <tbody>
                  {determinismRows.map((row) => (
                    <tr
                      key={row.frame}
                      className="border-b last:border-b-0 border-[var(--jx-border)]"
                    >
                      <td className="px-3 py-1 text-[var(--jx-text)]">f{row.frame}</td>
                      <td className="px-3 py-1 text-[var(--jx-text-2)]">
                        {row.h1} → {row.h2}
                      </td>
                      <td
                        className={`px-3 py-1 text-right font-semibold ${
                          row.same
                            ? 'text-emerald-600 dark:text-emerald-400'
                            : 'text-red-600 dark:text-red-400'
                        }`}
                      >
                        {row.same ? 'SAME' : 'DIFFERENT'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {layerDeterminism && (
          <div className="space-y-2 pt-1">
            <div
              className={`text-xs font-mono font-bold ${
                differingLayers.length === 0
                  ? 'text-emerald-600 dark:text-emerald-400'
                  : 'text-red-600 dark:text-red-400'
              }`}
            >
              {differingLayers.length === 0
                ? 'BY LAYER: ALL PASS'
                : `DIFFERING LAYERS: ${differingLayers.join(', ')}`}
            </div>
            <div className="rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] overflow-hidden">
              <table className="w-full text-left font-mono text-[11px]">
                <thead>
                  <tr className="border-b border-[var(--jx-border)] text-[var(--jx-text-2)]">
                    <th className="px-3 py-1.5">Layer preset</th>
                    <th className="px-3 py-1.5 text-right">Result</th>
                  </tr>
                </thead>
                <tbody>
                  {layerDeterminism.map((row) => (
                    <tr
                      key={row.id}
                      className="border-b last:border-b-0 border-[var(--jx-border)]"
                    >
                      <td className="px-3 py-1 text-[var(--jx-text)]">{row.label}</td>
                      <td
                        className={`px-3 py-1 text-right font-semibold ${
                          row.pass
                            ? 'text-emerald-600 dark:text-emerald-400'
                            : 'text-red-600 dark:text-red-400'
                        }`}
                      >
                        {row.pass ? 'PASS' : `FAIL (${row.failedFrames.join(',')})`}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </section>

      {/* Perf lab */}
      <section className="rounded-2xl bg-[var(--jx-surface)] border border-[var(--jx-border)] p-4 space-y-3">
        <div className="flex items-center justify-between gap-2">
          <button
            type="button"
            disabled={anyBusy || Boolean(error)}
            onClick={handleRunPerfLab}
            className="flex-1 min-h-[40px] rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] px-3 py-2 text-xs font-semibold text-[var(--jx-text)] inline-flex items-center justify-center gap-2 hover:opacity-90 disabled:opacity-50"
          >
            {runningPerf ? (
              <Loader2 className="w-4 h-4 animate-spin" />
            ) : (
              <Activity className="w-4 h-4" />
            )}
            <span>{runningPerf ? 'Profiling…' : 'Perf lab (10 configs)'}</span>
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

      {/* Status */}
      <section
        aria-label="Renderer status"
        className="rounded-2xl bg-[var(--jx-surface)] border border-[var(--jx-border)] p-4 text-xs space-y-2"
      >
        <div className="flex items-center justify-between">
          <span className="text-[var(--jx-text-2)]">WebGL2 / WebCodecs</span>
          <span className="font-mono font-medium text-[var(--jx-text)]">
            {webgl2Available ? 'yes' : 'no'} / {webcodecsSupported ? 'yes' : 'no'}
          </span>
        </div>
        <div className="flex items-center justify-between">
          <span className="text-[var(--jx-text-2)]">Set build time</span>
          <span className="font-mono font-medium text-[var(--jx-text)]">
            {status.buildMs === null ? '—' : `${status.buildMs.toFixed(1)} ms`}
          </span>
        </div>
        <div className="flex items-center justify-between">
          <span className="text-[var(--jx-text-2)]">Sky loaded</span>
          <span className="font-mono font-medium text-[var(--jx-text)]">
            {status.skyOk === null
              ? `loading (${sky2k ? '2k' : '1k'})…`
              : status.skyOk
                ? `yes (${status.skyResolution})`
                : `no → flat sky fallback (${status.skyResolution})`}
          </span>
        </div>
        <div className="flex items-center justify-between">
          <span className="text-[var(--jx-text-2)]">FPS / Avg draw</span>
          <span className="font-mono font-medium text-[var(--jx-text)]">
            {status.fps} fps ·{' '}
            {status.avgMs === null ? '—' : `${status.avgMs.toFixed(1)} ms`}
          </span>
        </div>
        <div className="flex items-center justify-between">
          <span className="text-[var(--jx-text-2)]">Dropped frames</span>
          <span className="font-mono font-medium text-[var(--jx-text)]">
            {status.dropped}
          </span>
        </div>
        <div className="flex items-center justify-between">
          <span className="text-[var(--jx-text-2)]">Geometries / Textures</span>
          <span className="font-mono font-medium text-[var(--jx-text)]">
            {status.geometries} / {status.textures}
          </span>
        </div>
        <div className="flex items-center justify-between">
          <span className="text-[var(--jx-text-2)]">Draw calls / Triangles</span>
          <span
            className={`font-mono font-medium ${
              status.calls > 350 || status.triangles > 400_000
                ? 'text-red-600 dark:text-red-400'
                : 'text-[var(--jx-text)]'
            }`}
          >
            {status.calls} (≤350) / {status.triangles.toLocaleString()} (≤400k)
          </span>
        </div>
        <div className="flex items-center justify-between">
          <span className="text-[var(--jx-text-2)]">Leak guard</span>
          <span
            className={`font-mono font-semibold ${
              leakResult === null
                ? 'text-[var(--jx-text-2)]'
                : leakResult.status === 'OK'
                  ? 'text-emerald-600 dark:text-emerald-400'
                  : 'text-red-600 dark:text-red-400'
            }`}
          >
            {leakResult === null ? 'not run' : leakResult.message}
          </span>
        </div>
        {status.heapMb !== null && (
          <div className="flex items-center justify-between">
            <span className="text-[var(--jx-text-2)]">JS Heap</span>
            <span className="font-mono font-medium text-[var(--jx-text)]">
              {status.heapMb.toFixed(1)} MB
            </span>
          </div>
        )}
      </section>
    </div>
  );
}
