import {
  CHARACTER_EXPRESSIONS,
  CHARACTER_POSES,
  CharacterExpression,
  CharacterPose,
  CharacterSpec,
  DEFAULT_SAMPLE_CAST,
  sanitizeCharacterSpec,
} from '@/lib/characters';
import {
  getDimensionsForAspect,
  SceneDocument,
  SceneItem,
  SceneLayer,
} from '@/lib/sceneSchema';
import { sanitizeSetName, SetName } from '@/lib/sets';
import { getPaletteForStyle, StylePalette } from '@/lib/styles';
import { AspectRatio } from '@/lib/types';
import {
  clampStr,
  parseHighlightRuns,
  resolveAnimDuration,
  TemplateBuildContext,
} from './shared';

export const CHARACTER_2D_TEMPLATES = [
  'establishing',
  'dialogue',
  'monologue',
  'thought',
  'reaction',
  'walk',
  'crowd',
] as const;

const DISTINCT_TOP_COLORS = ['#D94E41', '#2A7B76', '#E09F3E', '#4B6CB7'];
const DISTINCT_BOTTOM_COLORS = ['#2B3A55', '#3B2F2F', '#264653', '#374151'];

export function validateCastSpecs(rawCast: unknown, palette?: StylePalette): CharacterSpec[] {
  const arr = Array.isArray(rawCast) ? rawCast.slice(0, 4) : [];
  if (arr.length === 0) {
    return [
      sanitizeCharacterSpec(DEFAULT_SAMPLE_CAST[1], 0, palette?.accent, palette?.accent2),
      sanitizeCharacterSpec(DEFAULT_SAMPLE_CAST[2], 1, palette?.accent2, '#2B3A55'),
    ];
  }

  const usedTops = new Set<string>();
  return arr.map((item, idx) => {
    const fallbackTop =
      idx === 0 && palette?.accent
        ? palette.accent
        : idx === 1 && palette?.accent2
          ? palette.accent2
          : DISTINCT_TOP_COLORS[idx % DISTINCT_TOP_COLORS.length];
    const fallbackBottom = DISTINCT_BOTTOM_COLORS[idx % DISTINCT_BOTTOM_COLORS.length];
    const spec = sanitizeCharacterSpec(item, idx, fallbackTop, fallbackBottom);
    if (usedTops.has(spec.topColor.toLowerCase())) {
      const alt =
        DISTINCT_TOP_COLORS.find((c) => !usedTops.has(c.toLowerCase())) ??
        DISTINCT_TOP_COLORS[idx % DISTINCT_TOP_COLORS.length];
      spec.topColor = alt;
    }
    usedTops.add(spec.topColor.toLowerCase());
    return spec;
  });
}

function sanitizePose(val: unknown, fallback: CharacterPose = 'idle'): CharacterPose {
  if (typeof val === 'string') {
    const clean = val.trim().toLowerCase() as CharacterPose;
    if ((CHARACTER_POSES as readonly string[]).includes(clean)) return clean;
  }
  return fallback;
}

function sanitizeExpr(val: unknown, fallback: CharacterExpression = 'neutral'): CharacterExpression {
  if (typeof val === 'string') {
    const clean = val.trim().toLowerCase() as CharacterExpression;
    if ((CHARACTER_EXPRESSIONS as readonly string[]).includes(clean)) return clean;
  }
  return fallback;
}

function resolveCastMember(
  castList: CharacterSpec[],
  who: unknown,
  fallbackIndex = 0
): CharacterSpec {
  if (typeof who === 'string' && who.trim()) {
    const key = who.trim().toLowerCase();
    const match = castList.find(
      (c) => c.id?.toLowerCase() === key || c.name?.toLowerCase() === key
    );
    if (match) return match;
  }
  return castList[fallbackIndex % castList.length] ?? DEFAULT_SAMPLE_CAST[1];
}

export interface Character2dValidateContext {
  cast?: CharacterSpec[];
  beatSet?: string;
}

export function validateCharacter2dSlots(
  templateId: string,
  rawSlots: unknown,
  fallbackIdea: string,
  context?: Character2dValidateContext
): { template: string; slots: Record<string, unknown> } {
  const obj = rawSlots && typeof rawSlots === 'object' ? (rawSlots as Record<string, unknown>) : {};
  const ideaFallback = clampStr(fallbackIdea, 90, 'একটি ছোট গল্প');
  const castList = context?.cast && context.cast.length > 0 ? context.cast : DEFAULT_SAMPLE_CAST.slice(0, 2);
  const firstId = castList[0]?.id || 'char_1';
  const secondId = castList[1]?.id || firstId;
  const set = sanitizeSetName(obj.set ?? context?.beatSet);

  switch (templateId) {
    case 'establishing': {
      const title = clampStr(obj.title ?? obj.headline, 64, ideaFallback);
      const caption = obj.caption ? clampStr(obj.caption, 110) : undefined;
      const who = resolveCastMember(castList, obj.who, 0).id || firstId;
      const who2 = obj.who2 ? resolveCastMember(castList, obj.who2, 1).id : castList[1]?.id;
      return {
        template: 'establishing',
        slots: {
          set,
          title,
          ...(caption ? { caption } : {}),
          who,
          ...(who2 && who2 !== who ? { who2 } : {}),
        },
      };
    }

    case 'dialogue': {
      const rawLines = Array.isArray(obj.lines) ? obj.lines : [];
      const lines = rawLines
        .slice(0, 3)
        .map((entry, idx) => {
          const lObj = entry && typeof entry === 'object' ? (entry as Record<string, unknown>) : {};
          const speaker = resolveCastMember(castList, lObj.who, idx % 2).id || (idx % 2 === 0 ? firstId : secondId);
          return {
            who: speaker,
            text: clampStr(lObj.text ?? lObj.line, 90, ideaFallback),
            pose: sanitizePose(lObj.pose, idx % 2 === 0 ? 'talk' : 'idle'),
            expression: sanitizeExpr(lObj.expression, 'neutral'),
          };
        })
        .filter((l) => l.text.length > 0);

      const safeLines =
        lines.length >= 1
          ? lines
          : [
              { who: firstId, text: clampStr(obj.line1 ?? ideaFallback, 90, ideaFallback), pose: 'talk' as const, expression: 'neutral' as const },
              { who: secondId, text: clampStr(obj.line2, 90, clampStr(ideaFallback, 70)), pose: 'talk' as const, expression: 'happy' as const },
            ];

      const leftWho = resolveCastMember(castList, obj.leftWho ?? safeLines[0]?.who, 0).id || firstId;
      const rightWho =
        resolveCastMember(
          castList,
          obj.rightWho ?? safeLines.find((l) => l.who !== leftWho)?.who,
          1
        ).id || secondId;

      return {
        template: 'dialogue',
        slots: {
          set,
          leftWho,
          rightWho,
          lines: safeLines,
          ...(obj.caption ? { caption: clampStr(obj.caption, 110) } : {}),
        },
      };
    }

    case 'thought': {
      const who = resolveCastMember(castList, obj.who, 0).id || firstId;
      const thought = clampStr(obj.thought ?? obj.text ?? obj.line, 90, ideaFallback);
      const caption = obj.caption ? clampStr(obj.caption, 110) : undefined;
      return {
        template: 'thought',
        slots: {
          set,
          who,
          thought,
          expression: sanitizeExpr(obj.expression, 'worried'),
          ...(caption ? { caption } : {}),
        },
      };
    }

    case 'reaction': {
      const who = resolveCastMember(castList, obj.who, 0).id || firstId;
      const bubble = obj.bubble ?? obj.text ? clampStr(obj.bubble ?? obj.text, 90) : undefined;
      const caption = obj.caption ? clampStr(obj.caption, 110) : clampStr(ideaFallback, 110);
      return {
        template: 'reaction',
        slots: {
          set,
          who,
          pose: sanitizePose(obj.pose, 'surprised'),
          expression: sanitizeExpr(obj.expression, 'surprised'),
          ...(bubble ? { bubble } : {}),
          caption,
        },
      };
    }

    case 'walk': {
      const who = resolveCastMember(castList, obj.who, 0).id || firstId;
      const caption = clampStr(obj.caption ?? obj.text, 110, ideaFallback);
      const direction = obj.direction === 'left' ? 'left' : 'right';
      return {
        template: 'walk',
        slots: {
          set,
          who,
          direction,
          caption,
          ...(obj.bubble ? { bubble: clampStr(obj.bubble, 90) } : {}),
        },
      };
    }

    case 'crowd': {
      const who = resolveCastMember(castList, obj.who, 0).id || firstId;
      const caption = clampStr(obj.caption ?? obj.text, 110, ideaFallback);
      const bubble = obj.bubble ? clampStr(obj.bubble, 90) : undefined;
      return {
        template: 'crowd',
        slots: {
          set,
          who,
          caption,
          ...(bubble ? { bubble } : {}),
        },
      };
    }

    case 'monologue':
    default: {
      const who = resolveCastMember(castList, obj.who, 0).id || firstId;
      const line = clampStr(obj.line ?? obj.bubble ?? obj.text, 90, ideaFallback);
      const caption = obj.caption ? clampStr(obj.caption, 110) : clampStr(obj.line ?? ideaFallback, 110);
      return {
        template: 'monologue',
        slots: {
          set,
          who,
          line,
          pose: sanitizePose(obj.pose, 'talk'),
          expression: sanitizeExpr(obj.expression, 'happy'),
          caption,
        },
      };
    }
  }
}

export function minDurationCharacter2d(templateId: string, slots: Record<string, unknown>): number {
  if (templateId === 'dialogue') {
    const lines = Array.isArray(slots.lines) ? slots.lines : [];
    const count = Math.max(1, lines.length);
    return Number(Math.max(4.4, 1.4 + count * 2.2).toFixed(2));
  }
  if (templateId === 'establishing' || templateId === 'walk') return 4.2;
  return 4.0;
}

function buildCaptionPillLayers(
  sceneKey: string,
  captionRaw: string,
  palette: StylePalette,
  aspect: AspectRatio,
  width: number,
  duration: number,
  animDur: number,
  startSec = 0.25
): SceneLayer[] {
  const caption = clampStr(captionRaw, 110);
  if (!caption) return [];

  const isWide = aspect === '16:9';
  const maxW = isWide ? 0.68 : 0.86;
  const pillW = Math.min(0.9, Math.max(0.46, (caption.replace(/\*\*/g, '').length / 34) * maxW));
  const clampedPillW = Math.max(0.48, Math.min(0.9, pillW));
  const pillH = aspect === '16:9' ? 0.105 : aspect === '9:16' ? 0.082 : 0.095;
  const pillY = 0.895;

  const fontSize = width >= 1000 ? 28 : 26;

  return [
    {
      id: `${sceneKey}_cap_bg`,
      type: 'shape',
      shape: 'roundRect',
      x: 0.5,
      y: pillY,
      w: clampedPillW,
      h: pillH,
      radius: 18,
      anchor: 'center',
      fill: 'rgba(9, 9, 11, 0.82)',
      stroke: 'rgba(255, 255, 255, 0.14)',
      strokeWidth: 1.5,
      start: startSec,
      end: duration,
      animations: [{ preset: 'fadeIn', start: startSec, duration: animDur * 0.7, easing: 'easeOut' }],
    },
    {
      id: `${sceneKey}_cap_txt`,
      type: 'text',
      x: 0.5,
      y: pillY,
      anchor: 'center',
      align: 'center',
      maxWidth: clampedPillW - 0.05,
      fontSize,
      fontWeight: 600,
      color: '#F8FAFC',
      runs: parseHighlightRuns(caption, '#F8FAFC', 600, palette.accent),
      start: startSec,
      end: duration,
      animations: [{ preset: 'fadeIn', start: startSec + 0.05, duration: animDur * 0.7, easing: 'easeOut' }],
    },
  ];
}

function estimateHeadNormY(
  char: CharacterSpec,
  sizeUnits: number,
  width: number,
  height: number,
  groundY = 0.79
): number {
  const shortSide = Math.min(width, height);
  const scaleFactor = shortSide / 1080;
  const ageScale = char.age === 'child' ? 0.78 : char.age === 'elder' ? 0.94 : 1.0;
  const pxH = sizeUnits * scaleFactor * ageScale;
  return Math.max(0.14, groundY - (pxH * 0.88) / Math.max(1, height));
}

export function buildCharacter2dScene(
  templateId: string,
  slots: Record<string, unknown>,
  ctx: TemplateBuildContext
): SceneItem {
  const idx = ctx.sceneIndex ?? 0;
  const key = `char2d_${idx + 1}`;
  const duration = ctx.duration ?? minDurationCharacter2d(templateId, slots);
  const animDur = resolveAnimDuration(0.42, ctx.pace);
  const palette = ctx.palette;
  const outline = Boolean(palette.outline);
  const castPool = ctx.cast && ctx.cast.length > 0 ? ctx.cast : validateCastSpecs(undefined, palette);
  const setName: SetName = sanitizeSetName(slots.set ?? ctx.set ?? 'town-square');
  const isWide = ctx.aspect === '16:9';
  const baseCharSize = isWide ? 470 : ctx.aspect === '9:16' ? 460 : 450;

  const validated = validateCharacter2dSlots(templateId, slots, ctx.narration || 'গল্প', {
    cast: castPool,
    beatSet: setName,
  });
  const tpl = validated.template;
  const s = validated.slots;

  const background = {
    type: 'solid' as const,
    colors: [...palette.bg],
    vignette: true,
    drift: true,
    set: {
      name: setName,
      sky: palette.sky ?? palette.bg[0],
      ground: palette.ground ?? palette.card,
      accent: palette.accent,
      accent2: palette.accent2,
      outline,
      seed: 100 + idx * 37,
    },
  };

  const layers: SceneLayer[] = [];
  let camera: SceneItem['camera'];

  if (tpl === 'establishing') {
    const c1 = resolveCastMember(castPool, s.who, 0);
    const c2 = s.who2 ? resolveCastMember(castPool, s.who2, 1) : null;
    const title = clampStr(s.title, 64, 'নতুন গল্প');
    const caption = s.caption ? clampStr(s.caption, 110) : '';

    layers.push({
      id: `${key}_c1`,
      type: 'character',
      cast: c1,
      pose: 'wave',
      expression: 'happy',
      facing: 'right',
      x: c2 ? 0.34 : 0.42,
      y: 0.79,
      size: baseCharSize * 0.92,
      anchor: 'bottomCenter',
      outline,
      start: 0,
      end: duration,
      animations: [{ preset: 'slideRight', start: 0, duration: animDur * 1.1, easing: 'easeOut' }],
    });

    if (c2) {
      layers.push({
        id: `${key}_c2`,
        type: 'character',
        cast: c2,
        pose: 'idle',
        expression: 'happy',
        facing: 'left',
        x: 0.66,
        y: 0.79,
        size: baseCharSize * 0.92,
        anchor: 'bottomCenter',
        outline,
        start: 0,
        end: duration,
        animations: [{ preset: 'slideLeft', start: 0.1, duration: animDur * 1.1, easing: 'easeOut' }],
      });
    }

    layers.push(
      {
        id: `${key}_title_bg`,
        type: 'shape',
        shape: 'roundRect',
        x: 0.5,
        y: 0.145,
        w: isWide ? 0.56 : 0.84,
        h: isWide ? 0.14 : 0.11,
        radius: 20,
        anchor: 'center',
        fill: palette.card,
        stroke: outline ? '#1C1917' : palette.accent,
        strokeWidth: 2.5,
        start: 0.12,
        end: duration,
        animations: [{ preset: 'popIn', start: 0.12, duration: animDur, easing: 'backOut' }],
      },
      {
        id: `${key}_title_txt`,
        type: 'text',
        x: 0.5,
        y: 0.145,
        anchor: 'center',
        align: 'center',
        maxWidth: isWide ? 0.5 : 0.78,
        fontSize: isWide ? 40 : 38,
        fontWeight: 800,
        color: palette.text,
        runs: parseHighlightRuns(title, palette.text, 800, palette.accent),
        start: 0.18,
        end: duration,
        animations: [{ preset: 'fadeIn', start: 0.18, duration: animDur * 0.8, easing: 'easeOut' }],
      }
    );

    if (caption) {
      layers.push(...buildCaptionPillLayers(key, caption, palette, ctx.aspect, ctx.width, duration, animDur, 0.35));
    }

    camera = [
      { t: 0, zoom: 1.0, cx: 0.5, cy: 0.55, easing: 'easeInOut' },
      { t: duration, zoom: 1.07, cx: 0.5, cy: 0.56, easing: 'easeInOut' },
    ];
  } else if (tpl === 'dialogue') {
    const leftChar = resolveCastMember(castPool, s.leftWho, 0);
    const rightChar = resolveCastMember(castPool, s.rightWho, 1);
    const lines = (s.lines as { who: string; text: string; pose: CharacterPose; expression: CharacterExpression }[]) || [];

    const leftX = isWide ? 0.32 : 0.27;
    const rightX = isWide ? 0.68 : 0.73;

    const lineSlots: { start: number; end: number; who: string; text: string; pose: CharacterPose; expression: CharacterExpression }[] = [];
    const usableDur = Math.max(2.6, duration - 0.5);
    const slice = usableDur / Math.max(1, lines.length);
    for (let li = 0; li < lines.length; li++) {
      const start = Number((0.2 + li * slice).toFixed(2));
      const end = Number((0.2 + (li + 1) * slice - 0.08).toFixed(2));
      lineSlots.push({ ...lines[li], start, end });
    }

    const leftSpeak: [number, number][] = [];
    const rightSpeak: [number, number][] = [];
    const leftTimeline: { t: number; pose: CharacterPose; expression?: CharacterExpression }[] = [];
    const rightTimeline: { t: number; pose: CharacterPose; expression?: CharacterExpression }[] = [];

    for (const ls of lineSlots) {
      const isLeft = ls.who === leftChar.id;
      if (isLeft) {
        leftSpeak.push([ls.start, ls.end]);
        leftTimeline.push({ t: ls.start, pose: ls.pose || 'talk', expression: ls.expression });
        rightTimeline.push({ t: ls.start, pose: 'idle', expression: 'neutral' });
      } else {
        rightSpeak.push([ls.start, ls.end]);
        rightTimeline.push({ t: ls.start, pose: ls.pose || 'talk', expression: ls.expression });
        leftTimeline.push({ t: ls.start, pose: 'idle', expression: 'neutral' });
      }
    }

    layers.push(
      {
        id: `${key}_left`,
        type: 'character',
        cast: leftChar,
        pose: leftTimeline[0]?.pose ?? 'idle',
        expression: leftTimeline[0]?.expression ?? 'neutral',
        poseTimeline: leftTimeline,
        speak: leftSpeak,
        facing: 'right',
        x: leftX,
        y: 0.79,
        size: baseCharSize,
        anchor: 'bottomCenter',
        outline,
        start: 0,
        end: duration,
        animations: [{ preset: 'fadeIn', start: 0, duration: 0.25, easing: 'easeOut' }],
      },
      {
        id: `${key}_right`,
        type: 'character',
        cast: rightChar,
        pose: rightTimeline[0]?.pose ?? 'idle',
        expression: rightTimeline[0]?.expression ?? 'neutral',
        poseTimeline: rightTimeline,
        speak: rightSpeak,
        facing: 'left',
        x: rightX,
        y: 0.79,
        size: baseCharSize,
        anchor: 'bottomCenter',
        outline,
        start: 0,
        end: duration,
        animations: [{ preset: 'fadeIn', start: 0, duration: 0.25, easing: 'easeOut' }],
      }
    );

    for (let li = 0; li < lineSlots.length; li++) {
      const ls = lineSlots[li];
      const isLeft = ls.who === leftChar.id;
      const speaker = isLeft ? leftChar : rightChar;
      const speakerX = isLeft ? leftX : rightX;
      const headY = estimateHeadNormY(speaker, baseCharSize, ctx.width, ctx.height);
      const bubbleX = isLeft ? (isWide ? 0.34 : 0.42) : isWide ? 0.66 : 0.58;
      const bubbleY = Math.max(0.18, headY - 0.14);

      layers.push({
        id: `${key}_bub_${li + 1}`,
        type: 'bubble',
        kind: 'speech',
        text: ls.text,
        x: bubbleX,
        y: bubbleY,
        maxWidth: isWide ? 0.42 : 0.66,
        fontSize: isWide ? 28 : 27,
        fill: '#FFFFFF',
        stroke: '#1E293B',
        color: '#111827',
        tail: { x: speakerX, y: headY },
        start: ls.start,
        end: ls.end,
        animations: [
          { preset: 'popIn', start: ls.start, duration: 0.28, easing: 'backOut' },
          { preset: 'typewriter', start: ls.start + 0.05, duration: Math.min(1.0, (ls.end - ls.start) * 0.55), easing: 'linear' },
        ],
      });
    }

    if (typeof s.caption === 'string' && s.caption) {
      layers.push(...buildCaptionPillLayers(key, s.caption, palette, ctx.aspect, ctx.width, duration, animDur, 0.2));
    }

    camera = [
      { t: 0, zoom: 1.02, cx: 0.5, cy: 0.55, easing: 'easeInOut' },
      { t: duration, zoom: 1.06, cx: 0.5, cy: 0.55, easing: 'easeInOut' },
    ];
  } else if (tpl === 'thought') {
    const char = resolveCastMember(castPool, s.who, 0);
    const charX = isWide ? 0.36 : 0.38;
    const headY = estimateHeadNormY(char, baseCharSize * 1.05, ctx.width, ctx.height);
    const bubbleX = isWide ? 0.6 : 0.54;
    const bubbleY = Math.max(0.19, headY - 0.14);

    layers.push(
      {
        id: `${key}_char`,
        type: 'character',
        cast: char,
        pose: 'think',
        expression: sanitizeExpr(s.expression, 'worried'),
        facing: 'right',
        x: charX,
        y: 0.79,
        size: baseCharSize * 1.05,
        anchor: 'bottomCenter',
        outline,
        start: 0,
        end: duration,
        animations: [{ preset: 'fadeIn', start: 0, duration: 0.3, easing: 'easeOut' }],
      },
      {
        id: `${key}_thought_bub`,
        type: 'bubble',
        kind: 'thought',
        text: clampStr(s.thought, 90, 'একটু ভেবে দেখি...'),
        x: bubbleX,
        y: bubbleY,
        maxWidth: isWide ? 0.46 : 0.66,
        fontSize: 28,
        fill: '#FFFDF7',
        stroke: palette.accent2,
        color: '#1E293B',
        tail: { x: charX + 0.03, y: headY },
        start: 0.3,
        end: duration,
        animations: [
          { preset: 'popIn', start: 0.3, duration: 0.35, easing: 'backOut' },
          { preset: 'typewriter', start: 0.35, duration: Math.min(1.3, duration * 0.45), easing: 'linear' },
        ],
      }
    );

    if (typeof s.caption === 'string' && s.caption) {
      layers.push(...buildCaptionPillLayers(key, s.caption, palette, ctx.aspect, ctx.width, duration, animDur, 0.35));
    }

    camera = [
      { t: 0, zoom: 1.0, cx: 0.46, cy: 0.5, easing: 'easeInOut' },
      { t: duration, zoom: 1.08, cx: 0.48, cy: 0.48, easing: 'easeInOut' },
    ];
  } else if (tpl === 'reaction') {
    const char = resolveCastMember(castPool, s.who, 0);
    const closeSize = baseCharSize * 1.32;
    const headY = estimateHeadNormY(char, closeSize, ctx.width, ctx.height, 0.86);

    layers.push({
      id: `${key}_char`,
      type: 'character',
      cast: char,
      pose: sanitizePose(s.pose, 'surprised'),
      expression: sanitizeExpr(s.expression, 'surprised'),
      facing: 'right',
      x: 0.5,
      y: 0.86,
      size: closeSize,
      anchor: 'bottomCenter',
      outline,
      start: 0,
      end: duration,
      animations: [{ preset: 'popIn', start: 0, duration: 0.32, easing: 'backOut' }],
    });

    if (typeof s.bubble === 'string' && s.bubble.trim()) {
      layers.push({
        id: `${key}_react_bub`,
        type: 'bubble',
        kind: 'speech',
        text: clampStr(s.bubble, 90),
        x: 0.54,
        y: Math.max(0.16, headY - 0.12),
        maxWidth: isWide ? 0.46 : 0.72,
        fontSize: 30,
        fill: '#FFFFFF',
        stroke: palette.accent,
        color: '#111827',
        tail: { x: 0.5, y: headY },
        start: 0.22,
        end: duration,
        animations: [{ preset: 'popIn', start: 0.22, duration: 0.3, easing: 'backOut' }],
      });
    }

    if (typeof s.caption === 'string' && s.caption) {
      layers.push(...buildCaptionPillLayers(key, s.caption, palette, ctx.aspect, ctx.width, duration, animDur, 0.2));
    }

    camera = [
      { t: 0, zoom: 1.05, cx: 0.5, cy: 0.48, easing: 'easeInOut' },
      { t: 0.35, zoom: 1.18, cx: 0.5, cy: 0.42, easing: 'backOut' },
      { t: duration, zoom: 1.14, cx: 0.5, cy: 0.44, easing: 'easeInOut' },
    ];
  } else if (tpl === 'walk') {
    const char = resolveCastMember(castPool, s.who, 0);
    const dir = s.direction === 'left' ? 'left' : 'right';
    const startX = dir === 'right' ? 0.18 : 0.82;
    const endX = dir === 'right' ? 0.82 : 0.18;

    layers.push({
      id: `${key}_walker`,
      type: 'character',
      cast: char,
      pose: 'walk',
      expression: 'happy',
      facing: dir,
      x: startX,
      y: 0.79,
      size: baseCharSize * 0.96,
      anchor: 'bottomCenter',
      outline,
      motion: [
        { t: 0, x: startX, y: 0.79, easing: 'linear' },
        { t: duration, x: endX, y: 0.79, easing: 'linear' },
      ],
      start: 0,
      end: duration,
      animations: [{ preset: 'fadeIn', start: 0, duration: 0.25, easing: 'easeOut' }],
    });

    if (typeof s.bubble === 'string' && s.bubble.trim()) {
      const headY = estimateHeadNormY(char, baseCharSize * 0.96, ctx.width, ctx.height);
      layers.push({
        id: `${key}_walk_bub`,
        type: 'bubble',
        kind: 'speech',
        text: clampStr(s.bubble, 90),
        x: 0.5,
        y: Math.max(0.18, headY - 0.13),
        maxWidth: isWide ? 0.48 : 0.74,
        fontSize: 28,
        fill: '#FFFFFF',
        stroke: '#1E293B',
        color: '#111827',
        tail: { x: 0.5, y: headY },
        start: 0.4,
        end: duration - 0.2,
        animations: [{ preset: 'popIn', start: 0.4, duration: 0.3, easing: 'backOut' }],
      });
    }

    layers.push(...buildCaptionPillLayers(key, clampStr(s.caption, 110, 'পথে চলতে চলতে'), palette, ctx.aspect, ctx.width, duration, animDur, 0.2));

    camera = [
      { t: 0, zoom: 1.0, cx: 0.5, cy: 0.55, easing: 'easeInOut' },
      { t: duration, zoom: 1.05, cx: 0.5, cy: 0.55, easing: 'easeInOut' },
    ];
  } else if (tpl === 'crowd') {
    const lead = resolveCastMember(castPool, s.who, 0);
    const others = castPool.filter((c) => c.id !== lead.id);
    const c2 = others[0] ?? sanitizeCharacterSpec(DEFAULT_SAMPLE_CAST[0], 1);
    const c3 = others[1] ?? sanitizeCharacterSpec(DEFAULT_SAMPLE_CAST[3], 2);

    const xs = isWide ? [0.24, 0.5, 0.76] : [0.22, 0.5, 0.78];
    const trio: { spec: CharacterSpec; x: number; facing: 'left' | 'right'; pose: CharacterPose; speak?: [number, number][] }[] = [
      { spec: c2, x: xs[0], facing: 'right', pose: 'wave' },
      { spec: lead, x: xs[1], facing: 'right', pose: 'talk', speak: [[0.3, duration - 0.2]] },
      { spec: c3, x: xs[2], facing: 'left', pose: 'cheer' },
    ];

    trio.forEach((entry, ti) => {
      layers.push({
        id: `${key}_c_${ti + 1}`,
        type: 'character',
        cast: entry.spec,
        pose: entry.pose,
        expression: 'happy',
        facing: entry.facing,
        speak: entry.speak,
        x: entry.x,
        y: 0.79,
        size: baseCharSize * 0.88,
        anchor: 'bottomCenter',
        outline,
        start: 0,
        end: duration,
        animations: [{ preset: 'slideUp', start: ti * 0.08, duration: animDur, easing: 'easeOut' }],
      });
    });

    if (typeof s.bubble === 'string' && s.bubble.trim()) {
      const headY = estimateHeadNormY(lead, baseCharSize * 0.88, ctx.width, ctx.height);
      layers.push({
        id: `${key}_crowd_bub`,
        type: 'bubble',
        kind: 'speech',
        text: clampStr(s.bubble, 90),
        x: 0.5,
        y: Math.max(0.18, headY - 0.14),
        maxWidth: isWide ? 0.46 : 0.74,
        fontSize: 27,
        fill: '#FFFFFF',
        stroke: '#1E293B',
        color: '#111827',
        tail: { x: xs[1], y: headY },
        start: 0.3,
        end: duration,
        animations: [{ preset: 'popIn', start: 0.3, duration: 0.3, easing: 'backOut' }],
      });
    }

    layers.push(...buildCaptionPillLayers(key, clampStr(s.caption, 110, 'সবার সাথে একসাথে'), palette, ctx.aspect, ctx.width, duration, animDur, 0.25));
  } else {
    // monologue (default & lastBeat)
    const char = resolveCastMember(castPool, s.who, 0);
    const charX = isWide ? 0.38 : 0.42;
    const headY = estimateHeadNormY(char, baseCharSize * 1.06, ctx.width, ctx.height);
    const lineText = clampStr(s.line, 90, 'ছোট কাজেই বড় বদল!');

    layers.push(
      {
        id: `${key}_char`,
        type: 'character',
        cast: char,
        pose: sanitizePose(s.pose, 'talk'),
        expression: sanitizeExpr(s.expression, 'happy'),
        speak: [[0.25, Math.max(0.8, duration - 0.2)]],
        facing: 'right',
        x: charX,
        y: 0.79,
        size: baseCharSize * 1.06,
        anchor: 'bottomCenter',
        outline,
        start: 0,
        end: duration,
        animations: [{ preset: 'slideUp', start: 0, duration: animDur, easing: 'easeOut' }],
      },
      {
        id: `${key}_mono_bub`,
        type: 'bubble',
        kind: 'speech',
        text: lineText,
        x: isWide ? 0.62 : 0.54,
        y: Math.max(0.18, headY - 0.14),
        maxWidth: isWide ? 0.46 : 0.68,
        fontSize: 28,
        fill: '#FFFFFF',
        stroke: '#1E293B',
        color: '#111827',
        tail: { x: charX + 0.02, y: headY },
        start: 0.25,
        end: duration,
        animations: [
          { preset: 'popIn', start: 0.25, duration: 0.32, easing: 'backOut' },
          { preset: 'typewriter', start: 0.3, duration: Math.min(1.3, duration * 0.45), easing: 'linear' },
        ],
      }
    );

    if (typeof s.caption === 'string' && s.caption) {
      layers.push(...buildCaptionPillLayers(key, s.caption, palette, ctx.aspect, ctx.width, duration, animDur, 0.3));
    }

    camera = [
      { t: 0, zoom: 1.0, cx: 0.48, cy: 0.52, easing: 'easeInOut' },
      { t: duration, zoom: 1.07, cx: 0.48, cy: 0.5, easing: 'easeInOut' },
    ];
  }

  return {
    id: `scene_${idx + 1}`,
    duration,
    background,
    narration: ctx.narration || '',
    transitionOut: ctx.transitionOut ?? { type: idx % 2 === 0 ? 'push' : 'fade', duration: 0.4 },
    layers,
    ...(camera ? { camera } : {}),
    template: tpl,
    slots: s,
  };
}

export function buildCharacter2dSampleDoc(
  aspect: AspectRatio,
  paletteId?: string
): SceneDocument {
  const palette = getPaletteForStyle('2d-character', paletteId);
  const { width, height } = getDimensionsForAspect(aspect, '480p');
  const sampleCast = [
    sanitizeCharacterSpec(DEFAULT_SAMPLE_CAST[1], 0, palette.accent, '#2B3A55'),
    sanitizeCharacterSpec(DEFAULT_SAMPLE_CAST[0], 1, palette.accent2, '#374151'),
  ];

  const common = {
    palette,
    aspect,
    width,
    height,
    pace: 'normal' as const,
    language: 'bn',
    cast: sampleCast,
    set: 'town-square' as SetName,
  };

  return {
    meta: {
      title: '2D Character Preview',
      aspect,
      width,
      height,
      fps: 24,
      totalDuration: 8.6,
      language: 'bn',
      palette: [palette.bg[0], palette.accent, palette.accent2, palette.text],
      fontFamily: 'Inter',
      style: '2d-character',
      cast: sampleCast,
    },
    scenes: [
      buildCharacter2dScene(
        'dialogue',
        {
          set: 'town-square',
          leftWho: sampleCast[0].id,
          rightWho: sampleCast[1].id,
          lines: [
            { who: sampleCast[0].id, text: 'চলো আজ নতুন কিছু শিখি!', pose: 'talk', expression: 'happy' },
            { who: sampleCast[1].id, text: 'হ্যাঁ, এখনই শুরু করি!', pose: 'cheer', expression: 'happy' },
          ],
          caption: 'একটি **ছোট গল্পের** শুরু',
        },
        { ...common, duration: 4.6, sceneIndex: 0, transitionOut: { type: 'push', duration: 0.4 } }
      ),
      buildCharacter2dScene(
        'walk',
        {
          set: 'town-square',
          who: sampleCast[1].id,
          direction: 'right',
          caption: 'প্রতিদিন **এক ধাপ** এগিয়ে যাও',
        },
        { ...common, duration: 4.0, sceneIndex: 1, transitionOut: { type: 'fade', duration: 0.35 } }
      ),
    ],
  };
}
