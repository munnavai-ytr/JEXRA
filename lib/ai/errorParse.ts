export type QuotaScope = 'minute' | 'day' | 'unknown';

export interface ParsedProviderError {
  message: string;
  code?: string;
  param?: string;
  retryAfterMs?: number;
  quotaScope?: QuotaScope;
  providerName?: string;
}

export const MAX_SCRUBBED_MESSAGE_LEN = 300;

function stripHtmlTags(input: string): string {
  if (!/<[a-zA-Z!/][^>]*>/.test(input)) return input;
  const withoutBlocks = input
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, ' ');
  const titleMatch = withoutBlocks.match(/<title\b[^>]*>([\s\S]*?)<\/title>/i);
  const titleText = titleMatch ? titleMatch[1].trim() : '';
  const stripped = withoutBlocks.replace(/<[^>]+>/g, ' ').replace(/&nbsp;/gi, ' ');
  const compact = stripped.replace(/\s+/g, ' ').trim();
  if (titleText && compact && !compact.toLowerCase().includes(titleText.toLowerCase())) {
    return `${titleText}: ${compact}`;
  }
  return compact || titleText;
}

/**
 * Scrubs API keys, auth headers, query secrets, emails, HTML, and long secret-like tokens
 * from provider error text before storing, logging, or displaying.
 */
export function scrub(text: string, extraSecret?: string): string {
  if (typeof text !== 'string' || !text) return '';
  let out = stripHtmlTags(text);

  if (extraSecret && typeof extraSecret === 'string') {
    const trimmed = extraSecret.trim();
    if (trimmed.length >= 4) {
      out = out.split(trimmed).join('[REDACTED]');
    }
  }

  // Bearer / Authorization and API key headers
  out = out.replace(/\bBearer\s+[A-Za-z0-9._~+/-]+=*/gi, 'Bearer [REDACTED]');
  out = out.replace(
    /\b((?:Authorization|x-api-key|api-key|x-goog-api-key)\s*[:=]\s*)(?:Bearer\s+)?[^\s,;'"<>]+/gi,
    '$1[REDACTED]'
  );

  // Known provider API key / token prefixes
  out = out.replace(
    /\b(?:sk-(?:or-|proj-|ant-)?|AIza|gsk_|xai-|ghp_|gho_|ghu_|ghs_|github_pat_|glpat-|hf_)[A-Za-z0-9_-]{6,}/g,
    '[REDACTED]'
  );

  // Query or key-value secret params (key=, api_key=, access_token=, token=)
  out = out.replace(
    /([?&]|\b)(key|api[_-]?key|access[_-]?token|auth[_-]?token|x-api-key|x-goog-api-key)([=:])\s*([^\s&'",;<>]+)/gi,
    '$1$2$3[REDACTED]'
  );

  // Email addresses
  out = out.replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, '[REDACTED]');

  // Long hex tokens (>= 24 hex chars) or mixed-case+digit / base64-like tokens (>= 24 chars)
  out = out.replace(/\b[A-Fa-f0-9]{24,}\b/g, '[REDACTED]');
  out = out.replace(
    /(?<![A-Za-z0-9._-])(?=[A-Za-z0-9_+/=-]{24,}\b)(?=[A-Za-z0-9_+/=-]*\d)(?=[A-Za-z0-9_+/=-]*[A-Z])(?=[A-Za-z0-9_+/=-]*[a-z])[A-Za-z0-9_+/=-]+/g,
    '[REDACTED]'
  );
  out = out.replace(
    /(?<![A-Za-z0-9._-])(?=[A-Za-z0-9+/]{28,}={0,2}\b)(?=[A-Za-z0-9+/]*[+/=])[A-Za-z0-9+/]+=*/g,
    '[REDACTED]'
  );

  // Collapse whitespace
  out = out.replace(/\s+/g, ' ').trim();
  return out;
}

export function clipMessage(text: string, maxLen = MAX_SCRUBBED_MESSAGE_LEN): string {
  if (text.length <= maxLen) return text;
  return `${text.slice(0, Math.max(0, maxLen - 1)).trimEnd()}…`;
}

export function parseRetryAfterHeaderMs(
  headerValue: string | null | undefined,
  nowMs: number = Date.now()
): number | undefined {
  if (!headerValue) return undefined;
  const trimmed = headerValue.trim();
  if (!trimmed) return undefined;

  const asNumber = Number(trimmed);
  if (Number.isFinite(asNumber) && asNumber >= 0) {
    return Math.round(asNumber * 1000);
  }

  const asDate = Date.parse(trimmed);
  if (Number.isFinite(asDate)) {
    const diff = asDate - nowMs;
    return diff > 0 ? Math.round(diff) : 0;
  }

  return undefined;
}

/**
 * Parses protobuf durations ("38s", "38.5s", "500ms", "1m30s") and plain
 * prose phrases ("retry in 38.2s", "try again in 12 seconds") into ms.
 */
export function parseRetryDelayMs(input: unknown): number | undefined {
  if (typeof input === 'number' && Number.isFinite(input) && input >= 0) {
    return Math.round(input * 1000);
  }
  if (typeof input !== 'string') return undefined;
  const trimmed = input.trim();
  if (!trimmed) return undefined;

  // Direct protobuf duration: "38s", "1.5s", "500ms", "2m3s"
  const protoMatch = trimmed.match(/^(?:(\d+(?:\.\d+)?)h)?(?:(\d+(?:\.\d+)?)m(?!s))?(?:(\d+(?:\.\d+)?)s)?(?:(\d+(?:\.\d+)?)ms)?$/i);
  if (protoMatch && (protoMatch[1] || protoMatch[2] || protoMatch[3] || protoMatch[4])) {
    const h = Number(protoMatch[1] || 0);
    const m = Number(protoMatch[2] || 0);
    const s = Number(protoMatch[3] || 0);
    const ms = Number(protoMatch[4] || 0);
    const total = h * 3_600_000 + m * 60_000 + s * 1000 + ms;
    if (Number.isFinite(total) && total >= 0) return Math.round(total);
  }

  // Prose: "retry in 38.2s", "try again in 12 seconds", "wait 5m", "in 450ms"
  const proseMatch = trimmed.match(
    /(?:retry|try\s+again|wait|please\s+retry)\s+(?:in\s+|after\s+)?(\d+(?:\.\d+)?)\s*(ms|milliseconds?|s|sec|secs|seconds?|m|min|mins|minutes?|h|hr|hrs|hours?)\b/i
  );
  if (proseMatch) {
    const amount = Number(proseMatch[1]);
    const unit = proseMatch[2].toLowerCase();
    if (Number.isFinite(amount) && amount >= 0) {
      if (unit.startsWith('ms') || unit.startsWith('millisecond')) return Math.round(amount);
      if (unit.startsWith('m')) return Math.round(amount * 60_000);
      if (unit.startsWith('h')) return Math.round(amount * 3_600_000);
      return Math.round(amount * 1000);
    }
  }

  return undefined;
}

const DAY_QUOTA_PATTERN =
  /\b(per[-_ ]?day|rpd|tpd|daily|free-models-per-day|generaterequestsperday|requestsperday|tokensperday)\b|PerDay/i;
const MINUTE_QUOTA_PATTERN =
  /\b(per[-_ ]?minute|rpm|tpm|per[-_ ]?second|rps|tps|generaterequestsperminute|requestsperminute|tokensperminute|inputtokencount)\b|PerMinute/i;

export function detectQuotaScope(texts: readonly (string | undefined)[]): QuotaScope {
  let sawMinute = false;
  for (const t of texts) {
    if (!t) continue;
    if (DAY_QUOTA_PATTERN.test(t)) return 'day';
    if (MINUTE_QUOTA_PATTERN.test(t)) sawMinute = true;
  }
  return sawMinute ? 'minute' : 'unknown';
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function asString(value: unknown): string | undefined {
  if (typeof value === 'string') {
    const t = value.trim();
    return t ? t : undefined;
  }
  if (typeof value === 'number' && Number.isFinite(value)) {
    return String(value);
  }
  return undefined;
}

interface ExtractedFields {
  message?: string;
  code?: string;
  param?: string;
  retryDelayMs?: number;
  quotaIds: string[];
  providerName?: string;
}

function extractFromObject(root: unknown, out: ExtractedFields, depth = 0): void {
  if (depth > 3 || !root) return;

  // Gemini often wraps error objects inside a 1-element array: [{ error: { ... } }]
  if (Array.isArray(root)) {
    for (const item of root.slice(0, 3)) {
      extractFromObject(item, out, depth + 1);
    }
    return;
  }

  const obj = asRecord(root);
  if (!obj) return;

  // Direct top-level message / detail / error string
  if (typeof obj.error === 'string' && !out.message) {
    out.message = obj.error.trim();
  }

  // OpenAI / Gemini / OpenRouter / Anthropic: { error: { ... } }
  const errObj = asRecord(obj.error);
  if (errObj) {
    if (!out.message) out.message = asString(errObj.message);
    if (!out.code) {
      out.code = asString(errObj.code) ?? asString(errObj.status) ?? asString(errObj.type);
    }
    if (!out.param) out.param = asString(errObj.param);

    // OpenRouter metadata.raw & metadata.provider_name
    const meta = asRecord(errObj.metadata);
    if (meta) {
      if (!out.providerName) out.providerName = asString(meta.provider_name);
      const raw = meta.raw;
      if (typeof raw === 'string' && raw.trim()) {
        try {
          const parsedRaw: unknown = JSON.parse(raw);
          extractFromObject(parsedRaw, out, depth + 1);
        } catch {
          if (!out.message) out.message = raw.trim();
          else if (!out.message.toLowerCase().includes(raw.trim().toLowerCase().slice(0, 40))) {
            out.message = `${out.message} (${raw.trim()})`;
          }
          if (out.retryDelayMs === undefined) {
            out.retryDelayMs = parseRetryDelayMs(raw);
          }
          out.quotaIds.push(raw);
        }
      } else if (raw && typeof raw === 'object') {
        extractFromObject(raw, out, depth + 1);
      }
    }

    // Gemini error.details[] (RetryInfo, QuotaFailure, ErrorInfo, BadRequest)
    if (Array.isArray(errObj.details)) {
      for (const detail of errObj.details) {
        const d = asRecord(detail);
        if (!d) continue;
        const typeStr = asString(d['@type']) ?? '';
        if (typeStr.includes('RetryInfo') || d.retryDelay !== undefined) {
          const ms = parseRetryDelayMs(d.retryDelay);
          if (ms !== undefined && out.retryDelayMs === undefined) {
            out.retryDelayMs = ms;
          }
        }
        if (typeStr.includes('QuotaFailure') || Array.isArray(d.violations)) {
          const violations = Array.isArray(d.violations) ? d.violations : [];
          for (const v of violations) {
            const vRec = asRecord(v);
            if (!vRec) continue;
            const qid = asString(vRec.quotaId);
            const qMetric = asString(vRec.quotaMetric);
            if (qid) out.quotaIds.push(qid);
            if (qMetric) out.quotaIds.push(qMetric);
          }
        }
        if (typeStr.includes('ErrorInfo')) {
          const reason = asString(d.reason);
          if (reason && !out.code) out.code = reason;
        }
      }
    }
  }

  // Generic fallbacks: { message }, { detail }, { error_description }
  if (!out.message) {
    out.message = asString(obj.message) ?? asString(obj.error_description);
  }
  if (!out.message && obj.detail !== undefined) {
    if (typeof obj.detail === 'string') {
      out.message = obj.detail.trim();
    } else if (Array.isArray(obj.detail)) {
      const msgs = obj.detail
        .map((d) => asString(asRecord(d)?.msg))
        .filter((s): s is string => Boolean(s));
      if (msgs.length > 0) out.message = msgs.join('; ');
    }
  }
  if (!out.code) {
    out.code = asString(obj.code) ?? asString(obj.status);
  }
  if (!out.param) {
    out.param = asString(obj.param);
  }
}

export interface ParseProviderErrorInput {
  status?: number;
  bodyText?: string;
  bodyJson?: unknown;
  headers?: { get(name: string): string | null } | null;
  provider?: string;
  apiKey?: string;
  now?: number;
}

/**
 * Extracts a clean, scrubbed, actionable error summary from any AI provider response.
 * Handles OpenAI, Gemini (object/array + details), OpenRouter (metadata.raw), Anthropic,
 * generic JSON, plain text, and HTML. Never throws.
 */
export function parseProviderError(input: ParseProviderErrorInput): ParsedProviderError {
  const nowMs = input.now ?? Date.now();
  const bodyText = typeof input.bodyText === 'string' ? input.bodyText : '';
  const extracted: ExtractedFields = { quotaIds: [] };

  if (input.bodyJson !== undefined) {
    try {
      extractFromObject(input.bodyJson, extracted, 0);
    } catch {
      // Ignore malformed object
    }
  } else if (bodyText.trim()) {
    try {
      const parsed: unknown = JSON.parse(bodyText);
      extractFromObject(parsed, extracted, 0);
    } catch {
      // Plain text or HTML body
      extracted.message = bodyText;
    }
  }

  const headerRetryMs = parseRetryAfterHeaderMs(input.headers?.get('retry-after'), nowMs);
  const bodyRetryMs =
    extracted.retryDelayMs ??
    parseRetryDelayMs(extracted.message) ??
    parseRetryDelayMs(bodyText);
  const retryAfterMs = headerRetryMs !== undefined ? headerRetryMs : bodyRetryMs;

  const quotaScope = detectQuotaScope([
    extracted.message,
    extracted.code,
    bodyText.slice(0, 2000),
    ...extracted.quotaIds,
  ]);

  const rawMessage = extracted.message || bodyText || '';
  const scrubbedMessage = clipMessage(scrub(rawMessage, input.apiKey), MAX_SCRUBBED_MESSAGE_LEN);
  const scrubbedCode = extracted.code ? clipMessage(scrub(extracted.code, input.apiKey), 80) : undefined;
  const scrubbedParam = extracted.param ? clipMessage(scrub(extracted.param, input.apiKey), 60) : undefined;
  const scrubbedProvider = extracted.providerName
    ? clipMessage(scrub(extracted.providerName, input.apiKey), 60)
    : undefined;

  const result: ParsedProviderError = {
    message: scrubbedMessage,
  };
  if (scrubbedCode) result.code = scrubbedCode;
  if (scrubbedParam) result.param = scrubbedParam;
  if (retryAfterMs !== undefined && Number.isFinite(retryAfterMs) && retryAfterMs >= 0) {
    result.retryAfterMs = retryAfterMs;
  }
  if (quotaScope !== 'unknown') {
    result.quotaScope = quotaScope;
  }
  if (scrubbedProvider) {
    result.providerName = scrubbedProvider;
  }
  return result;
}
