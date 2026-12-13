import { CameraKeyframe, SceneItem, SceneTransition } from '@/lib/sceneSchema';
import { clamp } from './components/helpers';
import { SCENE_KIND_SPECS } from './sceneKinds';
import { SceneKind } from './types';

export type MotionCategory = 'entrance' | 'camera' | 'background' | 'emphasis';

export const ENTRANCE_PRESETS = new Set([
  'fadeIn',
  'slideUp',
  'slideDown',
  'slideLeft',
  'slideRight',
  'zoomIn',
  'popIn',
  'bounceIn',
  'typewriter',
  'wordByWord',
  'highlightSweep',
  'countUp',
  'drawOn',
  'growBar',
  'blurIn',
  'writeOn',
  'strokeIn',
]);

export const EMPHASIS_PRESETS = new Set(['pulse', 'float', 'shake', 'ripple', 'press', 'spin']);

export function getMotionTypes(scene: SceneItem): MotionCategory[] {
  const types = new Set<MotionCategory>();
  for (const l of scene.layers) {
    for (const a of l.animations ?? []) {
      if (ENTRANCE_PRESETS.has(a.preset)) types.add('entrance');
      if (EMPHASIS_PRESETS.has(a.preset)) types.add('emphasis');
    }
    if (l.motion && l.motion.length >= 2) {
      types.add('emphasis');
    }
  }
  if (scene.camera && scene.camera.length >= 2) {
    const first = scene.camera[0];
    const hasMove = scene.camera.some(
      (k) =>
        Math.abs(k.zoom - first.zoom) > 0.01 ||
        Math.abs(k.cx - first.cx) > 0.004 ||
        Math.abs(k.cy - first.cy) > 0.004
    );
    if (hasMove) types.add('camera');
  }
  if (scene.background.drift || (scene.background.blobs && scene.background.blobs.length > 0)) {
    types.add('background');
  }
  return Array.from(types);
}

export function countDistinctMotionTypes(scene: SceneItem): number {
  return getMotionTypes(scene).length;
}

export function getEarliestForegroundChange(scene: SceneItem): number {
  let minT = scene.duration;
  for (const l of scene.layers) {
    if (l.id.startsWith('motif_')) continue;
    for (const a of l.animations ?? []) {
      if (a.start < minT) minT = a.start;
    }
    if (l.motion && l.motion.length > 0 && l.motion[0].t < minT) {
      minT = l.motion[0].t;
    }
  }
  return minT;
}

export function isTextOnlyScene(scene: SceneItem): boolean {
  return !scene.layers.some(
    (l) =>
      !l.id.startsWith('motif_') &&
      (l.type === 'icon' ||
        l.type === 'shape' ||
        l.type === 'line' ||
        l.type === 'path' ||
        l.type === 'character' ||
        l.type === 'bubble' ||
        l.type === 'image')
  );
}

export function computeTextOnlyPercent(scenes: SceneItem[]): number {
  if (scenes.length === 0) return 0;
  const count = scenes.filter(isTextOnlyScene).length;
  return Math.round((count / scenes.length) * 100);
}

export function buildDefaultCamera(kind: SceneKind, duration: number, index: number): CameraKeyframe[] {
  const mode = SCENE_KIND_SPECS[kind].defaultCamera;
  const holdAt = clamp(Number((duration - 0.8).toFixed(2)), Math.min(0.45, duration * 0.5), duration);

  // Alternate smooth 1.00 -> 1.05 push with gentle drift, holding calm for the final 0.8s
  if (mode === 'driftLeft' || (mode === 'subtleZoom' && index % 4 === 1)) {
    return [
      { t: 0, zoom: 1.005, cx: 0.51, cy: 0.5, easing: 'easeOut' },
      { t: holdAt, zoom: 1.048, cx: 0.49, cy: 0.496, easing: 'easeInOut' },
      { t: duration, zoom: 1.048, cx: 0.49, cy: 0.496, easing: 'linear' },
    ];
  }
  if (mode === 'driftRight' || (mode === 'subtleZoom' && index % 4 === 3)) {
    return [
      { t: 0, zoom: 1.005, cx: 0.49, cy: 0.5, easing: 'easeOut' },
      { t: holdAt, zoom: 1.048, cx: 0.51, cy: 0.496, easing: 'easeInOut' },
      { t: duration, zoom: 1.048, cx: 0.51, cy: 0.496, easing: 'linear' },
    ];
  }
  return [
    { t: 0, zoom: 1.0, cx: 0.5, cy: 0.5, easing: 'easeOut' },
    { t: holdAt, zoom: 1.052, cx: 0.5, cy: 0.494, easing: 'easeInOut' },
    { t: duration, zoom: 1.052, cx: 0.5, cy: 0.494, easing: 'linear' },
  ];
}

export function ensureSceneMotionLanguage(
  scene: SceneItem,
  kind: SceneKind,
  index: number,
  transitionOut?: SceneTransition
): SceneItem {
  const camera =
    scene.camera && scene.camera.length > 0
      ? scene.camera
      : buildDefaultCamera(kind, scene.duration, index);

  let layers = scene.layers.map((layer, lIdx) => {
    if (layer.animations && layer.animations.length > 0) return layer;
    const st = clamp(layer.start || lIdx * 0.08, 0, Math.max(0, scene.duration - 0.4));
    return {
      ...layer,
      animations: [{ preset: 'fadeIn' as const, start: st, duration: 0.35, easing: 'easeOut' as const }],
    };
  });

  const minIncomingStart = index > 0 ? 0.1 : 0;

  // Guarantee first visible foreground change <= 0.3s (keep <= 0.22s)
  const fgLayers = layers.filter((l) => !l.id.startsWith('motif_'));
  const earliestFg = fgLayers.reduce((minT, l) => {
    const aMin = (l.animations ?? []).reduce((m, a) => Math.min(m, a.start), minT);
    return Math.min(minT, aMin);
  }, scene.duration);
  if (earliestFg > 0.22) {
    const shift = earliestFg - 0.1;
    layers = layers.map((l) => ({
      ...l,
      start: Math.max(minIncomingStart, Number((l.start - shift).toFixed(2))),
      animations: (l.animations ?? []).map((a) => ({
        ...a,
        start: Math.max(minIncomingStart, Number((a.start - shift).toFixed(2))),
      })),
    }));
  }

  // Guarantee at least one emphasis beat so every shot has >= 3 motion types
  const hasEmphasis = layers.some((l) =>
    (l.animations ?? []).some((a) => EMPHASIS_PRESETS.has(a.preset))
  );
  if (!hasEmphasis && layers.length > 0) {
    const targetIdx = layers.findIndex(
      (l) => !l.id.startsWith('motif_') && (l.type === 'icon' || l.type === 'path' || l.type === 'text')
    );
    if (targetIdx >= 0) {
      const beatStart = clamp(scene.duration * 0.42, 0.45, Math.max(0.5, scene.duration - 0.9));
      layers[targetIdx] = {
        ...layers[targetIdx],
        animations: [
          ...(layers[targetIdx].animations ?? []),
          { preset: 'pulse', start: beatStart, duration: 0.46, easing: 'easeInOut' },
        ],
      };
    }
  }

  // Guarantee continuous idle ambient motion on prominent foreground elements when duration > 2.2s
  // so no static hold exceeds ~2.0s. Specifically require at least one 'float' on a major
  // foreground layer (headline/card/shape) since subtle scale-only pulses can be <0.5% px diff.
  if (scene.duration > 2.2 && fgLayers.length > 0) {
    const hasContinuousFloat = layers.some(
      (l) =>
        !l.id.startsWith('motif_') &&
        (l.animations ?? []).some(
          (a) => a.preset === 'float' && a.start <= Math.min(0.8, scene.duration * 0.45)
        )
    );
    if (!hasContinuousFloat) {
      const scoreLayer = (l: (typeof layers)[number]): number => {
        if (l.id.startsWith('motif_') || l.id.startsWith('ink_backdrop')) return -1;
        if (l.type === 'text') {
          return (l.fontSize ?? 32) / 60 + (l.maxWidth ?? 0.4) * 2 + 2.0;
        }
        if (l.type === 'shape') {
          return (l.w ?? 0.2) * (l.h ?? 0.12) * 12 + 1.5;
        }
        if (l.type === 'icon' || l.type === 'path' || l.type === 'character') {
          return (l.size ?? 100) / 300 + 1.2;
        }
        return 0.5;
      };

      const candidateIndices = layers
        .map((l, idx) => ({ idx, score: scoreLayer(l) }))
        .filter((x) => x.score > 0)
        .sort((a, b) => b.score - a.score)
        .slice(0, 2);

      for (let c = 0; c < candidateIndices.length; c++) {
        const targetIdx = candidateIndices[c].idx;
        const target = layers[targetIdx];
        const idleStart = clamp(
          0.2 + c * 0.12,
          0.15,
          Math.max(0.25, scene.duration * 0.3)
        );
        if (!(target.animations ?? []).some((a) => a.preset === 'float')) {
          layers[targetIdx] = {
            ...target,
            animations: [
              ...(target.animations ?? []),
              { preset: 'float', start: idleStart, duration: 1.8, easing: 'easeInOut' as const },
            ],
          };
        }
      }
    }
  }

  // Stagger budget: never let more than 3 foreground layers start in the same 0.05s window
  layers = enforceStaggerBudget(layers, scene.duration, minIncomingStart);

  // Ensure incoming scenes (index > 0) do not start layers/entrance animations before 0.1s inside transition
  if (minIncomingStart > 0) {
    layers = layers.map((l) => ({
      ...l,
      start: Math.max(minIncomingStart, l.start ?? 0),
      animations: (l.animations ?? []).map((a) => ({
        ...a,
        start: Math.max(minIncomingStart, a.start),
      })),
    }));
  }

  return {
    ...scene,
    background: {
      ...scene.background,
      drift: true,
    },
    layers,
    transitionOut: transitionOut ?? scene.transitionOut,
    camera,
  };
}

function enforceStaggerBudget(
  layers: SceneItem['layers'],
  duration: number,
  minStart: number
): SceneItem['layers'] {
  const maxStart = Math.max(minStart + 0.05, duration - 0.55);
  const bucketCounts = new Map<number, number>();
  const toBucket = (t: number) => Math.round(t * 20); // 0.05s buckets

  return layers.map((layer) => {
    if (layer.id.startsWith('motif_')) return layer;
    let startT = clamp(layer.start ?? minStart, minStart, maxStart);
    let bucket = toBucket(startT);
    let count = bucketCounts.get(bucket) ?? 0;

    let attempts = 0;
    while (count >= 3 && attempts < 12 && startT + 0.08 <= maxStart) {
      startT = Number(Math.min(maxStart, startT + 0.08).toFixed(2));
      bucket = toBucket(startT);
      count = bucketCounts.get(bucket) ?? 0;
      attempts += 1;
    }

    bucketCounts.set(bucket, count + 1);
    const delta = startT - (layer.start ?? startT);
    if (Math.abs(delta) < 0.005) return layer;

    return {
      ...layer,
      start: startT,
      animations: (layer.animations ?? []).map((a) => {
        if (ENTRANCE_PRESETS.has(a.preset) && Math.abs(a.start - (layer.start ?? 0)) <= 0.06) {
          return {
            ...a,
            start: clamp(Number((a.start + delta).toFixed(2)), minStart, maxStart),
          };
        }
        return a;
      }),
    };
  });
}
