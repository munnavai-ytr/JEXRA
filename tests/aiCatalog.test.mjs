import { describe, expect, test } from 'bun:test';
import { catalogSearch, getPopularProviders, getProvider, PROVIDERS } from '../lib/ai/providers.ts';

describe('provider catalog', () => {
  test('contains core providers and unique IDs', () => {
    const ids = PROVIDERS.map((p) => p.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const req of ['gemini', 'openai', 'anthropic', 'openrouter', 'groq', 'deepseek', 'custom']) {
      expect(ids).toContain(req);
    }
    expect(getPopularProviders().length).toBe(6);
  });

  test('searches aliases in English and Bangla', () => {
    expect(catalogSearch('chatgpt')[0]?.id).toBe('openai');
    expect(catalogSearch('claude')[0]?.id).toBe('anthropic');
    expect(catalogSearch('ai studio')[0]?.id).toBe('gemini');
    expect(catalogSearch('জেমিনি')[0]?.id).toBe('gemini');
    expect(catalogSearch('চ্যাটজিপিটি')[0]?.id).toBe('openai');
    expect(catalogSearch('ক্লড')[0]?.id).toBe('anthropic');
    expect(catalogSearch('ollama')[0]?.id).toBe('custom');
  });

  test('supports fuzzy Levenshtein<=1 search for typos', () => {
    expect(catalogSearch('opnrouter').some((p) => p.id === 'openrouter')).toBe(true);
    expect(catalogSearch('anthrpic').some((p) => p.id === 'anthropic')).toBe(true);
    expect(catalogSearch('gmini').some((p) => p.id === 'gemini')).toBe(true);
  });

  test('getProvider falls back to custom for unknown ID', () => {
    expect(getProvider('nonexistent-id').id).toBe('custom');
  });

  test('empty search lists popular providers first', () => {
    const top6 = catalogSearch('').slice(0, 6).map((p) => p.id);
    expect(top6).toEqual(['gemini', 'openai', 'anthropic', 'openrouter', 'groq', 'deepseek']);
  });
});
