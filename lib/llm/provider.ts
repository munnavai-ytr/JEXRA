export interface LlmContentPart {
  text?: string;
  inlineData?: {
    mimeType: string;
    data: string;
  };
}

export interface LlmUsage {
  prompt: number;
  output: number;
  thoughts: number;
  total: number;
}

export interface LlmCapabilities {
  streaming: boolean;
  vision: boolean;
  systemInstruction: boolean;
  jsonMode: boolean;
  thinkingControl: boolean;
}

export interface LlmRequest {
  prompt: string;
  systemInstruction?: string;
  model?: string;
  maxOutputTokens?: number;
  temperature?: number;
  thinking?: 'off' | 'low';
  thinkingBudget?: number;
  responseMimeType?: string;
  responseSchema?: Record<string, unknown>;
  parts?: LlmContentPart[];
  signal?: AbortSignal;
  suppressToast?: boolean;
  idleTimeoutMs?: number;
  timeoutMs?: number;
  maxAttempts?: number;
  onChunk?: (textSoFar: string) => void;
}

export interface LlmResult {
  text: string;
  modelUsed: string;
  usedFallback: boolean;
  attempts: number;
  waitedMs?: number;
  modelChain?: string[];
  finishReason: string;
  usage: LlmUsage;
  raw: unknown;
}

export type LlmErrorClass =
  | 'LlmAuthError'
  | 'LlmRateLimitError'
  | 'LlmOverloadedError'
  | 'LlmTimeoutError'
  | 'LlmBadResponseError'
  | 'LlmNetworkError';

export interface LlmErrorOptions {
  status?: number;
  model?: string;
  retryable?: boolean;
  usage?: LlmUsage;
  isTimeout?: boolean;
  retryAfterSec?: number;
  isDailyQuota?: boolean;
  quotaMetric?: string;
  attempts?: number;
  waitedMs?: number;
  modelChain?: string[];
  cause?: unknown;
}

export class LlmError extends Error {
  readonly errorClass: LlmErrorClass;
  readonly status?: number;
  readonly model?: string;
  readonly retryable: boolean;
  readonly usage?: LlmUsage;
  readonly isTimeout: boolean;
  readonly retryAfterSec?: number;
  readonly isDailyQuota?: boolean;
  readonly quotaMetric?: string;
  readonly attempts?: number;
  readonly waitedMs?: number;
  readonly modelChain?: string[];

  constructor(
    errorClass: LlmErrorClass,
    message: string,
    opts: LlmErrorOptions = {}
  ) {
    super(message);
    this.name = errorClass;
    this.errorClass = errorClass;
    this.status = opts.status;
    this.model = opts.model;
    this.retryable = Boolean(opts.retryable);
    this.usage = opts.usage;
    this.isTimeout = Boolean(opts.isTimeout);
    this.retryAfterSec = opts.retryAfterSec;
    this.isDailyQuota = opts.isDailyQuota;
    this.quotaMetric = opts.quotaMetric;
    this.attempts = opts.attempts;
    this.waitedMs = opts.waitedMs;
    this.modelChain = opts.modelChain ? [...opts.modelChain] : undefined;
    if (opts.cause !== undefined) {
      (this as Error & { cause?: unknown }).cause = opts.cause;
    }
  }
}

export class LlmAuthError extends LlmError {
  constructor(message: string, opts: Omit<LlmErrorOptions, 'retryable'> = {}) {
    super('LlmAuthError', message, { ...opts, retryable: false });
  }
}

export class LlmRateLimitError extends LlmError {
  constructor(message: string, opts: Omit<LlmErrorOptions, 'retryable'> = {}) {
    super('LlmRateLimitError', message, { ...opts, retryable: true });
  }
}

export class LlmOverloadedError extends LlmError {
  constructor(message: string, opts: Omit<LlmErrorOptions, 'retryable'> = {}) {
    super('LlmOverloadedError', message, { ...opts, retryable: true });
  }
}

export class LlmTimeoutError extends LlmError {
  constructor(message: string, opts: Omit<LlmErrorOptions, 'retryable' | 'isTimeout'> = {}) {
    super('LlmTimeoutError', message, { ...opts, retryable: true, isTimeout: true });
  }
}

export class LlmBadResponseError extends LlmError {
  constructor(message: string, opts: Omit<LlmErrorOptions, 'retryable'> = {}) {
    super('LlmBadResponseError', message, { ...opts, retryable: false });
  }
}

export class LlmNetworkError extends LlmError {
  constructor(message: string, opts: Omit<LlmErrorOptions, 'retryable'> = {}) {
    super('LlmNetworkError', message, { ...opts, retryable: true });
  }
}

export interface LlmProvider {
  readonly name: string;
  readonly capabilities: LlmCapabilities;
  resolveModel(requestedModel?: string): Promise<string>;
  generate(request: LlmRequest): Promise<LlmResult>;
  stream(request: LlmRequest): Promise<LlmResult>;
}
