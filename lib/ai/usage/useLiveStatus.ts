'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { keyVault } from '../keyVault';
import type { SavedKey } from '../types';
import { fetchLiveInfo, nextBackoffMs, supportsLiveBalance, type LiveCheckResult } from './live';

export const AUTO_REFRESH_PREF_KEY = 'jexra.ai.analytics.auto.v1';
const MANUAL_COOLDOWN_MS = 5_000;

export interface KeyLiveEntry {
  result: LiveCheckResult | null;
  checking: boolean;
  lastCheckedAt: number | null;
  failures: number;
  nextAllowedAt: number;
}

export function readAutoRefreshPref(): boolean {
  if (typeof window === 'undefined') return true;
  try {
    return window.localStorage.getItem(AUTO_REFRESH_PREF_KEY) !== '0';
  } catch {
    return true;
  }
}

export function writeAutoRefreshPref(on: boolean): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(AUTO_REFRESH_PREF_KEY, on ? '1' : '0');
  } catch {
    // ignore
  }
}

/**
 * In-memory live balance polling hook (OpenRouter 30s, DeepSeek 60s, staggered).
 * Pauses automatically when hidden, offline, inactive, or auto-refresh is off.
 */
export function useLiveStatus(
  keys: readonly SavedKey[],
  missingSecrets: Record<string, boolean>,
  active: boolean
) {
  const [autoRefresh, setAutoRefreshState] = useState<boolean>(true);
  const [entries, setEntries] = useState<Record<string, KeyLiveEntry>>({});
  const [isPaused, setIsPaused] = useState<boolean>(false);

  const inFlightRef = useRef<Map<string, AbortController>>(new Map());
  const entriesRef = useRef<Record<string, KeyLiveEntry>>({});
  const timersRef = useRef<Map<string, ReturnType<typeof setTimeout>>>(new Map());
  const mountedRef = useRef(true);
  const keysRef = useRef(keys);
  const missingRef = useRef(missingSecrets);
  const autoRef = useRef(true);
  const activeRef = useRef(active);

  useEffect(() => {
    keysRef.current = keys;
  }, [keys]);

  useEffect(() => {
    missingRef.current = missingSecrets;
  }, [missingSecrets]);

  useEffect(() => {
    activeRef.current = active;
  }, [active]);

  useEffect(() => {
    const initial = readAutoRefreshPref();
    autoRef.current = initial;
    Promise.resolve().then(() => {
      if (mountedRef.current) setAutoRefreshState(initial);
    });
  }, []);

  const setAutoRefresh = useCallback((on: boolean) => {
    autoRef.current = on;
    writeAutoRefreshPref(on);
    setAutoRefreshState(on);
  }, []);

  const clearTimers = useCallback(() => {
    for (const t of timersRef.current.values()) clearTimeout(t);
    timersRef.current.clear();
  }, []);

  const abortAll = useCallback(() => {
    for (const c of inFlightRef.current.values()) c.abort();
    inFlightRef.current.clear();
  }, []);

  const updateEntry = useCallback((keyId: string, next: KeyLiveEntry) => {
    entriesRef.current = { ...entriesRef.current, [keyId]: next };
    if (mountedRef.current) {
      setEntries(entriesRef.current);
    }
  }, []);

  const shouldPauseNow = useCallback(() => {
    if (!activeRef.current || !autoRef.current) return true;
    if (typeof document !== 'undefined' && document.hidden) return true;
    if (typeof navigator !== 'undefined' && !navigator.onLine) return true;
    return false;
  }, []);

  const checkOne = useCallback(
    async (k: SavedKey, opts?: { manual?: boolean }): Promise<void> => {
      if (!supportsLiveBalance(k.providerId)) return;
      if (missingRef.current[k.id]) return;
      if (inFlightRef.current.has(k.id)) return;

      const existing = entriesRef.current[k.id];
      const now = Date.now();
      if (opts?.manual && existing && existing.lastCheckedAt && now - existing.lastCheckedAt < MANUAL_COOLDOWN_MS) {
        return;
      }

      const secret = await keyVault.getSecret(k.id);
      if (!secret || !mountedRef.current) return;

      const controller = new AbortController();
      inFlightRef.current.set(k.id, controller);

      updateEntry(k.id, {
        result: existing?.result ?? null,
        checking: true,
        lastCheckedAt: existing?.lastCheckedAt ?? null,
        failures: existing?.failures ?? 0,
        nextAllowedAt: existing?.nextAllowedAt ?? 0,
      });

      const baseInterval = k.providerId === 'openrouter' ? 30_000 : 60_000;

      try {
        const res = await fetchLiveInfo({
          providerId: k.providerId,
          baseUrl: k.baseUrl,
          secret,
          signal: controller.signal,
        });
        if (!mountedRef.current) return;
        const ok = res.supported && res.ok;
        const failures = ok ? 0 : (existing?.failures ?? 0) + 1;
        const delay = ok ? baseInterval : nextBackoffMs(failures, baseInterval);
        updateEntry(k.id, {
          result: res,
          checking: false,
          lastCheckedAt: res.checkedAt,
          failures,
          nextAllowedAt: res.checkedAt + delay,
        });
      } catch {
        if (!mountedRef.current) return;
        const failures = (existing?.failures ?? 0) + 1;
        const nowDone = Date.now();
        updateEntry(k.id, {
          result: existing?.result ?? null,
          checking: false,
          lastCheckedAt: nowDone,
          failures,
          nextAllowedAt: nowDone + nextBackoffMs(failures, baseInterval),
        });
      } finally {
        inFlightRef.current.delete(k.id);
      }
    },
    [updateEntry]
  );

  const scheduleAll = useCallback(
    (immediate = false) => {
      clearTimers();
      const paused = shouldPauseNow();
      setIsPaused(paused);
      if (paused) return;

      const supportedKeys = keysRef.current.filter(
        (k) => supportsLiveBalance(k.providerId) && !missingRef.current[k.id]
      );
      supportedKeys.forEach((k, idx) => {
        const existing = entriesRef.current[k.id];
        const baseInterval = k.providerId === 'openrouter' ? 30_000 : 60_000;
        const stagger = idx * 1200;
        const now = Date.now();
        const dueIn = immediate
          ? stagger
          : existing?.nextAllowedAt
            ? Math.max(stagger, existing.nextAllowedAt - now)
            : stagger;

        const runAndLoop = () => {
          if (!mountedRef.current || shouldPauseNow()) {
            setIsPaused(true);
            return;
          }
          void checkOne(k).finally(() => {
            if (!mountedRef.current || shouldPauseNow()) return;
            const latest = entriesRef.current[k.id];
            const wait = latest?.nextAllowedAt
              ? Math.max(5_000, latest.nextAllowedAt - Date.now())
              : baseInterval;
            const nextTimer = setTimeout(runAndLoop, wait);
            timersRef.current.set(k.id, nextTimer);
          });
        };

        const t = setTimeout(runAndLoop, Math.min(dueIn, 5 * 60_000));
        timersRef.current.set(k.id, t);
      });
    },
    [checkOne, clearTimers, shouldPauseNow]
  );

  // Sync key signature so polling restarts only when supported keys change
  const supportedKeySig = keys
    .filter((k) => supportsLiveBalance(k.providerId) && !missingSecrets[k.id])
    .map((k) => k.id)
    .join(',');

  useEffect(() => {
    mountedRef.current = true;
    const kick = setTimeout(() => scheduleAll(true), 0);
    return () => {
      clearTimeout(kick);
      clearTimers();
    };
  }, [active, autoRefresh, supportedKeySig, scheduleAll, clearTimers]);

  useEffect(() => {
    const onVis = () => {
      if (document.hidden) {
        clearTimers();
        abortAll();
        setIsPaused(true);
      } else if (activeRef.current && autoRef.current) {
        scheduleAll(true);
      }
    };
    const onOnline = () => {
      if (activeRef.current && autoRef.current) scheduleAll(true);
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
  }, [abortAll, clearTimers, scheduleAll]);

  useEffect(() => {
    return () => {
      mountedRef.current = false;
      clearTimers();
      abortAll();
    };
  }, [abortAll, clearTimers]);

  const checkNow = useCallback(
    async (keyId?: string) => {
      const targets = keyId
        ? keysRef.current.filter((k) => k.id === keyId)
        : keysRef.current.filter((k) => supportsLiveBalance(k.providerId));
      await Promise.all(targets.map((k) => checkOne(k, { manual: true })));
    },
    [checkOne]
  );

  return {
    entries,
    autoRefresh,
    setAutoRefresh,
    isPaused,
    checkNow,
  };
}
