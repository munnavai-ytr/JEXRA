import { describe, expect, test } from 'bun:test';
import {
  classifyAdminError,
  computeFunnelMetrics,
  errorSpike,
  parseAiOverview,
  topFailingProvider,
} from '../lib/admin/aiStats.ts';
import {
  fmtCompact,
  fmtMs,
  fmtPct,
  rateDelta,
  shortId,
  successRate,
  timeAgo,
} from '../lib/admin/format.ts';

describe('parseAiOverview', () => {
  test('parses valid payload with string numbers and sorts arrays', () => {
    const out = parseAiOverview({
      since: '2026-12-01T00:00:00Z',
      hours: '24',
      bucket_seconds: '3600',
      totals: {
        requests: '120',
        ok: 110,
        errors: '10',
        p50_ms: 420,
        p95_ms: '1850',
        tokens_in: '5000',
        tokens_out: 2500,
        active_users: '9',
      },
      by_provider: [
        { provider: 'openai', requests: 20, ok: 20, errors: 0, p50_ms: 300, p95_ms: 800, tokens_in: 100, tokens_out: 50, users: 2 },
        { provider: 'openrouter', requests: 100, ok: 90, errors: 10, p50_ms: 500, p95_ms: 2100, tokens_in: 4900, tokens_out: 2450, users: 7 },
      ],
      by_model: [
        { provider: 'openrouter', model: 'm-small', requests: 10, ok: 9, errors: 1, p95_ms: 900 },
        { provider: 'openrouter', model: 'm-big', requests: 90, ok: 81, errors: 9, p95_ms: 2100 },
      ],
      by_error: [
        { error_kind: 'rate', provider: 'openrouter', count: 2 },
        { error_kind: 'auth', provider: 'openrouter', count: 8 },
      ],
      series: [{ t: '2026-12-01T00:00:00Z', requests: 10, errors: 1 }],
      exports: { ok: 4, failed: 1, avg_ms: 12000, avg_ms_per_frame: 20, by_res: { '720p': 4 }, by_reason: { oom: 1 }, by_tier: { mid: 4 } },
      funnel: { idea: 20, script_ok: 15 },
      key_events: [{ provider: 'openrouter', action: 'test', ok: 5, failed: 1, count: 6 }],
    });

    expect(out.hours).toBe(24);
    expect(out.totals.requests).toBe(120);
    expect(out.totals.p95_ms).toBe(1850);
    expect(out.by_provider[0].provider).toBe('openrouter');
    expect(out.by_model[0].model).toBe('m-big');
    expect(out.by_error[0].error_kind).toBe('auth');
    expect(out.exports.avg_ms_per_frame).toBe(20);
    expect(out.funnel.idea).toBe(20);
  });

  test('handles null, {}, and wrong types safely', () => {
    for (const bad of [null, undefined, {}, [], 'oops', 42]) {
      const out = parseAiOverview(bad, 48);
      expect(out.hours).toBe(48);
      expect(out.totals.requests).toBe(0);
      expect(out.by_provider).toEqual([]);
      expect(out.series).toEqual([]);
      expect(out.funnel).toEqual({});
    }
  });

  test('caps large arrays and clamps hours', () => {
    const models = Array.from({ length: 40 }, (_, i) => ({
      provider: 'p',
      model: `m-${i}`,
      requests: i,
      ok: i,
      errors: 0,
      p95_ms: 100,
    }));
    const series = Array.from({ length: 200 }, (_, i) => ({
      t: `2026-12-01T00:${i % 60}:00Z`,
      requests: 1,
      errors: 0,
    }));
    const out = parseAiOverview({ hours: 9999, by_model: models, series });
    expect(out.hours).toBe(720);
    expect(out.by_model.length).toBe(15);
    expect(out.series.length).toBe(120);
  });
});

describe('classifyAdminError', () => {
  test('classifies missing table/RPC, auth, offline, and other', () => {
    expect(classifyAdminError({ code: '42883' })).toBe('not-setup');
    expect(classifyAdminError({ code: '42P01' })).toBe('not-setup');
    expect(classifyAdminError({ code: 'PGRST202' })).toBe('not-setup');
    expect(classifyAdminError({ code: 'PGRST205' })).toBe('not-setup');
    expect(classifyAdminError({ status: 404 })).toBe('not-setup');
    expect(classifyAdminError({ message: 'function public.get_admin_ai_overview does not exist' })).toBe('not-setup');
    expect(classifyAdminError({ code: '42501' })).toBe('not-authorized');
    expect(classifyAdminError({ message: 'not authorized' })).toBe('not-authorized');
    expect(classifyAdminError(new TypeError('Failed to fetch'))).toBe('offline');
    expect(classifyAdminError({ message: 'NetworkError when attempting to fetch resource.' })).toBe('offline');
    expect(classifyAdminError({ message: 'boom' })).toBe('other');
  });
});

describe('formatters', () => {
  test('formats successRate, pct, ms, compact, shortId, timeAgo, rateDelta', () => {
    expect(successRate(9, 10)).toBe(90);
    expect(successRate(0, 0)).toBe(0);
    expect(fmtPct(90.0)).toBe('90%');
    expect(fmtPct(91.4)).toBe('91.4%');
    expect(fmtMs(450)).toBe('450 ms');
    expect(fmtMs(2340)).toBe('2.3 s');
    expect(fmtMs(125_000)).toBe('2m 05s');
    expect(fmtMs(null)).toBe('—');
    expect(fmtCompact(950)).toBe('950');
    expect(fmtCompact(12_300)).toBe('12.3k');
    expect(fmtCompact(2_500_000)).toBe('2.5M');
    expect(shortId('12345678-abcd-efgh')).toBe('12345678');
    expect(shortId(null)).toBe('—');
    const now = Date.parse('2026-12-19T12:00:00Z');
    expect(timeAgo(now - 2000, now)).toBe('just now');
    expect(timeAgo(now - 45_000, now)).toBe('45s ago');
    expect(timeAgo(now - 180_000, now)).toBe('3m ago');
    expect(timeAgo(now - 7_200_000, now)).toBe('2h ago');
    expect(timeAgo(now - 172_800_000, now)).toBe('2d ago');
    expect(rateDelta(120, 100)).toBe('+20%');
    expect(rateDelta(80, 100)).toBe('-20%');
    expect(rateDelta(10, 0)).toBeNull();
  });
});

describe('errorSpike & topFailingProvider & computeFunnelMetrics', () => {
  test('detects positive spike, ignores low volume and flat baseline', () => {
    const spikeSeries = [
      { t: '1', requests: 20, errors: 1 },
      { t: '2', requests: 20, errors: 1 },
      { t: '3', requests: 10, errors: 5 },
      { t: '4', requests: 10, errors: 4 },
    ];
    expect(errorSpike(spikeSeries, 2).spike).toBe(true);

    const lowVol = [{ t: '1', requests: 4, errors: 4 }];
    expect(errorSpike(lowVol, 1).spike).toBe(false);

    const steady = [
      { t: '1', requests: 20, errors: 6 },
      { t: '2', requests: 20, errors: 6 },
    ];
    expect(errorSpike(steady, 1).spike).toBe(false);
  });

  test('topFailingProvider respects minRequests threshold', () => {
    const rows = [
      { provider: 'tiny', requests: 2, ok: 0, errors: 2, p50_ms: 0, p95_ms: 0, tokens_in: 0, tokens_out: 0, users: 1 },
      { provider: 'groq', requests: 10, ok: 7, errors: 3, p50_ms: 0, p95_ms: 0, tokens_in: 0, tokens_out: 0, users: 3 },
      { provider: 'openai', requests: 10, ok: 9, errors: 1, p50_ms: 0, p95_ms: 0, tokens_in: 0, tokens_out: 0, users: 4 },
    ];
    const best = topFailingProvider(rows, 5);
    expect(best?.provider).toBe('groq');
    expect(best?.errorRate).toBe(30);
  });

  test('computeFunnelMetrics fills missing steps with 0', () => {
    const metrics = computeFunnelMetrics({ idea: 10, script_ok: 5, export_ok: 2 });
    expect(metrics.length).toBe(7);
    expect(metrics[0]).toEqual({ step: 'idea', count: 10, conversionPct: null });
    expect(metrics[1]).toEqual({ step: 'script_ok', count: 5, conversionPct: 50 });
    expect(metrics[2]).toEqual({ step: 'review', count: 0, conversionPct: 0 });
    expect(metrics[3]).toEqual({ step: 'preview', count: 0, conversionPct: null });
  });
});
