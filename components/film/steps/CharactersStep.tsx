'use client';

import React, { useMemo, useState } from 'react';
import {
  AlertCircle,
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
import {
  FILM_ANALYSIS_LIMITS,
  formatMmSs,
  type CharRole,
  type FilmCharacter,
  type FilmHour,
  type FilmScene,
  type FilmSetId,
  type ScriptAnalysis,
} from '@/lib/film/types';
import type { ChatProgress, SavedKey } from '@/lib/ai/types';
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
  onCancelAnalysis: () => void;
  onUseFallback: () => void;
  onAddCharacter: (input: { name: string; role: CharRole; lookId?: string }) => string | null;
  onPatchCharacter: (id: string, patch: { name?: string; role?: CharRole; lookId?: string; lookLocked?: boolean }) => void;
  onRemoveCharacter: (id: string) => void;
  onToggleAutoAi: (next: boolean) => void;
  onChangeSceneLocation: (sceneId: string, setId: FilmSetId, hour: FilmHour) => void;
  onBack: () => void;
  onNext: () => void;
}

export function CharactersStep({
  analysis,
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
  const [lookTarget, setLookTarget] = useState<FilmCharacter | null>(null);
  const [actionTarget, setActionTarget] = useState<FilmCharacter | null>(null);
  const [sceneTarget, setSceneTarget] = useState<FilmScene | null>(null);
  const [extrasExpanded, setExtrasExpanded] = useState(false);

  const mainChars = useMemo(
    () => (analysis?.characters ?? []).filter((c) => c.role === 'main'),
    [analysis]
  );
  const supportingChars = useMemo(
    () => (analysis?.characters ?? []).filter((c) => c.role === 'supporting'),
    [analysis]
  );

  const extrasByScene = useMemo(() => {
    const out: Array<{ sceneTitle: string; extras: FilmScene['extras'] }> = [];
    for (const sc of analysis?.scenes ?? []) {
      if (sc.extras.length > 0) {
        out.push({ sceneTitle: sc.title, extras: sc.extras });
      }
    }
    return out;
  }, [analysis]);

  const totalExtraGroups = extrasByScene.reduce((sum, g) => sum + g.extras.length, 0);
  const atCharCap = (analysis?.characters.length ?? 0) >= FILM_ANALYSIS_LIMITS.maxTotalCharacters;
  const canContinue = Boolean(analysis && analysis.characters.length >= 1 && !analyzing);

  const shortModelLabel = activeModelId
    ? activeModelId.split('/').pop() ?? activeModelId
    : 'Pick model';

  return (
    <div className="space-y-4 pb-24">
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
              className="min-h-[38px] px-3 rounded-xl bg-[var(--jx-surface)] border border-[var(--jx-border)] text-xs font-medium text-[var(--jx-text-2)] hover:text-[var(--jx-text)] inline-flex items-center gap-1.5 shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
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
            className="min-h-[36px] px-3 rounded-xl bg-[var(--jx-surface)] border border-[var(--jx-border)] text-xs font-medium text-[var(--jx-text)] inline-flex items-center gap-1.5 max-w-[48%] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
          >
            <KeyRound className="w-3.5 h-3.5 text-[var(--jx-accent)] shrink-0" />
            <span className="truncate">{activeKey ? activeKey.label : 'Add API key'}</span>
          </button>

          {activeKey && (
            <button
              type="button"
              onClick={onOpenModelPicker}
              className="min-h-[36px] px-3 rounded-xl bg-[var(--jx-surface)] border border-[var(--jx-border)] text-xs font-medium text-[var(--jx-text-2)] inline-flex items-center gap-1.5 max-w-[50%] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
            >
              <Sparkles className="w-3.5 h-3.5 text-[var(--jx-accent)] shrink-0" />
              <span className="truncate font-mono text-[11px]">{shortModelLabel}</span>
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

      {/* State 2: Missing API key (when no analysis yet) */}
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
              onClick={onUseFallback}
              className="min-h-[44px] px-3 rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] text-xs font-semibold text-[var(--jx-text)]"
            >
              Use basic analysis
            </button>
          </div>
        </div>
      )}

      {/* State 4: Loaded Analysis */}
      {!analyzing && analysis && (
        <>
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
                className="font-semibold underline shrink-0"
              >
                Retry
              </button>
            </div>
          )}

          {/* Logline summary card */}
          {analysis.logline && (
            <div className="rounded-2xl bg-[var(--jx-surface)] border border-[var(--jx-border)] px-4 py-3 space-y-1">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] font-semibold uppercase tracking-wider text-[var(--jx-text-3)]">
                  {analysis.source === 'fallback' ? 'Basic breakdown' : 'Story summary'}
                </span>
                <span className="text-[11px] text-[var(--jx-text-3)] tabular-nums">
                  {analysis.characters.length} cast · {analysis.scenes.length} scenes
                </span>
              </div>
              <p className="text-sm text-[var(--jx-text)] leading-[1.5] break-words">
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
              className="min-h-[68px] p-2.5 rounded-2xl bg-[var(--jx-surface)] border border-[var(--jx-border)] flex flex-col items-center justify-center gap-1.5 text-center hover:border-[var(--jx-accent)]/50 disabled:opacity-45 disabled:cursor-not-allowed focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
            >
              <Plus className="w-4 h-4 text-[var(--jx-accent)]" />
              <span className="text-xs font-semibold text-[var(--jx-text)] leading-tight">
                Add character
              </span>
            </button>

            <button
              type="button"
              disabled
              aria-disabled="true"
              className="min-h-[68px] p-2.5 rounded-2xl bg-[var(--jx-surface-2)]/70 border border-[var(--jx-border)] flex flex-col items-center justify-center gap-1 text-center opacity-70 cursor-not-allowed"
            >
              <Lock className="w-4 h-4 text-[var(--jx-text-3)]" />
              <span className="text-xs font-semibold text-[var(--jx-text-2)] leading-tight">
                Create character
              </span>
              <span className="text-[10px] font-medium text-[var(--jx-text-3)]">Coming soon</span>
            </button>

            <button
              type="button"
              role="switch"
              aria-checked={analysis.autoAi}
              onClick={() => onToggleAutoAi(!analysis.autoAi)}
              className={`min-h-[68px] p-2.5 rounded-2xl border flex flex-col items-center justify-center gap-1 text-center transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)] ${
                analysis.autoAi
                  ? 'bg-[var(--jx-accent)]/12 border-[var(--jx-accent)]'
                  : 'bg-[var(--jx-surface)] border-[var(--jx-border)]'
              }`}
            >
              <Wand2
                className={`w-4 h-4 ${
                  analysis.autoAi ? 'text-[var(--jx-accent)]' : 'text-[var(--jx-text-3)]'
                }`}
              />
              <span className="text-xs font-semibold text-[var(--jx-text)] leading-tight">
                Auto AI
              </span>
              <span className="text-[10px] font-medium text-[var(--jx-text-2)]">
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
                <span className="text-[11px] text-[var(--jx-text-3)]">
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
                      className="snap-start shrink-0 w-[160px] rounded-[20px] bg-[var(--jx-surface)] border border-[var(--jx-border)] p-3 flex flex-col gap-2.5"
                    >
                      <div className="flex items-start justify-between gap-1">
                        <CastAvatar lookId={c.lookId} size="md" />
                        <button
                          type="button"
                          onClick={() => setActionTarget(c)}
                          aria-label={`Edit ${c.name}`}
                          className="w-8 h-8 -mr-1 -mt-1 rounded-lg flex items-center justify-center text-[var(--jx-text-3)] hover:text-[var(--jx-text)] hover:bg-[var(--jx-surface-2)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
                        >
                          <MoreHorizontal className="w-4 h-4" />
                        </button>
                      </div>

                      <div className="min-w-0 space-y-0.5 flex-1">
                        <h3 className="text-sm font-display font-semibold text-[var(--jx-text)] truncate">
                          {c.name}
                        </h3>
                        <p className="text-[11px] text-[var(--jx-text-2)] line-clamp-2 leading-[1.4]">
                          {c.summary || look.label}
                        </p>
                        {!c.inScript && c.origin === 'user' && (
                          <p className="text-[10px] text-amber-600 dark:text-amber-400">
                            Not found in script
                          </p>
                        )}
                      </div>

                      <button
                        type="button"
                        onClick={() => setLookTarget(c)}
                        className="w-full min-h-[36px] px-2.5 rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] text-[11px] font-semibold text-[var(--jx-text)] inline-flex items-center justify-center gap-1 hover:border-[var(--jx-accent)]/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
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

          {/* Supporting Characters — compact list */}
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
                      className="rounded-2xl bg-[var(--jx-surface)] border border-[var(--jx-border)] px-3 py-2.5 flex items-center gap-3"
                    >
                      <CastAvatar lookId={c.lookId} size="sm" />
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1.5 min-w-0">
                          <span className="text-sm font-semibold text-[var(--jx-text)] truncate">
                            {c.name}
                          </span>
                          {!c.inScript && c.origin === 'user' && (
                            <span className="text-[10px] text-amber-600 dark:text-amber-400 shrink-0">
                              Not in script
                            </span>
                          )}
                        </div>
                        <p className="text-[11px] text-[var(--jx-text-2)] truncate">
                          {c.summary || look.label}
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => setLookTarget(c)}
                        className="min-h-[34px] px-2.5 rounded-lg bg-[var(--jx-surface-2)] border border-[var(--jx-border)] text-[11px] font-medium text-[var(--jx-text)] shrink-0 inline-flex items-center gap-1"
                      >
                        {c.lookLocked && <Lock className="w-2.5 h-2.5 text-[var(--jx-accent)]" />}
                        {look.label}
                      </button>
                      <button
                        type="button"
                        onClick={() => setActionTarget(c)}
                        aria-label={`Edit ${c.name}`}
                        className="w-9 h-9 rounded-lg flex items-center justify-center text-[var(--jx-text-3)] hover:text-[var(--jx-text)] shrink-0"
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
                className="w-full min-h-[48px] px-4 flex items-center justify-between gap-2 text-left"
              >
                <span className="inline-flex items-center gap-2 text-xs font-semibold text-[var(--jx-text)]">
                  <Users className="w-4 h-4 text-[var(--jx-text-2)]" />
                  Background extras ({totalExtraGroups})
                </span>
                {extrasExpanded ? (
                  <ChevronDown className="w-4 h-4 text-[var(--jx-text-3)]" />
                ) : (
                  <ChevronRight className="w-4 h-4 text-[var(--jx-text-3)]" />
                )}
              </button>
              {extrasExpanded && (
                <div className="px-4 pb-3.5 pt-1 border-t border-[var(--jx-border)] space-y-2.5">
                  {extrasByScene.map((group) => (
                    <div key={group.sceneTitle} className="space-y-1">
                      <p className="text-[11px] font-semibold text-[var(--jx-text-2)]">
                        {group.sceneTitle}
                      </p>
                      <ul className="space-y-1">
                        {group.extras.map((ex, i) => (
                          <li
                            key={`${ex.label}-${i}`}
                            className="text-xs text-[var(--jx-text)] flex items-center justify-between gap-2"
                          >
                            <span className="truncate">{ex.label}</span>
                            <span className="text-[11px] text-[var(--jx-text-3)] tabular-nums shrink-0">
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
                      onClick={() => setSceneTarget(sc)}
                      className="w-full rounded-2xl bg-[var(--jx-surface)] border border-[var(--jx-border)] px-3.5 py-3 text-left flex items-center justify-between gap-3 hover:border-[var(--jx-accent)]/50 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
                    >
                      <div className="min-w-0 space-y-0.5">
                        <p className="text-sm font-semibold text-[var(--jx-text)] truncate">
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
                      <ChevronRight className="w-4 h-4 text-[var(--jx-text-3)] shrink-0" />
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
                  className="rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] px-3.5 py-2.5 text-xs text-[var(--jx-text-2)] leading-[1.45]"
                >
                  {note}
                </p>
              ))}
            </div>
          )}

          <p className="text-[11px] text-[var(--jx-text-3)] leading-[1.45] px-0.5">
            Currently 7 distinct character looks and 3 locations are available; each scene displays up to 3 characters at once.
          </p>
        </>
      )}

      {/* Sticky bottom bar */}
      <div
        className="fixed bottom-0 left-0 right-0 z-30 bg-[var(--jx-page)]/92 backdrop-blur-md border-t border-[var(--jx-border)] px-4 py-3"
        style={{ paddingBottom: 'max(0.75rem, env(safe-area-inset-bottom))' }}
      >
        <div className="max-w-xl mx-auto flex items-center gap-2.5">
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
        </div>
      </div>

      {/* Bottom Sheets */}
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
        onPickLook={(id, lookId) => onPatchCharacter(id, { lookId, lookLocked: true })}
        onClose={() => setLookTarget(null)}
      />
      <CharacterActionsSheet
        character={actionTarget}
        canRemove={(analysis?.characters.length ?? 0) > 1}
        onOpenChangeLook={(c) => setLookTarget(c)}
        onPatch={(id, patch) => onPatchCharacter(id, patch)}
        onRemove={onRemoveCharacter}
        onClose={() => setActionTarget(null)}
      />
      <SceneDetailSheet
        scene={sceneTarget}
        onChangeLocation={onChangeSceneLocation}
        onClose={() => setSceneTarget(null)}
      />
    </div>
  );
}
