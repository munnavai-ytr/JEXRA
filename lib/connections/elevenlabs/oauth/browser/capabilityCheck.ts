import {
  ELEVENLABS_API_BASE_URL,
} from '../../../config';
import {
  buildAuthHeaders,
  extractCredentialSecret,
  type ElevenCredentials,
} from '../../authHeaders';
import {
  fetchTextWithTimeout,
  NetTimeoutError,
  type TimeoutTimerDeps,
} from '../../browser/netGuard';
import {
  classifyCapabilityFailure,
  inspectModelsPayload,
  inspectVoicesPayload,
  type CapabilityCheckResult,
} from '../capability';
import { scrub } from '@/lib/ai/errorParse';

export const ELEVEN_CAPABILITY_TIMEOUT_MS = 12_000;

export interface VerifyCapabilitiesOptions extends TimeoutTimerDeps {
  fetchFn?: typeof fetch;
  timeoutMs?: number;
  outerSignal?: AbortSignal;
  onLog?: (line: string) => void;
  onPhase?: (phase: 'capability_models' | 'capability_voices') => void;
  onStatus?: (phase: 'capability_models' | 'capability_voices', status: number) => void;
}

function isLikelyNetworkOrCors(err: unknown): 'cors' | 'network' {
  if (err instanceof TypeError) return 'cors';
  const msg = err instanceof Error ? err.message : String(err ?? '');
  if (/failed to fetch|load failed|cors/i.test(msg)) return 'cors';
  return 'network';
}

function logOnce(
  onLog: ((line: string) => void) | undefined,
  reason: string,
  status?: number
): void {
  const statusPart = status !== undefined ? ` status=${status}` : '';
  const line = scrub(`[eleven-oauth] capability_fail reason=${reason}${statusPart}`);
  if (onLog) {
    onLog(line);
    return;
  }
  try {
    console.warn(line);
  } catch {
    // ignore console errors
  }
}

/**
 * Verifies that ElevenLabs credentials can list TTS-capable models and voices
 * via read-only REST endpoints only (0 TTS credits spent).
 *
 * Timeouts are treated strictly as `reason: 'network'` so transient timeouts
 * never trigger the 24 h unsupported fallback flag.
 */
export async function verifyElevenCapabilities(
  creds: ElevenCredentials,
  opts: VerifyCapabilitiesOptions = {}
): Promise<CapabilityCheckResult> {
  const fetchFn = opts.fetchFn ?? globalThis.fetch;
  const timeoutMs = opts.timeoutMs ?? ELEVEN_CAPABILITY_TIMEOUT_MS;
  const isOAuth = creds.method === 'oauth';
  const headers = {
    ...buildAuthHeaders(creds),
    Accept: 'application/json',
  };
  const secret = extractCredentialSecret(creds);

  const safeScrub = (text: string): string => {
    let out = scrub(text, secret);
    if (secret && secret.length >= 4) {
      out = out.split(secret).join('[REDACTED]');
    }
    return out;
  };

  let modelCount = 0;

  // 1. GET /v1/models
  opts.onPhase?.('capability_models');
  try {
    const { response, text } = await fetchTextWithTimeout(
      fetchFn,
      `${ELEVENLABS_API_BASE_URL}/v1/models`,
      { method: 'GET', headers },
      {
        timeoutMs,
        maxMs: timeoutMs,
        outerSignal: opts.outerSignal,
        setTimeoutFn: opts.setTimeoutFn,
        clearTimeoutFn: opts.clearTimeoutFn,
      }
    );
    opts.onStatus?.('capability_models', response.status);

    if (!response.ok) {
      const fail = classifyCapabilityFailure(response.status, text, isOAuth);
      logOnce(opts.onLog, fail.reason, fail.status);
      return fail;
    }

    let parsed: unknown = null;
    try {
      parsed = JSON.parse(text);
    } catch {
      parsed = null;
    }
    const inspected = inspectModelsPayload(parsed);
    modelCount = inspected.count;
    if (!inspected.hasTtsModel) {
      logOnce(opts.onLog, 'no_tts_model', response.status);
      return {
        ok: false,
        reason: 'no_tts_model',
        status: response.status,
      };
    }
  } catch (err) {
    if (err instanceof NetTimeoutError) {
      logOnce(opts.onLog, 'network');
      return {
        ok: false,
        reason: 'network',
        details: safeScrub(err.message),
      };
    }
    const kind = isLikelyNetworkOrCors(err);
    logOnce(opts.onLog, kind);
    return {
      ok: false,
      reason: kind,
      details: safeScrub(err instanceof Error ? err.message : String(err)),
    };
  }

  // 2. GET /v2/voices?page_size=1
  opts.onPhase?.('capability_voices');
  try {
    const { response, text } = await fetchTextWithTimeout(
      fetchFn,
      `${ELEVENLABS_API_BASE_URL}/v2/voices?page_size=1`,
      { method: 'GET', headers },
      {
        timeoutMs,
        maxMs: timeoutMs,
        outerSignal: opts.outerSignal,
        setTimeoutFn: opts.setTimeoutFn,
        clearTimeoutFn: opts.clearTimeoutFn,
      }
    );
    opts.onStatus?.('capability_voices', response.status);

    if (!response.ok) {
      const fail = classifyCapabilityFailure(response.status, text, isOAuth);
      logOnce(opts.onLog, fail.reason, fail.status);
      return fail;
    }

    let parsed: unknown = null;
    try {
      parsed = JSON.parse(text);
    } catch {
      parsed = null;
    }
    const voicesInfo = inspectVoicesPayload(parsed);
    if (!voicesInfo.ok) {
      logOnce(opts.onLog, 'unknown', response.status);
      return {
        ok: false,
        reason: 'unknown',
        status: response.status,
      };
    }

    return {
      ok: true,
      modelCount,
      hasTtsModel: true,
      voicesOk: true,
    };
  } catch (err) {
    if (err instanceof NetTimeoutError) {
      logOnce(opts.onLog, 'network');
      return {
        ok: false,
        reason: 'network',
        details: safeScrub(err.message),
      };
    }
    const kind = isLikelyNetworkOrCors(err);
    logOnce(opts.onLog, kind);
    return {
      ok: false,
      reason: kind,
      details: safeScrub(err instanceof Error ? err.message : String(err)),
    };
  }
}
