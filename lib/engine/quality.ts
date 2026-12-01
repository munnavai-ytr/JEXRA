import { SceneDocument, SceneItem, SceneLayer, getDimensionsForAspect } from '@/lib/sceneSchema';
import { AspectRatio } from '@/lib/types';
import { createRendererCache, renderFrame } from '@/src/lib/renderer';
import { clamp, classifyTextRole, ensureReadableColor, estimateWords, wcagContrast } from './components/helpers';
import { SAFE_MARGIN, compileShotToScene } from './layout';
import { EngineLook } from './looks';
import {
  countDistinctMotionTypes,
  ensureSceneMotionLanguage,
  getEarliestForegroundChange,
  isTextOnlyScene,
} from './motionUtils';
import { adaptShotKind, normalizeSceneKind } from './sceneKinds';
import { px, TOKENS } from './tokens';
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
  inkCoverage: number;
  inkOutOfRange: boolean;
  heroMissingOrSmall: boolean;
  weakMotion: boolean;
  textOnly: boolean;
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

export function measureInkCoverage(
  docMeta: Pick<SceneDocument['meta'], 'aspect' | 'width' | 'height' | 'fontFamily' | 'fps'>,
  scene: SceneItem
): number {
  const dims =
    docMeta.width > 0 && docMeta.height > 0
      ? { width: docMeta.width, height: docMeta.height }
      : getDimensionsForAspect(docMeta.aspect, '480p');
  const shortTarget = 360;
  const scale = shortTarget / Math.min(dims.width, dims.height);
  const w = Math.max(180, Math.round(dims.width * scale));
  const h = Math.max(180, Math.round(dims.height * scale));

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

  if (!ctx) {
    // Analytical fallback if canvas is unavailable
    let covered = 0;
    for (const l of scene.layers) {
      if (l.type === 'shape' && l.w && l.h) {
        covered += l.w * l.h * (l.opacity ?? 1) * 0.7;
      } else if (l.type === 'text' && l.text) {
        covered += Math.min(0.28, (l.maxWidth ?? 0.6) * ((l.fontSize ?? 48) / 1080) * 1.4);
      } else if (l.type === 'icon' || l.type === 'path') {
        const sNorm = (l.size ?? 120) / 1080;
        covered += sNorm * sNorm * 0.65;
      }
    }
    return clamp(Number(covered.toFixed(3)), 0.05, 0.85);
  }

  const sampleTime = clamp(scene.duration * 0.72, 0.45, Math.max(0.45, scene.duration - 0.1));
  const baseMeta: SceneDocument['meta'] = {
    title: 'Ink Probe',
    aspect: docMeta.aspect,
    width: w,
    height: h,
    fps: docMeta.fps || 30,
    totalDuration: scene.duration,
    language: 'en',
    palette: scene.background.colors,
    fontFamily: docMeta.fontFamily,
  };

  const bgOnlyDoc: SceneDocument = {
    meta: baseMeta,
    scenes: [
      {
        ...scene,
        layers: [],
        camera: undefined,
        transitionOut: { type: 'none', duration: 0 },
      },
    ],
  };
  renderFrame(ctx, bgOnlyDoc, sampleTime, w, h, {
    cache: createRendererCache(),
    lowEndMode: true,
  });
  const bgData = ctx.getImageData(0, 0, w, h).data;

  const fgDoc: SceneDocument = {
    meta: baseMeta,
    scenes: [
      {
        ...scene,
        camera: undefined,
        transitionOut: { type: 'none', duration: 0 },
      },
    ],
  };
  renderFrame(ctx, fgDoc, sampleTime, w, h, {
    cache: createRendererCache(),
    lowEndMode: true,
  });
  const fgData = ctx.getImageData(0, 0, w, h).data;

  let diffPixels = 0;
  for (let i = 0; i < fgData.length; i += 4) {
    const delta =
      Math.abs(fgData[i] - bgData[i]) +
      Math.abs(fgData[i + 1] - bgData[i + 1]) +
      Math.abs(fgData[i + 2] - bgData[i + 2]);
    if (delta > 18) diffPixels += 1;
  }
  const total = Math.max(1, w * h);
  return Number((diffPixels / total).toFixed(3));
}

function checkHeroMissingOrSmall(scene: SceneItem): boolean {
  const hasLargeUi = scene.layers.some(
    (l) =>
      l.type === 'shape' &&
      /^(phone|browser|window)_shell/.test(l.id) &&
      (l.w ?? 0) >= TOKENS.hero.uiFrameMinW - 0.02
  );
  if (hasLargeUi) return false;

  const hasHeroIcon = scene.layers.some(
    (l) => l.type === 'icon' && (l.size ?? 0) >= px(TOKENS.hero.iconMin) * 0.96
  );
  if (hasHeroIcon) return false;

  const hasHeroStat = scene.layers.some(
    (l) =>
      l.type === 'text' &&
      /^stat_num_/.test(l.id) &&
      (l.fontSize ?? 0) >= px(TOKENS.floors.display) * 0.95
  );
  if (hasHeroStat) return false;

  const hasHeroArtOrChart = scene.layers.some(
    (l) =>
      (l.type === 'path' && (l.size ?? 0) >= px(TOKENS.hero.iconMin) * 0.95) ||
      (l.type === 'shape' &&
        ((/^lchart_bg_/.test(l.id) && (l.w ?? 0) >= TOKENS.hero.chartMinW - 0.15) ||
          (/^bchart_track_/.test(l.id) && (l.w ?? 0) >= 0.36)))
  );
  if (hasHeroArtOrChart) return false;

  // Structured multi-card components (checklist, steps, compare, timeline, flow, gallery, stat-grid)
  const structuredCards = scene.layers.filter(
    (l) =>
      (l.type === 'shape' && /^(chk_bg|step_card|cmp_a|tc_l|flow_n|sg_card|card|frame|pill_bg|tbl_row)_/.test(l.id)) ||
      (l.type === 'line' && /^tl_line_/.test(l.id))
  );
  if (structuredCards.length >= 1) return false;

  return true;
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

  // Safe margin checks (accounting for gentle camera drift <= 1.05x + anti-aliasing)
  const marginX = w * (SAFE_MARGIN - 0.028);
  const marginY = h * (SAFE_MARGIN - 0.028);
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

  // Token typography floors (measured directly against rendered short side):
  // headline >= 0.07 S, body >= 0.04 S, caption >= 0.032 S, UI mock >= 0.028 S (when frame >= 70% width)
  const shortSide = Math.min(w, h);
  const hasLargeUiFrame = scene.layers.some(
    (l) =>
      l.type === 'shape' &&
      /^(phone|browser|window)_shell/.test(l.id) &&
      (l.w ?? 0) >= TOKENS.hero.uiFrameMinW - 0.02
  );
  const tinyFont = boxes.some((b) => {
    const ratio = b.fontSize / shortSide;
    const role = classifyTextRole(b.layerId);
    if (role === 'display' || role === 'headline') {
      return ratio < TOKENS.floors.headline - 0.002;
    }
    if (role === 'title') {
      return ratio < TOKENS.floors.title - 0.002;
    }
    if (role === 'body') {
      return ratio < TOKENS.floors.body - 0.002;
    }
    if (role === 'uiMock') {
      const uiMin = hasLargeUiFrame ? TOKENS.floors.uiMock : TOKENS.floors.caption;
      return ratio < uiMin - 0.002;
    }
    return ratio < TOKENS.floors.caption - 0.002;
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
    const minRatio = (layer.fontSize ?? px(TOKENS.floors.caption)) >= px(TOKENS.floors.caption) ? 3.0 : 4.5;
    return wcagContrast(layer.color, effectiveBg) < minRatio;
  });

  // Reading duration check
  const words = estimateSceneWords(scene);
  const minReadingDur = words / 3 + 0.6;
  const tooShort = scene.duration < minReadingDur - 0.15;

  // V2 checks: Ink Coverage (0.16..0.60), hero presence/size, >=3 distinct motion types & <=0.3s start, 0 text-only
  const inkCoverage = measureInkCoverage(docMeta, scene);
  const inkOutOfRange = inkCoverage < 0.16 || inkCoverage > 0.6;
  const heroMissingOrSmall = checkHeroMissingOrSmall(scene);
  const weakMotion =
    countDistinctMotionTypes(scene) < 3 || getEarliestForegroundChange(scene) > 0.3;
  const textOnly = isTextOnlyScene(scene);

  const passed =
    !clipped &&
    !overlapping &&
    !tinyFont &&
    !lowContrast &&
    !blankFrame &&
    !tooShort &&
    !inkOutOfRange &&
    !heroMissingOrSmall &&
    !weakMotion &&
    !textOnly;

  return {
    passed,
    clipped,
    overlapping,
    tinyFont,
    lowContrast,
    blankFrame,
    tooShort,
    inkCoverage,
    inkOutOfRange,
    heroMissingOrSmall,
    weakMotion,
    textOnly,
    boxes,
  };
}

function fixTextContrast(scene: SceneItem, look: EngineLook): SceneItem {
  const bgHex = scene.background.colors[0] || look.bg[0];
  const layers: SceneLayer[] = scene.layers.map((layer) => {
    if (layer.type !== 'text') return layer;
    const minRatio = (layer.fontSize ?? px(TOKENS.floors.caption)) >= px(TOKENS.floors.caption) ? 3.0 : 4.5;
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

function approxHorizOverlap(
  a: { x: number; maxWidth?: number; align?: string },
  b: { x: number; maxWidth?: number; align?: string }
): boolean {
  const span = (l: { x: number; maxWidth?: number; align?: string }): [number, number] => {
    const w = l.maxWidth ?? 0.4;
    if (l.align === 'left') return [l.x, l.x + w];
    if (l.align === 'right') return [l.x - w, l.x];
    return [l.x - w / 2, l.x + w / 2];
  };
  const [a0, a1] = span(a);
  const [b0, b1] = span(b);
  return Math.min(a1, b1) - Math.max(a0, b0) > 0.02;
}

function fixLayerGeometryAndOverlap(scene: SceneItem): SceneItem {
  const textLayers = scene.layers.filter((l) => l.type === 'text');
  if (textLayers.length === 0) return scene;
  const fixedTextIds = new Map<string, Partial<SceneLayer>>();
  const sorted = [...textLayers].sort((a, b) => a.y - b.y);
  const safeMin = SAFE_MARGIN + 0.01;
  const safeMax = 1 - SAFE_MARGIN - 0.01;

  for (let i = 0; i < sorted.length; i++) {
    const cur = sorted[i];
    const nx = clamp(cur.x, safeMin + 0.02, safeMax - 0.02);
    const align = cur.align ?? 'center';
    const maxSafeWidth =
      align === 'left'
        ? safeMax - nx
        : align === 'right'
          ? nx - safeMin
          : Math.min(nx - safeMin, safeMax - nx) * 2;
    const clampedMaxWidth = clamp(
      Math.min(cur.maxWidth ?? maxSafeWidth, maxSafeWidth),
      0.18,
      1 - SAFE_MARGIN * 2
    );

    let ny = clamp(cur.y, SAFE_MARGIN + 0.05, 1 - SAFE_MARGIN - 0.05);
    for (let j = 0; j < i; j++) {
      const prev = sorted[j];
      const prevFixed = fixedTextIds.get(prev.id);
      const prevX = prevFixed?.x ?? prev.x;
      const prevY = prevFixed?.y ?? prev.y;
      const prevW = prevFixed?.maxWidth ?? prev.maxWidth;
      if (
        approxHorizOverlap(
          { x: prevX, maxWidth: prevW, align: prev.align },
          { x: nx, maxWidth: clampedMaxWidth, align }
        ) &&
        Math.abs(ny - prevY) < 0.09
      ) {
        ny = clamp(prevY + 0.095, SAFE_MARGIN + 0.05, 1 - SAFE_MARGIN - 0.04);
      }
    }

    const role = classifyTextRole(cur.id);
    const floorPx =
      role === 'display'
        ? px(TOKENS.floors.display)
        : role === 'headline'
          ? px(TOKENS.floors.headline)
          : role === 'title'
            ? px(TOKENS.floors.title)
            : role === 'body'
              ? px(TOKENS.floors.body)
              : role === 'uiMock'
                ? px(TOKENS.floors.uiMock)
                : px(TOKENS.floors.caption);
    fixedTextIds.set(cur.id, {
      x: nx,
      y: ny,
      maxWidth: clampedMaxWidth,
      fontSize: Math.max(floorPx, cur.fontSize ?? floorPx),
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
}): Promise<{ scenes: SceneItem[]; qualityFixes: number; fixLogs: string[] }> {
  const outScenes: SceneItem[] = [];
  let qualityFixes = 0;
  const fixLogs: string[] = [];

  for (let i = 0; i < params.scenes.length; i++) {
    let scene = params.scenes[i];
    const shot = params.shots[i];
    const kind = normalizeSceneKind(shot?.k ?? scene.kind);
    const initialCheck = inspectSceneQuality(params.meta, scene);
    let check = initialCheck;

    if (!check.passed && shot) {
      const actions: string[] = [];

      // 1. Scale hero / add backdrop + motif if hero missing/small or ink < 0.16
      if (check.heroMissingOrSmall || check.inkCoverage < 0.16) {
        const recompiled = compileShotToScene(shot, i, {
          look: params.look,
          aspect: params.aspect,
          width: params.width,
          height: params.height,
          language: params.language,
          duration: scene.duration,
          heroScale: 1.32,
          addBackdrop: check.inkCoverage < 0.16,
          addExtraMotif: check.inkCoverage < 0.16,
          artMap: params.artMap,
          usedComponents: params.usedComponents,
        });
        scene = ensureSceneMotionLanguage(recompiled.scene, kind, i, scene.transitionOut);
        qualityFixes += 1;
        actions.push('scaleHero+density');
        check = inspectSceneQuality(params.meta, scene);
      }

      // 2. Enlarge/re-wrap text geometry cleanly at token floors
      if (check.clipped || check.overlapping || check.tinyFont) {
        scene = fixLayerGeometryAndOverlap(scene);
        qualityFixes += 1;
        actions.push('rewrapGeometry');
        check = inspectSceneQuality(params.meta, scene);
      }

      // 3. Re-compile shortened text if still overflowing (floors stay locked)
      if (check.clipped || check.overlapping) {
        for (const shortenLevel of [1, 2]) {
          const recompiled = compileShotToScene(shot, i, {
            look: params.look,
            aspect: params.aspect,
            width: params.width,
            height: params.height,
            language: params.language,
            duration: scene.duration,
            fontScale: 0.9,
            shortenLevel,
            heroScale: 1.25,
            addBackdrop: check.inkCoverage < 0.16,
            artMap: params.artMap,
            usedComponents: params.usedComponents,
          });
          scene = ensureSceneMotionLanguage(recompiled.scene, kind, i, scene.transitionOut);
          qualityFixes += 1;
          actions.push(`shorten-${shortenLevel}`);
          check = inspectSceneQuality(params.meta, scene);
          if (!check.clipped && !check.overlapping) break;
        }
      }

      // 4. Add backdrop/motif if ink still < 0.16, or trim if > 0.60
      if (check.inkOutOfRange) {
        const recompiled = compileShotToScene(shot, i, {
          look: params.look,
          aspect: params.aspect,
          width: params.width,
          height: params.height,
          language: params.language,
          duration: scene.duration,
          heroScale: check.inkCoverage < 0.16 ? 1.35 : 1.0,
          addBackdrop: check.inkCoverage < 0.16,
          addExtraMotif: check.inkCoverage < 0.16,
          artMap: params.artMap,
          usedComponents: params.usedComponents,
        });
        scene = ensureSceneMotionLanguage(recompiled.scene, kind, i, scene.transitionOut);
        qualityFixes += 1;
        actions.push(check.inkCoverage < 0.16 ? 'addBackdrop+Motif' : 'trimOverInk');
        check = inspectSceneQuality(params.meta, scene);
      }

      // 5. Contrast & blank frame protection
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
        actions.push('contrastFix');
        check = inspectSceneQuality(params.meta, scene);
      }

      // 6. Motion guarantee
      if (check.weakMotion) {
        scene = ensureSceneMotionLanguage(scene, kind, i, scene.transitionOut);
        qualityFixes += 1;
        actions.push('motionPolish');
        check = inspectSceneQuality(params.meta, scene);
      }

      // 7. Extend duration if reading time exceeds shot duration
      if (check.tooShort) {
        const needed = clamp(Number((estimateSceneWords(scene) / 3 + 0.8).toFixed(2)), scene.duration, 16);
        scene = {
          ...scene,
          duration: needed,
          layers: scene.layers.map((l) => ({ ...l, end: needed })),
        };
        qualityFixes += 1;
        actions.push(`extendDur(${needed}s)`);
        check = inspectSceneQuality(params.meta, scene);
      }

      // 8. Replace with clean visual statement shot if still failing
      if (!check.passed) {
        const adapted = adaptShotKind(shot, 'statement');
        const safeDur = clamp(
          Math.max(scene.duration, estimateWords(shot.say) / 3 + 0.8),
          2.8,
          16
        );
        let recompiled = compileShotToScene(adapted, i, {
          look: params.look,
          aspect: params.aspect,
          width: params.width,
          height: params.height,
          language: params.language,
          duration: safeDur,
          fontScale: 0.94,
          shortenLevel: 1,
          heroScale: 1.25,
          addBackdrop: true,
          addExtraMotif: true,
          usedComponents: params.usedComponents,
        });
        let neededWords = estimateSceneWords(recompiled.scene);
        let finalDur = clamp(Math.max(safeDur, Number((neededWords / 3 + 0.85).toFixed(2))), 2.8, 16);
        let baseScene =
          finalDur > recompiled.scene.duration
            ? {
                ...recompiled.scene,
                duration: finalDur,
                layers: recompiled.scene.layers.map((l) => ({ ...l, end: finalDur })),
              }
            : recompiled.scene;
        scene = fixLayerGeometryAndOverlap(
          fixTextContrast(
            ensureSceneMotionLanguage(baseScene, 'statement', i, scene.transitionOut),
            params.look
          )
        );
        qualityFixes += 1;
        actions.push('replaceWithStatement');
        check = inspectSceneQuality(params.meta, scene);
        if (check.inkOutOfRange && check.inkCoverage > 0.6) {
          recompiled = compileShotToScene(adapted, i, {
            look: params.look,
            aspect: params.aspect,
            width: params.width,
            height: params.height,
            language: params.language,
            duration: finalDur,
            fontScale: 0.94,
            shortenLevel: 1,
            heroScale: 1.25,
            addBackdrop: false,
            addExtraMotif: false,
            usedComponents: params.usedComponents,
          });
          neededWords = estimateSceneWords(recompiled.scene);
          finalDur = clamp(Math.max(safeDur, Number((neededWords / 3 + 0.85).toFixed(2))), 2.8, 16);
          baseScene =
            finalDur > recompiled.scene.duration
              ? {
                  ...recompiled.scene,
                  duration: finalDur,
                  layers: recompiled.scene.layers.map((l) => ({ ...l, end: finalDur })),
                }
              : recompiled.scene;
          scene = fixLayerGeometryAndOverlap(
            fixTextContrast(
              ensureSceneMotionLanguage(baseScene, 'statement', i, scene.transitionOut),
              params.look
            )
          );
          check = inspectSceneQuality(params.meta, scene);
        }
      }

      fixLogs.push(
        `Shot ${i + 1} (${kind}): [${actions.join(', ')}] ink ${initialCheck.inkCoverage.toFixed(2)}->${check.inkCoverage.toFixed(2)} passed=${check.passed}`
      );
    } else if (!check.passed) {
      if (check.lowContrast || check.blankFrame) {
        scene = fixTextContrast(scene, params.look);
        qualityFixes += 1;
      }
      if (check.clipped || check.overlapping || check.tinyFont) {
        scene = fixLayerGeometryAndOverlap(scene);
        qualityFixes += 1;
      }
      if (check.weakMotion) {
        scene = ensureSceneMotionLanguage(scene, kind, i, scene.transitionOut);
        qualityFixes += 1;
      }
    }

    outScenes.push(scene);
    // Yield back to UI thread between scenes
    await new Promise((resolve) => setTimeout(resolve, 0));
  }

  return { scenes: outScenes, qualityFixes, fixLogs };
}
