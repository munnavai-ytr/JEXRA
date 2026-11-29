import { z } from 'zod';
import { CharacterSpec } from '@/lib/characters';
import { ILLUSTRATION_NAMES } from '@/lib/illustrations';
import { getDimensionsForAspect, SceneDocument, SceneItem } from '@/lib/sceneSchema';
import { SET_NAMES } from '@/lib/sets';
import {
  getPaletteForStyle,
  isReadyConcreteStyleId,
  READY_VIDEO_STYLE_IDS,
  ReadyVideoStyleId,
  StylePalette,
  VideoStyleId,
} from '@/lib/styles';
import { AspectRatio } from '@/lib/types';
import {
  buildCharacter2dSampleDoc,
  buildCharacter2dScene,
  CHARACTER_2D_TEMPLATES,
  Character2dValidateContext,
  minDurationCharacter2d,
  validateCastSpecs,
  validateCharacter2dSlots,
} from './templates/character2d';
import { buildInfographicScene } from './templates/infographic';
import { buildKineticScene } from './templates/kinetic';
import {
  buildLineArtSampleDoc,
  buildLineArtScene,
  LINE_ART_TEMPLATES,
  minDurationLineArt,
  validateLineArtSlots,
} from './templates/lineArt';
import {
  buildScreencastSampleDoc,
  buildScreencastScene,
  minDurationScreencast,
  SCREENCAST_TEMPLATES,
  validateScreencastSlots,
} from './templates/screencast';
import { clampStr, TemplateBuildContext } from './templates/shared';
import {
  buildWhiteboardSampleDoc,
  buildWhiteboardScene,
  minDurationWhiteboard,
  validateWhiteboardSlots,
  WHITEBOARD_TEMPLATES,
} from './templates/whiteboard';

export interface StyleKit {
  id: ReadyVideoStyleId;
  templates: readonly string[];
  middleTemplates: readonly string[];
  firstBeat: string;
  lastBeat: string;
  fallbackTemplate: string;
  defaultFontFamily: string;
  usesCast?: boolean;
  validateCast?: (rawCast: unknown, palette?: StylePalette) => CharacterSpec[];
  selectionHint: string;
  specPrompt: string;
  validateSlots: (
    templateId: string,
    rawSlots: unknown,
    fallbackIdea: string,
    context?: Character2dValidateContext
  ) => { template: string; slots: Record<string, unknown> };
  buildFallbackSlots: (idea: string) => Record<string, unknown>;
  buildScene: (
    templateId: string,
    slots: Record<string, unknown>,
    ctx: TemplateBuildContext
  ) => SceneItem;
  minDuration: (templateId: string, slots: Record<string, unknown>) => number;
  buildSampleDoc: (aspect: AspectRatio, paletteId?: string) => SceneDocument;
}

// ---------------------------------------------------------------------------
// Kinetic & Infographic Slot Schemas (preserved 100% identical to original)
// ---------------------------------------------------------------------------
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

function validateKineticSlots(
  templateId: string,
  rawSlots: unknown,
  fallbackIdea: string
): { template: string; slots: Record<string, unknown> } {
  const obj = rawSlots && typeof rawSlots === 'object' ? (rawSlots as Record<string, unknown>) : {};
  const ideaFallback = clampStr(fallbackIdea, 80, 'Key Idea');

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

function validateInfographicSlots(
  templateId: string,
  rawSlots: unknown,
  fallbackIdea: string
): { template: string; slots: Record<string, unknown> } {
  const obj = rawSlots && typeof rawSlots === 'object' ? (rawSlots as Record<string, unknown>) : {};
  const ideaFallback = clampStr(fallbackIdea, 80, 'Key Idea');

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

const ALLOWED_ILLOS_LIST = ILLUSTRATION_NAMES.join(', ');

export const STYLE_KITS: Record<ReadyVideoStyleId, StyleKit> = {
  'kinetic-typography': {
    id: 'kinetic-typography',
    templates: ['hook', 'statement', 'list', 'quote', 'emphasis', 'cta'],
    middleTemplates: ['statement', 'list', 'emphasis', 'quote'],
    firstBeat: 'hook',
    lastBeat: 'cta',
    fallbackTemplate: 'statement',
    defaultFontFamily: 'Inter',
    selectionHint:
      'Choose "kinetic-typography" for motivation, bold quotes, punchy life tips, opinions, or high-energy hooks.',
    specPrompt: `STYLE: Kinetic Typography
AVAILABLE TEMPLATES AND EXACT SLOTS:
1. "hook": { "text": string (short punchy opener <= 10 words; wrap 1-2 key words in **double asterisks**) }
2. "statement": { "text": string (<= 16 words; use **double asterisks** around the focal phrase) }
3. "list": { "title"?: string (<= 7 words), "items": string[] (2 to 4 crisp points, <= 8 words each) }
4. "quote": { "text": string (<= 18 words), "author"?: string (<= 5 words) }
5. "emphasis": { "word": string (1-2 bold hero words), "sub"?: string (<= 12 words supporting line) }
6. "cta": { "text": string (<= 10 words closing call-to-action with **highlight**), "sub"?: string (<= 12 words), "icon"?: "sparkles"|"arrow"|"play"|"check"|"star"|"trophy"|"fire"|"target" }`,
    validateSlots: validateKineticSlots,
    buildFallbackSlots: (idea) => ({ text: idea }),
    buildScene: buildKineticScene,
    minDuration: (template) => {
      if (template === 'list') return 3.8;
      if (template === 'hook' || template === 'emphasis') return 2.8;
      return 2.4;
    },
    buildSampleDoc: (aspect, paletteId) => {
      const palette = getPaletteForStyle('kinetic-typography', paletteId);
      const { width, height } = getDimensionsForAspect(aspect, '480p');
      const common = {
        palette,
        aspect,
        width,
        height,
        pace: 'normal' as const,
        language: 'bn',
        duration: 3.0,
      };
      return {
        meta: {
          title: 'Kinetic Preview',
          aspect,
          width,
          height,
          fps: 24,
          totalDuration: 9.0,
          language: 'bn',
          palette: [palette.bg[0], palette.accent, palette.accent2, palette.text],
          fontFamily: 'Inter',
          style: 'kinetic-typography',
        },
        scenes: [
          buildKineticScene(
            'hook',
            { text: 'ছোট অভ্যাস, **বড় পরিবর্তন**' },
            { ...common, sceneIndex: 0, transitionOut: { type: 'slide', duration: 0.4 } }
          ),
          buildKineticScene(
            'statement',
            { text: 'প্রতিদিন **১%** এগিয়ে যান' },
            { ...common, sceneIndex: 1, transitionOut: { type: 'wipe', duration: 0.4 } }
          ),
          buildKineticScene(
            'cta',
            { text: 'আজই **শুরু করুন**', sub: 'এক ধাপ, প্রতিদিন', icon: 'sparkles' },
            { ...common, sceneIndex: 2, transitionOut: { type: 'fade', duration: 0.35 } }
          ),
        ],
      };
    },
  },

  'animated-infographic': {
    id: 'animated-infographic',
    templates: ['title', 'stat', 'compare', 'bars', 'steps', 'takeaway'],
    middleTemplates: ['stat', 'compare', 'bars', 'steps'],
    firstBeat: 'title',
    lastBeat: 'takeaway',
    fallbackTemplate: 'title',
    defaultFontFamily: 'Inter',
    selectionHint:
      'Choose "animated-infographic" when the topic presents statistics, data comparisons, bar metrics, or structured facts.',
    specPrompt: `STYLE: Animated Infographic
AVAILABLE TEMPLATES AND EXACT SLOTS:
1. "title": { "title": string (<= 10 words, wrap key word in **double asterisks**), "subtitle"?: string (<= 12 words), "icon"?: "chart"|"bulb"|"book"|"globe"|"target"|"sparkles"|"clock" }
2. "stat": { "value": number (numeric only, e.g. 85 or 3), "prefix"?: string (e.g. "$" or "+"), "suffix"?: string (e.g. "%" or "x" or "+"), "label": string (<= 12 words), "icon"?: "chart"|"trophy"|"clock"|"coin"|"user"|"fire"|"target" }
3. "compare": { "leftTitle": string (<= 4 words), "leftPoints": string[] (2-3 items, <= 6 words each), "rightTitle": string (<= 4 words), "rightPoints": string[] (2-3 items, <= 6 words each) }
4. "bars": { "title"?: string (<= 8 words), "items": [{ "label": string (<= 4 words), "value": number (10 to 100) }] (3 to 4 items) }
5. "steps": { "title"?: string (<= 8 words), "steps": string[] (3 to 4 concise sequential steps, <= 9 words each) }
6. "takeaway": { "text": string (<= 16 words clear conclusion with **highlight**), "icon"?: "check"|"bulb"|"star"|"trophy"|"target"|"sparkles" }`,
    validateSlots: validateInfographicSlots,
    buildFallbackSlots: (idea) => ({ title: idea }),
    buildScene: buildInfographicScene,
    minDuration: (template) => {
      if (template === 'steps' || template === 'compare' || template === 'bars') return 3.8;
      if (template === 'title') return 2.8;
      return 2.4;
    },
    buildSampleDoc: (aspect, paletteId) => {
      const palette = getPaletteForStyle('animated-infographic', paletteId);
      const { width, height } = getDimensionsForAspect(aspect, '480p');
      const common = {
        palette,
        aspect,
        width,
        height,
        pace: 'normal' as const,
        language: 'bn',
        duration: 3.0,
      };
      return {
        meta: {
          title: 'Infographic Preview',
          aspect,
          width,
          height,
          fps: 24,
          totalDuration: 9.0,
          language: 'bn',
          palette: [palette.bg[0], palette.accent, palette.accent2, palette.text],
          fontFamily: 'Inter',
          style: 'animated-infographic',
        },
        scenes: [
          buildInfographicScene(
            'title',
            { title: 'স্মার্ট শেখার **৩টি কৌশল**', subtitle: 'সহজ তথ্য ও তুলনা', icon: 'bulb' },
            { ...common, sceneIndex: 0, transitionOut: { type: 'slide', duration: 0.4 } }
          ),
          buildInfographicScene(
            'stat',
            { value: 3, suffix: 'x', label: 'দ্রুত শেখা', icon: 'chart' },
            { ...common, sceneIndex: 1, transitionOut: { type: 'push', duration: 0.4 } }
          ),
          buildInfographicScene(
            'compare',
            {
              leftTitle: 'আজ',
              leftPoints: ['অগোছালো নোট', 'কম মনোযোগ'],
              rightTitle: 'কাল',
              rightPoints: ['স্পষ্ট পরিকল্পনা', 'দ্বিগুণ গতি'],
            },
            { ...common, sceneIndex: 2, transitionOut: { type: 'fade', duration: 0.35 } }
          ),
        ],
      };
    },
  },

  'line-art': {
    id: 'line-art',
    templates: LINE_ART_TEMPLATES,
    middleTemplates: ['scene', 'quote', 'list', 'question'],
    firstBeat: 'title',
    lastBeat: 'closing',
    fallbackTemplate: 'scene',
    defaultFontFamily: 'Inter',
    selectionHint:
      'Choose "line-art" for calm storytelling, Islamic/spiritual reflections, peaceful essays, mindfulness, or literary narration.',
    specPrompt: `STYLE: Line Art (Calm minimal paper + hand-drawn geometric illustrations)
ALLOWED ILLUSTRATION NAMES (pick the closest fit from this exact list):
${ALLOWED_ILLOS_LIST}

AVAILABLE TEMPLATES AND EXACT SLOTS:
1. "title": { "title": string (<= 10 words, wrap 1 key word in **asterisks**), "subtitle"?: string (<= 12 words), "illustration": allowed illustration name }
2. "scene": { "text": string (<= 15 words with **highlight**), "caption"?: string (<= 10 words), "illustration": allowed illustration name }
3. "quote": { "text": string (<= 18 words), "author"?: string (<= 5 words), "illustration"?: allowed illustration name }
4. "list": { "title"?: string (<= 7 words), "items": string[] (2 to 4 brief points, <= 7 words each), "illustration"?: allowed illustration name }
5. "question": { "question": string (<= 14 words reflective question with **highlight**), "sub"?: string (<= 10 words), "illustration"?: allowed illustration name }
6. "closing": { "text": string (<= 12 words calm closing thought with **highlight**), "sub"?: string (<= 10 words), "illustration"?: allowed illustration name }`,
    validateSlots: validateLineArtSlots,
    buildFallbackSlots: (idea) => ({ text: idea, illustration: 'bulb' }),
    buildScene: buildLineArtScene,
    minDuration: minDurationLineArt,
    buildSampleDoc: buildLineArtSampleDoc,
  },

  whiteboard: {
    id: 'whiteboard',
    templates: WHITEBOARD_TEMPLATES,
    middleTemplates: ['point', 'diagram', 'list', 'compare'],
    firstBeat: 'title',
    lastBeat: 'summary',
    fallbackTemplate: 'point',
    defaultFontFamily: 'Atma',
    selectionHint:
      'Choose "whiteboard" for tutorials, classroom explainers, how-to breakdowns, concept diagrams, or study lessons.',
    specPrompt: `STYLE: Whiteboard (Marker sketches + handwritten notes)
ALLOWED ILLUSTRATION NAMES (pick the closest fit from this exact list):
${ALLOWED_ILLOS_LIST}

AVAILABLE TEMPLATES AND EXACT SLOTS:
1. "title": { "title": string (<= 10 words, wrap **key phrase**), "subtitle"?: string (<= 12 words), "illustration": allowed illustration name }
2. "point": { "heading": string (<= 12 words with **key phrase**), "note"?: string (<= 12 words), "illustration": allowed illustration name }
3. "diagram": { "title"?: string (<= 8 words), "nodes": string[] (2 to 3 short step labels <= 3 words each), "note"?: string (<= 10 words) }
4. "list": { "title"?: string (<= 8 words), "items": string[] (2 to 4 crisp takeaways <= 8 words each) }
5. "compare": { "leftTitle": string (<= 3 words), "leftPoints": string[] (2-3 items <= 5 words), "rightTitle": string (<= 3 words), "rightPoints": string[] (2-3 items <= 5 words) }
6. "summary": { "text": string (<= 14 words with **key phrase**), "sub"?: string (<= 10 words), "illustration"?: allowed illustration name }`,
    validateSlots: validateWhiteboardSlots,
    buildFallbackSlots: (idea) => ({ heading: idea, illustration: 'bulb' }),
    buildScene: buildWhiteboardScene,
    minDuration: minDurationWhiteboard,
    buildSampleDoc: buildWhiteboardSampleDoc,
  },

  screencast: {
    id: 'screencast',
    templates: SCREENCAST_TEMPLATES,
    middleTemplates: ['phone', 'browser', 'feature', 'steps', 'tools'],
    firstBeat: 'intro',
    lastBeat: 'cta',
    fallbackTemplate: 'feature',
    defaultFontFamily: 'Inter',
    selectionHint:
      'Choose "screencast" for app walkthroughs, SaaS product demos, software/AI tool showcases, UI workflows, or website tours.',
    specPrompt: `STYLE: Screencast / App Demo (UI device mockups, animated cursor taps & caption pills)
AVAILABLE TEMPLATES AND EXACT SLOTS:
1. "intro": { "appName": string (<= 6 words, wrap highlight in **asterisks**), "tagline"?: string (<= 12 words), "badge"?: string (<= 3 words, e.g. "APP DEMO") }
2. "phone": { "screenTitle": string (<= 5 words), "items"?: string[] (2-3 short UI row labels <= 4 words each), "ctaLabel"?: string (<= 3 words), "caption": string (<= 10 words bottom explanation pill) }
3. "browser": { "url"?: string (short domain like "app.site.com"), "pageTitle": string (<= 6 words), "cards"?: string[] (2-3 short dashboard card labels <= 3 words each), "caption": string (<= 10 words bottom explanation pill) }
4. "feature": { "featureTitle": string (<= 7 words), "detail"?: string (<= 10 words), "actionLabel"?: string (<= 3 words), "caption"?: string (<= 10 words) }
5. "steps": { "title"?: string (<= 7 words), "steps": string[] (3 to 4 crisp workflow steps <= 6 words each), "caption"?: string (<= 10 words) }
6. "tools": { "title"?: string (<= 7 words), "tools": string[] (2 to 4 tool/feature names <= 3 words each), "caption"?: string (<= 10 words) }
7. "cta": { "headline": string (<= 10 words with **highlight**), "buttonText"?: string (<= 4 words), "sub"?: string (<= 10 words) }`,
    validateSlots: validateScreencastSlots,
    buildFallbackSlots: (idea) => ({ featureTitle: idea, actionLabel: 'Open' }),
    buildScene: buildScreencastScene,
    minDuration: minDurationScreencast,
    buildSampleDoc: buildScreencastSampleDoc,
  },

  '2d-character': {
    id: '2d-character',
    templates: CHARACTER_2D_TEMPLATES,
    middleTemplates: ['dialogue', 'monologue', 'thought', 'reaction', 'walk', 'crowd'],
    firstBeat: 'establishing',
    lastBeat: 'monologue',
    fallbackTemplate: 'monologue',
    defaultFontFamily: 'Inter',
    usesCast: true,
    validateCast: validateCastSpecs,
    selectionHint:
      'Choose "2d-character" for stories, parables, historical scenes, character dialogues, everyday scenarios, or kids\' stories.',
    specPrompt: `STYLE: 2D Character Animation (Consistent cast across sets + speech/thought bubbles)
AVAILABLE SETS: ${SET_NAMES.join(', ')}
AVAILABLE POSES: idle, talk, point, think, wave, walk, sit, shrug, surprised, cheer
AVAILABLE EXPRESSIONS: neutral, happy, sad, surprised, angry, worried

AVAILABLE TEMPLATES AND EXACT SLOTS (use character "id" from CAST for "who"):
1. "establishing": { "set": set name, "title": string (<= 9 words with **highlight**), "who": charId, "who2"?: charId, "caption"?: string (<= 14 words) }
2. "dialogue": { "set": set name, "leftWho": charId, "rightWho": charId, "lines": [{ "who": charId, "text": string (<= 14 words), "pose"?: pose, "expression"?: expression }] (2 to 3 short exchanges), "caption"?: string (<= 14 words) }
3. "monologue": { "set": set name, "who": charId, "line": string (<= 14 words speech bubble), "pose"?: pose, "expression"?: expression, "caption": string (<= 15 words bottom summary with **highlight**) }
4. "thought": { "set": set name, "who": charId, "thought": string (<= 14 words thought bubble), "expression"?: expression, "caption"?: string (<= 14 words) }
5. "reaction": { "set": set name, "who": charId, "pose": "surprised"|"shrug"|"cheer"|"idle", "expression": expression, "bubble"?: string (<= 10 words), "caption": string (<= 14 words) }
6. "walk": { "set": set name, "who": charId, "direction"?: "left"|"right", "bubble"?: string (<= 12 words), "caption": string (<= 14 words) }
7. "crowd": { "set": set name, "who": charId, "bubble"?: string (<= 12 words), "caption": string (<= 14 words) }`,
    validateSlots: validateCharacter2dSlots,
    buildFallbackSlots: (idea) => ({ set: 'town-square', line: idea, caption: idea }),
    buildScene: buildCharacter2dScene,
    minDuration: minDurationCharacter2d,
    buildSampleDoc: buildCharacter2dSampleDoc,
  },
};

export function resolveReadyStyleId(styleId?: VideoStyleId | string | null): ReadyVideoStyleId {
  if (isReadyConcreteStyleId(styleId)) {
    return styleId;
  }
  return 'kinetic-typography';
}

export function getStyleKit(styleId?: VideoStyleId | string | null): StyleKit {
  return STYLE_KITS[resolveReadyStyleId(styleId)];
}

export function getAllStyleKits(): StyleKit[] {
  return READY_VIDEO_STYLE_IDS.map((id) => STYLE_KITS[id]);
}
