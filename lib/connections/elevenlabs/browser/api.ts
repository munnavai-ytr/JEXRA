import { parseRetryAfterHeaderMs } from '@/lib/ai/errorParse';
import type { ElevenCharAlignment } from '@/lib/engine/voice/charAlign';
import { ELEVENLABS_API_BASE_URL } from '../../config';
import { clampVoiceSpeed } from '../cost';
import {
  classifyElevenLabsHttpError,
  classifyElevenLabsNetworkError,
  ConnectionError,
} from '../errors';
import { supportsSpeedControl, type ElevenLabsModelInfo } from '../models';

export interface ElevenLabsVoiceSummary {
  voice_id: string;
  name: string;
  category?: string;
  preview_url?: string;
  labels?: Record<string, string>;
}

export interface ApiFetchOptions {
  signal?: AbortSignal;
  timeoutMs?: number;
  fetchFn?: typeof fetch;
  sleep?: (ms: number, signal?: AbortSignal) => Promise<void>;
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

function defaultSleep(ms: number, signal?: AbortSignal): Promise<void> {
  if (signal?.aborted) {
    return Promise.reject(new ConnectionError({
      kind: 'abort',
      userMessage: 'Canceled.',
      details: 'Aborted before retry wait.',
    }));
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

function createTimeoutSignal(
  outerSignal?: AbortSignal,
  timeoutMs = 25_000
): { signal: AbortSignal; cleanup: () => void; didTimeout: () => boolean } {
  const controller = new AbortController();
  let timedOut = false;

  const onOuterAbort = () => controller.abort();
  if (outerSignal) {
    if (outerSignal.aborted) {
      controller.abort();
    } else {
      outerSignal.addEventListener('abort', onOuterAbort, { once: true });
    }
  }

  const timer =
    timeoutMs > 0
      ? setTimeout(() => {
          timedOut = true;
          controller.abort();
        }, timeoutMs)
      : null;

  return {
    signal: controller.signal,
    didTimeout: () => timedOut,
    cleanup: () => {
      if (timer !== null) clearTimeout(timer);
      outerSignal?.removeEventListener('abort', onOuterAbort);
    },
  };
}

function isBrowserOffline(): boolean {
  return typeof navigator !== 'undefined' && navigator.onLine === false;
}

async function fetchElevenReadOnlyJson<T>(
  path: string,
  apiKey: string,
  opts: ApiFetchOptions = {}
): Promise<T> {
  const fetchFn = opts.fetchFn ?? fetch;
  const sleepFn = opts.sleep ?? defaultSleep;
  const trimmedKey = apiKey.trim();
  const url = `${ELEVENLABS_API_BASE_URL}${path}`;

  for (let attempt = 0; attempt <= READ_RETRY_DELAYS_MS.length; attempt += 1) {
    const { signal, cleanup, didTimeout } = createTimeoutSignal(
      opts.signal,
      opts.timeoutMs ?? 20_000
    );

    try {
      const res = await fetchFn(url, {
        method: 'GET',
        headers: {
          'xi-api-key': trimmedKey,
          Accept: 'application/json',
        },
        signal,
      });

      if (!res.ok) {
        const bodyText = await res.text().catch(() => '');
        const retryAfterMs = parseRetryAfterHeaderMs(res.headers.get('retry-after'));
        const info = classifyElevenLabsHttpError({
          status: res.status,
          bodyText,
          retryAfterMs,
          apiKey: trimmedKey,
        });

        const retryable = info.kind === 'rate' || info.kind === 'server';
        if (retryable && attempt < READ_RETRY_DELAYS_MS.length && !opts.signal?.aborted) {
          const waitMs =
            info.retryAfterMs !== undefined && info.retryAfterMs <= 10_000
              ? info.retryAfterMs
              : READ_RETRY_DELAYS_MS[attempt];
          cleanup();
          await sleepFn(waitMs, opts.signal);
          continue;
        }
        throw new ConnectionError(info);
      }

      const data = (await res.json()) as T;
      return data;
    } catch (err) {
      if (err instanceof ConnectionError) {
        throw err;
      }
      if (didTimeout()) {
        const timeoutErr = new ConnectionError({
          kind: 'network',
          userMessage: 'ElevenLabs took too long to respond. Try again.',
          details: 'Request timed out',
        });
        if (attempt < READ_RETRY_DELAYS_MS.length && !opts.signal?.aborted) {
          cleanup();
          await sleepFn(READ_RETRY_DELAYS_MS[attempt], opts.signal);
          continue;
        }
        throw timeoutErr;
      }
      const info = classifyElevenLabsNetworkError(err, {
        isOffline: isBrowserOffline(),
        apiKey: trimmedKey,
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
        cleanup();
        await sleepFn(READ_RETRY_DELAYS_MS[attempt], opts.signal);
        continue;
      }
      throw new ConnectionError(info);
    } finally {
      cleanup();
    }
  }

  throw new ConnectionError({
    kind: 'unknown',
    userMessage: 'Could not reach ElevenLabs.',
    details: 'Exhausted read retries',
  });
}

export async function listModels(
  apiKey: string,
  opts: ApiFetchOptions = {}
): Promise<ElevenLabsModelInfo[]> {
  const raw = await fetchElevenReadOnlyJson<unknown>('/v1/models', apiKey, opts);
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
  apiKey: string,
  opts: ApiFetchOptions = {}
): Promise<ElevenLabsVoiceSummary[]> {
  const voices: ElevenLabsVoiceSummary[] = [];
  const seen = new Set<string>();
  let nextToken: string | undefined;

  for (let page = 0; page < 3; page += 1) {
    const qs = nextToken
      ? `/v2/voices?page_size=100&next_page_token=${encodeURIComponent(nextToken)}`
      : '/v2/voices?page_size=100';
    const raw = await fetchElevenReadOnlyJson<Record<string, unknown>>(qs, apiKey, opts);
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
 * Validates an ElevenLabs key using free read-only endpoints only
 * (`GET /v1/models` and `GET /v2/voices`). Never runs a paid TTS request.
 */
export async function validateElevenLabsKey(
  apiKey: string,
  opts: ApiFetchOptions = {}
): Promise<ValidateKeyResult> {
  try {
    const [models, voices] = await Promise.all([
      listModels(apiKey, opts),
      listVoices(apiKey, opts),
    ]);
    return { ok: true, models, voices };
  } catch (err) {
    const ce =
      err instanceof ConnectionError
        ? err
        : new ConnectionError(
            classifyElevenLabsNetworkError(err, {
              isOffline: isBrowserOffline(),
              apiKey,
            })
          );
    return { ok: false, models: [], voices: [], error: ce };
  }
}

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
 * Never retries automatically after sending so credits are never double-billed.
 */
export async function textToSpeechWithTimestamps(
  apiKey: string,
  req: TtsWithTimestampsRequest,
  opts: ApiFetchOptions = {}
): Promise<TtsWithTimestampsResult> {
  const fetchFn = opts.fetchFn ?? fetch;
  const trimmedKey = apiKey.trim();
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

  const { signal, cleanup, didTimeout } = createTimeoutSignal(
    opts.signal,
    opts.timeoutMs ?? 60_000
  );

  try {
    const res = await fetchFn(url, {
      method: 'POST',
      headers: {
        'xi-api-key': trimmedKey,
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify(body),
      signal,
    });

    if (!res.ok) {
      const bodyText = await res.text().catch(() => '');
      const retryAfterMs = parseRetryAfterHeaderMs(res.headers.get('retry-after'));
      throw new ConnectionError(
        classifyElevenLabsHttpError({
          status: res.status,
          bodyText,
          retryAfterMs,
          apiKey: trimmedKey,
        })
      );
    }

    const data = (await res.json()) as Record<string, unknown>;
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
    if (didTimeout()) {
      throw new ConnectionError({
        kind: 'network',
        userMessage: 'Voice generation timed out. Check your connection and try again.',
        details: 'TTS request timed out',
      });
    }
    throw new ConnectionError(
      classifyElevenLabsNetworkError(err, {
        isOffline: isBrowserOffline(),
        apiKey: trimmedKey,
      })
    );
  } finally {
    cleanup();
  }
}
