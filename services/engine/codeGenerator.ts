import { analyzeEngineInput, DetectedLanguage, InputAnalysis } from '@/lib/engine/analysis';
import {
  formatDirectionNotesForBlueprint,
  validateLookHint,
} from '@/lib/engine/skillDirectorGuards';
import { LookId, pickNonRepeatingLook, rememberLookUsed, resolveLook } from '@/lib/engine/looks';
import { getDimensionsForAspect } from '@/lib/sceneSchema';
import { LlmBadResponseError, LlmProvider } from '@/lib/llm/provider';
import {
  AspectRatio,
  GeminiModel,
  ProjectMode,
  ProjectSkillBriefSummary,
  QualityMode,
  VideoFps,
  VideoResolution,
} from '@/lib/types';
import {
  GeneratedVideoCode,
  GeneratedVideoCodeSceneSummary,
  GeneratedVideoCodeSchema,
} from '@/lib/codeVideo/types';
import {
  stripCodeMarkdownFences,
  validateGeneratedVideoCode,
} from '@/lib/codeVideo/codeValidator';
import { runHeadlessCodeSmokeTest } from '@/lib/codeVideo/headlessEvaluator';
import {
  filterModelsByKeyType,
  normalizeModelId,
  selectHealthyModelQueue,
} from '@/services/gemini';
import {
  DeadlineExceededError,
  executeStreamTextCall,
  extractJsonObjectText,
  GeminiStreamTransport,
  GlobalDeadline,
  ReportAccumulator,
  resolveProvider,
} from './reliableGemini';
import { runSkillDirector } from './skillDirector';
import {
  type GenerateVideoInput,
  normalizeAndIsolateVideoInput,
  type SkillPolishMeta,
  type VideoPlan,
} from './index';

function detectTruncatedCodeOutput(
  rawText: string,
  finishReason?: string
): { truncated: boolean; reason?: string } {
  if (finishReason === 'MAX_TOKENS') {
    return { truncated: true, reason: 'finishReason=MAX_TOKENS' };
  }
  const code = stripCodeMarkdownFences(rawText).trim();
  if (!code) {
    return { truncated: false };
  }
  let braceDepth = 0;
  let parenDepth = 0;
  let inSingle = false;
  let inDouble = false;
  let inTemplate = false;
  let inLineComment = false;
  let inBlockComment = false;
  let escaped = false;

  for (let i = 0; i < code.length; i++) {
    const ch = code[i];
    const next = code[i + 1];

    if (inLineComment) {
      if (ch === '\n' || ch === '\r') inLineComment = false;
      continue;
    }
    if (inBlockComment) {
      if (ch === '*' && next === '/') {
        inBlockComment = false;
        i += 1;
      }
      continue;
    }
    if (inSingle || inDouble || inTemplate) {
      if (escaped) {
        escaped = false;
        continue;
      }
      if (ch === '\\') {
        escaped = true;
        continue;
      }
      if (inSingle && ch === "'") inSingle = false;
      else if (inDouble && ch === '"') inDouble = false;
      else if (inTemplate && ch === '`') inTemplate = false;
      continue;
    }

    if (ch === '/' && next === '/') {
      inLineComment = true;
      i += 1;
      continue;
    }
    if (ch === '/' && next === '*') {
      inBlockComment = true;
      i += 1;
      continue;
    }
    if (ch === "'") {
      inSingle = true;
      continue;
    }
    if (ch === '"') {
      inDouble = true;
      continue;
    }
    if (ch === '`') {
      inTemplate = true;
      continue;
    }
    if (ch === '{') braceDepth += 1;
    else if (ch === '}') braceDepth -= 1;
    else if (ch === '(') parenDepth += 1;
    else if (ch === ')') parenDepth -= 1;
  }

  if (inSingle || inDouble || inTemplate || braceDepth > 0 || parenDepth > 0) {
    return {
      truncated: true,
      reason: 'unbalanced brackets or unclosed string (mid-statement truncation)',
    };
  }
  return { truncated: false };
}

async function pickAlternateHealthyModel(params: {
  currentModel: string;
  excludeModels?: string[];
  availableModels?: GeminiModel[];
  backupEnabled?: boolean;
  fallbackOrder?: string[];
  preferLargerOutputThanModel?: string;
}): Promise<string | undefined> {
  let storeBackupEnabled: boolean | undefined;
  let storeFallbackOrder: string[] | undefined;
  let storeModels: GeminiModel[] = [];
  let storeKeyType: 'free' | 'paid' = 'free';

  try {
    const { useAppStore } = await import('@/store/useAppStore');
    const st = useAppStore.getState();
    storeBackupEnabled = st.settings.backupEnabled;
    storeFallbackOrder = st.settings.fallbackOrder;
    storeModels = st.models;
    storeKeyType = st.settings.keyType;
  } catch {
    // Store optional in isolated Node tests
  }

  const backupEnabled = params.backupEnabled ?? storeBackupEnabled ?? true;
  if (!backupEnabled) return undefined;

  const allModels =
    params.availableModels && params.availableModels.length > 0
      ? params.availableModels
      : storeModels;
  const fallbackOrder = params.fallbackOrder ?? storeFallbackOrder ?? [];
  if (fallbackOrder.length === 0) return undefined;

  const pool =
    storeModels.length > 0
      ? filterModelsByKeyType(allModels, storeKeyType)
      : allModels;

  const { queue } = selectHealthyModelQueue({
    primaryModel: normalizeModelId(params.currentModel),
    eligibleModels: pool,
    fallbackOrder,
    backupEnabled: true,
  });

  const excluded = new Set(
    [params.currentModel, ...(params.excludeModels ?? [])].map((id) => normalizeModelId(id))
  );
  const candidates = queue
    .map((id) => normalizeModelId(id))
    .filter((id) => id && !excluded.has(id));

  if (candidates.length === 0) return undefined;

  if (params.preferLargerOutputThanModel) {
    const currentNorm = normalizeModelId(params.preferLargerOutputThanModel);
    const currentLimit =
      allModels.find((m) => normalizeModelId(m.id) === currentNorm)?.outputTokenLimit ?? 8192;
    const larger = candidates.find((id) => {
      const lim = allModels.find((m) => normalizeModelId(m.id) === id)?.outputTokenLimit ?? 0;
      return lim > currentLimit;
    });
    if (larger) return larger;
  }

  return candidates[0];
}

interface PlannedCodeScene {
  id: string;
  label: string;
  start: number;
  end: number;
  visualConcept: string;
  primaryText: string;
  secondaryText: string;
  motif: string;
  transition: string;
}

interface CreativeCodePlan {
  title: string;
  language: DetectedLanguage;
  totalDuration: number;
  palette: string[];
  fontFamily: string;
  visualStyle: string;
  scenes: PlannedCodeScene[];
}

const BANNED_NON_EN_BOILERPLATE = /\b(?:Key Point|Main Point|Step 1|Example Text|Untitled Video|Sample Text)\b/i;

function defaultFontForLang(lang: DetectedLanguage): string {
  switch (lang) {
    case 'bn':
      return 'Noto Sans Bengali';
    case 'hi':
      return 'Noto Sans Devanagari';
    case 'ar':
      return 'Noto Naskh Arabic';
    default:
      return 'Inter';
  }
}

function defaultUntitledForLang(lang: DetectedLanguage): string {
  switch (lang) {
    case 'bn':
      return 'নতুন ভিডিও';
    case 'hi':
      return 'नया वीडियो';
    case 'ar':
      return 'فيديو جديد';
    default:
      return 'Motion Video';
  }
}

function normalizePlannedScenes(
  rawScenes: unknown[],
  targetDuration: number,
  lang: DetectedLanguage
): PlannedCodeScene[] {
  const safeTarget = Math.max(4, Math.min(240, targetDuration));
  const items = rawScenes
    .filter((s): s is Record<string, unknown> => Boolean(s && typeof s === 'object'))
    .slice(0, 32);

  if (items.length === 0) {
    throw new LlmBadResponseError('AI video plan did not include any scenes.');
  }

  const normalized: PlannedCodeScene[] = [];
  const rawDurations = items.map((item) => {
    const start = typeof item.start === 'number' && Number.isFinite(item.start) ? item.start : 0;
    const end = typeof item.end === 'number' && Number.isFinite(item.end) ? item.end : start + 4;
    const dur =
      typeof item.duration === 'number' && Number.isFinite(item.duration)
        ? item.duration
        : end - start;
    return Math.max(1.5, dur || 4);
  });

  const sumDur = rawDurations.reduce((a, b) => a + b, 0) || items.length * 4;
  const scale = safeTarget / sumDur;

  let cursor = 0;
  for (let i = 0; i < items.length; i++) {
    const raw = items[i];
    const isLast = i === items.length - 1;
    const segDur = isLast
      ? Math.max(1.2, Number((safeTarget - cursor).toFixed(2)))
      : Math.max(1.5, Number((rawDurations[i] * scale).toFixed(2)));
    const start = Number(cursor.toFixed(2));
    const end = isLast ? Number(safeTarget.toFixed(2)) : Number((cursor + segDur).toFixed(2));
    cursor = end;

    const primaryText =
      typeof raw.primaryText === 'string' && raw.primaryText.trim()
        ? raw.primaryText.trim()
        : typeof raw.label === 'string' && raw.label.trim()
          ? raw.label.trim()
          : lang === 'bn'
            ? 'মূল বার্তা'
            : 'Key Message';

    normalized.push({
      id: typeof raw.id === 'string' && raw.id.trim() ? raw.id.trim() : `scene_${i + 1}`,
      label:
        typeof raw.label === 'string' && raw.label.trim()
          ? raw.label.trim().slice(0, 80)
          : primaryText.slice(0, 60),
      start,
      end,
      visualConcept:
        typeof raw.visualConcept === 'string' && raw.visualConcept.trim()
          ? raw.visualConcept.trim()
          : 'Dynamic geometric motion graphics with smooth reveal',
      primaryText,
      secondaryText:
        typeof raw.secondaryText === 'string' ? raw.secondaryText.trim() : '',
      motif:
        typeof raw.motif === 'string' && raw.motif.trim()
          ? raw.motif.trim()
          : 'kinetic-geometry',
      transition:
        typeof raw.transition === 'string' && raw.transition.trim()
          ? raw.transition.trim()
          : 'smooth-wipe',
    });
  }

  return normalized;
}

function parseCreativeCodePlan(
  rawText: string,
  analysis: InputAnalysis,
  fallbackTitle: string,
  lookHint?: LookId
): CreativeCodePlan {
  const jsonText = extractJsonObjectText(rawText);
  let parsed: Record<string, unknown>;
  try {
    parsed = JSON.parse(jsonText) as Record<string, unknown>;
  } catch (err) {
    throw new LlmBadResponseError(
      `AI director returned invalid JSON plan: ${err instanceof Error ? err.message : String(err)}`
    );
  }

  const look = lookHint ? resolveLook(lookHint) : resolveLook(pickNonRepeatingLook(undefined, analysis.sourceText));
  const rawScenes = Array.isArray(parsed.scenes) ? parsed.scenes : [];
  const totalDuration =
    typeof parsed.totalDuration === 'number' &&
    Number.isFinite(parsed.totalDuration) &&
    parsed.totalDuration >= 4
      ? Math.min(240, Math.max(4, Number(parsed.totalDuration.toFixed(1))))
      : analysis.targetSeconds;

  const targetDur = analysis.inputMode === 'script'
    ? Math.max(4, analysis.targetSeconds)
    : analysis.targetSeconds;

  const finalDuration =
    analysis.inputMode === 'describe' &&
    Math.abs(totalDuration - targetDur) <= Math.max(4, targetDur * 0.15)
      ? totalDuration
      : targetDur;

  const scenes = normalizePlannedScenes(rawScenes, finalDuration, analysis.language);

  const paletteRaw = Array.isArray(parsed.palette)
    ? parsed.palette.filter((c): c is string => typeof c === 'string' && /^#[0-9a-fA-F]{3,8}$/.test(c.trim()))
    : [];
  const palette =
    paletteRaw.length >= 3
      ? paletteRaw.slice(0, 6)
      : [look.bg[0], look.bg[1] || '#171a26', look.accent, look.accent2, look.text, look.muted];

  const title =
    typeof parsed.title === 'string' && parsed.title.trim()
      ? parsed.title.trim().slice(0, 120)
      : fallbackTitle.trim() || defaultUntitledForLang(analysis.language);

  const fontFamily =
    typeof parsed.fontFamily === 'string' && parsed.fontFamily.trim()
      ? parsed.fontFamily.trim()
      : defaultFontForLang(analysis.language);

  return {
    title,
    language: analysis.language,
    totalDuration: finalDuration,
    palette,
    fontFamily,
    visualStyle:
      typeof parsed.visualStyle === 'string' && parsed.visualStyle.trim()
        ? parsed.visualStyle.trim()
        : 'Bespoke kinetic typography and layered Canvas 2D motion graphics',
    scenes,
  };
}

function buildDirectorPlanPrompts(params: {
  title: string;
  analysis: InputAnalysis;
  aspect: AspectRatio;
  width: number;
  height: number;
  hasUploadedImage: boolean;
  skillDirectionNotes?: string;
  skillLookHint?: LookId;
}): { systemInstruction: string; prompt: string } {
  const { analysis, aspect, width, height } = params;
  const langName =
    analysis.language === 'bn'
      ? 'Bengali (বাংলা)'
      : analysis.language === 'hi'
        ? 'Hindi (हिन्दी)'
        : analysis.language === 'ar'
          ? 'Arabic (العربية)'
          : 'English';
  const isPortrait = aspect === '9:16' || aspect === '4:5';

  const systemInstruction = `You are a Senior Motion Graphics Creative Director planning a bespoke HTML5 Canvas 2D animation program.
Return ONLY valid JSON matching the requested schema. No markdown fences or extra commentary.

Critical Rules:
1. Target language is ${langName} (code "${analysis.language}"). ALL text (title, labels, primaryText, secondaryText) MUST be in ${langName}. Never leave English placeholders like "Key Point" or "Step 1" inside non-English videos.
2. Mode: ${analysis.inputMode === 'script' ? 'SCRIPT MODE — cover every beat/fact of the user script faithfully in exact chronological order without omitting or rewriting meaning.' : 'DESCRIBE MODE — turn the user idea into a compelling, rhythmic visual story with clear hook, body beats, and strong ending.'}
3. Canvas format: ${aspect} (${width}x${height} px), totalDuration = ${analysis.targetSeconds}s across ${analysis.shotCount} continuous scenes with zero gaps.
4. Composition & Hierarchy: Give each scene 1 clear primary focal headline/datum and concise supporting copy (never cram overcrowded paragraphs). ${isPortrait ? 'Because this is a vertical frame, compose upper, middle, and lower visual zones intentionally (eyebrow/title, focal graphic or metric, supporting card/caption) so scenes feel balanced without leaving massive dead empty space.' : 'Balance headline, visual graphic, and supporting copy cleanly across the frame.'}
5. Anti-Repetition & Cohesion: Keep palette and typography cohesive across the video, while varying layout and Canvas 2D motifs across consecutive scenes (e.g. animated chart bars, radial progress gauge, kinetic split panel, glowing pathway diagram, concentric pulse radar, timeline nodes, rising particle ribbons, quote monolith, comparison cards, spotlight mask). Never repeat the exact same card/layout arrangement back-to-back.`;

  const prompt = [
    params.title ? `Project Title Hint: ${params.title}` : '',
    `Canvas: ${aspect} (${width}x${height}), Target Duration: ${analysis.targetSeconds}s, Suggested Scenes: ${analysis.shotCount}`,
    params.hasUploadedImage
      ? 'User uploaded an image asset (accessible in runtime as state.images.uploaded) — feature it tastefully in 1-2 key scenes.'
      : '',
    params.skillDirectionNotes
      ? `Creative Skill Direction Notes:\n${params.skillDirectionNotes}`
      : '',
    params.skillLookHint ? `Preferred visual mood hint: ${params.skillLookHint}` : '',
    `User ${analysis.inputMode === 'script' ? 'Script' : 'Brief'}:\n"""\n${analysis.sourceText}\n"""`,
    `Return JSON with keys: { "title": string, "language": "${analysis.language}", "totalDuration": ${analysis.targetSeconds}, "palette": [bg1, bg2, accent1, accent2, textColor, mutedTextColor], "fontFamily": "${defaultFontForLang(analysis.language)}", "visualStyle": string, "scenes": [{ "id": string, "label": string, "start": number, "end": number, "visualConcept": string, "primaryText": string, "secondaryText": string, "motif": string, "transition": string }] }.`,
  ]
    .filter(Boolean)
    .join('\n\n');

  return { systemInstruction, prompt };
}

function buildCodeWriterPrompts(params: {
  plan: CreativeCodePlan;
  analysis: InputAnalysis;
  aspect: AspectRatio;
  width: number;
  height: number;
  fps: VideoFps;
  hasUploadedImage: boolean;
  skillDirectionNotes?: string;
}): { systemInstruction: string; prompt: string } {
  const { plan, aspect, width, height, fps, analysis } = params;
  const isPortrait = aspect === '9:16' || aspect === '4:5';
  const isComplexIndicOrArabic =
    plan.language === 'bn' || plan.language === 'hi' || plan.language === 'ar';

  const systemInstruction = `You are a Principal Motion Graphics & Canvas 2D Graphics Engineer.
Your job is to write COMPLETE, EXECUTABLE, DETERMINISTIC JavaScript Canvas 2D rendering code for a motion graphics video.
Output ONLY pure JavaScript code (no markdown fences, no commentary outside JS comments).

REQUIRED ENTRY POINT:
You MUST define a top-level function:
  function renderFrame(ctx, state, api) { ... }

RUNTIME ARGUMENTS AVAILABLE:
1) ctx: CanvasRenderingContext2D sized to state.width x state.height.
2) state: {
   t: number (seconds, 0 .. duration),
   duration: number (${plan.totalDuration}),
   progress: number (0 .. 1),
   width: number (${width}),
   height: number (${height}),
   fps: number (${fps}),
   frame: number,
   aspect: "${aspect}",
   language: "${plan.language}",
   title: string,
   images: { uploaded?: ImageBitmap }
}
3) api: Deterministic motion graphics toolkit:
   - Math & Easing: clamp(v, min, max), lerp(a, b, t), invLerp(a, b, v), remap(v, in0, in1, out0, out1), smoothstep(e0, e1, x), easeIn(t), easeOut(t), easeInOut(t), easeOutCubic(t), easeInOutCubic(t), easeOutQuart(t), easeOutExpo(t), easeOutBack(t), easeOutElastic(t), spring(t, damping, stiffness)
   - Deterministic Random/Noise: rand(seed), createRng(seed), noise1D(x), noise2D(x, y)
   - Color: rgba(hex, alpha), mixColor(colorA, colorB, t)
   - Layout & Containers (PREFERRED for clean margins & card padding):
     * getSafeRect(state, opts?) -> { x, y, w, h, right, bottom, cx, cy, width, height, S, pad } (responsive safe bounds inset >= 7.5% on sides and >= 8% top/bottom)
     * drawCard(ctx, { x, y, w, h }, { radius, fill, stroke, lineWidth, alpha, accentColor, accentSide, accentWidth, shadowColor, shadowBlur, padX, padY }) -> innerRect { x, y, w, h, right, bottom, cx, cy, padX, padY } (ALWAYS use the returned innerRect for text inside cards!)
     * drawTextInRect(ctx, text, rect, opts?) -> { fontSize, lines, totalHeight, overflowed } (treats rect.{x, y, w, h} unambiguously as the container box; aligns text inside rect without crossing edges)
     * measureTextBox(ctx, text, opts?) -> { fontSize, lines, totalHeight, maxLineWidth, overflowed }
   - Geometry & Drawing:
     * roundRect(ctx, x, y, w, h, r)
     * drawPolygon(ctx, cx, cy, radius, sides, rotationRad)
     * drawArrow(ctx, x1, y1, x2, y2, headSize)
     * drawProgressRing(ctx, cx, cy, radius, thickness, progress, trackColor, fillColor)
     * drawGridBackground(ctx, w, h, step, color, offsetX, offsetY)
     * drawGlowOrb(ctx, cx, cy, radius, color, alpha)
     * drawCoverImage(ctx, img, x, y, w, h, radius)
   - Typography (auto grapheme/word-wraps & scales to fit box cleanly for Bengali/Hindi/Arabic/English):
     * fontStack(primaryFont) -> CSS font family string
     * drawTextBox(ctx, text, { x, y, maxWidth, maxHeight, box, fontSize, minFontSize, fontWeight, italic, color, align, valign, lineHeight, fontFamily, language, alpha, shadowColor, shadowBlur, maxLines, padding }) -> { fontSize, lines, totalHeight }
       NOTE: If passing a container top-left (x, y) with maxWidth, prefer api.drawTextInRect(ctx, text, { x, y, w, h }, opts) or pass box: { x, y, w, h } so center/right alignment stays centered inside the box instead of centering around the left edge!
   - Scene timing:
     * sceneTiming(t, start, end, transInSec, transOutSec) -> { active, localT, duration, progress, enter, exit, opacity }

NON-NEGOTIABLE ENGINEERING & SECURITY CONSTRAINTS:
1. NEVER use window, document, globalThis, self, fetch, XMLHttpRequest, WebSocket, localStorage, indexedDB, eval, Function, import, export, setTimeout, setInterval, requestAnimationFrame, navigator, location, __proto__, constructor, prototype, or HTML tags.
2. MUST BE 100% DETERMINISTIC from state.t: Precompute static particle/node arrays ONCE at top level using api.createRng(12345). Inside renderFrame(ctx, state, api), NEVER mutate shared global scene arrays or depend on previous frames.
3. SAFE FRAME & PROPORTIONAL COORDINATES: Start renderFrame with \`const safe = api.getSafeRect(state);\` using \`safe.x, safe.y, safe.w, safe.h, safe.cx, safe.cy, safe.S\`. Keep ALL resting text and cards strictly inside \`safe\`. Keep entrance/exit slide travel gentle (\`<= safe.S * 0.06\`) and clamped inside \`safe\` so text NEVER clips off the left or right edge!
4. CARDS & INTERNAL PADDING: Whenever drawing a card, call \`const inner = api.drawCard(ctx, cardRect, ...)\` and render text inside \`inner\` using \`api.drawTextInRect(ctx, ..., inner, { align: 'left', ... })\`. Never place text at \`card.x\` with \`align: 'center'\`.
5. COMPOSITION & VERTICAL BALANCE: ${isPortrait ? 'Design for portrait framing: occupy upper, center, and lower bands of `safe` purposefully (e.g. header/eyebrow top, bespoke animated visual center, stat/card/caption lower) so scenes feel rich and balanced with zero huge dead vertical voids.' : 'Maintain clear visual hierarchy, strong focal scale contrast (headline vs body), and balanced negative space.'}
6. ZERO BLANK FRAMES & CLEAN TRANSITIONS: Paint a full opaque multi-stop background gradient + subtle continuous motion layer across [0, duration] BEFORE drawing scenes. Keep transitions smooth and avoid overlapping legible scene layers with conflicting text rects.
7. VISUAL VARIETY: Each scene must implement custom Canvas 2D visuals matching its visualConcept and motif (charts, rings, pathways, split panels, timelines, custom highlights) rather than repeating identical plain cards in consecutive scenes.
8. TYPOGRAPHY & LANGUAGE SAFETY: Use \`api.drawTextInRect\` or \`api.drawTextBox\` with \`fontFamily: "${plan.fontFamily}"\`, \`language: "${plan.language}"\`, ${isComplexIndicOrArabic ? 'lineHeight >= 1.34' : 'lineHeight >= 1.24'}, readable mobile font sizes (titles >= \`safe.S * 0.052\`, body >= \`safe.S * 0.032\`), and NEVER emit raw \`ctx.fillText\` or English placeholder text inside non-English scenes.`;

  const planJson = JSON.stringify(
    {
      title: plan.title,
      language: plan.language,
      totalDuration: plan.totalDuration,
      aspect,
      referenceDimensions: { width, height },
      palette: plan.palette,
      fontFamily: plan.fontFamily,
      visualStyle: plan.visualStyle,
      scenes: plan.scenes,
    },
    null,
    2
  );

  const prompt = [
    `Write the complete executable JavaScript Canvas 2D video program for this planned video.`,
    params.hasUploadedImage
      ? 'Include `if (state.images && state.images.uploaded)` in at least one featured scene using `api.drawCoverImage(ctx, state.images.uploaded, ...)` with a polished frame & subtle zoom.'
      : '',
    params.skillDirectionNotes
      ? `Skill Visual Direction:\n${params.skillDirectionNotes}`
      : '',
    `Original ${analysis.inputMode === 'script' ? 'Script' : 'Idea'} Language (${analysis.language}):\n${analysis.sourceText.slice(0, 1200)}`,
    `Creative Plan JSON:\n${planJson}`,
    `Remember: Output ONLY valid strict-mode JavaScript defining top-level helpers/constants and \`function renderFrame(ctx, state, api)\`. Use \`api.getSafeRect(state)\`, \`api.drawCard(...)\`, and \`api.drawTextInRect(...)\` so every title, body line, and card text stays comfortably inside safe bounds and card padding. Do NOT wrap in markdown backticks if possible, and do NOT emit import/export or forbidden browser globals.`,
  ]
    .filter(Boolean)
    .join('\n\n');

  return { systemInstruction, prompt };
}

function buildRepairPrompt(params: {
  brokenCode: string;
  errors: string[];
  plan: CreativeCodePlan;
  width: number;
  height: number;
}): { systemInstruction: string; prompt: string } {
  return {
    systemInstruction: `You are repairing an HTML5 Canvas 2D \`renderFrame(ctx, state, api)\` JavaScript module.
Fix ALL reported syntax/security/runtime/layout/clipping/padding/overlap issues while keeping all scenes, visual richness, and target language (${params.plan.language}) intact.
When fixing text clipping, card padding, or overlap issues, use \`const safe = api.getSafeRect(state)\`, \`const inner = api.drawCard(ctx, cardRect, ...)\`, and \`api.drawTextInRect(ctx, text, rect, opts)\` with \`lineHeight >= 1.34\` for Bengali/Hindi/Arabic.
Output ONLY the complete repaired JavaScript code (no markdown fences, no prose).`,
    prompt: `Errors to fix:\n${params.errors.map((e, i) => `${i + 1}. ${e}`).join('\n')}\n\nTarget dimensions: ${params.width}x${params.height}, duration: ${params.plan.totalDuration}s.\n\nBroken Code:\n${params.brokenCode}`,
  };
}

function buildBestPolishPrompt(params: {
  code: string;
  plan: CreativeCodePlan;
  analysis: InputAnalysis;
}): { systemInstruction: string; prompt: string } {
  return {
    systemInstruction: `You are a Lead Motion Designer reviewing an executable Canvas 2D video program.
Upgrade visual choreography, easing curves, secondary motion details (accent strokes, subtle kinetic typography reveals, clean scene crossfades, strong visual hierarchy, varied layouts without consecutive repetition, balanced vertical composition, zero text overlap), and ensure all text respects \`api.getSafeRect(state)\` and \`api.drawCard\` inner padding via \`api.drawTextInRect\`.
Ensure all content matches language "${params.plan.language}" without English placeholders and preserves original script meaning.
Keep \`function renderFrame(ctx, state, api)\` deterministic and strictly free of DOM/browser globals.
Output ONLY the complete upgraded JavaScript code.`,
    prompt: `Review & polish this ${params.plan.totalDuration}s Canvas 2D video program for "${params.plan.title}" (${params.analysis.inputMode} mode, language=${params.plan.language}):\n\n${params.code}`,
  };
}

function checkCodeContentQuality(code: string, language: DetectedLanguage): string[] {
  const issues: string[] = [];
  if (language !== 'en' && BANNED_NON_EN_BOILERPLATE.test(code)) {
    issues.push(
      `English placeholder text detected inside a "${language}" video. Replace all placeholders with natural ${language} copy.`
    );
  }
  return issues;
}

function validateAndSmokeTest(params: {
  rawCode: string;
  plan: CreativeCodePlan;
  aspect: AspectRatio;
  width: number;
  height: number;
  fps: VideoFps;
}): { ok: boolean; code: string; errors: string[] } {
  const validation = validateGeneratedVideoCode(params.rawCode);
  if (!validation.ok) {
    return {
      ok: false,
      code: validation.sanitizedCode,
      errors: validation.errors,
    };
  }

  const contentIssues = checkCodeContentQuality(
    validation.sanitizedCode,
    params.plan.language
  );
  if (contentIssues.length > 0) {
    return {
      ok: false,
      code: validation.sanitizedCode,
      errors: contentIssues,
    };
  }

  const sceneMidpoints = params.plan.scenes.map((scene) =>
    Number(((scene.start + scene.end) * 0.5).toFixed(2))
  );

  const smoke = runHeadlessCodeSmokeTest({
    code: validation.sanitizedCode,
    meta: {
      title: params.plan.title,
      aspect: params.aspect,
      width: params.width,
      height: params.height,
      fps: params.fps,
      totalDuration: params.plan.totalDuration,
      language: params.plan.language,
    },
    sceneMidpoints,
  });

  return {
    ok: smoke.ok,
    code: validation.sanitizedCode,
    errors: smoke.errors,
  };
}

export async function runCodeToVideoEngine(
  input: GenerateVideoInput,
  opts?: { qualityMode?: QualityMode; fps?: VideoFps; availableModels?: GeminiModel[] }
): Promise<{
  videoCode: GeneratedVideoCode;
  plan: VideoPlan;
  modelUsed: string;
  polishMeta?: SkillPolishMeta;
}> {
  const provider: LlmProvider = resolveProvider(input.provider, input.transport);
  const qualityMode: QualityMode = opts?.qualityMode ?? 'fast';
  const fps: VideoFps = opts?.fps ?? (input.lowEndMode ? 24 : 30);

  const report = new ReportAccumulator();
  report.qualityMode = qualityMode;
  const resolvedInitialModel = await provider.resolveModel(input.model);
  report.setRequestedModel(resolvedInitialModel);

  const requestedDurSec =
    input.duration === '15s'
      ? 15
      : input.duration === '30s'
        ? 30
        : input.duration === '60s'
          ? 60
          : input.duration === 'custom'
            ? input.customDurationSeconds || 45
            : 45;

  const hasSkill = Boolean(input.skill?.skill);
  let deadline = input.deadlineOverrideMs
    ? new GlobalDeadline(input.deadlineOverrideMs)
    : GlobalDeadline.forCodeVideoStages({
        targetSeconds: requestedDurSec,
        hasSkill,
        qualityMode,
      });
  report.deadlineMs = deadline.effectiveBudgetMs();

  const estimateStageRemainingSec = (pct: number): number => {
    const planEst = 10;
    const codeWriteEst = requestedDurSec > 60 ? 32 : 24;
    const polishEst = qualityMode === 'best' ? 18 : 0;
    const skillEst = hasSkill ? 8 : 0;
    const totalEst = Math.max(12, skillEst + planEst + codeWriteEst + polishEst);
    const fracRemaining = Math.max(0, 1 - Math.min(100, Math.max(0, pct)) / 100);
    return Math.max(1, Math.round(totalEst * fracRemaining));
  };

  const isolated = normalizeAndIsolateVideoInput(input);
  const resolvedMode = isolated.resolvedMode;
  const activeRawText = isolated.activeRawText;

  if (!activeRawText.trim() && !(resolvedMode === 'upload' && input.uploadedImageId)) {
    throw new Error(
      resolvedMode === 'script'
        ? 'Paste your video script before generating.'
        : 'Describe your video idea before generating.'
    );
  }

  let workingPrompt = isolated.promptText;
  let workingScript = isolated.scriptText;
  let workingUpload = isolated.uploadedTextContent;

  let polishMeta: SkillPolishMeta | undefined;
  let skillDirectionNotes = '';
  let skillLookHint: LookId | undefined;

  try {
    if (input.skill?.skill && activeRawText.trim()) {
      const selectedSkill = input.skill.skill;
      const tSkill0 = performance.now();

      const directorRes = await runSkillDirector({
        sourceText: activeRawText,
        mode: resolvedMode,
        skill: selectedSkill,
        model: input.model,
        availableModels: opts?.availableModels,
        lowEndMode: input.lowEndMode,
        loadSections: input.skill.loadSections,
        signal: input.signal,
        deadline,
        report,
        provider,
        transport: input.transport,
        onStatus: (message, percent) => {
          input.onProgress?.({
            stage: 'plan',
            stageLabel: 'Applying Skill',
            message,
            percent,
            modelUsed: resolvedInitialModel,
            estimatedRemainingSec: estimateStageRemainingSec(percent),
          });
        },
      });
      report.recordStageTime('skillDirector', performance.now() - tSkill0);

      if (directorRes.applied && directorRes.skillBrief) {
        if (resolvedMode === 'script') {
          workingScript = directorRes.polishedText;
        } else if (resolvedMode === 'upload') {
          workingUpload = directorRes.polishedText;
        } else {
          workingPrompt = directorRes.polishedText;
        }
        skillDirectionNotes = formatDirectionNotesForBlueprint(
          directorRes.skillBrief.direction
        );
        const validLook = validateLookHint(directorRes.skillBrief.direction.lookHint);
        if (validLook) skillLookHint = validLook;
      } else if (directorRes.fallbackReason) {
        input.onToast?.({
          type: 'warning',
          title: 'Skill step skipped',
          message: `${directorRes.fallbackReason} Using your original text.`,
        });
      }

      const briefSummary: ProjectSkillBriefSummary | undefined = directorRes.skillBrief
        ? {
            appliedSections: directorRes.skillBrief.appliedSections,
            howApplied: directorRes.skillBrief.howApplied,
            fit: directorRes.skillBrief.fit,
            warnings: directorRes.skillBrief.warnings,
            direction: directorRes.skillBrief.direction,
          }
        : undefined;

      polishMeta = {
        skillId: selectedSkill.id,
        skillNameSnapshot: selectedSkill.name,
        skillContentHash: selectedSkill.contentHash,
        ...(briefSummary ? { skillBrief: briefSummary } : {}),
        originalInputText: directorRes.originalText,
        polishedInputText: directorRes.applied
          ? directorRes.polishedText
          : directorRes.originalText,
        applied: directorRes.applied,
        ...(directorRes.fallbackReason ? { fallbackReason: directorRes.fallbackReason } : {}),
      };
    }

    input.onProgress?.({
      stage: 'plan',
      stageLabel: 'Analysing input',
      message: 'Understanding request & planning video...',
      percent: 6,
      modelUsed: resolvedInitialModel,
      estimatedRemainingSec: estimateStageRemainingSec(6),
    });

    const tAnalysis0 = performance.now();
    const analysis = analyzeEngineInput({
      title: input.title,
      mode: resolvedMode,
      inputMode: isolated.resolvedInputMode,
      promptText: workingPrompt,
      scriptText: workingScript,
      uploadedFileType: input.uploadedFileType,
      uploadedTextContent: workingUpload,
      duration: input.duration,
      customDurationSeconds: input.customDurationSeconds,
    });
    report.recordStageTime('analysis', performance.now() - tAnalysis0);
    report.requestedDurationSec = analysis.targetSeconds;

    if (!input.deadlineOverrideMs && analysis.targetSeconds > 60) {
      const upgraded = GlobalDeadline.forCodeVideoStages({
        targetSeconds: analysis.targetSeconds,
        hasSkill,
        qualityMode,
      });
      if (upgraded.budgetMs > deadline.budgetMs) {
        const next = new GlobalDeadline(upgraded.budgetMs, deadline.startedAt);
        if (deadline.retryWaitExtensionMs > 0) {
          next.grantRetryWait(deadline.retryWaitExtensionMs);
        }
        deadline = next;
        report.deadlineMs = deadline.effectiveBudgetMs();
      }
    }

    const effectiveRes: VideoResolution =
      input.lowEndMode && input.resolution === '1080p' ? '720p' : input.resolution;
    const { width, height } = getDimensionsForAspect(input.aspect, effectiveRes);
    const hasUploadedImage = Boolean(input.uploadedImageId);

    // STAGE 1: Creative Director Plan
    input.onProgress?.({
      stage: 'plan',
      stageLabel: 'Planning video',
      message: 'Planning scenes, pacing & motion direction...',
      percent: 12,
      modelUsed: resolvedInitialModel,
      estimatedRemainingSec: estimateStageRemainingSec(12),
    });

    const planPrompts = buildDirectorPlanPrompts({
      title: input.title,
      analysis,
      aspect: input.aspect,
      width,
      height,
      hasUploadedImage,
      skillDirectionNotes: skillDirectionNotes || undefined,
      skillLookHint,
    });

    const tPlan0 = performance.now();
    const planCall = await executeStreamTextCall({
      label: 'code-video-plan',
      stage: 'Planning video',
      prompt: planPrompts.prompt,
      systemInstruction: planPrompts.systemInstruction,
      model: input.model,
      maxOutputTokens: 2800,
      temperature: 0.45,
      responseMimeType: 'application/json',
      signal: input.signal,
      suppressSwitchToast: input.suppressSwitchToast,
      deadline,
      report,
      provider,
      transport: input.transport,
      callTimeoutMs: 50_000,
      firstTokenTimeoutMs: 35_000,
      idleTimeoutMs: 25_000,
    });
    report.recordCall(planCall.res, 'code-video-plan', planCall.startAbsMs, false, 'Planning video');
    report.recordStageTime('plan', performance.now() - tPlan0);

    let modelUsed = planCall.res.modelUsed || resolvedInitialModel;
    const creativePlan = parseCreativeCodePlan(
      planCall.res.text,
      analysis,
      input.title,
      skillLookHint
    );

    report.shotsPlannedCount = creativePlan.scenes.length;
    report.shotsKeptCount = creativePlan.scenes.length;
    report.actualDurationSec = creativePlan.totalDuration;

    // STAGE 2: Write Actual Executable Canvas 2D Video Code
    input.onProgress?.({
      stage: 'scenes',
      stageLabel: 'Writing video code',
      message: `Writing executable motion code (${creativePlan.scenes.length} beats)...`,
      percent: 24,
      totalScenes: creativePlan.scenes.length,
      modelUsed,
      estimatedRemainingSec: estimateStageRemainingSec(24),
    });

    const codePrompts = buildCodeWriterPrompts({
      plan: creativePlan,
      analysis,
      aspect: input.aspect,
      width,
      height,
      fps,
      hasUploadedImage,
      skillDirectionNotes: skillDirectionNotes || undefined,
    });

    const writeTimeoutMs = analysis.targetSeconds > 60 ? 120_000 : 100_000;
    const tWrite0 = performance.now();
    const writeCall = await executeStreamTextCall({
      label: 'code-video-write',
      stage: 'Writing video code',
      prompt: codePrompts.prompt,
      systemInstruction: codePrompts.systemInstruction,
      model: modelUsed || input.model,
      maxOutputTokens: 8192,
      temperature: 0.35,
      responseMimeType: 'text/plain',
      signal: input.signal,
      suppressSwitchToast: input.suppressSwitchToast,
      deadline,
      report,
      provider,
      transport: input.transport,
      callTimeoutMs: writeTimeoutMs,
      firstTokenTimeoutMs: 55_000,
      idleTimeoutMs: 25_000,
      onChunk: (textSoFar) => {
        const approxRatio = Math.min(1, textSoFar.length / 6500);
        const pct = Math.min(80, Math.round(24 + approxRatio * 56));
        input.onProgress?.({
          stage: 'scenes',
          stageLabel: 'Writing video code',
          message: 'Writing executable Canvas 2D animation code...',
          percent: pct,
          totalScenes: creativePlan.scenes.length,
          modelUsed,
          estimatedRemainingSec: estimateStageRemainingSec(pct),
        });
      },
    });
    report.recordCall(writeCall.res, 'code-video-write', writeCall.startAbsMs, false, 'Writing video code');
    report.recordStageTime('codeWrite', performance.now() - tWrite0);
    modelUsed = writeCall.res.modelUsed || modelUsed;

    let workingRawCode = writeCall.res.text;
    const truncationInfo = detectTruncatedCodeOutput(workingRawCode, writeCall.res.finishReason);
    if (truncationInfo.truncated && !deadline.isExpired(8000)) {
      report.addWarning(
        `Code output truncated (${truncationInfo.reason}) on ${modelUsed}; rewriting compactly.`
      );
      const compactAlt = await pickAlternateHealthyModel({
        currentModel: modelUsed,
        availableModels: input.availableModels ?? opts?.availableModels,
        backupEnabled: input.backupEnabled,
        fallbackOrder: input.fallbackOrder,
        preferLargerOutputThanModel: modelUsed,
      });
      const availablePool = input.availableModels ?? opts?.availableModels ?? [];
      const currentLimit =
        availablePool.find((m) => normalizeModelId(m.id) === normalizeModelId(modelUsed))
          ?.outputTokenLimit ?? 8192;
      const altLimit = compactAlt
        ? availablePool.find((m) => normalizeModelId(m.id) === normalizeModelId(compactAlt))
            ?.outputTokenLimit ?? 0
        : 0;
      const compactTargetModel = compactAlt && altLimit > currentLimit ? compactAlt : modelUsed;
      if (compactTargetModel !== modelUsed) {
        report.usedBackupModelFallback = true;
        report.switchReasons.push(`${modelUsed}: truncated output (${truncationInfo.reason})`);
        if (!input.suppressSwitchToast) {
          input.onToast?.({
            type: 'warning',
            title: `Switched to ${compactTargetModel} because ${modelUsed} truncated output`,
            message: truncationInfo.reason,
          });
        }
      }

      const compactPrompt = `${codePrompts.prompt}\n\nIMPORTANT COMPACTNESS CONSTRAINT:\nThe previous attempt was truncated (${truncationInfo.reason}). Write a cleaner, compact complete program (~180–260 lines max) using small reusable helper functions so the entire \`renderFrame(ctx, state, api)\` file finishes well within the output token limit.`;
      try {
        const compactCall = await executeStreamTextCall({
          label: 'code-video-write-compact',
          stage: 'Writing video code',
          prompt: compactPrompt,
          systemInstruction: codePrompts.systemInstruction,
          model: compactTargetModel,
          maxOutputTokens: Math.max(8192, altLimit || 8192),
          temperature: 0.25,
          responseMimeType: 'text/plain',
          signal: input.signal,
          suppressSwitchToast: input.suppressSwitchToast,
          deadline,
          report,
          provider,
          transport: input.transport,
          callTimeoutMs: writeTimeoutMs,
          firstTokenTimeoutMs: 45_000,
          idleTimeoutMs: 25_000,
        });
        report.recordCall(
          compactCall.res,
          'code-video-write-compact',
          compactCall.startAbsMs,
          false,
          'Writing video code'
        );
        if (compactCall.res.text.trim()) {
          workingRawCode = compactCall.res.text;
          modelUsed = compactCall.res.modelUsed || compactTargetModel;
        }
      } catch (err) {
        if (err instanceof DOMException && err.name === 'AbortError') throw err;
      }
    }

    // STAGE 3: Validate & Dry-Run Smoke Test + Auto Repair Loop
    input.onProgress?.({
      stage: 'scenes',
      stageLabel: 'Verifying video code',
      message: 'Verifying sandbox safety & frame execution...',
      percent: 84,
      totalScenes: creativePlan.scenes.length,
      modelUsed,
      estimatedRemainingSec: estimateStageRemainingSec(84),
    });

    let currentCheck = validateAndSmokeTest({
      rawCode: workingRawCode,
      plan: creativePlan,
      aspect: input.aspect,
      width,
      height,
      fps,
    });

    const failedRepairModels: string[] = [];
    for (let repairAttempt = 1; repairAttempt <= 2 && !currentCheck.ok; repairAttempt++) {
      if (deadline.isExpired(4000)) {
        const err = new DeadlineExceededError(
          `Time budget reached before repairing generated video code (${currentCheck.errors[0] || 'validation error'}).`,
          {
            stage: 'Repairing video code',
            callLabel: `code-video-repair-${repairAttempt}`,
            elapsedMs: deadline.elapsedMs(),
            waitedMs: report.waitedMs,
            model: modelUsed,
            modelChain: report.modelChain,
          }
        );
        throw err;
      }

      let repairTargetModel = modelUsed || input.model || resolvedInitialModel;
      if (repairAttempt === 2) {
        const altRepairModel = await pickAlternateHealthyModel({
          currentModel: repairTargetModel,
          excludeModels: failedRepairModels,
          availableModels: input.availableModels ?? opts?.availableModels,
          backupEnabled: input.backupEnabled,
          fallbackOrder: input.fallbackOrder,
        });
        if (altRepairModel && altRepairModel !== repairTargetModel) {
          const prevModel = repairTargetModel;
          const failReason = currentCheck.errors[0] || 'produced invalid video code';
          repairTargetModel = altRepairModel;
          report.usedBackupModelFallback = true;
          report.addWarning(
            `Repair pass 1 on ${prevModel} failed verification; switching pass 2 to ${altRepairModel}.`
          );
          report.switchReasons.push(`${prevModel}: invalid video code (${failReason})`);
          if (!input.suppressSwitchToast) {
            input.onToast?.({
              type: 'warning',
              title: `Switched to ${altRepairModel} because ${prevModel} produced invalid code`,
              message: failReason,
            });
          }
        }
      }

      const repairPct = 85 + repairAttempt * 2;
      input.onProgress?.({
        stage: 'scenes',
        stageLabel: 'Repairing video code',
        message: `Fixing generated video code (pass ${repairAttempt}/2)...`,
        percent: repairPct,
        totalScenes: creativePlan.scenes.length,
        modelUsed: repairTargetModel,
        estimatedRemainingSec: estimateStageRemainingSec(repairPct),
      });

      const repairPrompts = buildRepairPrompt({
        brokenCode: currentCheck.code || stripCodeMarkdownFences(workingRawCode),
        errors: currentCheck.errors,
        plan: creativePlan,
        width,
        height,
      });

      const repairCall = await executeStreamTextCall({
        label: `code-video-repair-${repairAttempt}`,
        stage: 'Repairing video code',
        prompt: repairPrompts.prompt,
        systemInstruction: repairPrompts.systemInstruction,
        model: repairTargetModel,
        maxOutputTokens: 8192,
        temperature: 0.2,
        responseMimeType: 'text/plain',
        signal: input.signal,
        suppressSwitchToast: input.suppressSwitchToast,
        deadline,
        report,
        provider,
        transport: input.transport,
        callTimeoutMs: 65_000,
        firstTokenTimeoutMs: 40_000,
        idleTimeoutMs: 25_000,
      });
      report.recordCall(
        repairCall.res,
        `code-video-repair-${repairAttempt}`,
        repairCall.startAbsMs,
        false,
        'Repairing video code'
      );
      report.qualityFixes += 1;
      const usedThisRepair = repairCall.res.modelUsed || repairTargetModel;
      modelUsed = usedThisRepair;

      currentCheck = validateAndSmokeTest({
        rawCode: repairCall.res.text,
        plan: creativePlan,
        aspect: input.aspect,
        width,
        height,
        fps,
      });

      if (!currentCheck.ok) {
        failedRepairModels.push(usedThisRepair);
      }
    }

    if (!currentCheck.ok) {
      throw new LlmBadResponseError(
        `Generated video code failed verification: ${currentCheck.errors[0] || 'Invalid renderFrame code.'}`,
        {
          model: modelUsed,
          stage: 'Verifying video code',
          attempts: report.calls,
          modelChain: [...report.modelChain],
          switchReasons: [...report.switchReasons],
        }
      );
    }

    let finalCode = currentCheck.code;

    // STAGE 4: Best quality AI visual polish pass (keeps verified Stage 2/3 code if polish errors)
    if (qualityMode === 'best' && !deadline.isExpired(15_000)) {
      input.onProgress?.({
        stage: 'scenes',
        stageLabel: 'Polishing motion',
        message: 'Polishing motion choreography & typography...',
        percent: 92,
        totalScenes: creativePlan.scenes.length,
        modelUsed,
        estimatedRemainingSec: estimateStageRemainingSec(92),
      });

      try {
        const polishPrompts = buildBestPolishPrompt({
          code: finalCode,
          plan: creativePlan,
          analysis,
        });
        const tPol0 = performance.now();
        const polishCall = await executeStreamTextCall({
          label: 'code-video-polish',
          stage: 'Polishing motion',
          prompt: polishPrompts.prompt,
          systemInstruction: polishPrompts.systemInstruction,
          model: modelUsed || input.model,
          maxOutputTokens: 8192,
          temperature: 0.25,
          responseMimeType: 'text/plain',
          signal: input.signal,
          suppressSwitchToast: input.suppressSwitchToast,
          deadline,
          report,
          provider,
          transport: input.transport,
          callTimeoutMs: 80_000,
          firstTokenTimeoutMs: 45_000,
          idleTimeoutMs: 25_000,
        });
        report.recordCall(polishCall.res, 'code-video-polish', polishCall.startAbsMs, false, 'Polishing motion');
        report.recordStageTime('polish', performance.now() - tPol0);
        const polishCheck = validateAndSmokeTest({
          rawCode: polishCall.res.text,
          plan: creativePlan,
          aspect: input.aspect,
          width,
          height,
          fps,
        });
        if (polishCheck.ok) {
          finalCode = polishCheck.code;
          report.qualityFixes += 1;
        }
      } catch (err) {
        if (err instanceof DOMException && err.name === 'AbortError') throw err;
        report.reviewSkippedReason = err instanceof Error ? err.message : 'Polish pass skipped';
      }
    }

    const scenesSummary: GeneratedVideoCodeSceneSummary[] = creativePlan.scenes.map((s) => ({
      id: s.id,
      label: s.label,
      start: s.start,
      end: s.end,
    }));

    const videoCode: GeneratedVideoCode = GeneratedVideoCodeSchema.parse({
      version: 1,
      engine: 'canvas2d-code-v1',
      code: finalCode,
      meta: {
        title: creativePlan.title,
        aspect: input.aspect,
        width,
        height,
        fps,
        totalDuration: creativePlan.totalDuration,
        language: creativePlan.language,
        palette: creativePlan.palette,
        fontFamily: creativePlan.fontFamily,
        hasUploadedImage,
        ...(input.uploadedImageId ? { uploadedImageId: input.uploadedImageId } : {}),
        ...(skillLookHint ? { look: skillLookHint } : {}),
      },
      scenesSummary,
      visualPlan: creativePlan.visualStyle,
      createdAt: new Date().toISOString(),
    });

    if (skillLookHint) {
      rememberLookUsed(skillLookHint);
    }

    report.fallbackUsed = false;
    report.retryWaitExtensionMs = deadline.retryWaitExtensionMs;
    report.deadlineMs = deadline.effectiveBudgetMs();
    try {
      const { useAppStore } = await import('@/store/useAppStore');
      useAppStore.getState().setLastGenerationReport(report.toReport());
    } catch {
      // Optional store in isolated tests
    }

    input.onProgress?.({
      stage: 'preview',
      stageLabel: 'Ready',
      message: 'Ready!',
      percent: 100,
      totalScenes: scenesSummary.length,
      modelUsed,
      estimatedRemainingSec: 0,
    });

    return {
      videoCode,
      plan: {
        title: videoCode.meta.title,
        language: videoCode.meta.language,
        targetDuration: videoCode.meta.totalDuration,
        sceneCount: scenesSummary.length,
      },
      modelUsed,
      ...(polishMeta ? { polishMeta } : {}),
    };
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') throw err;
    report.recordError(err);
    report.fallbackUsed = false;
    report.retryWaitExtensionMs = deadline.retryWaitExtensionMs;
    report.deadlineMs = deadline.effectiveBudgetMs();
    try {
      const { useAppStore } = await import('@/store/useAppStore');
      useAppStore.getState().setLastGenerationReport(report.toReport());
    } catch {
      // Optional store in isolated tests
    }
    throw err;
  }
}

export async function editGeneratedVideoCode(params: {
  videoCode: GeneratedVideoCode;
  instruction: string;
  model?: string;
  signal?: AbortSignal;
  provider?: LlmProvider;
  transport?: GeminiStreamTransport;
}): Promise<{ videoCode: GeneratedVideoCode; modelUsed: string }> {
  const cleanInstruction = params.instruction.trim();
  if (!cleanInstruction) {
    throw new Error('Enter what you want AI to change.');
  }

  const provider = resolveProvider(params.provider, params.transport);
  const deadline = new GlobalDeadline(110_000);
  const report = new ReportAccumulator();

  const editPrompt = `You are modifying an existing HTML5 Canvas 2D \`renderFrame(ctx, state, api)\` JavaScript program for JEXRA Studio.

User requested change:
"${cleanInstruction}"

Video metadata:
- Title: ${params.videoCode.meta.title}
- Language: ${params.videoCode.meta.language}
- Dimensions: ${params.videoCode.meta.width}x${params.videoCode.meta.height} (${params.videoCode.meta.aspect})
- Duration: ${params.videoCode.meta.totalDuration}s

Rules:
1. Apply ONLY what the user asked for. Keep everything else working smoothly.
2. Keep \`function renderFrame(ctx, state, api)\` deterministic and free of browser/DOM globals (window, document, fetch, eval, Function, constructor, __proto__, localStorage, indexedDB).
3. Return ONLY the complete updated JavaScript code (no markdown fences, no explanation).

Current Code:
${params.videoCode.code}`;

  const call = await executeStreamTextCall({
    label: 'code-video-edit',
    stage: 'Editing video code',
    prompt: editPrompt,
    model: params.model,
    maxOutputTokens: 8192,
    temperature: 0.25,
    responseMimeType: 'text/plain',
    signal: params.signal,
    deadline,
    report,
    provider,
    transport: params.transport,
    callTimeoutMs: 80_000,
    firstTokenTimeoutMs: 45_000,
    idleTimeoutMs: 25_000,
  });
  report.recordCall(call.res, 'code-video-edit', call.startAbsMs, false, 'Editing video code');

  const syntheticPlan: CreativeCodePlan = {
    title: params.videoCode.meta.title,
    language: (params.videoCode.meta.language as DetectedLanguage) || 'en',
    totalDuration: params.videoCode.meta.totalDuration,
    palette: params.videoCode.meta.palette,
    fontFamily: params.videoCode.meta.fontFamily,
    visualStyle: params.videoCode.visualPlan || '',
    scenes: params.videoCode.scenesSummary.map((s) => ({
      id: s.id,
      label: s.label,
      start: s.start,
      end: s.end,
      visualConcept: s.label,
      primaryText: s.label,
      secondaryText: '',
      motif: 'custom',
      transition: 'fade',
    })),
  };

  let check = validateAndSmokeTest({
    rawCode: call.res.text,
    plan: syntheticPlan,
    aspect: params.videoCode.meta.aspect,
    width: params.videoCode.meta.width,
    height: params.videoCode.meta.height,
    fps: params.videoCode.meta.fps,
  });

  if (!check.ok && !deadline.isExpired(4000)) {
    const repairPrompts = buildRepairPrompt({
      brokenCode: check.code || stripCodeMarkdownFences(call.res.text),
      errors: check.errors,
      plan: syntheticPlan,
      width: params.videoCode.meta.width,
      height: params.videoCode.meta.height,
    });
    const repairCall = await executeStreamTextCall({
      label: 'code-video-edit-repair',
      stage: 'Repairing edited video code',
      prompt: repairPrompts.prompt,
      systemInstruction: repairPrompts.systemInstruction,
      model: call.res.modelUsed || params.model,
      maxOutputTokens: 8192,
      temperature: 0.2,
      responseMimeType: 'text/plain',
      signal: params.signal,
      deadline,
      report,
      provider,
      transport: params.transport,
    });
    report.recordCall(
      repairCall.res,
      'code-video-edit-repair',
      repairCall.startAbsMs,
      false,
      'Repairing edited video code'
    );
    check = validateAndSmokeTest({
      rawCode: repairCall.res.text,
      plan: syntheticPlan,
      aspect: params.videoCode.meta.aspect,
      width: params.videoCode.meta.width,
      height: params.videoCode.meta.height,
      fps: params.videoCode.meta.fps,
    });
  }

  if (!check.ok) {
    throw new LlmBadResponseError(
      `AI edit produced invalid video code: ${check.errors[0] || 'Validation failed.'}`,
      { model: call.res.modelUsed }
    );
  }

  return {
    videoCode: {
      ...params.videoCode,
      code: check.code,
    },
    modelUsed: call.res.modelUsed,
  };
}
