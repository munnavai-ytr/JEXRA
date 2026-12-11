'use client';

import { Activity, AlertTriangle, Cpu, Users } from 'lucide-react';
import {
  type AdminUserOverview,
  type ErrorTrendSummary,
} from '@/lib/admin/adminUtils';

interface AdminOverviewStripProps {
  users: AdminUserOverview[];
  trend: ErrorTrendSummary;
  loading: boolean;
}

export function AdminOverviewStrip({
  users,
  trend,
  loading,
}: AdminOverviewStripProps) {
  const totalUsers = users.length;
  const anonymousCount = users.filter((u) => u.isAnonymous).length;
  const registeredCount = totalUsers - anonymousCount;

  const deltaText =
    trend.delta24h === 0
      ? 'No change vs prev 24h'
      : trend.delta24h > 0
        ? `+${trend.delta24h} vs prev 24h`
        : `${trend.delta24h} vs prev 24h`;

  const deltaTone =
    trend.delta24h > 0
      ? 'text-rose-500 dark:text-rose-400'
      : trend.delta24h < 0
        ? 'text-emerald-600 dark:text-emerald-400'
        : 'text-[var(--jx-text-3)]';

  return (
    <section
      aria-label="System overview"
      className="grid grid-cols-2 lg:grid-cols-4 gap-3"
    >
      <div className="rounded-[18px] bg-[var(--jx-surface)] border border-[var(--jx-border)] p-4 space-y-2">
        <div className="flex items-center justify-between gap-2 text-xs text-[var(--jx-text-2)]">
          <span>Total Users</span>
          <Users className="w-4 h-4 text-[var(--jx-accent)] shrink-0" />
        </div>
        <p className="text-2xl font-display font-bold text-[var(--jx-text)] tabular-nums">
          {loading ? '—' : totalUsers}
        </p>
        <p className="text-[11px] text-[var(--jx-text-3)] tabular-nums">
          All Supabase auth accounts
        </p>
      </div>

      <div className="rounded-[18px] bg-[var(--jx-surface)] border border-[var(--jx-border)] p-4 space-y-2">
        <div className="flex items-center justify-between gap-2 text-xs text-[var(--jx-text-2)]">
          <span>Account Split</span>
          <Activity className="w-4 h-4 text-[#60A5FA] shrink-0" />
        </div>
        <p className="text-2xl font-display font-bold text-[var(--jx-text)] tabular-nums">
          {loading ? '—' : anonymousCount}
          <span className="text-sm font-normal text-[var(--jx-text-3)]">
            {' '}
            / {loading ? '—' : registeredCount}
          </span>
        </p>
        <p className="text-[11px] text-[var(--jx-text-3)] tabular-nums">
          Guest vs registered
        </p>
      </div>

      <div className="rounded-[18px] bg-[var(--jx-surface)] border border-[var(--jx-border)] p-4 space-y-2">
        <div className="flex items-center justify-between gap-2 text-xs text-[var(--jx-text-2)]">
          <span>Errors (24h)</span>
          <AlertTriangle className="w-4 h-4 text-rose-500 shrink-0" />
        </div>
        <p className="text-2xl font-display font-bold text-[var(--jx-text)] tabular-nums">
          {loading ? '—' : trend.errorsLast24h}
        </p>
        <p className={`text-[11px] font-medium tabular-nums ${deltaTone}`}>
          {loading ? 'Calculating...' : deltaText}
        </p>
      </div>

      <div className="rounded-[18px] bg-[var(--jx-surface)] border border-[var(--jx-border)] p-4 space-y-2">
        <div className="flex items-center justify-between gap-2 text-xs text-[var(--jx-text-2)]">
          <span>Model Switches (24h)</span>
          <Cpu className="w-4 h-4 text-amber-500 shrink-0" />
        </div>
        <p className="text-2xl font-display font-bold text-[var(--jx-text)] tabular-nums">
          {loading ? '—' : trend.switchesLast24h}
        </p>
        <p className="text-[11px] text-[var(--jx-text-3)] tabular-nums">
          Backup fallbacks logged
        </p>
      </div>
    </section>
  );
}
