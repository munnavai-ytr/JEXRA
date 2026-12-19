import { describe, expect, test } from 'bun:test';
import { extractOrigin, isLocalhost, joinUrl, normalizeBaseUrl } from '../lib/ai/urlTools.ts';

describe('normalizeBaseUrl', () => {
  test('adds https:// when missing', () => {
    const res = normalizeBaseUrl('api.openai.com/v1');
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.baseUrl).toBe('https://api.openai.com/v1');
      expect(res.fixes.some((f) => f.includes('https://'))).toBe(true);
    }
  });

  test('strips /chat/completions, /messages, /models, trailing slashes, and quotes', () => {
    expect(normalizeBaseUrl(' "https://api.openai.com/v1/chat/completions/" ')).toMatchObject({
      ok: true,
      baseUrl: 'https://api.openai.com/v1',
    });
    expect(normalizeBaseUrl('https://api.anthropic.com/v1/messages/', 'anthropic')).toMatchObject({
      ok: true,
      baseUrl: 'https://api.anthropic.com/v1',
    });
    expect(normalizeBaseUrl('https://openrouter.ai/api/v1/models')).toMatchObject({
      ok: true,
      baseUrl: 'https://openrouter.ai/api/v1',
    });
  });

  test('strips query params, hash, and zero-width chars', () => {
    const res = normalizeBaseUrl('\u200Bhttps://example.com/v1?key=AIzaTESTKEY0000000000#foo');
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.baseUrl).toBe('https://example.com/v1');
      expect(res.fixes).toContain('Removed query parameters');
    }
  });

  test('adds /v1 for known hosts when omitted', () => {
    const res = normalizeBaseUrl('https://api.openai.com');
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.baseUrl).toBe('https://api.openai.com/v1');
      expect(res.fixes).toContain('Added /v1');
    }
  });

  test('allows http only on localhost with warning', () => {
    const ok = normalizeBaseUrl('http://localhost:11434/v1');
    expect(ok.ok).toBe(true);
    if (ok.ok) {
      expect(ok.baseUrl).toBe('http://localhost:11434/v1');
      expect(ok.warning).toBeTruthy();
    }
    const bad = normalizeBaseUrl('http://example.com/v1');
    expect(bad.ok).toBe(false);
  });

  test('rejects non-http schemes and embedded credentials', () => {
    expect(normalizeBaseUrl('javascript:alert(1)').ok).toBe(false);
    expect(normalizeBaseUrl('ftp://example.com/v1').ok).toBe(false);
    expect(normalizeBaseUrl('https://user:pass@example.com/v1').ok).toBe(false);
    expect(normalizeBaseUrl('').ok).toBe(false);
  });
});

describe('url helpers', () => {
  test('joinUrl avoids double slashes', () => {
    expect(joinUrl('https://api.openai.com/v1/', '/chat/completions')).toBe(
      'https://api.openai.com/v1/chat/completions'
    );
    expect(joinUrl('https://api.perplexity.ai', 'models')).toBe('https://api.perplexity.ai/models');
  });

  test('isLocalhost and extractOrigin', () => {
    expect(isLocalhost('http://localhost:11434/v1')).toBe(true);
    expect(isLocalhost('http://127.0.0.1:1234/v1')).toBe(true);
    expect(isLocalhost('https://api.openai.com/v1')).toBe(false);
    expect(extractOrigin('https://openrouter.ai/api/v1')).toBe('https://openrouter.ai');
    expect(extractOrigin('not-a-url')).toBeNull();
  });
});
