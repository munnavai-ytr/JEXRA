'use client';

import React, { useMemo, useState } from 'react';
import { Table as TableIcon, BarChart3 } from 'lucide-react';
import type { TimeBucket, UsageRange } from '@/lib/ai/usage/aggregate';

function fmtCompact(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1)}k`;
  return String(Math.round(n));
}

function fmtMs(ms: number): string {
  if (ms >= 1000) return `${(ms / 1000).toFixed(1)}s`;
  return `${Math.round(ms)}ms`;
}

export function Sparkline({
  values,
  label = 'Requests in last 60 minutes',
}: {
  values: readonly number[];
  label?: string;
}) {
  const max = useMemo(() => Math.max(1, ...values), [values]);
  const total = useMemo(() => values.reduce((a, b) => a + b, 0), [values]);
  // Group into max 30 bars to keep SVG element count low
  const bars = useMemo(() => {
    if (values.length <= 30) return values;
    const out: number[] = [];
    const step = Math.ceil(values.length / 30);
    for (let i = 0; i < values.length; i += step) {
      let sum = 0;
      for (let j = i; j < Math.min(values.length, i + step); j++) sum += values[j];
      out.push(sum);
    }
    return out;
  }, [values]);
  const barMax = useMemo(() => Math.max(1, ...bars), [bars]);

  return (
    <div className="w-full" aria-label={`${label}: ${total} total (peak ${max}/min)`}>
      <svg
        viewBox={`0 0 ${bars.length * 4} 20`}
        className="w-full h-5 overflow-visible"
        role="img"
        aria-hidden="true"
      >
        {bars.map((v, idx) => {
          const h = v > 0 ? Math.max(2, Math.round((v / barMax) * 18)) : 1;
          return (
            <rect
              key={idx}
              x={idx * 4 + 0.5}
              y={20 - h}
              width={2.6}
              height={h}
              rx={1}
              fill={v > 0 ? 'var(--jx-accent)' : 'var(--jx-border)'}
              opacity={v > 0 ? 0.9 : 0.45}
            />
          );
        })}
      </svg>
    </div>
  );
}

export function UsageCharts({
  buckets,
  range,
  latencyPointCount,
  tokensTotal,
}: {
  buckets: readonly TimeBucket[];
  range: UsageRange;
  latencyPointCount: number;
  tokensTotal: number;
}) {
  const [reqTable, setReqTable] = useState(false);
  const [latTable, setLatTable] = useState(false);
  const [tokTable, setTokTable] = useState(false);
  const [activeReqIdx, setActiveReqIdx] = useState<number | null>(null);
  const [activeLatIdx, setActiveLatIdx] = useState<number | null>(null);
  const [activeTokIdx, setActiveTokIdx] = useState<number | null>(null);

  // Downsample 1h 60 buckets -> 30 bars to keep SVG element count well under budget
  const displayBuckets = useMemo(() => {
    if (buckets.length <= 30) return buckets;
    const out: TimeBucket[] = [];
    const step = Math.ceil(buckets.length / 30);
    for (let i = 0; i < buckets.length; i += step) {
      const slice = buckets.slice(i, i + step);
      const ok = slice.reduce((s, b) => s + b.ok, 0);
      const err = slice.reduce((s, b) => s + b.err, 0);
      const tokensIn = slice.reduce((s, b) => s + b.tokensIn, 0);
      const tokensOut = slice.reduce((s, b) => s + b.tokensOut, 0);
      const lats = slice.filter((b) => b.latencyCount > 0);
      const latencyP50 = lats.length > 0 ? Math.round(lats.reduce((s, b) => s + b.latencyP50, 0) / lats.length) : 0;
      const latencyP95 = lats.length > 0 ? Math.max(...lats.map((b) => b.latencyP95)) : 0;
      out.push({
        ts: slice[0].ts,
        label: slice[0].label,
        ok,
        err,
        total: ok + err,
        latencyP50,
        latencyP95,
        latencyCount: lats.reduce((s, b) => s + b.latencyCount, 0),
        tokensIn,
        tokensOut,
      });
    }
    return out;
  }, [buckets]);

  const maxReq = useMemo(
    () => Math.max(1, ...displayBuckets.map((b) => b.total)),
    [displayBuckets]
  );

  const showLatency = range !== '1h' && latencyPointCount >= 5;
  const latPoints = useMemo(
    () =>
      displayBuckets
        .map((b, i) => ({ ...b, i }))
        .filter((b) => b.latencyCount > 0),
    [displayBuckets]
  );
  const maxLat = useMemo(
    () => Math.max(500, ...latPoints.map((b) => Math.max(b.latencyP50, b.latencyP95))),
    [latPoints]
  );

  const showTokens = range !== '1h' && tokensTotal > 0;
  const maxTok = useMemo(
    () => Math.max(1, ...displayBuckets.map((b) => b.tokensIn + b.tokensOut)),
    [displayBuckets]
  );

  const totalOk = displayBuckets.reduce((s, b) => s + b.ok, 0);
  const totalErr = displayBuckets.reduce((s, b) => s + b.err, 0);
  const width = 320;
  const height = 104;
  const padX = 6;
  const padY = 10;
  const innerW = width - padX * 2;
  const innerH = height - padY * 2;
  const slotW = displayBuckets.length > 0 ? innerW / displayBuckets.length : innerW;
  const barW = Math.max(3, slotW * 0.68);

  const latPath = (field: 'latencyP50' | 'latencyP95') => {
    if (latPoints.length < 2) return '';
    return latPoints
      .map((p, idx) => {
        const x = padX + p.i * slotW + slotW / 2;
        const y = padY + innerH - (p[field] / maxLat) * innerH;
        return `${idx === 0 ? 'M' : 'L'}${x.toFixed(1)},${y.toFixed(1)}`;
      })
      .join(' ');
  };

  const firstLabel = displayBuckets[0]?.label ?? '';
  const midLabel = displayBuckets[Math.floor(displayBuckets.length / 2)]?.label ?? '';
  const lastLabel = displayBuckets[displayBuckets.length - 1]?.label ?? '';

  return (
    <div className="space-y-3">
      {/* Requests over time */}
      <div className="rounded-[18px] bg-[var(--jx-surface)] border border-[var(--jx-border)] p-4 space-y-2.5">
        <div className="flex items-center justify-between gap-2">
          <div>
            <h3 className="text-xs font-semibold text-[var(--jx-text)]">Requests over time</h3>
            <p className="text-[11px] text-[var(--jx-text-3)] sr-only">
              {totalOk} succeeded and {totalErr} failed in this range.
            </p>
            <div className="flex items-center gap-3 mt-0.5 text-[10px] text-[var(--jx-text-2)]">
              <span className="inline-flex items-center gap-1">
                <span className="w-2 h-2 rounded-xs bg-[var(--jx-accent)] inline-block" />
                OK ({totalOk})
              </span>
              <span className="inline-flex items-center gap-1">
                <span className="w-2 h-2 rounded-xs bg-rose-500 inline-block" />
                Error ({totalErr})
              </span>
            </div>
          </div>
          <button
            type="button"
            onClick={() => setReqTable((v) => !v)}
            aria-label={reqTable ? 'View requests chart' : 'View requests as table'}
            className="min-h-[36px] px-2.5 rounded-lg border border-[var(--jx-border)] bg-[var(--jx-surface-2)] text-[11px] font-medium text-[var(--jx-text-2)] inline-flex items-center gap-1.5 hover:text-[var(--jx-text)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
          >
            {reqTable ? <BarChart3 className="w-3.5 h-3.5" /> : <TableIcon className="w-3.5 h-3.5" />}
            <span>{reqTable ? 'Chart' : 'Table'}</span>
          </button>
        </div>

        {activeReqIdx !== null && displayBuckets[activeReqIdx] && !reqTable && (
          <div className="text-[11px] text-[var(--jx-text-2)] bg-[var(--jx-surface-2)] rounded-lg px-2.5 py-1.5 flex items-center justify-between gap-2">
            <span className="font-mono text-[var(--jx-text)]">
              {displayBuckets[activeReqIdx].label}
            </span>
            <span>
              {displayBuckets[activeReqIdx].ok} ok · {displayBuckets[activeReqIdx].err} err
            </span>
          </div>
        )}

        {reqTable ? (
          <div className="max-h-48 overflow-auto rounded-lg border border-[var(--jx-border)]">
            <table className="w-full text-[11px] text-left">
              <thead className="bg-[var(--jx-surface-2)] text-[var(--jx-text-2)]">
                <tr>
                  <th className="px-2.5 py-1.5 font-medium">Time</th>
                  <th className="px-2.5 py-1.5 font-medium text-right">OK</th>
                  <th className="px-2.5 py-1.5 font-medium text-right">Error</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--jx-border)]">
                {displayBuckets.filter((b) => b.total > 0).map((b) => (
                  <tr key={b.ts}>
                    <td className="px-2.5 py-1.5 font-mono text-[var(--jx-text)]">{b.label}</td>
                    <td className="px-2.5 py-1.5 text-right text-emerald-500">{b.ok}</td>
                    <td className="px-2.5 py-1.5 text-right text-rose-500">{b.err}</td>
                  </tr>
                ))}
                {displayBuckets.every((b) => b.total === 0) && (
                  <tr>
                    <td colSpan={3} className="px-2.5 py-3 text-center text-[var(--jx-text-3)]">
                      No requests in this range.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        ) : (
          <div>
            <svg viewBox={`0 0 ${width} ${height}`} className="w-full h-28" role="img" aria-label="Requests stacked bar chart">
              <line x1={padX} y1={padY + innerH} x2={width - padX} y2={padY + innerH} stroke="var(--jx-border)" strokeWidth={1} />
              {displayBuckets.map((b, i) => {
                const x = padX + i * slotW + (slotW - barW) / 2;
                const okH = b.ok > 0 ? Math.max(2, (b.ok / maxReq) * innerH) : 0;
                const errH = b.err > 0 ? Math.max(2, (b.err / maxReq) * innerH) : 0;
                const okY = padY + innerH - okH;
                const errY = okY - errH;
                return (
                  <g
                    key={b.ts}
                    onMouseEnter={() => setActiveReqIdx(i)}
                    onMouseLeave={() => setActiveReqIdx(null)}
                    onClick={() => setActiveReqIdx(activeReqIdx === i ? null : i)}
                    className="cursor-pointer"
                  >
                    <rect x={padX + i * slotW} y={padY} width={slotW} height={innerH} fill="transparent" />
                    {okH > 0 && (
                      <rect x={x} y={okY} width={barW} height={okH} rx={1.5} fill="var(--jx-accent)" opacity={activeReqIdx === i ? 1 : 0.85} />
                    )}
                    {errH > 0 && (
                      <rect x={x} y={errY} width={barW} height={errH} rx={1.5} fill="#f43f5e" opacity={activeReqIdx === i ? 1 : 0.9} />
                    )}
                  </g>
                );
              })}
            </svg>
            <div className="flex items-center justify-between text-[10px] font-mono text-[var(--jx-text-3)] px-1">
              <span>{firstLabel}</span>
              <span>{midLabel}</span>
              <span>{lastLabel}</span>
            </div>
          </div>
        )}
      </div>

      {/* Latency p50 / p95 */}
      {showLatency && (
        <div className="rounded-[18px] bg-[var(--jx-surface)] border border-[var(--jx-border)] p-4 space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <div>
              <h3 className="text-xs font-semibold text-[var(--jx-text)]">Latency (p50 / p95)</h3>
              <div className="flex items-center gap-3 mt-0.5 text-[10px] text-[var(--jx-text-2)]">
                <span className="inline-flex items-center gap-1">
                  <span className="w-3 h-0.5 bg-[var(--jx-accent)] inline-block" />
                  Median (p50)
                </span>
                <span className="inline-flex items-center gap-1">
                  <span className="w-3 h-0.5 border-t border-dashed border-amber-500 inline-block" />
                  Slow (p95)
                </span>
              </div>
            </div>
            <button
              type="button"
              onClick={() => setLatTable((v) => !v)}
              className="min-h-[36px] px-2.5 rounded-lg border border-[var(--jx-border)] bg-[var(--jx-surface-2)] text-[11px] font-medium text-[var(--jx-text-2)] inline-flex items-center gap-1.5"
            >
              {latTable ? <BarChart3 className="w-3.5 h-3.5" /> : <TableIcon className="w-3.5 h-3.5" />}
              <span>{latTable ? 'Chart' : 'Table'}</span>
            </button>
          </div>

          {activeLatIdx !== null && displayBuckets[activeLatIdx] && !latTable && (
            <div className="text-[11px] text-[var(--jx-text-2)] bg-[var(--jx-surface-2)] rounded-lg px-2.5 py-1.5 flex items-center justify-between gap-2">
              <span className="font-mono text-[var(--jx-text)]">{displayBuckets[activeLatIdx].label}</span>
              <span>
                p50 {fmtMs(displayBuckets[activeLatIdx].latencyP50)} · p95 {fmtMs(displayBuckets[activeLatIdx].latencyP95)}
              </span>
            </div>
          )}

          {latTable ? (
            <div className="max-h-48 overflow-auto rounded-lg border border-[var(--jx-border)]">
              <table className="w-full text-[11px] text-left">
                <thead className="bg-[var(--jx-surface-2)] text-[var(--jx-text-2)]">
                  <tr>
                    <th className="px-2.5 py-1.5 font-medium">Time</th>
                    <th className="px-2.5 py-1.5 font-medium text-right">p50</th>
                    <th className="px-2.5 py-1.5 font-medium text-right">p95</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--jx-border)]">
                  {latPoints.map((b) => (
                    <tr key={b.ts}>
                      <td className="px-2.5 py-1.5 font-mono text-[var(--jx-text)]">{b.label}</td>
                      <td className="px-2.5 py-1.5 text-right">{fmtMs(b.latencyP50)}</td>
                      <td className="px-2.5 py-1.5 text-right">{fmtMs(b.latencyP95)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <div>
              <svg viewBox={`0 0 ${width} ${height}`} className="w-full h-24" role="img" aria-label="Latency p50 and p95 line chart">
                <line x1={padX} y1={padY + innerH} x2={width - padX} y2={padY + innerH} stroke="var(--jx-border)" strokeWidth={1} />
                <path d={latPath('latencyP95')} fill="none" stroke="#f59e0b" strokeWidth={1.6} strokeDasharray="4 3" />
                <path d={latPath('latencyP50')} fill="none" stroke="var(--jx-accent)" strokeWidth={2} />
                {latPoints.map((p) => {
                  const x = padX + p.i * slotW + slotW / 2;
                  const y50 = padY + innerH - (p.latencyP50 / maxLat) * innerH;
                  return (
                    <g
                      key={p.ts}
                      onMouseEnter={() => setActiveLatIdx(p.i)}
                      onMouseLeave={() => setActiveLatIdx(null)}
                      onClick={() => setActiveLatIdx(activeLatIdx === p.i ? null : p.i)}
                      className="cursor-pointer"
                    >
                      <circle cx={x} cy={y50} r={activeLatIdx === p.i ? 4 : 2.5} fill="var(--jx-accent)" />
                    </g>
                  );
                })}
              </svg>
              <div className="flex items-center justify-between text-[10px] font-mono text-[var(--jx-text-3)] px-1">
                <span>{firstLabel}</span>
                <span>peak {fmtMs(maxLat)}</span>
                <span>{lastLabel}</span>
              </div>
            </div>
          )}
        </div>
      )}

      {/* Tokens in / out */}
      {showTokens && (
        <div className="rounded-[18px] bg-[var(--jx-surface)] border border-[var(--jx-border)] p-4 space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <div>
              <h3 className="text-xs font-semibold text-[var(--jx-text)]">Tokens used</h3>
              <div className="flex items-center gap-3 mt-0.5 text-[10px] text-[var(--jx-text-2)]">
                <span className="inline-flex items-center gap-1">
                  <span className="w-2 h-2 rounded-xs bg-sky-500 inline-block" />
                  Input
                </span>
                <span className="inline-flex items-center gap-1">
                  <span className="w-2 h-2 rounded-xs bg-[var(--jx-accent)] inline-block" />
                  Output
                </span>
              </div>
            </div>
            <button
              type="button"
              onClick={() => setTokTable((v) => !v)}
              className="min-h-[36px] px-2.5 rounded-lg border border-[var(--jx-border)] bg-[var(--jx-surface-2)] text-[11px] font-medium text-[var(--jx-text-2)] inline-flex items-center gap-1.5"
            >
              {tokTable ? <BarChart3 className="w-3.5 h-3.5" /> : <TableIcon className="w-3.5 h-3.5" />}
              <span>{tokTable ? 'Chart' : 'Table'}</span>
            </button>
          </div>

          {activeTokIdx !== null && displayBuckets[activeTokIdx] && !tokTable && (
            <div className="text-[11px] text-[var(--jx-text-2)] bg-[var(--jx-surface-2)] rounded-lg px-2.5 py-1.5 flex items-center justify-between gap-2">
              <span className="font-mono text-[var(--jx-text)]">{displayBuckets[activeTokIdx].label}</span>
              <span>
                In {fmtCompact(displayBuckets[activeTokIdx].tokensIn)} · Out {fmtCompact(displayBuckets[activeTokIdx].tokensOut)}
              </span>
            </div>
          )}

          {tokTable ? (
            <div className="max-h-48 overflow-auto rounded-lg border border-[var(--jx-border)]">
              <table className="w-full text-[11px] text-left">
                <thead className="bg-[var(--jx-surface-2)] text-[var(--jx-text-2)]">
                  <tr>
                    <th className="px-2.5 py-1.5 font-medium">Time</th>
                    <th className="px-2.5 py-1.5 font-medium text-right">In</th>
                    <th className="px-2.5 py-1.5 font-medium text-right">Out</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--jx-border)]">
                  {displayBuckets.filter((b) => b.tokensIn + b.tokensOut > 0).map((b) => (
                    <tr key={b.ts}>
                      <td className="px-2.5 py-1.5 font-mono text-[var(--jx-text)]">{b.label}</td>
                      <td className="px-2.5 py-1.5 text-right">{fmtCompact(b.tokensIn)}</td>
                      <td className="px-2.5 py-1.5 text-right">{fmtCompact(b.tokensOut)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <div>
              <svg viewBox={`0 0 ${width} ${height}`} className="w-full h-24" role="img" aria-label="Input and output tokens stacked bar chart">
                <line x1={padX} y1={padY + innerH} x2={width - padX} y2={padY + innerH} stroke="var(--jx-border)" strokeWidth={1} />
                {displayBuckets.map((b, i) => {
                  const total = b.tokensIn + b.tokensOut;
                  if (total === 0) return null;
                  const x = padX + i * slotW + (slotW - barW) / 2;
                  const inH = b.tokensIn > 0 ? Math.max(2, (b.tokensIn / maxTok) * innerH) : 0;
                  const outH = b.tokensOut > 0 ? Math.max(2, (b.tokensOut / maxTok) * innerH) : 0;
                  return (
                    <g
                      key={b.ts}
                      onMouseEnter={() => setActiveTokIdx(i)}
                      onMouseLeave={() => setActiveTokIdx(null)}
                      onClick={() => setActiveTokIdx(activeTokIdx === i ? null : i)}
                      className="cursor-pointer"
                    >
                      {inH > 0 && (
                        <rect x={x} y={padY + innerH - inH} width={barW} height={inH} rx={1.5} fill="#0ea5e9" opacity={0.85} />
                      )}
                      {outH > 0 && (
                        <rect x={x} y={padY + innerH - inH - outH} width={barW} height={outH} rx={1.5} fill="var(--jx-accent)" opacity={0.9} />
                      )}
                    </g>
                  );
                })}
              </svg>
              <div className="flex items-center justify-between text-[10px] font-mono text-[var(--jx-text-3)] px-1">
                <span>{firstLabel}</span>
                <span>max {fmtCompact(maxTok)}</span>
                <span>{lastLabel}</span>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
