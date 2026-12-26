/**
 * `lib/engine/voice` — Pure, deterministic voice analysis & narration alignment.
 *
 * Modules:
 * - `envelope.ts` — 10 ms dB-normalized RMS envelope, peaks, file checks, deterministic asset id.
 * - `segments.ts` — Adaptive percentile + hysteresis speech/pause detector.
 * - `align.ts`    — Pause-snapped beat & word alignment reusing `captions.ts` tokenization.
 * - `retime.ts`   — `retimeSpec`, `updateVoiceSync`, and lossless `clearVoice`.
 *
 * Rules: imports only sibling modules under `lib/engine/**` (no DOM, network, storage, clocks, or randomness).
 * Same inputs always produce byte-identical outputs.
 */

export * from './envelope';
export * from './segments';
export * from './align';
export * from './retime';
