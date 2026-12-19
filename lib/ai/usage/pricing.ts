import { getCachedModelEntry } from '../models.ts';

export interface ModelPriceInput {
  priceIn?: number;
  priceOut?: number;
  free?: boolean;
}

/**
 * Estimates USD cost from cached provider pricing (USD per 1M tokens).
 * Never invents prices: returns undefined when pricing is unknown.
 */
export function estimateCostUsd(
  model: string,
  tokensIn?: number,
  tokensOut?: number,
  modelPrice?: ModelPriceInput
): number | undefined {
  const cleanModel = model.trim();
  const hasTokens =
    (typeof tokensIn === 'number' && Number.isFinite(tokensIn) && tokensIn > 0) ||
    (typeof tokensOut === 'number' && Number.isFinite(tokensOut) && tokensOut > 0);

  if (modelPrice?.free || cleanModel.endsWith(':free')) {
    return hasTokens || tokensIn === 0 || tokensOut === 0 ? 0 : undefined;
  }

  const pIn = modelPrice?.priceIn;
  const pOut = modelPrice?.priceOut;
  const hasIn = typeof pIn === 'number' && Number.isFinite(pIn) && pIn >= 0;
  const hasOut = typeof pOut === 'number' && Number.isFinite(pOut) && pOut >= 0;
  if (!hasIn && !hasOut) return undefined;
  if (!hasTokens && tokensIn !== 0 && tokensOut !== 0) return undefined;

  const safeIn =
    typeof tokensIn === 'number' && Number.isFinite(tokensIn) && tokensIn > 0 ? tokensIn : 0;
  const safeOut =
    typeof tokensOut === 'number' && Number.isFinite(tokensOut) && tokensOut > 0 ? tokensOut : 0;

  const usd = (safeIn * (hasIn ? pIn : 0) + safeOut * (hasOut ? pOut : 0)) / 1_000_000;
  if (!Number.isFinite(usd) || usd < 0) return undefined;
  // Preserve small fractions without floating-point noise
  return Math.round(usd * 1e8) / 1e8;
}

export function lookupCachedModelPrice(
  keyId: string,
  modelId: string
): ModelPriceInput | undefined {
  try {
    const entry = getCachedModelEntry(keyId);
    if (!entry) return undefined;
    const clean = modelId.trim();
    const match = entry.models.find((m) => m.id === clean);
    if (!match) return undefined;
    return {
      priceIn: match.priceIn,
      priceOut: match.priceOut,
      free: match.free,
    };
  } catch {
    return undefined;
  }
}
