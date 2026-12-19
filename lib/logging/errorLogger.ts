import { getSupabaseClient } from '@/services/supabase';

export const APP_VERSION = '0.1.0';

export type AppErrorLevel = 'error' | 'warn' | 'info';

export type AppErrorSource =
  | 'react_boundary'
  | 'generation_pipeline'
  | 'autosave'
  | 'model_health'
  | (string & {});

export interface LogAppErrorInput {
  level?: AppErrorLevel;
  source: AppErrorSource;
  message: string;
  detail?: Record<string, unknown> | null;
}

const SENSITIVE_KEY_RE = /(password|passcode|otp|token|secret|api[_-]?key|authorization|cookie)/i;
const GEMINI_KEY_VALUE_RE = /\bAIza[0-9A-Za-z_-]{16,}\b/g;
const OPENROUTER_KEY_VALUE_RE = /\bsk-or-v1-[A-Za-z0-9_-]{8,}\b/g;
const ANTHROPIC_KEY_VALUE_RE = /\bsk-ant-[A-Za-z0-9_-]{8,}\b/g;
const GENERIC_SK_KEY_VALUE_RE = /\bsk-[A-Za-z0-9_-]{20,}\b/g;
const PROVIDER_PREFIX_KEY_VALUE_RE =
  /\b(?:gsk_|xai-|pplx-|hf_|csk-|fw_|nvapi-)[A-Za-z0-9_-]{12,}\b/g;
const BEARER_TOKEN_VALUE_RE = /\bBearer\s+[A-Za-z0-9._~+/=-]{6,}/gi;

function sanitizeString(value: string, maxLen = 1000): string {
  const redacted = value
    .replace(GEMINI_KEY_VALUE_RE, '[REDACTED_KEY]')
    .replace(OPENROUTER_KEY_VALUE_RE, '[REDACTED_KEY]')
    .replace(ANTHROPIC_KEY_VALUE_RE, '[REDACTED_KEY]')
    .replace(GENERIC_SK_KEY_VALUE_RE, '[REDACTED_KEY]')
    .replace(PROVIDER_PREFIX_KEY_VALUE_RE, '[REDACTED_KEY]')
    .replace(BEARER_TOKEN_VALUE_RE, '[REDACTED_KEY]');
  return redacted.length > maxLen ? `${redacted.slice(0, maxLen - 3)}...` : redacted;
}

function sanitizeDetailValue(value: unknown, depth = 0): unknown {
  if (value === null || value === undefined) return value;
  if (depth > 4) return '[Truncated]';
  if (typeof value === 'string') return sanitizeString(value, 1500);
  if (typeof value === 'number' || typeof value === 'boolean') return value;
  if (Array.isArray(value)) {
    return value.slice(0, 25).map((item) => sanitizeDetailValue(item, depth + 1));
  }
  if (typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>).slice(0, 30)) {
      if (SENSITIVE_KEY_RE.test(k)) {
        out[k] = '[REDACTED]';
      } else {
        out[k] = sanitizeDetailValue(v, depth + 1);
      }
    }
    return out;
  }
  return String(value);
}

export function sanitizeErrorDetail(
  detail?: Record<string, unknown> | null
): Record<string, unknown> | null {
  if (!detail || typeof detail !== 'object') return null;
  const sanitized = sanitizeDetailValue(detail, 0);
  return sanitized && typeof sanitized === 'object' && !Array.isArray(sanitized)
    ? (sanitized as Record<string, unknown>)
    : null;
}

/**
 * Non-blocking fire-and-forget logger to Supabase `public.app_error_logs`.
 * Never throws, never blocks UI, and never persists secrets/passwords/OTPs.
 */
export async function logAppError(input: LogAppErrorInput): Promise<void> {
  try {
    const supabase = getSupabaseClient();
    if (!supabase) return;

    const {
      data: { session },
    } = await supabase.auth.getSession();

    const userId = session?.user?.id;
    if (!userId) return;

    const payload = {
      user_id: userId,
      level: input.level ?? 'error',
      source: sanitizeString(String(input.source || 'app'), 100),
      message: sanitizeString(String(input.message || 'Unknown error'), 1000),
      detail: sanitizeErrorDetail(input.detail),
      app_version: APP_VERSION,
    };

    const { error } = await supabase.from('app_error_logs').insert(payload);
    if (error) {
      console.warn('[JEXRA errorLogger] insert skipped:', error.message);
    }
  } catch (err) {
    console.warn('[JEXRA errorLogger] unexpected logging failure:', err);
  }
}
