# JEXRA AI Error Handling & Accuracy

JEXRA calls AI providers directly from the user's browser using the user's own API key (BYOK). This document explains how errors are parsed, classified, retried, logged, and presented calmly.

## Core Rule

Show an error only when it is real, actionable, and accurately described. Transient issues are retried quietly without alarming notices. Never blame the user's key, credits, or provider unless the provider's own response explicitly says so.

## Error Taxonomy (`lib/ai/types.ts`)

| Kind | Typical Source | Retryable? |
| --- | --- | --- |
| `auth` | HTTP 401, generic 403 | No |
| `credits` | HTTP 402, explicit balance/billing limit | No |
| `quota_day` | Daily / per-day quota (`RPD`, `free-models-per-day`) | No |
| `rate` | HTTP 429 per-minute / short `Retry-After` | Yes (≤ 25 s) |
| `overloaded` | HTTP 503, 529, inline overloaded error | Yes (max 3 total) |
| `server` | HTTP 500, 502, 504 | Yes (max 3 total) |
| `timeout` | `ttfb` (120 s), `idle` (40 s), `total` (300 s) | Yes (max 3 total) |
| `network` | Fetch failure (`offline: true` when disconnected) | Yes unless offline |
| `cors` | Cross-origin browser fetch block | No |
| `model` | 404 model missing, 403 region/tier/model restriction | No |
| `context` | Prompt/context window exceeded | No |
| `blocked` | Safety/content policy block (`content_filter`, `SAFETY`) | No |
| `empty` | HTTP 200 with empty/whitespace reply | Yes (max 1 retry) |
| `truncated` | `finish_reason: "length"` (handled via 1 bigger retry) | No in `retry.ts` |
| `unsupported_param` | Rejected optional param (handled silently) | No |
| `parse` | Unreadable JSON / invalid SSE | No |
| `abort` | User canceled request | No |
| `unknown` | Unclassified error | No |

## Provider Parsing & Scrubbing (`lib/ai/errorParse.ts`)

`parseProviderError` handles OpenAI, Gemini (object and array responses including `RetryInfo.retryDelay`, `QuotaFailure.violations[].quotaId`, and `"retry in Ns"`), OpenRouter (`metadata.raw` and `metadata.provider_name`), Anthropic, generic `{ message }` / `{ detail }`, plain text, and HTML pages.

`scrub` removes API keys (`sk-`, `AIza`, `gsk_`, `xai-`, `ghp_`, etc.), `Bearer` / `Authorization` headers, query secrets (`?key=`), emails, HTML tags, and long hex/base64-like tokens before any text is stored, logged, or rendered. Messages are clipped to 300 characters.

## Thinking Models & Silent Fallbacks (`lib/ai/modelTraits.ts`, `lib/ai/client.ts`)

- Thinking models (Gemini 2.5/3/4, o-series, gpt-5, deepseek-reasoner/r1, qwq, `:thinking`) automatically receive output headroom (`min(requested + 8192, 32000)`) and `reasoning_effort: "low"` on supported providers.
- Rejected optional parameters (`reasoning_effort`, `response_format`, `max_tokens` → `max_completion_tokens`) fall back silently and are remembered in memory per `provider + model`.
- On `finish_reason: "length"` with incomplete JSON, the adapter makes **one** larger re-request (doubled, capped at 16,000 before thinking headroom) before returning a calm truncation error.

## Retries & Calm Notices (`lib/ai/retry.ts`, `lib/planLlmAdapter.ts`)

- `withRetry` retries `overloaded`/`server`/`timeout`/`network` (up to 3 total attempts, ±25 % jitter around `1.2s, 3s, 7s`), `empty` (max 1 retry), and `rate` (honors `Retry-After` up to **25 s**; fails immediately if > 25 s). Global wait cap is **90 s**.
- First retry is silent. After > 8 s of waiting, a calm status hint appears: `"Taking longer than usual… (the AI service is busy)"`. For known rate waits, a countdown appears: `"The AI service asked us to wait — continuing in Xs"`.
- Retries never amplify across layers: `director.ts` stops immediately on fatal/outage `LlmError` kinds instead of chaining fallbacks, keeping completed scenes ready to resume.

## Diagnostics Log & Privacy (`lib/ai/callLog.ts`)

- Local ring buffer of the last **30** calls, shown collapsed under **Settings → API Keys → Diagnostics** with **Copy log** and **Clear**.
- Stores only whitelisted metadata (time, provider, model, purpose, status, kind, latency, TTFB, finishReason, token counts, maxTokensSent, scrubbed ≤ 300-char provider message). Keys, prompts, ideas, and replies are never stored.
