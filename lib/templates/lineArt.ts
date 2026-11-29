import { z } from 'zod';
import { getIllustration, matchIllustrationName } from '@/lib/illustrations';
import {
  getDimensionsForAspect,
  SceneDocument,
  SceneItem,
  SceneLayer,
} from '@/lib/sceneSchema';
import { getPaceMultiplier, getPaletteForStyle } from '@/lib/styles';
import { AspectRatio } from '@/lib/types';
import {
  clampStr,
  isLightPalette,
  parseHighlightRuns,
  resolveAnimDuration,
  TemplateBuildContext,
} from './shared';

export const LINE_ART_TEMPLATES = [
  'title',
  'scene',
  'quote',
  'list',
  'question',
  'closing',
] as const;

const TitleSchema = z.object({
  title: z.string().min(1),
  subtitle: z.string().optional(),
  illustration: z.string().optional(),
});

const SceneSchema = z.object({
  text: z.string().min(1),
  caption: z.string().optional(),
  illustration: z.string().optional(),
});

const QuoteSchema = z.object({
  text: z.string().min(1),
  author: z.string().optional(),
  illustration: z.string().optional(),
});

const ListSchema = z.object({
  title: z.string().optional(),
  items: z.array(z.string().min(1)).min(1),
  illustration: z.string().optional(),
});

const QuestionSchema = z.object({
  question: z.string().min(1),
  sub: z.string().optional(),
  illustration: z.string().optional(),
});

const ClosingSchema = z.object({
  text: z.string().min(1),
  sub: z.string().optional(),
  illustration: z.string().optional(),
});

export function validateLineArtSlots(
  templateId: string,
  rawSlots: unknown,
  fallbackIdea: string
): { template: string; slots: Record<string, unknown> } {
  const obj = rawSlots && typeof rawSlots === 'object' ? (rawSlots as Record<string, unknown>) : {};
  const ideaFallback = clampStr(fallbackIdea, 88, 'Key Idea');

  switch (templateId) {
    case 'title': {
      const p = TitleSchema.safeParse(obj);
      return {
        template: 'title',
        slots: {
          title: clampStr(p.success ? p.data.title : ideaFallback, 78, ideaFallback),
          ...(p.success && p.data.subtitle ? { subtitle: clampStr(p.data.subtitle, 96) } : {}),
          illustration: matchIllustrationName(p.success ? p.data.illustration : obj.illustration),
        },
      };
    }
    case 'quote': {
      const p = QuoteSchema.safeParse(obj);
      return {
        template: 'quote',
        slots: {
          text: clampStr(p.success ? p.data.text : ideaFallback, 130, ideaFallback),
          ...(p.success && p.data.author ? { author: clampStr(p.data.author, 44) } : {}),
          illustration: matchIllustrationName(
            p.success ? p.data.illustration ?? 'book-open' : 'book-open'
          ),
        },
      };
    }
    case 'list': {
      const p = ListSchema.safeParse(obj);
      if (p.success) {
        return {
          template: 'list',
          slots: {
            ...(p.data.title ? { title: clampStr(p.data.title, 54) } : {}),
            items: p.data.items.slice(0, 4).map((it) => clampStr(it, 60, 'Point')),
            illustration: matchIllustrationName(p.data.illustration ?? 'sprout'),
          },
        };
      }
      return {
        template: 'scene',
        slots: { text: ideaFallback, illustration: matchIllustrationName(obj.illustration) },
      };
    }
    case 'question': {
      const p = QuestionSchema.safeParse(obj);
      return {
        template: 'question',
        slots: {
          question: clampStr(p.success ? p.data.question : ideaFallback, 100, ideaFallback),
          ...(p.success && p.data.sub ? { sub: clampStr(p.data.sub, 84) } : {}),
          illustration: matchIllustrationName(
            p.success ? p.data.illustration ?? 'question' : 'question'
          ),
        },
      };
    }
    case 'closing': {
      const p = ClosingSchema.safeParse(obj);
      return {
        template: 'closing',
        slots: {
          text: clampStr(p.success ? p.data.text : ideaFallback, 88, ideaFallback),
          ...(p.success && p.data.sub ? { sub: clampStr(p.data.sub, 88) } : {}),
          illustration: matchIllustrationName(
            p.success ? p.data.illustration ?? 'check' : 'check'
          ),
        },
      };
    }
    case 'scene':
    default: {
      const p = SceneSchema.safeParse(obj);
      return {
        template: 'scene',
        slots: {
          text: clampStr(p.success ? p.data.text : obj.title ?? ideaFallback, 115, ideaFallback),
          ...(p.success && p.data.caption ? { caption: clampStr(p.data.caption, 84) } : {}),
          illustration: matchIllustrationName(p.success ? p.data.illustration : obj.illustration),
        },
      };
    }
  }
}

export function minDurationLineArt(templateId: string, slots: Record<string, unknown>): number {
  const base =
    templateId === 'list'
      ? 4.0 + (Array.isArray(slots.items) ? Math.min(4, slots.items.length) * 0.35 : 0.7)
      : templateId === 'quote'
        ? 3.8
        : 3.1;
  return base;
}

function buildIllustrationLayers(
  sceneKey: string,
  illustrationName: string,
  x: number,
  y: number,
  size: number,
  strokeColor: string,
  accentColor: string,
  pace: TemplateBuildContext['pace'],
  duration: number
): SceneLayer[] {
  const def = getIllustration(illustrationName);
  const m = getPaceMultiplier(pace);
  const layers: SceneLayer[] = [
    {
      id: `${sceneKey}_illo_halo`,
      type: 'shape',
      shape: 'circle',
      x,
      y,
      w: size / 1080 * 1.15,
      h: size / 1080 * 1.15,
      anchor: 'center',
      fill: accentColor,
      opacity: 0.08,
      start: 0,
      end: duration,
      animations: [{ preset: 'zoomIn', start: 0, duration: 0.6 * m, easing: 'easeOut' }],
    },
  ];

  const strokeCount = Math.max(1, def.strokes.length);
  const perStrokeDur = Math.min(0.95, Math.max(0.45, (1.45 / strokeCount) * m));
  const stepGap = Math.min(0.32, (0.95 / strokeCount) * m);

  def.strokes.forEach((stroke, idx) => {
    const start = Number((0.08 + idx * stepGap).toFixed(2));
    layers.push({
      id: `${sceneKey}_illo_s${idx}`,
      type: 'path',
      d: stroke.d,
      viewBox: '0 0 100 100',
      x,
      y,
      size,
      anchor: 'center',
      stroke: idx === strokeCount - 1 && strokeCount > 2 ? accentColor : strokeColor,
      strokeWidth: (stroke.w ?? 2.6) * 1.25,
      lineCap: 'round',
      start: 0,
      end: duration,
      animations: [
        {
          preset: 'drawOn',
          start,
          duration: Number(perStrokeDur.toFixed(2)),
          easing: 'easeInOut',
        },
      ],
    });
  });

  return layers;
}

export function buildLineArtScene(
  templateId: string,
  slots: Record<string, unknown>,
  ctx: TemplateBuildContext
): SceneItem {
  const idx = ctx.sceneIndex ?? 0;
  const key = `la_${idx}_${templateId}`;
  const dur = ctx.duration ?? 3.6;
  const pal = ctx.palette;
  const m = getPaceMultiplier(ctx.pace);
  const isWide = ctx.aspect === '16:9';
  const isSquare = ctx.aspect === '1:1' || ctx.aspect === '4:5';
  const light = isLightPalette(pal);

  const background = {
    type: 'gradient' as const,
    colors: [...pal.bg],
    angle: 145,
    drift: false,
    vignette: true,
    pattern: 'paper' as const,
    blobs: [
      {
        x: idx % 2 === 0 ? 0.22 : 0.78,
        y: 0.25,
        r: 0.55,
        color: pal.accent,
        opacity: light ? 0.06 : 0.11,
      },
    ],
  };

  const layers: SceneLayer[] = [
    // Subtle minimalist frame border
    {
      id: `${key}_frame`,
      type: 'shape',
      shape: 'roundRect',
      x: 0.5,
      y: 0.5,
      w: 0.92,
      h: 0.92,
      radius: 26,
      anchor: 'center',
      stroke: light ? 'rgba(31, 36, 33, 0.09)' : 'rgba(255, 255, 255, 0.09)',
      strokeWidth: 2,
      start: 0,
      end: dur,
      animations: [{ preset: 'fadeIn', start: 0, duration: resolveAnimDuration(0.4, ctx.pace), easing: 'easeOut' }],
    },
  ];

  // Alternating sides in landscape so scenes feel alive
  const illoOnLeft = idx % 2 === 0;
  const illoName = matchIllustrationName(slots.illustration);

  switch (templateId) {
    case 'title': {
      const title = String(slots.title || 'New Story');
      const subtitle = slots.subtitle ? String(slots.subtitle) : '';
      const illoX = isWide ? 0.28 : 0.5;
      const illoY = isWide ? 0.48 : 0.31;
      const illoSize = isWide ? 340 : isSquare ? 310 : 320;
      const textX = isWide ? 0.66 : 0.5;
      const textY = isWide ? (subtitle ? 0.44 : 0.5) : subtitle ? 0.61 : 0.64;
      const maxW = isWide ? 0.44 : 0.82;
      const align = isWide ? 'left' : 'center';

      layers.push(
        ...buildIllustrationLayers(key, illoName, illoX, illoY, illoSize, pal.text, pal.accent, ctx.pace, dur),
        {
          id: `${key}_rule`,
          type: 'line',
          x: textX,
          y: isWide ? 0.29 : 0.51,
          w: isWide ? 0.1 : 0.14,
          h: 0.004,
          anchor: isWide ? 'topLeft' : 'center',
          fill: pal.accent,
          start: 0,
          end: dur,
          animations: [{ preset: 'drawOn', start: 0.15 * m, duration: 0.5 * m, easing: 'easeOut' }],
        },
        {
          id: `${key}_title`,
          type: 'text',
          x: isWide ? 0.44 : textX,
          y: textY,
          anchor: isWide ? 'topLeft' : 'center',
          align,
          runs: parseHighlightRuns(title, pal.text, 700, pal.accent),
          fontSize: isWide ? 56 : 58,
          maxWidth: maxW,
          lineHeight: 1.25,
          start: 0,
          end: dur,
          animations: [{ preset: 'writeOn', start: 0.25 * m, duration: 1.0 * m, easing: 'linear' }],
        }
      );

      if (subtitle) {
        layers.push({
          id: `${key}_sub`,
          type: 'text',
          x: isWide ? 0.44 : textX,
          y: isWide ? 0.64 : 0.77,
          anchor: isWide ? 'topLeft' : 'center',
          align,
          text: subtitle,
          color: pal.muted,
          fontSize: 30,
          fontWeight: 500,
          maxWidth: maxW,
          start: 0,
          end: dur,
          animations: [{ preset: 'fadeIn', start: 0.75 * m, duration: 0.45 * m, easing: 'easeOut' }],
        });
      }
      break;
    }

    case 'quote': {
      const text = String(slots.text || 'Thoughtful quote');
      const author = slots.author ? String(slots.author) : '';
      layers.push(
        ...buildIllustrationLayers(
          key,
          illoName || 'book-open',
          0.5,
          isWide ? 0.23 : 0.22,
          isWide ? 170 : 190,
          pal.accent2,
          pal.accent,
          ctx.pace,
          dur
        ),
        {
          id: `${key}_mark`,
          type: 'text',
          text: '“',
          x: 0.5,
          y: isWide ? 0.36 : 0.35,
          anchor: 'center',
          align: 'center',
          color: pal.accent,
          fontSize: 72,
          fontWeight: 700,
          start: 0,
          end: dur,
          animations: [{ preset: 'fadeIn', start: 0.1 * m, duration: 0.35 * m, easing: 'easeOut' }],
        },
        {
          id: `${key}_quote`,
          type: 'text',
          x: 0.5,
          y: isWide ? 0.54 : 0.54,
          anchor: 'center',
          align: 'center',
          runs: parseHighlightRuns(text, pal.text, 600, pal.accent),
          fontSize: isWide ? 44 : 46,
          italic: true,
          maxWidth: isWide ? 0.72 : 0.8,
          lineHeight: 1.32,
          start: 0,
          end: dur,
          animations: [{ preset: 'writeOn', start: 0.25 * m, duration: 1.15 * m, easing: 'linear' }],
        }
      );

      if (author) {
        layers.push({
          id: `${key}_author`,
          type: 'text',
          x: 0.5,
          y: isWide ? 0.77 : 0.76,
          anchor: 'center',
          align: 'center',
          text: `— ${author}`,
          color: pal.muted,
          fontSize: 28,
          fontWeight: 600,
          maxWidth: 0.7,
          start: 0,
          end: dur,
          animations: [{ preset: 'fadeIn', start: 0.85 * m, duration: 0.4 * m, easing: 'easeOut' }],
        });
      }
      break;
    }

    case 'list': {
      const title = slots.title ? String(slots.title) : '';
      const items = Array.isArray(slots.items) ? slots.items.map(String).slice(0, 4) : ['Point 1', 'Point 2'];
      const illoX = isWide ? 0.76 : 0.5;
      const illoY = isWide ? 0.52 : 0.21;
      const illoSize = isWide ? 280 : 190;

      layers.push(
        ...buildIllustrationLayers(key, illoName || 'sprout', illoX, illoY, illoSize, pal.text, pal.accent, ctx.pace, dur)
      );

      const listLeft = isWide ? 0.1 : 0.12;
      let cursorY = isWide ? 0.18 : 0.37;

      if (title) {
        layers.push({
          id: `${key}_title`,
          type: 'text',
          x: listLeft,
          y: cursorY,
          anchor: 'topLeft',
          align: 'left',
          runs: parseHighlightRuns(title, pal.text, 700, pal.accent),
          fontSize: isWide ? 42 : 44,
          maxWidth: isWide ? 0.5 : 0.76,
          start: 0,
          end: dur,
          animations: [{ preset: 'writeOn', start: 0.1 * m, duration: 0.65 * m, easing: 'linear' }],
        });
        cursorY += isWide ? 0.13 : 0.11;
      }

      const stepGap = isWide ? 0.14 : 0.115;
      items.forEach((item, i) => {
        const yPos = cursorY + i * stepGap;
        const startT = Number((0.25 + i * 0.28).toFixed(2)) * m;
        layers.push(
          {
            id: `${key}_dot_${i}`,
            type: 'path',
            d: 'M50 18 A32 32 0 1 0 50.1 18 Z',
            viewBox: '0 0 100 100',
            x: listLeft + 0.015,
            y: yPos + 0.025,
            size: 28,
            anchor: 'center',
            stroke: pal.accent,
            strokeWidth: 4,
            start: 0,
            end: dur,
            animations: [{ preset: 'drawOn', start: startT, duration: 0.32 * m, easing: 'easeOut' }],
          },
          {
            id: `${key}_item_${i}`,
            type: 'text',
            x: listLeft + 0.055,
            y: yPos,
            anchor: 'topLeft',
            align: 'left',
            runs: parseHighlightRuns(item, pal.text, 600, pal.accent),
            fontSize: isWide ? 32 : 34,
            maxWidth: isWide ? 0.45 : 0.72,
            start: 0,
            end: dur,
            animations: [{ preset: 'writeOn', start: startT + 0.08 * m, duration: 0.5 * m, easing: 'linear' }],
          }
        );
      });
      break;
    }

    case 'question': {
      const question = String(slots.question || 'What matters most?');
      const sub = slots.sub ? String(slots.sub) : '';
      layers.push(
        ...buildIllustrationLayers(
          key,
          illoName || 'question',
          isWide ? 0.26 : 0.5,
          isWide ? 0.5 : 0.3,
          isWide ? 300 : 280,
          pal.accent,
          pal.accent2,
          ctx.pace,
          dur
        ),
        {
          id: `${key}_q`,
          type: 'text',
          x: isWide ? 0.43 : 0.5,
          y: isWide ? 0.36 : 0.59,
          anchor: isWide ? 'topLeft' : 'center',
          align: isWide ? 'left' : 'center',
          runs: parseHighlightRuns(question, pal.text, 700, pal.accent),
          fontSize: isWide ? 50 : 52,
          maxWidth: isWide ? 0.46 : 0.82,
          lineHeight: 1.28,
          start: 0,
          end: dur,
          animations: [{ preset: 'writeOn', start: 0.25 * m, duration: 0.95 * m, easing: 'linear' }],
        }
      );

      if (sub) {
        layers.push({
          id: `${key}_sub`,
          type: 'text',
          x: isWide ? 0.43 : 0.5,
          y: isWide ? 0.62 : 0.76,
          anchor: isWide ? 'topLeft' : 'center',
          align: isWide ? 'left' : 'center',
          text: sub,
          color: pal.muted,
          fontSize: 30,
          fontWeight: 500,
          maxWidth: isWide ? 0.46 : 0.78,
          start: 0,
          end: dur,
          animations: [{ preset: 'fadeIn', start: 0.75 * m, duration: 0.4 * m, easing: 'easeOut' }],
        });
      }
      break;
    }

    case 'closing': {
      const text = String(slots.text || 'Begin Today');
      const sub = slots.sub ? String(slots.sub) : '';
      layers.push(
        ...buildIllustrationLayers(
          key,
          illoName || 'check',
          0.5,
          isWide ? 0.31 : 0.33,
          isWide ? 240 : 270,
          pal.accent2,
          pal.accent,
          ctx.pace,
          dur
        ),
        {
          id: `${key}_text`,
          type: 'text',
          x: 0.5,
          y: isWide ? 0.6 : 0.61,
          anchor: 'center',
          align: 'center',
          runs: parseHighlightRuns(text, pal.text, 700, pal.accent),
          fontSize: isWide ? 52 : 54,
          maxWidth: 0.82,
          lineHeight: 1.26,
          start: 0,
          end: dur,
          animations: [{ preset: 'writeOn', start: 0.25 * m, duration: 0.9 * m, easing: 'linear' }],
        }
      );

      if (sub) {
        layers.push({
          id: `${key}_sub`,
          type: 'text',
          x: 0.5,
          y: isWide ? 0.76 : 0.75,
          anchor: 'center',
          align: 'center',
          text: sub,
          color: pal.muted,
          fontSize: 30,
          fontWeight: 500,
          maxWidth: 0.76,
          start: 0,
          end: dur,
          animations: [{ preset: 'fadeIn', start: 0.75 * m, duration: 0.4 * m, easing: 'easeOut' }],
        });
      }
      break;
    }

    case 'scene':
    default: {
      const text = String(slots.text || 'Key reflection');
      const caption = slots.caption ? String(slots.caption) : '';
      const illoX = isWide ? (illoOnLeft ? 0.27 : 0.73) : 0.5;
      const illoY = isWide ? 0.5 : 0.32;
      const textX = isWide ? (illoOnLeft ? 0.44 : 0.1) : 0.5;
      const textY = isWide ? 0.36 : 0.62;
      const align = isWide ? 'left' : 'center';

      layers.push(
        ...buildIllustrationLayers(
          key,
          illoName,
          illoX,
          illoY,
          isWide ? 320 : isSquare ? 290 : 310,
          pal.text,
          pal.accent,
          ctx.pace,
          dur
        ),
        {
          id: `${key}_text`,
          type: 'text',
          x: textX,
          y: textY,
          anchor: isWide ? 'topLeft' : 'center',
          align,
          runs: parseHighlightRuns(text, pal.text, 600, pal.accent),
          fontSize: isWide ? 46 : 48,
          maxWidth: isWide ? 0.46 : 0.82,
          lineHeight: 1.3,
          start: 0,
          end: dur,
          animations: [{ preset: 'writeOn', start: 0.25 * m, duration: 0.95 * m, easing: 'linear' }],
        }
      );

      if (caption) {
        layers.push({
          id: `${key}_cap`,
          type: 'text',
          x: textX,
          y: isWide ? 0.65 : 0.77,
          anchor: isWide ? 'topLeft' : 'center',
          align,
          text: caption,
          color: pal.muted,
          fontSize: 28,
          fontWeight: 500,
          maxWidth: isWide ? 0.45 : 0.78,
          start: 0,
          end: dur,
          animations: [{ preset: 'fadeIn', start: 0.75 * m, duration: 0.4 * m, easing: 'easeOut' }],
        });
      }
      break;
    }
  }

  return {
    id: `scene_${idx + 1}`,
    duration: dur,
    narration: ctx.narration || '',
    template: templateId,
    slots,
    background,
    layers,
    transitionOut: ctx.transitionOut ?? { type: 'fade', duration: 0.4 },
  };
}

export function buildLineArtSampleDoc(
  aspect: AspectRatio,
  paletteId?: string
): SceneDocument {
  const palette = getPaletteForStyle('line-art', paletteId);
  const { width, height } = getDimensionsForAspect(aspect, '480p');
  const common = {
    palette,
    aspect,
    width,
    height,
    pace: 'normal' as const,
    language: 'bn',
    duration: 3.1,
  };

  const scenes: SceneItem[] = [
    buildLineArtScene(
      'title',
      {
        title: 'রাতের **নীরব** ভাবনা',
        subtitle: 'মন শান্ত রাখার সহজ উপায়',
        illustration: 'window-moon',
      },
      { ...common, sceneIndex: 0, transitionOut: { type: 'fade', duration: 0.4 } }
    ),
    buildLineArtScene(
      'scene',
      {
        text: 'প্রতিদিন একটু **নতুন** শেখা জীবন বদলায়',
        illustration: 'sprout',
      },
      { ...common, sceneIndex: 1, transitionOut: { type: 'fade', duration: 0.4 } }
    ),
    buildLineArtScene(
      'closing',
      {
        text: 'শুরু হোক **আজই**',
        sub: 'একটি শান্ত পদক্ষেপ',
        illustration: 'lantern',
      },
      { ...common, sceneIndex: 2, transitionOut: { type: 'fade', duration: 0.35 } }
    ),
  ];

  return {
    meta: {
      title: 'Line Art Preview',
      aspect,
      width,
      height,
      fps: 24,
      totalDuration: 9.3,
      language: 'bn',
      palette: [palette.bg[0], palette.accent, palette.accent2, palette.text],
      fontFamily: 'Inter',
      style: 'line-art',
    },
    scenes,
  };
}
