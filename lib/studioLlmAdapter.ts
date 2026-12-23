import type { ChatClient } from './ai/types';
import { LlmError, type LlmErrorKind } from './shortkit/llm/openrouter';
import type { StudioLlm, StudioLlmRequest } from './shortkit/studio/host';

export interface MappedStudioError {
  kind: LlmErrorKind | 'unknown';
  friendlyMessage: string;
  canRetry: boolean;
}

export function mapStudioError(err: unknown): MappedStudioError {
  if (err instanceof LlmError) {
    switch (err.kind) {
      case 'auth':
        return { kind: 'auth', friendlyMessage: 'API key was rejected. Check or switch your key and try again.', canRetry: false };
      case 'credits':
        return { kind: 'credits', friendlyMessage: 'This key has no credits or quota left. Top up or switch keys.', canRetry: false };
      case 'rate':
        return { kind: 'rate', friendlyMessage: 'Too many requests right now. Wait a moment and try again.', canRetry: true };
      case 'timeout':
        return { kind: 'timeout', friendlyMessage: 'The model took too long to respond. Try again or pick a faster model.', canRetry: true };
      case 'cors':
        return { kind: 'cors', friendlyMessage: 'This provider blocked browser access. Switch to OpenRouter, Gemini, or Groq.', canRetry: false };
      case 'network':
        return { kind: 'network', friendlyMessage: 'Could not reach the AI provider. Check your connection or try Demo mode.', canRetry: true };
      case 'model':
        return { kind: 'model', friendlyMessage: 'This model is unavailable for your key. Choose another model.', canRetry: false };
      case 'truncated':
        return { kind: 'truncated', friendlyMessage: 'The reply was cut off before finishing. Try again or pick a larger model.', canRetry: true };
      case 'parse':
        return { kind: 'parse', friendlyMessage: 'The AI returned unreadable data. Try again.', canRetry: true };
      case 'abort':
        return { kind: 'abort', friendlyMessage: 'Generation cancelled.', canRetry: true };
      case 'server':
        return { kind: 'server', friendlyMessage: 'The AI provider had a temporary error. Try again shortly.', canRetry: true };
    }
  }
  if (err instanceof Error && err.name === 'AbortError') {
    return { kind: 'abort', friendlyMessage: 'Generation cancelled.', canRetry: true };
  }
  return { kind: 'unknown', friendlyMessage: 'Something went wrong while contacting the AI. Try again or use Demo mode.', canRetry: true };
}

export function makeStudioLlm(client: ChatClient, model: string): StudioLlm {
  return {
    async complete(req: StudioLlmRequest): Promise<string> {
      const res = await client.chat({
        model,
        messages: [
          { role: 'system', content: req.system },
          { role: 'user', content: req.user },
        ],
        maxTokens: req.maxTokens,
        ...(req.temperature !== undefined ? { temperature: req.temperature } : {}),
        signal: req.signal,
        onProgress: req.onChars ? (p) => req.onChars?.(p.chars) : undefined,
      });
      return res.content;
    },
  };
}
