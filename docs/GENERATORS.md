# JEXRA World Generators, Palettes, Quality & Patches (E6a)

Pure, deterministic parametric building blocks layered on top of `WorldDef` (`lib/shortkit/library/worlds/**`). Everything outputs ordinary data-only `WorldNode`s and `MaterialDef`s — zero executable code, zero `Math.random()`, zero `three` imports in generator/quality/patch modules.

## 1. Generator Framework (`lib/shortkit/library/worlds/generators/`)

- **`types.ts`**: `ParamSpec` (`number`, `enum`, `boolean`, `color`, `text`), `GenCtx` (`seed`, `palette`, `rand(i, k?)`, `mat(localId, def)`), `GenOut` (`nodes`, `materials`, `anchors?`), `GeneratorDef`.
- **`registry.ts`**: `registerGenerator`, `getGenerator`, `listGenerators`, `describeGenerator(id)` (compact text description capped at **≤ 500 chars** for future LLM prompts).
- **`resolve.ts`**: `resolveRefs(rawWorld)`:
  - Resolves `ref` nodes into flat `group` nodes (`id: "gen:<gen>:<n>"`), up to `maxRefs: 40` and `maxRefDepth: 3`.
  - Clamps/repairs invalid params via `GEN_PARAMS_FIX`, merges optional `anchors` into world coordinates, deduplicates identical materials across generators, and stamps `world.generatorVersions` + `world.recipes` (enabling `setGenParam` patches).
  - Resolves static `prop` nodes via `getProp()` into grounded primitive groups (drops unknown props with `UNKNOWN_PROP`).
- **`helpers.ts`**: Shared chunky rounded-toy geometry helpers (`flatMat`, `patMat`, `rbox`, `box`, `cyl`, `cone`, `ball`, `capsule`, `torus`, `lathe`, `windowUnit`, `doorUnit`).
- **Determinism**: Zero `Math.random`, `Date.now`, `new Date`, or `performance.now` inside `generators/*.ts` (enforced by `tests/worldGenerators.test.mjs`).

## 2. Built-in Generators (14 in E6a)

Every generator runs at defaults with **≤ 160 pieces** and **≤ 6,000 triangles**, and achieves **`detail >= 70`** and **`proportion >= 85`** on plain ground.

| Generator | Category | Version | Parameters |
| --- | --- | --- | --- |
| `house` | `building` | v1 | `width`, `depth`, `floors`, `roofStyle`, `wallStyle`, `porch`, `chimney`, `shutters` |
| `shopFront` | `building` | v1 | `width`, `floors`, `awningColor`, `signWidth`, `planters` |
| `room` | `interior` | v1 | `width`, `depth`, `height`, `floorStyle`, `windowWall`, `rug` |
| `livingSet` | `interior` | v1 | `sofaSeats`, `armchair`, `tvStand`, `plant` |
| `bedroomSet` | `interior` | v1 | `bedSize`, `nightstands`, `wardrobe` |
| `kitchenSet` | `interior` | v1 | `length`, `island`, `fridge` |
| `tree` | `nature` | v1 | `kind`, `height`, `spread`, `sway` |
| `forest` | `nature` | v1 | `radius`, `count`, `pineRatio`, `rocks` |
| `rockCluster` | `nature` | v1 | `size`, `count`, `moss` |
| `road` | `urban` | v1 | `length`, `width`, `sidewalks`, `crosswalk` |
| `streetBlock` | `urban` | v1 | `length`, `buildings`, `trees`, `parkedCar` |
| `fence` | `urban` | v1 | `length`, `style`, `posts` |
| `lampPost` | `urban` | v1 | `height`, `style`, `lit` |
| `car` | `vehicle` | v1 | `style`, `roofRack` |

## 3. Palettes (12) & Material Presets (47)

- **`palettes.ts`**: 12 harmonious palettes (`warmTown`, `pirateSea`, `desertDusk`, `deepForest`, `coolOffice`, `pastelHome`, `nightNeon`, `farmland`, `harbourBlue`, `schoolBrick`, `sunsetBeach`, `oldVillage`). Each palette provides cohesive semantic slots (`base`, `base2`, `trim`, `roof`, `accent`, `accent2`, `ground`, `ground2`, `foliage`, `foliage2`, `wood`, `metal`, `glass`, `glow`, `sky`) with **≤ 3 large-surface hue families**.
- **`materialPresets.ts`**: 47 named presets referenced via `material.preset` (explicit fields always win):
  - **Wood (4)**: `wood.oak`, `wood.dark`, `wood.pine`, `wood.painted`
  - **Plaster (4)**: `plaster.cream`, `plaster.white`, `plaster.clay`, `plaster.blue`
  - **Brick (3)**: `brick.red`, `brick.brown`, `brick.grey`
  - **Stone (3)**: `stone.grey`, `stone.sand`, `stone.cobble`
  - **Tile (4)**: `tile.white`, `tile.checker`, `tile.terracotta`, `tile.blue`
  - **Metal (4)**: `metal.steel`, `metal.rust`, `metal.brass`, `metal.dark`
  - **Roof (4)**: `roof.tile`, `roof.slate`, `roof.thatch`, `roof.metalSheet`
  - **Ground (9)**: `ground.grass`, `ground.lush`, `ground.dry`, `ground.dirt`, `ground.sand`, `ground.gravel`, `ground.snowless`, `asphalt`, `concrete`
  - **Glass (2)**: `glass.day`, `glass.night`
  - **Fabric (4)**: `fabric.red`, `fabric.blue`, `fabric.green`, `fabric.beige`
  - **Paint (4)**: `paint.white`, `paint.black`, `paint.red`, `paint.yellow`
  - **Water (2)**: `water.pond`, `water.sea`
- **`recolorWithPalette(def, palette)`**: Pure, deterministic, idempotent re-tinting of palette-role materials while leaving geometry count untouched.

## 4. Quality Scorer (`lib/shortkit/library/worlds/quality.ts`)

Pure, zero-Three.js scorer (`scoreWorld(def)`) returning `{ score, grade, parts, issues }` in **< 30 ms**:

| Part | Weight | Target | What It Checks |
| --- | --- | --- | --- |
| `detail` | 25% | ≥ 70 | Piece richness, rounded/curved forms, secondary detail, material contrast |
| `palette` | 15% | ≥ 65 | Large-surface hue family harmony, accent balance |
| `proportion` | 15% | ≥ 85 | Tagged node sizes checked against `PROPORTION_TABLE` (`door`, `window`, `table`, `chair`, `bed`, `sofa`, `counter`, `car`, `lamp`, `tree`, `building`, `fence`, `bench`, `stairs`, `roofEdge`) |
| `clutter` | 10% | ≥ 60 | Spacing, anchor clearance, crowding |
| `composition` | 15% | ≥ 65 | Ground coverage, bare-area detection (`BARE_AREA`), framing |
| `lighting` | 10% | ≥ 60 | Base preset, weather, emissive/lamp support |
| `perf` | 10% | ≥ 70 | Pieces, triangles, draw calls, shading classes vs `WORLD_LIMITS` |

Grades: **A** (`≥ 85`), **B** (`≥ 70`), **C** (`≥ 50`), **D** (`< 50`, emits `LOW_QUALITY`).

## 5. World Patches (`lib/shortkit/library/worlds/patch.ts`)

`applyWorldPatch(def, ops)` accepts up to **`maxPatchOps: 40`** validated `PatchOpSchema` ops, never throws (invalid ops are skipped with warnings), and re-validates the result through `checkWorld`.

| Op | Purpose |
| --- | --- |
| `setPalette` | Re-color role materials with a palette ID or inline `Palette` without changing piece count |
| `setMaterial` | Patch fields on an existing material definition |
| `replaceMaterial` | Remap all node references from one material ID to another |
| `setLighting` | Update `base`, `weather`, and/or per-hour `overrides` |
| `setBounds` | Resize world horizontal bounds |
| `addNode` | Append a loose-validated node to root or `parentId` group |
| `removeNode` | Delete a node by `id` |
| `moveNode` | Translate/rotate/scale a node by `id` |
| `setGenParam` | Update params on a resolved `gen:<gen>:<n>` group using `world.recipes` and re-expand |
| `addAnchor` | Add a character standing anchor |
| `removeAnchor` | Remove an anchor by `id` |
| `moveAnchor` | Update an anchor's position/yaw |
