import { createChatClient } from './client';
import { recordLastWorkingModel } from './lastWorking';
import { CUSTOM_PROVIDER_ID, ResolvedProvider } from './providers';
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

const NO_MODEL_LIST_MESSAGE = 'This provider has no model list. Enter a model ID.';

export async function testProviderConnection(options: {
  provider: ResolvedProvider;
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

  const providerId = 'id' in options.provider ? options.provider.id : undefined;
  const customModelId =
    'custom' in options.provider ? options.provider.custom?.modelId?.trim() : undefined;
  const chatModel =
    options.fallbackModel?.trim() ||
    customModelId ||
    (providerId ? FALLBACK_TEST_MODELS[providerId] : undefined);

  const runChatFallback = async (originalErr?: LlmError): Promise<KeyTestResult> => {
    if (!chatModel) {
      const err = originalErr ?? new LlmError('model', { provider: providerId });
      return {
        ok: false,
        models: [],
        usedChatFallback: false,
        error: err,
        errorMessage:
          providerId === CUSTOM_PROVIDER_ID ? NO_MODEL_LIST_MESSAGE : describeLlmError(err, options.apiKey),
        canSaveAnyway: false,
      };
    }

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
      const finalErr = chatErr instanceof LlmError ? chatErr : (originalErr ?? new LlmError('unknown'));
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
  };

  try {
    const models = await client.listModels(options.signal);
    if (models.length === 0 && providerId === CUSTOM_PROVIDER_ID) {
      return await runChatFallback(new LlmError('model', { provider: providerId }));
    }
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

    if (err.kind === 'model' || err.kind === 'parse' || err.kind === 'unknown') {
      if (chatModel) {
        return await runChatFallback(err);
      }
      if (providerId === CUSTOM_PROVIDER_ID) {
        return {
          ok: false,
          models: [],
          usedChatFallback: false,
          error: err,
          errorMessage: NO_MODEL_LIST_MESSAGE,
          canSaveAnyway: false,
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
