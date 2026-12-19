import { LlmError } from '../shortkit/llm/openrouter.ts';
import { anthropicChat, fetchAnthropicModels } from './adapters/anthropic.ts';
import { fetchOpenAiModels, openAiCompatChat } from './adapters/openaiCompat.ts';
import { getCachedModelEntry, normalizeModels, saveCachedModels } from './models.ts';
import { getProvider } from './providers.ts';
import type { ChatClient, ChatOpts, ModelInfo, SavedKey, TestResult } from './types.ts';

function toTestFailure(err: unknown, providerName: string): TestResult {
  if (err instanceof LlmError) {
    return {
      ok: false,
      kind: err.kind,
      message: err.message,
      ...(err.status !== undefined ? { status: err.status } : {}),
    };
  }
  const msg = err instanceof Error ? err.message : String(err);
  return {
    ok: false,
    kind: 'network',
    message: `Could not reach ${providerName}: ${msg}`,
  };
}

export function createChatClient(savedKey: SavedKey, secret: string): ChatClient {
  const provider = getProvider(savedKey.providerId);
  const providerName =
    savedKey.providerId === 'custom'
      ? savedKey.label || 'Custom provider'
      : provider.name;
  const modelsPath =
    savedKey.providerId === 'custom' ? '/models' : provider.modelsPath;

  const cfg = {
    providerId: savedKey.providerId,
    providerName,
    baseUrl: savedKey.baseUrl || provider.baseUrl,
    modelsPath,
    secret: secret.trim(),
  };

  const chat = (opts: ChatOpts) =>
    savedKey.protocol === 'anthropic'
      ? anthropicChat(cfg, opts)
      : openAiCompatChat(cfg, opts);

  const listModels: ChatClient['listModels'] = async (opts) => {
    if (!cfg.modelsPath) {
      return normalizeModels(savedKey.providerId, []);
    }

    if (!opts?.force) {
      const cached = getCachedModelEntry(savedKey.id);
      if (cached && !cached.stale) {
        return cached.models;
      }
    }

    const models: ModelInfo[] =
      savedKey.protocol === 'anthropic'
        ? await fetchAnthropicModels(cfg, opts)
        : await fetchOpenAiModels(cfg, opts);

    if (models.length > 0) {
      saveCachedModels(savedKey.id, models);
    }
    return models;
  };

  const test: ChatClient['test'] = async (model, signal, opts) => {
    const t0 = Date.now();
    const probeModel =
      model?.trim() ||
      savedKey.manualModelId?.trim() ||
      savedKey.lastModelId?.trim() ||
      provider.staticModels?.[0] ||
      '';

    if (cfg.modelsPath) {
      try {
        const models = await listModels({
          signal,
          force: true,
          fetchImpl: opts?.fetchImpl,
          probeFetchImpl: opts?.probeFetchImpl,
          isOnline: opts?.isOnline,
        });
        if (models.length > 0) {
          return { ok: true, modelCount: models.length, ms: Math.max(1, Date.now() - t0) };
        }
      } catch (err) {
        if (err instanceof LlmError) {
          if (
            err.kind === 'auth' ||
            err.kind === 'cors' ||
            err.kind === 'network' ||
            err.kind === 'timeout' ||
            err.kind === 'credits' ||
            err.kind === 'rate' ||
            err.kind === 'server' ||
            err.kind === 'abort'
          ) {
            return toTestFailure(err, providerName);
          }
        } else {
          return toTestFailure(err, providerName);
        }
        // model/parse error on /models -> fall through to 1-token chat test if we have a model ID
        if (!probeModel) {
          return toTestFailure(err, providerName);
        }
      }
    }

    if (!probeModel) {
      return {
        ok: false,
        kind: 'model',
        message: `Enter a model ID to test ${providerName}.`,
      };
    }

    try {
      await chat({
        model: probeModel,
        messages: [{ role: 'user', content: 'Reply with OK' }],
        maxTokens: 8,
        temperature: 0,
        skipResponseFormat: true,
        allowTruncated: true,
        timeoutMs: 25_000,
        signal,
        fetchImpl: opts?.fetchImpl,
        probeFetchImpl: opts?.probeFetchImpl,
        isOnline: opts?.isOnline,
      });
      const fallbackCount = provider.staticModels?.length ?? 1;
      return { ok: true, modelCount: fallbackCount, ms: Math.max(1, Date.now() - t0) };
    } catch (err) {
      return toTestFailure(err, providerName);
    }
  };

  return {
    providerId: savedKey.providerId,
    keyId: savedKey.id,
    chat,
    listModels,
    test,
  };
}
