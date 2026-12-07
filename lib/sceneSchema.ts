import { z } from 'zod';
import { AspectRatio, VideoResolution } from './types';

export const AspectRatioSchema = z.enum(['9:16', '16:9', '1:1', '4:5']);

export const AnimationPresetSchema = z.enum([
  'fadeIn',
  'fadeOut',
  'slideUp',
  'slideLeft',
  'slideRight',
  'slideDown',
  'zoomIn',
  'popIn',
  'bounceIn',
  'typewriter',
  'float',
  'pulse',
  'spin',
  'wordByWord',
  'highlightSweep',
  'countUp',
  'drawOn',
  'growBar',
  'shake',
  'blurIn',
  'writeOn',
  'ripple',
  'press',
  'strokeIn',
]);

export const EasingTypeSchema = z.enum(['linear', 'easeOut', 'easeInOut', 'backOut']);

export const LayerAnimationSchema = z.object({
  preset: AnimationPresetSchema,
  start: z.number().min(0).default(0),
  duration: z.number().min(0.05).default(0.6),
  easing: EasingTypeSchema.default('easeOut'),
});

export const LayerTypeSchema = z.enum([
  'text',
  'shape',
  'image',
  'line',
  'particles',
  'icon',
  'path',
  'character',
  'bubble',
]);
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

export const TextRunSchema = z.object({
  text: z.string(),
  color: z.string().optional(),
  weight: z.union([z.number(), z.string()]).optional(),
  bg: z.string().optional(),
  underline: z.string().optional(),
});

export const TextCounterSchema = z.object({
  from: z.number(),
  to: z.number(),
  prefix: z.string().optional(),
  suffix: z.string().optional(),
  digits: z.enum(['en', 'bn']).optional(),
  decimals: z.number().int().min(0).max(4).optional(),
});

export const LayerShadowSchema = z.object({
  blur: z.number().min(0).optional(),
  color: z.string().optional(),
  y: z.number().optional(),
  x: z.number().optional(),
});

export const LayerGradientSchema = z.object({
  colors: z.array(z.string()).min(1),
  angle: z.number().optional(),
});

export const LayerMotionKeyframeSchema = z.object({
  t: z.number().min(0),
  x: z.number(),
  y: z.number(),
  easing: EasingTypeSchema.default('easeInOut'),
});

export const PathPenSchema = z.object({
  color: z.string(),
});

// Legacy optional schemas kept only so older saved projects still validate on open
export const LegacyCharacterSpecSchema = z.object({
  id: z.string().optional(),
  name: z.string().optional(),
  age: z.string().optional(),
  gender: z.string().optional(),
  skin: z.number().optional(),
  hair: z.string().optional(),
  hairColor: z.string().optional(),
  beard: z.string().optional(),
  headwear: z.string().optional(),
  outfit: z.string().optional(),
  topColor: z.string().optional(),
  bottomColor: z.string().optional(),
}).passthrough();

export const LegacyPoseKeyframeSchema = z.object({
  t: z.number().min(0),
  pose: z.string(),
  expression: z.string().optional(),
});

export const BubbleTailSchema = z.object({
  x: z.number(),
  y: z.number(),
});

export const SetConfigSchema = z.object({
  name: z.string(),
  sky: z.string().optional(),
  ground: z.string().optional(),
  accent: z.string().optional(),
  accent2: z.string().optional(),
  outline: z.boolean().optional(),
  seed: z.number().optional(),
  props: z
    .array(
      z.object({
        kind: z.string(),
        x: z.number(),
        scale: z.number().optional(),
      })
    )
    .optional(),
}).passthrough();

export const SceneLayerSchema = z.object({
  id: z.string().min(1),
  type: LayerTypeSchema,
  // Common visual extensions
  opacity: z.number().min(0).max(1).optional(),
  rotation: z.number().optional(),
  shadow: LayerShadowSchema.optional(),
  glow: z.string().optional(),
  gradient: LayerGradientSchema.optional(),
  strokeWidth: z.number().min(0).optional(),
  letterSpacing: z.number().optional(),
  lineHeight: z.number().min(0.8).max(3).optional(),
  italic: z.boolean().optional(),
  fontFamily: z.string().optional(),
  motion: z.array(LayerMotionKeyframeSchema).optional(),
  // Text properties
  text: z.string().optional(),
  runs: z.array(TextRunSchema).optional(),
  counter: TextCounterSchema.optional(),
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
  // Line endpoint properties
  x2: z.number().optional(),
  y2: z.number().optional(),
  // Icon properties
  name: z.string().optional(),
  size: z.number().optional(),
  // Vector path properties
  d: z.string().optional(),
  viewBox: z.string().optional(),
  lineCap: z.enum(['round', 'butt', 'square']).optional(),
  wobble: z.number().min(0).max(1).optional(),
  pen: PathPenSchema.optional(),
  // Legacy optional fields kept for reading old saved projects
  cast: LegacyCharacterSpecSchema.optional(),
  pose: z.string().optional(),
  expression: z.string().optional(),
  facing: z.enum(['left', 'right']).optional(),
  poseTimeline: z.array(LegacyPoseKeyframeSchema).optional(),
  speak: z.array(z.tuple([z.number(), z.number()])).optional(),
  outline: z.boolean().optional(),
  outlineColor: z.string().optional(),
  kind: z.enum(['speech', 'thought']).optional(),
  tail: BubbleTailSchema.optional(),
  // Normalized positioning (0-1)
  x: z.number(),
  y: z.number(),
  anchor: AnchorSchema.optional(),
  // Timing within scene (seconds)
  start: z.number().min(0).default(0),
  end: z.number().min(0.1).optional(),
  animations: z.array(LayerAnimationSchema).default([]),
});

export const BackgroundBlobSchema = z.object({
  x: z.number(),
  y: z.number(),
  r: z.number().positive(),
  color: z.string(),
  opacity: z.number().min(0).max(1).optional(),
  speed: z.number().min(0.1).max(3).optional(),
});

export const BackgroundMotifSchema = z.object({
  kind: z.enum(['rings', 'dots']),
  corner: z.enum(['tl', 'tr', 'bl', 'br']).optional(),
  color: z.string().optional(),
  opacity: z.number().min(0).max(1).optional(),
});

export const SceneBackgroundSchema = z.object({
  type: z.enum(['solid', 'gradient', 'image']),
  colors: z.array(z.string()).default(['#09090b', '#18181b']),
  angle: z.number().optional(),
  imageId: z.string().optional(),
  pattern: z.enum(['none', 'dots', 'grid', 'paper', 'board']).optional(),
  vignette: z.boolean().optional(),
  drift: z.boolean().optional(),
  grain: z.boolean().optional(),
  motif: BackgroundMotifSchema.optional(),
  blobs: z.array(BackgroundBlobSchema).optional(),
  set: SetConfigSchema.optional(),
});

export const CameraKeyframeSchema = z.object({
  t: z.number().min(0),
  zoom: z.number().min(0.5).max(3),
  cx: z.number().min(0).max(1),
  cy: z.number().min(0).max(1),
  easing: EasingTypeSchema.default('easeInOut'),
});

export const SceneTransitionSchema = z.object({
  type: z.enum(['fade', 'slide', 'zoom', 'wipe', 'push', 'accent-wipe', 'scale-through', 'none']),
  duration: z.number().min(0).max(2.5).default(0.5),
});

export const SceneItemSchema = z.object({
  id: z.string().min(1),
  duration: z.number().min(1).max(120),
  background: SceneBackgroundSchema,
  narration: z.string().default(''),
  transitionOut: SceneTransitionSchema.default({ type: 'fade', duration: 0.45 }),
  layers: z.array(SceneLayerSchema).min(1),
  camera: z.array(CameraKeyframeSchema).optional(),
  kind: z.string().optional(),
  layoutFamily: z.string().optional(),
  layoutVariant: z.number().int().min(0).max(10).optional(),
  cardFree: z.boolean().optional(),
  tree: z.unknown().optional(),
  fx: z.unknown().optional(),
  template: z.string().optional(),
  slots: z.record(z.string(), z.unknown()).optional(),
});

export const BlueprintBriefSchema = z.object({
  topic: z.string().default(''),
  audience: z.string().default(''),
  claim: z.string().default(''),
  facts: z.array(z.string()).default([]),
  subjects: z.array(z.string()).default([]),
  arc: z.string().default(''),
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
  style: z.string().optional(),
  look: z.string().optional(),
  brief: BlueprintBriefSchema.optional(),
  factsCoveredPct: z.number().min(0).max(100).optional(),
  cast: z.array(LegacyCharacterSpecSchema).optional(),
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
export type TextRun = z.infer<typeof TextRunSchema>;
export type TextCounter = z.infer<typeof TextCounterSchema>;
export type LayerShadow = z.infer<typeof LayerShadowSchema>;
export type LayerGradient = z.infer<typeof LayerGradientSchema>;
export type LayerMotionKeyframe = z.infer<typeof LayerMotionKeyframeSchema>;
export type PathPen = z.infer<typeof PathPenSchema>;
export type CameraKeyframe = z.infer<typeof CameraKeyframeSchema>;
export type BackgroundBlob = z.infer<typeof BackgroundBlobSchema>;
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
        ? clamp(layer.x, 0.05, 0.95)
        : clamp(layer.x, -0.2, 1.2);
    const y =
      layer.type === 'text'
        ? clamp(layer.y, 0.05, 0.95)
        : clamp(layer.y, 0, 1.1);

    const fontSize =
      layer.fontSize !== undefined ? clamp(layer.fontSize, 16, 320) : 48;
    const maxWidth =
      layer.maxWidth !== undefined ? clamp(layer.maxWidth, 0.12, 0.94) : 0.84;

    const w = layer.w !== undefined ? clamp(layer.w, 0.004, 1.2) : undefined;
    const h = layer.h !== undefined ? clamp(layer.h, 0.002, 1.2) : undefined;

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
      x2: layer.x2 !== undefined ? clamp(layer.x2, 0, 1) : undefined,
      y2: layer.y2 !== undefined ? clamp(layer.y2, 0, 1) : undefined,
      anchor: layer.anchor ?? 'center',
      start,
      end,
      fontSize,
      maxWidth,
      w,
      h,
      opacity: layer.opacity !== undefined ? clamp(layer.opacity, 0, 1) : undefined,
      size: layer.size !== undefined ? clamp(layer.size, 12, 960) : undefined,
      strokeWidth: layer.strokeWidth !== undefined ? clamp(layer.strokeWidth, 0.5, 40) : undefined,
      wobble: layer.wobble !== undefined ? clamp(layer.wobble, 0, 1) : undefined,
      pen: layer.pen
        ? { color: sanitizeColor(layer.pen.color, palette[1] ?? '#F5C451') }
        : undefined,
      cast: layer.cast,
      poseTimeline: layer.poseTimeline?.map((pk) => ({
        t: clamp(pk.t, 0, duration),
        pose: pk.pose,
        expression: pk.expression,
      })),
      speak: layer.speak?.map(([s, e]) => [clamp(s, 0, duration), clamp(e, 0, duration)] as [number, number]),
      outlineColor: layer.outlineColor ? sanitizeColor(layer.outlineColor, '#1C1917') : undefined,
      tail: layer.tail
        ? { x: clamp(layer.tail.x, 0.02, 0.98), y: clamp(layer.tail.y, 0.02, 0.98) }
        : undefined,
      motion: layer.motion?.map((m) => ({
        t: clamp(m.t, 0, duration),
        x: clamp(m.x, -0.25, 1.25),
        y: clamp(m.y, -0.2, 1.2),
        easing: m.easing ?? 'easeInOut',
      })),
      lineHeight: layer.lineHeight !== undefined ? clamp(layer.lineHeight, 0.85, 2.5) : undefined,
      color: layer.color ? sanitizeColor(layer.color, palette[3] ?? '#F8FAFC') : undefined,
      fill: layer.fill ? sanitizeColor(layer.fill, palette[1] ?? '#F5C451') : undefined,
      stroke: layer.stroke ? sanitizeColor(layer.stroke, palette[2] ?? '#60A5FA') : undefined,
      glow: layer.glow ? sanitizeColor(layer.glow, palette[1] ?? '#F5C451') : undefined,
      shadow: layer.shadow
        ? {
            ...layer.shadow,
            color: layer.shadow.color
              ? sanitizeColor(layer.shadow.color, 'rgba(0,0,0,0.35)')
              : undefined,
          }
        : undefined,
      gradient: layer.gradient
        ? {
            colors: layer.gradient.colors.map((c) => sanitizeColor(c, palette[1] ?? '#F5C451')),
            angle: layer.gradient.angle,
          }
        : undefined,
      runs: layer.runs?.map((r) => ({
        ...r,
        color: r.color ? sanitizeColor(r.color, palette[3] ?? '#F8FAFC') : undefined,
        bg: r.bg ? sanitizeColor(r.bg, palette[1] ?? '#F5C451') : undefined,
        underline: r.underline ? sanitizeColor(r.underline, palette[1] ?? '#F5C451') : undefined,
      })),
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
      pattern: scene.background.pattern,
      vignette: scene.background.vignette,
      drift: scene.background.drift,
      grain: scene.background.grain,
      motif: scene.background.motif
        ? {
            kind: scene.background.motif.kind,
            corner: scene.background.motif.corner ?? 'tr',
            color: scene.background.motif.color
              ? sanitizeColor(scene.background.motif.color, palette[1] ?? '#F5C451')
              : undefined,
            opacity:
              scene.background.motif.opacity !== undefined
                ? clamp(scene.background.motif.opacity, 0, 1)
                : 0.16,
          }
        : undefined,
      blobs: scene.background.blobs?.map((b) => ({
        x: clamp(b.x, -0.3, 1.3),
        y: clamp(b.y, -0.3, 1.3),
        r: clamp(b.r, 0.05, 1.5),
        color: sanitizeColor(b.color, palette[1] ?? '#F5C451'),
        opacity: b.opacity !== undefined ? clamp(b.opacity, 0, 1) : 0.16,
        speed: b.speed !== undefined ? clamp(b.speed, 0.1, 3) : undefined,
      })),
      set: scene.background.set,
    },
    narration: (scene.narration ?? '').trim(),
    transitionOut: {
      type: scene.transitionOut.type,
      duration: transDur,
    },
    layers,
    camera: scene.camera?.map((k) => ({
      t: clamp(k.t, 0, duration),
      zoom: clamp(k.zoom, 1, 2.5),
      cx: clamp(k.cx, 0, 1),
      cy: clamp(k.cy, 0, 1),
      easing: k.easing ?? 'easeInOut',
    })),
    kind: scene.kind,
    layoutFamily: scene.layoutFamily,
    layoutVariant: scene.layoutVariant,
    cardFree: scene.cardFree,
    tree: scene.tree,
    fx: scene.fx,
    template: scene.template,
    slots: scene.slots,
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
      style: doc.meta.style,
      look: doc.meta.look,
      brief: doc.meta.brief,
      factsCoveredPct: doc.meta.factsCoveredPct,
      cast: doc.meta.cast,
    },
    scenes,
  };
}

/**
 * Gemini REST API JSON Schema (Type enum strings) for legacy single-scene regeneration.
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
              type: {
                type: 'STRING',
                enum: ['fade', 'slide', 'zoom', 'wipe', 'push', 'accent-wipe', 'scale-through', 'none'],
              },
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
                type: { type: 'STRING', enum: ['text', 'shape', 'image', 'line', 'particles', 'icon'] },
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
                          'slideRight',
                          'slideDown',
                          'zoomIn',
                          'popIn',
                          'bounceIn',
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

