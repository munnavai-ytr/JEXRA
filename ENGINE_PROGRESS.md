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
