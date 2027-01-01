import type {
  CustomApiFormat,
  CustomAuthType,
  CustomKeyValueEntry,
  CustomProviderConfig,
} from './providers';
import {
  ChatRequest,
  ChatResult,
  isBlockedFinishReason,
  isTruncatedFinishReason,
  LlmError,
  mapHttpErrorToLlmError,
  scrubSecret,
} from './types';

export const ANTHROPIC_API_VERSION = '2023-06-01';
export const MAX_CUSTOM_EXTRA_ITEMS = 5;
export const FORBIDDEN_SECRET_MESSAGE = 'Do not put secrets here';

const VALID_FORMATS = new Set<CustomApiFormat>(['openai', 'anthropic', 'gemini']);
const VALID_AUTH_TYPES = new Set<CustomAuthType>([
  'bearer',
  'x-api-key',
  'api-key',
  'x-goog-api-key',
  'header',
  'query',
]);

const FORBIDDEN_EXTRA_NAMES = new Set([
  'authorization',
  'proxy-authorization',
  'x-api-key',
  'api-key',
  'api_key',
  'x-goog-api-key',
  'cookie',
  'set-cookie',
]);

const SECRET_VALUE_PATTERN =
  /^(?:Bearer\s+\S+|sk-(?:or-|proj-|ant-)?[A-Za-z0-9_-]{8,}|AIza[A-Za-z0-9_-]{8,}|gsk_[A-Za-z0-9_-]{8,}|xai-[A-Za-z0-9_-]{8,}|gh[pous]_[A-Za-z0-9_-]{8,}|github_pat_[A-Za-z0-9_-]{8,})/i;

const HTTP_HEADER_NAME_PATTERN = /^[!#$%&'*+\-.^_`|~0-9A-Za-z]+$/;

export function resolveCustomFormat(custom?: CustomProviderConfig): CustomApiFormat {
  if (custom?.apiFormat && VALID_FORMATS.has(custom.apiFormat)) {
    return custom.apiFormat;
  }
  return 'openai';
}

export function defaultAuthTypeForFormat(format: CustomApiFormat): CustomAuthType {
  if (format === 'anthropic') return 'x-api-key';
  if (format === 'gemini') return 'x-goog-api-key';
  return 'bearer';
}

export function resolveCustomAuthType(custom?: CustomProviderConfig): CustomAuthType {
  if (custom?.authType && VALID_AUTH_TYPES.has(custom.authType)) {
    return custom.authType;
  }
  return defaultAuthTypeForFormat(resolveCustomFormat(custom));
}

export function defaultChatPathForFormat(format: CustomApiFormat): string {
  if (format === 'anthropic') return '/messages';
  if (format === 'gemini') return '/models/{model}:generateContent';
  return '/chat/completions';
}

export function defaultModelsPathForFormat(_format: CustomApiFormat): string {
  return '/models';
}

export function isForbiddenExtraName(name: string): boolean {
  const clean = name.trim().toLowerCase();
  if (!clean) return false;
  return FORBIDDEN_EXTRA_NAMES.has(clean);
}

export function looksLikeSecretValue(value: string, apiKey?: string): boolean {
  const trimmed = value.trim();
  if (!trimmed) return false;
  if (apiKey && apiKey.trim().length >= 4 && trimmed.includes(apiKey.trim())) {
    return true;
  }
  return SECRET_VALUE_PATTERN.test(trimmed);
}

function cleanEntries(
  raw: unknown,
  isHeader: boolean
): CustomKeyValueEntry[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const out: CustomKeyValueEntry[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const rec = item as Record<string, unknown>;
    const name = typeof rec.name === 'string' ? rec.name.trim() : '';
    const value = typeof rec.value === 'string' ? rec.value.trim() : '';
    if (!name) continue;
    if (isForbiddenExtraName(name) || looksLikeSecretValue(value)) continue;
    if (isHeader && (!HTTP_HEADER_NAME_PATTERN.test(name) || /[\r\n]/.test(value))) continue;
    if (!isHeader && (/[?&#=\r\n]/.test(name) || /[\r\n]/.test(value))) continue;
    out.push({ name: name.slice(0, 80), value: value.slice(0, 240) });
    if (out.length >= MAX_CUSTOM_EXTRA_ITEMS) break;
  }
  return out.length > 0 ? out : undefined;
}

function cleanPath(raw: unknown): string | undefined {
  if (typeof raw !== 'string') return undefined;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 160) return undefined;
  if (/[\r\n#]/.test(trimmed) || /^https?:\/\//i.test(trimmed) || trimmed.includes('..')) {
    return undefined;
  }
  return trimmed.startsWith('/') ? trimmed : `/${trimmed}`;
}

export function sanitizeCustomConfig(raw: unknown): CustomProviderConfig | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const obj = raw as Record<string, unknown>;
  const out: CustomProviderConfig = {};

  if (typeof obj.apiFormat === 'string' && VALID_FORMATS.has(obj.apiFormat as CustomApiFormat)) {
    out.apiFormat = obj.apiFormat as CustomApiFormat;
  }
  if (typeof obj.authType === 'string' && VALID_AUTH_TYPES.has(obj.authType as CustomAuthType)) {
    out.authType = obj.authType as CustomAuthType;
  }
  if (typeof obj.authHeaderName === 'string') {
    const h = obj.authHeaderName.trim();
    if (h && HTTP_HEADER_NAME_PATTERN.test(h) && h.length <= 80) {
      out.authHeaderName = h;
    }
  }
  if (typeof obj.authPrefix === 'string' && !/[\r\n]/.test(obj.authPrefix)) {
    const p = obj.authPrefix.slice(0, 40);
    if (p.trim()) out.authPrefix = p;
  }
  if (typeof obj.authQueryParam === 'string') {
    const q = obj.authQueryParam.trim();
    if (q && !/[?&#=\r\n\s]/.test(q) && q.length <= 80) {
      out.authQueryParam = q;
    }
  }

  const extraHeaders = cleanEntries(obj.extraHeaders, true);
  if (extraHeaders) out.extraHeaders = extraHeaders;

  const queryParams = cleanEntries(obj.queryParams, false);
  if (queryParams) out.queryParams = queryParams;

  const chatPath = cleanPath(obj.chatPath);
  if (chatPath) out.chatPath = chatPath;

  const modelsPath = cleanPath(obj.modelsPath);
  if (modelsPath) out.modelsPath = modelsPath;

  if (typeof obj.modelId === 'string') {
    const m = obj.modelId.trim();
    if (m && m.length <= 160 && !/[\r\n]/.test(m)) {
      out.modelId = m;
    }
  }

  return Object.keys(out).length > 0 ? out : undefined;
}

export type CustomConfigValidationResult =
  | { ok: true; config: CustomProviderConfig }
  | { ok: false; error: string; section: 'basic' | 'advanced' };

export function validateCustomConfig(
  input: CustomProviderConfig,
  apiKey?: string
): CustomConfigValidationResult {
  const apiFormat = resolveCustomFormat(input);
  const authType = resolveCustomAuthType({ ...input, apiFormat });

  const out: CustomProviderConfig = {
    apiFormat,
    authType,
  };

  if (authType === 'header') {
    const hName = (input.authHeaderName ?? '').trim();
    if (!hName) {
      return { ok: false, error: 'Enter a header name for custom authentication.', section: 'advanced' };
    }
    if (!HTTP_HEADER_NAME_PATTERN.test(hName) || hName.length > 80) {
      return { ok: false, error: 'Enter a valid HTTP header name.', section: 'advanced' };
    }
    out.authHeaderName = hName;
    if (typeof input.authPrefix === 'string' && input.authPrefix.trim()) {
      if (/[\r\n]/.test(input.authPrefix)) {
        return { ok: false, error: 'Header prefix contains invalid characters.', section: 'advanced' };
      }
      out.authPrefix = input.authPrefix.slice(0, 40);
    }
  } else if (authType === 'query') {
    const qParam = (input.authQueryParam ?? '').trim();
    if (!qParam) {
      return { ok: false, error: 'Enter a query parameter name for authentication.', section: 'advanced' };
    }
    if (/[?&#=\r\n\s]/.test(qParam) || qParam.length > 80) {
      return { ok: false, error: 'Enter a valid query parameter name.', section: 'advanced' };
    }
    out.authQueryParam = qParam;
  }

  if (input.extraHeaders && input.extraHeaders.length > 0) {
    if (input.extraHeaders.length > MAX_CUSTOM_EXTRA_ITEMS) {
      return {
        ok: false,
        error: `You can add at most ${MAX_CUSTOM_EXTRA_ITEMS} extra headers.`,
        section: 'advanced',
      };
    }
    const headers: CustomKeyValueEntry[] = [];
    for (const row of input.extraHeaders) {
      const name = row.name.trim();
      const value = row.value.trim();
      if (!name && !value) continue;
      if (!name) {
        return { ok: false, error: 'Enter a name for each extra header.', section: 'advanced' };
      }
      if (isForbiddenExtraName(name) || looksLikeSecretValue(value, apiKey)) {
        return { ok: false, error: FORBIDDEN_SECRET_MESSAGE, section: 'advanced' };
      }
      if (!HTTP_HEADER_NAME_PATTERN.test(name) || /[\r\n]/.test(value)) {
        return { ok: false, error: `Invalid header "${name}".`, section: 'advanced' };
      }
      headers.push({ name: name.slice(0, 80), value: value.slice(0, 240) });
    }
    if (headers.length > 0) out.extraHeaders = headers;
  }

  if (input.queryParams && input.queryParams.length > 0) {
    if (input.queryParams.length > MAX_CUSTOM_EXTRA_ITEMS) {
      return {
        ok: false,
        error: `You can add at most ${MAX_CUSTOM_EXTRA_ITEMS} query parameters.`,
        section: 'advanced',
      };
    }
    const params: CustomKeyValueEntry[] = [];
    for (const row of input.queryParams) {
      const name = row.name.trim();
      const value = row.value.trim();
      if (!name && !value) continue;
      if (!name) {
        return { ok: false, error: 'Enter a name for each query parameter.', section: 'advanced' };
      }
      if (isForbiddenExtraName(name) || looksLikeSecretValue(value, apiKey)) {
        return { ok: false, error: FORBIDDEN_SECRET_MESSAGE, section: 'advanced' };
      }
      if (/[?&#=\r\n]/.test(name) || /[\r\n]/.test(value)) {
        return { ok: false, error: `Invalid query parameter "${name}".`, section: 'advanced' };
      }
      params.push({ name: name.slice(0, 80), value: value.slice(0, 240) });
    }
    if (params.length > 0) out.queryParams = params;
  }

  if (typeof input.chatPath === 'string' && input.chatPath.trim()) {
    const cleaned = cleanPath(input.chatPath);
    if (!cleaned) {
      return { ok: false, error: 'Enter a valid chat path starting with /.', section: 'advanced' };
    }
    out.chatPath = cleaned;
  }

  if (typeof input.modelsPath === 'string' && input.modelsPath.trim()) {
    const cleaned = cleanPath(input.modelsPath);
    if (!cleaned) {
      return { ok: false, error: 'Enter a valid models path starting with /.', section: 'advanced' };
    }
    out.modelsPath = cleaned;
  }

  if (typeof input.modelId === 'string' && input.modelId.trim()) {
    const m = input.modelId.trim();
    if (/[\r\n]/.test(m) || m.length > 160) {
      return { ok: false, error: 'Enter a valid model ID.', section: 'basic' };
    }
    out.modelId = m;
  }

  return { ok: true, config: out };
}

export function buildCustomUrl(options: {
  baseUrl: string;
  path: string;
  authType: CustomAuthType;
  authQueryParam?: string;
  apiKey: string;
  queryParams?: readonly CustomKeyValueEntry[];
  extraQuery?: Record<string, string>;
}): string {
  const cleanBase = options.baseUrl.trim().replace(/\/+$/, '');
  const rawPath = options.path.trim() || '/';
  const normalizedPath = rawPath.startsWith('/') ? rawPath : `/${rawPath}`;
  const qIndex = normalizedPath.indexOf('?');
  const pathname = qIndex >= 0 ? normalizedPath.slice(0, qIndex) : normalizedPath;
  const searchPart = qIndex >= 0 ? normalizedPath.slice(qIndex + 1) : '';

  const params = new URLSearchParams(searchPart);
  if (options.extraQuery) {
    for (const [k, v] of Object.entries(options.extraQuery)) {
      if (k && !params.has(k)) {
        params.set(k, v);
      }
    }
  }
  if (options.queryParams) {
    for (const entry of options.queryParams.slice(0, MAX_CUSTOM_EXTRA_ITEMS)) {
      const name = entry.name.trim();
      const value = entry.value.trim();
      if (!name || isForbiddenExtraName(name) || looksLikeSecretValue(value)) continue;
      params.set(name, value);
    }
  }
  if (options.authType === 'query') {
    const paramName = (options.authQueryParam || '').trim() || 'key';
    params.set(paramName, options.apiKey);
  }

  const queryStr = params.toString();
  return queryStr ? `${cleanBase}${pathname}?${queryStr}` : `${cleanBase}${pathname}`;
}

export function buildCustomHeaders(options: {
  apiFormat: CustomApiFormat;
  authType: CustomAuthType;
  authHeaderName?: string;
  authPrefix?: string;
  apiKey: string;
  extraHeaders?: readonly CustomKeyValueEntry[];
  baseHeaders?: Record<string, string>;
}): Record<string, string> {
  const headers: Record<string, string> = {};

  if (options.apiFormat === 'anthropic') {
    headers['anthropic-version'] = ANTHROPIC_API_VERSION;
    headers['anthropic-dangerous-direct-browser-access'] = 'true';
  }

  if (options.baseHeaders) {
    for (const [k, v] of Object.entries(options.baseHeaders)) {
      headers[k] = v;
    }
  }

  if (options.extraHeaders) {
    for (const entry of options.extraHeaders.slice(0, MAX_CUSTOM_EXTRA_ITEMS)) {
      const name = entry.name.trim();
      const value = entry.value.trim();
      if (
        !name ||
        isForbiddenExtraName(name) ||
        looksLikeSecretValue(value) ||
        !HTTP_HEADER_NAME_PATTERN.test(name) ||
        /[\r\n]/.test(value)
      ) {
        continue;
      }
      headers[name] = value;
    }
  }

  switch (options.authType) {
    case 'bearer':
      headers.Authorization = `Bearer ${options.apiKey}`;
      break;
    case 'x-api-key':
      headers['x-api-key'] = options.apiKey;
      break;
    case 'api-key':
      headers['api-key'] = options.apiKey;
      break;
    case 'x-goog-api-key':
      headers['x-goog-api-key'] = options.apiKey;
      break;
    case 'header': {
      const name = (options.authHeaderName || '').trim() || 'Authorization';
      const prefix = options.authPrefix ?? '';
      let formatted = options.apiKey;
      if (prefix.length > 0) {
        formatted = /\s$/.test(prefix)
          ? `${prefix}${options.apiKey}`
          : `${prefix} ${options.apiKey}`;
      }
      headers[name] = formatted;
      break;
    }
    case 'query':
      break;
  }

  return headers;
}

export function resolveChatPathAndQuery(
  format: CustomApiFormat,
  model: string,
  wantsStream: boolean,
  customChatPath?: string
): { path: string; extraQuery?: Record<string, string> } {
  if (format === 'openai') {
    return { path: customChatPath?.trim() || '/chat/completions' };
  }
  if (format === 'anthropic') {
    return { path: customChatPath?.trim() || '/messages' };
  }

  const cleanModel = encodeURIComponent(model.replace(/^models\//i, '').trim());
  const action = wantsStream ? 'streamGenerateContent' : 'generateContent';
  if (customChatPath?.trim()) {
    let resolved = customChatPath.trim().replace(/\{model\}/g, cleanModel);
    if (wantsStream && resolved.includes(':generateContent')) {
      resolved = resolved.replace(':generateContent', ':streamGenerateContent');
    }
    const extraQuery =
      wantsStream && resolved.includes('streamGenerateContent') && !resolved.includes('alt=')
        ? { alt: 'sse' }
        : undefined;
    return { path: resolved, extraQuery };
  }
  return {
    path: `/models/${cleanModel}:${action}`,
    ...(wantsStream ? { extraQuery: { alt: 'sse' } } : {}),
  };
}

export interface ChatBodyFlags {
  includeJsonMode: boolean;
  includeReasoningEffort: boolean;
  useMaxCompletionTokens: boolean;
  omitTemperature: boolean;
  maxTokensToSend: number;
  wantsStream: boolean;
  includeThoughts?: boolean;
}

export function buildChatRequestBody(
  format: CustomApiFormat,
  req: ChatRequest,
  flags: ChatBodyFlags
): Record<string, unknown> {
  if (format === 'openai') {
    const body: Record<string, unknown> = {
      model: req.model,
      messages: req.messages,
    };
    if (flags.useMaxCompletionTokens) {
      body.max_completion_tokens = flags.maxTokensToSend;
    } else {
      body.max_tokens = flags.maxTokensToSend;
    }
    if (req.temperature !== undefined && !flags.omitTemperature) {
      body.temperature = req.temperature;
    }
    if (flags.wantsStream) {
      body.stream = true;
    }
    if (flags.includeJsonMode) {
      body.response_format = { type: 'json_object' };
    }
    if (flags.includeReasoningEffort) {
      body.reasoning_effort = 'low';
    }
    return body;
  }

  const systemParts: string[] = [];
  const nonSystem: Array<{ role: 'user' | 'assistant'; content: string }> = [];
  for (const m of req.messages) {
    if (m.role === 'system') {
      if (m.content.trim()) systemParts.push(m.content);
    } else {
      nonSystem.push({ role: m.role, content: m.content });
    }
  }
  const systemText = systemParts.join('\n\n');

  if (format === 'anthropic') {
    const messages =
      nonSystem.length > 0
        ? nonSystem
        : systemText
          ? [{ role: 'user' as const, content: systemText }]
          : [];
    const effectiveSystem = nonSystem.length > 0 ? systemText : '';

    const body: Record<string, unknown> = {
      model: req.model,
      max_tokens: flags.maxTokensToSend,
      messages,
    };
    if (effectiveSystem) {
      body.system = effectiveSystem;
    }
    if (req.temperature !== undefined && !flags.omitTemperature) {
      body.temperature = req.temperature;
    }
    if (flags.wantsStream) {
      body.stream = true;
    }
    return body;
  }

  // Gemini native generateContent format
  const rawContents =
    nonSystem.length > 0
      ? nonSystem
      : systemText
        ? [{ role: 'user' as const, content: systemText }]
        : [];
  const effectiveSystem = nonSystem.length > 0 ? systemText : '';

  const generationConfig: Record<string, unknown> = {
    maxOutputTokens: flags.maxTokensToSend,
  };
  if (req.temperature !== undefined && !flags.omitTemperature) {
    generationConfig.temperature = req.temperature;
  }
  if (flags.includeThoughts && flags.wantsStream) {
    generationConfig.thinkingConfig = { includeThoughts: true };
  }

  const body: Record<string, unknown> = {
    contents: rawContents.map((m) => ({
      role: m.role === 'assistant' ? 'model' : 'user',
      parts: [{ text: m.content }],
    })),
    generationConfig,
  };
  if (effectiveSystem) {
    body.systemInstruction = {
      parts: [{ text: effectiveSystem }],
    };
  }
  return body;
}

function toFiniteNumber(val: unknown): number | undefined {
  if (typeof val === 'number' && Number.isFinite(val)) return val;
  if (typeof val === 'string' && val.trim()) {
    const n = Number(val);
    if (Number.isFinite(n)) return n;
  }
  return undefined;
}

function extractInlineErrorStatus(obj: Record<string, unknown>): number {
  const err = obj.error;
  if (err && typeof err === 'object') {
    const rec = err as Record<string, unknown>;
    const code = rec.code;
    if (typeof code === 'number' && code >= 400 && code <= 599) {
      return code;
    }
    if (typeof code === 'string') {
      const n = Number(code);
      if (Number.isFinite(n) && n >= 400 && n <= 599) return n;
    }
    if (rec.type === 'overloaded_error') return 529;
    if (rec.type === 'authentication_error') return 401;
    if (rec.type === 'permission_error') return 403;
    if (rec.type === 'rate_limit_error') return 429;
    if (rec.type === 'invalid_request_error') return 400;
  }
  return 200;
}

function throwInlineError(
  obj: Record<string, unknown>,
  headers: { get(name: string): string | null } | null,
  providerLabel: string,
  apiKey: string,
  model: string,
  nowMs: number
): never {
  const status = extractInlineErrorStatus(obj);
  const err = mapHttpErrorToLlmError(status, JSON.stringify(obj), headers, providerLabel, apiKey, {
    model,
    now: nowMs,
  });
  throw err;
}

function extractAnthropicContentText(content: unknown): string {
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return '';
  return content
    .map((block) => {
      if (typeof block === 'string') return block;
      if (block && typeof block === 'object') {
        const b = block as Record<string, unknown>;
        if (b.type === 'thinking' || b.type === 'redacted_thinking') return '';
        if (b.type === 'text' && typeof b.text === 'string') return b.text;
        if (b.type === undefined && typeof b.text === 'string') return b.text;
      }
      return '';
    })
    .join('');
}

function extractGeminiPartsText(parts: unknown): string {
  if (!Array.isArray(parts)) return '';
  return parts
    .map((part) => {
      if (!part || typeof part !== 'object') return '';
      const p = part as Record<string, unknown>;
      if (p.thought === true) return '';
      return typeof p.text === 'string' ? p.text : '';
    })
    .join('');
}

function parseAnthropicUsage(
  rawUsage: unknown
): { promptTokens?: number; completionTokens?: number } | undefined {
  if (!rawUsage || typeof rawUsage !== 'object') return undefined;
  const u = rawUsage as Record<string, unknown>;
  const promptTokens = toFiniteNumber(u.input_tokens);
  const completionTokens = toFiniteNumber(u.output_tokens);
  if (promptTokens === undefined && completionTokens === undefined) return undefined;
  return { promptTokens, completionTokens };
}

function parseGeminiUsage(
  rawUsage: unknown
): { promptTokens?: number; completionTokens?: number } | undefined {
  if (!rawUsage || typeof rawUsage !== 'object') return undefined;
  const u = rawUsage as Record<string, unknown>;
  const promptTokens = toFiniteNumber(u.promptTokenCount);
  const completionTokens = toFiniteNumber(u.candidatesTokenCount);
  if (promptTokens === undefined && completionTokens === undefined) return undefined;
  return { promptTokens, completionTokens };
}

export function parseAnthropicJsonCompletion(
  bodyText: string,
  fallbackModel: string,
  providerLabel: string,
  apiKey: string,
  headers: { get(name: string): string | null } | null,
  allowTruncated: boolean,
  nowMs: number
): ChatResult {
  let data: unknown;
  try {
    data = JSON.parse(bodyText);
  } catch {
    throw new LlmError('parse', { provider: providerLabel, model: fallbackModel });
  }
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    throw new LlmError('parse', { provider: providerLabel, model: fallbackModel });
  }

  const obj = data as Record<string, unknown>;
  if (obj.type === 'error' || (obj.error !== undefined && obj.error !== null)) {
    throwInlineError(obj, headers, providerLabel, apiKey, fallbackModel, nowMs);
  }
  if (!Array.isArray(obj.content)) {
    throw new LlmError('parse', { provider: providerLabel, model: fallbackModel });
  }

  const text = extractAnthropicContentText(obj.content);
  const finishReason = typeof obj.stop_reason === 'string' ? obj.stop_reason : undefined;
  const model = typeof obj.model === 'string' && obj.model.trim() ? obj.model : fallbackModel;
  const usage = parseAnthropicUsage(obj.usage);

  if (isBlockedFinishReason(finishReason)) {
    throw new LlmError('blocked', { provider: providerLabel, model, finishReason, status: 200 });
  }
  if (isTruncatedFinishReason(finishReason) && !allowTruncated) {
    throw new LlmError('truncated', { provider: providerLabel, model, finishReason, status: 200 });
  }
  if (!text.trim() && !isTruncatedFinishReason(finishReason)) {
    throw new LlmError('empty', { provider: providerLabel, model, finishReason, status: 200 });
  }

  return { text, finishReason, usage, model };
}

export function parseGeminiJsonCompletion(
  bodyText: string,
  fallbackModel: string,
  providerLabel: string,
  apiKey: string,
  headers: { get(name: string): string | null } | null,
  allowTruncated: boolean,
  nowMs: number
): ChatResult {
  let data: unknown;
  try {
    data = JSON.parse(bodyText);
  } catch {
    throw new LlmError('parse', { provider: providerLabel, model: fallbackModel });
  }

  const chunks = Array.isArray(data) ? data : [data];
  if (chunks.length === 0) {
    throw new LlmError('parse', { provider: providerLabel, model: fallbackModel });
  }

  let text = '';
  let finishReason: string | undefined;
  let blockReason: string | undefined;
  let model = fallbackModel;
  let usage: { promptTokens?: number; completionTokens?: number } | undefined;
  let sawCandidatesField = false;

  for (const item of chunks) {
    if (!item || typeof item !== 'object') {
      throw new LlmError('parse', { provider: providerLabel, model: fallbackModel });
    }
    const obj = item as Record<string, unknown>;
    if (obj.error !== undefined && obj.error !== null) {
      throwInlineError(obj, headers, providerLabel, apiKey, model, nowMs);
    }
    if (typeof obj.modelVersion === 'string' && obj.modelVersion.trim()) {
      model = obj.modelVersion.trim();
    }
    const u = parseGeminiUsage(obj.usageMetadata);
    if (u) usage = u;

    const pf =
      obj.promptFeedback && typeof obj.promptFeedback === 'object'
        ? (obj.promptFeedback as Record<string, unknown>)
        : null;
    if (pf && typeof pf.blockReason === 'string' && pf.blockReason.trim()) {
      blockReason = pf.blockReason.trim();
    }

    if (Array.isArray(obj.candidates)) {
      sawCandidatesField = true;
      const cand =
        obj.candidates[0] && typeof obj.candidates[0] === 'object'
          ? (obj.candidates[0] as Record<string, unknown>)
          : null;
      if (cand) {
        if (typeof cand.finishReason === 'string' && cand.finishReason.trim()) {
          finishReason = cand.finishReason.trim();
        }
        const content =
          cand.content && typeof cand.content === 'object'
            ? (cand.content as Record<string, unknown>)
            : null;
        if (content) {
          text += extractGeminiPartsText(content.parts);
        }
      }
    }
  }

  if (blockReason || isBlockedFinishReason(finishReason)) {
    throw new LlmError('blocked', {
      provider: providerLabel,
      model,
      finishReason: finishReason ?? blockReason,
      status: 200,
    });
  }

  if (!sawCandidatesField) {
    throw new LlmError('parse', { provider: providerLabel, model: fallbackModel });
  }

  if (isTruncatedFinishReason(finishReason) && !allowTruncated) {
    throw new LlmError('truncated', { provider: providerLabel, model, finishReason, status: 200 });
  }

  if (!text.trim() && !isTruncatedFinishReason(finishReason)) {
    throw new LlmError('empty', { provider: providerLabel, model, finishReason, status: 200 });
  }

  return { text, finishReason, usage, model };
}

export interface StreamReadContext {
  providerId: string;
  apiKey: string;
  req: ChatRequest;
  resetIdle: () => void;
  onStreamingProgress: (chars: number) => void;
  onFirstByte: () => void;
  onReasoning?: (delta: string) => void;
  onText?: (text: string) => void;
  nowFn: () => number;
}

export async function readAnthropicSseStream(
  res: Response,
  ctx: StreamReadContext
): Promise<ChatResult> {
  if (!res.body) {
    throw new LlmError('parse', { provider: ctx.providerId, model: ctx.req.model });
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder('utf-8', { fatal: false });
  let buffer = '';
  let text = '';
  let finishReason: string | undefined;
  let model = ctx.req.model;
  let promptTokens: number | undefined;
  let completionTokens: number | undefined;
  let sawDone = false;
  let sawValidChunk = false;
  let sawFirstByte = false;

  const processLine = (rawLine: string) => {
    const line = rawLine.trim();
    if (!line || line.startsWith(':') || line.startsWith('event:')) return;
    if (!line.startsWith('data:')) return;

    const payload = line.slice(5).trim();
    if (!payload) return;
    if (payload === '[DONE]') {
      sawDone = true;
      return;
    }

    let chunk: unknown;
    try {
      chunk = JSON.parse(payload);
    } catch {
      if (!sawValidChunk && text.length === 0) {
        throw new LlmError('parse', { provider: ctx.providerId, model: ctx.req.model });
      }
      return;
    }

    if (!chunk || typeof chunk !== 'object') return;
    const obj = chunk as Record<string, unknown>;

    if (obj.type === 'error' || (obj.error !== undefined && obj.error !== null)) {
      throwInlineError(obj, res.headers, ctx.providerId, ctx.apiKey, model, ctx.nowFn());
    }

    sawValidChunk = true;
    const type = typeof obj.type === 'string' ? obj.type : '';

    if (type === 'message_start') {
      const msg =
        obj.message && typeof obj.message === 'object'
          ? (obj.message as Record<string, unknown>)
          : null;
      if (msg) {
        if (typeof msg.model === 'string' && msg.model.trim()) {
          model = msg.model.trim();
        }
        const u = parseAnthropicUsage(msg.usage);
        if (u?.promptTokens !== undefined) promptTokens = u.promptTokens;
        if (u?.completionTokens !== undefined) completionTokens = u.completionTokens;
      }
      return;
    }

    if (type === 'content_block_start') {
      const cb =
        obj.content_block && typeof obj.content_block === 'object'
          ? (obj.content_block as Record<string, unknown>)
          : null;
      if (cb && cb.type === 'text' && typeof cb.text === 'string' && cb.text.length > 0) {
        text += cb.text;
        ctx.onStreamingProgress(text.length);
        ctx.onText?.(text);
      } else if (
        cb &&
        cb.type === 'thinking' &&
        typeof cb.thinking === 'string' &&
        cb.thinking.length > 0
      ) {
        ctx.onReasoning?.(scrubSecret(cb.thinking, ctx.apiKey));
      }
      return;
    }

    if (type === 'content_block_delta') {
      const delta =
        obj.delta && typeof obj.delta === 'object'
          ? (obj.delta as Record<string, unknown>)
          : null;
      if (delta && delta.type === 'text_delta' && typeof delta.text === 'string' && delta.text.length > 0) {
        text += delta.text;
        ctx.onStreamingProgress(text.length);
        ctx.onText?.(text);
      } else if (
        delta &&
        delta.type === 'thinking_delta' &&
        typeof delta.thinking === 'string' &&
        delta.thinking.length > 0
      ) {
        ctx.onReasoning?.(scrubSecret(delta.thinking, ctx.apiKey));
      }
      return;
    }

    if (type === 'message_delta') {
      const delta =
        obj.delta && typeof obj.delta === 'object'
          ? (obj.delta as Record<string, unknown>)
          : null;
      if (delta && typeof delta.stop_reason === 'string' && delta.stop_reason.trim()) {
        finishReason = delta.stop_reason.trim();
      }
      const u = parseAnthropicUsage(obj.usage);
      if (u?.promptTokens !== undefined) promptTokens = u.promptTokens;
      if (u?.completionTokens !== undefined) completionTokens = u.completionTokens;
      return;
    }

    if (type === 'message_stop') {
      sawDone = true;
    }
  };

  ctx.resetIdle();
  try {
    while (!sawDone) {
      const { value, done } = await reader.read();
      if (done) break;
      if (value) {
        if (!sawFirstByte) {
          sawFirstByte = true;
          ctx.onFirstByte();
        }
        ctx.resetIdle();
        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split(/\r?\n/);
        buffer = lines.pop() ?? '';
        for (const line of lines) {
          processLine(line);
          if (sawDone) break;
        }
      }
    }

    buffer += decoder.decode();
    if (!sawDone && buffer.trim()) {
      for (const line of buffer.split(/\r?\n/)) {
        processLine(line);
        if (sawDone) break;
      }
    }
  } finally {
    reader.releaseLock();
  }

  if (!sawValidChunk && !sawDone && text.length === 0) {
    throw new LlmError('parse', { provider: ctx.providerId, model });
  }
  if (isBlockedFinishReason(finishReason)) {
    throw new LlmError('blocked', { provider: ctx.providerId, model, finishReason, status: 200 });
  }
  if (isTruncatedFinishReason(finishReason) && !ctx.req.allowTruncated) {
    throw new LlmError('truncated', { provider: ctx.providerId, model, finishReason, status: 200 });
  }
  if (!text.trim() && !isTruncatedFinishReason(finishReason)) {
    throw new LlmError('empty', { provider: ctx.providerId, model, finishReason, status: 200 });
  }

  const usage =
    promptTokens !== undefined || completionTokens !== undefined
      ? { promptTokens, completionTokens }
      : undefined;

  return {
    text: scrubSecret(text, ctx.apiKey),
    finishReason,
    usage,
    model,
  };
}

export async function readGeminiSseStream(
  res: Response,
  ctx: StreamReadContext
): Promise<ChatResult> {
  if (!res.body) {
    throw new LlmError('parse', { provider: ctx.providerId, model: ctx.req.model });
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder('utf-8', { fatal: false });
  let buffer = '';
  let text = '';
  let finishReason: string | undefined;
  let blockReason: string | undefined;
  let model = ctx.req.model;
  let usage: { promptTokens?: number; completionTokens?: number } | undefined;
  let sawValidChunk = false;
  let sawFirstByte = false;

  const processLine = (rawLine: string) => {
    const line = rawLine.trim();
    if (!line || line.startsWith(':') || line.startsWith('event:')) return;
    if (!line.startsWith('data:')) return;

    const payload = line.slice(5).trim();
    if (!payload) return;
    if (payload === '[DONE]') return;

    let chunk: unknown;
    try {
      chunk = JSON.parse(payload);
    } catch {
      if (!sawValidChunk && text.length === 0) {
        throw new LlmError('parse', { provider: ctx.providerId, model: ctx.req.model });
      }
      return;
    }

    if (!chunk || typeof chunk !== 'object') return;
    const obj = chunk as Record<string, unknown>;

    if (obj.error !== undefined && obj.error !== null) {
      throwInlineError(obj, res.headers, ctx.providerId, ctx.apiKey, model, ctx.nowFn());
    }

    sawValidChunk = true;

    if (typeof obj.modelVersion === 'string' && obj.modelVersion.trim()) {
      model = obj.modelVersion.trim();
    }
    const chunkUsage = parseGeminiUsage(obj.usageMetadata);
    if (chunkUsage) usage = chunkUsage;

    const pf =
      obj.promptFeedback && typeof obj.promptFeedback === 'object'
        ? (obj.promptFeedback as Record<string, unknown>)
        : null;
    if (pf && typeof pf.blockReason === 'string' && pf.blockReason.trim()) {
      blockReason = pf.blockReason.trim();
    }

    const candidates = Array.isArray(obj.candidates) ? obj.candidates : [];
    const cand =
      candidates[0] && typeof candidates[0] === 'object'
        ? (candidates[0] as Record<string, unknown>)
        : null;
    if (!cand) return;

    if (typeof cand.finishReason === 'string' && cand.finishReason.trim()) {
      finishReason = cand.finishReason.trim();
    }

    const content =
      cand.content && typeof cand.content === 'object'
        ? (cand.content as Record<string, unknown>)
        : null;
    if (content && Array.isArray(content.parts) && ctx.onReasoning) {
      for (const rawPart of content.parts) {
        if (!rawPart || typeof rawPart !== 'object') continue;
        const part = rawPart as Record<string, unknown>;
        if (part.thought === true && typeof part.text === 'string' && part.text.length > 0) {
          ctx.onReasoning(scrubSecret(part.text, ctx.apiKey));
        }
      }
    }
    const deltaText = content ? extractGeminiPartsText(content.parts) : '';
    if (deltaText) {
      text += deltaText;
      ctx.onStreamingProgress(text.length);
      ctx.onText?.(text);
    }
  };

  ctx.resetIdle();
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      if (value) {
        if (!sawFirstByte) {
          sawFirstByte = true;
          ctx.onFirstByte();
        }
        ctx.resetIdle();
        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split(/\r?\n/);
        buffer = lines.pop() ?? '';
        for (const line of lines) {
          processLine(line);
        }
      }
    }

    buffer += decoder.decode();
    if (buffer.trim()) {
      for (const line of buffer.split(/\r?\n/)) {
        processLine(line);
      }
    }
  } finally {
    reader.releaseLock();
  }

  if (!sawValidChunk && text.length === 0) {
    throw new LlmError('parse', { provider: ctx.providerId, model });
  }
  if (blockReason || isBlockedFinishReason(finishReason)) {
    throw new LlmError('blocked', {
      provider: ctx.providerId,
      model,
      finishReason: finishReason ?? blockReason,
      status: 200,
    });
  }
  if (isTruncatedFinishReason(finishReason) && !ctx.req.allowTruncated) {
    throw new LlmError('truncated', { provider: ctx.providerId, model, finishReason, status: 200 });
  }
  if (!text.trim() && !isTruncatedFinishReason(finishReason)) {
    throw new LlmError('empty', { provider: ctx.providerId, model, finishReason, status: 200 });
  }

  return {
    text: scrubSecret(text, ctx.apiKey),
    finishReason,
    usage,
    model,
  };
}
