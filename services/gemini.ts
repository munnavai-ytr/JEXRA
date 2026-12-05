import { loadEncryptedApiKey } from '@/lib/cryptoVault';
import { GeminiModel, KeyType, ModelChainAttemptInfo, ToastItem } from '@/lib/types';

/**
 * Editable allowlist for Free-tier-friendly Gemini models.
 * When Key Type is set to 'free', only models whose ID or name contains
 * one of these keywords (case-insensitive) are shown and used.
 */
export const FREE_TIER_MODEL_KEYWORDS: string[] = ['flash', 'flash-lite'];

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

export function filterModelsByKeyType(models: GeminiModel[], keyType: KeyType): GeminiModel[] {
  if (keyType === 'paid') {
    return models;
  }
  const keywords = FREE_TIER_MODEL_KEYWORDS.map((k) => k.toLowerCase());
  return models.filter((model) => {
    const idLower = model.id.toLowerCase();
    const nameLower = model.displayName.toLowerCase();
    return keywords.some((kw) => idLower.includes(kw) || nameLower.includes(kw));
  });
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
  keyType?: KeyType;
  availableModels?: GeminiModel[];
  backupEnabled?: boolean;
  retryCount?: 1 | 2 | 3;
  fallbackOrder?: string[];
  onToast?: (toast: Omit<ToastItem, 'id'>) => void;
  // Deterministic test hooks
  _fetch?: typeof fetch;
  _now?: () => number;
  _sleep?: (ms: number, signal?: AbortSignal) => Promise<void>;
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
  finishReason: string;
  usage: GeminiUsageStats;
  raw: unknown;
}

export interface ModelHealthEntry {
  consecutiveOverloads: number;
  unhealthyUntilMs: number;
  reason?: 'overloaded' | 'rate_limit_minute' | 'rate_limit_daily' | 'timeout' | 'not_found';
  lastUpdatedAtMs: number;
}

const MODEL_HEALTH_STORAGE_KEY = 'jexra_model_health_v1';
const OVERLOAD_BACKOFF_MS = [1500, 3000, 6000] as const;
const MAX_OVERLOAD_ATTEMPTS_PER_MODEL = 4;
const OVERLOAD_COOLDOWN_MS = 10 * 60 * 1000;
const TIMEOUT_COOLDOWN_MS = 3 * 60 * 1000;

const modelHealthMap = new Map<string, ModelHealthEntry>();
let modelHealthHydrated = false;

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

function nextUtcMidnightMs(nowMs: number): number {
  const d = new Date(nowMs);
  d.setUTCHours(24, 0, 0, 0);
  return d.getTime();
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
      ? nextUtcMidnightMs(now)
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
export function reconcileFallbackOrder(
  savedOrder: string[] | undefined,
  models: Array<{ id: string }>
): string[] {
  const validIds: string[] = [];
  for (const m of models) {
    const norm = normalizeModelId(m.id);
    if (norm && !validIds.includes(norm)) {
      validIds.push(norm);
    }
  }
  if (validIds.length === 0) return [];
  const validSet = new Set(validIds);

  const kept: string[] = [];
  for (const id of savedOrder ?? []) {
    const norm = normalizeModelId(id);
    if (norm && validSet.has(norm) && !kept.includes(norm)) {
      kept.push(norm);
    }
  }
  return kept;
}

export function selectHealthyModelQueue(params: {
  primaryModel: string;
  eligibleModels: GeminiModel[];
  fallbackOrder?: string[];
  backupEnabled: boolean;
  now?: number;
}): { queue: string[]; skippedUnhealthy: string[]; selectedBackupsCount: number } {
  const now = params.now ?? Date.now();
  const primary = normalizeModelId(params.primaryModel);
  const eligibleIds = new Set(params.eligibleModels.map((m) => normalizeModelId(m.id)));

  if (!params.backupEnabled) {
    return { queue: [primary], skippedUnhealthy: [], selectedBackupsCount: 0 };
  }

  // Strictly use ONLY the backup models the user selected, in the exact user order.
  const orderedBackups: string[] = [];
  for (const fb of params.fallbackOrder ?? []) {
    const normalized = normalizeModelId(fb);
    if (!normalized || normalized === primary || orderedBackups.includes(normalized)) continue;
    if (eligibleIds.size === 0 || eligibleIds.has(normalized)) {
      orderedBackups.push(normalized);
    }
  }

  const allCandidates = [primary, ...orderedBackups];
  const healthyCandidates: string[] = [];
  const skippedUnhealthy: string[] = [];

  for (const id of allCandidates) {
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
      selectedBackupsCount: orderedBackups.length,
    };
  }

  // Every candidate in the user's primary + selected backups is currently marked unhealthy:
  // pick soonest-recovering strictly from the user's configured list.
  const sortedByRecovery = [...allCandidates].sort((a, b) => {
    const ua = getModelHealthState(a, now).entry?.unhealthyUntilMs ?? 0;
    const ub = getModelHealthState(b, now).entry?.unhealthyUntilMs ?? 0;
    return ua - ub;
  });
  return {
    queue: [sortedByRecovery[0] || primary],
    skippedUnhealthy,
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

function buildThinkingConfig(
  modelId: string,
  thinking?: GeminiThinkingMode,
  thinkingBudget?: number
): Record<string, unknown> | undefined {
  if (thinkingBudget !== undefined && !thinking) {
    return { thinkingBudget };
  }
  if (!thinking) return undefined;

  const lower = modelId.toLowerCase();
  const isFlash = lower.includes('flash') || lower.includes('lite') || lower.includes('hydrogen');
  const isPro = lower.includes('pro') || lower.includes('neon') || lower.includes('argon') || lower.includes('carbon');

  if (lower.includes('gemini-3') || lower.includes('gemini-4')) {
    if (isFlash) {
      return { thinkingLevel: thinking === 'low' ? 'LOW' : 'MINIMAL' };
    }
    if (isPro) {
      return { thinkingLevel: 'LOW' };
    }
    return { thinkingLevel: thinking === 'low' ? 'LOW' : 'MINIMAL' };
  }

  if (lower.includes('2.5') || lower.includes('2-5')) {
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

function computeModelSliceBudgetMs(
  remainingTotalMs: number,
  remainingCandidates: number
): number {
  if (remainingCandidates <= 1) return Math.max(400, remainingTotalMs);
  const evenShare = Math.floor(remainingTotalMs / remainingCandidates);
  const reserveForNext = Math.min(6000, Math.floor(remainingTotalMs * 0.3));
  const minSlice = Math.min(12_000, Math.max(400, Math.floor(remainingTotalMs * 0.5)));
  return Math.max(minSlice, Math.min(remainingTotalMs - reserveForNext, evenShare));
}

function formatModelFailureSummary(
  timings: ModelChainAttemptInfo[],
  fallbackMessage: string
): string {
  if (timings.length <= 1) return fallbackMessage;
  const parts = timings.map(
    (entry) =>
      `${entry.model} (${entry.switchReason || 'failed'}, ${(entry.elapsedMs / 1000).toFixed(1)}s)`
  );
  return `All ${timings.length} models failed: ${parts.join('; ')}`;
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
    });
  }

  const fetchImpl = options._fetch ?? fetch;
  const nowFn = options._now ?? Date.now;
  const sleepFn = options._sleep ?? sleep;

  let storeState:
    | {
        settings: {
          keyType: KeyType;
          selectedModel: string;
          backupEnabled: boolean;
          retryCount: 1 | 2 | 3;
          fallbackOrder: string[];
        };
        models: GeminiModel[];
        addToast: (t: Omit<ToastItem, 'id'>) => void;
      }
    | undefined;

  try {
    const { useAppStore } = await import('@/store/useAppStore');
    storeState = useAppStore.getState();
  } catch {
    // Store optional in isolated Node tests
  }

  const keyType = options.keyType ?? storeState?.settings.keyType ?? 'free';
  const allModels = options.availableModels ?? storeState?.models ?? [];
  const eligibleModels = filterModelsByKeyType(allModels, keyType);

  const backupEnabled = options.backupEnabled ?? storeState?.settings.backupEnabled ?? true;
  const notify = options.onToast ?? storeState?.addToast ?? (() => {});

  const primaryCandidate = normalizeModelId(
    options.model || storeState?.settings.selectedModel || eligibleModels[0]?.id || ''
  );

  if (!primaryCandidate) {
    throw new GeminiApiError(
      'No compatible Gemini model available. Refresh your model list in Settings.',
      { isTransient: false }
    );
  }

  const primaryModel = primaryCandidate;

  const { queue: candidateQueue, selectedBackupsCount } = selectHealthyModelQueue({
    primaryModel,
    eligibleModels,
    fallbackOrder: options.fallbackOrder ?? storeState?.settings.fallbackOrder,
    backupEnabled,
    now: nowFn(),
  });

  const overallCapMs = 90_000;
  const callStartedAt = nowFn();
  let totalAttempts = 0;
  let totalWaitedMs = 0;
  let retryExtendedCapMs = 0;
  let sawOverload = false;
  const triedModels: string[] = [];
  const modelTimings: ModelChainAttemptInfo[] = [];
  const switchReasons: string[] = [];
  let pendingSwitchReason = '';
  let lastError: GeminiApiError = new GeminiApiError('Gemini request failed.', {
    isTransient: false,
    model: primaryModel,
  });

  for (let modelIdx = 0; modelIdx < candidateQueue.length; modelIdx++) {
    const remainingTotalMs = overallCapMs + retryExtendedCapMs - (nowFn() - callStartedAt);
    if (remainingTotalMs <= 400 && modelIdx > 0) {
      break;
    }

    const currentModel = candidateQueue[modelIdx];
    const hasNextCandidate = backupEnabled && modelIdx < candidateQueue.length - 1;
    const isFallbackModel = modelIdx > 0 || currentModel !== primaryModel;
    if (!triedModels.includes(currentModel)) {
      triedModels.push(currentModel);
    }

    if (modelIdx > 0 && backupEnabled && !options.suppressSwitchToast) {
      const reasonText = pendingSwitchReason || 'the previous model was unavailable';
      notify({
        type: 'warning',
        title: `Switched to ${currentModel} because ${reasonText}`,
        message: `Previous model: ${candidateQueue[modelIdx - 1]}`,
      });
    }

    const remainingCandidates = candidateQueue.length - modelIdx;
    const modelSliceBaseMs = computeModelSliceBudgetMs(
      Math.max(800, remainingTotalMs),
      remainingCandidates
    );
    const modelStartedAt = nowFn();
    let modelRetryExtendMs = 0;
    let modelFailureReason = '';

    let allowThinkingConfig =
      options.thinking !== undefined || options.thinkingBudget !== undefined;
    let overloadAttempt = 0;
    let retried429Once = false;
    let genericAttempts = 0;
    const maxGenericAttempts = Math.min(
      3,
      Math.max(1, options.retryCount ?? storeState?.settings.retryCount ?? 2)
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
      });
      if (status === 'switched' && reason) {
        pendingSwitchReason = reason;
        switchReasons.push(`${currentModel}: ${reason}`);
      }
    };

    while (true) {
      const modelElapsedMs = nowFn() - modelStartedAt;
      const effectiveModelSliceMs = modelSliceBaseMs + modelRetryExtendMs;
      const remainingSliceMs = effectiveModelSliceMs - modelElapsedMs;
      if (remainingSliceMs <= 400) {
        markModelFailure(currentModel, { isTimeout: true }, nowFn());
        modelFailureReason = 'timed out';
        lastError = new GeminiApiError(
          `Model ${currentModel} timed out after ${Math.round(modelElapsedMs / 1000)}s.`,
          {
            status: 504,
            isTransient: true,
            isCallTimeout: true,
            timeoutPhase: 'per_call_cap',
            sawOverload,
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
      let timedOut = false;
      let timeoutId: ReturnType<typeof setTimeout> | undefined;
      try {
        const endpoint = `${GEMINI_API_BASE}/models/${encodeURIComponent(currentModel)}:generateContent`;
        const thinkingCfg = allowThinkingConfig
          ? buildThinkingConfig(currentModel, options.thinking, options.thinkingBudget)
          : undefined;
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

        const timeoutController = new AbortController();
        timeoutId = setTimeout(() => {
          timedOut = true;
          timeoutController.abort();
        }, remainingSliceMs);
        const combinedSignal = AbortSignal.any(
          [timeoutController.signal, options.signal].filter((s): s is AbortSignal => Boolean(s))
        );

        const res = await fetchImpl(endpoint, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'x-goog-api-key': apiKey,
          },
          body: JSON.stringify(body),
          signal: combinedSignal,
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
            parsedErr.message.toLowerCase().includes('thinking')
          ) {
            allowThinkingConfig = false;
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
            isTransient: isSwitchable,
            isOverloaded: parsedErr.isOverloaded,
            isRateLimit: parsedErr.isRateLimit,
            isDailyQuota: parsedErr.isDailyQuota,
            quotaMetric: parsedErr.quotaMetric,
            retryAfterSec: parsedErr.retryAfterSec,
            sawOverload,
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
            markModelFailure(currentModel, { isNotFound: true }, nowFn());
            modelFailureReason = 'was not found (404)';
            recordAttemptOutcome(hasNextCandidate ? 'switched' : 'failed', modelFailureReason);
            break;
          }

          if (parsedErr.isOverloaded) {
            markModelFailure(currentModel, { isOverloaded: true }, nowFn());
            overloadAttempt += 1;
            const rawDelayMs = OVERLOAD_BACKOFF_MS[overloadAttempt - 1] ?? 6000;
            const canRetrySameModel =
              overloadAttempt < MAX_OVERLOAD_ATTEMPTS_PER_MODEL &&
              (!hasNextCandidate || overloadAttempt <= 2) &&
              (Boolean(options._sleep) || rawDelayMs <= remainingSliceMs - 1000);
            if (canRetrySameModel) {
              await sleepFn(rawDelayMs, options.signal);
              totalWaitedMs += rawDelayMs;
              modelRetryExtendMs += rawDelayMs;
              retryExtendedCapMs = Math.min(35_000, retryExtendedCapMs + rawDelayMs);
              continue;
            }
            modelFailureReason = '503 overloaded';
            recordAttemptOutcome(hasNextCandidate ? 'switched' : 'failed', modelFailureReason);
            break;
          }

          if (parsedErr.isRateLimit) {
            const waitSec = parsedErr.retryAfterSec ?? 20;
            if (
              !parsedErr.isDailyQuota &&
              !retried429Once &&
              parsedErr.retryAfterSec !== undefined &&
              waitSec <= 10 &&
              (Boolean(options._sleep) || waitSec * 1000 <= remainingSliceMs - 1000)
            ) {
              retried429Once = true;
              const delayMs = waitSec * 1000;
              await sleepFn(delayMs, options.signal);
              totalWaitedMs += delayMs;
              modelRetryExtendMs += delayMs;
              retryExtendedCapMs = Math.min(35_000, retryExtendedCapMs + delayMs);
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

        const firstCandidate = json.candidates?.[0];
        const finishReason = firstCandidate?.finishReason || 'STOP';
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
          const reasonLabel = BLOCKED_FINISH_REASONS.has(finishReason)
            ? `blocked (${finishReason})`
            : `empty response (${finishReason})`;
          lastError = new GeminiApiError(
            `Model ${currentModel} returned ${reasonLabel}.`,
            {
              isTransient: true,
              sawOverload,
              elapsedMs: nowFn() - callStartedAt,
              model: currentModel,
              attempts: totalAttempts,
              waitedMs: totalWaitedMs,
              modelChain: [...triedModels],
              modelTimings: [...modelTimings],
              switchReasons: [...switchReasons],
            }
          );
          if (!hasNextCandidate && genericAttempts + 1 < maxGenericAttempts && !BLOCKED_FINISH_REASONS.has(finishReason)) {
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
          finishReason,
          usage,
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
          modelFailureReason = 'timed out';
          lastError = new GeminiApiError(
            `Model ${currentModel} timed out after ${Math.round((nowFn() - modelStartedAt) / 1000)}s.`,
            {
              status: 504,
              isTransient: true,
              isCallTimeout: true,
              timeoutPhase: 'per_call_cap',
              sawOverload,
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
                  elapsedMs: nowFn() - callStartedAt,
                  model: currentModel,
                  attempts: totalAttempts,
                  waitedMs: totalWaitedMs,
                  modelChain: [...triedModels],
                  modelTimings: [...modelTimings],
                  switchReasons: [...switchReasons],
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
  lastError.modelChain = [...triedModels];
  lastError.modelTimings = [...modelTimings];
  lastError.switchReasons = [...switchReasons];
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
    });
  }

  const fetchImpl = options._fetch ?? fetch;
  const nowFn = options._now ?? Date.now;
  const sleepFn = options._sleep ?? sleep;

  let storeState:
    | {
        settings: {
          keyType: KeyType;
          selectedModel: string;
          backupEnabled: boolean;
          retryCount: 1 | 2 | 3;
          fallbackOrder: string[];
        };
        models: GeminiModel[];
        addToast: (t: Omit<ToastItem, 'id'>) => void;
      }
    | undefined;

  try {
    const { useAppStore } = await import('@/store/useAppStore');
    storeState = useAppStore.getState();
  } catch {
    // Store optional in isolated Node tests
  }

  const keyType = options.keyType ?? storeState?.settings.keyType ?? 'free';
  const allModels = options.availableModels ?? storeState?.models ?? [];
  const eligibleModels = filterModelsByKeyType(allModels, keyType);

  const backupEnabled = options.backupEnabled ?? storeState?.settings.backupEnabled ?? true;
  const notify = options.onToast ?? storeState?.addToast ?? (() => {});

  const primaryCandidate = normalizeModelId(
    options.model || storeState?.settings.selectedModel || eligibleModels[0]?.id || ''
  );

  if (!primaryCandidate) {
    throw new GeminiApiError(
      'No compatible Gemini model available. Refresh your model list in Settings.',
      { isTransient: false }
    );
  }

  const primaryModel = primaryCandidate;

  const { queue: candidateQueue, selectedBackupsCount } = selectHealthyModelQueue({
    primaryModel,
    eligibleModels,
    fallbackOrder: options.fallbackOrder ?? storeState?.settings.fallbackOrder,
    backupEnabled,
    now: nowFn(),
  });

  const maxOverloadAttempts = Math.min(
    MAX_OVERLOAD_ATTEMPTS_PER_MODEL,
    Math.max(1, options.maxAttempts ?? MAX_OVERLOAD_ATTEMPTS_PER_MODEL)
  );
  const idleTimeoutMs = Math.max(500, options.idleTimeoutMs ?? 25_000);
  // Generous time-to-first-token timeout before first byte arrives; preserves explicit tiny test timeouts (<10s)
  const firstTokenTimeoutMs =
    options.firstTokenTimeoutMs !== undefined
      ? Math.max(500, options.firstTokenTimeoutMs)
      : options.idleTimeoutMs !== undefined && options.idleTimeoutMs < 10_000
        ? idleTimeoutMs
        : Math.max(idleTimeoutMs, 45_000);
  const overallCapMs = Math.max(1000, options.timeoutMs ?? 75_000);
  const callStartedAt = nowFn();

  let allowThinkingConfig =
    options.thinking !== undefined || options.thinkingBudget !== undefined;
  let totalAttempts = 0;
  let totalWaitedMs = 0;
  let retryExtendedCapMs = 0;
  let sawOverload = false;
  const triedModels: string[] = [];
  const modelTimings: ModelChainAttemptInfo[] = [];
  const switchReasons: string[] = [];
  let pendingSwitchReason = '';
  let lastError: GeminiApiError = new GeminiApiError('Gemini stream failed.', {
    isTransient: false,
    model: primaryModel,
  });

  for (let modelIdx = 0; modelIdx < candidateQueue.length; modelIdx++) {
    const remainingTotalMs = overallCapMs + retryExtendedCapMs - (nowFn() - callStartedAt);
    if (remainingTotalMs <= 400 && modelIdx > 0) {
      break;
    }

    const currentModel = candidateQueue[modelIdx];
    const hasNextCandidate = backupEnabled && modelIdx < candidateQueue.length - 1;
    const isFallbackModel = modelIdx > 0 || currentModel !== primaryModel;
    if (!triedModels.includes(currentModel)) {
      triedModels.push(currentModel);
    }

    if (modelIdx > 0 && backupEnabled && !options.suppressSwitchToast) {
      const reasonText = pendingSwitchReason || 'the previous model was unavailable';
      notify({
        type: 'warning',
        title: `Switched to ${currentModel} because ${reasonText}`,
        message: `Previous model: ${candidateQueue[modelIdx - 1]}`,
      });
    }

    const remainingCandidates = candidateQueue.length - modelIdx;
    const modelSliceBaseMs = computeModelSliceBudgetMs(
      Math.max(800, remainingTotalMs),
      remainingCandidates
    );
    const modelStartedAt = nowFn();
    let modelRetryExtendMs = 0;
    let modelFailureReason = '';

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
      });
      if (status === 'switched' && reason) {
        pendingSwitchReason = reason;
        switchReasons.push(`${currentModel}: ${reason}`);
      }
    };

    while (true) {
      const elapsedTotal = nowFn() - callStartedAt;
      const modelElapsed = nowFn() - modelStartedAt;
      const effectiveCapMs = overallCapMs + retryExtendedCapMs;
      const remainingTotalCapMs = effectiveCapMs - elapsedTotal;
      const effectiveModelSliceMs = modelSliceBaseMs + modelRetryExtendMs;
      const remainingModelSliceMs = Math.min(
        remainingTotalCapMs,
        effectiveModelSliceMs - modelElapsed
      );

      if (remainingModelSliceMs <= 400) {
        markModelFailure(currentModel, { isTimeout: true }, nowFn());
        modelFailureReason = 'timed out';
        lastError = new GeminiApiError(
          `Model ${currentModel} exceeded per-model time slice (${Math.round(effectiveModelSliceMs / 1000)}s).`,
          {
            status: 504,
            isTransient: hasNextCandidate,
            isCallTimeout: true,
            timeoutPhase: 'per_call_cap',
            sawOverload,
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

      const candidateTtftMs =
        remainingCandidates > 1
          ? Math.min(
              firstTokenTimeoutMs,
              Math.max(500, Math.floor(remainingModelSliceMs * 0.72))
            )
          : Math.min(firstTokenTimeoutMs, remainingModelSliceMs);

      totalAttempts += 1;
      let ttftTimedOut = false;
      let idleTimedOut = false;
      let callTimedOut = false;
      let hasReceivedFirstChunk = false;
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
        const capLeft = Math.max(
          500,
          Math.min(
            effectiveCapMs - (nowFn() - callStartedAt),
            effectiveModelSliceMs - (nowFn() - modelStartedAt)
          )
        );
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
        const thinkingCfg = allowThinkingConfig
          ? buildThinkingConfig(currentModel, options.thinking, options.thinkingBudget)
          : undefined;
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

        capTimer = setTimeout(() => {
          callTimedOut = true;
          attemptAbort.abort();
        }, remainingModelSliceMs);
        // Measure TTFT before first chunk arrives; post-first-token idleTimer starts ONLY after first data arrives
        startTtftTimer();

        const combinedSignal = AbortSignal.any(
          [attemptAbort.signal, options.signal].filter((s): s is AbortSignal => Boolean(s))
        );

        const res = await fetchImpl(endpoint, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'x-goog-api-key': apiKey,
          },
          body: JSON.stringify(body),
          signal: combinedSignal,
        });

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
            parsedErr.message.toLowerCase().includes('thinking');
          if (isThinkingErr) {
            allowThinkingConfig = false;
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
            isTransient: isSwitchable,
            isOverloaded: parsedErr.isOverloaded,
            isRateLimit: parsedErr.isRateLimit,
            isDailyQuota: parsedErr.isDailyQuota,
            quotaMetric: parsedErr.quotaMetric,
            retryAfterSec: parsedErr.retryAfterSec,
            sawOverload,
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
            markModelFailure(currentModel, { isNotFound: true }, nowFn());
            modelFailureReason = 'was not found (404)';
            recordAttemptOutcome(hasNextCandidate ? 'switched' : 'failed', modelFailureReason);
            break;
          }

          if (parsedErr.isOverloaded) {
            markModelFailure(currentModel, { isOverloaded: true }, nowFn());
            overloadAttempt += 1;
            if (overloadAttempt < maxOverloadAttempts) {
              const rawDelayMs = OVERLOAD_BACKOFF_MS[overloadAttempt - 1] ?? 6000;
              const boundedDelay = options._sleep
                ? rawDelayMs
                : Math.min(Math.max(0, remainingModelSliceMs - 500), rawDelayMs);
              if (boundedDelay > 100 || options._sleep) {
                await sleepFn(boundedDelay, options.signal);
                totalWaitedMs += boundedDelay;
                modelRetryExtendMs += boundedDelay;
                retryExtendedCapMs = Math.min(35_000, retryExtendedCapMs + boundedDelay);
                continue;
              }
            }
            modelFailureReason = '503 overloaded';
            recordAttemptOutcome(hasNextCandidate ? 'switched' : 'failed', modelFailureReason);
            break;
          }

          if (parsedErr.isRateLimit) {
            const waitSec = parsedErr.retryAfterSec ?? 20;
            if (
              !parsedErr.isDailyQuota &&
              !retried429Once &&
              parsedErr.retryAfterSec !== undefined &&
              waitSec <= 10
            ) {
              retried429Once = true;
              const rawDelayMs = waitSec * 1000;
              const boundedDelay = options._sleep
                ? rawDelayMs
                : Math.min(Math.max(0, remainingModelSliceMs - 500), rawDelayMs);
              if (boundedDelay > 100 || options._sleep) {
                await sleepFn(boundedDelay, options.signal);
                totalWaitedMs += boundedDelay;
                modelRetryExtendMs += boundedDelay;
                retryExtendedCapMs = Math.min(35_000, retryExtendedCapMs + boundedDelay);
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

          if (isRetryableStatus(res.status)) {
            genericAttempts += 1;
            if (!hasNextCandidate && genericAttempts < 2) {
              const boundedDelay = Math.min(Math.max(0, remainingModelSliceMs - 500), 900);
              if (boundedDelay > 100) {
                await sleepFn(boundedDelay, options.signal);
                totalWaitedMs += boundedDelay;
                modelRetryExtendMs += boundedDelay;
                retryExtendedCapMs = Math.min(35_000, retryExtendedCapMs + boundedDelay);
                continue;
              }
            }
          }
          modelFailureReason = `HTTP ${res.status} error`;
          recordAttemptOutcome(hasNextCandidate ? 'switched' : 'failed', modelFailureReason);
          break;
        }

        let accumulated = '';
        let finishReason = 'STOP';
        let usage: GeminiUsageStats = { prompt: 0, output: 0, thoughts: 0, total: 0 };
        let lastPayload: unknown = null;

        const applyPayload = (payload: GeminiStreamChunkPayload) => {
          lastPayload = payload;
          const cand = payload.candidates?.[0];
          if (cand?.finishReason) {
            finishReason = cand.finishReason;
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

        if (isBlockedOrEmptyFinish(finishReason, finalText)) {
          const reasonLabel = BLOCKED_FINISH_REASONS.has(finishReason)
            ? `blocked (${finishReason})`
            : `empty stream (${finishReason})`;
          lastError = new GeminiApiError(
            `Model ${currentModel} returned ${reasonLabel}.`,
            {
              isTransient: true,
              sawOverload,
              elapsedMs: nowFn() - callStartedAt,
              model: currentModel,
              attempts: totalAttempts,
              waitedMs: totalWaitedMs,
              modelChain: [...triedModels],
              modelTimings: [...modelTimings],
              switchReasons: [...switchReasons],
            }
          );
          if (!hasNextCandidate && genericAttempts + 1 < 2 && !BLOCKED_FINISH_REASONS.has(finishReason)) {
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
          finishReason,
          usage,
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
          modelFailureReason = 'timed out';
          lastError = new GeminiApiError(
            `Model ${currentModel} exceeded time slice (${Math.round(effectiveModelSliceMs / 1000)}s).`,
            {
              status: 504,
              isTransient: hasNextCandidate,
              isCallTimeout: true,
              timeoutPhase: 'per_call_cap',
              sawOverload,
              elapsedMs,
              model: currentModel,
              usage: partialUsage,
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
              elapsedMs,
              model: currentModel,
              usage: partialUsage,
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
              elapsedMs,
              model: currentModel,
              usage: partialUsage,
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

        if (err instanceof GeminiApiError) {
          if (partialUsage && !err.usage) {
            err.usage = partialUsage;
          }
          err.attempts = totalAttempts;
          err.waitedMs = totalWaitedMs;
          err.elapsedMs = elapsedMs;
          err.sawOverload = err.sawOverload || sawOverload;
          err.modelChain = [...triedModels];
          err.modelTimings = [...modelTimings];
          err.switchReasons = [...switchReasons];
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
            elapsedMs,
            model: currentModel,
            usage: partialUsage,
            attempts: totalAttempts,
            waitedMs: totalWaitedMs,
            modelChain: [...triedModels],
            modelTimings: [...modelTimings],
            switchReasons: [...switchReasons],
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
  lastError.modelChain = [...triedModels];
  lastError.modelTimings = [...modelTimings];
  lastError.switchReasons = [...switchReasons];
  lastError.message = formatModelFailureSummary(modelTimings, lastError.message);
  if (backupEnabled && selectedBackupsCount === 0) {
    lastError.noBackupModelsSelected = true;
    if (!lastError.message.toLowerCase().includes('no backup models')) {
      lastError.message = `${lastError.message} No backup models are selected in Settings — open Settings -> Models to select backup models or switch your primary model.`;
    }
  }
  throw lastError;
}
