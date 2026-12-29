export type CustomApiFormat = 'openai' | 'anthropic' | 'gemini';

export type CustomAuthType =
  | 'bearer'
  | 'x-api-key'
  | 'api-key'
  | 'x-goog-api-key'
  | 'header'
  | 'query';

export interface CustomKeyValueEntry {
  name: string;
  value: string;
}

export interface CustomProviderConfig {
  apiFormat?: CustomApiFormat;
  authType?: CustomAuthType;
  authHeaderName?: string;
  authPrefix?: string;
  authQueryParam?: string;
  extraHeaders?: CustomKeyValueEntry[];
  queryParams?: CustomKeyValueEntry[];
  chatPath?: string;
  modelsPath?: string;
  modelId?: string;
}

export interface ProviderDef {
  id: string;
  name: string;
  baseUrl: string;
  keyHint: string;
  docsUrl: string;
  authStyle: 'bearer';
  modelsPath: '/models';
  chatPath: '/chat/completions';
  supportsStream: boolean;
  note?: string;
}

export type ResolvedProvider =
  | ProviderDef
  | { id?: string; baseUrl: string; custom?: CustomProviderConfig };

export const CUSTOM_PROVIDER_ID = 'custom';

export const CUSTOM_BASE_URL_HELPERS: Record<CustomApiFormat, string> = {
  openai:
    'Paste the address that ends with /v1 — e.g. https://example.com/v1. We add /chat/completions ourselves.',
  anthropic:
    'Paste the address that ends with /v1 — e.g. https://api.anthropic.com/v1. We add /messages ourselves.',
  gemini:
    'Paste the address ending with /v1beta — e.g. https://generativelanguage.googleapis.com/v1beta.',
};

export const CUSTOM_BASE_URL_HELPER = CUSTOM_BASE_URL_HELPERS.openai;

export const MAX_CUSTOM_BASE_URL_LENGTH = 200;

export const PROVIDERS: readonly ProviderDef[] = [
  {
    id: 'gemini',
    name: 'Google Gemini',
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai',
    keyHint: 'Starts with AIza',
    docsUrl: 'https://aistudio.google.com/apikey',
    authStyle: 'bearer',
    modelsPath: '/models',
    chatPath: '/chat/completions',
    supportsStream: true,
    note: 'OpenAI-compatible endpoint with strong multimodal and free-tier options.',
  },
  {
    id: 'openrouter',
    name: 'OpenRouter',
    baseUrl: 'https://openrouter.ai/api/v1',
    keyHint: 'Starts with sk-or-',
    docsUrl: 'https://openrouter.ai/keys',
    authStyle: 'bearer',
    modelsPath: '/models',
    chatPath: '/chat/completions',
    supportsStream: true,
    note: 'One key for many free and paid models.',
  },
  {
    id: 'openai',
    name: 'OpenAI',
    baseUrl: 'https://api.openai.com/v1',
    keyHint: 'Starts with sk-',
    docsUrl: 'https://platform.openai.com/api-keys',
    authStyle: 'bearer',
    modelsPath: '/models',
    chatPath: '/chat/completions',
    supportsStream: true,
  },
  {
    id: 'groq',
    name: 'Groq',
    baseUrl: 'https://api.groq.com/openai/v1',
    keyHint: 'Starts with gsk_',
    docsUrl: 'https://console.groq.com/keys',
    authStyle: 'bearer',
    modelsPath: '/models',
    chatPath: '/chat/completions',
    supportsStream: true,
    note: 'Very fast responses with free-tier rate limits.',
  },
  {
    id: 'deepseek',
    name: 'DeepSeek',
    baseUrl: 'https://api.deepseek.com',
    keyHint: 'Starts with sk-',
    docsUrl: 'https://platform.deepseek.com/api_keys',
    authStyle: 'bearer',
    modelsPath: '/models',
    chatPath: '/chat/completions',
    supportsStream: true,
  },
  {
    id: 'mistral',
    name: 'Mistral',
    baseUrl: 'https://api.mistral.ai/v1',
    keyHint: 'From Mistral console',
    docsUrl: 'https://console.mistral.ai/api-keys',
    authStyle: 'bearer',
    modelsPath: '/models',
    chatPath: '/chat/completions',
    supportsStream: true,
  },
  {
    id: 'xai',
    name: 'xAI',
    baseUrl: 'https://api.x.ai/v1',
    keyHint: 'Starts with xai-',
    docsUrl: 'https://console.x.ai',
    authStyle: 'bearer',
    modelsPath: '/models',
    chatPath: '/chat/completions',
    supportsStream: true,
  },
  {
    id: CUSTOM_PROVIDER_ID,
    name: 'Custom',
    baseUrl: '',
    keyHint: 'Depends on your provider',
    docsUrl: 'https://platform.openai.com/docs/api-reference/chat',
    authStyle: 'bearer',
    modelsPath: '/models',
    chatPath: '/chat/completions',
    supportsStream: true,
    note: 'Connect OpenAI-style, Anthropic, Gemini, Azure, or local endpoints.',
  },
];

const JSON_MODE_PROVIDER_IDS = new Set([
  'openai',
  'gemini',
  'groq',
  'deepseek',
  'mistral',
  'xai',
  'openrouter',
]);

const JSON_MODE_HOSTNAMES = new Set([
  'api.openai.com',
  'generativelanguage.googleapis.com',
  'api.groq.com',
  'api.deepseek.com',
  'api.mistral.ai',
  'api.x.ai',
  'openrouter.ai',
]);

export function getProviderById(id: string | null | undefined): ProviderDef | undefined {
  if (!id) return undefined;
  return PROVIDERS.find((p) => p.id === id);
}

export function getBaseUrlHost(baseUrl: string): string {
  if (!baseUrl) return '';
  try {
    return new URL(baseUrl).host.toLowerCase();
  } catch {
    return '';
  }
}

export function filterProviders(
  query: string,
  list: readonly ProviderDef[] = PROVIDERS
): ProviderDef[] {
  const q = query.trim().toLowerCase();
  const ordered = [
    ...list.filter((p) => p.id !== CUSTOM_PROVIDER_ID),
    ...list.filter((p) => p.id === CUSTOM_PROVIDER_ID),
  ];
  if (!q) return ordered;
  return ordered.filter((p) => {
    const host = getBaseUrlHost(p.baseUrl);
    return (
      p.name.toLowerCase().includes(q) ||
      p.id.toLowerCase().includes(q) ||
      host.includes(q)
    );
  });
}

export type BaseUrlValidationResult =
  | { ok: true; url: string }
  | { ok: false; error: string };

function stripKnownChatSuffix(pathname: string, apiFormat: CustomApiFormat): string {
  let clean = pathname.replace(/\/+$/, '');
  if (clean.toLowerCase().endsWith('/chat/completions')) {
    clean = clean.slice(0, -'/chat/completions'.length).replace(/\/+$/, '');
  } else if (apiFormat === 'anthropic' && clean.toLowerCase().endsWith('/messages')) {
    clean = clean.slice(0, -'/messages'.length).replace(/\/+$/, '');
  }
  return clean;
}

export function validateCustomBaseUrl(
  rawInput: string,
  apiFormat: CustomApiFormat = 'openai'
): BaseUrlValidationResult {
  if (typeof rawInput !== 'string') {
    return { ok: false, error: 'Enter a valid base URL.' };
  }

  const trimmed = rawInput.trim();
  if (!trimmed) {
    return { ok: false, error: 'Enter the provider base URL.' };
  }

  if (trimmed.length > MAX_CUSTOM_BASE_URL_LENGTH) {
    return {
      ok: false,
      error: `URL must be ${MAX_CUSTOM_BASE_URL_LENGTH} characters or shorter.`,
    };
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return {
      ok: false,
      error: 'Enter a full URL starting with https:// (for example https://example.com/v1).',
    };
  }

  if (parsed.username || parsed.password) {
    return {
      ok: false,
      error: 'Do not include a username or password in the URL.',
    };
  }

  const hostname = parsed.hostname.toLowerCase();
  const isLocalDev = hostname === 'localhost' || hostname === '127.0.0.1';

  if (parsed.protocol === 'http:') {
    if (!isLocalDev) {
      return {
        ok: false,
        error: 'Only https:// URLs are allowed (http:// is allowed only for localhost or 127.0.0.1).',
      };
    }
  } else if (parsed.protocol !== 'https:') {
    return {
      ok: false,
      error: 'Only https:// URLs are allowed.',
    };
  }

  if (!hostname) {
    return { ok: false, error: 'Enter a valid host name.' };
  }

  if (parsed.search || parsed.hash) {
    return {
      ok: false,
      error: 'Remove query parameters or #fragments from the base URL.',
    };
  }

  const pathname = stripKnownChatSuffix(parsed.pathname, apiFormat);

  const normalized = `${parsed.origin}${pathname}`;
  if (normalized.length > MAX_CUSTOM_BASE_URL_LENGTH) {
    return {
      ok: false,
      error: `URL must be ${MAX_CUSTOM_BASE_URL_LENGTH} characters or shorter.`,
    };
  }

  return { ok: true, url: normalized };
}

export function normalizeBaseUrl(
  rawUrl: string,
  apiFormat: CustomApiFormat = 'openai'
): string {
  const trimmed = rawUrl.trim().replace(/\/+$/, '');
  if (!trimmed) return '';
  const lower = trimmed.toLowerCase();
  if (lower.endsWith('/chat/completions')) {
    return trimmed.slice(0, -'/chat/completions'.length).replace(/\/+$/, '');
  }
  if (apiFormat === 'anthropic' && lower.endsWith('/messages')) {
    return trimmed.slice(0, -'/messages'.length).replace(/\/+$/, '');
  }
  return trimmed;
}

export function supportsJsonModeForProvider(provider: ResolvedProvider): boolean {
  if ('custom' in provider && provider.custom?.apiFormat && provider.custom.apiFormat !== 'openai') {
    return false;
  }
  if ('id' in provider && provider.id && JSON_MODE_PROVIDER_IDS.has(provider.id)) {
    return true;
  }
  const host = getBaseUrlHost(provider.baseUrl).split(':')[0];
  return JSON_MODE_HOSTNAMES.has(host);
}
