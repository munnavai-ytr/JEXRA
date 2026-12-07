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
import { adaptShotKind, isCardFreeFamily, normalizeSceneKind } from './sceneKinds';
import { px, TOKENS } from './tokens';
import { ArtElement, BlueprintShot, LAYOUT_FAMILIES, LayoutFamily } from './types';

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
  longestStaticRunSec: number;
  longStaticHold: boolean;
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
  return words;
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
    // Analytical spatial-union fallback when Canvas2D is unavailable in headless Node
    const GRID = 40;
    const grid = new Float32Array(GRID * GRID);
    const markBox = (x0: number, y0: number, x1: number, y1: number, weight: number) => {
      if (weight <= 0) return;
      const gx0 = clamp(Math.floor(x0 * GRID), 0, GRID - 1);
      const gx1 = clamp(Math.floor(x1 * GRID), 0, GRID - 1);
      const gy0 = clamp(Math.floor(y0 * GRID), 0, GRID - 1);
      const gy1 = clamp(Math.floor(y1 * GRID), 0, GRID - 1);
      for (let gy = gy0; gy <= gy1; gy++) {
        for (let gx = gx0; gx <= gx1; gx++) {
          const idx = gy * GRID + gx;
          if (weight > grid[idx]) grid[idx] = weight;
        }
      }
    };

    for (const l of scene.layers) {
      const op = l.opacity ?? 1;
      if (op <= 0.08) continue;

      if (l.type === 'shape' && l.w && l.h) {
        const isHollow = !l.fill || l.fill === 'transparent';
        const shapeWeight = isHollow ? 0.22 : op >= 0.35 ? 0.86 : 0.68;
        markBox(l.x - l.w / 2, l.y - l.h / 2, l.x + l.w / 2, l.y + l.h / 2, shapeWeight);
      } else if (l.type === 'line' && l.w) {
        const lh = Math.max(0.015, l.h ?? 0.008);
        markBox(l.x - l.w / 2, l.y - lh / 2, l.x + l.w / 2, l.y + lh / 2, 0.75);
      } else if (l.type === 'text' && l.text) {
        const wNorm = clamp((l.maxWidth ?? 0.65) * 0.88, 0.14, 0.88);
        const linesEst = clamp(Math.ceil((l.text.length * ((l.fontSize ?? 48) / 1080) * 0.55) / wNorm), 1, 5);
        const hNorm = clamp(((l.fontSize ?? 48) / 1080) * 1.2 * linesEst, 0.04, 0.44);
        markBox(l.x - wNorm / 2, l.y - hNorm / 2, l.x + wNorm / 2, l.y + hNorm / 2, 0.52);
      } else if (l.type === 'icon' || l.type === 'path') {
        const sNorm = clamp((l.size ?? 120) / 1080, 0.03, 0.9);
        const pad = sNorm * 0.44;
        markBox(l.x - pad, l.y - pad, l.x + pad, l.y + pad, 0.42);
      }
    }

    let sum = 0;
    for (let k = 0; k < grid.length; k++) sum += grid[k];
    return clamp(Number((sum / grid.length).toFixed(3)), 0.05, 0.85);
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

/**
 * Measures the longest continuous span (in seconds) within a scene where
 * consecutive downscaled frames (0.5s apart) change by less than 0.5% of pixels,
 * ignoring subtle camera/background drift.
 */
export function measureLongestStaticRun(
  docMeta: Pick<SceneDocument['meta'], 'aspect' | 'width' | 'height' | 'fontFamily' | 'fps'>,
  scene: SceneItem
): number {
  const dur = Math.max(0.5, scene.duration);
  const dims =
    docMeta.width > 0 && docMeta.height > 0
      ? { width: docMeta.width, height: docMeta.height }
      : getDimensionsForAspect(docMeta.aspect, '480p');
  const shortTarget = 120;
  const scale = shortTarget / Math.min(dims.width, dims.height);
  const w = Math.max(72, Math.round(dims.width * scale));
  const h = Math.max(72, Math.round(dims.height * scale));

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
    // Analytical fallback when canvas 2D context is unavailable
    const hasIdleFg = scene.layers.some(
      (l) =>
        !l.id.startsWith('motif_') &&
        (l.animations ?? []).some(
          (a) =>
            (a.preset === 'float' || a.preset === 'pulse' || a.preset === 'spin') &&
            a.start <= dur * 0.55
        )
    );
    if (hasIdleFg) return 0.5;
    let latestAnimEnd = 0;
    for (const l of scene.layers) {
      if (l.id.startsWith('motif_')) continue;
      for (const a of l.animations ?? []) {
        latestAnimEnd = Math.max(latestAnimEnd, a.start + a.duration);
      }
      if (l.motion && l.motion.length > 1) {
        latestAnimEnd = Math.max(latestAnimEnd, l.motion[l.motion.length - 1].t);
      }
    }
    return Number(Math.max(0.5, dur - latestAnimEnd).toFixed(2));
  }

  const hasFocusZoom = Boolean(scene.camera?.some((k) => k.zoom > 1.2));
  const probeScene: SceneItem = {
    ...scene,
    background: { ...scene.background, drift: false },
    camera: hasFocusZoom ? scene.camera : undefined,
    transitionOut: { type: 'none', duration: 0 },
  };
  const probeDoc: SceneDocument = {
    meta: {
      title: 'Static Run Probe',
      aspect: docMeta.aspect,
      width: w,
      height: h,
      fps: docMeta.fps || 30,
      totalDuration: dur,
      language: 'en',
      palette: scene.background.colors,
      fontFamily: docMeta.fontFamily,
    },
    scenes: [probeScene],
  };

  const cache = createRendererCache();
  const sampleTimes: number[] = [];
  for (let t = 0.05; t <= dur - 0.05; t += 0.5) {
    sampleTimes.push(Number(t.toFixed(2)));
  }
  if (sampleTimes.length < 2) return 0.5;

  let prevData: Uint8ClampedArray | null = null;
  let currentStatic = 0;
  let maxStatic = 0;
  const totalPixels = Math.max(1, w * h);

  for (const t of sampleTimes) {
    renderFrame(ctx, probeDoc, t, w, h, {
      cache,
      lowEndMode: true,
    });
    const curData = ctx.getImageData(0, 0, w, h).data;
    if (prevData) {
      let diff = 0;
      for (let i = 0; i < curData.length; i += 4) {
        const delta =
          Math.abs(curData[i] - prevData[i]) +
          Math.abs(curData[i + 1] - prevData[i + 1]) +
          Math.abs(curData[i + 2] - prevData[i + 2]);
        if (delta > 16) diff += 1;
      }
      if (diff / totalPixels < 0.005) {
        currentStatic += 0.5;
        if (currentStatic > maxStatic) maxStatic = currentStatic;
      } else {
        currentStatic = 0;
      }
    }
    // Copy frame bytes since getImageData returns a snapshot buffer
    prevData = new Uint8ClampedArray(curData);
  }

  return Number(maxStatic.toFixed(2));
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

  // Structured multi-card OR card-free layout families
  const structuredOrFamilyHero = scene.layers.filter(
    (l) =>
      (l.type === 'shape' &&
        /^(chk_bg|step_card|cmp_a|tc_l|flow_n|sg_card|card|frame|pill_bg|tbl_row|vs_zone|csplit_top|poster_accent|cmp_vs_bg)_/.test(
          l.id
        )) ||
      (l.type === 'line' && /^(tl_line|div_numlist)_/.test(l.id)) ||
      (l.type === 'text' && /^numlist_num_/.test(l.id))
  );
  if (structuredOrFamilyHero.length >= 1) return false;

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
    if (
      (scene.layoutFamily === 'stat-poster' && /^stat_num(_|$)/.test(b.layerId)) ||
      (scene.layoutFamily === 'stat-poster' && classifyTextRole(b.layerId) === 'display')
    ) {
      return ratio < 0.2 - 0.002;
    }
    if (scene.layoutFamily === 'poster' && /^title_poster(_|$)/.test(b.layerId)) {
      return ratio < 0.09 - 0.002;
    }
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

  // Contrast check against containing opaque shape fill/gradient (if any) or scene base background
  const baseBgHex = scene.background.colors[0] || '#0B0B10';
  const lowContrast = scene.layers.some((layer, idx) => {
    if (layer.type !== 'text' || !layer.color) return false;
    let effectiveBg = baseBgHex;
    for (let j = idx - 1; j >= 0; j--) {
      const bgLayer = scene.layers[j];
      const bgColor = bgLayer.fill || bgLayer.gradient?.colors?.[0];
      if (bgLayer.type === 'shape' && (bgLayer.opacity ?? 1) >= 0.45 && bgColor && bgLayer.w && bgLayer.h) {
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
    const minRatio = 4.5;
    return wcagContrast(layer.color, effectiveBg) < minRatio;
  });

  // Reading duration check (on-screen visual words only; never narration)
  const words = estimateSceneWords(scene);
  const minReadingDur = words / 3.6 + 0.4;
  const tooShort = scene.duration < minReadingDur - 0.15;

  // V2 checks: Ink Coverage (0.16..0.60), hero presence/size, >=3 distinct motion types & <=0.3s start, 0 text-only, static hold <= 2.0s
  const inkCoverage = measureInkCoverage(docMeta, scene);
  const inkOutOfRange = inkCoverage < 0.16 || inkCoverage > 0.6;
  const heroMissingOrSmall = checkHeroMissingOrSmall(scene);
  const weakMotion =
    countDistinctMotionTypes(scene) < 3 || getEarliestForegroundChange(scene) > 0.3;
  const textOnly = isTextOnlyScene(scene);
  const longestStaticRunSec = measureLongestStaticRun(docMeta, scene);
  const longStaticHold = scene.duration > 2.2 && longestStaticRunSec > 2.0;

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
    !textOnly &&
    !longStaticHold;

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
    longestStaticRunSec,
    longStaticHold,
    boxes,
  };
}

function findEnclosingShapeColor(layers: SceneLayer[], idx: number, baseBg: string): string {
  const layer = layers[idx];
  for (let j = idx - 1; j >= 0; j--) {
    const bgLayer = layers[j];
    const bgColor = bgLayer.fill || bgLayer.gradient?.colors?.[0];
    if (bgLayer.type === 'shape' && (bgLayer.opacity ?? 1) >= 0.45 && bgColor && bgLayer.w && bgLayer.h) {
      const halfW = bgLayer.w / 2;
      const halfH = bgLayer.h / 2;
      if (
        layer.x >= bgLayer.x - halfW - 0.02 &&
        layer.x <= bgLayer.x + halfW + 0.02 &&
        layer.y >= bgLayer.y - halfH - 0.02 &&
        layer.y <= bgLayer.y + halfH + 0.02
      ) {
        return bgColor;
      }
    }
  }
  return baseBg;
}

function fixTextContrast(scene: SceneItem, look: EngineLook): SceneItem {
  const baseBgHex = scene.background.colors[0] || look.bg[0];
  const layers: SceneLayer[] = scene.layers.map((layer, idx) => {
    if (layer.type !== 'text') return layer;
    const effectiveBg = findEnclosingShapeColor(scene.layers, idx, baseBgHex);
    const fixedColor = ensureReadableColor(layer.color, effectiveBg, 4.5, look.text);
    const runs = layer.runs?.map((r) => ({
      ...r,
      color: ensureReadableColor(r.color ?? fixedColor, r.bg ?? effectiveBg, 4.5, fixedColor),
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

function attachProminentIdleMotion(scene: SceneItem): SceneItem {
  const candidates = scene.layers
    .map((layer, idx) => {
      if (layer.id.startsWith('motif_') || layer.id.startsWith('ink_backdrop')) {
        return { idx, score: -1 };
      }
      if (layer.type === 'text') {
        return { idx, score: (layer.fontSize ?? 32) / 50 + (layer.maxWidth ?? 0.4) * 2 + 2 };
      }
      if (layer.type === 'shape') {
        const area = (layer.w ?? 0.2) * (layer.h ?? 0.12);
        return { idx, score: area * 14 + 1.5 };
      }
      if (layer.type === 'icon' || layer.type === 'path' || layer.type === 'character') {
        return { idx, score: (layer.size ?? 100) / 300 + 1 };
      }
      return { idx, score: 0.2 };
    })
    .filter((c) => c.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, 3);

  const chosen = new Set(candidates.map((c) => c.idx));
  const nextLayers = scene.layers.map((layer, idx) => {
    if (!chosen.has(idx)) return layer;
    if ((layer.animations ?? []).some((a) => a.preset === 'float')) {
      return layer;
    }
    const startT = clamp(0.2, 0.15, Math.max(0.2, scene.duration * 0.25));
    return {
      ...layer,
      animations: [
        ...(layer.animations ?? []),
        { preset: 'float' as const, start: startT, duration: 1.8, easing: 'easeInOut' as const },
      ],
    };
  });

  return { ...scene, layers: nextLayers };
}

function splitSceneForStaticHold(scene: SceneItem, index: number): [SceneItem, SceneItem] {
  const half1 = Math.max(1.5, Number((scene.duration / 2).toFixed(2)));
  const half2 = Math.max(1.5, Number((scene.duration - half1).toFixed(2)));
  const minSecondStart = 0.1;
  const firstHalf: SceneItem = attachProminentIdleMotion({
    ...scene,
    id: `${scene.id}_a`,
    duration: half1,
    transitionOut: { type: index % 2 === 0 ? 'slide' : 'push', duration: 0.35 },
    layers: scene.layers.map((l) => ({
      ...l,
      end: half1,
      animations: (l.animations ?? []).map((a) => ({
        ...a,
        start: Math.min(a.start, Math.max(0, half1 - 0.5)),
      })),
    })),
  });
  const secondHalf: SceneItem = attachProminentIdleMotion({
    ...scene,
    id: `${scene.id}_b`,
    duration: half2,
    transitionOut: scene.transitionOut,
    layers: scene.layers.map((l, lIdx) => ({
      ...l,
      start: Math.max(minSecondStart, Math.min(l.start, 0.22 + lIdx * 0.04)),
      end: half2,
      animations: (l.animations ?? []).map((a) => ({
        ...a,
        start: Math.max(minSecondStart, Math.min(a.start, Math.max(minSecondStart, half2 - 0.45))),
      })),
    })),
  });
  return [firstHalf, secondHalf];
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
      scene.layoutFamily === 'stat-poster' && role === 'display'
        ? px(0.205)
        : scene.layoutFamily === 'poster' && /^title_poster(_|$)/.test(cur.id)
          ? px(0.092)
          : role === 'display'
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
  targetSeconds?: number;
  artMap?: Map<string, ArtElement[]>;
  usedComponents: Record<string, number>;
}): Promise<{ scenes: SceneItem[]; qualityFixes: number; staticFixes: number; fixLogs: string[] }> {
  const outScenes: SceneItem[] = [];
  let qualityFixes = 0;
  let staticFixes = 0;
  const fixLogs: string[] = [];
  const maxTotalCeiling =
    typeof params.targetSeconds === 'number' && params.targetSeconds > 0
      ? Number((1.03 * params.targetSeconds).toFixed(2))
      : Infinity;
  const minTotalFloor =
    typeof params.targetSeconds === 'number' && params.targetSeconds > 0
      ? params.targetSeconds >= 20
        ? Number((0.92 * params.targetSeconds).toFixed(2))
        : Number(Math.max(2, params.targetSeconds - 1).toFixed(2))
      : 0;

  const remainingDurationFrom = (idx: number): number =>
    params.scenes.slice(idx + 1).reduce((acc, s) => acc + s.duration, 0);

  const headroomForScene = (idx: number, currentDur: number): number => {
    if (!Number.isFinite(maxTotalCeiling)) return 7.0;
    const usedElsewhere =
      outScenes.reduce((acc, s) => acc + s.duration, 0) + remainingDurationFrom(idx);
    const maxAllowed = Math.max(currentDur, Number((maxTotalCeiling - usedElsewhere).toFixed(2)));
    return Math.min(7.0, maxAllowed);
  };

  for (let i = 0; i < params.scenes.length; i++) {
    let scene = params.scenes[i];
    const shot = params.shots[i];
    const kind = normalizeSceneKind(shot?.k ?? scene.kind);
    const initialCheck = inspectSceneQuality(params.meta, scene);
    let check = initialCheck;

    if (!check.passed && shot) {
      const actions: string[] = [];
      const sceneFam = LAYOUT_FAMILIES.includes(scene.layoutFamily as LayoutFamily)
        ? (scene.layoutFamily as LayoutFamily)
        : undefined;
      const activeFamily: LayoutFamily | undefined = shot.layoutFamily ?? sceneFam;
      const activeVariant = shot.layoutVariant ?? scene.layoutVariant;
      const cardFree = isCardFreeFamily(activeFamily);

      // 1. Scale hero / add motif (and backdrop only on card scenes) if hero missing/small or ink < 0.16
      if (check.heroMissingOrSmall || check.inkCoverage < 0.16) {
        const recompiled = compileShotToScene(shot, i, {
          look: params.look,
          aspect: params.aspect,
          width: params.width,
          height: params.height,
          language: params.language,
          duration: scene.duration,
          heroScale: 1.32,
          addBackdrop: !cardFree && check.inkCoverage < 0.16,
          addExtraMotif: check.inkCoverage < 0.16,
          layoutFamily: activeFamily,
          layoutVariant: activeVariant,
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
            addBackdrop: !cardFree && check.inkCoverage < 0.16,
            layoutFamily: activeFamily,
            layoutVariant: activeVariant,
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

      // 4. Add motif (and backdrop on cards) if ink still < 0.16, or trim if > 0.60
      if (check.inkOutOfRange) {
        const recompiled = compileShotToScene(shot, i, {
          look: params.look,
          aspect: params.aspect,
          width: params.width,
          height: params.height,
          language: params.language,
          duration: scene.duration,
          heroScale: check.inkCoverage < 0.16 ? 1.35 : 1.0,
          addBackdrop: !cardFree && check.inkCoverage < 0.16,
          addExtraMotif: check.inkCoverage < 0.16,
          layoutFamily: activeFamily,
          layoutVariant: activeVariant,
          artMap: params.artMap,
          usedComponents: params.usedComponents,
        });
        scene = ensureSceneMotionLanguage(recompiled.scene, kind, i, scene.transitionOut);
        qualityFixes += 1;
        actions.push(check.inkCoverage < 0.16 ? 'addMotif' : 'trimOverInk');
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
              colors: [params.look.bg[0], params.look.bg[1], params.look.bg[2]],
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

      // 6b. 4-step static-hold fix ladder (stage -> idle motion -> shorten -> split)
      if (check.longStaticHold) {
        // Step 1: re-compile with staged timing
        const restaged = compileShotToScene(shot, i, {
          look: params.look,
          aspect: params.aspect,
          width: params.width,
          height: params.height,
          language: params.language,
          duration: scene.duration,
          layoutFamily: activeFamily,
          layoutVariant: activeVariant,
          artMap: params.artMap,
          usedComponents: params.usedComponents,
        });
        scene = ensureSceneMotionLanguage(restaged.scene, kind, i, scene.transitionOut);
        staticFixes += 1;
        actions.push('staticStage');
        check = inspectSceneQuality(params.meta, scene);

        // Step 2: attach continuous idle float/pulse motion to prominent foreground layers
        if (check.longStaticHold) {
          scene = attachProminentIdleMotion(scene);
          staticFixes += 1;
          actions.push('staticIdleMotion');
          check = inspectSceneQuality(params.meta, scene);
        }

        // Step 3: shorten duration if reading floor and total-duration floor allow
        if (check.longStaticHold && scene.duration > 4.2) {
          const usedElsewhere =
            outScenes.reduce((acc, s) => acc + s.duration, 0) + remainingDurationFrom(i);
          const minDurForTotalFloor =
            minTotalFloor > 0 ? Math.max(0, Number((minTotalFloor - usedElsewhere).toFixed(2))) : 0;
          const minRead = clamp(estimateSceneWords(scene) / 3 + 0.6, 2.4, 6.2);
          const effectiveFloor = Math.max(minRead, minDurForTotalFloor);
          if (effectiveFloor < scene.duration - 0.35) {
            const shorter = clamp(
              Number(Math.min(scene.duration * 0.72, 6.2).toFixed(2)),
              effectiveFloor,
              6.5
            );
            scene = {
              ...scene,
              duration: shorter,
              layers: scene.layers.map((l) => ({ ...l, end: shorter })),
            };
            staticFixes += 1;
            actions.push(`staticShorten(${shorter}s)`);
            check = inspectSceneQuality(params.meta, scene);
          }
        }

        // Step 4: split into 2 complementary halves if still > 2.0s static
        if (check.longStaticHold && scene.duration > 3.6) {
          const [h1, h2] = splitSceneForStaticHold(scene, i);
          staticFixes += 1;
          qualityFixes += 1;
          actions.push('staticSplit2');
          fixLogs.push(
            `Shot ${i + 1} (${kind}): [${actions.join(', ')}] static=${initialCheck.longestStaticRunSec}s -> split`
          );
          outScenes.push(h1, h2);
          await new Promise((resolve) => setTimeout(resolve, 0));
          continue;
        }
      } else if (initialCheck.longStaticHold && !check.longStaticHold) {
        staticFixes += 1;
        actions.push('staticResolvedByRecompile');
      }

      // 7. Extend duration ONLY if budget headroom permits (never exceeding 1.03*T or 7.0s)
      if (check.tooShort) {
        const sceneCap = headroomForScene(i, scene.duration);
        const needed = clamp(
          Number((estimateSceneWords(scene) / 3.6 + 0.5).toFixed(2)),
          scene.duration,
          sceneCap
        );
        if (needed > scene.duration + 0.02) {
          scene = {
            ...scene,
            duration: needed,
            layers: scene.layers.map((l) => ({ ...l, end: needed })),
          };
          qualityFixes += 1;
          actions.push(`extendDur(${needed}s)`);
          check = inspectSceneQuality(params.meta, scene);
        }
      }

      // 8. Replace with clean visual statement shot if still failing (non-static issues)
      if (!check.passed && !check.longStaticHold && !check.tooShort) {
        const adapted = adaptShotKind(shot, 'statement', params.language);
        const sceneCap = headroomForScene(i, scene.duration);
        const safeDur = clamp(scene.duration, 1.8, sceneCap);
        const prevFam = outScenes[outScenes.length - 1]?.layoutFamily;
        const nextFam = params.scenes[i + 1]?.layoutFamily ?? params.shots[i + 1]?.layoutFamily;
        const fallbackCandidates: LayoutFamily[] =
          check.inkCoverage > 0.6
            ? ['poster', 'stat-poster', 'color-split']
            : ['color-split', 'poster', 'stat-poster'];
        const fallbackFamily: LayoutFamily =
          (activeFamily &&
          activeFamily !== 'card' &&
          activeFamily !== prevFam &&
          activeFamily !== nextFam &&
          check.inkCoverage <= 0.6
            ? activeFamily
            : fallbackCandidates.find((f) => f !== prevFam && f !== nextFam)) ??
          (prevFam === 'poster' ? 'color-split' : 'poster');
        let recompiled = compileShotToScene(adapted, i, {
          look: params.look,
          aspect: params.aspect,
          width: params.width,
          height: params.height,
          language: params.language,
          duration: safeDur,
          fontScale: 0.94,
          shortenLevel: 1,
          heroScale: check.inkCoverage > 0.6 ? 1.0 : 1.25,
          addBackdrop: false,
          addExtraMotif: check.inkCoverage < 0.16,
          layoutFamily: fallbackFamily,
          layoutVariant: 0,
          usedComponents: params.usedComponents,
        });
        const neededWords = estimateSceneWords(recompiled.scene);
        const finalDur = clamp(
          Math.max(safeDur, Number((neededWords / 3.6 + 0.55).toFixed(2))),
          1.8,
          sceneCap
        );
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
            heroScale: 1.2,
            addBackdrop: false,
            addExtraMotif: false,
            layoutFamily: fallbackFamily,
            layoutVariant: 0,
            usedComponents: params.usedComponents,
          });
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
        `Shot ${i + 1} (${kind}): [${actions.join(', ')}] ink ${initialCheck.inkCoverage.toFixed(2)}->${check.inkCoverage.toFixed(2)} static=${initialCheck.longestStaticRunSec}s->${check.longestStaticRunSec}s passed=${check.passed}`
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
      if (check.longStaticHold) {
        scene = attachProminentIdleMotion(scene);
        staticFixes += 1;
      }
    }

    outScenes.push(scene);
    // Yield back to UI thread between scenes
    await new Promise((resolve) => setTimeout(resolve, 0));
  }

  return { scenes: outScenes, qualityFixes, staticFixes, fixLogs };
}
