import { z } from 'zod';
import { getDimensionsForAspect } from '@/lib/sceneSchema';
import { AspectRatio, VideoFps, VideoResolution } from '@/lib/types';
import { VoiceTimelineSchema } from '@/lib/sync/voiceTimeline';

export const GeneratedVideoCodeSceneSummarySchema = z.object({
  id: z.string().min(1),
  label: z.string().min(1).max(160),
  start: z.number().min(0),
  end: z.number().positive(),
});

export type GeneratedVideoCodeSceneSummary = z.infer<
  typeof GeneratedVideoCodeSceneSummarySchema
>;

export const GeneratedVideoCodeMetaSchema = z.object({
  title: z.string().min(1).max(200),
  aspect: z.enum(['9:16', '16:9', '1:1', '4:5']),
  width: z.number().int().min(120).max(3840),
  height: z.number().int().min(120).max(3840),
  fps: z.union([z.literal(24), z.literal(30)]).default(30),
  totalDuration: z.number().min(1).max(300),
  language: z.string().min(2).max(16).default('en'),
  palette: z.array(z.string()).min(2).max(12).default(['#09090b', '#F5C451', '#60A5FA', '#F8FAFC']),
  fontFamily: z.string().min(1).max(80).default('Inter'),
  hasUploadedImage: z.boolean().optional(),
  uploadedImageId: z.string().optional(),
  look: z.string().optional(),
  lowEndMode: z.boolean().optional(),
  screenTextPolicy: z.enum(['none', 'titles']).optional(),
  renderMode: z.enum(['2d', '3d']).optional(),
  timeline: VoiceTimelineSchema.optional(),
});

export type GeneratedVideoCodeMeta = z.infer<typeof GeneratedVideoCodeMetaSchema>;

export const GeneratedVideoCodeSchema = z.object({
  version: z.literal(1),
  engine: z.literal('canvas2d-code-v1'),
  code: z.string().min(40).max(160_000),
  meta: GeneratedVideoCodeMetaSchema,
  scenesSummary: z.array(GeneratedVideoCodeSceneSummarySchema).default([]),
  visualPlan: z.string().max(4000).optional(),
  createdAt: z.string().optional(),
});

export type GeneratedVideoCode = z.infer<typeof GeneratedVideoCodeSchema>;

export function normalizeGeneratedVideoCode(
  videoCode: GeneratedVideoCode,
  aspect?: AspectRatio,
  resolution: VideoResolution = '720p',
  fps?: VideoFps
): GeneratedVideoCode {
  const nextAspect = aspect ?? videoCode.meta.aspect;
  const dims = getDimensionsForAspect(nextAspect, resolution);
  return {
    ...videoCode,
    meta: {
      ...videoCode.meta,
      aspect: nextAspect,
      width: dims.width,
      height: dims.height,
      fps: fps ?? videoCode.meta.fps,
      totalDuration: Math.max(1, Number(videoCode.meta.totalDuration.toFixed(2))),
    },
  };
}
