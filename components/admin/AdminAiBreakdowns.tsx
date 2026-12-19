'use client';

import { useState } from 'react';
import { ChevronDown, ChevronUp, ExternalLink, Film, Filter, KeyRound, ShieldAlert, TrendingUp } from 'lucide-react';
import {
  type AiErrorRow,
  type AiExportsSummary,
  type AiKeyEventRow,
  type AiModelRow,
  type AiProviderRow,
  ERROR_KIND_MEANING,
  computeFunnelMetrics,
} from '@/lib/admin/aiStats';
import { fmtCompact, fmtMs, fmtPct, successRate } from '@/lib/admin/format';
import type { LogJumpPreset } from './AdminOverviewTab';

function rateColor(pct: number): string {
  if (pct >= 95) return 'text-emerald-600 dark:text-emerald-400';
  if (pct >= 85) return 'text-amber-600 dark:text-amber-400';
  return 'text-rose-500 dark:text-rose-400';
}

export function AccordionCard({
  title,
  subtitle,
  icon,
  defaultOpen = true,
  children,
}: {
  title: string;
  subtitle?: string;
  icon?: React.ReactNode;
  defaultOpen?: boolean;
  children: React.ReactNode;
}) {
  const [open, setOpen] = useState(defaultOpen);
  return (
    <section className="rounded-[18px] bg-[var(--jx-surface)] border border-[var(--jx-border)] overflow-hidden">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        className="w-full min-h-[48px] px-4 py-3 flex items-center justify-between gap-2 text-left hover:bg-[var(--jx-surface-2)]/50 transition-colors motion-reduce:transition-none"
      >
        <div className="flex items-center gap-2 min-w-0">
          {icon && <span className="shrink-0">{icon}</span>}
          <div className="min-w-0">
            <h3 className="text-xs font-semibold text-[var(--jx-text)] truncate">{title}</h3>
            {subtitle && (
              <p className="text-[11px] text-[var(--jx-text-3)] truncate">{subtitle}</p>
            )}
          </div>
        </div>
        {open ? (
          <ChevronUp className="w-4 h-4 text-[var(--jx-text-3)] shrink-0" />
        ) : (
          <ChevronDown className="w-4 h-4 text-[var(--jx-text-3)] shrink-0" />
        )}
      </button>
      {open && <div className="px-4 pb-4 pt-1 border-t border-[var(--jx-border)]">{children}</div>}
    </section>
  );
}

export function ProvidersSection({
  providers,
  selectedProvider,
  onSelectProvider,
  onJumpToLogs,
}: {
  providers: readonly AiProviderRow[];
  selectedProvider: string | null;
  onSelectProvider: (provider: string | null) => void;
  onJumpToLogs: (preset: Omit<LogJumpPreset, 'nonce'>) => void;
}) {
  return (
    <AccordionCard
      title="Providers"
      subtitle="Tap a row to filter sections below"
      icon={<Filter className="w-4 h-4 text-[var(--jx-accent)]" />}
    >
      {providers.length === 0 ? (
        <p className="text-xs text-[var(--jx-text-3)] py-4 text-center">No provider activity yet.</p>
      ) : (
        <div className="overflow-x-auto -mx-1 px-1">
          <table className="w-full text-left border-collapse text-xs tabular-nums min-w-[560px]">
            <thead>
              <tr className="border-b border-[var(--jx-border)] text-[10px] uppercase tracking-wider text-[var(--jx-text-3)]">
                <th className="py-2 pr-3 font-semibold">Provider</th>
                <th className="py-2 px-2 font-semibold text-right">Requests</th>
                <th className="py-2 px-2 font-semibold text-right">OK %</th>
                <th className="py-2 px-2 font-semibold text-right">Errors</th>
                <th className="py-2 px-2 font-semibold text-right">p50 / p95</th>
                <th className="py-2 px-2 font-semibold text-right">Tokens</th>
                <th className="py-2 px-2 font-semibold text-right">Users</th>
                <th className="py-2 pl-2 font-semibold text-right">Logs</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--jx-border)]">
              {providers.map((row) => {
                const okPct = successRate(row.ok, row.requests);
                const isSelected = selectedProvider === row.provider;
                return (
                  <tr
                    key={row.provider}
                    onClick={() => onSelectProvider(isSelected ? null : row.provider)}
                    className={`cursor-pointer transition-colors motion-reduce:transition-none ${
                      isSelected
                        ? 'bg-[var(--jx-accent)]/10'
                        : 'hover:bg-[var(--jx-surface-2)]/60'
                    }`}
                  >
                    <td className="py-2.5 pr-3 font-medium text-[var(--jx-text)] max-w-[140px] truncate">
                      <span className="inline-flex items-center gap-1.5">
                        {isSelected && (
                          <span className="w-1.5 h-1.5 rounded-full bg-[var(--jx-accent)] shrink-0" />
                        )}
                        <span className="truncate">{row.provider}</span>
                      </span>
                    </td>
                    <td className="py-2.5 px-2 text-right font-mono text-[var(--jx-text)]">
                      {fmtCompact(row.requests)}
                    </td>
                    <td className={`py-2.5 px-2 text-right font-mono font-semibold ${rateColor(okPct)}`}>
                      {fmtPct(okPct, 0)}
                    </td>
                    <td
                      className={`py-2.5 px-2 text-right font-mono ${
                        row.errors > 0 ? 'text-rose-500 font-semibold' : 'text-[var(--jx-text-3)]'
                      }`}
                    >
                      {row.errors}
                    </td>
                    <td className="py-2.5 px-2 text-right font-mono text-[var(--jx-text-2)] whitespace-nowrap">
                      {fmtMs(row.p50_ms)} / {fmtMs(row.p95_ms)}
                    </td>
                    <td className="py-2.5 px-2 text-right font-mono text-[var(--jx-text-2)] whitespace-nowrap">
                      {fmtCompact(row.tokens_in + row.tokens_out)}
                    </td>
                    <td className="py-2.5 px-2 text-right font-mono text-[var(--jx-text-2)]">
                      {row.users}
                    </td>
                    <td className="py-2.5 pl-2 text-right">
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onJumpToLogs({ provider: row.provider !== 'unknown' ? row.provider : undefined });
                        }}
                        aria-label={`Open logs for ${row.provider}`}
                        className="min-h-[34px] px-2 rounded-lg bg-[var(--jx-surface-2)] border border-[var(--jx-border)] text-[10px] font-medium text-[var(--jx-text-2)] hover:text-[var(--jx-text)] inline-flex items-center gap-1 whitespace-nowrap"
                      >
                        <span>Open logs</span>
                        <ExternalLink className="w-3 h-3" />
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </AccordionCard>
  );
}

export function ModelsSection({
  models,
  selectedProvider,
}: {
  models: readonly AiModelRow[];
  selectedProvider: string | null;
}) {
  const filtered = selectedProvider
    ? models.filter((m) => m.provider === selectedProvider)
    : models;

  return (
    <AccordionCard
      title="Top models"
      subtitle={selectedProvider ? `Filtered: ${selectedProvider}` : 'Top 15 by request volume'}
    >
      {filtered.length === 0 ? (
        <p className="text-xs text-[var(--jx-text-3)] py-4 text-center">No model data for this filter.</p>
      ) : (
        <div className="overflow-x-auto -mx-1 px-1">
          <table className="w-full text-left border-collapse text-xs tabular-nums min-w-[440px]">
            <thead>
              <tr className="border-b border-[var(--jx-border)] text-[10px] uppercase tracking-wider text-[var(--jx-text-3)]">
                <th className="py-2 pr-3 font-semibold">Provider / Model</th>
                <th className="py-2 px-2 font-semibold text-right">Requests</th>
                <th className="py-2 px-2 font-semibold text-right">OK %</th>
                <th className="py-2 pl-2 font-semibold text-right">p95</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--jx-border)]">
              {filtered.slice(0, 15).map((m) => {
                const okPct = successRate(m.ok, m.requests);
                return (
                  <tr key={`${m.provider}-${m.model}`}>
                    <td className="py-2 pr-3 max-w-[240px]">
                      <p className="font-mono text-[11px] text-[var(--jx-text)] truncate">{m.model}</p>
                      <p className="text-[10px] text-[var(--jx-text-3)] truncate">{m.provider}</p>
                    </td>
                    <td className="py-2 px-2 text-right font-mono text-[var(--jx-text)]">
                      {fmtCompact(m.requests)}
                    </td>
                    <td className={`py-2 px-2 text-right font-mono font-semibold ${rateColor(okPct)}`}>
                      {fmtPct(okPct, 0)}
                    </td>
                    <td className="py-2 pl-2 text-right font-mono text-[var(--jx-text-2)] whitespace-nowrap">
                      {fmtMs(m.p95_ms)}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </AccordionCard>
  );
}

const KEY_PROBLEM_KINDS = new Set(['auth', 'credits', 'cors']);

export function ErrorsSection({
  errors,
  selectedProvider,
  onJumpToLogs,
}: {
  errors: readonly AiErrorRow[];
  selectedProvider: string | null;
  onJumpToLogs: (preset: Omit<LogJumpPreset, 'nonce'>) => void;
}) {
  const filtered = selectedProvider
    ? errors.filter((e) => e.provider === selectedProvider)
    : errors;

  const keyProblemMap = new Map<string, number>();
  for (const e of filtered) {
    if (KEY_PROBLEM_KINDS.has(e.error_kind)) {
      keyProblemMap.set(e.provider, (keyProblemMap.get(e.provider) ?? 0) + e.count);
    }
  }
  const keyProblems = [...keyProblemMap.entries()].sort((a, b) => b[1] - a[1]);

  return (
    <AccordionCard
      title="Errors"
      subtitle="Tap any row to open matching Logs"
      icon={<ShieldAlert className="w-4 h-4 text-rose-500" />}
    >
      {keyProblems.length > 0 && (
        <div className="mt-2 mb-3 rounded-xl bg-rose-500/10 border border-rose-500/25 p-3 space-y-1.5">
          <p className="text-[11px] font-semibold text-rose-500 dark:text-rose-400">
            Key problems (auth / credits / CORS)
          </p>
          <div className="flex flex-wrap gap-1.5">
            {keyProblems.map(([prov, count]) => (
              <button
                key={prov}
                type="button"
                onClick={() => onJumpToLogs({ provider: prov !== 'unknown' ? prov : undefined })}
                className="min-h-[32px] px-2.5 rounded-lg bg-[var(--jx-surface)] border border-rose-500/30 text-[11px] font-mono text-[var(--jx-text)] hover:border-rose-500 tabular-nums"
              >
                {prov}: <strong className="text-rose-500">{count}</strong>
              </button>
            ))}
          </div>
        </div>
      )}

      {filtered.length === 0 ? (
        <p className="text-xs text-[var(--jx-text-3)] py-4 text-center">No errors recorded in this window.</p>
      ) : (
        <div className="divide-y divide-[var(--jx-border)]">
          {filtered.map((err, idx) => (
            <button
              key={`${err.error_kind}-${err.provider}-${idx}`}
              type="button"
              onClick={() =>
                onJumpToLogs({
                  provider: err.provider !== 'unknown' ? err.provider : undefined,
                  code: err.error_kind !== 'unknown' ? err.error_kind : undefined,
                })
              }
              className="w-full min-h-[46px] py-2.5 px-1.5 flex items-center justify-between gap-3 text-left hover:bg-[var(--jx-surface-2)]/60 rounded-lg transition-colors motion-reduce:transition-none"
            >
              <div className="min-w-0 space-y-0.5">
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="px-2 py-0.5 rounded-md bg-rose-500/15 border border-rose-500/25 text-[10px] font-mono font-semibold text-rose-500">
                    {err.error_kind}
                  </span>
                  <span className="text-xs font-medium text-[var(--jx-text)]">{err.provider}</span>
                </div>
                <p className="text-[11px] text-[var(--jx-text-3)] truncate">
                  {ERROR_KIND_MEANING[err.error_kind] ?? 'Reported error code'}
                </p>
              </div>
              <span className="text-xs font-mono font-semibold text-[var(--jx-text)] tabular-nums shrink-0">
                {err.count} →
              </span>
            </button>
          ))}
        </div>
      )}
    </AccordionCard>
  );
}

function BarBreakdown({
  title,
  record,
  maxItems = 8,
  barColor = 'bg-[var(--jx-accent)]',
}: {
  title: string;
  record: Record<string, number>;
  maxItems?: number;
  barColor?: string;
}) {
  const entries = Object.entries(record)
    .sort((a, b) => b[1] - a[1])
    .slice(0, maxItems);
  const maxVal = Math.max(1, ...entries.map(([, v]) => v));

  return (
    <div className="space-y-2">
      <h4 className="text-[11px] font-semibold text-[var(--jx-text-2)]">{title}</h4>
      {entries.length === 0 ? (
        <p className="text-[11px] text-[var(--jx-text-3)]">None yet</p>
      ) : (
        <div className="space-y-1.5">
          {entries.map(([k, v]) => (
            <div key={k} className="space-y-0.5">
              <div className="flex items-center justify-between gap-2 text-[11px] tabular-nums">
                <span className="font-mono text-[var(--jx-text)] truncate">{k}</span>
                <span className="font-mono text-[var(--jx-text-2)] shrink-0">{v}</span>
              </div>
              <div className="h-1.5 rounded-full bg-[var(--jx-surface-2)] overflow-hidden">
                <div
                  className={`h-full rounded-full ${barColor}`}
                  style={{ width: `${Math.max(4, Math.round((v / maxVal) * 100))}%` }}
                />
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

export function ExportsSection({ exportsSummary }: { exportsSummary: AiExportsSummary }) {
  const total = exportsSummary.ok + exportsSummary.failed;
  const okPct = successRate(exportsSummary.ok, total);

  return (
    <AccordionCard
      title="Exports"
      subtitle="Speed, resolutions, device tiers & failure reasons"
      icon={<Film className="w-4 h-4 text-indigo-400" />}
    >
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 pt-2">
        <MiniStat label="OK / Failed" value={`${exportsSummary.ok} / ${exportsSummary.failed}`} />
        <MiniStat
          label="Success Rate"
          value={total > 0 ? fmtPct(okPct, 0) : '—'}
          valueClass={total > 0 ? rateColor(okPct) : undefined}
        />
        <MiniStat label="Avg Duration" value={exportsSummary.avg_ms > 0 ? fmtMs(exportsSummary.avg_ms) : '—'} />
        <MiniStat
          label="Avg ms / frame"
          value={
            exportsSummary.avg_ms_per_frame > 0
              ? `${Math.round(exportsSummary.avg_ms_per_frame)} ms`
              : '—'
          }
        />
      </div>

      <div className="grid grid-cols-1 md:grid-cols-3 gap-4 mt-4 pt-3 border-t border-[var(--jx-border)]">
        <BarBreakdown title="By resolution" record={exportsSummary.by_res} />
        <BarBreakdown title="Device tier mix" record={exportsSummary.by_tier} barColor="bg-sky-400" />
        <BarBreakdown
          title="Top 5 failure reasons"
          record={exportsSummary.by_reason}
          maxItems={5}
          barColor="bg-rose-500"
        />
      </div>
    </AccordionCard>
  );
}

export function FunnelSection({ funnel }: { funnel: Record<string, number> }) {
  const steps = computeFunnelMetrics(funnel);
  const maxCount = Math.max(1, ...steps.map((s) => s.count));

  return (
    <AccordionCard
      title="Creation funnel"
      subtitle="idea → script_ok → review → preview → export_start → export_ok → saved"
      icon={<TrendingUp className="w-4 h-4 text-emerald-500" />}
    >
      <div className="space-y-2.5 pt-2">
        {steps.map((s) => {
          const widthPct = s.count > 0 ? Math.max(3, Math.round((s.count / maxCount) * 100)) : 0;
          return (
            <div key={s.step} className="space-y-1">
              <div className="flex items-center justify-between gap-2 text-xs tabular-nums">
                <span className="font-mono text-[var(--jx-text)]">{s.step}</span>
                <div className="flex items-center gap-2 shrink-0">
                  {s.conversionPct !== null && (
                    <span className="text-[10px] font-mono text-[var(--jx-text-3)]">
                      {fmtPct(s.conversionPct, 0)} from prev
                    </span>
                  )}
                  <span className="font-mono font-semibold text-[var(--jx-text)] w-10 text-right">
                    {s.count}
                  </span>
                </div>
              </div>
              <div className="h-2.5 rounded-full bg-[var(--jx-surface-2)] overflow-hidden">
                {widthPct > 0 && (
                  <div
                    className="h-full rounded-full bg-[var(--jx-accent)]"
                    style={{ width: `${widthPct}%` }}
                  />
                )}
              </div>
            </div>
          );
        })}
      </div>
    </AccordionCard>
  );
}

export function KeyEventsSection({
  keyEvents,
  selectedProvider,
}: {
  keyEvents: readonly AiKeyEventRow[];
  selectedProvider: string | null;
}) {
  const filtered = selectedProvider
    ? keyEvents.filter((k) => k.provider === selectedProvider)
    : keyEvents;

  return (
    <AccordionCard
      title="API key events"
      subtitle="Adds, tests & deletes per provider (no key values ever logged)"
      icon={<KeyRound className="w-4 h-4 text-amber-500" />}
      defaultOpen={false}
    >
      {filtered.length === 0 ? (
        <p className="text-xs text-[var(--jx-text-3)] py-4 text-center">No key events recorded yet.</p>
      ) : (
        <div className="overflow-x-auto -mx-1 px-1">
          <table className="w-full text-left border-collapse text-xs tabular-nums min-w-[360px]">
            <thead>
              <tr className="border-b border-[var(--jx-border)] text-[10px] uppercase tracking-wider text-[var(--jx-text-3)]">
                <th className="py-2 pr-3 font-semibold">Provider</th>
                <th className="py-2 px-2 font-semibold">Action</th>
                <th className="py-2 px-2 font-semibold text-right">OK</th>
                <th className="py-2 px-2 font-semibold text-right">Failed</th>
                <th className="py-2 pl-2 font-semibold text-right">Total</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--jx-border)]">
              {filtered.map((k, idx) => (
                <tr key={`${k.provider}-${k.action}-${idx}`}>
                  <td className="py-2 pr-3 font-medium text-[var(--jx-text)]">{k.provider}</td>
                  <td className="py-2 px-2 font-mono text-[var(--jx-text-2)]">{k.action}</td>
                  <td className="py-2 px-2 text-right font-mono text-emerald-600 dark:text-emerald-400">
                    {k.ok}
                  </td>
                  <td
                    className={`py-2 px-2 text-right font-mono ${
                      k.failed > 0 ? 'text-rose-500 font-semibold' : 'text-[var(--jx-text-3)]'
                    }`}
                  >
                    {k.failed}
                  </td>
                  <td className="py-2 pl-2 text-right font-mono text-[var(--jx-text)]">{k.count}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </AccordionCard>
  );
}

function MiniStat({
  label,
  value,
  valueClass,
}: {
  label: string;
  value: string;
  valueClass?: string;
}) {
  return (
    <div className="rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] p-3 space-y-0.5">
      <p className="text-[10px] uppercase tracking-wider text-[var(--jx-text-3)] truncate">{label}</p>
      <p className={`text-sm font-display font-bold tabular-nums ${valueClass ?? 'text-[var(--jx-text)]'}`}>
        {value}
      </p>
    </div>
  );
}
