import {
  callGemini,
  callGeminiStream,
  CallGeminiOptions,
  CallGeminiResult,
  CallGeminiStreamOptions,
  GeminiApiError,
  GeminiContentPart,
} from '@/services/gemini';
import { EngineCallLogItem, EngineGenerationReport } from '@/lib/types';

export type GeminiStreamTransport = (
  prompt: string,
  options: CallGeminiStreamOptions
) => Promise<CallGeminiResult>;

export class DeadlineExceededError extends Error {
  constructor(message = 'Global generation time budget reached.') {
    super(message);
    this.name = 'DeadlineExceededError';
  }
}

export class GlobalDeadline {
  readonly startedAt: number;
  readonly budgetMs: number;
  readonly expiresAt: number;

  constructor(budgetMs: number, startedAt = Date.now()) {
    this.startedAt = startedAt;
    this.budgetMs = Math.max(1000, budgetMs);
    this.expiresAt = startedAt + this.budgetMs;
  }

  static forTargetSeconds(targetSeconds: number): GlobalDeadline {
    return new GlobalDeadline(targetSeconds <= 60 ? 90_000 : 150_000);
  }

  remainingMs(): number {
    return Math.max(0, this.expiresAt - Date.now());
  }

  elapsedMs(): number {
    return Math.max(0, Date.now() - this.startedAt);
  }

  isExpired(minUsableMs = 1200): boolean {
    return this.remainingMs() <= minUsableMs;
  }
}

export class ReportAccumulator {
  startedAt = Date.now();
  calls = 0;
  promptTokens = 0;
  outputTokens = 0;
  thoughtTokens = 0;
  totalTokens = 0;
  finishReason = 'STOP';
  stageTimesMs: Record<string, number> = {};
  modelUsed = '';
  look = 'midnight';
  shotsPerKind: Record<string, number> = {};
  componentsUsed: Record<string, number> = {};
  qualityFixes = 0;
  fallbackUsed = false;
  fallbackReason?: string;
  lastError?: string;
  textOnlyBeforePercent?: number;
  textOnlyAfterPercent?: number;
  deadlineMs?: number;
  callTimeline: EngineCallLogItem[] = [];
  private finishedCallDurationsMs: number[] = [];

  recordCall(res: CallGeminiResult, label = 'gemini', startAbsMs?: number, salvaged = false) {
    const endAt = Date.now();
    const durationMs = startAbsMs ? Math.max(1, endAt - startAbsMs) : 0;
    const startMs = startAbsMs ? Math.max(0, startAbsMs - this.startedAt) : 0;

    this.calls += 1;
    this.promptTokens += res.usage.prompt;
    this.outputTokens += res.usage.output;
    this.thoughtTokens += res.usage.thoughts;
    this.totalTokens += res.usage.total || res.usage.prompt + res.usage.output + res.usage.thoughts;
    this.finishReason = res.finishReason || this.finishReason;
    this.modelUsed = res.modelUsed || this.modelUsed;

    if (durationMs > 0) {
      this.finishedCallDurationsMs.push(durationMs);
    }

    this.callTimeline.push({
      id: `call_${this.callTimeline.length + 1}`,
      label,
      startMs,
      durationMs,
      model: res.modelUsed || this.modelUsed || 'gemini',
      promptTokens: res.usage.prompt,
      outputTokens: res.usage.output,
      thoughtTokens: res.usage.thoughts,
      finishReason: res.finishReason || 'STOP',
      status: salvaged ? 'salvaged' : 'ok',
    });
  }

  recordCallFailure(label: string, model: string, startAbsMs: number, err: unknown) {
    const durationMs = Math.max(1, Date.now() - startAbsMs);
    const startMs = Math.max(0, startAbsMs - this.startedAt);
    const message = err instanceof Error ? err.message : String(err);
    const isAborted = err instanceof DOMException && err.name === 'AbortError';
    const isTimeout =
      err instanceof DeadlineExceededError ||
      (err instanceof GeminiApiError && (err.isIdleTimeout || err.isCallTimeout)) ||
      /timeout|timed out|stalled|budget/i.test(message);

    this.calls += 1;
    this.lastError = message;
    this.callTimeline.push({
      id: `call_${this.callTimeline.length + 1}`,
      label,
      startMs,
      durationMs,
      model: (err instanceof GeminiApiError && err.model) || model || this.modelUsed || 'gemini',
      promptTokens: 0,
      outputTokens: 0,
      thoughtTokens: 0,
      finishReason: isAborted ? 'ABORTED' : isTimeout ? 'TIMEOUT' : 'ERROR',
      status: isAborted ? 'aborted' : isTimeout ? 'timeout' : 'error',
      error: message,
    });
  }

  estimateRemainingSec(remainingCalls: number): number | undefined {
    if (remainingCalls <= 0 || this.finishedCallDurationsMs.length === 0) return undefined;
    const sorted = [...this.finishedCallDurationsMs].sort((a, b) => a - b);
    const mid = Math.floor(sorted.length / 2);
    const medianMs =
      sorted.length % 2 === 1 ? sorted[mid] : Math.round((sorted[mid - 1] + sorted[mid]) / 2);
    return Math.max(1, Math.round((medianMs * remainingCalls) / 1000) + 2);
  }

  recordStageTime(stage: string, ms: number) {
    this.stageTimesMs[stage] = (this.stageTimesMs[stage] ?? 0) + Math.max(0, Math.round(ms));
  }

  recordError(err: unknown) {
    this.lastError = err instanceof Error ? err.message : String(err);
  }

  toReport(): EngineGenerationReport {
    return {
      calls: this.calls,
      promptTokens: this.promptTokens,
      outputTokens: this.outputTokens,
      thoughtTokens: this.thoughtTokens,
      totalTokens: this.totalTokens,
      finishReason: this.finishReason,
      stageTimesMs: { ...this.stageTimesMs },
      modelUsed: this.modelUsed || 'unknown',
      look: this.look,
      shotsPerKind: { ...this.shotsPerKind },
      componentsUsed: { ...this.componentsUsed },
      qualityFixes: this.qualityFixes,
      fallbackUsed: this.fallbackUsed,
      fallbackReason: this.fallbackReason,
      lastError: this.lastError,
      textOnlyBeforePercent: this.textOnlyBeforePercent,
      textOnlyAfterPercent: this.textOnlyAfterPercent,
      deadlineMs: this.deadlineMs,
      totalDurationMs: Math.max(1, Date.now() - this.startedAt),
      callTimeline: [...this.callTimeline],
      createdAt: new Date().toISOString(),
    };
  }
}

export function extractJsonObjectText(raw: string): string {
  const trimmed = raw
    .trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();
  const firstObj = trimmed.indexOf('{');
  const lastObj = trimmed.lastIndexOf('}');
  const firstArr = trimmed.indexOf('[');
  const lastArr = trimmed.lastIndexOf(']');

  if (firstArr !== -1 && (firstObj === -1 || firstArr < firstObj) && lastArr > firstArr) {
    return trimmed.slice(firstArr, lastArr + 1);
  }
  if (firstObj !== -1 && lastObj > firstObj) {
    return trimmed.slice(firstObj, lastObj + 1);
  }
  return trimmed;
}

export async function executeStreamTextCall(params: {
  label: string;
  prompt: string;
  systemInstruction?: string;
  model?: string;
  maxOutputTokens: number;
  temperature?: number;
  responseSchema?: Record<string, unknown>;
  parts?: GeminiContentPart[];
  signal?: AbortSignal;
  suppressToast?: boolean;
  deadline?: GlobalDeadline;
  report?: ReportAccumulator;
  onChunk?: (textSoFar: string) => void;
  transport?: GeminiStreamTransport;
  idleTimeoutMs?: number;
  callTimeoutMs?: number;
}): Promise<{ res: CallGeminiResult; startAbsMs: number }> {
  if (params.signal?.aborted) {
    throw new DOMException('Aborted', 'AbortError');
  }
  if (params.deadline?.isExpired()) {
    throw new DeadlineExceededError(
      `Global deadline (${Math.round(params.deadline.budgetMs / 1000)}s) reached before ${params.label}.`
    );
  }

  const startAbsMs = Date.now();
  const remainingBudget = params.deadline ? params.deadline.remainingMs() : 70_000;
  const effectiveTimeoutMs = Math.max(
    1200,
    Math.min(params.callTimeoutMs ?? 70_000, remainingBudget)
  );
  const transport = params.transport ?? callGeminiStream;

  const opts: CallGeminiStreamOptions = {
    model: params.model,
    systemInstruction: params.systemInstruction,
    temperature: params.temperature,
    maxOutputTokens: params.maxOutputTokens,
    thinking: 'off',
    responseMimeType: 'application/json',
    responseSchema: params.responseSchema,
    parts: params.parts,
    suppressToast: params.suppressToast ?? true,
    signal: params.signal,
    onChunk: params.onChunk,
    idleTimeoutMs: params.idleTimeoutMs ?? 25_000,
    timeoutMs: effectiveTimeoutMs,
    maxAttempts: 2,
  };

  try {
    const res = await transport(params.prompt, opts);
    return { res, startAbsMs };
  } catch (err) {
    params.report?.recordCallFailure(params.label, params.model || 'gemini', startAbsMs, err);
    throw err;
  }
}

/**
 * Clean 2-attempt JSON helper for Illustrator & Reviewer (no doubled maxOutputTokens, no split-half).
 */
export async function callGeminiJsonWithRecovery<T>(params: {
  label?: string;
  prompt: string;
  systemInstruction?: string;
  model?: string;
  maxOutputTokens: number;
  temperature?: number;
  responseSchema?: Record<string, unknown>;
  parts?: GeminiContentPart[];
  signal?: AbortSignal;
  suppressToast?: boolean;
  deadline?: GlobalDeadline;
  report?: ReportAccumulator;
  validate: (parsed: unknown) => T;
}): Promise<{ data: T; modelUsed: string; finishReason: string }> {
  if (params.deadline?.isExpired()) {
    throw new DeadlineExceededError();
  }

  const runOnce = async (useSchema: boolean): Promise<{ parsed: T; res: CallGeminiResult }> => {
    const startAbsMs = Date.now();
    const opts: CallGeminiOptions = {
      model: params.model,
      systemInstruction: params.systemInstruction,
      temperature: params.temperature,
      maxOutputTokens: params.maxOutputTokens,
      thinking: 'off',
      responseMimeType: 'application/json',
      responseSchema: useSchema ? params.responseSchema : undefined,
      parts: params.parts,
      suppressToast: params.suppressToast ?? true,
      signal: params.signal,
      retryCount: 1,
    };

    try {
      const res = await callGemini(params.prompt, opts);
      params.report?.recordCall(res, params.label || 'aux', startAbsMs);
      if (!res.text.trim()) {
        throw new Error(`Empty response (finishReason=${res.finishReason})`);
      }
      const rawJson = JSON.parse(extractJsonObjectText(res.text)) as unknown;
      return { parsed: params.validate(rawJson), res };
    } catch (err) {
      params.report?.recordCallFailure(
        params.label || 'aux',
        params.model || 'gemini',
        startAbsMs,
        err
      );
      throw err;
    }
  };

  try {
    const first = await runOnce(Boolean(params.responseSchema));
    return {
      data: first.parsed,
      modelUsed: first.res.modelUsed,
      finishReason: first.res.finishReason,
    };
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') throw err;
    const msg = err instanceof Error ? err.message.toLowerCase() : String(err).toLowerCase();
    // Max 2 attempts total: retry once without responseSchema if 400/schema, or transient
    if (
      !params.deadline?.isExpired() &&
      (params.responseSchema && (msg.includes('schema') || msg.includes('400')))
    ) {
      const retry = await runOnce(false);
      return {
        data: retry.parsed,
        modelUsed: retry.res.modelUsed,
        finishReason: retry.res.finishReason,
      };
    }
    throw err;
  }
}
