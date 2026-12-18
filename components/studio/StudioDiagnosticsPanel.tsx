'use client';

import React, { useEffect, useState } from 'react';
import { Bug, Check, ChevronDown, ChevronUp, Copy, Trash2 } from 'lucide-react';
import {
  diagClear,
  diagSnapshot,
  formatDiag,
  formatDiagTime,
  subscribeDiag,
  type DiagEvent,
} from '@/lib/shortkit/engine/diag';
import { characterCacheStats } from '@/lib/shortkit/engine/kitCaches';

export const StudioDiagnosticsPanel = React.memo(function StudioDiagnosticsPanel({
  textures,
  geometries,
  heapMb,
}: {
  textures: number;
  geometries: number;
  heapMb: number | null;
}) {
  const [expanded, setExpanded] = useState<boolean>(false);
  const [events, setEvents] = useState<DiagEvent[]>(() => diagSnapshot());
  const [copied, setCopied] = useState<boolean>(false);

  useEffect(() => {
    return subscribeDiag(() => {
      setEvents(diagSnapshot());
    });
  }, []);

  const cacheTotal = characterCacheStats().total;
  const heapPart = heapMb === null ? 'n/a' : `${heapMb.toFixed(1)} MB`;
  const summaryLine = `Textures ${textures} · Geometries ${geometries} · Character cache entries ${cacheTotal} · Heap ${heapPart}`;

  const handleCopy = async () => {
    const text = formatDiag([...events].reverse(), summaryLine);
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      // ignore clipboard errors
    }
  };

  const newestFirst = [...events].reverse();

  return (
    <section className="rounded-2xl bg-[var(--jx-surface)] border border-[var(--jx-border)] p-4 space-y-2.5">
      <button
        type="button"
        onClick={() => setExpanded((v) => !v)}
        className="w-full flex items-center justify-between gap-2 text-left"
      >
        <div className="min-w-0">
          <div className="text-xs font-semibold uppercase tracking-wider text-[var(--jx-text-2)] flex items-center gap-1.5">
            <Bug className="w-3.5 h-3.5 shrink-0" />
            <span>Diagnostics ({events.length})</span>
          </div>
          <div className="text-[11px] font-mono text-[var(--jx-text)] truncate mt-0.5">
            {summaryLine}
          </div>
        </div>
        {expanded ? (
          <ChevronUp className="w-4 h-4 text-[var(--jx-text-2)] shrink-0" />
        ) : (
          <ChevronDown className="w-4 h-4 text-[var(--jx-text-2)] shrink-0" />
        )}
      </button>

      {expanded && (
        <div className="space-y-2 pt-2 border-t border-[var(--jx-border)]">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] font-mono text-[var(--jx-text-2)]">
              Last {events.length} events (newest first)
            </span>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={handleCopy}
                className="rounded-lg bg-[var(--jx-surface-2)] border border-[var(--jx-border)] px-2.5 py-1 text-[11px] font-semibold text-[var(--jx-text)] inline-flex items-center gap-1"
              >
                {copied ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
                <span>{copied ? 'Copied' : 'Copy diagnostics'}</span>
              </button>
              <button
                type="button"
                onClick={() => diagClear()}
                className="rounded-lg bg-[var(--jx-surface-2)] border border-[var(--jx-border)] px-2.5 py-1 text-[11px] font-semibold text-[var(--jx-text-2)] inline-flex items-center gap-1"
              >
                <Trash2 className="w-3 h-3" />
                <span>Clear</span>
              </button>
            </div>
          </div>

          <div className="max-h-56 overflow-y-auto rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] p-2.5 font-mono text-[10px] leading-relaxed space-y-1">
            {newestFirst.length === 0 ? (
              <div className="text-[var(--jx-text-2)]">No diagnostic events yet.</div>
            ) : (
              newestFirst.map((evt, idx) => (
                <div
                  key={`${evt.t}-${idx}`}
                  className={
                    evt.kind === 'error' ||
                    evt.kind === 'budget' ||
                    evt.kind === 'context-lost'
                      ? 'text-red-600 dark:text-red-400 break-words'
                      : evt.kind === 'heat'
                        ? 'text-amber-700 dark:text-amber-300 break-words'
                        : 'text-[var(--jx-text)] break-words'
                  }
                >
                  [{formatDiagTime(evt.t)}] <span className="font-semibold">{evt.kind}</span>:{' '}
                  {evt.message}
                  {evt.data ? ` ${JSON.stringify(evt.data)}` : ''}
                </div>
              ))
            )}
          </div>
        </div>
      )}
    </section>
  );
});
