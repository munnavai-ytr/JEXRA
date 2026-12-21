# Camera & FX Library (E3)

E3 expands JEXRA's cinematography and adds a deterministic, phone-safe 2D effects library that runs in both preview and MP4 export with zero extra WebGL contexts.

## Framings (6)

| Framing | Dist (m) | Height (m) | FOV (°) | Purpose |
| --- | --- | --- | --- | --- |
| `wide` | 5.4 | 1.9 | 50 | Establishing shot |
| `medium` | 3.8 | 1.55 | 46 | Classic waist-up |
| `close` | 2.5 | 1.3 | 42 | Head & face reaction |
| `extreme` | 1.5 | 1.25 | 34 | Tight eye-line reaction |
| `drone` | 8.5 | 7.0 | 55 | High wide opener (clamped to set box) |
| `ots` | 2.2 | 1.4 | 40 | Over-the-shoulder using `shot.from` |

## Camera Moves (17)

Classic 6 (kept first in enum order): `push`, `pull`, `arcL`, `arcR`, `drift`, `shake`.

New 11 (backed by 7 pure deterministic primitives in `lib/shortkit/engine/camera/moves.ts`):
- `truckL` / `truckR` (`truck` `dx`) — lateral slide keeping target
- `craneUp` / `craneDown` (`crane` `dy`) — vertical rise/drop keeping target
- `zoomIn` / `zoomOut` (`zoom` `to` 0.6–1.5) — FOV change without moving camera
- `dutch` (`roll` `±7°`, clamped `±12°`) — tilted horizon for unease
- `handheld` (`handheld` `amp` 0.005–0.03) — deterministic 3-sine noise + ≤0.6° roll, smoothstep-faded at both ends
- `orbit` (`arc` `±70°` with box fallback) — wide sweep around focus
- `punch` (`punch` `to` 0.55–0.85) — fast 5–8f push-in then hold + decaying impact shake
- `dollyZoom` (`dollyZoom` `k`) — opposite dolly + FOV zoom keeping apparent target height constant

## Track Safety Checker (`checkCameraTrack`)

In `lib/shortkit/engine/camera/check.ts`, validates every frame for:
- Finite coordinates, FOV, and roll
- Strictly inside set `CAMERA_LIMITS` box (`eps = 0.02`)
- Ground clearance `y >= 0.30 m`
- `fov` in `[28°, 70°]` and `|roll| <= 12°`
- Per-frame speed `<= 0.45 m/f` and FOV delta `<= 2.5°/f` (exempting `cut`, `whip`, and `punch` frames)

## Effects Library (`lib/shortkit/library/fx/`)

16 deterministic 2D canvas effects (`zero WebGL`, `no shadowBlur`, `no getImageData`, analytic particles `f(seed, i, t)`):
- **Screen (5)**: `flash`, `impact`, `speedLines`, `focusVignette`, `glow`
- **Particle (7)**: `dust`, `sparks`, `splash`, `smoke`, `confetti`, `explosion`, `rain`
- **Grade (4)**: `gradeWarm`, `gradeCold`, `gradeDanger`, `gradeNight` (eased in/out over 6f)

### Tier Caps & Compositing Order
- Particle caps by device tier: `low: 14`, `mid: 28`, `high: 56`.
- Drawn in `createCompositor()` strictly **after** vignette and **before** subtitles.
- Max **2** active events drawn in full per frame.
- `projectToScreen(cam, p, width, height)` matches Three.js `PerspectiveCamera(fov, aspect)` + `lookAt` + `roll`.

## Validation Rules
- `from`: must be a known cast actor (`UNKNOWN_ACTOR` error). Invalid `ots` (`<2` cast, missing `from`, or `from === focus`) auto-falls back to `medium` (`OTS_FALLBACK`).
- `drone`: warns `DRONE_MOVE` if move is not `push | pull | orbit | craneDown | drift`.
- `handheld` / `dutch`: warns `CAMERA_TIRING_RUN` at 3+ consecutive shots.
- `punch`: warns `TOO_MANY_PUNCHES` at 3+ per spec.
- `fx`: max 2 per shot; warns `FX_TOO_MANY` (>40% shots), `DUPLICATE_GRADE_FX`, `TOO_MANY_EXPLOSIONS` (>1), `TOO_MANY_RAIN` (>1); errors `UNKNOWN_FX_TARGET` on unknown `on`.
