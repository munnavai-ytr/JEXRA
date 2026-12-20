'use client';

import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  ChevronDown,
  ChevronRight,
  Info,
  KeyRound,
  MoreVertical,
  RefreshCw,
  Sparkles,
} from 'lucide-react';
import type { ChatProgress, SavedKey } from '@/lib/ai/types';
import { computeScenePlanHash, computeSourceSceneHash } from '@/lib/film/plan';
import type { ShotEditPatch } from '@/lib/film/plan/edit';
import { buildTimeline, type TimelineBounds } from '@/lib/film/plan/timeline';
import {
  formatMmSs,
  type FilmHour,
  type FilmPlan,
  type FilmScene,
  type FilmSetId,
  type Lang,
  type ScriptAnalysis,
  type TimingResult,
} from '@/lib/film/types';
import { FilmActionBar, FilmActionBarSpacer } from '../FilmActionBar';
import { SceneDetailSheet } from '../characters/CharacterSheets';
import { PlanProgressCard } from '../plan/PlanProgressCard';
import { PlanSceneCard } from '../plan/PlanSceneCard';
import { PlanTimelineBar } from '../plan/PlanTimelineBar';
import { ShotSheet } from '../plan/ShotSheet';

export interface PlanStepProps {
  language?: Lang;
  analysis?: ScriptAnalysis;
  timing?: TimingResult;
  voiceBounds?: TimelineBounds;
  plan?: FilmPlan;
  isPlanStale: boolean;
  planning: boolean;
  activeSceneIds: string[];
  replanningSceneId: string | null;
  progress: ChatProgress | null;
  planError: string | null;
  activeKey: SavedKey | null;
  activeModelId: string;
  needsSecret: boolean;
  onOpenKeyPicker: () => void;
  onOpenModelPicker: () => void;
  onAddKey: () => void;
  onStartPlanning: () => void;
  onReplanAll: () => void;
  onUseBasicAll: () => void;
  onCancelPlanning: () => void;
  onReplanScene: (sceneId: string, note: string) => void;
  onUseBasicScene: (sceneId: string) => void;
  onEditShot: (sceneId: string, shotIndex: number, patch: ShotEditPatch) => string | null;
  onChangeSceneLocation: (sceneId: string, setId: FilmSetId, hour: FilmHour) => void;
  onBack: () => void;
  onCreate: () => void;
}

export function PlanStep({
  language,
  analysis,
  timing,
  voiceBounds,
  plan,
  isPlanStale,
  planning,
  activeSceneIds,
  replanningSceneId,
  progress,
  planError,
  activeKey,
  activeModelId,
  needsSecret,
  onOpenKeyPicker,
  onOpenModelPicker,
  onAddKey,
  onStartPlanning,
  onReplanAll,
  onUseBasicAll,
  onCancelPlanning,
  onReplanScene,
  onUseBasicScene,
  onEditShot,
  onChangeSceneLocation,
  onBack,
  onCreate,
}: PlanStepProps) {
  const [expandedSceneId, setExpandedSceneId] = useState<string | null>(
    () => plan?.scenes[0]?.sceneId ?? null
  );
  const [shotTarget, setShotTarget] = useState<{ sceneId: string; shotIndex: number } | null>(null);
  const [locationTargetId, setLocationTargetId] = useState<string | null>(null);
  const [notesExpanded, setNotesExpanded] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement | null>(null);

  // Close overflow menu on outside click / Escape
  useEffect(() => {
    if (!menuOpen) return;
    const onDocDown = (e: PointerEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setMenuOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setMenuOpen(false);
    };
    document.addEventListener('pointerdown', onDocDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('pointerdown', onDocDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [menuOpen]);

  const metaById = useMemo(
    () => new Map((analysis?.scenes ?? []).map((s) => [s.id, s])),
    [analysis]
  );
  const characters = analysis?.characters ?? [];
  const totalShots = useMemo(
    () => (plan?.scenes ?? []).reduce((sum, s) => sum + s.skeleton.length, 0),
    [plan]
  );
  const anyBasic = useMemo(
    () => (plan?.scenes ?? []).some((s) => s.status === 'basic'),
    [plan]
  );
  const doneScenes = useMemo(
    () => (plan?.scenes ?? []).filter((s) => s.status === 'ready' || s.status === 'basic').length,
    [plan]
  );
  const totalScenes = plan?.scenes.length ?? analysis?.scenes.length ?? 0;
  const allScenesReady = Boolean(
    plan &&
      plan.scenes.length > 0 &&
      plan.scenes.every((s) => s.status === 'ready' || s.status === 'basic')
  );

  // Ensure first scene auto-expands cleanly when plan first arrives
  const effectiveExpandedId = useMemo(() => {
    if (expandedSceneId && plan?.scenes.some((s) => s.sceneId === expandedSceneId)) {
      return expandedSceneId;
    }
    return plan?.scenes[0]?.sceneId ?? null;
  }, [expandedSceneId, plan]);

  const staleSceneIds = useMemo(() => {
    const out = new Set<string>();
    if (!plan || !analysis) return out;
    const needsFallbackTimeline = plan.scenes.some((sp) => !sp.sourceHash);
    const fallbackTimelineById =
      needsFallbackTimeline && timing
        ? new Map(
            buildTimeline(timing, analysis, analysis.scenes, voiceBounds).scenes.map((ts) => [
              ts.sceneId,
              ts.source,
            ])
          )
        : null;

    for (const sp of plan.scenes) {
      if (sp.sourceHash) {
        const srcIds = sp.sourceSceneIds && sp.sourceSceneIds.length > 0 ? sp.sourceSceneIds : [sp.sceneId];
        const expected = computeSourceSceneHash(srcIds, analysis);
        if (expected !== sp.sourceHash) out.add(sp.sceneId);
      } else {
        const tlSource = fallbackTimelineById?.get(sp.sceneId) ?? metaById.get(sp.sceneId);
        if (!tlSource) continue;
        const expected = computeScenePlanHash(tlSource, analysis.characters, analysis.scriptHash);
        if (expected !== sp.planHash) out.add(sp.sceneId);
      }
    }
    return out;
  }, [plan, analysis, timing, voiceBounds, metaById]);

  const busyAny = planning || Boolean(replanningSceneId);

  const shotTargetScene = shotTarget
    ? plan?.scenes.find((s) => s.sceneId === shotTarget.sceneId) ?? null
    : null;
  // Never keep ShotSheet open/queued when its target scene no longer has a spec
  const validShotTarget = shotTarget && shotTargetScene?.spec ? shotTarget : null;
  const locationTarget: FilmScene | null = locationTargetId
    ? metaById.get(locationTargetId) ?? null
    : null;

  const shortModelLabel = activeModelId
    ? activeModelId.split('/').pop() ?? activeModelId
    : 'Pick model';
  const canAi = Boolean(activeKey && !needsSecret && activeModelId);
  const canCreate = Boolean(allScenesReady && !isPlanStale && !busyAny);

  const disabledReason = useMemo(() => {
    if (planning) {
      const activeIdx = plan?.scenes.findIndex((s) => activeSceneIds.includes(s.sceneId)) ?? -1;
      return activeIdx >= 0 ? `Planning scene ${activeIdx + 1}…` : 'Planning scenes…';
    }
    if (replanningSceneId) return 'Updating scene plan…';
    if (!plan || plan.scenes.length === 0) return 'Add at least one scene';
    if (isPlanStale) return 'Plan needs an update';
    if (!allScenesReady) return `Finish planning all ${plan.scenes.length} scenes`;
    return null;
  }, [planning, replanningSceneId, plan, activeSceneIds, isPlanStale, allScenesReady]);

  const handleSelectTimelineScene = (sceneId: string) => {
    setExpandedSceneId(sceneId);
    if (typeof document !== 'undefined') {
      const el = document.getElementById(`plan-scene-${sceneId}`);
      el?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    }
  };

  return (
    <div className="space-y-4">
      {/* Header + overflow menu */}
      <div className="space-y-2.5">
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <h1 className="text-xl font-display font-bold text-[var(--jx-text)] leading-tight">
              Plan
            </h1>
            <p className="text-xs text-[var(--jx-text-2)] mt-0.5 leading-[1.45]">
              Here&apos;s how your video will look. Review it, then create.
            </p>
          </div>

          <div className="relative shrink-0" ref={menuRef}>
            <button
              type="button"
              onClick={() => setMenuOpen((v) => !v)}
              aria-label="Plan options"
              aria-expanded={menuOpen}
              className="min-w-[44px] min-h-[44px] rounded-xl bg-[var(--jx-surface)] border border-[var(--jx-border)] flex items-center justify-center text-[var(--jx-text-2)] hover:text-[var(--jx-text)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
            >
              <MoreVertical className="w-4 h-4" />
            </button>
            {menuOpen && (
              <div
                role="menu"
                className="absolute right-0 top-12 z-30 w-56 rounded-2xl bg-[var(--jx-surface)] border border-[var(--jx-border)] shadow-lg p-1.5 space-y-1"
              >
                <button
                  type="button"
                  role="menuitem"
                  disabled={busyAny}
                  onClick={() => {
                    setMenuOpen(false);
                    setShotTarget(null);
                    onReplanAll();
                  }}
                  className="w-full min-h-[44px] px-3 rounded-xl text-left text-xs font-semibold text-[var(--jx-text)] hover:bg-[var(--jx-surface-2)] disabled:opacity-45"
                >
                  Re-plan everything
                </button>
                <button
                  type="button"
                  role="menuitem"
                  disabled={busyAny}
                  onClick={() => {
                    setMenuOpen(false);
                    setShotTarget(null);
                    onUseBasicAll();
                  }}
                  className="w-full min-h-[44px] px-3 rounded-xl text-left text-xs font-semibold text-[var(--jx-text)] hover:bg-[var(--jx-surface-2)] disabled:opacity-45"
                >
                  Use basic plan for all scenes
                </button>
              </div>
            )}
          </div>
        </div>

        {/* Compact K1 key + model row */}
        <div className="flex items-center gap-2 flex-wrap">
          <button
            type="button"
            onClick={activeKey ? onOpenKeyPicker : onAddKey}
            className="min-h-[44px] px-3 rounded-xl bg-[var(--jx-surface)] border border-[var(--jx-border)] text-xs font-medium text-[var(--jx-text)] inline-flex items-center gap-1.5 max-w-[48%] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
          >
            <KeyRound className="w-3.5 h-3.5 text-[var(--jx-accent)] shrink-0" />
            <span className="truncate">{activeKey ? activeKey.label : 'Add API key'}</span>
          </button>

          {activeKey && (
            <button
              type="button"
              onClick={onOpenModelPicker}
              className="min-h-[44px] px-3 rounded-xl bg-[var(--jx-surface)] border border-[var(--jx-border)] text-xs font-medium text-[var(--jx-text-2)] inline-flex items-center gap-1.5 max-w-[50%] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
            >
              <Sparkles className="w-3.5 h-3.5 text-[var(--jx-accent)] shrink-0" />
              <span className="truncate font-mono text-xs">{shortModelLabel}</span>
            </button>
          )}
        </div>
      </div>

      {/* Summary strip */}
      {plan && (
        <div className="rounded-2xl bg-[var(--jx-surface)] border border-[var(--jx-border)] px-4 py-3 flex items-center justify-between gap-2 flex-wrap">
          <p className="text-xs font-semibold text-[var(--jx-text)] tabular-nums">
            {formatMmSs(plan.timeline.totalSec)} · {plan.scenes.length}{' '}
            {plan.scenes.length === 1 ? 'scene' : 'scenes'} · {totalShots} shots ·{' '}
            {characters.length} {characters.length === 1 ? 'character' : 'characters'}
          </p>
          {anyBasic && (
            <span className="text-[11px] font-semibold px-2 py-0.5 rounded-md bg-amber-500/15 text-amber-700 dark:text-amber-300 border border-amber-500/30">
              Basic camera plan
            </span>
          )}
        </div>
      )}

      {/* Stale plan banner */}
      {!planning && plan && isPlanStale && (
        <div
          role="status"
          className="rounded-2xl bg-amber-500/12 border border-amber-500/35 p-4 space-y-3"
        >
          <div className="flex items-start gap-2.5">
            <AlertTriangle className="w-4 h-4 text-amber-500 shrink-0 mt-0.5" />
            <p className="text-xs font-medium text-amber-900 dark:text-amber-200 leading-[1.5]">
              Your characters, locations, or script changed since this plan was made. Update the plan to keep everything in sync.
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={onReplanAll}
              className="min-h-[44px] px-3.5 rounded-xl jexra-gradient text-xs font-semibold inline-flex items-center gap-1.5"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              Update plan
            </button>
            <button
              type="button"
              onClick={onUseBasicAll}
              className="min-h-[44px] px-3.5 rounded-xl bg-[var(--jx-surface)] border border-[var(--jx-border)] text-xs font-semibold text-[var(--jx-text)]"
            >
              Use basic camera plan
            </button>
          </div>
        </div>
      )}

      {/* Active planning progress card */}
      {planning && plan && (
        <PlanProgressCard
          scenes={plan.scenes}
          metaById={metaById}
          activeSceneIds={activeSceneIds}
          modelLabel={shortModelLabel}
          progress={progress}
          onCancel={onCancelPlanning}
        />
      )}

      {/* Error card */}
      {!planning && planError && (
        <div
          role="alert"
          className="rounded-[20px] bg-[var(--jx-surface)] border border-rose-500/35 p-5 space-y-4"
        >
          <div className="flex items-start gap-3">
            <AlertCircle className="w-5 h-5 text-rose-500 shrink-0 mt-0.5" />
            <div className="space-y-1 min-w-0">
              <h2 className="text-sm font-semibold text-[var(--jx-text)]">
                Could not finish planning
              </h2>
              <p className="text-xs text-[var(--jx-text-2)] leading-[1.5]">{planError}</p>
            </div>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
            <button
              type="button"
              onClick={onStartPlanning}
              className="min-h-[44px] px-3 rounded-xl jexra-gradient text-xs font-semibold"
            >
              Try again
            </button>
            <button
              type="button"
              onClick={onOpenModelPicker}
              className="min-h-[44px] px-3 rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] text-xs font-semibold text-[var(--jx-text)]"
            >
              Change model
            </button>
            <button
              type="button"
              onClick={onUseBasicAll}
              className="min-h-[44px] px-3 rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] text-xs font-semibold text-[var(--jx-text)]"
            >
              Use basic camera plan
            </button>
          </div>
        </div>
      )}

      {/* Idle / no-key / partial resume card */}
      {!planning && !planError && !allScenesReady && (
        <div className="rounded-[20px] bg-[var(--jx-surface)] border border-[var(--jx-border)] p-5 space-y-4">
          <div className="flex items-start gap-3">
            <div className="w-10 h-10 rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] flex items-center justify-center shrink-0">
              {canAi ? (
                <Sparkles className="w-5 h-5 text-[var(--jx-accent)]" />
              ) : (
                <KeyRound className="w-5 h-5 text-[var(--jx-accent)]" />
              )}
            </div>
            <div className="space-y-1 min-w-0">
              <h2 className="text-base font-display font-semibold text-[var(--jx-text)]">
                {doneScenes > 0 && doneScenes < totalScenes
                  ? `${doneScenes} of ${totalScenes} scenes planned`
                  : canAi
                    ? 'Ready to plan your shots'
                    : needsSecret
                      ? 'Re-enter your API key'
                      : 'Connect an AI key or use basic plan'}
              </h2>
              <p className="text-xs text-[var(--jx-text-2)] leading-[1.5]">
                {doneScenes > 0 && doneScenes < totalScenes
                  ? 'Continue planning to finish the remaining scenes, or switch to a basic camera plan.'
                  : canAi
                    ? `Model: ${shortModelLabel}. Shots match your voice timing automatically.`
                    : 'Add a key for AI camera direction, or use the offline basic camera plan right away.'}
              </p>
            </div>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
            {canAi ? (
              <button
                type="button"
                onClick={onStartPlanning}
                className="min-h-[44px] px-3 rounded-xl jexra-gradient text-xs font-semibold"
              >
                {doneScenes > 0 ? 'Continue planning' : 'Start planning'}
              </button>
            ) : (
              <button
                type="button"
                onClick={needsSecret ? onOpenKeyPicker : onAddKey}
                className="min-h-[44px] px-3 rounded-xl jexra-gradient text-xs font-semibold"
              >
                {needsSecret ? 'Choose key' : 'Add API key'}
              </button>
            )}
            <button
              type="button"
              onClick={onOpenModelPicker}
              className="min-h-[44px] px-3 rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] text-xs font-semibold text-[var(--jx-text)]"
            >
              Change model
            </button>
            <button
              type="button"
              onClick={onUseBasicAll}
              className="min-h-[44px] px-3 rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] text-xs font-semibold text-[var(--jx-text)]"
            >
              Use basic camera plan
            </button>
          </div>
        </div>
      )}

      {/* Timeline bar + scene accordion cards */}
      {plan && plan.scenes.length > 0 && (
        <>
          <PlanTimelineBar
            scenes={plan.scenes}
            metaById={metaById}
            totalSec={plan.timeline.totalSec}
            selectedSceneId={effectiveExpandedId}
            onSelect={handleSelectTimelineScene}
          />

          <section className="space-y-3" aria-label="Planned scenes">
            {plan.scenes.map((sc, idx) => (
              <PlanSceneCard
                key={sc.sceneId}
                sceneIndex={idx}
                scenePlan={sc}
                sceneMeta={metaById.get(sc.sceneId)}
                characters={characters}
                language={language}
                expanded={effectiveExpandedId === sc.sceneId}
                replanning={replanningSceneId === sc.sceneId}
                busyAny={busyAny}
                staleForScene={staleSceneIds.has(sc.sceneId)}
                canAiReplan={canAi}
                onToggleExpand={(id) =>
                  setExpandedSceneId((prev) => (prev === id ? null : id))
                }
                onOpenShot={(sceneId, shotIndex) => {
                  if (busyAny) return;
                  setShotTarget({ sceneId, shotIndex });
                }}
                onReplanScene={(id, note) => {
                  if (busyAny) return;
                  if (shotTarget?.sceneId === id) setShotTarget(null);
                  onReplanScene(id, note);
                }}
                onUseBasicScene={(id) => {
                  if (busyAny) return;
                  if (shotTarget?.sceneId === id) setShotTarget(null);
                  onUseBasicScene(id);
                }}
                onOpenChangeLocation={(id) => {
                  if (busyAny) return;
                  setLocationTargetId(id);
                }}
              />
            ))}
          </section>
        </>
      )}

      {/* Collapsed honest limits notes card */}
      <section className="rounded-2xl bg-[var(--jx-surface)] border border-[var(--jx-border)] overflow-hidden">
        <button
          type="button"
          onClick={() => setNotesExpanded((v) => !v)}
          aria-expanded={notesExpanded}
          className="w-full min-h-[48px] px-4 flex items-center justify-between gap-2 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
        >
          <span className="inline-flex items-center gap-2 text-xs font-semibold text-[var(--jx-text-2)]">
            <Info className="w-4 h-4 shrink-0" />
            Plan notes &amp; limits
          </span>
          {notesExpanded ? (
            <ChevronDown className="w-4 h-4 text-[var(--jx-text-2)]" />
          ) : (
            <ChevronRight className="w-4 h-4 text-[var(--jx-text-2)]" />
          )}
        </button>
        {notesExpanded && (
          <div className="px-4 pb-3.5 pt-1 border-t border-[var(--jx-border)]">
            <p className="text-xs text-[var(--jx-text-2)] leading-[1.6]">
              Up to 3 characters appear at once. Extras are shown as 1–2 background people. 3 locations are available right now.
            </p>
          </div>
        )}
      </section>

      <FilmActionBarSpacer />

      <FilmActionBar disabledReason={disabledReason ?? 'Next: your video is built from this plan.'}>
        <button
          type="button"
          onClick={onBack}
          className="min-h-[46px] px-4 rounded-xl bg-[var(--jx-surface)] border border-[var(--jx-border)] text-sm font-semibold text-[var(--jx-text)] inline-flex items-center gap-1.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
        >
          <ArrowLeft className="w-4 h-4" />
          Back
        </button>
        <button
          type="button"
          disabled={!canCreate}
          onClick={onCreate}
          className="flex-1 min-h-[46px] px-5 rounded-xl jexra-gradient text-sm font-semibold inline-flex items-center justify-center gap-1.5 disabled:opacity-45 disabled:cursor-not-allowed focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
        >
          Create video
          <ArrowRight className="w-4 h-4" />
        </button>
      </FilmActionBar>

      {/* Camera-only shot edit sheet */}
      <ShotSheet
        key={validShotTarget ? `${validShotTarget.sceneId}:${validShotTarget.shotIndex}` : 'closed'}
        scenePlan={validShotTarget ? shotTargetScene : null}
        shotIndex={validShotTarget?.shotIndex ?? null}
        characters={characters}
        language={language}
        onEdit={onEditShot}
        onClose={() => setShotTarget(null)}
      />

      {/* N2 Scene location editor */}
      <SceneDetailSheet
        scene={locationTarget}
        onChangeLocation={onChangeSceneLocation}
        onClose={() => setLocationTargetId(null)}
      />
    </div>
  );
}
