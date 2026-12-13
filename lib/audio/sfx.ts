import type { GeneratedVideoCode } from '@/lib/codeVideo/types';
import type { SceneDocument } from '@/lib/sceneSchema';

export type SfxType =
  | 'whoosh'
  | 'pop'
  | 'click'
  | 'ding'
  | 'impact'
  | 'tick'
  | 'riser'
  | 'success'
  | 'error';

export type SfxStyle = 'off' | 'subtle' | 'punchy';

export interface SfxCue {
  timeSec: number;
  type: SfxType;
  gain: number;
  seed: number;
}

export const MAX_SFX_DURATION_SEC = 0.7;

export const SFX_BASE_DURATIONS: Record<SfxType, number> = {
  whoosh: 0.36,
  pop: 0.14,
  click: 0.06,
  ding: 0.54,
  impact: 0.42,
  tick: 0.07,
  riser: 0.64,
  success: 0.56,
  error: 0.44,
};

export function fnv1a32(input: string): number {
  let hash = 0x811c9dc5;
  for (let i = 0; i < input.length; i++) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}

export function mulberry32(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Deterministic procedural WebAudio DSP synthesizer for all 9 SFX presets.
 * Pure JS computation (safe in both browser OfflineAudioContext/AudioContext and Node unit tests).
 * Every generated effect is strictly <= 0.7 seconds.
 */
export function synthesizeSfxSamples(
  type: SfxType,
  options?: {
    sampleRate?: number;
    seed?: number;
    gain?: number;
  }
): { type: SfxType; sampleRate: number; durationSec: number; samples: Float32Array } {
  const sampleRate = Math.max(8000, Math.round(options?.sampleRate ?? 48000));
  const durationSec = Math.min(MAX_SFX_DURATION_SEC, SFX_BASE_DURATIONS[type]);
  const length = Math.max(1, Math.round(durationSec * sampleRate));
  const samples = new Float32Array(length);
  const seed = options?.seed ?? fnv1a32(`jexra-sfx:${type}`);
  const rng = mulberry32(seed);
  const scale = Math.max(0, Math.min(1.5, options?.gain ?? 1));

  // Pre-build deterministic noise & simple 1-pole filter helpers
  let lp = 0;
  let hp = 0;
  let prevRaw = 0;
  let phaseA = 0;
  let phaseB = 0;
  let phaseC = 0;

  for (let i = 0; i < length; i++) {
    const t = i / sampleRate;
    const u = i / Math.max(1, length - 1); // normalized 0..1
    const white = rng() * 2 - 1;
    let out = 0;

    switch (type) {
      case 'whoosh': {
        // Swept filtered noise + soft sub swell
        const env = Math.sin(Math.PI * Math.pow(u, 0.72));
        const cutoffHz = 280 + 2400 * Math.sin(Math.PI * u);
        const alpha = Math.min(0.85, (2 * Math.PI * cutoffHz) / sampleRate);
        lp += alpha * (white - lp);
        const hpCoeff = 0.94;
        hp = hpCoeff * (hp + lp - prevRaw);
        prevRaw = lp;
        phaseA += (2 * Math.PI * (90 + 110 * u)) / sampleRate;
        out = (hp * 0.65 + Math.sin(phaseA) * 0.14) * env * 0.75;
        break;
      }

      case 'pop': {
        const freq = 420 * Math.pow(0.22, Math.min(1, u * 1.4));
        phaseA += (2 * Math.PI * freq) / sampleRate;
        const env = Math.exp(-u * 6.5) * Math.min(1, t * 280);
        out = (Math.sin(phaseA) * 0.8 + white * Math.exp(-u * 24) * 0.18) * env * 0.85;
        break;
      }

      case 'click': {
        const env = Math.exp(-u * 14) * Math.min(1, t * 700);
        phaseA += (2 * Math.PI * (1850 - 950 * u)) / sampleRate;
        out = (Math.sin(phaseA) * 0.55 + white * 0.45) * env * 0.85;
        break;
      }

      case 'ding': {
        const env1 = Math.exp(-u * 5.2) * Math.min(1, t * 320);
        const env2 = Math.exp(-u * 8.5) * Math.min(1, t * 320);
        phaseA += (2 * Math.PI * 880) / sampleRate;
        phaseB += (2 * Math.PI * 1760) / sampleRate;
        phaseC += (2 * Math.PI * 2640) / sampleRate;
        out =
          (Math.sin(phaseA) * 0.62 * env1 +
            Math.sin(phaseB) * 0.28 * env2 +
            Math.sin(phaseC) * 0.14 * env2) *
          0.78;
        break;
      }

      case 'impact': {
        const subFreq = 165 * Math.pow(0.24, Math.min(1, u * 1.3));
        phaseA += (2 * Math.PI * subFreq) / sampleRate;
        const subEnv = Math.exp(-u * 4.8) * Math.min(1, t * 400);
        const punchEnv = Math.exp(-u * 13);
        lp += 0.18 * (white - lp);
        out = (Math.tanh(Math.sin(phaseA) * 1.4) * subEnv * 0.72 + lp * punchEnv * 0.48) * 0.9;
        break;
      }

      case 'tick': {
        const env = Math.exp(-u * 16) * Math.min(1, t * 650);
        phaseA += (2 * Math.PI * (1420 - 650 * u)) / sampleRate;
        out = (Math.sin(phaseA) * 0.7 + white * Math.exp(-u * 22) * 0.25) * env * 0.8;
        break;
      }

      case 'riser': {
        const env = Math.pow(u, 1.35) * (u > 0.9 ? Math.max(0, (1 - u) / 0.1) : 1);
        const freq = 210 * Math.pow(6.2, u);
        phaseA += (2 * Math.PI * freq) / sampleRate;
        const cutoff = 500 + 3800 * u;
        const alpha = Math.min(0.85, (2 * Math.PI * cutoff) / sampleRate);
        lp += alpha * (white - lp);
        out = (Math.sin(phaseA) * 0.45 + lp * 0.42) * env * 0.75;
        break;
      }

      case 'success': {
        // Two-stage bright fifth chime (C5 -> G5)
        const note1Env = Math.exp(-u * 6.5) * Math.min(1, t * 260);
        const note2Progress = Math.max(0, (t - 0.11) / Math.max(0.05, durationSec - 0.11));
        const note2Env = t >= 0.11 ? Math.exp(-note2Progress * 5.2) * Math.min(1, (t - 0.11) * 260) : 0;
        phaseA += (2 * Math.PI * 523.25) / sampleRate;
        phaseB += (2 * Math.PI * 783.99) / sampleRate;
        phaseC += (2 * Math.PI * 1046.5) / sampleRate;
        out =
          (Math.sin(phaseA) * 0.45 * note1Env +
            Math.sin(phaseB) * 0.42 * note2Env +
            Math.sin(phaseC) * 0.22 * note2Env) *
          0.78;
        break;
      }

      case 'error': {
        // Descending muted double tone (Eb4 -> Ab3)
        const tLocal1 = Math.exp(-u * 6.8) * Math.min(1, t * 240);
        const halfStart = durationSec * 0.42;
        const p2 = Math.max(0, (t - halfStart) / Math.max(0.05, durationSec - halfStart));
        const tLocal2 = t >= halfStart ? Math.exp(-p2 * 6.2) * Math.min(1, (t - halfStart) * 240) : 0;
        phaseA += (2 * Math.PI * 311.13) / sampleRate;
        phaseB += (2 * Math.PI * 207.65) / sampleRate;
        const toneA = Math.tanh(Math.sin(phaseA) * 1.35) * tLocal1;
        const toneB = Math.tanh(Math.sin(phaseB) * 1.35) * tLocal2;
        out = (toneA * 0.5 + toneB * 0.55) * 0.65;
        break;
      }
    }

    samples[i] = Math.max(-0.98, Math.min(0.98, out * scale));
  }

  return { type, sampleRate, durationSec, samples };
}

/**
 * Extracts normalized, ascending scene start timestamps (in seconds) from generated video data.
 */
export function extractSceneStartTimes(params: {
  videoCode?: GeneratedVideoCode | null;
  sceneDoc?: SceneDocument | null;
}): number[] {
  if (params.videoCode?.scenesSummary?.length) {
    return params.videoCode.scenesSummary
      .map((s) => Number(s.start.toFixed(3)))
      .filter((t) => Number.isFinite(t) && t >= 0);
  }
  if (params.sceneDoc?.scenes?.length) {
    const starts: number[] = [];
    let acc = 0;
    for (const sc of params.sceneDoc.scenes) {
      starts.push(Number(acc.toFixed(3)));
      acc += Math.max(0.5, sc.duration);
    }
    return starts;
  }
  return [0];
}

/**
 * Builds deterministic SFX cues locally from scene boundaries without altering plan JSON:
 * - Soft whoosh bridging every scene transition boundary (start > 0.05s)
 * - Light pop accentuating scene entrances
 */
export function buildSceneSfxCues(params: {
  sceneStartTimes: number[];
  totalDuration: number;
  style: SfxStyle;
}): SfxCue[] {
  const { sceneStartTimes, totalDuration, style } = params;
  if (style === 'off' || totalDuration <= 0.1) return [];

  const uniqueStarts = Array.from(
    new Set(
      sceneStartTimes
        .filter((t) => Number.isFinite(t) && t >= 0 && t < totalDuration - 0.05)
        .map((t) => Number(t.toFixed(3)))
    )
  ).sort((a, b) => a - b);

  const cues: SfxCue[] = [];
  const isPunchy = style === 'punchy';

  // Subtle opening pop if first scene starts near 0
  if (uniqueStarts.length > 0 && uniqueStarts[0] <= 0.05) {
    cues.push({
      timeSec: 0.02,
      type: 'pop',
      gain: isPunchy ? 0.55 : 0.26,
      seed: fnv1a32('scene-start:0'),
    });
  }

  for (let i = 0; i < uniqueStarts.length; i++) {
    const boundary = uniqueStarts[i];
    if (boundary <= 0.05) continue;

    // Soft whoosh centered just before the scene transition
    cues.push({
      timeSec: Number(Math.max(0, boundary - 0.14).toFixed(3)),
      type: 'whoosh',
      gain: isPunchy ? 0.82 : 0.42,
      seed: fnv1a32(`scene-whoosh:${i}:${boundary}`),
    });

    // Optional light pop right on the scene reveal
    cues.push({
      timeSec: Number(Math.min(totalDuration - 0.1, boundary + 0.02).toFixed(3)),
      type: isPunchy ? 'pop' : 'tick',
      gain: isPunchy ? 0.52 : 0.24,
      seed: fnv1a32(`scene-pop:${i}:${boundary}`),
    });
  }

  return cues.sort((a, b) => a.timeSec - b.timeSec);
}

export function createSfxAudioBuffer(
  ctx: BaseAudioContext,
  type: SfxType,
  seed?: number
): AudioBuffer {
  const synth = synthesizeSfxSamples(type, {
    sampleRate: ctx.sampleRate,
    seed,
    gain: 1,
  });
  const buf = ctx.createBuffer(1, synth.samples.length, synth.sampleRate);
  buf.getChannelData(0).set(synth.samples);
  return buf;
}
