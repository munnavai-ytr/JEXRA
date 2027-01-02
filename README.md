# JEXRA

JEXRA is a mobile-first AI video studio powered by your own AI API key (BYOK).

## Flow
1. Enter a video idea in any language.
2. AI creates a structured, editable plan (beats, narration, visuals, timing).
3. Review, edit, or ask AI to revise the plan.
4. Confirm the plan to save it (video rendering arrives in upcoming stages).

## Architecture
- `app/`, `components/`, `store/`, `services/`: Next.js 15 App Router UI, Supabase sync, and client state.
- `lib/ai/`: Provider-agnostic OpenAI-compatible LLM client, AES-GCM-256 IndexedDB key vault, usage ledger, and model cache.
- `lib/engine/`: Pure, portable video-engine boundary (no app imports, network calls, storage, `window`, or `process.env`).
- `docs/ENGINE_PLAN.md`: Product rules and stage roadmap (`F1`–`F7`).

## Getting Started
```bash
npm install
npm run dev
```

Copy `.env.example` to `.env.local` if you want optional Supabase sync for accounts and project history:
- `VITE_SUPABASE_URL`
- `VITE_SUPABASE_ANON_KEY`
- `GEMINI_API_KEY` (optional server-side key; BYOK keys are entered in **Settings → API Keys** and stay encrypted on-device)

Never commit real API keys or `.env.local`.

## Checks
```bash
npx tsc --noEmit
bun test tests/*.test.mjs
npm run lint
npm run build
```
