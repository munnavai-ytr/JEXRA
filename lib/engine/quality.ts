import { SceneDocument, SceneItem, SceneLayer, getDimensionsForAspect } from '@/lib/sceneSchema';
import { AspectRatio } from '@/lib/types';
import { createRendererCache, renderFrame } from '@/src/lib/renderer';
import { clamp, ensureReadableColor, estimateWords, wcagContrast } from './components/helpers';
import { SAFE_MARGIN, compileShotToScene } from './layout';
import { EngineLook } from './looks';
import { adaptShotKind } from './sceneKinds';
import { ArtElement, BlueprintShot } from './types';

export interface MeasuredTextBox {
  layerId: string;
  x: number;
  y: number;
  w: number;
  h: number;
  fontSize: number;
}

export interface SceneQualityCheck {
  passed: boolean;
  clipped: boolean;
  overlapping: boolean;
  tinyFont: boolean;
  lowContrast: boolean;
  blankFrame: boolean;
  tooShort: boolean;
  boxes: MeasuredTextBox[];
}

function boxesOverlap(a: MeasuredTextBox, b: MeasuredTextBox): boolean {
  const ox = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x);
  const oy = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
  return ox > 2 && oy > 2;
}

function estimateSceneWords(scene: SceneItem): number {
  let words = 0;
  for (const l of scene.layers) {
    if (l.type === 'text' && l.text && l.text.trim().length > 2) {
      words += estimateWords(l.text);
    }
  }
  return Math.max(words, estimateWords(scene.narration));
}

export function inspectSceneQuality(
  docMeta: SceneDocument['meta'],
  scene: SceneItem
): SceneQualityCheck {
  const dims = getDimensionsForAspect(docMeta.aspect, '480p');
  const shortTarget = 360;
  const scale = shortTarget / Math.min(dims.width, dims.height);
  const w = Math.max(180, Math.round(dims.width * scale));
  const h = Math.max(180, Math.round(dims.height * scale));

  const boxes: MeasuredTextBox[] = [];
  let blankFrame = false;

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

  if (ctx) {
    const hasFocusZoom = Boolean(scene.camera?.some((k) => k.zoom > 1.2));
    const singleDoc: SceneDocument = {
      meta: { ...docMeta, width: w, height: h, totalDuration: scene.duration },
      scenes: [
        {
          ...scene,
          ...(hasFocusZoom ? { camera: undefined } : {}),
          transitionOut: { type: 'none', duration: 0 },
        },
      ],
    };
    const sampleTime = clamp(scene.duration * 0.72, 0.45, Math.max(0.45, scene.duration - 0.1));
    renderFrame(ctx, singleDoc, sampleTime, w, h, {
      cache: createRendererCache(),
      lowEndMode: true,
      onTextBox: (box) => boxes.push(box),
    });

    const data = ctx.getImageData(0, 0, w, h).data;
    let nearWhite = 0;
    let sumLum = 0;
    let sumLumSq = 0;
    for (let i = 0; i < data.length; i += 4) {
      const r = data[i];
      const g = data[i + 1];
      const b = data[i + 2];
      if (r > 240 && g > 240 && b > 240) nearWhite++;
      const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
      sumLum += lum;
      sumLumSq += lum * lum;
    }
    const total = w * h;
    const mean = sumLum / total;
    const stdDev = Math.sqrt(Math.max(0, sumLumSq / total - mean * mean));
    blankFrame = nearWhite / total > 0.97 || stdDev < 2.2;
  }

  // Safe margin checks (with tiny tolerance for anti-aliasing / shadow padding)
  const marginX = w * (SAFE_MARGIN - 0.015);
  const marginY = h * (SAFE_MARGIN - 0.015);
  const clipped = boxes.some(
    (b) => b.x < marginX || b.y < marginY || b.x + b.w > w - marginX || b.y + b.h > h - marginY
  );

  // Overlapping text check
  let overlapping = false;
  for (let i = 0; i < boxes.length; i++) {
    for (let j = i + 1; j < boxes.length; j++) {
      if (boxesOverlap(boxes[i], boxes[j])) {
        overlapping = true;
        break;
      }
    }
    if (overlapping) break;
  }

  // Typography floor at 720p base: headlines >= 6.5% (46.8px), body >= 4% (28.8px), UI labels >= 16px
  const to720Scale = 720 / Math.min(w, h);
  const tinyFont = boxes.some((b) => {
    const scaled = b.fontSize * to720Scale;
    if (b.layerId.startsWith('title_') || b.layerId.startsWith('fb_main_')) {
      return scaled < 46.5;
    }
    if (
      b.layerId.startsWith('text_') ||
      b.layerId.startsWith('quote_txt_') ||
      b.layerId.startsWith('chk_txt_') ||
      b.layerId.startsWith('step_txt_')
    ) {
      return scaled < 28.5;
    }
    return scaled < 15.5;
  });

  // Contrast check against containing shape fill/gradient (if any) or scene base background
  const baseBgHex = scene.background.colors[0] || '#0B0B10';
  const lowContrast = scene.layers.some((layer, idx) => {
    if (layer.type !== 'text' || !layer.color) return false;
    let effectiveBg = baseBgHex;
    for (let j = idx - 1; j >= 0; j--) {
      const bgLayer = scene.layers[j];
      const bgColor = bgLayer.fill || bgLayer.gradient?.colors?.[0];
      if (bgLayer.type === 'shape' && bgColor && bgLayer.w && bgLayer.h) {
        const halfW = bgLayer.w / 2;
        const halfH = bgLayer.h / 2;
        if (
          layer.x >= bgLayer.x - halfW - 0.02 &&
          layer.x <= bgLayer.x + halfW + 0.02 &&
          layer.y >= bgLayer.y - halfH - 0.02 &&
          layer.y <= bgLayer.y + halfH + 0.02
        ) {
          effectiveBg = bgColor;
          break;
        }
      }
    }
    const minRatio = (layer.fontSize ?? 32) >= 24 ? 3.0 : 4.5;
    return wcagContrast(layer.color, effectiveBg) < minRatio;
  });

  // Reading duration check
  const words = estimateSceneWords(scene);
  const minReadingDur = words / 3 + 0.6;
  const tooShort = scene.duration < minReadingDur - 0.15;

  const passed = !clipped && !overlapping && !tinyFont && !lowContrast && !blankFrame && !tooShort;
  return { passed, clipped, overlapping, tinyFont, lowContrast, blankFrame, tooShort, boxes };
}

function fixTextContrast(scene: SceneItem, look: EngineLook): SceneItem {
  const bgHex = scene.background.colors[0] || look.bg[0];
  const layers: SceneLayer[] = scene.layers.map((layer) => {
    if (layer.type !== 'text') return layer;
    const minRatio = (layer.fontSize ?? 32) >= 24 ? 3.0 : 4.5;
    const fixedColor = ensureReadableColor(layer.color, bgHex, minRatio, look.text);
    const runs = layer.runs?.map((r) => ({
      ...r,
      color: ensureReadableColor(r.color ?? fixedColor, r.bg ?? bgHex, 4.2, fixedColor),
    }));
    return {
      ...layer,
      color: fixedColor,
      opacity: 1,
      ...(runs ? { runs } : {}),
    };
  });
  return { ...scene, layers };
}

function fixLayerGeometryAndOverlap(scene: SceneItem): SceneItem {
  const textLayers = scene.layers.filter((l) => l.type === 'text');
  if (textLayers.length === 0) return scene;
  const fixedTextIds = new Map<string, Partial<SceneLayer>>();
  const sorted = [...textLayers].sort((a, b) => a.y - b.y);
  for (let i = 0; i < sorted.length; i++) {
    const cur = sorted[i];
    let ny = clamp(cur.y, SAFE_MARGIN + 0.05, 1 - SAFE_MARGIN - 0.05);
    if (i > 0) {
      const prev = sorted[i - 1];
      const prevY = fixedTextIds.get(prev.id)?.y ?? prev.y;
      if (Math.abs(ny - prevY) < 0.095) {
        ny = clamp(prevY + 0.1, SAFE_MARGIN + 0.05, 1 - SAFE_MARGIN - 0.04);
      }
    }
    const isHeadline = cur.id.startsWith('title_') || cur.id.startsWith('fb_main_');
    const isBody =
      cur.id.startsWith('text_') ||
      cur.id.startsWith('quote_txt_') ||
      cur.id.startsWith('chk_txt_') ||
      cur.id.startsWith('step_txt_');
    const floorPx = isHeadline ? 47 : isBody ? 29 : 18;
    fixedTextIds.set(cur.id, {
      x: clamp(cur.x, SAFE_MARGIN + 0.06, 1 - SAFE_MARGIN - 0.06),
      y: ny,
      maxWidth: clamp(Math.max(cur.maxWidth ?? 0.82, 0.72), 0.2, 1 - SAFE_MARGIN * 2),
      fontSize: Math.max(floorPx, cur.fontSize ?? 32),
    });
  }
  return {
    ...scene,
    layers: scene.layers.map((l) => (fixedTextIds.has(l.id) ? { ...l, ...fixedTextIds.get(l.id) } : l)),
  };
}

export async function runQualityPass(params: {
  shots: BlueprintShot[];
  scenes: SceneItem[];
  meta: SceneDocument['meta'];
  look: EngineLook;
  aspect: AspectRatio;
  width: number;
  height: number;
  language: string;
  artMap?: Map<string, ArtElement[]>;
  usedComponents: Record<string, number>;
}): Promise<{ scenes: SceneItem[]; qualityFixes: number }> {
  const outScenes: SceneItem[] = [];
  let qualityFixes = 0;

  for (let i = 0; i < params.scenes.length; i++) {
    let scene = params.scenes[i];
    const shot = params.shots[i];
    let check = inspectSceneQuality(params.meta, scene);

    if (!check.passed && shot) {
      // Fix 1: shrink font scale in up to 3 steps when clipped or overlapping
      for (const fontScale of [0.86, 0.74, 0.64]) {
        if (!check.clipped && !check.overlapping) break;
        const recompiled = compileShotToScene(shot, i, {
          look: params.look,
          aspect: params.aspect,
          width: params.width,
          height: params.height,
          language: params.language,
          duration: scene.duration,
          fontScale,
          artMap: params.artMap,
          usedComponents: params.usedComponents,
        });
        scene = {
          ...recompiled.scene,
          transitionOut: scene.transitionOut,
          camera: scene.camera,
        };
        qualityFixes += 1;
        check = inspectSceneQuality(params.meta, scene);
      }

      // Fix 2: move/shift overlapping or clipped text layers
      if (check.clipped || check.overlapping || check.tinyFont) {
        scene = fixLayerGeometryAndOverlap(scene);
        qualityFixes += 1;
        check = inspectSceneQuality(params.meta, scene);
      }

      // Fix 3: shorten text in up to 2 levels if still overflowing
      if (check.clipped || check.overlapping) {
        for (const shortenLevel of [1, 2]) {
          const recompiled = compileShotToScene(shot, i, {
            look: params.look,
            aspect: params.aspect,
            width: params.width,
            height: params.height,
            language: params.language,
            duration: scene.duration,
            fontScale: 0.82,
            shortenLevel,
            artMap: params.artMap,
            usedComponents: params.usedComponents,
          });
          scene = {
            ...recompiled.scene,
            transitionOut: scene.transitionOut,
            camera: scene.camera,
          };
          qualityFixes += 1;
          check = inspectSceneQuality(params.meta, scene);
          if (!check.clipped && !check.overlapping) break;
        }
      }

      // Fix 4: recolor low contrast or blank frame
      if (check.lowContrast || check.blankFrame) {
        scene = fixTextContrast(scene, params.look);
        if (check.blankFrame) {
          scene = {
            ...scene,
            background: {
              ...scene.background,
              colors: [params.look.bg[0], params.look.bg[1]],
            },
          };
        }
        qualityFixes += 1;
        check = inspectSceneQuality(params.meta, scene);
      }

      // Fix 5: extend duration if reading time exceeds shot duration
      if (check.tooShort) {
        const needed = clamp(Number((estimateSceneWords(scene) / 3 + 0.8).toFixed(2)), scene.duration, 16);
        scene = {
          ...scene,
          duration: needed,
          layers: scene.layers.map((l) => ({ ...l, end: needed })),
        };
        qualityFixes += 1;
        check = inspectSceneQuality(params.meta, scene);
      }

      // Fix 6: replace shot with clean fallback kind if still failing
      if (!check.passed) {
        const adapted = adaptShotKind(shot, 'statement');
        const recompiled = compileShotToScene(adapted, i, {
          look: params.look,
          aspect: params.aspect,
          width: params.width,
          height: params.height,
          language: params.language,
          duration: scene.duration,
          fontScale: 0.9,
          shortenLevel: 1,
          usedComponents: params.usedComponents,
        });
        scene = fixTextContrast(
          {
            ...recompiled.scene,
            transitionOut: scene.transitionOut,
            camera: scene.camera,
          },
          params.look
        );
        qualityFixes += 1;
      }
    } else if (!check.passed) {
      if (check.lowContrast || check.blankFrame) {
        scene = fixTextContrast(scene, params.look);
        qualityFixes += 1;
      }
      if (check.clipped || check.overlapping || check.tinyFont) {
        scene = fixLayerGeometryAndOverlap(scene);
        qualityFixes += 1;
      }
    }

    outScenes.push(scene);
    // Yield back to UI thread between scenes
    await new Promise((resolve) => setTimeout(resolve, 0));
  }

  return { scenes: outScenes, qualityFixes };
}
