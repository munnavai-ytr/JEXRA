import { clipMessage, scrub } from '@/lib/ai/errorParse';

export type ConnectionErrorKind =
  | 'auth'
  | 'missing_permission'
  | 'quota'
  | 'plan_required'
  | 'rate'
  | 'server'
  | 'network'
  | 'cors'
  | 'invalid_request'
  | 'too_long'
  | 'no_model_for_language'
  | 'abort'
  | 'unknown';

export interface ConnectionErrorInfo {
  kind: ConnectionErrorKind;
  status?: number;
  code?: string;
  userMessage: string;
  details: string;
  permissionName?: string;
  creditsRemaining?: number;
  creditsRequired?: number;
  retryAfterMs?: number;
}

export class ConnectionError extends Error {
  readonly kind: ConnectionErrorKind;
  readonly status?: number;
  readonly code?: string;
  readonly userMessage: string;
  readonly details: string;
  readonly permissionName?: string;
  readonly creditsRemaining?: number;
  readonly creditsRequired?: number;
  readonly retryAfterMs?: number;

  constructor(info: ConnectionErrorInfo) {
    super(info.userMessage);
    this.name = 'ConnectionError';
    this.kind = info.kind;
    this.status = info.status;
    this.code = info.code;
    this.userMessage = info.userMessage;
    this.details = info.details;
    this.permissionName = info.permissionName;
    this.creditsRemaining = info.creditsRemaining;
    this.creditsRequired = info.creditsRequired;
    this.retryAfterMs = info.retryAfterMs;
  }
}

interface ParsedDetail {
  code?: string;
  message?: string;
}

function extractElevenLabsDetail(rawText: string): ParsedDetail {
  const trimmed = rawText.trim();
  if (!trimmed) return {};
  try {
    const parsed: unknown = JSON.parse(trimmed);
    if (!parsed || typeof parsed !== 'object') {
      return { message: trimmed };
    }
    const obj = parsed as Record<string, unknown>;
    const detail = obj.detail;
    if (typeof detail === 'string') {
      return { message: detail };
    }
    if (Array.isArray(detail) && detail.length > 0) {
      const first = detail[0] as Record<string, unknown>;
      const msg = typeof first?.msg === 'string' ? first.msg : JSON.stringify(detail[0]);
      return { message: msg };
    }
    if (detail && typeof detail === 'object') {
      const d = detail as Record<string, unknown>;
      const code =
        typeof d.status === 'string'
          ? d.status
          : typeof d.code === 'string'
            ? d.code
            : typeof d.type === 'string'
              ? d.type
              : undefined;
      const message =
        typeof d.message === 'string'
          ? d.message
          : typeof d.msg === 'string'
            ? d.msg
            : undefined;
      return { code, message };
    }
    if (typeof obj.message === 'string') {
      return {
        code: typeof obj.code === 'string' ? obj.code : undefined,
        message: obj.message,
      };
    }
  } catch {
    return { message: trimmed };
  }
  return {};
}

function extractPermissionName(msg: string): string | undefined {
  const match =
    msg.match(/missing\s+(?:the\s+)?permission\s+['"`]?([a-z0-9_:-]+)['"`]?/i) ||
    msg.match(/permission\s+['"`]?([a-z0-9_:-]+)['"`]?\s+(?:is\s+)?(?:missing|required)/i) ||
    msg.match(/requires?\s+([a-z0-9_]+)\s+permission/i);
  return match?.[1];
}

function extractQuotaNumbers(msg: string): { remaining?: number; required?: number } {
  const remMatch = msg.match(/(\d[\d,]*)\s*(?:credits?|characters?)\s*(?:remaining|left)/i);
  const reqMatch = msg.match(/(?:while\s+)?(\d[\d,]*)\s*(?:credits?|characters?)\s*(?:are\s+)?required/i);
  const toNum = (s?: string) => (s ? Number(s.replace(/,/g, '')) : undefined);
  return {
    remaining: toNum(remMatch?.[1]),
    required: toNum(reqMatch?.[1]),
  };
}

export function classifyElevenLabsHttpError(input: {
  status: number;
  bodyText: string;
  retryAfterMs?: number;
  apiKey?: string;
}): ConnectionErrorInfo {
  const scrubbedBody = scrub(input.bodyText || '', input.apiKey);
  const { code, message } = extractElevenLabsDetail(scrubbedBody);
  const cleanMsg = scrub(message || scrubbedBody || `HTTP ${input.status}`, input.apiKey);
  const lower = `${code || ''} ${cleanMsg}`.toLowerCase();

  if (
    code === 'quota_exceeded' ||
    lower.includes('quota_exceeded') ||
    lower.includes('exceeds your quota') ||
    (lower.includes('credits remaining') && lower.includes('required'))
  ) {
    const q = extractQuotaNumbers(cleanMsg);
    const countsNote =
      q.remaining !== undefined && q.required !== undefined
        ? ` (${q.remaining} left, ${q.required} needed)`
        : '';
    return {
      kind: 'quota',
      status: input.status,
      code: code || 'quota_exceeded',
      creditsRemaining: q.remaining,
      creditsRequired: q.required,
      userMessage: `Out of ElevenLabs credits${countsNote}. Top up credits or upgrade your ElevenLabs plan.`,
      details: clipMessage(`HTTP ${input.status}${code ? ` [${code}]` : ''}: ${cleanMsg}`, 260),
    };
  }

  if (
    code === 'missing_permissions' ||
    lower.includes('missing_permissions') ||
    lower.includes('missing permission') ||
    (input.status === 403 && lower.includes('permission'))
  ) {
    const perm = extractPermissionName(cleanMsg);
    return {
      kind: 'missing_permission',
      status: input.status,
      code: code || 'missing_permissions',
      permissionName: perm,
      userMessage: perm
        ? `This API key is missing the "${perm}" permission. Create a new key in ElevenLabs with Text to Speech, Voices (read), and Models (read) enabled.`
        : 'This API key needs permission to read models/voices or generate speech. Create a new key with those enabled.',
      details: clipMessage(`HTTP ${input.status}${code ? ` [${code}]` : ''}: ${cleanMsg}`, 260),
    };
  }

  if (
    code === 'invalid_api_key' ||
    input.status === 401 ||
    lower.includes('invalid api key') ||
    lower.includes('invalid_api_key')
  ) {
    return {
      kind: 'auth',
      status: input.status,
      code: code || 'invalid_api_key',
      userMessage: "Your ElevenLabs key didn't work — check or update it in Settings.",
      details: clipMessage(`HTTP ${input.status}${code ? ` [${code}]` : ''}: ${cleanMsg}`, 260),
    };
  }

  if (
    input.status === 402 ||
    lower.includes('subscription') ||
    lower.includes('upgrade') ||
    lower.includes('paid plan') ||
    lower.includes('voice_not_found') ||
    lower.includes('payment_required')
  ) {
    return {
      kind: 'plan_required',
      status: input.status,
      code,
      userMessage:
        'This voice or feature is not available on your current ElevenLabs plan. Choose a different voice or check your plan.',
      details: clipMessage(`HTTP ${input.status}${code ? ` [${code}]` : ''}: ${cleanMsg}`, 260),
    };
  }

  if (input.status === 403) {
    return {
      kind: 'missing_permission',
      status: input.status,
      code: code || 'forbidden',
      userMessage:
        'ElevenLabs refused this request. Make sure your key has Text to Speech and Voices (read) permissions.',
      details: clipMessage(`HTTP ${input.status}${code ? ` [${code}]` : ''}: ${cleanMsg}`, 260),
    };
  }

  if (input.status === 429 || lower.includes('rate_limit') || lower.includes('too many requests')) {
    return {
      kind: 'rate',
      status: input.status,
      code: code || 'rate_limit',
      retryAfterMs: input.retryAfterMs,
      userMessage: 'ElevenLabs rate limit reached. Wait a few seconds and try again.',
      details: clipMessage(`HTTP ${input.status}${code ? ` [${code}]` : ''}: ${cleanMsg}`, 260),
    };
  }

  if (
    lower.includes('max_character_limit') ||
    lower.includes('too long') ||
    lower.includes('character limit')
  ) {
    return {
      kind: 'too_long',
      status: input.status,
      code: code || 'max_character_limit',
      userMessage: 'Script is too long for this ElevenLabs model. Shorten the script in Plan.',
      details: clipMessage(`HTTP ${input.status}${code ? ` [${code}]` : ''}: ${cleanMsg}`, 260),
    };
  }

  if (input.status >= 500) {
    return {
      kind: 'server',
      status: input.status,
      code,
      userMessage: 'ElevenLabs is temporarily unavailable. Try again in a moment.',
      details: clipMessage(`HTTP ${input.status}${code ? ` [${code}]` : ''}: ${cleanMsg}`, 260),
    };
  }

  if (input.status === 400 || input.status === 422) {
    return {
      kind: 'invalid_request',
      status: input.status,
      code,
      userMessage: `ElevenLabs could not process this request (${clipMessage(cleanMsg, 120)}).`,
      details: clipMessage(`HTTP ${input.status}${code ? ` [${code}]` : ''}: ${cleanMsg}`, 260),
    };
  }

  return {
    kind: 'unknown',
    status: input.status,
    code,
    userMessage: 'Something went wrong talking to ElevenLabs. Try again or copy details.',
    details: clipMessage(`HTTP ${input.status}${code ? ` [${code}]` : ''}: ${cleanMsg}`, 260),
  };
}

export function classifyElevenLabsNetworkError(
  err: unknown,
  opts: { isOffline?: boolean; apiKey?: string } = {}
): ConnectionErrorInfo {
  if (err instanceof ConnectionError) {
    return err;
  }

  const rawMsg = err instanceof Error ? err.message : String(err ?? 'Network error');
  const scrubbed = scrub(rawMsg, opts.apiKey);
  const name = err instanceof Error ? err.name : '';

  if (name === 'AbortError' || /abort/i.test(scrubbed)) {
    return {
      kind: 'abort',
      userMessage: 'Canceled.',
      details: 'Request was canceled.',
    };
  }

  if (opts.isOffline) {
    return {
      kind: 'network',
      userMessage: 'You appear to be offline. Reconnect to the internet and try again.',
      details: clipMessage(scrubbed, 200),
    };
  }

  // Browsers throw TypeError ("Failed to fetch" / "Load failed") for both offline and CORS rejections
  const looksLikeFetchBlock =
    err instanceof TypeError || /failed to fetch|networkerror|load failed|cors/i.test(scrubbed);

  if (looksLikeFetchBlock) {
    return {
      kind: 'cors',
      userMessage:
        "Can't reach ElevenLabs from this browser (network or CORS blocked). Check your connection or try again.",
      details: clipMessage(scrubbed || 'Failed to fetch api.elevenlabs.io', 200),
    };
  }

  return {
    kind: 'unknown',
    userMessage: 'Could not reach ElevenLabs. Check your connection and try again.',
    details: clipMessage(scrubbed, 200),
  };
}
