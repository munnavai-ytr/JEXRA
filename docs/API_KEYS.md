# JEXRA Multi-Provider API Keys (`lib/ai/`)

JEXRA supports Bring-Your-Own-Key (BYOK) across 18 built-in AI providers plus any custom OpenAI-compatible or Anthropic-style endpoint. Users manage keys in **Settings → AI → API Keys** and choose an **API** and **Model** directly on **New Project** (`/new`).

## Architecture

- `lib/ai/types.ts` — Shared types (`Protocol`, `ProviderDef`, `SavedKey`, `ModelInfo`, `ChatOpts`, `TestResult`, `ChatClient`).
- `lib/ai/providers.ts` — Catalog of 19 entries (18 providers + `custom`) with English and Bangla search aliases, key setup steps, free-tier flags, `browserDirect` hints, and `catalogSearch` (exact > word > prefix > word-prefix > substring > Levenshtein≤1 fuzzy matching).
- `lib/ai/urlTools.ts` — `normalizeBaseUrl`, `joinUrl`, `isLocalhost`, `extractOrigin`. Automatically adds `https://`, strips `/chat/completions`, `/messages`, `/models`, query strings, hashes, quotes, and zero-width characters, and restricts `http://` to localhost.
- `lib/ai/models.ts` — Normalizes OpenAI, OpenRouter, Gemini (`models/` stripped), Anthropic, and static fallback payloads; detects free/fast/reasoning/chat models; caches up to 400 models per key for 6 hours (`jexra.ai.models.v1:<keyId>`); stores favorites per provider (`jexra.ai.fav.v1`).
- `lib/ai/adapters/shared.ts` — Secret redaction, `Retry-After` / `x-ratelimit-*` parsing, billing-vs-rate detection, per-session quirk flags, timeout helper, and `no-cors` probe CORS detection.
- `lib/ai/adapters/openaiCompat.ts` — Minimal-header OpenAI-compatible adapter (`Authorization` + `Content-Type`; `X-Title` / `HTTP-Referer` only for OpenRouter) with per-session quirk fallbacks (`max_completion_tokens`, omitting `temperature`, omitting `response_format`, shrinking `maxTokens` on 413/too-large).
- `lib/ai/adapters/anthropic.ts` — Anthropic Messages API adapter (`x-api-key`, `anthropic-version: 2023-06-01`, `anthropic-dangerous-direct-browser-access: true`), system prompt split, and text-block joining.
- `lib/ai/client.ts` — `createChatClient(savedKey, secret)` implementing `chat`, `listModels`, and two-step `test`.
- `lib/ai/keyVault.ts` — `KeyBackend` interface + `LocalKeyBackend` (WebCrypto non-extractable AES-GCM 256 in IndexedDB `jexra-ai-keys`), session-only fallback, `cleanKeyInput`, `checkKeyPrefix`, `removeAll`, and silent read-only migration from legacy OpenRouter `keyStore.ts`.
- `lib/ai/useAiStore.ts` — Separate Zustand store persisting **only** `{ activeKeyId, lastModelId }` in `localStorage` (`jexra.ai.active.v1`). Never holds plaintext secrets in persisted state.

Lab pages (`/studio-test` and `/studio-test/script`) continue using `lib/shortkit/llm/keyStore.ts` and `lib/shortkit/llm/openrouter.ts` untouched.

## Adding a Provider

Add one entry to `PROVIDERS` in `lib/ai/providers.ts` with:

1. Unique `id`, `name`, 1–2 char `short`, hex `color` (rendered via colored letter avatar, no trademark logos).
2. English + Bangla `aliases` for search.
3. `protocol` (`'openai'` or `'anthropic'`), `baseUrl`, `modelsPath` (`null` if no `/models` API — provide `staticModels`), and `keyUrl`.
4. Bilingual `keySteps` and optional `keyPrefixes`, `recommended` regexes, `freeTier`, and `browserDirect` hint.

The Settings search UI, popular chips, model picker, error messages, and telemetry provider whitelist pick it up automatically.

## Encryption & Honest Security Limits

- Remembered keys are encrypted with a **non-extractable** AES-GCM 256 `CryptoKey` stored in IndexedDB (`jexra-ai-keys` → `crypto` object store). Each key uses a fresh 12-byte IV and is stored in the `keys` object store.
- **Session-only keys** (`remember: false`) are kept only in memory and `sessionStorage` (`jexra.ai.session.<id>`). After closing the tab, the metadata remains with a **"Key needed"** badge so users can re-enter the secret without losing their label or URL.
- **Honest limit**: Browser-side encryption protects against casual inspection of `localStorage` and accidental plaintext dumps, **not** against malware or XSS running inside the same browser origin. If a browser disables IndexedDB or WebCrypto (certain private-browsing modes), `LocalKeyBackend` degrades cleanly to session-only storage and displays a warning banner.

## CORS & Future Server Mode

Some providers (for example NVIDIA NIM) block direct browser `fetch()` requests with CORS. When `fetch()` throws a `TypeError` while online, `detectCorsOrNetwork` sends a lightweight `GET` `no-cors` probe to the provider's origin (4 s timeout):

- If the probe resolves, JEXRA classifies the failure as **`cors`** (non-retryable) and suggests OpenRouter, Gemini, or Groq.
- If the probe rejects, JEXRA classifies it as **`network`** (retryable).

`KeyBackend` and `ChatClient` are clean interfaces so a future optional Server mode proxy can be swapped in without changing the UI.

## Error → Action Table

| Error kind | Retry? | Save anyway in AddKeyFlow? | User action |
| --- | --- | --- | --- |
| `auth` | No | **Never** | Check/edit key or choose another provider |
| `credits` | No | No | Switch model, switch API key, or add credits |
| `rate` | Yes (2×) | Yes (unverified) | Wait cooldown, try fallback model, or switch key |
| `cors` | No | Yes (unverified) | Use OpenRouter, Gemini, or Groq instead |
| `model` | No | No | Pick another model or type a model ID |
| `network` | Yes (2×) | Yes (unverified) | Check internet / retry |
| `timeout` | Yes (≤1×, if no bytes) | No | Retry or pick a faster model |
| `server` | Yes (2×) | Yes (unverified) | Wait briefly and retry |
| `truncated` / `parse` / `empty` | No | No | Retry or pick another model |
| `abort` | No | No | Cancelled by user |

## Telemetry & Privacy Rules

- `lib/story/telemetry.ts` allows only whitelisted fields including `provider` (provider ID, e.g. `gemini`, `groq`, `custom`) and `model`.
- New codes: `CORS_BLOCKED` (`warn`) and `KEY_TEST_FAILED` (`info`).
- **Never sent or persisted outside the user's device**: API keys, custom provider URLs, user key labels, story ideas, dialogue lines, or ShortSpec JSON.
- Keys are **never** placed in query strings (`?key=` is forbidden).
- `lib/logging/errorLogger.ts`, `lib/story/telemetry.ts`, and `lib/ai/adapters/shared.ts` redact `AIza`, `sk-or-v1-`, `sk-ant-`, `sk-`, `gsk_`, `xai-`, `pplx-`, `hf_`, `csk-`, `fw_`, `nvapi-`, and `Bearer` tokens.

## Phone Test Checklist

1. Settings → AI → API Keys: add a **Google Gemini** key, verify green **Verified** badge.
2. Add an **OpenRouter** key, confirm **Free** filter chip appears in **Models**.
3. Tap **Add key**, search `"chatgpt"`, confirm **OpenAI (ChatGPT)** is first.
4. Choose **Custom / Other**, paste a URL ending with `/chat/completions`, verify live cleanup removes the suffix.
5. Paste an intentionally wrong key, verify `Test & Save` shows auth error and **never** shows **Save anyway**.
6. Add a key with **Remember on this device** unchecked, close & reopen the tab, verify **"Key needed"** appears and prompts re-entry.
7. On `/new`, switch between saved keys using the **API** row and pick models using the **Model** row.
8. Generate a story with each key; verify `llmProvider` and `llmModel` save without any key.
9. Delete a key (and test **Remove all keys** confirmation).
10. Trigger a failure while signed in and check Admin Panel → Logs shows `provider` (and no key/label/URL).

## Streaming & timeouts

Story generation streams responses over Server-Sent Events (SSE) by default (`stream: true`, `maxTokens: 12000`) on both OpenAI-compatible and Anthropic adapters (`lib/ai/adapters/sse.ts`). Key **Test** probes and 8-token checks stay non-streaming (`stream: false`, 25 s timeout).

- **Reasoning/thinking filtering**: `delta.reasoning`, `delta.reasoning_content`, `reasoning_details` (OpenAI-compatible) and `thinking_delta` / `signature_delta` (Anthropic) are ignored and never placed into `content`, progress UI, or telemetry.
- **Dual timeouts (`withStreamTimeouts`)**:
  - **First-byte silence**: **150 s** before any chunk/comment/ping arrives (big reasoning models are often quiet initially).
  - **Idle silence**: **60 s** after the first byte arrives; reset on every chunk, SSE comment (`: keep-alive`), or Anthropic `ping`.
  - **Total cap**: **360 s** (6 min) for streaming, **120 s** for non-streaming.
  - User **Cancel** always aborts the reader immediately and classifies as `abort` (never `timeout`).
- **Automatic fallbacks**:
  - If a provider rejects `stream_options` (400/422), JEXRA retries once without it and remembers the quirk per session.
  - If a provider rejects `stream` (400/422), returns non-SSE JSON, or `response.body` is unavailable, JEXRA falls back to normal JSON parsing and remembers `disableStream` when rejected.
  - Token-limit errors step down gracefully (`12000 → 8000 → 3500`).
- **Retry rules**: `timeout` is retried **at most once** and only when zero streamed bytes arrived (dead connection). Timeouts mid-stream or at the total cap show the error immediately without looping repairs or retries.

## Analytics & usage sharing

**Settings → AI → API Keys** includes a **Keys | Analytics** segmented control (remembered in `sessionStorage`). Every request made on the device is recorded instantly in the local IndexedDB ledger (`jexra-ai-usage`), with hourly rollups shown as a `24 h: N requests · M % ok` line on each key card. Live credit/balance polling runs only for **OpenRouter** (`GET {baseUrl}/key`, 30 s) and **DeepSeek** (`GET https://api.deepseek.com/user/balance`, 60 s); other providers display an **Open provider dashboard** link. Anonymous aggregate usage sharing (no keys, labels, URLs, prompts, or story text) can be turned off under **Settings → Data & Storage → Share anonymous usage**. See `docs/USAGE.md` for retention, CSV export, and the `public.app_usage_events` contract.
