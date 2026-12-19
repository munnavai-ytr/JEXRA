'use client';

import React, { useEffect, useMemo, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  ChevronDown,
  ChevronUp,
  Download,
  ExternalLink,
  Info,
  MoreVertical,
  RefreshCw,
  ShieldCheck,
  Trash2,
} from 'lucide-react';
import { getProvider } from '@/lib/ai/providers';
import type { SavedKey } from '@/lib/ai/types';
import {
  buildBreakdownByKey,
  buildBreakdownByModel,
  buildErrorBreakdown,
  buildTimeBuckets,
  computeInsights,
  rangeSpec,
  summarize,
  type LiveBalanceSnapshot,
  type UsageRange,
} from '@/lib/ai/usage/aggregate';
import {
  clearUsage,
  exportUsageCsv,
  getUsageStorageStats,
  queryUsageEvents,
  queryUsageRollups,
  useUsageVersion,
} from '@/lib/ai/usage/ledger';
import type { UsageEvent, UsageRollup, UsageStorageStats } from '@/lib/ai/usage/types';
import { useLiveStatus } from '@/lib/ai/usage/useLiveStatus';
import { ConfirmBottomSheet, SmoothAccordion } from '@/components/settings/SettingsPrimitives';
import { useAppStore } from '@/store/useAppStore';
import { ActivityList } from './ActivityList';
import { KeyLiveStrip } from './KeyLiveStrip';
import { UsageCharts } from './UsageCharts';

const RANGES: readonly { id: UsageRange; label: string }[] = [
  { id: '1h', label: '1 h' },
  { id: '24h', label: '24 h' },
  { id: '7d', label: '7 d' },
  { id: '30d', label: '30 d' },
];

function fmtCompact(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1)}k`;
  return String(Math.round(n));
}

function fmtMs(ms: number): string {
  if (ms === 0) return '—';
  if (ms >= 1000) return `${(ms / 1000).toFixed(1)}s`;
  return `${Math.round(ms)}ms`;
}

function fmtDelta(cur: number, prev: number, suffix = ''): string | null {
  if (prev <= 0 && cur <= 0) return null;
  if (prev <= 0) return null;
  const diff = Math.round(((cur - prev) / prev) * 100);
  if (diff === 0) return '0%';
  return `${diff > 0 ? '+' : ''}${diff}%${suffix}`;
}

export function ApiAnalytics({
  keys,
  missingSecrets,
  active,
  onReplaceKey,
  onAddKey,
  onOpenSharingSetting,
}: {
  keys: readonly SavedKey[];
  missingSecrets: Record<string, boolean>;
  active: boolean;
  onReplaceKey: (k: SavedKey) => void;
  onAddKey: () => void;
  onOpenSharingSetting?: () => void;
}) {
  const addToast = useAppStore((s) => s.addToast);
  const usageVersion = useUsageVersion();
  const { entries: liveEntries, autoRefresh, setAutoRefresh, isPaused, checkNow } = useLiveStatus(
    keys,
    missingSecrets,
    active
  );

  const [range, setRange] = useState<UsageRange>('24h');
  const [includeMeta, setIncludeMeta] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [clearOpen, setClearOpen] = useState(false);
  const [refreshing, setRefreshing] = useState(false);

  const [openSection, setOpenSection] = useState<'keys' | 'models' | 'errors' | null>('models');

  const [events, setEvents] = useState<UsageEvent[]>([]);
  const [prevEvents, setPrevEvents] = useState<UsageEvent[]>([]);
  const [rollups, setRollups] = useState<UsageRollup[]>([]);
  const [prevRollups, setPrevRollups] = useState<UsageRollup[]>([]);
  const [stats, setStats] = useState<UsageStorageStats | null>(null);
  const [anchorNow, setAnchorNow] = useState<number>(() => Date.now());
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    if (!active) return;
    let cancelled = false;
    const now = Date.now();
    const spec = rangeSpec(range, now);

    Promise.all([
      queryUsageEvents({ from: spec.from, to: spec.to, includeMeta }),
      queryUsageEvents({ from: spec.prevFrom, to: spec.prevTo, includeMeta }),
      queryUsageRollups({ from: spec.from, to: spec.to }),
      queryUsageRollups({ from: spec.prevFrom, to: spec.prevTo }),
      getUsageStorageStats(),
    ])
      .then(([ev, pEv, ro, pRo, st]) => {
        if (cancelled) return;
        setAnchorNow(now);
        setEvents(ev);
        setPrevEvents(pEv);
        setRollups(ro);
        setPrevRollups(pRo);
        setStats(st);
        setLoaded(true);
      })
      .catch(() => {
        if (!cancelled) setLoaded(true);
      });

    return () => {
      cancelled = true;
    };
  }, [active, range, includeMeta, usageVersion]);

  const spec = useMemo(() => rangeSpec(range, anchorNow), [range, anchorNow]);

  const summary = useMemo(
    () => summarize(events, spec.preferRollups && events.length === 0 ? rollups : undefined),
    [events, rollups, spec.preferRollups]
  );
  const prevSummary = useMemo(
    () =>
      summarize(prevEvents, spec.preferRollups && prevEvents.length === 0 ? prevRollups : undefined),
    [prevEvents, prevRollups, spec.preferRollups]
  );

  const buckets = useMemo(
    () =>
      buildTimeBuckets(
        spec,
        events,
        spec.preferRollups && events.length === 0 ? rollups : undefined
      ),
    [spec, events, rollups]
  );

  const byKey = useMemo(() => buildBreakdownByKey(events, keys), [events, keys]);
  const byModel = useMemo(() => buildBreakdownByModel(events, 8), [events]);
  const errBreakdown = useMemo(() => buildErrorBreakdown(events), [events]);
  const recentNewestFirst = useMemo(() => [...events].reverse(), [events]);

  const liveSnapshots: LiveBalanceSnapshot[] = useMemo(
    () =>
      keys.map((k) => {
        const res = liveEntries[k.id]?.result;
        if (!res || !res.supported) return { supported: false, keyId: k.id, providerId: k.providerId };
        if (!res.ok) return { supported: true, ok: false, keyId: k.id, providerId: k.providerId };
        return {
          supported: true,
          ok: true,
          keyId: k.id,
          providerId: k.providerId,
          openrouter: res.openrouter,
          deepseek: res.deepseek,
        };
      }),
    [keys, liveEntries]
  );

  const insights = useMemo(
    () => computeInsights(summary, events, liveSnapshots),
    [summary, events, liveSnapshots]
  );

  const handleManualRefresh = async () => {
    setRefreshing(true);
    try {
      await checkNow();
      setAnchorNow(Date.now());
    } finally {
      setRefreshing(false);
    }
  };

  const handleExportCsv = async () => {
    setMenuOpen(false);
    try {
      const csv = await exportUsageCsv(events);
      const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `jexra-api-usage-${range}.csv`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      addToast({ type: 'success', title: `Exported ${events.length} rows to CSV` });
    } catch {
      addToast({ type: 'error', title: 'Could not export CSV' });
    }
  };

  const handleClearConfirm = async () => {
    setClearOpen(false);
    await clearUsage();
    addToast({ type: 'info', title: 'Local usage history cleared' });
  };

  const reqDelta = fmtDelta(summary.requests, prevSummary.requests);
  const okDelta =
    prevSummary.requests > 0
      ? `${summary.successRate - prevSummary.successRate >= 0 ? '+' : ''}${(
          summary.successRate - prevSummary.successRate
        ).toFixed(1)}pp`
      : null;
  const latDelta = fmtDelta(summary.latencyP50, prevSummary.latencyP50);
  const tokDelta = fmtDelta(summary.tokensTotal, prevSummary.tokensTotal);

  const isEmpty = loaded && events.length === 0 && rollups.length === 0;

  return (
    <div className="space-y-4 pb-24">
      {/* Header bar */}
      <div className="flex items-center justify-between gap-2">
        <div
          role="tablist"
          aria-label="Time range"
          className="inline-flex items-center gap-1 p-1 rounded-xl bg-[var(--jx-surface)] border border-[var(--jx-border)]"
        >
          {RANGES.map((r) => {
            const selected = range === r.id;
            return (
              <button
                key={r.id}
                type="button"
                role="tab"
                aria-selected={selected}
                onClick={() => setRange(r.id)}
                className={`min-h-[34px] px-2.5 rounded-lg text-[11px] font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)] ${
                  selected
                    ? 'bg-[var(--jx-accent)] text-[var(--jx-on-accent)]'
                    : 'text-[var(--jx-text-2)] hover:text-[var(--jx-text)]'
                }`}
              >
                {r.label}
              </button>
            );
          })}
        </div>

        <div className="flex items-center gap-1.5 relative">
          <span
            className="inline-flex items-center gap-1.5 px-2 py-1 text-[10px] font-medium text-[var(--jx-text-2)]"
            title={isPaused ? 'Live polling paused' : 'Live polling active'}
          >
            <span
              className={`w-2 h-2 rounded-full ${
                isPaused ? 'bg-[var(--jx-text-3)]' : 'bg-emerald-500 animate-pulse motion-reduce:animate-none'
              }`}
            />
            <span className="hidden sm:inline">{isPaused ? 'Paused' : 'Live'}</span>
          </span>

          <button
            type="button"
            onClick={() => void handleManualRefresh()}
            disabled={refreshing}
            aria-label="Refresh analytics and balances"
            className="w-10 h-10 rounded-xl bg-[var(--jx-surface)] border border-[var(--jx-border)] flex items-center justify-center text-[var(--jx-text-2)] hover:text-[var(--jx-text)] disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
          >
            <RefreshCw className={`w-4 h-4 ${refreshing ? 'animate-spin' : ''}`} />
          </button>

          <button
            type="button"
            onClick={() => setMenuOpen((v) => !v)}
            aria-label="Analytics options"
            aria-expanded={menuOpen}
            className="w-10 h-10 rounded-xl bg-[var(--jx-surface)] border border-[var(--jx-border)] flex items-center justify-center text-[var(--jx-text-2)] hover:text-[var(--jx-text)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
          >
            <MoreVertical className="w-4 h-4" />
          </button>

          {menuOpen && (
            <>
              <div
                className="fixed inset-0 z-20"
                onClick={() => setMenuOpen(false)}
                aria-hidden="true"
              />
              <div className="absolute right-0 top-11 z-30 w-56 rounded-xl bg-[var(--jx-surface)] border border-[var(--jx-border)] shadow-xl p-1.5 space-y-0.5 text-xs">
                <button
                  type="button"
                  onClick={() => setAutoRefresh(!autoRefresh)}
                  className="w-full min-h-[40px] px-3 rounded-lg text-left text-[var(--jx-text)] hover:bg-[var(--jx-surface-2)] flex items-center justify-between gap-2"
                >
                  <span>Auto-refresh balances</span>
                  <span className={autoRefresh ? 'text-emerald-500 font-semibold' : 'text-[var(--jx-text-3)]'}>
                    {autoRefresh ? 'On' : 'Off'}
                  </span>
                </button>
                <button
                  type="button"
                  onClick={() => setIncludeMeta((v) => !v)}
                  className="w-full min-h-[40px] px-3 rounded-lg text-left text-[var(--jx-text)] hover:bg-[var(--jx-surface-2)] flex items-center justify-between gap-2"
                >
                  <span>Include tests &amp; models</span>
                  <span className={includeMeta ? 'text-emerald-500 font-semibold' : 'text-[var(--jx-text-3)]'}>
                    {includeMeta ? 'On' : 'Off'}
                  </span>
                </button>
                <div className="my-1 border-t border-[var(--jx-border)]" />
                <button
                  type="button"
                  onClick={() => void handleExportCsv()}
                  className="w-full min-h-[40px] px-3 rounded-lg text-left text-[var(--jx-text)] hover:bg-[var(--jx-surface-2)] flex items-center gap-2"
                >
                  <Download className="w-3.5 h-3.5 text-[var(--jx-accent)]" />
                  <span>Export CSV</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setMenuOpen(false);
                    setClearOpen(true);
                  }}
                  className="w-full min-h-[40px] px-3 rounded-lg text-left text-rose-500 hover:bg-rose-500/10 flex items-center gap-2"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>Clear history</span>
                </button>
              </div>
            </>
          )}
        </div>
      </div>

      {/* Live key strip */}
      <KeyLiveStrip
        keys={keys}
        missingSecrets={missingSecrets}
        liveEntries={liveEntries}
        recentEvents={recentNewestFirst}
        now={anchorNow}
        onCheckNow={(id) => void checkNow(id)}
        onReplaceKey={onReplaceKey}
      />

      {/* Insights */}
      {insights.length > 0 && (
        <section className="space-y-2" aria-label="Usage insights">
          {insights.map((ins) => {
            const isErr = ins.severity === 'error';
            const isWarn = ins.severity === 'warn';
            const targetKey = ins.keyId ? keys.find((k) => k.id === ins.keyId) : undefined;
            const dashUrl = targetKey
              ? getProvider(targetKey.providerId).dashboardUrl || getProvider(targetKey.providerId).keyUrl
              : '';

            return (
              <div
                key={ins.id}
                className={`rounded-[18px] border p-3.5 flex items-start gap-3 ${
                  isErr
                    ? 'bg-rose-500/10 border-rose-500/30'
                    : isWarn
                      ? 'bg-amber-500/10 border-amber-500/30'
                      : 'bg-[var(--jx-surface)] border-[var(--jx-border)]'
                }`}
              >
                {isErr || isWarn ? (
                  <AlertTriangle
                    className={`w-4 h-4 shrink-0 mt-0.5 ${isErr ? 'text-rose-500' : 'text-amber-500'}`}
                  />
                ) : (
                  <Info className="w-4 h-4 shrink-0 mt-0.5 text-[var(--jx-accent)]" />
                )}
                <div className="min-w-0 flex-1 space-y-1 text-xs leading-[1.45]">
                  <p className="font-semibold text-[var(--jx-text)]">{ins.title}</p>
                  <p className="text-[var(--jx-text-2)] break-words">{ins.body}</p>
                  <p className="text-[11px] text-[var(--jx-text-2)] break-words">{ins.bn}</p>
                  {ins.action === 'replace_key' && targetKey && (
                    <button
                      type="button"
                      onClick={() => onReplaceKey(targetKey)}
                      className="mt-1 text-[11px] font-semibold text-[var(--jx-accent)] hover:underline"
                    >
                      Re-enter key →
                    </button>
                  )}
                  {ins.action === 'open_dashboard' && dashUrl && (
                    <a
                      href={dashUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="mt-1 inline-flex items-center gap-1 text-[11px] font-semibold text-[var(--jx-accent)] hover:underline"
                    >
                      <span>Open provider dashboard</span>
                      <ExternalLink className="w-3 h-3" />
                    </a>
                  )}
                </div>
              </div>
            );
          })}
        </section>
      )}

      {/* Empty state */}
      {isEmpty ? (
        <div className="rounded-[18px] bg-[var(--jx-surface)] border border-[var(--jx-border)] p-6 text-center space-y-3">
          <div className="w-11 h-11 rounded-2xl bg-[var(--jx-accent)]/15 text-[var(--jx-accent)] flex items-center justify-center mx-auto">
            <Activity className="w-5 h-5" />
          </div>
          <div className="space-y-1">
            <h3 className="text-sm font-display font-bold text-[var(--jx-text)]">
              No usage recorded yet
            </h3>
            <p className="text-xs text-[var(--jx-text-2)] leading-[1.45] max-w-xs mx-auto">
              Every story request made on this device appears here instantly. Try creating a story or testing a key.
            </p>
          </div>
          <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
            {keys.length === 0 ? (
              <button
                type="button"
                onClick={onAddKey}
                className="min-h-[44px] px-4 rounded-xl jexra-gradient text-xs font-semibold text-zinc-950"
              >
                Add API key
              </button>
            ) : (
              <a
                href="/new"
                className="min-h-[44px] px-4 rounded-xl jexra-gradient text-xs font-semibold text-zinc-950 inline-flex items-center justify-center"
              >
                New Project
              </a>
            )}
          </div>
        </div>
      ) : (
        <>
          {/* 6 Summary tiles */}
          <section className="grid grid-cols-2 sm:grid-cols-3 gap-2.5" aria-label="Usage summary">
            <SummaryTile label="Requests" value={fmtCompact(summary.requests)} delta={reqDelta} />
            <SummaryTile
              label="Success rate"
              value={summary.requests > 0 ? `${summary.successRate}%` : '—'}
              delta={okDelta}
            />
            <SummaryTile
              label="Latency p50 / p95"
              value={summary.latencyPointCount > 0 ? `${fmtMs(summary.latencyP50)} / ${fmtMs(summary.latencyP95)}` : '—'}
              delta={latDelta}
            />
            <SummaryTile
              label="Tokens"
              value={summary.tokensKnown ? fmtCompact(summary.tokensTotal) : '—'}
              delta={tokDelta}
              sub={summary.tokensKnown ? `${fmtCompact(summary.tokensIn)} in · ${fmtCompact(summary.tokensOut)} out` : 'Not reported'}
            />
            <SummaryTile
              label="Est. cost"
              value={summary.hasCost ? `$${summary.costUsd < 0.01 ? summary.costUsd.toFixed(4) : summary.costUsd.toFixed(2)}` : '—'}
              sub={summary.hasCost ? 'From cached pricing' : 'Pricing unknown'}
            />
            <SummaryTile
              label="Active models"
              value={String(summary.activeModels)}
              sub={summary.retryCount > 0 ? `${summary.retryCount} retried` : spec.shortLabel}
            />
          </section>

          {/* Charts */}
          <UsageCharts
            buckets={buckets}
            range={range}
            latencyPointCount={summary.latencyPointCount}
            tokensTotal={summary.tokensTotal}
          />

          {/* Breakdowns */}
          <section className="rounded-[18px] bg-[var(--jx-surface)] border border-[var(--jx-border)] overflow-hidden divide-y divide-[var(--jx-border)]">
            {/* By key */}
            <div>
              <button
                type="button"
                onClick={() => setOpenSection(openSection === 'keys' ? null : 'keys')}
                aria-expanded={openSection === 'keys'}
                className="w-full min-h-[48px] px-4 flex items-center justify-between text-xs font-semibold text-[var(--jx-text)] hover:bg-[var(--jx-surface-2)]/60"
              >
                <span>By key ({byKey.length})</span>
                {openSection === 'keys' ? <ChevronUp className="w-4 h-4 text-[var(--jx-text-3)]" /> : <ChevronDown className="w-4 h-4 text-[var(--jx-text-3)]" />}
              </button>
              <SmoothAccordion open={openSection === 'keys'}>
                <div className="px-4 pb-3 space-y-2">
                  {byKey.map((row) => (
                    <div key={row.keyId} className="flex items-center justify-between gap-2 text-xs">
                      <div className="min-w-0">
                        <p className="font-medium text-[var(--jx-text)] truncate">
                          {row.label} <span className="font-mono text-[10px] text-[var(--jx-text-3)]">••••{row.last4}</span>
                        </p>
                        <p className="text-[11px] text-[var(--jx-text-2)]">
                          {row.successRate}% ok · avg {fmtMs(row.latencyAvg)}
                        </p>
                      </div>
                      <span className="font-mono text-[var(--jx-text)] shrink-0">{row.requests} req</span>
                    </div>
                  ))}
                </div>
              </SmoothAccordion>
            </div>

            {/* By model */}
            <div>
              <button
                type="button"
                onClick={() => setOpenSection(openSection === 'models' ? null : 'models')}
                aria-expanded={openSection === 'models'}
                className="w-full min-h-[48px] px-4 flex items-center justify-between text-xs font-semibold text-[var(--jx-text)] hover:bg-[var(--jx-surface-2)]/60"
              >
                <span>By model (top {byModel.length})</span>
                {openSection === 'models' ? <ChevronUp className="w-4 h-4 text-[var(--jx-text-3)]" /> : <ChevronDown className="w-4 h-4 text-[var(--jx-text-3)]" />}
              </button>
              <SmoothAccordion open={openSection === 'models'}>
                <div className="px-4 pb-3 space-y-2">
                  {byModel.map((row) => (
                    <div key={`${row.providerId}-${row.model}`} className="flex items-center justify-between gap-2 text-xs">
                      <div className="min-w-0">
                        <p className="font-medium text-[var(--jx-text)] truncate">{row.model}</p>
                        <p className="text-[11px] text-[var(--jx-text-2)]">
                          {getProvider(row.providerId).name.replace(/\s*\(.*\)/, '')} · {row.successRate}% ok · avg {fmtMs(row.latencyAvg)}
                        </p>
                      </div>
                      <span className="font-mono text-[var(--jx-text)] shrink-0">{row.requests} req</span>
                    </div>
                  ))}
                </div>
              </SmoothAccordion>
            </div>

            {/* Errors by kind */}
            <div>
              <button
                type="button"
                onClick={() => setOpenSection(openSection === 'errors' ? null : 'errors')}
                aria-expanded={openSection === 'errors'}
                className="w-full min-h-[48px] px-4 flex items-center justify-between text-xs font-semibold text-[var(--jx-text)] hover:bg-[var(--jx-surface-2)]/60"
              >
                <span>Errors by kind ({errBreakdown.length})</span>
                {openSection === 'errors' ? <ChevronUp className="w-4 h-4 text-[var(--jx-text-3)]" /> : <ChevronDown className="w-4 h-4 text-[var(--jx-text-3)]" />}
              </button>
              <SmoothAccordion open={openSection === 'errors'}>
                <div className="px-4 pb-3 space-y-2.5">
                  {errBreakdown.length === 0 ? (
                    <p className="text-xs text-[var(--jx-text-2)]">No errors in this range.</p>
                  ) : (
                    errBreakdown.map((row) => (
                      <div key={row.kind} className="rounded-xl bg-[var(--jx-surface-2)]/60 p-2.5 space-y-0.5 text-[11px] leading-[1.45]">
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-semibold text-rose-500">{row.help.title}</span>
                          <span className="font-mono text-[var(--jx-text)]">
                            {row.count} ({row.pct}%)
                          </span>
                        </div>
                        <p className="text-[var(--jx-text)] break-words">{row.help.en}</p>
                        <p className="text-[var(--jx-text-2)] break-words">{row.help.bn}</p>
                      </div>
                    ))
                  )}
                </div>
              </SmoothAccordion>
            </div>
          </section>

          {/* Activity list */}
          <ActivityList events={recentNewestFirst} />
        </>
      )}

      {/* Honest privacy footer */}
      <footer className="rounded-[18px] bg-[var(--jx-surface)] border border-[var(--jx-border)] p-4 flex items-start gap-3 text-[11px] text-[var(--jx-text-2)] leading-[1.5]">
        <ShieldCheck className="w-4 h-4 text-[var(--jx-accent)] shrink-0 mt-0.5" />
        <div className="space-y-1.5 min-w-0">
          <p className="break-words">
            <strong className="text-[var(--jx-text)]">Local-first analytics:</strong> Requests made on this phone update live from your local ledger. Live balance checks work for OpenRouter (30s) and DeepSeek (60s); other providers do not expose usage to normal keys.
          </p>
          <p className="break-words">
            Prompts, story text, keys, and endpoints are never logged. Anonymous stats sharing can be toggled under{' '}
            {onOpenSharingSetting ? (
              <button
                type="button"
                onClick={onOpenSharingSetting}
                className="text-[var(--jx-accent)] font-semibold hover:underline"
              >
                Data &amp; Storage
              </button>
            ) : (
              <span className="font-semibold text-[var(--jx-text)]">Settings → Data &amp; Storage</span>
            )}
            .
          </p>
          {stats && (
            <p className="text-[10px] font-mono text-[var(--jx-text-3)]">
              {stats.persistent ? 'IndexedDB' : 'Session memory'} · {stats.eventCount} events · ~{Math.max(1, Math.round(stats.approxBytes / 1024))} KB
            </p>
          )}
        </div>
      </footer>

      <ConfirmBottomSheet
        open={clearOpen}
        title="Clear local usage history?"
        description="This removes all recorded request stats and rollups on this phone. Your API keys and saved projects are not affected."
        confirmLabel="Clear history"
        destructive
        onConfirm={() => void handleClearConfirm()}
        onCancel={() => setClearOpen(false)}
      />
    </div>
  );
}

function SummaryTile({
  label,
  value,
  delta,
  sub,
}: {
  label: string;
  value: string;
  delta?: string | null;
  sub?: string;
}) {
  return (
    <div className="rounded-[18px] bg-[var(--jx-surface)] border border-[var(--jx-border)] p-3.5 space-y-1 min-w-0">
      <div className="flex items-center justify-between gap-1">
        <span className="text-[11px] text-[var(--jx-text-2)] truncate">{label}</span>
        {delta && (
          <span className="text-[10px] font-mono text-[var(--jx-text-3)] shrink-0">{delta}</span>
        )}
      </div>
      <p className="text-base font-display font-bold text-[var(--jx-text)] truncate">{value}</p>
      {sub && <p className="text-[10px] text-[var(--jx-text-3)] truncate">{sub}</p>}
    </div>
  );
}
