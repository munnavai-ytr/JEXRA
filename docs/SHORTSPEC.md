# ShortSpec v1 Reference

`ShortSpec` is the declarative JSON storyboard format compiled by JEXRA into a `DemoStory` (`lib/shortkit/engine/demos/types.ts`) for deterministic 30 fps 3D playback and WebCodecs MP4 export.

## Top-Level Fields (`lib/shortkit/spec/schema.ts`)

| Field | Type | Constraints | Notes |
| --- | --- | --- | --- |
| `version` | `1` | Literal `1` | Schema version |
| `title` | `string` | `1..60` chars | Displayed in player title overlay & story picker |
| `language` | `'en' \| 'bn'` | Required | `'bn'` renders Noto Sans Bengali subtitles cleanly |
| `setId` | `string` | One of catalog sets | Currently `pirate-deck`, `town-street`, `canyon-railway` |
| `hour` | `'afternoon' \| 'night' \| 'dawn'` | Must exist in set's `hours` | e.g. `town-street` supports `afternoon \| night` |
| `seconds` | `integer` | `10..30` | Multiplied by 30 fps (`300..900` frames) |
| `cast` | `CastEntrySpec[]` | `1..3` entries | `{ id, castId, start }` where `id` matches `/^[a-z][a-z0-9_]{0,15}$/` |
| `shots` | `ShotSpec[]` | `3..14` shots | Sum of `shot.seconds` must match `seconds` (`±0.05s`) |
| `note` | `string` (optional) | Max `160` chars | Author/LLM metadata note |

## Shot Fields

- `seconds`: `1.5..4.0` (rounded to `0.1s` during normalization). Opening shot `> 3.2s` raises `LONG_FIRST_SHOT` warning.
- `framing`: `'wide' | 'medium' | 'close'`
- `focus`: a local actor `id`, a set anchor `id`, or `'group'` (centroid of cast)
- `side`: `'left' | 'center' | 'right'` (camera azimuth offset around focus: `-40° / 0° / +40°`)
- `height`: `'low' | 'eye' | 'high'` (`0.75× / 1.0× / 1.25×` framing Y)
- `move`: `'push' | 'pull' | 'arcL' | 'arcR' | 'drift' | 'shake'`
- `transition`: `'cut' | 'whip'` (ignored on shot 0; max `2` whips per short)
- `acts`: `0..4` objects `{ actor, do, to?, at?, span?, side? }`
  - `do` enum: `'walk' | 'point' | 'look' | 'turn' | 'wave' | 'nod' | 'shakeHead' | 'carry'`
  - `'talk'` is **never** listed in `acts` — any shot with `line` automatically triggers the speaker's `talk` action and reaction `look` actions from idle castmates.
- `line` (optional): `{ actor, text (max 80 chars), at? (0..0.6, default 0.08) }`

## Catalog Summary (`lib/shortkit/spec/catalog.ts`)

- **Sets**:
  - `pirate-deck` (`afternoon | night | dawn`)
  - `town-street` (`afternoon | night`)
  - `canyon-railway` (`afternoon | dawn`)
- **Cast**: `captain`, `deckhand`, `merchant`, `mechanic`, `detective`, `child`, `elder`.

## Normalization, Validation & Word Timing

1. **`normalizeSpec` (`lib/shortkit/spec/normalize.ts`)**:
   - Rounds `shot.seconds` to `0.1s`.
   - Auto-absorbs `<= 0.5s` total difference into the last shot (`SECONDS_ADJUSTED`).
   - Fills act defaults (`at`, `span`, `side`), trims dialogue whitespace, clamps act intervals inside `[0, 1]` (`ACT_CLAMPED`), and stretches tight walk spans up to the shot end so speed stays `<= 1.8 m/s` (`WALK_STRETCHED`).
2. **`validateSpec` (`lib/shortkit/spec/validate.ts`)**:
   - Rejects unknown sets/hours/cast/actors/anchors, duplicate actor IDs, invalid shot counts, duration mismatches, `> 2` whips, missing act targets, non-anchor walk targets, overlapping actor walks, walk speed `> 1.8 m/s`, and dialogue lines exceeding `3.0 words/s` or `8 frames/word`.
   - Emits non-blocking style warnings (`LONG_FIRST_SHOT`, `SAME_FRAMING_RUN`, `SPEAKER_NOT_VISIBLE`, `NO_DIALOGUE`, `LANGUAGE_MISMATCH`, `STATIC_ENDING`).
3. **`wordsForLine` (`lib/shortkit/spec/words.ts`)**:
   - Allocates `[shotStart + at * shotLen, shotEnd - 4)` proportionally by `(letters + 2)` with a hard floor of `8 frames` per word (returning `null` if the line cannot fit).

## Camera Director Invariants (`lib/shortkit/spec/director.ts`)

- **Set Bounding Box (`lib/shortkit/spec/limits.ts`)**: Every generated frame stays inside `CAMERA_LIMITS[setId]` (`x/y/z` bounds derived from the set's reference stills and demo tracks) while respecting `[minDist = 2.0m, maxDist = 7.5m]`.
- **Pirate Deck Orientation**: Because `pirate-deck` cameras live at the bow (`+X`) looking toward the deck (`-X`), `setBaseAzimuth` uses `+90°` when `box.x[0] >= 1.5`, whereas `town-street` and `canyon-railway` look from `+Z` (`0°`).
- **Cut Distinction & Smooth Moves**: Cuts enforce `> 3.05m` position delta or `> 20.5°` view angle delta across shot boundaries (`evalTrack` move trajectories are pre-simulated against `CAMERA_LIMITS` and paired with gentle inward moves when near an edge to keep still frames `<= 8%`).
- **Whip Timing**: `checkTrack` (`lib/shortkit/checkers/camera_check.ts`) treats a sweep `[f0, f1]` as covering frames `f0 < F <= f1`. Therefore `director.ts` schedules `'whip'` over `[s1 - 9, s1 - 1]` (8 frames, within the `3..17f` limit) immediately before the shot cut at `s1`.

## Browser-Direct OpenRouter BYOK & Script Lab (`/studio-test/script`)

- `lib/shortkit/llm/keyStore.ts`: Stores the user's OpenRouter API key in `sessionStorage` by default (optional opt-in to `localStorage` via "Remember key"). Never written to any server or log.
- `lib/shortkit/llm/openrouter.ts`: Fetches public model pricing metadata from `https://openrouter.ai/api/v1/models` (cached 10 min, no `Authorization` header) and calls `https://openrouter.ai/api/v1/chat/completions` directly from the browser (`90s` timeout, abortable, auto-retries without `response_format` on `400/unsupported`, and redacts keys in all error strings).
- `lib/shortkit/llm/generate.ts`: Runs up to 3 attempts (1 generation + up to 2 schema/validator/compile repair rounds) and produces a `DemoStory` registered via `saveSpec` / `loadGeneratedDemo` (`jexra.script.spec.v1`) for playback and MP4 export inside `/studio-test`.
