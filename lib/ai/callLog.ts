import { clipMessage, MAX_SCRUBBED_MESSAGE_LEN, scrub } from './errorParse';
import type { LlmErrorKind } from './types';

export type CallPurpose = 'plan' | 'revise' | 'scene' | 'test';

export interface CallLogEntry {
  at: number;
  provider: string;
  model: string;
  purpose?: CallPurpose;
  status?: number;
  ok: boolean;
  kind?: LlmErrorKind;
  providerCode?: string;
  providerMessage?: string;
  attempt: number;
  latencyMs: number;
  ttfbMs?: number;
  finishReason?: string;
  promptTokens?: number;
  completionTokens?: number;
  maxTokensSent: number;
  reasoningEffortSent?: string;
  streamed: boolean;
  keyLabel?: string;
}

export const CALL_LOG_STORAGE_KEY = 'jexra_ai_call_log_v1';
export const MAX_CALL_LOG_ENTRIES = 30;

const VALID_PURPOSES = new Set<CallPurpose>(['plan', 'revise', 'scene', 'test']);

let memoryLog: CallLogEntry[] = [];

function getStorage(): Storage | null {
  if (typeof window === 'undefined') return null;
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

function sanitizeEntry(raw: CallLogEntry, extraSecret?: string): CallLogEntry {
  const clean: CallLogEntry = {
    at: Number.isFinite(raw.at) ? Math.round(raw.at) : Date.now(),
    provider: clipMessage(scrub(String(raw.provider ?? ''), extraSecret), 60) || 'unknown',
    model: clipMessage(scrub(String(raw.model ?? ''), extraSecret), 120) || 'unknown',
    ok: Boolean(raw.ok),
    attempt: Number.isFinite(raw.attempt) ? Math.max(1, Math.round(raw.attempt)) : 1,
    latencyMs: Number.isFinite(raw.latencyMs) ? Math.max(0, Math.round(raw.latencyMs)) : 0,
    maxTokensSent: Number.isFinite(raw.maxTokensSent) ? Math.max(0, Math.round(raw.maxTokensSent)) : 0,
    streamed: Boolean(raw.streamed),
  };

  if (raw.purpose && VALID_PURPOSES.has(raw.purpose)) clean.purpose = raw.purpose;
  if (typeof raw.status === 'number' && Number.isFinite(raw.status)) {
    clean.status = Math.round(raw.status);
  }
  if (typeof raw.kind === 'string' && raw.kind) {
    clean.kind = raw.kind;
  }
  if (typeof raw.providerCode === 'string' && raw.providerCode.trim()) {
    clean.providerCode = clipMessage(scrub(raw.providerCode, extraSecret), 80);
  }
  if (typeof raw.providerMessage === 'string' && raw.providerMessage.trim()) {
    clean.providerMessage = clipMessage(
      scrub(raw.providerMessage, extraSecret),
      MAX_SCRUBBED_MESSAGE_LEN
    );
  }
  if (typeof raw.ttfbMs === 'number' && Number.isFinite(raw.ttfbMs)) {
    clean.ttfbMs = Math.max(0, Math.round(raw.ttfbMs));
  }
  if (typeof raw.finishReason === 'string' && raw.finishReason.trim()) {
    clean.finishReason = clipMessage(scrub(raw.finishReason, extraSecret), 40);
  }
  if (typeof raw.promptTokens === 'number' && Number.isFinite(raw.promptTokens)) {
    clean.promptTokens = Math.max(0, Math.round(raw.promptTokens));
  }
  if (typeof raw.completionTokens === 'number' && Number.isFinite(raw.completionTokens)) {
    clean.completionTokens = Math.max(0, Math.round(raw.completionTokens));
  }
  if (typeof raw.reasoningEffortSent === 'string' && raw.reasoningEffortSent.trim()) {
    clean.reasoningEffortSent = clipMessage(scrub(raw.reasoningEffortSent, extraSecret), 20);
  }
  if (typeof raw.keyLabel === 'string' && raw.keyLabel.trim()) {
    clean.keyLabel = scrub(raw.keyLabel, extraSecret).slice(0, 4);
  }

  return clean;
}

function loadLog(): CallLogEntry[] {
  const storage = getStorage();
  if (!storage) return memoryLog;
  try {
    const raw = storage.getItem(CALL_LOG_STORAGE_KEY);
    if (!raw) return memoryLog;
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const items = parsed
      .filter((r): r is CallLogEntry => Boolean(r && typeof r === 'object'))
      .map((r) => sanitizeEntry(r))
      .slice(-MAX_CALL_LOG_ENTRIES);
    memoryLog = items;
    return items;
  } catch {
    return memoryLog;
  }
}

function saveLog(entries: CallLogEntry[]): void {
  const trimmed = entries.slice(-MAX_CALL_LOG_ENTRIES);
  memoryLog = trimmed;
  const storage = getStorage();
  if (!storage) return;
  try {
    storage.setItem(CALL_LOG_STORAGE_KEY, JSON.stringify(trimmed));
  } catch {
    // Ignore storage quota or private-mode errors
  }
}

export function recordCallLog(entry: CallLogEntry, extraSecret?: string): CallLogEntry {
  const clean = sanitizeEntry(entry, extraSecret);
  const next = [...loadLog(), clean].slice(-MAX_CALL_LOG_ENTRIES);
  saveLog(next);
  return clean;
}

export function getCallLog(): CallLogEntry[] {
  return [...loadLog()];
}

export function clearCallLog(): void {
  memoryLog = [];
  const storage = getStorage();
  if (!storage) return;
  try {
    storage.removeItem(CALL_LOG_STORAGE_KEY);
  } catch {
    // Ignore storage errors
  }
}

export function formatCallLogText(entries: readonly CallLogEntry[]): string {
  if (entries.length === 0) return 'No AI calls recorded.';
  return entries
    .map((e) => {
      const time = new Date(e.at).toISOString();
      const parts = [
        time,
        e.purpose ? `[${e.purpose}]` : '',
        `${e.provider}/${e.model}`,
        e.keyLabel ? `key=${e.keyLabel}` : '',
        `attempt=${e.attempt}`,
        e.ok ? 'OK' : `ERR(${e.kind ?? 'unknown'})`,
        e.status !== undefined ? `HTTP ${e.status}` : '',
        e.providerCode ? `code=${e.providerCode}` : '',
        `latency=${e.latencyMs}ms`,
        e.ttfbMs !== undefined ? `ttfb=${e.ttfbMs}ms` : '',
        `max=${e.maxTokensSent}`,
        e.reasoningEffortSent ? `effort=${e.reasoningEffortSent}` : '',
        e.streamed ? 'stream' : 'json',
        e.finishReason ? `finish=${e.finishReason}` : '',
        e.promptTokens !== undefined || e.completionTokens !== undefined
          ? `tokens=${e.promptTokens ?? 0}/${e.completionTokens ?? 0}`
          : '',
        e.providerMessage ? `msg="${e.providerMessage}"` : '',
      ].filter(Boolean);
      return parts.join(' | ');
    })
    .join('\n');
}
