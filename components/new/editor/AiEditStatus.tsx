'use client';

import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { Check, ChevronDown, ChevronUp } from 'lucide-react';
import {
  getAiActivity,
  subscribeAiActivity,
  type ChangeExecutionStep,
} from '@/lib/edit';
import { getStatusCopy, pickLiveStatus } from './aiEditStatusLogic';

interface AiEditStatusProps {
  phase: 'routing' | 'applying';
  steps?: readonly ChangeExecutionStep[];
  activeStepIndex?: number;
  completedSteps?: number;
  statusDetail?: string;
  retryNotice?: string | null;
  startedAt: number | null;
  language?: string;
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
  language,
  onStatusTextChange,
}: AiEditStatusProps) {
  const activity = useSyncExternalStore(
    subscribeAiActivity,
    getAiActivity,
    getAiActivity
  );
  const copy = getStatusCopy(language);

  const [fallbackStartMs] = useState<number>(() => Date.now());
  const effectiveStartMs = startedAt ?? fallbackStartMs;

  const [nowTick, setNowTick] = useState<number>(() => effectiveStartMs);
  const [expandedState, setExpandedState] = useState<{
    runKey: number;
    open: boolean;
  }>({
    runKey: activity.runId,
    open: false,
  });

  const thinkingScrollRef = useRef<HTMLDivElement | null>(null);
  const thinkingNearBottomRef = useRef<boolean>(true);
  const lastHeadlineRef = useRef<string>('');

  // Single 1s interval drives elapsed seconds and real retry countdown only.
  useEffect(() => {
    const id = window.setInterval(() => {
      setNowTick(Date.now());
    }, 1000);
    return () => window.clearInterval(id);
  }, []);

  const elapsedSec = Math.max(0, Math.floor((nowTick - effectiveStartMs) / 1000));
  const live = pickLiveStatus({
    phase,
    activity,
    statusDetail,
    steps,
    activeStepIndex,
    completedSteps,
    retryNotice,
    nowMs: nowTick,
    elapsedSec,
    language,
  });

  // Notify parent and aria-live region only when headline actually changes.
  useEffect(() => {
    if (lastHeadlineRef.current === live.headline) return;
    lastHeadlineRef.current = live.headline;
    onStatusTextChange?.(live.headline);
  }, [live.headline, onStatusTextChange]);

  const expanded =
    live.canExpand &&
    expandedState.runKey === activity.runId &&
    expandedState.open;

  // Keep thinking viewport scrolled to bottom only while the user is at the bottom.
  useEffect(() => {
    if (!expanded) return;
    const el = thinkingScrollRef.current;
    if (!el || !thinkingNearBottomRef.current) return;
    el.scrollTop = el.scrollHeight;
  }, [expanded, activity.thinking]);

  const totalSteps = steps.length;
  const doneCount = Math.max(0, Math.min(totalSteps, completedSteps));
  const currentIndex = activeStepIndex >= 0 ? activeStepIndex : doneCount;

  return (
    <div className="jx-ai-msg space-y-1.5">
      <div className="flex items-center justify-between gap-2 min-h-[28px]">
        <div className="flex items-center gap-2.5 min-w-0 flex-1">
          <span className="inline-flex items-center gap-1 shrink-0" aria-hidden="true">
            <span className="jx-ai-dot w-1.5 h-1.5 rounded-full bg-[var(--jx-text-2)]" />
            <span className="jx-ai-dot w-1.5 h-1.5 rounded-full bg-[var(--jx-text-2)]" />
            <span className="jx-ai-dot w-1.5 h-1.5 rounded-full bg-[var(--jx-text-2)]" />
          </span>
          <span
            role="status"
            aria-live="polite"
            className="text-[14px] text-[var(--jx-text-2)] truncate"
          >
            {live.headline}
          </span>
        </div>

        {live.canExpand && (
          <button
            type="button"
            aria-expanded={expanded}
            aria-label={expanded ? copy.hideDetails : copy.showDetails}
            onClick={() =>
              setExpandedState({
                runKey: activity.runId,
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

      {live.detail && (
        <p className="text-[13px] text-[var(--jx-text-3)] leading-snug pl-[28px] break-words">
          {live.detail}
        </p>
      )}

      {expanded && (
        <div className="pl-[28px] pt-1 space-y-2.5">
          {activity.thinking.length > 0 ? (
            <div className="space-y-1">
              <p className="text-[11.5px] font-medium text-[var(--jx-text-3)]">
                {copy.thinkingLabel}
              </p>
              <div
                ref={thinkingScrollRef}
                onScroll={() => {
                  const el = thinkingScrollRef.current;
                  if (!el) return;
                  thinkingNearBottomRef.current =
                    el.scrollHeight - el.scrollTop - el.clientHeight < 28;
                }}
                className="max-h-40 overflow-y-auto overscroll-contain rounded-lg bg-[var(--jx-surface-2)] border border-[var(--jx-border)] px-3 py-2 text-[12px] leading-relaxed text-[var(--jx-text-2)] whitespace-pre-wrap break-words"
              >
                {activity.thinking}
              </div>
              {activity.thinkingTruncated && (
                <p className="text-[11px] text-[var(--jx-text-3)]">
                  {copy.latestThinkingNote}
                </p>
              )}
            </div>
          ) : live.noThinkingNote ? (
            <p className="text-[12px] text-[var(--jx-text-3)] leading-snug">
              {live.noThinkingNote}
            </p>
          ) : null}

          {phase === 'applying' && steps.length > 0 && (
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
          )}

          {live.counters && (
            <p className="text-[12px] text-[var(--jx-text-3)] tabular-nums break-words">
              {live.counters}
            </p>
          )}
        </div>
      )}
    </div>
  );
}
