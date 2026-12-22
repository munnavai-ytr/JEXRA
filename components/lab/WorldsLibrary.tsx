'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Camera,
  CheckCircle2,
  ClipboardCopy,
  Cloud,
  CloudFog,
  CloudLightning,
  CloudSun,
  Code2,
  Compass,
  Home,
  Lock,
  MapPin,
  Moon,
  Orbit,
  Play,
  RefreshCw,
  Save,
  Sun,
  Sunrise,
  Trash2,
  Trees,
  Boxes,
  Sparkles,
  Wrench,
  Layers,
  LayoutTemplate,
  Map as MapIcon,
} from 'lucide-react';
import { getLabNote, saveLabNote } from '@/lib/lab/db';
import {
  hydrateLabWorlds,
  importUserWorldsToStore,
  removeUserWorldFromStore,
} from '@/lib/lab/hydrate';
import { createCompositor, type Compositor } from '@/lib/shortkit/engine/compose';
import { createSetScene } from '@/lib/shortkit/engine/scenes/setScene';
import {
  isBuiltinSet,
  registerBuiltinWorlds,
  registerWorldSet,
} from '@/lib/shortkit/engine/sets/registry';
import {
  clampPosToBox,
  worldCameraBox,
  worldToSetDef,
  type WorldCameraBox,
} from '@/lib/shortkit/engine/sets/worldSet';
import type { CamFrame, ShortScene, V3 } from '@/lib/shortkit/engine/types';
import { projectToScreen } from '@/lib/shortkit/library/fx/project';
import {
  BUILTIN_WORLDS,
  WORLD_LIMITS,
  WORLD_WEATHERS,
  checkWorld,
  drawWorldMap,
  expandWorld,
  isBuiltinTemplate,
  sampleRoom,
  type WorldDef,
  type WorldHour,
  type WorldIssue,
  type WorldWeather,
} from '@/lib/shortkit/library/worlds';
import {
  runWorldCameraStoryTest,
  type CameraStoryTestResult,
} from '@/lib/shortkit/spec/cameraTest';
import { CopyLabNotesButton } from './CopyLabNotesButton';
import { LabOwnerGate } from './LabOwnerGate';
import { LabTopBar } from './LabTopBar';
import { WorldsGeneratorsTab } from './WorldsGeneratorsTab';
import { WorldsPatchTab } from './WorldsPatchTab';
import { WorldsQualityTab } from './WorldsQualityTab';
import { WorldsTemplatesTab } from './WorldsTemplatesTab';

interface OrbitState {
  target: V3;
  yaw: number;
  pitch: number;
  dist: number;
  fov: number;
}

const ANCHOR_COLORS = [
  '#ef4444',
  '#3b82f6',
  '#10b981',
  '#f59e0b',
  '#a855f7',
  '#ec4899',
  '#14b8a6',
  '#f97316',
];

function orbitFromCamera(cam: CamFrame): OrbitState {
  const dx = cam.pos[0] - cam.target[0];
  const dy = cam.pos[1] - cam.target[1];
  const dz = cam.pos[2] - cam.target[2];
  const dist = Math.max(1.2, Math.hypot(dx, dy, dz));
  const yaw = Math.atan2(dx, dz);
  const pitch = Math.asin(Math.max(-0.92, Math.min(0.92, dy / dist)));
  return {
    target: [...cam.target],
    yaw,
    pitch,
    dist,
    fov: cam.fov,
  };
}

function cameraFromOrbit(o: OrbitState, box: WorldCameraBox): CamFrame {
  const cp = Math.cos(o.pitch);
  const rawPos: V3 = [
    o.target[0] + Math.sin(o.yaw) * cp * o.dist,
    o.target[1] + Math.sin(o.pitch) * o.dist,
    o.target[2] + Math.cos(o.yaw) * cp * o.dist,
  ];
  return {
    pos: clampPosToBox(rawPos, box),
    target: [...o.target],
    fov: o.fov,
    roll: 0,
  };
}

function budgetTone(used: number, max: number): string {
  const ratio = used / max;
  if (ratio > 1) return 'border-red-500/40 bg-red-500/10 text-red-600 dark:text-red-400';
  if (ratio > 0.78) return 'border-amber-500/40 bg-amber-500/10 text-amber-600 dark:text-amber-400';
  return 'border-emerald-500/35 bg-emerald-500/10 text-emerald-700 dark:text-emerald-400';
}

function isWorldIndoor(w: WorldDef): boolean {
  return w.lighting?.base === 'indoor' || w.camera?.inside === true;
}

function weatherLabel(w: WorldWeather): string {
  return w.charAt(0).toUpperCase() + w.slice(1);
}

function WeatherIcon({ weather }: { weather: WorldWeather }) {
  switch (weather) {
    case 'overcast':
      return <Cloud className="w-3 h-3" />;
    case 'foggy':
      return <CloudFog className="w-3 h-3" />;
    case 'dusk':
      return <CloudSun className="w-3 h-3" />;
    case 'storm':
      return <CloudLightning className="w-3 h-3" />;
    default:
      return <Sun className="w-3 h-3" />;
  }
}

function HourIcon({ hour }: { hour: WorldHour }) {
  switch (hour) {
    case 'dawn':
      return <Sunrise className="w-3 h-3" />;
    case 'night':
      return <Moon className="w-3 h-3" />;
    default:
      return <Sun className="w-3 h-3" />;
  }
}

function countWorldNodesByType(
  nodes: readonly WorldDef['nodes'][number][],
  target: 'water' | 'backdrop'
): number {
  let count = 0;
  for (const n of nodes) {
    if (n.t === target) count += 1;
    if (n.t === 'group' && Array.isArray(n.children)) {
      count += countWorldNodesByType(n.children, target);
    }
  }
  return count;
}

function WorldsLibraryInner() {
  const [worlds, setWorlds] = useState<WorldDef[]>(() => [...BUILTIN_WORLDS]);
  const [selectedId, setSelectedId] = useState<string>(sampleRoom.id);
  const [activeTab, setActiveTab] = useState<'library' | 'templates' | 'generators' | 'quality' | 'patch'>('library');
  const [viewMode, setViewMode] = useState<'3d' | 'map'>('3d');
  const [pastedWorld, setPastedWorld] = useState<WorldDef | null>(null);
  const [previewSeq, setPreviewSeq] = useState<number>(0);
  const [hour, setHour] = useState<WorldHour>('afternoon');
  const [weatherOverride, setWeatherOverride] = useState<{
    worldId: string;
    weather: WorldWeather;
  } | null>(null);
  const [stillCamIdx, setStillCamIdx] = useState<number>(0);
  const [autoOrbit, setAutoOrbit] = useState<boolean>(false);
  const [showAnchors, setShowAnchors] = useState<boolean>(true);
  const [retrySeq, setRetrySeq] = useState<number>(0);
  const [loadedKey, setLoadedKey] = useState<string>('');
  const [contextLost, setContextLost] = useState<boolean>(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [storyTestState, setStoryTestState] = useState<{
    worldId: string;
    result: CameraStoryTestResult;
  } | null>(null);
  const [storyTestRunning, setStoryTestRunning] = useState<boolean>(false);
  const [storyToggleBusy, setStoryToggleBusy] = useState<string | null>(null);
  const [overlayCam, setOverlayCam] = useState<CamFrame>(() =>
    worldToSetDef(sampleRoom).stillCams[0].cam
  );

  // Paste JSON state (kept strictly client-side, never logged/transmitted)
  const [pasteOpen, setPasteOpen] = useState<boolean>(false);
  const [pasteText, setPasteText] = useState<string>('');
  const [pasteFeedback, setPasteFeedback] = useState<{
    ok: boolean;
    errorText?: string;
    fixed: WorldIssue[];
    issues: WorldIssue[];
  } | null>(null);
  const [copyStatus, setCopyStatus] = useState<'idle' | 'copied'>('idle');
  const [note, setNote] = useState<string>('');
  const [noteSaved, setNoteSaved] = useState<boolean>(false);

  const canvasHostRef = useRef<HTMLDivElement | null>(null);
  const mapCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const sceneRef = useRef<ShortScene | null>(null);
  const compositorRef = useRef<Compositor | null>(null);
  const setWeatherRef = useRef<((next: WorldWeather | null) => void) | null>(null);
  const orbitRef = useRef<OrbitState>(orbitFromCamera(overlayCam));
  const autoOrbitRef = useRef<boolean>(autoOrbit);
  const hourRef = useRef<WorldHour>(hour);
  const weatherRef = useRef<WorldWeather>('clear');
  const camBoxRef = useRef<WorldCameraBox>(worldCameraBox(sampleRoom));
  const pointersRef = useRef<Map<number, { x: number; y: number }>>(new Map());
  const pinchDistRef = useRef<number | null>(null);

  const reloadWorlds = useCallback(() => {
    void hydrateLabWorlds().then((list) => {
      setWorlds(list);
      registerBuiltinWorlds();
      for (const w of list) {
        if (w.source !== 'builtin') {
          registerWorldSet(w, { storyReady: w.storyReady === true });
        }
      }
    });
  }, []);

  useEffect(() => {
    reloadWorlds();
  }, [reloadWorlds]);

  const activeWorld = useMemo(() => {
    if (pastedWorld) return pastedWorld;
    return worlds.find((w) => w.id === selectedId) ?? worlds[0] ?? sampleRoom;
  }, [pastedWorld, worlds, selectedId]);

  const checkResult = useMemo(() => checkWorld(activeWorld), [activeWorld]);
  const cleanWorld = checkResult.world ?? activeWorld;
  const activeHour: WorldHour = cleanWorld.hours.includes(hour) ? hour : cleanWorld.hours[0];
  const weather: WorldWeather =
    weatherOverride?.worldId === cleanWorld.id
      ? weatherOverride.weather
      : (cleanWorld.lighting?.weather ?? 'clear');
  const storyTestResult: CameraStoryTestResult | null =
    storyTestState?.worldId === cleanWorld.id ? storyTestState.result : null;
  const setWeather = useCallback(
    (next: WorldWeather) => setWeatherOverride({ worldId: cleanWorld.id, weather: next }),
    [cleanWorld.id]
  );
  const setStoryTestResult = useCallback(
    (result: CameraStoryTestResult | null) =>
      setStoryTestState(result ? { worldId: cleanWorld.id, result } : null),
    [cleanWorld.id]
  );
  const camBox = useMemo(() => worldCameraBox(cleanWorld), [cleanWorld]);
  const setDef = useMemo(() => worldToSetDef(cleanWorld), [cleanWorld]);
  const activeStillCamIdx = stillCamIdx < setDef.stillCams.length ? stillCamIdx : 0;
  const previewKey = `${setDef.id}:${retrySeq}:${previewSeq}`;
  const loading = loadedKey !== previewKey && !contextLost && !loadError;

  useEffect(() => {
    if (viewMode !== 'map') return;
    const canvas = mapCanvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const expanded = expandWorld(cleanWorld);
    drawWorldMap(ctx as unknown as Parameters<typeof drawWorldMap>[0], expanded, cleanWorld, {
      size: 512,
      showAnchors,
      showCams: true,
      showGrid: true,
    });
  }, [viewMode, cleanWorld, showAnchors]);

  useEffect(() => {
    autoOrbitRef.current = autoOrbit;
  }, [autoOrbit]);

  useEffect(() => {
    hourRef.current = activeHour;
  }, [activeHour]);

  useEffect(() => {
    weatherRef.current = weather;
    setWeatherRef.current?.(weather);
  }, [weather]);

  useEffect(() => {
    camBoxRef.current = camBox;
  }, [camBox]);

  useEffect(() => {
    let active = true;
    void getLabNote(`worlds:${cleanWorld.id}`).then((txt) => {
      if (active) {
        setNote(txt);
        setNoteSaved(false);
      }
    });
    return () => {
      active = false;
    };
  }, [cleanWorld.id]);

  // Mount & run single WebGL scene + compositor
  useEffect(() => {
    const host = canvasHostRef.current;
    if (!host) return;
    let alive = true;
    let rafId = 0;

    const cam0 = setDef.stillCams[0]?.cam ?? setDef.defaultCam(0);
    orbitRef.current = orbitFromCamera(cam0);

    const wrappedSetDef = {
      ...setDef,
      mount(scene: Parameters<typeof setDef.mount>[0], gl: Parameters<typeof setDef.mount>[1], opts: Parameters<typeof setDef.mount>[2]) {
        const mounted = setDef.mount(scene, gl, opts);
        const fn = mounted.root?.userData?.setWeather;
        if (typeof fn === 'function') {
          setWeatherRef.current = (next: WorldWeather | null) => fn(next);
          fn(weatherRef.current);
        }
        return mounted;
      },
    };

    const start = async () => {
      try {
        const scene = await createSetScene({
          setId: wrappedSetDef.id,
          setDef: wrappedSetDef,
          scale: 0.5,
          antialias: true,
          shadow: 1024,
          frames: 300,
          actors: [],
          includeDefaultActors: false,
          onContextLost: () => {
            if (alive) setContextLost(true);
          },
        });
        if (!alive) {
          scene.dispose();
          return;
        }
        await scene.load();
        if (!alive) {
          scene.dispose();
          return;
        }

        const comp = createCompositor(scene, 0.5);
        sceneRef.current = scene;
        compositorRef.current = comp;

        host.innerHTML = '';
        comp.canvas.style.width = '100%';
        comp.canvas.style.height = '100%';
        comp.canvas.style.display = 'block';
        comp.canvas.style.objectFit = 'cover';
        host.appendChild(comp.canvas);
        setOverlayCam(cam0);
        setLoadedKey(previewKey);

        let lastTime = performance.now();
        let frame = 0;
        let lastOverlayPush = 0;

        const tick = (now: number) => {
          if (!alive) return;
          const dt = Math.min(0.08, Math.max(0.001, (now - lastTime) / 1000));
          lastTime = now;

          if (autoOrbitRef.current && pointersRef.current.size === 0) {
            orbitRef.current.yaw += dt * 0.35;
          }

          const cam = cameraFromOrbit(orbitRef.current, camBoxRef.current);
          comp.draw(frame % 300, {
            hour: hourRef.current,
            cam,
            subtitles: false,
          });

          if (now - lastOverlayPush > 50) {
            lastOverlayPush = now;
            setOverlayCam(cam);
          }

          frame += 1;
          rafId = requestAnimationFrame(tick);
        };
        rafId = requestAnimationFrame(tick);
      } catch (err) {
        if (alive) {
          setLoadError(err instanceof Error ? err.message : 'Failed to load world preview');
        }
      }
    };

    void start();

    return () => {
      alive = false;
      if (rafId) cancelAnimationFrame(rafId);
      setWeatherRef.current = null;
      compositorRef.current = null;
      if (sceneRef.current) {
        sceneRef.current.dispose();
        sceneRef.current = null;
      }
      if (host) {
        host.innerHTML = '';
      }
    };
  }, [setDef, previewKey]);

  const handleSelectWorld = (id: string) => {
    setContextLost(false);
    setLoadError(null);
    setPastedWorld(null);
    setSelectedId(id);
    setStillCamIdx(0);
    setPasteFeedback(null);
  };

  const handleSelectStillCam = (idx: number) => {
    const cam = setDef.stillCams[idx]?.cam;
    if (!cam) return;
    setStillCamIdx(idx);
    setAutoOrbit(false);
    orbitRef.current = orbitFromCamera(cam);
    setOverlayCam(cam);
  };

  // Pointer drag orbit + 2-finger pinch zoom (wheel zoom also supported on desktop)
  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    (e.currentTarget as HTMLDivElement).setPointerCapture(e.pointerId);
    pointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pointersRef.current.size === 2) {
      const pts = [...pointersRef.current.values()];
      pinchDistRef.current = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y);
    }
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const prev = pointersRef.current.get(e.pointerId);
    if (!prev) return;
    pointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });

    if (pointersRef.current.size === 2) {
      const pts = [...pointersRef.current.values()];
      const dist = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y);
      if (pinchDistRef.current && pinchDistRef.current > 0) {
        const delta = pinchDistRef.current - dist;
        orbitRef.current.dist = Math.max(
          1.4,
          Math.min(48, orbitRef.current.dist + delta * 0.03)
        );
      }
      pinchDistRef.current = dist;
      return;
    }

    const dx = e.clientX - prev.x;
    const dy = e.clientY - prev.y;
    orbitRef.current.yaw -= dx * 0.008;
    orbitRef.current.pitch = Math.max(
      -0.2,
      Math.min(1.15, orbitRef.current.pitch + dy * 0.006)
    );
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    pointersRef.current.delete(e.pointerId);
    if (pointersRef.current.size < 2) {
      pinchDistRef.current = null;
    }
  };

  const handleWheel = (e: React.WheelEvent<HTMLDivElement>) => {
    orbitRef.current.dist = Math.max(
      1.4,
      Math.min(48, orbitRef.current.dist + e.deltaY * 0.01)
    );
  };

  const handleTestPastedJson = () => {
    const trimmed = pasteText.trim();
    if (!trimmed) {
      setPasteFeedback({ ok: false, errorText: 'Paste a WorldDef JSON object first.', fixed: [], issues: [] });
      return;
    }
    let raw: unknown;
    try {
      raw = JSON.parse(trimmed);
    } catch {
      setPasteFeedback({ ok: false, errorText: 'Invalid JSON syntax.', fixed: [], issues: [] });
      return;
    }
    const res = checkWorld(raw);
    if (!res.ok || !res.world) {
      setPasteFeedback({
        ok: false,
        errorText: res.issues.map((i) => `[${i.code}] ${i.path}: ${i.message}`).join('\n'),
        fixed: res.fixed,
        issues: res.issues,
      });
      return;
    }
    setPasteFeedback({
      ok: true,
      fixed: res.fixed,
      issues: res.issues,
    });
    setStillCamIdx(0);
    setPastedWorld(res.world);
    setPreviewSeq((s) => s + 1);
  };

  const handlePreviewOverride = useCallback((def: WorldDef) => {
    setContextLost(false);
    setLoadError(null);
    setPastedWorld(def);
    setStillCamIdx(0);
    setPreviewSeq((s) => s + 1);
  }, []);

  const handleSaveCustomWorld = useCallback(
    async (def: WorldDef) => {
      const isBuiltin = BUILTIN_WORLDS.some((b) => b.id === def.id) || isBuiltinTemplate(def.id);
      const saveId = isBuiltin ? `${def.id.slice(0, 18)}_user` : def.id;
      const toSave: WorldDef = { ...def, id: saveId, source: 'user' };
      const added = await importUserWorldsToStore([toSave]);
      if (added.length > 0) {
        await reloadWorlds();
        setPastedWorld(null);
        setSelectedId(added[0].id);
        setStillCamIdx(0);
        setActiveTab('library');
        setPasteOpen(false);
      }
    },
    [reloadWorlds]
  );

  const handleSavePastedToLibrary = async () => {
    if (!pastedWorld) return;
    await handleSaveCustomWorld(pastedWorld);
  };

  const handleDeleteUserWorld = async (id: string) => {
    await removeUserWorldFromStore(id);
    const nextList = await hydrateLabWorlds();
    setWorlds(nextList);
    if (selectedId === id) {
      setSelectedId(sampleRoom.id);
      setStillCamIdx(0);
    }
  };

  const handleCopyJson = async () => {
    try {
      await navigator.clipboard.writeText(JSON.stringify(cleanWorld, null, 2));
      setCopyStatus('copied');
      window.setTimeout(() => setCopyStatus('idle'), 1800);
    } catch {
      // ignore clipboard block
    }
  };

  const handleSaveNote = async () => {
    await saveLabNote(`worlds:${cleanWorld.id}`, note);
    setNoteSaved(true);
    window.setTimeout(() => setNoteSaved(false), 1800);
  };

  const handleToggleStoryReady = async (target: WorldDef) => {
    if (target.source === 'builtin') return;
    const nextReady = !(target.storyReady === true);
    setStoryToggleBusy(target.id);
    try {
      const updated: WorldDef = { ...target, source: 'user', storyReady: nextReady };
      await importUserWorldsToStore([updated]);
      registerWorldSet(updated, { storyReady: nextReady });
      reloadWorlds();
    } finally {
      setStoryToggleBusy(null);
    }
  };

  const handleRunStoryTest = () => {
    setStoryTestRunning(true);
    setStoryTestResult(null);
    window.setTimeout(() => {
      try {
        registerBuiltinWorlds();
        if (cleanWorld.source !== 'builtin' && !isBuiltinSet(cleanWorld.id)) {
          const reg = registerWorldSet(cleanWorld, {
            storyReady: cleanWorld.storyReady === true,
          });
          if (!reg.ok) {
            setStoryTestResult({
              pass: false,
              setId: cleanWorld.id,
              tested: 0,
              passed: 0,
              failed: 1,
              firstIssue: reg.issues[0]?.message ?? 'World could not be registered for story test.',
              failures: [
                {
                  framing: '*',
                  move: '*',
                  error: reg.issues[0]?.message ?? 'Registration failed.',
                },
              ],
            });
            return;
          }
        } else if (pastedWorld && cleanWorld.source !== 'builtin') {
          setStoryTestResult({
            pass: false,
            setId: cleanWorld.id,
            tested: 0,
            passed: 0,
            failed: 1,
            firstIssue: `ID "${cleanWorld.id}" is reserved by a built-in set. Rename the id before running Story test.`,
            failures: [
              {
                framing: '*',
                move: '*',
                error: 'ID_RESERVED',
              },
            ],
          });
          return;
        }
        setStoryTestResult(runWorldCameraStoryTest(cleanWorld.id));
      } finally {
        setStoryTestRunning(false);
      }
    }, 10);
  };

  // Project anchors onto 2D viewport overlay
  const projectedAnchors = useMemo(() => {
    if (!showAnchors) return [];
    const w = 100;
    const h = (100 * 16) / 9;
    return cleanWorld.anchors.map((a, idx) => {
      const p = projectToScreen(
        overlayCam,
        [a.pos[0], a.pos[1], a.pos[2]],
        w,
        h
      );
      return {
        anchor: a,
        color: ANCHOR_COLORS[idx % ANCHOR_COLORS.length],
        leftPct: p.x,
        topPct: (p.y / h) * 100,
        visible: p.visible && p.x >= 0 && p.x <= 100 && p.y >= 0 && p.y <= h,
      };
    });
  }, [showAnchors, cleanWorld.anchors, overlayCam]);

  const allIssues = useMemo(
    () => [...checkResult.fixed, ...checkResult.issues],
    [checkResult.fixed, checkResult.issues]
  );

  return (
    <div className="max-w-5xl mx-auto space-y-5 pb-[calc(7rem+env(safe-area-inset-bottom))] sm:pb-12">
      <LabTopBar
        title="Worlds"
        subtitle={`${worlds.length} worlds · data-driven Blender-lite scenes`}
        backHref="/lab"
        backLabel="Back to Engine Lab"
        defaultPackKind="worlds"
        onPackChanged={reloadWorlds}
        extraAction={<CopyLabNotesButton prefix="worlds:" compact />}
      />

      <div className="grid grid-cols-1 lg:grid-cols-[340px_1fr] gap-5 items-start">
        {/* Left column: single WebGL viewport + controls */}
        <div className="space-y-3 lg:sticky lg:top-6">
          <div
            onPointerDown={handlePointerDown}
            onPointerMove={handlePointerMove}
            onPointerUp={handlePointerUp}
            onPointerCancel={handlePointerUp}
            onWheel={handleWheel}
            className="rounded-[22px] overflow-hidden bg-black/90 border border-[var(--jx-border)] relative aspect-[9/16] max-h-[540px] mx-auto w-full touch-none select-none cursor-grab active:cursor-grabbing"
          >
            <div ref={canvasHostRef} className={`w-full h-full pointer-events-none ${viewMode === 'map' ? 'invisible' : ''}`} />

            {viewMode === 'map' && (
              <div className="absolute inset-0 bg-[var(--jx-surface)] flex items-center justify-center p-2 pointer-events-auto">
                <canvas
                  ref={mapCanvasRef}
                  width={512}
                  height={512}
                  className="w-full max-w-full aspect-square rounded-xl border border-[var(--jx-border)] block"
                  aria-label={`Top-down map of ${cleanWorld.name}`}
                />
              </div>
            )}

            {viewMode === '3d' && showAnchors && !loading && !contextLost && !loadError && (
              <div className="absolute inset-0 pointer-events-none overflow-hidden">
                {projectedAnchors.map(({ anchor, color, leftPct, topPct, visible }) =>
                  visible ? (
                    <div
                      key={anchor.id}
                      style={{ left: `${leftPct}%`, top: `${topPct}%` }}
                      className="absolute -translate-x-1/2 -translate-y-full flex flex-col items-center"
                    >
                      <span
                        style={{ backgroundColor: color }}
                        className="px-1.5 py-0.5 rounded-md text-[10px] font-semibold text-white shadow whitespace-nowrap"
                      >
                        {anchor.label}
                      </span>
                      <span
                        style={{ backgroundColor: color }}
                        className="w-2.5 h-2.5 rounded-full border-2 border-white shadow mt-0.5"
                      />
                    </div>
                  ) : null
                )}
              </div>
            )}

            {viewMode === '3d' && loading && (
              <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 bg-black/60 text-white text-xs">
                <RefreshCw className="w-5 h-5 animate-spin" />
                <span>Building world geometry…</span>
              </div>
            )}

            {viewMode === '3d' && (contextLost || loadError) && (
              <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 p-4 bg-black/80 text-white text-center">
                <AlertTriangle className="w-6 h-6 text-amber-400" />
                <p className="text-xs leading-[1.5]">
                  {contextLost ? 'WebGL context lost on this device.' : loadError}
                </p>
                <button
                  type="button"
                  onClick={() => {
                    setContextLost(false);
                    setLoadError(null);
                    setRetrySeq((s) => s + 1);
                  }}
                  className="min-h-[44px] px-4 rounded-xl jexra-gradient text-xs font-semibold"
                >
                  Retry preview
                </button>
              </div>
            )}

          </div>

          {/* Caption & controls strictly below the 3D viewport */}
          <div className="rounded-2xl bg-[var(--jx-surface)] border border-[var(--jx-border)] p-3 space-y-2.5">
            <div className="flex items-center justify-between gap-2 pb-1.5 border-b border-[var(--jx-border)]">
              <div className="min-w-0">
                <div className="text-sm font-display font-bold text-[var(--jx-text)] truncate">
                  {cleanWorld.name}
                </div>
                <div className="flex flex-wrap items-center gap-1 mt-1">
                  <span className="rounded-md px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide bg-[var(--jx-surface-2)] border border-[var(--jx-border)] text-[var(--jx-text-2)]">
                    {cleanWorld.source}
                  </span>
                  {(cleanWorld.source === 'builtin' || cleanWorld.storyReady) && (
                    <span className="rounded-md px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide bg-emerald-500/12 border border-emerald-500/35 text-emerald-700 dark:text-emerald-300">
                      STORY
                    </span>
                  )}
                  <span className="rounded-md px-1.5 py-0.5 text-[10px] font-semibold inline-flex items-center gap-1 bg-[var(--jx-surface-2)] border border-[var(--jx-border)] text-[var(--jx-text-2)]">
                    {isWorldIndoor(cleanWorld) ? (
                      <Home className="w-2.5 h-2.5" />
                    ) : (
                      <Trees className="w-2.5 h-2.5" />
                    )}
                    {isWorldIndoor(cleanWorld) ? 'Indoor' : 'Outdoor'}
                  </span>
                </div>
              </div>
              <span className="text-[11px] text-[var(--jx-text-3)] shrink-0">
                Drag · Pinch
              </span>
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              <Sun className="w-3.5 h-3.5 text-[var(--jx-text-2)] mr-0.5" />
              {cleanWorld.hours.map((h) => (
                <button
                  key={h}
                  type="button"
                  onClick={() => setHour(h)}
                  className={`min-h-[36px] px-2.5 rounded-lg text-xs font-semibold capitalize border transition-colors inline-flex items-center gap-1 ${
                    activeHour === h
                      ? 'jexra-gradient border-transparent'
                      : 'bg-[var(--jx-surface-2)] border-[var(--jx-border)] text-[var(--jx-text-2)]'
                  }`}
                >
                  <HourIcon hour={h} />
                  <span>{h}</span>
                </button>
              ))}
              <button
                type="button"
                onClick={() => setAutoOrbit((v) => !v)}
                className={`ml-auto min-h-[36px] px-2.5 rounded-lg text-xs font-semibold border inline-flex items-center gap-1 ${
                  autoOrbit
                    ? 'border-[var(--jx-accent)] bg-[var(--jx-accent)]/12 text-[var(--jx-accent)]'
                    : 'bg-[var(--jx-surface-2)] border-[var(--jx-border)] text-[var(--jx-text-2)]'
                }`}
              >
                <Orbit className="w-3.5 h-3.5" />
                <span>Orbit</span>
              </button>
              <button
                type="button"
                onClick={() => setViewMode((v) => (v === '3d' ? 'map' : '3d'))}
                className={`min-h-[36px] px-2.5 rounded-lg text-xs font-semibold border inline-flex items-center gap-1 ${
                  viewMode === 'map'
                    ? 'border-[var(--jx-accent)] bg-[var(--jx-accent)]/12 text-[var(--jx-accent)]'
                    : 'bg-[var(--jx-surface-2)] border-[var(--jx-border)] text-[var(--jx-text-2)]'
                }`}
              >
                <MapIcon className="w-3.5 h-3.5" />
                <span>Map</span>
              </button>
              <button
                type="button"
                onClick={() => setShowAnchors((v) => !v)}
                className={`min-h-[36px] px-2.5 rounded-lg text-xs font-semibold border inline-flex items-center gap-1 ${
                  showAnchors
                    ? 'border-[var(--jx-accent)] bg-[var(--jx-accent)]/12 text-[var(--jx-accent)]'
                    : 'bg-[var(--jx-surface-2)] border-[var(--jx-border)] text-[var(--jx-text-2)]'
                }`}
              >
                <MapPin className="w-3.5 h-3.5" />
                <span>Anchors</span>
              </button>
            </div>

            {/* Live weather chips */}
            <div className="flex flex-wrap items-center gap-1.5 pt-1 border-t border-[var(--jx-border)]">
              <Cloud className="w-3.5 h-3.5 text-[var(--jx-text-2)] mr-0.5" />
              {WORLD_WEATHERS.map((w) => (
                <button
                  key={w}
                  type="button"
                  onClick={() => setWeather(w)}
                  className={`min-h-[34px] px-2.5 rounded-lg text-xs font-medium border inline-flex items-center gap-1 transition-colors ${
                    weather === w
                      ? 'border-[var(--jx-accent)] bg-[var(--jx-accent)]/12 text-[var(--jx-accent)] font-semibold'
                      : 'bg-[var(--jx-surface-2)] border-[var(--jx-border)] text-[var(--jx-text-2)]'
                  }`}
                >
                  <WeatherIcon weather={w} />
                  <span>{weatherLabel(w)}</span>
                </button>
              ))}
            </div>

            {/* Still cam switcher + Story test */}
            <div className="flex flex-wrap items-center gap-1.5 pt-1 border-t border-[var(--jx-border)]">
              <Camera className="w-3.5 h-3.5 text-[var(--jx-text-2)] mr-0.5" />
              {setDef.stillCams.map((sc, idx) => (
                <button
                  key={sc.id}
                  type="button"
                  onClick={() => handleSelectStillCam(idx)}
                  className={`min-h-[36px] px-2.5 rounded-lg text-xs font-medium border ${
                    activeStillCamIdx === idx && !autoOrbit
                      ? 'border-[var(--jx-accent)] bg-[var(--jx-accent)]/12 text-[var(--jx-accent)]'
                      : 'bg-[var(--jx-surface-2)] border-[var(--jx-border)] text-[var(--jx-text-2)]'
                  }`}
                >
                  {sc.label}
                </button>
              ))}
              <button
                type="button"
                disabled={storyTestRunning}
                onClick={handleRunStoryTest}
                className="ml-auto min-h-[36px] px-3 rounded-lg text-xs font-semibold border border-[var(--jx-border)] bg-[var(--jx-surface-2)] text-[var(--jx-text)] hover:border-[var(--jx-accent)]/60 inline-flex items-center gap-1.5 disabled:opacity-60"
              >
                <Play className="w-3.5 h-3.5 text-[var(--jx-accent)]" />
                <span>{storyTestRunning ? 'Testing…' : 'Story test'}</span>
              </button>
            </div>

            {storyTestResult && (
              <div
                className={`rounded-xl border px-3 py-2 text-xs space-y-1 ${
                  storyTestResult.pass
                    ? 'border-emerald-500/35 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                    : 'border-red-500/35 bg-red-500/10 text-red-600 dark:text-red-300'
                }`}
              >
                <div className="font-semibold flex items-center justify-between gap-2">
                  <span>
                    Camera story test: {storyTestResult.passed} / {storyTestResult.tested} passed
                  </span>
                  <span className="font-mono text-[10px]">
                    {storyTestResult.pass ? 'PASS' : `${storyTestResult.failed} FAIL`}
                  </span>
                </div>
                {storyTestResult.firstIssue && (
                  <div className="font-mono text-[11px] opacity-90 break-words">
                    {storyTestResult.firstIssue}
                  </div>
                )}
              </div>
            )}
          </div>
        </div>

        {/* Right column: tabs + Worlds list, stats, anchor info, JSON tester, notes */}
        <div className="space-y-4">
          <div className="flex flex-wrap gap-1.5 p-1.5 rounded-2xl bg-[var(--jx-surface)] border border-[var(--jx-border)]">
            {[
              { id: 'library', label: 'Library', Icon: Layers },
              { id: 'templates', label: 'Templates', Icon: LayoutTemplate },
              { id: 'generators', label: 'Generators', Icon: Boxes },
              { id: 'quality', label: 'Quality', Icon: Sparkles },
              { id: 'patch', label: 'Patch', Icon: Wrench },
            ].map(({ id, label, Icon }) => (
              <button
                key={id}
                type="button"
                onClick={() => setActiveTab(id as 'library' | 'templates' | 'generators' | 'quality' | 'patch')}
                className={`flex-1 min-w-[78px] min-h-[38px] px-2.5 rounded-xl text-xs font-semibold inline-flex items-center justify-center gap-1.5 transition-colors ${
                  activeTab === id
                    ? 'jexra-gradient'
                    : 'text-[var(--jx-text-2)] hover:text-[var(--jx-text)]'
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                <span>{label}</span>
              </button>
            ))}
          </div>

          {activeTab === 'templates' && (
            <WorldsTemplatesTab
              onOpenIn3D={(def) => {
                setViewMode('3d');
                handlePreviewOverride(def);
                setActiveTab('library');
              }}
              onDuplicateWorld={handleSaveCustomWorld}
            />
          )}

          {activeTab === 'generators' && (
            <WorldsGeneratorsTab
              onPreviewWorld={handlePreviewOverride}
              onSaveWorld={handleSaveCustomWorld}
            />
          )}

          {activeTab === 'quality' && (
            <WorldsQualityTab
              world={cleanWorld}
              onPreviewWorld={handlePreviewOverride}
              onSaveWorld={handleSaveCustomWorld}
            />
          )}

          {activeTab === 'patch' && (
            <WorldsPatchTab
              world={cleanWorld}
              onPreviewWorld={handlePreviewOverride}
              onSaveWorld={handleSaveCustomWorld}
            />
          )}

          {activeTab === 'library' && (
          <>
          {/* World picker grid */}
          <section className="rounded-[20px] bg-[var(--jx-surface)] border border-[var(--jx-border)] p-4 space-y-3">
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <h2 className="text-sm font-display font-bold text-[var(--jx-text)]">
                Available Worlds
              </h2>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => void handleCopyJson()}
                  className="min-h-[38px] px-3 rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] text-xs font-semibold text-[var(--jx-text)] inline-flex items-center gap-1.5 hover:border-[var(--jx-accent)]/50"
                >
                  <ClipboardCopy className="w-3.5 h-3.5" />
                  <span>{copyStatus === 'copied' ? 'Copied JSON' : 'Copy JSON'}</span>
                </button>
                <button
                  type="button"
                  onClick={() => setPasteOpen((v) => !v)}
                  className={`min-h-[38px] px-3 rounded-xl text-xs font-semibold inline-flex items-center gap-1.5 border ${
                    pasteOpen
                      ? 'jexra-gradient border-transparent'
                      : 'bg-[var(--jx-surface-2)] border-[var(--jx-border)] text-[var(--jx-text)]'
                  }`}
                >
                  <Code2 className="w-3.5 h-3.5" />
                  <span>Paste WorldDef JSON</span>
                </button>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              {worlds.map((w) => {
                const isSelected = !pastedWorld && cleanWorld.id === w.id;
                const isBuiltin = w.source === 'builtin';
                const storyEnabled = isBuiltin || w.storyReady === true;
                const indoor = isWorldIndoor(w);
                return (
                  <div
                    key={w.id}
                    className={`rounded-2xl border p-3 flex flex-col gap-2 transition-colors ${
                      isSelected
                        ? 'border-[var(--jx-accent)] bg-[var(--jx-accent)]/8'
                        : 'border-[var(--jx-border)] bg-[var(--jx-surface-2)]'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <button
                        type="button"
                        onClick={() => handleSelectWorld(w.id)}
                        className="text-left flex-1 min-w-0"
                      >
                        <div className="text-sm font-display font-bold text-[var(--jx-text)] truncate">
                          {w.name}
                        </div>
                        <div className="text-[11px] font-mono text-[var(--jx-text-3)]">
                          {w.id}
                        </div>
                      </button>
                      {!isBuiltin && (
                        <button
                          type="button"
                          onClick={() => void handleDeleteUserWorld(w.id)}
                          aria-label={`Delete ${w.name}`}
                          className="p-1.5 rounded-lg text-[var(--jx-text-3)] hover:text-red-500 shrink-0"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>

                    {/* Badges under title */}
                    <div className="flex flex-wrap items-center gap-1">
                      <span className="rounded-md px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide bg-[var(--jx-surface)] border border-[var(--jx-border)] text-[var(--jx-text-2)]">
                        {isBuiltin ? 'BUILTIN' : w.source === 'ai' ? 'AI' : 'USER'}
                      </span>
                      {storyEnabled && (
                        <span className="rounded-md px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide bg-emerald-500/12 border border-emerald-500/35 text-emerald-700 dark:text-emerald-300">
                          STORY
                        </span>
                      )}
                      <span className="rounded-md px-1.5 py-0.5 text-[10px] font-semibold inline-flex items-center gap-1 bg-[var(--jx-surface)] border border-[var(--jx-border)] text-[var(--jx-text-2)]">
                        {indoor ? <Home className="w-2.5 h-2.5" /> : <Trees className="w-2.5 h-2.5" />}
                        {indoor ? 'Indoor' : 'Outdoor'}
                      </span>
                      <span className="rounded-md px-1.5 py-0.5 text-[10px] inline-flex items-center gap-1 bg-[var(--jx-surface)] border border-[var(--jx-border)] text-[var(--jx-text-2)]">
                        {w.hours.map((h) => (
                          <span key={h} title={h} className="inline-flex">
                            <HourIcon hour={h} />
                          </span>
                        ))}
                      </span>
                    </div>

                    <button
                      type="button"
                      onClick={() => handleSelectWorld(w.id)}
                      className="text-left text-xs text-[var(--jx-text-2)] leading-[1.45] line-clamp-2"
                    >
                      {w.blurb}
                    </button>

                    {/* Allow in stories toggle */}
                    <div className="flex items-center justify-between gap-2 pt-1.5 border-t border-[var(--jx-border)]/60">
                      <span className="text-[11px] font-medium text-[var(--jx-text-2)] inline-flex items-center gap-1">
                        {isBuiltin && <Lock className="w-3 h-3 text-[var(--jx-text-3)]" />}
                        Allow in stories
                      </span>
                      <button
                        type="button"
                        role="switch"
                        aria-checked={storyEnabled}
                        aria-label={`Allow ${w.name} in stories`}
                        disabled={isBuiltin || storyToggleBusy === w.id}
                        onClick={() => void handleToggleStoryReady(w)}
                        className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full border transition-colors ${
                          storyEnabled
                            ? 'bg-emerald-500 border-emerald-600'
                            : 'bg-[var(--jx-surface)] border-[var(--jx-border)]'
                        } ${isBuiltin ? 'opacity-75 cursor-not-allowed' : 'cursor-pointer'}`}
                      >
                        <span
                          className={`inline-block h-3.5 w-3.5 rounded-full bg-white shadow transition-transform ${
                            storyEnabled ? 'translate-x-4' : 'translate-x-0.5'
                          }`}
                        />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          </section>

          {/* Paste WorldDef JSON Tester */}
          {pasteOpen && (
            <section className="rounded-[20px] bg-[var(--jx-surface)] border border-[var(--jx-accent)]/40 p-4 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-sm font-display font-bold text-[var(--jx-text)]">
                  Test / Paste WorldDef JSON (local only)
                </h3>
                {pastedWorld && (
                  <button
                    type="button"
                    onClick={() => void handleSavePastedToLibrary()}
                    className="min-h-[38px] px-3 rounded-xl jexra-gradient text-xs font-semibold inline-flex items-center gap-1.5"
                  >
                    <Save className="w-3.5 h-3.5" />
                    <span>Save to local library</span>
                  </button>
                )}
              </div>
              <textarea
                value={pasteText}
                onChange={(e) => setPasteText(e.target.value)}
                rows={7}
                placeholder='Paste a WorldDef v1 JSON object here…'
                className="w-full rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] p-3 text-xs font-mono text-[var(--jx-text)] focus:outline-none focus:ring-2 focus:ring-[var(--jx-accent)]"
              />
              <div className="flex items-center gap-2 flex-wrap">
                <button
                  type="button"
                  onClick={handleTestPastedJson}
                  className="min-h-[40px] px-4 rounded-xl jexra-gradient text-xs font-semibold"
                >
                  Validate &amp; preview
                </button>
                {pastedWorld && (
                  <button
                    type="button"
                    onClick={() => {
                      setPastedWorld(null);
                      setPasteFeedback(null);
                    }}
                    className="min-h-[40px] px-3 rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] text-xs font-semibold text-[var(--jx-text-2)]"
                  >
                    Exit preview
                  </button>
                )}
              </div>
              {pasteFeedback && (
                <div
                  className={`rounded-xl border p-3 text-xs space-y-1 ${
                    pasteFeedback.ok
                      ? 'border-emerald-500/35 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                      : 'border-red-500/35 bg-red-500/10 text-red-600 dark:text-red-300'
                  }`}
                >
                  {pasteFeedback.ok ? (
                    <div className="font-semibold flex items-center gap-1.5">
                      <CheckCircle2 className="w-4 h-4 shrink-0" />
                      <span>
                        Valid WorldDef previewing live
                        {pasteFeedback.fixed.length > 0
                          ? ` (${pasteFeedback.fixed.length} auto-repair${pasteFeedback.fixed.length === 1 ? '' : 's'} applied)`
                          : ''}
                        .
                      </span>
                    </div>
                  ) : (
                    <pre className="whitespace-pre-wrap font-mono text-[11px] leading-[1.5]">
                      {pasteFeedback.errorText}
                    </pre>
                  )}
                </div>
              )}
            </section>
          )}

          {/* Budget stats + check issues */}
          <section className="rounded-[20px] bg-[var(--jx-surface)] border border-[var(--jx-border)] p-4 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-sm font-display font-bold text-[var(--jx-text)]">
                Phone Budgets &amp; Geometry Stats
              </h3>
              <span className="text-[11px] font-mono text-[var(--jx-text-3)]">
                {cleanWorld.bounds.x[0]}..{cleanWorld.bounds.x[1]} m × {cleanWorld.bounds.z[0]}..{cleanWorld.bounds.z[1]} m
              </span>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
              <div className={`rounded-xl border px-3 py-2 ${budgetTone(checkResult.stats.pieces, WORLD_LIMITS.maxPieces)}`}>
                <div className="text-[10px] uppercase tracking-wide opacity-80">Pieces</div>
                <div className="text-sm font-bold tabular-nums">
                  {checkResult.stats.pieces} / {WORLD_LIMITS.maxPieces}
                </div>
              </div>
              <div className={`rounded-xl border px-3 py-2 ${budgetTone(checkResult.stats.triangles, WORLD_LIMITS.maxTriangles)}`}>
                <div className="text-[10px] uppercase tracking-wide opacity-80">Triangles</div>
                <div className="text-sm font-bold tabular-nums">
                  {checkResult.stats.triangles.toLocaleString()}
                </div>
              </div>
              <div className={`rounded-xl border px-3 py-2 ${budgetTone(checkResult.stats.draws, WORLD_LIMITS.maxDraws)}`}>
                <div className="text-[10px] uppercase tracking-wide opacity-80">Draws</div>
                <div className="text-sm font-bold tabular-nums">
                  {checkResult.stats.draws} / {WORLD_LIMITS.maxDraws}
                </div>
              </div>
              <div className={`rounded-xl border px-3 py-2 ${budgetTone(checkResult.stats.materials, WORLD_LIMITS.maxMaterials)}`}>
                <div className="text-[10px] uppercase tracking-wide opacity-80">Materials</div>
                <div className="text-sm font-bold tabular-nums">
                  {checkResult.stats.materials} / {WORLD_LIMITS.maxMaterials}
                </div>
              </div>
              <div className={`rounded-xl border px-3 py-2 ${budgetTone(checkResult.stats.lights, WORLD_LIMITS.maxRealLights)}`}>
                <div className="text-[10px] uppercase tracking-wide opacity-80">Lights</div>
                <div className="text-sm font-bold tabular-nums">
                  {checkResult.stats.lights} / {WORLD_LIMITS.maxRealLights}
                </div>
              </div>
              {(() => {
                const waterCount = countWorldNodesByType(cleanWorld.nodes, 'water');
                const backdropCount = countWorldNodesByType(cleanWorld.nodes, 'backdrop');
                return (
                  <>
                    <div className={`rounded-xl border px-3 py-2 ${budgetTone(waterCount, WORLD_LIMITS.maxWater)}`}>
                      <div className="text-[10px] uppercase tracking-wide opacity-80">Water</div>
                      <div className="text-sm font-bold tabular-nums">
                        {waterCount} / {WORLD_LIMITS.maxWater}
                      </div>
                    </div>
                    <div className={`rounded-xl border px-3 py-2 ${budgetTone(backdropCount, WORLD_LIMITS.maxBackdrop)}`}>
                      <div className="text-[10px] uppercase tracking-wide opacity-80">Backdrop</div>
                      <div className="text-sm font-bold tabular-nums">
                        {backdropCount} / {WORLD_LIMITS.maxBackdrop}
                      </div>
                    </div>
                  </>
                );
              })()}
            </div>

            {allIssues.length > 0 && (
              <div className="space-y-1.5 pt-2 border-t border-[var(--jx-border)]">
                {allIssues.map((iss, idx) => (
                  <div
                    key={`${iss.code}-${idx}`}
                    className={`rounded-xl px-3 py-2 text-xs border ${
                      iss.severity === 'error'
                        ? 'border-red-500/35 bg-red-500/10 text-red-600 dark:text-red-300'
                        : iss.severity === 'fix'
                          ? 'border-sky-500/35 bg-sky-500/10 text-sky-700 dark:text-sky-300'
                          : 'border-amber-500/35 bg-amber-500/10 text-amber-700 dark:text-amber-300'
                    }`}
                  >
                    <span className="font-mono font-semibold mr-1.5">[{iss.code}]</span>
                    <span>{iss.message}</span>
                  </div>
                ))}
              </div>
            )}
          </section>

          {/* Anchors & Camera Box */}
          <section className="rounded-[20px] bg-[var(--jx-surface)] border border-[var(--jx-border)] p-4 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-sm font-display font-bold text-[var(--jx-text)] flex items-center gap-1.5">
                <Compass className="w-4 h-4 text-[var(--jx-accent)]" />
                <span>Character Anchors ({cleanWorld.anchors.length})</span>
              </h3>
              <span className="text-[11px] font-mono text-[var(--jx-text-3)]">
                Cam Y [{camBox.min[1].toFixed(1)}, {camBox.max[1].toFixed(1)}] m
              </span>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              {cleanWorld.anchors.map((a, idx) => (
                <div
                  key={a.id}
                  className="rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] px-3 py-2 flex items-center justify-between gap-2 text-xs"
                >
                  <div className="flex items-center gap-2 min-w-0">
                    <span
                      style={{ backgroundColor: ANCHOR_COLORS[idx % ANCHOR_COLORS.length] }}
                      className="w-2.5 h-2.5 rounded-full shrink-0"
                    />
                    <span className="font-semibold text-[var(--jx-text)] truncate">{a.label}</span>
                  </div>
                  <span className="font-mono text-[11px] text-[var(--jx-text-3)] shrink-0">
                    ({a.pos[0].toFixed(1)}, {a.pos[1].toFixed(1)}, {a.pos[2].toFixed(1)})
                  </span>
                </div>
              ))}
            </div>
          </section>

          {/* Local review note */}
          <section className="rounded-[20px] bg-[var(--jx-surface)] border border-[var(--jx-border)] p-4 space-y-2.5">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-display font-bold text-[var(--jx-text)]">
                Review Notes ({cleanWorld.id})
              </h3>
              {noteSaved && (
                <span className="text-xs text-emerald-500 font-semibold">Saved</span>
              )}
            </div>
            <textarea
              value={note}
              onChange={(e) => setNote(e.target.value)}
              rows={2}
              placeholder="Write visual or framing notes for this world…"
              className="w-full rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] p-3 text-xs text-[var(--jx-text)] focus:outline-none focus:ring-2 focus:ring-[var(--jx-accent)]"
            />
            <button
              type="button"
              onClick={() => void handleSaveNote()}
              className="min-h-[40px] px-4 rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] text-xs font-semibold text-[var(--jx-text)] hover:border-[var(--jx-accent)]/50"
            >
              Save note
            </button>
          </section>
          </>
          )}
        </div>
      </div>
    </div>
  );
}

export function WorldsLibrary() {
  return (
    <LabOwnerGate>
      <WorldsLibraryInner />
    </LabOwnerGate>
  );
}
