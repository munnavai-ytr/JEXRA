import type { EditAction } from './types';

export type BlockedAiEditArea = 'captions' | 'voiceSettings';

export interface AiAccessConfig {
  readonly captions: boolean;
  readonly voiceSettings: boolean;
}

/**
 * Central manual-tools switch for AI Edit.
 * Set either flag to `true` to re-enable AI control over that tool area.
 */
export const AI_ACCESS: AiAccessConfig = {
  captions: false,
  voiceSettings: false,
} as const;

export function getBlockedActionArea(
  action: EditAction,
  access: AiAccessConfig = AI_ACCESS
): BlockedAiEditArea | null {
  if (action === 'caption_edit' || action === 'caption_add') {
    return access.captions ? null : 'captions';
  }
  if (action === 'voice_settings') {
    return access.voiceSettings ? null : 'voiceSettings';
  }
  return null;
}

export function isEditActionAllowed(
  action: EditAction,
  access: AiAccessConfig = AI_ACCESS
): boolean {
  return getBlockedActionArea(action, access) === null;
}

export function describeBlockedAreas(access: AiAccessConfig = AI_ACCESS): string[] {
  const out: string[] = [];
  if (!access.captions) {
    out.push('captions (wording, timing, style, font, animation, size, colour, position, outline, box)');
  }
  if (!access.voiceSettings) {
    out.push('voice settings (voice choice, speed, volume, fade, sync)');
  }
  return out;
}

export function blockedAreaHint(area: BlockedAiEditArea): string {
  if (area === 'captions') {
    return 'Captions are edited with the Captions tool in the Editor (tap Captions, then Style, Font, Animation and more). I can change everything else in your video.';
  }
  return 'Voice volume, fade, speed and sync are in the Voice tool in the Editor. I can change everything else in your video.';
}
