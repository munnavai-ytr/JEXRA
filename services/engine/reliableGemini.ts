import {
  callGemini,
  CallGeminiOptions,
  CallGeminiResult,
  GeminiContentPart,
} from '@/services/gemini';
import { EngineGenerationReport } from '@/lib/types';

export class ReportAccumulator {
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

  recordCall(res: CallGeminiResult) {
    this.calls += 1;
    this.promptTokens += res.usage.prompt;
    this.outputTokens += res.usage.output;
    this.thoughtTokens += res.usage.thoughts;
    this.totalTokens += res.usage.total || res.usage.prompt + res.usage.output + res.usage.thoughts;
    this.finishReason = res.finishReason || this.finishReason;
    this.modelUsed = res.modelUsed || this.modelUsed;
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

export async function callGeminiJsonWithRecovery<T>(params: {
  prompt: string;
  systemInstruction?: string;
  model?: string;
  maxOutputTokens: number;
  temperature?: number;
  responseSchema?: Record<string, unknown>;
  parts?: GeminiContentPart[];
  signal?: AbortSignal;
  suppressToast?: boolean;
  report?: ReportAccumulator;
  validate: (parsed: unknown) => T;
  splitHalf?: () => {
    firstPrompt: string;
    secondPrompt: string;
    merge: (a: T, b: T) => T;
  };
}): Promise<{ data: T; modelUsed: string; finishReason: string }> {
  const runOnce = async (promptText: string, maxTokens: number): Promise<{
    parsed: T;
    res: CallGeminiResult;
  }> => {
    const opts: CallGeminiOptions = {
      model: params.model,
      systemInstruction: params.systemInstruction,
      temperature: params.temperature,
      maxOutputTokens: maxTokens,
      thinking: 'off',
      responseMimeType: 'application/json',
      responseSchema: params.responseSchema,
      parts: params.parts,
      suppressToast: params.suppressToast,
      signal: params.signal,
    };

    let res: CallGeminiResult;
    try {
      res = await callGemini(promptText, opts);
    } catch (err) {
      const msg = err instanceof Error ? err.message.toLowerCase() : String(err).toLowerCase();
      if (opts.responseSchema && (msg.includes('schema') || msg.includes('400'))) {
        res = await callGemini(promptText, { ...opts, responseSchema: undefined });
      } else {
        throw err;
      }
    }
    params.report?.recordCall(res);

    if (res.finishReason === 'MAX_TOKENS') {
      throw new Error(`Response truncated (finishReason=MAX_TOKENS at ${maxTokens} tokens)`);
    }
    if (!res.text.trim()) {
      throw new Error(`Empty response (finishReason=${res.finishReason})`);
    }
    const rawJson = JSON.parse(extractJsonObjectText(res.text)) as unknown;
    const validated = params.validate(rawJson);
    return { parsed: validated, res };
  };

  let firstErr: unknown;
  try {
    const first = await runOnce(params.prompt, params.maxOutputTokens);
    return {
      data: first.parsed,
      modelUsed: first.res.modelUsed,
      finishReason: first.res.finishReason,
    };
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') throw err;
    firstErr = err;
    params.report?.recordError(err);
  }

  // Retry once with doubled maxOutputTokens (cap 16384) and thinking off
  const doubledTokens = Math.min(16384, Math.max(params.maxOutputTokens * 2, 2048));
  try {
    const retry = await runOnce(params.prompt, doubledTokens);
    return {
      data: retry.parsed,
      modelUsed: retry.res.modelUsed,
      finishReason: retry.res.finishReason,
    };
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') throw err;
    firstErr = err;
    params.report?.recordError(err);
  }

  // If still failing and caller supplied splitHalf, split into two halves and merge
  if (params.splitHalf) {
    const { firstPrompt, secondPrompt, merge } = params.splitHalf();
    const halfTokens = Math.min(16384, params.maxOutputTokens);
    const [a, b] = await Promise.all([
      runOnce(firstPrompt, halfTokens),
      runOnce(secondPrompt, halfTokens),
    ]);
    return {
      data: merge(a.parsed, b.parsed),
      modelUsed: b.res.modelUsed || a.res.modelUsed,
      finishReason: b.res.finishReason,
    };
  }

  throw firstErr instanceof Error ? firstErr : new Error(String(firstErr));
}
