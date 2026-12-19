# Shortkit Vendored Edits

Edits made to vendored files from `cartoon-shorts-kit` inside `lib/shortkit/`:

1. `lib/shortkit/examples/pirate_ship/world.ts`
   - Removed `import { staticFile } from "remotion";`.
   - S1: Added `const staticFile = (p: string) => "/" + p;` right after the import block so `staticFile("tex/")` resolves to `"/tex/"` and `skyUrls(staticFile)` resolves to `"/sky/..."` in Next.js without Remotion.
   - S2 (Part 0): Replaced `staticFile` with `export const skyRes = { v: "1k" as "1k" | "2k" };` and `const staticFile = (p: string) => "/" + (skyRes.v === "1k" ? p.replace("_2k.hdr", "_1k.hdr") : p);` so 1k skies load by default on phones.

2. TypeScript `strict: true` check
   - Ran `npx tsc --noEmit`; zero vendored files failed strict type checking, so no `// @ts-nocheck` headers were needed.

3. `lib/shortkit/checkers/camera_check.ts`
   - S2 (Part 5): Added, unmodified (copied byte-for-byte from `checkers/camera_check.ts`).

4. `lib/shortkit/examples/pirate_ship/lights.ts`
   - S3 (Milestone 1): Added `export const shadowRes = { v: 2048 as 0 | 1024 | 2048 | 4096 };` and passed `map: shadowRes.v || 1024` (disabling shadow casting/map when `0`) so `pirateScene` and `setScene` can control shadow resolution without allocating a 4096×4096 shadow map by default on mobile.

5. `lib/shortkit/kit/character/build.ts`
   - V1.1 (H4): Additive exports `characterCacheSize()` and `clearCharacterCaches()` to inspect and dispose module-scoped `cache` geometries, materials, and `uniforms.uMap` / `map` textures when unloading scenes. Zero behavior change.

6. `lib/shortkit/kit/character/hats.ts`
   - V1.1 (H4): Additive exports `hatCacheSize()` and `clearHatCaches()` to inspect and dispose cached `THREE.Object3D` geometries, materials, and textures. Zero behavior change.

7. `lib/shortkit/kit/character/props3.ts`
   - V1.1 (H4): Additive exports `propCacheSize()` and `clearPropCaches()` to inspect and dispose cached prop geometries, materials, and textures (preserving shared `LENS_MAT`). Zero behavior change.

8. `lib/shortkit/engine/camera/moves.ts`
   - V2.1 (C1): Added optional `ease?: 'inOut' | 'linear' | 'out'` field on `push`, `pull`, `arc`, and `whip` moves. `undefined` and `'inOut'` keep the existing `easeInOutCubic` curve (existing demo tracks stay bit-identical). `'linear'` returns `t`; `'out'` returns `1 - (1 - t)^3`.
