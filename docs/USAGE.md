# JEXRA Usage Ledger & Anonymous Analytics Contract (`lib/ai/usage/`)

This document defines the local usage ledger (**Settings → AI → API Keys → Analytics**) and the anonymous usage sharing contract consumed by the Admin Panel (`public.app_usage_events`, provisioned separately by the owner in Supabase).

## Honest "Real-Time" Model

1. **Local ledger (instant for all providers)**: Every `chat`, `listModels` (network fetches only), and `test` call through `createChatClient` writes to IndexedDB (`jexra-ai-usage` v1) with a 300-event memory ring buffer and live React subscription throttled to 500 ms (paused when the tab is hidden).
2. **Live provider balance checks (OpenRouter & DeepSeek only)**:
   - OpenRouter: `GET {baseUrl}/key` polled every **30 s** (minimal `Authorization: Bearer` header).
   - DeepSeek: `GET https://api.deepseek.com/user/balance` (origin `/user/balance`) polled every **60 s**.
   - Polling staggers keys, backs off exponentially (`×2`, max 5 min), pauses when hidden/offline/inactive/auto-refresh off, and keeps results in memory only.
3. **All other providers**: Gemini, OpenAI, Anthropic, Groq, Mistral, xAI, etc. do not expose usage/balance to a normal API key. The UI shows local ledger counts plus an **Open provider dashboard** link (`dashboardUrl` falling back to `keyUrl`).

## Local Storage (`jexra-ai-usage` v1)

- `events` store (`autoIncrement: true, keyPath: 'id'`), indexes: `ts`, `keyId_ts`.
- `rollups` store (`keyPath: ['bucket', 'keyId', 'model']`), index: `bucket`.
- Retention (pruned on startup and every 200 writes):
  - Raw events: **≤ 1,500 rows**, **≤ 30 days**.
  - Hourly rollups: **≤ 180 days**.
- Fail-soft: falls back cleanly to in-memory storage if IndexedDB is blocked or over quota.
- Pricing (`estimateCostUsd`): uses **only** cached provider pricing (`priceIn` / `priceOut` USD per 1M tokens) or `:free` models (`0`). Never invents prices; shows `—` when unknown.

## CSV Export

Filename: `jexra-api-usage-<range>.csv`.

Columns (strictly no `keyId`, label, secret, URL, or text):
`time_iso,provider,model,op,ok,kind,status,ms,tokens_in,tokens_out,attempt,finish,est_cost_usd`

All string cells starting with `=`, `+`, `-`, `@`, `\t`, or `\r` are prefixed with `'` to prevent spreadsheet formula injection.

## Anonymous Usage Sharing Contract (`public.app_usage_events`)

Controlled by **Settings → Data & Storage → Share anonymous usage** (`localStorage` key `jexra.usage.share.v1`, default ON; `'0'` immediately clears the in-memory buffer and retry queue `jexra.usage.queue.v1`).

| Field | Type | Notes |
| --- | --- | --- |
| `event_type` | `'llm' \| 'funnel' \| 'export' \| 'key'` | Event category |
| `provider` | `string` | Catalog ID or `'app'`; forced `'custom'` for custom endpoints |
| `model` | `string` | Model ID; forced `'custom'` for custom endpoints |
| `ok` | `boolean \| null` | Success flag |
| `error_kind` | `string \| null` | Whitelisted `LlmErrorKind` or failure reason |
| `http_status` | `number \| null` | Clamped 100–599 |
| `latency_ms` | `number \| null` | Clamped 0–600,000 ms (exports up to 3,600,000) |
| `tokens_in` / `tokens_out` | `number \| null` | Clamped 0–10,000,000 |
| `funnel_step` | `string \| null` | `idea`, `script_ok`, `review`, `preview`, `export_start`, `export_ok`, `saved` (deduped per session/project) |
| `meta` | `jsonb \| null` | Strictly whitelisted scalars: `res_id`, `tier`, `set_id`, `reason`, `action`, `attempt`, `duration_id` |
| `app_version` | `string` | From `APP_VERSION` |
| `created_at` | `timestamptz` (ISO) | Client timestamp |

### Guardrails

- **Requires signed-in user** (`useAppStore.getState().user?.id`). Signed-out users never queue or send events.
- **Batched flush**: 20 events, 15 s timer, or `pagehide` / `visibilitychange:hidden`.
- **Retry queue**: `jexra.usage.queue.v1`, capped at 100 events.
- **Daily cap**: 300 events per UTC day (`jexra.usage.daily.v1`).
- **Missing table handling**: PostgREST error `42P01`, `PGRST205`, or HTTP `404` disables sending silently for the current session.
- **Never sent**: API keys, `keyId`, key labels, custom base URLs, custom model names, prompts, dialogue, ShortSpec JSON, or responses.
