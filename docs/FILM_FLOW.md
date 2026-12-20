# JEXRA Film Flow (`Script + Voice → Video`)

JEXRA's primary creation flow starts from a user's **written script** and **recorded voice file** (both kept on the user's phone), then guides them through five calm steps:

1. **Script & Voice** *(built in N1)* — paste/write a Bangla, English, or mixed script, upload the matching voice file, inspect waveform + pause-based sentence timing, and nudge any break if needed.
2. **Characters** *(built in N2)* — AI reads the timed script sentences, extracts main/supporting characters, groups scenes by voice timing, suggests sets & background extras, and lets the user edit looks, rename, add characters, toggle Auto AI, or change scene locations.
3. **Plan** *(N3)* — AI generates a timed scene/shot plan matched to the voice boundaries; user reviews and taps Create.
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

## Limits (V1)

- **Voice duration**: 5–60 seconds (`4.6–60.4 s` accepted tolerance; pre-probed before full decode)
- **Voice file size**: ≤ 16 MB (`MP3, M4A, WAV, OGG, AAC, OPUS, WebM, FLAC, 3GP, AMR`; unprobed non-WAV files > 12 MB rejected pre-decode)
- **Script length**: 20–1,200 characters for creation (parser keeps up to 6,000 chars)
- **Sentences**: ≤ 40 per script (English/Bangla speech tags merged; fragments `< 8` letters merged)
- **Characters**: ≤ 7 total (≤ 4 main, ≤ 3 supporting), ≤ 3 shown per scene
- **Sets**: 3 (`pirate-deck`, `town-street`, `canyon-railway`), ≤ 8 scenes per video
- **Storage retention** (`jexra-film` IndexedDB): ≤ 5 drafts, ≤ 150 MB of voice blobs, drafts older than 21 days pruned automatically, orphan blobs removed, active draft never deleted.

---

## Privacy

- In **N1**, script text and voice file never leave the phone.
- In **N2**, only timed sentence IDs/timestamps/text and the read-only catalog are sent directly to the user's chosen BYOK AI provider. Voice blobs, filenames, and device info are never sent.
- Anonymous usage sharing records only funnel step names (`voice_ok`, `analysis_ok`, `characters_ok`) — never scripts, names, prompts, or audio data.
- API keys are never logged, serialized into drafts, or included in error messages.

---

## Known Limitations

- Timing is estimated from **real pauses**, not speech recognition. If a recording has very few pauses or heavy noise (< 12 dB SNR), JEXRA marks quality as **Rough** so users can nudge breaks manually.
- The 3D engine currently ships **7 distinct character looks** and **3 locations**; **Create character** is shown locked as `"Coming soon"`.

---

## How Later Builds Plug In

- **N3 (Plan)**: reads `draft.timing`, `draft.analysis.characters`, and `draft.analysis.scenes`; writes optional `draft.plan`. Fires `trackFunnel('plan_ok')`.
- **N4 (Video & Done)**: loads the original voice Blob via `getAsset(draft.voice.assetKey)` from IndexedDB, renders shots synchronized to `draft.timing`, mixes audio + subtitles, and exports an MP4.
