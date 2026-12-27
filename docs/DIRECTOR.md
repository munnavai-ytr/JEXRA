# JEXRA AI Director (`lib/engine/director`)

Pure, deterministic orchestration that turns a confirmed `VideoPlan` into a validated, frame-ready `VideoSpec` using chunked calls to a provider-agnostic LLM (`PlanLlm`).

## Goals & Guarantees
- **Pure core**: `lib/engine/director/**` imports only `zod` and sibling modules under `lib/engine/**`. Zero `three`, DOM, `fetch`, storage, `process.env`, `Math.random`, or `Date`.
- **Deterministic**: identical plan + seed + LLM replies produce byte-identical `VideoSpec` output.
- **Data only**: the AI emits validated JSON scene data using only registered modules. Unknown modules (such as any text/code module) and unknown keys are stripped by `validateSpec`.
- **Bounded cost & recovery**:
  - Beats are sent in sequential chunks (default `3` beats per call).
  - Hard `maxCalls` cap defaults to `beats.length * 2 + 2`.
  - Truncated/unparsable/missing chunks retry the missing scenes one at a time.
  - Scenes with composition lint errors get at most 1 targeted repair call; if still broken or over budget, `fallbackScene` produces a clean, validated, animated scene.
  - `resume` skips already-completed beats; `AbortSignal` aborts cleanly while preserving partial `onSceneDone` outputs.

## Modules
- `types.ts` — public types (`DirectorHost`, `DirectorOptions`, `DirectorResult`, `RedoSceneResult`, `DirectorLintIssue`).
- `captions.ts` — `estimateCaptionWords(plan)` using `Intl.Segmenter` (with spaceless-script fallback), grapheme weights, punctuation pauses (including `।` and `。`), beat-window bounds, no overlaps, and byte-for-byte Unicode preservation.
- `lint.ts` — pure column-major 4×4 TRS matrix math, `projectToNdc` (matching `lib/render3d/math.ts` including camera roll), and `lintDirectedScene` checking errors (`NO_SUBJECT`, `HERO_OFF_FRAME`, `CAMERA_INSIDE`) and warnings (`MOSTLY_OFF_FRAME`, `TOO_SMALL`, `NO_LIGHT`, `NO_MOTION`, `TOO_FEW_SHAPES`).
- `fallback.ts` — `fallbackScene(beat, index, plan, seed)` producing a gradient-lit hero shape with orbiting satellites and slow dolly camera (0 fixes, 0 lint errors).
- `prompts.ts` — `DIRECTOR_PROMPT_VERSION`, `MAX_DIRECTOR_SYSTEM_PROMPT_CHARS` (9,000), `WORKED_EXAMPLE_SCENE` (tested to pass with 0 fixes and 0 lint issues), and delimiter-neutralized prompt builders (`buildDirectorPrompts`, `buildDirectorRepairPrompts`, `buildDirectorRedoPrompts`).
- `director.ts` — `directVideo(plan, host, opts)` and `redoScene(spec, plan, beatId, host, opts)`.

## Persistence & UI Flow
- Saved projects use `engine: 'spec-v1'` (`lib/newProject/projectVideo.ts`). Corrupt `spec` payloads fall back to plan-only mode without crashing.
- `/new` runs `Idea → Plan → Build → Preview`, lazily loading `VideoPreviewPlayer` via `next/dynamic` (`ssr: false`) so `three` stays out of `/new`'s initial bundle.
- Voice upload lives in F6a (`docs/VOICE.md`) and in-browser MP4 export lives in F6b (`docs/EXPORT.md`); AI/TTS voice (F6c) comes next.
