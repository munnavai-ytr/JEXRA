import { z } from 'zod';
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
  getContrastOnHex,
  isLightPalette,
  parseHighlightRuns,
  TemplateBuildContext,
} from './shared';

export const SCREENCAST_TEMPLATES = [
  'intro',
  'phone',
  'browser',
  'feature',
  'steps',
  'tools',
  'cta',
] as const;

const IntroSchema = z.object({
  appName: z.string().min(1),
  tagline: z.string().optional(),
  badge: z.string().optional(),
});

const PhoneSchema = z.object({
  screenTitle: z.string().min(1),
  items: z.array(z.string().min(1)).optional(),
  ctaLabel: z.string().optional(),
  caption: z.string().min(1),
});

const BrowserSchema = z.object({
  url: z.string().optional(),
  pageTitle: z.string().min(1),
  cards: z.array(z.string().min(1)).optional(),
  caption: z.string().min(1),
});

const FeatureSchema = z.object({
  featureTitle: z.string().min(1),
  detail: z.string().optional(),
  actionLabel: z.string().optional(),
  caption: z.string().optional(),
});

const StepsSchema = z.object({
  title: z.string().optional(),
  steps: z.array(z.string().min(1)).min(2).max(4),
  caption: z.string().optional(),
});

const ToolsSchema = z.object({
  title: z.string().optional(),
  tools: z.array(z.string().min(1)).min(2).max(4),
  caption: z.string().optional(),
});

const CtaSchema = z.object({
  headline: z.string().min(1),
  buttonText: z.string().optional(),
  sub: z.string().optional(),
});

const CURSOR_PATH_D = 'M18 12 L18 78 L36 62 L52 88 L64 81 L48 55 L74 53 Z';

export function validateScreencastSlots(
  templateId: string,
  rawSlots: unknown,
  fallbackIdea: string
): { template: string; slots: Record<string, unknown> } {
  const obj = rawSlots && typeof rawSlots === 'object' ? (rawSlots as Record<string, unknown>) : {};
  const ideaFallback = clampStr(fallbackIdea, 76, 'App Feature');

  switch (templateId) {
    case 'intro': {
      const p = IntroSchema.safeParse(obj);
      return {
        template: 'intro',
        slots: {
          appName: clampStr(p.success ? p.data.appName : obj.title ?? ideaFallback, 44, ideaFallback),
          ...(p.success && p.data.tagline ? { tagline: clampStr(p.data.tagline, 80) } : {}),
          ...(p.success && p.data.badge ? { badge: clampStr(p.data.badge, 24) } : {}),
        },
      };
    }
    case 'phone': {
      const p = PhoneSchema.safeParse(obj);
      return {
        template: 'phone',
        slots: {
          screenTitle: clampStr(p.success ? p.data.screenTitle : ideaFallback, 34, ideaFallback),
          items:
            p.success && p.data.items && p.data.items.length > 0
              ? p.data.items.slice(0, 3).map((s) => clampStr(s, 36, 'Item'))
              : ['Dashboard', 'Quick Action'],
          ctaLabel: clampStr(p.success ? p.data.ctaLabel : 'Continue', 22, 'Continue'),
          caption: clampStr(p.success ? p.data.caption : ideaFallback, 72, ideaFallback),
        },
      };
    }
    case 'browser': {
      const p = BrowserSchema.safeParse(obj);
      return {
        template: 'browser',
        slots: {
          url: clampStr(p.success ? p.data.url : 'app.demo.io', 32, 'app.demo.io'),
          pageTitle: clampStr(p.success ? p.data.pageTitle : ideaFallback, 42, ideaFallback),
          cards:
            p.success && p.data.cards && p.data.cards.length > 0
              ? p.data.cards.slice(0, 3).map((c) => clampStr(c, 28, 'Card'))
              : ['Overview', 'Analytics'],
          caption: clampStr(p.success ? p.data.caption : ideaFallback, 72, ideaFallback),
        },
      };
    }
    case 'steps': {
      const p = StepsSchema.safeParse(obj);
      if (p.success) {
        return {
          template: 'steps',
          slots: {
            ...(p.data.title ? { title: clampStr(p.data.title, 48) } : {}),
            steps: p.data.steps.slice(0, 4).map((s) => clampStr(s, 48, 'Step')),
            ...(p.data.caption ? { caption: clampStr(p.data.caption, 72) } : {}),
          },
        };
      }
      return {
        template: 'feature',
        slots: { featureTitle: ideaFallback, actionLabel: 'Try Now' },
      };
    }
    case 'tools': {
      const p = ToolsSchema.safeParse(obj);
      if (p.success) {
        return {
          template: 'tools',
          slots: {
            ...(p.data.title ? { title: clampStr(p.data.title, 48) } : {}),
            tools: p.data.tools.slice(0, 4).map((t) => clampStr(t, 28, 'Tool')),
            ...(p.success && p.data.caption ? { caption: clampStr(p.data.caption, 72) } : {}),
          },
        };
      }
      return {
        template: 'feature',
        slots: { featureTitle: ideaFallback, actionLabel: 'Open' },
      };
    }
    case 'cta': {
      const p = CtaSchema.safeParse(obj);
      return {
        template: 'cta',
        slots: {
          headline: clampStr(p.success ? p.data.headline : ideaFallback, 72, ideaFallback),
          buttonText: clampStr(p.success ? p.data.buttonText : 'Start Free', 26, 'Start Free'),
          ...(p.success && p.data.sub ? { sub: clampStr(p.data.sub, 72) } : {}),
        },
      };
    }
    case 'feature':
    default: {
      const p = FeatureSchema.safeParse(obj);
      return {
        template: 'feature',
        slots: {
          featureTitle: clampStr(
            p.success ? p.data.featureTitle : obj.title ?? ideaFallback,
            56,
            ideaFallback
          ),
          ...(p.success && p.data.detail ? { detail: clampStr(p.data.detail, 76) } : {}),
          actionLabel: clampStr(p.success ? p.data.actionLabel : 'Activate', 22, 'Activate'),
          ...(p.success && p.data.caption ? { caption: clampStr(p.data.caption, 72) } : {}),
        },
      };
    }
  }
}

export function minDurationScreencast(templateId: string, slots: Record<string, unknown>): number {
  if (templateId === 'steps') {
    return 4.0 + (Array.isArray(slots.steps) ? Math.min(4, slots.steps.length) * 0.3 : 0.6);
  }
  if (templateId === 'phone' || templateId === 'browser') return 3.8;
  return 3.2;
}

function buildCaptionPillLayers(
  key: string,
  caption: string,
  pal: TemplateBuildContext['palette'],
  pace: TemplateBuildContext['pace'],
  duration: number
): SceneLayer[] {
  const m = getPaceMultiplier(pace);
  const light = isLightPalette(pal);
  return [
    {
      id: `${key}_cap_pill`,
      type: 'shape',
      shape: 'roundRect',
      x: 0.5,
      y: 0.89,
      w: 0.86,
      h: 0.082,
      radius: 24,
      anchor: 'center',
      fill: light ? 'rgba(15, 23, 42, 0.92)' : 'rgba(24, 26, 36, 0.92)',
      stroke: pal.accent,
      strokeWidth: 2,
      start: 0,
      end: duration,
      animations: [{ preset: 'slideUp', start: 0.15 * m, duration: 0.4 * m, easing: 'easeOut' }],
    },
    {
      id: `${key}_cap_txt`,
      type: 'text',
      x: 0.5,
      y: 0.89,
      anchor: 'center',
      align: 'center',
      text: caption,
      color: '#F8FAFC',
      fontSize: 28,
      fontWeight: 600,
      maxWidth: 0.78,
      start: 0,
      end: duration,
      animations: [{ preset: 'fadeIn', start: 0.25 * m, duration: 0.35 * m, easing: 'easeOut' }],
    },
  ];
}

function buildCursorAndTapLayers(
  key: string,
  fromX: number,
  fromY: number,
  tapX: number,
  tapY: number,
  tapTime: number,
  accentColor: string,
  pace: TemplateBuildContext['pace'],
  duration: number
): SceneLayer[] {
  const m = getPaceMultiplier(pace);
  const tTap = Number((tapTime * m).toFixed(2));
  return [
    {
      id: `${key}_ripple`,
      type: 'shape',
      shape: 'circle',
      x: tapX,
      y: tapY,
      w: 0.08,
      h: 0.08,
      anchor: 'center',
      stroke: accentColor,
      strokeWidth: 4,
      start: tTap,
      end: duration,
      animations: [
        { preset: 'ripple', start: tTap, duration: Number((0.65 * m).toFixed(2)), easing: 'easeOut' },
      ],
    },
    {
      id: `${key}_cursor`,
      type: 'path',
      d: CURSOR_PATH_D,
      viewBox: '0 0 100 100',
      x: fromX,
      y: fromY,
      size: 46,
      anchor: 'center',
      fill: '#FFFFFF',
      stroke: '#09090b',
      strokeWidth: 4.5,
      shadow: { color: 'rgba(0,0,0,0.45)', blur: 8, y: 3 },
      motion: [
        { t: 0.15 * m, x: fromX, y: fromY, easing: 'easeInOut' },
        { t: tTap - 0.1 * m, x: tapX, y: tapY, easing: 'easeInOut' },
      ],
      start: 0,
      end: duration,
      animations: [
        { preset: 'fadeIn', start: 0.1 * m, duration: 0.25 * m, easing: 'easeOut' },
        { preset: 'press', start: tTap, duration: Number((0.35 * m).toFixed(2)), easing: 'easeInOut' },
      ],
    },
  ];
}

export function buildScreencastScene(
  templateId: string,
  slots: Record<string, unknown>,
  ctx: TemplateBuildContext
): SceneItem {
  const idx = ctx.sceneIndex ?? 0;
  const key = `sc_${idx}_${templateId}`;
  const dur = ctx.duration ?? 3.6;
  const pal = ctx.palette;
  const m = getPaceMultiplier(ctx.pace);
  const isWide = ctx.aspect === '16:9';
  const light = isLightPalette(pal);

  const background = {
    type: 'gradient' as const,
    colors: [...pal.bg],
    angle: 135,
    drift: true,
    vignette: true,
    pattern: pal.id === 'neon-dev' ? ('grid' as const) : ('dots' as const),
    blobs: [
      {
        x: idx % 2 === 0 ? 0.2 : 0.8,
        y: 0.22,
        r: 0.56,
        color: pal.accent,
        opacity: light ? 0.08 : 0.16,
      },
      {
        x: idx % 2 === 0 ? 0.82 : 0.18,
        y: 0.78,
        r: 0.5,
        color: pal.accent2,
        opacity: light ? 0.07 : 0.12,
      },
    ],
  };

  const layers: SceneLayer[] = [];
  let camera: SceneItem['camera'];

  switch (templateId) {
    case 'intro': {
      const appName = String(slots.appName || 'App Demo');
      const tagline = slots.tagline ? String(slots.tagline) : '';
      const badge = slots.badge ? String(slots.badge) : 'LIVE DEMO';

      layers.push(
        {
          id: `${key}_badge_bg`,
          type: 'shape',
          shape: 'roundRect',
          x: 0.5,
          y: 0.28,
          w: isWide ? 0.18 : 0.34,
          h: 0.055,
          radius: 99,
          anchor: 'center',
          fill: pal.card,
          stroke: pal.accent,
          strokeWidth: 2,
          start: 0,
          end: dur,
          animations: [{ preset: 'popIn', start: 0.05 * m, duration: 0.38 * m, easing: 'backOut' }],
        },
        {
          id: `${key}_badge_dot`,
          type: 'shape',
          shape: 'circle',
          x: isWide ? 0.44 : 0.38,
          y: 0.28,
          w: 0.016,
          h: 0.016,
          anchor: 'center',
          fill: pal.accent2,
          start: 0,
          end: dur,
          animations: [{ preset: 'pulse', start: 0.2 * m, duration: 1.0, easing: 'easeInOut' }],
        },
        {
          id: `${key}_badge_txt`,
          type: 'text',
          x: 0.51,
          y: 0.28,
          anchor: 'center',
          align: 'center',
          text: badge,
          color: pal.accent,
          fontSize: 22,
          fontWeight: 700,
          maxWidth: 0.3,
          start: 0,
          end: dur,
          animations: [{ preset: 'fadeIn', start: 0.1 * m, duration: 0.3 * m, easing: 'easeOut' }],
        },
        {
          id: `${key}_app`,
          type: 'text',
          x: 0.5,
          y: 0.47,
          anchor: 'center',
          align: 'center',
          runs: parseHighlightRuns(appName, pal.text, 800, pal.accent),
          fontSize: isWide ? 74 : 70,
          maxWidth: 0.84,
          lineHeight: 1.18,
          start: 0,
          end: dur,
          animations: [{ preset: 'slideUp', start: 0.18 * m, duration: 0.45 * m, easing: 'easeOut' }],
        }
      );

      if (tagline) {
        layers.push({
          id: `${key}_tag`,
          type: 'text',
          x: 0.5,
          y: 0.65,
          anchor: 'center',
          align: 'center',
          text: tagline,
          color: pal.muted,
          fontSize: 34,
          fontWeight: 500,
          maxWidth: 0.78,
          start: 0,
          end: dur,
          animations: [{ preset: 'fadeIn', start: 0.45 * m, duration: 0.4 * m, easing: 'easeOut' }],
        });
      }
      break;
    }

    case 'phone': {
      const screenTitle = String(slots.screenTitle || 'Dashboard');
      const items = Array.isArray(slots.items) ? slots.items.map(String).slice(0, 3) : ['Analytics', 'Reports'];
      const ctaLabel = String(slots.ctaLabel || 'Continue');
      const caption = String(slots.caption || 'Tap to continue');

      const phoneW = isWide ? 0.3 : 0.58;
      const phoneH = isWide ? 0.7 : 0.66;
      const phoneY = 0.44;

      layers.push({
        id: `${key}_phone_shell`,
        type: 'shape',
        shape: 'roundRect',
        x: 0.5,
        y: phoneY,
        w: phoneW,
        h: phoneH,
        radius: 36,
        anchor: 'center',
        fill: pal.card,
        stroke: light ? 'rgba(15, 23, 42, 0.18)' : 'rgba(255, 255, 255, 0.18)',
        strokeWidth: 4,
        shadow: { color: 'rgba(0,0,0,0.45)', blur: 24, y: 12 },
        start: 0,
        end: dur,
        animations: [{ preset: 'zoomIn', start: 0.05 * m, duration: 0.45 * m, easing: 'easeOut' }],
      });

      if (ctx.uploadedImageId) {
        layers.push({
          id: `${key}_phone_img`,
          type: 'image',
          imageId: ctx.uploadedImageId,
          x: 0.5,
          y: phoneY,
          w: phoneW - 0.03,
          h: phoneH - 0.04,
          radius: 26,
          anchor: 'center',
          start: 0,
          end: dur,
          animations: [{ preset: 'fadeIn', start: 0.15 * m, duration: 0.4 * m, easing: 'easeOut' }],
        });
      } else {
        // Notch pill + screen header + UI rows + CTA button
        layers.push(
          {
            id: `${key}_notch`,
            type: 'shape',
            shape: 'roundRect',
            x: 0.5,
            y: phoneY - phoneH / 2 + 0.035,
            w: phoneW * 0.34,
            h: 0.018,
            radius: 12,
            anchor: 'center',
            fill: light ? 'rgba(15,23,42,0.16)' : 'rgba(255,255,255,0.16)',
            start: 0,
            end: dur,
            animations: [],
          },
          {
            id: `${key}_scr_title`,
            type: 'text',
            x: 0.5,
            y: phoneY - phoneH / 2 + 0.095,
            anchor: 'center',
            align: 'center',
            text: screenTitle,
            color: pal.text,
            fontSize: isWide ? 28 : 34,
            fontWeight: 700,
            maxWidth: phoneW * 0.84,
            start: 0,
            end: dur,
            animations: [{ preset: 'fadeIn', start: 0.2 * m, duration: 0.35 * m, easing: 'easeOut' }],
          }
        );

        items.forEach((it, i) => {
          const rowY = phoneY - 0.08 + i * 0.115;
          layers.push(
            {
              id: `${key}_row_${i}`,
              type: 'shape',
              shape: 'roundRect',
              x: 0.5,
              y: rowY,
              w: phoneW * 0.84,
              h: 0.085,
              radius: 14,
              anchor: 'center',
              fill: light ? 'rgba(15, 23, 42, 0.05)' : 'rgba(255, 255, 255, 0.06)',
              stroke: i === 0 ? pal.accent : undefined,
              strokeWidth: 2,
              start: 0,
              end: dur,
              animations: [
                { preset: 'slideUp', start: (0.25 + i * 0.14) * m, duration: 0.35 * m, easing: 'easeOut' },
              ],
            },
            {
              id: `${key}_row_t_${i}`,
              type: 'text',
              x: 0.5,
              y: rowY,
              anchor: 'center',
              align: 'center',
              text: it,
              color: pal.text,
              fontSize: isWide ? 22 : 26,
              fontWeight: 600,
              maxWidth: phoneW * 0.74,
              start: 0,
              end: dur,
              animations: [
                { preset: 'fadeIn', start: (0.3 + i * 0.14) * m, duration: 0.3 * m, easing: 'easeOut' },
              ],
            }
          );
        });
      }

      const btnY = phoneY + phoneH / 2 - 0.085;
      layers.push(
        {
          id: `${key}_cta_btn`,
          type: 'shape',
          shape: 'roundRect',
          x: 0.5,
          y: btnY,
          w: phoneW * 0.76,
          h: 0.068,
          radius: 16,
          anchor: 'center',
          fill: pal.accent,
          start: 0,
          end: dur,
          animations: [
            { preset: 'popIn', start: 0.45 * m, duration: 0.35 * m, easing: 'backOut' },
            { preset: 'press', start: 1.45 * m, duration: 0.35 * m, easing: 'easeInOut' },
          ],
        },
        {
          id: `${key}_cta_txt`,
          type: 'text',
          x: 0.5,
          y: btnY,
          anchor: 'center',
          align: 'center',
          text: ctaLabel,
          color: getContrastOnHex(pal.accent),
          fontSize: isWide ? 22 : 26,
          fontWeight: 700,
          maxWidth: phoneW * 0.68,
          start: 0,
          end: dur,
          animations: [{ preset: 'fadeIn', start: 0.5 * m, duration: 0.3 * m, easing: 'easeOut' }],
        }
      );

      camera = [
        { t: 0.2 * m, zoom: 1, cx: 0.5, cy: 0.5, easing: 'easeInOut' },
        { t: 1.2 * m, zoom: 1.16, cx: 0.5, cy: btnY, easing: 'easeInOut' },
        { t: 2.3 * m, zoom: 1.0, cx: 0.5, cy: 0.5, easing: 'easeInOut' },
      ];

      layers.push(
        ...buildCursorAndTapLayers(key, 0.72, 0.25, 0.52, btnY, 1.45, pal.accent2, ctx.pace, dur),
        ...buildCaptionPillLayers(key, caption, pal, ctx.pace, dur)
      );
      break;
    }

    case 'browser': {
      const url = String(slots.url || 'app.demo.io');
      const pageTitle = String(slots.pageTitle || 'Workspace');
      const cards = Array.isArray(slots.cards) ? slots.cards.map(String).slice(0, 3) : ['Projects', 'Export'];
      const caption = String(slots.caption || 'Clean web dashboard');

      const winW = isWide ? 0.74 : 0.88;
      const winH = isWide ? 0.64 : 0.52;
      const winY = 0.44;

      layers.push(
        {
          id: `${key}_win`,
          type: 'shape',
          shape: 'roundRect',
          x: 0.5,
          y: winY,
          w: winW,
          h: winH,
          radius: 22,
          anchor: 'center',
          fill: pal.card,
          stroke: light ? 'rgba(15, 23, 42, 0.15)' : 'rgba(255, 255, 255, 0.14)',
          strokeWidth: 3,
          shadow: { color: 'rgba(0,0,0,0.4)', blur: 22, y: 10 },
          start: 0,
          end: dur,
          animations: [{ preset: 'zoomIn', start: 0.05 * m, duration: 0.45 * m, easing: 'easeOut' }],
        },
        // Top URL bar
        {
          id: `${key}_bar`,
          type: 'shape',
          shape: 'roundRect',
          x: 0.5,
          y: winY - winH / 2 + 0.055,
          w: winW * 0.56,
          h: 0.042,
          radius: 10,
          anchor: 'center',
          fill: light ? 'rgba(15,23,42,0.06)' : 'rgba(255,255,255,0.07)',
          start: 0,
          end: dur,
          animations: [],
        },
        {
          id: `${key}_url`,
          type: 'text',
          x: 0.5,
          y: winY - winH / 2 + 0.055,
          anchor: 'center',
          align: 'center',
          text: url,
          color: pal.muted,
          fontSize: 20,
          fontWeight: 500,
          maxWidth: winW * 0.5,
          start: 0,
          end: dur,
          animations: [{ preset: 'typewriter', start: 0.1 * m, duration: 0.55 * m, easing: 'linear' }],
        }
      );

      // Traffic dots
      ['#EF4444', '#F59E0B', '#10B981'].forEach((col, di) => {
        layers.push({
          id: `${key}_td_${di}`,
          type: 'shape',
          shape: 'circle',
          x: 0.5 - winW / 2 + 0.04 + di * 0.028,
          y: winY - winH / 2 + 0.055,
          w: 0.013,
          h: 0.013,
          anchor: 'center',
          fill: col,
          start: 0,
          end: dur,
          animations: [],
        });
      });

      if (ctx.uploadedImageId) {
        layers.push({
          id: `${key}_win_img`,
          type: 'image',
          imageId: ctx.uploadedImageId,
          x: 0.5,
          y: winY + 0.04,
          w: winW - 0.04,
          h: winH - 0.12,
          radius: 14,
          anchor: 'center',
          start: 0,
          end: dur,
          animations: [{ preset: 'fadeIn', start: 0.2 * m, duration: 0.4 * m, easing: 'easeOut' }],
        });
      } else {
        layers.push({
          id: `${key}_ptitle`,
          type: 'text',
          x: 0.5,
          y: winY - 0.08,
          anchor: 'center',
          align: 'center',
          runs: parseHighlightRuns(pageTitle, pal.text, 700, pal.accent),
          fontSize: isWide ? 34 : 36,
          maxWidth: winW * 0.84,
          start: 0,
          end: dur,
          animations: [{ preset: 'fadeIn', start: 0.25 * m, duration: 0.4 * m, easing: 'easeOut' }],
        });

        const cardCount = cards.length;
        cards.forEach((cLabel, ci) => {
          const cx = 0.5 + (ci - (cardCount - 1) / 2) * (winW / Math.max(2.2, cardCount + 0.3));
          const cy = winY + 0.09;
          layers.push(
            {
              id: `${key}_card_${ci}`,
              type: 'shape',
              shape: 'roundRect',
              x: cx,
              y: cy,
              w: winW / (cardCount + 0.6),
              h: winH * 0.34,
              radius: 16,
              anchor: 'center',
              fill: light ? 'rgba(15,23,42,0.04)' : 'rgba(255,255,255,0.06)',
              stroke: ci === 0 ? pal.accent : pal.accent2,
              strokeWidth: 2,
              start: 0,
              end: dur,
              animations: [
                { preset: 'popIn', start: (0.35 + ci * 0.15) * m, duration: 0.38 * m, easing: 'backOut' },
              ],
            },
            {
              id: `${key}_clbl_${ci}`,
              type: 'text',
              x: cx,
              y: cy,
              anchor: 'center',
              align: 'center',
              text: cLabel,
              color: pal.text,
              fontSize: isWide ? 22 : 24,
              fontWeight: 600,
              maxWidth: winW / (cardCount + 0.8),
              start: 0,
              end: dur,
              animations: [
                { preset: 'fadeIn', start: (0.42 + ci * 0.15) * m, duration: 0.3 * m, easing: 'easeOut' },
              ],
            }
          );
        });
      }

      camera = [
        { t: 0.25 * m, zoom: 1, cx: 0.5, cy: 0.5, easing: 'easeInOut' },
        { t: 1.3 * m, zoom: 1.15, cx: 0.5, cy: winY + 0.06, easing: 'easeInOut' },
        { t: 2.4 * m, zoom: 1, cx: 0.5, cy: 0.5, easing: 'easeInOut' },
      ];

      layers.push(
        ...buildCursorAndTapLayers(key, 0.22, 0.3, 0.5, winY + 0.09, 1.35, pal.accent, ctx.pace, dur),
        ...buildCaptionPillLayers(key, caption, pal, ctx.pace, dur)
      );
      break;
    }

    case 'steps': {
      const title = slots.title ? String(slots.title) : 'Quick Workflow';
      const steps = Array.isArray(slots.steps) ? slots.steps.map(String).slice(0, 4) : ['Sign in', 'Create', 'Export'];
      const caption = slots.caption ? String(slots.caption) : '';

      layers.push({
        id: `${key}_title`,
        type: 'text',
        x: 0.5,
        y: 0.15,
        anchor: 'center',
        align: 'center',
        runs: parseHighlightRuns(title, pal.text, 700, pal.accent),
        fontSize: isWide ? 46 : 48,
        maxWidth: 0.84,
        start: 0,
        end: dur,
        animations: [{ preset: 'slideUp', start: 0.05 * m, duration: 0.4 * m, easing: 'easeOut' }],
      });

      const gap = isWide ? 0.16 : 0.13;
      steps.forEach((step, i) => {
        const sy = (caption ? 0.29 : 0.32) + i * gap;
        const st = Number((0.2 + i * 0.28).toFixed(2)) * m;
        layers.push(
          {
            id: `${key}_card_${i}`,
            type: 'shape',
            shape: 'roundRect',
            x: 0.5,
            y: sy,
            w: isWide ? 0.72 : 0.84,
            h: 0.095,
            radius: 18,
            anchor: 'center',
            fill: pal.card,
            stroke: i === steps.length - 1 ? pal.accent : 'rgba(255,255,255,0.1)',
            strokeWidth: 2,
            start: 0,
            end: dur,
            animations: [{ preset: 'slideLeft', start: st, duration: 0.38 * m, easing: 'easeOut' }],
          },
          {
            id: `${key}_num_${i}`,
            type: 'text',
            x: isWide ? 0.19 : 0.14,
            y: sy,
            anchor: 'center',
            align: 'center',
            text: `0${i + 1}`,
            color: pal.accent,
            fontSize: 28,
            fontWeight: 800,
            start: 0,
            end: dur,
            animations: [{ preset: 'popIn', start: st + 0.05 * m, duration: 0.3 * m, easing: 'backOut' }],
          },
          {
            id: `${key}_stxt_${i}`,
            type: 'text',
            x: isWide ? 0.25 : 0.21,
            y: sy,
            anchor: 'center',
            align: 'left',
            text: step,
            color: pal.text,
            fontSize: isWide ? 28 : 30,
            fontWeight: 600,
            maxWidth: isWide ? 0.56 : 0.64,
            start: 0,
            end: dur,
            animations: [{ preset: 'fadeIn', start: st + 0.1 * m, duration: 0.3 * m, easing: 'easeOut' }],
          }
        );
      });

      if (caption) {
        layers.push(...buildCaptionPillLayers(key, caption, pal, ctx.pace, dur));
      }
      break;
    }

    case 'tools': {
      const title = slots.title ? String(slots.title) : 'Built-in Tools';
      const tools = Array.isArray(slots.tools) ? slots.tools.map(String).slice(0, 4) : ['Auto Edit', 'Export MP4'];
      const caption = slots.caption ? String(slots.caption) : '';

      layers.push({
        id: `${key}_title`,
        type: 'text',
        x: 0.5,
        y: 0.17,
        anchor: 'center',
        align: 'center',
        runs: parseHighlightRuns(title, pal.text, 700, pal.accent),
        fontSize: isWide ? 48 : 48,
        maxWidth: 0.84,
        start: 0,
        end: dur,
        animations: [{ preset: 'slideUp', start: 0.05 * m, duration: 0.4 * m, easing: 'easeOut' }],
      });

      const cols = 2;
      tools.forEach((tool, i) => {
        const col = i % cols;
        const row = Math.floor(i / cols);
        const tx = col === 0 ? 0.3 : 0.7;
        const ty = 0.42 + row * 0.2;
        const st = Number((0.2 + i * 0.18).toFixed(2)) * m;

        layers.push(
          {
            id: `${key}_tbox_${i}`,
            type: 'shape',
            shape: 'roundRect',
            x: tx,
            y: ty,
            w: isWide ? 0.34 : 0.38,
            h: 0.14,
            radius: 20,
            anchor: 'center',
            fill: pal.card,
            stroke: i % 2 === 0 ? pal.accent : pal.accent2,
            strokeWidth: 2.5,
            start: 0,
            end: dur,
            animations: [{ preset: 'popIn', start: st, duration: 0.38 * m, easing: 'backOut' }],
          },
          {
            id: `${key}_ttxt_${i}`,
            type: 'text',
            x: tx,
            y: ty,
            anchor: 'center',
            align: 'center',
            text: tool,
            color: pal.text,
            fontSize: isWide ? 28 : 28,
            fontWeight: 700,
            maxWidth: 0.32,
            start: 0,
            end: dur,
            animations: [{ preset: 'fadeIn', start: st + 0.08 * m, duration: 0.3 * m, easing: 'easeOut' }],
          }
        );
      });

      if (caption) {
        layers.push(...buildCaptionPillLayers(key, caption, pal, ctx.pace, dur));
      }
      break;
    }

    case 'cta': {
      const headline = String(slots.headline || 'Try It Today');
      const buttonText = String(slots.buttonText || 'Get Started');
      const sub = slots.sub ? String(slots.sub) : '';

      layers.push(
        {
          id: `${key}_head`,
          type: 'text',
          x: 0.5,
          y: 0.34,
          anchor: 'center',
          align: 'center',
          runs: parseHighlightRuns(headline, pal.text, 800, pal.accent),
          fontSize: isWide ? 58 : 58,
          maxWidth: 0.84,
          lineHeight: 1.2,
          start: 0,
          end: dur,
          animations: [{ preset: 'slideUp', start: 0.1 * m, duration: 0.45 * m, easing: 'easeOut' }],
        },
        {
          id: `${key}_btn`,
          type: 'shape',
          shape: 'roundRect',
          x: 0.5,
          y: 0.58,
          w: isWide ? 0.34 : 0.62,
          h: 0.095,
          radius: 99,
          anchor: 'center',
          gradient: { colors: [pal.accent, pal.accent2], angle: 135 },
          glow: pal.accent,
          start: 0,
          end: dur,
          animations: [
            { preset: 'popIn', start: 0.35 * m, duration: 0.4 * m, easing: 'backOut' },
            { preset: 'press', start: 1.45 * m, duration: 0.35 * m, easing: 'easeInOut' },
          ],
        },
        {
          id: `${key}_btn_txt`,
          type: 'text',
          x: 0.5,
          y: 0.58,
          anchor: 'center',
          align: 'center',
          text: buttonText,
          color: getContrastOnHex(pal.accent),
          fontSize: 32,
          fontWeight: 800,
          maxWidth: 0.5,
          start: 0,
          end: dur,
          animations: [{ preset: 'fadeIn', start: 0.42 * m, duration: 0.3 * m, easing: 'easeOut' }],
        },
        ...buildCursorAndTapLayers(key, 0.74, 0.32, 0.52, 0.58, 1.45, pal.accent2, ctx.pace, dur)
      );

      if (sub) {
        layers.push({
          id: `${key}_sub`,
          type: 'text',
          x: 0.5,
          y: 0.74,
          anchor: 'center',
          align: 'center',
          text: sub,
          color: pal.muted,
          fontSize: 28,
          fontWeight: 500,
          maxWidth: 0.78,
          start: 0,
          end: dur,
          animations: [{ preset: 'fadeIn', start: 0.7 * m, duration: 0.4 * m, easing: 'easeOut' }],
        });
      }
      break;
    }

    case 'feature':
    default: {
      const featureTitle = String(slots.featureTitle || 'Smart Feature');
      const detail = slots.detail ? String(slots.detail) : '';
      const actionLabel = String(slots.actionLabel || 'Run');
      const caption = slots.caption ? String(slots.caption) : '';

      const cardW = isWide ? 0.68 : 0.84;
      const cardY = caption ? 0.44 : 0.48;

      layers.push(
        {
          id: `${key}_fcard`,
          type: 'shape',
          shape: 'roundRect',
          x: 0.5,
          y: cardY,
          w: cardW,
          h: 0.44,
          radius: 28,
          anchor: 'center',
          fill: pal.card,
          stroke: pal.accent,
          strokeWidth: 2.5,
          shadow: { color: 'rgba(0,0,0,0.38)', blur: 20, y: 10 },
          start: 0,
          end: dur,
          animations: [{ preset: 'zoomIn', start: 0.08 * m, duration: 0.42 * m, easing: 'easeOut' }],
        },
        // Typing caret/input bar inside card
        {
          id: `${key}_input`,
          type: 'shape',
          shape: 'roundRect',
          x: 0.5,
          y: cardY - 0.1,
          w: cardW * 0.82,
          h: 0.065,
          radius: 14,
          anchor: 'center',
          fill: light ? 'rgba(15,23,42,0.06)' : 'rgba(255,255,255,0.06)',
          start: 0,
          end: dur,
          animations: [],
        },
        {
          id: `${key}_ftitle`,
          type: 'text',
          x: 0.5,
          y: cardY - 0.1,
          anchor: 'center',
          align: 'center',
          text: featureTitle,
          color: pal.text,
          fontSize: isWide ? 28 : 30,
          fontWeight: 700,
          maxWidth: cardW * 0.74,
          start: 0,
          end: dur,
          animations: [{ preset: 'typewriter', start: 0.18 * m, duration: 0.7 * m, easing: 'linear' }],
        },
        {
          id: `${key}_act_btn`,
          type: 'shape',
          shape: 'roundRect',
          x: 0.5,
          y: cardY + 0.11,
          w: cardW * 0.46,
          h: 0.072,
          radius: 16,
          anchor: 'center',
          fill: pal.accent,
          start: 0,
          end: dur,
          animations: [
            { preset: 'popIn', start: 0.4 * m, duration: 0.35 * m, easing: 'backOut' },
            { preset: 'press', start: 1.4 * m, duration: 0.35 * m, easing: 'easeInOut' },
          ],
        },
        {
          id: `${key}_act_txt`,
          type: 'text',
          x: 0.5,
          y: cardY + 0.11,
          anchor: 'center',
          align: 'center',
          text: actionLabel,
          color: getContrastOnHex(pal.accent),
          fontSize: 26,
          fontWeight: 700,
          maxWidth: cardW * 0.4,
          start: 0,
          end: dur,
          animations: [{ preset: 'fadeIn', start: 0.45 * m, duration: 0.3 * m, easing: 'easeOut' }],
        },
        ...buildCursorAndTapLayers(key, 0.25, 0.3, 0.52, cardY + 0.11, 1.4, pal.accent2, ctx.pace, dur)
      );

      if (detail) {
        layers.push({
          id: `${key}_detail`,
          type: 'text',
          x: 0.5,
          y: cardY + 0.01,
          anchor: 'center',
          align: 'center',
          text: detail,
          color: pal.muted,
          fontSize: 26,
          fontWeight: 500,
          maxWidth: cardW * 0.78,
          start: 0,
          end: dur,
          animations: [{ preset: 'fadeIn', start: 0.55 * m, duration: 0.35 * m, easing: 'easeOut' }],
        });
      }

      if (caption) {
        layers.push(...buildCaptionPillLayers(key, caption, pal, ctx.pace, dur));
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
    ...(camera ? { camera } : {}),
    layers,
    transitionOut: ctx.transitionOut ?? { type: 'slide', duration: 0.38 },
  };
}

export function buildScreencastSampleDoc(
  aspect: AspectRatio,
  paletteId?: string
): SceneDocument {
  const palette = getPaletteForStyle('screencast', paletteId);
  const { width, height } = getDimensionsForAspect(aspect, '480p');
  const common = {
    palette,
    aspect,
    width,
    height,
    pace: 'normal' as const,
    language: 'bn',
    duration: 3.4,
  };

  const scenes: SceneItem[] = [
    buildScreencastScene(
      'intro',
      {
        appName: 'স্মার্ট **অ্যাপ** ডেমো',
        tagline: 'এক ক্লিকেই সম্পূর্ণ কাজের প্রবাহ',
        badge: 'APP TOUR',
      },
      { ...common, sceneIndex: 0, duration: 3.0, transitionOut: { type: 'slide', duration: 0.4 } }
    ),
    buildScreencastScene(
      'phone',
      {
        screenTitle: 'প্রজেক্ট ড্যাশবোর্ড',
        items: ['নতুন ভিডিও তৈরি', 'তাৎক্ষণিক প্রিভিউ'],
        ctaLabel: 'শুরু করুন',
        caption: 'সহজ ট্যাপেই কাজ শুরু হয়',
      },
      { ...common, sceneIndex: 1, duration: 3.6, transitionOut: { type: 'push', duration: 0.4 } }
    ),
    buildScreencastScene(
      'cta',
      {
        headline: 'আজই **ব্যবহার** করে দেখুন',
        buttonText: 'ফ্রি শুরু করুন',
        sub: 'মোবাইল ও ডেস্কটপের জন্য প্রস্তুত',
      },
      { ...common, sceneIndex: 2, duration: 3.2, transitionOut: { type: 'fade', duration: 0.35 } }
    ),
  ];

  return {
    meta: {
      title: 'Screencast Preview',
      aspect,
      width,
      height,
      fps: 24,
      totalDuration: 9.8,
      language: 'bn',
      palette: [palette.bg[0], palette.accent, palette.accent2, palette.text],
      fontFamily: 'Inter',
      style: 'screencast',
    },
    scenes,
  };
}
