import type { GeminiModel } from '@/lib/types';
import { loadTtsCacheEntry, saveTtsCacheEntry } from './audioStore';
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
    throw new Error('ভয়েস জেনারেট করার জন্য ন্যারেশন টেক্সট লিখুন।');
  }
  const cleanModel = params.modelId.replace(/^models\//, '').trim();
  if (!cleanModel) {
    throw new Error('কোনো TTS মডেল নির্বাচন করা হয়নি।');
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

  const cleanKey = params.apiKey.trim();
  if (!cleanKey) {
    throw new Error('সেটিংসে আপনার Gemini API কী যোগ করুন।');
  }

  const fetchImpl = params._fetch ?? fetch;
  const sleepImpl = params._sleep ?? abortableSleep;
  const url = `${GEMINI_API_BASE}/models/${encodeURIComponent(cleanModel)}:generateContent`;

  let useSpeechMetadata = Boolean(cleanStyle);
  const maxQuotaRetries = Math.max(0, Math.round(params.maxQuotaRetries ?? 1));
  let quotaRetriesUsed = 0;

  for (let attempt = 0; attempt < 3; attempt++) {
    if (params.signal?.aborted) {
      throw new DOMException('Aborted', 'AbortError');
    }

    const partText =
      !useSpeechMetadata && cleanStyle
        ? `[Style: ${cleanStyle}]\n${cleanText}`
        : cleanText;

    const requestBody = {
      contents: [
        {
          role: 'user',
          parts: [
            useSpeechMetadata && cleanStyle
              ? { text: partText, speechMetadata: { style: cleanStyle } }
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
            `ফ্রি সীমা পূর্ণ হয়েছে — ${waitSec} সেকেন্ড অপেক্ষা করে আবার চেষ্টা করা হচ্ছে...`
          );
          await sleepImpl(waitMs, params.signal);
          continue;
        }
        throw new TtsQuotaError(
          'AI ভয়েসের অনুরোধ সীমা (Quota) অতিক্রম করেছে। কিছুক্ষণ অপেক্ষা করে আবার চেষ্টা করুন, অথবা নিজের ভয়েস আপলোড করুন।',
          res.status,
          waitMs
        );
      }

      if (res.status === 401 || res.status === 403) {
        throw new Error('আপনার Gemini API কী গ্রহণ করা হয়নি। সেটিংস থেকে কী পরীক্ষা করুন।');
      }

      let apiMsg = `TTS অনুরোধ ব্যর্থ হয়েছে (HTTP ${res.status})`;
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
          ? 'নিরাপত্তা নীতির কারণে এই লেখাটি থেকে ভয়েস তৈরি করা যায়নি।'
          : 'মডেল কোনো অডিও আউটপুট পাঠায়নি। অনুগ্রহ করে আবার চেষ্টা করুন।'
      );
    }

    const firstMime = audioParts[0].inlineData?.mimeType || 'audio/L16;rate=24000';
    const decodedChunks = audioParts.map((p) => base64ToUint8Array(p.inlineData!.data!));
    const combinedRaw = concatUint8Arrays(decodedChunks);
    const wavReady = ensureWavAudioBytes(combinedRaw, firstMime);

    const exactBuf = new ArrayBuffer(wavReady.bytes.byteLength);
    new Uint8Array(exactBuf).set(wavReady.bytes);

    await saveTtsCacheEntry({
      cacheKey,
      textHash: cacheKey,
      voiceName: params.voiceName,
      modelId: cleanModel,
      style: cleanStyle,
      mimeType: wavReady.mimeType,
      wavBytes: exactBuf.slice(0),
      createdAt: new Date().toISOString(),
    });

    return {
      bytes: exactBuf,
      mimeType: wavReady.mimeType,
      cached: false,
    };
  }

  throw new TtsQuotaError(
    'AI ভয়েসের অনুরোধ সীমা (Quota) অতিক্রম করেছে। কিছুক্ষণ অপেক্ষা করে আবার চেষ্টা করুন, অথবা নিজের ভয়েস আপলোড করুন।'
  );
}
