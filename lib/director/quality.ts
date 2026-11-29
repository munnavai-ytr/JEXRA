import {
  getDimensionsForAspect,
  normalizeAndClampScene,
  SceneDocument,
  SceneItem,
  SceneLayer,
} from '@/lib/sceneSchema';
import {
  AnyCanvas,
  AnyCanvasContext,
  createRendererCache,
  renderFrame,
  TextBoxReport,
} from '@/src/lib/renderer';
import { DirectorLookId, getLook, paletteForKit } from './looks';
import { getShot, getShotId } from './shotLibrary';

function parseRgb(hex: string): [number, number, number] | null {
  const clean = hex.trim();
  const shortMatch = /^#([0-9a-f]{3})$/i.exec(clean);
  if (shortMatch) {
    const [r, g, b] = shortMatch[1].split('').map((c) => parseInt(c + c, 16));
    return [r, g, b];
  }
  const longMatch = /^#([0-9a-f]{6})([0-9a-f]{2})?$/i.exec(clean);
  if (longMatch) {
    const val = parseInt(longMatch[1], 16);
    return [(val >> 16) & 255, (val >> 8) & 255, val & 255];
  }
  const rgbMatch = /^rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/i.exec(clean);
  if (rgbMatch) {
    return [Number(rgbMatch[1]), Number(rgbMatch[2]), Number(rgbMatch[3])];
  }
  return null;
}

function relativeLuminance(rgb: [number, number, number]): number {
  const chan = rgb.map((v) => {
    const s = v / 255;
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  });
  return 0.2126 * chan[0] + 0.7152 * chan[1] + 0.0722 * chan[2];
}

function contrastRatio(fgHex: string, bgHex: string): number {
  const fg = parseRgb(fgHex);
  const bg = parseRgb(bgHex);
  if (!fg || !bg) return 7;
  const l1 = relativeLuminance(fg);
  const l2 = relativeLuminance(bg);
  const bright = Math.max(l1, l2);
  const dark = Math.min(l1, l2);
  return (bright + 0.05) / (dark + 0.05);
}

function pickHighContrastColor(bgHex: string, preferredDark = '#0F172A', preferredLight = '#F8FAFC'): string {
  const cLight = contrastRatio(preferredLight, bgHex);
  const cDark = contrastRatio(preferredDark, bgHex);
  return cLight >= cDark ? preferredLight : preferredDark;
}

function createCheckCanvas(width: number, height: number): {
  canvas: AnyCanvas;
  ctx: AnyCanvasContext | null;
} | null {
  if (typeof OffscreenCanvas !== 'undefined') {
    const canvas = new OffscreenCanvas(width, height);
    return { canvas, ctx: canvas.getContext('2d') };
  }
  if (typeof document !== 'undefined') {
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    return { canvas, ctx: canvas.getContext('2d') };
  }
  return null;
}

function boxOverlapRatio(a: TextBoxReport, b: TextBoxReport): number {
  const x1 = Math.max(a.x, b.x);
  const y1 = Math.max(a.y, b.y);
  const x2 = Math.min(a.x + a.w, b.x + b.w);
  const y2 = Math.min(a.y + a.h, b.y + b.h);
  if (x2 <= x1 || y2 <= y1) return 0;
  const inter = (x2 - x1) * (y2 - y1);
  const minArea = Math.max(1, Math.min(a.w * a.h, b.w * b.h));
  return inter / minArea;
}

function findBackdropColorForLayer(
  scene: SceneItem,
  layer: SceneLayer,
  fallbackBg: string
): string {
  if (layer.type === 'bubble') {
    return layer.fill || '#FFFFFF';
  }
  const lx = layer.x;
  const ly = layer.y;
  for (let i = scene.layers.length - 1; i >= 0; i--) {
    const other = scene.layers[i];
    if (other.id === layer.id) break;
    if (other.type === 'shape' && other.fill && (other.opacity ?? 1) > 0.45) {
      const hw = (other.w ?? 0.3) / 2;
      const hh = (other.h ?? 0.16) / 2;
      const cx =
        other.anchor === 'topLeft'
          ? other.x + hw
          : other.anchor === 'topCenter'
            ? other.x
            : other.x;
      const cy =
        other.anchor === 'topLeft' || other.anchor === 'topCenter'
          ? other.y + hh
          : other.y;
      if (Math.abs(lx - cx) <= hw + 0.04 && Math.abs(ly - cy) <= hh + 0.04) {
        return other.fill;
      }
    }
  }
  return scene.background.colors[0] || fallbackBg;
}

function estimateSceneReadingDuration(scene: SceneItem): number {
  let chars = 0;
  for (const l of scene.layers) {
    if ((l.type === 'text' || l.type === 'bubble') && l.text) {
      chars += l.text.length;
    } else if (l.type === 'text' && l.runs) {
      chars += l.runs.reduce((acc, r) => acc + r.text.length, 0);
    }
  }
  return Math.max(2.0, Number((1.2 + chars / 18).toFixed(2)));
}

function extractScenePrimaryText(scene: SceneItem): string {
  const parts: string[] = [];
  for (const l of scene.layers) {
    if (l.type === 'text' && l.text) parts.push(l.text.trim());
    else if (l.type === 'text' && l.runs?.length) {
      parts.push(l.runs.map((r) => r.text).join('').trim());
    } else if (l.type === 'bubble' && l.text) {
      parts.push(l.text.trim());
    }
  }
  const best = parts.find((p) => p.length > 0) || scene.narration || 'Key point';
  return best.slice(0, 110);
}

function buildCustomFallbackScene(
  scene: SceneItem,
  sceneDoc: SceneDocument,
  lookId: DirectorLookId,
  index: number
): SceneItem {
  const text = extractScenePrimaryText(scene);
  const fallbackShot = getShot('kinetic.statement')!;
  const built = fallbackShot.build(
    { text },
    {
      look: lookId,
      palette: paletteForKit(lookId, 'kinetic'),
      aspect: sceneDoc.meta.aspect,
      width: sceneDoc.meta.width,
      height: sceneDoc.meta.height,
      pace: 'normal',
      language: sceneDoc.meta.language,
      duration: Math.max(2.4, scene.duration),
      sceneIndex: index,
      narration: scene.narration,
      transitionOut: scene.transitionOut,
    }
  );
  built.id = scene.id;
  built.camera = scene.camera;
  return built;
}

function measureSceneBoxes(
  ctx: AnyCanvasContext,
  cache: ReturnType<typeof createRendererCache>,
  sceneDoc: SceneDocument,
  scene: SceneItem,
  w: number,
  h: number
): TextBoxReport[] {
  const boxes: TextBoxReport[] = [];
  const sampleTime = Math.min(
    scene.duration * 0.72,
    Math.max(0.2, scene.duration - 0.55)
  );
  const singleDoc: SceneDocument = {
    ...sceneDoc,
    meta: { ...sceneDoc.meta, width: w, height: h, totalDuration: scene.duration },
    scenes: [scene],
  };
  ctx.clearRect(0, 0, w, h);
  renderFrame(ctx, singleDoc, sampleTime, w, h, {
    cache,
    lowEndMode: true,
    onTextBox: (info) => boxes.push(info),
  });
  return boxes;
}

export async function runQualityCheck(
  inputDoc: SceneDocument,
  lookId?: DirectorLookId
): Promise<{ sceneDoc: SceneDocument; fixesCount: number }> {
  const resolvedLook = lookId ?? (inputDoc.meta.look as DirectorLookId) ?? 'midnight';
  const look = getLook(resolvedLook);
  const { width: w, height: h } = getDimensionsForAspect(inputDoc.meta.aspect, '480p');
  // Target 360px short side for ultra-fast deterministic inspection
  const scaleTo360 = 360 / Math.min(w, h);
  const cw = Math.round(w * scaleTo360);
  const ch = Math.round(h * scaleTo360);

  const surface = createCheckCanvas(cw, ch);
  const ctx = surface?.ctx ?? null;
  const cache = createRendererCache();

  let fixesCount = 0;
  const checkedScenes: SceneItem[] = [];

  for (let i = 0; i < inputDoc.scenes.length; i++) {
    if (i > 0) {
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
    }

    let scene = structuredClone(inputDoc.scenes[i]);
    const isCustom = getShotId(scene, inputDoc.meta) === 'custom';

    // 1) Fix reading time on custom scenes
    if (isCustom) {
      const minRead = estimateSceneReadingDuration(scene);
      if (scene.duration < minRead) {
        scene.duration = Math.min(9.5, minRead);
        fixesCount += 1;
      }
    }

    // 2) Contrast fix (all scenes) & min font size (custom)
    const fallbackBg = scene.background.colors[0] || look.customPalette.bg[0];
    for (const layer of scene.layers) {
      if (layer.type !== 'text' && layer.type !== 'bubble') continue;

      if (isCustom && (layer.fontSize ?? 42) < 22) {
        layer.fontSize = 24;
        fixesCount += 1;
      }

      const bgColor = findBackdropColorForLayer(scene, layer, fallbackBg);
      const isLarge = (layer.fontSize ?? 42) >= 36;
      const minRatio = isLarge ? 3.0 : 4.5;

      if (layer.runs && layer.runs.length > 0) {
        let changedRun = false;
        layer.runs = layer.runs.map((run) => {
          const effectiveBg = run.bg || bgColor;
          const fg = run.color || layer.color || look.customPalette.text;
          if (contrastRatio(fg, effectiveBg) < minRatio) {
            changedRun = true;
            return {
              ...run,
              color: pickHighContrastColor(effectiveBg, '#0F172A', '#F8FAFC'),
            };
          }
          return run;
        });
        if (changedRun) fixesCount += 1;
      } else {
        const fg = layer.color || look.customPalette.text;
        if (contrastRatio(fg, bgColor) < minRatio) {
          layer.color = pickHighContrastColor(bgColor, '#0F172A', '#F8FAFC');
          fixesCount += 1;
        }
      }
    }

    // 3) Canvas geometry check (margins & overlaps)
    if (ctx) {
      const marginX = cw * 0.08;
      const marginY = ch * 0.08;

      for (let pass = 0; pass < 3; pass++) {
        const boxes = measureSceneBoxes(ctx, cache, inputDoc, scene, cw, ch);
        if (boxes.length === 0) break;

        let sceneModified = false;

        // Check cut-off / safe margin clipping
        for (const box of boxes) {
          const layer = scene.layers.find((l) => l.id === box.layerId);
          if (!layer) continue;

          const clippedHoriz = box.x < marginX || box.x + box.w > cw - marginX;
          const clippedVert = box.y < marginY || box.y + box.h > ch - marginY;

          if (clippedHoriz || clippedVert) {
            // Step 1: shrink fontSize cleanly (respecting min 16px at 720p)
            const curFont = layer.fontSize ?? 44;
            if (curFont > 19) {
              layer.fontSize = Math.max(18, Math.round(curFont * 0.9));
              sceneModified = true;
              fixesCount += 1;
            }
            // Step 2: widen maxWidth slightly if horizontal clip, or clamp x/y inside safe center
            if (clippedHoriz) {
              if ((layer.maxWidth ?? 0.84) < 0.84) {
                layer.maxWidth = 0.84;
              }
              if (box.x < marginX) {
                layer.x = Math.min(0.84, layer.x + 0.06);
              } else if (box.x + box.w > cw - marginX) {
                layer.x = Math.max(0.16, layer.x - 0.06);
              }
              sceneModified = true;
              fixesCount += 1;
            }
            if (clippedVert) {
              if (box.y < marginY) {
                layer.y = Math.min(0.84, layer.y + 0.06);
              } else if (box.y + box.h > ch - marginY) {
                layer.y = Math.max(0.16, layer.y - 0.06);
              }
              sceneModified = true;
              fixesCount += 1;
            }
          }

          if (isCustom && box.fontSize < 8) {
            layer.fontSize = Math.max(22, (layer.fontSize ?? 22) + 8);
            sceneModified = true;
            fixesCount += 1;
          }
        }

        // Check overlaps (custom shots only)
        if (isCustom && boxes.length > 1) {
          for (let a = 0; a < boxes.length; a++) {
            for (let b = a + 1; b < boxes.length; b++) {
              if (boxes[a].layerId === boxes[b].layerId) continue;
              if (boxOverlapRatio(boxes[a], boxes[b]) > 0.12) {
                const layerB = scene.layers.find((l) => l.id === boxes[b].layerId);
                if (layerB) {
                  const dir = boxes[b].y >= boxes[a].y ? 1 : -1;
                  layerB.y = Math.max(0.14, Math.min(0.88, layerB.y + dir * 0.1));
                  if ((layerB.fontSize ?? 40) > 22) {
                    layerB.fontSize = Math.max(20, Math.round((layerB.fontSize ?? 40) * 0.9));
                  }
                  sceneModified = true;
                  fixesCount += 1;
                }
              }
            }
          }
        }

        if (!sceneModified) break;
      }

      // Final verification for custom shots: trim or replace with library fallback if critically broken
      if (isCustom) {
        const finalBoxes = measureSceneBoxes(ctx, cache, inputDoc, scene, cw, ch);
        const severeClip = finalBoxes.some(
          (box) =>
            box.x < cw * 0.03 ||
            box.x + box.w > cw * 0.97 ||
            box.y < ch * 0.03 ||
            box.y + box.h > ch * 0.97
        );
        let severeOverlap = false;
        for (let a = 0; a < finalBoxes.length && !severeOverlap; a++) {
          for (let b = a + 1; b < finalBoxes.length; b++) {
            if (boxOverlapRatio(finalBoxes[a], finalBoxes[b]) > 0.3) {
              severeOverlap = true;
              break;
            }
          }
        }
        if (severeClip || severeOverlap) {
          scene = buildCustomFallbackScene(scene, inputDoc, resolvedLook, i);
          fixesCount += 1;
        }
      }
    }

    checkedScenes.push(normalizeAndClampScene(scene, inputDoc.meta.palette, i));
  }

  const totalDuration = Number(
    checkedScenes.reduce((acc, s) => acc + s.duration, 0).toFixed(2)
  );

  return {
    sceneDoc: {
      ...inputDoc,
      meta: {
        ...inputDoc.meta,
        totalDuration,
      },
      scenes: checkedScenes,
    },
    fixesCount,
  };
}
