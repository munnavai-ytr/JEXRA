export type ExportErrorKind =
  | 'unsupported'
  | 'encoder_config'
  | 'encoder_runtime'
  | 'memory'
  | 'context_lost'
  | 'audio_missing'
  | 'render_blank'
  | 'cancelled'
  | 'unknown';

export class ExportError extends Error {
  readonly kind: ExportErrorKind;
  readonly diagnostics?: string;

  constructor(kind: ExportErrorKind, message?: string, diagnostics?: string) {
    super(message ?? kind);
    this.name = 'ExportError';
    this.kind = kind;
    this.diagnostics = diagnostics;
  }
}

export interface DescribedExportError {
  kind: ExportErrorKind;
  message: string;
  action: string | null;
  secondaryAction?: string | null;
  diagnostics?: string;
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
  if (lower.includes('render_blank') || lower.includes('empty picture')) {
    return new ExportError('render_blank');
  }
  return new ExportError('encoder_runtime');
}

/**
 * Maps any export error into calm, non-technical user copy with zero internal
 * jargon, stack traces, or blame. Cancelled returns null message/action.
 */
export function describeExportError(
  err: unknown,
  ctx: { quality?: 'low' | 'medium' | 'high'; diagnostics?: string } = {}
): DescribedExportError | null {
  const classified = err instanceof ExportError ? err : classifyExportRuntimeError(err);
  const diagnostics = classified.diagnostics ?? ctx.diagnostics;

  switch (classified.kind) {
    case 'cancelled':
      return null;
    case 'unsupported':
      return {
        kind: 'unsupported',
        message: "This browser can't export MP4 yet. Try Chrome on Android or desktop.",
        action: null,
        secondaryAction: null,
        diagnostics,
      };
    case 'encoder_config':
      return {
        kind: 'encoder_config',
        message: 'This video resolution could not be encoded on this device. Try Fast (720p).',
        action: ctx.quality === 'high' ? 'Try Fast (720p)' : 'Try again',
        secondaryAction: null,
        diagnostics,
      };
    case 'memory':
      return {
        kind: 'memory',
        message: 'Export stopped — your phone ran out of memory. Try Fast (720p).',
        action: 'Try again',
        secondaryAction: ctx.quality === 'high' ? 'Use Fast (720p)' : null,
        diagnostics,
      };
    case 'context_lost':
      return {
        kind: 'context_lost',
        message: 'Graphics were interrupted. Try again.',
        action: 'Try again',
        secondaryAction: null,
        diagnostics,
      };
    case 'render_blank':
      return {
        kind: 'render_blank',
        message:
          'The graphics engine returned an empty picture on this phone. Try Fast (720p) or restart the app.',
        action: 'Try again',
        secondaryAction: 'Use Fast (720p)',
        diagnostics,
      };
    case 'audio_missing':
      return {
        kind: 'audio_missing',
        message: "Voice file wasn't on this device — exported without sound.",
        action: null,
        secondaryAction: null,
        diagnostics,
      };
    case 'encoder_runtime':
    case 'unknown':
    default:
      return {
        kind: classified.kind,
        message: "Couldn't finish exporting this video on your device. Try Fast (720p).",
        action: 'Try again',
        secondaryAction: null,
        diagnostics,
      };
  }
}
