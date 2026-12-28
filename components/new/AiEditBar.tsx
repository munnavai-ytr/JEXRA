'use client';

import { useState, type RefObject } from 'react';
import { Send, Sparkles } from 'lucide-react';
import { EDIT_LIMITS, type EditSuggestionChip } from '@/lib/edit';

interface AiEditBarProps {
  value: string;
  chips: EditSuggestionChip[];
  disabled: boolean;
  disabledReason?: string;
  inputRef?: RefObject<HTMLInputElement | null>;
  onChange: (value: string) => void;
  onSubmit: (requestText: string) => void;
}

export function AiEditBar({
  value,
  chips,
  disabled,
  disabledReason,
  inputRef,
  onChange,
  onSubmit,
}: AiEditBarProps) {
  const [tooShortHint, setTooShortHint] = useState(false);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (disabled) return;
    const trimmed = value.trim();
    if (trimmed.length < 4) {
      setTooShortHint(true);
      return;
    }
    setTooShortHint(false);
    onSubmit(trimmed.slice(0, EDIT_LIMITS.maxRequestChars));
  };

  return (
    <section
      aria-label="Ask AI to change anything"
      className="rounded-[20px] bg-[var(--jx-surface)] border border-[var(--jx-border)] p-3.5 sm:p-4 space-y-2.5"
    >
      <form onSubmit={handleSubmit} className="flex items-center gap-2">
        <div className="relative flex-1 min-w-0">
          <Sparkles
            className="w-4 h-4 text-[var(--jx-accent)] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
            aria-hidden="true"
          />
          <input
            ref={inputRef}
            type="text"
            value={value}
            disabled={disabled}
            maxLength={EDIT_LIMITS.maxRequestChars}
            onChange={(e) => {
              if (tooShortHint && e.target.value.trim().length >= 4) {
                setTooShortHint(false);
              }
              onChange(e.target.value);
            }}
            placeholder="Ask AI to change anything…"
            aria-label="Ask AI to change anything"
            className="w-full min-h-[44px] rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] pl-9 pr-3 text-xs sm:text-sm text-[var(--jx-text)] placeholder:text-[var(--jx-text-3)] disabled:opacity-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
          />
        </div>
        <button
          type="submit"
          disabled={disabled}
          aria-label="Ask AI to apply change"
          className="min-h-[44px] min-w-[44px] px-3.5 rounded-xl jexra-gradient text-xs sm:text-sm font-semibold inline-flex items-center justify-center gap-1.5 shrink-0 disabled:opacity-45 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
        >
          <Send className="w-4 h-4" />
          <span className="hidden sm:inline">Ask AI</span>
        </button>
      </form>

      {tooShortHint && !disabled && (
        <p role="status" className="text-[11px] text-amber-600 dark:text-amber-400 px-1">
          Describe what to change in at least a few words.
        </p>
      )}

      {disabled && disabledReason && (
        <p className="text-[11px] text-[var(--jx-text-3)] px-1">{disabledReason}</p>
      )}

      {chips.length > 0 && (
        <div className="flex flex-wrap gap-1.5 pt-0.5">
          {chips.map((chip) => (
            <button
              key={chip.id}
              type="button"
              disabled={disabled}
              onClick={() => {
                if (disabled) return;
                setTooShortHint(false);
                onChange(chip.prompt);
                onSubmit(chip.prompt);
              }}
              className="min-h-[38px] px-3 rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] text-[11px] font-medium text-[var(--jx-text-2)] hover:text-[var(--jx-text)] hover:border-[var(--jx-accent)]/40 disabled:opacity-45 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
            >
              {chip.label}
            </button>
          ))}
        </div>
      )}
    </section>
  );
}
