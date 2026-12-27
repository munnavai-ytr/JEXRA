'use client';

import { useEffect, useRef } from 'react';
import Link from 'next/link';
import { ChevronDown, KeyRound, Sparkles } from 'lucide-react';
import { DurationPref, PLAN_LIMITS } from '@/lib/engine/plan';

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

interface IdeaStepProps {
  idea: string;
  durationPref: DurationPref;
  packs: Array<{ id: string; name: string }>;
  selectedPackId: string | null;
  activeKeyLabel: string | null;
  activeModel: string | null;
  hasKey: boolean;
  planning: boolean;
  onIdeaChange: (val: string) => void;
  onDurationPrefChange: (pref: DurationPref) => void;
  onSelectPackId: (id: string | null) => void;
  onOpenKeyPicker: () => void;
  onOpenModelPicker: () => void;
  onPlan: () => void;
}

export function IdeaStep({
  idea,
  durationPref,
  packs,
  selectedPackId,
  activeKeyLabel,
  activeModel,
  hasKey,
  planning,
  onIdeaChange,
  onDurationPrefChange,
  onSelectPackId,
  onOpenKeyPicker,
  onOpenModelPicker,
  onPlan,
}: IdeaStepProps) {
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);

  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(360, Math.max(140, el.scrollHeight))}px`;
  }, [idea]);

  const charCount = idea.length;
  const canSubmit = idea.trim().length >= 12 && !planning;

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
            placeholder="Describe the video you want — any language"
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

        {/* Length selector */}
        <div className="space-y-1.5">
          <p className="text-[11px] font-semibold tracking-wider uppercase text-[var(--jx-text-3)]">
            Length (9:16 vertical)
          </p>
          <div
            role="radiogroup"
            aria-label="Target video length"
            className="grid grid-cols-4 gap-2"
          >
            {DURATION_OPTIONS.map((opt) => {
              const active = durationPref === opt.value;
              return (
                <button
                  key={String(opt.value)}
                  type="button"
                  role="radio"
                  aria-checked={active}
                  onClick={() => onDurationPrefChange(opt.value)}
                  className={`min-h-[44px] rounded-xl border text-xs sm:text-sm font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)] ${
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

      <button
        type="button"
        disabled={!canSubmit || !hasKey}
        onClick={onPlan}
        className="w-full min-h-[50px] px-5 rounded-2xl jexra-gradient text-sm font-bold inline-flex items-center justify-center gap-2 disabled:opacity-50 active:scale-[0.99] transition-transform focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
      >
        <Sparkles className="w-4 h-4" />
        <span>Plan my video</span>
      </button>
    </div>
  );
}
