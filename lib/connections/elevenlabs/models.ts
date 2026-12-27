import { ELEVENLABS_DEFAULT_MAX_CHARS } from '../config';
import { getLanguageLabel, normalizeLangCode } from './language';

export interface ElevenLabsModelLanguage {
  language_id: string;
  name?: string;
}

export interface ElevenLabsModelInfo {
  model_id: string;
  name?: string;
  can_do_text_to_speech?: boolean;
  maximum_text_length_per_request?: number;
  languages?: readonly ElevenLabsModelLanguage[];
}

export interface PickTtsModelSuccess {
  ok: true;
  modelId: string;
  modelName: string;
  maxChars: number;
  supportsSpeed: boolean;
}

export interface PickTtsModelFailure {
  ok: false;
  reason: 'no_tts_models' | 'no_model_for_language';
  languageCode: string;
  message: string;
}

export type PickTtsModelResult = PickTtsModelSuccess | PickTtsModelFailure;

export function isV3OrV4ModelId(modelId: string): boolean {
  const id = modelId.trim().toLowerCase();
  return /^eleven_v[34](?:$|[._-])/.test(id) || /_v[34](?:$|[._-])/.test(id);
}

/**
 * ElevenLabs v3 currently ignores or restricts `voice_settings.speed`.
 * Multilingual v2, Flash v2.5, Turbo v2.5, etc. support `voice_settings.speed` (0.7–1.2).
 */
export function supportsSpeedControl(modelId: string): boolean {
  const id = modelId.trim().toLowerCase();
  if (!id) return false;
  if (/^eleven_v3(?:$|[._-])/.test(id)) return false;
  return true;
}

function modelSupportsLanguage(
  model: ElevenLabsModelInfo,
  primaryLang: string
): boolean {
  if (!Array.isArray(model.languages) || model.languages.length === 0) {
    return false;
  }
  return model.languages.some(
    (entry) => normalizeLangCode(entry.language_id) === primaryLang
  );
}

function modelPriorityScore(modelId: string): number {
  const id = modelId.trim().toLowerCase();
  if (/^eleven_v4(?:$|[._-])/.test(id)) return 100;
  if (/^eleven_v3(?:$|[._-])/.test(id)) return 95;
  if (isV3OrV4ModelId(id)) return 90;
  if (id === 'eleven_multilingual_v2') return 80;
  if (id.includes('multilingual_v2')) return 75;
  if (id === 'eleven_flash_v2_5' || id === 'eleven_turbo_v2_5') return 65;
  if (id.includes('flash') || id.includes('turbo')) return 55;
  if (id.includes('monolingual') || id === 'eleven_english_sts_v2') return 30;
  return 40;
}

function resolveMaxChars(model: ElevenLabsModelInfo): number {
  const raw = model.maximum_text_length_per_request;
  if (typeof raw === 'number' && Number.isFinite(raw) && raw >= 100) {
    return Math.min(raw, ELEVENLABS_DEFAULT_MAX_CHARS);
  }
  return ELEVENLABS_DEFAULT_MAX_CHARS;
}

/**
 * Selects the best ElevenLabs TTS model strictly from the live `/v1/models` list.
 * Never hard-codes a model that isn't returned with `can_do_text_to_speech: true`
 * and matching language support. Bengali (`bn`) strictly requires a v3/v4 family model.
 */
export function pickTtsModel(input: {
  models: readonly ElevenLabsModelInfo[];
  languageCode: string;
}): PickTtsModelResult {
  const primary = normalizeLangCode(input.languageCode) || 'en';
  const ttsModels = input.models.filter((m) => m.can_do_text_to_speech === true);

  if (ttsModels.length === 0) {
    return {
      ok: false,
      reason: 'no_tts_models',
      languageCode: primary,
      message: 'No text-to-speech models were returned for this ElevenLabs key.',
    };
  }

  let candidates = ttsModels.filter((m) => modelSupportsLanguage(m, primary));

  if (primary === 'bn') {
    candidates = candidates.filter((m) => isV3OrV4ModelId(m.model_id));
  }

  if (candidates.length === 0) {
    const label = getLanguageLabel(primary);
    return {
      ok: false,
      reason: 'no_model_for_language',
      languageCode: primary,
      message:
        primary === 'bn'
          ? "Your ElevenLabs account doesn't have an Eleven v3/v4 model that supports Bengali yet."
          : `Your ElevenLabs account doesn't have a model that supports ${label} yet.`,
    };
  }

  const ranked = [...candidates].sort((a, b) => {
    const diff = modelPriorityScore(b.model_id) - modelPriorityScore(a.model_id);
    if (diff !== 0) return diff;
    return a.model_id.localeCompare(b.model_id);
  });

  const chosen = ranked[0];
  return {
    ok: true,
    modelId: chosen.model_id,
    modelName: (chosen.name || chosen.model_id).trim(),
    maxChars: resolveMaxChars(chosen),
    supportsSpeed: supportsSpeedControl(chosen.model_id),
  };
}
