import type { EditAction } from './types';

export type BlockedAiEditArea = 'captions' | 'voiceSettings';

export interface AiAccessConfig {
  readonly captions: boolean;
  readonly voiceSettings: boolean;
}

/**
 * Manual-tool module boundary for AI Edit.
 * Both remain `false` so AI Edit never calls the user's manual Caption or Voice UI/tool modules
 * directly; AI handles caption styling, voice volume/fade, and voice regeneration via its own ops.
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
  return null;
}

export function isEditActionAllowed(
  action: EditAction,
  access: AiAccessConfig = AI_ACCESS
): boolean {
  return getBlockedActionArea(action, access) === null;
}
