import { redactSecret, type LlmErrorKind } from '../shortkit/llm/openrouter.ts';

export type StoryLlmErrorKind = LlmErrorKind | 'server' | 'empty' | 'unknown';

export interface MappedStoryError {
  kind: StoryLlmErrorKind;
  title: string;
  message: string;
  suggestChangeKey: boolean;
  canRetry: boolean;
  cancelled: boolean;
}

export function mapLlmErrorToMessage(
  kind: StoryLlmErrorKind,
  opts?: { detail?: string; key?: string }
): MappedStoryError {
  const safeDetail = opts?.detail ? redactSecret(opts.detail, opts.key).slice(0, 140) : '';

  switch (kind) {
    case 'auth':
      return {
        kind,
        title: 'Key was rejected',
        message: 'Key was rejected — check your OpenRouter key and try again.',
        suggestChangeKey: true,
        canRetry: true,
        cancelled: false,
      };
    case 'credits':
      return {
        kind,
        title: 'Not enough credits',
        message: 'Not enough OpenRouter credits — try a free model or add credits.',
        suggestChangeKey: true,
        canRetry: true,
        cancelled: false,
      };
    case 'rate':
      return {
        kind,
        title: 'Rate limited',
        message: 'This model is busy right now — wait a moment or try another model.',
        suggestChangeKey: true,
        canRetry: true,
        cancelled: false,
      };
    case 'model':
      return {
        kind,
        title: 'Model not available',
        message: 'Model not available — choose another model.',
        suggestChangeKey: true,
        canRetry: true,
        cancelled: false,
      };
    case 'network':
      return {
        kind,
        title: 'Connection problem',
        message: 'Could not reach OpenRouter. Check your internet connection and try again.',
        suggestChangeKey: false,
        canRetry: true,
        cancelled: false,
      };
    case 'timeout':
      return {
        kind,
        title: 'Took too long',
        message: 'The model timed out before finishing. Try again or pick a faster model.',
        suggestChangeKey: true,
        canRetry: true,
        cancelled: false,
      };
    case 'server':
      return {
        kind,
        title: 'Service busy',
        message: 'OpenRouter is temporarily busy. Please try again in a moment.',
        suggestChangeKey: false,
        canRetry: true,
        cancelled: false,
      };
    case 'truncated':
      return {
        kind,
        title: 'Stopped early',
        message: 'The model stopped early — try again or pick a different model.',
        suggestChangeKey: true,
        canRetry: true,
        cancelled: false,
      };
    case 'parse':
      return {
        kind,
        title: 'Script format issue',
        message: 'The model returned an incomplete script. Try again or switch to another model.',
        suggestChangeKey: true,
        canRetry: true,
        cancelled: false,
      };
    case 'empty':
      return {
        kind,
        title: 'Empty response',
        message: 'The model sent back nothing. Try again or pick another model.',
        suggestChangeKey: true,
        canRetry: true,
        cancelled: false,
      };
    case 'abort':
      return {
        kind,
        title: 'Cancelled',
        message: 'Script writing was cancelled.',
        suggestChangeKey: false,
        canRetry: true,
        cancelled: true,
      };
    case 'unknown':
    default:
      return {
        kind: 'unknown',
        title: 'Could not write script',
        message: safeDetail
          ? `Something went wrong (${safeDetail}). Try again or pick a sample story.`
          : 'Something went wrong while writing your script. Please try again.',
        suggestChangeKey: false,
        canRetry: true,
        cancelled: false,
      };
  }
}
