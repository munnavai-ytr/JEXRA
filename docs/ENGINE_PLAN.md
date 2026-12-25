# JEXRA — Engine Plan

JEXRA is a mobile-first web app that creates videos with AI using the user's own API key (BYOK).

## Product Flow
1. User enters an idea.
2. AI plans the video (outline, beats, timing, narration).
3. The app displays the plan for review.
4. User edits the plan or taps **Generate**.
5. Only after confirmation does the AI build the full video spec (never before).

Because users pay per call with their own key, clarity and output quality per call matter.

## Architecture
- **General core**: one shared engine covering scene graph, camera, timeline, captions, audio, and export.
- **Data-driven packs**: style rules, modules, and planning/director instructions live as data packs. The owner will later add packs through in-app "training" (reference-video analysis stored as validated data).
- **App boundary**: API keys, provider clients, storage, and UI live under `app/`, `components/`, `store/`, `services/`, and `lib/ai/**`.
- **Engine boundary**: `lib/engine/**` stays pure and free of app imports, network calls, browser storage, `process.env`, and `window`. It receives dependencies via injected interfaces so it can later move into its own repo.

## Hard Product Rules
- No on-screen text except voice-synced captions.
- No sound effects.
- Vertical **9:16** first.
- Everything the AI outputs is **validated data, never code**.
- Plain, encrypted-at-rest local BYOK storage; secrets never leave the device except to the user's chosen provider.

## Planned Stages
- **F1** — Keys + provider-agnostic LLM client + model picker *(this task)*
- **F2** — New Project: Idea → Plan (AI plan, editable, saved)
- **F3** — Engine core format (`VideoSpec`, timeline, module registry, validators)
- **F4** — Renderer + preview player (`three.js`) + generic modules
- **F5** — Director (plan → spec, repair loop, Generate)
- **F6** — Voice (upload/TTS), caption timing (speech-to-text), MP4 export
- **F7** — Packs + in-app training → video-type packs
