'use client';

import { useCallback, useEffect, useState } from 'react';
import {
  AlertCircle,
  Check,
  ChevronDown,
  ChevronUp,
  Copy,
  Loader2,
  Radio,
  Search,
} from 'lucide-react';
import { getSupabaseClient } from '@/services/supabase';
import { useAppStore } from '@/store/useAppStore';
import {
  type AdminErrorLogRow,
  formatAdminTimestamp,
  truncateUuid,
} from '@/lib/admin/adminUtils';

const PAGE_SIZE = 30;

type LevelFilter = 'all' | 'error' | 'warn' | 'info';
type DateRangeFilter = '24h' | '7d' | '30d' | 'all';

interface AdminLogFeedProps {
  fixedSource?: string;
  lockedUserId?: string;
  refreshSignal?: number;
  onRealtimeInsert?: (row: AdminErrorLogRow) => void;
}

const SOURCE_OPTIONS = [
  { value: 'all', label: 'All sources' },
  { value: 'generation_pipeline', label: 'generation_pipeline' },
  { value: 'react_boundary', label: 'react_boundary' },
  { value: 'autosave', label: 'autosave' },
  { value: 'model_health', label: 'model_health' },
  { value: 'story_llm', label: 'story_llm' },
  { value: 'story_engine', label: 'story_engine' },
  { value: 'story_export', label: 'story_export' },
];

export function AdminLogFeed({
  fixedSource,
  lockedUserId,
  refreshSignal = 0,
  onRealtimeInsert,
}: AdminLogFeedProps) {
  const addToast = useAppStore((s) => s.addToast);

  const [rows, setRows] = useState<AdminErrorLogRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [hasMore, setHasMore] = useState(false);
  const [fetchError, setFetchError] = useState('');
  const [realtimeActive, setRealtimeActive] = useState(false);

  const [levelFilter, setLevelFilter] = useState<LevelFilter>('all');
  const [sourceFilter, setSourceFilter] = useState<string>(fixedSource || 'all');
  const [userIdInput, setUserIdInput] = useState<string>(lockedUserId || '');
  const [debouncedUserId, setDebouncedUserId] = useState<string>(lockedUserId || '');
  const [dateRange, setDateRange] = useState<DateRangeFilter>('7d');

  const [expandedIds, setExpandedIds] = useState<Record<string, boolean>>({});
  const [copiedId, setCopiedId] = useState<string | null>(null);

  useEffect(() => {
    if (lockedUserId !== undefined) return;
    const timer = setTimeout(() => {
      setDebouncedUserId(userIdInput.trim());
    }, 250);
    return () => clearTimeout(timer);
  }, [userIdInput, lockedUserId]);

  const effectiveSource = fixedSource || sourceFilter;
  const effectiveUserId = lockedUserId ?? debouncedUserId;

  const getCutoffIso = useCallback((range: DateRangeFilter): string | null => {
    if (range === 'all') return null;
    const hours = range === '24h' ? 24 : range === '7d' ? 24 * 7 : 24 * 30;
    return new Date(Date.now() - hours * 60 * 60 * 1000).toISOString();
  }, []);

  const fetchLogs = useCallback(
    async (offset: number, append: boolean) => {
      const supabase = getSupabaseClient();
      if (!supabase) {
        setFetchError('Supabase client unavailable.');
        setLoading(false);
        return;
      }

      if (append) {
        setLoadingMore(true);
      } else {
        setLoading(true);
      }
      setFetchError('');

      try {
        let query = supabase
          .from('app_error_logs')
          .select('*')
          .order('created_at', { ascending: false })
          .range(offset, offset + PAGE_SIZE - 1);

        if (levelFilter !== 'all') {
          query = query.eq('level', levelFilter);
        }
        if (effectiveSource && effectiveSource !== 'all') {
          query = query.eq('source', effectiveSource);
        }
        if (effectiveUserId) {
          query = query.eq('user_id', effectiveUserId);
        }
        const cutoff = getCutoffIso(dateRange);
        if (cutoff) {
          query = query.gte('created_at', cutoff);
        }

        const { data, error } = await query;
        if (error) {
          setFetchError(error.message || 'Could not load error logs.');
          return;
        }

        const fetched = (data ?? []) as AdminErrorLogRow[];
        setHasMore(fetched.length === PAGE_SIZE);
        setRows((prev) => {
          if (!append) return fetched;
          const seen = new Set(prev.map((r) => r.id));
          return [...prev, ...fetched.filter((r) => !seen.has(r.id))];
        });
      } catch (err) {
        setFetchError(
          err instanceof Error ? err.message : 'Unexpected failure loading logs.'
        );
      } finally {
        setLoading(false);
        setLoadingMore(false);
      }
    },
    [levelFilter, effectiveSource, effectiveUserId, dateRange, getCutoffIso]
  );

  useEffect(() => {
    let active = true;
    Promise.resolve().then(() => {
      if (active) {
        void fetchLogs(0, false);
      }
    });
    return () => {
      active = false;
    };
  }, [fetchLogs, refreshSignal]);

  // Realtime INSERT subscription on app_error_logs
  useEffect(() => {
    const supabase = getSupabaseClient();
    if (!supabase) return;

    const channelName = `admin-error-logs-${fixedSource || 'all'}-${lockedUserId || 'all'}`;
    const channel = supabase
      .channel(channelName)
      .on(
        'postgres_changes',
        { event: 'INSERT', schema: 'public', table: 'app_error_logs' },
        (payload) => {
          const nextRow = payload.new as AdminErrorLogRow;
          if (!nextRow || !nextRow.id) return;

          onRealtimeInsert?.(nextRow);

          if (levelFilter !== 'all' && nextRow.level !== levelFilter) return;
          if (
            effectiveSource &&
            effectiveSource !== 'all' &&
            nextRow.source !== effectiveSource
          ) {
            return;
          }
          if (effectiveUserId && nextRow.user_id !== effectiveUserId) return;

          setRows((prev) => {
            if (prev.some((r) => r.id === nextRow.id)) return prev;
            return [nextRow, ...prev];
          });
        }
      )
      .subscribe((status) => {
        setRealtimeActive(status === 'SUBSCRIBED');
      });

    return () => {
      void supabase.removeChannel(channel);
    };
  }, [
    fixedSource,
    lockedUserId,
    levelFilter,
    effectiveSource,
    effectiveUserId,
    onRealtimeInsert,
  ]);

  const handleCopyUserId = async (uid: string) => {
    try {
      await navigator.clipboard.writeText(uid);
      setCopiedId(uid);
      setTimeout(() => setCopiedId(null), 1500);
    } catch {
      addToast({ type: 'error', title: 'Clipboard unavailable' });
    }
  };

  const toggleExpand = (id: string) => {
    setExpandedIds((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  return (
    <div className="space-y-3.5">
      {/* Filter Toolbar */}
      <div className="rounded-[18px] bg-[var(--jx-surface)] border border-[var(--jx-border)] p-3.5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-1.5">
            {(['all', 'error', 'warn', 'info'] as LevelFilter[]).map((lvl) => {
              const active = levelFilter === lvl;
              return (
                <button
                  key={lvl}
                  type="button"
                  onClick={() => setLevelFilter(lvl)}
                  className={`min-h-[38px] px-3 rounded-xl text-xs font-medium capitalize border transition-colors ${
                    active
                      ? 'bg-[var(--jx-surface-2)] border-[var(--jx-accent)]/60 text-[var(--jx-accent)] font-semibold'
                      : 'bg-transparent border-[var(--jx-border)] text-[var(--jx-text-2)] hover:text-[var(--jx-text)]'
                  }`}
                >
                  {lvl}
                </button>
              );
            })}
          </div>

          <div className="flex items-center gap-2">
            <span
              className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border text-[11px] font-medium ${
                realtimeActive
                  ? 'bg-emerald-500/10 border-emerald-500/25 text-emerald-600 dark:text-emerald-400'
                  : 'bg-[var(--jx-surface-2)] border-[var(--jx-border)] text-[var(--jx-text-3)]'
              }`}
            >
              <Radio className="w-3 h-3" />
              <span>{realtimeActive ? 'Live' : 'Connecting'}</span>
            </span>

            <select
              aria-label="Date range filter"
              value={dateRange}
              onChange={(e) => setDateRange(e.target.value as DateRangeFilter)}
              className="min-h-[38px] rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] px-2.5 text-xs font-medium text-[var(--jx-text)] focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
            >
              <option value="24h">Last 24h</option>
              <option value="7d">Last 7 days</option>
              <option value="30d">Last 30 days</option>
              <option value="all">All time</option>
            </select>
          </div>
        </div>

        {(!fixedSource || lockedUserId === undefined) && (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            {!fixedSource && (
              <select
                aria-label="Log source filter"
                value={sourceFilter}
                onChange={(e) => setSourceFilter(e.target.value)}
                className="w-full min-h-[42px] rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] px-3 text-xs font-mono text-[var(--jx-text)] focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
              >
                {SOURCE_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
            )}

            {lockedUserId === undefined && (
              <div className="relative">
                <Search className="w-3.5 h-3.5 text-[var(--jx-text-3)] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={userIdInput}
                  onChange={(e) => setUserIdInput(e.target.value)}
                  placeholder="Filter by exact user UUID..."
                  aria-label="Filter by user UUID"
                  className="w-full min-h-[42px] rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] pl-9 pr-3 text-xs font-mono text-[var(--jx-text)] placeholder:text-[var(--jx-text-3)] focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
                />
              </div>
            )}
          </div>
        )}
      </div>

      {/* Error State */}
      {fetchError && (
        <div
          role="alert"
          className="rounded-2xl bg-rose-500/10 border border-rose-500/25 px-4 py-3 flex items-center gap-2 text-xs text-rose-500 dark:text-rose-400"
        >
          <AlertCircle className="w-4 h-4 shrink-0" />
          <span>{fetchError}</span>
        </div>
      )}

      {/* Feed List */}
      {loading ? (
        <div className="rounded-[18px] bg-[var(--jx-surface)] border border-[var(--jx-border)] p-8 flex items-center justify-center gap-2 text-xs text-[var(--jx-text-2)]">
          <Loader2 className="w-4 h-4 animate-spin text-[var(--jx-accent)]" />
          <span>Loading logs...</span>
        </div>
      ) : rows.length === 0 ? (
        <div className="rounded-[18px] bg-[var(--jx-surface)] border border-[var(--jx-border)] p-8 text-center text-xs text-[var(--jx-text-3)]">
          No logs match the current filters.
        </div>
      ) : (
        <div className="space-y-2">
          {rows.map((row) => {
            const isExpanded = Boolean(expandedIds[row.id]);
            const levelBadgeClass =
              row.level === 'error'
                ? 'bg-rose-500/15 text-rose-500 border-rose-500/25'
                : row.level === 'warn'
                  ? 'bg-amber-500/15 text-amber-500 border-amber-500/25'
                  : 'bg-sky-500/15 text-sky-400 border-sky-500/25';

            return (
              <article
                key={row.id}
                className="rounded-2xl bg-[var(--jx-surface)] border border-[var(--jx-border)] p-3.5 space-y-2"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-1.5 min-w-0">
                    <span
                      className={`px-2 py-0.5 rounded-md border text-[10px] font-mono font-semibold uppercase ${levelBadgeClass}`}
                    >
                      {row.level}
                    </span>
                    <span className="px-2 py-0.5 rounded-md bg-[var(--jx-surface-2)] border border-[var(--jx-border)] font-mono text-[11px] text-[var(--jx-text-2)]">
                      {row.source}
                    </span>
                    {row.app_version && (
                      <span className="font-mono text-[10px] text-[var(--jx-text-3)] tabular-nums">
                        v{row.app_version}
                      </span>
                    )}
                    {row.reviewed && (
                      <span className="px-2 py-0.5 rounded-md bg-emerald-500/10 border border-emerald-500/25 text-[10px] font-medium text-emerald-500">
                        Reviewed
                      </span>
                    )}
                  </div>

                  <span className="font-mono text-[11px] text-[var(--jx-text-3)] tabular-nums shrink-0">
                    {formatAdminTimestamp(row.created_at)}
                  </span>
                </div>

                <p className="text-sm text-[var(--jx-text)] leading-relaxed break-words">
                  {row.message}
                </p>

                <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                  <div className="flex items-center gap-1.5 min-w-0">
                    <span className="text-[11px] text-[var(--jx-text-3)]">User:</span>
                    <span className="font-mono text-[11px] text-[var(--jx-text-2)] tabular-nums">
                      {truncateUuid(row.user_id)}
                    </span>
                    {row.user_id && (
                      <button
                        type="button"
                        onClick={() => void handleCopyUserId(row.user_id!)}
                        aria-label="Copy full user ID"
                        className="min-h-[32px] min-w-[32px] rounded-lg bg-[var(--jx-surface-2)] border border-[var(--jx-border)] flex items-center justify-center text-[var(--jx-text-2)] hover:text-[var(--jx-text)]"
                      >
                        {copiedId === row.user_id ? (
                          <Check className="w-3 h-3 text-emerald-500" />
                        ) : (
                          <Copy className="w-3 h-3" />
                        )}
                      </button>
                    )}
                  </div>

                  {row.detail && (
                    <button
                      type="button"
                      onClick={() => toggleExpand(row.id)}
                      aria-expanded={isExpanded}
                      className="min-h-[34px] px-2.5 rounded-lg bg-[var(--jx-surface-2)] border border-[var(--jx-border)] text-[11px] font-medium text-[var(--jx-text-2)] hover:text-[var(--jx-text)] inline-flex items-center gap-1"
                    >
                      <span>{isExpanded ? 'Hide detail' : 'Inspect detail'}</span>
                      {isExpanded ? (
                        <ChevronUp className="w-3.5 h-3.5" />
                      ) : (
                        <ChevronDown className="w-3.5 h-3.5" />
                      )}
                    </button>
                  )}
                </div>

                {isExpanded && row.detail && (
                  <pre className="mt-2 rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] p-3 text-[11px] font-mono text-[var(--jx-text-2)] overflow-x-auto leading-relaxed">
                    {JSON.stringify(row.detail, null, 2)}
                  </pre>
                )}
              </article>
            );
          })}

          {hasMore && (
            <div className="pt-2 flex justify-center">
              <button
                type="button"
                onClick={() => void fetchLogs(rows.length, true)}
                disabled={loadingMore}
                className="min-h-[44px] px-5 rounded-xl bg-[var(--jx-surface)] border border-[var(--jx-border)] text-xs font-semibold text-[var(--jx-text)] hover:border-[var(--jx-accent)]/50 inline-flex items-center gap-2 disabled:opacity-60"
              >
                {loadingMore && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                <span>{loadingMore ? 'Loading...' : 'Load more'}</span>
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
