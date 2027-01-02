# JEXRA Video-type Packs (`lib/packs`)

A **pack** is a small, validated **data** file (`PackV1`) that teaches JEXRA's AI planner and AI Director how to structure and stage a specific type of vertical 9:16 video (for example, *How it works*).

## What a pack is (and is not)
- **Is**: plain-text guidance, preferred defaults (duration, pacing, palette), beat-structure percentages, and an avoid list.
- **Is not**: executable code, new engine modules, custom shaders, or an override to JEXRA's hard rules (9:16 vertical, no on-screen text except voice-synced captions, no sound effects or music).

## Field reference (`PackV1`)
| Field | Type / bound | Purpose |
|---|---|---|
| `v` | `1` | Format version |
| `id` | slug `^[a-z0-9][a-z0-9-]{2,39}$` | Unique pack identifier |
| `rev` | int `>= 1` | Revision bumped on every edit |
| `name` | string `2..40` | Display label |
| `summary` | string `0..140` | Library card subtitle |
| `whenToUse` | string `0..200` | Human description (later used by F7b) |
| `defaults` | `{ durationSec, pacing, palette[] }` | `15\|30\|60\|null`, `slow\|medium\|fast\|null`, `0..5` `#rrggbb` |
| `plan` | `{ guide, structure[] }` | Guide `<= 1200`, `0..8` steps summing to `100%` |
| `director` | `{ guides[], avoid[] }` | `0..3` guides (`<= 1100`), `0..6` avoid items (`2..80`) |

Export files wrap the pack as `{ "jexraPack": 1, "pack": PackV1 }`. Local `origin` (`builtin`, `custom`, `imported`, `trained`) is never exported; imported files are always stored as `imported`.

## How guides reach the AI
- **Planner** (`planVideo` / `revisePlan`): receives `composePlanGuides(pack)` via `packGuides` (max **3 × 1500 chars**), wrapped in `<PACK_GUIDE_n>` data blocks.
- **Director** (`directVideo` / `redoScene`): receives `composeDirectorSections(pack)` via `DirectorOptions.extraPromptSections` (max **4 × 1200 chars**), wrapped in `<EXTRA_GUIDE>`.
- **General** (no pack): passes nothing — prompts are byte-identical to before.

## Snapshot rule
When a user plans a video with a pack selected, JEXRA freezes a validated `PackSnapshot` (`{ id, rev, name, planGuides, directorSections }`) into the draft and project record (`StoredPlanScene.pack` / `StoredVideoScene.pack`). Revising, building, resuming, or redoing a scene always reads the **stored snapshot**, so editing or deleting the pack later never breaks existing projects.

## Security stance
Packs are **untrusted input**. `parsePackFile` enforces a **64 KB** file limit, strict Zod validation (rejects extra keys or smuggled `origin`), and `lintPack`:
- **Blocked (errors)**: `<`, `>`, backticks, code fences, URLs, prompt-injection phrases (*ignore previous*, *system prompt*, *api key*, *jailbreak*, etc.), duplicate roles, or structure shares not summing to `100%`.
- **Warned**: non-negated requests for on-screen text/sound, unknown `fx.*` IDs, monochrome/single-color palettes, or short guides (`< 40` chars).
- Composed guides strip any residual `<` or `>` before entering prompt delimiters.

## Adding a built-in pack
1. Create `lib/packs/builtin/<name>.ts` exporting a `PackV1` and `StoredPack` (`origin: 'builtin'`).
2. Add it to `BUILTIN_PACKS` / `BUILTIN_STORED_PACKS` in `lib/packs/builtinPacks.ts`.
3. Run `bun test tests/builtinPacks.test.mjs` — every built-in must pass schema + lint with **0 errors and 0 warnings**.

## Training a video type (F7b)
Users can create a `trained` pack inside **Settings → Video types → Train a new video type** (or from a finished video's **Save this style as a video type** button on Preview). Training always outputs validated `PackV1` data — never code.

- **How it works**: **Teach** (description + up to 3 optional reference notes + optional finished-video digest) → **Review** (editable draft, AI-learned notes, prompt preview, up to 3 note-based refinements) → **Test** (runs `planVideo` on an editable sample idea and scores fit without saving a project) → **Save** (`origin: 'trained'`).
- **What the AI sees**: untrusted inputs are wrapped in `<UNTRUSTED_*>` tags with angle brackets neutralized, paired with a compact summary of registered engine modules (`<= 2500` chars) and capped at **14,000** total prompt characters (references clip first).
- **What is checked**: strict `PackDraftSchema`, `lintPack` (hard errors block, warnings shown in amber), `findVerbatimCopy` (blocks 8+ consecutive words copied from references/digests without echoing them), plus test scores (`duration ±25%`, pacing vs avg beat length, opening hook, structure shares `±12` pts, no on-screen text).
- **AI call cost**: **1–2 calls** to train or refine (1 draft + at most 1 targeted repair), **1 call** to test.
- **Promoting a trained pack to built-in**: open the pack in Settings → Video types → **Export** JSON, copy its `pack` object into a new file in `lib/packs/builtin/<name>.ts` (`origin: 'builtin'`), register it in `lib/packs/builtinPacks.ts`, and verify with `bun test tests/builtinPacks.test.mjs` (0 errors, 0 warnings).
