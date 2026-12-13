import { analyzeAudioPcm } from '../sync/voiceTimeline';
import type {
  MusicAnalysis,
  MusicSection,
  MusicSectionLabel,
  MusicVocalPhrase,
} from './types';

export const MUSIC_ANALYSIS_TIME_CAP_MS = 25_000;
const FFT_SIZE = 512;
const HOP_SEC = 0.01; // 10 ms internal envelope
const ENERGY_CURVE_STEP_SEC = 0.5;
const VOCAL_GAP_MERGE_SEC = 0.25; // 250 ms

export interface AnalyzeMusicOptions {
  onProgress?: (percent: number, stage: string) => void;
  timeCapMs?: number;
  shouldAbort?: () => boolean;
}

function round3(v: number): number {
  return Math.round(v * 1000) / 1000;
}

function clamp01(v: number): number {
  if (!Number.isFinite(v)) return 0;
  return Math.max(0, Math.min(1, v));
}

export function createDegradedMusicAnalysis(
  durationSec: number,
  sampleRate = 22050
): MusicAnalysis {
  const duration = Math.max(1, Number.isFinite(durationSec) ? round3(durationSec) : 30);
  const bpm = 100;
  const beatStep = 60 / bpm; // 0.6s
  const beats: number[] = [];
  for (let t = 0; t < duration - 0.05; t += beatStep) {
    beats.push(round3(t));
  }
  const downbeats = beats.filter((_, i) => i % 4 === 0);

  const curveCount = Math.max(1, Math.ceil(duration / ENERGY_CURVE_STEP_SEC));
  const energyCurve = new Array<number>(curveCount).fill(0);

  const s1End = round3(duration * 0.25);
  const s2End = round3(duration * 0.75);
  const sections: MusicSection[] = [
    { index: 0, label: 'intro', start: 0, end: s1End, energy: 0, confidence: 0 },
    { index: 1, label: 'chorus', start: s1End, end: s2End, energy: 0, confidence: 0 },
    { index: 2, label: 'outro', start: s2End, end: duration, energy: 0, confidence: 0 },
  ];

  return {
    schemaVersion: 1,
    duration,
    sampleRate,
    energyCurve,
    onsets: [],
    tempo: { bpm, confidence: 0 },
    beats,
    beatsConfidence: 0,
    downbeats,
    downbeatsConfidence: 0,
    sections,
    vocalPhrases: [],
    degraded: true,
  };
}

class Radix2Fft512 {
  private readonly n = FFT_SIZE;
  private readonly bitRev = new Uint16Array(FFT_SIZE);
  private readonly cosTable = new Float32Array(FFT_SIZE / 2);
  private readonly sinTable = new Float32Array(FFT_SIZE / 2);
  private readonly real = new Float32Array(FFT_SIZE);
  private readonly imag = new Float32Array(FFT_SIZE);

  constructor() {
    const bits = Math.round(Math.log2(this.n));
    for (let i = 0; i < this.n; i++) {
      let rev = 0;
      for (let b = 0; b < bits; b++) {
        rev = (rev << 1) | ((i >> b) & 1);
      }
      this.bitRev[i] = rev;
    }
    for (let i = 0; i < this.n / 2; i++) {
      const angle = (-2 * Math.PI * i) / this.n;
      this.cosTable[i] = Math.cos(angle);
      this.sinTable[i] = Math.sin(angle);
    }
  }

  computeMagnitude(windowedFrame: Float32Array, outMag: Float32Array): void {
    const n = this.n;
    const re = this.real;
    const im = this.imag;
    for (let i = 0; i < n; i++) {
      re[this.bitRev[i]] = windowedFrame[i] ?? 0;
      im[i] = 0;
    }

    for (let size = 2; size <= n; size <<= 1) {
      const half = size >> 1;
      const step = n / size;
      for (let i = 0; i < n; i += size) {
        let tableIdx = 0;
        for (let j = 0; j < half; j++) {
          const k = i + j;
          const m = k + half;
          const c = this.cosTable[tableIdx];
          const s = this.sinTable[tableIdx];
          const tr = re[m] * c - im[m] * s;
          const ti = re[m] * s + im[m] * c;
          re[m] = re[k] - tr;
          im[m] = im[k] - ti;
          re[k] += tr;
          im[k] += ti;
          tableIdx += step;
        }
      }
    }

    const bins = n >> 1;
    for (let b = 0; b <= bins; b++) {
      outMag[b] = Math.hypot(re[b], im[b]);
    }
  }
}

function buildHannWindow(size: number): Float32Array {
  const win = new Float32Array(size);
  for (let i = 0; i < size; i++) {
    win[i] = 0.5 * (1 - Math.cos((2 * Math.PI * i) / (size - 1)));
  }
  return win;
}

/**
 * 2nd-order Butterworth biquad cascade (HP 200 Hz + LP 3500 Hz) for vocal band gating.
 */
function applyVocalBandpass(samples: Float32Array, sampleRate: number): Float32Array {
  const out = new Float32Array(samples.length);
  if (samples.length === 0 || sampleRate <= 800) {
    out.set(samples);
    return out;
  }

  // High-pass @ 200 Hz
  const fHp = Math.min(200, sampleRate * 0.25);
  const w0Hp = (2 * Math.PI * fHp) / sampleRate;
  const alphaHp = Math.sin(w0Hp) / Math.SQRT2;
  const cosHp = Math.cos(w0Hp);
  const a0Hp = 1 + alphaHp;
  const b0Hp = (1 + cosHp) / 2 / a0Hp;
  const b1Hp = -(1 + cosHp) / a0Hp;
  const b2Hp = (1 + cosHp) / 2 / a0Hp;
  const a1Hp = (-2 * cosHp) / a0Hp;
  const a2Hp = (1 - alphaHp) / a0Hp;

  let x1 = 0;
  let x2 = 0;
  let y1 = 0;
  let y2 = 0;
  for (let i = 0; i < samples.length; i++) {
    const x0 = samples[i];
    const y0 = b0Hp * x0 + b1Hp * x1 + b2Hp * x2 - a1Hp * y1 - a2Hp * y2;
    out[i] = y0;
    x2 = x1;
    x1 = x0;
    y2 = y1;
    y1 = y0;
  }

  // Low-pass @ 3500 Hz (only when sampleRate > 7600 Hz)
  if (sampleRate > 7600) {
    const fLp = Math.min(3500, sampleRate * 0.42);
    const w0Lp = (2 * Math.PI * fLp) / sampleRate;
    const alphaLp = Math.sin(w0Lp) / Math.SQRT2;
    const cosLp = Math.cos(w0Lp);
    const a0Lp = 1 + alphaLp;
    const b0Lp = (1 - cosLp) / 2 / a0Lp;
    const b1Lp = (1 - cosLp) / a0Lp;
    const b2Lp = (1 - cosLp) / 2 / a0Lp;
    const a1Lp = (-2 * cosLp) / a0Lp;
    const a2Lp = (1 - alphaLp) / a0Lp;

    x1 = 0;
    x2 = 0;
    y1 = 0;
    y2 = 0;
    for (let i = 0; i < out.length; i++) {
      const x0 = out[i];
      const y0 = b0Lp * x0 + b1Lp * x1 + b2Lp * x2 - a1Lp * y1 - a2Lp * y2;
      out[i] = y0;
      x2 = x1;
      x1 = x0;
      y2 = y1;
      y1 = y0;
    }
  }

  return out;
}

function detectOnsetsFromFlux(
  flux: Float32Array,
  frameDurationSec: number
): number[] {
  const n = flux.length;
  if (n < 3) return [];

  let sum = 0;
  for (let i = 0; i < n; i++) sum += flux[i];
  const globalMean = sum / n;
  if (globalMean <= 1e-7) return [];

  const halfWin = Math.max(4, Math.round(0.25 / frameDurationSec)); // +/- 250ms
  const minPeakGapFrames = Math.max(2, Math.round(0.065 / frameDurationSec)); // >= 65ms
  const onsets: number[] = [];
  let lastAccepted = -minPeakGapFrames;

  // Running prefix sum for O(N) adaptive threshold
  const prefix = new Float64Array(n + 1);
  for (let i = 0; i < n; i++) {
    prefix[i + 1] = prefix[i] + flux[i];
  }

  for (let i = 1; i < n - 1; i++) {
    const val = flux[i];
    if (val < flux[i - 1] || val <= flux[i + 1]) continue;

    const lo = Math.max(0, i - halfWin);
    const hi = Math.min(n - 1, i + halfWin);
    const localMean = (prefix[hi + 1] - prefix[lo]) / (hi - lo + 1);
    const thresh = localMean * 1.45 + globalMean * 0.25;

    if (val > thresh && val > 1e-5) {
      if (i - lastAccepted >= minPeakGapFrames) {
        onsets.push(round3(i * frameDurationSec));
        lastAccepted = i;
      } else if (onsets.length > 0 && val > flux[lastAccepted]) {
        onsets[onsets.length - 1] = round3(i * frameDurationSec);
        lastAccepted = i;
      }
    }
  }

  return onsets;
}

function estimateTempoAndBeats(params: {
  onsetEnv: Float32Array;
  onsets: number[];
  frameDurationSec: number;
  durationSec: number;
}): {
  bpm: number;
  bpmConfidence: number;
  beats: number[];
  beatsConfidence: number;
  downbeats: number[];
  downbeatsConfidence: number;
} {
  const { onsetEnv, onsets, frameDurationSec, durationSec } = params;
  const n = onsetEnv.length;
  const fps = 1 / frameDurationSec;

  // Normalize onset envelope (zero-mean positive emphasis)
  let mean = 0;
  for (let i = 0; i < n; i++) mean += onsetEnv[i];
  mean /= Math.max(1, n);
  const norm = new Float32Array(n);
  let energy = 0;
  for (let i = 0; i < n; i++) {
    const v = Math.max(0, onsetEnv[i] - mean * 0.6);
    norm[i] = v;
    energy += v * v;
  }

  if (energy <= 1e-9 || n < Math.round(fps * 1.5)) {
    const fallbackBpm = 100;
    const step = 60 / fallbackBpm;
    const beats: number[] = [];
    for (let t = 0; t < durationSec - 0.05; t += step) {
      beats.push(round3(t));
    }
    return {
      bpm: fallbackBpm,
      bpmConfidence: 0,
      beats,
      beatsConfidence: 0,
      downbeats: beats.filter((_, i) => i % 4 === 0),
      downbeatsConfidence: 0,
    };
  }

  const lagMin = Math.max(4, Math.floor((fps * 60) / 180));
  const lagMax = Math.min(n - 2, Math.ceil((fps * 60) / 60));
  const acf = new Float32Array(lagMax + 2);
  const rawValues: number[] = [];

  for (let lag = lagMin; lag <= lagMax; lag++) {
    let dot = 0;
    let count = 0;
    for (let i = 0; i + lag < n; i++) {
      dot += norm[i] * norm[i + lag];
      count++;
    }
    const corr = count > 0 ? (dot / Math.max(1, count)) / (energy / n) : 0;
    acf[lag] = corr;
    rawValues.push(corr);
  }

  // Pick strongest autocorrelation peak with gentle preference centered in 70-140 BPM
  let bestLag = Math.round((fps * 60) / 105);
  let bestWeightedScore = -1;
  for (let lag = lagMin; lag <= lagMax; lag++) {
    const bpmCand = (60 * fps) / lag;
    const inPreferredBand = bpmCand >= 70 && bpmCand <= 140 ? 1.0 : 0.92;
    const bandCenterPrior =
      0.92 + 0.08 * Math.exp(-0.5 * Math.pow((bpmCand - 105) / 36, 2));
    const score = acf[lag] * inPreferredBand * bandCenterPrior;
    if (score > bestWeightedScore) {
      bestWeightedScore = score;
      bestLag = lag;
    }
  }

  // Fold double/half tempo sensibly:
  // Default prefers 70-140 BPM when two octave candidates are close.
  const candBpm = (60 * fps) / bestLag;
  const halfLag = Math.round(bestLag / 2); // double BPM
  const doubleLag = Math.round(bestLag * 2); // half BPM
  const halfBpm = halfLag >= lagMin ? (60 * fps) / halfLag : 0;
  const doubleBpm = doubleLag <= lagMax ? (60 * fps) / doubleLag : 0;

  if (candBpm < 70) {
    if (
      halfLag >= lagMin &&
      halfBpm >= 70 &&
      halfBpm <= 140 &&
      acf[halfLag] >= acf[bestLag] * 0.78
    ) {
      bestLag = halfLag;
    }
  } else if (candBpm > 140) {
    if (
      doubleLag <= lagMax &&
      doubleBpm >= 70 &&
      doubleBpm <= 140 &&
      acf[doubleLag] >= acf[bestLag] * 0.78
    ) {
      bestLag = doubleLag;
    }
  } else {
    // Already in 70-140 BPM: only switch to the other octave candidate if it ALSO stays in 70-140 BPM
    // and clearly beats the current lag (never fold slow songs like 80 BPM up to 160 BPM).
    if (
      halfLag >= lagMin &&
      halfBpm >= 70 &&
      halfBpm <= 140 &&
      acf[halfLag] > acf[bestLag] * 1.05
    ) {
      bestLag = halfLag;
    } else if (
      doubleLag <= lagMax &&
      doubleBpm >= 70 &&
      doubleBpm <= 140 &&
      acf[doubleLag] > acf[bestLag] * 1.05
    ) {
      bestLag = doubleLag;
    }
  }

  // Parabolic interpolation around bestLag for sub-frame precision
  let refinedLag = bestLag;
  if (bestLag > lagMin && bestLag < lagMax) {
    const yL = acf[bestLag - 1];
    const yC = acf[bestLag];
    const yR = acf[bestLag + 1];
    const denom = yL - 2 * yC + yR;
    if (Math.abs(denom) > 1e-9) {
      const shift = Math.max(-0.5, Math.min(0.5, (0.5 * (yL - yR)) / denom));
      refinedLag = bestLag + shift;
    }
  }

  const bpm = Math.max(60, Math.min(180, Math.round(((60 * fps) / refinedLag) * 10) / 10));
  const beatPeriodSec = 60 / bpm;
  const beatPeriodFrames = beatPeriodSec * fps;

  // Confidence from peak prominence over median autocorrelation
  const sortedRaw = [...rawValues].sort((a, b) => a - b);
  const medianAcf = sortedRaw[Math.floor(sortedRaw.length * 0.5)] ?? 0;
  const peakAcf = acf[bestLag];
  const prominence = Math.max(0, peakAcf - medianAcf);
  const bpmConfidence = round3(clamp01(peakAcf * 0.75 + Math.min(1, prominence * 1.8) * 0.45));

  // Phase alignment sweep over one beat period
  const phaseStepMax = Math.max(1, Math.round(beatPeriodFrames));
  let bestPhaseFrame = 0;
  let bestPhaseScore = -1;
  for (let p = 0; p < phaseStepMax; p++) {
    let score = 0;
    for (let f = p; f < n; f += beatPeriodFrames) {
      const idx = Math.round(f);
      if (idx >= 0 && idx < n) {
        score += norm[idx];
        if (idx > 0) score += norm[idx - 1] * 0.35;
        if (idx + 1 < n) score += norm[idx + 1] * 0.35;
      }
    }
    if (score > bestPhaseScore) {
      bestPhaseScore = score;
      bestPhaseFrame = p;
    }
  }

  const phaseSec = bestPhaseFrame * frameDurationSec;
  const snapWindowSec = Math.min(0.08, beatPeriodSec * 0.22);

  // Build monotonic phase-aligned beats and snap to nearby onsets
  const beats: number[] = [];
  let onsetCursor = 0;
  let snappedCount = 0;
  for (let t = phaseSec; t < durationSec - 0.04; t += beatPeriodSec) {
    while (onsetCursor < onsets.length && onsets[onsetCursor] < t - snapWindowSec) {
      onsetCursor++;
    }
    let chosen = t;
    let bestDist = snapWindowSec + 1;
    for (let j = onsetCursor; j < onsets.length; j++) {
      const o = onsets[j];
      if (o > t + snapWindowSec) break;
      const dist = Math.abs(o - t);
      if (dist < bestDist) {
        bestDist = dist;
        chosen = o;
      }
    }
    if (chosen !== t) snappedCount++;
    const rounded = round3(Math.max(0, Math.min(durationSec - 0.01, chosen)));
    if (beats.length === 0 || rounded > beats[beats.length - 1] + 0.12) {
      beats.push(rounded);
    }
  }

  const snapRatio = beats.length > 0 ? snappedCount / beats.length : 0;
  const beatsConfidence = round3(clamp01(bpmConfidence * 0.7 + snapRatio * 0.3));

  // Guess downbeats every 4 beats by picking strongest beat-modulo-4 phase
  let bestMod = 0;
  if (beats.length >= 4) {
    const modScores = [0, 0, 0, 0];
    for (let i = 0; i < beats.length; i++) {
      const frame = Math.min(n - 1, Math.max(0, Math.round(beats[i] * fps)));
      modScores[i % 4] += onsetEnv[frame] ?? 0;
    }
    for (let m = 1; m < 4; m++) {
      if (modScores[m] > modScores[bestMod]) bestMod = m;
    }
  }
  const downbeats = beats.filter((_, i) => i % 4 === bestMod);
  const downbeatsConfidence = round3(Math.min(0.42, Math.max(0.15, beatsConfidence * 0.45)));

  return {
    bpm,
    bpmConfidence,
    beats,
    beatsConfidence,
    downbeats,
    downbeatsConfidence,
  };
}

function detectSections(params: {
  energyCurve: number[];
  centroidCurve: number[];
  durationSec: number;
}): MusicSection[] {
  const { energyCurve, centroidCurve, durationSec } = params;
  const n = energyCurve.length;

  if (n < 4 || durationSec < 6) {
    const eAvg =
      n > 0 ? energyCurve.reduce((a, b) => a + b, 0) / n : 0.4;
    const t1 = round3(durationSec / 3);
    const t2 = round3((durationSec * 2) / 3);
    return [
      { index: 0, label: 'intro', start: 0, end: t1, energy: round3(eAvg * 0.8), confidence: 0.35 },
      { index: 1, label: 'chorus', start: t1, end: t2, energy: round3(eAvg), confidence: 0.35 },
      { index: 2, label: 'outro', start: t2, end: round3(durationSec), energy: round3(eAvg * 0.7), confidence: 0.35 },
    ];
  }

  // Smooth 0.5s curves with 3-point box filter
  const smoothE = new Float32Array(n);
  const smoothC = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const l = Math.max(0, i - 1);
    const r = Math.min(n - 1, i + 1);
    const cnt = r - l + 1;
    let se = 0;
    let sc = 0;
    for (let j = l; j <= r; j++) {
      se += energyCurve[j] ?? 0;
      sc += centroidCurve[j] ?? 0;
    }
    smoothE[i] = se / cnt;
    smoothC[i] = sc / cnt;
  }

  // Novelty via before-vs-after sliding window difference on energy + centroid
  const winFrames = Math.max(3, Math.min(16, Math.floor(n / 7)));
  const novelty = new Float32Array(n);
  for (let i = winFrames; i < n - winFrames; i++) {
    let eBefore = 0;
    let cBefore = 0;
    let eAfter = 0;
    let cAfter = 0;
    for (let k = 1; k <= winFrames; k++) {
      eBefore += smoothE[i - k];
      cBefore += smoothC[i - k];
      eAfter += smoothE[i + k - 1];
      cAfter += smoothC[i + k - 1];
    }
    eBefore /= winFrames;
    cBefore /= winFrames;
    eAfter /= winFrames;
    cAfter /= winFrames;
    novelty[i] = Math.hypot((eAfter - eBefore) * 1.4, (cAfter - cBefore) * 0.9);
  }

  // Target 3..8 sections
  const targetSections = Math.max(
    3,
    Math.min(8, Math.round(durationSec / 28) + 2)
  );
  const targetInternalCuts = targetSections - 1;
  const minSectionFrames = Math.max(
    2,
    Math.min(Math.floor(n / 4), Math.round(Math.max(5, durationSec / 9) / ENERGY_CURVE_STEP_SEC))
  );

  // Candidate local peaks
  const candidates: Array<{ idx: number; score: number }> = [];
  for (let i = minSectionFrames; i < n - minSectionFrames; i++) {
    if (novelty[i] >= novelty[i - 1] && novelty[i] > novelty[i + 1] && novelty[i] > 0.02) {
      candidates.push({ idx: i, score: novelty[i] });
    }
  }
  candidates.sort((a, b) => b.score - a.score);

  const chosenFrames: number[] = [];
  for (const cand of candidates) {
    if (chosenFrames.length >= 7) break; // max 8 sections -> max 7 internal cuts
    const tooClose = chosenFrames.some((f) => Math.abs(f - cand.idx) < minSectionFrames);
    if (!tooClose) {
      chosenFrames.push(cand.idx);
    }
    if (chosenFrames.length >= targetInternalCuts && cand.score < 0.08) break;
  }

  // Guarantee at least 3 sections if enough duration
  if (chosenFrames.length < 2) {
    chosenFrames.length = 0;
    const c1 = Math.max(1, Math.round(n * 0.25));
    const c2 = Math.max(c1 + 1, Math.min(n - 1, Math.round(n * 0.72)));
    chosenFrames.push(c1, c2);
  }

  chosenFrames.sort((a, b) => a - b);

  const boundariesSec = [
    0,
    ...chosenFrames.map((f) => round3(f * ENERGY_CURVE_STEP_SEC)),
    round3(durationSec),
  ];

  // Build section stats
  const rawSections = boundariesSec.slice(0, -1).map((start, idx) => {
    const end = boundariesSec[idx + 1];
    const startIdx = Math.max(0, Math.floor(start / ENERGY_CURVE_STEP_SEC));
    const endIdx = Math.min(n, Math.max(startIdx + 1, Math.ceil(end / ENERGY_CURVE_STEP_SEC)));
    let eSum = 0;
    let cSum = 0;
    for (let k = startIdx; k < endIdx; k++) {
      eSum += energyCurve[k] ?? 0;
      cSum += centroidCurve[k] ?? 0;
    }
    const count = Math.max(1, endIdx - startIdx);
    const meanE = eSum / count;
    const meanC = cSum / count;
    const novScore =
      idx === 0 ? 0.5 : novelty[chosenFrames[idx - 1]] ?? 0.2;
    return {
      index: idx,
      start,
      end,
      energy: round3(clamp01(meanE)),
      centroid: meanC,
      confidence: round3(clamp01(0.35 + Math.min(0.6, novScore * 1.4))),
    };
  });

  // Heuristic section labeling:
  // Highest sustained energy = chorus
  let maxEnergyIdx = 0;
  const energies = rawSections.map((s) => s.energy);
  const sortedEnergies = [...energies].sort((a, b) => a - b);
  const medianEnergy = sortedEnergies[Math.floor(sortedEnergies.length / 2)] ?? 0;
  for (let i = 1; i < rawSections.length; i++) {
    if (rawSections[i].energy > rawSections[maxEnergyIdx].energy) {
      maxEnergyIdx = i;
    }
  }
  const peakEnergy = rawSections[maxEnergyIdx]?.energy ?? 0;

  return rawSections.map((sec, idx) => {
    let label: MusicSectionLabel = 'verse';
    const isFirst = idx === 0;
    const isLast = idx === rawSections.length - 1;
    const relPos = (sec.start + sec.end) * 0.5 / Math.max(1, durationSec);

    if (idx === maxEnergyIdx) {
      label = 'chorus';
    } else if (isFirst && (sec.energy <= medianEnergy * 1.05 || rawSections.length >= 4)) {
      label = 'intro';
    } else if (isLast && (sec.energy <= peakEnergy * 0.9 || rawSections.length >= 4)) {
      label = 'outro';
    } else if (peakEnergy > 0.05 && sec.energy >= peakEnergy * 0.86) {
      label = 'chorus';
    } else if (
      rawSections.length >= 5 &&
      relPos >= 0.58 &&
      relPos <= 0.85 &&
      sec.energy < peakEnergy * 0.84
    ) {
      label = 'bridge';
    } else {
      label = 'verse';
    }

    return {
      index: idx,
      label,
      start: sec.start,
      end: sec.end,
      energy: sec.energy,
      confidence: sec.confidence,
    };
  });
}

function detectVocalPhrases(
  samples: Float32Array,
  sampleRate: number,
  durationSec: number
): MusicVocalPhrase[] {
  const bandFiltered = applyVocalBandpass(samples, sampleRate);
  const voiceRes = analyzeAudioPcm(bandFiltered, sampleRate);

  if (!voiceRes.segments || voiceRes.segments.length === 0) {
    return [];
  }

  // Merge gaps under 250 ms
  const merged: Array<{ start: number; end: number }> = [];
  for (const seg of voiceRes.segments) {
    const start = Math.max(0, Math.min(durationSec, seg.start));
    const end = Math.max(start, Math.min(durationSec, seg.end));
    if (end - start < 0.08) continue;
    const prev = merged[merged.length - 1];
    if (prev && start - prev.end < VOCAL_GAP_MERGE_SEC) {
      prev.end = Math.max(prev.end, end);
    } else {
      merged.push({ start, end });
    }
  }

  // Compute confidence from segment RMS inside 200-3500 Hz vs noise floor
  return merged.map((seg) => {
    const sIdx = Math.max(0, Math.floor(seg.start * sampleRate));
    const eIdx = Math.min(bandFiltered.length, Math.ceil(seg.end * sampleRate));
    const stride = Math.max(1, Math.floor((eIdx - sIdx) / 256));
    let sumSq = 0;
    let cnt = 0;
    for (let i = sIdx; i < eIdx; i += stride) {
      const v = bandFiltered[i];
      sumSq += v * v;
      cnt++;
    }
    const segRms = cnt > 0 ? Math.sqrt(sumSq / cnt) : 0;
    const ratio = voiceRes.thresholdRms > 0 ? segRms / voiceRes.thresholdRms : 1;
    const conf = round3(clamp01(0.35 + Math.min(0.6, (ratio - 0.8) * 0.32)));
    return {
      start: round3(seg.start),
      end: round3(seg.end),
      confidence: conf,
    };
  });
}

/**
 * Pure music DSP analyzer operating on mono 22.05 kHz Float32 PCM.
 * Fail-safe: enforces a 25 s cap and never throws; on error or silence returns degraded fallback.
 */
export function analyzeMusicPcm(
  samples: Float32Array,
  sampleRate = 22050,
  options?: AnalyzeMusicOptions
): MusicAnalysis {
  const startedAt = typeof performance !== 'undefined' ? performance.now() : Date.now();
  const timeCapMs = options?.timeCapMs ?? MUSIC_ANALYSIS_TIME_CAP_MS;
  const nowMs = () => (typeof performance !== 'undefined' ? performance.now() : Date.now());
  const rawDuration =
    samples && samples.length > 0 && sampleRate > 0 ? samples.length / sampleRate : 0;

  if (!samples || samples.length < Math.max(256, Math.round(sampleRate * 0.25)) || rawDuration <= 0) {
    return createDegradedMusicAnalysis(Math.max(1, rawDuration), sampleRate);
  }

  const duration = round3(rawDuration);

  try {
    options?.onProgress?.(8, 'Measuring energy envelope');

    // Quick silence / peak check
    let peakSample = 0;
    const checkStride = Math.max(1, Math.floor(samples.length / 4096));
    for (let i = 0; i < samples.length; i += checkStride) {
      const a = Math.abs(samples[i]);
      if (a > peakSample) peakSample = a;
    }
    if (peakSample < 1e-4) {
      return createDegradedMusicAnalysis(duration, sampleRate);
    }

    const hopSamples = Math.max(64, Math.round(sampleRate * HOP_SEC));
    const frameDurationSec = hopSamples / sampleRate;
    const numFrames = Math.max(1, Math.floor((samples.length - FFT_SIZE) / hopSamples) + 1);

    const env10ms = new Float32Array(numFrames);
    const flux = new Float32Array(numFrames);
    const frameCentroids = new Float32Array(numFrames);

    const fft = new Radix2Fft512();
    const hann = buildHannWindow(FFT_SIZE);
    const frameBuf = new Float32Array(FFT_SIZE);
    const prevMag = new Float32Array((FFT_SIZE >> 1) + 1);
    const curMag = new Float32Array((FFT_SIZE >> 1) + 1);
    const binHz = sampleRate / FFT_SIZE;
    const maxHz = sampleRate * 0.5;
    const progressInterval = Math.max(50, Math.floor(numFrames / 12));

    for (let f = 0; f < numFrames; f++) {
      if (f % progressInterval === 0) {
        if (options?.shouldAbort?.() || nowMs() - startedAt > timeCapMs) {
          return createDegradedMusicAnalysis(duration, sampleRate);
        }
        const pct = 10 + Math.round((f / numFrames) * 48);
        options?.onProgress?.(pct, 'Analyzing spectrum and beats');
      }

      const start = f * hopSamples;
      let sumSq = 0;
      for (let i = 0; i < FFT_SIZE; i++) {
        const s = start + i < samples.length ? samples[start + i] : 0;
        frameBuf[i] = s * hann[i];
        if (i < hopSamples) sumSq += s * s;
      }
      env10ms[f] = Math.sqrt(sumSq / hopSamples);

      fft.computeMagnitude(frameBuf, curMag);

      let frameFlux = 0;
      let magSum = 0;
      let weightedFreqSum = 0;
      for (let b = 1; b < curMag.length; b++) {
        const m = curMag[b];
        if (f > 0) {
          const diff = m - prevMag[b];
          if (diff > 0) frameFlux += diff;
        }
        magSum += m;
        weightedFreqSum += b * binHz * m;
        prevMag[b] = m;
      }
      flux[f] = frameFlux / curMag.length;
      frameCentroids[f] = magSum > 1e-6 ? Math.min(1, weightedFreqSum / magSum / maxHz) : 0;
    }

    if (nowMs() - startedAt > timeCapMs) {
      return createDegradedMusicAnalysis(duration, sampleRate);
    }

    options?.onProgress?.(64, 'Detecting beats and tempo');

    // Downsample 10 ms RMS envelope & spectral centroid into 0.5 s curves
    const curveCount = Math.max(1, Math.ceil(duration / ENERGY_CURVE_STEP_SEC));
    const framesPerHalfSec = Math.max(1, Math.round(ENERGY_CURVE_STEP_SEC / frameDurationSec));
    const energyCurveRaw = new Float32Array(curveCount);
    const centroidCurve: number[] = [];
    let maxCurveRms = 1e-6;

    for (let c = 0; c < curveCount; c++) {
      const fStart = Math.min(numFrames - 1, c * framesPerHalfSec);
      const fEnd = Math.min(numFrames, (c + 1) * framesPerHalfSec);
      let rmsSqSum = 0;
      let centSum = 0;
      let count = 0;
      for (let f = fStart; f < fEnd; f++) {
        rmsSqSum += env10ms[f] * env10ms[f];
        centSum += frameCentroids[f];
        count++;
      }
      const rms = count > 0 ? Math.sqrt(rmsSqSum / count) : 0;
      energyCurveRaw[c] = rms;
      if (rms > maxCurveRms) maxCurveRms = rms;
      centroidCurve.push(count > 0 ? centSum / count : 0);
    }

    const energyCurve = Array.from(energyCurveRaw, (v) => round3(clamp01(v / maxCurveRms)));

    const onsets = detectOnsetsFromFlux(flux, frameDurationSec);
    const tempoRes = estimateTempoAndBeats({
      onsetEnv: flux,
      onsets,
      frameDurationSec,
      durationSec: duration,
    });

    if (nowMs() - startedAt > timeCapMs) {
      return createDegradedMusicAnalysis(duration, sampleRate);
    }

    options?.onProgress?.(80, 'Finding song sections');
    const sections = detectSections({
      energyCurve,
      centroidCurve,
      durationSec: duration,
    });

    if (nowMs() - startedAt > timeCapMs) {
      return createDegradedMusicAnalysis(duration, sampleRate);
    }

    options?.onProgress?.(90, 'Detecting vocal phrases');
    const vocalPhrases = detectVocalPhrases(samples, sampleRate, duration);

    options?.onProgress?.(100, 'Music analysis complete');

    return {
      schemaVersion: 1,
      duration,
      sampleRate,
      energyCurve,
      onsets,
      tempo: {
        bpm: tempoRes.bpm,
        confidence: tempoRes.bpmConfidence,
      },
      beats: tempoRes.beats,
      beatsConfidence: tempoRes.beatsConfidence,
      downbeats: tempoRes.downbeats,
      downbeatsConfidence: tempoRes.downbeatsConfidence,
      sections,
      vocalPhrases,
      degraded: false,
    };
  } catch {
    return createDegradedMusicAnalysis(duration, sampleRate);
  }
}
