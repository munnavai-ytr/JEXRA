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
  parseHighlightRuns,
  TemplateBuildContext,
} from './shared';

export const WHITEBOARD_TEMPLATES = [
  'title',
  'point',
  'diagram',
  'list',
  'compare',
  'summary',
] as const;

const TitleSchema = z.object({
  title: z.string().min(1),
  subtitle: z.string().optional(),
  illustration: z.string().optional(),
});

const PointSchema = z.object({
  heading: z.string().min(1),
  note: z.string().optional(),
  illustration: z.string().optional(),
});

const DiagramSchema = z.object({
  title: z.string().optional(),
  nodes: z.array(z.string().min(1)).min(2).max(3),
  note: z.string().optional(),
});

const ListSchema = z.object({
  title: z.string().optional(),
  items: z.array(z.string().min(1)).min(1),
});

const CompareSchema = z.object({
  leftTitle: z.string().min(1),
  leftPoints: z.array(z.string().min(1)).min(1),
  rightTitle: z.string().min(1),
  rightPoints: z.array(z.string().min(1)).min(1),
});

const SummarySchema = z.object({
  text: z.string().min(1),
  sub: z.string().optional(),
  illustration: z.string().optional(),
});

export function validateWhiteboardSlots(
  templateId: string,
  rawSlots: unknown,
  fallbackIdea: string
): { template: string; slots: Record<string, unknown> } {
  const obj = rawSlots && typeof rawSlots === 'object' ? (rawSlots as Record<string, unknown>) : {};
  const ideaFallback = clampStr(fallbackIdea, 84, 'Key Concept');

  switch (templateId) {
    case 'title': {
      const p = TitleSchema.safeParse(obj);
      return {
        template: 'title',
        slots: {
          title: clampStr(p.success ? p.data.title : ideaFallback, 72, ideaFallback),
          ...(p.success && p.data.subtitle ? { subtitle: clampStr(p.data.subtitle, 90) } : {}),
          illustration: matchIllustrationName(
            p.success ? p.data.illustration ?? 'bulb' : obj.illustration ?? 'bulb'
          ),
        },
      };
    }
    case 'diagram': {
      const p = DiagramSchema.safeParse(obj);
      if (p.success) {
        return {
          template: 'diagram',
          slots: {
            ...(p.data.title ? { title: clampStr(p.data.title, 54) } : {}),
            nodes: p.data.nodes.slice(0, 3).map((n) => clampStr(n, 28, 'Step')),
            ...(p.data.note ? { note: clampStr(p.data.note, 72) } : {}),
          },
        };
      }
      return {
        template: 'point',
        slots: { heading: ideaFallback, illustration: 'gear' },
      };
    }
    case 'list': {
      const p = ListSchema.safeParse(obj);
      if (p.success) {
        return {
          template: 'list',
          slots: {
            ...(p.data.title ? { title: clampStr(p.data.title, 54) } : {}),
            items: p.data.items.slice(0, 4).map((it) => clampStr(it, 56, 'Point')),
          },
        };
      }
      return {
        template: 'point',
        slots: { heading: ideaFallback, illustration: 'check' },
      };
    }
    case 'compare': {
      const p = CompareSchema.safeParse(obj);
      if (p.success) {
        return {
          template: 'compare',
          slots: {
            leftTitle: clampStr(p.data.leftTitle, 28, 'Old'),
            leftPoints: p.data.leftPoints.slice(0, 3).map((x) => clampStr(x, 42, 'Point')),
            rightTitle: clampStr(p.data.rightTitle, 28, 'New'),
            rightPoints: p.data.rightPoints.slice(0, 3).map((x) => clampStr(x, 42, 'Point')),
          },
        };
      }
      return {
        template: 'point',
        slots: { heading: ideaFallback, illustration: 'scale' },
      };
    }
    case 'summary': {
      const p = SummarySchema.safeParse(obj);
      return {
        template: 'summary',
        slots: {
          text: clampStr(p.success ? p.data.text : ideaFallback, 96, ideaFallback),
          ...(p.success && p.data.sub ? { sub: clampStr(p.data.sub, 80) } : {}),
          illustration: matchIllustrationName(
            p.success ? p.data.illustration ?? 'check' : 'check'
          ),
        },
      };
    }
    case 'point':
    default: {
      const p = PointSchema.safeParse(obj);
      return {
        template: 'point',
        slots: {
          heading: clampStr(p.success ? p.data.heading : obj.text ?? ideaFallback, 88, ideaFallback),
          ...(p.success && p.data.note ? { note: clampStr(p.data.note, 84) } : {}),
          illustration: matchIllustrationName(p.success ? p.data.illustration : obj.illustration),
        },
      };
    }
  }
}

export function minDurationWhiteboard(templateId: string, slots: Record<string, unknown>): number {
  if (templateId === 'compare' || templateId === 'diagram') return 4.3;
  if (templateId === 'list') {
    return 4.0 + (Array.isArray(slots.items) ? Math.min(4, slots.items.length) * 0.35 : 0.7);
  }
  return 3.3;
}

function buildSketchIllustration(
  sceneKey: string,
  illustrationName: string,
  x: number,
  y: number,
  size: number,
  inkColor: string,
  accentColor: string,
  pace: TemplateBuildContext['pace'],
  duration: number
): SceneLayer[] {
  const def = getIllustration(illustrationName);
  const m = getPaceMultiplier(pace);
  const count = Math.max(1, def.strokes.length);
  const perStroke = Math.min(0.85, Math.max(0.4, (1.4 / count) * m));
  const gap = Math.min(0.32, (0.95 / count) * m);

  return def.strokes.map((stroke, idx) => {
    const start = Number((0.06 + idx * gap).toFixed(2));
    const isLast = idx === count - 1;
    const strokeCol = isLast && count > 1 ? accentColor : inkColor;
    return {
      id: `${sceneKey}_wb_s${idx}`,
      type: 'path',
      d: stroke.d,
      viewBox: '0 0 100 100',
      x,
      y,
      size,
      anchor: 'center',
      stroke: strokeCol,
      strokeWidth: (stroke.w ?? 2.8) * 1.35,
      lineCap: 'round',
      wobble: 0.38,
      ...(idx === 0 || isLast ? { pen: { color: strokeCol } } : {}),
      start: 0,
      end: duration,
      animations: [
        {
          preset: 'drawOn',
          start,
          duration: Number(perStroke.toFixed(2)),
          easing: 'easeInOut',
        },
      ],
    };
  });
}

function buildHandUnderline(
  id: string,
  x: number,
  y: number,
  size: number,
  color: string,
  startSec: number,
  pace: TemplateBuildContext['pace'],
  duration: number
): SceneLayer {
  const m = getPaceMultiplier(pace);
  return {
    id,
    type: 'path',
    d: 'M8 54 Q48 44 92 52',
    viewBox: '0 0 100 100',
    x,
    y,
    size,
    anchor: 'center',
    stroke: color,
    strokeWidth: 4.5,
    lineCap: 'round',
    wobble: 0.45,
    pen: { color },
    start: 0,
    end: duration,
    animations: [
      {
        preset: 'drawOn',
        start: startSec,
        duration: Number((0.5 * m).toFixed(2)),
        easing: 'easeOut',
      },
    ],
  };
}

export function buildWhiteboardScene(
  templateId: string,
  slots: Record<string, unknown>,
  ctx: TemplateBuildContext
): SceneItem {
  const idx = ctx.sceneIndex ?? 0;
  const key = `wb_${idx}_${templateId}`;
  const dur = ctx.duration ?? 3.8;
  const pal = ctx.palette;
  const m = getPaceMultiplier(ctx.pace);
  const isWide = ctx.aspect === '16:9';

  const background = {
    type: 'gradient' as const,
    colors: [...pal.bg],
    angle: 160,
    drift: false,
    vignette: false,
    pattern: 'board' as const,
  };

  const layers: SceneLayer[] = [];

  switch (templateId) {
    case 'title': {
      const title = String(slots.title || 'Whiteboard Topic');
      const subtitle = slots.subtitle ? String(slots.subtitle) : '';
      const illoName = matchIllustrationName(slots.illustration ?? 'bulb');
      const hasMark = title.includes('**');

      layers.push(
        ...buildSketchIllustration(
          key,
          illoName,
          isWide ? 0.26 : 0.5,
          isWide ? 0.5 : 0.29,
          isWide ? 310 : 280,
          pal.text,
          pal.accent,
          ctx.pace,
          dur
        ),
        {
          id: `${key}_title`,
          type: 'text',
          fontFamily: 'Atma',
          x: isWide ? 0.42 : 0.5,
          y: isWide ? 0.36 : 0.59,
          anchor: isWide ? 'topLeft' : 'center',
          align: isWide ? 'left' : 'center',
          runs: parseHighlightRuns(title, pal.text, 700, pal.accent),
          fontSize: isWide ? 56 : 58,
          maxWidth: isWide ? 0.48 : 0.84,
          lineHeight: 1.24,
          start: 0,
          end: dur,
          animations: [{ preset: 'writeOn', start: 0.25 * m, duration: 0.95 * m, easing: 'linear' }],
        }
      );

      if (hasMark) {
        layers.push(
          buildHandUnderline(
            `${key}_ul`,
            isWide ? 0.58 : 0.5,
            isWide ? 0.56 : 0.7,
            isWide ? 240 : 260,
            pal.accent,
            0.9 * m,
            ctx.pace,
            dur
          )
        );
      }

      if (subtitle) {
        layers.push({
          id: `${key}_sub`,
          type: 'text',
          fontFamily: 'Atma',
          x: isWide ? 0.42 : 0.5,
          y: isWide ? 0.65 : 0.78,
          anchor: isWide ? 'topLeft' : 'center',
          align: isWide ? 'left' : 'center',
          text: subtitle,
          color: pal.muted,
          fontSize: 32,
          fontWeight: 500,
          maxWidth: isWide ? 0.48 : 0.8,
          start: 0,
          end: dur,
          animations: [{ preset: 'writeOn', start: 0.85 * m, duration: 0.65 * m, easing: 'linear' }],
        });
      }
      break;
    }

    case 'diagram': {
      const title = slots.title ? String(slots.title) : '';
      const nodes = Array.isArray(slots.nodes) && slots.nodes.length >= 2
        ? slots.nodes.map(String).slice(0, 3)
        : ['Step 1', 'Step 2', 'Step 3'];
      const note = slots.note ? String(slots.note) : '';

      if (title) {
        layers.push({
          id: `${key}_title`,
          type: 'text',
          fontFamily: 'Atma',
          x: 0.5,
          y: isWide ? 0.14 : 0.12,
          anchor: 'center',
          align: 'center',
          runs: parseHighlightRuns(title, pal.text, 700, pal.accent),
          fontSize: isWide ? 44 : 46,
          maxWidth: 0.84,
          start: 0,
          end: dur,
          animations: [{ preset: 'writeOn', start: 0.05 * m, duration: 0.65 * m, easing: 'linear' }],
        });
      }

      const count = nodes.length;
      nodes.forEach((nodeText, i) => {
        const nx = isWide
          ? count === 2
            ? i === 0
              ? 0.28
              : 0.72
            : 0.2 + i * 0.3
          : 0.5;
        const ny = isWide
          ? 0.48
          : count === 2
            ? 0.36 + i * 0.28
            : 0.3 + i * 0.22;
        const startT = Number((0.2 + i * 0.42).toFixed(2)) * m;

        // Sketchy box drawn with path + marker pen
        layers.push(
          {
            id: `${key}_box_${i}`,
            type: 'path',
            d: 'M12 24 H88 V76 H12 Z',
            viewBox: '0 0 100 100',
            x: nx,
            y: ny,
            size: isWide ? 240 : 280,
            anchor: 'center',
            stroke: i === count - 1 ? pal.accent : pal.accent2,
            strokeWidth: 3.4,
            wobble: 0.42,
            pen: { color: i === count - 1 ? pal.accent : pal.accent2 },
            start: 0,
            end: dur,
            animations: [{ preset: 'drawOn', start: startT, duration: 0.45 * m, easing: 'easeOut' }],
          },
          {
            id: `${key}_node_${i}`,
            type: 'text',
            fontFamily: 'Atma',
            x: nx,
            y: ny,
            anchor: 'center',
            align: 'center',
            text: nodeText,
            color: pal.text,
            fontSize: isWide ? 28 : 32,
            fontWeight: 600,
            maxWidth: isWide ? 0.22 : 0.52,
            start: 0,
            end: dur,
            animations: [{ preset: 'writeOn', start: startT + 0.12 * m, duration: 0.45 * m, easing: 'linear' }],
          }
        );

        if (i < count - 1) {
          const ax = isWide ? nx + 0.15 : 0.5;
          const ay = isWide ? 0.48 : ny + (count === 2 ? 0.14 : 0.11);
          const arrowD = isWide
            ? 'M14 50 H82 M64 34 L84 50 L64 66'
            : 'M50 14 V82 M34 64 L50 84 L66 64';
          layers.push({
            id: `${key}_arr_${i}`,
            type: 'path',
            d: arrowD,
            viewBox: '0 0 100 100',
            x: ax,
            y: ay,
            size: isWide ? 72 : 66,
            anchor: 'center',
            stroke: pal.accent,
            strokeWidth: 4,
            wobble: 0.35,
            pen: { color: pal.accent },
            start: 0,
            end: dur,
            animations: [{ preset: 'drawOn', start: startT + 0.3 * m, duration: 0.3 * m, easing: 'easeOut' }],
          });
        }
      });

      if (note) {
        layers.push({
          id: `${key}_note`,
          type: 'text',
          fontFamily: 'Atma',
          x: 0.5,
          y: isWide ? 0.82 : 0.87,
          anchor: 'center',
          align: 'center',
          text: note,
          color: pal.muted,
          fontSize: 28,
          fontWeight: 500,
          maxWidth: 0.82,
          start: 0,
          end: dur,
          animations: [{ preset: 'fadeIn', start: 1.1 * m, duration: 0.4 * m, easing: 'easeOut' }],
        });
      }
      break;
    }

    case 'list': {
      const title = slots.title ? String(slots.title) : '';
      const items = Array.isArray(slots.items) ? slots.items.map(String).slice(0, 4) : ['Point 1', 'Point 2'];
      let cursorY = isWide ? 0.15 : 0.14;

      if (title) {
        layers.push(
          {
            id: `${key}_title`,
            type: 'text',
            fontFamily: 'Atma',
            x: 0.1,
            y: cursorY,
            anchor: 'topLeft',
            align: 'left',
            runs: parseHighlightRuns(title, pal.text, 700, pal.accent),
            fontSize: isWide ? 44 : 46,
            maxWidth: 0.8,
            start: 0,
            end: dur,
            animations: [{ preset: 'writeOn', start: 0.05 * m, duration: 0.65 * m, easing: 'linear' }],
          },
          buildHandUnderline(`${key}_ul`, 0.28, cursorY + 0.09, 200, pal.accent2, 0.45 * m, ctx.pace, dur)
        );
        cursorY += isWide ? 0.17 : 0.15;
      }

      const stepGap = isWide ? 0.16 : 0.145;
      items.forEach((item, i) => {
        const yPos = cursorY + i * stepGap;
        const startT = Number((0.25 + i * 0.34).toFixed(2)) * m;
        layers.push(
          {
            id: `${key}_chk_${i}`,
            type: 'path',
            d: 'M20 54 L42 74 L82 28',
            viewBox: '0 0 100 100',
            x: 0.13,
            y: yPos + 0.028,
            size: 42,
            anchor: 'center',
            stroke: pal.accent,
            strokeWidth: 6,
            wobble: 0.35,
            pen: { color: pal.accent },
            start: 0,
            end: dur,
            animations: [{ preset: 'drawOn', start: startT, duration: 0.35 * m, easing: 'easeOut' }],
          },
          {
            id: `${key}_item_${i}`,
            type: 'text',
            fontFamily: 'Atma',
            x: 0.19,
            y: yPos,
            anchor: 'topLeft',
            align: 'left',
            runs: parseHighlightRuns(item, pal.text, 600, pal.accent),
            fontSize: isWide ? 34 : 36,
            maxWidth: 0.72,
            start: 0,
            end: dur,
            animations: [{ preset: 'writeOn', start: startT + 0.12 * m, duration: 0.55 * m, easing: 'linear' }],
          }
        );
      });
      break;
    }

    case 'compare': {
      const leftTitle = String(slots.leftTitle || 'Before');
      const rightTitle = String(slots.rightTitle || 'After');
      const leftPoints = Array.isArray(slots.leftPoints) ? slots.leftPoints.map(String).slice(0, 3) : ['Slow'];
      const rightPoints = Array.isArray(slots.rightPoints) ? slots.rightPoints.map(String).slice(0, 3) : ['Fast'];

      // Sketch vertical divider down middle
      layers.push({
        id: `${key}_div`,
        type: 'path',
        d: 'M50 8 V92',
        viewBox: '0 0 100 100',
        x: 0.5,
        y: 0.52,
        size: isWide ? 420 : 620,
        anchor: 'center',
        stroke: pal.muted,
        strokeWidth: 2.2,
        wobble: 0.45,
        pen: { color: pal.muted },
        start: 0,
        end: dur,
        animations: [{ preset: 'drawOn', start: 0.05 * m, duration: 0.5 * m, easing: 'easeOut' }],
      });

      const cols = [
        { title: leftTitle, pts: leftPoints, cx: 0.26, col: pal.accent, delay: 0.2 },
        { title: rightTitle, pts: rightPoints, cx: 0.74, col: pal.accent2, delay: 0.7 },
      ];

      cols.forEach((c, ci) => {
        layers.push(
          {
            id: `${key}_ct_${ci}`,
            type: 'text',
            fontFamily: 'Atma',
            x: c.cx,
            y: 0.18,
            anchor: 'center',
            align: 'center',
            text: c.title,
            color: c.col,
            fontSize: isWide ? 42 : 40,
            fontWeight: 700,
            maxWidth: 0.4,
            start: 0,
            end: dur,
            animations: [{ preset: 'writeOn', start: c.delay * m, duration: 0.45 * m, easing: 'linear' }],
          },
          buildHandUnderline(`${key}_cul_${ci}`, c.cx, 0.25, 160, c.col, (c.delay + 0.2) * m, ctx.pace, dur)
        );

        c.pts.forEach((pt, pi) => {
          layers.push({
            id: `${key}_cp_${ci}_${pi}`,
            type: 'text',
            fontFamily: 'Atma',
            x: c.cx,
            y: 0.36 + pi * 0.15,
            anchor: 'center',
            align: 'center',
            text: `• ${pt}`,
            color: pal.text,
            fontSize: isWide ? 30 : 30,
            fontWeight: 500,
            maxWidth: 0.38,
            start: 0,
            end: dur,
            animations: [
              {
                preset: 'writeOn',
                start: (c.delay + 0.3 + pi * 0.22) * m,
                duration: 0.45 * m,
                easing: 'linear',
              },
            ],
          });
        });
      });
      break;
    }

    case 'summary': {
      const text = String(slots.text || 'Key Takeaway');
      const sub = slots.sub ? String(slots.sub) : '';
      const illoName = matchIllustrationName(slots.illustration ?? 'check');
      layers.push(
        ...buildSketchIllustration(key, illoName, 0.5, isWide ? 0.3 : 0.31, isWide ? 210 : 240, pal.text, pal.accent2, ctx.pace, dur),
        {
          id: `${key}_text`,
          type: 'text',
          fontFamily: 'Atma',
          x: 0.5,
          y: isWide ? 0.58 : 0.6,
          anchor: 'center',
          align: 'center',
          runs: parseHighlightRuns(text, pal.text, 700, pal.accent),
          fontSize: isWide ? 48 : 50,
          maxWidth: 0.82,
          lineHeight: 1.26,
          start: 0,
          end: dur,
          animations: [{ preset: 'writeOn', start: 0.3 * m, duration: 0.9 * m, easing: 'linear' }],
        },
        buildHandUnderline(`${key}_ul`, 0.5, isWide ? 0.72 : 0.71, 280, pal.accent, 0.95 * m, ctx.pace, dur)
      );

      if (sub) {
        layers.push({
          id: `${key}_sub`,
          type: 'text',
          fontFamily: 'Atma',
          x: 0.5,
          y: isWide ? 0.81 : 0.8,
          anchor: 'center',
          align: 'center',
          text: sub,
          color: pal.muted,
          fontSize: 30,
          fontWeight: 500,
          maxWidth: 0.78,
          start: 0,
          end: dur,
          animations: [{ preset: 'fadeIn', start: 0.9 * m, duration: 0.4 * m, easing: 'easeOut' }],
        });
      }
      break;
    }

    case 'point':
    default: {
      const heading = String(slots.heading || 'Main Idea');
      const note = slots.note ? String(slots.note) : '';
      const illoName = matchIllustrationName(slots.illustration ?? 'gear');
      const leftSide = idx % 2 === 0;
      const illoX = isWide ? (leftSide ? 0.27 : 0.73) : 0.5;
      const textX = isWide ? (leftSide ? 0.43 : 0.1) : 0.5;

      layers.push(
        ...buildSketchIllustration(
          key,
          illoName,
          illoX,
          isWide ? 0.5 : 0.3,
          isWide ? 290 : 270,
          pal.text,
          pal.accent,
          ctx.pace,
          dur
        ),
        {
          id: `${key}_head`,
          type: 'text',
          fontFamily: 'Atma',
          x: textX,
          y: isWide ? 0.35 : 0.58,
          anchor: isWide ? 'topLeft' : 'center',
          align: isWide ? 'left' : 'center',
          runs: parseHighlightRuns(heading, pal.text, 700, pal.accent),
          fontSize: isWide ? 48 : 50,
          maxWidth: isWide ? 0.46 : 0.82,
          lineHeight: 1.25,
          start: 0,
          end: dur,
          animations: [{ preset: 'writeOn', start: 0.25 * m, duration: 0.9 * m, easing: 'linear' }],
        }
      );

      if (heading.includes('**')) {
        layers.push(
          buildHandUnderline(
            `${key}_ul`,
            isWide ? textX + 0.16 : 0.5,
            isWide ? 0.56 : 0.7,
            230,
            pal.accent2,
            0.85 * m,
            ctx.pace,
            dur
          )
        );
      }

      if (note) {
        layers.push({
          id: `${key}_note`,
          type: 'text',
          fontFamily: 'Atma',
          x: textX,
          y: isWide ? 0.66 : 0.78,
          anchor: isWide ? 'topLeft' : 'center',
          align: isWide ? 'left' : 'center',
          text: note,
          color: pal.muted,
          fontSize: 30,
          fontWeight: 500,
          maxWidth: isWide ? 0.46 : 0.8,
          start: 0,
          end: dur,
          animations: [{ preset: 'writeOn', start: 0.8 * m, duration: 0.55 * m, easing: 'linear' }],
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
    transitionOut: ctx.transitionOut ?? { type: 'slide', duration: 0.4 },
  };
}

export function buildWhiteboardSampleDoc(
  aspect: AspectRatio,
  paletteId?: string
): SceneDocument {
  const palette = getPaletteForStyle('whiteboard', paletteId);
  const { width, height } = getDimensionsForAspect(aspect, '480p');
  const common = {
    palette,
    aspect,
    width,
    height,
    pace: 'normal' as const,
    language: 'bn',
    duration: 3.2,
  };

  const scenes: SceneItem[] = [
    buildWhiteboardScene(
      'title',
      {
        title: 'হাতে আঁকা **গাইড**',
        subtitle: 'জটিল বিষয় সহজভাবে বুঝুন',
        illustration: 'bulb',
      },
      { ...common, sceneIndex: 0, transitionOut: { type: 'slide', duration: 0.4 } }
    ),
    buildWhiteboardScene(
      'diagram',
      {
        title: '**৩ ধাপে** সমাধান',
        nodes: ['সমস্যা', 'পরিকল্পনা', 'সমাধান'],
        note: 'সহজ প্রবাহে সব পরিষ্কার',
      },
      { ...common, sceneIndex: 1, duration: 3.6, transitionOut: { type: 'fade', duration: 0.4 } }
    ),
    buildWhiteboardScene(
      'summary',
      {
        text: 'মূল কথা: **ধারাবাহিকতা** সবচেয়ে জরুরি',
        sub: 'প্রতিদিন একটু একটু করে এগোন',
        illustration: 'check',
      },
      { ...common, sceneIndex: 2, transitionOut: { type: 'fade', duration: 0.35 } }
    ),
  ];

  return {
    meta: {
      title: 'Whiteboard Preview',
      aspect,
      width,
      height,
      fps: 24,
      totalDuration: 10.0,
      language: 'bn',
      palette: [palette.bg[0], palette.accent, palette.accent2, palette.text],
      fontFamily: 'Atma',
      style: 'whiteboard',
    },
    scenes,
  };
}
