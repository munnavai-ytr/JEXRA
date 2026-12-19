import { describe, expect, it } from 'bun:test';
import { createChatClient } from '../lib/ai/client.ts';
import { LlmError } from '../lib/shortkit/llm/openrouter.ts';

const SAVED_KEY = {
  id: 'k-test',
  providerId: 'openrouter',
  label: 'Test OR',
  baseUrl: 'https://openrouter.ai/api/v1',
  protocol: 'openai',
  last4: '0000',
  remember: true,
  createdAt: 1,
  status: 'ok',
};

describe('client instrumentation', () => {
  it('records chat success with usage tokens, attempt, cost, and calls trackLlm', async () => {
    const recorded = [];
    const tracked = [];
    let tick = 1000;
    const client = createChatClient(SAVED_KEY, 'sk-or-v1-TESTKEY0000', {
      now: () => (tick += 50),
      record: (ev) => recorded.push(ev),
      trackLlm: (ev) => tracked.push(ev),
      lookupPrice: () => ({ priceIn: 1, priceOut: 2 }),
    });

    const res = await client.chat({
      model: 'openai/gpt-4o-mini',
      messages: [{ role: 'user', content: 'hello' }],
      fetchImpl: async () =>
        new Response(
          JSON.stringify({
            choices: [{ message: { content: '{"ok":true}' }, finish_reason: 'stop' }],
            usage: { prompt_tokens: 100, completion_tokens: 200 },
          }),
          { status: 200 }
        ),
    });

    expect(res.content).toBe('{"ok":true}');
    expect(res.usage?.promptTokens).toBe(100);
    expect(res.usage?.completionTokens).toBe(200);
    expect(recorded.length).toBe(1);
    expect(recorded[0].op).toBe('chat');
    expect(recorded[0].ok).toBe(true);
    expect(recorded[0].tokensIn).toBe(100);
    expect(recorded[0].tokensOut).toBe(200);
    expect(recorded[0].costUsd).toBeCloseTo(0.0005, 6);
    expect(tracked.length).toBe(1);
    expect(tracked[0].ok).toBe(true);
  });

  it('records chat failure and rethrows the original LlmError unchanged', async () => {
    const recorded = [];
    const tracked = [];
    const client = createChatClient(SAVED_KEY, 'sk-or-v1-TESTKEY0000', {
      record: (ev) => recorded.push(ev),
      trackLlm: (ev) => tracked.push(ev),
      lookupPrice: () => undefined,
    });

    let caught = null;
    try {
      await client.chat({
        model: 'openai/gpt-4o-mini',
        messages: [{ role: 'user', content: 'hello' }],
        fetchImpl: async () => new Response('rate limit', { status: 429 }),
      });
    } catch (err) {
      caught = err;
    }

    expect(caught).toBeInstanceOf(LlmError);
    expect(caught.kind).toBe('rate');
    expect(caught.status).toBe(429);
    expect(recorded[0].ok).toBe(false);
    expect(recorded[0].kind).toBe('rate');
    expect(tracked[0].ok).toBe(false);
    expect(tracked[0].kind).toBe('rate');
  });

  it('records op:test once without double-recording models or calling trackLlm', async () => {
    const recorded = [];
    const tracked = [];
    const client = createChatClient(SAVED_KEY, 'sk-or-v1-TESTKEY0000', {
      record: (ev) => recorded.push(ev),
      trackLlm: (ev) => tracked.push(ev),
      lookupPrice: () => undefined,
    });

    const result = await client.test(undefined, undefined, {
      fetchImpl: async () =>
        new Response(JSON.stringify({ data: [{ id: 'openai/gpt-4o-mini' }] }), { status: 200 }),
    });

    expect(result.ok).toBe(true);
    expect(recorded.length).toBe(1);
    expect(recorded[0].op).toBe('test');
    expect(tracked.length).toBe(0);
  });
});
