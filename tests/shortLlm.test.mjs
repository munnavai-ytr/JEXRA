import test from 'node:test';
import assert from 'node:assert/strict';

import { extractJson } from '../lib/shortkit/llm/extractJson.ts';
import {
  clearKey,
  getKey,
  getModel,
  isRemembered,
  maskKey,
  setKey,
  setModel,
} from '../lib/shortkit/llm/keyStore.ts';
import {
  LlmError,
  chat,
  clearModelsCache,
  listModels,
  redactSecret,
  testKeyAndModel,
} from '../lib/shortkit/llm/openrouter.ts';
import { generateShortSpec } from '../lib/shortkit/llm/generate.ts';
import { SYSTEM_PROMPT, buildMessages } from '../lib/shortkit/llm/prompt.ts';
import { SAMPLE_SPECS } from '../lib/shortkit/spec/samples.ts';
import { SpecError } from '../lib/shortkit/spec/issues.ts';

function clone(obj) {
  return JSON.parse(JSON.stringify(obj));
}

function makeStorageMock() {
  const map = new Map();
  return {
    getItem(k) {
      return map.has(k) ? map.get(k) : null;
    },
    setItem(k, v) {
      map.set(k, String(v));
    },
    removeItem(k) {
      map.delete(k);
    },
    clear() {
      map.clear();
    },
  };
}

test('extractJson handles raw JSON, markdown fences, think tags, prose wrappers, and loose comments/trailing commas while keeping URLs inside strings', () => {
  assert.deepEqual(extractJson('{"a":1,"b":"ok"}'), {
    ok: true,
    value: { a: 1, b: 'ok' },
  });

  const fenced = extractJson('<think>reasoning here</think>\nHere is the spec:\n```json\n{"version":1,"url":"https://openrouter.ai/api/v1"}\n```\nEnjoy!');
  assert.equal(fenced.ok, true);
  if (fenced.ok) {
    assert.deepEqual(fenced.value, {
      version: 1,
      url: 'https://openrouter.ai/api/v1',
    });
  }

  const loose = extractJson(`Prose before
{
  // line comment with https://example.com
  "title": "Test // keep me",
  "items": [1, 2,],
}
Prose after`);
  assert.equal(loose.ok, true);
  if (loose.ok) {
    assert.deepEqual(loose.value, {
      title: 'Test // keep me',
      items: [1, 2],
    });
  }

  const empty = extractJson('   <think>only thought</think>   ');
  assert.equal(empty.ok, false);
  const bad = extractJson('not json at all');
  assert.equal(bad.ok, false);
});

test('keyStore stores in sessionStorage by default, localStorage when remembered, masks keys, and persists model ID', () => {
  const prevWindow = globalThis.window;
  const session = makeStorageMock();
  const local = makeStorageMock();
  globalThis.window = { sessionStorage: session, localStorage: local };

  try {
    clearKey();
    assert.equal(getKey(), '');
    assert.equal(isRemembered(), false);

    setKey('sk-or-v1-supersecret123456', false);
    assert.equal(getKey(), 'sk-or-v1-supersecret123456');
    assert.equal(isRemembered(), false);
    assert.equal(local.getItem('jexra.openrouter.key'), null);
    assert.equal(session.getItem('jexra.openrouter.key'), 'sk-or-v1-supersecret123456');

    setKey('sk-or-v1-remembered987654', true);
    assert.equal(getKey(), 'sk-or-v1-remembered987654');
    assert.equal(isRemembered(), true);
    assert.equal(local.getItem('jexra.openrouter.key'), 'sk-or-v1-remembered987654');
    assert.equal(session.getItem('jexra.openrouter.key'), null);

    assert.equal(maskKey('sk-or-v1-abcdefgh9999'), 'sk-or-...9999');
    assert.equal(maskKey('short'), '••••');

    setModel('google/gemini-2.0-flash-exp:free');
    assert.equal(getModel(), 'google/gemini-2.0-flash-exp:free');

    clearKey();
    assert.equal(getKey(), '');
    assert.equal(isRemembered(), false);
  } finally {
    if (prevWindow === undefined) {
      delete globalThis.window;
    } else {
      globalThis.window = prevWindow;
    }
  }
});

test('redactSecret strips API keys cleanly', () => {
  assert.equal(
    redactSecret('Error with sk-or-v1-secretkey12345 in body', 'sk-or-v1-secretkey12345'),
    'Error with [redacted] in body'
  );
  assert.equal(
    redactSecret('Bearer custom-token-xyz failed', 'custom-token-xyz'),
    'Bearer [redacted] failed'
  );
});

test('listModels calls OpenRouter without Authorization header, sorts free first, and caches', async () => {
  clearModelsCache();
  let calls = 0;
  let seenHeaders;
  let seenUrl = '';

  const fakeFetch = async (url, init) => {
    calls += 1;
    seenUrl = String(url);
    seenHeaders = init?.headers;
    return new Response(
      JSON.stringify({
        data: [
          {
            id: 'openai/gpt-4o-mini',
            name: 'GPT-4o mini',
            context_length: 128000,
            pricing: { prompt: '0.00000015', completion: '0.0000006' },
          },
          {
            id: 'meta-llama/llama-3.3-70b-instruct:free',
            name: 'Llama 3.3 70B (free)',
            context_length: 131072,
            pricing: { prompt: '0', completion: '0' },
          },
        ],
      }),
      { status: 200 }
    );
  };

  const models = await listModels({ fetchImpl: fakeFetch, nowMs: 1000 });
  assert.equal(calls, 1);
  assert.equal(seenUrl, 'https://openrouter.ai/api/v1/models');
  assert.equal(seenHeaders, undefined);
  assert.equal(models.length, 2);
  assert.equal(models[0].isFree, true);
  assert.equal(models[1].isFree, false);

  // Cached within 10m
  const cached = await listModels({ fetchImpl: fakeFetch, nowMs: 2000 });
  assert.equal(calls, 1);
  assert.equal(cached.length, 2);

  // Force refresh hits fetch again
  await listModels({ fetchImpl: fakeFetch, nowMs: 3000, forceRefresh: true });
  assert.equal(calls, 2);
});

test('chat retries without response_format on 400, surfaces auth/rate errors safely without leaking key, and honors abort/timeout', async () => {
  const secretKey = 'sk-or-v1-testsecret9999';

  // 1. response_format 400 fallback
  {
    const bodies = [];
    let attempt = 0;
    const fakeFetch = async (url, init) => {
      assert.equal(url, 'https://openrouter.ai/api/v1/chat/completions');
      assert.equal(url.includes(secretKey), false);
      assert.equal(init?.headers?.Authorization, `Bearer ${secretKey}`);
      const parsed = JSON.parse(String(init?.body ?? '{}'));
      bodies.push(parsed);
      attempt += 1;
      if (attempt === 1) {
        return new Response(
          JSON.stringify({ error: { message: 'response_format json_object unsupported' } }),
          { status: 400 }
        );
      }
      return new Response(
        JSON.stringify({
          model: 'test/model',
          choices: [{ message: { content: '<think>plan</think>{"ok":true}' } }],
        }),
        { status: 200 }
      );
    };

    const res = await chat({
      key: secretKey,
      model: 'test/model',
      messages: [{ role: 'user', content: 'hi' }],
      fetchImpl: fakeFetch,
    });
    assert.equal(attempt, 2);
    assert.deepEqual(bodies[0].response_format, { type: 'json_object' });
    assert.equal('response_format' in bodies[1], false);
    assert.equal(res.content, '{"ok":true}');
  }

  // 2. 401 auth error & 429 rate error never contain secretKey
  await assert.rejects(
    chat({
      key: secretKey,
      model: 'test/model',
      messages: [{ role: 'user', content: 'hi' }],
      fetchImpl: async () =>
        new Response(`Bad key ${secretKey}`, { status: 401 }),
    }),
    (err) => err instanceof LlmError && err.kind === 'auth' && !err.message.includes(secretKey)
  );

  await assert.rejects(
    chat({
      key: secretKey,
      model: 'test/model',
      messages: [{ role: 'user', content: 'hi' }],
      fetchImpl: async () => new Response('Rate limited', { status: 429 }),
    }),
    (err) => err instanceof LlmError && err.kind === 'rate'
  );

  // 3. Timeout error
  await assert.rejects(
    chat({
      key: secretKey,
      model: 'test/model',
      messages: [{ role: 'user', content: 'hi' }],
      timeoutMs: 15,
      fetchImpl: (_url, init) =>
        new Promise((_, reject) => {
          init?.signal?.addEventListener('abort', () => {
            reject(new DOMException('Aborted', 'AbortError'));
          });
        }),
    }),
    (err) => err instanceof LlmError && err.kind === 'timeout'
  );

  // 4. Caller abort
  const ac = new AbortController();
  ac.abort();
  await assert.rejects(
    chat({
      key: secretKey,
      model: 'test/model',
      messages: [{ role: 'user', content: 'hi' }],
      signal: ac.signal,
      fetchImpl: async () => new Response('{}', { status: 200 }),
    }),
    (err) => err instanceof LlmError && err.kind === 'abort'
  );
});

test('prompt builder includes catalog and V2.1 pacing, overlap, and focus instructions', () => {
  assert.match(SYSTEM_PROMPT, /ShortSpec v1/);
  assert.match(SYSTEM_PROMPT, /pirate-deck/);
  assert.match(SYSTEM_PROMPT, /max 4 "whip"/);
  assert.match(SYSTEM_PROMPT, /1\.6–2\.2 s/);
  assert.match(SYSTEM_PROMPT, /Never focus an empty anchor/);
  assert.match(SYSTEM_PROMPT, /same "walk" destination anchor/);
  assert.match(SYSTEM_PROMPT, /at least 1 m apart/);
  const msgs = buildMessages({
    idea: 'Two sailors find a map',
    seconds: 20,
    language: 'bn',
    preferredSetId: 'pirate-deck',
    note: 'Keep pacing snappy',
  });
  assert.equal(msgs.length, 2);
  assert.equal(msgs[0].role, 'system');
  assert.match(msgs[1].content, /Preferred setId: pirate-deck/);
  assert.match(msgs[1].content, /Bengali script/);
});

test('generateShortSpec succeeds on first try, repairs validation failures on 2nd try, throws SpecError after 3 bad attempts, and never leaks key', async () => {
  const secretKey = 'sk-or-v1-generatekey7777';
  const validJson = JSON.stringify(SAMPLE_SPECS[0]);

  // 1. First-try valid spec
  {
    const stages = [];
    const res = await generateShortSpec({
      key: secretKey,
      model: 'test/model',
      idea: 'Find the missing compass',
      seconds: 20,
      language: 'en',
      onProgress: (stage, attempt) => stages.push(`${stage}:${attempt}`),
      fetchImpl: async (url) => {
        assert.equal(url.includes(secretKey), false);
        return new Response(
          JSON.stringify({ choices: [{ message: { content: validJson } }] }),
          { status: 200 }
        );
      },
    });
    assert.equal(res.attempts, 1);
    assert.equal(res.story.title, 'Missing Compass');
    assert.equal(res.report.cameraCheck.pass, true);
    assert.ok(stages.includes('generating:1'));
    assert.ok(stages.includes('compiling:1'));
    assert.ok(stages.includes('done:1'));
  }

  // 2. Repair on attempt 2 after validation error
  {
    const invalidAnchor = clone(SAMPLE_SPECS[0]);
    invalidAnchor.shots[0].acts = [{ actor: 'deck', do: 'walk', to: 'nonexistentAnchor' }];

    let calls = 0;
    const repairPrompts = [];
    const res = await generateShortSpec({
      key: secretKey,
      model: 'test/model',
      idea: 'Find the missing compass',
      seconds: 20,
      language: 'en',
      fetchImpl: async (_url, init) => {
        calls += 1;
        const body = JSON.parse(String(init?.body ?? '{}'));
        if (calls === 1) {
          return new Response(
            JSON.stringify({ choices: [{ message: { content: JSON.stringify(invalidAnchor) } }] }),
            { status: 200 }
          );
        }
        const lastMsg = body.messages[body.messages.length - 1].content;
        repairPrompts.push(lastMsg);
        return new Response(
          JSON.stringify({ choices: [{ message: { content: validJson } }] }),
          { status: 200 }
        );
      },
    });
    assert.equal(calls, 2);
    assert.equal(res.attempts, 2);
    assert.match(repairPrompts[0], /UNKNOWN_ANCHOR/);
  }

  // 3. Three consecutive invalid outputs throw SpecError without leaking key
  {
    const broken = clone(SAMPLE_SPECS[0]);
    broken.setId = 'invalid-set';
    let calls = 0;
    await assert.rejects(
      generateShortSpec({
        key: secretKey,
        model: 'test/model',
        idea: 'Bad story',
        seconds: 20,
        language: 'en',
        fetchImpl: async () => {
          calls += 1;
          return new Response(
            JSON.stringify({ choices: [{ message: { content: JSON.stringify(broken) } }] }),
            { status: 200 }
          );
        },
      }),
      (err) =>
        err instanceof SpecError &&
        err.issues.some((i) => i.code === 'UNKNOWN_SET') &&
        !err.message.includes(secretKey)
    );
    assert.equal(calls, 3);
  }
});

test('openrouter invokes fetch without illegal object receiver on both fetchImpl and default globalThis.fetch', async () => {
  const secretKey = 'sk-or-v1-strictreceiver12345';
  const prevFetch = globalThis.fetch;

  function strictReceiverFetch(url, init) {
    if (this !== undefined && this !== globalThis) {
      throw new TypeError("Failed to execute 'fetch' on 'Window': Illegal invocation");
    }
    const target = String(url);
    if (target.endsWith('/models')) {
      return Promise.resolve(
        new Response(JSON.stringify({ data: [{ id: 'test/free:free', pricing: { prompt: '0', completion: '0' } }] }), { status: 200 })
      );
    }
    return Promise.resolve(
      new Response(
        JSON.stringify({
          model: 'test/free:free',
          choices: [{ finish_reason: 'stop', message: { content: 'OK' } }],
        }),
        { status: 200 }
      )
    );
  }

  try {
    // 1. Explicit fetchImpl option must NOT receive opts as `this`
    clearModelsCache();
    const m1 = await listModels({ fetchImpl: strictReceiverFetch, nowMs: 10_000, forceRefresh: true });
    assert.equal(m1.length, 1);

    const k1 = await testKeyAndModel({
      key: secretKey,
      model: 'test/free:free',
      fetchImpl: strictReceiverFetch,
    });
    assert.equal(k1.model, 'test/free:free');

    // 2. Default globalThis.fetch fallback path when fetchImpl is omitted
    globalThis.fetch = strictReceiverFetch;
    clearModelsCache();
    const m2 = await listModels({ nowMs: 20_000, forceRefresh: true });
    assert.equal(m2.length, 1);

    const c2 = await chat({
      key: secretKey,
      model: 'test/free:free',
      messages: [{ role: 'user', content: 'hi' }],
      skipResponseFormat: true,
    });
    assert.equal(c2.content, 'OK');
  } finally {
    globalThis.fetch = prevFetch;
  }
});

test('openrouter maps HTTP 402 to credits error, finish_reason length to truncated, and never leaks key in errors/console', async () => {
  const secretKey = 'sk-or-v1-creditskey54321';
  const consoleCalls = [];
  const origError = console.error;
  const origWarn = console.warn;
  const origLog = console.log;
  console.error = (...args) => consoleCalls.push(args.join(' '));
  console.warn = (...args) => consoleCalls.push(args.join(' '));
  console.log = (...args) => consoleCalls.push(args.join(' '));

  try {
    // HTTP 402 -> credits
    await assert.rejects(
      chat({
        key: secretKey,
        model: 'paid/model',
        messages: [{ role: 'user', content: 'hi' }],
        fetchImpl: async () =>
          new Response(`Insufficient credits for ${secretKey}`, { status: 402 }),
      }),
      (err) =>
        err instanceof LlmError &&
        err.kind === 'credits' &&
        err.status === 402 &&
        !err.message.includes(secretKey)
    );

    // finish_reason: 'length' -> truncated (by default)
    await assert.rejects(
      chat({
        key: secretKey,
        model: 'small/model',
        messages: [{ role: 'user', content: 'hi' }],
        fetchImpl: async () =>
          new Response(
            JSON.stringify({
              model: 'small/model',
              choices: [{ finish_reason: 'length', message: { content: '{"partial":' } }],
            }),
            { status: 200 }
          ),
      }),
      (err) =>
        err instanceof LlmError &&
        err.kind === 'truncated' &&
        !err.message.includes(secretKey)
    );

    // testKeyAndModel tolerates finish_reason === 'length' and returns clean model name without leaking key
    const res = await testKeyAndModel({
      key: secretKey,
      model: 'small/model',
      fetchImpl: async () =>
        new Response(
          JSON.stringify({
            model: 'small/model',
            choices: [{ finish_reason: 'length', message: { content: 'OK' } }],
          }),
          { status: 200 }
        ),
    });
    assert.deepEqual(res, { model: 'small/model' });
    assert.equal(JSON.stringify(res).includes(secretKey), false);
    assert.equal(consoleCalls.length, 0);
  } finally {
    console.error = origError;
    console.warn = origWarn;
    console.log = origLog;
  }
});
