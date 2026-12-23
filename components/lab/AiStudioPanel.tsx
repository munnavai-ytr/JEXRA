'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Box,
  Check,
  CheckCircle2,
  ClipboardCopy,
  KeyRound,
  Layers,
  Loader2,
  Map as MapIcon,
  Palette as PaletteIcon,
  Play,
  RefreshCw,
  Save,
  Sparkles,
  Square,
  Star,
} from 'lucide-react';
import { createCompositor, type Compositor } from '@/lib/shortkit/engine/compose';
import { createSetScene } from '@/lib/shortkit/engine/scenes/setScene';
import { registerWorldSet } from '@/lib/shortkit/engine/sets/registry';
import { worldToSetDef } from '@/lib/shortkit/engine/sets/worldSet';
import type { PropDef } from '@/lib/shortkit/library/props/types';
import {
  BUILTIN_TEMPLATES,
  drawWorldMap,
  expandWorld,
  scoreWorld,
  type Palette,
  type WorldDef,
  type WorldHour,
} from '@/lib/shortkit/library/worlds';
import {
  STUDIO_PALETTE_EXAMPLE,
  STUDIO_PROP_EXAMPLES,
  STUDIO_WORLD_EXAMPLES,
  checkPaletteHarmony,
  checkPropLookRules,
  createPalette,
  createProp,
  recipeToWorld,
  resolvePlace,
  type CreatePaletteResult,
  type CreatePropResult,
  type ResolvePlaceResult,
  type StudioLibrary,
  type StudioLlm,
  type StudioProgress,
  type StudioStage,
} from '@/lib/shortkit/studio';
import { LabOwnerGate } from './LabOwnerGate';
import { LabTopBar } from './LabTopBar';

type StudioTab = 'world' | 'prop' | 'palette';
type WorldModeChoice = 'auto' | 'customise' | 'compose';

export interface AiStudioPanelProps {
  llm: StudioLlm | null;
  library: StudioLibrary;
  isAiReady: boolean;
  aiStatusLabel: string;
  modelLabel?: string;
  onOpenKeyPicker?: () => void;
  onOpenModelPicker?: () => void;
  mapError?: (err: unknown) => string;
}

const STAGE_LABELS: Record<StudioStage, string> = {
  match: 'Matching templates',
  plan: 'Planning layout',
  compose: 'Building recipe',
  validate: 'Checking rules',
  repair: 'Auto-repairing',
  improve: 'Polishing quality',
  done: 'Complete',
  fallback: 'Fallback applied',
};

const PALETTE_COLOR_ROLES: readonly (keyof Omit<Palette, 'id' | 'name'>)[] = [
  'base',
  'base2',
  'trim',
  'roof',
  'accent',
  'accent2',
  'ground',
  'ground2',
  'foliage',
  'foliage2',
  'wood',
  'metal',
  'glass',
  'glow',
  'sky',
];

function QualityRing({ score }: { score: number }) {
  const clamped = Math.max(0, Math.min(100, Math.round(score)));
  const color =
    clamped >= 80 ? '#22c55e' : clamped >= 60 ? '#f59e0b' : '#ef4444';
  const r = 24;
  const c = 2 * Math.PI * r;
  const offset = c * (1 - clamped / 100);
  return (
    <div className="relative w-16 h-16 shrink-0 flex items-center justify-center">
      <svg className="w-16 h-16 -rotate-90" viewBox="0 0 60 60" aria-hidden="true">
        <circle cx="30" cy="30" r={r} fill="none" stroke="rgba(255,255,255,0.1)" strokeWidth="5" />
        <circle
          cx="30"
          cy="30"
          r={r}
          fill="none"
          stroke={color}
          strokeWidth="5"
          strokeDasharray={c}
          strokeDashoffset={offset}
          strokeLinecap="round"
        />
      </svg>
      <span className="absolute text-sm font-bold text-[var(--jx-text)]">{clamped}</span>
    </div>
  );
}

function WorldMapCanvas({ world }: { world: WorldDef }) {
  const ref = useRef<HTMLCanvasElement | null>(null);
  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const size = 360;
    canvas.width = size;
    canvas.height = size;
    const expanded = expandWorld(world);
    drawWorldMap(ctx as unknown as Parameters<typeof drawWorldMap>[0], expanded, world, {
      size,
      showAnchors: true,
      showCams: true,
      showGrid: true,
    });
  }, [world]);
  return (
    <canvas
      ref={ref}
      className="w-full h-auto rounded-xl border border-[var(--jx-border)] bg-[#0f172a]"
      aria-label={`Top-down map of ${world.name}`}
    />
  );
}

function SingleWebGlWorldPreview({ world }: { world: WorldDef }) {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const [webglError, setWebglError] = useState<string | null>(null);

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    let alive = true;
    let raf = 0;
    let sceneDispose: (() => void) | null = null;

    const start = async () => {
      try {
        const setDef = worldToSetDef(world);
        registerWorldSet(world, { storyReady: world.storyReady === true });
        const scene = await createSetScene({
          setId: setDef.id,
          setDef,
          scale: 0.5,
          antialias: true,
          shadow: 1024,
          frames: 300,
          actors: [],
          includeDefaultActors: false,
          onContextLost: () => {
            if (alive) setWebglError('3D preview context was lost.');
          },
        });
        sceneDispose = () => scene.dispose();
        if (!alive) {
          scene.dispose();
          return;
        }
        await scene.load();
        if (!alive) {
          scene.dispose();
          return;
        }
        const comp: Compositor = createCompositor(scene, 0.5);

        host.innerHTML = '';
        comp.canvas.style.width = '100%';
        comp.canvas.style.height = 'auto';
        comp.canvas.style.display = 'block';
        comp.canvas.style.borderRadius = '0.75rem';
        host.appendChild(comp.canvas);

        const hour = world.hours[0] ?? 'afternoon';
        const cam = setDef.stillCams[0]?.cam;
        let frame = 0;
        const tick = () => {
          if (!alive) return;
          comp.draw(frame % 300, {
            hour,
            cam,
            subtitles: false,
          });
          frame += 1;
          raf = requestAnimationFrame(tick);
        };
        raf = requestAnimationFrame(tick);
      } catch {
        if (alive) setWebglError('3D preview unavailable on this device.');
      }
    };

    void start();

    return () => {
      alive = false;
      if (raf) cancelAnimationFrame(raf);
      try {
        sceneDispose?.();
      } catch {
        // ignore
      }
    };
  }, [world]);

  if (webglError) {
    return (
      <div className="rounded-xl border border-[var(--jx-border)] bg-[var(--jx-surface-2)] p-4 text-xs text-[var(--jx-text-2)]">
        {webglError}
      </div>
    );
  }

  return (
    <div
      ref={hostRef}
      className="w-full min-h-[200px] rounded-xl overflow-hidden border border-[var(--jx-border)] bg-black"
      aria-label={`3D preview of ${world.name}`}
    />
  );
}

function PaletteScenePreview({ palette }: { palette: Palette }) {
  return (
    <div
      className="relative w-full h-36 rounded-xl overflow-hidden border border-[var(--jx-border)]"
      style={{ backgroundColor: palette.sky }}
      aria-label={`Preview scene for palette ${palette.name}`}
    >
      {/* Distant foliage / hills */}
      <div
        className="absolute bottom-10 left-0 right-0 h-14 rounded-t-[40%]"
        style={{ backgroundColor: palette.foliage2 }}
      />
      {/* Ground layers */}
      <div
        className="absolute bottom-0 left-0 right-0 h-12"
        style={{ backgroundColor: palette.ground }}
      />
      <div
        className="absolute bottom-0 left-0 right-0 h-4"
        style={{ backgroundColor: palette.ground2 }}
      />
      {/* House */}
      <div className="absolute bottom-8 left-1/2 -translate-x-1/2 w-32 flex flex-col items-center">
        <div
          className="w-36 h-7 rounded-t-lg border-b-2"
          style={{ backgroundColor: palette.roof, borderColor: palette.trim }}
        />
        <div
          className="w-28 h-16 flex items-end justify-center gap-2 pb-0 border-x-2"
          style={{ backgroundColor: palette.base, borderColor: palette.trim }}
        >
          <div
            className="w-6 h-10 rounded-t"
            style={{ backgroundColor: palette.accent }}
          />
          <div
            className="w-6 h-6 mb-4 rounded border-2"
            style={{ backgroundColor: palette.glow, borderColor: palette.trim }}
          />
          <div
            className="w-5 h-5 mb-4 rounded border-2"
            style={{ backgroundColor: palette.glass, borderColor: palette.metal }}
          />
        </div>
      </div>
      {/* Side tree */}
      <div className="absolute bottom-9 right-8 flex flex-col items-center">
        <div className="w-10 h-10 rounded-full" style={{ backgroundColor: palette.foliage }} />
        <div className="w-2.5 h-5" style={{ backgroundColor: palette.wood }} />
      </div>
      {/* Accent sign/post */}
      <div className="absolute bottom-9 left-8 flex flex-col items-center">
        <div className="w-5 h-4 rounded-sm" style={{ backgroundColor: palette.accent2 }} />
        <div className="w-1.5 h-6" style={{ backgroundColor: palette.metal }} />
      </div>
      {/* Secondary wall block */}
      <div
        className="absolute bottom-9 left-14 w-10 h-12 rounded-t border-t-2"
        style={{ backgroundColor: palette.base2, borderColor: palette.trim }}
      />
    </div>
  );
}

export function AiStudioPanel({
  llm,
  library,
  isAiReady,
  aiStatusLabel,
  modelLabel,
  onOpenKeyPicker,
  onOpenModelPicker,
  mapError,
}: AiStudioPanelProps) {
  const [tab, setTab] = useState<StudioTab>('world');
  const [description, setDescription] = useState('');
  const [modeChoice, setModeChoice] = useState<WorldModeChoice>('auto');
  const [baseTemplateId, setBaseTemplateId] = useState<string>(BUILTIN_TEMPLATES[0]?.id ?? 'home_living');
  const [indoorHint, setIndoorHint] = useState<'auto' | 'indoor' | 'outdoor'>('auto');
  const [hourHint, setHourHint] = useState<'' | WorldHour>('');

  const [running, setRunning] = useState(false);
  const [stages, setStages] = useState<StudioProgress[]>([]);
  const [streamChars, setStreamChars] = useState(0);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [statusNotice, setStatusNotice] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [show3D, setShow3D] = useState(false);
  const [demoCursor, setDemoCursor] = useState(0);

  const [worldResult, setWorldResult] = useState<ResolvePlaceResult | null>(null);
  const [propResult, setPropResult] = useState<CreatePropResult | null>(null);
  const [paletteResult, setPaletteResult] = useState<CreatePaletteResult | null>(null);

  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    return () => {
      abortRef.current?.abort();
    };
  }, []);

  const worldQuality = useMemo(() => {
    if (!worldResult) return null;
    return worldResult.studioResult?.quality ?? scoreWorld(worldResult.world);
  }, [worldResult]);

  const handleCancel = useCallback(() => {
    abortRef.current?.abort();
    setRunning(false);
  }, []);

  const pushProgress = useCallback((p: StudioProgress) => {
    setStreamChars(p.chars);
    setStages((prev) => {
      const last = prev[prev.length - 1];
      if (last && last.stage === p.stage && last.attempt === p.attempt) {
        return [...prev.slice(0, -1), p];
      }
      return [...prev.slice(-7), p];
    });
  }, []);

  const formatErr = useCallback(
    (err: unknown) => {
      if (mapError) return mapError(err);
      if (err instanceof Error && err.name === 'AbortError') return 'Generation cancelled.';
      return 'Something went wrong. Try again or use Demo (offline).';
    },
    [mapError]
  );

  const handleGenerate = useCallback(async () => {
    const clean = description.trim();
    if (!clean) {
      setErrorMsg('Please describe what you want to create.');
      return;
    }
    if (!llm || !isAiReady) {
      setErrorMsg('No AI key/model selected. Pick a key or run Demo (offline).');
      return;
    }

    abortRef.current?.abort();
    const ac = new AbortController();
    abortRef.current = ac;

    setRunning(true);
    setErrorMsg(null);
    setStatusNotice(null);
    setStages([]);
    setStreamChars(0);
    setShow3D(false);

    try {
      if (tab === 'world') {
        const res = await resolvePlace(
          {
            description: clean,
            forceMode: modeChoice,
            baseTemplateId: modeChoice === 'customise' ? baseTemplateId : undefined,
            indoor: indoorHint === 'auto' ? undefined : indoorHint === 'indoor',
            hour: hourHint || undefined,
            signal: ac.signal,
            onProgress: pushProgress,
          },
          { llm, library }
        );
        setWorldResult(res);
      } else if (tab === 'prop') {
        const res = await createProp(
          { description: clean, signal: ac.signal, onProgress: pushProgress },
          { llm }
        );
        setPropResult(res);
      } else {
        const res = await createPalette(
          { description: clean, signal: ac.signal, onProgress: pushProgress },
          { llm }
        );
        setPaletteResult(res);
      }
    } catch (err) {
      setErrorMsg(formatErr(err));
    } finally {
      setRunning(false);
    }
  }, [
    tab,
    description,
    llm,
    isAiReady,
    modeChoice,
    baseTemplateId,
    indoorHint,
    hourHint,
    library,
    pushProgress,
    formatErr,
  ]);

  const handleDemoOffline = useCallback(() => {
    setErrorMsg(null);
    setStatusNotice('Loaded offline Demo example (0 AI calls).');
    setShow3D(false);
    setStages([
      { stage: 'match', message: 'Offline demo selected', attempt: 0, chars: 0, totalCalls: 0, totalCharsSent: 0 },
      { stage: 'validate', message: 'Validated recipe & quality', attempt: 1, chars: 0, totalCalls: 0, totalCharsSent: 0 },
      { stage: 'done', message: 'Ready offline', attempt: 1, chars: 0, totalCalls: 0, totalCharsSent: 0 },
    ]);

    if (tab === 'world') {
      const ex = STUDIO_WORLD_EXAMPLES[demoCursor % STUDIO_WORLD_EXAMPLES.length];
      setDemoCursor((n) => n + 1);
      setDescription(ex.description);
      const built = recipeToWorld(ex.recipe, { placeKey: ex.placeKey, createdBy: 'ai' });
      if (built.ok && built.world && built.quality) {
        setWorldResult({
          mode: ex.recipe.mode,
          reusedFromLibrary: false,
          matches: [],
          world: built.world,
          studioResult: {
            world: built.world,
            recipe: built.recipe,
            quality: built.quality,
            mode: ex.recipe.mode,
            reusedFromLibrary: false,
            usedFallback: false,
            issues: [],
            fixed: built.fixed,
            calls: 0,
            charsSent: 0,
          },
        });
      }
    } else if (tab === 'prop') {
      const p: PropDef = STUDIO_PROP_EXAMPLES[demoCursor % STUDIO_PROP_EXAMPLES.length];
      setDemoCursor((n) => n + 1);
      setDescription(p.blurb);
      setPropResult({
        prop: p,
        look: checkPropLookRules(p),
        usedFallback: false,
        issues: [],
        calls: 0,
        charsSent: 0,
      });
    } else {
      const pal = STUDIO_PALETTE_EXAMPLE;
      setDescription('Moody monsoon dusk with soft stone, warm amber lamps, and teal accents.');
      setPaletteResult({
        palette: pal,
        harmony: checkPaletteHarmony(pal),
        usedFallback: false,
        issues: [],
        calls: 0,
        charsSent: 0,
      });
    }
  }, [tab, demoCursor]);

  const handleSaveWorld = useCallback(
    async (storyReady: boolean) => {
      if (!worldResult) return;
      const next: WorldDef = {
        ...worldResult.world,
        source: worldResult.world.source === 'builtin' ? 'user' : worldResult.world.source,
        storyReady,
      };
      await library.saveWorld(next);
      setWorldResult({ ...worldResult, world: next });
      setStatusNotice(storyReady ? 'Saved and allowed in stories.' : 'Saved to my worlds.');
    },
    [worldResult, library]
  );

  const handleSaveProp = useCallback(async () => {
    if (!propResult) return;
    await library.saveProp({ ...propResult.prop, source: 'user' });
    setStatusNotice('Saved prop to my library.');
  }, [propResult, library]);

  const handleSavePalette = useCallback(async () => {
    if (!paletteResult) return;
    await library.savePalette(paletteResult.palette);
    setStatusNotice('Saved palette to my library.');
  }, [paletteResult, library]);

  const handleCopyJson = useCallback(async (obj: unknown) => {
    try {
      await navigator.clipboard.writeText(JSON.stringify(obj, null, 2));
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      setStatusNotice('Could not copy automatically.');
    }
  }, []);

  return (
    <LabOwnerGate>
      <div className="max-w-3xl mx-auto space-y-5 pb-24 leading-[1.5]">
        <LabTopBar
          title="AI Studio"
          subtitle="Create worlds, props and palettes as validated data"
          backHref="/lab"
          backLabel="Back to Lab"
          defaultPackKind="worlds"
        />

        {/* Key / Model status strip */}
        <section className="rounded-2xl bg-[var(--jx-surface)] border border-[var(--jx-border)] p-3 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <KeyRound className={`w-4 h-4 shrink-0 ${isAiReady ? 'text-emerald-400' : 'text-amber-400'}`} />
            <div className="min-w-0">
              <p className="text-xs font-semibold text-[var(--jx-text)] truncate">{aiStatusLabel}</p>
              {modelLabel && (
                <p className="text-[11px] text-[var(--jx-text-2)] truncate">{modelLabel}</p>
              )}
            </div>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            {onOpenKeyPicker && (
              <button
                type="button"
                onClick={onOpenKeyPicker}
                className="min-h-[44px] px-3 rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] text-xs font-semibold text-[var(--jx-text)]"
              >
                Key
              </button>
            )}
            {onOpenModelPicker && (
              <button
                type="button"
                onClick={onOpenModelPicker}
                className="min-h-[44px] px-3 rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] text-xs font-semibold text-[var(--jx-text)]"
              >
                Model
              </button>
            )}
          </div>
        </section>

        {/* Tabs */}
        <nav className="grid grid-cols-3 gap-2" aria-label="AI Studio mode">
          {(
            [
              { id: 'world', label: 'World', Icon: Layers },
              { id: 'prop', label: 'Prop', Icon: Box },
              { id: 'palette', label: 'Palette', Icon: PaletteIcon },
            ] as const
          ).map(({ id, label, Icon }) => {
            const active = tab === id;
            return (
              <button
                key={id}
                type="button"
                onClick={() => {
                  setTab(id);
                  setErrorMsg(null);
                  setStatusNotice(null);
                  setShow3D(false);
                }}
                className={`min-h-[44px] rounded-xl border text-xs font-semibold flex items-center justify-center gap-1.5 transition-colors ${
                  active
                    ? 'bg-[var(--jx-accent)]/15 border-[var(--jx-accent)] text-[var(--jx-text)]'
                    : 'bg-[var(--jx-surface)] border-[var(--jx-border)] text-[var(--jx-text-2)]'
                }`}
              >
                <Icon className="w-4 h-4" />
                {label}
              </button>
            );
          })}
        </nav>

        {/* Prompt form */}
        <section className="rounded-2xl bg-[var(--jx-surface)] border border-[var(--jx-border)] p-4 space-y-3">
          <label htmlFor="studio-desc" className="block text-xs font-semibold text-[var(--jx-text)]">
            {tab === 'world'
              ? 'Describe the place (English or Bangla)'
              : tab === 'prop'
                ? 'Describe the prop object'
                : 'Describe the colour mood'}
          </label>
          <textarea
            id="studio-desc"
            value={description}
            onChange={(e) => setDescription(e.target.value.slice(0, 600))}
            rows={3}
            placeholder={
              tab === 'world'
                ? 'e.g., Rainy neon back alley at night with shuttered shops and glowing lamps'
                : tab === 'prop'
                  ? 'e.g., Ceramic teapot with arched handle and curved spout'
                  : 'e.g., Monsoon dusk with damp stone walls, amber glow, and teal accents'
            }
            className="w-full rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] px-3 py-2.5 text-sm text-[var(--jx-text)] placeholder:text-[var(--jx-text-2)]/60 focus:outline-none focus:border-[var(--jx-accent)]"
          />
          <div className="flex items-center justify-between text-[11px] text-[var(--jx-text-2)]">
            <span>Max 600 chars · Data only, never code</span>
            <span>{description.length}/600</span>
          </div>

          {tab === 'world' && (
            <div className="space-y-3 pt-1">
              <div className="flex flex-wrap gap-2">
                {(['auto', 'customise', 'compose'] as const).map((m) => (
                  <button
                    key={m}
                    type="button"
                    onClick={() => setModeChoice(m)}
                    className={`min-h-[44px] px-3.5 rounded-xl border text-xs font-semibold capitalize ${
                      modeChoice === m
                        ? 'bg-[var(--jx-accent)]/15 border-[var(--jx-accent)] text-[var(--jx-text)]'
                        : 'bg-[var(--jx-surface-2)] border-[var(--jx-border)] text-[var(--jx-text-2)]'
                    }`}
                  >
                    {m}
                  </button>
                ))}
              </div>

              {modeChoice === 'customise' && (
                <select
                  value={baseTemplateId}
                  onChange={(e) => setBaseTemplateId(e.target.value)}
                  className="w-full min-h-[44px] rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] px-3 text-xs text-[var(--jx-text)]"
                  aria-label="Base template"
                >
                  {BUILTIN_TEMPLATES.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.name} ({t.id})
                    </option>
                  ))}
                </select>
              )}

              <div className="grid grid-cols-2 gap-2">
                <select
                  value={indoorHint}
                  onChange={(e) => setIndoorHint(e.target.value as 'auto' | 'indoor' | 'outdoor')}
                  className="min-h-[44px] rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] px-3 text-xs text-[var(--jx-text)]"
                  aria-label="Indoor or outdoor hint"
                >
                  <option value="auto">Space: Auto</option>
                  <option value="indoor">Indoor</option>
                  <option value="outdoor">Outdoor</option>
                </select>
                <select
                  value={hourHint}
                  onChange={(e) => setHourHint(e.target.value as '' | WorldHour)}
                  className="min-h-[44px] rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] px-3 text-xs text-[var(--jx-text)]"
                  aria-label="Time of day hint"
                >
                  <option value="">Time: Auto</option>
                  <option value="afternoon">Afternoon</option>
                  <option value="dawn">Dawn / Morning</option>
                  <option value="night">Night</option>
                </select>
              </div>
            </div>
          )}

          {/* Action buttons */}
          <div className="flex flex-wrap gap-2 pt-2">
            {!running ? (
              <>
                <button
                  type="button"
                  onClick={handleGenerate}
                  disabled={!isAiReady || !llm}
                  className="flex-1 min-w-[140px] min-h-[44px] px-4 rounded-xl bg-[var(--jx-accent)] text-white text-xs font-bold inline-flex items-center justify-center gap-1.5 disabled:opacity-40"
                >
                  <Sparkles className="w-4 h-4" />
                  Generate
                </button>
                <button
                  type="button"
                  onClick={handleDemoOffline}
                  className="min-h-[44px] px-4 rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] text-xs font-semibold text-[var(--jx-text)] inline-flex items-center justify-center gap-1.5"
                >
                  <Play className="w-4 h-4 text-[var(--jx-accent)]" />
                  Demo (offline)
                </button>
              </>
            ) : (
              <button
                type="button"
                onClick={handleCancel}
                className="flex-1 min-h-[44px] px-4 rounded-xl bg-red-600 text-white text-xs font-bold inline-flex items-center justify-center gap-1.5"
              >
                <Square className="w-4 h-4" />
                Cancel
              </button>
            )}
          </div>
        </section>

        {/* Live stages */}
        {(running || stages.length > 0) && (
          <section className="rounded-2xl bg-[var(--jx-surface)] border border-[var(--jx-border)] p-3 space-y-1.5">
            <div className="flex items-center justify-between text-[11px] text-[var(--jx-text-2)]">
              <span className="inline-flex items-center gap-1.5 font-semibold text-[var(--jx-text)]">
                {running && <Loader2 className="w-3.5 h-3.5 animate-spin text-[var(--jx-accent)]" />}
                {running ? 'Working...' : 'Stages'}
              </span>
              {streamChars > 0 && <span>{streamChars} chars</span>}
            </div>
            <ul className="space-y-1 text-xs text-[var(--jx-text-2)]">
              {stages.map((s, idx) => (
                <li key={`${s.stage}-${idx}`} className="flex items-center justify-between gap-2">
                  <span className="truncate">
                    {STAGE_LABELS[s.stage]}: {s.message}
                  </span>
                  {s.totalCalls > 0 && <span className="shrink-0 text-[10px] opacity-75">call {s.totalCalls}</span>}
                </li>
              ))}
            </ul>
          </section>
        )}

        {errorMsg && (
          <div className="rounded-xl border border-red-500/40 bg-red-500/10 p-3 flex items-start gap-2 text-xs text-red-200">
            <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-red-400" />
            <span>{errorMsg}</span>
          </div>
        )}

        {statusNotice && (
          <div className="rounded-xl border border-emerald-500/40 bg-emerald-500/10 p-3 flex items-center gap-2 text-xs text-emerald-200">
            <CheckCircle2 className="w-4 h-4 shrink-0 text-emerald-400" />
            <span>{statusNotice}</span>
          </div>
        )}

        {/* WORLD RESULT */}
        {tab === 'world' && worldResult && worldQuality && (
          <section className="rounded-2xl bg-[var(--jx-surface)] border border-[var(--jx-border)] p-4 space-y-4">
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-3 min-w-0">
                <QualityRing score={worldQuality.score} />
                <div className="min-w-0">
                  <div className="flex items-center gap-2 flex-wrap">
                    <h2 className="text-base font-bold text-[var(--jx-text)] truncate">{worldResult.world.name}</h2>
                    <span className="text-[10px] font-bold uppercase tracking-wide px-2 py-0.5 rounded bg-[var(--jx-surface-2)] border border-[var(--jx-border)] text-[var(--jx-accent)]">
                      {worldResult.mode}
                    </span>
                  </div>
                  <p className="text-xs text-[var(--jx-text-2)] line-clamp-2">{worldResult.world.blurb}</p>
                </div>
              </div>
            </div>

            {/* 7 sub-scores */}
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-[11px]">
              {(Object.entries(worldQuality.parts) as [string, number][]).map(([k, v]) => (
                <div key={k} className="rounded-lg bg-[var(--jx-surface-2)] border border-[var(--jx-border)] px-2.5 py-1.5 flex items-center justify-between">
                  <span className="capitalize text-[var(--jx-text-2)]">{k}</span>
                  <span className="font-bold text-[var(--jx-text)]">{Math.round(v)}</span>
                </div>
              ))}
            </div>

            {/* 2D Map / 3D Preview toggle */}
            <div className="space-y-2">
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setShow3D(false)}
                  className={`min-h-[44px] px-3 rounded-xl border text-xs font-semibold inline-flex items-center gap-1.5 ${
                    !show3D
                      ? 'bg-[var(--jx-accent)]/15 border-[var(--jx-accent)] text-[var(--jx-text)]'
                      : 'bg-[var(--jx-surface-2)] border-[var(--jx-border)] text-[var(--jx-text-2)]'
                  }`}
                >
                  <MapIcon className="w-4 h-4" />
                  2D Map
                </button>
                <button
                  type="button"
                  onClick={() => setShow3D(true)}
                  className={`min-h-[44px] px-3 rounded-xl border text-xs font-semibold inline-flex items-center gap-1.5 ${
                    show3D
                      ? 'bg-[var(--jx-accent)]/15 border-[var(--jx-accent)] text-[var(--jx-text)]'
                      : 'bg-[var(--jx-surface-2)] border-[var(--jx-border)] text-[var(--jx-text-2)]'
                  }`}
                >
                  <Box className="w-4 h-4" />
                  Open in 3D
                </button>
              </div>
              {show3D ? (
                <SingleWebGlWorldPreview world={worldResult.world} />
              ) : (
                <WorldMapCanvas world={worldResult.world} />
              )}
            </div>

            {/* Issues / fixes */}
            {((worldResult.studioResult?.fixed.length ?? 0) > 0 || (worldResult.studioResult?.issues.length ?? 0) > 0) && (
              <div className="rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] p-3 space-y-1 text-[11px]">
                {worldResult.studioResult?.fixed.slice(0, 4).map((f, i) => (
                  <p key={`fix-${i}`} className="text-emerald-300">Fixed: {f}</p>
                ))}
                {worldResult.studioResult?.issues.slice(0, 4).map((iss, i) => (
                  <p key={`iss-${i}`} className="text-amber-300">Note ({iss.stage}): {iss.message}</p>
                ))}
              </div>
            )}

            {/* Actions */}
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
              <button
                type="button"
                onClick={() => handleSaveWorld(false)}
                className="min-h-[44px] px-3 rounded-xl bg-[var(--jx-accent)] text-white text-xs font-semibold inline-flex items-center justify-center gap-1.5"
              >
                <Save className="w-4 h-4" />
                Save
              </button>
              <button
                type="button"
                onClick={() => handleSaveWorld(true)}
                className="min-h-[44px] px-3 rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] text-xs font-semibold text-[var(--jx-text)] inline-flex items-center justify-center gap-1.5"
              >
                <Star className="w-4 h-4 text-amber-400" />
                Allow in stories
              </button>
              <button
                type="button"
                onClick={isAiReady && llm ? handleGenerate : handleDemoOffline}
                className="min-h-[44px] px-3 rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] text-xs font-semibold text-[var(--jx-text)] inline-flex items-center justify-center gap-1.5"
              >
                <RefreshCw className="w-4 h-4" />
                Regenerate
              </button>
              <button
                type="button"
                onClick={() => handleCopyJson(worldResult.world)}
                className="min-h-[44px] px-3 rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] text-xs font-semibold text-[var(--jx-text)] inline-flex items-center justify-center gap-1.5"
              >
                {copied ? <Check className="w-4 h-4 text-emerald-400" /> : <ClipboardCopy className="w-4 h-4" />}
                {copied ? 'Copied' : 'Copy JSON'}
              </button>
            </div>
          </section>
        )}

        {/* PROP RESULT */}
        {tab === 'prop' && propResult && (
          <section className="rounded-2xl bg-[var(--jx-surface)] border border-[var(--jx-border)] p-4 space-y-4">
            <div>
              <h2 className="text-base font-bold text-[var(--jx-text)]">{propResult.prop.name}</h2>
              <p className="text-xs text-[var(--jx-text-2)]">{propResult.prop.blurb}</p>
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-[11px]">
              <div className="rounded-lg bg-[var(--jx-surface-2)] border border-[var(--jx-border)] px-2.5 py-1.5 flex justify-between">
                <span className="text-[var(--jx-text-2)]">Parts</span>
                <span className="font-bold text-[var(--jx-text)]">{propResult.look.stats.parts}</span>
              </div>
              <div className="rounded-lg bg-[var(--jx-surface-2)] border border-[var(--jx-border)] px-2.5 py-1.5 flex justify-between">
                <span className="text-[var(--jx-text-2)]">Shapes</span>
                <span className="font-bold text-[var(--jx-text)]">{propResult.look.stats.shapes}</span>
              </div>
              <div className="rounded-lg bg-[var(--jx-surface-2)] border border-[var(--jx-border)] px-2.5 py-1.5 flex justify-between">
                <span className="text-[var(--jx-text-2)]">Colors</span>
                <span className="font-bold text-[var(--jx-text)]">{propResult.look.stats.colors}</span>
              </div>
              <div className="rounded-lg bg-[var(--jx-surface-2)] border border-[var(--jx-border)] px-2.5 py-1.5 flex justify-between">
                <span className="text-[var(--jx-text-2)]">Depth</span>
                <span className="font-bold text-[var(--jx-text)]">{propResult.look.stats.depthRatio}</span>
              </div>
            </div>
            <div className="flex flex-wrap gap-2">
              {propResult.prop.parts.map((p, i) => (
                <span
                  key={i}
                  className="inline-flex items-center gap-1.5 text-[11px] px-2 py-1 rounded-lg bg-[var(--jx-surface-2)] border border-[var(--jx-border)]"
                >
                  <span className="w-3 h-3 rounded-sm border border-white/20" style={{ backgroundColor: p.color }} />
                  {p.shape}
                </span>
              ))}
            </div>
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={handleSaveProp}
                className="min-h-[44px] px-3 rounded-xl bg-[var(--jx-accent)] text-white text-xs font-semibold inline-flex items-center justify-center gap-1.5"
              >
                <Save className="w-4 h-4" />
                Save prop
              </button>
              <button
                type="button"
                onClick={() => handleCopyJson(propResult.prop)}
                className="min-h-[44px] px-3 rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] text-xs font-semibold text-[var(--jx-text)] inline-flex items-center justify-center gap-1.5"
              >
                {copied ? <Check className="w-4 h-4 text-emerald-400" /> : <ClipboardCopy className="w-4 h-4" />}
                Copy JSON
              </button>
            </div>
          </section>
        )}

        {/* PALETTE RESULT */}
        {tab === 'palette' && paletteResult && (
          <section className="rounded-2xl bg-[var(--jx-surface)] border border-[var(--jx-border)] p-4 space-y-4">
            <div className="flex items-center justify-between gap-2">
              <div>
                <h2 className="text-base font-bold text-[var(--jx-text)]">{paletteResult.palette.name}</h2>
                <p className="text-[11px] text-[var(--jx-text-2)]">id: {paletteResult.palette.id}</p>
              </div>
              <span className={`text-[10px] font-bold px-2 py-0.5 rounded border ${
                paletteResult.harmony.ok
                  ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-300'
                  : 'border-amber-500/40 bg-amber-500/10 text-amber-300'
              }`}>
                {paletteResult.harmony.ok ? 'Harmonious' : 'Review'}
              </span>
            </div>

            <PaletteScenePreview palette={paletteResult.palette} />

            <div className="grid grid-cols-3 sm:grid-cols-5 gap-2">
              {PALETTE_COLOR_ROLES.map((role) => (
                <div
                  key={role}
                  className="rounded-lg bg-[var(--jx-surface-2)] border border-[var(--jx-border)] p-1.5 text-[10px]"
                >
                  <div
                    className="w-full h-7 rounded border border-white/15 mb-1"
                    style={{ backgroundColor: paletteResult.palette[role] }}
                  />
                  <div className="font-semibold text-[var(--jx-text)] truncate">{role}</div>
                  <div className="text-[var(--jx-text-2)] uppercase">{paletteResult.palette[role]}</div>
                </div>
              ))}
            </div>

            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={handleSavePalette}
                className="min-h-[44px] px-3 rounded-xl bg-[var(--jx-accent)] text-white text-xs font-semibold inline-flex items-center justify-center gap-1.5"
              >
                <Save className="w-4 h-4" />
                Save palette
              </button>
              <button
                type="button"
                onClick={() => handleCopyJson(paletteResult.palette)}
                className="min-h-[44px] px-3 rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] text-xs font-semibold text-[var(--jx-text)] inline-flex items-center justify-center gap-1.5"
              >
                {copied ? <Check className="w-4 h-4 text-emerald-400" /> : <ClipboardCopy className="w-4 h-4" />}
                Copy JSON
              </button>
            </div>
          </section>
        )}
      </div>
    </LabOwnerGate>
  );
}
