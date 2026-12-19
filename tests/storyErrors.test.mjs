import { describe, expect, test } from 'bun:test';
import { mapLlmErrorToMessage } from '../lib/story/errors.ts';

describe('mapLlmErrorToMessage', () => {
  test('uses providerName across error messages', () => {
    const auth = mapLlmErrorToMessage('auth', { providerName: 'Google Gemini' });
    expect(auth.message).toContain('Google Gemini');
    expect(auth.message).not.toContain('OpenRouter');

    const credits = mapLlmErrorToMessage('credits', { providerName: 'OpenAI (ChatGPT)' });
    expect(credits.message).toContain('OpenAI (ChatGPT)');

    const rate = mapLlmErrorToMessage('rate', { providerName: 'Groq' });
    expect(rate.message).toContain('Groq');
  });

  test('maps cors errors as non-retryable and suggests another provider', () => {
    const cors = mapLlmErrorToMessage('cors', { providerName: 'NVIDIA NIM' });
    expect(cors.kind).toBe('cors');
    expect(cors.canRetry).toBe(false);
    expect(cors.suggestChangeKey).toBe(true);
    expect(cors.message).toContain('NVIDIA NIM');
    expect(cors.message).toContain('OpenRouter');
  });

  test('redacts all provider key formats in unknown error details', () => {
    const unk = mapLlmErrorToMessage('unknown', {
      detail: 'bad gsk_TESTKEY000000 sk-ant-TESTKEY0000 xai-TESTKEY000000 nvapi-TESTKEY000000',
    });
    expect(unk.message).not.toContain('gsk_TESTKEY000000');
    expect(unk.message).not.toContain('sk-ant-TESTKEY0000');
    expect(unk.message).not.toContain('xai-TESTKEY000000');
    expect(unk.message).not.toContain('nvapi-TESTKEY000000');
  });

  test('maps every standard kind cleanly', () => {
    const kinds = ['auth', 'credits', 'rate', 'cors', 'model', 'network', 'timeout', 'server', 'truncated', 'parse', 'empty', 'abort', 'unknown'];
    for (const k of kinds) {
      const m = mapLlmErrorToMessage(k);
      expect(m.title.length).toBeGreaterThan(0);
      expect(m.message.length).toBeGreaterThan(0);
    }
  });
});
