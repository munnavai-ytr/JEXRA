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
