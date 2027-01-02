import { parseRememberedVoiceChoice, type VoiceChoiceMode } from './voiceChoice';

export const VOICE_CHOICE_STORAGE_KEY = 'jexra_voice_choice_v1';

interface SimpleStorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

export function readRememberedVoiceChoice(storage?: SimpleStorageLike | null): VoiceChoiceMode {
  const store =
    storage !== undefined
      ? storage
      : typeof window !== 'undefined'
        ? window.localStorage
        : null;
  if (!store) return 'ai';
  try {
    return parseRememberedVoiceChoice(store.getItem(VOICE_CHOICE_STORAGE_KEY));
  } catch {
    return 'ai';
  }
}

export function writeRememberedVoiceChoice(
  mode: VoiceChoiceMode,
  storage?: SimpleStorageLike | null
): boolean {
  const store =
    storage !== undefined
      ? storage
      : typeof window !== 'undefined'
        ? window.localStorage
        : null;
  if (!store) return false;
  try {
    store.setItem(VOICE_CHOICE_STORAGE_KEY, mode);
    return true;
  } catch {
    return false;
  }
}
