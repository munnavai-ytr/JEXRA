import type {
  MusicCameraMove,
  MusicEffectType,
  MusicLookGrade,
  MusicMood,
  MusicTransitionType,
  MusicTypographyStyle,
  MusicVideoPlanScene,
} from './types';

export interface MoodMotionSpec {
  mood: MusicMood;
  preferredCameraMoves: MusicCameraMove[];
  preferredTransitions: MusicTransitionType[];
  holdRange: [number, number];
  defaultEffects: MusicEffectType[];
  allowedEffects: MusicEffectType[];
  grade: MusicLookGrade;
  vignetteRange: [number, number];
  maxShake: number;
  beatPulseScale: number;
  cameraAmountRange: [number, number];
  preferredTypography: MusicTypographyStyle;
  defaultPalette: [string, string, string, string, string];
}

const ALL_EFFECTS_EX_SHAKE: MusicEffectType[] = [
  'dust',
  'petals',
  'snow',
  'rain',
  'embers',
  'sparkles',
  'stars',
  'lens-flare',
  'light-sweep',
  'chromatic',
];

export const MOOD_SPEC_TABLE: Record<MusicMood, Omit<MoodMotionSpec, 'holdRange' | 'beatPulseScale' | 'cameraAmountRange'> & {
  baseHoldRange: [number, number];
  basePulse: number;
  baseAmountRange: [number, number];
}> = {
  calm: {
    mood: 'calm',
    preferredCameraMoves: ['push-in', 'drift-left', 'drift-right', 'pull-out', 'orbit-slow'],
    preferredTransitions: ['crossfade', 'blur-dissolve', 'luma-wipe', 'dip-to-black'],
    baseHoldRange: [5.0, 8.0],
    defaultEffects: ['dust', 'light-sweep'],
    allowedEffects: ['dust', 'snow', 'rain', 'stars', 'light-sweep'],
    grade: 'neutral',
    vignetteRange: [0.22, 0.42],
    maxShake: 0,
    basePulse: 0.004,
    baseAmountRange: [0.24, 0.52],
    preferredTypography: 'line-fade',
    defaultPalette: ['#08131A', '#132B38', '#48A9A6', '#E4F4F3', '#7CE8D8'],
  },
  romantic: {
    mood: 'romantic',
    preferredCameraMoves: ['push-in', 'orbit-slow', 'drift-right', 'tilt-up', 'pull-out'],
    preferredTransitions: ['blur-dissolve', 'crossfade', 'light-leak', 'luma-wipe'],
    baseHoldRange: [4.2, 7.2],
    defaultEffects: ['petals', 'sparkles', 'lens-flare'],
    allowedEffects: ['petals', 'dust', 'sparkles', 'stars', 'lens-flare', 'light-sweep'],
    grade: 'warm',
    vignetteRange: [0.28, 0.5],
    maxShake: 0,
    basePulse: 0.008,
    baseAmountRange: [0.28, 0.55],
    preferredTypography: 'handwritten-reveal',
    defaultPalette: ['#180D16', '#4A1F38', '#E06D94', '#FCE4EC', '#F6B86C'],
  },
  sad: {
    mood: 'sad',
    preferredCameraMoves: ['pull-out', 'drift-left', 'tilt-down', 'push-in', 'orbit-slow'],
    preferredTransitions: ['dip-to-black', 'blur-dissolve', 'crossfade', 'luma-wipe'],
    baseHoldRange: [4.8, 7.8],
    defaultEffects: ['rain', 'dust'],
    allowedEffects: ['rain', 'snow', 'dust', 'stars'],
    grade: 'cool',
    vignetteRange: [0.38, 0.65],
    maxShake: 0,
    basePulse: 0.004,
    baseAmountRange: [0.24, 0.5],
    preferredTypography: 'line-fade',
    defaultPalette: ['#080E1A', '#17263D', '#5280B5', '#D6E4F2', '#7DB6E8'],
  },
  nostalgic: {
    mood: 'nostalgic',
    preferredCameraMoves: ['drift-left', 'pull-out', 'push-in', 'orbit-slow', 'tilt-up'],
    preferredTransitions: ['light-leak', 'blur-dissolve', 'crossfade', 'dip-to-black'],
    baseHoldRange: [4.2, 7.2],
    defaultEffects: ['dust', 'light-sweep'],
    allowedEffects: ['dust', 'petals', 'sparkles', 'lens-flare', 'light-sweep'],
    grade: 'warm',
    vignetteRange: [0.32, 0.55],
    maxShake: 0,
    basePulse: 0.007,
    baseAmountRange: [0.26, 0.54],
    preferredTypography: 'handwritten-reveal',
    defaultPalette: ['#19110A', '#49311D', '#D9934E', '#F8E6CF', '#F2BE5C'],
  },
  hopeful: {
    mood: 'hopeful',
    preferredCameraMoves: ['tilt-up', 'push-in', 'drift-right', 'orbit-slow', 'pull-out'],
    preferredTransitions: ['luma-wipe', 'light-leak', 'blur-dissolve', 'crossfade'],
    baseHoldRange: [3.2, 5.2],
    defaultEffects: ['sparkles', 'lens-flare', 'light-sweep'],
    allowedEffects: ['dust', 'petals', 'sparkles', 'stars', 'lens-flare', 'light-sweep'],
    grade: 'warm',
    vignetteRange: [0.18, 0.38],
    maxShake: 0.15,
    basePulse: 0.012,
    baseAmountRange: [0.35, 0.68],
    preferredTypography: 'karaoke-sweep',
    defaultPalette: ['#0D1826', '#1B3D57', '#43A3B8', '#FDF0D1', '#F7C95B'],
  },
  joyful: {
    mood: 'joyful',
    preferredCameraMoves: ['push-in', 'drift-right', 'tilt-up', 'handheld', 'orbit-slow'],
    preferredTransitions: ['light-leak', 'push', 'flash', 'iris', 'blur-dissolve'],
    baseHoldRange: [2.4, 4.4],
    defaultEffects: ['sparkles', 'petals', 'lens-flare'],
    allowedEffects: [...ALL_EFFECTS_EX_SHAKE, 'shake'],
    grade: 'vivid',
    vignetteRange: [0.12, 0.3],
    maxShake: 0.35,
    basePulse: 0.02,
    baseAmountRange: [0.45, 0.84],
    preferredTypography: 'word-pop',
    defaultPalette: ['#1B1022', '#47255B', '#F06C9B', '#FFF0B3', '#F5B841'],
  },
  energetic: {
    mood: 'energetic',
    preferredCameraMoves: ['whip', 'handheld', 'push-in', 'orbit-slow', 'pull-out'],
    preferredTransitions: ['whip-blur', 'push', 'zoom-through', 'flash', 'iris'],
    baseHoldRange: [1.6, 3.2],
    defaultEffects: ['embers', 'chromatic', 'light-sweep'],
    allowedEffects: [...ALL_EFFECTS_EX_SHAKE, 'shake'],
    grade: 'vivid',
    vignetteRange: [0.18, 0.38],
    maxShake: 0.6,
    basePulse: 0.026,
    baseAmountRange: [0.55, 0.94],
    preferredTypography: 'stacked-kinetic',
    defaultPalette: ['#0E091B', '#2E1654', '#EC4899', '#FEF08A', '#22D3EE'],
  },
  intense: {
    mood: 'intense',
    preferredCameraMoves: ['push-in', 'whip', 'handheld', 'pull-out', 'drift-right'],
    preferredTransitions: ['glitch', 'flash', 'whip-blur', 'zoom-through'],
    baseHoldRange: [1.5, 2.9],
    defaultEffects: ['embers', 'chromatic', 'shake'],
    allowedEffects: [...ALL_EFFECTS_EX_SHAKE, 'shake'],
    grade: 'bleach',
    vignetteRange: [0.32, 0.62],
    maxShake: 0.78,
    basePulse: 0.03,
    baseAmountRange: [0.6, 0.98],
    preferredTypography: 'big-impact',
    defaultPalette: ['#0B0709', '#2E1117', '#E11D48', '#FCE7F3', '#FB923C'],
  },
  dark: {
    mood: 'dark',
    preferredCameraMoves: ['push-in', 'drift-left', 'pull-out', 'orbit-slow', 'tilt-down'],
    preferredTransitions: ['dip-to-black', 'glitch', 'iris', 'luma-wipe', 'blur-dissolve'],
    baseHoldRange: [2.8, 5.0],
    defaultEffects: ['embers', 'rain', 'chromatic'],
    allowedEffects: ['dust', 'rain', 'embers', 'stars', 'chromatic', 'shake', 'light-sweep'],
    grade: 'bleach',
    vignetteRange: [0.45, 0.78],
    maxShake: 0.35,
    basePulse: 0.015,
    baseAmountRange: [0.34, 0.68],
    preferredTypography: 'neon-glow',
    defaultPalette: ['#05080D', '#102129', '#2E7D73', '#D1FAE5', '#6366F1'],
  },
  epic: {
    mood: 'epic',
    preferredCameraMoves: ['pull-out', 'tilt-up', 'orbit-slow', 'push-in', 'drift-right'],
    preferredTransitions: ['zoom-through', 'flash', 'luma-wipe', 'light-leak'],
    baseHoldRange: [2.0, 3.8],
    defaultEffects: ['embers', 'lens-flare', 'light-sweep'],
    allowedEffects: ['dust', 'embers', 'sparkles', 'stars', 'lens-flare', 'light-sweep', 'chromatic', 'shake'],
    grade: 'vivid',
    vignetteRange: [0.28, 0.52],
    maxShake: 0.5,
    basePulse: 0.024,
    baseAmountRange: [0.48, 0.9],
    preferredTypography: 'big-impact',
    defaultPalette: ['#0C0D16', '#212945', '#D97706', '#FEF3C7', '#F59E0B'],
  },
  dreamy: {
    mood: 'dreamy',
    preferredCameraMoves: ['orbit-slow', 'drift-right', 'pull-out', 'push-in', 'tilt-up'],
    preferredTransitions: ['blur-dissolve', 'crossfade', 'light-leak', 'luma-wipe'],
    baseHoldRange: [4.4, 7.2],
    defaultEffects: ['sparkles', 'stars', 'dust'],
    allowedEffects: ['dust', 'petals', 'snow', 'sparkles', 'stars', 'light-sweep', 'lens-flare'],
    grade: 'cool',
    vignetteRange: [0.22, 0.44],
    maxShake: 0,
    basePulse: 0.006,
    baseAmountRange: [0.24, 0.52],
    preferredTypography: 'neon-glow',
    defaultPalette: ['#0D0B1E', '#2B1F54', '#9D7CE6', '#F3E8FF', '#67E8F9'],
  },
};

export function getMoodMotionSpec(mood: MusicMood, energy = 0.5): MoodMotionSpec {
  const safeMood: MusicMood = mood in MOOD_SPEC_TABLE ? mood : 'calm';
  const entry = MOOD_SPEC_TABLE[safeMood];
  const clampedEnergy = Number.isFinite(energy) ? Math.max(0, Math.min(1, energy)) : 0.5;

  // Higher energy tightens hold duration slightly and scales pulse/motion amplitude within mood bounds
  const holdCompress = 1 - clampedEnergy * 0.25;
  const minHold = Math.max(1.5, Number((entry.baseHoldRange[0] * holdCompress).toFixed(2)));
  const maxHold = Math.max(minHold + 0.8, Number((entry.baseHoldRange[1] * holdCompress).toFixed(2)));

  const pulseScale = Number(
    Math.min(0.03, Math.max(0.002, entry.basePulse * (0.65 + clampedEnergy * 0.65))).toFixed(4)
  );

  return {
    mood: safeMood,
    preferredCameraMoves: entry.preferredCameraMoves,
    preferredTransitions: entry.preferredTransitions,
    holdRange: [minHold, maxHold],
    defaultEffects: entry.defaultEffects,
    allowedEffects: entry.allowedEffects,
    grade: entry.grade,
    vignetteRange: entry.vignetteRange,
    maxShake: entry.maxShake,
    beatPulseScale: pulseScale,
    cameraAmountRange: entry.baseAmountRange,
    preferredTypography: entry.preferredTypography,
    defaultPalette: entry.defaultPalette,
  };
}

/**
 * Clamps an individual scene's camera move, camera amount, transition, and effects
 * to stay tasteful and faithful to the chosen MusicMood.
 * Used both by the Director guardrail and whenever the user changes a scene's Mood in Preview.
 */
export function clampSceneMotionByMood(scene: MusicVideoPlanScene): MusicVideoPlanScene {
  const spec = getMoodMotionSpec(scene.mood, scene.energy);
  const allowedSet = new Set(spec.allowedEffects);

  const clampedAmount = Math.max(
    spec.cameraAmountRange[0],
    Math.min(spec.cameraAmountRange[1], Number.isFinite(scene.camera.amount) ? scene.camera.amount : 0.45)
  );

  let cameraMove = scene.camera.move;
  if (spec.maxShake === 0 && (cameraMove === 'whip' || cameraMove === 'handheld')) {
    cameraMove = spec.preferredCameraMoves[0];
  }

  let transitionIn = scene.transitionIn;
  if (
    spec.maxShake === 0 &&
    (transitionIn === 'glitch' || transitionIn === 'whip-blur' || transitionIn === 'flash')
  ) {
    transitionIn = spec.preferredTransitions[0];
  }

  const filteredEffects = (scene.effects || []).filter((fx) => {
    if (fx === 'shake' && spec.maxShake <= 0) return false;
    return allowedSet.has(fx);
  });

  const finalEffects =
    filteredEffects.length > 0 ? filteredEffects.slice(0, 3) : spec.defaultEffects.slice(0, 2);

  return {
    ...scene,
    camera: {
      move: cameraMove,
      amount: Number(clampedAmount.toFixed(2)),
    },
    transitionIn,
    effects: finalEffects,
  };
}
