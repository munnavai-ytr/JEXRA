import { DetectedLanguage, InputAnalysis } from '@/lib/engine/analysis';
import { getWpsForLanguage } from '@/lib/engine/wordBudget';
import { buildBrain } from '@/lib/engine/brain/modules';
import { guardAndRepairBlueprint } from '@/lib/engine/contentGuard';
import { getLabels, normalizeLabelLang } from '@/lib/engine/labels';
import { compileShotToScene } from '@/lib/engine/layout';
import { EngineLook } from '@/lib/engine/looks';
import { ensureSceneMotionLanguage } from '@/lib/engine/motionUtils';
import { runQualityPass } from '@/lib/engine/quality';
import { normalizeSceneKind } from '@/lib/engine/sceneKinds';
import { ArtElement, BlueprintShot } from '@/lib/engine/types';
import { LlmContentPart, LlmProvider } from '@/lib/llm/provider';
import {
  computeReviewCritiqueMaxOutputTokens,
  computeReviewRewriteMaxOutputTokens,
  extractJsonErrorPosition,
} from '@/lib/engine/planTokenBudget';
import type { GeminiModel } from '@/lib/types';
import { getDimensionsForAspect, SceneDocument, SceneItem } from '@/lib/sceneSchema';
import { createRendererCache, renderFrame } from '@/src/lib/renderer';
import { sanitizeBlueprintShot } from './blueprint';
import {
  extractJsonObjectText,
  GlobalDeadline,
  ReportAccumulator,
  resolveProvider,
} from './reliableGemini';

export interface ContactSheetSpec {
  sheetIndex: number;
  cols: number;
  rows: number;
  shotIndices: number[];
}

export interface RenderedContactSheet extends ContactSheetSpec {
  width: number;
  height: number;
  base64: string;
}

interface ReviewCritiqueItem {
  n?: number;
  shot?: number;
  ok?: boolean;
  issue?: string;
  note?: string;
}

const MAX_FRAMES_PER_SHEET = 12;
const MAX_SHEETS = 2;
const CONTACT_SHEET_COLS = 4;
const MAX_FLAGGED_REWRITES = 4;

/**
 * Pure layout calculator for packing rendered shot frames into <=2 contact sheets
 * of 4 columns x up to 3 rows (max 12 frames per sheet, max 24 shots total).
 */
export function packContactSheetLayout(shotCount: number): ContactSheetSpec[] {
  const capped = Math.max(0, Math.min(shotCount, MAX_FRAMES_PER_SHEET * MAX_SHEETS));
  if (capped === 0) return [];

  const sheets: ContactSheetSpec[] = [];
  for (let start = 0, sheetIndex = 0; start < capped && sheetIndex < MAX_SHEETS; sheetIndex++) {
    const end = Math.min(capped, start + MAX_FRAMES_PER_SHEET);
    const shotIndices: number[] = [];
    for (let i = start; i < end; i++) shotIndices.push(i);
    const cols = Math.min(CONTACT_SHEET_COLS, Math.max(1, shotIndices.length));
    const rows = Math.ceil(shotIndices.length / cols);
    sheets.push({
      sheetIndex,
      cols,
      rows,
      shotIndices,
    });
    start = end;
  }
  return sheets;
}

function makeScratchCanvas(
  w: number,
  h: number
): HTMLCanvasElement | OffscreenCanvas | null {
  if (typeof OffscreenCanvas !== 'undefined') {
    return new OffscreenCanvas(w, h);
  }
  if (typeof document !== 'undefined') {
    return Object.assign(document.createElement('canvas'), { width: w, height: h });
  }
  return null;
}

async function canvasToJpegBase64(
  canvas: HTMLCanvasElement | OffscreenCanvas,
  quality = 0.7
): Promise<string | null> {
  if ('toDataURL' in canvas && typeof canvas.toDataURL === 'function') {
    const url = canvas.toDataURL('image/jpeg', quality);
    const idx = url.indexOf(',');
    return idx >= 0 ? url.slice(idx + 1) : null;
  }
  if ('convertToBlob' in canvas && typeof canvas.convertToBlob === 'function') {
    const blob = await canvas.convertToBlob({ type: 'image/jpeg', quality });
    const buf = await blob.arrayBuffer();
    const bytes = new Uint8Array(buf);
    let bin = '';
    for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
    return btoa(bin);
  }
  return null;
}

/**
 * Renders 1 representative frame per shot (~256px short side) into 4-column JPEG
 * contact sheets with crisp corner shot numbers. Max 12 frames/sheet, max 2 sheets.
 */
export async function buildContactSheets(
  sceneDoc: SceneDocument,
  options?: { shortSide?: number; jpegQuality?: number }
): Promise<RenderedContactSheet[]> {
  const shortSide = options?.shortSide ?? 256;
  const jpegQuality = options?.jpegQuality ?? 0.7;
  const specs = packContactSheetLayout(sceneDoc.scenes.length);
  if (specs.length === 0) return [];

  const dims = getDimensionsForAspect(sceneDoc.meta.aspect, '480p');
  const scale = shortSide / Math.min(dims.width, dims.height);
  const cellW = Math.max(128, Math.round(dims.width * scale));
  const cellH = Math.max(128, Math.round(dims.height * scale));

  const cellCanvas = makeScratchCanvas(cellW, cellH);
  const cellCtx = cellCanvas?.getContext('2d') as
    | CanvasRenderingContext2D
    | OffscreenCanvasRenderingContext2D
    | null
    | undefined;
  if (!cellCanvas || !cellCtx) return [];

  const cache = createRendererCache();
  const sheets: RenderedContactSheet[] = [];

  for (const spec of specs) {
    const sheetW = spec.cols * cellW;
    const sheetH = spec.rows * cellH;
    const sheetCanvas = makeScratchCanvas(sheetW, sheetH);
    const sheetCtx = sheetCanvas?.getContext('2d') as
      | CanvasRenderingContext2D
      | OffscreenCanvasRenderingContext2D
      | null
      | undefined;
    if (!sheetCanvas || !sheetCtx) continue;

    sheetCtx.fillStyle = '#09090B';
    sheetCtx.fillRect(0, 0, sheetW, sheetH);

    for (let k = 0; k < spec.shotIndices.length; k++) {
      const idx = spec.shotIndices[k];
      const scene = sceneDoc.scenes[idx];
      if (!scene) continue;

      const sampleTime = Math.min(
        scene.duration * 0.72,
        Math.max(0.25, scene.duration - 0.1)
      );
      const singleDoc: SceneDocument = {
        meta: { ...sceneDoc.meta, width: cellW, height: cellH, totalDuration: scene.duration },
        scenes: [{ ...scene, transitionOut: { type: 'none', duration: 0 } }],
      };
      renderFrame(cellCtx, singleDoc, sampleTime, cellW, cellH, {
        cache,
        lowEndMode: true,
      });

      const col = k % spec.cols;
      const row = Math.floor(k / spec.cols);
      const ox = col * cellW;
      const oy = row * cellH;

      sheetCtx.drawImage(cellCanvas as CanvasImageSource, ox, oy, cellW, cellH);

      // Subtle 1px divider border around each cell
      sheetCtx.strokeStyle = 'rgba(255,255,255,0.22)';
      sheetCtx.lineWidth = 2;
      sheetCtx.strokeRect(ox + 1, oy + 1, cellW - 2, cellH - 2);

      // Corner number badge
      const badgeSize = Math.max(24, Math.round(Math.min(cellW, cellH) * 0.12));
      sheetCtx.fillStyle = 'rgba(0,0,0,0.82)';
      sheetCtx.fillRect(ox + 6, oy + 6, badgeSize + 10, badgeSize);
      sheetCtx.fillStyle = '#F8FAFC';
      sheetCtx.font = `700 ${Math.round(badgeSize * 0.62)}px Inter, sans-serif`;
      sheetCtx.textAlign = 'center';
      sheetCtx.textBaseline = 'middle';
      sheetCtx.fillText(String(idx + 1), ox + 6 + (badgeSize + 10) / 2, oy + 6 + badgeSize / 2);
    }

    const base64 = await canvasToJpegBase64(sheetCanvas, jpegQuality);
    if (base64) {
      sheets.push({
        ...spec,
        width: sheetW,
        height: sheetH,
        base64,
      });
    }
  }

  return sheets;
}

function parseCritiqueItemsStrict(rawText: string): {
  items: ReviewCritiqueItem[];
  parseFailed: boolean;
  jsonErrorPosition?: number;
  error?: string;
} {
  const clean = extractJsonObjectText(rawText);
  try {
    const parsed = JSON.parse(clean) as unknown;
    if (Array.isArray(parsed)) return { items: parsed as ReviewCritiqueItem[], parseFailed: false };
    if (parsed && typeof parsed === 'object') {
      const obj = parsed as Record<string, unknown>;
      if (Array.isArray(obj.shots)) return { items: obj.shots as ReviewCritiqueItem[], parseFailed: false };
      if (Array.isArray(obj.items)) return { items: obj.items as ReviewCritiqueItem[], parseFailed: false };
      if (Array.isArray(obj.reviews)) return { items: obj.reviews as ReviewCritiqueItem[], parseFailed: false };
    }
    return { items: [], parseFailed: true, error: 'Critique JSON missing expected array' };
  } catch (err) {
    const error = err instanceof Error ? err.message : String(err);
    return {
      items: [],
      parseFailed: true,
      jsonErrorPosition: extractJsonErrorPosition(error),
      error,
    };
  }
}

function parseRewriteItemsStrict(rawText: string): {
  items: Array<{ index?: number; n?: number; k?: unknown; say?: unknown; tree?: unknown; fx?: unknown }>;
  parseFailed: boolean;
  jsonErrorPosition?: number;
  error?: string;
} {
  const clean = extractJsonObjectText(rawText);
  try {
    const parsed = JSON.parse(clean) as unknown;
    if (Array.isArray(parsed)) return { items: parsed, parseFailed: false };
    if (parsed && typeof parsed === 'object') {
      const obj = parsed as Record<string, unknown>;
      if (Array.isArray(obj.shots)) return { items: obj.shots, parseFailed: false };
      if (Array.isArray(obj.rewritten)) return { items: obj.rewritten, parseFailed: false };
    }
    return { items: [], parseFailed: true, error: 'Rewrite JSON missing expected shots array' };
  } catch (err) {
    const error = err instanceof Error ? err.message : String(err);
    return {
      items: [],
      parseFailed: true,
      jsonErrorPosition: extractJsonErrorPosition(error),
      error,
    };
  }
}

function buildReviewAnalysis(sceneDoc: SceneDocument): InputAnalysis {
  const lang = normalizeLabelLang(sceneDoc.meta.language) as DetectedLanguage;
  const sourceText = [
    sceneDoc.meta.title,
    ...sceneDoc.scenes.map((s) => s.narration || ''),
  ]
    .filter(Boolean)
    .join('\n');
  return {
    language: lang,
    sourceText,
    wordCount: sourceText.split(/\s+/).filter(Boolean).length,
    isScript: sceneDoc.scenes.length > 6,
    narrationSeconds: sceneDoc.meta.totalDuration || 30,
    targetSeconds: sceneDoc.meta.totalDuration || 30,
    shotCount: sceneDoc.scenes.length,
    wordsPerSecond: getWpsForLanguage(lang),
    hasNumbers: /\d/.test(sourceText),
    isHowTo: /how to|step|কিভাবে|ধাপ/i.test(sourceText),
  };
}

/**
 * "Best" quality visual review:
 *   1) Verifies provider vision support.
 *   2) Builds <= 2 contact sheets (1 frame/shot @ ~256px short side, 4 cols, <=12/sheet, JPEG 0.7).
 *   3) Sends ONE vision critique call returning compact per-shot pass/fail + reason.
 *   4) Sends ONE batched rewrite call (<= 4 flagged shots), recompiles only touched shots,
 *      and runs quality pass once (no second vision loop).
 */
export async function reviewRenderedVideoWithAi(params: {
  sceneDoc: SceneDocument;
  shots: BlueprintShot[];
  look: EngineLook;
  artMap?: Map<string, ArtElement[]>;
  model?: string;
  availableModels?: GeminiModel[];
  signal?: AbortSignal;
  report?: ReportAccumulator;
  provider?: LlmProvider;
  deadline?: GlobalDeadline;
}): Promise<SceneDocument> {
  const { sceneDoc, shots, look } = params;
  const startReviewAt = Date.now();

  try {
    if (sceneDoc.scenes.length === 0) return sceneDoc;

    const provider = resolveProvider(params.provider);
    if (!provider.capabilities.vision) {
      if (params.report) {
        params.report.reviewSkippedReason = `Vision review skipped: provider "${provider.name}" has no vision capability.`;
      }
      return sceneDoc;
    }

    const sheets = await buildContactSheets(sceneDoc);
    if (sheets.length === 0) {
      if (params.report) {
        params.report.reviewSkippedReason = 'Vision review skipped: contact sheet rendering unavailable.';
      }
      return sceneDoc;
    }

    const totalInspected = sheets.reduce((acc, s) => acc + s.shotIndices.length, 0);
    const lang = normalizeLabelLang(sceneDoc.meta.language);
    const labels = getLabels(lang);

    const critiqueParts: LlmContentPart[] = [
      ...sheets.map((s) => ({
        inlineData: { mimeType: 'image/jpeg', data: s.base64 },
      })),
      {
        text: [
          `Inspect the ${totalInspected} numbered video frames in ${sheets.length} contact sheet(s) for title "${sceneDoc.meta.title}" (language: ${lang}).`,
          `Check strictly for: clipped/overlapping text, unreadable contrast, canned placeholders ("Key Point", "Step 1"), wrong language script, weak empty visuals, or awkward hierarchy.`,
          `Return ONLY compact JSON array (one entry per inspected shot 1..${totalInspected}):`,
          `[{"n":1,"ok":true},{"n":2,"ok":false,"issue":"short defect","note":"concrete fix"}]`,
          `Only mark "ok":false for shots with real visual or text defects.`,
        ].join('\n'),
      },
    ];

    const critiqueCap = computeReviewCritiqueMaxOutputTokens({
      shotCount: totalInspected,
      modelId: params.model,
      availableModels: params.availableModels,
    });
    const cStart = Date.now();
    const critiqueRes = await provider.generate({
      prompt: 'Inspect video contact sheet frames.',
      model: params.model,
      parts: critiqueParts,
      maxOutputTokens: critiqueCap,
      temperature: 0.2,
      thinking: 'off',
      responseMimeType: 'application/json',
      suppressToast: true,
      signal: params.signal,
    });
    params.report?.recordCall(
      critiqueRes,
      'review_critique',
      cStart,
      false,
      'Visual review',
      critiqueCap
    );
    if (params.report) {
      params.report.reviewTokens +=
        critiqueRes.usage.total ||
        critiqueRes.usage.prompt + critiqueRes.usage.output + critiqueRes.usage.thoughts;
    }

    let critiqueParsed = parseCritiqueItemsStrict(critiqueRes.text);
    if (
      (critiqueRes.finishReason === 'MAX_TOKENS' || critiqueParsed.parseFailed) &&
      !params.deadline?.isExpired(4000)
    ) {
      params.report?.markLastTimelineItemParseFailure({
        jsonErrorPosition: critiqueParsed.jsonErrorPosition,
        responseFailureKind:
          critiqueRes.finishReason === 'MAX_TOKENS' ? 'truncated' : 'invalid_json',
        error: critiqueParsed.error,
      });
      const critiqueRetryCap = computeReviewCritiqueMaxOutputTokens({
        shotCount: totalInspected,
        modelId: critiqueRes.modelUsed || params.model,
        availableModels: params.availableModels,
        retry: true,
      });
      const cRetryStart = Date.now();
      const critiqueRetryRes = await provider.generate({
        prompt:
          'Inspect video contact sheet frames. Keep every issue and note concise (<= 6 words) and return ONLY compact valid JSON.',
        model: critiqueRes.modelUsed || params.model,
        parts: critiqueParts,
        maxOutputTokens: critiqueRetryCap,
        temperature: 0.1,
        thinking: 'off',
        responseMimeType: 'application/json',
        suppressToast: true,
        backupEnabled: false,
        signal: params.signal,
      });
      params.report?.recordCall(
        critiqueRetryRes,
        'review_critique_retry',
        cRetryStart,
        false,
        'Visual review',
        critiqueRetryCap
      );
      if (params.report) {
        params.report.reviewTokens +=
          critiqueRetryRes.usage.total ||
          critiqueRetryRes.usage.prompt +
            critiqueRetryRes.usage.output +
            critiqueRetryRes.usage.thoughts;
      }
      const retryParsed = parseCritiqueItemsStrict(critiqueRetryRes.text);
      if (!retryParsed.parseFailed || retryParsed.items.length > 0) {
        critiqueParsed = retryParsed;
      }
    }

    const items = critiqueParsed.items;
    const flagged = items
      .filter((item) => item && item.ok === false)
      .map((item) => {
        const shotNum = Number(item.n ?? item.shot);
        const idx = shotNum - 1;
        return {
          idx,
          n: shotNum,
          issue: (item.issue || 'visual/text defect').trim(),
          note: (item.note || 'improve layout and clarity').trim(),
        };
      })
      .filter((f) => Number.isInteger(f.idx) && f.idx >= 0 && f.idx < sceneDoc.scenes.length)
      .slice(0, MAX_FLAGGED_REWRITES);

    if (flagged.length === 0) {
      return sceneDoc;
    }

    if (params.deadline?.isExpired(2500)) {
      params.report?.addWarning('Best review critique completed; skipped rewrite due to deadline.');
      return sceneDoc;
    }

    const updatedShots = [...shots];
    const updatedScenes: SceneItem[] = [...sceneDoc.scenes];
    const analysis = buildReviewAnalysis(sceneDoc);
    const brain = buildBrain(analysis, { mode: 'rewrite' });

    const rewriteRequestItems = flagged.map((f) => {
      const existingShot = updatedShots[f.idx];
      const scene = updatedScenes[f.idx];
      return {
        index: f.idx,
        n: f.n,
        k: existingShot?.k ?? normalizeSceneKind(scene.kind),
        say: existingShot?.say ?? scene.narration ?? sceneDoc.meta.title,
        issue: f.issue,
        note: f.note,
        tree: existingShot?.tree ?? scene.tree,
      };
    });

    const rewritePrompt = [
      `REWRITE ONLY THESE ${rewriteRequestItems.length} FLAGGED SHOTS for "${sceneDoc.meta.title}" in language "${lang}".`,
      `Address every "issue" and "note". Keep strong hero visual contrast and target-language copy.`,
      `Return ONLY JSON: {"shots":[{"index":0,"k":"...","say":"...","slots":{...}}]} (or "tree" for ui-demo/free).`,
      JSON.stringify(rewriteRequestItems),
    ].join('\n');
    const rewriteCap = computeReviewRewriteMaxOutputTokens({
      flaggedCount: rewriteRequestItems.length,
      modelId: params.model,
      availableModels: params.availableModels,
    });
    const rStart = Date.now();
    const rewriteRes = await provider.generate({
      systemInstruction: brain.systemInstruction,
      prompt: rewritePrompt,
      model: params.model,
      maxOutputTokens: rewriteCap,
      temperature: 0.3,
      thinking: 'off',
      responseMimeType: 'application/json',
      suppressToast: true,
      signal: params.signal,
    });
    params.report?.recordCall(
      rewriteRes,
      'review_rewrite',
      rStart,
      false,
      'Visual review',
      rewriteCap
    );
    if (params.report) {
      params.report.reviewTokens +=
        rewriteRes.usage.total ||
        rewriteRes.usage.prompt + rewriteRes.usage.output + rewriteRes.usage.thoughts;
    }

    let rewriteParsed = parseRewriteItemsStrict(rewriteRes.text);
    if (
      (rewriteRes.finishReason === 'MAX_TOKENS' || rewriteParsed.parseFailed) &&
      !params.deadline?.isExpired(4000)
    ) {
      params.report?.markLastTimelineItemParseFailure({
        jsonErrorPosition: rewriteParsed.jsonErrorPosition,
        responseFailureKind:
          rewriteRes.finishReason === 'MAX_TOKENS' ? 'truncated' : 'invalid_json',
        error: rewriteParsed.error,
      });
      const rewriteRetryCap = computeReviewRewriteMaxOutputTokens({
        flaggedCount: rewriteRequestItems.length,
        modelId: rewriteRes.modelUsed || params.model,
        availableModels: params.availableModels,
        retry: true,
      });
      const rRetryStart = Date.now();
      const rewriteRetryRes = await provider.generate({
        systemInstruction: brain.systemInstruction,
        prompt: `${rewritePrompt}\n\nIMPORTANT: Keep text slots concise and return ONLY compact valid JSON.`,
        model: rewriteRes.modelUsed || params.model,
        maxOutputTokens: rewriteRetryCap,
        temperature: 0.2,
        thinking: 'off',
        responseMimeType: 'application/json',
        suppressToast: true,
        backupEnabled: false,
        signal: params.signal,
      });
      params.report?.recordCall(
        rewriteRetryRes,
        'review_rewrite_retry',
        rRetryStart,
        false,
        'Visual review',
        rewriteRetryCap
      );
      if (params.report) {
        params.report.reviewTokens +=
          rewriteRetryRes.usage.total ||
          rewriteRetryRes.usage.prompt +
            rewriteRetryRes.usage.output +
            rewriteRetryRes.usage.thoughts;
      }
      const retryParsed = parseRewriteItemsStrict(rewriteRetryRes.text);
      if (!retryParsed.parseFailed || retryParsed.items.length > 0) {
        rewriteParsed = retryParsed;
      }
    }

    const rewritten = rewriteParsed.items;
    const touchedIndices = new Set<number>();

    for (let i = 0; i < rewritten.length; i++) {
      const cand = rewritten[i];
      const idx =
        typeof cand.index === 'number' && cand.index >= 0 && cand.index < updatedScenes.length
          ? cand.index
          : typeof cand.n === 'number' && cand.n >= 1 && cand.n <= updatedScenes.length
            ? cand.n - 1
            : flagged[i]?.idx;
      if (idx === undefined || idx < 0 || idx >= updatedScenes.length) continue;

      const prevScene = updatedScenes[idx];
      const fallbackSay =
        updatedShots[idx]?.say || prevScene.narration || sceneDoc.meta.title || labels.keyIdea;
      const sanitized = sanitizeBlueprintShot(cand, fallbackSay, look.id, lang);

      // Run 0-token local content guard pass on the rewritten shot
      const localGuarded = await guardAndRepairBlueprint({
        blueprint: {
          t: sceneDoc.meta.title,
          lang,
          look: look.id,
          shots: [sanitized],
        },
        analysis,
        report: undefined,
      });
      const cleanShot = localGuarded.blueprint.shots[0] || sanitized;
      const compiled = compileShotToScene(cleanShot, idx, {
        look,
        aspect: sceneDoc.meta.aspect,
        width: sceneDoc.meta.width,
        height: sceneDoc.meta.height,
        language: lang,
        duration: prevScene.duration,
        artMap: params.artMap,
      });
      const normalized = ensureSceneMotionLanguage(
        compiled.scene,
        cleanShot.k,
        idx,
        prevScene.transitionOut
      );

      updatedShots[idx] = cleanShot;
      updatedScenes[idx] = {
        ...normalized,
        transitionOut: prevScene.transitionOut,
        camera: prevScene.camera,
      };
      touchedIndices.add(idx);
    }

    if (touchedIndices.size === 0) return sceneDoc;

    // Run quality pass once (no second vision loop)
    const quality = await runQualityPass({
      shots: updatedShots,
      scenes: updatedScenes,
      meta: sceneDoc.meta,
      look,
      aspect: sceneDoc.meta.aspect,
      width: sceneDoc.meta.width,
      height: sceneDoc.meta.height,
      language: lang,
      artMap: params.artMap,
      usedComponents: {},
    });
    if (params.report) {
      params.report.qualityFixes += quality.qualityFixes;
      params.report.staticFixes += quality.staticFixes;
    }

    return {
      ...sceneDoc,
      scenes: quality.scenes,
    };
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') throw err;
    params.report?.recordError(err);
    return sceneDoc;
  } finally {
    if (params.report) {
      params.report.reviewDurationMs += Math.max(0, Date.now() - startReviewAt);
    }
  }
}
