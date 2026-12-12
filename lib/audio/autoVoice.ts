import type { ContentInputMode, GeminiModel, ProjectMode } from '@/lib/types';
import {
  getAudioKeyForProject,
  loadProjectAudioSettings,
  loadTtsCacheEntry,
  notifyProjectAudioChange,
  type ProjectAudioSettings,
  resolveAiVoiceEnabled,
  saveProjectAudioSettings,
  type VoiceFailureReason,
} from './audioStore';
import { decodeAudioBlobDuration } from './mixer';
import {
  computeTtsCacheKey,
  discoverTtsModels,
  generateGeminiTtsAudio,
  TtsQuotaError,
} from './tts';

export interface AutoVoiceDecisionInput {
  autoVoiceOnCreate: boolean;
  voiceSource: 'ai' | 'upload' | null;
  hasUploadedVoiceBytes?: boolean;
  narrationText: string;
  hasTtsModel: boolean;
  hasExistingVoiceForCurrentSettings: boolean;
  hasCachedTtsAudio?: boolean;
}

export type AutoVoiceDecisionReason =
  | 'auto_disabled'
  | 'upload_source'
  | 'empty_narration'
  | 'already_has_voice'
  | 'use_cached_tts'
  | 'no_tts_model'
  | 'generate_tts';

export interface AutoVoiceDecision {
  shouldAttachVoice: boolean;
  shouldCallTtsApi: boolean;
  reason: AutoVoiceDecisionReason;
}

export type AutoVoiceResult =
  | { status: 'generated'; durationSec: number }
  | { status: 'reused_cache'; durationSec: number }
  | { status: 'already_ready' }
  | { status: 'skipped_disabled' }
  | { status: 'skipped_upload' }
  | { status: 'skipped_empty' }
  | { status: 'skipped_no_tts_model' }
  | { status: 'cancelled' }
  | {
      status: 'error';
      errorMessage: string;
      isQuotaError: boolean;
      reason?: VoiceFailureReason;
    };

export function classifyVoiceFailureReason(
  errOrMessage: unknown,
  isQuotaError = false
): VoiceFailureReason {
  if (isQuotaError) return 'quota';
  const msg = (
    errOrMessage instanceof Error
      ? errOrMessage.message
      : typeof errOrMessage === 'string'
        ? errOrMessage
        : String(errOrMessage ?? '')
  ).toLowerCase();

  if (
    msg.includes('quota') ||
    msg.includes('rate limit') ||
    msg.includes('429') ||
    msg.includes('resource_exhausted')
  ) {
    return 'quota';
  }
  if (
    msg.includes('no gemini tts model') ||
    msg.includes('no tts model') ||
    msg.includes('tts model') ||
    msg.includes('loaded models')
  ) {
    return 'no_tts_model';
  }
  if (
    msg.includes('api key') ||
    msg.includes('missing key') ||
    msg.includes('unauthorized') ||
    msg.includes('401') ||
    msg.includes('403')
  ) {
    return 'missing_key';
  }
  if (
    msg.includes('network') ||
    msg.includes('fetch') ||
    msg.includes('timeout') ||
    msg.includes('timed out') ||
    msg.includes('offline') ||
    msg.includes('unavailable') ||
    msg.includes('503') ||
    msg.includes('502') ||
    msg.includes('504') ||
    msg.includes('500')
  ) {
    return 'network';
  }
  return 'unknown';
}

export function formatVoiceFailureReasonLabel(reason?: VoiceFailureReason): string {
  switch (reason) {
    case 'missing_key':
      return 'Missing API key';
    case 'no_tts_model':
      return 'No TTS model';
    case 'quota':
      return 'Quota or rate limit';
    case 'network':
      return 'Network error';
    default:
      return 'Voice generation failed';
  }
}

/**
 * Resolves narration text consistently across Create auto-voice and AudioControlsPanel:
 * - Script mode: uses the user's script text
 * - Describe mode: joins generated scene narrations in order with a blank line between scenes
 */
export function resolveProjectNarrationText(params: {
  mode: ContentInputMode | ProjectMode;
  scriptText?: string;
  describeNarrations?: string[];
}): string {
  if (params.mode === 'script') {
    return (params.scriptText || '').trim();
  }
  if (!Array.isArray(params.describeNarrations) || params.describeNarrations.length === 0) {
    return '';
  }
  return params.describeNarrations
    .map((line) => line.trim())
    .filter(Boolean)
    .join('\n\n');
}

export function selectPreferredTtsModel(
  availableModels: GeminiModel[] = [],
  savedVoiceModel?: string
): string {
  const ttsModels = discoverTtsModels(availableModels);
  if (savedVoiceModel && ttsModels.some((m) => m.id === savedVoiceModel)) {
    return savedVoiceModel;
  }
  return ttsModels[0]?.id ?? '';
}

export function hasValidVoiceForSettings(
  audioSettings: ProjectAudioSettings,
  target: {
    text: string;
    voiceName: string;
    modelId: string;
    style?: string;
  }
): boolean {
  if (audioSettings.voiceSource !== 'ai') return false;
  if (!audioSettings.voiceBytes || audioSettings.voiceBytes.byteLength <= 44) return false;
  if (!audioSettings.voiceText?.trim() || !target.text.trim()) return false;

  const existingKey = computeTtsCacheKey({
    text: audioSettings.voiceText,
    voiceName: audioSettings.voiceName || 'Zephyr',
    modelId: audioSettings.voiceModel || target.modelId,
    style: audioSettings.voiceStyle || '',
  });
  const targetKey = computeTtsCacheKey({
    text: target.text,
    voiceName: target.voiceName,
    modelId: target.modelId,
    style: target.style || '',
  });
  return existingKey === targetKey;
}

/**
 * Pure decision helper determining whether Create should run AI TTS auto-generation,
 * reuse cached TTS WAV with 0 requests, or skip.
 */
export function shouldAutoGenerateVoice(
  input: AutoVoiceDecisionInput
): AutoVoiceDecision {
  if (!input.autoVoiceOnCreate) {
    return {
      shouldAttachVoice: false,
      shouldCallTtsApi: false,
      reason: 'auto_disabled',
    };
  }

  if (input.voiceSource === 'upload' && input.hasUploadedVoiceBytes !== false) {
    return {
      shouldAttachVoice: false,
      shouldCallTtsApi: false,
      reason: 'upload_source',
    };
  }

  if (!input.narrationText.trim()) {
    return {
      shouldAttachVoice: false,
      shouldCallTtsApi: false,
      reason: 'empty_narration',
    };
  }

  if (input.hasExistingVoiceForCurrentSettings) {
    return {
      shouldAttachVoice: false,
      shouldCallTtsApi: false,
      reason: 'already_has_voice',
    };
  }

  if (input.hasCachedTtsAudio) {
    return {
      shouldAttachVoice: true,
      shouldCallTtsApi: false,
      reason: 'use_cached_tts',
    };
  }

  if (!input.hasTtsModel) {
    return {
      shouldAttachVoice: false,
      shouldCallTtsApi: false,
      reason: 'no_tts_model',
    };
  }

  return {
    shouldAttachVoice: true,
    shouldCallTtsApi: true,
    reason: 'generate_tts',
  };
}

export async function runAutoVoiceForProject(params: {
  projectId?: string;
  mode: ContentInputMode | ProjectMode;
  scriptText?: string;
  describeNarrations?: string[];
  availableModels: GeminiModel[];
  autoVoiceOnCreate: boolean;
  isManualRetry?: boolean;
  signal?: AbortSignal;
  onStatus?: (message: string) => void;
}): Promise<AutoVoiceResult> {
  const audioKey = getAudioKeyForProject(params.projectId);
  const audioSettings = await loadProjectAudioSettings(audioKey);
  const narrationText = resolveProjectNarrationText({
    mode: params.mode,
    scriptText: params.scriptText,
    describeNarrations: params.describeNarrations,
  });

  const voiceModel = selectPreferredTtsModel(
    params.availableModels,
    audioSettings.voiceModel
  );
  const voiceName = audioSettings.voiceName || 'Zephyr';
  const voiceStyle = audioSettings.voiceStyle || '';

  const hasUploadedBytes = Boolean(
    audioSettings.voiceBytes && audioSettings.voiceBytes.byteLength > 0
  );

  const hasExisting =
    Boolean(voiceModel) &&
    hasValidVoiceForSettings(audioSettings, {
      text: narrationText,
      voiceName,
      modelId: voiceModel,
      style: voiceStyle,
    });

  let hasCached = false;
  if (!hasExisting && narrationText && voiceModel) {
    const cacheKey = computeTtsCacheKey({
      text: narrationText,
      voiceName,
      modelId: voiceModel,
      style: voiceStyle,
    });
    const entry = await loadTtsCacheEntry(cacheKey);
    hasCached = Boolean(entry && entry.wavBytes && entry.wavBytes.byteLength > 44);
  }

  const effectiveAutoVoice = params.isManualRetry
    ? true
    : resolveAiVoiceEnabled(audioSettings, params.autoVoiceOnCreate);

  const decision = shouldAutoGenerateVoice({
    autoVoiceOnCreate: effectiveAutoVoice,
    voiceSource: audioSettings.voiceSource,
    hasUploadedVoiceBytes: hasUploadedBytes,
    narrationText,
    hasTtsModel: Boolean(voiceModel),
    hasExistingVoiceForCurrentSettings: hasExisting,
    hasCachedTtsAudio: hasCached,
  });

  const clearStaleVoiceError = async (): Promise<void> => {
    if (!audioSettings.lastVoiceError && !audioSettings.lastVoiceErrorReason) {
      return;
    }
    await saveProjectAudioSettings({
      ...audioSettings,
      projectId: audioKey,
      lastVoiceError: undefined,
      lastVoiceErrorReason: undefined,
      updatedAt: new Date().toISOString(),
    });
  };

  const persistVoiceError = async (
    errorMessage: string,
    reason: VoiceFailureReason
  ): Promise<void> => {
    await saveProjectAudioSettings({
      ...audioSettings,
      projectId: audioKey,
      lastVoiceError: errorMessage,
      lastVoiceErrorReason: reason,
      updatedAt: new Date().toISOString(),
    });
  };

  if (!decision.shouldAttachVoice) {
    switch (decision.reason) {
      case 'auto_disabled':
        await clearStaleVoiceError();
        return { status: 'skipped_disabled' };
      case 'upload_source':
        await clearStaleVoiceError();
        return { status: 'skipped_upload' };
      case 'empty_narration':
        return { status: 'skipped_empty' };
      case 'already_has_voice':
        await clearStaleVoiceError();
        notifyProjectAudioChange(audioKey);
        return { status: 'already_ready' };
      case 'no_tts_model': {
        const noTtsMsg =
          'No Gemini TTS model found in loaded models. Refresh models in Settings or upload your own voice.';
        await persistVoiceError(noTtsMsg, 'no_tts_model');
        if (audioSettings.voiceSource === 'ai' || params.isManualRetry) {
          return {
            status: 'error',
            errorMessage: noTtsMsg,
            isQuotaError: false,
            reason: 'no_tts_model',
          };
        }
        return { status: 'skipped_no_tts_model' };
      }
    }
  }

  try {
    let apiKey = '';
    if (decision.shouldCallTtsApi) {
      const { loadEncryptedApiKey } = await import('@/lib/cryptoVault');
      apiKey = (await loadEncryptedApiKey()) || '';
      if (!apiKey) {
        const missingKeyMsg = 'Save your Gemini API key in Settings first.';
        await persistVoiceError(missingKeyMsg, 'missing_key');
        return {
          status: 'error',
          errorMessage: missingKeyMsg,
          isQuotaError: false,
          reason: 'missing_key',
        };
      }
    }

    params.onStatus?.(
      decision.shouldCallTtsApi
        ? 'Generating AI voice...'
        : 'Attaching voice from cache...'
    );

    const ttsRes = await generateGeminiTtsAudio({
      text: narrationText,
      modelId: voiceModel,
      voiceName,
      style: voiceStyle,
      apiKey,
      signal: params.signal,
      onStatus: params.onStatus,
      // Strictly ONE TTS request per Create; manual retry may wait/retry once
      maxQuotaRetries: params.isManualRetry ? 1 : 0,
    });

    const wavBlob = new Blob([ttsRes.bytes], { type: ttsRes.mimeType || 'audio/wav' });
    const decoded = await decodeAudioBlobDuration(wavBlob);

    await saveProjectAudioSettings({
      ...audioSettings,
      projectId: audioKey,
      aiVoiceEnabled: true,
      voiceSource: 'ai',
      voiceText: narrationText,
      voiceModel,
      voiceName,
      voiceStyle,
      voiceMimeType: ttsRes.mimeType || 'audio/wav',
      voiceFileName: undefined,
      voiceDurationSec: decoded.durationSec,
      voiceBytes: ttsRes.bytes,
      lastVoiceError: undefined,
      lastVoiceErrorReason: undefined,
      updatedAt: new Date().toISOString(),
    });
    notifyProjectAudioChange(audioKey);

    return {
      status: ttsRes.cached ? 'reused_cache' : 'generated',
      durationSec: decoded.durationSec,
    };
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      return { status: 'cancelled' };
    }
    const isQuotaError = err instanceof TtsQuotaError;
    const errorMessage =
      err instanceof Error
        ? err.message
        : 'Could not generate AI voice. Please try again.';
    const reason = classifyVoiceFailureReason(err, isQuotaError);
    await persistVoiceError(errorMessage, reason);
    return {
      status: 'error',
      errorMessage,
      isQuotaError,
      reason,
    };
  }
}
