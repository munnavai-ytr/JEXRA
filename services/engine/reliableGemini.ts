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
  LlmStatusEvent,
  LlmTimeoutPhase,
} from '@/lib/llm/provider';
import {
  ContentGuardCounts,
  DirectorNotes,
  EngineCallLogItem,
  EngineGenerationReport,
  QualityMode,
  SceneTelemetryEntry,
} from '@/lib/types';

export type { GeminiStreamTransport };

export class DeadlineExceededError extends Error {
  stage?: string;
  callLabel?: string;
  elapsedMs?: number;
  waitedMs?: number;
  model?: string;
  attempts?: number;
  modelChain?: string[];
  readonly timeoutPhase: LlmTimeoutPhase = 'global_deadline';

  constructor(
    message = 'Global generation time budget reached.',
    opts?: {
      stage?: string;
      callLabel?: string;
      elapsedMs?: number;
      waitedMs?: number;
      model?: string;
      attempts?: number;
      modelChain?: string[];
    }
  ) {
    super(message);
    this.name = 'DeadlineExceededError';
    this.stage = opts?.stage;
    this.callLabel = opts?.callLabel;
    this.elapsedMs = opts?.elapsedMs;
    this.waitedMs = opts?.waitedMs;
    this.model = opts?.model;
    this.attempts = opts?.attempts;
    this.modelChain = opts?.modelChain ? [...opts.modelChain] : undefined;
  }
}

/**
 * Base stage inference budgets (ms) for Code-to-Video generation.
 * Scaled up ~40% from initial values to accommodate BYOK free-tier keys
 * (low RPM, transient rate-limit waits, and multi-model backup switching)
 * without prematurely cutting off later stages.
 */
export const CODE_VIDEO_STAGE_BUDGET_MS = {
  skillDirector: 63_000,
  plan: 70_000,
  codeWriteShort: 140_000,
  codeWriteLong: 168_000,
  repairAllowance: 63_000,
  polish: 112_000,
} as const;

export function computeStageDeadlineBudgetMs(params: {
  candidateCount?: number;
  firstTokenTimeoutMs?: number;
  generationMs?: number;
  maxRetryWaitMs?: number;
  safetyCapMs?: number;
}): number {
  const candidates = Math.max(1, Math.round(params.candidateCount ?? 1));
  const ttft = Math.max(1000, Math.round(params.firstTokenTimeoutMs ?? 35_000));
  const gen = Math.max(5000, Math.round(params.generationMs ?? 30_000));
  const waits = Math.max(0, Math.round(params.maxRetryWaitMs ?? 26_000));
  const cap = Math.max(45_000, Math.round(params.safetyCapMs ?? 360_000));
  return Math.min(cap, candidates * ttft + gen + waits);
}

export class GlobalDeadline {
  readonly startedAt: number;
  readonly budgetMs: number;
  private _expiresAt: number;
  private _retryWaitExtensionMs = 0;
  private readonly maxRetryWaitExtensionMs = 300_000;

  constructor(budgetMs: number, startedAt = Date.now()) {
    this.startedAt = startedAt;
    this.budgetMs = Math.max(1000, budgetMs);
    this._expiresAt = startedAt + this.budgetMs;
  }

  get expiresAt(): number {
    return this._expiresAt;
  }

  get retryWaitExtensionMs(): number {
    return this._retryWaitExtensionMs;
  }

  effectiveBudgetMs(): number {
    return this.budgetMs + this._retryWaitExtensionMs;
  }

  /**
   * Grants extra deadline time equal to backoff sleeps so 429/503 retries
   * in earlier stages do not consume the inference budget of later stages.
   */
  grantRetryWait(waitedMs: number): number {
    const clean = Math.max(0, Math.round(waitedMs || 0));
    if (clean <= 0) return 0;
    const headroom = Math.max(0, this.maxRetryWaitExtensionMs - this._retryWaitExtensionMs);
    const grant = Math.min(clean, headroom);
    if (grant > 0) {
      this._retryWaitExtensionMs += grant;
      this._expiresAt += grant;
    }
    return grant;
  }

  static forTargetSeconds(targetSeconds: number): GlobalDeadline {
    return new GlobalDeadline(targetSeconds <= 60 ? 120_000 : 180_000);
  }

  static forCodeVideoStages(opts: {
    targetSeconds: number;
    hasSkill: boolean;
    qualityMode: QualityMode;
    segmentCount?: number;
    candidateCount?: number;
  }): GlobalDeadline {
    const extraSegments = Math.max(0, (opts.segmentCount ?? 1) - 1);
    const candidates = Math.max(1, Math.round(opts.candidateCount ?? 1));
    let sum =
      CODE_VIDEO_STAGE_BUDGET_MS.plan +
      extraSegments * 35_000 +
      (opts.targetSeconds > 60
        ? CODE_VIDEO_STAGE_BUDGET_MS.codeWriteLong
        : CODE_VIDEO_STAGE_BUDGET_MS.codeWriteShort) +
      CODE_VIDEO_STAGE_BUDGET_MS.repairAllowance;
    if (opts.hasSkill) {
      sum += CODE_VIDEO_STAGE_BUDGET_MS.skillDirector;
    }
    if (opts.qualityMode === 'best') {
      sum += CODE_VIDEO_STAGE_BUDGET_MS.polish;
    }
    if (candidates > 1) {
      sum += Math.min(180_000, (candidates - 1) * 35_000 + 26_000);
    }
    return new GlobalDeadline(Math.min(540_000, sum));
  }

  remainingMs(): number {
    return Math.max(0, this._expiresAt - Date.now());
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
  retryWaitExtensionMs = 0;
  modelChain: string[] = [];
  switchReasons: string[] = [];
  usedBackupModelFallback = false;
  factsCoveredPct?: number;
  beatCount?: number;
  segmentCount?: number;
  coveredBeatCount?: number;
  uncoveredBeatIds?: string[];
  beatCoveragePct?: number;
  coverageRepairUsed?: boolean;
  visualNeedsSummary?: Record<string, number>;
  contentKind?: string;
  directionSummary?: string;
  skillUsed?: boolean;
  skillConflicts?: string[];
  diversityScoreBefore?: number;
  diversityScore?: number;
  diversityDetail?: {
    distinctMotifs: number;
    distinctMediums: number;
    distinctLayouts: number;
    maxConsecutiveRepeat: number;
    sceneCount: number;
  };
  validatorFindings?: string[];
  localFixesApplied?: string[];
  directorGuardChanges?: string[];
  targetedCorrectionUsed?: boolean;
  planPromptTokens = 0;
  planOutputTokens = 0;
  planMaxOutputTokens?: number;
  planTokensPerScene?: number;
  planTimeMs = 0;
  sceneTelemetry?: SceneTelemetryEntry[];
  layoutConsecutiveRepeats?: number;
  layoutMaxRepeatStreak?: number;
  opacityOnlyScenesCount?: number;
  apiHelpersCalled?: string[];
  promptTokens = 0;
  outputTokens = 0;
  thoughtTokens = 0;
  totalTokens = 0;
  finishReason = 'STOP';
  lastOutputTokens?: number;
  lastMaxOutputTokens?: number;
  jsonErrorPosition?: number;
  responseFailureKind?: 'truncated' | 'invalid_json' | 'safety_blocked' | 'empty';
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
  timeoutStage?: string;
  timeoutCallLabel?: string;
  timeoutPhase?: LlmTimeoutPhase;
  sawOverload = false;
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
  writerCodeChars?: number;
  codeTruncationCount?: number;
  deadlineMs?: number;
  renderMode?: '2d' | '3d';
  renderModeReason?: string;
  threeRepairAttempts?: number;
  threeFallbackUsed?: boolean;
  threeFallbackReason?: string;
  directorNotes?: DirectorNotes;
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

  recordCall(
    res: LlmResult,
    label = 'llm',
    startAbsMs?: number,
    salvaged = false,
    stage?: string,
    maxOutputTokens?: number
  ) {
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
    if (res.switchReasons && res.switchReasons.length > 0) {
      for (const reason of res.switchReasons) {
        if (reason && !this.switchReasons.includes(reason)) {
          this.switchReasons.push(reason);
        }
      }
    }
    if (res.usedFallback || chain.length > 1 || this.modelChain.length > 1) {
      this.usedBackupModelFallback = true;
    }

    this.promptTokens += res.usage.prompt;
    this.outputTokens += res.usage.output;
    this.thoughtTokens += res.usage.thoughts;
    this.totalTokens += res.usage.total || res.usage.prompt + res.usage.output + res.usage.thoughts;
    if (label.startsWith('code-video-plan') || label === 'code-video-storyboard-repair') {
      this.planPromptTokens += res.usage.prompt;
      this.planOutputTokens += res.usage.output;
      if (maxOutputTokens !== undefined) {
        this.planMaxOutputTokens = Math.max(this.planMaxOutputTokens ?? 0, maxOutputTokens);
      }
    }
    this.finishReason = res.finishReason || this.finishReason;
    this.lastOutputTokens = res.usage.output;
    if (maxOutputTokens !== undefined) {
      this.lastMaxOutputTokens = maxOutputTokens;
    }
    this.modelUsed = res.modelUsed || this.modelUsed || this.requestedModel;

    if (durationMs > 0) {
      this.finishedCallDurationsMs.push(durationMs);
    }

    const thinkingAdjusted = Boolean(
      res.thinkingAdjusted || res.modelTimings?.some((t) => t.thinkingAdjusted)
    );
    const retries = Math.max(0, attempts - 1);
    const switches =
      res.switchReasons && res.switchReasons.length > 0
        ? res.switchReasons.length
        : Math.max(0, chain.length - 1);

    this.callTimeline.push({
      id: `call_${this.callTimeline.length + 1}`,
      label,
      ...(stage ? { stage } : {}),
      startMs,
      durationMs,
      model: res.modelUsed || this.modelUsed || this.requestedModel || 'gemini-2.5-flash',
      attempts,
      retries,
      switches,
      waitedMs: waited,
      modelChain: chain,
      ...(res.modelTimings && res.modelTimings.length > 0 ? { modelTimings: [...res.modelTimings] } : {}),
      ...(res.switchReasons && res.switchReasons.length > 0 ? { switchReasons: [...res.switchReasons] } : {}),
      ...(thinkingAdjusted ? { thinkingAdjusted: true } : {}),
      usedFallback: Boolean(res.usedFallback || chain.length > 1),
      promptTokens: res.usage.prompt,
      outputTokens: res.usage.output,
      thoughtTokens: res.usage.thoughts,
      ...(maxOutputTokens !== undefined ? { maxOutputTokens } : {}),
      finishReason: res.finishReason || 'UNKNOWN',
      requestSent: res.requestSent ?? true,
      ...(res.httpStatus !== undefined ? { httpStatus: res.httpStatus } : {}),
      ...(res.headersMs !== undefined ? { headersMs: res.headersMs } : {}),
      ...(res.firstDataMs !== undefined ? { firstDataMs: res.firstDataMs } : {}),
      parseStatus: salvaged ? 'salvaged' : 'ok',
      status: salvaged ? 'salvaged' : 'ok',
    });
  }

  markLastTimelineItemParseFailure(opts: {
    jsonErrorPosition?: number;
    responseFailureKind?: 'truncated' | 'invalid_json' | 'safety_blocked' | 'empty';
    error?: string;
  }) {
    const last = this.callTimeline[this.callTimeline.length - 1];
    if (!last) return;
    if (opts.jsonErrorPosition !== undefined) {
      last.jsonErrorPosition = opts.jsonErrorPosition;
      this.jsonErrorPosition = opts.jsonErrorPosition;
    }
    if (opts.responseFailureKind) {
      last.responseFailureKind = opts.responseFailureKind;
      last.parseStatus = opts.responseFailureKind;
      this.responseFailureKind = opts.responseFailureKind;
    }
    if (opts.error) {
      last.error = opts.error;
    }
  }

  recordCallFailure(
    label: string,
    model: string,
    startAbsMs: number,
    err: unknown,
    stage?: string,
    maxOutputTokens?: number
  ) {
    const durationMs = Math.max(1, Date.now() - startAbsMs);
    const startMs = Math.max(0, startAbsMs - this.startedAt);
    const message = err instanceof Error ? err.message : String(err);
    const isAborted = err instanceof DOMException && err.name === 'AbortError';
    const llmErr = err instanceof LlmError ? err : undefined;
    const deadlineErr = err instanceof DeadlineExceededError ? err : undefined;
    const resolvedModel =
      llmErr?.model ||
      deadlineErr?.model ||
      (model && model !== 'unknown' ? model : '') ||
      this.modelUsed ||
      this.requestedModel ||
      'gemini-2.5-flash';

    this.setRequestedModel(resolvedModel);

    const attempts = Math.max(1, llmErr?.attempts ?? deadlineErr?.attempts ?? 1);
    const waited = Math.max(0, llmErr?.waitedMs ?? deadlineErr?.waitedMs ?? 0);
    const chain =
      llmErr?.modelChain && llmErr.modelChain.length > 0
        ? [...llmErr.modelChain]
        : deadlineErr?.modelChain && deadlineErr.modelChain.length > 0
          ? [...deadlineErr.modelChain]
          : [resolvedModel];
    this.attemptsPerCall.push(attempts);
    this.waitedMs += waited;
    this.mergeModelChain(chain);
    if (llmErr?.switchReasons && llmErr.switchReasons.length > 0) {
      for (const reason of llmErr.switchReasons) {
        if (reason && !this.switchReasons.includes(reason)) {
          this.switchReasons.push(reason);
        }
      }
    }
    if (chain.length > 1 || this.modelChain.length > 1) {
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

    const resolvedCap = llmErr?.maxOutputTokens ?? maxOutputTokens;
    if (resolvedCap !== undefined) {
      this.lastMaxOutputTokens = resolvedCap;
    }
    if (llmErr?.usage?.output !== undefined) {
      this.lastOutputTokens = llmErr.usage.output;
    }
    if (llmErr?.jsonErrorPosition !== undefined) {
      this.jsonErrorPosition = llmErr.jsonErrorPosition;
    }
    if (llmErr?.responseFailureKind) {
      this.responseFailureKind = llmErr.responseFailureKind;
    }

    const timeoutPhase = llmErr?.timeoutPhase ?? deadlineErr?.timeoutPhase;
    const sawOverload = Boolean(llmErr?.sawOverload || llmErr?.errorClass === 'LlmOverloadedError');
    if (sawOverload) {
      this.sawOverload = true;
    }
    const isTimeout =
      Boolean(deadlineErr) ||
      Boolean(llmErr?.isTimeout) ||
      Boolean(timeoutPhase) ||
      /timeout|timed out|stalled|budget|per-call cap/i.test(message);

    if (isTimeout) {
      this.timeoutStage = stage || llmErr?.stage || deadlineErr?.stage || this.timeoutStage;
      this.timeoutCallLabel = label || llmErr?.callLabel || deadlineErr?.callLabel;
      if (timeoutPhase) {
        this.timeoutPhase = timeoutPhase;
      }
    }

    const resolvedFinishReason =
      llmErr?.finishReason || (isAborted ? 'ABORTED' : isTimeout ? 'TIMEOUT' : 'ERROR');
    if (llmErr?.finishReason) {
      this.finishReason = llmErr.finishReason;
    }

    this.calls += 1;
    this.lastError = message;
    this.errorClass = isAborted
      ? 'AbortError'
      : llmErr?.errorClass ||
        (deadlineErr
          ? 'DeadlineExceededError'
          : err instanceof Error
            ? err.name
            : 'UnknownError');

    const thinkingAdjusted = Boolean(
      llmErr?.thinkingAdjusted || llmErr?.modelTimings?.some((t) => t.thinkingAdjusted)
    );
    const retries = Math.max(0, attempts - 1);
    const switches =
      llmErr?.switchReasons && llmErr.switchReasons.length > 0
        ? llmErr.switchReasons.length
        : Math.max(0, chain.length - 1);
    const httpStatus = llmErr?.httpStatus ?? llmErr?.status;
    const requestSent =
      llmErr?.requestSent !== undefined
        ? llmErr.requestSent
        : deadlineErr
          ? false
          : httpStatus !== undefined;

    this.callTimeline.push({
      id: `call_${this.callTimeline.length + 1}`,
      label,
      ...(stage || llmErr?.stage ? { stage: stage || llmErr?.stage } : {}),
      startMs,
      durationMs,
      model: resolvedModel,
      attempts,
      retries,
      switches,
      waitedMs: waited,
      modelChain: chain,
      ...(llmErr?.modelTimings && llmErr.modelTimings.length > 0
        ? { modelTimings: [...llmErr.modelTimings] }
        : {}),
      ...(llmErr?.switchReasons && llmErr.switchReasons.length > 0
        ? { switchReasons: [...llmErr.switchReasons] }
        : {}),
      ...(thinkingAdjusted ? { thinkingAdjusted: true } : {}),
      usedFallback: chain.length > 1,
      promptTokens: pTok,
      outputTokens: oTok,
      thoughtTokens: tTok,
      ...(resolvedCap !== undefined ? { maxOutputTokens: resolvedCap } : {}),
      finishReason: resolvedFinishReason,
      ...(llmErr?.jsonErrorPosition !== undefined
        ? { jsonErrorPosition: llmErr.jsonErrorPosition }
        : {}),
      ...(llmErr?.responseFailureKind
        ? { responseFailureKind: llmErr.responseFailureKind }
        : {}),
      requestSent,
      ...(httpStatus !== undefined ? { httpStatus } : {}),
      ...(llmErr?.headersMs !== undefined ? { headersMs: llmErr.headersMs } : {}),
      ...(llmErr?.firstDataMs !== undefined ? { firstDataMs: llmErr.firstDataMs } : {}),
      parseStatus: llmErr?.responseFailureKind ?? 'not_applicable',
      status: isAborted ? 'aborted' : isTimeout ? 'timeout' : 'error',
      ...(timeoutPhase ? { timeoutPhase } : {}),
      ...(sawOverload ? { sawOverload } : {}),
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
      if (err.stage) this.timeoutStage = err.stage;
      if (err.callLabel) this.timeoutCallLabel = err.callLabel;
      if (err.timeoutPhase) this.timeoutPhase = err.timeoutPhase;
      if (err.finishReason) this.finishReason = err.finishReason;
      if (err.usage?.output !== undefined) this.lastOutputTokens = err.usage.output;
      if (err.maxOutputTokens !== undefined) this.lastMaxOutputTokens = err.maxOutputTokens;
      if (err.jsonErrorPosition !== undefined) this.jsonErrorPosition = err.jsonErrorPosition;
      if (err.responseFailureKind) this.responseFailureKind = err.responseFailureKind;
      if (err.sawOverload || err.errorClass === 'LlmOverloadedError') this.sawOverload = true;
    } else if (err instanceof DeadlineExceededError) {
      this.errorClass = 'DeadlineExceededError';
      if (err.model) this.setRequestedModel(err.model);
      this.mergeModelChain(err.modelChain);
      if (err.stage) this.timeoutStage = err.stage;
      if (err.callLabel) this.timeoutCallLabel = err.callLabel;
      this.timeoutPhase = err.timeoutPhase;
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
      ...(this.retryWaitExtensionMs > 0 ? { retryWaitExtensionMs: this.retryWaitExtensionMs } : {}),
      modelChain: [...this.modelChain],
      ...(this.switchReasons.length > 0 ? { switchReasons: [...this.switchReasons] } : {}),
      usedFallback: anyFallback,
      factsCoveredPct: this.factsCoveredPct,
      ...(this.beatCount !== undefined ? { beatCount: this.beatCount } : {}),
      ...(this.segmentCount !== undefined ? { segmentCount: this.segmentCount } : {}),
      ...(this.coveredBeatCount !== undefined ? { coveredBeatCount: this.coveredBeatCount } : {}),
      ...(this.uncoveredBeatIds !== undefined ? { uncoveredBeatIds: [...this.uncoveredBeatIds] } : {}),
      ...(this.beatCoveragePct !== undefined ? { beatCoveragePct: this.beatCoveragePct } : {}),
      ...(this.coverageRepairUsed !== undefined ? { coverageRepairUsed: this.coverageRepairUsed } : {}),
      ...(this.visualNeedsSummary ? { visualNeedsSummary: { ...this.visualNeedsSummary } } : {}),
      ...(this.contentKind ? { contentKind: this.contentKind } : {}),
      ...(this.directionSummary ? { directionSummary: this.directionSummary } : {}),
      ...(this.skillUsed !== undefined ? { skillUsed: this.skillUsed } : {}),
      ...(this.skillConflicts && this.skillConflicts.length > 0
        ? { skillConflicts: [...this.skillConflicts] }
        : {}),
      ...(this.diversityScoreBefore !== undefined
        ? { diversityScoreBefore: this.diversityScoreBefore }
        : {}),
      ...(this.diversityScore !== undefined ? { diversityScore: this.diversityScore } : {}),
      ...(this.diversityDetail ? { diversityDetail: { ...this.diversityDetail } } : {}),
      ...(this.validatorFindings && this.validatorFindings.length > 0
        ? { validatorFindings: [...this.validatorFindings] }
        : {}),
      ...(this.localFixesApplied && this.localFixesApplied.length > 0
        ? { localFixesApplied: [...this.localFixesApplied] }
        : {}),
      ...(this.directorGuardChanges && this.directorGuardChanges.length > 0
        ? { directorGuardChanges: [...this.directorGuardChanges] }
        : {}),
      ...(this.targetedCorrectionUsed !== undefined
        ? { targetedCorrectionUsed: this.targetedCorrectionUsed }
        : {}),
      ...(this.planPromptTokens > 0 || this.planOutputTokens > 0
        ? {
            planPromptTokens: this.planPromptTokens,
            planOutputTokens: this.planOutputTokens,
          }
        : {}),
      ...(this.planMaxOutputTokens !== undefined
        ? { planMaxOutputTokens: this.planMaxOutputTokens }
        : {}),
      ...(this.planTokensPerScene !== undefined
        ? { planTokensPerScene: this.planTokensPerScene }
        : {}),
      ...(this.planTimeMs > 0 ? { planTimeMs: this.planTimeMs } : {}),
      ...(this.sceneTelemetry && this.sceneTelemetry.length > 0
        ? { sceneTelemetry: this.sceneTelemetry.map((s) => ({ ...s, apiHelpersUsed: [...s.apiHelpersUsed] })) }
        : {}),
      ...(this.layoutConsecutiveRepeats !== undefined
        ? { layoutConsecutiveRepeats: this.layoutConsecutiveRepeats }
        : {}),
      ...(this.layoutMaxRepeatStreak !== undefined
        ? { layoutMaxRepeatStreak: this.layoutMaxRepeatStreak }
        : {}),
      ...(this.opacityOnlyScenesCount !== undefined
        ? { opacityOnlyScenesCount: this.opacityOnlyScenesCount }
        : {}),
      ...(this.apiHelpersCalled ? { apiHelpersCalled: [...this.apiHelpersCalled] } : {}),
      promptTokens: this.promptTokens,
      outputTokens: this.outputTokens,
      thoughtTokens: this.thoughtTokens,
      totalTokens: this.totalTokens,
      finishReason: this.finishReason,
      ...(this.lastOutputTokens !== undefined ? { lastOutputTokens: this.lastOutputTokens } : {}),
      ...(this.lastMaxOutputTokens !== undefined
        ? { lastMaxOutputTokens: this.lastMaxOutputTokens }
        : {}),
      ...(this.jsonErrorPosition !== undefined
        ? { jsonErrorPosition: this.jsonErrorPosition }
        : {}),
      ...(this.responseFailureKind ? { responseFailureKind: this.responseFailureKind } : {}),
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
      ...(this.timeoutStage ? { timeoutStage: this.timeoutStage } : {}),
      ...(this.timeoutCallLabel ? { timeoutCallLabel: this.timeoutCallLabel } : {}),
      ...(this.timeoutPhase ? { timeoutPhase: this.timeoutPhase } : {}),
      ...(this.sawOverload ? { sawOverload: this.sawOverload } : {}),
      qualityMode: this.qualityMode,
      freeShotsCount: this.freeShotsCount,
      contentGuardCounts: { ...this.contentGuardCounts },
      reviewTokens: this.reviewTokens,
      reviewDurationMs: this.reviewDurationMs,
      reviewSkippedReason: this.reviewSkippedReason,
      warnings: this.warnings.length > 0 ? [...this.warnings] : undefined,
      textOnlyBeforePercent: this.textOnlyBeforePercent,
      textOnlyAfterPercent: this.textOnlyAfterPercent,
      ...(this.writerCodeChars !== undefined ? { writerCodeChars: this.writerCodeChars } : {}),
      ...(this.codeTruncationCount !== undefined ? { codeTruncationCount: this.codeTruncationCount } : {}),
      deadlineMs: this.deadlineMs,
      ...(this.renderMode ? { renderMode: this.renderMode } : {}),
      ...(this.renderModeReason ? { renderModeReason: this.renderModeReason } : {}),
      ...(this.threeRepairAttempts !== undefined
        ? { threeRepairAttempts: this.threeRepairAttempts }
        : {}),
      ...(this.threeFallbackUsed !== undefined ? { threeFallbackUsed: this.threeFallbackUsed } : {}),
      ...(this.threeFallbackReason ? { threeFallbackReason: this.threeFallbackReason } : {}),
      ...(this.directorNotes ? { directorNotes: this.directorNotes } : {}),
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
  stage?: string;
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
  suppressSwitchToast?: boolean;
  backupEnabled?: boolean;
  fallbackOrder?: string[];
  deadline?: GlobalDeadline;
  report?: ReportAccumulator;
  onChunk?: (textSoFar: string) => void;
  onStatus?: (event: LlmStatusEvent) => void;
  provider?: LlmProvider;
  transport?: GeminiStreamTransport;
  idleTimeoutMs?: number;
  firstTokenTimeoutMs?: number;
  callTimeoutMs?: number;
  candidateCount?: number;
}): Promise<{ res: LlmResult; startAbsMs: number }> {
  if (params.signal?.aborted) {
    throw new DOMException('Aborted', 'AbortError');
  }

  const provider = resolveProvider(params.provider, params.transport);
  const requestedModel = await provider.resolveModel(params.model);
  params.report?.setRequestedModel(requestedModel);

  if (params.deadline?.isExpired()) {
    const err = new DeadlineExceededError(
      `Global deadline (${Math.round(params.deadline.effectiveBudgetMs() / 1000)}s) reached before ${params.label}.`,
      {
        stage: params.stage,
        callLabel: params.label,
        elapsedMs: params.deadline.elapsedMs(),
        waitedMs: params.report?.waitedMs,
        model: requestedModel,
        modelChain: params.report?.modelChain,
      }
    );
    params.report?.recordError(err);
    throw err;
  }

  const startAbsMs = Date.now();
  const candidates = Math.max(1, Math.round(params.candidateCount ?? 1));
  const resolvedFirstTokenMs = params.firstTokenTimeoutMs ?? 45_000;
  const baseCallMs = params.callTimeoutMs ?? 75_000;
  const desiredCallBudgetMs =
    candidates > 1
      ? computeStageDeadlineBudgetMs({
          candidateCount: candidates,
          firstTokenTimeoutMs: resolvedFirstTokenMs,
          generationMs: baseCallMs,
          maxRetryWaitMs: 26_000,
          safetyCapMs: 360_000,
        })
      : baseCallMs;
  const remainingBudget = params.deadline ? params.deadline.remainingMs() : desiredCallBudgetMs;
  const effectiveTimeoutMs = Math.max(1200, Math.min(desiredCallBudgetMs, remainingBudget));

  const stagePrefix = params.stage?.trim();
  const wrappedOnStatus = params.onStatus
    ? (ev: LlmStatusEvent) => {
        const sanitized = String(ev.message || '')
          .replace(/\(\s*HTTP\s*\d{3}\s*\)/gi, '')
          .replace(/\bHTTP\s*\d{3}\b/gi, '')
          .replace(/\b(?:429|503|502|500|504|404)\b/g, '')
          .replace(/\b(?:RESOURCE_EXHAUSTED|UNAVAILABLE|DEADLINE_EXCEEDED)\b/g, '')
          .replace(/\(\s*\)/g, '')
          .replace(/\s+/g, ' ')
          .trim();
        const message =
          stagePrefix && !sanitized.toLowerCase().startsWith(stagePrefix.toLowerCase())
            ? sanitized
              ? `${stagePrefix}: ${sanitized}`
              : `${stagePrefix}...`
            : sanitized;
        params.onStatus!({
          ...ev,
          message,
        });
      }
    : undefined;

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
    suppressSwitchToast: params.suppressSwitchToast,
    ...(params.backupEnabled !== undefined ? { backupEnabled: params.backupEnabled } : {}),
    ...(params.fallbackOrder !== undefined ? { fallbackOrder: params.fallbackOrder } : {}),
    signal: params.signal,
    onChunk: params.onChunk,
    onStatus: wrappedOnStatus,
    idleTimeoutMs: params.idleTimeoutMs ?? 25_000,
    firstTokenTimeoutMs: resolvedFirstTokenMs,
    timeoutMs: effectiveTimeoutMs,
    maxAttempts: 4,
  };

  try {
    const res = await provider.stream(req);
    if (res.waitedMs && params.deadline) {
      params.deadline.grantRetryWait(res.waitedMs);
      if (params.report) {
        params.report.retryWaitExtensionMs = params.deadline.retryWaitExtensionMs;
        params.report.deadlineMs = params.deadline.effectiveBudgetMs();
      }
    }
    return { res, startAbsMs };
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      throw err;
    }
    const classified = classifyLlmError(err, requestedModel);
    classified.stage = params.stage ?? classified.stage;
    classified.callLabel = params.label;
    classified.elapsedMs = classified.elapsedMs ?? Math.max(1, Date.now() - startAbsMs);
    classified.maxOutputTokens = classified.maxOutputTokens ?? params.maxOutputTokens;
    if (classified.waitedMs && params.deadline) {
      params.deadline.grantRetryWait(classified.waitedMs);
      if (params.report) {
        params.report.retryWaitExtensionMs = params.deadline.retryWaitExtensionMs;
        params.report.deadlineMs = params.deadline.effectiveBudgetMs();
      }
    }
    params.report?.recordCallFailure(
      params.label,
      requestedModel,
      startAbsMs,
      classified,
      params.stage,
      params.maxOutputTokens
    );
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
