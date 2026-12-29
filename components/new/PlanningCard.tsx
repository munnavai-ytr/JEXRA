'use client';

import { useEffect, useState } from 'react';
import { Loader2, X } from 'lucide-react';
import type { PlanStage } from '@/lib/engine/plan';

interface PlanningCardProps {
  stage: PlanStage;
  retryNotice: string | null;
  label?: string;
  onCancel: () => void;
}

const STAGE_TEXT: Record<PlanStage, string> = {
  thinking: 'Thinking through the story and beats…',
  checking: 'Checking timing, rules, and format…',
  repairing: 'Repairing formatting issues…',
  done: 'Plan ready',
};

export function PlanningCard({
  stage,
  retryNotice,
  label = 'Planning your video',
  onCancel,
}: PlanningCardProps) {
  const [elapsedSec, setElapsedSec] = useState(0);

  useEffect(() => {
    const start = Date.now();
    const id = setInterval(() => {
      setElapsedSec(Math.floor((Date.now() - start) / 1000));
    }, 500);
    return () => clearInterval(id);
  }, []);

  return (
    <div
      role="status"
      aria-live="polite"
      className="jx-enter rounded-[20px] bg-[var(--jx-surface)] border border-[var(--jx-border)] p-5 space-y-4"
    >
      <div className="flex items-start justify-between gap-3">
        <div className="flex items-start gap-3 min-w-0">
          <Loader2 className="w-5 h-5 text-[var(--jx-accent)] animate-spin shrink-0 mt-0.5" />
          <div className="min-w-0 space-y-1">
            <p className="text-sm font-display font-bold text-[var(--jx-text)]">{label}</p>
            <p className="text-xs text-[var(--jx-text-2)]">{STAGE_TEXT[stage]}</p>
            {retryNotice && (
              <p className="text-xs text-[var(--jx-accent)] font-medium">{retryNotice}</p>
            )}
          </div>
        </div>
        <span className="text-xs font-mono tabular-nums text-[var(--jx-text-3)] shrink-0">
          {elapsedSec}s
        </span>
      </div>

      <div className="h-1.5 rounded-full bg-[var(--jx-surface-2)] overflow-hidden">
        <div
          className="h-full w-full origin-left rounded-full bg-[var(--jx-accent)] transition-transform duration-200 ease-linear"
          style={{
            transform: `scaleX(${
              stage === 'thinking'
                ? 0.35
                : stage === 'checking'
                  ? 0.7
                  : stage === 'repairing'
                    ? 0.85
                    : 1
            })`,
          }}
        />
      </div>

      <button
        type="button"
        onClick={onCancel}
        className="w-full min-h-[44px] px-4 rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] text-xs font-semibold text-[var(--jx-text)] inline-flex items-center justify-center gap-1.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
      >
        <X className="w-3.5 h-3.5" />
        <span>Cancel</span>
      </button>
    </div>
  );
}
