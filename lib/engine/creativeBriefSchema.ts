import { z } from 'zod';

export const VIDEO_KIND_VALUES = [
  'ad',
  'promo',
  'explainer',
  'story',
  'tutorial',
  'news',
  'social',
  'music',
  'portfolio',
  'other',
] as const;

export type VideoKind = (typeof VIDEO_KIND_VALUES)[number];

export interface CreativeBriefStructureBeat {
  beat: string;
  share: number;
}

export interface CreativeBriefSubjectSpec {
  name: string;
  parts: string[];
  proportions: string;
}

export interface CreativeBrief {
  videoKind: VideoKind;
  subject: string;
  coreMessage?: string;
  metaphors?: string[];
  avoid?: string[];
  audience: string;
  tone: string;
  mustShow: string[];
  assumed: string[];
  structure: CreativeBriefStructureBeat[];
  visualStrategy: string;
  subjectSpec: CreativeBriefSubjectSpec | null;
  preferredRenderMode: '2d' | '3d';
}

const CreativeBriefStructureBeatSchema = z.object({
  beat: z.string().catch('beat'),
  share: z.coerce.number().catch(0.25),
});

const CreativeBriefSubjectSpecSchema = z.object({
  name: z.string().catch(''),
  parts: z.array(z.string()).catch([]),
  proportions: z.string().catch(''),
});

export const CreativeBriefSchema = z.object({
  videoKind: z.enum(VIDEO_KIND_VALUES).catch('other'),
  subject: z.string().catch('Visual subject'),
  coreMessage: z.string().optional().catch(''),
  metaphors: z.array(z.string()).optional().catch([]),
  avoid: z.array(z.string()).optional().catch([]),
  audience: z.string().catch('General viewers'),
  tone: z.string().catch('Clear, engaging, and visual'),
  mustShow: z.array(z.string()).catch([]),
  assumed: z.array(z.string()).catch([]),
  structure: z.array(CreativeBriefStructureBeatSchema).catch([]),
  visualStrategy: z
    .string()
    .catch('Show the main subject clearly in every beat with clean composition.'),
  subjectSpec: CreativeBriefSubjectSpecSchema.nullable().catch(null),
  preferredRenderMode: z.enum(['2d', '3d']).catch('2d'),
});
