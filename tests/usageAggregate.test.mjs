import { describe, expect, it } from 'bun:test';
import {
  buildBreakdownByKey,
  buildBreakdownByModel,
  buildErrorBreakdown,
  buildMinuteSparkline,
  buildTimeBuckets,
  computeInsights,
  deriveKeyDisplayState,
  kindHelp,
  rangeSpec,
  summarize,
} from '../lib/ai/usage/aggregate.ts';

const NOW = 1_750_000_000_000;

function makeEv(overrides = {}) {
  return {
    ts: NOW - 60_000,
    keyId: 'k1',
    providerId: 'openrouter',
    model: 'google/gemini-2.5-flash',
    op: 'chat',
    ok: true,
    ms: 1200,
    tokensIn: 100,
    tokensOut: 200,
    costUsd: 0.001,
    ...overrides,
  };
}

describe('usage aggregate & insights', () => {
  it('computes accurate summary percentiles, rates, and tokens', () => {
    const events = [
      makeEv({ ms: 100 }),
      makeEv({ ms: 200 }),
      makeEv({ ms: 300 }),
      makeEv({ ms: 400 }),
      makeEv({ ms: 500 }),
      makeEv({ ok: false, kind: 'rate', status: 429, ms: 9999, tokensIn: undefined, tokensOut: undefined, costUsd: undefined }),
    ];
    const s = summarize(events);
    expect(s.requests).toBe(6);
    expect(s.okCount).toBe(5);
    expect(s.errCount).toBe(1);
    expect(s.successRate).toBeCloseTo(83.3, 1);
    expect(s.latencyP50).toBe(300);
    expect(s.latencyP95).toBe(500);
    expect(s.tokensTotal).toBe(1500);
    expect(s.hasCost).toBe(true);
    expect(s.costUsd).toBeCloseTo(0.005, 6);
    expect(s.errByKind.rate).toBe(1);
  });

  it('builds time buckets and 60-minute sparklines', () => {
    const spec = rangeSpec('24h', NOW);
    const events = [
      makeEv({ ts: NOW - 30_000 }),
      makeEv({ ts: NOW - 2 * 60_000, ok: false, kind: 'timeout' }),
      makeEv({ ts: NOW - 2 * 60 * 60_000 }),
    ];
    const buckets = buildTimeBuckets(spec, events);
    expect(buckets.length).toBe(24);
    expect(buckets.reduce((s, b) => s + b.total, 0)).toBe(3);

    const spark = buildMinuteSparkline(events, 'k1', NOW);
    expect(spark.length).toBe(60);
    expect(spark.reduce((a, b) => a + b, 0)).toBe(2);
  });

  it('builds key, model, and error breakdowns with EN+BN help for all kinds', () => {
    const events = [
      makeEv({ keyId: 'k1', model: 'm1' }),
      makeEv({ keyId: 'k1', model: 'm1', ok: false, kind: 'cors' }),
      makeEv({ keyId: 'k2', model: 'm2', providerId: 'groq' }),
    ];
    const keys = [
      { id: 'k1', label: 'Main OR', providerId: 'openrouter', last4: '1234' },
      { id: 'k2', label: 'Fast Groq', providerId: 'groq', last4: '5678' },
    ];
    expect(buildBreakdownByKey(events, keys)[0].requests).toBe(2);
    expect(buildBreakdownByModel(events, 8)[0].model).toBe('m1');
    const errs = buildErrorBreakdown(events);
    expect(errs[0].kind).toBe('cors');
    expect(errs[0].help.bn.length).toBeGreaterThan(5);

    const allKinds = ['auth', 'credits', 'rate', 'server', 'network', 'timeout', 'cors', 'truncated', 'parse', 'model', 'abort'];
    for (const k of allKinds) {
      const h = kindHelp(k);
      expect(h.en.length).toBeGreaterThan(5);
      expect(h.bn.length).toBeGreaterThan(5);
    }
  });

  it('caps insights at 3 sorted by severity', () => {
    const events = [
      makeEv({ ok: false, kind: 'auth', ms: 25_000 }),
      makeEv({ ok: false, kind: 'auth', ms: 25_000 }),
      makeEv({ ok: false, kind: 'cors', ms: 25_000 }),
      makeEv({ ok: false, kind: 'rate', ms: 25_000 }),
      makeEv({ ok: false, kind: 'rate', ms: 25_000 }),
      makeEv({ ok: false, kind: 'rate', ms: 25_000 }),
      makeEv({ ok: true, ms: 25_000, attempt: 2 }),
      makeEv({ ok: true, ms: 25_000, attempt: 2 }),
      makeEv({ ok: true, ms: 25_000, attempt: 2 }),
      makeEv({ ok: true, ms: 25_000, attempt: 2 }),
    ];
    const summary = summarize(events);
    const live = [
      {
        supported: true,
        ok: true,
        keyId: 'k1',
        providerId: 'openrouter',
        openrouter: { limit: 10, limitRemaining: 0.4, usage: 9.6, isFreeTier: true },
      },
    ];
    const insights = computeInsights(summary, events, live);
    expect(insights.length).toBe(3);
    expect(insights.every((i) => i.severity === 'error')).toBe(true);
    expect(insights.map((i) => i.id)).toContain('credits_low');
  });

  it('derives key display states honestly', () => {
    expect(deriveKeyDisplayState({ missingSecret: true })).toBe('missing');
    expect(
      deriveKeyDisplayState({
        missingSecret: false,
        live: { supported: true, ok: true, deepseek: { isAvailable: false, balances: [] } },
      })
    ).toBe('credits');
    expect(
      deriveKeyDisplayState({
        missingSecret: false,
        recentEvents: [makeEv({ ok: false, kind: 'auth', ts: NOW })],
      })
    ).toBe('auth');
    expect(deriveKeyDisplayState({ missingSecret: false, recentEvents: [makeEv()] })).toBe('ok');
    expect(deriveKeyDisplayState({ missingSecret: false, recentEvents: [] })).toBe('idle');
  });

  it('aggregates 1,500 events well within phone performance budget (<150ms)', () => {
    const big = Array.from({ length: 1500 }, (_, i) =>
      makeEv({
        ts: NOW - i * 30_000,
        keyId: i % 3 === 0 ? 'k1' : 'k2',
        model: `model-${i % 10}`,
        ok: i % 7 !== 0,
        kind: i % 7 === 0 ? 'rate' : undefined,
        ms: 400 + (i % 40) * 100,
      })
    );
    const t0 = performance.now();
    const spec = rangeSpec('24h', NOW);
    const sum = summarize(big);
    const buckets = buildTimeBuckets(spec, big);
    const byModel = buildBreakdownByModel(big, 8);
    const ins = computeInsights(sum, big, []);
    const dt = performance.now() - t0;

    expect(sum.requests).toBe(1500);
    expect(buckets.length).toBe(24);
    expect(byModel.length).toBe(8);
    expect(ins.length).toBeLessThanOrEqual(3);
    expect(dt).toBeLessThan(150);
  });
});
