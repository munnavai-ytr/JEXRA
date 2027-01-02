'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  Activity,
  ArrowLeft,
  CheckCheck,
  Cpu,
  Loader2,
  LogOut,
  RefreshCw,
  Shield,
  Users,
} from 'lucide-react';
import { BrandMark } from '@/components/BrandMark';
import { fetchUserProfile, getSupabaseClient } from '@/services/supabase';
import { useAppStore } from '@/store/useAppStore';
import {
  type AdminErrorLogRow,
  type AdminUserOverview,
  computeErrorTrendSummary,
  normalizeAdminUserOverviewRow,
} from '@/lib/admin/adminUtils';
import { AdminOverviewStrip } from './AdminOverviewStrip';
import { AdminLogFeed } from './AdminLogFeed';
import { AdminUsersTable } from './AdminUsersTable';
import { AdminModelHealthPanel } from './AdminModelHealthPanel';

type AdminTab = 'feed' | 'users' | 'models';

export function AdminDashboard() {
  const router = useRouter();
  const isAdminSessionActive = useAppStore((s) => s.isAdminSessionActive);
  const setAdminSessionActive = useAppStore((s) => s.setAdminSessionActive);
  const setAuthSession = useAppStore((s) => s.setAuthSession);
  const addToast = useAppStore((s) => s.addToast);

  const [verified, setVerified] = useState(false);
  const [checkingGuard, setCheckingGuard] = useState(true);

  const [activeTab, setActiveTab] = useState<AdminTab>('feed');
  const [users, setUsers] = useState<AdminUserOverview[]>([]);
  const [recentLogs, setRecentLogs] = useState<AdminErrorLogRow[]>([]);
  const [dataLoading, setDataLoading] = useState(true);
  const [refreshSignal, setRefreshSignal] = useState(0);
  const [markingReviewed, setMarkingReviewed] = useState(false);
  const [loggingOut, setLoggingOut] = useState(false);

  // Verify admin access on every mount via server RPC (never trust store flag alone)
  useEffect(() => {
    let active = true;

    const verifyMount = async () => {
      if (!isAdminSessionActive) {
        router.replace('/');
        return;
      }

      const supabase = getSupabaseClient();
      if (!supabase) {
        router.replace('/');
        return;
      }

      try {
        const { data, error } = await supabase.rpc('is_current_user_admin');
        if (!active) return;
        if (error || data !== true) {
          setAdminSessionActive(false);
          router.replace('/');
          return;
        }
        setVerified(true);
      } catch {
        if (active) {
          setAdminSessionActive(false);
          router.replace('/');
        }
      } finally {
        if (active) setCheckingGuard(false);
      }
    };

    void verifyMount();
    return () => {
      active = false;
    };
  }, [isAdminSessionActive, router, setAdminSessionActive]);

  const loadDashboardOverview = useCallback(async () => {
    const supabase = getSupabaseClient();
    if (!supabase) return;

    setDataLoading(true);
    try {
      const sevenDaysAgo = new Date(
        Date.now() - 7 * 24 * 60 * 60 * 1000
      ).toISOString();

      const [usersRes, logsRes] = await Promise.all([
        supabase.rpc('get_admin_users_overview'),
        supabase
          .from('app_error_logs')
          .select('*')
          .gte('created_at', sevenDaysAgo)
          .order('created_at', { ascending: false })
          .limit(500),
      ]);

      if (usersRes.error) {
        addToast({
          type: 'error',
          title: 'Failed to load users overview',
          message: usersRes.error.message,
        });
      } else {
        const list = Array.isArray(usersRes.data)
          ? (usersRes.data as Record<string, unknown>[]).map(
              normalizeAdminUserOverviewRow
            )
          : [];
        setUsers(list);
      }

      if (!logsRes.error && Array.isArray(logsRes.data)) {
        setRecentLogs(logsRes.data as AdminErrorLogRow[]);
      }
    } finally {
      setDataLoading(false);
    }
  }, [addToast]);

  useEffect(() => {
    if (!verified) return;
    let active = true;
    Promise.resolve().then(() => {
      if (active) {
        void loadDashboardOverview();
      }
    });
    return () => {
      active = false;
    };
  }, [verified, loadDashboardOverview, refreshSignal]);

  const handleRealtimeInsert = useCallback((row: AdminErrorLogRow) => {
    setRecentLogs((prev) => {
      if (prev.some((r) => r.id === row.id)) return prev;
      return [row, ...prev];
    });
  }, []);

  const trend = useMemo(
    () => computeErrorTrendSummary(recentLogs),
    [recentLogs]
  );

  const handleMarkAllReviewed = async () => {
    if (markingReviewed) return;
    const supabase = getSupabaseClient();
    if (!supabase) return;

    setMarkingReviewed(true);
    try {
      const { error } = await supabase
        .from('app_error_logs')
        .update({ reviewed: true })
        .or('reviewed.is.null,reviewed.eq.false');

      if (error) {
        const missingCol =
          error.code === '42703' || /reviewed/i.test(error.message || '');
        addToast({
          type: 'warning',
          title: missingCol
            ? 'Reviewed column not configured yet'
            : 'Could not mark logs reviewed',
          message: missingCol
            ? 'Run the optional ALTER TABLE statement for reviewed in Supabase SQL Editor.'
            : error.message,
        });
        return;
      }

      setRecentLogs((prev) => prev.map((r) => ({ ...r, reviewed: true })));
      setRefreshSignal((s) => s + 1);
      addToast({
        type: 'success',
        title: 'All current errors marked as reviewed',
      });
    } finally {
      setMarkingReviewed(false);
    }
  };

  const handleLogoutAdmin = async () => {
    if (loggingOut) return;
    setLoggingOut(true);
    setAdminSessionActive(false);

    const supabase = getSupabaseClient();
    if (supabase) {
      await supabase.auth.signOut().catch(() => undefined);
      const { data: anonData } = await supabase.auth.signInAnonymously();
      if (anonData?.user) {
        const prof = await fetchUserProfile(anonData.user.id).catch(() => null);
        setAuthSession(anonData.user, prof);
      } else {
        setAuthSession(null, null);
      }
    } else {
      setAuthSession(null, null);
    }

    addToast({ type: 'info', title: 'Logged out of Admin' });
    router.replace('/');
  };

  if (checkingGuard || !verified) {
    return (
      <div className="min-h-[60vh] flex items-center justify-center p-6">
        <div className="flex items-center gap-2.5 text-sm text-[var(--jx-text-2)]">
          <Loader2 className="w-4 h-4 animate-spin text-[var(--jx-accent)]" />
          <span>Verifying admin permissions...</span>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-5 pb-10">
      {/* Header */}
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3 min-w-0">
          <Link
            href="/settings"
            aria-label="Back to Settings"
            className="min-h-[44px] min-w-[44px] rounded-xl bg-[var(--jx-surface)] border border-[var(--jx-border)] flex items-center justify-center text-[var(--jx-text)] hover:bg-[var(--jx-surface-2)] shrink-0"
          >
            <ArrowLeft className="w-4 h-4" />
          </Link>
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <Shield className="w-4 h-4 text-[var(--jx-accent)] shrink-0" />
              <h1 className="text-xl sm:text-2xl font-display font-bold tracking-tight text-[var(--jx-text)] truncate">
                Admin Panel
              </h1>
            </div>
            <p className="text-xs text-[var(--jx-text-2)]">
              Live telemetry, users overview, and model health
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="hidden sm:block mr-1">
            <BrandMark size="sm" />
          </div>

          <button
            type="button"
            onClick={() => setRefreshSignal((s) => s + 1)}
            aria-label="Refresh admin data"
            className="min-h-[42px] px-3 rounded-xl bg-[var(--jx-surface)] border border-[var(--jx-border)] text-xs font-medium text-[var(--jx-text)] hover:border-[var(--jx-accent)]/50 inline-flex items-center gap-1.5"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${dataLoading ? 'animate-spin' : ''}`} />
            <span>Refresh</span>
          </button>

          <button
            type="button"
            onClick={() => void handleMarkAllReviewed()}
            disabled={markingReviewed}
            className="min-h-[42px] px-3 rounded-xl bg-[var(--jx-surface)] border border-[var(--jx-border)] text-xs font-medium text-[var(--jx-text)] hover:border-[var(--jx-accent)]/50 inline-flex items-center gap-1.5 disabled:opacity-60"
          >
            {markingReviewed ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <CheckCheck className="w-3.5 h-3.5 text-emerald-500" />
            )}
            <span>Mark all reviewed</span>
          </button>

          <button
            type="button"
            onClick={() => void handleLogoutAdmin()}
            disabled={loggingOut}
            className="min-h-[42px] px-3.5 rounded-xl bg-rose-500/10 border border-rose-500/25 text-xs font-semibold text-rose-500 dark:text-rose-400 hover:bg-rose-500/15 inline-flex items-center gap-1.5 disabled:opacity-60"
          >
            {loggingOut ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <LogOut className="w-3.5 h-3.5" />
            )}
            <span>Log out of Admin</span>
          </button>
        </div>
      </header>

      {/* Overview KPI Strip */}
      <AdminOverviewStrip users={users} trend={trend} loading={dataLoading} />

      {/* Section Tabs */}
      <div
        role="tablist"
        aria-label="Admin sections"
        className="grid grid-cols-3 gap-1.5 p-1 rounded-2xl bg-[var(--jx-surface)] border border-[var(--jx-border)]"
      >
        {(
          [
            { id: 'feed', label: 'Error Feed', icon: Activity },
            { id: 'users', label: `Users (${users.length})`, icon: Users },
            { id: 'models', label: 'Model Health', icon: Cpu },
          ] as const
        ).map((tab) => {
          const Icon = tab.icon;
          const active = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => setActiveTab(tab.id)}
              className={`min-h-[42px] px-3 rounded-xl text-xs font-semibold inline-flex items-center justify-center gap-1.5 transition-colors ${
                active
                  ? 'bg-[var(--jx-surface-2)] text-[var(--jx-text)] border border-[var(--jx-border)]'
                  : 'text-[var(--jx-text-2)] hover:text-[var(--jx-text)]'
              }`}
            >
              <Icon className={`w-3.5 h-3.5 ${active ? 'text-[var(--jx-accent)]' : ''}`} />
              <span className="truncate tabular-nums">{tab.label}</span>
            </button>
          );
        })}
      </div>

      {/* Active Section */}
      {activeTab === 'feed' && (
        <AdminLogFeed
          refreshSignal={refreshSignal}
          onRealtimeInsert={handleRealtimeInsert}
        />
      )}
      {activeTab === 'users' && (
        <AdminUsersTable users={users} loading={dataLoading} />
      )}
      {activeTab === 'models' && (
        <AdminModelHealthPanel
          recentLogs={recentLogs}
          refreshSignal={refreshSignal}
          onRealtimeInsert={handleRealtimeInsert}
        />
      )}
    </div>
  );
}
