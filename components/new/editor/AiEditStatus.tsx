'use client';

import { useEffect, useState } from 'react';
import { Check, ChevronDown, ChevronUp } from 'lucide-react';
import type { ChangeExecutionStep } from '@/lib/edit';
import { pickBaseStatusText, pickStatusText } from './aiEditStatusLogic';

interface AiEditStatusProps {
  phase: 'routing' | 'applying';
  steps?: readonly ChangeExecutionStep[];
  activeStepIndex?: number;
  completedSteps?: number;
  statusDetail?: string;
  retryNotice?: string | null;
  startedAt: number | null;
  onStatusTextChange?: (text: string) => void;
}

export function AiEditStatus({
  phase,
  steps = [],
  activeStepIndex = -1,
  completedSteps = 0,
  statusDetail,
  retryNotice,
  startedAt,
  onStatusTextChange,
}: AiEditStatusProps) {
  const baseText = pickBaseStatusText({
    phase,
    statusDetail,
    steps,
    activeStepIndex,
    completedSteps,
  });

  const [sameTextTimer, setSameTextTimer] = useState<{ text: string; sec: number }>({
    text: baseText,
    sec: 0,
  });

  const [elapsedNow, setElapsedNow] = useState<{ startedAt: number | null; now: number }>({
    startedAt,
    now: startedAt ?? 0,
  });

  const [expandedState, setExpandedState] = useState<{
    runKey: number | null;
    open: boolean;
  }>({
    runKey: startedAt,
    open: false,
  });

  // Track how long the current status text has remained unchanged (resets on any text change).
  useEffect(() => {
    if (!baseText) return;
    const textStartedAt = Date.now();
    const id = window.setInterval(() => {
      setSameTextTimer({
        text: baseText,
        sec: Math.max(0, Math.floor((Date.now() - textStartedAt) / 1000)),
      });
    }, 1000);
    return () => window.clearInterval(id);
  }, [baseText]);

  // Track overall elapsed seconds during applying phase only.
  useEffect(() => {
    if (phase !== 'applying' || startedAt === null) return;
    const id = window.setInterval(() => {
      setElapsedNow({ startedAt, now: Date.now() });
    }, 1000);
    return () => window.clearInterval(id);
  }, [phase, startedAt]);

  const sameTextSec = sameTextTimer.text === baseText ? sameTextTimer.sec : 0;
  const statusText = pickStatusText({
    phase,
    statusDetail,
    steps,
    activeStepIndex,
    completedSteps,
    elapsedSameTextSec: sameTextSec,
  });

  useEffect(() => {
    onStatusTextChange?.(statusText);
  }, [statusText, onStatusTextChange]);

  const canExpand = phase === 'applying' && steps.length > 0;
  const expanded = canExpand && expandedState.runKey === startedAt && expandedState.open;

  const totalSteps = steps.length;
  const doneCount = Math.max(0, Math.min(totalSteps, completedSteps));
  const currentIndex = activeStepIndex >= 0 ? activeStepIndex : doneCount;
  const elapsedSec =
    startedAt !== null && elapsedNow.startedAt === startedAt
      ? Math.max(0, Math.floor((elapsedNow.now - startedAt) / 1000))
      : 0;

  return (
    <div className="jx-ai-msg space-y-1.5">
      <div className="flex items-center justify-between gap-2 min-h-[28px]">
        <div role="status" aria-live="polite" className="flex items-center gap-2.5 min-w-0 flex-1">
          <span className="inline-flex items-center gap-1 shrink-0" aria-hidden="true">
            <span className="jx-ai-dot w-1.5 h-1.5 rounded-full bg-[var(--jx-text-2)]" />
            <span className="jx-ai-dot w-1.5 h-1.5 rounded-full bg-[var(--jx-text-2)]" />
            <span className="jx-ai-dot w-1.5 h-1.5 rounded-full bg-[var(--jx-text-2)]" />
          </span>
          <span className="text-[14px] text-[var(--jx-text-2)] truncate">
            {statusText}
          </span>
        </div>

        {canExpand && (
          <button
            type="button"
            aria-expanded={expanded}
            aria-label={expanded ? 'Hide steps' : 'Show steps'}
            onClick={() =>
              setExpandedState({
                runKey: startedAt,
                open: !expanded,
              })
            }
            className="jx-ai-tap w-9 h-9 rounded-lg flex items-center justify-center shrink-0 text-[var(--jx-text-3)] hover:text-[var(--jx-text)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
          >
            {expanded ? (
              <ChevronUp className="w-4 h-4" strokeWidth={1.75} />
            ) : (
              <ChevronDown className="w-4 h-4" strokeWidth={1.75} />
            )}
          </button>
        )}
      </div>

      {retryNotice && (
        <p className="text-[13px] text-[var(--jx-text-3)] leading-snug pl-[28px]">
          {retryNotice}
        </p>
      )}

      {expanded && (
        <div className="pl-[28px] pt-1 space-y-2">
          <ul className="space-y-2">
            {steps.map((step, idx) => {
              const done = idx < doneCount;
              const current = !done && idx === currentIndex;
              return (
                <li
                  key={`${step.kind}-${step.beatId ?? idx}`}
                  className="flex items-start gap-2.5"
                >
                  <span className="w-4 h-4 mt-0.5 flex items-center justify-center shrink-0">
                    {done ? (
                      <Check
                        className="w-3.5 h-3.5 text-[var(--jx-text-3)]"
                        strokeWidth={2}
                      />
                    ) : current ? (
                      <span
                        aria-hidden="true"
                        className="jx-ai-spin w-3.5 h-3.5 rounded-full border-2 border-[var(--jx-text-3)]/30 border-t-[var(--jx-text)]"
                      />
                    ) : (
                      <span
                        aria-hidden="true"
                        className="w-2.5 h-2.5 rounded-full border border-[var(--jx-text-3)]/55"
                      />
                    )}
                  </span>
                  <span
                    className={`text-[13px] leading-snug break-words ${
                      done
                        ? 'text-[var(--jx-text-2)]'
                        : current
                          ? 'font-medium text-[var(--jx-text)]'
                          : 'text-[var(--jx-text-3)]'
                    }`}
                  >
                    {step.label}
                  </span>
                </li>
              );
            })}
          </ul>
          <p className="text-[12px] text-[var(--jx-text-3)] tabular-nums">
            Elapsed: {elapsedSec}s
          </p>
        </div>
      )}
    </div>
  );
}
