# JEXRA Engine Lab (E1)

Owner-only library workbench inside JEXRA (`/lab`), gated by the exact same `isAdminSessionActive` + `supabase.rpc('is_current_user_admin')` verification used by `/admin`. Linked exclusively from the Admin dashboard.

## Sections
| Section | Route | Status in E1 |
| --- | --- | --- |
| **Characters** | `/lab/characters`, `/lab/characters/[id]` | **Active** — 7 built-in characters + local custom pack import/export |
| **Animations** | `/lab/animations`, `/lab/animations/[id]` | **Active (E2)** — 38 built-in clips, checker, player, local notes & pack import/export |
| **Camera** | `/lab/camera` | **Active (E3)** — 6 framings, 17 moves, `checkCameraTrack` badges, single-WebGL preview, local notes |
| **Effects** | `/lab/effects` | **Active (E3)** — 16 pure 2D effects (zero WebGL), tier/intensity/anchor controls, local notes |
| **Props** | `/lab/props` | **Active (E4)** — 24 procedural 3D props, hand-attach hold test, prop-clip playback, `props` pack import/export, local notes |
| **Inserts** | `/lab/inserts` | **Active (E4)** — 8 pure 2D explainer templates (zero WebGL), EN/BN toggle, subtitle safe-zone preview, local notes |
| **Worlds** | `/lab/worlds` | **Active (E5a–E6b)** — Single-WebGL `WorldDef` viewer with `3D`/`Map` viewport toggle, `Library` / `Templates` (16 ready-made worlds with lazy 2D map thumbnails) / `Generators` (39) / `Quality` / `Patch` tabs, live weather chips, `Story test` (102 camera combos), `Allow in stories` switch, JSON tester, budget inspector, `worlds` pack import/export |
| **Transitions** | `/lab?section=transitions` | Placeholder (read-only count of `TRANSITION`) |
| **AI Studio** | `/lab/ai-studio` | **Active (E7a)** — Generate worlds, props & palettes as validated JSON data (live AI or offline Demo) |
| **Test Bench** | `/studio-test` | Link to existing engine test harness |

## Character Format v1 (`lib/shortkit/library/character.ts`)
Serializable, versioned JSON data validated with a strict Zod schema (`CharacterDefSchema`, unknown keys rejected, `#RRGGBB` hex colors, finite safe numeric ranges):
- `version`: `1`
- `id`: `/^[a-z][a-z0-9_]{1,23}$/`
- `name`: display name (max 40)
- `blurb`: one-line catalog description (max 120, English)
- `tags`: up to 8 tags (`hero`, `villain`, `kid`, `elder`, `worker`, `official`, `military`, `pirate`, `comic`, ...)
- `body`: `'average' | 'tall' | 'short' | 'wide' | 'kid' | 'elder' | 'strong'` (labels + default scale values only in E1; `skeleton.ts` is unchanged)
- `style`: JSON-safe `Style3`
- `face`: default/resting `Face`
- `expressions`: optional per-character `Partial<Face>` overrides keyed by `ExpressionId`
- `source`: `'builtin' | 'custom'`

Built-in characters (`builtinCharacters.ts`) wrap the existing 7 `CastMember` objects **by reference** so `toCastMember(def)` deep-equals `getCastMember(id)` and the LLM catalog text remains byte-identical.

## Expressions v1 (`lib/shortkit/library/expressions.ts`)
Pure `applyExpression(face, id, overrides?)` maps only to existing `Face` fields and clamps numeric values:

| Expression | Eyes | Mouth | Brows / Notes |
| --- | --- | --- | --- |
| `neutral` | resting | resting | Unmodified resting face |
| `smirk` | `moon` (lid 0.45) | `smirk` (tilt 0.14) | Slightly lowered inner brow |
| `grin` | `arc` | `laugh` (open 0.9) | Raised happy brows |
| `shocked` | `O` | `o` (scale 1.15) | High raised brows |
| `angry` | `moon` (lid 0.65) | `line` (tilt -0.06) | Steeply angled down brows |
| `worried` | `O` | `wavy` | Upturned inner brows |
| `happyClosed` | `arc` | `smile` | Gentle raised brows |
| `sleepy` | `moon` (lid 0.24, blink 0.35) | `line` (scale 0.85) | Slightly dropped brows |
| `cool` | `line` | `smirk` (tilt 0.12) | Calm flat brows |
| `talk` | `O` | `talk` (teeth + tongue) | Slight raised brows |

## Library Pack Format (`lib/lab/pack.ts`)
```json
{
  "format": "jexra-library-pack",
  "version": 1,
  "kind": "characters" | "animations" | "props" | "worlds" | "palettes",
  "createdAt": "ISO-8601 timestamp",
  "items": [ ...CharacterDef | AnimClipDef | PropDef | WorldDef | Palette ]
}
```
- **Limits**: file ≤ 2 MB, ≤ 200 items.
- **Export**: downloads `Jexra characters pack.json`, `Jexra animations pack.json`, `Jexra props pack.json`, `Jexra worlds pack.json`, or `Jexra palettes pack.json` (excludes built-in items unless checked).
- **Import**: validates each item (`CharacterDefSchema`, `AnimClipDefSchema`, `PropDefSchema`, `checkWorld`, or `PaletteSchema`); skips invalid items, built-in collisions, and duplicate IDs with readable per-item messages.
- **Persistence**: stored locally in IndexedDB `jexra-lab` (v6: `characters`, `thumbs`, `animations`, `animNotes`, `labNotes`, `props`, `worlds`, `palettes`). Thumbnail cache keys include a deterministic visual hash (`${id}:${hash}`) so edits invalidate stale previews automatically.
- **Single WebGL context**: thumbnails render sequentially on one temporary stage and dispose immediately; viewers dispose on unmount/close and support `webglcontextlost` retry.
- Custom characters are not yet selectable in the film flow. Worlds marked `storyReady` (all built-in samples plus any user world with **Allow in stories** switched ON in `/lab/worlds`) are selectable in stories and embedded in `plan.worlds`.

## Boundary Rule
Nothing under `lib/shortkit/**` may import from `app/`, `components/`, `store/`, `lib/ai/`, `lib/film/`, `lib/story/`, `lib/lab/`, or Supabase modules. Enforced by `tests/shortkitBoundary.test.mjs`.

- **Pre-existing exception (untouched in E1)**: `lib/shortkit/llm/generate.ts:7` has a type-only import `import type { ChatClient, ChatProgress } from '../../ai/types'`. Tracked for removal in E8.

## Gaps found
What the reference style needs vs. what `lib/shortkit/kit/character/**` currently supports:
- **Sweat drop** (for `worried` / nervous beats) — `Face` and `drawFace` have no sweat-drop overlay.
- **Sunglasses** (for `cool` expression / character accessories) — `Face` and `build.ts` have no eyewear slot.
- **Glasses / spectacles** — no eyewear accessory exists on `Style3` or `Face`.
- **Stubble / beard** — `Mark` only has `mustache`, scars, patch, `noEye`, and `stitched`.
- **Blush / cheek flush** — `drawFace` has no blush layer for embarrassed or warm expressions.
- **Additional hat silhouettes** (cap, fedora, bowler, helmet, beanie) — `Hat` only supports `straw` and `tricorn` (plus default polka-dot bandana).
- **True body proportions** (`wide`, `tall`, `strong`, `elder` posture) — `skeleton.ts` only scales uniformly via `style.size` and bean width via `style.width`.

## Roadmap
- **E2**: Animations library (reusable poses, walks, acts, reactions) — **Done (see `docs/ANIMATION_LIBRARY.md`)**
- **E2.5**: Hook non-prop animation clips into ShortSpec & film flow — **Done**
- **E3**: Camera moves & comic/atmosphere effects — **Done (see `docs/CAMERA_AND_FX.md`)**
- **E4**: Props & explainer inserts (diagrams, counters, signs, HUD) — **Done (see `docs/PROPS_AND_INSERTS.md`)**
- **E5a**: World Core (data-only `WorldDef`, pure expander, validator, Three.js builder, `SetDef` adapter, `/lab/worlds`) — **Done (see `docs/WORLD_FORMAT.md`)**
- **E5b**: Hook worlds into stories, camera box & solids, lighting v2/weather, water/backdrop/sway, Lab Story test — **Done (see `docs/WORLD_FORMAT.md`)**
- **E6a**: Generator framework, 12 palettes, 47 presets, color batching, quality scorer, patch engine, 14 generators, Lab tabs — **Done (see `docs/GENERATORS.md`)**
- **E6b**: Seed variation fix, calibrated scorer, 25 new generators (39 total), 16 ready-made world templates, pure 2D top-down map, Lab Map toggle & Templates tab — **Done (see `docs/GENERATORS.md`, `docs/WORLD_FORMAT.md`)**
- **E7a**: AI Studio core (validated JSON recipes for worlds, props & palettes, Lab `/lab/ai-studio` panel, offline Demo) — **Done (see `docs/AI_STUDIO.md`)**
- **E7b**: Hook AI Studio into the film flow
- **E8**: Polish & optional standalone extraction of `lib/shortkit/**`
