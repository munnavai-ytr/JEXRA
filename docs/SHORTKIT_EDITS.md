# Shortkit Vendored Edits

Edits made to vendored files from `cartoon-shorts-kit` inside `lib/shortkit/`:

1. `lib/shortkit/examples/pirate_ship/world.ts`
   - Removed `import { staticFile } from "remotion";`.
   - Added `const staticFile = (p: string) => "/" + p;` right after the import block so `staticFile("tex/")` resolves to `"/tex/"` and `skyUrls(staticFile)` resolves to `"/sky/..."` in Next.js without Remotion.

2. TypeScript `strict: true` check
   - Ran `npx tsc --noEmit`; zero vendored files failed strict type checking, so no `// @ts-nocheck` headers were needed.
