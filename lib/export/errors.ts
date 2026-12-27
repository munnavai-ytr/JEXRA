export type ExportErrorKind =
  | 'unsupported'
  | 'encoder_config'
  | 'encoder_runtime'
  | 'memory'
  | 'context_lost'
  | 'audio_missing'
  | 'cancelled'
  | 'unknown';

export class ExportError extends Error {
  readonly kind: ExportErrorKind;

  constructor(kind: ExportErrorKind, message?: string) {
    super(message ?? kind);
    this.name = 'ExportError';
    this.kind = kind;
  }
}

export interface DescribedExportError {
  message: string;
  action: string | null;
}

export function classifyExportRuntimeError(err: unknown): ExportError {
  if (err instanceof ExportError) return err;
  const text = err instanceof Error ? `${err.name} ${err.message}` : String(err ?? '');
  const lower = text.toLowerCase();

  if (lower.includes('abort') || lower.includes('cancel')) {
    return new ExportError('cancelled');
  }
  if (
    lower.includes('out of memory') ||
    lower.includes('oom') ||
    lower.includes('allocation') ||
    lower.includes('quotaexceeded')
  ) {
    return new ExportError('memory');
  }
  if (lower.includes('context lost') || lower.includes('webgl')) {
    return new ExportError('context_lost');
  }
  if (lower.includes('not supported') || lower.includes('unsupported')) {
    return new ExportError('unsupported');
  }
  if (lower.includes('configure') || lower.includes('codec')) {
    return new ExportError('encoder_config');
  }
  return new ExportError('encoder_runtime');
}

/**
 * Maps any export error into calm, non-technical user copy with zero internal
 * jargon, stack traces, or blame. Cancelled returns null message/action.
 */
export function describeExportError(
  err: unknown,
  ctx: { quality?: 'low' | 'medium' | 'high' } = {}
): DescribedExportError | null {
  const classified = err instanceof ExportError ? err : classifyExportRuntimeError(err);

  switch (classified.kind) {
    case 'cancelled':
      return null;
    case 'unsupported':
      return {
        message: "This browser can't export MP4 yet. Try Chrome on Android or desktop.",
        action: null,
      };
    case 'encoder_config':
      return {
        message: 'This video resolution could not be encoded on this device. Try Fast (720p).',
        action: ctx.quality === 'high' ? 'Try Fast (720p)' : 'Try again',
      };
    case 'memory':
      return {
        message: 'Export stopped — your phone ran out of memory. Try Fast (720p).',
        action: 'Try again',
      };
    case 'context_lost':
      return {
        message: 'Graphics were interrupted. Try again.',
        action: 'Try again',
      };
    case 'audio_missing':
      return {
        message: "Voice file wasn't on this device — exported without sound.",
        action: null,
      };
    case 'encoder_runtime':
    case 'unknown':
    default:
      return {
        message: "Couldn't finish exporting this video on your device. Try Fast (720p).",
        action: 'Try again',
      };
  }
}
