// Orchestrates AI script analysis with streaming progress, parse-repair loop, and friendly errors.
import { LlmError, type LlmErrorKind } from '../../shortkit/llm/openrouter.ts';
import type { ChatClient, ChatProgress } from '../../ai/types.ts';
import type { Lang, ScriptAnalysis, TimingResult, VoiceAnalysis } from '../types.ts';
import { normalizeAnalysis } from './normalize.ts';
import { buildAnalysisMessages } from './prompt.ts';
import { parseLlmAnalysis } from './schema.ts';

export const ANALYSIS_MAX_TOKENS = 8_000;
const MAX_REPAIR_ROUNDS = 2;

export class AnalysisError extends Error {
  readonly kind: LlmErrorKind;
  readonly friendlyMessage: string;
  readonly canRetry: boolean;
  readonly status?: number;

  constructor(
    kind: LlmErrorKind,
    friendlyMessage: string,
    opts?: { canRetry?: boolean; status?: number; cause?: string }
  ) {
    super(opts?.cause ?? friendlyMessage);
    this.name = 'AnalysisError';
    this.kind = kind;
    this.friendlyMessage = friendlyMessage;
    this.canRetry = opts?.canRetry ?? true;
    this.status = opts?.status;
  }
}

export function mapAnalysisError(err: unknown): AnalysisError {
  if (err instanceof AnalysisError) return err;

  if (err instanceof LlmError) {
    switch (err.kind) {
      case 'auth':
        return new AnalysisError(
          'auth',
          'Your API key was rejected. Check or replace your key, then try again.',
          { canRetry: false, status: err.status, cause: err.message }
        );
      case 'credits':
        return new AnalysisError(
          'credits',
          'This API key has no credits or quota left. Top up or switch keys.',
          { canRetry: false, status: err.status, cause: err.message }
        );
      case 'rate':
        return new AnalysisError(
          'rate',
          'Too many requests right now. Wait a few seconds and try again.',
          { canRetry: true, status: err.status, cause: err.message }
        );
      case 'timeout':
        return new AnalysisError(
          'timeout',
          'This model took too long to respond. Try again or pick a faster model.',
          { canRetry: true, status: err.status, cause: err.message }
        );
      case 'cors':
        return new AnalysisError(
          'cors',
          'This provider blocked direct browser access. Switch to OpenRouter, Gemini, or Groq.',
          { canRetry: false, status: err.status, cause: err.message }
        );
      case 'network':
        return new AnalysisError(
          'network',
          'Could not reach the AI provider. Check your internet connection or use basic analysis.',
          { canRetry: true, status: err.status, cause: err.message }
        );
      case 'model':
        return new AnalysisError(
          'model',
          'This model is unavailable for your key. Choose another model and try again.',
          { canRetry: false, status: err.status, cause: err.message }
        );
      case 'server':
        return new AnalysisError(
          'server',
          'The AI provider had a temporary server issue. Try again shortly.',
          { canRetry: true, status: err.status, cause: err.message }
        );
      case 'abort':
        return new AnalysisError('abort', 'Analysis canceled.', {
          canRetry: true,
          status: err.status,
          cause: err.message,
        });
      case 'truncated':
        return new AnalysisError(
          'truncated',
          'The model stopped before finishing its answer. Try again or pick a different model.',
          { canRetry: true, status: err.status, cause: err.message }
        );
      case 'parse':
      default:
        return new AnalysisError(
          'parse',
          'The model returned an unreadable answer. Try again or choose another model.',
          { canRetry: true, status: err.status, cause: err.message }
        );
    }
  }

  const msg = err instanceof Error ? err.message : String(err);
  if (/abort/i.test(msg)) {
    return new AnalysisError('abort', 'Analysis canceled.', { canRetry: true, cause: msg });
  }
  return new AnalysisError(
    'network',
    'Could not complete script analysis. Try again or use basic analysis.',
    { canRetry: true, cause: msg }
  );
}

export interface RunAnalysisInput {
  client: Pick<ChatClient, 'chat'>;
  modelId: string;
  scriptText: string;
  timing: TimingResult;
  voiceAnalysis?: VoiceAnalysis;
  language: Lang;
  signal?: AbortSignal;
  onProgress?: (p: ChatProgress) => void;
  now?: () => number;
}

/**
 * Calls the selected LLM client with streaming enabled to analyze script characters and scenes.
 * Retries up to 2 repair rounds ONLY for JSON/schema parse issues; transport errors fail fast.
 */
export async function runAnalysis(input: RunAnalysisInput): Promise<ScriptAnalysis> {
  const { client, modelId, scriptText, timing, voiceAnalysis, language, signal, onProgress } =
    input;
  const nowFn = input.now ?? (() => Date.now());

  if (signal?.aborted) {
    throw new AnalysisError('abort', 'Analysis canceled.');
  }

  let repairError: string | undefined;
  let previousRaw: string | undefined;
  let lastParseMessage = 'Could not read model output.';

  for (let attempt = 0; attempt <= MAX_REPAIR_ROUNDS; attempt += 1) {
    const messages = buildAnalysisMessages({
      timing,
      language,
      repairError,
      previousRaw,
    });

    let rawContent = '';
    try {
      const res = await client.chat({
        model: modelId,
        messages,
        stream: true,
        maxTokens: ANALYSIS_MAX_TOKENS,
        temperature: attempt === 0 ? 0.2 : 0,
        signal,
        onProgress,
      });
      rawContent = res.content;
    } catch (err) {
      // Transport / auth / rate / timeout / abort errors fail fast (no repair loop).
      throw mapAnalysisError(err);
    }

    const parsed = parseLlmAnalysis(rawContent);
    if (parsed.ok) {
      return normalizeAnalysis({
        raw: parsed.data,
        scriptText,
        timing,
        voiceAnalysis,
        language,
        modelId,
        now: nowFn(),
      });
    }

    lastParseMessage = parsed.error;
    repairError = parsed.error;
    previousRaw = rawContent;
  }

  throw new AnalysisError(
    'parse',
    'The model returned an unreadable format after retrying. Try another model or use basic analysis.',
    { canRetry: true, cause: lastParseMessage }
  );
}
