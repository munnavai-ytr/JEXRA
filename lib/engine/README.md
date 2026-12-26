# `lib/engine/` — Pure Video Engine Boundary

This folder will hold JEXRA's general video engine (starting in F3) so it can later be extracted into its own repository.

## Boundary Rules
Files under `lib/engine/**` must **never**:
- Import from `@/app`, `@/components`, `@/store`, `@/lib/ai`, or `@/services`.
- Call `fetch(`, `localStorage`, `indexedDB`, `process.env`, or `window.`.

Any external capabilities (such as an LLM client or asset loader) must be passed in through typed interfaces from the host app.

These rules are enforced by `tests/engineBoundary.test.mjs`.
