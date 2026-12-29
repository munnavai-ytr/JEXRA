'use client';

import { useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  ArrowLeft,
  Link2,
  Mic,
  RefreshCw,
  RotateCcw,
  Sparkles,
  Trash2,
  Undo2,
  Upload,
  Volume2,
  VolumeX,
  Wand2,
} from 'lucide-react';
import {
  Beat,
  lintPlan,
  PLAN_LIMITS,
  PlanPacing,
  PlanVoice,
  VideoPlan,
} from '@/lib/engine/plan';
import { VOICE_ACCEPT_ATTR } from '@/lib/audio/voiceStore';
import {
  buildNarrationScript,
  SPEED_PRESETS,
} from '@/lib/connections/elevenlabs/cost';
import { detectLanguage } from '@/lib/connections/elevenlabs/language';
import { pickTtsModel } from '@/lib/connections/elevenlabs/models';
import {
  isElevenMetaConnected,
  type ElevenLabsConnectionMeta,
  type SavedVoicePref,
} from '@/lib/connections/useConnectionsStore';
import type { DraftVoiceMeta } from '@/lib/newProject/draftReducer';
import { BottomSheetFrame } from '@/components/ai/BottomSheetFrame';
import { BeatCard } from './BeatCard';
import { VoicePickerSheet } from './VoicePickerSheet';

const PACING_OPTIONS: PlanPacing[] = ['slow', 'medium', 'fast'];

interface PlanStepProps {
  plan: VideoPlan;
  answers: Record<number, string>;
  reviseInput: string;
  revising: boolean;
  canUndo: boolean;
  lastChanges: string[];
  fixedNotes: string[];
  firstBeatTitleRef?: React.Ref<HTMLInputElement>;
  packName?: string | null;
  elevenMeta: ElevenLabsConnectionMeta;
  aiVoiceSpeed: number;
  catalogRefreshing: boolean;
  draftVoiceMeta: DraftVoiceMeta | null;
  draftVoiceError: string | null;
  readingDraftVoice: boolean;
  narrationScript: string;
  onAiVoiceSpeedChange: (speed: number) => void;
  onRefreshElevenCatalog: () => void;
  onSelectVoiceForLanguage: (languageCode: string, voice: SavedVoicePref) => void;
  onConnectElevenLabs: () => void;
  onPickDraftVoiceFile: (file: File) => void;
  onRemoveDraftVoiceFile: () => void;
  onNarrationScriptChange: (val: string) => void;
  onUpdateMeta: (patch: Partial<Pick<VideoPlan, 'title' | 'logline' | 'tone'>>) => void;
  onUpdatePacing: (pacing: PlanPacing) => void;
  onUpdateVoice: (voice: PlanVoice) => void;
  onUpdateBeat: (index: number, patch: Partial<Omit<Beat, 'id'>>) => void;
  onMoveBeat: (index: number, direction: 'up' | 'down') => void;
  onDeleteBeat: (index: number) => void;
  onAddBeatAfter: (index: number) => void;
  onFitTo60: () => void;
  onSetAnswer: (index: number, value: string) => void;
  onReviseInputChange: (val: string) => void;
  onRevise: () => void;
  onUndo: () => void;
  onRequestRegenerate: () => void;
  onBack: () => void;
  onGenerate: () => void;
}

export function PlanStep({
  plan,
  answers,
  reviseInput,
  revising,
  canUndo,
  lastChanges,
  fixedNotes,
  firstBeatTitleRef,
  packName = null,
  elevenMeta,
  aiVoiceSpeed,
  catalogRefreshing,
  draftVoiceMeta,
  draftVoiceError,
  readingDraftVoice,
  narrationScript,
  onAiVoiceSpeedChange,
  onRefreshElevenCatalog,
  onSelectVoiceForLanguage,
  onConnectElevenLabs,
  onPickDraftVoiceFile,
  onRemoveDraftVoiceFile,
  onNarrationScriptChange,
  onUpdateMeta,
  onUpdatePacing,
  onUpdateVoice,
  onUpdateBeat,
  onMoveBeat,
  onDeleteBeat,
  onAddBeatAfter,
  onFitTo60,
  onSetAnswer,
  onReviseInputChange,
  onRevise,
  onUndo,
  onRequestRegenerate,
  onBack,
  onGenerate,
}: PlanStepProps) {
  const voiceFileInputRef = useRef<HTMLInputElement | null>(null);
  const [voiceSheetOpen, setVoiceSheetOpen] = useState(false);
  const [voicePickerOpen, setVoicePickerOpen] = useState(false);

  const lintWarnings = useMemo(() => lintPlan(plan), [plan]);
  const totalSec = plan.format.durationSec;
  const overCap = totalSec > PLAN_LIMITS.maxSeconds;
  const barPercent = Math.min(100, (totalSec / PLAN_LIMITS.maxSeconds) * 100);

  const hasAnyAnswer = Boolean(
    plan.questions?.some((_, idx) => (answers[idx] || '').trim().length > 0)
  );
  const canRevise = (reviseInput.trim().length > 0 || hasAnyAnswer) && !revising;

  const elevenConnected = isElevenMetaConnected(elevenMeta);
  const fullScript = useMemo(() => buildNarrationScript(plan.beats), [plan.beats]);
  const detectedLang = useMemo(
    () => detectLanguage(fullScript, plan.language),
    [fullScript, plan.language]
  );
  const pickedModel = useMemo(
    () =>
      pickTtsModel({
        models: elevenMeta.modelsCache,
        languageCode: detectedLang.code,
      }),
    [elevenMeta.modelsCache, detectedLang.code]
  );
  const voices = elevenMeta.voicesCache;
  const rememberedVoice = elevenMeta.voiceByLanguage[detectedLang.code.toLowerCase()];
  const activeVoice = useMemo<SavedVoicePref | null>(() => {
    if (rememberedVoice) {
      const still = voices.find((v) => v.voice_id === rememberedVoice.voiceId);
      return still
        ? { voiceId: still.voice_id, voiceName: still.name, previewUrl: still.preview_url }
        : rememberedVoice;
    }
    if (voices.length > 0) {
      return {
        voiceId: voices[0].voice_id,
        voiceName: voices[0].name,
        previewUrl: voices[0].preview_url,
      };
    }
    return null;
  }, [rememberedVoice, voices]);

  const compactVoiceSummary = useMemo(() => {
    if (plan.needs.voice === 'tts') {
      const parts = ['AI voice', detectedLang.label];
      if (activeVoice?.voiceName) {
        parts.push(activeVoice.voiceName);
      } else if (!elevenConnected) {
        parts.push('Connect ElevenLabs');
      }
      return parts.join(' · ');
    }
    if (plan.needs.voice === 'user') {
      if (draftVoiceMeta) {
        return `Your file · ${draftVoiceMeta.fileName} (${draftVoiceMeta.durationSec.toFixed(1)} s)`;
      }
      return 'My voice · no file selected yet';
    }
    return 'No voice';
  }, [plan.needs.voice, detectedLang.label, activeVoice, elevenConnected, draftVoiceMeta]);

  return (
    <div className="space-y-4 pb-24">
      {/* Header Card */}
      <section className="rounded-[20px] bg-[var(--jx-surface)] border border-[var(--jx-border)] p-4 sm:p-5 space-y-3.5">
        <div className="space-y-1.5">
          <label
            htmlFor="jx-plan-title"
            className="block text-[11px] font-semibold tracking-wider uppercase text-[var(--jx-text-3)]"
          >
            Title
          </label>
          <input
            id="jx-plan-title"
            type="text"
            maxLength={60}
            value={plan.title}
            onChange={(e) => onUpdateMeta({ title: e.target.value })}
            className="w-full min-h-[44px] rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] px-3.5 text-base font-display font-bold text-[var(--jx-text)] focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
          />
        </div>

        <div className="space-y-1.5">
          <label
            htmlFor="jx-plan-logline"
            className="block text-[11px] font-semibold tracking-wider uppercase text-[var(--jx-text-3)]"
          >
            Logline
          </label>
          <textarea
            id="jx-plan-logline"
            rows={2}
            maxLength={160}
            value={plan.logline}
            onChange={(e) => onUpdateMeta({ logline: e.target.value })}
            className="w-full rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] px-3.5 py-2.5 text-sm text-[var(--jx-text-2)] leading-[1.5] resize-none focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
          />
        </div>

        {/* Duration meter */}
        <div className="space-y-1.5 pt-1">
          <div className="flex items-center justify-between gap-2 text-xs">
            <span className="text-[var(--jx-text-2)]">
              Total length ({plan.beats.length} beats · 9:16)
            </span>
            <span
              className={`font-mono font-semibold tabular-nums ${
                overCap ? 'text-rose-500 dark:text-rose-400' : 'text-[var(--jx-text)]'
              }`}
            >
              {totalSec.toFixed(1)}s / {PLAN_LIMITS.maxSeconds}s
            </span>
          </div>
          <div className="h-2 rounded-full bg-[var(--jx-surface-2)] overflow-hidden">
            <div
              className={`h-full w-full origin-left rounded-full transition-transform duration-200 ease-linear ${
                overCap ? 'bg-rose-500' : 'bg-[var(--jx-accent)]'
              }`}
              style={{ transform: `scaleX(${Math.max(0, Math.min(1, barPercent / 100))})` }}
            />
          </div>
          {overCap && (
            <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
              <p className="text-xs text-rose-500 dark:text-rose-400 inline-flex items-center gap-1">
                <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                <span>Over the 60s limit</span>
              </p>
              <button
                type="button"
                onClick={onFitTo60}
                className="min-h-[44px] px-3.5 rounded-xl bg-rose-500/15 border border-rose-500/25 text-xs font-semibold text-rose-500 dark:text-rose-400"
              >
                Fit to 60 s
              </button>
            </div>
          )}
        </div>

        {/* Meta controls: language, tone, pacing */}
        <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-[var(--jx-border)]">
          <span className="px-2.5 py-1.5 rounded-lg bg-[var(--jx-surface-2)] border border-[var(--jx-border)] text-xs font-mono text-[var(--jx-text-2)]">
            {plan.language}
          </span>
          <span className="px-2.5 py-1.5 rounded-lg bg-[var(--jx-surface-2)] border border-[var(--jx-border)] text-xs text-[var(--jx-text-2)]">
            {plan.tone}
          </span>
          {packName && (
            <span className="px-2.5 py-1.5 rounded-lg bg-[var(--jx-accent)]/12 border border-[var(--jx-accent)]/30 text-xs font-medium text-[var(--jx-accent)]">
              Video type: {packName}
            </span>
          )}
          <div
            role="radiogroup"
            aria-label="Pacing"
            className="inline-flex rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] p-0.5 gap-0.5"
          >
            {PACING_OPTIONS.map((p) => {
              const active = plan.style.pacing === p;
              return (
                <button
                  key={p}
                  type="button"
                  role="radio"
                  aria-checked={active}
                  onClick={() => onUpdatePacing(p)}
                  className={`min-h-[38px] px-3 rounded-lg text-xs font-semibold capitalize transition-colors ${
                    active
                      ? 'bg-[var(--jx-accent)] text-[var(--jx-on-accent)]'
                      : 'text-[var(--jx-text-2)]'
                  }`}
                >
                  {p}
                </button>
              );
            })}
          </div>
        </div>
      </section>

      {/* Auto-fix or lint notes */}
      {(lintWarnings.length > 0 || fixedNotes.length > 0) && (
        <section className="rounded-[18px] bg-amber-500/10 border border-amber-500/25 p-4 space-y-2">
          {lintWarnings.length > 0 && (
            <div className="space-y-1">
              <p className="text-xs font-semibold text-amber-700 dark:text-amber-300 inline-flex items-center gap-1.5">
                <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                <span>Suggestions ({lintWarnings.length})</span>
              </p>
              <ul className="text-xs text-[var(--jx-text-2)] list-disc pl-5 space-y-0.5">
                {lintWarnings.slice(0, 6).map((w, idx) => (
                  <li key={`${w.code}-${w.beatId ?? idx}`}>{w.message}</li>
                ))}
              </ul>
            </div>
          )}
          {fixedNotes.length > 0 && (
            <p className="text-[11px] text-[var(--jx-text-3)]">
              Auto-adjusted: {fixedNotes.slice(0, 3).join(' · ')}
            </p>
          )}
        </section>
      )}

      {/* Beat Cards */}
      <section aria-label="Story beats" className="space-y-3">
        <h2 className="px-1 text-[11px] font-semibold tracking-wider uppercase text-[var(--jx-text-3)]">
          Beats ({plan.beats.length})
        </h2>
        {plan.beats.map((beat, idx) => (
          <BeatCard
            key={beat.id}
            beat={beat}
            index={idx}
            total={plan.beats.length}
            language={plan.language}
            titleInputRef={idx === 0 ? firstBeatTitleRef : undefined}
            onUpdate={(patch) => onUpdateBeat(idx, patch)}
            onMove={(dir) => onMoveBeat(idx, dir)}
            onDelete={() => onDeleteBeat(idx)}
            onAddAfter={() => onAddBeatAfter(idx)}
          />
        ))}
      </section>

      {/* Needs Card (compact Voice row + Change sheet) */}
      <section className="rounded-[18px] bg-[var(--jx-surface)] border border-[var(--jx-border)] p-4 sm:p-5 space-y-3.5">
        <h2 className="text-[11px] font-semibold tracking-wider uppercase text-[var(--jx-text-3)]">
          Needs
        </h2>

        <div className="space-y-1">
          <div className="flex items-center justify-between gap-2 text-sm">
            <span className="font-medium text-[var(--jx-text)]">Characters</span>
            <span className="text-xs font-semibold text-[var(--jx-text-2)]">
              {plan.needs.characters ? 'Yes' : 'No'}
            </span>
          </div>
          {plan.needs.characters && (
            <div className="rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] p-3 space-y-1 text-xs text-[var(--jx-text-2)]">
              {plan.needs.charactersNote && <p>{plan.needs.charactersNote}</p>}
              <p className="text-[var(--jx-text-3)]">
                You&apos;ll be asked before any character is used.
              </p>
            </div>
          )}
        </div>

        <div className="pt-2 border-t border-[var(--jx-border)] flex items-center justify-between gap-3">
          <div className="min-w-0 space-y-0.5">
            <p className="text-[11px] font-semibold tracking-wider uppercase text-[var(--jx-text-3)]">
              Voice
            </p>
            <p className="text-sm font-medium text-[var(--jx-text)] truncate">
              {compactVoiceSummary}
            </p>
          </div>
          <button
            type="button"
            onClick={() => setVoiceSheetOpen(true)}
            className="min-h-[42px] px-3.5 rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] text-xs font-semibold text-[var(--jx-text)] shrink-0"
          >
            Change
          </button>
        </div>
      </section>

      {/* Assumptions & Questions */}
      {(plan.assumptions.length > 0 || (plan.questions && plan.questions.length > 0)) && (
        <section className="rounded-[18px] bg-[var(--jx-surface)] border border-[var(--jx-border)] p-4 sm:p-5 space-y-3.5">
          <h2 className="text-[11px] font-semibold tracking-wider uppercase text-[var(--jx-text-3)]">
            Assumptions &amp; questions
          </h2>

          {plan.assumptions.length > 0 && (
            <ul className="text-xs text-[var(--jx-text-2)] list-disc pl-5 space-y-1">
              {plan.assumptions.map((item) => (
                <li key={item}>{item}</li>
              ))}
            </ul>
          )}

          {plan.questions && plan.questions.length > 0 && (
            <div className="space-y-3 pt-2 border-t border-[var(--jx-border)]">
              {plan.questions.map((q, idx) => (
                <div key={q} className="space-y-1.5">
                  <label
                    htmlFor={`jx-question-${idx}`}
                    className="block text-xs font-medium text-[var(--jx-text)]"
                  >
                    {q}
                  </label>
                  <input
                    id={`jx-question-${idx}`}
                    type="text"
                    value={answers[idx] ?? ''}
                    onChange={(e) => onSetAnswer(idx, e.target.value)}
                    placeholder="Optional answer (included when you revise)"
                    className="w-full min-h-[44px] rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] px-3 text-sm text-[var(--jx-text)] placeholder:text-[var(--jx-text-3)] focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
                  />
                </div>
              ))}
            </div>
          )}
        </section>
      )}

      {/* Revise with AI */}
      <section className="rounded-[18px] bg-[var(--jx-surface)] border border-[var(--jx-border)] p-4 sm:p-5 space-y-3">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-[11px] font-semibold tracking-wider uppercase text-[var(--jx-text-3)]">
            Revise with AI
          </h2>
          {canUndo && (
            <button
              type="button"
              onClick={onUndo}
              className="min-h-[40px] px-3 rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] text-xs font-medium text-[var(--jx-text)] inline-flex items-center gap-1.5"
            >
              <Undo2 className="w-3.5 h-3.5" />
              <span>Undo</span>
            </button>
          )}
        </div>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (canRevise) onRevise();
          }}
          className="flex flex-col sm:flex-row gap-2"
        >
          <input
            type="text"
            aria-label="Revision instruction"
            value={reviseInput}
            onChange={(e) => onReviseInputChange(e.target.value)}
            placeholder="Make it faster, add a stronger ending..."
            className="flex-1 min-w-0 min-h-[46px] rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] px-3.5 text-sm text-[var(--jx-text)] placeholder:text-[var(--jx-text-3)] focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
          />
          <button
            type="submit"
            disabled={!canRevise}
            className="min-h-[46px] px-4 rounded-xl jexra-gradient text-xs font-semibold inline-flex items-center justify-center gap-1.5 shrink-0 disabled:opacity-50"
          >
            <Wand2 className="w-4 h-4" />
            <span>Revise</span>
          </button>
        </form>

        {lastChanges.length > 0 && (
          <div className="jx-fade rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] p-3 space-y-1">
            <p className="text-[11px] font-semibold uppercase tracking-wider text-[var(--jx-text-3)]">
              What changed
            </p>
            <ul className="text-xs text-[var(--jx-text-2)] list-disc pl-5 space-y-0.5">
              {lastChanges.map((change) => (
                <li key={change}>{change}</li>
              ))}
            </ul>
          </div>
        )}

        <button
          type="button"
          onClick={onRequestRegenerate}
          className="min-h-[44px] px-3.5 rounded-xl bg-transparent border border-[var(--jx-border)] text-xs font-medium text-[var(--jx-text-2)] hover:text-[var(--jx-text)] inline-flex items-center gap-1.5"
        >
          <RotateCcw className="w-3.5 h-3.5" />
          <span>Regenerate from scratch</span>
        </button>
      </section>

      {/* Sticky Bottom Action Bar */}
      <div
        className="fixed bottom-16 md:bottom-0 left-0 right-0 md:left-64 z-30 bg-[var(--jx-surface)] border-t border-[var(--jx-border)] px-4 py-3"
        style={{ paddingBottom: 'max(0.75rem, env(safe-area-inset-bottom))' }}
      >
        <div className="max-w-3xl mx-auto grid grid-cols-[auto_1fr] gap-2.5">
          <button
            type="button"
            onClick={onBack}
            className="min-h-[46px] px-4 rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] text-sm font-medium text-[var(--jx-text)] inline-flex items-center justify-center gap-1.5"
          >
            <ArrowLeft className="w-4 h-4" />
            <span>Back</span>
          </button>
          <button
            type="button"
            onClick={onGenerate}
            className="min-h-[46px] px-5 rounded-xl jexra-gradient text-sm font-bold inline-flex items-center justify-center gap-2"
          >
            <Sparkles className="w-4 h-4" />
            <span>Generate video</span>
          </button>
        </div>
      </div>

      {/* Voice Settings Sheet */}
      <BottomSheetFrame
        open={voiceSheetOpen}
        title="Voice for this video"
        subtitle="Pick how voice is created when your video builds"
        maxWidthClass="max-w-md"
        onClose={() => setVoiceSheetOpen(false)}
        footer={
          <button
            type="button"
            onClick={() => setVoiceSheetOpen(false)}
            className="w-full min-h-[46px] rounded-xl jexra-gradient text-sm font-semibold"
          >
            Done
          </button>
        }
      >
        <div className="space-y-4">
          <input
            ref={voiceFileInputRef}
            type="file"
            accept={VOICE_ACCEPT_ATTR}
            onChange={(e) => {
              const file = e.target.files?.[0];
              if (file) onPickDraftVoiceFile(file);
            }}
            className="hidden"
            aria-hidden="true"
          />

          <div className="grid grid-cols-3 gap-2" role="radiogroup" aria-label="Voice mode">
            {(
              [
                { value: 'tts', label: 'AI voice' },
                { value: 'user', label: 'My voice' },
                { value: 'none', label: 'No voice' },
              ] as const
            ).map((opt) => {
              const active = plan.needs.voice === opt.value;
              return (
                <button
                  key={opt.value}
                  type="button"
                  role="radio"
                  aria-checked={active}
                  onClick={() => onUpdateVoice(opt.value)}
                  className={`min-h-[42px] px-2 rounded-xl border text-xs font-semibold inline-flex items-center justify-center gap-1.5 ${
                    active
                      ? 'border-[var(--jx-accent)] bg-[var(--jx-accent)]/12 text-[var(--jx-accent)]'
                      : 'border-[var(--jx-border)] bg-[var(--jx-surface-2)] text-[var(--jx-text-2)]'
                  }`}
                >
                  {opt.value === 'tts' && <Sparkles className="w-3.5 h-3.5" />}
                  {opt.value === 'user' && <Mic className="w-3.5 h-3.5" />}
                  {opt.value === 'none' && <VolumeX className="w-3.5 h-3.5" />}
                  <span>{opt.label}</span>
                </button>
              );
            })}
          </div>

          {plan.needs.voice === 'tts' && (
            <div className="rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] p-3.5 space-y-3">
              {!elevenConnected ? (
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                  <span className="text-[var(--jx-text-2)]">
                    Connect ElevenLabs to pick a voice and generate audio automatically.
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      setVoiceSheetOpen(false);
                      onConnectElevenLabs();
                    }}
                    className="min-h-[38px] px-3 rounded-lg bg-[var(--jx-accent)]/15 text-[var(--jx-accent)] font-semibold inline-flex items-center gap-1.5"
                  >
                    <Link2 className="w-3.5 h-3.5" />
                    <span>Connect ElevenLabs</span>
                  </button>
                </div>
              ) : (
                <>
                  <div className="flex items-center justify-between gap-2">
                    <div className="min-w-0">
                      <p className="text-[11px] text-[var(--jx-text-3)]">
                        Voice ({detectedLang.label})
                      </p>
                      <p className="text-xs font-semibold text-[var(--jx-text)] truncate">
                        {activeVoice?.voiceName || 'No voices available'}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        if (voices.length === 0) onRefreshElevenCatalog();
                        setVoicePickerOpen(true);
                      }}
                      className="min-h-[40px] px-3 rounded-xl bg-[var(--jx-surface)] border border-[var(--jx-border)] text-xs font-semibold text-[var(--jx-text)] inline-flex items-center gap-1.5 shrink-0"
                    >
                      <Volume2 className="w-3.5 h-3.5 text-[var(--jx-accent)]" />
                      <span>Choose voice</span>
                    </button>
                  </div>

                  {pickedModel.ok && pickedModel.supportsSpeed && (
                    <div className="space-y-1">
                      <div className="flex items-center justify-between text-[11px] text-[var(--jx-text-2)]">
                        <span>Speed</span>
                        <span className="font-mono">{aiVoiceSpeed}x</span>
                      </div>
                      <div className="grid grid-cols-4 gap-1.5">
                        {SPEED_PRESETS.map((sp) => (
                          <button
                            key={sp}
                            type="button"
                            onClick={() => onAiVoiceSpeedChange(sp)}
                            className={`min-h-[38px] rounded-lg border text-xs font-mono font-semibold ${
                              aiVoiceSpeed === sp
                                ? 'border-[var(--jx-accent)] bg-[var(--jx-accent)]/15 text-[var(--jx-accent)]'
                                : 'border-[var(--jx-border)] bg-[var(--jx-surface)] text-[var(--jx-text-2)]'
                            }`}
                          >
                            {sp}x
                          </button>
                        ))}
                      </div>
                    </div>
                  )}

                  <div className="flex justify-end">
                    <button
                      type="button"
                      disabled={catalogRefreshing}
                      onClick={onRefreshElevenCatalog}
                      className="text-[11px] font-medium text-[var(--jx-text-2)] inline-flex items-center gap-1 disabled:opacity-50"
                    >
                      <RefreshCw className="w-3 h-3" />
                      <span>{catalogRefreshing ? 'Refreshing…' : 'Refresh voices'}</span>
                    </button>
                  </div>
                </>
              )}
            </div>
          )}

          {plan.needs.voice === 'user' && (
            <div className="rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] p-3.5 space-y-3">
              {draftVoiceError && (
                <div className="rounded-lg bg-rose-500/10 border border-rose-500/25 px-3 py-2 flex items-start gap-2 text-xs text-rose-500 dark:text-rose-400">
                  <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>{draftVoiceError}</span>
                </div>
              )}

              {readingDraftVoice ? (
                <p className="text-xs text-[var(--jx-text-2)]">Reading your audio file…</p>
              ) : draftVoiceMeta ? (
                <div className="flex items-center justify-between gap-2 text-xs">
                  <span className="font-semibold text-[var(--jx-text)] truncate">
                    {draftVoiceMeta.fileName}
                  </span>
                  <span className="font-mono text-[var(--jx-text-2)] shrink-0">
                    {draftVoiceMeta.durationSec.toFixed(1)} s
                  </span>
                </div>
              ) : (
                <p className="text-xs text-[var(--jx-text-2)]">No audio file selected yet.</p>
              )}

              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => {
                    if (voiceFileInputRef.current) {
                      voiceFileInputRef.current.value = '';
                      voiceFileInputRef.current.click();
                    }
                  }}
                  className="min-h-[40px] px-3 rounded-xl bg-[var(--jx-surface)] border border-[var(--jx-border)] text-xs font-medium text-[var(--jx-text)] inline-flex items-center justify-center gap-1.5"
                >
                  <Upload className="w-3.5 h-3.5" />
                  <span>{draftVoiceMeta ? 'Replace file' : 'Upload file'}</span>
                </button>
                <button
                  type="button"
                  disabled={!draftVoiceMeta}
                  onClick={onRemoveDraftVoiceFile}
                  className="min-h-[40px] px-3 rounded-xl bg-[var(--jx-surface)] border border-[var(--jx-border)] text-xs font-medium text-[var(--jx-text-2)] inline-flex items-center justify-center gap-1.5 disabled:opacity-45"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>Remove</span>
                </button>
              </div>

              <div className="space-y-1.5">
                <label
                  htmlFor="jx-plan-voice-script"
                  className="block text-xs font-medium text-[var(--jx-text-2)]"
                >
                  Narration script
                </label>
                <textarea
                  id="jx-plan-voice-script"
                  rows={3}
                  maxLength={PLAN_LIMITS.narrationScriptMaxChars}
                  value={narrationScript}
                  onChange={(e) => onNarrationScriptChange(e.target.value)}
                  placeholder="Paste what your voice says"
                  className="w-full rounded-xl bg-[var(--jx-surface)] border border-[var(--jx-border)] px-3 py-2 text-xs text-[var(--jx-text)] focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
                />
              </div>
            </div>
          )}

          {plan.needs.voice === 'none' && (
            <p className="text-xs text-[var(--jx-text-2)]">
              The video will be built with captions and visuals only (you can add voice later in Voice settings).
            </p>
          )}
        </div>
      </BottomSheetFrame>

      <VoicePickerSheet
        open={voicePickerOpen}
        voices={voices}
        selectedVoiceId={activeVoice?.voiceId ?? null}
        languageLabel={detectedLang.label}
        loading={catalogRefreshing}
        onRefresh={onRefreshElevenCatalog}
        onSelect={(v) => {
          onSelectVoiceForLanguage(detectedLang.code, {
            voiceId: v.voice_id,
            voiceName: v.name,
            previewUrl: v.preview_url,
          });
        }}
        onClose={() => setVoicePickerOpen(false)}
      />
    </div>
  );
}
