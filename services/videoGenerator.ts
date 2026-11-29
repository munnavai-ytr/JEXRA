import { callGemini } from './gemini';
import {
  getDimensionsForAspect, normalizeAndClampScene, normalizeAndClampSceneDocument,
  SceneDocument, SceneDocumentSchema, SceneItem, SceneItemSchema, SceneLayer, TextRun,
} from '@/lib/sceneSchema';
import { AspectRatio, DurationPreset, ProjectMode, ToastItem, VideoResolution } from '@/lib/types';
import { createRendererCache, renderFrame } from '@/src/lib/renderer';

export type GenerationStage = 'idle' | 'plan' | 'scenes' | 'preview' | 'error';

export interface GenerationProgress {
  stage: GenerationStage;
  message: string;
  percent: number;
  currentScene?: number;
  totalScenes?: number;
  modelUsed?: string;
}

export interface VideoPlan {
  title: string;
  language: string;
  targetDuration: number;
  sceneCount: number;
}

export interface GenerateVideoInput {
  title: string;
  mode: ProjectMode;
  promptText: string;
  scriptText: string;
  uploadedFileName?: string;
  uploadedFileType?: 'text' | 'image' | null;
  uploadedImageId?: string;
  uploadedTextContent?: string;
  aspect: AspectRatio;
  duration: DurationPreset;
  customDurationSeconds?: number;
  resolution: VideoResolution;
  model?: string;
  signal?: AbortSignal;
  onProgress?: (progress: GenerationProgress) => void;
  onToast?: (toast: Omit<ToastItem, 'id'>) => void;
}

const DEFAULT_BG_COLORS = ['#0B0B10', '#16161D'];
const DEFAULT_PALETTE = ['#0B0B10', '#F5C451', '#60A5FA', '#F8FAFC'];
const clamp = (v: number, min: number, max: number) => (Number.isFinite(v) ? Math.min(max, Math.max(min, v)) : min);

export function formatGeneratorError(err: unknown): string {
  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    return 'You appear to be offline. Reconnect to the internet and tap Retry.';
  }
  const msg = err instanceof Error ? err.message : String(err);
  const lower = msg.toLowerCase();
  if (lower.includes('api_key_invalid') || lower.includes('api key') || lower.includes('403')) {
    return 'Your Gemini API key appears invalid or lacks permission. Verify your key in Settings.';
  }
  if (lower.includes('429') || lower.includes('quota') || lower.includes('resource_exhausted')) {
    return 'Gemini rate limit reached (429). Switch to a Flash model or enable Backup Model fallback in Settings.';
  }
  if (lower.includes('failed to fetch') || lower.includes('network')) {
    return 'Network request failed while reaching Gemini. Check your connection and retry.';
  }
  return msg || 'Video generation failed. Please try again.';
}

function detectLanguage(text: string): 'bn' | 'hi' | 'ar' | 'en' {
  if (/[\u0980-\u09FF]/.test(text)) return 'bn';
  if (/[\u0900-\u097F]/.test(text)) return 'hi';
  if (/[\u0600-\u06FF]/.test(text)) return 'ar';
  return 'en';
}

function fontForLanguage(lang: string): string {
  return lang === 'bn' ? 'Noto Sans Bengali' : lang === 'hi' ? 'Noto Sans Devanagari' : lang === 'ar' ? 'Noto Sans Arabic' : 'Inter';
}

function resolveTiming(input: GenerateVideoInput, sourceText: string, lang: string) {
  const words = sourceText.trim().split(/\s+/).filter(Boolean).length;
  const isScript = input.mode === 'script' || input.uploadedFileType === 'text' ||
    (sourceText.length >= 180 && (sourceText.match(/[.!?।؟\n]+/g)?.length ?? 0) >= 3);
  let targetSeconds = 45;
  if (input.duration === '15s') targetSeconds = 15;
  else if (input.duration === '30s') targetSeconds = 30;
  else if (input.duration === '60s') targetSeconds = 60;
  else if (input.duration === 'custom') targetSeconds = clamp(input.customDurationSeconds || 45, 10, 180);
  else if (isScript) targetSeconds = clamp(Math.round(words / (lang === 'bn' ? 2.1 : 2.4)), 15, 180);
  return { targetSeconds, sceneCount: clamp(Math.round(targetSeconds / 4), 4, 45), isScript };
}

function extractJson(raw: string): string {
  const t = raw.trim().replace(/^```(?:json)?\s*|\s*```$/gi, '');
  const a = t.indexOf('{'), b = t.lastIndexOf('}');
  return a !== -1 && b > a ? t.slice(a, b + 1) : t;
}

function parseRgb(hex: string): [number, number, number] | null {
  const c = hex.trim().replace('#', '');
  if (/^[0-9a-f]{3}$/i.test(c)) return [parseInt(c[0] + c[0], 16), parseInt(c[1] + c[1], 16), parseInt(c[2] + c[2], 16)];
  if (/^[0-9a-f]{6,8}$/i.test(c)) return [parseInt(c.slice(0, 2), 16), parseInt(c.slice(2, 4), 16), parseInt(c.slice(4, 6), 16)];
  return null;
}

function relLum([r, g, b]: [number, number, number]): number {
  const ch = [r, g, b].map((v) => {
    const s = v / 255;
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  });
  return 0.2126 * ch[0] + 0.7152 * ch[1] + 0.0722 * ch[2];
}

function safeContrastColor(fg: string | undefined, bgHex: string, fallback = '#F8FAFC'): string {
  const candidate = fg || fallback;
  const a = parseRgb(candidate), b = parseRgb(bgHex);
  if (!a || !b) return candidate;
  const la = relLum(a), lb = relLum(b);
  if ((Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05) >= 4.5) return candidate;
  return lb >= 0.35 ? '#111827' : '#FFFFFF';
}

function parseHighlightRuns(text: string, baseColor: string): { text: string; runs?: TextRun[] } {
  if (!text.includes('**')) return { text };
  const parts = text.split(/(\*\*[^*]+\*\*)/g).filter(Boolean);
  if (!parts.length) return { text: text.replace(/\*\*/g, '') };
  const runs: TextRun[] = parts.map((p) =>
    p.startsWith('**') && p.endsWith('**') && p.length > 4
      ? { text: p.slice(2, -2), color: '#F5C451', weight: '800' }
      : { text: p.replace(/\*\*/g, ''), color: baseColor }
  );
  return { text: runs.map((r) => r.text).join(''), runs };
}

function findLayerBackdropHex(layer: SceneLayer, shapes: SceneLayer[], sceneBgHex: string): string {
  for (let i = shapes.length - 1; i >= 0; i--) {
    const s = shapes[i];
    if (s.fill && s.w && s.h && Math.abs(layer.x - s.x) <= s.w * 0.55 && Math.abs(layer.y - s.y) <= s.h * 0.55) return s.fill;
  }
  return sceneBgHex;
}

function applyContrastGuard(scene: SceneItem): SceneItem {
  const bgColors = scene.background?.colors?.length ? scene.background.colors : DEFAULT_BG_COLORS;
  const sceneBgHex = bgColors[0] || '#0B0B10';
  const shapes = scene.layers.filter((l) => l.type === 'shape' && l.fill);
  const layers = scene.layers.map((layer) => {
    if (layer.type !== 'text') return layer;
    const backdrop = findLayerBackdropHex(layer, shapes, sceneBgHex);
    const fixedColor = safeContrastColor(layer.color, backdrop);
    const parsed = layer.text && !layer.runs?.length ? parseHighlightRuns(layer.text, fixedColor) : null;
    const runs = (parsed?.runs ?? layer.runs)?.map((r) => ({ ...r, color: safeContrastColor(r.color ?? fixedColor, r.bg ?? backdrop, fixedColor) }));
    return { ...layer, text: parsed ? parsed.text : layer.text, color: fixedColor, ...(runs?.length ? { runs } : {}) };
  });
  return {
    ...scene,
    background: {
      type: scene.background?.type || 'gradient',
      colors: bgColors.length >= 2 || scene.background?.type === 'solid' ? bgColors : DEFAULT_BG_COLORS,
      angle: scene.background?.angle ?? 135,
      vignette: scene.background?.vignette ?? true,
    },
    layers,
  };
}

function checkBlankOrWhiteFrame(doc: SceneDocument, scene: SceneItem): boolean {
  const dims = getDimensionsForAspect(doc.meta.aspect, '480p');
  const scale = 180 / Math.min(dims.width, dims.height);
  const w = Math.max(90, Math.round(dims.width * scale)), h = Math.max(90, Math.round(dims.height * scale));
  const canvas = typeof OffscreenCanvas !== 'undefined'
    ? new OffscreenCanvas(w, h)
    : typeof document !== 'undefined' ? Object.assign(document.createElement('canvas'), { width: w, height: h }) : null;
  const ctx = canvas?.getContext('2d') as CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D | null | undefined;
  if (!ctx) return false;
  const singleDoc: SceneDocument = { ...doc, meta: { ...doc.meta, width: w, height: h, totalDuration: scene.duration }, scenes: [scene] };
  renderFrame(ctx, singleDoc, Math.min(scene.duration - 0.05, scene.duration / 2), w, h, { cache: createRendererCache(), lowEndMode: true });
  const data = ctx.getImageData(0, 0, w, h).data;
  let nearWhite = 0, sumLum = 0, sumLumSq = 0;
  for (let i = 0; i < data.length; i += 4) {
    const r = data[i], g = data[i + 1], b = data[i + 2];
    if (r > 240 && g > 240 && b > 240) nearWhite++;
    const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
    sumLum += lum;
    sumLumSq += lum * lum;
  }
  const total = w * h, mean = sumLum / total;
  return nearWhite / total > 0.97 || Math.sqrt(Math.max(0, sumLumSq / total - mean * mean)) < 2.2;
}

function guardScene(doc: SceneDocument, scene: SceneItem, index: number): SceneItem {
  const contrasted = applyContrastGuard(scene);
  if (!checkBlankOrWhiteFrame(doc, contrasted)) return contrasted;
  console.warn('[JEXRA] blank scene fixed', index);
  const hasText = contrasted.layers.some((l) => l.type === 'text' && (l.text || l.runs?.length));
  const layers: SceneLayer[] = hasText
    ? contrasted.layers.map((l) => (l.type === 'text' ? { ...l, color: '#F8FAFC', opacity: 1 } : l))
    : [{
        id: `scene_${index + 1}_text_1`, type: 'text', text: contrasted.narration || `Scene ${index + 1}`,
        x: 0.5, y: 0.5, maxWidth: 0.82, fontSize: 54, fontWeight: '700', color: '#F8FAFC',
        align: 'center', anchor: 'center', start: 0, end: contrasted.duration,
        animations: [{ preset: 'fadeIn', start: 0, duration: 0.45, easing: 'easeOut' }],
      }];
  return applyContrastGuard({ ...contrasted, background: { type: 'gradient', colors: DEFAULT_BG_COLORS, angle: 135, vignette: true }, layers });
}

function buildFallbackScenes(text: string, targetSeconds: number, title: string, lang: string): { title: string; scenes: SceneItem[] } {
  const chunks = text.split(/(?<=[.!?।؟])\s+|\n+/).map((s) => s.trim()).filter(Boolean);
  const lines = chunks.length > 0 ? chunks.slice(0, 12) : [title || 'JEXRA Video'];
  const perScene = clamp(Number((targetSeconds / lines.length).toFixed(1)), 3, 8);
  return {
    title: title || 'Untitled Video',
    scenes: lines.map((line, i) => ({
      id: `scene_${i + 1}`, duration: perScene, narration: line,
      background: { type: 'gradient', colors: DEFAULT_BG_COLORS, angle: 135, vignette: true },
      transitionOut: { type: 'fade', duration: 0.4 },
      layers: [{
        id: `scene_${i + 1}_txt`, type: 'text', text: line.slice(0, 140), x: 0.5, y: 0.5, maxWidth: 0.82,
        fontSize: lang === 'bn' ? 46 : 52, fontWeight: '700', color: '#F8FAFC', align: 'center', anchor: 'center',
        start: 0, end: perScene, animations: [{ preset: 'slideUp', start: 0, duration: 0.45, easing: 'easeOut' }],
      }],
    })),
  };
}

function coerceSceneItem(raw: Record<string, unknown>, idx: number): SceneItem {
  const dur = clamp(Number(raw.duration) || 4, 2, 20);
  const rawBg = (raw.background && typeof raw.background === 'object' ? raw.background : {}) as Record<string, unknown>;
  const colors = Array.isArray(rawBg.colors) && rawBg.colors.length > 0 ? rawBg.colors.map(String) : DEFAULT_BG_COLORS;
  const rawLayers = Array.isArray(raw.layers) ? raw.layers : [];
  const layers = rawLayers.map((l, li) => {
    const o = (l && typeof l === 'object' ? l : {}) as Record<string, unknown>;
    return {
      id: typeof o.id === 'string' && o.id ? o.id : `s${idx + 1}_l${li + 1}`,
      type: o.type === 'shape' || o.type === 'icon' || o.type === 'text' ? o.type : 'text',
      text: typeof o.text === 'string' ? o.text : undefined, fontSize: typeof o.fontSize === 'number' ? o.fontSize : 50,
      fontWeight: typeof o.fontWeight === 'string' || typeof o.fontWeight === 'number' ? o.fontWeight : '700',
      color: typeof o.color === 'string' ? o.color : '#F8FAFC',
      align: o.align === 'left' || o.align === 'right' || o.align === 'center' ? o.align : 'center',
      maxWidth: typeof o.maxWidth === 'number' ? o.maxWidth : 0.84,
      shape: o.shape === 'rect' || o.shape === 'roundRect' || o.shape === 'circle' ? o.shape : undefined,
      w: typeof o.w === 'number' ? o.w : undefined, h: typeof o.h === 'number' ? o.h : undefined,
      fill: typeof o.fill === 'string' ? o.fill : undefined, stroke: typeof o.stroke === 'string' ? o.stroke : undefined,
      radius: typeof o.radius === 'number' ? o.radius : undefined, name: typeof o.name === 'string' ? o.name : undefined,
      size: typeof o.size === 'number' ? o.size : undefined, x: typeof o.x === 'number' ? o.x : 0.5, y: typeof o.y === 'number' ? o.y : 0.5,
      anchor: 'center' as const, start: typeof o.start === 'number' ? o.start : 0, end: typeof o.end === 'number' ? o.end : dur,
      animations: Array.isArray(o.animations) && o.animations.length > 0 ? o.animations : [{ preset: 'fadeIn', start: 0, duration: 0.45, easing: 'easeOut' }],
    };
  });
  return SceneItemSchema.parse({
    id: typeof raw.id === 'string' && raw.id ? raw.id : `scene_${idx + 1}`, duration: dur,
    narration: typeof raw.narration === 'string' ? raw.narration : '',
    background: { type: rawBg.type === 'solid' ? 'solid' : 'gradient', colors, angle: 135, vignette: true },
    transitionOut: { type: 'fade', duration: 0.4 },
    layers: layers.length > 0 ? layers : buildFallbackScenes('Scene', dur, 'Scene', 'en').scenes[0].layers,
  });
}

function buildPrompt(sourceText: string, aspect: AspectRatio, lang: string, sceneCount: number, targetSeconds: number, isScript: boolean): string {
  const sec = Number((targetSeconds / sceneCount).toFixed(1));
  return `Create a ${aspect} motion-graphics video JSON for JEXRA in language "${lang}".
Generate EXACTLY ${sceneCount} scenes (~${sec}s each, total ~${targetSeconds}s).
Rules:
- Dark high-contrast design: backgrounds like ["#0B0B10","#16161D"] or ["#0F172A","#1E293B"], bright text "#F8FAFC" or "#FFFFFF", accents "#F5C451" / "#60A5FA".
- Large readable text (fontSize 42-88), short punchy lines (max 8-10 words), **double asterisks** around 1-2 key words.
- Strong opening hook on scene 1, clear closing takeaway on the last scene.
- ${isScript ? 'Keep the user script wording intact across scenes.' : 'Turn the idea into a clear visual story.'}
- Allowed layer types: "text", "shape" (rect/roundRect/circle), "icon" (spark, flame, clock, chart, check, star, rocket, shield, arrow-right, bolt, target, lightbulb).
- Normalized x/y in 0..1 (keep text x in 0.14..0.86, y in 0.18..0.82).
- Allowed animation presets: fadeIn, slideUp, slideLeft, zoomIn, popIn, bounceIn, typewriter, wordByWord, highlightSweep, float, pulse.
Return ONLY valid JSON: {"title":"string","scenes":[{"duration":${sec},"background":{"type":"gradient","colors":["#0B0B10","#16161D"]},"narration":"string","layers":[{"id":"l1","type":"text","text":"Hook **headline**","fontSize":64,"fontWeight":"800","color":"#F8FAFC","x":0.5,"y":0.5,"maxWidth":0.82,"align":"center","start":0,"animations":[{"preset":"slideUp","start":0,"duration":0.45,"easing":"easeOut"}]}]}]}

User brief:
${sourceText.slice(0, 6000)}`;
}

export async function generateVideoProject(
  input: GenerateVideoInput
): Promise<{ sceneDoc: SceneDocument; plan: VideoPlan; modelUsed: string }> {
  const sourceText = [input.title, input.mode === 'script' ? input.scriptText : input.promptText, input.uploadedTextContent].filter(Boolean).join('\n').trim() || 'JEXRA Video';
  const lang = detectLanguage(sourceText);
  const { targetSeconds, sceneCount, isScript } = resolveTiming(input, sourceText, lang);
  const { width, height } = getDimensionsForAspect(input.aspect, input.resolution);
  input.onProgress?.({ stage: 'plan', message: 'Analysing your brief...', percent: 10 });

  let title = input.title.trim() || 'Untitled Video', scenes: SceneItem[] | null = null, modelUsed = input.model || 'gemini';
  try {
    input.onProgress?.({ stage: 'scenes', message: `Building ${sceneCount} scenes...`, percent: 35, totalScenes: sceneCount });
    const res = await callGemini(buildPrompt(sourceText, input.aspect, lang, sceneCount, targetSeconds, isScript), {
      model: input.model, maxOutputTokens: clamp(sceneCount * 260 + 600, 1200, 8192),
      responseMimeType: 'application/json', temperature: 0.65, signal: input.signal,
    });
    modelUsed = res.modelUsed;
    input.onProgress?.({ stage: 'scenes', message: 'Validating scenes...', percent: 72, totalScenes: sceneCount, modelUsed });
    const parsed = JSON.parse(extractJson(res.text)) as { title?: string; scenes?: Record<string, unknown>[] };
    if (typeof parsed.title === 'string' && parsed.title.trim()) title = parsed.title.trim();
    if (Array.isArray(parsed.scenes) && parsed.scenes.length > 0) scenes = parsed.scenes.map((s, idx) => coerceSceneItem(s, idx));
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') throw err;
    console.warn('[JEXRA] Gemini generation fell back to local layout:', err);
  }

  if (!scenes || scenes.length === 0) {
    const fb = buildFallbackScenes(sourceText, targetSeconds, title, lang);
    title = fb.title; scenes = fb.scenes; modelUsed = 'local-fallback';
    input.onToast?.({ type: 'warning', title: 'Used a simple layout' });
  }

  input.onProgress?.({ stage: 'preview', message: 'Checking visual contrast...', percent: 88, totalScenes: scenes.length, modelUsed });
  const rawDoc = SceneDocumentSchema.parse({
    meta: { title, aspect: input.aspect, width, height, fps: 30, totalDuration: scenes.reduce((a, s) => a + s.duration, 0), language: lang, palette: DEFAULT_PALETTE, fontFamily: fontForLanguage(lang) },
    scenes,
  });
  const normalized = normalizeAndClampSceneDocument(rawDoc, input.aspect, input.resolution);
  const guardedScenes = normalized.scenes.map((s, idx) => guardScene(normalized, s, idx));
  const sceneDoc: SceneDocument = {
    ...normalized,
    meta: { ...normalized.meta, totalDuration: Number(guardedScenes.reduce((a, s) => a + s.duration, 0).toFixed(2)) },
    scenes: guardedScenes,
  };
  input.onProgress?.({ stage: 'preview', message: 'Ready!', percent: 100, totalScenes: sceneDoc.scenes.length, modelUsed });
  return { sceneDoc, plan: { title: sceneDoc.meta.title, language: lang, targetDuration: sceneDoc.meta.totalDuration, sceneCount: sceneDoc.scenes.length }, modelUsed };
}

export async function regenerateSingleScene(params: {
  sceneDoc: SceneDocument; sceneIndex: number; uploadedImageId?: string; model?: string; signal?: AbortSignal;
}): Promise<{ scene: SceneItem; modelUsed: string }> {
  const { sceneDoc, sceneIndex } = params;
  const target = sceneDoc.scenes[sceneIndex];
  if (!target) throw new Error('Target scene not found.');
  const prompt = `Regenerate scene ${sceneIndex + 1} of ${sceneDoc.scenes.length} for "${sceneDoc.meta.title}" (${sceneDoc.meta.aspect}, lang="${sceneDoc.meta.language}").
Keep duration ~${target.duration}s. Dark high-contrast palette (bg ["#0B0B10","#16161D"], text "#F8FAFC", accent "#F5C451").
Current narration: ${target.narration || '(none)'}
Return ONLY one valid Scene JSON object with duration, background, narration, and text/shape/icon layers.`;
  try {
    const res = await callGemini(prompt, { model: params.model, maxOutputTokens: 2048, responseMimeType: 'application/json', signal: params.signal });
    const raw = JSON.parse(extractJson(res.text)) as Record<string, unknown>;
    return { scene: guardScene(sceneDoc, normalizeAndClampScene(coerceSceneItem(raw, sceneIndex), sceneDoc.meta.palette, sceneIndex), sceneIndex), modelUsed: res.modelUsed };
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') throw err;
    const fb = buildFallbackScenes(target.narration || sceneDoc.meta.title, target.duration, sceneDoc.meta.title, sceneDoc.meta.language).scenes[0];
    return { scene: guardScene(sceneDoc, normalizeAndClampScene(fb, sceneDoc.meta.palette, sceneIndex), sceneIndex), modelUsed: 'local-fallback' };
  }
}
