'use client';

import React, { useMemo, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  ChevronDown,
  ChevronRight,
  KeyRound,
  Lock,
  MapPin,
  MoreHorizontal,
  Plus,
  RefreshCw,
  Sparkles,
  Users,
  Wand2,
} from 'lucide-react';
import type { AnalysisError } from '@/lib/film/analysis';
import { HOUR_LABELS, getCastLook, getFilmSet } from '@/lib/film/castLooks';
import type { PatchCharacterInput } from '@/lib/film/reducerHelpers';
import {
  FILM_ANALYSIS_LIMITS,
  formatMmSs,
  type CharRole,
  type FilmHour,
  type FilmScene,
  type FilmSetId,
  type ScriptAnalysis,
} from '@/lib/film/types';
import type { ChatProgress, SavedKey } from '@/lib/ai/types';
import { FilmActionBar, FilmActionBarSpacer } from '../FilmActionBar';
import { AnalysisLoader } from '../characters/AnalysisLoader';
import { CastAvatar } from '../characters/CastAvatar';
import {
  AddCharacterSheet,
  ChangeLookSheet,
  CharacterActionsSheet,
  SceneDetailSheet,
} from '../characters/CharacterSheets';

export interface CharactersStepProps {
  analysis?: ScriptAnalysis;
  isAnalysisStale: boolean;
  analyzing: boolean;
  progress: ChatProgress | null;
  analysisError: AnalysisError | null;
  activeKey: SavedKey | null;
  activeModelId: string;
  needsSecret: boolean;
  onOpenKeyPicker: () => void;
  onOpenModelPicker: () => void;
  onAddKey: () => void;
  onRunAnalysis: () => void;
  onRefreshAnalysisDirect: () => void;
  onAcceptStaleAnalysis: () => void;
  onCancelAnalysis: () => void;
  onUseFallback: () => void;
  onAddCharacter: (input: { name: string; role: CharRole; lookId?: string }) => string | null;
  onPatchCharacter: (id: string, patch: PatchCharacterInput) => string | null;
  onRemoveCharacter: (id: string) => void;
  onToggleAutoAi: (next: boolean) => void;
  onChangeSceneLocation: (sceneId: string, setId: FilmSetId, hour: FilmHour) => void;
  onBack: () => void;
  onNext: () => void;
}

export function CharactersStep({
  analysis,
  isAnalysisStale,
  analyzing,
  progress,
  analysisError,
  activeKey,
  activeModelId,
  needsSecret,
  onOpenKeyPicker,
  onOpenModelPicker,
  onAddKey,
  onRunAnalysis,
  onRefreshAnalysisDirect,
  onAcceptStaleAnalysis,
  onCancelAnalysis,
  onUseFallback,
  onAddCharacter,
  onPatchCharacter,
  onRemoveCharacter,
  onToggleAutoAi,
  onChangeSceneLocation,
  onBack,
  onNext,
}: CharactersStepProps) {
  const [addOpen, setAddOpen] = useState(false);
  const [lookTargetId, setLookTargetId] = useState<string | null>(null);
  const [actionTargetId, setActionTargetId] = useState<string | null>(null);
  const [sceneTargetId, setSceneTargetId] = useState<string | null>(null);
  const [extrasExpanded, setExtrasExpanded] = useState(false);

  const lookTarget = useMemo(
    () => (lookTargetId ? analysis?.characters.find((c) => c.id === lookTargetId) ?? null : null),
    [analysis, lookTargetId]
  );
  const actionTarget = useMemo(
    () =>
      actionTargetId ? analysis?.characters.find((c) => c.id === actionTargetId) ?? null : null,
    [analysis, actionTargetId]
  );
  const sceneTarget = useMemo(
    () => (sceneTargetId ? analysis?.scenes.find((s) => s.id === sceneTargetId) ?? null : null),
    [analysis, sceneTargetId]
  );

  const mainChars = useMemo(
    () => (analysis?.characters ?? []).filter((c) => c.role === 'main'),
    [analysis]
  );
  const supportingChars = useMemo(
    () => (analysis?.characters ?? []).filter((c) => c.role === 'supporting'),
    [analysis]
  );

  const extrasByScene = useMemo(() => {
    const out: Array<{ sceneId: string; sceneTitle: string; extras: FilmScene['extras'] }> = [];
    for (const sc of analysis?.scenes ?? []) {
      if (sc.extras.length > 0) {
        out.push({ sceneId: sc.id, sceneTitle: sc.title, extras: sc.extras });
      }
    }
    return out;
  }, [analysis]);

  const totalExtraGroups = extrasByScene.reduce((sum, g) => sum + g.extras.length, 0);
  const atCharCap = (analysis?.characters.length ?? 0) >= FILM_ANALYSIS_LIMITS.maxTotalCharacters;
  const canContinue = Boolean(
    analysis && analysis.characters.length >= 1 && !analyzing && !isAnalysisStale
  );

  const disabledReason = useMemo(() => {
    if (analyzing) return 'Analyzing script characters…';
    if (analysis && isAnalysisStale) {
      return 'Script or timing changed — update characters or keep current cast.';
    }
    if (!analysis) {
      if (!activeKey) return 'Add an API key or use basic analysis.';
      if (needsSecret) return 'Re-enter your API key or use basic analysis.';
      if (!activeModelId) return 'Choose a model or use basic analysis.';
      return 'Run analysis or choose basic analysis.';
    }
    return null;
  }, [analyzing, analysis, isAnalysisStale, activeKey, needsSecret, activeModelId]);

  const shortModelLabel = activeModelId
    ? activeModelId.split('/').pop() ?? activeModelId
    : 'Pick model';

  return (
    <div className="space-y-4">
      {/* Header + AI selector row */}
      <div className="space-y-2.5">
        <div className="flex items-start justify-between gap-2">
          <div>
            <h1 className="text-xl font-display font-bold text-[var(--jx-text)] leading-tight">
              Characters
            </h1>
            <p className="text-xs text-[var(--jx-text-2)] mt-0.5 leading-[1.45]">
              Review your cast, adjust looks, and check scenes.
            </p>
          </div>
          {analysis && !analyzing && (
            <button
              type="button"
              onClick={onRunAnalysis}
              aria-label="Re-analyze script"
              className="min-h-[44px] px-3 rounded-xl bg-[var(--jx-surface)] border border-[var(--jx-border)] text-xs font-medium text-[var(--jx-text-2)] hover:text-[var(--jx-text)] inline-flex items-center gap-1.5 shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              Re-analyze
            </button>
          )}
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

      {/* State 1: Active analysis loading */}
      {analyzing && (
        <AnalysisLoader
          modelLabel={shortModelLabel}
          progress={progress}
          onCancel={onCancelAnalysis}
        />
      )}

      {/* State 2A: Missing API key / missing session secret (when no analysis yet) */}
      {!analyzing && !analysis && (!activeKey || needsSecret) && !analysisError && (
        <div className="rounded-[20px] bg-[var(--jx-surface)] border border-[var(--jx-border)] p-5 space-y-4">
          <div className="flex items-start gap-3">
            <div className="w-10 h-10 rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] flex items-center justify-center shrink-0">
              <KeyRound className="w-5 h-5 text-[var(--jx-accent)]" />
            </div>
            <div className="space-y-1 min-w-0">
              <h2 className="text-base font-display font-semibold text-[var(--jx-text)]">
                {needsSecret ? 'Re-enter your API key' : 'Connect an AI key'}
              </h2>
              <p className="text-xs text-[var(--jx-text-2)] leading-[1.5]">
                {needsSecret
                  ? 'This session-only key was cleared when the tab closed. Re-enter it or continue with basic analysis.'
                  : 'Add an API key so JEXRA can find characters and scenes from your script, or skip AI for now.'}
              </p>
            </div>
          </div>
          <div className="flex flex-col sm:flex-row gap-2">
            <button
              type="button"
              onClick={needsSecret ? onOpenKeyPicker : onAddKey}
              className="flex-1 min-h-[44px] px-4 rounded-xl jexra-gradient text-sm font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
            >
              {needsSecret ? 'Choose key' : 'Add API key'}
            </button>
            <button
              type="button"
              onClick={onUseFallback}
              className="flex-1 min-h-[44px] px-4 rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] text-sm font-semibold text-[var(--jx-text)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
            >
              Use basic analysis
            </button>
          </div>
        </div>
      )}

      {/* State 2B: Idle ready state (key exists, not yet analyzed or user canceled) */}
      {!analyzing && !analysis && activeKey && !needsSecret && !analysisError && (
        <div className="rounded-[20px] bg-[var(--jx-surface)] border border-[var(--jx-border)] p-5 space-y-4">
          <div className="flex items-start gap-3">
            <div className="w-10 h-10 rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] flex items-center justify-center shrink-0">
              <Sparkles className="w-5 h-5 text-[var(--jx-accent)]" />
            </div>
            <div className="space-y-1 min-w-0">
              <h2 className="text-base font-display font-semibold text-[var(--jx-text)]">
                Ready to read your script
              </h2>
              <p className="text-xs text-[var(--jx-text-2)] leading-[1.5]">
                {activeModelId
                  ? `Model: ${shortModelLabel}. Tap Start analysis or switch models anytime.`
                  : 'Choose a model for this key, or use basic offline analysis.'}
              </p>
            </div>
          </div>
          <div className="flex flex-col sm:flex-row gap-2">
            {activeModelId ? (
              <button
                type="button"
                onClick={onRunAnalysis}
                className="flex-1 min-h-[44px] px-4 rounded-xl jexra-gradient text-sm font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
              >
                Start analysis
              </button>
            ) : (
              <button
                type="button"
                onClick={onOpenModelPicker}
                className="flex-1 min-h-[44px] px-4 rounded-xl jexra-gradient text-sm font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
              >
                Choose model
              </button>
            )}
            {activeModelId && (
              <button
                type="button"
                onClick={onOpenModelPicker}
                className="min-h-[44px] px-4 rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] text-sm font-semibold text-[var(--jx-text)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
              >
                Change model
              </button>
            )}
            <button
              type="button"
              onClick={onUseFallback}
              className="min-h-[44px] px-4 rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] text-sm font-semibold text-[var(--jx-text)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
            >
              Use basic analysis
            </button>
          </div>
        </div>
      )}

      {/* State 3: Error card */}
      {!analyzing && analysisError && !analysis && (
        <div
          role="alert"
          className="rounded-[20px] bg-[var(--jx-surface)] border border-rose-500/35 p-5 space-y-4"
        >
          <div className="flex items-start gap-3">
            <AlertCircle className="w-5 h-5 text-rose-500 shrink-0 mt-0.5" />
            <div className="space-y-1 min-w-0">
              <h2 className="text-sm font-semibold text-[var(--jx-text)]">
                Could not analyze script
              </h2>
              <p className="text-xs text-[var(--jx-text-2)] leading-[1.5]">
                {analysisError.friendlyMessage}
              </p>
            </div>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
            <button
              type="button"
              onClick={onRunAnalysis}
              className="min-h-[44px] px-3 rounded-xl jexra-gradient text-xs font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
            >
              Try again
            </button>
            <button
              type="button"
              onClick={onOpenModelPicker}
              className="min-h-[44px] px-3 rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] text-xs font-semibold text-[var(--jx-text)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
            >
              Change model
            </button>
            <button
              type="button"
              onClick={onUseFallback}
              className="min-h-[44px] px-3 rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] text-xs font-semibold text-[var(--jx-text)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
            >
              Use basic analysis
            </button>
          </div>
        </div>
      )}

      {/* State 4: Loaded Analysis */}
      {!analyzing && analysis && (
        <>
          {/* Stale-analysis banner */}
          {isAnalysisStale && (
            <div
              role="status"
              className="rounded-2xl bg-amber-500/12 border border-amber-500/35 p-4 space-y-3"
            >
              <div className="flex items-start gap-2.5">
                <AlertTriangle className="w-4 h-4 text-amber-500 shrink-0 mt-0.5" />
                <p className="text-xs font-medium text-amber-900 dark:text-amber-200 leading-[1.5]">
                  Your script or timing changed since these characters were detected. Update characters or keep your current cast.
                </p>
              </div>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={onRefreshAnalysisDirect}
                  className="min-h-[44px] px-3.5 rounded-xl jexra-gradient text-xs font-semibold inline-flex items-center gap-1.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                  Update characters
                </button>
                <button
                  type="button"
                  onClick={onAcceptStaleAnalysis}
                  className="min-h-[44px] px-3.5 rounded-xl bg-[var(--jx-surface)] border border-[var(--jx-border)] text-xs font-semibold text-[var(--jx-text)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
                >
                  Use current cast
                </button>
              </div>
            </div>
          )}

          {/* Inline error toast if a re-analysis attempt failed while keeping old data */}
          {analysisError && (
            <div
              role="alert"
              className="rounded-xl bg-rose-500/10 border border-rose-500/30 px-3.5 py-2.5 flex items-center justify-between gap-2 text-xs text-rose-600 dark:text-rose-300"
            >
              <span className="min-w-0 leading-[1.45]">{analysisError.friendlyMessage}</span>
              <button
                type="button"
                onClick={onRunAnalysis}
                className="min-h-[44px] px-2 font-semibold underline shrink-0"
              >
                Retry
              </button>
            </div>
          )}

          {/* Logline summary card */}
          {analysis.logline && (
            <div className="rounded-2xl bg-[var(--jx-surface)] border border-[var(--jx-border)] px-4 py-3 space-y-1">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold uppercase tracking-wider text-[var(--jx-text-2)]">
                  {analysis.source === 'fallback' ? 'Basic breakdown' : 'Story summary'}
                </span>
                <span className="text-xs text-[var(--jx-text-2)] tabular-nums">
                  {analysis.characters.length} cast · {analysis.scenes.length} scenes
                </span>
              </div>
              <p className="text-sm text-[var(--jx-text)] leading-[1.65] py-0.5 break-words">
                {analysis.logline}
              </p>
            </div>
          )}

          {/* 3-tile mode bar: Add / Create (locked) / Auto AI */}
          <div className="grid grid-cols-3 gap-2">
            <button
              type="button"
              disabled={atCharCap}
              onClick={() => setAddOpen(true)}
              className="min-h-[72px] p-2.5 rounded-2xl bg-[var(--jx-surface)] border border-[var(--jx-border)] flex flex-col items-center justify-center gap-1 text-center hover:border-[var(--jx-accent)]/50 disabled:opacity-50 disabled:cursor-not-allowed focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
            >
              <Plus className="w-4 h-4 text-[var(--jx-accent)]" />
              <span className="text-xs font-semibold text-[var(--jx-text)] leading-tight">
                {atCharCap ? 'Max 7 looks used' : 'Add character'}
              </span>
            </button>

            <button
              type="button"
              disabled
              aria-disabled="true"
              className="min-h-[72px] p-2.5 rounded-2xl bg-[var(--jx-surface-2)]/70 border border-[var(--jx-border)] flex flex-col items-center justify-center gap-1 text-center opacity-75 cursor-not-allowed"
            >
              <Lock className="w-4 h-4 text-[var(--jx-text-2)]" />
              <span className="text-xs font-semibold text-[var(--jx-text-2)] leading-tight">
                Create character
              </span>
              <span className="text-xs font-medium text-[var(--jx-text-2)]">Coming soon</span>
            </button>

            <button
              type="button"
              role="switch"
              aria-checked={analysis.autoAi}
              onClick={() => onToggleAutoAi(!analysis.autoAi)}
              className={`min-h-[72px] p-2.5 rounded-2xl border flex flex-col items-center justify-center gap-1 text-center transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)] ${
                analysis.autoAi
                  ? 'bg-[var(--jx-accent)]/12 border-[var(--jx-accent)]'
                  : 'bg-[var(--jx-surface)] border-[var(--jx-border)]'
              }`}
            >
              <Wand2
                className={`w-4 h-4 ${
                  analysis.autoAi ? 'text-[var(--jx-accent)]' : 'text-[var(--jx-text-2)]'
                }`}
              />
              <span className="text-xs font-semibold text-[var(--jx-text)] leading-tight">
                Auto AI
              </span>
              <span className="text-xs font-medium text-[var(--jx-text-2)]">
                {analysis.autoAi ? 'On' : 'Off'}
              </span>
            </button>
          </div>

          {/* Main Characters — horizontal snap-scroll portrait row */}
          <section className="space-y-2">
            <div className="flex items-center justify-between px-0.5">
              <h2 className="text-xs font-semibold uppercase tracking-wider text-[var(--jx-text-2)]">
                Main characters ({mainChars.length})
              </h2>
              {atCharCap && (
                <span className="text-xs text-[var(--jx-text-2)]">
                  Max {FILM_ANALYSIS_LIMITS.maxTotalCharacters} looks
                </span>
              )}
            </div>

            {mainChars.length === 0 ? (
              <p className="rounded-2xl bg-[var(--jx-surface)] border border-[var(--jx-border)] px-4 py-3 text-xs text-[var(--jx-text-2)]">
                No main characters marked yet. Tap a supporting character to promote them.
              </p>
            ) : (
              <div className="flex gap-3 overflow-x-auto snap-x snap-mandatory pb-1 -mx-1 px-1">
                {mainChars.map((c) => {
                  const look = getCastLook(c.lookId);
                  return (
                    <article
                      key={c.id}
                      className="snap-start shrink-0 w-[166px] rounded-[20px] bg-[var(--jx-surface)] border border-[var(--jx-border)] p-3 flex flex-col gap-2.5"
                    >
                      <div className="flex items-start justify-between gap-1">
                        <CastAvatar lookId={c.lookId} size="md" />
                        <button
                          type="button"
                          onClick={() => setActionTargetId(c.id)}
                          aria-label={`Edit ${c.name}`}
                          className="min-w-[44px] min-h-[44px] -mr-2 -mt-2 rounded-xl flex items-center justify-center text-[var(--jx-text-2)] hover:text-[var(--jx-text)] hover:bg-[var(--jx-surface-2)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
                        >
                          <MoreHorizontal className="w-4 h-4" />
                        </button>
                      </div>

                      <div className="min-w-0 space-y-0.5 flex-1">
                        <h3 className="text-sm font-display font-semibold text-[var(--jx-text)] truncate leading-[1.65] py-0.5">
                          {c.name}
                        </h3>
                        <p className="text-xs text-[var(--jx-text-2)] line-clamp-2 leading-[1.5]">
                          {c.summary || look.label}
                        </p>
                        {!c.inScript && c.origin === 'user' && (
                          <p className="text-xs text-amber-600 dark:text-amber-400">
                            Not found in script
                          </p>
                        )}
                      </div>

                      <button
                        type="button"
                        onClick={() => setLookTargetId(c.id)}
                        className="w-full min-h-[44px] px-2.5 rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] text-xs font-semibold text-[var(--jx-text)] inline-flex items-center justify-center gap-1 hover:border-[var(--jx-accent)]/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
                      >
                        {c.lookLocked && <Lock className="w-3 h-3 text-[var(--jx-accent)]" />}
                        <span className="truncate">{look.label}</span>
                      </button>
                    </article>
                  );
                })}
              </div>
            )}
          </section>

          {/* Supporting Characters — interactive list */}
          {supportingChars.length > 0 && (
            <section className="space-y-2">
              <h2 className="text-xs font-semibold uppercase tracking-wider text-[var(--jx-text-2)] px-0.5">
                Supporting ({supportingChars.length})
              </h2>
              <div className="space-y-2">
                {supportingChars.map((c) => {
                  const look = getCastLook(c.lookId);
                  return (
                    <div
                      key={c.id}
                      className="rounded-2xl bg-[var(--jx-surface)] border border-[var(--jx-border)] px-3 py-2 flex items-center gap-2"
                    >
                      <button
                        type="button"
                        onClick={() => setActionTargetId(c.id)}
                        className="min-w-0 flex-1 min-h-[44px] flex items-center gap-3 text-left rounded-xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
                      >
                        <CastAvatar lookId={c.lookId} size="sm" />
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-1.5 min-w-0">
                            <span className="text-sm font-semibold text-[var(--jx-text)] truncate leading-[1.65] py-0.5">
                              {c.name}
                            </span>
                            {!c.inScript && c.origin === 'user' && (
                              <span className="text-xs text-amber-600 dark:text-amber-400 shrink-0">
                                Not in script
                              </span>
                            )}
                          </div>
                          <p className="text-xs text-[var(--jx-text-2)] truncate">
                            {c.summary || look.label}
                          </p>
                        </div>
                      </button>

                      <button
                        type="button"
                        onClick={() => setLookTargetId(c.id)}
                        className="min-h-[44px] px-2.5 rounded-lg bg-[var(--jx-surface-2)] border border-[var(--jx-border)] text-xs font-medium text-[var(--jx-text)] shrink-0 inline-flex items-center gap-1 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
                      >
                        {c.lookLocked && <Lock className="w-3 h-3 text-[var(--jx-accent)]" />}
                        {look.label}
                      </button>
                      <button
                        type="button"
                        onClick={() => setActionTargetId(c.id)}
                        aria-label={`Edit ${c.name}`}
                        className="min-w-[44px] min-h-[44px] rounded-xl flex items-center justify-center text-[var(--jx-text-2)] hover:text-[var(--jx-text)] hover:bg-[var(--jx-surface-2)] shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
                      >
                        <MoreHorizontal className="w-4 h-4" />
                      </button>
                    </div>
                  );
                })}
              </div>
            </section>
          )}

          {/* Background Extras — read-only collapsed accordion */}
          {totalExtraGroups > 0 && (
            <section className="rounded-2xl bg-[var(--jx-surface)] border border-[var(--jx-border)] overflow-hidden">
              <button
                type="button"
                onClick={() => setExtrasExpanded((v) => !v)}
                aria-expanded={extrasExpanded}
                className="w-full min-h-[48px] px-4 flex items-center justify-between gap-2 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
              >
                <span className="inline-flex items-center gap-2 text-xs font-semibold text-[var(--jx-text)]">
                  <Users className="w-4 h-4 text-[var(--jx-text-2)]" />
                  Background extras ({totalExtraGroups})
                </span>
                {extrasExpanded ? (
                  <ChevronDown className="w-4 h-4 text-[var(--jx-text-2)]" />
                ) : (
                  <ChevronRight className="w-4 h-4 text-[var(--jx-text-2)]" />
                )}
              </button>
              {extrasExpanded && (
                <div className="px-4 pb-3.5 pt-1 border-t border-[var(--jx-border)] space-y-2.5">
                  {extrasByScene.map((group) => (
                    <div key={group.sceneId} className="space-y-1">
                      <p className="text-xs font-semibold text-[var(--jx-text-2)] leading-[1.65]">
                        {group.sceneTitle}
                      </p>
                      <ul className="space-y-1">
                        {group.extras.map((ex, i) => (
                          <li
                            key={`${ex.label}-${i}`}
                            className="text-xs text-[var(--jx-text)] flex items-center justify-between gap-2"
                          >
                            <span className="truncate leading-[1.65] py-0.5">{ex.label}</span>
                            <span className="text-xs text-[var(--jx-text-2)] tabular-nums shrink-0">
                              ~{ex.count} people
                            </span>
                          </li>
                        ))}
                      </ul>
                    </div>
                  ))}
                </div>
              )}
            </section>
          )}

          {/* Scenes strip with location & hour editor */}
          {analysis.scenes.length > 0 && (
            <section className="space-y-2">
              <h2 className="text-xs font-semibold uppercase tracking-wider text-[var(--jx-text-2)] px-0.5">
                Scenes ({analysis.scenes.length})
              </h2>
              <div className="space-y-2">
                {analysis.scenes.map((sc, idx) => {
                  const setMeta = getFilmSet(sc.setId);
                  return (
                    <button
                      key={sc.id}
                      type="button"
                      onClick={() => setSceneTargetId(sc.id)}
                      className="w-full min-h-[56px] rounded-2xl bg-[var(--jx-surface)] border border-[var(--jx-border)] px-3.5 py-3 text-left flex items-center justify-between gap-3 hover:border-[var(--jx-accent)]/50 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
                    >
                      <div className="min-w-0 space-y-0.5">
                        <p className="text-sm font-semibold text-[var(--jx-text)] truncate leading-[1.65] py-0.5">
                          {idx + 1}. {sc.title}
                        </p>
                        <p className="text-xs text-[var(--jx-text-2)] inline-flex items-center gap-1.5 flex-wrap">
                          <MapPin className="w-3 h-3 text-[var(--jx-accent)] shrink-0" />
                          <span>{setMeta.name}</span>
                          <span>·</span>
                          <span>{HOUR_LABELS[sc.hour]}</span>
                          <span>·</span>
                          <span className="tabular-nums">
                            {formatMmSs(sc.start)}–{formatMmSs(sc.end)}
                          </span>
                        </p>
                      </div>
                      <ChevronRight className="w-4 h-4 text-[var(--jx-text-2)] shrink-0" />
                    </button>
                  );
                })}
              </div>
            </section>
          )}

          {/* Gentle engine notes */}
          {analysis.notes && analysis.notes.length > 0 && (
            <div className="space-y-1.5">
              {analysis.notes.map((note, idx) => (
                <p
                  key={idx}
                  className="rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] px-3.5 py-2.5 text-xs text-[var(--jx-text-2)] leading-[1.55]"
                >
                  {note}
                </p>
              ))}
            </div>
          )}

          <p className="text-xs text-[var(--jx-text-2)] leading-[1.5] px-0.5">
            Currently 7 distinct character looks and 3 locations are available; each scene displays up to 3 characters at once.
          </p>
        </>
      )}

      <FilmActionBarSpacer />

      {/* Unified bottom action bar */}
      <FilmActionBar disabledReason={disabledReason}>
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
          disabled={!canContinue}
          onClick={onNext}
          className="flex-1 min-h-[46px] px-5 rounded-xl jexra-gradient text-sm font-semibold inline-flex items-center justify-center gap-1.5 disabled:opacity-45 disabled:cursor-not-allowed focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
        >
          Next
          <ArrowRight className="w-4 h-4" />
        </button>
      </FilmActionBar>

      {/* Bottom Sheets (ID-derived) */}
      <AddCharacterSheet
        open={addOpen}
        existing={analysis?.characters ?? []}
        autoAi={analysis?.autoAi ?? true}
        onAdd={onAddCharacter}
        onClose={() => setAddOpen(false)}
      />
      <ChangeLookSheet
        character={lookTarget}
        allCharacters={analysis?.characters ?? []}
        onPickLook={(id, lookId) => {
          onPatchCharacter(id, { lookId, lookLocked: true });
        }}
        onClose={() => setLookTargetId(null)}
      />
      <CharacterActionsSheet
        character={actionTarget}
        canRemove={(analysis?.characters.length ?? 0) > 1}
        onOpenChangeLook={(c) => setLookTargetId(c.id)}
        onPatch={onPatchCharacter}
        onRemove={onRemoveCharacter}
        onClose={() => setActionTargetId(null)}
      />
      <SceneDetailSheet
        scene={sceneTarget}
        onChangeLocation={onChangeSceneLocation}
        onClose={() => setSceneTargetId(null)}
      />
    </div>
  );
}
