'use client';

import { useMemo, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  Clock,
  Cpu,
  Film,
  Sparkles,
  Users,
  X,
} from 'lucide-react';
import type { AdminUserOverview, ErrorTrendSummary } from '@/lib/admin/adminUtils';
import {
  type AdminErrorClass,
  type AiOverview,
  errorSpike,
  topFailingProvider,
} from '@/lib/admin/aiStats';
import { fmtCompact, fmtMs, fmtPct, successRate } from '@/lib/admin/format';
import { AdminSeriesChart } from './AdminAiCharts';
import { AdminSetupCard } from './AdminSetupCard';

const DISMISS_SPIKE_KEY = 'jexra.admin.dismissSpike.v1';

export interface LogJumpPreset {
  nonce: number;
  provider?: string;
  code?: string;
  userId?: string;
  source?: string;
}

interface AdminOverviewTabProps {
  users: AdminUserOverview[];
  trend: ErrorTrendSummary;
  baseLoading: boolean;
  aiOverview: AiOverview | null;
  aiLoading: boolean;
  aiErrorReason: AdminErrorClass | null;
  onRetryAi: () => void;
  onJumpToLogs: (preset: Omit<LogJumpPreset, 'nonce'>) => void;
}

function rateTone(pct: number): string {
  if (pct >= 95) return 'text-emerald-600 dark:text-emerald-400 bg-emerald-500/10 border-emerald-500/25';
  if (pct >= 85) return 'text-amber-600 dark:text-amber-400 bg-amber-500/10 border-amber-500/25';
  return 'text-rose-500 dark:text-rose-400 bg-rose-500/10 border-rose-500/25';
}

export function AdminOverviewTab({
  users,
  trend,
  baseLoading,
  aiOverview,
  aiLoading,
  aiErrorReason,
  onRetryAi,
  onJumpToLogs,
}: AdminOverviewTabProps) {
  const [spikeDismissed, setSpikeDismissed] = useState<boolean>(() => {
    if (typeof window === 'undefined') return false;
    try {
      return window.sessionStorage.getItem(DISMISS_SPIKE_KEY) === '1';
    } catch {
      return false;
    }
  });

  const anonymousCount = useMemo(() => users.filter((u) => u.isAnonymous).length, [users]);
  const registeredCount = users.length - anonymousCount;

  const spike = useMemo(
    () => (aiOverview ? errorSpike(aiOverview.series, 3) : null),
    [aiOverview]
  );
  const worstProvider = useMemo(
    () => (aiOverview ? topFailingProvider(aiOverview.by_provider, 5) : null),
    [aiOverview]
  );

  const topProblems = useMemo(
    () => (aiOverview ? aiOverview.by_error.slice(0, 5) : []),
    [aiOverview]
  );

  const dismissSpike = () => {
    setSpikeDismissed(true);
    try {
      window.sessionStorage.setItem(DISMISS_SPIKE_KEY, '1');
    } catch {
      // ignore
    }
  };

  const errDeltaText =
    trend.delta24h === 0
      ? 'No change vs prev 24h'
      : trend.delta24h > 0
        ? `+${trend.delta24h} vs prev 24h`
        : `${trend.delta24h} vs prev 24h`;

  const errDeltaTone =
    trend.delta24h > 0
      ? 'text-rose-500 dark:text-rose-400'
      : trend.delta24h < 0
        ? 'text-emerald-600 dark:text-emerald-400'
        : 'text-[var(--jx-text-3)]';

  const llmOkPct = aiOverview
    ? successRate(aiOverview.totals.ok, aiOverview.totals.requests)
    : 0;

  return (
    <div className="space-y-4">
      {/* Spike Alert Banner */}
      {!spikeDismissed && spike?.spike && (
        <div
          role="alert"
          className="rounded-[18px] bg-rose-500/10 border border-rose-500/35 p-3.5 flex items-start gap-3 text-xs"
        >
          <AlertTriangle className="w-4 h-4 text-rose-500 shrink-0 mt-0.5" />
          <div className="min-w-0 flex-1 space-y-0.5 leading-[1.45]">
            <p className="font-semibold text-rose-500 dark:text-rose-400">
              LLM error rate is {fmtPct(spike.recentRate, 0)} in recent buckets
              {worstProvider ? ` (mostly on ${worstProvider.provider})` : ''}
            </p>
            <p className="text-[var(--jx-text-2)] tabular-nums">
              {spike.recentErrors} of {spike.recentRequests} recent requests failed (baseline{' '}
              {fmtPct(spike.baselineRate, 1)}).
            </p>
          </div>
          <button
            type="button"
            onClick={dismissSpike}
            aria-label="Dismiss error spike alert"
            className="min-h-[36px] min-w-[36px] rounded-lg flex items-center justify-center text-[var(--jx-text-3)] hover:bg-rose-500/15 shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Setup-needed Banner when usage RPC missing */}
      {aiErrorReason && (
        <AdminSetupCard compact reason={aiErrorReason} onRetry={onRetryAi} />
      )}

      {/* 8 KPI Tiles */}
      <section
        aria-label="Overview metrics"
        className="grid grid-cols-2 lg:grid-cols-4 gap-3"
      >
        <KpiTile
          label="Total Users"
          icon={<Users className="w-4 h-4 text-[var(--jx-accent)]" />}
          value={baseLoading ? null : String(users.length)}
          sub={
            baseLoading
              ? 'Loading...'
              : `${registeredCount} registered · ${anonymousCount} guest`
          }
        />

        <KpiTile
          label="Active Users (24h)"
          icon={<Activity className="w-4 h-4 text-sky-400" />}
          value={aiLoading && !aiOverview ? null : aiOverview ? String(aiOverview.totals.active_users) : '—'}
          sub={aiErrorReason ? 'Usage SQL needed' : 'Shared anonymous usage'}
        />

        <KpiTile
          label="LLM Requests (24h)"
          icon={<Sparkles className="w-4 h-4 text-[var(--jx-accent)]" />}
          value={aiLoading && !aiOverview ? null : aiOverview ? fmtCompact(aiOverview.totals.requests) : '—'}
          badge={
            aiOverview && aiOverview.totals.requests > 0 ? (
              <span
                className={`px-1.5 py-0.5 rounded-md border text-[10px] font-semibold tabular-nums ${rateTone(
                  llmOkPct
                )}`}
              >
                {fmtPct(llmOkPct, 0)} ok
              </span>
            ) : null
          }
          sub={
            aiOverview
              ? `${aiOverview.totals.errors} errors`
              : aiErrorReason
                ? 'Unavailable'
                : 'No data yet'
          }
        />

        <KpiTile
          label="Latency p50 / p95"
          icon={<Clock className="w-4 h-4 text-amber-500" />}
          value={
            aiLoading && !aiOverview
              ? null
              : aiOverview && aiOverview.totals.requests > 0
                ? `${fmtMs(aiOverview.totals.p50_ms)} / ${fmtMs(aiOverview.totals.p95_ms)}`
                : '—'
          }
          sub="Last 24h LLM calls"
        />

        <KpiTile
          label="Exports (24h)"
          icon={<Film className="w-4 h-4 text-indigo-400" />}
          value={
            aiLoading && !aiOverview
              ? null
              : aiOverview
                ? `${aiOverview.exports.ok} / ${aiOverview.exports.failed}`
                : '—'
          }
          sub={
            aiOverview && aiOverview.exports.avg_ms_per_frame > 0
              ? `ok / failed · ${Math.round(aiOverview.exports.avg_ms_per_frame)} ms/frame`
              : 'ok / failed'
          }
        />

        <KpiTile
          label="Errors (24h)"
          icon={<AlertTriangle className="w-4 h-4 text-rose-500" />}
          value={baseLoading ? null : String(trend.errorsLast24h)}
          sub={baseLoading ? 'Calculating...' : errDeltaText}
          subClassName={baseLoading ? undefined : errDeltaTone}
        />

        <KpiTile
          label="Tokens (24h)"
          icon={<Cpu className="w-4 h-4 text-sky-400" />}
          value={
            aiLoading && !aiOverview
              ? null
              : aiOverview
                ? `${fmtCompact(aiOverview.totals.tokens_in)} / ${fmtCompact(aiOverview.totals.tokens_out)}`
                : '—'
          }
          sub="Input / output tokens"
        />

        <KpiTile
          label="Top Failing Provider"
          icon={
            worstProvider ? (
              <AlertTriangle className="w-4 h-4 text-rose-500" />
            ) : (
              <CheckCircle2 className="w-4 h-4 text-emerald-500" />
            )
          }
          value={
            aiLoading && !aiOverview
              ? null
              : worstProvider
                ? worstProvider.provider
                : aiOverview
                  ? 'All healthy'
                  : '—'
          }
          sub={
            worstProvider
              ? `${fmtPct(worstProvider.errorRate, 0)} err (${worstProvider.errors}/${worstProvider.requests})`
              : 'Min 5 requests'
          }
          subClassName={worstProvider ? 'text-rose-500 dark:text-rose-400' : undefined}
        />
      </section>

      {/* Mini chart + Top Problems */}
      {aiOverview && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-3.5">
          <AdminSeriesChart
            series={aiOverview.series}
            bucketSeconds={aiOverview.bucket_seconds}
            title="Requests vs errors (24h)"
            compact
          />

          <section className="rounded-[18px] bg-[var(--jx-surface)] border border-[var(--jx-border)] p-4 space-y-2.5">
            <h3 className="text-xs font-semibold text-[var(--jx-text)]">Top problems (24h)</h3>
            {topProblems.length === 0 ? (
              <p className="text-xs text-[var(--jx-text-3)] py-4 text-center">
                No LLM errors reported in the last 24 hours.
              </p>
            ) : (
              <div className="divide-y divide-[var(--jx-border)]">
                {topProblems.map((err, idx) => (
                  <button
                    key={`${err.provider}-${err.error_kind}-${idx}`}
                    type="button"
                    onClick={() =>
                      onJumpToLogs({
                        provider: err.provider !== 'unknown' ? err.provider : undefined,
                        code: err.error_kind !== 'unknown' ? err.error_kind : undefined,
                      })
                    }
                    className="w-full min-h-[44px] py-2 flex items-center justify-between gap-2 text-left hover:bg-[var(--jx-surface-2)]/60 rounded-lg px-1.5 transition-colors"
                  >
                    <div className="min-w-0 flex items-center gap-2">
                      <span className="px-2 py-0.5 rounded-md bg-rose-500/15 border border-rose-500/25 text-[10px] font-mono font-semibold text-rose-500 shrink-0">
                        {err.error_kind}
                      </span>
                      <span className="text-xs font-medium text-[var(--jx-text)] truncate">
                        {err.provider}
                      </span>
                    </div>
                    <span className="text-xs font-mono font-semibold text-[var(--jx-text-2)] tabular-nums shrink-0">
                      {err.count} →
                    </span>
                  </button>
                ))}
              </div>
            )}
          </section>
        </div>
      )}
    </div>
  );
}

function KpiTile({
  label,
  icon,
  value,
  badge,
  sub,
  subClassName,
}: {
  label: string;
  icon: React.ReactNode;
  value: string | null;
  badge?: React.ReactNode;
  sub: string;
  subClassName?: string;
}) {
  return (
    <div className="rounded-[18px] bg-[var(--jx-surface)] border border-[var(--jx-border)] p-4 space-y-2 min-w-0">
      <div className="flex items-center justify-between gap-2 text-xs text-[var(--jx-text-2)]">
        <span className="truncate">{label}</span>
        <span className="shrink-0">{icon}</span>
      </div>
      {value === null ? (
        <div className="h-7 w-20 rounded-lg bg-[var(--jx-surface-2)] animate-pulse motion-reduce:animate-none" />
      ) : (
        <div className="flex flex-wrap items-center gap-2 min-w-0">
          <p className="text-xl sm:text-2xl font-display font-bold text-[var(--jx-text)] tabular-nums truncate">
            {value}
          </p>
          {badge}
        </div>
      )}
      <p className={`text-[11px] tabular-nums truncate ${subClassName ?? 'text-[var(--jx-text-3)]'}`}>
        {sub}
      </p>
    </div>
  );
}
