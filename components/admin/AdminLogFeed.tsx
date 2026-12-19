'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowUp,
  Check,
  CheckCheck,
  ChevronDown,
  ChevronUp,
  Copy,
  Download,
  Filter,
  Layers,
  Loader2,
  Radio,
  Search,
  X,
} from 'lucide-react';
import { getSupabaseClient } from '@/services/supabase';
import { useAppStore } from '@/store/useAppStore';
import {
  type AdminErrorLogRow,
  formatAdminTimestamp,
  truncateUuid,
} from '@/lib/admin/adminUtils';
import { buildCsv, shortId, timeAgo } from '@/lib/admin/format';
import {
  MAX_GROUP_EXPANDED_ROWS,
  MAX_IN_MEMORY_LOGS,
  extractLogCode,
  extractLogProvider,
  flushRealtimeBuffer,
  formatLogDetailText,
  groupDuplicateLogs,
  mergeLogsByCursor,
} from '@/lib/admin/logTools';
import type { LogJumpPreset } from './AdminOverviewTab';

const PAGE_SIZE = 100;
const REALTIME_FLUSH_MS = 1_000;
const VISIBLE_REFETCH_LIMIT = 50;
const BULK_CHUNK_SIZE = 100;

type LevelFilter = 'all' | 'error' | 'warn' | 'info';
type DateRangeFilter = '1h' | '24h' | '7d' | '30d' | 'all';

interface AdminLogFeedProps {
  fixedSource?: string;
  lockedUserId?: string;
  refreshSignal?: number;
  preset?: LogJumpPreset | null;
  onRealtimeInsert?: (row: AdminErrorLogRow) => void;
  onReviewedChanged?: () => void;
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

function levelBadgeClass(level: string): string {
  if (level === 'error') return 'bg-rose-500/15 text-rose-500 border-rose-500/25';
  if (level === 'warn') return 'bg-amber-500/15 text-amber-500 border-amber-500/25';
  return 'bg-sky-500/15 text-sky-400 border-sky-500/25';
}

export function AdminLogFeed({
  fixedSource,
  lockedUserId,
  refreshSignal = 0,
  preset = null,
  onRealtimeInsert,
  onReviewedChanged,
}: AdminLogFeedProps) {
  const addToast = useAppStore((s) => s.addToast);

  const [rows, setRows] = useState<AdminErrorLogRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [hasMore, setHasMore] = useState(false);
  const [fetchError, setFetchError] = useState('');
  const [realtimeState, setRealtimeState] = useState<'live' | 'paused' | 'connecting'>('connecting');
  const [pendingNewRows, setPendingNewRows] = useState<AdminErrorLogRow[]>([]);

  const [levelFilter, setLevelFilter] = useState<LevelFilter>('all');
  const [sourceFilter, setSourceFilter] = useState<string>(fixedSource || 'all');
  const [providerFilter, setProviderFilter] = useState<string>('all');
  const [codeFilter, setCodeFilter] = useState<string>('all');
  const [userIdInput, setUserIdInput] = useState<string>(lockedUserId || '');
  const [debouncedUserId, setDebouncedUserId] = useState<string>(lockedUserId || '');
  const [dateRange, setDateRange] = useState<DateRangeFilter>('7d');
  const [searchQuery, setSearchQuery] = useState('');
  const [unreviewedOnly, setUnreviewedOnly] = useState(false);
  const [groupDupes, setGroupDupes] = useState(true);

  const [expandedIds, setExpandedIds] = useState<Record<string, boolean>>({});
  const [expandedGroupKeys, setExpandedGroupKeys] = useState<Record<string, boolean>>({});
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [copiedDetailId, setCopiedDetailId] = useState<string | null>(null);
  const [markingId, setMarkingId] = useState<string | null>(null);
  const [bulkModalOpen, setBulkModalOpen] = useState(false);
  const [bulkWorking, setBulkWorking] = useState(false);

  const rtBufferRef = useRef<AdminErrorLogRow[]>([]);
  const rtFlushTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const hasLoadedMoreRef = useRef(false);
  const cursorRef = useRef<string | null>(null);
  const lastPresetNonceRef = useRef<number | null>(null);
  const isPageHiddenRef = useRef(false);
  const onRealtimeInsertRef = useRef(onRealtimeInsert);

  useEffect(() => {
    onRealtimeInsertRef.current = onRealtimeInsert;
  }, [onRealtimeInsert]);

  // Apply deep-link preset when nonce changes
  useEffect(() => {
    if (!preset || preset.nonce === lastPresetNonceRef.current) return;
    lastPresetNonceRef.current = preset.nonce;
    Promise.resolve().then(() => {
      if (!fixedSource && preset.source !== undefined) setSourceFilter(preset.source || 'all');
      if (lockedUserId === undefined && preset.userId !== undefined) {
        setUserIdInput(preset.userId);
        setDebouncedUserId(preset.userId.trim());
      }
      if (preset.provider !== undefined) setProviderFilter(preset.provider || 'all');
      if (preset.code !== undefined) setCodeFilter(preset.code || 'all');
    });
  }, [preset, fixedSource, lockedUserId]);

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
    const hours =
      range === '1h' ? 1 : range === '24h' ? 24 : range === '7d' ? 24 * 7 : 24 * 30;
    return new Date(Date.now() - hours * 60 * 60 * 1000).toISOString();
  }, []);

  const buildBaseQuery = useCallback(
    (limitCount: number) => {
      const supabase = getSupabaseClient();
      if (!supabase) return null;

      let query = supabase
        .from('app_error_logs')
        .select('*')
        .order('created_at', { ascending: false })
        .limit(limitCount);

      if (levelFilter !== 'all') query = query.eq('level', levelFilter);
      if (effectiveSource && effectiveSource !== 'all') query = query.eq('source', effectiveSource);
      if (effectiveUserId) query = query.eq('user_id', effectiveUserId);
      if (unreviewedOnly) query = query.or('reviewed.is.null,reviewed.eq.false');

      const cutoff = getCutoffIso(dateRange);
      if (cutoff) query = query.gte('created_at', cutoff);
      return query;
    },
    [levelFilter, effectiveSource, effectiveUserId, unreviewedOnly, dateRange, getCutoffIso]
  );

  const fetchLogs = useCallback(
    async (mode: 'reset' | 'more' | 'gap') => {
      const limitCount = mode === 'gap' ? VISIBLE_REFETCH_LIMIT : PAGE_SIZE;
      let query = buildBaseQuery(limitCount);
      if (!query) {
        setFetchError('Supabase client unavailable.');
        setLoading(false);
        return;
      }

      if (mode === 'more') {
        if (!cursorRef.current) return;
        query = query.lt('created_at', cursorRef.current);
        setLoadingMore(true);
      } else if (mode === 'reset') {
        setLoading(true);
        hasLoadedMoreRef.current = false;
      }
      if (mode !== 'gap') setFetchError('');

      try {
        const { data, error } = await query;
        if (error) {
          if (mode !== 'gap') {
            setFetchError(error.message || 'Could not load error logs.');
          }
          return;
        }

        const fetched = (data ?? []) as AdminErrorLogRow[];
        if (mode === 'reset') {
          setRows(fetched);
          cursorRef.current = fetched.length > 0 ? fetched[fetched.length - 1].created_at : null;
          setHasMore(fetched.length === PAGE_SIZE);
          setPendingNewRows([]);
        } else if (mode === 'more') {
          hasLoadedMoreRef.current = true;
          if (fetched.length > 0) {
            cursorRef.current = fetched[fetched.length - 1].created_at;
          }
          setHasMore(fetched.length === PAGE_SIZE);
          setRows((prev) => mergeLogsByCursor(prev, fetched));
        } else {
          setRows((prev) => flushRealtimeBuffer(prev, fetched, hasLoadedMoreRef.current).rows);
        }
      } catch (err) {
        if (mode !== 'gap') {
          setFetchError(err instanceof Error ? err.message : 'Unexpected failure loading logs.');
        }
      } finally {
        setLoading(false);
        setLoadingMore(false);
      }
    },
    [buildBaseQuery]
  );

  useEffect(() => {
    let active = true;
    Promise.resolve().then(() => {
      if (active) void fetchLogs('reset');
    });
    return () => {
      active = false;
    };
  }, [fetchLogs, refreshSignal]);

  const flushBufferedRealtime = useCallback(() => {
    rtFlushTimerRef.current = null;
    const batch = rtBufferRef.current;
    if (batch.length === 0) return;
    rtBufferRef.current = [];

    const scrolledDown =
      !lockedUserId && typeof window !== 'undefined' && window.scrollY > 180;

    if (scrolledDown) {
      setPendingNewRows((prev) => {
        const seen = new Set(prev.map((r) => r.id));
        const next = [...batch.filter((r) => !seen.has(r.id)), ...prev];
        return next.slice(0, MAX_IN_MEMORY_LOGS);
      });
    } else {
      setRows((prev) => flushRealtimeBuffer(prev, batch, hasLoadedMoreRef.current).rows);
    }
  }, [lockedUserId]);

  const matchesServerFilters = useCallback(
    (row: AdminErrorLogRow): boolean => {
      if (levelFilter !== 'all' && row.level !== levelFilter) return false;
      if (effectiveSource && effectiveSource !== 'all' && row.source !== effectiveSource) {
        return false;
      }
      if (effectiveUserId && row.user_id !== effectiveUserId) return false;
      if (unreviewedOnly && row.reviewed === true) return false;
      return true;
    },
    [levelFilter, effectiveSource, effectiveUserId, unreviewedOnly]
  );

  // Realtime INSERT subscription — paused when document.hidden, refetches 50 on visible
  useEffect(() => {
    const supabase = getSupabaseClient();
    if (!supabase) return;

    let channel: ReturnType<typeof supabase.channel> | null = null;
    let disposed = false;

    const subscribe = () => {
      if (disposed || channel) return;
      const channelName = `admin-error-logs-${fixedSource || 'all'}-${lockedUserId || 'all'}`;
      channel = supabase
        .channel(channelName)
        .on(
          'postgres_changes',
          { event: 'INSERT', schema: 'public', table: 'app_error_logs' },
          (payload) => {
            const nextRow = payload.new as AdminErrorLogRow;
            if (!nextRow?.id) return;
            onRealtimeInsertRef.current?.(nextRow);
            if (!matchesServerFilters(nextRow)) return;

            rtBufferRef.current.push(nextRow);
            if (rtFlushTimerRef.current === null) {
              rtFlushTimerRef.current = setTimeout(flushBufferedRealtime, REALTIME_FLUSH_MS);
            }
          }
        )
        .subscribe((status) => {
          if (disposed) return;
          setRealtimeState(status === 'SUBSCRIBED' ? 'live' : 'connecting');
        });
    };

    const unsubscribe = () => {
      if (channel) {
        void supabase.removeChannel(channel);
        channel = null;
      }
      if (rtFlushTimerRef.current !== null) {
        clearTimeout(rtFlushTimerRef.current);
        rtFlushTimerRef.current = null;
      }
      rtBufferRef.current = [];
    };

    const onVis = () => {
      isPageHiddenRef.current = document.hidden;
      if (document.hidden) {
        unsubscribe();
        setRealtimeState('paused');
      } else {
        subscribe();
        void fetchLogs('gap');
      }
    };

    isPageHiddenRef.current = typeof document !== 'undefined' ? document.hidden : false;
    if (isPageHiddenRef.current) {
      Promise.resolve().then(() => {
        if (!disposed) setRealtimeState('paused');
      });
    } else {
      subscribe();
    }

    document.addEventListener('visibilitychange', onVis);
    return () => {
      disposed = true;
      document.removeEventListener('visibilitychange', onVis);
      unsubscribe();
    };
  }, [fixedSource, lockedUserId, matchesServerFilters, flushBufferedRealtime, fetchLogs]);

  // Client-derived filter options
  const providerOptions = useMemo(() => {
    const set = new Set<string>();
    if (providerFilter !== 'all') set.add(providerFilter);
    for (const r of rows) {
      const p = extractLogProvider(r);
      if (p) set.add(p);
    }
    return [...set].sort();
  }, [rows, providerFilter]);

  const codeOptions = useMemo(() => {
    const set = new Set<string>();
    if (codeFilter !== 'all') set.add(codeFilter);
    for (const r of rows) {
      const c = extractLogCode(r);
      if (c) set.add(c);
    }
    return [...set].sort();
  }, [rows, codeFilter]);

  // Client-side filtering (provider, code, free-text search)
  const visibleRows = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return rows.filter((row) => {
      if (providerFilter !== 'all' && extractLogProvider(row) !== providerFilter.toLowerCase()) {
        return false;
      }
      if (codeFilter !== 'all' && extractLogCode(row) !== codeFilter) {
        return false;
      }
      if (q) {
        const code = extractLogCode(row).toLowerCase();
        const msg = (row.message || '').toLowerCase();
        const src = (row.source || '').toLowerCase();
        if (!msg.includes(q) && !code.includes(q) && !src.includes(q)) return false;
      }
      return true;
    });
  }, [rows, providerFilter, codeFilter, searchQuery]);

  const groupedEntries = useMemo(
    () => (groupDupes ? groupDuplicateLogs(visibleRows) : []),
    [groupDupes, visibleRows]
  );

  const visibleUnreviewedIds = useMemo(
    () => visibleRows.filter((r) => !r.reviewed).map((r) => r.id),
    [visibleRows]
  );

  const handleApplyPendingNew = () => {
    const pending = pendingNewRows;
    setPendingNewRows([]);
    setRows((prev) => flushRealtimeBuffer(prev, pending, hasLoadedMoreRef.current).rows);
    if (typeof window !== 'undefined') {
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }
  };

  const handleCopyUserId = async (uid: string) => {
    try {
      await navigator.clipboard.writeText(uid);
      setCopiedId(uid);
      setTimeout(() => setCopiedId(null), 1500);
    } catch {
      addToast({ type: 'error', title: 'Clipboard unavailable' });
    }
  };

  const handleCopyDetail = async (row: AdminErrorLogRow) => {
    try {
      await navigator.clipboard.writeText(formatLogDetailText(row));
      setCopiedDetailId(row.id);
      setTimeout(() => setCopiedDetailId(null), 1500);
      addToast({ type: 'success', title: 'Copied log detail' });
    } catch {
      addToast({ type: 'error', title: 'Clipboard unavailable' });
    }
  };

  const handleShowSimilar = (row: AdminErrorLogRow) => {
    const code = extractLogCode(row);
    if (code) {
      setCodeFilter(code);
    } else {
      setSearchQuery((row.message || '').slice(0, 40));
    }
  };

  const handleMarkOneReviewed = async (id: string) => {
    const supabase = getSupabaseClient();
    if (!supabase || markingId) return;
    setMarkingId(id);
    try {
      const { error } = await supabase
        .from('app_error_logs')
        .update({ reviewed: true })
        .eq('id', id);
      if (error) {
        const missingCol = error.code === '42703' || /reviewed/i.test(error.message || '');
        addToast({
          type: 'warning',
          title: missingCol ? 'Reviewed column missing' : 'Could not mark reviewed',
          message: error.message,
        });
        return;
      }
      setRows((prev) => prev.map((r) => (r.id === id ? { ...r, reviewed: true } : r)));
      onReviewedChanged?.();
    } finally {
      setMarkingId(null);
    }
  };

  const handleBulkMarkReviewed = async () => {
    const supabase = getSupabaseClient();
    if (!supabase || bulkWorking || visibleUnreviewedIds.length === 0) return;
    setBulkWorking(true);
    try {
      const idsToUpdate = visibleUnreviewedIds.slice(0, 1000);
      const updatedSet = new Set<string>();
      for (let i = 0; i < idsToUpdate.length; i += BULK_CHUNK_SIZE) {
        const chunk = idsToUpdate.slice(i, i + BULK_CHUNK_SIZE);
        const { error } = await supabase
          .from('app_error_logs')
          .update({ reviewed: true })
          .in('id', chunk);
        if (error) {
          const missingCol = error.code === '42703' || /reviewed/i.test(error.message || '');
          addToast({
            type: 'warning',
            title: missingCol ? 'Reviewed column missing' : 'Bulk update failed',
            message: error.message,
          });
          return;
        }
        chunk.forEach((id) => updatedSet.add(id));
      }
      setRows((prev) => prev.map((r) => (updatedSet.has(r.id) ? { ...r, reviewed: true } : r)));
      setBulkModalOpen(false);
      onReviewedChanged?.();
      addToast({ type: 'success', title: `Marked ${updatedSet.size} logs as reviewed` });
    } finally {
      setBulkWorking(false);
    }
  };

  const handleExportCsv = () => {
    if (visibleRows.length === 0) {
      addToast({ type: 'info', title: 'No logs to export' });
      return;
    }
    const csv = buildCsv(
      visibleRows,
      [
        { header: 'created_at', value: (r) => r.created_at },
        { header: 'level', value: (r) => r.level },
        { header: 'source', value: (r) => r.source },
        { header: 'code', value: (r) => extractLogCode(r) },
        { header: 'provider', value: (r) => extractLogProvider(r) },
        { header: 'user_id', value: (r) => shortId(r.user_id) },
        { header: 'reviewed', value: (r) => Boolean(r.reviewed) },
        { header: 'app_version', value: (r) => r.app_version ?? '' },
        { header: 'message', value: (r) => r.message },
      ],
      1000
    );
    const dateStr = new Date().toISOString().slice(0, 10);
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `jexra-logs-${dateStr}.csv`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
    addToast({
      type: 'success',
      title: `Exported ${Math.min(visibleRows.length, 1000)} logs`,
    });
  };

  const hasActiveClientFilters =
    providerFilter !== 'all' || codeFilter !== 'all' || searchQuery.trim() !== '' || unreviewedOnly;

  const renderLogCard = (row: AdminErrorLogRow, nested = false) => {
    const isExpanded = Boolean(expandedIds[row.id]);
    const code = extractLogCode(row);
    const provider = extractLogProvider(row);

    return (
      <article
        key={row.id}
        className={`rounded-2xl border p-3.5 space-y-2 ${
          nested
            ? 'bg-[var(--jx-surface-2)]/60 border-[var(--jx-border)]'
            : 'bg-[var(--jx-surface)] border-[var(--jx-border)]'
        }`}
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-1.5 min-w-0">
            <span
              className={`px-2 py-0.5 rounded-md border text-[10px] font-mono font-semibold uppercase ${levelBadgeClass(
                row.level
              )}`}
            >
              {row.level}
            </span>
            <span className="px-2 py-0.5 rounded-md bg-[var(--jx-surface-2)] border border-[var(--jx-border)] font-mono text-[11px] text-[var(--jx-text-2)]">
              {row.source}
            </span>
            {code && (
              <span className="px-2 py-0.5 rounded-md bg-rose-500/10 border border-rose-500/25 font-mono text-[10px] text-rose-500">
                {code}
              </span>
            )}
            {provider && (
              <span className="px-2 py-0.5 rounded-md bg-[var(--jx-accent)]/10 border border-[var(--jx-accent)]/25 font-mono text-[10px] text-[var(--jx-accent)]">
                {provider}
              </span>
            )}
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

          <div className="flex flex-wrap items-center gap-1.5">
            {!row.reviewed && (
              <button
                type="button"
                disabled={markingId === row.id}
                onClick={() => void handleMarkOneReviewed(row.id)}
                className="min-h-[34px] px-2.5 rounded-lg bg-emerald-500/10 border border-emerald-500/25 text-[11px] font-medium text-emerald-600 dark:text-emerald-400 inline-flex items-center gap-1 disabled:opacity-50"
              >
                <Check className="w-3 h-3" />
                <span>Mark reviewed</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => handleShowSimilar(row)}
              className="min-h-[34px] px-2.5 rounded-lg bg-[var(--jx-surface-2)] border border-[var(--jx-border)] text-[11px] font-medium text-[var(--jx-text-2)] hover:text-[var(--jx-text)] inline-flex items-center gap-1"
            >
              <Filter className="w-3 h-3" />
              <span>Show similar</span>
            </button>
            <button
              type="button"
              onClick={() => void handleCopyDetail(row)}
              aria-label="Copy log detail"
              className="min-h-[34px] px-2.5 rounded-lg bg-[var(--jx-surface-2)] border border-[var(--jx-border)] text-[11px] font-medium text-[var(--jx-text-2)] hover:text-[var(--jx-text)] inline-flex items-center gap-1"
            >
              {copiedDetailId === row.id ? (
                <Check className="w-3 h-3 text-emerald-500" />
              ) : (
                <Copy className="w-3 h-3" />
              )}
              <span>Copy</span>
            </button>
            {row.detail && (
              <button
                type="button"
                onClick={() => setExpandedIds((p) => ({ ...p, [row.id]: !p[row.id] }))}
                aria-expanded={isExpanded}
                className="min-h-[34px] px-2.5 rounded-lg bg-[var(--jx-surface-2)] border border-[var(--jx-border)] text-[11px] font-medium text-[var(--jx-text-2)] hover:text-[var(--jx-text)] inline-flex items-center gap-1"
              >
                <span>{isExpanded ? 'Hide' : 'Detail'}</span>
                {isExpanded ? (
                  <ChevronUp className="w-3.5 h-3.5" />
                ) : (
                  <ChevronDown className="w-3.5 h-3.5" />
                )}
              </button>
            )}
          </div>
        </div>

        {isExpanded && row.detail && (
          <pre className="mt-2 rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] p-3 text-[11px] font-mono text-[var(--jx-text-2)] overflow-x-auto leading-relaxed">
            {JSON.stringify(row.detail, null, 2)}
          </pre>
        )}
      </article>
    );
  };

  return (
    <div className="space-y-3.5">
      {/* Floating "N new" pill when scrolled away from top */}
      {pendingNewRows.length > 0 && (
        <div className="sticky top-2 z-20 flex justify-center">
          <button
            type="button"
            onClick={handleApplyPendingNew}
            className="min-h-[40px] px-4 rounded-full bg-[var(--jx-accent)] text-white text-xs font-semibold shadow-lg inline-flex items-center gap-1.5"
          >
            <ArrowUp className="w-3.5 h-3.5" />
            <span className="tabular-nums">{pendingNewRows.length} new</span>
          </button>
        </div>
      )}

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
                  className={`min-h-[38px] px-3 rounded-xl text-xs font-medium capitalize border transition-colors motion-reduce:transition-none ${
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

          <div className="flex flex-wrap items-center gap-2">
            <span
              className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border text-[11px] font-medium ${
                realtimeState === 'live'
                  ? 'bg-emerald-500/10 border-emerald-500/25 text-emerald-600 dark:text-emerald-400'
                  : 'bg-[var(--jx-surface-2)] border-[var(--jx-border)] text-[var(--jx-text-3)]'
              }`}
            >
              <Radio className="w-3 h-3" />
              <span>
                {realtimeState === 'live'
                  ? 'Live'
                  : realtimeState === 'paused'
                    ? 'Paused'
                    : 'Connecting'}
              </span>
            </span>

            <select
              aria-label="Date range filter"
              value={dateRange}
              onChange={(e) => setDateRange(e.target.value as DateRangeFilter)}
              className="min-h-[38px] rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] px-2.5 text-xs font-medium text-[var(--jx-text)] focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
            >
              <option value="1h">Last 1h</option>
              <option value="24h">Last 24h</option>
              <option value="7d">Last 7 days</option>
              <option value="30d">Last 30 days</option>
              <option value="all">All time</option>
            </select>
          </div>
        </div>

        {/* Search + source + provider + code + UUID */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-[var(--jx-text-3)] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="search"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search message or code..."
              aria-label="Search logs"
              className="w-full min-h-[42px] rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] pl-9 pr-3 text-xs text-[var(--jx-text)] placeholder:text-[var(--jx-text-3)] focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
            />
          </div>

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
            <input
              type="text"
              value={userIdInput}
              onChange={(e) => setUserIdInput(e.target.value)}
              placeholder="Exact user UUID..."
              aria-label="Filter by user UUID"
              className="w-full min-h-[42px] rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] px-3 text-xs font-mono text-[var(--jx-text)] placeholder:text-[var(--jx-text-3)] focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
            />
          )}

          <select
            aria-label="Provider filter"
            value={providerFilter}
            onChange={(e) => setProviderFilter(e.target.value)}
            className="w-full min-h-[42px] rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] px-3 text-xs font-mono text-[var(--jx-text)] focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
          >
            <option value="all">All providers</option>
            {providerOptions.map((p) => (
              <option key={p} value={p}>
                {p}
              </option>
            ))}
          </select>

          <select
            aria-label="Error code filter"
            value={codeFilter}
            onChange={(e) => setCodeFilter(e.target.value)}
            className="w-full min-h-[42px] rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] px-3 text-xs font-mono text-[var(--jx-text)] focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
          >
            <option value="all">All error codes</option>
            {codeOptions.map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </select>
        </div>

        {/* Toggles + actions row */}
        <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-[var(--jx-border)]">
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              aria-pressed={groupDupes}
              onClick={() => setGroupDupes((v) => !v)}
              className={`min-h-[36px] px-3 rounded-xl border text-xs font-medium inline-flex items-center gap-1.5 ${
                groupDupes
                  ? 'bg-[var(--jx-accent)]/15 border-[var(--jx-accent)]/40 text-[var(--jx-accent)]'
                  : 'bg-transparent border-[var(--jx-border)] text-[var(--jx-text-2)]'
              }`}
            >
              <Layers className="w-3.5 h-3.5" />
              <span>Group duplicates</span>
            </button>

            <button
              type="button"
              aria-pressed={unreviewedOnly}
              onClick={() => setUnreviewedOnly((v) => !v)}
              className={`min-h-[36px] px-3 rounded-xl border text-xs font-medium inline-flex items-center gap-1.5 ${
                unreviewedOnly
                  ? 'bg-rose-500/15 border-rose-500/35 text-rose-500'
                  : 'bg-transparent border-[var(--jx-border)] text-[var(--jx-text-2)]'
              }`}
            >
              <span>Unreviewed only</span>
            </button>

            {hasActiveClientFilters && (
              <button
                type="button"
                onClick={() => {
                  setProviderFilter('all');
                  setCodeFilter('all');
                  setSearchQuery('');
                  setUnreviewedOnly(false);
                }}
                className="min-h-[36px] px-2.5 rounded-xl text-xs text-[var(--jx-text-3)] hover:text-[var(--jx-text)] inline-flex items-center gap-1"
              >
                <X className="w-3.5 h-3.5" />
                <span>Clear filters</span>
              </button>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={visibleUnreviewedIds.length === 0}
              onClick={() => setBulkModalOpen(true)}
              className="min-h-[36px] px-3 rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] text-xs font-medium text-[var(--jx-text)] hover:border-[var(--jx-accent)]/50 inline-flex items-center gap-1.5 disabled:opacity-50"
            >
              <CheckCheck className="w-3.5 h-3.5 text-emerald-500" />
              <span>Mark visible reviewed ({visibleUnreviewedIds.length})</span>
            </button>

            <button
              type="button"
              onClick={handleExportCsv}
              className="min-h-[36px] px-3 rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] text-xs font-medium text-[var(--jx-text)] hover:border-[var(--jx-accent)]/50 inline-flex items-center gap-1.5"
            >
              <Download className="w-3.5 h-3.5" />
              <span>Export CSV</span>
            </button>
          </div>
        </div>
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
      ) : visibleRows.length === 0 ? (
        <div className="rounded-[18px] bg-[var(--jx-surface)] border border-[var(--jx-border)] p-8 text-center text-xs text-[var(--jx-text-3)]">
          No logs match the current filters.
        </div>
      ) : (
        <div className="space-y-2">
          {groupDupes
            ? groupedEntries.map((group) => {
                if (group.count === 1) {
                  return renderLogCard(group.latest);
                }
                const expanded = Boolean(expandedGroupKeys[group.key]);
                return (
                  <div
                    key={group.key}
                    className="rounded-2xl bg-[var(--jx-surface)] border border-[var(--jx-border)] p-3.5 space-y-2.5"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-1.5 min-w-0">
                        <span className="px-2 py-0.5 rounded-md bg-[var(--jx-accent)]/15 border border-[var(--jx-accent)]/35 font-mono text-[11px] font-bold text-[var(--jx-accent)] tabular-nums">
                          ×{group.count}
                        </span>
                        <span
                          className={`px-2 py-0.5 rounded-md border text-[10px] font-mono font-semibold uppercase ${levelBadgeClass(
                            group.latest.level
                          )}`}
                        >
                          {group.latest.level}
                        </span>
                        <span className="px-2 py-0.5 rounded-md bg-[var(--jx-surface-2)] border border-[var(--jx-border)] font-mono text-[11px] text-[var(--jx-text-2)]">
                          {group.latest.source}
                        </span>
                        {extractLogCode(group.latest) && (
                          <span className="px-2 py-0.5 rounded-md bg-rose-500/10 border border-rose-500/25 font-mono text-[10px] text-rose-500">
                            {extractLogCode(group.latest)}
                          </span>
                        )}
                      </div>
                      <span className="text-[11px] font-mono text-[var(--jx-text-3)] tabular-nums">
                        {timeAgo(group.firstSeen)} → {timeAgo(group.lastSeen)}
                      </span>
                    </div>

                    <p className="text-sm text-[var(--jx-text)] leading-relaxed break-words">
                      {group.latest.message}
                    </p>

                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <button
                        type="button"
                        onClick={() => handleShowSimilar(group.latest)}
                        className="min-h-[34px] px-2.5 rounded-lg bg-[var(--jx-surface-2)] border border-[var(--jx-border)] text-[11px] font-medium text-[var(--jx-text-2)] hover:text-[var(--jx-text)] inline-flex items-center gap-1"
                      >
                        <Filter className="w-3 h-3" />
                        <span>Show similar</span>
                      </button>

                      <button
                        type="button"
                        aria-expanded={expanded}
                        onClick={() =>
                          setExpandedGroupKeys((prev) => ({
                            ...prev,
                            [group.key]: !prev[group.key],
                          }))
                        }
                        className="min-h-[34px] px-3 rounded-lg bg-[var(--jx-surface-2)] border border-[var(--jx-border)] text-[11px] font-semibold text-[var(--jx-text)] inline-flex items-center gap-1"
                      >
                        <span>
                          {expanded
                            ? 'Hide occurrences'
                            : `Show up to ${Math.min(group.rows.length, MAX_GROUP_EXPANDED_ROWS)} of ${group.count}`}
                        </span>
                        {expanded ? (
                          <ChevronUp className="w-3.5 h-3.5" />
                        ) : (
                          <ChevronDown className="w-3.5 h-3.5" />
                        )}
                      </button>
                    </div>

                    {expanded && (
                      <div className="space-y-2 pt-2 border-t border-[var(--jx-border)]">
                        {group.rows.map((r) => renderLogCard(r, true))}
                      </div>
                    )}
                  </div>
                );
              })
            : visibleRows.map((row) => renderLogCard(row))}

          {hasMore && (
            <div className="pt-2 flex justify-center">
              <button
                type="button"
                onClick={() => void fetchLogs('more')}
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

      {/* Bulk mark reviewed confirm dialog */}
      {bulkModalOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Confirm marking visible logs reviewed"
          className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-center justify-center p-4"
          onClick={() => !bulkWorking && setBulkModalOpen(false)}
          onKeyDown={(e) => {
            if (e.key === 'Escape' && !bulkWorking) setBulkModalOpen(false);
          }}
        >
          <div
            className="w-full max-w-sm rounded-[20px] bg-[var(--jx-surface)] border border-[var(--jx-border)] p-5 space-y-4 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="space-y-1.5">
              <h3 className="text-base font-display font-bold text-[var(--jx-text)]">
                Mark visible logs as reviewed?
              </h3>
              <p className="text-xs text-[var(--jx-text-2)] leading-relaxed">
                This will mark <strong>{visibleUnreviewedIds.length}</strong> currently loaded unreviewed log(s) as reviewed in batches of {BULK_CHUNK_SIZE}.
              </p>
            </div>
            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                disabled={bulkWorking}
                onClick={() => setBulkModalOpen(false)}
                className="min-h-[44px] px-4 rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] text-xs font-semibold text-[var(--jx-text)]"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={bulkWorking}
                onClick={() => void handleBulkMarkReviewed()}
                className="min-h-[44px] px-4 rounded-xl bg-[var(--jx-accent)] text-white text-xs font-semibold inline-flex items-center gap-1.5 disabled:opacity-60"
              >
                {bulkWorking && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                <span>Confirm</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
