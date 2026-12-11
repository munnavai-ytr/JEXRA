'use client';

import { useMemo } from 'react';
import { ArrowRight, Cpu } from 'lucide-react';
import { type AdminErrorLogRow } from '@/lib/admin/adminUtils';
import { AdminLogFeed } from './AdminLogFeed';

interface AdminModelHealthPanelProps {
  recentLogs: AdminErrorLogRow[];
  refreshSignal: number;
  onRealtimeInsert: (row: AdminErrorLogRow) => void;
}

export function AdminModelHealthPanel({
  recentLogs,
  refreshSignal,
  onRealtimeInsert,
}: AdminModelHealthPanelProps) {
  const switchSummary = useMemo(() => {
    const modelHealthRows = recentLogs.filter((r) => r.source === 'model_health');
    const counts = new Map<
      string,
      { from: string; to: string; count: number; lastReason: string }
    >();

    for (const row of modelHealthRows) {
      const detail = (row.detail ?? {}) as Record<string, unknown>;
      const from = String(detail.fromModel || 'unknown');
      const to = String(detail.toModel || 'unknown');
      const reason = String(detail.reason || row.message || '');
      const key = `${from}->${to}`;
      const existing = counts.get(key);
      if (existing) {
        existing.count += 1;
      } else {
        counts.set(key, { from, to, count: 1, lastReason: reason });
      }
    }

    return {
      totalCount: modelHealthRows.length,
      transitions: Array.from(counts.values()).sort((a, b) => b.count - a.count),
    };
  }, [recentLogs]);

  return (
    <div className="space-y-4">
      <div className="rounded-[18px] bg-[var(--jx-surface)] border border-[var(--jx-border)] p-4 space-y-3">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Cpu className="w-4 h-4 text-[var(--jx-accent)]" />
            <h2 className="text-sm font-semibold text-[var(--jx-text)]">
              Model Switch Frequency (Last 7 Days)
            </h2>
          </div>
          <span className="font-mono text-xs font-semibold text-[var(--jx-text-2)] tabular-nums">
            {switchSummary.totalCount} events
          </span>
        </div>

        {switchSummary.transitions.length === 0 ? (
          <p className="text-xs text-[var(--jx-text-3)]">
            No model switches or cooldown fallbacks recorded in the current window.
          </p>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            {switchSummary.transitions.slice(0, 6).map((tr) => (
              <div
                key={`${tr.from}->${tr.to}`}
                className="rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] p-3 space-y-1"
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5 font-mono text-xs text-[var(--jx-text)] min-w-0">
                    <span className="truncate">{tr.from}</span>
                    <ArrowRight className="w-3 h-3 text-[var(--jx-accent)] shrink-0" />
                    <span className="truncate">{tr.to}</span>
                  </div>
                  <span className="px-2 py-0.5 rounded-md bg-[var(--jx-surface)] border border-[var(--jx-border)] font-mono text-[11px] font-semibold text-[var(--jx-accent)] tabular-nums shrink-0">
                    {tr.count}x
                  </span>
                </div>
                {tr.lastReason && (
                  <p className="text-[11px] text-[var(--jx-text-3)] truncate">
                    {tr.lastReason}
                  </p>
                )}
              </div>
            ))}
          </div>
        )}
      </div>

      <AdminLogFeed
        fixedSource="model_health"
        refreshSignal={refreshSignal}
        onRealtimeInsert={onRealtimeInsert}
      />
    </div>
  );
}
