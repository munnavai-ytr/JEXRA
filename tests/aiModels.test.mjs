import { describe, expect, test } from 'bun:test';
import {
  defaultModelFor,
  groupModels,
  normalizeModels,
  stripGeminiPrefix,
} from '../lib/ai/models.ts';

describe('models normalization and grouping', () => {
  test('strips Gemini models/ prefix and flags non-chat models', () => {
    expect(stripGeminiPrefix('models/gemini-2.5-flash')).toBe('gemini-2.5-flash');
    const models = normalizeModels('gemini', {
      models: [
        { name: 'models/gemini-2.5-flash', displayName: 'Gemini 2.5 Flash' },
        { name: 'models/text-embedding-004' },
        { name: 'models/gemini-2.5-pro' },
      ],
    });
    expect(models.find((m) => m.id === 'gemini-2.5-flash')?.chat).toBe(true);
    expect(models.find((m) => m.id === 'text-embedding-004')?.chat).toBe(false);
    expect(defaultModelFor('gemini', models)).toBe('gemini-2.5-flash');
  });

  test('detects OpenRouter free models and converts per-token pricing to per-million', () => {
    const models = normalizeModels('openrouter', {
      data: [
        {
          id: 'google/gemini-2.5-flash:free',
          name: 'Gemini Free',
          context_length: 1000000,
          pricing: { prompt: '0', completion: '0' },
          architecture: { output_modalities: ['text'] },
        },
        {
          id: 'openai/gpt-4o-mini',
          name: 'GPT-4o Mini',
          pricing: { prompt: '0.00000015', completion: '0.0000006' },
        },
        {
          id: 'openai/dall-e-3',
          name: 'DALL-E 3',
          architecture: { output_modalities: ['image'] },
        },
      ],
    });
    expect(models.find((m) => m.id === 'google/gemini-2.5-flash:free')?.free).toBe(true);
    const paid = models.find((m) => m.id === 'openai/gpt-4o-mini');
    expect(paid?.priceIn).toBe(0.15);
    expect(paid?.priceOut).toBe(0.6);
    expect(models.find((m) => m.id === 'openai/dall-e-3')?.chat).toBe(false);
  });

  test('uses static fallback models for Perplexity when payload is empty', () => {
    const models = normalizeModels('perplexity', []);
    expect(models.map((m) => m.id)).toContain('sonar');
    expect(defaultModelFor('perplexity', models)).toBe('sonar');
  });

  test('groups and filters chat models by family, query, and free/fast', () => {
    const models = normalizeModels('openai', {
      data: [
        { id: 'gpt-4o-mini', created: 1700000200 },
        { id: 'gpt-4.1-mini', created: 1710000200 },
        { id: 'text-embedding-3-small', created: 1700000100 },
      ],
    });
    const groups = groupModels(models, { filter: 'all', showNonChat: false });
    expect(groups.flatMap((g) => g.models).some((m) => m.id.includes('embedding'))).toBe(false);
    expect(groups[0]?.family).toBe('GPT-4.1');

    const fastOnly = groupModels(models, { filter: 'fast', query: '4o' });
    expect(fastOnly.flatMap((g) => g.models).map((m) => m.id)).toEqual(['gpt-4o-mini']);
  });
});
