# JEXRA World Format v1 (`WorldDef`) — E5a + E5b

Data-only, deterministic 3D world format (`lib/shortkit/library/worlds/**`) built for phone-first rendering. Worlds are described purely as validated JSON data (materials, geometry nodes, character anchors, optional lights, camera bounds, lighting/weather presets, and still cameras) and converted into merged Three.js meshes and `SetDef` adapters without executable code or external assets.

Note: worlds are data packs — they will live in the owner's Supabase library when the engine is split into its own repo.

## 1. Architecture Overview
- **`types.ts`**: Strict Zod schemas (`WorldDefSchema` & `WorldDefLooseSchema`), `WORLD_LIMITS`, `WORLD_PATTERNS`, `WORLD_PRIM_SHAPES`, `WORLD_WEATHERS`, `WORLD_BACKDROP_KINDS`, `storyReady?`, `camera?`, `lighting?`, optional `meta?: { placeKey?, createdBy?, baseTemplate?, recipeHash? }` (strict, never stores prompt text), and `parseWorldDef`.
- **`rand.ts`**: Pure deterministic hash-PRNG (`worldRand`) and 2D value noise (`valueNoise2D`) — zero `Math.random()`.
- **`patterns.ts`**: Pure Canvas2D pattern painter (`drawPattern`) supporting 11 surface patterns (`none`, `planks`, `bricks`, `tiles`, `stone`, `grass`, `sand`, `checker`, `stripes`, `noise`, `metal`).
- **`lighting.ts`**: Pure lighting & weather resolver (`resolveLighting(def, hour, weatherOverride?)`) combining base hour presets (`afternoon`, `dawn`, `night`), `indoor` handling, 5 weather modifiers, and `overrides[hour]`.
- **`color.ts`**: Pure sRGB ↔ linear ↔ HSL color math and hue-family counter for batching and palette harmony.
- **`palettes.ts`** & **`materialPresets.ts`**: 12 harmonious palettes, 47 named material presets, `resolveMaterialPresets`, and pure idempotent `recolorWithPalette`.
- **`generators/`**: Pure deterministic generator framework (`types.ts`, `registry.ts`, `resolve.ts`, `helpers.ts`) + **39 generators** (14 E6a + 25 E6b). See `docs/GENERATORS.md`.
- **`templates/`**: **16 ready-made world templates** (`indoor.ts`, `outdoor.ts`, `nature.ts`, `index.ts`) built purely from generators + palettes + anchors, plus `WORLD_TAGS`, `listTemplates()`, `getTemplate(id)`, `instantiateTemplate(id, newId, ops?)`, and `describeTemplates()`.
- **`map.ts`**: Pure 2D Canvas top-down layout renderer (`drawWorldMap`, `renderWorldMapToCanvas`) with zero Three.js imports and Bangla-safe font stack (`Montserrat, "Noto Sans Bengali", "Noto Sans", Arial, sans-serif`).
- **`quality.ts`** & **`patch.ts`**: Zero-Three.js quality scorer (`scoreWorld`, calibrated in E6b with `richness` and `smallDetailRatio`) and 12-op safe patch engine (`applyWorldPatch`).
- **`expand.ts`**: Zero-Three.js pure scene expander (`expandWorld`), exact wall-opening splitter (`wallPieces`), simple polygon ear-clipping (`triangulatePolygon`), up-aligned sweep frames (`computeSweepFrames`), terrain height sampler (`sampleTerrainHeight`), non-solid `water`/`backdrop` expansion, `tint`/`tag`/`color2Mix` propagation, `shadingClassKey`, and triangle/draw budget estimator.
- **`check.ts`**: Validator and auto-repair engine (`checkWorld`) running `resolveRefs` → `resolveMaterialPresets` → `recolorWithPalette` → repairs (incl. `MAT_MERGED`, `GEN_PARAMS_FIX`, `UNKNOWN_PROP`) → strict parse, returning `{ ok, world, issues, fixed, stats }`.
- **`build.ts`**: Three.js builder (`buildWorldGroup`) that **batches flat non-patterned materials by shading class** using linear vertex colors (base `#ffffff`), supports per-piece `tint` (`-0.12..+0.12`) and vertical `color2Mix` (`0..1`), applies one shared `inkOutline` pass, attaches optional vertex wind sway (`MaterialDef.sway`), builds `water` shader planes and silhouette `backdrop` rings, manages hour/time updates (`updateHour(night)`, `updateTime(F / 30)`), and disposes all GPU resources cleanly (`dispose()`).
- **`samples/`**: Three built-in showcase worlds: `sample_room` (7×6 m indoor study), `sample_forest` (40×40 m clearing + trail + pond + trees backdrop + swaying grass + campfire), `sample_corner` (24×24 m town shop corner + city skyline backdrop).
- **`lib/shortkit/engine/sets/worldSet.ts`**: Adapter (`worldToSetDef`) making any `WorldDef` compatible with `SetDef` / `createSetScene`, enforcing indoor/outdoor `worldCameraBox` & `worldCameraLimitsFromDef`, exposing `root.userData.setWeather(weather | null)`, and lighting characters with the world's active lamps.
- **`lib/shortkit/engine/sets/registry.ts`**: Runtime world registry (`registerWorldSet`, `registerBuiltinWorlds`, `unregisterWorldSet`, `clearWorldSets`, `listStoryWorlds`, `findSet`, `getSet`, `getWorldSolids`, `getWorldCameraLimits`) keeping `SETS` / `SET_LIST` strictly builtin-only.
- **`lib/shortkit/engine/camera/solids.ts`**: Pure solid-box collision helpers (`pointInSolid`, `pushOutOfSolids`, `segmentIntersectsAABB`, `isViewBlocked`).
- **`lib/shortkit/spec/cameraTest.ts`**: Shared pure camera torture test (`runWorldCameraStoryTest(setId)`) covering all `FRAMING × MOVE` (102 combos).

### `ENGINE vs APP` Split Boundary
| Layer | Location | Responsibility |
| --- | --- | --- |
| **Engine** | `lib/shortkit/**` | `WorldDef` schema, pure expand/check/lighting, Three.js builder, `SetDef` adapter, runtime registry (`registerWorldSet`), `solids.ts`, `director.ts` world collision avoidance, `cameraTest.ts`. Zero imports from app/film/lab/UI. |
| **Lab** | `lib/lab/**`, `components/lab/**`, `app/lab/worlds` | Owner-only local IndexedDB library, JSON tester, pack export/import, live weather chips, `Allow in stories` toggle, `Story test` button. |
| **App glue** | `lib/film/worlds/ensureWorlds.ts`, `lib/film/**`, `components/film/**` | Thin bridge loading owner worlds from IndexedDB, registering them into the engine registry, embedding `plan.worlds?: WorldDef[]` snapshots on plans, and restoring them during preview/export. |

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
  "lighting": { "base": "day", "weather": "clear" },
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
  "storyReady": true,
  "source": "user"
}
```

## 3. Node Types (15)
1. **`group`**: Container with optional `pos`/`rot`/`scale`/`tint`/`tag` and `children[]` (up to **160** children for flat resolved generator groups, nested up to depth 4).
2. **`prim`**: Geometric primitive (`box`, `rbox`, `cyl`, `cone`, `ball`, `capsule`, `torus`, `lathe`, `wedge`, `plane`) with `size`, `mat`, optional `round`, `profile`, `tint`, `tag`, `color2Mix`, `cast`, `receive`, `ink`, `solid`.
3. **`extrude`**: 2D simple polygon (`outline` up to 24 pts) extruded vertically by `height`, with optional separate `capMat` for rooftops/tops.
4. **`sweep`**: 3D path (`path`) extruded with `rect` or `round` cross-section using twist-free up-aligned frames (`computeSweepFrames`), ideal for roads, trails, rails, and pipes.
5. **`array`**: `linear`, `grid`, or `radial` repetition of a `child` node with deterministic optional `jitter` (`pos`, `rot`, `scale`, `tint`, `seed`).
6. **`scatter`**: Deterministic seeded placement (`count`, `seed`, `minDist`, `scale: [min, max]`, `yaw`, `avoid[]`) inside a `rect` or `circle` region, automatically snapping Y onto any terrain height underneath.
7. **`terrain`**: Procedural heightfield grid (`size`, `res`, `amp`, `freq`, `octaves`, `seed`, optional `flat[]` cleared plateaus/clearings) with optional linear vertex-color height gradient (`color` → `color2`).
8. **`wall`**: Segment from `from` to `to` with `height`, `thickness`, optional `trimMat`, and non-overlapping `openings[]` (`door`, `window`, `arch`) split cleanly into boxes without CSG.
9. **`roof`**: Procedural `gable`, `hip`, `shed`, or `flat` roof over `rect`, with `baseY`, `rise`, `overhang`, and optional `ridgeMat`.
10. **`stairs`**: Stepped staircase (`steps`, `width`, `rise`, `run`, optional `dir` yaw).
11. **`light`**: Optional point/spot lamp (`color`, `intensity`, `reach`, `nightOnly`, `pos`). Only the top 4 brightest lights remain active on mobile (`EXTRA_LIGHTS_IGNORED` warning if exceeded).
12. **`ref`**: Parametric generator call (`generator` / `gen`, `params`, `seed`, `palette`, `anchors`). Resolved by `resolveRefs()` into flat `group` nodes (`gen:<gen>:<n>`) and recorded in `world.generatorVersions` + `world.recipes` (unknown IDs emit `GENERATOR_UNAVAILABLE`).
13. **`water`**: Non-solid animated water plane (`rect`, `level`, `color`, optional `deepColor`, `waveAmp` `0..0.25`, `waveSpeed`, `opacity` `0.25..1`). Driven deterministically by `uTime = F / 30` with rim lightening, `noInk`, and no shadow casting.
14. **`backdrop`**: Non-solid distant silhouette ring (`kind`: `'hills' | 'city' | 'trees'`, `radius` `10..120`, `height` `1..50`, `color`, `seed`). Uses `MeshBasicMaterial` with `fog: true`, `DoubleSide`, `noInk`, no shadow casting, capped at `<= 4000` triangles total.
15. **`prop`**: Static library prop placement (`prop`, `pos`, `rot`, `scale`, `tint`, `tag`). Resolved via `getProp()` into grounded primitive groups (unknown props dropped with `UNKNOWN_PROP`).

## 4. Materials, Presets, Palettes & Batching
Top-level `WorldDef` optionally includes `palette` (ID or inline `Palette`), `generatorVersions`, and `recipes`.
Each entry in `materials` maps a `matId` (`/^[a-z][a-zA-Z0-9]{0,15}$/`) to:
- Optional `preset` (47 named presets in `materialPresets.ts`), optional palette `role`, `color` (`#RRGGBB`), optional `color2` (`#RRGGBB`), `pattern`, `scale` (`0.2..20` m), `rough` (`0.2..1`), `opacity` (`0.1..1`), `seed`, optional `emissive` (`{ color, intensity, night? }`), and optional `sway` (`{ amp, speed }`).
- **Color batching**: Flat non-patterned materials are grouped by shading class (`rough`, `opacity`, `emissive`, `sway`) and merged with linear vertex colors (`base: #ffffff`), cutting draw calls dramatically while keeping per-piece `tint` and `color2Mix` gradients.
- **11 patterns**: `none`, `planks`, `bricks`, `tiles`, `stone`, `grass`, `sand`, `checker`, `stripes`, `noise`, `metal`.
- Procedural textures are clamped at **≤ 256 px** (or **≤ 512 px** for `plane` / `terrain` / `sweep` surfaces) and cached lazily.

## 5. Lighting v2 & Weather (`resolveLighting`)
`WorldDef.lighting` accepts:
- `base`: `'day' | 'dawn' | 'night' | 'indoor'` (indoor uses `skyMode: 'painted'`, `fog: [200, 900]`, `sunStrength * 0.5`, `skyFill + 0.3`, and disables the HDR sky dome).
- `weather?`: `'clear' | 'overcast' | 'foggy' | 'dusk' | 'storm'`.
- `overrides?`: per-hour (`afternoon` / `dawn` / `night`) partial overrides (`fog`, `fogColor`, `sun`, `sunStrength`, `sunColor`, `skyFill`, `paintedTop`, `paintedHor`).

| Weather | Effect Summary |
| --- | --- |
| `clear` | Unmodified base hour preset |
| `overcast` | Softer sun (`×0.5`), wider soft shadow, slightly cooler/closer fog, muted painted halo |
| `foggy` | Short mist fog (`[8, 70]` outdoor, `[140, 600]` indoor), milky fog/horizon blend |
| `dusk` | Lower warm sun (`#ffaa6e`), longer character shadows, sunset horizon |
| `storm` | Dim dramatic sun (`×0.32`), dark slate fog (`#4e5c72`), darker ink & cool character light |

## 6. Runtime Registry, `storyReady` & `plan.worlds`
- **`SETS` & `SET_LIST`** stay builtin-only (`pirate-deck`, `town-street`, `canyon-railway`).
- `registerWorldSet(def, { storyReady? })` validates via `checkWorld`, rejects built-in set ID collisions with `ID_RESERVED`, skips re-registration when the canonical hash is unchanged (`changed: false`), and caches expanded solids for collision checks.
- Built-in worlds are **not** auto-registered on module load, keeping `renderCatalogText()` byte-identical when no story worlds are active. Calling `registerBuiltinWorlds()` registers the 3 samples (`sample_room`, `sample_forest`, `sample_corner`) **plus 16 templates** (19 total) as `storyReady: true`.
- User worlds default to `storyReady: false` until toggled ON in `/lab/worlds`. Only `storyReady` worlds appear in `listStoryWorlds()`, `getCatalog().sets`, `listFilmSets()`, and the script-analysis prompt (capped at **32** worlds with compact `id | name | tags | hours` lines ≤ 110 chars).
- When saving/compiling a film plan, `collectPlanWorldSnapshots(setIds)` embeds used non-builtin `WorldDef` objects into `plan.worlds?: WorldDef[]`. Preview (`FilmPlayer`) and export (`sceneRunner` / `exportFilm`) call `ensureWorldsRegistered(plan.worlds)` before `compileSpec`.

## 7. Camera Box & Solid Collision Rules
- **Outdoor worlds** (default): camera box is `bounds ± 1.5 m`, `y: 0.9 .. max(3, tallestSolid + 1)`, `minDist: 2.0`, `maxDist: 7.5`.
- **Indoor worlds** (`lighting.base === 'indoor' || camera?.inside === true`): camera box is inset `bounds ∓ 0.3 m`, `y: 1.0 .. max(2.0, wallHeight - 0.25)`, `minDist: 1.2`, `maxDist: min(7.5, 0.9 * diag)`.
- **Optional override** `WorldDef.camera.box`: honored when strictly ordered and within `bounds ± 10 m`.
- **Solids check**: `director.ts` runs solid push-out, `VIEW_BLOCKED` opposite-side/medium fallback, and `CAMERA_SOLID` gentle drift fallback exclusively for registered worlds (leaving builtin sets byte-identical). `checkCameraTrack(..., solids)` flags `CAMERA_IN_SOLID`.

## 8. Phone Budgets (`WORLD_LIMITS`)
| Metric | Hard Limit | Notes |
| --- | --- | --- |
| `maxNodes` | 60 | Top-level node count |
| `maxGroupDepth` | 4 | Nesting guard |
| `minAnchors` / `maxAnchors` | 2 / 16 | Story character standing spots |
| `minMaterials` / `maxMaterials` | 1 / 32 | Distinct material definitions |
| `maxShadingClasses` | 12 | Batched flat shading-class buckets |
| `maxPatterned` | 10 | Patterned Canvas2D textures |
| `maxPieces` | 700 | Expanded geometric pieces |
| `maxTriangles` | 150,000 | Estimated triangle budget |
| `maxDraws` | 90 | Merged WebGL draw buckets |
| `maxRealLights` | 4 | Brightest lights kept active |
| `maxWater` | 2 | Non-solid water planes |
| `maxBackdrop` | 2 | Distant silhouette rings |
| `maxBackdropTris` | 4,000 | Total backdrop triangle cap |
| `maxRefs` / `maxRefDepth` | 40 / 3 | Generator ref expansion caps |
| `maxPatchOps` | 40 | Ops allowed per `applyWorldPatch` call |
| `maxArrayInstances` / `maxScatterCount` | 200 / 120 | Clamped & thinned if exceeded |
| `maxTerrainRes` | 48 | Grid resolution per side |
| `minSpan` / `maxSpan` | 4 m / 120 m | Horizontal bounds span |
| `minY` / `maxY` | -0.3 m / 40 m | Allowed vertical node range |

## 9. Validator & Auto-Repair (`checkWorld`)
Running `checkWorld(raw)` first parses with `WorldDefLooseSchema`, applies safe deterministic repairs, reports warnings, and re-validates strictly against `WorldDefSchema`:
- **Auto-repairs (`fixed[]`)**:
  - `MAT_FALLBACK`: replaces missing material references with a neutral gray fallback material.
  - `MAT_MERGED`: merges excess materials/patterned/shading classes to stay within `maxMaterials: 32`, `maxPatterned: 10`, and `maxShadingClasses: 12`.
  - `GEN_PARAMS_FIX`: clamps or replaces invalid generator params with defaults.
  - `UNKNOWN_PROP`: drops unrecognized static `prop` nodes.
  - `BAD_POLYGON`: drops self-intersecting or degenerate `extrude` outlines.
  - `BAD_Y`: drops nodes wholly outside `[-0.3, 40]` m.
  - `OPENING_FIX`: clamps or drops overlapping/out-of-wall openings.
  - `OVER_BUDGET`: clamps `scatter`/`array`/`terrain` caps, trims excess `water`/`backdrop` nodes, and iteratively thins counts (or drops tiny non-plane prims) until inside phone budgets.
  - `ANCHOR_CLAMP`, `ANCHOR_TERRAIN_SNAP`, `ANCHOR_UNBLOCKED`: keeps anchors inside bounds, snapped to terrain when not on a solid platform, and nudged out of solid geometry.
- **Warnings (`issues[]`)**: `UNUSED_MATERIAL`, `ANCHORS_TOO_CLOSE` (< 0.8 m apart), `EXTRA_LIGHTS_IGNORED`, `GENERATOR_UNAVAILABLE`, `OVER_BUDGET`.
- **Errors (`issues[]`)**: `SCHEMA_INVALID`, `ID_RESERVED` (from `registerWorldSet`), `ANCHOR_BLOCKED` (if no free floor cell exists anywhere in bounds).

## 10. Lab Viewer (`/lab/worlds`)
- Displays built-in worlds plus user worlds stored locally in IndexedDB `jexra-lab` (`worlds` store, DB v5).
- Single WebGL canvas with drag orbit, two-finger pinch zoom, wheel zoom, hour switcher (`afternoon`, `night`, `dawn`), **live weather chips** (`clear`, `overcast`, `foggy`, `dusk`, `storm`), camera presets (`stillCams`), `Auto Orbit` toggle, **Story test** button (`runWorldCameraStoryTest`, 102 `FRAMING × MOVE` combos), and 2D-projected `Anchors` pin overlay.
- **Allow in stories** switch persists `storyReady` for user worlds (built-in samples shown ON and locked).
- Badges (`BUILTIN`/`USER`/`AI`, `STORY`, `Indoor`/`Outdoor`, hour icons) render strictly **under** titles and below the viewport — never overlaid on the 3D preview.
- **Paste World JSON tester**: validate any pasted JSON via `checkWorld`, preview live in 3D, view budget chips (including Water & Backdrop) and repair/warning lists, and save valid worlds to the local library or export/import via `.json` packs (`Jexra worlds pack.json`).

## 11. Roadmap
- **E5a**: World Core (`WorldDef`, expander, validator, builder, `SetDef` adapter, `/lab/worlds`) — **Done**.
- **E5b**: Worlds in stories (registry, film-flow hookup, camera box & solids, lighting v2/weather, water/backdrop/sway, Lab Story test) — **Done**.
- **E6a**: Generator framework, 12 palettes, 47 presets, color batching, quality scorer, patch engine, first 14 generators — **Done (see `docs/GENERATORS.md`)**.
- **E6b**: Seed variation fix, scorer calibration, 25 new generators (39 total), 16 ready-made templates, pure 2D top-down map, Lab Templates tab & Map toggle — **Done**.
- **E7**: AI World Studio that writes and repairs validated `WorldDef` scenes from text prompts.

