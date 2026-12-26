import test from 'node:test';
import assert from 'node:assert/strict';

import { createChatClient } from '../lib/ai/client.ts';
import {
  clearUnsupportedParams,
  effectiveMaxTokens,
  isThinkingModel,
} from '../lib/ai/modelTraits.ts';
import { getProviderById } from '../lib/ai/providers.ts';
import { LlmError } from '../lib/ai/types.ts';

const FAKE_KEY = 'FAKE_FALLBACK_KEY_123456';

function makeSseResponse(chunks) {
  const stream = new ReadableStream({
    start(controller) {
      for (const ch of chunks) {
        controller.enqueue(new TextEncoder().encode(ch));
      }
      controller.close();
    },
  });
  return new Response(stream, {
    status: 200,
    headers: { 'content-type': 'text/event-stream' },
  });
}

test('isThinkingModel and effectiveMaxTokens give headroom only to thinking models', () => {
  assert.equal(isThinkingModel('gemini-4-helium'), true);
  assert.equal(isThinkingModel('gemini-2.5-pro'), true);
  assert.equal(isThinkingModel('o3-mini'), true);
  assert.equal(isThinkingModel('gpt-5'), true);
  assert.equal(isThinkingModel('deepseek-reasoner'), true);
  assert.equal(isThinkingModel('deepseek/deepseek-r1'), true);
  assert.equal(isThinkingModel('qwq-32b'), true);
  assert.equal(isThinkingModel('vendor/model:thinking'), true);

  assert.equal(isThinkingModel('gemini-2.0-flash'), false);
  assert.equal(isThinkingModel('gpt-4o-mini'), false);
  assert.equal(isThinkingModel('deepseek-chat'), false);
  assert.equal(isThinkingModel('llama-3.1-8b-instant'), false);

  assert.equal(effectiveMaxTokens('gemini-4-helium', 4500), 4500 + 8192);
  assert.equal(effectiveMaxTokens('gemini-4-helium', 30_000), 32_000);
  assert.equal(effectiveMaxTokens('gpt-4o-mini', 4500), 4500);
});

test('silent fallbacks drop reasoning_effort, drop response_format, swap max_tokens, and remember per model', async () => {
  clearUnsupportedParams();
  const bodies = [];
  let call = 0;

  const client = createChatClient({
    provider: getProviderById('openai'),
    apiKey: FAKE_KEY,
    disableCallLog: true,
    fetchImpl: async (_url, init) => {
      bodies.push(JSON.parse(String(init.body)));
      call += 1;
      if (call === 1) {
        return new Response(JSON.stringify({ error: { message: 'Unsupported parameter: reasoning_effort' } }), {
          status: 400,
          headers: { 'content-type': 'application/json' },
        });
      }
      if (call === 2) {
        return new Response(JSON.stringify({ error: { message: 'response_format is not supported' } }), {
          status: 400,
          headers: { 'content-type': 'application/json' },
        });
      }
      if (call === 3) {
        return new Response(
          JSON.stringify({ error: { message: "Use 'max_completion_tokens' instead of 'max_tokens'" } }),
          { status: 400, headers: { 'content-type': 'application/json' } }
        );
      }
      return new Response(
        JSON.stringify({
          model: 'o3-mini',
          choices: [{ message: { content: '{"ok":true}' }, finish_reason: 'stop' }],
        }),
        { status: 200, headers: { 'content-type': 'application/json' } }
      );
    },
  });

  const first = await client.chat({
    model: 'o3-mini',
    messages: [{ role: 'user', content: 'hi' }],
    maxTokens: 1000,
    json: true,
  });
  assert.equal(first.text, '{"ok":true}');
  assert.equal(call, 4);
  assert.equal(bodies[0].reasoning_effort, 'low');
  assert.deepEqual(bodies[0].response_format, { type: 'json_object' });
  assert.equal(bodies[0].max_tokens, 1000 + 8192);
  assert.equal('reasoning_effort' in bodies[1], false);
  assert.equal('response_format' in bodies[2], false);
  assert.equal('max_tokens' in bodies[3], false);
  assert.equal(bodies[3].max_completion_tokens, 1000 + 8192);

  // Second call remembers all 3 unsupported params and succeeds in 1 fetch.
  const second = await client.chat({
    model: 'o3-mini',
    messages: [{ role: 'user', content: 'hi again' }],
    maxTokens: 1000,
    json: true,
  });
  assert.equal(second.text, '{"ok":true}');
  assert.equal(call, 5);
  assert.equal('reasoning_effort' in bodies[4], false);
  assert.equal('response_format' in bodies[4], false);
  assert.equal('max_tokens' in bodies[4], false);
  assert.equal(bodies[4].max_completion_tokens, 1000 + 8192);

  clearUnsupportedParams();
});

test('success-path classifies HTTP 200 {error}, SSE {error}, empty reply, and safety block', async () => {
  // HTTP 200 with inline error
  const inlineClient = createChatClient({
    provider: getProviderById('openrouter'),
    apiKey: FAKE_KEY,
    disableCallLog: true,
    fetchImpl: async () =>
      new Response(JSON.stringify({ error: { code: 503, message: 'Provider overloaded' } }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      }),
  });
  await assert.rejects(
    () => inlineClient.chat({ model: 'x/y', messages: [{ role: 'user', content: 'hi' }], maxTokens: 10 }),
    (err) => err instanceof LlmError && err.kind === 'overloaded'
  );

  // SSE stream with inline error chunk
  const sseErrClient = createChatClient({
    provider: getProviderById('openai'),
    apiKey: FAKE_KEY,
    disableCallLog: true,
    fetchImpl: async () =>
      makeSseResponse(['data: {"error":{"code":429,"message":"Rate limit. retry in 3s"}}\n\n']),
  });
  await assert.rejects(
    () => sseErrClient.chat({ model: 'gpt-4o-mini', messages: [{ role: 'user', content: 'hi' }], maxTokens: 10, stream: true }),
    (err) => err instanceof LlmError && err.kind === 'rate' && err.retryAfterMs === 3000
  );

  // Empty HTTP 200 completion with stop -> empty
  const emptyClient = createChatClient({
    provider: getProviderById('openai'),
    apiKey: FAKE_KEY,
    disableCallLog: true,
    fetchImpl: async () =>
      new Response(JSON.stringify({ choices: [{ message: { content: '   ' }, finish_reason: 'stop' }] }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      }),
  });
  await assert.rejects(
    () => emptyClient.chat({ model: 'gpt-4o-mini', messages: [{ role: 'user', content: 'hi' }], maxTokens: 10 }),
    (err) => err instanceof LlmError && err.kind === 'empty'
  );

  // Safety block finish_reason -> blocked
  const blockedClient = createChatClient({
    provider: getProviderById('gemini'),
    apiKey: FAKE_KEY,
    disableCallLog: true,
    fetchImpl: async () =>
      new Response(JSON.stringify({ choices: [{ message: { content: '' }, finish_reason: 'content_filter' }] }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      }),
  });
  await assert.rejects(
    () => blockedClient.chat({ model: 'gemini-2.0-flash', messages: [{ role: 'user', content: 'hi' }], maxTokens: 10 }),
    (err) => err instanceof LlmError && err.kind === 'blocked'
  );
});

test('split timeouts distinguish ttfb vs idle timeout phases', async () => {
  // TTFB timeout when fetch never resolves headers
  const ttfbClient = createChatClient({
    provider: getProviderById('openai'),
    apiKey: FAKE_KEY,
    disableCallLog: true,
    fetchImpl: async (_url, init) =>
      new Promise((_resolve, reject) => {
        init.signal.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')));
      }),
  });
  await assert.rejects(
    () =>
      ttfbClient.chat({
        model: 'gpt-4o-mini',
        messages: [{ role: 'user', content: 'hi' }],
        maxTokens: 10,
        ttfbTimeoutMs: 25,
        totalTimeoutMs: 5000,
      }),
    (err) => err instanceof LlmError && err.kind === 'timeout' && err.timeoutPhase === 'ttfb'
  );

  // Idle timeout when headers arrive immediately but stream goes silent
  const idleClient = createChatClient({
    provider: getProviderById('openai'),
    apiKey: FAKE_KEY,
    disableCallLog: true,
    fetchImpl: async (_url, init) => {
      const stream = new ReadableStream({
        start(controller) {
          controller.enqueue(new TextEncoder().encode('data: {"choices":[{"delta":{"content":"Hi"}}]}\n\n'));
          init.signal.addEventListener('abort', () => {
            try {
              controller.error(new DOMException('Aborted', 'AbortError'));
            } catch {
              // ignore
            }
          });
        },
      });
      return new Response(stream, {
        status: 200,
        headers: { 'content-type': 'text/event-stream' },
      });
    },
  });
  await assert.rejects(
    () =>
      idleClient.chat({
        model: 'gpt-4o-mini',
        messages: [{ role: 'user', content: 'hi' }],
        maxTokens: 10,
        stream: true,
        ttfbTimeoutMs: 5000,
        idleTimeoutMs: 30,
        totalTimeoutMs: 5000,
      }),
    (err) => err instanceof LlmError && err.kind === 'timeout' && err.timeoutPhase === 'idle'
  );
});
