import { SceneItem, SceneTransition } from '@/lib/sceneSchema';
import { AspectRatio } from '@/lib/types';
import { extractShotContent } from './components/familyBuilders';
import { clamp, normalizeIconName } from './components/helpers';
import { pickIcon } from './iconPicker';
import { getLabels } from './labels';
import { CompiledShotResult, compileShotToScene } from './layout';
import { EngineLook, fontForLanguageAndLook } from './looks';
import {
  MotionCategory,
  computeTextOnlyPercent,
  countDistinctMotionTypes,
  ensureSceneMotionLanguage,
  getEarliestForegroundChange,
  getMotionTypes,
  isTextOnlyScene,
} from './motionUtils';
import { measureInkCoverage, measureLongestStaticRun } from './quality';
import {
  SCENE_KIND_SPECS,
  adaptShotKind,
  getShotTextSeed,
  isCardFreeFamily,
  normalizeSceneKind,
  pickLayoutVariant,
} from './sceneKinds';
import { ArtElement, BlueprintShot, LayoutFamily, SceneKind, SceneTreeNode } from './types';
import {
  computeShotWordBudget,
  countPrimaryWords,
  countTextWords,
  enforceWordBudget,
} from './wordBudget';

export {
  computeTextOnlyPercent,
  countDistinctMotionTypes,
  ensureSceneMotionLanguage,
  getEarliestForegroundChange,
  getMotionTypes,
  isTextOnlyScene,
};
export type { MotionCategory };

export function getDurationBounds(targetSeconds: number): {
  minTotal: number;
  maxTotal: number;
} {
  const safeT = Math.max(2, targetSeconds);
  const maxTotal = Number((1.03 * safeT).toFixed(2));
  const minTotal =
    safeT >= 20
      ? Number((0.92 * safeT).toFixed(2))
      : Number(Math.max(2, safeT - 1).toFixed(2));
  return {
    minTotal: Math.min(minTotal, maxTotal),
    maxTotal,
  };
}

const TRANSITION_CYCLE = [
  'accent-wipe',
  'push',
  'scale-through',
  'slide',
  'zoom',
  'wipe',
  'fade',
] as const;

function pickTransition(
  index: number,
  prevType?: SceneTransition['type']
): SceneTransition {
  let candidate = TRANSITION_CYCLE[index % TRANSITION_CYCLE.length];
  if (candidate === prevType) {
    candidate = TRANSITION_CYCLE[(index + 1) % TRANSITION_CYCLE.length];
  }
  const dur =
    candidate === 'push' || candidate === 'slide'
      ? 0.38
      : candidate === 'accent-wipe' || candidate === 'scale-through'
        ? 0.42
        : 0.44;
  return {
    type: candidate,
    duration: dur,
  };
}

function upgradeTextOnlyShot(
  shot: BlueprintShot,
  language: string
): BlueprintShot {
  const txt = `${shot.say} ${JSON.stringify(shot.tree || {})}`;
  const numMatch = /(^|[^\w])(\d+(?:\.\d+)?)([%xXkKmM+]*)/.exec(shot.say || '');
  if (numMatch && Number(numMatch[2]) > 0) {
    return {
      ...shot,
      k: 'stat',
      tree: {
        n: 'stack',
        p: { gap: 'sm', align: 'center' },
        c: [
          { n: 'icon', p: { name: 'chart', role: 'hero', hero: true } },
          {
            n: 'number',
            p: {
              value: Number(numMatch[2]),
              suffix: numMatch[3] || '',
              label: shot.say.slice(0, 64),
            },
          },
        ],
      },
    };
  }

  const parts = (shot.say || '')
    .split(/\s*[•·;,]+\s*/)
    .map((p) => p.trim())
    .filter((p) => p.length > 3);
  if (shot.k === 'statement' && parts.length >= 2) {
    return adaptShotKind(
      {
        ...shot,
        tree: {
          n: 'stack',
          c: [
            { n: 'title', p: { text: parts[0], size: 'md' } },
            ...parts.slice(1, 4).map((pt) => ({ n: 'text', p: { text: pt } })),
          ],
        },
      },
      'checklist',
      language
    );
  }

  // Fallback upgrade: inject confident icon if available, otherwise crisp geometric divider anchor
  const labels = getLabels(language);
  const existingTree =
    shot.tree && typeof shot.tree === 'object'
      ? shot.tree
      : { n: 'title', p: { text: shot.say || labels.keyPoint, size: 'lg' } };
  const picked = pickIcon(txt, { lang: language, kind: shot.k });
  const visualNode: SceneTreeNode = picked.name
    ? { n: 'icon', p: { name: picked.name, role: 'hero', hero: true } }
    : { n: 'shape', p: { shape: 'roundRect', w: 0.16, h: 0.012, role: 'accent' } };
  return {
    ...shot,
    tree:
      existingTree.n === 'stack' && Array.isArray(existingTree.c)
        ? { ...existingTree, c: [visualNode, ...existingTree.c] }
        : { n: 'stack', p: { gap: 'sm', align: 'center' }, c: [visualNode, existingTree] },
  };
}

function fitDurationsToMax(
  shots: BlueprintShot[],
  compiled: CompiledShotResult[],
  maxTotal: number
): { durations: number[]; metCap: boolean } {
  const n = shots.length;
  const words = shots.map((s) => countPrimaryWords(s.tree));
  const naturals = compiled.map((c, idx) => {
    let d = Math.max(1.8, words[idx] / 3.0 + 0.6, 0.85 * c.minDuration);
    if (idx === 0 && c.kind === 'hook') {
      d = clamp(d, 2.5, 3.5);
    }
    if (idx === n - 1) {
      d += 0.6;
    }
    return clamp(Number(d.toFixed(2)), 1.8, 7.0);
  });

  const floors = compiled.map((c, idx) => {
    const rawFloor = Math.max(1.8, words[idx] / 3.6 + 0.5, 0.7 * c.minDuration);
    if (idx === 0 && c.kind === 'hook') {
      return clamp(Math.min(2.5, rawFloor), 1.8, 2.8);
    }
    return clamp(Number(rawFloor.toFixed(2)), 1.8, 7.0);
  });

  const naturalSum = naturals.reduce((a, b) => a + b, 0);
  if (naturalSum <= maxTotal) {
    return { durations: naturals, metCap: true };
  }

  const floorSum = floors.reduce((a, b) => a + b, 0);
  if (floorSum > maxTotal + 0.02) {
    return { durations: floors, metCap: false };
  }

  // Iterative water-filling proportional shrink from naturals down toward floors
  const cur = [...naturals];
  for (let pass = 0; pass < 6; pass++) {
    const sumCur = cur.reduce((a, b) => a + b, 0);
    const excess = sumCur - maxTotal;
    if (excess <= 0.005) break;

    const totalSlack = cur.reduce((acc, d, i) => acc + Math.max(0, d - floors[i]), 0);
    if (totalSlack <= 0.001) break;

    const ratio = Math.min(1, excess / totalSlack);
    for (let i = 0; i < cur.length; i++) {
      const slack = Math.max(0, cur[i] - floors[i]);
      cur[i] = Number(Math.max(floors[i], cur[i] - slack * ratio).toFixed(2));
    }
  }

  // Shave tiny rounding residual so total never exceeds maxTotal
  let residual = Number((cur.reduce((a, b) => a + b, 0) - maxTotal).toFixed(2));
  while (residual > 0.001) {
    let bestIdx = -1;
    let bestSlack = 0;
    for (let i = 0; i < cur.length; i++) {
      const slack = cur[i] - floors[i];
      if (slack > bestSlack) {
        bestSlack = slack;
        bestIdx = i;
      }
    }
    if (bestIdx === -1) break;
    const take = Math.min(residual, bestSlack);
    cur[bestIdx] = Number((cur[bestIdx] - take).toFixed(2));
    residual = Number((cur.reduce((a, b) => a + b, 0) - maxTotal).toFixed(2));
  }

  return {
    durations: cur,
    metCap: cur.reduce((a, b) => a + b, 0) <= maxTotal + 0.01,
  };
}

function shotExceedsNumeralListLimits(shot: BlueprintShot, language: string): boolean {
  const content = extractShotContent(shot, language);
  if (content.items.length > 3) return true;
  return content.items.some((it) => {
    const str = it.desc
      ? `${it.title} — ${it.desc}`
      : it.label && it.label !== it.title
        ? `${it.label}: ${it.title}`
        : it.title;
    return countTextWords(str) > 12;
  });
}

function updateShotPrimaryIcon(
  shot: BlueprintShot,
  nextIcon: string | null
): BlueprintShot {
  const updateNode = (node: SceneTreeNode): SceneTreeNode | null => {
    const n = (node.n || '').toLowerCase();
    if (n === 'icon') {
      if (!nextIcon) return null;
      return { ...node, p: { ...(node.p ?? {}), name: nextIcon } };
    }
    if (!Array.isArray(node.c)) return node;
    const nextChildren = node.c
      .map((ch) => updateNode(ch))
      .filter((ch): ch is SceneTreeNode => ch !== null);
    return { ...node, c: nextChildren };
  };

  const nextTree = updateNode(shot.tree) ?? {
    n: 'title',
    p: { text: shot.say || '', size: 'lg' },
  };
  const nextSlots: Record<string, unknown> = { ...(shot.slots ?? {}) };
  if (nextIcon) {
    nextSlots.icon = nextIcon;
  } else {
    nextSlots.icon = 'none';
  }
  return {
    ...shot,
    tree: nextTree,
    slots: nextSlots,
  };
}

function enforceNonRepeatingIcons(
  shots: BlueprintShot[],
  language: string
): BlueprintShot[] {
  const recentIcons: string[] = [];
  return shots.map((shot) => {
    const content = extractShotContent(shot, language);
    const currentIcon = content.icon ? normalizeIconName(content.icon) : '';
    const hintText = `${content.headline} ${content.sub} ${shot.say}`;
    const trailingWindow = recentIcons.slice(-4).filter(Boolean);

    if (currentIcon && !trailingWindow.includes(currentIcon)) {
      recentIcons.push(currentIcon);
      return shot;
    }

    // Current icon either missing/low-confidence or repeated inside last 4 shots
    const picked = pickIcon(hintText, {
      lang: language,
      kind: shot.k,
      recentIcons: trailingWindow,
    });
    if (picked.name && !trailingWindow.includes(picked.name)) {
      recentIcons.push(picked.name);
      return updateShotPrimaryIcon(shot, picked.name);
    }

    // Omit repeated/unmatched icon cleanly so familyBuilders respects slots.icon='none'
    recentIcons.push('');
    if (currentIcon || shot.slots?.icon !== 'none') {
      return updateShotPrimaryIcon(shot, null);
    }
    return shot;
  });
}

function assignLayoutDiversity(
  shots: BlueprintShot[],
  language: string
): BlueprintShot[] {
  if (shots.length === 0) return [];
  const result: BlueprintShot[] = [];

  for (let i = 0; i < shots.length; i++) {
    let shot = shots[i];
    const kind = normalizeSceneKind(shot.k);
    const seed = getShotTextSeed(shot);
    const prevFamily = i > 0 ? result[i - 1].layoutFamily : undefined;
    const prev2Family = i > 1 ? result[i - 2].layoutFamily : undefined;

    const disallow = new Set<LayoutFamily>();
    if (prevFamily) disallow.add(prevFamily);
    // Guarantee >= 1 card-free shot in every sliding window of 3
    if (prevFamily === 'card' && prev2Family === 'card') {
      disallow.add('card');
    }
    if (shotExceedsNumeralListLimits(shot, language)) {
      disallow.add('numeral-list');
    }

    // Prefer families not yet seen in the trailing 7 shots so 8-shot windows hit >= 3 distinct families
    const winStart = Math.max(0, i - 7);
    const seenInWin = new Set(
      result.slice(winStart).map((r) => r.layoutFamily).filter(Boolean) as LayoutFamily[]
    );
    const allFamilies: LayoutFamily[] = [
      'poster',
      'color-split',
      'numeral-list',
      'stat-poster',
      'versus',
      'card',
    ];
    const preferFamilies = allFamilies.filter((f) => !seenInWin.has(f) && !disallow.has(f));

    let picked = pickLayoutVariant(kind, i, seed, {
      disallowFamilies: disallow,
      preferFamilies,
      tree: shot.tree,
    });

    if (picked.family === 'numeral-list' && shotExceedsNumeralListLimits(shot, language)) {
      const replacementFamily: LayoutFamily =
        prevFamily !== 'versus' && shot.k === 'compare'
          ? 'versus'
          : prevFamily !== 'poster'
            ? 'poster'
            : 'color-split';
      picked = {
        ...picked,
        family: replacementFamily,
        variantIndex: i % 3,
      };
    }

    // If the kind only offers disallowed families (e.g. consecutive chart/ui-demo -> 'card'),
    // adapt to a similar visual kind that yields an allowed card-free family.
    if (disallow.has(picked.family)) {
      const candidateKinds: SceneKind[] = [
        ...SCENE_KIND_SPECS[kind].similarKinds,
        'stat',
        'compare',
        'steps',
        'split',
        'statement',
        'quote',
      ];
      for (const cand of candidateKinds) {
        if (cand === (i > 0 ? result[i - 1].k : undefined)) continue;
        const candVar = pickLayoutVariant(cand, i, seed, {
          disallowFamilies: disallow,
          preferFamilies,
        });
        if (!disallow.has(candVar.family)) {
          shot = adaptShotKind(shot, cand, language);
          picked = candVar;
          break;
        }
      }
    }

    result.push({
      ...shot,
      layoutFamily: picked.family,
      layoutVariant: picked.variantIndex,
    });
  }

  // Sliding window guarantee: every window of min(8, len) shots (for len >= 3) has >= 3 distinct families
  if (result.length >= 3) {
    const winSize = Math.min(8, result.length);
    for (let start = 0; start <= result.length - winSize; start++) {
      const slice = result.slice(start, start + winSize);
      const counts = new Map<LayoutFamily, number>();
      for (const s of slice) {
        const fam = s.layoutFamily ?? 'poster';
        counts.set(fam, (counts.get(fam) ?? 0) + 1);
      }
      if (counts.size >= 3) continue;

      // Replace an over-represented interior shot in the window
      const candidateIndices: number[] = [];
      for (let j = start + winSize - 1; j >= start; j--) {
        if ((counts.get(result[j].layoutFamily ?? 'poster') ?? 0) > 1) {
          candidateIndices.push(j);
        }
      }
      for (const j of candidateIndices) {
        const curFam = result[j].layoutFamily;
        const prevFam = j > 0 ? result[j - 1].layoutFamily : undefined;
        const nextFam = j + 1 < result.length ? result[j + 1].layoutFamily : undefined;
        const winFamilies = new Set(
          result.slice(start, start + winSize).map((s) => s.layoutFamily).filter(Boolean) as LayoutFamily[]
        );
        const seed = getShotTextSeed(result[j]);
        const disallow = new Set<LayoutFamily>();
        if (prevFam) disallow.add(prevFam);
        if (nextFam) disallow.add(nextFam);
        disallow.add('card');

        const prefer = (
          ['stat-poster', 'versus', 'numeral-list', 'color-split', 'poster'] as LayoutFamily[]
        ).filter((f) => !winFamilies.has(f) && !disallow.has(f));
        if (prefer.length === 0) continue;

        const curSpec = SCENE_KIND_SPECS[result[j].k];
        const directVar = curSpec.variants.find((v) => prefer.includes(v.family));
        if (directVar) {
          result[j] = {
            ...result[j],
            layoutFamily: directVar.family,
            layoutVariant: directVar.variantIndex,
          };
          break;
        }

        const swapKinds: SceneKind[] = ['stat', 'compare', 'steps', 'split', 'statement'];
        let swapped = false;
        for (const sk of swapKinds) {
          if (sk === (j > 0 ? result[j - 1].k : undefined)) continue;
          if (sk === (j + 1 < result.length ? result[j + 1].k : undefined)) continue;
          const v = pickLayoutVariant(sk, j, seed, { disallowFamilies: disallow, preferFamilies: prefer });
          if (prefer.includes(v.family) && v.family !== curFam) {
            const adapted = adaptShotKind(result[j], sk, language);
            result[j] = {
              ...adapted,
              layoutFamily: v.family,
              layoutVariant: v.variantIndex,
            };
            swapped = true;
            break;
          }
        }
        if (swapped) break;
      }
    }
  }

  return result;
}

/**
 * Pure-code Editor pass:
 * 1. Variety rules: no 2 consecutive identical kinds/families, max 2 identical kinds per 6, >=3 families per 8, >=1 card-free per 3.
 * 2. Word-budget enforcement using primary on-screen words only (never shot.say).
 * 3. Length contract: [0.92T, 1.03T] for T >= 20s, [T-1, min(T+1, 1.03T)] for shorter videos.
 * 4. Tightening -> middle-shot drops (never hook/CTA) -> +40% extend -> <= 7s cap.
 * 5. Transitions, camera motion, ambient idle motion, ink upgrade, and static-run verification.
 */
export function editBlueprintShots(params: {
  shots: BlueprintShot[];
  targetSeconds: number;
  look: EngineLook;
  aspect: AspectRatio;
  width: number;
  height: number;
  language: string;
  artMap?: Map<string, ArtElement[]>;
  usedComponents: Record<string, number>;
}): {
  shots: BlueprintShot[];
  compiled: CompiledShotResult[];
  scenes: SceneItem[];
  textOnlyBeforePercent: number;
  textOnlyAfterPercent: number;
  inkUpgradeLogs: string[];
  wordBudgetTrims: number;
  lengthDropsCount: number;
  lengthWarnings: string[];
} {
  let workingShots: BlueprintShot[] = params.shots.map((s) => ({
    ...s,
    k: normalizeSceneKind(s.k),
  }));

  // 1) Enforce scene-kind variety rules
  for (let i = 1; i < workingShots.length; i++) {
    const prevK = workingShots[i - 1].k;
    const windowKinds = workingShots.slice(Math.max(0, i - 5), i).map((s) => s.k);
    const sameInWindow = windowKinds.filter((k) => k === workingShots[i].k).length;
    if (workingShots[i].k === prevK || sameInWindow >= 2) {
      const candidates = [
        ...SCENE_KIND_SPECS[workingShots[i].k].similarKinds,
        'statement' as SceneKind,
        'split' as SceneKind,
        'quote' as SceneKind,
        'steps' as SceneKind,
      ];
      const replacement = candidates.find(
        (cand) =>
          cand !== prevK &&
          cand !== workingShots[i + 1]?.k &&
          windowKinds.filter((k) => k === cand).length < 2
      );
      if (replacement) {
        workingShots[i] = adaptShotKind(workingShots[i], replacement, params.language);
      }
    }
  }

  // 1b) Enforce layout family diversity first, then enforce non-repeating icons within 4-shot window
  workingShots = assignLayoutDiversity(workingShots, params.language);
  workingShots = enforceNonRepeatingIcons(workingShots, params.language);

  // 2) Step 0: Enforce per-shot word budgets before first compile
  let wordBudgetTrims = 0;
  let budgets = workingShots.map((shot, idx) =>
    computeShotWordBudget(shot.k, idx, workingShots.length, params.targetSeconds, params.language)
  );
  workingShots = workingShots.map((shot, idx) => {
    const res = enforceWordBudget(shot, budgets[idx]);
    if (res.trimmed) wordBudgetTrims += 1;
    return res.shot;
  });

  // Re-check numeral-list limits after word-budget trimming (switch to versus/poster if >3 items or >12w/item)
  workingShots = workingShots.map((shot, idx) => {
    if (shot.layoutFamily === 'numeral-list' && shotExceedsNumeralListLimits(shot, params.language)) {
      const prevFam = idx > 0 ? workingShots[idx - 1].layoutFamily : undefined;
      const nextFam: LayoutFamily =
        prevFam !== 'versus' && shot.k === 'compare'
          ? 'versus'
          : prevFam !== 'poster'
            ? 'poster'
            : 'color-split';
      return { ...shot, layoutFamily: nextFam, layoutVariant: idx % 3 };
    }
    return shot;
  });

  const compileProbe = (shotsToCompile: BlueprintShot[]) =>
    shotsToCompile.map((shot, idx) =>
      compileShotToScene(shot, idx, {
        look: params.look,
        aspect: params.aspect,
        width: params.width,
        height: params.height,
        language: params.language,
        layoutFamily: shot.layoutFamily,
        layoutVariant: shot.layoutVariant,
        artMap: params.artMap,
        usedComponents: {},
      })
    );

  // Visual Richness Gate (<= 30% text-only)
  let probeCompiled = compileProbe(workingShots);
  const textOnlyBeforePercent = computeTextOnlyPercent(probeCompiled.map((c) => c.scene));
  if (textOnlyBeforePercent > 30) {
    workingShots = workingShots.map((shot, idx) => {
      if (!isTextOnlyScene(probeCompiled[idx].scene)) return shot;
      const upgraded = upgradeTextOnlyShot(shot, params.language);
      const rebudgeted = enforceWordBudget(upgraded, budgets[idx]);
      if (rebudgeted.trimmed) wordBudgetTrims += 1;
      return { ...rebudgeted.shot, layoutFamily: undefined, layoutVariant: undefined };
    });
    workingShots = assignLayoutDiversity(workingShots, params.language);
    workingShots = enforceNonRepeatingIcons(workingShots, params.language);
    probeCompiled = compileProbe(workingShots);
  }

  // 3) Length contract Steps 1..5
  const { minTotal, maxTotal } = getDurationBounds(params.targetSeconds);
  const lengthWarnings: string[] = [];
  let lengthDropsCount = 0;

  let fit = fitDurationsToMax(workingShots, probeCompiled, maxTotal);

  // Step 3: If STILL > 1.03 T, tighten every shot's word budget by 15% (up to 2 iterations) and re-fit
  for (let iter = 0; iter < 2 && !fit.metCap; iter++) {
    budgets = budgets.map((b) => Math.max(4, Math.floor(b * 0.85)));
    workingShots = workingShots.map((shot, idx) => {
      const res = enforceWordBudget(shot, budgets[idx]);
      if (res.trimmed) wordBudgetTrims += 1;
      return res.shot;
    });
    probeCompiled = compileProbe(workingShots);
    fit = fitDurationsToMax(workingShots, probeCompiled, maxTotal);
  }

  // Step 4: If STILL > 1.03 T, drop least-important middle shots (never hook index 0 or CTA last index)
  while (!fit.metCap && workingShots.length > 2) {
    let bestDropIdx = 1;
    let bestScore = -1;
    for (let i = 1; i < workingShots.length - 1; i++) {
      const dupNeighbor =
        workingShots[i].k === workingShots[i - 1].k ||
        workingShots[i].k === workingShots[i + 1].k;
      const words = countPrimaryWords(workingShots[i].tree);
      const score = (dupNeighbor ? 1000 : 0) + words;
      if (score > bestScore) {
        bestScore = score;
        bestDropIdx = i;
      }
    }

    const dropped = workingShots[bestDropIdx];
    const droppedWords = countPrimaryWords(dropped.tree);
    lengthDropsCount += 1;
    lengthWarnings.push(
      `Dropped middle shot "${dropped.k}" (${droppedWords}w) to fit ${params.targetSeconds}s length budget.`
    );

    workingShots.splice(bestDropIdx, 1);
    budgets.splice(bestDropIdx, 1);
    probeCompiled.splice(bestDropIdx, 1);
    fit = fitDurationsToMax(workingShots, probeCompiled, maxTotal);
  }

  let durations = [...fit.durations];

  // Hard ceiling guard if only 2 shots remain and targetSeconds is very small
  if (!fit.metCap) {
    const sumCur = durations.reduce((a, b) => a + b, 0);
    if (sumCur > maxTotal && sumCur > 0) {
      const ratio = maxTotal / sumCur;
      durations = durations.map((d) => Math.max(1.0, Math.floor(d * ratio * 100) / 100));
    }
  }

  // Step 5: If sum < minTotal, extend shots proportionally up to +40% each (still <= 7s and <= maxTotal)
  let totalDur = durations.reduce((a, b) => a + b, 0);
  if (totalDur < minTotal - 0.005) {
    const targetGrowTo = Math.min(minTotal, maxTotal);
    const maxPerShot = durations.map((d) => Math.min(7.0, Number((d * 1.4).toFixed(2))));
    const totalRoom = maxPerShot.reduce((acc, mx, i) => acc + Math.max(0, mx - durations[i]), 0);
    const needed = targetGrowTo - totalDur;
    if (totalRoom > 0.01 && needed > 0) {
      const fillRatio = Math.min(1, needed / totalRoom);
      durations = durations.map((d, i) =>
        Number((d + Math.max(0, maxPerShot[i] - d) * fillRatio).toFixed(2))
      );
    }
    // Top up fractional .toFixed(2) rounding shortfall up to targetGrowTo while room remains
    for (let pass = 0; pass < 40; pass++) {
      totalDur = Number(durations.reduce((a, b) => a + b, 0).toFixed(2));
      if (totalDur >= targetGrowTo - 0.001) break;
      const deficit = Number((targetGrowTo - totalDur).toFixed(2));
      let bestIdx = -1;
      let bestRoom = 0;
      for (let i = 0; i < durations.length; i++) {
        const room = Number((maxPerShot[i] - durations[i]).toFixed(2));
        if (room > bestRoom) {
          bestRoom = room;
          bestIdx = i;
        }
      }
      if (bestIdx === -1 || bestRoom < 0.01) break;
      const add = Math.min(Math.max(0.01, deficit), bestRoom);
      durations[bestIdx] = Number((durations[bestIdx] + add).toFixed(2));
    }
    totalDur = durations.reduce((a, b) => a + b, 0);
    if (totalDur < minTotal - 0.1) {
      lengthWarnings.push(
        `Duration shortfall: compiled ${totalDur.toFixed(1)}s (< min ${minTotal.toFixed(1)}s) after +40% per-shot expansion.`
      );
    }
  }

  // Step 6: Cap every shot at <= 7.0s and shave any rounding overshoot past maxTotal
  durations = durations.map((d) => clamp(Number(d.toFixed(2)), 1.0, 7.0));
  for (let pass = 0; pass < 100; pass++) {
    const sumNow = durations.reduce((a, b) => a + b, 0);
    if (sumNow <= maxTotal + 0.001) break;
    const rawOver = sumNow - maxTotal;
    let maxIdx = 0;
    for (let i = 1; i < durations.length; i++) {
      if (durations[i] > durations[maxIdx]) maxIdx = i;
    }
    if (durations[maxIdx] <= 1.2) break;
    const cut = Math.min(
      Math.max(0.01, Math.ceil(rawOver * 100) / 100),
      Number((durations[maxIdx] - 1.2).toFixed(2))
    );
    durations[maxIdx] = Number((durations[maxIdx] - cut).toFixed(2));
  }

  // Re-verify layout family diversity & icon non-repetition if middle shots were dropped
  if (lengthDropsCount > 0) {
    workingShots = enforceNonRepeatingIcons(workingShots, params.language);
    workingShots = assignLayoutDiversity(workingShots, params.language);
    workingShots = workingShots.map((shot, idx) =>
      enforceWordBudget(
        shot,
        computeShotWordBudget(shot.k, idx, workingShots.length, params.targetSeconds, params.language)
      ).shot
    );
  }

  // Final compile pass with settled durations + recompiled cursor/camera fx
  const finalCompiled = workingShots.map((shot, idx) =>
    compileShotToScene(shot, idx, {
      look: params.look,
      aspect: params.aspect,
      width: params.width,
      height: params.height,
      language: params.language,
      duration: durations[idx],
      layoutFamily: shot.layoutFamily,
      layoutVariant: shot.layoutVariant,
      artMap: params.artMap,
      usedComponents: params.usedComponents,
    })
  );

  let prevTransitionType: SceneTransition['type'] | undefined;
  const scenes: SceneItem[] = finalCompiled.map((c, idx) => {
    const transitionOut =
      idx === finalCompiled.length - 1
        ? { type: 'none' as const, duration: 0 }
        : pickTransition(idx, prevTransitionType);
    prevTransitionType = transitionOut.type;
    return ensureSceneMotionLanguage(c.scene, c.kind, idx, transitionOut);
  });

  const inkMeta = {
    aspect: params.aspect,
    width: params.width,
    height: params.height,
    fps: 30,
    fontFamily: fontForLanguageAndLook(params.language, params.look),
  };

  const inkUpgradeLogs: string[] = [];
  const upgradedScenes: SceneItem[] = scenes.map((scene, idx) => {
    let workingScene = scene;
    const beforeInk = measureInkCoverage(inkMeta, workingScene);
    if (beforeInk < 0.16) {
      const cardFree = isCardFreeFamily(workingShots[idx].layoutFamily);
      const upgraded = compileShotToScene(workingShots[idx], idx, {
        look: params.look,
        aspect: params.aspect,
        width: params.width,
        height: params.height,
        language: params.language,
        duration: workingScene.duration,
        heroScale: 1.35,
        addBackdrop: !cardFree,
        addExtraMotif: true,
        layoutFamily: workingShots[idx].layoutFamily,
        layoutVariant: workingShots[idx].layoutVariant,
        artMap: params.artMap,
        usedComponents: {},
      });
      workingScene = ensureSceneMotionLanguage(
        upgraded.scene,
        finalCompiled[idx].kind,
        idx,
        workingScene.transitionOut
      );
      const afterInk = measureInkCoverage(inkMeta, workingScene);
      inkUpgradeLogs.push(
        `Shot ${idx + 1} (${workingScene.kind ?? 'scene'}): ink ${beforeInk.toFixed(2)} -> ${afterInk.toFixed(2)} [hero 1.35x${cardFree ? ', extra motif' : ', backdrop, extra motif'}]`
      );
    }

    // Re-check static run after fitting duration (especially when extended +40%)
    if (workingScene.duration > 2.2) {
      const staticRun = measureLongestStaticRun(inkMeta, workingScene);
      if (staticRun > 2.0) {
        workingScene = ensureSceneMotionLanguage(
          workingScene,
          finalCompiled[idx].kind,
          idx,
          workingScene.transitionOut
        );
      }
    }

    return workingScene;
  });

  const textOnlyAfterPercent = computeTextOnlyPercent(upgradedScenes);

  return {
    shots: workingShots,
    compiled: finalCompiled,
    scenes: upgradedScenes,
    textOnlyBeforePercent,
    textOnlyAfterPercent,
    inkUpgradeLogs,
    wordBudgetTrims,
    lengthDropsCount,
    lengthWarnings,
  };
}
