import { FX_IDS, type FxDef, type FxId, type FxTier, TIER_PARTICLE_CAP } from './types';

export const FX_REGISTRY: Record<FxId, FxDef> = {
  flash: {
    id: 'flash',
    label: 'Flash',
    kind: 'screen',
    blurb: 'Quick white impact flash fading fast',
    defaultFrames: 8,
    baseParticles: 0,
    needsAnchor: false,
    defaultColor: '#fffdf5',
  },
  impact: {
    id: 'impact',
    label: 'Impact burst',
    kind: 'screen',
    blurb: 'Comic starburst rays radiating from hit',
    defaultFrames: 10,
    baseParticles: 0,
    needsAnchor: true,
    defaultColor: '#ffe066',
  },
  speedLines: {
    id: 'speedLines',
    label: 'Speed lines',
    kind: 'screen',
    blurb: 'Radial anime motion streaks at frame edges',
    defaultFrames: 24,
    baseParticles: 0,
    needsAnchor: false,
    defaultColor: '#ffffff',
  },
  focusVignette: {
    id: 'focusVignette',
    label: 'Focus vignette',
    kind: 'screen',
    blurb: 'Dramatic dark ring tightening around center',
    defaultFrames: 45,
    baseParticles: 0,
    needsAnchor: false,
    defaultColor: '#09090d',
  },
  glow: {
    id: 'glow',
    label: 'Glow halo',
    kind: 'screen',
    blurb: 'Soft radial light bloom at target point',
    defaultFrames: 36,
    baseParticles: 0,
    needsAnchor: true,
    defaultColor: '#ffd97d',
  },
  dust: {
    id: 'dust',
    label: 'Dust puff',
    kind: 'particle',
    blurb: 'Low billowing sand puffs rising from feet',
    defaultFrames: 26,
    baseParticles: 18,
    needsAnchor: true,
    defaultColor: '#d9c5a0',
  },
  sparks: {
    id: 'sparks',
    label: 'Sparks',
    kind: 'particle',
    blurb: 'Hot bright streaks bursting outward fast',
    defaultFrames: 22,
    baseParticles: 34,
    needsAnchor: true,
    defaultColor: '#ffb703',
  },
  splash: {
    id: 'splash',
    label: 'Splash',
    kind: 'particle',
    blurb: 'Arcing water droplets falling with gravity',
    defaultFrames: 28,
    baseParticles: 30,
    needsAnchor: true,
    defaultColor: '#7fd8ff',
  },
  smoke: {
    id: 'smoke',
    label: 'Smoke',
    kind: 'particle',
    blurb: 'Drifting grey puffs expanding upward',
    defaultFrames: 48,
    baseParticles: 24,
    needsAnchor: true,
    defaultColor: '#8d939e',
  },
  confetti: {
    id: 'confetti',
    label: 'Confetti',
    kind: 'particle',
    blurb: 'Colorful fluttering celebration paper bits',
    defaultFrames: 54,
    baseParticles: 48,
    needsAnchor: true,
  },
  explosion: {
    id: 'explosion',
    label: 'Explosion',
    kind: 'particle',
    blurb: 'Flash core, blast ring, fire and smoke',
    defaultFrames: 36,
    baseParticles: 52,
    needsAnchor: true,
    defaultColor: '#ff7b00',
  },
  rain: {
    id: 'rain',
    label: 'Rain',
    kind: 'particle',
    blurb: 'Slanted falling rain streaks over whole shot',
    defaultFrames: 75,
    baseParticles: 56,
    needsAnchor: false,
    defaultColor: '#cbe4ff',
  },
  gradeWarm: {
    id: 'gradeWarm',
    label: 'Warm grade',
    kind: 'grade',
    blurb: 'Golden sunset tint for happy or nostalgic mood',
    defaultFrames: 60,
    baseParticles: 0,
    needsAnchor: false,
    defaultColor: '#ff9e42',
  },
  gradeCold: {
    id: 'gradeCold',
    label: 'Cold grade',
    kind: 'grade',
    blurb: 'Crisp blue tint for tense or lonely beats',
    defaultFrames: 60,
    baseParticles: 0,
    needsAnchor: false,
    defaultColor: '#4a90d9',
  },
  gradeDanger: {
    id: 'gradeDanger',
    label: 'Danger grade',
    kind: 'grade',
    blurb: 'Crimson wash with pulse for threat or alarm',
    defaultFrames: 54,
    baseParticles: 0,
    needsAnchor: false,
    defaultColor: '#e63946',
  },
  gradeNight: {
    id: 'gradeNight',
    label: 'Night grade',
    kind: 'grade',
    blurb: 'Deep indigo moonlight tint for mystery',
    defaultFrames: 60,
    baseParticles: 0,
    needsAnchor: false,
    defaultColor: '#1d2d5c',
  },
};

export const FX_LIST: FxDef[] = FX_IDS.map((id) => FX_REGISTRY[id]);

export function listFx(): FxDef[] {
  return FX_LIST;
}

export function getFxDef(id: FxId): FxDef {
  return FX_REGISTRY[id];
}

export function storyFxIds(): readonly FxId[] {
  return FX_IDS;
}

export function isGradeFx(id: FxId): boolean {
  return FX_REGISTRY[id].kind === 'grade';
}

export function particleCountForFx(id: FxId, tier: FxTier = 'mid'): number {
  const def = FX_REGISTRY[id];
  if (def.baseParticles <= 0) return 0;
  return Math.min(def.baseParticles, TIER_PARTICLE_CAP[tier]);
}
