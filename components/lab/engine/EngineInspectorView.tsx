'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import dynamic from 'next/dynamic';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  AlertCircle,
  ArrowLeft,
  CheckCircle2,
  Copy,
  FileCode2,
  Loader2,
  Pause,
  Play,
  Shield,
} from 'lucide-react';
import {
  createRegistry,
  describeRegistryForPrompt,
  ENGINE_LIMITS,
  ENGINE_SAMPLES,
  evaluateFrame,
  registerCoreModules,
  skeletonFromPlan,
  summarizeIssues,
  validateSpec,
  type EngineSampleEntry,
  type VideoSpec,
} from '@/lib/engine';
import { VideoPlanSchema } from '@/lib/engine/plan';
import { readProjectScene, type ProjectRecord } from '@/lib/types';
import { fetchAndMergeUserProjects, getSupabaseClient } from '@/services/supabase';
import { useAppStore } from '@/store/useAppStore';
import { TopDownSchematic } from './TopDownSchematic';

const InspectorPreviewPanel = dynamic(
  () => import('./InspectorPreviewPanel').then((m) => m.InspectorPreviewPanel),
  {
    ssr: false,
    loading: () => (
      <div className="w-full flex justify-center py-6">
        <div
          className="w-full aspect-[9/16] rounded-2xl border border-[var(--jx-border)] bg-[var(--jx-surface)] flex items-center justify-center text-xs text-[var(--jx-text-2)] gap-2"
          style={{
            maxHeight: 'min(72dvh, 640px)',
            maxWidth: 'calc(min(72dvh, 640px) * 9 / 16)',
          }}
        >
          <Loader2 className="w-4 h-4 animate-spin text-[var(--jx-accent)]" />
          <span>Loading 3D preview…</span>
        </div>
      </div>
    ),
  }
);

type InspectorTab = 'preview' | 'spec' | 'report' | 'timeline' | 'frame' | 'registry';
const LAST_SAMPLE_KEY = 'jexra_engine_inspector_sample_v1';

const TABS: { id: InspectorTab; label: string }[] = [
  { id: 'preview', label: 'Preview' },
  { id: 'spec', label: 'Spec' },
  { id: 'report', label: 'Report' },
  { id: 'timeline', label: 'Timeline' },
  { id: 'frame', label: 'Frame' },
  { id: 'registry', label: 'Registry' },
];

function fmtVec3(v: readonly [number, number, number]): string {
  return `[${v[0].toFixed(2)}, ${v[1].toFixed(2)}, ${v[2].toFixed(2)}]`;
}

export function EngineInspectorView() {
  const router = useRouter();
  const user = useAppStore((s) => s.user);
  const isAdminSessionActive = useAppStore((s) => s.isAdminSessionActive);
  const setAdminSessionActive = useAppStore((s) => s.setAdminSessionActive);
  const addToast = useAppStore((s) => s.addToast);

  const [verified, setVerified] = useState(false);
  const [checkingGuard, setCheckingGuard] = useState(true);

  const registry = useMemo(() => {
    const r = createRegistry();
    registerCoreModules(r);
    return r;
  }, []);

  const registryModules = useMemo(() => registry.list(), [registry]);
  const promptDoc = useMemo(
    () => describeRegistryForPrompt(registry, { maxChars: 3500 }),
    [registry]
  );

  const [activeTab, setActiveTab] = useState<InspectorTab>('preview');
  const [selectedSampleId, setSelectedSampleId] = useState<string>('orbit_cube');
  const [jsonText, setJsonText] = useState<string>(() =>
    JSON.stringify(ENGINE_SAMPLES[0].spec, null, 2)
  );
  const [parseError, setParseError] = useState<string | null>(null);
  const [rawInput, setRawInput] = useState<unknown>(ENGINE_SAMPLES[0].spec);

  const [savedPlans, setSavedPlans] = useState<ProjectRecord[]>([]);
  const [loadingPlans, setLoadingPlans] = useState(false);

  const [timeSec, setTimeSec] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState<1 | 0.5>(1);
  const rafRef = useRef<number | null>(null);
  const lastTsRef = useRef<number | null>(null);

  // Admin gate matching AdminDashboard.tsx exactly
  useEffect(() => {
    let active = true;

    const verifyMount = async () => {
      if (!isAdminSessionActive) {
        router.replace('/');
        return;
      }
      const supabase = getSupabaseClient();
      if (!supabase) {
        router.replace('/');
        return;
      }
      try {
        const { data, error } = await supabase.rpc('is_current_user_admin');
        if (!active) return;
        if (error || data !== true) {
          setAdminSessionActive(false);
          router.replace('/');
          return;
        }
        setVerified(true);
      } catch {
        if (active) {
          setAdminSessionActive(false);
          router.replace('/');
        }
      } finally {
        if (active) setCheckingGuard(false);
      }
    };

    void verifyMount();
    return () => {
      active = false;
    };
  }, [isAdminSessionActive, router, setAdminSessionActive]);

  // Optionally restore last selected sample from localStorage
  useEffect(() => {
    let active = true;
    Promise.resolve().then(() => {
      if (!active) return;
      try {
        const saved = window.localStorage.getItem(LAST_SAMPLE_KEY);
        const match = ENGINE_SAMPLES.find((s) => s.id === saved);
        if (match) {
          setSelectedSampleId(match.id);
          setRawInput(match.spec);
          setJsonText(JSON.stringify(match.spec, null, 2));
        }
      } catch {
        // Ignore storage errors
      }
    });
    return () => {
      active = false;
    };
  }, []);

  const validation = useMemo(
    () => validateSpec(rawInput, registry),
    [rawInput, registry]
  );

  const summaryLines = useMemo(
    () => summarizeIssues(validation.issues),
    [validation.issues]
  );

  const activeSpec: VideoSpec | undefined = validation.spec;
  const durationSec = activeSpec?.meta.durationSec ?? 0;

  const clampedTime = durationSec > 0 ? Math.min(durationSec, Math.max(0, timeSec)) : 0;

  const frame = useMemo(() => {
    if (!activeSpec) return null;
    return evaluateFrame(activeSpec, registry, clampedTime);
  }, [activeSpec, registry, clampedTime]);

  // requestAnimationFrame playback loop
  useEffect(() => {
    if (!playing || !activeSpec || durationSec <= 0) {
      lastTsRef.current = null;
      return;
    }

    const tick = (ts: number) => {
      if (lastTsRef.current !== null) {
        const dt = ((ts - lastTsRef.current) / 1000) * speed;
        setTimeSec((prev) => {
          const next = prev + dt;
          return next >= durationSec ? 0 : next;
        });
      }
      lastTsRef.current = ts;
      rafRef.current = window.requestAnimationFrame(tick);
    };

    rafRef.current = window.requestAnimationFrame(tick);
    return () => {
      if (rafRef.current !== null) {
        window.cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
      lastTsRef.current = null;
    };
  }, [playing, activeSpec, durationSec, speed]);

  const handleSelectSample = useCallback((entry: EngineSampleEntry) => {
    setPlaying(false);
    setTimeSec(0);
    setParseError(null);
    setSelectedSampleId(entry.id);
    setRawInput(entry.spec);
    setJsonText(JSON.stringify(entry.spec, null, 2));
    try {
      window.localStorage.setItem(LAST_SAMPLE_KEY, entry.id);
    } catch {
      // Ignore storage errors
    }
  }, []);

  const handleValidateJson = useCallback(() => {
    setPlaying(false);
    try {
      const parsed: unknown = JSON.parse(jsonText);
      setParseError(null);
      setRawInput(parsed);
      setTimeSec(0);
      setSelectedSampleId('custom');
      setActiveTab('report');
    } catch (err) {
      setParseError(err instanceof Error ? err.message : 'Invalid JSON syntax.');
    }
  }, [jsonText]);

  const handleCopyJson = useCallback(() => {
    const out = activeSpec ? JSON.stringify(activeSpec, null, 2) : jsonText;
    navigator.clipboard?.writeText(out);
    addToast({ type: 'success', title: 'Spec JSON copied' });
  }, [activeSpec, jsonText, addToast]);

  const handleLoadPlans = useCallback(async () => {
    setLoadingPlans(true);
    try {
      let candidates: ProjectRecord[] = useAppStore.getState().projects;
      if (candidates.length === 0 && user?.id) {
        const merged = await fetchAndMergeUserProjects(user.id);
        candidates = merged.projects;
      }
      if (candidates.length === 0) {
        const { loadLocalProjects } = await import('@/lib/cryptoVault');
        candidates = await loadLocalProjects(user?.id || 'local-device');
      }
      const withPlans = candidates.filter((p) => {
        const scene = readProjectScene(p);
        return scene.engine === 'plan-v1' && VideoPlanSchema.safeParse(scene.plan).success;
      });
      setSavedPlans(withPlans);
      if (withPlans.length === 0) {
        addToast({ type: 'info', title: 'No saved plans found yet' });
      }
    } catch {
      addToast({ type: 'error', title: 'Could not load saved plans' });
    } finally {
      setLoadingPlans(false);
    }
  }, [user, addToast]);

  const handleUsePlan = useCallback(
    (project: ProjectRecord) => {
      const scene = readProjectScene(project);
      const parsed = VideoPlanSchema.safeParse(scene.plan);
      if (!parsed.success) return;
      const spec = skeletonFromPlan(parsed.data, { seed: 1 });
      setPlaying(false);
      setTimeSec(0);
      setParseError(null);
      setSelectedSampleId(`plan_${project.id}`);
      setRawInput(spec);
      setJsonText(JSON.stringify(spec, null, 2));
      setActiveTab('report');
    },
    []
  );

  if (checkingGuard) {
    return (
      <div className="min-h-[60vh] flex items-center justify-center p-6">
        <div className="flex items-center gap-2 text-sm text-[var(--jx-text-2)]">
          <Loader2 className="w-4 h-4 animate-spin text-[var(--jx-accent)]" />
          <span>Verifying access…</span>
        </div>
      </div>
    );
  }

  if (!verified) {
    return null;
  }

  const errorIssues = validation.issues.filter((i) => i.severity === 'error');
  const warnIssues = validation.issues.filter((i) => i.severity === 'warn');

  return (
    <div
      className="max-w-3xl mx-auto space-y-4 overflow-x-hidden"
      style={{ paddingBottom: 'max(2rem, env(safe-area-inset-bottom))' }}
    >
      <header className="flex items-center justify-between gap-3">
        <div className="min-w-0 space-y-0.5">
          <div className="inline-flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-[var(--jx-accent)]">
            <Shield className="w-3.5 h-3.5" />
            <span>Engine Lab</span>
          </div>
          <h1 className="text-xl font-display font-bold text-[var(--jx-text)] truncate">
            Engine Inspector
          </h1>
        </div>
        <Link
          href="/settings"
          className="min-h-[44px] px-3 rounded-xl bg-[var(--jx-surface)] border border-[var(--jx-border)] text-xs font-medium text-[var(--jx-text-2)] inline-flex items-center gap-1.5 shrink-0"
        >
          <ArrowLeft className="w-3.5 h-3.5" />
          <span>Settings</span>
        </Link>
      </header>

      {/* Sticky Section Tabs */}
      <nav
        aria-label="Inspector sections"
        className="sticky top-0 z-20 -mx-1 px-1 py-1.5 bg-[var(--jx-page)]/95 backdrop-blur-md"
      >
        <div className="flex items-center gap-1 overflow-x-auto rounded-2xl bg-[var(--jx-surface)] border border-[var(--jx-border)] p-1">
          {TABS.map((tab) => {
            const active = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveTab(tab.id)}
                className={`min-h-[44px] px-3 rounded-xl text-xs font-semibold whitespace-nowrap shrink-0 transition-colors ${
                  active
                    ? 'bg-[var(--jx-accent)] text-[var(--jx-on-accent)]'
                    : 'text-[var(--jx-text-2)] hover:text-[var(--jx-text)]'
                }`}
              >
                {tab.label}
              </button>
            );
          })}
        </div>
      </nav>

      {/* 0. PREVIEW */}
      {activeTab === 'preview' &&
        (activeSpec ? (
          <InspectorPreviewPanel spec={activeSpec} registry={registry} />
        ) : (
          <section className="rounded-[18px] bg-[var(--jx-surface)] border border-[var(--jx-border)] p-6 text-center space-y-2">
            <AlertCircle className="w-6 h-6 text-rose-500 mx-auto" />
            <p className="text-sm font-semibold text-[var(--jx-text)]">
              Cannot preview invalid spec
            </p>
            <p className="text-xs text-[var(--jx-text-2)]">
              Open the Report tab to inspect validation errors or select a sample in Spec.
            </p>
          </section>
        ))}

      {/* 1. SPEC */}
      {activeTab === 'spec' && (
        <section className="space-y-4">
          <div className="rounded-[18px] bg-[var(--jx-surface)] border border-[var(--jx-border)] p-4 space-y-3">
            <h2 className="text-xs font-semibold uppercase tracking-wider text-[var(--jx-text-3)]">
              Samples
            </h2>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
              {ENGINE_SAMPLES.map((entry) => {
                const active = selectedSampleId === entry.id;
                return (
                  <button
                    key={entry.id}
                    type="button"
                    onClick={() => handleSelectSample(entry)}
                    className={`min-h-[56px] p-3 rounded-xl border text-left space-y-1 transition-colors ${
                      active
                        ? 'border-[var(--jx-accent)] bg-[var(--jx-accent)]/10'
                        : 'border-[var(--jx-border)] bg-[var(--jx-surface-2)]'
                    }`}
                  >
                    <p className="text-xs font-semibold text-[var(--jx-text)]">{entry.label}</p>
                    <p className="text-[11px] text-[var(--jx-text-2)] leading-[1.35]">
                      {entry.description}
                    </p>
                  </button>
                );
              })}
            </div>
          </div>

          <div className="rounded-[18px] bg-[var(--jx-surface)] border border-[var(--jx-border)] p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-xs font-semibold uppercase tracking-wider text-[var(--jx-text-3)]">
                From my latest plan
              </h2>
              <button
                type="button"
                onClick={() => void handleLoadPlans()}
                disabled={loadingPlans}
                className="min-h-[44px] px-3.5 rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] text-xs font-medium text-[var(--jx-text)] inline-flex items-center gap-1.5"
              >
                {loadingPlans ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <FileCode2 className="w-3.5 h-3.5 text-[var(--jx-accent)]" />
                )}
                <span>Load saved plans</span>
              </button>
            </div>
            {savedPlans.length > 0 && (
              <div className="space-y-1.5">
                {savedPlans.slice(0, 6).map((proj) => (
                  <button
                    key={proj.id}
                    type="button"
                    onClick={() => handleUsePlan(proj)}
                    className="w-full min-h-[44px] px-3 py-2 rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] text-left flex items-center justify-between gap-2"
                  >
                    <span className="text-xs font-medium text-[var(--jx-text)] truncate">
                      {proj.title}
                    </span>
                    <span className="text-[11px] font-mono text-[var(--jx-accent)] shrink-0">
                      Build skeleton
                    </span>
                  </button>
                ))}
              </div>
            )}
          </div>

          <div className="rounded-[18px] bg-[var(--jx-surface)] border border-[var(--jx-border)] p-4 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <label
                htmlFor="jx-engine-json"
                className="text-xs font-semibold uppercase tracking-wider text-[var(--jx-text-3)]"
              >
                Spec JSON
              </label>
              <button
                type="button"
                onClick={handleCopyJson}
                className="min-h-[44px] px-3 rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] text-xs font-medium text-[var(--jx-text)] inline-flex items-center gap-1.5"
              >
                <Copy className="w-3.5 h-3.5" />
                <span>Copy JSON</span>
              </button>
            </div>
            <textarea
              id="jx-engine-json"
              rows={10}
              value={jsonText}
              onChange={(e) => setJsonText(e.target.value)}
              spellCheck={false}
              className="w-full rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] p-3 font-mono text-[11px] leading-[1.5] text-[var(--jx-text)] focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
            />
            {parseError && (
              <p role="alert" className="text-xs text-rose-500 font-mono break-words">
                JSON error: {parseError}
              </p>
            )}
            <button
              type="button"
              onClick={handleValidateJson}
              className="w-full min-h-[46px] rounded-xl jexra-gradient text-sm font-semibold"
            >
              Validate JSON
            </button>
          </div>
        </section>
      )}

      {/* 2. REPORT */}
      {activeTab === 'report' && (
        <section className="space-y-4">
          <div className="rounded-[18px] bg-[var(--jx-surface)] border border-[var(--jx-border)] p-4 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div className="inline-flex items-center gap-2">
                {validation.ok ? (
                  <CheckCircle2 className="w-5 h-5 text-emerald-500" />
                ) : (
                  <AlertCircle className="w-5 h-5 text-rose-500" />
                )}
                <span className="text-sm font-display font-bold text-[var(--jx-text)]">
                  {validation.ok ? 'Valid spec' : 'Validation failed'}
                </span>
              </div>
              <span className="text-xs font-mono text-[var(--jx-text-2)]">
                {validation.fixed.length} fix{validation.fixed.length === 1 ? '' : 'es'}
              </span>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 text-xs">
              <StatTile label="Scenes" value={`${validation.stats.scenes} / ${ENGINE_LIMITS.scenes}`} />
              <StatTile label="Nodes" value={`${validation.stats.nodes} (max ${validation.stats.maxNodesInScene}/sc)`} />
              <StatTile label="Duration" value={`${validation.stats.durationSec.toFixed(1)}s`} />
              <StatTile label="Est. Tris" value={validation.stats.triangles.toLocaleString()} />
              <StatTile label="Est. Draws" value={String(validation.stats.draws)} />
              <StatTile label="JSON Size" value={`${(validation.stats.bytes / 1024).toFixed(1)} KB`} />
            </div>

            {summaryLines.length > 0 && (
              <div className="rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] p-3 space-y-1">
                <p className="text-[11px] font-semibold uppercase tracking-wider text-[var(--jx-text-3)]">
                  Summary
                </p>
                {summaryLines.map((line) => (
                  <p key={line} className="text-xs text-[var(--jx-text-2)] break-words">
                    {line}
                  </p>
                ))}
              </div>
            )}
          </div>

          {validation.fixed.length > 0 && (
            <div className="rounded-[18px] bg-amber-500/10 border border-amber-500/25 p-4 space-y-2">
              <h2 className="text-xs font-semibold uppercase tracking-wider text-amber-700 dark:text-amber-300">
                Auto-repairs applied ({validation.fixed.length})
              </h2>
              <ul className="text-xs text-[var(--jx-text-2)] list-disc pl-5 space-y-1 break-words">
                {validation.fixed.map((f, i) => (
                  <li key={`${i}-${f}`}>{f}</li>
                ))}
              </ul>
            </div>
          )}

          {errorIssues.length > 0 && (
            <div className="rounded-[18px] bg-rose-500/10 border border-rose-500/25 p-4 space-y-2">
              <h2 className="text-xs font-semibold uppercase tracking-wider text-rose-500">
                Errors ({errorIssues.length})
              </h2>
              <ul className="text-xs text-[var(--jx-text-2)] space-y-1 font-mono break-words">
                {errorIssues.map((iss, i) => (
                  <li key={`${i}-${iss.code}`}>
                    [{iss.path}] {iss.message}
                  </li>
                ))}
              </ul>
            </div>
          )}

          {warnIssues.length > 0 && (
            <div className="rounded-[18px] bg-[var(--jx-surface)] border border-[var(--jx-border)] p-4 space-y-2">
              <h2 className="text-xs font-semibold uppercase tracking-wider text-[var(--jx-text-3)]">
                Warnings ({warnIssues.length})
              </h2>
              <ul className="text-xs text-[var(--jx-text-2)] space-y-1 font-mono break-words">
                {warnIssues.map((iss, i) => (
                  <li key={`${i}-${iss.code}`}>
                    [{iss.path}] {iss.message}
                  </li>
                ))}
              </ul>
            </div>
          )}
        </section>
      )}

      {/* 3. TIMELINE */}
      {activeTab === 'timeline' && activeSpec && (
        <section className="rounded-[18px] bg-[var(--jx-surface)] border border-[var(--jx-border)] p-4 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setPlaying((p) => !p)}
                className="min-h-[44px] px-4 rounded-xl jexra-gradient text-xs font-semibold inline-flex items-center gap-1.5"
              >
                {playing ? <Pause className="w-4 h-4" /> : <Play className="w-4 h-4" />}
                <span>{playing ? 'Pause' : 'Play'}</span>
              </button>
              <button
                type="button"
                onClick={() => setSpeed((s) => (s === 1 ? 0.5 : 1))}
                className="min-h-[44px] px-3 rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] text-xs font-mono text-[var(--jx-text)]"
              >
                {speed}×
              </button>
            </div>
            <span className="text-xs font-mono tabular-nums text-[var(--jx-text)]">
              {clampedTime.toFixed(2)}s / {durationSec.toFixed(2)}s
            </span>
          </div>

          <input
            type="range"
            aria-label="Timeline scrubber"
            min={0}
            max={Math.max(0.05, durationSec)}
            step={0.05}
            value={clampedTime}
            onChange={(e) => {
              setPlaying(false);
              setTimeSec(Number(e.target.value));
            }}
            className="w-full accent-[var(--jx-accent)] min-h-[32px]"
          />

          {/* Proportional scene bar */}
          <div className="space-y-1.5">
            <p className="text-[11px] font-semibold uppercase tracking-wider text-[var(--jx-text-3)]">
              Scenes
            </p>
            <div className="relative flex w-full h-10 rounded-xl overflow-hidden border border-[var(--jx-border)] bg-[var(--jx-surface-2)]">
              {activeSpec.scenes.map((sc, idx) => {
                const widthPct = (sc.dur / Math.max(0.01, durationSec)) * 100;
                const isCurrent = frame?.sceneIndex === idx;
                const hasTr =
                  idx > 0 && sc.transitionIn && sc.transitionIn.type !== 'cut' && sc.transitionIn.dur > 0;
                return (
                  <button
                    key={sc.id}
                    type="button"
                    onClick={() => {
                      setPlaying(false);
                      setTimeSec(sc.start);
                    }}
                    style={{ width: `${widthPct}%` }}
                    className={`relative h-full border-r border-[var(--jx-border)] last:border-r-0 px-1.5 flex items-center justify-center text-[10px] font-mono truncate ${
                      isCurrent
                        ? 'bg-[var(--jx-accent)]/25 text-[var(--jx-text)] font-bold'
                        : 'text-[var(--jx-text-2)]'
                    }`}
                  >
                    {hasTr && (
                      <span
                        title={`${sc.transitionIn?.type} ${sc.transitionIn?.dur}s`}
                        className="absolute left-0 top-0 bottom-0 w-1.5 bg-[var(--jx-accent)]"
                      />
                    )}
                    <span className="truncate">{sc.id}</span>
                  </button>
                );
              })}
              <div
                className="pointer-events-none absolute top-0 bottom-0 w-0.5 bg-white shadow"
                style={{ left: `${(clampedTime / Math.max(0.01, durationSec)) * 100}%` }}
              />
            </div>
          </div>

          {/* Active scene node visibility bars */}
          {frame && activeSpec.scenes[frame.sceneIndex] && (
            <div className="space-y-1.5 pt-2 border-t border-[var(--jx-border)]">
              <p className="text-[11px] font-semibold uppercase tracking-wider text-[var(--jx-text-3)]">
                Scene {activeSpec.scenes[frame.sceneIndex].id} nodes ({activeSpec.scenes[frame.sceneIndex].nodes.length})
              </p>
              <div className="space-y-1 max-h-56 overflow-y-auto">
                {activeSpec.scenes[frame.sceneIndex].nodes.slice(0, 24).map((node) => {
                  const scDur = activeSpec.scenes[frame.sceneIndex].dur;
                  const from = node.visible?.from ?? 0;
                  const to = node.visible?.to ?? scDur;
                  const leftPct = (from / Math.max(0.01, scDur)) * 100;
                  const widthPct = ((to - from) / Math.max(0.01, scDur)) * 100;
                  return (
                    <div key={node.id} className="grid grid-cols-[90px_1fr] items-center gap-2 text-[11px]">
                      <span className="font-mono text-[var(--jx-text-2)] truncate">{node.id}</span>
                      <div className="relative h-4 rounded bg-[var(--jx-surface-2)] overflow-hidden">
                        <div
                          className="h-full bg-[var(--jx-accent)]/55 rounded"
                          style={{ marginLeft: `${leftPct}%`, width: `${Math.max(2, widthPct)}%` }}
                        />
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </section>
      )}

      {/* 4. FRAME */}
      {activeTab === 'frame' && frame && activeSpec && (
        <section className="space-y-4">
          <div className="rounded-[18px] bg-[var(--jx-surface)] border border-[var(--jx-border)] p-4 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-mono text-[var(--jx-text)]">
                t={frame.t.toFixed(2)}s · scene #{frame.sceneIndex + 1} (local {frame.localT.toFixed(2)}s)
              </span>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setPlaying((p) => !p)}
                  className="min-h-[44px] px-3 rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] text-xs font-semibold text-[var(--jx-text)] inline-flex items-center gap-1"
                >
                  {playing ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
                  <span>{playing ? 'Pause' : 'Play'}</span>
                </button>
              </div>
            </div>

            <input
              type="range"
              aria-label="Frame scrubber"
              min={0}
              max={Math.max(0.05, durationSec)}
              step={0.05}
              value={clampedTime}
              onChange={(e) => {
                setPlaying(false);
                setTimeSec(Number(e.target.value));
              }}
              className="w-full accent-[var(--jx-accent)] min-h-[32px]"
            />

            <TopDownSchematic frame={frame} />

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs font-mono">
              <div className="rounded-xl bg-[var(--jx-surface-2)] p-3 space-y-1">
                <p className="text-[10px] font-sans uppercase tracking-wider text-[var(--jx-text-3)]">
                  Camera
                </p>
                <p className="text-[var(--jx-text)]">pos {fmtVec3(frame.camera.pos)}</p>
                <p className="text-[var(--jx-text-2)]">tgt {fmtVec3(frame.camera.target)}</p>
                <p className="text-[var(--jx-text-2)]">
                  fov {frame.camera.fovDeg}° · roll {frame.camera.roll.toFixed(1)}°
                </p>
              </div>
              <div className="rounded-xl bg-[var(--jx-surface-2)] p-3 space-y-1">
                <p className="text-[10px] font-sans uppercase tracking-wider text-[var(--jx-text-3)]">
                  Background &amp; Stats
                </p>
                <div className="flex items-center gap-2">
                  <span
                    className="inline-block w-3.5 h-3.5 rounded border border-white/20 shrink-0"
                    style={{ background: frame.background.a }}
                  />
                  <span className="text-[var(--jx-text)] truncate">
                    {frame.background.kind} {frame.background.a}
                  </span>
                </div>
                <p className="text-[var(--jx-text-2)]">
                  nodes {frame.stats.nodes} · tris {frame.stats.triangles} · draws {frame.stats.draws}
                </p>
                {frame.transition && (
                  <p className="text-[var(--jx-accent)]">
                    tr: {frame.transition.type} ({Math.round(frame.transition.progress * 100)}%)
                  </p>
                )}
              </div>
            </div>

            {frame.caption && frame.caption.length > 0 && (
              <div className="rounded-xl bg-[var(--jx-surface-2)] p-3 text-xs">
                <span className="text-[var(--jx-text-3)] mr-2">Caption:</span>
                <span className="font-semibold text-[var(--jx-text)]">
                  {frame.caption.map((c) => c.text).join(' ')}
                </span>
              </div>
            )}

            <div className="overflow-x-auto">
              <table className="w-full text-left text-[11px] font-mono border-collapse">
                <thead>
                  <tr className="border-b border-[var(--jx-border)] text-[var(--jx-text-3)]">
                    <th className="py-1.5 pr-2">ID</th>
                    <th className="py-1.5 pr-2">Module</th>
                    <th className="py-1.5 pr-2">Pos</th>
                    <th className="py-1.5">Rot</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--jx-border)]">
                  {frame.nodes.filter((n) => n.visible).slice(0, 20).map((n) => (
                    <tr key={n.id} className="text-[var(--jx-text-2)]">
                      <td className="py-1.5 pr-2 text-[var(--jx-text)]">{n.id}</td>
                      <td className="py-1.5 pr-2">{n.module}</td>
                      <td className="py-1.5 pr-2 whitespace-nowrap">{fmtVec3(n.pos)}</td>
                      <td className="py-1.5 whitespace-nowrap">{fmtVec3(n.rotDeg)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </section>
      )}

      {/* 5. REGISTRY */}
      {activeTab === 'registry' && (
        <section className="space-y-4">
          <div className="rounded-[18px] bg-[var(--jx-surface)] border border-[var(--jx-border)] p-4 space-y-3">
            <h2 className="text-xs font-semibold uppercase tracking-wider text-[var(--jx-text-3)]">
              Registered Modules ({registryModules.length})
            </h2>
            <div className="space-y-2">
              {registryModules.map((mod) => (
                <div
                  key={mod.id}
                  className="rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] p-3 space-y-1"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-xs font-mono font-bold text-[var(--jx-text)]">
                      {mod.id}
                    </span>
                    <span className="text-[10px] font-mono text-[var(--jx-accent)]">
                      {mod.kind} · {mod.packId} · v{mod.version}
                    </span>
                  </div>
                  <p className="text-xs text-[var(--jx-text-2)]">{mod.docs.summary}</p>
                  <p className="text-[11px] font-mono text-[var(--jx-text-3)] break-words">
                    {mod.docs.props}
                  </p>
                </div>
              ))}
            </div>
          </div>

          <div className="rounded-[18px] bg-[var(--jx-surface)] border border-[var(--jx-border)] p-4 space-y-2">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-xs font-semibold uppercase tracking-wider text-[var(--jx-text-3)]">
                describeRegistryForPrompt
              </h2>
              <span className="text-xs font-mono text-[var(--jx-text-2)]">
                {promptDoc.length} / 3500 chars
              </span>
            </div>
            <pre className="w-full overflow-x-auto rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] p-3 text-[11px] font-mono text-[var(--jx-text-2)] leading-[1.5] whitespace-pre-wrap break-words">
              {promptDoc}
            </pre>
          </div>
        </section>
      )}
    </div>
  );
}

function StatTile({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] p-2.5 space-y-0.5 min-w-0">
      <p className="text-[10px] uppercase tracking-wider text-[var(--jx-text-3)]">{label}</p>
      <p className="text-xs font-mono font-semibold text-[var(--jx-text)] truncate">{value}</p>
    </div>
  );
}
