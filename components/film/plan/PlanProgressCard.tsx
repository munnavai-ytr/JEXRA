'use client';

import React, { useEffect, useState } from 'react';
import { Check, Loader2, Sparkles, X } from 'lucide-react';
import type { ChatProgress } from '@/lib/ai/types';
import { formatMmSs, type FilmScene, type ScenePlan } from '@/lib/film/types';

export interface PlanProgressCardProps {
  scenes: ScenePlan[];
  metaById: Map<string, FilmScene>;
  activeSceneIds: string[];
  modelLabel: string;
  progress: ChatProgress | null;
  onCancel: () => void;
}

export function PlanProgressCard({
  scenes,
  metaById,
  activeSceneIds,
  modelLabel,
  progress,
  onCancel,
}: PlanProgressCardProps) {
  const [elapsedSec, setElapsedSec] = useState(0);

  // 1 Hz elapsed timer paused cleanly while tab is hidden
  useEffect(() => {
    const id = setInterval(() => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
      setElapsedSec((prev) => prev + 1);
    }, 1000);
    return () => clearInterval(id);
  }, []);

  const activeSet = new Set(activeSceneIds);
  const doneCount = scenes.filter((s) => s.status === 'ready' || s.status === 'basic').length;

  return (
    <div
      className="rounded-[20px] bg-[var(--jx-surface)] border border-[var(--jx-border)] p-5 space-y-4"
      role="status"
    >
      <div className="flex items-start justify-between gap-3">
        <div className="flex items-start gap-3 min-w-0">
          <div className="w-10 h-10 rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] flex items-center justify-center shrink-0">
            <Sparkles className="w-5 h-5 text-[var(--jx-accent)] animate-pulse" />
          </div>
          <div className="min-w-0 space-y-0.5">
            <h2 className="text-base font-display font-semibold text-[var(--jx-text)] leading-tight">
              Planning your video
            </h2>
            <p className="text-xs text-[var(--jx-text-2)] tabular-nums">
              {doneCount} of {scenes.length} scenes · {formatMmSs(elapsedSec)} · {modelLabel}
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={onCancel}
          className="min-h-[44px] px-3 rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] text-xs font-semibold text-[var(--jx-text)] inline-flex items-center gap-1.5 shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
        >
          <X className="w-3.5 h-3.5" />
          Cancel
        </button>
      </div>

      <ol className="space-y-2" aria-live="polite">
        {scenes.map((sc, idx) => {
          const meta = metaById.get(sc.sceneId);
          const isDone = sc.status === 'ready' || sc.status === 'basic';
          const isActive = !isDone && activeSet.has(sc.sceneId);
          const statusLabel = isDone
            ? sc.directedBy === 'basic'
              ? 'basic plan'
              : 'done'
            : isActive
              ? 'planning…'
              : 'waiting';

          return (
            <li
              key={sc.sceneId}
              className="flex items-center justify-between gap-2 rounded-xl bg-[var(--jx-surface-2)]/70 border border-[var(--jx-border)] px-3 py-2.5"
            >
              <div className="flex items-center gap-2.5 min-w-0">
                <span className="w-5 h-5 flex items-center justify-center shrink-0">
                  {isDone ? (
                    <Check className="w-4 h-4 text-emerald-500" />
                  ) : isActive ? (
                    <Loader2 className="w-4 h-4 text-[var(--jx-accent)] animate-spin" />
                  ) : (
                    <span className="w-2 h-2 rounded-full bg-[var(--jx-border)]" />
                  )}
                </span>
                <span className="text-xs font-semibold text-[var(--jx-text)] truncate leading-[1.65]">
                  Scene {idx + 1}
                  {meta?.title ? ` · ${meta.title}` : ''}
                </span>
              </div>
              <span
                className={`text-xs font-medium shrink-0 ${
                  isDone
                    ? 'text-emerald-600 dark:text-emerald-400'
                    : isActive
                      ? 'text-[var(--jx-accent)]'
                      : 'text-[var(--jx-text-2)]'
                }`}
              >
                {statusLabel}
              </span>
            </li>
          );
        })}
      </ol>

      {elapsedSec >= 8 && (
        <p className="text-xs text-[var(--jx-text-2)] leading-[1.5]">
          {progress?.phase === 'streaming'
            ? 'Directing camera angles and movement. Larger models can take a minute.'
            : 'Thinking models take a bit longer before the first reply. You can cancel anytime and keep finished scenes.'}
        </p>
      )}
    </div>
  );
}
