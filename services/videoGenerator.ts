import {
  LlmAuthError,
  LlmBadResponseError,
  LlmError,
  LlmNetworkError,
  LlmOverloadedError,
  LlmRateLimitError,
  LlmTimeoutError,
  type LlmResponseFailureKind,
  type LlmTimeoutPhase,
} from '@/lib/llm/provider';
import { SceneDocument, SceneItem } from '@/lib/sceneSchema';
import type { GeneratedVideoCode } from '@/lib/codeVideo/types';
import { extractJsonErrorPosition } from '@/lib/engine/planTokenBudget';
import {
  isLiteModelId,
  isOverloadStatusOrMessage,
  normalizeModelId,
} from '@/services/gemini';
import { EngineGenerationReport, GeminiModel, ModelChainAttemptInfo } from '@/lib/types';
import {
  editGeneratedVideoCode,
  generateBasicFallbackProject as generateBasicFallbackStudioProject,
  GenerateVideoInput,
  GenerationProgress,
  GenerationStage,
  regenerateSingleStudioScene,
  runCodeToVideoStudioEngine,
  SkillGenerationSelection,
  SkillPolishMeta,
  VideoPlan,
} from './engine';
import { DeadlineExceededError } from './engine/reliableGemini';

export type {
  GenerationStage,
  GenerationProgress,
  VideoPlan,
  GenerateVideoInput,
  SkillGenerationSelection,
  SkillPolishMeta,
};

export interface GeneratorErrorActionInfo {
  errorClass: string;
  message: string;
  isAuthError: boolean;
  isRateLimit: boolean;
  isOverloaded: boolean;
  isTimeout: boolean;
  retryAfterSec?: number;
  attempts?: number;
  modelsCount?: number;
  suggestedLiteModel?: string;
  stage?: string;
  callLabel?: string;
  timeoutPhase?: LlmTimeoutPhase;
  elapsedMs?: number;
  waitedMs?: number;
  model?: string;
  modelChain?: string[];
  sawOverload?: boolean;
  noBackupModelsSelected?: boolean;
  isRetryable?: boolean;
  actionRequired?: 'fix_key' | 'change_model' | 'none';
  technicalDetails?: string[];
}

export function pickSuggestedLiteModel(
  models: GeminiModel[] = [],
  currentModel?: string
): string | undefined {
  const current = currentModel ? normalizeModelId(currentModel) : '';
  if (models.length === 0) {
    return undefined;
  }
  const liteMatch = models.find((m) => isLiteModelId(m.id) && m.id !== current);
  if (liteMatch) return liteMatch.id;

  if (!isLiteModelId(current)) {
    const lighterFlashMatch = models.find(
      (m) => /flash/i.test(m.id) && !/pro|ultra/i.test(m.id) && m.id !== current
    );
    if (lighterFlashMatch) return lighterFlashMatch.id;
  }

  return undefined;
}

function describeTimeoutPhase(phase?: LlmTimeoutPhase): string | undefined {
  if (phase === 'ttft') {
    return 'Timed out waiting for first token (TTFT silence)';
  }
  if (phase === 'stream_idle') {
    return 'Stream stalled after first token (idle silence)';
  }
  if (phase === 'per_call_cap') {
    return 'Per-call time cap reached';
  }
  if (phase === 'global_deadline') {
    return 'Overall stage time budget reached';
  }
  return undefined;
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

function buildTechnicalDetails(params: {
  stage?: string;
  callLabel?: string;
  model?: string;
  modelChain?: string[];
  modelTimings?: ModelChainAttemptInfo[];
  switchReasons?: string[];
  attempts?: number;
  waitedMs?: number;
  elapsedMs?: number;
  timeoutPhase?: LlmTimeoutPhase;
  sawOverload?: boolean;
  noBackupModelsSelected?: boolean;
  status?: number;
  finishReason?: string;
  outputTokens?: number;
  maxOutputTokens?: number;
  jsonErrorPosition?: number;
  rawMessage?: string;
}): string[] {
  const lines: string[] = [];
  if (params.stage || params.callLabel) {
    lines.push(
      `Stage: ${params.stage || 'generation'}${params.callLabel ? ` (${params.callLabel})` : ''}`
    );
  }
  if (params.modelTimings && params.modelTimings.length > 0) {
    lines.push(
      `Model chain: ${params.modelTimings
        .map((t) => {
          const reason = t.endReason || t.switchReason || t.status;
          const actualSec = ((t.actualWindowMs ?? t.elapsedMs) / 1000).toFixed(1);
          const cfgPart = t.configuredWindowMs
            ? ` / ${Math.round(t.configuredWindowMs / 1000)}s window`
            : '';
          const attemptsPart = t.attemptCount && t.attemptCount > 1 ? `, ${t.attemptCount} tries` : '';
          const thinkPart = t.thinkingAdjusted ? ', thinking adjusted' : '';
          return `${t.model} (${reason}, ${actualSec}s${cfgPart}${attemptsPart}${thinkPart})`;
        })
        .join(' -> ')}`
    );
  } else if (params.modelChain && params.modelChain.length > 0) {
    lines.push(`Model(s): ${params.modelChain.join(' -> ')}`);
  } else if (params.model) {
    lines.push(`Model: ${params.model}`);
  }
  if (params.switchReasons && params.switchReasons.length > 0 && (!params.modelTimings || params.modelTimings.length === 0)) {
    lines.push(`Switches: ${params.switchReasons.join('; ')}`);
  }
  if (params.noBackupModelsSelected) {
    lines.push('Backup switching: Not triggered (no backup models selected in Settings)');
  }
  if (params.attempts !== undefined && params.attempts > 0) {
    lines.push(`Attempts: ${params.attempts}`);
  }
  if (params.waitedMs !== undefined && params.waitedMs > 0) {
    lines.push(`Retry wait: ${(params.waitedMs / 1000).toFixed(1)}s`);
  }
  if (params.elapsedMs !== undefined && params.elapsedMs > 0) {
    lines.push(`Elapsed: ${(params.elapsedMs / 1000).toFixed(1)}s`);
  }
  const phaseDesc = describeTimeoutPhase(params.timeoutPhase);
  if (phaseDesc) {
    lines.push(`Cause: ${phaseDesc}`);
  } else if (params.sawOverload) {
    lines.push('Cause: Google API overload (HTTP 503 / high demand)');
  }
  if (params.sawOverload && phaseDesc) {
    lines.push('Overload observed: HTTP 503 / high demand during retries');
  }
  if (params.status) {
    lines.push(`HTTP status: ${params.status}`);
  }
  if (params.finishReason) {
    lines.push(`Finish reason: ${params.finishReason}`);
  }
  if (params.outputTokens !== undefined || params.maxOutputTokens !== undefined) {
    lines.push(
      `Output tokens: ${params.outputTokens ?? '?'} / cap ${params.maxOutputTokens ?? '?'}`
    );
  }
  if (params.jsonErrorPosition !== undefined) {
    lines.push(`JSON error position: ${params.jsonErrorPosition}`);
  }
  if (params.rawMessage) {
    lines.push(`Detail: ${params.rawMessage}`);
  }
  return lines;
}

function withRetryClassification(info: GeneratorErrorActionInfo): GeneratorErrorActionInfo {
  const isRetryable = info.isAuthError ? false : true;
  const actionRequired: 'fix_key' | 'change_model' | 'none' = info.isAuthError
    ? 'fix_key'
    : info.isRateLimit || info.isOverloaded
      ? 'change_model'
      : 'none';
  return {
    ...info,
    isRetryable: info.isRetryable ?? isRetryable,
    actionRequired: info.actionRequired ?? actionRequired,
  };
}

export function describeGeneratorError(
  err: unknown,
  opts?: {
    currentModel?: string;
    availableModels?: GeminiModel[];
    lastReport?: EngineGenerationReport | null;
  }
): GeneratorErrorActionInfo {
  return withRetryClassification(describeGeneratorErrorRaw(err, opts));
}

function describeGeneratorErrorRaw(
  err: unknown,
  opts?: {
    currentModel?: string;
    availableModels?: GeminiModel[];
    lastReport?: EngineGenerationReport | null;
  }
): GeneratorErrorActionInfo {
  const report = opts?.lastReport;
  const currentModel =
    (err instanceof LlmError && err.model) ||
    (err instanceof DeadlineExceededError && err.model) ||
    opts?.currentModel ||
    report?.modelUsed ||
    'selected model';
  const suggestedLiteModel = pickSuggestedLiteModel(
    opts?.availableModels,
    currentModel
  );

  const stage =
    (err instanceof LlmError ? err.stage : err instanceof DeadlineExceededError ? err.stage : undefined) ??
    report?.timeoutStage;
  const callLabel =
    (err instanceof LlmError
      ? err.callLabel
      : err instanceof DeadlineExceededError
        ? err.callLabel
        : undefined) ?? report?.timeoutCallLabel;
  const modelChain =
    (err instanceof LlmError
      ? err.modelChain
      : err instanceof DeadlineExceededError
        ? err.modelChain
        : undefined) ?? report?.modelChain;
  const attempts =
    err instanceof LlmError
      ? err.attempts
      : err instanceof DeadlineExceededError
        ? err.attempts
        : undefined;
  const waitedMs =
    (err instanceof LlmError
      ? err.waitedMs
      : err instanceof DeadlineExceededError
        ? err.waitedMs
        : undefined) ?? report?.waitedMs;
  const elapsedMs =
    (err instanceof LlmError
      ? err.elapsedMs
      : err instanceof DeadlineExceededError
        ? err.elapsedMs
        : undefined) ?? report?.totalDurationMs;
  const timeoutPhase =
    (err instanceof LlmError
      ? err.timeoutPhase
      : err instanceof DeadlineExceededError
        ? err.timeoutPhase
        : undefined) ?? report?.timeoutPhase;
  const sawOverload =
    (err instanceof LlmError && Boolean(err.sawOverload)) || Boolean(report?.sawOverload);
  const noBackupModelsSelected =
    err instanceof LlmError && Boolean(err.noBackupModelsSelected);
  const modelTimings = err instanceof LlmError ? err.modelTimings : undefined;
  const switchReasons =
    (err instanceof LlmError ? err.switchReasons : undefined) ?? report?.switchReasons;
  const rawMessage = err instanceof Error ? err.message : String(err);
  const finishReason =
    (err instanceof LlmError ? err.finishReason : undefined) ??
    (report?.finishReason && report.finishReason !== 'STOP' ? report.finishReason : undefined);
  const outputTokens =
    (err instanceof LlmError ? err.usage?.output : undefined) ?? report?.lastOutputTokens;
  const maxOutputTokens =
    (err instanceof LlmError ? err.maxOutputTokens : undefined) ??
    report?.lastMaxOutputTokens ??
    report?.planMaxOutputTokens;
  const jsonErrorPosition =
    (err instanceof LlmError ? err.jsonErrorPosition : undefined) ??
    report?.jsonErrorPosition ??
    extractJsonErrorPosition(rawMessage);
  const failureKind: LlmResponseFailureKind | undefined =
    (err instanceof LlmError ? err.responseFailureKind : undefined) ?? report?.responseFailureKind;
  const noBackupMsg = noBackupModelsSelected
    ? ' No backup models are selected in Settings — open Settings -> Models to select backup models or switch your primary model.'
    : '';
  const allTriedSummary =
    modelTimings && modelTimings.length > 0
      ? modelTimings.length > 1
        ? ` Models tried: ${modelTimings
            .map((t) => `${t.model}: ${t.endReason || t.switchReason || t.status}`)
            .join('; ')}.`
        : ''
      : '';

  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return {
      errorClass: 'LlmNetworkError',
      message: 'You appear to be offline. Reconnect to the internet and tap Try again.',
      isAuthError: false,
      isRateLimit: false,
      isOverloaded: false,
      isTimeout: false,
      stage,
      callLabel,
      model: currentModel,
      technicalDetails: buildTechnicalDetails({
        stage,
        callLabel,
        model: currentModel,
        elapsedMs,
        rawMessage: 'Browser reports navigator.onLine = false',
      }),
    };
  }

  if (err instanceof LlmAuthError) {
    return {
      errorClass: err.errorClass,
      message:
        'Your API key was rejected or lacks permission. Open Settings or run Test key to verify your key.',
      isAuthError: true,
      isRateLimit: false,
      isOverloaded: false,
      isTimeout: false,
      stage,
      callLabel,
      model: currentModel,
      modelChain,
      attempts,
      elapsedMs,
      technicalDetails: buildTechnicalDetails({
        stage,
        callLabel,
        model: currentModel,
        modelChain,
        attempts,
        elapsedMs,
        status: err.status,
        rawMessage,
      }),
    };
  }

  if (err instanceof LlmOverloadedError) {
    const resolvedAttempts = Math.max(1, attempts ?? 1);
    const modelsCount = Math.max(1, modelChain?.length ?? 1);
    return {
      errorClass: err.errorClass,
      message: `Google's AI is busy right now. This is not your internet. We tried ${resolvedAttempts} time${resolvedAttempts === 1 ? '' : 's'} on ${modelsCount} model${modelsCount === 1 ? '' : 's'}.${allTriedSummary}${noBackupMsg}`,
      isAuthError: false,
      isRateLimit: false,
      isOverloaded: true,
      isTimeout: false,
      attempts: resolvedAttempts,
      modelsCount,
      suggestedLiteModel,
      stage,
      callLabel,
      elapsedMs,
      waitedMs,
      model: currentModel,
      modelChain,
      sawOverload: true,
      noBackupModelsSelected,
      technicalDetails: buildTechnicalDetails({
        stage,
        callLabel,
        model: currentModel,
        modelChain,
        modelTimings,
        switchReasons,
        attempts: resolvedAttempts,
        waitedMs,
        elapsedMs,
        sawOverload: true,
        noBackupModelsSelected,
        status: err.status,
        rawMessage,
      }),
    };
  }

  if (err instanceof LlmRateLimitError) {
    const waitSec = err.retryAfterSec ?? 20;
    const msg = err.isDailyQuota
      ? `Free daily limit reached for ${currentModel}. Switch to a lighter model or use Basic layout (no AI).${allTriedSummary}${noBackupMsg}`
      : `Free limit reached for ${currentModel}. Wait ${waitSec} seconds or use a lighter model.${allTriedSummary}${noBackupMsg}`;
    return {
      errorClass: err.errorClass,
      message: msg,
      isAuthError: false,
      isRateLimit: true,
      isOverloaded: false,
      isTimeout: false,
      retryAfterSec: waitSec,
      suggestedLiteModel,
      stage,
      callLabel,
      attempts,
      waitedMs,
      elapsedMs,
      model: currentModel,
      modelChain,
      noBackupModelsSelected,
      technicalDetails: buildTechnicalDetails({
        stage,
        callLabel,
        model: currentModel,
        modelChain,
        modelTimings,
        switchReasons,
        attempts,
        waitedMs,
        elapsedMs,
        noBackupModelsSelected,
        status: err.status,
        rawMessage,
      }),
    };
  }

  if (err instanceof DeadlineExceededError) {
    return {
      errorClass: 'DeadlineExceededError',
      message:
        'The AI model took too long to finish all generation stages. Tap Try again, choose a lighter model, or use Basic layout (no AI).',
      isAuthError: false,
      isRateLimit: false,
      isOverloaded: false,
      isTimeout: true,
      attempts,
      modelsCount: modelChain?.length,
      suggestedLiteModel,
      stage,
      callLabel,
      timeoutPhase: 'global_deadline',
      elapsedMs,
      waitedMs,
      model: currentModel,
      modelChain,
      sawOverload,
      technicalDetails: buildTechnicalDetails({
        stage,
        callLabel,
        model: currentModel,
        modelChain,
        modelTimings,
        switchReasons,
        attempts,
        waitedMs,
        elapsedMs,
        timeoutPhase: 'global_deadline',
        sawOverload,
        rawMessage,
      }),
    };
  }

  if (err instanceof LlmTimeoutError) {
    const baseMsg = sawOverload
      ? "Google's AI took too long due to high demand (503). Tap Try again, choose a lighter model, or use Basic layout (no AI)."
      : timeoutPhase === 'stream_idle'
        ? 'The AI stream paused mid-response and stopped responding. Tap Try again, choose a lighter model, or use Basic layout (no AI).'
        : 'The AI model took too long to respond. Tap Try again, choose a lighter model, or use Basic layout (no AI).';
    return {
      errorClass: err.errorClass,
      message: `${baseMsg}${allTriedSummary}${noBackupMsg}`,
      isAuthError: false,
      isRateLimit: false,
      isOverloaded: false,
      isTimeout: true,
      attempts,
      modelsCount: modelChain?.length,
      suggestedLiteModel,
      stage,
      callLabel,
      timeoutPhase,
      elapsedMs,
      waitedMs,
      model: currentModel,
      modelChain,
      sawOverload,
      noBackupModelsSelected,
      technicalDetails: buildTechnicalDetails({
        stage,
        callLabel,
        model: currentModel,
        modelChain,
        modelTimings,
        switchReasons,
        attempts,
        waitedMs,
        elapsedMs,
        timeoutPhase: timeoutPhase ?? 'ttft',
        sawOverload,
        noBackupModelsSelected,
        status: err.status,
        rawMessage,
      }),
    };
  }

  if (err instanceof LlmBadResponseError) {
    const upperFinish = (finishReason || '').toUpperCase();
    const isSafetyBlocked =
      failureKind === 'safety_blocked' || BLOCKED_FINISH_REASONS.has(upperFinish);
    const isTruncated =
      !isSafetyBlocked &&
      (failureKind === 'truncated' ||
        upperFinish === 'MAX_TOKENS' ||
        /max_tokens|cut off|truncated/i.test(rawMessage));
    const isInvalidJson =
      !isSafetyBlocked &&
      !isTruncated &&
      (failureKind === 'invalid_json' ||
        jsonErrorPosition !== undefined ||
        /invalid json|unexpected token|expected .* json|expected ','|unterminated string/i.test(
          rawMessage
        ));
    const isEmpty =
      !isSafetyBlocked &&
      !isTruncated &&
      !isInvalidJson &&
      (failureKind === 'empty' ||
        /empty response|empty stream|did not include any scenes/i.test(rawMessage));

    const badMsg =
      err.status === 400
        ? `Invalid AI request (400): ${rawMessage}`
        : err.status === 404
          ? noBackupModelsSelected
            ? `Selected model "${currentModel}" was not found (404). No backup models are selected in Settings — select backup models in Settings -> Models or switch your primary model.${allTriedSummary}`
            : `Selected model "${currentModel}" was not found (404). Pick another model in Settings or select backup models in Settings -> Models.${allTriedSummary}`
          : isSafetyBlocked
            ? `The AI response was blocked by safety or content filters (${upperFinish || 'SAFETY'}). Adjust your wording and tap Try again.${allTriedSummary}${noBackupMsg}`
            : isTruncated
              ? `The AI's plan was cut off (token limit). Tap Try again, choose a model with a higher output limit, or add a backup model in Settings.${allTriedSummary}${noBackupMsg}`
              : isInvalidJson
                ? `The AI returned a plan with a format error. Tap Try again or switch to another model.${allTriedSummary}${noBackupMsg}`
                : isEmpty
                  ? `The AI returned an empty response. Tap Try again or switch to another model.${allTriedSummary}${noBackupMsg}`
                  : allTriedSummary
                    ? `Every tried model failed to return a usable response.${allTriedSummary}`
                    : `The AI returned an incomplete or unusable response. Tap Try again or simplify your prompt.${noBackupMsg}`;
    return {
      errorClass: err.errorClass,
      message: badMsg,
      isAuthError: false,
      isRateLimit: false,
      isOverloaded: false,
      isTimeout: false,
      suggestedLiteModel,
      stage,
      callLabel,
      attempts,
      waitedMs,
      elapsedMs,
      model: currentModel,
      modelChain,
      noBackupModelsSelected,
      technicalDetails: buildTechnicalDetails({
        stage,
        callLabel,
        model: currentModel,
        modelChain,
        modelTimings,
        switchReasons,
        attempts,
        waitedMs,
        elapsedMs,
        noBackupModelsSelected,
        status: err.status,
        finishReason,
        outputTokens,
        maxOutputTokens,
        jsonErrorPosition,
        rawMessage,
      }),
    };
  }

  if (err instanceof LlmNetworkError) {
    return {
      errorClass: err.errorClass,
      message: `Unable to reach Google's AI service. Check your connection and tap Try again.${allTriedSummary}${noBackupMsg}`,
      isAuthError: false,
      isRateLimit: false,
      isOverloaded: false,
      isTimeout: false,
      stage,
      callLabel,
      attempts,
      waitedMs,
      elapsedMs,
      model: currentModel,
      modelChain,
      noBackupModelsSelected,
      technicalDetails: buildTechnicalDetails({
        stage,
        callLabel,
        model: currentModel,
        modelChain,
        modelTimings,
        switchReasons,
        attempts,
        waitedMs,
        elapsedMs,
        noBackupModelsSelected,
        status: err.status,
        rawMessage,
      }),
    };
  }

  const msg = rawMessage;
  const lower = msg.toLowerCase();

  if (
    lower.includes('api_key_invalid') ||
    lower.includes('api key') ||
    lower.includes('403') ||
    lower.includes('401')
  ) {
    return {
      errorClass: 'LlmAuthError',
      message:
        'Your API key was rejected or lacks permission. Open Settings or run Test key to verify your key.',
      isAuthError: true,
      isRateLimit: false,
      isOverloaded: false,
      isTimeout: false,
      stage,
      callLabel,
      model: currentModel,
      technicalDetails: buildTechnicalDetails({
        stage,
        callLabel,
        model: currentModel,
        modelChain,
        elapsedMs,
        rawMessage: msg,
      }),
    };
  }

  if (lower.includes('429') || lower.includes('quota') || lower.includes('resource_exhausted')) {
    return {
      errorClass: 'LlmRateLimitError',
      message: `Free limit reached for ${currentModel}. Wait 20 seconds or use a lighter model.`,
      isAuthError: false,
      isRateLimit: true,
      isOverloaded: false,
      isTimeout: false,
      retryAfterSec: 20,
      suggestedLiteModel,
      stage,
      callLabel,
      model: currentModel,
      technicalDetails: buildTechnicalDetails({
        stage,
        callLabel,
        model: currentModel,
        modelChain,
        attempts,
        waitedMs,
        elapsedMs,
        rawMessage: msg,
      }),
    };
  }

  if (isOverloadStatusOrMessage(undefined, msg)) {
    return {
      errorClass: 'LlmOverloadedError',
      message: `Google's AI is busy right now. This is not your internet. We tried ${currentModel}.`,
      isAuthError: false,
      isRateLimit: false,
      isOverloaded: true,
      isTimeout: false,
      attempts: 1,
      modelsCount: 1,
      suggestedLiteModel,
      stage,
      callLabel,
      model: currentModel,
      sawOverload: true,
      technicalDetails: buildTechnicalDetails({
        stage,
        callLabel,
        model: currentModel,
        modelChain,
        attempts: attempts ?? 1,
        waitedMs,
        elapsedMs,
        sawOverload: true,
        rawMessage: msg,
      }),
    };
  }

  if (
    lower.includes('stalled') ||
    lower.includes('idle') ||
    lower.includes('budget') ||
    lower.includes('per-call cap') ||
    lower.includes('timeout') ||
    lower.includes('timed out')
  ) {
    return {
      errorClass: 'LlmTimeoutError',
      message:
        'The AI model took too long to respond. Tap Try again, choose a lighter model, or use Basic layout (no AI).',
      isAuthError: false,
      isRateLimit: false,
      isOverloaded: false,
      isTimeout: true,
      suggestedLiteModel,
      stage,
      callLabel,
      timeoutPhase,
      elapsedMs,
      waitedMs,
      model: currentModel,
      modelChain,
      sawOverload,
      technicalDetails: buildTechnicalDetails({
        stage,
        callLabel,
        model: currentModel,
        modelChain,
        attempts,
        waitedMs,
        elapsedMs,
        timeoutPhase,
        sawOverload,
        rawMessage: msg,
      }),
    };
  }

  if (lower.includes('failed to fetch') || lower.includes('networkerror') || lower.includes('network request failed')) {
    return {
      errorClass: 'LlmNetworkError',
      message:
        'Network request failed while reaching the AI service. Check your connection and tap Try again.',
      isAuthError: false,
      isRateLimit: false,
      isOverloaded: false,
      isTimeout: false,
      stage,
      callLabel,
      model: currentModel,
      technicalDetails: buildTechnicalDetails({
        stage,
        callLabel,
        model: currentModel,
        modelChain,
        elapsedMs,
        rawMessage: msg,
      }),
    };
  }

  return {
    errorClass: err instanceof LlmError ? err.errorClass : err instanceof Error ? err.name : 'Error',
    message: msg || 'Video generation failed. Please try again.',
    isAuthError: false,
    isRateLimit: false,
    isOverloaded: false,
    isTimeout: false,
    stage,
    callLabel,
    model: currentModel,
    technicalDetails: buildTechnicalDetails({
      stage,
      callLabel,
      model: currentModel,
      modelChain,
      attempts,
      waitedMs,
      elapsedMs,
      finishReason,
      outputTokens,
      maxOutputTokens,
      jsonErrorPosition,
      rawMessage: msg,
    }),
  };
}

export function formatGeneratorError(err: unknown): string {
  return describeGeneratorError(err).message;
}

export async function generateVideoProject(
  input: GenerateVideoInput
): Promise<{
  videoCode: GeneratedVideoCode;
  sceneDoc?: SceneDocument;
  plan: VideoPlan;
  modelUsed: string;
  polishMeta?: SkillPolishMeta;
  checkpoint?: import('@/lib/codeVideo/checkpoint').GenerationCheckpoint;
}> {
  return runCodeToVideoStudioEngine(input);
}

export async function editCodeVideoProject(params: {
  videoCode: GeneratedVideoCode;
  instruction: string;
  model?: string;
  signal?: AbortSignal;
}): Promise<{ videoCode: GeneratedVideoCode; modelUsed: string }> {
  return editGeneratedVideoCode(params);
}

export async function generateBasicFallbackProject(
  input: GenerateVideoInput
): Promise<{ sceneDoc: SceneDocument; plan: VideoPlan; modelUsed: string }> {
  return generateBasicFallbackStudioProject(input);
}

export async function regenerateSingleScene(params: {
  sceneDoc: SceneDocument;
  sceneIndex: number;
  uploadedImageId?: string;
  model?: string;
  signal?: AbortSignal;
}): Promise<{ scene: SceneItem; modelUsed: string }> {
  return regenerateSingleStudioScene(params);
}
