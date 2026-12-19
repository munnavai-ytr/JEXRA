import { logAppError, type AppErrorLevel } from '../logging/errorLogger.ts';

export type StoryTelemetrySource = 'story_llm' | 'story_engine' | 'story_export';

export type StoryTelemetryCode =
  | 'LLM_FAILED'
  | 'LLM_RETRY'
  | 'LLM_REPAIR_USED'
  | 'CORS_BLOCKED'
  | 'KEY_TEST_FAILED'
  | 'ENGINE_START_FAILED'
  | 'ENGINE_WATCHDOG'
  | 'CONTEXT_LOST'
  | 'BUDGET_EXCEEDED'
  | 'HEAT_BLOCKED'
  | 'EXPORT_FAILED'
  | 'EXPORT_CANCELLED'
  | 'EXPORT_INTERRUPTED'
  | 'EXPORT_OK'
  | 'STORAGE_QUOTA'
  | 'UI_CRASH';

export interface StoryTelemetryDetail {
  provider?: string;
  model?: string;
  status?: number;
  kind?: string;
  attempts?: number;
  ms?: number;
  setId?: string;
  frames?: number;
  resId?: string;
  tier?: string;
  heat?: string;
  textures?: number;
  geometries?: number;
  segment?: number;
  retryAfterSec?: number;
}

export interface StoryTelemetryEvent {
  source: StoryTelemetrySource;
  code: StoryTelemetryCode;
  level: AppErrorLevel;
  message: string;
  detail: Record<string, string | number | boolean>;
}

const WHITELIST_KEYS = new Set<string>([
  'provider',
  'model',
  'status',
  'kind',
  'attempts',
  'ms',
  'setId',
  'frames',
  'resId',
  'tier',
  'heat',
  'textures',
  'geometries',
  'segment',
  'retryAfterSec',
]);

const MAX_STR_LEN = 200;
export const SESSION_EVENT_CAP = 20;
export const DUPLICATE_WINDOW_MS = 60_000;

const GEMINI_KEY_RE = /\bAIza[0-9A-Za-z_-]{16,}\b/g;
const OPENROUTER_KEY_RE = /\bsk-or-v1-[A-Za-z0-9_-]{8,}\b/g;
const ANTHROPIC_KEY_RE = /\bsk-ant-[A-Za-z0-9_-]{8,}\b/g;
const GENERIC_SK_KEY_RE = /\bsk-[A-Za-z0-9_-]{20,}\b/g;
const PROVIDER_PREFIX_KEY_RE = /\b(?:gsk_|xai-|pplx-|hf_|csk-|fw_|nvapi-)[A-Za-z0-9_-]{12,}\b/g;
const BEARER_RE = /\bBearer\s+[A-Za-z0-9._~+/=-]{6,}/gi;

export function sanitizeTelemetryString(value: string, maxLen = MAX_STR_LEN): string {
  const redacted = value
    .replace(GEMINI_KEY_RE, '[REDACTED_KEY]')
    .replace(OPENROUTER_KEY_RE, '[REDACTED_KEY]')
    .replace(ANTHROPIC_KEY_RE, '[REDACTED_KEY]')
    .replace(GENERIC_SK_KEY_RE, '[REDACTED_KEY]')
    .replace(PROVIDER_PREFIX_KEY_RE, '[REDACTED_KEY]')
    .replace(BEARER_RE, '[REDACTED_KEY]');
  return redacted.length > maxLen ? `${redacted.slice(0, maxLen - 3)}...` : redacted;
}

export function sanitizeTelemetryDetail(
  raw?: Record<string, unknown> | null
): Record<string, string | number | boolean> {
  const out: Record<string, string | number | boolean> = {};
  if (!raw || typeof raw !== 'object') return out;

  for (const [k, v] of Object.entries(raw)) {
    if (!WHITELIST_KEYS.has(k)) continue;
    if (typeof v === 'string') {
      out[k] = sanitizeTelemetryString(v, MAX_STR_LEN);
    } else if (typeof v === 'number' && Number.isFinite(v)) {
      out[k] = v;
    } else if (typeof v === 'boolean') {
      out[k] = v;
    }
  }
  return out;
}

interface DuplicateBucket {
  firstTs: number;
  suppressedCount: number;
  summarySent: boolean;
}

export interface TelemetryTracker {
  record: (input: {
    source: StoryTelemetrySource;
    code: StoryTelemetryCode;
    level: AppErrorLevel;
    message?: string;
    detail?: Record<string, unknown> | null;
    nowMs?: number;
    online?: boolean;
  }) => StoryTelemetryEvent[];
  reset: () => void;
  getSentCount: () => number;
}

export function createTelemetryTracker(opts?: {
  sessionCap?: number;
  duplicateWindowMs?: number;
}): TelemetryTracker {
  const sessionCap = opts?.sessionCap ?? SESSION_EVENT_CAP;
  const dupWindowMs = opts?.duplicateWindowMs ?? DUPLICATE_WINDOW_MS;

  let sentCount = 0;
  const buckets = new Map<string, DuplicateBucket>();

  const reset = () => {
    sentCount = 0;
    buckets.clear();
  };

  const record: TelemetryTracker['record'] = (input) => {
    if (input.online === false) return [];

    const now = input.nowMs ?? Date.now();
    const key = `${input.source}:${input.code}`;
    const events: StoryTelemetryEvent[] = [];

    const existing = buckets.get(key);
    if (existing) {
      if (now - existing.firstTs < dupWindowMs) {
        existing.suppressedCount += 1;
        return [];
      }
      if (existing.suppressedCount > 0 && !existing.summarySent && sentCount < sessionCap) {
        existing.summarySent = true;
        sentCount += 1;
        events.push({
          source: input.source,
          code: input.code,
          level: 'info',
          message: sanitizeTelemetryString(
            `${input.code}: suppressed ${existing.suppressedCount} duplicates`,
            MAX_STR_LEN
          ),
          detail: {},
        });
      }
      buckets.delete(key);
    }

    if (sentCount >= sessionCap) {
      return events;
    }

    buckets.set(key, {
      firstTs: now,
      suppressedCount: 0,
      summarySent: false,
    });
    sentCount += 1;

    const cleanDetail = sanitizeTelemetryDetail(input.detail);
    const msgBase = input.message ? `${input.code}: ${input.message}` : input.code;
    events.push({
      source: input.source,
      code: input.code,
      level: input.level,
      message: sanitizeTelemetryString(msgBase, MAX_STR_LEN),
      detail: cleanDetail,
    });

    return events;
  };

  return {
    record,
    reset,
    getSentCount: () => sentCount,
  };
}

const sessionTracker = createTelemetryTracker();

function isBrowserOnline(): boolean {
  if (typeof navigator === 'undefined') return true;
  if (typeof navigator.onLine === 'boolean') return navigator.onLine;
  return true;
}

/**
 * Sends a privacy-safe, rate-limited story telemetry event to `app_error_logs`.
 * Never throws, never blocks UI, never sends keys/prompts/lines/specs.
 */
export function logStoryEvent(
  source: StoryTelemetrySource,
  code: StoryTelemetryCode,
  level: AppErrorLevel,
  detail?: StoryTelemetryDetail | Record<string, unknown> | null,
  message?: string
): void {
  try {
    const events = sessionTracker.record({
      source,
      code,
      level,
      message,
      detail: detail as Record<string, unknown> | null | undefined,
      online: isBrowserOnline(),
    });
    for (const ev of events) {
      void logAppError({
        source: ev.source,
        level: ev.level,
        message: ev.message,
        detail: ev.detail,
      });
    }
  } catch {
    // never throw from telemetry
  }
}

export function resetStoryTelemetryForTest(): void {
  sessionTracker.reset();
}
