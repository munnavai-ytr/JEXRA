import test from 'node:test';
import assert from 'node:assert/strict';

import {
  FORBIDDEN_SECRET_MESSAGE,
  sanitizeCustomConfig,
  validateCustomConfig,
} from '../lib/ai/adapters.ts';
import { createChatClient, normalizeModelsResponse } from '../lib/ai/client.ts';
import { clearUnsupportedParams } from '../lib/ai/modelTraits.ts';
import {
  CUSTOM_PROVIDER_ID,
  getProviderById,
  validateCustomBaseUrl,
} from '../lib/ai/providers.ts';
import { testProviderConnection } from '../lib/ai/testKey.ts';
import { LlmError } from '../lib/ai/types.ts';
import { AI_STORE_STORAGE_KEY, createAiStore } from '../lib/ai/useAiStore.ts';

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

function makeMockStorage() {
  const map = new Map();
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(k, String(v)),
    removeItem: (k) => map.delete(k),
  };
}

function makeMockVault() {
  const secrets = new Map();
  return {
    saveKey: async (meta, plaintext) => {
      secrets.set(meta.id, plaintext);
    },
    readKey: async (id) => secrets.get(id) ?? null,
    deleteKey: async (id) => {
      secrets.delete(id);
    },
  };
}

test('built-in providers and legacy custom keys keep OpenAI + Bearer behavior unchanged', async () => {
  const captured = [];

  // Built-in gemini uses its OpenAI-compat endpoint and Bearer auth, never native Gemini adapter
  const geminiBuiltin = createChatClient({
    provider: getProviderById('gemini'),
    apiKey: 'FAKE_GEMINI_BUILTIN_1234',
    disableCallLog: true,
    fetchImpl: async (url, init) => {
      captured.push({ url: String(url), headers: init.headers, body: JSON.parse(String(init.body)) });
      return new Response(
        JSON.stringify({
          model: 'gemini-2.0-flash',
          choices: [{ message: { content: 'ok' }, finish_reason: 'stop' }],
        }),
        { status: 200, headers: { 'content-type': 'application/json' } }
      );
    },
  });

  await geminiBuiltin.chat({
    model: 'gemini-2.0-flash',
    messages: [
      { role: 'system', content: 'Be terse' },
      { role: 'user', content: 'Hi' },
    ],
    maxTokens: 100,
    json: true,
  });

  assert.equal(captured[0].url, 'https://generativelanguage.googleapis.com/v1beta/openai/chat/completions');
  assert.equal(captured[0].headers.Authorization, 'Bearer FAKE_GEMINI_BUILTIN_1234');
  assert.deepEqual(captured[0].body.response_format, { type: 'json_object' });
  assert.equal(Array.isArray(captured[0].body.messages), true);

  // Legacy custom key (no custom metadata) defaults to OpenAI + Bearer
  const legacyCustom = createChatClient({
    provider: { id: CUSTOM_PROVIDER_ID, baseUrl: 'https://proxy.example.com/v1' },
    apiKey: 'FAKE_LEGACY_KEY_5678',
    disableCallLog: true,
    fetchImpl: async (url, init) => {
      captured.push({ url: String(url), headers: init.headers, body: JSON.parse(String(init.body)) });
      return new Response(
        JSON.stringify({
          model: 'custom-model',
          choices: [{ message: { content: 'legacy ok' }, finish_reason: 'stop' }],
        }),
        { status: 200, headers: { 'content-type': 'application/json' } }
      );
    },
  });

  const legacyRes = await legacyCustom.chat({
    model: 'custom-model',
    messages: [{ role: 'user', content: 'Ping' }],
    maxTokens: 50,
  });
  assert.equal(legacyRes.text, 'legacy ok');
  assert.equal(captured[1].url, 'https://proxy.example.com/v1/chat/completions');
  assert.equal(captured[1].headers.Authorization, 'Bearer FAKE_LEGACY_KEY_5678');
});

test('Azure / custom OpenAI provider supports api-key auth, queryParams, extraHeaders, and custom chatPath', async () => {
  const seen = [];
  const client = createChatClient({
    provider: {
      id: CUSTOM_PROVIDER_ID,
      baseUrl: 'https://myresource.openai.azure.com/openai',
      custom: {
        apiFormat: 'openai',
        authType: 'api-key',
        queryParams: [{ name: 'api-version', value: '2024-10-21' }],
        extraHeaders: [{ name: 'X-Tenant', value: 'acme' }],
        chatPath: '/deployments/gpt-4o/chat/completions',
        modelsPath: '/models',
      },
    },
    apiKey: 'FAKE_AZURE_KEY_9999',
    disableCallLog: true,
    fetchImpl: async (url, init) => {
      seen.push({ url: String(url), headers: init.headers, body: init.body ? JSON.parse(String(init.body)) : null });
      return new Response(
        JSON.stringify({
          model: 'gpt-4o',
          choices: [{ message: { content: 'azure ok' }, finish_reason: 'stop' }],
        }),
        { status: 200, headers: { 'content-type': 'application/json' } }
      );
    },
  });

  const res = await client.chat({
    model: 'gpt-4o',
    messages: [{ role: 'user', content: 'Hello' }],
    maxTokens: 100,
  });
  assert.equal(res.text, 'azure ok');
  assert.equal(
    seen[0].url,
    'https://myresource.openai.azure.com/openai/deployments/gpt-4o/chat/completions?api-version=2024-10-21'
  );
  assert.equal(seen[0].headers['api-key'], 'FAKE_AZURE_KEY_9999');
  assert.equal(seen[0].headers['X-Tenant'], 'acme');
  assert.equal('Authorization' in seen[0].headers, false);
});

test('Anthropic format handles JSON, SSE streaming, thinking blocks, max_tokens, and refusal', async () => {
  const captured = [];
  const baseProvider = {
    id: CUSTOM_PROVIDER_ID,
    baseUrl: 'https://api.anthropic.com/v1',
    custom: {
      apiFormat: 'anthropic',
    },
  };

  // Non-streaming Anthropic JSON with system prompt, skipping thinking blocks, never sending response_format
  const jsonClient = createChatClient({
    provider: baseProvider,
    apiKey: 'FAKE_ANT_KEY_1111',
    disableCallLog: true,
    fetchImpl: async (url, init) => {
      captured.push({ url: String(url), headers: init.headers, body: JSON.parse(String(init.body)) });
      return new Response(
        JSON.stringify({
          id: 'msg_1',
          model: 'claude-sonnet-4-20250514',
          stop_reason: 'end_turn',
          content: [
            { type: 'thinking', thinking: 'internal' },
            { type: 'text', text: 'Hello ' },
            { type: 'text', text: 'world' },
          ],
          usage: { input_tokens: 15, output_tokens: 7 },
        }),
        { status: 200, headers: { 'content-type': 'application/json' } }
      );
    },
  });

  const out = await jsonClient.chat({
    model: 'claude-sonnet-4-20250514',
    messages: [
      { role: 'system', content: 'Rule 1' },
      { role: 'user', content: 'Say hi' },
    ],
    maxTokens: 200,
    temperature: 0.3,
    json: true,
  });

  assert.equal(out.text, 'Hello world');
  assert.equal(out.finishReason, 'end_turn');
  assert.deepEqual(out.usage, { promptTokens: 15, completionTokens: 7 });
  assert.equal(captured[0].url, 'https://api.anthropic.com/v1/messages');
  assert.equal(captured[0].headers['x-api-key'], 'FAKE_ANT_KEY_1111');
  assert.equal(captured[0].headers['anthropic-version'], '2023-06-01');
  assert.equal(captured[0].headers['anthropic-dangerous-direct-browser-access'], 'true');
  assert.equal(captured[0].body.system, 'Rule 1');
  assert.deepEqual(captured[0].body.messages, [{ role: 'user', content: 'Say hi' }]);
  assert.equal('response_format' in captured[0].body, false);
  assert.equal('reasoning_effort' in captured[0].body, false);

  // Anthropic SSE streaming
  const sseClient = createChatClient({
    provider: baseProvider,
    apiKey: 'FAKE_ANT_KEY_1111',
    disableCallLog: true,
    fetchImpl: async () =>
      makeSseResponse([
        'event: message_start\ndata: {"type":"message_start","message":{"model":"claude-sonnet-4-20250514","usage":{"input_tokens":20}}}\n\n',
        'event: content_block_start\ndata: {"type":"content_block_start","index":0,"content_block":{"type":"thinking","thinking":""}}\n\n',
        'event: content_block_delta\ndata: {"type":"content_block_delta","index":0,"delta":{"type":"thinking_delta","thinking":"secret"}}\n\n',
        'event: content_block_delta\ndata: {"type":"content_block_delta","index":1,"delta":{"type":"text_delta","text":"Streamed "}}\n\n',
        'event: content_block_delta\ndata: {"type":"content_block_delta","index":1,"delta":{"type":"text_delta","text":"Anthropic"}}\n\n',
        'event: message_delta\ndata: {"type":"message_delta","delta":{"stop_reason":"end_turn"},"usage":{"output_tokens":9}}\n\n',
        'event: message_stop\ndata: {"type":"message_stop"}\n\n',
      ]),
  });

  const sseOut = await sseClient.chat({
    model: 'claude-sonnet-4-20250514',
    messages: [{ role: 'user', content: 'Hi' }],
    maxTokens: 120,
    stream: true,
  });
  assert.equal(sseOut.text, 'Streamed Anthropic');
  assert.equal(sseOut.finishReason, 'end_turn');
  assert.deepEqual(sseOut.usage, { promptTokens: 20, completionTokens: 9 });

  // max_tokens -> truncated
  const truncClient = createChatClient({
    provider: baseProvider,
    apiKey: 'FAKE_ANT_KEY_1111',
    disableCallLog: true,
    fetchImpl: async () =>
      new Response(
        JSON.stringify({
          stop_reason: 'max_tokens',
          content: [{ type: 'text', text: 'partial' }],
        }),
        { status: 200, headers: { 'content-type': 'application/json' } }
      ),
  });
  await assert.rejects(
    () => truncClient.chat({ model: 'claude-sonnet-4-20250514', messages: [{ role: 'user', content: 'hi' }], maxTokens: 10 }),
    (err) => err instanceof LlmError && err.kind === 'truncated'
  );

  // refusal -> blocked
  const refusalClient = createChatClient({
    provider: baseProvider,
    apiKey: 'FAKE_ANT_KEY_1111',
    disableCallLog: true,
    fetchImpl: async () =>
      new Response(
        JSON.stringify({
          stop_reason: 'refusal',
          content: [{ type: 'text', text: '' }],
        }),
        { status: 200, headers: { 'content-type': 'application/json' } }
      ),
  });
  await assert.rejects(
    () => refusalClient.chat({ model: 'claude-sonnet-4-20250514', messages: [{ role: 'user', content: 'hi' }], maxTokens: 10 }),
    (err) => err instanceof LlmError && err.kind === 'blocked'
  );
});

test('Gemini native format handles JSON, SSE, roles, thought filtering, SAFETY/MAX_TOKENS, and models list', async () => {
  const captured = [];
  const geminiProvider = {
    id: CUSTOM_PROVIDER_ID,
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta',
    custom: {
      apiFormat: 'gemini',
    },
  };

  // Non-stream Gemini native JSON + custom x-goog-api-key auth
  const jsonClient = createChatClient({
    provider: geminiProvider,
    apiKey: 'FAKE_GEM_NATIVE_2222',
    disableCallLog: true,
    fetchImpl: async (url, init) => {
      captured.push({ url: String(url), headers: init.headers, body: JSON.parse(String(init.body)) });
      return new Response(
        JSON.stringify({
          modelVersion: 'gemini-2.5-flash',
          candidates: [
            {
              finishReason: 'STOP',
              content: {
                role: 'model',
                parts: [
                  { text: 'hidden thought', thought: true },
                  { text: 'Gemini reply' },
                ],
              },
            },
          ],
          usageMetadata: { promptTokenCount: 11, candidatesTokenCount: 6 },
        }),
        { status: 200, headers: { 'content-type': 'application/json' } }
      );
    },
  });

  const res = await jsonClient.chat({
    model: 'models/gemini-2.5-flash',
    messages: [
      { role: 'system', content: 'System instruction' },
      { role: 'user', content: 'First' },
      { role: 'assistant', content: 'Prior reply' },
      { role: 'user', content: 'Second' },
    ],
    maxTokens: 300,
    temperature: 0.2,
    json: true,
  });

  assert.equal(res.text, 'Gemini reply');
  assert.equal(res.finishReason, 'STOP');
  assert.deepEqual(res.usage, { promptTokens: 11, completionTokens: 6 });
  assert.equal(
    captured[0].url,
    'https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent'
  );
  assert.equal(captured[0].headers['x-goog-api-key'], 'FAKE_GEM_NATIVE_2222');
  assert.deepEqual(captured[0].body.systemInstruction, { parts: [{ text: 'System instruction' }] });
  assert.equal(captured[0].body.contents[1].role, 'model');
  assert.equal(captured[0].body.generationConfig.maxOutputTokens, 300 + 8192);
  assert.equal('response_format' in captured[0].body, false);
  assert.equal('reasoning_effort' in captured[0].body, false);

  // SSE streaming Gemini native (?alt=sse)
  let streamUrl = '';
  const sseClient = createChatClient({
    provider: geminiProvider,
    apiKey: 'FAKE_GEM_NATIVE_2222',
    disableCallLog: true,
    fetchImpl: async (url) => {
      streamUrl = String(url);
      return makeSseResponse([
        'data: {"candidates":[{"content":{"parts":[{"text":"Part 1 "}]}}]}\n\n',
        'data: {"candidates":[{"finishReason":"STOP","content":{"parts":[{"text":"Part 2"}]}}],"usageMetadata":{"promptTokenCount":8,"candidatesTokenCount":4}}\n\n',
      ]);
    },
  });

  const sseRes = await sseClient.chat({
    model: 'gemini-2.5-flash',
    messages: [{ role: 'user', content: 'Stream' }],
    maxTokens: 100,
    stream: true,
  });
  assert.equal(
    streamUrl,
    'https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:streamGenerateContent?alt=sse'
  );
  assert.equal(sseRes.text, 'Part 1 Part 2');
  assert.deepEqual(sseRes.usage, { promptTokens: 8, completionTokens: 4 });

  // promptFeedback.blockReason -> blocked
  const blockedClient = createChatClient({
    provider: geminiProvider,
    apiKey: 'FAKE_GEM_NATIVE_2222',
    disableCallLog: true,
    fetchImpl: async () =>
      new Response(JSON.stringify({ promptFeedback: { blockReason: 'SAFETY' } }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      }),
  });
  await assert.rejects(
    () => blockedClient.chat({ model: 'gemini-2.5-flash', messages: [{ role: 'user', content: 'x' }], maxTokens: 10 }),
    (err) => err instanceof LlmError && err.kind === 'blocked'
  );

  // MAX_TOKENS -> truncated
  const truncClient = createChatClient({
    provider: geminiProvider,
    apiKey: 'FAKE_GEM_NATIVE_2222',
    disableCallLog: true,
    fetchImpl: async () =>
      new Response(
        JSON.stringify({
          candidates: [{ finishReason: 'MAX_TOKENS', content: { parts: [{ text: 'cut' }] } }],
        }),
        { status: 200, headers: { 'content-type': 'application/json' } }
      ),
  });
  await assert.rejects(
    () => truncClient.chat({ model: 'gemini-2.5-flash', messages: [{ role: 'user', content: 'x' }], maxTokens: 10 }),
    (err) => err instanceof LlmError && err.kind === 'truncated'
  );

  // normalizeModelsResponse skips non-generateContent Gemini models and keeps Anthropic display_name
  const normalized = normalizeModelsResponse({
    models: [
      { name: 'models/embedding-001', supportedGenerationMethods: ['embedContent'] },
      { name: 'models/gemini-2.5-flash', displayName: 'Gemini 2.5 Flash', supportedGenerationMethods: ['generateContent', 'countTokens'] },
      { id: 'claude-sonnet-4-20250514', display_name: 'Claude Sonnet 4' },
    ],
  });
  assert.deepEqual(
    normalized.map((m) => ({ id: m.id, name: m.name })),
    [
      { id: 'gemini-2.5-flash', name: 'Gemini 2.5 Flash' },
      { id: 'claude-sonnet-4-20250514', name: 'Claude Sonnet 4' },
    ]
  );
});

test('custom header (with/without prefix) and query auth work without leaking secrets in errors', async () => {
  const seen = [];
  const customHeaderClient = createChatClient({
    provider: {
      id: CUSTOM_PROVIDER_ID,
      baseUrl: 'https://custom-hdr.example.com/v1',
      custom: {
        apiFormat: 'openai',
        authType: 'header',
        authHeaderName: 'X-Auth-Token',
        authPrefix: 'Token',
      },
    },
    apiKey: 'FAKE_HDR_SECRET_3333',
    disableCallLog: true,
    fetchImpl: async (url, init) => {
      seen.push({ url: String(url), headers: init.headers });
      return new Response(JSON.stringify({ choices: [{ message: { content: 'ok' }, finish_reason: 'stop' }] }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    },
  });
  await customHeaderClient.chat({ model: 'm1', messages: [{ role: 'user', content: 'hi' }], maxTokens: 10 });
  assert.equal(seen[0].headers['X-Auth-Token'], 'Token FAKE_HDR_SECRET_3333');

  // Query auth parameter puts secret in query and scrubs it if error text echoes URL
  let seenQueryUrl = '';
  const queryClient = createChatClient({
    provider: {
      id: CUSTOM_PROVIDER_ID,
      baseUrl: 'https://query.example.com/v1',
      custom: {
        apiFormat: 'gemini',
        authType: 'query',
        authQueryParam: 'key',
      },
    },
    apiKey: 'FAKE_QUERY_SECRET_4444',
    disableCallLog: true,
    fetchImpl: async (url) => {
      seenQueryUrl = String(url);
      return new Response(
        JSON.stringify({ error: { message: 'Bad request to https://query.example.com/v1?key=FAKE_QUERY_SECRET_4444' } }),
        { status: 400, headers: { 'content-type': 'application/json' } }
      );
    },
  });
  await assert.rejects(
    () => queryClient.chat({ model: 'gemini-2.5-flash', messages: [{ role: 'user', content: 'hi' }], maxTokens: 10 }),
    (err) => {
      assert.ok(err instanceof LlmError);
      assert.equal((err.providerMessage || '').includes('FAKE_QUERY_SECRET_4444'), false);
      assert.equal(err.message.includes('FAKE_QUERY_SECRET_4444'), false);
      return true;
    }
  );
  assert.equal(seenQueryUrl.includes('key=FAKE_QUERY_SECRET_4444'), true);
});

test('temperature rejection retries without temperature and caches unsupported temperature per model', async () => {
  clearUnsupportedParams();
  const bodies = [];
  const client = createChatClient({
    provider: {
      id: CUSTOM_PROVIDER_ID,
      baseUrl: 'https://reason.example.com/v1',
      custom: { apiFormat: 'openai' },
    },
    apiKey: 'FAKE_TEMP_KEY_5555',
    disableCallLog: true,
    fetchImpl: async (_url, init) => {
      const b = JSON.parse(String(init.body));
      bodies.push(b);
      if (b.temperature !== undefined) {
        return new Response(
          JSON.stringify({ error: { message: 'temperature is unsupported for this thinking model' } }),
          { status: 400, headers: { 'content-type': 'application/json' } }
        );
      }
      return new Response(
        JSON.stringify({ choices: [{ message: { content: 'no-temp ok' }, finish_reason: 'stop' }] }),
        { status: 200, headers: { 'content-type': 'application/json' } }
      );
    },
  });

  const first = await client.chat({
    model: 'reasoning-model',
    messages: [{ role: 'user', content: 'hi' }],
    maxTokens: 100,
    temperature: 0.7,
  });
  assert.equal(first.text, 'no-temp ok');
  assert.equal(bodies.length, 2);
  assert.equal(bodies[0].temperature, 0.7);
  assert.equal('temperature' in bodies[1], false);

  // Next call remembers temperature is unsupported on this model
  const second = await client.chat({
    model: 'reasoning-model',
    messages: [{ role: 'user', content: 'hi 2' }],
    maxTokens: 100,
    temperature: 0.5,
  });
  assert.equal(second.text, 'no-temp ok');
  assert.equal(bodies.length, 3);
  assert.equal('temperature' in bodies[2], false);
  clearUnsupportedParams();
});

test('security guard rejects and strips secret headers or secret-looking values from extraHeaders/queryParams', () => {
  const forbiddenNames = ['Authorization', 'x-api-key', 'api-key', 'x-goog-api-key', 'Cookie'];
  for (const name of forbiddenNames) {
    const hdrCheck = validateCustomConfig({
      apiFormat: 'openai',
      extraHeaders: [{ name, value: 'anything' }],
    });
    assert.equal(hdrCheck.ok, false);
    if (!hdrCheck.ok) {
      assert.equal(hdrCheck.error, FORBIDDEN_SECRET_MESSAGE);
      assert.equal(hdrCheck.section, 'advanced');
    }

    const qpCheck = validateCustomConfig({
      apiFormat: 'openai',
      queryParams: [{ name, value: 'anything' }],
    });
    assert.equal(qpCheck.ok, false);
    if (!qpCheck.ok) {
      assert.equal(qpCheck.error, FORBIDDEN_SECRET_MESSAGE);
    }
  }

  const secretValueCheck = validateCustomConfig(
    {
      apiFormat: 'openai',
      extraHeaders: [{ name: 'X-Custom', value: 'sk-ant-1234567890abcdef' }],
    },
    'my-actual-key-value'
  );
  assert.equal(secretValueCheck.ok, false);
  if (!secretValueCheck.ok) {
    assert.equal(secretValueCheck.error, FORBIDDEN_SECRET_MESSAGE);
  }

  const sanitized = sanitizeCustomConfig({
    apiFormat: 'anthropic',
    extraHeaders: [
      { name: 'Authorization', value: 'Bearer leak' },
      { name: 'X-Org', value: 'org-123' },
    ],
    queryParams: [
      { name: 'api_key', value: 'leak' },
      { name: 'api-version', value: '2024-10-21' },
    ],
  });
  assert.deepEqual(sanitized?.extraHeaders, [{ name: 'X-Org', value: 'org-123' }]);
  assert.deepEqual(sanitized?.queryParams, [{ name: 'api-version', value: '2024-10-21' }]);

  // validateCustomBaseUrl strips /messages only for anthropic format
  assert.equal(
    validateCustomBaseUrl('https://api.anthropic.com/v1/messages/', 'anthropic').ok,
    true
  );
  const antRes = validateCustomBaseUrl('https://api.anthropic.com/v1/messages/', 'anthropic');
  assert.equal(antRes.ok ? antRes.url : '', 'https://api.anthropic.com/v1');
});

test('testProviderConnection handles custom modelId fallback, missing modelId error, CORS, and never skips auth/credits', async () => {
  // 1. /models 404 WITH modelId -> falls back to chat test and succeeds
  const fallbackOk = await testProviderConnection({
    provider: {
      id: CUSTOM_PROVIDER_ID,
      baseUrl: 'https://no-models.example.com/v1',
      custom: { apiFormat: 'anthropic', modelId: 'claude-sonnet-4-20250514' },
    },
    apiKey: 'FAKE_TEST_KEY_1111',
    fetchImpl: async (url) => {
      if (String(url).endsWith('/models')) {
        return new Response('Not Found', { status: 404 });
      }
      return new Response(
        JSON.stringify({
          stop_reason: 'end_turn',
          content: [{ type: 'text', text: 'ok' }],
        }),
        { status: 200, headers: { 'content-type': 'application/json' } }
      );
    },
  });
  assert.equal(fallbackOk.ok, true);
  assert.equal(fallbackOk.usedChatFallback, true);
  assert.deepEqual(fallbackOk.models, [{ id: 'claude-sonnet-4-20250514' }]);

  // 2. /models 404 WITHOUT modelId -> explicit guidance error
  const noModelErr = await testProviderConnection({
    provider: {
      id: CUSTOM_PROVIDER_ID,
      baseUrl: 'https://no-models.example.com/v1',
      custom: { apiFormat: 'openai' },
    },
    apiKey: 'FAKE_TEST_KEY_1111',
    fetchImpl: async () => new Response('Not Found', { status: 404 }),
  });
  assert.equal(noModelErr.ok, false);
  assert.equal(noModelErr.errorMessage, 'This provider has no model list. Enter a model ID.');
  assert.equal(noModelErr.canSaveAnyway, false);

  // 3. Auth (401) and credits (402) NEVER trigger chat fallback even when modelId is set
  let chatCalled = false;
  const authFail = await testProviderConnection({
    provider: {
      id: CUSTOM_PROVIDER_ID,
      baseUrl: 'https://auth-fail.example.com/v1',
      custom: { apiFormat: 'openai', modelId: 'gpt-4o-mini' },
    },
    apiKey: 'FAKE_BAD_KEY_1111',
    fetchImpl: async (url) => {
      if (String(url).includes('/chat')) chatCalled = true;
      return new Response(JSON.stringify({ error: { message: 'Invalid key' } }), { status: 401 });
    },
  });
  assert.equal(authFail.ok, false);
  assert.equal(authFail.error?.kind, 'auth');
  assert.equal(chatCalled, false);

  const creditsFail = await testProviderConnection({
    provider: {
      id: CUSTOM_PROVIDER_ID,
      baseUrl: 'https://credits-fail.example.com/v1',
      custom: { apiFormat: 'openai', modelId: 'gpt-4o-mini' },
    },
    apiKey: 'FAKE_BROKE_KEY_1111',
    fetchImpl: async (url) => {
      if (String(url).includes('/chat')) chatCalled = true;
      return new Response(JSON.stringify({ error: { message: 'Payment required' } }), { status: 402 });
    },
  });
  assert.equal(creditsFail.ok, false);
  assert.equal(creditsFail.error?.kind, 'credits');
  assert.equal(chatCalled, false);

  // 4. CORS error maps cleanly
  const corsFail = await testProviderConnection({
    provider: {
      id: CUSTOM_PROVIDER_ID,
      baseUrl: 'https://cors-blocked.example.com/v1',
      custom: { apiFormat: 'openai', modelId: 'gpt-4o-mini' },
    },
    apiKey: 'FAKE_CORS_KEY_1111',
    fetchImpl: async () => {
      throw new TypeError('Cross-Origin Request Blocked by CORS policy');
    },
  });
  assert.equal(corsFail.ok, false);
  assert.equal(corsFail.error?.kind, 'cors');
});

test('aiStore persists custom settings across reload without exposing secrets', async () => {
  const storage = makeMockStorage();
  const vault = makeMockVault();
  const requests = [];

  const storeA = createAiStore({
    vault,
    storage,
    now: () => 1_700_000_000_000,
    makeId: () => 'custom-1',
  });

  const saved = await storeA.getState().addKey({
    providerId: CUSTOM_PROVIDER_ID,
    label: 'Work Claude',
    baseUrl: 'https://api.anthropic.com/v1/messages',
    plaintext: 'FAKE_PERSIST_SECRET_7777',
    lastTestOk: true,
    custom: {
      apiFormat: 'anthropic',
      authType: 'x-api-key',
      extraHeaders: [{ name: 'X-Workspace', value: 'studio' }],
      queryParams: [{ name: 'beta', value: '1' }],
      modelId: 'claude-sonnet-4-20250514',
    },
  });

  assert.equal(saved.baseUrl, 'https://api.anthropic.com/v1');
  assert.equal(saved.custom?.apiFormat, 'anthropic');

  // Verify localStorage never stores the secret or strips forbidden entries
  const rawStored = storage.getItem(AI_STORE_STORAGE_KEY);
  assert.ok(rawStored);
  assert.equal(rawStored.includes('FAKE_PERSIST_SECRET_7777'), false);
  assert.equal(rawStored.includes('"apiFormat":"anthropic"'), true);

  // Update via updateKeyMeta and reload into a fresh store instance (simulating page reload)
  storeA.getState().updateKeyMeta('custom-1', {
    custom: {
      apiFormat: 'anthropic',
      authType: 'x-api-key',
      extraHeaders: [
        { name: 'X-Workspace', value: 'studio' },
        { name: 'Authorization', value: 'Bearer bad' },
      ],
      queryParams: [{ name: 'beta', value: '2' }],
      chatPath: '/messages',
      modelsPath: '/models',
      modelId: 'claude-sonnet-4-20250514',
    },
  });

  const storeB = createAiStore({
    vault,
    storage,
    now: () => 1_700_000_005_000,
    fetchImpl: async (url, init) => {
      requests.push({ url: String(url), headers: init.headers, body: JSON.parse(String(init.body)) });
      return new Response(
        JSON.stringify({
          model: 'claude-sonnet-4-20250514',
          stop_reason: 'end_turn',
          content: [{ type: 'text', text: 'reloaded ok' }],
        }),
        { status: 200, headers: { 'content-type': 'application/json' } }
      );
    },
  });
  storeB.getState().hydrate();

  const loadedMeta = storeB.getState().keys[0];
  assert.equal(loadedMeta.custom?.apiFormat, 'anthropic');
  assert.deepEqual(loadedMeta.custom?.extraHeaders, [{ name: 'X-Workspace', value: 'studio' }]);
  assert.deepEqual(loadedMeta.custom?.queryParams, [{ name: 'beta', value: '2' }]);

  const active = await storeB.getState().getActiveClient();
  assert.ok(active);
  assert.equal(active.model, 'claude-sonnet-4-20250514');

  const chatRes = await active.client.chat({
    model: active.model,
    messages: [{ role: 'user', content: 'Hello after reload' }],
    maxTokens: 100,
  });
  assert.equal(chatRes.text, 'reloaded ok');
  assert.equal(requests[0].url, 'https://api.anthropic.com/v1/messages?beta=2');
  assert.equal(requests[0].headers['x-api-key'], 'FAKE_PERSIST_SECRET_7777');
  assert.equal(requests[0].headers['X-Workspace'], 'studio');
});
