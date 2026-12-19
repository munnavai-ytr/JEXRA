'use client';

import React, { useEffect, useRef, useState } from 'react';
import { CheckCircle2, ChevronDown, ChevronUp, XCircle } from 'lucide-react';
import { getProvider } from '@/lib/ai/providers';
import { kindHelp } from '@/lib/ai/usage/aggregate';
import type { UsageEvent } from '@/lib/ai/usage/types';

function formatRelative(ts: number): string {
  const diffSec = Math.max(0, Math.round((Date.now() - ts) / 1000));
  if (diffSec < 10) return 'just now';
  if (diffSec < 60) return `${diffSec}s ago`;
  if (diffSec < 3600) return `${Math.floor(diffSec / 60)}m ago`;
  if (diffSec < 86400) return `${Math.floor(diffSec / 3600)}h ago`;
  return `${Math.floor(diffSec / 86400)}d ago`;
}

function fmtMs(ms: number): string {
  if (ms >= 1000) return `${(ms / 1000).toFixed(1)}s`;
  return `${Math.round(ms)}ms`;
}

export function ActivityList({
  events,
}: {
  events: readonly UsageEvent[];
}) {
  const [limit, setLimit] = useState(20);
  const [expandedKey, setExpandedKey] = useState<string | null>(null);
  const [liveMessage, setLiveMessage] = useState('');
  const newestSeenRef = useRef<number>(events[0]?.ts ?? 0);
  const [freshAfterTs, setFreshAfterTs] = useState<number>(events[0]?.ts ?? 0);

  // Highlight newly arriving rows gently for ~1.2s and announce politely
  useEffect(() => {
    const newest = events[0];
    if (!newest) return;
    if (newest.ts > newestSeenRef.current) {
      const prevTs = newestSeenRef.current;
      newestSeenRef.current = newest.ts;
      const announce = `${newest.providerId} ${newest.model || newest.op} ${
        newest.ok ? 'succeeded' : `failed (${newest.kind ?? 'error'})`
      } in ${fmtMs(newest.ms)}`;
      const t0 = setTimeout(() => {
        setFreshAfterTs(prevTs);
        setLiveMessage(announce);
      }, 0);
      const t1 = setTimeout(() => setFreshAfterTs(newest.ts), 1200);
      return () => {
        clearTimeout(t0);
        clearTimeout(t1);
      };
    }
  }, [events]);

  const capped = events.slice(0, Math.min(100, limit));

  return (
    <section className="space-y-2" aria-label="Recent API activity">
      <div className="sr-only" aria-live="polite" aria-atomic="true">
        {liveMessage}
      </div>

      <div className="flex items-center justify-between px-1">
        <h2 className="text-[11px] font-semibold tracking-wider uppercase text-[var(--jx-text-3)]">
          Recent activity
        </h2>
        <span className="text-[10px] text-[var(--jx-text-3)]">
          {events.length > 0 ? `Showing ${capped.length} of ${Math.min(events.length, 100)}` : ''}
        </span>
      </div>

      {capped.length === 0 ? (
        <div className="rounded-[18px] bg-[var(--jx-surface)] border border-[var(--jx-border)] p-4 text-center text-xs text-[var(--jx-text-2)]">
          No requests recorded in this range yet.
        </div>
      ) : (
        <div className="rounded-[18px] bg-[var(--jx-surface)] border border-[var(--jx-border)] overflow-hidden divide-y divide-[var(--jx-border)]">
          {capped.map((ev, idx) => {
            const rowKey = `${ev.id ?? ev.ts}-${idx}`;
            const isOpen = expandedKey === rowKey;
            const isFresh = freshAfterTs > 0 && ev.ts > freshAfterTs;
            const provider = getProvider(ev.providerId);
            const help = !ev.ok ? kindHelp(ev.kind ?? 'model') : null;
            const totalTok = (ev.tokensIn ?? 0) + (ev.tokensOut ?? 0);

            return (
              <div
                key={rowKey}
                className={`transition-colors duration-700 motion-reduce:transition-none ${
                  isFresh ? 'bg-[var(--jx-accent)]/10' : ''
                }`}
              >
                <button
                  type="button"
                  onClick={() => setExpandedKey(isOpen ? null : rowKey)}
                  aria-expanded={isOpen}
                  className="w-full min-h-[52px] px-3.5 py-2.5 text-left flex items-center gap-2.5 hover:bg-[var(--jx-surface-2)]/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[var(--jx-accent)]"
                >
                  {ev.ok ? (
                    <CheckCircle2 className="w-4 h-4 text-emerald-500 shrink-0" />
                  ) : (
                    <XCircle className="w-4 h-4 text-rose-500 shrink-0" />
                  )}

                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5 min-w-0">
                      <span className="text-xs font-medium text-[var(--jx-text)] truncate">
                        {ev.model || (ev.op === 'models' ? 'Model list' : ev.op === 'test' ? 'Key test' : 'Request')}
                      </span>
                      {ev.op !== 'chat' && (
                        <span className="text-[10px] text-[var(--jx-text-3)] uppercase shrink-0">
                          {ev.op}
                        </span>
                      )}
                    </div>
                    <div className="flex flex-wrap items-center gap-x-2 text-[11px] text-[var(--jx-text-2)]">
                      <span>{provider.name.replace(/\s*\(.*\)/, '')}</span>
                      {!ev.ok && ev.kind && <span className="text-rose-500">{ev.kind}</span>}
                      <span>{formatRelative(ev.ts)}</span>
                    </div>
                  </div>

                  <div className="text-right shrink-0 space-y-0.5">
                    <p className="text-[11px] font-mono text-[var(--jx-text)]">{fmtMs(ev.ms)}</p>
                    {totalTok > 0 && (
                      <p className="text-[10px] font-mono text-[var(--jx-text-3)]">{totalTok} tok</p>
                    )}
                  </div>

                  {isOpen ? (
                    <ChevronUp className="w-3.5 h-3.5 text-[var(--jx-text-3)] shrink-0" />
                  ) : (
                    <ChevronDown className="w-3.5 h-3.5 text-[var(--jx-text-3)] shrink-0" />
                  )}
                </button>

                {isOpen && (
                  <div className="px-4 pb-3 pt-1 bg-[var(--jx-surface-2)]/40 space-y-2 text-[11px]">
                    <div className="grid grid-cols-2 gap-x-4 gap-y-1 text-[var(--jx-text-2)]">
                      <div>
                        <span className="text-[var(--jx-text-3)]">Time: </span>
                        <span className="font-mono text-[var(--jx-text)]">
                          {new Date(ev.ts).toLocaleString()}
                        </span>
                      </div>
                      {ev.status !== undefined && (
                        <div>
                          <span className="text-[var(--jx-text-3)]">HTTP: </span>
                          <span className="font-mono text-[var(--jx-text)]">{ev.status}</span>
                        </div>
                      )}
                      {ev.attempt !== undefined && (
                        <div>
                          <span className="text-[var(--jx-text-3)]">Attempt: </span>
                          <span className="font-mono text-[var(--jx-text)]">{ev.attempt}</span>
                        </div>
                      )}
                      {ev.finish && (
                        <div>
                          <span className="text-[var(--jx-text-3)]">Finish: </span>
                          <span className="font-mono text-[var(--jx-text)]">{ev.finish}</span>
                        </div>
                      )}
                      {(ev.tokensIn !== undefined || ev.tokensOut !== undefined) && (
                        <div>
                          <span className="text-[var(--jx-text-3)]">Tokens: </span>
                          <span className="font-mono text-[var(--jx-text)]">
                            {ev.tokensIn ?? 0} in / {ev.tokensOut ?? 0} out
                          </span>
                        </div>
                      )}
                      {ev.costUsd !== undefined && (
                        <div>
                          <span className="text-[var(--jx-text-3)]">Est. cost: </span>
                          <span className="font-mono text-[var(--jx-text)]">
                            ${ev.costUsd.toFixed(6)}
                          </span>
                        </div>
                      )}
                    </div>
                    {help && (
                      <div className="rounded-xl bg-rose-500/10 border border-rose-500/25 p-2.5 space-y-0.5 leading-[1.45]">
                        <p className="font-semibold text-rose-500">{help.title}</p>
                        <p className="text-[var(--jx-text)] break-words">{help.en}</p>
                        <p className="text-[var(--jx-text-2)] break-words">{help.bn}</p>
                      </div>
                    )}
                  </div>
                )}
              </div>
            );
          })}

          {events.length > capped.length && capped.length < 100 && (
            <button
              type="button"
              onClick={() => setLimit((n) => Math.min(100, n + 20))}
              className="w-full min-h-[44px] text-xs font-semibold text-[var(--jx-accent)] hover:bg-[var(--jx-surface-2)]/60"
            >
              Show more ({Math.min(100, events.length) - capped.length} left)
            </button>
          )}
        </div>
      )}
    </section>
  );
}
