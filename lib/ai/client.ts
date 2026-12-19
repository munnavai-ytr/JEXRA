import { LlmError, type LlmErrorKind } from '../shortkit/llm/openrouter.ts';
import { anthropicChat, fetchAnthropicModels } from './adapters/anthropic.ts';
import { fetchOpenAiModels, openAiCompatChat } from './adapters/openaiCompat.ts';
import { getCachedModelEntry, normalizeModels, saveCachedModels } from './models.ts';
import { getProvider } from './providers.ts';
import type { ChatClient, ChatOpts, ModelInfo, SavedKey, TestResult } from './types.ts';
import { recordUsage } from './usage/ledger.ts';
import { estimateCostUsd, lookupCachedModelPrice } from './usage/pricing.ts';
import { trackLlm } from './usage/share.ts';
import type { UsageEvent } from './usage/types.ts';

export interface ClientUsageHooks {
  record?: (ev: UsageEvent) => void;
  trackLlm?: (ev: {
    providerId: string;
    model: string;
    ok: boolean;
    kind?: LlmErrorKind;
    status?: number;
    ms: number;
    tokensIn?: number;
    tokensOut?: number;
    attempt?: number;
  }) => void;
  lookupPrice?: (
    keyId: string,
    modelId: string
  ) => { priceIn?: number; priceOut?: number; free?: boolean } | undefined;
  now?: () => number;
}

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

function classifyError(err: unknown): { kind: LlmErrorKind; status?: number } {
  if (err instanceof LlmError) {
    return {
      kind: err.kind,
      ...(err.status !== undefined ? { status: err.status } : {}),
    };
  }
  return { kind: 'network' };
}

export function createChatClient(
  savedKey: SavedKey,
  secret: string,
  hooks?: ClientUsageHooks
): ChatClient {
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

  const now = hooks?.now ?? (() => Date.now());
  const recordFn = hooks?.record ?? recordUsage;
  const trackLlmFn = hooks?.trackLlm ?? trackLlm;
  const lookupPriceFn = hooks?.lookupPrice ?? lookupCachedModelPrice;

  const safeRecord = (ev: UsageEvent) => {
    try {
      recordFn(ev);
    } catch {
      // telemetry must never break requests
    }
  };

  const safeTrackLlm = (ev: Parameters<typeof trackLlm>[0]) => {
    try {
      trackLlmFn(ev);
    } catch {
      // telemetry must never break requests
    }
  };

  const runChatRaw = (opts: ChatOpts) =>
    savedKey.protocol === 'anthropic'
      ? anthropicChat(cfg, opts)
      : openAiCompatChat(cfg, opts);

  const chat: ChatClient['chat'] = async (opts) => {
    const t0 = now();
    const modelId = opts.model.trim();
    try {
      const res = await runChatRaw(opts);
      const ms = Math.max(0, Math.round(now() - t0));
      const tokensIn = res.usage?.promptTokens;
      const tokensOut = res.usage?.completionTokens;
      const costUsd =
        tokensIn !== undefined || tokensOut !== undefined
          ? estimateCostUsd(modelId, tokensIn, tokensOut, lookupPriceFn(savedKey.id, modelId))
          : undefined;

      safeRecord({
        ts: now(),
        keyId: savedKey.id,
        providerId: savedKey.providerId,
        model: modelId,
        op: 'chat',
        ok: true,
        ms,
        tokensIn,
        tokensOut,
        attempt: res.attempt,
        finish: res.finishReason,
        costUsd,
      });
      safeTrackLlm({
        providerId: savedKey.providerId,
        model: modelId,
        ok: true,
        ms,
        tokensIn,
        tokensOut,
        attempt: res.attempt,
      });
      return res;
    } catch (err) {
      const ms = Math.max(0, Math.round(now() - t0));
      const { kind, status } = classifyError(err);
      safeRecord({
        ts: now(),
        keyId: savedKey.id,
        providerId: savedKey.providerId,
        model: modelId,
        op: 'chat',
        ok: false,
        kind,
        status,
        ms,
      });
      safeTrackLlm({
        providerId: savedKey.providerId,
        model: modelId,
        ok: false,
        kind,
        status,
        ms,
      });
      throw err;
    }
  };

  const runListModels = async (
    opts: Parameters<ChatClient['listModels']>[0],
    recordMeta: boolean
  ): Promise<ModelInfo[]> => {
    if (!cfg.modelsPath) {
      return normalizeModels(savedKey.providerId, []);
    }

    if (!opts?.force) {
      const cached = getCachedModelEntry(savedKey.id);
      if (cached && !cached.stale) {
        return cached.models;
      }
    }

    const t0 = now();
    try {
      const models: ModelInfo[] =
        savedKey.protocol === 'anthropic'
          ? await fetchAnthropicModels(cfg, opts)
          : await fetchOpenAiModels(cfg, opts);

      if (models.length > 0) {
        saveCachedModels(savedKey.id, models);
      }
      if (recordMeta) {
        safeRecord({
          ts: now(),
          keyId: savedKey.id,
          providerId: savedKey.providerId,
          model: '',
          op: 'models',
          ok: true,
          ms: Math.max(0, Math.round(now() - t0)),
        });
      }
      return models;
    } catch (err) {
      if (recordMeta) {
        const { kind, status } = classifyError(err);
        safeRecord({
          ts: now(),
          keyId: savedKey.id,
          providerId: savedKey.providerId,
          model: '',
          op: 'models',
          ok: false,
          kind,
          status,
          ms: Math.max(0, Math.round(now() - t0)),
        });
      }
      throw err;
    }
  };

  const listModels: ChatClient['listModels'] = (opts) => runListModels(opts, true);

  const test: ChatClient['test'] = async (model, signal, opts) => {
    const t0 = now();
    const probeModel =
      model?.trim() ||
      savedKey.manualModelId?.trim() ||
      savedKey.lastModelId?.trim() ||
      provider.staticModels?.[0] ||
      '';

    const recordTest = (res: TestResult) => {
      const ms = Math.max(0, Math.round(now() - t0));
      if (res.ok) {
        safeRecord({
          ts: now(),
          keyId: savedKey.id,
          providerId: savedKey.providerId,
          model: probeModel,
          op: 'test',
          ok: true,
          ms,
        });
      } else {
        safeRecord({
          ts: now(),
          keyId: savedKey.id,
          providerId: savedKey.providerId,
          model: probeModel,
          op: 'test',
          ok: false,
          kind: res.kind,
          status: res.status,
          ms,
        });
      }
    };

    if (cfg.modelsPath) {
      try {
        const models = await runListModels(
          {
            signal,
            force: true,
            fetchImpl: opts?.fetchImpl,
            probeFetchImpl: opts?.probeFetchImpl,
            isOnline: opts?.isOnline,
          },
          false
        );
        if (models.length > 0) {
          const okRes: TestResult = {
            ok: true,
            modelCount: models.length,
            ms: Math.max(1, now() - t0),
          };
          recordTest(okRes);
          return okRes;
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
            const failRes = toTestFailure(err, providerName);
            recordTest(failRes);
            return failRes;
          }
        } else {
          const failRes = toTestFailure(err, providerName);
          recordTest(failRes);
          return failRes;
        }
        // model/parse error on /models -> fall through to 1-token chat test if we have a model ID
        if (!probeModel) {
          const failRes = toTestFailure(err, providerName);
          recordTest(failRes);
          return failRes;
        }
      }
    }

    if (!probeModel) {
      const failRes: TestResult = {
        ok: false,
        kind: 'model',
        message: `Enter a model ID to test ${providerName}.`,
      };
      recordTest(failRes);
      return failRes;
    }

    try {
      await runChatRaw({
        model: probeModel,
        messages: [{ role: 'user', content: 'Reply with OK' }],
        stream: false,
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
      const okRes: TestResult = {
        ok: true,
        modelCount: fallbackCount,
        ms: Math.max(1, now() - t0),
      };
      recordTest(okRes);
      return okRes;
    } catch (err) {
      const failRes = toTestFailure(err, providerName);
      recordTest(failRes);
      return failRes;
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
