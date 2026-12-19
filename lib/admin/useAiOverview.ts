'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { getSupabaseClient } from '@/services/supabase';
import {
  type AdminErrorClass,
  type AiOverview,
  fetchAiOverview,
} from './aiStats';

const POLL_INTERVAL_MS = 30_000;
const REALTIME_DEBOUNCE_MS = 8_000;
const MAX_BACKOFF_MS = 120_000;

export interface UseAiOverviewState {
  data: AiOverview | null;
  loading: boolean;
  refreshing: boolean;
  errorReason: AdminErrorClass | null;
  errorMessage: string;
  lastUpdated: number | null;
  isLive: boolean;
  isPaused: boolean;
  refresh: () => void;
}

/**
 * Polls `get_admin_ai_overview(hours)` every 30 s while `active` and tab visible,
 * keeps stale data while refreshing, backs off up to 2 min on errors, and nudges
 * refresh at most once per 8 s on realtime INSERTs into `app_usage_events`.
 */
export function useAiOverview(
  hours: number,
  active: boolean,
  enableRealtime = true
): UseAiOverviewState {
  const [data, setData] = useState<AiOverview | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [errorReason, setErrorReason] = useState<AdminErrorClass | null>(null);
  const [errorMessage, setErrorMessage] = useState('');
  const [lastUpdated, setLastUpdated] = useState<number | null>(null);
  const [isPaused, setIsPaused] = useState(false);
  const [realtimeOk, setRealtimeOk] = useState(false);

  const reqIdRef = useRef(0);
  const mountedRef = useRef(true);
  const activeRef = useRef(active);
  const hoursRef = useRef(hours);
  const hasDataRef = useRef(false);
  const failureCountRef = useRef(0);
  const setupMissingRef = useRef(false);

  const pollTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const rtDebounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastRtFetchRef = useRef(0);

  useEffect(() => {
    activeRef.current = active;
  }, [active]);

  useEffect(() => {
    hoursRef.current = hours;
  }, [hours]);

  const clearTimers = useCallback(() => {
    if (pollTimerRef.current !== null) {
      clearTimeout(pollTimerRef.current);
      pollTimerRef.current = null;
    }
    if (rtDebounceRef.current !== null) {
      clearTimeout(rtDebounceRef.current);
      rtDebounceRef.current = null;
    }
  }, []);

  const isHiddenOrOffline = useCallback(() => {
    if (typeof document !== 'undefined' && document.hidden) return true;
    if (typeof navigator !== 'undefined' && !navigator.onLine) return true;
    return false;
  }, []);

  const runFetch = useCallback(
    async (isManual = false) => {
      const id = ++reqIdRef.current;
      if (hasDataRef.current) {
        setRefreshing(true);
      } else {
        setLoading(true);
      }

      const res = await fetchAiOverview(hoursRef.current);
      if (!mountedRef.current || id !== reqIdRef.current) return;

      if (res.ok) {
        failureCountRef.current = 0;
        setupMissingRef.current = false;
        hasDataRef.current = true;
        setData(res.data);
        setErrorReason(null);
        setErrorMessage('');
        setLastUpdated(Date.now());
      } else {
        failureCountRef.current += 1;
        if (res.reason === 'not-setup' || res.reason === 'not-authorized') {
          setupMissingRef.current = true;
        }
        setErrorReason(res.reason);
        setErrorMessage(res.message);
        if (isManual) setLastUpdated((v) => v);
      }
      setLoading(false);
      setRefreshing(false);
    },
    []
  );

  const scheduleRef = useRef<(immediate?: boolean) => void>(() => {});

  const scheduleNextPoll = useCallback(
    (immediate = false) => {
      if (pollTimerRef.current !== null) {
        clearTimeout(pollTimerRef.current);
        pollTimerRef.current = null;
      }
      if (!activeRef.current || isHiddenOrOffline() || setupMissingRef.current) {
        setIsPaused(isHiddenOrOffline() || !activeRef.current);
        return;
      }
      setIsPaused(false);
      const delay = immediate
        ? 0
        : failureCountRef.current > 0
          ? Math.min(MAX_BACKOFF_MS, POLL_INTERVAL_MS * Math.pow(2, failureCountRef.current))
          : POLL_INTERVAL_MS;

      pollTimerRef.current = setTimeout(() => {
        pollTimerRef.current = null;
        if (!mountedRef.current || !activeRef.current || isHiddenOrOffline()) {
          setIsPaused(true);
          return;
        }
        void runFetch(false).finally(() => {
          if (mountedRef.current && activeRef.current && !isHiddenOrOffline() && !setupMissingRef.current) {
            scheduleRef.current(false);
          }
        });
      }, delay);
    },
    [isHiddenOrOffline, runFetch]
  );

  useEffect(() => {
    scheduleRef.current = scheduleNextPoll;
  }, [scheduleNextPoll]);

  const refresh = useCallback(() => {
    setupMissingRef.current = false;
    failureCountRef.current = 0;
    void runFetch(true).finally(() => {
      if (mountedRef.current && activeRef.current && !isHiddenOrOffline() && !setupMissingRef.current) {
        scheduleNextPoll(false);
      }
    });
  }, [isHiddenOrOffline, runFetch, scheduleNextPoll]);

  // Trigger fetch & polling when tab becomes active or hours changes
  useEffect(() => {
    mountedRef.current = true;
    if (!active) {
      clearTimers();
      Promise.resolve().then(() => {
        if (mountedRef.current) setIsPaused(true);
      });
      return;
    }
    setupMissingRef.current = false;
    const kick = setTimeout(() => {
      scheduleNextPoll(true);
    }, 0);
    return () => {
      clearTimeout(kick);
      clearTimers();
    };
  }, [active, hours, clearTimers, scheduleNextPoll]);

  // Pause/resume on visibility & online changes
  useEffect(() => {
    const onVis = () => {
      if (!activeRef.current) return;
      if (document.hidden) {
        clearTimers();
        setIsPaused(true);
      } else {
        scheduleNextPoll(true);
      }
    };
    const onOnline = () => {
      if (activeRef.current) scheduleNextPoll(true);
    };
    const onOffline = () => {
      clearTimers();
      setIsPaused(true);
    };
    document.addEventListener('visibilitychange', onVis);
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    return () => {
      document.removeEventListener('visibilitychange', onVis);
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, [clearTimers, scheduleNextPoll]);

  // Optional realtime nudge (single shared channel per hook mount, removed on hidden/unmount)
  useEffect(() => {
    if (!active || !enableRealtime || isPaused || errorReason === 'not-setup' || errorReason === 'not-authorized') {
      Promise.resolve().then(() => {
        if (mountedRef.current) setRealtimeOk(false);
      });
      return;
    }
    const supabase = getSupabaseClient();
    if (!supabase) return;

    const channel = supabase
      .channel(`admin-ai-usage-${hours}`)
      .on(
        'postgres_changes',
        { event: 'INSERT', schema: 'public', table: 'app_usage_events' },
        () => {
          if (!mountedRef.current || !activeRef.current || isHiddenOrOffline()) return;
          const elapsed = Date.now() - lastRtFetchRef.current;
          if (elapsed >= REALTIME_DEBOUNCE_MS) {
            lastRtFetchRef.current = Date.now();
            void runFetch(false);
          } else if (rtDebounceRef.current === null) {
            rtDebounceRef.current = setTimeout(() => {
              rtDebounceRef.current = null;
              if (!mountedRef.current || !activeRef.current || isHiddenOrOffline()) return;
              lastRtFetchRef.current = Date.now();
              void runFetch(false);
            }, REALTIME_DEBOUNCE_MS - elapsed);
          }
        }
      )
      .subscribe((status) => {
        if (mountedRef.current) {
          setRealtimeOk(status === 'SUBSCRIBED');
        }
      });

    return () => {
      void supabase.removeChannel(channel);
      setRealtimeOk(false);
    };
  }, [active, enableRealtime, hours, isPaused, errorReason, isHiddenOrOffline, runFetch]);

  useEffect(() => {
    return () => {
      mountedRef.current = false;
      clearTimers();
    };
  }, [clearTimers]);

  return {
    data,
    loading,
    refreshing,
    errorReason,
    errorMessage,
    lastUpdated,
    isLive: active && !isPaused && !errorReason && (realtimeOk || lastUpdated !== null),
    isPaused: !active || isPaused,
    refresh,
  };
}
