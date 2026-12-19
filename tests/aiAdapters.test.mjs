import { beforeEach, describe, expect, test } from 'bun:test';
import { anthropicChat, fetchAnthropicModels } from '../lib/ai/adapters/anthropic.ts';
import { fetchOpenAiModels, openAiCompatChat } from '../lib/ai/adapters/openaiCompat.ts';
import {
  clearSessionQuirks,
  parseResetHeader,
  redactAllSecrets,
} from '../lib/ai/adapters/shared.ts';
import { LlmError } from '../lib/shortkit/llm/openrouter.ts';

function jsonResponse(body, status = 200, headers = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json', ...headers },
  });
}

beforeEach(() => {
  clearSessionQuirks();
});

describe('shared helpers', () => {
  test('redactAllSecrets redacts all provider key formats and exact key', () => {
    const sample =
      'Errors: sk-TESTKEY00000000 AIzaTESTKEY0000000000 gsk_TESTKEY000000 sk-ant-TESTKEY0000 xai-TESTKEY000000 pplx-TESTKEY000000 hf_TESTKEY000000 csk-TESTKEY000000 fw_TESTKEY000000 nvapi-TESTKEY000000 Bearer customtoken999';
    const out = redactAllSecrets(sample, 'my-secret-abc');
    expect(out).not.toContain('sk-TESTKEY00000000');
    expect(out).not.toContain('AIzaTESTKEY0000000000');
    expect(out).not.toContain('gsk_TESTKEY000000');
    expect(out).not.toContain('sk-ant-TESTKEY0000');
    expect(out).not.toContain('xai-TESTKEY000000');
    expect(out).not.toContain('pplx-TESTKEY000000');
    expect(out).not.toContain('hf_TESTKEY000000');
    expect(out).not.toContain('csk-TESTKEY000000');
    expect(out).not.toContain('fw_TESTKEY000000');
    expect(out).not.toContain('nvapi-TESTKEY000000');
    expect(out).not.toContain('customtoken999');
    expect(redactAllSecrets('leak my-secret-abc here', 'my-secret-abc')).toBe('leak [redacted] here');
  });

  test('parseResetHeader supports retry-after, retry-after-ms, and x-ratelimit-* headers', () => {
    expect(parseResetHeader(new Headers({ 'retry-after': '7' }))).toBe(7);
    expect(parseResetHeader(new Headers({ 'retry-after-ms': '2500' }))).toBe(3);
    expect(parseResetHeader(new Headers({ 'x-ratelimit-reset-requests': '1m10s' }))).toBe(70);
    expect(parseResetHeader(new Headers({ 'x-ratelimit-reset-tokens': '500ms' }))).toBe(1);
    expect(parseResetHeader(new Headers({ 'x-ratelimit-reset': '500' }))).toBe(120);
  });
});

describe('openaiCompat adapter', () => {
  test('sends minimal headers for OpenAI and extra headers only for OpenRouter', async () => {
    let seenHeaders;
    await openAiCompatChat(
      {
        providerId: 'openai',
        providerName: 'OpenAI',
        baseUrl: 'https://api.openai.com/v1',
        modelsPath: '/models',
        secret: 'sk-TESTKEY00000000',
      },
      {
        model: 'gpt-4o-mini',
        messages: [{ role: 'user', content: 'hi' }],
        fetchImpl: async (_url, init) => {
          seenHeaders = init?.headers;
          return jsonResponse({ choices: [{ message: { content: 'hello' }, finish_reason: 'stop' }] });
        },
      }
    );
    expect(Object.keys(seenHeaders).sort()).toEqual(['Authorization', 'Content-Type']);

    let orHeaders;
    await openAiCompatChat(
      {
        providerId: 'openrouter',
        providerName: 'OpenRouter',
        baseUrl: 'https://openrouter.ai/api/v1',
        modelsPath: '/models',
        secret: 'sk-or-TESTKEY0000',
      },
      {
        model: 'openai/gpt-4o-mini',
        messages: [{ role: 'user', content: 'hi' }],
        fetchImpl: async (_url, init) => {
          orHeaders = init?.headers;
          return jsonResponse({ choices: [{ message: { content: 'hello' }, finish_reason: 'stop' }] });
        },
      }
    );
    expect(orHeaders['X-Title']).toBe('Jexra');
    expect(orHeaders['HTTP-Referer']).toBeTruthy();
  });

  test('strips models/ prefix for Gemini and strips <think> tags', async () => {
    let sentBody;
    const res = await openAiCompatChat(
      {
        providerId: 'gemini',
        providerName: 'Google Gemini',
        baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai',
        modelsPath: '/models',
        secret: 'AIzaTESTKEY0000000000',
      },
      {
        model: 'models/gemini-2.5-flash',
        messages: [{ role: 'user', content: 'hi' }],
        fetchImpl: async (_url, init) => {
          sentBody = JSON.parse(String(init?.body));
          return jsonResponse({
            choices: [{ message: { content: '<think>secret</think>{"ok":true}' }, finish_reason: 'stop' }],
          });
        },
      }
    );
    expect(sentBody.model).toBe('gemini-2.5-flash');
    expect(res.content).toBe('{"ok":true}');
  });

  test('applies and remembers max_completion_tokens, temperature, and response_format quirks', async () => {
    const bodies = [];
    const cfg = {
      providerId: 'openai',
      providerName: 'OpenAI',
      baseUrl: 'https://api.openai.com/v1',
      modelsPath: '/models',
      secret: 'sk-TESTKEY00000000',
    };
    const fakeFetch = async (_url, init) => {
      const b = JSON.parse(String(init?.body));
      bodies.push(b);
      if ('max_tokens' in b) {
        return jsonResponse(
          { error: { message: 'max_tokens is not supported, use max_completion_tokens' } },
          400
        );
      }
      if ('temperature' in b) {
        return jsonResponse(
          { error: { message: 'temperature unsupported: only default (1) is supported' } },
          400
        );
      }
      if ('response_format' in b) {
        return jsonResponse({ error: { message: 'response_format json_object not supported' } }, 400);
      }
      return jsonResponse({ choices: [{ message: { content: '{"ok":1}' }, finish_reason: 'stop' }] });
    };

    const res = await openAiCompatChat(cfg, {
      model: 'quirky-model',
      messages: [{ role: 'user', content: 'hi' }],
      fetchImpl: fakeFetch,
    });
    expect(res.content).toBe('{"ok":1}');
    expect(bodies.length).toBe(4);

    // Second call should go straight to the learned quirky payload in 1 attempt
    bodies.length = 0;
    await openAiCompatChat(cfg, {
      model: 'quirky-model',
      messages: [{ role: 'user', content: 'hi' }],
      fetchImpl: fakeFetch,
    });
    expect(bodies.length).toBe(1);
    expect('max_completion_tokens' in bodies[0]).toBe(true);
    expect('temperature' in bodies[0]).toBe(false);
    expect('response_format' in bodies[0]).toBe(false);
  });

  test('maps 429 insufficient_quota to credits, not rate', async () => {
    let caught;
    try {
      await openAiCompatChat(
        {
          providerId: 'openai',
          providerName: 'OpenAI',
          baseUrl: 'https://api.openai.com/v1',
          modelsPath: '/models',
          secret: 'sk-TESTKEY00000000',
        },
        {
          model: 'gpt-4o-mini',
          messages: [{ role: 'user', content: 'hi' }],
          fetchImpl: async () =>
            jsonResponse(
              { error: { message: 'You exceeded your current quota', code: 'insufficient_quota' } },
              429
            ),
        }
      );
    } catch (e) {
      caught = e;
    }
    expect(caught).toBeInstanceOf(LlmError);
    expect(caught.kind).toBe('credits');
  });

  test('detects CORS vs offline/network on TypeError', async () => {
    let corsErr;
    try {
      await openAiCompatChat(
        {
          providerId: 'nvidia',
          providerName: 'NVIDIA NIM',
          baseUrl: 'https://integrate.api.nvidia.com/v1',
          modelsPath: '/models',
          secret: 'nvapi-TESTKEY000000',
        },
        {
          model: 'llama-3.3-70b',
          messages: [{ role: 'user', content: 'hi' }],
          isOnline: () => true,
          fetchImpl: async () => {
            throw new TypeError('Failed to fetch');
          },
          probeFetchImpl: async () => new Response('', { status: 200 }),
        }
      );
    } catch (e) {
      corsErr = e;
    }
    expect(corsErr).toBeInstanceOf(LlmError);
    expect(corsErr.kind).toBe('cors');

    let netErr;
    try {
      await openAiCompatChat(
        {
          providerId: 'nvidia',
          providerName: 'NVIDIA NIM',
          baseUrl: 'https://integrate.api.nvidia.com/v1',
          modelsPath: '/models',
          secret: 'nvapi-TESTKEY000000',
        },
        {
          model: 'llama-3.3-70b',
          messages: [{ role: 'user', content: 'hi' }],
          isOnline: () => true,
          fetchImpl: async () => {
            throw new TypeError('Failed to fetch');
          },
          probeFetchImpl: async () => {
            throw new TypeError('Failed to fetch');
          },
        }
      );
    } catch (e) {
      netErr = e;
    }
    expect(netErr).toBeInstanceOf(LlmError);
    expect(netErr.kind).toBe('network');
  });

  test('fetchOpenAiModels normalizes response', async () => {
    const models = await fetchOpenAiModels(
      {
        providerId: 'groq',
        providerName: 'Groq',
        baseUrl: 'https://api.groq.com/openai/v1',
        modelsPath: '/models',
        secret: 'gsk_TESTKEY000000',
      },
      {
        fetchImpl: async () => jsonResponse({ data: [{ id: 'llama-3.3-70b-versatile' }] }),
      }
    );
    expect(models.length).toBe(1);
    expect(models[0].id).toBe('llama-3.3-70b-versatile');
  });
});

describe('anthropic adapter', () => {
  test('sends required browser headers, splits system prompt, and joins text blocks', async () => {
    let seenHeaders;
    let seenBody;
    const res = await anthropicChat(
      {
        providerId: 'anthropic',
        providerName: 'Anthropic (Claude)',
        baseUrl: 'https://api.anthropic.com/v1',
        modelsPath: '/models',
        secret: 'sk-ant-TESTKEY0000',
      },
      {
        model: 'claude-sonnet-4-5',
        messages: [
          { role: 'system', content: 'Be brief.' },
          { role: 'user', content: 'Say hi' },
        ],
        fetchImpl: async (_url, init) => {
          seenHeaders = init?.headers;
          seenBody = JSON.parse(String(init?.body));
          return jsonResponse({
            stop_reason: 'end_turn',
            content: [
              { type: 'text', text: 'Part 1' },
              { type: 'thinking', thinking: 'ignored' },
              { type: 'text', text: 'Part 2' },
            ],
          });
        },
      }
    );
    expect(seenHeaders['x-api-key']).toBe('sk-ant-TESTKEY0000');
    expect(seenHeaders['anthropic-version']).toBe('2023-06-01');
    expect(seenHeaders['anthropic-dangerous-direct-browser-access']).toBe('true');
    expect(seenBody.system).toBe('Be brief.');
    expect(seenBody.messages).toEqual([{ role: 'user', content: 'Say hi' }]);
    expect(res.content).toBe('Part 1\nPart 2');
  });

  test('maps stop_reason max_tokens to truncated error', async () => {
    let err;
    try {
      await anthropicChat(
        {
          providerId: 'anthropic',
          providerName: 'Anthropic (Claude)',
          baseUrl: 'https://api.anthropic.com/v1',
          modelsPath: '/models',
          secret: 'sk-ant-TESTKEY0000',
        },
        {
          model: 'claude-sonnet-4-5',
          messages: [{ role: 'user', content: 'hi' }],
          fetchImpl: async () =>
            jsonResponse({
              stop_reason: 'max_tokens',
              content: [{ type: 'text', text: '{"cut":' }],
            }),
        }
      );
    } catch (e) {
      err = e;
    }
    expect(err).toBeInstanceOf(LlmError);
    expect(err.kind).toBe('truncated');
  });

  test('fetchAnthropicModels appends ?limit=1000', async () => {
    let seenUrl = '';
    const models = await fetchAnthropicModels(
      {
        providerId: 'anthropic',
        providerName: 'Anthropic (Claude)',
        baseUrl: 'https://api.anthropic.com/v1',
        modelsPath: '/models',
        secret: 'sk-ant-TESTKEY0000',
      },
      {
        fetchImpl: async (url) => {
          seenUrl = String(url);
          return jsonResponse({
            data: [{ id: 'claude-sonnet-4-5', display_name: 'Claude Sonnet 4.5' }],
          });
        },
      }
    );
    expect(seenUrl).toBe('https://api.anthropic.com/v1/models?limit=1000');
    expect(models[0].name).toBe('Claude Sonnet 4.5');
  });
});
