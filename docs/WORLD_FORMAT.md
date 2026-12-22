# JEXRA World Format v1 (`WorldDef`) — E5a

Data-only, deterministic 3D world format (`lib/shortkit/library/worlds/**`) built for phone-first rendering. Worlds are described purely as validated JSON data (materials, geometry nodes, character anchors, optional lights, and still cameras) and converted into merged Three.js meshes and `SetDef` adapters without executable code or external assets.

Note: worlds are data packs — they will live in the owner's Supabase library when the engine is split into its own repo.

## 1. Architecture Overview
- **`types.ts`**: Strict Zod schemas (`WorldDefSchema` & `WorldDefLooseSchema`), `WORLD_LIMITS`, `WORLD_PATTERNS`, `WORLD_PRIM_SHAPES`, and `parseWorldDef`.
- **`rand.ts`**: Pure deterministic hash-PRNG (`worldRand`) and 2D value noise (`valueNoise2D`) — zero `Math.random()`.
- **`patterns.ts`**: Pure Canvas2D pattern painter (`drawPattern`) supporting 11 surface patterns (`none`, `planks`, `bricks`, `tiles`, `stone`, `grass`, `sand`, `checker`, `stripes`, `noise`, `metal`).
- **`expand.ts`**: Zero-Three.js pure scene expander (`expandWorld`), exact wall-opening splitter (`wallPieces`), simple polygon ear-clipping (`triangulatePolygon`), up-aligned sweep frames (`computeSweepFrames`), terrain height sampler (`sampleTerrainHeight`), and triangle/draw budget estimator.
- **`check.ts`**: Validator and auto-repair engine (`checkWorld`) returning `{ ok, world, issues, fixed, stats }`.
- **`build.ts`**: Three.js builder (`buildWorldGroup`) that merges pieces per `(matId, cast, receive, ink, vertexColor)` bucket, applies one shared `inkOutline` pass, manages emissive/light hour updates (`updateHour(night)`), and disposes all GPU resources cleanly (`dispose()`).
- **`samples/`**: Three built-in showcase worlds: `sample_room` (7×6 m indoor study), `sample_forest` (40×40 m clearing + trail + campfire), `sample_corner` (24×24 m town shop corner).
- **`lib/shortkit/engine/sets/worldSet.ts`**: Adapter (`worldToSetDef`) making any `WorldDef` compatible with the `SetDef` / `createSetScene` pipeline and enforcing `worldCameraBox` clamping.

## 2. Example Minimal `WorldDef` JSON
```json
{
  "version": 1,
  "id": "mini_patio",
  "name": "Sunny Patio",
  "blurb": "Simple outdoor tile patio with table and two character marks.",
  "tags": ["outdoor", "sample"],
  "hours": ["afternoon", "night"],
  "bounds": { "x": [-4, 4], "z": [-4, 4] },
  "lighting": { "base": "day" },
  "materials": {
    "tileFloor": { "color": "#d6c5ae", "color2": "#bfa88a", "pattern": "tiles", "scale": 1.5, "rough": 0.85 },
    "woodDark": { "color": "#7a4e2d", "pattern": "planks", "scale": 1.2, "rough": 0.7 }
  },
  "nodes": [
    { "t": "prim", "shape": "plane", "size": [8, 1, 8], "pos": [0, 0, 0], "mat": "tileFloor", "cast": false, "ink": false },
    { "t": "prim", "shape": "rbox", "size": [1.4, 0.75, 0.9], "pos": [0, 0.375, -0.8], "mat": "woodDark" }
  ],
  "anchors": [
    { "id": "left", "label": "Left Mark", "pos": [-1.2, 0, 0.6], "face": 0.3 },
    { "id": "right", "label": "Right Mark", "pos": [1.2, 0, 0.6], "face": -0.3 }
  ],
  "source": "user"
}
```

## 3. Node Types (12)
1. **`group`**: Container with optional `pos`/`rot`/`scale` and `children[]` (nested up to depth 4).
2. **`prim`**: Geometric primitive (`box`, `rbox`, `cyl`, `cone`, `ball`, `capsule`, `torus`, `lathe`, `wedge`, `plane`) with `size`, `mat`, optional `round`, `profile`, `cast`, `receive`, `ink`, `solid`.
3. **`extrude`**: 2D simple polygon (`outline` up to 24 pts) extruded vertically by `height`, with optional separate `capMat` for rooftops/tops.
4. **`sweep`**: 3D path (`path`) extruded with `rect` or `round` cross-section using twist-free up-aligned frames (`computeSweepFrames`), ideal for roads, trails, rails, and pipes.
5. **`array`**: `linear`, `grid`, or `radial` repetition of a `child` node with deterministic optional `jitter` (`pos`, `rot`, `scale`, `seed`).
6. **`scatter`**: Deterministic seeded placement (`count`, `seed`, `minDist`, `scale: [min, max]`, `yaw`, `avoid[]`) inside a `rect` or `circle` region, automatically snapping Y onto any terrain height underneath.
7. **`terrain`**: Procedural heightfield grid (`size`, `res`, `amp`, `freq`, `octaves`, `seed`, optional `flat[]` cleared plateaus/clearings) with optional vertex-color height gradient (`color` → `color2`).
8. **`wall`**: Segment from `from` to `to` with `height`, `thickness`, optional `trimMat`, and non-overlapping `openings[]` (`door`, `window`, `arch`) split cleanly into boxes without CSG.
9. **`roof`**: Procedural `gable`, `hip`, `shed`, or `flat` roof over `rect`, with `baseY`, `rise`, `overhang`, and optional `ridgeMat`.
10. **`stairs`**: Stepped staircase (`steps`, `width`, `rise`, `run`, optional `dir` yaw).
11. **`light`**: Optional point/spot lamp (`color`, `intensity`, `reach`, `nightOnly`, `pos`). Only the top 4 brightest lights remain active on mobile (`EXTRA_LIGHTS_IGNORED` warning if exceeded).
12. **`ref`**: Reserved E6 parametric generator hook (`gen`, `params`). In E5a it emits a non-fatal `GENERATOR_UNAVAILABLE` warning so E5a worlds fail softly.

## 4. Materials & 11 Surface Patterns
Each entry in `materials` maps a `matId` (`/^[a-z][a-zA-Z0-9]{0,15}$/`) to:
- `color` (`#RRGGBB`), optional `color2` (`#RRGGBB`), `pattern`, `scale` (`0.2..20` m), `rough` (`0.2..1`), `opacity` (`0.1..1`), `seed`, and optional `emissive` (`{ color, intensity, night? }`).
- **11 patterns**: `none`, `planks`, `bricks`, `tiles`, `stone`, `grass`, `sand`, `checker`, `stripes`, `noise`, `metal`.
- Procedural textures are clamped at **≤ 256 px** (or **≤ 512 px** for `plane` / `terrain` / `sweep` surfaces) and cached lazily.

## 5. Phone Budgets (`WORLD_LIMITS`)
| Metric | Hard Limit | Notes |
| --- | --- | --- |
| `maxNodes` | 60 | Top-level node count |
| `maxGroupDepth` | 4 | Nesting guard |
| `minAnchors` / `maxAnchors` | 2 / 16 | Story character standing spots |
| `minMaterials` / `maxMaterials` | 1 / 12 | Distinct material definitions |
| `maxPieces` | 700 | Expanded geometric pieces |
| `maxTriangles` | 150,000 | Estimated triangle budget |
| `maxDraws` | 90 | Merged WebGL draw buckets |
| `maxRealLights` | 4 | Brightest lights kept active |
| `maxArrayInstances` / `maxScatterCount` | 200 / 120 | Clamped & thinned if exceeded |
| `maxTerrainRes` | 48 | Grid resolution per side |
| `minSpan` / `maxSpan` | 4 m / 120 m | Horizontal bounds span |
| `minY` / `maxY` | -0.3 m / 40 m | Allowed vertical node range |

## 6. Validator & Auto-Repair (`checkWorld`)
Running `checkWorld(raw)` first parses with `WorldDefLooseSchema`, applies safe deterministic repairs, reports warnings, and re-validates strictly against `WorldDefSchema`:
- **Auto-repairs (`fixed[]`)**:
  - `MAT_FALLBACK`: replaces missing material references with a neutral gray fallback material.
  - `BAD_POLYGON`: drops self-intersecting or degenerate `extrude` outlines.
  - `BAD_Y`: drops nodes wholly outside `[-0.3, 40]` m.
  - `OPENING_FIX`: clamps or drops overlapping/out-of-wall openings.
  - `OVER_BUDGET`: clamps `scatter`/`array`/`terrain` caps and iteratively thins counts (or drops tiny non-plane prims) until inside phone budgets.
  - `ANCHOR_CLAMP`, `ANCHOR_TERRAIN_SNAP`, `ANCHOR_UNBLOCKED`: keeps anchors inside bounds, snapped to terrain when not on a solid platform, and nudged out of solid geometry.
- **Warnings (`issues[]`)**: `UNUSED_MATERIAL`, `ANCHORS_TOO_CLOSE` (< 0.8 m apart), `EXTRA_LIGHTS_IGNORED`, `GENERATOR_UNAVAILABLE`.
- **Errors (`issues[]`)**: `SCHEMA_INVALID`, `ANCHOR_BLOCKED` (if no free floor cell exists anywhere in bounds).

## 7. Lab Viewer (`/lab/worlds`)
- Displays built-in worlds plus user worlds stored locally in IndexedDB `jexra-lab` (`worlds` store, DB v5).
- Single WebGL canvas with drag orbit, two-finger pinch zoom, wheel zoom, hour switcher (`afternoon`, `night`, `dawn`), camera presets (`stillCams`), `Auto Orbit` toggle, and 2D-projected `Anchors` pin overlay.
- **Paste World JSON tester**: validate any pasted JSON via `checkWorld`, preview live in 3D, view Green/Amber/Red budget chips and repair/warning lists, and save valid worlds to the local library or export/import via `.json` packs (`Jexra worlds pack.json`).

## 8. Roadmap
- **E5b**: Wire `WorldDef` into story scenes + lighting/sky mood presets + character placement testing.
- **E6**: Implement parametric furniture/tree/vehicle generators for `ref` nodes and starter world kits.
- **E7**: AI World Studio that writes and repairs validated `WorldDef` scenes from text prompts.
