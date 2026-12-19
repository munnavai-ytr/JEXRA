'use client';

import React from 'react';
import { Check } from 'lucide-react';
import { FILM_STEPS_ORDER, type FilmStep } from '@/lib/film/types';

const STEP_META: ReadonlyArray<{ id: FilmStep; full: string; short: string }> = [
  { id: 'voice', full: 'Script & Voice', short: 'Script' },
  { id: 'characters', full: 'Characters', short: 'Cast' },
  { id: 'plan', full: 'Plan', short: 'Plan' },
  { id: 'create', full: 'Video', short: 'Video' },
  { id: 'done', full: 'Done', short: 'Done' },
];

export function FilmStepper({
  current,
  maxReached,
  onSelect,
}: {
  current: FilmStep;
  maxReached: number;
  onSelect: (step: FilmStep) => void;
}) {
  const currentIdx = FILM_STEPS_ORDER.indexOf(current);
  const progressPct =
    STEP_META.length <= 1 ? 0 : (Math.max(0, currentIdx) / (STEP_META.length - 1)) * 100;

  return (
    <nav aria-label="Video creation steps" className="w-full relative">
      {/* Subtle connector track behind step indicators */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute top-[18px] left-[10%] right-[10%] h-[2px] rounded-full bg-[var(--jx-border)] overflow-hidden"
      >
        <div
          className="h-full bg-[var(--jx-accent)] origin-left transition-transform duration-200 ease-out"
          style={{ transform: `scaleX(${progressPct / 100})` }}
        />
      </div>

      <ol className="relative flex items-center justify-between gap-1">
        {STEP_META.map((step, idx) => {
          const isCurrent = step.id === current;
          const isDone = idx < currentIdx;
          const canJump = idx <= maxReached && idx < currentIdx;

          return (
            <li key={step.id} className="flex-1 min-w-0">
              <button
                type="button"
                disabled={!canJump}
                aria-current={isCurrent ? 'step' : undefined}
                aria-label={`Step ${idx + 1} of ${STEP_META.length}: ${step.full}${
                  isCurrent ? ' (current)' : isDone ? ' (completed)' : ''
                }`}
                onClick={() => {
                  if (canJump) onSelect(step.id);
                }}
                className={`w-full min-h-[44px] px-1 rounded-xl flex flex-col items-center justify-start gap-1.5 pt-1.5 pb-1 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)] ${
                  canJump ? 'cursor-pointer hover:bg-[var(--jx-surface-2)]' : 'cursor-default'
                }`}
              >
                <span
                  className={`w-6 h-6 rounded-full text-[11px] font-semibold tabular-nums flex items-center justify-center border transition-colors ${
                    isCurrent
                      ? 'jexra-gradient border-transparent'
                      : isDone
                        ? 'bg-[var(--jx-surface)] border-[var(--jx-accent)] text-[var(--jx-accent)]'
                        : 'bg-[var(--jx-surface)] border-[var(--jx-border)] text-[var(--jx-text-3)]'
                  }`}
                >
                  {isDone ? <Check className="w-3.5 h-3.5" strokeWidth={2.5} /> : idx + 1}
                </span>
                <span
                  className={`text-[11px] truncate max-w-full leading-tight whitespace-nowrap ${
                    isCurrent
                      ? 'font-semibold text-[var(--jx-text)]'
                      : isDone
                        ? 'font-medium text-[var(--jx-text-2)]'
                        : 'text-[var(--jx-text-3)]'
                  }`}
                >
                  <span className="sm:hidden">{step.short}</span>
                  <span className="hidden sm:inline">{step.full}</span>
                </span>
              </button>
            </li>
          );
        })}
      </ol>
    </nav>
  );
}
