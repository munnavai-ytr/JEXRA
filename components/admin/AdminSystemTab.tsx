'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Activity,
  Info,
  Loader2,
  RefreshCw,
  Trash2,
} from 'lucide-react';
import { getSupabaseClient } from '@/services/supabase';
import { useAppStore } from '@/store/useAppStore';
import { APP_VERSION } from '@/lib/logging/errorLogger';
import { classifyAdminError } from '@/lib/admin/aiStats';

const RETENTION_DAYS = [7, 14, 30, 90] as const;

type CheckStatus = 'idle' | 'checking' | 'ok' | 'warn' | 'error';

interface HealthCheckRow {
  id: 'supabase' | 'admin' | 'usage' | 'realtime';
  label: string;
  status: CheckStatus;
  detail: string;
}

type PruneTarget = 'usage' | 'errors';

interface AdminSystemTabProps {
  active: boolean;
}

function dotClass(status: CheckStatus): string {
  switch (status) {
    case 'ok':
      return 'bg-emerald-500';
    case 'warn':
      return 'bg-amber-500';
    case 'error':
      return 'bg-rose-500';
    case 'checking':
      return 'bg-sky-400 animate-pulse motion-reduce:animate-none';
    default:
      return 'bg-[var(--jx-text-3)]';
  }
}

async function withTimeout<T>(promise: PromiseLike<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | null = null;
  try {
    return await Promise.race([
      Promise.resolve(promise),
      new Promise<T>((_, reject) => {
        timer = setTimeout(() => reject(new Error('Request timed out')), ms);
      }),
    ]);
  } finally {
    if (timer !== null) clearTimeout(timer);
  }
}

export function AdminSystemTab({ active }: AdminSystemTabProps) {
  const addToast = useAppStore((s) => s.addToast);

  const [days, setDays] = useState<number>(30);
  const [confirmTarget, setConfirmTarget] = useState<PruneTarget | null>(null);
  const [pruning, setPruning] = useState(false);

  const [checkingHealth, setCheckingHealth] = useState(false);
  const [checks, setChecks] = useState<HealthCheckRow[]>([
    { id: 'supabase', label: 'Supabase connection', status: 'idle', detail: 'Not checked yet.' },
    { id: 'admin', label: 'Admin authorization', status: 'idle', detail: 'Not checked yet.' },
    { id: 'usage', label: 'Usage analytics SQL', status: 'idle', detail: 'Not checked yet.' },
    { id: 'realtime', label: 'Realtime channel', status: 'idle', detail: 'Not checked yet.' },
  ]);

  const rtCleanupRef = useRef<(() => void) | null>(null);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      rtCleanupRef.current?.();
      rtCleanupRef.current = null;
    };
  }, []);

  const updateCheck = useCallback(
    (id: HealthCheckRow['id'], status: CheckStatus, detail: string) => {
      if (!mountedRef.current) return;
      setChecks((prev) => prev.map((c) => (c.id === id ? { ...c, status, detail } : c)));
    },
    []
  );

  const runHealthChecks = useCallback(async () => {
    const supabase = getSupabaseClient();
    if (!supabase) {
      updateCheck('supabase', 'error', 'Supabase client is not configured.');
      updateCheck('admin', 'error', 'Cannot verify without Supabase client.');
      updateCheck('usage', 'warn', 'Skipped.');
      updateCheck('realtime', 'error', 'Unavailable.');
      return;
    }

    setCheckingHealth(true);
    updateCheck('supabase', 'checking', 'Pinging Supabase (3s timeout)...');
    updateCheck('admin', 'checking', 'Checking admin permission...');
    updateCheck('usage', 'checking', 'Probing usage overview RPC...');
    updateCheck('realtime', 'checking', 'Testing realtime subscription...');

    try {
      // 1. Supabase reachable + admin RPC
      try {
        const adminRes = await withTimeout(supabase.rpc('is_current_user_admin'), 3000);
        if (adminRes.error) {
          const cls = classifyAdminError(adminRes.error);
          updateCheck(
            'supabase',
            cls === 'offline' ? 'error' : 'ok',
            cls === 'offline'
              ? 'Could not reach Supabase.'
              : 'Supabase responded.'
          );
          updateCheck(
            'admin',
            'error',
            adminRes.error.message || 'Admin RPC returned an error.'
          );
        } else {
          updateCheck('supabase', 'ok', 'Supabase responded within 3 seconds.');
          updateCheck(
            'admin',
            adminRes.data === true ? 'ok' : 'error',
            adminRes.data === true
              ? 'is_current_user_admin() returned true.'
              : 'This account is not authorized as admin.'
          );
        }
      } catch (err) {
        updateCheck(
          'supabase',
          'error',
          err instanceof Error ? err.message : 'Connection timed out.'
        );
        updateCheck('admin', 'error', 'Skipped because Supabase did not respond.');
      }

      // 2. Usage analytics SQL probe
      try {
        const usageRes = await withTimeout(
          supabase.rpc('get_admin_ai_overview', { p_hours: 1 }),
          4000
        );
        if (usageRes.error) {
          const cls = classifyAdminError(usageRes.error);
          if (cls === 'not-setup') {
            updateCheck(
              'usage',
              'warn',
              'Setup needed — run jexra_usage_setup.sql in Supabase SQL Editor.'
            );
          } else if (cls === 'not-authorized') {
            updateCheck('usage', 'error', 'Not authorized to query usage overview.');
          } else {
            updateCheck('usage', 'error', usageRes.error.message || 'Usage probe failed.');
          }
        } else {
          updateCheck('usage', 'ok', 'Usage table and overview RPC are ready.');
        }
      } catch (err) {
        updateCheck(
          'usage',
          'warn',
          err instanceof Error ? err.message : 'Usage probe timed out.'
        );
      }

      // 3. Realtime probe (auto-removes channel after subscribing or on hidden/unmount)
      rtCleanupRef.current?.();
      if (typeof document !== 'undefined' && document.hidden) {
        updateCheck('realtime', 'warn', 'Paused while tab is hidden.');
      } else {
        const channel = supabase
          .channel(`admin-health-probe-${Date.now()}`)
          .subscribe((status) => {
            if (!mountedRef.current) return;
            if (status === 'SUBSCRIBED') {
              updateCheck('realtime', 'ok', 'Realtime channel connected (SUBSCRIBED).');
              setTimeout(() => {
                void supabase.removeChannel(channel);
              }, 300);
            } else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') {
              updateCheck('realtime', 'error', `Realtime status: ${status}.`);
              void supabase.removeChannel(channel);
            }
          });
        const timeoutId = setTimeout(() => {
          void supabase.removeChannel(channel);
        }, 4500);
        rtCleanupRef.current = () => {
          clearTimeout(timeoutId);
          void supabase.removeChannel(channel);
        };
      }
    } finally {
      if (mountedRef.current) setCheckingHealth(false);
    }
  }, [updateCheck]);

  useEffect(() => {
    if (!active) {
      rtCleanupRef.current?.();
      rtCleanupRef.current = null;
      return;
    }
    let mounted = true;
    Promise.resolve().then(() => {
      if (mounted && !document.hidden) void runHealthChecks();
    });
    const onVis = () => {
      if (document.hidden) {
        rtCleanupRef.current?.();
        rtCleanupRef.current = null;
      }
    };
    document.addEventListener('visibilitychange', onVis);
    return () => {
      mounted = false;
      document.removeEventListener('visibilitychange', onVis);
      rtCleanupRef.current?.();
      rtCleanupRef.current = null;
    };
  }, [active, runHealthChecks]);

  const handleConfirmPrune = async () => {
    if (!confirmTarget || pruning) return;
    const supabase = getSupabaseClient();
    if (!supabase) {
      addToast({ type: 'error', title: 'Supabase client unavailable' });
      return;
    }

    setPruning(true);
    const rpcName =
      confirmTarget === 'usage' ? 'admin_prune_usage_events' : 'admin_prune_error_logs';
    try {
      const { data, error } = await supabase.rpc(rpcName, { p_days: days });
      if (error) {
        const cls = classifyAdminError(error);
        const msg =
          cls === 'not-setup'
            ? 'Run jexra_usage_setup.sql in Supabase SQL Editor first.'
            : cls === 'not-authorized'
              ? 'This account is not authorized to prune logs.'
              : cls === 'offline'
                ? 'Offline — check your internet connection.'
                : error.message;
        addToast({ type: 'warning', title: 'Retention cleanup skipped', message: msg });
        setConfirmTarget(null);
        return;
      }
      const deletedCount = typeof data === 'number' ? data : Number(data ?? 0) || 0;
      addToast({
        type: 'success',
        title: `Deleted ${deletedCount} rows`,
        message:
          confirmTarget === 'usage'
            ? `Usage events older than ${days} days removed.`
            : `Error logs older than ${days} days removed.`,
      });
      setConfirmTarget(null);
    } catch (err) {
      addToast({
        type: 'error',
        title: 'Cleanup failed',
        message: err instanceof Error ? err.message : 'Unexpected error.',
      });
    } finally {
      setPruning(false);
    }
  };

  return (
    <div className="space-y-4">
      {/* Retention Card */}
      <section className="rounded-[18px] bg-[var(--jx-surface)] border border-[var(--jx-border)] p-4 sm:p-5 space-y-4">
        <div className="flex items-start gap-2.5">
          <div className="w-9 h-9 rounded-xl bg-rose-500/15 text-rose-500 flex items-center justify-center shrink-0">
            <Trash2 className="w-4 h-4" />
          </div>
          <div className="space-y-0.5">
            <h2 className="text-sm font-display font-bold text-[var(--jx-text)]">Retention</h2>
            <p className="text-xs text-[var(--jx-text-2)] leading-relaxed">
              Delete old anonymous usage events or error logs to keep your Supabase database lean.
            </p>
          </div>
        </div>

        <div className="space-y-2">
          <p className="text-[11px] font-medium text-[var(--jx-text-3)] uppercase tracking-wider">
            Keep newest
          </p>
          <div role="group" aria-label="Retention days" className="flex flex-wrap gap-2">
            {RETENTION_DAYS.map((d) => {
              const selected = days === d;
              return (
                <button
                  key={d}
                  type="button"
                  aria-pressed={selected}
                  disabled={pruning}
                  onClick={() => setDays(d)}
                  className={`min-h-[40px] px-4 rounded-xl border text-xs font-semibold tabular-nums transition-colors motion-reduce:transition-none ${
                    selected
                      ? 'bg-[var(--jx-surface-2)] border-[var(--jx-accent)]/60 text-[var(--jx-accent)]'
                      : 'bg-transparent border-[var(--jx-border)] text-[var(--jx-text-2)] hover:text-[var(--jx-text)]'
                  }`}
                >
                  {d} days
                </button>
              );
            })}
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-1">
          <button
            type="button"
            disabled={pruning}
            onClick={() => setConfirmTarget('usage')}
            className="min-h-[44px] px-4 rounded-xl bg-rose-500/10 border border-rose-500/30 text-xs font-semibold text-rose-500 dark:text-rose-400 hover:bg-rose-500/15 inline-flex items-center justify-center gap-2 disabled:opacity-50"
          >
            <Trash2 className="w-3.5 h-3.5 shrink-0" />
            <span>Delete usage events older than {days} days</span>
          </button>

          <button
            type="button"
            disabled={pruning}
            onClick={() => setConfirmTarget('errors')}
            className="min-h-[44px] px-4 rounded-xl bg-rose-500/10 border border-rose-500/30 text-xs font-semibold text-rose-500 dark:text-rose-400 hover:bg-rose-500/15 inline-flex items-center justify-center gap-2 disabled:opacity-50"
          >
            <Trash2 className="w-3.5 h-3.5 shrink-0" />
            <span>Delete error logs older than {days} days</span>
          </button>
        </div>
      </section>

      {/* Health Checks Card */}
      <section className="rounded-[18px] bg-[var(--jx-surface)] border border-[var(--jx-border)] p-4 sm:p-5 space-y-3.5">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Activity className="w-4 h-4 text-[var(--jx-accent)]" />
            <h2 className="text-sm font-display font-bold text-[var(--jx-text)]">Health checks</h2>
          </div>
          <button
            type="button"
            disabled={checkingHealth}
            onClick={() => void runHealthChecks()}
            className="min-h-[40px] px-3 rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] text-xs font-medium text-[var(--jx-text)] hover:border-[var(--jx-accent)]/50 inline-flex items-center gap-1.5 disabled:opacity-60"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${checkingHealth ? 'animate-spin' : ''}`} />
            <span>Re-check</span>
          </button>
        </div>

        <div className="divide-y divide-[var(--jx-border)]">
          {checks.map((c) => (
            <div key={c.id} className="py-3 flex items-start gap-3">
              <span className={`w-2.5 h-2.5 rounded-full mt-1 shrink-0 ${dotClass(c.status)}`} />
              <div className="min-w-0 space-y-0.5">
                <p className="text-xs font-semibold text-[var(--jx-text)]">{c.label}</p>
                <p className="text-xs text-[var(--jx-text-2)] leading-relaxed break-words">
                  {c.detail}
                </p>
              </div>
            </div>
          ))}
        </div>
      </section>

      {/* About Card */}
      <section className="rounded-[18px] bg-[var(--jx-surface)] border border-[var(--jx-border)] p-4 sm:p-5 space-y-2.5">
        <div className="flex items-center gap-2">
          <Info className="w-4 h-4 text-[var(--jx-text-2)]" />
          <h2 className="text-sm font-display font-bold text-[var(--jx-text)]">About</h2>
        </div>
        <div className="space-y-1.5 text-xs text-[var(--jx-text-2)]">
          <p className="tabular-nums">
            App version: <span className="font-mono text-[var(--jx-text)]">v{APP_VERSION}</span>
          </p>
          <p>Setup SQL: <span className="font-mono text-[var(--jx-text)]">jexra_usage_setup.sql</span> (run once in Supabase SQL Editor)</p>
          <p className="text-[var(--jx-text-3)]">
            Admin authority is checked server-side on every mount via is_current_user_admin(). No API keys or secrets are stored or displayed here.
          </p>
        </div>
      </section>

      {/* Explicit Confirmation Modal */}
      {confirmTarget && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Confirm retention delete"
          className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-center justify-center p-4"
          onClick={() => !pruning && setConfirmTarget(null)}
          onKeyDown={(e) => {
            if (e.key === 'Escape' && !pruning) setConfirmTarget(null);
          }}
        >
          <div
            className="w-full max-w-sm rounded-[20px] bg-[var(--jx-surface)] border border-[var(--jx-border)] p-5 space-y-4 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="space-y-1.5">
              <h3 className="text-base font-display font-bold text-[var(--jx-text)]">
                Delete old {confirmTarget === 'usage' ? 'usage events' : 'error logs'}?
              </h3>
              <p className="text-xs text-[var(--jx-text-2)] leading-relaxed">
                This permanently deletes all{' '}
                <strong>{confirmTarget === 'usage' ? 'usage events' : 'error logs'}</strong> older
                than <strong>{days} days</strong>. This action cannot be undone.
              </p>
            </div>
            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                disabled={pruning}
                onClick={() => setConfirmTarget(null)}
                className="min-h-[44px] px-4 rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] text-xs font-semibold text-[var(--jx-text)]"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={pruning}
                onClick={() => void handleConfirmPrune()}
                className="min-h-[44px] px-4 rounded-xl bg-rose-500 text-white text-xs font-semibold inline-flex items-center gap-1.5 disabled:opacity-60"
              >
                {pruning && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                <span>Delete older than {days}d</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
