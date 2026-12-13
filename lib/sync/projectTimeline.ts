import type { DetectedLanguage } from '@/lib/engine/analysis';
import { createWebAudioContext, decodeAudioBytes } from '@/lib/audio/mixer';
import {
  alignScript,
  analyzeVoice,
  buildScriptOnlyTimeline,
  splitScriptIntoSentences,
  type VoiceTimeline,
} from './voiceTimeline';

export function resolveTimelineSentences(params: {
  scriptText?: string;
  sentences?: string[];
}): string[] {
  const fromList = (params.sentences ?? []).map((s) => s.trim()).filter(Boolean);
  if (fromList.length > 0) return fromList;
  if (params.scriptText && params.scriptText.trim()) {
    return splitScriptIntoSentences(params.scriptText);
  }
  return [];
}

/**
 * Deterministically builds a `VoiceTimeline` from an already-decoded WebAudio `AudioBuffer`.
 */
export function buildTimelineFromAudioBuffer(params: {
  buffer: AudioBuffer;
  scriptText?: string;
  sentences?: string[];
}): VoiceTimeline {
  const analysis = analyzeVoice(params.buffer);
  const sentences = resolveTimelineSentences({
    scriptText: params.scriptText,
    sentences: params.sentences,
  });
  return alignScript(sentences, analysis.segments, analysis.duration, {
    pauses: analysis.pauses,
  });
}

/**
 * Decodes raw audio bytes (MP3/WAV/M4A/etc.) in the browser via WebAudio and returns
 * a deterministic `VoiceTimeline` aligned to the provided script or narration sentences.
 */
export async function buildTimelineFromAudioBytes(params: {
  bytes: ArrayBuffer;
  scriptText?: string;
  sentences?: string[];
}): Promise<VoiceTimeline | null> {
  if (typeof window === 'undefined' || !params.bytes || params.bytes.byteLength === 0) {
    return null;
  }
  const ctx = createWebAudioContext();
  if (!ctx) return null;
  try {
    const buffer = await decodeAudioBytes(ctx, params.bytes);
    return buildTimelineFromAudioBuffer({
      buffer,
      scriptText: params.scriptText,
      sentences: params.sentences,
    });
  } finally {
    void ctx.close().catch(() => undefined);
  }
}

export function buildScriptFallbackTimeline(params: {
  scriptText?: string;
  sentences?: string[];
  language?: DetectedLanguage;
  targetDuration?: number;
}): VoiceTimeline {
  const sentences = resolveTimelineSentences({
    scriptText: params.scriptText,
    sentences: params.sentences,
  });
  return buildScriptOnlyTimeline({
    text: params.scriptText,
    sentences,
    language: params.language,
    targetDuration: params.targetDuration,
  });
}
