import type { GeminiModel } from '@/lib/types';
import {
  loadTtsCacheEntry,
  loadVoicePreviewCacheEntry,
  saveTtsCacheEntry,
  saveVoicePreviewCacheEntry,
} from './audioStore';
import { fnv1a32 } from './sfx';
import { base64ToUint8Array, ensureWavAudioBytes } from './wav';

const GEMINI_API_BASE = 'https://generativelanguage.googleapis.com/v1beta';

export const MAX_VOICE_UPLOAD_BYTES = 25 * 1024 * 1024; // 25 MB

export const PREBUILT_GEMINI_VOICES = [
  'Zephyr',
  'Puck',
  'Charon',
  'Kore',
  'Fenrir',
  'Leda',
  'Orus',
  'Aoede',
  'Callirrhoe',
  'Autonoe',
  'Enceladus',
  'Iapetus',
  'Umbriel',
  'Algieba',
  'Despina',
  'Erinome',
  'Algenib',
  'Rasalgethi',
  'Laomedeia',
  'Achernar',
  'Alnilam',
  'Schedar',
  'Gacrux',
  'Pulcherrima',
  'Achird',
  'Zubenelgenubi',
  'Vindemiatrix',
  'Sadachbia',
  'Sadaltager',
  'Sulafat',
] as const;

export type PrebuiltGeminiVoice = (typeof PREBUILT_GEMINI_VOICES)[number];

export class TtsQuotaError extends Error {
  retryAfterMs: number;
  status: number;

  constructor(message: string, status = 429, retryAfterMs = 15000) {
    super(message);
    this.name = 'TtsQuotaError';
    this.status = status;
    this.retryAfterMs = retryAfterMs;
  }
}

function parseVersionScore(modelId: string): number {
  const m = /(\d+)\.(\d+)/.exec(modelId);
  if (m) {
    return Number.parseInt(m[1], 10) * 100 + Number.parseInt(m[2], 10);
  }
  const single = /(\d+)/.exec(modelId);
  return single ? Number.parseInt(single[1], 10) * 100 : 0;
}

/**
 * Dynamically discovers Gemini TTS models from `availableModels`
 * (id/name/displayName containing `"tts"` case-insensitively),
 * prioritizing newest non-preview models first.
 */
export function discoverTtsModels(availableModels: GeminiModel[] = []): GeminiModel[] {
  const matches = availableModels.filter((m) => {
    const haystack = `${m.id} ${m.name} ${m.displayName}`.toLowerCase();
    return haystack.includes('tts');
  });

  return [...matches].sort((a, b) => {
    const aPreview = /preview|exp/i.test(a.id) ? 1 : 0;
    const bPreview = /preview|exp/i.test(b.id) ? 1 : 0;
    if (aPreview !== bPreview) return aPreview - bPreview;

    const aVer = parseVersionScore(a.id);
    const bVer = parseVersionScore(b.id);
    if (aVer !== bVer) return bVer - aVer;

    const aPro = /pro/i.test(a.id) ? 0 : 1;
    const bPro = /pro/i.test(b.id) ? 0 : 1;
    if (aPro !== bPro) return bPro - aPro; // flash slightly preferred for speed, or tiebreak deterministically

    return b.id.localeCompare(a.id);
  });
}

export function computeTtsCacheKey(params: {
  text: string;
  voiceName: string;
  modelId: string;
  style?: string;
}): string {
  const normalizedText = params.text.trim();
  const normalizedVoice = params.voiceName.trim();
  const normalizedModel = params.modelId.replace(/^models\//, '').trim();
  const normalizedStyle = (params.style || '').trim();
  const combined = `${normalizedModel}\n::${normalizedVoice}\n::${normalizedStyle}\n::${normalizedText}`;
  const h1 = fnv1a32(combined).toString(16).padStart(8, '0');
  const h2 = fnv1a32(combined.split('').reverse().join('')).toString(16).padStart(8, '0');
  return `tts_${h1}_${h2}_${normalizedText.length}`;
}

export function getVoicePreviewPhrase(voiceName: string): string {
  const cleanVoice = voiceName.trim() || 'Zephyr';
  return `Hello, I am ${cleanVoice}. Here is a quick preview of my voice for your video.`;
}

export function computeVoicePreviewCacheKey(params: {
  voiceName: string;
  modelId: string;
}): string {
  const normalizedVoice = params.voiceName.trim();
  const normalizedModel = params.modelId.replace(/^models\//, '').trim();
  return `preview_v1::${normalizedModel}::${normalizedVoice}`;
}

export function parseRetryDelayMs(
  status: number,
  headers: Headers | null,
  bodyText: string
): number {
  const retryHeader = headers?.get('retry-after');
  if (retryHeader) {
    const num = Number.parseFloat(retryHeader);
    if (Number.isFinite(num) && num > 0) {
      return Math.max(1500, Math.min(45000, Math.round(num * 1000)));
    }
  }

  const rpcMatch = /"retryDelay"\s*:\s*"(\d+(?:\.\d+)?)s"/i.exec(bodyText);
  if (rpcMatch) {
    const sec = Number.parseFloat(rpcMatch[1]);
    if (Number.isFinite(sec) && sec > 0) {
      return Math.max(1500, Math.min(45000, Math.round(sec * 1000)));
    }
  }

  const msgMatch = /(?:retry|wait)\s+(?:in\s+)?(\d+(?:\.\d+)?)\s*(?:s|sec|seconds)/i.exec(bodyText);
  if (msgMatch) {
    const sec = Number.parseFloat(msgMatch[1]);
    if (Number.isFinite(sec) && sec > 0) {
      return Math.max(1500, Math.min(45000, Math.round(sec * 1000)));
    }
  }

  return status === 429 ? 12000 : 8000;
}

async function abortableSleep(ms: number, signal?: AbortSignal): Promise<void> {
  if (signal?.aborted) {
    throw new DOMException('Aborted', 'AbortError');
  }
  await new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(new DOMException('Aborted', 'AbortError'));
    };
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

function concatUint8Arrays(chunks: Uint8Array[]): Uint8Array {
  if (chunks.length === 1) return chunks[0];
  const total = chunks.reduce((acc, c) => acc + c.byteLength, 0);
  const out = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return out;
}

async function requestGeminiTtsWav(params: {
  cleanText: string;
  cleanModel: string;
  voiceName: string;
  cleanStyle: string;
  apiKey: string;
  signal?: AbortSignal;
  onStatus?: (msg: string) => void;
  maxQuotaRetries?: number;
  _fetch?: typeof fetch;
  _sleep?: (ms: number, signal?: AbortSignal) => Promise<void>;
}): Promise<{
  bytes: ArrayBuffer;
  mimeType: string;
}> {
  const cleanKey = params.apiKey.trim();
  if (!cleanKey) {
    throw new Error('Add your Gemini API key in Settings.');
  }

  const fetchImpl = params._fetch ?? fetch;
  const sleepImpl = params._sleep ?? abortableSleep;
  const url = `${GEMINI_API_BASE}/models/${encodeURIComponent(params.cleanModel)}:generateContent`;

  let useSpeechMetadata = Boolean(params.cleanStyle);
  const maxQuotaRetries = Math.max(0, Math.round(params.maxQuotaRetries ?? 1));
  let quotaRetriesUsed = 0;

  for (let attempt = 0; attempt < 3; attempt++) {
    if (params.signal?.aborted) {
      throw new DOMException('Aborted', 'AbortError');
    }

    const partText =
      !useSpeechMetadata && params.cleanStyle
        ? `[Style: ${params.cleanStyle}]\n${params.cleanText}`
        : params.cleanText;

    const requestBody = {
      contents: [
        {
          role: 'user',
          parts: [
            useSpeechMetadata && params.cleanStyle
              ? { text: partText, speechMetadata: { style: params.cleanStyle } }
              : { text: partText },
          ],
        },
      ],
      generationConfig: {
        responseModalities: ['AUDIO'],
        speechConfig: {
          voiceConfig: {
            prebuiltVoiceConfig: {
              voiceName: params.voiceName,
            },
          },
        },
      },
    };

    const res = await fetchImpl(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-goog-api-key': cleanKey,
      },
      body: JSON.stringify(requestBody),
      signal: params.signal,
    });

    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      const lowerErr = errText.toLowerCase();

      if (
        res.status === 400 &&
        useSpeechMetadata &&
        (lowerErr.includes('speechmetadata') || lowerErr.includes('speech_metadata'))
      ) {
        useSpeechMetadata = false;
        continue;
      }

      const isQuota =
        res.status === 429 ||
        lowerErr.includes('resource_exhausted') ||
        lowerErr.includes('quota');

      if (isQuota) {
        const waitMs = parseRetryDelayMs(res.status, res.headers, errText);
        if (quotaRetriesUsed < maxQuotaRetries) {
          quotaRetriesUsed += 1;
          const waitSec = Math.max(2, Math.round(waitMs / 1000));
          params.onStatus?.(
            `Free quota limit reached — retrying in ${waitSec}s...`
          );
          await sleepImpl(waitMs, params.signal);
          continue;
        }
        throw new TtsQuotaError(
          'AI voice quota exceeded. Wait a moment and try again, or upload your own voice.',
          res.status,
          waitMs
        );
      }

      if (res.status === 401 || res.status === 403) {
        throw new Error('Your Gemini API key was rejected. Check your key in Settings.');
      }

      let apiMsg = `TTS request failed (HTTP ${res.status})`;
      try {
        const parsedErr = JSON.parse(errText) as { error?: { message?: string } };
        if (parsedErr?.error?.message) {
          apiMsg = parsedErr.error.message;
        }
      } catch {
        // Keep HTTP fallback message
      }
      throw new Error(apiMsg);
    }

    const data = (await res.json()) as {
      candidates?: Array<{
        finishReason?: string;
        content?: {
          parts?: Array<{
            inlineData?: { mimeType?: string; data?: string };
          }>;
        };
      }>;
    };

    const parts = data.candidates?.[0]?.content?.parts ?? [];
    const audioParts = parts.filter((p) => p.inlineData?.data);
    if (audioParts.length === 0) {
      const finishReason = data.candidates?.[0]?.finishReason || 'UNKNOWN';
      throw new Error(
        finishReason === 'SAFETY'
          ? 'Voice generation was blocked by safety policies for this text.'
          : 'Model did not return any audio output. Please try again.'
      );
    }

    const firstMime = audioParts[0].inlineData?.mimeType || 'audio/L16;rate=24000';
    const decodedChunks = audioParts.map((p) => base64ToUint8Array(p.inlineData!.data!));
    const combinedRaw = concatUint8Arrays(decodedChunks);
    const wavReady = ensureWavAudioBytes(combinedRaw, firstMime);

    const exactBuf = new ArrayBuffer(wavReady.bytes.byteLength);
    new Uint8Array(exactBuf).set(wavReady.bytes);

    return {
      bytes: exactBuf,
      mimeType: wavReady.mimeType,
    };
  }

  throw new TtsQuotaError(
    'AI voice quota exceeded. Wait a moment and try again, or upload your own voice.'
  );
}

export async function generateGeminiTtsAudio(params: {
  text: string;
  modelId: string;
  voiceName: string;
  style?: string;
  apiKey: string;
  signal?: AbortSignal;
  onStatus?: (msg: string) => void;
  maxQuotaRetries?: number;
  _fetch?: typeof fetch;
  _sleep?: (ms: number, signal?: AbortSignal) => Promise<void>;
}): Promise<{
  bytes: ArrayBuffer;
  mimeType: string;
  cached: boolean;
}> {
  const cleanText = params.text.trim();
  if (!cleanText) {
    throw new Error('Enter narration text to generate a voice-over.');
  }
  const cleanModel = params.modelId.replace(/^models\//, '').trim();
  if (!cleanModel) {
    throw new Error('No TTS model selected.');
  }

  const cleanStyle = (params.style || '').trim();
  const cacheKey = computeTtsCacheKey({
    text: cleanText,
    voiceName: params.voiceName,
    modelId: cleanModel,
    style: cleanStyle,
  });

  const cachedEntry = await loadTtsCacheEntry(cacheKey);
  if (cachedEntry && cachedEntry.wavBytes && cachedEntry.wavBytes.byteLength > 44) {
    return {
      bytes: cachedEntry.wavBytes.slice(0),
      mimeType: cachedEntry.mimeType || 'audio/wav',
      cached: true,
    };
  }

  const synth = await requestGeminiTtsWav({
    cleanText,
    cleanModel,
    voiceName: params.voiceName,
    cleanStyle,
    apiKey: params.apiKey,
    signal: params.signal,
    onStatus: params.onStatus,
    maxQuotaRetries: params.maxQuotaRetries,
    _fetch: params._fetch,
    _sleep: params._sleep,
  });

  await saveTtsCacheEntry({
    cacheKey,
    textHash: cacheKey,
    voiceName: params.voiceName,
    modelId: cleanModel,
    style: cleanStyle,
    mimeType: synth.mimeType,
    wavBytes: synth.bytes.slice(0),
    createdAt: new Date().toISOString(),
  });

  return {
    bytes: synth.bytes,
    mimeType: synth.mimeType,
    cached: false,
  };
}

/**
 * Generates or retrieves a short deterministic preview sample for a Gemini voice character.
 * Uses a separate IndexedDB cache namespace (`voice_preview_cache`) so project narration
 * audio and narration cache are never overwritten.
 */
export async function generateGeminiVoicePreviewAudio(params: {
  voiceName: string;
  modelId: string;
  apiKey?: string;
  signal?: AbortSignal;
  _fetch?: typeof fetch;
  _sleep?: (ms: number, signal?: AbortSignal) => Promise<void>;
}): Promise<{
  bytes: ArrayBuffer;
  mimeType: string;
  cached: boolean;
  cacheKey: string;
}> {
  const cleanVoice = params.voiceName.trim() || 'Zephyr';
  const cleanModel = params.modelId.replace(/^models\//, '').trim();
  if (!cleanModel) {
    throw new Error('No TTS model selected.');
  }

  const cacheKey = computeVoicePreviewCacheKey({
    voiceName: cleanVoice,
    modelId: cleanModel,
  });

  const cachedEntry = await loadVoicePreviewCacheEntry(cacheKey);
  if (cachedEntry && cachedEntry.wavBytes && cachedEntry.wavBytes.byteLength > 44) {
    return {
      bytes: cachedEntry.wavBytes.slice(0),
      mimeType: cachedEntry.mimeType || 'audio/wav',
      cached: true,
      cacheKey,
    };
  }

  const synth = await requestGeminiTtsWav({
    cleanText: getVoicePreviewPhrase(cleanVoice),
    cleanModel,
    voiceName: cleanVoice,
    cleanStyle: '',
    apiKey: params.apiKey || '',
    signal: params.signal,
    maxQuotaRetries: 0,
    _fetch: params._fetch,
    _sleep: params._sleep,
  });

  await saveVoicePreviewCacheEntry({
    cacheKey,
    voiceName: cleanVoice,
    modelId: cleanModel,
    mimeType: synth.mimeType,
    wavBytes: synth.bytes.slice(0),
    createdAt: new Date().toISOString(),
  });

  return {
    bytes: synth.bytes,
    mimeType: synth.mimeType,
    cached: false,
    cacheKey,
  };
}
