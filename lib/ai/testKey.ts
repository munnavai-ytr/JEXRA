import { createChatClient } from './client';
import { recordLastWorkingModel } from './lastWorking';
import type { ProviderDef } from './providers';
import { describeLlmError, LlmError, ModelInfo } from './types';

export interface KeyTestResult {
  ok: boolean;
  models: ModelInfo[];
  usedChatFallback: boolean;
  error?: LlmError;
  errorMessage?: string;
  canSaveAnyway: boolean;
}

const SAVE_ANYWAY_KINDS = new Set(['network', 'server', 'overloaded', 'rate']);

const FALLBACK_TEST_MODELS: Record<string, string> = {
  gemini: 'gemini-2.0-flash',
  openai: 'gpt-4o-mini',
  openrouter: 'openai/gpt-4o-mini',
  groq: 'llama-3.1-8b-instant',
  deepseek: 'deepseek-chat',
  mistral: 'mistral-small-latest',
  xai: 'grok-2-latest',
};

const NO_FALLBACK_KINDS = new Set(['auth', 'credits', 'quota_day', 'abort']);

export async function testProviderConnection(options: {
  provider: ProviderDef | { id?: string; baseUrl: string };
  apiKey: string;
  keyId?: string;
  keyLabel?: string;
  fallbackModel?: string;
  signal?: AbortSignal;
  fetchImpl?: typeof fetch;
}): Promise<KeyTestResult> {
  const client = createChatClient({
    provider: options.provider,
    apiKey: options.apiKey,
    keyLabel: options.keyLabel,
    fetchImpl: options.fetchImpl,
  });

  try {
    const models = await client.listModels(options.signal);
    return {
      ok: true,
      models,
      usedChatFallback: false,
      canSaveAnyway: false,
    };
  } catch (listErr) {
    const err = listErr instanceof LlmError ? listErr : new LlmError('unknown');

    // Never bypass auth/credits/quota_day/abort/offline errors with a chat fallback.
    if (NO_FALLBACK_KINDS.has(err.kind) || (err.kind === 'network' && err.offline)) {
      return {
        ok: false,
        models: [],
        usedChatFallback: false,
        error: err,
        errorMessage: describeLlmError(err, options.apiKey),
        canSaveAnyway: false,
      };
    }

    const providerId = 'id' in options.provider ? options.provider.id : undefined;
    const chatModel =
      options.fallbackModel?.trim() ||
      (providerId ? FALLBACK_TEST_MODELS[providerId] : undefined);

    if (chatModel && (err.kind === 'model' || err.kind === 'parse' || err.kind === 'unknown')) {
      try {
        await client.chat({
          model: chatModel,
          messages: [{ role: 'user', content: 'Say ok' }],
          maxTokens: 16,
          stream: false,
          allowTruncated: true,
          purpose: 'test',
          timeoutMs: 20_000,
          signal: options.signal,
        });
        if (options.keyId) {
          recordLastWorkingModel(options.keyId, chatModel);
        }
        return {
          ok: true,
          models: [{ id: chatModel }],
          usedChatFallback: true,
          canSaveAnyway: false,
        };
      } catch (chatErr) {
        const finalErr = chatErr instanceof LlmError ? chatErr : err;
        return {
          ok: false,
          models: [],
          usedChatFallback: true,
          error: finalErr,
          errorMessage: describeLlmError(finalErr, options.apiKey),
          canSaveAnyway:
            SAVE_ANYWAY_KINDS.has(finalErr.kind) && !(finalErr.kind === 'network' && finalErr.offline),
        };
      }
    }

    return {
      ok: false,
      models: [],
      usedChatFallback: false,
      error: err,
      errorMessage: describeLlmError(err, options.apiKey),
      canSaveAnyway:
        SAVE_ANYWAY_KINDS.has(err.kind) && !(err.kind === 'network' && err.offline),
    };
  }
}
