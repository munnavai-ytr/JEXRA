# JEXRA Animation Library (E2)

Data-driven character animation clips for the `lib/shortkit` stick-and-bean rig. Every clip is pure versioned JSON (30 fps), validated with strict Zod schemas, sampled deterministically as a function of frame number, and checked automatically across 3 rig profiles (`average`, `tall`, `kid`).

## Format v1 (`lib/shortkit/library/animations/clip.ts`)
- `version`: `1`
- `id`: `/^[a-z][a-zA-Z0-9_]{1,23}$/`
- `name`: display label (1–40 chars)
- `blurb`: one-line summary (1–120 chars)
- `category`: `'locomotion' | 'gesture' | 'reaction' | 'interaction' | 'posture' | 'fall'`
- `tags`: up to 8 short strings (e.g. `'hold'` suppresses frozen-frame warnings)
- `frames`: integer `8..180` (at 30 fps)
- `loop`: boolean
- `startsNeutral` / `endsNeutral`: booleans; when `true` and non-looping, `sampleClip()` auto-blends the first/last 6 frames smoothly with the neutral standing pose
- `travel`: optional `{ perCycleD: number }` for locomotion clips
- `needsProp`: optional placeholder hint (`bucket`, `hammer`, `bag`, `phone`, `binoculars`, `ball`, `pot`, `steeringWheel`, `ladder`, `chair`, `box`)
- `priority`: `'A' | 'B'`
- `keys`: `2..24` strictly sorted keyframes (`keys[0].t === 0`, `keys[last].t === 1`) using `ease`: `'smooth' | 'linear' | 'in' | 'out' | 'back' | 'hold'` (`back` overshoot capped at ±8%)
- `source`: `'builtin' | 'custom'`

### Coordinate Convention (`skeleton.ts` `local()`)
At `turn = 0`:
- `+front = +Z` (toward viewer)
- `+right = -X` (character's right = viewer's left)
- `+up = +Y` (world vertical; standing hips = `1.21 D`, ankle = `0.034 D`)

Body-local `lean: [side, forward]` and `bend: [side, forward]` are rotated into world XZ inside `applyClip()`.

## Automatic Checker (`lib/shortkit/library/animations/check.ts`)
Runs across 3 rig profiles (`average` 1.0/1.0, `tall` 1.10/0.92, `kid` 0.78/0.95):
- **Errors**: `SCHEMA`, `START_NOT_NEUTRAL` (>0.05 D / >0.05 rad), `END_NOT_NEUTRAL`, `LOOP_SEAM`, `NON_FINITE`, `OVERREACH` (>98.5% arm/leg reach for >3 consecutive frames), `GROUND_PENETRATION` (<-0.05 D; exempt for `fall`, `crawl`, `pickUp`).
- **Warnings**: `TORSO_CLIP` (hand <0.2 D from spine centerline), `SPEED_POP` (>0.45 D/f, or >0.9 D/f for `hitDown`, `throw`, `jumpBack`), `FOOT_SLIDE` (>0.08 D/f for looping locomotion with `travel`), `FROZEN` (>12 consecutive near-identical frames unless tagged `'hold'`).

## Engine Hook (`lib/shortkit/engine/acting/actions.ts`)
Additive `{ type: 'clip', f0, f1, id, loop?, speed?, from?, to?, at?, face? }` action branch:
- Existing actions (`stand`, `walk`, `turn`, `look`, `point`, `wave`, `nod`, `shakeHead`, `sit`, `carry`, `idle`, `blink`, `talk`, `face`) are untouched.
- Unknown clip IDs fall back gracefully to the neutral standing pose without throwing.
- Traveling clips interpolate `posM` from `from` to `to` and face the heading.
- Non-loop clips with `endsNeutral === false` (e.g. `fallBack`) hold their final frame after `f1`.

## Pack Format & Notes (`lib/lab/pack.ts`, `lib/lab/db.ts`)
- Pack JSON uses `format: 'jexra-library-pack'`, `version: 1`, `kind: 'animations'`, ≤ 2 MB, ≤ 200 items.
- IndexedDB `jexra-lab` bumped to **v2** adding `animations` (custom clips) and `animNotes` (autosaved per-clip review notes).
- Thumbnail cache keys now use prefix `v2:` to invalidate E1 crops after adding ~12% hat headroom.
- Copy all notes exports `clipId — note` lines for non-empty saved notes.

## Engine Integration Status
Clips are previewable and reviewable in `/lab/animations` and `/lab/animations/[id]`, and playable via the additive `clip` action in `actions.ts`. ShortSpec, LLM catalog text, Plan step, and the film flow are intentionally **unchanged** until E2.5.
