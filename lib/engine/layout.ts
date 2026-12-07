import { SceneBackground, SceneItem, SceneLayer } from '@/lib/sceneSchema';
import { AspectRatio } from '@/lib/types';
import { compileLeafComponent } from './components';
import { compileCardFreeFamily } from './components/familyBuilders';
import { clamp, estimateWords, makeTextLayer, nextId, trackComponent } from './components/helpers';
import { compileUiShellChrome } from './components/uiKit';
import { compileShotFx } from './fxCompiler';
import { getLabels } from './labels';
import { EngineLook, resolveSurfaceTone } from './looks';
import {
  SCENE_KIND_SPECS,
  getShotTextSeed,
  isCardFreeFamily,
  normalizeSceneKind,
  pickLayoutVariant,
} from './sceneKinds';
import { buildDesignTokens, sizeFor, spaceY, TOKENS } from './tokens';
import {
  ArtElement,
  BlueprintShot,
  Box,
  ComponentCompileContext,
  LayoutFamily,
  SceneKind,
  SceneTreeNode,
} from './types';
import { countPrimaryWords } from './wordBudget';

export const SAFE_MARGIN = 0.08;
export const SAFE_BOX: Box = {
  x: SAFE_MARGIN,
  y: SAFE_MARGIN,
  w: 1 - SAFE_MARGIN * 2,
  h: 1 - SAFE_MARGIN * 2,
};

export function resolveGap(rawGap: unknown, ctx: ComponentCompileContext, fallbackToken: number): number {
  if (rawGap === 'xs' || rawGap === 'sm' || rawGap === 'md' || rawGap === 'lg') {
    return clamp(spaceY(TOKENS.space[rawGap], ctx), 0.008, 0.08);
  }
  const num = Number(rawGap);
  if (Number.isFinite(num) && num > 0) {
    return clamp(num, 0.008, 0.08);
  }
  return clamp(spaceY(fallbackToken, ctx), 0.008, 0.08);
}

/**
 * Computes dedicated Hero + Text regions:
 * - Portrait (9:16, 4:5): hero occupies upper ~48% of SAFE_BOX, text fills lower ~49%.
 * - Landscape / Square (16:9, 1:1): alternating left/right split (42% hero / 54% text).
 */
export function heroBox(
  kind: SceneKind,
  aspect: AspectRatio,
  index: number
): { hero: Box; text: Box; heroOnLeft: boolean } {
  const isPortrait = aspect === '9:16' || aspect === '4:5';
  if (isPortrait) {
    const heroRatio = kind === 'stat' || kind === 'cta' || kind === 'hook' ? 0.48 : 0.46;
    const gap = 0.03;
    const heroH = SAFE_BOX.h * heroRatio;
    return {
      hero: { x: SAFE_BOX.x, y: SAFE_BOX.y, w: SAFE_BOX.w, h: heroH },
      text: {
        x: SAFE_BOX.x,
        y: SAFE_BOX.y + heroH + gap,
        w: SAFE_BOX.w,
        h: Math.max(0.24, SAFE_BOX.h - heroH - gap),
      },
      heroOnLeft: true,
    };
  }
  const heroOnLeft = index % 2 === 0;
  const gap = 0.04;
  const heroW = SAFE_BOX.w * 0.42;
  const textW = SAFE_BOX.w - heroW - gap;
  return heroOnLeft
    ? {
        hero: { x: SAFE_BOX.x, y: SAFE_BOX.y, w: heroW, h: SAFE_BOX.h },
        text: { x: SAFE_BOX.x + heroW + gap, y: SAFE_BOX.y, w: textW, h: SAFE_BOX.h },
        heroOnLeft: true,
      }
    : {
        text: { x: SAFE_BOX.x, y: SAFE_BOX.y, w: textW, h: SAFE_BOX.h },
        hero: { x: SAFE_BOX.x + textW + gap, y: SAFE_BOX.y, w: heroW, h: SAFE_BOX.h },
        heroOnLeft: false,
      };
}

function isHeroAnchorNode(node: SceneTreeNode | undefined): boolean {
  if (!node) return false;
  const name = (node.n || '').trim().toLowerCase();
  return name === 'icon' || name === 'art' || name === 'blob' || name === 'shape' || name === 'donut';
}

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
      const isXl = String(p.size || '').toLowerCase() === 'xl';
      if (isXl || words > 5) return 0.34;
      return words > 3 ? 0.28 : 0.22;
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
    // Depth-0 hero anchor layout: put icon/art hero cleanly in heroBox and remaining stack in textBox
    if (depth === 0 && children.length >= 2 && isHeroAnchorNode(children[0])) {
      const hb = heroBox('statement', ctx.aspect, ctx.shotIndex ?? 0);
      const heroNode: SceneTreeNode =
        children[0].n.toLowerCase() === 'icon'
          ? { ...children[0], p: { ...asProps(children[0].p), role: 'hero', hero: true } }
          : children[0];
      const textKids = children.slice(1);
      const textNode: SceneTreeNode =
        textKids.length === 1
          ? textKids[0]
          : { n: 'stack', p: { gap: p.gap ?? 'sm', align: p.align ?? 'center' }, c: textKids };
      const heroRes = layoutAndCompileNode(heroNode, hb.hero, ctx, depth + 1);
      const prevDelay = ctx.delay;
      ctx.delay = prevDelay + 0.1;
      const textRes = layoutAndCompileNode(textNode, hb.text, ctx, depth + 1);
      ctx.delay = prevDelay;
      return {
        layers: [...heroRes.layers, ...textRes.layers],
        minDuration: Math.max(heroRes.minDuration, textRes.minDuration),
        readingWords: heroRes.readingWords + textRes.readingWords,
      };
    }

    const gap = resolveGap(p.gap, ctx, depth === 0 && children.length <= 4 ? TOKENS.space.sm : TOKENS.space.xs);
    const totalGap = gap * Math.max(0, children.length - 1);
    const availH = Math.max(0.12, safeBox.h - totalGap);
    const weights = children.map((ch) => estimateNodeWeight(ch, isPortrait));
    const sumWeights = Math.max(0.1, weights.reduce((a, b) => a + b, 0));
    const isTopLevelCentered = depth === 0 || p.align === 'center';
    const minFill = depth === 0 ? 0.74 : 0.56;
    const naturalFill = isTopLevelCentered ? clamp(sumWeights * 1.05, minFill, 1) : 1;
    const usedH = availH * naturalFill;
    let cursorY = safeBox.y + (availH - usedH) / 2;

    const layers: SceneLayer[] = [];
    let minDuration = 1.8;
    let readingWords = 0;

    children.forEach((child, idx) => {
      const sliceH = Math.max(0.06, usedH * (weights[idx] / sumWeights));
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
    const gap = 0.032;
    const hb = depth === 0 ? heroBox('split', ctx.aspect, ctx.shotIndex ?? 0) : null;
    const box1: Box = hb
      ? hb.hero
      : verticalSplit
        ? { x: safeBox.x, y: safeBox.y, w: safeBox.w, h: safeBox.h * 0.45 }
        : { x: safeBox.x, y: safeBox.y, w: safeBox.w * 0.44, h: safeBox.h };
    const box2: Box = hb
      ? hb.text
      : verticalSplit
        ? { x: safeBox.x, y: safeBox.y + safeBox.h * 0.45 + gap, w: safeBox.w, h: safeBox.h * 0.55 - gap }
        : { x: safeBox.x + safeBox.w * 0.44 + gap, y: safeBox.y, w: safeBox.w * 0.56 - gap, h: safeBox.h };

    const r1 = layoutAndCompileNode(first, box1, ctx, depth + 1);
    const prevDelay = ctx.delay;
    ctx.delay = prevDelay + 0.12;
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
    const bgFill = resolveSurfaceTone(
      ctx.look,
      depth + (ctx.shotIndex ?? 0) + (n === 'frame' ? 1 : 0)
    );
    const bgLayer: SceneLayer = {
      id: nextId(ctx, n),
      type: 'shape',
      shape: 'roundRect',
      x: cx,
      y: cy,
      w: safeBox.w,
      h: safeBox.h,
      radius: sizeFor(n === 'frame' ? 'radius' : 'radius-sm', ctx),
      fill: bgFill,
      stroke: p.accent ? ctx.look.accent : ctx.look.line,
      strokeWidth: sizeFor(p.accent ? 'stroke' : 'stroke-thin', ctx),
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

    const prevSurfaceBg = ctx.surfaceBg;
    ctx.surfaceBg = bgFill;
    try {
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
    } finally {
      ctx.surfaceBg = prevSurfaceBg;
    }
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
          fontSize: sizeFor('title', ctx, safeBox),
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
    compileLeafComponent('shape', { shape: 'roundRect', fill: ctx.look.accent, w: 0.16, h: 0.012 }, safeBox, ctx) ?? {
      layers: [],
      minDuration: 1.5,
      readingWords: 0,
    }
  );
}

export interface CompiledShotResult {
  scene: SceneItem;
  kind: SceneKind;
  layoutFamily: LayoutFamily;
  layoutVariant: number;
  minDuration: number;
  readingWords: number;
  nodeBoxes: Map<string, Box>;
}

const MOTIF_CORNERS: Array<'tl' | 'tr' | 'bl' | 'br'> = ['tr', 'bl', 'tl', 'br'];

export function buildLookBackground(look: EngineLook, index: number): SceneBackground {
  const angle = 124 + ((index * 23) % 52);
  const flip = index % 2 === 0;
  return {
    type: 'gradient',
    colors: [look.bg[0], look.bg[1], look.bg[2]],
    angle,
    pattern: 'paper',
    grain: true,
    vignette: true,
    drift: true,
    motif: {
      kind: index % 2 === 0 ? 'rings' : 'dots',
      corner: MOTIF_CORNERS[index % MOTIF_CORNERS.length],
      color: index % 2 === 0 ? look.accent : look.accent2,
      opacity: look.isLight ? 0.14 : 0.12,
    },
    blobs: [
      {
        x: flip ? 0.16 : 0.84,
        y: index % 3 === 0 ? 0.18 : 0.78,
        r: 0.4,
        color: look.accent,
        opacity: 0.13,
        speed: 0.55,
      },
      {
        x: flip ? 0.84 : 0.16,
        y: index % 3 === 0 ? 0.8 : 0.22,
        r: 0.34,
        color: look.accent2,
        opacity: 0.1,
        speed: 0.9,
      },
      {
        x: 0.5 + ((index % 3) - 1) * 0.14,
        y: flip ? 0.52 : 0.44,
        r: 0.32,
        color: look.accent,
        opacity: 0.06,
        speed: 1.25,
      },
    ],
  };
}

function buildEdgeMotifLayers(
  ctx: ComponentCompileContext,
  index: number,
  extraMotif?: boolean
): SceneLayer[] {
  const corner = index % 4;
  const motifColor = index % 2 === 0 ? ctx.look.accent : ctx.look.accent2;
  const barW = ctx.width < ctx.height ? 0.14 : 0.09;
  const xPos = corner === 0 || corner === 2 ? 0.04 + barW / 2 : 0.96 - barW / 2;
  const yPos = corner < 2 ? 0.042 : 0.958;
  const layers: SceneLayer[] = [
    {
      id: nextId(ctx, 'motif_edge'),
      type: 'line',
      x: xPos,
      y: yPos,
      w: barW,
      h: 0.006,
      fill: motifColor,
      opacity: 0.45,
      anchor: 'center',
      start: 0.04,
      end: ctx.duration,
      animations: [{ preset: 'drawOn', start: 0.04, duration: 0.45, easing: 'easeOut' }],
    },
  ];
  if (extraMotif) {
    const oppX = corner === 0 || corner === 2 ? 0.92 : 0.08;
    const oppY = corner < 2 ? 0.92 : 0.08;
    layers.push({
      id: nextId(ctx, 'motif_extra'),
      type: 'shape',
      shape: 'circle',
      x: oppX,
      y: oppY,
      w: 0.12,
      h: ((0.12 * ctx.width) / Math.max(1, ctx.height)),
      fill: ctx.look.accent2,
      stroke: ctx.look.accent,
      strokeWidth: sizeFor('stroke-thin', ctx),
      opacity: 0.28,
      anchor: 'center',
      start: 0.06,
      end: ctx.duration,
      animations: [{ preset: 'popIn', start: 0.06, duration: 0.4, easing: 'backOut' }],
    });
  }
  return layers;
}

function buildTextBackdropLayer(
  ctx: ComponentCompileContext,
  layers: SceneLayer[]
): SceneLayer | null {
  const textLayers = layers.filter((l) => l.type === 'text');
  if (textLayers.length === 0) return null;
  const minY = Math.min(...textLayers.map((l) => l.y));
  const maxY = Math.max(...textLayers.map((l) => l.y));
  const cardCy = clamp((minY + maxY) / 2, 0.2, 0.82);
  const cardH = clamp(maxY - minY + 0.22, 0.26, 0.56);
  return {
    id: nextId(ctx, 'ink_backdrop'),
    type: 'shape',
    shape: 'roundRect',
    x: 0.5,
    y: cardCy,
    w: 0.84,
    h: cardH,
    radius: sizeFor('radius', ctx),
    fill: ctx.look.surface,
    stroke: ctx.look.line,
    strokeWidth: sizeFor('stroke-thin', ctx),
    opacity: 0.82,
    anchor: 'center',
    start: 0.04,
    end: ctx.duration,
    animations: [{ preset: 'popIn', start: 0.04, duration: 0.36, easing: 'backOut' }],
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
    heroScale?: number;
    addBackdrop?: boolean;
    addExtraMotif?: boolean;
    layoutFamily?: LayoutFamily;
    layoutVariant?: number;
    artMap?: Map<string, ArtElement[]>;
    usedComponents?: Record<string, number>;
  }
): CompiledShotResult {
  const kind = normalizeSceneKind(shot.k);
  const spec = SCENE_KIND_SPECS[kind];
  const initialDur = options.duration ?? Math.max(spec.minDuration, 3.6);
  const tokens = buildDesignTokens(options.width, options.height);
  const labels = getLabels(options.language);
  const rootTree: SceneTreeNode =
    shot.tree && typeof shot.tree === 'object'
      ? shot.tree
      : { n: 'title', p: { text: shot.say || labels.keyIdea } };

  const chosenVariant =
    options.layoutFamily
      ? {
          family: options.layoutFamily,
          variantIndex: options.layoutVariant ?? shot.layoutVariant ?? 0,
        }
      : shot.layoutFamily
        ? {
            family: shot.layoutFamily,
            variantIndex: shot.layoutVariant ?? 0,
          }
        : pickLayoutVariant(kind, index, getShotTextSeed(shot), { tree: rootTree });

  const layoutFamily: LayoutFamily = chosenVariant.family;
  const layoutVariant = chosenVariant.variantIndex;
  const cardFree = isCardFreeFamily(layoutFamily);

  const ctx: ComponentCompileContext = {
    look: options.look,
    aspect: options.aspect,
    width: options.width,
    height: options.height,
    S: tokens.S,
    tokens,
    language: options.language,
    duration: initialDur,
    delay: 0.08,
    fontScale: options.fontScale ?? 1,
    shortenLevel: options.shortenLevel ?? 0,
    heroScale: options.heroScale,
    shotIndex: index,
    layoutFamily,
    layoutVariant,
    artMap: options.artMap,
    nodeBoxes: new Map<string, Box>(),
    usedComponents: options.usedComponents ?? {},
    layerCounter: { count: 0 },
  };

  // Scale fx timestamps proportionally if any fx event exceeds 0.85 * duration
  const rawFx = Array.isArray(shot.fx) ? shot.fx : undefined;
  let effectiveFx = rawFx;
  if (rawFx && rawFx.length > 0) {
    const maxFxT = rawFx.reduce((mx, item) => Math.max(mx, Number(item.t) || 0), 0);
    const fxCap = initialDur * 0.85;
    if (maxFxT > fxCap && maxFxT > 0) {
      const scale = fxCap / maxFxT;
      effectiveFx = rawFx.map((item) =>
        typeof item.t === 'number'
          ? { ...item, t: Number(Math.max(0.1, item.t * scale).toFixed(2)) }
          : item
      );
    }
  }

  // Pre-collect fx typing/click targets so UI components can animate them
  if (Array.isArray(effectiveFx) && effectiveFx.length > 0) {
    const typingTargets = new Map<string, { t: number; text: string }>();
    const clickedTargets = new Map<string, number>();
    for (const item of effectiveFx) {
      if (item.to && item.act === 'type' && typeof item.text === 'string') {
        typingTargets.set(item.to, { t: clamp(Number(item.t) || 0.9, 0.2, initialDur - 0.5), text: item.text });
      }
      if (item.to && item.act === 'click') {
        clickedTargets.set(item.to, clamp(Number(item.t) || 1.1, 0.2, initialDur - 0.3));
      }
    }
    ctx.screenState = { typingTargets, clickedTargets };
  }

  // Card-free layout families compile cleanly without enclosing rounded-card wrappers;
  // explicit `art` shots or `'card'` family (ui-demo / chart / flow / table) use tree compilation.
  const hasExplicitArt =
    Boolean(shot.needsArt?.length) && Boolean(options.artMap && options.artMap.size > 0);
  const compiled =
    layoutFamily !== 'card' && !hasExplicitArt
      ? compileCardFreeFamily(layoutFamily, layoutVariant, shot, ctx)
      : layoutAndCompileNode(rootTree, SAFE_BOX, ctx, 0);

  if (layoutFamily !== 'card') {
    trackComponent(ctx, `family:${layoutFamily}`);
  }

  const fxCompiled = compileShotFx(effectiveFx, ctx);
  const motifLayers = buildEdgeMotifLayers(ctx, index, options.addExtraMotif);
  // Never wrap card-free scenes inside an `ink_backdrop` rounded card
  const backdropLayer = !cardFree && options.addBackdrop ? buildTextBackdropLayer(ctx, compiled.layers) : null;
  const allLayers = [
    ...motifLayers,
    ...(backdropLayer ? [backdropLayer] : []),
    ...compiled.layers,
    ...fxCompiled.extraLayers,
  ];

  const layers: SceneLayer[] =
    allLayers.length > 0
      ? allLayers
      : [
          makeTextLayer(ctx, {
            idPrefix: 'fallback',
            text: shot.say || labels.keyPoint,
            box: SAFE_BOX,
            fontSize: sizeFor('headline', ctx, SAFE_BOX),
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
    layoutFamily,
    layoutVariant,
    cardFree,
    tree: rootTree,
    fx: effectiveFx,
  };

  return {
    scene,
    kind,
    layoutFamily,
    layoutVariant,
    minDuration: Math.max(spec.minDuration, compiled.minDuration),
    readingWords: Math.max(compiled.readingWords, countPrimaryWords(rootTree)),
    nodeBoxes: ctx.nodeBoxes,
  };
}
