'use client';

import { useEffect, useState } from 'react';
import { Check } from 'lucide-react';
import type { ChangeExecutionStep } from '@/lib/edit';

interface AiEditProgressProps {
  steps: readonly ChangeExecutionStep[];
  activeStepIndex: number;
  completedSteps: number;
  statusDetail?: string;
  retryNotice?: string | null;
  startedAt: number | null;
}

export function AiEditProgress({
  steps,
  activeStepIndex,
  completedSteps,
  statusDetail,
  retryNotice,
  startedAt,
}: AiEditProgressProps) {
  const [now, setNow] = useState<number>(() => Date.now());

  useEffect(() => {
    if (startedAt === null) return;
    const id = window.setInterval(() => {
      setNow(Date.now());
    }, 1000);
    return () => window.clearInterval(id);
  }, [startedAt]);

  const totalSteps = steps.length;
  const doneCount = Math.max(0, Math.min(totalSteps, completedSteps));
  const progressScale = totalSteps > 0 ? doneCount / totalSteps : 0;
  const displayStep =
    totalSteps > 0
      ? Math.min(
          totalSteps,
          Math.max(1, (activeStepIndex >= 0 ? activeStepIndex : doneCount) + 1)
        )
      : 0;
  const elapsedSec =
    startedAt === null ? 0 : Math.max(0, Math.floor((now - startedAt) / 1000));

  return (
    <div className="space-y-2.5">
      {/* Thin progress bar (scaleX only, no percentage text) */}
      <div
        role="progressbar"
        aria-valuemin={0}
        aria-valuemax={totalSteps}
        aria-valuenow={doneCount}
        className="h-1 w-full rounded-full bg-[var(--jx-surface)] overflow-hidden"
      >
        <div
          className="h-full w-full origin-left bg-[var(--jx-accent)] transition-transform duration-200 ease-out"
          style={{ transform: `scaleX(${progressScale})` }}
        />
      </div>

      {/* Step counter and elapsed seconds */}
      <div className="flex items-center justify-between gap-2 text-[11px] tabular-nums">
        <span className="font-medium text-[var(--jx-text-2)]">
          Step {displayStep} of {totalSteps}
        </span>
        <span className="font-mono text-[var(--jx-text-3)]">{elapsedSec}s</span>
      </div>

      {/* Vertical timeline */}
      {totalSteps > 0 && (
        <ul className="rounded-[12px] bg-[var(--jx-surface)] border border-[var(--jx-border)] px-3 py-2.5">
          {steps.map((step, idx) => {
            const done = idx < doneCount;
            const current = !done && idx === activeStepIndex;
            const isLast = idx === totalSteps - 1;

            return (
              <li
                key={`${step.kind}-${step.beatId ?? idx}`}
                className={`relative flex items-start gap-2.5 ${isLast ? '' : 'pb-2.5'}`}
              >
                {!isLast && (
                  <span
                    aria-hidden="true"
                    className={`absolute left-[7px] top-[18px] bottom-0 w-px ${
                      done ? 'bg-emerald-500/45' : 'bg-[var(--jx-border)]'
                    }`}
                  />
                )}

                <span className="relative z-[1] w-4 h-4 mt-0.5 flex items-center justify-center shrink-0">
                  {done ? (
                    <span className="w-4 h-4 rounded-full bg-emerald-500/15 border border-emerald-500/40 flex items-center justify-center">
                      <Check className="w-2.5 h-2.5 text-emerald-600 dark:text-emerald-400" strokeWidth={2.5} />
                    </span>
                  ) : current ? (
                    <span
                      aria-hidden="true"
                      className="jx-ai-spin w-3.5 h-3.5 rounded-full border-2 border-[var(--jx-accent)]/25 border-t-[var(--jx-accent)]"
                    />
                  ) : (
                    <span
                      aria-hidden="true"
                      className="w-2.5 h-2.5 rounded-full border border-[var(--jx-text-3)]/60 bg-[var(--jx-surface)]"
                    />
                  )}
                </span>

                <div className="min-w-0 flex-1 space-y-0.5">
                  <p
                    className={`text-[13px] leading-snug break-words ${
                      done
                        ? 'text-[var(--jx-text-2)]'
                        : current
                          ? 'font-medium text-[var(--jx-text)]'
                          : 'text-[var(--jx-text-3)]'
                    }`}
                  >
                    {step.label}
                  </p>
                  {current && statusDetail && (
                    <p className="text-[11px] text-[var(--jx-text-2)] leading-snug break-words">
                      {statusDetail}
                    </p>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      )}

      {retryNotice && (
        <p className="text-[11px] text-amber-600 dark:text-amber-400 leading-snug px-0.5">
          {retryNotice}
        </p>
      )}
    </div>
  );
}
