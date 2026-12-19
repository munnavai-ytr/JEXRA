export const ENVELOPE_FLOOR_DB = -90;
const EPS = 1e-9;

/**
 * Computes RMS amplitude in dB for a slice of hop frames so callers can
 * yield to the event loop between chunks on mobile CPUs.
 */
export function computeRmsEnvelopeChunk(
  mono: Float32Array,
  sampleRate: number,
  hopMs: number,
  outDb: Float32Array,
  startFrame: number,
  frameCount: number
): void {
  const hopSamples = Math.max(1, Math.round((sampleRate * hopMs) / 1000));
  const endFrame = Math.min(outDb.length, startFrame + frameCount);

  for (let f = startFrame; f < endFrame; f += 1) {
    const start = f * hopSamples;
    const end = Math.min(mono.length, start + hopSamples);
    const len = end - start;
    if (len <= 0) {
      outDb[f] = ENVELOPE_FLOOR_DB;
      continue;
    }
    let sumSq = 0;
    for (let i = start; i < end; i += 1) {
      const v = mono[i];
      sumSq += v * v;
    }
    const rms = Math.sqrt(sumSq / len);
    if (rms <= EPS) {
      outDb[f] = ENVELOPE_FLOOR_DB;
    } else {
      const db = 20 * Math.log10(rms);
      outDb[f] = db < ENVELOPE_FLOOR_DB ? ENVELOPE_FLOOR_DB : db > 0 ? 0 : db;
    }
  }
}

/**
 * Computes a full RMS dB envelope with a fixed hop size (default 20 ms).
 */
export function rmsEnvelopeDb(
  mono: Float32Array,
  sampleRate: number,
  hopMs = 20
): Float32Array {
  if (mono.length === 0 || sampleRate <= 0 || hopMs <= 0) {
    return new Float32Array(0);
  }
  const hopSamples = Math.max(1, Math.round((sampleRate * hopMs) / 1000));
  const frameCount = Math.ceil(mono.length / hopSamples);
  const out = new Float32Array(frameCount);
  computeRmsEnvelopeChunk(mono, sampleRate, hopMs, out, 0, frameCount);
  return out;
}
