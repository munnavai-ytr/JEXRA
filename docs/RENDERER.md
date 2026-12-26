# JEXRA — 3D Renderer (`lib/render3d`)

`lib/render3d` is the deterministic browser WebGL2 renderer built on **Three.js `0.169.0`** that turns a validated `VideoSpec` + `FrameState` into pixels. It runs 100 % client-side with zero server cost and zero external post-processing libraries.

## Render Pipeline
```text
VideoSpec + t
   │
   ▼
evaluateFrame(spec, registry, t)   (pure, lib/engine)
   │
   ├─► applyFrameCamera(incoming.camera) → getOrBuildScene(incoming)
   │       └─ renderSceneToTarget(incoming, rtA)  [capture scenePassCalls/Tris]
   │               ├─ Background gradient quad (or clear color)
   │               └─ 3D scene graph (cached LRU, max 3 alive; studio env in standard look)
   │
   ├─► [if transition] evaluateSceneAt(spec, reg, fromScene, prev.dur)
   │       └─ applyFrameCamera(outgoing.camera) → getOrBuildScene(outgoing) → rtB
   │
   ├─► [if bloom && tier.bloom] half-res bright-pass -> H-blur -> V-blur (bloomA/bloomB)
   │
   ├─► Composite fullscreen quad (rtA + rtB + bloom)
   │       ├─ Transition shader (cut / fade / slide / zoom / wipe)
   │       ├─ Vignette, tint, deterministic hash grain
   │       └─ Linear → sRGB (#include <colorspace_fragment>)
   │
   └─► 2D caption overlay canvas (`drawCaptions`, Bengali-first stack, pop-in scale)
```

## Coordinate & Geometry Conventions
- Right-handed, **Y-up**, metres, vertical **9:16** aspect (`ASPECT_9_16 = 9/16`).
- Node transforms apply `position`, Euler `XYZ` rotation (`degrees → radians`), `scale`, and `visible`.
- All primitive geometries (`prim`) are built **unit-sized** and cached in `geometryCache`:
  - `box`: `1 × 1 × 1`
  - `sphere`: diameter `1` (radius `0.5`)
  - `cylinder` / `cone`: height `1`, base diameter `1`
  - `capsule`: height `1.0`, max diameter `0.7` (`radius = 0.35`, `length = 0.3`)
  - `torus`: outer diameter `1.0`, rotated flat in XZ (`radius = 0.375`, `tube = 0.125`)
  - `plane`: `1 × 1`
- A node's `props.size` scales the inner mesh and optional back-face outline; `FrameState.scale` (e.g. `pulse` behavior) scales the parent node group.
- Light intensities scale by `LIGHT_INTENSITY_SCALE` (`ambient: 1`, `dir: 1`, `point: 4`, `spot: 4`) for Three.js r169 physical lighting units.

## Module → Renderer Mapping
| Engine Module | Renderer Def | Notes |
| --- | --- | --- |
| `group` | `groupRendererDef` | Empty `THREE.Group` transform anchor |
| `prim` | `primRendererDef` | Unit cached geometry, `MeshStandardMaterial` / `MeshToonMaterial`, optional outline |
| `light` | `lightRendererDef` | `ambient`, `dir`, `point`, `spot`; max 1 shadow caster per scene |
| `ground` | `groundRendererDef` | XZ plane with optional procedural grid lines |
| `image` | `imageRendererDef` | `CanvasTexture` (`SRGBColorSpace`) via `AssetResolver`, placeholder when missing, optional billboard |

Scenes with zero `light` nodes receive a fallback `HemisphereLight` (`FALLBACK_LIGHT_INTENSITY = 0.6`), re-balanced for the neutral studio environment fill.

## Camera-Before-Sync Rule (Billboards)
`renderAt` calls `applyFrameCamera(camera, frame.camera, ASPECT_9_16)` **before** building or syncing a scene graph (`getOrBuildScene`), separately for both the incoming scene and (during transitions) the outgoing scene. This ensures `image` nodes with `billboard: true` always face the exact camera pose used to draw that scene — never the previous frame's or the other scene's camera.

## Procedural Studio Environment Fill
In `look: 'standard'`, the renderer generates a deterministic `128 × 64` equirectangular RGBA gradient once per renderer (and rebuilds it on `webglcontextrestored`) with no network assets or randomness:
- Top: `#f8fafc`, Horizon: `#cbd5e1`, Bottom: `#475569`, plus one soft upper-left softbox highlight so metallic materials catch a clean specular sheen.
- Prefiltered with `THREE.PMREMGenerator.fromEquirectangular` (generator and source texture disposed immediately).
- Assigned to every built scene graph as `scene.environment` with `ENV_INTENSITY = 0.5`. This prevents pitch-black unlit sides and dead metals when AI-generated scenes omit ambient/fill light, without washing out key lights.
- `look: 'toon'` assigns no environment. If PMREM generation fails on a device, a diagnostic is logged and rendering continues cleanly without an environment map.

## Registering a Pack Renderer
Future packs (F7) extend rendering without editing core files:
```ts
const rr = createRendererRegistry();
registerCoreRenderers(rr);
rr.register('myPack.widget', {
  create(node, ctx) { /* return THREE.Object3D */ },
  update(obj, node, ctx) { /* mutate in place */ },
  dispose(obj) { /* dispose owned materials/textures */ },
});
```
Unknown modules never throw; the renderer logs a deduplicated diagnostic string to `renderer.diagnostics`.

## Quality Tiers (`QUALITY_TIERS`)
| Tier | Internal Resolution | Shadows | Shadow Map | MSAA | Bloom |
| --- | ---: | :---: | ---: | ---: | :---: |
| `low` | `540 × 960` | off | — | 0 | off |
| `medium` | `720 × 1280` | on | `1024` | 0 | on |
| `high` | `1080 × 1920` | on | `2048` | `4×` (clamped) | on |

## Determinism Rule for F6 Export
Every frame MUST depend only on `(spec, t, assets)` — never on wall-clock time, `Math.random`, or network calls.
- Film grain seeds from `Math.floor(frame.t * spec.meta.fps)`.
- DOM/canvas creation lives solely in `lib/render3d/env.ts`.
- `drawCaptions` renders onto a separate 2D canvas so live preview and MP4 export share identical typography and timing.

## Info Counters & GPU-Synced Benchmark
- `renderer.info.autoReset` is disabled (`false`) and `renderer.info.reset()` runs once at the start of `renderAt`.
- `RenderInfo.calls` / `triangles` report **full-frame totals** (scene pass(es) + bloom passes + composite).
- `RenderInfo.scenePassCalls` / `scenePassTriangles` are captured immediately after the incoming scene pass (`rtA`).
- The player HUD labels CPU submit duration `cpu ms` and displays `Calls` as `total / scene`.
- `renderer.syncGpu()` executes a single `1×1` `gl.readPixels` into a reused `Uint8Array(4)` buffer to wait for pending GPU work without per-call allocations.
- The Inspector benchmark runs **8 warm-up frames** (reporting their total as `warm-up ms`, including shader compilation) followed by **120 GPU-synced frames** (`renderAt` + `syncGpu`), summarized by the pure `summarizeBenchmark` helper (`avg`, `median`, `p95`, `max`, `≈ achievable fps`, and `1800 × avg` **render-only** export estimate excluding video encoding).
- Limits: `gl.readPixels` forces a full pipeline stall per frame, so measured times are conservative upper bounds compared to pipelined async playback.

## Preview Player & Inspector
- `components/engine/VideoPreviewPlayer.tsx` is a reusable, non-admin-gated player with play/pause, scrub, loop, `1×`/`0.5×` speed, quality/look selectors, static stats HUD (`FPS`, `cpu ms`, `Calls total / scene`, `Tris`, `Diag`), auto-pause on hidden/off-screen, and WebGL2 fallback / context-lost notices.
- `components/lab/engine/InspectorPreviewPanel.tsx` is lazy-loaded via `next/dynamic` (`ssr: false`) inside `/lab/engine`, keeping `three` out of the initial `/lab/engine` chunk and all other routes. Includes the GPU-synced benchmark button.

## Known Limits
- During scene transitions, post-effects (`bloom`, `vignette`, `tint`, `grain`) come from the **incoming** scene only.
- During transitions, the outgoing scene is frozen at `localT = prevScene.dur`.
- `s1.transitionIn` is unused because there is no outgoing scene before the first scene.
- Audio playback and MP4 encoding are not included yet (F6).
