'use client';

import React, { useEffect, useState } from 'react';
import { CheckCircle2, Loader2, X } from 'lucide-react';
import type { ChatProgress } from '@/lib/ai/types';
import { formatMmSs } from '@/lib/film/types';

const STAGES = [
  'Reading your script',
  'Finding main characters',
  'Grouping scenes by voice timing',
  'Matching character looks',
] as const;

export function AnalysisLoader({
  modelLabel,
  progress,
  onCancel,
}: {
  modelLabel: string;
  progress: ChatProgress | null;
  onCancel: () => void;
}) {
  const [elapsedSec, setElapsedSec] = useState(0);

  // Elapsed timer pauses while document is hidden so phone backgrounding stays honest.
  useEffect(() => {
    let lastVisibleAt = document.visibilityState === 'visible' ? Date.now() : null;
    let carriedMs = 0;

    const tick = () => {
      if (document.visibilityState === 'hidden') {
        if (lastVisibleAt !== null) {
          carriedMs += Date.now() - lastVisibleAt;
          lastVisibleAt = null;
        }
        return;
      }
      if (lastVisibleAt === null) {
        lastVisibleAt = Date.now();
      }
      const totalSec = Math.floor((carriedMs + (Date.now() - lastVisibleAt)) / 1000);
      setElapsedSec(totalSec);
    };

    const interval = setInterval(tick, 1000);
    document.addEventListener('visibilitychange', tick);
    return () => {
      clearInterval(interval);
      document.removeEventListener('visibilitychange', tick);
    };
  }, []);

  const activeStage =
    progress?.phase === 'streaming'
      ? Math.min(3, 2 + (progress.chars > 400 ? 1 : 0))
      : Math.min(2, Math.floor(elapsedSec / 4));

  const showBigModelHint = elapsedSec >= 8;

  return (
    <div
      className="rounded-[20px] bg-[var(--jx-surface)] border border-[var(--jx-border)] p-5 space-y-5"
      aria-live="polite"
    >
      <div className="flex items-start justify-between gap-3">
        <div className="flex items-center gap-3 min-w-0">
          <div className="w-10 h-10 rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] flex items-center justify-center shrink-0">
            <Loader2 className="w-5 h-5 animate-spin text-[var(--jx-accent)]" />
          </div>
          <div className="min-w-0">
            <h2 className="text-base font-display font-semibold text-[var(--jx-text)] truncate">
              Analyzing your script
            </h2>
            <p className="text-xs text-[var(--jx-text-2)] truncate tabular-nums">
              {modelLabel || 'Selected model'} · {formatMmSs(elapsedSec)}
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={onCancel}
          className="min-h-[40px] px-3 rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] text-xs font-semibold text-[var(--jx-text)] inline-flex items-center gap-1.5 shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
        >
          <X className="w-3.5 h-3.5" />
          Cancel
        </button>
      </div>

      {/* 4 ticking stages */}
      <ol className="space-y-2.5">
        {STAGES.map((label, idx) => {
          const done = idx < activeStage;
          const active = idx === activeStage;
          return (
            <li key={label} className="flex items-center gap-2.5 text-sm">
              {done ? (
                <CheckCircle2 className="w-4 h-4 text-emerald-500 shrink-0" />
              ) : active ? (
                <span className="w-4 h-4 flex items-center justify-center shrink-0">
                  <span className="w-2.5 h-2.5 rounded-full bg-[var(--jx-accent)] animate-pulse" />
                </span>
              ) : (
                <span className="w-4 h-4 flex items-center justify-center shrink-0">
                  <span className="w-2 h-2 rounded-full bg-[var(--jx-border)]" />
                </span>
              )}
              <span
                className={
                  done
                    ? 'text-[var(--jx-text-2)]'
                    : active
                      ? 'font-medium text-[var(--jx-text)]'
                      : 'text-[var(--jx-text-3)]'
                }
              >
                {label}
              </span>
            </li>
          );
        })}
      </ol>

      {showBigModelHint && (
        <p className="rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] px-3.5 py-2.5 text-xs text-[var(--jx-text-2)] leading-[1.5]">
          Larger or thinking models can take a minute or two. You can keep waiting or cancel to pick a faster model.
        </p>
      )}

      {/* Calm skeleton portrait cards */}
      <div className="grid grid-cols-3 gap-2.5 pt-1" aria-hidden="true">
        {[0, 1, 2].map((i) => (
          <div
            key={i}
            className="rounded-2xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] p-3 space-y-2.5 overflow-hidden relative"
          >
            <div className="w-12 h-12 rounded-xl bg-[var(--jx-border)]/70 mx-auto" />
            <div className="h-2.5 w-3/4 rounded bg-[var(--jx-border)]/70 mx-auto" />
            <div className="h-2 w-1/2 rounded bg-[var(--jx-border)]/50 mx-auto" />
          </div>
        ))}
      </div>
    </div>
  );
}
