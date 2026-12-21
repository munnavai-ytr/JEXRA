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
- `framing`: `'wide' | 'medium' | 'close' | 'extreme' | 'drone' | 'ots'` (see `docs/CAMERA_AND_FX.md`)
- `focus`: a local actor `id`, a set anchor `id`, or `'group'` (centroid of cast)
- `from` (optional): local actor `id` whose shoulder `'ots'` looks over (must differ from `focus`; auto-falls back to `'medium'` if invalid)
- `side`: `'left' | 'center' | 'right'` (camera azimuth offset around focus: `-40° / 0° / +40°`)
- `height`: `'low' | 'eye' | 'high'` (`0.75× / 1.0× / 1.25×` framing Y)
- `move`: classic 6 (`'push' | 'pull' | 'arcL' | 'arcR' | 'drift' | 'shake'`) + E3 11 (`'truckL' | 'truckR' | 'craneUp' | 'craneDown' | 'zoomIn' | 'zoomOut' | 'dutch' | 'handheld' | 'orbit' | 'punch' | 'dollyZoom'`)
- `transition`: `'cut' | 'whip'` (ignored on shot 0; max `4` whips per short)
- `acts`: `0..4` objects `{ actor, do, to?, at?, span?, side?, style? }`
  - `do` enum (**35 acts**): classic 8 (`walk`, `point`, `look`, `turn`, `wave`, `nod`, `shakeHead`, `carry`) + 27 stationary story-ready clips (`shrug`, `thinking`, `handsOnHips`, `armsCrossed`, `clap`, `cheer`, `salute`, `bow`, `pointForward`, `beckon`, `facepalm`, `panic`, `jumpBack`, `laugh`, `angryFist`, `cry`, `freezeShock`, `dizzy`, `push`, `pull`, `pressButton`, `crouch`, `duck`, `fallBack`, `trip`, `diveCover`, `getUp`). Prop-dependent clips remain excluded until props land.
  - `style` (for `walk` only): `'run' | 'sneak' | 'crawl'` — compiles to a looping traveling `clip` action while preserving walk layout, anchors, and post-walk turn.
  - `'talk'` is **never** listed in `acts` — any shot with `line` automatically triggers the speaker's `talk` action (preserving talking mouth while a clip plays) and reaction `look` actions from idle castmates.
- `line` (optional): `{ actor, text (max 80 chars), at? (0..0.6, default 0.08) }`
- `fx` (optional): `0..2` objects `{ id, on?, at? (0..0.95), span? (0.05..1), intensity? (0.2..1.5) }` — 16 deterministic 2D canvas effects (`flash`, `impact`, `speedLines`, `focusVignette`, `glow`, `dust`, `sparks`, `splash`, `smoke`, `confetti`, `explosion`, `rain`, `gradeWarm`, `gradeCold`, `gradeDanger`, `gradeNight`).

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
   - Fills act defaults (`at`, `span`, `side`; new clip acts default to `at = 0.05` and `span = min(1, clipFrames/30 / shot.seconds)`), trims dialogue whitespace, clamps act intervals inside `[0, 1]` (`ACT_CLAMPED`), and stretches tight walk spans up to the shot end so speed stays `<= 1.8 m/s` (`WALK_STRETCHED`).
   - Rotates framing (`wide → medium → close → wide`) if consecutive shots repeat the exact same `(framing, side)` pair (`FRAMING_VARIED`).
2. **`validateSpec` (`lib/shortkit/spec/validate.ts`)**:
   - Rejects unknown sets/hours/cast/actors/anchors, duplicate actor IDs, invalid shot counts, duration mismatches, `> 4` whips, missing act targets, non-anchor walk targets, `style` on non-`walk` acts (`ACT_STYLE_ONLY_WALK`), overlapping actor walks, walk speed `> 1.8 m/s`, and dialogue lines exceeding `3.0 words/s` or `8 frames/word`.
   - Emits non-blocking style warnings (`LONG_FIRST_SHOT`, `OPENING_TOO_LONG`, `PACING_SLOW`, `SAME_FRAMING_RUN`, `SPEAKER_NOT_VISIBLE`, `NO_DIALOGUE`, `LANGUAGE_MISMATCH`, `STATIC_ENDING`, `ACT_CLIP_OVERLAP`, `ACT_NEEDS_GET_UP`). Warnings never trigger the LLM repair loop.
3. **`compileSpec` (`lib/shortkit/spec/compile.ts`)**:
   - Classic 8 acts compile identically to prior versions.
   - Stationary story clips emit `{ type: 'clip', id, f0, f1, at, loop, speed }` (`speed` clamped `[0.6, 1.8]` when shortened, `1` otherwise). Non-looping terminal clips (`fallBack`, `diveCover`) auto-insert `getUp` at the start of the actor's next shot when no clip is placed there. Overlapping `clip` actions per actor are trimmed cleanly.
4. **`wordsForLine` (`lib/shortkit/spec/words.ts`)**:
   - Allocates `[shotStart + at * shotLen, shotEnd - 4)` proportionally by `(letters + 2)` with a hard floor of `8 frames` per word (returning `null` if the line cannot fit).

## Shared Actor Layout (`lib/shortkit/spec/layout.ts`)

Both `compileSpec` and `buildCameraTrack` read actor positions from the same `resolveActorLayout` output (`MIN_ACTOR_SEP_M = 0.95`):

- **Start separation**: Actors sharing a start anchor spread centered on `x` at `0.95 m` spacing (`ACTORS_SPREAD`). Actors on different anchors starting closer than `0.95 m` are pushed apart along XZ (`ACTORS_SEPARATED`).
- **Walk destination separation**: Walks are processed ordered by arrival frame `f1`. If the destination is `< 0.95 m` from any other actor at `f1`, the target shifts sideways (`±0.5, ±0.8, ±1.1` on `x`, then `±0.4` on `z`, preferring away from the nearest actor, capped at `1.2 m` from the anchor) and logs `ACTORS_SEPARATED` (`fixed`), or `ACTORS_CROWDED` (`warning`) if no clean spot fits within the cap.
- **Pass-through check**: Samples every actor pair each frame; paths coming within `0.6 m` emit `ACTORS_PASS_THROUGH` (`warning`).

## V2.1 Fixed & Warning Codes

| Code | Severity | Meaning |
| --- | --- | --- |
| `ACTORS_SPREAD` | `fixed` | Multiple actors started on the same anchor and were spread by `0.95 m` spacing on `x` |
| `ACTORS_SEPARATED` | `fixed` | Starting actors or walk destination shifted (up to `1.2 m` from anchor) to maintain `>= 0.95 m` separation |
| `ACTORS_CROWDED` | `warning` | Could not achieve `0.95 m` separation within the `1.2 m` anchor shift cap |
| `ACTORS_PASS_THROUGH` | `warning` | Two actor paths crossed within `0.6 m` during motion |
| `FOCUS_NO_ACTOR` | `fixed` | Anchor-focused shot had no actor within `2.0 m` (XZ); retargeted to speaker/actor |
| `NO_ACTOR_IN_FRAME` | `warning` | After one retarget retry, no actor stayed inside the 9:16 inner horizontal view cone across 25%/60%/95% samples |
| `FRAMING_VARIED` | `fixed` | Consecutive identical `(framing, side)` shot rotated `wide → medium → close → wide` |
| `PACING_SLOW` | `warning` | Average shot length `> 2.4 s` |
| `OPENING_TOO_LONG` | `warning` | Opening shot `> 2.2 s` (and `<= 3.2 s`; `> 3.2 s` uses `LONG_FIRST_SHOT`) |

## Camera Director Invariants (`lib/shortkit/spec/director.ts`)

- **Set Bounding Box (`lib/shortkit/spec/limits.ts`)**: Every generated frame stays inside `CAMERA_LIMITS[setId]` (`x/y/z` bounds derived from the set's reference stills and demo tracks) while respecting `[minDist = 2.0m, maxDist = 7.5m]`.
- **Pirate Deck Orientation**: Because `pirate-deck` cameras live at the bow (`+X`) looking toward the deck (`-X`), `setBaseAzimuth` uses `+90°` when `box.x[0] >= 1.5`, whereas `town-street` and `canyon-railway` look from `+Z` (`0°`).
- **Full-Shot Motion (no `padTail`)**: Directed moves span `[f0, f1 - 1]` (shot 0 starts at `-4`). `push`/`pull` use `ease: 'out'` with land-on-preset base shifting; `arc`/`drift`/`whip` use `ease: 'linear'`. Composed `push`/`pull` + `arc` moves are preferred first, with inward/outward fallbacks so corner-clamped shots never fall back to `hold`.
- **Cut Distinction**: Cuts enforce `> 3.05m` position delta or `> 20.5°` view angle delta against the previous shot's **actual ending frame** (`prevEndCam`).
- **Whip Timing**: `checkTrack` (`lib/shortkit/checkers/camera_check.ts`) treats a sweep `[f0, f1]` as covering frames `f0 < F <= f1`. Therefore `director.ts` schedules `'whip'` over `[s1 - 9, s1 - 1]` (8 frames, within the `3..17f` limit) immediately before the shot cut at `s1`.
- **No Empty Shots**: Anchor focuses with no actor within `2.0 m` (XZ) are retargeted to the speaker/actor (`FOCUS_NO_ACTOR`), and each shot is sampled at `25%`, `60%`, `95%` (plus frame `0` for shot 0) against the `0.8 × halfHFov` 9:16 cone (`1.0..7.5 m`), retrying once and warning `NO_ACTOR_IN_FRAME` if still missed.

## Real-Video Optical-Flow Target (Reference Shorts)

Measured on exported MP4 vs reference cartoon-shorts (median global motion, `%` of frame height per frame, hard cuts excluded):

- **JEXRA export (pre-V2.1)**: mean `0.14`, p95 `0.35`, `6%` of frames `> 0.3`, mean frame diff `2.3`
- **Reference shorts**: mean `0.24–0.78`, p95 `0.75–2.8`, `27–57%` of frames `> 0.3`, mean frame diff `9–12`

## Camera energy (before V2.1)

Measured via `cameraEnergy(story.track, story.frames)` (`lib/shortkit/spec/metrics.ts`) across the 3 `SAMPLE_SPECS` before V2.1 changes:

| Sample | Set | `viewDegPerFrame` | `dollyPctPerFrame` | `posCmPerFrame` | `movingFrac` | `hold`s | `checkTrack` |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Missing Compass | `pirate-deck` | `0.2843` | `0.0849` | `1.5859` | `0.7128` | `0` | pass |
| Lantern After Midnight | `town-street` | `0.3228` | `0.0426` | `1.5984` | `0.7110` | `0` | pass |
| ভোরের ট্রেন | `canyon-railway` | `0.2834` | `0.0558` | `1.5483` | `0.7320` | `0` | pass |

## Camera energy (after V2.1)

| Sample | Set | `viewDegPerFrame` (ratio) | `dollyPctPerFrame` | `posCmPerFrame` (ratio) | `movingFrac` | `hold`s | `checkTrack` |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Missing Compass | `pirate-deck` | `0.3725` (`1.31×`) | `0.0899` | `2.0435` (`1.29×`) | `1.0000` | `0` | pass |
| Lantern After Midnight | `town-street` | `0.4474` (`1.39×`) | `0.1274` | `2.5389` (`1.59×`) | `1.0000` | `0` | pass |
| ভোরের ট্রেন | `canyon-railway` | `0.4133` (`1.46×`) | `0.1063` | `2.3351` (`1.51×`) | `1.0000` | `0` | pass |

> Note: Existing demo tracks (`pirateDemoTrack`, `townDemo.track`, `canyonDemo.track`) stay bit-identical via SHA-256 golden hash checks because `Move.ease` defaults to `easeInOutCubic`.


## Browser-Direct OpenRouter BYOK & Script Lab (`/studio-test/script`)

- `lib/shortkit/llm/keyStore.ts`: Stores the user's OpenRouter API key in `sessionStorage` by default (optional opt-in to `localStorage` via "Remember key"). Never written to any server or log.
- `lib/shortkit/llm/openrouter.ts`: Fetches public model pricing metadata from `https://openrouter.ai/api/v1/models` (cached 10 min, no `Authorization` header) and calls `https://openrouter.ai/api/v1/chat/completions` directly from the browser (`90s` timeout, abortable, auto-retries without `response_format` on `400/unsupported`, and redacts keys in all error strings).
- `lib/shortkit/llm/generate.ts`: Runs up to 3 attempts (1 generation + up to 2 schema/validator/compile repair rounds) and produces a `DemoStory` registered via `saveSpec` / `loadGeneratedDemo` (`jexra.script.spec.v1`) for playback and MP4 export inside `/studio-test`.
