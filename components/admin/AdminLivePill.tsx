'use client';

import { useEffect, useState } from 'react';
import { timeAgo } from '@/lib/admin/format';

export function AdminLivePill({
  isLive,
  isPaused,
  lastUpdated,
}: {
  isLive: boolean;
  isPaused: boolean;
  lastUpdated: number | null;
}) {
  const [tickNow, setTickNow] = useState<number>(() => Date.now());

  useEffect(() => {
    if (!lastUpdated || isPaused) return;
    const t = setInterval(() => {
      if (!document.hidden) setTickNow(Date.now());
    }, 5_000);
    return () => clearInterval(t);
  }, [lastUpdated, isPaused]);

  const activeDot = isLive && !isPaused;

  return (
    <div className="inline-flex items-center gap-2 text-[11px]">
      <span
        className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border font-medium ${
          activeDot
            ? 'bg-emerald-500/10 border-emerald-500/25 text-emerald-600 dark:text-emerald-400'
            : 'bg-[var(--jx-surface-2)] border-[var(--jx-border)] text-[var(--jx-text-3)]'
        }`}
      >
        <span
          className={`w-2 h-2 rounded-full ${
            activeDot
              ? 'bg-emerald-500 animate-pulse motion-reduce:animate-none'
              : 'bg-[var(--jx-text-3)]'
          }`}
        />
        <span>{activeDot ? 'Live' : 'Paused'}</span>
      </span>
      {lastUpdated && (
        <span className="text-[var(--jx-text-3)] tabular-nums hidden sm:inline">
          Updated {timeAgo(lastUpdated, tickNow)}
        </span>
      )}
    </div>
  );
}
