import { parseRetryAfterHeaderMs } from '@/lib/ai/errorParse';
import type { ElevenCharAlignment } from '@/lib/engine/voice/charAlign';
import { ELEVENLABS_API_BASE_URL } from '../../config';
import {
  buildAuthHeaders,
  extractCredentialSecret,
  normalizeCredentials,
  type ElevenCredentials,
} from '../authHeaders';
import { clampVoiceSpeed } from '../cost';
import {
  classifyElevenLabsHttpError,
  classifyElevenLabsNetworkError,
  ConnectionError,
} from '../errors';
import { supportsSpeedControl, type ElevenLabsModelInfo } from '../models';
import {
  fetchTextWithTimeout,
  NetTimeoutError,
  type TimeoutTimerDeps,
} from './netGuard';

export interface ElevenLabsVoiceSummary {
  voice_id: string;
  name: string;
  category?: string;
  preview_url?: string;
  labels?: Record<string, string>;
}

export interface ApiFetchOptions extends TimeoutTimerDeps {
  signal?: AbortSignal;
  timeoutMs?: number;
  fetchFn?: typeof fetch;
  sleep?: (ms: number, signal?: AbortSignal) => Promise<void>;
  /**
   * Optional single-flight refresh hook invoked once on HTTP 401 when using OAuth credentials.
   * Returning refreshed credentials triggers exactly one retry. Never retries on non-401 responses.
   */
  onUnauthorizedRefresh?: () => Promise<ElevenCredentials | null>;
}

export interface ValidateKeyResult {
  ok: boolean;
  models: ElevenLabsModelInfo[];
  voices: ElevenLabsVoiceSummary[];
  error?: ConnectionError;
}

export interface TtsWithTimestampsRequest {
  voiceId: string;
  text: string;
  modelId: string;
  languageCode?: string;
  speed?: number;
  outputFormat?: string;
}

export interface TtsWithTimestampsResult {
  audioBlob: Blob;
  mime: string;
  alignment: ElevenCharAlignment | null;
  normalizedAlignment: ElevenCharAlignment | null;
}

const READ_RETRY_DELAYS_MS = [800, 1800];
const DEFAULT_READ_TIMEOUT_MS = 12_000;
const DEFAULT_TTS_TIMEOUT_MS = 60_000;
const MAX_TTS_RESPONSE_BYTES = 16 * 1024 * 1024;
const MAX_READ_RESPONSE_BYTES = 2 * 1024 * 1024;

function defaultSleep(ms: number, signal?: AbortSignal): Promise<void> {
  if (signal?.aborted) {
    return Promise.reject(
      new ConnectionError({
        kind: 'abort',
        userMessage: 'Canceled.',
        details: 'Aborted before retry wait.',
      })
    );
  }
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
      reject(
        new ConnectionError({
          kind: 'abort',
          userMessage: 'Canceled.',
          details: 'Aborted during retry wait.',
        })
      );
    };
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

function isBrowserOffline(): boolean {
  return typeof navigator !== 'undefined' && navigator.onLine === false;
}

async function fetchElevenReadOnlyJson<T>(
  path: string,
  credsInput: ElevenCredentials | string,
  opts: ApiFetchOptions = {}
): Promise<T> {
  const fetchFn = opts.fetchFn ?? fetch;
  const sleepFn = opts.sleep ?? defaultSleep;
  let activeCreds = normalizeCredentials(credsInput);
  let didRefreshAfter401 = false;
  const url = `${ELEVENLABS_API_BASE_URL}${path}`;
  const timeoutMs = opts.timeoutMs ?? DEFAULT_READ_TIMEOUT_MS;

  for (let attempt = 0; attempt <= READ_RETRY_DELAYS_MS.length; attempt += 1) {
    const secretForScrub = extractCredentialSecret(activeCreds);

    try {
      const { response: res, text: bodyText } = await fetchTextWithTimeout(
        fetchFn,
        url,
        {
          method: 'GET',
          headers: {
            ...buildAuthHeaders(activeCreds),
            Accept: 'application/json',
          },
        },
        {
          timeoutMs,
          maxMs: timeoutMs,
          maxBytes: MAX_READ_RESPONSE_BYTES,
          outerSignal: opts.signal,
          setTimeoutFn: opts.setTimeoutFn,
          clearTimeoutFn: opts.clearTimeoutFn,
        }
      );

      if (!res.ok) {
        if (
          res.status === 401 &&
          activeCreds.method === 'oauth' &&
          !didRefreshAfter401 &&
          opts.onUnauthorizedRefresh &&
          !opts.signal?.aborted
        ) {
          didRefreshAfter401 = true;
          const refreshed = await opts.onUnauthorizedRefresh();
          if (refreshed) {
            activeCreds = normalizeCredentials(refreshed);
            attempt -= 1;
            continue;
          }
        }

        const retryAfterMs = parseRetryAfterHeaderMs(res.headers.get('retry-after'));
        const info = classifyElevenLabsHttpError({
          status: res.status,
          bodyText,
          retryAfterMs,
          apiKey: secretForScrub,
        });

        const retryable = info.kind === 'rate' || info.kind === 'server';
        if (retryable && attempt < READ_RETRY_DELAYS_MS.length && !opts.signal?.aborted) {
          const waitMs =
            info.retryAfterMs !== undefined && info.retryAfterMs <= 10_000
              ? info.retryAfterMs
              : READ_RETRY_DELAYS_MS[attempt];
          await sleepFn(waitMs, opts.signal);
          continue;
        }
        throw new ConnectionError(info);
      }

      return JSON.parse(bodyText) as T;
    } catch (err) {
      if (err instanceof ConnectionError) {
        throw err;
      }
      if (err instanceof NetTimeoutError) {
        const timeoutErr = new ConnectionError({
          kind: 'network',
          userMessage: 'ElevenLabs took too long to respond. Try again.',
          details: err.message,
        });
        if (attempt < READ_RETRY_DELAYS_MS.length && !opts.signal?.aborted) {
          await sleepFn(READ_RETRY_DELAYS_MS[attempt], opts.signal);
          continue;
        }
        throw timeoutErr;
      }
      const info = classifyElevenLabsNetworkError(err, {
        isOffline: isBrowserOffline(),
        apiKey: secretForScrub,
      });
      if (info.kind === 'abort') {
        throw new ConnectionError(info);
      }
      if (
        (info.kind === 'network' || info.kind === 'cors') &&
        attempt < READ_RETRY_DELAYS_MS.length &&
        !isBrowserOffline() &&
        !opts.signal?.aborted
      ) {
        await sleepFn(READ_RETRY_DELAYS_MS[attempt], opts.signal);
        continue;
      }
      throw new ConnectionError(info);
    }
  }

  throw new ConnectionError({
    kind: 'unknown',
    userMessage: 'Could not reach ElevenLabs.',
    details: 'Exhausted read retries',
  });
}

export async function listModels(
  creds: ElevenCredentials | string,
  opts: ApiFetchOptions = {}
): Promise<ElevenLabsModelInfo[]> {
  const raw = await fetchElevenReadOnlyJson<unknown>('/v1/models', creds, opts);
  const arr = Array.isArray(raw)
    ? raw
    : raw && typeof raw === 'object' && Array.isArray((raw as { models?: unknown }).models)
      ? (raw as { models: unknown[] }).models
      : [];

  return arr
    .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object'))
    .map((m) => ({
      model_id: typeof m.model_id === 'string' ? m.model_id : '',
      name: typeof m.name === 'string' ? m.name : undefined,
      can_do_text_to_speech: Boolean(m.can_do_text_to_speech),
      maximum_text_length_per_request:
        typeof m.maximum_text_length_per_request === 'number'
          ? m.maximum_text_length_per_request
          : undefined,
      languages: Array.isArray(m.languages)
        ? m.languages
            .filter((l): l is Record<string, unknown> => Boolean(l && typeof l === 'object'))
            .map((l) => ({
              language_id: typeof l.language_id === 'string' ? l.language_id : '',
              name: typeof l.name === 'string' ? l.name : undefined,
            }))
            .filter((l) => l.language_id.length > 0)
        : [],
    }))
    .filter((m) => m.model_id.length > 0);
}

function mapVoiceRow(v: Record<string, unknown>): ElevenLabsVoiceSummary | null {
  const voiceId = typeof v.voice_id === 'string' ? v.voice_id : '';
  if (!voiceId) return null;
  const labels: Record<string, string> = {};
  if (v.labels && typeof v.labels === 'object' && !Array.isArray(v.labels)) {
    for (const [k, val] of Object.entries(v.labels as Record<string, unknown>)) {
      if (typeof val === 'string' && val.trim()) {
        labels[k] = val.trim();
      }
    }
  }
  return {
    voice_id: voiceId,
    name: typeof v.name === 'string' && v.name.trim() ? v.name.trim() : voiceId,
    category: typeof v.category === 'string' ? v.category : undefined,
    preview_url: typeof v.preview_url === 'string' ? v.preview_url : undefined,
    labels: Object.keys(labels).length > 0 ? labels : undefined,
  };
}

export async function listVoices(
  creds: ElevenCredentials | string,
  opts: ApiFetchOptions = {}
): Promise<ElevenLabsVoiceSummary[]> {
  const voices: ElevenLabsVoiceSummary[] = [];
  const seen = new Set<string>();
  let nextToken: string | undefined;

  for (let page = 0; page < 3; page += 1) {
    const qs = nextToken
      ? `/v2/voices?page_size=100&next_page_token=${encodeURIComponent(nextToken)}`
      : '/v2/voices?page_size=100';
    const raw = await fetchElevenReadOnlyJson<Record<string, unknown>>(qs, creds, opts);
    const list = Array.isArray(raw?.voices) ? raw.voices : [];
    for (const item of list) {
      if (!item || typeof item !== 'object') continue;
      const mapped = mapVoiceRow(item as Record<string, unknown>);
      if (mapped && !seen.has(mapped.voice_id)) {
        seen.add(mapped.voice_id);
        voices.push(mapped);
      }
    }
    const hasMore = Boolean(raw?.has_more);
    const token = typeof raw?.next_page_token === 'string' ? raw.next_page_token : undefined;
    if (!hasMore || !token) break;
    nextToken = token;
  }

  return voices;
}

/**
 * Validates ElevenLabs credentials (API key or OAuth Bearer token) using free
 * read-only endpoints only (`GET /v1/models` and `GET /v2/voices`). Never runs a paid TTS request.
 */
export async function validateElevenLabsKey(
  creds: ElevenCredentials | string,
  opts: ApiFetchOptions = {}
): Promise<ValidateKeyResult> {
  const normalized = normalizeCredentials(creds);
  try {
    const [models, voices] = await Promise.all([
      listModels(normalized, opts),
      listVoices(normalized, opts),
    ]);
    return { ok: true, models, voices };
  } catch (err) {
    const ce =
      err instanceof ConnectionError
        ? err
        : new ConnectionError(
            classifyElevenLabsNetworkError(err, {
              isOffline: isBrowserOffline(),
              apiKey: extractCredentialSecret(normalized),
            })
          );
    return { ok: false, models: [], voices: [], error: ce };
  }
}

export const validateElevenLabsCredentials = validateElevenLabsKey;

export function decodeBase64ToAudioBlob(
  audioBase64: string,
  mime = 'audio/mpeg'
): Blob {
  const cleaned = audioBase64.replace(/\s+/g, '');
  const binary = atob(cleaned);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new Blob([bytes], { type: mime });
}

function parseAlignmentObject(raw: unknown): ElevenCharAlignment | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  if (
    !Array.isArray(obj.characters) ||
    !Array.isArray(obj.character_start_times_seconds) ||
    !Array.isArray(obj.character_end_times_seconds)
  ) {
    return null;
  }
  return {
    characters: obj.characters as string[],
    character_start_times_seconds: obj.character_start_times_seconds as number[],
    character_end_times_seconds: obj.character_end_times_seconds as number[],
  };
}

/**
 * Generates voice audio + character timestamps from ElevenLabs.
 * Never retries automatically after sending so credits are never double-billed,
 * except for a single retry strictly after HTTP 401 on an OAuth token refresh.
 */
export async function textToSpeechWithTimestamps(
  credsInput: ElevenCredentials | string,
  req: TtsWithTimestampsRequest,
  opts: ApiFetchOptions = {}
): Promise<TtsWithTimestampsResult> {
  const fetchFn = opts.fetchFn ?? fetch;
  let activeCreds = normalizeCredentials(credsInput);
  const outputFormat = req.outputFormat || 'mp3_44100_128';
  const url = `${ELEVENLABS_API_BASE_URL}/v1/text-to-speech/${encodeURIComponent(
    req.voiceId
  )}/with-timestamps?output_format=${encodeURIComponent(outputFormat)}`;

  const speed = clampVoiceSpeed(req.speed);
  const body: Record<string, unknown> = {
    text: req.text,
    model_id: req.modelId,
  };
  if (req.languageCode) {
    body.language_code = req.languageCode;
  }
  if (speed !== 1 && supportsSpeedControl(req.modelId)) {
    body.voice_settings = { speed };
  }

  const timeoutMs = opts.timeoutMs ?? DEFAULT_TTS_TIMEOUT_MS;
  let didRefreshAfter401 = false;

  for (let attempt = 0; attempt < 2; attempt += 1) {
    const secretForScrub = extractCredentialSecret(activeCreds);

    try {
      const { response: res, text: bodyText } = await fetchTextWithTimeout(
        fetchFn,
        url,
        {
          method: 'POST',
          headers: {
            ...buildAuthHeaders(activeCreds),
            'Content-Type': 'application/json',
            Accept: 'application/json',
          },
          body: JSON.stringify(body),
        },
        {
          timeoutMs,
          maxMs: timeoutMs,
          maxBytes: MAX_TTS_RESPONSE_BYTES,
          outerSignal: opts.signal,
          setTimeoutFn: opts.setTimeoutFn,
          clearTimeoutFn: opts.clearTimeoutFn,
        }
      );

      if (!res.ok) {
        // Strictly one refresh + retry only on HTTP 401 before any audio response
        if (
          res.status === 401 &&
          activeCreds.method === 'oauth' &&
          !didRefreshAfter401 &&
          opts.onUnauthorizedRefresh &&
          !opts.signal?.aborted
        ) {
          didRefreshAfter401 = true;
          const refreshed = await opts.onUnauthorizedRefresh();
          if (refreshed) {
            activeCreds = normalizeCredentials(refreshed);
            continue;
          }
        }

        const retryAfterMs = parseRetryAfterHeaderMs(res.headers.get('retry-after'));
        throw new ConnectionError(
          classifyElevenLabsHttpError({
            status: res.status,
            bodyText,
            retryAfterMs,
            apiKey: secretForScrub,
          })
        );
      }

      const data = JSON.parse(bodyText) as Record<string, unknown>;
      const audioBase64 = typeof data?.audio_base64 === 'string' ? data.audio_base64 : '';
      if (!audioBase64) {
        throw new ConnectionError({
          kind: 'invalid_request',
          userMessage: 'ElevenLabs returned an empty audio response.',
          details: 'Missing audio_base64 in /with-timestamps response',
        });
      }

      const mime = outputFormat.startsWith('pcm')
        ? 'audio/wav'
        : outputFormat.startsWith('ulaw')
          ? 'audio/basic'
          : 'audio/mpeg';
      const audioBlob = decodeBase64ToAudioBlob(audioBase64, mime);

      return {
        audioBlob,
        mime,
        alignment: parseAlignmentObject(data.alignment),
        normalizedAlignment: parseAlignmentObject(data.normalized_alignment),
      };
    } catch (err) {
      if (err instanceof ConnectionError) {
        throw err;
      }
      if (err instanceof NetTimeoutError) {
        throw new ConnectionError({
          kind: 'network',
          userMessage: 'Voice generation timed out. Check your connection and try again.',
          details: err.message,
        });
      }
      throw new ConnectionError(
        classifyElevenLabsNetworkError(err, {
          isOffline: isBrowserOffline(),
          apiKey: secretForScrub,
        })
      );
    }
  }

  throw new ConnectionError({
    kind: 'auth',
    userMessage: 'Your ElevenLabs sign-in expired — sign in again.',
    details: 'Refresh failed after 401',
  });
}
