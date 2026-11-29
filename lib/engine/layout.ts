import { SceneBackground, SceneItem, SceneLayer } from '@/lib/sceneSchema';
import { AspectRatio } from '@/lib/types';
import { compileLeafComponent } from './components';
import { clamp, estimateWords, makeTextLayer, nextId, trackComponent } from './components/helpers';
import { compileUiShellChrome } from './components/uiKit';
import { compileShotFx } from './fxCompiler';
import { EngineLook } from './looks';
import { SCENE_KIND_SPECS, normalizeSceneKind } from './sceneKinds';
import {
  ArtElement,
  BlueprintShot,
  Box,
  ComponentCompileContext,
  SceneKind,
  SceneTreeNode,
} from './types';

export const SAFE_MARGIN = 0.092;
export const SAFE_BOX: Box = {
  x: SAFE_MARGIN,
  y: SAFE_MARGIN,
  w: 1 - SAFE_MARGIN * 2,
  h: 1 - SAFE_MARGIN * 2,
};

function asProps(p: unknown): Record<string, unknown> {
  return p && typeof p === 'object' && !Array.isArray(p) ? (p as Record<string, unknown>) : {};
}

function estimateNodeWeight(node: SceneTreeNode, isPortrait: boolean): number {
  const n = (node.n || '').trim().toLowerCase();
  const p = asProps(node.p);

  switch (n) {
    case 'spacer':
      return clamp(Number(p.h ?? p.size) || 0.08, 0.04, 0.25);
    case 'divider':
      return 0.06;
    case 'badge':
      return 0.11;
    case 'caption':
    case 'button':
    case 'toggle':
    case 'tabs':
    case 'app-bar':
    case 'search-bar':
    case 'progress':
    case 'progress-bar':
    case 'input':
      return 0.14;
    case 'notification':
      return 0.22;
    case 'banner':
      return 0.24;
    case 'title': {
      const words = estimateWords(p.text || p.title);
      return words > 6 ? 0.28 : 0.21;
    }
    case 'text': {
      const words = estimateWords(p.text || p.body);
      return words > 10 ? 0.28 : 0.21;
    }
    case 'quote':
      return 0.34;
    case 'number':
      return 0.34;
    case 'icon':
    case 'blob':
    case 'shape':
    case 'highlight':
      return 0.22;
    case 'pill-list':
      return 0.28;
    case 'donut':
    case 'stat-grid':
    case 'compare':
      return 0.44;
    case 'checklist':
    case 'steps':
    case 'timeline':
    case 'flow':
    case 'bar-chart':
    case 'line-chart':
    case 'table':
      return isPortrait ? 0.56 : 0.52;
    case 'phone':
    case 'browser':
    case 'window':
    case 'list':
    case 'video-card':
    case 'thumbnail-compare':
    case 'profile':
    case 'chat':
    case 'form':
    case 'settings-panel':
    case 'art':
      return 0.54;
    case 'stack': {
      const kids = Array.isArray(node.c) ? node.c : [];
      if (kids.length === 0) return 0.25;
      return clamp(
        kids.reduce((acc, ch) => acc + estimateNodeWeight(ch, isPortrait), 0),
        0.22,
        1.15
      );
    }
    case 'row':
    case 'split': {
      const kids = Array.isArray(node.c) ? node.c : [];
      if (kids.length === 0) return 0.32;
      return isPortrait ? 0.52 : Math.max(...kids.map((ch) => estimateNodeWeight(ch, isPortrait)));
    }
    case 'grid':
    case 'card':
    case 'frame': {
      const kids = Array.isArray(node.c) ? node.c : [];
      if (kids.length === 0) return 0.28;
      return clamp(
        kids.reduce((acc, ch) => acc + estimateNodeWeight(ch, isPortrait), 0) + 0.08,
        0.24,
        0.95
      );
    }
    default:
      return 0.26;
  }
}

export interface NodeCompileResult {
  layers: SceneLayer[];
  minDuration: number;
  readingWords: number;
}

export function layoutAndCompileNode(
  node: SceneTreeNode,
  box: Box,
  ctx: ComponentCompileContext,
  depth = 0
): NodeCompileResult {
  const safeBox: Box = {
    x: clamp(box.x, SAFE_MARGIN * 0.5, 0.9),
    y: clamp(box.y, SAFE_MARGIN * 0.5, 0.9),
    w: clamp(box.w, 0.08, 1 - clamp(box.x, SAFE_MARGIN * 0.5, 0.9) - SAFE_MARGIN * 0.5),
    h: clamp(box.h, 0.05, 1 - clamp(box.y, SAFE_MARGIN * 0.5, 0.9) - SAFE_MARGIN * 0.5),
  };

  if (node.id) {
    ctx.nodeBoxes.set(node.id, safeBox);
  }

  const n = (node.n || 'text').trim().toLowerCase();
  const p = asProps(node.p);
  const children = Array.isArray(node.c) ? node.c : [];
  const isPortrait = ctx.width < ctx.height;

  // Prevent unbounded recursion on malformed inputs
  if (depth > 8) {
    return { layers: [], minDuration: 1.5, readingWords: 0 };
  }

  // Wrapper focus effects (`pulse`, `shake`, `highlight`) when wrapping children
  if ((n === 'pulse' || n === 'shake' || n === 'highlight') && children.length > 0) {
    trackComponent(ctx, n);
    const inner = layoutAndCompileNode(
      children.length === 1 ? children[0] : { n: 'stack', p: { gap: 0.02 }, c: children },
      safeBox,
      ctx,
      depth + 1
    );
    if (n === 'highlight') {
      const hl = compileLeafComponent('highlight', p, safeBox, ctx);
      return {
        layers: [...(hl?.layers ?? []), ...inner.layers],
        minDuration: Math.max(inner.minDuration, 2.0),
        readingWords: inner.readingWords,
      };
    }
    const preset: 'shake' | 'pulse' = n === 'shake' ? 'shake' : 'pulse';
    const taggedLayers = inner.layers.map((layer) => ({
      ...layer,
      animations: [
        ...layer.animations,
        {
          preset,
          start: clamp(ctx.delay + 0.35, 0, Math.max(0, ctx.duration - 0.5)),
          duration: 0.75,
          easing: 'easeInOut' as const,
        },
      ],
    }));
    return {
      layers: taggedLayers,
      minDuration: inner.minDuration,
      readingWords: inner.readingWords,
    };
  }

  if (n === 'spacer') {
    trackComponent(ctx, 'spacer');
    return { layers: [], minDuration: 0, readingWords: 0 };
  }

  if (n === 'stack') {
    trackComponent(ctx, 'stack');
    if (children.length === 0) {
      return { layers: [], minDuration: 1.5, readingWords: 0 };
    }
    const gap = clamp(Number(p.gap) || 0.024, 0.01, 0.055);
    const totalGap = gap * Math.max(0, children.length - 1);
    const availH = Math.max(0.12, safeBox.h - totalGap);
    const weights = children.map((ch) => estimateNodeWeight(ch, isPortrait));
    const sumWeights = Math.max(0.1, weights.reduce((a, b) => a + b, 0));
    const isTopLevelCentered = depth === 0 || p.align === 'center';
    const naturalFill = isTopLevelCentered ? clamp(sumWeights * 0.85, 0.35, 1) : 1;
    const usedH = availH * naturalFill;
    let cursorY = safeBox.y + (availH - usedH) / 2;

    const layers: SceneLayer[] = [];
    let minDuration = 1.8;
    let readingWords = 0;

    children.forEach((child, idx) => {
      const sliceH = Math.max(0.055, usedH * (weights[idx] / sumWeights));
      const childBox: Box = {
        x: safeBox.x,
        y: cursorY,
        w: safeBox.w,
        h: Math.min(sliceH, safeBox.y + safeBox.h - cursorY),
      };
      const prevDelay = ctx.delay;
      ctx.delay = prevDelay + idx * 0.1;
      const compiled = layoutAndCompileNode(child, childBox, ctx, depth + 1);
      ctx.delay = prevDelay;
      layers.push(...compiled.layers);
      minDuration = Math.max(minDuration, compiled.minDuration);
      readingWords += compiled.readingWords;
      cursorY += sliceH + gap;
    });
    return { layers, minDuration, readingWords };
  }

  if (n === 'row') {
    trackComponent(ctx, 'row');
    if (children.length === 0) return { layers: [], minDuration: 1.5, readingWords: 0 };
    // On narrow portrait screens, rows with 3+ children stack into a clean grid
    if (isPortrait && children.length >= 3) {
      return layoutAndCompileNode(
        { n: 'grid', p: { cols: 2, gap: 0.024 }, c: children },
        safeBox,
        ctx,
        depth + 1
      );
    }
    const gap = clamp(Number(p.gap) || 0.025, 0.012, 0.06);
    const totalGap = gap * Math.max(0, children.length - 1);
    const colW = Math.max(0.16, (safeBox.w - totalGap) / children.length);
    const layers: SceneLayer[] = [];
    let minDuration = 1.8;
    let readingWords = 0;

    children.forEach((child, idx) => {
      const childBox: Box = {
        x: safeBox.x + idx * (colW + gap),
        y: safeBox.y,
        w: colW,
        h: safeBox.h,
      };
      const prevDelay = ctx.delay;
      ctx.delay = prevDelay + idx * 0.1;
      const compiled = layoutAndCompileNode(child, childBox, ctx, depth + 1);
      ctx.delay = prevDelay;
      layers.push(...compiled.layers);
      minDuration = Math.max(minDuration, compiled.minDuration);
      readingWords += compiled.readingWords;
    });
    return { layers, minDuration, readingWords };
  }

  if (n === 'grid') {
    trackComponent(ctx, 'grid');
    if (children.length === 0) return { layers: [], minDuration: 1.5, readingWords: 0 };
    const defaultCols = isPortrait ? Math.min(2, children.length) : Math.min(3, children.length);
    const cols = clamp(Number(p.cols) || defaultCols, 1, 3);
    const rows = Math.ceil(children.length / cols);
    const gap = clamp(Number(p.gap) || 0.024, 0.012, 0.05);
    const cellW = Math.max(0.16, (safeBox.w - gap * (cols - 1)) / cols);
    const cellH = Math.max(0.12, (safeBox.h - gap * (rows - 1)) / rows);

    const layers: SceneLayer[] = [];
    let minDuration = 2.2;
    let readingWords = 0;

    children.forEach((child, idx) => {
      const r = Math.floor(idx / cols);
      const c = idx % cols;
      const childBox: Box = {
        x: safeBox.x + c * (cellW + gap),
        y: safeBox.y + r * (cellH + gap),
        w: cellW,
        h: cellH,
      };
      const prevDelay = ctx.delay;
      ctx.delay = prevDelay + idx * 0.09;
      const compiled = layoutAndCompileNode(child, childBox, ctx, depth + 1);
      ctx.delay = prevDelay;
      layers.push(...compiled.layers);
      minDuration = Math.max(minDuration, compiled.minDuration);
      readingWords += compiled.readingWords;
    });
    return { layers, minDuration, readingWords };
  }

  if (n === 'split') {
    trackComponent(ctx, 'split');
    const first = children[0];
    const second = children[1];
    if (!first && !second) return { layers: [], minDuration: 2.0, readingWords: 0 };
    if (!second) return layoutAndCompileNode(first, safeBox, ctx, depth + 1);

    const verticalSplit = ctx.aspect === '9:16' || ctx.aspect === '4:5';
    const gap = 0.03;
    const box1: Box = verticalSplit
      ? { x: safeBox.x, y: safeBox.y, w: safeBox.w, h: safeBox.h * 0.44 }
      : { x: safeBox.x, y: safeBox.y, w: safeBox.w * 0.46, h: safeBox.h };
    const box2: Box = verticalSplit
      ? { x: safeBox.x, y: safeBox.y + safeBox.h * 0.44 + gap, w: safeBox.w, h: safeBox.h * 0.56 - gap }
      : { x: safeBox.x + safeBox.w * 0.46 + gap, y: safeBox.y, w: safeBox.w * 0.54 - gap, h: safeBox.h };

    const r1 = layoutAndCompileNode(first, box1, ctx, depth + 1);
    const prevDelay = ctx.delay;
    ctx.delay = prevDelay + 0.14;
    const r2 = layoutAndCompileNode(second, box2, ctx, depth + 1);
    ctx.delay = prevDelay;

    return {
      layers: [...r1.layers, ...r2.layers],
      minDuration: Math.max(r1.minDuration, r2.minDuration, 2.8),
      readingWords: r1.readingWords + r2.readingWords,
    };
  }

  if (n === 'card' || n === 'frame') {
    trackComponent(ctx, n);
    const cx = safeBox.x + safeBox.w / 2;
    const cy = safeBox.y + safeBox.h / 2;
    const bgFill = n === 'frame' ? ctx.look.surfaceAlt : ctx.look.surface;
    const bgLayer: SceneLayer = {
      id: nextId(ctx, n),
      type: 'shape',
      shape: 'roundRect',
      x: cx,
      y: cy,
      w: safeBox.w,
      h: safeBox.h,
      radius: n === 'frame' ? 24 : 20,
      fill: bgFill,
      stroke: p.accent ? ctx.look.accent : ctx.look.line,
      strokeWidth: p.accent ? 2.5 : 1.5,
      anchor: 'center',
      start: ctx.delay,
      end: ctx.duration,
      animations: [{ preset: 'popIn', start: ctx.delay, duration: 0.38, easing: 'backOut' }],
    };

    const padX = Math.min(0.032, safeBox.w * 0.08);
    const padY = Math.min(0.032, safeBox.h * 0.1);
    const innerBox: Box = {
      x: safeBox.x + padX,
      y: safeBox.y + padY,
      w: Math.max(0.14, safeBox.w - padX * 2),
      h: Math.max(0.08, safeBox.h - padY * 2),
    };

    if (children.length > 0) {
      const innerNode: SceneTreeNode =
        children.length === 1 ? children[0] : { n: 'stack', p: { gap: 0.02, align: 'center' }, c: children };
      const compiled = layoutAndCompileNode(innerNode, innerBox, ctx, depth + 1);
      return {
        layers: [bgLayer, ...compiled.layers],
        minDuration: Math.max(2.2, compiled.minDuration),
        readingWords: compiled.readingWords,
      };
    }

    // Handle direct props if Gemini wrote { n: 'card', p: { title, text } }
    const directNodes: SceneTreeNode[] = [];
    if (typeof p.title === 'string' && p.title.trim()) {
      directNodes.push({ n: 'title', p: { text: p.title, size: 'md' } });
    }
    if (typeof p.text === 'string' && p.text.trim()) {
      directNodes.push({ n: 'text', p: { text: p.text } });
    }
    if (directNodes.length > 0) {
      const compiled = layoutAndCompileNode(
        { n: 'stack', p: { gap: 0.018, align: 'center' }, c: directNodes },
        innerBox,
        ctx,
        depth + 1
      );
      return {
        layers: [bgLayer, ...compiled.layers],
        minDuration: Math.max(2.2, compiled.minDuration),
        readingWords: compiled.readingWords,
      };
    }
    return { layers: [bgLayer], minDuration: 1.8, readingWords: 0 };
  }

  if (n === 'phone' || n === 'browser' || n === 'window') {
    const shell = compileUiShellChrome(n, p, safeBox, ctx);
    if (children.length > 0) {
      const innerNode: SceneTreeNode =
        children.length === 1
          ? children[0]
          : { n: 'stack', p: { gap: 0.03, align: 'center' }, c: children };
      const compiled = layoutAndCompileNode(innerNode, shell.innerBox, ctx, depth + 1);
      return {
        layers: [...shell.layers, ...compiled.layers],
        minDuration: Math.max(2.6, compiled.minDuration),
        readingWords: shell.readingWords + compiled.readingWords,
      };
    }
    return {
      layers: shell.layers,
      minDuration: 2.4,
      readingWords: shell.readingWords,
    };
  }

  // Leaf component dispatch
  const leaf = compileLeafComponent(n, p, safeBox, ctx, node.id);
  if (leaf) {
    return leaf;
  }

  // Fallback for unknown component name: render children or text/icon cleanly
  if (children.length > 0) {
    return layoutAndCompileNode({ n: 'stack', p: { gap: 0.022 }, c: children }, safeBox, ctx, depth + 1);
  }
  const fallbackText =
    typeof p.text === 'string'
      ? p.text
      : typeof p.title === 'string'
        ? p.title
        : typeof p.label === 'string'
          ? p.label
          : '';
  if (fallbackText) {
    return {
      layers: [
        makeTextLayer(ctx, {
          idPrefix: 'fallback_txt',
          text: fallbackText,
          box: safeBox,
          fontSize: 34,
          fontWeight: '700',
          color: ctx.look.text,
          align: 'center',
          start: ctx.delay,
        }),
      ],
      minDuration: 2.2,
      readingWords: estimateWords(fallbackText),
    };
  }
  return (
    compileLeafComponent('icon', { name: 'sparkles', size: 64 }, safeBox, ctx) ?? {
      layers: [],
      minDuration: 1.5,
      readingWords: 0,
    }
  );
}

export interface CompiledShotResult {
  scene: SceneItem;
  kind: SceneKind;
  minDuration: number;
  readingWords: number;
  nodeBoxes: Map<string, Box>;
}

export function buildLookBackground(look: EngineLook, index: number): SceneBackground {
  const angle = 128 + ((index * 19) % 44);
  return {
    type: 'gradient',
    colors: [look.bg[0], look.bg[1]],
    angle,
    pattern: look.isLight ? 'paper' : index % 2 === 0 ? 'dots' : 'none',
    vignette: true,
    drift: true,
    blobs: [
      {
        x: index % 2 === 0 ? 0.16 : 0.84,
        y: index % 3 === 0 ? 0.2 : 0.78,
        r: 0.36,
        color: look.accent,
        opacity: 0.11,
      },
      {
        x: index % 2 === 0 ? 0.82 : 0.18,
        y: index % 3 === 0 ? 0.82 : 0.24,
        r: 0.3,
        color: look.accent2,
        opacity: 0.08,
      },
    ],
  };
}

export function compileShotToScene(
  shot: BlueprintShot,
  index: number,
  options: {
    look: EngineLook;
    aspect: AspectRatio;
    width: number;
    height: number;
    language: string;
    duration?: number;
    fontScale?: number;
    shortenLevel?: number;
    artMap?: Map<string, ArtElement[]>;
    usedComponents?: Record<string, number>;
  }
): CompiledShotResult {
  const kind = normalizeSceneKind(shot.k);
  const spec = SCENE_KIND_SPECS[kind];
  const initialDur = options.duration ?? Math.max(spec.minDuration, 3.6);
  const ctx: ComponentCompileContext = {
    look: options.look,
    aspect: options.aspect,
    width: options.width,
    height: options.height,
    language: options.language,
    duration: initialDur,
    delay: 0.08,
    fontScale: options.fontScale ?? 1,
    shortenLevel: options.shortenLevel ?? 0,
    artMap: options.artMap,
    nodeBoxes: new Map<string, Box>(),
    usedComponents: options.usedComponents ?? {},
    layerCounter: { count: 0 },
  };

  // Pre-collect fx typing/click targets so UI components can animate them
  if (Array.isArray(shot.fx) && shot.fx.length > 0) {
    const typingTargets = new Map<string, { t: number; text: string }>();
    const clickedTargets = new Map<string, number>();
    for (const item of shot.fx) {
      if (item.to && item.act === 'type' && typeof item.text === 'string') {
        typingTargets.set(item.to, { t: clamp(Number(item.t) || 0.9, 0.2, initialDur - 0.5), text: item.text });
      }
      if (item.to && item.act === 'click') {
        clickedTargets.set(item.to, clamp(Number(item.t) || 1.1, 0.2, initialDur - 0.3));
      }
    }
    ctx.screenState = { typingTargets, clickedTargets };
  }

  const rootTree: SceneTreeNode = shot.tree && typeof shot.tree === 'object'
    ? shot.tree
    : { n: 'title', p: { text: shot.say || 'Key Insight' } };

  const compiled = layoutAndCompileNode(rootTree, SAFE_BOX, ctx, 0);
  const fxCompiled = compileShotFx(shot.fx, ctx);
  const allLayers = [...compiled.layers, ...fxCompiled.extraLayers];

  const layers: SceneLayer[] =
    allLayers.length > 0
      ? allLayers
      : [
          makeTextLayer(ctx, {
            idPrefix: 'fallback',
            text: shot.say || 'Key Point',
            box: SAFE_BOX,
            fontSize: 42,
            fontWeight: '700',
            color: options.look.text,
            align: 'center',
          }),
        ];

  // Ensure every layer end time spans the scene duration
  const normalizedLayers = layers.map((l) => ({
    ...l,
    end: initialDur,
  }));

  const scene: SceneItem = {
    id: `scene_${index + 1}`,
    duration: initialDur,
    narration: (shot.say || '').trim(),
    background: buildLookBackground(options.look, index),
    transitionOut: { type: 'fade', duration: 0.45 },
    layers: normalizedLayers,
    ...(fxCompiled.camera ? { camera: fxCompiled.camera } : {}),
    kind,
    tree: rootTree,
    fx: shot.fx,
  };

  return {
    scene,
    kind,
    minDuration: Math.max(spec.minDuration, compiled.minDuration),
    readingWords: Math.max(compiled.readingWords, estimateWords(shot.say)),
    nodeBoxes: ctx.nodeBoxes,
  };
}
