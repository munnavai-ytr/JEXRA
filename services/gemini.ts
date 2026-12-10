import { loadEncryptedApiKey } from '@/lib/cryptoVault';
import { GeminiModel, ModelChainAttemptInfo, ToastItem } from '@/lib/types';

const GEMINI_API_BASE = 'https://generativelanguage.googleapis.com/v1beta';

interface RawGeminiModel {
  name: string;
  displayName?: string;
  description?: string;
  inputTokenLimit?: number;
  outputTokenLimit?: number;
  supportedGenerationMethods?: string[];
}

export function normalizeModelId(modelName: string): string {
  return modelName.replace(/^models\//, '').trim();
}

export async function fetchGeminiModels(apiKey: string): Promise<GeminiModel[]> {
  const cleanKey = apiKey.trim();
  if (!cleanKey) {
    throw new Error('Please enter a Gemini API key first.');
  }

  const models: GeminiModel[] = [];
  let pageToken: string | undefined;

  do {
    const url = new URL(`${GEMINI_API_BASE}/models`);
    url.searchParams.set('pageSize', '100');
    if (pageToken) {
      url.searchParams.set('pageToken', pageToken);
    }

    const res = await fetch(url.toString(), {
      method: 'GET',
      headers: {
        'x-goog-api-key': cleanKey,
      },
    });

    if (!res.ok) {
      let errMsg = `Gemini API returned status ${res.status}`;
      try {
        const body = (await res.json()) as { error?: { message?: string } };
        if (body?.error?.message) errMsg = body.error.message;
      } catch {
        // Keep status message
      }
      throw new Error(errMsg);
    }

    const data = (await res.json()) as {
      models?: RawGeminiModel[];
      nextPageToken?: string;
    };

    for (const raw of data.models ?? []) {
      const methods = raw.supportedGenerationMethods ?? [];
      if (!methods.includes('generateContent')) continue;

      const id = normalizeModelId(raw.name);
      models.push({
        id,
        name: raw.name,
        displayName: raw.displayName || id,
        description: raw.description || '',
        inputTokenLimit: raw.inputTokenLimit,
        outputTokenLimit: raw.outputTokenLimit,
        supportedGenerationMethods: methods,
      });
    }

    pageToken = data.nextPageToken;
  } while (pageToken);

  return models;
}

export type GeminiThinkingMode = 'off' | 'low';

export interface GeminiContentPart {
  text?: string;
  inlineData?: {
    mimeType: string;
    data: string;
  };
}

export interface GeminiUsageStats {
  prompt: number;
  output: number;
  thoughts: number;
  total: number;
}

export type GeminiStatusPhase =
  | 'request_sent'
  | 'headers_received'
  | 'first_data'
  | 'busy_wait'
  | 'retry'
  | 'model_switch'
  | 'thinking_adjusted'
  | 'streaming';

export interface GeminiCallStatusEvent {
  phase: GeminiStatusPhase;
  model: string;
  attempt?: number;
  maxAttempts?: number;
  waitSec?: number;
  configuredWindowMs?: number;
  nextModel?: string;
  httpStatus?: number;
  headersMs?: number;
  firstDataMs?: number;
  message: string;
}

export interface CallGeminiOptions {
  model?: string;
  systemInstruction?: string;
  temperature?: number;
  maxOutputTokens?: number;
  thinking?: GeminiThinkingMode;
  thinkingBudget?: number;
  responseMimeType?: string;
  responseSchema?: Record<string, unknown>;
  parts?: GeminiContentPart[];
  suppressToast?: boolean;
  suppressSwitchToast?: boolean;
  signal?: AbortSignal;
  // Runtime overrides (optional; otherwise pulled from persisted store/settings)
  apiKey?: string;
  availableModels?: GeminiModel[];
  backupEnabled?: boolean;
  retryCount?: 1 | 2 | 3;
  maxAttempts?: number;
  fallbackOrder?: string[];
  onToast?: (toast: Omit<ToastItem, 'id'>) => void;
  onStatus?: (event: GeminiCallStatusEvent) => void;
  // Deterministic test hooks
  _fetch?: typeof fetch;
  _now?: () => number;
  _sleep?: (ms: number, signal?: AbortSignal) => Promise<void>;
  _random?: () => number;
}

export interface CallGeminiResult {
  text: string;
  modelUsed: string;
  usedFallback: boolean;
  attempts: number;
  waitedMs?: number;
  modelChain?: string[];
  modelTimings?: ModelChainAttemptInfo[];
  switchReasons?: string[];
  thinkingAdjusted?: boolean;
  finishReason: string;
  usage: GeminiUsageStats;
  requestSent?: boolean;
  httpStatus?: number;
  headersMs?: number;
  firstDataMs?: number;
  raw: unknown;
}

export interface ModelHealthEntry {
  consecutiveOverloads: number;
  unhealthyUntilMs: number;
  reason?: 'overloaded' | 'rate_limit_minute' | 'rate_limit_daily' | 'timeout' | 'not_found';
  lastUpdatedAtMs: number;
}

const MODEL_HEALTH_STORAGE_KEY = 'jexra_model_health_v1';
const UNAVAILABLE_MODELS_STORAGE_KEY = 'jexra_unavailable_models_v1';
export const UNAVAILABLE_MODEL_TTL_MS = 24 * 60 * 60 * 1000;
const OVERLOAD_BACKOFF_MS = [3000, 8000, 15000] as const;
const MAX_OVERLOAD_ATTEMPTS_PER_MODEL = 4;
const OVERLOAD_COOLDOWN_MS = 10 * 60 * 1000;
const TIMEOUT_COOLDOWN_MS = 3 * 60 * 1000;

const modelHealthMap = new Map<string, ModelHealthEntry>();
let modelHealthHydrated = false;
let lastConfiguredModelChain: string[] = [];

// 24h key-scoped unavailable (404) model cache: apiKeyFingerprint -> Map<modelId, hiddenUntilMs>
const unavailableModelsMap = new Map<string, Map<string, number>>();
let unavailableModelsHydrated = false;

// Session cache for thinking configs rejected with HTTP 400 per model
const rejectedThinkingCache = new Map<string, Set<string>>();

export function resetRejectedThinkingCache(): void {
  rejectedThinkingCache.clear();
}

function getThinkingSignature(cfg: Record<string, unknown>): string {
  return JSON.stringify(cfg);
}

function isThinkingConfigRejected(modelId: string, cfg: Record<string, unknown>): boolean {
  const id = normalizeModelId(modelId);
  return rejectedThinkingCache.get(id)?.has(getThinkingSignature(cfg)) ?? false;
}

function markThinkingConfigRejected(modelId: string, cfg: Record<string, unknown>): void {
  const id = normalizeModelId(modelId);
  if (!id) return;
  let set = rejectedThinkingCache.get(id);
  if (!set) {
    set = new Set<string>();
    rejectedThinkingCache.set(id, set);
  }
  set.add(getThinkingSignature(cfg));
}

function isThinkingParameterError(message: string): boolean {
  const lower = message.toLowerCase();
  return (
    lower.includes('thinking') ||
    lower.includes('thinkinglevel') ||
    lower.includes('thinkingbudget') ||
    lower.includes('thinking_level') ||
    lower.includes('thinking_budget') ||
    lower.includes('thinking_config')
  );
}

/**
 * Computes a deterministic, non-reversible fingerprint of an API key so
 * 24-hour 404 model caches stay isolated per API key without storing the raw key.
 */
export function getApiKeyFingerprint(apiKey: string): string {
  const clean = apiKey.trim();
  if (!clean) return 'anon';
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b9;
  for (let i = 0; i < clean.length; i++) {
    const ch = clean.charCodeAt(i);
    h1 ^= ch;
    h1 = Math.imul(h1, 0x01000193);
    h2 ^= ch + ((i + 1) & 0xff);
    h2 = Math.imul(h2, 0x85ebca6b);
  }
  return `k_${(h1 >>> 0).toString(16).padStart(8, '0')}${(h2 >>> 0).toString(16).padStart(8, '0')}`;
}

function hydrateUnavailableModels(): void {
  if (unavailableModelsHydrated) return;
  unavailableModelsHydrated = true;
  try {
    if (typeof window === 'undefined' || !window.localStorage) return;
    const raw = window.localStorage.getItem(UNAVAILABLE_MODELS_STORAGE_KEY);
    if (!raw) return;
    const parsed = JSON.parse(raw) as Record<string, Record<string, number>>;
    if (!parsed || typeof parsed !== 'object') return;
    for (const [fp, models] of Object.entries(parsed)) {
      if (!models || typeof models !== 'object') continue;
      const m = new Map<string, number>();
      for (const [modelId, until] of Object.entries(models)) {
        if (typeof until === 'number' && Number.isFinite(until)) {
          m.set(normalizeModelId(modelId), until);
        }
      }
      if (m.size > 0) {
        unavailableModelsMap.set(fp, m);
      }
    }
  } catch {
    // Ignore storage errors
  }
}

function persistUnavailableModels(): void {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return;
    const obj: Record<string, Record<string, number>> = {};
    for (const [fp, models] of unavailableModelsMap.entries()) {
      if (models.size === 0) continue;
      const rec: Record<string, number> = {};
      for (const [modelId, until] of models.entries()) {
        rec[modelId] = until;
      }
      obj[fp] = rec;
    }
    window.localStorage.setItem(UNAVAILABLE_MODELS_STORAGE_KEY, JSON.stringify(obj));
  } catch {
    // Ignore storage errors
  }
}

export function resetUnavailableModelsCache(): void {
  unavailableModelsMap.clear();
  unavailableModelsHydrated = true;
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      window.localStorage.removeItem(UNAVAILABLE_MODELS_STORAGE_KEY);
    }
  } catch {
    // Ignore storage errors
  }
}

export function markModelUnavailableForKey(
  apiKey: string,
  modelId: string,
  now = Date.now()
): void {
  const cleanKey = apiKey.trim();
  const id = normalizeModelId(modelId);
  if (!cleanKey || !id) return;
  hydrateUnavailableModels();
  const fp = getApiKeyFingerprint(cleanKey);
  let keyMap = unavailableModelsMap.get(fp);
  if (!keyMap) {
    keyMap = new Map<string, number>();
    unavailableModelsMap.set(fp, keyMap);
  }
  keyMap.set(id, now + UNAVAILABLE_MODEL_TTL_MS);
  persistUnavailableModels();
}

export function isModelUnavailableForKey(
  apiKey: string | undefined,
  modelId: string,
  now = Date.now()
): boolean {
  if (!apiKey || !apiKey.trim()) return false;
  hydrateUnavailableModels();
  const fp = getApiKeyFingerprint(apiKey);
  const keyMap = unavailableModelsMap.get(fp);
  if (!keyMap) return false;
  const id = normalizeModelId(modelId);
  const until = keyMap.get(id);
  if (until === undefined) return false;
  if (until > now) return true;
  keyMap.delete(id);
  if (keyMap.size === 0) unavailableModelsMap.delete(fp);
  persistUnavailableModels();
  return false;
}

export function getUnavailableModelsForKey(
  apiKey: string | undefined,
  now = Date.now()
): string[] {
  if (!apiKey || !apiKey.trim()) return [];
  hydrateUnavailableModels();
  const fp = getApiKeyFingerprint(apiKey);
  const keyMap = unavailableModelsMap.get(fp);
  if (!keyMap) return [];
  const active: string[] = [];
  let changed = false;
  for (const [id, until] of keyMap.entries()) {
    if (until > now) {
      active.push(id);
    } else {
      keyMap.delete(id);
      changed = true;
    }
  }
  if (changed) {
    if (keyMap.size === 0) unavailableModelsMap.delete(fp);
    persistUnavailableModels();
  }
  return active;
}

export function clearUnavailableModelsForKey(apiKey: string | undefined): void {
  if (!apiKey || !apiKey.trim()) return;
  hydrateUnavailableModels();
  const fp = getApiKeyFingerprint(apiKey);
  if (unavailableModelsMap.delete(fp)) {
    persistUnavailableModels();
  }
}

export function filterAvailableModelsForKey<T extends { id: string }>(
  models: T[],
  unavailableIds: Iterable<string>
): { available: T[]; hiddenIds: string[]; hiddenCount: number } {
  const hiddenSet = new Set(Array.from(unavailableIds, (id) => normalizeModelId(id)));
  if (hiddenSet.size === 0) {
    return { available: models, hiddenIds: [], hiddenCount: 0 };
  }
  const available: T[] = [];
  const hiddenIds: string[] = [];
  for (const m of models) {
    const norm = normalizeModelId(m.id);
    if (hiddenSet.has(norm)) {
      hiddenIds.push(norm);
    } else {
      available.push(m);
    }
  }
  return { available, hiddenIds, hiddenCount: hiddenIds.length };
}

function hydrateModelHealth(): void {
  if (modelHealthHydrated) return;
  modelHealthHydrated = true;
  try {
    if (typeof window === 'undefined' || !window.localStorage) return;
    const raw = window.localStorage.getItem(MODEL_HEALTH_STORAGE_KEY);
    if (!raw) return;
    const parsed = JSON.parse(raw) as Record<string, ModelHealthEntry>;
    if (!parsed || typeof parsed !== 'object') return;
    for (const [k, v] of Object.entries(parsed)) {
      if (v && typeof v === 'object' && typeof v.unhealthyUntilMs === 'number') {
        modelHealthMap.set(normalizeModelId(k), v);
      }
    }
  } catch {
    // Ignore storage failures
  }
}

function persistModelHealth(): void {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return;
    const obj: Record<string, ModelHealthEntry> = {};
    for (const [k, v] of modelHealthMap.entries()) {
      obj[k] = v;
    }
    window.localStorage.setItem(MODEL_HEALTH_STORAGE_KEY, JSON.stringify(obj));
  } catch {
    // Ignore storage failures
  }
}

export function resetModelHealth(): void {
  modelHealthMap.clear();
  modelHealthHydrated = true;
  lastConfiguredModelChain = [];
  resetUnavailableModelsCache();
  resetRejectedThinkingCache();
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      window.localStorage.removeItem(MODEL_HEALTH_STORAGE_KEY);
    }
  } catch {
    // Ignore storage failures
  }
}

export function getModelHealthState(
  modelId: string,
  now = Date.now()
): { healthy: boolean; entry?: ModelHealthEntry } {
  hydrateModelHealth();
  const id = normalizeModelId(modelId);
  const entry = modelHealthMap.get(id);
  if (!entry) return { healthy: true };
  if (entry.unhealthyUntilMs > now) {
    return { healthy: false, entry };
  }
  if (entry.unhealthyUntilMs > 0) {
    // Cooldown expired cleanly
    modelHealthMap.delete(id);
    persistModelHealth();
  }
  return { healthy: true };
}

export function isModelHealthy(modelId: string, now = Date.now()): boolean {
  return getModelHealthState(modelId, now).healthy;
}

export function markModelSuccess(modelId: string): void {
  hydrateModelHealth();
  const id = normalizeModelId(modelId);
  if (!id) return;
  if (modelHealthMap.has(id)) {
    modelHealthMap.delete(id);
    persistModelHealth();
  }
}

function getTimeZoneOffsetMs(utcMs: number, timeZone: string): number {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(new Date(utcMs));
  const read = (type: Intl.DateTimeFormatPartTypes) =>
    Number(parts.find((p) => p.type === type)?.value ?? 0);
  const asUtc = Date.UTC(
    read('year'),
    read('month') - 1,
    read('day'),
    read('hour') % 24,
    read('minute'),
    read('second')
  );
  return asUtc - utcMs;
}

/**
 * Google AI Studio / Gemini API free-tier daily quotas reset at midnight Pacific Time
 * (America/Los_Angeles, handling PST/PDT transitions automatically via Intl).
 */
export function nextPacificMidnightMs(nowMs: number = Date.now()): number {
  const laParts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'America/Los_Angeles',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(new Date(nowMs));
  const read = (type: Intl.DateTimeFormatPartTypes) =>
    Number(laParts.find((p) => p.type === type)?.value ?? 0);
  const targetLocalAsUtc = Date.UTC(
    read('year'),
    read('month') - 1,
    read('day') + 1,
    0,
    0,
    0,
    0
  );
  let candidate =
    targetLocalAsUtc - getTimeZoneOffsetMs(targetLocalAsUtc, 'America/Los_Angeles');
  candidate = targetLocalAsUtc - getTimeZoneOffsetMs(candidate, 'America/Los_Angeles');
  return candidate;
}

export function markModelFailure(
  modelId: string,
  info: {
    isOverloaded?: boolean;
    isRateLimit?: boolean;
    isDailyQuota?: boolean;
    retryAfterSec?: number;
    isTimeout?: boolean;
    isNotFound?: boolean;
  },
  now = Date.now()
): void {
  hydrateModelHealth();
  const id = normalizeModelId(modelId);
  if (!id) return;
  const prev = modelHealthMap.get(id) ?? {
    consecutiveOverloads: 0,
    unhealthyUntilMs: 0,
    lastUpdatedAtMs: now,
  };

  if (info.isNotFound) {
    modelHealthMap.set(id, {
      consecutiveOverloads: prev.consecutiveOverloads + 1,
      unhealthyUntilMs: Math.max(prev.unhealthyUntilMs, now + OVERLOAD_COOLDOWN_MS),
      reason: 'not_found',
      lastUpdatedAtMs: now,
    });
    persistModelHealth();
    return;
  }

  if (info.isTimeout) {
    modelHealthMap.set(id, {
      consecutiveOverloads: prev.consecutiveOverloads + 1,
      unhealthyUntilMs: Math.max(prev.unhealthyUntilMs, now + TIMEOUT_COOLDOWN_MS),
      reason: 'timeout',
      lastUpdatedAtMs: now,
    });
    persistModelHealth();
    return;
  }

  if (info.isRateLimit) {
    const until = info.isDailyQuota
      ? nextPacificMidnightMs(now)
      : now + Math.max(1, info.retryAfterSec ?? 20) * 1000;
    modelHealthMap.set(id, {
      consecutiveOverloads: prev.consecutiveOverloads,
      unhealthyUntilMs: Math.max(prev.unhealthyUntilMs, until),
      reason: info.isDailyQuota ? 'rate_limit_daily' : 'rate_limit_minute',
      lastUpdatedAtMs: now,
    });
    persistModelHealth();
    return;
  }

  if (info.isOverloaded) {
    const nextCount = prev.consecutiveOverloads + 1;
    const until = nextCount >= 2 ? now + OVERLOAD_COOLDOWN_MS : prev.unhealthyUntilMs;
    modelHealthMap.set(id, {
      consecutiveOverloads: nextCount,
      unhealthyUntilMs: until,
      reason: nextCount >= 2 ? 'overloaded' : prev.reason,
      lastUpdatedAtMs: now,
    });
    persistModelHealth();
  }
}

export function isLiteModelId(modelId: string): boolean {
  return /lite|flash-lite|8b/i.test(modelId);
}

/**
 * Keeps only user-selected backup models that still exist in the fetched model list,
 * preserving the user's exact order without ever auto-adding unselected models.
 */
export function reconcileFallbackOrderWithRemoved(
  savedOrder: string[] | undefined,
  models: Array<{ id: string }>
): { kept: string[]; removed: string[] } {
  const validIds: string[] = [];
  for (const m of models) {
    const norm = normalizeModelId(m.id);
    if (norm && !validIds.includes(norm)) {
      validIds.push(norm);
    }
  }
  if (validIds.length === 0) {
    return { kept: [], removed: [] };
  }
  const validSet = new Set(validIds);

  const kept: string[] = [];
  const removed: string[] = [];
  for (const id of savedOrder ?? []) {
    const norm = normalizeModelId(id);
    if (!norm) continue;
    if (validSet.has(norm)) {
      if (!kept.includes(norm)) {
        kept.push(norm);
      }
    } else if (!removed.includes(norm)) {
      removed.push(norm);
    }
  }
  return { kept, removed };
}

export function reconcileFallbackOrder(
  savedOrder: string[] | undefined,
  models: Array<{ id: string }>
): string[] {
  return reconcileFallbackOrderWithRemoved(savedOrder, models).kept;
}

export function selectHealthyModelQueue(params: {
  primaryModel: string;
  eligibleModels?: GeminiModel[];
  availableModels?: GeminiModel[];
  fallbackOrder?: string[];
  backupEnabled: boolean;
  apiKey?: string;
  now?: number;
}): { queue: string[]; skippedUnhealthy: string[]; skippedUnavailable: string[]; selectedBackupsCount: number } {
  const now = params.now ?? Date.now();
  const primary = normalizeModelId(params.primaryModel);
  const loadedPool = params.availableModels ?? params.eligibleModels ?? [];
  const loadedIds = new Set(loadedPool.map((m) => normalizeModelId(m.id)));

  if (!params.backupEnabled) {
    lastConfiguredModelChain = primary ? [primary] : [];
    return { queue: [primary], skippedUnhealthy: [], skippedUnavailable: [], selectedBackupsCount: 0 };
  }

  // Strictly use ONLY the backup models the user selected, in the exact user order.
  const orderedBackups: string[] = [];
  for (const fb of params.fallbackOrder ?? []) {
    const normalized = normalizeModelId(fb);
    if (!normalized || normalized === primary || orderedBackups.includes(normalized)) continue;
    if (loadedIds.size === 0 || loadedIds.has(normalized)) {
      orderedBackups.push(normalized);
    }
  }

  const allCandidates = [primary, ...orderedBackups];
  lastConfiguredModelChain = allCandidates.filter(Boolean);
  const skippedUnavailable: string[] = [];
  const availableCandidates: string[] = [];
  for (const id of allCandidates) {
    if (params.apiKey && isModelUnavailableForKey(params.apiKey, id, now)) {
      skippedUnavailable.push(id);
    } else {
      availableCandidates.push(id);
    }
  }

  const candidatePool = availableCandidates.length > 0 ? availableCandidates : allCandidates;
  const healthyCandidates: string[] = [];
  const skippedUnhealthy: string[] = [];

  for (const id of candidatePool) {
    if (isModelHealthy(id, now)) {
      healthyCandidates.push(id);
    } else {
      skippedUnhealthy.push(id);
    }
  }

  if (healthyCandidates.length > 0) {
    return {
      queue: healthyCandidates,
      skippedUnhealthy,
      skippedUnavailable,
      selectedBackupsCount: orderedBackups.length,
    };
  }

  // Every candidate in the user's primary + selected backups is currently marked unhealthy:
  // order soonest-recovering strictly within the user's configured list.
  const sortedByRecovery = [...candidatePool].sort((a, b) => {
    const ua = getModelHealthState(a, now).entry?.unhealthyUntilMs ?? 0;
    const ub = getModelHealthState(b, now).entry?.unhealthyUntilMs ?? 0;
    return ua - ub;
  });
  return {
    queue: sortedByRecovery.length > 0 ? sortedByRecovery : [primary],
    skippedUnhealthy,
    skippedUnavailable,
    selectedBackupsCount: orderedBackups.length,
  };
}

export interface ParsedGoogleErrorInfo {
  message: string;
  retryAfterSec?: number;
  isDailyQuota: boolean;
  quotaMetric?: string;
  isOverloaded: boolean;
  isRateLimit: boolean;
}

export function isOverloadStatusOrMessage(status?: number, msg = ''): boolean {
  if (status === 500 || status === 502 || status === 503) return true;
  return /high demand|experiencing high demand|overloaded|service unavailable|currently unavailable|server capacity|temporarily unavailable|model is busy|\b50[023]\b/i.test(
    msg
  );
}

export function isRateLimitStatusOrMessage(status?: number, msg = ''): boolean {
  if (status === 429) return true;
  return /\b429\b|resource_exhausted|quota|rate limit|too many requests/i.test(msg);
}

export function isGenuineNetworkError(err: unknown): boolean {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return true;
  if (err instanceof GeminiApiError && err.isNetworkError) return true;
  if (err instanceof TypeError) return true;
  const msg = err instanceof Error ? err.message : String(err || '');
  return /failed to fetch|networkerror|network request failed|err_internet_disconnected|econnrefused|enotfound|etimedout|econnreset|socket hang up/i.test(
    msg
  );
}

function formatHumanSwitchReason(reason?: string): string {
  const r = (reason || '').trim();
  const lower = r.toLowerCase();
  if (!r) return 'previous model was unavailable';
  if (lower.includes('daily')) return 'daily limit reached on previous model';
  if (lower.includes('rate limit') || lower.includes('429')) {
    return 'per-minute limit reached on previous model';
  }
  if (lower.includes('overload') || lower.includes('503') || lower.includes('busy')) {
    return 'previous model is busy';
  }
  if (lower.includes('not found') || lower.includes('404')) {
    return 'previous model is unavailable';
  }
  if (lower.includes('timed out') || lower.includes('timeout')) {
    return 'previous model took too long';
  }
  if (lower.includes('stalled')) {
    return 'previous model paused mid-response';
  }
  if (lower.includes('blocked')) {
    return 'previous model could not finish';
  }
  if (lower.includes('empty')) {
    return 'previous model returned an empty response';
  }
  if (lower.includes('network')) {
    return 'connection interrupted on previous model';
  }
  const stripped = r
    .replace(/\bhttp\s*\d{3}\b/gi, '')
    .replace(/\b[45]\d{2}\b/g, '')
    .replace(/resource_exhausted/gi, '')
    .replace(/\(\s*\)/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  return stripped || 'previous model was unavailable';
}

export interface FatalGenerationErrorClassification {
  fatal: boolean;
  userMessage: string;
}

/**
 * Determines whether a generation error should stop and show an error screen to the user.
 * Only genuinely unrecoverable conditions return fatal=true:
 *  1) Daily quota exhausted across ALL configured models (primary + backups)
 *  2) Auth / invalid or missing API key (401/403)
 *  3) Genuine network / offline error
 *  4) noBackupModelsSelected=true and the single configured model is currently unhealthy
 */
export function classifyFatalGenerationError(
  err: unknown,
  opts?: { configuredModels?: string[]; now?: number }
): FatalGenerationErrorClassification {
  const now = opts?.now ?? Date.now();
  const errObj =
    typeof err === 'object' && err !== null ? (err as Record<string, unknown>) : undefined;
  const status =
    typeof errObj?.status === 'number'
      ? errObj.status
      : typeof errObj?.httpStatus === 'number'
        ? errObj.httpStatus
        : undefined;
  const errorClass =
    typeof errObj?.errorClass === 'string'
      ? errObj.errorClass
      : err instanceof Error
        ? err.name
        : '';
  const msg = err instanceof Error ? err.message : String(err || 'Generation error');
  const lower = msg.toLowerCase();

  // 1. Auth / API key failure
  if (
    errorClass === 'LlmAuthError' ||
    status === 401 ||
    status === 403 ||
    lower.includes('api_key_invalid') ||
    lower.includes('api key not valid') ||
    lower.includes('no gemini api key configured') ||
    lower.includes('invalid api key') ||
    lower.includes('permission_denied') ||
    lower.includes('permission denied')
  ) {
    return {
      fatal: true,
      userMessage: lower.includes('no gemini api key configured')
        ? 'No Gemini API key is configured. Add your API key in Settings and try again.'
        : 'Your Gemini API key was rejected or lacks permission. Check or update your key in Settings and try again.',
    };
  }

  // 2. Offline / genuine transport failure
  if (
    (typeof navigator !== 'undefined' && navigator.onLine === false) ||
    errorClass === 'LlmNetworkError' ||
    isGenuineNetworkError(err)
  ) {
    return {
      fatal: true,
      userMessage:
        'Could not reach Gemini because your device appears offline or the network failed. Check your internet connection and try again.',
    };
  }

  const errModel = typeof errObj?.model === 'string' ? normalizeModelId(errObj.model) : '';
  const errChain = Array.isArray(errObj?.modelChain)
    ? Array.from(
        new Set(
          errObj.modelChain
            .map((m) => (typeof m === 'string' ? normalizeModelId(m) : ''))
            .filter(Boolean)
        )
      )
    : [];
  const configured = Array.from(
    new Set(
      (opts?.configuredModels && opts.configuredModels.length > 0
        ? opts.configuredModels
        : lastConfiguredModelChain.length > 0
          ? lastConfiguredModelChain
          : errChain.length > 0
            ? errChain
            : errModel
              ? [errModel]
              : []
      )
        .map((m) => normalizeModelId(m))
        .filter(Boolean)
    )
  );

  const isDailyErr = Boolean(errObj?.isDailyQuota);
  if (configured.length > 0) {
    const states = configured.map((id) => ({ id, state: getModelHealthState(id, now) }));
    const allMarkedDaily = states.every(
      ({ state }) => !state.healthy && state.entry?.reason === 'rate_limit_daily'
    );
    const noneInHealthMap = states.every(({ state }) => !state.entry && state.healthy);
    if (
      allMarkedDaily ||
      (isDailyErr &&
        noneInHealthMap &&
        (errChain.length === 0 || configured.every((id) => errChain.includes(id))))
    ) {
      const resetMs = nextPacificMidnightMs(now);
      let resetPhrase = 'midnight Pacific Time';
      try {
        const localStr = new Intl.DateTimeFormat(undefined, {
          hour: 'numeric',
          minute: '2-digit',
          timeZoneName: 'short',
        }).format(new Date(resetMs));
        resetPhrase = `midnight Pacific Time (${localStr} your local time)`;
      } catch {
        // Keep standard phrase
      }
      return {
        fatal: true,
        userMessage: `All of your configured Gemini models have reached today's free daily limit. Free quotas reset at ${resetPhrase}. Open Settings to add another model or try again after reset.`,
      };
    }
  } else if (isDailyErr) {
    const resetMs = nextPacificMidnightMs(now);
    return {
      fatal: true,
      userMessage: `Today's free daily limit has been reached for your configured model. Quotas reset at midnight Pacific Time (${new Date(resetMs).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })} your local time).`,
    };
  }

  // 4. Single model configured with no backups selected, and that single model is currently exhausted/unhealthy
  const noBackups = Boolean(errObj?.noBackupModelsSelected);
  const singleModel = configured[0] || errModel;
  if (
    noBackups &&
    configured.length <= 1 &&
    singleModel &&
    !getModelHealthState(singleModel, now).healthy
  ) {
    return {
      fatal: true,
      userMessage: `${singleModel} is temporarily unavailable and no backup models are selected. Open Settings -> Models to add backup models or switch your primary model.`,
    };
  }

  return {
    fatal: false,
    userMessage:
      'Gemini hit a temporary slowdown while building your video. Retrying or resuming from your saved progress should complete it.',
  };
}

export function parseGoogleErrorDetails(
  errBody: unknown,
  fallbackMessage: string,
  status?: number,
  retryAfterHeader?: string | null
): ParsedGoogleErrorInfo {
  let message = fallbackMessage;
  let retryAfterSec: number | undefined;
  let isDailyQuota = false;
  let quotaMetric: string | undefined;

  const bodyObj = errBody as
    | {
        error?: {
          message?: string;
          status?: string;
          details?: Array<{
            '@type'?: string;
            retryDelay?: string;
            violations?: Array<{
              quotaId?: string;
              quotaMetric?: string;
              description?: string;
            }>;
          }>;
        };
      }
    | undefined;

  if (bodyObj?.error?.message) {
    message = bodyObj.error.message;
  }

  for (const detail of bodyObj?.error?.details ?? []) {
    const typeName = (detail['@type'] || '').toLowerCase();
    if (typeName.includes('retryinfo') && detail.retryDelay) {
      const m = detail.retryDelay.match(/(\d+(?:\.\d+)?)\s*s/i);
      if (m) {
        const val = Math.ceil(Number(m[1]));
        if (Number.isFinite(val) && val > 0) {
          retryAfterSec = val;
        }
      }
    }
    if (typeName.includes('quotafailure') && Array.isArray(detail.violations)) {
      for (const v of detail.violations) {
        const metric = v.quotaMetric || v.quotaId || v.description || '';
        if (!quotaMetric && metric) quotaMetric = metric;
        if (/perday|requestsperday|rpd|daily/i.test(metric)) {
          isDailyQuota = true;
          quotaMetric = metric;
        }
      }
    }
  }

  if (retryAfterSec === undefined && retryAfterHeader) {
    const n = Number(retryAfterHeader);
    if (Number.isFinite(n) && n > 0) {
      retryAfterSec = Math.ceil(n);
    }
  }

  if (retryAfterSec === undefined) {
    const m = message.match(/retry(?:\s+after|\s+in)?\s+(\d+(?:\.\d+)?)\s*s/i);
    if (m) {
      const val = Math.ceil(Number(m[1]));
      if (Number.isFinite(val) && val > 0) {
        retryAfterSec = val;
      }
    }
  }

  if (!isDailyQuota && /per day|daily limit|requests per day|perday/i.test(message)) {
    isDailyQuota = true;
  }

  const isRateLimit = isRateLimitStatusOrMessage(status, message);
  const isOverloaded = !isRateLimit && isOverloadStatusOrMessage(status, message);

  return {
    message,
    retryAfterSec,
    isDailyQuota,
    quotaMetric,
    isOverloaded,
    isRateLimit,
  };
}

export function buildThinkingConfig(
  modelId: string,
  thinking?: GeminiThinkingMode,
  thinkingBudget?: number
): Record<string, unknown> | undefined {
  const lower = normalizeModelId(modelId).toLowerCase();
  const isGemini4NeonOrHydrogen =
    lower.includes('gemini-4-neon') ||
    lower.includes('gemini-4-hydrogen') ||
    lower.includes('4-neon') ||
    lower.includes('4-hydrogen');
  const isGemini4ArgonOrCarbon =
    lower.includes('gemini-4-argon') ||
    lower.includes('gemini-4-carbon') ||
    lower.includes('4-argon') ||
    lower.includes('4-carbon');
  const isGemini4 =
    lower.includes('gemini-4') || isGemini4NeonOrHydrogen || isGemini4ArgonOrCarbon;
  const isGemini3 = lower.includes('gemini-3');
  const isGemini3FlashLite =
    isGemini3 && (lower.includes('flash-lite') || lower.includes('lite'));
  const isGemini25 = lower.includes('2.5') || lower.includes('2-5');
  const isPro = lower.includes('pro');

  if (thinkingBudget !== undefined && !thinking) {
    if (isGemini4 || isGemini3) {
      return { thinkingLevel: 'LOW' };
    }
    if (isGemini25 && isPro && thinkingBudget < 128) {
      return { thinkingBudget: 128 };
    }
    return { thinkingBudget };
  }
  if (!thinking) return undefined;

  // Gemini 4 (Neon / Hydrogen / Argon / Carbon): uses thinkingLevel only.
  // Supported levels exclude MINIMAL (400) and exclude thinkingBudget (400).
  // Neon/Hydrogen support LOW|MEDIUM|HIGH|XHIGH; Argon/Carbon support LOW|MEDIUM|HIGH.
  if (isGemini4) {
    return { thinkingLevel: 'LOW' };
  }

  // Gemini 3: uses thinkingLevel only (never thinkingBudget, never XHIGH).
  // MINIMAL is only supported on Flash-Lite; other Gemini 3 models safely use LOW.
  if (isGemini3) {
    if (isGemini3FlashLite) {
      return { thinkingLevel: thinking === 'low' ? 'LOW' : 'MINIMAL' };
    }
    return { thinkingLevel: 'LOW' };
  }

  // Gemini 2.5: uses integer thinkingBudget (2.5 Pro minimum is 128; Flash/Lite support 0).
  if (isGemini25) {
    if (isPro) {
      return { thinkingBudget: 128 };
    }
    return { thinkingBudget: thinking === 'low' ? 128 : 0 };
  }

  return { thinkingBudget: thinking === 'low' ? 128 : 0 };
}

function isRetryableStatus(status: number): boolean {
  return status === 429 || status === 503 || status === 500 || status === 502 || status === 504;
}

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new DOMException('Aborted', 'AbortError'));
      return;
    }
    const timer = setTimeout(resolve, ms);
    signal?.addEventListener(
      'abort',
      () => {
        clearTimeout(timer);
        reject(new DOMException('Aborted', 'AbortError'));
      },
      { once: true }
    );
  });
}

const BLOCKED_FINISH_REASONS = new Set([
  'SAFETY',
  'RECITATION',
  'PROHIBITED_CONTENT',
  'BLOCKLIST',
  'SPII',
  'IMAGE_SAFETY',
  'MALFORMED_FUNCTION_CALL',
]);

function isBlockedOrEmptyFinish(finishReason: string, text: string): boolean {
  if (BLOCKED_FINISH_REASONS.has(finishReason)) return true;
  if (!text && finishReason !== 'MAX_TOKENS') return true;
  return false;
}

function computeOverloadRetryDelayMs(params: {
  overloadAttempt: number;
  retryAfterSec?: number;
  randomFn: () => number;
  remainingBudgetMs: number;
  usingMockSleep: boolean;
}): number {
  const baseDelay = OVERLOAD_BACKOFF_MS[params.overloadAttempt - 1] ?? 15_000;
  const jitterRatio = Math.max(0, Math.min(0.15, params.randomFn() * 0.15));
  let desiredDelay = Math.round(baseDelay * (1 + jitterRatio));
  if (params.retryAfterSec !== undefined && params.retryAfterSec > 0) {
    const headerMs = params.retryAfterSec * 1000;
    if (headerMs > desiredDelay) {
      desiredDelay = headerMs;
    }
  }
  if (params.usingMockSleep) {
    return desiredDelay;
  }
  return Math.min(Math.max(0, params.remainingBudgetMs - 1500), desiredDelay);
}

function formatModelFailureSummary(
  timings: ModelChainAttemptInfo[],
  fallbackMessage: string
): string {
  if (timings.length <= 1) return fallbackMessage;
  const parts = timings.map(
    (entry) =>
      `${entry.model}: ${entry.endReason || entry.switchReason || 'failed'} (${(entry.elapsedMs / 1000).toFixed(1)}s)`
  );
  return `All ${timings.length} models failed — ${parts.join('; ')}`;
}

/**
 * Reusable BYOK Gemini service for JEXRA.
 * Implements:
 * - Encrypted IndexedDB key retrieval
 * - Free / Paid key-type model filtering
 * - Per-model health tracking & strict user-selected backup order
 * - Per-model time slices & automatic backup failover on timeout, 5xx, 429, 404, blocked, or network errors (only to user-selected backups)
 * - Visible switch toast notification and detailed model timing metadata
 */
export async function callGemini(
  prompt: string,
  options: CallGeminiOptions = {}
): Promise<CallGeminiResult> {
  const apiKey = (options.apiKey ?? (await loadEncryptedApiKey()))?.trim();
  if (!apiKey) {
    throw new GeminiApiError('No Gemini API key configured. Add your key in Settings.', {
      isTransient: false,
      requestSent: false,
    });
  }
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    throw new GeminiApiError('No internet connection (device is offline).', {
      isTransient: false,
      isNetworkError: true,
      requestSent: false,
    });
  }

  const fetchImpl = options._fetch ?? fetch;
  const nowFn = options._now ?? Date.now;
  const sleepFn = options._sleep ?? sleep;
  const randomFn = options._random ?? Math.random;

  let storeState:
    | {
        settings: {
          selectedModel: string;
          backupEnabled: boolean;
          retryCount: 1 | 2 | 3;
          fallbackOrder: string[];
        };
        models: GeminiModel[];
        addToast: (t: Omit<ToastItem, 'id'>) => void;
        reconcileUnavailableModel?: (unavailableModelId: string, apiKey: string) => void;
      }
    | undefined;

  try {
    const { useAppStore } = await import('@/store/useAppStore');
    storeState = useAppStore.getState();
  } catch {
    // Store optional in isolated Node tests
  }

  const allModels = options.availableModels ?? storeState?.models ?? [];

  const backupEnabled = options.backupEnabled ?? storeState?.settings.backupEnabled ?? true;
  const notify = options.onToast ?? storeState?.addToast ?? (() => {});

  const primaryCandidate = normalizeModelId(
    options.model || storeState?.settings.selectedModel || allModels[0]?.id || ''
  );

  if (!primaryCandidate) {
    throw new GeminiApiError(
      'No compatible Gemini model available. Refresh your model list in Settings.',
      { isTransient: false, requestSent: false }
    );
  }

  const primaryModel = primaryCandidate;

  const { queue: candidateQueue, selectedBackupsCount } = selectHealthyModelQueue({
    primaryModel,
    availableModels: allModels,
    fallbackOrder: options.fallbackOrder ?? storeState?.settings.fallbackOrder,
    backupEnabled,
    apiKey,
    now: nowFn(),
  });

  const maxOverloadAttempts =
    options.maxAttempts !== undefined
      ? Math.min(MAX_OVERLOAD_ATTEMPTS_PER_MODEL, Math.max(1, options.maxAttempts))
      : MAX_OVERLOAD_ATTEMPTS_PER_MODEL;
  const perModelWindowMs = 60_000;
  const overallCapMs = Math.max(90_000, candidateQueue.length * perModelWindowMs);
  const callStartedAt = nowFn();
  let totalAttempts = 0;
  let totalWaitedMs = 0;
  let retryExtendedCapMs = 0;
  let sawOverload = false;
  let anyThinkingAdjusted = false;
  const triedModels: string[] = [];
  const modelTimings: ModelChainAttemptInfo[] = [];
  const switchReasons: string[] = [];
  let pendingSwitchReason = '';
  let anyRequestSent = false;
  let lastHttpStatus: number | undefined;
  let lastHeadersMs: number | undefined;
  let lastFirstDataMs: number | undefined;
  let lastError: GeminiApiError = new GeminiApiError('Gemini request failed.', {
    isTransient: false,
    model: primaryModel,
    requestSent: false,
  });

  for (let modelIdx = 0; modelIdx < candidateQueue.length; modelIdx++) {
    const remainingTotalMs = overallCapMs + retryExtendedCapMs - (nowFn() - callStartedAt);
    if (modelIdx > 0 && remainingTotalMs < 1500) {
      break;
    }

    const currentModel = candidateQueue[modelIdx];
    const hasNextCandidate = backupEnabled && modelIdx < candidateQueue.length - 1;
    const isFallbackModel = modelIdx > 0 || currentModel !== primaryModel;
    if (!triedModels.includes(currentModel)) {
      triedModels.push(currentModel);
    }

    if (modelIdx > 0 && backupEnabled) {
      const reasonText = formatHumanSwitchReason(pendingSwitchReason);
      options.onStatus?.({
        phase: 'model_switch',
        model: candidateQueue[modelIdx - 1],
        nextModel: currentModel,
        configuredWindowMs: perModelWindowMs,
        message: `Switching to backup ${currentModel} (${reasonText})...`,
      });
      if (!options.suppressSwitchToast) {
        notify({
          type: 'warning',
          title: `Switched to ${currentModel} because ${reasonText}`,
          message: `Previous model: ${candidateQueue[modelIdx - 1]}`,
        });
      }
    }

    const modelStartedAt = nowFn();
    let modelRetryExtendMs = 0;
    let modelFailureReason = '';
    let modelAttemptsCount = 0;
    let modelThinkingAdjusted = false;

    let allowThinkingConfig =
      options.thinking !== undefined || options.thinkingBudget !== undefined;
    let overloadAttempt = 0;
    let retried429Once = false;
    let genericAttempts = 0;
    const maxGenericAttempts = Math.min(
      3,
      Math.max(1, options.maxAttempts ?? options.retryCount ?? storeState?.settings.retryCount ?? 2)
    );

    const recordAttemptOutcome = (
      status: ModelChainAttemptInfo['status'],
      reason?: string
    ) => {
      const elapsedForModel = Math.max(1, nowFn() - modelStartedAt);
      modelTimings.push({
        model: currentModel,
        elapsedMs: elapsedForModel,
        status,
        ...(reason ? { switchReason: reason } : {}),
        configuredWindowMs: perModelWindowMs,
        actualWindowMs: elapsedForModel,
        endReason: reason || (status === 'ok' ? 'completed' : status),
        ...(modelThinkingAdjusted ? { thinkingAdjusted: true } : {}),
        attemptCount: modelAttemptsCount,
      });
      if (status === 'switched' && reason) {
        pendingSwitchReason = reason;
        switchReasons.push(`${currentModel}: ${reason}`);
      }
    };

    while (true) {
      const modelElapsedMs = nowFn() - modelStartedAt;
      const effectiveModelSliceMs = perModelWindowMs + modelRetryExtendMs;
      const remainingSliceMs = Math.min(
        overallCapMs + retryExtendedCapMs - (nowFn() - callStartedAt),
        effectiveModelSliceMs - modelElapsedMs
      );
      if (remainingSliceMs <= 400) {
        markModelFailure(currentModel, { isTimeout: true }, nowFn());
        modelFailureReason = `timed out after ${Math.round(modelElapsedMs / 1000)}s`;
        lastError = new GeminiApiError(
          `Model ${currentModel} timed out after ${Math.round(modelElapsedMs / 1000)}s.`,
          {
            status: 504,
            isTransient: true,
            isCallTimeout: true,
            timeoutPhase: 'per_call_cap',
            sawOverload,
            thinkingAdjusted: anyThinkingAdjusted,
            elapsedMs: nowFn() - callStartedAt,
            model: currentModel,
            attempts: totalAttempts,
            waitedMs: totalWaitedMs,
            modelChain: [...triedModels],
            modelTimings: [...modelTimings],
            switchReasons: [...switchReasons],
          }
        );
        recordAttemptOutcome(hasNextCandidate ? 'switched' : 'failed', modelFailureReason);
        break;
      }

      totalAttempts += 1;
      modelAttemptsCount += 1;
      let timedOut = false;
      let timeoutId: ReturnType<typeof setTimeout> | undefined;
      const attemptStartedAt = nowFn();
      let attemptRequestSent = false;
      let attemptHttpStatus: number | undefined;
      let attemptHeadersMs: number | undefined;
      let attemptFirstDataMs: number | undefined;
      try {
        const endpoint = `${GEMINI_API_BASE}/models/${encodeURIComponent(currentModel)}:generateContent`;
        let thinkingCfg = allowThinkingConfig
          ? buildThinkingConfig(currentModel, options.thinking, options.thinkingBudget)
          : undefined;
        if (thinkingCfg && isThinkingConfigRejected(currentModel, thinkingCfg)) {
          thinkingCfg = undefined;
          modelThinkingAdjusted = true;
          anyThinkingAdjusted = true;
        }
        const userParts: GeminiContentPart[] =
          options.parts && options.parts.length > 0
            ? [...options.parts, ...(prompt ? [{ text: prompt }] : [])]
            : [{ text: prompt }];
        const body: Record<string, unknown> = {
          contents: [{ role: 'user', parts: userParts }],
          generationConfig: {
            ...(options.temperature !== undefined ? { temperature: options.temperature } : {}),
            ...(options.maxOutputTokens !== undefined
              ? { maxOutputTokens: options.maxOutputTokens }
              : {}),
            ...(thinkingCfg ? { thinkingConfig: thinkingCfg } : {}),
            ...(options.responseMimeType ? { responseMimeType: options.responseMimeType } : {}),
            ...(options.responseSchema ? { responseSchema: options.responseSchema } : {}),
          },
        };

        if (options.systemInstruction) {
          body.systemInstruction = { parts: [{ text: options.systemInstruction }] };
        }

        options.onStatus?.({
          phase: 'request_sent',
          model: currentModel,
          attempt: modelAttemptsCount,
          maxAttempts: maxOverloadAttempts,
          configuredWindowMs: perModelWindowMs,
          message: `Waiting for ${currentModel} (attempt ${modelAttemptsCount})...`,
        });

        const timeoutController = new AbortController();
        timeoutId = setTimeout(() => {
          timedOut = true;
          timeoutController.abort();
        }, remainingSliceMs);
        const combinedSignal = AbortSignal.any(
          [timeoutController.signal, options.signal].filter((s): s is AbortSignal => Boolean(s))
        );

        attemptRequestSent = true;
        anyRequestSent = true;
        const res = await fetchImpl(endpoint, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'x-goog-api-key': apiKey,
          },
          body: JSON.stringify(body),
          signal: combinedSignal,
        });
        attemptHttpStatus = res.status;
        lastHttpStatus = res.status;
        attemptHeadersMs = Math.max(0, nowFn() - attemptStartedAt);
        lastHeadersMs = attemptHeadersMs;
        options.onStatus?.({
          phase: 'headers_received',
          model: currentModel,
          attempt: modelAttemptsCount,
          maxAttempts: maxOverloadAttempts,
          httpStatus: res.status,
          headersMs: attemptHeadersMs,
          message: `Connected to ${currentModel}, reading response...`,
        });

        if (!res.ok) {
          let rawErrBody: unknown = undefined;
          try {
            rawErrBody = await res.json();
          } catch {
            // Ignore non-JSON error payload
          }
          clearTimeout(timeoutId);
          timeoutId = undefined;

          const parsedErr = parseGoogleErrorDetails(
            rawErrBody,
            `Model ${currentModel} failed (${res.status})`,
            res.status,
            res.headers?.get?.('retry-after')
          );

          if (
            res.status === 400 &&
            allowThinkingConfig &&
            thinkingCfg &&
            isThinkingParameterError(parsedErr.message)
          ) {
            markThinkingConfigRejected(currentModel, thinkingCfg);
            allowThinkingConfig = false;
            modelThinkingAdjusted = true;
            anyThinkingAdjusted = true;
            options.onStatus?.({
              phase: 'thinking_adjusted',
              model: currentModel,
              attempt: modelAttemptsCount,
              message: `Thinking setting adjusted for ${currentModel}, retrying...`,
            });
            continue;
          }

          if (parsedErr.isOverloaded) {
            sawOverload = true;
          }

          const isNotFound = res.status === 404;
          const isAuth = res.status === 401 || res.status === 403;
          const isBadRequest = res.status === 400;
          const isSwitchable =
            !isAuth &&
            !isBadRequest &&
            (isNotFound ||
              isRetryableStatus(res.status) ||
              parsedErr.isOverloaded ||
              parsedErr.isRateLimit);

          lastError = new GeminiApiError(parsedErr.message, {
            status: res.status,
            httpStatus: res.status,
            requestSent: attemptRequestSent,
            headersMs: attemptHeadersMs,
            firstDataMs: attemptFirstDataMs,
            isTransient: isSwitchable,
            isOverloaded: parsedErr.isOverloaded,
            isRateLimit: parsedErr.isRateLimit,
            isDailyQuota: parsedErr.isDailyQuota,
            quotaMetric: parsedErr.quotaMetric,
            retryAfterSec: parsedErr.retryAfterSec,
            sawOverload,
            thinkingAdjusted: anyThinkingAdjusted,
            elapsedMs: nowFn() - callStartedAt,
            model: currentModel,
            attempts: totalAttempts,
            waitedMs: totalWaitedMs,
            modelChain: [...triedModels],
            modelTimings: [...modelTimings],
            switchReasons: [...switchReasons],
          });

          if (isAuth || isBadRequest) {
            modelFailureReason = isAuth
              ? `authentication failed (${res.status})`
              : `invalid request (${res.status})`;
            recordAttemptOutcome('failed', modelFailureReason);
            lastError.modelTimings = [...modelTimings];
            lastError.switchReasons = [...switchReasons];
            throw lastError;
          }

          if (isNotFound) {
            markModelUnavailableForKey(apiKey, currentModel, nowFn());
            markModelFailure(currentModel, { isNotFound: true }, nowFn());
            storeState?.reconcileUnavailableModel?.(currentModel, apiKey);
            modelFailureReason = 'was not found (404)';
            recordAttemptOutcome(hasNextCandidate ? 'switched' : 'failed', modelFailureReason);
            break;
          }

          if (parsedErr.isOverloaded) {
            markModelFailure(currentModel, { isOverloaded: true }, nowFn());
            overloadAttempt += 1;
            if (overloadAttempt < maxOverloadAttempts) {
              const delayMs = computeOverloadRetryDelayMs({
                overloadAttempt,
                retryAfterSec: parsedErr.retryAfterSec,
                randomFn,
                remainingBudgetMs: overallCapMs + retryExtendedCapMs - (nowFn() - callStartedAt),
                usingMockSleep: Boolean(options._sleep),
              });
              if (delayMs > 100 || options._sleep) {
                const waitSec = Math.max(1, Math.round(delayMs / 1000));
                options.onStatus?.({
                  phase: 'busy_wait',
                  model: currentModel,
                  attempt: overloadAttempt + 1,
                  maxAttempts: maxOverloadAttempts,
                  waitSec,
                  configuredWindowMs: perModelWindowMs,
                  message: `Google is busy, retrying in ${waitSec} s (${currentModel}, attempt ${overloadAttempt + 1} of ${maxOverloadAttempts})`,
                });
                await sleepFn(delayMs, options.signal);
                totalWaitedMs += delayMs;
                modelRetryExtendMs += delayMs;
                retryExtendedCapMs = Math.min(90_000, retryExtendedCapMs + delayMs);
                continue;
              }
            }
            modelFailureReason = '503 overloaded';
            recordAttemptOutcome(hasNextCandidate ? 'switched' : 'failed', modelFailureReason);
            break;
          }

          if (parsedErr.isRateLimit) {
            const waitSec = parsedErr.retryAfterSec ?? 20;
            const canWaitRateLimit =
              waitSec <= 10 || (!hasNextCandidate && waitSec <= 25);
            if (
              options.maxAttempts !== 1 &&
              !parsedErr.isDailyQuota &&
              !retried429Once &&
              parsedErr.retryAfterSec !== undefined &&
              canWaitRateLimit &&
              (Boolean(options._sleep) || waitSec * 1000 <= remainingSliceMs - 1000)
            ) {
              retried429Once = true;
              const delayMs = waitSec * 1000;
              options.onStatus?.({
                phase: 'busy_wait',
                model: currentModel,
                waitSec,
                message: `Free-tier breather on ${currentModel}, retrying in ${waitSec} s...`,
              });
              await sleepFn(delayMs, options.signal);
              totalWaitedMs += delayMs;
              modelRetryExtendMs += delayMs;
              retryExtendedCapMs = Math.min(90_000, retryExtendedCapMs + delayMs);
              continue;
            }
            markModelFailure(
              currentModel,
              { isRateLimit: true, isDailyQuota: parsedErr.isDailyQuota, retryAfterSec: waitSec },
              nowFn()
            );
            modelFailureReason = parsedErr.isDailyQuota ? 'daily quota exhausted' : '429 rate limit';
            recordAttemptOutcome(hasNextCandidate ? 'switched' : 'failed', modelFailureReason);
            break;
          }

          genericAttempts += 1;
          if (isRetryableStatus(res.status) && !hasNextCandidate && genericAttempts < maxGenericAttempts) {
            const delayMs = 600 * Math.pow(2, genericAttempts - 1);
            await sleepFn(delayMs, options.signal);
            totalWaitedMs += delayMs;
            continue;
          }
          modelFailureReason = `HTTP ${res.status} error`;
          recordAttemptOutcome(hasNextCandidate ? 'switched' : 'failed', modelFailureReason);
          break;
        }

        const json = (await res.json()) as {
          candidates?: Array<{
            finishReason?: string;
            content?: { parts?: Array<{ text?: string; thought?: boolean }> };
          }>;
          usageMetadata?: {
            promptTokenCount?: number;
            candidatesTokenCount?: number;
            thoughtsTokenCount?: number;
            totalTokenCount?: number;
          };
        };
        clearTimeout(timeoutId);
        timeoutId = undefined;
        attemptFirstDataMs = Math.max(attemptHeadersMs ?? 0, nowFn() - attemptStartedAt);
        lastFirstDataMs = attemptFirstDataMs;

        const firstCandidate = json.candidates?.[0];
        const finishReason = firstCandidate?.finishReason || 'UNKNOWN';
        const text =
          firstCandidate?.content?.parts
            ?.filter((part) => !part.thought)
            .map((part) => part.text ?? '')
            .join('')
            .trim() ?? '';

        const usage: GeminiUsageStats = {
          prompt: json.usageMetadata?.promptTokenCount ?? 0,
          output: json.usageMetadata?.candidatesTokenCount ?? 0,
          thoughts: json.usageMetadata?.thoughtsTokenCount ?? 0,
          total: json.usageMetadata?.totalTokenCount ?? 0,
        };

        if (isBlockedOrEmptyFinish(finishReason, text)) {
          const isSafetyBlocked = BLOCKED_FINISH_REASONS.has(finishReason);
          const reasonLabel = isSafetyBlocked
            ? `blocked (${finishReason})`
            : `empty response (${finishReason})`;
          lastError = new GeminiApiError(
            `Model ${currentModel} returned ${reasonLabel}.`,
            {
              isTransient: true,
              sawOverload,
              thinkingAdjusted: anyThinkingAdjusted,
              elapsedMs: nowFn() - callStartedAt,
              model: currentModel,
              usage,
              finishReason,
              maxOutputTokens: options.maxOutputTokens,
              responseFailureKind: isSafetyBlocked ? 'safety_blocked' : 'empty',
              attempts: totalAttempts,
              waitedMs: totalWaitedMs,
              modelChain: [...triedModels],
              modelTimings: [...modelTimings],
              switchReasons: [...switchReasons],
              requestSent: attemptRequestSent,
              httpStatus: attemptHttpStatus,
              headersMs: attemptHeadersMs,
              firstDataMs: attemptFirstDataMs,
            }
          );
          if (!hasNextCandidate && genericAttempts + 1 < maxGenericAttempts && !isSafetyBlocked) {
            genericAttempts += 1;
            const delayMs = 600 * Math.pow(2, genericAttempts - 1);
            await sleepFn(delayMs, options.signal);
            totalWaitedMs += delayMs;
            continue;
          }
          modelFailureReason = reasonLabel;
          recordAttemptOutcome(hasNextCandidate ? 'switched' : 'failed', modelFailureReason);
          break;
        }

        markModelSuccess(currentModel);
        recordAttemptOutcome('ok');

        if (!options.suppressToast && !isFallbackModel) {
          notify({
            type: 'success',
            title: `Model used: ${currentModel}`,
          });
        }

        return {
          text,
          modelUsed: currentModel,
          usedFallback: isFallbackModel,
          attempts: totalAttempts,
          waitedMs: totalWaitedMs,
          modelChain: [...triedModels],
          modelTimings: [...modelTimings],
          switchReasons: [...switchReasons],
          ...(anyThinkingAdjusted ? { thinkingAdjusted: true } : {}),
          finishReason,
          usage,
          requestSent: anyRequestSent,
          httpStatus: attemptHttpStatus,
          headersMs: attemptHeadersMs,
          firstDataMs: attemptFirstDataMs,
          raw: json,
        };
      } catch (err) {
        if (timeoutId !== undefined) {
          clearTimeout(timeoutId);
          timeoutId = undefined;
        }
        if (options.signal?.aborted) {
          throw err instanceof DOMException && err.name === 'AbortError'
            ? err
            : new DOMException('Aborted', 'AbortError');
        }
        if (timedOut) {
          markModelFailure(currentModel, { isTimeout: true }, nowFn());
          modelFailureReason = `timed out after ${Math.round((nowFn() - modelStartedAt) / 1000)}s`;
          lastError = new GeminiApiError(
            `Model ${currentModel} timed out after ${Math.round((nowFn() - modelStartedAt) / 1000)}s.`,
            {
              status: 504,
              isTransient: true,
              isCallTimeout: true,
              timeoutPhase: 'per_call_cap',
              sawOverload,
              thinkingAdjusted: anyThinkingAdjusted,
              elapsedMs: nowFn() - callStartedAt,
              model: currentModel,
              attempts: totalAttempts,
              waitedMs: totalWaitedMs,
              modelChain: [...triedModels],
              modelTimings: [...modelTimings],
              switchReasons: [...switchReasons],
              requestSent: attemptRequestSent,
              httpStatus: attemptHttpStatus,
              headersMs: attemptHeadersMs,
              firstDataMs: attemptFirstDataMs,
            }
          );
          recordAttemptOutcome(hasNextCandidate ? 'switched' : 'failed', modelFailureReason);
          break;
        }
        if (err instanceof DOMException && err.name === 'AbortError') {
          throw err;
        }
        if (
          err instanceof GeminiApiError &&
          (err.status === 401 || err.status === 403 || err.status === 400)
        ) {
          throw err;
        }

        const netErr = isGenuineNetworkError(err);
        const offline = typeof navigator !== 'undefined' && navigator.onLine === false;
        lastError =
          err instanceof GeminiApiError
            ? err
            : new GeminiApiError(
                err instanceof Error ? err.message : 'Network error calling Gemini API.',
                {
                  isTransient: !offline,
                  isNetworkError: netErr,
                  sawOverload,
                  thinkingAdjusted: anyThinkingAdjusted,
                  elapsedMs: nowFn() - callStartedAt,
                  model: currentModel,
                  attempts: totalAttempts,
                  waitedMs: totalWaitedMs,
                  modelChain: [...triedModels],
                  modelTimings: [...modelTimings],
                  switchReasons: [...switchReasons],
                  requestSent: attemptRequestSent,
                  httpStatus: attemptHttpStatus,
                  headersMs: attemptHeadersMs,
                  firstDataMs: attemptFirstDataMs,
                }
              );

        if (offline) {
          recordAttemptOutcome('failed', 'device offline');
          lastError.modelTimings = [...modelTimings];
          lastError.switchReasons = [...switchReasons];
          throw lastError;
        }

        genericAttempts += 1;
        if (!hasNextCandidate && genericAttempts < maxGenericAttempts) {
          const delayMs = 600 * Math.pow(2, genericAttempts - 1);
          await sleepFn(delayMs, options.signal);
          totalWaitedMs += delayMs;
          continue;
        }
        modelFailureReason = netErr ? 'network error' : 'request failed';
        recordAttemptOutcome(hasNextCandidate ? 'switched' : 'failed', modelFailureReason);
        break;
      }
    }

    if (!backupEnabled) {
      break;
    }
  }

  lastError.attempts = totalAttempts;
  lastError.waitedMs = totalWaitedMs;
  lastError.elapsedMs = nowFn() - callStartedAt;
  lastError.sawOverload = lastError.sawOverload || sawOverload;
  lastError.thinkingAdjusted = lastError.thinkingAdjusted || anyThinkingAdjusted;
  lastError.modelChain = [...triedModels];
  lastError.modelTimings = [...modelTimings];
  lastError.switchReasons = [...switchReasons];
  if (lastError.requestSent === undefined) lastError.requestSent = anyRequestSent;
  if (lastError.httpStatus === undefined && lastHttpStatus !== undefined) lastError.httpStatus = lastHttpStatus;
  if (lastError.headersMs === undefined && lastHeadersMs !== undefined) lastError.headersMs = lastHeadersMs;
  if (lastError.firstDataMs === undefined && lastFirstDataMs !== undefined) lastError.firstDataMs = lastFirstDataMs;
  lastError.message = formatModelFailureSummary(modelTimings, lastError.message);
  if (backupEnabled && selectedBackupsCount === 0) {
    lastError.noBackupModelsSelected = true;
    if (!lastError.message.toLowerCase().includes('no backup models')) {
      lastError.message = `${lastError.message} No backup models are selected in Settings — open Settings -> Models to select backup models or switch your primary model.`;
    }
  }
  throw lastError;
}

export interface CallGeminiStreamOptions extends CallGeminiOptions {
  onChunk?: (textSoFar: string) => void;
  idleTimeoutMs?: number;
  firstTokenTimeoutMs?: number;
  timeoutMs?: number;
  maxAttempts?: number;
}

export type GeminiTimeoutPhase = 'ttft' | 'stream_idle' | 'per_call_cap' | 'global_deadline';

export class GeminiApiError extends Error {
  status?: number;
  isTransient: boolean;
  isIdleTimeout: boolean;
  isCallTimeout: boolean;
  isOverloaded: boolean;
  isRateLimit: boolean;
  isDailyQuota: boolean;
  isNetworkError: boolean;
  quotaMetric?: string;
  retryAfterSec?: number;
  model?: string;
  usage?: GeminiUsageStats;
  attempts?: number;
  waitedMs?: number;
  elapsedMs?: number;
  timeoutPhase?: GeminiTimeoutPhase;
  sawOverload?: boolean;
  noBackupModelsSelected?: boolean;
  modelChain?: string[];
  modelTimings?: ModelChainAttemptInfo[];
  switchReasons?: string[];
  thinkingAdjusted?: boolean;
  finishReason?: string;
  maxOutputTokens?: number;
  responseFailureKind?: 'truncated' | 'invalid_json' | 'safety_blocked' | 'empty';
  requestSent?: boolean;
  httpStatus?: number;
  headersMs?: number;
  firstDataMs?: number;

  constructor(
    message: string,
    opts?: {
      status?: number;
      isTransient?: boolean;
      isIdleTimeout?: boolean;
      isCallTimeout?: boolean;
      isOverloaded?: boolean;
      isRateLimit?: boolean;
      isDailyQuota?: boolean;
      isNetworkError?: boolean;
      quotaMetric?: string;
      retryAfterSec?: number;
      model?: string;
      usage?: GeminiUsageStats;
      attempts?: number;
      waitedMs?: number;
      elapsedMs?: number;
      timeoutPhase?: GeminiTimeoutPhase;
      sawOverload?: boolean;
      noBackupModelsSelected?: boolean;
      modelChain?: string[];
      modelTimings?: ModelChainAttemptInfo[];
      switchReasons?: string[];
      thinkingAdjusted?: boolean;
      finishReason?: string;
      maxOutputTokens?: number;
      responseFailureKind?: 'truncated' | 'invalid_json' | 'safety_blocked' | 'empty';
      requestSent?: boolean;
      httpStatus?: number;
      headersMs?: number;
      firstDataMs?: number;
    }
  ) {
    super(message);
    this.name = 'GeminiApiError';
    this.status = opts?.status;
    this.isTransient = Boolean(opts?.isTransient);
    this.isIdleTimeout = Boolean(opts?.isIdleTimeout);
    this.isCallTimeout = Boolean(opts?.isCallTimeout);
    this.isOverloaded = Boolean(opts?.isOverloaded);
    this.isRateLimit = Boolean(opts?.isRateLimit);
    this.isDailyQuota = Boolean(opts?.isDailyQuota);
    this.isNetworkError = Boolean(opts?.isNetworkError);
    this.quotaMetric = opts?.quotaMetric;
    this.retryAfterSec = opts?.retryAfterSec;
    this.model = opts?.model;
    this.usage = opts?.usage;
    this.attempts = opts?.attempts;
    this.waitedMs = opts?.waitedMs;
    this.elapsedMs = opts?.elapsedMs;
    this.timeoutPhase = opts?.timeoutPhase;
    this.sawOverload = opts?.sawOverload;
    this.noBackupModelsSelected = opts?.noBackupModelsSelected;
    this.modelChain = opts?.modelChain ? [...opts.modelChain] : undefined;
    this.modelTimings = opts?.modelTimings ? [...opts.modelTimings] : undefined;
    this.switchReasons = opts?.switchReasons ? [...opts.switchReasons] : undefined;
    this.thinkingAdjusted = opts?.thinkingAdjusted;
    this.finishReason = opts?.finishReason;
    this.maxOutputTokens = opts?.maxOutputTokens;
    this.responseFailureKind = opts?.responseFailureKind;
    this.requestSent = opts?.requestSent;
    this.httpStatus = opts?.httpStatus ?? opts?.status;
    this.headersMs = opts?.headersMs;
    this.firstDataMs = opts?.firstDataMs;
  }
}

interface GeminiStreamChunkPayload {
  candidates?: Array<{
    finishReason?: string;
    content?: { parts?: Array<{ text?: string; thought?: boolean }> };
  }>;
  usageMetadata?: {
    promptTokenCount?: number;
    candidatesTokenCount?: number;
    thoughtsTokenCount?: number;
    totalTokenCount?: number;
  };
}

/**
 * Streaming BYOK Gemini call via :streamGenerateContent?alt=sse.
 * - Per-model time slices across candidate models so a silent/stalled primary leaves ample time for backups
 * - Separate TTFT timeout & post-first-token stream idle timeout
 * - Immediate cooldown + failover on stall/timeout, 404, 5xx overload, 429, blocked/empty, or online network error
 * - Fails fast without switching on 401/403 (bad key) or non-thinking 400 invalid-request
 */
export async function callGeminiStream(
  prompt: string,
  options: CallGeminiStreamOptions = {}
): Promise<CallGeminiResult> {
  const apiKey = (options.apiKey ?? (await loadEncryptedApiKey()))?.trim();
  if (!apiKey) {
    throw new GeminiApiError('No Gemini API key configured. Add your key in Settings.', {
      isTransient: false,
      requestSent: false,
    });
  }
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    throw new GeminiApiError('No internet connection (device is offline).', {
      isTransient: false,
      isNetworkError: true,
      requestSent: false,
    });
  }

  const fetchImpl = options._fetch ?? fetch;
  const nowFn = options._now ?? Date.now;
  const sleepFn = options._sleep ?? sleep;
  const randomFn = options._random ?? Math.random;

  let storeState:
    | {
        settings: {
          selectedModel: string;
          backupEnabled: boolean;
          retryCount: 1 | 2 | 3;
          fallbackOrder: string[];
        };
        models: GeminiModel[];
        addToast: (t: Omit<ToastItem, 'id'>) => void;
        reconcileUnavailableModel?: (unavailableModelId: string, apiKey: string) => void;
      }
    | undefined;

  try {
    const { useAppStore } = await import('@/store/useAppStore');
    storeState = useAppStore.getState();
  } catch {
    // Store optional in isolated Node tests
  }

  const allModels = options.availableModels ?? storeState?.models ?? [];

  const backupEnabled = options.backupEnabled ?? storeState?.settings.backupEnabled ?? true;
  const notify = options.onToast ?? storeState?.addToast ?? (() => {});

  const primaryCandidate = normalizeModelId(
    options.model || storeState?.settings.selectedModel || allModels[0]?.id || ''
  );

  if (!primaryCandidate) {
    throw new GeminiApiError(
      'No compatible Gemini model available. Refresh your model list in Settings.',
      { isTransient: false, requestSent: false }
    );
  }

  const primaryModel = primaryCandidate;

  const { queue: candidateQueue, selectedBackupsCount } = selectHealthyModelQueue({
    primaryModel,
    availableModels: allModels,
    fallbackOrder: options.fallbackOrder ?? storeState?.settings.fallbackOrder,
    backupEnabled,
    apiKey,
    now: nowFn(),
  });

  const maxOverloadAttempts = Math.min(
    MAX_OVERLOAD_ATTEMPTS_PER_MODEL,
    Math.max(1, options.maxAttempts ?? MAX_OVERLOAD_ATTEMPTS_PER_MODEL)
  );
  const idleTimeoutMs = Math.max(500, options.idleTimeoutMs ?? 25_000);
  // Every model attempt gets the full configured first-token window (never shrunk or split)
  const firstTokenTimeoutMs =
    options.firstTokenTimeoutMs !== undefined
      ? Math.max(500, options.firstTokenTimeoutMs)
      : options.idleTimeoutMs !== undefined && options.idleTimeoutMs < 10_000
        ? idleTimeoutMs
        : Math.max(idleTimeoutMs, 45_000);
  const defaultMultiCandidateCap = Math.max(
    75_000,
    candidateQueue.length * (firstTokenTimeoutMs + idleTimeoutMs + 15_000)
  );
  const overallCapMs = Math.max(
    1000,
    options.timeoutMs !== undefined ? options.timeoutMs : defaultMultiCandidateCap
  );
  const callStartedAt = nowFn();

  let totalAttempts = 0;
  let totalWaitedMs = 0;
  let retryExtendedCapMs = 0;
  let sawOverload = false;
  let anyThinkingAdjusted = false;
  const triedModels: string[] = [];
  const modelTimings: ModelChainAttemptInfo[] = [];
  const switchReasons: string[] = [];
  let pendingSwitchReason = '';
  let anyRequestSent = false;
  let lastHttpStatus: number | undefined;
  let lastHeadersMs: number | undefined;
  let lastFirstDataMs: number | undefined;
  let lastError: GeminiApiError = new GeminiApiError('Gemini stream failed.', {
    isTransient: false,
    model: primaryModel,
    requestSent: false,
  });

  for (let modelIdx = 0; modelIdx < candidateQueue.length; modelIdx++) {
    const remainingTotalMs = overallCapMs + retryExtendedCapMs - (nowFn() - callStartedAt);
    if (modelIdx > 0 && remainingTotalMs < firstTokenTimeoutMs) {
      // Stop cleanly instead of launching a truncated backup window smaller than firstTokenTimeoutMs
      const skippedModel = candidateQueue[modelIdx];
      lastError = new GeminiApiError(
        `Stopped before trying backup ${skippedModel}: remaining time budget (${Math.max(0, Math.round(remainingTotalMs / 1000))}s) is smaller than the configured ${Math.round(firstTokenTimeoutMs / 1000)}s response window.`,
        {
          status: 504,
          isTransient: true,
          isCallTimeout: true,
          timeoutPhase: 'global_deadline',
          sawOverload,
          thinkingAdjusted: anyThinkingAdjusted,
          elapsedMs: nowFn() - callStartedAt,
          model: lastError.model || candidateQueue[modelIdx - 1],
          attempts: totalAttempts,
          waitedMs: totalWaitedMs,
          modelChain: [...triedModels],
          modelTimings: [...modelTimings],
          switchReasons: [...switchReasons],
        }
      );
      break;
    }

    const currentModel = candidateQueue[modelIdx];
    const hasNextCandidate = backupEnabled && modelIdx < candidateQueue.length - 1;
    const isFallbackModel = modelIdx > 0 || currentModel !== primaryModel;
    if (!triedModels.includes(currentModel)) {
      triedModels.push(currentModel);
    }

    if (modelIdx > 0 && backupEnabled) {
      const reasonText = formatHumanSwitchReason(pendingSwitchReason);
      options.onStatus?.({
        phase: 'model_switch',
        model: candidateQueue[modelIdx - 1],
        nextModel: currentModel,
        configuredWindowMs: firstTokenTimeoutMs,
        message: `Switching to backup ${currentModel} (${reasonText})...`,
      });
      if (!options.suppressSwitchToast) {
        notify({
          type: 'warning',
          title: `Switched to ${currentModel} because ${reasonText}`,
          message: `Previous model: ${candidateQueue[modelIdx - 1]}`,
        });
      }
    }

    const modelStartedAt = nowFn();
    let allowThinkingConfig =
      options.thinking !== undefined || options.thinkingBudget !== undefined;
    let modelFailureReason = '';
    let modelAttemptsCount = 0;
    let modelThinkingAdjusted = false;
    let overloadAttempt = 0;
    let retried429Once = false;
    let genericAttempts = 0;

    const recordAttemptOutcome = (
      status: ModelChainAttemptInfo['status'],
      reason?: string
    ) => {
      const elapsedForModel = Math.max(1, nowFn() - modelStartedAt);
      modelTimings.push({
        model: currentModel,
        elapsedMs: elapsedForModel,
        status,
        ...(reason ? { switchReason: reason } : {}),
        configuredWindowMs: firstTokenTimeoutMs,
        actualWindowMs: elapsedForModel,
        endReason: reason || (status === 'ok' ? 'completed' : status),
        ...(modelThinkingAdjusted ? { thinkingAdjusted: true } : {}),
        attemptCount: modelAttemptsCount,
      });
      if (status === 'switched' && reason) {
        pendingSwitchReason = reason;
        switchReasons.push(`${currentModel}: ${reason}`);
      }
    };

    while (true) {
      const elapsedTotal = nowFn() - callStartedAt;
      const effectiveCapMs = overallCapMs + retryExtendedCapMs;
      const remainingTotalCapMs = effectiveCapMs - elapsedTotal;

      // Give every attempt its full configured firstTokenTimeoutMs (only clamped if caller explicitly set an overall timeoutMs < firstTokenTimeoutMs)
      const candidateTtftMs =
        options.timeoutMs !== undefined
          ? Math.min(firstTokenTimeoutMs, Math.max(500, remainingTotalCapMs))
          : firstTokenTimeoutMs;

      if (remainingTotalCapMs <= 400 || (options.timeoutMs !== undefined && modelAttemptsCount > 0 && remainingTotalCapMs < candidateTtftMs)) {
        markModelFailure(currentModel, { isTimeout: true }, nowFn());
        modelFailureReason = `timed out after ${Math.round((nowFn() - modelStartedAt) / 1000)}s`;
        lastError = new GeminiApiError(
          `Model ${currentModel} exceeded available stage time budget (${Math.round(effectiveCapMs / 1000)}s).`,
          {
            status: 504,
            isTransient: true,
            isCallTimeout: true,
            timeoutPhase: 'per_call_cap',
            sawOverload,
            thinkingAdjusted: anyThinkingAdjusted,
            elapsedMs: elapsedTotal,
            model: currentModel,
            attempts: totalAttempts,
            waitedMs: totalWaitedMs,
            modelChain: [...triedModels],
            modelTimings: [...modelTimings],
            switchReasons: [...switchReasons],
          }
        );
        recordAttemptOutcome(hasNextCandidate ? 'switched' : 'failed', modelFailureReason);
        break;
      }

      totalAttempts += 1;
      modelAttemptsCount += 1;
      let ttftTimedOut = false;
      let idleTimedOut = false;
      let callTimedOut = false;
      let hasReceivedFirstChunk = false;
      const attemptStartedAt = nowFn();
      let attemptRequestSent = false;
      let attemptHttpStatus: number | undefined;
      let attemptHeadersMs: number | undefined;
      let attemptFirstDataMs: number | undefined;
      let ttftTimer: ReturnType<typeof setTimeout> | undefined;
      let idleTimer: ReturnType<typeof setTimeout> | undefined;
      let capTimer: ReturnType<typeof setTimeout> | undefined;
      const attemptAbort = new AbortController();
      let streamUsage: GeminiUsageStats = { prompt: 0, output: 0, thoughts: 0, total: 0 };

      const startTtftTimer = () => {
        if (ttftTimer !== undefined) clearTimeout(ttftTimer);
        ttftTimer = setTimeout(() => {
          if (!hasReceivedFirstChunk) {
            ttftTimedOut = true;
            attemptAbort.abort();
          }
        }, candidateTtftMs);
      };

      const resetIdleTimer = () => {
        if (ttftTimer !== undefined) {
          clearTimeout(ttftTimer);
          ttftTimer = undefined;
        }
        if (idleTimer !== undefined) clearTimeout(idleTimer);
        const capLeft = Math.max(500, effectiveCapMs - (nowFn() - callStartedAt));
        idleTimer = setTimeout(() => {
          idleTimedOut = true;
          attemptAbort.abort();
        }, Math.min(idleTimeoutMs, capLeft));
      };

      const clearTimers = () => {
        if (ttftTimer !== undefined) {
          clearTimeout(ttftTimer);
          ttftTimer = undefined;
        }
        if (idleTimer !== undefined) {
          clearTimeout(idleTimer);
          idleTimer = undefined;
        }
        if (capTimer !== undefined) {
          clearTimeout(capTimer);
          capTimer = undefined;
        }
      };

      try {
        const endpoint = `${GEMINI_API_BASE}/models/${encodeURIComponent(currentModel)}:streamGenerateContent?alt=sse`;
        let thinkingCfg = allowThinkingConfig
          ? buildThinkingConfig(currentModel, options.thinking, options.thinkingBudget)
          : undefined;
        if (thinkingCfg && isThinkingConfigRejected(currentModel, thinkingCfg)) {
          thinkingCfg = undefined;
          modelThinkingAdjusted = true;
          anyThinkingAdjusted = true;
        }

        const userParts: GeminiContentPart[] =
          options.parts && options.parts.length > 0
            ? [...options.parts, ...(prompt ? [{ text: prompt }] : [])]
            : [{ text: prompt }];

        const body: Record<string, unknown> = {
          contents: [{ role: 'user', parts: userParts }],
          generationConfig: {
            ...(options.temperature !== undefined ? { temperature: options.temperature } : {}),
            ...(options.maxOutputTokens !== undefined
              ? { maxOutputTokens: options.maxOutputTokens }
              : {}),
            ...(thinkingCfg ? { thinkingConfig: thinkingCfg } : {}),
            ...(options.responseMimeType ? { responseMimeType: options.responseMimeType } : {}),
            ...(options.responseSchema ? { responseSchema: options.responseSchema } : {}),
          },
        };

        if (options.systemInstruction) {
          body.systemInstruction = { parts: [{ text: options.systemInstruction }] };
        }

        const attemptCapMs = Math.max(candidateTtftMs + 200, remainingTotalCapMs);
        capTimer = setTimeout(() => {
          callTimedOut = true;
          attemptAbort.abort();
        }, attemptCapMs);
        // Measure full TTFT window before first chunk arrives; post-first-token idleTimer starts ONLY after first data arrives
        startTtftTimer();

        options.onStatus?.({
          phase: 'request_sent',
          model: currentModel,
          attempt: modelAttemptsCount,
          maxAttempts: maxOverloadAttempts,
          configuredWindowMs: candidateTtftMs,
          message: `Waiting for first data from ${currentModel} (attempt ${modelAttemptsCount} of ${maxOverloadAttempts})...`,
        });

        const combinedSignal = AbortSignal.any(
          [attemptAbort.signal, options.signal].filter((s): s is AbortSignal => Boolean(s))
        );

        attemptRequestSent = true;
        anyRequestSent = true;
        const res = await fetchImpl(endpoint, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'x-goog-api-key': apiKey,
          },
          body: JSON.stringify(body),
          signal: combinedSignal,
        });
        attemptHttpStatus = res.status;
        lastHttpStatus = res.status;
        attemptHeadersMs = Math.max(0, nowFn() - attemptStartedAt);
        lastHeadersMs = attemptHeadersMs;

        if (!res.ok) {
          let rawErrBody: unknown = undefined;
          try {
            rawErrBody = await res.json();
          } catch {
            // Keep status message
          }
          clearTimers();

          const parsedErr = parseGoogleErrorDetails(
            rawErrBody,
            `Model ${currentModel} failed (${res.status})`,
            res.status,
            res.headers?.get?.('retry-after')
          );

          const isThinkingErr =
            res.status === 400 &&
            allowThinkingConfig &&
            thinkingCfg &&
            isThinkingParameterError(parsedErr.message);
          if (isThinkingErr && thinkingCfg) {
            markThinkingConfigRejected(currentModel, thinkingCfg);
            allowThinkingConfig = false;
            modelThinkingAdjusted = true;
            anyThinkingAdjusted = true;
            options.onStatus?.({
              phase: 'thinking_adjusted',
              model: currentModel,
              attempt: modelAttemptsCount,
              configuredWindowMs: candidateTtftMs,
              message: `Thinking setting adjusted for ${currentModel}, retrying...`,
            });
            continue;
          }

          if (parsedErr.isOverloaded) {
            sawOverload = true;
          }

          const isAuth = res.status === 401 || res.status === 403;
          const isBadRequest = res.status === 400;
          const isNotFound = res.status === 404;
          const isSwitchable =
            !isAuth &&
            !isBadRequest &&
            (isNotFound ||
              isRetryableStatus(res.status) ||
              parsedErr.isOverloaded ||
              parsedErr.isRateLimit);

          lastError = new GeminiApiError(parsedErr.message, {
            status: res.status,
            httpStatus: res.status,
            requestSent: attemptRequestSent,
            headersMs: attemptHeadersMs,
            firstDataMs: attemptFirstDataMs,
            isTransient: isSwitchable,
            isOverloaded: parsedErr.isOverloaded,
            isRateLimit: parsedErr.isRateLimit,
            isDailyQuota: parsedErr.isDailyQuota,
            quotaMetric: parsedErr.quotaMetric,
            retryAfterSec: parsedErr.retryAfterSec,
            sawOverload,
            thinkingAdjusted: anyThinkingAdjusted,
            elapsedMs: nowFn() - callStartedAt,
            model: currentModel,
            attempts: totalAttempts,
            waitedMs: totalWaitedMs,
            modelChain: [...triedModels],
            modelTimings: [...modelTimings],
            switchReasons: [...switchReasons],
          });

          if (isAuth || isBadRequest) {
            modelFailureReason = isAuth
              ? `authentication failed (${res.status})`
              : `invalid request (${res.status})`;
            recordAttemptOutcome('failed', modelFailureReason);
            lastError.modelTimings = [...modelTimings];
            lastError.switchReasons = [...switchReasons];
            throw lastError;
          }

          if (isNotFound) {
            markModelUnavailableForKey(apiKey, currentModel, nowFn());
            markModelFailure(currentModel, { isNotFound: true }, nowFn());
            storeState?.reconcileUnavailableModel?.(currentModel, apiKey);
            modelFailureReason = 'was not found (404)';
            recordAttemptOutcome(hasNextCandidate ? 'switched' : 'failed', modelFailureReason);
            break;
          }

          if (parsedErr.isOverloaded) {
            markModelFailure(currentModel, { isOverloaded: true }, nowFn());
            overloadAttempt += 1;
            if (overloadAttempt < maxOverloadAttempts) {
              const boundedDelay = computeOverloadRetryDelayMs({
                overloadAttempt,
                retryAfterSec: parsedErr.retryAfterSec,
                randomFn,
                remainingBudgetMs: effectiveCapMs - (nowFn() - callStartedAt),
                usingMockSleep: Boolean(options._sleep),
              });
              if (boundedDelay > 100 || options._sleep) {
                const waitSec = Math.max(1, Math.round(boundedDelay / 1000));
                options.onStatus?.({
                  phase: 'busy_wait',
                  model: currentModel,
                  attempt: overloadAttempt + 1,
                  maxAttempts: maxOverloadAttempts,
                  waitSec,
                  configuredWindowMs: candidateTtftMs,
                  message: `Google is busy, retrying in ${waitSec} s (${currentModel}, attempt ${overloadAttempt + 1} of ${maxOverloadAttempts})`,
                });
                await sleepFn(boundedDelay, options.signal);
                totalWaitedMs += boundedDelay;
                retryExtendedCapMs = Math.min(90_000, retryExtendedCapMs + boundedDelay);
                continue;
              }
            }
            modelFailureReason = '503 overloaded';
            recordAttemptOutcome(hasNextCandidate ? 'switched' : 'failed', modelFailureReason);
            break;
          }

          if (parsedErr.isRateLimit) {
            const waitSec = parsedErr.retryAfterSec ?? 20;
            const canWaitRateLimit =
              waitSec <= 10 || (!hasNextCandidate && waitSec <= 25);
            if (
              options.maxAttempts !== 1 &&
              !parsedErr.isDailyQuota &&
              !retried429Once &&
              parsedErr.retryAfterSec !== undefined &&
              canWaitRateLimit
            ) {
              retried429Once = true;
              const rawDelayMs = waitSec * 1000;
              const retryHeadroomMs = Math.max(0, 90_000 - retryExtendedCapMs);
              const availableForSleepMs = remainingTotalCapMs + Math.min(rawDelayMs, retryHeadroomMs);
              const boundedDelay = options._sleep
                ? rawDelayMs
                : Math.min(Math.max(0, availableForSleepMs - 1500), rawDelayMs);
              if (boundedDelay > 100 || options._sleep) {
                options.onStatus?.({
                  phase: 'busy_wait',
                  model: currentModel,
                  waitSec,
                  configuredWindowMs: candidateTtftMs,
                  message: `Free-tier breather on ${currentModel}, retrying in ${waitSec} s...`,
                });
                await sleepFn(boundedDelay, options.signal);
                totalWaitedMs += boundedDelay;
                retryExtendedCapMs = Math.min(90_000, retryExtendedCapMs + boundedDelay);
                continue;
              }
            }
            markModelFailure(
              currentModel,
              { isRateLimit: true, isDailyQuota: parsedErr.isDailyQuota, retryAfterSec: waitSec },
              nowFn()
            );
            modelFailureReason = parsedErr.isDailyQuota ? 'daily quota exhausted' : '429 rate limit';
            recordAttemptOutcome(hasNextCandidate ? 'switched' : 'failed', modelFailureReason);
            break;
          }

          if (options.maxAttempts !== 1 && isRetryableStatus(res.status)) {
            genericAttempts += 1;
            if (!hasNextCandidate && genericAttempts < 2) {
              const boundedDelay = Math.min(Math.max(0, remainingTotalCapMs - 500), 900);
              if (boundedDelay > 100) {
                await sleepFn(boundedDelay, options.signal);
                totalWaitedMs += boundedDelay;
                retryExtendedCapMs = Math.min(60_000, retryExtendedCapMs + boundedDelay);
                continue;
              }
            }
          }
          modelFailureReason = `HTTP ${res.status} error`;
          recordAttemptOutcome(hasNextCandidate ? 'switched' : 'failed', modelFailureReason);
          break;
        }

        options.onStatus?.({
          phase: 'headers_received',
          model: currentModel,
          attempt: modelAttemptsCount,
          maxAttempts: maxOverloadAttempts,
          configuredWindowMs: candidateTtftMs,
          httpStatus: attemptHttpStatus,
          headersMs: attemptHeadersMs,
          message: `Connected to ${currentModel}, waiting for response...`,
        });

        let accumulated = '';
        let finishReason = 'UNKNOWN';
        let sawFinishReason = false;
        let usage: GeminiUsageStats = { prompt: 0, output: 0, thoughts: 0, total: 0 };
        let lastPayload: unknown = null;

        const applyPayload = (payload: GeminiStreamChunkPayload) => {
          lastPayload = payload;
          const cand = payload.candidates?.[0];
          if (cand?.finishReason) {
            finishReason = cand.finishReason;
            sawFinishReason = true;
          }
          const chunkText =
            cand?.content?.parts
              ?.filter((part) => !part.thought)
              .map((part) => part.text ?? '')
              .join('') ?? '';
          if (chunkText) {
            accumulated += chunkText;
            options.onChunk?.(accumulated);
          }
          if (payload.usageMetadata) {
            usage = {
              prompt: payload.usageMetadata.promptTokenCount ?? usage.prompt,
              output: payload.usageMetadata.candidatesTokenCount ?? usage.output,
              thoughts: payload.usageMetadata.thoughtsTokenCount ?? usage.thoughts,
              total: payload.usageMetadata.totalTokenCount ?? usage.total,
            };
            streamUsage = { ...usage };
          }
        };

        if (res.body) {
          const reader = res.body.getReader();
          const onAbortCancel = () => {
            try {
              void reader.cancel().catch(() => {});
            } catch {
              // Ignore cancel errors
            }
          };
          if (combinedSignal.aborted) {
            onAbortCancel();
          } else {
            combinedSignal.addEventListener('abort', onAbortCancel, { once: true });
          }
          const decoder = new TextDecoder('utf-8');
          let buffer = '';

          const processLine = (line: string) => {
            const trimmedLine = line.trim();
            if (!trimmedLine || !trimmedLine.startsWith('data:')) return;
            const dataStr = trimmedLine.slice(5).trim();
            if (!dataStr || dataStr === '[DONE]') return;
            try {
              const parsed = JSON.parse(dataStr) as GeminiStreamChunkPayload;
              applyPayload(parsed);
            } catch {
              // Ignore partial or non-JSON keepalive SSE line
            }
          };

          while (true) {
            const { done, value } = await reader.read();
            if (done) break;
            if (!hasReceivedFirstChunk && value && value.byteLength > 0) {
              hasReceivedFirstChunk = true;
              attemptFirstDataMs = Math.max(attemptHeadersMs ?? 0, nowFn() - attemptStartedAt);
              lastFirstDataMs = attemptFirstDataMs;
              options.onStatus?.({
                phase: 'first_data',
                model: currentModel,
                attempt: modelAttemptsCount,
                configuredWindowMs: candidateTtftMs,
                httpStatus: attemptHttpStatus,
                headersMs: attemptHeadersMs,
                firstDataMs: attemptFirstDataMs,
                message: `Streaming response from ${currentModel}...`,
              });
            }
            if (hasReceivedFirstChunk) {
              resetIdleTimer();
            }
            buffer += decoder.decode(value, { stream: true });
            const lines = buffer.split(/\r?\n/);
            buffer = lines.pop() ?? '';
            for (const line of lines) {
              processLine(line);
            }
          }
          buffer += decoder.decode();
          if (buffer.trim()) {
            for (const tailLine of buffer.split(/\r?\n/)) {
              processLine(tailLine);
            }
          }
        } else {
          hasReceivedFirstChunk = true;
          attemptFirstDataMs = Math.max(attemptHeadersMs ?? 0, nowFn() - attemptStartedAt);
          lastFirstDataMs = attemptFirstDataMs;
          options.onStatus?.({
            phase: 'first_data',
            model: currentModel,
            attempt: modelAttemptsCount,
            configuredWindowMs: candidateTtftMs,
            httpStatus: attemptHttpStatus,
            headersMs: attemptHeadersMs,
            firstDataMs: attemptFirstDataMs,
            message: `Streaming response from ${currentModel}...`,
          });
          resetIdleTimer();
          const rawText = await res.text();
          try {
            const parsed = JSON.parse(rawText) as
              | GeminiStreamChunkPayload
              | GeminiStreamChunkPayload[];
            if (Array.isArray(parsed)) {
              for (const item of parsed) applyPayload(item);
            } else {
              applyPayload(parsed);
            }
          } catch {
            accumulated = rawText;
            options.onChunk?.(accumulated);
          }
        }

        clearTimers();
        const finalText = accumulated.trim();
        if (!sawFinishReason && !finalText) {
          finishReason = 'UNKNOWN';
        }

        if (isBlockedOrEmptyFinish(finishReason, finalText)) {
          const isSafetyBlocked = BLOCKED_FINISH_REASONS.has(finishReason);
          const reasonLabel = isSafetyBlocked
            ? `blocked (${finishReason})`
            : `empty stream (${finishReason})`;
          lastError = new GeminiApiError(
            `Model ${currentModel} returned ${reasonLabel}.`,
            {
              isTransient: true,
              sawOverload,
              thinkingAdjusted: anyThinkingAdjusted,
              elapsedMs: nowFn() - callStartedAt,
              model: currentModel,
              usage,
              finishReason,
              maxOutputTokens: options.maxOutputTokens,
              responseFailureKind: isSafetyBlocked ? 'safety_blocked' : 'empty',
              attempts: totalAttempts,
              waitedMs: totalWaitedMs,
              modelChain: [...triedModels],
              modelTimings: [...modelTimings],
              switchReasons: [...switchReasons],
              requestSent: attemptRequestSent,
              httpStatus: attemptHttpStatus,
              headersMs: attemptHeadersMs,
              firstDataMs: attemptFirstDataMs,
            }
          );
          if (options.maxAttempts !== 1 && !hasNextCandidate && genericAttempts + 1 < 2 && !isSafetyBlocked) {
            genericAttempts += 1;
            continue;
          }
          modelFailureReason = reasonLabel;
          recordAttemptOutcome(hasNextCandidate ? 'switched' : 'failed', modelFailureReason);
          break;
        }

        markModelSuccess(currentModel);
        recordAttemptOutcome('ok');

        if (!options.suppressToast && !isFallbackModel) {
          notify({
            type: 'success',
            title: `Model used: ${currentModel}`,
          });
        }

        return {
          text: finalText,
          modelUsed: currentModel,
          usedFallback: isFallbackModel,
          attempts: totalAttempts,
          waitedMs: totalWaitedMs,
          modelChain: [...triedModels],
          modelTimings: [...modelTimings],
          switchReasons: [...switchReasons],
          ...(anyThinkingAdjusted ? { thinkingAdjusted: true } : {}),
          finishReason,
          usage,
          requestSent: anyRequestSent,
          httpStatus: attemptHttpStatus,
          headersMs: attemptHeadersMs,
          firstDataMs: attemptFirstDataMs,
          raw: lastPayload,
        };
      } catch (err) {
        clearTimers();

        if (options.signal?.aborted) {
          throw err instanceof DOMException && err.name === 'AbortError'
            ? err
            : new DOMException('Aborted', 'AbortError');
        }

        const partialUsage =
          streamUsage.prompt > 0 ||
          streamUsage.output > 0 ||
          streamUsage.thoughts > 0 ||
          streamUsage.total > 0
            ? { ...streamUsage }
            : undefined;
        const elapsedMs = nowFn() - callStartedAt;

        if (callTimedOut) {
          markModelFailure(currentModel, { isTimeout: true }, nowFn());
          modelFailureReason = `timed out after ${Math.round((nowFn() - modelStartedAt) / 1000)}s`;
          lastError = new GeminiApiError(
            `Model ${currentModel} exceeded time cap (${Math.round(effectiveCapMs / 1000)}s).`,
            {
              status: 504,
              isTransient: true,
              isCallTimeout: true,
              timeoutPhase: 'per_call_cap',
              sawOverload,
              thinkingAdjusted: anyThinkingAdjusted,
              elapsedMs,
              model: currentModel,
              usage: partialUsage,
              attempts: totalAttempts,
              waitedMs: totalWaitedMs,
              modelChain: [...triedModels],
              modelTimings: [...modelTimings],
              switchReasons: [...switchReasons],
              requestSent: attemptRequestSent,
              httpStatus: attemptHttpStatus,
              headersMs: attemptHeadersMs,
              firstDataMs: attemptFirstDataMs,
            }
          );
          recordAttemptOutcome(hasNextCandidate ? 'switched' : 'failed', modelFailureReason);
          break;
        }

        if (ttftTimedOut) {
          markModelFailure(currentModel, { isTimeout: true }, nowFn());
          modelFailureReason = `did not respond in ${Math.max(1, Math.round(candidateTtftMs / 1000))}s (timeout)`;
          lastError = new GeminiApiError(
            `No first response from ${currentModel} within ${Math.round(candidateTtftMs / 1000)}s (time-to-first-token timeout).`,
            {
              status: 504,
              isTransient: true,
              isIdleTimeout: true,
              timeoutPhase: 'ttft',
              sawOverload,
              thinkingAdjusted: anyThinkingAdjusted,
              elapsedMs,
              model: currentModel,
              usage: partialUsage,
              attempts: totalAttempts,
              waitedMs: totalWaitedMs,
              modelChain: [...triedModels],
              modelTimings: [...modelTimings],
              switchReasons: [...switchReasons],
              requestSent: attemptRequestSent,
              httpStatus: attemptHttpStatus,
              headersMs: attemptHeadersMs,
              firstDataMs: attemptFirstDataMs,
            }
          );
          recordAttemptOutcome(hasNextCandidate ? 'switched' : 'failed', modelFailureReason);
          break;
        }

        if (idleTimedOut) {
          markModelFailure(currentModel, { isTimeout: true }, nowFn());
          modelFailureReason = 'stalled mid-stream';
          lastError = new GeminiApiError(
            `Stream stalled — no data from ${currentModel} for ${Math.round(idleTimeoutMs / 1000)}s after first token.`,
            {
              status: 504,
              isTransient: true,
              isIdleTimeout: true,
              timeoutPhase: 'stream_idle',
              sawOverload,
              thinkingAdjusted: anyThinkingAdjusted,
              elapsedMs,
              model: currentModel,
              usage: partialUsage,
              attempts: totalAttempts,
              waitedMs: totalWaitedMs,
              modelChain: [...triedModels],
              modelTimings: [...modelTimings],
              switchReasons: [...switchReasons],
              requestSent: attemptRequestSent,
              httpStatus: attemptHttpStatus,
              headersMs: attemptHeadersMs,
              firstDataMs: attemptFirstDataMs,
            }
          );
          recordAttemptOutcome(hasNextCandidate ? 'switched' : 'failed', modelFailureReason);
          break;
        }

        if (err instanceof GeminiApiError) {
          if (partialUsage && !err.usage) {
            err.usage = partialUsage;
          }
          err.attempts = totalAttempts;
          err.waitedMs = totalWaitedMs;
          err.elapsedMs = elapsedMs;
          err.sawOverload = err.sawOverload || sawOverload;
          err.thinkingAdjusted = err.thinkingAdjusted || anyThinkingAdjusted;
          err.modelChain = [...triedModels];
          err.modelTimings = [...modelTimings];
          err.switchReasons = [...switchReasons];
          if (err.requestSent === undefined) err.requestSent = attemptRequestSent;
          if (err.httpStatus === undefined && attemptHttpStatus !== undefined) err.httpStatus = attemptHttpStatus;
          if (err.headersMs === undefined && attemptHeadersMs !== undefined) err.headersMs = attemptHeadersMs;
          if (err.firstDataMs === undefined && attemptFirstDataMs !== undefined) err.firstDataMs = attemptFirstDataMs;
          lastError = err;
          if (err.status === 401 || err.status === 403 || err.status === 400 || !err.isTransient) {
            throw err;
          }
          break;
        }

        if (err instanceof DOMException && err.name === 'AbortError') {
          throw err;
        }

        const netErr = isGenuineNetworkError(err);
        const offline = typeof navigator !== 'undefined' && navigator.onLine === false;
        lastError = new GeminiApiError(
          err instanceof Error ? err.message : 'Network error streaming Gemini API.',
          {
            isTransient: !offline,
            isNetworkError: netErr,
            sawOverload,
            thinkingAdjusted: anyThinkingAdjusted,
            elapsedMs,
            model: currentModel,
            usage: partialUsage,
            attempts: totalAttempts,
            waitedMs: totalWaitedMs,
            modelChain: [...triedModels],
            modelTimings: [...modelTimings],
            switchReasons: [...switchReasons],
            requestSent: attemptRequestSent,
            httpStatus: attemptHttpStatus,
            headersMs: attemptHeadersMs,
            firstDataMs: attemptFirstDataMs,
          }
        );

        if (offline) {
          recordAttemptOutcome('failed', 'device offline');
          lastError.modelTimings = [...modelTimings];
          lastError.switchReasons = [...switchReasons];
          throw lastError;
        }

        genericAttempts += 1;
        if (!hasNextCandidate && genericAttempts < 2 && options.maxAttempts !== 1) {
          continue;
        }
        modelFailureReason = netErr ? 'network error' : 'stream failed';
        recordAttemptOutcome(hasNextCandidate ? 'switched' : 'failed', modelFailureReason);
        break;
      }
    }

    if (!backupEnabled) {
      break;
    }
  }

  lastError.attempts = totalAttempts;
  lastError.waitedMs = totalWaitedMs;
  lastError.elapsedMs = nowFn() - callStartedAt;
  lastError.sawOverload = lastError.sawOverload || sawOverload;
  lastError.thinkingAdjusted = lastError.thinkingAdjusted || anyThinkingAdjusted;
  lastError.modelChain = [...triedModels];
  lastError.modelTimings = [...modelTimings];
  lastError.switchReasons = [...switchReasons];
  if (lastError.requestSent === undefined) lastError.requestSent = anyRequestSent;
  if (lastError.httpStatus === undefined && lastHttpStatus !== undefined) lastError.httpStatus = lastHttpStatus;
  if (lastError.headersMs === undefined && lastHeadersMs !== undefined) lastError.headersMs = lastHeadersMs;
  if (lastError.firstDataMs === undefined && lastFirstDataMs !== undefined) lastError.firstDataMs = lastFirstDataMs;
  lastError.message = formatModelFailureSummary(modelTimings, lastError.message);
  if (backupEnabled && selectedBackupsCount === 0) {
    lastError.noBackupModelsSelected = true;
    if (!lastError.message.toLowerCase().includes('no backup models')) {
      lastError.message = `${lastError.message} No backup models are selected in Settings — open Settings -> Models to select backup models or switch your primary model.`;
    }
  }
  throw lastError;
}
