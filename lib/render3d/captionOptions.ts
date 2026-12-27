import type { VideoSpec } from '@/lib/engine';

export interface CaptionDrawOptions {
  width: number;
  height: number;
  preset?: string;
}

/**
 * Shared caption draw options builder used by both live Preview and MP4 export
 * so burned-in captions match Preview pixel-for-pixel.
 */
export function getCaptionDrawOptions(
  width: number,
  height: number,
  spec: Pick<VideoSpec, 'captions'>
): CaptionDrawOptions {
  return {
    width,
    height,
    preset: spec.captions.stylePreset,
  };
}
