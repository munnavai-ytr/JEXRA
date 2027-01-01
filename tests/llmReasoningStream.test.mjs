import test from 'node:test';
import assert from 'node:assert/strict';
import {
  clearUnsupportedIncludeThoughts,
  createChatClient,
} from '../lib/ai/client.ts';
import { buildChatRequestBody } from '../lib/ai/adapters.ts';
import { amendScene, createRegistry, registerCoreModules } from '../lib/engine/index.ts';
import { normalizePlan } from '../lib/engine/plan/index.ts';

function makeSseResponse(chunks) {
  const encoder = new TextEncoder();
  const stream = new ReadableStream({
    start(controller) {
      for (const c of chunks) {
        controller.enqueue(encoder.encode(c));
      }
      controller.close();
    },
  });
  return new Response(stream, {
    status: 200,
    headers: { 'Content-Type': 'text/event-stream' },
  });
}

test('OpenAI-compatible SSE emits scrubbed reasoning_content and reasoning separately from answer text', async () => {
  const secret = 'sk-test-secret-123456';
  const events = [];
  const client = createChatClient({
    provider: { id: 'openrouter', baseUrl: 'https://openrouter.ai/api/v1', supportsStream: true },
    apiKey: secret,
    disableCallLog: true,
    fetchImpl: async () =>
      makeSseResponse([
        `data: {"choices":[{"delta":{"reasoning_content":"Plan using ${secret}."}}]}\n\n`,
        `data: {"choices":[{"delta":{"reasoning":" Check scene 1."}}]}\n\n`,
        `data: {"choices":[{"delta":{"content":"{\\"ok\\":true}"},"finish_reason":"stop"}]}\n\n`,
        `data: [DONE]\n\n`,
      ]),
  });

  const res = await client.chat({
    model: 'deepseek-r1',
    messages: [{ role: 'user', content: 'hi' }],
    maxTokens: 200,
    stream: true,
    onActivity: (e) => events.push(e),
  });

  assert.equal(res.text, '{"ok":true}');
  const reasoningText = events
    .filter((e) => e.kind === 'reasoning')
    .map((e) => e.delta)
    .join('');
  assert.equal(reasoningText.includes(secret), false);
  assert.match(reasoningText, /Plan using/);
  assert.match(reasoningText, /Check scene 1\./);
  assert.equal(events.some((e) => e.kind === 'writing' && e.chars === '{"ok":true}'.length), true);
  assert.deepEqual(events[events.length - 1], { kind: 'done', ok: true, hadReasoning: true });
});

test('Anthropic SSE emits scrubbed thinking_delta separately from text', async () => {
  const secret = 'sk-ant-secret-99999';
  const events = [];
  const client = createChatClient({
    provider: {
      id: 'custom-ant',
      baseUrl: 'https://api.example.com',
      custom: { apiFormat: 'anthropic', authType: 'x-api-key' },
      supportsStream: true,
    },
    apiKey: secret,
    disableCallLog: true,
    fetchImpl: async () =>
      makeSseResponse([
        `event: content_block_start\ndata: {"type":"content_block_start","content_block":{"type":"thinking","thinking":"Start ${secret} "}}\n\n`,
        `event: content_block_delta\ndata: {"type":"content_block_delta","delta":{"type":"thinking_delta","thinking":"deep check"}}\n\n`,
        `event: content_block_delta\ndata: {"type":"content_block_delta","delta":{"type":"text_delta","text":"{\\"done\\":1}"}}\n\n`,
        `event: message_delta\ndata: {"type":"message_delta","delta":{"stop_reason":"end_turn"}}\n\n`,
        `event: message_stop\ndata: {"type":"message_stop"}\n\n`,
      ]),
  });

  const res = await client.chat({
    model: 'claude-sonnet',
    messages: [{ role: 'user', content: 'hi' }],
    maxTokens: 200,
    stream: true,
    onActivity: (e) => events.push(e),
  });

  assert.equal(res.text, '{"done":1}');
  const reasoning = events.filter((e) => e.kind === 'reasoning').map((e) => e.delta).join('');
  assert.equal(reasoning.includes(secret), false);
  assert.match(reasoning, /deep check/);
  assert.deepEqual(events[events.length - 1], { kind: 'done', ok: true, hadReasoning: true });
});

test('Gemini native requests includeThoughts only when wantReasoning && stream, falls back on 400, and streams thought parts', async () => {
  clearUnsupportedIncludeThoughts();

  // Direct body check: default absent does not add thinkingConfig
  const defaultBody = buildChatRequestBody(
    'gemini',
    { model: 'gemini-2.5-flash', messages: [{ role: 'user', content: 'hi' }], maxTokens: 100 },
    {
      includeJsonMode: false,
      includeReasoningEffort: false,
      useMaxCompletionTokens: false,
      omitTemperature: false,
      maxTokensToSend: 100,
      wantsStream: true,
    }
  );
  assert.equal('thinkingConfig' in defaultBody.generationConfig, false);

  const secret = 'AIza-secret-gemini-1234';
  const bodies = [];
  const events = [];
  let attempt = 0;

  const client = createChatClient({
    provider: {
      id: 'gemini-native-test',
      baseUrl: 'https://generativelanguage.googleapis.com/v1beta',
      custom: { apiFormat: 'gemini', authType: 'query' },
      supportsStream: true,
    },
    apiKey: secret,
    disableCallLog: true,
    fetchImpl: async (_url, init) => {
      bodies.push(JSON.parse(String(init?.body ?? '{}')));
      attempt += 1;
      if (attempt === 1) {
        return new Response(
          JSON.stringify({ error: { message: 'Unknown name "thinkingConfig": includeThoughts unsupported' } }),
          { status: 400, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return makeSseResponse([
        `data: {"candidates":[{"content":{"parts":[{"thought":true,"text":"Thinking with ${secret}"}]}}]}\n\n`,
        `data: {"candidates":[{"content":{"parts":[{"text":"{\\"ok\\":true}"}]},"finishReason":"STOP"}]}\n\n`,
      ]);
    },
  });

  const res1 = await client.chat({
    model: 'gemini-2.5-test-fallback',
    messages: [{ role: 'user', content: 'hi' }],
    maxTokens: 200,
    stream: true,
    wantReasoning: true,
    onActivity: (e) => events.push(e),
  });

  assert.equal(res1.text, '{"ok":true}');
  assert.deepEqual(bodies[0].generationConfig.thinkingConfig, { includeThoughts: true });
  assert.equal('thinkingConfig' in bodies[1].generationConfig, false);

  const reasoning = events.filter((e) => e.kind === 'reasoning').map((e) => e.delta).join('');
  assert.equal(reasoning.includes(secret), false);
  assert.match(reasoning, /Thinking with/);

  // Subsequent call remembers unsupported include_thoughts and omits thinkingConfig right away
  await client.chat({
    model: 'gemini-2.5-test-fallback',
    messages: [{ role: 'user', content: 'again' }],
    maxTokens: 200,
    stream: true,
    wantReasoning: true,
    onActivity: () => {},
  });
  assert.equal('thinkingConfig' in bodies[2].generationConfig, false);
  clearUnsupportedIncludeThoughts();
});

test('amendScene emits designing, repairing, done progress events and works without onProgress', async () => {
  const registry = createRegistry();
  registerCoreModules(registry);

  const plan = normalizePlan({
    v: 1,
    language: 'en',
    title: 'Progress Test',
    logline: 'Test amendScene progress events.',
    format: { aspect: '9:16', durationSec: 8 },
    tone: 'crisp',
    style: { look: 'Studio', palette: ['#0f172a', '#f59e0b', '#38bdf8'], pacing: 'medium' },
    beats: [
      { id: 'b1', title: 'Scene 1', seconds: 4, narration: 'Hello.', visuals: 'Cube.' },
      { id: 'b2', title: 'Scene 2', seconds: 4, narration: 'World.', visuals: 'Sphere.' },
    ],
    needs: { characters: false, voice: 'none' },
    assumptions: [],
  }).plan;

  const spec = {
    v: 1,
    meta: {
      title: 'Progress Test',
      durationSec: 8,
      fps: 30,
      width: 720,
      height: 1280,
      seed: 42,
    },
    palette: {
      bg: '#0f172a',
      colors: ['#f59e0b', '#38bdf8', '#22c55e', '#f8fafc'],
    },
    scenes: plan.beats.map((b, i) => ({
      id: `s${i + 1}`,
      beatId: b.id,
      start: i * 4,
      dur: 4,
      background: { kind: 'gradient', a: '$bg', b: '$1', angleDeg: 160 },
      camera: {
        fovDeg: 40,
        pos: {
          keys: [
            { t: 0, v: [0, 1.6, 5.2] },
            { t: 4, v: [0, 1.6, 5.2] },
          ],
        },
        target: [0, 1, 0],
      },
      nodes: [
        {
          id: 'amb',
          module: 'light',
          props: { kind: 'ambient', color: '#ffffff', intensity: 0.9, castShadow: false },
        },
        {
          id: 'key',
          module: 'light',
          props: { kind: 'dir', color: '#fff8ec', intensity: 2, castShadow: true },
          transform: { pos: [3, 6, 4] },
        },
        {
          id: 'floor',
          module: 'ground',
          props: { color: '$bg', size: [12, 12], grid: true },
        },
        {
          id: 'hero',
          module: 'prim',
          props: { shape: 'box', color: '$0', size: [1, 1, 1], rough: 0.35, metal: 0.2 },
          transform: { pos: [0, 1, 0] },
        },
      ],
    })),
    captions: { mode: 'words', words: [{ t0: 0, t1: 1, text: 'Hello' }] },
    audio: {},
  };

  const progress = [];
  let callCount = 0;
  await amendScene(
    spec,
    plan,
    'b1',
    {
      registry,
      onProgress: (ev) => progress.push(ev),
      llm: {
        async complete() {
          callCount += 1;
          if (callCount === 1) {
            // Invalid JSON triggers repair pass
            return { text: 'not json', truncated: false };
          }
          return { text: '{"beatId":"b1","add":[],"remove":[],"update":[],"notes":"checked"}', truncated: false };
        },
      },
    },
    { instruction: 'tweak lighting' }
  );

  assert.deepEqual(
    progress.map((p) => p.stage),
    ['designing', 'repairing', 'done']
  );
  assert.equal(progress[0].beatId, 'b1');
  assert.equal(progress[0].callsUsed, 1);
  assert.equal(progress[1].callsUsed, 2);

  // Also works when onProgress is omitted
  const noCallback = await amendScene(
    spec,
    plan,
    'b1',
    {
      registry,
      llm: {
        async complete() {
          return { text: '{"beatId":"b1","add":[],"remove":[],"update":[],"notes":"ok"}', truncated: false };
        },
      },
    },
    { instruction: 'no progress callback' }
  );
  assert.ok(noCallback.callsUsed >= 1);
});
