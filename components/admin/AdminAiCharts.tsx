'use client';

import { useMemo, useState } from 'react';
import { BarChart3, Table as TableIcon } from 'lucide-react';
import type { AiSeriesPoint } from '@/lib/admin/aiStats';

function formatSeriesLabel(iso: string, bucketSeconds: number): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso.slice(0, 10) || '—';
  if (bucketSeconds <= 6 * 3600 && bucketSeconds < 3600) {
    return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  }
  if (bucketSeconds <= 3600) {
    return `${String(d.getHours()).padStart(2, '0')}:00`;
  }
  const month = d.toLocaleString('en-US', { month: 'short' });
  return `${month} ${d.getDate()}`;
}

export function AdminSeriesChart({
  series,
  bucketSeconds,
  title = 'Requests over time',
  compact = false,
}: {
  series: readonly AiSeriesPoint[];
  bucketSeconds: number;
  title?: string;
  compact?: boolean;
}) {
  const [showTable, setShowTable] = useState(false);
  const [selectedIdx, setSelectedIdx] = useState<number | null>(null);

  const displayPoints = useMemo(() => series.slice(-120), [series]);
  const maxTotal = useMemo(
    () => Math.max(1, ...displayPoints.map((p) => p.requests)),
    [displayPoints]
  );
  const totalRequests = useMemo(
    () => displayPoints.reduce((s, p) => s + p.requests, 0),
    [displayPoints]
  );
  const totalErrors = useMemo(
    () => displayPoints.reduce((s, p) => s + p.errors, 0),
    [displayPoints]
  );

  const width = 360;
  const height = compact ? 86 : 120;
  const padX = 6;
  const padY = 8;
  const innerW = width - padX * 2;
  const innerH = height - padY * 2;
  const slotW = displayPoints.length > 0 ? innerW / displayPoints.length : innerW;
  const barW = Math.max(2, slotW * 0.72);

  const firstLabel = displayPoints[0] ? formatSeriesLabel(displayPoints[0].t, bucketSeconds) : '';
  const midPoint = displayPoints[Math.floor(displayPoints.length / 2)];
  const midLabel = midPoint ? formatSeriesLabel(midPoint.t, bucketSeconds) : '';
  const lastPoint = displayPoints[displayPoints.length - 1];
  const lastLabel = lastPoint ? formatSeriesLabel(lastPoint.t, bucketSeconds) : '';

  const activePoint = selectedIdx !== null ? displayPoints[selectedIdx] : null;

  return (
    <div className="rounded-[18px] bg-[var(--jx-surface)] border border-[var(--jx-border)] p-4 space-y-2.5">
      <div className="flex items-center justify-between gap-2">
        <div>
          <h3 className="text-xs font-semibold text-[var(--jx-text)]">{title}</h3>
          <p className="sr-only">
            {totalRequests} total requests, {totalErrors} errors across {displayPoints.length} buckets.
          </p>
          <div className="flex items-center gap-3 mt-0.5 text-[10px] text-[var(--jx-text-2)] tabular-nums">
            <span className="inline-flex items-center gap-1">
              <span className="w-2 h-2 rounded-xs bg-[var(--jx-accent)] inline-block" />
              OK ({Math.max(0, totalRequests - totalErrors)})
            </span>
            <span className="inline-flex items-center gap-1">
              <span className="w-2 h-2 rounded-xs bg-rose-500 inline-block" />
              Errors ({totalErrors})
            </span>
          </div>
        </div>

        {!compact && (
          <button
            type="button"
            onClick={() => setShowTable((v) => !v)}
            aria-label={showTable ? 'View chart' : 'View as table'}
            className="min-h-[36px] px-2.5 rounded-lg bg-[var(--jx-surface-2)] border border-[var(--jx-border)] text-[11px] font-medium text-[var(--jx-text-2)] hover:text-[var(--jx-text)] inline-flex items-center gap-1.5"
          >
            {showTable ? <BarChart3 className="w-3.5 h-3.5" /> : <TableIcon className="w-3.5 h-3.5" />}
            <span>{showTable ? 'Chart' : 'Table'}</span>
          </button>
        )}
      </div>

      {activePoint && !showTable && (
        <div className="rounded-lg bg-[var(--jx-surface-2)] px-2.5 py-1.5 flex items-center justify-between text-[11px] tabular-nums">
          <span className="font-mono text-[var(--jx-text)]">
            {formatSeriesLabel(activePoint.t, bucketSeconds)}
          </span>
          <span className="text-[var(--jx-text-2)]">
            {Math.max(0, activePoint.requests - activePoint.errors)} ok ·{' '}
            <span className={activePoint.errors > 0 ? 'text-rose-500 font-semibold' : ''}>
              {activePoint.errors} err
            </span>
          </span>
        </div>
      )}

      {displayPoints.length === 0 ? (
        <div className="py-6 text-center text-xs text-[var(--jx-text-3)]">
          No time-series points yet.
        </div>
      ) : showTable ? (
        <div className="max-h-56 overflow-auto rounded-lg border border-[var(--jx-border)]">
          <table className="w-full text-[11px] text-left tabular-nums">
            <thead className="bg-[var(--jx-surface-2)] text-[var(--jx-text-2)]">
              <tr>
                <th className="px-2.5 py-1.5 font-medium">Bucket</th>
                <th className="px-2.5 py-1.5 font-medium text-right">Requests</th>
                <th className="px-2.5 py-1.5 font-medium text-right">Errors</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--jx-border)]">
              {displayPoints.map((p, idx) => (
                <tr key={`${p.t}-${idx}`}>
                  <td className="px-2.5 py-1.5 font-mono text-[var(--jx-text)]">
                    {formatSeriesLabel(p.t, bucketSeconds)}
                  </td>
                  <td className="px-2.5 py-1.5 text-right text-[var(--jx-text)]">{p.requests}</td>
                  <td className={`px-2.5 py-1.5 text-right ${p.errors > 0 ? 'text-rose-500 font-semibold' : 'text-[var(--jx-text-3)]'}`}>
                    {p.errors}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <div>
          <svg
            viewBox={`0 0 ${width} ${height}`}
            className={compact ? 'w-full h-20' : 'w-full h-28'}
            role="img"
            aria-label={title}
          >
            <line
              x1={padX}
              y1={padY + innerH}
              x2={width - padX}
              y2={padY + innerH}
              stroke="var(--jx-border)"
              strokeWidth={1}
            />
            {displayPoints.map((p, i) => {
              const okCount = Math.max(0, p.requests - p.errors);
              const x = padX + i * slotW + (slotW - barW) / 2;
              const okH = okCount > 0 ? Math.max(2, (okCount / maxTotal) * innerH) : 0;
              const errH = p.errors > 0 ? Math.max(2, (p.errors / maxTotal) * innerH) : 0;
              const okY = padY + innerH - okH;
              const errY = okY - errH;
              return (
                <g
                  key={`${p.t}-${i}`}
                  onMouseEnter={() => setSelectedIdx(i)}
                  onMouseLeave={() => setSelectedIdx(null)}
                  onClick={() => setSelectedIdx(selectedIdx === i ? null : i)}
                  className="cursor-pointer"
                >
                  <rect x={padX + i * slotW} y={padY} width={slotW} height={innerH} fill="transparent" />
                  {okH > 0 && (
                    <rect
                      x={x}
                      y={okY}
                      width={barW}
                      height={okH}
                      rx={1.5}
                      fill="var(--jx-accent)"
                      opacity={selectedIdx === i ? 1 : 0.85}
                    />
                  )}
                  {errH > 0 && (
                    <rect
                      x={x}
                      y={errY}
                      width={barW}
                      height={errH}
                      rx={1.5}
                      fill="#f43f5e"
                      opacity={selectedIdx === i ? 1 : 0.9}
                    />
                  )}
                </g>
              );
            })}
          </svg>
          <div className="flex items-center justify-between text-[10px] font-mono text-[var(--jx-text-3)] px-1 tabular-nums">
            <span>{firstLabel}</span>
            <span>{midLabel}</span>
            <span>{lastLabel}</span>
          </div>
        </div>
      )}
    </div>
  );
}
