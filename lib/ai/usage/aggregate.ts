import type { LlmErrorKind } from '../../shortkit/llm/openrouter.ts';
import type { SavedKey } from '../types.ts';
import { HOUR_MS } from './ledger.ts';
import type { UsageEvent, UsageRollup } from './types.ts';

export type UsageRange = '1h' | '24h' | '7d' | '30d';

export interface RangeSpec {
  range: UsageRange;
  from: number;
  to: number;
  prevFrom: number;
  prevTo: number;
  bucketMs: number;
  bucketCount: number;
  label: string;
  shortLabel: string;
  preferRollups: boolean;
}

export function rangeSpec(range: UsageRange, now = Date.now()): RangeSpec {
  const to = now;
  if (range === '1h') {
    const span = HOUR_MS;
    return {
      range,
      from: to - span,
      to,
      prevFrom: to - span * 2,
      prevTo: to - span,
      bucketMs: 60_000,
      bucketCount: 60,
      label: 'Last hour',
      shortLabel: '1 h',
      preferRollups: false,
    };
  }
  if (range === '24h') {
    const span = 24 * HOUR_MS;
    return {
      range,
      from: to - span,
      to,
      prevFrom: to - span * 2,
      prevTo: to - span,
      bucketMs: HOUR_MS,
      bucketCount: 24,
      label: 'Last 24 hours',
      shortLabel: '24 h',
      preferRollups: false,
    };
  }
  if (range === '7d') {
    const span = 7 * 24 * HOUR_MS;
    return {
      range,
      from: to - span,
      to,
      prevFrom: to - span * 2,
      prevTo: to - span,
      bucketMs: 24 * HOUR_MS,
      bucketCount: 7,
      label: 'Last 7 days',
      shortLabel: '7 d',
      preferRollups: true,
    };
  }
  const span = 30 * 24 * HOUR_MS;
  return {
    range: '30d',
    from: to - span,
    to,
    prevFrom: to - span * 2,
    prevTo: to - span,
    bucketMs: 24 * HOUR_MS,
    bucketCount: 30,
    label: 'Last 30 days',
    shortLabel: '30 d',
    preferRollups: true,
  };
}

export interface UsageSummary {
  requests: number;
  okCount: number;
  errCount: number;
  successRate: number; // 0..100
  latencyAvg: number; // ms
  latencyP50: number; // ms
  latencyP95: number; // ms
  latencyPointCount: number;
  tokensIn: number;
  tokensOut: number;
  tokensTotal: number;
  tokensKnown: boolean;
  costUsd: number;
  hasCost: boolean;
  activeModels: number;
  retryCount: number;
  errByKind: Record<string, number>;
}

function percentile(sorted: readonly number[], p: number): number {
  if (sorted.length === 0) return 0;
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return sorted[idx];
}

export function summarize(
  events: readonly UsageEvent[],
  rollups?: readonly UsageRollup[]
): UsageSummary {
  if (rollups && rollups.length > 0 && events.length === 0) {
    let requests = 0;
    let okCount = 0;
    let errCount = 0;
    let tokensIn = 0;
    let tokensOut = 0;
    let msSum = 0;
    let msMax = 0;
    let costUsd = 0;
    let hasCost = false;
    const models = new Set<string>();
    const errByKind: Record<string, number> = {};

    for (const r of rollups) {
      requests += r.requests;
      okCount += r.okCount;
      errCount += r.errCount;
      tokensIn += r.tokensIn;
      tokensOut += r.tokensOut;
      msSum += r.msSum;
      if (r.msMax > msMax) msMax = r.msMax;
      if (r.hasCost) {
        costUsd += r.costUsd;
        hasCost = true;
      }
      if (r.model) models.add(r.model);
      for (const [k, v] of Object.entries(r.errByKind)) {
        errByKind[k] = (errByKind[k] ?? 0) + v;
      }
    }

    const avg = requests > 0 ? Math.round(msSum / requests) : 0;
    return {
      requests,
      okCount,
      errCount,
      successRate: requests > 0 ? Math.round((okCount / requests) * 1000) / 10 : 0,
      latencyAvg: avg,
      latencyP50: avg,
      latencyP95: msMax,
      latencyPointCount: requests,
      tokensIn,
      tokensOut,
      tokensTotal: tokensIn + tokensOut,
      tokensKnown: tokensIn > 0 || tokensOut > 0,
      costUsd: Math.round(costUsd * 1e6) / 1e6,
      hasCost,
      activeModels: models.size,
      retryCount: 0,
      errByKind,
    };
  }

  let okCount = 0;
  let errCount = 0;
  let tokensIn = 0;
  let tokensOut = 0;
  let tokensKnown = false;
  let costUsd = 0;
  let hasCost = false;
  let msSum = 0;
  let retryCount = 0;
  const latencies: number[] = [];
  const models = new Set<string>();
  const errByKind: Record<string, number> = {};

  for (const ev of events) {
    msSum += ev.ms;
    if (ev.ok) {
      okCount += 1;
      latencies.push(ev.ms);
      if (ev.attempt && ev.attempt > 1) retryCount += 1;
    } else {
      errCount += 1;
      const k = ev.kind ?? 'model';
      errByKind[k] = (errByKind[k] ?? 0) + 1;
    }
    if (ev.tokensIn !== undefined || ev.tokensOut !== undefined) {
      tokensKnown = true;
      tokensIn += ev.tokensIn ?? 0;
      tokensOut += ev.tokensOut ?? 0;
    }
    if (ev.costUsd !== undefined) {
      hasCost = true;
      costUsd += ev.costUsd;
    }
    if (ev.model) models.add(ev.model);
  }

  latencies.sort((a, b) => a - b);
  const requests = events.length;

  return {
    requests,
    okCount,
    errCount,
    successRate: requests > 0 ? Math.round((okCount / requests) * 1000) / 10 : 0,
    latencyAvg: requests > 0 ? Math.round(msSum / requests) : 0,
    latencyP50: percentile(latencies, 50),
    latencyP95: percentile(latencies, 95),
    latencyPointCount: latencies.length,
    tokensIn,
    tokensOut,
    tokensTotal: tokensIn + tokensOut,
    tokensKnown,
    costUsd: Math.round(costUsd * 1e6) / 1e6,
    hasCost,
    activeModels: models.size,
    retryCount,
    errByKind,
  };
}

export interface TimeBucket {
  ts: number;
  label: string;
  ok: number;
  err: number;
  total: number;
  latencyP50: number;
  latencyP95: number;
  latencyCount: number;
  tokensIn: number;
  tokensOut: number;
}

function formatBucketLabel(ts: number, range: UsageRange): string {
  const d = new Date(ts);
  if (range === '1h') {
    return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  }
  if (range === '24h') {
    return `${String(d.getHours()).padStart(2, '0')}:00`;
  }
  const month = d.toLocaleString('en-US', { month: 'short' });
  return `${month} ${d.getDate()}`;
}

export function buildTimeBuckets(
  spec: RangeSpec,
  events: readonly UsageEvent[],
  rollups?: readonly UsageRollup[]
): TimeBucket[] {
  const endBucket = Math.floor(spec.to / spec.bucketMs) * spec.bucketMs;
  const start = endBucket - (spec.bucketCount - 1) * spec.bucketMs;
  const buckets: {
    ts: number;
    label: string;
    ok: number;
    err: number;
    latencies: number[];
    msSum: number;
    msMax: number;
    msCount: number;
    tokensIn: number;
    tokensOut: number;
  }[] = [];

  for (let i = 0; i < spec.bucketCount; i++) {
    const ts = start + i * spec.bucketMs;
    buckets.push({
      ts,
      label: formatBucketLabel(ts, spec.range),
      ok: 0,
      err: 0,
      latencies: [],
      msSum: 0,
      msMax: 0,
      msCount: 0,
      tokensIn: 0,
      tokensOut: 0,
    });
  }

  const placeIndex = (ts: number) => Math.floor((ts - start) / spec.bucketMs);

  if (events.length > 0) {
    for (const ev of events) {
      const idx = placeIndex(ev.ts);
      if (idx < 0 || idx >= buckets.length) continue;
      const b = buckets[idx];
      if (ev.ok) {
        b.ok += 1;
        b.latencies.push(ev.ms);
      } else {
        b.err += 1;
      }
      b.tokensIn += ev.tokensIn ?? 0;
      b.tokensOut += ev.tokensOut ?? 0;
    }
  } else if (rollups && rollups.length > 0) {
    for (const r of rollups) {
      const idx = placeIndex(r.bucket);
      if (idx < 0 || idx >= buckets.length) continue;
      const b = buckets[idx];
      b.ok += r.okCount;
      b.err += r.errCount;
      b.msSum += r.msSum;
      b.msCount += r.requests;
      if (r.msMax > b.msMax) b.msMax = r.msMax;
      b.tokensIn += r.tokensIn;
      b.tokensOut += r.tokensOut;
    }
  }

  return buckets.map((b) => {
    let latencyP50 = 0;
    let latencyP95 = 0;
    let latencyCount = b.latencies.length;
    if (b.latencies.length > 0) {
      b.latencies.sort((a, c) => a - c);
      latencyP50 = percentile(b.latencies, 50);
      latencyP95 = percentile(b.latencies, 95);
    } else if (b.msCount > 0) {
      latencyP50 = Math.round(b.msSum / b.msCount);
      latencyP95 = b.msMax;
      latencyCount = b.msCount;
    }
    return {
      ts: b.ts,
      label: b.label,
      ok: b.ok,
      err: b.err,
      total: b.ok + b.err,
      latencyP50,
      latencyP95,
      latencyCount,
      tokensIn: b.tokensIn,
      tokensOut: b.tokensOut,
    };
  });
}

export function buildMinuteSparkline(
  events: readonly UsageEvent[],
  keyId: string,
  now = Date.now()
): number[] {
  const bins = new Array<number>(60).fill(0);
  const start = now - HOUR_MS;
  for (const ev of events) {
    if (ev.keyId !== keyId || ev.op !== 'chat') continue;
    if (ev.ts < start || ev.ts > now) continue;
    const idx = Math.min(59, Math.max(0, Math.floor((ev.ts - start) / 60_000)));
    bins[idx] += 1;
  }
  return bins;
}

export interface KeyBreakdownRow {
  keyId: string;
  label: string;
  providerId: string;
  last4: string;
  requests: number;
  okCount: number;
  errCount: number;
  successRate: number;
  tokensTotal: number;
  costUsd: number;
  hasCost: boolean;
  latencyAvg: number;
}

export function buildBreakdownByKey(
  events: readonly UsageEvent[],
  keys: readonly SavedKey[]
): KeyBreakdownRow[] {
  const keyMap = new Map(keys.map((k) => [k.id, k]));
  const acc = new Map<
    string,
    { providerId: string; requests: number; ok: number; err: number; tokens: number; cost: number; hasCost: boolean; msSum: number }
  >();

  for (const ev of events) {
    let row = acc.get(ev.keyId);
    if (!row) {
      row = {
        providerId: ev.providerId,
        requests: 0,
        ok: 0,
        err: 0,
        tokens: 0,
        cost: 0,
        hasCost: false,
        msSum: 0,
      };
      acc.set(ev.keyId, row);
    }
    row.requests += 1;
    if (ev.ok) row.ok += 1;
    else row.err += 1;
    row.tokens += (ev.tokensIn ?? 0) + (ev.tokensOut ?? 0);
    if (ev.costUsd !== undefined) {
      row.hasCost = true;
      row.cost += ev.costUsd;
    }
    row.msSum += ev.ms;
  }

  return Array.from(acc.entries())
    .map(([keyId, row]) => {
      const k = keyMap.get(keyId);
      return {
        keyId,
        label: k?.label ?? 'Removed key',
        providerId: k?.providerId ?? row.providerId,
        last4: k?.last4 ?? '••••',
        requests: row.requests,
        okCount: row.ok,
        errCount: row.err,
        successRate: row.requests > 0 ? Math.round((row.ok / row.requests) * 100) : 0,
        tokensTotal: row.tokens,
        costUsd: Math.round(row.cost * 1e6) / 1e6,
        hasCost: row.hasCost,
        latencyAvg: row.requests > 0 ? Math.round(row.msSum / row.requests) : 0,
      };
    })
    .sort((a, b) => b.requests - a.requests);
}

export interface ModelBreakdownRow {
  model: string;
  providerId: string;
  requests: number;
  okCount: number;
  errCount: number;
  successRate: number;
  tokensTotal: number;
  costUsd: number;
  hasCost: boolean;
  latencyAvg: number;
}

export function buildBreakdownByModel(
  events: readonly UsageEvent[],
  top = 8
): ModelBreakdownRow[] {
  const acc = new Map<
    string,
    { model: string; providerId: string; requests: number; ok: number; err: number; tokens: number; cost: number; hasCost: boolean; msSum: number }
  >();

  for (const ev of events) {
    const model = ev.model || '(unknown)';
    const id = `${ev.providerId}::${model}`;
    let row = acc.get(id);
    if (!row) {
      row = {
        model,
        providerId: ev.providerId,
        requests: 0,
        ok: 0,
        err: 0,
        tokens: 0,
        cost: 0,
        hasCost: false,
        msSum: 0,
      };
      acc.set(id, row);
    }
    row.requests += 1;
    if (ev.ok) row.ok += 1;
    else row.err += 1;
    row.tokens += (ev.tokensIn ?? 0) + (ev.tokensOut ?? 0);
    if (ev.costUsd !== undefined) {
      row.hasCost = true;
      row.cost += ev.costUsd;
    }
    row.msSum += ev.ms;
  }

  return Array.from(acc.values())
    .sort((a, b) => b.requests - a.requests)
    .slice(0, top)
    .map((r) => ({
      model: r.model,
      providerId: r.providerId,
      requests: r.requests,
      okCount: r.ok,
      errCount: r.err,
      successRate: r.requests > 0 ? Math.round((r.ok / r.requests) * 100) : 0,
      tokensTotal: r.tokens,
      costUsd: Math.round(r.cost * 1e6) / 1e6,
      hasCost: r.hasCost,
      latencyAvg: r.requests > 0 ? Math.round(r.msSum / r.requests) : 0,
    }));
}

export interface KindHelpText {
  title: string;
  en: string;
  bn: string;
  action: 'replace_key' | 'dashboard' | 'switch_model' | 'retry' | 'none';
}

export function kindHelp(kind: LlmErrorKind | string): KindHelpText {
  switch (kind) {
    case 'auth':
      return {
        title: 'Key rejected',
        en: 'Your API key was declined or expired. Re-enter a valid key.',
        bn: 'আপনার API key টি বাতিল বা মেয়াদোত্তীর্ণ হয়েছে। সঠিক key দিন।',
        action: 'replace_key',
      };
    case 'credits':
      return {
        title: 'No credits left',
        en: 'Billing balance ran out. Add credit or switch to a free model.',
        bn: 'ব্যালেন্স শেষ হয়ে গেছে। ক্রেডিট যোগ করুন অথবা ফ্রি মডেল ব্যবহার করুন।',
        action: 'dashboard',
      };
    case 'rate':
      return {
        title: 'Rate limit hit',
        en: 'Too many requests in a short time. Wait a minute or switch model.',
        bn: 'কম সময়ে বেশি অনুরোধ হয়েছে। একটু অপেক্ষা করুন বা মডেল বদলান।',
        action: 'switch_model',
      };
    case 'server':
      return {
        title: 'Provider busy',
        en: 'The provider server returned a temporary error. Retry shortly.',
        bn: 'প্রোভাইডার সার্ভার এখন ব্যস্ত। কিছুক্ষণ পর আবার চেষ্টা করুন।',
        action: 'retry',
      };
    case 'network':
      return {
        title: 'Connection failed',
        en: 'Could not reach the provider. Check your internet connection.',
        bn: 'প্রোভাইডারের সাথে সংযোগ হয়নি। ইন্টারনেট সংযোগ পরীক্ষা করুন।',
        action: 'retry',
      };
    case 'timeout':
      return {
        title: 'Request timed out',
        en: 'The model took too long to reply. Try a faster model.',
        bn: 'উত্তর দিতে বেশি সময় লেগেছে। দ্রুত কোনো মডেল চেষ্টা করুন।',
        action: 'switch_model',
      };
    case 'cors':
      return {
        title: 'Browser blocked (CORS)',
        en: 'This endpoint blocks direct browser calls. Try OpenRouter or Gemini.',
        bn: 'এই endpoint সরাসরি ব্রাউজার থেকে কল ব্লক করে। OpenRouter বা Gemini ব্যবহার করুন।',
        action: 'switch_model',
      };
    case 'truncated':
      return {
        title: 'Cut off early',
        en: 'The model hit its output limit before finishing. Retry or change model.',
        bn: 'লেখা শেষ হওয়ার আগেই থেমে গেছে। আবার চেষ্টা করুন বা মডেল বদলান।',
        action: 'switch_model',
      };
    case 'parse':
      return {
        title: 'Invalid reply format',
        en: 'The model did not return valid JSON. Retry or pick a stronger model.',
        bn: 'সঠিক JSON ফরম্যাট পাওয়া যায়নি। আবার চেষ্টা করুন বা অন্য মডেল নিন।',
        action: 'switch_model',
      };
    case 'abort':
      return {
        title: 'Cancelled',
        en: 'Request was stopped before finishing.',
        bn: 'অনুরোধটি শেষ হওয়ার আগেই বন্ধ করা হয়েছে।',
        action: 'none',
      };
    case 'model':
    default:
      return {
        title: 'Model error',
        en: 'The provider could not run this model request. Try another model.',
        bn: 'এই মডেলে অনুরোধ সম্পন্ন হয়নি। অন্য একটি মডেল বেছে নিন।',
        action: 'switch_model',
      };
  }
}

export interface ErrorBreakdownRow {
  kind: string;
  count: number;
  pct: number;
  help: KindHelpText;
}

export function buildErrorBreakdown(events: readonly UsageEvent[]): ErrorBreakdownRow[] {
  const counts = new Map<string, number>();
  let total = 0;
  for (const ev of events) {
    if (ev.ok) continue;
    const k = ev.kind ?? 'model';
    counts.set(k, (counts.get(k) ?? 0) + 1);
    total += 1;
  }
  return Array.from(counts.entries())
    .sort((a, b) => b[1] - a[1])
    .map(([kind, count]) => ({
      kind,
      count,
      pct: total > 0 ? Math.round((count / total) * 100) : 0,
      help: kindHelp(kind),
    }));
}

export interface LiveBalanceSnapshot {
  supported: boolean;
  ok?: boolean;
  keyId?: string;
  providerId?: string;
  openrouter?: {
    limit: number | null;
    limitRemaining: number | null;
    usage: number;
    usageDaily?: number;
    usageWeekly?: number;
    usageMonthly?: number;
    isFreeTier?: boolean;
  };
  deepseek?: {
    isAvailable: boolean;
    balances: {
      currency: string;
      totalBalance: number;
      grantedBalance?: number;
      toppedUpBalance?: number;
    }[];
  };
}

export type InsightSeverity = 'error' | 'warn' | 'info';

export interface UsageInsight {
  id: string;
  severity: InsightSeverity;
  title: string;
  body: string;
  bn: string;
  action?: 'replace_key' | 'open_dashboard' | 'open_models' | 'check_live';
  keyId?: string;
}

const SEVERITY_RANK: Record<InsightSeverity, number> = {
  error: 0,
  warn: 1,
  info: 2,
};

/**
 * Computes up to 3 prioritized, deterministic insights from usage summary + live checks.
 */
export function computeInsights(
  summary: UsageSummary,
  events: readonly UsageEvent[],
  liveSnapshots: readonly LiveBalanceSnapshot[] = []
): UsageInsight[] {
  const out: UsageInsight[] = [];

  // 1. Low credits / balance
  for (const snap of liveSnapshots) {
    if (!snap.supported || !snap.ok) continue;
    if (snap.openrouter) {
      const { limit, limitRemaining, isFreeTier } = snap.openrouter;
      if (
        limit !== null &&
        limit > 0 &&
        limitRemaining !== null &&
        (limitRemaining <= 0.5 || limitRemaining / limit < 0.1)
      ) {
        out.push({
          id: 'credits_low',
          severity: 'error',
          title: 'OpenRouter credit running low',
          body: `Only $${limitRemaining.toFixed(2)} left of $${limit.toFixed(2)}. Top up or pick a :free model.`,
          bn: `ক্রেডিট প্রায় শেষ ($${limitRemaining.toFixed(2)} বাকি)। টপ আপ করুন বা ফ্রি মডেল নিন।`,
          action: 'open_dashboard',
          keyId: snap.keyId,
        });
        break;
      }
      // 8. Free tier cap hint
      if (isFreeTier && (summary.errByKind.rate ?? 0) >= 5) {
        out.push({
          id: 'free_tier_cap',
          severity: 'info',
          title: 'Free-tier limit reached often',
          body: 'OpenRouter free models throttle quickly. Wait briefly or add a Gemini/Groq key.',
          bn: 'ফ্রি মডেলে দ্রুত লিমিট আসে। একটু অপেক্ষা করুন অথবা Gemini/Groq key যোগ করুন।',
          action: 'open_dashboard',
          keyId: snap.keyId,
        });
      }
    }
    if (snap.deepseek) {
      const primary = snap.deepseek.balances[0];
      if (!snap.deepseek.isAvailable || (primary && primary.totalBalance < 1)) {
        out.push({
          id: 'credits_low',
          severity: 'error',
          title: 'DeepSeek balance is low',
          body: snap.deepseek.isAvailable
            ? `Balance is ${primary?.currency ?? 'USD'} ${primary?.totalBalance.toFixed(2)}.`
            : 'DeepSeek reports your balance is unavailable for API calls.',
          bn: 'DeepSeek ব্যালেন্স কম বা শেষ হয়ে গেছে। ড্যাশবোর্ডে টপ আপ করুন।',
          action: 'open_dashboard',
          keyId: snap.keyId,
        });
        break;
      }
    }
  }

  // 2. Auth errors
  if ((summary.errByKind.auth ?? 0) >= 2) {
    const authEv = events.find((e) => !e.ok && e.kind === 'auth');
    out.push({
      id: 'auth_error',
      severity: 'error',
      title: 'API key rejected repeatedly',
      body: `${summary.errByKind.auth} requests failed with key/auth errors.`,
      bn: `${summary.errByKind.auth} বার key বাতিল হয়েছে। নতুন key বসান।`,
      action: 'replace_key',
      keyId: authEv?.keyId,
    });
  }

  // 3. CORS block
  if ((summary.errByKind.cors ?? 0) >= 1) {
    out.push({
      id: 'cors_block',
      severity: 'error',
      title: 'Direct browser access blocked',
      body: 'One provider blocked browser requests (CORS). Switch to Gemini, OpenRouter, or Claude.',
      bn: 'ব্রাউজার থেকে সরাসরি সংযোগ ব্লক হয়েছে। Gemini বা OpenRouter ব্যবহার করুন।',
      action: 'open_models',
    });
  }

  // 4. Rate limits
  if ((summary.errByKind.rate ?? 0) >= 3) {
    out.push({
      id: 'rate_limit',
      severity: 'warn',
      title: 'Frequent rate limits',
      body: `${summary.errByKind.rate} requests hit provider limits. Slow down or switch models.`,
      bn: `${summary.errByKind.rate} বার লিমিট অতিক্রম করেছে। অন্য মডেল চেষ্টা করুন।`,
      action: 'open_models',
    });
  }

  // 5. High error rate
  if (summary.requests >= 5 && summary.errCount / summary.requests >= 0.3) {
    out.push({
      id: 'high_error_rate',
      severity: 'warn',
      title: `High failure rate (${Math.round((summary.errCount / summary.requests) * 100)}%)`,
      body: `${summary.errCount} of ${summary.requests} requests failed in this range.`,
      bn: `মোট ${summary.requests}টির মধ্যে ${summary.errCount}টি অনুরোধ ব্যর্থ হয়েছে।`,
    });
  }

  // 6. Slow latency
  if (summary.latencyPointCount >= 3 && summary.latencyP95 >= 20_000) {
    out.push({
      id: 'slow_latency',
      severity: 'info',
      title: 'Responses are slow',
      body: `Slowest 5% of replies took ${(summary.latencyP95 / 1000).toFixed(1)}s+. Try a faster Flash/Mini model.`,
      bn: `উত্তর আসতে বেশি সময় লাগছে। দ্রুত Flash বা Mini মডেল বেছে নিন।`,
      action: 'open_models',
    });
  }

  // 7. Heavy quirk retries
  if (summary.okCount >= 4 && summary.retryCount / summary.okCount >= 0.25) {
    out.push({
      id: 'heavy_retries',
      severity: 'info',
      title: 'Extra retries needed',
      body: `${summary.retryCount} replies needed automatic compatibility retries.`,
      bn: `${summary.retryCount}টি উত্তরে স্বয়ংক্রিয় রিট্রাই লেগেছে।`,
    });
  }

  // Deduplicate by id, sort by severity, max 3
  const seen = new Set<string>();
  return out
    .filter((item) => {
      if (seen.has(item.id)) return false;
      seen.add(item.id);
      return true;
    })
    .sort((a, b) => SEVERITY_RANK[a.severity] - SEVERITY_RANK[b.severity])
    .slice(0, 3);
}

export type KeyDisplayState = 'missing' | 'credits' | 'auth' | 'rate' | 'cors' | 'ok' | 'idle';

export function deriveKeyDisplayState(params: {
  missingSecret: boolean;
  live?: LiveBalanceSnapshot;
  recentEvents?: readonly UsageEvent[];
}): KeyDisplayState {
  if (params.missingSecret) return 'missing';
  if (params.live?.supported && params.live.ok) {
    if (params.live.deepseek && !params.live.deepseek.isAvailable) return 'credits';
    if (
      params.live.openrouter &&
      params.live.openrouter.limit !== null &&
      params.live.openrouter.limit > 0 &&
      params.live.openrouter.limitRemaining !== null &&
      params.live.openrouter.limitRemaining <= 0
    ) {
      return 'credits';
    }
  }
  const latestBad = params.recentEvents?.find((e) => !e.ok);
  const latestOk = params.recentEvents?.find((e) => e.ok);
  if (latestBad && (!latestOk || latestBad.ts >= latestOk.ts)) {
    if (latestBad.kind === 'credits') return 'credits';
    if (latestBad.kind === 'auth') return 'auth';
    if (latestBad.kind === 'rate') return 'rate';
    if (latestBad.kind === 'cors') return 'cors';
  }
  if (params.recentEvents && params.recentEvents.length > 0) return 'ok';
  return 'idle';
}
