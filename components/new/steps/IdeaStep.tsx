'use client';

import React, { useState } from 'react';
import { BookOpen, HardDrive, KeyRound, Sparkles, WifiOff } from 'lucide-react';
import { SET_LIST } from '@/lib/shortkit/engine/sets/registry';
import { maskKey } from '@/lib/shortkit/llm/keyStore';
import { SAMPLE_SPECS } from '@/lib/shortkit/spec/samples';
import { LIMITS, type ShortSpec } from '@/lib/shortkit/spec/schema';

export const IDEA_MIN_CHARS = 10;
export const IDEA_MAX_CHARS = 500;
const LENGTH_OPTIONS = [15, 20, 30] as const;

export interface IdeaFormValues {
  idea: string;
  seconds: number;
  language: 'en' | 'bn';
  preferredSetId: string;
  note: string;
}

export function IdeaStep({
  values,
  hasKey,
  maskedKey,
  modelId,
  busy,
  isOnline = true,
  hasDraft = false,
  onChange,
  onOpenKeySheet,
  onSubmit,
  onPickSample,
  onOpenVideos,
  onStartOver,
}: {
  values: IdeaFormValues;
  hasKey: boolean;
  maskedKey: string;
  modelId: string;
  busy: boolean;
  isOnline?: boolean;
  hasDraft?: boolean;
  onChange: (patch: Partial<IdeaFormValues>) => void;
  onOpenKeySheet: () => void;
  onSubmit: () => void;
  onPickSample: (spec: ShortSpec) => void;
  onOpenVideos?: () => void;
  onStartOver?: () => void;
}) {
  const [samplesOpen, setSamplesOpen] = useState(false);
  const [touched, setTouched] = useState(false);

  const trimmedLen = values.idea.trim().length;
  const ideaTooShort = trimmedLen < IDEA_MIN_CHARS;
  const ideaTooLong = values.idea.length > IDEA_MAX_CHARS;
  const noteTooLong = values.note.length > LIMITS.maxNote;
  const canSubmit = isOnline && !busy && !ideaTooShort && !ideaTooLong && !noteTooLong;

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setTouched(true);
    if (!canSubmit) return;
    onSubmit();
  };

  return (
    <form onSubmit={handleSubmit} className="space-y-4">
      <div className="rounded-2xl bg-[var(--jx-surface)] border border-[var(--jx-border)] p-4 sm:p-5 space-y-4">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <h1 className="text-lg sm:text-xl font-display font-bold text-[var(--jx-text)] leading-[1.35]">
              What&apos;s your story idea?
            </h1>
            <p className="text-xs text-[var(--jx-text-2)] leading-[1.45] mt-0.5 break-words">
              আপনার গল্পের আইডিয়া লিখুন — আমরা শর্ট ভিডিওর স্ক্রিপ্ট বানিয়ে দেব।
            </p>
          </div>
          <button
            type="button"
            onClick={onOpenKeySheet}
            aria-label="OpenRouter key and model settings"
            className="min-h-[44px] px-3 rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] text-xs font-medium text-[var(--jx-text)] inline-flex items-center gap-1.5 shrink-0 hover:opacity-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
          >
            <KeyRound className="w-3.5 h-3.5 text-[var(--jx-accent)] shrink-0" />
            <span>Key &amp; model</span>
          </button>
        </div>

        <div className="text-[11px] font-mono text-[var(--jx-text-2)] truncate">
          {hasKey
            ? `Key ${maskedKey || maskKey('connected')} · ${modelId || 'Select model'}`
            : 'No OpenRouter key yet — we will ask when you tap Write my story'}
        </div>

        {!isOnline && (
          <div
            role="status"
            className="rounded-xl border border-amber-500/40 bg-amber-500/10 p-3 flex items-start gap-2 text-xs text-amber-700 dark:text-amber-300 leading-[1.45]"
          >
            <WifiOff className="w-4 h-4 shrink-0 mt-0.5" />
            <span>You&apos;re offline — try a sample story or reconnect.</span>
          </div>
        )}

        {/* Idea textarea */}
        <div className="space-y-1.5">
          <div className="flex items-center justify-between gap-2">
            <label htmlFor="story-idea-input" className="text-xs font-medium text-[var(--jx-text)]">
              Story idea
            </label>
            <span
              className={`text-[11px] font-mono ${
                ideaTooLong ? 'text-rose-500' : 'text-[var(--jx-text-3)]'
              }`}
            >
              {values.idea.length}/{IDEA_MAX_CHARS}
            </span>
          </div>
          <textarea
            id="story-idea-input"
            rows={4}
            maxLength={IDEA_MAX_CHARS + 20}
            value={values.idea}
            onChange={(e) => onChange({ idea: e.target.value })}
            onBlur={() => setTouched(true)}
            placeholder="e.g. A pirate captain loses his compass before a storm, or: ভোরের ট্রেন আসার আগে রেললাইনে পাথর পড়ে আছে"
            className="w-full rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] p-3 text-sm text-[var(--jx-text)] placeholder:text-[var(--jx-text-3)] leading-[1.5] break-words resize-y focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
          />
          {touched && ideaTooShort && (
            <p role="alert" className="text-xs text-rose-500">
              Write at least {IDEA_MIN_CHARS} characters about your story.
            </p>
          )}
          {ideaTooLong && (
            <p role="alert" className="text-xs text-rose-500">
              Keep your idea under {IDEA_MAX_CHARS} characters.
            </p>
          )}
        </div>

        {/* Length chips */}
        <div className="space-y-1.5">
          <span className="block text-xs font-medium text-[var(--jx-text)]">Length</span>
          <div className="grid grid-cols-3 gap-2">
            {LENGTH_OPTIONS.map((sec) => {
              const active = values.seconds === sec;
              return (
                <button
                  key={sec}
                  type="button"
                  aria-pressed={active}
                  onClick={() => onChange({ seconds: sec })}
                  className={`min-h-[44px] rounded-xl border text-xs font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)] ${
                    active
                      ? 'bg-[var(--jx-accent)]/15 border-[var(--jx-accent)] text-[var(--jx-text)]'
                      : 'bg-[var(--jx-surface-2)] border-[var(--jx-border)] text-[var(--jx-text-2)] hover:text-[var(--jx-text)]'
                  }`}
                >
                  {sec} s
                </button>
              );
            })}
          </div>
        </div>

        {/* Language chips */}
        <div className="space-y-1.5">
          <span className="block text-xs font-medium text-[var(--jx-text)]">Language</span>
          <div className="grid grid-cols-2 gap-2">
            {(
              [
                { id: 'en', label: 'English' },
                { id: 'bn', label: 'বাংলা' },
              ] as const
            ).map((lang) => {
              const active = values.language === lang.id;
              return (
                <button
                  key={lang.id}
                  type="button"
                  aria-pressed={active}
                  onClick={() => onChange({ language: lang.id })}
                  className={`min-h-[44px] rounded-xl border text-xs font-semibold leading-[1.45] transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)] ${
                    active
                      ? 'bg-[var(--jx-accent)]/15 border-[var(--jx-accent)] text-[var(--jx-text)]'
                      : 'bg-[var(--jx-surface-2)] border-[var(--jx-border)] text-[var(--jx-text-2)] hover:text-[var(--jx-text)]'
                  }`}
                >
                  {lang.label}
                </button>
              );
            })}
          </div>
        </div>

        {/* Place (set) */}
        <div className="space-y-1.5">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-medium text-[var(--jx-text)]">Place</span>
            <span className="text-[11px] text-[var(--jx-text-3)]">
              Time of day is picked by the AI
            </span>
          </div>
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              aria-pressed={values.preferredSetId === 'auto'}
              onClick={() => onChange({ preferredSetId: 'auto' })}
              className={`min-h-[44px] px-3 rounded-xl border text-xs font-semibold text-center transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)] ${
                values.preferredSetId === 'auto'
                  ? 'bg-[var(--jx-accent)]/15 border-[var(--jx-accent)] text-[var(--jx-text)]'
                  : 'bg-[var(--jx-surface-2)] border-[var(--jx-border)] text-[var(--jx-text-2)] hover:text-[var(--jx-text)]'
              }`}
            >
              Auto (AI picks)
            </button>
            {SET_LIST.map((s) => {
              const active = values.preferredSetId === s.id;
              return (
                <button
                  key={s.id}
                  type="button"
                  aria-pressed={active}
                  onClick={() => onChange({ preferredSetId: s.id })}
                  className={`min-h-[44px] px-3 rounded-xl border text-xs font-semibold text-center truncate transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)] ${
                    active
                      ? 'bg-[var(--jx-accent)]/15 border-[var(--jx-accent)] text-[var(--jx-text)]'
                      : 'bg-[var(--jx-surface-2)] border-[var(--jx-border)] text-[var(--jx-text-2)] hover:text-[var(--jx-text)]'
                  }`}
                >
                  {s.name}
                </button>
              );
            })}
          </div>
        </div>

        {/* Extra notes */}
        <div className="space-y-1.5">
          <div className="flex items-center justify-between gap-2">
            <label htmlFor="story-note-input" className="text-xs font-medium text-[var(--jx-text)]">
              Extra notes <span className="text-[var(--jx-text-3)]">(optional)</span>
            </label>
            <span
              className={`text-[11px] font-mono ${
                noteTooLong ? 'text-rose-500' : 'text-[var(--jx-text-3)]'
              }`}
            >
              {values.note.length}/{LIMITS.maxNote}
            </span>
          </div>
          <input
            id="story-note-input"
            type="text"
            maxLength={LIMITS.maxNote + 20}
            value={values.note}
            onChange={(e) => onChange({ note: e.target.value })}
            placeholder="e.g. Funny ending, fast pacing"
            className="w-full min-h-[44px] rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] px-3 text-xs text-[var(--jx-text)] placeholder:text-[var(--jx-text-3)] leading-[1.45] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
          />
          {noteTooLong && (
            <p role="alert" className="text-xs text-rose-500">
              Extra notes must be {LIMITS.maxNote} characters or fewer.
            </p>
          )}
        </div>

        <button
          type="submit"
          disabled={!isOnline || ideaTooLong || noteTooLong || busy}
          className="w-full min-h-[46px] rounded-xl jexra-gradient text-sm font-semibold text-zinc-950 inline-flex items-center justify-center gap-2 hover:opacity-90 disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
        >
          <Sparkles className="w-4 h-4" />
          <span>{isOnline ? 'Write my story' : 'Offline — use a sample'}</span>
        </button>
      </div>

      {/* Try a sample story (no key needed) */}
      <div className="rounded-2xl bg-[var(--jx-surface)] border border-[var(--jx-border)] p-3">
        <button
          type="button"
          onClick={() => setSamplesOpen((v) => !v)}
          className="w-full min-h-[44px] px-2 rounded-xl flex items-center justify-between gap-2 text-xs font-medium text-[var(--jx-text-2)] hover:text-[var(--jx-text)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
        >
          <span className="inline-flex items-center gap-2">
            <BookOpen className="w-4 h-4 text-[var(--jx-accent)]" />
            <span>Try a sample story (no key needed)</span>
          </span>
          <span className="text-[11px] font-semibold text-[var(--jx-accent)]">
            {samplesOpen ? 'Hide' : 'Pick'}
          </span>
        </button>

        {samplesOpen && (
          <div className="mt-2 pt-2 border-t border-[var(--jx-border)] grid grid-cols-1 gap-2">
            {SAMPLE_SPECS.map((sample) => (
              <button
                key={sample.title}
                type="button"
                onClick={() => onPickSample(sample)}
                className="w-full min-h-[44px] px-3 py-2.5 rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] text-left flex items-center justify-between gap-3 hover:border-[var(--jx-accent)]/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
              >
                <div className="min-w-0">
                  <div className="text-xs font-semibold text-[var(--jx-text)] leading-[1.45] break-words">
                    {sample.title}
                  </div>
                  <div className="text-[11px] text-[var(--jx-text-2)]">
                    {SET_LIST.find((s) => s.id === sample.setId)?.name ?? sample.setId} ·{' '}
                    {sample.seconds}s · {sample.language === 'bn' ? 'বাংলা' : 'English'}
                  </div>
                </div>
                <span className="text-[11px] font-semibold text-[var(--jx-accent)] shrink-0">
                  Use →
                </span>
              </button>
            ))}
          </div>
        )}
      </div>

      {/* Footer links: device videos & start over */}
      <div className="flex flex-wrap items-center justify-between gap-2 px-1">
        {onOpenVideos ? (
          <button
            type="button"
            onClick={onOpenVideos}
            className="min-h-[44px] px-2 rounded-xl text-xs font-medium text-[var(--jx-text-2)] hover:text-[var(--jx-text)] inline-flex items-center gap-1.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
          >
            <HardDrive className="w-3.5 h-3.5 text-[var(--jx-accent)]" />
            <span>Videos on this device</span>
          </button>
        ) : (
          <span />
        )}
        {hasDraft && onStartOver && (
          <button
            type="button"
            onClick={onStartOver}
            className="min-h-[44px] px-2 rounded-xl text-xs font-medium text-[var(--jx-text-2)] hover:text-rose-500 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
          >
            Start over
          </button>
        )}
      </div>
    </form>
  );
}
