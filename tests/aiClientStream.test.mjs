import test from 'node:test';
import assert from 'node:assert/strict';

import { createChatClient } from '../lib/ai/client.ts';
import { getProviderById } from '../lib/ai/providers.ts';
import { LlmError } from '../lib/ai/types.ts';

const FAKE_KEY = 'FAKE_STREAM_KEY_000011112222';

function makeSseResponse(byteChunks, contentType = 'text/event-stream; charset=utf-8') {
  const stream = new ReadableStream({
    start(controller) {
      for (const chunk of byteChunks) {
        controller.enqueue(typeof chunk === 'string' ? new TextEncoder().encode(chunk) : chunk);
      }
      controller.close();
    },
  });
  return new Response(stream, {
    status: 200,
    headers: { 'content-type': contentType },
  });
}

test('SSE stream handles split lines, split UTF-8 bytes, keep-alive comments, and [DONE]', async () => {
  const encoder = new TextEncoder();
  const emojiBytes = encoder.encode('🚀');
  const part1 = encoder.encode(': keep-alive\n\ndata: {"model":"gpt-4o-mini","choices":[{"delta":{"content":"Hel');
  const part2 = encoder.encode('lo "}}]}\n\ndata: {"choices":[{"delta":{"content":"');
  // Split a 4-byte UTF-8 emoji across two chunks
  const part3 = emojiBytes.slice(0, 2);
  const part4 = new Uint8Array([
    ...emojiBytes.slice(2),
    ...encoder.encode('"}}]}\n\ndata: {"usage":{"prompt_tokens":12,"completion_tokens":5},"choices":[{"delta":{},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n'),
  ]);

  let nowMs = 0;
  const progressEvents = [];
  const captured = [];

  const client = createChatClient({
    provider: getProviderById('openai'),
    apiKey: FAKE_KEY,
    now: () => {
      nowMs += 40;
      return nowMs;
    },
    fetchImpl: async (url, init) => {
      captured.push({ url: String(url), init });
      return makeSseResponse([part1, part2, part3, part4]);
    },
  });

  const result = await client.chat({
    model: 'gpt-4o-mini',
    messages: [{ role: 'user', content: 'hi' }],
    maxTokens: 100,
    stream: true,
    onProgress: (p) => progressEvents.push(p),
  });

  assert.equal(result.text, 'Hello 🚀');
  assert.equal(result.finishReason, 'stop');
  assert.equal(result.model, 'gpt-4o-mini');
  assert.deepEqual(result.usage, { promptTokens: 12, completionTokens: 5 });

  // Verify key only in Authorization header and only to provider origin
  assert.equal(captured.length, 1);
  assert.equal(captured[0].url, 'https://api.openai.com/v1/chat/completions');
  assert.equal(captured[0].init.headers.Authorization, `Bearer ${FAKE_KEY}`);
  assert.equal(captured[0].url.includes(FAKE_KEY), false);
  assert.equal(captured[0].init.body.includes(FAKE_KEY), false);
  assert.ok(progressEvents.length >= 1);
});

test('onProgress throttles streaming updates to at most once every 100ms', async () => {
  let fakeTime = 1000;
  const progressTimes = [];

  const chunks = Array.from({ length: 10 }, (_, i) =>
    `data: {"choices":[{"delta":{"content":"${i}"}}]}\n\n`
  );
  chunks.push('data: [DONE]\n\n');

  const client = createChatClient({
    provider: getProviderById('openai'),
    apiKey: FAKE_KEY,
    now: () => fakeTime,
    fetchImpl: async () => {
      const stream = new ReadableStream({
        start(controller) {
          for (const ch of chunks) {
            fakeTime += 30;
            controller.enqueue(new TextEncoder().encode(ch));
          }
          controller.close();
        },
      });
      return new Response(stream, {
        status: 200,
        headers: { 'content-type': 'text/event-stream' },
      });
    },
  });

  const result = await client.chat({
    model: 'gpt-4o-mini',
    messages: [{ role: 'user', content: 'count' }],
    maxTokens: 50,
    stream: true,
    onProgress: () => progressTimes.push(fakeTime),
  });

  assert.equal(result.text, '0123456789');
  for (let i = 1; i < progressTimes.length; i++) {
    assert.ok(
      progressTimes[i] - progressTimes[i - 1] >= 100,
      `expected >= 100ms gap, got ${progressTimes[i] - progressTimes[i - 1]}`
    );
  }
});

test('finish_reason length throws truncated unless allowTruncated is true', async () => {
  const makeClient = () =>
    createChatClient({
      provider: getProviderById('openai'),
      apiKey: FAKE_KEY,
      fetchImpl: async () =>
        makeSseResponse([
          'data: {"choices":[{"delta":{"content":"partial"},"finish_reason":"length"}]}\n\ndata: [DONE]\n\n',
        ]),
    });

  await assert.rejects(
    () =>
      makeClient().chat({
        model: 'gpt-4o-mini',
        messages: [{ role: 'user', content: 'cut' }],
        maxTokens: 10,
        stream: true,
      }),
    (err) => err instanceof LlmError && err.kind === 'truncated'
  );

  const allowed = await makeClient().chat({
    model: 'gpt-4o-mini',
    messages: [{ role: 'user', content: 'cut' }],
    maxTokens: 10,
    stream: true,
    allowTruncated: true,
  });
  assert.equal(allowed.text, 'partial');
  assert.equal(allowed.finishReason, 'length');
});

test('non-stream JSON fallback works when response is not text/event-stream', async () => {
  const client = createChatClient({
    provider: getProviderById('groq'),
    apiKey: FAKE_KEY,
    fetchImpl: async () =>
      new Response(
        JSON.stringify({
          model: 'llama-3.1-8b-instant',
          choices: [{ message: { content: 'fallback ok' }, finish_reason: 'stop' }],
          usage: { prompt_tokens: 4, completion_tokens: 2 },
        }),
        { status: 200, headers: { 'content-type': 'application/json' } }
      ),
  });

  const result = await client.chat({
    model: 'llama-3.1-8b-instant',
    messages: [{ role: 'user', content: 'hi' }],
    maxTokens: 20,
    stream: true,
  });
  assert.equal(result.text, 'fallback ok');
  assert.deepEqual(result.usage, { promptTokens: 4, completionTokens: 2 });
});

test('JSON mode retries once without response_format when provider rejects it with 400', async () => {
  const bodies = [];
  let call = 0;

  const client = createChatClient({
    provider: getProviderById('openrouter'),
    apiKey: FAKE_KEY,
    fetchImpl: async (_url, init) => {
      bodies.push(JSON.parse(String(init.body)));
      call += 1;
      if (call === 1) {
        return new Response(JSON.stringify({ error: { message: 'response_format json_object not supported' } }), {
          status: 400,
          headers: { 'content-type': 'application/json' },
        });
      }
      return new Response(
        JSON.stringify({
          model: 'some/model',
          choices: [{ message: { content: '{"ok":true}' }, finish_reason: 'stop' }],
        }),
        { status: 200, headers: { 'content-type': 'application/json' } }
      );
    },
  });

  const result = await client.chat({
    model: 'some/model',
    messages: [{ role: 'user', content: 'json' }],
    maxTokens: 40,
    json: true,
  });

  assert.equal(call, 2);
  assert.deepEqual(bodies[0].response_format, { type: 'json_object' });
  assert.equal('response_format' in bodies[1], false);
  assert.equal(result.text, '{"ok":true}');
});

test('caller abort maps to abort and request timeout maps to timeout', async () => {
  const abortController = new AbortController();
  const hangingClient = createChatClient({
    provider: getProviderById('openai'),
    apiKey: FAKE_KEY,
    fetchImpl: async (_url, init) =>
      new Promise((_resolve, reject) => {
        init.signal.addEventListener('abort', () => {
          reject(new DOMException('Aborted', 'AbortError'));
        });
      }),
  });

  setTimeout(() => abortController.abort(), 15);
  await assert.rejects(
    () =>
      hangingClient.chat({
        model: 'gpt-4o-mini',
        messages: [{ role: 'user', content: 'wait' }],
        maxTokens: 10,
        signal: abortController.signal,
        timeoutMs: 5000,
      }),
    (err) => err instanceof LlmError && err.kind === 'abort'
  );

  await assert.rejects(
    () =>
      hangingClient.chat({
        model: 'gpt-4o-mini',
        messages: [{ role: 'user', content: 'wait' }],
        maxTokens: 10,
        timeoutMs: 25,
      }),
    (err) => err instanceof LlmError && err.kind === 'timeout'
  );
});
