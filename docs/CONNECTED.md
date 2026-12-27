# JEXRA Connected Services (`lib/connections`)

Client-side service connections for external user-owned accounts. Zero server proxying: the browser calls external APIs directly with credentials encrypted on-device.

## Architecture
- `lib/connections/registry.ts` — Provider catalog (`elevenlabs`). Adding another provider later adds one registry entry + provider adapter.
- `lib/connections/config.ts` — Public endpoints, OAuth diagnostic callback/CIMD URLs, and script character cap (`3000`).
- `lib/connections/redirect.ts` — Internal redirect sanitizer (`sanitizeReturnPath`) and `/settings?connect=...&return=...` / `/new?resume=1` link builders.
- `lib/connections/useConnectionsStore.ts` — Non-secret metadata persisted in `localStorage` (`jexra-connections-meta-v1`): connection status, `last4`, verification timestamp, last scrubbed error, cached models/voices, and sticky per-language voice choices.

## Secret Vault Isolation
- Credentials live strictly in a dedicated AES-GCM encrypted IndexedDB vault (`jexra-connections-vault-v1`) under key `connections:elevenlabs`.
- Reuses WebCrypto key-wrapping primitives from `lib/ai/keyVault.ts` without touching `lib/ai/**` or AI text-provider vaults.
- Plaintext API keys are never written to Zustand/localStorage, query strings, error logs, or analytics.

## ElevenLabs Integration
- **Validation (`validateElevenLabsKey`)**: Read-only `GET /v1/models` and `GET /v2/voices?page_size=100` (paginated) with `xi-api-key`. Never consumes TTS credits during connect or test.
- **Language & Model Selection (`language.ts`, `models.ts`)**: Unicode script detection overrides Latin hints (`bn`, `hi`, `ar`, `ja`, `ko`, `zh`, `ta`, `te`, `th`). Picks the best live model supporting `can_do_text_to_speech` and the target language; Bengali (`bn`) strictly requires Eleven v3/v4.
- **Generation (`api.ts`)**: `POST /v1/text-to-speech/{voice_id}/with-timestamps?output_format=mp3_44100_128`. Automatic retries are disabled on TTS `POST` to prevent double-billing. Speed (`voice_settings.speed`) is attached only when supported (`eleven_v3` omits it).
- **Local Cache (`aiVoiceCache.ts`)**: IndexedDB cache (`jexra-ai-voice-cache-v1`, max 16 entries) keyed by `(projectId, script, voiceId, modelId, languageCode, speed)` stores audio Blob + raw alignment so duplicate generations cost zero credits.
- **Error Classification (`errors.ts`)**: Scrubs secrets via `scrub()` and classifies `auth`, `missing_permission`, `quota` (with remaining/needed counts), `plan_required`, `rate`, `too_long`, `server`, `network`, and `cors`.

## Hidden OAuth Diagnostic (`/lab/eleven-oauth`)
- Admin-only diagnostic checking whether ElevenLabs hosted MCP OAuth + PKCE + CIMD (`public/oauth/jexra-client.json`, `/oauth/callback`) works from browser origins.
- OAuth tokens stay strictly in React memory for the diagnostic test and are not wired into the user-facing Connected flow.
- **`/oauth/callback` stays ungated and self-contained**: ElevenLabs' full-page OAuth redirect can reset in-memory admin session state, which previously looped `/oauth/callback -> /lab/eleven-oauth -> Home` before Steps 4–6 could run. `/oauth/callback` immediately strips query parameters (`history.replaceState`), validates PKCE `state`, completes Step 4 (token exchange) and Step 5 (MCP `initialize` + `tools/list` and REST `/v1/models`) in React memory, merges stored Steps 1–2 when available, persists only the scrubbed report for `/lab/eleven-oauth`, and offers an optional confirmed Step 6 TTS check without auto-redirecting.

### Why `sessionStorage` was replaced (`lib/connections/oauthStash.ts`)
- On Android Chrome, an installed standalone PWA (`display: standalone`) can open the external ElevenLabs consent screen and `/oauth/callback` in a different browsing context/tab where `window.sessionStorage` is empty, causing PKCE state to vanish on return.
- Before redirecting to authorize, `saveOAuthStash` writes only allowlisted fields (never auth codes or tokens) to three stores in priority order:
  1. `localStorage` (`jexra_oauth_stash_<state>` + pointer `jexra_oauth_stash_last`, includes scrubbed Steps 1–2 and config)
  2. `sessionStorage` (same payload as a fallback)
  3. Compact base64url cookie `jexra_oauth_stash` (`Path=/oauth; Max-Age=600; SameSite=Lax; Secure`, `< 1 KB`, `{ state, codeVerifier, exp }` only)
- Read order on `/oauth/callback` is `localStorage` → `sessionStorage` → cookie, using constant-time `state` comparison. If only the cookie survives, `token_endpoint` is rediscovered via Steps 1–2 metadata before token exchange.
- **TTL & single-use**: PKCE stash expires after **10 minutes**, stale entries are pruned, and `clearOAuthStash` wipes all three stores immediately once verified (single-use). Scrubbed diagnostic reports are stored separately for **30 minutes** (`jexra_oauth_diag_report`).
