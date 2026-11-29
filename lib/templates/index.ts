import { SceneDocument, SceneItem } from '@/lib/sceneSchema';
import { getStyleKit } from '@/lib/styleKits';
import { ReadyVideoStyleId, VideoStyleId } from '@/lib/styles';
import { AspectRatio } from '@/lib/types';
import { Character2dValidateContext } from './character2d';
import { TemplateBuildContext } from './shared';

export type { TemplateBuildContext } from './shared';

export function buildScene(
  styleId: VideoStyleId | string,
  templateId: string,
  slots: Record<string, unknown>,
  ctx: TemplateBuildContext
): SceneItem {
  return getStyleKit(styleId).buildScene(templateId, slots, ctx);
}

export function validateAndClampTemplateSlots(
  styleId: ReadyVideoStyleId | string,
  templateId: string,
  rawSlots: unknown,
  fallbackIdea: string,
  context?: Character2dValidateContext
): { template: string; slots: Record<string, unknown> } {
  return getStyleKit(styleId).validateSlots(templateId, rawSlots, fallbackIdea, context);
}

export function buildSampleDoc(
  styleId: ReadyVideoStyleId | string,
  aspect: AspectRatio,
  paletteId?: string
): SceneDocument {
  return getStyleKit(styleId).buildSampleDoc(aspect, paletteId);
}
