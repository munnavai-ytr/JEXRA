# JEXRA Voice Sync (`lib/engine/voice` + `lib/audio`)

In-browser voice attachment, speech/pause detection, narration alignment, and master-clock audio playback. Zero server uploads and zero AI calls.

## Data Flow (Uploaded Voice & AI Voice)

```text
Uploaded voice (VoiceCard):
  → lib/audio/decode.ts (size/duration guard, AudioContext decode, mono ≤16 kHz, silence check)
  → lib/engine/voice/envelope.ts + segments.ts (10 ms RMS envelope & hysteresis speech/pause detector)
  → lib/engine/voice/align.ts (spoken-time beat snapping & non-overlapping word timings)

AI voice via Connected ElevenLabs (VoiceCard + NewProjectView):
  → lib/connections/elevenlabs/language.ts + models.ts (Unicode script detect + live model pick)
  → lib/connections/elevenlabs/browser/api.ts (/with-timestamps → MP3 + character timestamps)
  → lib/connections/browser/aiVoiceCache.ts (IndexedDB reuse cache, max 16 entries)
  → lib/engine/voice/charAlign.ts (exact code-point word & beat alignment; falls back cleanly)

Shared commit & playback:
  → lib/engine/voice/retime.ts (retimeSpec, clamped transitions, <= 60 s, voice asset ref)
  → lib/audio/voiceStore.ts (Blob saved ONLY in IndexedDB `jexra-voice`)
  → VideoPreviewPlayer (HTMLAudioElement master clock + mute + lazy gain boost > 100%)
```

## Alignment Algorithms (Plain English)
### Uploaded Recording (`align.ts`)
1. Compute a smoothed 10 ms RMS envelope on a dB-normalized `0..1` scale (`-65` to `-6` dB).
2. Estimate background noise (20th percentile) and speech energy (90th percentile), then scan with hysteresis thresholds. Merge gaps `< 0.12 s` and drop blips `< 0.08 s`.
3. Tokenize every beat narration using the shared Unicode tokenizer (`captions.ts`).
4. Map beat weights onto the **spoken-time axis** (excluding silence). Snap each beat cut to the longest detected pause within `±1.2 s`, keeping beats monotonic and `≥ 0.5 s`.
5. Place words strictly inside each beat's speech segments with a `0.08 s` minimum word length and no overlaps. If the total exceeds 400 words, merge the shortest adjacent pairs deterministically.

### AI Voice Character Alignment (`charAlign.ts`)
1. Map each non-empty beat narration onto script code-point indices (`normalizedAlignment` and proportional fallback if primary `alignment` is missing or malformed).
2. Map tokenized Unicode words (`tokenizeNarration`) onto exact start/end character timestamps, bridging micro-gaps `< 0.12 s` and enforcing monotonic `≥ 0.08 s` words capped at 400 captions.
3. Preserve empty-beat exclusions in `beatSpans` and compute confidence (`0.96` exact, `0.78` normalized, `0.4` proportional).

## Limits & Validation
- Max uploaded file size: **25 MB** (checked before reading bytes).
- Duration range: **1–60 s** (fast `<audio>` metadata check rejects `> 65 s` before decoding; AI voice > 60 s offers speed-up or Plan trimming).
- Analysis sample rate: mono, downsampled to **≤ 16 kHz**.
- AI voice script limit: **≤ 3,000 characters** (or active model cap). Speed presets `[0.9, 1, 1.1, 1.2]` when supported by the selected model.
- Sync slider: **−1.00 s to +1.00 s** (shifts from un-shifted base words so dragging never drifts).
- Volume slider: **0% to 150%** (values `> 100%` use a lazy Web Audio `GainNode`).
- Keyframe hold: scenes extended past their authored keyframes hold their final pose.

## Privacy & Missing Files
- Audio bytes live **only on the user's device** in IndexedDB (`jexra-voice`, keyed by `scopeId::assetId`; AI cache in `jexra-ai-voice-cache-v1`).
- Only tiny metadata (`assetId`, `mime`, `bytes`, `durationSec`, `gain`, `offsetSec`) enters `VideoSpec`.
- If a project is opened on another device or after clearing site data, the player falls back silently and `VoiceCard` prompts the user to re-attach or regenerate.

## Deferred
- Client-side OAuth login for ElevenLabs (pending `/lab/eleven-oauth` CORS/CIMD feasibility check).
- Speech-to-text (STT) phoneme-level alignment for arbitrary uploaded recordings.
