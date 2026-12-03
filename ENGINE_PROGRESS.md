# JEXRA Studio Engine — Master Build Progress

## PART 1 — Reliable Gemini Calls
- [x] 1a. `services/gemini.ts`: return `finishReason` and `usage` (`prompt`, `output`, `thoughts`, `total`), add `thinking: 'off' | 'low'` option (Gemini 3.x `thinkingLevel`, 2.5 Flash `thinkingBudget: 0`, 2.5 Pro `thinkingBudget: 128`, retry once without `thinkingConfig` on 400 mentioning thinking) + multimodal `parts` support if needed.
- [x] 1b. Truncation handling (`MAX_TOKENS`, empty text, or `JSON.parse` error): retry once with doubled `maxOutputTokens` (cap 16384) and thinking off; if still failing, split request into two halves and merge.
- [x] 1c. No swallowed errors; `EngineGenerationReport` in store + Settings > Debug (`Last generation report`: calls, prompt/output/thought tokens, finishReason, stage times, model used, shots per kind, components used, quality fixes, last error) + toast with real reason when any fallback is used.
- [x] 1d. Full-length local fallback: expand input into at least `sceneCount` varied shots (title, key points from sentences/words, closing) instead of a single scene.

## PART 2 — Blueprint Contract, Scene Tree, Editor, Quality
- [x] Schema updates (`lib/sceneSchema.ts`, `lib/types.ts`, `store/useAppStore.ts`): optional `kind` and `tree` on `SceneItem`, `EngineGenerationReport` type & state, `reviewWithAi` setting (off by default).
- [x] 2a. `lib/engine/analysis.ts` & `lib/engine/looks.ts`: Unicode language detection, idea vs script, target seconds & shot count, 6 looks (`midnight`, `paper`, `fresh`, `bold`, `ocean`, `sunset`).
- [x] 2b. `services/engine/blueprint.ts`: Blueprint prompt + `responseSchema` (`{ t, lang, look, shots: [{ k, say, tree, fx?, needsArt? }] }`), 1 call up to 75s or outline + concurrent section calls (concurrency 2) for longer videos.
- [x] 2c. `lib/engine/sceneKinds.ts`: 15 scene kinds (`hook`, `statement`, `steps`, `compare`, `stat`, `chart`, `timeline`, `flow`, `checklist`, `quote`, `split`, `gallery`, `title`, `cta`, `ui-demo`) with default layouts & camera moves.
- [x] 2d. `lib/engine/layout.ts`: SceneTree recursive auto-layout (`stack`, `row`, `grid`, `split`, `frame`, `card`, `spacer`) in normalized 0–1 coordinates across all 4 aspects, 8% safe margin, text shrink/shorten protection.
- [x] 2e. `lib/engine/components/*`: text (`title`, `text`, `caption`, `badge`, `quote`), data (`number`, `bar-chart`, `line-chart`, `donut`, `progress`, `table`), structure (`card`, `checklist`, `steps`, `compare`, `timeline`, `flow`, `pill-list`, `stat-grid`), visual (`icon`, `shape`, `blob`, `divider`, `grid-bg`), focus effects (`highlight`, `pulse`, `shake`).
- [x] 2f. `lib/engine/editor.ts`: shot durations, hook timing, last shot hold, scaling within ±25%, variety rules (no consecutive repeat, max 2 per 6), deterministic transitions, slow camera drift/push-in, unified look/background treatment.
- [x] 2g. `lib/engine/quality.ts`: render on 360px `OffscreenCanvas` using `onTextBox`, check 8% safe margin, text overlaps, contrast, min 16px font at 720p, blank/white frame, reading duration; auto-fix pipeline with UI yields.
- [x] 2h. `services/videoGenerator.ts` & `services/engine/index.ts`: progress percent plan (`0-5`, `5-55`, `55-90`, `90-98`, `100`), `regenerateSingleScene` rebuilding from `tree`, safety-net fallback to PART 1d.

## PART 3 — UI Mock Kit, Cursor and Camera
- [x] Generic brand-neutral UI components (`phone`, `browser`, `window`, `app-bar`, `list`, `video-card`, `thumbnail-compare`, `profile`, `button`, `input`, `toggle`, `tabs`, `search-bar`, `notification`, `chat`, `form`, `progress-bar`, `banner`, `settings-panel`).
- [x] Scene kind `ui-demo`, cursor script compiler (`move`, `click` with `ripple`/`press` + highlight, `type`), camera focus keyframes (`1.0` -> `1.6–2.2` -> back), interactive screen content swaps, compact cheat sheet (<1500 tokens) + 3 examples in Blueprint prompt.

## PART 4 — Illustrator & AI Review
- [x] 4a. `art` component + `services/engine/illustrator.ts`: batched illustrator call (max 4 `needsArt` per video), strict validation (bbox, element limits, valid numbers, SVG parse, offscreen render ink check), IndexedDB cache by `hash(brief + look)`, fallback to built-in icons/shapes.
- [x] 4b. `services/engine/reviewer.ts` + UI switch `"Review with AI"` in `components/new/ProjectSettingsList.tsx` (off by default, helper text `"Uses more tokens"`): multimodal 320px JPEG 0.7 review (max 12 frames) + supported fixes only (swap kind, shorten text, recolor, change icon).

## PART 5 — Self-Test & Finish
- [x] 5a. `lib/engine/sampleBlueprint.ts` (12+ shots for "How to Create a YouTube Channel") + Settings > Debug `"Last generation report"`, `"Engine self-test"`, `"Open sample video"`.
- [x] 5b. Run self-test across `9:16`, `16:9`, `1:1`, `4:5` (via Node/Chromium or verified test runner + UI wiring) and fix every layout/overlap/margin/contrast/blank-frame failure until all 4 aspects pass.
- [x] 5c. Walk through Acceptance Checklist (1–7), fix anything failing, verify `compile_applet`, `lint_applet`, `npx tsc --noEmit`.
- [x] 5d. Confirm percent plan, Debug report, PART 1d fallback, old projects, export, and AI Edit bar compatibility.

## V2 FIX — Studio Engine v2: fast, reliable, never junk
- [x] V2-1a. `services/gemini.ts`: `callGeminiStream(prompt, options)` via `:streamGenerateContent?alt=sse` + `ReadableStream`, `onChunk`, 25s idle timeout, 70s per-call cap, `AbortSignal`, keep `callGemini`.
- [x] V2-1b. `services/gemini.ts` & `services/engine/reliableGemini.ts`: max 2 attempts per logical call (2nd only on transient errors + next backup model if enabled, backoff only on 429/503), remove doubled tokens & split-half retries.
- [x] V2-1c. `services/engine/reliableGemini.ts`: global deadline (90s <=60s videos, 150s longer), shorten waits, stop calling Gemini on expiry and finish with completed sections + smart fallback for remaining beats.
- [x] V2-1d. `lib/engine/salvage.ts`: balanced-brace partial JSON salvage for truncated/broken responses + request only missing shots on truncation.
- [x] V2-1e. Per-call timeline report (`startMs`, `durationMs`, `model`, tokens, `finishReason`, `status`, `error`) + remaining time estimate in `SettingsView.tsx` & `NewProjectView.tsx`.
- [x] V2-2a. `lib/engine/slots.ts`: compact flat slot contract per kind + `slotsToTree(kind, slots, look, lang)` (`ui-demo` and optional `custom` may carry tree/blocks).
- [x] V2-2b. `lib/engine/iconPicker.ts`: 40+ EN/BN concept keyword mapping to 24 built-in icons + hero visual first, never text-only shot.
- [x] V2-2c. Remove giant unrolled schema; use `application/json` with flat/no schema, `thinking: 'off'`, `maxOutputTokens = clamp(shots * 150 + 600, 1000, 6000)`.
- [x] V2-2d. `services/engine/blueprint.ts`: rewrite ~40% shorter blueprint prompt with flat slot shapes + 3 short examples (`ui-demo`, `stat`, `compare`).
- [x] V2-3a. Plan + parallel sections: <=8 shots in 1 call; >8 shots in 1 small Plan call + sections of 6 beats (max 2 in parallel).
- [x] V2-3b. Failed section policy: retry only failed section once if deadline allows, else smart fallback for just those beats; never discard completed sections.
- [x] V2-3c. Percent plan: plan 0-15, sections 15-85, compile/editor/quality 85-97, finish 100, informative messages.
- [x] V2-3d. `lib/engine/analysis.ts`: <12-word Auto idea defaults to 30s; explicit 2m expands cleanly via Gemini without stretching thin fallback.
- [x] V2-4a/b. `lib/engine/fallback.ts`: remove word-chopping/repeats; smart sentence/clause fallback with large typography (>=7% title, >=4.5% body), varied kinds, short (3-6 shots, <=20s) for <3 sentences.
- [x] V2-4c. Honest failure in `services/engine/index.ts` & `NewProjectView.tsx`: total failure shows real reason + "Try again" + "Make a basic version"; partial fallback shows warning toast.
- [x] V2-5a/b/c. Visual richness gate (`<=30%` text-only before/after tracking), typography floors (`>=6.5%` headline, `>=4%` body), and consistent gentle motion language.
- [x] V2-6a/b/c. Extended self-test (all suites passing after CRAFT typography & Test C deadline fix), compile + lint + `tsc --noEmit`.

## CRAFT 1 — Professional Video Craft Upgrade
- [x] CRAFT-1. Design tokens (`lib/engine/tokens.ts`), `px(token)` & `sizeFor(role, ctx)`, update `types.ts`, replace all hard-coded `fontSize`/`size`/`radius`/`strokeWidth` literals in `components/*`, `slots.ts`, `fallback.ts`, `layout.ts`, `sceneKinds.ts`, raise `quality.ts` floors to token floors (`>= 0.07 S` headline, `>= 0.04 S` body, `>= 0.032 S` caption, `>= 0.028 S` UI mock in `>= 70%` width frame).
- [x] CRAFT-2. Hero & density: `heroBox()` in `layout.ts` (portrait upper hero / lower text filling ~12%-88% height, landscape alternating left/right split), dominant hero sizing (`icon >= 0.28 S`, `number` display `0.115 S`, chart/UI `>= 60%/70%` width, art `>= 50%` width), rich deterministic backgrounds (2-3 drifting blobs, `paper`/dot grain skipped in `lowEndMode`, vignette, edge accent motif), and Ink Coverage metric (`0.18-0.55` target; auto-upgrade `< 0.16`).
- [x] CRAFT-3. Motion language: role-based entrance presets (`wordByWord`/`highlightSweep` headline, `popIn` `backOut` hero, `countUp` number, `slideRight` `0.12s` stagger lists, `drawOn`/`growBar` charts, cursor + `ripple` UI, `drawOn` connectors), first visible change `<= 0.3s`, emphasis beat, camera `1.00->1.08` alternating drift with `0.8s` calm hold, `>= 3` distinct motion types/shot, non-repeating transitions (`push->slide->zoom->wipe->fade`).
- [x] CRAFT-4. Quality checker V2 (`lib/engine/quality.ts`): token font floors via `onTextBox`, ink coverage `0.16-0.60`, hero presence & size, `>= 3` motion types, 0 text-only shots, ordered auto-fix ladder + before/after tracking.
- [x] CRAFT-5. Settings cleanup (`components/settings/SettingsView.tsx`): consolidate ALL developer tools (`Last generation report`, `Engine self-test`, `Open sample video`, `Test export (3 seconds)`, `Visual metrics`, debug sync) inside ONE collapsed-by-default `"Developer"` section; zero dev tools visible outside it.
- [x] CRAFT-6. Metrics & self-check (`lib/engine/benchmark.ts`, `sampleBlueprint.ts`, `selfTest.ts`): Visual metrics table (BEFORE vs AFTER per-shot & averages in Settings > Developer), upgraded `sampleBlueprint.ts`, extended `selfTest.ts` across all 4 aspects passing 100%, final compile + lint + `tsc --noEmit`.

## BRAIN 2 — Brain Upgrade, Content Guard, Fast/Best & Live Benchmark
- [x] BRAIN2-1a. `lib/llm/provider.ts` & `lib/llm/geminiProvider.ts`: LlmProvider interface, capabilities, LlmError hierarchy (`LlmAuthError`, `LlmRateLimitError`, `LlmTimeoutError`, `LlmBadResponseError`, `LlmNetworkError`), Gemini wrapper preserving `services/gemini.ts` behavior + partial usage & exact model on error.
- [x] BRAIN2-1b. Route `services/engine/*` through LlmProvider, fix `ReportAccumulator` (record requested model immediately, keep partial tokens on error, record `errorClass`, `qualityMode`, `freeShotsCount`, `contentGuardCounts`, `reviewTokens`, `staticFixes`).
- [x] BRAIN2-1c. Clear actionable error formatting (`formatGeneratorError`, `describeGeneratorErrorAction`) & generating screen error card (`Open Settings` + `"Test key"` trigger + rate-limit/timeout guidance).
- [x] BRAIN2-2a. `lib/engine/brain/core.ts` & `lib/engine/brain/modules.ts`: verbatim CORE prompt static prefix first in plan/shots/rewrite system prompts, extensible module registry (`DATA_AND_UI`), `buildBrain(analysis)`, `describeComponentsForPrompt()` (~700 tokens).
- [x] BRAIN2-2b. Free shots (`{ k: 'free', say, tree }`) in `blueprint.ts` / `types.ts` / `slots.ts`: sanitize & clamp free trees with report warning, enforce `<= 35%` free shots cap, rewrite Plan / Shots / Continuation / Single-shot prompts with static Brain prefix first and user brief last.
- [x] BRAIN2-3a. `lib/engine/labels.ts` (`bn`, `hi`, `ar`, `en`): replace every hardcoded English fallback literal across `blueprint.ts`, `sceneKinds.ts`, `layout.ts`, `editor.ts`, `fallback.ts`, `slots.ts`, `reviewer.ts`.
- [x] BRAIN2-3b. `lib/engine/contentGuard.ts`: detect empty text, placeholders, and non-English Latin phrase mismatch -> local fix from `say` -> one batched rewrite call (even in Fast mode) -> drop unfixable shots, record counts in report.
- [x] BRAIN2-3c. Pacing & static-hold fix: `measureLongestStaticRun` (`<= 2.0s`, 0.5s downscaled checks, ignore `<0.5%` drift), proportional reveal staging in `structureAndVisual.ts`, hero idle motion in `motionUtils.ts`, `<= 7s` duration cap in `editor.ts`, auto-fix ladder (`stage -> idle motion -> shorten -> split`) in `quality.ts`.
- [x] BRAIN2-3d. Palette & contrast: 3 surface tones + 2 accents per look in `looks.ts`, alternate surfaces across cards & compare sides (`contrast >= 4.5`) in `layout.ts`, `structureAndVisual.ts`, `uiKit.ts`.
- [x] BRAIN2-4a. `settings.quality: 'fast' | 'best'` (default `'fast'`, migrate `reviewWithAi: true -> 'best'`) in `types.ts` & `useAppStore.ts`, replace `Review with AI` row in `NewProjectView.tsx` with `Quality` (`Fast | Best`) segmented control.
- [x] BRAIN2-4b. Rewrite `services/engine/reviewer.ts` with `buildContactSheets()` (1 frame/shot @ ~256px short side, badge, 4-col grid, <=12/sheet, max 2 sheets, JPEG 0.7), `vision` capability check, ONE critique call, ONE batched rewrite call (`<= 4` flagged shots) -> recompile -> quality pass, record review tokens & time.
- [x] BRAIN2-5. Live benchmark & extended Developer report: update `Last generation report` in `SettingsView.tsx`, create `lib/engine/benchmarkTopics.ts` (10 topics: 5 BN + 5 EN), add Developer-only `"Run benchmark (10 topics)"` with Cancel, localStorage before/after comparison, and `"Copy results"`.
- [x] BRAIN2-6. Offline self-tests in `lib/engine/selfTest.ts` (all 8 new suites + existing checks across all 4 aspects) running cleanly in Node, plus final `compile_applet`, `lint_applet`, `npx tsc --noEmit`.

## FIX 3A — Transition Double Pop & Video-Length Overshoot
- [x] 1a. `src/lib/renderer.ts`: move scene transition from end of outgoing scene to start of incoming scene (`A = prevScene` at `prevScene.duration`, `B = currentScene` at real `localTime`, blend with `prevScene.transitionOut.type`).
- [x] 1b. `src/lib/renderer.ts`: remove old end-of-outgoing transition block and `nextLocalTime` remap; keep total duration & `getSceneStartTimes` unchanged.
- [x] 1c. `src/lib/renderer.ts`: add `onFrameInfo?: (info: { activeIdx: number; localTime: number; inTransition: boolean; progress: number }) => void` to `RendererOptions`.
- [x] 1d. `lib/engine/motionUtils.ts`: clamp layer & animation starts of incoming scenes (`index > 0`) to `>= 0.1` in `ensureSceneMotionLanguage`.
- [x] 2a. Length contract: `[0.92 * T, 1.03 * T]` for `T >= 20s`, `T +/- 1s` (never `> 1.03 * T`) for shorter videos.
- [x] 2b. `lib/engine/analysis.ts` & `services/engine/blueprint.ts`: update `shotCount = clamp(Math.round(targetSeconds / 4.2), 3, 45)` and language WPS (`en 2.4, hi 2.2, bn 2.0, ar 2.0`); inject word budgets into user prompt.
- [x] 2c. `lib/engine/wordBudget.ts`: `countPrimaryWords` and `enforceWordBudget` (item caps, word-boundary trim, no dangling conjunctions/prepositions, preserve `**highlight**`).
- [x] 2d. `lib/engine/editor.ts`: implement 6-step fit algorithm (natural dur, proportional shrink to floor, 15% word-budget tighten x2, drop duplicate/longest middle shots logging every drop, +40% extend with idle holds & shortfall log, `<= 7s` cap, fx recompile).
- [x] 2e. Remove `shot.say` / `narration` from all duration and cap calculations (`editor.ts`, `layout.ts`, `quality.ts`); respect `1.03 * T` ceiling in `quality.ts`.
- [x] 2f. `lib/engine/components/structureAndVisual.ts`, `lib/engine/layout.ts`, `lib/engine/editor.ts`, `lib/engine/quality.ts`: proportional staging on `>5s` `compare`/`checklist`/`steps`/`timeline`, scale `fx` timestamps to `<= 0.85 * duration`, re-run `measureLongestStaticRun` after fitting.
- [x] 2g. Update `EngineGenerationReport` (`lib/types.ts`, `reliableGemini.ts`, `services/engine/index.ts`), `SettingsView.tsx` "Last generation report", and `benchmarkTopics.ts` (`LenErr%` column).
- [x] 3. `lib/engine/selfTest.ts`: add offline tests for transition continuity (`onFrameInfo` at 24fps, monotonic `localTime`, `>=60%` ink), length contract (dense `T=15/30/60` x 4 aspects), `enforceWordBudget`, and dropping rule (never hook/CTA), plus verify all suites & build/lint/tsc pass.

## ART 3B — Art Direction Pass
- [x] ART3B-1. Layout families & 3+ variants per kind (`poster`, `numeral-list`, `versus`, `stat-poster`, `color-split`, `card`), card restriction to `ui-demo`/`chart`/`table`/`flow`/controlled grids, editor diversity rules (`0` consecutive same-family, `>=3` families per 8 shots, `>=1` card-free per 3 shots), `quality.ts` compatibility.
- [x] ART3B-2. Palette & looks: add 4 bright/bold looks (`paper-pop`, `indigo-pop`, `mono-bold`, `mint-fresh`) + 3 surface tones + 1-line `mood` description for all 10 looks, prompt injection, `localStorage` non-repeating look selection, `>=4.5` surface contrast check.
- [x] ART3B-3. Type floors & kinetic motion: raise `fontSize` max clamp (`280`), `poster` headlines `>=0.09 S`, `stat-poster` numerals `>=0.2 S`, `**key phrase**` accent pill/underline sweep, `wordByWord` `0.92 -> 1.0` scale-in, `countUp` subtle overshoot, list stagger `0.07-0.10s`, stagger budget (`<=3` simultaneous foreground starts).
- [x] ART3B-4. Background depth: 3-stop gradients, blobs with parallax speed, deterministic grain (skipped in `lowEndMode`), vignette, slow edge-anchored concentric rings / dot-grid motif.
- [x] ART3B-5. Smooth directional transitions: `'accent-wipe'` & `'scale-through'` in `sceneSchema.ts`, `src/lib/renderer.ts`, and `editor.ts` (`0.35-0.5s`, non-repeating, single-entrance continuity).
- [x] ART3B-6. Visual metrics (`benchmark.ts` + `SettingsView.tsx`) & offline self-tests (`selfTest.ts` covering family rules, `>=4/12` card-free on sample, dense/sparse x 4 aspects, `poster`/`stat` type floors, `'accent-wipe'`/`'scale-through'` continuity, all 10 looks) + final compile + lint + `tsc --noEmit`.

## FIX 4 — LLM Reliability, Script Understanding, Render & Content Bugs
- [x] 4-1a. Error classification (`lib/llm/provider.ts`, `lib/llm/geminiProvider.ts`, `services/gemini.ts`): add `LlmOverloadedError` (`500`/`502`/`503`/high demand/overloaded/unavailable); parse Google RetryInfo `retryDelay` & QuotaFailure per-day vs per-minute; `LlmNetworkError` only for real transport/offline errors.
- [x] 4-1b. Model health & smart retry (`services/gemini.ts`): in-memory + `localStorage` cooldowns (2x overloaded -> 10m; 429 per-minute -> Retry-After/20s; 429 per-day -> next day), lite-first backup queue ordering, up to 4 attempts (`[1500, 3000, 6000]`ms) per model on 503/high-demand, 1 Retry-After wait (`<=20s`) on 429 before failover, busy-switch toast, return `attempts`, `waitedMs`, `modelChain`, `usedFallback`.
- [x] 4-1c. `ReportAccumulator` & UI report (`lib/types.ts`, `services/engine/reliableGemini.ts`, `SettingsView.tsx`): log `attemptsPerCall`, `waitedMs`, `modelChain`, `usedFallback`, `factsCoveredPct`.
- [x] 4-1d. Actionable error messages (`services/videoGenerator.ts`, `components/new/NewProjectView.tsx`): overload message (`Google's AI is busy right now. This is not your internet...`), rate-limit message, `Use <liteModel>` one-click retry button, rename `Make a basic version` -> `Basic layout (no AI)`.
- [x] 4-1e. Benchmark updates (`lib/engine/benchmarkTopics.ts`, `components/settings/SettingsView.tsx`): 6s sequential pause between topics, show `modelUsed`, `attempts`, `errorClass`, `usedFallback`, count error categories (`overloadedErrors`, `rateLimitErrors`, `otherErrors`), `ok: true` only when `!usedFallback` and no error.
- [x] 4-2a. Timestamp stripping & duration (`lib/engine/analysis.ts`): strip `[00:25]`, `00:00:25`, line-start timestamps, and `Script N..` headers before word counts; compute `narrationSeconds` (last timestamp or `wordCount / 3.6`); auto script duration `clamp(round(narrationSeconds), 20, 180)`.
- [x] 4-2b. Narration rule & compact brief (`lib/engine/brain/core.ts`, `lib/engine/types.ts`, `lib/sceneSchema.ts`, `lib/engine/salvage.ts`, `services/engine/blueprint.ts`): extract facts/numbers/names into compact `brief` before `beats`/`shots`, pass to sections & store on `SceneMeta`.
- [x] 4-2c. Fact coverage verification (`lib/engine/factCoverage.ts`, `services/engine/index.ts`, `reliableGemini.ts`): normalize Latin/BN/HI digits & proper names, measure `factsCoveredPct`, run 1 batched rewrite in Best mode if `>30%` numbers missing.
- [x] 4-3a. Text fit & zero clipping (`src/lib/renderer.ts`): enforce `Math.min(maxWidthPx, width * 0.88)` across plain & styled text accounting for letterSpacing, shrink font smoothly on unbroken long tokens/numbers (`৪৮,০০০ টাকা`, `৪৮হাজার`) so zero overflow/clipping.
- [x] 4-3b. Highlight pill alignment (`src/lib/renderer.ts`): measure cumulative prefix widths with `ctx.measureText(prefix + seg.text) - ctx.measureText(prefix)` and draw pills in Pass 1 + text in Pass 2 (`<=2px` alignment).
- [x] 4-3c. Content guard dedup & ellipsis ban (`lib/engine/contentGuard.ts`, `lib/engine/wordBudget.ts`, `lib/engine/components/helpers.ts`, `lib/engine/slots.ts`, `lib/engine/fallback.ts`): remove duplicates/placeholders from lists, convert `<2`-item lists to `statement` with hero, eliminate all `"…"` / `"..."` truncation.
- [x] 4-3d. Icon confidence & no-repeat policy (`lib/engine/iconPicker.ts` + callers + `src/lib/renderer.ts`): return `{ name, confidence }`, expand EN/BN keywords (add `camera`), drop `'sparkles'` default, omit icon if `<0.6`, never repeat an icon within 4 consecutive shots.
- [x] 4-3e. Numeral list limits (`lib/engine/components/familyBuilders.ts`, `lib/engine/editor.ts`): enforce `<=3` items and `<=12` words/item at body floor; switch overflow to `versus` or `poster`.
- [x] 4-4. Offline self-tests & verification (`lib/engine/selfTest.ts`): add 8 FIX 4 suites, run full suite in Node + `compile_applet` + `lint_applet` + `npx tsc --noEmit`.

