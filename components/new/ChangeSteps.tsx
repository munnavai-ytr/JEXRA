'use client';

import { AlertTriangle, Check, Circle, Sparkles } from 'lucide-react';
import type { ChangeExecutionStep } from '@/lib/edit';

interface ChangeStepsProps {
  steps?: readonly string[];
  aiCallsText?: string;
  voiceCostText?: string;
  costLine?: string;
  warnings?: readonly string[];
  compact?: boolean;
}

export function ChangeSteps({
  steps,
  aiCallsText,
  voiceCostText,
  costLine,
  warnings,
  compact = false,
}: ChangeStepsProps) {
  const hasSteps = Boolean(steps && steps.length > 0);
  const hasCost = Boolean(aiCallsText || voiceCostText || costLine);
  const hasWarnings = Boolean(warnings && warnings.length > 0);
  const radius = compact ? 'rounded-[10px]' : 'rounded-xl';
  const boxPad = compact ? 'px-3 py-2' : 'px-3.5 py-2.5';

  return (
    <div className={compact ? 'space-y-2' : 'space-y-3'}>
      {hasSteps && (
        <div className="space-y-1.5">
          <p className="text-[11px] font-semibold uppercase tracking-wider text-[var(--jx-text-3)]">
            What I&apos;ll do
          </p>
          <ul
            className={`space-y-1.5 ${radius} bg-[var(--jx-surface-2)] border border-[var(--jx-border)] ${
              compact ? 'px-3 py-2.5' : 'px-3.5 py-3'
            }`}
          >
            {steps!.map((step, i) => (
              <li
                key={`${step}-${i}`}
                className="text-xs sm:text-sm text-[var(--jx-text)] flex items-start gap-2 leading-relaxed"
              >
                <span className="text-[var(--jx-accent)] font-bold shrink-0">•</span>
                <span>{step}</span>
              </li>
            ))}
          </ul>
        </div>
      )}

      {hasCost && (
        <div
          className={`${radius} bg-[var(--jx-surface-2)] border border-[var(--jx-border)] ${boxPad} space-y-0.5`}
        >
          <p className="text-[11px] font-semibold uppercase tracking-wider text-[var(--jx-text-3)]">
            Cost
          </p>
          {aiCallsText || voiceCostText ? (
            <>
              {aiCallsText && (
                <p className="text-xs font-mono text-[var(--jx-text)]">{aiCallsText}</p>
              )}
              {voiceCostText && (
                <p className="text-[11px] font-mono text-[var(--jx-text-2)]">
                  {voiceCostText}
                </p>
              )}
            </>
          ) : (
            <p className="text-xs font-mono text-[var(--jx-text)]">{costLine}</p>
          )}
        </div>
      )}

      {hasWarnings && (
        <div
          className={`${radius} bg-amber-500/10 border border-amber-500/30 ${boxPad} space-y-1`}
        >
          {warnings!.map((w, i) => (
            <div
              key={`${w}-${i}`}
              className="flex items-start gap-2 text-xs text-[var(--jx-text)]"
            >
              <AlertTriangle className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
              <span>{w}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

interface ChangeProgressStepsProps {
  steps: readonly ChangeExecutionStep[];
  activeStepIndex: number;
  completedSteps: number;
  statusDetail?: string;
  retryNotice?: string | null;
  compact?: boolean;
}

export function ChangeProgressSteps({
  steps,
  activeStepIndex,
  completedSteps,
  statusDetail,
  retryNotice,
  compact = false,
}: ChangeProgressStepsProps) {
  const radius = compact ? 'rounded-[10px]' : 'rounded-xl';
  return (
    <div className="space-y-2">
      <div
        className={`space-y-1.5 ${radius} bg-[var(--jx-surface-2)] border border-[var(--jx-border)] ${
          compact ? 'px-3 py-2.5' : 'px-3.5 py-3'
        }`}
      >
        {steps.map((step, idx) => {
          const done = idx < completedSteps;
          const current = idx === activeStepIndex;
          return (
            <div
              key={`${step.kind}-${step.beatId ?? idx}`}
              className="flex items-center gap-2.5 text-xs sm:text-sm py-0.5"
            >
              {done ? (
                <Check className="w-4 h-4 text-emerald-500 shrink-0" />
              ) : current ? (
                <Sparkles className="w-4 h-4 text-[var(--jx-accent)] shrink-0" />
              ) : (
                <Circle className="w-3.5 h-3.5 text-[var(--jx-text-3)] shrink-0" />
              )}
              <span
                className={
                  done
                    ? 'text-[var(--jx-text-2)]'
                    : current
                      ? 'font-semibold text-[var(--jx-text)]'
                      : 'text-[var(--jx-text-3)]'
                }
              >
                {current && statusDetail ? statusDetail : step.label}
              </span>
            </div>
          );
        })}
      </div>

      {retryNotice && (
        <p className="text-xs text-amber-600 dark:text-amber-400 px-1">
          {retryNotice}
        </p>
      )}
    </div>
  );
}
