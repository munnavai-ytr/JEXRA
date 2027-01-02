import type { ChatClient, ChatRequest, ChatResult } from './types';

export interface UsageEntry {
  at: number;
  keyId: string;
  model: string;
  promptTokens?: number;
  completionTokens?: number;
  kind: 'chat';
  ok: boolean;
}

export interface UsageSummary {
  days: number;
  calls: number;
  okCalls: number;
  failedCalls: number;
  promptTokens: number;
  completionTokens: number;
  totalTokens: number;
}

export const USAGE_STORAGE_KEY = 'jexra_ai_usage_v1';
export const MAX_USAGE_ENTRIES = 500;

let memoryEntries: UsageEntry[] = [];

function getStorage(): Storage | null {
  if (typeof window === 'undefined') return null;
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

function loadEntries(): UsageEntry[] {
  const storage = getStorage();
  if (!storage) return memoryEntries;
  try {
    const raw = storage.getItem(USAGE_STORAGE_KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((row): row is UsageEntry => {
        if (!row || typeof row !== 'object') return false;
        const r = row as Record<string, unknown>;
        return (
          typeof r.at === 'number' &&
          typeof r.keyId === 'string' &&
          typeof r.model === 'string' &&
          r.kind === 'chat' &&
          typeof r.ok === 'boolean'
        );
      })
      .slice(-MAX_USAGE_ENTRIES);
  } catch {
    return memoryEntries;
  }
}

function saveEntries(entries: UsageEntry[]): void {
  const trimmed = entries.slice(-MAX_USAGE_ENTRIES);
  memoryEntries = trimmed;
  const storage = getStorage();
  if (!storage) return;
  try {
    storage.setItem(USAGE_STORAGE_KEY, JSON.stringify(trimmed));
  } catch {
    // Ignore storage quota or private-mode errors
  }
}

export function recordUsage(entry: Omit<UsageEntry, 'kind'> & { kind?: 'chat' }): void {
  const clean: UsageEntry = {
    at: entry.at,
    keyId: entry.keyId,
    model: entry.model,
    kind: 'chat',
    ok: entry.ok,
  };
  if (typeof entry.promptTokens === 'number' && Number.isFinite(entry.promptTokens)) {
    clean.promptTokens = Math.max(0, Math.round(entry.promptTokens));
  }
  if (typeof entry.completionTokens === 'number' && Number.isFinite(entry.completionTokens)) {
    clean.completionTokens = Math.max(0, Math.round(entry.completionTokens));
  }
  const next = [...loadEntries(), clean];
  saveEntries(next);
}

export function getUsageEntries(): UsageEntry[] {
  return loadEntries();
}

export function getUsageSummary(days = 7, nowMs = Date.now()): UsageSummary {
  const safeDays = Math.max(1, days);
  const cutoff = nowMs - safeDays * 24 * 60 * 60 * 1000;
  const entries = loadEntries();

  let calls = 0;
  let okCalls = 0;
  let failedCalls = 0;
  let promptTokens = 0;
  let completionTokens = 0;

  for (const e of entries) {
    if (e.at < cutoff) continue;
    calls += 1;
    if (e.ok) {
      okCalls += 1;
    } else {
      failedCalls += 1;
    }
    promptTokens += e.promptTokens ?? 0;
    completionTokens += e.completionTokens ?? 0;
  }

  return {
    days: safeDays,
    calls,
    okCalls,
    failedCalls,
    promptTokens,
    completionTokens,
    totalTokens: promptTokens + completionTokens,
  };
}

export function clearUsageLedger(): void {
  memoryEntries = [];
  const storage = getStorage();
  if (!storage) return;
  try {
    storage.removeItem(USAGE_STORAGE_KEY);
  } catch {
    // Ignore storage errors
  }
}

export function createTrackedClient(
  client: ChatClient,
  meta: { keyId: string; now?: () => number }
): ChatClient {
  const nowFn = meta.now ?? (() => Date.now());

  return {
    async chat(req: ChatRequest): Promise<ChatResult> {
      try {
        const result = await client.chat(req);
        recordUsage({
          at: nowFn(),
          keyId: meta.keyId,
          model: result.model || req.model,
          promptTokens: result.usage?.promptTokens,
          completionTokens: result.usage?.completionTokens,
          ok: true,
        });
        return result;
      } catch (err) {
        recordUsage({
          at: nowFn(),
          keyId: meta.keyId,
          model: req.model,
          ok: false,
        });
        throw err;
      }
    },
    listModels(signal?: AbortSignal) {
      return client.listModels(signal);
    },
  };
}
