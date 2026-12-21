# JEXRA Film Flow (`Script + Voice → Video`)

JEXRA's primary creation flow starts from a user's **written script** and **recorded voice file** (both kept on the user's phone), then guides them through five calm steps:

1. **Script & Voice** *(built in N1)* — paste/write a Bangla, English, or mixed script, upload the matching voice file, inspect waveform + pause-based sentence timing, and nudge any break if needed.
2. **Characters** *(built in N2)* — AI reads the timed script sentences, extracts main/supporting characters, groups scenes by voice timing, suggests sets & background extras, and lets the user edit looks, rename, add characters, toggle Auto AI, or change scene locations.
3. **Plan** *(built in N3)* — code computes exact voice-synced shot durations and subtitles while the AI directs camera framing/moves/acting; user reviews/tweaks shots and taps **Create video**.
4. **Video** *(N4)* — renders the full video from the plan, mixes in the voice track, adds subtitles, and exports an MP4.
5. **Done** *(N4)* — watch, save, and share the exported video.

The previous idea-to-video wizard remains untouched and reachable at `/new?classic=1` for development only (not linked in the UI).

---

## Shared Data Contract (N1–N4)

```ts
// lib/film/types.ts
export type Lang = 'en' | 'bn';
export type FilmStep = 'voice' | 'characters' | 'plan' | 'create' | 'done';

export interface VoiceInfo {
  fileName: string; mime: string; sizeBytes: number;
  durationSec: number; sampleRate: number; channels: number;
  assetKey: string;            // key of the Blob in IndexedDB (never a URL/base64 in state)
}
export interface Pause { start: number; end: number }          // seconds, silence segments
export interface WordTime { text: string; start: number; end: number }
export interface SentenceTime {
  id: string;                 // 's1','s2',...
  text: string;
  start: number; end: number; // seconds in the voice track
  words: WordTime[];          // estimated inside the sentence
  confidence: number;         // 0..1
  snapped: boolean;           // boundary snapped to a real pause
}
export interface VoiceAnalysis {
  durationSec: number;
  speechStart: number; speechEnd: number;   // trimmed speech window
  pauses: Pause[];                           // interior pauses >= 0.18 s with >= 0.25 s speech either side
  peaks: number[];                           // 0..1, <= 300 values for the waveform
  noiseFloorDb: number; speechDb: number;
}
export interface TimingResult {
  sentences: SentenceTime[];
  quality: 'good' | 'fair' | 'rough';
  qualityNote: string;                       // short human sentence
  analysisVersion: 1;
}

// N2 additions
export type CharRole = 'main' | 'supporting';
export type AgeHint = 'child' | 'adult' | 'elder';
export type FilmSetId = 'pirate-deck' | 'town-street' | 'canyon-railway';
export type FilmHour = 'afternoon' | 'night' | 'dawn';

export interface FilmCharacter {
  id: string; name: string; role: CharRole; summary: string; ageHint: AgeHint;
  lookId: string; lookLocked: boolean; mentions: number; sceneIds: string[];
  origin: 'ai' | 'user'; inScript: boolean;
}
export interface FilmSceneExtra { label: string; count: number; hint?: string }
export interface FilmScene {
  id: string; title: string; start: number; end: number; sentenceIds: string[];
  setId: FilmSetId; hour: FilmHour; characterIds: string[];
  extras: FilmSceneExtra[]; mood?: string;
}
export interface SentenceTag { sentenceId: string; speakerId?: string; characterIds: string[] }
export interface ScriptAnalysis {
  v: 1; analyzedAt: number; scriptHash: string; modelId: string; logline: string;
  characters: FilmCharacter[]; scenes: FilmScene[]; sentenceTags: SentenceTag[];
  autoAi: boolean; source: 'ai' | 'fallback';
  edited?: boolean;
  analyzedBounds?: Array<[number, number]>;  // 0.1 s rounded sentence bounds at analysis time
  droppedCount?: number; notes?: string[];
}

export interface FilmDraft {                  // persisted draft (IndexedDB `jexra-film`, store `projects`)
  v: 1; id: string; createdAt: number; updatedAt: number;
  step: FilmStep;
  scriptText: string; language: Lang; languageAuto: boolean;
  voice?: VoiceInfo; voiceAnalysis?: VoiceAnalysis; timing?: TimingResult;
  timingNudged?: boolean;
  analysis?: ScriptAnalysis;
  characterStepConfirmed?: boolean;
  scriptHash?: string;
  // N3 additions
  plan?: FilmPlan;
  planConfirmed?: boolean;
}
```

---

## N2: AI Script Analysis & Characters Step

### Analysis Pipeline (`lib/film/analysis/`)
1. **Prompt (`prompt.ts`)**: sends only timed sentence IDs, start/end timestamps, script text, and the read-only catalog (7 looks, 3 sets + valid hours). Voice files, filenames, device info, and API keys are never included.
2. **Streaming runner (`index.ts`)**: calls the user's selected K1 key/model via `createChatClient` with `stream: true` and `maxTokens: 8000`. Retries up to 2 repair rounds strictly for JSON/schema parse issues; transport, auth, rate, timeout, and abort errors fail fast with friendly copy.
3. **Lenient schema (`schema.ts`)**: Zod v4 parser strips `<think>` blocks and markdown fences, extracts JSON object cleanly, and validates types.
4. **Deterministic normalizer (`normalize.ts`) & mention scanner (`textMatch.ts`)**:
   - Strips control chars and drops hallucinated characters absent from the script (guaranteeing ≥ 1 character by falling back to `Hero`/`নায়ক` if empty).
   - Deduplicates names and recomputes Bangla/English inflection-aware mention counts (`Rahim's`, `রহিমের`, `রহিমকে`, etc.).
   - Enforces role caps: ≤ 4 main, ≤ 3 supporting, ≤ 7 total (recording `droppedCount` when capped).
   - Repairs scenes into contiguous 10–30 s slices covering every sentence in order across the voice speech window (`≤ 8` scenes).
   - Clamps `setId` and `hour` to valid engine pairs (`pirate-deck`: afternoon/night/dawn; `town-street`: afternoon/night; `canyon-railway`: afternoon/dawn), limits ≤ 3 characters per scene, and clamps extras to 1–6 people.
5. **Cast assignment (`cast.ts`)**: assigns distinct looks from the 7-look catalog (`captain`, `deckhand`, `merchant`, `mechanic`, `detective`, `child`, `elder`), respecting `lookLocked`, age hints, and English/Bangla keywords. Picking an already-used look in `ChangeLookSheet` swaps both characters' looks cleanly.
6. **Offline fallback (`fallback.ts`)**: creates a single `Hero`/`নায়ক` lead (`captain`) and contiguous 15–20 s `town-street` (`afternoon`) scenes so users can continue without internet or an API key.

### Pure Metadata Isolation
`lib/film/castLooks.ts` mirrors the 7 cast IDs/blurbs and 3 set IDs/valid hours from `lib/shortkit/` without importing Three.js so pure analysis code and Bun unit tests run cleanly without WebGL.

### Re-analysis, Hash Tolerance & Draft Persistence
- `computeScriptHash` computes a 53-bit dual-pass hash over NFC-normalized script text, sentence texts, and 0.1 s rounded timings; `effectiveScriptHash` keeps the analyzed baseline when sentence texts match and every boundary nudge is `< 0.5 s`.
- Returning to **Characters** after editing the script/voice triggers automatic re-analysis, or shows an inline stale-analysis banner when the user has manual character edits (`edited`, user-added characters, or locked looks).
- `clampStepForDraft` ensures loaded drafts never land on a later step whose voice, timing, or confirmed character prerequisites are missing or stale.
- `lib/film/store.ts` tolerantly validates drafts inside IndexedDB `jexra-film`, clamps long filenames (`≤ 120` chars, preserving extension), repairs unknown/duplicate `lookId`s, and returns `{ saved, droppedSections }` from `saveDraft`.

---

## N3: Plan Step ("Code is the Editor, LLM is the Director")

### Architecture (`lib/film/plan/`)
- **Timeline (`timeline.ts`)**: maps voice-time scenes to a 0.1 s quantized video timeline starting at `offsetSec = max(0, speechStart - 0.4)` with `totalSec = min(voiceDuration, speechEnd + 0.6) - offsetSec` rounded up to 0.1 (`4.5–61.0 s`). Merges scenes `< 4.5 s`, splits scenes `> 30.0 s`, and caps at `≤ 8` scenes.
- **Shot skeleton & subtitles (`skeleton.ts`)**: builds contiguous shot windows from voice sentences (`1.5–4.0 s` each, `3–14` shots/scene), splits `> 4.0 s` sentences at punctuation/pause word boundaries, merges `< 1.5 s` pieces without mixing two different speakers, solves integer-tenths durations so shot sum equals scene length exactly, and produces monotonic 30 fps scene-relative `WordCue[]` (`≥ 4` frames per word, pause extension `≤ 7` frames / `0.25 s`).
- **Scene cast & extras (`cast.ts`)**: caps `≤ 3` actors per scene (main before supporting, then mentions), adds up to `2` background extras using unused looks rotated deterministically by scene index, and always returns `≥ 1` slot.
- **Director LLM (`prompt.ts`, `schema.ts`, `index.ts`)**: sends ONLY the chosen set's catalog + anchor XZ coords, scene cast table, summary/mood, and fixed shot list (no voice blobs, filenames, device info, or API keys). Includes a concise `ACTING GUIDE` for the 35 story-ready acts (classic 8 + 27 non-prop clips) and optional `walk` `style` (`run | sneak | crawl`). Streams with `allowTruncated: false` and `maxTokens: 6000` (escalating `6000 → 9000 → 12000` on truncation). Fatal transport errors (`auth|credits|rate|timeout|network|cors|server|abort`, plus `model` with an HTTP status) throw immediately without entering repair loops. Truncated, parse, empty statusless `model` output, and schema/validation/compile errors get up to 2 repair rounds, then fall back cleanly to the deterministic offline `basicDirect` camera plan.
- **Assembly & shot editing (`assemble.ts`, `basic.ts`, `edit.ts`)**: code owns `seconds`, shot durations, dialogue `line` (`at: 0.04`, grapheme-sliced `≤ 80` code units so Bangla marks never tear), and narration silence. Fixes overlapping start anchors, framing runs, extra whips (`≤ 4`), and dialogue focus. `basicDirect` adds at most one deterministic `jumpBack` (for `!` on listener) or `thinking` (for `?`) act on a middle shot. Shot editing (`ShotSheet`) is camera-only (`framing`, `move`, `focus`, `side`, `height`, `transition`; shot 0 transition locked to `cut`) and re-validates/compiles before accepting.
- **Concurrency, staleness & persistence**: `planAll` runs up to 2 scenes concurrently, drops to 1 on `rate` error (retrying once with `retryAfterSec` capped at 20 s), merges scene updates safely without overwriting `edited` scenes, saves partial progress throttled to `≤ 1 / 1.5 s`, and preserves already-`ready` and edited `basic` scenes on resume. Pure signature helpers (`signature.ts`) track `basedOn` (including sentence bounds rounded to `0.05 s` and timeline `offsetSec`/`totalSec`) plus per-scene `sourceHash`/`sourceSceneIds` for merged/split scenes. Draft parser validates each scene's `ShortSpec` (accepting `seconds` up to `31`, pre-slicing `wordCue.t` to `120` chars before Zod validation, resetting invalid specs to `pending`) and keeps whole plan `≤ 120 KB`.

### Backward-Compatible Voice-Synced Engine Mode (4 files only)
1. `lib/shortkit/spec/schema.ts`: allows decimal `seconds` in `4.5..30` at the schema level (`LIMITS` unchanged).
2. `lib/shortkit/spec/words.ts`: adds `cuesInRange(words, f0, f1)` selecting word cues whose midpoint falls in `[f0, f1)`.
3. `lib/shortkit/spec/validate.ts`: adds `ValidateSpecOptions { voiceSynced?: boolean }`. Classic mode keeps byte-for-byte rules (`LIMITS.minSeconds = 10`, integer) and reports `SECONDS_RANGE` instead of a Zod error for out-of-range or non-integer seconds; voice-synced mode checks `4.5..30` (≤ 1 decimal), shot bounds `ceil(s/4)..floor(s/1.5)` clamped to `3..14`, and skips `LONG_FIRST_SHOT`, `OPENING_TOO_LONG`, `PACING_SLOW`, and `LINE_TOO_LONG`.
4. `lib/shortkit/spec/compile.ts`: adds `CompileSpecOptions { voice?: { words: WordCue[] } }`. When supplied, uses voice `WordCue[]` directly instead of `wordsForLine` and drives `talk` timing from `cuesInRange`. Classic path is untouched.

---

## N4: Create Video & MP4 Export with User Voice

### Steps
4. **Create (`components/film/steps/CreateStep.tsx` + `components/film/create/FilmPlayer.tsx`)** — entered only when the plan is confirmed, fresh (`!isPlanStale`), all scenes have a compiled spec, and the voice Blob exists in IndexedDB.
   - **Single-WebGL-context preview player**: renders scene-by-scene using the user's `<audio>` element as the master clock. Keeps the last drawn frame visible with a `"Loading scene…"` shimmer while disposing the previous scene and building the next (pausing audio across the switch gap). Pure CPU pre-compilation warms the next scene within `1.5 s` of the boundary on mid/high tiers only.
   - **Export controls**: resolution chooser (`360p` default / `540p` / `720p` / `1080p`; tier-unsupported presets disabled with reason), ETA from `perfHistory` (with safe tier defaults), Gentle mode toggle (default ON for low/mid tier), wake-lock notice, cooling/hot-pause prompts from `SafetyGuard`, cancel, and resume prompt on reload.
5. **Done (`components/film/steps/FilmDoneStep.tsx`)** — `<video controls playsInline>` playback of the finished MP4, **Download MP4** (sanitized filename `Jexra video YYYY-MM-DD.mp4`, never script text), **Share** (Web Share Level 2 with files when supported), **Make another** (new draft, keeps keys/settings), and **Back to edit** (returns to Plan). The MP4 Blob is saved to IndexedDB `jexra-story-videos` (`source: 'film'`, local-only title from the first words of the script); `FilmDraft.export` stores metadata + `videoId` only.

### Exporter Architecture (`lib/film/export/`)
- **Sequential single-context encoding**: `sceneRunner.ts` compiles one scene at a time (`compileSpec(scene.spec, { voice: { words } })`), renders frames `0..frameCount-1` through `createSetScene` + `createCompositor`, encodes H.264 via WebCodecs `VideoEncoder` (backpressure `encodeQueueSize > 4`, key frames at scene start & every 60 frames) using **global** 30 fps microsecond timestamps (`frames.ts`), and disposes the scene + compositor canvas before starting the next scene.
- **Audio preparation & encoding**: `audio.ts` decodes the voice Blob, rejects > 75 s, slices `[offsetSec, offsetSec+totalSec]` (padding trailing silence if short), caps to 2 channels, resamples to `48 000 Hz` via `OfflineAudioContext`, applies 20 ms linear fades, and chunks into 1024-sample `f32-planar` frames. `audioEncode.ts` encodes at `96 kbps` with drift-free microsecond timestamps.
- **Muxing & resume**: `exportFilm.ts` writes all encoded video and audio chunks into a single `mp4-muxer` instance (`fastStart: 'in-memory'`, `firstTimestampBehavior: 'strict'`). Finished scenes persist in IndexedDB `jexra-export` under `filmJob:<draftId>:<basedOnHash>:<resolution>` (24 h TTL) so locked screens or closed tabs resume from the next unfinished scene. Explicit cancel clears the job; storage errors degrade cleanly to in-memory with a warning.

### Codecs Fallback Table

| Track | Preferred | Fallback | When Neither Works |
| --- | --- | --- | --- |
| Video | H.264 (`avc1.42E01F` → `4D4028` → `640028` → `64002A`, hardware preferred) | Same profiles with `no-preference` | Preview still works; export disabled with friendly browser notice |
| Audio | AAC-LC (`mp4a.40.2`, 96 kbps, 48 kHz) | Opus (`opus`, 96 kbps, 48 kHz) | Video-only MP4 export + warning + **Download voice** button |

---

## Limits (V1)

- **Voice duration**: 5–60 seconds (`4.6–60.4 s` accepted tolerance; pre-probed before full decode; exporter rejects > 75 s)
- **Voice file size**: ≤ 16 MB (`MP3, M4A, WAV, OGG, AAC, OPUS, WebM, FLAC, 3GP, AMR`; unprobed non-WAV files > 12 MB rejected pre-decode)
- **Script length**: 20–1,200 characters for creation (parser keeps up to 6,000 chars)
- **Sentences**: ≤ 40 per script (English/Bangla speech tags merged; fragments `< 8` letters merged)
- **Characters**: ≤ 7 total (≤ 4 main, ≤ 3 supporting), ≤ 3 shown per scene (≤ 2 extras filling free slots)
- **Sets**: 3 (`pirate-deck`, `town-street`, `canyon-railway`), ≤ 8 scenes per video, hard cuts between scenes
- **Plan**: `4.5–30.0 s` per scene, `≤ 61.0 s` total, `3–14` shots/scene (`1.5–4.0 s` each), serialized plan `≤ 120 KB`, user re-plan note `≤ 160` chars
- **Storage retention** (`jexra-film` IndexedDB): ≤ 5 drafts, ≤ 150 MB of voice blobs, drafts older than 21 days pruned automatically, orphan blobs removed, active draft never deleted. Export resume jobs (`jexra-export`) expire after 24 h.

---

## Privacy

- In **N1**, script text and voice file never leave the phone.
- In **N2**, only timed sentence IDs/timestamps/text and the read-only catalog are sent directly to the user's chosen BYOK AI provider. Voice blobs, filenames, and device info are never sent.
- In **N3**, only the chosen set's catalog/anchor coordinates, scene cast table, summary/mood, and fixed shot list reach the user's BYOK AI provider.
- In **N4**, preview, audio encoding, H.264 encoding, MP4 muxing, and saving all run 100% locally on the phone.
- Anonymous usage sharing records only funnel step names (`voice_ok`, `analysis_ok`, `characters_ok`, `plan_ok`, `export_start`, `export_ok`, `saved`) — never scripts, names, prompts, plan contents, filenames, voice durations, or audio data.
- API keys are never logged, serialized into drafts, or included in error messages.

---

## Known Limitations

- Timing is estimated from **real pauses**, not speech recognition. If a recording has very few pauses or heavy noise (< 12 dB SNR), JEXRA marks quality as **Rough** so users can nudge breaks manually.
- The 3D engine currently ships **7 distinct character looks** and **3 locations** (up to 3 characters on screen at once, 1–2 background extras, hard cuts between scenes, up to 1 minute); **Create character** is shown locked as `"Coming soon"`.
- No engine files in `lib/shortkit/**` were modified for N4 — `createSetScene().dispose()` already frees all WebGL resources cleanly.

---

## E3: Camera Library & 2D Effects Integration

- The director prompt now includes concise `CINEMATOGRAPHY GUIDE` and `EFFECTS GUIDE` blocks covering the 6 framings, 17 moves, `ots` `from`, and 16 deterministic 2D effects (see `docs/CAMERA_AND_FX.md`).
- `basicDirect` offline fallback rotates `wide/medium/close/extreme` and 8 safe moves with no `ots`, no `drone`, and no effects.
- `ShotSheet` exposes all 6 framings, 17 moves (with hint labels), and an `Over shoulder of` (`from`) picker when `ots` is active.
- `FilmPlayer` and `sceneRunner` pass `{ fx: story.fx, tier: deviceTier }` into `createCompositor` so effects render identically in preview and exported MP4 (after vignette, before subtitles).
