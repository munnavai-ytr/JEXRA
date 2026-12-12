import type { CreativeBrief } from './creativeBriefSchema';
import type { InputAnalysis } from './analysis';

export type ScreenTextPolicy = 'none' | 'titles';

export interface ScreenTextPolicyInput {
  creativeBrief?: CreativeBrief | null;
  userText?: string | null;
  analysis?: Pick<InputAnalysis, 'sourceText'> | null;
  scenes?: Array<{
    visualMedium?: string;
    visualNeed?: string;
  }>;
  /** Captions mode is accepted only to explicitly document that it never enables scene titles. */
  captionsMode?: 'off' | 'smart' | 'subtitle' | string;
}

const GENERIC_SUBJECT_RE = /^(?:visual\s+(?:story\s+)?subject|subject|video|untitled|none|n\/a)$/i;

const CTA_PATTERN_RE = /\b(?:call[\s-]+to[\s-]+action|cta|end[\s-]?card|buy\s+now|order\s+now|book\s+now|reserve|sign\s+up|learn\s+more|shop\s+now|visit\s+us|get\s+started)\b/i;

const NEGATED_SCREEN_TEXT_RE =
  /\b(?:no|without|avoid|disable|hide|turn\s+off|skip)\s+(?:any\s+)?(?:on[\s-]?screen\s+)?(?:text|titles?|subtitles?|captions?|lower[\s-]?thirds?|labels?|words?)\b|\bcaptions?\s*(?:=|:)?\s*off\b/gi;

const EXPLICIT_SCREEN_TEXT_ASK_RE =
  /\b(?:on[\s-]?screen\s+text|with\s+titles?|show\s+titles?|add\s+titles?|title\s+cards?|headline\s+text|text\s+overlay|lower[\s-]?third\s+title|tagline|slogan|price\s+tag|call[\s-]+to[\s-]+action|cta|end[\s-]?card|product\s+name\s+on\s+screen|kinetic\s+typ(?:e|ography)|show\s+(?:numbers?|stats?|chart|diagram)|infographic)\b|(?:শিরোনাম|টাইটেল|টেক্সট\s*দেখাও|স্ক্রিনে\s*লেখা)|(?:शीर्षक|टेक्स्ट\s*दिखाएं)|(?:عنوان|نص\s*على\s*الشاشة)/i;

const MUST_SHOW_TEXT_RE =
  /\b(?:on[\s-]?screen\s+text|titles?|headline|tagline|slogan|price|call[\s-]+to[\s-]+action|cta|end[\s-]?card|title[\s-]?card|name[\s-]?card|brand\s+badge|logo\s+text|kinetic\s+type|chart|diagram|infographic|stats?|numbers?)\b|(?:শিরোনাম|টাইটেল)/i;

const TEXT_HEAVY_MEDIUMS = new Set([
  'chart',
  'diagram',
  'ui_demo',
  'kinetic_type',
]);

const TEXT_HEAVY_NEEDS = new Set([
  'chart',
  'comparison',
  'ui',
  'text_only',
]);

function stripNegations(text: string): string {
  return text.replace(NEGATED_SCREEN_TEXT_RE, ' ');
}

function briefHasProductName(brief: CreativeBrief): boolean {
  const maybeExtra = brief as CreativeBrief & { productName?: string };
  if (maybeExtra.productName && maybeExtra.productName.trim().length > 0) {
    const cleanProd = maybeExtra.productName.trim();
    if (!GENERIC_SUBJECT_RE.test(cleanProd) && !/^product\s+name$/i.test(cleanProd)) {
      return true;
    }
  }
  if (brief.subjectSpec?.name && brief.subjectSpec.name.trim().length > 0) {
    return !GENERIC_SUBJECT_RE.test(brief.subjectSpec.name.trim());
  }
  const subj = (brief.subject || '').trim();
  return subj.length > 0 && !GENERIC_SUBJECT_RE.test(subj);
}

function briefHasCta(brief: CreativeBrief): boolean {
  const maybeExtra = brief as CreativeBrief & { callToAction?: string };
  if (maybeExtra.callToAction && maybeExtra.callToAction.trim().length > 0) {
    return true;
  }
  if (Array.isArray(brief.structure) && brief.structure.some((s) => CTA_PATTERN_RE.test(s?.beat || ''))) {
    return true;
  }
  if (Array.isArray(brief.mustShow) && brief.mustShow.some((m) => CTA_PATTERN_RE.test(m || ''))) {
    return true;
  }
  if (Array.isArray(brief.assumed) && brief.assumed.some((a) => CTA_PATTERN_RE.test(a || ''))) {
    return true;
  }
  return CTA_PATTERN_RE.test(brief.visualStrategy || '');
}

/**
 * Deterministic Screen Text Policy ("none" | "titles").
 * - Captions mode ("off" | "smart" | "subtitle") NEVER enables scene titles.
 * - Returns "titles" ONLY when the brief asks for on-screen text (ad/promo w/ product name or CTA,
 *   explicit mustShow text, chart/diagram/ui_demo/kinetic_type scenes) OR user text explicitly asks for titles/text.
 */
export function computeScreenTextPolicy(input: ScreenTextPolicyInput): ScreenTextPolicy {
  // Explicitly ignore input.captionsMode: captions overlay and scene titles are independent.
  void input.captionsMode;

  const brief = input.creativeBrief ?? null;
  if (brief) {
    if (
      (brief.videoKind === 'ad' || brief.videoKind === 'promo') &&
      (briefHasProductName(brief) || briefHasCta(brief))
    ) {
      return 'titles';
    }

    for (const item of brief.mustShow ?? []) {
      const cleaned = stripNegations(String(item || ''));
      if (MUST_SHOW_TEXT_RE.test(cleaned)) {
        return 'titles';
      }
    }
  }

  if (Array.isArray(input.scenes)) {
    for (const sc of input.scenes) {
      if (sc?.visualMedium && TEXT_HEAVY_MEDIUMS.has(sc.visualMedium)) {
        return 'titles';
      }
      if (sc?.visualNeed && TEXT_HEAVY_NEEDS.has(sc.visualNeed)) {
        return 'titles';
      }
    }
  }

  const rawRequestText = [input.userText ?? '', input.analysis?.sourceText ?? '']
    .filter(Boolean)
    .join('\n')
    .trim();

  if (rawRequestText) {
    const cleanedRequest = stripNegations(rawRequestText);
    if (EXPLICIT_SCREEN_TEXT_ASK_RE.test(cleanedRequest)) {
      return 'titles';
    }
  }

  return 'none';
}

export function clearSceneScreenText<
  T extends { primaryText?: string; secondaryText?: string }
>(scenes: T[], policy: ScreenTextPolicy): T[] {
  if (policy !== 'none') return scenes;
  return scenes.map((scene) => ({
    ...scene,
    primaryText: '',
    secondaryText: '',
  }));
}
