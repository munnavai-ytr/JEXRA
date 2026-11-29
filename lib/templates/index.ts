import { z } from 'zod';
import { getDimensionsForAspect, SceneDocument, SceneItem } from '@/lib/sceneSchema';
import { getPaletteForStyle, ReadyVideoStyleId, VideoStyleId } from '@/lib/styles';
import { AspectRatio } from '@/lib/types';
import { buildKineticScene } from './kinetic';
import { buildInfographicScene } from './infographic';
import { clampStr, TemplateBuildContext } from './shared';

export type { TemplateBuildContext } from './shared';

export function buildScene(
  styleId: VideoStyleId | string,
  templateId: string,
  slots: Record<string, unknown>,
  ctx: TemplateBuildContext
): SceneItem {
  const resolvedStyle: ReadyVideoStyleId =
    styleId === 'animated-infographic' ? 'animated-infographic' : 'kinetic-typography';

  if (resolvedStyle === 'animated-infographic') {
    return buildInfographicScene(templateId, slots, ctx);
  }
  return buildKineticScene(templateId, slots, ctx);
}

const KineticHookSlotsSchema = z.object({ text: z.string().min(1) });
const KineticStatementSlotsSchema = z.object({ text: z.string().min(1) });
const KineticListSlotsSchema = z.object({
  title: z.string().optional(),
  items: z.array(z.string().min(1)).min(1),
});
const KineticQuoteSlotsSchema = z.object({
  text: z.string().min(1),
  author: z.string().optional(),
});
const KineticEmphasisSlotsSchema = z.object({
  word: z.string().min(1),
  sub: z.string().optional(),
});
const KineticCtaSlotsSchema = z.object({
  text: z.string().min(1),
  sub: z.string().optional(),
  icon: z.string().optional(),
});

const InfographicTitleSlotsSchema = z.object({
  title: z.string().min(1),
  subtitle: z.string().optional(),
  icon: z.string().optional(),
});
const InfographicStatSlotsSchema = z.object({
  value: z.union([z.number(), z.string()]),
  prefix: z.string().optional(),
  suffix: z.string().optional(),
  label: z.string().min(1),
  icon: z.string().optional(),
});
const InfographicCompareSlotsSchema = z.object({
  leftTitle: z.string().min(1),
  leftPoints: z.array(z.string().min(1)).min(1),
  rightTitle: z.string().min(1),
  rightPoints: z.array(z.string().min(1)).min(1),
});
const InfographicBarsSlotsSchema = z.object({
  title: z.string().optional(),
  items: z
    .array(
      z.object({
        label: z.string().min(1),
        value: z.union([z.number(), z.string()]),
      })
    )
    .min(1),
});
const InfographicStepsSlotsSchema = z.object({
  title: z.string().optional(),
  steps: z.array(z.string().min(1)).min(1),
});
const InfographicTakeawaySlotsSchema = z.object({
  text: z.string().min(1),
  icon: z.string().optional(),
});

/**
 * Lenient per-template Zod validation + clamping so AI slot outputs never break rendering.
 */
export function validateAndClampTemplateSlots(
  styleId: ReadyVideoStyleId,
  templateId: string,
  rawSlots: unknown,
  fallbackIdea: string
): { template: string; slots: Record<string, unknown> } {
  const obj = rawSlots && typeof rawSlots === 'object' ? (rawSlots as Record<string, unknown>) : {};
  const ideaFallback = clampStr(fallbackIdea, 80, 'Key Idea');

  if (styleId === 'kinetic-typography') {
    switch (templateId) {
      case 'hook': {
        const parsed = KineticHookSlotsSchema.safeParse(obj);
        return {
          template: 'hook',
          slots: { text: clampStr(parsed.success ? parsed.data.text : ideaFallback, 90, ideaFallback) },
        };
      }
      case 'statement': {
        const parsed = KineticStatementSlotsSchema.safeParse(obj);
        return {
          template: 'statement',
          slots: { text: clampStr(parsed.success ? parsed.data.text : ideaFallback, 120, ideaFallback) },
        };
      }
      case 'list': {
        const parsed = KineticListSlotsSchema.safeParse(obj);
        if (parsed.success) {
          return {
            template: 'list',
            slots: {
              ...(parsed.data.title ? { title: clampStr(parsed.data.title, 54) } : {}),
              items: parsed.data.items.slice(0, 4).map((s) => clampStr(s, 64, 'Point')),
            },
          };
        }
        return { template: 'statement', slots: { text: ideaFallback } };
      }
      case 'quote': {
        const parsed = KineticQuoteSlotsSchema.safeParse(obj);
        if (parsed.success) {
          return {
            template: 'quote',
            slots: {
              text: clampStr(parsed.data.text, 140, ideaFallback),
              ...(parsed.data.author ? { author: clampStr(parsed.data.author, 48) } : {}),
            },
          };
        }
        return { template: 'quote', slots: { text: ideaFallback } };
      }
      case 'emphasis': {
        const parsed = KineticEmphasisSlotsSchema.safeParse(obj);
        if (parsed.success) {
          return {
            template: 'emphasis',
            slots: {
              word: clampStr(parsed.data.word, 28, ideaFallback.slice(0, 18)),
              ...(parsed.data.sub ? { sub: clampStr(parsed.data.sub, 84) } : {}),
            },
          };
        }
        return { template: 'statement', slots: { text: ideaFallback } };
      }
      case 'cta': {
        const parsed = KineticCtaSlotsSchema.safeParse(obj);
        if (parsed.success) {
          return {
            template: 'cta',
            slots: {
              text: clampStr(parsed.data.text, 80, ideaFallback),
              ...(parsed.data.sub ? { sub: clampStr(parsed.data.sub, 84) } : {}),
              ...(parsed.data.icon ? { icon: parsed.data.icon } : {}),
            },
          };
        }
        return { template: 'cta', slots: { text: ideaFallback } };
      }
      default:
        return { template: 'statement', slots: { text: clampStr(obj.text ?? obj.title, 120, ideaFallback) } };
    }
  }

  // animated-infographic
  switch (templateId) {
    case 'title': {
      const parsed = InfographicTitleSlotsSchema.safeParse(obj);
      if (parsed.success) {
        return {
          template: 'title',
          slots: {
            title: clampStr(parsed.data.title, 76, ideaFallback),
            ...(parsed.data.subtitle ? { subtitle: clampStr(parsed.data.subtitle, 96) } : {}),
            ...(parsed.data.icon ? { icon: parsed.data.icon } : {}),
          },
        };
      }
      return { template: 'title', slots: { title: ideaFallback } };
    }
    case 'stat': {
      const parsed = InfographicStatSlotsSchema.safeParse(obj);
      if (parsed.success) {
        const num = Number(parsed.data.value);
        return {
          template: 'stat',
          slots: {
            value: Number.isFinite(num) ? num : 3,
            ...(parsed.data.prefix ? { prefix: clampStr(parsed.data.prefix, 8) } : {}),
            ...(parsed.data.suffix ? { suffix: clampStr(parsed.data.suffix, 10) } : {}),
            label: clampStr(parsed.data.label, 80, ideaFallback),
            ...(parsed.data.icon ? { icon: parsed.data.icon } : {}),
          },
        };
      }
      return { template: 'title', slots: { title: ideaFallback } };
    }
    case 'compare': {
      const parsed = InfographicCompareSlotsSchema.safeParse(obj);
      if (parsed.success) {
        return {
          template: 'compare',
          slots: {
            leftTitle: clampStr(parsed.data.leftTitle, 32, 'Before'),
            leftPoints: parsed.data.leftPoints.slice(0, 3).map((p) => clampStr(p, 48, 'Point')),
            rightTitle: clampStr(parsed.data.rightTitle, 32, 'After'),
            rightPoints: parsed.data.rightPoints.slice(0, 3).map((p) => clampStr(p, 48, 'Point')),
          },
        };
      }
      return { template: 'title', slots: { title: ideaFallback } };
    }
    case 'bars': {
      const parsed = InfographicBarsSlotsSchema.safeParse(obj);
      if (parsed.success) {
        return {
          template: 'bars',
          slots: {
            ...(parsed.data.title ? { title: clampStr(parsed.data.title, 56) } : {}),
            items: parsed.data.items.slice(0, 5).map((item) => {
              const v = Number(item.value);
              return {
                label: clampStr(item.label, 38, 'Metric'),
                value: Number.isFinite(v) ? Math.min(100, Math.max(5, Math.round(v))) : 60,
              };
            }),
          },
        };
      }
      return { template: 'title', slots: { title: ideaFallback } };
    }
    case 'steps': {
      const parsed = InfographicStepsSlotsSchema.safeParse(obj);
      if (parsed.success) {
        return {
          template: 'steps',
          slots: {
            ...(parsed.data.title ? { title: clampStr(parsed.data.title, 54) } : {}),
            steps: parsed.data.steps.slice(0, 4).map((s) => clampStr(s, 62, 'Step')),
          },
        };
      }
      return { template: 'title', slots: { title: ideaFallback } };
    }
    case 'takeaway': {
      const parsed = InfographicTakeawaySlotsSchema.safeParse(obj);
      if (parsed.success) {
        return {
          template: 'takeaway',
          slots: {
            text: clampStr(parsed.data.text, 120, ideaFallback),
            ...(parsed.data.icon ? { icon: parsed.data.icon } : {}),
          },
        };
      }
      return { template: 'takeaway', slots: { text: ideaFallback } };
    }
    default:
      return { template: 'title', slots: { title: clampStr(obj.title ?? obj.text, 76, ideaFallback) } };
  }
}

export function buildSampleDoc(
  styleId: ReadyVideoStyleId,
  aspect: AspectRatio,
  paletteId?: string
): SceneDocument {
  const palette = getPaletteForStyle(styleId, paletteId);
  const { width, height } = getDimensionsForAspect(aspect, '480p');
  const commonCtx = {
    palette,
    aspect,
    width,
    height,
    pace: 'normal' as const,
    language: 'bn',
    duration: 3.0,
  };

  const scenes: SceneItem[] =
    styleId === 'animated-infographic'
      ? [
          buildScene(
            styleId,
            'title',
            { title: 'স্মার্ট শেখার **৩টি কৌশল**', subtitle: 'সহজ তথ্য ও তুলনা', icon: 'bulb' },
            { ...commonCtx, sceneIndex: 0, transitionOut: { type: 'slide', duration: 0.4 } }
          ),
          buildScene(
            styleId,
            'stat',
            { value: 3, suffix: 'x', label: 'দ্রুত শেখা', icon: 'chart' },
            { ...commonCtx, sceneIndex: 1, transitionOut: { type: 'push', duration: 0.4 } }
          ),
          buildScene(
            styleId,
            'compare',
            {
              leftTitle: 'আজ',
              leftPoints: ['অগোছালো নোট', 'কম মনোযোগ'],
              rightTitle: 'কাল',
              rightPoints: ['স্পষ্ট পরিকল্পনা', 'দ্বিগুণ গতি'],
            },
            { ...commonCtx, sceneIndex: 2, transitionOut: { type: 'fade', duration: 0.35 } }
          ),
        ]
      : [
          buildScene(
            styleId,
            'hook',
            { text: 'ছোট অভ্যাস, **বড় পরিবর্তন**' },
            { ...commonCtx, sceneIndex: 0, transitionOut: { type: 'slide', duration: 0.4 } }
          ),
          buildScene(
            styleId,
            'statement',
            { text: 'প্রতিদিন **১%** এগিয়ে যান' },
            { ...commonCtx, sceneIndex: 1, transitionOut: { type: 'wipe', duration: 0.4 } }
          ),
          buildScene(
            styleId,
            'cta',
            { text: 'আজই **শুরু করুন**', sub: 'এক ধাপ, প্রতিদিন', icon: 'sparkles' },
            { ...commonCtx, sceneIndex: 2, transitionOut: { type: 'fade', duration: 0.35 } }
          ),
        ];

  return {
    meta: {
      title: styleId === 'animated-infographic' ? 'Infographic Preview' : 'Kinetic Preview',
      aspect,
      width,
      height,
      fps: 24,
      totalDuration: 9.0,
      language: 'bn',
      palette: [palette.bg[0], palette.accent, palette.accent2, palette.text],
      fontFamily: 'Inter',
      style: styleId,
    },
    scenes,
  };
}
