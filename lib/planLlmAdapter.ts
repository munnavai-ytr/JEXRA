import { getLastWorkingModel, recordLastWorkingModel } from '@/lib/ai/lastWorking';
import { computeTruncationRetryMaxTokens } from '@/lib/ai/modelTraits';
import { withRetry, type RetryWaitInfo, type SleepFn } from '@/lib/ai/retry';
import {
  describeLlmError,
  formatLlmErrorDetails,
  LlmError,
  LlmErrorKind,
} from '@/lib/ai/types';
import type { ChatClient, ChatResult, LlmActivityEvent } from '@/lib/ai/types';
import { getActiveClient } from '@/lib/ai/useAiStore';
import { parsePlanJson, PlanError, type PlanLlm } from '@/lib/engine/plan';

export type PlanErrorAction = 'settings_keys' | 'model_picker' | 'retry';

export class NoKeyError extends Error {
  constructor(message = 'Add your AI key to continue.') {
    super(message);
    this.name = 'NoKeyError';
  }
}

export interface PlanUiError {
  message: string;
  action: PlanErrorAction;
  kind: LlmErrorKind | 'no_key';
  details?: string;
  lastWorkingModel?: string;
}

export interface MapUiErrorContext {
  keyId?: string | null;
  currentModel?: string | null;
}

const LONG_WAIT_NOTICE_MS = 8000;

function formatRetryKindNotice(kind: LlmErrorKind): string {
  switch (kind) {
    case 'overloaded':
      return 'The AI service reported it is overloaded — trying again';
    case 'rate':
      return 'The AI service hit a rate limit — trying again';
    case 'timeout':
      return 'The AI request timed out — trying again';
    case 'server':
      return 'The AI service returned a server error — trying again';
    case 'network':
      return 'Network error while reaching the AI service — trying again';
    case 'empty':
      return 'The AI returned an empty response — trying again';
    default:
      return `The AI request hit an error (${kind}) — trying again`;
  }
}

export function mapLlmErrorToUiError(err: unknown, ctx?: MapUiErrorContext): PlanUiError {
  const savedWorking = ctx?.keyId ? getLastWorkingModel(ctx.keyId) : null;
  const lastWorkingModel =
    savedWorking && (!ctx?.currentModel || savedWorking !== ctx.currentModel)
      ? savedWorking
      : undefined;

  if (err instanceof NoKeyError) {
    return { kind: 'no_key', message: err.message, action: 'settings_keys' };
  }

  if (err instanceof PlanError) {
    if (err.kind === 'truncated') {
      return {
        kind: 'truncated',
        message:
          'Your key is fine — the model ran out of output space before finishing its JSON reply. Try again or switch to a lighter model.',
        action: 'model_picker',
        details: ctx?.currentModel ? `kind: truncated · model: ${ctx.currentModel}` : 'kind: truncated',
        ...(lastWorkingModel ? { lastWorkingModel } : {}),
      };
    }
    return {
      kind: 'parse',
      message: err.message,
      action: 'retry',
      details: ctx?.currentModel ? `kind: ${err.kind} · model: ${ctx.currentModel}` : `kind: ${err.kind}`,
      ...(lastWorkingModel ? { lastWorkingModel } : {}),
    };
  }

  if (err instanceof LlmError) {
    const details = formatLlmErrorDetails(err);
    let action: PlanErrorAction = 'retry';
    if (err.kind === 'auth' || err.kind === 'credits') {
      action = 'settings_keys';
    } else if (
      err.kind === 'model' ||
      err.kind === 'quota_day' ||
      err.kind === 'context' ||
      err.kind === 'truncated'
    ) {
      action = 'model_picker';
    }

    const showLastWorking =
      lastWorkingModel &&
      (err.kind === 'model' ||
        err.kind === 'quota_day' ||
        err.kind === 'overloaded' ||
        err.kind === 'rate' ||
        err.kind === 'truncated' ||
        err.kind === 'empty' ||
        err.kind === 'timeout' ||
        err.kind === 'context');

    return {
      kind: err.kind,
      message: describeLlmError(err),
      action,
      ...(details ? { details } : {}),
      ...(showLastWorking ? { lastWorkingModel } : {}),
    };
  }

  return {
    kind: 'unknown',
    message: err instanceof Error ? err.message : 'Something went wrong. Please try again.',
    action: 'retry',
  };
}

export interface CreatePlanLlmFromClientOptions {
  client: ChatClient;
  model: string;
  keyId: string;
  purpose?: 'plan' | 'revise' | 'scene';
  onNotice?: (message: string | null) => void;
  onActivity?: (event: LlmActivityEvent) => void;
  wantReasoning?: boolean;
  retries?: number;
  sleep?: SleepFn;
  now?: () => number;
  random?: () => number;
  /** Optional known output token cap for truncation re-request. */
  modelOutputLimit?: number;
}

function isUsableJsonReply(text: string): boolean {
  if (!text || !text.trim()) return false;
  return parsePlanJson(text).ok;
}

export function createPlanLlmFromClient(options: CreatePlanLlmFromClientOptions): PlanLlm {
  const maxRetries = options.retries ?? 2;
  const nowFn = options.now ?? (() => Date.now());
  const sleepFn = options.sleep;

  const emitActivity = (event: LlmActivityEvent) => {
    if (!options.onActivity) return;
    try {
      options.onActivity(event);
    } catch {
      // Activity listeners must never break the AI request.
    }
  };

  const formatWaitNotice = (info: RetryWaitInfo): string | null => {
    if (info.kind === 'rate' && info.waitMs >= 1000) {
      const secs = Math.max(1, Math.ceil(info.waitMs / 1000));
      return `The AI service asked us to wait — continuing in ${secs}s`;
    }
    if (info.totalWaitedMs > LONG_WAIT_NOTICE_MS) {
      return formatRetryKindNotice(info.kind);
    }
    // 1st retry (and short waits <= 8s) stay completely silent.
    return null;
  };

  const runSingleAttempt = async (
    req: Parameters<PlanLlm['complete']>[0],
    maxTokens: number
  ): Promise<ChatResult> => {
    const callStartedAt = nowFn();
    let activeCountdownTimer: ReturnType<typeof setInterval> | null = null;

    const clearCountdown = () => {
      if (activeCountdownTimer !== null) {
        clearInterval(activeCountdownTimer);
        activeCountdownTimer = null;
      }
    };

    try {
      const res = await withRetry(
        async (attempt) => {
          clearCountdown();
          return options.client.chat({
            model: options.model,
            messages: [
              { role: 'system', content: req.system },
              { role: 'user', content: req.user },
            ],
            maxTokens,
            temperature: req.temperature,
            json: req.json,
            stream: true,
            allowTruncated: true,
            purpose: options.purpose,
            attempt,
            signal: req.signal,
            onProgress: req.onProgress
              ? (p) => req.onProgress?.({ chars: p.chars })
              : undefined,
            onActivity: options.onActivity,
            wantReasoning: options.wantReasoning,
          });
        },
        {
          retries: maxRetries,
          signal: req.signal,
          sleep: sleepFn,
          now: nowFn,
          random: options.random,
          onWait: (info) => {
            clearCountdown();
            emitActivity({
              kind: 'retry',
              reason: info.kind,
              waitMs: info.waitMs,
              attempt: info.attempt,
            });
            const elapsed = Math.max(info.totalWaitedMs, nowFn() - callStartedAt);
            const notice = formatWaitNotice({ ...info, totalWaitedMs: elapsed });
            if (notice) {
              options.onNotice?.(notice);
            }
            if (info.kind === 'rate' && info.waitMs >= 1500 && !sleepFn) {
              let remainingMs = info.waitMs;
              activeCountdownTimer = setInterval(() => {
                remainingMs -= 1000;
                if (remainingMs <= 0) {
                  clearCountdown();
                  return;
                }
                const secs = Math.max(1, Math.ceil(remainingMs / 1000));
                options.onNotice?.(`The AI service asked us to wait — continuing in ${secs}s`);
              }, 1000);
            }
          },
        }
      );
      return res;
    } finally {
      clearCountdown();
    }
  };

  return {
    async complete(req) {
      try {
        const first = await runSingleAttempt(req, req.maxTokens);

        if (first.finishReason === 'length' && (!req.json || !isUsableJsonReply(first.text))) {
          const biggerMaxTokens = computeTruncationRetryMaxTokens(
            req.maxTokens,
            options.modelOutputLimit
          );
          if (biggerMaxTokens > req.maxTokens) {
            const second = await runSingleAttempt(req, biggerMaxTokens);
            if (second.finishReason !== 'length' || (req.json && isUsableJsonReply(second.text))) {
              recordLastWorkingModel(options.keyId, options.model);
              options.onNotice?.(null);
              return { text: second.text, truncated: false };
            }
            options.onNotice?.(null);
            return { text: second.text, truncated: true };
          }
          options.onNotice?.(null);
          return { text: first.text, truncated: true };
        }

        recordLastWorkingModel(options.keyId, options.model);
        options.onNotice?.(null);
        return {
          text: first.text,
          truncated: first.finishReason === 'length' && !isUsableJsonReply(first.text),
        };
      } catch (err) {
        options.onNotice?.(null);
        throw err;
      }
    },
  };
}

export async function createPlanLlmAdapter(options?: {
  onNotice?: (message: string | null) => void;
  onActivity?: (event: LlmActivityEvent) => void;
  wantReasoning?: boolean;
  retries?: number;
  purpose?: 'plan' | 'revise' | 'scene';
}): Promise<{ llm: PlanLlm; model: string; keyId: string }> {
  const active = await getActiveClient();
  if (!active) {
    throw new NoKeyError();
  }
  if (!active.model) {
    throw new LlmError('model', { message: 'Choose a model for your active key first.' });
  }

  const llm = createPlanLlmFromClient({
    client: active.client,
    model: active.model,
    keyId: active.keyId,
    purpose: options?.purpose,
    onNotice: options?.onNotice,
    onActivity: options?.onActivity,
    wantReasoning: options?.wantReasoning,
    retries: options?.retries,
  });

  return { llm, model: active.model, keyId: active.keyId };
}
