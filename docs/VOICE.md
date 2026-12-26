# JEXRA Voice Sync (`lib/engine/voice` + `lib/audio`)

In-browser voice attachment, speech/pause detection, narration alignment, and master-clock audio playback. Zero server uploads and zero AI calls.

## Data Flow

```text
User picks audio file (VoiceCard)
  → lib/audio/decode.ts (size/duration guard, AudioContext decode, mono ≤16 kHz, silence check)
  → lib/engine/voice/envelope.ts (10 ms dB-normalized RMS envelope, 300 waveform peaks, asset id)
  → lib/engine/voice/segments.ts (20th/90th percentile hysteresis speech/pause detector)
  → lib/engine/voice/align.ts (spoken-time beat snapping & non-overlapping word timings)
  → lib/engine/voice/retime.ts (retimeSpec, clamped transitions, <= 60 s, voice asset ref)
  → lib/audio/voiceStore.ts (Blob saved ONLY in IndexedDB `jexra-voice`)
  → VideoPreviewPlayer (HTMLAudioElement master clock + mute + lazy gain boost > 100%)
```

## Alignment Algorithm (Plain English)
1. Compute a smoothed 10 ms RMS envelope on a dB-normalized `0..1` scale (`-65` to `-6` dB).
2. Estimate background noise (20th percentile) and speech energy (90th percentile), then scan with hysteresis thresholds. Merge gaps `< 0.12 s` and drop blips `< 0.08 s`.
3. Tokenize every beat narration using the shared Unicode tokenizer (`captions.ts`).
4. Map beat weights onto the **spoken-time axis** (excluding silence). Snap each beat cut to the longest detected pause within `±1.2 s`, keeping beats monotonic and `≥ 0.5 s`.
5. Place words strictly inside each beat's speech segments with a `0.08 s` minimum word length and no overlaps. If the total exceeds 400 words, merge the shortest adjacent pairs deterministically.
6. Compute a `confidence` score (`0..1`) from spoken-duration match and punctuation/pause agreement. When `< 0.35`, show a gentle best-effort hint.

## Limits & Validation
- Max file size: **25 MB** (checked before reading bytes).
- Duration range: **1–60 s** (fast `<audio>` metadata check rejects `> 65 s` before decoding).
- Analysis sample rate: mono, downsampled to **≤ 16 kHz**.
- Sync slider: **−1.00 s to +1.00 s** (shifts from un-shifted base words so dragging never drifts).
- Volume slider: **0% to 150%** (values `> 100%` use a lazy Web Audio `GainNode`).
- Keyframe hold: scenes extended past their authored keyframes hold their final pose.

## Privacy & Missing Files
- Audio bytes live **only on the user's device** in IndexedDB (`jexra-voice`, keyed by `scopeId::assetId`).
- Only tiny metadata (`assetId`, `mime`, `bytes`, `durationSec`, `gain`, `offsetSec`) enters `VideoSpec`.
- If a project is opened on another device or after clearing site data, the player falls back silently and `VoiceCard` prompts the user to re-attach or remove the voice.

## Deferred (Not in F6a)
- **F6b**: AI / TTS voice generation.
- **F6c**: MP4 export with muxed voice audio.
- Speech-to-text (STT) phoneme-level word alignment.
