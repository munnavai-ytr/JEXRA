import { beforeEach, describe, expect, test } from 'bun:test';
import { anthropicChat } from '../lib/ai/adapters/anthropic.ts';
import { openAiCompatChat } from '../lib/ai/adapters/openaiCompat.ts';
import {
  clearSessionQuirks,
  withStreamTimeouts,
} from '../lib/ai/adapters/shared.ts';
import { createChatClient } from '../lib/ai/client.ts';
import { LlmError } from '../lib/shortkit/llm/openrouter.ts';

function sseResponse(events, status = 200) {
  const enc = new TextEncoder();
  const stream = new ReadableStream({
    start(controller) {
      for (const chunk of events) {
        controller.enqueue(enc.encode(chunk));
      }
      controller.close();
    },
  });
  return new Response(stream, {
    status,
    headers: { 'content-type': 'text/event-stream; charset=utf-8' },
  });
}

function jsonResponse(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

beforeEach(() => {
  clearSessionQuirks();
});

const OPENAI_CFG = {
  providerId: 'openai',
  providerName: 'OpenAI',
  baseUrl: 'https://api.openai.com/v1',
  modelsPath: '/models',
  secret: 'sk-TESTKEY00000000',
};

const ANTHROPIC_CFG = {
  providerId: 'anthropic',
  providerName: 'Anthropic (Claude)',
  baseUrl: 'https://api.anthropic.com/v1',
  modelsPath: '/models',
  secret: 'sk-ant-TESTKEY0000',
};

describe('OpenAI-compatible SSE streaming', () => {
  test('streams content, ignores reasoning deltas, captures finish_reason & usage, emits progress', async () => {
    let sentBody;
    const progressEvents = [];
    const res = await openAiCompatChat(OPENAI_CFG, {
      model: 'gpt-5',
      stream: true,
      maxTokens: 12_000,
      messages: [{ role: 'user', content: 'write' }],
      onProgress: (p) => progressEvents.push(p),
      fetchImpl: async (_url, init) => {
        sentBody = JSON.parse(String(init?.body));
        return sseResponse([
          ': keep-alive\n\n',
          'data: {"choices":[{"delta":{"reasoning":"secret thoughts","reasoning_content":"more secret"}}]}\n\n',
          'data: {"choices":[{"delta":{"reasoning_details":[{"text":"hidden"}]}}]}\n\n',
          'data: {"choices":[{"delta":{"content":"{\\"a\\":"},"finish_reason":null}]}\n\n',
          'data: {"choices":[{"delta":{"content":[{"type":"text","text":"1}"}]},"finish_reason":"stop"}]}\n\n',
          'data: {"choices":[],"usage":{"prompt_tokens":120,"completion_tokens":45}}\n\n',
          'data: [DONE]\n\n',
        ]);
      },
    });

    expect(sentBody.stream).toBe(true);
    expect(sentBody.stream_options).toEqual({ include_usage: true });
    expect(sentBody.max_tokens).toBe(12_000);
    expect(res.content).toBe('{"a":1}');
    expect(res.content).not.toContain('secret');
    expect(res.finishReason).toBe('stop');
    expect(res.usage).toEqual({ promptTokens: 120, completionTokens: 45 });
    expect(progressEvents.some((p) => p.phase === 'connecting')).toBe(true);
    expect(progressEvents.some((p) => p.phase === 'streaming' && p.chars === 7)).toBe(true);
  });

  test('retries without stream_options on 400 and remembers quirk for session', async () => {
    const bodies = [];
    const fakeFetch = async (_url, init) => {
      const b = JSON.parse(String(init?.body));
      bodies.push(b);
      if (b.stream_options) {
        return jsonResponse({ error: { message: 'Unknown parameter: stream_options' } }, 400);
      }
      return sseResponse([
        'data: {"choices":[{"delta":{"content":"{\\"ok\\":true}"},"finish_reason":"stop"}]}\n\n',
        'data: [DONE]\n\n',
      ]);
    };

    const r1 = await openAiCompatChat(OPENAI_CFG, {
      model: 'no-stream-opts',
      stream: true,
      messages: [{ role: 'user', content: 'hi' }],
      fetchImpl: fakeFetch,
    });
    expect(r1.content).toBe('{"ok":true}');
    expect(bodies.length).toBe(2);
    expect('stream_options' in bodies[1]).toBe(false);

    bodies.length = 0;
    await openAiCompatChat(OPENAI_CFG, {
      model: 'no-stream-opts',
      stream: true,
      messages: [{ role: 'user', content: 'hi' }],
      fetchImpl: fakeFetch,
    });
    expect(bodies.length).toBe(1);
    expect('stream_options' in bodies[0]).toBe(false);
  });

  test('falls back to non-SSE JSON response automatically when proxy ignores stream', async () => {
    const res = await openAiCompatChat(OPENAI_CFG, {
      model: 'proxy-json',
      stream: true,
      messages: [{ role: 'user', content: 'hi' }],
      fetchImpl: async () =>
        jsonResponse({
          choices: [{ message: { content: '{"proxy":true}' }, finish_reason: 'stop' }],
          usage: { prompt_tokens: 10, completion_tokens: 5 },
        }),
    });
    expect(res.content).toBe('{"proxy":true}');
    expect(res.usage).toEqual({ promptTokens: 10, completionTokens: 5 });
  });

  test('retries with stream: false on 400 "stream not supported" and remembers quirk', async () => {
    const bodies = [];
    const fakeFetch = async (_url, init) => {
      const b = JSON.parse(String(init?.body));
      bodies.push(b);
      if (b.stream) {
        return jsonResponse({ error: { message: 'stream parameter is not supported' } }, 400);
      }
      return jsonResponse({
        choices: [{ message: { content: '{"fallback":1}' }, finish_reason: 'stop' }],
      });
    };

    const res = await openAiCompatChat(OPENAI_CFG, {
      model: 'no-stream-model',
      stream: true,
      messages: [{ role: 'user', content: 'hi' }],
      fetchImpl: fakeFetch,
    });
    expect(res.content).toBe('{"fallback":1}');
    expect(bodies.length).toBe(2);
    expect(bodies[1].stream).toBeUndefined();

    bodies.length = 0;
    await openAiCompatChat(OPENAI_CFG, {
      model: 'no-stream-model',
      stream: true,
      messages: [{ role: 'user', content: 'hi' }],
      fetchImpl: fakeFetch,
    });
    expect(bodies.length).toBe(1);
    expect(bodies[0].stream).toBeUndefined();
  });

  test('maps HTTP 401/429/503 before stream starts immediately', async () => {
    const cases = [
      [401, 'auth'],
      [429, 'rate'],
      [503, 'server'],
    ];
    for (const [status, expectedKind] of cases) {
      let caught;
      try {
        await openAiCompatChat(OPENAI_CFG, {
          model: 'gpt-4o-mini',
          stream: true,
          messages: [{ role: 'user', content: 'hi' }],
          fetchImpl: async () => jsonResponse({ error: { message: 'fail' } }, status),
        });
      } catch (err) {
        caught = err;
      }
      expect(caught).toBeInstanceOf(LlmError);
      expect(caught.kind).toBe(expectedKind);
    }
  });
});

describe('Anthropic SSE streaming', () => {
  test('parses message_start, text_delta, message_delta, ping and ignores thinking_delta', async () => {
    let sentBody;
    let seenHeaders;
    const res = await anthropicChat(ANTHROPIC_CFG, {
      model: 'claude-sonnet-4-5',
      stream: true,
      messages: [{ role: 'user', content: 'hi' }],
      fetchImpl: async (_url, init) => {
        seenHeaders = init?.headers;
        sentBody = JSON.parse(String(init?.body));
        return sseResponse([
          'event: message_start\ndata: {"type":"message_start","message":{"usage":{"input_tokens":80}}}\n\n',
          'event: ping\ndata: {"type":"ping"}\n\n',
          'event: content_block_delta\ndata: {"type":"content_block_delta","delta":{"type":"thinking_delta","thinking":"hidden"}}\n\n',
          'event: content_block_delta\ndata: {"type":"content_block_delta","delta":{"type":"signature_delta","signature":"sig"}}\n\n',
          'event: content_block_delta\ndata: {"type":"content_block_delta","delta":{"type":"text_delta","text":"{\\"ok\\":true}"}}\n\n',
          'event: message_delta\ndata: {"type":"message_delta","delta":{"stop_reason":"end_turn"},"usage":{"output_tokens":33}}\n\n',
          'event: message_stop\ndata: {"type":"message_stop"}\n\n',
        ]);
      },
    });

    expect(sentBody.stream).toBe(true);
    expect(seenHeaders['anthropic-dangerous-direct-browser-access']).toBe('true');
    expect(res.content).toBe('{"ok":true}');
    expect(res.finishReason).toBe('end_turn');
    expect(res.usage).toEqual({ promptTokens: 80, completionTokens: 33 });
  });

  test('maps Anthropic SSE error events to server / rate', async () => {
    const cases = [
      ['overloaded_error', 'server'],
      ['rate_limit_error', 'rate'],
    ];
    for (const [type, expectedKind] of cases) {
      let caught;
      try {
        await anthropicChat(ANTHROPIC_CFG, {
          model: 'claude-sonnet-4-5',
          stream: true,
          messages: [{ role: 'user', content: 'hi' }],
          fetchImpl: async () =>
            sseResponse([
              `event: error\ndata: {"type":"error","error":{"type":"${type}","message":"busy"}}\n\n`,
            ]),
        });
      } catch (err) {
        caught = err;
      }
      expect(caught).toBeInstanceOf(LlmError);
      expect(caught.kind).toBe(expectedKind);
    }
  });
});

describe('withStreamTimeouts (deterministic fake timers)', () => {
  function installFakeTimers() {
    let now = 0;
    let nextId = 1;
    const tasks = new Map();
    const origSet = globalThis.setTimeout;
    const origClear = globalThis.clearTimeout;

    globalThis.setTimeout = (fn, ms = 0) => {
      const id = nextId++;
      tasks.set(id, { id, fn, at: now + ms });
      return id;
    };
    globalThis.clearTimeout = (id) => {
      tasks.delete(id);
    };

    return {
      advance(ms) {
        const target = now + ms;
        for (;;) {
          let earliest = null;
          for (const t of tasks.values()) {
            if (t.at <= target && (!earliest || t.at < earliest.at)) {
              earliest = t;
            }
          }
          if (!earliest) break;
          tasks.delete(earliest.id);
          now = earliest.at;
          earliest.fn();
        }
        now = target;
      },
      pendingCount: () => tasks.size,
      restore() {
        globalThis.setTimeout = origSet;
        globalThis.clearTimeout = origClear;
      },
    };
  }

  test('stays alive 100s before first byte, fires idle at 61s after byte, total cap at 360s, chunks keep alive, abort wins, cleans up', () => {
    const fake = installFakeTimers();
    try {
      // 1. Silent 100s before first byte -> still alive (150s limit)
      const t1 = withStreamTimeouts({ totalTimeoutMs: 360_000 });
      fake.advance(100_000);
      expect(t1.signal.aborted).toBe(false);
      // Activity arrives at 100s -> now idle window is 60s
      t1.markActivity();
      fake.advance(59_000);
      expect(t1.signal.aborted).toBe(false);
      fake.advance(2_000);
      expect(t1.signal.aborted).toBe(true);
      expect(t1.getTimeoutReason()?.kind).toBe('idle');
      expect(t1.hasReceivedBytes()).toBe(true);
      expect(t1.formatTimeoutMessage('Gemini')).toBe('Gemini stopped responding for 60 s');
      t1.cleanup();
      expect(fake.pendingCount()).toBe(0);

      // 2. Chunks every 30s for 5 min (300s) stay alive; total cap fires at 360s
      const t2 = withStreamTimeouts({ totalTimeoutMs: 360_000 });
      for (let i = 0; i < 10; i++) {
        fake.advance(30_000);
        expect(t2.signal.aborted).toBe(false);
        t2.markActivity();
      }
      // Now at 300s; send one more at 330s so idle doesn't fire before total
      fake.advance(30_000);
      t2.markActivity();
      fake.advance(30_000);
      expect(t2.signal.aborted).toBe(true);
      expect(t2.getTimeoutReason()?.kind).toBe('total');
      expect(t2.formatTimeoutMessage('Claude')).toBe('Claude took longer than 6 min');
      t2.cleanup();
      expect(fake.pendingCount()).toBe(0);

      // 3. User abort always wins over timeout
      const userCtrl = new AbortController();
      const t3 = withStreamTimeouts({ totalTimeoutMs: 360_000, callerSignal: userCtrl.signal });
      userCtrl.abort();
      expect(t3.signal.aborted).toBe(true);
      expect(t3.getTimeoutReason()).toBeNull();
      t3.cleanup();
      expect(fake.pendingCount()).toBe(0);
    } finally {
      fake.restore();
    }
  });
});

describe('usage ledger with streaming', () => {
  test('records exactly one ledger event per streamed chat() with streamed usage tokens', async () => {
    const recorded = [];
    const tracked = [];
    const client = createChatClient(
      {
        id: 'k-stream',
        providerId: 'openai',
        label: 'OpenAI',
        baseUrl: 'https://api.openai.com/v1',
        protocol: 'openai',
        last4: '0000',
        remember: true,
        createdAt: 1,
        status: 'ok',
      },
      'sk-TESTKEY00000000',
      {
        record: (ev) => recorded.push(ev),
        trackLlm: (ev) => tracked.push(ev),
        lookupPrice: () => undefined,
      }
    );

    const res = await client.chat({
      model: 'gpt-5',
      stream: true,
      messages: [{ role: 'user', content: 'hi' }],
      fetchImpl: async () =>
        sseResponse([
          'data: {"choices":[{"delta":{"content":"{\\"ok\\":true}"},"finish_reason":"stop"}]}\n\n',
          'data: {"choices":[],"usage":{"prompt_tokens":321,"completion_tokens":123}}\n\n',
          'data: [DONE]\n\n',
        ]),
    });

    expect(res.usage).toEqual({ promptTokens: 321, completionTokens: 123 });
    expect(recorded.length).toBe(1);
    expect(recorded[0].tokensIn).toBe(321);
    expect(recorded[0].tokensOut).toBe(123);
    expect(tracked.length).toBe(1);
    expect(tracked[0].tokensIn).toBe(321);
    expect(tracked[0].tokensOut).toBe(123);
  });
});
