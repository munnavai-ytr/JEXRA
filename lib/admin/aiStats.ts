export const FUNNEL_ORDER = [
  'idea',
  'script_ok',
  'review',
  'preview',
  'export_start',
  'export_ok',
  'saved',
] as const;

export type FunnelStepName = (typeof FUNNEL_ORDER)[number];

export const ERROR_KIND_MEANING: Record<string, string> = {
  auth: 'Key rejected or expired',
  credits: 'No credit or quota left',
  rate: 'Rate limited by provider',
  cors: 'Browser blocked by provider (CORS)',
  timeout: 'Request timed out',
  network: 'Connection failed or offline',
  server: 'Provider server busy (5xx)',
  model: 'Model unsupported or request rejected',
  truncated: 'Reply cut off (token limit)',
  parse: 'Invalid JSON response',
  abort: 'Cancelled by user',
};

export interface AiTotals {
  requests: number;
  ok: number;
  errors: number;
  p50_ms: number;
  p95_ms: number;
  tokens_in: number;
  tokens_out: number;
  active_users: number;
}

export interface AiProviderRow {
  provider: string;
  requests: number;
  ok: number;
  errors: number;
  p50_ms: number;
  p95_ms: number;
  tokens_in: number;
  tokens_out: number;
  users: number;
}

export interface AiModelRow {
  provider: string;
  model: string;
  requests: number;
  ok: number;
  errors: number;
  p95_ms: number;
}

export interface AiErrorRow {
  error_kind: string;
  provider: string;
  count: number;
}

export interface AiSeriesPoint {
  t: string;
  requests: number;
  errors: number;
}

export interface AiExportsSummary {
  ok: number;
  failed: number;
  avg_ms: number;
  avg_ms_per_frame: number;
  by_res: Record<string, number>;
  by_reason: Record<string, number>;
  by_tier: Record<string, number>;
}

export interface AiKeyEventRow {
  provider: string;
  action: string;
  ok: number;
  failed: number;
  count: number;
}

export interface AiOverview {
  since: string;
  hours: number;
  bucket_seconds: number;
  totals: AiTotals;
  by_provider: AiProviderRow[];
  by_model: AiModelRow[];
  by_error: AiErrorRow[];
  series: AiSeriesPoint[];
  exports: AiExportsSummary;
  funnel: Record<string, number>;
  key_events: AiKeyEventRow[];
}

export interface AdminUserAiStat {
  user_id: string;
  requests: number;
  errors: number;
  tokens: number;
  last_used: string | null;
  providers: string[];
}

export type AdminErrorClass = 'not-setup' | 'not-authorized' | 'offline' | 'other';

export type AdminFetchResult<T> =
  | { ok: true; data: T }
  | { ok: false; reason: AdminErrorClass; message: string };

const MAX_PROVIDERS = 40;
const MAX_MODELS = 15;
const MAX_ERRORS = 100;
const MAX_SERIES = 120;
const MAX_KEY_EVENTS = 80;
const MAX_USER_STATS = 500;

function toNum(v: unknown, fallback = 0): number {
  if (typeof v === 'number' && Number.isFinite(v)) return v;
  if (typeof v === 'string' && v.trim() !== '') {
    const n = Number(v);
    if (Number.isFinite(n)) return n;
  }
  return fallback;
}

function toPosNum(v: unknown): number {
  return Math.max(0, toNum(v, 0));
}

function toStr(v: unknown, fallback = ''): string {
  if (typeof v === 'string') return v.trim();
  return fallback;
}

function toRecordNum(raw: unknown): Record<string, number> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const out: Record<string, number> = {};
  for (const [k, v] of Object.entries(raw as Record<string, unknown>).slice(0, 40)) {
    const cleanKey = k.trim().slice(0, 60);
    if (!cleanKey) continue;
    out[cleanKey] = toPosNum(v);
  }
  return out;
}

export function createEmptyAiOverview(hours = 24): AiOverview {
  return {
    since: '',
    hours,
    bucket_seconds: hours <= 6 ? 300 : hours <= 48 ? 3600 : 86_400,
    totals: {
      requests: 0,
      ok: 0,
      errors: 0,
      p50_ms: 0,
      p95_ms: 0,
      tokens_in: 0,
      tokens_out: 0,
      active_users: 0,
    },
    by_provider: [],
    by_model: [],
    by_error: [],
    series: [],
    exports: {
      ok: 0,
      failed: 0,
      avg_ms: 0,
      avg_ms_per_frame: 0,
      by_res: {},
      by_reason: {},
      by_tier: {},
    },
    funnel: {},
    key_events: [],
  };
}

export function parseAiOverview(raw: unknown, fallbackHours = 24): AiOverview {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return createEmptyAiOverview(fallbackHours);
  }
  const obj = raw as Record<string, unknown>;
  const hours = Math.max(1, Math.min(720, Math.round(toNum(obj.hours, fallbackHours))));
  const defaultBucket = hours <= 6 ? 300 : hours <= 48 ? 3600 : 86_400;
  const bucketSeconds = Math.max(60, Math.round(toNum(obj.bucket_seconds, defaultBucket)));

  const tRaw = (obj.totals && typeof obj.totals === 'object' ? obj.totals : {}) as Record<
    string,
    unknown
  >;
  const totals: AiTotals = {
    requests: toPosNum(tRaw.requests),
    ok: toPosNum(tRaw.ok),
    errors: toPosNum(tRaw.errors),
    p50_ms: toPosNum(tRaw.p50_ms),
    p95_ms: toPosNum(tRaw.p95_ms),
    tokens_in: toPosNum(tRaw.tokens_in),
    tokens_out: toPosNum(tRaw.tokens_out),
    active_users: toPosNum(tRaw.active_users),
  };

  const by_provider: AiProviderRow[] = (Array.isArray(obj.by_provider) ? obj.by_provider : [])
    .slice(0, MAX_PROVIDERS)
    .filter((r): r is Record<string, unknown> => Boolean(r) && typeof r === 'object')
    .map((r) => ({
      provider: toStr(r.provider, 'unknown').slice(0, 60),
      requests: toPosNum(r.requests),
      ok: toPosNum(r.ok),
      errors: toPosNum(r.errors),
      p50_ms: toPosNum(r.p50_ms),
      p95_ms: toPosNum(r.p95_ms),
      tokens_in: toPosNum(r.tokens_in),
      tokens_out: toPosNum(r.tokens_out),
      users: toPosNum(r.users),
    }))
    .sort((a, b) => b.requests - a.requests);

  const by_model: AiModelRow[] = (Array.isArray(obj.by_model) ? obj.by_model : [])
    .slice(0, MAX_MODELS)
    .filter((r): r is Record<string, unknown> => Boolean(r) && typeof r === 'object')
    .map((r) => ({
      provider: toStr(r.provider, 'unknown').slice(0, 60),
      model: toStr(r.model, 'unknown').slice(0, 120),
      requests: toPosNum(r.requests),
      ok: toPosNum(r.ok),
      errors: toPosNum(r.errors),
      p95_ms: toPosNum(r.p95_ms),
    }))
    .sort((a, b) => b.requests - a.requests);

  const by_error: AiErrorRow[] = (Array.isArray(obj.by_error) ? obj.by_error : [])
    .slice(0, MAX_ERRORS)
    .filter((r): r is Record<string, unknown> => Boolean(r) && typeof r === 'object')
    .map((r) => ({
      error_kind: toStr(r.error_kind, 'unknown').slice(0, 40),
      provider: toStr(r.provider, 'unknown').slice(0, 60),
      count: toPosNum(r.count),
    }))
    .sort((a, b) => b.count - a.count);

  const series: AiSeriesPoint[] = (Array.isArray(obj.series) ? obj.series : [])
    .slice(-MAX_SERIES)
    .filter((r): r is Record<string, unknown> => Boolean(r) && typeof r === 'object')
    .map((r) => ({
      t: toStr(r.t),
      requests: toPosNum(r.requests),
      errors: toPosNum(r.errors),
    }));

  const eRaw = (obj.exports && typeof obj.exports === 'object' ? obj.exports : {}) as Record<
    string,
    unknown
  >;
  const exportsSummary: AiExportsSummary = {
    ok: toPosNum(eRaw.ok),
    failed: toPosNum(eRaw.failed),
    avg_ms: toPosNum(eRaw.avg_ms),
    avg_ms_per_frame: toPosNum(eRaw.avg_ms_per_frame),
    by_res: toRecordNum(eRaw.by_res),
    by_reason: toRecordNum(eRaw.by_reason),
    by_tier: toRecordNum(eRaw.by_tier),
  };

  const funnel = toRecordNum(obj.funnel);

  const key_events: AiKeyEventRow[] = (Array.isArray(obj.key_events) ? obj.key_events : [])
    .slice(0, MAX_KEY_EVENTS)
    .filter((r): r is Record<string, unknown> => Boolean(r) && typeof r === 'object')
    .map((r) => ({
      provider: toStr(r.provider, 'unknown').slice(0, 60),
      action: toStr(r.action, 'unknown').slice(0, 40),
      ok: toPosNum(r.ok),
      failed: toPosNum(r.failed),
      count: toPosNum(r.count),
    }));

  return {
    since: toStr(obj.since),
    hours,
    bucket_seconds: bucketSeconds,
    totals,
    by_provider,
    by_model,
    by_error,
    series,
    exports: exportsSummary,
    funnel,
    key_events,
  };
}

export function parseUserAiStats(raw: unknown): AdminUserAiStat[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .slice(0, MAX_USER_STATS)
    .filter((r): r is Record<string, unknown> => Boolean(r) && typeof r === 'object')
    .map((r) => ({
      user_id: toStr(r.user_id),
      requests: toPosNum(r.requests),
      errors: toPosNum(r.errors),
      tokens: toPosNum(r.tokens),
      last_used: typeof r.last_used === 'string' && r.last_used.trim() ? r.last_used : null,
      providers: Array.isArray(r.providers)
        ? r.providers
            .filter((p): p is string => typeof p === 'string' && p.trim().length > 0)
            .slice(0, 12)
            .map((p) => p.trim().slice(0, 40))
        : [],
    }))
    .filter((r) => r.user_id.length > 0);
}

export function classifyAdminError(err: unknown): AdminErrorClass {
  if (!err) return 'other';
  if (err instanceof TypeError) return 'offline';
  const rec = (typeof err === 'object' ? err : {}) as {
    code?: unknown;
    status?: unknown;
    message?: unknown;
  };
  const code = typeof rec.code === 'string' ? rec.code.toUpperCase() : '';
  const status = typeof rec.status === 'number' ? rec.status : 0;
  const msg = typeof rec.message === 'string' ? rec.message : String(err);

  if (
    code === '42883' ||
    code === '42P01' ||
    code === 'PGRST202' ||
    code === 'PGRST205' ||
    status === 404 ||
    /does not exist|could not find the (function|table)|PGRST202|PGRST205|42883|42P01/i.test(msg)
  ) {
    return 'not-setup';
  }
  if (code === '42501' || /not authorized|permission denied/i.test(msg)) {
    return 'not-authorized';
  }
  if (/failed to fetch|networkerror|load failed|offline|network request failed/i.test(msg)) {
    return 'offline';
  }
  return 'other';
}

export interface ErrorSpikeResult {
  spike: boolean;
  recentRate: number; // 0..100
  baselineRate: number; // 0..100
  recentRequests: number;
  recentErrors: number;
  ratio: number;
}

/**
 * Detects an error spike over the last `recentBucketCount` buckets of `series`.
 * Spike = recent error rate >= 25% with >= 8 requests, AND >= 2x the baseline rate.
 */
export function errorSpike(
  series: readonly AiSeriesPoint[],
  recentBucketCount = 3
): ErrorSpikeResult {
  if (!series.length) {
    return {
      spike: false,
      recentRate: 0,
      baselineRate: 0,
      recentRequests: 0,
      recentErrors: 0,
      ratio: 0,
    };
  }
  const n = Math.max(1, Math.min(series.length, recentBucketCount));
  const recentSlice = series.slice(series.length - n);
  const recentRequests = recentSlice.reduce((s, p) => s + p.requests, 0);
  const recentErrors = recentSlice.reduce((s, p) => s + p.errors, 0);
  const totalRequests = series.reduce((s, p) => s + p.requests, 0);
  const totalErrors = series.reduce((s, p) => s + p.errors, 0);

  const recentRate = recentRequests > 0 ? (recentErrors / recentRequests) * 100 : 0;
  const baselineRequests = Math.max(0, totalRequests - recentRequests);
  const baselineErrors = Math.max(0, totalErrors - recentErrors);
  const baselineRate =
    baselineRequests > 0
      ? (baselineErrors / baselineRequests) * 100
      : totalRequests > 0
        ? (totalErrors / totalRequests) * 100
        : 0;

  const ratio = baselineRate > 0 ? recentRate / baselineRate : recentRate >= 25 ? 99 : 0;
  const spike =
    recentRequests >= 8 &&
    recentRate >= 25 &&
    (baselineRate <= 0 || recentRate >= baselineRate * 2);

  return {
    spike,
    recentRate: Math.round(recentRate * 10) / 10,
    baselineRate: Math.round(baselineRate * 10) / 10,
    recentRequests,
    recentErrors,
    ratio: Math.round(ratio * 10) / 10,
  };
}

export function topFailingProvider(
  byProvider: readonly AiProviderRow[],
  minRequests = 5
): (AiProviderRow & { errorRate: number }) | null {
  let best: (AiProviderRow & { errorRate: number }) | null = null;
  for (const row of byProvider) {
    if (row.requests < minRequests || row.errors <= 0) continue;
    const errorRate = Math.round((row.errors / row.requests) * 1000) / 10;
    if (!best || errorRate > best.errorRate || (errorRate === best.errorRate && row.errors > best.errors)) {
      best = { ...row, errorRate };
    }
  }
  return best;
}

export interface FunnelStepMetric {
  step: FunnelStepName;
  count: number;
  conversionPct: number | null; // null for first step or when prev === 0
}

export function computeFunnelMetrics(funnel: Record<string, number>): FunnelStepMetric[] {
  let prevCount = 0;
  return FUNNEL_ORDER.map((step, idx) => {
    const count = Math.max(0, toPosNum(funnel[step]));
    const conversionPct =
      idx === 0 || prevCount <= 0
        ? null
        : Math.round(Math.min(999, (count / prevCount) * 100) * 10) / 10;
    prevCount = count;
    return { step, count, conversionPct };
  });
}

export async function fetchAiOverview(hours = 24): Promise<AdminFetchResult<AiOverview>> {
  const clamped = Math.max(1, Math.min(720, Math.round(hours)));
  try {
    const { getSupabaseClient } = await import('@/services/supabase');
    const supabase = getSupabaseClient();
    if (!supabase) {
      return { ok: false, reason: 'offline', message: 'Supabase client unavailable.' };
    }
    const { data, error } = await supabase.rpc('get_admin_ai_overview', {
      p_hours: clamped,
    });
    if (error) {
      return {
        ok: false,
        reason: classifyAdminError(error),
        message: error.message || 'Could not load AI overview.',
      };
    }
    return { ok: true, data: parseAiOverview(data, clamped) };
  } catch (err) {
    return {
      ok: false,
      reason: classifyAdminError(err),
      message: err instanceof Error ? err.message : 'Unexpected error loading AI overview.',
    };
  }
}

export async function fetchUserAiStats(
  hours = 168
): Promise<AdminFetchResult<AdminUserAiStat[]>> {
  const clamped = Math.max(1, Math.min(720, Math.round(hours)));
  try {
    const { getSupabaseClient } = await import('@/services/supabase');
    const supabase = getSupabaseClient();
    if (!supabase) {
      return { ok: false, reason: 'offline', message: 'Supabase client unavailable.' };
    }
    const { data, error } = await supabase.rpc('get_admin_user_ai_stats', {
      p_hours: clamped,
    });
    if (error) {
      return {
        ok: false,
        reason: classifyAdminError(error),
        message: error.message || 'Could not load per-user AI stats.',
      };
    }
    return { ok: true, data: parseUserAiStats(data) };
  } catch (err) {
    return {
      ok: false,
      reason: classifyAdminError(err),
      message: err instanceof Error ? err.message : 'Unexpected error loading per-user AI stats.',
    };
  }
}
