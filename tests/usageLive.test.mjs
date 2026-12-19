import { describe, expect, it } from 'bun:test';
import { fetchLiveInfo, nextBackoffMs, supportsLiveBalance } from '../lib/ai/usage/live.ts';

describe('live provider balance checks', () => {
  it('supports only OpenRouter and DeepSeek', () => {
    expect(supportsLiveBalance('openrouter')).toBe(true);
    expect(supportsLiveBalance('deepseek')).toBe(true);
    expect(supportsLiveBalance('openai')).toBe(false);
    expect(supportsLiveBalance('gemini')).toBe(false);
    expect(supportsLiveBalance('anthropic')).toBe(false);
  });

  it('parses OpenRouter /key response with minimal Authorization header', async () => {
    let seenUrl = '';
    let seenAuth = '';
    const res = await fetchLiveInfo({
      providerId: 'openrouter',
      baseUrl: 'https://openrouter.ai/api/v1',
      secret: 'sk-or-v1-TESTKEY0000',
      fetchImpl: async (url, init) => {
        seenUrl = String(url);
        seenAuth = init?.headers?.Authorization ?? '';
        return new Response(
          JSON.stringify({
            data: {
              label: 'should-be-ignored',
              limit: 10,
              limit_remaining: 7.25,
              usage: 2.75,
              usage_daily: 0.15,
              usage_weekly: 1.0,
              usage_monthly: 2.75,
              is_free_tier: false,
            },
          }),
          { status: 200 }
        );
      },
    });

    expect(seenUrl).toBe('https://openrouter.ai/api/v1/key');
    expect(seenAuth).toBe('Bearer sk-or-v1-TESTKEY0000');
    expect(res.supported).toBe(true);
    expect(res.ok).toBe(true);
    if (res.supported && res.ok) {
      expect(res.openrouter?.limit).toBe(10);
      expect(res.openrouter?.limitRemaining).toBe(7.25);
      expect(res.openrouter?.usageDaily).toBe(0.15);
      expect(res.openrouter?.isFreeTier).toBe(false);
    }
  });

  it('parses DeepSeek /user/balance from root origin even when baseUrl ends in /v1', async () => {
    let seenUrl = '';
    const res = await fetchLiveInfo({
      providerId: 'deepseek',
      baseUrl: 'https://api.deepseek.com/v1',
      secret: 'sk-TESTKEY00000000',
      fetchImpl: async (url) => {
        seenUrl = String(url);
        return new Response(
          JSON.stringify({
            is_available: true,
            balance_infos: [
              {
                currency: 'USD',
                total_balance: '4.50',
                granted_balance: '0.00',
                topped_up_balance: '4.50',
              },
            ],
          }),
          { status: 200 }
        );
      },
    });

    expect(seenUrl).toBe('https://api.deepseek.com/user/balance');
    expect(res.supported && res.ok).toBe(true);
    if (res.supported && res.ok) {
      expect(res.deepseek?.isAvailable).toBe(true);
      expect(res.deepseek?.balances[0].totalBalance).toBe(4.5);
    }
  });

  it('maps auth errors and never leaks secret in message', async () => {
    const secret = 'sk-or-v1-TESTKEY0000';
    const res = await fetchLiveInfo({
      providerId: 'openrouter',
      baseUrl: 'https://openrouter.ai/api/v1',
      secret,
      fetchImpl: async () => new Response(`bad key ${secret}`, { status: 401 }),
    });
    expect(res.supported).toBe(true);
    expect(res.ok).toBe(false);
    if (res.supported && !res.ok) {
      expect(res.kind).toBe('auth');
      expect(res.message).not.toContain(secret);
    }
  });

  it('returns supported:false for unsupported providers without calling fetch', async () => {
    let called = false;
    const res = await fetchLiveInfo({
      providerId: 'gemini',
      baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai',
      secret: 'AIzaTESTKEY0000000000',
      fetchImpl: async () => {
        called = true;
        return new Response('{}', { status: 200 });
      },
    });
    expect(called).toBe(false);
    expect(res.supported).toBe(false);
  });

  it('computes exponential backoff capped at 5 minutes', () => {
    expect(nextBackoffMs(0, 30_000)).toBe(30_000);
    expect(nextBackoffMs(1, 30_000)).toBe(60_000);
    expect(nextBackoffMs(2, 30_000)).toBe(120_000);
    expect(nextBackoffMs(5, 30_000)).toBe(300_000);
  });
});
