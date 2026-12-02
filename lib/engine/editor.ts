import { SceneItem, SceneTransition } from '@/lib/sceneSchema';
import { AspectRatio } from '@/lib/types';
import { clamp, estimateWords } from './components/helpers';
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
import { measureInkCoverage } from './quality';
import { SCENE_KIND_SPECS, adaptShotKind, normalizeSceneKind } from './sceneKinds';
import { ArtElement, BlueprintShot, SceneKind } from './types';

export {
  computeTextOnlyPercent,
  countDistinctMotionTypes,
  ensureSceneMotionLanguage,
  getEarliestForegroundChange,
  getMotionTypes,
  isTextOnlyScene,
};
export type { MotionCategory };

const TRANSITION_CYCLE = ['push', 'slide', 'zoom', 'wipe', 'fade'] as const;

function pickTransition(
  index: number,
  prevType?: SceneTransition['type']
): SceneTransition {
  let candidate = TRANSITION_CYCLE[index % TRANSITION_CYCLE.length];
  if (candidate === prevType) {
    candidate = TRANSITION_CYCLE[(index + 1) % TRANSITION_CYCLE.length];
  }
  const dur = candidate === 'push' || candidate === 'slide' ? 0.38 : 0.44;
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

  // Fallback upgrade: inject relevant hero icon so the shot has a visual anchor
  const labels = getLabels(language);
  const existingTree = shot.tree && typeof shot.tree === 'object'
    ? shot.tree
    : { n: 'title', p: { text: shot.say || labels.keyPoint, size: 'lg' } };
  const heroIcon = {
    n: 'icon',
    p: {
      name: /\b(video|youtube|channel|ভিডিও|ইউটিউব)\b/i.test(txt)
        ? 'play'
        : /\b(money|cost|price|টাকা|অর্থ)\b/i.test(txt)
          ? 'coin'
          : /\b(time|fast|speed|সময়|দ্রুত)\b/i.test(txt)
            ? 'clock'
            : /\b(warn|mistake|error|ভুল|সতর্ক)\b/i.test(txt)
              ? 'warning'
              : language === 'bn'
                ? 'bulb'
                : 'sparkles',
      role: 'hero',
      hero: true,
    },
  };
  return {
    ...shot,
    tree:
      existingTree.n === 'stack' && Array.isArray(existingTree.c)
        ? { ...existingTree, c: [heroIcon, ...existingTree.c] }
        : { n: 'stack', p: { gap: 'sm', align: 'center' }, c: [heroIcon, existingTree] },
  };
}

/**
 * Pure-code Editor pass:
 * 1. Variety rules: no 2 consecutive identical kinds, max 2 identical kinds in any window of 6.
 * 2. Durations based on minDuration, reading words / 3 + 0.6, hook clamping, last-shot hold, and ±25% total scaling.
 * 3. Visual richness gate: if >30% of compiled scenes are text-only, upgrades them with icons/charts/splits.
 * 4. Transitions, slow camera push/drift, soft background drift, and staggered layer motion.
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
} {
  let workingShots: BlueprintShot[] = params.shots.map((s) => ({
    ...s,
    k: normalizeSceneKind(s.k),
  }));

  // 1) Enforce variety rules (skip first/last hero constraints when swapping)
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

  // 2) Initial compile pass + Visual Richness Gate (<= 30% text-only)
  let probeCompiled = workingShots.map((shot, idx) =>
    compileShotToScene(shot, idx, {
      look: params.look,
      aspect: params.aspect,
      width: params.width,
      height: params.height,
      language: params.language,
      artMap: params.artMap,
      usedComponents: {},
    })
  );

  const textOnlyBeforePercent = computeTextOnlyPercent(probeCompiled.map((c) => c.scene));
  if (textOnlyBeforePercent > 30) {
    workingShots = workingShots.map((shot, idx) =>
      isTextOnlyScene(probeCompiled[idx].scene)
        ? upgradeTextOnlyShot(shot, params.language)
        : shot
    );
    probeCompiled = workingShots.map((shot, idx) =>
      compileShotToScene(shot, idx, {
        look: params.look,
        aspect: params.aspect,
        width: params.width,
        height: params.height,
        language: params.language,
        artMap: params.artMap,
        usedComponents: {},
      })
    );
  }

  const probeWords = probeCompiled.map((c) => {
    let layerWords = 0;
    for (const l of c.scene.layers) {
      if (l.type === 'text' && l.text && l.text.trim().length > 2) {
        layerWords += l.text.trim().split(/\s+/).filter(Boolean).length;
      }
    }
    return Math.max(c.readingWords, layerWords);
  });

  // 3) Compute natural durations per shot (capped at 7.0s unless narration reading requires longer)
  const wps = params.language === 'bn' ? 2.2 : 2.5;
  const maxDurForShot = (idx: number): number => {
    const narrationDur = estimateWords(workingShots[idx]?.say) / wps + 0.8;
    const visualDur = probeWords[idx] / 3 + 0.7;
    const needed = Math.max(narrationDur, visualDur);
    return needed > 7.0 ? Math.min(16, Number(needed.toFixed(2))) : 7.0;
  };

  let durations = probeCompiled.map((c, idx) => {
    const readingDur = probeWords[idx] / 3 + 0.7;
    let d = Math.max(c.minDuration, readingDur, 2.2);
    if (idx === 0 && c.kind === 'hook') {
      d = clamp(Math.max(d, readingDur), 2.5, 4.2);
    }
    if (idx === probeCompiled.length - 1) {
      d += 1.0; // Ending hold (still obeys maxDurForShot)
    }
    if (idx > 0 && Math.abs(d - probeCompiled[idx - 1].minDuration) < 0.2) {
      d += idx % 2 === 0 ? 0.3 : -0.15;
    }
    return clamp(Number(d.toFixed(2)), 2.2, maxDurForShot(idx));
  });

  // Scale toward targetSeconds while keeping total within ±25% and preserving reading floor + <= 7s cap
  const rawTotal = durations.reduce((a, b) => a + b, 0);
  const minTotal = params.targetSeconds * 0.78;
  const maxTotal = params.targetSeconds * 1.22;
  if (rawTotal < minTotal || rawTotal > maxTotal) {
    const clampedTarget = clamp(rawTotal, minTotal, maxTotal);
    const scale = clampedTarget / Math.max(1, rawTotal);
    durations = durations.map((d, idx) => {
      const readingFloor = probeWords[idx] / 3 + 0.65;
      const cap = maxDurForShot(idx);
      const floorDur = Math.min(cap, Math.max(2.2, probeCompiled[idx].minDuration * 0.9, readingFloor));
      const scaled = clamp(Number((d * scale).toFixed(2)), floorDur, cap);
      return idx === 0 && probeCompiled[0].kind === 'hook'
        ? clamp(Math.max(scaled, readingFloor), 2.5, 4.2)
        : scaled;
    });
  }

  // 4) Final compile pass with settled durations, transitions, gentle motion & background drift
  const finalCompiled = workingShots.map((shot, idx) =>
    compileShotToScene(shot, idx, {
      look: params.look,
      aspect: params.aspect,
      width: params.width,
      height: params.height,
      language: params.language,
      duration: durations[idx],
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
    const beforeInk = measureInkCoverage(inkMeta, scene);
    if (beforeInk >= 0.16) return scene;

    const upgraded = compileShotToScene(workingShots[idx], idx, {
      look: params.look,
      aspect: params.aspect,
      width: params.width,
      height: params.height,
      language: params.language,
      duration: scene.duration,
      heroScale: 1.35,
      addBackdrop: true,
      addExtraMotif: true,
      artMap: params.artMap,
      usedComponents: {},
    });
    const nextScene = ensureSceneMotionLanguage(
      upgraded.scene,
      finalCompiled[idx].kind,
      idx,
      scene.transitionOut
    );
    const afterInk = measureInkCoverage(inkMeta, nextScene);
    inkUpgradeLogs.push(
      `Shot ${idx + 1} (${scene.kind ?? 'scene'}): ink ${beforeInk.toFixed(2)} -> ${afterInk.toFixed(2)} [hero 1.35x, backdrop, extra motif]`
    );
    return nextScene;
  });

  const textOnlyAfterPercent = computeTextOnlyPercent(upgradedScenes);

  return {
    shots: workingShots,
    compiled: finalCompiled,
    scenes: upgradedScenes,
    textOnlyBeforePercent,
    textOnlyAfterPercent,
    inkUpgradeLogs,
  };
}

