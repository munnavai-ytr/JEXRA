import type { LlmErrorKind } from '../../shortkit/llm/openrouter.ts';

export type UsageOp = 'chat' | 'models' | 'test';

export interface TokenUsage {
  promptTokens: number;
  completionTokens: number;
}

export interface UsageEvent {
  id?: number;
  ts: number;
  /** Local SavedKey.id only — never sent to Supabase or included in CSV exports. */
  keyId: string;
  providerId: string;
  model: string;
  op: UsageOp;
  ok: boolean;
  kind?: LlmErrorKind;
  status?: number;
  ms: number;
  tokensIn?: number;
  tokensOut?: number;
  attempt?: number;
  finish?: string;
  costUsd?: number;
}

export interface UsageRollup {
  bucket: number;
  keyId: string;
  providerId: string;
  model: string;
  requests: number;
  okCount: number;
  errCount: number;
  tokensIn: number;
  tokensOut: number;
  costUsd: number;
  hasCost: boolean;
  msSum: number;
  msMax: number;
  errByKind: Record<string, number>;
}

export interface UsageQueryOpts {
  from?: number;
  to?: number;
  keyId?: string;
  providerId?: string;
  model?: string;
  includeMeta?: boolean;
  limit?: number;
}

export interface UsageStorageStats {
  persistent: boolean;
  eventCount: number;
  rollupCount: number;
  approxBytes: number;
}
