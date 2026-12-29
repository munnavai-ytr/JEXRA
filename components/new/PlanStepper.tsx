'use client';

import { Check } from 'lucide-react';
import type { NewProjectStep } from '@/lib/newProject/draftReducer';

interface PlanStepperProps {
  step: NewProjectStep;
  hasPlan: boolean;
  disabled?: boolean;
  onBackTo: (step: 'idea' | 'plan') => void;
}

const STEPS: { id: NewProjectStep; label: string }[] = [
  { id: 'idea', label: 'Idea' },
  { id: 'plan', label: 'Plan' },
  { id: 'build', label: 'Build' },
  { id: 'preview', label: 'Preview' },
];

export function PlanStepper({ step, hasPlan, disabled = false, onBackTo }: PlanStepperProps) {
  const activeIdx = STEPS.findIndex((s) => s.id === step);

  return (
    <nav
      aria-label="Project steps"
      className="flex items-center gap-1 rounded-2xl bg-[var(--jx-surface)] border border-[var(--jx-border)] p-1"
    >
      {STEPS.map((item, idx) => {
        const isCurrent = idx === activeIdx;
        const isPast = idx < activeIdx;
        const canClickBack =
          !disabled && isPast && (item.id === 'idea' || (item.id === 'plan' && hasPlan));

        const inner = (
          <span className="inline-flex items-center justify-center gap-1 text-[11px] sm:text-xs font-semibold min-w-0">
            <span
              className={`w-5 h-5 rounded-full flex items-center justify-center text-[10px] font-mono shrink-0 transition-colors duration-150 ${
                isCurrent
                  ? 'bg-[var(--jx-accent)] text-[var(--jx-on-accent)] jx-pop'
                  : isPast
                    ? 'bg-emerald-500/20 text-emerald-600 dark:text-emerald-400'
                    : 'bg-[var(--jx-surface-2)] text-[var(--jx-text-3)]'
              }`}
            >
              {isPast ? <Check className="w-3 h-3 jx-pop" /> : idx + 1}
            </span>
            <span
              className={`truncate transition-colors duration-150 ${
                isCurrent
                  ? 'text-[var(--jx-text)]'
                  : isPast
                    ? 'text-[var(--jx-text-2)]'
                    : 'text-[var(--jx-text-3)]'
              }`}
            >
              {item.label}
            </span>
          </span>
        );

        if (canClickBack) {
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => onBackTo(item.id === 'idea' ? 'idea' : 'plan')}
              className="flex-1 min-w-0 min-h-[44px] rounded-xl px-1.5 flex items-center justify-center hover:bg-[var(--jx-surface-2)] transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
            >
              {inner}
            </button>
          );
        }

        return (
          <div
            key={item.id}
            aria-current={isCurrent ? 'step' : undefined}
            className={`flex-1 min-w-0 min-h-[44px] rounded-xl px-1.5 flex items-center justify-center transition-colors duration-150 ${
              isCurrent ? 'bg-[var(--jx-surface-2)]' : ''
            }`}
          >
            {inner}
          </div>
        );
      })}
    </nav>
  );
}
