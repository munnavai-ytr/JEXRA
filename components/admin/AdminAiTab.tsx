'use client';

import { useEffect, useRef, useState } from 'react';
import { Loader2, RefreshCw, Sparkles, X } from 'lucide-react';
import { useAiOverview } from '@/lib/admin/useAiOverview';
import { fmtCompact, fmtMs, fmtPct, successRate } from '@/lib/admin/format';
import { AdminSeriesChart } from './AdminAiCharts';
import { AdminLivePill } from './AdminLivePill';
import { AdminSetupCard } from './AdminSetupCard';
import type { LogJumpPreset } from './AdminOverviewTab';
import {
  ErrorsSection,
  ExportsSection,
  FunnelSection,
  KeyEventsSection,
  ModelsSection,
  ProvidersSection,
} from './AdminAiBreakdowns';

const RANGE_OPTIONS = [
  { label: '1h', hours: 1 },
  { label: '24h', hours: 24 },
  { label: '7d', hours: 168 },
  { label: '30d', hours: 720 },
] as const;

interface AdminAiTabProps {
  active: boolean;
  refreshSignal: number;
  onJumpToLogs: (preset: Omit<LogJumpPreset, 'nonce'>) => void;
}

export function AdminAiTab({ active, refreshSignal, onJumpToLogs }: AdminAiTabProps) {
  const [hours, setHours] = useState<number>(24);
  const [selectedProvider, setSelectedProvider] = useState<string | null>(null);
  const lastSignalRef = useRef(refreshSignal);

  const ai = useAiOverview(hours, active, true);
  const { refresh: refreshAi } = ai;

  useEffect(() => {
    if (refreshSignal === lastSignalRef.current) return;
    lastSignalRef.current = refreshSignal;
    if (active) refreshAi();
  }, [refreshSignal, active, refreshAi]);

  const data = ai.data;
  const activeTotals = data?.totals;
  const okPct = activeTotals ? successRate(activeTotals.ok, activeTotals.requests) : 0;

  return (
    <div className="space-y-4">
      {/* Toolbar: range chips + live pill + refresh */}
      <div className="flex flex-wrap items-center justify-between gap-2.5">
        <div
          role="group"
          aria-label="Time range"
          className="inline-flex items-center gap-1 p-1 rounded-xl bg-[var(--jx-surface)] border border-[var(--jx-border)]"
        >
          {RANGE_OPTIONS.map((opt) => {
            const selected = hours === opt.hours;
            return (
              <button
                key={opt.hours}
                type="button"
                aria-pressed={selected}
                onClick={() => {
                  setHours(opt.hours);
                  setSelectedProvider(null);
                }}
                className={`min-h-[36px] px-3 rounded-lg text-xs font-semibold tabular-nums transition-colors motion-reduce:transition-none ${
                  selected
                    ? 'bg-[var(--jx-surface-2)] text-[var(--jx-accent)] border border-[var(--jx-accent)]/40'
                    : 'text-[var(--jx-text-2)] hover:text-[var(--jx-text)] border border-transparent'
                }`}
              >
                {opt.label}
              </button>
            );
          })}
        </div>

        <div className="flex items-center gap-2">
          <AdminLivePill
            isLive={ai.isLive}
            isPaused={ai.isPaused}
            lastUpdated={ai.lastUpdated}
          />
          <button
            type="button"
            onClick={ai.refresh}
            aria-label="Refresh AI analytics"
            className="min-h-[40px] px-3 rounded-xl bg-[var(--jx-surface)] border border-[var(--jx-border)] text-xs font-medium text-[var(--jx-text)] hover:border-[var(--jx-accent)]/50 inline-flex items-center gap-1.5"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${ai.refreshing ? 'animate-spin' : ''}`} />
            <span>Refresh</span>
          </button>
        </div>
      </div>

      {/* Active provider filter chip */}
      {selectedProvider && (
        <div className="flex items-center gap-2 text-xs">
          <span className="text-[var(--jx-text-3)]">Filtering by provider:</span>
          <button
            type="button"
            onClick={() => setSelectedProvider(null)}
            className="min-h-[32px] px-2.5 rounded-lg bg-[var(--jx-accent)]/15 border border-[var(--jx-accent)]/35 text-[var(--jx-accent)] font-mono font-semibold inline-flex items-center gap-1.5"
          >
            <span>{selectedProvider}</span>
            <X className="w-3 h-3" />
          </button>
        </div>
      )}

      {/* Setup-needed / error state */}
      {ai.errorReason && !data && (
        <AdminSetupCard reason={ai.errorReason} onRetry={ai.refresh} />
      )}
      {ai.errorReason && data && (
        <AdminSetupCard compact reason={ai.errorReason} onRetry={ai.refresh} />
      )}

      {/* Initial loading */}
      {ai.loading && !data && !ai.errorReason && (
        <div className="rounded-[18px] bg-[var(--jx-surface)] border border-[var(--jx-border)] p-10 flex items-center justify-center gap-2 text-xs text-[var(--jx-text-2)]">
          <Loader2 className="w-4 h-4 animate-spin text-[var(--jx-accent)]" />
          <span>Loading AI &amp; Story metrics...</span>
        </div>
      )}

      {/* Empty state */}
      {data &&
        !ai.loading &&
        data.totals.requests === 0 &&
        data.exports.ok === 0 &&
        data.exports.failed === 0 &&
        data.key_events.length === 0 &&
        Object.keys(data.funnel).length === 0 && (
          <div className="rounded-[18px] bg-[var(--jx-surface)] border border-[var(--jx-border)] p-8 text-center space-y-2">
            <div className="w-10 h-10 rounded-2xl bg-[var(--jx-surface-2)] text-[var(--jx-text-3)] flex items-center justify-center mx-auto">
              <Sparkles className="w-5 h-5" />
            </div>
            <p className="text-xs text-[var(--jx-text-2)] max-w-md mx-auto leading-relaxed">
              No usage data yet. Data appears after users generate stories (Share anonymous usage must be on in their Settings).
            </p>
          </div>
        )}

      {data && (
        <div className="space-y-4">
          {/* 1. Totals strip */}
          <section
            aria-label="AI totals"
            className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5"
          >
            <TotalTile label="Requests" value={fmtCompact(data.totals.requests)} />
            <TotalTile
              label="Success"
              value={data.totals.requests > 0 ? fmtPct(okPct, 1) : '—'}
              tone={
                data.totals.requests === 0
                  ? undefined
                  : okPct >= 95
                    ? 'text-emerald-600 dark:text-emerald-400'
                    : okPct >= 85
                      ? 'text-amber-600 dark:text-amber-400'
                      : 'text-rose-500 dark:text-rose-400'
              }
            />
            <TotalTile
              label="p50 / p95"
              value={
                data.totals.requests > 0
                  ? `${fmtMs(data.totals.p50_ms)} / ${fmtMs(data.totals.p95_ms)}`
                  : '—'
              }
            />
            <TotalTile label="Tokens in" value={fmtCompact(data.totals.tokens_in)} />
            <TotalTile label="Tokens out" value={fmtCompact(data.totals.tokens_out)} />
            <TotalTile label="Active users" value={String(data.totals.active_users)} />
          </section>

          {/* 2. Requests over time */}
          <AdminSeriesChart
            series={data.series}
            bucketSeconds={data.bucket_seconds}
            title={`Requests over time (${RANGE_OPTIONS.find((r) => r.hours === hours)?.label ?? `${hours}h`})`}
          />

          {/* 3. Providers */}
          <ProvidersSection
            providers={data.by_provider}
            selectedProvider={selectedProvider}
            onSelectProvider={setSelectedProvider}
            onJumpToLogs={onJumpToLogs}
          />

          {/* 4. Models (top 15) */}
          <ModelsSection models={data.by_model} selectedProvider={selectedProvider} />

          {/* 5. Errors */}
          <ErrorsSection
            errors={data.by_error}
            selectedProvider={selectedProvider}
            onJumpToLogs={onJumpToLogs}
          />

          {/* 6. Exports */}
          <ExportsSection exportsSummary={data.exports} />

          {/* 7. Creation funnel */}
          <FunnelSection funnel={data.funnel} />

          {/* 8. Key events */}
          <KeyEventsSection keyEvents={data.key_events} selectedProvider={selectedProvider} />
        </div>
      )}
    </div>
  );
}

function TotalTile({
  label,
  value,
  tone,
}: {
  label: string;
  value: string;
  tone?: string;
}) {
  return (
    <div className="rounded-[18px] bg-[var(--jx-surface)] border border-[var(--jx-border)] p-3.5 space-y-1 min-w-0">
      <p className="text-[10px] uppercase tracking-wider text-[var(--jx-text-3)] truncate">{label}</p>
      <p className={`text-base sm:text-lg font-display font-bold tabular-nums truncate ${tone ?? 'text-[var(--jx-text)]'}`}>
        {value}
      </p>
    </div>
  );
}
