import { z } from 'zod';

export type CaptionMode = 'off' | 'smart' | 'subtitle';
export type CaptionPosition = 'bottom' | 'center' | 'top';
export type CaptionSize = 'sm' | 'md' | 'lg';

export interface CaptionSettings {
  mode: CaptionMode;
  position: CaptionPosition;
  size: CaptionSize;
}

export const DEFAULT_CAPTION_SETTINGS: CaptionSettings = {
  mode: 'off',
  position: 'bottom',
  size: 'md',
};

export const CaptionSettingsSchema = z.object({
  mode: z.enum(['off', 'smart', 'subtitle']).catch('off'),
  position: z.enum(['bottom', 'center', 'top']).catch('bottom'),
  size: z.enum(['sm', 'md', 'lg']).catch('md'),
});

export function normalizeCaptionSettings(
  input?: Partial<CaptionSettings> | null
): CaptionSettings {
  if (!input || typeof input !== 'object') {
    return { ...DEFAULT_CAPTION_SETTINGS };
  }
  const mode: CaptionMode =
    input.mode === 'smart' || input.mode === 'subtitle' || input.mode === 'off'
      ? input.mode
      : 'off';
  const position: CaptionPosition =
    input.position === 'bottom' || input.position === 'center' || input.position === 'top'
      ? input.position
      : 'bottom';
  const size: CaptionSize =
    input.size === 'sm' || input.size === 'md' || input.size === 'lg' ? input.size : 'md';
  return { mode, position, size };
}
