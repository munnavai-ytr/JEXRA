import { z } from 'zod';
import { AspectRatio, VideoResolution } from './types';

export const AspectRatioSchema = z.enum(['9:16', '16:9', '1:1', '4:5']);

export const AnimationPresetSchema = z.enum([
  'fadeIn',
  'fadeOut',
  'slideUp',
  'slideLeft',
  'zoomIn',
  'popIn',
  'typewriter',
  'float',
  'pulse',
  'spin',
]);

export const EasingTypeSchema = z.enum(['linear', 'easeOut', 'easeInOut', 'backOut']);

export const LayerAnimationSchema = z.object({
  preset: AnimationPresetSchema,
  start: z.number().min(0).default(0),
  duration: z.number().min(0.05).default(0.6),
  easing: EasingTypeSchema.default('easeOut'),
});

export const LayerTypeSchema = z.enum(['text', 'shape', 'image', 'line', 'particles']);
export const ShapeKindSchema = z.enum(['rect', 'roundRect', 'circle']);
export const TextAlignSchema = z.enum(['left', 'center', 'right']);
export const AnchorSchema = z
  .enum([
    'center',
    'topLeft',
    'topCenter',
    'topRight',
    'bottomLeft',
    'bottomCenter',
    'bottomRight',
  ])
  .default('center');

export const SceneLayerSchema = z.object({
  id: z.string().min(1),
  type: LayerTypeSchema,
  // Text properties
  text: z.string().optional(),
  fontSize: z.number().optional(),
  fontWeight: z.union([z.number(), z.string()]).optional(),
  color: z.string().optional(),
  align: TextAlignSchema.optional(),
  maxWidth: z.number().optional(),
  // Shape / Image / Line properties
  shape: ShapeKindSchema.optional(),
  w: z.number().optional(),
  h: z.number().optional(),
  fill: z.string().optional(),
  stroke: z.string().optional(),
  radius: z.number().optional(),
  imageId: z.string().optional(),
  // Normalized positioning (0-1)
  x: z.number(),
  y: z.number(),
  anchor: AnchorSchema.optional(),
  // Timing within scene (seconds)
  start: z.number().min(0).default(0),
  end: z.number().min(0.1).optional(),
  animations: z.array(LayerAnimationSchema).default([]),
});

export const SceneBackgroundSchema = z.object({
  type: z.enum(['solid', 'gradient', 'image']),
  colors: z.array(z.string()).default(['#09090b', '#18181b']),
  angle: z.number().optional(),
  imageId: z.string().optional(),
});

export const SceneTransitionSchema = z.object({
  type: z.enum(['fade', 'slide', 'zoom', 'wipe', 'none']),
  duration: z.number().min(0).max(2.5).default(0.5),
});

export const SceneItemSchema = z.object({
  id: z.string().min(1),
  duration: z.number().min(1).max(120),
  background: SceneBackgroundSchema,
  narration: z.string().default(''),
  transitionOut: SceneTransitionSchema.default({ type: 'fade', duration: 0.45 }),
  layers: z.array(SceneLayerSchema).min(1),
});

export const SceneMetaSchema = z.object({
  title: z.string().min(1),
  aspect: AspectRatioSchema,
  width: z.number().int().positive(),
  height: z.number().int().positive(),
  fps: z.number().int().min(12).max(60).default(30),
  totalDuration: z.number().positive(),
  language: z.string().default('en'),
  palette: z.array(z.string()).min(1).default(['#09090b', '#F5C451', '#60A5FA', '#F8FAFC']),
  fontFamily: z.string().default('Inter'),
});

export const SceneDocumentSchema = z.object({
  meta: SceneMetaSchema,
  scenes: z.array(SceneItemSchema).min(1),
});

export type AnimationPreset = z.infer<typeof AnimationPresetSchema>;
export type EasingType = z.infer<typeof EasingTypeSchema>;
export type LayerAnimation = z.infer<typeof LayerAnimationSchema>;
export type LayerType = z.infer<typeof LayerTypeSchema>;
export type ShapeKind = z.infer<typeof ShapeKindSchema>;
export type AnchorType = z.infer<typeof AnchorSchema>;
export type SceneLayer = z.infer<typeof SceneLayerSchema>;
export type SceneBackground = z.infer<typeof SceneBackgroundSchema>;
export type SceneTransition = z.infer<typeof SceneTransitionSchema>;
export type SceneItem = z.infer<typeof SceneItemSchema>;
export type SceneMeta = z.infer<typeof SceneMetaSchema>;
export type SceneDocument = z.infer<typeof SceneDocumentSchema>;

export function getDimensionsForAspect(
  aspect: AspectRatio,
  resolution: VideoResolution = '720p'
): { width: number; height: number } {
  const shortSide = resolution === '1080p' ? 1080 : resolution === '480p' ? 480 : 720;
  switch (aspect) {
    case '9:16':
      return { width: shortSide, height: Math.round((shortSide * 16) / 9) };
    case '16:9':
      return { width: Math.round((shortSide * 16) / 9), height: shortSide };
    case '1:1':
      return { width: shortSide, height: shortSide };
    case '4:5':
      return { width: shortSide, height: Math.round((shortSide * 5) / 4) };
  }
}

function clamp(val: number, min: number, max: number): number {
  if (!Number.isFinite(val)) return min;
  return Math.min(max, Math.max(min, val));
}

function sanitizeColor(color: string | undefined, fallback: string): string {
  if (!color || typeof color !== 'string') return fallback;
  const trimmed = color.trim();
  if (/^#([0-9a-fA-F]{3}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/.test(trimmed)) return trimmed;
  if (/^(rgb|rgba|hsl|hsla)\(/.test(trimmed)) return trimmed;
  return fallback;
}

export function normalizeAndClampScene(
  scene: SceneItem,
  palette: string[],
  index: number
): SceneItem {
  const duration = clamp(scene.duration, 1.5, 60);
  const bgColors =
    scene.background.colors.length > 0
      ? scene.background.colors.map((c, idx) =>
          sanitizeColor(c, idx === 0 ? '#09090b' : '#18181f')
        )
      : ['#09090b', '#171923'];

  if (scene.background.type === 'gradient' && bgColors.length < 2) {
    bgColors.push('#181c28');
  }

  const maxTrans = Math.min(1.5, duration * 0.35);
  const transDur =
    scene.transitionOut.type === 'none'
      ? 0
      : clamp(scene.transitionOut.duration ?? 0.45, 0.15, maxTrans);

  const layers: SceneLayer[] = scene.layers.map((layer, lIdx) => {
    const start = clamp(layer.start ?? 0, 0, Math.max(0, duration - 0.3));
    const rawEnd = layer.end ?? duration;
    const end = clamp(rawEnd, start + 0.25, duration);

    const x =
      layer.type === 'text'
        ? clamp(layer.x, 0.08, 0.92)
        : clamp(layer.x, 0, 1);
    const y =
      layer.type === 'text'
        ? clamp(layer.y, 0.08, 0.92)
        : clamp(layer.y, 0, 1);

    const fontSize =
      layer.fontSize !== undefined ? clamp(layer.fontSize, 18, 120) : 48;
    const maxWidth =
      layer.maxWidth !== undefined ? clamp(layer.maxWidth, 0.2, 0.92) : 0.84;

    const w = layer.w !== undefined ? clamp(layer.w, 0.01, 1.2) : undefined;
    const h = layer.h !== undefined ? clamp(layer.h, 0.004, 1.2) : undefined;

    const animations = (layer.animations ?? []).map((anim) => ({
      preset: anim.preset,
      start: clamp(anim.start ?? 0, 0, Math.max(0, duration - 0.1)),
      duration: clamp(anim.duration ?? 0.6, 0.1, duration),
      easing: anim.easing ?? 'easeOut',
    }));

    return {
      ...layer,
      id: layer.id || `scene_${index + 1}_layer_${lIdx + 1}`,
      x,
      y,
      anchor: layer.anchor ?? 'center',
      start,
      end,
      fontSize,
      maxWidth,
      w,
      h,
      color: layer.color ? sanitizeColor(layer.color, palette[3] ?? '#F8FAFC') : undefined,
      fill: layer.fill ? sanitizeColor(layer.fill, palette[1] ?? '#F5C451') : undefined,
      stroke: layer.stroke ? sanitizeColor(layer.stroke, palette[2] ?? '#60A5FA') : undefined,
      radius: layer.radius !== undefined ? clamp(layer.radius, 0, 200) : undefined,
      animations,
    };
  });

  return {
    id: scene.id || `scene_${index + 1}`,
    duration,
    background: {
      type: scene.background.type,
      colors: bgColors,
      angle: scene.background.angle !== undefined ? clamp(scene.background.angle, 0, 360) : 135,
      imageId: scene.background.imageId,
    },
    narration: (scene.narration ?? '').trim(),
    transitionOut: {
      type: scene.transitionOut.type,
      duration: transDur,
    },
    layers,
  };
}

export function normalizeAndClampSceneDocument(
  doc: SceneDocument,
  targetAspect: AspectRatio,
  resolution: VideoResolution = '720p'
): SceneDocument {
  const { width, height } = getDimensionsForAspect(targetAspect, resolution);
  const palette =
    doc.meta.palette && doc.meta.palette.length > 0
      ? doc.meta.palette.map((c) => sanitizeColor(c, '#F5C451'))
      : ['#09090b', '#F5C451', '#60A5FA', '#F8FAFC'];

  const scenes = doc.scenes.map((s, idx) => normalizeAndClampScene(s, palette, idx));
  const totalDuration = Number(
    scenes.reduce((acc, s) => acc + s.duration, 0).toFixed(2)
  );

  return {
    meta: {
      title: doc.meta.title.trim() || 'Untitled Video',
      aspect: targetAspect,
      width,
      height,
      fps: 30,
      totalDuration,
      language: doc.meta.language || 'en',
      palette,
      fontFamily: doc.meta.fontFamily || 'Inter',
    },
    scenes,
  };
}

/**
 * Gemini REST API JSON Schema (Type enum strings) for Stage 2 Scene JSON output.
 */
export const SCENE_RESPONSE_SCHEMA: Record<string, unknown> = {
  type: 'OBJECT',
  required: ['meta', 'scenes'],
  properties: {
    meta: {
      type: 'OBJECT',
      required: ['title', 'aspect', 'width', 'height', 'fps', 'totalDuration', 'language', 'palette', 'fontFamily'],
      properties: {
        title: { type: 'STRING' },
        aspect: { type: 'STRING', enum: ['9:16', '16:9', '1:1', '4:5'] },
        width: { type: 'INTEGER' },
        height: { type: 'INTEGER' },
        fps: { type: 'INTEGER' },
        totalDuration: { type: 'NUMBER' },
        language: { type: 'STRING' },
        palette: { type: 'ARRAY', items: { type: 'STRING' } },
        fontFamily: { type: 'STRING' },
      },
    },
    scenes: {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        required: ['id', 'duration', 'background', 'narration', 'transitionOut', 'layers'],
        properties: {
          id: { type: 'STRING' },
          duration: { type: 'NUMBER' },
          narration: { type: 'STRING' },
          background: {
            type: 'OBJECT',
            required: ['type', 'colors'],
            properties: {
              type: { type: 'STRING', enum: ['solid', 'gradient', 'image'] },
              colors: { type: 'ARRAY', items: { type: 'STRING' } },
              angle: { type: 'NUMBER' },
              imageId: { type: 'STRING' },
            },
          },
          transitionOut: {
            type: 'OBJECT',
            required: ['type', 'duration'],
            properties: {
              type: { type: 'STRING', enum: ['fade', 'slide', 'zoom', 'wipe', 'none'] },
              duration: { type: 'NUMBER' },
            },
          },
          layers: {
            type: 'ARRAY',
            items: {
              type: 'OBJECT',
              required: ['id', 'type', 'x', 'y', 'start', 'animations'],
              properties: {
                id: { type: 'STRING' },
                type: { type: 'STRING', enum: ['text', 'shape', 'image', 'line', 'particles'] },
                text: { type: 'STRING' },
                fontSize: { type: 'NUMBER' },
                fontWeight: { type: 'STRING' },
                color: { type: 'STRING' },
                align: { type: 'STRING', enum: ['left', 'center', 'right'] },
                maxWidth: { type: 'NUMBER' },
                shape: { type: 'STRING', enum: ['rect', 'roundRect', 'circle'] },
                w: { type: 'NUMBER' },
                h: { type: 'NUMBER' },
                fill: { type: 'STRING' },
                stroke: { type: 'STRING' },
                radius: { type: 'NUMBER' },
                imageId: { type: 'STRING' },
                x: { type: 'NUMBER' },
                y: { type: 'NUMBER' },
                anchor: {
                  type: 'STRING',
                  enum: ['center', 'topLeft', 'topCenter', 'topRight', 'bottomLeft', 'bottomCenter', 'bottomRight'],
                },
                start: { type: 'NUMBER' },
                end: { type: 'NUMBER' },
                animations: {
                  type: 'ARRAY',
                  items: {
                    type: 'OBJECT',
                    required: ['preset', 'start', 'duration', 'easing'],
                    properties: {
                      preset: {
                        type: 'STRING',
                        enum: [
                          'fadeIn',
                          'fadeOut',
                          'slideUp',
                          'slideLeft',
                          'zoomIn',
                          'popIn',
                          'typewriter',
                          'float',
                          'pulse',
                          'spin',
                        ],
                      },
                      start: { type: 'NUMBER' },
                      duration: { type: 'NUMBER' },
                      easing: { type: 'STRING', enum: ['linear', 'easeOut', 'easeInOut', 'backOut'] },
                    },
                  },
                },
              },
            },
          },
        },
      },
    },
  },
};

export const SINGLE_SCENE_RESPONSE_SCHEMA: Record<string, unknown> =
  (SCENE_RESPONSE_SCHEMA.properties as Record<string, Record<string, unknown>>).scenes.items as Record<
    string,
    unknown
  >;
