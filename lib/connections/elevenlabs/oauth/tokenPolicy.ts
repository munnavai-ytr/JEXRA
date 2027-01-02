import type { ElevenCredentials } from '../authHeaders';

export const DEFAULT_EXPIRY_SKEW_MS = 60_000;

export type TokenNextAction = 'use' | 'refresh' | 'reconnect';

export function computeExpiresAt(input: {
  expiresInSec?: number | null;
  now: number;
}): number | null {
  if (
    typeof input.expiresInSec !== 'number' ||
    !Number.isFinite(input.expiresInSec) ||
    input.expiresInSec <= 0
  ) {
    return null;
  }
  return input.now + Math.round(input.expiresInSec * 1000);
}

export function isExpiringSoon(input: {
  expiresAt?: number | null;
  now: number;
  skewMs?: number;
}): boolean {
  if (typeof input.expiresAt !== 'number' || !Number.isFinite(input.expiresAt)) {
    return false;
  }
  const skew = typeof input.skewMs === 'number' && input.skewMs >= 0 ? input.skewMs : DEFAULT_EXPIRY_SKEW_MS;
  return input.now + skew >= input.expiresAt;
}

export function nextAction(
  creds: ElevenCredentials | null | undefined,
  now: number,
  skewMs = DEFAULT_EXPIRY_SKEW_MS
): TokenNextAction {
  if (!creds) return 'reconnect';
  if (creds.method === 'apikey') {
    return creds.apiKey.trim() ? 'use' : 'reconnect';
  }
  if (!creds.accessToken.trim()) return 'reconnect';
  if (!isExpiringSoon({ expiresAt: creds.expiresAt, now, skewMs })) {
    return 'use';
  }
  if (creds.refreshToken && creds.refreshToken.trim()) {
    return 'refresh';
  }
  return 'reconnect';
}

const READ_SCOPE_CANDIDATES = [
  'voices_read',
  'models_read',
  'voices:read',
  'models:read',
  'voice_read',
  'model_read',
];

export type ScopeSelectionResult =
  | { ok: true; scope: string; scopes: string[] }
  | { ok: false; reason: 'missing_tts_scope' };

/**
 * Selects only the minimum required scopes from those advertised in AS/PRM metadata.
 * Never requests unadvertised scopes. Aborts if `text_to_speech` is missing.
 */
export function selectMinimumScopes(
  scopesSupported: readonly string[]
): ScopeSelectionResult {
  const unique = new Set(
    scopesSupported
      .filter((s): s is string => typeof s === 'string')
      .map((s) => s.trim())
      .filter(Boolean)
  );

  if (!unique.has('text_to_speech')) {
    return { ok: false, reason: 'missing_tts_scope' };
  }

  const chosen: string[] = ['text_to_speech'];
  for (const candidate of READ_SCOPE_CANDIDATES) {
    if (unique.has(candidate) && !chosen.includes(candidate)) {
      chosen.push(candidate);
    }
  }

  return { ok: true, scope: chosen.join(' '), scopes: chosen };
}

export function isProductionOrigin(origin: string, productionOrigin: string): boolean {
  return origin.replace(/\/+$/, '') === productionOrigin.replace(/\/+$/, '');
}
