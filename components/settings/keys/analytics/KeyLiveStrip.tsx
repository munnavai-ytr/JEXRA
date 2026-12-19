'use client';

import React from 'react';
import {
  AlertTriangle,
  ExternalLink,
  KeyRound,
  Loader2,
  RefreshCw,
} from 'lucide-react';
import { getProvider } from '@/lib/ai/providers';
import type { SavedKey } from '@/lib/ai/types';
import {
  buildMinuteSparkline,
  deriveKeyDisplayState,
  type KeyDisplayState,
} from '@/lib/ai/usage/aggregate';
import { supportsLiveBalance } from '@/lib/ai/usage/live';
import type { UsageEvent } from '@/lib/ai/usage/types';
import type { KeyLiveEntry } from '@/lib/ai/usage/useLiveStatus';
import { ProviderAvatar } from '../ProviderAvatar';
import { Sparkline } from './UsageCharts';

function formatRelative(ts?: number | null): string {
  if (!ts) return 'never';
  const diffSec = Math.max(0, Math.round((Date.now() - ts) / 1000));
  if (diffSec < 60) return 'just now';
  if (diffSec < 3600) return `${Math.floor(diffSec / 60)}m ago`;
  if (diffSec < 86400) return `${Math.floor(diffSec / 3600)}h ago`;
  return `${Math.floor(diffSec / 86400)}d ago`;
}

const STATE_BADGE: Record<KeyDisplayState, { label: string; cls: string }> = {
  ok: { label: 'Active', cls: 'text-emerald-600 dark:text-emerald-400' },
  idle: { label: 'Ready', cls: 'text-[var(--jx-text-3)]' },
  missing: { label: 'Key needed', cls: 'text-amber-600 dark:text-amber-400' },
  credits: { label: 'Low credit', cls: 'text-rose-500' },
  auth: { label: 'Key rejected', cls: 'text-rose-500' },
  rate: { label: 'Rate limit', cls: 'text-amber-600 dark:text-amber-400' },
  cors: { label: 'Blocked', cls: 'text-rose-500' },
};

export function KeyLiveStrip({
  keys,
  missingSecrets,
  liveEntries,
  recentEvents,
  now,
  onCheckNow,
  onReplaceKey,
}: {
  keys: readonly SavedKey[];
  missingSecrets: Record<string, boolean>;
  liveEntries: Record<string, KeyLiveEntry>;
  recentEvents: readonly UsageEvent[];
  now: number;
  onCheckNow: (keyId: string) => void;
  onReplaceKey: (k: SavedKey) => void;
}) {
  if (keys.length === 0) return null;

  return (
    <section aria-label="API key live status" className="space-y-2">
      <div className="flex items-center justify-between px-1">
        <h2 className="text-[11px] font-semibold tracking-wider uppercase text-[var(--jx-text-3)]">
          Keys status
        </h2>
        <span className="text-[10px] text-[var(--jx-text-3)]">Swipe →</span>
      </div>

      <div className="flex gap-2.5 overflow-x-auto snap-x snap-mandatory pb-1 -mx-1 px-1">
        {keys.map((k) => {
          const provider = getProvider(k.providerId);
          const liveSupported = supportsLiveBalance(k.providerId);
          const liveEntry = liveEntries[k.id];
          const liveRes = liveEntry?.result;
          const missing = Boolean(missingSecrets[k.id]);
          const keyEvents = recentEvents.filter((e) => e.keyId === k.id && e.op === 'chat');
          const spark = buildMinuteSparkline(recentEvents, k.id, now);
          const displayState = deriveKeyDisplayState({
            missingSecret: missing,
            live:
              liveRes && liveRes.supported && liveRes.ok
                ? {
                    supported: true,
                    ok: true,
                    keyId: k.id,
                    providerId: k.providerId,
                    openrouter: liveRes.openrouter,
                    deepseek: liveRes.deepseek,
                  }
                : undefined,
            recentEvents: keyEvents,
          });
          const badge = STATE_BADGE[displayState];
          const dashboardHref = provider.dashboardUrl || provider.keyUrl || '';

          return (
            <div
              key={k.id}
              className="snap-start shrink-0 w-[262px] rounded-[18px] bg-[var(--jx-surface)] border border-[var(--jx-border)] p-3.5 flex flex-col justify-between gap-2.5"
            >
              <div className="space-y-2">
                <div className="flex items-center gap-2.5 min-w-0">
                  <ProviderAvatar providerId={k.providerId} size="sm" />
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5 min-w-0">
                      <span className="text-xs font-semibold text-[var(--jx-text)] truncate">
                        {k.label}
                      </span>
                      <span className="text-[10px] font-mono text-[var(--jx-text-3)] shrink-0">
                        ••••{k.last4}
                      </span>
                    </div>
                    <p className={`text-[11px] font-medium leading-[1.35] ${badge.cls}`}>
                      {badge.label}
                    </p>
                  </div>
                </div>

                {missing ? (
                  <div className="rounded-xl bg-amber-500/10 border border-amber-500/30 p-2.5 text-[11px] text-amber-700 dark:text-amber-300 leading-[1.45] flex items-start gap-2">
                    <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                    <span>Session key missing — re-enter to check live status.</span>
                  </div>
                ) : liveSupported ? (
                  liveRes && liveRes.supported && liveRes.ok && liveRes.openrouter ? (
                    <div className="space-y-1.5 text-[11px]">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[var(--jx-text-2)]">
                          {liveRes.openrouter.limit !== null ? 'Remaining' : 'Total used'}
                        </span>
                        <span className="font-mono font-semibold text-[var(--jx-text)]">
                          {liveRes.openrouter.limit !== null && liveRes.openrouter.limitRemaining !== null
                            ? `$${liveRes.openrouter.limitRemaining.toFixed(2)} / $${liveRes.openrouter.limit.toFixed(2)}`
                            : `$${liveRes.openrouter.usage.toFixed(3)}`}
                        </span>
                      </div>
                      {liveRes.openrouter.limit !== null &&
                        liveRes.openrouter.limit > 0 &&
                        liveRes.openrouter.limitRemaining !== null && (
                          <div className="h-1.5 w-full rounded-full bg-[var(--jx-surface-2)] overflow-hidden">
                            <div
                              className={`h-full rounded-full transition-all duration-300 ${
                                liveRes.openrouter.limitRemaining / liveRes.openrouter.limit < 0.1
                                  ? 'bg-rose-500'
                                  : 'bg-[var(--jx-accent)]'
                              }`}
                              style={{
                                width: `${Math.max(
                                  2,
                                  Math.min(
                                    100,
                                    (liveRes.openrouter.limitRemaining / liveRes.openrouter.limit) * 100
                                  )
                                )}%`,
                              }}
                            />
                          </div>
                        )}
                      <div className="flex flex-wrap gap-x-2.5 gap-y-0.5 text-[10px] text-[var(--jx-text-3)]">
                        {liveRes.openrouter.usageDaily !== undefined && (
                          <span>Today ${liveRes.openrouter.usageDaily.toFixed(3)}</span>
                        )}
                        {liveRes.openrouter.usageWeekly !== undefined && (
                          <span>7d ${liveRes.openrouter.usageWeekly.toFixed(3)}</span>
                        )}
                        {liveRes.openrouter.usageMonthly !== undefined && (
                          <span>30d ${liveRes.openrouter.usageMonthly.toFixed(3)}</span>
                        )}
                        {liveRes.openrouter.isFreeTier && (
                          <span className="text-[var(--jx-accent)] font-medium">Free tier</span>
                        )}
                      </div>
                    </div>
                  ) : liveRes && liveRes.supported && liveRes.ok && liveRes.deepseek ? (
                    <div className="space-y-1 text-[11px]">
                      {liveRes.deepseek.balances.length > 0 ? (
                        liveRes.deepseek.balances.map((b) => (
                          <div key={b.currency} className="flex items-center justify-between gap-2">
                            <span className="text-[var(--jx-text-2)]">{b.currency} balance</span>
                            <span className="font-mono font-semibold text-[var(--jx-text)]">
                              {b.totalBalance.toFixed(2)}
                            </span>
                          </div>
                        ))
                      ) : (
                        <p className="text-[var(--jx-text-2)]">Balance reported empty.</p>
                      )}
                      <p
                        className={`text-[10px] font-medium ${
                          liveRes.deepseek.isAvailable
                            ? 'text-emerald-600 dark:text-emerald-400'
                            : 'text-rose-500'
                        }`}
                      >
                        {liveRes.deepseek.isAvailable ? 'Available for requests' : 'Top-up needed'}
                      </p>
                    </div>
                  ) : liveRes && liveRes.supported && !liveRes.ok ? (
                    <p className="text-[11px] text-rose-500 leading-[1.4] break-words">
                      {liveRes.message}
                    </p>
                  ) : (
                    <p className="text-[11px] text-[var(--jx-text-3)] leading-[1.4]">
                      {liveEntry?.checking ? 'Checking live balance...' : 'Tap check for live credit.'}
                    </p>
                  )
                ) : (
                  <div className="space-y-1 text-[11px] text-[var(--jx-text-2)] leading-[1.4]">
                    <p>No live balance API with a normal key.</p>
                    {dashboardHref && (
                      <a
                        href={dashboardHref}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 text-[var(--jx-accent)] font-medium hover:underline"
                      >
                        <span>Open provider dashboard</span>
                        <ExternalLink className="w-3 h-3" />
                      </a>
                    )}
                  </div>
                )}
              </div>

              <div className="space-y-2 pt-1 border-t border-[var(--jx-border)]">
                <Sparkline values={spark} label={`${k.label} requests last 60 minutes`} />
                <div className="flex items-center justify-between gap-2 text-[10px] text-[var(--jx-text-3)]">
                  <span>Used {formatRelative(k.lastUsedAt)}</span>
                  {missing ? (
                    <button
                      type="button"
                      onClick={() => onReplaceKey(k)}
                      className="min-h-[32px] px-2.5 rounded-lg bg-amber-500/15 text-amber-700 dark:text-amber-300 font-semibold inline-flex items-center gap-1"
                    >
                      <KeyRound className="w-3 h-3" />
                      <span>Re-enter</span>
                    </button>
                  ) : liveSupported ? (
                    <button
                      type="button"
                      disabled={Boolean(liveEntry?.checking)}
                      onClick={() => onCheckNow(k.id)}
                      className="min-h-[32px] px-2.5 rounded-lg bg-[var(--jx-surface-2)] border border-[var(--jx-border)] text-[var(--jx-text)] font-medium inline-flex items-center gap-1 disabled:opacity-50"
                    >
                      {liveEntry?.checking ? (
                        <Loader2 className="w-3 h-3 animate-spin" />
                      ) : (
                        <RefreshCw className="w-3 h-3" />
                      )}
                      <span>Check</span>
                    </button>
                  ) : null}
                </div>
              </div>
            </div>
          );
        })}
      </div>
    </section>
  );
}
