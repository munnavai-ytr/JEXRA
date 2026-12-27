# `lib/engine/` — Pure Video Engine Boundary

This folder will hold JEXRA's general video engine (starting in F3) so it can later be extracted into its own repository.

## Boundary Rules
Files under `lib/engine/**` must **never**:
- Import from `@/app`, `@/components`, `@/store`, `@/lib/ai`, or `@/services`.
- Call `fetch(`, `localStorage`, `indexedDB`, `process.env`, or `window.`.

Any external capabilities (such as an LLM client or asset loader) must be passed in through typed interfaces from the host app.

These rules are enforced by `tests/engineBoundary.test.mjs`.

## Modules
- `spec/` — `VideoSpec` schema, bounds, and limits.
- `timeline/` — scene layout, keyframe easing, and frame evaluation (`evaluateFrame`).
- `registry/` — core module definitions and prompt descriptions.
- `validate/` — schema validation and deterministic per-field auto-repair.
- `plan/` — idea → editable `VideoPlan` schema, prompts, normalization, and planner.
- `director/` — confirmed `VideoPlan` → validated `VideoSpec`, caption estimation, and framing lint.
- `voice/` — pure voice envelope, speech/pause detection, narration alignment (`align.ts`), exact character-timing alignment (`charAlign.ts`), and lossless `retimeSpec` / `clearVoice`.
- `samples/` — deterministic sample specs for Inspector and testing.

Related host modules: `lib/render3d/` (WebGL2 preview), `lib/export/` (in-browser MP4 export), and `lib/connections/` (Connected ElevenLabs AI voice).

