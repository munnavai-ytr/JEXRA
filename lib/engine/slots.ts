import { getLabels } from './labels';
import { pickIcon } from './iconPicker';
import { EngineLook } from './looks';
import { SceneKind, SceneTreeNode, ShotFxItem } from './types';

export interface UiDemoBlockSlot {
  c?: string;
  id?: string;
  l?: string;
  sub?: string;
}

export interface FlatShotSlots {
  h?: string;
  sub?: string;
  by?: string;
  v?: number;
  pre?: string;
  suf?: string;
  label?: string;
  end?: string;
  pts?: number[];
  nodes?: string[];
  items?: Array<string | { t?: string; d?: string; l?: string; v?: number; title?: string; label?: string; text?: string; desc?: string; value?: number }>;
  a?: { t?: string; items?: string[] };
  b?: { t?: string; items?: string[] };
  frame?: 'browser' | 'phone';
  url?: string;
  blocks?: UiDemoBlockSlot[];
  fx?: ShotFxItem[];
  icon?: string;
}

const NON_TEXT_VISUAL_NODES = new Set([
  'icon',
  'shape',
  'blob',
  'art',
  'bar-chart',
  'line-chart',
  'donut',
  'progress',
  'progress-bar',
  'number',
  'table',
  'steps',
  'checklist',
  'compare',
  'timeline',
  'flow',
  'stat-grid',
  'phone',
  'browser',
  'window',
  'video-card',
  'thumbnail-compare',
  'profile',
  'button',
  'toggle',
  'tabs',
  'notification',
  'chat',
  'form',
  'banner',
  'settings-panel',
  'search-bar',
  'input',
  'list',
  'divider',
  'grid-bg',
]);

export function hasVisualInTree(node: SceneTreeNode | undefined): boolean {
  if (!node) return false;
  const n = (node.n || '').toLowerCase();
  if (NON_TEXT_VISUAL_NODES.has(n)) return true;
  if (Array.isArray(node.c)) {
    return node.c.some(hasVisualInTree);
  }
  return false;
}

export function ensureTreeHasVisual(
  tree: SceneTreeNode,
  kind: SceneKind,
  textHint: string,
  lang: string,
  recentIcons?: string[]
): SceneTreeNode {
  if (hasVisualInTree(tree)) return tree;
  const picked = pickIcon(textHint, { lang, kind, recentIcons });
  const visualNode: SceneTreeNode = picked.name
    ? { n: 'icon', p: { name: picked.name, role: 'hero', hero: true } }
    : { n: 'shape', p: { shape: 'roundRect', w: 0.16, h: 0.012, role: 'accent' } };
  if (picked.name && recentIcons) {
    recentIcons.push(picked.name);
  }

  if (tree.n === 'stack' && Array.isArray(tree.c)) {
    return {
      ...tree,
      c: [visualNode, ...tree.c],
    };
  }
  return {
    n: 'stack',
    p: { gap: 'sm', align: 'center' },
    c: [visualNode, tree],
  };
}

function asString(v: unknown, fallback = ''): string {
  return typeof v === 'string' && v.trim()
    ? v.trim().replace(/(?:\.\.\.|…)+$/g, '').trim()
    : fallback;
}

function cleanWordTrim(text: string, maxChars: number): string {
  const clean = text.replace(/(?:\.\.\.|…)+/g, '').replace(/\s+/g, ' ').trim();
  if (clean.length <= maxChars) return clean;
  const sliced = clean.slice(0, maxChars).trim();
  const lastSpace = sliced.lastIndexOf(' ');
  return (lastSpace > 10 ? sliced.slice(0, lastSpace) : sliced).trim();
}

function normalizeTextItems(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const out: string[] = [];
  for (const item of raw) {
    if (typeof item === 'string' && item.trim()) {
      out.push(item.trim());
    } else if (item && typeof item === 'object') {
      const o = item as Record<string, unknown>;
      const txt = asString(o.t) || asString(o.title) || asString(o.label) || asString(o.text) || asString(o.l);
      if (txt) out.push(txt);
    }
  }
  return out.slice(0, 5);
}

const ALLOWED_UI_BLOCKS = new Set([
  'input',
  'button',
  'list',
  'toggle',
  'tabs',
  'video-card',
  'profile',
  'notification',
  'search-bar',
  'progress-bar',
]);

export function slotsToTree(
  kind: SceneKind,
  slots: FlatShotSlots,
  _look: EngineLook,
  lang: string,
  say = '',
  recentIcons?: string[]
): SceneTreeNode {
  const L = getLabels(lang);
  const headline = asString(slots.h) || cleanWordTrim(asString(say), 72) || L.keyIdea;
  const sub = asString(slots.sub);
  const hintText = `${headline} ${sub} ${say}`;
  const explicitIcon = asString(slots.icon);
  const pickedIcon = explicitIcon
    ? { name: explicitIcon, confidence: 1 }
    : pickIcon(hintText, { lang, kind, recentIcons });
  const heroIcon = pickedIcon.name;
  if (heroIcon && recentIcons) {
    recentIcons.push(heroIcon);
  }
  const heroIconNodes: SceneTreeNode[] = heroIcon
    ? [{ n: 'icon', p: { name: heroIcon, role: 'hero', hero: true } }]
    : [];

  switch (kind) {
    case 'hook': {
      return {
        n: 'stack',
        p: { gap: 'sm', align: 'center' },
        c: [
          ...heroIconNodes,
          { n: 'title', p: { text: headline, size: 'xl' } },
          ...(sub && sub !== headline ? [{ n: 'text', p: { text: sub } }] : []),
        ],
      };
    }

    case 'title': {
      return {
        n: 'stack',
        p: { gap: 'sm', align: 'center' },
        c: [
          ...heroIconNodes,
          { n: 'badge', p: { text: L.overview } },
          { n: 'title', p: { text: headline, size: 'xl' } },
          ...(sub && sub !== headline ? [{ n: 'text', p: { text: sub } }] : []),
        ],
      };
    }

    case 'statement': {
      return {
        n: 'stack',
        p: { gap: 'sm', align: 'center' },
        c: [
          ...heroIconNodes,
          { n: 'title', p: { text: headline, size: 'lg' } },
          ...(sub && sub !== headline ? [{ n: 'text', p: { text: sub } }] : []),
        ],
      };
    }

    case 'cta': {
      return {
        n: 'stack',
        p: { gap: 'sm', align: 'center' },
        c: [
          ...heroIconNodes,
          { n: 'title', p: { text: headline, size: 'lg' } },
          { n: 'badge', p: { text: sub && sub !== headline ? cleanWordTrim(sub, 32) : L.startNow } },
        ],
      };
    }

    case 'steps': {
      const rawItems = Array.isArray(slots.items) ? slots.items : [];
      const mapped = rawItems
        .map((it, idx) => {
          if (typeof it === 'string') return { title: it, desc: '' };
          const o = (it && typeof it === 'object' ? it : {}) as Record<string, unknown>;
          return {
            title: asString(o.t) || asString(o.title) || asString(o.label) || `${L.stepWord} ${idx + 1}`,
            desc: asString(o.d) || asString(o.desc) || asString(o.sub),
          };
        })
        .filter((it) => Boolean(it.title))
        .slice(0, 4);

      const safeItems =
        mapped.length > 0
          ? mapped
          : [{ title: headline, desc: sub || L.clearStep }];

      return {
        n: 'stack',
        p: { gap: 'xs' },
        c: [
          { n: 'title', p: { text: headline, size: 'md' } },
          { n: 'steps', p: { items: safeItems } },
        ],
      };
    }

    case 'compare': {
      const leftTitle = asString(slots.a?.t) || L.before;
      const leftItems = normalizeTextItems(slots.a?.items);
      const rightTitle = asString(slots.b?.t) || L.after;
      const rightItems = normalizeTextItems(slots.b?.items);
      return {
        n: 'compare',
        p: {
          left: {
            title: leftTitle,
            text: leftItems.join(' · ') || L.oldApproach,
          },
          right: {
            title: rightTitle,
            text: rightItems.join(' · ') || L.betterApproach,
          },
        },
      };
    }

    case 'stat': {
      const rawV = Number(slots.v);
      const numVal = Number.isFinite(rawV) ? rawV : 100;
      const pre = asString(slots.pre);
      const suf = asString(slots.suf);
      const label = asString(slots.label) || sub || headline;
      return {
        n: 'stack',
        p: { gap: 'sm', align: 'center' },
        c: [
          ...heroIconNodes,
          ...(slots.h && slots.h !== label ? [{ n: 'badge', p: { text: cleanWordTrim(slots.h, 32) } }] : []),
          {
            n: 'number',
            p: {
              value: numVal,
              ...(pre ? { prefix: pre } : {}),
              ...(suf ? { suffix: suf } : {}),
              label,
            },
          },
        ],
      };
    }

    case 'chart': {
      const pts = Array.isArray(slots.pts)
        ? slots.pts.map(Number).filter((n) => Number.isFinite(n))
        : [];
      if (pts.length >= 2) {
        return {
          n: 'line-chart',
          p: {
            title: headline,
            points: pts.slice(0, 10),
            ...(slots.end ? { endLabel: String(slots.end) } : {}),
          },
        };
      }
      const rawItems = Array.isArray(slots.items) ? slots.items : [];
      const barItems = rawItems
        .map((it, idx) => {
          if (typeof it === 'string') return { label: it, value: (idx + 1) * 30 };
          const o = (it && typeof it === 'object' ? it : {}) as Record<string, unknown>;
          const val = Number(o.v ?? o.value ?? (idx + 1) * 30);
          return {
            label: asString(o.l) || asString(o.label) || asString(o.t) || `${L.itemWord} ${idx + 1}`,
            value: Number.isFinite(val) && val > 0 ? val : 30,
          };
        })
        .slice(0, 5);
      return {
        n: 'bar-chart',
        p: {
          title: headline,
          items:
            barItems.length > 0
              ? barItems
              : [
                  { label: L.start, value: 25 },
                  { label: L.target, value: 85 },
                ],
        },
      };
    }

    case 'timeline': {
      const rawItems = Array.isArray(slots.items) ? slots.items : [];
      const items = rawItems
        .map((it, idx) => {
          if (typeof it === 'string') return { label: `${L.stepWord} ${idx + 1}`, title: it };
          const o = (it && typeof it === 'object' ? it : {}) as Record<string, unknown>;
          return {
            label: asString(o.l) || asString(o.label) || `${L.stepWord} ${idx + 1}`,
            title: asString(o.t) || asString(o.title) || asString(o.text) || L.milestone,
          };
        })
        .slice(0, 4);
      return {
        n: 'stack',
        p: { gap: 'xs' },
        c: [
          { n: 'title', p: { text: headline, size: 'md' } },
          {
            n: 'timeline',
            p: {
              items:
                items.length > 0
                  ? items
                  : [
                      { label: L.now, title: L.begin },
                      { label: L.next, title: L.build },
                      { label: L.goal, title: L.launch },
                    ],
            },
          },
        ],
      };
    }

    case 'flow': {
      const rawNodes = Array.isArray(slots.nodes)
        ? slots.nodes.map((n) => String(n).trim()).filter(Boolean).slice(0, 4)
        : normalizeTextItems(slots.items).slice(0, 4);
      return {
        n: 'stack',
        p: { gap: 'xs' },
        c: [
          { n: 'title', p: { text: headline, size: 'md' } },
          {
            n: 'flow',
            p: {
              nodes: rawNodes.length >= 2 ? rawNodes : [L.input, L.process, L.result],
            },
          },
        ],
      };
    }

    case 'checklist': {
      const items = normalizeTextItems(slots.items).slice(0, 4);
      return {
        n: 'stack',
        p: { gap: 'xs' },
        c: [
          { n: 'title', p: { text: headline, size: 'md' } },
          {
            n: 'checklist',
            p: {
              items: (items.length > 0 ? items : [sub || headline]).map((t) => ({ text: t })),
            },
          },
        ],
      };
    }

    case 'quote': {
      const quoteText = asString(slots.h) || asString(say) || L.greatIdeasStartSimple;
      const by = asString(slots.by) || sub;
      return {
        n: 'stack',
        p: { gap: 'sm', align: 'center' },
        c: [
          ...heroIconNodes,
          { n: 'quote', p: { text: quoteText, ...(by ? { author: by } : {}) } },
        ],
      };
    }

    case 'split': {
      const items = normalizeTextItems(slots.items);
      const rightChildren: SceneTreeNode[] = [
        { n: 'title', p: { text: headline, size: 'md' } },
        ...(items.length >= 2
          ? [{ n: 'checklist', p: { items: items.slice(0, 3).map((t) => ({ text: t })) } }]
          : [{ n: 'text', p: { text: items[0] || sub || say || L.clearInsight } }]),
      ];
      return {
        n: 'split',
        c: [
          {
            n: 'card',
            p: { accent: true },
            c: [
              ...heroIconNodes,
              { n: 'badge', p: { text: cleanWordTrim(items[0] || headline || L.highlight, 22) } },
            ],
          },
          {
            n: 'stack',
            p: { gap: 'xs' },
            c: rightChildren,
          },
        ],
      };
    }

    case 'gallery': {
      const items = normalizeTextItems(slots.items).slice(0, 4);
      const cards = (items.length > 0 ? items : [headline, sub || L.visualClarity]).map((label) => {
        const cardIcon = pickIcon(label, { lang, kind: 'gallery', recentIcons }).name;
        return {
          n: 'card',
          c: [
            ...(cardIcon ? [{ n: 'icon', p: { name: cardIcon, role: 'card', inline: true } }] : []),
            { n: 'text', p: { text: label } },
          ],
        };
      });
      return {
        n: 'stack',
        p: { gap: 'xs' },
        c: [
          { n: 'title', p: { text: headline, size: 'md' } },
          { n: 'grid', p: { cols: cards.length >= 3 ? 2 : cards.length }, c: cards },
        ],
      };
    }

    case 'ui-demo': {
      const frame = slots.frame === 'phone' ? 'phone' : 'browser';
      const blocks = Array.isArray(slots.blocks) ? slots.blocks.slice(0, 3) : [];
      const childNodes: SceneTreeNode[] = blocks.map((b, idx) => {
        const comp = ALLOWED_UI_BLOCKS.has(String(b.c || '').toLowerCase())
          ? String(b.c).toLowerCase()
          : 'button';
        const label = asString(b.l) || `${L.actionWord} ${idx + 1}`;
        const blockSub = asString(b.sub);
        const props: Record<string, unknown> = {
          title: label,
          label,
          text: label,
        };
        if (comp === 'input' || comp === 'search-bar') {
          props.placeholder = blockSub || label;
        } else if (comp === 'profile') {
          props.handle = blockSub || L.creatorHandle;
          props.button = L.continueBtn;
        } else if (comp === 'banner') {
          props.subtitle = blockSub || L.readyToPreview;
        } else if (comp === 'notification' || comp === 'video-card') {
          props.meta = blockSub || L.justNow;
          props.sub = blockSub || L.updated;
        } else if (comp === 'list') {
          props.items = [
            { title: label, sub: blockSub || L.ready },
            ...(blockSub ? [{ title: blockSub, sub: L.active }] : []),
          ];
        } else if (comp === 'tabs') {
          props.tabs = blockSub ? [label, blockSub, L.more] : [label, L.details, L.settings];
          props.active = 0;
        } else if (comp === 'progress-bar') {
          props.percent = 78;
        } else if (comp === 'toggle') {
          props.checked = true;
        }
        return {
          n: comp,
          ...(b.id ? { id: b.id } : {}),
          p: props,
        };
      });

      if (childNodes.length === 0) {
        childNodes.push(
          { n: 'app-bar', p: { title: headline } },
          { n: 'banner', p: { title: headline, subtitle: sub || L.interactivePreview } },
          { n: 'button', id: 'primary_btn', p: { label: L.getStarted } }
        );
      }

      return {
        n: frame,
        p: slots.url ? { url: slots.url } : { url: 'app.studio/preview' },
        c: childNodes,
      };
    }

    default: {
      return {
        n: 'stack',
        p: { gap: 'sm', align: 'center' },
        c: [
          ...heroIconNodes,
          { n: 'title', p: { text: headline, size: 'lg' } },
          ...(sub && sub !== headline ? [{ n: 'text', p: { text: sub } }] : []),
        ],
      };
    }
  }
}
