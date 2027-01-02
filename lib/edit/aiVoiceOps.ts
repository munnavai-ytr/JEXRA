import {
  clampFadeSec,
  SPEC_BOUNDS,
  updateVoiceFade,
  type VideoSpec,
  type VoiceTrack,
} from '@/lib/engine';

export type AiVoiceUpdateResult =
  | { ok: true; spec: VideoSpec; changed: boolean; label: string }
  | { ok: false; error: string };

export function clampAiVoiceGain(raw: number): number {
  if (typeof raw !== 'number' || !Number.isFinite(raw)) return 1;
  const clamped = Math.max(0, Math.min(SPEC_BOUNDS.voiceGainMax, raw));
  const rounded = Math.round(clamped * 100) / 100;
  return Object.is(rounded, -0) ? 0 : rounded;
}

export function applyAiVoiceVolume(
  spec: VideoSpec,
  input: { gain?: number; delta?: number }
): AiVoiceUpdateResult {
  const voice = spec.audio.voice;
  if (!voice) {
    return {
      ok: false,
      error: 'There is no voice track on this video yet.',
    };
  }

  if (input.gain === undefined && input.delta === undefined) {
    return {
      ok: false,
      error: 'No voice volume value was specified.',
    };
  }

  const nextGain =
    input.gain !== undefined
      ? clampAiVoiceGain(input.gain)
      : clampAiVoiceGain(voice.gain + (input.delta ?? 0));

  if (Math.abs(nextGain - voice.gain) < 0.005) {
    return {
      ok: true,
      spec,
      changed: false,
      label: `Voice volume is already ${Math.round(voice.gain * 100)}%.`,
    };
  }

  const nextVoice: VoiceTrack = {
    ...voice,
    gain: nextGain,
  };

  return {
    ok: true,
    spec: {
      ...spec,
      audio: {
        ...spec.audio,
        voice: nextVoice,
      },
    },
    changed: true,
    label: `Set voice volume to ${Math.round(nextGain * 100)}%`,
  };
}

export function applyAiVoiceFade(
  spec: VideoSpec,
  input: { fadeInSec?: number; fadeOutSec?: number }
): AiVoiceUpdateResult {
  const voice = spec.audio.voice;
  if (!voice) {
    return {
      ok: false,
      error: 'There is no voice track on this video yet.',
    };
  }

  if (input.fadeInSec === undefined && input.fadeOutSec === undefined) {
    return {
      ok: false,
      error: 'No fade duration was specified.',
    };
  }

  const nextSpec = updateVoiceFade(spec, input);
  if (nextSpec === spec) {
    return {
      ok: true,
      spec,
      changed: false,
      label: 'Voice fade already matches that setting.',
    };
  }

  const parts: string[] = [];
  if (input.fadeInSec !== undefined) {
    const fin = clampFadeSec(input.fadeInSec);
    parts.push(fin === 0 ? 'fade in off' : `fade in ${fin}s`);
  }
  if (input.fadeOutSec !== undefined) {
    const fout = clampFadeSec(input.fadeOutSec);
    parts.push(fout === 0 ? 'fade out off' : `fade out ${fout}s`);
  }

  return {
    ok: true,
    spec: nextSpec,
    changed: true,
    label:
      parts.length > 0
        ? `Set voice fade (${parts.join(', ')})`
        : 'Update voice fade',
  };
}
