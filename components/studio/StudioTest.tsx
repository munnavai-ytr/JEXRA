'use client';

import '@fontsource/montserrat/800.css';
import '@fontsource/noto-sans-bengali/800.css';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Camera,
  CheckCircle2,
  FlaskConical,
  Loader2,
  Moon,
  Pause,
  Play,
  Repeat,
  Sun,
} from 'lucide-react';
import { skyRes } from '@/lib/shortkit/examples/pirate_ship/world';
import { shipCam } from '@/lib/shortkit/examples/pirate_ship/layout';
import { createPirateScene } from '@/lib/shortkit/engine/scenes/pirateScene';
import { createCompositor, type Compositor } from '@/lib/shortkit/engine/compose';
import { createPlayer, type Player } from '@/lib/shortkit/engine/player';
import { evalTrack } from '@/lib/shortkit/engine/camera/moves';
import { pirateDemoTrack } from '@/lib/shortkit/engine/camera/demo';
import { checkShot, checkTrack } from '@/lib/shortkit/engine/camera/check';
import type { CamFrame, ShortScene, WordCue } from '@/lib/shortkit/engine/types';

type HourChoice = 'afternoon' | 'night';
type CameraChoice = 'original' | 'demo';

interface DeterminismRow {
  frame: number;
  h1: string;
  h2: string;
  same: boolean;
}

interface StatusInfo {
  skyOk: boolean | null;
  skyResolution: '1k' | '2k';
  fps: number;
  avgMs: number | null;
  dropped: number;
  geometries: number;
  textures: number;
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

export function StudioTest() {
  const mountRef = useRef<HTMLDivElement | null>(null);
  const sceneRef = useRef<ShortScene | null>(null);
  const compRef = useRef<Compositor | null>(null);
  const playerRef = useRef<Player | null>(null);
  const initQueueRef = useRef<Promise<void>>(Promise.resolve());

  const [webgl2Available] = useState<boolean>(() => probeWebGL2());
  const [frame, setFrame] = useState<number>(120);
  const [playing, setPlaying] = useState<boolean>(false);
  const [loop, setLoop] = useState<boolean>(true);
  const [hour, setHour] = useState<HourChoice>('afternoon');
  const [cameraMode, setCameraMode] = useState<CameraChoice>('original');
  const [subtitlesOn, setSubtitlesOn] = useState<boolean>(true);
  const [banglaSample, setBanglaSample] = useState<boolean>(false);
  const [heavyScale, setHeavyScale] = useState<boolean>(false);
  const [sky2k, setSky2k] = useState<boolean>(false);

  const [loading, setLoading] = useState<boolean>(() => webgl2Available);
  const [error, setError] = useState<string | null>(() =>
    webgl2Available ? null : 'WebGL2 is unavailable in this browser/device.'
  );
  const [determinismRows, setDeterminismRows] = useState<DeterminismRow[] | null>(null);
  const [runningDeterminism, setRunningDeterminism] = useState<boolean>(false);

  const [status, setStatus] = useState<StatusInfo>({
    skyOk: null,
    skyResolution: '1k',
    fps: 0,
    avgMs: null,
    dropped: 0,
    geometries: 0,
    textures: 0,
    heapMb: null,
  });

  const frameRef = useRef(frame);
  const loopRef = useRef(loop);
  const optsRef = useRef({
    hour,
    cameraMode,
    subtitlesOn,
    banglaSample,
  });

  const getDynamicDrawOpts = useCallback(
    (F: number) => {
      const o = optsRef.current;
      return {
        hour: o.hour,
        cam:
          o.cameraMode === 'demo'
            ? (evalTrack(pirateDemoTrack, F) as CamFrame)
            : undefined,
        subtitles: o.subtitlesOn,
        words: o.banglaSample ? BANGLA_WORDS : undefined,
      };
    },
    []
  );

  const cameraCheck = useMemo(() => {
    if (cameraMode === 'demo') {
      return checkTrack(pirateDemoTrack, 300, 1920);
    }
    return checkShot((F) => shipCam(F) as CamFrame, 300, 1920);
  }, [cameraMode]);

  useEffect(() => {
    if (!webgl2Available) return;
    const container = mountRef.current;
    if (!container) return;

    let cancelled = false;
    let activeScene: ShortScene | null = null;
    let activePlayer: Player | null = null;
    let unsubTick: (() => void) | null = null;

    const scale = heavyScale ? 1 : 0.5;
    const targetSky: '1k' | '2k' = sky2k ? '2k' : '1k';

    const runSetup = async () => {
      if (cancelled) return;

      skyRes.v = targetSky;

      const scene = await createPirateScene(scale);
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
        return {
          hour: o.hour,
          cam:
            o.cameraMode === 'demo'
              ? (evalTrack(pirateDemoTrack, currentF) as CamFrame)
              : undefined,
          subtitles: o.subtitlesOn,
          words: o.banglaSample ? BANGLA_WORDS : undefined,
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
  }, [heavyScale, sky2k, webgl2Available]);

  const redrawIfPaused = useCallback(() => {
    const player = playerRef.current;
    if (player && !player.playing) {
      player.seek(frameRef.current);
    }
  }, []);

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

  const handleHourChange = (nextHour: HourChoice) => {
    optsRef.current = { ...optsRef.current, hour: nextHour };
    setHour(nextHour);
    redrawIfPaused();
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
    }
    setSky2k(checked);
  };

  const handleRunDeterminism = () => {
    const comp = compRef.current;
    const player = playerRef.current;
    if (!comp || !player) return;

    player.pause();
    setPlaying(false);
    setRunningDeterminism(true);

    try {
      const savedFrame = frameRef.current;
      const rows: DeterminismRow[] = [];

      for (const f of DETERMINISM_FRAMES) {
        comp.draw(f, getDynamicDrawOpts(f));
        const h1 = fnv1aCanvasHash(comp.canvas);

        const fOther1 = (f + 37) % 300;
        comp.draw(fOther1, getDynamicDrawOpts(fOther1));

        const fOther2 = (f - 5 + 300) % 300;
        comp.draw(fOther2, getDynamicDrawOpts(fOther2));

        comp.draw(f, getDynamicDrawOpts(f));
        const h2 = fnv1aCanvasHash(comp.canvas);

        rows.push({ frame: f, h1, h2, same: h1 === h2 });
      }

      setDeterminismRows(rows);
      player.seek(savedFrame);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setRunningDeterminism(false);
    }
  };

  const mismatchedFrames = determinismRows
    ? determinismRows.filter((r) => !r.same).map((r) => r.frame)
    : [];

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
              <span>Loading 3D scene…</span>
            </div>
          )}
        </div>
      </div>

      {/* Transport */}
      <section className="rounded-2xl bg-[var(--jx-surface)] border border-[var(--jx-border)] p-4 space-y-3">
        <div className="flex items-center gap-2">
          <button
            type="button"
            disabled={loading || Boolean(error)}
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
            disabled={loading || Boolean(error)}
            onChange={(e) => handleSeek(Number(e.target.value))}
            className="w-full accent-[var(--jx-accent)] cursor-pointer disabled:opacity-50"
          />
        </div>
      </section>

      {/* Options */}
      <section className="rounded-2xl bg-[var(--jx-surface)] border border-[var(--jx-border)] p-4 space-y-3">
        <div className="grid grid-cols-2 gap-2">
          <button
            type="button"
            onClick={() => handleHourChange('afternoon')}
            className={`min-h-[40px] rounded-xl px-3 py-2 text-sm font-medium inline-flex items-center justify-center gap-2 border transition-colors ${
              hour === 'afternoon'
                ? 'jexra-gradient border-transparent'
                : 'bg-[var(--jx-surface-2)] border-[var(--jx-border)] text-[var(--jx-text)]'
            }`}
          >
            <Sun className="w-4 h-4" />
            <span>Afternoon</span>
          </button>
          <button
            type="button"
            onClick={() => handleHourChange('night')}
            className={`min-h-[40px] rounded-xl px-3 py-2 text-sm font-medium inline-flex items-center justify-center gap-2 border transition-colors ${
              hour === 'night'
                ? 'jexra-gradient border-transparent'
                : 'bg-[var(--jx-surface-2)] border-[var(--jx-border)] text-[var(--jx-text)]'
            }`}
          >
            <Moon className="w-4 h-4" />
            <span>Night</span>
          </button>
        </div>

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
                cameraMode === 'original'
                  ? 'jexra-gradient border-transparent'
                  : 'bg-[var(--jx-surface-2)] border-[var(--jx-border)] text-[var(--jx-text)]'
              }`}
            >
              Original
            </button>
            <button
              type="button"
              onClick={() => handleCameraModeChange('demo')}
              className={`min-h-[38px] rounded-xl px-3 py-1.5 text-xs font-semibold border transition-colors ${
                cameraMode === 'demo'
                  ? 'jexra-gradient border-transparent'
                  : 'bg-[var(--jx-surface-2)] border-[var(--jx-border)] text-[var(--jx-text)]'
              }`}
            >
              Preset demo
            </button>
          </div>
        </div>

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

      {/* Camera check */}
      <section className="rounded-2xl bg-[var(--jx-surface)] border border-[var(--jx-border)] p-4 space-y-2">
        <div className="flex items-center justify-between">
          <h2 className="text-xs font-semibold uppercase tracking-wider text-[var(--jx-text-2)]">
            Camera check ({cameraMode === 'demo' ? 'Preset demo' : 'Original'})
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

      {/* Determinism test */}
      <section className="rounded-2xl bg-[var(--jx-surface)] border border-[var(--jx-border)] p-4 space-y-3">
        <button
          type="button"
          disabled={loading || Boolean(error) || runningDeterminism}
          onClick={handleRunDeterminism}
          className="w-full min-h-[40px] rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] px-3 py-2 text-sm font-semibold text-[var(--jx-text)] inline-flex items-center justify-center gap-2 hover:opacity-90 disabled:opacity-50"
        >
          <FlaskConical className="w-4 h-4" />
          <span>{runningDeterminism ? 'Testing…' : 'Determinism test'}</span>
        </button>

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
      </section>

      {/* Status */}
      <section
        aria-label="Renderer status"
        className="rounded-2xl bg-[var(--jx-surface)] border border-[var(--jx-border)] p-4 text-xs space-y-2"
      >
        <div className="flex items-center justify-between">
          <span className="text-[var(--jx-text-2)]">WebGL2 available</span>
          <span className="font-mono font-medium text-[var(--jx-text)]">
            {webgl2Available ? 'yes' : 'no'}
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
