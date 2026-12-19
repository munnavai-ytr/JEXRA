import { beforeEach, describe, expect, test } from 'bun:test';
import { createChatClient } from '../lib/ai/client.ts';
import { clearCachedModels } from '../lib/ai/models.ts';

function makeKey(overrides = {}) {
  return {
    id: 'k-test-1',
    providerId: 'openai',
    label: 'OpenAI test',
    baseUrl: 'https://api.openai.com/v1',
    protocol: 'openai',
    last4: '0000',
    remember: true,
    createdAt: Date.now(),
    status: 'untested',
    ...overrides,
  };
}

beforeEach(() => {
  clearCachedModels();
});

describe('createChatClient', () => {
  test('test() succeeds via /models list and caches results', async () => {
    let calls = 0;
    const client = createChatClient(makeKey(), 'sk-TESTKEY00000000');
    const fetchImpl = async () => {
      calls += 1;
      return new Response(
        JSON.stringify({ data: [{ id: 'gpt-4o-mini' }, { id: 'gpt-4.1-mini' }] }),
        { status: 200, headers: { 'content-type': 'application/json' } }
      );
    };
    const res = await client.test(undefined, undefined, { fetchImpl });
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.modelCount).toBe(2);
    }
    const cached = await client.listModels({ fetchImpl });
    expect(cached.length).toBe(2);
    expect(calls).toBe(1);
  });

  test('test() falls back to 1-token chat when provider has no modelsPath', async () => {
    let seenUrl = '';
    const client = createChatClient(
      makeKey({
        id: 'k-pplx',
        providerId: 'perplexity',
        label: 'Perplexity',
        baseUrl: 'https://api.perplexity.ai',
      }),
      'pplx-TESTKEY000000'
    );
    const res = await client.test(undefined, undefined, {
      fetchImpl: async (url) => {
        seenUrl = String(url);
        return new Response(
          JSON.stringify({ choices: [{ message: { content: 'OK' }, finish_reason: 'stop' }] }),
          { status: 200, headers: { 'content-type': 'application/json' } }
        );
      },
    });
    expect(seenUrl).toBe('https://api.perplexity.ai/chat/completions');
    expect(res.ok).toBe(true);
  });

  test('test() returns auth failure without falling back to chat', async () => {
    let calls = 0;
    const client = createChatClient(makeKey({ id: 'k-auth' }), 'sk-TESTKEY00000000');
    const res = await client.test('gpt-4o-mini', undefined, {
      fetchImpl: async () => {
        calls += 1;
        return new Response(JSON.stringify({ error: { message: 'Invalid key' } }), {
          status: 401,
          headers: { 'content-type': 'application/json' },
        });
      },
    });
    expect(calls).toBe(1);
    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.kind).toBe('auth');
      expect(res.status).toBe(401);
    }
  });
});
