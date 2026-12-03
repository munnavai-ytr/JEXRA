import { BlueprintShot, SceneKind, SceneTreeNode } from './types';

function clamp(v: number, min: number, max: number): number {
  if (!Number.isFinite(v)) return min;
  return Math.min(max, Math.max(min, v));
}

export function getWpsForLanguage(lang: string): number {
  const norm = (lang || 'en').toLowerCase().slice(0, 2);
  if (norm === 'bn' || norm === 'ar') return 2.0;
  if (norm === 'hi') return 2.2;
  return 2.4;
}

export function computeTotalWordBudget(targetSeconds: number, lang: string): number {
  return Math.max(6, Math.round(targetSeconds * getWpsForLanguage(lang)));
}

export function computeShotWordBudget(
  kind: SceneKind,
  _index: number,
  totalShots: number,
  targetSeconds: number,
  lang: string
): number {
  if (kind === 'hook') return 9;
  if (kind === 'cta') return 10;
  if (kind === 'ui-demo') return 12;
  const totalBudget = computeTotalWordBudget(targetSeconds, lang);
  const perShot = Math.round(totalBudget / Math.max(1, totalShots));
  return clamp(perShot, 8, 16);
}

const UI_MOCK_NODES = new Set([
  'phone',
  'browser',
  'window',
  'app-bar',
  'list',
  'video-card',
  'thumbnail-compare',
  'profile',
  'button',
  'input',
  'toggle',
  'tabs',
  'search-bar',
  'notification',
  'chat',
  'form',
  'progress-bar',
  'banner',
  'settings-panel',
]);

const DECORATIVE_NODES = new Set([
  'icon',
  'art',
  'shape',
  'blob',
  'divider',
  'grid-bg',
  'spacer',
  'donut',
  'progress',
  'table',
]);

const CONTAINER_NODES = new Set(['stack', 'row', 'grid', 'split', 'frame', 'card']);

const DANGLING_WORDS = new Set([
  // English
  'and',
  'or',
  'but',
  'nor',
  'yet',
  'so',
  'for',
  'of',
  'in',
  'on',
  'at',
  'to',
  'from',
  'by',
  'with',
  'as',
  'into',
  'onto',
  'upon',
  'about',
  'over',
  'under',
  'between',
  'through',
  'the',
  'a',
  'an',
  'is',
  'are',
  'was',
  'were',
  'that',
  'which',
  'who',
  'your',
  'our',
  'their',
  // Bengali
  'এবং',
  'ও',
  'বা',
  'কিন্তু',
  'তবে',
  'থেকে',
  'জন্য',
  'দিয়ে',
  'দিয়ে',
  'সাথে',
  'মধ্যে',
  'এর',
  'যা',
  'যে',
  'এই',
  'ওই',
  'সেই',
  'একটি',
  // Hindi
  'और',
  'या',
  'लेकिन',
  'पर',
  'से',
  'के',
  'में',
  'का',
  'की',
  'को',
  'एक',
  'यह',
  'वह',
  // Arabic
  'و',
  'أو',
  'لكن',
  'في',
  'من',
  'على',
  'إلى',
  'عن',
  'مع',
]);

function normalizeTokenForWordCheck(tok: string): string {
  return tok
    .replace(/\*\*/g, '')
    .replace(/^[("'“‘«\[{]+|[)"'”’»\]}.,:;!?।؟—–·•\-]+$/g, '')
    .toLowerCase();
}

export function countTextWords(text: string | undefined): number {
  if (!text || typeof text !== 'string') return 0;
  const cleaned = text
    .replace(/\*\*/g, '')
    .replace(/[—–·•|]+/g, ' ')
    .trim();
  if (!cleaned) return 0;
  return cleaned
    .split(/\s+/)
    .filter((tok) => Boolean(tok) && !/^[\p{P}\p{S}]+$/u.test(tok)).length;
}

function asText(val: unknown): string {
  return typeof val === 'string' ? val.trim() : '';
}

function countNodePrimaryWords(node: SceneTreeNode | undefined): number {
  if (!node || typeof node !== 'object') return 0;
  const n = (node.n || '').toLowerCase();
  if (UI_MOCK_NODES.has(n) || DECORATIVE_NODES.has(n)) return 0;

  const p = (node.p || {}) as Record<string, unknown>;

  if (CONTAINER_NODES.has(n)) {
    let total = n === 'card' ? countTextWords(asText(p.title)) : 0;
    if (Array.isArray(node.c)) {
      for (const child of node.c) {
        total += countNodePrimaryWords(child);
      }
    }
    return total;
  }

  switch (n) {
    case 'title':
      return countTextWords(asText(p.text || p.title));
    case 'text':
      return countTextWords(asText(p.text || p.body));
    case 'caption':
    case 'badge':
      return countTextWords(asText(p.text || p.label));
    case 'quote':
      return countTextWords(asText(p.text || p.quote)) + countTextWords(asText(p.author));
    case 'number':
      return countTextWords(asText(p.label));
    case 'bar-chart':
    case 'line-chart':
      // Count headline/end label only, excluding bar/axis micro labels
      return countTextWords(asText(p.title)) + countTextWords(asText(p.endLabel));
    case 'checklist':
    case 'pill-list': {
      const items = Array.isArray(p.items) ? p.items : [];
      return items.reduce<number>((sum, it) => {
        if (typeof it === 'string') return sum + countTextWords(it);
        if (it && typeof it === 'object') {
          const o = it as Record<string, unknown>;
          return sum + countTextWords(asText(o.text || o.label || o.title || o.t));
        }
        return sum;
      }, 0);
    }
    case 'steps': {
      const items = Array.isArray(p.items) ? p.items : [];
      return items.reduce<number>((sum, it) => {
        if (typeof it === 'string') return sum + countTextWords(it);
        if (it && typeof it === 'object') {
          const o = it as Record<string, unknown>;
          return (
            sum +
            countTextWords(asText(o.title || o.label || o.text || o.t)) +
            countTextWords(asText(o.desc || o.subtitle || o.d))
          );
        }
        return sum;
      }, 0);
    }
    case 'timeline': {
      const items = Array.isArray(p.items) ? p.items : [];
      return items.reduce<number>((sum, it) => {
        if (typeof it === 'string') return sum + countTextWords(it);
        if (it && typeof it === 'object') {
          const o = it as Record<string, unknown>;
          return (
            sum +
            countTextWords(asText(o.label || o.year || o.time)) +
            countTextWords(asText(o.title || o.text))
          );
        }
        return sum;
      }, 0);
    }
    case 'flow': {
      const items = Array.isArray(p.nodes) ? p.nodes : Array.isArray(p.items) ? p.items : [];
      return items.reduce<number>((sum, it) => {
        if (typeof it === 'string') return sum + countTextWords(it);
        if (it && typeof it === 'object') {
          const o = it as Record<string, unknown>;
          return sum + countTextWords(asText(o.label || o.title || o.text));
        }
        return sum;
      }, 0);
    }
    case 'stat-grid': {
      const items = Array.isArray(p.items) ? p.items : [];
      return items.reduce<number>((sum, it) => {
        if (it && typeof it === 'object') {
          const o = it as Record<string, unknown>;
          return sum + countTextWords(asText(o.label || o.title));
        }
        return sum;
      }, 0);
    }
    case 'compare': {
      const left = (typeof p.left === 'object' && p.left ? p.left : {}) as Record<string, unknown>;
      const right = (typeof p.right === 'object' && p.right ? p.right : {}) as Record<string, unknown>;
      const sideWords = (side: Record<string, unknown>, tKey: string, bKey: string): number => {
        let sum = countTextWords(asText(side.title || p[tKey]));
        sum += countTextWords(asText(side.text || side.body || p[bKey]));
        if (Array.isArray(side.items)) {
          for (const it of side.items) {
            sum += countTextWords(typeof it === 'string' ? it : asText((it as Record<string, unknown>)?.text));
          }
        }
        return sum;
      };
      return sideWords(left, 'aTitle', 'aText') + sideWords(right, 'bTitle', 'bText');
    }
    default: {
      let sum = 0;
      if (Array.isArray(node.c)) {
        for (const child of node.c) {
          sum += countNodePrimaryWords(child);
        }
      }
      return sum;
    }
  }
}

export function countPrimaryWords(input: SceneTreeNode | BlueprintShot | undefined): number {
  if (!input) return 0;
  if ('k' in input && 'tree' in input) {
    return countNodePrimaryWords(input.tree);
  }
  return countNodePrimaryWords(input as SceneTreeNode);
}

function fixHighlightMarkers(text: string): string {
  // Remove empty highlight pairs and dangling unmatched prefix markers
  let clean = text.replace(/\*\*\s*\*\*/g, '').replace(/\s+/g, ' ').trim();
  const matches = clean.match(/\*\*/g);
  if (matches && matches.length % 2 === 1) {
    // Strip trailing stray opening marker with no word inside
    if (/\*\*\s*$/.test(clean)) {
      clean = clean.replace(/\*\*\s*$/, '').trim();
    } else {
      // Close the open highlight cleanly after the last word (before trailing terminal punctuation if any)
      const punMatch = /([.!?।؟]+)$/.exec(clean);
      if (punMatch) {
        clean = `${clean.slice(0, punMatch.index)}**${punMatch[1]}`;
      } else {
        clean = `${clean}**`;
      }
    }
  }
  return clean.replace(/\*\*\s*\*\*/g, '').replace(/\s+/g, ' ').trim();
}

export function truncateWordsCleanly(rawText: string, maxWords: number): string {
  const original = rawText.replace(/(?:\.\.\.|…)+/g, '').replace(/\s+/g, ' ').trim();
  if (!original || maxWords <= 0) return '';
  if (countTextWords(original) <= maxWords) return original;

  const rawTokens = original.split(' ').filter(Boolean);
  const kept: string[] = [];
  let wordsSoFar = 0;

  for (const tok of rawTokens) {
    const cleanTok = tok.replace(/(?:\.\.\.|…)+/g, '');
    if (!cleanTok) continue;
    const isSepOnly = /^[\p{P}\p{S}]+$/u.test(cleanTok.replace(/\*\*/g, ''));
    if (isSepOnly) {
      if (kept.length > 0 && wordsSoFar < maxWords) {
        kept.push(cleanTok);
      }
      continue;
    }
    if (wordsSoFar >= maxWords) break;
    kept.push(cleanTok);
    wordsSoFar += 1;
  }

  // Strip trailing separators or dangling conjunctions/prepositions
  const minKeep = maxWords <= 1 ? 1 : 2;
  while (kept.length > 0) {
    const last = kept[kept.length - 1];
    const bare = normalizeTokenForWordCheck(last);
    if (!bare || /^[\p{P}\p{S}]+$/u.test(last.replace(/\*\*/g, ''))) {
      kept.pop();
      continue;
    }
    if (kept.length > minKeep && DANGLING_WORDS.has(bare)) {
      kept.pop();
      continue;
    }
    break;
  }

  if (kept.length === 0 && rawTokens.length > 0) {
    kept.push(rawTokens[0].replace(/(?:\.\.\.|…)+/g, ''));
  }

  // Trim trailing soft punctuation (keep sentence-enders or **)
  const lastIdx = kept.length - 1;
  if (lastIdx >= 0) {
    kept[lastIdx] = kept[lastIdx].replace(/[,:;—–·\-.…]+$/, '');
  }

  return fixHighlightMarkers(kept.join(' ')).replace(/(?:\.\.\.|…)+/g, '').trim();
}

function trimCompareSideText(raw: string, maxPoints: number): string {
  const parts = raw
    .split(/\s*[·•;\n]+\s*/)
    .map((s) => s.trim())
    .filter(Boolean);
  if (parts.length <= maxPoints) return raw;
  return parts.slice(0, maxPoints).join(' · ');
}

function walkTreeNodes(
  node: SceneTreeNode | undefined,
  visit: (node: SceneTreeNode, depth: number) => void,
  depth = 0
) {
  if (!node || typeof node !== 'object') return;
  const n = (node.n || '').toLowerCase();
  if (UI_MOCK_NODES.has(n) || DECORATIVE_NODES.has(n)) return;
  visit(node, depth);
  if (Array.isArray(node.c)) {
    for (const child of node.c) {
      walkTreeNodes(child, visit, depth + 1);
    }
  }
}

interface TextSlotRef {
  priority: number; // higher trims first (body/desc before titles)
  get: () => string;
  set: (v: string) => void;
}

function collectTextSlotRefs(tree: SceneTreeNode): TextSlotRef[] {
  const refs: TextSlotRef[] = [];
  walkTreeNodes(tree, (node) => {
    const n = (node.n || '').toLowerCase();
    if (!node.p || typeof node.p !== 'object') return;
    const p = node.p as Record<string, unknown>;

    if (n === 'card' && typeof p.title === 'string') {
      refs.push({
        priority: 2,
        get: () => String(p.title || ''),
        set: (v) => {
          p.title = v;
        },
      });
    } else if (n === 'title') {
      const key = typeof p.text === 'string' ? 'text' : 'title';
      refs.push({
        priority: 1,
        get: () => String(p[key] || ''),
        set: (v) => {
          p[key] = v;
        },
      });
    } else if (n === 'text') {
      const key = typeof p.text === 'string' ? 'text' : 'body';
      refs.push({
        priority: 3,
        get: () => String(p[key] || ''),
        set: (v) => {
          p[key] = v;
        },
      });
    } else if (n === 'caption' || n === 'badge') {
      const key = typeof p.text === 'string' ? 'text' : 'label';
      refs.push({
        priority: 2,
        get: () => String(p[key] || ''),
        set: (v) => {
          p[key] = v;
        },
      });
    } else if (n === 'quote') {
      const key = typeof p.text === 'string' ? 'text' : 'quote';
      refs.push({
        priority: 2,
        get: () => String(p[key] || ''),
        set: (v) => {
          p[key] = v;
        },
      });
      if (typeof p.author === 'string') {
        refs.push({
          priority: 3,
          get: () => String(p.author || ''),
          set: (v) => {
            p.author = v;
          },
        });
      }
    } else if (n === 'number' && typeof p.label === 'string') {
      refs.push({
        priority: 2,
        get: () => String(p.label || ''),
        set: (v) => {
          p.label = v;
        },
      });
    } else if ((n === 'bar-chart' || n === 'line-chart') && typeof p.title === 'string') {
      refs.push({
        priority: 1,
        get: () => String(p.title || ''),
        set: (v) => {
          p.title = v;
        },
      });
    } else if (n === 'checklist' || n === 'pill-list') {
      const items = Array.isArray(p.items) ? p.items : [];
      items.forEach((it, idx) => {
        if (typeof it === 'string') {
          refs.push({
            priority: 3,
            get: () => String(items[idx] || ''),
            set: (v) => {
              items[idx] = v;
            },
          });
        } else if (it && typeof it === 'object') {
          const o = it as Record<string, unknown>;
          const key =
            typeof o.text === 'string'
              ? 'text'
              : typeof o.label === 'string'
                ? 'label'
                : typeof o.title === 'string'
                  ? 'title'
                  : 't';
          refs.push({
            priority: 3,
            get: () => String(o[key] || ''),
            set: (v) => {
              o[key] = v;
            },
          });
        }
      });
    } else if (n === 'steps') {
      const items = Array.isArray(p.items) ? p.items : [];
      items.forEach((it, idx) => {
        if (typeof it === 'string') {
          refs.push({
            priority: 3,
            get: () => String(items[idx] || ''),
            set: (v) => {
              items[idx] = v;
            },
          });
        } else if (it && typeof it === 'object') {
          const o = it as Record<string, unknown>;
          const dKey =
            typeof o.desc === 'string'
              ? 'desc'
              : typeof o.subtitle === 'string'
                ? 'subtitle'
                : typeof o.d === 'string'
                  ? 'd'
                  : '';
          if (dKey) {
            refs.push({
              priority: 4,
              get: () => String(o[dKey] || ''),
              set: (v) => {
                o[dKey] = v;
              },
            });
          }
          const tKey =
            typeof o.title === 'string'
              ? 'title'
              : typeof o.label === 'string'
                ? 'label'
                : typeof o.text === 'string'
                  ? 'text'
                  : 't';
          refs.push({
            priority: 2,
            get: () => String(o[tKey] || ''),
            set: (v) => {
              o[tKey] = v;
            },
          });
        }
      });
    } else if (n === 'timeline') {
      const items = Array.isArray(p.items) ? p.items : [];
      items.forEach((it) => {
        if (it && typeof it === 'object') {
          const o = it as Record<string, unknown>;
          const tKey = typeof o.title === 'string' ? 'title' : 'text';
          refs.push({
            priority: 3,
            get: () => String(o[tKey] || ''),
            set: (v) => {
              o[tKey] = v;
            },
          });
        }
      });
    } else if (n === 'flow') {
      const arrKey = Array.isArray(p.nodes) ? 'nodes' : 'items';
      const items = Array.isArray(p[arrKey]) ? (p[arrKey] as unknown[]) : [];
      items.forEach((it, idx) => {
        if (typeof it === 'string') {
          refs.push({
            priority: 3,
            get: () => String(items[idx] || ''),
            set: (v) => {
              items[idx] = v;
            },
          });
        } else if (it && typeof it === 'object') {
          const o = it as Record<string, unknown>;
          const key = typeof o.label === 'string' ? 'label' : typeof o.title === 'string' ? 'title' : 'text';
          refs.push({
            priority: 3,
            get: () => String(o[key] || ''),
            set: (v) => {
              o[key] = v;
            },
          });
        }
      });
    } else if (n === 'compare') {
      for (const sideKey of ['left', 'right'] as const) {
        const side = p[sideKey];
        if (side && typeof side === 'object') {
          const so = side as Record<string, unknown>;
          const bKey = typeof so.text === 'string' ? 'text' : typeof so.body === 'string' ? 'body' : '';
          if (bKey) {
            refs.push({
              priority: 3,
              get: () => String(so[bKey] || ''),
              set: (v) => {
                so[bKey] = v;
              },
            });
          }
          if (typeof so.title === 'string') {
            refs.push({
              priority: 2,
              get: () => String(so.title || ''),
              set: (v) => {
                so.title = v;
              },
            });
          }
        }
      }
      if (typeof p.aText === 'string') {
        refs.push({
          priority: 3,
          get: () => String(p.aText || ''),
          set: (v) => {
            p.aText = v;
          },
        });
      }
      if (typeof p.bText === 'string') {
        refs.push({
          priority: 3,
          get: () => String(p.bText || ''),
          set: (v) => {
            p.bText = v;
          },
        });
      }
    }
  });

  return refs;
}

export function enforceWordBudget(
  shot: BlueprintShot,
  budget: number
): { shot: BlueprintShot; trimmed: boolean; wordsBefore: number; wordsAfter: number } {
  const wordsBefore = countPrimaryWords(shot.tree);
  const tree = JSON.parse(JSON.stringify(shot.tree || { n: 'title', p: { text: '' } })) as SceneTreeNode;
  let trimmed = false;

  // 1) Item count limits: compare max 2 points/side (unless budget >= 16), checklist & steps max 3 items
  const compareMaxPts = budget >= 16 ? 3 : 2;
  walkTreeNodes(tree, (node) => {
    if (!node.p || typeof node.p !== 'object') return;
    const p = node.p as Record<string, unknown>;
    const n = (node.n || '').toLowerCase();

    if ((n === 'checklist' || n === 'steps') && Array.isArray(p.items) && p.items.length > 3) {
      p.items = p.items.slice(0, 3);
      trimmed = true;
    } else if ((n === 'timeline' || n === 'flow') && Array.isArray(p.items) && p.items.length > 4) {
      p.items = p.items.slice(0, 4);
      trimmed = true;
    } else if (n === 'flow' && Array.isArray(p.nodes) && p.nodes.length > 4) {
      p.nodes = p.nodes.slice(0, 4);
      trimmed = true;
    } else if (n === 'pill-list' && Array.isArray(p.items) && p.items.length > 4) {
      p.items = p.items.slice(0, 4);
      trimmed = true;
    } else if (n === 'compare') {
      for (const sideKey of ['left', 'right'] as const) {
        const side = p[sideKey];
        if (side && typeof side === 'object') {
          const so = side as Record<string, unknown>;
          if (Array.isArray(so.items) && so.items.length > compareMaxPts) {
            so.items = so.items.slice(0, compareMaxPts);
            trimmed = true;
          }
          if (typeof so.text === 'string') {
            const next = trimCompareSideText(so.text, compareMaxPts);
            if (next !== so.text) {
              so.text = next;
              trimmed = true;
            }
          }
          if (typeof so.body === 'string') {
            const next = trimCompareSideText(so.body, compareMaxPts);
            if (next !== so.body) {
              so.body = next;
              trimmed = true;
            }
          }
        }
      }
      if (typeof p.aText === 'string') {
        const next = trimCompareSideText(p.aText, compareMaxPts);
        if (next !== p.aText) {
          p.aText = next;
          trimmed = true;
        }
      }
      if (typeof p.bText === 'string') {
        const next = trimCompareSideText(p.bText, compareMaxPts);
        if (next !== p.bText) {
          p.bText = next;
          trimmed = true;
        }
      }
    }
  });

  // 2) If still over budget, drop surplus list items down to 2 items (or 1 point/side on compare)
  if (countNodePrimaryWords(tree) > budget) {
    walkTreeNodes(tree, (node) => {
      if (!node.p || typeof node.p !== 'object') return;
      const p = node.p as Record<string, unknown>;
      const n = (node.n || '').toLowerCase();
      if ((n === 'checklist' || n === 'steps' || n === 'timeline' || n === 'pill-list') && Array.isArray(p.items) && p.items.length > 2) {
        p.items = p.items.slice(0, 2);
        trimmed = true;
      } else if (n === 'flow' && Array.isArray(p.nodes) && p.nodes.length > 2) {
        p.nodes = p.nodes.slice(0, 2);
        trimmed = true;
      } else if (n === 'compare' && countNodePrimaryWords(tree) > budget) {
        for (const sideKey of ['left', 'right'] as const) {
          const side = p[sideKey];
          if (side && typeof side === 'object') {
            const so = side as Record<string, unknown>;
            if (typeof so.text === 'string') {
              const next = trimCompareSideText(so.text, 1);
              if (next !== so.text) {
                so.text = next;
                trimmed = true;
              }
            }
          }
        }
      }
    });
  }

  // 3) Trim longest / lowest-rank primary text fields on word boundaries
  for (let pass = 0; pass < 16; pass++) {
    const currentWords = countNodePrimaryWords(tree);
    if (currentWords <= budget) break;
    const excess = currentWords - budget;

    const refs = collectTextSlotRefs(tree)
      .map((ref) => ({ ref, words: countTextWords(ref.get()) }))
      .filter((x) => x.words > 2)
      .sort((a, b) => {
        if (b.ref.priority !== a.ref.priority) return b.ref.priority - a.ref.priority;
        return b.words - a.words;
      });

    if (refs.length === 0) break;
    const target = refs[0];
    const minFieldWords = target.ref.priority >= 3 ? 2 : 3;
    const cutBy = Math.min(excess, Math.max(1, target.words - minFieldWords));
    const nextMax = Math.max(minFieldWords, target.words - cutBy);
    const shortened = truncateWordsCleanly(target.ref.get(), nextMax);
    if (shortened && shortened !== target.ref.get()) {
      target.ref.set(shortened);
      trimmed = true;
    } else {
      break;
    }
  }

  // Final hard pass down to 1 word per field only if still strictly above budget
  if (countNodePrimaryWords(tree) > budget) {
    const refs = collectTextSlotRefs(tree)
      .map((ref) => ({ ref, words: countTextWords(ref.get()) }))
      .filter((x) => x.words > 1)
      .sort((a, b) => b.words - a.words);
    for (const target of refs) {
      const currentWords = countNodePrimaryWords(tree);
      if (currentWords <= budget) break;
      const excess = currentWords - budget;
      const nextMax = Math.max(1, target.words - excess);
      const shortened = truncateWordsCleanly(target.ref.get(), nextMax);
      if (shortened && shortened !== target.ref.get()) {
        target.ref.set(shortened);
        trimmed = true;
      }
    }
  }

  const wordsAfter = countNodePrimaryWords(tree);
  return {
    shot: { ...shot, tree },
    trimmed: trimmed || wordsAfter < wordsBefore,
    wordsBefore,
    wordsAfter,
  };
}
