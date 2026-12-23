# AI Studio (`lib/shortkit/studio/**`)

E7a adds a pure-engine AI Studio core that turns plain-text descriptions (English, Bangla, or Banglish) into **validated, scored JSON data** for worlds, props, and palettes. The AI never writes code, URLs, or raw 3D geometry.

## Engine Boundary
- Everything in `lib/shortkit/studio/**` is pure TypeScript with **zero** imports from `three`, `app/`, `components/`, `store/`, `lib/ai/`, `lib/film/`, `lib/story/`, or `lib/lab/`, and **zero** usage of `fetch(`, `localStorage`, `indexedDB`, `process.env`, `window.`, `Math.random`, or `Date`.
- External access is injected through two interfaces in `host.ts`:
  - `StudioLlm` (`complete(req): Promise<string>`)
  - `StudioLibrary` (`listWorlds`, `saveWorld`, `listProps`, `saveProp`, `listPalettes`, `savePalette`)
- App-side adapter: `lib/studioLlmAdapter.ts` (`makeStudioLlm`, `mapStudioError`).
- Lab persistence: `lib/lab/studioLibrary.ts` backed by IndexedDB v6 (`palettes` store added in E7a).
- Lab UI: `components/lab/AiStudioPanel.tsx` mounted at `/lab/ai-studio` (owner-gated).

## Modes & Budgets (`STUDIO_LIMITS`)
- **World (`createWorld` / `resolvePlace`)**:
  - Library-first reuse via `meta.placeKey` (**0 LLM calls**).
  - Template matching (`matchTemplates`): Jaccard tags (0.6) + EN/Bangla/Banglish keyword overlap (0.4) + hour bonus.
  - Thresholds (`PLACE_MODE_THRESHOLDS`): `>= 0.70` → `library`, `>= 0.40` → `customise`, `< 0.40` → `compose`.
  - Stages: `plan` (≤ 1 retry, deterministic fallback) → `compose` → `repair` (≤ 2 rounds) → optional `improve` (≤ 1 round, kept only if strictly higher score).
  - Hard caps: ≤ 6 calls/world, ≤ 40,000 chars sent/world, ≤ 60 KB response, ≤ 60 raw nodes, ≤ 40 refs, ≤ 40 patch ops.
  - Auth/credits errors are rethrown; `AbortSignal` cancels immediately; other failures fall back safely to the nearest built-in template.
- **Prop (`createProp`)**: Single call + ≤ 2 repair rounds against `PropDefSchema` + pure bounding-box E4.1 look rules (≥ 6 parts, ≥ 3 shape kinds, ≥ 3 hex colors, depth ratio ≥ 0.25 unless flat item).
- **Palette (`createPalette`)**: Single call + ≤ 2 repair rounds against `PaletteSchema` (17 fields: `id`, `name`, + 15 hex color slots) + harmony checks (≤ 3 large-surface hue families, sat ≤ 0.65, base/ground & trim/base contrast).

## Offline Demo Mode
`STUDIO_WORLD_EXAMPLES` (4 worlds), `STUDIO_PROP_EXAMPLES` (`teapot`, `lantern`), and `STUDIO_PALETTE_EXAMPLE` (`monsoonDusk`) are validated by tests and power the **Demo (offline)** button in `/lab/ai-studio` with zero network calls or API keys.

## Privacy & Safety
- User descriptions are trimmed, capped at 600 chars, stripped of control characters and URLs, and wrapped inside XML-like untrusted-data delimiters.
- Prompts never include API keys, tokens, provider names, or endpoints.
- Prompt text is never stored inside `WorldDef.meta`.
