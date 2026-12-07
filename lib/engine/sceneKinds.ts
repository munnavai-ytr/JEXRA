import { pickIcon } from './iconPicker';
import { getLabels } from './labels';
import { BlueprintShot, LayoutFamily, SCENE_KINDS, SceneKind, SceneTreeNode } from './types';

export type SceneKindFamily = 'hero' | 'editorial' | 'data' | 'process' | 'ui';

export interface LayoutVariantSpec {
  id: string;
  family: LayoutFamily;
  variantIndex: number;
}

export interface SceneKindSpec {
  kind: SceneKind;
  family: SceneKindFamily;
  minDuration: number;
  defaultCamera: 'pushIn' | 'driftLeft' | 'driftRight' | 'subtleZoom';
  similarKinds: SceneKind[];
  variants: LayoutVariantSpec[];
}

export const CARD_ALLOWED_KINDS = new Set<SceneKind>(['ui-demo', 'chart', 'flow']);

export function isCardFreeFamily(family?: string | null): boolean {
  return family !== 'card';
}

export function seededHash(str: string): number {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

export const SCENE_KIND_SPECS: Record<SceneKind, SceneKindSpec> = {
  hook: {
    kind: 'hook',
    family: 'hero',
    minDuration: 2.6,
    defaultCamera: 'pushIn',
    similarKinds: ['title', 'statement', 'split'],
    variants: [
      { id: 'hook-poster-center', family: 'poster', variantIndex: 0 },
      { id: 'hook-color-split', family: 'color-split', variantIndex: 1 },
      { id: 'hook-poster-editorial', family: 'poster', variantIndex: 2 },
    ],
  },
  title: {
    kind: 'title',
    family: 'hero',
    minDuration: 2.5,
    defaultCamera: 'subtleZoom',
    similarKinds: ['hook', 'statement', 'split'],
    variants: [
      { id: 'title-poster-bold', family: 'poster', variantIndex: 0 },
      { id: 'title-color-split', family: 'color-split', variantIndex: 1 },
      { id: 'title-poster-ruled', family: 'poster', variantIndex: 2 },
    ],
  },
  cta: {
    kind: 'cta',
    family: 'hero',
    minDuration: 3.0,
    defaultCamera: 'pushIn',
    similarKinds: ['statement', 'quote', 'split'],
    variants: [
      { id: 'cta-poster-action', family: 'poster', variantIndex: 0 },
      { id: 'cta-color-split', family: 'color-split', variantIndex: 1 },
      { id: 'cta-poster-clean', family: 'poster', variantIndex: 2 },
    ],
  },
  statement: {
    kind: 'statement',
    family: 'editorial',
    minDuration: 2.4,
    defaultCamera: 'driftRight',
    similarKinds: ['quote', 'split', 'stat'],
    variants: [
      { id: 'statement-poster', family: 'poster', variantIndex: 0 },
      { id: 'statement-color-split', family: 'color-split', variantIndex: 1 },
      { id: 'statement-poster-left', family: 'poster', variantIndex: 2 },
    ],
  },
  quote: {
    kind: 'quote',
    family: 'editorial',
    minDuration: 2.8,
    defaultCamera: 'driftLeft',
    similarKinds: ['statement', 'split', 'hook'],
    variants: [
      { id: 'quote-poster-editorial', family: 'poster', variantIndex: 0 },
      { id: 'quote-color-split', family: 'color-split', variantIndex: 1 },
      { id: 'quote-poster-minimal', family: 'poster', variantIndex: 2 },
    ],
  },
  split: {
    kind: 'split',
    family: 'editorial',
    minDuration: 3.0,
    defaultCamera: 'subtleZoom',
    similarKinds: ['statement', 'compare', 'steps'],
    variants: [
      { id: 'split-color-band', family: 'color-split', variantIndex: 0 },
      { id: 'split-poster-side', family: 'poster', variantIndex: 1 },
      { id: 'split-color-invert', family: 'color-split', variantIndex: 2 },
    ],
  },
  gallery: {
    kind: 'gallery',
    family: 'editorial',
    minDuration: 3.2,
    defaultCamera: 'driftRight',
    similarKinds: ['split', 'checklist', 'steps'],
    variants: [
      { id: 'gallery-numeral-list', family: 'numeral-list', variantIndex: 0 },
      { id: 'gallery-color-split', family: 'color-split', variantIndex: 1 },
      { id: 'gallery-poster-grid', family: 'poster', variantIndex: 2 },
    ],
  },
  stat: {
    kind: 'stat',
    family: 'data',
    minDuration: 2.8,
    defaultCamera: 'pushIn',
    similarKinds: ['compare', 'statement', 'split'],
    variants: [
      { id: 'stat-poster-center', family: 'stat-poster', variantIndex: 0 },
      { id: 'stat-poster-glyph', family: 'stat-poster', variantIndex: 1 },
      { id: 'stat-color-split', family: 'color-split', variantIndex: 2 },
    ],
  },
  chart: {
    kind: 'chart',
    family: 'data',
    minDuration: 3.2,
    defaultCamera: 'subtleZoom',
    similarKinds: ['stat', 'compare', 'split'],
    variants: [
      { id: 'chart-card-elevated', family: 'card', variantIndex: 0 },
      { id: 'chart-card-editorial', family: 'card', variantIndex: 1 },
      { id: 'chart-card-accent', family: 'card', variantIndex: 2 },
    ],
  },
  compare: {
    kind: 'compare',
    family: 'data',
    minDuration: 3.4,
    defaultCamera: 'driftLeft',
    similarKinds: ['split', 'stat', 'steps'],
    variants: [
      { id: 'compare-versus-split', family: 'versus', variantIndex: 0 },
      { id: 'compare-versus-invert', family: 'versus', variantIndex: 1 },
      { id: 'compare-color-split', family: 'color-split', variantIndex: 2 },
    ],
  },
  steps: {
    kind: 'steps',
    family: 'process',
    minDuration: 3.4,
    defaultCamera: 'subtleZoom',
    similarKinds: ['checklist', 'timeline', 'split'],
    variants: [
      { id: 'steps-numeral-rows', family: 'numeral-list', variantIndex: 0 },
      { id: 'steps-numeral-spine', family: 'numeral-list', variantIndex: 1 },
      { id: 'steps-color-split', family: 'color-split', variantIndex: 2 },
    ],
  },
  checklist: {
    kind: 'checklist',
    family: 'process',
    minDuration: 3.2,
    defaultCamera: 'driftRight',
    similarKinds: ['steps', 'timeline', 'compare'],
    variants: [
      { id: 'checklist-numeral-list', family: 'numeral-list', variantIndex: 0 },
      { id: 'checklist-numeral-ruled', family: 'numeral-list', variantIndex: 1 },
      { id: 'checklist-color-split', family: 'color-split', variantIndex: 2 },
    ],
  },
  timeline: {
    kind: 'timeline',
    family: 'process',
    minDuration: 3.4,
    defaultCamera: 'driftLeft',
    similarKinds: ['steps', 'checklist', 'split'],
    variants: [
      { id: 'timeline-numeral-open', family: 'numeral-list', variantIndex: 0 },
      { id: 'timeline-numeral-milestones', family: 'numeral-list', variantIndex: 1 },
      { id: 'timeline-color-split', family: 'color-split', variantIndex: 2 },
    ],
  },
  flow: {
    kind: 'flow',
    family: 'process',
    minDuration: 3.4,
    defaultCamera: 'subtleZoom',
    similarKinds: ['steps', 'timeline', 'checklist'],
    variants: [
      { id: 'flow-card-nodes', family: 'card', variantIndex: 0 },
      { id: 'flow-numeral-list', family: 'numeral-list', variantIndex: 1 },
      { id: 'flow-color-split', family: 'color-split', variantIndex: 2 },
    ],
  },
  'ui-demo': {
    kind: 'ui-demo',
    family: 'ui',
    minDuration: 3.8,
    defaultCamera: 'subtleZoom',
    similarKinds: ['split', 'steps', 'compare'],
    variants: [
      { id: 'ui-browser-frame', family: 'card', variantIndex: 0 },
      { id: 'ui-phone-frame', family: 'card', variantIndex: 1 },
      { id: 'ui-window-frame', family: 'card', variantIndex: 2 },
    ],
  },
};

export function normalizeSceneKind(raw?: string | null): SceneKind {
  const clean = (raw || '').trim().toLowerCase();
  if ((SCENE_KINDS as readonly string[]).includes(clean)) {
    return clean as SceneKind;
  }
  if (clean.includes('ui') || clean.includes('demo') || clean.includes('screen')) return 'ui-demo';
  if (clean.includes('step')) return 'steps';
  if (clean.includes('check')) return 'checklist';
  if (clean.includes('compar') || clean.includes('vs')) return 'compare';
  if (clean.includes('chart') || clean.includes('graph')) return 'chart';
  if (clean.includes('stat') || clean.includes('num')) return 'stat';
  if (clean.includes('time')) return 'timeline';
  if (clean.includes('flow')) return 'flow';
  if (clean.includes('quote')) return 'quote';
  if (clean.includes('split')) return 'split';
  if (clean.includes('gall')) return 'gallery';
  if (clean.includes('hook')) return 'hook';
  if (clean.includes('cta') || clean.includes('end') || clean.includes('outro')) return 'cta';
  if (clean.includes('title')) return 'title';
  return 'statement';
}

export function getShotTextSeed(shot: BlueprintShot): string {
  const texts = collectTextSnippets(shot.tree);
  return `${shot.say || ''}|${texts.slice(0, 2).join('|')}`;
}

export function treeContainsNodeType(node: SceneTreeNode | undefined, names: Set<string>): boolean {
  if (!node) return false;
  if (names.has((node.n || '').toLowerCase())) return true;
  if (Array.isArray(node.c)) {
    return node.c.some((ch) => treeContainsNodeType(ch, names));
  }
  return false;
}

const CARD_COMPONENT_SET = new Set(['phone', 'browser', 'window', 'bar-chart', 'line-chart', 'table', 'flow']);

export function pickLayoutVariant(
  kind: SceneKind,
  shotIndex: number,
  textSeed: string,
  options?: {
    disallowFamilies?: Set<LayoutFamily>;
    preferFamilies?: LayoutFamily[];
    tree?: SceneTreeNode;
  }
): LayoutVariantSpec {
  const spec = SCENE_KIND_SPECS[kind];
  const variants = spec.variants;
  const baseIdx = (Math.abs(shotIndex) + seededHash(textSeed || kind)) % variants.length;

  // Ordered ring starting at deterministic hash index so neighbors naturally vary
  const ordered: LayoutVariantSpec[] = [];
  for (let offset = 0; offset < variants.length; offset++) {
    ordered.push(variants[(baseIdx + offset) % variants.length]);
  }

  // Free shots with explicit chart/ui/table keep 'card' when not disallowed
  const hasExplicitCardComponent = options?.tree && treeContainsNodeType(options.tree, CARD_COMPONENT_SET);
  if (hasExplicitCardComponent && kind !== 'hook' && !options?.disallowFamilies?.has('card')) {
    const cardVar = ordered.find((v) => v.family === 'card');
    if (cardVar) return cardVar;
  }

  if (options?.preferFamilies && options.preferFamilies.length > 0) {
    for (const pref of options.preferFamilies) {
      const match = ordered.find(
        (v) => v.family === pref && !options.disallowFamilies?.has(v.family)
      );
      if (match) return match;
    }
  }

  const nonDisallowed = ordered.find((v) => !options?.disallowFamilies?.has(v.family));
  return nonDisallowed ?? ordered[0];
}

export function collectTextSnippets(node: SceneTreeNode | undefined, out: string[] = []): string[] {
  if (!node) return out;
  const p = node.p || {};
  for (const key of ['text', 'title', 'label', 'subtitle', 'caption', 'value']) {
    if (typeof p[key] === 'string' && p[key]) out.push(String(p[key]));
  }
  if (Array.isArray(p.items)) {
    for (const item of p.items) {
      if (typeof item === 'string') out.push(item);
      else if (item && typeof item === 'object') {
        const o = item as Record<string, unknown>;
        if (typeof o.title === 'string') out.push(o.title);
        else if (typeof o.label === 'string') out.push(o.label);
        else if (typeof o.text === 'string') out.push(o.text);
      }
    }
  }
  if (Array.isArray(p.nodes)) {
    for (const nItem of p.nodes) {
      if (typeof nItem === 'string' && nItem) out.push(nItem);
    }
  }
  if (Array.isArray(node.c)) {
    for (const child of node.c) collectTextSnippets(child, out);
  }
  return out;
}

/**
 * Adapts a shot to a different SceneKind using slot/text extraction (no LLM call).
 * Used by Editor variety rules and Quality fallback replacement.
 */
export function adaptShotKind(
  shot: BlueprintShot,
  targetKind: SceneKind,
  lang = 'en'
): BlueprintShot {
  const L = getLabels(lang);
  const texts = collectTextSnippets(shot.tree);
  const headline = (texts[0] || shot.say || L.keyPoint).slice(0, 72);
  const body = (texts[1] || shot.say || '').slice(0, 120);
  const points = texts.length >= 2 ? texts.slice(0, 4) : [headline, body || L.clearStep];

  const pickedIcon = pickIcon(`${headline} ${body} ${shot.say || ''}`, { lang, kind: targetKind }).name;
  const iconNodes: SceneTreeNode[] = pickedIcon
    ? [{ n: 'icon', p: { name: pickedIcon, role: 'hero', hero: true } }]
    : [];

  let tree: SceneTreeNode;
  switch (targetKind) {
    case 'hook':
    case 'title':
      tree = {
        n: 'stack',
        p: { gap: 'sm', align: 'center' },
        c: [
          ...iconNodes,
          { n: 'badge', p: { text: targetKind === 'hook' ? L.startHere : L.overview } },
          { n: 'title', p: { text: headline, size: 'xl' } },
          ...(body && body !== headline ? [{ n: 'caption', p: { text: body } }] : []),
        ],
      };
      break;
    case 'cta':
      tree = {
        n: 'stack',
        p: { gap: 'sm', align: 'center' },
        c: [
          ...iconNodes,
          { n: 'title', p: { text: headline, size: 'lg' } },
          { n: 'badge', p: { text: body !== headline && body ? body.slice(0, 32) : L.takeAction } },
        ],
      };
      break;
    case 'quote':
      tree = {
        n: 'stack',
        p: { gap: 'sm', align: 'center' },
        c: [
          ...iconNodes,
          { n: 'quote', p: { text: headline, author: body !== headline ? body.slice(0, 40) : undefined } },
        ],
      };
      break;
    case 'checklist':
      tree = {
        n: 'stack',
        p: { gap: 'xs' },
        c: [
          { n: 'title', p: { text: headline, size: 'md' } },
          { n: 'checklist', p: { items: points.map((pt) => pt.slice(0, 48)) } },
        ],
      };
      break;
    case 'steps':
      tree = {
        n: 'stack',
        p: { gap: 'xs' },
        c: [
          { n: 'title', p: { text: headline, size: 'md' } },
          { n: 'steps', p: { items: points.map((pt) => ({ title: pt.slice(0, 46) })) } },
        ],
      };
      break;
    case 'stat': {
      const numMatch = /(\d+(?:\.\d+)?)/.exec(`${headline} ${shot.say || ''}`);
      const val = numMatch ? Number(numMatch[1]) : 3;
      tree = {
        n: 'stack',
        p: { gap: 'sm', align: 'center' },
        c: [
          { n: 'icon', p: { name: 'chart', role: 'hero', hero: true } },
          { n: 'number', p: { value: val, suffix: val > 10 ? '%' : 'x', label: headline.slice(0, 48) } },
        ],
      };
      break;
    }
    case 'compare':
      tree = {
        n: 'compare',
        p: {
          left: { title: points[0]?.slice(0, 24) || L.before, text: body.slice(0, 56) || L.oldApproach },
          right: { title: points[1]?.slice(0, 24) || L.after, text: headline.slice(0, 56) || L.betterApproach },
        },
      };
      break;
    case 'split':
      tree = {
        n: 'split',
        c: [
          {
            n: 'stack',
            c: [
              { n: 'icon', p: { name: 'target', role: 'hero', hero: true } },
              { n: 'caption', p: { text: L.keyPoint } },
            ],
          },
          {
            n: 'stack',
            p: { gap: 'xs' },
            c: [
              { n: 'title', p: { text: headline, size: 'md' } },
              { n: 'text', p: { text: body || shot.say } },
            ],
          },
        ],
      };
      break;
    default:
      tree = {
        n: 'stack',
        p: { gap: 'sm', align: 'center' },
        c: [
          { n: 'icon', p: { name: 'bulb', role: 'hero', hero: true } },
          { n: 'title', p: { text: headline, size: 'lg' } },
          ...(body && body !== headline ? [{ n: 'text', p: { text: body } }] : []),
        ],
      };
      break;
  }

  return {
    ...shot,
    k: targetKind,
    layoutFamily: undefined,
    layoutVariant: undefined,
    tree,
  };
}
