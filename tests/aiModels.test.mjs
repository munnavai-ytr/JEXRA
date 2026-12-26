import test from 'node:test';
import assert from 'node:assert/strict';

import { createChatClient, normalizeModelsResponse } from '../lib/ai/client.ts';
import { getProviderById } from '../lib/ai/providers.ts';

const FAKE_KEY = 'FAKE_MODELS_KEY_000011112222';

test('normalizeModelsResponse parses OpenRouter pricing, free flag, context, and vision', () => {
  const models = normalizeModelsResponse({
    data: [
      {
        id: 'meta-llama/llama-3.3-70b:free',
        name: 'Llama 3.3 70B Free',
        context_length: 131072,
        pricing: { prompt: '0', completion: '0' },
        architecture: { input_modalities: ['text'] },
      },
      {
        id: 'openai/gpt-4o',
        name: 'GPT-4o',
        context_length: 128000,
        pricing: { prompt: '0.0000025', completion: '0.00001' },
        architecture: { input_modalities: ['text', 'image'] },
      },
      {
        id: 'openai/text-embedding-3-small',
        name: 'Embedding',
        context_length: 8192,
      },
    ],
  });

  assert.equal(models.length, 2);
  assert.deepEqual(models[0], {
    id: 'meta-llama/llama-3.3-70b:free',
    name: 'Llama 3.3 70B Free',
    contextLength: 131072,
    promptPrice: 0,
    completionPrice: 0,
    free: true,
  });
  assert.equal(models[1].free, false);
  assert.equal(models[1].vision, true);
  assert.equal(models[1].promptPrice, 0.0000025);
});

test('normalizeModelsResponse strips Gemini models/ prefix and filters non-chat models', () => {
  const models = normalizeModelsResponse({
    data: [
      { id: 'models/gemini-2.5-flash' },
      { id: 'models/gemini-embedding-001' },
      { id: 'models/imagen-3.0-generate-002' },
      { id: 'models/gemini-2.5-pro' },
      { id: 'models/gemini-2.5-flash' }, // duplicate
    ],
  });

  assert.deepEqual(
    models.map((m) => m.id),
    ['gemini-2.5-flash', 'gemini-2.5-pro']
  );

  const nativeShape = normalizeModelsResponse({
    models: [
      { name: 'models/gemini-2.0-flash', displayName: 'Gemini 2.0 Flash', inputTokenLimit: 1048576 },
      { name: 'models/aqa', displayName: 'AQA' },
    ],
  });
  assert.deepEqual(nativeShape, [
    { id: 'gemini-2.0-flash', name: 'Gemini 2.0 Flash', contextLength: 1048576 },
  ]);
});

test('normalizeModelsResponse filters OpenAI non-chat models', () => {
  const models = normalizeModelsResponse({
    data: [
      { id: 'gpt-4o-mini' },
      { id: 'whisper-1' },
      { id: 'tts-1-hd' },
      { id: 'dall-e-3' },
      { id: 'omni-moderation-latest' },
      { id: 'text-embedding-ada-002' },
      { id: 'babbage-002' },
      { id: 'gpt-4.1' },
    ],
  });

  assert.deepEqual(
    models.map((m) => m.id),
    ['gpt-4o-mini', 'gpt-4.1']
  );
});

test('client.listModels sends bearer key to provider /models endpoint', async () => {
  let calledUrl = '';
  let calledAuth = '';

  const client = createChatClient({
    provider: getProviderById('gemini'),
    apiKey: FAKE_KEY,
    fetchImpl: async (url, init) => {
      calledUrl = String(url);
      calledAuth = init.headers.Authorization;
      return new Response(
        JSON.stringify({ data: [{ id: 'models/gemini-2.5-flash' }] }),
        { status: 200, headers: { 'content-type': 'application/json' } }
      );
    },
  });

  const list = await client.listModels();
  assert.equal(calledUrl, 'https://generativelanguage.googleapis.com/v1beta/openai/models');
  assert.equal(calledAuth, `Bearer ${FAKE_KEY}`);
  assert.deepEqual(list, [{ id: 'gemini-2.5-flash' }]);
});
