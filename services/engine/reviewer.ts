import { compileShotToScene } from '@/lib/engine/layout';
import { EngineLook } from '@/lib/engine/looks';
import { runQualityPass } from '@/lib/engine/quality';
import { adaptShotKind, normalizeSceneKind } from '@/lib/engine/sceneKinds';
import { ArtElement, BlueprintShot, SceneTreeNode } from '@/lib/engine/types';
import { getDimensionsForAspect, SceneDocument, SceneItem } from '@/lib/sceneSchema';
import { createRendererCache, renderFrame } from '@/src/lib/renderer';
import { callGemini, GeminiContentPart } from '@/services/gemini';
import { extractJsonObjectText, ReportAccumulator } from './reliableGemini';

interface ReviewFeedbackItem {
  shot: number;
  ok: boolean;
  issue?: string;
  fix?: {
    kind?: string;
    shorten?: boolean;
    recolor?: boolean;
    icon?: string;
  };
}

async function canvasToJpegBase64(
  canvas: HTMLCanvasElement | OffscreenCanvas
): Promise<string | null> {
  if ('toDataURL' in canvas && typeof canvas.toDataURL === 'function') {
    const url = canvas.toDataURL('image/jpeg', 0.7);
    const idx = url.indexOf(',');
    return idx >= 0 ? url.slice(idx + 1) : null;
  }
  if ('convertToBlob' in canvas && typeof canvas.convertToBlob === 'function') {
    const blob = await canvas.convertToBlob({ type: 'image/jpeg', quality: 0.7 });
    const buf = await blob.arrayBuffer();
    const bytes = new Uint8Array(buf);
    let bin = '';
    for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
    return btoa(bin);
  }
  return null;
}

function updateIconsInTree(node: SceneTreeNode | undefined, iconName: string): SceneTreeNode | undefined {
  if (!node) return node;
  const next: SceneTreeNode = { ...node };
  if (next.n === 'icon') {
    next.p = { ...(next.p || {}), name: iconName };
  }
  if (Array.isArray(next.c)) {
    next.c = next.c.map((ch) => updateIconsInTree(ch, iconName) || ch);
  }
  return next;
}

export async function reviewRenderedVideoWithAi(params: {
  sceneDoc: SceneDocument;
  shots: BlueprintShot[];
  look: EngineLook;
  artMap?: Map<string, ArtElement[]>;
  model?: string;
  signal?: AbortSignal;
  report?: ReportAccumulator;
}): Promise<SceneDocument> {
  const { sceneDoc, shots, look } = params;
  const frameCount = Math.min(12, sceneDoc.scenes.length);
  if (frameCount === 0) return sceneDoc;

  const dims = getDimensionsForAspect(sceneDoc.meta.aspect, '480p');
  const scale = 320 / Math.min(dims.width, dims.height);
  const w = Math.max(160, Math.round(dims.width * scale));
  const h = Math.max(160, Math.round(dims.height * scale));

  const canvas =
    typeof OffscreenCanvas !== 'undefined'
      ? new OffscreenCanvas(w, h)
      : typeof document !== 'undefined'
        ? Object.assign(document.createElement('canvas'), { width: w, height: h })
        : null;
  const ctx = canvas?.getContext('2d') as
    | CanvasRenderingContext2D
    | OffscreenCanvasRenderingContext2D
    | null
    | undefined;
  if (!canvas || !ctx) return sceneDoc;

  const parts: GeminiContentPart[] = [];
  const cache = createRendererCache();
  for (let i = 0; i < frameCount; i++) {
    const scene = sceneDoc.scenes[i];
    const singleDoc: SceneDocument = {
      meta: { ...sceneDoc.meta, width: w, height: h, totalDuration: scene.duration },
      scenes: [{ ...scene, transitionOut: { type: 'none', duration: 0 } }],
    };
    renderFrame(ctx, singleDoc, Math.min(scene.duration * 0.7, scene.duration - 0.1), w, h, {
      cache,
      lowEndMode: true,
    });
    const b64 = await canvasToJpegBase64(canvas);
    if (b64) {
      parts.push({ inlineData: { mimeType: 'image/jpeg', data: b64 } });
    }
  }

  if (parts.length === 0) return sceneDoc;

  parts.push({
    text: `Inspect these ${parts.length} rendered video frames (shots 1..${parts.length}). Look for clipping, unreadable text, overlap, or mismatched icon.
Return ONLY JSON array: [{"shot":1,"ok":true},{"shot":2,"ok":false,"issue":"short reason","fix":{"kind":"statement","shorten":true,"recolor":false,"icon":"bulb"}}].
Only flag shots that genuinely need a fix.`,
  });

  try {
    const res = await callGemini('Visual quality review', {
      model: params.model,
      parts,
      maxOutputTokens: 1500,
      temperature: 0.3,
      thinking: 'off',
      responseMimeType: 'application/json',
      suppressToast: true,
      signal: params.signal,
    });
    params.report?.recordCall(res);

    const parsed = JSON.parse(extractJsonObjectText(res.text)) as unknown;
    if (!Array.isArray(parsed)) return sceneDoc;

    const touchedIndices = new Set<number>();
    const updatedShots = [...shots];
    const updatedScenes: SceneItem[] = [...sceneDoc.scenes];

    for (const rawItem of parsed as ReviewFeedbackItem[]) {
      const idx = Number(rawItem?.shot) - 1;
      if (!Number.isInteger(idx) || idx < 0 || idx >= updatedScenes.length || rawItem.ok) continue;
      const fix = rawItem.fix;
      if (!fix) continue;

      let shot = updatedShots[idx] || {
        k: normalizeSceneKind(updatedScenes[idx].kind),
        say: updatedScenes[idx].narration,
        tree: { n: 'title', p: { text: updatedScenes[idx].narration || 'Key Point' } },
      };

      if (fix.kind) {
        shot = adaptShotKind(shot, normalizeSceneKind(fix.kind));
      }
      if (fix.icon) {
        shot = { ...shot, tree: updateIconsInTree(shot.tree, fix.icon) || shot.tree };
      }

      const recompiled = compileShotToScene(shot, idx, {
        look,
        aspect: sceneDoc.meta.aspect,
        width: sceneDoc.meta.width,
        height: sceneDoc.meta.height,
        language: sceneDoc.meta.language,
        duration: updatedScenes[idx].duration,
        shortenLevel: fix.shorten ? 1 : 0,
        artMap: params.artMap,
      });

      const recoloredLayers = fix.recolor
        ? recompiled.scene.layers.map((l) =>
            l.type === 'text' ? { ...l, color: look.isLight ? '#111827' : '#FFFFFF', opacity: 1 } : l
          )
        : recompiled.scene.layers;

      updatedShots[idx] = shot;
      updatedScenes[idx] = {
        ...recompiled.scene,
        layers: recoloredLayers,
        transitionOut: updatedScenes[idx].transitionOut,
        camera: updatedScenes[idx].camera,
      };
      touchedIndices.add(idx);
    }

    if (touchedIndices.size === 0) return sceneDoc;

    const quality = await runQualityPass({
      shots: updatedShots,
      scenes: updatedScenes,
      meta: sceneDoc.meta,
      look,
      aspect: sceneDoc.meta.aspect,
      width: sceneDoc.meta.width,
      height: sceneDoc.meta.height,
      language: sceneDoc.meta.language,
      artMap: params.artMap,
      usedComponents: {},
    });
    if (params.report) {
      params.report.qualityFixes += quality.qualityFixes;
    }

    return {
      ...sceneDoc,
      scenes: quality.scenes,
    };
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') throw err;
    params.report?.recordError(err);
    return sceneDoc;
  }
}
