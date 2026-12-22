# JEXRA Props & Explainer Inserts (E4)

Data-driven 3D story props, prop-aware acting beats, and 2D explainer inserts integrated end-to-end across `ShortSpec`, AI planning, Three.js scene assembly, the compositor, and the Engine Lab.

## 1. Procedural 3D Props (`lib/shortkit/library/props/**`)
Props are declarative JSON recipes built out of Three.js primitives (`box`, `cylinder`, `sphere`, `cone`, `torus`, `capsule`) with plain paint materials — **zero executable code and zero canvas textures**.

### `PropDef` Schema (`types.ts`)
- `version`: `1`
- `id`: `/^[a-z][a-zA-Z0-9_]{1,23}$/`
- `name`: display label (`<= 40` chars)
- `tags`: searchable tags (`hero`, `tool`, `world`, ...)
- `hint?`: optional `AnimPropHint` (`box`, `bag`, `hammer`, `pot`, `bucket`, `phone`, `binoculars`, `ladder`, `ball`, `steeringWheel`, `chair`) linking to clip hand-poses
- `height`: world height in meters (`0.08..2.6`, base resting cleanly at `y = 0`)
- `grip`: `{ mode: 'one' | 'two', hand: 'R' | 'L' | 'both', pos: [x, y, z], rot: [rx, ry, rz] }`
- `parts`: `1..24` geometry parts (`box`, `cylinder`, `sphere`, `cone`, `torus`, `capsule`) with hex colors and local transforms
- `storyReady`: boolean
- `source`: `'builtin' | 'user'`

### 24 Built-in Props
- **Hero (`builtin/hero.ts`)**: `loaf`, `sack`, `moneyStack`, `coin`, `trophy`, `bottle`, `cup`, `ball`
- **Tools (`builtin/tools.ts`)**: `hammer`, `phone`, `binoculars`, `key`, `torch`, `umbrella`, `flag`, `shovel`
- **World (`builtin/world.ts`)**: `bucket`, `pot`, `crate`, `ladder`, `chair`, `steeringWheel`, `signBoard`, `ropeCoil`

### Hand Attach (`attach.ts`, `kit/character/build.ts`)
- `Pose3.held?: { prop: string; hand: 'R' | 'L' | 'both'; scale?: number }[]`
- After hands & torso are posed, `propAttachTransform(joints, hand, grip, height, scale)` places and rotates held props in world space (`mode: 'one'` follows wrist-to-shoulder orientation; `mode: 'two'` centers on both-hands midpoint).
- Geometry caches are key-pooled by prop ID (`disposeProp` / `clearLibraryPropCaches`), capped at `<= 4` prop instances per `ShortSpec`.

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
- **`/lab/props`**: sequential single-WebGL thumbnail cache (`thumbs` IDB store), `"user"` badge below thumbnail for imported props, interactive 3D orbit viewer, **Hold test** on any character, **Play clip** for hint-matching prop clips, pack export/import (`kind: "props"`, `props` IDB store v4), and local `props:` notes.
- **`/lab/inserts`**: zero-WebGL 9:16 2D canvas preview across all 8 templates with `EN`/`BN` switcher, subtitle safe-zone overlay guide, tone/position toggles, frame scrubber, and local `inserts:` notes.
