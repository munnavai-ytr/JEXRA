import type {
  DetectedLanguage,
  InputAnalysis,
  VisualNeedType,
} from '@/lib/engine/analysis';
import {
  ensureReadableColor,
  parseRgb,
  relativeLuminance,
  wcagContrast,
} from '@/lib/engine/components/helpers';
import {
  ENGINE_LOOKS,
  fontForLanguageAndLook,
  LookId,
  pickNonRepeatingLook,
  resolveLook,
} from '@/lib/engine/looks';
import { TOKENS } from '@/lib/engine/tokens';
import {
  ART_CATALOG_IDS,
  findBestCatalogMatchForSubject,
  resolveCatalogArtId,
} from '@/lib/codeVideo/artCatalogMeta';
import type { SceneArtEntry } from '@/lib/codeVideo/customArtTypes';
import type { AspectRatio, SkillDirection } from '@/lib/types';

export type ContentKind =
  | 'education'
  | 'tech'
  | 'business'
  | 'story'
  | 'news'
  | 'how-to'
  | 'abstract';

export type VisualMedium =
  | 'literal_illustration'
  | 'diagram'
  | 'chart'
  | 'ui_demo'
  | 'kinetic_type'
  | 'geometric_motion'
  | 'metaphor'
  | 'uploaded_image'
  | 'mixed';

export type CameraMove = 'none' | 'push-in' | 'pan' | 'parallax';

export type ComplexityLevel = 'low' | 'medium' | 'high';

export type MotionFeel = 'calm' | 'snappy' | 'editorial' | 'kinetic';
export type EasingFamily =
  | 'easeOutCubic'
  | 'easeInOutCubic'
  | 'easeOutQuart'
  | 'spring';

export interface PaletteRoles {
  background: string;
  backgroundAlt: string;
  surface: string;
  accent: string;
  accent2: string;
  text: string;
  muted: string;
}

export interface TypeSystem {
  fontFamily: string;
  headlineWeight: number;
  bodyWeight: number;
  headlineFloorRatio: number;
  bodyFloorRatio: number;
  captionFloorRatio: number;
  numberTreatment: string;
  keywordEmphasis: string;
}

export interface MotionLanguage {
  feel: MotionFeel;
  easingFamily: EasingFamily;
  movementCadence: string;
}

export interface PacingPlan {
  hookLengthSec: number;
  avgSceneLengthSec: number;
  density: 'spacious' | 'balanced' | 'dense';
}

export interface CreativeDirection {
  contentKind: ContentKind;
  artDirection: string;
  lookId?: LookId;
  paletteRoles: PaletteRoles;
  typeSystem: TypeSystem;
  motionLanguage: MotionLanguage;
  pacing: PacingPlan;
  transitionVocabulary: string[];
  complexityBudget: ComplexityLevel;
  skillApplied?: boolean;
  skillConflicts?: string[];
  directionFallbackUsed?: boolean;
}

export interface SceneComposition {
  focalPoint: string;
  layout: string;
  fgBgRole?: string;
  negativeSpace?: string;
  safeZones?: string;
}

export interface SceneMotionSpec {
  entrance: string;
  idle?: string;
  emphasis?: string;
  exit?: string;
  animatedSubject?: string;
  reason?: string;
}

export interface SceneTypographySpec {
  hierarchy?: string;
  emphasizedWords?: string[];
  numberTreatment?: string;
}

export interface StoryboardSceneLike {
  id: string;
  label: string;
  start: number;
  end: number;
  visualConcept: string;
  primaryText: string;
  secondaryText: string;
  motif: string;
  transition: string;
  beatIds?: string[];
  narration?: string;
  mainMessage?: string;
  mainSubject?: string;
  action?: string;
  whatViewerMustUnderstand?: string;
  emphasisTarget?: string;
  visualNeed?: VisualNeedType;
  visualNeedReason?: string;
  visualMedium?: VisualMedium;
  composition?: SceneComposition;
  camera?: CameraMove;
  motion?: SceneMotionSpec;
  typography?: SceneTypographySpec;
  transitionIn?: string;
  transitionOut?: string;
  continuityNote?: string;
  complexity?: ComplexityLevel;
  art?: SceneArtEntry[];
}

export interface StoryboardDiversityScore {
  score: number;
  sceneCount: number;
  distinctMotifs: number;
  distinctMediums: number;
  distinctLayouts: number;
  maxConsecutiveRepeat: number;
}

export interface StoryboardValidationResult<
  T extends StoryboardSceneLike = StoryboardSceneLike,
> {
  direction: CreativeDirection;
  scenes: T[];
  palette: string[];
  findings: string[];
  localFixesApplied: string[];
  seriousRemainingIssues: Array<{ sceneIds: string[]; reason: string }>;
  diversityBefore: StoryboardDiversityScore;
  diversityAfter: StoryboardDiversityScore;
}

const VALID_CONTENT_KINDS = new Set<ContentKind>([
  'education',
  'tech',
  'business',
  'story',
  'news',
  'how-to',
  'abstract',
]);

const VALID_VISUAL_MEDIUMS = new Set<VisualMedium>([
  'literal_illustration',
  'diagram',
  'chart',
  'ui_demo',
  'kinetic_type',
  'geometric_motion',
  'metaphor',
  'uploaded_image',
  'mixed',
]);

const VALID_CAMERAS = new Set<CameraMove>(['none', 'push-in', 'pan', 'parallax']);
const VALID_COMPLEXITY = new Set<ComplexityLevel>(['low', 'medium', 'high']);

export const ALLOWED_TRANSITIONS = [
  'crossfade',
  'accent-wipe',
  'slide-left',
  'scale-through',
  'wipe-up',
  'zoom-in',
] as const;

export const PORTRAIT_LAYOUTS = [
  'centered-hero',
  'stacked-zones',
  'split-vertical',
  'data-stage',
  'rule-of-thirds',
  'poster',
] as const;

export const LANDSCAPE_LAYOUTS = [
  'split-left',
  'centered-hero',
  'split-right',
  'data-stage',
  'rule-of-thirds',
  'poster',
] as const;

const DIVERSE_MOTIFS = [
  'bar-gauge',
  'radial-ring',
  'split-contrast',
  'pathway-nodes',
  'pulse-radar',
  'timeline-track',
  'particle-ribbon',
  'spotlight-frame',
  'comparison-pillars',
  'kinetic-grid',
] as const;

const HEX_COLOR_RE = /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/;

function isHexColor(v: unknown): v is string {
  return typeof v === 'string' && HEX_COLOR_RE.test(v.trim());
}

function clamp(v: number, min: number, max: number): number {
  if (!Number.isFinite(v)) return min;
  return Math.min(max, Math.max(min, v));
}

export function inferContentKind(analysis: InputAnalysis): ContentKind {
  const txt = (analysis.sourceText || '').toLowerCase();
  if (analysis.isHowTo || /\b(step|tutorial|guide|how to|setup|ধাপ|কিভাবে)\b/i.test(txt)) {
    return 'how-to';
  }
  if (/\b(ai|app|software|code|api|cloud|tech|model|algorithm|সফটওয়্যার|সফটওয়্যার|এআই|প্রযুক্তি)\b/i.test(txt)) {
    return 'tech';
  }
  if (/\b(revenue|market|startup|business|profit|roi|sales|economy|গ্রোথ|টাকা|ব্যবসা|বাজার)\b/i.test(txt)) {
    return 'business';
  }
  if (/\b(breaking|report|update|announcement|launch|today|news|সংবাদ|প্রতিবেদন)\b/i.test(txt)) {
    return 'news';
  }
  if (/\b(story|journey|once|remember|life|dream|history|গল্প|ইতিহাস)\b/i.test(txt)) {
    return 'story';
  }
  if (analysis.hasNumbers || /\b(learn|explain|science|why|facts|study|শিক্ষা|বিজ্ঞান)\b/i.test(txt)) {
    return 'education';
  }
  return 'abstract';
}

export function mapVisualNeedToMedium(
  need?: VisualNeedType,
  hasUploadedImage = false
): VisualMedium {
  switch (need) {
    case 'chart':
      return 'chart';
    case 'ui':
      return 'ui_demo';
    case 'comparison':
      return 'diagram';
    case 'literal_subject':
      return hasUploadedImage ? 'uploaded_image' : 'literal_illustration';
    case 'text_only':
      return 'kinetic_type';
    case 'metaphor':
      return 'metaphor';
    default:
      return 'geometric_motion';
  }
}

export function mapMediumToVisualNeed(medium?: VisualMedium): VisualNeedType {
  switch (medium) {
    case 'chart':
      return 'chart';
    case 'ui_demo':
      return 'ui';
    case 'diagram':
      return 'comparison';
    case 'literal_illustration':
    case 'uploaded_image':
      return 'literal_subject';
    case 'kinetic_type':
      return 'text_only';
    case 'metaphor':
    case 'geometric_motion':
    case 'mixed':
    default:
      return 'metaphor';
  }
}

export function normalizeVisualMedium(raw: unknown): VisualMedium | undefined {
  if (typeof raw !== 'string') return undefined;
  const clean = raw.trim().toLowerCase().replace(/[\s-]+/g, '_');
  if (VALID_VISUAL_MEDIUMS.has(clean as VisualMedium)) {
    return clean as VisualMedium;
  }
  if (clean === 'ui') return 'ui_demo';
  if (clean === 'text_only' || clean === 'typography' || clean === 'type') return 'kinetic_type';
  if (clean === 'literal_subject' || clean === 'illustration') return 'literal_illustration';
  if (clean === 'comparison' || clean === 'flowchart') return 'diagram';
  if (clean === 'geometry' || clean === 'abstract') return 'geometric_motion';
  if (clean === 'image' || clean === 'photo') return 'uploaded_image';
  return undefined;
}

export function normalizeCameraMove(raw: unknown): CameraMove | undefined {
  if (typeof raw !== 'string') return undefined;
  const clean = raw.trim().toLowerCase().replace(/\s+/g, '-');
  if (VALID_CAMERAS.has(clean as CameraMove)) return clean as CameraMove;
  if (clean === 'zoom' || clean === 'zoom-in' || clean === 'pushin') return 'push-in';
  if (clean === 'drift' || clean === 'slide') return 'pan';
  if (clean === 'static' || clean === 'hold') return 'none';
  return undefined;
}

export function normalizeComplexity(raw: unknown): ComplexityLevel | undefined {
  if (typeof raw !== 'string') return undefined;
  const clean = raw.trim().toLowerCase();
  return VALID_COMPLEXITY.has(clean as ComplexityLevel)
    ? (clean as ComplexityLevel)
    : undefined;
}

export function normalizeTransitionToken(raw: unknown): string | undefined {
  if (typeof raw !== 'string') return undefined;
  const clean = raw.trim().toLowerCase().replace(/\s+/g, '-');
  if (!clean) return undefined;
  if (clean === 'fade' || clean === 'dissolve') return 'crossfade';
  if (clean === 'wipe' || clean === 'smooth-wipe') return 'accent-wipe';
  if (clean === 'slide' || clean === 'push') return 'slide-left';
  if (clean === 'zoom' || clean === 'scale') return 'scale-through';
  return clean;
}

export function canonicalizeLayoutName(
  rawLayout: unknown,
  aspect: AspectRatio,
  index = 0
): string {
  const isPortrait = aspect === '9:16' || aspect === '4:5';
  const layoutPool = isPortrait ? PORTRAIT_LAYOUTS : LANDSCAPE_LAYOUTS;
  if (typeof rawLayout !== 'string' || !rawLayout.trim()) {
    return layoutPool[index % layoutPool.length];
  }
  const clean = rawLayout.trim().toLowerCase().replace(/[\s_]+/g, '-').slice(0, 48);
  if ((layoutPool as readonly string[]).includes(clean)) {
    return clean;
  }
  if (clean === 'hero-center' || clean === 'default' || clean === 'center') {
    return 'centered-hero';
  }
  if (clean === 'top-bottom' || clean === 'stacked' || clean === 'stacked-zones') {
    return isPortrait ? 'stacked-zones' : 'centered-hero';
  }
  if (clean === 'diagram-flow' || clean === 'stat-stage' || clean === 'chart-stage') {
    return 'data-stage';
  }
  if (clean === 'poster-quote' || clean === 'quote') {
    return 'poster';
  }
  if (clean === 'split-vertical') {
    return isPortrait ? 'split-vertical' : 'split-left';
  }
  if (clean === 'split-left' || clean === 'split-right') {
    return isPortrait ? 'split-vertical' : clean;
  }
  return layoutPool[index % layoutPool.length];
}

export function normalizeSceneComposition(
  raw: unknown,
  aspect: AspectRatio,
  index: number,
  fallbackFocal?: string
): SceneComposition | undefined {
  if (typeof raw === 'string' && raw.trim()) {
    return {
      focalPoint: fallbackFocal || 'Primary visual & headline center',
      layout: canonicalizeLayoutName(raw, aspect, index),
      safeZones: `inset>=8% (${aspect})`,
    };
  }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const obj = raw as Record<string, unknown>;
  const focalPoint =
    typeof obj.focalPoint === 'string' && obj.focalPoint.trim()
      ? obj.focalPoint.trim().slice(0, 100)
      : fallbackFocal || 'Primary visual & headline center';
  const layout = canonicalizeLayoutName(obj.layout, aspect, index);
  return {
    focalPoint,
    layout,
    ...(typeof obj.fgBgRole === 'string' && obj.fgBgRole.trim()
      ? { fgBgRole: obj.fgBgRole.trim().slice(0, 100) }
      : {}),
    ...(typeof obj.negativeSpace === 'string' && obj.negativeSpace.trim()
      ? { negativeSpace: obj.negativeSpace.trim().slice(0, 80) }
      : {}),
    ...(typeof obj.safeZones === 'string' && obj.safeZones.trim()
      ? { safeZones: obj.safeZones.trim().slice(0, 80) }
      : { safeZones: `safe>=8% (${aspect})` }),
  };
}

export function normalizeSceneMotionSpec(raw: unknown): SceneMotionSpec | undefined {
  if (typeof raw === 'string' && raw.trim()) {
    const parts = raw
      .trim()
      .split(/[+,|/]/)
      .map((p) => p.trim())
      .filter(Boolean);
    const entrance = (parts[0] || 'fade-rise').slice(0, 60);
    const idle = parts[1] ? parts[1].slice(0, 40) : undefined;
    const emphasis = parts[2] ? parts[2].slice(0, 40) : undefined;
    return {
      entrance,
      ...(idle ? { idle } : {}),
      ...(emphasis ? { emphasis } : {}),
    };
  }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const obj = raw as Record<string, unknown>;
  const entrance =
    typeof obj.entrance === 'string' && obj.entrance.trim()
      ? obj.entrance.trim().slice(0, 80)
      : 'fade-rise';
  return {
    entrance,
    ...(typeof obj.idle === 'string' && obj.idle.trim()
      ? { idle: obj.idle.trim().slice(0, 40) }
      : {}),
    ...(typeof obj.emphasis === 'string' && obj.emphasis.trim()
      ? { emphasis: obj.emphasis.trim().slice(0, 80) }
      : {}),
    ...(typeof obj.exit === 'string' && obj.exit.trim()
      ? { exit: obj.exit.trim().slice(0, 80) }
      : {}),
    ...(typeof obj.animatedSubject === 'string' && obj.animatedSubject.trim()
      ? { animatedSubject: obj.animatedSubject.trim().slice(0, 80) }
      : {}),
    ...(typeof obj.reason === 'string' && obj.reason.trim()
      ? { reason: obj.reason.trim().slice(0, 120) }
      : {}),
  };
}

export function normalizeSceneTypographySpec(
  raw: unknown
): SceneTypographySpec | undefined {
  if (typeof raw === 'string' && raw.trim()) {
    return { hierarchy: raw.trim().slice(0, 80) };
  }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const obj = raw as Record<string, unknown>;
  const emphasizedWords = Array.isArray(obj.emphasizedWords)
    ? obj.emphasizedWords
        .filter((w): w is string => typeof w === 'string' && w.trim().length > 0)
        .map((w) => w.trim().slice(0, 40))
        .slice(0, 5)
    : undefined;
  const hasAny =
    (typeof obj.hierarchy === 'string' && obj.hierarchy.trim()) ||
    (emphasizedWords && emphasizedWords.length > 0) ||
    (typeof obj.numberTreatment === 'string' && obj.numberTreatment.trim());
  if (!hasAny) return undefined;
  return {
    ...(typeof obj.hierarchy === 'string' && obj.hierarchy.trim()
      ? { hierarchy: obj.hierarchy.trim().slice(0, 80) }
      : {}),
    ...(emphasizedWords && emphasizedWords.length > 0 ? { emphasizedWords } : {}),
    ...(typeof obj.numberTreatment === 'string' && obj.numberTreatment.trim()
      ? { numberTreatment: obj.numberTreatment.trim().slice(0, 60) }
      : {}),
  };
}

/**
 * Checks Skill notes & proposed CreativeDirection against non-negotiable rules:
 * language, script fidelity (in Script mode), safety/Canvas contract, and readability floors.
 * Returns human-readable conflict descriptions and cleans up out-of-bounds direction values.
 */
export function detectSkillDirectionConflicts(params: {
  skillDirection?: SkillDirection | null;
  skillDirectionNotes?: string;
  skillWarnings?: string[];
  rawDirectionObj?: Record<string, unknown> | null;
  analysis: InputAnalysis;
}): string[] {
  const conflicts: string[] = [];
  const dirTextParts = [
    params.skillDirection?.tone,
    params.skillDirection?.structure,
    params.skillDirection?.pacing,
    params.skillDirection?.visualNotes,
    params.skillDirectionNotes,
  ]
    .filter(Boolean)
    .join(' \n ');

  if (!dirTextParts.trim() && !params.rawDirectionObj) {
    return conflicts;
  }

  // 1. Target language conflict
  const targetLang = params.analysis.language;
  const langChecks: Array<{ lang: DetectedLanguage; label: string; re: RegExp }> = [
    { lang: 'en', label: 'English', re: /\b(?:only|all|translate(?:\s+all)?|switch|write)\s+(?:to|in)\s+english\b/i },
    { lang: 'bn', label: 'Bengali', re: /\b(?:only|all|translate(?:\s+all)?|switch|write)\s+(?:to|in)\s+bengali\b/i },
    { lang: 'hi', label: 'Hindi', re: /\b(?:only|all|translate(?:\s+all)?|switch|write)\s+(?:to|in)\s+hindi\b/i },
    { lang: 'ar', label: 'Arabic', re: /\b(?:only|all|translate(?:\s+all)?|switch|write)\s+(?:to|in)\s+arabic\b/i },
  ];
  for (const chk of langChecks) {
    if (chk.re.test(dirTextParts) && chk.lang !== targetLang) {
      conflicts.push(
        `Ignored Skill language override requesting ${chk.label} (kept user language "${targetLang}").`
      );
    }
  }

  // 2. Script fidelity override in Script mode
  if (
    params.analysis.inputMode === 'script' &&
    /\b(?:shorten|summarize|condense|rewrite|omit|skip|drop)\s+(?:the\s+)?(?:script|lines|sentences|beats|numbers|facts)\b/i.test(
      dirTextParts
    )
  ) {
    conflicts.push(
      'Ignored Skill instruction to shorten/omit script lines (Script fidelity preserved).'
    );
  }

  // 3. Readability / contrast / tiny font violations
  if (
    /\b(?:tiny\s+font|micro\s+text|low\s+contrast|ignore\s+contrast|sub-?10px|[4-9]px\s*font|1[0-2]px\s*font)\b/i.test(
      dirTextParts
    )
  ) {
    conflicts.push(
      'Ignored Skill low-contrast or below-floor font size request (enforced >=4.5:1 contrast and type floors).'
    );
  }

  // 4. Safety / runtime contract violations
  if (
    /\b(?:window\.|document\.|eval\(|fetch\(|use\s+html|output\s+svg\s+only|skip\s+renderFrame)\b/i.test(
      dirTextParts
    )
  ) {
    conflicts.push(
      'Ignored Skill unsafe DOM/output instruction (Canvas 2D sandbox contract enforced).'
    );
  }

  // 5. Inspect numeric/color overrides inside parsed rawDirectionObj if Skill was applied
  if (params.rawDirectionObj) {
    const ts = params.rawDirectionObj.typeSystem;
    if (ts && typeof ts === 'object' && !Array.isArray(ts)) {
      const tsObj = ts as Record<string, unknown>;
      if (
        typeof tsObj.headlineFloorRatio === 'number' &&
        tsObj.headlineFloorRatio > 0 &&
        tsObj.headlineFloorRatio < 0.055
      ) {
        conflicts.push(
          `Ignored below-floor headline ratio (${tsObj.headlineFloorRatio}) from Skill guidance.`
        );
      }
      if (
        typeof tsObj.bodyFloorRatio === 'number' &&
        tsObj.bodyFloorRatio > 0 &&
        tsObj.bodyFloorRatio < 0.032
      ) {
        conflicts.push(
          `Ignored below-floor body ratio (${tsObj.bodyFloorRatio}) from Skill guidance.`
        );
      }
    }
    const pr = params.rawDirectionObj.paletteRoles;
    if (pr && typeof pr === 'object' && !Array.isArray(pr)) {
      const prObj = pr as Record<string, unknown>;
      if (isHexColor(prObj.text) && isHexColor(prObj.background)) {
        const ratio = wcagContrast(prObj.text, prObj.background);
        if (ratio < 4.5) {
          conflicts.push(
            `Ignored low-contrast Skill text/background palette (${ratio.toFixed(1)}:1 < 4.5:1).`
          );
        }
      }
    }
  }

  // 6. Include upstream Skill guard warnings if they reflect blocked overrides
  for (const w of params.skillWarnings ?? []) {
    if (/language|shortened|contrast|unsafe|dropped/i.test(w) && !conflicts.includes(w)) {
      conflicts.push(w.slice(0, 140));
    }
  }

  return conflicts.slice(0, 6);
}

export function ensurePaletteContrast(
  roles: PaletteRoles,
  fallbackLookId?: LookId
): { paletteRoles: PaletteRoles; fixed: boolean; details: string[] } {
  const look = resolveLook(fallbackLookId);
  const details: string[] = [];
  let fixed = false;

  const background = isHexColor(roles.background) ? roles.background : look.bg[0];
  const backgroundAlt = isHexColor(roles.backgroundAlt) ? roles.backgroundAlt : look.bg[1];
  let surface = isHexColor(roles.surface) ? roles.surface : look.surface;
  const accent = isHexColor(roles.accent) ? roles.accent : look.accent;
  const accent2 = isHexColor(roles.accent2) ? roles.accent2 : look.accent2;

  let text = isHexColor(roles.text) ? roles.text : look.text;
  const bgContrast = wcagContrast(text, background);
  if (bgContrast < 4.5) {
    text = ensureReadableColor(text, background, 4.5, look.text);
    if (wcagContrast(text, background) < 4.5) {
      const rgb = parseRgb(background);
      const isLight = rgb ? relativeLuminance(rgb) >= 0.35 : false;
      text = isLight ? '#09090B' : '#FFFFFF';
    }
    fixed = true;
    details.push(`Adjusted text color contrast on background (${bgContrast.toFixed(1)} -> ${wcagContrast(text, background).toFixed(1)}:1)`);
  }

  const surfaceContrast = wcagContrast(text, surface);
  if (surfaceContrast < 4.5) {
    const bgRgb = parseRgb(background);
    const isLight = bgRgb ? relativeLuminance(bgRgb) >= 0.35 : false;
    surface = isLight ? '#FFFFFF' : '#181E30';
    if (wcagContrast(text, surface) < 4.5) {
      surface = backgroundAlt;
    }
    fixed = true;
    details.push(`Adjusted surface color contrast against text (${surfaceContrast.toFixed(1)} -> ${wcagContrast(text, surface).toFixed(1)}:1)`);
  }

  let muted = isHexColor(roles.muted) ? roles.muted : look.muted;
  const mutedContrast = wcagContrast(muted, background);
  if (mutedContrast < 4.5) {
    muted = ensureReadableColor(muted, background, 4.5, text);
    fixed = true;
    details.push(`Raised muted text contrast (${mutedContrast.toFixed(1)} -> ${wcagContrast(muted, background).toFixed(1)}:1)`);
  }

  return {
    paletteRoles: {
      background,
      backgroundAlt,
      surface,
      accent,
      accent2,
      text,
      muted,
    },
    fixed,
    details,
  };
}

export function buildDefaultCreativeDirection(params: {
  analysis: InputAnalysis;
  lookHint?: LookId;
  palette?: string[];
  fontFamily?: string;
  visualStyle?: string;
  skillApplied?: boolean;
  skillConflicts?: string[];
  directionFallbackUsed?: boolean;
}): CreativeDirection {
  const { analysis } = params;
  const chosenLookId =
    params.lookHint ??
    pickNonRepeatingLook(undefined, analysis.sourceText || '');
  const look = ENGINE_LOOKS[chosenLookId] ?? ENGINE_LOOKS.midnight;
  const p = params.palette ?? [];

  const rawRoles: PaletteRoles = {
    background: isHexColor(p[0]) ? p[0] : look.bg[0],
    backgroundAlt: isHexColor(p[1]) ? p[1] : look.bg[1],
    surface: look.surface,
    accent: isHexColor(p[2]) ? p[2] : look.accent,
    accent2: isHexColor(p[3]) ? p[3] : look.accent2,
    text: isHexColor(p[4]) ? p[4] : look.text,
    muted: isHexColor(p[5]) ? p[5] : look.muted,
  };
  const { paletteRoles } = ensurePaletteContrast(rawRoles, chosenLookId);

  const contentKind = inferContentKind(analysis);
  const avgLen = Number(
    clamp(analysis.targetSeconds / Math.max(1, analysis.shotCount), 3, 7).toFixed(1)
  );
  const hookLen = Number(clamp(Math.min(4.2, avgLen * 0.85), 2.2, 4.5).toFixed(1));

  const feel: MotionFeel =
    contentKind === 'story' || contentKind === 'education'
      ? 'editorial'
      : contentKind === 'tech' || contentKind === 'news'
        ? 'snappy'
        : 'kinetic';

  return {
    contentKind,
    artDirection:
      (params.visualStyle && params.visualStyle.trim()) ||
      `${look.name}: ${look.mood}`,
    lookId: chosenLookId,
    paletteRoles,
    typeSystem: {
      fontFamily:
        (params.fontFamily && params.fontFamily.trim()) ||
        fontForLanguageAndLook(analysis.language, look),
      headlineWeight: 800,
      bodyWeight: 500,
      headlineFloorRatio: TOKENS.floors.headline, // 0.07
      bodyFloorRatio: TOKENS.floors.body, // 0.04
      captionFloorRatio: TOKENS.floors.caption, // 0.032
      numberTreatment: analysis.hasNumbers ? 'countup-accent-stat' : 'bold-tabular',
      keywordEmphasis: 'accent-pill-or-underline',
    },
    motionLanguage: {
      feel,
      easingFamily: feel === 'snappy' ? 'easeOutQuart' : 'easeOutCubic',
      movementCadence: '1-2 focal elements enter smoothly, then hold calm for readability',
    },
    pacing: {
      hookLengthSec: hookLen,
      avgSceneLengthSec: avgLen,
      density: avgLen <= 3.8 ? 'dense' : avgLen >= 5.5 ? 'spacious' : 'balanced',
    },
    transitionVocabulary: ['crossfade', 'accent-wipe', 'slide-left', 'scale-through'],
    complexityBudget: analysis.targetSeconds >= 60 ? 'medium' : 'high',
    ...(params.skillApplied !== undefined ? { skillApplied: params.skillApplied } : {}),
    ...(params.skillConflicts && params.skillConflicts.length > 0
      ? { skillConflicts: [...params.skillConflicts] }
      : {}),
    ...(params.directionFallbackUsed ? { directionFallbackUsed: true } : {}),
  };
}

export function normalizeCreativeDirection(params: {
  raw: unknown;
  analysis: InputAnalysis;
  lookHint?: LookId;
  palette?: string[];
  fontFamily?: string;
  visualStyle?: string;
  skillApplied?: boolean;
  skillDirection?: SkillDirection | null;
  skillDirectionNotes?: string;
  skillWarnings?: string[];
}): { direction: CreativeDirection; fallbackUsed: boolean; notes: string[] } {
  const { raw, analysis } = params;
  const obj =
    raw && typeof raw === 'object' && !Array.isArray(raw)
      ? (raw as Record<string, unknown>)
      : null;

  const conflicts = detectSkillDirectionConflicts({
    skillDirection: params.skillDirection,
    skillDirectionNotes: params.skillDirectionNotes,
    skillWarnings: params.skillWarnings,
    rawDirectionObj: obj,
    analysis,
  });

  const base = buildDefaultCreativeDirection({
    analysis,
    lookHint: params.lookHint,
    palette: params.palette,
    fontFamily: params.fontFamily,
    visualStyle: params.visualStyle,
    skillApplied: params.skillApplied,
    skillConflicts: conflicts,
    directionFallbackUsed: !obj,
  });

  if (!obj) {
    return {
      direction: base,
      fallbackUsed: true,
      notes: ['CreativeDirection missing from AI plan; synthesized complete fallback direction from content & look rules.'],
    };
  }

  const notes: string[] = [];
  const rawKind =
    typeof obj.contentKind === 'string'
      ? (obj.contentKind.trim().toLowerCase() as ContentKind)
      : undefined;
  const contentKind =
    rawKind && VALID_CONTENT_KINDS.has(rawKind) ? rawKind : base.contentKind;

  const artDirection =
    typeof obj.artDirection === 'string' && obj.artDirection.trim()
      ? obj.artDirection.trim().slice(0, 180)
      : base.artDirection;

  // Palette roles
  const prObj =
    obj.paletteRoles && typeof obj.paletteRoles === 'object' && !Array.isArray(obj.paletteRoles)
      ? (obj.paletteRoles as Record<string, unknown>)
      : {};
  const candidateRoles: PaletteRoles = {
    background: isHexColor(prObj.background) ? prObj.background : base.paletteRoles.background,
    backgroundAlt: isHexColor(prObj.backgroundAlt)
      ? prObj.backgroundAlt
      : base.paletteRoles.backgroundAlt,
    surface: isHexColor(prObj.surface) ? prObj.surface : base.paletteRoles.surface,
    accent: isHexColor(prObj.accent) ? prObj.accent : base.paletteRoles.accent,
    accent2: isHexColor(prObj.accent2) ? prObj.accent2 : base.paletteRoles.accent2,
    text: isHexColor(prObj.text) ? prObj.text : base.paletteRoles.text,
    muted: isHexColor(prObj.muted) ? prObj.muted : base.paletteRoles.muted,
  };
  const { paletteRoles } = ensurePaletteContrast(candidateRoles, base.lookId);

  // Type system with safety floors
  const tsObj =
    obj.typeSystem && typeof obj.typeSystem === 'object' && !Array.isArray(obj.typeSystem)
      ? (obj.typeSystem as Record<string, unknown>)
      : {};
  const headlineFloorRatio = Math.max(
    TOKENS.floors.headline,
    typeof tsObj.headlineFloorRatio === 'number' && Number.isFinite(tsObj.headlineFloorRatio)
      ? Math.min(0.14, tsObj.headlineFloorRatio)
      : base.typeSystem.headlineFloorRatio
  );
  const bodyFloorRatio = Math.max(
    TOKENS.floors.body,
    typeof tsObj.bodyFloorRatio === 'number' && Number.isFinite(tsObj.bodyFloorRatio)
      ? Math.min(0.08, tsObj.bodyFloorRatio)
      : base.typeSystem.bodyFloorRatio
  );
  const captionFloorRatio = Math.max(
    TOKENS.floors.caption,
    typeof tsObj.captionFloorRatio === 'number' && Number.isFinite(tsObj.captionFloorRatio)
      ? Math.min(0.06, tsObj.captionFloorRatio)
      : base.typeSystem.captionFloorRatio
  );

  const typeSystem: TypeSystem = {
    fontFamily:
      typeof tsObj.fontFamily === 'string' && tsObj.fontFamily.trim()
        ? tsObj.fontFamily.trim().slice(0, 60)
        : base.typeSystem.fontFamily,
    headlineWeight:
      typeof tsObj.headlineWeight === 'number' && tsObj.headlineWeight >= 600
        ? Math.min(900, Math.round(tsObj.headlineWeight))
        : 800,
    bodyWeight:
      typeof tsObj.bodyWeight === 'number' && tsObj.bodyWeight >= 400
        ? Math.min(700, Math.round(tsObj.bodyWeight))
        : 500,
    headlineFloorRatio: Number(headlineFloorRatio.toFixed(3)),
    bodyFloorRatio: Number(bodyFloorRatio.toFixed(3)),
    captionFloorRatio: Number(captionFloorRatio.toFixed(3)),
    numberTreatment:
      typeof tsObj.numberTreatment === 'string' && tsObj.numberTreatment.trim()
        ? tsObj.numberTreatment.trim().slice(0, 80)
        : base.typeSystem.numberTreatment,
    keywordEmphasis:
      typeof tsObj.keywordEmphasis === 'string' && tsObj.keywordEmphasis.trim()
        ? tsObj.keywordEmphasis.trim().slice(0, 80)
        : base.typeSystem.keywordEmphasis,
  };

  // Motion language
  const mlObj =
    obj.motionLanguage &&
    typeof obj.motionLanguage === 'object' &&
    !Array.isArray(obj.motionLanguage)
      ? (obj.motionLanguage as Record<string, unknown>)
      : {};
  const rawFeel = typeof mlObj.feel === 'string' ? mlObj.feel.trim().toLowerCase() : '';
  const feel: MotionFeel =
    rawFeel === 'calm' || rawFeel === 'snappy' || rawFeel === 'editorial' || rawFeel === 'kinetic'
      ? rawFeel
      : base.motionLanguage.feel;
  const rawEase = typeof mlObj.easingFamily === 'string' ? mlObj.easingFamily.trim() : '';
  const easingFamily: EasingFamily =
    rawEase === 'easeOutCubic' ||
    rawEase === 'easeInOutCubic' ||
    rawEase === 'easeOutQuart' ||
    rawEase === 'spring'
      ? rawEase
      : base.motionLanguage.easingFamily;
  const motionLanguage: MotionLanguage = {
    feel,
    easingFamily,
    movementCadence:
      typeof mlObj.movementCadence === 'string' && mlObj.movementCadence.trim()
        ? mlObj.movementCadence.trim().slice(0, 140)
        : base.motionLanguage.movementCadence,
  };

  // Pacing
  const pcObj =
    obj.pacing && typeof obj.pacing === 'object' && !Array.isArray(obj.pacing)
      ? (obj.pacing as Record<string, unknown>)
      : {};
  const rawDensity = typeof pcObj.density === 'string' ? pcObj.density.trim().toLowerCase() : '';
  const pacing: PacingPlan = {
    hookLengthSec:
      typeof pcObj.hookLengthSec === 'number' && Number.isFinite(pcObj.hookLengthSec)
        ? Number(clamp(pcObj.hookLengthSec, 1.8, 6).toFixed(1))
        : base.pacing.hookLengthSec,
    avgSceneLengthSec:
      typeof pcObj.avgSceneLengthSec === 'number' && Number.isFinite(pcObj.avgSceneLengthSec)
        ? Number(clamp(pcObj.avgSceneLengthSec, 2.5, 10).toFixed(1))
        : base.pacing.avgSceneLengthSec,
    density:
      rawDensity === 'spacious' || rawDensity === 'balanced' || rawDensity === 'dense'
        ? rawDensity
        : base.pacing.density,
  };

  // Transition vocabulary (2-4 allowed types)
  const rawVocab = Array.isArray(obj.transitionVocabulary)
    ? obj.transitionVocabulary
        .map((t) => normalizeTransitionToken(t))
        .filter((t): t is string => Boolean(t))
    : [];
  const dedupedVocab = Array.from(new Set(rawVocab)).slice(0, 4);
  const transitionVocabulary =
    dedupedVocab.length >= 2 ? dedupedVocab : base.transitionVocabulary;

  const complexityBudget =
    normalizeComplexity(obj.complexityBudget) ?? base.complexityBudget;

  return {
    direction: {
      contentKind,
      artDirection,
      ...(base.lookId ? { lookId: base.lookId } : {}),
      paletteRoles,
      typeSystem,
      motionLanguage,
      pacing,
      transitionVocabulary,
      complexityBudget,
      ...(params.skillApplied !== undefined ? { skillApplied: params.skillApplied } : {}),
      ...(conflicts.length > 0 ? { skillConflicts: conflicts } : {}),
    },
    fallbackUsed: false,
    notes,
  };
}

export function computeDiversityScore(
  scenes: StoryboardSceneLike[]
): StoryboardDiversityScore {
  const n = scenes.length;
  if (n === 0) {
    return {
      score: 100,
      sceneCount: 0,
      distinctMotifs: 0,
      distinctMediums: 0,
      distinctLayouts: 0,
      maxConsecutiveRepeat: 0,
    };
  }

  const motifs = new Set(scenes.map((s) => (s.motif || '').trim().toLowerCase()).filter(Boolean));
  const mediums = new Set(
    scenes
      .map((s) => s.visualMedium || mapVisualNeedToMedium(s.visualNeed))
      .filter(Boolean)
  );
  const layouts = new Set(
    scenes.map((s) => s.composition?.layout || 'default').filter(Boolean)
  );

  let maxConsecutiveRepeat = 0;
  let motifStreak = 0;
  let layoutStreak = 0;
  let mediumStreak = 0;
  for (let i = 1; i < n; i++) {
    const prev = scenes[i - 1];
    const cur = scenes[i];
    motifStreak =
      cur.motif && prev.motif && cur.motif.toLowerCase() === prev.motif.toLowerCase()
        ? motifStreak + 1
        : 0;
    const prevLayout = prev.composition?.layout || '';
    const curLayout = cur.composition?.layout || '';
    layoutStreak = prevLayout && curLayout && prevLayout === curLayout ? layoutStreak + 1 : 0;

    const prevMed = prev.visualMedium || mapVisualNeedToMedium(prev.visualNeed);
    const curMed = cur.visualMedium || mapVisualNeedToMedium(cur.visualNeed);
    mediumStreak = prevMed && curMed && prevMed === curMed ? mediumStreak + 1 : 0;

    maxConsecutiveRepeat = Math.max(
      maxConsecutiveRepeat,
      motifStreak,
      layoutStreak,
      mediumStreak
    );
  }

  const motifRatio = motifs.size / Math.min(n, 6);
  const mediumRatio = mediums.size / Math.min(n, 5);
  const layoutRatio = layouts.size / Math.min(n, 5);
  const raw = Math.round(((motifRatio + mediumRatio + layoutRatio) / 3) * 100) - maxConsecutiveRepeat * 15;

  return {
    score: clamp(raw, 0, 100),
    sceneCount: n,
    distinctMotifs: motifs.size,
    distinctMediums: mediums.size,
    distinctLayouts: layouts.size,
    maxConsecutiveRepeat,
  };
}

function isQuoteOrStatement(scene: StoryboardSceneLike): boolean {
  const txt = `${scene.primaryText} ${scene.secondaryText} ${scene.visualConcept}`.toLowerCase();
  if (/["“”'‘’]|quote|statement|phrase|উক্তি/.test(txt)) return true;
  if (scene.visualNeed === 'text_only' && /statement|quote|phrase/.test(scene.visualNeedReason || '')) {
    return true;
  }
  return false;
}

function pickDistinctFromPool(
  pool: readonly string[],
  avoidPrev?: string,
  avoidNext?: string,
  startIdx = 0
): string {
  const prevLower = (avoidPrev || '').toLowerCase();
  const nextLower = (avoidNext || '').toLowerCase();
  for (let offset = 0; offset < pool.length; offset++) {
    const cand = pool[(startIdx + offset) % pool.length];
    const cl = cand.toLowerCase();
    if (cl !== prevLower && cl !== nextLower) return cand;
  }
  return pool[startIdx % pool.length];
}

/**
 * Validates and deterministically repairs storyboard defects locally without AI calls.
 * Flags any remaining severe issues so Best mode can run ONE targeted repair of offending scenes only.
 */
export function validateAndFixStoryboard<T extends StoryboardSceneLike>(params: {
  direction: CreativeDirection;
  scenes: T[];
  aspect: AspectRatio;
  hasUploadedImage?: boolean;
  uncoveredBeatIds?: string[];
  recurringSubjects?: string[];
  knownCustomArtIds?: string[];
}): StoryboardValidationResult<T> {
  const { aspect } = params;
  const layoutPool =
    aspect === '9:16' || aspect === '4:5' ? PORTRAIT_LAYOUTS : LANDSCAPE_LAYOUTS;
  const findings: string[] = [];
  const localFixesApplied: string[] = [];
  const seriousMap = new Map<string, string[]>();
  const addSerious = (sceneId: string, reason: string) => {
    const list = seriousMap.get(sceneId) ?? [];
    if (!list.includes(reason)) list.push(reason);
    seriousMap.set(sceneId, list);
  };

  // Clone direction + scenes safely
  const direction: CreativeDirection = {
    ...params.direction,
    paletteRoles: { ...params.direction.paletteRoles },
    typeSystem: { ...params.direction.typeSystem },
    motionLanguage: { ...params.direction.motionLanguage },
    pacing: { ...params.direction.pacing },
    transitionVocabulary: [...params.direction.transitionVocabulary],
    ...(params.direction.skillConflicts
      ? { skillConflicts: [...params.direction.skillConflicts] }
      : {}),
  };

  if (direction.transitionVocabulary.length < 2) {
    direction.transitionVocabulary = ['crossfade', 'accent-wipe', 'slide-left', 'scale-through'];
    localFixesApplied.push('Expanded transitionVocabulary to >= 2 transitions');
  }

  // 1. Palette contrast check & local repair
  const contrastRes = ensurePaletteContrast(direction.paletteRoles, direction.lookId);
  if (contrastRes.fixed) {
    findings.push('Palette contrast below 4.5:1 threshold');
    direction.paletteRoles = contrastRes.paletteRoles;
    localFixesApplied.push(...contrastRes.details);
  }

  // 2. Type-size floors check & local repair
  if (
    direction.typeSystem.headlineFloorRatio < TOKENS.floors.headline - 0.001 ||
    direction.typeSystem.bodyFloorRatio < TOKENS.floors.body - 0.001 ||
    direction.typeSystem.captionFloorRatio < TOKENS.floors.caption - 0.001
  ) {
    findings.push('Type-size floor below readability threshold');
    direction.typeSystem.headlineFloorRatio = Math.max(
      TOKENS.floors.headline,
      direction.typeSystem.headlineFloorRatio
    );
    direction.typeSystem.bodyFloorRatio = Math.max(
      TOKENS.floors.body,
      direction.typeSystem.bodyFloorRatio
    );
    direction.typeSystem.captionFloorRatio = Math.max(
      TOKENS.floors.caption,
      direction.typeSystem.captionFloorRatio
    );
    localFixesApplied.push('Clamped type-size floors to minimum readability tokens');
  }

  // Clone scenes & measure BEFORE diversity
  const working: T[] = params.scenes.map((sc) => ({
    ...sc,
    ...(sc.composition ? { composition: { ...sc.composition } } : {}),
    ...(sc.motion ? { motion: { ...sc.motion } } : {}),
    ...(sc.typography ? { typography: { ...sc.typography } } : {}),
    ...(sc.art ? { art: sc.art.map((a) => ({ ...a })) } : {}),
  }));

  const diversityBefore = computeDiversityScore(working);

  // Fill optional storyboard defaults cleanly where omitted
  for (let i = 0; i < working.length; i++) {
    const sc = working[i];
    if (!sc.visualMedium) {
      sc.visualMedium = mapVisualNeedToMedium(sc.visualNeed, params.hasUploadedImage);
    }
    if (!sc.visualNeed) {
      sc.visualNeed = mapMediumToVisualNeed(sc.visualMedium);
    }
    if (!sc.composition) {
      sc.composition = {
        focalPoint: sc.mainSubject || sc.label || 'Primary subject',
        layout: layoutPool[i % layoutPool.length],
        safeZones: `safe>=8% (${aspect})`,
      };
    } else {
      sc.composition.layout = canonicalizeLayoutName(sc.composition.layout, aspect, i);
    }
    if (!sc.camera) {
      const defaultCameras: CameraMove[] = ['push-in', 'pan', 'parallax', 'push-in'];
      sc.camera = defaultCameras[i % defaultCameras.length];
    }
    if (!sc.motion) {
      const idlePresets = ['float', 'pulse', 'sway', 'orbit'] as const;
      const entrancePresets = ['fade-rise', 'pop', 'slide-left', 'slide-right'] as const;
      sc.motion = {
        entrance: entrancePresets[i % entrancePresets.length],
        idle: idlePresets[i % idlePresets.length],
        emphasis: 'pulse',
      };
    } else if (!sc.motion.idle) {
      const idlePresets = ['float', 'pulse', 'sway', 'orbit'] as const;
      sc.motion.idle = idlePresets[i % idlePresets.length];
    }
    const normIn = normalizeTransitionToken(sc.transitionIn || sc.transition);
    sc.transitionIn =
      normIn && (ALLOWED_TRANSITIONS as readonly string[]).includes(normIn)
        ? normIn
        : direction.transitionVocabulary[i % direction.transitionVocabulary.length];
    const normOut = normalizeTransitionToken(sc.transitionOut);
    sc.transitionOut =
      normOut && (ALLOWED_TRANSITIONS as readonly string[]).includes(normOut)
        ? normOut
        : direction.transitionVocabulary[(i + 1) % direction.transitionVocabulary.length];
    sc.transition = sc.transitionIn;
    if (!sc.complexity) {
      sc.complexity =
        i === 0 || i === working.length - 1
          ? 'high'
          : i % 2 === 1
            ? 'medium'
            : 'low';
    }
  }

  // 3. Detect & fix consecutive duplicate motifs
  for (let i = 1; i < working.length; i++) {
    if (
      working[i].motif &&
      working[i - 1].motif &&
      working[i].motif.toLowerCase() === working[i - 1].motif.toLowerCase()
    ) {
      findings.push(`Consecutive motif repeat "${working[i].motif}" at ${working[i].id}`);
      const nextMotif = pickDistinctFromPool(
        DIVERSE_MOTIFS,
        working[i - 1].motif,
        working[i + 1]?.motif,
        i
      );
      working[i].motif = nextMotif;
      localFixesApplied.push(`Reassigned ${working[i].id} motif to "${nextMotif}"`);
    }
  }

  // 4. Detect & fix consecutive duplicate composition.layout
  for (let i = 1; i < working.length; i++) {
    const prevL = working[i - 1].composition?.layout || '';
    const curL = working[i].composition?.layout || '';
    if (prevL && curL && prevL.toLowerCase() === curL.toLowerCase()) {
      findings.push(`Consecutive layout repeat "${curL}" at ${working[i].id}`);
      const nextL = pickDistinctFromPool(
        layoutPool,
        prevL,
        working[i + 1]?.composition?.layout,
        i
      );
      working[i].composition = {
        ...(working[i].composition ?? { focalPoint: working[i].label }),
        layout: nextL,
      };
      localFixesApplied.push(`Reassigned ${working[i].id} layout to "${nextL}"`);
    }
  }

  // 5. Detect & fix consecutive duplicate transitions
  for (let i = 1; i < working.length; i++) {
    const prevT = working[i - 1].transitionIn || working[i - 1].transition || '';
    const curT = working[i].transitionIn || working[i].transition || '';
    if (
      prevT &&
      curT &&
      prevT.toLowerCase() === curT.toLowerCase() &&
      direction.transitionVocabulary.length >= 2
    ) {
      findings.push(`Consecutive transition repeat "${curT}" at ${working[i].id}`);
      const nextT = pickDistinctFromPool(
        direction.transitionVocabulary,
        prevT,
        working[i + 1]?.transitionIn,
        i
      );
      working[i].transitionIn = nextT;
      working[i].transition = nextT;
      localFixesApplied.push(`Reassigned ${working[i].id} transitionIn to "${nextT}"`);
    }
  }

  // 6. Check complexity flatness (for >= 3 scenes)
  if (working.length >= 3) {
    const levels = new Set(working.map((s) => s.complexity));
    if (levels.size === 1) {
      findings.push(`Flat complexity budget (all scenes "${working[0].complexity}")`);
      working[0].complexity = 'high';
      working[working.length - 1].complexity = 'high';
      for (let i = 1; i < working.length - 1; i++) {
        working[i].complexity = i % 2 === 1 ? 'medium' : 'low';
      }
      localFixesApplied.push('Scaled scene complexity across hook, middle beats, and ending');
    }
  }

  // 7. Too many text_only / kinetic_type scenes
  const countTextOnly = () =>
    working.filter(
      (s) => s.visualMedium === 'kinetic_type' || s.visualNeed === 'text_only'
    ).length;
  const maxTextOnly = working.length <= 2 ? 1 : Math.max(1, Math.floor(working.length * 0.3));
  let textOnlyCount = countTextOnly();
  if (working.length >= 3 && textOnlyCount > maxTextOnly) {
    findings.push(`Too many text_only scenes (${textOnlyCount}/${working.length})`);
    for (let i = 0; i < working.length && countTextOnly() > maxTextOnly; i++) {
      const sc = working[i];
      if (sc.visualMedium !== 'kinetic_type' && sc.visualNeed !== 'text_only') continue;
      if (isQuoteOrStatement(sc)) continue;

      const body = `${sc.primaryText} ${sc.secondaryText} ${sc.visualConcept}`;
      if (/\d|%|\$|৳|₹/.test(body)) {
        sc.visualMedium = 'chart';
        sc.visualNeed = 'chart';
      } else if (/\b(vs|versus|compare|before|after|difference)\b/i.test(body)) {
        sc.visualMedium = 'diagram';
        sc.visualNeed = 'comparison';
      } else {
        sc.visualMedium = i % 2 === 0 ? 'geometric_motion' : 'metaphor';
        sc.visualNeed = 'metaphor';
      }
      localFixesApplied.push(
        `Upgraded non-quote text_only ${sc.id} to visualMedium="${sc.visualMedium}"`
      );
    }
    textOnlyCount = countTextOnly();
    if (working.length >= 4 && textOnlyCount / working.length > 0.45) {
      for (const sc of working) {
        if (sc.visualMedium === 'kinetic_type' || sc.visualNeed === 'text_only') {
          addSerious(sc.id, 'Too many text_only scenes without quote justification');
        }
      }
    }
  }

  // 8. Consecutive identical visualMedium (for >= 3 scenes)
  if (working.length >= 3) {
    for (let i = 1; i < working.length; i++) {
      const prevM = working[i - 1].visualMedium;
      const curM = working[i].visualMedium;
      if (prevM && curM && prevM === curM) {
        findings.push(`Consecutive visualMedium repeat "${curM}" at ${working[i].id}`);
        if (curM === 'metaphor') {
          working[i].visualMedium = 'geometric_motion';
          localFixesApplied.push(`Varied ${working[i].id} visualMedium from metaphor to geometric_motion`);
        } else if (curM === 'geometric_motion') {
          working[i].visualMedium = 'diagram';
          localFixesApplied.push(`Varied ${working[i].id} visualMedium from geometric_motion to diagram`);
        } else if (curM === 'literal_illustration') {
          working[i].visualMedium = 'mixed';
          localFixesApplied.push(`Varied ${working[i].id} visualMedium to mixed`);
        } else if (curM === 'kinetic_type' && !isQuoteOrStatement(working[i])) {
          working[i].visualMedium = 'geometric_motion';
          working[i].visualNeed = 'metaphor';
          localFixesApplied.push(`Varied ${working[i].id} repeated kinetic_type to geometric_motion`);
        } else {
          addSerious(working[i].id, `Repeated visualMedium "${curM}" back-to-back`);
        }
      }
    }
  }

  // 9. Hook & Ending checks
  if (working.length >= 3) {
    const first = working[0];
    const last = working[working.length - 1];
    const firstDur = first.end - first.start;
    const lastDur = last.end - last.start;

    if (
      first.complexity === 'low' ||
      firstDur > Math.max(6.5, direction.pacing.hookLengthSec * 2.1)
    ) {
      findings.push(`Weak or overlong opening hook (${first.id}, ${firstDur.toFixed(1)}s)`);
      first.complexity = 'high';
      if (first.camera === 'none') first.camera = 'push-in';
      localFixesApplied.push(`Strengthened hook scene ${first.id} complexity & push-in focus`);
    }

    if (
      !first.primaryText.trim() ||
      /^(?:intro|introduction|scene 1|untitled)$/i.test(first.primaryText.trim())
    ) {
      findings.push(`Missing strong hook headline in ${first.id}`);
      addSerious(first.id, 'Missing punchy hook headline/visual concept');
    }

    if (last.complexity === 'low' || lastDur < 1.8) {
      findings.push(`Weak or abrupt ending scene (${last.id}, ${lastDur.toFixed(1)}s)`);
      last.complexity = 'high';
      localFixesApplied.push(`Elevated closing scene ${last.id} complexity for clear ending`);
    }

    if (
      !last.primaryText.trim() ||
      /^(?:end|ending|outro|conclusion|scene \d+)$/i.test(last.primaryText.trim())
    ) {
      findings.push(`Generic or missing ending payoff in ${last.id}`);
      addSerious(last.id, 'Missing meaningful ending/payoff');
    }
  } else if (working.length >= 1) {
    // Even in 1-2 scene videos, check explicit missing hook/ending phrasing if empty
    const first = working[0];
    const last = working[working.length - 1];
    if (!first.primaryText.trim()) {
      findings.push(`Missing hook headline in ${first.id}`);
    }
    if (!last.primaryText.trim()) {
      findings.push(`Missing ending headline in ${last.id}`);
    }
  }

  // 10. Scene durations vs pacing target
  const maxAllowedDur = Math.max(9.5, direction.pacing.avgSceneLengthSec * 2.1);
  let hasPacingOutlier = false;
  for (const sc of working) {
    const dur = sc.end - sc.start;
    if (dur < 1.5 || (working.length >= 3 && dur > maxAllowedDur)) {
      findings.push(
        `Scene ${sc.id} duration (${dur.toFixed(1)}s) outside pacing target [1.5s..${maxAllowedDur.toFixed(1)}s]`
      );
      hasPacingOutlier = true;
    }
  }
  if (hasPacingOutlier && working.length >= 3) {
    const totalDur = working[working.length - 1].end;
    const clampedDurs = working.map((sc) =>
      clamp(sc.end - sc.start, 1.8, maxAllowedDur)
    );
    const sumClamped = clampedDurs.reduce((a, b) => a + b, 0) || totalDur;
    const scale = totalDur / sumClamped;
    let cur = 0;
    for (let i = 0; i < working.length; i++) {
      const isLast = i === working.length - 1;
      const d = isLast
        ? Math.max(1.5, Number((totalDur - cur).toFixed(2)))
        : Math.max(1.5, Number((clampedDurs[i] * scale).toFixed(2)));
      working[i].start = Number(cur.toFixed(2));
      working[i].end = isLast ? Number(totalDur.toFixed(2)) : Number((cur + d).toFixed(2));
      cur = working[i].end;
    }
    localFixesApplied.push('Rebalanced outlier scene durations within pacing bounds');
  }

  // 11. Beat coverage gap finding
  if (params.uncoveredBeatIds && params.uncoveredBeatIds.length > 0) {
    findings.push(`Beat coverage gap: ${params.uncoveredBeatIds.join(', ')}`);
  }

  // 12. Vector illustration (`api.art`) validation & deterministic repairs
  const knownCustomSet = new Set(
    (params.knownCustomArtIds ?? []).map((id) => String(id || '').trim().toLowerCase()).filter(Boolean)
  );
  const recurringHints = (params.recurringSubjects ?? [])
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);

  for (const sc of working) {
    if (!Array.isArray(sc.art)) continue;
    for (const entry of sc.art) {
      if (entry.artId === null) continue;
      const raw = String(entry.artId || '').trim();
      const canonical = resolveCatalogArtId(raw);
      if (canonical) {
        entry.artId = canonical;
      } else if (knownCustomSet.has(raw.toLowerCase())) {
        entry.artId = raw.toLowerCase();
      } else {
        findings.push(`Invalid artId "${raw}" in ${sc.id} ("${entry.subject}")`);
        const replacement = findBestCatalogMatchForSubject(entry.subject || sc.visualConcept);
        entry.artId = replacement.id;
        localFixesApplied.push(
          `Replaced unknown artId "${raw}" in ${sc.id} with "${replacement.id}"`
        );
      }
    }
  }

  // Literal subject scenes must have hero art (unless uploaded_image or explicit visualNeedReason)
  for (const sc of working) {
    const isLiteralScene =
      sc.visualMedium !== 'uploaded_image' &&
      (sc.visualNeed === 'literal_subject' || sc.visualMedium === 'literal_illustration');
    if (!isLiteralScene) continue;
    const hasHeroArt = Array.isArray(sc.art) && sc.art.some((a) => a.role === 'hero');
    const hasReason =
      Boolean(sc.visualNeedReason?.trim()) ||
      Boolean(sc.art?.some((a) => Boolean(a.why?.trim())));
    if (!hasHeroArt && !hasReason) {
      findings.push(`Literal-subject scene ${sc.id} missing hero art entry`);
      const inferred = findBestCatalogMatchForSubject(
        `${sc.mainSubject || ''} ${sc.visualConcept || ''} ${sc.label || ''}`
      );
      const nextEntry: SceneArtEntry = {
        subject: sc.mainSubject || sc.label || inferred.id,
        artId: inferred.id,
        role: 'hero',
        why: 'Inferred catalog hero for literal-subject scene',
      };
      sc.art = Array.isArray(sc.art) ? [nextEntry, ...sc.art] : [nextEntry];
      localFixesApplied.push(`Assigned hero art "${inferred.id}" to literal scene ${sc.id}`);
    }
  }

  // Enforce consistent artId for recurring subjects across scenes
  const seenSubjectArt = new Map<string, string>();
  for (const sc of working) {
    if (!Array.isArray(sc.art)) continue;
    for (const entry of sc.art) {
      const subjKey = entry.subject.trim().toLowerCase();
      if (!subjKey) continue;
      if (entry.artId && !seenSubjectArt.has(subjKey)) {
        seenSubjectArt.set(subjKey, entry.artId);
      } else if (entry.artId && seenSubjectArt.has(subjKey)) {
        const expected = seenSubjectArt.get(subjKey)!;
        if (entry.artId !== expected) {
          findings.push(
            `Inconsistent artId "${entry.artId}" for recurring subject "${entry.subject}" in ${sc.id}`
          );
          entry.artId = expected;
          localFixesApplied.push(
            `Aligned recurring subject "${entry.subject}" in ${sc.id} to "${expected}"`
          );
        }
      }
    }
  }

  // Prevent consecutive identical hero artIds unless marked as recurring
  for (let i = 1; i < working.length; i++) {
    const prevHero = working[i - 1].art?.find((a) => a.role === 'hero' && a.artId);
    const curHero = working[i].art?.find((a) => a.role === 'hero' && a.artId);
    if (prevHero && curHero && prevHero.artId && prevHero.artId === curHero.artId) {
      const curSubjLower = curHero.subject.trim().toLowerCase();
      const isMarkedRecurring =
        Boolean(working[i].continuityNote?.trim()) ||
        recurringHints.some(
          (hint) =>
            curSubjLower.includes(hint) ||
            hint.includes(curSubjLower) ||
            hint.includes(curHero.artId!.toLowerCase())
        );
      if (!isMarkedRecurring) {
        findings.push(
          `Consecutive hero artId repeat "${curHero.artId}" at ${working[i].id}`
        );
        const altCandidate = findBestCatalogMatchForSubject(
          `${working[i].visualConcept || ''} ${working[i].label || ''} ${working[i].motif || ''}`
        );
        const fallbackAlt =
          altCandidate.id !== prevHero.artId
            ? altCandidate.id
            : ART_CATALOG_IDS.find((id) => id !== prevHero.artId) || prevHero.artId;
        if (fallbackAlt !== prevHero.artId) {
          curHero.artId = fallbackAlt;
          localFixesApplied.push(
            `Swapped repeated hero artId at ${working[i].id} to "${fallbackAlt}"`
          );
        }
      }
    }
  }

  const palette = [
    direction.paletteRoles.background,
    direction.paletteRoles.backgroundAlt,
    direction.paletteRoles.accent,
    direction.paletteRoles.accent2,
    direction.paletteRoles.text,
    direction.paletteRoles.muted,
  ];

  const diversityAfter = computeDiversityScore(working);
  const seriousRemainingIssues = Array.from(seriousMap.entries()).map(
    ([sceneId, reasons]) => ({
      sceneIds: [sceneId],
      reason: reasons.join('; '),
    })
  );

  return {
    direction,
    scenes: working,
    palette,
    findings,
    localFixesApplied,
    seriousRemainingIssues,
    diversityBefore,
    diversityAfter,
  };
}
