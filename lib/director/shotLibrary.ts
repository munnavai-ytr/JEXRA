import { CHARACTER_EXPRESSIONS, CHARACTER_POSES, CharacterSpec } from '@/lib/characters';
import { ILLUSTRATION_NAMES } from '@/lib/illustrations';
import { SceneItem, SceneMeta, SceneTransition } from '@/lib/sceneSchema';
import { SET_NAMES, SetName } from '@/lib/sets';
import { getStyleKit } from '@/lib/styleKits';
import { ReadyVideoStyleId, StylePalette, VideoPace } from '@/lib/styles';
import { AspectRatio } from '@/lib/types';
import { Character2dValidateContext } from '@/lib/templates/character2d';
import { DirectorKitShortName, DirectorLookId, paletteForKit } from './looks';

export const SHORT_KIT_TO_STYLE: Record<DirectorKitShortName, ReadyVideoStyleId> = {
  kinetic: 'kinetic-typography',
  infographic: 'animated-infographic',
  lineart: 'line-art',
  whiteboard: 'whiteboard',
  screencast: 'screencast',
  character: '2d-character',
};

export const STYLE_TO_SHORT_KIT: Record<ReadyVideoStyleId, DirectorKitShortName> = {
  'kinetic-typography': 'kinetic',
  'animated-infographic': 'infographic',
  'line-art': 'lineart',
  whiteboard: 'whiteboard',
  screencast: 'screencast',
  '2d-character': 'character',
};

export interface ShotValidateContext {
  fallbackText: string;
  characterCtx?: Character2dValidateContext;
}

export interface ShotBuildContext {
  look: DirectorLookId;
  palette?: StylePalette;
  aspect: AspectRatio;
  width: number;
  height: number;
  pace: VideoPace;
  language: string;
  duration: number;
  sceneIndex: number;
  narration?: string;
  uploadedImageId?: string;
  cast?: CharacterSpec[];
  set?: SetName;
  transitionOut?: SceneTransition;
}

export interface ShotDefinition {
  id: string;
  kit: DirectorKitShortName;
  styleId: ReadyVideoStyleId;
  template: string;
  slotSignature: string;
  hint: string;
  similarShots: string[];
  minDuration: (slots: Record<string, unknown>) => number;
  validate: (
    rawSlots: unknown,
    ctx: ShotValidateContext
  ) => { shotId: string; template: string; slots: Record<string, unknown> };
  build: (slots: Record<string, unknown>, ctx: ShotBuildContext) => SceneItem;
}

function makeShot(
  kit: DirectorKitShortName,
  template: string,
  slotSignature: string,
  hint: string,
  similarShots: string[]
): ShotDefinition {
  const id = `${kit}.${template}`;
  const styleId = SHORT_KIT_TO_STYLE[kit];

  return {
    id,
    kit,
    styleId,
    template,
    slotSignature,
    hint,
    similarShots,
    minDuration: (slots) => getStyleKit(styleId).minDuration(template, slots),
    validate: (rawSlots, ctx) => {
      const styleKit = getStyleKit(styleId);
      const checked = styleKit.validateSlots(
        template,
        rawSlots,
        ctx.fallbackText,
        ctx.characterCtx
      );
      return {
        shotId: `${kit}.${checked.template}`,
        template: checked.template,
        slots: checked.slots,
      };
    },
    build: (slots, ctx) => {
      const styleKit = getStyleKit(styleId);
      const pal = ctx.palette ?? paletteForKit(ctx.look, kit);
      const scene = styleKit.buildScene(template, slots, {
        palette: pal,
        aspect: ctx.aspect,
        width: ctx.width,
        height: ctx.height,
        pace: ctx.pace,
        language: ctx.language,
        duration: ctx.duration,
        sceneIndex: ctx.sceneIndex,
        narration: ctx.narration,
        uploadedImageId: ctx.uploadedImageId,
        cast: ctx.cast,
        set: ctx.set,
        transitionOut: ctx.transitionOut,
      });
      scene.template = id;
      scene.slots = slots;
      return scene;
    },
  };
}

export const SHOTS: ShotDefinition[] = [
  // KINETIC (6)
  makeShot(
    'kinetic',
    'hook',
    '{text<=10w}',
    'punchy opener',
    ['lineart.title', 'infographic.title', 'whiteboard.title']
  ),
  makeShot(
    'kinetic',
    'statement',
    '{text<=16w}',
    'bold claim or beat',
    ['infographic.takeaway', 'lineart.scene', 'whiteboard.point']
  ),
  makeShot(
    'kinetic',
    'list',
    '{title?<=7w, items:[<=8w x2-4]}',
    'fast bullet points',
    ['lineart.list', 'whiteboard.list', 'infographic.steps']
  ),
  makeShot(
    'kinetic',
    'quote',
    '{text<=18w, author?<=5w}',
    'memorable quote',
    ['lineart.quote', 'kinetic.statement']
  ),
  makeShot(
    'kinetic',
    'emphasis',
    '{word<=2w, sub?<=12w}',
    'big keyword slam',
    ['kinetic.statement', 'infographic.takeaway']
  ),
  makeShot(
    'kinetic',
    'cta',
    '{text<=10w, sub?<=12w, icon?}',
    'strong closing CTA',
    ['infographic.takeaway', 'lineart.closing', 'whiteboard.summary']
  ),

  // INFOGRAPHIC (6)
  makeShot(
    'infographic',
    'title',
    '{title<=10w, subtitle?<=12w, icon?}',
    'clean topic card',
    ['lineart.title', 'whiteboard.title', 'kinetic.hook']
  ),
  makeShot(
    'infographic',
    'stat',
    '{value:num, prefix?, suffix?, label<=12w, icon?}',
    'big animated number',
    ['kinetic.emphasis', 'infographic.takeaway']
  ),
  makeShot(
    'infographic',
    'compare',
    '{leftTitle<=4w, leftPoints:[x2-3], rightTitle<=4w, rightPoints:[x2-3]}',
    'before/after or vs',
    ['whiteboard.compare', 'infographic.bars']
  ),
  makeShot(
    'infographic',
    'bars',
    '{title?<=8w, items:[{label<=4w, value:10-100} x3-4]}',
    'animated bar chart',
    ['infographic.compare', 'infographic.steps']
  ),
  makeShot(
    'infographic',
    'steps',
    '{title?<=8w, steps:[<=9w x3-4]}',
    'numbered process',
    ['whiteboard.list', 'kinetic.list', 'screencast.steps']
  ),
  makeShot(
    'infographic',
    'takeaway',
    '{text<=16w, icon?}',
    'crisp insight card',
    ['kinetic.statement', 'lineart.closing', 'whiteboard.summary']
  ),

  // LINEART (6)
  makeShot(
    'lineart',
    'title',
    '{title<=10w, subtitle?<=12w, illustration}',
    'calm drawn opener',
    ['whiteboard.title', 'infographic.title', 'kinetic.hook']
  ),
  makeShot(
    'lineart',
    'scene',
    '{text<=15w, caption?<=10w, illustration}',
    'minimal drawn scene',
    ['whiteboard.point', 'kinetic.statement', 'infographic.takeaway']
  ),
  makeShot(
    'lineart',
    'quote',
    '{text<=18w, author?<=5w, illustration?}',
    'quiet illustrated quote',
    ['kinetic.quote', 'lineart.scene']
  ),
  makeShot(
    'lineart',
    'list',
    '{title?<=7w, items:[<=7w x2-4], illustration?}',
    'gentle checklist',
    ['whiteboard.list', 'kinetic.list']
  ),
  makeShot(
    'lineart',
    'question',
    '{question<=14w, sub?<=10w, illustration?}',
    'reflective question',
    ['kinetic.hook', 'lineart.scene', 'whiteboard.point']
  ),
  makeShot(
    'lineart',
    'closing',
    '{text<=12w, sub?<=10w, illustration?}',
    'peaceful ending',
    ['kinetic.cta', 'whiteboard.summary', 'infographic.takeaway']
  ),

  // WHITEBOARD (6)
  makeShot(
    'whiteboard',
    'title',
    '{title<=10w, subtitle?<=12w, illustration}',
    'marker sketch opener',
    ['lineart.title', 'infographic.title', 'kinetic.hook']
  ),
  makeShot(
    'whiteboard',
    'point',
    '{heading<=12w, note?<=12w, illustration}',
    'teacher board point',
    ['lineart.scene', 'kinetic.statement', 'infographic.takeaway']
  ),
  makeShot(
    'whiteboard',
    'diagram',
    '{title?<=8w, nodes:[<=3w x2-3], note?<=10w}',
    'flow boxes diagram',
    ['infographic.steps', 'whiteboard.point']
  ),
  makeShot(
    'whiteboard',
    'list',
    '{title?<=8w, items:[<=8w x2-4]}',
    'handwritten bullet list',
    ['kinetic.list', 'lineart.list', 'infographic.steps']
  ),
  makeShot(
    'whiteboard',
    'compare',
    '{leftTitle<=3w, leftPoints:[x2-3], rightTitle<=3w, rightPoints:[x2-3]}',
    'board two-column compare',
    ['infographic.compare', 'whiteboard.list']
  ),
  makeShot(
    'whiteboard',
    'summary',
    '{text<=14w, sub?<=10w, illustration?}',
    'board wrap-up',
    ['lineart.closing', 'kinetic.cta', 'infographic.takeaway']
  ),

  // SCREENCAST (7)
  makeShot(
    'screencast',
    'intro',
    '{appName<=6w, tagline?<=12w, badge?<=3w}',
    'product/app opener',
    ['infographic.title', 'kinetic.hook']
  ),
  makeShot(
    'screencast',
    'phone',
    '{screenTitle<=5w, items?:[x2-3], ctaLabel?<=3w, caption<=10w}',
    'mobile app screen',
    ['screencast.browser', 'screencast.feature']
  ),
  makeShot(
    'screencast',
    'browser',
    '{url?, pageTitle<=6w, cards?:[x2-3], caption<=10w}',
    'web dashboard UI',
    ['screencast.phone', 'screencast.feature']
  ),
  makeShot(
    'screencast',
    'feature',
    '{featureTitle<=7w, detail?<=10w, actionLabel?<=3w, caption?<=10w}',
    'UI feature spotlight',
    ['whiteboard.point', 'infographic.takeaway']
  ),
  makeShot(
    'screencast',
    'steps',
    '{title?<=7w, steps:[<=6w x3-4], caption?<=10w}',
    'UI workflow steps',
    ['infographic.steps', 'whiteboard.list']
  ),
  makeShot(
    'screencast',
    'tools',
    '{title?<=7w, tools:[<=3w x2-4], caption?<=10w}',
    'tools/stack grid',
    ['screencast.feature', 'kinetic.list']
  ),
  makeShot(
    'screencast',
    'cta',
    '{headline<=10w, buttonText?<=4w, sub?<=10w}',
    'app CTA closing',
    ['kinetic.cta', 'infographic.takeaway']
  ),

  // CHARACTER 2D (7)
  makeShot(
    'character',
    'establishing',
    '{set, title<=9w, who, who2?, caption?<=14w}',
    'story world opener',
    ['lineart.title', 'kinetic.hook']
  ),
  makeShot(
    'character',
    'dialogue',
    '{set, leftWho, rightWho, lines:[{who, text<=14w, pose?, expression?} x2-3], caption?}',
    'two-character chat',
    ['character.monologue', 'character.reaction']
  ),
  makeShot(
    'character',
    'monologue',
    '{set, who, line<=14w, pose?, expression?, caption<=15w}',
    'character speaks line',
    ['character.thought', 'character.reaction']
  ),
  makeShot(
    'character',
    'thought',
    '{set, who, thought<=14w, expression?, caption?}',
    'character thinks quietly',
    ['character.monologue', 'lineart.question']
  ),
  makeShot(
    'character',
    'reaction',
    '{set, who, pose:surprised|shrug|cheer|idle, expression, bubble?<=10w, caption}',
    'expressive reaction',
    ['character.monologue', 'kinetic.emphasis']
  ),
  makeShot(
    'character',
    'walk',
    '{set, who, direction?:left|right, bubble?<=12w, caption}',
    'character walks & talks',
    ['character.monologue', 'character.establishing']
  ),
  makeShot(
    'character',
    'crowd',
    '{set, who, bubble?<=12w, caption}',
    'hero in public crowd',
    ['character.monologue', 'character.establishing']
  ),
];

export const SHOT_MAP: Map<string, ShotDefinition> = new Map(SHOTS.map((s) => [s.id, s]));

export function getShot(id: string): ShotDefinition | undefined {
  return SHOT_MAP.get(id);
}

export function extractTextFromSlots(slots: Record<string, unknown>): string {
  const parts: string[] = [];
  const preferKeys = [
    'text',
    'title',
    'heading',
    'headline',
    'question',
    'line',
    'thought',
    'caption',
    'featureTitle',
    'appName',
    'word',
    'label',
    'note',
    'sub',
    'subtitle',
  ];
  for (const k of preferKeys) {
    const val = slots[k];
    if (typeof val === 'string' && val.trim()) {
      parts.push(val.trim());
    }
  }
  if (Array.isArray(slots.items)) {
    for (const item of slots.items) {
      if (typeof item === 'string' && item.trim()) parts.push(item.trim());
      else if (item && typeof item === 'object' && typeof (item as { label?: unknown }).label === 'string') {
        parts.push(String((item as { label: string }).label).trim());
      }
    }
  }
  if (Array.isArray(slots.steps)) {
    for (const s of slots.steps) {
      if (typeof s === 'string' && s.trim()) parts.push(s.trim());
    }
  }
  if (Array.isArray(slots.lines)) {
    for (const line of slots.lines) {
      if (line && typeof line === 'object' && typeof (line as { text?: unknown }).text === 'string') {
        parts.push(String((line as { text: string }).text).trim());
      }
    }
  }
  const combined = parts.join(' — ').replace(/\s+/g, ' ').trim();
  return combined || 'Key point';
}

export function adaptSlotsForShot(
  sourceSlots: Record<string, unknown>,
  targetShotId: string,
  fallbackText: string,
  characterCtx?: Character2dValidateContext
): { shotId: string; template: string; slots: Record<string, unknown> } {
  const target = SHOT_MAP.get(targetShotId) ?? SHOT_MAP.get('kinetic.statement')!;
  const baseText = extractTextFromSlots(sourceSlots) || fallbackText;
  const sub =
    typeof sourceSlots.sub === 'string'
      ? sourceSlots.sub
      : typeof sourceSlots.subtitle === 'string'
        ? sourceSlots.subtitle
        : typeof sourceSlots.caption === 'string'
          ? sourceSlots.caption
          : typeof sourceSlots.note === 'string'
            ? sourceSlots.note
            : undefined;
  const illo = typeof sourceSlots.illustration === 'string' ? sourceSlots.illustration : 'bulb';
  const listItems = Array.isArray(sourceSlots.items)
    ? sourceSlots.items.map((x) => (typeof x === 'string' ? x : '')).filter(Boolean)
    : Array.isArray(sourceSlots.steps)
      ? sourceSlots.steps.map((x) => (typeof x === 'string' ? x : '')).filter(Boolean)
      : undefined;

  let candidate: Record<string, unknown> = {};
  switch (target.id) {
    case 'kinetic.hook':
    case 'kinetic.statement':
    case 'kinetic.cta':
    case 'infographic.takeaway':
    case 'lineart.closing':
    case 'whiteboard.summary':
      candidate = { text: baseText, ...(sub ? { sub } : {}), ...(illo ? { illustration: illo } : {}) };
      break;
    case 'kinetic.emphasis':
      candidate = { word: baseText.split(/\s+/).slice(0, 2).join(' ') || baseText, ...(sub ? { sub } : { sub: baseText }) };
      break;
    case 'kinetic.quote':
    case 'lineart.quote':
      candidate = {
        text: baseText,
        ...(typeof sourceSlots.author === 'string' ? { author: sourceSlots.author } : {}),
        illustration: illo,
      };
      break;
    case 'kinetic.list':
    case 'lineart.list':
    case 'whiteboard.list':
      candidate = {
        ...(typeof sourceSlots.title === 'string' ? { title: sourceSlots.title } : {}),
        items: listItems && listItems.length > 0 ? listItems : [baseText],
        illustration: illo,
      };
      break;
    case 'infographic.title':
    case 'lineart.title':
    case 'whiteboard.title':
      candidate = { title: baseText, ...(sub ? { subtitle: sub } : {}), illustration: illo };
      break;
    case 'infographic.steps':
    case 'screencast.steps':
      candidate = {
        ...(typeof sourceSlots.title === 'string' ? { title: sourceSlots.title } : {}),
        steps: listItems && listItems.length >= 2 ? listItems : [baseText],
        caption: sub || baseText,
      };
      break;
    case 'lineart.scene':
      candidate = { text: baseText, ...(sub ? { caption: sub } : {}), illustration: illo };
      break;
    case 'lineart.question':
      candidate = { question: baseText, ...(sub ? { sub } : {}), illustration: illo };
      break;
    case 'whiteboard.point':
      candidate = { heading: baseText, ...(sub ? { note: sub } : {}), illustration: illo };
      break;
    case 'screencast.feature':
      candidate = { featureTitle: baseText, ...(sub ? { detail: sub } : {}), caption: sub || baseText };
      break;
    case 'screencast.cta':
      candidate = { headline: baseText, ...(sub ? { sub } : {}) };
      break;
    default:
      candidate = { ...sourceSlots, text: baseText, title: baseText, heading: baseText };
      break;
  }

  return target.validate(candidate, { fallbackText: baseText, characterCtx });
}

const TEXT_ONLY_SWAP_CHAIN = [
  'kinetic.statement',
  'infographic.takeaway',
  'lineart.scene',
  'whiteboard.point',
];

export function isTextOnlyShot(shotId: string): boolean {
  return (
    shotId.startsWith('kinetic.') ||
    shotId === 'infographic.takeaway' ||
    shotId === 'infographic.title' ||
    shotId.startsWith('lineart.') ||
    shotId === 'whiteboard.title' ||
    shotId === 'whiteboard.point' ||
    shotId === 'whiteboard.summary' ||
    shotId === 'whiteboard.list'
  );
}

export function pickSimilarShotId(
  currentShotId: string,
  forbiddenShots: Set<string>,
  forbiddenKits: Set<string>
): string {
  const def = SHOT_MAP.get(currentShotId);
  const candidates = [
    ...(def?.similarShots ?? []),
    ...(isTextOnlyShot(currentShotId) ? TEXT_ONLY_SWAP_CHAIN : []),
  ];
  for (const cand of candidates) {
    const kit = cand.split('.')[0];
    if (!forbiddenShots.has(cand) && !forbiddenKits.has(kit) && SHOT_MAP.has(cand)) {
      return cand;
    }
  }
  for (const cand of candidates) {
    if (!forbiddenShots.has(cand) && SHOT_MAP.has(cand)) {
      return cand;
    }
  }
  return 'kinetic.statement';
}

export function getShotId(scene: SceneItem, meta?: Pick<SceneMeta, 'style'> | null): string {
  if (!scene.template) return 'unknown';
  if (scene.template === 'custom') return 'custom';
  if (SHOT_MAP.has(scene.template)) return scene.template;
  if (meta?.style && meta.style in STYLE_TO_SHORT_KIT) {
    const shortKit = STYLE_TO_SHORT_KIT[meta.style as ReadyVideoStyleId];
    const combined = `${shortKit}.${scene.template}`;
    if (SHOT_MAP.has(combined)) return combined;
  }
  // Check if any kit owns this bare template name
  for (const s of SHOTS) {
    if (s.template === scene.template) return s.id;
  }
  return 'unknown';
}

export function catalogForPrompt(): string {
  const shotLines = SHOTS.map((s) => `${s.id} | ${s.slotSignature} | ${s.hint}`).join('\n');
  return `SHOT LIBRARY (k="<kit>.<template>", s=<slots>):
${shotLines}
SETS: ${SET_NAMES.join(',')}
POSES: ${CHARACTER_POSES.join(',')} | EXPR: ${CHARACTER_EXPRESSIONS.join(',')}
ILLUSTRATIONS: ${ILLUSTRATION_NAMES.join(',')}`;
}
