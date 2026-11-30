import { CameraKeyframe, SceneItem, SceneTransition } from '@/lib/sceneSchema';
import { AspectRatio } from '@/lib/types';
import { clamp } from './components/helpers';
import { CompiledShotResult, compileShotToScene } from './layout';
import { EngineLook } from './looks';
import { SCENE_KIND_SPECS, adaptShotKind, normalizeSceneKind } from './sceneKinds';
import { ArtElement, BlueprintShot, SceneKind } from './types';

function pickTransition(
  prevKind: SceneKind,
  nextKind: SceneKind,
  index: number
): SceneTransition {
  const sameFamily = SCENE_KIND_SPECS[prevKind].family === SCENE_KIND_SPECS[nextKind].family;
  if (sameFamily) {
    return {
      type: index % 2 === 0 ? 'push' : 'slide',
      duration: 0.38,
    };
  }
  return {
    type: index % 3 === 0 ? 'zoom' : 'fade',
    duration: 0.48,
  };
}

function buildDefaultCamera(kind: SceneKind, duration: number, index: number): CameraKeyframe[] {
  const mode = SCENE_KIND_SPECS[kind].defaultCamera;
  if (mode === 'pushIn') {
    return [
      { t: 0, zoom: 1.0, cx: 0.5, cy: 0.5, easing: 'easeOut' },
      { t: duration, zoom: 1.03, cx: 0.5, cy: 0.49, easing: 'easeInOut' },
    ];
  }
  if (mode === 'driftLeft') {
    return [
      { t: 0, zoom: 1.015, cx: 0.51, cy: 0.5, easing: 'easeInOut' },
      { t: duration, zoom: 1.03, cx: 0.49, cy: 0.5, easing: 'easeInOut' },
    ];
  }
  if (mode === 'driftRight') {
    return [
      { t: 0, zoom: 1.015, cx: 0.49, cy: 0.5, easing: 'easeInOut' },
      { t: duration, zoom: 1.03, cx: 0.51, cy: 0.5, easing: 'easeInOut' },
    ];
  }
  return index % 2 === 0
    ? [
        { t: 0, zoom: 1.0, cx: 0.5, cy: 0.5, easing: 'easeInOut' },
        { t: duration, zoom: 1.028, cx: 0.5, cy: 0.5, easing: 'easeInOut' },
      ]
    : [
        { t: 0, zoom: 1.028, cx: 0.5, cy: 0.5, easing: 'easeInOut' },
        { t: duration, zoom: 1.0, cx: 0.5, cy: 0.5, easing: 'easeInOut' },
      ];
}

export function isTextOnlyScene(scene: SceneItem): boolean {
  return !scene.layers.some(
    (l) =>
      l.type === 'icon' ||
      l.type === 'shape' ||
      l.type === 'line' ||
      l.type === 'path' ||
      l.type === 'character' ||
      l.type === 'bubble' ||
      l.type === 'image'
  );
}

export function computeTextOnlyPercent(scenes: SceneItem[]): number {
  if (scenes.length === 0) return 0;
  const count = scenes.filter(isTextOnlyScene).length;
  return Math.round((count / scenes.length) * 100);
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
        p: { gap: 0.024, align: 'center' },
        c: [
          { n: 'icon', p: { name: 'chart', size: 54 } },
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
      'checklist'
    );
  }

  // Fallback upgrade: inject relevant hero icon so the shot has a visual anchor
  const existingTree = shot.tree && typeof shot.tree === 'object'
    ? shot.tree
    : { n: 'title', p: { text: shot.say || 'Key Point', size: 'lg' } };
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
      size: 64,
    },
  };
  return {
    ...shot,
    tree:
      existingTree.n === 'stack' && Array.isArray(existingTree.c)
        ? { ...existingTree, c: [heroIcon, ...existingTree.c] }
        : { n: 'stack', p: { gap: 0.025, align: 'center' }, c: [heroIcon, existingTree] },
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
        workingShots[i] = adaptShotKind(workingShots[i], replacement);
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

  // 3) Compute natural durations per shot
  let durations = probeCompiled.map((c, idx) => {
    const readingDur = probeWords[idx] / 3 + 0.7;
    let d = Math.max(c.minDuration, readingDur, 2.2);
    if (idx === 0 && c.kind === 'hook') {
      d = clamp(Math.max(d, readingDur), 2.5, 4.2);
    }
    if (idx === probeCompiled.length - 1) {
      d += 1.2; // Ending hold
    }
    if (idx > 0 && Math.abs(d - probeCompiled[idx - 1].minDuration) < 0.2) {
      d += idx % 2 === 0 ? 0.3 : -0.15;
    }
    return clamp(Number(d.toFixed(2)), 2.2, 16);
  });

  // Scale toward targetSeconds while keeping total within ±25% and preserving reading floor
  const rawTotal = durations.reduce((a, b) => a + b, 0);
  const minTotal = params.targetSeconds * 0.78;
  const maxTotal = params.targetSeconds * 1.22;
  if (rawTotal < minTotal || rawTotal > maxTotal) {
    const clampedTarget = clamp(rawTotal, minTotal, maxTotal);
    const scale = clampedTarget / Math.max(1, rawTotal);
    durations = durations.map((d, idx) => {
      const readingFloor = probeWords[idx] / 3 + 0.65;
      const floorDur = Math.max(2.2, probeCompiled[idx].minDuration * 0.9, readingFloor);
      const scaled = clamp(Number((d * scale).toFixed(2)), floorDur, 16);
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

  const scenes: SceneItem[] = finalCompiled.map((c, idx) => {
    const nextKind = finalCompiled[idx + 1]?.kind ?? c.kind;
    const transitionOut =
      idx === finalCompiled.length - 1
        ? { type: 'none' as const, duration: 0 }
        : pickTransition(c.kind, nextKind, idx);
    const camera =
      c.scene.camera && c.scene.camera.length > 0
        ? c.scene.camera
        : buildDefaultCamera(c.kind, c.scene.duration, idx);

    // Ensure staggered gentle entrance on any layer without animations
    const layers = c.scene.layers.map((layer, lIdx) => {
      if (layer.animations && layer.animations.length > 0) return layer;
      const st = clamp(layer.start || lIdx * 0.07, 0, Math.max(0, c.scene.duration - 0.4));
      return {
        ...layer,
        animations: [{ preset: 'fadeIn' as const, start: st, duration: 0.35, easing: 'easeOut' as const }],
      };
    });

    return {
      ...c.scene,
      background: {
        ...c.scene.background,
        drift: true,
      },
      layers,
      transitionOut,
      camera,
    };
  });

  const textOnlyAfterPercent = computeTextOnlyPercent(scenes);

  return {
    shots: workingShots,
    compiled: finalCompiled,
    scenes,
    textOnlyBeforePercent,
    textOnlyAfterPercent,
  };
}
