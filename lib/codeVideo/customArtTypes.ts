import { z } from 'zod';

const HEX_COLOR_RE = /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/;

export const CustomArtLinearGradientSchema = z.object({
  type: z.literal('linear'),
  x1: z.number().min(-10).max(110),
  y1: z.number().min(-10).max(110),
  x2: z.number().min(-10).max(110),
  y2: z.number().min(-10).max(110),
  stops: z.tuple([
    z.string().regex(HEX_COLOR_RE),
    z.string().regex(HEX_COLOR_RE),
  ]),
});

export type CustomArtLinearGradient = z.infer<typeof CustomArtLinearGradientSchema>;

export const CustomArtLayerSchema = z.object({
  path: z.string().min(1).max(1200),
  fill: z.union([z.string().regex(HEX_COLOR_RE), CustomArtLinearGradientSchema]).optional(),
  stroke: z.string().regex(HEX_COLOR_RE).optional(),
  strokeWidth: z.number().min(0).max(12).optional(),
  opacity: z.number().min(0.05).max(1).optional(),
});

export type CustomArtLayer = z.infer<typeof CustomArtLayerSchema>;

export const CustomArtAnchorPointSchema = z.object({
  x: z.number().min(0).max(100),
  y: z.number().min(0).max(100),
});

export const CustomVectorArtSpecSchema = z.object({
  id: z.string().min(2).max(48).regex(/^[a-z0-9-]+$/),
  subject: z.string().min(1).max(120).optional(),
  aspect: z.number().min(0.35).max(2.8).default(1),
  layers: z.array(CustomArtLayerSchema).min(1).max(16),
  anchors: z.record(z.string().min(1).max(40), CustomArtAnchorPointSchema).default({
    center: { x: 50, y: 50 },
  }),
});

export type CustomVectorArtSpec = z.infer<typeof CustomVectorArtSpecSchema>;

export interface SceneArtEntry {
  subject: string;
  artId: string | null;
  role: 'hero' | 'support' | 'background';
  why?: string;
}

export const SceneArtEntrySchema = z.object({
  subject: z.string().min(1).max(120),
  artId: z.string().min(1).max(60).nullable(),
  role: z.enum(['hero', 'support', 'background']).default('hero'),
  why: z.string().max(180).optional(),
});
