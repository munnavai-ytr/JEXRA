# JEXRA Story Video Flow (`story-v1`)

This document describes the user-facing Story Video create flow mounted at `/new` (and opened for saved story projects at `/new?project=<id>`).

## End-to-End Flow

```
  [1. Idea]
     │  (idea 10–500 chars, 15/20/30s, EN/বাংলা, place, optional notes)
     │  └─ "Try a sample story" ──────────────────────────┐
     ▼                                                    │
  [2. Script]                                             │
     │  Calls the selected AI provider with local key     │
     │  (validate → normalize → compile ShortSpec)        │
     │  Error? Retry / Switch model / Switch key / Sample │
     ▼                                                    ▼
  [3. Review]  ◄─────────────────────────── Opened from /profile (?project=<id>)
     │  Edit title, compatible place, time of day, lines
     │  Live CAM OK/Warn check + speaking-pace warnings
     │  Also surfaces V2.1 notes (pacing, overlap, focus)
     │  Save draft | Regenerate | Change idea
     ▼
  [4. Preview & Export]
     │  Poster card (never auto-starts WebGL)
     │  Play / Pause / Restart / Seek / Reset engine
     │  Export MP4: 360p / 540p / 720p (gentle ON default)
     │  Full story export or Quick test (2 s)
     ▼
  [5. Done]
        Play local MP4, Download jexra-<slug>.mp4, Share
        Make another | Go to my projects | Back to review
```

## Project `scene` JSON Format

Story projects use the existing `projects` table / local mirror without any schema change.

```json
{
  "engine": "story-v1",
  "version": 1,
  "spec": { "...": "validated ShortSpec v1" },
  "prompt": {
    "idea": "string",
    "seconds": 20,
    "language": "en | bn",
    "preferredSetId": "auto | <setId>",
    "note": "optional string (dropped first if serialized scene >= 100 KB)"
  },
  "llmProvider": "optional provider id (e.g. gemini, openai, openrouter)",
  "llmModel": "optional model id",
  "video": {
    "exportedAt": "ISO timestamp",
    "width": 360,
    "height": 640,
    "frames": 600,
    "fps": 30,
    "sizeBytes": 1234567,
    "resId": "360p | 540p | 720p"
  }
}
```

- `title` stores `spec.title`.
- `mode` is `'idea'`.
- `aspect` is `'9:16'`.
- `duration` is `"${spec.seconds}s"`.
- `model` is `llmModel || null`.
- `status` is `'draft'` before export, `'ready'` after a full-story MP4 export succeeds (never promoted to `'ready'` by a 2 s quick test).
- API keys are **never** stored in `scene`, project rows, URLs, logs, errors, toasts, or Supabase. Keys live encrypted on the device via `lib/ai/keyVault.ts` (see `docs/API_KEYS.md`). Lab pages (`/studio-test`) keep using `lib/shortkit/llm/keyStore.ts`.
- Serialized `scene` size guard: strictly `< 100 KB` (`prompt.note` is dropped first if over budget; still over throws an error before saving).
- Duplicating a `story-v1` project resets `status` to `'draft'` and strips `scene.video`.

## Where MP4 Files Live

- Exported MP4 blobs are stored **on the user's device only** in a separate IndexedDB database:
  - Database: `jexra-story-videos` (version `1`)
  - Object store: `videos` (`keyPath: 'projectId'`)
  - Record shape: `{ projectId, blob, mime, width, height, frames, fps, sizeBytes, resId, exportedAt }`
- When a local-only project ID is replaced by a server UUID during `saveProjectWithLocalMirror`, `migrateStoryVideoId(localId, saved.id)` moves the MP4 entry automatically (fail-soft).
- When a project is deleted via `deleteUserProject`, `deleteStoryVideo(projectId)` removes its local MP4 entry (fail-soft).
- The `videos` IndexedDB is completely separate from the `shortkit` engine export job DB.
- If a project has `scene.video` metadata synced from another device (or after clearing browser storage) without a matching local MP4 blob, Review and Done show a calm notice that the video is not stored on this device and invite re-export.

## Limits

- Idea text: 10–500 characters.
- Optional notes: up to 160 characters.
- Duration options: 15s, 20s, 30s.
- Language options: English (`en`) or Bengali (`bn`).
- Title & spoken line lengths: enforced from `LIMITS` in `lib/shortkit/spec/schema.ts`.
- Serialized `scene` payload: `< 100 KB`.
- Export resolutions: `360p`, `540p`, `720p` only (`1080p` is intentionally excluded).

## Phone Safety Rules

- Preview **never** auto-starts on mount; user taps **Load preview**.
- Maximum **1** live WebGL context (`contextRegistry` + `teardownPreview` before export or reload).
- Idle preview stops after **90 s**.
- Playback auto-pauses after **20 s** continuous playback.
- Preview pauses on `visibilitychange` (hidden), `pagehide`, and `freeze`.
- `createSafetyGuard` + `checkResourceBudget` polling every 1 s while active.
- Handles `webglcontextlost` gracefully with **Reset engine**.
- Disposes scenes and calls `releaseAllCharacterCaches()` on teardown/unmount.
- Sets `skyRes.v = '1k'` during preview and export.
- Gentle export mode is **ON** by default, with `segmentFrames: 60`, cooling pauses, hot-pause modal, and cancel support.
- All user-visible diagnostics reuse `StudioDiagnosticsPanel` and `diagLog`.
- Note: Cross-reload "Resume unfinished video" banner is intentionally omitted in Step 4 because `ActiveJobRecord` does not fingerprint edited dialogue lines.

## Opening Saved Projects

- In `/profile`, `ProjectCard` labels `story-v1` projects as **Story**.
- Tapping a `story-v1` project navigates to `/new?project=<id>`.
- `StoryWizard` reads the project from the Zustand store first, falling back to `fetchAndMergeUserProjects(user.id)` if not yet cached.
- Non-story projects keep the existing info toast.

## LLM Error → User Message & Action Mapping

All errors pass through `mapLlmErrorToMessage` in `lib/story/errors.ts` and redact any API key before returning. `withRetry` in `lib/shortkit/llm/resilience.ts` retries only `rate`, `server`, `network`, and `timeout` up to 2 times with jittered backoff (`Retry-After` or `2s → 5s`, ±20%, capped at `30s`).

| Error kind | Title | User message | Retry / Action |
| --- | --- | --- | --- |
| `auth` | Key was rejected | `<Provider>` rejected your API key — check your key and try again. | No auto-retry · Change key |
| `credits` | Not enough credits | Not enough `<Provider>` credits or quota — switch model, switch API key, or add credits. | No auto-retry · Fallback models + other saved keys |
| `rate` | Rate limited | `<Provider>` is busy right now — wait a moment, try another model, or switch API key. | Auto-retry (2×) · Cooldown countdown · Fallback models + other saved keys |
| `cors` | Blocked by browser | `<Provider>` doesn't allow direct use from a browser. Use OpenRouter, Gemini or Groq instead. | No auto-retry · Switch provider / key |
| `model` | Model not available | Model not available on `<Provider>` — choose another model. | No auto-retry · Fallback models + other saved keys |
| `network` | Connection problem | Could not reach `<Provider>`. Check your internet connection and try again. | Auto-retry (2×) · Offline banner blocks call |
| `timeout` | Took too long | `<Provider>` timed out before finishing. Try again or pick a faster model. | Auto-retry (2×) · Change model |
| `server` | Service busy | `<Provider>` is temporarily busy. Please try again in a moment. | Auto-retry (2×) for HTTP `408/425/500/502/503/504/529` |
| `truncated` | Stopped early | The model stopped early — try again or pick a different model. | No auto-retry · Retry / Change model |
| `parse` | Script format issue | The model returned an incomplete script. Try again or switch to another model. | No auto-retry · Retry / Change model |
| `empty` | Empty response | The model sent back nothing. Try again or pick another model. | No auto-retry · Retry / Change model |
| `abort` | Cancelled | Script writing was cancelled. | No auto-retry · Ignored by telemetry |
| `unknown` | Could not write script | Something went wrong while writing your script. Please try again. (or redacted detail) | No auto-retry · Retry / Sample |

## V3 Resilience: Device Tiers & Perf History

Device tiers are computed purely in `lib/story/deviceTier.ts` (`detectTier` + `settingsForTier`).

| Tier | Hardware rule | Default export | Gentle | Preview scale | Shadow | Max res |
| --- | --- | --- | --- | --- | --- | --- |
| `low` | `lowEndMode` or `deviceMemory <= 3` or `hardwareConcurrency <= 4` | `360p` | ON | `0.4` | `1024` | `540p` |
| `mid` | Everything else (including unknown `deviceMemory`) | `540p` | ON | `0.5` | `2048` | `720p` |
| `high` | `deviceMemory >= 8` and `hardwareConcurrency >= 8` | `720p` | OFF | `0.5` | `2048` | `720p` |

- **History adjustment**: most recent `context_lost` / `budget` / `interrupted` demotes 1 tier; 2 consecutive clean exports promote at most 1 tier (capped at `mid` unless hardware is `high`).
- **Perf history** (`jexra.story.perf.v1` in `localStorage`, max 12 entries):
  - `{ ts, resId, frames, msPerFrame, ok, reason? }`
  - Used to show median-based ETA hints (`"Usually ~N s / ~M min on this device"`).
- **Fallback ladder** (`nextLighterSetting`): `720p → 540p → 360p`, always turning **Gentle** ON. At `360p + Gentle`, the UI shows a calm struggle message pointing to closing other tabs, cooling down, and **Diagnostics → Copy diagnostics**.

## V3 Resilience: Draft Safety, Storage Care & Crash Recovery

- **In-progress draft** (`jexra.story.draft.v1` in `sessionStorage`, debounced 400 ms): persists wizard step, idea, language, length, place, hour, model, note, and current spec. **Never** stores the OpenRouter API key. Cleared on successful save, **Start over**, or **Make another**.
- **Storage care** (`lib/story/storage.ts`, `components/new/VideosSheet.tsx`):
  - Pre-export non-blocking warning when `quota - usage < 2.5 × estimatedSizeBytes`.
  - **Videos on this device** sheet reads metadata via an IndexedDB cursor (`listStoryVideos()`) without loading MP4 blobs into memory; supports Download and Delete (with confirmation).
  - Cleanup hint shows when local videos exceed **300 MB** or **5 videos**.
  - Silent one-time `navigator.storage.persist?.()` request after the first successful save (`jexra.story.persistRequested.v1`).
- **Crash containment**: `StoryErrorBoundary` isolates Step 4 / `StoryStage` render crashes with **Reset engine** and **Back to script** actions. `useStoryEngine` also listens for unhandled promise rejections while active.
- **Interrupted-export recovery**: On wizard mount, `readInterruptedJob()` checks for a stale `export` heartbeat in `jexra.job`. If found, logs `EXPORT_INTERRUPTED` once, records `reason: 'interrupted'` in perf history, clears the heartbeat, and shows a dismissible **"Your last export didn't finish"** card offering the next lighter setting.

## V3 Telemetry Catalogue (`app_error_logs`)

`lib/story/telemetry.ts` sends fire-and-forget events under 3 Admin Log sources: `story_llm`, `story_engine`, and `story_export` (filterable in Admin Panel → Logs).

- **Limits**: max **20 events/session**, **60 s duplicate `(source, code)` suppression** (emits a single `info` `"suppressed N duplicates"` summary after the window), **no-op when offline**, string clamp **200 chars**.
- **Codes**: `LLM_FAILED`, `LLM_RETRY`, `LLM_REPAIR_USED`, `CORS_BLOCKED`, `KEY_TEST_FAILED`, `ENGINE_START_FAILED`, `ENGINE_WATCHDOG`, `CONTEXT_LOST`, `BUDGET_EXCEEDED`, `HEAT_BLOCKED` (once/session), `EXPORT_FAILED`, `EXPORT_CANCELLED`, `EXPORT_INTERRUPTED`, `EXPORT_OK`, `STORAGE_QUOTA`, `UI_CRASH`.
- **Allowed detail keys (strict whitelist)**: `provider`, `model`, `status`, `kind`, `attempts`, `ms`, `setId`, `frames`, `resId`, `tier`, `heat`, `textures`, `geometries`, `segment`, `retryAfterSec`.
- **NEVER logged**: API keys of any provider (`AIza`, `sk-or-v1-`, `sk-ant-`, `sk-`, `gsk_`, `xai-`, `pplx-`, `hf_`, `csk-`, `fw_`, `nvapi-`, `Bearer`, redacted globally as `[REDACTED_KEY]`), custom base URLs, key labels, story idea text, spoken dialogue lines, ShortSpec JSON, React `componentStack`, or video file contents.

