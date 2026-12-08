import type { ModelChainAttemptInfo } from '@/lib/types';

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

export type LlmStatusPhase =
  | 'request_sent'
  | 'headers_received'
  | 'first_data'
  | 'busy_wait'
  | 'retry'
  | 'model_switch'
  | 'thinking_adjusted'
  | 'streaming';

export interface LlmStatusEvent {
  phase: LlmStatusPhase;
  model: string;
  attempt?: number;
  maxAttempts?: number;
  waitSec?: number;
  configuredWindowMs?: number;
  nextModel?: string;
  httpStatus?: number;
  headersMs?: number;
  firstDataMs?: number;
  message: string;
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
  suppressSwitchToast?: boolean;
  idleTimeoutMs?: number;
  firstTokenTimeoutMs?: number;
  timeoutMs?: number;
  maxAttempts?: number;
  backupEnabled?: boolean;
  fallbackOrder?: string[];
  onChunk?: (textSoFar: string) => void;
  onStatus?: (event: LlmStatusEvent) => void;
}

export interface LlmResult {
  text: string;
  modelUsed: string;
  usedFallback: boolean;
  attempts: number;
  waitedMs?: number;
  modelChain?: string[];
  modelTimings?: ModelChainAttemptInfo[];
  switchReasons?: string[];
  thinkingAdjusted?: boolean;
  finishReason: string;
  usage: LlmUsage;
  requestSent?: boolean;
  httpStatus?: number;
  headersMs?: number;
  firstDataMs?: number;
  raw: unknown;
}

export type LlmErrorClass =
  | 'LlmAuthError'
  | 'LlmRateLimitError'
  | 'LlmOverloadedError'
  | 'LlmTimeoutError'
  | 'LlmBadResponseError'
  | 'LlmNetworkError';

export type LlmTimeoutPhase = 'ttft' | 'stream_idle' | 'per_call_cap' | 'global_deadline';

export type LlmResponseFailureKind =
  | 'truncated'
  | 'invalid_json'
  | 'safety_blocked'
  | 'empty';

export interface LlmErrorOptions {
  status?: number;
  model?: string;
  retryable?: boolean;
  usage?: LlmUsage;
  finishReason?: string;
  maxOutputTokens?: number;
  jsonErrorPosition?: number;
  responseFailureKind?: LlmResponseFailureKind;
  isTimeout?: boolean;
  retryAfterSec?: number;
  isDailyQuota?: boolean;
  quotaMetric?: string;
  attempts?: number;
  waitedMs?: number;
  modelChain?: string[];
  modelTimings?: ModelChainAttemptInfo[];
  switchReasons?: string[];
  thinkingAdjusted?: boolean;
  stage?: string;
  callLabel?: string;
  elapsedMs?: number;
  timeoutPhase?: LlmTimeoutPhase;
  sawOverload?: boolean;
  noBackupModelsSelected?: boolean;
  requestSent?: boolean;
  httpStatus?: number;
  headersMs?: number;
  firstDataMs?: number;
  cause?: unknown;
}

export class LlmError extends Error {
  readonly errorClass: LlmErrorClass;
  readonly status?: number;
  readonly model?: string;
  readonly retryable: boolean;
  readonly usage?: LlmUsage;
  finishReason?: string;
  maxOutputTokens?: number;
  jsonErrorPosition?: number;
  responseFailureKind?: LlmResponseFailureKind;
  readonly isTimeout: boolean;
  readonly retryAfterSec?: number;
  readonly isDailyQuota?: boolean;
  readonly quotaMetric?: string;
  readonly attempts?: number;
  readonly waitedMs?: number;
  readonly modelChain?: string[];
  readonly modelTimings?: ModelChainAttemptInfo[];
  readonly switchReasons?: string[];
  readonly thinkingAdjusted?: boolean;
  stage?: string;
  callLabel?: string;
  elapsedMs?: number;
  timeoutPhase?: LlmTimeoutPhase;
  sawOverload?: boolean;
  noBackupModelsSelected?: boolean;
  requestSent?: boolean;
  httpStatus?: number;
  headersMs?: number;
  firstDataMs?: number;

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
    this.finishReason = opts.finishReason;
    this.maxOutputTokens = opts.maxOutputTokens;
    this.jsonErrorPosition = opts.jsonErrorPosition;
    this.responseFailureKind = opts.responseFailureKind;
    this.isTimeout = Boolean(opts.isTimeout);
    this.retryAfterSec = opts.retryAfterSec;
    this.isDailyQuota = opts.isDailyQuota;
    this.quotaMetric = opts.quotaMetric;
    this.attempts = opts.attempts;
    this.waitedMs = opts.waitedMs;
    this.modelChain = opts.modelChain ? [...opts.modelChain] : undefined;
    this.modelTimings = opts.modelTimings ? [...opts.modelTimings] : undefined;
    this.switchReasons = opts.switchReasons ? [...opts.switchReasons] : undefined;
    this.thinkingAdjusted = opts.thinkingAdjusted;
    this.stage = opts.stage;
    this.callLabel = opts.callLabel;
    this.elapsedMs = opts.elapsedMs;
    this.timeoutPhase = opts.timeoutPhase;
    this.sawOverload = opts.sawOverload;
    this.noBackupModelsSelected = opts.noBackupModelsSelected;
    this.requestSent = opts.requestSent;
    this.httpStatus = opts.httpStatus ?? opts.status;
    this.headersMs = opts.headersMs;
    this.firstDataMs = opts.firstDataMs;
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
