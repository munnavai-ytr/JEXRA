# JEXRA Props & Explainer Inserts (E4 / E4.1)

Data-driven 3D story props, prop-aware acting beats, and 2D explainer inserts integrated end-to-end across `ShortSpec`, AI planning, Three.js scene assembly, the compositor, and the Engine Lab.

## 1. Procedural 3D Props (`lib/shortkit/library/props/**`)
Props are declarative JSON recipes built out of Three.js geometry with plain painted materials — **zero executable code and zero canvas textures**.

### `PropDef` Schema (`types.ts`)
- `version`: `1`
- `id`: `/^[a-z][a-zA-Z0-9]{1,23}$/`
- `name`: display label (`<= 40` chars)
- `tags`: searchable tags (`hero`, `tool`, `world`, `flat`, ...)
- `hint?`: optional `AnimPropHint` (`box`, `bag`, `hammer`, `pot`, `bucket`, `phone`, `binoculars`, `ladder`, `ball`, `steeringWheel`, `chair`) linking to clip hand-poses
- `height`: world height in D units (`0.15..3.2`, normalized so bottom sits at `y = 0`)
- `grip`: `{ mode: 'one' | 'two', pos?: [x, y, z], rot?: [rx, ry, rz] }`
- `parts`: `1..32` geometry parts (`box`, `rbox`, `cyl`, `ball`, `cone`, `torus`, `capsule`, `lathe`) with `#RRGGBB` hex colors and local transforms
- `storyReady`: boolean
- `source`: `'builtin' | 'user' | 'ai'`

### Shapes & Shading Fields (`PropPart`)
- `rbox` — rounded box (`size: [w, h, d]`, optional `round` `0.005..0.3`, default `min(w,h,d) * 0.22`), built with `RoundedBoxGeometry` (3 segments).
- `lathe` — surface of revolution around Y (`profile: [r, y][]`, 3–16 points, `r >= 0`, ascending `y`), 24 radial segments with smooth normals.
- `capsule` — hemispherical-end cylinder (`size: [r, length, _]`).
- `cyl` (24 segs, optional `bevel` chamfer rim), `ball` (24×16), `cone` (24 segs), `torus` (12×32), `box`.
- `tone?: 'flat' | 'soft' | 'deep'` (default `'soft'`) — shading contrast preset in `getPaint`:
  - `'soft'`: `shade [0.56, 0.5, 0.64]`, `paint: 1`, `bright: 0.08`, `rim: 0.16`
  - `'deep'`: `shade [0.42, 0.37, 0.52]`, `paint: 1`, `bright: 0.08`, `rim: 0.16`
  - `'flat'`: `shade [0.8, 0.76, 0.84]`, `paint: 0`, `bright: 0.08`, `rim: 0.16`
- `shade2?: string` — optional top hex color producing a vertical bottom-to-top vertex gradient (`color` -> `shade2`) with zero textures.

### Merged Meshes & Ink Hull (`build.ts`)
- Painted parts are transformed and merged per material (`color|tone|sheen` or `grad|tone|sheen`), keeping draw calls low (`<= 12` meshes per prop).
- All parts without `ink: false` are combined into **one merged `BackSide` ink hull mesh** with normalized thickness `clamp(0.012 * height, 0.008, 0.03)` so small details avoid bulky outlines.

### Chunky Toy Proportions & `flat` Tag
- `checkProp` warns if a prop's bounding depth `< 0.25 * width` unless `tags` contains `'flat'`.
- All non-`flat` builtin props target chunky volume (`depth >= 0.30 * width`); intentionally thin props (`flag`, `ladder`, `signBoard`) include `'flat'` and keep `depth >= 0.15 * width`.

### How to Design a Prop That Looks 3D (Checklist)
1. **Parts budget**: `>= 10` parts for hero props (`>= 6` for simple ones), max `32`.
2. **Shape variety**: combine at least `3` distinct shape kinds (`lathe`, `rbox`, `capsule`, `torus`, `ball`).
3. **Chunky depth**: keep `depth >= 0.30 * width` (avoid razor-thin slabs; add camera bumps, rims, collars, bevels).
4. **Rounded silhouettes**: prefer `rbox`, `lathe`, and `capsule` over plain `box`.
5. **Turned profiles**: use `lathe` profiles for cups, bottles, buckets, pots, trophies, torches, umbrellas, and coins.
6. **Color & accents**: use 4–5 warm desaturated colors with `shade2` gradients and secondary straps/rivets/rims (no pure `#000000` or `#FFFFFF`).

### 24 Built-in Props
- **Hero (`builtin/hero.ts`)**: `loaf`, `sack`, `moneyStack`, `coin`, `trophy`, `bottle`, `cup`, `ball`
- **Tools (`builtin/tools.ts`)**: `hammer`, `phone`, `binoculars`, `key`, `torch`, `umbrella`, `flag`, `shovel`
- **World (`builtin/world.ts`)**: `bucket`, `pot`, `crate`, `ladder`, `chair`, `steeringWheel`, `signBoard`, `ropeCoil`

### Hand Attach (`attach.ts`, `kit/character/build.ts`)
- `Pose3.held?: { prop: string; hand: 'R' | 'L' | 'both'; scale?: number }[]`
- After hands & torso are posed, `propAttachTransform(joints, hand, grip, height, scale)` places and rotates held props in world space (`mode: 'one'` follows wrist-to-shoulder orientation; `mode: 'two'` centers on both-hands midpoint).
- Geometry caches are key-pooled by `id|height|partsHash|light` (`disposeProp` / `clearLibraryPropCaches`), capped at `<= 4` prop instances per `ShortSpec`.

---

## 2. Prop-Aware Story Acts & Timeline (`spec/propTimeline.ts`)
The 8 animation clips requiring props are unlocked (`storyReady: true`), plus `drop`, bringing `ACT` to **44 acts**:
- `pickUp` (`to` = prop instance id; snaps prop into hand at `propEvents.grab = 0.48`)
- `holdUp`, `hitDown`, `pour`, `lookThrough`, `usePhone`, `climbLadder` (`to` = prop instance id)
- `throw` (`to` = target actor or anchor id; releases at `propEvents.release = 0.52` onto a deterministic parabolic arc and lands on the floor)
- `drop` (no `to` needed; drops currently held prop straight to floor)

`normalizeSpec` deterministically inserts implicit drops (`PROP_IMPLICIT_DROP`), marks un-held held-required props (`PROP_AUTOHELD`), drops conflicting/empty throws (`THROW_NOTHING`), and `validateSpec` catches missing props, prop mismatches, overlaps, and out-of-reach pickups (`PROP_FAR`).

---

## 3. 2D Explainer Inserts (`lib/shortkit/library/inserts/**`)
Pure 2D Canvas overlays rendered by `createCompositor` between `fx` and `subtitles`, deterministic on frame `F`, using `6`-frame ease pop-in / `4`-frame pop-out, and clamped above the `0.70 * h` subtitle band so subtitles are never covered. Supports English and Bengali (`Noto Sans Bengali`) with automatic shrink-to-fit.

### 8 Built-in Insert Templates
1. `label` — rounded callout tag + arrow anchored to an actor/anchor/prop (`on`, `text`)
2. `arrow` — bold curved pointer arrow + pulsing ring (`on`)
3. `counter` — rolling numeric readout (`value: { from, to, prefix?, suffix? }`, optional `text`)
4. `bar` — animated progress/score HUD bar (`value`, optional `text`)
5. `board` — chalkboard card with headline + up to 3 lines (`text`, `lines`)
6. `flow` — 2–4 node step flowchart revealing left-to-right (`nodes`)
7. `stamp` — slanted high-impact comic stamp (`text`)
8. `sign` — bouncing wooden plaque (`text`, optional `lines`)

Limits: max `1` insert per shot, max `5` per video; `text <= 32` chars, `lines[i] <= 28` chars (max 3), `nodes[i] <= 14` chars (max 4).

---

## 4. Engine Lab Sections (`/lab/props`, `/lab/inserts`)
- **`/lab/props`**: sequential single-WebGL thumbnail cache (`thumbs` IDB store, `e41-v2` cache key), 3/4 view (`yaw 0.62`, `pitch 0.32`) with soft 3-disc floor contact shadow, `"user"` badge below thumbnail for imported props, interactive 3D orbit viewer, **Hold test** on any character, **Play clip** for hint-matching prop clips, pack export/import (`kind: "props"`, `props` IDB store v4), and local `props:` notes.
- **`/lab/inserts`**: zero-WebGL 9:16 2D canvas preview across all 8 templates with `EN`/`BN` switcher, subtitle safe-zone overlay guide, tone/position toggles, frame scrubber, and local `inserts:` notes.
