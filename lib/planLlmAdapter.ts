import { withRetry } from '@/lib/ai/retry';
import {
  describeLlmError,
  isRetryableLlmError,
  LlmError,
  LlmErrorKind,
} from '@/lib/ai/types';
import { getActiveClient } from '@/lib/ai/useAiStore';
import type { PlanLlm } from '@/lib/engine/plan';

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
}

export function mapLlmErrorToUiError(err: unknown): PlanUiError {
  if (err instanceof NoKeyError) {
    return { kind: 'no_key', message: err.message, action: 'settings_keys' };
  }
  if (err instanceof LlmError) {
    if (err.kind === 'auth' || err.kind === 'credits') {
      return { kind: err.kind, message: describeLlmError(err), action: 'settings_keys' };
    }
    if (err.kind === 'model') {
      return { kind: err.kind, message: describeLlmError(err), action: 'model_picker' };
    }
    return { kind: err.kind, message: describeLlmError(err), action: 'retry' };
  }
  return {
    kind: 'unknown',
    message: err instanceof Error ? err.message : 'Something went wrong. Please try again.',
    action: 'retry',
  };
}

export async function createPlanLlmAdapter(options?: {
  onNotice?: (message: string | null) => void;
  retries?: number;
}): Promise<{ llm: PlanLlm; model: string; keyId: string }> {
  const active = await getActiveClient();
  if (!active) {
    throw new NoKeyError();
  }
  if (!active.model) {
    throw new LlmError('model', { message: 'Choose a model for your active key first.' });
  }

  const maxRetries = options?.retries ?? 2;

  const llm: PlanLlm = {
    async complete(req) {
      let attempt = 0;
      const res = await withRetry(
        async () => {
          if (attempt > 0) {
            options?.onNotice?.(`Provider busy — retrying (${attempt}/${maxRetries})…`);
          }
          try {
            return await active.client.chat({
              model: active.model,
              messages: [
                { role: 'system', content: req.system },
                { role: 'user', content: req.user },
              ],
              maxTokens: req.maxTokens,
              temperature: req.temperature,
              json: req.json,
              stream: true,
              allowTruncated: true,
              signal: req.signal,
              onProgress: req.onProgress ? (p) => req.onProgress?.({ chars: p.chars }) : undefined,
            });
          } catch (err) {
            if (isRetryableLlmError(err)) {
              attempt += 1;
            }
            throw err;
          }
        },
        { retries: maxRetries, signal: req.signal }
      );
      options?.onNotice?.(null);
      return { text: res.text, truncated: res.finishReason === 'length' };
    },
  };

  return { llm, model: active.model, keyId: active.keyId };
}
