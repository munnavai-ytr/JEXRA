import { LlmError, type LlmErrorKind } from '../../shortkit/llm/openrouter.ts';
import {
  detectCorsOrNetwork,
  isBillingError,
  isServerStatus,
  safeFetch,
  withFetchTimeout,
} from '../adapters/shared.ts';
import { joinUrl } from '../urlTools.ts';

const LIVE_TIMEOUT_MS = 12_000;
const MAX_BACKOFF_MS = 5 * 60_000;

export interface OpenRouterLiveData {
  limit: number | null;
  limitRemaining: number | null;
  usage: number;
  usageDaily?: number;
  usageWeekly?: number;
  usageMonthly?: number;
  isFreeTier?: boolean;
}

export interface DeepSeekBalanceItem {
  currency: string;
  totalBalance: number;
  grantedBalance?: number;
  toppedUpBalance?: number;
}

export interface DeepSeekLiveData {
  isAvailable: boolean;
  balances: DeepSeekBalanceItem[];
}

export type LiveCheckResult =
  | { supported: false; checkedAt: number }
  | {
      supported: true;
      ok: true;
      checkedAt: number;
      openrouter?: OpenRouterLiveData;
      deepseek?: DeepSeekLiveData;
    }
  | {
      supported: true;
      ok: false;
      checkedAt: number;
      kind: LlmErrorKind;
      status?: number;
      message: string;
    };

export function supportsLiveBalance(providerId: string): boolean {
  return providerId === 'openrouter' || providerId === 'deepseek';
}

export function nextBackoffMs(failures: number, baseMs = 30_000): number {
  const safeFailures = Math.max(0, Math.min(10, Math.floor(failures)));
  if (safeFailures <= 0) return baseMs;
  return Math.min(MAX_BACKOFF_MS, baseMs * Math.pow(2, safeFailures));
}

function toNum(v: unknown): number | undefined {
  if (typeof v === 'number' && Number.isFinite(v)) return v;
  if (typeof v === 'string' && v.trim() !== '') {
    const n = Number(v);
    if (Number.isFinite(n)) return n;
  }
  return undefined;
}

function resolveDeepSeekBalanceUrl(baseUrl: string): string {
  try {
    const u = new URL(baseUrl || 'https://api.deepseek.com');
    return `${u.origin}/user/balance`;
  } catch {
    return 'https://api.deepseek.com/user/balance';
  }
}

export async function fetchLiveInfo(params: {
  providerId: string;
  baseUrl: string;
  secret: string;
  signal?: AbortSignal;
  fetchImpl?: typeof fetch;
  probeFetchImpl?: typeof fetch;
  isOnline?: () => boolean;
  now?: () => number;
}): Promise<LiveCheckResult> {
  const now = params.now ?? (() => Date.now());
  if (!supportsLiveBalance(params.providerId)) {
    return { supported: false, checkedAt: now() };
  }

  const secret = params.secret.trim();
  if (!secret) {
    return {
      supported: true,
      ok: false,
      checkedAt: now(),
      kind: 'auth',
      message: 'API key missing.',
    };
  }

  const isOr = params.providerId === 'openrouter';
  const providerName = isOr ? 'OpenRouter' : 'DeepSeek';
  const url = isOr
    ? joinUrl(params.baseUrl || 'https://openrouter.ai/api/v1', '/key')
    : resolveDeepSeekBalanceUrl(params.baseUrl);

  const t = withFetchTimeout(LIVE_TIMEOUT_MS, params.signal);
  const doFetch = safeFetch(params.fetchImpl);

  let resp: Response;
  try {
    resp = await doFetch(url, {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${secret}`,
      },
      signal: t.signal,
    });
  } catch (err) {
    t.cleanup();
    if (params.signal?.aborted) {
      return {
        supported: true,
        ok: false,
        checkedAt: now(),
        kind: 'abort',
        message: 'Check cancelled.',
      };
    }
    if (t.isTimedOut()) {
      return {
        supported: true,
        ok: false,
        checkedAt: now(),
        kind: 'timeout',
        message: `${providerName} balance check timed out.`,
      };
    }
    const mapped = await detectCorsOrNetwork({
      providerName,
      baseUrl: url,
      err,
      secret,
      probeFetchImpl: params.probeFetchImpl,
      isOnline: params.isOnline,
    });
    return {
      supported: true,
      ok: false,
      checkedAt: now(),
      kind: mapped.kind,
      message: mapped.message,
    };
  }

  try {
    const rawText = await resp.text();
    let parsed: Record<string, unknown> | null = null;
    try {
      parsed = JSON.parse(rawText) as Record<string, unknown>;
    } catch {
      parsed = null;
    }

    if (!resp.ok) {
      const msg = isBillingError(resp.status, rawText)
        ? `${providerName} reported no credits left.`
        : resp.status === 401 || resp.status === 403
          ? `${providerName} rejected the API key.`
          : resp.status === 429
            ? `${providerName} rate limit reached.`
            : isServerStatus(resp.status)
              ? `${providerName} is temporarily busy (HTTP ${resp.status}).`
              : `${providerName} returned HTTP ${resp.status}.`;
      const kind: LlmErrorKind = isBillingError(resp.status, rawText)
        ? 'credits'
        : resp.status === 401 || resp.status === 403
          ? 'auth'
          : resp.status === 429
            ? 'rate'
            : isServerStatus(resp.status)
              ? 'server'
              : 'model';
      return {
        supported: true,
        ok: false,
        checkedAt: now(),
        kind,
        status: resp.status,
        message: msg,
      };
    }

    if (!parsed) {
      return {
        supported: true,
        ok: false,
        checkedAt: now(),
        kind: 'parse',
        message: `${providerName} returned an unreadable balance response.`,
      };
    }

    if (isOr) {
      const data =
        parsed.data && typeof parsed.data === 'object'
          ? (parsed.data as Record<string, unknown>)
          : parsed;
      const limitRaw = data.limit === null ? null : toNum(data.limit);
      const limitRemainingRaw =
        data.limit_remaining === null ? null : toNum(data.limit_remaining);
      const usage = toNum(data.usage) ?? 0;
      const usageDaily = toNum(data.usage_daily);
      const usageWeekly = toNum(data.usage_weekly);
      const usageMonthly = toNum(data.usage_monthly);
      const isFreeTier =
        typeof data.is_free_tier === 'boolean' ? data.is_free_tier : undefined;

      return {
        supported: true,
        ok: true,
        checkedAt: now(),
        openrouter: {
          limit: limitRaw ?? null,
          limitRemaining: limitRemainingRaw ?? null,
          usage,
          ...(usageDaily !== undefined ? { usageDaily } : {}),
          ...(usageWeekly !== undefined ? { usageWeekly } : {}),
          ...(usageMonthly !== undefined ? { usageMonthly } : {}),
          ...(isFreeTier !== undefined ? { isFreeTier } : {}),
        },
      };
    }

    // DeepSeek balance format
    const isAvailable = Boolean(parsed.is_available);
    const list = Array.isArray(parsed.balance_infos) ? parsed.balance_infos : [];
    const balances: DeepSeekBalanceItem[] = list
      .filter((item): item is Record<string, unknown> => Boolean(item) && typeof item === 'object')
      .map((item) => {
        const total = toNum(item.total_balance) ?? 0;
        const granted = toNum(item.granted_balance);
        const topped = toNum(item.topped_up_balance);
        return {
          currency: typeof item.currency === 'string' && item.currency.trim() ? item.currency.trim().slice(0, 8) : 'USD',
          totalBalance: total,
          ...(granted !== undefined ? { grantedBalance: granted } : {}),
          ...(topped !== undefined ? { toppedUpBalance: topped } : {}),
        };
      });

    return {
      supported: true,
      ok: true,
      checkedAt: now(),
      deepseek: {
        isAvailable,
        balances,
      },
    };
  } catch (err) {
    if (err instanceof LlmError) {
      return {
        supported: true,
        ok: false,
        checkedAt: now(),
        kind: err.kind,
        status: err.status,
        message: err.message,
      };
    }
    return {
      supported: true,
      ok: false,
      checkedAt: now(),
      kind: 'network',
      message: `Could not check ${providerName} balance.`,
    };
  } finally {
    t.cleanup();
  }
}
