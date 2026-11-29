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

/**
 * Pure-code Editor pass:
 * 1. Variety rules: no 2 consecutive identical kinds, max 2 identical kinds in any window of 6.
 * 2. Durations based on minDuration, reading words / 3 + 0.6, hook clamping, last-shot hold, and ±25% total scaling.
 * 3. Transitions (same family -> push/slide; different -> fade/zoom).
 * 4. Subtle camera motion when shot has no custom focus camera.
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
} {
  const workingShots: BlueprintShot[] = params.shots.map((s) => ({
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

  // 2) Initial compile pass to measure readingWords & minDuration
  const probeCompiled = workingShots.map((shot, idx) =>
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
      d += 1.2;
    }
    // Subtle deterministic variation between adjacent shots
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
      return idx === 0 && probeCompiled[0].kind === 'hook' ? clamp(Math.max(scaled, readingFloor), 2.5, 4.2) : scaled;
    });
  }

  // 4) Final compile pass with settled durations, transitions, and default camera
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
    return {
      ...c.scene,
      transitionOut,
      camera,
    };
  });

  return {
    shots: workingShots,
    compiled: finalCompiled,
    scenes,
  };
}
