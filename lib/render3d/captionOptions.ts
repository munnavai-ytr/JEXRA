import type { CaptionLook, CaptionPhraseStyleId, VideoSpec } from '@/lib/engine';

export interface CaptionDrawOptions {
  width: number;
  height: number;
  preset?: string;
  clear?: boolean;
  look?: CaptionLook;
  language?: string;
  phraseStyle?: CaptionPhraseStyleId;
}

/**
 * Shared caption draw options builder used by both live Preview and MP4 export
 * so burned-in captions match Preview pixel-for-pixel.
 */
export function getCaptionDrawOptions(
  width: number,
  height: number,
  spec: Pick<VideoSpec, 'captions'>,
  clear?: boolean,
  language?: string
): CaptionDrawOptions {
  return {
    width,
    height,
    preset: spec.captions.stylePreset,
    ...(clear !== undefined ? { clear } : {}),
    ...(spec.captions.look ? { look: spec.captions.look } : {}),
    ...(language ? { language } : {}),
    ...(spec.captions.phraseStyle ? { phraseStyle: spec.captions.phraseStyle } : {}),
  };
}
