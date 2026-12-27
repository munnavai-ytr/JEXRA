export type CapabilityFailureReason =
  | 'rest_rejected_token'
  | 'missing_scope'
  | 'cors'
  | 'network'
  | 'no_tts_model'
  | 'unknown';

export type CapabilityCheckResult =
  | {
      ok: true;
      modelCount: number;
      hasTtsModel: boolean;
      voicesOk: boolean;
    }
  | {
      ok: false;
      reason: CapabilityFailureReason;
      status?: number;
      details?: string;
    };

/**
 * Returns true only for real account/REST rejection outcomes that warrant
 * hiding one-tap sign-in for 24 h. Timeouts, CORS, and transient network failures
 * must never trigger the 24 h unsupported flag.
 */
export function shouldMarkOAuthUnsupported(reason: CapabilityFailureReason): boolean {
  return (
    reason === 'rest_rejected_token' ||
    reason === 'missing_scope' ||
    reason === 'no_tts_model'
  );
}

export function classifyCapabilityFailure(
  status: number,
  bodyText = '',
  isOAuth = true
): Exclude<CapabilityCheckResult, { ok: true }> {
  const lower = bodyText.toLowerCase();

  if (status === 401) {
    return {
      ok: false,
      reason: 'rest_rejected_token',
      status: 401,
    };
  }

  if (status === 403) {
    if (
      /missing[_ ]?scope|insufficient[_ ]?scope|missing[_ ]?permission|permission/.test(lower)
    ) {
      return {
        ok: false,
        reason: 'missing_scope',
        status: 403,
      };
    }
    return {
      ok: false,
      reason: isOAuth ? 'rest_rejected_token' : 'missing_scope',
      status: 403,
    };
  }

  if (status === 0) {
    return { ok: false, reason: 'network' };
  }

  return {
    ok: false,
    reason: 'unknown',
    status,
  };
}

export function inspectModelsPayload(raw: unknown): { count: number; hasTtsModel: boolean } {
  const list = Array.isArray(raw)
    ? raw
    : raw && typeof raw === 'object' && Array.isArray((raw as { models?: unknown }).models)
      ? (raw as { models: unknown[] }).models
      : [];

  let hasTtsModel = false;
  let count = 0;
  for (const item of list) {
    if (!item || typeof item !== 'object') continue;
    count += 1;
    const rec = item as Record<string, unknown>;
    if (rec.can_do_text_to_speech === true) {
      hasTtsModel = true;
    }
  }
  return { count, hasTtsModel };
}

export function inspectVoicesPayload(raw: unknown): { ok: boolean; count: number } {
  if (!raw || typeof raw !== 'object') return { ok: false, count: 0 };
  const voices = (raw as { voices?: unknown }).voices;
  if (!Array.isArray(voices)) return { ok: false, count: 0 };
  return { ok: true, count: voices.length };
}

export function formatCapabilitySummary(res: CapabilityCheckResult): string {
  if (res.ok) {
    return `verifyElevenCapabilities: PASS (${res.modelCount} models, TTS ok, voices ok)`;
  }
  const statusPart = res.status !== undefined ? `, HTTP ${res.status}` : '';
  return `verifyElevenCapabilities: FAIL (${res.reason}${statusPart})`;
}
