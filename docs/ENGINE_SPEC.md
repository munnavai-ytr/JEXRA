# JEXRA — `VideoSpec` Core Format (v1)

`VideoSpec` is the universal, versioned, validated JSON data format that drives JEXRA's general video engine. It contains **data only** — never executable code, expressions, or remote script URLs.

## Conventions
- **Canvas**: vertical **9:16** only (`1080 × 1920`, `24` or `30` fps).
- **Units**: metres, right-handed, **Y-up** (matches Three.js). A human is roughly `1.7 m` tall.
- **Time**: seconds (`1..60` total). Animation keyframe times and `visible.from/to` are **scene-local seconds**.
- **Palette refs**: `#RRGGBB` hex colors, or shared tokens `'$bg'` and `'$0'..'$7'`.
- **Hard product rules**:
  - **No on-screen text except voice-synced captions** (no text/title/label node module exists).
  - **No sound effects or background music** (`audio` allows only one optional `voice` track).
  - **Pure & deterministic**: `lib/engine/**` never touches network, storage, `Date`, `Math.random`, or `three`. Randomness uses `rng(seed)` (mulberry32) and `hashString(str)` (FNV-1a).

## Structure
```json
{
  "v": 1,
  "meta": { "id": "demo", "title": "Orbit Cube", "aspect": "9:16", "width": 1080, "height": 1920, "fps": 30, "durationSec": 6, "seed": 101 },
  "palette": { "bg": "#0f172a", "colors": ["#f59e0b", "#38bdf8"] },
  "scenes": [
    {
      "id": "s1",
      "start": 0,
      "dur": 6,
      "camera": { "fovDeg": 40, "pos": [0, 1.8, 4.2], "target": [0, 0.7, 0] },
      "nodes": [
        { "id": "key", "module": "light", "props": { "kind": "dir", "color": "#ffffff", "intensity": 2 } },
        { "id": "cube", "module": "prim", "props": { "shape": "box", "size": [1, 1, 1], "color": "$0" }, "behaviors": [{ "type": "spin", "axis": "y", "rps": 0.25 }] }
      ]
    }
  ],
  "captions": { "mode": "none" },
  "audio": {}
}
```

## Module Registry & Packs
Every node and post-effect belongs to a registered `ModuleDef` (`id`, `kind`, `version`, Zod `schema`, `defaults`, `docs`, `cost()`, `tags`, `packId`).
- Core built-ins (`packId: 'core'`): `group`, `prim`, `light`, `image`, `ground`, `fx.vignette`, `fx.grain`, `fx.bloom`, `fx.tint`.
- **Adding a module or pack**: create a `ModuleDef` with an id matching `/^[a-z][a-z0-9]*(\.[a-z0-9_]+)*$/` and register it with `registry.register(def)`. Future packs (F7) extend the engine without modifying core files.
- `describeRegistryForPrompt(registry, { maxChars })` prints a compact, deterministic spec reference truncated strictly at module boundaries.

## Budgets (`ENGINE_LIMITS`)
| Limit | Value |
| --- | ---: |
| `scenes` | 24 |
| `nodesPerScene` | 150 |
| `totalNodes` | 1,500 |
| `treeDepth` | 6 |
| `trianglesPerScene` | 120,000 |
| `drawsPerScene` | 200 |
| `keysPerTrack` | 64 |
| `behaviorsPerNode` | 3 |
| `effectsPerScene` | 6 |
| `captionWords` | 400 |
| `jsonBytes` | 200,000 |
| `seconds` | 60 |

## Validator & Auto-Repair
`validateSpec(raw, registry)` runs:
1. Size check (`≤ 200 KB`) and `migrateSpec` version hook (hard error if unsupported).
2. Lenient pre-pass: strips unknown keys, coerces numeric strings, clamps out-of-range values, and expands shorthand hex (`#rgb` → `#rrggbb` lowercased).
3. Module lookup & per-field props salvage (nodes & effects): drops unknown modules; repairs props iteratively (up to 8 passes) by (a) deleting unrecognized keys at their exact path, (b) clamping numeric `too_big`/`too_small` issues (scalars and vector elements), (c) expanding scalar numbers to vectors when the module default is an array, and (d) replacing only the failing top-level key with its default (or removing optional keys without defaults). Falls back to module defaults only if still invalid or non-object.
4. Reference checks: validates palette refs, `follow.nodeId`, `assets` references, and deduplicates IDs.
5. Timeline alignment & budget thinning: contiguous scene starts, duration capped to `60 s`, over-budget scenes drop lowest-priority non-light nodes last-first.
6. Caption normalisation (after `meta.durationSec` is final): drops empty/invalid words and words with `t0 < 0` or `t0 >= durationSec`; clamps `t1` into `[t0, durationSec]`; stable-sorts by `t0`; removes overlaps by trimming `w[i].t1 = w[i+1].t0` (dropping `< 0.04 s`); enforces `CAPTION_MIN_WORD_SEC = 0.08` bounded by the next word and `durationSec` (dropping `< 0.04 s`); caps at `400` words.
7. Honest reporting, idempotent & deterministic: every mutation, default fill on a required field, keyframe re-sort, removed invalid `ease`, truncation, or drop emits a `fixed` note. Re-validating an already repaired spec yields `ok: true` and zero fixes.

## How F4 & F5 Use This Core
- **F4 (Renderer + Player)**: calls `evaluateFrame(spec, registry, t)` every frame and maps each `FrameNode` (`module`, resolved Hex `props`, local `pos/rotDeg/scale`, `parentId`, `visible`), `camera`, `background`, `effects`, and `transition` to Three.js. See [`docs/RENDERER.md`](./RENDERER.md) for the full pipeline, conventions, quality tiers, and pack registration guide.
- **F5 (Director)**: starts with `skeletonFromPlan(plan, { seed })`, attaches `describeRegistryForPrompt(registry)`, asks the user's BYOK LLM to fill in scenes/nodes/camera, and validates/repairs with `validateSpec` + `summarizeIssues`. See [`docs/DIRECTOR.md`](./DIRECTOR.md) for the chunked pipeline, composition lint, caption estimator, and recovery rules.
