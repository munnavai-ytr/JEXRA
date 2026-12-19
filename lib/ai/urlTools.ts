import type { Protocol } from './types.ts';

export type NormalizeBaseUrlResult =
  | { ok: true; baseUrl: string; fixes: string[]; warning?: string }
  | { ok: false; reason: string };

const KNOWN_V1_HOSTS = new Set([
  'api.openai.com',
  'api.anthropic.com',
  'api.deepseek.com',
  'api.mistral.ai',
  'api.x.ai',
  'api.together.xyz',
  'api.cerebras.ai',
  'api.sambanova.ai',
  'router.huggingface.co',
  'api.moonshot.ai',
  'integrate.api.nvidia.com',
]);

const STRIP_SUFFIXES: readonly string[] = [
  '/chat/completions',
  '/completions',
  '/messages',
  '/models',
];

function stripZeroWidthAndQuotes(raw: string): string {
  return raw
    .replace(/[\u200B-\u200D\uFEFF]/g, '')
    .trim()
    .replace(/^["'`]+|["'`]+$/g, '')
    .trim();
}

export function isLocalhost(url: string): boolean {
  try {
    const parsed = new URL(url);
    const host = parsed.hostname.toLowerCase();
    return host === 'localhost' || host === '127.0.0.1' || host === '[::1]';
  } catch {
    return false;
  }
}

export function extractOrigin(baseUrl: string): string | null {
  try {
    const parsed = new URL(baseUrl);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return null;
    return parsed.origin;
  } catch {
    return null;
  }
}

export function joinUrl(base: string, path: string): string {
  const cleanBase = base.replace(/\/+$/, '');
  if (!path) return cleanBase;
  const cleanPath = path.startsWith('/') ? path : `/${path}`;
  return `${cleanBase}${cleanPath}`;
}

/**
 * Cleans and validates a user-entered provider base URL.
 * Never logs custom provider URLs.
 */
export function normalizeBaseUrl(
  input: string,
  protocol: Protocol = 'openai'
): NormalizeBaseUrlResult {
  const fixes: string[] = [];
  let cleaned = stripZeroWidthAndQuotes(input ?? '');
  if (!cleaned) {
    return { ok: false, reason: 'Enter a base URL (for example https://api.openai.com/v1).' };
  }

  // Reject schemes other than http/https
  const schemeMatch = /^([a-z][a-z0-9+.-]*):\/\//i.exec(cleaned);
  if (schemeMatch) {
    const scheme = schemeMatch[1].toLowerCase();
    if (scheme !== 'http' && scheme !== 'https') {
      return { ok: false, reason: 'Only https:// addresses are allowed.' };
    }
  } else {
    cleaned = `https://${cleaned}`;
    fixes.push('Added https://');
  }

  let parsed: URL;
  try {
    parsed = new URL(cleaned);
  } catch {
    return { ok: false, reason: 'That does not look like a valid web address.' };
  }

  if (parsed.username || parsed.password) {
    return { ok: false, reason: 'Do not include usernames or passwords in the URL.' };
  }

  const host = parsed.hostname.toLowerCase();
  const local = host === 'localhost' || host === '127.0.0.1' || host === '[::1]';
  let warning: string | undefined;

  if (parsed.protocol === 'http:') {
    if (!local) {
      return {
        ok: false,
        reason: 'Use https:// for online providers (http:// is only allowed for localhost).',
      };
    }
    warning = 'Localhost only works on this device.';
  } else if (parsed.protocol !== 'https:') {
    return { ok: false, reason: 'Only https:// addresses are allowed.' };
  }

  if (parsed.search || parsed.hash) {
    parsed.search = '';
    parsed.hash = '';
    fixes.push('Removed query parameters');
  }

  let pathname = parsed.pathname.replace(/\/+$/, '');
  for (const suffix of STRIP_SUFFIXES) {
    if (pathname.toLowerCase().endsWith(suffix)) {
      pathname = pathname.slice(0, pathname.length - suffix.length).replace(/\/+$/, '');
      fixes.push(`Removed ${suffix}`);
      break;
    }
  }

  if (!pathname || pathname === '/') {
    if (KNOWN_V1_HOSTS.has(host) || (protocol === 'openai' && host === 'api.openai.com')) {
      pathname = '/v1';
      fixes.push('Added /v1');
    } else if (host !== 'api.perplexity.ai') {
      pathname = '';
      fixes.push('Tip: most providers end with /v1');
    } else {
      pathname = '';
    }
  }

  const baseUrl = `${parsed.origin}${pathname}`.replace(/\/+$/, '');
  return {
    ok: true,
    baseUrl,
    fixes,
    ...(warning ? { warning } : {}),
  };
}
