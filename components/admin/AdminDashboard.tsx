'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import dynamic from 'next/dynamic';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  Activity,
  ArrowLeft,
  CheckCheck,
  FlaskConical,
  LayoutDashboard,
  Loader2,
  LogOut,
  RefreshCw,
  Settings2,
  Shield,
  Sparkles,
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
import { useAiOverview } from '@/lib/admin/useAiOverview';
import { AdminLivePill } from './AdminLivePill';
import type { LogJumpPreset } from './AdminOverviewTab';

type AdminTab = 'overview' | 'ai' | 'logs' | 'users' | 'system';

const TAB_SESSION_KEY = 'jexra.admin.activeTab.v1';
const VALID_TABS: ReadonlySet<AdminTab> = new Set(['overview', 'ai', 'logs', 'users', 'system']);

const TabLoader = () => (
  <div className="rounded-[18px] bg-[var(--jx-surface)] border border-[var(--jx-border)] p-10 flex items-center justify-center gap-2 text-xs text-[var(--jx-text-2)]">
    <Loader2 className="w-4 h-4 animate-spin text-[var(--jx-accent)]" />
    <span>Loading section...</span>
  </div>
);

const AdminOverviewTab = dynamic(
  () => import('./AdminOverviewTab').then((m) => m.AdminOverviewTab),
  { ssr: false, loading: TabLoader }
);
const AdminAiTab = dynamic(
  () => import('./AdminAiTab').then((m) => m.AdminAiTab),
  { ssr: false, loading: TabLoader }
);
const AdminLogFeed = dynamic(
  () => import('./AdminLogFeed').then((m) => m.AdminLogFeed),
  { ssr: false, loading: TabLoader }
);
const AdminUsersTable = dynamic(
  () => import('./AdminUsersTable').then((m) => m.AdminUsersTable),
  { ssr: false, loading: TabLoader }
);
const AdminSystemTab = dynamic(
  () => import('./AdminSystemTab').then((m) => m.AdminSystemTab),
  { ssr: false, loading: TabLoader }
);

export function AdminDashboard() {
  const router = useRouter();
  const isAdminSessionActive = useAppStore((s) => s.isAdminSessionActive);
  const setAdminSessionActive = useAppStore((s) => s.setAdminSessionActive);
  const setAuthSession = useAppStore((s) => s.setAuthSession);
  const addToast = useAppStore((s) => s.addToast);

  const [verified, setVerified] = useState(false);
  const [checkingGuard, setCheckingGuard] = useState(true);

  const [activeTab, setActiveTabState] = useState<AdminTab>('overview');
  const [users, setUsers] = useState<AdminUserOverview[]>([]);
  const [recentLogs, setRecentLogs] = useState<AdminErrorLogRow[]>([]);
  const [dataLoading, setDataLoading] = useState(true);
  const [refreshSignal, setRefreshSignal] = useState(0);
  const [markingReviewed, setMarkingReviewed] = useState(false);
  const [loggingOut, setLoggingOut] = useState(false);

  const [logPreset, setLogPreset] = useState<LogJumpPreset | null>(null);
  const nonceRef = useRef(0);

  // Restore last active tab from sessionStorage safely
  useEffect(() => {
    try {
      const saved = window.sessionStorage.getItem(TAB_SESSION_KEY) as AdminTab | null;
      if (saved && VALID_TABS.has(saved)) {
        Promise.resolve().then(() => setActiveTabState(saved));
      }
    } catch {
      // ignore
    }
  }, []);

  const selectTab = useCallback((next: AdminTab) => {
    setActiveTabState(next);
    try {
      window.sessionStorage.setItem(TAB_SESSION_KEY, next);
    } catch {
      // ignore
    }
  }, []);

  const jumpToLogs = useCallback(
    (preset: Omit<LogJumpPreset, 'nonce'>) => {
      nonceRef.current += 1;
      setLogPreset({ ...preset, nonce: nonceRef.current });
      selectTab('logs');
    },
    [selectTab]
  );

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
      const fortyEightHoursAgo = new Date(Date.now() - 48 * 60 * 60 * 1000).toISOString();

      // Lightweight error summary pull (48h, capped at 250) + existing users RPC
      const [usersRes, logsRes] = await Promise.all([
        supabase.rpc('get_admin_users_overview'),
        supabase
          .from('app_error_logs')
          .select('id, created_at, level, source, reviewed')
          .gte('created_at', fortyEightHoursAgo)
          .order('created_at', { ascending: false })
          .limit(250),
      ]);

      if (usersRes.error) {
        addToast({
          type: 'error',
          title: 'Failed to load users overview',
          message: usersRes.error.message,
        });
      } else {
        const list = Array.isArray(usersRes.data)
          ? (usersRes.data as Record<string, unknown>[]).map(normalizeAdminUserOverviewRow)
          : [];
        setUsers(list);
      }

      if (!logsRes.error && Array.isArray(logsRes.data)) {
        setLogsNowMs(Date.now());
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

  // Shared 24h AI overview ONLY runs while Overview tab is active
  const overviewAi = useAiOverview(24, verified && activeTab === 'overview', true);

  const [logsNowMs, setLogsNowMs] = useState(() => Date.now());

  const handleRealtimeInsert = useCallback((row: AdminErrorLogRow) => {
    setLogsNowMs(Date.now());
    setRecentLogs((prev) => {
      if (prev.some((r) => r.id === row.id)) return prev;
      return [row, ...prev].slice(0, 250);
    });
  }, [setLogsNowMs]);

  const trend = useMemo(() => computeErrorTrendSummary(recentLogs), [recentLogs]);

  const unreviewedErrors24h = useMemo(() => {
    const cutoff = logsNowMs - 24 * 60 * 60 * 1000;
    return recentLogs.filter((r) => {
      if (r.reviewed) return false;
      if (r.level !== 'error' && r.level !== 'warn') return false;
      const ts = Date.parse(r.created_at);
      return Number.isFinite(ts) && ts >= cutoff;
    }).length;
  }, [recentLogs, logsNowMs]);

  const handleRefreshAll = () => {
    setRefreshSignal((s) => s + 1);
    if (activeTab === 'overview') {
      overviewAi.refresh();
    }
  };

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
        const missingCol = error.code === '42703' || /reviewed/i.test(error.message || '');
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
      addToast({ type: 'success', title: 'All current errors marked as reviewed' });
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

  const tabs: readonly { id: AdminTab; label: string; icon: typeof Activity; dot?: boolean }[] = [
    { id: 'overview', label: 'Overview', icon: LayoutDashboard },
    { id: 'ai', label: 'AI & Story', icon: Sparkles },
    { id: 'logs', label: 'Logs', icon: Activity, dot: unreviewedErrors24h > 0 },
    { id: 'users', label: `Users (${users.length})`, icon: Users },
    { id: 'system', label: 'System', icon: Settings2 },
  ];

  return (
    <div className="space-y-4 pb-12">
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
            <div className="mt-0.5 flex items-center gap-2">
              <AdminLivePill
                isLive={activeTab === 'overview' ? overviewAi.isLive : true}
                isPaused={activeTab === 'overview' ? overviewAi.isPaused : false}
                lastUpdated={activeTab === 'overview' ? overviewAi.lastUpdated : null}
              />
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="hidden sm:block mr-1">
            <BrandMark size="sm" />
          </div>

          <Link
            href="/lab"
            className="min-h-[44px] px-3 rounded-xl bg-[var(--jx-surface)] border border-[var(--jx-border)] text-xs font-medium text-[var(--jx-text)] hover:border-[var(--jx-accent)]/50 inline-flex items-center gap-1.5"
          >
            <FlaskConical className="w-3.5 h-3.5 text-[var(--jx-accent)]" />
            <span>Engine Lab</span>
          </Link>

          <button
            type="button"
            onClick={handleRefreshAll}
            aria-label="Refresh admin data"
            className="min-h-[44px] px-3 rounded-xl bg-[var(--jx-surface)] border border-[var(--jx-border)] text-xs font-medium text-[var(--jx-text)] hover:border-[var(--jx-accent)]/50 inline-flex items-center gap-1.5"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${dataLoading || overviewAi.refreshing ? 'animate-spin' : ''}`} />
            <span>Refresh</span>
          </button>

          <button
            type="button"
            onClick={() => void handleMarkAllReviewed()}
            disabled={markingReviewed}
            className="min-h-[44px] px-3 rounded-xl bg-[var(--jx-surface)] border border-[var(--jx-border)] text-xs font-medium text-[var(--jx-text)] hover:border-[var(--jx-accent)]/50 inline-flex items-center gap-1.5 disabled:opacity-60"
          >
            {markingReviewed ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <CheckCheck className="w-3.5 h-3.5 text-emerald-500" />
            )}
            <span className="hidden sm:inline">Mark all reviewed</span>
          </button>

          <button
            type="button"
            onClick={() => void handleLogoutAdmin()}
            disabled={loggingOut}
            className="min-h-[44px] px-3.5 rounded-xl bg-rose-500/10 border border-rose-500/25 text-xs font-semibold text-rose-500 dark:text-rose-400 hover:bg-rose-500/15 inline-flex items-center gap-1.5 disabled:opacity-60"
          >
            {loggingOut ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <LogOut className="w-3.5 h-3.5" />
            )}
            <span className="hidden sm:inline">Log out</span>
          </button>
        </div>
      </header>

      {/* Horizontally scrollable tab bar */}
      <nav
        role="tablist"
        aria-label="Admin sections"
        className="flex gap-1 overflow-x-auto border-b border-[var(--jx-border)] -mx-1 px-1"
      >
        {tabs.map((tab) => {
          const Icon = tab.icon;
          const active = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => selectTab(tab.id)}
              className={`relative shrink-0 min-h-[44px] px-3.5 text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[var(--jx-accent)] ${
                active
                  ? 'text-[var(--jx-text)]'
                  : 'text-[var(--jx-text-2)] hover:text-[var(--jx-text)]'
              }`}
            >
              <Icon className={`w-3.5 h-3.5 ${active ? 'text-[var(--jx-accent)]' : ''}`} />
              <span className="tabular-nums">{tab.label}</span>
              {tab.dot && (
                <span
                  aria-label={`${unreviewedErrors24h} unreviewed errors`}
                  className="w-2 h-2 rounded-full bg-rose-500 shrink-0"
                />
              )}
              {active && (
                <span className="absolute left-2 right-2 bottom-0 h-0.5 rounded-full bg-[var(--jx-accent)]" />
              )}
            </button>
          );
        })}
      </nav>

      {/* Lazy-mounted active tab */}
      {activeTab === 'overview' && (
        <AdminOverviewTab
          users={users}
          trend={trend}
          baseLoading={dataLoading}
          aiOverview={overviewAi.data}
          aiLoading={overviewAi.loading}
          aiErrorReason={overviewAi.errorReason}
          onRetryAi={overviewAi.refresh}
          onJumpToLogs={jumpToLogs}
        />
      )}

      {activeTab === 'ai' && (
        <AdminAiTab
          active={activeTab === 'ai'}
          refreshSignal={refreshSignal}
          onJumpToLogs={jumpToLogs}
        />
      )}

      {activeTab === 'logs' && (
        <AdminLogFeed
          refreshSignal={refreshSignal}
          preset={logPreset}
          onRealtimeInsert={handleRealtimeInsert}
          onReviewedChanged={() => setRefreshSignal((s) => s + 1)}
        />
      )}

      {activeTab === 'users' && (
        <AdminUsersTable
          users={users}
          loading={dataLoading}
          onViewUserLogs={(uid) => jumpToLogs({ userId: uid })}
        />
      )}

      {activeTab === 'system' && (
        <AdminSystemTab active={activeTab === 'system'} />
      )}
    </div>
  );
}
