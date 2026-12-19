# JEXRA Admin Panel

The Admin Panel is a mobile-first operations console guarded server-side on every mount by Supabase RPC `is_current_user_admin()`. No API keys, prompts, user scripts, or secrets are stored, queried, or displayed here.

## Tabs

1. **Overview** — 8 KPI tiles (users, active users, LLM requests, latency p50/p95, exports, errors, tokens, top failing provider), dismissible error-spike alert banner, 24 h requests-vs-errors mini chart, and top 5 problems (tap to jump to filtered Logs).
2. **AI & Story** — Range selector (`1h · 24h · 7d · 30d`), live status pill, provider filter, totals strip, stacked SVG requests-over-time chart (with table view toggle), Providers table, Top 15 Models, Errors breakdown (`auth` / `credits` / `cors` key problems highlighted), Exports speed/resolution/tier/failure reasons, Creation funnel (`idea → script_ok → review → preview → export_start → export_ok → saved`), and API key event counts.
3. **Logs** — Filters by level, source (`story_llm`, `story_engine`, `story_export`, etc.), provider, error code, date range (`1h` to `all`), UUID, free-text search, and unreviewed-only. Duplicate grouping is ON by default (expands up to 20 rows). Uses cursor pagination (100/page), throttled realtime inserts (`≤1/s`, capped at 300 rows, paused when hidden, `"N new"` pill when scrolled), Copy detail (capped 4 KB), Show similar, bulk mark visible reviewed (confirm dialog, batches of 100), and CSV export (max 1,000 rows, formula-injection escaped).
4. **Users** — Search by display name or UUID, sort chips (`Newest · Most active · Most errors · Last active`), lazy-merged 7 d AI stats from `get_admin_user_ai_stats(168)` (extra columns hide silently if RPC is not set up), expandable row cards with `"View this user's logs"`, and 100-row pagination.
5. **System** — Retention pruning (`7 / 14 / 30 / 90` days with explicit confirm modal), Health checks (Supabase 3 s ping, admin RPC, usage SQL probe, realtime status), and About (`APP_VERSION` and setup SQL reference).

## Data Sources & RPC Contract

All usage analytics come from the owner-installed `jexra_usage_setup.sql`:

- Table: `public.app_usage_events` (realtime INSERT enabled)
- `get_admin_ai_overview(p_hours int default 24)` → aggregated `jsonb` overview (hours clamped 1–720)
- `get_admin_user_ai_stats(p_hours int default 168)` → per-user 7 d AI rollup
- `admin_prune_usage_events(p_days int default 30)` → deletes old usage rows, returns count
- `admin_prune_error_logs(p_days int default 30)` → deletes old error logs, returns count

Existing sources remain unchanged:

- `is_current_user_admin()`
- `get_admin_users_overview()`
- `public.app_error_logs` (with optional `reviewed` boolean column)

## Setup-Needed Fallback

If `jexra_usage_setup.sql` has not been run yet (Postgres/PostgREST codes `42883`, `42P01`, `PGRST202`, `PGRST205`, or HTTP `404`), the panel shows a friendly `"Setup needed — run jexra_usage_setup.sql in Supabase SQL Editor"` card instead of crashing. Overview, Logs, Users, and System continue functioning normally.

## Reading Metrics

- **OK %**: `>=95%` green, `85–94%` amber, `<85%` rose.
- **Error spike**: Recent 3 buckets have `>=8` requests, `>=25%` error rate, and `>=2×` the baseline rate.
- **Avg ms / frame**: Export rendering speed metric useful for comparing weak vs strong devices.
- **Key problems**: Aggregated `auth`, `credits`, and `cors` failures by provider — usually means invalid/expired keys or browser-blocked providers.

## Retention

Use **System → Retention** to prune old rows from `app_usage_events` or `app_error_logs`. Every deletion requires explicit confirmation displaying the exact day threshold.

## Privacy & Security

- Admin tab access is always verified against `is_current_user_admin()` on mount.
- AI & Story stats show only shortened UUIDs (`shortId`) and aggregated counts.
- No API keys, tokens, cookies, prompts, or environment values are ever rendered or exported to CSV.
