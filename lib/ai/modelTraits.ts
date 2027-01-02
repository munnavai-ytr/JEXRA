import type { CustomProviderConfig } from './providers';

export type UnsupportedParam =
  | 'reasoning_effort'
  | 'response_format'
  | 'max_tokens'
  | 'temperature';

export const THINKING_HEADROOM_TOKENS = 8192;
export const MAX_EFFECTIVE_TOKENS = 32_000;
export const MAX_TRUNCATION_RETRY_TOKENS = 16_000;

const THINKING_MODEL_PATTERNS: readonly RegExp[] = [
  /(?:^|\/)gemini-(?:2\.5|3|4)(?:[-_.]|$)/i,
  /(?:^|\/)o[1-9](?:[-_.]|$)/i,
  /(?:^|\/)gpt-5(?:[-_.]|$)/i,
  /(?:^|\/)deepseek-(?:reasoner|r1)(?:[-_.]|$)/i,
  /deepseek-r1/i,
  /(?:^|\/)qwq(?:[-_.]|$)/i,
  /:thinking$/i,
  /(?:^|[-_/:])thinking(?:$|[-_/:])/i,
];

const REASONING_EFFORT_PROVIDERS = new Set(['gemini', 'openai', 'openrouter', 'xai']);

const REASONING_EFFORT_HOSTS = new Set([
  'generativelanguage.googleapis.com',
  'api.openai.com',
  'openrouter.ai',
  'api.x.ai',
]);

export function isThinkingModel(modelId: string | null | undefined): boolean {
  if (!modelId) return false;
  const clean = modelId.trim();
  if (!clean) return false;
  return THINKING_MODEL_PATTERNS.some((re) => re.test(clean));
}

export function effectiveMaxTokens(modelId: string, requested: number): number {
  const safeReq = Math.max(1, Math.round(Number.isFinite(requested) ? requested : 1024));
  if (!isThinkingModel(modelId)) {
    return safeReq;
  }
  return Math.min(safeReq + THINKING_HEADROOM_TOKENS, MAX_EFFECTIVE_TOKENS);
}

export function computeTruncationRetryMaxTokens(
  requested: number,
  knownOutputLimit?: number
): number {
  const safeReq = Math.max(1, Math.round(Number.isFinite(requested) ? requested : 1024));
  let doubled = Math.min(safeReq * 2, MAX_TRUNCATION_RETRY_TOKENS);
  if (
    typeof knownOutputLimit === 'number' &&
    Number.isFinite(knownOutputLimit) &&
    knownOutputLimit > 0
  ) {
    doubled = Math.min(doubled, Math.round(knownOutputLimit));
  }
  return doubled;
}

export function supportsReasoningEffort(
  provider: { id?: string; baseUrl?: string; custom?: CustomProviderConfig },
  modelId: string
): boolean {
  if (provider.custom?.apiFormat && provider.custom.apiFormat !== 'openai') {
    return false;
  }
  if (!isThinkingModel(modelId)) return false;
  if (provider.id && REASONING_EFFORT_PROVIDERS.has(provider.id)) return true;
  if (provider.baseUrl) {
    try {
      const host = new URL(provider.baseUrl).hostname.toLowerCase();
      if (REASONING_EFFORT_HOSTS.has(host)) return true;
    } catch {
      return false;
    }
  }
  return false;
}

// Per-session in-memory cache of rejected optional parameters per provider+model.
const unsupportedParamsByModel = new Map<string, Set<UnsupportedParam>>();

function makeKey(providerKey: string, modelId: string): string {
  return `${providerKey.trim().toLowerCase()}::${modelId.trim().toLowerCase()}`;
}

export function markUnsupportedParam(
  providerKey: string,
  modelId: string,
  param: UnsupportedParam
): void {
  const k = makeKey(providerKey, modelId);
  let set = unsupportedParamsByModel.get(k);
  if (!set) {
    set = new Set<UnsupportedParam>();
    unsupportedParamsByModel.set(k, set);
  }
  set.add(param);
}

export function isParamUnsupported(
  providerKey: string,
  modelId: string,
  param: UnsupportedParam
): boolean {
  const set = unsupportedParamsByModel.get(makeKey(providerKey, modelId));
  return set ? set.has(param) : false;
}

export function clearUnsupportedParams(): void {
  unsupportedParamsByModel.clear();
}
