# JEXRA Studio Engine — Evidence-Based Architecture Audit

> **Audit Scope & Method**: Static trace of the active codebase prior to Step 2 (`ScriptMap`) behavior changes. Every claim below is tied to exact files and symbol names inspected directly in source. No live browser or live Gemini API runs are claimed where only static inspection or offline Node tests were observed.

---

## 1. Executive Summary: Which Pipeline Is Actually Used?

JEXRA currently contains **two distinct generation pipelines** side by side:

1. **Active User Pipeline — Code-to-Video Engine (`canvas2d-code-v1`)**
   - **Call chain**:
     `components/new/NewProjectView.tsx` (`handleGenerate`, line 941)
     → `services/videoGenerator.ts` (`generateVideoProject`)
     → `services/engine/index.ts` (`runCodeToVideoStudioEngine`)
     → `services/engine/codeGenerator.ts` (`runCodeToVideoEngine`)
   - Produces a `GeneratedVideoCode` object containing standalone deterministic HTML5 Canvas 2D JavaScript (`function renderFrame(ctx, state, api) { ... }`).
   - Executed in an isolated `<iframe sandbox="allow-scripts">` (`lib/codeVideo/sandboxHost.ts` + `lib/codeVideo/sandboxHtml.ts` + `lib/codeVideo/runtimeHelpers.ts`) for both Preview and MP4 Export.

2. **Legacy Pipeline — Blueprint / `SceneDocument` Engine**
   - **Entry point**: `services/engine/index.ts` (`runStudioEngine`)
   - Produces a declarative `SceneDocument` (`lib/sceneSchema.ts`) rendered directly by `src/lib/renderer.ts` (`renderFrame`).
   - **Not called by `NewProjectView.tsx` for normal generation.** Today `runStudioEngine` is only invoked by:
     - `lib/engine/benchmarkTopics.ts` (`runLiveBenchmarkTopic`) — Developer 10-topic live benchmark in Settings.
     - `lib/engine/selfTest.ts` — Developer offline self-test suite.
   - **Fallback & legacy entry points still connected from `NewProjectView.tsx`**:
     - `generateBasicFallbackProject` (`services/videoGenerator.ts` → `services/engine/index.ts#generateBasicFallbackProject` → `lib/engine/fallback.ts#buildSmartFallbackDocument`) produces a `SceneDocument` when the user explicitly chooses "Basic layout (no AI)".
     - `regenerateSingleScene` (`services/videoGenerator.ts` → `services/engine/index.ts#regenerateSingleStudioScene`) is still imported/wired for legacy `SceneDocument` projects.
     - `editCodeVideoProject` (`services/videoGenerator.ts` → `services/engine/codeGenerator.ts#editGeneratedVideoCode`) handles AI edits on active `GeneratedVideoCode` projects.

**Key architectural consequence**: Several rich modules documented in `ENGINE_PROGRESS.md` (Brain prompt contracts, Blueprint multi-section planner, Illustrator, Content Guard, Fact Coverage checker, Visual Quality V2, and Multimodal Contact-Sheet Reviewer) are **implemented inside the legacy `SceneDocument` pipeline (`runStudioEngine`) and are NOT connected to the active Code-to-Video pipeline (`runCodeToVideoEngine`)** as of this audit.

---

## 2. End-to-End Trace of the Active Pipeline (`NewProjectView` → Export)

1. **UI Trigger**: `components/new/NewProjectView.tsx` (`handleGenerate`) calls `generateVideoProject(...)` with active mode (`describe` or `script`), `activeContent`, `aspect`, `duration`, `resolution`, optional `skill`, and `checkpointStore`.
2. **Facade & Defaults**: `services/videoGenerator.ts#generateVideoProject` forwards to `services/engine/index.ts#runCodeToVideoStudioEngine`, which pulls `qualityMode` (`'fast' | 'best'`), `defaultFps`, `lowEndMode`, `availableModels`, `backupEnabled`, and `fallbackOrder` from `useAppStore.getState()`, then calls `services/engine/codeGenerator.ts#runCodeToVideoEngine`.
3. **Stage 1 (`understand`)**:
   - `normalizeAndIsolateVideoInput` (`services/engine/index.ts`) isolates `describe` vs `script` vs `upload` text so inactive mode fields never leak.
   - Optional Skill path: `services/engine/skillDirector.ts#runSkillDirector` loads Skill outline/sections and runs `skill-select` (if oversized) + `skill-apply` (via `lib/engine/skillDirectorGuards.ts`), producing `skillDirectionNotes` and `skillLookHint`. In `script` mode, `runSkillDirector` forces `resolvedPolishedText = originalText` (lines 237–238).
   - `lib/engine/analysis.ts#analyzeEngineInput` detects language (`bn`/`hi`/`ar`/`en`), strips timestamps (`stripScriptTimestamps`) for duration calculation, calculates `targetSeconds` and `shotCount`, and sets `hasNumbers` / `isHowTo`.
   - Saves `stages.understand` checkpoint (`lib/codeVideo/checkpoint.ts`).
4. **Stage 2 (`plan`)**:
   - `buildDirectorPlanPrompts` (`services/engine/codeGenerator.ts`) builds a single JSON planning prompt and calls `executeStreamTextCall` (`label: 'code-video-plan'`).
   - `parseCreativeCodePlan` parses `title`, `palette`, `fontFamily`, `visualStyle`, and up to 32 `PlannedCodeScene` entries, rescaling durations to `targetSeconds`.
   - Saves `stages.plan` checkpoint.
5. **Stage 3 (`build`)**:
   - `buildCodeWriterPrompts` sends the `CreativeCodePlan` + `analysis.sourceText.slice(0, 1200)` + runtime API reference to Gemini (`label: 'code-video-write'`, `maxOutputTokens: 8192`).
   - If `detectTruncatedCodeOutput` triggers, runs one compact rewrite call (`code-video-write-compact`, preferring a backup model with higher `outputTokenLimit` if configured).
   - Sub-checkpoints `workingRawCode` before repair.
   - `validateAndSmokeTest` runs `validateGeneratedVideoCode` (`lib/codeVideo/codeValidator.ts`), `checkCodeContentQuality` (regex check for 6 English placeholders inside non-English code), and `runHeadlessCodeSmokeTest` (`lib/codeVideo/headlessEvaluator.ts`: AST-free `new Function` compile with shadowed globals + mock 2D context tracking text overflow, card internal padding, overlap, non-finite coords, and blank frames).
   - On failure, runs up to 2 AI repair calls (`buildRepairPrompt`, `code-video-repair-1` / `code-video-repair-2`, switching pass 2 to an alternate healthy user-selected backup model via `pickAlternateHealthyModel`).
   - Saves verified code to `stages.build`.
6. **Stage 4 (`polish`)**:
   - Skipped in `'fast'` mode (`status = 'SKIPPED'`).
   - In `'best'` mode (if `>= 15s` budget remains), runs one text-only code polish call (`buildBestPolishPrompt`, `code-video-polish`) followed by `validateAndSmokeTest`. On polish failure, silently falls back to the verified Stage 3 code and records `reviewSkippedReason`.
   - Wraps output in `GeneratedVideoCodeSchema` (`engine: 'canvas2d-code-v1'`) and persists `stages.polish` + `resultVideoCode` (`status: 'COMPLETED'`).
7. **Preview (`components/preview/PreviewPlayer.tsx`)**:
   - When `draft.generatedVideoCode` is present, boots `SandboxVideoHost.create()` (`lib/codeVideo/sandboxHost.ts`), initializes code + fonts + uploaded `ImageBitmap`s inside an opaque-origin `<iframe sandbox="allow-scripts">` (`lib/codeVideo/sandboxHtml.ts`), and requests frames via `sandboxHost.renderFrameBitmap(...)` over `MessageChannel`.
   - When only `draft.generatedScene` is present (old/basic projects), renders via `src/lib/renderer.ts#renderFrame`.
8. **MP4 Export (`services/mp4Exporter.ts` + `workers/mp4Export.worker.ts`)**:
   - When `videoCode` is present, creates a `SandboxVideoHost`, calls `sandboxHost.init(videoCode, ...)`, transfers a second `MessageChannel` port (`handoffRenderPort`) to `workers/mp4Export.worker.ts`, encodes frames via WebCodecs `VideoEncoder` + `mp4-muxer` (with main-thread WebCodecs and `MediaRecorder` fallback attempts if worker fails).
   - When only `sceneDoc` is present, renders directly in the worker/fallback via `src/lib/renderer.ts#renderFrame`.

---

## 3. Capability Status Matrix

| Capability / Module | Exact Files & Functions | Status | Evidence & Notes |
|---|---|---|---|
| **Code-to-Video Generation** | `services/engine/codeGenerator.ts` (`runCodeToVideoEngine`, `editGeneratedVideoCode`), `services/engine/index.ts` (`runCodeToVideoStudioEngine`) | **IMPLEMENTED AND CONNECTED** | Active pipeline invoked by `NewProjectView.tsx` → `generateVideoProject`. |
| **Input Isolation & Analysis** | `services/engine/index.ts` (`normalizeAndIsolateVideoInput`), `lib/engine/analysis.ts` (`analyzeEngineInput`, `detectLanguageByUnicode`, `stripScriptTimestamps`) | **IMPLEMENTED AND CONNECTED** | Used by both `runCodeToVideoEngine` and `runStudioEngine`. Note: `buildCodeWriterPrompts` slices `analysis.sourceText.slice(0, 1200)`, truncating long scripts during code writing (line 551). |
| **Skill Director** | `services/engine/skillDirector.ts` (`runSkillDirector`), `lib/engine/skillDirectorGuards.ts`, `lib/skillChunker.ts` | **IMPLEMENTED AND CONNECTED** | Connected at Stage 1 (`understand`) of `runCodeToVideoEngine`; preserves `originalText` verbatim in `script` mode. |
| **Resumable Checkpointing** | `lib/codeVideo/checkpoint.ts`, `services/engine/codeGenerator.ts` (`understand`/`plan`/`build`/`polish` persistence) | **IMPLEMENTED AND CONNECTED** | Persists stage outputs and resumes incomplete runs unless input fingerprint changes. |
| **Static Code & Headless Smoke Validation** | `lib/codeVideo/codeValidator.ts` (`validateGeneratedVideoCode`), `lib/codeVideo/headlessEvaluator.ts` (`runHeadlessCodeSmokeTest`) | **IMPLEMENTED AND CONNECTED** | Runs on Stage 3 write, repair passes, Stage 4 polish, and AI Edit (`editGeneratedVideoCode`). Uses regex/mock-canvas metrics rather than true pixel rendering. |
| **Isolated Rendering Sandbox** | `lib/codeVideo/sandboxHost.ts` (`SandboxVideoHost`), `lib/codeVideo/sandboxHtml.ts` (`buildSandboxIframeHtml`), `lib/codeVideo/runtimeHelpers.ts` (`SANDBOX_RUNTIME_API_SOURCE`) | **IMPLEMENTED AND CONNECTED** | Used identically by Preview (`PreviewPlayer.tsx`) and Export (`mp4Exporter.ts`). `sandboxHtml.ts` compiles in Node `vm` test (`tests/codeVideo.test.mjs`). |
| **Preview & MP4 Export** | `components/preview/PreviewPlayer.tsx`, `services/mp4Exporter.ts`, `workers/mp4Export.worker.ts` | **IMPLEMENTED AND CONNECTED** | Both share `SandboxVideoHost` for `videoCode` and `src/lib/renderer.ts` for legacy `sceneDoc`. |
| **Reliable Gemini / Strict Backup Queue** | `services/gemini.ts` (`callGemini`, `callGeminiStream`, `selectHealthyModelQueue`), `services/engine/reliableGemini.ts` (`executeStreamTextCall`, `GlobalDeadline`, `ReportAccumulator`), `lib/llm/geminiProvider.ts` | **IMPLEMENTED AND CONNECTED** | Active across plan, code write, repair, polish, skill director, and settings benchmark. |
| **Beat Map / `ScriptMap` / Long Script Semantic Segmentation** | *(Not present prior to Step 2)* | **NOT FOUND** | Currently `codeGenerator.ts` does one monolithic plan (`<= 32` scenes) and one monolithic `renderFrame` write; `blueprint.ts` slices beats blindly every `SECTION_SIZE = 6` beats. |
| **Brain Prompt Architecture** | `lib/engine/brain/core.ts` (`BRAIN_CORE`, `PLAN_CONTRACT`, `SHOTS_CONTRACT`), `lib/engine/brain/modules.ts` (`buildBrain`, `describeComponentsForPrompt`) | **IMPLEMENTED BUT NOT CONNECTED** *(to active pipeline)* | Only used by `services/engine/blueprint.ts`, `contentGuard.ts`, `factCoverage.ts`, and `reviewer.ts` in legacy `runStudioEngine`. `codeGenerator.ts` has its own inline prompts (`buildDirectorPlanPrompts`, `buildCodeWriterPrompts`). |
| **Blueprint Multi-Section Planner** | `services/engine/blueprint.ts` (`generateBlueprint`), `lib/engine/salvage.ts`, `lib/engine/slots.ts`, `lib/engine/editor.ts`, `lib/engine/layout.ts` | **IMPLEMENTED BUT NOT CONNECTED** *(to active pipeline)* | Active only in `runStudioEngine` (benchmark / selfTest) and `regenerateSingleStudioScene`. |
| **Fact Coverage Verification** | `lib/engine/factCoverage.ts` (`extractSourceFacts`, `evaluateFactCoverage`, `verifyAndRepairFactCoverage`) | **IMPLEMENTED BUT NOT CONNECTED** *(to active pipeline)* | Connected only to `runStudioEngine` (`services/engine/index.ts` line 504), checking `BlueprintShot[]` (`say`, `slots`, `tree`) and only rewriting in Best mode when `missingNumberRatio > 0.3`. Never runs in `runCodeToVideoEngine`! |
| **Content Guard** | `lib/engine/contentGuard.ts` (`inspectShotContent`, `guardAndRepairBlueprint`, `dedupeShotListsAndConvertSparse`) | **IMPLEMENTED BUT NOT CONNECTED** *(to active pipeline)* | Connected only to `runStudioEngine` (`services/engine/index.ts` line 495) and `reviewer.ts`. `codeGenerator.ts` only runs a tiny 6-phrase regex (`BANNED_NON_EN_BOILERPLATE`). |
| **Illustrator (SVG/Path Vector Art)** | `services/engine/illustrator.ts` (`resolveBlueprintArt`, `validateArtElements`), `lib/engine/components/artComponent.ts` | **IMPLEMENTED BUT NOT CONNECTED** *(to active pipeline)* | Connected only to `runStudioEngine` (`services/engine/index.ts` line 521) when `!input.transport`. Never called by `runCodeToVideoEngine` (`runtimeHelpers.ts` has no `art` vector loader from `illustrator.ts`). |
| **Quality Checker V2** | `lib/engine/quality.ts` (`runQualityPass`, `inspectSceneQuality`, `measureInkCoverage`, `measureLongestStaticRun`) | **IMPLEMENTED BUT NOT CONNECTED** *(to active pipeline)* | Connected only to `runStudioEngine`, `fallback.ts`, `reviewer.ts`, `regenerateSingleStudioScene`. `codeGenerator.ts` uses `headlessEvaluator.ts` (`runHeadlessCodeSmokeTest`) instead. |
| **Multimodal AI Visual Reviewer** | `services/engine/reviewer.ts` (`buildContactSheets`, `reviewRenderedVideoWithAi`) | **IMPLEMENTED BUT NOT CONNECTED** *(to active pipeline)* | Connected only to `runStudioEngine` in `best` mode (`services/engine/index.ts` line 567) when `!input.transport`. In active `codeGenerator.ts`, `best` mode runs `buildBestPolishPrompt` (text-only JS code-to-code prompt) without rendering frames! |
| **Live Benchmark (Settings > Developer)** | `lib/engine/benchmarkTopics.ts` (`runLiveBenchmarkTopic`), `components/settings/SettingsDeveloperSection.tsx` | **PARTIALLY IMPLEMENTED** | **Benchmark discrepancy**: `runLiveBenchmarkTopic` imports and benchmarks `runStudioEngine` (legacy Blueprint engine), NOT `runCodeToVideoEngine` (the engine real users actually run in `NewProjectView`)! |

---

## 4. Direct Answers to Audit Questions

1. **Which pipeline is really used?**
   `runCodeToVideoEngine` (`services/engine/codeGenerator.ts`) via `runCodeToVideoStudioEngine` (`services/engine/index.ts`) → `generateVideoProject` (`services/videoGenerator.ts`) → `NewProjectView.tsx`. The older declarative `SceneDocument` pipeline (`runStudioEngine`) is no longer used for user generation; it remains wired for "Basic layout (no AI)" fallback (`generateBasicFallbackProject`), single-scene regeneration on legacy projects (`regenerateSingleStudioScene`), Settings > Developer `runEngineSelfTest` / `benchmarkTopics.ts`, and `Open sample video`.

2. **What do Brain, Blueprint, Illustrator, and Reviewer actually do?**
   - **Brain** (`lib/engine/brain/core.ts` & `modules.ts`): Builds modular system prompts (`PLAN_CONTRACT`, `SHOTS_CONTRACT`, component cheat sheet) for declarative `SceneTreeNode` / `FlatShotSlots` generation in the legacy pipeline.
   - **Blueprint** (`services/engine/blueprint.ts`): Generates a `Brief` + `beats[]`, then generates `BlueprintShot[]` in sections of 6 (with balanced-brace JSON salvage), compiles via `layout.ts`/`editor.ts` into `SceneDocument`. Unused by `runCodeToVideoEngine`.
   - **Illustrator** (`services/engine/illustrator.ts`): Collects up to 4 `needsArt` vector requests from `BlueprintDocument`, caches in IndexedDB, asks Gemini for 0..100 vector primitives, validates ink via `src/lib/renderer.ts`, and attaches `ArtElement[]` to `BlueprintShot` trees.
   - **Reviewer** (`services/engine/reviewer.ts`): Renders 1 frame per shot into up to 2 JPEG contact sheets (`4 cols x <=3 rows`, ~256px short side) using `src/lib/renderer.ts`, asks Gemini Vision for flagged defects, rewrites up to 4 shots via `buildBrain(..., { mode: 'rewrite' })`, recompiles, and re-runs `runQualityPass`.

3. **Is Illustrator connected?**
   - To the **active user Code-to-Video pipeline (`runCodeToVideoEngine`)**: **NO** (not connected at all).
   - To the **legacy Blueprint pipeline (`runStudioEngine`)**: **YES** (`services/engine/index.ts` lines 519–532, skipped in Node tests when `input.transport` is provided).

4. **How do Fast and Best actually differ?**
   - **In active `runCodeToVideoEngine`** (`services/engine/codeGenerator.ts`):
     - `fast`: Runs Stage 1 (`understand`) → Stage 2 (`plan`) → Stage 3 (`build`: write + validate/headless smoke test + up to 2 repairs). Skips Stage 4 (`polish`).
     - `best`: Same Stages 1–3, plus Stage 4 (`polish`): **one text-only LLM pass** (`buildBestPolishPrompt`, `code-video-polish`) asking Gemini to improve choreography/typography/hierarchy in the generated JS code, re-verified by `validateAndSmokeTest`. **No rendered frames or contact sheets are inspected.** Also increases `GlobalDeadline` by `80_000 ms`.
   - **In legacy `runStudioEngine`** (`services/engine/index.ts`):
     - `best` additionally runs `verifyAndRepairFactCoverage` LLM rewrite (when `>30%` numbers missing) and `reviewRenderedVideoWithAi` (multimodal contact sheets + critique + batched shot rewrite).

5. **Do Preview and Export share the same renderer?**
   - **Yes, per project format**:
     - For **active Code-to-Video (`videoCode`) projects**: BOTH `PreviewPlayer.tsx` (`SandboxVideoHost.create()` → `renderFrameBitmap`) and `services/mp4Exporter.ts` (`SandboxVideoHost.create()` → `handoffRenderPort` to `workers/mp4Export.worker.ts` or main-thread `renderFrameBitmap`) execute the exact same sandbox iframe (`lib/codeVideo/sandboxHtml.ts`) + `SANDBOX_RUNTIME_API_SOURCE` (`lib/codeVideo/runtimeHelpers.ts`). Minor runtime difference: Preview downscales canvas dimensions by `0.65 * dprCap` (lowEnd) or `0.85 * dprCap`, while Export renders at full resolution (`width x height`) and passes `renderPortForWorker` to the worker.
     - For **legacy `SceneDocument` projects**: BOTH Preview and Export share `src/lib/renderer.ts#renderFrame` (Preview passes DOM `canvas` ctx; Worker export passes `OffscreenCanvas` ctx + `ImageBitmap` assets).
   - **Font mismatch risk in Export vs Preview**: Sandbox loads Google Fonts asynchronously (`ensureFontsWarm()` with 1800ms race), while `mp4Export.worker.ts` relies on receiving rendered `ImageBitmap`s directly from the sandbox iframe for `videoCode` (which is consistent!), whereas legacy `SceneDocument` export runs `tryLoadWorkerFonts()` separately inside the worker.

6. **Which modules duplicate responsibilities?**
   - **Planning & Prompting**: `services/engine/codeGenerator.ts` (`buildDirectorPlanPrompts` + `CreativeCodePlan`) vs `services/engine/blueprint.ts` + `lib/engine/brain/*` (`generateBlueprint` + `BlueprintDocument`).
   - **Validation & Layout Checking**: `lib/codeVideo/codeValidator.ts` + `lib/codeVideo/headlessEvaluator.ts` (for generated JS code) vs `lib/engine/contentGuard.ts` + `lib/engine/factCoverage.ts` + `lib/engine/quality.ts` (for declarative `SceneDocument`).
   - **Two separate 2D Drawing Runtimes**: `lib/codeVideo/runtimeHelpers.ts` (`SANDBOX_RUNTIME_API_SOURCE` used by generated JS inside iframe & headless smoke test) vs `src/lib/renderer.ts` + `lib/engine/components/*` (used by `SceneDocument` preview/export, `illustrator.ts`, `reviewer.ts`, `quality.ts`).
   - **Text Wrapping & Bengali Grapheme Segmentation**: Implemented independently in `lib/codeVideo/runtimeHelpers.ts` (`wrapLines`, `drawTextBox`, `drawTextInRect`) AND in `src/lib/renderer.ts`, AND token-level width estimation in `lib/codeVideo/headlessEvaluator.ts` (`estimateTextMetrics`).
   - **Developer Benchmark vs Real App Engine**: `lib/engine/benchmarkTopics.ts` tests `runStudioEngine` (Blueprint) while real users hit `runCodeToVideoEngine` (Code-to-Video), creating misleading benchmark diagnostics.
   - **Dual `generateBasicFallbackProject` vs Code Engine Failure UX**: On Code-to-Video failure, `NewProjectView.tsx` offers "Basic layout (no AI)" which creates a legacy `SceneDocument` instead of `GeneratedVideoCode`.

---

## 5. Gaps Relevant to Step 2 (Script Intelligence)

1. `codeGenerator.ts#buildDirectorPlanPrompts` treats long and short inputs identically: 1 single JSON call (`maxOutputTokens: 2800`, capped at `32` normalized scenes) with no structured beat segmentation, continuity notes, or beat-level fact/visual-need mapping.
2. `codeGenerator.ts#buildCodeWriterPrompts` truncates `analysis.sourceText` to `.slice(0, 1200)` (line 551), discarding the rest of any script over ~1,200 characters unless the short `CreativeCodePlan` happened to summarize it.
3. `factCoverage.ts` only inspects `BlueprintShot[]` (`say`, `slots`, `tree`); active `runCodeToVideoEngine` performs **zero** beat coverage verification or number/entity coverage repair, and never records beat coverage diagnostics into `EngineGenerationReport`.
4. Neither `analysis.ts` nor `factCoverage.ts` splits a Script into lossless source-text spans (`ScriptMap` beats) with timestamps, deterministic numbers/entities extraction, or semantic pause segmentation for long scripts.
