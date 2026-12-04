import {
  classifyLlmError,
  createTransportLlmProvider,
  GeminiStreamTransport,
  getActiveProvider,
} from '@/lib/llm/geminiProvider';
import {
  LlmContentPart,
  LlmError,
  LlmProvider,
  LlmRequest,
  LlmResult,
} from '@/lib/llm/provider';
import {
  ContentGuardCounts,
  EngineCallLogItem,
  EngineGenerationReport,
  QualityMode,
} from '@/lib/types';

export type { GeminiStreamTransport };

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
  attemptsPerCall: number[] = [];
  waitedMs = 0;
  modelChain: string[] = [];
  usedBackupModelFallback = false;
  factsCoveredPct?: number;
  promptTokens = 0;
  outputTokens = 0;
  thoughtTokens = 0;
  totalTokens = 0;
  finishReason = 'STOP';
  stageTimesMs: Record<string, number> = {};
  modelUsed = '';
  requestedModel = '';
  look = 'midnight';
  shotsPerKind: Record<string, number> = {};
  componentsUsed: Record<string, number> = {};
  qualityFixes = 0;
  staticFixes = 0;
  fallbackUsed = false;
  fallbackReason?: string;
  lastError?: string;
  errorClass?: string;
  qualityMode?: QualityMode;
  freeShotsCount = 0;
  contentGuardCounts: ContentGuardCounts = {
    emptyFixed: 0,
    placeholderFixed: 0,
    languageFixed: 0,
    rewrittenShots: 0,
    dropped: 0,
  };
  reviewTokens = 0;
  reviewDurationMs = 0;
  reviewSkippedReason?: string;
  warnings: string[] = [];
  requestedDurationSec?: number;
  actualDurationSec?: number;
  shotsPlannedCount?: number;
  shotsKeptCount?: number;
  wordBudgetTrims = 0;
  lengthDropsCount = 0;
  textOnlyBeforePercent?: number;
  textOnlyAfterPercent?: number;
  deadlineMs?: number;
  callTimeline: EngineCallLogItem[] = [];
  private finishedCallDurationsMs: number[] = [];

  setRequestedModel(model: string) {
    if (model && model.trim() && model !== 'unknown') {
      const clean = model.trim();
      this.requestedModel = clean;
      if (!this.modelUsed) {
        this.modelUsed = clean;
      }
      if (!this.modelChain.includes(clean)) {
        this.modelChain.push(clean);
      }
    }
  }

  private mergeModelChain(chain?: string[]) {
    if (!chain) return;
    for (const m of chain) {
      if (m && !this.modelChain.includes(m)) {
        this.modelChain.push(m);
      }
    }
  }

  addWarning(msg: string) {
    if (msg && !this.warnings.includes(msg)) {
      this.warnings.push(msg);
    }
  }

  recordCall(res: LlmResult, label = 'llm', startAbsMs?: number, salvaged = false) {
    const endAt = Date.now();
    const durationMs = startAbsMs ? Math.max(1, endAt - startAbsMs) : 0;
    const startMs = startAbsMs ? Math.max(0, startAbsMs - this.startedAt) : 0;
    const attempts = Math.max(1, res.attempts || 1);
    const waited = Math.max(0, res.waitedMs || 0);
    const chain = res.modelChain && res.modelChain.length > 0 ? [...res.modelChain] : [res.modelUsed];

    this.calls += 1;
    this.attemptsPerCall.push(attempts);
    this.waitedMs += waited;
    this.mergeModelChain(chain);
    if (res.usedFallback) {
      this.usedBackupModelFallback = true;
    }

    this.promptTokens += res.usage.prompt;
    this.outputTokens += res.usage.output;
    this.thoughtTokens += res.usage.thoughts;
    this.totalTokens += res.usage.total || res.usage.prompt + res.usage.output + res.usage.thoughts;
    this.finishReason = res.finishReason || this.finishReason;
    this.modelUsed = res.modelUsed || this.modelUsed || this.requestedModel;

    if (durationMs > 0) {
      this.finishedCallDurationsMs.push(durationMs);
    }

    this.callTimeline.push({
      id: `call_${this.callTimeline.length + 1}`,
      label,
      startMs,
      durationMs,
      model: res.modelUsed || this.modelUsed || this.requestedModel || 'gemini-2.5-flash',
      attempts,
      waitedMs: waited,
      modelChain: chain,
      usedFallback: res.usedFallback,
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
    const llmErr = err instanceof LlmError ? err : undefined;
    const resolvedModel =
      llmErr?.model ||
      (model && model !== 'unknown' ? model : '') ||
      this.modelUsed ||
      this.requestedModel ||
      'gemini-2.5-flash';

    this.setRequestedModel(resolvedModel);

    const attempts = Math.max(1, llmErr?.attempts ?? 1);
    const waited = Math.max(0, llmErr?.waitedMs ?? 0);
    const chain =
      llmErr?.modelChain && llmErr.modelChain.length > 0 ? [...llmErr.modelChain] : [resolvedModel];
    this.attemptsPerCall.push(attempts);
    this.waitedMs += waited;
    this.mergeModelChain(chain);
    if (chain.length > 1) {
      this.usedBackupModelFallback = true;
    }

    const partialUsage = llmErr?.usage;
    const pTok = partialUsage?.prompt ?? 0;
    const oTok = partialUsage?.output ?? 0;
    const tTok = partialUsage?.thoughts ?? 0;
    const totTok = partialUsage?.total ?? pTok + oTok + tTok;

    if (totTok > 0 || pTok > 0 || oTok > 0) {
      this.promptTokens += pTok;
      this.outputTokens += oTok;
      this.thoughtTokens += tTok;
      this.totalTokens += totTok;
    }

    const isTimeout =
      err instanceof DeadlineExceededError ||
      Boolean(llmErr?.isTimeout) ||
      /timeout|timed out|stalled|budget|per-call cap/i.test(message);

    this.calls += 1;
    this.lastError = message;
    this.errorClass = isAborted
      ? 'AbortError'
      : llmErr?.errorClass ||
        (err instanceof DeadlineExceededError
          ? 'DeadlineExceededError'
          : err instanceof Error
            ? err.name
            : 'UnknownError');

    this.callTimeline.push({
      id: `call_${this.callTimeline.length + 1}`,
      label,
      startMs,
      durationMs,
      model: resolvedModel,
      attempts,
      waitedMs: waited,
      modelChain: chain,
      usedFallback: chain.length > 1,
      promptTokens: pTok,
      outputTokens: oTok,
      thoughtTokens: tTok,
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
    if (err instanceof LlmError) {
      this.errorClass = err.errorClass;
      if (err.model) this.setRequestedModel(err.model);
      this.mergeModelChain(err.modelChain);
      if (err.waitedMs) this.waitedMs = Math.max(this.waitedMs, err.waitedMs);
    } else if (!this.errorClass) {
      this.errorClass = err instanceof Error ? err.name : 'UnknownError';
    }
  }

  toReport(): EngineGenerationReport {
    const anyFallback = this.fallbackUsed || this.usedBackupModelFallback;
    return {
      calls: this.calls,
      attemptsPerCall: [...this.attemptsPerCall],
      waitedMs: this.waitedMs,
      modelChain: [...this.modelChain],
      usedFallback: anyFallback,
      factsCoveredPct: this.factsCoveredPct,
      promptTokens: this.promptTokens,
      outputTokens: this.outputTokens,
      thoughtTokens: this.thoughtTokens,
      totalTokens: this.totalTokens,
      finishReason: this.finishReason,
      stageTimesMs: { ...this.stageTimesMs },
      modelUsed: this.modelUsed || this.requestedModel || 'gemini-2.5-flash',
      look: this.look,
      shotsPerKind: { ...this.shotsPerKind },
      componentsUsed: { ...this.componentsUsed },
      qualityFixes: this.qualityFixes,
      staticFixes: this.staticFixes,
      requestedDurationSec: this.requestedDurationSec,
      actualDurationSec: this.actualDurationSec,
      shotsPlannedCount: this.shotsPlannedCount,
      shotsKeptCount: this.shotsKeptCount,
      wordBudgetTrims: this.wordBudgetTrims,
      lengthDropsCount: this.lengthDropsCount,
      fallbackUsed: this.fallbackUsed,
      fallbackReason: this.fallbackReason,
      lastError: this.lastError,
      errorClass: this.errorClass,
      qualityMode: this.qualityMode,
      freeShotsCount: this.freeShotsCount,
      contentGuardCounts: { ...this.contentGuardCounts },
      reviewTokens: this.reviewTokens,
      reviewDurationMs: this.reviewDurationMs,
      reviewSkippedReason: this.reviewSkippedReason,
      warnings: this.warnings.length > 0 ? [...this.warnings] : undefined,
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

export function resolveProvider(
  provider?: LlmProvider,
  transport?: GeminiStreamTransport
): LlmProvider {
  if (provider) return provider;
  if (transport) return createTransportLlmProvider(transport);
  return getActiveProvider();
}

export async function executeStreamTextCall(params: {
  label: string;
  prompt: string;
  systemInstruction?: string;
  model?: string;
  maxOutputTokens: number;
  temperature?: number;
  responseMimeType?: string;
  responseSchema?: Record<string, unknown>;
  parts?: LlmContentPart[];
  signal?: AbortSignal;
  suppressToast?: boolean;
  deadline?: GlobalDeadline;
  report?: ReportAccumulator;
  onChunk?: (textSoFar: string) => void;
  provider?: LlmProvider;
  transport?: GeminiStreamTransport;
  idleTimeoutMs?: number;
  callTimeoutMs?: number;
}): Promise<{ res: LlmResult; startAbsMs: number }> {
  if (params.signal?.aborted) {
    throw new DOMException('Aborted', 'AbortError');
  }

  const provider = resolveProvider(params.provider, params.transport);
  const requestedModel = await provider.resolveModel(params.model);
  params.report?.setRequestedModel(requestedModel);

  if (params.deadline?.isExpired()) {
    const err = new DeadlineExceededError(
      `Global deadline (${Math.round(params.deadline.budgetMs / 1000)}s) reached before ${params.label}.`
    );
    params.report?.recordError(err);
    throw err;
  }

  const startAbsMs = Date.now();
  const remainingBudget = params.deadline ? params.deadline.remainingMs() : 70_000;
  const effectiveTimeoutMs = Math.max(
    1200,
    Math.min(params.callTimeoutMs ?? 70_000, remainingBudget)
  );

  const req: LlmRequest = {
    model: requestedModel,
    prompt: params.prompt,
    systemInstruction: params.systemInstruction,
    temperature: params.temperature,
    maxOutputTokens: params.maxOutputTokens,
    thinking: 'off',
    responseMimeType: params.responseMimeType ?? 'application/json',
    responseSchema: params.responseSchema,
    parts: params.parts,
    suppressToast: params.suppressToast ?? true,
    signal: params.signal,
    onChunk: params.onChunk,
    idleTimeoutMs: params.idleTimeoutMs ?? 25_000,
    timeoutMs: effectiveTimeoutMs,
    maxAttempts: 4,
  };

  try {
    const res = await provider.stream(req);
    return { res, startAbsMs };
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      throw err;
    }
    const classified = classifyLlmError(err, requestedModel);
    params.report?.recordCallFailure(params.label, requestedModel, startAbsMs, classified);
    throw classified;
  }
}

/**
 * Clean 2-attempt JSON helper routed via LlmProvider.
 */
export async function callGeminiJsonWithRecovery<T>(params: {
  label?: string;
  prompt: string;
  systemInstruction?: string;
  model?: string;
  maxOutputTokens: number;
  temperature?: number;
  responseSchema?: Record<string, unknown>;
  parts?: LlmContentPart[];
  signal?: AbortSignal;
  suppressToast?: boolean;
  deadline?: GlobalDeadline;
  report?: ReportAccumulator;
  provider?: LlmProvider;
  validate: (parsed: unknown) => T;
}): Promise<{ data: T; modelUsed: string; finishReason: string; res: LlmResult }> {
  const provider = resolveProvider(params.provider);
  const requestedModel = await provider.resolveModel(params.model);
  params.report?.setRequestedModel(requestedModel);

  if (params.deadline?.isExpired()) {
    throw new DeadlineExceededError();
  }

  const runOnce = async (useSchema: boolean): Promise<{ parsed: T; res: LlmResult }> => {
    const startAbsMs = Date.now();
    const req: LlmRequest = {
      model: requestedModel,
      prompt: params.prompt,
      systemInstruction: params.systemInstruction,
      temperature: params.temperature,
      maxOutputTokens: params.maxOutputTokens,
      thinking: 'off',
      responseMimeType: 'application/json',
      responseSchema: useSchema ? params.responseSchema : undefined,
      parts: params.parts,
      suppressToast: params.suppressToast ?? true,
      signal: params.signal,
      maxAttempts: 1,
    };

    try {
      const res = await provider.generate(req);
      params.report?.recordCall(res, params.label || 'aux', startAbsMs);
      if (!res.text.trim()) {
        throw new Error(`Empty response (finishReason=${res.finishReason})`);
      }
      const rawJson = JSON.parse(extractJsonObjectText(res.text)) as unknown;
      return { parsed: params.validate(rawJson), res };
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') throw err;
      const classified = classifyLlmError(err, requestedModel);
      params.report?.recordCallFailure(
        params.label || 'aux',
        requestedModel,
        startAbsMs,
        classified
      );
      throw classified;
    }
  };

  try {
    const first = await runOnce(Boolean(params.responseSchema));
    return {
      data: first.parsed,
      modelUsed: first.res.modelUsed,
      finishReason: first.res.finishReason,
      res: first.res,
    };
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') throw err;
    const msg = err instanceof Error ? err.message.toLowerCase() : String(err).toLowerCase();
    if (
      !params.deadline?.isExpired() &&
      params.responseSchema &&
      (msg.includes('schema') || msg.includes('400'))
    ) {
      const retry = await runOnce(false);
      return {
        data: retry.parsed,
        modelUsed: retry.res.modelUsed,
        finishReason: retry.res.finishReason,
        res: retry.res,
      };
    }
    throw err;
  }
}
