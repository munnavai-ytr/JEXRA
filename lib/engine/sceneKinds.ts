import { getLabels } from './labels';
import { BlueprintShot, SCENE_KINDS, SceneKind, SceneTreeNode } from './types';

export type SceneKindFamily = 'hero' | 'editorial' | 'data' | 'process' | 'ui';

export interface SceneKindSpec {
  kind: SceneKind;
  family: SceneKindFamily;
  minDuration: number;
  defaultCamera: 'pushIn' | 'driftLeft' | 'driftRight' | 'subtleZoom';
  similarKinds: SceneKind[];
}

export const SCENE_KIND_SPECS: Record<SceneKind, SceneKindSpec> = {
  hook: {
    kind: 'hook',
    family: 'hero',
    minDuration: 2.6,
    defaultCamera: 'pushIn',
    similarKinds: ['title', 'statement'],
  },
  title: {
    kind: 'title',
    family: 'hero',
    minDuration: 2.5,
    defaultCamera: 'subtleZoom',
    similarKinds: ['hook', 'statement'],
  },
  cta: {
    kind: 'cta',
    family: 'hero',
    minDuration: 3.0,
    defaultCamera: 'pushIn',
    similarKinds: ['statement', 'quote'],
  },
  statement: {
    kind: 'statement',
    family: 'editorial',
    minDuration: 2.4,
    defaultCamera: 'driftRight',
    similarKinds: ['quote', 'split'],
  },
  quote: {
    kind: 'quote',
    family: 'editorial',
    minDuration: 2.8,
    defaultCamera: 'driftLeft',
    similarKinds: ['statement', 'split'],
  },
  split: {
    kind: 'split',
    family: 'editorial',
    minDuration: 3.0,
    defaultCamera: 'subtleZoom',
    similarKinds: ['statement', 'gallery'],
  },
  gallery: {
    kind: 'gallery',
    family: 'editorial',
    minDuration: 3.2,
    defaultCamera: 'driftRight',
    similarKinds: ['split', 'compare'],
  },
  stat: {
    kind: 'stat',
    family: 'data',
    minDuration: 2.8,
    defaultCamera: 'pushIn',
    similarKinds: ['chart', 'compare'],
  },
  chart: {
    kind: 'chart',
    family: 'data',
    minDuration: 3.2,
    defaultCamera: 'subtleZoom',
    similarKinds: ['stat', 'compare'],
  },
  compare: {
    kind: 'compare',
    family: 'data',
    minDuration: 3.4,
    defaultCamera: 'driftLeft',
    similarKinds: ['split', 'stat'],
  },
  steps: {
    kind: 'steps',
    family: 'process',
    minDuration: 3.4,
    defaultCamera: 'subtleZoom',
    similarKinds: ['checklist', 'timeline', 'flow'],
  },
  checklist: {
    kind: 'checklist',
    family: 'process',
    minDuration: 3.2,
    defaultCamera: 'driftRight',
    similarKinds: ['steps', 'flow'],
  },
  timeline: {
    kind: 'timeline',
    family: 'process',
    minDuration: 3.4,
    defaultCamera: 'driftLeft',
    similarKinds: ['flow', 'steps'],
  },
  flow: {
    kind: 'flow',
    family: 'process',
    minDuration: 3.4,
    defaultCamera: 'subtleZoom',
    similarKinds: ['timeline', 'steps'],
  },
  'ui-demo': {
    kind: 'ui-demo',
    family: 'ui',
    minDuration: 3.8,
    defaultCamera: 'subtleZoom',
    similarKinds: ['split', 'steps'],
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

function collectTextSnippets(node: SceneTreeNode | undefined, out: string[] = []): string[] {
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

  let tree: SceneTreeNode;
  switch (targetKind) {
    case 'hook':
    case 'title':
      tree = {
        n: 'stack',
        p: { gap: 'sm', align: 'center' },
        c: [
          { n: 'icon', p: { name: 'sparkles', role: 'hero', hero: true } },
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
          { n: 'icon', p: { name: 'sparkles', role: 'hero', hero: true } },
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
          { n: 'icon', p: { name: 'sparkles', role: 'hero', hero: true } },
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
    case 'split':
      tree = {
        n: 'split',
        c: [
          {
            n: 'card',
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
    tree,
  };
}
