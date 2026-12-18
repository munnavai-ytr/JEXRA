'use client';

import React from 'react';
import { Check } from 'lucide-react';

export type WizardStep = 'idea' | 'script' | 'review' | 'preview' | 'done';

const STEPS: ReadonlyArray<{ id: WizardStep; label: string }> = [
  { id: 'idea', label: 'Idea' },
  { id: 'script', label: 'Script' },
  { id: 'review', label: 'Review' },
  { id: 'preview', label: 'Video' },
  { id: 'done', label: 'Done' },
];

export function StoryStepper({
  current,
  maxReached,
  onSelect,
}: {
  current: WizardStep;
  maxReached: number;
  onSelect: (step: WizardStep) => void;
}) {
  const currentIdx = STEPS.findIndex((s) => s.id === current);

  return (
    <nav aria-label="Story creation steps" className="w-full">
      <ol className="flex items-center justify-between gap-1">
        {STEPS.map((step, idx) => {
          const isCurrent = step.id === current;
          const isDone = idx < currentIdx;
          const canJump = idx <= maxReached && step.id !== 'script' && step.id !== current;

          return (
            <li key={step.id} className="flex-1 min-w-0">
              <button
                type="button"
                disabled={!canJump}
                aria-current={isCurrent ? 'step' : undefined}
                aria-label={`Step ${idx + 1} of ${STEPS.length}: ${step.label}${
                  isCurrent ? ' (current)' : isDone ? ' (completed)' : ''
                }`}
                onClick={() => canJump && onSelect(step.id)}
                className={`w-full min-h-[44px] px-1 rounded-xl flex flex-col items-center justify-center gap-1 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)] ${
                  canJump ? 'cursor-pointer hover:bg-[var(--jx-surface-2)]' : 'cursor-default'
                }`}
              >
                <span
                  className={`w-6 h-6 rounded-full text-[11px] font-semibold flex items-center justify-center border ${
                    isCurrent
                      ? 'jexra-gradient text-zinc-950 border-transparent'
                      : isDone
                        ? 'bg-[var(--jx-accent)]/15 border-[var(--jx-accent)]/40 text-[var(--jx-accent)]'
                        : 'bg-[var(--jx-surface)] border-[var(--jx-border)] text-[var(--jx-text-3)]'
                  }`}
                >
                  {isDone ? <Check className="w-3.5 h-3.5" /> : idx + 1}
                </span>
                <span
                  className={`text-[11px] truncate max-w-full leading-none ${
                    isCurrent
                      ? 'font-semibold text-[var(--jx-text)]'
                      : 'text-[var(--jx-text-2)]'
                  }`}
                >
                  {step.label}
                </span>
              </button>
            </li>
          );
        })}
      </ol>
    </nav>
  );
}
