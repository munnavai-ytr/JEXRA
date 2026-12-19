import type { ChatMessage, LlmErrorKind } from '../shortkit/llm/openrouter.ts';

export type Protocol = 'openai' | 'anthropic';

export type BrowserDirect = 'yes' | 'likely' | 'unknown' | 'no';

export interface ProviderDef {
  id: string;
  name: string;
  short: string;
  color: string;
  aliases: string[];
  protocol: Protocol;
  baseUrl: string;
  modelsPath: string | null;
  keyUrl: string;
  keyPrefixes?: string[];
  keySteps: { en: string; bn: string }[];
  freeTier: 'yes' | 'some' | 'no';
  browserDirect: BrowserDirect;
  staticModels?: string[];
  recommended: RegExp[];
  notes?: { en: string; bn: string };
  dashboardUrl?: string;
}

export interface SavedKey {
  id: string;
  providerId: string;
  label: string;
  baseUrl: string;
  protocol: Protocol;
  last4: string;
  remember: boolean;
  createdAt: number;
  lastUsedAt?: number;
  status: 'untested' | 'ok' | 'bad';
  lastTestAt?: number;
  lastError?: string;
  lastModelId?: string;
  modelCount?: number;
  /** Optional model ID used when listing is unavailable (e.g. custom / Perplexity). */
  manualModelId?: string;
}

export interface ModelInfo {
  id: string;
  name: string;
  family: string;
  vendor?: string;
  ctx?: number;
  priceIn?: number;
  priceOut?: number;
  free: boolean;
  fast: boolean;
  reasoning: boolean;
  recommended: boolean;
  createdAt?: number;
  chat: boolean;
}

export interface ChatOpts {
  model: string;
  messages: ChatMessage[];
  signal?: AbortSignal;
  timeoutMs?: number;
  maxTokens?: number;
  temperature?: number;
  allowTruncated?: boolean;
  skipResponseFormat?: boolean;
  fetchImpl?: typeof fetch;
  /** Optional override for CORS no-cors probe in unit tests. */
  probeFetchImpl?: typeof fetch;
  /** Optional override for navigator.onLine check in unit tests. */
  isOnline?: () => boolean;
}

export type TestResult =
  | { ok: true; modelCount: number; ms: number }
  | { ok: false; kind: LlmErrorKind; message: string; status?: number };

export interface ChatClient {
  providerId: string;
  keyId: string;
  chat(opts: ChatOpts): Promise<{
    content: string;
    finishReason?: string;
    usage?: { promptTokens: number; completionTokens: number };
    attempt?: number;
  }>;
  listModels(opts?: {
    signal?: AbortSignal;
    force?: boolean;
    fetchImpl?: typeof fetch;
    probeFetchImpl?: typeof fetch;
    isOnline?: () => boolean;
  }): Promise<ModelInfo[]>;
  test(
    model?: string,
    signal?: AbortSignal,
    opts?: {
      fetchImpl?: typeof fetch;
      probeFetchImpl?: typeof fetch;
      isOnline?: () => boolean;
    }
  ): Promise<TestResult>;
}
