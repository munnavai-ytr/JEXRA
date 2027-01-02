/**
 * `lib/engine/voice` — Pure, deterministic voice analysis & narration alignment.
 *
 * Modules:
 * - `envelope.ts` — 10 ms dB-normalized RMS envelope, peaks, file checks, deterministic asset id.
 * - `segments.ts` — Adaptive percentile + hysteresis speech/pause detector.
 * - `align.ts`    — Pause-snapped beat & word alignment reusing `captions.ts` tokenization.
 * - `charAlign.ts`— Exact character-level timestamp alignment (ElevenLabs TTS).
 * - `retime.ts`   — `retimeSpec`, `updateVoiceSync`, and lossless `clearVoice`.
 * - `fade.ts`     — Pure linear voice fade-in/fade-out envelope and `updateVoiceFade`.
 *
 * Rules: imports only sibling modules under `lib/engine/**` (no DOM, network, storage, clocks, or randomness).
 * Same inputs always produce byte-identical outputs.
 */

export * from './envelope';
export * from './segments';
export * from './align';
export * from './charAlign';
export * from './retime';
export * from './fade';
