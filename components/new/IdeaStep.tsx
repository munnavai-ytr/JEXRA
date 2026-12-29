'use client';

import { useEffect, useRef } from 'react';
import Link from 'next/link';
import {
  AlertCircle,
  CheckCircle2,
  ChevronDown,
  KeyRound,
  Link2,
  Loader2,
  Mic,
  Sparkles,
  Trash2,
  Upload,
  VolumeX,
} from 'lucide-react';
import { DurationPref, PLAN_LIMITS } from '@/lib/engine/plan';
import { VOICE_ACCEPT_ATTR } from '@/lib/audio/voiceStore';
import type { DraftVoiceMeta } from '@/lib/newProject/draftReducer';
import {
  canGeneratePlan,
  VOICE_CHOICE_MODES,
  type VoiceChoiceMode,
} from '@/lib/newProject/voiceChoice';
import { WaveformCanvas } from './WaveformCanvas';

const EXAMPLE_IDEAS: { label: string; text: string }[] = [
  {
    label: 'Product teaser',
    text: 'A crisp 15-second teaser for a pocket-sized ceramic pour-over coffee maker aimed at morning commuters, highlighting how fast it brews clean coffee anywhere.',
  },
  {
    label: 'How it works',
    text: 'A clear 30-second visual explainer showing how noise-canceling headphones listen to outside sound waves and invert them to create calm quiet.',
  },
  {
    label: 'Mini story',
    text: 'A short upbeat story about a rooftop gardener who turns a neglected concrete corner into a thriving herb patch in one rainy season.',
  },
];

const DURATION_OPTIONS: { value: DurationPref; label: string }[] = [
  { value: 'auto', label: 'Auto' },
  { value: 15, label: '15s' },
  { value: 30, label: '30s' },
  { value: 60, label: '60s' },
];

const VOICE_OPTIONS: {
  value: VoiceChoiceMode;
  label: string;
}[] = [
  { value: 'ai', label: 'AI voice' },
  { value: 'upload', label: 'My voice' },
  { value: 'none', label: 'No voice' },
];

interface IdeaStepProps {
  idea: string;
  durationPref: DurationPref;
  packs: Array<{ id: string; name: string }>;
  selectedPackId: string | null;
  voiceChoice: VoiceChoiceMode;
  narrationScript: string;
  draftVoiceMeta: DraftVoiceMeta | null;
  draftVoicePeaks: Float32Array | null;
  draftVoiceError: string | null;
  readingDraftVoice: boolean;
  elevenLabsConnected: boolean;
  activeKeyLabel: string | null;
  activeModel: string | null;
  hasKey: boolean;
  planning: boolean;
  onIdeaChange: (val: string) => void;
  onDurationPrefChange: (pref: DurationPref) => void;
  onSelectPackId: (id: string | null) => void;
  onVoiceChoiceChange: (mode: VoiceChoiceMode) => void;
  onNarrationScriptChange: (val: string) => void;
  onPickDraftVoiceFile: (file: File) => void;
  onRemoveDraftVoiceFile: () => void;
  onConnectElevenLabs: () => void;
  onOpenKeyPicker: () => void;
  onOpenModelPicker: () => void;
  onPlan: () => void;
}

export function IdeaStep({
  idea,
  durationPref,
  packs,
  selectedPackId,
  voiceChoice,
  narrationScript,
  draftVoiceMeta,
  draftVoicePeaks,
  draftVoiceError,
  readingDraftVoice,
  elevenLabsConnected,
  activeKeyLabel,
  activeModel,
  hasKey,
  planning,
  onIdeaChange,
  onDurationPrefChange,
  onSelectPackId,
  onVoiceChoiceChange,
  onNarrationScriptChange,
  onPickDraftVoiceFile,
  onRemoveDraftVoiceFile,
  onConnectElevenLabs,
  onOpenKeyPicker,
  onOpenModelPicker,
  onPlan,
}: IdeaStepProps) {
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const voiceFileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(360, Math.max(140, el.scrollHeight))}px`;
  }, [idea]);

  const charCount = idea.length;
  const isUploadMode = voiceChoice === 'upload';
  const hasUploadedFile = Boolean(draftVoiceMeta);

  const gate = canGeneratePlan({
    mode: voiceChoice,
    connected: elevenLabsConnected,
    hasFile: hasUploadedFile,
    fileOk: hasUploadedFile && !draftVoiceError,
    script: narrationScript,
    idea,
  });

  const canSubmit = gate.ok && hasKey && !planning && !readingDraftVoice;

  const triggerVoicePicker = () => {
    if (readingDraftVoice || planning) return;
    if (voiceFileInputRef.current) {
      voiceFileInputRef.current.value = '';
      voiceFileInputRef.current.click();
    }
  };

  return (
    <div className="space-y-4">
      {!hasKey && (
        <div className="rounded-[18px] bg-[var(--jx-surface)] border border-[var(--jx-accent)]/40 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-start gap-3 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-[var(--jx-accent)]/15 flex items-center justify-center shrink-0">
              <KeyRound className="w-4 h-4 text-[var(--jx-accent)]" />
            </div>
            <div className="min-w-0">
              <p className="text-sm font-semibold text-[var(--jx-text)]">
                Add your AI key to continue
              </p>
              <p className="text-xs text-[var(--jx-text-2)] leading-[1.45]">
                You can write your idea now, then add an encrypted key in Settings.
              </p>
            </div>
          </div>
          <Link
            href="/settings"
            className="min-h-[44px] px-4 rounded-xl jexra-gradient text-xs font-semibold inline-flex items-center justify-center shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
          >
            Open Settings
          </Link>
        </div>
      )}

      <div className="rounded-[20px] bg-[var(--jx-surface)] border border-[var(--jx-border)] p-4 sm:p-5 space-y-4">
        <div className="space-y-2">
          <div className="flex items-center justify-between gap-2">
            <label
              htmlFor="jx-idea-input"
              className="text-sm font-display font-semibold text-[var(--jx-text)]"
            >
              Your video idea
            </label>
            <span className="text-xs font-mono tabular-nums text-[var(--jx-text-3)]">
              {charCount}/{PLAN_LIMITS.ideaMaxChars}
            </span>
          </div>

          <textarea
            ref={textareaRef}
            id="jx-idea-input"
            value={idea}
            maxLength={PLAN_LIMITS.ideaMaxChars}
            onChange={(e) => onIdeaChange(e.target.value)}
            placeholder={
              isUploadMode
                ? 'Describe what visuals to show while your voice plays — any language'
                : 'Describe the video you want — any language'
            }
            rows={5}
            className="w-full min-h-[140px] rounded-2xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] px-4 py-3 text-sm sm:text-base text-[var(--jx-text)] placeholder:text-[var(--jx-text-3)] leading-[1.6] break-words resize-none focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
            style={{ fontFamily: "'Noto Sans Bengali', var(--font-sans), sans-serif" }}
          />
          {charCount > 0 && idea.trim().length < 12 && (
            <p className="text-xs text-[var(--jx-text-3)]">
              Write at least 12 characters so the AI has enough context.
            </p>
          )}
        </div>

        {/* Example starter chips */}
        <div className="space-y-1.5">
          <p className="text-[11px] font-semibold tracking-wider uppercase text-[var(--jx-text-3)]">
            Try an example
          </p>
          <div className="flex flex-wrap gap-2">
            {EXAMPLE_IDEAS.map((ex) => (
              <button
                key={ex.label}
                type="button"
                onClick={() => onIdeaChange(ex.text)}
                className="min-h-[44px] px-3.5 rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] text-xs font-medium text-[var(--jx-text-2)] hover:text-[var(--jx-text)] active:scale-[0.98] transition-transform focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
              >
                {ex.label}
              </button>
            ))}
          </div>
        </div>

        {/* Voice choice (remembered per device, default AI voice) */}
        <div className="space-y-2.5 pt-1 border-t border-[var(--jx-border)]">
          <p className="text-[11px] font-semibold tracking-wider uppercase text-[var(--jx-text-3)]">
            Voice
          </p>
          <div
            role="radiogroup"
            aria-label="How voice is made"
            className="grid grid-cols-3 gap-2"
          >
            {VOICE_OPTIONS.filter((opt) => VOICE_CHOICE_MODES.includes(opt.value)).map((opt) => {
              const active = voiceChoice === opt.value;
              return (
                <button
                  key={opt.value}
                  type="button"
                  role="radio"
                  aria-checked={active}
                  onClick={() => onVoiceChoiceChange(opt.value)}
                  className={`min-h-[44px] px-2.5 rounded-xl border text-xs sm:text-sm font-semibold inline-flex items-center justify-center gap-1.5 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)] ${
                    active
                      ? 'border-[var(--jx-accent)] bg-[var(--jx-accent)]/12 text-[var(--jx-accent)]'
                      : 'border-[var(--jx-border)] bg-[var(--jx-surface-2)] text-[var(--jx-text-2)]'
                  }`}
                >
                  {opt.value === 'ai' && <Sparkles className="w-3.5 h-3.5 shrink-0" />}
                  {opt.value === 'upload' && <Mic className="w-3.5 h-3.5 shrink-0" />}
                  {opt.value === 'none' && <VolumeX className="w-3.5 h-3.5 shrink-0" />}
                  <span>{opt.label}</span>
                </button>
              );
            })}
          </div>

          {voiceChoice === 'ai' && (
            <div className="rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
              {elevenLabsConnected ? (
                <span className="text-[var(--jx-text-2)] inline-flex items-start gap-2 leading-relaxed">
                  <CheckCircle2 className="w-4 h-4 text-emerald-500 shrink-0 mt-0.5" />
                  <span>
                    Ready · voice picked automatically for your language (change in the next step)
                  </span>
                </span>
              ) : (
                <>
                  <span className="text-[var(--jx-text-2)] leading-relaxed">
                    Connect ElevenLabs to generate narration automatically.
                  </span>
                  <button
                    type="button"
                    onClick={onConnectElevenLabs}
                    className="min-h-[38px] px-3 rounded-lg bg-[var(--jx-accent)]/15 text-[var(--jx-accent)] font-semibold inline-flex items-center gap-1.5 shrink-0"
                  >
                    <Link2 className="w-3.5 h-3.5" />
                    <span>Connect ElevenLabs</span>
                  </button>
                </>
              )}
            </div>
          )}

          {voiceChoice === 'upload' && (
            <div className="space-y-3 rounded-2xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] p-3.5">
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

              {draftVoiceError && (
                <div
                  role="alert"
                  className="rounded-xl bg-rose-500/10 border border-rose-500/25 px-3 py-2 flex items-start gap-2 text-xs text-rose-500 dark:text-rose-400"
                >
                  <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>{draftVoiceError}</span>
                </div>
              )}

              {readingDraftVoice ? (
                <div className="flex items-center gap-2 text-xs text-[var(--jx-text-2)] py-2">
                  <Loader2 className="w-4 h-4 animate-spin text-[var(--jx-accent)] shrink-0" />
                  <span>Reading your audio file…</span>
                </div>
              ) : draftVoiceMeta ? (
                <div className="space-y-2.5">
                  <div className="flex items-center justify-between gap-2 text-xs">
                    <span className="font-semibold text-[var(--jx-text)] truncate">
                      {draftVoiceMeta.fileName}
                    </span>
                    <span className="font-mono tabular-nums text-[var(--jx-text-2)] shrink-0">
                      {draftVoiceMeta.durationSec.toFixed(1)} s
                    </span>
                  </div>

                  <WaveformCanvas peaks={draftVoicePeaks} heightClass="h-10" />

                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      onClick={triggerVoicePicker}
                      className="min-h-[40px] px-3 rounded-xl bg-[var(--jx-surface)] border border-[var(--jx-border)] text-xs font-medium text-[var(--jx-text)] inline-flex items-center justify-center gap-1.5"
                    >
                      <Upload className="w-3.5 h-3.5" />
                      <span>Replace</span>
                    </button>
                    <button
                      type="button"
                      onClick={onRemoveDraftVoiceFile}
                      className="min-h-[40px] px-3 rounded-xl bg-[var(--jx-surface)] border border-[var(--jx-border)] text-xs font-medium text-[var(--jx-text-2)] inline-flex items-center justify-center gap-1.5"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      <span>Remove</span>
                    </button>
                  </div>
                </div>
              ) : (
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
                  <p className="text-xs text-[var(--jx-text-2)] leading-relaxed">
                    Add a recording (mp3, m4a, wav · up to 25 MB, 60 s).
                  </p>
                  <button
                    type="button"
                    onClick={triggerVoicePicker}
                    className="min-h-[42px] px-3.5 rounded-xl bg-[var(--jx-surface)] border border-[var(--jx-border)] text-xs font-semibold text-[var(--jx-text)] inline-flex items-center justify-center gap-1.5 shrink-0"
                  >
                    <Upload className="w-3.5 h-3.5 text-[var(--jx-accent)]" />
                    <span>Upload voice</span>
                  </button>
                </div>
              )}

              <div className="space-y-1.5 pt-2 border-t border-[var(--jx-border)]">
                <div className="flex items-center justify-between gap-2">
                  <label
                    htmlFor="jx-narration-script-input"
                    className="text-xs font-semibold text-[var(--jx-text)]"
                  >
                    Script (required)
                  </label>
                  <span className="text-[11px] font-mono tabular-nums text-[var(--jx-text-3)]">
                    {narrationScript.length}/{PLAN_LIMITS.narrationScriptMaxChars}
                  </span>
                </div>
                <textarea
                  id="jx-narration-script-input"
                  value={narrationScript}
                  maxLength={PLAN_LIMITS.narrationScriptMaxChars}
                  onChange={(e) => onNarrationScriptChange(e.target.value)}
                  placeholder="Paste what your voice says"
                  rows={3}
                  className="w-full rounded-xl bg-[var(--jx-surface)] border border-[var(--jx-border)] px-3.5 py-2.5 text-sm text-[var(--jx-text)] placeholder:text-[var(--jx-text-3)] leading-[1.55] resize-y focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
                  style={{ fontFamily: "'Noto Sans Bengali', var(--font-sans), sans-serif" }}
                />
                <p className="text-[11px] text-[var(--jx-text-3)] leading-relaxed">
                  The AI matches scenes to your exact words while your idea above guides the visuals.
                </p>
              </div>
            </div>
          )}

          {voiceChoice === 'none' && (
            <p className="text-xs text-[var(--jx-text-2)] px-1">
              Silent 3D visuals with on-screen captions timed to each beat.
            </p>
          )}
        </div>

        {/* Length selector (fixed & disabled when My voice is active) */}
        <div className="space-y-1.5">
          <div className="flex items-center justify-between gap-2">
            <p className="text-[11px] font-semibold tracking-wider uppercase text-[var(--jx-text-3)]">
              Length (9:16 vertical)
            </p>
            {isUploadMode && (
              <span className="text-xs font-medium text-[var(--jx-accent)]">
                {draftVoiceMeta
                  ? `Length: matches your voice (${draftVoiceMeta.durationSec.toFixed(1)} s)`
                  : 'Length: matches your voice'}
              </span>
            )}
          </div>
          <div
            role="radiogroup"
            aria-label="Target video length"
            aria-disabled={isUploadMode}
            className={`grid grid-cols-4 gap-2 ${isUploadMode ? 'opacity-45' : ''}`}
          >
            {DURATION_OPTIONS.map((opt) => {
              const active = !isUploadMode && durationPref === opt.value;
              return (
                <button
                  key={String(opt.value)}
                  type="button"
                  role="radio"
                  aria-checked={active}
                  disabled={isUploadMode}
                  onClick={() => onDurationPrefChange(opt.value)}
                  className={`min-h-[44px] rounded-xl border text-xs sm:text-sm font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)] disabled:cursor-not-allowed ${
                    active
                      ? 'border-[var(--jx-accent)] bg-[var(--jx-accent)]/12 text-[var(--jx-accent)]'
                      : 'border-[var(--jx-border)] bg-[var(--jx-surface-2)] text-[var(--jx-text-2)]'
                  }`}
                >
                  {opt.label}
                </button>
              );
            })}
          </div>
        </div>

        {/* Video type chip row */}
        <div className="space-y-1.5">
          <div className="flex items-center justify-between gap-2">
            <p className="text-[11px] font-semibold tracking-wider uppercase text-[var(--jx-text-3)]">
              Video type
            </p>
            <Link
              href="/settings?section=packs"
              className="text-xs font-medium text-[var(--jx-accent)] hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)] rounded"
            >
              Manage
            </Link>
          </div>
          <div
            role="radiogroup"
            aria-label="Video type"
            className="flex items-center gap-2 overflow-x-auto pb-1 -mx-1 px-1"
          >
            <button
              type="button"
              role="radio"
              aria-checked={selectedPackId === null}
              onClick={() => onSelectPackId(null)}
              className={`min-h-[40px] px-3.5 rounded-xl border text-xs font-semibold whitespace-nowrap shrink-0 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)] ${
                selectedPackId === null
                  ? 'border-[var(--jx-accent)] bg-[var(--jx-accent)]/12 text-[var(--jx-accent)]'
                  : 'border-[var(--jx-border)] bg-[var(--jx-surface-2)] text-[var(--jx-text-2)]'
              }`}
            >
              General
            </button>
            {packs.map((p) => {
              const active = selectedPackId === p.id;
              return (
                <button
                  key={p.id}
                  type="button"
                  role="radio"
                  aria-checked={active}
                  onClick={() => onSelectPackId(p.id)}
                  className={`min-h-[40px] px-3.5 rounded-xl border text-xs font-semibold whitespace-nowrap shrink-0 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)] ${
                    active
                      ? 'border-[var(--jx-accent)] bg-[var(--jx-accent)]/12 text-[var(--jx-accent)]'
                      : 'border-[var(--jx-border)] bg-[var(--jx-surface-2)] text-[var(--jx-text-2)]'
                  }`}
                >
                  {p.name}
                </button>
              );
            })}
          </div>
        </div>

        {/* Compact AI key & model switcher */}
        {hasKey && (
          <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-[var(--jx-border)]">
            <button
              type="button"
              onClick={onOpenKeyPicker}
              className="min-h-[44px] px-3 rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] text-xs font-medium text-[var(--jx-text)] inline-flex items-center gap-1.5 max-w-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
            >
              <KeyRound className="w-3.5 h-3.5 text-[var(--jx-accent)] shrink-0" />
              <span className="truncate">{activeKeyLabel || 'Select key'}</span>
              <ChevronDown className="w-3.5 h-3.5 text-[var(--jx-text-3)] shrink-0" />
            </button>
            <button
              type="button"
              onClick={onOpenModelPicker}
              className="min-h-[44px] px-3 rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] text-xs font-mono text-[var(--jx-text-2)] inline-flex items-center gap-1.5 max-w-full min-w-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
            >
              <span className="truncate">{activeModel || 'Choose model'}</span>
              <ChevronDown className="w-3.5 h-3.5 text-[var(--jx-text-3)] shrink-0" />
            </button>
          </div>
        )}
      </div>

      <div className="space-y-1.5">
        <button
          type="button"
          disabled={!canSubmit}
          onClick={onPlan}
          className="w-full min-h-[50px] px-5 rounded-2xl jexra-gradient text-sm font-bold inline-flex items-center justify-center gap-2 disabled:opacity-50 active:scale-[0.99] transition-transform focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
        >
          <Sparkles className="w-4 h-4" />
          <span>Generate plan</span>
        </button>

        {!hasKey ? (
          <p className="text-center text-xs text-[var(--jx-text-3)]">
            Add an AI key in Settings first
          </p>
        ) : !gate.ok && gate.reason ? (
          <p className="text-center text-xs text-[var(--jx-text-3)]">{gate.reason}</p>
        ) : null}
      </div>
    </div>
  );
}
