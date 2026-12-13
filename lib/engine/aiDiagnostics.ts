import { analyzeEngineInput } from '@/lib/engine/analysis';
import {
  computeGenerationVerdict,
  maskApiKey,
  redactSensitiveText,
  type VerdictCategory,
} from '@/lib/engine/generationInspector';
import {
  computePlanMaxOutputTokens,
  extractJsonErrorPosition,
} from '@/lib/engine/planTokenBudget';
import {
  callGeminiStream,
  GeminiApiError,
  normalizeModelId,
  reconcileFallbackOrder,
} from '@/services/gemini';
import {
  buildDirectorPlanPrompts,
  parseCreativeCodePlan,
} from '@/services/engine/codeGenerator';
import type { GeminiModel } from '@/lib/types';

export const SAMPLE_DIAGNOSTIC_SCRIPT = [
  'Why do 70% of mobile videos lose viewers in the first 3 seconds?',
  'First, the opening frame lacks a concrete subject or visual hook.',
  'Second, cramped paragraphs hide the key number instead of isolating one bold 3x takeaway.',
  'Third, flat static slides feel lifeless when elements could animate cleanly into place.',
  'Focus on one clear visual per beat and viewers watch 2.4x longer to the end.',
].join(' ');

export type DiagnosticCategory = VerdictCategory | 'no_key' | 'invalid_request';

export interface ConnectionDiagnosticResult {
  ok: boolean;
  keyPresent: boolean;
  keyMasked: string;
  model: string;
  resultLabel: string;
  detail: string;
  category: DiagnosticCategory;
  requestSent: boolean;
  httpStatus?: number;
  headersMs?: number;
  firstDataMs?: number;
  totalMs: number;
  thinkingAdjusted?: boolean;
  checkedAt: string;
}

export interface SelectedModelDiagnosticEntry {
  model: string;
  role: 'primary' | 'backup';
  ok: boolean;
  badge: string;
  reason: string;
  category: DiagnosticCategory;
  requestSent: boolean;
  httpStatus?: number;
  headersMs?: number;
  firstDataMs?: number;
  totalMs: number;
  thinkingAdjusted: boolean;
}

export interface SelectedModelsDiagnosticsResult {
  keyPresent: boolean;
  keyMasked: string;
  requestsUsed: number;
  results: SelectedModelDiagnosticEntry[];
  checkedAt: string;
}

export interface SamplePlanDiagnosticResult {
  ok: boolean;
  keyPresent: boolean;
  keyMasked: string;
  model: string;
  elapsedMs: number;
  requestSent: boolean;
  httpStatus?: number;
  headersMs?: number;
  firstDataMs?: number;
  finishReason: string;
  promptTokens: number;
  outputTokens: number;
  thoughtTokens: number;
  maxOutputTokens: number;
  jsonValid: boolean;
  sceneCount?: number;
  jsonErrorPosition?: number;
  thinkingAdjusted: boolean;
  verdict: string;
  category: DiagnosticCategory;
  checkedAt: string;
}

export function classifyDiagnosticError(
  err: unknown,
  opts?: { knownKeys?: string[]; sensitiveTexts?: string[] }
): {
  category: DiagnosticCategory;
  resultLabel: string;
  badge: string;
  reason: string;
  requestSent: boolean;
  httpStatus?: number;
  headersMs?: number;
  firstDataMs?: number;
  thinkingAdjusted: boolean;
  finishReason?: string;
} {
  const gErr = err instanceof GeminiApiError ? err : undefined;
  const rawMessage = err instanceof Error ? err.message : String(err);
  const redactedReason = redactSensitiveText(rawMessage, opts);
  const lower = redactedReason.toLowerCase();
  const status = gErr?.httpStatus ?? gErr?.status;
  const requestSent = gErr?.requestSent ?? (status !== undefined);
  const headersMs = gErr?.headersMs;
  const firstDataMs = gErr?.firstDataMs;
  const thinkingAdjusted = Boolean(gErr?.thinkingAdjusted);
  const finishReason = gErr?.finishReason;

  if (
    lower.includes('no gemini api key') ||
    lower.includes('no api key')
  ) {
    return {
      category: 'no_key',
      resultLabel: 'No API key saved',
      badge: 'No key',
      reason: 'Save a Gemini API key in Settings first.',
      requestSent: false,
      httpStatus: status,
      headersMs,
      firstDataMs,
      thinkingAdjusted,
      finishReason,
    };
  }

  if (
    status === 401 ||
    status === 403 ||
    lower.includes('api_key_invalid') ||
    lower.includes('api key not valid') ||
    lower.includes('invalid api key') ||
    lower.includes('permission_denied') ||
    lower.includes('authentication failed')
  ) {
    return {
      category: 'key_rejected',
      resultLabel: 'key rejected',
      badge: 'Key rejected',
      reason: `Key rejected (${status ?? 'auth error'}).`,
      requestSent,
      httpStatus: status,
      headersMs,
      firstDataMs,
      thinkingAdjusted,
      finishReason,
    };
  }

  if (status === 429 || gErr?.isRateLimit || lower.includes('rate limit') || lower.includes('quota')) {
    return {
      category: 'rate_limit',
      resultLabel: 'quota or rate limit',
      badge: 'Rate limit',
      reason: gErr?.isDailyQuota
        ? 'Daily quota reached (429).'
        : 'Quota or rate limit reached (429).',
      requestSent,
      httpStatus: status ?? 429,
      headersMs,
      firstDataMs,
      thinkingAdjusted,
      finishReason,
    };
  }

  if (status === 503 || gErr?.isOverloaded || lower.includes('high demand') || lower.includes('overload')) {
    return {
      category: 'google_busy',
      resultLabel: 'Google busy',
      badge: 'Google busy',
      reason: 'Google AI is temporarily busy (503).',
      requestSent,
      httpStatus: status ?? 503,
      headersMs,
      firstDataMs,
      thinkingAdjusted,
      finishReason,
    };
  }

  if (status === 404 || lower.includes('was not found') || lower.includes('not found (404)')) {
    return {
      category: 'model_not_found',
      resultLabel: 'model not found',
      badge: 'Not found',
      reason: 'Model not found or unavailable for this key (404).',
      requestSent,
      httpStatus: status ?? 404,
      headersMs,
      firstDataMs,
      thinkingAdjusted,
      finishReason,
    };
  }

  if (
    (typeof navigator !== 'undefined' && navigator.onLine === false) ||
    lower.includes('device is offline') ||
    lower.includes('no internet') ||
    lower.includes('err_internet_disconnected')
  ) {
    return {
      category: 'no_internet',
      resultLabel: 'no internet',
      badge: 'No internet',
      reason: 'Device appears offline — no internet connection.',
      requestSent: false,
      httpStatus: status,
      headersMs,
      firstDataMs,
      thinkingAdjusted,
      finishReason,
    };
  }

  if (
    gErr?.isIdleTimeout ||
    gErr?.isCallTimeout ||
    status === 504 ||
    gErr?.timeoutPhase !== undefined ||
    lower.includes('timed out') ||
    lower.includes('timeout')
  ) {
    return {
      category: 'timeout',
      resultLabel: 'timeout',
      badge: 'Timeout',
      reason:
        gErr?.timeoutPhase === 'stream_idle'
          ? 'Stream stalled mid-response (timeout).'
          : 'No response before timeout.',
      requestSent,
      httpStatus: status,
      headersMs,
      firstDataMs,
      thinkingAdjusted,
      finishReason,
    };
  }

  if (gErr?.isNetworkError || lower.includes('failed to fetch') || lower.includes('network error')) {
    return {
      category: 'network_error',
      resultLabel: 'no internet',
      badge: 'Network',
      reason: 'Could not reach Gemini API (network error or offline).',
      requestSent,
      httpStatus: status,
      headersMs,
      firstDataMs,
      thinkingAdjusted,
      finishReason,
    };
  }

  if (gErr?.responseFailureKind === 'safety_blocked' || /blocked\s*\(/i.test(redactedReason)) {
    return {
      category: 'safety_blocked',
      resultLabel: 'blocked for safety',
      badge: 'Blocked',
      reason: 'Response was blocked by safety filters.',
      requestSent,
      httpStatus: status,
      headersMs,
      firstDataMs,
      thinkingAdjusted,
      finishReason,
    };
  }

  if (gErr?.responseFailureKind === 'empty' || lower.includes('empty stream')) {
    return {
      category: 'empty_response',
      resultLabel: 'empty response',
      badge: 'Empty',
      reason: 'Model returned an empty response.',
      requestSent,
      httpStatus: status,
      headersMs,
      firstDataMs,
      thinkingAdjusted,
      finishReason,
    };
  }

  if (status === 400) {
    return {
      category: 'invalid_request',
      resultLabel: 'request rejected (400)',
      badge: 'HTTP 400',
      reason: redactedReason.slice(0, 160),
      requestSent,
      httpStatus: 400,
      headersMs,
      firstDataMs,
      thinkingAdjusted,
      finishReason,
    };
  }

  return {
    category: 'bad_response',
    resultLabel: status ? `HTTP ${status} error` : 'request failed',
    badge: status ? `HTTP ${status}` : 'Error',
    reason: redactedReason.slice(0, 160) || 'Request failed.',
    requestSent,
    httpStatus: status,
    headersMs,
    firstDataMs,
    thinkingAdjusted,
    finishReason,
  };
}

export function getSelectedModelsForDiagnostics(params: {
  primaryModel?: string;
  fallbackOrder?: string[];
  backupEnabled?: boolean;
  availableModels?: GeminiModel[];
}): { models: string[]; count: number } {
  const avail = params.availableModels ?? [];
  const primary = normalizeModelId(params.primaryModel || avail[0]?.id || 'gemini-2.5-flash');
  const models: string[] = [];
  if (primary) {
    models.push(primary);
  }
  if (params.backupEnabled !== false) {
    const rawFallbacks = params.fallbackOrder ?? [];
    const orderedBackups =
      avail.length > 0
        ? reconcileFallbackOrder(rawFallbacks, avail)
        : rawFallbacks.map((id) => normalizeModelId(id)).filter(Boolean);
    for (const fb of orderedBackups) {
      if (fb && !models.includes(fb)) {
        models.push(fb);
      }
    }
  }
  return { models, count: models.length };
}

export async function runConnectionCheck(params: {
  apiKey?: string | null;
  model: string;
  availableModels?: GeminiModel[];
  signal?: AbortSignal;
  _fetch?: typeof fetch;
  _now?: () => number;
}): Promise<ConnectionDiagnosticResult> {
  const cleanKey = (params.apiKey || '').trim();
  const keyMasked = maskApiKey(cleanKey);
  const model = normalizeModelId(params.model || 'gemini-2.5-flash');
  const checkedAt = new Date().toISOString();

  if (!cleanKey) {
    return {
      ok: false,
      keyPresent: false,
      keyMasked,
      model,
      resultLabel: 'No API key saved',
      detail: 'Add your Gemini API key in Settings before checking connection.',
      category: 'no_key',
      requestSent: false,
      totalMs: 0,
      checkedAt,
    };
  }

  const nowFn = params._now ?? Date.now;
  const startedAt = nowFn();

  try {
    const res = await callGeminiStream('Reply with OK.', {
      apiKey: cleanKey,
      model,
      availableModels: params.availableModels,
      maxOutputTokens: 16,
      temperature: 0,
      thinking: 'off',
      maxAttempts: 1,
      backupEnabled: false,
      firstTokenTimeoutMs: 15_000,
      idleTimeoutMs: 10_000,
      timeoutMs: 20_000,
      suppressToast: true,
      suppressSwitchToast: true,
      signal: params.signal,
      _fetch: params._fetch,
      _now: nowFn,
    });

    const totalMs = Math.max(1, nowFn() - startedAt);
    return {
      ok: true,
      keyPresent: true,
      keyMasked,
      model: res.modelUsed,
      resultLabel: 'OK',
      detail: res.thinkingAdjusted
        ? 'Connected and responding (thinking setting adjusted).'
        : 'Connected and responding normally.',
      category: 'ok',
      requestSent: res.requestSent ?? true,
      httpStatus: res.httpStatus ?? 200,
      headersMs: res.headersMs,
      firstDataMs: res.firstDataMs,
      totalMs,
      thinkingAdjusted: Boolean(res.thinkingAdjusted),
      checkedAt,
    };
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      throw err;
    }
    const totalMs = Math.max(0, nowFn() - startedAt);
    const classified = classifyDiagnosticError(err, { knownKeys: [cleanKey] });
    return {
      ok: false,
      keyPresent: true,
      keyMasked,
      model,
      resultLabel: classified.resultLabel,
      detail: classified.reason,
      category: classified.category,
      requestSent: classified.requestSent,
      httpStatus: classified.httpStatus,
      headersMs: classified.headersMs,
      firstDataMs: classified.firstDataMs,
      totalMs,
      thinkingAdjusted: classified.thinkingAdjusted,
      checkedAt,
    };
  }
}

export async function runSelectedModelsDiagnostics(params: {
  apiKey?: string | null;
  models: string[];
  availableModels?: GeminiModel[];
  signal?: AbortSignal;
  _fetch?: typeof fetch;
  _now?: () => number;
  onModelDone?: (entry: SelectedModelDiagnosticEntry, index: number, total: number) => void;
}): Promise<SelectedModelsDiagnosticsResult> {
  const cleanKey = (params.apiKey || '').trim();
  const keyMasked = maskApiKey(cleanKey);
  const checkedAt = new Date().toISOString();
  const uniqueModels = Array.from(
    new Set(params.models.map((m) => normalizeModelId(m)).filter(Boolean))
  );

  if (!cleanKey) {
    return {
      keyPresent: false,
      keyMasked,
      requestsUsed: 0,
      results: uniqueModels.map((model, idx) => ({
        model,
        role: idx === 0 ? 'primary' : 'backup',
        ok: false,
        badge: 'No key',
        reason: 'Save a Gemini API key in Settings first.',
        category: 'no_key',
        requestSent: false,
        totalMs: 0,
        thinkingAdjusted: false,
      })),
      checkedAt,
    };
  }

  const nowFn = params._now ?? Date.now;
  const results: SelectedModelDiagnosticEntry[] = [];
  let requestsUsed = 0;

  for (let idx = 0; idx < uniqueModels.length; idx++) {
    if (params.signal?.aborted) {
      throw new DOMException('Aborted', 'AbortError');
    }
    const model = uniqueModels[idx];
    const role: 'primary' | 'backup' = idx === 0 ? 'primary' : 'backup';
    const startedAt = nowFn();

    let entry: SelectedModelDiagnosticEntry;
    try {
      const res = await callGeminiStream('Reply with OK.', {
        apiKey: cleanKey,
        model,
        availableModels: params.availableModels,
        maxOutputTokens: 16,
        temperature: 0,
        thinking: 'off',
        maxAttempts: 1,
        backupEnabled: false,
        firstTokenTimeoutMs: 15_000,
        idleTimeoutMs: 10_000,
        timeoutMs: 20_000,
        suppressToast: true,
        suppressSwitchToast: true,
        signal: params.signal,
        _fetch: params._fetch,
        _now: nowFn,
      });
      if (res.requestSent ?? true) {
        requestsUsed += 1;
      }
      entry = {
        model: res.modelUsed,
        role,
        ok: true,
        badge: 'OK',
        reason: res.thinkingAdjusted ? 'Responded cleanly · thinking setting adjusted' : 'Responded cleanly',
        category: 'ok',
        requestSent: res.requestSent ?? true,
        httpStatus: res.httpStatus ?? 200,
        headersMs: res.headersMs,
        firstDataMs: res.firstDataMs,
        totalMs: Math.max(1, nowFn() - startedAt),
        thinkingAdjusted: Boolean(res.thinkingAdjusted),
      };
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        throw err;
      }
      const classified = classifyDiagnosticError(err, { knownKeys: [cleanKey] });
      if (classified.requestSent) {
        requestsUsed += 1;
      }
      entry = {
        model,
        role,
        ok: false,
        badge: classified.badge,
        reason: classified.thinkingAdjusted
          ? `${classified.reason} · thinking setting adjusted`
          : classified.reason,
        category: classified.category,
        requestSent: classified.requestSent,
        httpStatus: classified.httpStatus,
        headersMs: classified.headersMs,
        firstDataMs: classified.firstDataMs,
        totalMs: Math.max(0, nowFn() - startedAt),
        thinkingAdjusted: classified.thinkingAdjusted,
      };
    }

    results.push(entry);
    params.onModelDone?.(entry, idx, uniqueModels.length);
  }

  return {
    keyPresent: true,
    keyMasked,
    requestsUsed,
    results,
    checkedAt,
  };
}

export async function runSamplePlanDiagnostics(params: {
  apiKey?: string | null;
  model: string;
  availableModels?: GeminiModel[];
  signal?: AbortSignal;
  _fetch?: typeof fetch;
  _now?: () => number;
}): Promise<SamplePlanDiagnosticResult> {
  const cleanKey = (params.apiKey || '').trim();
  const keyMasked = maskApiKey(cleanKey);
  const model = normalizeModelId(params.model || 'gemini-2.5-flash');
  const checkedAt = new Date().toISOString();

  const analysis = analyzeEngineInput({
    title: 'Diagnostic Plan Check',
    mode: 'script',
    inputMode: 'script',
    promptText: '',
    scriptText: SAMPLE_DIAGNOSTIC_SCRIPT,
    duration: 'custom',
    customDurationSeconds: 20,
  });

  const { systemInstruction, prompt } = buildDirectorPlanPrompts({
    title: 'Diagnostic Plan Check',
    analysis,
    aspect: '9:16',
    width: 720,
    height: 1280,
    hasUploadedImage: false,
    compactSchema: false,
  });

  const maxOutputTokens = computePlanMaxOutputTokens({
    sceneCount: analysis.shotCount,
    isScriptMode: analysis.inputMode === 'script',
    hasSharedDirection: false,
    language: analysis.language,
    modelId: model,
    availableModels: params.availableModels,
  });

  if (!cleanKey) {
    return {
      ok: false,
      keyPresent: false,
      keyMasked,
      model,
      elapsedMs: 0,
      requestSent: false,
      finishReason: 'NONE',
      promptTokens: 0,
      outputTokens: 0,
      thoughtTokens: 0,
      maxOutputTokens,
      jsonValid: false,
      thinkingAdjusted: false,
      verdict: 'No API key saved',
      category: 'no_key',
      checkedAt,
    };
  }

  const nowFn = params._now ?? Date.now;
  const startedAt = nowFn();

  try {
    const res = await callGeminiStream(prompt, {
      apiKey: cleanKey,
      model,
      availableModels: params.availableModels,
      systemInstruction,
      temperature: 0.35,
      maxOutputTokens,
      thinking: 'off',
      responseMimeType: 'application/json',
      maxAttempts: 1,
      backupEnabled: false,
      firstTokenTimeoutMs: 35_000,
      idleTimeoutMs: 25_000,
      timeoutMs: 50_000,
      suppressToast: true,
      suppressSwitchToast: true,
      signal: params.signal,
      _fetch: params._fetch,
      _now: nowFn,
    });

    const elapsedMs = Math.max(1, nowFn() - startedAt);
    const finishUpper = (res.finishReason || 'UNKNOWN').toUpperCase();
    const outTok = res.usage.output || 0;

    try {
      const plan = parseCreativeCodePlan(res.text, analysis, 'Diagnostic Plan Check', undefined, {
        aspect: '9:16',
        hasUploadedImage: false,
      });

      if (finishUpper === 'MAX_TOKENS') {
        return {
          ok: false,
          keyPresent: true,
          keyMasked,
          model: res.modelUsed,
          elapsedMs,
          requestSent: res.requestSent ?? true,
          httpStatus: res.httpStatus ?? 200,
          headersMs: res.headersMs,
          firstDataMs: res.firstDataMs,
          finishReason: res.finishReason,
          promptTokens: res.usage.prompt,
          outputTokens: outTok,
          thoughtTokens: res.usage.thoughts,
          maxOutputTokens,
          jsonValid: true,
          sceneCount: plan.scenes.length,
          thinkingAdjusted: Boolean(res.thinkingAdjusted),
          verdict: `Cut off by token limit (${outTok}/${maxOutputTokens} tokens)`,
          category: 'token_limit',
          checkedAt,
        };
      }

      return {
        ok: true,
        keyPresent: true,
        keyMasked,
        model: res.modelUsed,
        elapsedMs,
        requestSent: res.requestSent ?? true,
        httpStatus: res.httpStatus ?? 200,
        headersMs: res.headersMs,
        firstDataMs: res.firstDataMs,
        finishReason: res.finishReason,
        promptTokens: res.usage.prompt,
        outputTokens: outTok,
        thoughtTokens: res.usage.thoughts,
        maxOutputTokens,
        jsonValid: true,
        sceneCount: plan.scenes.length,
        thinkingAdjusted: Boolean(res.thinkingAdjusted),
        verdict: `OK — valid ${plan.scenes.length}-scene plan in ${(elapsedMs / 1000).toFixed(1)}s`,
        category: 'ok',
        checkedAt,
      };
    } catch (parseErr) {
      const errMsg = parseErr instanceof Error ? parseErr.message : String(parseErr);
      const jsonPos = extractJsonErrorPosition(errMsg);
      const isTruncated = finishUpper === 'MAX_TOKENS';
      const sec = Math.max(1, Math.round(elapsedMs / 1000));
      return {
        ok: false,
        keyPresent: true,
        keyMasked,
        model: res.modelUsed,
        elapsedMs,
        requestSent: res.requestSent ?? true,
        httpStatus: res.httpStatus ?? 200,
        headersMs: res.headersMs,
        firstDataMs: res.firstDataMs,
        finishReason: res.finishReason,
        promptTokens: res.usage.prompt,
        outputTokens: outTok,
        thoughtTokens: res.usage.thoughts,
        maxOutputTokens,
        jsonValid: false,
        ...(jsonPos !== undefined ? { jsonErrorPosition: jsonPos } : {}),
        thinkingAdjusted: Boolean(res.thinkingAdjusted),
        verdict: isTruncated
          ? `Cut off by token limit after ${sec} s (${outTok}/${maxOutputTokens} tokens)`
          : `Format error: invalid JSON${jsonPos !== undefined ? ` at char ${jsonPos}` : ''}`,
        category: isTruncated ? 'token_limit' : 'format_error',
        checkedAt,
      };
    }
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      throw err;
    }
    const elapsedMs = Math.max(0, nowFn() - startedAt);
    const classified = classifyDiagnosticError(err, {
      knownKeys: [cleanKey],
      sensitiveTexts: [SAMPLE_DIAGNOSTIC_SCRIPT, prompt, systemInstruction],
    });
    const verdictInfo = computeGenerationVerdict({
      modelUsed: model,
      calls: classified.requestSent ? 1 : 0,
      finishReason: classified.finishReason || 'UNKNOWN',
      totalDurationMs: elapsedMs,
      errorClass:
        classified.category === 'key_rejected'
          ? 'LlmAuthError'
          : classified.category === 'rate_limit'
            ? 'LlmRateLimitError'
            : classified.category === 'google_busy'
              ? 'LlmOverloadedError'
              : classified.category === 'timeout'
                ? 'LlmTimeoutError'
                : classified.category === 'no_internet' || classified.category === 'network_error'
                  ? 'LlmNetworkError'
                  : 'LlmBadResponseError',
      lastError: classified.reason,
      callTimeline: [
        {
          id: 'plan-diag',
          label: 'plan',
          stage: 'plan',
          startMs: 0,
          durationMs: elapsedMs,
          model,
          requestSent: classified.requestSent,
          ...(classified.httpStatus !== undefined ? { httpStatus: classified.httpStatus } : {}),
          ...(classified.headersMs !== undefined ? { headersMs: classified.headersMs } : {}),
          ...(classified.firstDataMs !== undefined ? { firstDataMs: classified.firstDataMs } : {}),
          finishReason: classified.finishReason || 'UNKNOWN',
          promptTokens: 0,
          outputTokens: 0,
          thoughtTokens: 0,
          maxOutputTokens,
          attempts: 1,
          usedFallback: false,
          status: classified.category === 'timeout' ? 'timeout' : 'error',
          error: classified.reason,
        },
      ],
    });

    return {
      ok: false,
      keyPresent: true,
      keyMasked,
      model,
      elapsedMs,
      requestSent: classified.requestSent,
      httpStatus: classified.httpStatus,
      headersMs: classified.headersMs,
      firstDataMs: classified.firstDataMs,
      finishReason: classified.finishReason || 'UNKNOWN',
      promptTokens: 0,
      outputTokens: 0,
      thoughtTokens: 0,
      maxOutputTokens,
      jsonValid: false,
      thinkingAdjusted: classified.thinkingAdjusted,
      verdict:
        classified.category === 'model_not_found' || classified.category === 'invalid_request'
          ? classified.resultLabel
          : verdictInfo.verdict,
      category: classified.category,
      checkedAt,
    };
  }
}

export function formatDiagnosticsCopyText(params: {
  connection?: ConnectionDiagnosticResult | null;
  selectedModels?: SelectedModelsDiagnosticsResult | null;
  planCall?: SamplePlanDiagnosticResult | null;
}): string {
  const lines: string[] = ['JEXRA AI Diagnostics Report'];
  if (params.connection) {
    const c = params.connection;
    lines.push(
      `Connection check (${c.checkedAt}): ${c.resultLabel} | key=${c.keyMasked} | model=${c.model} | sent=${c.requestSent ? 'yes' : 'no'} | HTTP=${c.httpStatus ?? '—'} | headers=${c.headersMs ?? '—'}ms | firstData=${c.firstDataMs ?? '—'}ms | total=${c.totalMs}ms`
    );
  }
  if (params.selectedModels) {
    const m = params.selectedModels;
    lines.push(`Selected models test (requests=${m.requestsUsed}, key=${m.keyMasked}):`);
    for (const r of m.results) {
      lines.push(
        `- [${r.role}] ${r.model}: ${r.badge} | HTTP=${r.httpStatus ?? '—'} | hdr=${r.headersMs ?? '—'}ms | first=${r.firstDataMs ?? '—'}ms${r.thinkingAdjusted ? ' | thinking setting adjusted' : ''} | ${r.reason}`
      );
    }
  }
  if (params.planCall) {
    const p = params.planCall;
    lines.push(
      `Plan call check (${p.model}): ${p.verdict} | time=${(p.elapsedMs / 1000).toFixed(1)}s | HTTP=${p.httpStatus ?? '—'} | finish=${p.finishReason} | out=${p.outputTokens}/${p.maxOutputTokens} | jsonValid=${p.jsonValid ? 'yes' : 'no'}${p.jsonErrorPosition !== undefined ? ` (pos ${p.jsonErrorPosition})` : ''}`
    );
  }
  return redactSensitiveText(lines.join('\n'));
}
