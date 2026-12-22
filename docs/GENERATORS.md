# JEXRA World Generators, Palettes, Quality & Patches (E6a + E6b)

Pure, deterministic parametric building blocks layered on top of `WorldDef` (`lib/shortkit/library/worlds/**`). Everything outputs ordinary data-only `WorldNode`s and `MaterialDef`s — zero executable code, zero `Math.random()`, zero `three` imports in generator/quality/patch modules.

## 1. Generator Framework (`lib/shortkit/library/worlds/generators/`)

- **`types.ts`**: `ParamSpec` (`number`, `enum`, `boolean`, `color`, `text`), `GenCallOpts`, `GenCtx` (`seed`, `palette`, `rand(i, k?)`, `mat(localId, def)`, `call(genId, params, opts)`), `GenOut` (`nodes`, `materials`, `anchors?`), `GeneratorDef`.
- **`registry.ts`**: `registerGenerator`, `getGenerator`, `listGenerators`, `describeGenerator(id)` (compact text description capped at **≤ 500 chars**), `describeAllGenerators()` (≤ 24,000 chars across all 39 generators).
- **`resolve.ts`**: `resolveRefs(rawWorld)`:
  - Resolves `ref` nodes into flat `group` nodes (`id: "gen:<gen>:<n>"`), up to `maxRefs: 40` and `maxRefDepth: 3`.
  - Runs `resolveMaterialPresets` + `recolorWithPalette` *before* `resolveRefs` (in `check.ts`) so generator `varyHex` seed colors are preserved while keeping palette `role` metadata for future `setPalette` patches.
  - Supports nested `ctx.call(...)` composition with clamped seed `% 999999`, budget-aware material reuse at `maxMaterials` (32) / `maxPatterned` (10), and post-resolve pruning of unused generator-emitted materials.
  - Clamps/repairs invalid params via `GEN_PARAMS_FIX`, merges optional `anchors` into world coordinates, and stamps `world.generatorVersions` + `world.recipes` (enabling `setGenParam` patches).
- **`helpers.ts`**: Shared chunky rounded-toy geometry helpers (`flatMat`, `patMat`, `varyHex`, `pick`, `blendHex`, `propNode`, `wedge`, `microStud`, `rbox`, `box`, `cyl`, `cone`, `ball`, `capsule`, `torus`, `lathe`, `windowUnit`, `doorUnit`).
- **Determinism & Seed Variation**: Zero `Math.random`, `Date.now`, `new Date`, or `performance.now` inside `generators/*.ts`. Across 8 seeds at default params, every registered generator produces ≥ 5 distinct piece hashes and ≥ 3 distinct material color hashes within ±35% piece count variation (enforced by `tests/worldVariation.test.mjs`).

## 2. Built-in Generators (39 total: 14 E6a + 25 E6b)

Every generator runs at defaults with **≤ 160 pieces** and **≤ 6,000 triangles**, and achieves **`detail >= 60`** and **`proportion >= 85`** on plain ground.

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

### E6b Generators (25 new)

**Buildings (`buildingsExtra.ts`)**
- **`warehouse`**: Industrial storage hall with corrugated roof, recessed roller cargo bays, optional loading dock, side vents, trim bands, and bollards. Params: `width`, `depth`, `height`, `bays`, `dock`.
- **`barn`**: Classic gabled timber barn with cross-braced double doors, loft window, optional cylindrical silo with dome cap, hay bales, and fence clutter. Params: `width`, `depth`, `silo`, `hayBales`, `color`.
- **`officeBlock`**: Multi-story urban office tower with rhythmic window bays, floor cornice ledges, recessed entry canopy, rooftop AC units, and planters. Params: `width`, `depth`, `floors`, `canopy`, `rooftopUnits`.
- **`tent`**: Camp tent supporting `aframe`, `dome`, or `ridge` silhouettes with guy pegs, rolled flap opening, groundsheet, and lantern/pack clutter. Params: `size`, `style`, `fly`, `pegs`, `open`.
- **`gazebo`**: Octagonal park pavilion with raised deck steps, corner columns, pitched ribbed roof, finial, optional perimeter railing, benches, and hanging lantern. Params: `radius`, `railing`, `benches`, `lantern`, `steps`.

**Nature (`natureExtra.ts`)**
- **`pond`**: Non-solid water basin surrounded by layered smooth bank stones, optional lily pads with blossoms, swaying reeds, and shore pebbles. Params: `radius`, `lilyPads`, `reeds`, `stones`, `depth`.
- **`landscape`**: Procedural terrain sheet with gentle multi-octave rolling hills, flat clearing zones, scattered boulders, and foliage accents. Params: `size`, `amp`, `freq`, `trees`, `rocks`.
- **`cropField`**: Furrowed farmland plot with neat crop rows (`wheat`, `corn`, `veg`), soil berms, optional rustic scarecrow, and border stones. Params: `width`, `depth`, `rows`, `crop`, `scarecrow`.
- **`campsite`**: Woodland clearing kit composing a `tent`, central stone campfire ring with glowing embers, split seating logs, optional surrounding trees, and clutter. Params: `radius`, `tentStyle`, `logs`, `trees`, `fire`.
- **`beach`**: Curved golden sand shoreline meeting animated turquoise water, leaning palm trees with coconut clusters, optional striped umbrella, towels, and seashells. Params: `width`, `depth`, `palms`, `umbrella`, `waves`.

**Urban (`urbanExtra.ts`)**
- **`busStop`**: Transit shelter with steel posts, tinted back panel, pitched canopy, optional bench, timetable sign pole, trash bin, and curb strip. Params: `width`, `bench`, `sign`, `trash`, `lit`.
- **`marketStall`**: Street vendor booth (`fruit`, `cloth`, `tea`) with timber frame, striped canopy awning, counter shelves, colorful stock crates, and optional glowing lanterns. Params: `width`, `style`, `lanterns`, `awning`, `crates`.
- **`plaza`**: Paved town square with patterned coping tiles, optional tiered central fountain, radial benches, corner lamp post, simplified light pole, and planters. Params: `size`, `fountain`, `benches`, `lamps`, `planters`.
- **`parkingLot`**: Asphalt lot with painted parking bay stripes, concrete wheel stops, entry curb islands, optional lamp post, and parked cars. Params: `width`, `depth`, `spaces`, `cars`, `lights`.
- **`bridge`**: Arched pedestrian or canal footbridge with curved deck planks, masonry abutments, side railing balusters, and corner cap posts. Params: `length`, `width`, `arch`, `rails`, `style`.
- **`rooftop`**: Elevated city terrace slab bordered by parapet walls, stair bulkhead doorway, optional raised water tank, AC box, string-light poles, and seating clutter. Params: `width`, `depth`, `waterTank`, `lights`, `parapet`.
- **`trainPlatform`**: Raised suburban rail platform with yellow tactile edge strip, canopy shelter, benches, station sign, glowing lamps, timber sleepers, and steel rails. Params: `length`, `shelter`, `lamps`, `bench`, `tracks`.
- **`dock`**: Timber harbor pier extending over animated water on pilings with plank deck, rope-wrapped mooring bollards (cyl collars), crates, optional fishing boat, and lantern post. Params: `length`, `width`, `boat`, `lantern`, `crates`.
- **`playground`**: Sunny park play zone with safety mat pad, slide tower, double swing A-frame, optional wooden sandbox with bucket/toys, and park bench. Params: `size`, `slide`, `swings`, `sandbox`, `bench`.

**Interiors (`interiorsExtra.ts`)**
- **`officeSet`**: Workplace interior cluster with one or more desks, glowing monitors, rolling chairs, optional stocked bookshelf, potted plants, and woven rug. Params: `desks`, `bookshelf`, `plants`, `rug`, `monitors`.
- **`classroomSet`**: Schoolroom layout with framed chalkboard, teacher desk, optional mounted globe, student desk/chair grid, and floor detail props. Params: `rows`, `cols`, `board`, `globe`, `books`.
- **`shopInterior`**: Corner store interior kit with checkout counter, cash register, wall shelves stocked with varied goods, optional produce crates, and floor mats. Params: `shelves`, `counter`, `produce`, `register`, `crates`.

**Vehicles (`vehiclesExtra.ts`)**
- **`boat`**: Rounded hull watercraft (`rowboat`, `fishing`, `ferry`) with thwarts/benches, optional wheelhouse cabin, gunwale trim, oars or mast, and life ring. Params: `style`, `length`, `cabin`, `oars`, `buoy`.
- **`bus`**: Chunky rounded transit bus with wraparound windshield, passenger windows, roof AC pods, headlights, taillights, wheels, bumper trim, and destination sign. Params: `length`, `height`, `routeSign`, `acUnits`, `doors`.
- **`cart`**: Wheeled wooden vendor/hand cart (`market`, `hay`, `cargo`) with spoked wheels, pull handles, optional striped awning, and piled crates or sacks. Params: `style`, `awning`, `crates`, `handles`, `wheels`.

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
| `detail` | 25% | ≥ 60 | Piece richness, rounded/curved forms, secondary detail, `richness` (distinct jittered colors: ≥ 14 world / ≥ 7 generator), `smallDetailRatio` (< 0.25 m pieces: 20–45%) |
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
