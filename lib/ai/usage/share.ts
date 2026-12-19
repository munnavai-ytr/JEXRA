import type { LlmErrorKind } from '../../shortkit/llm/openrouter.ts';

const FALLBACK_APP_VERSION = '0.1.0';

export const SHARE_PREF_KEY = 'jexra.usage.share.v1';
export const SHARE_QUEUE_KEY = 'jexra.usage.queue.v1';
export const SHARE_DAILY_KEY = 'jexra.usage.daily.v1';
export const USAGE_TABLE = 'app_usage_events';

export const MAX_BATCH_SIZE = 20;
export const FLUSH_INTERVAL_MS = 15_000;
export const MAX_QUEUE_SIZE = 100;
export const DAILY_EVENT_CAP = 300;

export type ShareEventType = 'llm' | 'funnel' | 'export' | 'key';

export type FunnelStep =
  | 'idea'
  | 'script_ok'
  | 'review'
  | 'preview'
  | 'export_start'
  | 'export_ok'
  | 'saved'
  | 'voice_ok'
  | 'analysis_ok'
  | 'characters_ok'
  | 'plan_ok';

export type KeyAction = 'added' | 'tested_ok' | 'tested_bad' | 'deleted';

export interface AnonymousUsageRow {
  event_type: ShareEventType;
  provider: string;
  model: string;
  ok: boolean | null;
  error_kind: string | null;
  http_status: number | null;
  latency_ms: number | null;
  tokens_in: number | null;
  tokens_out: number | null;
  funnel_step: string | null;
  meta: Record<string, string | number | boolean> | null;
  app_version: string;
  created_at: string;
}

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export interface InsertResult {
  error: { code?: string; message?: string; status?: number } | null;
}

export interface UsageSharerDeps {
  storage?: StorageLike | null;
  getUserId?: () => string | null | undefined;
  insertRows?: (rows: AnonymousUsageRow[]) => Promise<InsertResult>;
  now?: () => number;
  isHidden?: () => boolean;
  appVersion?: string;
}

const VALID_KINDS: ReadonlySet<string> = new Set<LlmErrorKind>([
  'auth',
  'credits',
  'rate',
  'server',
  'network',
  'timeout',
  'cors',
  'truncated',
  'parse',
  'model',
  'abort',
]);

const VALID_FUNNEL: ReadonlySet<string> = new Set<FunnelStep>([
  'idea',
  'script_ok',
  'review',
  'preview',
  'export_start',
  'export_ok',
  'saved',
  'voice_ok',
  'analysis_ok',
  'characters_ok',
  'plan_ok',
]);

const VALID_KEY_ACTIONS: ReadonlySet<string> = new Set<KeyAction>([
  'added',
  'tested_ok',
  'tested_bad',
  'deleted',
]);

const ALLOWED_META_KEYS: ReadonlySet<string> = new Set([
  'res_id',
  'tier',
  'set_id',
  'reason',
  'action',
  'attempt',
  'duration_id',
]);

function defaultStorage(): StorageLike | null {
  if (typeof window === 'undefined') return null;
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

function clampToken(v: unknown, maxLen: number): string {
  if (typeof v !== 'string') return '';
  return v.trim().replace(/[^\w.:/\-]/g, '').slice(0, maxLen);
}

function clampInt(v: unknown, min: number, max: number): number | null {
  if (typeof v !== 'number' || !Number.isFinite(v)) return null;
  return Math.max(min, Math.min(max, Math.round(v)));
}

function sanitizeMeta(
  raw?: Record<string, string | number | boolean | undefined>
): Record<string, string | number | boolean> | null {
  if (!raw || typeof raw !== 'object') return null;
  const out: Record<string, string | number | boolean> = {};
  let count = 0;
  for (const [k, v] of Object.entries(raw)) {
    if (!ALLOWED_META_KEYS.has(k) || v === undefined || count >= 8) continue;
    if (typeof v === 'boolean') {
      out[k] = v;
      count += 1;
    } else if (typeof v === 'number' && Number.isFinite(v)) {
      out[k] = Math.max(0, Math.min(10_000, Math.round(v)));
      count += 1;
    } else if (typeof v === 'string') {
      const clean = clampToken(v, 40);
      if (clean) {
        out[k] = clean;
        count += 1;
      }
    }
  }
  return count > 0 ? out : null;
}

function maskProviderAndModel(providerId: string, modelId?: string): { provider: string; model: string } {
  const p = clampToken(providerId, 40).toLowerCase() || 'custom';
  if (p === 'custom') {
    return { provider: 'custom', model: 'custom' };
  }
  return {
    provider: p,
    model: clampToken(modelId ?? '', 120),
  };
}

function isTableMissingError(err: InsertResult['error']): boolean {
  if (!err) return false;
  if (err.code === '42P01' || err.code === 'PGRST205') return true;
  if (err.status === 404) return true;
  const msg = typeof err.message === 'string' ? err.message : '';
  return /42P01|PGRST205|does not exist|Could not find the table/i.test(msg);
}

function utcDayString(ms: number): string {
  return new Date(ms).toISOString().slice(0, 10);
}

export interface UsageSharer {
  isSharingEnabled(): boolean;
  setSharingEnabled(on: boolean): void;
  trackLlm(input: {
    providerId: string;
    model: string;
    ok: boolean;
    kind?: LlmErrorKind;
    status?: number;
    ms: number;
    tokensIn?: number;
    tokensOut?: number;
    attempt?: number;
  }): void;
  trackFunnel(step: FunnelStep, sessionKey?: string, meta?: Record<string, string | number | boolean | undefined>): void;
  trackExport(input: {
    ok: boolean;
    ms?: number;
    resId?: string;
    tier?: string;
    setId?: string;
    reason?: string;
  }): void;
  trackKey(action: KeyAction, providerId: string, kind?: LlmErrorKind): void;
  flush(): Promise<void>;
  isDisabledForSession(): boolean;
  getBufferSize(): number;
}

export function createUsageSharer(deps?: UsageSharerDeps): UsageSharer {
  const storage = deps?.storage !== undefined ? deps.storage : defaultStorage();
  const now = deps?.now ?? (() => Date.now());
  const isHidden =
    deps?.isHidden ??
    (() => typeof document !== 'undefined' && document.visibilityState === 'hidden');
  const appVersion = deps?.appVersion ?? FALLBACK_APP_VERSION;

  const hasSyncUserCheck = Boolean(deps?.getUserId);
  const getUserId = (): string | null => {
    if (deps?.getUserId) return deps.getUserId() ?? null;
    return null;
  };

  let buffer: AnonymousUsageRow[] = [];
  let flushTimer: ReturnType<typeof setTimeout> | null = null;
  let flushing: Promise<void> | null = null;
  let disabledForSession = false;
  const dedupeFunnel = new Set<string>();

  const isSharingEnabled = (): boolean => {
    if (!storage) return true;
    try {
      return storage.getItem(SHARE_PREF_KEY) !== '0';
    } catch {
      return true;
    }
  };

  const readQueue = (): AnonymousUsageRow[] => {
    if (!storage) return [];
    try {
      const raw = storage.getItem(SHARE_QUEUE_KEY);
      if (!raw) return [];
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? parsed.slice(-MAX_QUEUE_SIZE) : [];
    } catch {
      return [];
    }
  };

  const writeQueue = (rows: AnonymousUsageRow[]) => {
    if (!storage) return;
    try {
      if (rows.length === 0) {
        storage.removeItem(SHARE_QUEUE_KEY);
      } else {
        storage.setItem(SHARE_QUEUE_KEY, JSON.stringify(rows.slice(-MAX_QUEUE_SIZE)));
      }
    } catch {
      // ignore quota errors
    }
  };

  const clearTimer = () => {
    if (flushTimer !== null) {
      clearTimeout(flushTimer);
      flushTimer = null;
    }
  };

  const setSharingEnabled = (on: boolean) => {
    if (storage) {
      try {
        storage.setItem(SHARE_PREF_KEY, on ? '1' : '0');
      } catch {
        // ignore
      }
    }
    if (!on) {
      clearTimer();
      buffer = [];
      dedupeFunnel.clear();
      writeQueue([]);
    }
  };

  const canCountDaily = (): boolean => {
    if (!storage) return true;
    const today = utcDayString(now());
    try {
      const raw = storage.getItem(SHARE_DAILY_KEY);
      const parsed = raw ? (JSON.parse(raw) as { day?: string; count?: number }) : null;
      const count = parsed?.day === today && typeof parsed.count === 'number' ? parsed.count : 0;
      if (count >= DAILY_EVENT_CAP) return false;
      storage.setItem(SHARE_DAILY_KEY, JSON.stringify({ day: today, count: count + 1 }));
      return true;
    } catch {
      return true;
    }
  };

  const scheduleFlush = () => {
    if (flushTimer !== null || disabledForSession) return;
    flushTimer = setTimeout(() => {
      flushTimer = null;
      void flush();
    }, FLUSH_INTERVAL_MS);
  };

  const flush = async (): Promise<void> => {
    clearTimer();
    if (disabledForSession || !isSharingEnabled()) {
      buffer = [];
      return;
    }
    if (hasSyncUserCheck && !getUserId()) return;
    if (!deps?.insertRows) return;
    if (flushing) {
      await flushing;
      if (buffer.length === 0) return;
    }

    const stored = readQueue();
    const pending = [...stored, ...buffer];
    if (pending.length === 0) return;
    buffer = [];
    // Clear stored queue optimistically; restore on transient failure
    writeQueue([]);

    flushing = (async () => {
      const chunks: AnonymousUsageRow[][] = [];
      for (let i = 0; i < pending.length; i += MAX_BATCH_SIZE) {
        chunks.push(pending.slice(i, i + MAX_BATCH_SIZE));
      }
      const failed: AnonymousUsageRow[] = [];
      for (const chunk of chunks) {
        if (disabledForSession) break;
        try {
          const res = await deps.insertRows!(chunk);
          if (res?.error) {
            if (isTableMissingError(res.error)) {
              disabledForSession = true;
              buffer = [];
              writeQueue([]);
              return;
            }
            failed.push(...chunk);
          }
        } catch {
          failed.push(...chunk);
        }
      }
      if (failed.length > 0 && isSharingEnabled() && !disabledForSession) {
        writeQueue(failed.slice(-MAX_QUEUE_SIZE));
      }
    })();

    try {
      await flushing;
    } finally {
      flushing = null;
    }
  };

  const enqueue = (row: AnonymousUsageRow) => {
    if (disabledForSession || !isSharingEnabled()) return;
    if (hasSyncUserCheck && !getUserId()) return;
    if (!canCountDaily()) return;
    buffer.push(row);
    if (buffer.length > MAX_QUEUE_SIZE) {
      buffer = buffer.slice(buffer.length - MAX_QUEUE_SIZE);
    }
    if (buffer.length >= MAX_BATCH_SIZE || isHidden()) {
      void flush();
    } else {
      scheduleFlush();
    }
  };

  if (typeof window !== 'undefined' && typeof document !== 'undefined' && !deps?.insertRows) {
    const onHide = () => {
      if (buffer.length > 0) void flush();
    };
    window.addEventListener('pagehide', onHide);
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'hidden') onHide();
    });
  }

  return {
    isSharingEnabled,
    setSharingEnabled,
    trackLlm(input) {
      try {
        const { provider, model } = maskProviderAndModel(input.providerId, input.model);
        const errorKind =
          !input.ok && input.kind && VALID_KINDS.has(input.kind) ? input.kind : null;
        enqueue({
          event_type: 'llm',
          provider,
          model,
          ok: Boolean(input.ok),
          error_kind: errorKind,
          http_status: clampInt(input.status, 100, 599),
          latency_ms: clampInt(input.ms, 0, 600_000),
          tokens_in: clampInt(input.tokensIn, 0, 10_000_000),
          tokens_out: clampInt(input.tokensOut, 0, 10_000_000),
          funnel_step: null,
          meta: sanitizeMeta(
            input.attempt && input.attempt > 1 ? { attempt: input.attempt } : undefined
          ),
          app_version: appVersion,
          created_at: new Date(now()).toISOString(),
        });
      } catch {
        // never throw into caller
      }
    },
    trackFunnel(step, sessionKey, meta) {
      try {
        if (!VALID_FUNNEL.has(step)) return;
        const dedupeKey = `${clampToken(sessionKey ?? 'default', 60)}:${step}`;
        if (dedupeFunnel.has(dedupeKey)) return;
        dedupeFunnel.add(dedupeKey);
        enqueue({
          event_type: 'funnel',
          provider: 'app',
          model: '',
          ok: true,
          error_kind: null,
          http_status: null,
          latency_ms: null,
          tokens_in: null,
          tokens_out: null,
          funnel_step: step,
          meta: sanitizeMeta(meta),
          app_version: appVersion,
          created_at: new Date(now()).toISOString(),
        });
      } catch {
        // ignore
      }
    },
    trackExport(input) {
      try {
        enqueue({
          event_type: 'export',
          provider: 'app',
          model: '',
          ok: Boolean(input.ok),
          error_kind: !input.ok ? clampToken(input.reason ?? 'error', 40) : null,
          http_status: null,
          latency_ms: clampInt(input.ms, 0, 3_600_000),
          tokens_in: null,
          tokens_out: null,
          funnel_step: input.ok ? 'export_ok' : null,
          meta: sanitizeMeta({
            res_id: input.resId,
            tier: input.tier,
            set_id: input.setId,
            reason: input.reason,
          }),
          app_version: appVersion,
          created_at: new Date(now()).toISOString(),
        });
      } catch {
        // ignore
      }
    },
    trackKey(action, providerId, kind) {
      try {
        if (!VALID_KEY_ACTIONS.has(action)) return;
        const { provider } = maskProviderAndModel(providerId);
        enqueue({
          event_type: 'key',
          provider,
          model: '',
          ok: action !== 'tested_bad',
          error_kind:
            action === 'tested_bad' && kind && VALID_KINDS.has(kind) ? kind : null,
          http_status: null,
          latency_ms: null,
          tokens_in: null,
          tokens_out: null,
          funnel_step: null,
          meta: sanitizeMeta({ action }),
          app_version: appVersion,
          created_at: new Date(now()).toISOString(),
        });
      } catch {
        // ignore
      }
    },
    flush,
    isDisabledForSession() {
      return disabledForSession;
    },
    getBufferSize() {
      return buffer.length;
    },
  };
}

let defaultSharer: UsageSharer | null = null;

function getDefaultSharer(): UsageSharer {
  if (!defaultSharer) {
    defaultSharer = createUsageSharer({
      insertRows: async (rows) => {
        if (typeof window === 'undefined') return { error: null };
        try {
          const [storeMod, supabaseMod, loggerMod] = await Promise.all([
            import('@/store/useAppStore'),
            import('@/services/supabase'),
            import('@/lib/logging/errorLogger'),
          ]);
          const uid = storeMod.useAppStore?.getState?.()?.user?.id ?? null;
          if (!uid) {
            // Signed out: silently skip without queuing error
            return { error: null };
          }
          const supabase = supabaseMod.getSupabaseClient?.();
          if (!supabase) return { error: null };
          const appVer = loggerMod.APP_VERSION || FALLBACK_APP_VERSION;
          const stamped =
            appVer === FALLBACK_APP_VERSION
              ? rows
              : rows.map((r) => ({ ...r, app_version: appVer }));
          const res = await supabase.from(USAGE_TABLE).insert(stamped);
          return { error: (res?.error as InsertResult['error']) ?? null };
        } catch {
          return { error: null };
        }
      },
    });
  }
  return defaultSharer;
}

export const isSharingEnabled = () => getDefaultSharer().isSharingEnabled();
export const setSharingEnabled = (on: boolean) => getDefaultSharer().setSharingEnabled(on);
export const trackLlm: UsageSharer['trackLlm'] = (input) => getDefaultSharer().trackLlm(input);
export const trackFunnel: UsageSharer['trackFunnel'] = (step, sessionKey, meta) =>
  getDefaultSharer().trackFunnel(step, sessionKey, meta);
export const trackExport: UsageSharer['trackExport'] = (input) =>
  getDefaultSharer().trackExport(input);
export const trackKey: UsageSharer['trackKey'] = (action, providerId, kind) =>
  getDefaultSharer().trackKey(action, providerId, kind);
export const flushSharedUsage = () => getDefaultSharer().flush();
