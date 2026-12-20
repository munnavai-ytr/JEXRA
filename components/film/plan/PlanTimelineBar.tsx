'use client';

import React, { memo } from 'react';
import { getFilmSet } from '@/lib/film/castLooks';
import type { FilmScene, ScenePlan } from '@/lib/film/types';

export interface PlanTimelineBarProps {
  scenes: ScenePlan[];
  metaById: Map<string, FilmScene>;
  totalSec: number;
  selectedSceneId: string | null;
  onSelect: (sceneId: string) => void;
}

export const PlanTimelineBar = memo(function PlanTimelineBar({
  scenes,
  metaById,
  totalSec,
  selectedSceneId,
  onSelect,
}: PlanTimelineBarProps) {
  if (scenes.length === 0) return null;
  const safeTotal = Math.max(0.1, totalSec);

  return (
    <div
      className="flex items-stretch gap-2 w-full"
      role="tablist"
      aria-label="Scene timeline"
    >
      {scenes.map((sc, idx) => {
        const meta = metaById.get(sc.sceneId);
        const setMeta = getFilmSet(meta?.setId ?? 'town-street');
        const active = selectedSceneId === sc.sceneId;
        const pct = Math.max(8, (sc.seconds / safeTotal) * 100);
        const isPending = sc.status === 'pending';

        return (
          <button
            key={sc.sceneId}
            type="button"
            role="tab"
            aria-selected={active}
            aria-label={`Scene ${idx + 1}, ${sc.seconds.toFixed(1)} seconds, ${setMeta.name}`}
            onClick={() => onSelect(sc.sceneId)}
            style={{
              flexGrow: pct,
              flexBasis: 0,
              borderColor: active ? 'var(--jx-accent)' : undefined,
            }}
            className={`relative min-h-[44px] min-w-[36px] rounded-xl border px-2 flex flex-col items-center justify-center gap-0.5 overflow-hidden transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)] ${
              active
                ? 'bg-[var(--jx-surface)] shadow-sm'
                : 'bg-[var(--jx-surface)]/80 border-[var(--jx-border)] hover:border-[var(--jx-accent)]/50'
            } ${isPending ? 'animate-pulse' : ''}`}
          >
            <span
              aria-hidden="true"
              className="absolute inset-x-0 top-0 h-1.5"
              style={{ backgroundColor: setMeta.accentColor }}
            />
            <span className="text-xs font-display font-bold text-[var(--jx-text)] tabular-nums leading-none mt-1">
              {idx + 1}
            </span>
            <span className="text-[11px] font-medium text-[var(--jx-text-2)] tabular-nums leading-none">
              {sc.seconds.toFixed(1)}s
            </span>
          </button>
        );
      })}
    </div>
  );
});
